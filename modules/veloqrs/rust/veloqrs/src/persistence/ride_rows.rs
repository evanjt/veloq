//! The one place that knows which of the athlete's rows follow a ride when it
//! moves to another key.
//!
//! Two rows of one ride settle onto the key that stays: an upload that meets
//! the server's copy, a server copy absorbed by the row the athlete made, a
//! copy that never held a track. Each used to list the athlete's tables by
//! hand, and a table nobody listed stayed under the key that went.
//!
//! [`move_record_rows`] moves what a connection can move. [`move_athlete_rows`]
//! adds what the engine holds: the recording's own link and the finished
//! strength sessions, and the in-memory hidden set.
//!
//! Every table `persistence/tables.rs` declares as a record, or as carrying a
//! record part, that feeds an activity by `activity_id` is either moved here
//! or named in [`MOVED_ELSEWHERE`] with the owner that moves it. A caller
//! decides which row stays; the move is by key only.

use rusqlite::{Connection, Result as SqlResult, params};

use super::exercise_corrections::{self, Exercise, PlacedCorrection};
use super::{PersistentEngine, activity, originals};

/// Record tables keyed by an activity that this module moves.
#[cfg(test)]
const MOVED: &[&str] = &[
    "heatmap_hidden_activities",
    "exercise_set_corrections",
    "activity_edits",
    "activity_labels",
    "section_forced_matches",
    "manual_entries",
];

/// Record tables, or tables with a record part, keyed by an activity that this
/// module does not move, with the owner that does.
#[cfg(test)]
const MOVED_ELSEWHERE: &[(&str, &str)] = &[
    (
        "recordings",
        "move_athlete_rows repoints engine_activity_id; the table is keyed by the recording",
    ),
    (
        "strength_sessions",
        "move_athlete_rows through rehome_sessions_held_by",
    ),
    (
        "ride_originals",
        "originals::move_recording_original, called here",
    ),
    (
        "section_activities",
        "release_section_references; its excluded rows are per lap of one track",
    ),
    (
        "activity_matches",
        "the route detector, which regroups a ride by its own track",
    ),
];

/// Move what a connection holds of the athlete's rows from the ride that goes
/// to the ride that stays, inside the caller's transaction. The staying row's
/// own edit, label, hide or correction stands; the earlier `hidden_at` is kept.
/// Moving again from a key that holds nothing changes nothing.
pub(crate) fn move_record_rows(conn: &Connection, from: &str, to: &str) -> SqlResult<()> {
    if from == to {
        return Ok(());
    }
    activity::edits::rehome(conn, from, to)?;
    activity::labels::rehome(conn, from, to)?;
    originals::move_recording_original(conn, from, to)?;
    conn.execute(
        "INSERT INTO heatmap_hidden_activities (activity_id, hidden_at)
         SELECT ?2, hidden_at FROM heatmap_hidden_activities WHERE activity_id = ?1
         ON CONFLICT (activity_id) DO UPDATE SET hidden_at = MIN(hidden_at, excluded.hidden_at)",
        params![from, to],
    )?;
    conn.execute(
        "DELETE FROM heatmap_hidden_activities WHERE activity_id = ?1",
        [from],
    )?;
    move_corrections(conn, from, to)?;
    conn.execute(
        "UPDATE OR IGNORE manual_entries SET activity_id = ?2 WHERE activity_id = ?1",
        params![from, to],
    )?;
    conn.execute(
        "UPDATE OR IGNORE section_forced_matches SET activity_id = ?2 WHERE activity_id = ?1",
        params![from, to],
    )?;
    conn.execute(
        "DELETE FROM section_forced_matches WHERE activity_id = ?1",
        [from],
    )?;
    Ok(())
}

/// Move the sets' corrections: the staying row's own correction of a set
/// stands, the rest are placed on it and written onto its stored sets.
fn move_corrections(conn: &Connection, from: &str, to: &str) -> SqlResult<()> {
    let rows: Vec<(u32, Exercise, Exercise, i64)> = conn
        .prepare(
            "SELECT set_order, from_category, from_name,
                    exercise_category, exercise_name, corrected_at
             FROM exercise_set_corrections WHERE activity_id = ?1",
        )?
        .query_map([from], |row| {
            Ok((
                row.get(0)?,
                (row.get(1)?, row.get(2)?),
                (row.get(3)?, row.get(4)?),
                row.get(5)?,
            ))
        })?
        .collect::<SqlResult<_>>()?;
    conn.execute(
        "DELETE FROM exercise_set_corrections WHERE activity_id = ?1",
        [from],
    )?;
    for (order, file, chosen, corrected_at) in rows {
        let placed = PlacedCorrection {
            from: file,
            chosen,
            corrected_at,
        };
        exercise_corrections::place(conn, to, order, &placed)?;
    }
    Ok(())
}

/// Move every row of the athlete that follows a ride from `from` to `to`,
/// inside the caller's transaction, before the rows under `from` are removed.
/// `intervals_id` is the id the server gave the ride, none when it holds no
/// copy, and then a strength session keeps the one it had.
pub(crate) fn move_athlete_rows(
    engine: &mut PersistentEngine,
    from: &str,
    to: &str,
    intervals_id: Option<&str>,
) -> SqlResult<()> {
    if from == to {
        return Ok(());
    }
    engine.db.execute(
        "UPDATE recordings SET engine_activity_id = ? WHERE engine_activity_id = ?",
        params![to, from],
    )?;
    engine.rehome_sessions_held_by(from, to, intervals_id)?;
    let was_hidden = engine.heatmap_hidden.contains(to);
    move_record_rows(&engine.db, from, to)?;
    engine.load_heatmap_hidden()?;
    if !was_hidden && engine.heatmap_hidden.contains(to) {
        let bounds = engine.activity_metadata.get(to).map(|m| m.bounds);
        engine.sweep_tiles_for(bounds.into_iter().collect(), "heatmap visibility");
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::persistence::tables::{TableClass, declared_tables};

    /// Regression: a record table that feeds an activity gained no owner here,
    /// so its rows stayed under the key that went.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn every_record_table_feeding_an_activity_is_moved_or_named() {
        let mut unplaced = Vec::new();
        for table in declared_tables() {
            let record = table.class == TableClass::Record || table.record_part.is_some();
            let feeds_activity = table
                .feeds
                .unwrap_or(&[])
                .iter()
                .any(|feed| feed.item == Some("activity_id"));
            if !(record && feeds_activity) {
                continue;
            }
            let placed = MOVED.contains(&table.name)
                || MOVED_ELSEWHERE.iter().any(|(name, _)| *name == table.name);
            if !placed {
                unplaced.push(table.name);
            }
        }
        assert!(
            unplaced.is_empty(),
            "these tables hold the athlete's rows of a ride and nothing moves them: {unplaced:?}"
        );
    }
}
