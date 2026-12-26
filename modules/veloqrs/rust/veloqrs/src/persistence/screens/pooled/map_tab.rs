//! The Map tab's read: which activities it keeps, the window it reads them
//! from, and the route and section layers drawn over them.

use super::*;

/// What the map's time window, chips, distance and moving-time bounds and
/// search keep of an activity.
///
/// The one judge of which activities the map shows: the screen read, the
/// start marks and every layer drawn for the filtered activities go through
/// it, so no two of them can disagree about what is kept. It reads the
/// feed's rules: a sport's family is `FfiSportFamily::of`, a name is
/// compared through `fold_name`, and a range keeps both its ends.
pub(crate) struct MapKeeper {
    selected: std::collections::HashSet<String>,
    families: Vec<crate::FfiSportFamily>,
    distance_band: crate::MapDistanceBand,
    is_metric: bool,
    distance: (Option<f64>, Option<f64>),
    moving_time: (Option<f64>, Option<f64>),
    climb: (Option<f64>, Option<f64>),
    climb_per_km: (Option<f64>, Option<f64>),
    needle: String,
}

impl MapKeeper {
    pub(crate) fn new(filter: &crate::FfiMapFilter) -> Self {
        Self {
            selected: filter.sport_types.iter().cloned().collect(),
            families: filter.sport_families.clone(),
            distance_band: filter.distance_band,
            is_metric: filter.is_metric,
            distance: (filter.min_distance, filter.max_distance),
            moving_time: (filter.min_moving_time, filter.max_moving_time),
            climb: (filter.min_climb, filter.max_climb),
            climb_per_km: (filter.min_climb_per_km, filter.max_climb_per_km),
            needle: crate::persistence::name_fold::fold_name(filter.name_needle.trim()),
        }
    }

    /// Whether the filter names a climb, so the read has to take each
    /// activity's climb from its body.
    pub(crate) fn needs_climb(&self) -> bool {
        let named = |(min, max): (Option<f64>, Option<f64>)| min.is_some() || max.is_some();
        named(self.climb) || named(self.climb_per_km)
    }

    /// `climb` is what [`feed_match::Facts::climb`] answers for the
    /// activity, or None where it has none. A bound on a climb figure an
    /// activity has none of keeps nothing, as in the feed.
    pub(crate) fn keeps(
        &self,
        sport_type: &str,
        distance: f64,
        moving_time: u32,
        name: &str,
        climb: Option<f64>,
    ) -> bool {
        let within = |value: f64, (min, max): (Option<f64>, Option<f64>)| {
            min.is_none_or(|m| value >= m) && max.is_none_or(|m| value <= m)
        };
        (self.selected.is_empty() || self.selected.contains(sport_type))
            && (self.families.is_empty()
                || self
                    .families
                    .contains(&crate::FfiSportFamily::of(sport_type)))
            && map_distance_matches(distance, self.distance_band, self.is_metric)
            && within(distance, self.distance)
            && within(f64::from(moving_time), self.moving_time)
            && self.keeps_climb(distance, climb)
            && (self.needle.is_empty()
                || crate::persistence::name_fold::fold_name(name).contains(&self.needle))
    }
}

impl MapKeeper {
    fn keeps_climb(&self, distance: f64, climb: Option<f64>) -> bool {
        let within = |value: Option<f64>, (min, max): (Option<f64>, Option<f64>)| {
            (min.is_none() && max.is_none())
                || value.is_some_and(|v| min.is_none_or(|m| v >= m) && max.is_none_or(|m| v <= m))
        };
        within(climb, self.climb)
            && within(
                crate::persistence::feed_match::climb_per_km(climb, Some(distance)),
                self.climb_per_km,
            )
    }
}

/// The wire window of a filter: its oldest and newest time, open ends
/// reaching every date.
pub(crate) fn map_window_bounds(filter: &crate::FfiMapFilter) -> (i64, i64) {
    (
        filter
            .oldest_ts
            .map_or(i64::MIN, crate::ffi_types::int_from_wire),
        filter
            .newest_ts
            .map_or(i64::MAX, crate::ffi_types::int_from_wire),
    )
}

/// The activities with a track the map keeps in the window, newest first,
/// the order `map_screen_data` lists them in.
pub(crate) fn map_kept_activities(
    conn: &Connection,
    filter: &crate::FfiMapFilter,
) -> rusqlite::Result<Vec<crate::persistence::MapActivityComplete>> {
    let (start_date, end_date) = map_window_bounds(filter);
    let keep = MapKeeper::new(filter);
    let window = map_window(conn, start_date, end_date, keep.needs_climb())?;
    Ok(window
        .drawn
        .into_iter()
        .filter(|activity| {
            keep.keeps(
                &activity.sport_type,
                activity.distance,
                activity.duration,
                &activity.name,
                window.climbs.get(&activity.activity_id).copied().flatten(),
            )
        })
        .collect())
}

/// The two layers a map read may carry. `None` leaves a layer out; `Some`
/// asks for it, holding the stamp of the copy the caller already has, if
/// any.
#[derive(Debug, Clone, Copy, Default)]
pub struct MapLayers {
    pub route_lines: Option<Option<f64>>,
    pub sections: Option<Option<f64>>,
    /// Whether the filter narrows the heatmap as well as the marks.
    pub heatmap_follows_filter: bool,
}

/// The screen itself, given the chips whoever asked for it is entitled to.
pub(crate) fn screen_data(
    conn: &Connection,
    filter: &crate::FfiMapFilter,
    layers: MapLayers,
    available_sport_types: Vec<String>,
) -> crate::FfiMapScreenData {
    let (start_date, end_date) = map_window_bounds(filter);
    // Taken before either layer is read, so a commit while they are read
    // moves the next stamp rather than hiding under this one. The filters
    // narrow the activities alone, so a filter change re-reads under the
    // same stamp and a layer the caller holds is not shipped again.
    let stamp = crate::persistence::read_cache::stamp(conn).map(|stamp| stamp as f64);
    let holds = |held: Option<f64>| stamp.is_some() && held == stamp;
    // A window that cannot be read names no cause rather than a wrong one.
    let keep = MapKeeper::new(filter);
    let (window, trackless, climbs, readable) =
        match map_window(conn, start_date, end_date, keep.needs_climb()) {
            Ok(window) => (window.drawn, window.trackless, window.climbs, true),
            Err(e) => {
                log::warn!("[map] window: {e:?}");
                (Vec::new(), Vec::new(), Default::default(), false)
            }
        };
    let climb_of = |id: &str| climbs.get(id).copied().flatten();
    let mapped = window.len() as u32;
    let category_counts = crate::FfiSportFamily::ALL
        .into_iter()
        .map(|family| crate::ffi_types::FfiMapCategoryCount {
            family,
            count: window
                .iter()
                .filter(|activity| crate::FfiSportFamily::of(&activity.sport_type) == family)
                .count() as u32,
        })
        .collect();
    // The chip counts above are of the window alone, so a search does not
    // empty the chips that would widen it again.
    let activities = window
        .into_iter()
        .filter(|activity| {
            keep.keeps(
                &activity.sport_type,
                activity.distance,
                activity.duration,
                &activity.name,
                climb_of(&activity.activity_id),
            )
        })
        .collect::<Vec<_>>();
    let unmapped = trackless
        .iter()
        .filter(|row| {
            keep.keeps(
                &row.sport_type,
                row.distance,
                row.moving_time,
                &row.name,
                climb_of(&row.activity_id),
            )
        })
        .fold(crate::FfiMapUnmapped::default(), |mut counts, row| {
            if row.owed {
                counts.downloading += 1;
            } else {
                counts.without_gps += 1;
            }
            counts
        });
    let heatmap_token = crate::persistence::tiles::publish_kept(
        activities
            .iter()
            .map(|activity| activity.activity_id.clone()),
        layers.heatmap_follows_filter,
    );
    // The window holds every activity the library counts and the filters
    // drop none of its tracks, so the marks are the whole library's.
    let library = activity_count(conn);
    let whole_library = readable
        && mapped + trackless.len() as u32 == library
        && activities.len() == mapped as usize;
    let marks_key = crate::basemap::publish_marks(&activities, whole_library);
    let opening_frame = map_frame::opening_frame(&activities);
    // The cause is read off the whole window, before the filters, since
    // a filter is the first cause it names.
    let empty_reason = if activities.is_empty() && readable {
        let pending = trackless.iter().filter(|row| row.owed).count() as u32;
        map_empty_reason(
            mapped + trackless.len() as u32,
            mapped,
            0,
            pending,
            crate::persistence::empty_reason::library_empty(conn),
        )
    } else {
        None
    };
    let (route_count, route_lines) = match layers.route_lines {
        // Matching off, no route is stored for the map to count or draw.
        _ if !crate::persistence::settings::detection_enabled_from(conn) => (0, None),
        Some(held) => route_line_layer(conn, stamp, holds(held)),
        // Off, the read takes the count column alone: no route group or
        // track is touched.
        None => (
            crate::persistence::route_lines::pooled::route_count(conn).unwrap_or_default(),
            None,
        ),
    };
    let kept_bounds = kept_bounds(&activities);
    let kept_count = activities.len() as u32;
    let results = activities.into_iter().take(MAP_RESULT_LIMIT).collect();
    crate::FfiMapScreenData {
        activity_count: library,
        available_sport_types,
        category_counts,
        kept_count,
        kept_bounds,
        results,
        route_count,
        route_lines,
        section_count: crate::persistence::sections::queries::pooled::section_count(conn),
        sections: layers
            .sections
            .map(|held| section_layer(conn, stamp, holds(held))),
        empty_reason,
        unmapped,
        heatmap_token,
        marks_key,
        opening_frame,
    }
}

/// How many kept activities a read lists, the newest first: what a name search shows.
pub(crate) const MAP_RESULT_LIMIT: usize = 5;

/// The box around every kept activity, `None` while there is none or a bound is not finite.
fn kept_bounds(kept: &[crate::persistence::MapActivityComplete]) -> Option<crate::Bounds> {
    let first = kept.first()?.bounds.clone();
    let all = kept.iter().skip(1).fold(first, |mut box_, a| {
        box_.min_lat = box_.min_lat.min(a.bounds.min_lat);
        box_.max_lat = box_.max_lat.max(a.bounds.max_lat);
        box_.min_lng = box_.min_lng.min(a.bounds.min_lng);
        box_.max_lng = box_.max_lng.max(a.bounds.max_lng);
        box_
    });
    [all.min_lat, all.max_lat, all.min_lng, all.max_lng]
        .iter()
        .all(|v| v.is_finite())
        .then_some(all)
}

/// One activity the map draws, by id: `None` while it has no stored track or is unknown.
pub fn map_activity(
    conn: &Connection,
    activity_id: &str,
) -> rusqlite::Result<Option<crate::persistence::MapActivityComplete>> {
    use rusqlite::OptionalExtension;
    conn.query_row(
        "SELECT m.activity_id, m.name, m.sport_type, m.date, m.distance, m.moving_time,
                a.min_lat, a.max_lat, a.min_lng, a.max_lng,
                s.start_point_lat, s.start_point_lng
         FROM activity_metrics m
         JOIN activities a ON a.id = m.activity_id
         LEFT JOIN signatures s ON s.activity_id = m.activity_id
         WHERE m.activity_id = ?1",
        [activity_id],
        |row| {
            let sport_type: String = row.get(2)?;
            let start_lat: Option<f64> = row.get(10)?;
            let start_lng: Option<f64> = row.get(11)?;
            Ok(crate::persistence::MapActivityComplete {
                activity_id: row.get(0)?,
                name: row.get(1)?,
                is_virtual: crate::sport::is_virtual(&sport_type),
                sport_type,
                date: row.get(3)?,
                distance: row.get(4)?,
                duration: row.get(5)?,
                bounds: crate::Bounds {
                    min_lat: row.get(6)?,
                    max_lat: row.get(7)?,
                    min_lng: row.get(8)?,
                    max_lng: row.get(9)?,
                },
                start_lat: start_lat.filter(|_| start_lng.is_some()),
                start_lng: start_lng.filter(|_| start_lat.is_some()),
            })
        },
    )
    .optional()
}

/// The route count and, when the layer is read, the layer.
type RouteLines = (u32, Option<crate::ffi_types::FfiRouteLineLayer>);

/// The route-line layer a map read carries, with the route count beside it.
///
/// Held by the caller, the read takes the count column alone; otherwise it
/// takes the one layer row. Neither touches a route group or a track. The
/// Map tab's read and the detail maps' context read both build the layer
/// here.
fn route_line_layer(conn: &Connection, stamp: Option<f64>, held: bool) -> RouteLines {
    if held {
        return match crate::persistence::route_lines::pooled::counted_generation(conn) {
            Ok(Some((generation, count))) => (
                count,
                Some(crate::ffi_types::FfiRouteLineLayer {
                    generation: generation as f64,
                    stamp,
                    routes: None,
                }),
            ),
            _ => (0, None),
        };
    }
    match crate::persistence::route_lines::pooled::layer_with_generation(conn) {
        Ok(Some((generation, lines))) => {
            // Names and sizes change without a regroup, so they are
            // read beside the layer rather than stored in it.
            let ids: Vec<&str> = lines.iter().map(|line| line.route_id.as_str()).collect();
            let names = crate::persistence::routes::pooled::route_names_for(conn, &ids);
            let sizes =
                crate::persistence::routes::pooled::activity_counts_and_distances(conn, &ids);
            let routes = lines
                .into_iter()
                .map(|line| {
                    let (activity_count, distance_meters) =
                        sizes.get(&line.route_id).copied().unwrap_or_default();
                    crate::ffi_types::FfiRouteLine {
                        name: names.get(&line.route_id).cloned().unwrap_or_default(),
                        activity_count,
                        distance_meters,
                        route_id: line.route_id,
                        route_number: line.number,
                        polyline: line.polyline,
                    }
                })
                .collect::<Vec<_>>();
            (
                routes.len() as u32,
                Some(crate::ffi_types::FfiRouteLineLayer {
                    generation: generation as f64,
                    stamp,
                    routes: Some(routes),
                }),
            )
        }
        _ => (0, None),
    }
}

/// The section overlay a map read carries, shipped unless the caller holds it.
fn section_layer(conn: &Connection, stamp: Option<f64>, held: bool) -> crate::FfiMapSectionLayer {
    crate::FfiMapSectionLayer {
        stamp,
        sections: (!held).then(|| map_section_list(conn).as_ref().clone()),
    }
}

/// The library's sections and routes alone, for a detail map that draws
/// them under its subject. The same two layers, stamped the same way, as
/// [`screen_data`] carries, without the activities.
pub fn map_context_layers(
    conn: &Connection,
    held_sections: Option<f64>,
    held_routes: Option<f64>,
) -> crate::FfiMapContextLayers {
    // Taken before either layer is read, as in `screen_data`.
    let stamp = crate::persistence::read_cache::stamp(conn).map(|stamp| stamp as f64);
    let holds = |held: Option<f64>| stamp.is_some() && held == stamp;
    crate::FfiMapContextLayers {
        sections: Some(section_layer(conn, stamp, holds(held_sections))),
        routes: route_line_layer(conn, stamp, holds(held_routes)).1,
    }
}

/// The sections the map draws, read once per database state: the list the
/// phone's overlay and the linked browser's section layer both come from.
/// Each line is already thinned to the collection tolerance, so both draw
/// the same one; a section's own read keeps its full line.
pub(crate) fn map_section_list(conn: &Connection) -> std::sync::Arc<Vec<crate::FfiMapSection>> {
    crate::persistence::read_cache::map_sections(conn, || {
        let mut sections = crate::persistence::sections::pooled::map_sections(
            conn,
            None,
            Some(1),
            &crate::persistence::sections::named::pooled::overlay_names(conn),
        );
        for section in &mut sections {
            if let Some(points) =
                crate::persistence::codec::decode_polyline(&section.encoded_polyline)
            {
                section.encoded_polyline = crate::persistence::codec::encode_polyline(
                    &crate::basemap::for_collection(&points),
                );
            }
        }
        sections
    })
}

/// Why the map draws nothing, or `None` while it draws anything.
/// `window` counts the activities in the date window, `mapped` those of
/// them with a stored track, `shown` the tracks left after the sport,
/// distance and name filters, and `pending` the window's tracks still to
/// download. `library_empty` says nothing is stored at all, which answers
/// ahead of every period and GPS cause. Filters answer next, since loosening
/// them draws at once.
pub(crate) fn map_empty_reason(
    window: u32,
    mapped: u32,
    shown: u32,
    pending: u32,
    library_empty: bool,
) -> Option<crate::FfiMapEmptyReason> {
    if shown > 0 {
        None
    } else if library_empty {
        Some(crate::FfiMapEmptyReason::LibraryEmpty)
    } else if mapped > 0 {
        Some(crate::FfiMapEmptyReason::Filtered { mapped })
    } else if window == 0 {
        Some(crate::FfiMapEmptyReason::NoActivities)
    } else if pending > 0 {
        Some(crate::FfiMapEmptyReason::TracksPending {
            activities: window,
            pending,
        })
    } else {
        Some(crate::FfiMapEmptyReason::NoGps { activities: window })
    }
}

fn map_distance_matches(distance: f64, band: crate::MapDistanceBand, is_metric: bool) -> bool {
    let (xshort, short, medium) = if is_metric {
        (5_000.0, 10_000.0, 50_000.0)
    } else {
        (4_828.0, 9_656.0, 48_280.0)
    };
    match band {
        crate::MapDistanceBand::All => true,
        crate::MapDistanceBand::XShort => distance < xshort,
        crate::MapDistanceBand::Short => distance >= xshort && distance < short,
        crate::MapDistanceBand::Medium => distance >= short && distance < medium,
        crate::MapDistanceBand::Long => distance >= medium,
    }
}

/// The library total, including activities whose GPS has not arrived.
pub(crate) fn activity_count(conn: &Connection) -> u32 {
    crate::persistence::activities::pooled::library_count(conn).unwrap_or_else(|e| {
        log::warn!("[map] activity count: {e:?}");
        0
    })
}

/// The sports the filter chips offer.
pub(crate) fn available_sport_types(conn: &Connection) -> Vec<String> {
    crate::persistence::fitness::derivations::pooled::try_available_sport_types(conn)
        .unwrap_or_else(|e| {
            log::warn!("[map] sport types: {e:?}");
            Vec::new()
        })
}

/// An activity in the map's date window with no stored track, carrying
/// what the filters read and whether its download is still owed.
pub(crate) struct TracklessActivity {
    pub activity_id: String,
    pub sport_type: String,
    pub distance: f64,
    pub moving_time: u32,
    pub name: String,
    pub owed: bool,
}

/// The activities in a date window, before the map's chip, distance and
/// name filters: those with a stored track, which the map draws, and
/// those without.
pub(crate) struct MapWindow {
    pub drawn: Vec<crate::persistence::MapActivityComplete>,
    pub trackless: Vec<TracklessActivity>,
    /// Each activity's climb as the feed's matcher reads it, None where it
    /// has none. Filled only when the read is asked for climbs.
    pub climbs: std::collections::HashMap<String, Option<f64>>,
}

/// Activities inside a date window, before map chip and distance filters.
pub fn map_activities_filtered(
    conn: &Connection,
    start_date: i64,
    end_date: i64,
) -> Vec<crate::persistence::MapActivityComplete> {
    map_window(conn, start_date, end_date, false)
        .map(|window| window.drawn)
        .unwrap_or_else(|e| {
            log::warn!("[map] window: {e:?}");
            Vec::new()
        })
}

/// Every activity with a metrics row in the window, split by whether it
/// has a stored track. An activity with no metrics row has no date to place
/// it in the window, so it is not counted. The signature is a left join,
/// since one that has not been derived yet still draws, without its
/// marker. The census is read only for a row with no track, and is the one
/// place a trackless row learns whether its download is owed.
pub(crate) fn map_window(
    conn: &Connection,
    start_date: i64,
    end_date: i64,
    with_climb: bool,
) -> rusqlite::Result<MapWindow> {
    // The body is joined only for a filter that names a climb, so an
    // unfiltered read costs what it did.
    let (climb, bodies) = if with_climb {
        (
            crate::persistence::feed_match::climb_sql("b.raw"),
            "LEFT JOIN activity_bodies b ON b.activity_id = m.activity_id",
        )
    } else {
        ("NULL".to_owned(), "")
    };
    let mut stmt = conn.prepare(&format!(
        "SELECT m.activity_id, m.name, m.sport_type, m.date, m.distance, m.moving_time,
                a.id IS NOT NULL,
                a.min_lat, a.max_lat, a.min_lng, a.max_lng,
                s.start_point_lat, s.start_point_lng,
                CASE WHEN a.id IS NULL THEN {owed} ELSE 0 END,
                {climb}
         FROM activity_metrics m
         {bodies}
         LEFT JOIN activities a ON a.id = m.activity_id
         LEFT JOIN signatures s ON a.id IS NOT NULL AND s.activity_id = m.activity_id
         WHERE m.date >= ?1 AND m.date <= ?2
         ORDER BY m.date DESC, m.activity_id",
        owed = crate::persistence::activities::METRICS_TRACK_OWED.as_str(),
    ))?;
    let mut window = MapWindow {
        drawn: Vec::new(),
        trackless: Vec::new(),
        climbs: std::collections::HashMap::new(),
    };
    let mut rows = stmt.query(rusqlite::params![start_date, end_date])?;
    while let Some(row) = rows.next()? {
        let sport_type: String = row.get(2)?;
        if with_climb {
            window.climbs.insert(row.get(0)?, row.get(14)?);
        }
        if !row.get::<_, bool>(6)? {
            window.trackless.push(TracklessActivity {
                activity_id: row.get(0)?,
                name: row.get(1)?,
                sport_type,
                distance: row.get(4)?,
                moving_time: row.get(5)?,
                owed: row.get(13)?,
            });
            continue;
        }
        let start_lat: Option<f64> = row.get(11)?;
        let start_lng: Option<f64> = row.get(12)?;
        window.drawn.push(crate::persistence::MapActivityComplete {
            activity_id: row.get(0)?,
            name: row.get(1)?,
            is_virtual: crate::sport::is_virtual(&sport_type),
            sport_type,
            date: row.get(3)?,
            distance: row.get(4)?,
            duration: row.get(5)?,
            bounds: crate::Bounds {
                min_lat: row.get(7)?,
                max_lat: row.get(8)?,
                min_lng: row.get(9)?,
                max_lng: row.get(10)?,
            },
            start_lat: start_lat.filter(|_| start_lng.is_some()),
            start_lng: start_lng.filter(|_| start_lat.is_some()),
        });
    }
    Ok(window)
}

#[cfg(test)]
mod empty_reason_tests {
    use super::map_empty_reason;
    use crate::FfiMapEmptyReason as Reason;

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_empty_library_answers_ahead_of_period_and_gps_causes() {
        assert_eq!(
            map_empty_reason(0, 0, 0, 0, true),
            Some(Reason::LibraryEmpty)
        );
        // One indoor activity stored: no GPS, not an empty library.
        assert_eq!(
            map_empty_reason(1, 0, 0, 0, false),
            Some(Reason::NoGps { activities: 1 })
        );
        // An activity outside the window: no activities in the period.
        assert_eq!(
            map_empty_reason(0, 0, 0, 0, false),
            Some(Reason::NoActivities)
        );
    }
}
