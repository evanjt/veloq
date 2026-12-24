//! The lap delta curves against a synthetic straight 1,000 m section, with
//! every lap sampled once a second the way a recorded stream is.

use super::*;
use crate::persistence::fitness::performances::laps;
use crate::{FfiLapDeltaMissingReason, FfiReferenceSource, GpsPoint, SectionPerformanceResult};

const LENGTH: f64 = 1000.0;
const DAY: i64 = 86_400;
const FIRST_DAY: i64 = 1_700_000_000;

fn metres_per_degree() -> f64 {
    crate::persistence::haversine_distance_meters(46.0, 7.0, 46.01, 7.0) / 0.01
}

fn at(metres: f64) -> GpsPoint {
    GpsPoint {
        latitude: 46.0 + metres / metres_per_degree(),
        longitude: 7.0,
        elevation: None,
    }
}

/// The section's line, a vertex every 50 m.
fn line() -> Vec<GpsPoint> {
    (0..=20).map(|i| at(i as f64 * 50.0)).collect()
}

/// A ride over `[from, to]` of the section, sampled once a second. `speed`
/// gives the speed in m/s at a distance along the direction of travel, and a
/// reverse ride runs from `to` back to `from`. The last sample sits on `to`,
/// at the nearest whole second, the way a stream's clock reads.
fn ride(
    from: f64,
    to: f64,
    reverse: bool,
    speed: impl Fn(f64) -> f64,
) -> (Vec<GpsPoint>, Vec<u32>) {
    ride_along(
        |d| at(if reverse { to - d } else { from + d }),
        to - from,
        speed,
    )
}

/// A ride of `span` metres along any path, `position` giving the point at a
/// distance travelled, sampled once a second.
fn ride_along(
    position: impl Fn(f64) -> GpsPoint,
    span: f64,
    speed: impl Fn(f64) -> f64,
) -> (Vec<GpsPoint>, Vec<u32>) {
    let mut travelled = 0.0;
    let mut clock = 0.0;
    let mut samples = vec![(0.0, 0.0)];
    while travelled < span {
        let step = speed(travelled);
        let next = (travelled + step).min(span);
        clock += (next - travelled) / step;
        travelled = next;
        samples.push((travelled, clock));
    }
    let track = samples.iter().map(|(d, _)| position(*d)).collect();
    let times = samples.iter().map(|(_, t)| t.round() as u32).collect();
    (track, times)
}

/// The point `north` and `east` metres from the section's start.
fn at_offset(north: f64, east: f64) -> GpsPoint {
    let per_degree = metres_per_degree();
    GpsPoint {
        latitude: 46.0 + north / per_degree,
        longitude: 7.0 + east / (per_degree * 46.0_f64.to_radians().cos()),
        elevation: None,
    }
}

fn steady(_: f64) -> f64 {
    4.0
}

fn fades_after_halfway(travelled: f64) -> f64 {
    if travelled < 500.0 { 4.0 } else { 3.2 }
}

/// One lap of an activity, with the ride it was cut from.
struct Lap {
    id: &'static str,
    day: i64,
    direction: &'static str,
    ride: (Vec<GpsPoint>, Vec<u32>),
    coverage: f64,
    sport: &'static str,
}

impl Lap {
    fn new(
        id: &'static str,
        day: i64,
        direction: &'static str,
        ride: (Vec<GpsPoint>, Vec<u32>),
    ) -> Self {
        Lap {
            id,
            day,
            direction,
            ride,
            coverage: 1.0,
            sport: "Ride",
        }
    }

    fn of_sport(mut self, sport: &'static str) -> Self {
        self.sport = sport;
        self
    }

    fn time(&self) -> f64 {
        *self.ride.1.last().unwrap() as f64
    }
}

fn performances(laps_in: &[Lap]) -> SectionPerformanceResult {
    let portions = laps_in
        .iter()
        .map(|lap| laps::Portion {
            activity_id: lap.id.to_string(),
            direction: lap.direction.to_string(),
            start_index: 0,
            end_index: lap.ride.0.len() as u32,
            distance_meters: LENGTH * lap.coverage,
            lap_time: Some(lap.time()),
            lap_pace: Some(LENGTH * lap.coverage / lap.time()),
            avg_hr: None,
            avg_power: None,
            coverage: Some(lap.coverage),
            projected_m: None,
            excluded: false,
            climb_rate: None,
            outside_distance_band: false,
            match_percentage: None,
        })
        .collect();
    laps::performances(LENGTH, portions, |id| {
        laps_in
            .iter()
            .find(|lap| lap.id == id)
            .map(|lap| (lap.id.to_string(), FIRST_DAY + lap.day * DAY))
    })
}

fn curves_of(laps_in: &[Lap], reference_set: Option<&str>) -> Option<crate::FfiSectionLapCurves> {
    let perf = performances(laps_in);
    lap_curves(
        &line(),
        &perf,
        reference_set,
        |id| {
            laps_in
                .iter()
                .find(|l| l.id == id)
                .map(|l| l.ride.0.clone())
        },
        |id| {
            laps_in
                .iter()
                .find(|l| l.id == id)
                .map(|l| l.ride.1.clone())
        },
    )
}

fn lap<'a>(deltas: &'a crate::FfiDirectionDeltas, id: &str) -> &'a crate::FfiLapDelta {
    deltas
        .laps
        .iter()
        .find(|l| l.activity_id == id)
        .unwrap_or_else(|| panic!("{id} has a curve"))
}

fn assert_near(actual: f32, expected: f64, tolerance: f64, what: &str) {
    assert!(
        (actual as f64 - expected).abs() <= tolerance,
        "{what}: {actual} is not within {tolerance} of {expected}"
    );
}

fn reference_and_fading() -> Vec<Lap> {
    vec![
        Lap::new("steady", 0, "same", ride(0.0, LENGTH, false, steady)),
        Lap::new(
            "fading",
            1,
            "same",
            ride(0.0, LENGTH, false, fades_after_halfway),
        ),
    ]
}

/// Scenario: the record runs a steady 4 m/s and an attempt holds that to
/// halfway, then drops to 3.2 m/s.
///
/// Expected behaviour: the attempt is level with the record to 500 m and loses
/// 100 / 3.2 - 100 / 4 = 6.25 s over each 100 m after, 31.25 s in all.
#[test]
fn an_attempt_that_fades_at_halfway_loses_its_time_over_the_second_half() {
    let curves = curves_of(&reference_and_fading(), None).expect("curves");
    assert_eq!(curves.grid_step_m, 10.0);
    assert_eq!(curves.split_step_m, 100.0);
    assert!((curves.section_length_m - LENGTH).abs() < 0.01);
    assert!(curves.reverse.is_none(), "no lap ran the reverse way");

    let forward = curves.forward.as_ref().expect("forward deltas");
    assert_eq!(forward.reference_activity_id, "steady");
    assert_eq!(forward.reference_source, FfiReferenceSource::Record);
    assert!(forward.missing.is_empty());

    let fading = lap(forward, "fading");
    assert_eq!(fading.start_index, 0);
    assert_eq!(fading.activity_date, (FIRST_DAY + DAY) as f64);
    assert_eq!(
        fading.delta_secs.len(),
        101,
        "a point every 10 m, both ends"
    );
    for (k, delta) in fading.delta_secs.iter().enumerate().take(51) {
        assert_near(*delta, 0.0, 0.5, &format!("delta at {} m", k * 10));
    }
    assert_near(fading.delta_secs[60], 6.25, 0.5, "delta at 600 m");
    assert_near(fading.delta_secs[100], 31.25, 0.5, "delta at 1,000 m");
    assert_near(
        fading
            .end_delta_secs
            .expect("a full lap quotes an end delta"),
        31.25,
        0.5,
        "end delta",
    );

    assert_eq!(fading.split_delta_secs.len(), 10);
    for (bin, split) in fading.split_delta_secs.iter().enumerate() {
        let expected = if bin < 5 { 0.0 } else { 6.25 };
        assert_near(*split, expected, 0.5, &format!("split {bin}"));
    }

    let steady = lap(forward, "steady");
    assert!(
        steady.delta_secs.iter().all(|d| *d == 0.0),
        "the reference is level with itself"
    );
}

/// Scenario: the same two rides recorded the other way along the section.
///
/// Expected behaviour: the reverse laps run their own axis from the far end,
/// so the attempt's curve and splits are the forward ones, in travel order.
#[test]
fn a_reverse_attempt_has_the_forward_curve_on_the_reverse_axis() {
    let mut laps_in = reference_and_fading();
    laps_in.push(Lap::new(
        "steady-back",
        2,
        "reverse",
        ride(0.0, LENGTH, true, steady),
    ));
    laps_in.push(Lap::new(
        "fading-back",
        3,
        "reverse",
        ride(0.0, LENGTH, true, fades_after_halfway),
    ));
    let curves = curves_of(&laps_in, None).expect("curves");
    let forward = curves.forward.as_ref().expect("forward deltas");
    let reverse = curves.reverse.as_ref().expect("reverse deltas");
    assert_eq!(reverse.reference_activity_id, "steady-back");
    assert!(
        reverse
            .laps
            .iter()
            .all(|l| l.activity_id.ends_with("-back"))
    );
    assert!(
        forward
            .laps
            .iter()
            .all(|l| !l.activity_id.ends_with("-back"))
    );

    let there = lap(forward, "fading");
    let back = lap(reverse, "fading-back");
    assert_eq!(there.delta_secs.len(), back.delta_secs.len());
    for (k, (a, b)) in there.delta_secs.iter().zip(&back.delta_secs).enumerate() {
        assert!(
            (a - b).abs() < 1e-3,
            "delta at {} m: {a} forward, {b} reverse",
            k * 10
        );
    }
    for (bin, (a, b)) in there
        .split_delta_secs
        .iter()
        .zip(&back.split_delta_secs)
        .enumerate()
    {
        assert!(
            (a - b).abs() < 1e-3,
            "split {bin}: {a} forward, {b} reverse"
        );
    }
    assert_near(
        back.end_delta_secs.expect("end delta"),
        31.25,
        0.5,
        "reverse end delta",
    );
}

/// Scenario: a lap joins the section 300 m in and rides to its end.
///
/// Expected behaviour: its curve starts at 300 m, level with the reference
/// there, is NaN before it, and quotes no whole-section number.
#[test]
fn a_lap_joining_partway_is_drawn_from_where_it_joined_and_quotes_no_end_delta() {
    let mut laps_in = reference_and_fading();
    let mut joined = Lap::new("joined", 2, "same", ride(300.0, LENGTH, false, |_| 3.5));
    joined.coverage = 0.7;
    laps_in.push(joined);
    let curves = curves_of(&laps_in, None).expect("curves");
    let forward = curves.forward.as_ref().expect("forward deltas");
    assert_eq!(
        forward.reference_activity_id, "steady",
        "a partial lap is never the record"
    );

    let joined = lap(forward, "joined");
    assert!(
        joined.delta_secs[..30].iter().all(|d| d.is_nan()),
        "nothing before it joined"
    );
    assert_eq!(joined.delta_secs[30], 0.0, "re-zeroed where it joined");
    // 700 m at 3.5 m/s against 700 m at 4 m/s.
    assert_near(joined.delta_secs[100], 25.0, 0.5, "delta at 1,000 m");
    assert_eq!(joined.end_delta_secs, None);
    assert!(
        joined.split_delta_secs[..3].iter().all(|s| s.is_nan()),
        "bins it never rode"
    );
    assert!(joined.split_delta_secs[3..].iter().all(|s| s.is_finite()));
}

/// Scenario: one lap's stored stream is a point longer than its track, and
/// another activity has no stream at all.
///
/// Expected behaviour: neither is drawn, least of all as a flat zero, and
/// each is listed as missing with its reason.
#[test]
fn a_lap_with_no_usable_clock_is_missing_not_drawn() {
    let mut laps_in = reference_and_fading();
    let mut long = Lap::new("long-stream", 2, "same", ride(0.0, LENGTH, false, steady));
    long.ride.1.push(999);
    laps_in.push(long);
    let unstreamed = Lap::new("no-stream", 3, "same", ride(0.0, LENGTH, false, steady));
    laps_in.push(unstreamed);

    let perf = performances(&laps_in);
    let curves = lap_curves(
        &line(),
        &perf,
        None,
        |id| {
            laps_in
                .iter()
                .find(|l| l.id == id)
                .map(|l| l.ride.0.clone())
        },
        |id| {
            (id != "no-stream")
                .then(|| {
                    laps_in
                        .iter()
                        .find(|l| l.id == id)
                        .map(|l| l.ride.1.clone())
                })
                .flatten()
        },
    )
    .expect("curves");
    let forward = curves.forward.as_ref().expect("forward deltas");
    assert!(
        forward
            .laps
            .iter()
            .all(|l| l.activity_id != "long-stream" && l.activity_id != "no-stream")
    );
    let reason = |id: &str| {
        forward
            .missing
            .iter()
            .find(|m| m.activity_id == id)
            .map(|m| m.reason)
    };
    assert_eq!(
        reason("long-stream"),
        Some(FfiLapDeltaMissingReason::MisalignedTimeStream)
    );
    assert_eq!(
        reason("no-stream"),
        Some(FfiLapDeltaMissingReason::NoTimeStream)
    );
}

/// Scenario: the athlete set the fading attempt as the section's reference.
///
/// Expected behaviour: it is the reference, marked as the athlete's, and the
/// record's curve runs below zero, gaining the time the fade lost.
#[test]
fn a_reference_the_athlete_set_replaces_the_record() {
    let curves = curves_of(&reference_and_fading(), Some("fading")).expect("curves");
    let forward = curves.forward.as_ref().expect("forward deltas");
    assert_eq!(forward.reference_activity_id, "fading");
    assert_eq!(forward.reference_source, FfiReferenceSource::AthleteSet);
    let steady = lap(forward, "steady");
    assert_near(
        steady.end_delta_secs.expect("end delta"),
        -31.25,
        0.5,
        "the record's end delta",
    );
}

/// Scenario: the athlete set as reference an activity with no full lap in a
/// direction, or one with no lap on the section at all.
///
/// Expected behaviour: that direction falls back to the record.
#[test]
fn a_reference_with_no_full_lap_falls_back_to_the_record() {
    let mut laps_in = reference_and_fading();
    let mut joined = Lap::new("joined", 2, "same", ride(300.0, LENGTH, false, steady));
    joined.coverage = 0.7;
    laps_in.push(joined);
    for set in ["joined", "elsewhere"] {
        let curves = curves_of(&laps_in, Some(set)).expect("curves");
        let forward = curves.forward.as_ref().expect("forward deltas");
        assert_eq!(forward.reference_activity_id, "steady", "set to {set}");
        assert_eq!(
            forward.reference_source,
            FfiReferenceSource::Record,
            "set to {set}"
        );
    }
}

/// Held forward curves of one lap a curve, the `n`th lap from day `n`, each
/// with its 100 m splits, as the cache keeps them.
fn held_curves(curves: Vec<Vec<f32>>) -> crate::FfiSectionLapCurves {
    let laps = curves
        .into_iter()
        .enumerate()
        .map(|(n, curve)| {
            let splits: Vec<f32> = curve
                .windows(11)
                .step_by(10)
                .map(|w| w[10] - w[0])
                .collect();
            crate::FfiLapDelta {
                activity_id: format!("attempt-{n}"),
                start_index: 0,
                activity_date: (FIRST_DAY + n as i64 * DAY) as f64,
                end_delta_secs: curve.last().copied(),
                delta_secs: curve.into(),
                split_delta_secs: splits.into(),
                split_secs: Vec::new().into(),
            }
        })
        .collect();
    crate::FfiSectionLapCurves {
        grid_step_m: GRID_STEP_M,
        split_step_m: SPLIT_STEP_M,
        section_length_m: 40_000.0,
        forward: compared(
            "attempt-0".to_string(),
            FfiReferenceSource::Record,
            laps,
            Vec::new(),
            None,
            None,
        ),
        reverse: None,
    }
}

/// Scenario: the plot scales its y axis to the largest delta among the laps
/// it draws, and a range drops the lap that reached it.
///
/// Expected behaviour: each direction carries that peak as an absolute value,
/// over finite deltas only, and a range carries the peak of the laps it kept.
#[test]
fn a_direction_carries_the_peak_of_the_laps_it_holds() {
    let held = held_curves(vec![
        vec![0.0, 2.0, 5.0],
        vec![0.0, -20.0, f32::NAN],
        vec![0.0, 8.0, -3.0],
    ]);
    let peak = |curves: &crate::FfiSectionLapCurves| {
        curves.forward.as_ref().expect("forward").peak_delta_secs
    };
    assert_eq!(peak(&held), 20.0);
    assert_eq!(
        peak(&in_range(&held, FIRST_DAY, i64::MAX, None).expect("all")),
        20.0
    );
    assert_eq!(
        peak(&in_range(&held, FIRST_DAY + 2 * DAY, i64::MAX, None).expect("newest")),
        8.0
    );

    let computed = curves_of(&reference_and_fading(), None).expect("curves");
    let forward = computed.forward.as_ref().expect("forward deltas");
    let largest = forward
        .laps
        .iter()
        .flat_map(|lap| lap.delta_secs.iter())
        .filter(|delta| delta.is_finite())
        .fold(0.0_f32, |peak, delta| peak.max(delta.abs()));
    assert!(largest > 30.0, "the fading lap loses over 30 s");
    assert_eq!(forward.peak_delta_secs, largest);
}

/// A lap on a 300 m line whose three 100 m splits are `splits`, its curve
/// the running sum of them on the split grid, dated `day`.
fn split_lap(id: &str, start_index: u32, day: i64, splits: [f32; 3]) -> crate::FfiLapDelta {
    let mut curve = vec![0.0_f32];
    for split in splits {
        curve.push(curve.last().unwrap() + split);
    }
    crate::FfiLapDelta {
        activity_id: id.to_string(),
        start_index,
        activity_date: (FIRST_DAY + day * DAY) as f64,
        end_delta_secs: curve.last().copied().filter(|end| end.is_finite()),
        delta_secs: curve.into(),
        split_delta_secs: splits.to_vec().into(),
        split_secs: Vec::new().into(),
    }
}

/// The record, level with itself, and nine laps after it on days 1 to 9. The
/// sixth is a second lap of the record's own activity, and its last split is
/// one it did not cover.
fn record_and_laps(count: usize) -> Vec<crate::FfiLapDelta> {
    let splits: [(&str, u32, [f32; 3]); 9] = [
        ("one", 0, [1.0, 4.0, -2.0]),
        ("two", 0, [3.0, 2.0, 0.0]),
        ("three", 0, [2.0, 6.0, 1.0]),
        ("four", 0, [5.0, 1.0, -1.0]),
        ("five", 0, [4.0, 3.0, 2.0]),
        ("record", 900, [0.0, 5.0, f32::NAN]),
        ("seven", 0, [6.0, 7.0, 3.0]),
        ("eight", 0, [-1.0, 0.0, 4.0]),
        ("nine", 0, [7.0, 8.0, -3.0]),
    ];
    std::iter::once(split_lap("record", 0, 0, [0.0; 3]))
        .chain(
            splits
                .iter()
                .take(count)
                .enumerate()
                .map(|(n, (id, start, s))| split_lap(id, *start, n as i64 + 1, *s)),
        )
        .collect()
}

fn summary_of(laps: Vec<crate::FfiLapDelta>) -> Option<crate::FfiSplitSummary> {
    compared(
        "record".to_string(),
        FfiReferenceSource::Record,
        laps,
        Vec::new(),
        None,
        None,
    )
    .expect("laps beside the record")
    .split_summary
}

fn assert_floats(actual: &crate::FfiFloat32Array, expected: &[f32], what: &str) {
    let same = actual.len() == expected.len()
        && actual
            .iter()
            .zip(expected)
            .all(|(a, e)| (a.is_nan() && e.is_nan()) || (a - e).abs() < 1e-5);
    assert!(same, "{what}: {:?} is not {expected:?}", &actual[..]);
}

/// Scenario: six laps beside the record on a 300 m line, one of them a
/// second lap of the record's own activity and one split it did not cover.
///
/// Expected behaviour: each split's median is the hand median over the laps
/// other than the record, counting only the laps that cover it, and the
/// quartiles stay NaN under eight laps.
#[test]
fn a_direction_carries_the_typical_lap_per_split_without_the_record() {
    let summary = summary_of(record_and_laps(6)).expect("five laps reach a median");
    assert_eq!(summary.laps, vec![6, 6, 5]);
    assert_floats(&summary.median_secs, &[2.5, 3.5, 0.0], "median");
    assert_floats(&summary.lower_quartile_secs, &[f32::NAN; 3], "lower");
    assert_floats(&summary.upper_quartile_secs, &[f32::NAN; 3], "upper");
}

/// Scenario: nine laps beside the record, the last split covered by eight.
///
/// Expected behaviour: the quartiles are finite at eight laps, linearly
/// interpolated between the order statistics either side.
#[test]
fn eight_laps_give_a_split_its_quartiles() {
    let summary = summary_of(record_and_laps(9)).expect("summary");
    assert_eq!(summary.laps, vec![9, 9, 8]);
    assert_floats(&summary.median_secs, &[3.0, 4.0, 0.5], "median");
    assert_floats(&summary.lower_quartile_secs, &[1.0, 2.0, -1.25], "lower");
    assert_floats(&summary.upper_quartile_secs, &[5.0, 6.0, 2.25], "upper");
}

/// The curve type crosses the bridge as its values' little-endian bytes and
/// comes back the same, NaN gaps included, and refuses a partial float.
#[test]
fn a_curve_crosses_the_bridge_as_little_endian_floats() {
    let curve = crate::FfiFloat32Array::from(vec![1.5, -0.25, f32::NAN, 40_000.0]);
    let bytes = curve.to_le_bytes();
    assert_eq!(bytes.len(), 16);
    assert_eq!(&bytes[..4], &1.5_f32.to_le_bytes());
    assert_eq!(&bytes[4..8], &(-0.25_f32).to_le_bytes());

    let back = crate::FfiFloat32Array::from_le_bytes(&bytes).expect("whole floats");
    assert_eq!(back.len(), 4);
    assert_eq!(back[0], 1.5);
    assert_eq!(back[1], -0.25);
    assert!(back[2].is_nan());
    assert_eq!(back[3], 40_000.0);
    assert!(crate::FfiFloat32Array::from_le_bytes(&bytes[..15]).is_none());
    assert!(
        crate::FfiFloat32Array::from_le_bytes(&[])
            .expect("empty")
            .is_empty()
    );
}

/// A 1,000 m square loop, 250 m a side, from its start corner north, east,
/// south and west back to the start.
fn square(d: f64) -> GpsPoint {
    let d = d.clamp(0.0, LENGTH);
    match (d / 250.0) as u32 {
        0 => at_offset(d, 0.0),
        1 => at_offset(250.0, d - 250.0),
        2 => at_offset(750.0 - d, 250.0),
        _ => at_offset(0.0, LENGTH - d),
    }
}

/// Out 500 m north and back down the same road to the start.
fn out_and_back(d: f64) -> GpsPoint {
    at(if d <= 500.0 { d } else { LENGTH - d })
}

/// A whole-line lap along `path`, as a route attempt is: the line is the
/// path itself, with a vertex every 50 m, and the activity's first sample sits
/// `start_east` metres east of the start, the way a watch starts a stride off
/// the line.
fn whole_line_curves(
    path: fn(f64) -> GpsPoint,
    start_east: f64,
) -> Option<crate::FfiSectionLapCurves> {
    let line: Vec<GpsPoint> = (0..=20).map(|i| path(i as f64 * 50.0)).collect();
    let nudged = |speed: fn(f64) -> f64| {
        let (mut track, times) = ride_along(path, LENGTH, speed);
        track[0] = at_offset(0.0, start_east);
        (track, times)
    };
    let laps_in = vec![
        Lap::new("steady", 0, "same", nudged(steady)),
        Lap::new("fading", 1, "same", nudged(fades_after_halfway)),
    ];
    let perf = performances(&laps_in);
    lap_curves(
        &line,
        &perf,
        None,
        |id| {
            laps_in
                .iter()
                .find(|l| l.id == id)
                .map(|l| l.ride.0.clone())
        },
        |id| {
            laps_in
                .iter()
                .find(|l| l.id == id)
                .map(|l| l.ride.1.clone())
        },
    )
}

fn assert_fades_over_the_second_half(curves: Option<crate::FfiSectionLapCurves>, what: &str) {
    let curves = curves.unwrap_or_else(|| panic!("{what}: curves"));
    assert!((curves.section_length_m - LENGTH).abs() < 0.01, "{what}");
    let forward = curves.forward.as_ref().expect("forward deltas");
    assert_eq!(forward.reference_activity_id, "steady", "{what}");
    assert!(forward.missing.is_empty(), "{what}: {:?}", forward.missing);
    let fading = lap(forward, "fading");
    for (k, delta) in fading.delta_secs.iter().enumerate().take(51) {
        assert_near(*delta, 0.0, 0.5, &format!("{what}: delta at {} m", k * 10));
    }
    assert_near(
        fading.delta_secs[75],
        15.625,
        0.5,
        &format!("{what}: delta at 750 m"),
    );
    assert_near(
        fading
            .end_delta_secs
            .expect("a full lap quotes an end delta"),
        31.25,
        0.5,
        &format!("{what}: end delta"),
    );
}

/// Scenario: a route that is a loop, its start and finish on one corner, and
/// two attempts whose first sample lands 2 m along the closing side, nearer
/// the line's end than its start.
///
/// Expected behaviour: each attempt starts at the start of the line rather
/// than its end, so the fade is drawn over the second half as on a straight.
#[test]
fn a_loop_attempt_starting_beside_the_finish_is_measured_from_the_start() {
    assert_fades_over_the_second_half(whole_line_curves(square, 2.0), "loop");
}

/// Scenario: a route out along a road and back down it, every point of the
/// return leg on a point of the way out.
///
/// Expected behaviour: the return leg is placed on the line's second half by
/// where the attempt has come from, so the fade on the way back is drawn there.
#[test]
fn an_out_and_back_attempt_follows_the_line_down_the_return_leg() {
    assert_fades_over_the_second_half(whole_line_curves(out_and_back, 0.0), "out and back");
}

mod series {
    //! The speed, heart rate, power and cadence of chosen laps, and the line's
    //! own profile, on the grid the delta curves use.

    use super::*;
    use crate::{FfiLapSeriesKind as Kind, FfiLapSeriesRead};
    use std::collections::HashMap;

    type Streams = HashMap<(&'static str, Kind), Vec<Option<f64>>>;

    /// A stream of a lap ridden at a steady 4 m/s from the start, with
    /// `value(d)` at each sample, `d` the metres travelled by that sample.
    fn along(lap: &Lap, span: f64, value: impl Fn(f64) -> f64) -> Vec<Option<f64>> {
        (0..lap.ride.0.len())
            .map(|i| Some(value((i as f64 * 4.0).min(span))))
            .collect()
    }

    fn ramp(distance: f64) -> f64 {
        100.0 + distance / 10.0
    }

    fn read_on(
        line: &[GpsPoint],
        laps_in: &[Lap],
        streams: &Streams,
        asked: &[&str],
        kinds: &[Kind],
    ) -> Result<FfiLapSeriesRead, String> {
        let perf = performances(laps_in);
        let asked: Vec<(String, u32)> = asked.iter().map(|id| (id.to_string(), 0)).collect();
        lap_series(
            line,
            &perf,
            &asked,
            kinds,
            |id| {
                laps_in
                    .iter()
                    .find(|l| l.id == id)
                    .map(|l| l.ride.0.clone())
            },
            |id| {
                laps_in
                    .iter()
                    .find(|l| l.id == id)
                    .map(|l| l.ride.1.clone())
            },
            |id, kind| {
                let id = laps_in.iter().find(|l| l.id == id)?.id;
                streams.get(&(id, kind)).cloned()
            },
            |id| {
                laps_in
                    .iter()
                    .find(|l| l.id == id)
                    .map(|l| l.sport.to_owned())
            },
        )
    }

    fn read(
        laps_in: &[Lap],
        streams: &Streams,
        asked: &[&str],
        kinds: &[Kind],
    ) -> Result<FfiLapSeriesRead, String> {
        read_on(&line(), laps_in, streams, asked, kinds)
    }

    /// Scenario: a lap's heart rate rises one beat every 10 m, sampled every
    /// 4 m.
    ///
    /// Expected behaviour: the series is that ramp at each grid point, a beat
    /// per point, from 100 at the start to 200 at 1,000 m.
    #[test]
    fn a_heart_rate_ramp_resamples_to_the_ramp_at_each_grid_point() {
        let laps_in = reference_and_fading();
        let streams = Streams::from([(
            ("steady", Kind::HeartRate),
            along(&laps_in[0], LENGTH, ramp),
        )]);
        let got = read(&laps_in, &streams, &["steady"], &[Kind::HeartRate]).expect("series");
        assert_eq!(got.grid_step_m, 10.0);
        assert!((got.length_m - LENGTH).abs() < 0.01);
        let lap = &got.laps[0];
        assert_eq!(lap.activity_id, "steady");
        assert_eq!(lap.direction, "same");
        let heart_rate = lap.heart_rate.as_ref().expect("heart rate");
        assert_eq!(heart_rate.len(), 101);
        for (k, beats) in heart_rate.iter().enumerate() {
            assert_near(
                *beats,
                100.0 + k as f64,
                0.01,
                &format!("beats at {} m", k * 10),
            );
        }
    }

    /// Scenario: a run, a ride, a swim and a lap of a sport nothing names, all
    /// on one line, asked for cadence in one read.
    ///
    /// Expected behaviour: each lap names the unit its own sport counts
    /// cadence in, steps for the run, strokes for the swim, revolutions for
    /// the ride and for the sport nothing names, so one read of mixed sports
    /// carries a unit per lap.
    #[test]
    fn each_lap_names_the_cadence_unit_of_its_sport() {
        use crate::FfiCadenceUnit as Unit;
        let laps_in = vec![
            Lap::new("run", 0, "same", ride(0.0, LENGTH, false, steady)).of_sport("Run"),
            Lap::new("ride", 1, "same", ride(0.0, LENGTH, false, steady)),
            Lap::new("swim", 2, "same", ride(0.0, LENGTH, false, steady)).of_sport("Swim"),
            Lap::new("other", 3, "same", ride(0.0, LENGTH, false, steady)).of_sport("Kitesurf"),
        ];
        let got = read(
            &laps_in,
            &Streams::new(),
            &["run", "ride", "swim", "other"],
            &[Kind::Cadence],
        )
        .expect("series");
        let units: Vec<(&str, Unit)> = got
            .laps
            .iter()
            .map(|lap| (lap.activity_id.as_str(), lap.cadence_unit))
            .collect();
        assert_eq!(
            units,
            vec![
                ("run", Unit::StepsPerMinute),
                ("ride", Unit::Rpm),
                ("swim", Unit::StrokesPerMinute),
                ("other", Unit::Rpm),
            ]
        );
    }

    /// Scenario: a steady lap and one that fades after halfway, asked for the
    /// time gap.
    ///
    /// Expected behaviour: the faster lap is zero along the grid, and the
    /// slower one is level to 500 m and ends 100 / 3.2 - 100 / 4 = 6.25 s per
    /// 100 m later, 31.25 s behind at 1,000 m. A series not asked for stays
    /// absent.
    #[test]
    fn the_time_gap_is_zero_for_the_leading_lap_and_rises_for_the_slower_one() {
        let laps_in = reference_and_fading();
        let got = read(
            &laps_in,
            &Streams::new(),
            &["steady", "fading"],
            &[Kind::TimeGap],
        )
        .expect("series");
        let steady = got.laps[0].time_gap.as_ref().expect("steady gap");
        let fading = got.laps[1].time_gap.as_ref().expect("fading gap");
        assert_eq!(steady.len(), 101);
        for (k, gap) in steady.iter().enumerate() {
            assert_near(*gap, 0.0, 0.01, &format!("leading gap at {} m", k * 10));
        }
        assert_near(fading[50], 0.0, 0.01, "gap at halfway");
        assert_near(fading[100], 31.25, 0.5, "gap at the end");
        assert!(got.laps[0].speed.is_none(), "speed was not asked for");
    }

    /// Scenario: a full lap and one that joins 80 m in, both at 4 m/s.
    ///
    /// Expected behaviour: the clocks are zero at the first point both reach,
    /// so the gap is 0 for both from there to the end and blank before it.
    #[test]
    fn a_lap_joining_late_does_not_read_behind_a_full_lap() {
        let mut joined = Lap::new("joined", 1, "same", ride(80.0, LENGTH, false, steady));
        joined.coverage = 0.92;
        let laps_in = vec![
            Lap::new("full", 0, "same", ride(0.0, LENGTH, false, steady)),
            joined,
        ];
        let got = read(
            &laps_in,
            &Streams::new(),
            &["full", "joined"],
            &[Kind::TimeGap],
        )
        .expect("series");
        let full = got.laps[0].time_gap.as_ref().expect("full gap");
        let joined = got.laps[1].time_gap.as_ref().expect("joined gap");
        assert!(
            full[0].is_nan() && joined[0].is_nan(),
            "blank before the join"
        );
        for k in 9..=100 {
            assert_near(full[k], 0.0, 0.5, &format!("full gap at {} m", k * 10));
            assert_near(joined[k], 0.0, 0.5, &format!("joined gap at {} m", k * 10));
        }
    }

    /// Scenario: the same ramp ridden the other way along the section.
    ///
    /// Expected behaviour: the lap is on its own axis from the far end, as its
    /// clock is, so the series is the ramp in travel order and the lap says it
    /// ran reverse.
    #[test]
    fn a_reverse_lap_runs_from_the_far_end() {
        let laps_in = vec![Lap::new(
            "back",
            0,
            "reverse",
            ride(0.0, LENGTH, true, steady),
        )];
        let streams =
            Streams::from([(("back", Kind::HeartRate), along(&laps_in[0], LENGTH, ramp))]);
        let got = read(&laps_in, &streams, &["back"], &[Kind::HeartRate]).expect("series");
        let lap = &got.laps[0];
        assert_eq!(lap.direction, "reverse");
        let heart_rate = lap.heart_rate.as_ref().expect("heart rate");
        assert_near(heart_rate[0], 100.0, 0.01, "beats at the far end");
        assert_near(heart_rate[100], 200.0, 0.01, "beats at the near end");
    }
}

mod stored {
    //! The bundle read through SQLite: the ledger names the reference, and
    //! the curves are computed once for every range.

    use super::*;
    use crate::persistence::PersistentEngine;

    fn engine_with(path: &str, laps_in: &[Lap]) -> PersistentEngine {
        let mut engine = PersistentEngine::new(path).expect("engine");
        for lap in laps_in {
            engine
                .add_activity(lap.id.into(), lap.ride.0.clone(), "Ride".into())
                .expect("activity");
            engine
                .set_activity_metrics(vec![crate::types::ActivityMetrics {
                    activity_id: lap.id.into(),
                    name: lap.id.into(),
                    date: FIRST_DAY + lap.day * DAY,
                    distance: LENGTH,
                    moving_time: lap.time() as u32,
                    elapsed_time: lap.time() as u32,
                    elevation_gain: 0.0,
                    avg_hr: None,
                    avg_power: None,
                    sport_type: "Ride".into(),
                    training_load: None,
                    ftp: None,
                    power_zone_times: None,
                    hr_zone_times: None,
                }])
                .expect("metrics");
            engine
                .db
                .execute(
                    "INSERT OR REPLACE INTO time_streams (activity_id, times, point_count)
                     VALUES (?1, ?2, ?3)",
                    rusqlite::params![
                        lap.id,
                        crate::persistence::codec::serialize(&lap.ride.1).expect("times"),
                        lap.ride.1.len() as i64
                    ],
                )
                .expect("stream");
        }
        engine
            .db
            .execute(
                "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                                       distance_meters, disabled, version, source_activity_id)
                 VALUES ('climb', 'auto', 'Climb', 'Ride', ?1, ?2, 0, 1, NULL)",
                rusqlite::params![serde_json::to_string(&line()).expect("line"), LENGTH],
            )
            .expect("section");
        for lap in laps_in {
            engine
                .db
                .execute(
                    "INSERT INTO section_activities (section_id, activity_id, direction,
                         start_index, end_index, distance_meters, lap_time, lap_pace,
                         coverage, excluded)
                     VALUES ('climb', ?1, ?2, 0, ?3, ?4, ?5, ?6, ?7, 0)",
                    rusqlite::params![
                        lap.id,
                        lap.direction,
                        lap.ride.0.len() as i64,
                        LENGTH * lap.coverage,
                        lap.time(),
                        LENGTH * lap.coverage / lap.time(),
                        lap.coverage
                    ],
                )
                .expect("lap");
        }
        engine
    }

    /// The same read with the curves computed, as the off-thread load runs it.
    fn section_load(days: u32, sport: Option<&str>) -> crate::FfiSectionPerformanceData {
        crate::persistence::read_pool::with_read_conn(|conn| {
            crate::persistence::screens::pooled::section_detail_performance(
                conn,
                "climb",
                days,
                sport,
                None,
                pooled::CurveRead::Computed,
            )
        })
        .expect("reader")
    }

    fn bundle(days: u32) -> crate::FfiSectionPerformanceData {
        section_load(days, None)
    }

    fn reference_of(data: &crate::FfiSectionPerformanceData) -> (String, FfiReferenceSource) {
        let forward = data
            .curves
            .as_ref()
            .and_then(|c| c.forward.as_ref())
            .expect("forward deltas");
        (
            forward.reference_activity_id.clone(),
            forward.reference_source,
        )
    }

    /// Scenario: the section screen opens on the record holder, then on an
    /// older attempt.
    ///
    /// Expected behaviour: the read resolves the reference the chart opens on
    /// for the highlighted attempt, from the one cached computation.
    #[test]
    fn the_section_read_opens_the_record_holder_on_the_previous_record() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::TempDir::new().expect("tempdir");
        let path = dir.path().join("lap_curves_default.db");
        let db_path = path.to_str().expect("utf-8");
        crate::persistence::read_pool::bind(db_path);
        let _engine = engine_with(db_path, &four_records());

        let opened_on = |highlight: &str| {
            let data = crate::persistence::read_pool::with_read_conn(|conn| {
                crate::persistence::screens::pooled::section_detail_performance(
                    conn,
                    "climb",
                    0,
                    None,
                    Some(highlight),
                    pooled::CurveRead::Computed,
                )
            })
            .expect("reader");
            let forward = data.curves.and_then(|c| c.forward).expect("forward deltas");
            (
                forward.default_reference,
                forward.previous_record.map(|lap| lap.activity_id),
            )
        };
        assert_eq!(
            opened_on("fourth"),
            (FfiReferenceSource::PreviousRecord, Some("second".into()))
        );
        assert_eq!(
            opened_on("first"),
            (FfiReferenceSource::Record, Some("second".into()))
        );
    }

    /// A heart rate rising one beat every 10 m of a 4 m/s ride, over `points`
    /// samples, stored in the track's index as the stream backfill stores it.
    fn store_ramp(engine: &PersistentEngine, id: &str, points: usize) {
        let samples = (0..points)
            .map(|i| Some(100.0 + i as f64 * 4.0 / 10.0))
            .collect();
        engine
            .store_activity_streams(
                id,
                &[crate::net::types::StreamDto {
                    kind: "heartrate".into(),
                    data: samples,
                    data2: None,
                    lists: None,
                }],
            )
            .expect("stored heart rate");
    }

    fn section_series(
        asked: &[(String, u32)],
        kinds: &[crate::FfiLapSeriesKind],
    ) -> std::sync::Arc<Result<crate::FfiLapSeriesRead, String>> {
        crate::persistence::read_pool::with_read_conn(|conn| {
            pooled::cached_section_lap_series(conn, "climb", None, asked, kinds)
        })
        .expect("reader")
    }

    /// Scenario: a section's lap has a stored heart rate stream, and the page
    /// asks for it twice, then for a lap the section does not hold.
    ///
    /// Expected behaviour: the stored stream is the ramp on the grid, the
    /// second identical ask is served without a second computation, and the
    /// unknown lap is refused by name.
    #[test]
    fn a_section_series_reads_the_stored_stream_once_for_two_identical_asks() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::TempDir::new().expect("tempdir");
        let path = dir.path().join("lap_series_section.db");
        let db_path = path.to_str().expect("utf-8");
        crate::persistence::read_pool::bind(db_path);
        let engine = engine_with(db_path, &reference_and_fading());
        store_ramp(&engine, "steady", 251);

        pooled::reset_test_counters();
        let asked = [("steady".to_string(), 0)];
        let kinds = [crate::FfiLapSeriesKind::HeartRate];
        let first = section_series(&asked, &kinds);
        let second = section_series(&asked, &kinds);
        let read = first.as_ref().as_ref().expect("a series");
        let lap = &read.laps[0];
        let heart_rate = lap.heart_rate.as_ref().expect("the stored stream");
        assert_near(heart_rate[0], 100.0, 0.01, "heart rate at the start");
        assert_near(heart_rate[100], 200.0, 0.01, "heart rate at 1,000 m");
        assert!(lap.power.is_none());
        assert_eq!(pooled::computations(), 1, "one computation for two asks");
        assert!(std::sync::Arc::ptr_eq(&first, &second));

        let refused = section_series(&[("ghost".to_string(), 0)], &kinds);
        assert!(
            refused
                .as_ref()
                .as_ref()
                .is_err_and(|e| e.contains("ghost"))
        );
    }

    /// Scenario: two laps of a section store a flat cadence of 85, one of a
    /// Run and one of a Ride.
    ///
    /// Expected behaviour: the run's series reads in steps, 170, as its
    /// activity page shows, and the ride's stays at 85.
    #[test]
    fn a_runs_cadence_series_reads_in_steps_and_a_rides_in_revolutions() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::TempDir::new().expect("tempdir");
        let path = dir.path().join("lap_series_cadence.db");
        let db_path = path.to_str().expect("utf-8");
        crate::persistence::read_pool::bind(db_path);
        let laps_in = reference_and_fading();
        let engine = engine_with(db_path, &laps_in);
        for lap in &laps_in {
            engine
                .store_activity_streams(
                    lap.id,
                    &[crate::net::types::StreamDto {
                        kind: "cadence".into(),
                        data: vec![Some(85.0); lap.ride.0.len()],
                        data2: None,
                        lists: None,
                    }],
                )
                .expect("stored cadence");
        }
        engine
            .db
            .execute(
                "UPDATE activity_metrics SET sport_type = 'Run' WHERE activity_id = 'steady'",
                [],
            )
            .expect("sport");

        let asked = [("steady".to_string(), 0), ("fading".to_string(), 0)];
        let read = section_series(&asked, &[crate::FfiLapSeriesKind::Cadence]);
        let read = read.as_ref().as_ref().expect("a series");
        let cadence = |id: &str| {
            let lap = read.laps.iter().find(|l| l.activity_id == id).expect("lap");
            let values = lap.cadence.as_ref().expect("cadence");
            values[50]
        };
        assert_near(cadence("steady"), 170.0, 0.01, "the run's steps");
        assert_near(cadence("fading"), 85.0, 0.01, "the ride's revolutions");
    }

    /// Three Ride attempts as one route, each its whole activity: `steady`
    /// the record, `fading` and `unstreamed` behind it, `unstreamed` with no
    /// stored time stream. `representative` is the route's line, `chosen` whether the
    /// athlete picked it. The route shares its id with the section the
    /// attempts also cross.
    fn route_with(path: &str, representative: &str, chosen: bool) -> PersistentEngine {
        let mut laps_in = reference_and_fading();
        laps_in.push(Lap::new(
            "unstreamed",
            2,
            "same",
            ride(0.0, LENGTH, false, |_| 3.8),
        ));
        let engine = engine_with(path, &laps_in);
        engine
            .db
            .execute(
                "DELETE FROM time_streams WHERE activity_id = 'unstreamed'",
                [],
            )
            .expect("unstreamed");
        engine
            .db
            .execute(
                "INSERT INTO route_groups (id, representative_id, activity_ids, sport_type,
                                           activity_count, representative_chosen)
                 VALUES ('climb', ?1, '[\"steady\",\"fading\",\"unstreamed\"]', 'Ride', 3, ?2)",
                rusqlite::params![representative, chosen],
            )
            .expect("route");
        for lap in &laps_in {
            engine
                .db
                .execute(
                    "INSERT INTO activity_matches (route_id, activity_id, match_percentage, direction)
                     VALUES ('climb', ?1, 100.0, 'same')",
                    rusqlite::params![lap.id],
                )
                .expect("match");
        }
        engine
    }

    fn route_read(days: u32, curves: pooled::CurveRead) -> crate::FfiSectionPerformanceData {
        crate::persistence::read_pool::with_read_conn(|conn| {
            crate::persistence::screens::pooled::route_detail_performance(
                conn, "climb", days, None, None, curves,
            )
        })
        .expect("reader")
    }

    fn route_bundle(days: u32) -> crate::FfiSectionPerformanceData {
        route_read(days, pooled::CurveRead::Computed)
    }

    /// Scenario: a route of three Ride attempts, one of them with no time
    /// stream, its line the record's own activity.
    ///
    /// Expected behaviour: the route read carries one curve per streamed
    /// attempt, measured along the line against the record, lists the
    /// unstreamed attempt as missing its stream, and computes the curves once
    /// for every range.
    #[test]
    fn a_route_measures_each_attempt_against_its_record() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::TempDir::new().expect("tempdir");
        let path = dir.path().join("lap_curves_route.db");
        let db_path = path.to_str().expect("utf-8");
        crate::persistence::read_pool::bind(db_path);
        let _engine = route_with(db_path, "steady", false);

        pooled::reset_test_counters();
        let data = route_bundle(0);
        let curves = data.curves.as_ref().expect("the route carries curves");
        assert!((curves.section_length_m - LENGTH).abs() < 0.5);
        assert!(curves.reverse.is_none());
        let forward = curves.forward.as_ref().expect("forward deltas");
        assert_eq!(
            (
                forward.reference_activity_id.as_str(),
                forward.reference_source
            ),
            ("steady", FfiReferenceSource::Record)
        );
        let drawn: Vec<&str> = forward
            .laps
            .iter()
            .map(|l| l.activity_id.as_str())
            .collect();
        assert_eq!(
            drawn,
            ["steady", "fading"],
            "one curve per streamed attempt"
        );
        assert_near(
            lap(forward, "fading")
                .end_delta_secs
                .expect("a whole attempt quotes an end delta"),
            31.25,
            0.5,
            "the fading attempt's end delta",
        );
        let missing: Vec<(&str, FfiLapDeltaMissingReason)> = forward
            .missing
            .iter()
            .map(|m| (m.activity_id.as_str(), m.reason))
            .collect();
        assert_eq!(
            missing,
            [("unstreamed", FfiLapDeltaMissingReason::NoTimeStream)]
        );

        // The fixture's rides are years old, so only the whole record holds them.
        assert!(route_bundle(30).curves.is_none());
        assert_eq!(pooled::computations(), 1, "one computation for two ranges");
    }

    /// Scenario: the athlete set the fading attempt as the route's
    /// representative, and the section of the same id has been read first.
    ///
    /// Expected behaviour: the representative is the route's reference, marked
    /// as the athlete's, and the record runs ahead of it, rather than the
    /// section's curves being served for the route.
    #[test]
    fn a_representative_the_athlete_chose_is_the_route_reference() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::TempDir::new().expect("tempdir");
        let path = dir.path().join("lap_curves_route_chosen.db");
        let db_path = path.to_str().expect("utf-8");
        crate::persistence::read_pool::bind(db_path);
        let engine = route_with(db_path, "fading", true);

        assert_eq!(
            reference_of(&bundle(0)),
            ("steady".into(), FfiReferenceSource::Record),
            "the section has no reference set"
        );
        let data = route_bundle(0);
        let forward = data
            .curves
            .as_ref()
            .and_then(|c| c.forward.as_ref())
            .expect("forward deltas");
        assert_eq!(
            (
                forward.reference_activity_id.as_str(),
                forward.reference_source
            ),
            ("fading", FfiReferenceSource::AthleteSet)
        );
        assert_near(
            lap(forward, "steady").end_delta_secs.expect("end delta"),
            -31.25,
            0.5,
            "the record's end delta",
        );

        engine
            .db
            .execute(
                "UPDATE route_groups SET representative_chosen = 0 WHERE id = 'climb'",
                [],
            )
            .expect("reset");
        let reset = route_bundle(0);
        let forward = reset
            .curves
            .as_ref()
            .and_then(|c| c.forward.as_ref())
            .expect("forward deltas");
        assert_eq!(
            (
                forward.reference_activity_id.as_str(),
                forward.reference_source
            ),
            ("steady", FfiReferenceSource::Record),
            "a representative the grouping picked is no reference"
        );
    }
}

/// Scenario: the record and an attempt both start 4 m past the section's start
/// and stop 4 m short of its end, the way a recording's first and last fixes
/// fall a few metres inside the line, and a third lap joins 60 m in.
///
/// Expected behaviour: a lap within a grid step and one sample of an end is
/// clocked from that end, so the first and last 100 m splits are drawn, while
/// the lap joining 60 m in still has no first split.
#[test]
fn a_lap_starting_and_ending_a_few_metres_inside_the_line_has_both_end_splits() {
    let inside = |speed: fn(f64) -> f64| ride(4.0, LENGTH - 4.0, false, speed);
    let quick = |_: f64| 5.0;
    let fading = |travelled: f64| if travelled < 500.0 { 5.0 } else { 4.0 };
    let reference = Lap::new("reference", 0, "same", inside(quick));
    let attempt = Lap::new("attempt", 1, "same", inside(fading));
    let lap_time_gap = attempt.time() - reference.time();
    let mut joined = Lap::new(
        "joined",
        2,
        "same",
        ride(60.0, LENGTH - 4.0, false, |_| 3.0),
    );
    joined.coverage = 0.93;
    let curves = curves_of(&[reference, attempt, joined], None).expect("curves");
    let forward = curves.forward.as_ref().expect("forward deltas");
    assert_eq!(forward.reference_activity_id, "reference");

    let attempt = lap(forward, "attempt");
    assert_eq!(attempt.split_delta_secs.len(), 10);
    for (bin, split) in attempt.split_delta_secs.iter().enumerate() {
        assert!(split.is_finite(), "split {bin} is {split}");
    }
    assert_near(attempt.split_delta_secs[0], 0.0, 0.5, "first split");
    assert_near(
        attempt.split_delta_secs[9],
        100.0 / 4.0 - 100.0 / 5.0,
        1.0,
        "last split",
    );
    assert_near(
        attempt
            .end_delta_secs
            .expect("a lap within the slack of both ends is whole"),
        lap_time_gap,
        0.5,
        "end delta",
    );

    let joined = lap(forward, "joined");
    assert!(
        joined.split_delta_secs[0].is_nan(),
        "joined 60 m in, so no first split"
    );
    assert!(joined.split_delta_secs[1..].iter().all(|s| s.is_finite()));
    assert!(joined.end_delta_secs.is_none());
}

/// A steady lap of the whole section in `secs` seconds, ridden on `day`.
fn steady_lap(id: &'static str, day: i64, secs: f64) -> Lap {
    Lap::new(
        id,
        day,
        "same",
        ride(0.0, LENGTH, false, move |_| LENGTH / secs),
    )
}

/// Four attempts in date order: 600 s, a record of 590 s, 595 s, and the
/// record of 580 s that stands.
fn four_records() -> Vec<Lap> {
    vec![
        steady_lap("first", 0, 600.0),
        steady_lap("second", 1, 590.0),
        steady_lap("third", 2, 595.0),
        steady_lap("fourth", 3, 580.0),
    ]
}

/// Scenario: the record moved from 600 s to 590 s, a 595 s attempt came
/// after, and 580 s holds it now.
///
/// Expected behaviour: the previous record is the 590 s lap, with its curve
/// against the 580 s record, ten seconds behind at the end.
#[test]
fn a_direction_carries_the_lap_that_held_the_record_before() {
    let curves = curves_of(&four_records(), None).expect("curves");
    let forward = curves.forward.as_ref().expect("forward deltas");
    assert_eq!(forward.reference_activity_id, "fourth");
    let previous = forward
        .previous_record
        .as_ref()
        .expect("the record was beaten once before");
    assert_eq!(previous.activity_id, "second");
    assert_eq!(previous.activity_date, (FIRST_DAY + DAY) as f64);
    assert_eq!(previous.delta_secs, lap(forward, "second").delta_secs);
    assert_near(
        previous.end_delta_secs.expect("a whole lap"),
        10.0,
        0.5,
        "590 s against 580 s",
    );
    assert_near(previous.delta_secs[50], 5.0, 0.5, "halfway");
}

/// Scenario: the record holder was the first lap ever ridden.
///
/// Expected behaviour: no lap held the record before it.
#[test]
fn a_record_set_on_the_first_lap_has_no_previous_record() {
    let curves = curves_of(&reference_and_fading(), None).expect("curves");
    assert!(curves.forward.expect("forward").previous_record.is_none());
}

/// Scenario: a time chip keeps only the laps after the previous record.
///
/// Expected behaviour: the previous record is held whatever the range, as
/// the reference a new record is measured against.
#[test]
fn the_previous_record_is_held_outside_the_range() {
    let whole = curves_of(&four_records(), None).expect("curves");
    let ranged = in_range(&whole, FIRST_DAY + 2 * DAY, i64::MAX, None).expect("two laps in range");
    let forward = ranged.forward.expect("forward");
    assert!(forward.laps.iter().all(|lap| lap.activity_id != "second"));
    assert_eq!(forward.previous_record.expect("held").activity_id, "second");
}

/// Scenario: the screen highlights an attempt, and the athlete may have set
/// a reference of their own.
///
/// Expected behaviour: the record measured against itself says nothing, so
/// the default is the previous record when the record is highlighted, the
/// record for any other attempt, and the athlete's own reference whenever
/// one is set.
#[test]
fn the_engine_chooses_the_default_reference_for_the_highlighted_attempt() {
    let whole = curves_of(&four_records(), None).expect("curves");
    let default_for = |curves: &crate::FfiSectionLapCurves, highlight| {
        in_range(curves, FIRST_DAY, i64::MAX, highlight)
            .expect("curves")
            .forward
            .expect("forward")
            .default_reference
    };
    assert_eq!(
        default_for(&whole, Some("fourth")),
        FfiReferenceSource::PreviousRecord
    );
    assert_eq!(
        default_for(&whole, Some("third")),
        FfiReferenceSource::Record
    );
    assert_eq!(default_for(&whole, None), FfiReferenceSource::Record);

    let set = curves_of(&four_records(), Some("third")).expect("curves");
    for highlight in [Some("fourth"), Some("third"), None] {
        assert_eq!(
            default_for(&set, highlight),
            FfiReferenceSource::AthleteSet,
            "highlighting {highlight:?}"
        );
    }

    let first_record = curves_of(&reference_and_fading(), None).expect("curves");
    assert_eq!(
        default_for(&first_record, Some("steady")),
        FfiReferenceSource::Record,
        "with no previous record the record stays the reference"
    );
}

fn typical_of(laps: Vec<crate::FfiLapDelta>) -> Option<crate::FfiFloat32Array> {
    compared(
        "record".to_string(),
        FfiReferenceSource::Record,
        laps,
        Vec::new(),
        None,
        None,
    )
    .expect("laps beside the record")
    .typical_delta_secs
}

/// Scenario: six laps beside the record on a 300 m line, one a second lap
/// of the record's own activity that stops short of the end.
///
/// Expected behaviour: the typical lap at each point is the hand median of
/// the laps other than the record that reach it.
#[test]
fn a_direction_carries_the_typical_lap_at_every_point() {
    let typical = typical_of(record_and_laps(6)).expect("six laps reach a median");
    assert_floats(&typical, &[0.0, 2.5, 5.5, 5.0], "typical");
}

/// Scenario: the record runs a steady 4 m/s and an attempt fades to 3.2 m/s
/// at halfway.
///
/// Expected behaviour: each lap carries its own time over every 100 m, 25 s
/// at 4 m/s and 31.25 s at 3.2 m/s, so a split can be put against any other
/// lap's.
#[test]
fn every_lap_carries_its_own_time_per_split() {
    let curves = curves_of(&reference_and_fading(), None).expect("curves");
    let forward = curves.forward.as_ref().expect("forward");
    let steady = &lap(forward, "steady").split_secs;
    assert_eq!(steady.len(), 10);
    for (split, secs) in steady.iter().enumerate() {
        assert_near(*secs, 25.0, 1.0, &format!("steady split {split}"));
    }
    let fading = &lap(forward, "fading").split_secs;
    assert_near(fading[0], 25.0, 1.0, "fading first split");
    assert_near(fading[9], 31.25, 1.0, "fading last split");
}
