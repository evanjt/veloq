//! Which routes a regroup measures again. A route whose members, representative
//! and member tracks are what its stored percentages were measured over keeps
//! those percentages, and only the rest load tracks and run the comparison.

use super::*;

/// Scenario: a background regroup snapshots the moves at one epoch, and a
/// track is replaced again while it runs.
///
/// Expected behaviour: its commit settles only the moves its snapshot saw, and a
/// regroup that committed nothing settles none.
#[test]
fn a_committed_regroup_settles_only_the_moves_its_snapshot_saw() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    engine.moved_tracks = HashMap::from([("seen".to_string(), 3), ("later".to_string(), 5)]);

    engine.adopt_run_groups(true, 4);
    assert_eq!(
        engine.moved_tracks.len(),
        2,
        "an uncommitted regroup settles nothing"
    );

    engine.adopt_run_groups(false, 4);
    assert_eq!(
        engine.moved_tracks.keys().collect::<Vec<_>>(),
        ["later"],
        "a move made after the snapshot is still owed"
    );
}

fn corridor(offset: f64, reversed: bool) -> Vec<GpsPoint> {
    let mut points: Vec<GpsPoint> = (0..120)
        .map(|index| GpsPoint::new(47.0 + f64::from(index) * 0.0001, 7.0 + offset))
        .collect();
    if reversed {
        points.reverse();
    }
    points
}

/// Member `index` of the invented routes: spread sideways so percentages differ,
/// and every seventh one ridden the other way.
fn member_track(index: usize) -> Vec<GpsPoint> {
    corridor((index % 5) as f64 * 0.00004, index % 7 == 3)
}

fn route(members: usize, representative: &str) -> RouteGroup {
    RouteGroup {
        group_id: "r_1".to_string(),
        representative_id: representative.to_string(),
        activity_ids: (0..members).map(|index| format!("m{index}")).collect(),
        sport_type: "Ride".to_string(),
        bounds: None,
        custom_name: None,
        best_time: None,
        avg_time: None,
        best_pace: None,
        best_activity_id: None,
    }
}

/// A loader over `member_track` that records every id it is asked for.
fn counted_loader(
    loads: &std::sync::Mutex<Vec<String>>,
) -> impl Fn(&str) -> Option<Vec<GpsPoint>> + '_ {
    move |id| {
        loads.lock().unwrap().push(id.to_string());
        Some(member_track(id.trim_start_matches('m').parse().ok()?))
    }
}

fn measure(
    groups: &[RouteGroup],
    seed: &HashMap<String, Vec<ActivityMatchInfo>>,
    only: &HashMap<String, HashSet<String>>,
    loads: &std::sync::Mutex<Vec<String>>,
) -> HashMap<String, Vec<ActivityMatchInfo>> {
    measure_match_percentages(
        groups,
        seed,
        &tracematch::MatchConfig::default(),
        counted_loader(loads),
        None,
        only,
        None,
    )
}

fn sorted(mut rows: Vec<ActivityMatchInfo>) -> Vec<(String, u64, Direction)> {
    rows.sort_by(|a, b| a.activity_id.cmp(&b.activity_id));
    rows.into_iter()
        .map(|row| {
            (
                row.activity_id,
                row.match_percentage.to_bits(),
                row.direction,
            )
        })
        .collect()
}

/// Scenario: a route of 60 members gains one and keeps its representative.
///
/// Expected behaviour: only the representative and the new member's track are
/// loaded, and the other 59 rows keep what they held.
#[test]
fn a_route_gaining_one_member_loads_the_representative_and_that_member_only() {
    let previous = vec![route(59, "m0")];
    let groups = vec![route(60, "m0")];
    let full = measure(
        &groups,
        &HashMap::new(),
        &HashMap::new(),
        &Default::default(),
    );
    let held = HashMap::from([("r_1".to_string(), full["r_1"][..59].to_vec())]);

    let owed = groups_owing_measurement(&previous, &groups, &held, &HashSet::new());
    assert_eq!(owed, HashSet::from(["r_1".to_string()]));
    let only = owed_members(&previous, &groups, &owed, &held, &HashSet::new());

    let loads = std::sync::Mutex::new(Vec::new());
    let measured = measure(&groups, &held, &only, &loads);
    let mut loaded = loads.into_inner().unwrap();
    loaded.sort();
    assert_eq!(loaded, ["m0", "m59"]);
    assert_eq!(sorted(measured["r_1"].clone()), sorted(full["r_1"].clone()));
}

/// Scenario: the same route at 20 members and at 60.
///
/// Expected behaviour: a full pass holds the representative and one chunk of
/// members at once, so the peak is the same for both.
#[test]
fn a_full_pass_holds_one_chunk_of_tracks_whatever_the_routes_size() {
    let peak = |members: usize| {
        let ids = route(members, "m0").activity_ids;
        let loads = std::sync::Mutex::new(Vec::new());
        let (results, stats) = measure_group(
            "m0",
            &ids,
            None,
            &counted_loader(&loads),
            &tracematch::MatchConfig::default(),
        );
        assert_eq!(results.len(), members - 1, "every member is measured");
        stats.peak_tracks_held
    };
    assert_eq!(peak(20), 1 + MEASURE_CHUNK);
    assert_eq!(peak(60), peak(20));
}

/// Scenario: a new representative, a member whose track moved, and a member
/// with no stored percentage, each on a route that otherwise holds its rows.
///
/// Expected behaviour: each measures what it owes, and the percentages and
/// directions equal a full pass.
#[test]
fn owed_measurements_equal_a_full_pass() {
    let previous = vec![route(30, "m0")];
    let full_of = |groups: &[RouteGroup]| {
        measure(
            groups,
            &HashMap::new(),
            &HashMap::new(),
            &Default::default(),
        )["r_1"]
            .clone()
    };
    let stale = |groups: &[RouteGroup]| {
        // Rows measured against m0 that no longer describe the new state.
        let mut rows = full_of(&previous);
        rows.retain(|row| groups[0].activity_ids.contains(&row.activity_id));
        HashMap::from([("r_1".to_string(), rows)])
    };

    // A new representative owes every member.
    let groups = vec![route(30, "m5")];
    let held = stale(&groups);
    let owed = groups_owing_measurement(&previous, &groups, &held, &HashSet::new());
    let only = owed_members(&previous, &groups, &owed, &held, &HashSet::new());
    let loads = std::sync::Mutex::new(Vec::new());
    let measured = measure(&groups, &held, &only, &loads);
    assert_eq!(
        loads.lock().unwrap().len(),
        30,
        "the representative and 29 members"
    );
    assert_eq!(sorted(measured["r_1"].clone()), sorted(full_of(&groups)));

    // A moved track and a member with no row measure alone.
    let groups = vec![route(30, "m0")];
    let mut held = stale(&groups);
    held.get_mut("r_1")
        .unwrap()
        .retain(|row| row.activity_id != "m11");
    let moved = HashSet::from(["m4".to_string()]);
    let owed = groups_owing_measurement(&previous, &groups, &held, &moved);
    let only = owed_members(&previous, &groups, &owed, &held, &moved);
    assert_eq!(
        only["r_1"],
        HashSet::from(["m4".to_string(), "m11".to_string()])
    );
    let loads = std::sync::Mutex::new(Vec::new());
    let measured = measure(&groups, &held, &only, &loads);
    assert_eq!(loads.lock().unwrap().len(), 3);
    assert_eq!(sorted(measured["r_1"].clone()), sorted(full_of(&groups)));
}
