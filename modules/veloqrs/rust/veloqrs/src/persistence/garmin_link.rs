//! A Garmin row and the intervals.icu activity that holds the same ride are
//! one row.
//!
//! intervals.icu imports the athlete's Garmin rides and keeps the Garmin id as
//! the activity's `external_id`, bare, or as `garmin:<id>` when an upload of
//! ours wrote it. This module is the one place that decides which stored
//! intervals.icu activity a `src-garmin-` row belongs to, from either side:
//! when the original is stored and the sync already holds the copy, and when
//! the sync brings a copy for an original already stored.
//!
//! The Garmin id decides first. An intervals.icu activity that names the
//! original's Garmin id is the ride, and one that names another Garmin id is
//! never the ride, however close its start, sport and length are.
//!
//! Some activities name no id at all: intervals.icu wrote an import's file
//! name where the id would be, or holds the ride from another device. When no
//! candidate names the original's id, an activity naming none is the ride when
//! [`existing_ride_for`] finds the original from its start and sport, the rule
//! files and recordings link by. More than one candidate, by either rule,
//! links nothing and records the row in `garmin_link_unresolved`.
//!
//! A linked row keeps its Garmin track and streams and takes the intervals.icu
//! id, so the upload never offers it. Where intervals.icu serves its copy the
//! row takes that body and its numbers. A stub has nothing to give, so the row
//! keeps the body it was made with.

use std::collections::HashSet;

use rusqlite::{Connection, OptionalExtension, Result as SqlResult, params};

use super::origin::garmin_id_named;
use super::ride_door::{self, Arrival, Placed};
use super::ride_identity::{Existing, RideIdentity, existing_ride_for};
use super::ride_sources::garmin_id_of;
use super::ride_uploads;
use super::{PersistentEngine, SourceKind};
use crate::net::garmin::wire::ListedActivity;
use crate::net::garmin_auto_swap::garmin_writes_chosen;
use crate::net::intervals::wire::ActivityRecord;

/// How far from the original's start a stored copy is searched for by Garmin
/// id. The id alone decides, so this only bounds the read to the days around
/// the ride.
const ID_SEARCH_SECS: i64 = 24 * 60 * 60;

/// An intervals.icu activity a Garmin original could be.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Candidate {
    /// intervals.icu's id for it.
    pub upstream_id: String,
    /// The key it is stored under, `None` while it is only in a page being
    /// stored.
    pub key: Option<String>,
    /// The Garmin id its `external_id` names, if it names one.
    pub names: Option<i64>,
    /// The stored rows that hold the same ride by start and sport, read only
    /// for an activity that names no Garmin id.
    pub holds: Vec<String>,
}

impl Candidate {
    pub fn of(upstream_id: &str, key: Option<&str>, record: &ActivityRecord) -> Self {
        Self {
            upstream_id: upstream_id.to_string(),
            key: key.map(str::to_string),
            names: garmin_id_named(record.source.as_deref(), record.external_id.as_deref()),
            holds: Vec::new(),
        }
    }

    /// The candidate, with the stored rows its start and sport match when it
    /// names no Garmin id.
    fn with_holds(mut self, conn: &Connection, date: i64, raw: &str) -> SqlResult<Self> {
        if self.names.is_none()
            && let Some(sport) = sport_of(raw)
        {
            let identity = RideIdentity {
                device_serial: None,
                created_unix: None,
                start_local: date,
                start_utc: start_utc_of(raw),
                sport,
                elapsed_secs: elapsed_of(raw),
            };
            self.holds = match existing_ride_for(conn, &identity)? {
                Existing::Nothing => Vec::new(),
                Existing::One(key) => vec![key],
                Existing::Ambiguous(keys) => keys,
            };
        }
        Ok(self)
    }
}

/// What a Garmin original matched.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Matched {
    Nothing,
    /// The intervals.icu id of the one activity.
    One(String),
    /// The intervals.icu ids of every candidate, when there were several.
    Ambiguous(Vec<String>),
}

/// The activity among `pool` that holds the Garmin ride `garmin_id`: the ones
/// that name that id, each once.
pub fn resolve(garmin_id: i64, pool: &[Candidate]) -> Matched {
    let mut seen = HashSet::new();
    let named: Vec<&str> = pool
        .iter()
        .filter(|c| c.names == Some(garmin_id))
        .map(|c| c.upstream_id.as_str())
        .filter(|id| seen.insert(*id))
        .collect();
    match named.as_slice() {
        [] => Matched::Nothing,
        [one] => Matched::One(one.to_string()),
        many => Matched::Ambiguous(many.iter().map(|id| id.to_string()).collect()),
    }
}

/// The activity among `pool` that holds the original `key` by ride: the
/// activities naming no Garmin id whose start and sport match it, each once.
/// Used only when no candidate names the original's id.
pub fn resolve_by_ride(key: &str, pool: &[Candidate]) -> Matched {
    let mut seen = HashSet::new();
    let held: Vec<&str> = pool
        .iter()
        .filter(|c| c.holds.iter().any(|k| k == key))
        .map(|c| c.upstream_id.as_str())
        .filter(|id| seen.insert(*id))
        .collect();
    match held.as_slice() {
        [] => Matched::Nothing,
        [one] => Matched::One(one.to_string()),
        many => Matched::Ambiguous(many.iter().map(|id| id.to_string()).collect()),
    }
}

/// [`resolve`] by Garmin id, and by ride when no candidate names it.
fn resolve_original(garmin_id: i64, key: &str, pool: &[Candidate]) -> Matched {
    match resolve(garmin_id, pool) {
        Matched::Nothing => resolve_by_ride(key, pool),
        named => named,
    }
}

/// The sport intervals.icu names a ride by, from the type key Garmin's list
/// gives it. A key no arm names reads as `Other`, which matches any sport.
fn sport_of_listed(type_key: &str) -> &'static str {
    match type_key {
        "cycling" | "road_biking" | "gravel_cycling" | "indoor_cycling" | "mountain_biking"
        | "e_bike_fitness" | "e_bike_mountain" | "cyclocross" | "track_cycling" => "Ride",
        "running" | "treadmill_running" | "track_running" | "trail_running" => "Run",
        "lap_swimming" | "open_water_swimming" => "Swim",
        "walking" => "Walk",
        "hiking" => "Hike",
        _ => "Other",
    }
}

/// Whether intervals.icu serves, in full, the Garmin import that is the ride
/// the list entry describes, found by start and sport as a Garmin original is
/// linked to its copy. An import held back as a stub does not count, since the
/// original is what fills it. This is how a ride whose import names a file
/// instead of its Garmin id is recognised before it is downloaded.
pub fn served_import_of_listed(conn: &Connection, listed: &ListedActivity) -> SqlResult<bool> {
    let parse = |text: Option<&str>| {
        chrono::NaiveDateTime::parse_from_str(text?, "%Y-%m-%d %H:%M:%S")
            .ok()
            .map(|t| t.and_utc().timestamp())
    };
    let start_utc = parse(listed.start_time_gmt.as_deref());
    let Some(start_local) = parse(listed.start_time_local.as_deref()) else {
        return Ok(false);
    };
    let identity = RideIdentity {
        device_serial: None,
        created_unix: None,
        start_local,
        start_utc,
        sport: listed
            .activity_type
            .as_ref()
            .map_or("Other", |t| sport_of_listed(&t.type_key))
            .to_string(),
        elapsed_secs: listed.elapsed_duration.map(|s| s.round() as i64),
    };
    let Existing::One(key) = existing_ride_for(conn, &identity)? else {
        return Ok(false);
    };
    let raw: Option<String> = conn
        .query_row(
            "SELECT raw FROM activity_bodies b WHERE activity_id = ?1
               AND NOT EXISTS (SELECT 1 FROM activity_held_back h WHERE h.activity_id = b.activity_id)",
            params![key],
            |row| row.get(0),
        )
        .optional()?;
    Ok(raw
        .and_then(|raw| record_of(&raw))
        .is_some_and(|r| r.source.as_deref() == Some("GARMIN_CONNECT")))
}

/// A stored Garmin original that no intervals.icu activity is linked to.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UnlinkedOriginal {
    pub key: String,
    pub garmin_id: i64,
    /// The start on the athlete's wall clock, as the body's `date` column
    /// stores it.
    pub start: i64,
}

fn record_of(raw: &str) -> Option<ActivityRecord> {
    serde_json::from_str(raw).ok()
}

/// The stored rides a live Garmin holder names and no intervals.icu holder
/// does, whatever key their row carries, whether the row has a track or not.
fn unlinked_keys(conn: &Connection) -> SqlResult<Vec<String>> {
    conn.prepare_cached(
        "SELECT b.activity_id FROM activity_bodies b
         WHERE EXISTS (SELECT 1 FROM ride_sources g
                       WHERE g.activity_id = b.activity_id AND g.kind = 'garmin'
                         AND g.gone_at IS NULL)
           AND NOT EXISTS (SELECT 1 FROM ride_sources s
                           WHERE s.activity_id = b.activity_id AND s.kind = 'intervals')
         ORDER BY b.activity_id",
    )?
    .query_map([], |row| row.get::<_, String>(0))?
    .collect()
}

/// The Garmin originals with no intervals.icu activity linked to them.
pub fn unlinked_originals(conn: &Connection) -> SqlResult<Vec<UnlinkedOriginal>> {
    let mut out = Vec::new();
    for key in unlinked_keys(conn)? {
        let Some(garmin_id) = garmin_id_of(conn, &key) else {
            continue;
        };
        if let Some(start) = start_of_stored(conn, &key)? {
            out.push(UnlinkedOriginal {
                key,
                garmin_id,
                start,
            });
        }
    }
    Ok(out)
}

fn start_of_stored(conn: &Connection, key: &str) -> SqlResult<Option<i64>> {
    let row: Option<(i64, String)> = conn
        .query_row(
            "SELECT date, raw FROM activity_bodies WHERE activity_id = ?1",
            params![key],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()?;
    Ok(row.and_then(|(date, raw)| record_of(&raw).map(|_| date)))
}

/// The stored rides that hold an intervals.icu id and start within a day of the
/// original at `start`, each with the Garmin id it names. Only those naming the
/// original's id, or Garmin imports naming none that match its ride, can be its
/// ride, and [`resolve_original`] picks them out.
///
/// A ride no intervals.icu holder names is never one, since its ride is an
/// upload or a file of ours and not intervals.icu's import of a Garmin ride.
fn stored_pool(conn: &Connection, start: i64) -> SqlResult<Vec<Candidate>> {
    let mut stmt = conn.prepare_cached(
        "SELECT activity_id, raw, date FROM activity_bodies b
         WHERE date BETWEEN ?1 AND ?2
           AND EXISTS (SELECT 1 FROM ride_sources s
                       WHERE s.activity_id = b.activity_id AND s.kind = 'intervals')",
    )?;
    let rows = stmt
        .query_map(
            params![start - ID_SEARCH_SECS, start + ID_SEARCH_SECS],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, i64>(2)?,
                ))
            },
        )?
        .collect::<SqlResult<Vec<_>>>()?;
    let mut pool = Vec::new();
    for (key, raw, date) in rows {
        let Some(record) = record_of(&raw) else {
            continue;
        };
        pool.push(Candidate::of(&key, Some(&key), &record).with_holds(conn, date, &raw)?);
    }
    Ok(pool)
}

/// The intervals.icu ids of the stored activities that start within a day of
/// `start` and name the Garmin id `garmin_id`: what a Garmin original arriving
/// at `start` declares it is held by.
pub fn copies_naming(conn: &Connection, garmin_id: i64, start: i64) -> SqlResult<Vec<String>> {
    Ok(match resolve(garmin_id, &stored_pool(conn, start)?) {
        Matched::Nothing => Vec::new(),
        Matched::One(id) => vec![id],
        Matched::Ambiguous(ids) => ids,
    })
}

/// What the stored intervals.icu activities say about the original `key`.
pub fn server_copy_of(
    conn: &Connection,
    key: &str,
) -> SqlResult<Option<(Matched, Vec<Candidate>)>> {
    let Some(garmin_id) = garmin_id_of(conn, key) else {
        return Ok(None);
    };
    let Some(start) = start_of_stored(conn, key)? else {
        return Ok(None);
    };
    let pool = stored_pool(conn, start)?;
    Ok(Some((resolve_original(garmin_id, key, &pool), pool)))
}

/// Record that the original matched `candidates` activities and was linked to
/// none of them.
pub fn mark_unresolved(conn: &Connection, key: &str, candidates: usize) -> SqlResult<()> {
    conn.prepare_cached(
        "INSERT OR REPLACE INTO garmin_link_unresolved (activity_id, candidates) VALUES (?1, ?2)",
    )?
    .execute(params![key, candidates as i64])
    .map(|_| ())
}

pub fn clear_unresolved(conn: &Connection, key: &str) -> SqlResult<()> {
    conn.prepare_cached("DELETE FROM garmin_link_unresolved WHERE activity_id = ?1")?
        .execute(params![key])
        .map(|_| ())
}

/// How many candidates the original matched when it was last left unlinked for
/// being ambiguous, `None` when it is not marked.
pub fn unresolved_candidates(conn: &Connection, key: &str) -> SqlResult<Option<usize>> {
    conn.prepare_cached("SELECT candidates FROM garmin_link_unresolved WHERE activity_id = ?1")?
        .query_row(params![key], |row| row.get::<_, i64>(0))
        .optional()
        .map(|n| n.map(|n| n as usize))
}

/// The Garmin originals no intervals.icu activity holds: unlinked and not
/// ambiguous. This is the only list an upload of an original may draw from.
pub fn originals_to_offer(conn: &Connection) -> SqlResult<Vec<String>> {
    let mut out = Vec::new();
    for key in unlinked_keys(conn)? {
        if unresolved_candidates(conn, &key)?.is_none() {
            out.push(key);
        }
    }
    Ok(out)
}

/// A Garmin original owed to the upload, by the key of its ride.
#[derive(Debug, Clone)]
pub struct UploadOffer {
    pub key: String,
}

/// Give the stored original `key` the intervals.icu id `intervals_id`, as an
/// upload's answer does.
fn name_original(conn: &Connection, key: &str, intervals_id: &str) -> SqlResult<()> {
    if super::ride_sources::intervals_ref_of(conn, key).is_none() {
        super::ride_sources::link_intervals(
            conn,
            key,
            intervals_id,
            crate::clock::Clock::now().now_seconds,
        )?;
    }
    clear_unresolved(conn, key)
}

/// Whether `raw` is a stub that would be stored over the Garmin original
/// `key`, which has nothing to take from it.
pub fn stub_for_original(conn: &Connection, key: &str, raw: &str) -> bool {
    garmin_id_of(conn, key).is_some() && record_of(raw).is_some_and(|r| r.is_held_back())
}

/// One page of intervals.icu activities as the sync is about to store it.
pub struct IncomingActivity<'a> {
    pub upstream_id: &'a str,
    /// The start on the athlete's wall clock, as the body's `date` column
    /// stores it.
    pub date: i64,
    pub raw: &'a str,
}

/// What placing a page's unclaimed activities found.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct PagePlaced {
    /// Which stored key now claims which intervals.icu id, as
    /// `(upstream_id, key)`.
    pub linked: Vec<(String, String)>,
    /// The activities stored on their own because several rows held the same
    /// ride, so none was chosen.
    pub ambiguous: usize,
}

/// Place each activity of a page that no row claims yet through
/// [`ride_door::place`], and link it to the row that holds its ride.
///
/// The Garmin id an activity names is its declared reference, so it finds the
/// row that holds that original under its own key or as a source. Any row with
/// no intervals.icu id that holds the same ride by identity is claimed, unless
/// it holds another Garmin id than the activity names.
///
/// Runs inside the sync's write, before it resolves the page's keys, so a
/// linked page lands on the claimed row. A row that two activities of the page
/// both propose links neither, and a Garmin original among them is marked. A
/// Garmin original that a stored intervals.icu activity could already be
/// links none of the page and is marked with every candidate.
pub fn place_incoming(
    conn: &Connection,
    unclaimed: &[IncomingActivity<'_>],
) -> SqlResult<PagePlaced> {
    let mut placed = PagePlaced::default();
    let mut proposals: Vec<(&str, String)> = Vec::new();
    for entry in unclaimed {
        let record = record_of(entry.raw);
        let declared: Vec<(SourceKind, String)> = record
            .as_ref()
            .and_then(|r| garmin_id_named(r.source.as_deref(), r.external_id.as_deref()))
            .map(|id| vec![(SourceKind::Garmin, id.to_string())])
            .unwrap_or_default();
        let identity = sport_of(entry.raw).map(|sport| RideIdentity {
            device_serial: None,
            created_unix: None,
            start_local: entry.date,
            start_utc: start_utc_of(entry.raw),
            sport,
            elapsed_secs: elapsed_of(entry.raw),
        });
        let arrival = Arrival {
            kind: SourceKind::Intervals,
            upstream_ref: entry.upstream_id,
            declared: &declared,
            identity: identity.as_ref(),
        };
        match ride_door::place(conn, &arrival)? {
            Placed::Held(row) | Placed::Declared(row) | Placed::Same(row)
                if row != entry.upstream_id =>
            {
                proposals.push((entry.upstream_id, row));
            }
            Placed::New { rivals } if !rivals.is_empty() => {
                log::info!(
                    "intervals.icu activity {} matches {} stored rides and is stored on its own",
                    entry.upstream_id,
                    rivals.len()
                );
                placed.ambiguous += 1;
            }
            _ => {}
        }
    }
    for (upstream_id, row) in &proposals {
        let rivals = proposals.iter().filter(|(_, other)| other == row).count();
        if rivals > 1 {
            if garmin_id_of(conn, row).is_some() {
                mark_unresolved(conn, row, rivals)?;
            }
            continue;
        }
        let stored = stored_candidates_of(conn, row)?;
        if stored > 0 {
            mark_unresolved(conn, row, stored + 1)?;
            continue;
        }
        name_original(conn, row, upstream_id)?;
        placed.linked.push((upstream_id.to_string(), row.clone()));
    }
    Ok(placed)
}

/// How many stored intervals.icu activities the Garmin original `key` could
/// be, by its id or by its ride; none for a row that is not a Garmin original.
fn stored_candidates_of(conn: &Connection, key: &str) -> SqlResult<usize> {
    Ok(match server_copy_of(conn, key)? {
        Some((Matched::One(_), _)) => 1,
        Some((Matched::Ambiguous(ids), _)) => ids.len(),
        Some((Matched::Nothing, _)) | None => 0,
    })
}

fn sport_of(raw: &str) -> Option<String> {
    let value: serde_json::Value = serde_json::from_str(raw).ok()?;
    value.get("type")?.as_str().map(str::to_string)
}

/// The seconds in the body's `elapsed_time`.
fn elapsed_of(raw: &str) -> Option<i64> {
    let value: serde_json::Value = serde_json::from_str(raw).ok()?;
    value
        .get("elapsed_time")?
        .as_f64()
        .map(|s| s.round() as i64)
}

/// The UTC instant in the body's `start_date`, in Unix seconds.
fn start_utc_of(raw: &str) -> Option<i64> {
    let value: serde_json::Value = serde_json::from_str(raw).ok()?;
    let stamp = value.get("start_date")?.as_str()?;
    chrono::DateTime::parse_from_rfc3339(stamp)
        .ok()
        .map(|t| t.timestamp())
}

/// What linking one stored original did.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Linked {
    /// Not a Garmin original, or not stored.
    NotAnOriginal,
    /// It already carries an intervals.icu id.
    Already,
    /// No stored activity holds it. The sync may still bring one.
    Nothing,
    /// Several do, so none is linked and the row is marked.
    Ambiguous(usize),
    /// The copy is held by a section nothing else can carry, so both stay.
    Kept,
    /// It now carries this intervals.icu id, and the copy stored under its own
    /// key is gone.
    To(String),
}

/// Whether a Garmin original is kept for upload: the athlete switched the
/// upload on, and chose the Garmin update, since an upload writes to
/// intervals.icu. The one reader of both rows for the pull and the schedule.
pub(crate) fn keeps_originals_for_upload(conn: &Connection) -> SqlResult<bool> {
    use super::settings::{setting_from, settings_keys};
    let on = setting_from(conn, settings_keys::GARMIN_UPLOAD)?.as_deref() == Some("true");
    let chosen = garmin_writes_chosen(setting_from(conn, settings_keys::EXPERIMENTAL)?.as_deref());
    Ok(on && chosen)
}

impl PersistentEngine {
    /// The Garmin originals that join the upload schedule: those no
    /// intervals.icu activity holds, when the athlete has switched the upload
    /// on and chose the Garmin update, and a sync has completed, so a copy the
    /// first sync would have brought is never raced. Originals already queued
    /// are left out.
    pub fn garmin_uploads_owed(&self) -> SqlResult<Vec<UploadOffer>> {
        use super::settings::{setting_from, settings_keys};
        if !keeps_originals_for_upload(&self.db)?
            || setting_from(&self.db, settings_keys::SYNC_LAST_SUCCESS_AT)?.is_none()
        {
            return Ok(Vec::new());
        }
        let mut out = Vec::new();
        for key in originals_to_offer(&self.db)? {
            if ride_uploads::of_ride(&self.db, &key)?
                .iter()
                .any(|upload| upload.target == ride_uploads::INTERVALS)
            {
                continue;
            }
            out.push(UploadOffer { key });
        }
        Ok(out)
    }

    /// Link every stored Garmin original no activity holds to the one the
    /// rules above find for it, and answer how many were linked. Run once on
    /// a library whose pairs were stored before the ride rule covered them.
    /// An activity already posted to intervals.icu twice is left alone.
    pub fn link_unlinked_garmin_originals(&mut self) -> SqlResult<usize> {
        let mut linked = 0;
        for original in unlinked_originals(&self.db)? {
            if matches!(self.link_garmin_original(&original.key)?, Linked::To(_)) {
                linked += 1;
            }
        }
        Ok(linked)
    }

    /// Run [`Self::link_unlinked_garmin_originals`] once per library, stamped
    /// so a failed pass is tried again on the next open.
    pub(super) fn link_garmin_pairs_once(&mut self) {
        const MARKER: &str = "garmin_pair_link_done";
        if matches!(super::schema_info::get(&self.db, MARKER), Ok(Some(_))) {
            return;
        }
        let stamped = self.link_unlinked_garmin_originals().and_then(|linked| {
            if linked > 0 {
                log::info!("veloqrs: [garmin] linked {linked} stored pairs");
            }
            super::schema_info::set(&self.db, MARKER, "1")
        });
        if let Err(e) = stamped {
            log::warn!("veloqrs: [garmin] pair link pass failed: {e}");
        }
    }

    /// Link the stored Garmin original `key` to the intervals.icu activity the
    /// sync already stored for it, if there is exactly one.
    pub fn link_garmin_original(&mut self, key: &str) -> SqlResult<Linked> {
        if garmin_id_of(&self.db, key).is_none() {
            return Ok(Linked::NotAnOriginal);
        }
        if self.intervals_id(key).is_some() {
            return Ok(Linked::Already);
        }
        let Some((matched, pool)) = server_copy_of(&self.db, key)? else {
            return Ok(Linked::NotAnOriginal);
        };
        match matched {
            Matched::Nothing => {
                clear_unresolved(&self.db, key)?;
                Ok(Linked::Nothing)
            }
            Matched::Ambiguous(ids) => {
                mark_unresolved(&self.db, key, ids.len())?;
                Ok(Linked::Ambiguous(ids.len()))
            }
            Matched::One(upstream_id) => {
                let copy = pool
                    .iter()
                    .find(|c| c.upstream_id == upstream_id)
                    .and_then(|c| c.key.clone())
                    .unwrap_or_else(|| upstream_id.clone());
                let (date, raw): (i64, String) = self.db.query_row(
                    "SELECT date, raw FROM activity_bodies WHERE activity_id = ?1",
                    params![copy],
                    |row| Ok((row.get(0)?, row.get(1)?)),
                )?;
                let served = record_of(&raw).is_some_and(|r| !r.is_held_back());
                let absorbed = self.absorb_server_copy(
                    key,
                    &copy,
                    &upstream_id,
                    served.then_some((date, raw.as_str())),
                )?;
                if absorbed {
                    clear_unresolved(&self.db, key)?;
                    Ok(Linked::To(upstream_id))
                } else {
                    Ok(Linked::Kept)
                }
            }
        }
    }
}

#[cfg(test)]
#[path = "tests/garmin_link.rs"]
mod tests;
