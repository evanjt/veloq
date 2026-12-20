//! One section record across the section page: the scatter's ring, the stats
//! row's trophy, the calendar's trophy and the lap list's mark all name the
//! same lap, or none of them names one.
//!
//! The record is the eligible lap with the shortest time, on its float time,
//! when it strictly beats every eligible lap of another activity. A second lap
//! of the same outing is not a rival.

use crate::persistence::fitness::performances::laps;

const SECTION_M: f64 = 1000.0;

fn lap(activity: &str, start: u32, time: f64, coverage: f64) -> crate::SectionLap {
    crate::SectionLap {
        id: format!("{activity}-{start}"),
        activity_id: activity.to_string(),
        time,
        pace: SECTION_M / time,
        distance: SECTION_M * coverage,
        direction: "same".to_string(),
        start_index: start,
        end_index: start + 10,
        avg_hr: None,
        avg_power: None,
        coverage: Some(coverage),
        excluded: false,
        outside_distance_band: false,
        match_percentage: None,
        is_record: false,
        estimated: false,
        vam_m_per_h: None,
        vertical_w_per_kg: None,
    }
}

fn outing(
    activity: &str,
    age_days: i64,
    laps: Vec<crate::SectionLap>,
) -> crate::SectionPerformanceRecord {
    let first = laps[0].clone();
    crate::SectionPerformanceRecord {
        avg_pace_text: None,
        best_pace_text: None,
        activity_id: activity.to_string(),
        activity_name: activity.to_string(),
        activity_date: crate::WholeNumber(chrono::Utc::now().timestamp() - age_days * 86_400),
        lap_count: laps.len() as u32,
        laps,
        best_time: first.time,
        best_pace: first.pace,
        best_forward_time: Some(first.time),
        best_reverse_time: None,
        best_estimated: false,
        avg_time: first.time,
        avg_pace: first.pace,
        direction: "same".to_string(),
        section_distance: SECTION_M,
    }
}

fn detail(records: Vec<crate::SectionPerformanceRecord>) -> crate::FfiSectionPerformanceData {
    let all = std::sync::Arc::new(laps::summarise(SECTION_M, records));
    super::section_detail_from(
        &[],
        Some(SECTION_M),
        None,
        0,
        None,
        crate::FfiPerformanceSubject::Section,
        None,
        true,
        |_, _| Vec::new(),
        |_| Some(std::sync::Arc::new(None)),
        |_, _, _| None,
        || None,
        |_| Vec::new(),
        |_, _, _| 0,
        |_, rows| match rows {
            laps::Rows::Included => all.clone(),
            laps::Rows::Excluded => std::sync::Arc::new(laps::empty()),
        },
    )
}

/// The lap ids the scatter rings.
fn ringed(data: &crate::FfiSectionPerformanceData) -> Vec<String> {
    data.chart_data
        .points
        .iter()
        .filter(|p| p.is_best)
        .map(|p| p.lap_id.clone())
        .collect()
}

/// The activity the calendar's overall forward trophy names.
fn calendar_holder(data: &crate::FfiSectionPerformanceData) -> Option<String> {
    data.calendar_summary
        .as_ref()
        .and_then(|c| c.forward_pr.as_ref())
        .map(|best| best.best_activity_id.clone())
}

/// The lap ids the lap list marks as the record.
fn marked(data: &crate::FfiSectionPerformanceData) -> Vec<String> {
    data.lap_records
        .iter()
        .flat_map(|r| &r.laps)
        .filter(|l| l.is_record)
        .map(|l| l.id.clone())
        .collect()
}

#[test]
fn a_fifth_of_a_second_holds_the_ring_and_the_trophy_on_the_same_lap() {
    let data = detail(vec![
        outing("quick", 20, vec![lap("quick", 0, 100.2, 1.0)]),
        outing("slow", 10, vec![lap("slow", 0, 100.4, 1.0)]),
    ]);
    assert!(data.best_forward_is_record);
    assert_eq!(ringed(&data), vec!["quick-0"]);
    assert_eq!(calendar_holder(&data).as_deref(), Some("quick"));
    assert_eq!(marked(&data), vec!["quick-0"]);
}

#[test]
fn two_tied_laps_of_one_outing_hold_the_record_against_another_outing() {
    let data = detail(vec![
        outing(
            "double",
            20,
            vec![lap("double", 0, 90.0, 1.0), lap("double", 50, 90.0, 1.0)],
        ),
        outing("single", 10, vec![lap("single", 0, 100.0, 1.0)]),
    ]);
    assert!(data.best_forward_is_record);
    assert!(data.performances.best_forward_is_pr);
    assert_eq!(ringed(&data), vec!["double-0"]);
    assert_eq!(calendar_holder(&data).as_deref(), Some("double"));
    assert_eq!(marked(&data), vec!["double-0"]);
}

#[test]
fn a_lone_outing_is_a_record_on_no_surface() {
    let data = detail(vec![outing(
        "alone",
        10,
        vec![lap("alone", 0, 90.0, 1.0), lap("alone", 50, 95.0, 1.0)],
    )]);
    assert!(!data.best_forward_is_record);
    assert!(ringed(&data).is_empty());
    assert_eq!(calendar_holder(&data), None);
    assert!(marked(&data).is_empty());
}

#[test]
fn a_tie_between_two_outings_is_a_record_on_no_surface() {
    let data = detail(vec![
        outing("first", 30, vec![lap("first", 0, 90.0, 1.0)]),
        outing("second", 20, vec![lap("second", 0, 90.0, 1.0)]),
        outing("third", 10, vec![lap("third", 0, 100.0, 1.0)]),
    ]);
    assert!(!data.best_forward_is_record);
    assert!(ringed(&data).is_empty());
    assert_eq!(calendar_holder(&data), None);
    assert!(marked(&data).is_empty());
}

#[test]
fn a_lap_covering_part_of_the_section_is_neither_the_record_nor_its_rival() {
    let data = detail(vec![
        outing(
            "mixed",
            20,
            vec![lap("mixed", 0, 40.0, 0.5), lap("mixed", 50, 95.0, 1.0)],
        ),
        outing("other", 10, vec![lap("other", 0, 100.0, 1.0)]),
    ]);
    assert!(data.best_forward_is_record);
    assert_eq!(ringed(&data), vec!["mixed-50"]);
    assert_eq!(calendar_holder(&data).as_deref(), Some("mixed"));
    assert_eq!(marked(&data), vec!["mixed-50"]);
}

fn reversed(mut outing: crate::SectionPerformanceRecord) -> crate::SectionPerformanceRecord {
    for lap in &mut outing.laps {
        lap.direction = "reverse".to_string();
    }
    outing.direction = "reverse".to_string();
    outing.best_reverse_time = outing.best_forward_time.take();
    outing
}

/// Scenario: a section ridden both ways, the reverse laps quicker than the
/// forward ones.
///
/// Expected behaviour: the header's line for each direction carries that
/// direction's own best and average, so the reverse best is stated even
/// though the forward one leads, and each best is the lap the scatter rings.
#[test]
fn each_direction_line_states_its_own_best_and_average() {
    let data = detail(vec![
        outing("climb-a", 40, vec![lap("climb-a", 0, 300.0, 1.0)]),
        outing("climb-b", 30, vec![lap("climb-b", 0, 280.0, 1.0)]),
        reversed(outing(
            "descent-a",
            20,
            vec![lap("descent-a", 0, 270.0, 1.0)],
        )),
        reversed(outing(
            "descent-b",
            10,
            vec![lap("descent-b", 0, 250.0, 1.0)],
        )),
    ]);

    let forward = data.forward_line.as_ref().expect("a forward line");
    assert_eq!(forward.best_time_secs, 280.0);
    assert_eq!(forward.avg_time_secs, Some(290.0));
    assert!(forward.best_is_record);
    assert!(!forward.best_estimated);

    let reverse = data.reverse_line.as_ref().expect("a reverse line");
    assert_eq!(reverse.best_time_secs, 250.0);
    assert_eq!(reverse.avg_time_secs, Some(260.0));
    assert!(reverse.best_is_record);
    assert_eq!(ringed(&data), vec!["climb-b-0", "descent-b-0"]);
}

/// Scenario: a section only ever ridden forward, and one only ridden in
/// reverse.
///
/// Expected behaviour: the direction never ridden has no line, and the one
/// ridden has its own; a lone outing's best is no record.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_direction_never_ridden_has_no_line() {
    let forward_only = detail(vec![outing("solo", 10, vec![lap("solo", 0, 200.0, 1.0)])]);
    let forward = forward_only.forward_line.as_ref().expect("a forward line");
    assert_eq!(forward.best_time_secs, 200.0);
    assert!(!forward.best_is_record);
    assert!(forward_only.reverse_line.is_none());

    let reverse_only = detail(vec![reversed(outing(
        "back",
        10,
        vec![lap("back", 0, 210.0, 1.0)],
    ))]);
    assert!(reverse_only.forward_line.is_none());
    assert_eq!(
        reverse_only.reverse_line.as_ref().map(|l| l.best_time_secs),
        Some(210.0)
    );

    let none = detail(Vec::new());
    assert!(none.forward_line.is_none() && none.reverse_line.is_none());
}

fn forward_efforts(times: &[(&str, i64, f64)]) -> crate::FfiSectionPerformanceData {
    detail(
        times
            .iter()
            .map(|&(activity, age_days, time)| {
                outing(activity, age_days, vec![lap(activity, 0, time, 1.0)])
            })
            .collect(),
    )
}

fn rank_of(data: &crate::FfiSectionPerformanceData, activity: &str) -> Option<u32> {
    data.chart_data
        .points
        .iter()
        .find(|p| p.activity_id == activity)
        .and_then(|p| p.rank)
}

fn date_of(data: &crate::FfiSectionPerformanceData, activity: &str) -> f64 {
    data.chart_data
        .points
        .iter()
        .find(|p| p.activity_id == activity)
        .map(|p| p.activity_date)
        .unwrap()
}

#[test]
fn six_efforts_rank_by_time_and_state_the_rankers_improvement() {
    let mut efforts = vec![
        outing("first", 60, vec![lap("first", 0, 120.0, 1.0)]),
        outing("second", 50, vec![lap("second", 0, 110.0, 1.0)]),
        outing("third", 40, vec![lap("third", 0, 100.0, 1.0)]),
        outing("fourth", 30, vec![lap("fourth", 0, 105.0, 1.0)]),
        outing("fifth", 20, vec![lap("fifth", 0, 95.0, 1.0)]),
        outing("sixth", 10, vec![lap("sixth", 0, 100.6, 1.0)]),
    ];
    efforts[4].laps[0].avg_hr = Some(162.0);
    efforts[4].laps[0].avg_power = Some(240.0);
    let dated: Vec<(i64, f64)> = efforts
        .iter()
        .map(|e| (e.activity_date.0, e.laps[0].time))
        .collect();
    let data = detail(efforts);

    let best = &data.best_efforts.forward;
    let order: Vec<(&str, u32)> = best
        .iter()
        .map(|e| (e.activity_id.as_str(), e.rank))
        .collect();
    assert_eq!(
        order,
        vec![
            ("fifth", 1),
            ("third", 2),
            ("sixth", 3),
            ("fourth", 4),
            ("second", 5)
        ]
    );
    assert_eq!(best[0].lap_id, "fifth-0");
    assert_eq!(best[0].time_secs, 95.0);
    assert_eq!(best[0].avg_hr, Some(162.0));
    assert_eq!(best[0].avg_power, Some(240.0));
    assert_eq!(best[1].avg_hr, None);
    assert_eq!(best[2].time_secs, 100.6);
    assert_eq!(
        best.iter().map(|e| e.is_record).collect::<Vec<_>>(),
        vec![true, false, false, false, false]
    );
    assert_eq!(rank_of(&data, "first"), Some(6));
    assert_eq!(rank_of(&data, "fifth"), Some(1));
    assert!(data.best_efforts.reverse.is_empty());

    let progress = data.progress.forward.as_ref().expect("forward efforts");
    let (change, basis) = crate::persistence::sections::ranking::pooled::ranked_improvement(&dated);
    assert_eq!(progress.effort_count, 6);
    assert_eq!(progress.improvement_change, change);
    assert_eq!(progress.improvement_basis, basis);
    assert_eq!(basis, Some(crate::FfiImprovementBasis::MedianOfThree));
    assert!((change.unwrap() - (110.0 - 100.6) / 110.0).abs() < 1e-9);
    assert_eq!(progress.record_falls, 3);
    assert_eq!(progress.latest_record_fall, Some(date_of(&data, "fifth")));
    assert_eq!(data.progress.reverse, None);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn equal_times_rank_the_older_effort_first() {
    let data = forward_efforts(&[
        ("slow", 30, 120.0),
        ("older", 20, 100.0),
        ("newer", 10, 100.0),
    ]);
    assert_eq!(rank_of(&data, "older"), Some(1));
    assert_eq!(rank_of(&data, "newer"), Some(2));
    assert_eq!(rank_of(&data, "slow"), Some(3));
    let order: Vec<&str> = data
        .best_efforts
        .forward
        .iter()
        .map(|e| e.activity_id.as_str())
        .collect();
    assert_eq!(order, vec!["older", "newer", "slow"]);
    // A tie at the top holds no record, so neither is marked and the record
    // has no progression to have fallen along.
    assert!(data.best_efforts.forward.iter().all(|e| !e.is_record));
    let progress = data.progress.forward.as_ref().expect("forward efforts");
    assert_eq!(
        progress.improvement_basis,
        Some(crate::FfiImprovementBasis::FirstToLast)
    );
    assert_eq!(progress.record_falls, 0);
    assert_eq!(progress.latest_record_fall, None);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn two_efforts_carry_no_improvement_rather_than_zero() {
    let data = forward_efforts(&[("earlier", 20, 110.0), ("later", 10, 100.0)]);
    let progress = data.progress.forward.as_ref().expect("forward efforts");
    assert_eq!(progress.effort_count, 2);
    assert_eq!(progress.improvement_change, None);
    assert_eq!(progress.improvement_basis, None);
    assert_eq!(progress.record_falls, 1);
    assert_eq!(progress.latest_record_fall, Some(date_of(&data, "later")));
}

#[test]
fn a_first_record_falls_from_nothing() {
    let data = forward_efforts(&[("first", 20, 100.0), ("slower", 10, 110.0)]);
    let progress = data.progress.forward.as_ref().expect("forward efforts");
    assert_eq!(progress.record_falls, 0);
    assert_eq!(progress.latest_record_fall, None);
}
