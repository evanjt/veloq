//! The temperature a kept original carries, for a ride stored before the
//! decoder kept it.
//!
//! A ride whose stored parts were read from its kept original is owed one look
//! at that original: when it holds temperature, the `temp` series is written
//! in the index the ride's other series use, the body's `stream_types` names
//! it, and the body's `average_temp` is set when the body has none. No other
//! series, the track and no other body key are written, so a body
//! intervals.icu served keeps every figure it has. Each ride is marked once
//! looked at, so a file with no temperature is decoded once.

use crate::net::import::repair::parts_from_original;
use crate::persistence::PersistentEngine;
use crate::persistence::job_runs::{
    BackgroundJob, FfiRunEnd, JobRun, RunItem, RunItemRole, RunOutcome, record_job_run_items,
};
use rusqlite::{Connection, OptionalExtension, params};

/// The series the pass adds.
const TEMP: &str = "temp";

/// What one batch did.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct Batch {
    /// Rides that gained their temperature.
    pub added: Vec<String>,
    /// Originals decoded, whether or not they held temperature.
    pub decoded: u32,
    /// Rides looked at and left as they were.
    pub unchanged: u32,
    /// Rides a storage error left owed, which the next run meets again.
    pub failed: u32,
    /// The rides counted in `failed`.
    pub failed_keys: Vec<String>,
    /// The last key looked at, the cursor of the next batch.
    pub last: Option<String>,
}

/// The rides after `after` with a body and a kept original that have not been
/// looked at, at most `limit`.
fn pending(conn: &Connection, after: &str, limit: usize) -> rusqlite::Result<Vec<String>> {
    conn.prepare_cached(
        "SELECT b.activity_id FROM activity_bodies b
         WHERE b.activity_id > ?1
           AND EXISTS (SELECT 1 FROM ride_originals o WHERE o.activity_id = b.activity_id)
           AND NOT EXISTS (SELECT 1 FROM temperature_checked t WHERE t.activity_id = b.activity_id)
         ORDER BY b.activity_id LIMIT ?2",
    )?
    .query_map(
        params![after, i64::try_from(limit).unwrap_or(i64::MAX)],
        |r| r.get(0),
    )?
    .collect()
}

/// Kept originals whose temperature has not been read yet.
pub(crate) fn owed_count(conn: &Connection) -> rusqlite::Result<i64> {
    conn.query_row(
        "SELECT COUNT(*) FROM activity_bodies b
         WHERE EXISTS (SELECT 1 FROM ride_originals o WHERE o.activity_id = b.activity_id)
           AND NOT EXISTS (SELECT 1 FROM temperature_checked t WHERE t.activity_id = b.activity_id)",
        [],
        |r| r.get(0),
    )
}

fn mark(conn: &Connection, key: &str) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT OR IGNORE INTO temperature_checked (activity_id) VALUES (?1)",
        [key],
    )?;
    Ok(())
}

/// Add what the original of `key` holds of temperature, and say what was read.
fn add_temperature(engine: &mut PersistentEngine, key: &str) -> rusqlite::Result<Decoded> {
    if !parts_from_original(&engine.db, key)?
        || engine
            .stored_stream_kinds(key)?
            .iter()
            .any(|kind| kind == TEMP)
    {
        return Ok(Decoded::Skipped);
    }
    let Some(prepared) = super::prepared_original(&engine.db, key)? else {
        return Ok(Decoded::Unreadable);
    };
    let Some(series) = prepared.streams.iter().find(|s| s.kind == TEMP) else {
        return Ok(Decoded::Held(false));
    };
    if !engine.restore_stored_series(key, series)? {
        return Ok(Decoded::Held(false));
    }
    let stored: Option<(i64, String)> = engine
        .db
        .query_row(
            "SELECT date, raw FROM activity_bodies WHERE activity_id = ?1",
            [key],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    if let Some((date, raw)) = stored
        && let Some(raw) = with_temperature(&raw, &prepared.body.raw)
    {
        engine.restore_stored_body(key, date, &raw, None)?;
    }
    Ok(Decoded::Held(true))
}

/// The stored body with `temp` among its `stream_types` and, when it has no
/// `average_temp`, the one the file's body holds. `None` when the stored body
/// is not an object.
fn with_temperature(stored: &str, decoded: &str) -> Option<String> {
    let serde_json::Value::Object(mut body) = serde_json::from_str(stored).ok()? else {
        return None;
    };
    let types = body
        .entry("stream_types")
        .or_insert_with(|| serde_json::Value::Array(Vec::new()));
    if let Some(types) = types.as_array_mut()
        && !types.iter().any(|t| t == TEMP)
    {
        types.push(TEMP.into());
    }
    if body
        .get("average_temp")
        .is_none_or(serde_json::Value::is_null)
        && let Ok(serde_json::Value::Object(decoded)) = serde_json::from_str(decoded)
        && let Some(average) = decoded.get("average_temp").filter(|v| !v.is_null())
    {
        body.insert("average_temp".into(), average.clone());
    }
    Some(serde_json::Value::Object(body).to_string())
}

enum Decoded {
    /// Not owed: the ride's parts were not read from its original, or it has
    /// a `temp` series already.
    Skipped,
    /// The original failed its digest or did not decode; the repair pass
    /// meets it.
    Unreadable,
    /// Decoded; whether the ride gained temperature.
    Held(bool),
}

/// Look at the next batch of rides after `after`.
pub(crate) fn temperature_batch(engine: &mut PersistentEngine, after: &str, limit: usize) -> Batch {
    let mut out = Batch::default();
    let keys = pending(&engine.db, after, limit).unwrap_or_else(|e| {
        log::warn!("veloqrs: [temperature] the rides were not listed: {e}");
        Vec::new()
    });
    for key in keys {
        out.last = Some(key.clone());
        match add_temperature(engine, &key) {
            Ok(Decoded::Held(added)) => {
                out.decoded += 1;
                if added {
                    out.added.push(key.clone());
                } else {
                    out.unchanged += 1;
                }
            }
            Ok(Decoded::Unreadable) => {
                out.decoded += 1;
                out.unchanged += 1;
            }
            Ok(Decoded::Skipped) => out.unchanged += 1,
            Err(e) => {
                log::warn!("veloqrs: [temperature] {key} was not read: {e}");
                out.failed += 1;
                out.failed_keys.push(key.clone());
                continue;
            }
        }
        if let Err(e) = mark(&engine.db, &key) {
            log::warn!("veloqrs: [temperature] {key} was not marked: {e}");
        }
    }
    out
}

/// Every batch from the start, summed.
#[cfg(test)]
pub(crate) fn temperature_all(engine: &mut PersistentEngine, limit: usize) -> Batch {
    let mut total = Batch::default();
    let mut after = String::new();
    loop {
        let batch = temperature_batch(engine, &after, limit);
        let Some(last) = batch.last else { break };
        total.added.extend(batch.added);
        total.decoded += batch.decoded;
        total.unchanged += batch.unchanged;
        total.failed += batch.failed;
        total.failed_keys.extend(batch.failed_keys);
        after = last;
    }
    total.last = Some(after).filter(|a| !a.is_empty());
    total
}

/// Rides per engine hold.
const BATCH: usize = 25;

static RUNNING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// The athlete asked the running pass to stop at its next batch.
static CANCEL: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// Ask the running pass to stop after the batch in hand. Answers whether one
/// was running; a pass that starts later is not stopped by it.
pub(crate) fn cancel() -> bool {
    let running = running();
    if running {
        CANCEL.store(true, std::sync::atomic::Ordering::SeqCst);
    }
    running
}

/// Whether the temperature pass is reading originals now.
pub(crate) fn running() -> bool {
    RUNNING.load(std::sync::atomic::Ordering::SeqCst)
}

/// Add the temperature the kept originals hold on a thread of its own, a batch
/// at a time. It reads only what is stored, so it needs no credential; with
/// nothing owed it costs one query and no thread, so it is safe to ask at
/// every open.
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
    CANCEL.store(false, std::sync::atomic::Ordering::SeqCst);
    let install = crate::persistence::engine_install();
    crate::threads::spawn_named("veloq-temp", move || {
        let _slot = slot;
        let _mark = crate::persistence::job_now::begin(
            crate::persistence::job_runs::BackgroundJob::TemperatureBackfill,
        );
        let started_at = crate::persistence::attempts::now_ms();
        let mut after = String::new();
        let mut total = Batch::default();
        let mut stopped = false;
        while let Some(batch) = crate::persistence::with_persistent_engine_for(install, |engine| {
            temperature_batch(engine, &after, BATCH)
        }) {
            let Some(last) = batch.last else { break };
            total.added.extend(batch.added);
            total.decoded += batch.decoded;
            total.unchanged += batch.unchanged;
            total.failed += batch.failed;
            total.failed_keys.extend(batch.failed_keys);
            after = last;
            if CANCEL.load(std::sync::atomic::Ordering::SeqCst) {
                stopped = true;
                break;
            }
            crate::persistence::yield_to_waiters();
        }
        let handled = total.added.len() as u32 + total.unchanged + total.failed;
        crate::persistence::with_persistent_engine_for(install, |engine| {
            record_run(
                &engine.db,
                handled,
                &total.added,
                &total.failed_keys,
                started_at,
                stopped,
            );
        });
        if !total.added.is_empty() {
            crate::observer::notify(crate::observer::Announcement::ActivitiesStored);
        }
    });
    FfiStartOutcome::Started
}

/// Record a pass over `handled` activities that wrote temperature into `changed`
/// and could not read the file of `failed`, which stay out of reach, naming each.
/// A `stopped` pass ends because the athlete cancelled it, and leaves the rest owed.
pub(crate) fn record_run(
    conn: &rusqlite::Connection,
    handled: u32,
    changed: &[String],
    failed: &[String],
    started_at: i64,
    stopped: bool,
) {
    let items: Vec<RunItem> = changed
        .iter()
        .map(|key| RunItem::activity(RunItemRole::Changed, key.as_str()))
        .chain(failed.iter().map(|key| {
            RunItem::activity(RunItemRole::Failed, key.as_str())
                .with_reason(FfiRunEnd::OutOfReach.token())
        }))
        .collect();
    let count = |keys: &[String]| u32::try_from(keys.len()).unwrap_or(u32::MAX);
    let (changed, failed) = (count(changed), count(failed));
    record_job_run_items(
        conn,
        &JobRun {
            job: BackgroundJob::TemperatureBackfill,
            finished_at: crate::WholeNumber(crate::persistence::attempts::now_ms()),
            outcome: if stopped {
                RunOutcome::Stopped
            } else if failed == 0 {
                RunOutcome::Complete
            } else {
                RunOutcome::Partial
            },
            handled,
            added: 0,
            changed,
            retired: 0,
            failed,
            ended_because: Some(if stopped {
                FfiRunEnd::Stopped
            } else if failed == 0 {
                FfiRunEnd::Finished
            } else {
                FfiRunEnd::OutOfReach
            }),
            left: if stopped { None } else { Some(0) },
        },
        Some(started_at),
        &items,
    );
}
