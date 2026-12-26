//! How a recorded strength session goes up to intervals.icu: whether it is a
//! file or a manual entry, and the plain-text summary of its sets that goes in
//! the upload's description.

use super::catalogue;
use super::weight::{WeightUnit, display_weight};
use crate::persistence::strength_sessions::{SessionExercise, SessionSet, StrengthSession};

/// Whether a set counts toward the summary and the file: done, and not a
/// warm-up.
fn is_working(set: &SessionSet) -> bool {
    set.done && !set.warm_up
}

/// A number without trailing zeros, to two decimals.
fn plain(value: f64) -> String {
    let hundredths = (value * 100.0).round() / 100.0;
    if hundredths.fract() == 0.0 {
        format!("{hundredths:.0}")
    } else {
        format!("{hundredths}")
    }
}

/// Whether an exercise's sets take a weight: its equipment is not bodyweight, or a set
/// carries a weight above zero. A bodyweight exercise's stored 0 kg is not a weight.
pub(crate) fn exercise_weighted(exercise: &SessionExercise) -> bool {
    let loaded = exercise
        .exercise_name
        .and_then(|name| catalogue::lookup(exercise.exercise_category, name))
        .is_some_and(|e| e.equipment != catalogue::Equipment::Bodyweight);
    loaded
        || exercise
            .sets
            .iter()
            .any(|set| set.weight_kg.is_some_and(|kg| kg > 0.0))
}

/// The weight a set shows: none on an exercise that takes no weight.
fn shown_weight(set: &SessionSet, weighted: bool) -> Option<f64> {
    set.weight_kg.filter(|_| weighted)
}

/// One set as written in a line: reps, then `× weight` when it has one, or the
/// hold's seconds when it has no reps.
fn set_text(set: &SessionSet, weighted: bool, unit: WeightUnit) -> String {
    let shown = |kg: f64| plain(display_weight(kg, unit));
    match (set.reps, shown_weight(set, weighted), set.duration_secs) {
        (Some(reps), Some(kg), _) => format!("{reps} × {}", shown(kg)),
        (Some(reps), None, _) => reps.to_string(),
        (None, _, Some(secs)) => format!("{} s", plain(secs)),
        (None, Some(kg), None) => shown(kg),
        // A done set nobody counted: a mark, never a number the reader would take for a count.
        (None, None, None) => "?".to_string(),
    }
}

fn unit_word(unit: WeightUnit) -> &'static str {
    match unit {
        WeightUnit::Kilogram => "kg",
        WeightUnit::Pound => "lb",
    }
}

/// One set on its own, with the unit when it shows a weight: `8 × 31 kg`.
pub(crate) fn set_text_with_unit(set: &SessionSet, weighted: bool, unit: WeightUnit) -> String {
    let text = set_text(set, weighted, unit);
    let shows_weight = matches!(
        (set.reps, shown_weight(set, weighted), set.duration_secs),
        (Some(_), Some(_), _) | (None, Some(_), None)
    );
    if shows_weight {
        format!("{text} {}", unit_word(unit))
    } else {
        text
    }
}

/// An exercise's line, `None` when it has no working set.
fn exercise_line(exercise: &SessionExercise, unit: WeightUnit) -> Option<String> {
    let sets: Vec<&SessionSet> = exercise.sets.iter().filter(|s| is_working(s)).collect();
    if sets.is_empty() {
        return None;
    }
    let name = exercise
        .exercise_name
        .and_then(|name| catalogue::display_name(exercise.exercise_category, name))
        .unwrap_or_else(|| "Exercise".to_string());
    let weighted = exercise_weighted(exercise);
    let suffix = if sets
        .iter()
        .any(|s| shown_weight(s, weighted).is_some() && s.reps.is_some())
    {
        format!(" {}", unit_word(unit))
    } else {
        String::new()
    };
    let texts: Vec<String> = sets.into_iter().map(|s| set_text(s, weighted, unit)).collect();
    Some(format!("{name}: {}{suffix}", texts.join(", ")))
}

/// The description an upload carries: one line per exercise, then the
/// athlete's own notes. `summary` off leaves the notes alone. `None` when
/// there is nothing to say. Weights are shown in the athlete's unit.
pub fn description(
    session: &StrengthSession,
    summary: bool,
    notes: Option<&str>,
    unit: WeightUnit,
) -> Option<String> {
    let lines: Vec<String> = if summary {
        session
            .exercises
            .iter()
            .filter_map(|e| exercise_line(e, unit))
            .collect()
    } else {
        Vec::new()
    };
    let notes = notes.map(str::trim).filter(|n| !n.is_empty());
    let mut parts = Vec::new();
    if !lines.is_empty() {
        parts.push(lines.join("\n"));
    }
    parts.extend(notes.map(str::to_string));
    (!parts.is_empty()).then(|| parts.join("\n\n"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::persistence::strength_sessions::SessionKind;

    fn exercise_named(key: &str, sets: Vec<SessionSet>) -> SessionExercise {
        let (category, name) = crate::strength::catalogue::all()
            .find(|e| e.label_key == key)
            .map(|e| (e.category, e.name))
            .expect("the catalogue holds the exercise");
        SessionExercise {
            exercise_category: category,
            exercise_name: Some(name),
            sets,
            ..SessionExercise::default()
        }
    }

    fn done(reps: u32, kg: f64) -> SessionSet {
        SessionSet {
            reps: Some(reps),
            weight_kg: Some(kg),
            done: true,
            ..SessionSet::default()
        }
    }

    fn session(exercises: Vec<SessionExercise>) -> StrengthSession {
        StrengthSession {
            id: "s".into(),
            kind: SessionKind::Finished,
            name: None,
            activity_key: Some("ride".into()),
            intervals_id: None,
            started_at: Some(0),
            ended_at: Some(10),
            last_used_at: None,
            created_at: 0,
            exercises,
            groups: vec![],
            rests: vec![],
            current_exercise: None,
            current_set: None,
            rest_started_at: None,
            rest_target_secs: None,
            paired_event_id: None,
            line_id: None,
            heart_rate: Vec::new(),
            notes: Vec::new(),
            next_set_key: 0,
        }
    }

    fn fixture() -> StrengthSession {
        session(vec![
            exercise_named(
                "incline_dumbbell_bench_press",
                vec![
                    SessionSet {
                        warm_up: true,
                        ..done(15, 10.0)
                    },
                    done(12, 20.0),
                    done(10, 20.0),
                    done(8, 10.0),
                    SessionSet {
                        reps: Some(6),
                        weight_kg: Some(30.0),
                        done: false,
                        ..SessionSet::default()
                    },
                ],
            ),
            exercise_named("barbell_bench_press", vec![done(5, 62.5), done(5, 62.5)]),
        ])
    }

    #[test]
    fn one_line_per_exercise_with_working_sets_only() {
        assert_eq!(
            description(&fixture(), true, None, WeightUnit::Kilogram).as_deref(),
            Some(
                "Incline Dumbbell Bench Press: 12 × 20, 10 × 20, 8 × 10 kg\n\
                 Barbell Bench Press: 5 × 62.5, 5 × 62.5 kg"
            )
        );
    }

    #[test]
    fn a_pound_athlete_reads_pounds_in_the_description() {
        let session = session(vec![exercise_named(
            "barbell_bench_press",
            vec![done(5, 60.0), done(5, 60.0)],
        )]);
        assert_eq!(
            description(&session, true, None, WeightUnit::Kilogram).as_deref(),
            Some("Barbell Bench Press: 5 × 60, 5 × 60 kg")
        );
        assert_eq!(
            description(&session, true, None, WeightUnit::Pound).as_deref(),
            Some("Barbell Bench Press: 5 × 132.3, 5 × 132.3 lb")
        );
    }

    #[test]
    fn with_the_summary_off_only_the_notes_go() {
        assert_eq!(
            description(&fixture(), false, Some("Felt strong"), WeightUnit::Kilogram).as_deref(),
            Some("Felt strong")
        );
        assert_eq!(
            description(&fixture(), false, None, WeightUnit::Kilogram),
            None
        );
        assert_eq!(
            description(&fixture(), false, Some("  "), WeightUnit::Kilogram),
            None
        );
    }

    #[test]
    fn a_bodyweight_set_shows_reps_and_a_hold_shows_seconds() {
        let held = SessionSet {
            duration_secs: Some(45.0),
            done: true,
            ..SessionSet::default()
        };
        let reps_only = SessionSet {
            reps: Some(12),
            done: true,
            ..SessionSet::default()
        };
        let text = description(
            &session(vec![
                exercise_named("barbell_bench_press", vec![reps_only]),
                exercise_named("abs_jabs", vec![held]),
            ]),
            true,
            None,
            WeightUnit::Kilogram,
        )
        .unwrap();
        assert_eq!(text, "Barbell Bench Press: 12\nAbs Jabs: 45 s");
    }

    #[test]
    fn a_done_set_with_no_count_is_marked_and_never_written_as_one_rep() {
        let uncounted = SessionSet {
            done: true,
            ..SessionSet::default()
        };
        let text = description(
            &session(vec![exercise_named(
                "barbell_bench_press",
                vec![uncounted.clone(), uncounted.clone(), uncounted],
            )]),
            true,
            None,
            WeightUnit::Kilogram,
        )
        .unwrap();
        assert_eq!(text, "Barbell Bench Press: ?, ?, ?");
    }

    #[test]
    fn a_bodyweight_set_reads_as_reps_and_added_weight_keeps_its_weight() {
        let unit = WeightUnit::Kilogram;
        let at = |kg: f64| SessionSet {
            reps: Some(10),
            weight_kg: Some(kg),
            done: true,
            ..SessionSet::default()
        };
        let table = [
            ("barbell_bench_press", vec![at(60.0)], "10 × 60 kg"),
            ("barbell_bench_press", vec![at(0.0)], "10 × 0 kg"),
            ("push_up", vec![at(0.0)], "10"),
            ("push_up", vec![at(5.0)], "10 × 5 kg"),
        ];
        for (key, sets, expected) in table {
            let exercise = exercise_named(key, sets);
            let weighted = exercise_weighted(&exercise);
            assert_eq!(
                set_text_with_unit(&exercise.sets[0], weighted, unit),
                expected,
                "{key}"
            );
        }
        let held = exercise_named(
            "plank",
            vec![SessionSet {
                duration_secs: Some(30.0),
                weight_kg: Some(0.0),
                done: true,
                ..SessionSet::default()
            }],
        );
        assert_eq!(
            set_text_with_unit(&held.sets[0], exercise_weighted(&held), unit),
            "30 s"
        );
        let line = description(
            &session(vec![exercise_named("push_up", vec![at(0.0), at(0.0)])]),
            true,
            None,
            unit,
        )
        .unwrap();
        assert!(!line.contains("kg"), "{line}");
    }
}
