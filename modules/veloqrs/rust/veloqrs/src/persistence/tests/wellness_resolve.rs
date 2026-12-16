//! Scenario: a day is held by several sources, each with some of its values.
//!
//! Expected behaviour: per group, the first source in the order that holds any
//! value of the group gives the whole group, so a form never mixes sources
//! and an HRV keeps its own method. The order is an input.

use super::{DEFAULT_CONNECTORS, DaySources, Group, Order, Source, SourceDay, resolve_day};

fn day(rows: Vec<SourceDay>) -> DaySources {
    DaySources {
        date: "2031-03-04".to_string(),
        rows,
    }
}

fn row(source: Source) -> SourceDay {
    SourceDay {
        source,
        ..SourceDay::default()
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_null_intervals_hrv_falls_to_the_next_source() {
    let mut intervals = row(Source::INTERVALS);
    intervals.resting_hr = Some(48.0);
    let mut garmin = row(Source::GARMIN);
    garmin.hrv = Some(52.0);
    let resolved = resolve_day(&day(vec![intervals, garmin]), &Order::default()).unwrap();
    assert_eq!(resolved.hrv, Some(52.0));
    assert_eq!(resolved.hrv_from, Some(Source::GARMIN));
    assert_eq!(resolved.resting_hr, Some(48.0));
    assert_eq!(resolved.resting_hr_from, Some(Source::INTERVALS));
}

#[test]
fn load_is_never_mixed_across_sources() {
    let mut intervals = row(Source::INTERVALS);
    intervals.ctl = Some(60.0);
    let mut computed = row(Source::Veloq);
    computed.ctl = Some(55.0);
    computed.atl = Some(50.0);
    let resolved = resolve_day(&day(vec![computed, intervals]), &Order::default()).unwrap();
    assert_eq!(resolved.ctl, Some(60.0));
    assert_eq!(resolved.atl, None);
    assert_eq!(resolved.load_from, Some(Source::INTERVALS));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn health_connect_rmssd_wins_over_apple_health_sdnn() {
    let mut apple = row(Source::APPLE_HEALTH);
    apple.hrv = Some(40.0);
    apple.hrv_method = Some("sdnn".to_string());
    let mut connect = row(Source::HEALTH_CONNECT);
    connect.hrv = Some(50.0);
    connect.hrv_method = Some("rmssd".to_string());
    let resolved = resolve_day(&day(vec![apple, connect]), &Order::default()).unwrap();
    assert_eq!(resolved.hrv, Some(50.0));
    assert_eq!(resolved.hrv_method.as_deref(), Some("rmssd"));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn sleep_seconds_and_score_come_from_one_source() {
    let mut garmin = row(Source::GARMIN);
    garmin.sleep_secs = Some(25_000);
    let mut apple = row(Source::APPLE_HEALTH);
    apple.sleep_secs = Some(26_000);
    apple.sleep_score = Some(80.0);
    let resolved = resolve_day(&day(vec![apple, garmin]), &Order::default()).unwrap();
    assert_eq!(resolved.sleep_secs, Some(25_000));
    assert_eq!(resolved.sleep_score, None);
    assert_eq!(resolved.sleep_from, Some(Source::GARMIN));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_computed_row_alone_gives_load_from_veloq() {
    let mut computed = row(Source::Veloq);
    computed.ctl = Some(55.0);
    computed.atl = Some(50.0);
    computed.ramp_rate = Some(1.5);
    let resolved = resolve_day(&day(vec![computed]), &Order::default()).unwrap();
    assert_eq!(resolved.ctl, Some(55.0));
    assert_eq!(resolved.ramp_rate, Some(1.5));
    assert_eq!(resolved.load_from, Some(Source::Veloq));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn no_rows_resolve_to_nothing() {
    assert!(resolve_day(&day(vec![]), &Order::default()).is_none());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn updated_at_is_the_newest_of_the_rows_used() {
    let mut intervals = row(Source::INTERVALS);
    intervals.ctl = Some(60.0);
    intervals.updated_at = 100;
    let mut garmin = row(Source::GARMIN);
    garmin.hrv = Some(52.0);
    garmin.updated_at = 300;
    let mut unused = row(Source::APPLE_HEALTH);
    unused.hrv = Some(40.0);
    unused.updated_at = 900;
    let resolved = resolve_day(&day(vec![intervals, garmin, unused]), &Order::default()).unwrap();
    assert_eq!(resolved.updated_at, 300);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_day_only_empty_rows_hold_is_as_new_as_the_newest_of_them() {
    let mut garmin = row(Source::GARMIN);
    garmin.updated_at = 300;
    let mut files = row(Source::FILES);
    files.updated_at = 500;
    let resolved = resolve_day(&day(vec![garmin, files]), &Order::default()).unwrap();
    assert_eq!(resolved.updated_at, 500);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_custom_order_changes_which_source_wins() {
    let mut garmin = row(Source::GARMIN);
    garmin.resting_hr = Some(50.0);
    let mut intervals = row(Source::INTERVALS);
    intervals.resting_hr = Some(48.0);
    let order = Order::default().with(Group::RestingHr, &[Source::GARMIN, Source::INTERVALS]);
    let resolved = resolve_day(&day(vec![intervals, garmin]), &order).unwrap();
    assert_eq!(resolved.resting_hr, Some(50.0));
    assert_eq!(resolved.resting_hr_from, Some(Source::GARMIN));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn self_report_comes_from_intervals_only() {
    let mut garmin = row(Source::GARMIN);
    garmin.soreness = Some(3);
    let resolved = resolve_day(&day(vec![garmin]), &Order::default()).unwrap();
    assert_eq!(resolved.soreness, None);
    assert_eq!(resolved.self_report_from, None);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn weight_falls_to_files_last() {
    let mut files = row(Source::FILES);
    files.weight = Some(70.0);
    files.body_fat = Some(12.0);
    let mut apple = row(Source::APPLE_HEALTH);
    apple.weight = Some(71.0);
    let resolved = resolve_day(&day(vec![files, apple]), &Order::default()).unwrap();
    assert_eq!(resolved.weight, Some(71.0));
    assert_eq!(resolved.body_fat, Some(12.0));
    assert_eq!(resolved.body_fat_from, Some(Source::FILES));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn veloq_eftp_joins_the_intervals_body_when_intervals_serves_none() {
    let mut intervals = row(Source::INTERVALS);
    intervals.raw = Some(r#"{"steps":9000}"#.to_string());
    let mut computed = row(Source::Veloq);
    computed.eftp = Some(251.6);
    let resolved = resolve_day(&day(vec![intervals, computed]), &Order::default()).unwrap();
    assert_eq!(resolved.eftp, Some(251.6));
    assert_eq!(resolved.eftp_from, Some(Source::Veloq));
    let body: serde_json::Value = serde_json::from_str(resolved.raw.as_deref().unwrap()).unwrap();
    assert_eq!(body["steps"], 9000);
    assert_eq!(body["sportInfo"][0]["eftp"], 252.0);
    assert_eq!(body["sportInfo"][0]["source"], "veloq");
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_served_cycling_eftp_keeps_the_body_and_wins() {
    let mut intervals = row(Source::INTERVALS);
    intervals.raw = Some(r#"{"sportInfo":[{"type":"Ride","eftp":240.0}]}"#.to_string());
    let mut computed = row(Source::Veloq);
    computed.eftp = Some(251.6);
    let resolved = resolve_day(&day(vec![intervals, computed]), &Order::default()).unwrap();
    assert_eq!(resolved.eftp, Some(240.0));
    assert_eq!(resolved.eftp_from, Some(Source::INTERVALS));
    let body: serde_json::Value = serde_json::from_str(resolved.raw.as_deref().unwrap()).unwrap();
    assert_eq!(body["sportInfo"].as_array().unwrap().len(), 1);
}

fn hrv_and_resting_hr_day() -> DaySources {
    let mut intervals = row(Source::INTERVALS);
    intervals.hrv = Some(60.0);
    intervals.resting_hr = Some(48.0);
    let mut garmin = row(Source::GARMIN);
    garmin.hrv = Some(52.0);
    garmin.resting_hr = Some(50.0);
    day(vec![intervals, garmin])
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_connector_order_decides_each_figure_both_sources_serve() {
    let day = hrv_and_resting_hr_day();
    let garmin_first = Order::from_connectors(&[Source::GARMIN, Source::INTERVALS], None);
    let resolved = resolve_day(&day, &garmin_first).unwrap();
    assert_eq!(resolved.hrv_from, Some(Source::GARMIN));
    assert_eq!(resolved.resting_hr, Some(50.0));
    assert_eq!(resolved.resting_hr_from, Some(Source::GARMIN));

    let restored = Order::from_connectors(&[Source::INTERVALS, Source::GARMIN], None);
    let resolved = resolve_day(&day, &restored).unwrap();
    assert_eq!(resolved.hrv_from, Some(Source::INTERVALS));
    assert_eq!(resolved.resting_hr_from, Some(Source::INTERVALS));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_default_connector_order_resolves_as_the_default_precedence() {
    let day = hrv_and_resting_hr_day();
    let by_default = resolve_day(&day, &Order::default()).unwrap();
    let by_connectors =
        resolve_day(&day, &Order::from_connectors(&DEFAULT_CONNECTORS, None)).unwrap();
    assert_eq!(by_default, by_connectors);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn veloq_stays_last_whatever_the_order() {
    let mut intervals = row(Source::INTERVALS);
    intervals.ctl = Some(60.0);
    let mut computed = row(Source::Veloq);
    computed.ctl = Some(55.0);
    let order = Order::from_connectors(&[Source::FILES, Source::GARMIN, Source::INTERVALS], None);
    let resolved = resolve_day(&day(vec![computed, intervals]), &order).unwrap();
    assert_eq!(resolved.load_from, Some(Source::INTERVALS));
    for group in [Group::Load, Group::Eftp] {
        assert_eq!(order.of(group).last(), Some(&Source::Veloq));
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_connector_missing_from_the_order_is_tried_after_the_listed_ones() {
    let order = Order::from_connectors(&[Source::APPLE_HEALTH], None);
    assert_eq!(
        order.of(Group::Hrv),
        [
            Source::APPLE_HEALTH,
            Source::INTERVALS,
            Source::GARMIN,
            Source::HEALTH_CONNECT
        ]
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn exclusive_takes_wellness_from_that_connector_only() {
    let mut garmin_only_steps = row(Source::GARMIN);
    garmin_only_steps.steps = Some(8000.0);
    let mut intervals = row(Source::INTERVALS);
    intervals.hrv = Some(60.0);
    intervals.steps = Some(9000.0);
    intervals.soreness = Some(2);
    let exclusive = Order::from_connectors(&DEFAULT_CONNECTORS, Some(Source::GARMIN));

    let resolved =
        resolve_day(&day(vec![intervals.clone(), garmin_only_steps]), &exclusive).unwrap();
    assert_eq!(resolved.steps, Some(8000.0));
    assert_eq!(resolved.hrv, None);
    assert_eq!(resolved.soreness, None);

    let resolved = resolve_day(&day(vec![intervals.clone()]), &exclusive).unwrap();
    assert_eq!(resolved.steps, None);
    assert_eq!(resolved.hrv_from, None);

    let back = resolve_day(
        &day(vec![intervals]),
        &Order::from_connectors(&DEFAULT_CONNECTORS, None),
    )
    .unwrap();
    assert_eq!(back.steps, Some(9000.0));
    assert_eq!(back.hrv, Some(60.0));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn exclusive_keeps_veloqs_own_figures() {
    let mut computed = row(Source::Veloq);
    computed.ctl = Some(55.0);
    let exclusive = Order::from_connectors(&DEFAULT_CONNECTORS, Some(Source::GARMIN));
    let resolved = resolve_day(&day(vec![computed]), &exclusive).unwrap();
    assert_eq!(resolved.ctl, Some(55.0));
    assert_eq!(resolved.load_from, Some(Source::Veloq));
}
