use super::laps::summarise;
use crate::{SectionLap, SectionPerformanceRecord, SectionPerformanceResult};

fn record(date: i64, distance: f64, time: f64) -> SectionPerformanceRecord {
    named(&format!("run_{date}"), date, distance, time)
}

fn named(activity_id: &str, date: i64, distance: f64, time: f64) -> SectionPerformanceRecord {
    let activity_id = activity_id.to_string();
    let pace = distance / time;
    SectionPerformanceRecord {
        avg_pace_text: None,
        best_pace_text: None,
        activity_id: activity_id.clone(),
        activity_name: activity_id.clone(),
        activity_date: crate::WholeNumber(date),
        laps: vec![SectionLap {
            pace_text: None,
            id: format!("{activity_id}_lap"),
            activity_id,
            time,
            pace,
            distance,
            direction: "same".to_string(),
            start_index: 0,
            end_index: 10,
            avg_hr: None,
            avg_power: None,
            coverage: Some(1.0),
            excluded: false,
            outside_distance_band: false,
            match_percentage: None,
            is_record: false,
            is_recent_record: false,
            estimated: false,
            vam_m_per_h: None,
            vertical_w_per_kg: None,
        }],
        lap_count: 1,
        best_time: time,
        best_pace: pace,
        best_forward_time: Some(time),
        best_reverse_time: None,
        best_estimated: false,
        avg_time: time,
        avg_pace: pace,
        direction: "same".to_string(),
        section_distance: 1837.0,
    }
}

#[test]
fn test_summarise_selects_shortest_complete_lap_time_for_record() {
    let result = summarise(
        1837.0,
        vec![record(1, 1951.0, 935.0), record(2, 1558.0, 870.0)],
    );
    let best = result.best_forward_record.as_ref().expect("forward best");
    assert_eq!(best.best_time, 870.0);
    assert_eq!(best.best_pace, 1558.0 / 870.0);

    let chart = crate::persistence::sections::ranking::chart_from_cutoff(&result, i64::MIN);
    let marked = chart
        .points
        .iter()
        .find(|point| point.is_best)
        .expect("record ring");
    assert_eq!(marked.activity_id, best.activity_id);
}

#[test]
fn test_direction_best_laps_selects_shortest_complete_lap_time() {
    let records = [record(1, 1951.0, 935.0), record(2, 1558.0, 870.0)];
    let laps = records
        .iter()
        .flat_map(|record| record.laps.clone())
        .collect::<Vec<_>>();
    let (forward, reverse) = super::direction_best_laps(&laps, 1837.0);
    assert_eq!(forward.expect("forward best").time, 870.0);
    assert!(reverse.is_none());
}

#[test]
fn test_record_progression_measures_the_record_against_the_best_other_outing() {
    let mut own = named("upload_a", 2, 1558.0, 100.0);
    let mut second_lap = own.laps[0].clone();
    second_lap.id = "upload_a_second".to_string();
    second_lap.time = 95.0;
    second_lap.pace = 1558.0 / 95.0;
    second_lap.start_index = 10;
    second_lap.end_index = 20;
    own.laps.push(second_lap);
    let result: SectionPerformanceResult =
        summarise(1837.0, vec![named("upload_b", 1, 1558.0, 105.0), own]);

    let steps = crate::persistence::records::section_record_progression(&result, false);
    let gains: Vec<Option<f64>> = steps.iter().map(|s| s.improvement_secs).collect();
    assert_eq!(gains, [None, Some(5.0), Some(10.0)]);
    let holder = steps.last().expect("a record step");
    assert_eq!(holder.lap_id, "upload_a_second");
    let speed_gain = holder.improvement_speed.expect("a speed gain");
    assert!((speed_gain - (1558.0 / 95.0 - 1558.0 / 105.0)).abs() < 1e-9);
    let compared = crate::persistence::records::section_record_comparison(&result, false)
        .expect("a record and a rival");
    assert_eq!(compared.rival_time - compared.lap_time, 10.0);
    assert_eq!(compared.rival_activity_id, "upload_b");
}

#[test]
fn test_record_gain_ignores_a_slower_effort_after_the_record() {
    let result: SectionPerformanceResult = summarise(
        1837.0,
        vec![
            named("upload_a", 1, 1558.0, 110.0),
            named("upload_b", 2, 1558.0, 100.0),
            named("upload_c", 3, 1558.0, 102.0),
        ],
    );
    let steps = crate::persistence::records::section_record_progression(&result, false);
    assert_eq!(
        steps.last().expect("a record step").improvement_secs,
        Some(10.0)
    );
    let compared = crate::persistence::records::section_record_comparison(&result, false)
        .expect("a record and a rival");
    assert_eq!(compared.rival_activity_id, "upload_a");
    assert_eq!(compared.rival_time, 110.0);
    let record = result.best_forward_record.as_ref().expect("forward best");
    assert_eq!(
        crate::persistence::records::section_record_rival(&result, record),
        Some(110.0)
    );
}

#[test]
fn test_record_with_only_later_efforts_has_no_gain() {
    let result: SectionPerformanceResult = summarise(
        1837.0,
        vec![
            named("upload_a", 1, 1558.0, 100.0),
            named("upload_b", 2, 1558.0, 102.0),
        ],
    );
    let steps = crate::persistence::records::section_record_progression(&result, false);
    assert_eq!(steps.last().expect("a record step").improvement_secs, None);
    assert!(crate::persistence::records::section_record_comparison(&result, false).is_none());
}

#[test]
fn test_section_standing_marks_a_record_set_on_estimated_laps_only() {
    let estimated = |activity_id: &str, date: i64, time: f64| {
        let mut record = named(activity_id, date, 1558.0, time);
        record.laps[0].estimated = true;
        record
    };
    let result: SectionPerformanceResult = summarise(
        1837.0,
        vec![
            estimated("upload_a", 1, 64.0),
            estimated("upload_b", 2, 61.4),
        ],
    );
    let standing = crate::persistence::records::section_record_comparison(&result, false)
        .expect("a record")
        .standing();
    assert!(standing.estimated);
    assert!((standing.gain - 2.6).abs() < 1e-9);
}

#[test]
fn test_section_standing_is_timed_when_a_timed_lap_holds_the_record() {
    let mut projected = named("upload_a", 1, 1558.0, 50.0);
    projected.laps[0].estimated = true;
    let result: SectionPerformanceResult = summarise(
        1837.0,
        vec![
            projected,
            named("upload_b", 2, 1558.0, 100.0),
            named("upload_c", 3, 1558.0, 90.0),
        ],
    );
    let standing = crate::persistence::records::section_record_comparison(&result, false)
        .expect("a record")
        .standing();
    assert!(!standing.estimated, "a timed lap outranks the estimate");
    assert_eq!(standing.gain, 10.0);
}
