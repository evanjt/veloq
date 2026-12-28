use super::*;

/// The deepest zoom a heatmap tile is drawn at, and the shallowest.
pub(in crate::remote::protocol) const HEATMAP_ZOOMS: std::ops::RangeInclusive<u32> = 1..=17;

/// The phone's map read with its line layers left out. The layers are
/// fetched by URL as GeoJSON written in Rust, so no polyline crosses the link.
pub(in crate::remote::protocol) fn map_screen(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkMapAsk = params(ask)?;
    let screen = crate::persistence::screens::pooled::map_screen_data(
        conn,
        &ask.filter(),
        crate::persistence::screens::pooled::MapLayers::default(),
    );
    let activities = crate::persistence::screens::pooled::map_kept_activities(conn, &ask.filter())
        .map_err(|error| error.to_string())?;
    let route_generation = crate::persistence::route_lines::pooled::counted_generation(conn)
        .ok()
        .flatten()
        .map(|(generation, _)| generation as f64);
    let section_stamp = crate::persistence::read_cache::stamp(conn).map(|stamp| stamp as f64);
    to_result(&FfiLinkMapScreen {
        screen,
        activities,
        route_generation,
        section_stamp,
    })
}

pub(in crate::remote::protocol) fn geo_route_lines(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let _: FfiLinkNoAsk = params(ask)?;
    let text = crate::basemap::route_lines_collection(conn).map_err(|error| error.to_string())?;
    to_result(&FfiLinkGeoText {
        text,
        packed_line: None,
    })
}

/// The lines of the activities the map filters keep, from the one filter `map.screen` reads
/// through, so the marks and the lines cannot disagree.
pub(in crate::remote::protocol) fn geo_tracks(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkGeoTracksAsk = params(ask)?;
    let kept = crate::persistence::screens::pooled::map_kept_activities(conn, &ask.filter())
        .map_err(|error| error.to_string())?;
    let layer = crate::basemap::tracks_collection(conn, &kept, ask.limit as usize);
    to_result(&FfiLinkGeoTracks {
        text: layer.text,
        count: layer.count,
        drawn: layer.drawn,
    })
}

/// One activity's stored line as the phone's `veloq-geo` track URL answers it.
pub(in crate::remote::protocol) fn geo_track(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkActivityAsk = params(ask)?;
    to_result(&FfiLinkGeoText {
        packed_line: None,
        text: crate::basemap::track_collection(conn, &ask.id),
    })
}

/// One activity's GPX file as the phone's own share builds it.
pub(in crate::remote::protocol) fn export_activity_gpx(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    use crate::persistence::export::{ActivityGpx, activity_gpx_file_from};

    let ask: FfiLinkActivityAsk = params(ask)?;
    let (outcome, file) = match activity_gpx_file_from(conn, &ask.id)? {
        ActivityGpx::Ready(file) => ("ready", Some(file)),
        ActivityGpx::NoTrack => ("noTrack", None),
        ActivityGpx::TrimmedAway => ("trimmedAway", None),
    };
    to_result(&FfiLinkActivityGpx {
        outcome: outcome.to_string(),
        file,
    })
}

/// One activity's FIT file as the phone's own share builds it.
pub(in crate::remote::protocol) fn export_activity_fit(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    use crate::persistence::export::{ActivityFit, activity_fit_file_from};

    let ask: FfiLinkActivityAsk = params(ask)?;
    let (outcome, file) = match activity_fit_file_from(conn, &ask.id)? {
        ActivityFit::Ready(file) => ("ready", Some(file)),
        ActivityFit::NoRows => ("noRows", None),
        ActivityFit::NoTimes => ("noTimes", None),
        ActivityFit::TrimmedAway => ("trimmedAway", None),
    };
    to_result(&FfiLinkActivityFit {
        outcome: outcome.to_string(),
        file,
    })
}

/// One activity's kept FIT original, as stored.
pub(in crate::remote::protocol) fn export_activity_original_fit(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkActivityAsk = params(ask)?;
    let (outcome, file) =
        match crate::persistence::export::activity_original_fit_from(conn, &ask.id)? {
            Some(file) => ("ready", Some(file)),
            None => ("noOriginal", None),
        };
    to_result(&FfiLinkActivityFit {
        outcome: outcome.to_string(),
        file,
    })
}

/// One activity's strength session as the JSON file the phone's share writes.
pub(in crate::remote::protocol) fn export_strength_json(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkActivityAsk = params(ask)?;
    strength_file(crate::persistence::export::strength::strength_session_json(
        conn, &ask.id,
    )?)
}

/// One activity's strength session as the CSV file the phone's share writes.
pub(in crate::remote::protocol) fn export_strength_csv(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkActivityAsk = params(ask)?;
    strength_file(crate::persistence::export::strength::strength_session_csv(
        conn, &ask.id,
    )?)
}

/// A saved workout as the file the engine writes in the asked form.
pub(in crate::remote::protocol) fn export_strength_workout(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    use crate::persistence::export::strength;

    let ask: FfiLinkWorkoutFileAsk = params(ask)?;
    let (filename, content) = match ask.form.as_str() {
        "json" => {
            let file = strength::strength_workout_json(conn, &ask.id).map_err(|e| e.to_string())?;
            (file.filename, file.content.into_bytes())
        }
        "fit" => {
            let file = strength::strength_workout_fit(conn, &ask.id).map_err(|e| e.to_string())?;
            (file.filename, file.bytes)
        }
        other => return Err(format!("unknown workout form: {other}")),
    };
    to_result(&FfiLinkWorkoutFile { filename, content })
}

pub(super) fn strength_file(
    file: Option<crate::persistence::export::strength::StrengthFile>,
) -> Result<Value, String> {
    let outcome = if file.is_some() { "ready" } else { "noSets" };
    to_result(&FfiLinkStrengthFile {
        outcome: outcome.to_string(),
        file,
    })
}

/// One route's representative track as the phone's GPX share writes it. An id that is not a route
/// is an error, so a line the trim removes is told apart from a route that is not there.
pub(in crate::remote::protocol) fn export_route_gpx(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkCourseAsk = params(ask)?;
    known_route(conn, &ask.id)?;
    let file =
        crate::persistence::export::route_gpx_file_from(conn, &ask.id, ask.sport.as_deref())?;
    to_result(&FfiLinkGpxFile { file })
}

/// One route's representative line as the phone's FIT share writes it.
pub(in crate::remote::protocol) fn export_route_fit(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkCourseAsk = params(ask)?;
    known_route(conn, &ask.id)?;
    let file =
        crate::persistence::export::route_fit_course_from(conn, &ask.id, ask.sport.as_deref())?;
    to_result(&FfiLinkFitFile { file })
}

/// One section's stored line as the phone's GPX share writes it.
pub(in crate::remote::protocol) fn export_section_gpx(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkCourseAsk = params(ask)?;
    known_section(conn, &ask.id)?;
    let file =
        crate::persistence::export::section_gpx_file_from(conn, &ask.id, ask.sport.as_deref())?;
    to_result(&FfiLinkGpxFile { file })
}

/// One section's stored line as the phone's FIT share writes it.
pub(in crate::remote::protocol) fn export_section_fit(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkCourseAsk = params(ask)?;
    known_section(conn, &ask.id)?;
    let file =
        crate::persistence::export::section_fit_course_from(conn, &ask.id, ask.sport.as_deref())?;
    to_result(&FfiLinkFitFile { file })
}

/// One activity's matched sections, its portions of them and its record
/// holdings, from the detail read's own fields.
pub(in crate::remote::protocol) fn geo_activity_overlay(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkActivityAsk = params(ask)?;
    let detail = crate::persistence::screens::pooled::activity_detail_data(
        conn,
        &ask.id,
        MIN_ROUTE_ACTIVITIES,
    );
    let sections: Vec<_> = detail
        .matched_sections
        .iter()
        .map(|s| crate::basemap::OverlaySection {
            id: &s.id,
            name: s.name.as_deref(),
            polyline: &s.encoded_polyline,
        })
        .collect();
    let traces: Vec<(&str, &[u8])> = detail
        .section_traces
        .iter()
        .map(|t| (t.section_id.as_str(), t.encoded_coords.as_slice()))
        .collect();
    let encounters: Vec<_> = detail
        .encounters
        .iter()
        .map(|e| crate::basemap::OverlayEncounter {
            section_id: &e.section_id,
            direction: &e.direction,
            is_pr: e.is_pr,
        })
        .collect();
    let pr_ids: Vec<&str> = detail.pr_section_ids.iter().map(String::as_str).collect();
    to_result(&FfiLinkGeoText {
        packed_line: None,
        text: crate::basemap::activity_overlay_features(&sections, &traces, &encounters, &pr_ids),
    })
}

pub(in crate::remote::protocol) fn geo_sections(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let _: FfiLinkNoAsk = params(ask)?;
    to_result(&FfiLinkGeoText {
        packed_line: None,
        text: crate::basemap::sections_collection(conn),
    })
}

pub(in crate::remote::protocol) fn geo_route(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkGeoGroupAsk = params(ask)?;
    to_result(&FfiLinkGeoText {
        packed_line: None,
        text: crate::basemap::route_feature(conn, &ask.group_id),
    })
}

pub(in crate::remote::protocol) fn geo_route_latest(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkGeoGroupAsk = params(ask)?;
    to_result(&FfiLinkGeoText {
        packed_line: None,
        text: crate::basemap::route_latest_feature(conn, &ask.group_id),
    })
}

pub(in crate::remote::protocol) fn geo_route_attempts(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkGeoGroupAsk = params(ask)?;
    to_result(&FfiLinkGeoText {
        packed_line: None,
        text: crate::basemap::route_attempts_collection(conn, &ask.group_id),
    })
}

pub(in crate::remote::protocol) fn geo_section(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkGeoSectionLineAsk = params(ask)?;
    if !ask.packed {
        return to_result(&FfiLinkGeoText {
            text: crate::basemap::section_feature(conn, &ask.section_id),
            packed_line: None,
        });
    }
    let line = crate::persistence::sections::geometry::stored_line(conn, &ask.section_id)?;
    let line = crate::persistence::screens::capped_line(&line, ask.max_points as usize);
    to_result(&FfiLinkGeoText {
        text: String::new(),
        packed_line: Some(crate::persistence::codec::pack_line(&line)),
    })
}

pub(in crate::remote::protocol) fn nearby_places(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkNearbyAsk = params(ask)?;
    if !ask.latitude.is_finite() || !ask.longitude.is_finite() {
        return Err("the point is not finite".to_owned());
    }
    let kinds = if ask.kinds.is_empty() {
        crate::persistence::nearby_routes::ALL_KINDS.to_vec()
    } else {
        ask.kinds
    };
    to_result(&FfiLinkNearbyPlaces {
        places: crate::persistence::nearby_routes::pooled::nearby_places(
            conn,
            ask.latitude,
            ask.longitude,
            &ask.sport,
            &kinds,
            ask.followed_route_id.as_deref(),
            crate::persistence::nearby_routes::LineAsk {
                max_points: ask.max_points,
                packed: ask.packed,
            },
        ),
    })
}

pub(in crate::remote::protocol) fn nearby_fit(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkFitAsk = params(ask)?;
    if !ask.latitude.is_finite() || !ask.longitude.is_finite() {
        return Err("the point is not finite".to_owned());
    }
    let found = crate::persistence::screens::fitting_places::fitting_places(
        conn,
        ask.owner,
        &ask.key,
        Some((ask.latitude, ask.longitude)),
        ask.terrain,
        crate::persistence::nearby_routes::LineAsk {
            max_points: ask.max_points,
            packed: ask.packed,
        },
    );
    to_result(&FfiLinkNearbyFit {
        anchor: found.anchor,
        places: found.places,
    })
}

pub(in crate::remote::protocol) fn geo_section_version(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkGeoSectionVersionAsk = params(ask)?;
    if !ask.version.is_finite() || ask.version.fract() != 0.0 {
        return Err("version is not a whole number".to_owned());
    }
    to_result(&FfiLinkGeoText {
        packed_line: None,
        text: crate::basemap::section_version_feature(
            conn,
            &ask.section_id,
            crate::ffi_types::int_from_wire(ask.version),
        ),
    })
}

pub(in crate::remote::protocol) fn geo_section_passes(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkGeoSectionAsk = params(ask)?;
    to_result(&FfiLinkGeoText {
        packed_line: None,
        text: crate::basemap::section_passes_collection(conn, &ask.section_id),
    })
}

/// The tile the heatmap serves over a base, as the phone's own tile source
/// answers it, so a tile the pass drew is the same bytes on both.
pub(in crate::remote::protocol) fn heatmap_tile(
    _conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkHeatmapTileAsk = params(ask)?;
    let base = crate::heatmap::raster::HeatmapBase::from_name(&ask.base)
        .ok_or_else(|| format!("no heatmap base {}", ask.base))?;
    if !HEATMAP_ZOOMS.contains(&ask.z) {
        return Err(format!("zoom {} is outside the heatmap's range", ask.z));
    }
    let z = ask.z as u8;
    let span = 1u32 << z;
    if ask.x >= span || ask.y >= span {
        return Err(format!("tile {z}/{}/{} is off the world", ask.x, ask.y));
    }
    to_result(&FfiLinkHeatmapTile {
        png: crate::basemap::heatmap_tile(base, z, ask.x, ask.y),
    })
}

/// What lies under a click on the heatmap, as the phone's own tap reads it.
pub(in crate::remote::protocol) fn heatmap_under_point(
    _conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkHeatmapUnderPointAsk = params(ask)?;
    if !HEATMAP_ZOOMS.contains(&ask.zoom) {
        return Err(format!("zoom {} is outside the heatmap's range", ask.zoom));
    }
    if !ask.latitude.is_finite()
        || !ask.longitude.is_finite()
        || ask.latitude.abs() > 90.0
        || ask.longitude.abs() > 180.0
    {
        return Err("the point is not a coordinate".to_owned());
    }
    let found = crate::persistence::under_point::activities_under_point(
        ask.latitude,
        ask.longitude,
        ask.zoom as u8,
    )
    .map_err(|error| error.to_string())?;
    to_result(&found)
}

pub(in crate::remote::protocol) fn heatmap_progress(
    _conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let _: FfiLinkNoAsk = params(ask)?;
    let (processed, total) = crate::objects::tiles::tile_generation_progress();
    to_result(&FfiLinkHeatmapProgress { processed, total })
}
