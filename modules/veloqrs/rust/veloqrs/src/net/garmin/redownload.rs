//! Fetching a damaged kept original from Garmin again.
//!
//! A kept original whose body no longer matches its digest reads as absent.
//! When the ride came from Garmin, Garmin serves the file again, so it is
//! downloaded and stored through [`keep_original`] under the row's own key. A
//! ride from a source that does not serve originals, or a download Garmin
//! refuses or answers with something that is not a FIT file, leaves the ride as
//! it was and says so. A download that could not be made at all is told apart
//! from those, since only a refusal says Garmin holds nothing to fetch.

use crate::persistence::SourceKind;
use crate::persistence::originals::{keep_original, original_of};
use crate::persistence::ride_sources::garmin_id_of;
use rusqlite::{Connection, OptionalExtension, params};

/// Where the original of a Garmin activity can be had again.
pub trait OriginalSource {
    /// The original FIT of `garmin_id`, `Ok(None)` when Garmin holds none.
    ///
    /// # Errors
    ///
    /// Fails with the reason when the download cannot be made.
    fn original(&self, garmin_id: i64) -> Result<Option<Vec<u8>>, String>;
}

/// What a read of a ride's original found.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Redownloaded {
    /// The original reads, or none is kept: nothing was done.
    Intact,
    /// The damaged original was replaced by a fresh download.
    Downloaded,
    /// The ride's source does not serve originals: the next step owns it.
    NotServed,
    /// Garmin answered that it holds no file, or sent something that is not
    /// one: the ride is unchanged and asking again will not help.
    Refused(String),
    /// The download could not be made (no key, no network, a rate limit or a
    /// server error): the ride is unchanged and Garmin may still hold the file.
    Unavailable(String),
}

/// Replace the damaged original of `key` with a fresh download from `source`.
///
/// # Errors
///
/// Fails when the library cannot be read or written.
pub fn redownload_original(
    conn: &Connection,
    key: &str,
    source: &dyn OriginalSource,
    now: i64,
) -> rusqlite::Result<Redownloaded> {
    let row = conn
        .prepare_cached("SELECT format FROM ride_originals WHERE activity_id = ?1")?
        .query_row(params![key], |r| r.get::<_, String>(0))
        .optional()?;
    let Some(format) = row else {
        return Ok(Redownloaded::Intact);
    };
    if original_of(conn, key)?.is_some() {
        return Ok(Redownloaded::Intact);
    }
    let Some(garmin_id) = garmin_id_of(conn, key) else {
        return Ok(Redownloaded::NotServed);
    };
    let fit = match source.original(garmin_id) {
        Ok(Some(fit)) => fit,
        Ok(None) => return Ok(Redownloaded::Refused("Garmin holds no FIT original".into())),
        Err(reason) => return Ok(Redownloaded::Unavailable(reason)),
    };
    if crate::fit::file_type(&fit).is_none() {
        return Ok(Redownloaded::Refused(
            "the download is not a FIT file".into(),
        ));
    }
    keep_original(conn, key, SourceKind::Garmin, &format, &fit, now)?;
    Ok(Redownloaded::Downloaded)
}

/// What one backfill pass did.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct Backfilled {
    /// Originals kept.
    pub kept: u32,
    /// Activities Garmin refused to serve, marked so they are not asked again.
    pub refused: u32,
    /// Whether the pass stopped at a download that could not be made.
    pub stopped: bool,
}

/// Ask `source` for the original of each stored Garmin activity that keeps
/// none, at most `limit` of them, newest first.
///
/// A file is kept under the Garmin source. An answer that holds no file, or one
/// that is not a FIT file, marks the activity so it is not asked for again. A
/// download that could not be made marks nothing and ends the pass, since the
/// next request would meet the same wall and the activity is still owed.
///
/// # Errors
///
/// Fails when the library cannot be read or written.
pub fn backfill_owed(
    conn: &Connection,
    source: &dyn OriginalSource,
    limit: usize,
    now: i64,
) -> rusqlite::Result<Backfilled> {
    let mut done = Backfilled::default();
    for owed in crate::persistence::originals::garmin_originals_owed(conn)?
        .into_iter()
        .take(limit)
    {
        settle_answer(conn, &owed, source.original(owed.garmin_id), now, &mut done)?;
        if done.stopped {
            break;
        }
    }
    Ok(done)
}

/// Keep, mark or leave `owed` by what Garmin answered, and count it in `done`.
fn settle_answer(
    conn: &Connection,
    owed: &crate::persistence::originals::OwedGarminOriginal,
    answer: Result<Option<Vec<u8>>, String>,
    now: i64,
    done: &mut Backfilled,
) -> rusqlite::Result<()> {
    match answer {
        Ok(Some(fit)) if crate::fit::file_type(&fit).is_some() => {
            keep_original(
                conn,
                &owed.activity_id,
                SourceKind::Garmin,
                crate::persistence::originals::format_of(&fit),
                &fit,
                now,
            )?;
            done.kept += 1;
        }
        Ok(_) => {
            crate::persistence::originals::mark_original_absent(conn, &owed.activity_id, now)?;
            done.refused += 1;
        }
        Err(_) => done.stopped = true,
    }
    Ok(())
}

static BACKFILLING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// Stored activities asked for between two pauses.
const PASS_BATCH: usize = 20;

/// Start the pass over the stored Garmin activities that keep no original, in
/// the background, when some are owed, the Garmin key is connected, the network
/// is up and the athlete has not stopped downloads. Every request draws through
/// the Garmin lane, so the connector's own budget bounds the pace, and the pass
/// pauses between batches as the intervals.icu one does. Answers whether a pass
/// was started.
pub fn autostart_backfill() -> bool {
    use std::sync::atomic::Ordering;
    if BACKFILLING.load(Ordering::SeqCst)
        || crate::net::connectivity::is_offline()
        || crate::net::garmin_key::GARMIN_KEY.client().is_none()
    {
        return false;
    }
    let Ok(Ok(owed)) = crate::error::with_reader(may_ask) else {
        return false;
    };
    if owed == 0 {
        return false;
    }
    let Some(slot) = crate::threads::JobSlot::claim(&BACKFILLING) else {
        return false;
    };
    let install = crate::persistence::engine_install();
    crate::threads::spawn_background("veloq-garmin-originals", move || {
        let _slot = slot;
        run_backfill(install, &Live);
    });
    true
}

/// How many originals are owed when the athlete's stop is not on, else none.
fn may_ask(conn: &Connection) -> rusqlite::Result<u64> {
    use crate::net::stream_backfill::SeriesPermission;
    let granted = crate::net::stream_backfill::current_series_permission(conn)?
        == SeriesPermission::Granted
        && !crate::net::original_backfill::originals_paused(conn)?;
    if granted {
        crate::persistence::originals::garmin_originals_owed_count(conn)
    } else {
        Ok(0)
    }
}

/// Walk the owed activities in batches until none is owed, a download cannot be
/// made, the athlete stops downloads or the library closes. The engine is taken
/// for the writes alone, never across a request.
fn run_backfill(install: u64, source: &dyn OriginalSource) {
    let mut total = Backfilled::default();
    let mut first = true;
    loop {
        let Some(Ok(batch)) = crate::persistence::with_persistent_engine_for(install, |engine| {
            if may_ask(&engine.db)? == 0 {
                return Ok(Vec::new());
            }
            let mut owed = crate::persistence::originals::garmin_originals_owed(&engine.db)?;
            owed.truncate(PASS_BATCH);
            Ok::<_, rusqlite::Error>(owed)
        }) else {
            break;
        };
        if batch.is_empty() || crate::net::connectivity::is_offline() {
            break;
        }
        if !first {
            crate::net::pacing::pause();
        }
        first = false;
        for owed in &batch {
            let answer = source.original(owed.garmin_id);
            let settled = crate::persistence::with_persistent_engine_for(install, |engine| {
                let mut done = Backfilled::default();
                settle_answer(
                    &engine.db,
                    owed,
                    answer,
                    crate::persistence::attempts::now_ms() / 1000,
                    &mut done,
                )
                .map(|()| done)
            });
            match settled {
                Some(Ok(done)) => {
                    total.kept += done.kept;
                    total.refused += done.refused;
                    if done.stopped {
                        log::info!("[Originals] Garmin pass stopped: {total:?}");
                        return;
                    }
                }
                Some(Err(e)) => {
                    log::warn!(
                        "[Originals] Garmin original of {} not kept: {e}",
                        owed.activity_id
                    );
                    return;
                }
                None => return,
            }
        }
    }
    log::info!("[Originals] Garmin pass ended: {total:?}");
}

/// The Garmin key the app holds, drawing through the shared governor.
pub struct Live;

impl OriginalSource for Live {
    fn original(&self, garmin_id: i64) -> Result<Option<Vec<u8>>, String> {
        let client = crate::net::garmin_key::GARMIN_KEY
            .client()
            .ok_or_else(|| "no Garmin key is connected".to_string())?;
        crate::runtime::block_on(async move {
            let (tx, rx) = tokio::sync::oneshot::channel();
            crate::runtime::spawn(async move {
                let _ = tx.send(client.download_original(garmin_id, super::dispatch()).await);
            });
            rx.await
        })
        .map_err(|_| "the download ended without reporting".to_string())?
        .map_err(|e| e.to_string())
    }
}

#[cfg(test)]
#[path = "redownload_tests.rs"]
mod tests;
