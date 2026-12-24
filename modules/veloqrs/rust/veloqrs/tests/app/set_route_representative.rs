use rusqlite::params;
use tempfile::TempDir;
use tracematch::GpsPoint;
use veloqrs::PersistentEngine;

fn make_track(base_lat: f64, base_lng: f64, points: usize, jitter: f64) -> Vec<GpsPoint> {
    (0..points)
        .map(|i| {
            let frac = i as f64 / points as f64;
            GpsPoint::new(
                base_lat + frac * 0.01 + jitter * (i % 3) as f64 * 0.00001,
                base_lng + frac * 0.01 + jitter * (i % 5) as f64 * 0.00001,
            )
        })
        .collect()
}

fn setup_engine(activity_count: usize) -> (PersistentEngine, TempDir) {
    let dir = TempDir::new().unwrap();
    let db_path = dir.path().join("test.db");
    let mut engine = PersistentEngine::new(db_path.to_str().unwrap()).unwrap();

    for i in 0..activity_count {
        let id = format!("activity_{}", i);
        let track = make_track(47.0, 7.0, 200, i as f64 * 0.5);
        engine.add_activity(id, track, "Ride".to_string()).unwrap();
    }

    (engine, dir)
}

#[test]
fn set_representative_updates_memory_and_db() {
    let (mut engine, dir) = setup_engine(5);

    let groups = engine.get_groups();
    assert!(
        !groups.is_empty(),
        "Should produce at least one route group"
    );

    let group_id = groups[0].group_id.clone();
    let original_rep = groups[0].representative_id.clone();
    let new_rep = groups[0]
        .activity_ids
        .iter()
        .find(|id| **id != original_rep)
        .expect("Group should have non-representative members")
        .clone();

    engine
        .set_route_representative(&group_id, &new_rep)
        .expect("set_route_representative should succeed");

    // Verify in-memory update
    let groups = engine.get_groups();
    let group = groups
        .iter()
        .find(|g| g.group_id == group_id)
        .expect("Group should still exist");
    assert_eq!(
        group.representative_id, new_rep,
        "In-memory representative should be updated"
    );

    // Verify DB update
    let db_path = dir.path().join("test.db");
    let conn = rusqlite::Connection::open(&db_path).unwrap();
    let db_rep: String = conn
        .query_row(
            "SELECT representative_id FROM route_groups WHERE id = ?",
            params![group_id],
            |row| row.get(0),
        )
        .expect("DB row should exist");
    assert_eq!(db_rep, new_rep, "DB representative should be updated");
}

#[test]
fn reset_representative_restores_automatic_choice() {
    let (mut engine, dir) = setup_engine(5);
    let group = engine.get_groups().iter().next().unwrap().clone();
    let automatic = group.representative_id.clone();
    let chosen = group
        .activity_ids
        .iter()
        .find(|id| **id != automatic)
        .unwrap();

    engine
        .set_route_representative(&group.group_id, chosen)
        .unwrap();
    engine.reset_route_representative(&group.group_id).unwrap();
    engine.reset_route_representative(&group.group_id).unwrap();

    let restored = engine
        .get_groups()
        .iter()
        .find(|candidate| candidate.group_id == group.group_id)
        .unwrap();
    assert_eq!(restored.representative_id, automatic);

    let conn = rusqlite::Connection::open(dir.path().join("test.db")).unwrap();
    let (stored, chosen): (String, i64) = conn
        .query_row(
            "SELECT representative_id, representative_chosen FROM route_groups WHERE id = ?",
            params![group.group_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .unwrap();
    assert_eq!(stored, automatic);
    assert_eq!(chosen, 0);
}

#[test]
fn set_representative_rejects_nonmember_activity() {
    let (mut engine, _dir) = setup_engine(5);

    let groups = engine.get_groups();
    assert!(!groups.is_empty());
    let group_id = groups[0].group_id.clone();

    let result = engine.set_route_representative(&group_id, "nonexistent_activity");
    assert!(result.is_err(), "Should reject non-member activity");
    assert!(
        result.unwrap_err().contains("is not a member of route"),
        "Error message should mention non-membership"
    );
}

#[test]
fn set_representative_rejects_nonexistent_group() {
    let (mut engine, _dir) = setup_engine(5);

    // Force groups to load
    let _ = engine.get_groups();

    let result = engine.set_route_representative("fake_group_id", "activity_0");
    assert!(result.is_err(), "Should reject non-existent group");
    assert!(
        result.unwrap_err().contains("not found"),
        "Error message should mention group not found"
    );
}

/// Two clusters far enough apart to be separate groups.
fn setup_two_groups() -> (PersistentEngine, TempDir) {
    let dir = TempDir::new().unwrap();
    let db_path = dir.path().join("test.db");
    let mut engine = PersistentEngine::new(db_path.to_str().unwrap()).unwrap();

    for i in 0..4 {
        let track = make_track(47.0, 7.0, 200, i as f64 * 0.5);
        engine
            .add_activity(format!("near_{}", i), track, "Ride".to_string())
            .unwrap();
    }
    for i in 0..4 {
        let track = make_track(52.0, 13.0, 200, i as f64 * 0.5);
        engine
            .add_activity(format!("far_{}", i), track, "Ride".to_string())
            .unwrap();
    }

    (engine, dir)
}

/// Choosing a representative for one route used to recompute and rewrite every
/// group in the library. Only the group whose representative moved can have
/// changed, so only that group is touched: a row in another group keeps whatever
/// is in it, which is how this test can tell the two apart.
#[test]
fn set_representative_leaves_other_groups_rows_alone() {
    let (mut engine, dir) = setup_two_groups();

    let groups = engine.get_groups();
    assert!(
        groups.len() >= 2,
        "two distant clusters should make two groups, got {}",
        groups.len()
    );

    let target = groups[0].clone();
    let other = groups[1].clone();
    let new_rep = target
        .activity_ids
        .iter()
        .find(|id| **id != target.representative_id)
        .expect("target group needs a non-representative member")
        .clone();

    let db_path = dir.path().join("test.db");
    let conn = rusqlite::Connection::open(&db_path).unwrap();

    // A value nothing would compute, in the group that is not being touched.
    let sentinel = 12.5_f64;
    let tampered = conn
        .execute(
            "UPDATE activity_matches SET match_percentage = ? WHERE route_id = ?",
            params![sentinel, other.group_id],
        )
        .expect("tamper should apply");
    assert!(tampered > 0, "the other group needs rows to leave alone");

    engine
        .set_route_representative(&target.group_id, &new_rep)
        .expect("set_route_representative should succeed");

    let untouched: Vec<f64> = conn
        .prepare("SELECT match_percentage FROM activity_matches WHERE route_id = ?")
        .unwrap()
        .query_map(params![other.group_id], |row| row.get(0))
        .unwrap()
        .map(|r| r.unwrap())
        .collect();
    assert!(
        untouched.iter().all(|p| (p - sentinel).abs() < 1e-9),
        "the other group's rows were rewritten: {:?}",
        untouched
    );
}

/// The narrowed write is still a write: the group that did move is persisted.
#[test]
fn set_representative_persists_the_group_it_moved() {
    let (mut engine, dir) = setup_two_groups();

    let groups = engine.get_groups();
    let target = groups[0].clone();
    let new_rep = target
        .activity_ids
        .iter()
        .find(|id| **id != target.representative_id)
        .expect("target group needs a non-representative member")
        .clone();

    let db_path = dir.path().join("test.db");
    let conn = rusqlite::Connection::open(&db_path).unwrap();
    conn.execute(
        "UPDATE activity_matches SET match_percentage = ? WHERE route_id = ?",
        params![0.5_f64, target.group_id],
    )
    .unwrap();

    engine
        .set_route_representative(&target.group_id, &new_rep)
        .expect("set_route_representative should succeed");

    let rewritten: Vec<f64> = conn
        .prepare("SELECT match_percentage FROM activity_matches WHERE route_id = ? AND match_percentage > 0")
        .unwrap()
        .query_map(params![target.group_id], |row| row.get(0))
        .unwrap()
        .map(|r| r.unwrap())
        .collect();
    assert!(
        rewritten.iter().any(|p| (p - 0.5).abs() > 1e-9),
        "the moved group's percentages should have been recomputed, got {:?}",
        rewritten
    );
}

/// Scenario: the representative change reaches a database that refuses the
/// write, the shape a busy connection or a constraint takes.
///
/// Expected behaviour: the caller is told it failed and the in-memory group
/// still names the old representative. It used to move in memory first, so a
/// refused write left the session drawing one line and the file holding
/// another, including the match percentages recomputed off the memory value.
#[test]
fn a_refused_write_leaves_the_representative_where_it_was() {
    let (mut engine, dir) = setup_engine(5);

    let groups = engine.get_groups().to_vec();
    let group_id = groups[0].group_id.clone();
    let original_rep = groups[0].representative_id.clone();
    let new_rep = groups[0]
        .activity_ids
        .iter()
        .find(|id| **id != original_rep)
        .expect("the group has a non-representative member")
        .clone();

    // A second connection to the same file, so the engine's own write is the
    // one refused. Nothing else in the engine writes this column.
    let guard = rusqlite::Connection::open(dir.path().join("test.db")).expect("open beside");
    guard
        .execute_batch(
            "CREATE TRIGGER refuse_representative
             BEFORE UPDATE OF representative_id ON route_groups
             BEGIN SELECT RAISE(ABORT, 'refused'); END;",
        )
        .expect("install the refusal");

    let err = engine
        .set_route_representative(&group_id, &new_rep)
        .expect_err("a refused write must be reported");
    assert!(err.contains("DB update failed"), "names the write: {err}");

    let after = engine.get_groups().to_vec();
    let group = after
        .iter()
        .find(|g| g.group_id == group_id)
        .expect("the group still exists");
    assert_eq!(
        group.representative_id, original_rep,
        "memory must not have moved ahead of the row"
    );

    let stored: String = guard
        .query_row(
            "SELECT representative_id FROM route_groups WHERE id = ?",
            params![group_id],
            |r| r.get(0),
        )
        .expect("read the row back");
    assert_eq!(
        stored, original_rep,
        "the row is unchanged, which is the point"
    );
}

#[test]
fn test_failed_match_write_keeps_representative_and_matches() {
    let (mut engine, dir) = setup_engine(5);
    let group = engine.get_groups()[0].clone();
    let chosen = group
        .activity_ids
        .iter()
        .find(|id| **id != group.representative_id)
        .unwrap()
        .clone();
    let conn = rusqlite::Connection::open(dir.path().join("test.db")).unwrap();
    let before: Vec<(String, f64)> = conn
        .prepare("SELECT activity_id, match_percentage FROM activity_matches WHERE route_id = ? ORDER BY activity_id")
        .unwrap()
        .query_map([&group.group_id], |row| Ok((row.get(0)?, row.get(1)?)))
        .unwrap()
        .map(Result::unwrap)
        .collect();
    assert!(!before.is_empty());
    conn.execute_batch(
        "CREATE TRIGGER fail_match_write BEFORE UPDATE OF match_percentage ON activity_matches
         BEGIN SELECT RAISE(ABORT, 'match write refused'); END;",
    )
    .unwrap();

    assert!(
        engine
            .set_route_representative(&group.group_id, &chosen)
            .is_err()
    );
    let after_group = engine
        .get_groups()
        .iter()
        .find(|item| item.group_id == group.group_id)
        .unwrap();
    assert_eq!(after_group.representative_id, group.representative_id);
    let stored_rep: String = conn
        .query_row(
            "SELECT representative_id FROM route_groups WHERE id = ?",
            [&group.group_id],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(stored_rep, group.representative_id);
    let after: Vec<(String, f64)> = conn
        .prepare("SELECT activity_id, match_percentage FROM activity_matches WHERE route_id = ? ORDER BY activity_id")
        .unwrap()
        .query_map([&group.group_id], |row| Ok((row.get(0)?, row.get(1)?)))
        .unwrap()
        .map(Result::unwrap)
        .collect();
    assert_eq!(after, before);
}

#[test]
fn test_representative_recreates_missing_match_rows() {
    let (mut engine, dir) = setup_engine(5);
    let group = engine.get_groups()[0].clone();
    let chosen = group
        .activity_ids
        .iter()
        .find(|id| **id != group.representative_id)
        .unwrap()
        .clone();
    let conn = rusqlite::Connection::open(dir.path().join("test.db")).unwrap();
    conn.execute(
        "DELETE FROM activity_matches WHERE route_id = ?",
        [&group.group_id],
    )
    .unwrap();

    engine
        .set_route_representative(&group.group_id, &chosen)
        .unwrap();

    let rows: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM activity_matches WHERE route_id = ?",
            [&group.group_id],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(rows as usize, group.activity_ids.len());
}

#[test]
fn route_detail_reports_whether_the_representative_was_chosen() {
    let (mut engine, _dir) = setup_engine(5);
    let group = engine.get_groups()[0].clone();
    let chosen = group
        .activity_ids
        .iter()
        .find(|id| **id != group.representative_id)
        .unwrap()
        .clone();

    let automatic = engine.route_detail_data(&group.group_id).group.unwrap();
    assert!(!automatic.representative_chosen);

    engine
        .set_route_representative(&group.group_id, &chosen)
        .unwrap();
    let picked = engine.route_detail_data(&group.group_id).group.unwrap();
    assert!(picked.representative_chosen);
    assert_eq!(picked.representative_id, chosen);

    engine.reset_route_representative(&group.group_id).unwrap();
    let restored = engine.route_detail_data(&group.group_id).group.unwrap();
    assert!(!restored.representative_chosen);
}
