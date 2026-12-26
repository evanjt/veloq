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

fn corridor(reversed: bool) -> Vec<GpsPoint> {
    let mut points: Vec<GpsPoint> = (0..200)
        .map(|index| GpsPoint::new(47.0 + f64::from(index) * 0.0001, 7.0))
        .collect();
    if reversed {
        points.reverse();
    }
    points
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
                // The chosen reference was held reversed against the one
                // before it.
                direction: if activity_id == "c" {
                    Direction::Reverse
                } else {
                    Direction::Same
                },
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
    assert_eq!(direction("c"), Direction::Same);
}

#[test]
fn test_measure_match_percentages_makes_a_partial_representative_the_same_direction() {
    let tracks: HashMap<&str, Vec<GpsPoint>> = HashMap::from([
        ("a", corridor(false)),
        ("b", corridor(false)),
        ("c", corridor(false)),
    ]);
    let seed = HashMap::from([(
        "r_1".to_string(),
        ["a", "b", "c"]
            .map(|activity_id| ActivityMatchInfo {
                activity_id: activity_id.to_string(),
                match_percentage: 30.0,
                direction: if activity_id == "b" {
                    Direction::Partial
                } else {
                    Direction::Same
                },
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
        Some("b"),
    );

    let chosen = measured["r_1"]
        .iter()
        .find(|m| m.activity_id == "b")
        .unwrap();
    assert_eq!(chosen.match_percentage, 100.0);
    assert_eq!(chosen.direction, Direction::Same);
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
