//! The matching, grouping, identity and support figures the route and section
//! rules state, each checked on both sides of its boundary.

use std::collections::HashMap;

use tracematch::matching::amd_to_percentage;
use tracematch::sections::{
    CandidateSection, DetectInput, HysteresisParams, HysteresisState, Tunables, detect_batch,
    required_visits_for_length, shares_ground,
};
use tracematch::{GpsPoint, MatchConfig, RouteSignature, SectionConfig, group_signatures};

const METRES_PER_DEGREE: f64 = 111_194.93;
const LAT: f64 = 46.5;

/// The point `east` and `north` metres from a fixed origin.
fn at(east: f64, north: f64) -> GpsPoint {
    GpsPoint::new(
        LAT + north / METRES_PER_DEGREE,
        7.0 + east / (METRES_PER_DEGREE * LAT.to_radians().cos()),
    )
}

/// The line through `corners`, a point every 10 m or less.
fn through(corners: &[(f64, f64)]) -> Vec<GpsPoint> {
    let mut points = vec![at(corners[0].0, corners[0].1)];
    for pair in corners.windows(2) {
        let (from, to) = (pair[0], pair[1]);
        let steps = ((to.0 - from.0).hypot(to.1 - from.1) / 10.0).ceil() as usize;
        for i in 1..=steps {
            let t = i as f64 / steps as f64;
            points.push(at(
                from.0 + (to.0 - from.0) * t,
                from.1 + (to.1 - from.1) * t,
            ));
        }
    }
    points
}

fn grouped(a: &[GpsPoint], b: &[GpsPoint]) -> bool {
    let config = MatchConfig::default();
    let signatures: Vec<RouteSignature> = [("a", a), ("b", b)]
        .iter()
        .map(|(id, line)| RouteSignature::from_points(id, line, &config).unwrap())
        .collect();
    group_signatures(&signatures, &config).len() == 1
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_line_within_fifteen_metres_matches_in_full() {
    let config = MatchConfig::default();
    let percentage = |amd| amd_to_percentage(amd, config.perfect_threshold, config.zero_threshold);
    assert_eq!(percentage(15.0), 100.0);
    assert!(percentage(15.5) < 100.0);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn routes_group_from_a_fifty_five_per_cent_match() {
    // 55 % is an average of 53.25 m apart, on the way from 15 m to 100 m.
    let beside = |east: f64| through(&[(east, 0.0), (east, 2_000.0)]);
    assert!(grouped(&beside(0.0), &beside(52.0)));
    assert!(!grouped(&beside(0.0), &beside(54.5)));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn routes_group_while_their_lengths_are_within_a_quarter() {
    let long = through(&[(0.0, 0.0), (0.0, 800.0)]);
    assert!(grouped(&long, &through(&[(0.0, 0.0), (0.0, 608.0)])));
    assert!(!grouped(&long, &through(&[(0.0, 0.0), (0.0, 592.0)])));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_detour_midway_may_leave_by_one_and_a_half_times_the_endpoint_reach() {
    // The bends are kept by simplification, which the checkpoints need: a
    // line of under five points is not checked midway.
    let straight = through(&[
        (0.0, 0.0),
        (-20.0, 1_000.0),
        (0.0, 2_000.0),
        (-20.0, 3_000.0),
        (0.0, 4_000.0),
    ]);
    let detour = |out: f64| {
        through(&[
            (0.0, 0.0),
            (0.0, 1_900.0),
            (out, 2_000.0),
            (0.0, 2_100.0),
            (0.0, 4_000.0),
        ])
    };
    // 1.5 times the 250 m endpoint reach is 375 m.
    assert!(grouped(&straight, &detour(368.0)));
    assert!(!grouped(&straight, &detour(382.0)));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn two_lines_share_ground_when_six_tenths_of_one_lie_on_the_other() {
    let line = through(&[(0.0, 0.0), (0.0, 4_000.0)]);
    // Leaves the first line at `shared` metres, heading east for the rest of
    // the same length. Its points are within 50 m for 50 m past the fork.
    let forked = |shared: f64| through(&[(0.0, 0.0), (0.0, shared), (4_000.0 - shared, shared)]);
    assert!(shares_ground(&line, &forked(2_380.0)));
    assert!(!shares_ground(&line, &forked(2_320.0)));
}

fn candidate(polyline: &[GpsPoint]) -> CandidateSection {
    CandidateSection {
        polyline: polyline.to_vec(),
        visit_count: 5,
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_retired_section_keeps_its_id_for_fifteen_hundred_steps() {
    let gone = through(&[(0.0, 0.0), (0.0, 1_000.0)]);
    let live = through(&[(9_000.0, 0.0), (9_000.0, 1_000.0)]);
    let restored_after = |steps: usize| {
        let mut state = HysteresisState::new(HysteresisParams::default());
        let (_, resolved) = state.step_assign(&[candidate(&gone), candidate(&live)]);
        let id = resolved[0].id.clone();
        state.arm_decisive();
        state.step(&[candidate(&live)]);
        assert!(state.is_tombstoned(&id));
        for _ in 1..steps {
            state.step(&[candidate(&live)]);
        }
        let (_, resolved) = state.step_assign(&[candidate(&gone), candidate(&live)]);
        resolved[0].id == id
    };
    assert!(restored_after(1_500));
    assert!(!restored_after(1_501));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_longer_cut_splits_off_when_it_leaves_over_a_fifth_of_the_rides() {
    let held = through(&[(0.0, 0.0), (0.0, 1_000.0)]);
    let longer = through(&[(0.0, 0.0), (0.0, 1_100.0)]);
    let carried = |shed: f64| {
        let mut state = HysteresisState::new(HysteresisParams::default());
        let (_, resolved) = state.step_assign(&[candidate(&held)]);
        let id = resolved[0].id.clone();
        let (_, resolved) = state.step_assign_shedding(
            &[candidate(&longer)],
            &|_, _| false,
            &|_, _| shed,
            &|_, _| 1,
        );
        resolved[0].id == id
    };
    assert!(carried(0.2));
    assert!(!carried(0.21));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_visits_a_section_needs_step_down_with_its_length() {
    assert_eq!(required_visits_for_length(199.0, 10), 6);
    assert_eq!(required_visits_for_length(200.0, 10), 4);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn repeated_ground_needs_its_visits_to_span_a_week() {
    let tracks: Vec<(String, Vec<GpsPoint>)> = (0..4)
        .map(|i| {
            let east = f64::from(i);
            (format!("a{i}"), through(&[(east, 0.0), (east, 2_000.0)]))
        })
        .collect();
    let sports: HashMap<String, String> = tracks
        .iter()
        .map(|(id, _)| (id.clone(), "Ride".to_string()))
        .collect();
    let found = |span_hours: i64| {
        // Midnight, then a day apart, then the last one `span_hours` later.
        let start = 1_700_006_400;
        let offsets = [0, 24, 48, span_hours];
        let epochs: HashMap<String, i64> = tracks
            .iter()
            .zip(offsets)
            .map(|((id, _), hours)| (id.clone(), start + hours * 3_600))
            .collect();
        let mut input = DetectInput::new(&tracks, &sports);
        input.start_epochs = Some(&epochs);
        !detect_batch(&input, &SectionConfig::default(), &Tunables::DEFAULT)
            .sections
            .is_empty()
    };
    assert!(found(168));
    assert!(!found(167));
}
