use super::*;
use crate::strength::aggregate::exercises_by_muscle;
use crate::test_globals::{init_global_engine, serial_global_state};

const DAY: i64 = 86_400;
const BASE: i64 = 1_700_000_000;
const CATEGORY: u16 = 7;

fn a_set(order: u32, weight_kg: f64) -> fit::FitExerciseSet {
    fit::FitExerciseSet {
        set_order: order,
        exercise_category: CATEGORY,
        exercise_name: None,
        set_type: 0,
        repetitions: Some(8),
        weight_kg: Some(weight_kg),
        duration_secs: None,
        start_time: None,
        corrected_from: None,
        side: None,
    }
}

/// Two strength sessions a day apart, one unprocessed strength activity, and a
/// ride that must never reach a strength read.
fn seed_strength() {
    crate::with_persistent_engine(|engine| {
        for (id, name, date, sport) in [
            ("s1", "Push day", BASE, "WeightTraining"),
            ("s2", "Pull day", BASE + DAY, "WeightTraining"),
            ("s3", "Leg day", BASE + 2 * DAY, "WeightTraining"),
            ("r1", "Lake loop", BASE, "Ride"),
        ] {
            engine
                .db
                .execute(
                    "INSERT INTO activity_metrics (activity_id, name, date, distance, moving_time,
                         elapsed_time, elevation_gain, sport_type)
                     VALUES (?1, ?2, ?3, 0, 0, 0, 0, ?4)",
                    rusqlite::params![id, name, date, sport],
                )
                .unwrap();
        }
        engine
            .store_exercise_sets("s1", &[a_set(0, 40.0), a_set(1, 42.5)])
            .unwrap();
        engine.store_exercise_sets("s2", &[a_set(0, 50.0)]).unwrap();
        engine.mark_fit_outcome("s1", FitOutcome::Parsed).unwrap();
        engine.mark_fit_outcome("s2", FitOutcome::Parsed).unwrap();
        crate::persistence::ride_sources::hold_stored_rides(&engine.db);
    })
    .unwrap();
}

/// Scenario: an athlete has sets parsed from earlier, and this period's
/// strength sessions have no FIT outcome because their downloads failed. The
/// summary is empty and the tab said there were no workouts.
///
/// Expected behaviour: the screen read counts the strength activities in the
/// window still owed a file, and only those: a settled one, a ride and one
/// outside the window are not owed here.
#[test]
fn test_screen_data_counts_the_strength_activities_owed_in_the_window() {
    let _guard = serial_global_state();
    let _tmp = init_global_engine("strength_pooled_owed.db");
    seed_strength();
    let strength = StrengthManager::new();

    let whole = strength
        .get_screen_data(BASE as f64, (BASE + 7 * DAY) as f64, vec![])
        .unwrap();
    assert_eq!(whole.owed_count, 1, "s3 has no outcome; s1 and s2 settled");

    let before_s3 = strength
        .get_screen_data(BASE as f64, (BASE + 2 * DAY - 1) as f64, vec![])
        .unwrap();
    assert_eq!(before_s3.owed_count, 0, "s3 falls after the window");

    let only_s3 = strength
        .get_screen_data((BASE + 2 * DAY) as f64, (BASE + 3 * DAY - 1) as f64, vec![])
        .unwrap();
    assert_eq!(only_s3.summary.activity_count, 0);
    assert_eq!(only_s3.owed_count, 1);
}

#[test]
fn secondary_muscle_takes_half_of_each_set_in_the_period_read() {
    let _guard = serial_global_state();
    let _tmp = init_global_engine("strength_secondary_activity.db");
    seed_strength();
    let secondary = muscles::exercise_muscle_groups(CATEGORY, None)
        .iter()
        .find(|muscle| muscle.intensity == 1)
        .unwrap()
        .slug
        .clone();
    let sets =
        with_reader(|conn| pooled::exercise_sets_in_range(conn, BASE, BASE + DAY - 1).unwrap())
            .unwrap();
    let muscles = exercises_by_muscle(&sets);
    let exercise = &muscles
        .iter()
        .find(|m| m.muscle_slug == secondary)
        .unwrap()
        .exercises[0];
    assert_eq!(exercise.total_sets, 1.0);
    assert_eq!(exercise.total_reps, 8.0);
    assert_eq!(exercise.volume_kg, 330.0);
    assert_eq!(exercise.activity_count, 1);
}

#[test]
fn test_card_summary_counts_active_sets_only_and_aggregates_muscles_once() {
    let mut warmup = a_set(0, 20.0);
    warmup.set_type = 2;
    let sets = vec![warmup, a_set(1, 40.0), a_set(2, 42.5)];

    let card = strength_card_summary("s1", &sets, false);

    assert_eq!(card.activity_id, "s1");
    assert!(card.settled, "stored sets settle the activity");
    assert_eq!(card.active_set_count, 2);
    assert_eq!(card.exercise_count, 1);
    assert_eq!(card.total_volume_kg, 40.0 * 8.0 + 42.5 * 8.0);
    let expected: Vec<(String, u8)> = muscles::aggregate_muscle_groups(&sets)
        .into_iter()
        .map(|g| (g.slug, g.intensity))
        .collect();
    let muscles: Vec<(String, u8)> = card
        .muscles
        .into_iter()
        .map(|g| (g.slug, g.intensity))
        .collect();
    assert_eq!(muscles, expected);
    assert!(!muscles.is_empty());
}
