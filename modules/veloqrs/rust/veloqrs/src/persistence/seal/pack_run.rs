//! The pack run: seal the library's rides into one object per calendar month,
//! and a manifest listing them, into a staging directory.
//!
//! A ride belongs to the month its start falls in on the athlete's wall clock,
//! as `activity_bodies.date` holds it. What a ride puts in its pack is
//! [`packed_entries`] and nothing here chooses it. A month is sealed again only
//! when the bytes it would hold, or the key they are sealed under, are not
//! what `pack_state` records for it, so a run on an unchanged library writes
//! the manifest and nothing else. The manifest is written last, and the state
//! is saved only once it is: a run that stops or fails leaves the state as it
//! found it and removes what it had staged.
//!
//! The run stages objects and does not carry them. A month left out of a run's
//! staged list is one the destination already holds from an earlier run.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use rusqlite::{Connection, params};

use super::layout::KEY_ID_LEN;
use super::pack::{
    EntryKind, ManifestPack, Month, PACK_FORMAT_VERSION, PackRide, RideEntry, manifest_name,
    pack_name, write_manifest, write_pack,
};
use super::ride_bytes::packed_entries;
use super::{Randomness, Sealing};
use crate::persistence::export::held_read;
use crate::persistence::library_export::ride_source;
use crate::persistence::record_backup::RECORD_TEMP_PREFIX;
use crate::persistence::suspension;
use crate::remote::digest::Sha256Stream;

/// One object a run left in the staging directory, by the name it is carried
/// under.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[uniffi(name = "FfiStagedObject")]
#[serde(rename_all = "camelCase")]
pub struct StagedObject {
    pub name: String,
    /// Its length in bytes.
    pub bytes: f64,
}

/// What a run staged: the objects to carry, and the ones an earlier run
/// carried that the manifest no longer lists.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[uniffi(name = "FfiPackRun")]
#[serde(rename_all = "camelCase")]
pub struct PackRun {
    /// The objects written this run, the months that changed in month order
    /// and the manifest last.
    pub staged: Vec<StagedObject>,
    /// Objects an earlier run listed that this manifest no longer lists: a
    /// month that emptied, or a month sealed again under another key.
    pub removed: Vec<String>,
    /// Months the manifest lists.
    pub months: u32,
    /// Rides the manifest lists.
    pub rides: u32,
    /// The staged objects' total length in bytes.
    pub bytes: f64,
}

fn sql(e: rusqlite::Error) -> String {
    e.to_string()
}

fn pack_error(e: impl std::fmt::Display) -> String {
    e.to_string()
}

/// The month a start, in seconds on the athlete's wall clock, falls in.
///
/// # Errors
///
/// Fails on a start no calendar month of four digits holds.
pub fn month_of(date: i64) -> Result<Month, String> {
    use chrono::Datelike;
    let when = chrono::DateTime::from_timestamp(date, 0)
        .ok_or_else(|| format!("{date} is not a start time"))?;
    format!("{:04}-{:02}", when.year(), when.month())
        .parse()
        .map_err(|e: String| e)
}

fn start_text(date: i64) -> String {
    chrono::DateTime::from_timestamp(date, 0)
        .map(|when| when.format("%Y-%m-%dT%H:%M:%S").to_string())
        .unwrap_or_default()
}

struct Listed {
    key: String,
    date: i64,
    source: String,
}

/// Every ride the library holds a body for, by month, each month's rides in
/// start order, from `since` (Unix seconds) on when it is given. A body is held
/// for every ride, with a track or without.
fn list_months(
    conn: &Connection,
    since: Option<f64>,
    until: Option<f64>,
) -> Result<BTreeMap<Month, Vec<Listed>>, String> {
    let mut statement = conn
        .prepare(
            "SELECT b.activity_id, b.date, b.intervals_id IS NOT NULL, o.source
             FROM activity_bodies b
             LEFT JOIN ride_originals o ON o.activity_id = b.activity_id
             WHERE (?1 IS NULL OR b.date >= ?1) AND (?2 IS NULL OR b.date <= ?2)
             ORDER BY b.date, b.activity_id",
        )
        .map_err(sql)?;
    let rows = statement
        .query_map([since, until], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, i64>(1)?,
                row.get::<_, bool>(2)?,
                row.get::<_, Option<String>>(3)?,
            ))
        })
        .map_err(sql)?;
    let mut months: BTreeMap<Month, Vec<Listed>> = BTreeMap::new();
    for row in rows {
        let (key, date, has_intervals_id, kept_from) = row.map_err(sql)?;
        months.entry(month_of(date)?).or_default().push(Listed {
            key,
            date,
            source: ride_source(kept_from, has_intervals_id),
        });
    }
    Ok(months)
}

/// What the last run sealed for one month.
struct Sealed {
    key_id: Vec<u8>,
    digest: Vec<u8>,
    ride_keys: Vec<String>,
    object_bytes: u64,
}

fn read_state(conn: &Connection) -> Result<BTreeMap<Month, Sealed>, String> {
    let mut statement = conn
        .prepare("SELECT month, key_id, digest, ride_keys, object_bytes FROM pack_state")
        .map_err(sql)?;
    let rows = statement
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, Vec<u8>>(1)?,
                row.get::<_, Vec<u8>>(2)?,
                row.get::<_, String>(3)?,
                row.get::<_, i64>(4)?,
            ))
        })
        .map_err(sql)?;
    let mut state = BTreeMap::new();
    for row in rows {
        let (month, key_id, digest, ride_keys, object_bytes) = row.map_err(sql)?;
        // A row this build cannot read is a month with no row: sealed again.
        let (Ok(month), Ok(ride_keys), Ok(object_bytes)) = (
            month.parse::<Month>(),
            serde_json::from_str::<Vec<String>>(&ride_keys),
            u64::try_from(object_bytes),
        ) else {
            continue;
        };
        state.insert(
            month,
            Sealed {
                key_id,
                digest,
                ride_keys,
                object_bytes,
            },
        );
    }
    Ok(state)
}

/// A month's rides with their bytes, and the digest of everything that goes
/// into the pack.
struct Gathered {
    rides: Vec<PackRide>,
    digest: [u8; 32],
}

fn gather(conn: &Connection, listed: &[Listed]) -> Result<Gathered, String> {
    let mut digest = Sha256Stream::new();
    digest.update(&PACK_FORMAT_VERSION.to_le_bytes());
    let mut rides = Vec::with_capacity(listed.len());
    for ride in listed {
        let entries = packed_entries(conn, &ride.key).map_err(pack_error)?;
        if entries.is_empty() {
            continue;
        }
        let start = start_text(ride.date);
        for text in [&ride.key, &ride.source, &start] {
            digest.update(&(text.len() as u64).to_le_bytes());
            digest.update(text.as_bytes());
        }
        for (kind, bytes) in &entries {
            digest.update(kind.file_name().as_bytes());
            digest.update(&(bytes.len() as u64).to_le_bytes());
            digest.update(bytes);
        }
        rides.push(PackRide {
            key: ride.key.clone(),
            source: ride.source.clone(),
            start,
            entries: entries
                .into_iter()
                .map(|(kind, bytes)| RideEntry { kind, bytes })
                .collect(),
        });
    }
    Ok(Gathered {
        rides,
        digest: digest.finish(),
    })
}

/// Write `bytes` to `name` in `dir` whole or not at all.
fn stage(dir: &Path, name: &str, bytes: &[u8]) -> Result<PathBuf, String> {
    use std::io::Write;
    let mut file = tempfile::Builder::new()
        .prefix(RECORD_TEMP_PREFIX)
        .tempfile_in(dir)
        .map_err(pack_error)?;
    file.write_all(bytes).map_err(pack_error)?;
    file.as_file().sync_all().map_err(pack_error)?;
    let path = dir.join(name);
    file.persist(&path).map_err(pack_error)?;
    Ok(path)
}

struct Month1 {
    month: Month,
    keys: Vec<String>,
    object_bytes: u64,
    digest: [u8; 32],
    /// Sealed this run, so the destination does not hold this object yet.
    restaged: bool,
}

/// The manifest's listing of the months sealed, in month order.
fn manifest_listing(sealed: &[Month1], sealing: &Sealing) -> Vec<ManifestPack> {
    sealed
        .iter()
        .map(|month| {
            ManifestPack::new(
                &sealing.key_id,
                month.month,
                month.keys.clone(),
                month.object_bytes,
            )
        })
        .collect()
}

fn pack_months(
    conn: &Connection,
    staging: &Path,
    sealing: &Sealing,
    rng: &mut dyn Randomness,
    stop: &dyn Fn() -> Option<String>,
    written: &mut Vec<PathBuf>,
) -> Result<PackRun, String> {
    let listed = held_read(|| list_months(conn, None, None))?;
    let previous = held_read(|| read_state(conn))?;
    let mut staged = Vec::new();
    let mut sealed: Vec<Month1> = Vec::with_capacity(listed.len());

    for (month, rides) in &listed {
        if let Some(why) = stop() {
            return Err(why);
        }
        let gathered = held_read(|| gather(conn, rides))?;
        if gathered.rides.is_empty() {
            continue;
        }
        let unchanged = previous
            .get(month)
            .filter(|row| row.key_id == sealing.key_id && row.digest == gathered.digest);
        if let Some(row) = unchanged {
            sealed.push(Month1 {
                month: *month,
                keys: row.ride_keys.clone(),
                object_bytes: row.object_bytes,
                digest: gathered.digest,
                restaged: false,
            });
            continue;
        }
        let object = write_pack(*month, &gathered.rides, sealing, rng).map_err(pack_error)?;
        let name = pack_name(&sealing.key_id, *month);
        written.push(stage(staging, &name, &object)?);
        staged.push(StagedObject {
            name,
            bytes: object.len() as f64,
        });
        sealed.push(Month1 {
            month: *month,
            keys: gathered.rides.iter().map(|ride| ride.key.clone()).collect(),
            object_bytes: object.len() as u64,
            digest: gathered.digest,
            restaged: true,
        });
    }

    if let Some(why) = stop() {
        return Err(why);
    }
    let listing = manifest_listing(&sealed, sealing);
    let manifest = write_manifest(&listing, sealing, rng).map_err(pack_error)?;
    let name = manifest_name(&sealing.key_id);
    written.push(stage(staging, &name, &manifest)?);
    staged.push(StagedObject {
        name,
        bytes: manifest.len() as f64,
    });

    let removed: Vec<String> = previous
        .iter()
        .filter_map(|(month, row)| {
            let key_id: [u8; KEY_ID_LEN] = row.key_id.as_slice().try_into().ok()?;
            let name = pack_name(&key_id, *month);
            let kept = sealed.iter().any(|now| now.month == *month) && key_id == sealing.key_id;
            (!kept).then_some(name)
        })
        .collect();

    save_state(conn, sealing, &sealed)?;

    let rides = sealed.iter().map(|month| month.keys.len()).sum::<usize>();
    Ok(PackRun {
        bytes: staged.iter().map(|object| object.bytes).sum(),
        staged,
        removed,
        months: u32::try_from(sealed.len()).unwrap_or(u32::MAX),
        rides: u32::try_from(rides).unwrap_or(u32::MAX),
    })
}

fn save_state(conn: &Connection, sealing: &Sealing, sealed: &[Month1]) -> Result<(), String> {
    let _write = suspension::begin_write()
        .ok_or_else(|| "The backup was refused while the engine is suspended".to_string())?;
    let transaction = conn.unchecked_transaction().map_err(sql)?;
    // A month this run left alone keeps its carried mark; one it sealed again
    // is not carried until the destination takes the new object.
    let carried: std::collections::BTreeSet<String> = {
        let mut statement = transaction
            .prepare("SELECT month FROM pack_state WHERE carried = 1")
            .map_err(sql)?;
        statement
            .query_map([], |row| row.get(0))
            .map_err(sql)?
            .collect::<Result<_, _>>()
            .map_err(sql)?
    };
    transaction
        .execute("DELETE FROM pack_state", [])
        .map_err(sql)?;
    for month in sealed {
        let kept = !month.restaged && carried.contains(&month.month.to_string());
        transaction
            .execute(
                "INSERT INTO pack_state (month, key_id, digest, ride_keys, rides, object_bytes, carried)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                params![
                    month.month.to_string(),
                    sealing.key_id.as_slice(),
                    month.digest.as_slice(),
                    serde_json::to_string(&month.keys).map_err(pack_error)?,
                    month.keys.len() as i64,
                    month.object_bytes as i64,
                    kept,
                ],
            )
            .map_err(sql)?;
    }
    transaction.commit().map_err(sql)
}

/// Seal the library's rides into `staging`, one pack per month that changed
/// since the last run and the manifest last.
///
/// `stop` is asked before each month and before the manifest, and answers why
/// the run must end, or `None` to go on. A run that ends early or fails stages
/// nothing and leaves the saved state as it was.
///
/// # Errors
///
/// Fails when the library cannot be read, a pack cannot be sealed or written,
/// or `stop` gives a reason.
pub fn run_pack_backup(
    conn: &Connection,
    staging: &Path,
    sealing: &Sealing,
    rng: &mut dyn Randomness,
    stop: &dyn Fn() -> Option<String>,
) -> Result<PackRun, String> {
    let mut written = Vec::new();
    let outcome = pack_months(conn, staging, sealing, rng, stop, &mut written);
    if outcome.is_err() {
        for path in written {
            let _ = std::fs::remove_file(path);
        }
    }
    outcome
}

/// Takes each sealed object by name as it is written.
pub(crate) type EmitObject<'a> = dyn FnMut(&str, &[u8]) -> Result<(), String> + 'a;

/// What an export of sealed objects carried.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct SealedObjects {
    pub months: u32,
    pub rides: u32,
    /// Rides whose kept original is in a pack.
    pub originals: u32,
}

/// The start times, in Unix seconds, a pass keeps rides between; an unset end keeps all of it.
#[derive(Debug, Clone, Copy, Default)]
pub(crate) struct RideWindow {
    pub since: Option<f64>,
    pub until: Option<f64>,
}

/// Seal the rides inside `window` into one pack per month and a manifest,
/// handing each object to `emit` as it is written, the manifest last.
///
/// This is the writer of [`run_pack_backup`] without its state: every month in
/// range is sealed whether or not a run sealed it before, and nothing is read
/// from or saved to `pack_state`, so an export neither depends on nor disturbs
/// what a carrier was given. `visit` is called once per ride gathered.
///
/// # Errors
///
/// Fails when the library cannot be read, a pack cannot be sealed, `emit`
/// fails, or `stop` gives a reason.
pub(crate) fn seal_objects(
    conn: &Connection,
    sealing: &Sealing,
    rng: &mut dyn Randomness,
    window: RideWindow,
    stop: &dyn Fn() -> Option<String>,
    visit: &dyn Fn(),
    emit: &mut EmitObject<'_>,
) -> Result<SealedObjects, String> {
    let listed = held_read(|| list_months(conn, window.since, window.until))?;
    let mut sealed: Vec<Month1> = Vec::with_capacity(listed.len());
    let mut originals = 0u32;

    for (month, rides) in &listed {
        if let Some(why) = stop() {
            return Err(why);
        }
        let gathered = held_read(|| gather(conn, rides))?;
        if gathered.rides.is_empty() {
            continue;
        }
        let object = write_pack(*month, &gathered.rides, sealing, rng).map_err(pack_error)?;
        emit(&pack_name(&sealing.key_id, *month), &object)?;
        for ride in &gathered.rides {
            if ride
                .entries
                .iter()
                .any(|entry| entry.kind == EntryKind::OriginalFit)
            {
                originals += 1;
            }
            visit();
        }
        sealed.push(Month1 {
            month: *month,
            keys: gathered.rides.iter().map(|ride| ride.key.clone()).collect(),
            object_bytes: object.len() as u64,
            digest: gathered.digest,
            restaged: true,
        });
    }

    if let Some(why) = stop() {
        return Err(why);
    }
    let listing = manifest_listing(&sealed, sealing);
    let manifest = write_manifest(&listing, sealing, rng).map_err(pack_error)?;
    emit(&manifest_name(&sealing.key_id), &manifest)?;
    let rides = sealed.iter().map(|month| month.keys.len()).sum::<usize>();
    Ok(SealedObjects {
        months: u32::try_from(sealed.len()).unwrap_or(u32::MAX),
        rides: u32::try_from(rides).unwrap_or(u32::MAX),
        originals,
    })
}

/// A connection of its own to the library at `db_path`, for a run that reads
/// or writes the whole of it, a pack run and a pack restore alike. The engine's connection stays free,
/// and the other writers are waited out the way the engine waits for them.
pub(crate) fn open_run_connection(db_path: &str) -> Result<Connection, String> {
    let conn = Connection::open_with_flags(
        db_path,
        rusqlite::OpenFlags::SQLITE_OPEN_READ_WRITE
            | rusqlite::OpenFlags::SQLITE_OPEN_NO_MUTEX
            | rusqlite::OpenFlags::SQLITE_OPEN_URI,
    )
    .map_err(|e| format!("Failed to open the library for the pack run: {e}"))?;
    conn.busy_timeout(std::time::Duration::from_secs(5))
        .map_err(sql)?;
    crate::persistence::apply_write_pragmas(&conn).map_err(sql)?;
    Ok(conn)
}

/// [`run_pack_backup`] on a connection it opens to the library at `db_path`,
/// sealing with the operating system's randomness.
///
/// # Errors
///
/// As [`run_pack_backup`], and when the library cannot be opened.
pub fn run_pack_backup_at(
    db_path: &str,
    staging: &Path,
    sealing: &Sealing,
    stop: &dyn Fn() -> Option<String>,
) -> Result<PackRun, String> {
    let conn = open_run_connection(db_path)?;
    run_pack_backup(&conn, staging, sealing, &mut super::OsRandom, stop)
}

#[cfg(test)]
#[path = "pack_run_tests.rs"]
mod tests;
