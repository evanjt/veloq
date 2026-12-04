//! Bringing a library's rides back from the sealed packs a carrier holds.
//!
//! The manifest says what a restore would fetch, [`read_pack_offer`] turns it
//! into the count and size the athlete sees before anything moves, and
//! [`import_pack`] stores one fetched pack's rides. A ride is stored through
//! [`store_packed_ride`] under the key it was packed with, so a restore that
//! stops and runs again finishes the library and duplicates nothing.

use rusqlite::Connection;

use super::Dek;
use super::pack::{EntryKind, Month, PackRide, read_manifest, read_pack};
use super::ride_bytes::{store_packed_ride, unpack_rows};
use crate::persistence::originals::keep_original;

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

/// What a restore would fetch: every pack the manifest lists, newest month
/// first, and their totals.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[uniffi(name = "FfiPackOffer")]
#[serde(rename_all = "camelCase")]
pub struct PackOffer {
    pub packs: Vec<OfferedPack>,
    pub rides: u32,
    pub bytes: f64,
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
    Ok(PackOffer {
        rides: packs.iter().map(|pack| pack.rides).sum(),
        bytes: packs.iter().map(|pack| pack.bytes).sum(),
        packs,
    })
}

pub(crate) fn store_ride(conn: &Connection, ride: &PackRide) -> Result<bool, String> {
    let rows = ride
        .entries
        .iter()
        .find(|entry| entry.kind == EntryKind::StreamsBin)
        .ok_or_else(|| format!("{} carries no rows", ride.key))?;
    let packed = unpack_rows(&rows.bytes).map_err(|e| e.to_string())?;
    if packed.key != ride.key {
        return Err(format!("{} holds the rows of {}", ride.key, packed.key));
    }
    let stored = store_packed_ride(conn, &packed).map_err(|e| e.to_string())?;
    if stored
        && let Some(original) = ride
            .entries
            .iter()
            .find(|entry| entry.kind == EntryKind::OriginalFit)
    {
        keep_original(
            conn,
            &ride.key,
            &ride.source,
            "fit",
            &original.bytes,
            chrono::Utc::now().timestamp(),
        )
        .map_err(|e| e.to_string())?;
    }
    Ok(stored)
}

/// Store the rides of one sealed pack. A ride the library holds is skipped and
/// a ride this build cannot read is counted as refused, so the rest of the
/// pack still lands.
///
/// # Errors
///
/// Fails, writing nothing, when the bytes are not a pack this build reads or
/// the key does not authenticate them.
pub fn import_pack(conn: &Connection, bytes: &[u8], dek: &Dek) -> Result<PackImport, String> {
    let pack = read_pack(bytes, dek).map_err(|e| e.to_string())?;
    let mut done = PackImport::default();
    for ride in &pack.rides {
        match store_ride(conn, ride) {
            Ok(true) => done.stored += 1,
            Ok(false) => done.skipped += 1,
            Err(_) => done.refused += 1,
        }
    }
    Ok(done)
}

#[cfg(test)]
#[path = "pack_restore_tests.rs"]
mod tests;
