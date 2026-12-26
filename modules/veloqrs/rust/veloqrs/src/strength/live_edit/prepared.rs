//! Sets carried into a new session from an earlier one, and a session copied to start from.

use super::*;

/// The length of a set that is carried to a later session: only a timed set's, one with no
/// reps on a hold or planned by time. A rep set's length is how long it took, which the next
/// session measures for itself.
pub(crate) fn carried_duration(
    category: u16,
    name: Option<u16>,
    reps: Option<u32>,
    duration: Option<f64>,
    planned_by_time: bool,
) -> Option<f64> {
    duration.filter(|_| reps.is_none() && (planned_by_time || catalogue::is_hold(category, name)))
}

/// The sets of an exercise added from an earlier session, as planned sets when
/// the session is still being prepared.
pub(crate) fn prefilled_sets(
    category: u16,
    name: Option<u16>,
    last: &LastTime,
    preparing: bool,
) -> Vec<SessionSet> {
    last.sets
        .iter()
        .map(|set| {
            let duration = carried_duration(category, name, set.reps, set.duration_secs, false);
            SessionSet {
                reps: set.reps,
                weight_kg: set.weight_kg,
                duration_secs: duration,
                planned_reps: set.reps.filter(|_| preparing),
                planned_weight_kg: set.weight_kg.filter(|_| preparing),
                planned_duration_secs: duration.filter(|_| preparing),
                ..SessionSet::default()
            }
        })
        .collect()
}

/// A copy of a session to start from: every set as a planned set, none done,
/// and nothing of the recording it came from.
pub(crate) fn prepared_from(source: &StrengthSession, id: String, now: i64) -> StrengthSession {
    let exercises = source
        .exercises
        .iter()
        .map(|exercise| SessionExercise {
            sets: exercise
                .sets
                .iter()
                .map(|set| {
                    let reps = set.reps.or(set.planned_reps);
                    let weight = set.weight_kg.or(set.planned_weight_kg);
                    let duration = carried_duration(
                        exercise.exercise_category,
                        exercise.exercise_name,
                        reps,
                        set.duration_secs.or(set.planned_duration_secs),
                        set.planned_duration_secs.is_some(),
                    );
                    SessionSet {
                        reps,
                        weight_kg: weight,
                        duration_secs: duration,
                        side: set.side.clone(),
                        warm_up: set.warm_up,
                        planned_reps: reps,
                        planned_weight_kg: weight,
                        planned_duration_secs: duration,
                        done: false,
                        done_at: None,
                        from_watch_file: false,
                        ..SessionSet::default()
                    }
                })
                .collect(),
            ..exercise.clone()
        })
        .collect();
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
        groups: source.groups.clone(),
        rests: Vec::new(),
        current_exercise: None,
        current_set: None,
        rest_started_at: None,
        rest_target_secs: None,
        paired_event_id: None,
        line_id: None,
        heart_rate: Vec::new(),
        notes: Vec::new(),
        next_set_key: 0,
    };
    session.key_sets();
    session.settle_position();
    session
}
