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

use rusqlite::{Connection, OptionalExtension, Result as SqlResult, params};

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

/// Whether a ride of `sport` is a lift: a strength session, or a workout of
/// the strength family with no track, as a watch names a cardio workout.
fn lifts(sport: &str, tracked: bool) -> bool {
    crate::sport::is_strength(sport)
        || (!tracked && crate::sport::sport_family(sport) == "Strength")
}

/// How long `a` and `b`, each a start and a length in seconds, run at once.
fn overlap((a_start, a_len): (i64, i64), (b_start, b_len): (i64, i64)) -> i64 {
    ((a_start + a_len).min(b_start + b_len) - a_start.max(b_start)).max(0)
}

/// Whether two lifts are one workout: they run at once for at least half of
/// the shorter.
fn one_workout(a: (i64, i64), b: (i64, i64)) -> bool {
    let shorter = a.1.min(b.1);
    shorter > 0 && overlap(a, b) * 2 >= shorter
}

/// The stored lift that `identity` is the same workout as, by time rather than
/// start, when one side is a session this phone recorded: `from_phone` says
/// the arrival is, and a stored row is when the phone holds it.
///
/// A watch and the phone following one lift are started apart by however long
/// the athlete took to start the second, often more than
/// [`START_TOLERANCE_SECS`], and the two run for most of one another. So two
/// lifts are one when they run at once for at least half of the shorter. Only
/// a lift is paired so: an endurance ride keeps the start rule, since two of
/// those can overlap without being one. More than one candidate links nothing,
/// as with the start.
pub fn overlapping_lift_for(
    conn: &Connection,
    identity: &RideIdentity,
    from_phone: bool,
) -> SqlResult<Existing> {
    let Some(length) = identity.elapsed_secs.filter(|&secs| secs > 0) else {
        return Ok(Existing::Nothing);
    };
    // A track is not known for an arrival, so its sport decides.
    if !lifts(&identity.sport, false) {
        return Ok(Existing::Nothing);
    }
    // Any row that could overlap starts within a day of the arrival, read on
    // the wall clock, which is indexed; the overlap is then read per row.
    let mut statement = conn.prepare_cached(
        "SELECT i.activity_id, i.sport, i.start_local, i.start_utc, i.elapsed_secs,
                EXISTS (SELECT 1 FROM ride_sources s
                        WHERE s.activity_id = i.activity_id AND s.kind = 'phone'),
                EXISTS (SELECT 1 FROM gps_tracks g WHERE g.activity_id = i.activity_id)
         FROM ride_identity i
         JOIN activity_bodies b ON b.activity_id = i.activity_id
         WHERE i.start_local BETWEEN ?1 - 86400 AND ?1 + 86400 AND i.elapsed_secs > 0",
    )?;
    let rows = statement
        .query_map(params![identity.start_local], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, Option<String>>(1)?.unwrap_or_default(),
                row.get::<_, i64>(2)?,
                row.get::<_, Option<i64>>(3)?,
                row.get::<_, i64>(4)?,
                row.get::<_, bool>(5)?,
                row.get::<_, bool>(6)?,
            ))
        })?
        .collect::<SqlResult<Vec<_>>>()?;
    let keys = rows
        .into_iter()
        .filter(|(_, sport, _, _, _, phone, tracked)| {
            (from_phone || *phone) && lifts(sport, *tracked)
        })
        .filter(|(_, _, local, utc, elapsed, _, _)| {
            let (theirs, ours) = match (utc, identity.start_utc) {
                (Some(theirs), Some(ours)) => (*theirs, ours),
                _ => (*local, identity.start_local),
            };
            one_workout((theirs, *elapsed), (ours, length))
        })
        .map(|(key, ..)| key)
        .collect();
    Ok(Existing::of(keys))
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

/// Note the Veloq session the file the row `key` was made from names.
pub fn record_watch_session(conn: &Connection, key: &str, session_id: &str) -> SqlResult<()> {
    conn.execute(
        "UPDATE ride_identity SET watch_session_id = ?2 WHERE activity_id = ?1",
        params![key, session_id],
    )
    .map(|_| ())
}

/// The row stored from a watch's file that names the session `session_id`.
pub fn row_naming_session(conn: &Connection, session_id: &str) -> SqlResult<Option<String>> {
    conn.query_row(
        "SELECT i.activity_id FROM ride_identity i
         WHERE i.watch_session_id = ?1
           AND (EXISTS (SELECT 1 FROM activity_bodies b WHERE b.activity_id = i.activity_id)
                OR EXISTS (SELECT 1 FROM activities a WHERE a.id = i.activity_id))
         ORDER BY i.activity_id LIMIT 1",
        [session_id],
        |row| row.get(0),
    )
    .optional()
}

#[cfg(test)]
#[path = "tests/ride_identity.rs"]
mod tests;
