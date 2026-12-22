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
//! A session read again rewrites its own row when it is fuller than the read
//! the row was made from, a longer route or more of a series, such as heart
//! rate the store had not yet written or whose read failed, and a read that
//! holds less takes nothing away.
//!
//! The source, Health Connect or Apple Health, is a parameter, since more than
//! one platform hands sessions over. A row is keyed `src-<store>-<record id>`
//! and its source is noted under the store's kind, so a session read twice is
//! one row and a deletion reaches only what the session itself made.

use crate::fit::{FitActivity, FitLap, FitSample, FitTotals};
use crate::net::garmin::ingest::{self, IngestError, Kept};
use crate::net::types::StreamDto;
use crate::persistence::activity::FileSeries;
use crate::persistence::origin::SOURCE_KEY_PREFIX;
use crate::persistence::ride_door::{self, Placed};
use crate::persistence::{Origin, PersistentEngine, SourceKind, ride_sources};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

/// A session as the app hands it over.
///
/// A reader sends the series as the platform holds them (`route`,
/// `heart_rate`, `power`, `speed`, `cadence`, `distance`) and the engine joins
/// them into samples itself. A reader that still sends `samples` joined by
/// time is read as before, and keeps no original.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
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
    /// The zone offset the platform recorded the end with, in seconds.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub end_utc_offset_secs: Option<i64>,
    /// The package or bundle that wrote the session.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub writing_app: Option<String>,
    /// The device that recorded the session.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub device: Option<HealthDevice>,
    /// Readings joined by time, in any order. Ignored when a series is given.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub samples: Vec<HealthSample>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub route: Vec<HealthRoutePoint>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub heart_rate: Vec<HealthReading>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub power: Vec<HealthReading>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub speed: Vec<HealthReading>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub cadence: Vec<HealthCadenceReading>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub distance: Vec<HealthDistance>,
    #[serde(default)]
    pub laps: Vec<HealthLap>,
}

/// The device a platform names as the session's recorder.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HealthDevice {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub manufacturer: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
}

/// One location of a route. Times are Unix milliseconds.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HealthRoutePoint {
    pub time_ms: i64,
    pub lat: f64,
    pub lon: f64,
    /// Metres.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub altitude: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub horizontal_accuracy: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub vertical_accuracy: Option<f64>,
    /// Metres per second.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub speed: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub course: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub speed_accuracy: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub course_accuracy: Option<f64>,
}

/// One reading of a rate: heart rate, power or speed. Times are Unix
/// milliseconds.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HealthReading {
    pub start_ms: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub end_ms: Option<i64>,
    pub value: f64,
}

/// One cadence reading, with the platform's record type it came from.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HealthCadenceReading {
    pub start_ms: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub end_ms: Option<i64>,
    pub value: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub record_type: Option<String>,
}

/// The distance covered over an interval, in metres.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HealthDistance {
    pub start_ms: i64,
    pub end_ms: i64,
    pub metres: f64,
}

/// The readings of one moment. A series the session lacks is `None`.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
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

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HealthLap {
    pub start_unix: i64,
    pub elapsed_secs: f64,
    pub distance: Option<f64>,
    /// The lap's start and end in Unix milliseconds, where the platform gave them.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub start_ms: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub end_ms: Option<i64>,
}

/// What storing a session did.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Stored {
    /// A new row, or the session's own row rewritten from a fuller read. `ambiguous`
    /// is set when more than one row could have been its ride, so none was
    /// chosen.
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
    /// A section is cut from the ride and has no other visit to be cut from,
    /// so the ride stays and the session's name is taken off it.
    Kept,
    /// The library held nothing of the session.
    Nothing,
}

/// The key a session of the health store `store` is stored under. A key is an
/// id, so the store's word in it is the one keys were first minted with and
/// never the stored kind's.
#[must_use]
pub fn key_of(store: SourceKind, record_id: &str) -> String {
    let word = match store {
        SourceKind::HealthConnect => "health-connect",
        SourceKind::AppleHealth => "apple-health",
        other => other.as_str(),
    };
    format!("{SOURCE_KEY_PREFIX}{word}-{record_id}")
}

/// How long after a session is first stored a read hands it over again, in
/// seconds: a series record written after the session was read is no change to
/// the session, so the read asks for it again for this long.
const REREAD_WINDOW_SECS: i64 = 2 * 86_400;

/// The most sessions one answer of [`recent_sessions`] names.
const REREAD_PAGE: i64 = 25;

/// The record ids of the sessions of `source` to read again at `now`: those
/// whose row the session itself made (not a ride another source holds), not
/// stamped gone, first stored within the last two days, newest first, at most
/// one page.
pub fn recent_sessions(
    conn: &rusqlite::Connection,
    source: SourceKind,
    now: i64,
) -> Result<Vec<String>, IngestError> {
    let source = health_store(source)?;
    let storage = |e: rusqlite::Error| IngestError::Storage(e.to_string());
    let prefix = key_of(source, "");
    let mut query = conn
        .prepare_cached(
            "SELECT upstream_ref FROM ride_sources
             WHERE kind = ?1 AND account_ref = ''
               AND gone_at IS NULL
               AND first_seen >= ?2
               AND activity_id = ?3 || upstream_ref
             ORDER BY first_seen DESC, upstream_ref DESC
             LIMIT ?4",
        )
        .map_err(storage)?;
    query
        .query_map(
            rusqlite::params![source, now - REREAD_WINDOW_SECS, prefix, REREAD_PAGE],
            |row| row.get(0),
        )
        .map_err(storage)?
        .collect::<Result<_, _>>()
        .map_err(storage)
}

/// Refuse a source that is not a phone's health store.
fn health_store(source: SourceKind) -> Result<SourceKind, IngestError> {
    if source.is_health_store() {
        Ok(source)
    } else {
        Err(refuse(&format!(
            "{source} is not a health store, so it hands over no sessions"
        )))
    }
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

fn finite(value: f64) -> Option<f64> {
    value.is_finite().then_some(value)
}

fn second_of(ms: i64) -> i64 {
    ms.div_euclid(1000)
}

impl HealthSession {
    /// Whether the session carries its series apart rather than joined.
    #[must_use]
    pub fn has_series(&self) -> bool {
        !(self.route.is_empty()
            && self.heart_rate.is_empty()
            && self.power.is_empty()
            && self.speed.is_empty()
            && self.cadence.is_empty()
            && self.distance.is_empty())
    }
}

fn at(by_second: &mut BTreeMap<i64, HealthSample>, ms: i64) -> &mut HealthSample {
    let second = second_of(ms);
    by_second.entry(second).or_insert_with(|| HealthSample {
        unix: second,
        ..HealthSample::default()
    })
}

fn by_start(readings: &[HealthReading]) -> Vec<&HealthReading> {
    let mut sorted: Vec<&HealthReading> = readings.iter().collect();
    sorted.sort_by_key(|r| r.start_ms);
    sorted
}

/// The session's series joined to one sample a second, in time order. A time
/// lands on the second it falls in (floor). A rate lands on the second its
/// reading starts, and the later reading wins a second; a distance reading is
/// an increment, so the running sum lands on the second it ends. A location
/// gives the position and altitude, and its speed only where no speed series
/// reading starts in that second. A value that is not finite is left out.
#[must_use]
pub fn join(session: &HealthSession) -> Vec<HealthSample> {
    let mut by_second: BTreeMap<i64, HealthSample> = BTreeMap::new();
    for r in by_start(&session.heart_rate) {
        if let Some(v) = finite(r.value) {
            at(&mut by_second, r.start_ms).heart_rate = Some(v);
        }
    }
    for r in by_start(&session.power) {
        if let Some(v) = finite(r.value) {
            at(&mut by_second, r.start_ms).power = Some(v);
        }
    }
    let mut covered_speed = BTreeSet::new();
    for r in by_start(&session.speed) {
        if let Some(v) = finite(r.value) {
            at(&mut by_second, r.start_ms).speed = Some(v);
            covered_speed.insert(second_of(r.start_ms));
        }
    }
    let mut cadence: Vec<&HealthCadenceReading> = session.cadence.iter().collect();
    cadence.sort_by_key(|r| r.start_ms);
    for r in cadence {
        if let Some(v) = finite(r.value) {
            at(&mut by_second, r.start_ms).cadence = Some(v);
        }
    }
    let mut spans: Vec<&HealthDistance> = session.distance.iter().collect();
    spans.sort_by_key(|d| d.end_ms);
    let mut walked = 0.0;
    for d in spans {
        if d.metres.is_finite() && d.metres >= 0.0 {
            walked += d.metres;
            at(&mut by_second, d.end_ms).distance = Some(walked);
        }
    }
    let mut route: Vec<&HealthRoutePoint> = session.route.iter().collect();
    route.sort_by_key(|p| p.time_ms);
    for p in route {
        if !(p.lat.is_finite() && p.lon.is_finite()) {
            continue;
        }
        let covered = covered_speed.contains(&second_of(p.time_ms));
        let sample = at(&mut by_second, p.time_ms);
        sample.lat = Some(p.lat);
        sample.lon = Some(p.lon);
        sample.altitude = p
            .altitude
            .filter(|_| p.vertical_accuracy.is_none_or(|accuracy| accuracy >= 0.0))
            .and_then(finite);
        if !covered
            && sample.speed.is_none()
            && let Some(v) = p.speed.filter(|v| *v >= 0.0).and_then(finite)
        {
            sample.speed = Some(v);
        }
    }
    by_second.into_values().collect()
}

/// The session as the one canonical JSON text its original is kept as: fixed
/// key order, the shortest numbers that read back to the same bits, absent
/// fields left out, and no joined samples (the join is rebuilt from the
/// series). `None` when the session holds no series apart, or a value JSON
/// cannot carry exactly, since only what reads back to the same session is
/// claimed.
#[must_use]
pub fn canonical_text(session: &HealthSession) -> Option<String> {
    if !session.has_series() {
        return None;
    }
    let bare = HealthSession {
        samples: Vec::new(),
        ..session.clone()
    };
    let text = serde_json::to_string(&bare).ok()?;
    (serde_json::from_str::<HealthSession>(&text).ok()? == bare).then_some(text)
}

fn valid_fix(lat: f64, lon: f64) -> bool {
    (-90.0..=90.0).contains(&lat) && (-180.0..=180.0).contains(&lon)
}

fn mean(values: impl Iterator<Item = f64>) -> Option<f64> {
    let (sum, n) = values.fold((0.0, 0_u32), |(s, n), v| (s + v, n + 1));
    (n > 0).then(|| sum / f64::from(n))
}

/// The metres the samples covered across a lap that carries its times: the
/// running distance at its end less the running distance at its start, each
/// the last one at or before that second. `None` when the lap has no times,
/// the samples hold no distance, or the difference is negative.
fn lap_distance(lap: &HealthLap, timed: &[&HealthSample]) -> Option<f64> {
    let (start, end) = (second_of(lap.start_ms?), second_of(lap.end_ms?));
    let at = |second: i64| {
        timed
            .iter()
            .rev()
            .find(|s| s.unix <= second && s.distance.is_some())
            .and_then(|s| s.distance)
    };
    let covered = at(end)? - at(start).unwrap_or(0.0);
    (covered >= 0.0).then_some(covered)
}

/// The activity a session describes, in the shape a decoded FIT has. The
/// device serial, the developer fields, temperature, power balance and
/// training load stay empty: a health store does not carry them.
pub fn activity_of(session: &HealthSession) -> FitActivity {
    let (sport, sub_sport) = crate::sport::to_fit(sport_of(&session.kind));
    let joined;
    let source: &[HealthSample] = if session.has_series() {
        joined = join(session);
        &joined
    } else {
        &session.samples
    };
    let mut timed: Vec<&HealthSample> = source.iter().collect();
    timed.sort_by_key(|s| s.unix);

    let given = timed.iter().any(|s| s.distance.is_some());
    // With no readings and no position there is nothing to measure a distance
    // from, and a series of zeros would give a chart an axis of no length.
    let routed = timed.iter().any(|s| {
        s.lat
            .zip(s.lon)
            .is_some_and(|(lat, lon)| valid_fix(lat, lon))
    });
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
                distance: if given {
                    s.distance
                } else {
                    routed.then_some(walked)
                },
                speed: s.speed,
                power: s.power,
                temperature: None,
            }
        })
        .collect();

    let end = session
        .end_unix
        .or_else(|| samples.last().map(|s| s.timestamp))
        .unwrap_or(session.start_unix);
    let elapsed = (end - session.start_unix).max(0) as f64;
    let heart = || samples.iter().filter_map(|s| s.heart_rate);
    let power = || samples.iter().filter_map(|s| s.power);
    let totals = FitTotals {
        moving_secs: veloq_import::fit::moving_seconds(&samples, Some(sport)),
        elapsed_secs: Some(elapsed),
        distance: samples
            .iter()
            .rev()
            .find_map(|s| s.distance)
            .filter(|d| *d > 0.0),
        ascent: veloq_import::fit::ascent(&samples),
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
                distance: lap.distance.or_else(|| lap_distance(lap, &timed)),
                ..FitLap::default()
            })
            .collect(),
        ..FitActivity::default()
    }
}

/// Offer the session's text to the ride `row` as a file of the format
/// `health`. A text the row already holds is not kept twice.
fn offer_original(
    engine: &PersistentEngine,
    row: &str,
    source: SourceKind,
    text: Option<&str>,
) -> Result<(), IngestError> {
    let Some(text) = text else {
        return Ok(());
    };
    crate::persistence::originals::keep_fuller(
        &engine.db,
        row,
        source,
        "health",
        text.as_bytes(),
        chrono::Utc::now().timestamp(),
    )
    .map_err(|e| IngestError::Storage(e.to_string()))
}

/// What a read holds of each series: the route's points, then the readings of
/// heart rate, power, speed, cadence and distance.
type Holdings = [usize; 6];

/// The measured series a stored ride holds, in the order of [`Holdings`] after
/// the route.
const MEASURED_SERIES: [&str; 5] = [
    "heartrate",
    "watts",
    "velocity_smooth",
    "cadence",
    "distance",
];

/// What `session` holds, counting what [`join`] would take: a finite reading,
/// a location with a finite position, a distance that is not negative. A
/// session that sends its samples joined is counted by the samples holding
/// each value.
fn holdings_of(session: &HealthSession) -> Holdings {
    if !session.has_series() {
        let holding =
            |held: fn(&HealthSample) -> bool| session.samples.iter().filter(|s| held(s)).count();
        return [
            holding(|s| s.lat.is_some() && s.lon.is_some()),
            holding(|s| s.heart_rate.is_some()),
            holding(|s| s.power.is_some()),
            holding(|s| s.speed.is_some()),
            holding(|s| s.cadence.is_some()),
            holding(|s| s.distance.is_some()),
        ];
    }
    let rates =
        |readings: &[HealthReading]| readings.iter().filter(|r| r.value.is_finite()).count();
    [
        session
            .route
            .iter()
            .filter(|p| p.lat.is_finite() && p.lon.is_finite())
            .count(),
        rates(&session.heart_rate),
        rates(&session.power),
        rates(&session.speed),
        session
            .cadence
            .iter()
            .filter(|r| r.value.is_finite())
            .count(),
        session
            .distance
            .iter()
            .filter(|d| d.metres.is_finite() && d.metres >= 0.0)
            .count(),
    ]
}

/// What a ride holds as stored, or would hold once written: its track's
/// points, then the values of each measured series.
fn holdings_of_streams(points: usize, streams: &[StreamDto]) -> Holdings {
    let mut holdings = [points, 0, 0, 0, 0, 0];
    for (slot, kind) in holdings[1..].iter_mut().zip(MEASURED_SERIES) {
        *slot = streams
            .iter()
            .find(|s| s.kind == kind)
            .map_or(0, |s| s.data.iter().flatten().count());
    }
    holdings
}

/// Whether a read holding `offered` is fuller than one holding `held`: no
/// series shorter and at least one longer.
fn fuller(offered: &Holdings, held: &Holdings) -> bool {
    offered.iter().zip(held).all(|(o, h)| o >= h) && offered != held
}

/// Whether `session`, prepared as `prepared`, is fuller than the read the row
/// `key` was made from: the kept original of format `health`, or for a row
/// that keeps none, the track and series the row holds.
fn fuller_than_held(
    engine: &PersistentEngine,
    key: &str,
    session: &HealthSession,
    prepared: &ingest::Prepared,
) -> Result<bool, IngestError> {
    let storage = |e: rusqlite::Error| IngestError::Storage(e.to_string());
    let kept = crate::persistence::originals::original_with_format_of(&engine.db, key)
        .map_err(storage)?
        .filter(|(format, _)| format == "health")
        .and_then(|(_, bytes)| serde_json::from_slice::<HealthSession>(&bytes).ok());
    if let Some(kept) = kept {
        return Ok(fuller(&holdings_of(session), &holdings_of(&kept)));
    }
    let points = engine.get_gps_track(key).map_or(0, |track| track.len());
    let streams = engine.load_activity_streams(key).map_err(storage)?;
    Ok(fuller(
        &holdings_of_streams(prepared.coords.len(), &prepared.streams),
        &holdings_of_streams(points, &streams),
    ))
}

/// Rewrite the ride a session made from a fuller read of it: more heart rate
/// once the store holds the rest, a series whose read failed or was not yet
/// granted, or the route, or more of it, once it is written. A read that is
/// not fuller writes nothing, so a withdrawn permission takes nothing away.
/// The text read replaces the original, which is set aside. `Some` with
/// whether the ride is tracked when the row was written.
fn refresh_own_row(
    engine: &mut PersistentEngine,
    key: &str,
    source: SourceKind,
    session: &HealthSession,
    text: Option<&str>,
) -> Result<Option<bool>, IngestError> {
    let prepared =
        ingest::prepare_activity(key.to_string(), &activity_of(session), None, "health")?;
    if !fuller_than_held(engine, key, session, &prepared)? {
        return Ok(None);
    }
    let series = FileSeries {
        streams: &prepared.streams,
        clock: &prepared.clock,
        origin: Origin::from(source),
    };
    let storage = |e: rusqlite::Error| IngestError::Storage(e.to_string());
    if !engine
        .refill_row(key, &prepared.coords, &prepared.body, &series)
        .map_err(storage)?
    {
        return Ok(None);
    }
    if let Some(text) = text {
        crate::persistence::originals::replace_original(
            &engine.db,
            key,
            source,
            "health",
            text.as_bytes(),
            chrono::Utc::now().timestamp(),
        )
        .map_err(storage)?;
    }
    ingest::finish_batch(engine, &[key.to_string()]);
    Ok(Some(!prepared.coords.is_empty()))
}

/// Store a session read from `source`, or link it to the ride the library
/// already holds.
///
/// The ride's scores, curves and fitness series are worked out here, as for a
/// batch of one.
///
/// # Errors
///
/// A source that is not a health store, a session with no record id, or a row
/// the engine would not store.
pub fn store_session(
    engine: &mut PersistentEngine,
    source: SourceKind,
    session: &HealthSession,
) -> Result<Stored, IngestError> {
    let source = health_store(source)?;
    if session.record_id.trim().is_empty() {
        return Err(refuse("the session has no record id"));
    }
    let key = key_of(source, &session.record_id);
    let text = canonical_text(session);
    let storage = |e: rusqlite::Error| IngestError::Storage(e.to_string());
    let held = if engine.has_stored_activity(&key) {
        Some(key.clone())
    } else {
        ride_door::held(&engine.db, source, &session.record_id).map_err(storage)?
    };
    if let Some(row) = held {
        if row == key
            && let Some(tracked) = refresh_own_row(engine, &key, source, session, text.as_deref())?
        {
            return Ok(Stored::Row {
                key,
                tracked,
                ambiguous: false,
            });
        }
        offer_original(engine, &row, source, text.as_deref())?;
        return Ok(Stored::AlreadyHeld);
    }
    let prepared = ingest::prepare_activity(key.clone(), &activity_of(session), None, "health");
    let ambiguous = match ingest::place_file(engine, &prepared, source, &session.record_id, &[]) {
        Placed::Held(row) => {
            offer_original(engine, &row, source, text.as_deref())?;
            return Ok(Stored::AlreadyHeld);
        }
        Placed::Declared(row) | Placed::Same(row) => {
            offer_original(engine, &row, source, text.as_deref())?;
            ride_sources::record(
                &engine.db,
                &row,
                source,
                "",
                &session.record_id,
                chrono::Utc::now().timestamp(),
            )
            .map_err(|e| IngestError::Storage(e.to_string()))?;
            return Ok(Stored::Linked { to: row });
        }
        Placed::New { rivals } => !rivals.is_empty(),
    };
    let stored = match &text {
        Some(text) => ingest::settle(
            engine,
            &key,
            Kept::Table { source },
            text.as_bytes(),
            prepared,
        )?,
        None => ingest::settle(engine, &key, Kept::Nowhere { source }, &[], prepared)?,
    };
    let ingest::Ingested::Stored { tracked } = stored else {
        return Ok(Stored::AlreadyHeld);
    };
    ride_sources::record(
        &engine.db,
        &key,
        source,
        "",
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
/// A source that is not a health store, or a removal the library refused.
pub fn remove_session(
    engine: &mut PersistentEngine,
    source: SourceKind,
    record_id: &str,
) -> Result<Removed, IngestError> {
    let source = health_store(source)?;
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
        if !engine.release_section_references(&holder, None) {
            // A section has nothing else to be cut from, so the row stays and
            // the store's claim on it goes: a later read must not see the
            // deletion again.
            engine
                .db
                .execute(
                    "DELETE FROM ride_sources WHERE kind = ?1 AND upstream_ref = ?2",
                    rusqlite::params![source, record_id],
                )
                .map_err(storage)?;
            return Ok(Removed::Kept);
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
