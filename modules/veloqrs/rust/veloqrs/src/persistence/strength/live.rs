//! The live strength session's storage: reading it back, and the engine calls
//! that apply an edit and write the session after each change. The edit
//! commands and the rules behind them are in `strength::live_edit`.

use rusqlite::{Connection, Result as SqlResult};

use crate::persistence::PersistentEngine;
use crate::persistence::climb_bests::in_connection_write_txn;
use crate::persistence::exercise_usage::last_time;
use crate::persistence::settings::{setting_from, settings_keys};
use crate::persistence::strength_sessions::{
    HEART_RATE_RANGE, SessionExercise, SessionKind, StrengthSession, read_session,
};
use crate::strength::live_edit::Removal;
pub use crate::strength::live_edit::{LiveEdit, LiveError, LiveOutcome, StartFrom};
pub(crate) use crate::strength::live_edit::{prefilled_sets, prepared_from, settle_groups};
use crate::strength::plan_line::{PlanLineReading, read_line};

/// The last removal from the live session, held in memory only, so a restart
/// drops it.
#[derive(Debug, Default)]
pub(crate) struct LiveUndo {
    /// The edits made to the live session by this engine.
    edits: u64,
    /// The removal and the edit count it left, which it can be undone at.
    last: Option<(u64, Removal)>,
}

impl From<rusqlite::Error> for LiveError {
    fn from(error: rusqlite::Error) -> Self {
        LiveError::Sql(error.to_string())
    }
}

/// The rest between sets the settings hold for a new workout, `None` when
/// unset or zero.
fn default_set_rest(conn: &Connection) -> SqlResult<Option<u32>> {
    Ok(setting_from(conn, settings_keys::STRENGTH_SET_REST)?
        .and_then(|held| held.parse().ok())
        .filter(|secs| *secs > 0))
}

/// Give each exercise that brought no rest the default one. Only for a workout
/// being made: a saved or past workout keeps exactly what it holds.
fn take_default_rest(conn: &Connection, exercises: &mut [SessionExercise]) -> SqlResult<()> {
    if let Some(secs) = default_set_rest(conn)? {
        for exercise in exercises {
            exercise.rest_secs.get_or_insert(secs);
        }
    }
    Ok(())
}

/// The session in progress, read on any connection, so a screen can ask on a
/// pooled reader without the engine's write lock.
pub(crate) fn read_live(conn: &Connection) -> SqlResult<Option<StrengthSession>> {
    let id: Option<String> = conn
        .query_row(
            "SELECT id FROM strength_sessions WHERE kind = 'live'
             ORDER BY created_at DESC, id LIMIT 1",
            [],
            |row| row.get(0),
        )
        .map(Some)
        .or_else(|error| match error {
            rusqlite::Error::QueryReturnedNoRows => Ok(None),
            error => Err(error),
        })?;
    match id {
        Some(id) => read_session(conn, &id),
        None => Ok(None),
    }
}

impl PersistentEngine {
    /// The session in progress, if there is one: where a restarted app picks
    /// up.
    pub fn live_strength_session(&self) -> SqlResult<Option<StrengthSession>> {
        read_live(&self.db)
    }

    /// Start the live session from nothing or from a copy of an earlier one,
    /// with nothing done and begun at `now`: the clock, the heart rate and the
    /// file run from this call. Refused while a session is live.
    pub fn start_live_strength_session(
        &self,
        from: &StartFrom,
        now: i64,
    ) -> Result<StrengthSession, LiveError> {
        in_connection_write_txn(&self.db, |_| {
            if self.live_strength_session()?.is_some() {
                return Ok(Err(LiveError::LiveSessionExists));
            }
            let mut id = format!("strength-{now}");
            let mut attempt = 1;
            while self.get_strength_session(&id)?.is_some() {
                attempt += 1;
                id = format!("strength-{now}-{attempt}");
            }
            let mut session = match from {
                StartFrom::Blank => prepared_from(
                    &StrengthSession {
                        id: String::new(),
                        kind: SessionKind::Live,
                        name: None,
                        activity_key: None,
                        intervals_id: None,
                        started_at: None,
                        ended_at: None,
                        last_used_at: None,
                        created_at: now,
                        exercises: Vec::new(),
                        groups: Vec::new(),
                        rests: Vec::new(),
                        current_exercise: None,
                        current_set: None,
                        rest_started_at: None,
                        rest_target_secs: None,
                        heart_rate: Vec::new(),
                        notes: Vec::new(),
                    },
                    id,
                    now,
                ),
                StartFrom::Session(source) => match self.get_strength_session(source)? {
                    Some(found) if found.kind != SessionKind::Live => {
                        prepared_from(&found, id, now)
                    }
                    _ => return Ok(Err(LiveError::NoSuchSource(source.clone()))),
                },
                StartFrom::Plan(lines) => self.session_for_plan(lines, id, now)?,
                StartFrom::Activity(activity) => {
                    match self.session_for_activity(activity, id, now)? {
                        Some(session) => session,
                        None => return Ok(Err(LiveError::NoSuchSource(activity.clone()))),
                    }
                }
            };
            if matches!(from, StartFrom::Plan(_) | StartFrom::Activity(_)) {
                take_default_rest(&self.db, &mut session.exercises)?;
            }
            session.begin(now);
            self.save_strength_session(&session)?;
            self.forget_live_removal();
            Ok(Ok(session))
        })?
    }

    /// The prepared session a plan starts: its lines read one by one, an
    /// exercise named without sets taking the sets of its last time.
    fn session_for_plan(
        &self,
        lines: &[String],
        id: String,
        now: i64,
    ) -> SqlResult<StrengthSession> {
        let mut exercises: Vec<SessionExercise> = Vec::new();
        let mut notes: Vec<String> = Vec::new();
        for line in lines
            .iter()
            .map(|line| line.trim())
            .filter(|line| !line.is_empty())
        {
            match read_line(line) {
                PlanLineReading::Exercise(planned) => {
                    let mut exercise = planned.into_session_exercise();
                    if exercise.sets.is_empty()
                        && let Some(last) = last_time(
                            &self.db,
                            exercise.exercise_category,
                            exercise.exercise_name,
                            now,
                        )?
                    {
                        exercise.sets = prefilled_sets(&last, true);
                    }
                    exercises.push(exercise);
                }
                PlanLineReading::Rest { secs } => match exercises.last_mut() {
                    Some(last) => last.rest_secs = Some(secs),
                    None => notes.push(line.to_string()),
                },
                PlanLineReading::Note(note) => notes.push(note),
            }
        }
        let mut session = StrengthSession {
            id,
            kind: SessionKind::Live,
            name: None,
            activity_key: None,
            intervals_id: None,
            started_at: None,
            ended_at: None,
            last_used_at: None,
            created_at: now,
            exercises,
            groups: Vec::new(),
            rests: Vec::new(),
            current_exercise: None,
            current_set: None,
            rest_started_at: None,
            rest_target_secs: None,
            heart_rate: Vec::new(),
            notes,
        };
        session.settle_position();
        Ok(session)
    }

    /// The prepared session an activity starts: from the finished session a
    /// phone recording kept, else from the working sets in the library.
    fn session_for_activity(
        &self,
        activity: &str,
        id: String,
        now: i64,
    ) -> SqlResult<Option<StrengthSession>> {
        let kept: Option<String> = self
            .db
            .query_row(
                "SELECT id FROM strength_sessions
                 WHERE kind = 'finished' AND (activity_key = ?1 OR intervals_id = ?1)
                 ORDER BY created_at DESC, id LIMIT 1",
                [activity],
                |row| row.get(0),
            )
            .map(Some)
            .or_else(|error| match error {
                rusqlite::Error::QueryReturnedNoRows => Ok(None),
                error => Err(error),
            })?;
        if let Some(kept) = kept
            && let Some(found) = self.get_strength_session(&kept)?
        {
            return Ok(Some(prepared_from(&found, id, now)));
        }
        let rows = self.get_exercise_sets(activity)?;
        let (exercises, groups) = crate::strength::live_edit::merged_lifts(&rows);
        if exercises.is_empty() {
            return Ok(None);
        }
        let mut session = StrengthSession {
            id,
            kind: SessionKind::Live,
            name: None,
            activity_key: None,
            intervals_id: None,
            started_at: None,
            ended_at: None,
            last_used_at: None,
            created_at: now,
            exercises,
            groups,
            rests: Vec::new(),
            current_exercise: None,
            current_set: None,
            rest_started_at: None,
            rest_target_secs: None,
            heart_rate: Vec::new(),
            notes: Vec::new(),
        };
        session.settle_position();
        Ok(Some(session))
    }

    /// Make one change to the live session and store the result, in one
    /// transaction: another edit sees it whole or not at all. A refused edit
    /// stores nothing. The last removal is kept until another edit is made, so
    /// that [`LiveEdit::Undo`] can put it back once.
    pub fn edit_live_strength_session(
        &self,
        edit: &LiveEdit,
        now: i64,
    ) -> Result<LiveOutcome, LiveError> {
        let mut undo = self.live_undo();
        let mut removal = None;
        let outcome = in_connection_write_txn(&self.db, |_| {
            let Some(mut session) = self.live_strength_session()? else {
                return Ok(Err(LiveError::NoLiveSession));
            };
            let mut prefilled_days_ago = None;
            let mut carried_to = Vec::new();
            if *edit == LiveEdit::Undo {
                let edits = undo.edits;
                let held = undo.last.take_if(|(at, _)| *at == edits);
                let Some((_, held)) = held else {
                    return Ok(Err(LiveError::NothingToUndo));
                };
                session.restore(held);
            } else {
                removal = session.removal_of(edit);
                carried_to = match session.apply(edit, now) {
                    Ok(carried_to) => carried_to,
                    Err(refused) => return Ok(Err(refused)),
                };
            }
            if let LiveEdit::AddExercise { category, name } = edit {
                let added = session.exercises.len() - 1;
                take_default_rest(&self.db, &mut session.exercises[added..])?;
                if let Some(last) = last_time(&self.db, *category, *name, now)? {
                    session.exercises[added].sets = prefilled_sets(&last, session.preparing());
                    prefilled_days_ago = Some(last.days_ago);
                } else {
                    session.exercises[added].sets =
                        vec![crate::persistence::strength_sessions::SessionSet::default()];
                }
                session.settle_position();
            }
            self.save_strength_session(&session)?;
            Ok(Ok(LiveOutcome {
                session,
                prefilled_days_ago,
                carried_to,
            }))
        })??;
        undo.edits += 1;
        if let Some(removal) = removal {
            undo.last = Some((undo.edits, removal));
        }
        Ok(outcome)
    }

    fn live_undo(&self) -> std::sync::MutexGuard<'_, LiveUndo> {
        // Both fields are replaced whole, so a poisoned lock holds no half state.
        self.live_undo
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    fn forget_live_removal(&self) {
        self.live_undo().last = None;
    }

    /// Keep one heart rate reading taken at `now` on the live session. A
    /// reading is dropped when no session is live, when the session has not
    /// begun or is stopped, and when it is no heart rate (a strap off the skin reports 0);
    /// a second reading in the same second replaces the first. Nothing is
    /// filled in for a pause. Returns whether the reading was kept.
    pub fn record_live_heart_rate(&self, bpm: u32, now: i64) -> SqlResult<bool> {
        if !HEART_RATE_RANGE.contains(&bpm) {
            return Ok(false);
        }
        in_connection_write_txn(&self.db, |_| {
            let Some(session) = self.live_strength_session()? else {
                return Ok(false);
            };
            if session.started_at.is_none() || session.ended_at.is_some() {
                return Ok(false);
            }
            self.db.execute(
                "INSERT OR REPLACE INTO strength_session_heart_rate (session_id, at, bpm)
                 VALUES (?1, ?2, ?3)",
                rusqlite::params![session.id, now, bpm],
            )?;
            Ok(true)
        })
    }

    /// Drop the live session and everything in it. The library is unchanged:
    /// a live session wrote nothing there.
    pub fn discard_live_strength_session(&self) -> SqlResult<()> {
        in_connection_write_txn(&self.db, |_| {
            if let Some(session) = self.live_strength_session()? {
                for table in &crate::persistence::strength_sessions::SESSION_TABLES[1..] {
                    self.db.execute(
                        &format!("DELETE FROM {table} WHERE session_id = ?1"),
                        [&session.id],
                    )?;
                }
                self.db
                    .execute("DELETE FROM strength_sessions WHERE id = ?1", [&session.id])?;
            }
            self.forget_live_removal();
            Ok(())
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fit::FitExerciseSet;
    use crate::persistence::strength_sessions::{SessionRest, SessionSet};
    use crate::strength::weight::WeightUnit;
    use tempfile::TempDir;

    const DAY: i64 = 86_400;
    const NOW: i64 = 1_800_000_000;

    const BENCH: (u16, u16) = (0, 1);
    const ROW: (u16, u16) = (23, 2);

    fn set(reps: u32, weight: f64) -> SessionSet {
        SessionSet {
            reps: Some(reps),
            weight_kg: Some(weight),
            ..SessionSet::default()
        }
    }

    fn exercise(exercise: (u16, u16), sets: Vec<SessionSet>) -> SessionExercise {
        SessionExercise {
            exercise_category: exercise.0,
            exercise_name: Some(exercise.1),
            sets,
            ..SessionExercise::default()
        }
    }

    fn live(exercises: Vec<SessionExercise>) -> StrengthSession {
        let mut session = StrengthSession {
            id: "live-1".to_string(),
            kind: SessionKind::Live,
            name: None,
            activity_key: None,
            intervals_id: None,
            started_at: Some(NOW),
            ended_at: None,
            last_used_at: None,
            created_at: NOW,
            exercises,
            groups: Vec::new(),
            rests: Vec::new(),
            current_exercise: None,
            current_set: None,
            rest_started_at: None,
            rest_target_secs: None,
            heart_rate: Vec::new(),
            notes: Vec::new(),
        };
        session.settle_position();
        session
    }

    fn reps_of(session: &StrengthSession, exercise: usize) -> Vec<Option<u32>> {
        session.exercises[exercise]
            .sets
            .iter()
            .map(|s| s.reps)
            .collect()
    }

    fn weights_of(session: &StrengthSession, exercise: usize) -> Vec<Option<f64>> {
        session.exercises[exercise]
            .sets
            .iter()
            .map(|s| s.weight_kg)
            .collect()
    }

    fn position(session: &StrengthSession) -> Option<(u32, u32)> {
        session.current_exercise.zip(session.current_set)
    }

    fn three_sets(reps: [u32; 3]) -> StrengthSession {
        live(vec![exercise(
            BENCH,
            reps.iter().map(|&r| set(r, 40.0)).collect(),
        )])
    }

    #[test]
    fn a_change_moves_the_sets_below_it_that_held_the_same_value() {
        // (label, starting reps, set changed, its new reps, reps after)
        let cases = [
            (
                "a_change_carries_down_through_the_sets_that_held_the_same_value",
                [20, 20, 10],
                0,
                18,
                [Some(18), Some(18), Some(10)],
            ),
            (
                "a_change_never_moves_a_set_above_it",
                [10, 10, 10],
                1,
                12,
                [Some(10), Some(12), Some(12)],
            ),
        ];
        for (label, reps, changed, new_reps, expected) in cases {
            let mut session = three_sets(reps);
            session.set_reps(0, changed, Some(new_reps)).unwrap();
            assert_eq!(reps_of(&session, 0), expected, "{label}");
        }
    }

    #[test]
    fn a_change_stops_at_the_first_set_that_differs() {
        let mut session = three_sets([12, 10, 8]);
        session.set_reps(0, 0, Some(10)).unwrap();
        assert_eq!(reps_of(&session, 0), [Some(10), Some(10), Some(8)]);

        let mut session = three_sets([12, 10, 12]);
        session.set_reps(0, 0, Some(14)).unwrap();
        assert_eq!(reps_of(&session, 0), [Some(14), Some(10), Some(12)]);
    }

    #[test]
    fn a_change_never_moves_a_done_set_and_stops_there() {
        let mut session = three_sets([10, 10, 10]);
        session.complete_set(0, 1, None, NOW).unwrap();
        session.set_reps(0, 0, Some(12)).unwrap();
        assert_eq!(reps_of(&session, 0), [Some(12), Some(10), Some(10)]);
        assert!(session.exercises[0].sets[1].done);

        let mut session = three_sets([10, 10, 10]);
        session.complete_set(0, 2, None, NOW).unwrap();
        session.set_reps(0, 0, Some(12)).unwrap();
        assert_eq!(reps_of(&session, 0), [Some(12), Some(12), Some(10)]);
    }

    #[test]
    fn the_edited_set_itself_changes_even_when_done() {
        let mut session = three_sets([10, 10, 10]);
        session.complete_set(0, 0, None, NOW).unwrap();
        session.set_reps(0, 0, Some(9)).unwrap();
        assert_eq!(reps_of(&session, 0), [Some(9), Some(9), Some(9)]);
        assert!(session.exercises[0].sets[0].done);
    }

    #[test]
    fn weight_and_duration_follow_the_same_rule() {
        let mut session = live(vec![exercise(
            BENCH,
            vec![set(8, 60.0), set(8, 60.0), set(8, 57.5)],
        )]);
        session.set_weight(0, 0, Some(62.5)).unwrap();
        assert_eq!(
            weights_of(&session, 0),
            [Some(62.5), Some(62.5), Some(57.5)]
        );

        let hold = |secs: f64| SessionSet {
            duration_secs: Some(secs),
            ..SessionSet::default()
        };
        let mut session = live(vec![exercise(
            BENCH,
            vec![hold(30.0), hold(30.0), hold(20.0)],
        )]);
        session.set_duration(0, 0, Some(45.0)).unwrap();
        let durations: Vec<_> = session.exercises[0]
            .sets
            .iter()
            .map(|s| s.duration_secs)
            .collect();
        assert_eq!(durations, [Some(45.0), Some(45.0), Some(20.0)]);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_set_with_no_value_is_not_the_same_as_one_with_a_value() {
        let mut session = live(vec![exercise(
            BENCH,
            vec![set(10, 40.0), SessionSet::default()],
        )]);
        session.set_reps(0, 0, Some(12)).unwrap();
        assert_eq!(reps_of(&session, 0), [Some(12), None]);
    }

    #[test]
    fn changes_before_the_session_begins_change_the_plan_too() {
        let mut session = three_sets([20, 20, 10]);
        session.started_at = None;
        for s in &mut session.exercises[0].sets {
            s.planned_reps = s.reps;
        }
        session.set_reps(0, 0, Some(18)).unwrap();
        let planned: Vec<_> = session.exercises[0]
            .sets
            .iter()
            .map(|s| s.planned_reps)
            .collect();
        assert_eq!(planned, [Some(18), Some(18), Some(10)]);
    }

    #[test]
    fn changes_during_the_session_leave_the_plan_alone() {
        let mut session = three_sets([20, 20, 10]);
        for s in &mut session.exercises[0].sets {
            s.planned_reps = s.reps;
        }
        session.set_reps(0, 0, Some(18)).unwrap();
        let planned: Vec<_> = session.exercises[0]
            .sets
            .iter()
            .map(|s| s.planned_reps)
            .collect();
        assert_eq!(planned, [Some(20), Some(20), Some(10)]);
    }

    #[test]
    fn plus_copies_the_set_into_the_row_below_it() {
        let mut session = live(vec![exercise(
            BENCH,
            vec![set(12, 40.0), set(10, 45.0), set(8, 50.0)],
        )]);
        session.complete_set(0, 0, None, NOW).unwrap();
        session.add_set(0, Some(0)).unwrap();
        assert_eq!(
            reps_of(&session, 0),
            [Some(12), Some(12), Some(10), Some(8)]
        );
        assert_eq!(
            weights_of(&session, 0),
            [Some(40.0), Some(40.0), Some(45.0), Some(50.0)]
        );
        assert!(session.exercises[0].sets[0].done);
        assert!(!session.exercises[0].sets[1].done);
        assert_eq!(session.exercises[0].sets[1].done_at, None);
    }

    #[test]
    fn plus_on_an_exercise_copies_its_last_set_or_starts_empty() {
        let mut session = three_sets([12, 10, 8]);
        session.add_set(0, None).unwrap();
        assert_eq!(reps_of(&session, 0), [Some(12), Some(10), Some(8), Some(8)]);

        let mut session = live(vec![exercise(BENCH, Vec::new())]);
        session.add_set(0, None).unwrap();
        assert_eq!(
            session.exercises[0].sets,
            vec![crate::persistence::strength_sessions::SessionSet::default()]
        );
    }

    #[test]
    fn a_set_added_above_the_current_one_keeps_the_position_on_the_same_set() {
        let mut session = three_sets([12, 10, 8]);
        session.select_set(0, 2).unwrap();
        session.add_set(0, Some(0)).unwrap();
        assert_eq!(position(&session), Some((0, 3)));
    }

    #[test]
    fn any_set_may_be_done_next_and_the_position_moves_on_from_it() {
        let mut session = live(vec![
            exercise(BENCH, vec![set(8, 40.0), set(8, 40.0), set(8, 40.0)]),
            exercise(ROW, vec![set(10, 30.0), set(10, 30.0)]),
        ]);
        assert_eq!(position(&session), Some((0, 0)));

        session.select_set(1, 1).unwrap();
        assert_eq!(position(&session), Some((1, 1)));
        session.complete_set(1, 1, None, NOW + 10).unwrap();
        assert!(session.exercises[1].sets[1].done);
        assert_eq!(position(&session), Some((0, 0)));

        session.complete_set(0, 0, None, NOW + 20).unwrap();
        assert_eq!(position(&session), Some((0, 1)));
        session.complete_set(0, 2, None, NOW + 30).unwrap();
        assert_eq!(position(&session), Some((1, 0)));
        session.complete_set(1, 0, None, NOW + 40).unwrap();
        assert_eq!(position(&session), Some((0, 1)));
        session.complete_set(0, 1, None, NOW + 50).unwrap();
        assert_eq!(position(&session), None);
        assert_eq!(session.exercises[0].sets[2].done_at, Some(NOW + 30));
    }

    #[test]
    fn exercises_in_a_group_alternate_set_by_set() {
        let mut session = live(vec![
            exercise(BENCH, vec![set(8, 40.0), set(8, 40.0)]),
            exercise(ROW, vec![set(10, 30.0), set(10, 30.0)]),
        ]);
        session.group_exercises(1, 0).unwrap();
        let order = [(0, 0), (1, 0), (0, 1), (1, 1)];
        for (index, &(e, s)) in order.iter().enumerate() {
            assert_eq!(position(&session), Some((e, s)), "step {index}");
            session
                .complete_set(e, s, None, NOW + index as i64)
                .unwrap();
        }
        assert_eq!(position(&session), None);
    }

    #[test]
    fn a_weight_step_takes_the_equipment_size_and_flows_down() {
        let mut session = three_sets([8, 8, 8]);
        session
            .apply(
                &LiveEdit::StepWeight {
                    exercise: 0,
                    set: 0,
                    direction: 1,
                    unit: WeightUnit::Kilogram,
                },
                NOW,
            )
            .unwrap();
        assert_eq!(
            weights_of(&session, 0),
            [Some(42.5), Some(42.5), Some(42.5)]
        );

        session
            .apply(
                &LiveEdit::StepWeight {
                    exercise: 0,
                    set: 1,
                    direction: -1,
                    unit: WeightUnit::Kilogram,
                },
                NOW,
            )
            .unwrap();
        assert_eq!(
            weights_of(&session, 0),
            [Some(42.5), Some(40.0), Some(40.0)]
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_weight_step_from_nothing_starts_at_one_step_and_never_goes_below_zero() {
        let mut session = live(vec![exercise(
            BENCH,
            vec![SessionSet::default(), SessionSet::default()],
        )]);
        let step = |direction| LiveEdit::StepWeight {
            exercise: 0,
            set: 0,
            direction,
            unit: WeightUnit::Kilogram,
        };
        session.apply(&step(-1), NOW).unwrap();
        assert_eq!(weights_of(&session, 0), [Some(0.0), Some(0.0)]);
        session.apply(&step(1), NOW).unwrap();
        assert_eq!(weights_of(&session, 0), [Some(2.5), Some(2.5)]);
    }

    #[test]
    fn a_reps_step_moves_by_one_and_stops_at_one() {
        let mut session = three_sets([2, 2, 5]);
        let step = |set, direction| LiveEdit::StepReps {
            exercise: 0,
            set,
            direction,
        };
        session.apply(&step(0, -1), NOW).unwrap();
        assert_eq!(reps_of(&session, 0), [Some(1), Some(1), Some(5)]);
        session.apply(&step(0, -1), NOW).unwrap();
        assert_eq!(reps_of(&session, 0), [Some(1), Some(1), Some(5)]);
        session.apply(&step(2, 1), NOW).unwrap();
        assert_eq!(reps_of(&session, 0), [Some(1), Some(1), Some(6)]);
    }

    #[test]
    fn a_duration_step_moves_by_five_seconds_and_stops_at_five() {
        let mut session = live(vec![exercise(
            BENCH,
            vec![SessionSet {
                duration_secs: Some(10.0),
                ..SessionSet::default()
            }],
        )]);
        let step = |direction| LiveEdit::StepDuration {
            exercise: 0,
            set: 0,
            direction,
        };
        session.apply(&step(1), NOW).unwrap();
        assert_eq!(session.exercises[0].sets[0].duration_secs, Some(15.0));
        for _ in 0..4 {
            session.apply(&step(-1), NOW).unwrap();
        }
        assert_eq!(session.exercises[0].sets[0].duration_secs, Some(5.0));
    }

    #[test]
    fn reopening_a_done_set_makes_it_the_current_one() {
        let mut session = three_sets([8, 8, 8]);
        session.complete_set(0, 0, None, NOW).unwrap();
        session.reopen_set(0, 0).unwrap();
        assert!(!session.exercises[0].sets[0].done);
        assert_eq!(session.exercises[0].sets[0].done_at, None);
        assert_eq!(position(&session), Some((0, 0)));
    }

    #[test]
    fn an_index_that_names_nothing_is_refused_and_changes_nothing() {
        let mut session = three_sets([8, 8, 8]);
        let before = session.clone();
        assert_eq!(
            session.set_reps(1, 0, Some(5)),
            Err(LiveError::NoSuchExercise(1))
        );
        assert_eq!(
            session.complete_set(0, 3, None, NOW),
            Err(LiveError::NoSuchSet {
                exercise: 0,
                set: 3
            })
        );
        assert_eq!(session, before);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_change_reports_the_sets_it_carried_to() {
        let mut session = three_sets([10, 10, 10]);
        assert_eq!(session.set_reps(0, 0, Some(12)), Ok(vec![1, 2]));

        let mut session = three_sets([10, 10, 8]);
        assert_eq!(session.set_reps(0, 0, Some(12)), Ok(vec![1]));

        let mut session = three_sets([10, 10, 10]);
        assert_eq!(session.set_reps(0, 1, Some(12)), Ok(vec![2]));

        let mut session = three_sets([10, 10, 10]);
        session.complete_set(0, 1, None, NOW).unwrap();
        assert_eq!(session.set_reps(0, 0, Some(12)), Ok(vec![]));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn zero_reps_are_refused_and_zero_weight_is_not() {
        let mut session = three_sets([10, 10, 10]);
        let before = session.clone();
        assert_eq!(
            session.set_reps(0, 0, Some(0)),
            Err(LiveError::InvalidValue)
        );
        assert_eq!(session, before);

        assert!(session.set_weight(0, 0, Some(0.0)).is_ok());
        assert!(session.set_duration(0, 0, Some(0.0)).is_ok());
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_negative_or_non_finite_weight_is_refused_and_stores_nothing() {
        for bad in [-1.0, -0.5, f64::NAN, f64::INFINITY, f64::NEG_INFINITY] {
            let mut session = three_sets([8, 8, 8]);
            let before = session.clone();
            assert_eq!(
                session.set_weight(0, 0, Some(bad)),
                Err(LiveError::InvalidValue),
                "weight {bad}"
            );
            assert_eq!(session, before, "weight {bad}");

            let mut session = live(vec![exercise(
                BENCH,
                vec![
                    SessionSet {
                        duration_secs: Some(30.0),
                        ..SessionSet::default()
                    },
                    SessionSet {
                        duration_secs: Some(30.0),
                        ..SessionSet::default()
                    },
                ],
            )]);
            let before = session.clone();
            assert_eq!(
                session.set_duration(0, 0, Some(bad)),
                Err(LiveError::InvalidValue),
                "duration {bad}"
            );
            assert_eq!(session, before, "duration {bad}");
        }
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_set_with_nothing_to_record_cannot_be_ticked() {
        let mut session = live(vec![exercise(
            BENCH,
            vec![SessionSet::default(), set(8, 40.0)],
        )]);
        let before = session.clone();
        assert_eq!(
            session.complete_set(0, 0, None, NOW + 60),
            Err(LiveError::NothingToRecord)
        );
        assert_eq!(session, before);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_refused_tick_does_not_begin_a_session_being_prepared() {
        let mut session = live(vec![exercise(
            BENCH,
            vec![crate::persistence::strength_sessions::SessionSet::default()],
        )]);
        session.started_at = None;
        let before = session.clone();
        assert_eq!(
            session.complete_set(0, 0, None, NOW),
            Err(LiveError::NothingToRecord)
        );
        assert_eq!(session.started_at, None);
        assert_eq!(session, before);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_set_with_only_a_duration_can_be_ticked() {
        let mut session = live(vec![exercise(
            BENCH,
            vec![SessionSet {
                duration_secs: Some(45.0),
                ..SessionSet::default()
            }],
        )]);
        session.complete_set(0, 0, None, NOW).unwrap();
        assert!(session.exercises[0].sets[0].done);
    }

    #[test]
    fn dragging_an_exercise_moves_it_and_the_position_follows_the_set() {
        let mut session = live(vec![
            exercise(BENCH, vec![set(8, 40.0)]),
            exercise(ROW, vec![set(10, 30.0)]),
            exercise((7, 4), vec![set(12, 10.0)]),
        ]);
        session.select_set(0, 0).unwrap();
        session.move_exercise(0, 2).unwrap();
        let order: Vec<_> = session
            .exercises
            .iter()
            .map(|e| e.exercise_category)
            .collect();
        assert_eq!(order, [23, 7, 0]);
        assert_eq!(position(&session), Some((2, 0)));

        session.move_exercise(2, 0).unwrap();
        assert_eq!(position(&session), Some((0, 0)));
    }

    #[test]
    fn dropping_an_exercise_on_another_groups_them_side_by_side() {
        let mut session = live(vec![
            exercise(BENCH, vec![set(8, 40.0)]),
            exercise(ROW, vec![set(10, 30.0)]),
            exercise((7, 4), vec![set(12, 10.0)]),
        ]);
        session.group_exercises(2, 0).unwrap();
        let order: Vec<_> = session
            .exercises
            .iter()
            .map(|e| (e.exercise_category, e.group_no.is_some()))
            .collect();
        assert_eq!(order, [(0, true), (7, true), (23, false)]);
        assert_eq!(session.exercises[0].group_no, session.exercises[1].group_no);

        session.ungroup(1).unwrap();
        assert_eq!(session.exercises[0].group_no, None);
        assert_eq!(session.exercises[1].group_no, None);
        assert!(session.groups.is_empty());
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_unset_rest_and_an_off_rest_both_read_as_no_timed_rest() {
        let mut session = live(vec![
            exercise(BENCH, vec![set(8, 40.0)]),
            exercise(ROW, vec![set(10, 30.0)]),
            exercise((7, 4), vec![set(12, 10.0)]),
        ]);
        assert_eq!(session.rest_secs_after(0), None);
        session.set_exercise_rest(0, Some(0)).unwrap();
        assert_eq!(session.rest_secs_after(0), None);
        session.set_exercise_rest(0, Some(120)).unwrap();
        assert_eq!(session.rest_secs_after(0), Some(120));
        session.set_exercise_rest(0, None).unwrap();
        assert_eq!(session.rest_secs_after(0), None);

        session.set_exercise_rest(2, Some(45)).unwrap();
        session.group_exercises(2, 1).unwrap();
        let group = session.exercises[1].group_no.unwrap();
        assert_eq!(session.rest_secs_after(2), Some(45));
        session.set_group_rest(group, Some(0)).unwrap();
        assert_eq!(session.rest_secs_after(2), None);
        session.set_group_rest(group, None).unwrap();
        assert_eq!(session.rest_secs_after(1), None);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_tick_starts_the_rest_unless_no_set_is_left() {
        let mut session = live(vec![exercise(BENCH, vec![set(8, 40.0), set(8, 40.0)])]);
        session.set_exercise_rest(0, Some(90)).unwrap();

        session.complete_set(0, 0, None, NOW).unwrap();
        assert_eq!(session.rest_started_at, Some(NOW));

        session.complete_set(0, 1, None, NOW + 95).unwrap();
        assert_eq!(session.rest_started_at, None);
        assert_eq!(
            session.rests,
            vec![SessionRest {
                started_at: Some(NOW),
                duration_secs: Some(95.0)
            }]
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_tick_with_no_rest_planned_starts_a_rest_that_counts_up() {
        let mut session = live(vec![exercise(BENCH, vec![set(8, 40.0), set(8, 40.0)])]);
        session.complete_set(0, 0, None, NOW).unwrap();
        assert_eq!(session.rest_started_at, Some(NOW));
        assert_eq!(session.rest_target_secs, None);
        let focus = session.focus_state(WeightUnit::Kilogram, &Default::default());
        assert_eq!(focus.phase, crate::strength::focus::FocusPhase::Rest);
        assert_eq!(focus.rest_secs, None);
        assert_eq!(focus.rest_ends_at, None);

        session.complete_set(0, 1, None, NOW + 75).unwrap();
        assert_eq!(session.rest_started_at, None);
        assert_eq!(
            session.rests,
            vec![SessionRest {
                started_at: Some(NOW),
                duration_secs: Some(75.0)
            }]
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_tick_with_a_rest_set_to_off_starts_a_rest_that_counts_up() {
        let mut session = live(vec![exercise(BENCH, vec![set(8, 40.0), set(8, 40.0)])]);
        session.set_exercise_rest(0, Some(0)).unwrap();
        session.complete_set(0, 0, None, NOW).unwrap();
        assert_eq!(session.rest_started_at, Some(NOW));
        assert_eq!(session.rest_target_secs, None);
        assert_eq!(
            session
                .focus_state(WeightUnit::Kilogram, &Default::default())
                .rest_ends_at,
            None
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_tick_with_no_rest_planned_in_a_group_waits_for_the_round() {
        let mut session = live(vec![
            exercise(BENCH, vec![set(8, 40.0), set(8, 40.0)]),
            exercise(ROW, vec![set(10, 30.0), set(10, 30.0)]),
        ]);
        session.group_exercises(1, 0).unwrap();

        session.complete_set(0, 0, None, NOW).unwrap();
        assert_eq!(session.rest_started_at, None);
        assert_eq!(position(&session), Some((1, 0)));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn in_a_group_the_rest_waits_for_the_end_of_the_round() {
        let mut session = live(vec![
            exercise(BENCH, vec![set(8, 40.0), set(8, 40.0)]),
            exercise(ROW, vec![set(10, 30.0), set(10, 30.0)]),
        ]);
        session.group_exercises(1, 0).unwrap();
        let group = session.exercises[0].group_no.unwrap();
        session.set_group_rest(group, Some(60)).unwrap();

        session.complete_set(0, 0, None, NOW).unwrap();
        assert_eq!(session.rest_started_at, None);
        assert_eq!(position(&session), Some((1, 0)));

        session.complete_set(1, 0, None, NOW + 20).unwrap();
        assert_eq!(session.rest_started_at, Some(NOW + 20));
        assert_eq!(position(&session), Some((0, 1)));

        session.complete_set(0, 1, None, NOW + 80).unwrap();
        assert_eq!(session.rest_started_at, None);
        assert_eq!(session.rests.len(), 1);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn reopening_the_set_just_ticked_takes_back_its_rest() {
        let mut session = live(vec![exercise(BENCH, vec![set(8, 40.0), set(8, 40.0)])]);
        session.set_exercise_rest(0, Some(90)).unwrap();
        session.complete_set(0, 0, None, NOW).unwrap();
        assert_eq!(session.rest_started_at, Some(NOW));

        session.reopen_set(0, 0).unwrap();
        assert_eq!(session.rest_started_at, None);
        assert!(session.rests.is_empty());
        assert_eq!(position(&session), Some((0, 0)));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn reopening_an_earlier_set_leaves_the_running_rest() {
        let mut session = live(vec![exercise(
            BENCH,
            vec![set(8, 40.0), set(8, 40.0), set(8, 40.0)],
        )]);
        session.set_exercise_rest(0, Some(90)).unwrap();
        session.complete_set(0, 0, None, NOW).unwrap();
        session.complete_set(0, 1, None, NOW + 60).unwrap();

        session.reopen_set(0, 0).unwrap();
        assert_eq!(session.rest_started_at, Some(NOW + 60));
    }

    #[test]
    fn rest_is_planned_per_exercise_or_group_and_recorded_as_it_happens() {
        let mut session = live(vec![
            exercise(BENCH, vec![set(8, 40.0), set(8, 40.0)]),
            exercise(ROW, vec![set(10, 30.0)]),
            exercise((7, 4), vec![set(12, 10.0)]),
        ]);
        session.set_exercise_rest(0, Some(90)).unwrap();
        session.group_exercises(2, 1).unwrap();
        let group = session.exercises[1].group_no.unwrap();
        session.set_group_rest(group, Some(150)).unwrap();
        assert_eq!(session.rest_secs_after(0), Some(90));
        assert_eq!(session.rest_secs_after(1), Some(150));
        assert_eq!(session.rest_secs_after(2), Some(150));

        session.complete_set(0, 0, None, NOW).unwrap();
        assert_eq!(session.rest_started_at, Some(NOW));
        session.start_rest(NOW + 6);
        assert_eq!(session.rest_started_at, Some(NOW));
        session.complete_set(0, 1, None, NOW + 90).unwrap();
        assert_eq!(session.rest_started_at, Some(NOW + 90));
        assert_eq!(
            session.rests,
            vec![SessionRest {
                started_at: Some(NOW),
                duration_secs: Some(90.0)
            }]
        );
        session.end_rest(NOW + 100);
        assert_eq!(session.rests.len(), 2);
    }

    fn engine() -> (TempDir, PersistentEngine) {
        let dir = TempDir::new().unwrap();
        let engine = PersistentEngine::new(dir.path().join("routes.db").to_str().unwrap()).unwrap();
        (dir, engine)
    }

    fn library_set(order: u32, exercise: (u16, u16), reps: u16, weight: f64) -> FitExerciseSet {
        FitExerciseSet {
            set_order: order,
            exercise_category: exercise.0,
            exercise_name: Some(exercise.1),
            set_type: 0,
            repetitions: Some(reps),
            weight_kg: Some(weight),
            duration_secs: None,
            start_time: None,
            corrected_from: None,
        }
    }

    fn watch_session(engine: &PersistentEngine, id: &str, date: i64, sets: &[FitExerciseSet]) {
        engine
            .db
            .execute(
                "INSERT OR REPLACE INTO activity_metrics
                 (activity_id, name, date, distance, moving_time, elapsed_time,
                  elevation_gain, sport_type)
                 VALUES (?1, 'Weights', ?2, 0, 0, 0, 0, 'WeightTraining')",
                rusqlite::params![id, date],
            )
            .unwrap();
        engine.store_exercise_sets(id, sets).unwrap();
    }

    /// Add one exercise with a single done set, so the session can be finished.
    fn complete_one_set(engine: &PersistentEngine, now: i64) {
        add(engine, BENCH, now);
        for edit in [
            LiveEdit::AddSet {
                exercise: 0,
                after: None,
            },
            LiveEdit::SetReps {
                exercise: 0,
                set: 0,
                value: Some(5),
            },
            LiveEdit::CompleteSet {
                exercise: 0,
                set: 0,
                done: None,
            },
        ] {
            engine.edit_live_strength_session(&edit, now).unwrap();
        }
    }

    /// Finish the live session through the recording path, under the key
    /// `local-recording-<id>`, and read the stored session back.
    fn finish(dir: &TempDir, engine: &PersistentEngine, id: &str, now: i64) -> StrengthSession {
        use crate::strength::recording::{FinishRecording, StrengthFinish};
        let session_id = engine.live_strength_session().unwrap().unwrap().id;
        let finished = engine
            .finish_strength_recording(&FinishRecording {
                recording_id: id,
                name: "Strength",
                athlete_id: None,
                now,
                rpe: None,
                keep_on_device: true,
                files_root: dir.path(),
                save_as_workout: false,
            })
            .unwrap();
        assert!(matches!(finished, StrengthFinish::Finished(_)));
        engine.get_strength_session(&session_id).unwrap().unwrap()
    }

    fn add(engine: &PersistentEngine, exercise: (u16, u16), now: i64) -> LiveOutcome {
        engine
            .edit_live_strength_session(
                &LiveEdit::AddExercise {
                    category: exercise.0,
                    name: Some(exercise.1),
                },
                now,
            )
            .unwrap()
    }

    #[test]
    fn adding_an_exercise_fills_its_sets_from_the_latest_session_that_did_it() {
        let (_dir, engine) = engine();
        watch_session(
            &engine,
            "older",
            NOW - 20 * DAY,
            &[
                library_set(0, BENCH, 5, 30.0),
                library_set(1, BENCH, 5, 30.0),
            ],
        );
        watch_session(
            &engine,
            "latest",
            NOW - 3 * DAY - 100,
            &[
                library_set(0, ROW, 10, 50.0),
                library_set(1, BENCH, 12, 40.0),
                library_set(2, BENCH, 10, 40.0),
                library_set(3, BENCH, 8, 42.5),
            ],
        );
        engine
            .start_live_strength_session(&StartFrom::Blank, NOW)
            .unwrap();

        let outcome = add(&engine, BENCH, NOW);

        assert_eq!(outcome.prefilled_days_ago, Some(3));
        let sets = &outcome.session.exercises[0].sets;
        let values: Vec<_> = sets.iter().map(|s| (s.reps, s.weight_kg)).collect();
        assert_eq!(
            values,
            [
                (Some(12), Some(40.0)),
                (Some(10), Some(40.0)),
                (Some(8), Some(42.5))
            ]
        );
        assert!(sets.iter().all(|s| !s.done));
        assert_eq!(position(&outcome.session), Some((0, 0)));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_first_time_lift_is_added_with_one_blank_set() {
        let (_dir, engine) = engine();
        engine
            .start_live_strength_session(&StartFrom::Blank, NOW)
            .unwrap();
        let outcome = add(&engine, BENCH, NOW);

        assert_eq!(outcome.prefilled_days_ago, None);
        let sets = &outcome.session.exercises[0].sets;
        assert_eq!(sets.len(), 1);
        assert_eq!(sets[0], SessionSet::default());
        assert_eq!(position(&outcome.session), Some((0, 0)));
    }

    #[test]
    fn adding_an_exercise_prefills_from_a_phone_recorded_session_too() {
        let (dir, engine) = engine();
        engine
            .start_live_strength_session(&StartFrom::Blank, NOW - 2 * DAY)
            .unwrap();
        add(&engine, BENCH, NOW - 2 * DAY);
        engine
            .edit_live_strength_session(
                &LiveEdit::AddSet {
                    exercise: 0,
                    after: None,
                },
                NOW - 2 * DAY,
            )
            .unwrap();
        engine
            .edit_live_strength_session(
                &LiveEdit::SetReps {
                    exercise: 0,
                    set: 0,
                    value: Some(6),
                },
                NOW - 2 * DAY,
            )
            .unwrap();
        engine
            .edit_live_strength_session(
                &LiveEdit::CompleteSet {
                    exercise: 0,
                    set: 0,
                    done: None,
                },
                NOW - 2 * DAY + 60,
            )
            .unwrap();
        finish(&dir, &engine, "r1", NOW - 2 * DAY + 600);

        engine
            .start_live_strength_session(&StartFrom::Blank, NOW)
            .unwrap();
        let outcome = add(&engine, BENCH, NOW);

        assert_eq!(outcome.prefilled_days_ago, Some(1));
        assert_eq!(outcome.session.exercises[0].sets.len(), 1);
        assert_eq!(outcome.session.exercises[0].sets[0].reps, Some(6));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_new_exercise_starts_empty() {
        let (_dir, engine) = engine();
        watch_session(
            &engine,
            "past",
            NOW - DAY,
            &[library_set(0, BENCH, 12, 40.0)],
        );
        engine
            .start_live_strength_session(&StartFrom::Blank, NOW)
            .unwrap();

        let outcome = add(&engine, ROW, NOW);

        assert_eq!(outcome.prefilled_days_ago, None);
        assert_eq!(outcome.session.exercises[0].sets.len(), 1);
        assert_eq!(position(&outcome.session), Some((0, 0)));
    }

    #[test]
    fn a_reopened_engine_resumes_the_session_at_the_same_set() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("routes.db");
        let engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
        watch_session(
            &engine,
            "past",
            NOW - DAY,
            &[
                library_set(0, BENCH, 12, 40.0),
                library_set(1, BENCH, 10, 40.0),
                library_set(2, ROW, 10, 30.0),
            ],
        );
        engine
            .start_live_strength_session(&StartFrom::Blank, NOW)
            .unwrap();
        add(&engine, BENCH, NOW);
        add(&engine, ROW, NOW);
        for edit in [
            LiveEdit::SelectSet {
                exercise: 1,
                set: 0,
            },
            LiveEdit::CompleteSet {
                exercise: 1,
                set: 0,
                done: None,
            },
            LiveEdit::StartRest,
        ] {
            engine.edit_live_strength_session(&edit, NOW + 30).unwrap();
        }
        let before = engine.live_strength_session().unwrap().unwrap();
        drop(engine);

        let reopened = PersistentEngine::new(path.to_str().unwrap()).unwrap();
        let after = reopened.live_strength_session().unwrap().unwrap();

        assert_eq!(after, before);
        assert_eq!(position(&after), Some((0, 0)));
        assert!(after.exercises[1].sets[0].done);
        assert_eq!(after.rest_started_at, Some(NOW + 30));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_adjusted_rest_survives_a_reopen() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("routes.db");
        let engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
        engine
            .start_live_strength_session(&StartFrom::Blank, NOW)
            .unwrap();
        add(&engine, BENCH, NOW);
        for edit in [
            LiveEdit::ExerciseRest {
                exercise: 0,
                secs: Some(90),
            },
            LiveEdit::AddSet {
                exercise: 0,
                after: None,
            },
            LiveEdit::AddSet {
                exercise: 0,
                after: None,
            },
            LiveEdit::SetReps {
                exercise: 0,
                set: 0,
                value: Some(8),
            },
            LiveEdit::CompleteSet {
                exercise: 0,
                set: 0,
                done: None,
            },
            LiveEdit::AdjustRest { direction: 1 },
        ] {
            engine.edit_live_strength_session(&edit, NOW + 30).unwrap();
        }
        drop(engine);

        let reopened = PersistentEngine::new(path.to_str().unwrap()).unwrap();
        let after = reopened.live_strength_session().unwrap().unwrap();
        assert_eq!(after.rest_target_secs, Some(105));
        assert_eq!(
            after
                .focus_state(WeightUnit::Kilogram, &Default::default())
                .rest_ends_at,
            Some(NOW + 135)
        );
    }

    #[test]
    fn every_change_is_stored_before_the_call_returns() {
        let (_dir, engine) = engine();
        engine
            .start_live_strength_session(&StartFrom::Blank, NOW)
            .unwrap();
        let outcome = add(&engine, ROW, NOW);
        assert_eq!(
            engine.get_strength_session(&outcome.session.id).unwrap(),
            Some(outcome.session)
        );
    }

    #[test]
    fn only_one_session_is_live_at_a_time() {
        let (_dir, engine) = engine();
        engine
            .start_live_strength_session(&StartFrom::Blank, NOW)
            .unwrap();
        assert_eq!(
            engine.start_live_strength_session(&StartFrom::Blank, NOW + 1),
            Err(LiveError::LiveSessionExists)
        );
    }

    #[test]
    fn an_edit_with_no_live_session_is_refused() {
        let (_dir, engine) = engine();
        assert_eq!(
            engine.edit_live_strength_session(&LiveEdit::StartRest, NOW),
            Err(LiveError::NoLiveSession)
        );
        assert_eq!(engine.live_strength_session().unwrap(), None);
    }

    #[test]
    fn a_refused_edit_leaves_the_stored_session_as_it_was() {
        let (_dir, engine) = engine();
        engine
            .start_live_strength_session(&StartFrom::Blank, NOW)
            .unwrap();
        let before = engine.live_strength_session().unwrap();
        let refused = engine.edit_live_strength_session(
            &LiveEdit::CompleteSet {
                exercise: 4,
                set: 0,
                done: None,
            },
            NOW,
        );
        assert_eq!(refused, Err(LiveError::NoSuchExercise(4)));
        assert_eq!(engine.live_strength_session().unwrap(), before);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_edit_answers_the_sets_it_carried_to() {
        let (_dir, engine) = engine();
        engine
            .start_live_strength_session(&StartFrom::Blank, NOW)
            .unwrap();
        add(&engine, BENCH, NOW);
        for _ in 0..2 {
            engine
                .edit_live_strength_session(
                    &LiveEdit::AddSet {
                        exercise: 0,
                        after: None,
                    },
                    NOW,
                )
                .unwrap();
        }
        let outcome = engine
            .edit_live_strength_session(
                &LiveEdit::SetReps {
                    exercise: 0,
                    set: 0,
                    value: Some(8),
                },
                NOW,
            )
            .unwrap();
        assert_eq!(outcome.carried_to, vec![1, 2]);
    }

    fn finished_with_two_exercises() -> StrengthSession {
        let mut session = live(vec![
            exercise(BENCH, vec![set(10, 40.0), set(8, 45.0)]),
            exercise(ROW, vec![set(12, 30.0)]),
        ]);
        session.id = "past".to_string();
        session.kind = SessionKind::Finished;
        session.activity_key = Some("local-r9".to_string());
        session.set_exercise_rest(0, Some(90)).unwrap();
        session.group_exercises(1, 0).unwrap();
        session.complete_set(0, 0, None, NOW - DAY).unwrap();
        session.complete_set(1, 0, None, NOW - DAY + 30).unwrap();
        session.complete_set(0, 1, None, NOW - DAY + 60).unwrap();
        session
    }

    #[test]
    fn a_pound_athlete_s_session_file_carries_the_pound_unit() {
        let (_dir, engine) = engine();
        let mut past = finished_with_two_exercises();
        past.started_at = Some(NOW - DAY - 10);
        engine.save_strength_session(&past).unwrap();

        assert_eq!(engine.strength_session_fit("nope").unwrap(), None);

        let metric = engine.strength_session_fit("past").unwrap().unwrap();
        assert_eq!(
            crate::fit::parse::strength_weight_unit(&metric).unwrap(),
            Some(crate::strength::weight::WeightUnit::Kilogram)
        );
        let sets = crate::fit::parse::parse_fit_strength_sets(&metric).unwrap();
        assert_eq!(
            sets.len(),
            4,
            "three sets and the rest the group's round ends with"
        );

        engine
            .set_setting("veloq-unit-preference", "imperial")
            .unwrap();
        let imperial = engine.strength_session_fit("past").unwrap().unwrap();
        assert_eq!(
            crate::fit::parse::strength_weight_unit(&imperial).unwrap(),
            Some(crate::strength::weight::WeightUnit::Pound)
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn starting_from_a_past_session_begins_it_with_planned_sets() {
        let (_dir, engine) = engine();
        let past = finished_with_two_exercises();
        engine.save_strength_session(&past).unwrap();

        let started = engine
            .start_live_strength_session(&StartFrom::Session("past".to_string()), NOW)
            .unwrap();

        assert_eq!(started.kind, SessionKind::Live);
        assert_ne!(started.id, "past");
        assert_eq!(started.started_at, Some(NOW));
        assert_eq!(started.activity_key, None);
        assert_eq!(started.exercises.len(), 2);
        assert_eq!(started.exercises[0].group_no, past.exercises[0].group_no);
        assert_eq!(started.exercises[0].rest_secs, Some(90));
        assert_eq!(started.groups, past.groups);
        let first = &started.exercises[0].sets;
        assert_eq!(
            first
                .iter()
                .map(|s| (s.reps, s.planned_reps, s.planned_weight_kg, s.done))
                .collect::<Vec<_>>(),
            [
                (Some(10), Some(10), Some(40.0), false),
                (Some(8), Some(8), Some(45.0), false)
            ]
        );
        assert_eq!(position(&started), Some((0, 0)));
        assert_eq!(engine.get_strength_session("past").unwrap(), Some(past));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_logged_activity_starts_one_section_per_lift_with_back_to_back_lifts_grouped() {
        let (_dir, engine) = engine();
        const SQUAT: (u16, u16) = (28, 3);
        let rest = |order: u32, secs: f64| {
            let mut row = library_set(order, BENCH, 0, 0.0);
            row.set_type = crate::fit::STORED_REST;
            row.repetitions = None;
            row.weight_kg = None;
            row.duration_secs = Some(secs);
            row
        };
        engine
            .store_exercise_sets(
                "watch-1",
                &[
                    library_set(0, BENCH, 10, 40.0),
                    rest(1, 10.0),
                    library_set(2, SQUAT, 8, 60.0),
                    rest(3, 10.0),
                    library_set(4, BENCH, 8, 45.0),
                    rest(5, 10.0),
                    library_set(6, SQUAT, 6, 65.0),
                    rest(7, 90.0),
                    library_set(8, ROW, 12, 30.0),
                    rest(9, 90.0),
                    library_set(10, BENCH, 6, 50.0),
                ],
            )
            .unwrap();

        let started = engine
            .start_live_strength_session(&StartFrom::Activity("watch-1".to_string()), NOW)
            .unwrap();

        assert_eq!(started.kind, SessionKind::Live);
        assert_eq!(started.started_at, Some(NOW));
        let shape: Vec<_> = started
            .exercises
            .iter()
            .map(|e| {
                (
                    (e.exercise_category, e.exercise_name),
                    e.group_no.is_some(),
                    e.sets
                        .iter()
                        .map(|s| (s.planned_reps, s.planned_weight_kg, s.done))
                        .collect::<Vec<_>>(),
                )
            })
            .collect();
        assert_eq!(
            shape,
            [
                (
                    (BENCH.0, Some(BENCH.1)),
                    true,
                    vec![
                        (Some(10), Some(40.0), false),
                        (Some(8), Some(45.0), false),
                        (Some(6), Some(50.0), false)
                    ]
                ),
                (
                    (SQUAT.0, Some(SQUAT.1)),
                    true,
                    vec![(Some(8), Some(60.0), false), (Some(6), Some(65.0), false)]
                ),
                (
                    (ROW.0, Some(ROW.1)),
                    false,
                    vec![(Some(12), Some(30.0), false)]
                ),
            ]
        );
        assert_eq!(started.exercises[0].group_no, started.exercises[1].group_no);
        assert_eq!(started.groups.len(), 1);
        assert_eq!(position(&started), Some((0, 0)));
        assert_eq!(engine.live_strength_session().unwrap(), Some(started));
    }

    fn add_bench_and_tick(engine: &PersistentEngine) -> StrengthSession {
        engine
            .edit_live_strength_session(
                &LiveEdit::AddExercise {
                    category: BENCH.0,
                    name: Some(BENCH.1),
                },
                NOW,
            )
            .unwrap();
        engine
            .edit_live_strength_session(
                &LiveEdit::AddSet {
                    exercise: 0,
                    after: None,
                },
                NOW,
            )
            .unwrap();
        for edit in [
            LiveEdit::SetReps {
                exercise: 0,
                set: 0,
                value: Some(8),
            },
            LiveEdit::CompleteSet {
                exercise: 0,
                set: 0,
                done: None,
            },
        ] {
            engine.edit_live_strength_session(&edit, NOW).unwrap();
        }
        engine.live_strength_session().unwrap().unwrap()
    }

    #[test]
    fn a_new_workout_takes_the_rest_between_sets_the_settings_hold() {
        let (_dir, engine) = engine();
        engine
            .set_setting(settings_keys::STRENGTH_SET_REST, "90")
            .unwrap();
        engine
            .start_live_strength_session(&StartFrom::Blank, NOW)
            .unwrap();

        let ticked = add_bench_and_tick(&engine);

        assert_eq!(ticked.exercises[0].rest_secs, Some(90));
        assert_eq!(ticked.rest_started_at, Some(NOW));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn with_no_default_rest_an_added_exercise_has_none_and_a_tick_starts_a_rest_with_no_end() {
        let (_dir, engine) = engine();
        engine
            .set_setting(settings_keys::STRENGTH_SET_REST, "0")
            .unwrap();
        engine
            .start_live_strength_session(&StartFrom::Blank, NOW)
            .unwrap();

        let ticked = add_bench_and_tick(&engine);

        assert_eq!(ticked.exercises[0].rest_secs, None);
        assert_eq!(ticked.rest_started_at, Some(NOW));
        assert_eq!(ticked.rest_target_secs, None);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_workout_started_from_a_watch_workout_with_no_rests_takes_the_default() {
        let (_dir, engine) = engine();
        engine
            .store_exercise_sets("watch-plain", &[library_set(0, BENCH, 10, 40.0)])
            .unwrap();
        engine
            .set_setting(settings_keys::STRENGTH_SET_REST, "90")
            .unwrap();

        let started = engine
            .start_live_strength_session(&StartFrom::Activity("watch-plain".to_string()), NOW)
            .unwrap();

        assert_eq!(started.exercises[0].rest_secs, Some(90));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_saved_workout_starts_with_its_own_rests_not_the_default() {
        let (_dir, engine) = engine();
        let mut saved = finished_with_two_exercises();
        saved.kind = SessionKind::Saved;
        saved.exercises[0].rest_secs = None;
        engine.save_strength_session(&saved).unwrap();
        engine
            .set_setting(settings_keys::STRENGTH_SET_REST, "90")
            .unwrap();

        let started = engine
            .start_live_strength_session(&StartFrom::Session(saved.id.clone()), NOW)
            .unwrap();

        assert_eq!(started.exercises[0].rest_secs, None);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_watch_workout_takes_each_lift_s_rest_from_its_rest_rows() {
        let (_dir, engine) = engine();
        let rest = |order: u32, secs: f64| {
            let mut row = library_set(order, BENCH, 0, 0.0);
            row.set_type = crate::fit::STORED_REST;
            row.repetitions = None;
            row.weight_kg = None;
            row.duration_secs = Some(secs);
            row
        };
        engine
            .store_exercise_sets(
                "watch-rest",
                &[
                    library_set(0, BENCH, 10, 40.0),
                    rest(1, 120.0),
                    library_set(2, BENCH, 8, 45.0),
                    rest(3, 120.0),
                    library_set(4, BENCH, 8, 45.0),
                    rest(5, 95.0),
                    library_set(6, BENCH, 6, 50.0),
                ],
            )
            .unwrap();

        let started = engine
            .start_live_strength_session(&StartFrom::Activity("watch-rest".to_string()), NOW)
            .unwrap();

        assert_eq!(started.exercises.len(), 1);
        assert_eq!(started.exercises[0].rest_secs, Some(120));
    }

    #[test]
    fn a_phone_recording_that_kept_its_session_starts_from_it_with_its_groups_and_rests() {
        let (_dir, engine) = engine();
        let past = finished_with_two_exercises();
        engine.save_strength_session(&past).unwrap();

        let started = engine
            .start_live_strength_session(&StartFrom::Activity("local-r9".to_string()), NOW)
            .unwrap();

        assert_eq!(started.exercises.len(), 2);
        assert_eq!(started.exercises[0].rest_secs, Some(90));
        assert_eq!(started.exercises[1].group_no, past.exercises[1].group_no);
        assert_eq!(started.groups, past.groups);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_activity_with_no_logged_sets_cannot_be_started_from() {
        let (_dir, engine) = engine();
        assert_eq!(
            engine.start_live_strength_session(&StartFrom::Activity("watch-9".to_string()), NOW),
            Err(LiveError::NoSuchSource("watch-9".to_string()))
        );
        assert_eq!(engine.live_strength_session().unwrap(), None);
    }

    #[test]
    fn starting_from_nothing_that_exists_is_refused() {
        let (_dir, engine) = engine();
        assert_eq!(
            engine.start_live_strength_session(&StartFrom::Session("nope".to_string()), NOW),
            Err(LiveError::NoSuchSource("nope".to_string()))
        );
        assert_eq!(engine.live_strength_session().unwrap(), None);
    }

    #[test]
    fn finishing_stores_the_done_sets_in_the_library_and_ends_the_live_session() {
        let (dir, engine) = engine();
        engine
            .save_strength_session(&finished_with_two_exercises())
            .unwrap();
        engine
            .start_live_strength_session(&StartFrom::Session("past".to_string()), NOW)
            .unwrap();
        engine
            .edit_live_strength_session(
                &LiveEdit::CompleteSet {
                    exercise: 0,
                    set: 0,
                    done: None,
                },
                NOW + 30,
            )
            .unwrap();

        let finished = finish(&dir, &engine, "r10", NOW + 90);

        assert_eq!(finished.kind, SessionKind::Finished);
        assert_eq!(finished.ended_at, Some(NOW + 90));
        assert_eq!(
            finished.activity_key.as_deref(),
            Some("local-recording-r10")
        );
        assert_eq!(engine.live_strength_session().unwrap(), None);
        let stored = engine.get_exercise_sets("local-recording-r10").unwrap();
        assert_eq!(stored.len(), 1);
        assert_eq!(stored[0].repetitions, Some(10));
    }

    #[test]
    fn discarding_removes_the_live_session_and_leaves_the_library_alone() {
        let (_dir, engine) = engine();
        engine
            .save_strength_session(&finished_with_two_exercises())
            .unwrap();
        engine
            .start_live_strength_session(&StartFrom::Session("past".to_string()), NOW)
            .unwrap();

        engine.discard_live_strength_session().unwrap();

        assert_eq!(engine.live_strength_session().unwrap(), None);
        assert_eq!(engine.get_exercise_sets("local-r9").unwrap().len(), 3);
    }

    fn begun(engine: &PersistentEngine) {
        engine
            .start_live_strength_session(&StartFrom::Blank, NOW)
            .unwrap();
    }

    fn beats(session: &StrengthSession) -> Vec<(i64, u8)> {
        session.heart_rate.iter().map(|r| (r.at, r.bpm)).collect()
    }

    #[test]
    fn readings_make_a_stream_with_its_average_and_maximum() {
        let (_dir, engine) = engine();
        begun(&engine);
        for (offset, bpm) in [(1, 100), (2, 110), (3, 130)] {
            engine.record_live_heart_rate(bpm, NOW + offset).unwrap();
        }

        let session = engine.live_strength_session().unwrap().unwrap();

        assert_eq!(
            beats(&session),
            vec![(NOW + 1, 100), (NOW + 2, 110), (NOW + 3, 130)]
        );
        assert_eq!(session.average_heart_rate(), Some(113));
        assert_eq!(session.max_heart_rate(), Some(130));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn finishing_with_a_rest_running_writes_no_final_rest() {
        let (dir, engine) = engine();
        engine
            .start_live_strength_session(&StartFrom::Blank, NOW)
            .unwrap();
        complete_one_set(&engine, NOW + 500);
        engine
            .edit_live_strength_session(&LiveEdit::StartRest, NOW + 510)
            .unwrap();

        let finished = finish(&dir, &engine, "r-rest", NOW + 1_800);

        assert!(finished.rests.is_empty());
        assert_eq!(finished.rest_started_at, None);
        assert_eq!(
            finished.fit_session(WeightUnit::Kilogram).elapsed_secs(),
            500
        );
    }

    fn stop(engine: &PersistentEngine, at_last_set: bool, now: i64) {
        engine
            .edit_live_strength_session(&LiveEdit::Stop { at_last_set }, now)
            .unwrap();
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_stopped_workout_ends_at_the_stop_and_keeps_no_later_reading() {
        let (dir, engine) = engine();
        engine
            .start_live_strength_session(&StartFrom::Blank, NOW)
            .unwrap();
        complete_one_set(&engine, NOW + 500);
        assert!(engine.record_live_heart_rate(120, NOW + 550).unwrap());
        stop(&engine, false, NOW + 600);
        assert!(!engine.record_live_heart_rate(130, NOW + 700).unwrap());
        assert_eq!(
            engine.edit_live_strength_session(
                &LiveEdit::CompleteSet {
                    exercise: 0,
                    set: 1,
                    done: None,
                },
                NOW + 700,
            ),
            Err(LiveError::Stopped)
        );

        let finished = finish(&dir, &engine, "r-stop", NOW + 1_800);

        assert_eq!(finished.ended_at, Some(NOW + 600));
        assert_eq!(beats(&finished), vec![(NOW + 550, 120)]);
        assert!(finished.fit_session(WeightUnit::Kilogram).elapsed_secs() <= 600);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn resume_clears_the_stop() {
        let (_dir, engine) = engine();
        engine
            .start_live_strength_session(&StartFrom::Blank, NOW)
            .unwrap();
        complete_one_set(&engine, NOW + 500);
        stop(&engine, false, NOW + 600);
        engine
            .edit_live_strength_session(&LiveEdit::Resume, NOW + 650)
            .unwrap();

        let session = engine.live_strength_session().unwrap().unwrap();
        assert_eq!(session.ended_at, None);
        assert!(engine.record_live_heart_rate(130, NOW + 700).unwrap());
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn stop_at_the_last_set_ends_at_its_tick() {
        let (dir, engine) = engine();
        engine
            .start_live_strength_session(&StartFrom::Blank, NOW)
            .unwrap();
        complete_one_set(&engine, NOW + 500);
        engine.record_live_heart_rate(100, NOW + 400).unwrap();
        engine.record_live_heart_rate(180, NOW + 40_000).unwrap();
        engine
            .edit_live_strength_session(&LiveEdit::StartRest, NOW + 510)
            .unwrap();
        engine
            .edit_live_strength_session(&LiveEdit::EndRest, NOW + 600)
            .unwrap();
        stop(&engine, true, NOW + 50_000);

        let stopped = engine.live_strength_session().unwrap().unwrap();
        assert_eq!(stopped.ended_at, Some(NOW + 500));
        assert_eq!(stopped.average_heart_rate(), Some(100));
        assert_eq!(stopped.max_heart_rate(), Some(100));

        let finished = finish(&dir, &engine, "r-forgotten", NOW + 50_100);
        assert_eq!(finished.ended_at, Some(NOW + 500));
        assert!(finished.rests.is_empty());
        assert_eq!(
            finished.fit_session(WeightUnit::Kilogram).elapsed_secs(),
            500
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn stop_at_the_last_set_with_none_done_ends_now() {
        let (_dir, engine) = engine();
        begun(&engine);
        stop(&engine, true, NOW + 90);

        let session = engine.live_strength_session().unwrap().unwrap();
        assert_eq!(session.ended_at, Some(NOW + 90));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn stale_after_follows_the_last_tick() {
        let mut session = three_sets([8, 8, 8]);
        assert_eq!(session.stale_after(), Some(NOW + 10_800));
        session.complete_set(0, 0, None, NOW + 500).unwrap();
        assert_eq!(session.stale_after(), Some(NOW + 500 + 10_800));
        session.end_rest(NOW + 600);
        session.start_rest(NOW + 700);
        assert_eq!(session.stale_after(), Some(NOW + 700 + 10_800));
        session.started_at = None;
        assert_eq!(session.stale_after(), None);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_session_with_no_readings_has_no_heart_rate() {
        let (_dir, engine) = engine();
        begun(&engine);

        let session = engine.live_strength_session().unwrap().unwrap();

        assert!(session.heart_rate.is_empty());
        assert_eq!(session.average_heart_rate(), None);
        assert_eq!(session.max_heart_rate(), None);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_pause_in_readings_leaves_a_gap_and_no_invented_values() {
        let (_dir, engine) = engine();
        begun(&engine);
        engine.record_live_heart_rate(90, NOW + 1).unwrap();
        engine.record_live_heart_rate(120, NOW + 600).unwrap();

        let session = engine.live_strength_session().unwrap().unwrap();

        assert_eq!(beats(&session), vec![(NOW + 1, 90), (NOW + 600, 120)]);
    }

    #[test]
    fn the_fit_writer_takes_the_readings_by_seconds_after_the_start() {
        let (_dir, engine) = engine();
        begun(&engine);
        engine.record_live_heart_rate(100, NOW + 5).unwrap();
        engine.record_live_heart_rate(110, NOW + 9).unwrap();

        let session = engine.live_strength_session().unwrap().unwrap();
        let written = crate::fit::strength::StrengthSession {
            start_unix: NOW,
            sets: Vec::new(),
            heart_rate: session.fit_heart_rate(),
            weight_unit: crate::strength::weight::WeightUnit::Kilogram,
        };
        let read: Vec<(u32, u8)> = written
            .heart_rate
            .iter()
            .map(|s| (s.offset_secs, s.bpm))
            .collect();

        assert_eq!(read, vec![(5, 100), (9, 110)]);
        assert!(!written.to_fit().is_empty());
    }

    #[test]
    fn a_reading_that_is_no_heart_rate_is_not_kept() {
        let (_dir, engine) = engine();
        begun(&engine);
        for bpm in [0, 5, 251, 255] {
            engine.record_live_heart_rate(bpm, NOW + 1).unwrap();
        }

        let session = engine.live_strength_session().unwrap().unwrap();

        assert!(session.heart_rate.is_empty());
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_second_reading_in_the_same_second_replaces_the_first() {
        let (_dir, engine) = engine();
        begun(&engine);
        engine.record_live_heart_rate(100, NOW + 1).unwrap();
        engine.record_live_heart_rate(104, NOW + 1).unwrap();

        let session = engine.live_strength_session().unwrap().unwrap();

        assert_eq!(beats(&session), vec![(NOW + 1, 104)]);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn readings_before_a_legacy_session_begins_or_with_none_live_are_dropped() {
        let (_dir, engine) = engine();
        assert!(!engine.record_live_heart_rate(100, NOW).unwrap());

        let mut legacy = live(Vec::new());
        legacy.started_at = None;
        engine.save_strength_session(&legacy).unwrap();
        assert!(!engine.record_live_heart_rate(100, NOW + 1).unwrap());

        let session = engine.live_strength_session().unwrap().unwrap();
        assert!(session.heart_rate.is_empty());
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn starting_any_source_begins_the_workout_and_keeps_heart_rate_from_then() {
        let (_dir, engine) = engine();
        engine
            .save_strength_session(&finished_with_two_exercises())
            .unwrap();
        engine
            .store_exercise_sets("watch-1", &[library_set(0, BENCH, 10, 40.0)])
            .unwrap();
        let sources = [
            ("blank", StartFrom::Blank),
            ("session", StartFrom::Session("past".to_string())),
            ("activity", StartFrom::Activity("watch-1".to_string())),
            (
                "plan",
                StartFrom::Plan(vec!["Goblet squat 16kg 3x10".to_string()]),
            ),
        ];
        for (label, from) in sources {
            let started = engine.start_live_strength_session(&from, NOW).unwrap();
            assert_eq!(started.started_at, Some(NOW), "{label}");

            assert!(
                engine.record_live_heart_rate(100, NOW + 1).unwrap(),
                "{label}"
            );
            engine.discard_live_strength_session().unwrap();
        }
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn selecting_a_done_set_is_refused_and_changes_nothing() {
        let mut session = three_sets([8, 8, 8]);
        session.complete_set(0, 1, None, NOW).unwrap();
        let before = session.clone();

        assert_eq!(session.select_set(0, 1), Err(LiveError::SetDone));
        assert_eq!(session, before);
    }

    #[test]
    fn edits_and_a_reopened_engine_keep_the_readings() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("routes.db");
        {
            let engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
            begun(&engine);
            engine.record_live_heart_rate(100, NOW + 1).unwrap();
            engine
                .edit_live_strength_session(&LiveEdit::StartRest, NOW + 2)
                .unwrap();
            engine.record_live_heart_rate(110, NOW + 3).unwrap();
        }
        let mut engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
        engine.load().unwrap();

        let session = engine.live_strength_session().unwrap().unwrap();

        assert_eq!(beats(&session), vec![(NOW + 1, 100), (NOW + 3, 110)]);
    }

    #[test]
    fn finishing_keeps_the_readings_and_discarding_removes_them() {
        let (dir, engine) = engine();
        begun(&engine);
        engine.record_live_heart_rate(100, NOW + 1).unwrap();
        complete_one_set(&engine, NOW + 2);
        let finished = finish(&dir, &engine, "r11", NOW + 60);
        assert_eq!(finished.heart_rate.len(), 1);
        let stored = engine.get_strength_session(&finished.id).unwrap().unwrap();
        assert_eq!(stored.average_heart_rate(), Some(100));

        begun(&engine);
        engine.record_live_heart_rate(120, NOW + 1).unwrap();
        engine.discard_live_strength_session().unwrap();
        let rows: i64 = engine
            .db
            .query_row(
                "SELECT COUNT(*) FROM strength_session_heart_rate WHERE session_id <> ?1",
                [&finished.id],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(rows, 0);
    }

    fn plan(lines: &[&str]) -> StartFrom {
        StartFrom::Plan(lines.iter().map(|line| line.to_string()).collect())
    }

    #[test]
    fn a_plan_starts_a_session_with_its_read_exercises_and_the_rest_as_notes() {
        let (_dir, engine) = engine();
        let session = engine
            .start_live_strength_session(
                &plan(&["Bench 18.5kg per hand 12/10/8", "Mobility 10 min"]),
                NOW,
            )
            .unwrap();

        assert_eq!(session.exercises.len(), 1);
        let bench = &session.exercises[0];
        let planned: Vec<_> = bench
            .sets
            .iter()
            .map(|s| (s.planned_reps, s.planned_weight_kg, s.done))
            .collect();
        assert_eq!(
            planned,
            [
                (Some(12), Some(18.5), false),
                (Some(10), Some(18.5), false),
                (Some(8), Some(18.5), false)
            ]
        );
        assert_eq!(session.notes, ["Mobility 10 min"]);
        assert_eq!(session.started_at, Some(NOW));
        assert_eq!(position(&session), Some((0, 0)));

        let stored = engine.live_strength_session().unwrap().unwrap();
        assert_eq!(stored, session);
    }

    #[test]
    fn a_rest_line_is_the_rest_after_the_exercise_before_it() {
        let (_dir, engine) = engine();
        let session = engine
            .start_live_strength_session(
                &plan(&[
                    "Rest 60 sec",
                    "Bench 18.5kg per hand 12/10/8",
                    "Rest 90 sec",
                ]),
                NOW,
            )
            .unwrap();
        assert_eq!(session.exercises.len(), 1);
        assert_eq!(session.exercises[0].rest_secs, Some(90));
        // A rest with nothing before it to follow stays as the plan wrote it.
        assert_eq!(session.notes, ["Rest 60 sec"]);
    }

    #[test]
    fn an_exercise_named_without_sets_takes_its_sets_from_last_time() {
        let (_dir, engine) = engine();
        let crate::strength::plan_line::PlanLineReading::Exercise(named) =
            crate::strength::plan_line::read_line("Goblet squat")
        else {
            panic!("the exercise is in the catalogue");
        };
        let named = (named.category, named.name);
        watch_session(
            &engine,
            "earlier",
            NOW - 3 * DAY,
            &[
                library_set(0, named, 10, 40.0),
                library_set(1, named, 8, 42.5),
            ],
        );
        let session = engine
            .start_live_strength_session(&plan(&["Goblet squat"]), NOW)
            .unwrap();
        let values: Vec<_> = session.exercises[0]
            .sets
            .iter()
            .map(|s| (s.planned_reps, s.planned_weight_kg))
            .collect();
        assert_eq!(values, [(Some(10), Some(40.0)), (Some(8), Some(42.5))]);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_plan_with_nothing_read_is_all_notes_and_blank_lines_are_dropped() {
        let (_dir, engine) = engine();
        let session = engine
            .start_live_strength_session(&plan(&["  ", "Warm up well", "", "Stretch"]), NOW)
            .unwrap();
        assert!(session.exercises.is_empty());
        assert_eq!(session.notes, ["Warm up well", "Stretch"]);
    }

    #[test]
    fn notes_survive_finishing_and_a_copy_starts_without_them() {
        let (dir, engine) = engine();
        engine
            .start_live_strength_session(&plan(&["Goblet squat 20kg 3x5", "Foam roll after"]), NOW)
            .unwrap();
        complete_one_set(&engine, NOW + 30);
        let finished = finish(&dir, &engine, "r12", NOW + 60);
        let stored = engine.get_strength_session(&finished.id).unwrap().unwrap();
        assert_eq!(stored.notes, ["Foam roll after"]);

        let copy = engine
            .start_live_strength_session(&StartFrom::Session(finished.id.clone()), NOW + 120)
            .unwrap();
        assert!(copy.notes.is_empty());
    }

    /// Three lifts, the first two a superset with its own rest, a set of the
    /// first done and the position on the second.
    fn three_lifts(engine: &PersistentEngine) -> StrengthSession {
        begun(engine);
        for (category, name) in [BENCH, ROW, BENCH] {
            edit(
                engine,
                LiveEdit::AddExercise {
                    category,
                    name: Some(name),
                },
            );
        }
        edit(
            engine,
            LiveEdit::Group {
                exercise: 1,
                onto: 0,
            },
        );
        edit(
            engine,
            LiveEdit::GroupRest {
                group_no: 1,
                secs: Some(75),
            },
        );
        for exercise in 0..3 {
            edit(
                engine,
                LiveEdit::SetReps {
                    exercise,
                    set: 0,
                    value: Some(8 + exercise),
                },
            );
            edit(
                engine,
                LiveEdit::AddSet {
                    exercise,
                    after: None,
                },
            );
        }
        edit(
            engine,
            LiveEdit::CompleteSet {
                exercise: 0,
                set: 0,
                done: None,
            },
        );
        engine.live_strength_session().unwrap().unwrap()
    }

    fn edit(engine: &PersistentEngine, change: LiveEdit) -> StrengthSession {
        engine
            .edit_live_strength_session(&change, NOW + 10)
            .unwrap()
            .session
    }

    fn undo(engine: &PersistentEngine) -> Result<LiveOutcome, LiveError> {
        engine.edit_live_strength_session(&LiveEdit::Undo, NOW + 20)
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn undo_restores_a_removed_lift_with_its_sets_group_and_position() {
        let (_dir, engine) = engine();
        let before = three_lifts(&engine);
        assert_eq!(before.exercises[0].group_no, Some(1));

        let removed = edit(&engine, LiveEdit::RemoveExercise { exercise: 1 });
        assert_eq!(removed.exercises.len(), 2);
        assert_eq!(removed.exercises[0].group_no, None);
        assert!(removed.groups.is_empty());

        assert_eq!(undo(&engine).unwrap().session, before);
        assert_eq!(engine.live_strength_session().unwrap().unwrap(), before);
        assert_eq!(undo(&engine), Err(LiveError::NothingToUndo), "only once");
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn undo_restores_a_removed_set_and_position() {
        let (_dir, engine) = engine();
        let before = three_lifts(&engine);
        let at = before.current_exercise.zip(before.current_set).unwrap();

        edit(
            &engine,
            LiveEdit::RemoveSet {
                exercise: at.0,
                set: at.1,
            },
        );

        assert_eq!(undo(&engine).unwrap().session, before);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn undo_after_another_edit_is_refused_and_changes_nothing() {
        let (_dir, engine) = engine();
        three_lifts(&engine);
        edit(&engine, LiveEdit::RemoveExercise { exercise: 2 });
        let after = edit(&engine, LiveEdit::StartRest);

        assert_eq!(undo(&engine), Err(LiveError::NothingToUndo));
        assert_eq!(engine.live_strength_session().unwrap().unwrap(), after);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn undo_still_works_after_a_heart_rate_reading() {
        let (_dir, engine) = engine();
        let before = three_lifts(&engine);
        edit(&engine, LiveEdit::RemoveExercise { exercise: 0 });
        assert!(engine.record_live_heart_rate(120, NOW + 15).unwrap());
        assert!(engine.live_strength_session().unwrap().is_some());

        let restored = undo(&engine).unwrap().session;

        assert_eq!(restored.exercises, before.exercises);
        assert_eq!(restored.groups, before.groups);
        assert_eq!(beats(&restored), vec![(NOW + 15, 120)]);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_refused_edit_leaves_the_undo_and_a_new_session_drops_it() {
        let (_dir, engine) = engine();
        let before = three_lifts(&engine);
        edit(&engine, LiveEdit::RemoveExercise { exercise: 2 });
        assert!(
            engine
                .edit_live_strength_session(&LiveEdit::RemoveExercise { exercise: 9 }, NOW + 11)
                .is_err()
        );
        assert_eq!(undo(&engine).unwrap().session, before);

        edit(&engine, LiveEdit::RemoveExercise { exercise: 2 });
        engine.discard_live_strength_session().unwrap();
        begun(&engine);
        assert_eq!(undo(&engine), Err(LiveError::NothingToUndo));
    }
}
