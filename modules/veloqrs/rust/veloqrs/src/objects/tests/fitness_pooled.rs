//! The stats, fitness and wellness reads, taken while a writer holds the
//! engine. Each is committed rows and nothing the engine keeps in memory, so a
//! sync page mid-transaction must not hold the screen that asked.

use super::FitnessManager;
use crate::test_globals::{init_global_engine, serial_global_state};

fn wellness_row(
    date: String,
    hrv: f64,
    raw: Option<&str>,
) -> crate::persistence::wellness::WellnessRow {
    crate::persistence::wellness::WellnessRow {
        date,
        ctl: Some(50.0),
        atl: Some(60.0),
        ramp_rate: Some(1.5),
        hrv: Some(hrv),
        resting_hr: Some(48.0),
        weight: None,
        sleep_secs: None,
        sleep_score: None,
        soreness: None,
        fatigue: None,
        stress: None,
        mood: None,
        motivation: None,
        raw: raw.map(str::to_string),
    }
}

/// Scenario: Cedar Hill holds a fresh Ride record and an old VirtualRide
/// record, and the athlete's eFTP is up a quarter since the old one was set.
///
/// Expected behaviour: both insights paths offer the VirtualRide as a stale
/// opportunity and the Ride, which already carries a recent record, is not.
#[test]
fn test_insights_stale_pr_is_excluded_only_in_the_sport_of_the_recent_record() {
    let _serial = serial_global_state();
    let _tmp = init_global_engine("stale_pr_sport_exclusion.db");
    let fitness = FitnessManager::new();
    let now = chrono::Utc::now().timestamp();
    let today = chrono::Local::now().date_naive().to_string();
    let old = now - 400 * 86_400;
    crate::with_persistent_engine(|engine| {
        engine
            .db
            .execute(
                "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                                       distance_meters, disabled, version, source_activity_id)
                 VALUES ('cedar_hill', 'auto', 'Cedar Hill', 'Ride', '[]', 800.0, 0, 1, NULL)",
                [],
            )
            .expect("section");
        // (activity, sport, start, lap seconds): the newest lap in each sport
        // is its fastest, so each sport's record is its latest outing.
        let laps = [
            ("old_0", "VirtualRide", old - 2 * 86_400, 260.0),
            ("old_1", "VirtualRide", old - 86_400, 250.0),
            ("old_2", "VirtualRide", old, 240.0),
            ("new_0", "Ride", now - 5 * 86_400, 260.0),
            ("new_1", "Ride", now - 4 * 86_400, 250.0),
            ("new_2", "Ride", now - 86_400, 240.0),
        ];
        for (id, sport, date, lap) in laps {
            engine
                .db
                .execute(
                    "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng,
                                             start_date, name, distance_meters, duration_secs)
                     VALUES (?1, ?2, 46.0, 46.1, 7.0, 7.1, ?3, ?1, 1000.0, 300)",
                    rusqlite::params![id, sport, date],
                )
                .expect("activity");
            engine
                .db
                .execute(
                    "INSERT INTO activity_metrics (activity_id, name, date, distance,
                                                   moving_time, elapsed_time, elevation_gain,
                                                   sport_type)
                     VALUES (?1, ?1, ?2, 1000.0, 300, 300, 0.0, ?3)",
                    rusqlite::params![id, date, sport],
                )
                .expect("metrics");
            engine
                .db
                .execute(
                    "INSERT INTO section_activities (section_id, activity_id, direction,
                                                     start_index, end_index, distance_meters,
                                                     lap_time, lap_pace, excluded, avg_power)
                     VALUES ('cedar_hill', ?1, 'same', 0, 40, 800.0, ?2, ?3, 0, ?4)",
                    rusqlite::params![id, lap, 800.0 / lap, (id == "old_2").then_some(180.0)],
                )
                .expect("traversal");
        }
    })
    .expect("engine");
    let record_day = chrono::DateTime::from_timestamp(old, 0)
        .expect("record")
        .date_naive()
        .to_string();
    let eftp = |eftp: f64| {
        format!(
            r#"{{"sportInfo":[{{"type":"Ride","eftp":{eftp}}},{{"type":"VirtualRide","eftp":{eftp}}}]}}"#
        )
    };
    fitness
        .upsert_wellness(vec![
            wellness_row(record_day, 60.0, Some(&eftp(200.0))),
            wellness_row(today, 60.0, Some(&eftp(250.0))),
        ])
        .expect("wellness");

    let params = crate::FfiInsightsParams {
        history_limit: 20,
        current_start: (now - 7 * 86_400) as f64,
        current_end: now as f64,
        prev_start: (now - 14 * 86_400) as f64,
        prev_end: (now - 7 * 86_400) as f64,
        chronic_start: (now - 35 * 86_400) as f64,
        today_start: (now - 86_400) as f64,
        include_sections: true,
        ranked_limit: 50,
        active_window_days: 90,
        efficiency_per_sport: 5,
        efficiency_min_hr_change_bpm: 1,
        efficiency_limit: 2,
        efficiency_min_efforts: 3,
        strength_month: crate::FfiTimestampRange {
            start_ts: (now - 28 * 86_400) as f64,
            end_ts: now as f64,
        },
        strength_weeks: Vec::new(),
        wellness_oldest: "2000-01-01".to_string(),
        wellness_newest: "2100-01-01".to_string(),
        hrv_window_days: 7,
        section_change_window_days: 14,
        stale_threshold_days: 30,
        stale_min_gain_percent: 3.0,
        stale_max_opportunities: 5,
        stale_min_traversals: 1,
        recent_pr_window_days: 7,
        recent_pr_min_outings: 3,
    };
    let pooled = fitness
        .get_insights_data(params.clone())
        .expect("pooled insights");
    let engine = crate::with_persistent_engine(|e| e.insights_data(&params)).expect("engine");

    for (path, bundle) in [("pooled", pooled), ("engine", engine)] {
        assert_eq!(
            bundle
                .recent_prs
                .iter()
                .map(|pr| (pr.section_id.as_str(), pr.sport_type.as_str()))
                .collect::<Vec<_>>(),
            vec![("cedar_hill", "Ride")],
            "{path}: the fixture holds a recent Ride record"
        );
        assert_eq!(
            bundle
                .stale_pr_opportunities
                .iter()
                .map(|o| (o.section_id.as_str(), o.sport_type.as_str()))
                .collect::<Vec<_>>(),
            vec![("cedar_hill", "VirtualRide")],
            "{path}"
        );
        // The record's own day, its stored power and that power's share of
        // the eFTP held that day, which the sheet states.
        let offered = &bundle.stale_pr_opportunities[0];
        assert_eq!(offered.pr_date, old as f64, "{path}");
        assert_eq!(offered.previous_value, 200.0, "{path}");
        assert_eq!(offered.pr_power, Some(180.0), "{path}");
        assert_eq!(offered.pr_share_percent, Some(90.0), "{path}");
        let line: Vec<f64> = offered.fitness_history.iter().map(|p| p.value).collect();
        assert_eq!(line.first(), Some(&200.0), "{path}: from the first effort");
        assert_eq!(line.last(), Some(&250.0), "{path}: to now");
    }
}

/// Scenario: Cedar Hill holds a Ride record set inside the window and Elm Flat
/// one set a hundred days ago.
///
/// Expected behaviour: the sections list narrowed to recent records holds
/// exactly the sections the insights read names as recent records, a window of
/// zero narrows nothing, and the filtered count follows the narrowing.
#[test]
fn test_sections_list_recent_record_filter_matches_the_insights_records() {
    let _serial = serial_global_state();
    let _tmp = init_global_engine("recent_record_filter.db");
    let now = chrono::Utc::now().timestamp();
    crate::with_persistent_engine(|engine| {
        for (section, name) in [("cedar_hill", "Cedar Hill"), ("elm_flat", "Elm Flat")] {
            engine
                .db
                .execute(
                    "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                                           distance_meters, disabled, version, source_activity_id)
                     VALUES (?1, 'auto', ?2, 'Ride', '[]', 800.0, 0, 1, NULL)",
                    rusqlite::params![section, name],
                )
                .expect("section");
            let age_days = if section == "cedar_hill" { 5 } else { 100 };
            for (n, lap) in [(2, 260.0), (1, 250.0), (0, 240.0)] {
                let id = format!("{section}_{n}");
                let date = now - (age_days - n) * 86_400;
                engine
                    .db
                    .execute(
                        "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng,
                                                 max_lng, start_date, name, distance_meters,
                                                 duration_secs)
                         VALUES (?1, 'Ride', 46.0, 46.1, 7.0, 7.1, ?2, ?1, 1000.0, 300)",
                        rusqlite::params![id, date],
                    )
                    .expect("activity");
                engine
                    .db
                    .execute(
                        "INSERT INTO activity_metrics (activity_id, name, date, distance,
                                                       moving_time, elapsed_time, elevation_gain,
                                                       sport_type)
                         VALUES (?1, ?1, ?2, 1000.0, 300, 300, 0.0, 'Ride')",
                        rusqlite::params![id, date],
                    )
                    .expect("metrics");
                engine
                    .db
                    .execute(
                        "INSERT INTO section_activities (section_id, activity_id, direction,
                                                         start_index, end_index,
                                                         distance_meters, lap_time, lap_pace,
                                                         excluded)
                         VALUES (?1, ?2, 'same', 0, 40, 800.0, ?3, ?4, 0)",
                        rusqlite::params![section, id, lap, 800.0 / lap],
                    )
                    .expect("traversal");
            }
        }
    })
    .expect("engine");

    let read = |recent_record_days| {
        crate::with_persistent_engine(|engine| {
            let page = engine.get_routes_screen_data(crate::FfiRoutesScreenQuery {
                section_limit: 50,
                section_filters: crate::FfiSectionFilters {
                    recent_record_days,
                    recent_record_min_outings: 3,
                    ..Default::default()
                },
                ..Default::default()
            });
            let mut ids: Vec<String> = page.sections.iter().map(|s| s.id.clone()).collect();
            ids.sort();
            (ids, page.filtered_section_count)
        })
        .expect("engine")
    };

    let (all, all_count) = read(0);
    assert_eq!(all, ["cedar_hill", "elm_flat"]);
    assert_eq!(all_count, 2);

    let (recent, recent_count) = read(7);
    assert_eq!(recent, ["cedar_hill"]);
    assert_eq!(recent_count, 1);

    let params = crate::FfiInsightsParams {
        history_limit: 20,
        current_start: (now - 7 * 86_400) as f64,
        current_end: now as f64,
        prev_start: (now - 14 * 86_400) as f64,
        prev_end: (now - 7 * 86_400) as f64,
        chronic_start: (now - 35 * 86_400) as f64,
        today_start: (now - 86_400) as f64,
        include_sections: true,
        ranked_limit: 50,
        active_window_days: 90,
        efficiency_per_sport: 5,
        efficiency_min_hr_change_bpm: 1,
        efficiency_limit: 2,
        efficiency_min_efforts: 3,
        strength_month: crate::FfiTimestampRange {
            start_ts: (now - 28 * 86_400) as f64,
            end_ts: now as f64,
        },
        strength_weeks: Vec::new(),
        wellness_oldest: "2000-01-01".to_string(),
        wellness_newest: "2100-01-01".to_string(),
        hrv_window_days: 7,
        section_change_window_days: 14,
        stale_threshold_days: 30,
        stale_min_gain_percent: 3.0,
        stale_max_opportunities: 5,
        stale_min_traversals: 1,
        recent_pr_window_days: 7,
        recent_pr_min_outings: 3,
    };
    let insight: Vec<String> = crate::with_persistent_engine(|e| e.insights_data(&params))
        .expect("engine")
        .recent_prs
        .into_iter()
        .map(|pr| pr.section_id)
        .collect();
    assert_eq!(insight, recent);
}
