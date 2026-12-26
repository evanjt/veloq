//! A workout read back from a logged activity's rows: the rests between its sets and the
//! lifts and supersets they make.

use super::*;

/// The shortest and longest rest read from a logged activity.
const INFERRED_REST_RANGE: std::ops::RangeInclusive<f64> = 15.0..=300.0;
const INFERRED_REST_STEP_SECS: f64 = 15.0;

/// A rest between two changeovers shorter than this, at the median, makes two
/// lifts a superset pair.
const SUPERSET_REST_SECS: f64 = 30.0;

/// The rest between the active rows at `a` and `b` (`a < b`) of a logged
/// activity: the rest rows between them when one carries a length, else the
/// gap from the end of the first set to the start of the next when both times
/// are known, else unknown.
pub(crate) fn rest_between(rows: &[FitExerciseSet], a: usize, b: usize) -> Option<f64> {
    let between = &rows[a + 1..b];
    let rests: Vec<f64> = between
        .iter()
        .filter(|row| row.set_type == crate::fit::STORED_REST)
        .filter_map(|row| row.duration_secs)
        .collect();
    if !rests.is_empty() {
        return Some(rests.iter().sum());
    }
    let (first, next) = (&rows[a], &rows[b]);
    let ended = first.start_time? as f64 + first.duration_secs?;
    Some((next.start_time? as f64 - ended).max(0.0))
}

fn median(mut values: Vec<f64>) -> Option<f64> {
    if values.is_empty() {
        return None;
    }
    values.sort_by(f64::total_cmp);
    let mid = values.len() / 2;
    Some(if values.len() % 2 == 1 {
        values[mid]
    } else {
        (values[mid - 1] + values[mid]) / 2.0
    })
}

/// The rest a logged activity shows, from the rests `known` between its sets:
/// the median, rounded to 15 s and held between 15 s and 300 s. None when no
/// rest is known, which leaves the stored rest unset.
pub(crate) fn inferred_rest(known: &[f64]) -> Option<u32> {
    let secs = median(known.to_vec())?;
    let rounded = (secs / INFERRED_REST_STEP_SECS).round() * INFERRED_REST_STEP_SECS;
    Some(rounded.clamp(*INFERRED_REST_RANGE.start(), *INFERRED_REST_RANGE.end()) as u32)
}

fn same_lift(a: &FitExerciseSet, b: &FitExerciseSet) -> bool {
    a.exercise_category == b.exercise_category && a.exercise_name == b.exercise_name
}

/// One section per lift of a logged activity, in the order each lift first
/// appears, with its sets in time order. Two lifts done alternately, with a
/// median changeover rest under half a minute, form one group; an unknown
/// rest is not short. Groups chain: lifts joined by pairs share one group.
pub(crate) fn merged_lifts(rows: &[FitExerciseSet]) -> (Vec<SessionExercise>, Vec<SessionGroup>) {
    let active: Vec<usize> = (0..rows.len())
        .filter(|&i| {
            rows[i].set_type == crate::fit::STORED_ACTIVE
                && !UNNAMED_CATEGORIES.contains(&rows[i].exercise_category)
        })
        .collect();
    let mut exercises: Vec<SessionExercise> = Vec::new();
    let mut lift_of: Vec<usize> = Vec::with_capacity(active.len());
    for &i in &active {
        let row = &rows[i];
        let reps = row.repetitions.map(u32::from);
        let duration = carried_duration(
            row.exercise_category,
            row.exercise_name,
            reps,
            row.duration_secs,
            false,
        );
        let set = SessionSet {
            reps,
            weight_kg: row.weight_kg,
            duration_secs: duration,
            planned_reps: reps,
            planned_weight_kg: row.weight_kg,
            planned_duration_secs: duration,
            ..SessionSet::default()
        };
        let at = active
            .iter()
            .take(lift_of.len())
            .position(|&j| same_lift(&rows[j], row))
            .map(|earlier| lift_of[earlier]);
        match at {
            Some(lift) => {
                exercises[lift].sets.push(set);
                lift_of.push(lift);
            }
            None => {
                exercises.push(SessionExercise {
                    exercise_category: row.exercise_category,
                    exercise_name: row.exercise_name,
                    sets: vec![set],
                    ..SessionExercise::default()
                });
                lift_of.push(exercises.len() - 1);
            }
        }
    }
    let count = exercises.len();
    let mut changeovers: Vec<((usize, usize), f64)> = Vec::new();
    for pair in 1..active.len() {
        let (from, to) = (lift_of[pair - 1], lift_of[pair]);
        if from != to {
            let rest = rest_between(rows, active[pair - 1], active[pair]).unwrap_or(f64::INFINITY);
            changeovers.push(((from, to), rest));
        }
    }
    let mut parent: Vec<usize> = (0..count).collect();
    fn root(parent: &[usize], mut at: usize) -> usize {
        while parent[at] != at {
            at = parent[at];
        }
        at
    }
    for a in 0..count {
        for b in a + 1..count {
            let mut rests: Vec<f64> = changeovers
                .iter()
                .filter(|((from, to), _)| (*from, *to) == (a, b) || (*from, *to) == (b, a))
                .map(|(_, rest)| *rest)
                .collect();
            let both_ways = changeovers.iter().any(|((f, t), _)| (*f, *t) == (a, b))
                && changeovers.iter().any(|((f, t), _)| (*f, *t) == (b, a));
            if !both_ways {
                continue;
            }
            rests.sort_by(f64::total_cmp);
            let mid = rests.len() / 2;
            let median = if rests.len() % 2 == 1 {
                rests[mid]
            } else {
                (rests[mid - 1] + rests[mid]) / 2.0
            };
            if median < SUPERSET_REST_SECS {
                let (ra, rb) = (root(&parent, a), root(&parent, b));
                parent[rb.max(ra)] = ra.min(rb);
            }
        }
    }
    let mut numbers: Vec<(usize, u32)> = Vec::new();
    let mut lift_group: Vec<Option<u32>> = vec![None; count];
    for (lift, exercise) in exercises.iter_mut().enumerate() {
        let top = root(&parent, lift);
        if (0..count).filter(|&o| root(&parent, o) == top).count() < 2 {
            continue;
        }
        let no = match numbers.iter().find(|(r, _)| *r == top) {
            Some((_, no)) => *no,
            None => {
                let no = numbers.len() as u32 + 1;
                numbers.push((top, no));
                no
            }
        };
        exercise.group_no = Some(no);
        lift_group[lift] = Some(no);
    }
    let rest_after = |pair: usize| rest_between(rows, active[pair - 1], active[pair]);
    for (lift, exercise) in exercises.iter_mut().enumerate() {
        if lift_group[lift].is_some() {
            continue;
        }
        let own: Vec<f64> = (1..active.len())
            .filter(|&pair| lift_of[pair - 1] == lift && lift_of[pair] == lift)
            .filter_map(rest_after)
            .collect();
        let known = if own.is_empty() {
            (1..active.len())
                .filter(|&pair| lift_of[pair - 1] == lift)
                .filter_map(rest_after)
                .collect()
        } else {
            own
        };
        exercise.rest_secs = inferred_rest(&known);
    }
    let mut groups: Vec<SessionGroup> = Vec::new();
    for (_, no) in &numbers {
        let members: Vec<usize> = (0..count).filter(|&l| lift_group[l] == Some(*no)).collect();
        let (Some(&first), Some(&last)) = (members.first(), members.last()) else {
            continue;
        };
        let known: Vec<f64> = (1..active.len())
            .filter(|&pair| lift_of[pair - 1] == last && lift_of[pair] == first)
            .filter_map(rest_after)
            .collect();
        groups.push(SessionGroup {
            group_no: *no,
            rest_secs: inferred_rest(&known),
        });
    }
    settle_groups(exercises, groups)
}
