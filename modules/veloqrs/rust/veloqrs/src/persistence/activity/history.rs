//! What changed on an activity, one row per change in `activity_history`.
//!
//! The one owner of the table. [`write_on`] is the writer every change goes
//! through, inside the transaction that makes the change, so a change rolled
//! back leaves no row. A restore places a carried row through [`place_on`],
//! which shares the one insert. No other code inserts into the table.
//!
//! The rows outlive the activity they name: a removal leaves them, a record
//! backup carries them, a rebuild salvages them and only a sign-out takes
//! them. Raw rows are kept as written, and a reader folds repeats.

use rusqlite::{Connection, OptionalExtension, params};

use crate::persistence::job_runs::RunKey;

/// One change to an activity, as a writer states it and a reader gets it back.
#[derive(Debug, Clone, Default, PartialEq)]
pub(crate) struct Change {
    /// The key the activity was held under when the change was written.
    pub activity_id: String,
    /// What happened, as a stable token.
    pub event: String,
    /// The figure or field that changed, for an event about one.
    pub field: Option<String>,
    pub before_value: Option<String>,
    pub after_value: Option<String>,
    /// The other activity a join, a separation or a passed best names.
    pub other_activity_id: Option<String>,
    /// The source that served the change, for one a source made.
    pub source: Option<String>,
    /// Who made the change: the athlete, a sync, a job.
    pub actor: Option<String>,
    /// Groups the rows one step wrote, so a reader can fold them.
    pub batch: Option<String>,
    /// A change the athlete is not told about unless they look for it.
    pub quiet: bool,
    pub details: Option<serde_json::Value>,
}

/// One stored row: the change, when this library noticed it, and the run that
/// wrote it.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct HistoryRow {
    pub id: i64,
    pub at: String,
    pub run_key: Option<String>,
    pub change: Change,
}

/// The columns [`row_of`] reads, in its order.
pub(crate) const ROW_COLUMNS: &str = "id, at, run_key, activity_id, event, field, before_value, \
     after_value, other_activity_id, source, actor, batch, quiet, details";

/// Write `change` now, inside the caller's transaction, under `run_key` when a
/// run makes it, else under the key the transaction holds for its run, if any.
/// Returns the row's id.
pub(crate) fn write_on(
    conn: &Connection,
    run_key: Option<&RunKey>,
    change: &Change,
) -> rusqlite::Result<i64> {
    let held = match run_key {
        Some(_) => None,
        None => crate::persistence::job_runs::held_run_key(conn)?,
    };
    insert(
        conn,
        None,
        run_key.map(RunKey::as_str).or(held.as_deref()),
        change,
    )
}

/// The source that holds `key` first, by kind, as the token a row carries.
/// Read before a join moves the holders, so the row names where the copy came
/// from.
pub(crate) fn holder_token(conn: &Connection, key: &str) -> Option<String> {
    conn.query_row(
        "SELECT kind FROM ride_sources WHERE activity_id = ?1 ORDER BY kind LIMIT 1",
        [key],
        |row| row.get::<_, crate::persistence::SourceKind>(0),
    )
    .optional()
    .ok()
    .flatten()
    .map(|kind| kind.as_str().to_string())
}

fn write_link(
    conn: &Connection,
    event: &str,
    key: &str,
    other: &str,
    source: Option<&str>,
) -> rusqlite::Result<()> {
    write_on(
        conn,
        None,
        &Change {
            activity_id: key.to_string(),
            event: event.to_string(),
            other_activity_id: Some(other.to_string()),
            source: source.map(str::to_string),
            actor: Some("sync".to_string()),
            ..Change::default()
        },
    )?;
    Ok(())
}

/// The copy `gone` joined the activity `kept`: one row under the key that
/// stays, naming the key that went and its source. The caller is the one that
/// knows a join happened, since a merge record also marks race legs and minted
/// keys.
pub(crate) fn note_joined(
    conn: &Connection,
    kept: &str,
    gone: &str,
    source: Option<&str>,
) -> rusqlite::Result<()> {
    write_link(conn, "joined", kept, gone, source)
}

/// The pair `key` and `other` came apart: the caller writes one row under each.
pub(crate) fn note_separated(
    conn: &Connection,
    key: &str,
    other: &str,
    source: Option<&str>,
) -> rusqlite::Result<()> {
    write_link(conn, "separated", key, other, source)
}

/// `source` stopped holding the activity while the activity stayed, and
/// `cause` says why it stayed.
pub(crate) fn note_left_source(
    conn: &Connection,
    key: &str,
    source: &str,
    cause: &str,
) -> rusqlite::Result<()> {
    write_on(
        conn,
        None,
        &Change {
            activity_id: key.to_string(),
            event: "left_source".to_string(),
            source: Some(source.to_string()),
            actor: Some("sync".to_string()),
            details: Some(serde_json::json!({"cause": cause})),
            ..Change::default()
        },
    )?;
    Ok(())
}

/// An activity a source had dropped is back at it.
pub(crate) fn note_returned(conn: &Connection, key: &str, source: &str) -> rusqlite::Result<()> {
    write_on(
        conn,
        None,
        &Change {
            activity_id: key.to_string(),
            event: "returned".to_string(),
            source: Some(source.to_string()),
            actor: Some("sync".to_string()),
            ..Change::default()
        },
    )?;
    Ok(())
}

/// Why a figure changed.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Cause {
    /// The source served a body whose figures differ from the stored one's.
    Served,
    /// Veloq measured the figure again from the ride's samples.
    Measured,
    /// A file the ride joined gave a fuller body.
    File,
}

/// The figures a change is noted for: the body key, the name a row carries,
/// the unit, and the step the app shows the figure to, so a change smaller
/// than that is no change to the athlete, in either unit system.
const FIGURES: [(&str, &str, &str, f64); 6] = [
    ("distance", "distance", "m", 100.0),
    ("moving_time", "moving_time", "s", 1.0),
    ("total_elevation_gain", "climb", "m", 1.0),
    ("icu_training_load", "load", "", 1.0),
    ("average_heartrate", "average_heart_rate", "bpm", 1.0),
    ("icu_average_watts", "average_power", "W", 1.0),
];

fn shown(body: &serde_json::Value, key: &str, step: f64) -> Option<String> {
    let value = body.get(key)?.as_f64().filter(|v| v.is_finite())?;
    Some(format!("{}", (value / step).round() * step))
}

/// Write a row for each named figure that differs between two bodies of an
/// activity, as the app shows it, inside the caller's transaction. A figure
/// with no value before is a first value and writes none. The rows name
/// `run_key` when a run makes them. Returns the rows written.
pub(crate) fn note_figure_changes(
    conn: &Connection,
    activity_id: &str,
    before: &str,
    after: &str,
    cause: Cause,
    run_key: Option<&RunKey>,
) -> rusqlite::Result<usize> {
    let (Ok(before), Ok(after)) = (
        serde_json::from_str::<serde_json::Value>(before),
        serde_json::from_str::<serde_json::Value>(after),
    ) else {
        return Ok(0);
    };
    let mut written = 0;
    for (key, field, unit, step) in FIGURES {
        let Some(was) = shown(&before, key, step) else {
            continue;
        };
        let now = shown(&after, key, step);
        if now.as_deref() == Some(was.as_str()) {
            continue;
        }
        let (token, source, actor) = match (cause, &now) {
            (Cause::Served, Some(_)) => ("source_sent", Some("intervals"), "sync"),
            (Cause::Served, None) => ("source_withdrew", Some("intervals"), "sync"),
            (Cause::Measured, _) => ("measured_again", None, "job"),
            (Cause::File, _) => ("fuller_file", None, "job"),
        };
        write_on(
            conn,
            run_key,
            &Change {
                activity_id: activity_id.to_string(),
                event: "figure_changed".to_string(),
                field: Some(field.to_string()),
                before_value: Some(was),
                after_value: now,
                source: source.map(str::to_string),
                actor: Some(actor.to_string()),
                details: Some(serde_json::json!({"cause": token, "unit": unit})),
                ..Change::default()
            },
        )?;
        written += 1;
    }
    Ok(written)
}

/// Place a row a record carried, at the time it was first noticed, with no run
/// key: the run that wrote it was another library's. A row this library
/// already holds is not written twice. Answers whether a row was written.
pub(crate) fn place_on(
    conn: &Connection,
    at: Option<&str>,
    change: &Change,
) -> rusqlite::Result<bool> {
    let details = change.details.as_ref().map(serde_json::Value::to_string);
    let held = conn
        .prepare_cached(
            "SELECT 1 FROM activity_history
             WHERE activity_id = ?1 AND at IS ?2 AND event = ?3 AND field IS ?4
               AND before_value IS ?5 AND after_value IS ?6 AND other_activity_id IS ?7
               AND source IS ?8 AND actor IS ?9 AND batch IS ?10 AND quiet = ?11
               AND details IS ?12
             LIMIT 1",
        )?
        .query_row(
            params![
                change.activity_id,
                at,
                change.event,
                change.field,
                change.before_value,
                change.after_value,
                change.other_activity_id,
                change.source,
                change.actor,
                change.batch,
                change.quiet,
                details,
            ],
            |_| Ok(()),
        )
        .optional()?
        .is_some();
    if held {
        return Ok(false);
    }
    insert(conn, at, None, change)?;
    Ok(true)
}

/// The table's only insert. `at` of `None` is now.
fn insert(
    conn: &Connection,
    at: Option<&str>,
    run_key: Option<&str>,
    change: &Change,
) -> rusqlite::Result<i64> {
    conn.prepare_cached(
        "INSERT INTO activity_history (activity_id, at, run_key, event, field, before_value,
             after_value, other_activity_id, source, actor, batch, quiet, details)
         VALUES (?1, COALESCE(?2, datetime('now')), ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
    )?
    .execute(params![
        change.activity_id,
        at,
        run_key,
        change.event,
        change.field,
        change.before_value,
        change.after_value,
        change.other_activity_id,
        change.source,
        change.actor,
        change.batch,
        change.quiet,
        change.details.as_ref().map(serde_json::Value::to_string),
    ])?;
    Ok(conn.last_insert_rowid())
}

/// A row read with [`ROW_COLUMNS`]. Details that are not JSON come back as
/// the text they hold.
pub(crate) fn row_of(row: &rusqlite::Row<'_>) -> rusqlite::Result<HistoryRow> {
    let details: Option<String> = row.get(13)?;
    Ok(HistoryRow {
        id: row.get(0)?,
        at: row.get(1)?,
        run_key: row.get(2)?,
        change: Change {
            activity_id: row.get(3)?,
            event: row.get(4)?,
            field: row.get(5)?,
            before_value: row.get(6)?,
            after_value: row.get(7)?,
            other_activity_id: row.get(8)?,
            source: row.get(9)?,
            actor: row.get(10)?,
            batch: row.get(11)?,
            quiet: row.get(12)?,
            details: details
                .map(|raw| serde_json::from_str(&raw).unwrap_or(serde_json::Value::String(raw))),
        },
    })
}

/// The edits the athlete or a pairing made to `key`'s rides, newest first.
/// Each is kept as its own row, so two edits of one field on one day keep who
/// made each.
pub(crate) fn edit_rows_of(conn: &Connection, key: &str) -> rusqlite::Result<Vec<HistoryRow>> {
    let keys = crate::persistence::ride_sources::keys_of_ride(conn, key)?;
    let marks = vec!["?"; keys.len()].join(", ");
    let mut stmt = conn.prepare(&format!(
        "SELECT {ROW_COLUMNS} FROM activity_history
         WHERE activity_id IN ({marks}) AND event = 'edited'
         ORDER BY at DESC, id DESC"
    ))?;
    stmt.query_map(rusqlite::params_from_iter(keys.iter()), row_of)?
        .collect()
}

#[cfg(test)]
#[path = "../tests/activity_history.rs"]
mod tests;
