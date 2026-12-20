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

/// Three uploads of one ride share a start second and an equal best time. The
/// best named and the record order read back must be the same for every order
/// the records were collected in.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn test_summarise_names_the_same_best_whatever_order_equal_dates_arrive_in() {
    let base = [
        named("upload_c", 7, 1558.0, 870.0),
        named("upload_a", 7, 1558.0, 870.0),
        named("upload_b", 7, 1558.0, 870.0),
    ];
    let orders: [[usize; 3]; 6] = [
        [0, 1, 2],
        [0, 2, 1],
        [1, 0, 2],
        [1, 2, 0],
        [2, 0, 1],
        [2, 1, 0],
    ];
    let outcomes: Vec<(Option<String>, Vec<String>)> = orders
        .iter()
        .map(|order| {
            let records: Vec<SectionPerformanceRecord> =
                order.iter().map(|&i| base[i].clone()).collect();
            let result = summarise(1837.0, records);
            let best = result
                .best_forward_record
                .as_ref()
                .map(|r| r.activity_id.clone());
            let read = result
                .records
                .iter()
                .map(|r| r.activity_id.clone())
                .collect();
            (best, read)
        })
        .collect();
    assert_eq!(
        outcomes[0],
        (
            Some("upload_a".to_string()),
            vec![
                "upload_a".to_string(),
                "upload_b".to_string(),
                "upload_c".to_string()
            ]
        )
    );
    for outcome in &outcomes[1..] {
        assert_eq!(outcome, &outcomes[0]);
    }
}

/// Two uploads share a start second and differ in time. The progression steps
/// are read in record order, so the step list must not depend on the order the
/// records were collected in.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn test_record_progression_reads_equal_dates_in_one_order() {
    let slower = named("upload_a", 7, 1558.0, 900.0);
    let faster = named("upload_b", 7, 1558.0, 870.0);
    let steps = |records: Vec<SectionPerformanceRecord>| -> Vec<String> {
        let result: SectionPerformanceResult = summarise(1837.0, records);
        crate::persistence::records::section_record_progression(&result, false)
            .into_iter()
            .map(|step| step.activity_id)
            .collect()
    };
    let forward = steps(vec![slower.clone(), faster.clone()]);
    let reverse = steps(vec![faster, slower]);
    assert_eq!(forward, reverse);
    assert_eq!(forward, ["upload_a", "upload_b"]);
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
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn test_record_progression_skips_a_gain_inside_the_tolerance() {
    let records = vec![
        named("upload_a", 1, 1558.0, 300.000),
        named("upload_b", 2, 1558.0, 299.995),
        named("upload_c", 3, 1558.0, 290.0),
    ];
    let result: SectionPerformanceResult = summarise(1837.0, records);
    let ids: Vec<String> = crate::persistence::records::section_record_progression(&result, false)
        .into_iter()
        .map(|step| step.activity_id)
        .collect();
    assert_eq!(ids, ["upload_a", "upload_c"]);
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
