//! Whether a ride is already in the library, decided in one place.
//!
//! A library holds a ride once, whichever way it arrives: synced from
//! intervals.icu, pulled from Garmin, recorded on the phone or read from a
//! file. `ride_identity` keeps what two rows are compared by. The start and
//! the sport follow the stored body through the table's triggers, so every
//! writer of a body is covered, and the store of a file adds the recording
//! device's serial number and the time the file was created ([`record`]).
//!
//! [`existing_ride_for`] asks in two steps. A file that carries both device
//! figures is the ride of the row with the same pair, which is how a head
//! unit's own file and a copy of it are one ride. Failing that, the ride is the
//! row that started within [`START_TOLERANCE_SECS`] with the same sport, or
//! failing that the same sport family, since two sources name an indoor ride
//! or a strength session differently: a
//! file written again by another program has its own serial and creation time
//! and keeps the session's start. A start is read on the athlete's wall clock,
//! as `activity_bodies.date` holds it, since an intervals.icu body carries no
//! other.
//!
//! Two starts are compared as UTC instants when both rows have one, since a
//! file in UTC and a synced row in the athlete's zone hold different wall
//! clocks for one ride, and as wall clocks otherwise. A sport of `Other`, which
//! is what a file with no sport reads as, matches any sport; a row of sport
//! `Other` is found by any. An exact sport is tried first. When several rows
//! hold a tier, the one whose elapsed time is within 2 % or 10 s of the
//! arrival's is the ride, if exactly one is.
//!
//! More than one candidate links nothing: the caller stores the file as a row
//! of its own and counts the ambiguity, as the Garmin link does.

use rusqlite::{Connection, Result as SqlResult, params};

/// How far apart two starts may be for one ride. Two devices recording one
/// ride start seconds apart, and two rides of one athlete are further apart
/// than a minute.
pub const START_TOLERANCE_SECS: i64 = 60;

/// How far apart two elapsed times may be for one ride, at least, in seconds.
const ELAPSED_SLACK_SECS: i64 = 10;

/// How far apart two elapsed times may be for one ride, as a percentage of
/// the arrival's.
const ELAPSED_SLACK_PERCENT: i64 = 2;

/// What a stored ride is compared by.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RideIdentity {
    /// The recording device's serial number, from the file's `file_id`.
    pub device_serial: Option<u64>,
    /// When that file was created, in Unix seconds.
    pub created_unix: Option<i64>,
    /// The start on the athlete's wall clock, in seconds.
    pub start_local: i64,
    /// The start as a UTC instant, in Unix seconds, when the source gives one.
    pub start_utc: Option<i64>,
    pub sport: String,
    /// The seconds the ride lasted on the clock, when the source gives them.
    pub elapsed_secs: Option<i64>,
}

impl RideIdentity {
    /// The device pair, when the file carries both halves.
    fn device(&self) -> Option<(u64, i64)> {
        self.device_serial.zip(self.created_unix)
    }
}

/// The rows a ride matched.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Existing {
    Nothing,
    /// The key of the one row that holds the ride.
    One(String),
    /// The keys of every candidate, when there were several.
    Ambiguous(Vec<String>),
}

impl Existing {
    fn of(mut keys: Vec<String>) -> Self {
        keys.sort();
        keys.dedup();
        match keys.len() {
            0 => Self::Nothing,
            1 => Self::One(keys.remove(0)),
            _ => Self::Ambiguous(keys),
        }
    }
}

fn keys_of(conn: &Connection, sql: &str, args: impl rusqlite::Params) -> SqlResult<Vec<String>> {
    conn.prepare_cached(sql)?
        .query_map(args, |row| row.get::<_, String>(0))?
        .collect()
}

/// The stored row that holds the ride `identity` describes, if there is
/// exactly one.
pub fn existing_ride_for(conn: &Connection, identity: &RideIdentity) -> SqlResult<Existing> {
    if let Some((serial, created)) = identity.device() {
        let by_device = keys_of(
            conn,
            "SELECT i.activity_id FROM ride_identity i
             JOIN activity_bodies b ON b.activity_id = i.activity_id
             WHERE i.device_serial = ?1 AND i.created_unix = ?2",
            params![serial as i64, created],
        )?;
        if !by_device.is_empty() {
            return Ok(Existing::of(by_device));
        }
    }
    let start_utc = identity.start_utc;
    // Per candidate, UTC starts are compared when both sides have one and the
    // wall clocks otherwise.
    let mut statement = conn.prepare_cached(
        "SELECT i.activity_id, i.sport, i.elapsed_secs FROM ride_identity i
         JOIN activity_bodies b ON b.activity_id = i.activity_id
         WHERE CASE WHEN ?3 IS NOT NULL AND i.start_utc IS NOT NULL
                    THEN i.start_utc BETWEEN ?3 - ?4 AND ?3 + ?4
                    ELSE i.start_local BETWEEN ?1 AND ?2 END",
    )?;
    let candidates = statement
        .query_map(
            params![
                identity.start_local - START_TOLERANCE_SECS,
                identity.start_local + START_TOLERANCE_SECS,
                start_utc,
                START_TOLERANCE_SECS
            ],
            |row| {
                Ok(Candidate {
                    key: row.get(0)?,
                    sport: row.get::<_, Option<String>>(1)?.unwrap_or_default(),
                    elapsed_secs: row.get(2)?,
                })
            },
        )?
        .collect::<SqlResult<Vec<_>>>()?;
    let family = crate::sport::sport_family(&identity.sport);
    // The exact sport first. Failing that, a sport of the same family, and a
    // sport the file could not name matches any, as does a row stored without
    // one.
    let tiers: [&dyn Fn(&Candidate) -> bool; 2] = [&|c| c.sport == identity.sport, &|c| {
        identity.sport == UNNAMED
            || c.sport == UNNAMED
            || crate::sport::sport_family(&c.sport) == family
    }];
    for tier in tiers {
        let held: Vec<&Candidate> = candidates.iter().filter(|c| tier(c)).collect();
        if !held.is_empty() {
            return Ok(Existing::of(narrowed(&held, identity.elapsed_secs)));
        }
    }
    Ok(Existing::Nothing)
}

/// The sport a file with none reads as, which matches any.
const UNNAMED: &str = "Other";

struct Candidate {
    key: String,
    sport: String,
    elapsed_secs: Option<i64>,
}

/// The keys of the candidates, cut to the one lasting as long as the arrival
/// when several hold the start and exactly one does. An arrival or a row with
/// no elapsed time is not narrowed.
fn narrowed(held: &[&Candidate], elapsed: Option<i64>) -> Vec<String> {
    let all = || held.iter().map(|c| c.key.clone()).collect();
    let Some(elapsed) = elapsed.filter(|_| held.len() > 1) else {
        return all();
    };
    let slack = ELAPSED_SLACK_SECS.max(elapsed.abs() * ELAPSED_SLACK_PERCENT / 100);
    let near: Vec<&&Candidate> = held
        .iter()
        .filter(|c| c.elapsed_secs.is_some_and(|e| (e - elapsed).abs() <= slack))
        .collect();
    match near.as_slice() {
        [only] => vec![only.key.clone()],
        _ => all(),
    }
}

/// Note the device figures of the file the row `key` was made from. The start
/// and the sport are the body's, kept by the table's triggers, so a row with no
/// body yet is given them here.
pub fn record(conn: &Connection, key: &str, identity: &RideIdentity) -> SqlResult<()> {
    conn.prepare_cached(
        "INSERT INTO ride_identity
             (activity_id, device_serial, created_unix, start_local, start_utc, sport, elapsed_secs)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
         ON CONFLICT(activity_id) DO UPDATE SET
             device_serial = excluded.device_serial, created_unix = excluded.created_unix,
             start_utc = COALESCE(excluded.start_utc, start_utc),
             elapsed_secs = COALESCE(excluded.elapsed_secs, elapsed_secs)",
    )?
    .execute(params![
        key,
        identity.device_serial.map(|n| n as i64),
        identity.created_unix,
        identity.start_local,
        identity.start_utc,
        identity.sport,
        identity.elapsed_secs
    ])
    .map(|_| ())
}

#[cfg(test)]
#[path = "tests/ride_identity.rs"]
mod tests;
