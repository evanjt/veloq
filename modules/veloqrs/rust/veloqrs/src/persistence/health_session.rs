//! A ride built from a health platform's exercise session.
//!
//! The phone's health store hands the app a session: a type, a start and a
//! zone offset, laps, an optional route and the sensor series it holds as
//! separate lists. The module that reads the store joins those series by time
//! into one list of samples, and [`store_session`] turns that payload into the
//! activity a FIT file would have made and stores it through the same rule
//! every other ride goes through.
//!
//! A session has no recording device, so [`super::ride_identity`] decides
//! whether the library holds it by the start and the sport alone. A ride the
//! library already holds, from intervals.icu, Garmin or a file, always wins:
//! the session is then only noted as another source of that row and nothing
//! is stored. A session that arrives first is kept, and a file that arrives
//! later is linked into its row by the import path. More than one candidate
//! links nothing: the session is stored as a row of its own and counted.
//!
//! The source (`health`, say) is a parameter, since more than one platform
//! hands sessions over. A row is keyed `src-<source>-<record id>` and its
//! source is noted under the source's name, so a session read twice is one
//! row and a deletion reaches only what the session itself made.

use crate::fit::{FitActivity, FitLap, FitSample, FitTotals};
use crate::net::garmin::ingest::{self, IngestError, Kept};
use crate::persistence::origin::SOURCE_KEY_PREFIX;
use crate::persistence::ride_identity::Existing;
use crate::persistence::{PersistentEngine, ride_sources};
use serde::Deserialize;

/// A session as the app hands it over.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HealthSession {
    /// The platform's id for the session, which the row's key is made from.
    pub record_id: String,
    /// The platform's name for the exercise type.
    pub kind: String,
    /// The start in Unix seconds, UTC.
    pub start_unix: i64,
    /// The end in Unix seconds, UTC.
    pub end_unix: Option<i64>,
    /// The zone offset the platform recorded the start with, in seconds.
    pub utc_offset_secs: Option<i64>,
    /// Readings joined by time, in any order.
    #[serde(default)]
    pub samples: Vec<HealthSample>,
    #[serde(default)]
    pub laps: Vec<HealthLap>,
}

/// The readings of one moment. A series the session lacks is `None`.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HealthSample {
    pub unix: i64,
    pub lat: Option<f64>,
    pub lon: Option<f64>,
    /// Metres.
    pub altitude: Option<f64>,
    pub heart_rate: Option<f64>,
    pub power: Option<f64>,
    /// Metres per second.
    pub speed: Option<f64>,
    pub cadence: Option<f64>,
    /// Metres from the start.
    pub distance: Option<f64>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HealthLap {
    pub start_unix: i64,
    pub elapsed_secs: f64,
    pub distance: Option<f64>,
}

/// What storing a session did.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Stored {
    /// A new row. `ambiguous` is set when more than one row could have been
    /// its ride, so none was chosen.
    Row {
        key: String,
        tracked: bool,
        ambiguous: bool,
    },
    /// The session was already held, under its own key or as a source of
    /// another row, and nothing was written.
    AlreadyHeld,
    /// The ride is the row `to`, which now also knows this session as a source.
    Linked { to: String },
}

/// What removing a session did.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Removed {
    /// The row the session made held no other source and is gone.
    Row,
    /// The session's name was taken off the row that holds it, and the ride
    /// stays because another source holds it too.
    Unlinked,
    /// The library held nothing of the session.
    Nothing,
}

/// The key a session is stored under.
#[must_use]
pub fn key_of(source: &str, record_id: &str) -> String {
    format!("{SOURCE_KEY_PREFIX}{source}-{record_id}")
}

/// A source name is lower-case letters, digits and hyphens, and is neither of
/// the two names the engine's own sources use.
fn valid_source(source: &str) -> bool {
    !source.is_empty()
        && !matches!(source, "file" | "garmin" | "intervals" | "phone")
        && source
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

fn refuse(why: &str) -> IngestError {
    IngestError::Storage(why.to_string())
}

/// The sport a platform's exercise type is stored under. A type nothing here
/// names is a generic activity, never dropped.
pub fn sport_of(kind: &str) -> &'static str {
    let folded: String = kind
        .chars()
        .filter(char::is_ascii_alphanumeric)
        .map(|c| c.to_ascii_lowercase())
        .collect();
    match folded.as_str() {
        "biking" | "cycling" | "bikingstationary" | "bike" | "ride" => "Ride",
        "mountainbiking" | "mountainbike" => "MountainBikeRide",
        "ebiking" | "ebike" => "EBikeRide",
        "running" | "run" => "Run",
        "runningtreadmill" | "treadmill" => "Treadmill",
        "walking" | "walk" => "Walk",
        "hiking" | "hike" => "Hike",
        "swimmingpool" | "swimmingopenwater" | "swimming" | "swim" => "Swim",
        "rowing" | "rowingmachine" => "Rowing",
        "elliptical" => "Elliptical",
        "stairclimbing" | "stairclimbingmachine" => "StairStepper",
        "strengthtraining" | "weightlifting" | "traditionalstrengthtraining" => "WeightTraining",
        "yoga" => "Yoga",
        "pilates" => "Pilates",
        "highintensityintervaltraining" | "hiit" => "HighIntensityIntervalTraining",
        "skiing" | "crosscountryskiing" => "NordicSki",
        "downhillskiing" | "alpineskiing" => "AlpineSki",
        "snowboarding" => "Snowboard",
        "snowshoeing" => "Snowshoe",
        "iceskating" => "IceSkate",
        "kayaking" | "paddling" => "Kayaking",
        "surfing" => "Surfing",
        "sailing" => "Sail",
        "tennis" => "Tennis",
        "golf" => "Golf",
        "rockclimbing" | "climbing" => "RockClimbing",
        _ => "Other",
    }
}

fn valid_fix(lat: f64, lon: f64) -> bool {
    (-90.0..=90.0).contains(&lat) && (-180.0..=180.0).contains(&lon)
}

fn mean(values: impl Iterator<Item = f64>) -> Option<f64> {
    let (sum, n) = values.fold((0.0, 0_u32), |(s, n), v| (s + v, n + 1));
    (n > 0).then(|| sum / f64::from(n))
}

/// The activity a session describes, in the shape a decoded FIT has. The
/// device serial, the developer fields, temperature, power balance and
/// training load stay empty: a health store does not carry them.
pub fn activity_of(session: &HealthSession) -> FitActivity {
    let (sport, sub_sport) = crate::sport::to_fit(sport_of(&session.kind));
    let mut timed: Vec<&HealthSample> = session.samples.iter().collect();
    timed.sort_by_key(|s| s.unix);

    let given = timed.iter().any(|s| s.distance.is_some());
    let mut walked = 0.0;
    let mut previous: Option<(f64, f64)> = None;
    let samples: Vec<FitSample> = timed
        .iter()
        .map(|s| {
            let position = s
                .lat
                .zip(s.lon)
                .filter(|(lat, lon)| lat.is_finite() && lon.is_finite() && valid_fix(*lat, *lon));
            if let (Some(from), Some(to)) = (previous, position) {
                walked += crate::persistence::haversine_distance_meters(from.0, from.1, to.0, to.1);
            }
            previous = position.or(previous);
            FitSample {
                timestamp: s.unix,
                position,
                altitude: s.altitude,
                heart_rate: s.heart_rate.filter(|v| *v > 0.0),
                cadence: s.cadence,
                distance: if given { s.distance } else { Some(walked) },
                speed: s.speed,
                power: s.power,
            }
        })
        .collect();

    let end = session
        .end_unix
        .or_else(|| samples.last().map(|s| s.timestamp))
        .unwrap_or(session.start_unix);
    let elapsed = (end - session.start_unix).max(0) as f64;
    let ascent = samples
        .windows(2)
        .filter_map(|pair| Some(pair[1].altitude? - pair[0].altitude?))
        .filter(|rise| *rise > 0.0)
        .sum::<f64>();
    let heart = || samples.iter().filter_map(|s| s.heart_rate);
    let power = || samples.iter().filter_map(|s| s.power);
    let totals = FitTotals {
        moving_secs: Some(elapsed),
        elapsed_secs: Some(elapsed),
        distance: samples
            .iter()
            .rev()
            .find_map(|s| s.distance)
            .filter(|d| *d > 0.0),
        ascent: samples
            .iter()
            .any(|s| s.altitude.is_some())
            .then_some(ascent),
        max_heart_rate: heart().reduce(f64::max),
        avg_heart_rate: mean(heart()),
        avg_cadence: mean(samples.iter().filter_map(|s| s.cadence)),
        max_power: power().reduce(f64::max),
        avg_power: mean(power()),
        ..FitTotals::default()
    };
    FitActivity {
        start_unix: session.start_unix,
        utc_offset_secs: session.utc_offset_secs,
        sport: Some(sport),
        sub_sport: Some(sub_sport),
        samples,
        totals,
        laps: session
            .laps
            .iter()
            .map(|lap| FitLap {
                start_unix: lap.start_unix,
                elapsed_secs: Some(lap.elapsed_secs),
                timer_secs: Some(lap.elapsed_secs),
                distance: lap.distance,
                ..FitLap::default()
            })
            .collect(),
        ..FitActivity::default()
    }
}

/// Store a session read from `source`, or link it to the ride the library
/// already holds.
///
/// The ride's scores, curves and fitness series are worked out here, as for a
/// batch of one.
///
/// # Errors
///
/// A source that is not a source name, a session with no record id, or a row
/// the engine would not store.
pub fn store_session(
    engine: &mut PersistentEngine,
    source: &str,
    session: &HealthSession,
) -> Result<Stored, IngestError> {
    if !valid_source(source) {
        return Err(refuse("the session's source is not a source name"));
    }
    if session.record_id.trim().is_empty() {
        return Err(refuse("the session has no record id"));
    }
    let key = key_of(source, &session.record_id);
    if engine.has_stored_activity(&key)
        || ride_sources::holds(&engine.db, source, &session.record_id)
            .map_err(|e| IngestError::Storage(e.to_string()))?
    {
        return Ok(Stored::AlreadyHeld);
    }
    let prepared = ingest::prepare_activity(key.clone(), &activity_of(session), None, "health");
    let mut ambiguous = false;
    match ingest::same_ride(engine, &prepared) {
        Existing::One(row) => {
            ride_sources::record(
                &engine.db,
                &row,
                source,
                &session.record_id,
                chrono::Utc::now().timestamp(),
            )
            .map_err(|e| IngestError::Storage(e.to_string()))?;
            return Ok(Stored::Linked { to: row });
        }
        Existing::Ambiguous(_) => ambiguous = true,
        Existing::Nothing => {}
    }
    let stored = ingest::settle(engine, &key, Kept::Nowhere, &[], prepared)?;
    let ingest::Ingested::Stored { tracked } = stored else {
        return Ok(Stored::AlreadyHeld);
    };
    ride_sources::record(
        &engine.db,
        &key,
        source,
        &session.record_id,
        chrono::Utc::now().timestamp(),
    )
    .map_err(|e| IngestError::Storage(e.to_string()))?;
    ingest::finish_batch(engine, std::slice::from_ref(&key));
    Ok(Stored::Row {
        key,
        tracked,
        ambiguous,
    })
}

/// Take a deleted session out of the library. The row the session made goes
/// only when no other source holds it; a ride a file or another connector also
/// holds stays, without the session's name.
///
/// # Errors
///
/// A source that is not a source name, a ride that sections reference, or a
/// removal the library refused.
pub fn remove_session(
    engine: &mut PersistentEngine,
    source: &str,
    record_id: &str,
) -> Result<Removed, IngestError> {
    if !valid_source(source) {
        return Err(refuse("the session's source is not a source name"));
    }
    let storage = |e: rusqlite::Error| IngestError::Storage(e.to_string());
    let holder: Option<String> = engine
        .db
        .query_row(
            "SELECT activity_id FROM ride_sources WHERE kind = ?1 AND upstream_ref = ?2",
            rusqlite::params![source, record_id],
            |row| row.get(0),
        )
        .map(Some)
        .or_else(|e| match e {
            rusqlite::Error::QueryReturnedNoRows => Ok(None),
            other => Err(other),
        })
        .map_err(storage)?;
    let Some(holder) = holder else {
        return Ok(Removed::Nothing);
    };
    let others: i64 = engine
        .db
        .query_row(
            "SELECT COUNT(*) FROM ride_sources
             WHERE activity_id = ?1 AND NOT (kind = ?2 AND upstream_ref = ?3)",
            rusqlite::params![holder, source, record_id],
            |row| row.get(0),
        )
        .map_err(storage)?;
    if holder == key_of(source, record_id) && others == 0 {
        let referencing = engine.sections_referencing_activity(&holder);
        if !referencing.is_empty() {
            return Err(IngestError::Storage(format!(
                "the ride is part of sections: {}",
                referencing.join(",")
            )));
        }
        engine.remove_activity(&holder).map_err(storage)?;
        return Ok(Removed::Row);
    }
    engine
        .db
        .execute(
            "DELETE FROM ride_sources WHERE kind = ?1 AND upstream_ref = ?2",
            rusqlite::params![source, record_id],
        )
        .map_err(storage)?;
    Ok(Removed::Unlinked)
}

#[cfg(test)]
#[path = "tests/health_session.rs"]
mod tests;
