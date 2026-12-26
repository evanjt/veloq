//! The pack run: seal the library's rides into one object per calendar month,
//! and a manifest listing them, into a staging directory.
//!
//! A ride belongs to the month its start falls in on the athlete's wall clock,
//! as `activity_bodies.date` holds it. What a ride puts in its pack is
//! [`packed_entries`] and nothing here chooses it. A month is sealed again only
//! when the bytes it would hold, or the key they are sealed under, are not
//! what `pack_state` records for it, so a run on an unchanged library writes
//! the manifest and nothing else. The activity object (`activity`), the
//! recorded strength sessions a record names, is sealed beside the months the
//! same way and listed in the manifest. The manifest is written last, and the
//! state is saved only once it is: a run that stops or fails leaves the state
//! as it found it and removes what it had staged.
//!
//! The run stages objects and does not carry them. An object counts as held
//! only once every destination the carry reached took it, or while a carrier
//! is owed it: a month, or the activity or wellness object, that no carrier
//! owes and some reached destination lacks is staged again, so an app ended
//! between staging and carrying loses nothing. A month left out of a run's
//! staged list is one every destination holds or a carrier is owed.
//!
//! A run never replaces a carrier's set with one that leaves out a ride the
//! library cannot account for: a library that has not sealed under the key
//! before and lacks a ride the carriers' manifest lists stages nothing, so the
//! carriers' packs stay the copy a restore brings that ride back from.

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};

use rusqlite::{Connection, params};

use super::activity::{activity_rows, stage_activity, write_activity};
use super::layout::KEY_ID_LEN;
use super::pack::{
    ManifestObject, ManifestPack, Month, PACK_FORMAT_VERSION, PackRide, RideEntry, activity_name,
    manifest_name, pack_name, write_manifest_with, write_pack,
};
use super::ride_bytes::{ROWS_FORMAT_VERSION, packed_entries_with_sources};
use super::{Randomness, Sealing, open_with_dek};
use crate::persistence::export::held_read;
use crate::persistence::library_export::{
    RIDE_SPORT_SQL, RideNarrowing, UnreadableOriginal, ride_source,
};
use crate::persistence::part_repairs;
use crate::persistence::record_backup::RECORD_TEMP_PREFIX;
use crate::persistence::record_backup::SEALED_DID_NOT_OPEN;
use crate::persistence::ride_sources::holders_by_ride;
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
    /// The destinations this object is for when it was sealed again only because
    /// they lack it, so the others hold it as it is. Empty means every
    /// destination.
    pub only_for: Vec<String>,
}

/// What a run staged: the objects to carry, and the ones an earlier run
/// carried that the manifest no longer lists.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[uniffi(name = "FfiPackRun")]
#[serde(rename_all = "camelCase")]
pub struct PackRun {
    /// The objects written this run, the months that changed in month order,
    /// then the activity object when it changed, and the manifest last.
    pub staged: Vec<StagedObject>,
    /// Objects an earlier run listed that this manifest no longer lists: a
    /// month that emptied, or a month or the activity object sealed again
    /// under another key.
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
    /// Whether the library keeps an original for the ride.
    kept: bool,
}

/// Every ride the library holds a body for, by month, each month's rides in
/// start order, from `since` (Unix seconds) on when it is given. A body is held
/// for every ride, with a track or without.
fn list_months(
    conn: &Connection,
    since: Option<f64>,
    until: Option<f64>,
    narrowing: &RideNarrowing,
) -> Result<BTreeMap<Month, Vec<Listed>>, String> {
    let mut statement = conn
        .prepare(&format!(
            "SELECT b.activity_id, b.date, o.source, {RIDE_SPORT_SQL}
             FROM activity_bodies b
             LEFT JOIN ride_originals o ON o.activity_id = b.activity_id
             LEFT JOIN activities a ON a.id = b.activity_id
             WHERE (?1 IS NULL OR b.date >= ?1) AND (?2 IS NULL OR b.date <= ?2)
             ORDER BY b.date, b.activity_id",
        ))
        .map_err(sql)?;
    let rows = statement
        .query_map([since, until], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, i64>(1)?,
                row.get::<_, Option<String>>(2)?,
                row.get::<_, Option<String>>(3)?,
            ))
        })
        .map_err(sql)?;
    let holders = holders_by_ride(conn).map_err(sql)?;
    let mut months: BTreeMap<Month, Vec<Listed>> = BTreeMap::new();
    for row in rows {
        let (key, date, kept_from, sport) = row.map_err(sql)?;
        if !narrowing.keeps(&key, sport.as_deref()) {
            continue;
        }
        let kept = kept_from.is_some();
        let source = ride_source(kept_from, holders.get(&key));
        months.entry(month_of(date)?).or_default().push(Listed {
            key,
            date,
            source,
            kept,
        });
    }
    Ok(months)
}

/// What the last run sealed for one month.
pub(super) struct Sealed {
    /// Every destination the carry reached took the month's object.
    carried: bool,
    pub(super) key_id: Vec<u8>,
    digest: Vec<u8>,
    /// What [`month_stamp`] gave when the month was last gathered, none for a
    /// row saved before stamps.
    stamp: Option<Vec<u8>>,
    pub(super) ride_keys: Vec<String>,
    object_bytes: u64,
}

/// What the last run sealed for each month: one row per month, so a month's
/// row names the newest pack holding its rides.
pub(super) fn read_state(conn: &Connection) -> Result<BTreeMap<Month, Sealed>, String> {
    let mut statement = conn
        .prepare(
            "SELECT month, key_id, digest, ride_keys, object_bytes, stamp, carried FROM pack_state",
        )
        .map_err(sql)?;
    let rows = statement
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, Vec<u8>>(1)?,
                row.get::<_, Vec<u8>>(2)?,
                row.get::<_, String>(3)?,
                row.get::<_, i64>(4)?,
                row.get::<_, Option<Vec<u8>>>(5)?,
                row.get::<_, bool>(6)?,
            ))
        })
        .map_err(sql)?;
    let mut state = BTreeMap::new();
    for row in rows {
        let (month, key_id, digest, ride_keys, object_bytes, stamp, carried) = row.map_err(sql)?;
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
                carried,
                key_id,
                digest,
                stamp,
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
    /// Rides kept with an original that failed its digest, so packed without one.
    unreadable: Vec<UnreadableOriginal>,
}

#[cfg(test)]
thread_local! {
    /// Months gathered on this thread, for the tests that count them.
    pub(super) static GATHERED: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

fn gather(conn: &Connection, listed: &[Listed]) -> Result<Gathered, String> {
    #[cfg(test)]
    GATHERED.with(|n| n.set(n.get() + 1));
    let mut digest = Sha256Stream::new();
    digest.update(&PACK_FORMAT_VERSION.to_le_bytes());
    let mut rides = Vec::with_capacity(listed.len());
    let mut unreadable = Vec::new();
    for ride in listed {
        let entries = packed_entries_with_sources(conn, &ride.key).map_err(pack_error)?;
        if entries.is_empty() {
            continue;
        }
        if ride.kept
            && !entries
                .iter()
                .any(|(kind, _, _)| kind.original_format().is_some())
        {
            unreadable.push(UnreadableOriginal {
                key: ride.key.clone(),
                source: ride.source.clone(),
                start: ride.date as f64,
            });
        }
        let start = start_text(ride.date);
        for text in [&ride.key, &ride.source, &start] {
            digest.update(&(text.len() as u64).to_le_bytes());
            digest.update(text.as_bytes());
        }
        for (kind, bytes, source) in &entries {
            digest.update(kind.file_name().as_bytes());
            if let Some(source) = source {
                digest.update(&(source.len() as u64).to_le_bytes());
                digest.update(source.as_bytes());
            }
            digest.update(&(bytes.len() as u64).to_le_bytes());
            digest.update(bytes);
        }
        rides.push(PackRide {
            key: ride.key.clone(),
            source: ride.source.clone(),
            start,
            kept_at: crate::persistence::originals::original_kept_at(conn, &ride.key)
                .map_err(pack_error)?,
            entries: entries
                .into_iter()
                .map(|(kind, bytes, source)| RideEntry {
                    kind,
                    bytes,
                    source,
                })
                .collect(),
        });
    }
    Ok(Gathered {
        rides,
        digest: digest.finish(),
        unreadable,
    })
}

/// Tables a ride's pack is read from beyond the ride-keyed mirror tables, keyed
/// by `activity_id` apart from `activities`, which is keyed by `id`. The census
/// row is read by its own lookup, so [`stamp_census`] stamps it.
const STAMPED_TABLES: &[&str] = &[
    "activity_bodies",
    "gps_tracks",
    "time_streams",
    "activity_streams",
    "interval_bodies",
    "ride_identity",
    "ride_sources",
    "ride_parts",
    "ride_originals",
    "ride_original_extras",
];

/// A stamp of everything a month's pack is made from, taken from the stored
/// cells as they are, with no decoding, compressing or entry building and no
/// ride held beyond its row. It moves when any cell of any table a pack reads
/// moves, and with the pack and rows formats. A month whose stamp matches the
/// one saved with its last run is left as that run sealed it.
fn month_stamp(
    conn: &Connection,
    listed: &[Listed],
    pack_format: u16,
    rows_format: u8,
) -> Result<[u8; 32], String> {
    let mut stamp = Sha256Stream::new();
    stamp.update(&pack_format.to_le_bytes());
    stamp.update(&[rows_format]);
    let mut tables: Vec<&str> = STAMPED_TABLES.to_vec();
    tables.extend(super::ride_bytes::stamped_mirror_tables(conn).map_err(pack_error)?);
    tables.sort_unstable();
    tables.dedup();
    for ride in listed {
        stamp_text(&mut stamp, &ride.key);
        stamp_text(&mut stamp, &ride.source);
        stamp.update(&ride.date.to_le_bytes());
        stamp.update(&[u8::from(ride.kept)]);
        stamp_row(conn, &mut stamp, "activities", "id", &ride.key)?;
        for table in &tables {
            stamp_row(conn, &mut stamp, table, "activity_id", &ride.key)?;
        }
        stamp_census(conn, &mut stamp, &ride.key)?;
    }
    Ok(stamp.finish())
}

fn stamp_text(stamp: &mut Sha256Stream, text: &str) {
    stamp.update(&(text.len() as u64).to_le_bytes());
    stamp.update(text.as_bytes());
}

/// The census row the pack reads for `key`, through the same lookup, with each
/// field the pack carries.
fn stamp_census(conn: &Connection, stamp: &mut Sha256Stream, key: &str) -> Result<(), String> {
    stamp_text(stamp, "activity_census");
    let Some(row) = super::ride_bytes::read_census(conn, key).map_err(pack_error)? else {
        stamp.update(b"n");
        return Ok(());
    };
    stamp.update(b"r");
    stamp_text(stamp, &row.athlete_id);
    stamp_text(stamp, &row.intervals_id);
    for text in [&row.start_date_local, &row.created, &row.icu_sync_date] {
        match text {
            Some(text) => {
                stamp.update(b"t");
                stamp_text(stamp, text);
            }
            None => stamp.update(b"n"),
        }
    }
    stamp.update(&[u8::from(row.has_latlng), u8::from(row.has_series)]);
    Ok(())
}

/// The number of columns of `table`, or `None` when this library does not have
/// it. A table it has that cannot be read is an error, never a skip.
fn table_column_count(conn: &Connection, table: &str) -> Result<Option<usize>, String> {
    match conn.prepare_cached(&format!("SELECT * FROM {table} LIMIT 0")) {
        Ok(statement) => Ok(Some(statement.column_count())),
        Err(error) => {
            let present: bool = conn
                .query_row(
                    "SELECT EXISTS (SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1)",
                    params![table],
                    |row| row.get(0),
                )
                .map_err(sql)?;
            if present { Err(sql(error)) } else { Ok(None) }
        }
    }
}

/// Every cell of `table`'s rows for `key`, each tagged with its type and
/// length, in an order that takes every column, so a `WITHOUT ROWID` table has
/// one too. A table this library does not have adds its name and nothing else.
fn stamp_row(
    conn: &Connection,
    stamp: &mut Sha256Stream,
    table: &str,
    key_column: &str,
    key: &str,
) -> Result<(), String> {
    use rusqlite::types::ValueRef;
    stamp_text(stamp, table);
    let Some(columns) = table_column_count(conn, table)? else {
        return Ok(());
    };
    let order = (1..=columns)
        .map(|column| column.to_string())
        .collect::<Vec<_>>()
        .join(", ");
    let mut statement = conn
        .prepare_cached(&format!(
            "SELECT * FROM {table} WHERE {key_column} = ?1 ORDER BY {order}"
        ))
        .map_err(sql)?;
    let width = statement.column_count();
    let mut rows = statement.query(params![key]).map_err(sql)?;
    while let Some(row) = rows.next().map_err(sql)? {
        stamp.update(b"r");
        for index in 0..width {
            match row.get_ref(index).map_err(sql)? {
                ValueRef::Null => stamp.update(b"n"),
                ValueRef::Integer(v) => {
                    stamp.update(b"i");
                    stamp.update(&v.to_le_bytes());
                }
                ValueRef::Real(v) => {
                    stamp.update(b"f");
                    stamp.update(&v.to_bits().to_le_bytes());
                }
                ValueRef::Text(v) => {
                    stamp.update(b"t");
                    stamp.update(&(v.len() as u64).to_le_bytes());
                    stamp.update(v);
                }
                ValueRef::Blob(v) => {
                    stamp.update(b"b");
                    stamp.update(&(v.len() as u64).to_le_bytes());
                    stamp.update(v);
                }
            }
        }
    }
    Ok(())
}

/// Write the sealed `bytes` to `name` in `dir` whole or not at all, and only
/// when the file read back from disk opens with the data key to the same
/// contents and the same key id as the bytes sealed. An object that
/// does not open is never given its name, so a copy of that name already
/// staged, and the copy each destination holds, stay what they were.
pub(super) fn stage(
    dir: &Path,
    name: &str,
    bytes: &[u8],
    sealing: &Sealing,
) -> Result<PathBuf, String> {
    use std::io::Write;
    let refused = || SEALED_DID_NOT_OPEN.to_string();
    let mut file = tempfile::Builder::new()
        .prefix(RECORD_TEMP_PREFIX)
        .tempfile_in(dir)
        .map_err(pack_error)?;
    file.write_all(bytes).map_err(pack_error)?;
    file.as_file().sync_all().map_err(pack_error)?;
    let on_disk = std::fs::read(file.path()).map_err(|_| refused())?;
    let opened = open_with_dek(&on_disk, sealing.dek.clone()).map_err(|_| refused())?;
    let sealed = open_with_dek(bytes, sealing.dek.clone()).map_err(|_| refused())?;
    let same = opened.plaintext == sealed.plaintext
        && opened.sealing.key_id == sealing.key_id
        && opened.sealing.wraps == sealed.sealing.wraps;
    if !same {
        return Err(refused());
    }
    let path = dir.join(name);
    file.persist(&path).map_err(pack_error)?;
    Ok(path)
}

struct Month1 {
    month: Month,
    keys: Vec<String>,
    object_bytes: u64,
    digest: [u8; 32],
    stamp: [u8; 32],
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

/// Whether the pack a month's row names holds a ride of the month that owes a
/// repair. Sealing the month again would replace that pack's whole copy of the
/// part with the damaged stored one, so the month is left as the pack has it
/// until the part is restored or let go.
fn holds_whole_copy_of_owing_ride(
    conn: &Connection,
    row: &Sealed,
    rides: &[Listed],
) -> rusqlite::Result<bool> {
    let owing = part_repairs::rides_owing(conn)?;
    Ok(rides
        .iter()
        .any(|ride| owing.contains(&ride.key) && row.ride_keys.contains(&ride.key)))
}

/// The months some destination lacks at the target it writes to now.
///
/// A destination counts once it has taken a pack or is declared as one the run
/// sends objects to and has a target, so one never set up, or one that writes
/// no packs, is left out. A declared destination that has taken nothing lacks
/// every month. It lacks a month when its record of that
/// month names another target or another key than the month is sealed under,
/// or none at all. Such a month is sealed again even when nothing in it moved,
/// since the run's staged objects are what a destination is sent.
fn months_a_destination_lacks(
    conn: &Connection,
) -> rusqlite::Result<BTreeMap<String, BTreeSet<String>>> {
    let targets = destination_targets(conn)?;
    let mut held: BTreeMap<String, BTreeSet<(String, String, Vec<u8>)>> = BTreeMap::new();
    let mut statement =
        conn.prepare("SELECT destination, month, target, key_id FROM pack_carried")?;
    let rows = statement.query_map([], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, String>(2)?,
            row.get::<_, Vec<u8>>(3)?,
        ))
    })?;
    for row in rows {
        let (destination, month, target, key_id) = row?;
        held.entry(destination)
            .or_default()
            .insert((month, target, key_id));
    }
    for destination in declared_object_carriers(conn)? {
        held.entry(destination).or_default();
    }
    let mut statement = conn.prepare("SELECT month, key_id FROM pack_state")?;
    let months: Vec<(String, Vec<u8>)> = statement
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
        .collect::<Result<_, _>>()?;
    let mut lacked: BTreeMap<String, BTreeSet<String>> = BTreeMap::new();
    for (destination, rows) in &held {
        let Some(target) = targets.get(destination) else {
            continue;
        };
        for (month, key_id) in &months {
            if !rows.contains(&(month.clone(), target.clone(), key_id.clone())) {
                lacked
                    .entry(month.clone())
                    .or_default()
                    .insert(destination.clone());
            }
        }
    }
    Ok(lacked)
}

/// The rides of `carrier_rides`, which the carriers' manifests under the key a
/// run seals with list, that the run would leave out with nothing saying they
/// were deleted, each once in key order.
///
/// A library that has sealed under the key holds a state row naming every ride
/// it put there, so a ride it no longer holds is one it removed. A library with
/// no row under the key, one rebuilt or new to a key it adopted, has no such
/// record: a ride it lacks may be one a rebuild lost, and the carriers' packs
/// may be its only copy.
/// The setting holding the key id, in hex, whose carrier rides the athlete let
/// go. A run under that key counts a ride it lacks as deleted.
pub(crate) const RIDES_RELEASED_SETTING: &str = "__pack_rides_released";

fn rides_released(conn: &Connection, key_id: &[u8]) -> bool {
    let hex: String = key_id.iter().map(|byte| format!("{byte:02x}")).collect();
    crate::persistence::settings::setting_from(conn, RIDES_RELEASED_SETTING)
        .ok()
        .flatten()
        .is_some_and(|held| held == hex)
}

fn rides_left_out<'a>(
    listed: &BTreeMap<Month, Vec<Listed>>,
    previous: &BTreeMap<Month, Sealed>,
    key_id: &[u8],
    carrier_rides: &'a [String],
) -> BTreeSet<&'a str> {
    if previous.values().any(|row| row.key_id == key_id) {
        return BTreeSet::new();
    }
    let held: BTreeSet<&str> = listed
        .values()
        .flatten()
        .map(|ride| ride.key.as_str())
        .collect();
    carrier_rides
        .iter()
        .map(String::as_str)
        .filter(|ride| !held.contains(ride))
        .collect()
}

fn pack_months(
    conn: &Connection,
    staging: &Path,
    sealing: &Sealing,
    rng: &mut dyn Randomness,
    stop: &dyn Fn() -> Option<String>,
    carrier_rides: &[String],
    written: &mut Vec<PathBuf>,
) -> Result<PackRun, String> {
    keep_recording_fits(conn)?;
    let listed = held_read(|| list_months(conn, None, None, &RideNarrowing::default()))?;
    let previous = held_read(|| read_state(conn))?;
    let left_out = rides_left_out(&listed, &previous, &sealing.key_id, carrier_rides);
    if !left_out.is_empty() && !rides_released(conn, &sealing.key_id) {
        return Err(format!(
            "The backup holds {} activities this library does not, so its packs are left as they are until they are restored",
            left_out.len()
        ));
    }
    let lacked = held_read(|| months_a_destination_lacks(conn).map_err(sql))?;
    let owed = held_read(|| owed_objects(conn))?;
    let mut staged = Vec::new();
    let mut sealed: Vec<Month1> = Vec::with_capacity(listed.len());
    let mut unreadable: Vec<String> = Vec::new();

    for (month, rides) in &listed {
        if let Some(why) = stop() {
            return Err(why);
        }
        let stamp =
            held_read(|| month_stamp(conn, rides, PACK_FORMAT_VERSION, ROWS_FORMAT_VERSION))?;
        let lacking_for = lacked.get(&month.to_string());
        let lacking = lacking_for.is_some();
        // A month no reached destination took and no carrier owes was staged
        // by a run the app did not live to carry, so it is sealed again.
        let lost = previous
            .get(month)
            .is_some_and(|row| !row.carried && !owed.contains(&pack_name(&sealing.key_id, *month)));
        let held_base = previous
            .get(month)
            .filter(|_| !lost)
            .filter(|row| row.key_id == sealing.key_id)
            .filter(|row| row.stamp.as_deref() == Some(stamp.as_slice()));
        let held = held_base.filter(|_| !lacking);
        if let Some(row) = held {
            // Nothing the pack is made from has moved since it was sealed.
            sealed.push(Month1 {
                month: *month,
                keys: row.ride_keys.clone(),
                object_bytes: row.object_bytes,
                digest: row.digest.clone().try_into().unwrap_or([0; 32]),
                stamp,
                restaged: false,
            });
            continue;
        }
        let gathered = held_read(|| gather(conn, rides))?;
        if gathered.rides.is_empty() {
            continue;
        }
        unreadable.extend(gathered.unreadable.iter().map(|ride| ride.key.clone()));
        let same_key = previous
            .get(month)
            .filter(|row| row.key_id == sealing.key_id);
        let same_bytes = same_key.filter(|row| row.digest == gathered.digest && !lost);
        // A pack still holding the whole copy of a part owed a repair stays as
        // it is for every destination, the one that lacks it too: sealing the
        // month again would send that destination the damaged stored part.
        let owing_base = same_key.filter(|_| same_bytes.is_none()).filter(|row| {
            held_read(|| holds_whole_copy_of_owing_ride(conn, row, rides).map_err(sql))
                // A read that fails leaves the month as it is.
                .unwrap_or(true)
        });
        let unchanged_base = same_bytes.or(owing_base);
        let unchanged = same_bytes.filter(|_| !lacking).or(owing_base);
        // A month nothing moved in, sealed again only for the destinations that
        // lack it, is for those and no other.
        let only_for: Vec<String> = match lacking_for {
            Some(lacking) if held_base.is_some() || unchanged_base.is_some() => {
                lacking.iter().cloned().collect()
            }
            _ => Vec::new(),
        };
        if let Some(row) = unchanged {
            sealed.push(Month1 {
                month: *month,
                keys: row.ride_keys.clone(),
                object_bytes: row.object_bytes,
                digest: row.digest.clone().try_into().unwrap_or(gathered.digest),
                // A month kept only because a part is owed a repair has moved
                // since its pack was sealed, so the stamp stays the one the
                // pack was sealed under and the month gathers once it is free.
                stamp: if row.digest == gathered.digest && !lost {
                    stamp
                } else {
                    row.stamp
                        .as_deref()
                        .and_then(|held| held.try_into().ok())
                        .unwrap_or([0; 32])
                },
                restaged: false,
            });
            continue;
        }
        let object = write_pack(*month, &gathered.rides, sealing, rng).map_err(pack_error)?;
        let name = pack_name(&sealing.key_id, *month);
        written.push(stage(staging, &name, &object, sealing)?);
        staged.push(StagedObject {
            name,
            bytes: object.len() as f64,
            only_for,
        });
        sealed.push(Month1 {
            month: *month,
            keys: gathered.rides.iter().map(|ride| ride.key.clone()).collect(),
            object_bytes: object.len() as u64,
            digest: gathered.digest,
            stamp,
            restaged: true,
        });
    }

    if let Some(why) = stop() {
        return Err(why);
    }
    let activity = stage_activity(conn, staging, sealing, rng, &owed, written)?;
    staged.extend(activity.staged.clone());

    if let Some(why) = stop() {
        return Err(why);
    }
    let listing = manifest_listing(&sealed, sealing);
    let manifest = write_manifest_with(&listing, activity.listed.as_ref(), sealing, rng)
        .map_err(pack_error)?;
    let name = manifest_name(&sealing.key_id);
    written.push(stage(staging, &name, &manifest, sealing)?);
    staged.push(StagedObject {
        name,
        bytes: manifest.len() as f64,
        only_for: Vec::new(),
    });

    let mut removed: Vec<String> = previous
        .iter()
        .filter_map(|(month, row)| {
            let key_id: [u8; KEY_ID_LEN] = row.key_id.as_slice().try_into().ok()?;
            let name = pack_name(&key_id, *month);
            let kept = sealed.iter().any(|now| now.month == *month) && key_id == sealing.key_id;
            (!kept).then_some(name)
        })
        .collect();
    removed.extend(activity.removed.clone());

    save_state(conn, sealing, &sealed)?;
    super::activity::save(conn, &activity)?;
    // The packs are staged and the state saved by now, so the marks follow.
    crate::persistence::originals::settle_after_run(conn, &unreadable, "PackRun");

    let rides = sealed.iter().map(|month| month.keys.len()).sum::<usize>();
    Ok(PackRun {
        bytes: staged.iter().map(|object| object.bytes).sum(),
        staged,
        removed,
        months: u32::try_from(sealed.len()).unwrap_or(u32::MAX),
        rides: u32::try_from(rides).unwrap_or(u32::MAX),
    })
}

/// Records which destinations took a staged pack object. `name` is the object's
/// name as the run staged it, and only the row for the key that name is sealed
/// under is touched, so an object from an older key marks nothing.
///
/// Each destination in `took` records the object as the one it holds for the
/// month, with the rides it holds and the target its stamp names now. The month
/// counts as carried for the library only when `took` is not empty and no
/// destination in `missed`, the others the run reached, still lacks it.
///
/// # Errors
///
/// Fails when the state cannot be read or written.
pub fn mark_pack_carried(
    conn: &Connection,
    name: &str,
    took: &[String],
    missed: &[String],
) -> rusqlite::Result<()> {
    let transaction = crate::persistence::WriteTxn::begin(conn)?;
    let rows: Vec<(String, Vec<u8>, i64)> = {
        let mut statement = transaction.prepare("SELECT month, key_id, rides FROM pack_state")?;
        statement
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))?
            .collect::<Result<_, _>>()?
    };
    let targets = destination_targets(&transaction)?;
    for (month, key_id, rides) in rows {
        let (Ok(month), Ok(key_id)) = (
            month.parse::<Month>(),
            <[u8; KEY_ID_LEN]>::try_from(key_id.as_slice()),
        ) else {
            continue;
        };
        if pack_name(&key_id, month) != name {
            continue;
        }
        for destination in took {
            let Some(target) = targets.get(destination) else {
                continue;
            };
            transaction.execute(
                "INSERT INTO pack_carried (destination, month, target, key_id, rides)
                 VALUES (?1, ?2, ?3, ?4, ?5)
                 ON CONFLICT (destination, month) DO UPDATE SET
                     target = excluded.target, key_id = excluded.key_id, rides = excluded.rides",
                params![
                    destination,
                    month.to_string(),
                    target,
                    key_id.as_slice(),
                    rides
                ],
            )?;
        }
        if !took.is_empty() && missed.is_empty() {
            transaction.execute(
                "UPDATE pack_state SET carried = 1 WHERE month = ?1 AND key_id = ?2",
                params![month.to_string(), key_id.as_slice()],
            )?;
        }
    }
    transaction.commit()
}

/// The setting the objects each carrier is still owed are kept under, as JSON
/// keyed by carrier id, each entry naming its owed packs and manifest.
pub const OWED_OBJECTS_KEY: &str = "__backup_owed_objects";

/// Every object name some carrier is still owed, a pack, the activity or
/// wellness object or a manifest. A setting this build cannot read owes nothing,
/// so what it names is staged again rather than lost.
pub(super) fn owed_objects(conn: &Connection) -> Result<BTreeSet<String>, String> {
    let raw = crate::persistence::settings::setting_from(conn, OWED_OBJECTS_KEY).map_err(sql)?;
    let Some(owed) =
        raw.and_then(|raw| serde_json::from_str::<BTreeMap<String, serde_json::Value>>(&raw).ok())
    else {
        return Ok(BTreeSet::new());
    };
    let mut names = BTreeSet::new();
    for entry in owed.values() {
        let packs = entry.get("packs").and_then(serde_json::Value::as_array);
        names.extend(
            packs
                .into_iter()
                .flatten()
                .filter_map(serde_json::Value::as_str)
                .map(str::to_string),
        );
        if let Some(manifest) = entry.get("manifest").and_then(serde_json::Value::as_str) {
            names.insert(manifest.to_string());
        }
    }
    Ok(names)
}

/// The setting each destination's stamp is kept under: its last backup time and
/// the server, folder or account it wrote to.
pub const DESTINATION_STAMPS_KEY: &str = "__last_backup_by_destination";

/// The setting holding, as a JSON array, the ids of the destinations the run
/// sends objects to: the ones that take packs and are set up. A stamp alone
/// does not say so, since a destination that takes only the record is stamped
/// too.
pub const OBJECT_CARRIERS_KEY: &str = "__backup_object_carriers";

/// Each stamped destination's target, by id. A stamp with no target is left
/// out, so a destination with nothing to write to holds nothing.
pub(crate) fn destination_targets(conn: &Connection) -> rusqlite::Result<BTreeMap<String, String>> {
    let raw = crate::persistence::settings::setting_from(conn, DESTINATION_STAMPS_KEY)?;
    Ok(raw
        .and_then(|raw| serde_json::from_str::<BTreeMap<String, serde_json::Value>>(&raw).ok())
        .map(|stamps| {
            stamps
                .into_iter()
                .filter_map(|(id, stamp)| Some((id, stamp.get("to")?.as_str()?.to_string())))
                .collect()
        })
        .unwrap_or_default())
}

/// The ids of the destinations the run sends objects to, as the app declared
/// them. None when it declared none or the value cannot be read.
fn declared_object_carriers(conn: &Connection) -> rusqlite::Result<BTreeSet<String>> {
    let raw = crate::persistence::settings::setting_from(conn, OBJECT_CARRIERS_KEY)?;
    Ok(raw
        .and_then(|raw| serde_json::from_str::<BTreeSet<String>>(&raw).ok())
        .unwrap_or_default())
}

/// The destinations that have taken a pack, by id, with the target each last
/// wrote to. A destination never set up, or one that writes no packs, is left
/// out, since nothing it holds can be measured against the library.
pub(crate) fn destinations_with_packs(
    conn: &Connection,
) -> rusqlite::Result<BTreeMap<String, String>> {
    let targets = destination_targets(conn)?;
    let mut statement = conn.prepare("SELECT DISTINCT destination FROM pack_carried")?;
    let ids: Vec<String> = statement
        .query_map([], |row| row.get(0))?
        .collect::<Result<_, _>>()?;
    Ok(ids
        .into_iter()
        .filter_map(|id| targets.get(&id).map(|target| (id, target.clone())))
        .collect())
}

/// Whether some destination that has taken packs, or is declared as taking
/// objects and has a target, lacks an object the library seals once, because `taken` does not name the target it writes to now.
/// `taken` maps destination ids to the target each took the object at.
pub(super) fn some_destination_lacks(
    conn: &Connection,
    taken: &BTreeMap<String, String>,
) -> Result<bool, String> {
    let mut reached = destinations_with_packs(conn).map_err(sql)?;
    let targets = destination_targets(conn).map_err(sql)?;
    for destination in declared_object_carriers(conn).map_err(sql)? {
        if let Some(target) = targets.get(&destination) {
            reached.entry(destination).or_insert_with(|| target.clone());
        }
    }
    Ok(reached
        .iter()
        .any(|(destination, target)| taken.get(destination) != Some(target)))
}

/// Note the target each destination in `took` writes to now, as the one it
/// took an object at. A destination with no target is left out.
pub(super) fn note_taken(
    conn: &Connection,
    took: &[String],
    taken: &mut BTreeMap<String, String>,
) -> Result<(), String> {
    let targets = destination_targets(conn).map_err(sql)?;
    for destination in took {
        if let Some(target) = targets.get(destination) {
            taken.insert(destination.clone(), target.clone());
        }
    }
    Ok(())
}

/// The months every destination that has taken packs holds sealed under the key
/// the library seals them under now, at the target it writes to now, or `None`
/// while no destination has taken a pack.
pub(crate) fn months_held_by_every_destination(
    conn: &Connection,
) -> rusqlite::Result<Option<BTreeSet<String>>> {
    let reached = destinations_with_packs(conn)?;
    if reached.is_empty() {
        return Ok(None);
    }
    let mut statement = conn.prepare(
        "SELECT c.destination, c.month, c.target
         FROM pack_carried c
         JOIN pack_state s ON s.month = c.month AND s.key_id = c.key_id",
    )?;
    let rows: Vec<(String, String, String)> = statement
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))?
        .collect::<Result<_, _>>()?;
    let mut held: BTreeMap<&str, BTreeSet<&str>> = BTreeMap::new();
    for (destination, month, target) in &rows {
        if reached.get(destination) == Some(target) {
            held.entry(destination).or_default().insert(month);
        }
    }
    let mut every: Option<BTreeSet<String>> = None;
    for destination in reached.keys() {
        let months: BTreeSet<String> = held
            .get(destination.as_str())
            .into_iter()
            .flatten()
            .map(|month| (*month).to_string())
            .collect();
        every = Some(match every {
            Some(common) => common.intersection(&months).cloned().collect(),
            None => months,
        });
    }
    Ok(every)
}

/// Whether some destination that has taken packs holds a month, at the target
/// it writes to now, sealed under another key than the library seals that
/// month under: the key changed, and the month is owed again under the new one
/// until the destination takes it.
pub(crate) fn some_destination_holds_a_retired_key(conn: &Connection) -> rusqlite::Result<bool> {
    let reached = destinations_with_packs(conn)?;
    if reached.is_empty() {
        return Ok(false);
    }
    let mut statement = conn.prepare(
        "SELECT c.destination, c.target
         FROM pack_carried c
         JOIN pack_state s ON s.month = c.month AND s.key_id != c.key_id",
    )?;
    let rows: Vec<(String, String)> = statement
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
        .collect::<Result<_, _>>()?;
    Ok(rows
        .iter()
        .any(|(destination, target)| reached.get(destination) == Some(target)))
}

/// The rides each destination holds sealed, by id: the rides of each month
/// whose object it took under the key the library seals that month under now,
/// while it still writes to the target it took them at.
pub(crate) fn rides_held_by_destination(
    conn: &Connection,
) -> rusqlite::Result<BTreeMap<String, u32>> {
    let targets = destination_targets(conn)?;
    let mut statement = conn.prepare(
        "SELECT c.destination, c.target, c.rides
         FROM pack_carried c
         JOIN pack_state s ON s.month = c.month AND s.key_id = c.key_id",
    )?;
    let mut held: BTreeMap<String, u32> = BTreeMap::new();
    let rows = statement.query_map([], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, i64>(2)?,
        ))
    })?;
    for row in rows {
        let (destination, target, rides) = row?;
        if targets.get(&destination) != Some(&target) {
            continue;
        }
        let rides = u32::try_from(rides).unwrap_or(0);
        let total = held.entry(destination).or_default();
        *total = total.saturating_add(rides);
    }
    Ok(held)
}

fn save_state(conn: &Connection, sealing: &Sealing, sealed: &[Month1]) -> Result<(), String> {
    let _write = suspension::begin_write()
        .ok_or_else(|| "The backup was refused while the engine is suspended".to_string())?;
    // Immediate, so the write lock is taken up front and waited for under the
    // busy timeout: a deferred transaction reads first, and its upgrade to a
    // write fails at once when another connection has committed since.
    let transaction = crate::persistence::WriteTxn::begin(conn).map_err(sql)?;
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
                "INSERT INTO pack_state (month, key_id, digest, ride_keys, rides, object_bytes, carried, stamp)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                params![
                    month.month.to_string(),
                    sealing.key_id.as_slice(),
                    month.digest.as_slice(),
                    serde_json::to_string(&month.keys).map_err(pack_error)?,
                    month.keys.len() as i64,
                    month.object_bytes as i64,
                    kept,
                    month.stamp.as_slice(),
                ],
            )
            .map_err(sql)?;
    }
    transaction.commit().map_err(sql)
}

/// Keep the FIT of each phone recording whose ride holds no original, so the
/// pack of its month carries the file.
fn keep_recording_fits(conn: &Connection) -> Result<(), String> {
    held_read(|| crate::persistence::recordings::keep_unkept_recording_fits(conn).map_err(sql))
}

/// Seal the library's rides into `staging`, one pack per month that changed
/// since the last run and the manifest last.
///
/// `stop` is asked before each month and before the manifest, and answers why
/// the run must end, or `None` to go on. A run that ends early or fails stages
/// nothing and leaves the saved state as it was.
///
/// `carrier_rides` are the rides the manifests the carriers hold under
/// `sealing`'s key list. A run that would leave one out with nothing saying it
/// was deleted ([`rides_left_out`]) is refused before anything is staged.
///
/// # Errors
///
/// Fails when the library cannot be read, a pack cannot be sealed or written,
/// `stop` gives a reason, or the run would leave out a ride the carriers hold.
pub fn run_pack_backup(
    conn: &Connection,
    staging: &Path,
    sealing: &Sealing,
    rng: &mut dyn Randomness,
    stop: &dyn Fn() -> Option<String>,
    carrier_rides: &[String],
) -> Result<PackRun, String> {
    let mut written = Vec::new();
    let outcome = pack_months(
        conn,
        staging,
        sealing,
        rng,
        stop,
        carrier_rides,
        &mut written,
    );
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
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct SealedObjects {
    pub months: u32,
    pub rides: u32,
    /// Rides whose kept original is in a pack.
    pub originals: u32,
    /// Rides whose kept original failed its digest, so their packs carry none.
    pub unreadable: Vec<UnreadableOriginal>,
}

/// The start times, in Unix seconds, a pass keeps rides between; an unset end keeps all of it.
#[derive(Debug, Clone, Default)]
pub(crate) struct RideWindow {
    pub since: Option<f64>,
    pub until: Option<f64>,
    /// The rides inside the span that are kept.
    pub narrowing: RideNarrowing,
}

/// Seal the rides inside `window` into one pack per month, the activity object
/// and a manifest, handing each object to `emit` as it is written, the
/// manifest last. The activity object is not narrowed by the window.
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
    keep_recording_fits(conn)?;
    let listed = held_read(|| list_months(conn, window.since, window.until, &window.narrowing))?;
    let mut sealed: Vec<Month1> = Vec::with_capacity(listed.len());
    let mut originals = 0u32;
    let mut unreadable = Vec::new();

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
                .any(|entry| entry.kind.original_format().is_some())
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
            // An export keeps no state, so no run compares this.
            stamp: [0; 32],
            restaged: true,
        });
        unreadable.extend(gathered.unreadable);
    }

    if let Some(why) = stop() {
        return Err(why);
    }
    let activity = match held_read(|| activity_rows(conn))? {
        Some(payload) => {
            let object = write_activity(&payload, sealing, rng)?;
            let name = activity_name(&sealing.key_id);
            emit(&name, &object)?;
            Some(ManifestObject {
                name,
                bytes: object.len() as u64,
            })
        }
        None => None,
    };

    if let Some(why) = stop() {
        return Err(why);
    }
    let listing = manifest_listing(&sealed, sealing);
    let manifest =
        write_manifest_with(&listing, activity.as_ref(), sealing, rng).map_err(pack_error)?;
    emit(&manifest_name(&sealing.key_id), &manifest)?;
    let rides = sealed.iter().map(|month| month.keys.len()).sum::<usize>();
    Ok(SealedObjects {
        months: u32::try_from(sealed.len()).unwrap_or(u32::MAX),
        rides: u32::try_from(rides).unwrap_or(u32::MAX),
        originals,
        unreadable,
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
    carrier_rides: &[String],
) -> Result<PackRun, String> {
    let conn = open_run_connection(db_path)?;
    run_pack_backup(
        &conn,
        staging,
        sealing,
        &mut super::OsRandom,
        stop,
        carrier_rides,
    )
}

#[cfg(test)]
#[path = "pack_run_tests.rs"]
mod tests;
