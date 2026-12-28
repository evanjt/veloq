//! The saved routes and sections near a point: the one nearby read, for the record screen and
//! the lists that offer places to ride.

use crate::Bounds;
use crate::persistence::line_simplify::METRES_PER_DEGREE;

/// How far from the point a place's start may lie and still count as nearby.
pub(crate) const NEARBY_RADIUS_METRES: f64 = 2_000.0;

/// How far from the point a place's start may lie and still be offered for a planned session:
/// far enough to drive to, near enough that a place in another country never is.
pub(crate) const FIT_RADIUS_METRES: f64 = 25_000.0;

/// How far apart two starts may lie and still be one place the athlete starts from.
pub(crate) const USUAL_START_RADIUS_METRES: f64 = 1_000.0;

/// The most places the read returns, nearest first, the followed route aside.
pub(crate) const NEARBY_LIMIT: usize = 10;

/// The most points a nearby place's line carries.
pub(crate) const NEARBY_LINE_POINTS: usize = 40;

/// Whether a nearby place is a route or a section.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiNearbyKind")]
pub enum NearbyKind {
    Route,
    Section,
}

/// Both kinds, for a read that lists routes and sections alike.
pub(crate) const ALL_KINDS: &[NearbyKind] = &[NearbyKind::Route, NearbyKind::Section];

/// One route or section near a point, with what a list of them shows.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiNearbyPlace")]
pub struct NearbyPlace {
    pub kind: NearbyKind,
    pub id: String,
    pub name: String,
    pub sport_type: String,
    /// The place's own length in metres.
    /// Unit: metre.
    pub distance_meters: f64,
    /// Unit: metre.
    pub elevation_gain_meters: Option<f64>,
    /// Metres from the point to where the place starts.
    /// Unit: metre.
    pub away_meters: f64,
    /// Whether the place starts within [`NEARBY_RADIUS_METRES`] of the point. A followed route
    /// beyond it is returned so it can be described, but is not offered.
    pub offered: bool,
    /// Unit: second.
    pub best_time_seconds: Option<u32>,
    /// Unix seconds of the best attempt.
    pub best_date: Option<crate::WholeNumber>,
    /// Unit: second.
    pub last_time_seconds: Option<u32>,
    /// Unix seconds of the latest counted attempt.
    pub last_date: Option<crate::WholeNumber>,
    /// Unit: count.
    pub pass_count: u32,
    /// The line simplified to at most [`NEARBY_LINE_POINTS`] points, with elevation where stored.
    #[serde(with = "crate::remote::bytes")]
    pub encoded_coords: Vec<u8>,
    /// The same line as [`pack_line`](crate::persistence::codec::pack_line) writes it, in place of
    /// `encoded_coords`, which is then empty. Present only when the read was asked to pack.
    #[serde(skip_serializing_if = "Option::is_none")]
    /// Unit: varies.
    pub packed_line: Option<Vec<i32>>,
}

/// What the nearby read is asked about a place's line.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiNearbyLineAsk")]
pub struct LineAsk {
    /// The most points a line carries; zero means [`NEARBY_LINE_POINTS`].
    pub max_points: u32,
    /// Whether the line is packed into integers rather than encoded as a polyline.
    pub packed: bool,
}

impl LineAsk {
    /// The line as the ask wants it: capped through the one strider, then encoded or packed.
    pub(crate) fn carry(self, line: &[crate::GpsPoint]) -> (Vec<u8>, Option<Vec<i32>>) {
        let cap = match self.max_points {
            0 => NEARBY_LINE_POINTS,
            n => n as usize,
        };
        let line = crate::persistence::screens::capped_line(line, cap);
        if self.packed {
            (
                Vec::new(),
                Some(crate::persistence::codec::pack_line(&line)),
            )
        } else {
            (crate::persistence::codec::encode_polyline(&line), None)
        }
    }
}

/// The most points a section guide's line carries.
pub(crate) const GUIDE_MAX_POINTS: usize = 64;

/// The fewest points a section guide's line carries, before it adds any for its error.
pub(crate) const GUIDE_MIN_POINTS: usize = 32;

/// How far, in metres, the guide's line may lie from the section's line.
pub(crate) const GUIDE_SHAPE_TOLERANCE_M: f64 = 10.0;

/// How far, in seconds, the guide's interpolated time may lie from the pass's own clock.
pub(crate) const GUIDE_TIME_TOLERANCE_S: f64 = 5.0;

/// How many metres of shape one second of time weighs when choosing the next point to keep.
const GUIDE_SECONDS_WEIGHT: f64 = 3.0;

/// One direction of a section guide: the record's clock along the guide's points.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct GuideDirection {
    /// The pass runs the line from its last point to its first.
    pub reverse: bool,
    /// Seconds at each of the guide's points in the order the pass meets them: the record
    /// pass's clock, 0 at the start gate, [`best_seconds`](Self::best_seconds) at the end gate,
    /// never falling. A reverse direction lists the points from the line's last to its first.
    pub seconds: Vec<f64>,
    /// The best counted time in this direction.
    pub best_seconds: f64,
    /// The most recent counted time in this direction.
    pub last_seconds: f64,
}

/// A section as the watch follows it: its line, its gates and the record's clock in each
/// direction run.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SectionGuide {
    pub id: String,
    /// A digest of everything else the guide carries, below 2^31 so a watch reads it as a
    /// plain number: a new best, a rename or a recut line changes it.
    pub revision: i64,
    /// The name the athlete sees.
    pub name: String,
    pub length_meters: f64,
    /// The line's first point, latitude then longitude in degrees, which the points are measured
    /// from.
    pub origin: [f64; 2],
    /// The line in metres east and north of its first point.
    pub points: Vec<[f64; 2]>,
    /// The start gate's heading then the end gate's, each east then north, for the line's own
    /// direction.
    pub headings: [f64; 4],
    /// One entry per direction with a counted pass in the sport's family.
    pub directions: Vec<GuideDirection>,
    /// Whether the line is within [`GUIDE_SHAPE_TOLERANCE_M`] and every clock within
    /// [`GUIDE_TIME_TOLERANCE_S`] at the points the line has, which a section that still misses
    /// at [`GUIDE_MAX_POINTS`] is not.
    pub within_tolerance: bool,
}

/// The revision of a guide: the first 31 bits of a SHA-256 over its serialised form with the
/// revision itself left at 0, so the same section composed again answers the same number.
pub(crate) fn guide_revision(guide: &SectionGuide) -> i64 {
    let mut unrevised = guide.clone();
    unrevised.revision = 0;
    let bytes = serde_json::to_vec(&unrevised).unwrap_or_default();
    let digest = veloq_link::digest::sha256(&[&bytes]);
    i64::from(u32::from_be_bytes([digest[0], digest[1], digest[2], digest[3]]) & 0x7fff_ffff)
}

/// Metres from the point to `start`.
pub(crate) fn metres_to_point(start: &crate::GpsPoint, latitude: f64, longitude: f64) -> f64 {
    let metres_per_lng_degree = METRES_PER_DEGREE * latitude.to_radians().cos();
    ((start.latitude - latitude) * METRES_PER_DEGREE)
        .hypot((start.longitude - longitude) * metres_per_lng_degree)
}

/// Metres from the fix to the bounding box, zero when the box contains it.
pub(crate) fn metres_from_bounds(bounds: &Bounds, latitude: f64, longitude: f64) -> f64 {
    let metres_per_lng_degree = METRES_PER_DEGREE * latitude.to_radians().cos();
    let d_lat = (bounds.min_lat - latitude)
        .max(0.0)
        .max(latitude - bounds.max_lat);
    let d_lng = (bounds.min_lng - longitude)
        .max(0.0)
        .max(longitude - bounds.max_lng);
    (d_lat * METRES_PER_DEGREE).hypot(d_lng * metres_per_lng_degree)
}

pub(crate) mod pooled {
    use rusqlite::Connection;

    use super::*;
    use crate::persistence::activities::pooled as activities;
    use crate::persistence::fitness::performances::route_performances;
    use crate::persistence::route_lines::MIN_ROUTE_ACTIVITIES;
    use crate::persistence::routes::pooled as routes;

    /// A route's metrics and its performances counted in `family`, `None` when the group is gone
    /// or none of its attempts is in the family.
    fn family_performances(
        conn: &Connection,
        family: Option<&[&str]>,
        group_id: &str,
    ) -> Option<(
        std::collections::HashMap<String, crate::ActivityMetrics>,
        crate::RoutePerformanceResult,
    )> {
        let group = routes::group_by_id(conn, group_id)?;
        let metrics = activities::metrics_for_ids(conn, &group.activity_ids);
        let in_family =
            |m: &crate::ActivityMetrics| family.is_none_or(|f| f.contains(&m.sport_type.as_str()));
        if !metrics.values().any(in_family) {
            return None;
        }
        let performances = route_performances(
            &group.activity_ids,
            Some(&routes::match_info(conn, group_id)),
            &routes::excluded_route_activity_ids(conn, group_id),
            |id| metrics.get(id).filter(|m| in_family(m)).cloned(),
            None,
            None,
            &crate::persistence::ride_identity::outings_among(
                conn,
                group.activity_ids.iter().map(String::as_str),
            ),
        );
        Some((metrics, performances))
    }

    /// The figures a row of a route or a section shows: what lists of nearby places and of the
    /// places under a tap draw beside the name.
    #[derive(Debug, Clone, PartialEq)]
    pub(crate) struct PlaceFigures {
        pub(crate) sport_types: Vec<String>,
        /// The route's representative's distance, or the section's own length, in metres.
        pub(crate) distance_meters: f64,
        /// The representative's gain for a route, the section's own for a section.
        pub(crate) elevation_gain_meters: Option<f64>,
        /// A route's counted attempts, a section's visit count.
        pub(crate) passes: u32,
        /// Moving time in seconds and unix date of the fastest counted attempt.
        pub(crate) best: Option<(u32, i64)>,
        /// Moving time in seconds and unix date of the latest counted attempt.
        pub(crate) last: Option<(u32, i64)>,
        /// The activity that set `best`.
        pub(crate) best_activity_id: Option<String>,
    }

    /// A route's figures, from its attempts counted in `family` (every attempt when `None`).
    /// `None` when the group is gone or none of its attempts counts. One performances read.
    pub(crate) fn route_figures(
        conn: &Connection,
        group_id: &str,
        family: Option<&[&str]>,
    ) -> Option<PlaceFigures> {
        #[cfg(test)]
        crate::heatmap::raster::work::figures_read();
        let (metrics, performances) = family_performances(conn, family, group_id)?;
        let representative = routes::group_by_id(conn, group_id)
            .and_then(|group| metrics.get(&group.representative_id).cloned());
        let mut sport_types: Vec<String> = metrics.values().map(|m| m.sport_type.clone()).collect();
        sport_types.sort();
        sport_types.dedup();
        let timed = |p: &crate::RoutePerformance| (p.moving_time, p.date.0);
        Some(PlaceFigures {
            sport_types,
            distance_meters: representative.as_ref().map_or(0.0, |m| m.distance),
            elevation_gain_meters: representative.map(|m| m.elevation_gain),
            passes: performances.performances.len() as u32,
            best: performances.best.as_ref().map(timed),
            last: performances.performances.last().map(timed),
            best_activity_id: performances.best.as_ref().map(|p| p.activity_id.clone()),
        })
    }

    /// A section's figures, from its row and its counted laps. With a `family`, only the laps of
    /// those sports count, and the passes are their number; the section is then `None` unless a
    /// lap or the section's own sport is in the family. `None` when the section is gone. One
    /// laps read.
    pub(crate) fn section_figures(
        conn: &Connection,
        section_id: &str,
        family: Option<&[&str]>,
    ) -> Option<PlaceFigures> {
        #[cfg(test)]
        crate::heatmap::raster::work::figures_read();
        let (sport_type, distance, gain, visits) = conn
            .query_row(
                "SELECT sport_type, distance_meters, elevation_gain_m, visit_count
                 FROM sections WHERE id = ?1",
                [section_id],
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, f64>(1)?,
                        row.get::<_, Option<f64>>(2)?,
                        row.get::<_, u32>(3)?,
                    ))
                },
            )
            .ok()?;
        let eligible = crate::persistence::records::record_eligible_passes(conn, section_id);
        let sports: std::collections::HashMap<String, String> = conn
            .prepare(
                "SELECT sa.activity_id, m.sport_type
                 FROM section_activities sa
                 JOIN activity_metrics m ON m.activity_id = sa.activity_id
                 WHERE sa.section_id = ?1",
            )
            .and_then(|mut stmt| {
                stmt.query_map([section_id], |row| Ok((row.get(0)?, row.get(1)?)))
                    .map(|rows| rows.filter_map(Result::ok).collect())
            })
            .ok()?;
        let lap_sport =
            |l: &crate::persistence::records::RecordPass| sports.get(&l.activity_id).cloned();
        let in_family = |sport: &str| family.is_none_or(|f| f.contains(&sport));
        let mut sport_types: Vec<String> = Vec::new();
        if family.is_some() {
            sport_types = eligible
                .iter()
                .filter_map(&lap_sport)
                .filter(|s| in_family(s))
                .collect();
            sport_types.sort();
            sport_types.dedup();
            if sport_types.is_empty() && !in_family(&sport_type) {
                return None;
            }
        }
        if sport_types.is_empty() {
            sport_types.push(sport_type);
        }
        let laps: Vec<crate::persistence::records::RecordPass> = eligible
            .into_iter()
            .filter(|l| lap_sport(l).is_some_and(|s| in_family(&s)))
            .collect();
        let passes = if family.is_some() {
            laps.len() as u32
        } else {
            visits
        };
        let best = laps.iter().min_by(|a, b| a.time.total_cmp(&b.time));
        let timed = |l: &crate::persistence::records::RecordPass| (l.time.round() as u32, l.date);
        Some(PlaceFigures {
            sport_types,
            distance_meters: distance,
            elevation_gain_meters: gain,
            passes,
            best: best.map(timed),
            last: laps.last().map(timed),
            best_activity_id: best.map(|l| l.activity_id.clone()),
        })
    }

    /// The routes and sections of `sport`'s family, of the `kinds` asked for, whose start lies
    /// within [`NEARBY_RADIUS_METRES`] of the point, nearest start first, at most
    /// [`NEARBY_LIMIT`] of them: the limit counts only the kinds asked for, so a section never
    /// takes the place of a route the caller lists. Each carries its best and its most recent
    /// counted time with their dates, its passes, its elevation gain and a thinned line with
    /// elevation. The `followed` route is always returned when routes are asked for, last when it
    /// starts outside the radius or past the limit, so what the athlete follows is described by
    /// the same read.
    pub(crate) fn nearby_places(
        conn: &Connection,
        latitude: f64,
        longitude: f64,
        sport: &str,
        kinds: &[NearbyKind],
        followed: Option<&str>,
        line_ask: LineAsk,
    ) -> Vec<NearbyPlace> {
        if !crate::persistence::settings::detection_enabled_from(conn) {
            return Vec::new();
        }
        let family = crate::sport::family_of(sport);
        let mut found: Vec<(f64, NearbyKind, String)> = Vec::new();

        let route_candidates: Vec<crate::persistence::GroupSummary> =
            if kinds.contains(&NearbyKind::Route) {
                routes::group_keys_near(
                    conn,
                    latitude,
                    longitude,
                    NEARBY_RADIUS_METRES,
                    MIN_ROUTE_ACTIVITIES,
                    followed,
                )
                .into_iter()
                .filter(|g| {
                    followed == Some(g.group_id.as_str())
                        || g.bounds.as_ref().is_some_and(|b| {
                            metres_from_bounds(b, latitude, longitude) <= NEARBY_RADIUS_METRES
                        })
                })
                .collect()
            } else {
                Vec::new()
            };
        let representatives: Vec<String> = route_candidates
            .iter()
            .map(|g| g.representative_id.clone())
            .collect();
        let lines: std::collections::HashMap<String, Vec<u8>> =
            activities::map_signatures_for_ids(conn, &representatives)
                .into_iter()
                .map(|s| (s.activity_id, s.encoded_coords))
                .collect();
        for group in &route_candidates {
            let start = lines
                .get(&group.representative_id)
                .and_then(|bytes| crate::persistence::codec::decode_polyline(bytes))
                .and_then(|points| points.into_iter().next());
            if let Some(start) = start {
                let away = metres_to_point(&start, latitude, longitude);
                if away <= NEARBY_RADIUS_METRES || followed == Some(group.group_id.as_str()) {
                    found.push((away, NearbyKind::Route, group.group_id.clone()));
                }
            }
        }
        if kinds.contains(&NearbyKind::Section) {
            for (away, id) in section_starts(conn, latitude, longitude) {
                found.push((away, NearbyKind::Section, id));
            }
        }
        found.sort_by(|a, b| a.0.total_cmp(&b.0).then_with(|| a.2.cmp(&b.2)));

        let mut places = Vec::new();
        for (away, kind, id) in found {
            let is_followed = kind == NearbyKind::Route && followed == Some(id.as_str());
            if places.len() == NEARBY_LIMIT && !is_followed {
                continue;
            }
            let place = match kind {
                NearbyKind::Route => route_place(
                    conn,
                    &family,
                    &id,
                    away,
                    &route_candidates,
                    &lines,
                    line_ask,
                ),
                NearbyKind::Section => section_place(conn, sport, &id, away, line_ask),
            };
            places.extend(place);
        }
        places
    }

    /// The section as the watch follows it: see [`SectionGuide`]. The record always, whatever
    /// reference the athlete chose, because the watch says best. `None` when the section is
    /// gone, has no line or no gates, or no pass in the sport's family has a clock to follow.
    pub(crate) fn section_guide(
        conn: &Connection,
        section_id: &str,
        sport: &str,
    ) -> Option<SectionGuide> {
        use crate::persistence::line_simplify::{Metres, distance, nearest_on_segment};
        use crate::persistence::sections::lap_curves::pass_clock_at;
        use crate::persistence::sections::lap_timing::SectionTiming;

        let (row_name, length, blob, json, rep, rep_start, rep_end, rep_reversed) = conn
            .query_row(
                "SELECT name, distance_meters, polyline_blob, polyline_json,
                        representative_activity_id, rep_start_index, rep_end_index, rep_reversed
                 FROM sections WHERE id = ?1",
                [section_id],
                |row| {
                    Ok((
                        row.get::<_, Option<String>>(0)?,
                        row.get::<_, f64>(1)?,
                        row.get::<_, Option<Vec<u8>>>(2)?,
                        row.get::<_, Option<String>>(3)?,
                        row.get::<_, Option<String>>(4)?,
                        row.get::<_, Option<u32>>(5)?,
                        row.get::<_, Option<u32>>(6)?,
                        row.get::<_, bool>(7)?,
                    ))
                },
            )
            .ok()?;
        let line = crate::persistence::sections::geometry::line(
            conn,
            blob.as_deref(),
            json.as_deref(),
            crate::persistence::sections::geometry::reference(
                rep.as_deref(),
                rep_start,
                rep_end,
                rep_reversed,
            ),
        )
        .ok()?;
        let timing = SectionTiming::from_line(&line, length)?;
        let first = line.first()?;
        let per_lng = METRES_PER_DEGREE * first.latitude.to_radians().cos();
        let metres: Vec<Metres> = line
            .iter()
            .map(|p| {
                [
                    (p.longitude - first.longitude) * per_lng,
                    (p.latitude - first.latitude) * METRES_PER_DEGREE,
                ]
            })
            .collect();
        let mut along = vec![0.0; metres.len()];
        for i in 1..metres.len() {
            along[i] = along[i - 1] + distance(metres[i - 1], metres[i]);
        }

        let overlay = crate::persistence::sections::named::compute::compute_overlay(conn);
        let name = overlay
            .by_section
            .get(section_id)
            .cloned()
            .or(row_name)
            .or_else(|| {
                crate::persistence::sections::numbers::unnamed_label(
                    conn,
                    section_id,
                    &overlay.by_section,
                )
            })
            .unwrap_or_else(|| section_id.to_string());

        let family = crate::sport::family_of(sport);
        let sports: std::collections::HashMap<String, String> = conn
            .prepare(
                "SELECT sa.activity_id, m.sport_type
                 FROM section_activities sa
                 JOIN activity_metrics m ON m.activity_id = sa.activity_id
                 WHERE sa.section_id = ?1",
            )
            .and_then(|mut stmt| {
                stmt.query_map([section_id], |row| Ok((row.get(0)?, row.get(1)?)))
                    .map(|rows| rows.filter_map(Result::ok).collect())
            })
            .ok()?;
        let passes: Vec<(crate::persistence::records::RecordPass, bool)> =
            crate::persistence::records::directed_record_passes(conn, section_id, None)
                .into_iter()
                .filter(|(pass, _)| {
                    sports
                        .get(&pass.activity_id)
                        .is_some_and(|s| family.contains(&s.as_str()))
                })
                .collect();

        let all: Vec<usize> = (0..line.len()).collect();
        let mut directions: Vec<GuideDirection> = Vec::new();
        let mut clocks: Vec<Vec<f64>> = Vec::new();
        for reverse in [false, true] {
            let held: Vec<&crate::persistence::records::RecordPass> = passes
                .iter()
                .filter(|(_, r)| *r == reverse)
                .map(|(p, _)| p)
                .collect();
            let Some(best) = held.iter().min_by(|a, b| a.time.total_cmp(&b.time)) else {
                continue;
            };
            let Some(last) = held.last() else {
                continue;
            };
            let Some((times, _)) = crate::persistence::fitness::performances::laps::time_stream(
                conn,
                &best.activity_id,
            ) else {
                continue;
            };
            let Some(track) =
                crate::persistence::activity::pooled::gps_track(conn, &best.activity_id)
            else {
                continue;
            };
            let end = best.end_index.min(track.len()).min(times.len());
            if track.len() != times.len() || best.start_index >= end {
                continue;
            }
            let Some(clock) = pass_clock_at(
                &line,
                reverse,
                &track[best.start_index..end],
                &times[best.start_index..end],
                best.time,
                &all,
            ) else {
                continue;
            };
            clocks.push(clock);
            directions.push(GuideDirection {
                reverse,
                seconds: Vec::new(),
                best_seconds: best.time,
                last_seconds: last.time,
            });
        }
        if directions.is_empty() {
            return None;
        }

        // The point worst for shape in metres, or for time in seconds times three, over every
        // direction together, until the line is within tolerance and has the points it owes.
        let errors = |kept: &std::collections::BTreeSet<usize>| -> (Option<usize>, f64, f64) {
            let (mut worst, mut worst_score) = (None, -1.0_f64);
            let (mut max_shape, mut max_time) = (0.0_f64, 0.0_f64);
            let ordered: Vec<usize> = kept.iter().copied().collect();
            for pair in ordered.windows(2) {
                let (a, b) = (pair[0], pair[1]);
                let span = along[b] - along[a];
                for i in a + 1..b {
                    let (nearest, _) = nearest_on_segment(metres[i], metres[a], metres[b]);
                    let shape = distance(metres[i], nearest);
                    let fraction = if span > 0.0 {
                        (along[i] - along[a]) / span
                    } else {
                        0.0
                    };
                    let time = clocks
                        .iter()
                        .map(|c| (c[i] - (c[a] + fraction * (c[b] - c[a]))).abs())
                        .fold(0.0_f64, f64::max);
                    max_shape = max_shape.max(shape);
                    max_time = max_time.max(time);
                    let score = shape.max(time * GUIDE_SECONDS_WEIGHT);
                    if score > worst_score {
                        worst_score = score;
                        worst = Some(i);
                    }
                }
            }
            (worst, max_shape, max_time)
        };
        let mut kept: std::collections::BTreeSet<usize> = [0, line.len() - 1].into();
        let within = |shape: f64, time: f64| {
            shape <= GUIDE_SHAPE_TOLERANCE_M && time <= GUIDE_TIME_TOLERANCE_S
        };
        let within_tolerance = loop {
            let (worst, shape, time) = errors(&kept);
            let satisfied = within(shape, time);
            let owed = kept.len() < GUIDE_MIN_POINTS || !satisfied;
            match worst {
                Some(i) if owed && kept.len() < GUIDE_MAX_POINTS => {
                    kept.insert(i);
                }
                _ => break satisfied,
            }
        };
        let kept: Vec<usize> = kept.into_iter().collect();
        for (direction, clock) in directions.iter_mut().zip(&clocks) {
            direction.seconds = if direction.reverse {
                kept.iter().rev().map(|&i| clock[i]).collect()
            } else {
                kept.iter().map(|&i| clock[i]).collect()
            };
        }
        let mut guide = SectionGuide {
            id: section_id.to_string(),
            revision: 0,
            name,
            length_meters: length,
            origin: [first.latitude, first.longitude],
            points: kept.iter().map(|&i| metres[i]).collect(),
            headings: timing.headings(),
            directions,
            within_tolerance,
        };
        guide.revision = super::guide_revision(&guide);
        Some(guide)
    }

    /// Every visible section whose start lies within the radius of the point, as (metres, id).
    fn section_starts(conn: &Connection, latitude: f64, longitude: f64) -> Vec<(f64, String)> {
        let lat_pad = NEARBY_RADIUS_METRES / METRES_PER_DEGREE;
        let lng_pad = lat_pad / latitude.to_radians().cos().abs().max(0.01);
        let sql = format!(
            "SELECT id FROM sections
             WHERE {} AND bounds_min_lat IS NOT NULL
               AND bounds_max_lat >= ?1 AND bounds_min_lat <= ?2
               AND bounds_max_lng >= ?3 AND bounds_min_lng <= ?4",
            crate::persistence::PersistentEngine::VISIBLE_FILTER
        );
        let Ok(mut stmt) = conn.prepare(&sql) else {
            return Vec::new();
        };
        let ids = stmt.query_map(
            rusqlite::params![
                latitude - lat_pad,
                latitude + lat_pad,
                longitude - lng_pad,
                longitude + lng_pad
            ],
            |row| row.get::<_, String>(0),
        );
        let Ok(ids) = ids else {
            return Vec::new();
        };
        let ids: Vec<String> = ids.filter_map(Result::ok).collect();
        ids.into_iter()
            .filter_map(|id| {
                let (lat, lng) = crate::persistence::sections::geometry::section_start(conn, &id)?;
                let start = crate::GpsPoint::new(lat, lng);
                let away = metres_to_point(&start, latitude, longitude);
                (away <= NEARBY_RADIUS_METRES).then_some((away, id))
            })
            .collect()
    }

    pub(crate) fn section_place(
        conn: &Connection,
        sport: &str,
        section_id: &str,
        away: f64,
        line_ask: LineAsk,
    ) -> Option<NearbyPlace> {
        let (name, _, distance, gain, blob, json, rep, rep_start, rep_end, rep_reversed) = conn
            .query_row(
                "SELECT name, sport_type, distance_meters, elevation_gain_m, polyline_blob,
                        polyline_json, representative_activity_id, rep_start_index,
                        rep_end_index, rep_reversed
                 FROM sections WHERE id = ?1",
                [section_id],
                |row| {
                    Ok((
                        row.get::<_, Option<String>>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, f64>(2)?,
                        row.get::<_, Option<f64>>(3)?,
                        row.get::<_, Option<Vec<u8>>>(4)?,
                        row.get::<_, Option<String>>(5)?,
                        row.get::<_, Option<String>>(6)?,
                        row.get::<_, Option<u32>>(7)?,
                        row.get::<_, Option<u32>>(8)?,
                        row.get::<_, bool>(9)?,
                    ))
                },
            )
            .ok()?;
        let family = crate::sport::family_of(sport);
        let figures = section_figures(conn, section_id, Some(&family))?;
        let line = crate::persistence::sections::geometry::line(
            conn,
            blob.as_deref(),
            json.as_deref(),
            crate::persistence::sections::geometry::reference(
                rep.as_deref(),
                rep_start,
                rep_end,
                rep_reversed,
            ),
        )
        .ok()?;

        let (encoded_coords, packed_line) = line_ask.carry(&line);
        Some(NearbyPlace {
            kind: NearbyKind::Section,
            id: section_id.to_string(),
            name: name.unwrap_or_else(|| section_id.to_string()),
            sport_type: sport.to_string(),
            distance_meters: distance,
            elevation_gain_meters: gain,
            away_meters: away,
            offered: away <= NEARBY_RADIUS_METRES,
            best_time_seconds: figures.best.map(|b| b.0),
            best_date: figures.best.map(|b| b.1.into()),
            last_time_seconds: figures.last.map(|l| l.0),
            last_date: figures.last.map(|l| l.1.into()),
            pass_count: figures.passes,
            encoded_coords,
            packed_line,
        })
    }

    fn route_place(
        conn: &Connection,
        family: &[&str],
        group_id: &str,
        away: f64,
        candidates: &[crate::persistence::GroupSummary],
        lines: &std::collections::HashMap<String, Vec<u8>>,
        line_ask: LineAsk,
    ) -> Option<NearbyPlace> {
        let summary = candidates.iter().find(|g| g.group_id == group_id)?;
        let figures = route_figures(conn, group_id, Some(family))?;
        let line = lines
            .get(&summary.representative_id)
            .and_then(|bytes| crate::persistence::codec::decode_polyline(bytes))
            .unwrap_or_default();
        let (encoded_coords, packed_line) = line_ask.carry(&line);
        Some(NearbyPlace {
            kind: NearbyKind::Route,
            id: group_id.to_string(),
            name: summary
                .custom_name
                .clone()
                .unwrap_or_else(|| group_id.to_string()),
            sport_type: summary.sport_types.first().cloned().unwrap_or_default(),
            distance_meters: summary.distance_meters,
            elevation_gain_meters: figures.elevation_gain_meters,
            away_meters: away,
            offered: away <= NEARBY_RADIUS_METRES,
            best_time_seconds: figures.best.map(|b| b.0),
            best_date: figures.best.map(|b| b.1.into()),
            last_time_seconds: figures.last.map(|l| l.0),
            last_date: figures.last.map(|l| l.1.into()),
            pass_count: figures.passes,
            encoded_coords,
            packed_line,
        })
    }
}
