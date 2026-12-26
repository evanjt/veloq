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
//! the session joins that row as another source, gives it nothing, and its text
//! is held beside the row's original rather than becoming it. A session that
//! arrives first is kept, and a device's file that arrives later joins its row
//! and gives it the parts a device's file outranks a health copy for, by
//! [`ride_supply::choose`]. More than one candidate links nothing: the session
//! is stored as a row of its own and counted.
//! A session read again rewrites its own row when it is fuller than the read
//! the row was made from, a longer route or more of a series, such as heart
//! rate the store had not yet written or whose read failed, and a read that
//! holds less takes nothing away. A read the platform reports as a change is
//! the exception: a session whose start, end or type differs from the one the
//! row was made from replaces the row, under the same id or as a new id beside
//! the deletion of the old one, and the athlete's own rows follow it.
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
use crate::persistence::{Origin, PersistentEngine, SourceKind, ride_sources, ride_supply};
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
    /// Series grouped by the app that wrote them, for a series sent empty above.
    /// Settled into those series on parse, so it is never part of the text.
    #[serde(default, skip_serializing)]
    pub by_app: Vec<HealthAppSeries>,
    /// Set by a reader whose platform reported this session as changed: the
    /// record ids it reported deleted in the same read. Unset for a read the
    /// library asked for again, which takes nothing away. It is a property of
    /// the read, so it is not part of the session's text.
    #[serde(default, skip_serializing)]
    pub changed: Option<Vec<String>>,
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
#[serde(rename_all = "camelCase", try_from = "WireReading")]
pub struct HealthReading {
    pub start_ms: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub end_ms: Option<i64>,
    pub value: f64,
}

/// One cadence reading, with the platform's record type it came from.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", try_from = "WireCadence")]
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
#[serde(rename_all = "camelCase", try_from = "WireDistance")]
pub struct HealthDistance {
    pub start_ms: i64,
    pub end_ms: i64,
    pub metres: f64,
}

/// A time as the app may send it: Unix milliseconds, or an ISO 8601 text the
/// engine parses. Milliseconds win where both are given.
fn millis_of(ms: Option<i64>, iso: Option<&str>, field: &str) -> Result<i64, String> {
    if let Some(ms) = ms {
        return Ok(ms);
    }
    let text = iso.ok_or_else(|| format!("a reading has no {field}"))?;
    chrono::DateTime::parse_from_rfc3339(text)
        .map(|t| t.timestamp_millis())
        .map_err(|e| format!("a reading's {field} is not a time: {e}"))
}

fn end_of(ms: Option<i64>, iso: &Option<String>) -> Result<Option<i64>, String> {
    match (ms, iso) {
        (Some(ms), _) => Ok(Some(ms)),
        (None, Some(text)) => millis_of(None, Some(text), "end").map(Some),
        (None, None) => Ok(None),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct WireReading {
    start_ms: Option<i64>,
    start: Option<String>,
    end_ms: Option<i64>,
    end: Option<String>,
    value: f64,
}

impl TryFrom<WireReading> for HealthReading {
    type Error = String;
    fn try_from(w: WireReading) -> Result<Self, String> {
        Ok(Self {
            start_ms: millis_of(w.start_ms, w.start.as_deref(), "start")?,
            end_ms: end_of(w.end_ms, &w.end)?,
            value: w.value,
        })
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct WireCadence {
    start_ms: Option<i64>,
    start: Option<String>,
    end_ms: Option<i64>,
    end: Option<String>,
    value: f64,
    record_type: Option<String>,
}

impl TryFrom<WireCadence> for HealthCadenceReading {
    type Error = String;
    fn try_from(w: WireCadence) -> Result<Self, String> {
        Ok(Self {
            start_ms: millis_of(w.start_ms, w.start.as_deref(), "start")?,
            end_ms: end_of(w.end_ms, &w.end)?,
            value: w.value,
            record_type: w.record_type,
        })
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct WireDistance {
    start_ms: Option<i64>,
    start: Option<String>,
    end_ms: Option<i64>,
    end: Option<String>,
    metres: f64,
}

impl TryFrom<WireDistance> for HealthDistance {
    type Error = String;
    fn try_from(w: WireDistance) -> Result<Self, String> {
        Ok(Self {
            start_ms: millis_of(w.start_ms, w.start.as_deref(), "start")?,
            end_ms: millis_of(w.end_ms, w.end.as_deref(), "end")?,
            metres: w.metres,
        })
    }
}

/// The series one app wrote, as a reader that cannot pick between apps hands
/// them over. The engine keeps one app's series and never a mix.
#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HealthAppSeries {
    pub app: String,
    #[serde(default)]
    pub heart_rate: Vec<HealthReading>,
    #[serde(default)]
    pub power: Vec<HealthReading>,
    #[serde(default)]
    pub speed: Vec<HealthReading>,
    #[serde(default)]
    pub cadence: Vec<HealthCadenceReading>,
    #[serde(default)]
    pub distance: Vec<HealthDistance>,
}

/// The series of the app that wrote the session where it wrote any, else of the
/// app that wrote most, the name that sorts first on a tie.
fn chosen_series<'a, T>(
    apps: &'a [HealthAppSeries],
    writing_app: Option<&str>,
    of: impl Fn(&'a HealthAppSeries) -> &'a Vec<T>,
) -> Option<&'a Vec<T>> {
    let wrote = |a: &&'a HealthAppSeries| !of(a).is_empty();
    if let Some(own) = apps
        .iter()
        .filter(wrote)
        .find(|a| Some(a.app.as_str()) == writing_app)
    {
        return Some(of(own));
    }
    apps.iter()
        .filter(wrote)
        .max_by(|a, b| {
            of(a)
                .len()
                .cmp(&of(b).len())
                .then_with(|| b.app.cmp(&a.app))
        })
        .map(of)
}

impl HealthSession {
    /// Fill each series the session sent empty from the apps' series, one app's
    /// each, and put a series sent that way in time order.
    fn settle_series(&mut self) {
        let apps = std::mem::take(&mut self.by_app);
        if apps.is_empty() {
            return;
        }
        let own = self.writing_app.as_deref();
        fn fill<T: Clone>(slot: &mut Vec<T>, from: Option<&Vec<T>>, key: impl Fn(&T) -> i64) {
            if !slot.is_empty() {
                return;
            }
            if let Some(from) = from {
                *slot = from.clone();
                slot.sort_by_key(key);
            }
        }
        fill(
            &mut self.heart_rate,
            chosen_series(&apps, own, |a| &a.heart_rate),
            |r| r.start_ms,
        );
        fill(
            &mut self.power,
            chosen_series(&apps, own, |a| &a.power),
            |r| r.start_ms,
        );
        fill(
            &mut self.speed,
            chosen_series(&apps, own, |a| &a.speed),
            |r| r.start_ms,
        );
        fill(
            &mut self.cadence,
            chosen_series(&apps, own, |a| &a.cadence),
            |r| r.start_ms,
        );
        fill(
            &mut self.distance,
            chosen_series(&apps, own, |a| &a.distance),
            |r| r.start_ms,
        );
    }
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

/// Parse one session as the app handed it over. The reason is what the engine
/// answers a session it cannot take.
pub fn parse_session(json: &str) -> Result<HealthSession, String> {
    let mut session: HealthSession =
        serde_json::from_str(json).map_err(|e| format!("the session did not parse: {e}"))?;
    session.settle_series();
    Ok(session)
}

/// Parse a page of sessions, each on its own, so one that does not parse is
/// refused by itself. There is one answer per position of the page, in order,
/// which is how a refused session keeps its place in the answers.
pub fn parse_page(sessions_json: &[String]) -> Vec<Result<HealthSession, String>> {
    sessions_json
        .iter()
        .map(|json| parse_session(json))
        .collect()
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

/// The sport a platform's exercise type is stored under, read through the one
/// taxonomy table. A type nothing there names is a generic activity, never
/// dropped. Skiing without its kind is read from its route by [`sport_for`].
pub fn sport_of(kind: &str) -> &'static str {
    crate::sport::from_type_key(kind)
}

/// The descent, in metres per kilometre of route, from which a skiing session
/// is read as alpine. A chosen threshold, not a measured boundary: a route that
/// falls less is read as cross-country.
pub const ALPINE_DESCENT_PER_KM: f64 = 100.0;

/// The shortest horizontal route, in metres, whose descent is read at all.
const DESCENT_MIN_METRES: f64 = 1_000.0;

/// The sport a session is filed under. A skiing session names no kind, so its
/// route decides it: alpine when the route descends at least
/// [`ALPINE_DESCENT_PER_KM`], cross-country when it descends less. With no
/// route to read, skiing stays `Other`, named from the platform's word.
pub fn sport_for(session: &HealthSession) -> &'static str {
    if crate::sport::same_label(&session.kind, "skiing") {
        return match route_descent_per_km(&session.route) {
            Some(descent) if descent >= ALPINE_DESCENT_PER_KM => "AlpineSki",
            Some(_) => "NordicSki",
            None => crate::sport::UNKNOWN,
        };
    }
    sport_of(&session.kind)
}

/// The descent of a route in metres per kilometre of its horizontal length,
/// from the points that carry an altitude. `None` when the altitudes cover
/// less than [`DESCENT_MIN_METRES`] of route.
fn route_descent_per_km(route: &[HealthRoutePoint]) -> Option<f64> {
    let mut fixes: Vec<(&HealthRoutePoint, f64)> = route
        .iter()
        .filter_map(|p| {
            let altitude = p.altitude.filter(|a| a.is_finite())?;
            valid_fix(p.lat, p.lon).then_some((p, altitude))
        })
        .collect();
    fixes.sort_by_key(|(p, _)| p.time_ms);
    let points: Vec<tracematch::GpsPoint> = fixes
        .iter()
        .map(|(p, altitude)| tracematch::GpsPoint::with_elevation(p.lat, p.lon, *altitude))
        .collect();
    let (_, descent, _) = tracematch::geo_utils::elevation_stats(&points)?;
    let metres: f64 = fixes
        .windows(2)
        .map(|w| {
            let (a, b) = (w[0].0, w[1].0);
            crate::persistence::haversine_distance_meters(a.lat, a.lon, b.lat, b.lon)
        })
        .sum();
    (metres >= DESCENT_MIN_METRES).then(|| descent / (metres / 1_000.0))
}

/// The words a platform's type is made of, split at separators and at a
/// lower-case letter followed by a capital: `downhillSkiing` and
/// `DOWNHILL_SKIING` both give `downhill`, `skiing`.
fn words_of(kind: &str) -> Vec<String> {
    let mut words = Vec::new();
    let mut word = String::new();
    let mut after_lower = false;
    for c in kind.chars() {
        if !c.is_alphanumeric() {
            if !word.is_empty() {
                words.push(std::mem::take(&mut word));
            }
            after_lower = false;
            continue;
        }
        if c.is_uppercase() && after_lower && !word.is_empty() {
            words.push(std::mem::take(&mut word));
        }
        after_lower = c.is_lowercase();
        word.push(c);
    }
    if !word.is_empty() {
        words.push(word);
    }
    words
}

/// The name an activity takes when no sport fits it: the platform's word read
/// as a name, such as `Boxing` or `Downhill skiing`. Only an `Other` session
/// takes one, and a type that is itself generic names nothing.
fn platform_name(session: &HealthSession) -> Option<String> {
    if sport_for(session) != crate::sport::UNKNOWN {
        return None;
    }
    let words = words_of(&session.kind);
    let plain = words
        .iter()
        .map(|w| w.to_lowercase())
        .collect::<Vec<_>>()
        .join(" ");
    if plain.is_empty() || matches!(plain.as_str(), "other" | "unknown" | "other workout") {
        return None;
    }
    let mut chars = plain.chars();
    let first = chars.next()?;
    Some(first.to_uppercase().chain(chars).collect())
}

/// The app that wrote the session a health row was made from, as the store
/// named it. It is read from the session text the row kept, so it is none
/// when the store named no app, or when the row kept no text, which a session
/// without series does not.
pub fn writing_app_of(conn: &rusqlite::Connection, activity_id: &str) -> Option<String> {
    let (format, bytes) =
        crate::persistence::originals::original_with_format_of(conn, activity_id).ok()??;
    if format != "health" {
        return None;
    }
    serde_json::from_slice::<HealthSession>(&bytes)
        .ok()?
        .writing_app
}

/// The prepared activity of a health session. The sport and name it stores
/// are the session's own answer, from [`sport_for`] and the platform's word:
/// a profile number cannot carry every sport the table names, such as squash,
/// so the body's `type` and `name` are written here rather than read back from
/// the number. The identity still reads the number.
pub fn prepare_session(
    key: String,
    session: &HealthSession,
) -> Result<ingest::Prepared, IngestError> {
    let mut prepared = ingest::prepare_activity(key, &activity_of(session), None, "health")?;
    let sport = sport_for(session);
    let name = platform_name(session).unwrap_or_else(|| sport.to_string());
    let mut raw: serde_json::Map<String, serde_json::Value> =
        serde_json::from_str(&prepared.body.raw)
            .map_err(|e| IngestError::Storage(e.to_string()))?;
    raw.insert("type".into(), sport.into());
    raw.insert("name".into(), name.into());
    prepared.body.raw = serde_json::Value::Object(raw).to_string();
    prepared.sport = sport.to_string();
    Ok(prepared)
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
        changed: None,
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
    let (sport, sub_sport) = crate::sport::to_fit(sport_for(session));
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
    // A session with no track and no distance has nothing to measure a
    // moving time from, and its elapsed time is the time it took. One with a
    // track or a distance that cannot be measured stays unknown, which keeps
    // it out of route records.
    let unmeasurable_by_nature = !routed && !given;
    // The samples may stop long before the session's own end, so a moving
    // time is only trusted when they span at least half of the session.
    let sampled = match (samples.first(), samples.last()) {
        (Some(first), Some(last)) => (last.timestamp - first.timestamp) as f64,
        _ => 0.0,
    };
    let covers_session = sampled * 2.0 >= elapsed;
    let totals = FitTotals {
        moving_secs: veloq_import::fit::moving_seconds(&samples, Some(sport))
            .filter(|_| covers_session)
            .or((unmeasurable_by_nature && elapsed > 0.0).then_some(elapsed)),
        elapsed_secs: Some(elapsed),
        distance: samples
            .iter()
            .rev()
            .find_map(|s| s.distance)
            .filter(|d| *d > 0.0),
        ascent: veloq_import::fit::ascent(&samples),
        max_heart_rate: heart().reduce(f64::max),
        avg_heart_rate: mean(heart()),
        avg_cadence: veloq_import::fit::average_cadence(&samples),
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
/// `health`. A text the row already holds is not kept twice, and one the
/// store gave no part of the ride is held beside its original.
fn offer_original(
    engine: &PersistentEngine,
    row: &str,
    source: SourceKind,
    text: Option<&str>,
) -> Result<(), IngestError> {
    let Some(text) = text else {
        return Ok(());
    };
    let storage = |e: rusqlite::Error| IngestError::Storage(e.to_string());
    let gave = ride_supply::gave_any(&engine.db, row, source).map_err(storage)?;
    ride_supply::keep_offered(
        &engine.db,
        row,
        source,
        "health",
        text.as_bytes(),
        gave,
        chrono::Utc::now().timestamp(),
    )
    .map_err(storage)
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

/// Whether a source other than the health store `source` gave the row `key`
/// its track, series or body, as the part stamps say. A row so joined is the
/// other source's, and a health read is not offered to rewrite it.
fn parts_given_elsewhere(
    engine: &PersistentEngine,
    key: &str,
    source: SourceKind,
) -> rusqlite::Result<bool> {
    use crate::persistence::ride_parts::{Part, origin_of};
    for part in [Part::Track, Part::Series, Part::Body] {
        if let Some(Origin::Source(given)) = origin_of(&engine.db, key, part)?
            && given != source
        {
            return Ok(true);
        }
    }
    Ok(false)
}

/// Rewrite the ride a session made from a fuller read of it: more heart rate
/// once the store holds the rest, a series whose read failed or was not yet
/// granted, or the route, or more of it, once it is written. A read that is
/// not fuller writes nothing, so a withdrawn permission takes nothing away,
/// and neither does one of a row whose parts another source gave.
/// The text read replaces the original, which is set aside. `Some` with
/// whether the ride is tracked when the row was written.
fn refresh_own_row(
    engine: &mut PersistentEngine,
    key: &str,
    source: SourceKind,
    session: &HealthSession,
    text: Option<&str>,
) -> Result<Option<bool>, IngestError> {
    let storage = |e: rusqlite::Error| IngestError::Storage(e.to_string());
    if parts_given_elsewhere(engine, key, source).map_err(storage)? {
        return Ok(None);
    }
    let prepared = prepare_session(key.to_string(), session)?;
    if !fuller_than_held(engine, key, session, &prepared)? {
        return Ok(None);
    }
    let series = FileSeries {
        streams: &prepared.streams,
        clock: &prepared.clock,
        origin: Origin::from(source),
    };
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
    let mut written = Vec::new();
    let stored = place_session(engine, source, session, &mut written);
    if !written.is_empty() {
        ingest::finish_batch(engine, &written);
    }
    stored
}

/// Store a page of sessions read from `source`, each as [`store_session`]
/// stores one, and work out the page's scores, curves and fitness series once.
/// The answers keep the page's order, and a session the library refuses
/// answers its error without stopping the rest.
pub fn store_page(
    engine: &mut PersistentEngine,
    source: SourceKind,
    sessions: &[HealthSession],
) -> Vec<Result<Stored, IngestError>> {
    let mut written = Vec::new();
    let stored = sessions
        .iter()
        .map(|session| place_session(engine, source, session, &mut written))
        .collect();
    if !written.is_empty() {
        ingest::finish_batch(engine, &written);
    }
    stored
}

/// The session a row was made from, as its kept original holds it.
fn kept_session(
    engine: &PersistentEngine,
    key: &str,
) -> Result<Option<HealthSession>, IngestError> {
    Ok(
        crate::persistence::originals::original_with_format_of(&engine.db, key)
            .map_err(|e| IngestError::Storage(e.to_string()))?
            .filter(|(format, _)| format == "health")
            .and_then(|(_, bytes)| serde_json::from_slice::<HealthSession>(&bytes).ok()),
    )
}

/// Whether no source but the health store `source`, under `record_id`, holds
/// the ride `holder`.
fn held_only_by(
    db: &rusqlite::Connection,
    holder: &str,
    source: SourceKind,
    record_id: &str,
) -> rusqlite::Result<bool> {
    Ok(!ride_sources::held_live_by_other(
        db, holder, source, record_id,
    )?)
}

/// Whether the row `key` was made from a session with another start, end or
/// type than `session`, read from the row's own body, for a row that kept no
/// session text, such as a session with no series apart.
fn row_identity_differs(
    engine: &PersistentEngine,
    key: &str,
    session: &HealthSession,
) -> Result<bool, IngestError> {
    let storage = |e: rusqlite::Error| IngestError::Storage(e.to_string());
    let stored: Option<String> = engine
        .db
        .query_row(
            "SELECT raw FROM activity_bodies WHERE activity_id = ?1",
            [key],
            |row| row.get(0),
        )
        .map(Some)
        .or_else(|e| match e {
            rusqlite::Error::QueryReturnedNoRows => Ok(None),
            other => Err(other),
        })
        .map_err(storage)?;
    let Some(stored) = stored else {
        return Ok(false);
    };
    let wanted = prepare_session(key.to_string(), session)?;
    let identity = |raw: &str| {
        let body: serde_json::Value = serde_json::from_str(raw).unwrap_or_default();
        ["start_date", "elapsed_time", "type"].map(|field| body.get(field).cloned())
    };
    Ok(identity(&stored) != identity(&wanted.body.raw))
}

/// The record id of the session a changed read replaces, when it does: the
/// session's own id when its row was made from a session with another start,
/// end or type, or the id of a deleted session whose row only this store holds
/// and whose span the new session overlaps, when the session's own id is new.
fn changed_from(
    engine: &PersistentEngine,
    source: SourceKind,
    session: &HealthSession,
    gone: &[String],
) -> Result<Option<String>, IngestError> {
    let storage = |e: rusqlite::Error| IngestError::Storage(e.to_string());
    let own = key_of(source, &session.record_id);
    if engine.has_stored_activity(&own) {
        let differs = match kept_session(engine, &own)? {
            Some(kept) => {
                kept.start_unix != session.start_unix
                    || kept.end_unix != session.end_unix
                    || sport_of(&kept.kind) != sport_of(&session.kind)
            }
            None => row_identity_differs(engine, &own, session)?,
        };
        return Ok(differs.then(|| session.record_id.clone()));
    }
    if ride_door::held(&engine.db, source, &session.record_id)
        .map_err(storage)?
        .is_some()
    {
        return Ok(None);
    }
    let span = |s: &HealthSession| (s.start_unix, s.end_unix.unwrap_or(s.start_unix));
    let (start, end) = span(session);
    for id in gone {
        let old = key_of(source, id);
        if !engine.has_stored_activity(&old)
            || !held_only_by(&engine.db, &old, source, id).map_err(storage)?
        {
            continue;
        }
        let Some(kept) = kept_session(engine, &old)? else {
            continue;
        };
        let (kept_start, kept_end) = span(&kept);
        if start <= kept_end && kept_start <= end {
            return Ok(Some(id.clone()));
        }
    }
    Ok(None)
}

/// Replace the ride the session `old_id` made with the session as changed. The
/// athlete's own rows move to the new ride and the old text is set aside beside
/// the new. A ride a section is cut from with nothing else to cut it from, or
/// one another source also holds, is left as it is.
fn retake(
    engine: &mut PersistentEngine,
    source: SourceKind,
    old_id: &str,
    session: &HealthSession,
    written: &mut Vec<String>,
) -> Result<Stored, IngestError> {
    let storage = |e: rusqlite::Error| IngestError::Storage(e.to_string());
    let old = key_of(source, old_id);
    let old_text = kept_session(engine, &old)?
        .as_ref()
        .and_then(canonical_text);
    if !held_only_by(&engine.db, &old, source, old_id).map_err(storage)?
        || !engine.release_section_references(&old, None)
    {
        return Ok(Stored::AlreadyHeld);
    }
    let parked = format!("{old}{PARKED_SUFFIX}");
    // The parking, the removal, the placement and the move back are one
    // transaction: a store that fails leaves the old ride and the athlete's
    // rows where they were.
    crate::persistence::begin_write_txn(&engine.db).map_err(storage)?;
    // The athlete's section and route exclusions park under a key no ride row
    // holds, so their foreign keys are checked at the commit, when they have
    // moved home, and not at each statement.
    if let Err(e) = engine.db.execute_batch("PRAGMA defer_foreign_keys = ON") {
        crate::persistence::rollback_write_txn(&engine.db);
        return Err(storage(e));
    }
    let result = replace_ride(
        engine, source, &old, old_id, &parked, old_text, session, written,
    );
    match result {
        Ok(stored) => {
            crate::persistence::commit_write_txn(&engine.db).map_err(storage)?;
            Ok(stored)
        }
        Err(error) => {
            crate::persistence::rollback_write_txn(&engine.db);
            // The removal changed the memory tiers when its own savepoint
            // released, and the rollback did not undo that.
            if let Err(e) = engine.load() {
                log::error!("veloqrs: [HealthSession] reloading after a failed change: {e}");
            }
            engine.clear_memory_caches();
            Err(error)
        }
    }
}

/// The marker a ride's key carries while the athlete's rows are parked beside
/// the ride that replaces it.
const PARKED_SUFFIX: &str = "#changed";

/// The writes of a replacement, for the caller to run inside one transaction.
#[allow(clippy::too_many_arguments)]
fn replace_ride(
    engine: &mut PersistentEngine,
    source: SourceKind,
    old: &str,
    old_id: &str,
    parked: &str,
    old_text: Option<String>,
    session: &HealthSession,
    written: &mut Vec<String>,
) -> Result<Stored, IngestError> {
    let storage = |e: rusqlite::Error| IngestError::Storage(e.to_string());
    crate::persistence::ride_rows::move_athlete_rows(engine, old, parked).map_err(storage)?;
    engine
        .remove_activity_for(
            old,
            super::activity::removal::RemovalCause::ReplacedByChangedSession,
        )
        .map_err(storage)?;
    engine
        .db
        .execute(
            "DELETE FROM ride_sources WHERE kind = ?1 AND upstream_ref = ?2",
            rusqlite::params![source, old_id],
        )
        .map_err(storage)?;
    let stored = place_session(engine, source, session, written)?;
    let home = match &stored {
        Stored::Row { key, .. } => key.clone(),
        Stored::Linked { to } => to.clone(),
        Stored::AlreadyHeld => old.to_string(),
    };
    crate::persistence::ride_rows::move_athlete_rows(engine, parked, &home).map_err(storage)?;
    // An alert or an open page that names the key that went still opens the ride.
    crate::persistence::ride_sources::record_merge(&engine.db, old, &home).map_err(storage)?;
    if let Some(text) = old_text {
        crate::persistence::originals::set_aside(
            &engine.db,
            &home,
            source,
            "health",
            text.as_bytes(),
            chrono::Utc::now().timestamp(),
        )
        .map_err(storage)?;
    }
    Ok(stored)
}

/// Move the athlete's rows back from every parking key to the ride that holds
/// the record, for rows an earlier replacement left behind when it failed
/// part-way.
fn restore_parked(engine: &mut PersistentEngine, source: SourceKind) -> Result<(), IngestError> {
    let storage = |e: rusqlite::Error| IngestError::Storage(e.to_string());
    let pattern = format!("%{PARKED_SUFFIX}");
    let parked: Vec<String> = {
        let mut stmt = engine
            .db
            .prepare(
                "SELECT activity_id FROM activity_edits WHERE activity_id LIKE ?1
                 UNION SELECT activity_id FROM activity_labels WHERE activity_id LIKE ?1
                 UNION SELECT activity_id FROM exercise_set_corrections WHERE activity_id LIKE ?1
                 UNION SELECT recorded_activity_id FROM week_plan_lines
                       WHERE recorded_activity_id LIKE ?1",
            )
            .map_err(storage)?;
        let found = stmt
            .query_map([&pattern], |row| row.get::<_, String>(0))
            .map_err(storage)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(storage)?;
        found
    };
    let prefix = key_of(source, "");
    for parked_key in parked {
        let Some(old) = parked_key.strip_suffix(PARKED_SUFFIX) else {
            continue;
        };
        let Some(record_id) = old.strip_prefix(&prefix) else {
            continue;
        };
        let home = if engine.has_stored_activity(old) {
            Some(old.to_string())
        } else {
            ride_door::held(&engine.db, source, record_id).map_err(storage)?
        };
        let Some(home) = home else {
            continue;
        };
        crate::persistence::begin_write_txn(&engine.db).map_err(storage)?;
        let moved = crate::persistence::ride_rows::move_athlete_rows(engine, &parked_key, &home);
        match moved {
            Ok(()) => crate::persistence::commit_write_txn(&engine.db).map_err(storage)?,
            Err(e) => {
                crate::persistence::rollback_write_txn(&engine.db);
                return Err(storage(e));
            }
        }
    }
    Ok(())
}

/// Place one session and push the key of each row it wrote onto `written`,
/// which the caller finishes.
fn place_session(
    engine: &mut PersistentEngine,
    source: SourceKind,
    session: &HealthSession,
    written: &mut Vec<String>,
) -> Result<Stored, IngestError> {
    let source = health_store(source)?;
    if session.record_id.trim().is_empty() {
        return Err(refuse("the session has no record id"));
    }
    let key = key_of(source, &session.record_id);
    restore_parked(engine, source)?;
    if let Some(gone) = &session.changed
        && let Some(old_id) = changed_from(engine, source, session, gone)?
    {
        return retake(engine, source, &old_id, session, written);
    }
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
            written.push(key.clone());
            return Ok(Stored::Row {
                key,
                tracked,
                ambiguous: false,
            });
        }
        offer_original(engine, &row, source, text.as_deref())?;
        return Ok(Stored::AlreadyHeld);
    }
    let prepared = prepare_session(key.clone(), session);
    let ambiguous = match ingest::place_file(engine, &prepared, source, &session.record_id, &[]) {
        Placed::Held(row) => {
            offer_original(engine, &row, source, text.as_deref())?;
            return Ok(Stored::AlreadyHeld);
        }
        Placed::Declared(row) | Placed::Same(row) | Placed::Within(row) => {
            let bytes = text.as_deref().map(str::as_bytes).unwrap_or_default();
            ingest::link_to_row_owing(
                engine,
                &row,
                source,
                bytes,
                &prepared,
                (source, &session.record_id),
                written,
            )?;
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
    written.push(key.clone());
    Ok(Stored::Row {
        key,
        tracked,
        ambiguous,
    })
}

/// Whether the athlete has work of their own on the activity: an edit, a
/// label, a set correction or a week-plan line recording it.
fn athlete_has_rows(db: &rusqlite::Connection, id: &str) -> rusqlite::Result<bool> {
    db.query_row(
        "SELECT EXISTS (SELECT 1 FROM activity_edits WHERE activity_id = ?1)
             OR EXISTS (SELECT 1 FROM activity_labels WHERE activity_id = ?1)
             OR EXISTS (SELECT 1 FROM exercise_set_corrections WHERE activity_id = ?1)
             OR EXISTS (SELECT 1 FROM week_plan_lines WHERE recorded_activity_id = ?1)",
        [id],
        |row| row.get(0),
    )
}

/// Take a deleted session out of the library. The row the session made goes
/// only when no other source holds it and the athlete has added nothing to it;
/// a ride a file or another connector also holds stays, without the session's
/// name, and one the athlete added to stays under the store's name.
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
            "SELECT activity_id FROM ride_sources
             WHERE kind = ?1 AND upstream_ref = ?2 AND gone_at IS NULL",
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
    let others = ride_sources::held_live_by_other(&engine.db, &holder, source, record_id)
        .map_err(storage)?;
    if holder == key_of(source, record_id) && !others {
        if athlete_has_rows(&engine.db, &holder).map_err(storage)? {
            // The athlete's name, notes, labels, set corrections or plan link
            // are theirs and nothing else holds them, so the ride stays, still
            // named by the store, with its holder stamped gone.
            ride_sources::depart(
                &engine.db,
                source,
                "",
                record_id,
                chrono::Utc::now().timestamp(),
            )
            .map_err(storage)?;
            super::activity::history::note_left_source(
                &engine.db,
                &holder,
                source.as_str(),
                "athletes_own_words",
            )
            .map_err(storage)?;
            return Ok(Removed::Kept);
        }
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
            super::activity::history::note_left_source(
                &engine.db,
                &holder,
                source.as_str(),
                "section_drawn_from",
            )
            .map_err(storage)?;
            return Ok(Removed::Kept);
        }
        engine
            .remove_activity_for(
                &holder,
                super::activity::removal::RemovalCause::DeletedInHealthStore,
            )
            .map_err(storage)?;
        return Ok(Removed::Row);
    }
    engine
        .db
        .execute(
            "DELETE FROM ride_sources WHERE kind = ?1 AND upstream_ref = ?2",
            rusqlite::params![source, record_id],
        )
        .map_err(storage)?;
    // The session text the store gave is a copy only the store held, so with
    // its holder unlinked it no longer counts as another source of the ride.
    if crate::persistence::originals::original_from(&engine.db, &holder, source)
        .map_err(storage)?
        .is_some()
    {
        crate::persistence::originals::release_kept_files(&engine.db, &holder, |kind| {
            kind == source
        })
        .map_err(storage)?;
    }
    Ok(Removed::Unlinked)
}

/// Settle the store's held sessions that a full read of `from..=to` (Unix
/// seconds of the session's start) did not deliver, through the rule a reported
/// deletion follows. A session starting outside the range, or with no known
/// start, is left alone, as the read said nothing of it. Returns how many rows
/// went.
///
/// # Errors
///
/// A source that is not a health store, or a removal the library refused.
pub fn settle_unseen_sessions(
    engine: &mut PersistentEngine,
    source: SourceKind,
    seen: &[String],
    from: i64,
    to: i64,
) -> Result<u32, IngestError> {
    let source = health_store(source)?;
    let storage = |e: rusqlite::Error| IngestError::Storage(e.to_string());
    let held: Vec<String> = {
        let mut query = engine
            .db
            .prepare_cached(
                "SELECT s.upstream_ref FROM ride_sources s
                 JOIN ride_identity i ON i.activity_id = s.activity_id
                 WHERE s.kind = ?1 AND s.account_ref = '' AND s.gone_at IS NULL
                   AND i.start_utc BETWEEN ?2 AND ?3",
            )
            .map_err(storage)?;
        query
            .query_map(rusqlite::params![source, from, to], |row| row.get(0))
            .map_err(storage)?
            .collect::<Result<_, _>>()
            .map_err(storage)?
    };
    let seen: std::collections::HashSet<&str> = seen.iter().map(String::as_str).collect();
    let mut settled = 0;
    for id in held.iter().filter(|id| !seen.contains(id.as_str())) {
        if remove_session(engine, source, id)? == Removed::Row {
            settled += 1;
        }
    }
    Ok(settled)
}

#[cfg(test)]
#[path = "tests/health_session.rs"]
mod tests;
