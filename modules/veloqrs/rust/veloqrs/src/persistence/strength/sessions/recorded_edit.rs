//! Corrections to a lift finished on the phone: a set's values, its exercise, a set taken out or added.

use super::*;

/// One correction to a lift finished on the phone. A set is named by its
/// order among the lift's done working sets, which is the order the library
/// rows carry.
#[derive(Debug, Clone, PartialEq)]
pub enum RecordedSetEdit {
    /// The reps, weight in kilograms and side of one set, and its time in
    /// seconds when it has one to correct: `None` leaves the time as it is.
    Values {
        set_order: u32,
        reps: Option<u32>,
        weight_kg: Option<f64>,
        duration_secs: Option<f64>,
        side: Option<String>,
    },
    /// The exercise of the given sets. Every working set of an exercise
    /// changes the exercise itself; some of them move to an exercise of their
    /// own, placed after the one they left.
    Exercise {
        set_orders: Vec<u32>,
        category: u16,
        name: Option<u16>,
    },
    Remove {
        set_order: u32,
    },
    /// A done copy of the set `after`, placed below it.
    Add {
        after: u32,
    },
    /// A set only the watch's file holds: done at `end_at`, `duration_secs`
    /// long, with the reps blank for the athlete to fill in. Placed below the
    /// last done working set, the exercise it follows.
    FromWatchFile {
        end_at: i64,
        duration_secs: f64,
    },
}

/// Why a correction of a finished lift was not made. Nothing changes in any case.
#[derive(Debug)]
pub enum RecordedEditError {
    /// No lift finished on the phone holds the key.
    NotRecorded,
    /// The lift has no working set with this order.
    UnknownSet(u32),
    /// A reps count of zero, or a weight that is negative or not finite.
    InvalidValue,
    /// The set is the lift's last working set.
    LastSet,
    /// The lift's file could not be written.
    Io(String),
    Sql(rusqlite::Error),
}

impl std::fmt::Display for RecordedEditError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::NotRecorded => write!(f, "no lift recorded on the phone holds this activity"),
            Self::UnknownSet(order) => write!(f, "the lift has no set {order}"),
            Self::InvalidValue => write!(f, "that value cannot be recorded"),
            Self::LastSet => write!(f, "a lift keeps at least one set"),
            Self::Io(message) => write!(f, "{message}"),
            Self::Sql(error) => write!(f, "{error}"),
        }
    }
}

impl std::error::Error for RecordedEditError {}

impl From<rusqlite::Error> for RecordedEditError {
    fn from(error: rusqlite::Error) -> Self {
        Self::Sql(error)
    }
}

/// Where each done working set sits, by exercise and set index, in the order
/// [`projected_sets`] numbers them.
fn working_positions(session: &StrengthSession) -> Vec<(usize, usize)> {
    session
        .exercises
        .iter()
        .enumerate()
        .flat_map(|(e, exercise)| {
            exercise
                .sets
                .iter()
                .enumerate()
                .filter(|(_, set)| set.done && !set.warm_up)
                .map(move |(i, _)| (e, i))
        })
        .collect()
}

/// The side of each done working set, in the order the library numbers them.
pub(crate) fn working_sides(session: &StrengthSession) -> Vec<Option<String>> {
    working_positions(session)
        .into_iter()
        .map(|(e, i)| session.exercises[e].sets[i].side.clone())
        .collect()
}

/// Make one correction to a finished session at `now`, or refuse it and change
/// nothing. A changed count or weight is stamped with `now`, so a watch
/// correction made before it is the older word.
pub(crate) fn apply_recorded_edit(
    session: &mut StrengthSession,
    edit: &RecordedSetEdit,
    now: i64,
) -> Result<(), RecordedEditError> {
    let working = working_positions(session);
    let at = |order: u32| {
        working
            .get(order as usize)
            .copied()
            .ok_or(RecordedEditError::UnknownSet(order))
    };
    match edit {
        RecordedSetEdit::Values {
            set_order,
            reps,
            weight_kg,
            duration_secs,
            side,
        } => {
            let (e, i) = at(*set_order)?;
            if reps.is_some_and(|r| r == 0)
                || weight_kg.is_some_and(|w| !StrengthSession::recordable_measure(&w))
                || duration_secs.is_some_and(|d| !StrengthSession::recordable_measure(&d))
            {
                return Err(RecordedEditError::InvalidValue);
            }
            let set = &mut session.exercises[e].sets[i];
            // A hold's seconds are its count, which a watch corrects as reps.
            let hold = reps.is_none() && duration_secs.is_some();
            if set.reps != *reps || (hold && set.duration_secs != *duration_secs) {
                set.reps_edited_at = Some(now);
            }
            if set.weight_kg != *weight_kg {
                set.weight_edited_at = Some(now);
            }
            set.reps = *reps;
            set.weight_kg = *weight_kg;
            if duration_secs.is_some() {
                set.duration_secs = *duration_secs;
            }
            set.side.clone_from(side);
        }
        RecordedSetEdit::Remove { set_order } => {
            let (e, i) = at(*set_order)?;
            if working.len() == 1 {
                return Err(RecordedEditError::LastSet);
            }
            session.exercises[e].sets.remove(i);
            if session.exercises[e].sets.is_empty() {
                remove_exercise_at(session, e);
            }
        }
        RecordedSetEdit::Add { after } => {
            let (e, i) = at(*after)?;
            let mut copy = session.exercises[e].sets[i].clone();
            copy.key = 0;
            session.exercises[e].sets.insert(i + 1, copy);
        }
        RecordedSetEdit::FromWatchFile {
            end_at,
            duration_secs,
        } => {
            let &(e, i) = working.last().ok_or(RecordedEditError::UnknownSet(0))?;
            let mut set = session.exercises[e].sets[i].clone();
            set.reps = None;
            set.done = true;
            set.done_at = Some(*end_at);
            set.duration_secs = Some(*duration_secs);
            set.from_watch_file = true;
            // A new set takes a key of its own, and the phone has not edited it.
            set.key = 0;
            set.done_edited_at = None;
            set.reps_edited_at = None;
            set.weight_edited_at = None;
            session.exercises[e].sets.insert(i + 1, set);
        }
        RecordedSetEdit::Exercise {
            set_orders,
            category,
            name,
        } => {
            let mut chosen = set_orders
                .iter()
                .map(|&order| at(order))
                .collect::<Result<Vec<_>, _>>()?;
            chosen.sort_unstable();
            chosen.dedup();
            let exercises: std::collections::BTreeSet<usize> =
                chosen.iter().map(|&(e, _)| e).collect();
            // From the last exercise back, so a split leaves the earlier indexes where they were.
            for &e in exercises.iter().rev() {
                let exercise = &session.exercises[e];
                if (exercise.exercise_category, exercise.exercise_name) == (*category, *name) {
                    continue;
                }
                let picked: Vec<usize> = chosen
                    .iter()
                    .filter(|&&(at, _)| at == e)
                    .map(|&(_, i)| i)
                    .collect();
                let whole = working.iter().filter(|&&(at, _)| at == e).count() == picked.len();
                if whole {
                    let exercise = &mut session.exercises[e];
                    exercise.exercise_category = *category;
                    exercise.exercise_name = *name;
                    continue;
                }
                let mut moved: Vec<SessionSet> = picked
                    .iter()
                    .rev()
                    .map(|&i| session.exercises[e].sets.remove(i))
                    .collect();
                moved.reverse();
                let left = &session.exercises[e];
                let split = SessionExercise {
                    exercise_category: *category,
                    exercise_name: *name,
                    group_no: left.group_no,
                    rest_secs: left.rest_secs,
                    sets: moved,
                };
                session.exercises.insert(e + 1, split);
            }
        }
    }
    Ok(())
}

/// Take out an exercise left with no set, ending a group it leaves alone.
fn remove_exercise_at(session: &mut StrengthSession, e: usize) {
    let removed = session.exercises.remove(e);
    if let Some(group) = removed.group_no {
        crate::strength::live_edit::dissolve_group_if_alone(
            &mut session.exercises,
            &mut session.groups,
            group,
        );
    }
}
