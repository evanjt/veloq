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
//! record part, that is keyed by an activity says in `merge_rule_of` whether a
//! merge moves its rows, keeps them under the going key or drops them. A caller
//! decides which row stays; the move is by key only.

use rusqlite::{Connection, Result as SqlResult, params};

use super::exercise_corrections::{self, Exercise, PlacedCorrection};
use super::{PersistentEngine, activity, originals};
use crate::sections::{LapCarry, assign_carried_exclusions};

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
    super::week_plan::rehome(conn, from, to)?;
    super::plan_pairs::rehome(conn, from, to)?;
    super::plan_step_logs::rehome(conn, from, to)?;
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
    super::job_skips::rehome(conn, from, to)?;
    move_corrections(conn, from, to)?;
    move_push_records(conn, from, to)?;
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
    move_exclusions(conn, from, to)?;
    conn.execute(
        "UPDATE route_groups SET representative_id = ?2
         WHERE representative_id = ?1 AND representative_chosen = 1",
        params![from, to],
    )?;
    Ok(())
}

/// Carry the athlete's exclusions of the ride's laps and route attempts: a
/// section or route the staying row already holds is marked excluded, one it
/// does not hold takes the going row's excluded row, and detection reads both
/// back. The rest of the going row's section and route rows are derived and
/// are cut again.
fn move_exclusions(conn: &Connection, from: &str, to: &str) -> SqlResult<()> {
    move_section_exclusions(conn, from, to)?;
    conn.execute(
        "UPDATE activity_matches SET excluded = 1
         WHERE activity_id = ?2 AND route_id IN
             (SELECT route_id FROM activity_matches WHERE activity_id = ?1 AND excluded = 1)",
        params![from, to],
    )?;
    conn.execute(
        "UPDATE OR IGNORE activity_matches SET activity_id = ?2
         WHERE activity_id = ?1 AND excluded = 1",
        params![from, to],
    )?;
    Ok(())
}

/// Carry the going row's excluded laps of each section onto the staying row's
/// laps, lap by lap. A section the going row excluded whole follows whole: the
/// staying row's rows are all excluded, or the going rows move when it has
/// none. A section it excluded in part marks only the staying laps nearest the
/// excluded ones, and when the staying row has no laps there yet nothing is
/// marked, since a lone excluded row would read as the whole ride excluded.
fn move_section_exclusions(conn: &Connection, from: &str, to: &str) -> SqlResult<()> {
    let sections: Vec<String> = conn
        .prepare(
            "SELECT DISTINCT section_id FROM section_activities
             WHERE activity_id = ?1 AND excluded = 1",
        )?
        .query_map([from], |row| row.get(0))?
        .collect::<SqlResult<_>>()?;
    for section in sections {
        let going: Vec<(u32, bool)> = conn
            .prepare(
                "SELECT start_index, excluded FROM section_activities
                 WHERE section_id = ?1 AND activity_id = ?2 ORDER BY start_index",
            )?
            .query_map(params![section, from], |row| {
                Ok((row.get(0)?, row.get::<_, i64>(1)? != 0))
            })?
            .collect::<SqlResult<_>>()?;
        let staying: Vec<u32> = conn
            .prepare(
                "SELECT start_index FROM section_activities
                 WHERE section_id = ?1 AND activity_id = ?2 ORDER BY start_index",
            )?
            .query_map(params![section, to], |row| row.get(0))?
            .collect::<SqlResult<_>>()?;
        if going.iter().all(|(_, excluded)| *excluded) {
            if staying.is_empty() {
                conn.execute(
                    "UPDATE OR IGNORE section_activities SET activity_id = ?2
                     WHERE activity_id = ?1 AND section_id = ?3 AND excluded = 1",
                    params![from, to, section],
                )?;
            } else {
                conn.execute(
                    "UPDATE section_activities SET excluded = 1
                     WHERE activity_id = ?1 AND section_id = ?2",
                    params![to, section],
                )?;
            }
            continue;
        }
        let carry = LapCarry {
            excluded: going.iter().filter(|(_, e)| *e).map(|(s, _)| *s).collect(),
            included: going.iter().filter(|(_, e)| !*e).map(|(s, _)| *s).collect(),
        };
        for start in assign_carried_exclusions(&carry, &staying) {
            conn.execute(
                "UPDATE section_activities SET excluded = 1
                 WHERE section_id = ?1 AND activity_id = ?2 AND start_index = ?3",
                params![section, to, start],
            )?;
        }
    }
    Ok(())
}

/// Move what the push keeps of the ride's alert: the entry the tray holds, the
/// claims behind it and the runs that put it there. The ride is announced once
/// whichever key it settles on, so a row left under the key that goes would let
/// the key that stays alert again. The staying row's own entry stands and the
/// earlier post time is kept.
fn move_push_records(conn: &Connection, from: &str, to: &str) -> SqlResult<()> {
    conn.execute(
        "UPDATE push_announced SET first_posted_at = MIN(first_posted_at,
             (SELECT first_posted_at FROM push_announced WHERE activity_id = ?1))
         WHERE activity_id = ?2
           AND EXISTS (SELECT 1 FROM push_announced WHERE activity_id = ?1)",
        params![from, to],
    )?;
    conn.execute(
        "UPDATE OR IGNORE push_announced SET activity_id = ?2 WHERE activity_id = ?1",
        params![from, to],
    )?;
    conn.execute("DELETE FROM push_announced WHERE activity_id = ?1", [from])?;
    conn.execute(
        "UPDATE push_claims SET activity_id = ?2 WHERE activity_id = ?1",
        params![from, to],
    )?;
    conn.execute(
        "UPDATE push_runs SET activity_id = ?2 WHERE activity_id = ?1",
        params![from, to],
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

/// Move what holds the ride `from` to the ride `to` when the two rows of one
/// ride settle onto `to`, inside the caller's transaction, before the rows
/// under `from` are removed: every holder but intervals.icu's, and every file
/// kept for it, whatever its source. The key that goes is written beside the
/// key it joined, so an address naming it still opens the ride. A phone recording, an imported file or a
/// Garmin original absorbed into another row is still a source of the ride.
pub(crate) fn move_sources(conn: &Connection, from: &str, to: &str) -> SqlResult<()> {
    if from == to {
        return Ok(());
    }
    super::ride_sources::record_merge(conn, from, to)?;
    super::ride_sources::move_holders(conn, from, to)?;
    originals::move_files(conn, from, to)
}

/// Move every row of the athlete that follows a ride from `from` to `to`,
/// inside the caller's transaction, before the rows under `from` are removed.
/// A strength session keeps the intervals.icu id it had: the id of a copy the
/// ride is moving onto belongs to that copy's file, not to the session's own.
pub(crate) fn move_athlete_rows(
    engine: &mut PersistentEngine,
    from: &str,
    to: &str,
) -> SqlResult<()> {
    if from == to {
        return Ok(());
    }
    engine.db.execute(
        "UPDATE recordings SET engine_activity_id = ? WHERE engine_activity_id = ?",
        params![to, from],
    )?;
    engine.rehome_sessions_held_by(from, to, None)?;
    engine.reload_cached_metrics(to);
    let was_hidden = engine.heatmap_hidden.contains(to);
    move_record_rows(&engine.db, from, to)?;
    engine.load_heatmap_hidden()?;
    engine.load_groups()?;
    if !was_hidden && engine.heatmap_hidden.contains(to) {
        let bounds = engine.activity_metadata.get(to).map(|m| m.bounds);
        engine.sweep_tiles_for(bounds.into_iter().collect(), "heatmap visibility");
    }
    Ok(())
}
