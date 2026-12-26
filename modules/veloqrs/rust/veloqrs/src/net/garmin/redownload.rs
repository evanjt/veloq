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
    if !is_activity_fit(&fit) {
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
    /// The activities counted above, each named once.
    pub items: Vec<crate::persistence::job_runs::RunItem>,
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

/// Whether `bytes` is a FIT activity: the header names the format, and a
/// `file_id` that carries a type names an activity. A file with no typed
/// `file_id` is still a FIT file and is read as before.
fn is_activity_fit(bytes: &[u8]) -> bool {
    bytes.get(8..12) == Some(b".FIT")
        && crate::fit::file_type(bytes).is_none_or(|kind| kind == crate::fit::FILE_TYPE_ACTIVITY)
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
        Ok(Some(fit)) if is_activity_fit(&fit) => {
            keep_original(
                conn,
                &owed.activity_id,
                SourceKind::Garmin,
                crate::persistence::originals::format_of(&fit),
                &fit,
                now,
            )?;
            done.kept += 1;
            done.items
                .push(crate::persistence::job_runs::RunItem::activity(
                    crate::persistence::job_runs::RunItemRole::Changed,
                    &owed.activity_id,
                ));
        }
        Ok(_) => {
            crate::persistence::originals::mark_garmin_original_absent(
                conn,
                &owed.activity_id,
                now,
            )?;
            done.refused += 1;
            done.items.push(
                crate::persistence::job_runs::RunItem::activity(
                    crate::persistence::job_runs::RunItemRole::Skipped,
                    &owed.activity_id,
                )
                .with_reason(crate::persistence::job_runs::FfiRunEnd::OutOfReach.token()),
            );
        }
        Err(_) => done.stopped = true,
    }
    Ok(())
}

pub(crate) static BACKFILLING: std::sync::atomic::AtomicBool =
    std::sync::atomic::AtomicBool::new(false);

/// Whether the pass over stored Garmin activities is running.
pub(crate) fn running() -> bool {
    BACKFILLING.load(std::sync::atomic::Ordering::SeqCst)
}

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
    crate::threads::spawn_background("veloq-gmn-orig", move || {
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

/// What the next step of the pass is.
enum Next {
    /// Ask for these.
    Batch(Vec<crate::persistence::originals::OwedGarminOriginal>),
    /// Nothing is owed.
    Done,
    /// The athlete's stop or pause is on.
    Held,
}

use crate::net::original_backfill::{Part, Stopped};

/// Record a pass over `handled` activities as the original files job's run:
/// what it kept, what Garmin holds no file for, what is left and why it ended,
/// `None` for a pass that walked its whole queue.
pub(crate) fn record_pass(
    conn: &Connection,
    handled: u32,
    done: &Backfilled,
    stopped: Option<&Stopped>,
    started_at: i64,
) {
    crate::net::original_backfill::record_part_run(
        conn,
        Part::Garmin,
        handled,
        &crate::net::original_backfill::Applied {
            kept: done.kept,
            absent: done.refused,
            items: done.items.clone(),
        },
        stopped.map(Stopped::end),
        started_at,
    );
}

/// Walk the owed activities in batches until none is owed, a download cannot be
/// made, the athlete stops downloads or the library closes. The engine is taken
/// for the writes alone, never across a request. The run is recorded as the
/// original files job's.
fn run_backfill(install: u64, source: &dyn OriginalSource) {
    let started_at = crate::persistence::attempts::now_ms();
    let mut total = Backfilled::default();
    let mut handled = 0u32;
    let mut first = true;
    let stopped = 'pass: loop {
        let next = crate::persistence::with_persistent_engine_for(install, |engine| {
            if may_ask(&engine.db)? == 0 {
                let held = crate::net::original_backfill::originals_paused(&engine.db)?
                    || crate::net::stream_backfill::current_series_permission(&engine.db)?
                        != crate::net::stream_backfill::SeriesPermission::Granted;
                return Ok((0, if held { Next::Held } else { Next::Done }));
            }
            let mut owed = crate::persistence::originals::garmin_originals_owed(&engine.db)?;
            let owing = u32::try_from(owed.len()).unwrap_or(u32::MAX);
            owed.truncate(PASS_BATCH);
            Ok::<_, rusqlite::Error>((owing, Next::Batch(owed)))
        });
        let batch = match next {
            None => break Some(Stopped::Superseded),
            Some(Err(_)) => break Some(Stopped::Failed),
            Some(Ok((_, Next::Held))) => break Some(Stopped::Paused),
            Some(Ok((_, Next::Done))) => break None,
            Some(Ok((owing, Next::Batch(batch)))) => {
                if first {
                    handled = owing;
                }
                batch
            }
        };
        if batch.is_empty() {
            break None;
        }
        if crate::net::connectivity::is_offline() {
            break Some(Stopped::Offline);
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
                    total.items.extend(done.items);
                    if done.stopped {
                        total.stopped = true;
                        break 'pass Some(Stopped::Offline);
                    }
                }
                Some(Err(e)) => {
                    log::warn!(
                        "[Originals] Garmin original of {} not kept: {e}",
                        owed.activity_id
                    );
                    let full = matches!(
                        crate::net::transport::NetError::storage("keeping a Garmin original", &e),
                        crate::net::transport::NetError::StorageFull(_)
                    );
                    break 'pass Some(if full {
                        Stopped::StorageFull
                    } else {
                        Stopped::Failed
                    });
                }
                None => break 'pass Some(Stopped::Superseded),
            }
        }
    };
    log::info!("[Originals] Garmin pass ended: {total:?}, stopped: {stopped:?}");
    let _ = crate::persistence::with_persistent_engine_for(install, |engine| {
        record_pass(&engine.db, handled, &total, stopped.as_ref(), started_at);
    });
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
