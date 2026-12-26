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
use super::pack::{
    EntryKind, Manifest, Month, Pack, PackRide, pack_month, pack_name, read_manifest, read_pack,
};
use super::ride_bytes::{PackedRide, Restored, RowsError, restore_packed_ride, unpack_rows};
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
    /// Set when the pack does not match the manifest's listing of its object.
    /// Its rides are stored all the same, since each one authenticates alone.
    pub shortfall: Option<PackShortfall>,
}

/// A pack that disagrees with the manifest's listing of its object: another
/// month, another length, other rides, or no listing under its name at all.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[uniffi(name = "FfiPackShortfall")]
#[serde(rename_all = "camelCase")]
pub struct PackShortfall {
    /// Rides the listing names for the object, zero when it names none.
    pub listed: u32,
    /// Rides the pack holds.
    pub found: u32,
}

/// The manifest a fetched pack is checked against, and the name the pack was
/// fetched under, which is the object the listing names it by.
#[derive(Debug, Clone, Copy)]
pub struct Listing<'a> {
    pub manifest: &'a Manifest,
    pub name: &'a str,
}

/// An object a carrier lists, by name and length.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiListedObject")]
pub struct ListedObject {
    pub name: String,
    /// The object's length in bytes.
    pub bytes: f64,
}

/// The offer for a carrier that holds this library's packs and no manifest:
/// each pack named by its object name, the month read from that name and the
/// length the carrier lists. The rides are the manifest's to count, so none
/// is counted here. Another library's objects are left out.
#[must_use]
pub fn pack_offer_from_listing(listed: &[ListedObject], key_id: &[u8; KEY_ID_LEN]) -> PackOffer {
    let mut packs: Vec<(Month, OfferedPack)> = listed
        .iter()
        .filter_map(|object| {
            let month = pack_month(key_id, &object.name)?;
            Some((
                month,
                OfferedPack {
                    name: object.name.clone(),
                    month: month.to_string(),
                    bytes: object.bytes,
                    rides: 0,
                },
            ))
        })
        .collect();
    packs.sort_by_key(|(month, _)| std::cmp::Reverse(*month));
    let packs: Vec<OfferedPack> = packs.into_iter().map(|(_, pack)| pack).collect();
    PackOffer {
        rides: 0,
        bytes: packs.iter().map(|pack| pack.bytes).sum(),
        packs,
        activity: None,
    }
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
    /// Rides the library holds no row of and records removing itself. A ride
    /// with no row and no such record may never have been held, and is held
    /// back.
    pub gone: Vec<String>,
    /// Rides with a part owed a repair or marked lost, or whose kept original
    /// is lost, or that have no row and no record of a removal here: a sealed
    /// pack may hold the only whole copy.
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
    let mut removed = conn
        .prepare_cached("SELECT EXISTS (SELECT 1 FROM removed_rides WHERE activity_id = ?1)")
        .map_err(sql)?;
    let mut holds = RideHolds::default();
    let keys: BTreeSet<&String> = keys.iter().collect();
    for key in keys {
        // A key a merge took stands for the ride it joined.
        let stands = crate::persistence::ride_sources::merged_into(conn, key)
            .map_err(sql)?
            .unwrap_or_else(|| key.clone());
        if owing.contains(&stands) || lost.contains(&stands) {
            holds.held_back.push(key.clone());
        } else if !held
            .query_row([&stands], |row| row.get::<_, bool>(0))
            .map_err(sql)?
        {
            let removed_here = removed
                .query_row([&stands], |row| row.get::<_, bool>(0))
                .map_err(sql)?;
            if removed_here {
                holds.gone.push(key.clone());
            } else {
                holds.held_back.push(key.clone());
            }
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

/// Why storing a pack or one of its rides failed. A pack this build cannot
/// read is the pack's own fault, and a failure of the library's storage, a
/// full or busy or closed database, is this phone's and says nothing of the
/// pack.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum StoreFailure {
    /// The bytes are not a pack this build reads, or the key does not
    /// authenticate them.
    Unreadable(String),
    /// The library could not take the write.
    Storage(String),
}

impl std::fmt::Display for StoreFailure {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Unreadable(msg) | Self::Storage(msg) => f.write_str(msg),
        }
    }
}

/// A ride refused for what it carries, as against one the library failed to
/// write.
pub(crate) enum RideFailure {
    Refused(String),
    Storage(String),
}

impl From<String> for RideFailure {
    fn from(msg: String) -> Self {
        Self::Refused(msg)
    }
}

pub(crate) fn store_ride(conn: &Connection, ride: &PackRide) -> Result<bool, String> {
    store_ride_classified(conn, ride).map_err(|failure| match failure {
        RideFailure::Refused(msg) | RideFailure::Storage(msg) => msg,
    })
}

/// [`store_ride`] that tells a ride refused for what it carries from one the
/// library could not write.
pub(crate) fn store_ride_classified(
    conn: &Connection,
    ride: &PackRide,
) -> Result<bool, RideFailure> {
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
    let extra_sources = match source {
        Some(source) => extras_sources(ride, source)?,
        None => Vec::new(),
    };
    let restored = restore_packed_ride(conn, &packed).map_err(|e| match e {
        RowsError::Sql(msg) => RideFailure::Storage(msg),
        other => RideFailure::Refused(other.to_string()),
    })?;
    let key = restored.key(&ride.key).to_string();
    let stored = restored == Restored::Stored;
    // A ride the library already holds gets the packed original back when the
    // row it joined holds none, so a ride synced again before the restore
    // loses nothing.
    let owed = stored
        || crate::persistence::originals::original_of(conn, &key)
            .map_err(|e| RideFailure::Storage(e.to_string()))?
            .is_none();
    if let (Some(original), Some(source)) = (original, source) {
        let format = original.kind.original_format().unwrap_or("fit");
        let kept_at = ride
            .kept_at
            .unwrap_or_else(|| chrono::Utc::now().timestamp());
        if owed {
            keep_fuller(conn, &key, source, format, &original.bytes, kept_at)
                .map_err(|e| RideFailure::Storage(e.to_string()))?;
            if format == "fit" {
                keep_file_thresholds(conn, &key, source, &original.bytes);
            }
        }
        // The row's own original stays the original. Every other file the
        // pack holds is offered beside it, so a restore over a ride the
        // library already holds loses none of the athlete's files.
        let held = crate::persistence::originals::original_of(conn, &key)
            .map_err(|e| RideFailure::Storage(e.to_string()))?;
        if !owed && held.as_deref() != Some(original.bytes.as_slice()) {
            set_aside(conn, &key, source, format, &original.bytes, kept_at)
                .map_err(|e| RideFailure::Storage(e.to_string()))?;
        }
        for ((extra, format), held_from) in ride
            .entries
            .iter()
            .filter_map(|entry| Some((entry, entry.kind.extra_original()?.1)))
            .zip(extra_sources)
        {
            if held.as_deref() == Some(extra.bytes.as_slice()) {
                continue;
            }
            set_aside(
                conn,
                &key,
                held_from,
                format_of_file(format, &extra.bytes),
                &extra.bytes,
                kept_at,
            )
            .map_err(|e| RideFailure::Storage(e.to_string()))?;
        }
    }
    crate::persistence::ride_identity::settle_multisport(conn, &key)
        .map_err(|e| RideFailure::Storage(e.to_string()))?;
    Ok(stored)
}

/// The format a file beside a ride's original is kept under. A pack written
/// before health files had an entry name of their own holds one as a FIT entry,
/// so a file named for a FIT that carries no FIT header and reads as a health
/// session is a health file.
fn format_of_file(named: &'static str, bytes: &[u8]) -> &'static str {
    if named == "fit"
        && bytes.get(8..12) != Some(b".FIT".as_slice())
        && serde_json::from_slice::<crate::persistence::health_session::HealthSession>(bytes)
            .is_ok()
    {
        return "health";
    }
    named
}

/// The source each file beside a packed ride's original was kept from, in the
/// order the pack lists them. An entry names its own, and one that does not, as
/// a pack written before entries did not, is read from the file: a recording
/// the phone wrote is the phone's, and any other is the ride's `source`.
fn extras_sources(
    ride: &PackRide,
    source: crate::persistence::SourceKind,
) -> Result<Vec<crate::persistence::SourceKind>, String> {
    ride.entries
        .iter()
        .filter(|entry| entry.kind.extra_original().is_some())
        .map(|entry| match &entry.source {
            Some(word) => crate::persistence::SourceKind::parse_any(word).ok_or_else(|| {
                format!(
                    "{} keeps a file from the source {word}, which this build does not know",
                    ride.key
                )
            }),
            None => Ok(source_read_from(&entry.bytes).unwrap_or(source)),
        })
        .collect()
}

/// The source a file says it came from by its own content: the phone, for a
/// FIT this app wrote, and nothing for any other file.
fn source_read_from(bytes: &[u8]) -> Option<crate::persistence::SourceKind> {
    let device = crate::fit::inspect(bytes).ok()?.device?;
    (device == "manufacturer 255" || device.starts_with("manufacturer 255 "))
        .then_some(crate::persistence::SourceKind::Phone)
}

/// Read the athlete's thresholds out of a restored ride's original, as its
/// first import did, so a library brought back from its packs scores against
/// the figures its files carry. A file that does not decode, or carries none,
/// keeps nothing, and the ride is stored either way.
fn keep_file_thresholds(
    conn: &Connection,
    key: &str,
    holder: crate::persistence::SourceKind,
    original: &[u8],
) {
    // A removed source's figures were forgotten on purpose, and its kept
    // originals must not bring them back.
    let figure_source = crate::persistence::fitness::sport_settings::file_figure_source(holder);
    if crate::persistence::library_sources::is_removed(conn, figure_source).unwrap_or(false) {
        return;
    }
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
            conn, holder, &sport, at, &found,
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
/// [`StoreFailure::Unreadable`], writing nothing, when the bytes are not a pack
/// this build reads or the key does not authenticate them, and
/// [`StoreFailure::Storage`] when the library could not take a ride or what is
/// derived from them.
pub fn import_pack(conn: &Connection, bytes: &[u8], dek: &Dek) -> Result<PackImport, StoreFailure> {
    import_pack_until(conn, bytes, dek, None, &|| false)
}

/// [`import_pack`] that checks the pack against `listing` when one is given,
/// and asks `stop` before each ride, keeping the rides stored so far and what
/// they derive when it answers true.
///
/// # Errors
///
/// As [`import_pack`].
pub fn import_pack_until(
    conn: &Connection,
    bytes: &[u8],
    dek: &Dek,
    listing: Option<Listing<'_>>,
    stop: &dyn Fn() -> bool,
) -> Result<PackImport, StoreFailure> {
    let pack = read_pack(bytes, dek).map_err(|e| StoreFailure::Unreadable(e.to_string()))?;
    let shortfall = listing.and_then(|listing| shortfall_of(listing, &pack, bytes.len() as u64));
    // The rows restored here can bring bodies kept under an older codec.
    if let Err(e) = crate::persistence::originals::clear_reencode_stamp(conn) {
        log::warn!("[Restore] clearing the re-encode stamp failed: {e}");
    }
    let stored = store_rides(conn, &pack, stop)?;
    let done = PackImport {
        shortfall,
        ..stored
    };
    derive_restored(conn, done.stored, stop).map_err(StoreFailure::Storage)?;
    Ok(done)
}

/// Where a pack stands against the listing of its object, when it does not
/// match. The listing is found by the name the pack was fetched under.
fn shortfall_of(listing: Listing<'_>, pack: &Pack, byte_len: u64) -> Option<PackShortfall> {
    let found = u32::try_from(pack.rides.len()).unwrap_or(u32::MAX);
    let Some(entry) = listing
        .manifest
        .packs
        .iter()
        .find(|entry| entry.name == listing.name)
    else {
        return Some(PackShortfall { listed: 0, found });
    };
    entry
        .verify_pack(pack, byte_len)
        .err()
        .map(|_| PackShortfall {
            listed: entry.rides,
            found,
        })
}

/// Store the rides of one sealed pack and derive nothing, for a caller that
/// stores several packs and derives once after the last. `stop` is asked
/// before each ride, and the rides after the one it answers true for are left
/// unstored, so a wipe of the library ends the pack at a ride boundary.
///
/// # Errors
///
/// [`StoreFailure::Unreadable`], writing nothing, when the bytes are not a pack
/// this build reads or the key does not authenticate them, and
/// [`StoreFailure::Storage`] at the first ride the library could not write, so
/// a full or busy database is not counted as rides this build refused.
pub(crate) fn store_pack_until(
    conn: &Connection,
    bytes: &[u8],
    dek: &Dek,
    stop: &dyn Fn() -> bool,
) -> Result<PackImport, StoreFailure> {
    let pack = read_pack(bytes, dek).map_err(|e| StoreFailure::Unreadable(e.to_string()))?;
    store_rides(conn, &pack, stop)
}

/// Store each ride of an opened pack, counting what each did.
///
/// # Errors
///
/// [`StoreFailure::Storage`] at the first ride the library could not write.
fn store_rides(
    conn: &Connection,
    pack: &Pack,
    stop: &dyn Fn() -> bool,
) -> Result<PackImport, StoreFailure> {
    let mut done = PackImport::default();
    for ride in &pack.rides {
        if stop() {
            break;
        }
        match store_ride_guarded(conn, ride, stop) {
            Ok(Some(true)) => done.stored += 1,
            Ok(Some(false)) => done.skipped += 1,
            // The library moved between the check above and the write.
            Ok(None) => break,
            Err(RideFailure::Refused(why)) => {
                log::warn!("veloqrs: [pack_restore] {} refused: {why}", ride.key);
                done.refused += 1;
            }
            Err(RideFailure::Storage(why)) => return Err(StoreFailure::Storage(why)),
        }
    }
    Ok(done)
}

/// [`store_ride_classified`] as one guarded write: under the suspension hold
/// and the lifecycle lock, in one transaction, and only while `stop` answers
/// false inside it. `None` means the library moved and nothing was written.
/// A wipe that committed after the caller's own check is refused here, which
/// the check alone cannot do because this write waits on the wipe's lock.
pub(crate) fn store_ride_guarded(
    conn: &Connection,
    ride: &PackRide,
    stop: &dyn Fn() -> bool,
) -> Result<Option<bool>, RideFailure> {
    use crate::persistence::guarded_write::{Guarded, Refused, guarded_txn};
    match guarded_txn(conn, stop, || store_ride_classified(conn, ride)) {
        Ok(stored) => Ok(Some(stored)),
        Err(Guarded::Refused(Refused::Moved)) => Ok(None),
        Err(Guarded::Refused(Refused::Suspended)) => {
            Err(RideFailure::Storage("the engine is suspended".to_string()))
        }
        Err(Guarded::Sql(error)) => Err(RideFailure::Storage(error.to_string())),
        Err(Guarded::Failed(failure)) => Err(failure),
    }
}

/// Build what a restore derives from the rides it stored: what gave each part
/// of a ride packed before its parts were named, their metrics, the
/// exercise usage, the curves worked out from their streams in a
/// library with no account, and the signatures and map lines, which no pack or
/// archive carries. The signatures are built here so the next load finds ones
/// no route holds and owes the regroup that forms the routes. An interrupted restore
/// that stored nothing this time may have left bodies from the last one without
/// their rows, so the metrics fill does not wait on a count.
///
/// # Errors
///
/// Fails when a derived table cannot be written.
pub(crate) fn derive_restored(
    conn: &Connection,
    stored: u32,
    stop: &dyn Fn() -> bool,
) -> Result<(), String> {
    use crate::persistence::{fitness, ride_parts, routes};
    type Step<'a> = &'a dyn Fn() -> Result<(), String>;
    let steps: [(bool, Step); 5] = [
        (true, &|| {
            ride_parts::fill_missing(conn)
                .map(|_| ())
                .map_err(|e| e.to_string())
        }),
        (true, &|| {
            fitness::fill_missing_metrics(conn)
                .map(|_| ())
                .map_err(|e| e.to_string())
        }),
        (true, &|| {
            crate::persistence::wellness_store::resolve_all(conn)
                .map(|_| ())
                .map_err(|e| e.to_string())
        }),
        (stored > 0, &|| {
            crate::persistence::exercise_usage::rebuild_all(conn)
                .map(|_| ())
                .map_err(|e| e.to_string())
        }),
        (true, &|| {
            fitness::curves_local::fold_restored(
                conn,
                crate::persistence::streams::wall_now_seconds(),
            )
            .map(|_| ())
            .map_err(|e| e.to_string())
        }),
    ];
    for (due, step) in steps {
        if due && !guarded_piece(conn, stop, step)? {
            return Ok(());
        }
    }
    let config =
        crate::persistence::settings::match_config_from(conn).map_err(|e| e.to_string())?;
    // One write per activity, so no hold outlasts a suspension's deadline.
    for id in routes::ids_missing_signatures(conn).map_err(|e| e.to_string())? {
        let built = guarded_piece(conn, stop, || {
            routes::build_signature(conn, &id, &config)
                .map(|_| ())
                .map_err(|e| e.to_string())
        })?;
        if !built {
            return Ok(());
        }
    }
    guarded_piece(conn, stop, || {
        crate::persistence::activity_lines::backfill(conn)
            .map(|_| ())
            .map_err(|e| e.to_string())
    })?;
    Ok(())
}

/// One piece of what a restore derives, as a guarded write of its own. False
/// when the library moved first, so the pieces after it are not run.
pub(crate) fn guarded_piece(
    conn: &Connection,
    stop: &dyn Fn() -> bool,
    write: impl FnOnce() -> Result<(), String>,
) -> Result<bool, String> {
    use crate::persistence::guarded_write::{Guarded, Refused, guarded_txn};
    match guarded_txn(conn, stop, write) {
        Ok(()) => Ok(true),
        Err(Guarded::Refused(Refused::Moved)) => Ok(false),
        Err(Guarded::Refused(Refused::Suspended)) => Err("the engine is suspended".to_string()),
        Err(Guarded::Sql(error)) => Err(error.to_string()),
        Err(Guarded::Failed(why)) => Err(why),
    }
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
                    | EntryKind::ExtraOriginalTcx(n)
                    | EntryKind::ExtraOriginalHealth(n) => Some((n, entry.bytes)),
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
