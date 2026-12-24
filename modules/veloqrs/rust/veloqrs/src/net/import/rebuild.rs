//! Rows from a kept original.
//!
//! A ride read from a file or a recording keeps its original in
//! `ride_originals`, and nothing else holds it. When the rows decoded from it
//! are gone (a quarantine that could not read the catalogue carries the
//! originals across and nothing more) the original is decoded again through
//! the same preparation and store an import runs, under the key it was kept
//! under. This module owns that fact: a key in `ride_originals` with no
//! `activity_bodies` row is a ride waiting to be rebuilt.
//!
//! A ride the phone recorded is owed the same when its row is gone and the
//! recording's FIT file is still on disk: the file is read and kept as the
//! ride's original. A rebuilt ride takes back the name, notes and effort the
//! athlete gave its recording, since the file holds none of them.
//!
//! A ride stored before the decoder kept temperature has none, though its
//! original holds it: [`temperature`] reads such an original once and adds the
//! series and the average, and nothing else.
//!
//! A part stored under an older derivation version is written again by
//! [`rederive`] from the kept original or the series as served.
//!
//! A phone recording saved before the save kept its series holds a track and
//! nothing else: [`phone_series`] reads its FIT once and adds the series and
//! clock, on the same thread as the rebuild and after it.
//!
//! A file ride stored at its UTC start, before a zone was inferred for a file
//! that gives none, is given its wall clock by [`zone`], on the same thread
//! after the rebuild.
//!
//! The pass is resumable: a batch asks for the keys after a cursor, so a key
//! that fails is passed over within a run and met again by the next one.

pub(crate) mod phone_series;
pub(crate) mod rederive;
pub(crate) mod temperature;
pub(crate) mod zone;

use crate::net::garmin::ingest::{IngestError, Ingested, Kept, finish_batch, settle};
use crate::persistence::originals::original_of;
use crate::persistence::{PersistentEngine, SourceKind};

/// What one batch did.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct Batch {
    /// Keys whose rows are back.
    pub rebuilt: Vec<String>,
    /// Keys whose original failed its digest or did not decode. Their sources
    /// are let go, so the file can be imported again.
    pub failed: Vec<String>,
    /// The last key looked at, the cursor of the next batch. `None` when the
    /// pass has nothing after the cursor.
    pub last: Option<String>,
}

/// What the pass is owed for one key: where its bytes are.
struct Owed {
    key: String,
    /// The recording's FIT path as stored, for a ride with no kept original.
    recording_file: Option<String>,
}

/// The keys after `after` that no row stands behind, at most `limit`: kept
/// originals, and recordings whose ride is gone and whose file is named.
fn pending(conn: &rusqlite::Connection, after: &str, limit: usize) -> rusqlite::Result<Vec<Owed>> {
    conn.prepare_cached(
        "SELECT key, fit_path FROM (
             SELECT o.activity_id AS key, NULL AS fit_path FROM ride_originals o
             WHERE o.format IN ('fit', 'gpx', 'tcx', 'health')
               AND NOT EXISTS (SELECT 1 FROM activity_bodies b WHERE b.activity_id = o.activity_id)
             UNION
             SELECT r.engine_activity_id, r.fit_path FROM recordings r
             WHERE r.engine_activity_id IS NOT NULL AND r.fit_path <> ''
               AND NOT EXISTS (SELECT 1 FROM activity_bodies b WHERE b.activity_id = r.engine_activity_id)
               AND NOT EXISTS (SELECT 1 FROM ride_originals o WHERE o.activity_id = r.engine_activity_id)
         ) WHERE key > ?1 ORDER BY key LIMIT ?2",
    )?
    .query_map(
        rusqlite::params![after, i64::try_from(limit).unwrap_or(i64::MAX)],
        |r| {
            Ok(Owed {
                key: r.get(0)?,
                recording_file: r.get(1)?,
            })
        },
    )?
    .collect()
}

/// What the athlete gave the ride when it was recorded.
struct Given {
    name: String,
    notes: Option<String>,
    rpe: Option<u32>,
}

fn given_to(conn: &rusqlite::Connection, key: &str) -> Option<Given> {
    conn.query_row(
        "SELECT name, notes, rpe FROM recordings
         WHERE engine_activity_id = ?1 OR id = ?1 ORDER BY id = ?1 DESC LIMIT 1",
        [key],
        |r| {
            Ok(Given {
                name: r.get(0)?,
                notes: r.get(1)?,
                rpe: r.get(2)?,
            })
        },
    )
    .ok()
}

/// Lay what the athlete gave the ride over the body its file decoded to: a
/// file names a ride by its sport and holds no notes or effort.
fn lay_over(raw: &str, given: &Given) -> String {
    let Ok(serde_json::Value::Object(mut body)) = serde_json::from_str(raw) else {
        return raw.to_string();
    };
    if !given.name.trim().is_empty() {
        body.insert("name".into(), given.name.trim().into());
    }
    if let Some(notes) = given
        .notes
        .as_deref()
        .map(str::trim)
        .filter(|n| !n.is_empty())
    {
        body.insert("description".into(), notes.into());
    }
    if let Some(rpe) = given.rpe {
        body.insert("icu_rpe".into(), rpe.into());
    }
    serde_json::Value::Object(body).to_string()
}

/// Let go of what says a file was read, so the file is read again.
fn release_sources(conn: &rusqlite::Connection, key: &str) -> rusqlite::Result<()> {
    conn.execute("DELETE FROM ride_sources WHERE activity_id = ?1", [key])?;
    conn.execute("DELETE FROM import_seen WHERE activity_id = ?1", [key])?;
    Ok(())
}

/// The kept original of `key` that passes its digest, prepared as an import
/// prepares a file: the rows a rebuild stores and a repair restores from.
/// `None` when no original is kept, it fails its digest, or it does not decode.
pub(crate) fn prepared_original(
    conn: &rusqlite::Connection,
    key: &str,
) -> rusqlite::Result<Option<super::Prepared>> {
    let Some(bytes) = original_of(conn, key)? else {
        return Ok(None);
    };
    Ok(prepare_kept(key, &format_of(conn, key), &bytes).ok())
}

/// The format the kept original of `key` is held under, `fit` when none is.
fn format_of(conn: &rusqlite::Connection, key: &str) -> String {
    conn.query_row(
        "SELECT format FROM ride_originals WHERE activity_id = ?1",
        [key],
        |r| r.get(0),
    )
    .unwrap_or_else(|_| "fit".to_string())
}

/// The source the kept original of `key` came from, an imported file when its
/// row names none this build knows.
fn source_of(conn: &rusqlite::Connection, key: &str) -> SourceKind {
    conn.query_row(
        "SELECT source FROM ride_originals WHERE activity_id = ?1",
        [key],
        |r| r.get(0),
    )
    .unwrap_or(SourceKind::Files)
}

/// Prepare the bytes of a kept original of `format`. It stands alone, so no
/// collection index names it. A health session is parsed as a session, never
/// by the FIT decoder.
pub(crate) fn prepare_kept(
    key: &str,
    format: &str,
    bytes: &[u8],
) -> Result<super::Prepared, IngestError> {
    if format == "health" {
        let session: crate::persistence::health_session::HealthSession =
            serde_json::from_slice(bytes).map_err(|e| IngestError::Storage(e.to_string()))?;
        return crate::persistence::health_session::prepare_session(key.to_string(), &session);
    }
    super::prepare_any(key, key, bytes, &super::sidecar::Index::default())
}

/// Decode and store the next batch of originals that have no rows after
/// `after`, and work out what the stored rides owe the library once.
pub fn rebuild_batch(engine: &mut PersistentEngine, after: &str, limit: usize) -> Batch {
    let mut out = Batch::default();
    let keys = pending(&engine.db, after, limit).unwrap_or_else(|e| {
        log::warn!("veloqrs: [rebuild] the kept originals were not listed: {e}");
        Vec::new()
    });
    for owed in keys {
        let key = owed.key;
        out.last = Some(key.clone());
        let (bytes, kept, format) = match &owed.recording_file {
            Some(stored) => {
                let Some(bytes) = crate::net::upload_recording::recording_file(stored)
                    .and_then(|path| std::fs::read(path).ok())
                else {
                    // No file, or the documents directory is not known yet:
                    // the ride is owed again at the next launch.
                    continue;
                };
                (
                    bytes,
                    Kept::Table {
                        source: SourceKind::Phone,
                    },
                    "fit".to_string(),
                )
            }
            None => match original_of(&engine.db, &key) {
                Ok(Some(bytes)) => (
                    bytes,
                    Kept::Nowhere {
                        source: source_of(&engine.db, &key),
                    },
                    format_of(&engine.db, &key),
                ),
                _ => {
                    out.failed.push(key.clone());
                    if let Err(e) = release_sources(&engine.db, &key) {
                        log::warn!("veloqrs: [rebuild] sources of {key} not released: {e}");
                    }
                    continue;
                }
            },
        };
        let mut prepared = prepare_kept(&key, &format, &bytes);
        if let (Ok(prepared), Some(given)) = (prepared.as_mut(), given_to(&engine.db, &key)) {
            prepared.body.raw = lay_over(&prepared.body.raw, &given);
        }
        match settle(engine, &key, kept, &bytes, prepared) {
            Ok(Ingested::Stored { .. }) => out.rebuilt.push(key),
            Ok(_) => {}
            Err(IngestError::Fit(_) | IngestError::Undecodable(_) | IngestError::Storage(_)) => {
                out.failed.push(key.clone());
                if let Err(e) = release_sources(&engine.db, &key) {
                    log::warn!("veloqrs: [rebuild] sources of {key} not released: {e}");
                }
            }
            Err(_) => out.failed.push(key),
        }
    }
    if !out.rebuilt.is_empty() {
        finish_batch(engine, &out.rebuilt);
    }
    out
}

/// Every batch from the start, summed, under one hold of the engine.
#[cfg(test)]
pub(crate) fn rebuild_all(engine: &mut PersistentEngine, limit: usize) -> Batch {
    let mut total = Batch::default();
    let mut after = String::new();
    loop {
        let batch = rebuild_batch(engine, &after, limit);
        let Some(last) = batch.last else { break };
        total.rebuilt.extend(batch.rebuilt);
        total.failed.extend(batch.failed);
        after = last;
    }
    total.last = Some(after).filter(|a| !a.is_empty());
    total
}

/// Originals per engine hold, so a launch with thousands of them does not
/// hold the engine for the whole pass.
const BATCH: usize = 25;

static RUNNING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// The keys the pass can rebuild now: no row stands behind them and their
/// bytes are held.
pub(crate) fn owed_keys(conn: &rusqlite::Connection) -> rusqlite::Result<Vec<String>> {
    let mut keys = Vec::new();
    let mut after = String::new();
    loop {
        let page = pending(conn, &after, 500)?;
        let Some(last) = page.last().map(|o| o.key.clone()) else {
            return Ok(keys);
        };
        keys.extend(
            page.into_iter()
                .filter(|o| {
                    o.recording_file.as_deref().is_none_or(|stored| {
                        crate::net::upload_recording::recording_file(stored)
                            .is_some_and(|p| p.is_file())
                    })
                })
                .map(|o| o.key),
        );
        after = last;
    }
}

/// The rides the thread owes: those to rebuild, and the recordings owed the
/// series their file holds.
fn owed_count(conn: &rusqlite::Connection) -> rusqlite::Result<i64> {
    Ok(owed_keys(conn)?.len() as i64 + phone_series::owed_count(conn)? + zone::owed_count(conn)?)
}

/// Rebuild the rides owed on a thread of its own, a batch at a time, then
/// give the recordings saved with no series the ones their files hold. It
/// reads only what is stored, so it needs no credential; an empty queue costs
/// one query and no thread, so it is safe to ask at every open.
pub fn start_backfill() -> crate::persistence::start::FfiStartOutcome {
    use crate::persistence::start::FfiStartOutcome;
    match crate::error::with_reader(owed_count) {
        Ok(Ok(0)) => return FfiStartOutcome::NotOwed,
        Ok(Ok(_)) => {}
        _ => return FfiStartOutcome::NotReady,
    }
    let Some(slot) = crate::threads::JobSlot::claim(&RUNNING) else {
        return FfiStartOutcome::Busy;
    };
    let install = crate::persistence::engine_install();
    crate::threads::spawn_named("veloq-rebuild", move || {
        let _slot = slot;
        let mut after = String::new();
        let mut rebuilt = false;
        while let Some(batch) = crate::persistence::with_persistent_engine_for(install, |engine| {
            rebuild_batch(engine, &after, BATCH)
        }) {
            rebuilt |= !batch.rebuilt.is_empty();
            let Some(last) = batch.last else { break };
            after = last;
            std::thread::yield_now();
        }
        // After the rebuild, which stores a rebuilt recording with its series.
        let mut after = String::new();
        while let Some(batch) = crate::persistence::with_persistent_engine_for(install, |engine| {
            phone_series::phone_series_batch(engine, &after, BATCH)
        }) {
            rebuilt |= !batch.added.is_empty();
            let Some(last) = batch.last else { break };
            after = last;
            std::thread::yield_now();
        }
        let mut after = String::new();
        while let Some(batch) = crate::persistence::with_persistent_engine_for(install, |engine| {
            zone::zone_batch(engine, &after, BATCH)
        }) {
            rebuilt |= !batch.rezoned.is_empty();
            let Some(last) = batch.last else { break };
            after = last;
            std::thread::yield_now();
        }
        if rebuilt {
            crate::observer::notify(crate::observer::Announcement::ActivitiesStored);
        }
    });
    FfiStartOutcome::Started
}

pub use rederive::start_pass as start_rederive_pass;
pub use temperature::start_backfill as start_temperature_backfill;

#[cfg(test)]
#[path = "rebuild/tests.rs"]
mod tests;
