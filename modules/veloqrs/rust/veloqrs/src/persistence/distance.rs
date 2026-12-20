//! Great-circle distances between points and bounds.

/// Great-circle distance in metres, for callers holding loose coordinates
/// rather than points. The formula is tracematch's, which is the one the
/// detector cuts with.
pub(crate) fn haversine_distance_meters(lat1: f64, lng1: f64, lat2: f64, lng2: f64) -> f64 {
    let point = |latitude, longitude| crate::GpsPoint {
        latitude,
        longitude,
        elevation: None,
    };
    tracematch::geo_utils::haversine_distance(&point(lat1, lng1), &point(lat2, lng2))
}

/// How far a place is from the athlete, the one measure the Nearby order, the
/// row and the record screen share: metres to the place's start, or to the
/// centre of its box when no start is stored. `None` without a position or
/// with neither a start nor bounds.
pub(crate) fn nearby_distance_meters(
    start: Option<(f64, f64)>,
    bounds: Option<&crate::Bounds>,
    user_lat: f64,
    user_lng: f64,
) -> Option<f64> {
    if !user_lat.is_finite() || !user_lng.is_finite() {
        return None;
    }
    match start {
        Some((lat, lng)) => Some(haversine_distance_meters(user_lat, user_lng, lat, lng)),
        None => bounds.map(|b| bounds_center_distance_meters(Some(b), user_lat, user_lng)),
    }
}

pub(crate) fn bounds_center_distance_meters(
    bounds: Option<&crate::Bounds>,
    user_lat: f64,
    user_lng: f64,
) -> f64 {
    let Some(bounds) = bounds else {
        return f64::INFINITY;
    };

    let center_lat = (bounds.min_lat + bounds.max_lat) / 2.0;
    let center_lng = (bounds.min_lng + bounds.max_lng) / 2.0;

    haversine_distance_meters(user_lat, user_lng, center_lat, center_lng)
}

/// Start points keyed by id, the input of `nearby_distance_meters`.
pub(crate) type Starts = std::collections::HashMap<String, (f64, f64)>;

/// The stored start of each representative activity. A route with no
/// signature has no entry and is measured to its box.
pub(crate) fn route_starts(conn: &rusqlite::Connection, representative_ids: &[&str]) -> Starts {
    let Ok(mut stmt) = conn.prepare_cached(
        "SELECT start_point_lat, start_point_lng FROM signatures WHERE activity_id = ?1",
    ) else {
        return Starts::new();
    };
    representative_ids
        .iter()
        .filter_map(|id| {
            let start = stmt
                .query_row([id], |row| {
                    Ok((row.get::<_, f64>(0)?, row.get::<_, f64>(1)?))
                })
                .ok()?;
            Some(((*id).to_string(), start))
        })
        .collect()
}

/// The first point of each section's line. A section whose line cannot be read
/// has no entry and is measured to its box.
pub(crate) fn section_starts(conn: &rusqlite::Connection, ids: &[&str]) -> Starts {
    let Ok(mut stmt) = conn.prepare_cached(
        "SELECT polyline_blob, polyline_json, representative_activity_id,
                rep_start_index, rep_end_index, rep_reversed
         FROM sections WHERE id = ?1",
    ) else {
        return Starts::new();
    };
    ids.iter()
        .filter_map(|id| {
            let (blob, json, rep, rep_start, rep_end, rep_reversed) = stmt
                .query_row([id], |row| {
                    Ok((
                        row.get::<_, Option<Vec<u8>>>(0)?,
                        row.get::<_, Option<String>>(1)?,
                        row.get::<_, Option<String>>(2)?,
                        row.get::<_, Option<u32>>(3)?,
                        row.get::<_, Option<u32>>(4)?,
                        row.get::<_, bool>(5)?,
                    ))
                })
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
            let first = line.first()?;
            Some(((*id).to_string(), (first.latitude, first.longitude)))
        })
        .collect()
}
