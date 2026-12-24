use super::*;

fn sets_of(category: u16, count: u32) -> Vec<(String, fit::FitExerciseSet)> {
    (0..count)
        .map(|order| {
            (
                "session-a".to_string(),
                fit::FitExerciseSet {
                    set_order: order,
                    exercise_category: category,
                    exercise_name: None,
                    set_type: 0,
                    repetitions: Some(8),
                    weight_kg: Some(40.0),
                    duration_secs: None,
                    start_time: None,
                    corrected_from: None,
                    side: None,
                },
            )
        })
        .collect()
}

/// Scenario: windows whose most trained muscle has 88, 12, 7.5 and 3.3 weighted sets.
/// Expected behaviour: the ceilings step on 1, 2, 2.5 or 5 times a power of ten, the
/// smallest step whose five ceilings reach the maximum.
#[test]
fn shade_ceilings_step_on_round_numbers_that_reach_the_maximum() {
    assert_eq!(
        diagram_shade_ceilings(88.0),
        vec![20.0, 40.0, 60.0, 80.0, 100.0]
    );
    assert_eq!(
        diagram_shade_ceilings(12.0),
        vec![2.5, 5.0, 7.5, 10.0, 12.5]
    );
    assert_eq!(diagram_shade_ceilings(7.5), vec![2.0, 4.0, 6.0, 8.0, 10.0]);
    assert_eq!(diagram_shade_ceilings(3.3), vec![1.0, 2.0, 3.0, 4.0, 5.0]);
    assert_eq!(diagram_shade_ceilings(10.0), vec![2.0, 4.0, 6.0, 8.0, 10.0]);
    assert_eq!(diagram_shade_ceilings(0.3), vec![0.1, 0.2, 0.3, 0.4, 0.5]);
}

/// Expected behaviour: a muscle's shade is the first step whose ceiling covers it.
#[test]
fn diagram_shade_brackets_by_the_round_ceilings() {
    assert_eq!(diagram_shade(18.0, 88.0), 1);
    assert_eq!(diagram_shade(20.0, 88.0), 1);
    assert_eq!(diagram_shade(20.1, 88.0), 2);
    assert_eq!(diagram_shade(88.0, 88.0), 5);
}

/// Expected behaviour: a window with nothing trained, or a non-finite or
/// negative maximum, covers no sets at any step.
#[test]
fn shade_ceilings_of_an_untrained_window_are_all_zero() {
    let none = vec![0.0; usize::from(DIAGRAM_SHADES)];
    assert_eq!(diagram_shade_ceilings(0.0), none);
    assert_eq!(diagram_shade_ceilings(f64::NAN), none);
    assert_eq!(diagram_shade_ceilings(-3.0), none);
}

/// Expected behaviour: the summary carries the ceilings of its own maximum, so
/// a shade and the legend's label for it come from one place.
#[test]
fn the_summary_carries_the_ceilings_of_its_maximum() {
    let summary = aggregate_strength_sets(&sets_of(7, 10));
    assert_eq!(
        summary.shade_ceilings,
        diagram_shade_ceilings(summary.max_weighted_sets)
    );
    assert_eq!(summary.shade_ceilings.len(), usize::from(DIAGRAM_SHADES));
    assert_eq!(aggregate_strength_sets(&[]).shade_ceilings, vec![0.0; 5]);
}

fn session_of(id: &str, category: u16, count: u32) -> Vec<(String, fit::FitExerciseSet)> {
    sets_of(category, count)
        .into_iter()
        .map(|(_, set)| (id.to_string(), set))
        .collect()
}

/// Scenario: three sessions of bench press, four sets in the first, and one of
/// curls.
///
/// Expected behaviour: each muscle counts a session once however many of its
/// sets worked it, and a muscle worked only secondarily counts its sessions
/// too, so the chest and the deltoids read three and the biceps one.
#[test]
fn each_muscle_counts_the_sessions_that_worked_it_once_each() {
    let mut sets = session_of("monday", 0, 4);
    sets.extend(session_of("wednesday", 0, 1));
    sets.extend(session_of("friday", 0, 2));
    sets.extend(session_of("friday", 7, 3));

    let sessions = muscle_session_counts(&sets);

    assert_eq!(sessions.get("chest"), Some(&3));
    assert_eq!(sessions.get("triceps"), Some(&3));
    assert_eq!(sessions.get("deltoids"), Some(&3));
    assert_eq!(sessions.get("biceps"), Some(&1));
    assert_eq!(sessions.get("calves"), None);
}
