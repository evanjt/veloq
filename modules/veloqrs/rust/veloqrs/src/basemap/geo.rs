//! GeoJSON the map page asks for by URL rather than receiving as text.
//!
//! The page used to receive one activity's line as GeoJSON the JavaScript side
//! had decoded from the stored track, rebuilt and stringified: half a megabyte
//! for a long ride, copied across the bridge on every mount. A source can name
//! a URL instead, so the page asks `veloq-geo/<kind>/<key>` on its own origin,
//! the platform's interceptor hands the path here, and MapLibre parses the
//! answer in its worker.
//!
//! The text is written here rather than shipped as the track's own encoding
//! because a page-side decoder would be a second codec to keep in step with
//! `persistence::codec`.

use std::fmt::Write;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::sync::{Arc, Mutex};

use rusqlite::Connection;

use crate::GpsPoint;
use crate::persistence::codec;
use crate::persistence::line_simplify::METRES_PER_DEGREE;
use crate::persistence::route_lines::pooled::layer_with_generation;
use crate::persistence::under_point::Group;
use crate::poison::Recover;

/// A path that is not `<kind>/<key>` with a key in the id alphabet.
pub const BAD_PATH: u16 = 400;

/// No such kind, or nothing stored under the key.
pub const NOT_FOUND: u16 = 404;

/// The engine is not open yet, so there is no library to read.
pub const NOT_OPEN: u16 = 503;

/// The decimal places a position is written to, which is the grid the stored
/// track is quantised to, so nothing stored is lost.
const MICRO: f64 = 1e6;

/// The text answered when there is no line to draw.
const EMPTY_COLLECTION: &str = r#"{"type":"FeatureCollection","features":[]}"#;

/// The one key the route-line layer is asked under: it is the whole layer,
/// and the page's revision is the route group generation.
const ROUTE_LINES_KEY: &str = "all";

/// Answer one `veloq-geo` request, `path` being everything after the marker.
///
/// The query string is ignored: it is the page's revision, there to make a
/// re-ingested track a new URL. A key outside `[A-Za-z0-9_-]` is refused
/// before anything is read, so a path the page chose can never name more than
/// one row.
pub fn geo_answer(path: &str) -> Result<Vec<u8>, u16> {
    let path = path.split(['?', '#']).next().unwrap_or_default();
    let (kind, key) = path.split_once('/').ok_or(BAD_PATH)?;
    if key.is_empty()
        || !key
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
    {
        return Err(BAD_PATH);
    }
    match kind {
        "track" => track(key),
        "route-lines" if key == ROUTE_LINES_KEY => route_lines(),
        "under-point" => under_point_traces(key),
        "activity-marks" => activity_marks(key),
        _ => Err(NOT_FOUND),
    }
}

/// What the key of a mark set that is the whole library starts with, before
/// its revision.
const ALL_MARKS_KEY: &str = "all";

/// One activity's mark on the Map tab: where it began, its sport family and
/// its date. The page colours a mark by its family and fades it by its date,
/// so a theme change sends nothing.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct ActivityMark {
    pub activity_id: String,
    pub family: crate::FfiSportFamily,
    /// The start on the athlete's wall clock, as the metrics row stores it.
    pub date: i64,
    pub longitude: f64,
    pub latitude: f64,
}

impl ActivityMark {
    /// The mark of an activity the map keeps: at its stored start, or at the
    /// centre of its bounds when no start is stored or the stored one is not
    /// finite. `None` when neither is finite, since a non-finite position makes
    /// the renderer draw nothing for it, or fail.
    pub(crate) fn of(activity: &crate::persistence::MapActivityComplete) -> Option<Self> {
        let finite =
            |lng: f64, lat: f64| (lng.is_finite() && lat.is_finite()).then_some((lng, lat));
        let start = activity
            .start_lng
            .zip(activity.start_lat)
            .and_then(|(lng, lat)| finite(lng, lat));
        let bounds = &activity.bounds;
        let centre = || {
            finite(
                (bounds.min_lng + bounds.max_lng) / 2.0,
                (bounds.min_lat + bounds.max_lat) / 2.0,
            )
        };
        let (longitude, latitude) = start.or_else(centre)?;
        Some(Self {
            activity_id: activity.activity_id.clone(),
            family: crate::FfiSportFamily::of(&activity.sport_type),
            date: if activity.date.is_finite() {
                activity.date as i64
            } else {
                0
            },
            longitude,
            latitude,
        })
    }
}

/// One mark set the page may still ask for, under the key it was published as.
struct HeldMarks {
    key: String,
    marks: Arc<Vec<ActivityMark>>,
}

/// The mark sets the Map tab's reads published last and the one before. A
/// read that publishes a new set while the page is still fetching the last one
/// leaves that one answerable; any older key is not found, never answered with
/// the present set.
struct MarkSets {
    present: Option<HeldMarks>,
    previous: Option<HeldMarks>,
}

static MARK_SETS: Mutex<MarkSets> = Mutex::new(MarkSets {
    present: None,
    previous: None,
});

/// Hold the marks of `kept`, the activities a Map tab read keeps, and answer
/// the key `activity-marks/<key>` answers them under.
///
/// The key names the set by what it holds, so a read that keeps what the last
/// one kept answers the same key and the page fetches nothing. `whole_library`
/// says the read kept every activity the library draws, and its key is then
/// `all-` and the set's revision.
pub(crate) fn publish_marks(
    kept: &[crate::persistence::MapActivityComplete],
    whole_library: bool,
) -> String {
    let marks: Vec<ActivityMark> = kept.iter().filter_map(ActivityMark::of).collect();
    let revision = marks_revision(&marks);
    let key = if whole_library {
        format!("{ALL_MARKS_KEY}-{revision:x}")
    } else {
        format!("{revision:x}")
    };
    let mut sets = MARK_SETS.lock_recover();
    if sets.present.as_ref().is_some_and(|held| held.key == key) {
        return key;
    }
    let previous = sets.present.take();
    sets.previous = previous;
    sets.present = Some(HeldMarks {
        key: key.clone(),
        marks: Arc::new(marks),
    });
    key
}

/// A number that moves when any mark moves, appears or goes: each one's id,
/// family, date and position as written. The same within a run of the app, not
/// from one build to another.
fn marks_revision(marks: &[ActivityMark]) -> u64 {
    let mut hasher = DefaultHasher::new();
    marks.len().hash(&mut hasher);
    for mark in marks {
        mark.activity_id.hash(&mut hasher);
        mark.family.name().hash(&mut hasher);
        mark.date.hash(&mut hasher);
        ((mark.longitude * MICRO).round() as i64).hash(&mut hasher);
        ((mark.latitude * MICRO).round() as i64).hash(&mut hasher);
    }
    hasher.finish()
}

/// The marks held under `key`, the present set or the one before it.
fn activity_marks(key: &str) -> Result<Vec<u8>, u16> {
    let marks = {
        let sets = MARK_SETS.lock_recover();
        [sets.present.as_ref(), sets.previous.as_ref()]
            .into_iter()
            .flatten()
            .find(|held| held.key == key)
            .map(|held| Arc::clone(&held.marks))
    }
    .ok_or(NOT_FOUND)?;
    Ok(marks_collection(&marks).into_bytes())
}

/// The marks as a `FeatureCollection` of `Point`s carrying `id`, `family`, the
/// sport family's name, and `date`, the wall-clock epoch seconds.
///
/// A feature carries no top-level `id`: the page clusters this source, and a
/// string feature id breaks the clustering.
pub(crate) fn marks_collection(marks: &[ActivityMark]) -> String {
    // A mark is about 110 characters.
    let mut out = String::with_capacity(48 + marks.len() * 112);
    out.push_str(r#"{"type":"FeatureCollection","features":["#);
    for (i, mark) in marks.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        let id = serde_json::to_string(&mark.activity_id).unwrap_or_else(|_| "null".into());
        let _ = write!(
            out,
            r#"{{"type":"Feature","properties":{{"id":{id},"family":"{}","date":{}}},"geometry":{{"type":"Point","coordinates":["#,
            mark.family.name(),
            mark.date,
        );
        push_degrees(&mut out, mark.longitude);
        out.push(',');
        push_degrees(&mut out, mark.latitude);
        out.push_str("]}}");
    }
    out.push_str("]}");
    out
}

/// The group the activities in no route are asked for under.
const NO_ROUTE_GROUP: &str = "_";

/// What a route id follows in a group, so a route and a section of one id are
/// two groups.
const ROUTE_GROUP_PREFIX: &str = "route_";

/// What a section id follows in a group.
const SECTION_GROUP_PREFIX: &str = "section_";

/// A tap and the group asked for under it, from `<lat_e6>_<lng_e6>_<zoom>_<group>`,
/// where the group is `_`, `route_<id>` or `section_<id>`.
struct UnderPointKey<'a> {
    latitude: f64,
    longitude: f64,
    zoom: u8,
    group: Group<'a>,
}

/// The deepest zoom a tap is accepted at.
const MAX_TAP_ZOOM: u8 = 24;

impl<'a> UnderPointKey<'a> {
    /// `None` for a key of another shape, a position off the globe, or a zoom
    /// past [`MAX_TAP_ZOOM`]. A route or section id may hold underscores, so the
    /// group is everything after the third one.
    fn parse(key: &'a str) -> Option<Self> {
        let mut parts = key.splitn(4, '_');
        let micro = |part: &str| part.parse::<i64>().ok();
        let latitude = micro(parts.next()?)?;
        let longitude = micro(parts.next()?)?;
        let zoom: u8 = parts.next()?.parse().ok()?;
        let group = parts.next()?;
        let group = if group == NO_ROUTE_GROUP {
            Group::NoRoute
        } else if let Some(id) = group.strip_prefix(ROUTE_GROUP_PREFIX) {
            Group::Route(Some(id).filter(|id| !id.is_empty())?)
        } else {
            let id = group.strip_prefix(SECTION_GROUP_PREFIX)?;
            Group::Section(Some(id).filter(|id| !id.is_empty())?)
        };
        if latitude.abs() > 90_000_000 || longitude.abs() > 180_000_000 || zoom > MAX_TAP_ZOOM {
            return None;
        }
        Some(Self {
            latitude: latitude as f64 / MICRO,
            longitude: longitude as f64 / MICRO,
            zoom,
            group,
        })
    }
}

/// One group's traces under a tap, as one feature per activity.
fn under_point_traces(key: &str) -> Result<Vec<u8>, u16> {
    use crate::persistence::under_point::{TracesError, traces_under_point};
    let key = UnderPointKey::parse(key).ok_or(BAD_PATH)?;
    let started = std::time::Instant::now();
    let traces =
        traces_under_point(key.latitude, key.longitude, key.zoom, key.group).map_err(|error| {
            match error {
                TracesError::NoHeatmap => NOT_FOUND,
                TracesError::NotOpen => NOT_OPEN,
            }
        })?;
    let mut out = String::from(r#"{"type":"FeatureCollection","features":["#);
    for (i, trace) in traces.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        let id = serde_json::to_string(&trace.activity_id).unwrap_or_else(|_| "null".to_string());
        let _ = write!(
            out,
            r#"{{"type":"Feature","id":{id},"properties":{{"id":{id},"date":{}}},"geometry":"#,
            trace.date
        );
        match trace.lines.as_slice() {
            [line] => {
                out.push_str(r#"{"type":"LineString","coordinates":["#);
                push_positions(&mut out, line);
                out.push_str("]}");
            }
            lines => {
                out.push_str(r#"{"type":"MultiLineString","coordinates":["#);
                for (j, line) in lines.iter().enumerate() {
                    if j > 0 {
                        out.push(',');
                    }
                    out.push('[');
                    push_positions(&mut out, line);
                    out.push(']');
                }
                out.push_str("]}");
            }
        }
        out.push('}');
    }
    out.push_str("]}");
    log::info!(
        "veloqrs: [UnderPoint] zoom {}, {} traces, {} bytes, {} ms",
        key.zoom,
        traces.len(),
        out.len(),
        started.elapsed().as_millis()
    );
    Ok(out.into_bytes())
}

/// One stored track as the text `track` answers, from a connection already
/// in hand: an activity with no stored track, or under two points, is the
/// empty collection.
pub(crate) fn track_collection(conn: &Connection, activity_id: &str) -> String {
    crate::persistence::activities::pooled::gps_track(conn, activity_id).map_or_else(
        || EMPTY_COLLECTION.to_string(),
        |points| activity_line_feature(&points, activity_id),
    )
}

/// The most lines one tracks layer draws. A filter that keeps more answers an
/// empty layer and the count it kept, so the page can say how many it left out.
pub(crate) const TRACKS_CEILING: usize = 2_000;

/// A tracks layer: the GeoJSON text and the counts that say what it holds.
pub(crate) struct TracksLayer {
    pub text: String,
    /// The activities the filter kept, drawn or not.
    pub count: u32,
    /// The lines in `text`.
    pub drawn: u32,
}

/// The lines of `kept`, the activities a map filter keeps newest first, as a
/// `FeatureCollection` of `LineString`s carrying `id`, `sport` and `date`
/// (epoch seconds).
///
/// More than [`TRACKS_CEILING`] kept draws nothing. Otherwise the `limit`
/// newest are drawn, those with a stored line; an activity whose line is not
/// written yet is not drawn.
pub(crate) fn tracks_collection(
    conn: &Connection,
    kept: &[crate::persistence::MapActivityComplete],
    limit: usize,
) -> TracksLayer {
    let count = kept.len() as u32;
    if kept.len() > TRACKS_CEILING {
        return TracksLayer {
            text: EMPTY_COLLECTION.to_string(),
            count,
            drawn: 0,
        };
    }
    let wanted: Vec<&crate::persistence::MapActivityComplete> = kept.iter().take(limit).collect();
    let ids: Vec<String> = wanted.iter().map(|a| a.activity_id.clone()).collect();
    let lines = crate::persistence::activity_lines::lines_for(conn, &ids);
    let mut out = String::from(r#"{"type":"FeatureCollection","features":["#);
    let mut drawn = 0u32;
    for activity in wanted {
        let Some(points) = lines.get(&activity.activity_id).filter(|p| has_line(p)) else {
            continue;
        };
        if drawn > 0 {
            out.push(',');
        }
        let id = serde_json::to_string(&activity.activity_id).unwrap_or_else(|_| "null".into());
        let sport = serde_json::to_string(&activity.sport_type).unwrap_or_else(|_| "null".into());
        let _ = write!(
            out,
            r#"{{"type":"Feature","id":{id},"properties":{{"id":{id},"sport":{sport},"date":{}}},"geometry":{{"type":"LineString","coordinates":["#,
            if activity.date.is_finite() {
                activity.date as i64
            } else {
                0
            },
        );
        push_positions(&mut out, points);
        out.push_str("]}}");
        drawn += 1;
    }
    out.push_str("]}");
    TracksLayer {
        text: out,
        count,
        drawn,
    }
}

/// One activity's stored line, read off the engine lock.
fn track(activity_id: &str) -> Result<Vec<u8>, u16> {
    crate::error::with_reader(|conn| {
        crate::persistence::activities::pooled::gps_track(conn, activity_id)
    })
    .map_err(|_| NOT_OPEN)?
    .map(|points| activity_line_feature(&points, activity_id).into_bytes())
    .ok_or(NOT_FOUND)
}

/// The route-line layer, read off the engine lock. A read that fails is the
/// store failing, not a missing layer, so it is not answered as empty.
fn route_lines() -> Result<Vec<u8>, u16> {
    crate::error::with_reader(route_lines_collection)
        .map_err(|_| NOT_OPEN)?
        .map(String::into_bytes)
        .map_err(|error| {
            log::warn!("[basemap] route-line layer unreadable: {error}");
            super::UPSTREAM_FAILED
        })
}

/// The current route-line layer as a `FeatureCollection`, empty when the
/// layer is missing or was built from another route group generation. A line
/// whose polyline does not decode is left out.
pub(crate) fn route_lines_collection(conn: &Connection) -> rusqlite::Result<String> {
    let Some((_, lines)) = layer_with_generation(conn)? else {
        return Ok(EMPTY_COLLECTION.to_string());
    };
    let last_dates = crate::persistence::routes::pooled::route_last_dates(conn);
    let ids: Vec<&str> = lines.iter().map(|line| line.route_id.as_str()).collect();
    let sizes = crate::persistence::routes::pooled::activity_counts_and_distances(conn, &ids);
    Ok(route_lines_features(lines.iter().filter_map(|line| {
        codec::decode_polyline(&line.polyline).map(|points| {
            let (visit_count, distance_meters) =
                sizes.get(&line.route_id).copied().unwrap_or((0, 0.0));
            RouteLinePoints {
                route_id: &line.route_id,
                number: line.number,
                last_date: last_dates.get(&line.route_id).copied(),
                distance_meters,
                visit_count,
                points,
            }
        })
    })))
}

/// The map's sections as a `FeatureCollection`, one `LineString` per section
/// with a line to draw, in the map read's order.
///
/// Each carries the section's `id`, `name` or null, `visitCount`,
/// `distanceMeters`, `lastDate` (epoch seconds of the newest traversal, or
/// null), `palette`, the colour key the routes use too, and
/// `colorIndex`, the section palette slot. A section whose polyline does
/// not decode, or that is left under two finite points, is left out. Each line
/// is thinned by [`for_collection`]; a section's own read keeps the full one.
pub(crate) fn sections_collection(conn: &Connection) -> String {
    sections_features(crate::persistence::screens::pooled::map_section_list(conn).iter())
}

/// [`sections_collection`] over sections already in hand.
pub(crate) fn sections_features<'a>(
    sections: impl IntoIterator<Item = &'a crate::FfiMapSection>,
) -> String {
    let mut out = String::from(r#"{"type":"FeatureCollection","features":["#);
    let mut written = 0usize;
    for section in sections {
        let Some(points) = codec::decode_polyline(&section.encoded_polyline) else {
            continue;
        };
        if !has_line(&points) {
            continue;
        }
        let points = for_collection(&points);
        if written > 0 {
            out.push(',');
        }
        let id = serde_json::to_string(&section.id).unwrap_or_else(|_| "null".to_string());
        let name = serde_json::to_string(&section.name).unwrap_or_else(|_| "null".to_string());
        let distance = if section.distance_meters.is_finite() {
            section.distance_meters
        } else {
            0.0
        };
        let last_date = last_date_json(section.last_date);
        let _ = write!(
            out,
            r#"{{"type":"Feature","id":{id},"properties":{{"id":{id},"name":{name},"visitCount":{},"distanceMeters":{distance},"lastDate":{last_date},"palette":{},"colorIndex":{}}},"geometry":{{"type":"LineString","coordinates":["#,
            section.visit_count,
            route_palette_key(&section.id),
            section_colour_index(&section.id),
        );
        push_positions(&mut out, &points);
        out.push_str("]}}");
        written += 1;
    }
    out.push_str("]}");
    out
}

/// The most a line drawn in a whole-collection layer may stray from the stored
/// one, in metres: the order of the spacing between a route signature's
/// vertices, so a section drawn among hundreds reads as the line it is.
pub(crate) const COLLECTION_TOLERANCE_M: f64 = 10.0;

/// The line a whole-collection layer draws for `points`: the finite points
/// thinned by Douglas-Peucker to [`COLLECTION_TOLERANCE_M`], the first and last
/// kept. The stored line stays the one a single section's detail draws.
pub(crate) fn for_collection(points: &[GpsPoint]) -> Vec<GpsPoint> {
    let finite: Vec<&GpsPoint> = finite(points).collect();
    let Some(first) = finite.first() else {
        return Vec::new();
    };
    let metres_per_lng = METRES_PER_DEGREE * first.latitude.to_radians().cos();
    let laid_out: Vec<[f64; 2]> = finite
        .iter()
        .map(|p| {
            [
                (p.longitude - first.longitude) * metres_per_lng,
                (p.latitude - first.latitude) * METRES_PER_DEGREE,
            ]
        })
        .collect();
    crate::persistence::line_simplify::simplify_indices(&laid_out, COLLECTION_TOLERANCE_M)
        .into_iter()
        .map(|index| *finite[index])
        .collect()
}

/// The colours the section palette holds, as `sectionPalette` in the
/// app theme does; a section's palette index is its palette key
/// modulo this.
const SECTION_PALETTE_LEN: u32 = 5;

/// The palette slot a section's lines are drawn in, the one the phone's
/// `sectionPaletteIndex` names for the same id.
pub(crate) fn section_colour_index(section_id: &str) -> u32 {
    route_palette_key(section_id) % SECTION_PALETTE_LEN
}

/// A section the activity matches, as the overlay draws it.
pub(crate) struct OverlaySection<'a> {
    pub id: &'a str,
    pub name: Option<&'a str>,
    pub polyline: &'a [u8],
}

/// One (section, direction) the activity encountered, in the engine's track order.
pub(crate) struct OverlayEncounter<'a> {
    pub section_id: &'a str,
    pub direction: &'a str,
    pub is_pr: bool,
}

/// One activity's section overlays as a `FeatureCollection`.
///
/// A `LineString` per matched section (`kind: "section"`), a `LineString` per
/// section trace and direction encountered (`kind: "portion"`, with
/// `sectionId`, `direction` and `order`, the place the encounter has in the
/// engine's track order), and a `Point` at the start of each section the
/// activity holds the record on (`kind: "pr"`). Sections and portions come
/// out in that order. Every feature carries `id`, `overlayId`, `type` (the
/// kind), `isPR`, `palette` and `colorIndex`, the properties the phone's
/// overlay layers read. A line that does not decode, or is left under two
/// finite points, is left out.
pub(crate) fn activity_overlay_features(
    sections: &[OverlaySection<'_>],
    traces: &[(&str, &[u8])],
    encounters: &[OverlayEncounter<'_>],
    pr_section_ids: &[&str],
) -> String {
    let order_of = |section_id: &str| {
        encounters
            .iter()
            .position(|e| e.section_id == section_id)
            .unwrap_or(encounters.len())
    };
    let json = |text: &str| serde_json::to_string(text).unwrap_or_else(|_| "null".to_string());
    let mut out = String::from(r#"{"type":"FeatureCollection","features":["#);
    let mut written = 0usize;
    let mut open = |out: &mut String| {
        if written > 0 {
            out.push(',');
        }
        written += 1;
    };

    let mut ordered: Vec<&OverlaySection<'_>> = sections.iter().collect();
    ordered.sort_by_key(|section| order_of(section.id));
    for section in &ordered {
        let Some(points) = codec::decode_polyline(section.polyline) else {
            continue;
        };
        if !has_line(&points) {
            continue;
        }
        let id = json(section.id);
        let name = section.name.map_or_else(|| "null".to_string(), json);
        let palette = route_palette_key(section.id);
        let is_pr = pr_section_ids.contains(&section.id);
        open(&mut out);
        let _ = write!(
            out,
            r#"{{"type":"Feature","id":{id},"properties":{{"kind":"section","type":"section","id":{id},"overlayId":{id},"name":{name},"palette":{palette},"colorIndex":{},"isPR":{is_pr},"isPr":{is_pr}}},"geometry":{{"type":"LineString","coordinates":["#,
            section_colour_index(section.id),
        );
        push_positions(&mut out, &points);
        out.push_str("]}}");
    }

    let mut portions: Vec<(usize, &str, &str, bool, Vec<GpsPoint>)> = Vec::new();
    for (section_id, bytes) in traces {
        let Some(points) = codec::decode_polyline(bytes) else {
            continue;
        };
        if !has_line(&points) {
            continue;
        }
        let mut directions: Vec<&str> = Vec::new();
        for (order, encounter) in encounters.iter().enumerate() {
            if encounter.section_id == *section_id && !directions.contains(&encounter.direction) {
                directions.push(encounter.direction);
                let is_pr = encounters.iter().any(|e| {
                    e.section_id == *section_id && e.direction == encounter.direction && e.is_pr
                });
                portions.push((
                    order,
                    section_id,
                    encounter.direction,
                    is_pr,
                    points.clone(),
                ));
            }
        }
        if directions.is_empty() {
            let is_pr = pr_section_ids.contains(section_id);
            portions.push((encounters.len(), section_id, "", is_pr, points));
        }
    }
    portions.sort_by_key(|portion| portion.0);
    for (order, section_id, direction, is_pr, points) in &portions {
        let id = json(section_id);
        let overlay_id = if direction.is_empty() {
            id.clone()
        } else {
            json(&format!("{section_id}|{direction}"))
        };
        let direction = if direction.is_empty() {
            "null".to_string()
        } else {
            json(direction)
        };
        let palette = route_palette_key(section_id);
        open(&mut out);
        let _ = write!(
            out,
            r#"{{"type":"Feature","properties":{{"kind":"portion","type":"portion","id":{id},"sectionId":{id},"overlayId":{overlay_id},"direction":{direction},"order":{order},"palette":{palette},"colorIndex":{},"isPR":{is_pr},"isPr":{is_pr}}},"geometry":{{"type":"LineString","coordinates":["#,
            section_colour_index(section_id),
        );
        push_positions(&mut out, points);
        out.push_str("]}}");
    }

    for section in &ordered {
        if !pr_section_ids.contains(&section.id) {
            continue;
        }
        let Some(start) = codec::decode_polyline(section.polyline)
            .filter(|points| has_line(points))
            .and_then(|points| finite(&points).next().cloned())
        else {
            continue;
        };
        let id = json(section.id);
        let palette = route_palette_key(section.id);
        open(&mut out);
        let _ = write!(
            out,
            r#"{{"type":"Feature","properties":{{"kind":"pr","type":"pr","id":{id},"overlayId":{id},"palette":{palette},"colorIndex":{},"isPR":true,"isPr":true}},"geometry":{{"type":"Point","coordinates":["#,
            section_colour_index(section.id),
        );
        // A point's coordinates are one position, not a list of them.
        let mut position = String::new();
        push_positions(&mut position, std::slice::from_ref(&start));
        out.push_str(position.trim_start_matches('[').trim_end_matches(']'));
        out.push_str("]}}");
    }
    out.push_str("]}");
    out
}

/// A route group's representative as one line feature, the empty collection
/// for a group that is unknown or has no stored representative track.
pub(crate) fn route_feature(conn: &Connection, group_id: &str) -> String {
    crate::persistence::routes::pooled::representative_route(conn, group_id).map_or_else(
        || EMPTY_COLLECTION.to_string(),
        |points| line_feature(&points),
    )
}

/// The newest member of a route group by activity date, as one line feature
/// of its stored track. A group with no member holding a track is the empty
/// collection.
pub(crate) fn route_latest_feature(conn: &Connection, group_id: &str) -> String {
    use crate::persistence::activities::pooled as activities;
    let Some(group) = crate::persistence::routes::pooled::group_by_id(conn, group_id) else {
        return EMPTY_COLLECTION.to_string();
    };
    let mut dated: Vec<(i64, &String)> = group
        .activity_ids
        .iter()
        .filter_map(|id| activities::metrics_of(conn, id).map(|m| (m.date, id)))
        .collect();
    dated.sort_by_key(|&(date, _)| std::cmp::Reverse(date));
    dated
        .into_iter()
        .find_map(|(_, id)| activities::gps_track(conn, id))
        .map_or_else(
            || EMPTY_COLLECTION.to_string(),
            |points| line_feature(&points),
        )
}

/// Every member of a route group as one `LineString` of its stored track,
/// each carrying its `activityId`, in the group's member order. A member with
/// no usable track is left out; an unknown group is the empty collection.
pub(crate) fn route_attempts_collection(conn: &Connection, group_id: &str) -> String {
    use crate::persistence::activities::pooled as activities;
    let Some(group) = crate::persistence::routes::pooled::group_by_id(conn, group_id) else {
        return EMPTY_COLLECTION.to_string();
    };
    let mut features = String::new();
    for id in &group.activity_ids {
        let Some(points) = activities::gps_track(conn, id).filter(|points| has_line(points)) else {
            continue;
        };
        if !features.is_empty() {
            features.push(',');
        }
        let activity = serde_json::to_string(id).unwrap_or_else(|_| "null".to_string());
        let _ = write!(
            features,
            r#"{{"type":"Feature","properties":{{"activityId":{activity}}},"geometry":{{"type":"LineString","coordinates":["#,
        );
        push_positions(&mut features, &points);
        features.push_str("]}}");
    }
    format!(r#"{{"type":"FeatureCollection","features":[{features}]}}"#)
}

/// One section's line as a one-feature collection carrying `id`, `name` or
/// null and `palette`, the empty collection for an unknown section.
pub(crate) fn section_feature(conn: &Connection, section_id: &str) -> String {
    use crate::persistence::sections::named::pooled as named;
    use crate::persistence::sections::queries::pooled as sections;
    let names = named::overlay_names(conn);
    let Some(section) = sections::section(conn, section_id, &names) else {
        return EMPTY_COLLECTION.to_string();
    };
    let section = crate::FfiSection::from(section);
    let Some(points) = codec::decode_polyline(&section.encoded_polyline) else {
        return EMPTY_COLLECTION.to_string();
    };
    if !has_line(&points) {
        return EMPTY_COLLECTION.to_string();
    }
    let id = serde_json::to_string(&section.id).unwrap_or_else(|_| "null".to_string());
    let name = serde_json::to_string(&section.name).unwrap_or_else(|_| "null".to_string());
    let mut out = String::from(r#"{"type":"FeatureCollection","features":["#);
    let _ = write!(
        out,
        r#"{{"type":"Feature","id":{id},"properties":{{"id":{id},"name":{name},"palette":{}}},"geometry":{{"type":"LineString","coordinates":["#,
        route_palette_key(&section.id),
    );
    push_positions(&mut out, &points);
    out.push_str("]}}]}");
    out
}

/// One stored geometry version of a section as a one-feature collection carrying `id` and
/// `version`, the empty collection for a section or version that is not stored.
pub(crate) fn section_version_feature(conn: &Connection, section_id: &str, version: i64) -> String {
    let Some((points, _)) = crate::persistence::sections::history::pooled::section_geometry_version(
        conn, section_id, version,
    ) else {
        return EMPTY_COLLECTION.to_string();
    };
    if !has_line(&points) {
        return EMPTY_COLLECTION.to_string();
    }
    let id = serde_json::to_string(section_id).unwrap_or_else(|_| "null".to_string());
    let mut out = String::from(r#"{"type":"FeatureCollection","features":["#);
    let _ = write!(
        out,
        r#"{{"type":"Feature","id":{id},"properties":{{"id":{id},"version":{version}}},"geometry":{{"type":"LineString","coordinates":["#,
    );
    push_positions(&mut out, &points);
    out.push_str("]}}]}");
    out
}

/// Every pass over a section as one `LineString` per pass, cut from the
/// activity's stored track at the portion's `start_index` to `end_index`
/// inclusive, in the portion order the section detail lists them.
///
/// Each carries `activityId`, `direction`, `distanceMeters` and `colorIndex`, and its line is
/// thinned by [`for_collection`]. A portion
/// whose activity holds no track, or whose range does not lie in it, is left
/// out and counted in the collection's `withoutTrack`. An unknown section is
/// the empty collection.
pub(crate) fn section_passes_collection(conn: &Connection, section_id: &str) -> String {
    use crate::persistence::activities::pooled as activities;
    let portions = crate::persistence::sections::pooled::section_portions(conn, section_id);
    let mut features = String::new();
    let mut written = 0usize;
    let mut without_track = 0usize;
    for portion in &portions {
        let range = portion.start_index as usize..=portion.end_index as usize;
        let pass = activities::gps_track(conn, &portion.activity_id)
            .and_then(|track| track.get(range).map(<[GpsPoint]>::to_vec))
            .filter(|pass| has_line(pass));
        let Some(pass) = pass else {
            without_track += 1;
            continue;
        };
        let pass = for_collection(&pass);
        if written > 0 {
            features.push(',');
        }
        let activity =
            serde_json::to_string(&portion.activity_id).unwrap_or_else(|_| "null".to_string());
        let distance = if portion.distance_meters.is_finite() {
            portion.distance_meters
        } else {
            0.0
        };
        let _ = write!(
            features,
            r#"{{"type":"Feature","properties":{{"activityId":{activity},"direction":"{}","distanceMeters":{distance},"colorIndex":{}}},"geometry":{{"type":"LineString","coordinates":["#,
            portion.direction,
            section_colour_index(section_id),
        );
        push_positions(&mut features, &pass);
        features.push_str("]}}");
        written += 1;
    }
    format!(
        r#"{{"type":"FeatureCollection","properties":{{"withoutTrack":{without_track}}},"features":[{features}]}}"#
    )
}

/// One route's decoded line, as the collection writes it.
struct RouteLinePoints<'a> {
    route_id: &'a str,
    number: Option<u32>,
    /// Start of the newest attempt, epoch seconds.
    last_date: Option<f64>,
    /// The representative's distance in metres, the figure the route list shows.
    distance_meters: f64,
    /// The activities in the route.
    visit_count: u32,
    points: Vec<GpsPoint>,
}

/// One `LineString` feature per route with a line to draw, in layer order.
///
/// Each carries the route's `id`, its `number` or null, `lastDate`, the start
/// of its newest attempt in epoch seconds or null, `distanceMeters`,
/// `visitCount`, and `palette`, the
/// route's colour key, which the page reduces modulo its route palette. A
/// route left with fewer than two finite points is left out.
fn route_lines_features<'a>(lines: impl IntoIterator<Item = RouteLinePoints<'a>>) -> String {
    let mut out = String::from(r#"{"type":"FeatureCollection","features":["#);
    let mut written = 0usize;
    for line in lines {
        if !has_line(&line.points) {
            continue;
        }
        if written > 0 {
            out.push(',');
        }
        // A route id is the engine's own, but it is escaped as any string is.
        let id = serde_json::to_string(line.route_id).unwrap_or_else(|_| "null".to_string());
        let number = line
            .number
            .map_or_else(|| "null".to_string(), |n| n.to_string());
        let palette = route_palette_key(line.route_id);
        let last_date = last_date_json(line.last_date);
        let distance = if line.distance_meters.is_finite() {
            line.distance_meters
        } else {
            0.0
        };
        let visit_count = line.visit_count;
        let _ = write!(
            out,
            r#"{{"type":"Feature","id":{id},"properties":{{"id":{id},"number":{number},"lastDate":{last_date},"distanceMeters":{distance:?},"visitCount":{visit_count},"palette":{palette}}},"geometry":{{"type":"LineString","coordinates":["#
        );
        push_positions(&mut out, &line.points);
        out.push_str("]}}");
        written += 1;
    }
    out.push_str("]}");
    out
}

/// A last-attempt date as JSON: the epoch seconds, or null when there is none.
fn last_date_json(date: Option<f64>) -> String {
    date.filter(|d| d.is_finite())
        .map_or_else(|| "null".to_string(), |d| format!("{d}"))
}

/// A route's colour key: the 31-multiplier hash of its id's UTF-16 units,
/// wrapped to 32 bits and taken unsigned. It hangs off the id rather than the
/// route's place in the layer, so a regroup that reorders the routes leaves
/// each its colour.
pub(crate) fn route_palette_key(route_id: &str) -> u32 {
    route_id
        .encode_utf16()
        .fold(0i32, |hash, unit| {
            hash.wrapping_mul(31).wrapping_add(i32::from(unit))
        })
        .unsigned_abs()
}

/// The points as one `LineString` feature, `[lng, lat]` at six places.
///
/// Every stored point is kept but those with no finite coordinate, which is
/// the line the readers of the decoded track draw and the chart scrubber
/// indexes into. Under two points there is no line, and the answer is an empty
/// collection.
pub fn line_feature(points: &[GpsPoint]) -> String {
    line_feature_as(points, None)
}

/// One activity's line as `line_feature` writes it, carrying the activity's id as the feature's
/// `id` and as `properties.id`. The source promotes that property to the feature id, so the map
/// can pick the line by it and light it by feature state.
pub(crate) fn activity_line_feature(points: &[GpsPoint], activity_id: &str) -> String {
    line_feature_as(points, Some(activity_id))
}

fn line_feature_as(points: &[GpsPoint], activity_id: Option<&str>) -> String {
    if !has_line(points) {
        return EMPTY_COLLECTION.to_string();
    }
    const PLAIN_HEAD: &str =
        r#"{"type":"Feature","properties":{},"geometry":{"type":"LineString","coordinates":["#;
    let head = match activity_id {
        None => PLAIN_HEAD.to_string(),
        Some(id) => {
            let id = serde_json::to_string(id).unwrap_or_else(|_| "null".to_string());
            format!(
                r#"{{"type":"Feature","id":{id},"properties":{{"id":{id}}},"geometry":{{"type":"LineString","coordinates":["#
            )
        }
    };
    const TAIL: &str = "]}}";
    // A position is about 22 characters at six places.
    let mut out = String::with_capacity(head.len() + TAIL.len() + points.len() * 24);
    out.push_str(&head);
    push_positions(&mut out, points);
    out.push_str(TAIL);
    out
}

/// The points a line keeps: a non-finite coordinate crashes the iOS renderer.
fn finite(points: &[GpsPoint]) -> impl Iterator<Item = &GpsPoint> {
    points
        .iter()
        .filter(|p| p.latitude.is_finite() && p.longitude.is_finite())
}

/// Whether two finite points are left, the fewest that make a line: the
/// renderer crashes on one.
fn has_line(points: &[GpsPoint]) -> bool {
    finite(points).take(2).count() == 2
}

/// The finite points as comma-separated `[lng, lat]` positions.
fn push_positions(out: &mut String, points: &[GpsPoint]) {
    for (i, point) in finite(points).enumerate() {
        if i > 0 {
            out.push(',');
        }
        out.push('[');
        push_degrees(out, point.longitude);
        out.push(',');
        push_degrees(out, point.latitude);
        out.push(']');
    }
}

/// A finite degree value at six places with trailing zeros dropped, written
/// from its integer micro-degrees so no float formatting can widen it.
fn push_degrees(out: &mut String, degrees: f64) {
    let micro = (degrees * MICRO).round() as i64;
    if micro < 0 {
        out.push('-');
    }
    let micro = micro.unsigned_abs();
    let _ = write!(out, "{}", micro / 1_000_000);
    let fraction = micro % 1_000_000;
    if fraction != 0 {
        let digits = format!("{fraction:06}");
        out.push('.');
        out.push_str(digits.trim_end_matches('0'));
    }
}

#[cfg(test)]
mod mark_tests {
    use super::*;

    fn kept(start: Option<(f64, f64)>) -> crate::persistence::MapActivityComplete {
        crate::persistence::MapActivityComplete {
            activity_id: "a1".into(),
            sport_type: "TrailRun".into(),
            is_virtual: false,
            // A box running due east, so the centre longitude is not the start's.
            bounds: crate::Bounds {
                min_lat: 46.2,
                max_lat: 46.2,
                min_lng: 7.35,
                max_lng: 7.36,
            },
            start_lat: start.map(|(lat, _)| lat),
            start_lng: start.map(|(_, lng)| lng),
            date: 1_788_000_000.0,
            name: "Morning run".into(),
            distance: 10_000.0,
            duration: 3_600,
        }
    }

    /// Scenario: the map read stores where each ride began, from its
    /// signature, and an activity with no signature has none.
    ///
    /// Expected behaviour: the mark sits at the stored start, else at the
    /// centre of the bounds, and a start with a non-finite coordinate is no
    /// start at all. A mark carries its sport's family and its date.
    #[test]
    fn a_mark_sits_at_the_stored_start_or_else_the_bounds_centre() {
        let at = |start| ActivityMark::of(&kept(start)).map(|m| (m.longitude, m.latitude));

        assert_eq!(at(Some((46.21, 7.351))), Some((7.351, 46.21)));
        assert_eq!(at(None), Some((7.355, 46.2)));
        assert_eq!(at(Some((f64::NAN, 7.351))), Some((7.355, 46.2)));
        assert_eq!(at(Some((46.21, f64::INFINITY))), Some((7.355, 46.2)));

        let mark = ActivityMark::of(&kept(None)).expect("a mark");
        assert_eq!(mark.family, crate::FfiSportFamily::Run);
        assert_eq!(mark.date, 1_788_000_000);
    }

    /// Scenario: an activity whose bounds hold no finite coordinate either.
    ///
    /// Expected behaviour: it has no mark, since a non-finite position makes
    /// the renderer draw nothing for it, or fail.
    #[test]
    fn an_activity_with_nowhere_finite_has_no_mark() {
        let mut activity = kept(None);
        activity.bounds.min_lng = f64::NAN;
        assert_eq!(ActivityMark::of(&activity), None);
    }

    /// Scenario: the marks are written for a clustered source.
    ///
    /// Expected behaviour: one `Point` per mark at six places, `[lng, lat]`,
    /// with `id`, `family` and `date` and no feature id, and the empty
    /// collection for none.
    #[test]
    fn the_marks_are_points_with_their_family_and_date() {
        let mark = ActivityMark::of(&kept(Some((46.21, 7.351)))).expect("a mark");
        let text = marks_collection(&[mark]);
        let value: serde_json::Value = serde_json::from_str(&text).expect("JSON");
        let feature = &value["features"][0];

        assert!(feature.get("id").is_none());
        assert_eq!(feature["properties"]["id"], "a1");
        assert_eq!(feature["properties"]["family"], "Run");
        assert_eq!(feature["properties"]["date"], 1_788_000_000_i64);
        assert_eq!(feature["geometry"]["type"], "Point");
        assert_eq!(
            feature["geometry"]["coordinates"],
            serde_json::json!([7.351, 46.21])
        );
        assert_eq!(marks_collection(&[]), EMPTY_COLLECTION);
    }
}

#[cfg(test)]
mod line_tests {
    use super::*;

    fn point(latitude: f64, longitude: f64) -> GpsPoint {
        GpsPoint {
            latitude,
            longitude,
            elevation: None,
        }
    }

    /// Scenario: the map picks and lights an activity's full track by its feature id, and a line
    /// read off no activity keeps the bare feature.
    ///
    /// Expected behaviour: an activity's line carries its id as the feature's `id` and as
    /// `properties.id`, the key the source promotes to the feature id; the plain line carries
    /// neither; an activity under two finite points has no line, so the empty collection.
    #[test]
    fn an_activity_line_carries_its_id_as_the_feature_id() {
        let points = [point(46.2, 7.35), point(46.21, 7.36)];

        let value: serde_json::Value =
            serde_json::from_str(&activity_line_feature(&points, "a/1")).expect("JSON");
        assert_eq!(value["id"], "a/1");
        assert_eq!(value["properties"]["id"], "a/1");
        assert_eq!(value["geometry"]["type"], "LineString");

        let plain: serde_json::Value = serde_json::from_str(&line_feature(&points)).expect("JSON");
        assert!(plain.get("id").is_none());
        assert_eq!(plain["properties"], serde_json::json!({}));

        assert_eq!(activity_line_feature(&points[..1], "a1"), EMPTY_COLLECTION);
    }
}
