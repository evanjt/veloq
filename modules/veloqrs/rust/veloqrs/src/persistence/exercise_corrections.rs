//! The exercise the athlete chose for a set of a watch-recorded session.
//!
//! The sets of a watch session are read back from the file the watch wrote, so
//! its label is whatever the watch guessed, and a parse after a derived-data
//! clear, a decoder change or a reinstall writes that guess again. A
//! correction is the athlete's own row in `exercise_set_corrections`, keyed on
//! the session and the set, holding the exercise they chose and the one the
//! file said. This module owns that fact: [`correct`] and [`revert`] change it,
//! and [`apply`] puts it onto the sets after every parse.
//!
//! `exercise_sets` stays the working store, so ranking, "usually next",
//! groups, the picker's last-done and every other reader follow a correction
//! without a join. A change to a session's sets runs between one
//! `exercise_usage::detach` and `attach`, the pair every writer of those rows
//! keeps.

use std::fmt;

use rusqlite::{Connection, OptionalExtension, Result as SqlResult, params};

use super::exercise_usage::{attach, detach};
use super::{begin_write_txn, commit_write_txn, rollback_write_txn, strength_sessions};
use crate::fit::FitExerciseSet;

/// Why a correction was not made.
#[derive(Debug)]
pub enum CorrectionError {
    /// A session this phone recorded: its sets are edited through its session
    /// tables.
    PhoneSession,
    /// The activity holds no set with this order.
    UnknownSet(u32),
    Sql(rusqlite::Error),
}

impl fmt::Display for CorrectionError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::PhoneSession => {
                write!(f, "this session was recorded on the phone, edit it there")
            }
            Self::UnknownSet(order) => write!(f, "the session has no set {order}"),
            Self::Sql(error) => write!(f, "{error}"),
        }
    }
}

impl std::error::Error for CorrectionError {}

impl From<rusqlite::Error> for CorrectionError {
    fn from(error: rusqlite::Error) -> Self {
        Self::Sql(error)
    }
}

/// An exercise as a set stores it.
pub(super) type Exercise = (i64, Option<i64>);

/// Run `work` as one write transaction, rolled back when it fails.
fn in_write_txn<T, E: From<rusqlite::Error>>(
    conn: &Connection,
    work: impl FnOnce() -> Result<T, E>,
) -> Result<T, E> {
    begin_write_txn(conn)?;
    match work() {
        Ok(value) => {
            commit_write_txn(conn)?;
            Ok(value)
        }
        Err(error) => {
            rollback_write_txn(conn);
            Err(error)
        }
    }
}

/// Set the exercise of each of `set_orders` of a watch session to the one
/// given. Choosing the exercise the file already has removes the correction.
/// Nothing changes when any set is unknown or the session is the phone's own.
pub fn correct(
    conn: &Connection,
    activity_id: &str,
    set_orders: &[u32],
    category: u16,
    name: Option<u16>,
) -> Result<(), CorrectionError> {
    if set_orders.is_empty() {
        return Ok(());
    }
    in_write_txn(conn, || {
        if strength_sessions::claims(conn, activity_id)? {
            return Err(CorrectionError::PhoneSession);
        }
        let chosen: Exercise = (i64::from(category), name.map(i64::from));
        let mut changes = Vec::with_capacity(set_orders.len());
        for &order in set_orders {
            let file = file_exercise(conn, activity_id, order)?
                .ok_or(CorrectionError::UnknownSet(order))?;
            changes.push((order, file));
        }
        let before = detach(conn, activity_id)?;
        let now = chrono::Utc::now().timestamp();
        for (order, file) in changes {
            if file == chosen {
                remove_correction(conn, activity_id, order)?;
            } else {
                store_correction(conn, activity_id, order, file, chosen, now)?;
            }
            write_exercise(conn, activity_id, order, chosen)?;
        }
        attach(conn, activity_id, &before)?;
        Ok(())
    })
}

/// Put each of `set_orders` back to the exercise the file said. A set with no
/// correction is left as it is.
pub fn revert(conn: &Connection, activity_id: &str, set_orders: &[u32]) -> SqlResult<()> {
    if set_orders.is_empty() {
        return Ok(());
    }
    in_write_txn(conn, || {
        let before = detach(conn, activity_id)?;
        for &order in set_orders {
            if let Some(file) = correction_source(conn, activity_id, order)? {
                remove_correction(conn, activity_id, order)?;
                write_exercise(conn, activity_id, order, file)?;
            }
        }
        attach(conn, activity_id, &before)
    })
}

/// Write every stored correction of an activity onto its sets, straight after
/// `parsed`, the sets of its file, replaced them. A correction whose set the
/// parse lacks stays and applies to nothing. One the file now agrees with is
/// removed, and one the file now labels differently keeps its choice and takes
/// the new label as what the watch wrote.
///
/// A correction it rewrites keeps the time the athlete made it: only [`correct`]
/// stamps one.
///
/// The caller holds the write transaction and the usage `detach`/`attach` pair.
pub(super) fn apply(
    conn: &Connection,
    activity_id: &str,
    parsed: &[FitExerciseSet],
) -> SqlResult<()> {
    let stored: Vec<(u32, Exercise, i64)> = {
        let mut stmt = conn.prepare_cached(
            "SELECT set_order, exercise_category, exercise_name, corrected_at
             FROM exercise_set_corrections WHERE activity_id = ?1",
        )?;
        stmt.query_map([activity_id], |row| {
            Ok((row.get(0)?, (row.get(1)?, row.get(2)?), row.get(3)?))
        })?
        .collect::<SqlResult<_>>()?
    };
    for (order, chosen, corrected_at) in stored {
        let Some(set) = parsed.iter().find(|set| set.set_order == order) else {
            continue;
        };
        let file: Exercise = (
            i64::from(set.exercise_category),
            set.exercise_name.map(i64::from),
        );
        if file == chosen {
            remove_correction(conn, activity_id, order)?;
        } else {
            store_correction(conn, activity_id, order, file, chosen, corrected_at)?;
            write_exercise(conn, activity_id, order, chosen)?;
        }
    }
    Ok(())
}

/// A correction a record backup carried: the exercise chosen for one set of an
/// activity, and what the file said for it.
pub(super) struct PlacedCorrection {
    pub from: Exercise,
    pub chosen: Exercise,
    pub corrected_at: i64,
}

/// Put back a correction a backup carried. One the library already holds for
/// the set stays, it is the newer. When the library holds the activity's sets
/// the choice is written onto the set at once, and otherwise the row waits for
/// the parse that stores them. The caller holds the write transaction.
pub(super) fn place(
    conn: &Connection,
    activity_id: &str,
    set_order: u32,
    placed: &PlacedCorrection,
) -> SqlResult<()> {
    let inserted = conn.execute(
        "INSERT INTO exercise_set_corrections
         (activity_id, set_order, from_category, from_name,
          exercise_category, exercise_name, corrected_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
         ON CONFLICT DO NOTHING",
        params![
            activity_id,
            set_order,
            placed.from.0,
            placed.from.1,
            placed.chosen.0,
            placed.chosen.1,
            placed.corrected_at
        ],
    )?;
    if inserted == 0 || strength_sessions::claims(conn, activity_id)? {
        return Ok(());
    }
    let before = detach(conn, activity_id)?;
    write_exercise(conn, activity_id, set_order, placed.chosen)?;
    attach(conn, activity_id, &before)
}

/// The exercise a set holds, which is the file's unless a correction is
/// applied to it.
fn stored_exercise(
    conn: &Connection,
    activity_id: &str,
    order: u32,
) -> SqlResult<Option<Exercise>> {
    conn.query_row(
        "SELECT exercise_category, exercise_name FROM exercise_sets
         WHERE activity_id = ?1 AND set_order = ?2",
        params![activity_id, order],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )
    .optional()
}

/// The exercise the file said for a set, `None` for a set the activity lacks.
fn file_exercise(conn: &Connection, activity_id: &str, order: u32) -> SqlResult<Option<Exercise>> {
    Ok(match correction_source(conn, activity_id, order)? {
        Some(file) => Some(file),
        None => stored_exercise(conn, activity_id, order)?,
    })
}

/// What the file said for a corrected set, `None` when it has no correction.
fn correction_source(
    conn: &Connection,
    activity_id: &str,
    order: u32,
) -> SqlResult<Option<Exercise>> {
    conn.query_row(
        "SELECT from_category, from_name FROM exercise_set_corrections
         WHERE activity_id = ?1 AND set_order = ?2",
        params![activity_id, order],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )
    .optional()
}

/// Write a correction row. The time is the one the athlete made the choice at,
/// which a re-parse of the file does not change.
fn store_correction(
    conn: &Connection,
    activity_id: &str,
    order: u32,
    file: Exercise,
    chosen: Exercise,
    corrected_at: i64,
) -> SqlResult<()> {
    conn.execute(
        "INSERT OR REPLACE INTO exercise_set_corrections
         (activity_id, set_order, from_category, from_name,
          exercise_category, exercise_name, corrected_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        params![
            activity_id,
            order,
            file.0,
            file.1,
            chosen.0,
            chosen.1,
            corrected_at
        ],
    )?;
    Ok(())
}

fn remove_correction(conn: &Connection, activity_id: &str, order: u32) -> SqlResult<()> {
    conn.execute(
        "DELETE FROM exercise_set_corrections WHERE activity_id = ?1 AND set_order = ?2",
        params![activity_id, order],
    )?;
    Ok(())
}

fn write_exercise(
    conn: &Connection,
    activity_id: &str,
    order: u32,
    exercise: Exercise,
) -> SqlResult<()> {
    conn.execute(
        "UPDATE exercise_sets SET exercise_category = ?3, exercise_name = ?4
         WHERE activity_id = ?1 AND set_order = ?2",
        params![activity_id, order, exercise.0, exercise.1],
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::persistence::PersistentEngine;
    use crate::persistence::exercise_usage::ranked;
    use tempfile::TempDir;

    const BENCH: (u16, u16) = (0, 1);
    const ROW: (u16, u16) = (23, 2);
    const SQUAT: (u16, u16) = (28, 3);
    const NOW: i64 = 1_800_000_000;
    const DAY: i64 = 86_400;

    fn engine() -> (TempDir, PersistentEngine) {
        let dir = TempDir::new().unwrap();
        let engine = PersistentEngine::new(dir.path().join("routes.db").to_str().unwrap()).unwrap();
        (dir, engine)
    }

    fn set_of(order: u32, exercise: (u16, u16)) -> FitExerciseSet {
        FitExerciseSet {
            set_order: order,
            exercise_category: exercise.0,
            exercise_name: Some(exercise.1),
            set_type: 0,
            repetitions: Some(8),
            weight_kg: Some(40.0),
            duration_secs: None,
            start_time: None,
            corrected_from: None,
        }
    }

    fn dated(engine: &PersistentEngine, id: &str, date: i64) {
        engine
            .db
            .execute(
                "INSERT OR REPLACE INTO activity_metrics
                 (activity_id, name, date, distance, moving_time, elapsed_time,
                  elevation_gain, sport_type)
                 VALUES (?1, 'Weights', ?2, 0, 0, 0, 0, 'WeightTraining')",
                params![id, date],
            )
            .unwrap();
    }

    /// Nine sets as the watch wrote them: three of each exercise, in blocks.
    fn watch_file() -> Vec<FitExerciseSet> {
        (0..9)
            .map(|order| set_of(order, [BENCH, ROW, SQUAT][order as usize / 3]))
            .collect()
    }

    fn watch_session(engine: &PersistentEngine, id: &str, date: i64) {
        dated(engine, id, date);
        engine.store_exercise_sets(id, &watch_file()).unwrap();
    }

    fn exercises(engine: &PersistentEngine, id: &str) -> Vec<(u16, Option<u16>)> {
        engine
            .get_exercise_sets(id)
            .unwrap()
            .iter()
            .map(|s| (s.exercise_category, s.exercise_name))
            .collect()
    }

    fn named(exercise: (u16, u16)) -> (u16, Option<u16>) {
        (exercise.0, Some(exercise.1))
    }

    fn usage(engine: &PersistentEngine, exercise: (u16, u16)) -> Option<u32> {
        ranked(&engine.db, NOW)
            .unwrap()
            .into_iter()
            .find(|e| (e.category, e.name) == named(exercise))
            .map(|e| e.sessions)
    }

    fn signature(engine: &PersistentEngine, id: &str) -> Option<String> {
        engine
            .db
            .query_row(
                "SELECT signature FROM strength_signatures WHERE activity_id = ?1",
                [id],
                |row| row.get(0),
            )
            .optional()
            .unwrap()
    }

    fn correction_rows(engine: &PersistentEngine) -> i64 {
        engine
            .db
            .query_row("SELECT COUNT(*) FROM exercise_set_corrections", [], |r| {
                r.get(0)
            })
            .unwrap()
    }

    fn phone_session(engine: &PersistentEngine, key: &str) {
        engine
            .db
            .execute(
                "INSERT INTO strength_sessions (id, kind, activity_key, started_at, ended_at, created_at)
                 VALUES ('s1', 'finished', ?1, 1, 2, 3)",
                [key],
            )
            .unwrap();
    }

    fn stored_sets(engine: &PersistentEngine, id: &str) -> Vec<(i64, i64, Option<i64>)> {
        let mut stmt = engine
            .db
            .prepare(
                "SELECT set_order, exercise_category, exercise_name FROM exercise_sets
                 WHERE activity_id = ?1 ORDER BY set_order",
            )
            .unwrap();
        stmt.query_map([id], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))
            .unwrap()
            .collect::<SqlResult<_>>()
            .unwrap()
    }

    #[test]
    fn correcting_three_of_nine_sets_changes_those_and_moves_their_usage() {
        let (_dir, engine) = engine();
        watch_session(&engine, "a", NOW - DAY);
        assert_eq!(usage(&engine, ROW), Some(1));

        correct(&engine.db, "a", &[3, 4, 5], SQUAT.0, Some(SQUAT.1)).unwrap();

        let expected: Vec<_> = [
            BENCH, BENCH, BENCH, SQUAT, SQUAT, SQUAT, SQUAT, SQUAT, SQUAT,
        ]
        .into_iter()
        .map(named)
        .collect();
        assert_eq!(exercises(&engine, "a"), expected);
        assert_eq!(
            usage(&engine, ROW),
            None,
            "no set of the old exercise is left"
        );
        assert_eq!(usage(&engine, SQUAT), Some(1));
        assert_eq!(signature(&engine, "a").as_deref(), Some("0.1,28.3"));
        assert_eq!(correction_rows(&engine), 3);
    }

    #[test]
    fn a_corrected_set_reads_back_what_the_watch_wrote() {
        let (_dir, engine) = engine();
        watch_session(&engine, "a", NOW - DAY);

        correct(&engine.db, "a", &[4], SQUAT.0, Some(SQUAT.1)).unwrap();

        let read = engine.get_exercise_sets("a").unwrap();
        for set in &read {
            let expected = (set.set_order == 4).then_some((ROW.0, Some(ROW.1)));
            assert_eq!(set.corrected_from, expected, "set {}", set.set_order);
        }
    }

    #[test]
    fn a_second_correction_of_a_set_keeps_what_the_file_said() {
        let (_dir, engine) = engine();
        watch_session(&engine, "a", NOW - DAY);

        correct(&engine.db, "a", &[4], SQUAT.0, Some(SQUAT.1)).unwrap();
        correct(&engine.db, "a", &[4], BENCH.0, Some(BENCH.1)).unwrap();

        assert_eq!(exercises(&engine, "a")[4], named(BENCH));
        assert_eq!(
            engine.get_exercise_sets("a").unwrap()[4].corrected_from,
            Some((ROW.0, Some(ROW.1)))
        );
        assert_eq!(correction_rows(&engine), 1);
    }

    #[test]
    fn a_correction_survives_the_file_being_stored_again() {
        let (_dir, engine) = engine();
        watch_session(&engine, "a", NOW - DAY);
        correct(&engine.db, "a", &[3, 4, 5], SQUAT.0, Some(SQUAT.1)).unwrap();
        let corrected = exercises(&engine, "a");

        engine.store_exercise_sets("a", &watch_file()).unwrap();

        assert_eq!(exercises(&engine, "a"), corrected);
        assert_eq!(usage(&engine, ROW), None);
        assert_eq!(usage(&engine, SQUAT), Some(1));
        assert_eq!(correction_rows(&engine), 3);
    }

    #[test]
    fn choosing_the_exercise_the_file_has_removes_the_correction() {
        let (_dir, engine) = engine();
        watch_session(&engine, "a", NOW - DAY);
        let recorded = exercises(&engine, "a");
        correct(&engine.db, "a", &[3, 4], SQUAT.0, Some(SQUAT.1)).unwrap();

        correct(&engine.db, "a", &[3, 4], ROW.0, Some(ROW.1)).unwrap();

        assert_eq!(exercises(&engine, "a"), recorded);
        assert_eq!(correction_rows(&engine), 0);
        assert_eq!(usage(&engine, SQUAT), Some(1));
    }

    #[test]
    fn correcting_a_set_to_the_exercise_it_has_writes_nothing() {
        let (_dir, engine) = engine();
        watch_session(&engine, "a", NOW - DAY);

        correct(&engine.db, "a", &[0], BENCH.0, Some(BENCH.1)).unwrap();

        assert_eq!(correction_rows(&engine), 0);
    }

    #[test]
    fn reverting_restores_the_file_and_a_set_with_no_correction_is_left_alone() {
        let (_dir, engine) = engine();
        watch_session(&engine, "a", NOW - DAY);
        let recorded = exercises(&engine, "a");
        correct(&engine.db, "a", &[3, 4], SQUAT.0, Some(SQUAT.1)).unwrap();

        revert(&engine.db, "a", &[3, 0, 99]).unwrap();

        let read = exercises(&engine, "a");
        assert_eq!(read[3], recorded[3]);
        assert_eq!(read[4], named(SQUAT), "set 4 was not named");
        assert_eq!(read[0], recorded[0]);
        assert_eq!(correction_rows(&engine), 1);
        assert_eq!(
            engine.get_exercise_sets("a").unwrap()[3].corrected_from,
            None
        );

        revert(&engine.db, "a", &[4]).unwrap();
        assert_eq!(exercises(&engine, "a"), recorded);
        assert_eq!(usage(&engine, SQUAT), Some(1));
        assert_eq!(correction_rows(&engine), 0);
    }

    #[test]
    fn a_session_the_phone_recorded_is_refused_and_unchanged() {
        let (_dir, engine) = engine();
        dated(&engine, "mine", NOW - DAY);
        engine
            .db
            .execute_batch("BEGIN")
            .and_then(|()| {
                engine.db.execute(
                    "INSERT INTO exercise_sets
                     (activity_id, set_order, exercise_category, exercise_name, set_type)
                     VALUES ('mine', 0, 0, 1, 0)",
                    [],
                )
            })
            .unwrap();
        engine.db.execute_batch("COMMIT").unwrap();
        phone_session(&engine, "mine");

        let refused = correct(&engine.db, "mine", &[0], SQUAT.0, Some(SQUAT.1));

        assert!(matches!(refused, Err(CorrectionError::PhoneSession)));
        assert_eq!(stored_sets(&engine, "mine"), vec![(0, 0, Some(1))]);
        assert_eq!(correction_rows(&engine), 0);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_set_the_session_lacks_refuses_the_whole_call() {
        let (_dir, engine) = engine();
        watch_session(&engine, "a", NOW - DAY);
        let before = stored_sets(&engine, "a");

        let refused = correct(&engine.db, "a", &[2, 40], SQUAT.0, Some(SQUAT.1));

        assert!(matches!(refused, Err(CorrectionError::UnknownSet(40))));
        assert_eq!(stored_sets(&engine, "a"), before);
        assert_eq!(correction_rows(&engine), 0);
        assert_eq!(usage(&engine, SQUAT), Some(1));
    }

    #[test]
    fn an_activity_with_no_sets_refuses_a_correction() {
        let (_dir, engine) = engine();

        let refused = correct(&engine.db, "none", &[0], SQUAT.0, Some(SQUAT.1));

        assert!(matches!(refused, Err(CorrectionError::UnknownSet(0))));
    }

    #[test]
    fn no_sets_named_is_no_change() {
        let (_dir, engine) = engine();
        watch_session(&engine, "a", NOW - DAY);

        correct(&engine.db, "a", &[], SQUAT.0, Some(SQUAT.1)).unwrap();

        assert_eq!(correction_rows(&engine), 0);
    }

    #[test]
    fn a_correction_can_name_an_exercise_with_no_name() {
        let (_dir, engine) = engine();
        watch_session(&engine, "a", NOW - DAY);

        correct(&engine.db, "a", &[0], 5, None).unwrap();

        assert_eq!(exercises(&engine, "a")[0], (5, None));
        revert(&engine.db, "a", &[0]).unwrap();
        assert_eq!(exercises(&engine, "a")[0], named(BENCH));
    }

    #[test]
    fn a_correction_the_parse_lacks_stays_and_applies_to_nothing() {
        let (_dir, engine) = engine();
        watch_session(&engine, "a", NOW - DAY);
        correct(&engine.db, "a", &[8], BENCH.0, Some(BENCH.1)).unwrap();

        let shorter: Vec<_> = watch_file().into_iter().take(6).collect();
        engine.store_exercise_sets("a", &shorter).unwrap();

        assert_eq!(correction_rows(&engine), 1);
        let first_six: Vec<_> = [BENCH, BENCH, BENCH, ROW, ROW, ROW]
            .into_iter()
            .map(named)
            .collect();
        assert_eq!(exercises(&engine, "a")[..6], first_six[..]);
    }

    #[test]
    fn a_parse_that_now_agrees_with_the_choice_removes_the_correction() {
        let (_dir, engine) = engine();
        watch_session(&engine, "a", NOW - DAY);
        correct(&engine.db, "a", &[4], SQUAT.0, Some(SQUAT.1)).unwrap();

        let mut fixed = watch_file();
        fixed[4] = set_of(4, SQUAT);
        engine.store_exercise_sets("a", &fixed).unwrap();

        assert_eq!(correction_rows(&engine), 0);
        assert_eq!(exercises(&engine, "a")[4], named(SQUAT));
    }

    #[test]
    fn a_parse_that_labels_the_set_differently_keeps_the_choice_and_the_new_label() {
        let (_dir, engine) = engine();
        watch_session(&engine, "a", NOW - DAY);
        correct(&engine.db, "a", &[4], SQUAT.0, Some(SQUAT.1)).unwrap();

        let mut fixed = watch_file();
        fixed[4] = set_of(4, BENCH);
        engine.store_exercise_sets("a", &fixed).unwrap();

        let read = engine.get_exercise_sets("a").unwrap();
        assert_eq!(
            (read[4].exercise_category, read[4].exercise_name),
            named(SQUAT)
        );
        assert_eq!(read[4].corrected_from, Some((BENCH.0, Some(BENCH.1))));
    }

    fn corrected_at(engine: &PersistentEngine, id: &str, order: u32) -> i64 {
        engine
            .db
            .query_row(
                "SELECT corrected_at FROM exercise_set_corrections
                 WHERE activity_id = ?1 AND set_order = ?2",
                params![id, order],
                |row| row.get(0),
            )
            .unwrap()
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn reading_the_file_again_keeps_the_time_the_athlete_corrected_it() {
        let (_dir, engine) = engine();
        watch_session(&engine, "a", NOW - DAY);
        correct(&engine.db, "a", &[4], SQUAT.0, Some(SQUAT.1)).unwrap();
        let made = NOW - 2 * DAY;
        engine
            .db
            .execute(
                "UPDATE exercise_set_corrections SET corrected_at = ?1 WHERE activity_id = 'a'",
                [made],
            )
            .unwrap();

        engine.store_exercise_sets("a", &watch_file()).unwrap();
        assert_eq!(corrected_at(&engine, "a", 4), made);

        let mut relabelled = watch_file();
        relabelled[4] = set_of(4, BENCH);
        engine.store_exercise_sets("a", &relabelled).unwrap();
        assert_eq!(corrected_at(&engine, "a", 4), made);
    }
}
