//! Feed cards and activity records built from stored bodies.

use super::*;
use rusqlite::Connection;

/// A stored body typed under the key it is stored by. The payload's own id
/// can differ from the key for an activity the device recorded and later
/// uploaded, and a payload with no id at all is still read.
fn stored_record(key: &str, raw: &str) -> Option<crate::net::types::ActivityRecord> {
    let mut value: serde_json::Value = serde_json::from_str(raw).ok()?;
    value
        .as_object_mut()?
        .insert("id".into(), serde_json::Value::String(key.to_string()));
    serde_json::from_value(value).ok()
}

/// The verdict a stored body makes on its activity, for a screen that shows
/// the activity alone. A body that will not parse makes no stub.
pub(crate) fn stub_of(
    conn: &Connection,
    key: &str,
    raw: &str,
    key_held: bool,
) -> crate::net::garmin_swap::FfiStubVerdict {
    stored_record(key, raw).map_or(crate::net::garmin_swap::FfiStubVerdict::NotStub, |body| {
        crate::net::garmin_swap::stub_verdict(&body, key_held, || {
            crate::persistence::ride_sources::garmin_id_of(conn, key)
        })
    })
}

/// A stored body typed as one feed card draws it.
pub(crate) fn feed_card(
    linked_garmin_id: impl FnOnce() -> Option<i64>,
    key: &str,
    intervals_web_id: Option<String>,
    raw: &str,
    key_held: bool,
) -> Option<crate::FfiFeedCard> {
    let body = stored_record(key, raw)?;
    let has_stream = |kind: &str| {
        body.stream_types
            .as_ref()
            .is_some_and(|types| types.iter().any(|t| t == kind))
    };
    let stub = crate::net::garmin_swap::stub_verdict(&body, key_held, linked_garmin_id);
    let cadence_unit = body
        .average_cadence
        .map(|_| cadence_unit(body.activity_type.as_deref()).to_string());
    Some(crate::FfiFeedCard {
        has_gps: has_stream("latlng"),
        has_altitude: has_stream("altitude"),
        intervals_web_id,
        sport_type: body.activity_type,
        name: body.name.unwrap_or_default(),
        start_date_local: body.start_date_local.unwrap_or_default(),
        distance: body.distance,
        moving_time: body.moving_time.map(|t| t as f64),
        elevation_gain: body.total_elevation_gain,
        avg_hr: body.average_heartrate,
        avg_power: body.icu_average_watts,
        training_load: body.icu_training_load,
        metrics_source: body.metrics_source,
        calories: body.calories,
        has_weather: body.has_weather.unwrap_or(false),
        average_weather_temp: body.average_weather_temp,
        skyline_chart_bytes: body.skyline_chart_bytes,
        sync_failure: None,
        stub,
        heatmap_hidden: false,
        labels: Vec::new(),
        imagery_sharp: None,
        average_speed: body.average_speed,
        max_speed: body.max_speed,
        max_hr: body.max_heartrate,
        max_power: body.icu_pm_p_max,
        normalised_power: body.icu_weighted_avg_watts,
        intensity: body.icu_intensity,
        cadence: body.average_cadence,
        cadence_unit,
        elapsed_time: body.elapsed_time.map(|t| t as f64),
        effort: body.icu_rpe,
        feel: body.feel,
        device_name: body.device_name,
        id: body.id,
    })
}

/// The unit a sport's cadence is counted in: steps per minute for a foot
/// sport, revolutions per minute otherwise.
fn cadence_unit(sport: Option<&str>) -> &'static str {
    let on_foot = sport.is_some_and(|s| ["Run", "Walk", "Hike"].iter().any(|k| s.contains(k)));
    if on_foot { "spm" } else { "rpm" }
}

/// A stored body typed as the detail screen reads it, under the key it is
/// stored by.
pub(crate) fn activity_record(key: &str, raw: &str) -> Option<crate::FfiActivityRecord> {
    let body = stored_record(key, raw)?;
    let positive = |v: Option<f64>| v.filter(|v| v.is_finite()).unwrap_or(0.0).max(0.0);
    Some(crate::FfiActivityRecord {
        is_detail: body.is_detail(),
        feels_like: body.feels_like(),
        moving_time: body
            .moving_time
            .map_or(0, |t| u32::try_from(t.max(0)).unwrap_or(u32::MAX)),
        distance: positive(body.distance),
        elevation_gain: positive(body.total_elevation_gain),
        hr_recovery: body.icu_hrr.and_then(|r| r.hrr),
        decoupling: body.decoupling.filter(|d| d.is_finite()),
        has_weather: body.has_weather.unwrap_or(false),
        stream_types: body.stream_types.unwrap_or_default(),
        id: body.id,
        name: body.name,
        sport_type: body.activity_type,
        start_date_local: body.start_date_local,
        description: body.description,
        device_name: body.device_name,
        avg_hr: body.average_heartrate,
        max_hr: body.max_heartrate,
        avg_power: body.icu_average_watts,
        max_power: body.icu_pm_p_max,
        calories: body.calories,
        training_load: body.icu_training_load,
        intensity: body.icu_intensity,
        ftp: body.icu_ftp,
        eftp: body.icu_pm_ftp_watts,
        trimp: body.trimp,
        strain_score: body.strain_score,
        efficiency_factor: body.icu_efficiency_factor,
        metrics_source: body.metrics_source,
        weather_temp: body.average_weather_temp,
        sensor_temp: body.average_temp,
        wind_speed: body.average_wind_speed,
    })
}

impl PersistentEngine {
    /// The feed's card read, on this engine's own connection, for the gate
    /// that measures what each screen read hands across. The app reads it
    /// through the reader pool.
    #[doc(hidden)]
    pub fn feed_cards(
        &self,
        query: &crate::FfiActivityBodiesQuery,
    ) -> SqlResult<crate::FfiFeedCardsPage> {
        pooled::feed_card_page(&self.db, query)
    }
}
