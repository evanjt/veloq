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

/// The distance the Nearby order sorts by, handed to the row so the list prints
/// the figure it was ordered on. `None` without a position or without bounds.
pub(crate) fn nearby_distance_meters(
    bounds: Option<&crate::Bounds>,
    user_lat: f64,
    user_lng: f64,
) -> Option<f64> {
    if !user_lat.is_finite() || !user_lng.is_finite() {
        return None;
    }
    bounds.map(|b| bounds_center_distance_meters(Some(b), user_lat, user_lng))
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
