use super::*;
use std::sync::atomic::{AtomicUsize, Ordering};

fn track(latitude: f64) -> Vec<GpsPoint> {
    (0..200)
        .map(|index| GpsPoint::new(latitude + f64::from(index) * 0.00001, 7.0))
        .collect()
}

fn group() -> RouteGroup {
    RouteGroup {
        group_id: "r_1".to_string(),
        representative_id: "a".to_string(),
        activity_ids: ["a", "b", "c"].map(str::to_string).to_vec(),
        sport_type: "Ride".to_string(),
        bounds: None,
        custom_name: None,
        best_time: None,
        avg_time: None,
        best_pace: None,
        best_activity_id: None,
    }
}

#[test]
fn test_set_route_representative_persists_self_match_and_zero_match() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    engine
        .add_activity("a".into(), track(47.0), "Ride".into())
        .unwrap();
    engine
        .add_activity("b".into(), track(47.0), "Ride".into())
        .unwrap();
    engine
        .add_activity("c".into(), track(48.0), "Ride".into())
        .unwrap();
    engine.groups = vec![group()];
    engine.db.execute(
        "INSERT INTO route_groups (id, representative_id, activity_ids, sport_type) VALUES ('r_1', 'a', '[\"a\",\"b\",\"c\"]', 'Ride')",
        [],
    ).unwrap();
    engine.activity_matches.insert(
        "r_1".into(),
        ["a", "b", "c"]
            .map(|activity_id| ActivityMatchInfo {
                activity_id: activity_id.to_string(),
                match_percentage: 40.0,
                direction: Direction::Same,
            })
            .to_vec(),
    );
    for activity_id in ["a", "b", "c"] {
        engine.db.execute(
            "INSERT INTO activity_matches (route_id, activity_id, match_percentage, direction) VALUES ('r_1', ?, 40.0, 'same')",
            [activity_id],
        ).unwrap();
    }

    engine.set_route_representative("r_1", "b").unwrap();
    let percentage = |activity_id: &str| {
        engine.db.query_row(
        "SELECT match_percentage FROM activity_matches WHERE route_id = 'r_1' AND activity_id = ?",
        [activity_id],
        |row| row.get::<_, f64>(0),
    ).unwrap()
    };
    assert_eq!(percentage("b"), 100.0);
    assert_eq!(percentage("c"), 0.0);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn test_set_route_representative_records_self_match_without_track() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    let mut route = group();
    route.activity_ids = ["a", "b"].map(str::to_string).to_vec();
    engine.groups = vec![route];
    engine.db.execute(
        "INSERT INTO route_groups (id, representative_id, activity_ids, sport_type) VALUES ('r_1', 'a', '[\"a\",\"b\"]', 'Ride')",
        [],
    ).unwrap();
    engine.activity_matches.insert(
        "r_1".into(),
        vec![ActivityMatchInfo {
            activity_id: "b".into(),
            match_percentage: 40.0,
            direction: Direction::Same,
        }],
    );
    engine.db.execute(
        "INSERT INTO activity_matches (route_id, activity_id, match_percentage, direction) VALUES ('r_1', 'b', 40.0, 'same')",
        [],
    ).unwrap();

    engine.set_route_representative("r_1", "b").unwrap();
    let stored: f64 = engine.db.query_row(
        "SELECT match_percentage FROM activity_matches WHERE route_id = 'r_1' AND activity_id = 'b'",
        [],
        |row| row.get(0),
    ).unwrap();
    assert_eq!(stored, 100.0);
}

fn corridor(reversed: bool) -> Vec<GpsPoint> {
    let mut points: Vec<GpsPoint> = (0..200)
        .map(|index| GpsPoint::new(47.0 + f64::from(index) * 0.0001, 7.0))
        .collect();
    if reversed {
        points.reverse();
    }
    points
}

fn stored_direction(engine: &PersistentEngine, activity_id: &str) -> String {
    engine
        .db
        .query_row(
            "SELECT direction FROM activity_matches WHERE route_id = 'r_1' AND activity_id = ?",
            [activity_id],
            |row| row.get(0),
        )
        .unwrap()
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn test_measure_match_percentages_measures_direction_of_a_member_with_no_row() {
    let tracks: HashMap<&str, Vec<GpsPoint>> = HashMap::from([
        ("a", corridor(false)),
        ("b", corridor(false)),
        ("c", corridor(true)),
    ]);

    let measured = crate::persistence::routes::measure_match_percentages(
        &[group()],
        &HashMap::new(),
        &tracematch::MatchConfig::default(),
        |id| tracks.get(id).cloned(),
        None,
        &HashMap::new(),
        None,
    );

    let direction = |activity_id: &str| {
        measured["r_1"]
            .iter()
            .find(|m| m.activity_id == activity_id)
            .unwrap()
            .direction
    };
    assert_eq!(direction("b"), Direction::Same);
    assert_eq!(direction("c"), Direction::Reverse);
}

#[test]
fn test_measure_match_percentages_replaces_a_stored_direction_with_the_measured_one() {
    let tracks: HashMap<&str, Vec<GpsPoint>> = HashMap::from([
        ("a", corridor(false)),
        ("b", corridor(false)),
        ("c", corridor(true)),
    ]);
    let seed = HashMap::from([(
        "r_1".to_string(),
        ["a", "b", "c"]
            .map(|activity_id| ActivityMatchInfo {
                activity_id: activity_id.to_string(),
                match_percentage: 0.0,
                direction: Direction::Same,
            })
            .to_vec(),
    )]);

    let measured = crate::persistence::routes::measure_match_percentages(
        &[group()],
        &seed,
        &tracematch::MatchConfig::default(),
        |id| tracks.get(id).cloned(),
        None,
        &HashMap::new(),
        Some("c"),
    );

    let direction = |activity_id: &str| {
        measured["r_1"]
            .iter()
            .find(|m| m.activity_id == activity_id)
            .unwrap()
            .direction
    };
    assert_eq!(direction("a"), Direction::Reverse);
    assert_eq!(direction("b"), Direction::Reverse);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn test_set_route_representative_stores_the_measured_direction() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    engine
        .add_activity("a".into(), corridor(false), "Ride".into())
        .unwrap();
    engine
        .add_activity("b".into(), corridor(false), "Ride".into())
        .unwrap();
    engine
        .add_activity("c".into(), corridor(true), "Ride".into())
        .unwrap();
    engine.groups = vec![group()];
    engine.db.execute(
        "INSERT INTO route_groups (id, representative_id, activity_ids, sport_type) VALUES ('r_1', 'a', '[\"a\",\"b\",\"c\"]', 'Ride')",
        [],
    ).unwrap();
    for activity_id in ["a", "b", "c"] {
        engine.db.execute(
            "INSERT INTO activity_matches (route_id, activity_id, match_percentage, direction) VALUES ('r_1', ?, 0.0, 'same')",
            [activity_id],
        ).unwrap();
    }

    engine.set_route_representative("r_1", "c").unwrap();

    assert_eq!(stored_direction(&engine, "a"), "reverse");
    assert_eq!(stored_direction(&engine, "b"), "reverse");
    assert_eq!(stored_direction(&engine, "c"), "same");
}

fn offset_corridor(reversed: bool, metres_east: f64) -> Vec<GpsPoint> {
    let degrees = metres_east / (111_320.0 * 47.0_f64.to_radians().cos());
    corridor(reversed)
        .into_iter()
        .map(|p| GpsPoint::new(p.latitude, p.longitude + degrees))
        .collect()
}

fn measure_with_offset_member(reversed: bool, metres_east: f64) -> (f64, Direction) {
    let tracks: HashMap<&str, Vec<GpsPoint>> = HashMap::from([
        ("a", corridor(false)),
        ("b", corridor(false)),
        ("c", offset_corridor(reversed, metres_east)),
    ]);
    let measured = crate::persistence::routes::measure_match_percentages(
        &[group()],
        &HashMap::new(),
        &tracematch::MatchConfig::default(),
        |id| tracks.get(id).cloned(),
        None,
        &HashMap::new(),
        None,
    );
    let member = measured["r_1"]
        .iter()
        .find(|m| m.activity_id == "c")
        .unwrap();
    (member.match_percentage, member.direction)
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn test_measure_match_percentages_stores_a_member_under_the_partial_threshold_as_partial() {
    let (percentage, direction) = measure_with_offset_member(false, 49.0);
    assert!((55.0..70.0).contains(&percentage), "{percentage}");
    assert_eq!(direction, Direction::Partial);

    let (percentage, direction) = measure_with_offset_member(true, 49.0);
    assert!((55.0..70.0).contains(&percentage), "{percentage}");
    assert_eq!(direction, Direction::Partial);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn test_measure_match_percentages_keeps_the_endpoint_direction_above_the_partial_threshold() {
    let (percentage, direction) = measure_with_offset_member(true, 32.0);
    assert!(percentage >= 70.0, "{percentage}");
    assert_eq!(direction, Direction::Reverse);

    let (_, direction) = measure_with_offset_member(false, 32.0);
    assert_eq!(direction, Direction::Same);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn test_measure_match_percentages_descends_a_tree_per_point_on_a_well_ridden_route() {
    use crate::sections::track_index::{distance_evaluation_bound, take_distance_evaluations};

    const POINTS: usize = 2_100;
    const MEMBERS: usize = 20;
    let member = |index: usize| -> Vec<GpsPoint> {
        let east = (index as f64 * 0.5) / (111_320.0 * 47.0_f64.to_radians().cos());
        (0..POINTS)
            .map(|step| GpsPoint::new(47.0 + step as f64 * 0.0001, 7.0 + east))
            .collect()
    };
    let tracks: HashMap<String, Vec<GpsPoint>> = (0..MEMBERS)
        .map(|index| (format!("m{index}"), member(index)))
        .collect();
    let mut route = group();
    route.representative_id = "m0".to_string();
    route.activity_ids = (0..MEMBERS).map(|index| format!("m{index}")).collect();

    // One worker thread, so every distance the pairs measure is counted on it.
    let pool = rayon::ThreadPoolBuilder::new()
        .num_threads(1)
        .build()
        .unwrap();
    let (measured, evaluations) = pool.install(|| {
        take_distance_evaluations();
        let measured = crate::persistence::routes::measure_match_percentages(
            &[route],
            &HashMap::new(),
            &tracematch::MatchConfig::default(),
            |id| tracks.get(id).cloned(),
            None,
            &HashMap::new(),
            None,
        );
        (measured, take_distance_evaluations())
    });

    assert_eq!(measured["r_1"].len(), MEMBERS);
    assert!(
        measured["r_1"].iter().all(|m| m.match_percentage == 100.0),
        "every member lies within metres of the representative"
    );
    let pairs = (MEMBERS - 1) as u64;
    let bound = pairs * 2 * distance_evaluation_bound(POINTS, POINTS);
    assert!(
        evaluations <= bound,
        "{evaluations} distances measured, at most {bound} expected"
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn test_recompute_groups_gives_a_partial_member_no_highlight_and_no_rank() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    for (id, track) in [
        ("a", corridor(false)),
        ("b", corridor(false)),
        ("c", offset_corridor(false, 49.0)),
    ] {
        engine
            .add_activity(id.into(), track, "Ride".into())
            .unwrap();
    }
    let ids: Vec<String> = ["a", "b", "c"].map(str::to_string).to_vec();

    engine.recompute_groups();

    let route_id = engine
        .groups
        .iter()
        .find(|route| route.activity_ids.iter().any(|id| id == "c"))
        .expect("the offset member is grouped with the corridor")
        .group_id
        .clone();
    let percentage: f64 = engine
        .db
        .query_row(
            "SELECT match_percentage FROM activity_matches WHERE route_id = ?1 AND activity_id = 'c'",
            [&route_id],
            |row| row.get(0),
        )
        .unwrap();
    assert!((55.0..70.0).contains(&percentage), "{percentage}");
    let direction: String = engine
        .db
        .query_row(
            "SELECT direction FROM activity_matches WHERE route_id = ?1 AND activity_id = 'c'",
            [&route_id],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(direction, "partial");

    let highlights =
        crate::persistence::fitness::derivations::pooled::route_highlights(&engine.db, &ids);
    assert!(highlights.iter().all(|h| h.activity_id != "c"));
    let result = engine.get_route_performances(&route_id, Some("c"), None);
    assert_eq!(result.current_rank, None);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn test_the_remeasure_and_grouping_label_a_partial_match_at_the_same_percentage() {
    let threshold = tracematch::PARTIAL_MATCH_PERCENTAGE;
    for (percentage, expected) in [
        (threshold - 0.01, Direction::Partial),
        (threshold, Direction::Same),
        (threshold + 0.01, Direction::Same),
    ] {
        assert_eq!(
            crate::persistence::routes::direction_for_percentage(percentage, Direction::Same),
            expected,
            "{percentage}"
        );
    }
}

fn route_of_members(count: usize) -> RouteGroup {
    let members: Vec<String> = (0..count).map(|index| format!("m{index:05}")).collect();
    RouteGroup {
        representative_id: members[0].clone(),
        activity_ids: members,
        ..group()
    }
}

#[test]
fn test_load_groups_backfill_commits_once_when_every_member_row_exists() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    let route = route_of_members(2_000);
    insert_route_groups(&engine.db, [&route]).unwrap();
    let tx = engine.db.unchecked_transaction().unwrap();
    for activity_id in &route.activity_ids {
        tx.execute(
            "INSERT INTO activity_matches (route_id, activity_id, match_percentage, direction)
             VALUES ('r_1', ?, 40.0, 'same')",
            [activity_id],
        )
        .unwrap();
    }
    tx.commit().unwrap();
    engine.load_groups().unwrap();

    let commits = Arc::new(AtomicUsize::new(0));
    let counter = Arc::clone(&commits);
    engine
        .db
        .commit_hook(Some(move || {
            counter.fetch_add(1, Ordering::SeqCst);
            false
        }))
        .unwrap();
    engine.load_groups().unwrap();
    engine.db.commit_hook(None::<fn() -> bool>).unwrap();

    assert!(
        commits.load(Ordering::SeqCst) <= 1,
        "load_groups committed {} times for 2,000 members whose rows exist",
        commits.load(Ordering::SeqCst)
    );
}

#[test]
fn test_load_groups_backfill_fills_a_member_with_no_row() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    let route = route_of_members(3);
    insert_route_groups(&engine.db, [&route]).unwrap();
    for activity_id in ["m00000", "m00001"] {
        engine
            .db
            .execute(
                "INSERT INTO activity_matches (route_id, activity_id, match_percentage, direction)
                 VALUES ('r_1', ?, 40.0, 'same')",
                [activity_id],
            )
            .unwrap();
    }

    engine.load_groups().unwrap();

    let rows: i64 = engine
        .db
        .query_row(
            "SELECT COUNT(*) FROM activity_matches WHERE route_id = 'r_1'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(rows, 3);
    let filled = engine
        .activity_matches
        .get("r_1")
        .expect("reloaded matches for r_1");
    assert!(filled.iter().any(|m| m.activity_id == "m00002"));
}
