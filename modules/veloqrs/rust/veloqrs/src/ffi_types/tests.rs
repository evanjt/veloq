//! The fixtures here are exhaustive struct literals on purpose: a new
//! field on a source type breaks this build, while the `From` impl would
//! keep compiling and quietly stop carrying it. Every value is distinct so
//! a transposed pair of same-typed fields fails rather than passing.
use super::*;

// A second calendar struct beside the domain one let a new field reach the
// engine and stop at the boundary, so the screen read carries the domain
// value as it is and this only compiles while that holds.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn section_performance_data_carries_the_domain_calendar_summary() {
    fn calendar_of(data: &FfiSectionPerformanceData) -> Option<&crate::CalendarSummary> {
        data.calendar_summary.as_ref()
    }
    let _ = calendar_of;
}

fn lowered_and_lifted<T>(value: T) -> T
where
    T: uniffi::Lower<crate::UniFfiTag> + uniffi::Lift<crate::UniFfiTag>,
{
    let mut buf = Vec::new();
    <T as uniffi::Lower<crate::UniFfiTag>>::write(value, &mut buf);
    let mut bytes = buf.as_slice();
    let lifted = <T as uniffi::Lift<crate::UniFfiTag>>::try_read(&mut bytes).expect("lift");
    assert!(
        bytes.is_empty(),
        "the lift left {} bytes unread",
        bytes.len()
    );
    lifted
}

// The track point and the bounding box cross the boundary as the matcher's
// own types, so a field the matcher gains cannot be dropped by a copy.
#[test]
fn matcher_point_and_bounds_cross_the_boundary_unchanged() {
    let bare = crate::GpsPoint::new(46.2, 7.35);
    let raised = crate::GpsPoint::with_elevation(-33.9, 151.2, 512.5);
    assert_eq!(lowered_and_lifted(bare), bare);
    assert_eq!(lowered_and_lifted(raised), raised);
    assert_eq!(lowered_and_lifted(vec![bare, raised]), vec![bare, raised]);

    let bounds = crate::Bounds {
        min_lat: 1.0,
        max_lat: 2.0,
        min_lng: 3.0,
        max_lng: 4.0,
    };
    assert_eq!(lowered_and_lifted(bounds), bounds);
    assert_eq!(lowered_and_lifted(Some(bounds)), Some(bounds));
}

/// Bytes `value` lowers to, read back as the type the app lifts them as.
fn lowered_as<T, U>(value: T) -> U
where
    T: uniffi::Lower<crate::UniFfiTag>,
    U: uniffi::Lift<crate::UniFfiTag>,
{
    let mut buf = Vec::new();
    <T as uniffi::Lower<crate::UniFfiTag>>::write(value, &mut buf);
    let mut bytes = buf.as_slice();
    let read = <U as uniffi::Lift<crate::UniFfiTag>>::try_read(&mut bytes).expect("lift");
    assert!(bytes.is_empty(), "{} bytes left unread", bytes.len());
    read
}

// A record the domain struct carries across itself keeps its integers as
// numbers the app reads, never a bigint, and a job run keeps its job and
// outcome as the tokens the app keys its rows on.
#[test]
fn whole_numbers_and_job_tokens_cross_as_the_app_reads_them() {
    use crate::persistence::job_runs::{BackgroundJob, JobRun, RunOutcome};
    assert_eq!(
        lowered_as::<_, f64>(crate::WholeNumber(1_791_000_000_000)),
        1_791_000_000_000.0
    );
    assert_eq!(
        lowered_as::<_, Option<f64>>(direction_stats().last_activity),
        Some(1_700_000_000.0)
    );
    assert_eq!(
        lowered_as::<_, crate::WholeNumber>(27_000.9_f64),
        crate::WholeNumber(27_000)
    );
    assert_eq!(
        lowered_as::<_, crate::WholeNumber>(-0.5_f64),
        crate::WholeNumber(-1),
        "a value from the app is floored, as every export floors"
    );
    assert_eq!(
        lowered_as::<_, String>(BackgroundJob::ElevationBackfill),
        "elevationBackfill"
    );
    assert_eq!(lowered_as::<_, String>(RunOutcome::Deferred), "deferred");
    let mut unknown = Vec::new();
    <String as uniffi::Lower<crate::UniFfiTag>>::write("rebalance".to_string(), &mut unknown);
    assert!(
        <BackgroundJob as uniffi::Lift<crate::UniFfiTag>>::try_read(&mut unknown.as_slice())
            .is_err(),
        "an unknown token is refused"
    );

    let run = JobRun {
        job: BackgroundJob::StreamBackfill,
        finished_at: crate::WholeNumber(1_791_000_000_000),
        outcome: RunOutcome::Partial,
        handled: 2,
        added: 0,
        changed: 1,
        retired: 0,
        failed: 1,
    };
    assert_eq!(lowered_and_lifted(run.clone()), run);

    let lap = lowered_and_lifted(section_lap());
    assert_eq!((lap.start_index, lap.end_index), (17, 104));
    assert_eq!(lap.coverage, Some(1.0));
}

fn direction_stats() -> crate::DirectionStats {
    crate::DirectionStats {
        avg_pace_text: None,
        avg_time: Some(300.0),
        last_activity: Some(crate::WholeNumber(1700000000)),
        count: 5,
        avg_speed: Some(4.5),
        outside_band_count: 1,
    }
}

fn section_lap() -> crate::SectionLap {
    crate::SectionLap {
        id: "lap_1".to_string(),
        activity_id: "act_123".to_string(),
        time: 120.5,
        pace: 8.3,
        distance: 1000.0,
        direction: "same".to_string(),
        start_index: 17,
        end_index: 104,
        avg_hr: Some(142.0),
        avg_power: Some(250.0),
        coverage: Some(1.0),
        excluded: false,
        outside_distance_band: false,
        match_percentage: None,
        is_record: false,
        estimated: false,
    }
}

fn section_record(direction: &str, best_time: f64) -> crate::SectionPerformanceRecord {
    crate::SectionPerformanceRecord {
        avg_pace_text: None,
        best_pace_text: None,
        activity_id: format!("act_{direction}"),
        activity_name: format!("{direction} effort"),
        activity_date: crate::WholeNumber(1700000000),
        laps: vec![section_lap()],
        lap_count: 1,
        best_time,
        best_pace: 8.3,
        best_forward_time: (direction == "same").then_some(best_time),
        best_reverse_time: (direction == "reverse").then_some(best_time),
        best_estimated: false,
        avg_time: best_time + 4.0,
        avg_pace: 7.9,
        direction: direction.to_string(),
        section_distance: 1000.0,
    }
}

fn route_performance(activity_id: &str, speed: f64) -> crate::RoutePerformance {
    crate::RoutePerformance {
        activity_id: activity_id.to_string(),
        name: "Morning Ride".to_string(),
        date: crate::WholeNumber(1700000000),
        speed,
        duration: 3600,
        moving_time: 3500,
        distance: 30000.0,
        elevation_gain: 500.0,
        avg_hr: Some(145),
        avg_power: Some(200),
        is_current: false,
        direction: "same".to_string(),
        match_percentage: Some(95.5),
        outside_distance_band: false,
        is_record: false,
    }
}

fn activity_metrics() -> crate::ActivityMetrics {
    crate::ActivityMetrics {
        activity_id: "act_123".to_string(),
        name: "Morning Ride".to_string(),
        date: 1700000000,
        distance: 30000.0,
        moving_time: 3500,
        elapsed_time: 3600,
        elevation_gain: 500.0,
        avg_hr: Some(145),
        avg_power: Some(200),
        sport_type: "Ride".to_string(),
        training_load: None,
        ftp: None,
        power_zone_times: None,
        hr_zone_times: None,
    }
}

#[test]
fn activity_metrics_keeps_moving_and_elapsed_time_apart() {
    let ffi = FfiActivityMetrics::from(activity_metrics());
    assert_eq!(ffi.moving_time, 3500);
    assert_eq!(ffi.elapsed_time, 3600);
    assert_eq!(ffi.activity_id, "act_123");
    assert_eq!(ffi.name, "Morning Ride");
    assert_eq!(ffi.date, 1_700_000_000.0);
    assert_eq!(ffi.distance, 30000.0);
    assert_eq!(ffi.elevation_gain, 500.0);
    assert_eq!(ffi.avg_hr, Some(145));
    assert_eq!(ffi.avg_power, Some(200));
    assert_eq!(ffi.sport_type, "Ride");
    // The fixture carries none of the four, and the conversion must not
    // invent one.
    assert!(ffi.training_load.is_none());
    assert!(ffi.ftp.is_none());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn activity_metrics_round_trips_back_without_drift() {
    let original = activity_metrics();
    let back = crate::ActivityMetrics::from(FfiActivityMetrics::from(original.clone()));
    assert_eq!(back.activity_id, original.activity_id);
    assert_eq!(back.name, original.name);
    assert_eq!(back.date, original.date);
    assert_eq!(back.distance, original.distance);
    assert_eq!(back.moving_time, original.moving_time);
    assert_eq!(back.elapsed_time, original.elapsed_time);
    assert_eq!(back.elevation_gain, original.elevation_gain);
    assert_eq!(back.avg_hr, original.avg_hr);
    assert_eq!(back.avg_power, original.avg_power);
    assert_eq!(back.sport_type, original.sport_type);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn activity_metrics_from_the_ffi_carry_no_zone_seconds() {
    let ffi = FfiActivityMetrics {
        activity_id: "act_1".to_string(),
        name: "Ride".to_string(),
        date: 1_700_000_000.0,
        distance: 1000.0,
        moving_time: 300,
        elapsed_time: 300,
        elevation_gain: 0.0,
        avg_hr: None,
        avg_power: None,
        sport_type: "Ride".to_string(),
        training_load: Some(40.0),
        ftp: Some(250),
    };
    let row = crate::ActivityMetrics::from(ffi);
    assert_eq!(row.training_load, Some(40.0));
    assert_eq!(row.ftp, Some(250));
    assert_eq!(row.power_zone_times, None);
    assert_eq!(row.hr_zone_times, None);
}

#[test]
fn section_performance_result_keeps_its_option_slots_distinct() {
    let result = crate::SectionPerformanceResult {
        records: vec![
            section_record("same", 120.5),
            section_record("reverse", 131.0),
        ],
        best_forward_record: Some(section_record("same", 120.5)),
        best_reverse_record: Some(section_record("reverse", 131.0)),
        forward_stats: Some(crate::DirectionStats {
            avg_pace_text: None,
            avg_time: Some(300.0),
            last_activity: Some(crate::WholeNumber(1700000000)),
            count: 5,
            avg_speed: Some(4.5),
            outside_band_count: 0,
        }),
        reverse_stats: Some(crate::DirectionStats {
            avg_pace_text: None,
            avg_time: Some(410.0),
            last_activity: Some(crate::WholeNumber(1690000000)),
            count: 2,
            avg_speed: Some(3.1),
            outside_band_count: 0,
        }),
    };

    let ffi = FfiSectionPerformanceResult::from(result);
    assert_eq!(ffi.records.len(), 2);
    assert_eq!(ffi.records[0].direction, "same");
    assert_eq!(ffi.records[1].direction, "reverse");
    // Crossing these three slots would show the wrong PR per direction.
    assert_eq!(ffi.best_forward_record.as_ref().unwrap().best_time, 120.5);
    assert_eq!(ffi.best_reverse_record.as_ref().unwrap().best_time, 131.0);
    assert_eq!(ffi.forward_stats.as_ref().unwrap().count, 5);
    assert_eq!(ffi.reverse_stats.as_ref().unwrap().count, 2);
    assert_eq!(ffi.forward_stats.as_ref().unwrap().outside_band_count, 0);
}

#[test]
fn route_performance_result_keeps_its_option_slots_distinct() {
    let result = crate::RoutePerformanceResult {
        performances: vec![
            route_performance("act_1", 7.0),
            route_performance("act_2", 8.5),
        ],
        activity_metrics: vec![activity_metrics()],
        best: Some(route_performance("act_best", 9.9)),
        best_forward: Some(route_performance("act_fwd", 8.5)),
        best_reverse: Some(route_performance("act_rev", 6.2)),
        current_direction_best: Some(route_performance("act_current_dir", 6.1)),
        forward_stats: Some(crate::DirectionStats {
            avg_pace_text: None,
            avg_time: Some(300.0),
            last_activity: Some(crate::WholeNumber(1700000000)),
            count: 5,
            avg_speed: Some(4.5),
            outside_band_count: 1,
        }),
        reverse_stats: Some(crate::DirectionStats {
            avg_pace_text: None,
            avg_time: Some(410.0),
            last_activity: Some(crate::WholeNumber(1690000000)),
            count: 2,
            avg_speed: Some(3.1),
            outside_band_count: 2,
        }),
        current_rank: Some(3),
        attempt_count: 2,
        percentile_rank: Some(50.0),
    };

    let ffi = FfiRoutePerformanceResult::from(result);
    assert_eq!(ffi.performances.len(), 2);
    assert_eq!(ffi.performances[0].activity_id, "act_1");
    assert_eq!(ffi.performances[1].activity_id, "act_2");
    assert_eq!(ffi.activity_metrics.len(), 1);
    assert_eq!(ffi.activity_metrics[0].moving_time, 3500);
    assert_eq!(ffi.best.as_ref().unwrap().activity_id, "act_best");
    assert_eq!(ffi.attempt_count, 2);
    assert_eq!(ffi.percentile_rank, Some(50.0));
    assert_eq!(ffi.best_forward.as_ref().unwrap().activity_id, "act_fwd");
    assert_eq!(ffi.best_reverse.as_ref().unwrap().activity_id, "act_rev");
    assert_eq!(
        ffi.current_direction_best.as_ref().unwrap().activity_id,
        "act_current_dir"
    );
    assert_eq!(ffi.forward_stats.as_ref().unwrap().count, 5);
    assert_eq!(ffi.reverse_stats.as_ref().unwrap().count, 2);
    assert_eq!(ffi.forward_stats.as_ref().unwrap().outside_band_count, 1);
    assert_eq!(ffi.reverse_stats.as_ref().unwrap().outside_band_count, 2);
    assert_eq!(ffi.current_rank, Some(3));
}

fn section_fixture(section_type: crate::sections::SectionType) -> crate::sections::Section {
    crate::sections::Section {
        id: "section_123".to_string(),
        section_type,
        name: Some("Test Section".to_string()),
        sport_type: "Ride".to_string(),
        polyline: vec![
            tracematch::GpsPoint::new(40.0, -74.0),
            tracematch::GpsPoint::new(40.1, -73.9),
        ],
        distance_meters: 1500.0,
        representative_activity_id: Some("act_rep".to_string()),
        representative_range: None,
        representative_reversed: false,
        activity_ids: vec!["act_123".to_string(), "act_456".to_string()],
        visit_count: 5,
        confidence: Some(0.95),
        observation_count: Some(10),
        average_spread: Some(15.0),
        point_density: Some(vec![4, 6]),
        scale: Some("medium".to_string()),
        is_user_defined: true,
        stability: Some(0.85),
        elevation_gain_m: Some(120.5),
        avg_grade_percent: Some(4.2),
        elevation_loss_m: Some(8.0),
        max_grade_percent: Some(7.5),
        straightness: Some(0.91),
        klass: Some("climb".to_string()),
        is_lift: false,
        rank_score: Some(0.7),
        sport_rank_score: Some(0.8),
        version: Some(3),
        updated_at: Some("2024-06-01T00:00:00Z".to_string()),
        created_at: "2024-01-01T00:00:00Z".to_string(),
        route_ids: Some(vec!["route_1".to_string()]),
        source_activity_id: Some("act_src".to_string()),
        start_index: Some(11),
        end_index: Some(97),
        disabled: true,
        superseded_by: Some("section_999".to_string()),
        sport_types: vec!["Ride".to_string(), "Run".to_string()],
    }
}

#[test]
fn section_carries_every_field() {
    let ffi = FfiSection::from(section_fixture(crate::sections::SectionType::Custom));
    assert_eq!(ffi.id, "section_123");
    assert_eq!(ffi.section_type, "custom");
    assert_eq!(ffi.name, Some("Test Section".to_string()));
    assert_eq!(ffi.sport_types, vec!["Ride", "Run"]);
    assert_eq!(ffi.distance_meters, 1500.0);
    assert_eq!(
        ffi.representative_activity_id,
        Some("act_rep".to_string()),
        "representative and source activity ids must not be crossed"
    );
    assert_eq!(ffi.source_activity_id, Some("act_src".to_string()));
    assert_eq!(ffi.activity_ids, vec!["act_123", "act_456"]);
    assert_eq!(ffi.visit_count, 5);
    assert_eq!(ffi.confidence, Some(0.95));
    assert_eq!(ffi.observation_count, Some(10));
    assert_eq!(ffi.average_spread, Some(15.0));
    assert_eq!(ffi.point_density, Some(vec![4, 6]));
    assert_eq!(ffi.scale, Some("medium".to_string()));
    assert!(ffi.is_user_defined);
    assert_eq!(ffi.stability, Some(0.85));
    assert_eq!(ffi.elevation_gain_m, Some(120.5));
    assert_eq!(ffi.avg_grade_percent, Some(4.2));
    assert_eq!(ffi.version, Some(3));
    assert_eq!(ffi.updated_at, Some("2024-06-01T00:00:00Z".to_string()));
    assert_eq!(ffi.created_at, "2024-01-01T00:00:00Z");
    assert_eq!(ffi.route_ids, Some(vec!["route_1".to_string()]));
    assert_eq!(ffi.start_index, Some(11));
    assert_eq!(ffi.end_index, Some(97));
    assert!(ffi.disabled);
    assert_eq!(ffi.superseded_by, Some("section_999".to_string()));

    // The polyline survives the track encoding in order, not just
    // in count: a reversed or truncated encode draws the wrong overlay.
    let decoded = crate::persistence::codec::decode_polyline(&ffi.encoded_polyline).unwrap();
    assert_eq!(decoded.len(), 2);
    assert!((decoded[0].latitude - 40.0).abs() < 1e-5);
    assert!((decoded[0].longitude + 74.0).abs() < 1e-5);
    assert!((decoded[1].latitude - 40.1).abs() < 1e-5);
    assert!((decoded[1].longitude + 73.9).abs() < 1e-5);
}

fn frequent_section_fixture() -> tracematch::FrequentSection {
    tracematch::FrequentSection {
        id: "section_777".to_string(),
        name: Some("Catalogue Section".to_string()),
        sport_type: "Run".to_string(),
        polyline: vec![
            tracematch::GpsPoint::new(40.0, -74.0),
            tracematch::GpsPoint::new(40.1, -73.9),
        ],
        representative_activity_id: "act_rep".to_string(),
        representative_range: None,
        representative_reversed: false,
        activity_ids: vec!["act_1".to_string(), "act_2".to_string()],
        activity_portions: vec![tracematch::SectionPortion {
            activity_id: "act_1".to_string(),
            start_index: 4,
            end_index: 40,
            distance_meters: 900.0,
            direction: tracematch::Direction::Same,
        }],
        visit_count: 6,
        distance_meters: 950.0,
        activity_traces: std::collections::HashMap::new(),
        confidence: 0.75,
        observation_count: 8,
        average_spread: 12.0,
        point_density: vec![3, 5],
        scale: None,
        is_user_defined: true,
        stability: 0.6,
        elevation_gain_m: Some(30.0),
        avg_grade_percent: Some(3.0),
        enrichment: Default::default(),
        rank: None,
        version: 4,
        updated_at: Some("2024-06-01T00:00:00Z".to_string()),
        created_at: Some("2024-01-01T00:00:00Z".to_string()),
    }
}

/// The catalogue and the database reach TypeScript as the same record, so
/// the conversion there does not have to sniff which fields are present.
#[test]
fn a_catalogue_section_reaches_ffi_as_the_one_section_record() {
    let ffi = FfiSection::from(&frequent_section_fixture());

    assert_eq!(ffi.id, "section_777");
    assert_eq!(ffi.section_type, "auto");
    assert_eq!(ffi.name, Some("Catalogue Section".to_string()));
    assert!(
        ffi.sport_types.is_empty(),
        "the catalogue holds no outings' sports, and its label is not one"
    );
    assert_eq!(ffi.distance_meters, 950.0);
    assert_eq!(
        ffi.representative_activity_id,
        Some("act_rep".to_string()),
        "the catalogue's non-optional id must not arrive as None"
    );
    assert_eq!(ffi.activity_ids, vec!["act_1", "act_2"]);
    assert_eq!(ffi.visit_count, 6);
    assert_eq!(ffi.confidence, Some(0.75));
    assert_eq!(ffi.observation_count, Some(8));
    assert_eq!(ffi.average_spread, Some(12.0));
    assert_eq!(ffi.point_density, Some(vec![3, 5]));
    assert!(ffi.is_user_defined);
    assert_eq!(ffi.stability, Some(0.6));
    assert_eq!(ffi.elevation_gain_m, Some(30.0));
    assert_eq!(ffi.avg_grade_percent, Some(3.0));
    assert_eq!(ffi.version, Some(4));
    assert_eq!(ffi.updated_at, Some("2024-06-01T00:00:00Z".to_string()));
    assert_eq!(ffi.created_at, "2024-01-01T00:00:00Z");

    assert_eq!(ffi.activity_portions.len(), 1);
    assert_eq!(ffi.activity_portions[0].activity_id, "act_1");
    assert_eq!(ffi.activity_portions[0].start_index, 4);
    assert_eq!(ffi.activity_portions[0].end_index, 40);

    // Only visible sections reach this path, and the catalogue carries no
    // custom-section fields at all.
    assert!(!ffi.disabled);
    assert_eq!(ffi.superseded_by, None);
    assert_eq!(ffi.source_activity_id, None);
    assert_eq!(ffi.start_index, None);
    assert_eq!(ffi.end_index, None);

    let decoded = crate::persistence::codec::decode_polyline(&ffi.encoded_polyline).unwrap();
    assert_eq!(decoded.len(), 2);
    assert!((decoded[0].latitude - 40.0).abs() < 1e-5);
    assert!((decoded[1].longitude + 73.9).abs() < 1e-5);
}

/// `created_at` is optional in the catalogue and required on the record.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_catalogue_section_without_a_created_at_reaches_ffi_empty() {
    let ffi = FfiSection::from(&tracematch::FrequentSection {
        created_at: None,
        ..frequent_section_fixture()
    });
    assert_eq!(ffi.created_at, "");
}

/// A database section has no portions, and an empty list is the answer
/// rather than a missing field.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_database_section_reaches_ffi_with_no_portions() {
    let ffi = FfiSection::from(section_fixture(crate::sections::SectionType::Auto));
    assert!(ffi.activity_portions.is_empty());
}

#[test]
fn section_type_reaches_ffi_as_its_own_tag() {
    // A conversion that hardcoded either tag would still satisfy the
    // single-variant test above.
    let auto = FfiSection::from(section_fixture(crate::sections::SectionType::Auto));
    assert_eq!(auto.section_type, "auto");
    let custom = FfiSection::from(section_fixture(crate::sections::SectionType::Custom));
    assert_eq!(custom.section_type, "custom");
}

#[test]
fn an_integer_off_the_wire_is_floored() {
    assert_eq!(int_from_wire(1_768_435_200.0), 1_768_435_200);
    assert_eq!(int_from_wire(1_768_435_200.9), 1_768_435_200);
    assert_eq!(int_from_wire(-0.5), -1);
    assert_eq!(
        int_from_wire(9_007_199_254_740_992.0),
        9_007_199_254_740_992
    );
    assert_eq!(int_from_wire(f64::NAN), 0);
    assert_eq!(int_from_wire(f64::INFINITY), i64::MAX);
}

#[test]
fn an_unsigned_integer_off_the_wire_is_floored_and_never_negative() {
    assert_eq!(uint_from_wire(42.0), 42);
    assert_eq!(uint_from_wire(42.7), 42);
    assert_eq!(uint_from_wire(-1.0), 0);
    assert_eq!(uint_from_wire(f64::NAN), 0);
    assert_eq!(
        uint_from_wire(9_007_199_254_740_992.0),
        9_007_199_254_740_992
    );
}
