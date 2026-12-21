//! The follower over invented routes laid out in metres east and north of a
//! fixed origin, so each expected distance is the one the layout states.

use super::follower::{FollowDirection, FollowFix, FollowStatus, FollowerCore};
use crate::GpsPoint;

const ORIGIN_LAT: f64 = 47.0;
const ORIGIN_LNG: f64 = 7.0;
const METRES_PER_DEGREE: f64 = 111_320.0;

fn at(east: f64, north: f64) -> GpsPoint {
    let lat = ORIGIN_LAT + north / METRES_PER_DEGREE;
    let lng = ORIGIN_LNG + east / (METRES_PER_DEGREE * ORIGIN_LAT.to_radians().cos());
    GpsPoint::new(lat, lng)
}

/// `corners` joined by a vertex every `step` metres.
fn track_through(corners: &[(f64, f64)], step: f64) -> Vec<GpsPoint> {
    let mut points = vec![at(corners[0].0, corners[0].1)];
    for pair in corners.windows(2) {
        let (from, to) = (pair[0], pair[1]);
        let length = (to.0 - from.0).hypot(to.1 - from.1);
        let steps = (length / step).ceil() as usize;
        for index in 1..=steps {
            let t = index as f64 / steps as f64;
            points.push(at(
                from.0 + (to.0 - from.0) * t,
                from.1 + (to.1 - from.1) * t,
            ));
        }
    }
    points
}

/// A 2 km line running north from the origin.
fn straight_route() -> FollowerCore {
    FollowerCore::build(&track_through(&[(0.0, 0.0), (0.0, 2_000.0)], 10.0)).unwrap()
}

fn step(core: &mut FollowerCore, east: f64, north: f64) -> FollowFix {
    let point = at(east, north);
    core.advance(point.latitude, point.longitude)
}

fn bearing_difference(a: f64, b: f64) -> f64 {
    let difference = (a - b).rem_euclid(360.0);
    difference.min(360.0 - difference)
}

#[test]
fn a_ride_walking_the_route_back_from_its_far_end_is_decided_reverse() {
    let mut core = straight_route();

    let entered = step(&mut core, 3.0, 1_990.0);
    assert_eq!(entered.status, FollowStatus::OnRoute);
    assert_eq!(entered.direction, FollowDirection::Undecided);
    assert!((entered.remaining_m - 10.0).abs() < 10.0);

    let mut last = entered;
    for north in (1_891..1_990).rev().step_by(10) {
        last = step(&mut core, 3.0, f64::from(north));
        assert_eq!(last.direction, FollowDirection::Undecided, "at {north}");
    }
    let decided = step(&mut core, 3.0, 1_880.0);
    assert_eq!(decided.direction, FollowDirection::Reverse);
    assert!(decided.remaining_m > last.remaining_m);
    assert!((decided.remaining_m - 1_880.0).abs() < 10.0);
    assert!(
        bearing_difference(decided.route_bearing_deg, 180.0) < 1.0,
        "bearing {}",
        decided.route_bearing_deg
    );

    let nearer_start = step(&mut core, 3.0, 1_000.0);
    assert_eq!(nearer_start.direction, FollowDirection::Reverse, "held");
    assert!((nearer_start.remaining_m - 1_000.0).abs() < 10.0);
    assert!(nearer_start.remaining_m < decided.remaining_m);
}

#[test]
fn a_ride_walking_the_route_forwards_is_decided_forward() {
    let mut core = straight_route();

    let entered = step(&mut core, 3.0, 10.0);
    assert_eq!(entered.direction, FollowDirection::Undecided);
    let fix = step(&mut core, 3.0, 120.0);

    assert_eq!(fix.direction, FollowDirection::Forward);
    assert!(bearing_difference(fix.route_bearing_deg, 0.0) < 1.0);
    assert!((fix.remaining_m - 1_880.0).abs() < 10.0);
}

fn l_route() -> FollowerCore {
    FollowerCore::build(&track_through(
        &[(0.0, 0.0), (0.0, 1_000.0), (1_000.0, 1_000.0)],
        10.0,
    ))
    .unwrap()
}

#[test]
fn no_turn_is_announced_before_the_direction_is_decided_or_while_off_route() {
    let mut core = l_route();
    let undecided = step(&mut core, 0.0, 20.0);
    assert_eq!(undecided.direction, FollowDirection::Undecided);
    assert!(undecided.next_turn.is_none());

    let _ = step(&mut core, 0.0, 200.0);
    let joined = step(&mut core, 0.0, 300.0);
    assert!(joined.next_turn.is_some());

    let mut off = joined;
    for _ in 0..12 {
        off = step(&mut core, 400.0, 300.0);
    }
    assert_eq!(off.status, FollowStatus::OffRoute);
    assert!(off.next_turn.is_none());

    let back = step(&mut core, 0.0, 320.0);
    assert_eq!(back.status, FollowStatus::OnRoute);
    assert!(back.next_turn.is_some());
}
