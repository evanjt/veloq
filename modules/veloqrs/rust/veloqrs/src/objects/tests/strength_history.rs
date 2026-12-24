use super::*;

fn set(order: u32, weight: f64, reps: u16, start: Option<f64>) -> FfiExerciseSet {
    FfiExerciseSet {
        activity_id: "session-a".into(),
        set_order: order,
        exercise_category: 0,
        exercise_name: Some(1),
        display_name: "Squat".into(),
        set_type: 0,
        repetitions: Some(reps),
        weight_kg: Some(weight),
        duration_secs: Some(30.0),
        start_time: start,
        recorded_display_name: None,
        side: None,
    }
}

#[test]
fn test_summarise_session_best_set_and_rest() {
    let session = summarise_session(vec![
        set(0, 80.0, 5, Some(100.0)),
        set(1, 90.0, 3, Some(190.0)),
        set(2, 90.0, 4, Some(280.0)),
    ]);
    let group = &session.groups[0];
    assert_eq!(group.best_set.as_ref().unwrap().set_order, 2);
    assert_eq!(group.rest_seconds, vec![60.0, 60.0]);
}

#[test]
fn test_exercise_detail_reads_best_per_session_and_caps_estimate() {
    let engine = crate::persistence::PersistentEngine::in_memory().unwrap();
    for (id, date) in [("session-a", 1000), ("session-b", 2000)] {
        engine.db.execute(
            "INSERT INTO activity_metrics
             (activity_id, name, date, distance, moving_time, elapsed_time, elevation_gain, sport_type)
             VALUES (?1, ?2, ?3, 0, 0, 0, 0, 'WeightTraining')",
            rusqlite::params![id, "Weights", date],
        ).unwrap();
    }
    let make_set = |order, weight, reps| fit::FitExerciseSet {
        set_order: order,
        exercise_category: 25,
        exercise_name: Some(1),
        set_type: 0,
        repetitions: Some(reps),
        weight_kg: Some(weight),
        duration_secs: Some(30.0),
        start_time: None,
        corrected_from: None,
        side: None,
    };
    engine
        .store_exercise_sets("session-a", &[make_set(0, 70.0, 8), make_set(1, 80.0, 5)])
        .unwrap();
    engine
        .store_exercise_sets("session-b", &[make_set(0, 85.0, 12)])
        .unwrap();

    let detail =
        crate::persistence::screens::exercise_detail_data(&engine.db, 25, Some(1)).unwrap();
    assert_eq!(detail.sessions.len(), 2);
    assert_eq!(detail.sessions[0].best_set.weight_kg, Some(80.0));
    assert_eq!(
        detail.sessions[0].estimated_one_rep_max_kg,
        Some(80.0 * (1.0 + 5.0 / 30.0))
    );
    assert_eq!(detail.sessions[1].best_set.weight_kg, Some(85.0));
    assert_eq!(detail.sessions[1].estimated_one_rep_max_kg, None);
}

#[test]
fn test_exercise_detail_records_name_the_session_of_each_best() {
    let engine = crate::persistence::PersistentEngine::in_memory().unwrap();
    for (id, date) in [("session-a", 1000), ("session-b", 2000)] {
        engine.db.execute(
            "INSERT INTO activity_metrics
             (activity_id, name, date, distance, moving_time, elapsed_time, elevation_gain, sport_type)
             VALUES (?1, ?2, ?3, 0, 0, 0, 0, 'WeightTraining')",
            rusqlite::params![id, "Weights", date],
        ).unwrap();
    }
    let make_set = |order, weight, reps| fit::FitExerciseSet {
        set_order: order,
        exercise_category: 25,
        exercise_name: Some(1),
        set_type: 0,
        repetitions: Some(reps),
        weight_kg: Some(weight),
        duration_secs: Some(30.0),
        start_time: None,
        corrected_from: None,
        side: None,
    };
    engine
        .store_exercise_sets("session-a", &[make_set(0, 70.0, 8), make_set(1, 80.0, 5)])
        .unwrap();
    engine
        .store_exercise_sets("session-b", &[make_set(0, 85.0, 12)])
        .unwrap();

    let records = crate::persistence::screens::exercise_detail_data(&engine.db, 25, Some(1))
        .unwrap()
        .records;
    let best_set = records.best_set.expect("a best set");
    assert_eq!(best_set.best_set.weight_kg, Some(85.0));
    assert_eq!(best_set.activity_id, "session-b");
    let one_rep = records.one_rep_max.expect("a one-rep estimate");
    assert_eq!(one_rep.value, 80.0 * (1.0 + 5.0 / 30.0));
    assert_eq!(one_rep.activity_id, "session-a");
    assert_eq!(one_rep.date, 1000.0);
    let volume = records.best_volume.expect("a best volume");
    assert_eq!(volume.value, 85.0 * 12.0);
    assert_eq!(volume.activity_id, "session-b");
    assert_eq!(volume.date, 2000.0);
}

#[test]
fn test_exercise_detail_records_are_empty_without_sessions() {
    let engine = crate::persistence::PersistentEngine::in_memory().unwrap();
    let records = crate::persistence::screens::exercise_detail_data(&engine.db, 25, Some(1))
        .unwrap()
        .records;
    assert!(records.best_set.is_none());
    assert!(records.one_rep_max.is_none());
    assert!(records.best_volume.is_none());
}

fn seeded_exercise(
    sessions: &[(&str, i64, Vec<fit::FitExerciseSet>)],
) -> crate::persistence::PersistentEngine {
    let engine = crate::persistence::PersistentEngine::in_memory().unwrap();
    for (id, date, sets) in sessions {
        engine.db.execute(
            "INSERT INTO activity_metrics
             (activity_id, name, date, distance, moving_time, elapsed_time, elevation_gain, sport_type)
             VALUES (?1, ?2, ?3, 0, 0, 0, 0, 'WeightTraining')",
            rusqlite::params![id, "Weights", date],
        ).unwrap();
        engine.store_exercise_sets(id, sets).unwrap();
    }
    engine
}

const THREE_YEARS: i64 = 3 * 365 * 86_400;

fn index_engine() -> crate::persistence::PersistentEngine {
    let engine = crate::persistence::PersistentEngine::in_memory().unwrap();
    for (id, date) in [
        ("old", 1_000),
        ("mid", 1_000 + THREE_YEARS),
        ("new", 2_000 + THREE_YEARS),
    ] {
        engine.db.execute(
            "INSERT INTO activity_metrics
             (activity_id, name, date, distance, moving_time, elapsed_time, elevation_gain, sport_type)
             VALUES (?1, ?2, ?3, 0, 0, 0, 0, 'WeightTraining')",
            rusqlite::params![id, "Weights", date],
        ).unwrap();
    }
    engine
}

fn stored_set(
    order: u32,
    set_type: u8,
    reps: Option<u16>,
    weight: Option<f64>,
    duration: Option<f64>,
) -> fit::FitExerciseSet {
    fit::FitExerciseSet {
        set_order: order,
        exercise_category: 25,
        exercise_name: Some(1),
        set_type,
        repetitions: reps,
        weight_kg: weight,
        duration_secs: duration,
        start_time: None,
        corrected_from: None,
        side: None,
    }
}

fn index_set(
    order: u32,
    category: u16,
    name: u16,
    set_type: u8,
    weight: f64,
    reps: u16,
) -> fit::FitExerciseSet {
    fit::FitExerciseSet {
        set_order: order,
        exercise_category: category,
        exercise_name: Some(name),
        set_type,
        repetitions: Some(reps),
        weight_kg: Some(weight),
        duration_secs: Some(30.0),
        start_time: None,
        corrected_from: None,
        side: None,
    }
}

#[test]
fn test_exercise_detail_session_carries_its_sets_volume_and_count() {
    let engine = seeded_exercise(&[(
        "session-a",
        1000,
        vec![
            stored_set(0, 2, Some(10), Some(20.0), None),
            stored_set(1, 0, Some(8), Some(60.0), None),
            stored_set(2, 0, Some(5), Some(80.0), None),
            stored_set(3, 0, None, None, Some(45.0)),
            stored_set(4, 0, Some(5), Some(70.0), None),
        ],
    )]);

    let detail =
        crate::persistence::screens::exercise_detail_data(&engine.db, 25, Some(1)).unwrap();
    let session = &detail.sessions[0];
    let orders: Vec<u32> = session.sets.iter().map(|set| set.set_order).collect();
    assert_eq!(orders, vec![1, 2, 3, 4]);
    assert_eq!(session.set_count, 4);
    assert_eq!(session.volume_kg, 8.0 * 60.0 + 5.0 * 80.0 + 5.0 * 70.0);
    let timed = &session.sets[2];
    assert_eq!(timed.weight_kg, None);
    assert_eq!(timed.duration_secs, Some(45.0));
    assert_eq!(timed.estimated_one_rep_max_kg, None);
    assert_eq!(
        session.sets[1].estimated_one_rep_max_kg,
        Some(80.0 * (1.0 + 5.0 / 30.0))
    );
    assert_eq!(session.best_set.weight_kg, Some(80.0));
}

#[test]
fn test_exercise_detail_flags_the_sessions_that_set_a_record_at_the_time() {
    let engine = seeded_exercise(&[
        (
            "session-a",
            1000,
            vec![stored_set(0, 0, Some(5), Some(80.0), None)],
        ),
        (
            "session-b",
            2000,
            vec![stored_set(0, 0, Some(5), Some(80.0), None)],
        ),
        (
            "session-c",
            3000,
            vec![stored_set(0, 0, Some(5), Some(90.0), None)],
        ),
        (
            "session-d",
            4000,
            vec![stored_set(0, 0, Some(3), Some(60.0), None)],
        ),
    ]);

    let detail =
        crate::persistence::screens::exercise_detail_data(&engine.db, 25, Some(1)).unwrap();
    let flags: Vec<(bool, bool, bool)> = detail
        .sessions
        .iter()
        .map(|s| {
            (
                s.set_best_set_record,
                s.set_one_rep_record,
                s.set_volume_record,
            )
        })
        .collect();
    assert_eq!(
        flags,
        vec![
            (true, true, true),
            (false, false, false),
            (true, true, true),
            (false, false, false),
        ]
    );
}

#[test]
fn test_exercise_index_lists_an_exercise_done_once_long_ago_with_its_date() {
    let engine = index_engine();
    engine
        .store_exercise_sets("old", &[index_set(0, 25, 1, 0, 60.0, 5)])
        .unwrap();

    let index = crate::persistence::screens::exercise_index_data(&engine.db).unwrap();

    assert_eq!(index.len(), 1);
    assert_eq!(index[0].category, 25);
    assert_eq!(index[0].sessions, 1);
    assert_eq!(index[0].first_done, 1_000);
    assert_eq!(index[0].last_done, 1_000);
}

#[test]
fn test_exercise_index_makes_one_row_of_a_named_exercise_with_the_best_across_sessions() {
    let engine = index_engine();
    engine
        .store_exercise_sets("old", &[index_set(0, 25, 1, 0, 70.0, 5)])
        .unwrap();
    engine
        .store_exercise_sets("new", &[index_set(0, 25, 1, 0, 90.0, 3)])
        .unwrap();

    let index = crate::persistence::screens::exercise_index_data(&engine.db).unwrap();

    assert_eq!(index.len(), 1);
    assert_eq!(index[0].sessions, 2);
    assert_eq!(index[0].first_done, 1_000);
    assert_eq!(index[0].last_done, 2_000 + THREE_YEARS);
    let best = index[0]
        .detail
        .records
        .best_set
        .as_ref()
        .expect("a best set");
    assert_eq!(best.best_set.weight_kg, Some(90.0));
}

#[test]
fn test_exercise_index_leaves_out_an_exercise_with_no_active_set() {
    let engine = index_engine();
    engine
        .store_exercise_sets(
            "old",
            &[
                index_set(0, 25, 1, 1, 20.0, 10),
                index_set(1, 40, 1, 0, 50.0, 8),
            ],
        )
        .unwrap();

    let index = crate::persistence::screens::exercise_index_data(&engine.db).unwrap();

    assert_eq!(
        index.iter().map(|row| row.category).collect::<Vec<_>>(),
        vec![40]
    );
}

#[test]
fn test_exercise_index_records_equal_the_detail_records_of_the_category() {
    let engine = index_engine();
    engine
        .store_exercise_sets(
            "old",
            &[
                index_set(0, 25, 1, 0, 70.0, 8),
                index_set(1, 25, 1, 0, 80.0, 5),
            ],
        )
        .unwrap();
    engine
        .store_exercise_sets("mid", &[index_set(0, 25, 1, 0, 85.0, 12)])
        .unwrap();
    engine
        .store_exercise_sets("new", &[index_set(0, 25, 1, 0, 82.5, 4)])
        .unwrap();

    let index = crate::persistence::screens::exercise_index_data(&engine.db).unwrap();
    let detail =
        crate::persistence::screens::exercise_detail_data(&engine.db, 25, Some(1)).unwrap();

    assert_eq!(index.len(), 1);
    let (row, expected) = (&index[0].detail.records, &detail.records);
    assert_eq!(
        row.best_set.as_ref().unwrap().best_set.weight_kg,
        expected.best_set.as_ref().unwrap().best_set.weight_kg
    );
    assert_eq!(
        row.one_rep_max.as_ref().unwrap().value,
        expected.one_rep_max.as_ref().unwrap().value
    );
    assert_eq!(
        row.one_rep_max.as_ref().unwrap().date,
        expected.one_rep_max.as_ref().unwrap().date
    );
    assert_eq!(
        row.best_volume.as_ref().unwrap().value,
        expected.best_volume.as_ref().unwrap().value
    );
    assert_eq!(index[0].detail.exercise_name, detail.exercise_name);
}

#[test]
fn test_exercise_index_carries_the_last_eight_one_rep_estimates_oldest_first() {
    let engine = index_engine();
    for i in 0..10 {
        let id = format!("s{i}");
        engine.db.execute(
            "INSERT INTO activity_metrics
             (activity_id, name, date, distance, moving_time, elapsed_time, elevation_gain, sport_type)
             VALUES (?1, 'Weights', ?2, 0, 0, 0, 0, 'WeightTraining')",
            rusqlite::params![id, 10_000 + i64::from(i)],
        ).unwrap();
        engine
            .store_exercise_sets(&id, &[index_set(0, 25, 1, 0, 50.0 + f64::from(i), 5)])
            .unwrap();
    }

    let index = crate::persistence::screens::exercise_index_data(&engine.db).unwrap();

    let dates: Vec<f64> = index[0].recent_one_rep_max.iter().map(|r| r.date).collect();
    assert_eq!(
        dates,
        (2..10).map(|i| 10_000.0 + f64::from(i)).collect::<Vec<_>>()
    );
}

#[test]
fn test_exercise_detail_session_estimate_is_the_best_of_its_sets() {
    let engine = seeded_exercise(&[
        (
            "session-a",
            1000,
            vec![
                stored_set(0, 0, Some(3), Some(100.0), None),
                stored_set(1, 0, Some(8), Some(95.0), None),
            ],
        ),
        (
            "session-b",
            2000,
            vec![stored_set(0, 0, Some(3), Some(100.0), None)],
        ),
    ]);

    let detail =
        crate::persistence::screens::exercise_detail_data(&engine.db, 25, Some(1)).unwrap();
    let first = &detail.sessions[0];
    assert_eq!(first.best_set.weight_kg, Some(100.0));
    assert_eq!(
        first.estimated_one_rep_max_kg,
        Some(95.0 * (1.0 + 8.0 / 30.0))
    );
    assert!(first.set_one_rep_record);

    let second = &detail.sessions[1];
    assert_eq!(
        second.estimated_one_rep_max_kg,
        Some(100.0 * (1.0 + 3.0 / 30.0))
    );
    assert!(!second.set_one_rep_record);

    let one_rep = detail.records.one_rep_max.expect("a one-rep estimate");
    assert_eq!(one_rep.value, 95.0 * (1.0 + 8.0 / 30.0));
    assert_eq!(one_rep.activity_id, "session-a");
    let change = detail.one_rep_max_change.expect("a one-rep change");
    assert_eq!(
        change.change_kg,
        100.0 * (1.0 + 3.0 / 30.0) - 95.0 * (1.0 + 8.0 / 30.0)
    );
}

#[test]
fn test_exercise_detail_session_estimate_comes_from_the_lighter_set_past_ten_reps() {
    let engine = seeded_exercise(&[(
        "session-a",
        1000,
        vec![
            stored_set(0, 0, Some(12), Some(85.0), None),
            stored_set(1, 0, Some(5), Some(80.0), None),
        ],
    )]);

    let detail =
        crate::persistence::screens::exercise_detail_data(&engine.db, 25, Some(1)).unwrap();
    let session = &detail.sessions[0];
    assert_eq!(session.best_set.weight_kg, Some(85.0));
    assert_eq!(
        session.estimated_one_rep_max_kg,
        Some(80.0 * (1.0 + 5.0 / 30.0))
    );
}

#[test]
fn test_exercise_detail_keeps_sessions_done_without_weight() {
    let engine = seeded_exercise(&[
        (
            "bodyweight-zero",
            1000,
            vec![stored_set(0, 0, Some(12), Some(0.0), None)],
        ),
        (
            "bodyweight-reps",
            2000,
            vec![
                stored_set(0, 0, Some(10), None, None),
                stored_set(1, 0, Some(15), None, None),
                stored_set(2, 0, Some(12), None, None),
            ],
        ),
        (
            "timed-holds",
            3000,
            vec![
                stored_set(0, 0, None, None, Some(30.0)),
                stored_set(1, 0, None, None, Some(55.0)),
                stored_set(2, 0, None, None, Some(40.0)),
            ],
        ),
    ]);

    let detail =
        crate::persistence::screens::exercise_detail_data(&engine.db, 25, Some(1)).unwrap();
    let ids: Vec<&str> = detail
        .sessions
        .iter()
        .map(|session| session.activity_id.as_str())
        .collect();
    assert_eq!(
        ids,
        vec!["bodyweight-zero", "bodyweight-reps", "timed-holds"]
    );
    assert_eq!(detail.sessions[1].best_set.repetitions, Some(15));
    assert_eq!(detail.sessions[1].estimated_one_rep_max_kg, None);
    assert_eq!(detail.sessions[2].best_set.duration_secs, Some(55.0));
    assert!(detail.records.one_rep_max.is_none());
}

#[test]
fn test_exercise_detail_weighted_set_outranks_unweighted_ones_in_a_session() {
    let engine = seeded_exercise(&[(
        "mixed",
        1000,
        vec![
            stored_set(0, 0, Some(30), None, None),
            stored_set(1, 0, Some(5), Some(20.0), None),
            stored_set(2, 0, Some(40), None, None),
        ],
    )]);
    let detail =
        crate::persistence::screens::exercise_detail_data(&engine.db, 25, Some(1)).unwrap();
    assert_eq!(detail.sessions.len(), 1);
    assert_eq!(detail.sessions[0].best_set.weight_kg, Some(20.0));
}

#[test]
fn test_exercise_detail_keeps_each_named_exercise_of_a_category_apart() {
    let engine = index_engine();
    engine
        .store_exercise_sets(
            "old",
            &[
                index_set(0, 28, 6, 0, 100.0, 5),
                index_set(1, 28, 0, 0, 220.0, 5),
            ],
        )
        .unwrap();
    engine
        .store_exercise_sets("mid", &[index_set(0, 28, 6, 0, 90.0, 5)])
        .unwrap();

    let squat = crate::persistence::screens::exercise_detail_data(&engine.db, 28, Some(6)).unwrap();
    let press = crate::persistence::screens::exercise_detail_data(&engine.db, 28, Some(0)).unwrap();

    let best = squat.records.best_set.as_ref().expect("a best set");
    assert_eq!(best.best_set.weight_kg, Some(100.0));
    assert_eq!(squat.sessions.len(), 2);
    assert_eq!(squat.exercise_name_id, Some(6));
    assert_eq!(squat.exercise_name, best.best_set.display_name);
    assert_eq!(press.sessions.len(), 1);
    assert_eq!(
        press.records.best_set.unwrap().best_set.weight_kg,
        Some(220.0)
    );
}

#[test]
fn test_exercise_detail_of_no_name_reads_only_sets_without_one() {
    let engine = index_engine();
    let mut unnamed = index_set(0, 28, 0, 0, 60.0, 5);
    unnamed.exercise_name = None;
    engine
        .store_exercise_sets("old", &[unnamed, index_set(1, 28, 6, 0, 100.0, 5)])
        .unwrap();

    let detail = crate::persistence::screens::exercise_detail_data(&engine.db, 28, None).unwrap();

    assert_eq!(detail.sessions.len(), 1);
    assert_eq!(detail.exercise_name_id, None);
    assert_eq!(
        detail.records.best_set.unwrap().best_set.weight_kg,
        Some(60.0)
    );
}

#[test]
fn test_exercise_index_makes_a_row_of_each_named_exercise() {
    let engine = index_engine();
    engine
        .store_exercise_sets(
            "old",
            &[
                index_set(0, 28, 6, 0, 100.0, 5),
                index_set(1, 28, 0, 0, 220.0, 5),
            ],
        )
        .unwrap();

    let index = crate::persistence::screens::exercise_index_data(&engine.db).unwrap();

    assert_eq!(index.len(), 2);
    let squat = index.iter().find(|row| row.name_id == Some(6)).unwrap();
    assert_eq!(
        squat
            .detail
            .records
            .best_set
            .as_ref()
            .unwrap()
            .best_set
            .weight_kg,
        Some(100.0)
    );
}
