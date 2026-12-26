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
//! A multisport file is not a file that names no sport, though both read as
//! `Other`. It matches only a row marked multisport at the same start, so a
//! race file never joins the leg that started it, and a leg never joins the
//! race. The single-sport rows that start inside its span are
//! [`legs_within`], which the door reports as rivals.
//!
//! When those legs cover the race, their distances summing to within 5 % of
//! its own, or their elapsed times when a side says no distance, the legs are
//! the activities and the race is no row of its own: [`covering_first_leg`]
//! names the leg it lies on, and [`covered_races`] finds a race stored before
//! its legs, for its row to be retired onto that leg.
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
#[derive(Debug, Clone, PartialEq)]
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
    /// Whether the file's sessions name more than one sport, as a triathlon's
    /// file does. Its sport reads as [`UNNAMED`], which it is not: it is
    /// several, and matches only a row marked the same.
    pub multisport: bool,
    /// How far the ride went, in metres, when the source says.
    pub distance_m: Option<f64>,
    /// Whether `start_local` is a guess at the zone rather than what the
    /// ride's source said, so the zone is still open.
    pub zone_inferred: bool,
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

/// Whether `row` is held under the device pair `identity` carries: the same
/// serial number and creation time name one recording whatever its start or
/// track, so such a row is the ride without any further test. False for an
/// identity with no device pair.
pub fn names_device(conn: &Connection, identity: &RideIdentity, row: &str) -> SqlResult<bool> {
    let Some((serial, created)) = identity.device() else {
        return Ok(false);
    };
    conn.prepare_cached(
        "SELECT 1 FROM ride_identity WHERE activity_id = ?1
           AND device_serial = ?2 AND created_unix = ?3",
    )?
    .exists(params![row, serial as i64, created])
}

/// The stored row that holds the ride `identity` describes, if there is
/// exactly one.
pub fn existing_ride_for(conn: &Connection, identity: &RideIdentity) -> SqlResult<Existing> {
    existing_ride_other_than(conn, identity, None)
}

/// [`existing_ride_for`] with the row `except` left out of the search, for an
/// identity that is itself a stored row asking which other row holds its ride.
pub fn existing_ride_other_than(
    conn: &Connection,
    identity: &RideIdentity,
    except: Option<&str>,
) -> SqlResult<Existing> {
    if let Some((serial, created)) = identity.device() {
        let by_device = keys_of(
            conn,
            "SELECT i.activity_id FROM ride_identity i
             JOIN activity_bodies b ON b.activity_id = i.activity_id
             WHERE i.device_serial = ?1 AND i.created_unix = ?2",
            params![serial as i64, created],
        )?
        .into_iter()
        .filter(|key| Some(key.as_str()) != except)
        .collect::<Vec<_>>();
        if !by_device.is_empty() {
            return Ok(Existing::of(by_device));
        }
    }
    let start_utc = identity.start_utc;
    // Per candidate, UTC starts are compared when both sides have one and the
    // wall clocks otherwise.
    let mut statement = conn.prepare_cached(
        "SELECT i.activity_id, i.sport, i.elapsed_secs, COALESCE(i.multisport, 0)
         FROM ride_identity i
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
                    multisport: row.get(3)?,
                })
            },
        )?
        .collect::<SqlResult<Vec<_>>>()?
        .into_iter()
        .filter(|c| Some(c.key.as_str()) != except)
        // A multisport file and a single-sport one are never the same ride by
        // start, whatever the sport words say.
        .filter(|c| c.multisport == identity.multisport)
        .collect::<Vec<_>>();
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

/// The seconds the stored ride `row` lasted on the clock, when it records
/// them.
pub fn elapsed_of(conn: &Connection, row: &str) -> SqlResult<Option<i64>> {
    Ok(conn
        .query_row(
            "SELECT elapsed_secs FROM ride_identity WHERE activity_id = ?1",
            params![row],
            |r| r.get::<_, Option<i64>>(0),
        )
        .optional()?
        .flatten())
}

/// The sport a file with none reads as, which matches any.
const UNNAMED: &str = "Other";

struct Candidate {
    key: String,
    sport: String,
    elapsed_secs: Option<i64>,
    multisport: bool,
}

/// The single-sport rows that start inside the span of the multisport ride
/// `identity`: the legs it may hold. None for a ride that is not multisport or
/// that records no length.
pub fn legs_within(conn: &Connection, identity: &RideIdentity) -> SqlResult<Vec<String>> {
    let mut keys: Vec<String> = held_legs(conn, identity)?
        .into_iter()
        .map(|leg| leg.key)
        .collect();
    keys.sort();
    Ok(keys)
}

/// How far the legs' summed distance, or failing that their summed time, may
/// lie from the race's own for the legs to be the race, as a percentage of the
/// race's.
const COVER_SLACK_PERCENT: f64 = 5.0;

/// A single-sport row held inside a race's span.
struct HeldLeg {
    key: String,
    elapsed_secs: Option<i64>,
    distance_m: Option<f64>,
}

/// The single-sport rows that start inside the span of the multisport ride
/// `identity`, the first to start first. None for a ride that is not
/// multisport or that records no length.
fn held_legs(conn: &Connection, identity: &RideIdentity) -> SqlResult<Vec<HeldLeg>> {
    let Some(length) = identity.elapsed_secs.filter(|_| identity.multisport) else {
        return Ok(Vec::new());
    };
    let (column, start) = match identity.start_utc {
        Some(utc) => ("start_utc", utc),
        None => ("start_local", identity.start_local),
    };
    conn.prepare_cached(&format!(
        "SELECT i.activity_id, i.elapsed_secs,
                CASE WHEN json_valid(b.raw)
                     THEN CAST(json_extract(b.raw, '$.distance') AS REAL) END
         FROM ride_identity i
         JOIN activity_bodies b ON b.activity_id = i.activity_id
         WHERE COALESCE(i.multisport, 0) = 0
           AND i.{column} BETWEEN ?1 - ?3 AND ?1 + ?2
         ORDER BY i.{column}, i.activity_id"
    ))?
    .query_map(params![start, length, START_TOLERANCE_SECS], |row| {
        Ok(HeldLeg {
            key: row.get(0)?,
            elapsed_secs: row.get(1)?,
            distance_m: row.get(2)?,
        })
    })?
    .collect()
}

/// Whether `legs` are the whole of the race `race`: their distances sum to
/// within [`COVER_SLACK_PERCENT`] of its own, or, when the race or a leg says
/// no distance, their elapsed times do. A race or a leg that says neither is
/// covered by nothing.
fn legs_cover(race: &RideIdentity, legs: &[HeldLeg]) -> bool {
    if legs.is_empty() {
        return false;
    }
    let near =
        |sum: f64, own: f64| own > 0.0 && (sum - own).abs() <= own * COVER_SLACK_PERCENT / 100.0;
    let distances: Option<Vec<f64>> = legs
        .iter()
        .map(|leg| leg.distance_m.filter(|metres| *metres > 0.0))
        .collect();
    if let (Some(own), Some(distances)) = (race.distance_m.filter(|m| *m > 0.0), distances) {
        return near(distances.iter().sum(), own);
    }
    let times: Option<Vec<i64>> = legs
        .iter()
        .map(|leg| leg.elapsed_secs.filter(|secs| *secs > 0))
        .collect();
    match (race.elapsed_secs.filter(|secs| *secs > 0), times) {
        (Some(own), Some(times)) => near(times.iter().sum::<i64>() as f64, own as f64),
        _ => false,
    }
}

/// The first leg of the multisport ride `identity`, when the single-sport rows
/// the library holds inside its span cover it: the race is then those legs,
/// and no row of its own. None for a ride that is not multisport, and for one
/// its held legs do not cover.
pub fn covering_first_leg(conn: &Connection, identity: &RideIdentity) -> SqlResult<Option<String>> {
    let legs = held_legs(conn, identity)?;
    if !legs_cover(identity, &legs) {
        return Ok(None);
    }
    Ok(legs.into_iter().next().map(|leg| leg.key))
}

/// The identity the stored row `key` is compared by, or none when the row
/// holds no body. The distance is the body's own.
pub fn identity_of(conn: &Connection, key: &str) -> SqlResult<Option<RideIdentity>> {
    conn.prepare_cached(
        "SELECT i.device_serial, i.created_unix, i.start_local, i.start_utc, i.sport,
                i.elapsed_secs, COALESCE(i.multisport, 0),
                CASE WHEN json_valid(b.raw)
                     THEN CAST(json_extract(b.raw, '$.distance') AS REAL) END
         FROM ride_identity i
         JOIN activity_bodies b ON b.activity_id = i.activity_id
         WHERE i.activity_id = ?1",
    )?
    .query_row(params![key], |row| {
        Ok(RideIdentity {
            device_serial: row.get::<_, Option<i64>>(0)?.map(|n| n as u64),
            created_unix: row.get(1)?,
            start_local: row.get(2)?,
            start_utc: row.get(3)?,
            sport: row.get::<_, Option<String>>(4)?.unwrap_or_default(),
            elapsed_secs: row.get(5)?,
            multisport: row.get(6)?,
            distance_m: row.get(7)?,
            zone_inferred: false,
        })
    })
    .optional()
}

/// Every leg of the multisport ride `identity`, in start order, when the legs
/// the library holds cover it. Empty for any other ride.
pub fn covering_legs(conn: &Connection, identity: &RideIdentity) -> SqlResult<Vec<String>> {
    let legs = held_legs(conn, identity)?;
    if !legs_cover(identity, &legs) {
        return Ok(Vec::new());
    }
    Ok(legs.into_iter().map(|leg| leg.key).collect())
}

/// Each stored multisport row the legs the library holds now cover, with its
/// first leg: a race stored before its legs, whose row a leg's arrival leaves
/// counting the event twice.
pub fn covered_races(conn: &Connection) -> SqlResult<Vec<(String, String)>> {
    let races = conn
        .prepare_cached(
            "SELECT i.activity_id, i.start_local, i.start_utc, i.sport, i.elapsed_secs,
                    CASE WHEN json_valid(b.raw)
                         THEN CAST(json_extract(b.raw, '$.distance') AS REAL) END
             FROM ride_identity i
             JOIN activity_bodies b ON b.activity_id = i.activity_id
             WHERE i.multisport = 1
             ORDER BY i.activity_id",
        )?
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                RideIdentity {
                    device_serial: None,
                    created_unix: None,
                    start_local: row.get(1)?,
                    start_utc: row.get(2)?,
                    sport: row.get::<_, Option<String>>(3)?.unwrap_or_default(),
                    elapsed_secs: row.get(4)?,
                    multisport: true,
                    distance_m: row.get(5)?,
                    zone_inferred: false,
                },
            ))
        })?
        .collect::<SqlResult<Vec<_>>>()?;
    let mut covered = Vec::new();
    for (race, identity) in races {
        if let Some(leg) = covering_first_leg(conn, &identity)? {
            covered.push((race, leg));
        }
    }
    Ok(covered)
}

/// Whether the stored row `key` is marked multisport: a race's own row.
pub fn marked_multisport(conn: &Connection, key: &str) -> SqlResult<bool> {
    Ok(conn
        .prepare_cached("SELECT multisport FROM ride_identity WHERE activity_id = ?1")?
        .query_row(params![key], |row| row.get::<_, Option<bool>>(0))
        .optional()?
        .flatten()
        .unwrap_or(false))
}

/// The farthest a zone sits from UTC, in seconds.
const MAX_ZONE_OFFSET_SECS: i64 = 14 * 3_600;

/// The rows with no UTC start that could be the ride `identity` describes in
/// another zone: the same sport and length, and a wall clock a whole number
/// of hours from the arrival's UTC start. Such a row cannot be joined, since
/// two rides an hour apart look the same, so it is only a rival. None for an
/// arrival with no UTC start or no length.
pub fn zoned_rivals(conn: &Connection, identity: &RideIdentity) -> SqlResult<Vec<String>> {
    let (Some(utc), Some(elapsed)) = (identity.start_utc, identity.elapsed_secs) else {
        return Ok(Vec::new());
    };
    // An arrival whose source gave a wall clock that differs from its UTC start knows its zone,
    // and a row with the same wall clock was matched by start. An arrival stamped in UTC, or one
    // whose wall clock was guessed, leaves the zone open.
    if identity.start_local != utc && !identity.zone_inferred {
        return Ok(Vec::new());
    }
    let slack = ELAPSED_SLACK_SECS.max(elapsed.abs() * ELAPSED_SLACK_PERCENT / 100);
    let family = crate::sport::sport_family(&identity.sport);
    let mut statement = conn.prepare_cached(
        "SELECT i.activity_id, i.start_local, i.sport, i.elapsed_secs
         FROM ride_identity i
         JOIN activity_bodies b ON b.activity_id = i.activity_id
         WHERE i.start_utc IS NULL AND COALESCE(i.multisport, 0) = ?4
           AND i.start_local BETWEEN ?1 - ?3 AND ?2 + ?3
         ORDER BY i.activity_id",
    )?;
    let rows = statement
        .query_map(
            params![
                utc - MAX_ZONE_OFFSET_SECS,
                utc + MAX_ZONE_OFFSET_SECS,
                START_TOLERANCE_SECS,
                identity.multisport
            ],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, i64>(1)?,
                    row.get::<_, Option<String>>(2)?.unwrap_or_default(),
                    row.get::<_, Option<i64>>(3)?,
                ))
            },
        )?
        .collect::<SqlResult<Vec<_>>>()?;
    Ok(rows
        .into_iter()
        .filter(|(_, start_local, sport, row_elapsed)| {
            let offset = start_local - utc;
            let into_hour = offset.rem_euclid(3_600);
            let whole_hours = into_hour.min(3_600 - into_hour) <= START_TOLERANCE_SECS;
            let same_sport = *sport == identity.sport
                || identity.sport == UNNAMED
                || sport == UNNAMED
                || crate::sport::sport_family(sport) == family;
            let same_length = row_elapsed.is_some_and(|e| (e - elapsed).abs() <= slack);
            offset.abs() > START_TOLERANCE_SECS && whole_hours && same_sport && same_length
        })
        .map(|(key, ..)| key)
        .collect())
}

/// Give the rows a phone recording saved before its body carried a
/// `start_date` the recording's start as their UTC start. A row with no UTC
/// start is only a rival of a zoned file, never joined by it, and the
/// recording holds the instant the body lacks. A row that has a UTC start is
/// left as it is. Returns the rows given one.
pub fn backfill_recording_starts(conn: &Connection) -> SqlResult<usize> {
    conn.execute(
        "UPDATE ride_identity
         SET start_utc = (
             SELECT r.start_time / 1000 FROM recordings r
             WHERE COALESCE(r.engine_activity_id, 'local-recording-' || r.id)
                   = ride_identity.activity_id
             ORDER BY r.created_at LIMIT 1)
         WHERE start_utc IS NULL AND EXISTS (
             SELECT 1 FROM recordings r
             WHERE COALESCE(r.engine_activity_id, 'local-recording-' || r.id)
                   = ride_identity.activity_id AND r.start_time > 0)",
        [],
    )
}

/// Mark the rows stored before the mark existed whose kept original is a
/// multisport file. A row typed anything but `Other` is not one, and a row
/// with no readable original stays unmarked. Each row examined is settled as
/// marked or not, so a later open does not read it again.
pub fn mark_multisport_originals(conn: &Connection) -> SqlResult<usize> {
    let owed = keys_of(
        conn,
        "SELECT i.activity_id FROM ride_identity i
         WHERE i.multisport IS NULL AND (i.sport = 'Other' OR i.sport IS NULL)
           AND EXISTS (SELECT 1 FROM ride_originals o WHERE o.activity_id = i.activity_id)",
        [],
    )?;
    let mut marked = 0;
    for key in owed {
        let multisport = super::originals::original_of(conn, &key)?
            .and_then(|bytes| crate::fit::peek(&bytes).ok())
            .is_some_and(|peeked| peeked.multisport);
        conn.execute(
            "UPDATE ride_identity SET multisport = ?2 WHERE activity_id = ?1",
            params![key, multisport],
        )?;
        marked += usize::from(multisport);
    }
    Ok(marked)
}

/// Settle the multisport mark of the row `key` when it holds none: marked when
/// its kept original is a multisport file, unmarked otherwise. A row made by a
/// restore has no mark until its original is back, and a row already marked
/// is left as it is.
pub fn settle_multisport(conn: &Connection, key: &str) -> SqlResult<()> {
    let multisport = super::originals::original_of(conn, key)?
        .and_then(|bytes| crate::fit::peek(&bytes).ok())
        .is_some_and(|peeked| peeked.multisport);
    conn.execute(
        "UPDATE ride_identity SET multisport = ?2
         WHERE activity_id = ?1 AND multisport IS NULL",
        params![key, multisport],
    )?;
    Ok(())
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
pub(super) fn lifts(sport: &str, tracked: bool) -> bool {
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

/// Which of `activity_ids` are copies of one outing, read from the spans
/// `ride_identity` holds. A row with no elapsed time is its own outing. Starts
/// are compared as UTC instants when every row has one and as wall clocks
/// otherwise, so a mix never sets a zone offset against a clock.
pub fn outings_among<'a>(
    conn: &Connection,
    activity_ids: impl IntoIterator<Item = &'a str>,
) -> crate::persistence::records::Outings {
    let ids: Vec<&str> = activity_ids.into_iter().collect();
    let Ok(ids) = serde_json::to_string(&ids) else {
        return Default::default();
    };
    let Ok(mut statement) = conn.prepare_cached(
        "SELECT activity_id, sport, start_local, start_utc, elapsed_secs FROM ride_identity
         WHERE elapsed_secs > 0 AND activity_id IN (SELECT value FROM json_each(?1))",
    ) else {
        return Default::default();
    };
    let rows: Vec<(String, String, i64, Option<i64>, i64)> = statement
        .query_map(params![ids], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, Option<String>>(1)?.unwrap_or_default(),
                row.get::<_, i64>(2)?,
                row.get::<_, Option<i64>>(3)?,
                row.get::<_, i64>(4)?,
            ))
        })
        .map(|mapped| mapped.flatten().collect())
        .unwrap_or_default();
    let all_utc = rows.iter().all(|row| row.3.is_some());
    let spans: Vec<_> = rows
        .into_iter()
        .map(
            |(activity_id, sport, local, utc, elapsed)| crate::persistence::records::OutingSpan {
                activity_id,
                family: crate::sport::sport_family(&sport).to_string(),
                start: if all_utc { utc.unwrap_or(local) } else { local },
                elapsed,
            },
        )
        .collect();
    crate::persistence::records::Outings::from_spans(&spans)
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
/// those can overlap without being one. A phone lift never pairs with a row
/// that already holds another phone lift. More than one candidate links
/// nothing, as with the start.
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
            // A row already holding a phone lift is that lift's own, so a second
            // phone lift is another workout, as two lifts in one watch file are.
            (if from_phone { !*phone } else { *phone }) && lifts(sport, *tracked)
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
             (activity_id, device_serial, created_unix, start_local, start_utc, sport, elapsed_secs,
              multisport)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
         ON CONFLICT(activity_id) DO UPDATE SET
             device_serial = excluded.device_serial, created_unix = excluded.created_unix,
             start_utc = COALESCE(excluded.start_utc, start_utc),
             elapsed_secs = COALESCE(excluded.elapsed_secs, elapsed_secs),
             multisport = excluded.multisport",
    )?
    .execute(params![
        key,
        identity.device_serial.map(|n| n as i64),
        identity.created_unix,
        identity.start_local,
        identity.start_utc,
        identity.sport,
        identity.elapsed_secs,
        identity.multisport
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

/// The row stored from a watch's file that names the session `session_id`
/// and ran while the session did, the rule that joins a file to the session.
/// A file that named it but ran apart from it is another ride.
pub fn row_naming_session(conn: &Connection, session_id: &str) -> SqlResult<Option<String>> {
    conn.query_row(
        "SELECT i.activity_id FROM ride_identity i
         JOIN strength_sessions s ON s.id = i.watch_session_id
         WHERE i.watch_session_id = ?1
           AND COALESCE(s.started_at, s.created_at)
               <= COALESCE(i.start_utc, i.start_local) + COALESCE(i.elapsed_secs, 0)
           AND COALESCE(s.ended_at, s.started_at, s.created_at)
               >= COALESCE(i.start_utc, i.start_local)
           AND (EXISTS (SELECT 1 FROM activity_bodies b WHERE b.activity_id = i.activity_id)
                OR EXISTS (SELECT 1 FROM activities a WHERE a.id = i.activity_id))
         ORDER BY i.activity_id LIMIT 1",
        params![session_id],
        |row| row.get(0),
    )
    .optional()
}

#[cfg(test)]
#[path = "tests/ride_identity.rs"]
mod tests;
