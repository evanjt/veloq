//! Bringing a library's rides back from the sealed packs a carrier holds.
//!
//! The manifest says what a restore would fetch, [`read_pack_offer`] turns it
//! into the count and size the athlete sees before anything moves, and
//! [`import_pack`] stores one fetched pack's rides. A ride is stored through
//! [`store_packed_ride`] under the key it was packed with, so a restore that
//! stops and runs again finishes the library and duplicates nothing.
//!
//! A library that still holds a ride heals from its packs instead:
//! [`packs_holding`] names the newest pack holding each ride for the caller to
//! fetch, and [`packed_rides`] reads what a fetched pack holds of each ride
//! back by key: its rows and the files kept as its originals.

use std::collections::{BTreeMap, BTreeSet};

use rusqlite::Connection;

use super::Dek;
use super::layout::KEY_ID_LEN;
use super::pack::{EntryKind, Month, PackRide, pack_name, read_manifest, read_pack};
use super::ride_bytes::{PackedRide, Restored, restore_packed_ride, unpack_rows};
use crate::persistence::originals::{keep_fuller, set_aside};

/// One pack the manifest lists, as the restore screen shows it.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[uniffi(name = "FfiOfferedPack")]
#[serde(rename_all = "camelCase")]
pub struct OfferedPack {
    /// The object's name at the carrier.
    pub name: String,
    /// The calendar month it holds, `YYYY-MM`.
    pub month: String,
    pub bytes: f64,
    pub rides: u32,
}

/// The activity object the manifest lists, the recorded strength sessions a
/// restore places after the packs.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[uniffi(name = "FfiOfferedActivity")]
#[serde(rename_all = "camelCase")]
pub struct OfferedActivity {
    /// The object's name at the carrier.
    pub name: String,
    pub bytes: f64,
}

/// What a restore would fetch: every pack the manifest lists, newest month
/// first, the activity object when it lists one, and their totals.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[uniffi(name = "FfiPackOffer")]
#[serde(rename_all = "camelCase")]
pub struct PackOffer {
    pub packs: Vec<OfferedPack>,
    pub rides: u32,
    /// The packs' and the activity object's length in bytes.
    pub bytes: f64,
    pub activity: Option<OfferedActivity>,
}

/// What one pack did to the library.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[uniffi(name = "FfiPackImport")]
#[serde(rename_all = "camelCase")]
pub struct PackImport {
    /// Rides written.
    pub stored: u32,
    /// Rides the library already held, left as they were.
    pub skipped: u32,
    /// Rides the pack carries that this build could not store.
    pub refused: u32,
}

/// Read a sealed manifest into the offer a restore shows.
///
/// # Errors
///
/// Fails when the bytes are not a manifest this build reads or the key does
/// not authenticate them.
pub fn read_pack_offer(bytes: &[u8], dek: &Dek) -> Result<PackOffer, String> {
    let manifest = read_manifest(bytes, dek).map_err(|e| e.to_string())?;
    let mut packs: Vec<(Month, OfferedPack)> = manifest
        .packs
        .iter()
        .map(|pack| {
            (
                pack.month,
                OfferedPack {
                    name: pack.name.clone(),
                    month: pack.month.to_string(),
                    bytes: pack.bytes as f64,
                    rides: pack.rides,
                },
            )
        })
        .collect();
    packs.sort_by_key(|(month, _)| std::cmp::Reverse(*month));
    let packs: Vec<OfferedPack> = packs.into_iter().map(|(_, pack)| pack).collect();
    let activity = manifest.activity.map(|object| OfferedActivity {
        name: object.name,
        bytes: object.bytes as f64,
    });
    Ok(PackOffer {
        rides: packs.iter().map(|pack| pack.rides).sum(),
        bytes: packs.iter().map(|pack| pack.bytes).sum::<f64>()
            + activity.as_ref().map_or(0.0, |object| object.bytes),
        packs,
        activity,
    })
}

/// The ride keys a sealed manifest's packs hold, each once, in key order.
///
/// # Errors
///
/// Fails when the bytes are not a manifest this build reads or the key does
/// not authenticate them.
pub fn read_manifest_rides(bytes: &[u8], dek: &Dek) -> Result<Vec<String>, String> {
    let manifest = read_manifest(bytes, dek).map_err(|e| e.to_string())?;
    let keys: BTreeSet<String> = manifest
        .packs
        .into_iter()
        .flat_map(|pack| pack.keys)
        .collect();
    Ok(keys.into_iter().collect())
}

/// Where the rides of an old set stand in this library, for a caller deciding
/// whether that set can go. A ride named in neither list is held whole here.
#[derive(Debug, Clone, Default, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[uniffi(name = "FfiRideHolds")]
#[serde(rename_all = "camelCase")]
pub struct RideHolds {
    /// Rides the library holds no row of: deleted here, or never held.
    pub gone: Vec<String>,
    /// Rides with a part owed a repair or marked lost, or whose kept original
    /// is lost: a sealed pack may hold the only whole copy.
    pub held_back: Vec<String>,
}

/// Where each of `keys` stands in the library, each list in key order.
///
/// # Errors
///
/// Fails when the library cannot be read.
pub fn ride_holds(conn: &Connection, keys: &[String]) -> Result<RideHolds, String> {
    let sql = |e: rusqlite::Error| e.to_string();
    let owing = crate::persistence::part_repairs::rides_owing(conn).map_err(sql)?;
    let lost: BTreeSet<String> = crate::persistence::originals::lost_originals(conn)
        .map_err(sql)?
        .into_iter()
        .map(|(key, _)| key)
        .collect();
    let mut held = conn
        .prepare_cached(
            "SELECT EXISTS (SELECT 1 FROM activities WHERE id = ?1)
                 OR EXISTS (SELECT 1 FROM activity_bodies WHERE activity_id = ?1)",
        )
        .map_err(sql)?;
    let mut holds = RideHolds::default();
    let keys: BTreeSet<&String> = keys.iter().collect();
    for key in keys {
        if owing.contains(key) || lost.contains(key) {
            holds.held_back.push(key.clone());
        } else if !held
            .query_row([key], |row| row.get::<_, bool>(0))
            .map_err(sql)?
        {
            holds.gone.push(key.clone());
        }
    }
    Ok(holds)
}

/// The decoded rows a packed ride carries, refused when they are another
/// ride's.
fn rows_of(ride: &PackRide) -> Result<PackedRide, String> {
    let rows = ride
        .entries
        .iter()
        .find(|entry| entry.kind == EntryKind::StreamsBin)
        .ok_or_else(|| format!("{} carries no rows", ride.key))?;
    let packed = unpack_rows(&rows.bytes).map_err(|e| e.to_string())?;
    if packed.key != ride.key {
        return Err(format!("{} holds the rows of {}", ride.key, packed.key));
    }
    Ok(packed)
}

pub(crate) fn store_ride(conn: &Connection, ride: &PackRide) -> Result<bool, String> {
    let packed = rows_of(ride)?;
    let original = ride
        .entries
        .iter()
        .find(|entry| entry.kind.original_format().is_some());
    // The source an original is kept under is read before anything is written,
    // so a word this build does not know refuses the ride whole.
    let source = match original {
        Some(_) => Some(
            crate::persistence::SourceKind::parse_any(&ride.source).ok_or_else(|| {
                format!(
                    "{} keeps an original from the source {}, which this build does not know",
                    ride.key, ride.source
                )
            })?,
        ),
        None => None,
    };
    let restored = restore_packed_ride(conn, &packed).map_err(|e| e.to_string())?;
    let key = restored.key(&ride.key).to_string();
    let stored = restored == Restored::Stored;
    // A ride the library already holds gets the packed original back when the
    // row it joined holds none, so a ride synced again before the restore
    // loses nothing.
    let owed = stored
        || crate::persistence::originals::original_of(conn, &key)
            .map_err(|e| e.to_string())?
            .is_none();
    if owed && let (Some(original), Some(source)) = (original, source) {
        let format = original.kind.original_format().unwrap_or("fit");
        let kept_at = ride
            .kept_at
            .unwrap_or_else(|| chrono::Utc::now().timestamp());
        keep_fuller(conn, &key, source, format, &original.bytes, kept_at)
            .map_err(|e| e.to_string())?;
        if format == "fit" {
            keep_file_thresholds(conn, &key, &original.bytes);
        }
        for (extra, format) in ride
            .entries
            .iter()
            .filter_map(|entry| Some((entry, entry.kind.extra_original()?.1)))
        {
            set_aside(conn, &key, source, format, &extra.bytes, kept_at)
                .map_err(|e| e.to_string())?;
        }
    }
    Ok(stored)
}

/// Read the athlete's thresholds out of a restored ride's original, as its
/// first import did, so a library brought back from its packs scores against
/// the figures its files carry. A file that does not decode, or carries none,
/// keeps nothing, and the ride is stored either way.
fn keep_file_thresholds(conn: &Connection, key: &str, original: &[u8]) {
    let Some(found) = crate::fit::parse_fit_activity(original)
        .ok()
        .and_then(|activity| activity.thresholds)
    else {
        return;
    };
    let placed = conn.query_row(
        "SELECT a.sport_type, b.date FROM activities a
         JOIN activity_bodies b ON b.activity_id = a.id
         WHERE a.id = ?1",
        [key],
        |row| Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?)),
    );
    let kept = placed.and_then(|(sport, at)| {
        crate::persistence::fitness::sport_settings::record_file_thresholds(
            conn, &sport, at, &found,
        )
    });
    if let Err(e) = kept {
        log::warn!("veloqrs: [pack_restore] thresholds of {key} not kept: {e}");
    }
}

/// Store the rides of one sealed pack and build what the library derives from
/// them. A ride the library holds is skipped and a ride this build cannot read
/// is counted as refused, so the rest of the pack still lands.
///
/// # Errors
///
/// Fails, writing nothing, when the bytes are not a pack this build reads or
/// the key does not authenticate them.
pub fn import_pack(conn: &Connection, bytes: &[u8], dek: &Dek) -> Result<PackImport, String> {
    import_pack_until(conn, bytes, dek, &|| false)
}

/// [`import_pack`] that asks `stop` before each ride and keeps the rides
/// stored so far, and what they derive, when it answers true.
///
/// # Errors
///
/// As [`import_pack`].
pub fn import_pack_until(
    conn: &Connection,
    bytes: &[u8],
    dek: &Dek,
    stop: &dyn Fn() -> bool,
) -> Result<PackImport, String> {
    let done = store_pack_until(conn, bytes, dek, stop)?;
    derive_restored(conn, done.stored)?;
    Ok(done)
}

/// Store the rides of one sealed pack and derive nothing, for a caller that
/// stores several packs and derives once after the last. `stop` is asked
/// before each ride, and the rides after the one it answers true for are left
/// unstored, so a wipe of the library ends the pack at a ride boundary.
///
/// # Errors
///
/// Fails, writing nothing, when the bytes are not a pack this build reads or
/// the key does not authenticate them.
pub(crate) fn store_pack_until(
    conn: &Connection,
    bytes: &[u8],
    dek: &Dek,
    stop: &dyn Fn() -> bool,
) -> Result<PackImport, String> {
    let pack = read_pack(bytes, dek).map_err(|e| e.to_string())?;
    let mut done = PackImport::default();
    for ride in &pack.rides {
        if stop() {
            break;
        }
        match store_ride(conn, ride) {
            Ok(true) => done.stored += 1,
            Ok(false) => done.skipped += 1,
            Err(_) => done.refused += 1,
        }
    }
    Ok(done)
}

/// Build what a restore derives from the rides it stored: what gave each part
/// of a ride packed before its parts were named, their metrics, the
/// exercise usage, the curves and fitness worked out from their streams in a
/// library with no account, and the signatures and map lines, which no pack or
/// archive carries. The signatures are built here so the next load finds ones
/// no route holds and owes the regroup that forms the routes. An interrupted restore
/// that stored nothing this time may have left bodies from the last one without
/// their rows, so the metrics fill does not wait on a count.
///
/// # Errors
///
/// Fails when a derived table cannot be written.
pub(crate) fn derive_restored(conn: &Connection, stored: u32) -> Result<(), String> {
    crate::persistence::ride_parts::fill_missing(conn).map_err(|e| e.to_string())?;
    crate::persistence::fitness::fill_missing_metrics(conn).map_err(|e| e.to_string())?;
    crate::persistence::wellness_store::resolve_all(conn).map_err(|e| e.to_string())?;
    if stored > 0 {
        crate::persistence::exercise_usage::rebuild_all(conn).map_err(|e| e.to_string())?;
    }
    crate::persistence::fitness::curves_local::fold_restored(
        conn,
        crate::persistence::streams::wall_now_seconds(),
    )
    .map_err(|e| e.to_string())?;
    let config =
        crate::persistence::settings::match_config_from(conn).map_err(|e| e.to_string())?;
    crate::persistence::routes::build_missing_signatures(conn, &config)
        .map_err(|e| e.to_string())?;
    crate::persistence::activity_lines::backfill(conn).map_err(|e| e.to_string())?;
    Ok(())
}

/// The names a carrier holds the packs under that hold any of `keys`, newest
/// month first. The library keeps one row per month for the last pack it
/// sealed, so each name is the newest pack holding its rides, and the library
/// keeps no pack itself: the caller fetches each one named.
///
/// # Errors
///
/// Fails when the library's record of its packs cannot be read.
pub fn packs_holding(conn: &Connection, keys: &BTreeSet<String>) -> Result<Vec<String>, String> {
    if keys.is_empty() {
        return Ok(Vec::new());
    }
    let state = super::pack_run::read_state(conn)?;
    Ok(state
        .iter()
        .rev()
        .filter(|(_, sealed)| sealed.ride_keys.iter().any(|key| keys.contains(key)))
        .filter_map(|(month, sealed)| {
            let key_id: [u8; KEY_ID_LEN] = sealed.key_id.as_slice().try_into().ok()?;
            Some(pack_name(&key_id, *month))
        })
        .collect())
}

/// What a fetched pack holds of one ride.
#[derive(Debug, Clone)]
pub struct PackedCopy {
    /// The ride's decoded rows, `None` when they do not read.
    pub rows: Option<PackedRide>,
    /// The files the ride kept as its originals, the original first and then
    /// each held beside it.
    pub originals: Vec<Vec<u8>>,
}

/// What a fetched pack holds of every ride it carries, by the key each is
/// stored under. The pack is authenticated whole as it is opened. A ride whose
/// rows do not read keeps its files, and one with neither is left out.
///
/// # Errors
///
/// Fails when the bytes are not a pack this build reads or the key does not
/// authenticate them.
pub fn packed_rides(bytes: &[u8], dek: &Dek) -> Result<BTreeMap<String, PackedCopy>, String> {
    let pack = read_pack(bytes, dek).map_err(|e| e.to_string())?;
    Ok(pack
        .rides
        .into_iter()
        .filter_map(|ride| {
            let rows = rows_of(&ride)
                .inspect_err(|e| log::warn!("veloqrs: [pack_restore] {e}"))
                .ok();
            let mut originals: Vec<(u16, Vec<u8>)> = ride
                .entries
                .into_iter()
                .filter_map(|entry| match entry.kind {
                    EntryKind::OriginalFit
                    | EntryKind::OriginalGpx
                    | EntryKind::OriginalTcx
                    | EntryKind::OriginalHealth => Some((0, entry.bytes)),
                    EntryKind::ExtraOriginalFit(n)
                    | EntryKind::ExtraOriginalGpx(n)
                    | EntryKind::ExtraOriginalTcx(n) => Some((n, entry.bytes)),
                    EntryKind::StreamsBin | EntryKind::ActivityFit => None,
                })
                .collect();
            originals.sort_by_key(|(n, _)| *n);
            let originals: Vec<Vec<u8>> = originals.into_iter().map(|(_, file)| file).collect();
            (rows.is_some() || !originals.is_empty())
                .then_some((ride.key, PackedCopy { rows, originals }))
        })
        .collect())
}

#[cfg(test)]
#[path = "pack_restore_tests.rs"]
mod tests;
