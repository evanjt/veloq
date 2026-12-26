//! Scenario: both regroup writers group a signature pool over the catalogue
//! they hold, through `group_pool`.
//!
//! Expected behaviour: the grouping is incremental only when there are groups
//! to seed from, new signatures to place, and an unchanged match rule, and its
//! result keeps every signature in exactly one group either way.

use std::collections::HashSet;

use tracematch::{GpsPoint, MatchConfig, RouteGroup, RouteSignature};

use super::*;
use crate::persistence::regroup::{Reach, ReachComponent, reach_components};

fn signature(id: &str, lat: f64) -> RouteSignature {
    let points: Vec<GpsPoint> = (0..8)
        .map(|i| GpsPoint::new(lat + f64::from(i) * 0.001, 7.3))
        .collect();
    let bounds = Bounds::from_points(&points).unwrap();
    RouteSignature {
        activity_id: id.to_string(),
        start_point: points[0],
        end_point: points[7],
        total_distance: 780.0,
        center: bounds.center(),
        bounds,
        points,
    }
}

fn members(result: &tracematch::GroupingResult) -> HashSet<String> {
    result
        .groups
        .iter()
        .flat_map(|g| g.activity_ids.iter().cloned())
        .collect()
}

fn held(sigs: &[RouteSignature]) -> Vec<RouteGroup> {
    group_pool(
        sigs,
        &[],
        &HashSet::new(),
        &HashSet::new(),
        false,
        &MatchConfig::default(),
    )
    .0
    .groups
}

#[test]
fn an_empty_catalogue_groups_in_full() {
    let sigs = vec![signature("a", 46.2), signature("b", 46.2)];
    let (result, mode) = group_pool(
        &sigs,
        &[],
        &HashSet::new(),
        &HashSet::new(),
        false,
        &MatchConfig::default(),
    );
    assert_eq!(mode, GroupingMode::Full);
    assert_eq!(members(&result).len(), 2);
}

#[test]
fn a_few_new_signatures_group_incrementally_into_the_held_route() {
    let mut sigs: Vec<RouteSignature> =
        (0..12).map(|i| signature(&format!("a{i}"), 46.2)).collect();
    let groups = held(&sigs);
    sigs.push(signature("new", 46.2));
    let (result, mode) = group_pool(
        &sigs,
        &groups,
        &HashSet::new(),
        &HashSet::new(),
        false,
        &MatchConfig::default(),
    );
    assert_eq!(mode, GroupingMode::Incremental);
    assert_eq!(members(&result).len(), 13);
    assert_eq!(result.groups.len(), 1);
}

#[test]
fn a_changed_rule_groups_in_full() {
    let mut sigs: Vec<RouteSignature> =
        (0..12).map(|i| signature(&format!("a{i}"), 46.2)).collect();
    let groups = held(&sigs);
    sigs.push(signature("new", 46.2));
    let (_, mode) = group_pool(
        &sigs,
        &groups,
        &HashSet::new(),
        &HashSet::new(),
        true,
        &MatchConfig::default(),
    );
    assert_eq!(mode, GroupingMode::Full);
}

#[test]
fn nothing_new_groups_in_full() {
    let sigs: Vec<RouteSignature> = (0..4).map(|i| signature(&format!("a{i}"), 46.2)).collect();
    let groups = held(&sigs);
    let (_, mode) = group_pool(
        &sigs,
        &groups,
        &HashSet::new(),
        &HashSet::new(),
        false,
        &MatchConfig::default(),
    );
    assert_eq!(mode, GroupingMode::Full);
}

#[test]
fn a_mostly_new_pool_groups_in_full() {
    let first = vec![signature("a0", 46.2), signature("a1", 46.2)];
    let groups = held(&first);
    let mut sigs = first;
    sigs.extend((0..20).map(|i| signature(&format!("n{i}"), 46.2)));
    let (_, mode) = group_pool(
        &sigs,
        &groups,
        &HashSet::new(),
        &HashSet::new(),
        false,
        &MatchConfig::default(),
    );
    assert_eq!(mode, GroupingMode::Full);
}

#[test]
fn a_removed_activity_leaves_no_group_holding_it() {
    let mut sigs: Vec<RouteSignature> =
        (0..12).map(|i| signature(&format!("a{i}"), 46.2)).collect();
    let groups = held(&sigs);
    sigs.retain(|s| s.activity_id != "a3");
    sigs.push(signature("new", 46.2));
    let (result, _) = group_pool(
        &sigs,
        &groups,
        &HashSet::new(),
        &HashSet::new(),
        false,
        &MatchConfig::default(),
    );
    assert!(!members(&result).contains("a3"));
}

/// Scenario: a held member's track is replaced with another line while a new
/// activity arrives elsewhere.
///
/// Expected behaviour: the member leaves its old route, as it does when no
/// other activity is new.
#[test]
fn a_member_whose_track_moved_leaves_its_route_when_another_activity_is_new() {
    let mut sigs: Vec<RouteSignature> =
        (0..12).map(|i| signature(&format!("a{i}"), 46.2)).collect();
    let groups = held(&sigs);
    sigs.retain(|s| s.activity_id != "a3");
    sigs.push(signature("a3", 47.0));
    sigs.push(signature("new", 48.0));
    let moved: HashSet<String> = ["a3".to_string()].into();
    let (result, mode) = group_pool(
        &sigs,
        &groups,
        &HashSet::new(),
        &moved,
        false,
        &MatchConfig::default(),
    );
    assert_eq!(mode, GroupingMode::Incremental);
    let old = result
        .groups
        .iter()
        .find(|group| group.activity_ids.iter().any(|id| id == "a0"))
        .unwrap();
    assert!(!old.activity_ids.iter().any(|id| id == "a3"));
    assert_eq!(old.activity_ids.len(), 11);
    assert!(old.activity_ids.contains(&old.representative_id));
}

/// Scenario: as above, and the replaced track is another held route's line.
///
/// Expected behaviour: the member joins that route.
#[test]
fn a_member_whose_track_moved_joins_the_route_it_now_matches() {
    let mut sigs: Vec<RouteSignature> =
        (0..12).map(|i| signature(&format!("a{i}"), 46.2)).collect();
    sigs.extend((0..3).map(|i| signature(&format!("b{i}"), 47.0)));
    let groups = held(&sigs);
    sigs.retain(|s| s.activity_id != "a3");
    sigs.push(signature("a3", 47.0));
    sigs.extend((0..2).map(|i| signature(&format!("n{i}"), 48.0 + f64::from(i))));
    let moved: HashSet<String> = ["a3".to_string()].into();
    let (result, _) = group_pool(
        &sigs,
        &groups,
        &HashSet::new(),
        &moved,
        false,
        &MatchConfig::default(),
    );
    let joined = result
        .groups
        .iter()
        .find(|group| group.activity_ids.iter().any(|id| id == "b0"))
        .unwrap();
    assert!(joined.activity_ids.iter().any(|id| id == "a3"));
    let old = result
        .groups
        .iter()
        .find(|group| group.activity_ids.iter().any(|id| id == "a0"))
        .unwrap();
    assert!(!old.activity_ids.iter().any(|id| id == "a3"));
}

fn ride(latitude: f64, east: f64) -> Vec<GpsPoint> {
    (0..200)
        .map(|i| GpsPoint::new(latitude + f64::from(i) * 0.0001, 7.0 + east))
        .collect()
}

fn partition(groups: &[RouteGroup]) -> std::collections::BTreeSet<Vec<String>> {
    groups
        .iter()
        .map(|group| {
            let mut members = group.activity_ids.clone();
            members.sort();
            members
        })
        .collect()
}

/// Scenario: rides are stored into a library already grouped, one on a held
/// route, one on new ground and one beside a ride that was alone, and the
/// regroup reads only the signatures they can reach.
///
/// Expected behaviour: the routes are the ones grouping the whole pool afresh
/// makes, and a route the new rides do not reach keeps its representative.
#[test]
fn rides_grouped_from_the_signatures_they_reach_form_the_routes_the_whole_pool_does() {
    let _serial = crate::test_globals::serial_global_state();
    let mut engine = crate::persistence::PersistentEngine::in_memory().unwrap();
    for (id, latitude, east) in [
        ("a0", 46.0, 0.0),
        ("a1", 46.0, 0.00002),
        ("a2", 46.0, 0.00004),
        ("b0", 46.5, 0.0),
        ("b1", 46.5, 0.00002),
        ("c0", 47.0, 0.0),
        ("d0", 47.5, 0.0),
        ("d1", 47.5, 0.00002),
        ("e0", 48.0, 0.0),
        ("e1", 48.0, 0.00002),
    ] {
        engine
            .add_activity(id.into(), ride(latitude, east), "Ride".into())
            .unwrap();
    }
    engine.get_groups();
    let far = engine
        .groups
        .iter()
        .find(|group| group.activity_ids.iter().any(|id| id == "e0"))
        .unwrap()
        .clone();

    for (id, latitude) in [("a3", 46.0), ("c1", 47.0), ("n0", 49.0)] {
        engine
            .add_activity(id.into(), ride(latitude, 0.00001), "Ride".into())
            .unwrap();
    }
    let live: HashSet<&str> = engine
        .activity_metadata
        .keys()
        .map(String::as_str)
        .collect();
    let pool = near_pool(
        &engine.db,
        &engine.groups,
        &live,
        |signature| {
            engine.activities_near_polyline(&signature.points, reach_metres(&engine.match_config))
        },
        &HashSet::new(),
    )
    .expect("three new rides among thirteen are grouped near");
    let near = group_near(&engine.db, pool, &HashSet::new(), &engine.match_config).unwrap();
    let (pool, corrupt) = load_all_signatures(&engine.db).unwrap();
    assert!(corrupt.is_empty());
    let (whole, _) = group_pool(
        &pool,
        &[],
        &HashSet::new(),
        &HashSet::new(),
        false,
        &engine.match_config,
    );
    assert_eq!(partition(&near.groups), partition(&whole.groups));

    engine.get_groups();
    assert_eq!(partition(&engine.groups), partition(&whole.groups));
    let kept = engine
        .groups
        .iter()
        .find(|group| group.group_id == far.group_id)
        .expect("the route the rides do not reach keeps its id");
    assert_eq!(kept.representative_id, far.representative_id);
    assert_eq!(kept.activity_ids, far.activity_ids);
}

#[test]
fn reach_components_keep_unlinked_routes_apart_and_join_a_bridging_ride() {
    // Rides 0 and 1 each reach their own route; ride 2 reaches ride 1's route
    // and ride 3, which reaches route 2. Route 3 is reached by no ride.
    let reaches = vec![
        vec![Reach::Group(0)],
        vec![Reach::Group(1)],
        vec![Reach::Group(1), Reach::New(3)],
        vec![Reach::Group(2)],
    ];
    let components = reach_components(4, 4, &reaches);
    assert_eq!(
        components,
        vec![
            ReachComponent {
                new: vec![0],
                groups: vec![0]
            },
            ReachComponent {
                new: vec![1, 2, 3],
                groups: vec![1, 2]
            },
            ReachComponent {
                new: vec![],
                groups: vec![3]
            },
        ]
    );
}

#[test]
fn reach_components_hold_one_route_whatever_its_member_count_and_no_ride_reaches_nothing() {
    let components = reach_components(2, 1, &[vec![], vec![]]);
    assert_eq!(components.len(), 3);
    assert!(components.iter().all(|c| c.new.len() + c.groups.len() == 1));
}

/// Scenario: a route's reference ride is deleted, then a ride is stored far
/// from every route.
///
/// Expected behaviour: the route the delete touched is grouped again from its
/// own members, so it has a reference that is one of them, and only its
/// members' signatures are read.
#[test]
fn a_touched_route_with_nothing_new_reaching_it_picks_a_reference_from_its_members() {
    let _serial = crate::test_globals::serial_global_state();
    let mut engine = crate::persistence::PersistentEngine::in_memory().unwrap();
    for (id, latitude, east) in [
        ("a0", 46.0, 0.0),
        ("a1", 46.0, 0.00002),
        ("a2", 46.0, 0.00004),
        ("b0", 46.5, 0.0),
        ("b1", 46.5, 0.00002),
        ("c0", 47.0, 0.0),
        ("c1", 47.0, 0.00002),
        ("d0", 47.5, 0.0),
        ("d1", 47.5, 0.00002),
        ("e0", 48.0, 0.0),
        ("e1", 48.0, 0.00002),
    ] {
        engine
            .add_activity(id.into(), ride(latitude, east), "Ride".into())
            .unwrap();
    }
    engine.get_groups();
    let reference = engine
        .groups
        .iter()
        .find(|group| group.activity_ids.iter().any(|id| id == "a0"))
        .unwrap()
        .representative_id
        .clone();
    engine.remove_activity(&reference).unwrap();
    engine
        .add_activity("n0".into(), ride(49.0, 0.0), "Ride".into())
        .unwrap();

    let live: HashSet<&str> = engine
        .activity_metadata
        .keys()
        .map(String::as_str)
        .collect();
    let pool = near_pool(
        &engine.db,
        &engine.groups,
        &live,
        |signature| {
            engine.activities_near_polyline(&signature.points, reach_metres(&engine.match_config))
        },
        &HashSet::new(),
    )
    .expect("one new ride among ten is grouped near");
    let near = group_near(&engine.db, pool, &HashSet::new(), &engine.match_config).unwrap();
    let touched = near
        .groups
        .iter()
        .find(|group| group.activity_ids.iter().any(|id| id == "a1"))
        .unwrap();
    assert!(!touched.representative_id.is_empty());
    assert!(touched.activity_ids.contains(&touched.representative_id));
    assert_ne!(touched.representative_id, reference);

    engine.get_groups();
    let saved = engine
        .groups
        .iter()
        .find(|group| group.activity_ids.iter().any(|id| id == "a1"))
        .unwrap();
    assert!(saved.activity_ids.contains(&saved.representative_id));
    assert_ne!(saved.representative_id, reference);
}

/// Scenario: one ride is deleted and nothing is stored.
///
/// Expected behaviour: the regroup is bounded, held to the touched route's
/// members, instead of reading the whole pool.
#[test]
fn a_delete_alone_regroups_only_the_touched_route() {
    let _serial = crate::test_globals::serial_global_state();
    let mut engine = crate::persistence::PersistentEngine::in_memory().unwrap();
    for (id, latitude, east) in [
        ("a0", 46.0, 0.0),
        ("a1", 46.0, 0.00002),
        ("a2", 46.0, 0.00004),
        ("b0", 46.5, 0.0),
        ("b1", 46.5, 0.00002),
    ] {
        engine
            .add_activity(id.into(), ride(latitude, east), "Ride".into())
            .unwrap();
    }
    engine.get_groups();
    engine.remove_activity("a2").unwrap();
    let live: HashSet<&str> = engine
        .activity_metadata
        .keys()
        .map(String::as_str)
        .collect();
    let pool = near_pool(
        &engine.db,
        &engine.groups,
        &live,
        |_| Vec::new(),
        &HashSet::new(),
    );
    assert!(pool.is_some(), "a delete alone is grouped near");
    let near = group_near(
        &engine.db,
        pool.unwrap(),
        &HashSet::new(),
        &engine.match_config,
    )
    .unwrap();
    let a = near
        .groups
        .iter()
        .find(|group| group.activity_ids.iter().any(|id| id == "a0"))
        .unwrap();
    let mut members = a.activity_ids.clone();
    members.sort();
    assert_eq!(members, vec!["a0", "a1"]);
}

/// Scenario: a held member's track was replaced and one new ride is stored
/// elsewhere.
///
/// Expected behaviour: the near grouping takes the member out of its route
/// and pairs it as a new ride, so its new signature is judged.
#[test]
fn a_member_whose_track_moved_is_paired_as_a_new_ride_by_the_near_grouping() {
    let _serial = crate::test_globals::serial_global_state();
    let mut engine = crate::persistence::PersistentEngine::in_memory().unwrap();
    for (id, latitude, east) in [
        ("a0", 46.0, 0.0),
        ("a1", 46.0, 0.00002),
        ("a2", 46.0, 0.00004),
        ("b0", 46.5, 0.0),
        ("b1", 46.5, 0.00002),
        ("c0", 47.0, 0.0),
        ("c1", 47.0, 0.00002),
        ("d0", 47.5, 0.0),
        ("d1", 47.5, 0.00002),
        ("e0", 48.0, 0.0),
        ("e1", 48.0, 0.00002),
    ] {
        engine
            .add_activity(id.into(), ride(latitude, east), "Ride".into())
            .unwrap();
    }
    engine.get_groups();
    engine
        .add_activity("n0".into(), ride(49.0, 0.0), "Ride".into())
        .unwrap();
    let live: HashSet<&str> = engine
        .activity_metadata
        .keys()
        .map(String::as_str)
        .collect();
    let moved: HashSet<String> = ["a2".to_string()].into();
    let pool = near_pool(&engine.db, &engine.groups, &live, |_| Vec::new(), &moved)
        .expect("one new ride among twelve is grouped near");
    let mut paired: Vec<&str> = pool.new.iter().map(|s| s.activity_id.as_str()).collect();
    paired.sort_unstable();
    assert_eq!(paired, vec!["a2", "n0"]);
    let held: Vec<&str> = pool
        .reached
        .iter()
        .flat_map(|group| group.activity_ids.iter().map(String::as_str))
        .collect();
    assert!(!held.contains(&"a2"));
}
