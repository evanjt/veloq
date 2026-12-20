use super::hr_change_clears_floor;

static DETAIL_SQL: std::sync::Mutex<Vec<String>> = std::sync::Mutex::new(Vec::new());

fn record_detail_sql(sql: &str) {
    DETAIL_SQL.lock().unwrap().push(sql.to_string());
}

pub(super) fn lap_record(age_days: i64, time: f64) -> crate::SectionPerformanceRecord {
    let date = chrono::Utc::now().timestamp() - age_days * 86_400;
    crate::SectionPerformanceRecord {
        avg_pace_text: None,
        best_pace_text: None,
        activity_id: format!("act{age_days}"),
        activity_name: String::new(),
        activity_date: crate::WholeNumber(date),
        laps: vec![crate::SectionLap {
            id: format!("lap{age_days}"),
            activity_id: format!("act{age_days}"),
            time,
            pace: 1000.0 / time,
            distance: 1000.0,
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
        best_pace: 1000.0 / time,
        best_forward_time: Some(time),
        best_reverse_time: None,
        best_estimated: false,
        avg_time: time,
        avg_pace: 1000.0 / time,
        direction: "same".to_string(),
        section_distance: 1000.0,
    }
}

/// Scenario: a page whose forward best is 300 s and whose reverse best is
/// 280 s, with the newest attempt a forward one.
///
/// Expected behaviour: the preview's best is the faster direction's and its
/// latest is the newest attempt, whichever direction it ran; an empty page
/// previews neither.
#[test]
fn the_page_preview_names_the_faster_direction_and_the_newest_attempt() {
    let forward = lap_record(30, 300.0);
    let mut reverse = lap_record(20, 280.0);
    reverse.direction = "reverse".to_string();
    let newest = lap_record(2, 320.0);
    let result = crate::SectionPerformanceResult {
        records: vec![forward.clone(), reverse.clone(), newest.clone()],
        best_forward_record: Some(forward),
        best_reverse_record: Some(reverse.clone()),
        best_forward_is_pr: false,
        best_reverse_is_pr: false,
        forward_stats: None,
        reverse_stats: None,
    };
    let preview = super::page_preview(&result);
    let best = preview.best.expect("best");
    assert_eq!(best.activity_id, reverse.activity_id);
    assert_eq!(best.time_seconds, 280.0);
    let latest = preview.latest.expect("latest");
    assert_eq!(latest.activity_id, newest.activity_id);
    assert_eq!(latest.time_seconds, 320.0);

    let empty = super::page_preview(&crate::SectionPerformanceResult {
        records: Vec::new(),
        best_forward_record: None,
        best_reverse_record: None,
        best_forward_is_pr: false,
        best_reverse_is_pr: false,
        forward_stats: None,
        reverse_stats: None,
    });
    assert!(empty.best.is_none() && empty.latest.is_none());
}

/// Scenario: a one-month range over a section with older laps.
///
/// Expected behaviour: the histogram bins only the laps the chart holds
/// for that range.
#[test]
fn the_section_histogram_bins_only_the_ranged_laps() {
    use crate::persistence::fitness::performances::laps;
    let records = vec![
        lap_record(200, 500.0),
        lap_record(100, 520.0),
        lap_record(20, 300.0),
        lap_record(10, 305.0),
        lap_record(5, 310.0),
    ];
    let all = std::sync::Arc::new(laps::summarise(1000.0, records));
    let data = super::section_detail_from(
        &[],
        Some(1000.0),
        None,
        30,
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
    );
    let forward = data.histograms.forward.expect("three laps in range");
    assert_eq!(forward.binned, 3);
    assert_eq!(forward.counts.iter().sum::<u32>(), 3);
    assert_eq!(forward.start_secs, 300.0);
}

/// Scenario: a range that ended fifteen days ago, over a section with laps
/// before and after its end.
///
/// Expected behaviour: the chart, the lap list, the stats and the histogram
/// hold only the laps dated inside the range, so a lap after its end draws
/// nowhere.
#[test]
fn a_range_that_ended_earlier_holds_no_lap_after_its_end() {
    use crate::persistence::fitness::performances::laps;
    let records = vec![
        lap_record(200, 500.0),
        lap_record(28, 300.0),
        lap_record(25, 302.0),
        lap_record(20, 310.0),
        lap_record(10, 305.0),
        lap_record(5, 295.0),
    ];
    let all = std::sync::Arc::new(laps::summarise(1000.0, records));
    let end = crate::persistence::sections::ranking::wall_now() - 15 * 86_400;
    let data = super::section_detail_from(
        &[],
        Some(1000.0),
        None,
        30,
        Some(end),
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
    );
    let dates: Vec<f64> = data
        .chart_data
        .points
        .iter()
        .map(|p| p.activity_date)
        .collect();
    assert_eq!(dates.len(), 3, "{dates:?}");
    assert!(dates.iter().all(|d| *d as i64 <= end));
    assert_eq!(data.lap_records.len(), 3);
    assert!(data.lap_records.iter().all(|r| r.activity_date.0 <= end));
    let forward = data
        .performances
        .forward_stats
        .expect("three laps in range");
    assert_eq!(forward.count, 3);
    assert_eq!(data.histograms.forward.expect("histogram").binned, 3);
}

/// Scenario: a section ridden mostly on road bikes and twice on a gravel bike,
/// opened from a gravel ride with no sport asked for.
///
/// Expected behaviour: the page is answered for the gravel ride's sport, not
/// the most traversed one; with no highlight it is still the most traversed.
#[test]
fn a_highlighted_activity_chooses_the_sport_the_page_is_read_in() {
    use crate::persistence::fitness::performances::laps;
    let road: Vec<_> = (1..=10).map(|d| lap_record(d, 300.0)).collect();
    let gravel = vec![lap_record(40, 400.0), lap_record(41, 410.0)];
    let road_rows = std::sync::Arc::new(laps::summarise(1000.0, road));
    let gravel_rows = std::sync::Arc::new(laps::summarise(1000.0, gravel));
    let sports = [("Ride".to_string(), 10), ("GravelRide".to_string(), 2)];
    let sport_of = |highlight: Option<&str>| {
        super::section_detail_from(
            &sports,
            Some(1000.0),
            None,
            0,
            None,
            crate::FfiPerformanceSubject::Section,
            highlight,
            true,
            |_, _| Vec::new(),
            |_| Some(std::sync::Arc::new(None)),
            |_, _, _| None,
            || None,
            |_| Vec::new(),
            |_, _, _| 0,
            |sport, rows| match (sport, rows) {
                (Some("Ride"), laps::Rows::Included) => road_rows.clone(),
                (Some("GravelRide"), laps::Rows::Included) => gravel_rows.clone(),
                _ => std::sync::Arc::new(laps::empty()),
            },
        )
        .sport_type
    };
    assert_eq!(sport_of(Some("act40")).as_deref(), Some("GravelRide"));
    assert_eq!(sport_of(Some("unknown")).as_deref(), Some("Ride"));
    assert_eq!(sport_of(None).as_deref(), Some("Ride"));
}

#[test]
fn activity_load_impact_is_marginal_and_additive() {
    let one = super::activity_load_impact(Some(100.0), "Ride", (42, 7)).unwrap();
    assert!((one.fitness - 2.35283).abs() < 1e-5);
    assert!((one.fatigue - 13.31221).abs() < 1e-5);
    assert!((one.form - (one.fitness - one.fatigue)).abs() < 1e-10);
    let pair = super::activity_load_impact(Some(200.0), "Ride", (42, 7)).unwrap();
    assert!((pair.fitness - 2.0 * one.fitness).abs() < 1e-10);
    assert!((pair.fatigue - 2.0 * one.fatigue).abs() < 1e-10);
    assert!((pair.form - 2.0 * one.form).abs() < 1e-10);
    let zero = super::activity_load_impact(Some(0.0), "Ride", (42, 7)).unwrap();
    assert_eq!((zero.fitness, zero.fatigue, zero.form), (0.0, 0.0, 0.0));
    let large = super::activity_load_impact(Some(1e300), "Ride", (42, 7)).unwrap();
    assert!(large.fitness.is_finite() && large.fatigue.is_finite() && large.form.is_finite());
    assert!(super::activity_load_impact(None, "Ride", (42, 7)).is_none());
    assert_eq!((one.fitness_days, one.fatigue_days), (42, 7));
}

fn day(text: &str) -> chrono::NaiveDate {
    chrono::NaiveDate::parse_from_str(text, "%Y-%m-%d").unwrap()
}

const SHORTER_DAYS: &str = r#"[{"category":"FITNESS_DAYS","start_date_local":"2026-01-01T00:00:00","ctl_days":28,"atl_days":5}]"#;

#[test]
fn activity_load_impact_uses_the_days_it_is_given() {
    let days = super::fitness_days_on(SHORTER_DAYS, day("2026-02-01"));
    let impact = super::activity_load_impact(Some(100.0), "Ride", days).unwrap();
    assert!((impact.fitness - 3.50841).abs() < 1e-5);
    assert!((impact.fatigue - 18.12692).abs() < 1e-5);
    assert!((impact.form - (impact.fitness - impact.fatigue)).abs() < 1e-10);
    assert_eq!((impact.fitness_days, impact.fatigue_days), (28, 5));
}

#[test]
fn fitness_days_take_effect_on_the_event_date() {
    assert_eq!(
        super::fitness_days_on(SHORTER_DAYS, day("2025-12-31")),
        (42, 7)
    );
    assert_eq!(
        super::fitness_days_on(SHORTER_DAYS, day("2026-01-01")),
        (28, 5)
    );
}

#[test]
fn the_latest_fitness_days_event_wins_and_other_categories_change_nothing() {
    let events = r#"[
        {"category":"FITNESS_DAYS","start_date_local":"2026-01-01T00:00:00","ctl_days":28,"atl_days":5},
        {"category":"SET_FITNESS","start_date_local":"2026-02-01T00:00:00","ctl_days":60,"atl_days":14},
        {"category":"FITNESS_DAYS","start_date_local":"2026-03-01T00:00:00","ctl_days":35,"atl_days":10}
    ]"#;
    assert_eq!(super::fitness_days_on(events, day("2026-02-15")), (28, 5));
    assert_eq!(super::fitness_days_on(events, day("2026-02-28")), (28, 5));
    assert_eq!(super::fitness_days_on(events, day("2026-03-01")), (35, 10));
    assert_eq!(super::fitness_days_on(events, day("2027-01-01")), (35, 10));
}

#[test]
fn fitness_days_fall_back_to_the_defaults() {
    assert_eq!(super::fitness_days_on("[]", day("2026-02-01")), (42, 7));
    assert_eq!(
        super::fitness_days_on("not json", day("2026-02-01")),
        (42, 7)
    );
    assert_eq!(super::fitness_days_on("", day("2026-02-01")), (42, 7));
    let partial =
        r#"[{"category":"FITNESS_DAYS","start_date_local":"2026-01-01T00:00:00","ctl_days":0}]"#;
    assert_eq!(super::fitness_days_on(partial, day("2026-02-01")), (42, 7));
    let fatigue_only =
        r#"[{"category":"FITNESS_DAYS","start_date_local":"2026-01-01T00:00:00","atl_days":4}]"#;
    assert_eq!(
        super::fitness_days_on(fatigue_only, day("2026-02-01")),
        (42, 4)
    );
}

fn days_engine() -> (tempfile::TempDir, crate::persistence::PersistentEngine) {
    let dir = tempfile::TempDir::new().unwrap();
    let engine = crate::persistence::PersistentEngine::new(
        dir.path().join("fitness_days.db").to_str().unwrap(),
    )
    .unwrap();
    (dir, engine)
}

fn set_days(
    conn: &rusqlite::Connection,
    field: crate::persistence::fitness::sport_settings::ThresholdField,
    value: Option<f64>,
    from: &str,
) -> Result<(), String> {
    crate::persistence::fitness::sport_settings::set_threshold_override(
        conn,
        "Ride",
        field,
        value,
        Some(day(from)),
    )
}

fn hold_intervals_icu_ride(conn: &rusqlite::Connection) {
    conn.execute(
        "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng,
                                 start_date, name, distance_meters, duration_secs)
         VALUES ('i1', 'Ride', 0, 0, 0, 0, 0, 'i1', 0, 0)",
        [],
    )
    .unwrap();
    conn.execute(
        "INSERT OR IGNORE INTO library_sources (kind, enabled, added_at)
         VALUES ('intervals', 1, 0)",
        [],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO ride_sources (activity_id, kind, account_ref, upstream_ref, first_seen)
         VALUES ('i1', 'intervals', '', 'i1', 0)",
        [],
    )
    .unwrap();
}

const EVENT_45_8: &str = r#"[{"category":"FITNESS_DAYS","start_date_local":"2026-01-01T00:00:00","ctl_days":45,"atl_days":8}]"#;

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn athlete_set_days_hold_from_their_day_when_intervals_icu_is_not_a_source() {
    use crate::persistence::fitness::sport_settings::ThresholdField::{FatigueDays, FitnessDays};
    let (_dir, engine) = days_engine();
    set_days(&engine.db, FitnessDays, Some(50.0), "2026-03-01").unwrap();
    set_days(&engine.db, FatigueDays, Some(10.0), "2026-03-01").unwrap();

    assert_eq!(
        super::stored_fitness_days_on(&engine.db, day("2026-04-10")),
        (50, 10)
    );
    assert_eq!(
        super::stored_fitness_days_on(&engine.db, day("2026-02-10")),
        (42, 7)
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn intervals_icu_days_win_over_athlete_set_days_when_it_is_a_source() {
    use crate::persistence::fitness::sport_settings::ThresholdField::{FatigueDays, FitnessDays};
    let (_dir, engine) = days_engine();
    hold_intervals_icu_ride(&engine.db);
    crate::persistence::settings::set_settings_on(
        &engine.db,
        &[(
            crate::persistence::settings_keys::FITNESS_MODEL_EVENTS.to_string(),
            EVENT_45_8.to_string(),
        )],
    )
    .unwrap();
    set_days(&engine.db, FitnessDays, Some(50.0), "2026-03-01").unwrap();
    set_days(&engine.db, FatigueDays, Some(10.0), "2026-03-01").unwrap();

    assert_eq!(
        super::stored_fitness_days_on(&engine.db, day("2026-04-10")),
        (45, 8)
    );
}

/// Scenario: intervals.icu served a day and was then removed, which keeps the
/// day it served. The athlete sets 50 and 10 from a later date.
///
/// Expected behaviour: the thresholds read lists the pair as the athlete's and
/// the fold takes it for a day after the served one.
#[test]
fn a_removed_intervals_icu_leaves_the_days_to_the_athlete() {
    use crate::persistence::fitness::sport_settings::ThresholdField::{FatigueDays, FitnessDays};
    let (_dir, engine) = days_engine();
    hold_intervals_icu_ride(&engine.db);
    engine
        .db
        .execute(
            "INSERT INTO wellness_intervals (date, ctl, atl) VALUES ('2026-02-01', 40.0, 30.0)",
            [],
        )
        .unwrap();
    crate::persistence::library_sources::remove(
        &engine.db,
        crate::persistence::library_sources::FfiSourceKind::Intervals,
        20,
    )
    .unwrap();
    set_days(&engine.db, FitnessDays, Some(50.0), "2026-03-01").unwrap();
    set_days(&engine.db, FatigueDays, Some(10.0), "2026-03-01").unwrap();

    assert_eq!(
        super::stored_fitness_days_on(&engine.db, day("2026-04-10")),
        (50, 10)
    );
    let at = day("2026-04-10")
        .and_time(chrono::NaiveTime::MIN)
        .and_utc()
        .timestamp();
    let screen = super::thresholds_screen_at(&engine.db, at);
    for field in [
        crate::FfiThresholdField::FitnessDays,
        crate::FfiThresholdField::FatigueDays,
    ] {
        let figure = screen.profile.iter().find(|f| f.field == field).unwrap();
        assert_eq!(figure.source, Some(crate::FfiThresholdSource::Athlete));
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn days_that_do_not_run_fatigue_under_fitness_are_refused_and_write_nothing() {
    use crate::persistence::fitness::sport_settings::ThresholdField::{FatigueDays, FitnessDays};
    let (_dir, engine) = days_engine();
    set_days(&engine.db, FitnessDays, Some(50.0), "2026-03-01").unwrap();
    assert!(set_days(&engine.db, FatigueDays, Some(60.0), "2026-03-01").is_err());
    assert!(set_days(&engine.db, FatigueDays, Some(50.0), "2026-03-01").is_err());
    assert!(set_days(&engine.db, FitnessDays, Some(366.0), "2026-03-01").is_err());
    assert!(set_days(&engine.db, FatigueDays, Some(0.0), "2026-03-01").is_err());
    assert!(set_days(&engine.db, FatigueDays, Some(7.5), "2026-03-01").is_err());
    // Raising fitness days under a fatigue figure that is in force must not
    // cross it either.
    set_days(&engine.db, FatigueDays, Some(10.0), "2026-03-01").unwrap();
    assert!(set_days(&engine.db, FitnessDays, Some(8.0), "2026-03-01").is_err());
    let rows: i64 = engine
        .db
        .query_row(
            "SELECT count(*) FROM athlete_thresholds WHERE field LIKE '%_days'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(rows, 2);
    assert_eq!(
        super::stored_fitness_days_on(&engine.db, day("2026-04-10")),
        (50, 10)
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_thresholds_screen_names_where_each_days_figure_comes_from() {
    use crate::persistence::fitness::sport_settings::ThresholdField::FitnessDays;
    let (_dir, engine) = days_engine();
    let at = |text: &str| {
        day(text)
            .and_time(chrono::NaiveTime::MIN)
            .and_utc()
            .timestamp()
    };
    let figure = |data: &crate::FfiThresholdsScreenData| {
        data.profile
            .iter()
            .find(|f| f.field == crate::FfiThresholdField::FitnessDays)
            .cloned()
            .unwrap()
    };
    let screen = |text: &str| super::thresholds_screen_at(&engine.db, at(text));

    let unset = figure(&screen("2026-04-10"));
    assert_eq!(
        (unset.value, unset.source),
        (Some(42.0), Some(crate::FfiThresholdSource::Default))
    );

    set_days(&engine.db, FitnessDays, Some(50.0), "2026-03-01").unwrap();
    let set = figure(&screen("2026-04-10"));
    assert_eq!(
        (set.value, set.source, set.effective_from.as_deref()),
        (
            Some(50.0),
            Some(crate::FfiThresholdSource::Athlete),
            Some("2026-03-01")
        )
    );

    hold_intervals_icu_ride(&engine.db);
    let served = figure(&screen("2026-04-10"));
    assert_eq!(
        (served.value, served.source),
        (Some(42.0), Some(crate::FfiThresholdSource::IntervalsIcu))
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_thresholds_screen_offers_a_swim_threshold_pace_beside_heart_rate_and_no_power() {
    use crate::persistence::fitness::sport_settings::{ThresholdField, set_threshold_override};
    let (_dir, engine) = days_engine();
    let at = day("2026-04-10")
        .and_time(chrono::NaiveTime::MIN)
        .and_utc()
        .timestamp();
    set_threshold_override(
        &engine.db,
        "Swim",
        ThresholdField::ThresholdPace,
        Some(0.83),
        None,
    )
    .unwrap();

    let data = super::thresholds_screen_at(&engine.db, at);
    let swim = data
        .sports
        .iter()
        .find(|sport| sport.sport == "Swim")
        .expect("the screen offers swimming");
    let fields: Vec<_> = swim.figures.iter().map(|figure| figure.field).collect();
    assert_eq!(
        fields,
        [
            crate::FfiThresholdField::ThresholdPace,
            crate::FfiThresholdField::ThresholdHr,
            crate::FfiThresholdField::MaxHr,
        ]
    );
    let pace = &swim.figures[0];
    assert_eq!(
        (pace.value, pace.source),
        (Some(0.83), Some(crate::FfiThresholdSource::Athlete))
    );
    assert!(swim.pace_zones.is_some());
    assert!(swim.power_zones.is_empty(), "swimming has no power zones");
    assert!(swim.power_zone_watts.is_empty(), "no FTP, so no watts");
}

/// Scenario: the floor is a parameter, and the change is rounded to a
/// whole bpm before it is compared.
///
/// Expected behaviour: a change that rounds below the floor is dropped in
/// either direction, and raising the floor drops what the old one kept.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn hr_change_floor_follows_the_parameter() {
    assert!(!hr_change_clears_floor(0.4, 1));
    assert!(!hr_change_clears_floor(-0.4, 1));
    assert!(hr_change_clears_floor(0.5, 1));
    assert!(hr_change_clears_floor(-1.4, 1));
    assert!(!hr_change_clears_floor(-2.4, 3));
    assert!(hr_change_clears_floor(-3.0, 3));
    assert!(hr_change_clears_floor(0.0, 0));
}

use super::*;

/// Scenario: the live recording tile named a zone from fixed bands of 190,
/// while the saved activity used the athlete's own zones.
///
/// Expected behaviour: the zone comes from the `hr_zones` of the sport
/// setting for the recording's type, Z1 starting at 0, and from percentage
/// bands of that setting's max HR when it lists no zones.
mod live_hr_zone {
    use super::*;

    const RIDE_ZONES: &str =
        r#"[{"types":["Ride","VirtualRide"],"max_hr":200,"hr_zones":[140,155,170,185,200]}]"#;
    const RIDE_MAX_ONLY: &str = r#"[{"types":["Ride"],"max_hr":175}]"#;

    #[test]
    fn names_the_zone_from_the_sports_own_bpm_bounds() {
        assert_eq!(hr_zone_number(Some(RIDE_ZONES), "Ride", 150.0), Some(2));
        assert_eq!(
            hr_zone_number(Some(RIDE_ZONES), "VirtualRide", 90.0),
            Some(1)
        );
    }

    #[test]
    fn a_bound_belongs_to_the_zone_below_it() {
        assert_eq!(hr_zone_number(Some(RIDE_ZONES), "Ride", 140.0), Some(1));
        assert_eq!(hr_zone_number(Some(RIDE_ZONES), "Ride", 141.0), Some(2));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn at_or_above_the_top_bound_is_the_top_zone() {
        assert_eq!(hr_zone_number(Some(RIDE_ZONES), "Ride", 200.0), Some(5));
        assert_eq!(hr_zone_number(Some(RIDE_ZONES), "Ride", 230.0), Some(5));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn no_reading_has_no_zone() {
        assert_eq!(hr_zone_number(Some(RIDE_ZONES), "Ride", 0.0), None);
        assert_eq!(hr_zone_number(Some(RIDE_ZONES), "Ride", -3.0), None);
        assert_eq!(hr_zone_number(Some(RIDE_ZONES), "Ride", f64::NAN), None);
    }

    #[test]
    fn falls_back_to_percentage_bands_of_the_sports_max_hr() {
        assert_eq!(hr_zone_number(Some(RIDE_MAX_ONLY), "Ride", 165.0), Some(5));
        assert_eq!(hr_zone_number(Some(RIDE_MAX_ONLY), "Ride", 120.0), Some(2));
        assert_eq!(hr_zone_number(Some(RIDE_MAX_ONLY), "Ride", 50.0), Some(1));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn names_no_zone_when_no_source_carries_a_max_hr() {
        assert_eq!(hr_zone_number(Some(RIDE_ZONES), "Run", 160.0), None);
        assert_eq!(hr_zone_number(None, "Ride", 160.0), None);
        assert_eq!(hr_zone_number(Some("{"), "Ride", 160.0), None);
        assert_eq!(
            hr_zone_number(Some(r#"[{"types":["Ride"]}]"#), "Ride", 160.0),
            None
        );
        assert_eq!(
            hr_zone_number(Some(r#"[{"types":["Ride"],"max_hr":0}]"#), "Ride", 160.0),
            None
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn zones_that_are_not_bpm_numbers_are_skipped() {
        let objects = r#"[{"types":["Ride"],"max_hr":175,"hr_zones":[{"max":140}]}]"#;
        assert_eq!(hr_zone_number(Some(objects), "Ride", 165.0), Some(5));
    }
}

/// Scenario: the saved activity chart bucketed its own stream against bands
/// it built itself, apart from the classifier live recording uses.
///
/// Expected behaviour: the bands and the time in each come from the same
/// bounds as `hr_zone_number`, with the activity's own zones first.
mod saved_hr_zones {
    use super::*;

    const SETTINGS: &str = r#"[{"types":["Ride"],"max_hr":200,"hr_zones":[140,155,170,185,200]}]"#;
    const RIDE: &str = r#"{"type":"Ride"}"#;

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_activity_hr_zones_from_undecodable_times_logs_and_returns_empty() {
        crate::test_log::capturing();
        let mut engine = crate::persistence::PersistentEngine::in_memory().unwrap();
        engine
            .upsert_activity_bodies(&[("garbled-zones".into(), 1_700_000_000, RIDE.into())])
            .unwrap();
        engine.set_sport_settings(SETTINGS).unwrap();
        engine
            .db
            .execute_batch(
                "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng, start_date)
                 VALUES ('garbled-zones', 'Ride', 0, 0, 0, 0, 1700000000);
                 INSERT INTO gps_tracks (activity_id, track_data, point_count)
                 VALUES ('garbled-zones', x'00', 4);",
            )
            .unwrap();
        engine
            .store_time_stream("garbled-zones", &[0, 1, 2, 3])
            .unwrap();
        engine
            .store_activity_streams(
                "garbled-zones",
                &[crate::net::types::StreamDto {
                    kind: "heartrate".into(),
                    data: vec![Some(90.0), Some(90.0), Some(150.0), Some(150.0)],
                    data2: None,
                    lists: None,
                }],
            )
            .unwrap();

        assert!(!activity_hr_zones_from(&engine.db, "garbled-zones").is_empty());
        engine
            .db
            .execute(
                "UPDATE time_streams SET times = x'ff' WHERE activity_id = 'garbled-zones'",
                [],
            )
            .unwrap();

        assert!(activity_hr_zones_from(&engine.db, "garbled-zones").is_empty());
        assert_eq!(
            crate::test_log::errors_with("time_streams garbled-zones").len(),
            1
        );
    }

    fn zones(
        body: &str,
        settings: Option<&str>,
        hr: &[Option<f64>],
        times: &[u32],
    ) -> Option<Vec<crate::FfiHrZoneBand>> {
        activity_hr_zones(Some(body), settings, &[], None, Some(hr), Some(times))
    }

    #[test]
    fn the_athletes_zones_band_a_ride_after_its_own_and_before_the_sport_settings() {
        let hr = [None, Some(150.0), Some(150.0)];
        let times = [0, 1, 2];
        let athlete = [110.0, 130.0, 150.0, 165.0, 180.0];
        let edges = |body: &str, athlete: &[f64]| -> Vec<u32> {
            activity_hr_zones(
                Some(body),
                Some(SETTINGS),
                athlete,
                None,
                Some(&hr),
                Some(&times),
            )
            .expect("zones")
            .iter()
            .map(|band| band.max_bpm)
            .collect()
        };
        assert_eq!(edges(RIDE, &athlete), [110, 130, 150, 165, 180]);
        assert_eq!(edges(RIDE, &[]), [140, 155, 170, 185, 200]);
        assert_eq!(
            edges(
                r#"{"type":"Ride","icu_hr_zones":[100,120,140,160,175]}"#,
                &athlete
            ),
            [100, 120, 140, 160, 175],
            "the activity's own zones stay first"
        );
    }

    #[test]
    fn saved_and_live_name_the_same_zone_for_the_same_bounds() {
        let bands = zones(
            RIDE,
            Some(SETTINGS),
            &[None, Some(150.0), Some(90.0)],
            &[0, 1, 2],
        )
        .expect("zones");
        assert_eq!(hr_zone_number(Some(SETTINGS), "Ride", 150.0), Some(2));
        assert_eq!(hr_zone_number(Some(SETTINGS), "Ride", 90.0), Some(1));
        assert_eq!(bands.len(), 5);
        assert_eq!((bands[0].min_bpm, bands[0].max_bpm), (0, 140));
        assert_eq!((bands[1].min_bpm, bands[1].max_bpm), (140, 155));
        assert_eq!(bands[0].seconds, 1.0);
        assert_eq!(bands[1].seconds, 1.0);
        assert_eq!(bands[0].percent, 50.0);
        assert_eq!(bands[4].seconds, 0.0);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_activitys_own_zones_come_before_the_sport_settings() {
        let body = r#"{"type":"Ride","icu_hr_zones":[120,140,160,180,196]}"#;
        let bands =
            zones(body, Some(SETTINGS), &[Some(130.0), Some(10.0)], &[0, 5]).expect("zones");
        assert_eq!(bands[4].max_bpm, 196);
        assert_eq!(bands[1].seconds, 5.0);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn percentage_bands_of_the_resolved_max_hr_when_no_zones_are_listed() {
        let settings = r#"[{"types":["Ride"],"max_hr":175}]"#;
        let bands =
            zones(RIDE, Some(settings), &[Some(120.0), Some(100.0)], &[0, 4]).expect("zones");
        assert_eq!(bands[4].max_bpm, 175);
        assert_eq!(bands[1].seconds, 4.0);
    }

    #[test]
    fn the_activitys_zone_times_are_used_without_a_stream() {
        let body = r#"{"type":"Ride","icu_hr_zone_times":[60,30,0,0,0]}"#;
        let bands =
            activity_hr_zones(Some(body), Some(SETTINGS), &[], None, None, None).expect("zones");
        assert_eq!(bands[0].seconds, 60.0);
        assert!((bands[1].percent - 100.0 / 3.0).abs() < 1e-9);
        let shares: Vec<u32> = bands.iter().map(|b| b.share).collect();
        assert_eq!(shares, vec![67, 33, 0, 0, 0]);
    }

    #[test]
    fn heart_rate_shares_total_one_hundred_where_each_rounded_alone_would_not() {
        let body = r#"{"type":"Ride","icu_hr_zone_times":[60,60,60,0,0]}"#;
        let bands =
            activity_hr_zones(Some(body), Some(SETTINGS), &[], None, None, None).expect("zones");
        let shares: Vec<u32> = bands.iter().map(|b| b.share).collect();
        assert_eq!(shares, vec![34, 33, 33, 0, 0]);
    }

    #[test]
    fn pauses_and_gaps_in_the_stream_are_not_zone_time() {
        let bands = zones(
            RIDE,
            Some(SETTINGS),
            &[Some(150.0), Some(150.0), Some(150.0), Some(150.0)],
            &[0, 2, 2, 100],
        )
        .expect("zones");
        // Two held seconds, then one each for the repeated stamp, the pause
        // and the last reading.
        assert_eq!(bands[1].seconds, 5.0);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn nothing_to_show_is_none() {
        assert!(zones(RIDE, Some(SETTINGS), &[], &[]).is_none());
        assert!(zones(RIDE, Some(SETTINGS), &[None, None], &[0, 1]).is_none());
        assert!(activity_hr_zones(Some(RIDE), Some(SETTINGS), &[], None, None, None).is_none());
    }

    /// Scenario: one ride read by the scorer, the live lookup and the chart,
    /// with readings on a default band edge and gaps either side of the
    /// longest a reading is held.
    ///
    /// Expected behaviour: all three put a reading in the same zone for the
    /// same seconds.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_scorer_the_live_lookup_and_the_chart_agree() {
        use crate::persistence::fitness::ride_metrics::{Judged, Samples, compute};
        let settings = r#"[{"types":["Ride"],"max_hr":190}]"#;
        assert_eq!(hr_zone_number(Some(settings), "Ride", 114.0), Some(1));
        assert_eq!(hr_zone_number(Some(settings), "Ride", 115.0), Some(2));

        // 10 s is held in full; 11 s and a repeated stamp count one second.
        let times = [0, 10, 21, 21, 23];
        let hr = [114.0, 114.0, 115.0, 115.0, 115.0].map(Some);
        let scored = compute(
            &Samples {
                time: times.iter().map(|t| f64::from(*t)).collect(),
                watts: Vec::new(),
                heart_rate: hr.to_vec(),
                speed: Vec::new(),
            },
            &Judged {
                max_hr: Some(190.0),
                ..Judged::default()
            },
        )
        .hr_zone_seconds
        .expect("scored");
        assert_eq!(scored, vec![11, 4, 0, 0, 0]);

        let charted: Vec<u32> = zones(RIDE, Some(settings), &hr, &times)
            .expect("zones")
            .iter()
            .map(|band| band.seconds as u32)
            .collect();
        assert_eq!(charted, scored);
    }

    #[test]
    fn the_stored_heart_rate_and_time_streams_are_bucketed() {
        let mut engine = crate::persistence::PersistentEngine::in_memory().expect("engine");
        engine
            .upsert_activity_bodies(&[("a1".into(), 1_700_000_000, RIDE.into())])
            .expect("body");
        engine.set_sport_settings(SETTINGS).expect("sport settings");
        engine
            .db
            .execute_batch(
                "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng, start_date)
                 VALUES ('a1', 'Ride', 0, 0, 0, 0, 1700000000);
                 INSERT INTO gps_tracks (activity_id, track_data, point_count) VALUES ('a1', X'00', 4);",
            )
            .expect("track");
        engine
            .store_time_stream("a1", &[0, 1, 2, 3])
            .expect("times");
        engine
            .store_activity_streams(
                "a1",
                &[crate::net::types::StreamDto {
                    kind: "heartrate".into(),
                    data: vec![Some(90.0), Some(90.0), Some(150.0), Some(150.0)],
                    data2: None,
                    lists: None,
                }],
            )
            .expect("heartrate");

        let detail = pooled::activity_detail_data(&engine.db, "a1", 1);
        assert_eq!(detail.hr_zones[0].seconds, 2.0);
        assert_eq!(detail.hr_zones[1].seconds, 2.0);
        assert_eq!(
            detail.hr_zone_seconds,
            detail.hr_zones.iter().map(|band| band.seconds).sum::<f64>()
        );
        assert!(detail.hr_zone_seconds >= 3.0);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_detail_read_carries_the_total_time_in_heart_rate_zones() {
        let engine = crate::persistence::PersistentEngine::in_memory().expect("engine");
        assert_eq!(
            pooled::activity_detail_data(&engine.db, "unknown", 1).hr_zone_seconds,
            0.0
        );
    }

    /// Scenario: the athlete hid a route's direction averages and moved the
    /// calendar row above the chart.
    ///
    /// Expected behaviour: the route read returns the stored layout, the
    /// chart stays shown, and an unstored library returns every block.
    #[test]
    fn the_route_read_carries_the_stored_block_layout() {
        use crate::persistence::screen_layout::{Screen, encode};
        let engine = crate::persistence::PersistentEngine::in_memory().expect("engine");
        let choose = |id: &str, shown: bool| crate::FfiLayoutChoice {
            id: id.to_string(),
            shown,
        };

        let default = pooled::route_detail_data(&engine.db, "none").blocks;
        assert_eq!(default.len(), Screen::Route.registry().len());
        assert!(default.iter().all(|b| b.shown));

        let stored = encode(
            Screen::Route,
            &[
                choose("calendar", true),
                choose("directions", false),
                choose("performance", false),
                choose("gone", true),
            ],
        );
        crate::persistence::settings::set_settings_on(
            &engine.db,
            &[(Screen::Route.settings_key().to_string(), stored)],
        )
        .unwrap();

        let read = pooled::route_detail_data(&engine.db, "none").blocks;
        let at = |id: &str| read.iter().position(|b| b.id == id).unwrap();
        assert!(at("calendar") < at("performance"));
        assert!(!read[at("directions")].shown);
        assert!(read[at("performance")].shown && read[at("performance")].anchor);
        assert!(read.iter().all(|b| b.id != "gone"));
        assert_eq!(read.len(), default.len());
    }

    /// Scenario: the athlete chose two chart lanes and hid the stat cards.
    ///
    /// Expected behaviour: the detail read returns the stored layout, lanes
    /// shown in the stored order and every other lane hidden, and an
    /// unstored library returns the default with no lane shown.
    #[test]
    fn the_detail_read_carries_the_stored_block_layout() {
        use crate::persistence::screen_layout::{Screen, encode};
        let engine = crate::persistence::PersistentEngine::in_memory().expect("engine");
        let choose = |id: &str, shown: bool| crate::FfiLayoutChoice {
            id: id.to_string(),
            shown,
        };

        let default = pooled::activity_detail_data(&engine.db, "none", 1).blocks;
        assert_eq!(default.len(), Screen::Activity.registry().len());
        assert!(
            default
                .iter()
                .filter(|b| b.shown)
                .all(|b| !b.id.starts_with("lane_"))
        );
        assert!(default.iter().find(|b| b.id == "stats").unwrap().shown);

        let stored = encode(
            Screen::Activity,
            &[
                choose("lane_heartrate", true),
                choose("lane_power", true),
                choose("stats", false),
                choose("gone", true),
            ],
        );
        crate::persistence::settings::set_settings_on(
            &engine.db,
            &[(Screen::Activity.settings_key().to_string(), stored)],
        )
        .unwrap();

        let read = pooled::activity_detail_data(&engine.db, "none", 1).blocks;
        let lanes: Vec<&str> = read
            .iter()
            .filter(|b| b.shown && b.id.starts_with("lane_"))
            .map(|b| b.id.as_str())
            .collect();
        assert_eq!(lanes, ["lane_heartrate", "lane_power"]);
        assert!(!read.iter().find(|b| b.id == "stats").unwrap().shown);
        assert!(read.iter().all(|b| b.id != "gone"));
        assert!(read.iter().find(|b| b.id == "chart").unwrap().anchor);
        assert_eq!(read.len(), default.len());
    }

    /// Scenario: a regional orthophoto provider holds one box of ground, and
    /// the library holds a ride inside it, a ride outside it, and an
    /// activity with no bounds row.
    ///
    /// Expected behaviour: the detail reads say `Some(true)`, `Some(false)`
    /// and `None` in that order.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_detail_read_says_whether_a_regional_orthophoto_covers_the_ground() {
        crate::basemap::set_composite(
            "satellite-global".into(),
            vec![crate::basemap::CompositeMember {
                source: "north-land".into(),
                min_zoom: 10,
                max_zoom: 20,
                boxes: vec![crate::basemap::GeoBox {
                    west: 10.0,
                    south: 40.0,
                    east: 12.0,
                    north: 42.0,
                }],
                blank_tiles: vec![],
            }],
        );
        let engine = crate::persistence::PersistentEngine::in_memory().expect("engine");
        for (id, lat, lng) in [("inside", 41.0, 11.0), ("outside", 10.0, -40.0)] {
            engine
                .db
                .execute(
                    "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng, start_date)
                     VALUES (?1, 'Ride', ?2, ?2 + 0.1, ?3, ?3 + 0.1, 1740000000)",
                    rusqlite::params![id, lat, lng],
                )
                .expect("bounds row");
        }

        let read = |id: &str| pooled::activity_detail_data(&engine.db, id, 1).imagery_sharp;

        assert_eq!(read("inside"), Some(true));
        assert_eq!(read("outside"), Some(false));
        assert_eq!(read("no-track"), None);
    }

    /// Scenario: the athlete hid a ride from the heatmap and opens it, then
    /// opens the list of hidden rides.
    ///
    /// Expected behaviour: the detail read reports it hidden and any other
    /// ride shown; the list names each hidden ride the library holds, the
    /// newest first, and leaves out a hidden id it holds no ride for.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_detail_read_and_the_hidden_list_report_a_hidden_activity() {
        let mut engine = crate::persistence::PersistentEngine::in_memory().expect("engine");
        engine
            .db
            .execute_batch(
                "INSERT INTO activity_metrics (activity_id, name, date, distance, moving_time,
                     elapsed_time, elevation_gain, sport_type)
                 VALUES ('older', 'Lake loop', 1700000000, 0, 0, 0, 0, 'Ride'),
                        ('newer', 'Night flight', 1700900000, 0, 0, 0, 0, 'Flight'),
                        ('shown', 'Short spin', 1700500000, 0, 0, 0, 0, 'Ride');",
            )
            .expect("metrics");
        for id in ["older", "newer", "gone"] {
            engine.set_heatmap_hidden(id, true).expect("hidden");
        }

        assert!(pooled::activity_detail_data(&engine.db, "newer", 1).heatmap_hidden);
        assert!(!pooled::activity_detail_data(&engine.db, "shown", 1).heatmap_hidden);
        let listed: Vec<(String, String)> =
            crate::persistence::tiles::heatmap_hidden_listing(&engine.db)
                .into_iter()
                .map(|a| (a.activity_id, a.name))
                .collect();
        assert_eq!(
            listed,
            vec![
                ("newer".to_string(), "Night flight".to_string()),
                ("older".to_string(), "Lake loop".to_string()),
            ]
        );

        engine.set_heatmap_hidden("newer", false).expect("shown");
        assert!(!pooled::activity_detail_data(&engine.db, "newer", 1).heatmap_hidden);
        assert_eq!(
            crate::persistence::tiles::heatmap_hidden_listing(&engine.db).len(),
            1
        );
    }

    /// Scenario: a ride matched route `loop` and sections `hill` and `lane`,
    /// and a second ride matched `loop` and `hill`. The athlete takes the
    /// first ride out of `loop` and out of `hill`, and out of one lap of
    /// `lane`. A hidden section the ride passes through is not listed.
    ///
    /// Expected behaviour: before the exclusions every membership reads
    /// not excluded; after, the first ride's read marks `loop` and `hill`
    /// excluded and `lane` not (one lap left in), still lists `hill`
    /// though the matched list no longer does, and leaves the second
    /// ride's read untouched.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_detail_read_says_which_matches_the_activity_is_excluded_from() {
        let mut engine = crate::persistence::PersistentEngine::in_memory().expect("engine");
        engine
            .db
            .execute_batch(
                "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng, start_date)
                 VALUES ('first', 'Ride', 0, 0, 0, 0, 1700000000),
                        ('second', 'Ride', 0, 0, 0, 0, 1700000100);
                 INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                     distance_meters, is_user_defined, version, created_at,
                     bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng, disabled)
                 VALUES ('hill', 'auto', 'Hill', 'Ride', '[]', 400.0, 0, 1, '2026-01-01T00:00:00Z',
                            46.2, 46.21, 7.3, 7.31, 0),
                        ('lane', 'auto', 'Lane', 'Ride', '[]', 400.0, 0, 1, '2026-01-01T00:00:00Z',
                            46.2, 46.21, 7.3, 7.31, 0),
                        ('gone', 'auto', 'Gone', 'Ride', '[]', 400.0, 0, 1, '2026-01-01T00:00:00Z',
                            46.2, 46.21, 7.3, 7.31, 1);
                 INSERT INTO section_activities (section_id, activity_id, direction,
                     start_index, end_index, distance_meters, excluded)
                 VALUES ('hill', 'first', 'same', 0, 2, 400.0, 0),
                        ('hill', 'second', 'same', 0, 2, 400.0, 0),
                        ('lane', 'first', 'same', 0, 2, 400.0, 0),
                        ('lane', 'first', 'same', 5, 7, 400.0, 0),
                        ('gone', 'first', 'same', 0, 2, 400.0, 0);
                 INSERT INTO route_groups (id, representative_id, activity_ids, sport_type,
                     activity_count)
                 VALUES ('loop', 'first', '[\"first\",\"second\"]', 'Ride', 2),
                        ('other', 'second', '[\"second\"]', 'Ride', 1);
                 INSERT INTO activity_matches (route_id, activity_id, match_percentage,
                     direction, excluded)
                 VALUES ('loop', 'first', 100.0, 'same', 0),
                        ('loop', 'second', 100.0, 'same', 0),
                        ('other', 'second', 100.0, 'same', 0);",
            )
            .expect("rows");
        engine.groups_dirty = false;
        let memberships = |engine: &crate::persistence::PersistentEngine, id: &str| {
            let mut rows: Vec<(String, String, bool)> =
                pooled::activity_detail_data(&engine.db, id, 1)
                    .memberships
                    .into_iter()
                    .map(|m| (m.kind, m.id, m.excluded))
                    .collect();
            rows.sort();
            rows
        };
        let row =
            |kind: &str, id: &str, excluded: bool| (kind.to_string(), id.to_string(), excluded);

        assert_eq!(
            memberships(&engine, "first"),
            vec![
                row("route", "loop", false),
                row("section", "hill", false),
                row("section", "lane", false),
            ]
        );

        engine.exclude_activity_from_route("loop", "first").unwrap();
        engine
            .exclude_activity_from_section("hill", "first")
            .unwrap();
        engine.exclude_section_lap("lane", "first", 5).unwrap();

        assert_eq!(
            memberships(&engine, "first"),
            vec![
                row("route", "loop", true),
                row("section", "hill", true),
                row("section", "lane", false),
            ]
        );
        assert_eq!(
            memberships(&engine, "second"),
            vec![
                row("route", "loop", false),
                row("route", "other", false),
                row("section", "hill", false),
            ]
        );
        assert!(
            pooled::activity_detail_data(&engine.db, "first", 1)
                .matched_sections
                .iter()
                .all(|s| s.id != "hill"),
            "the matched list still leaves an excluded section out"
        );

        engine.include_activity_in_route("loop", "first").unwrap();
        assert_eq!(
            memberships(&engine, "first")[0],
            row("route", "loop", false)
        );
        assert!(memberships(&engine, "nobody").is_empty());
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_detail_read_carries_the_stored_zones() {
        let mut engine = crate::persistence::PersistentEngine::in_memory().expect("engine");
        engine
            .upsert_activity_bodies(&[("a1".into(), 1_700_000_000, RIDE.into())])
            .expect("body");
        engine.set_sport_settings(SETTINGS).expect("sport settings");
        let body = r#"{"type":"Ride","icu_hr_zone_times":[10,20,0,0,0]}"#;
        engine
            .upsert_activity_bodies(&[("a1".into(), 1_700_000_000, body.into())])
            .expect("detail body");

        let zones = pooled::activity_detail_data(&engine.db, "a1", 1).hr_zones;
        assert_eq!(zones.len(), 5);
        assert_eq!(zones[1].seconds, 20.0);
        assert!(
            pooled::activity_detail_data(&engine.db, "unknown", 1)
                .hr_zones
                .is_empty()
        );
    }
}

/// Scenario: intervals.icu sends `icu_power_zones` as percent of FTP with 999
/// standing for the open top, and the chart printed those percentages as watts.
///
/// Expected behaviour: each bound is converted with the activity's own FTP,
/// the sentinel leaves the top zone open, and the time in each zone is read
/// by its id so sweet spot never takes a slot.
mod estimated_ftp_basis {
    use super::*;

    fn read(body: &str) -> Option<f64> {
        let mut engine = crate::persistence::PersistentEngine::in_memory().expect("engine");
        engine
            .upsert_activity_bodies(&[("a1".into(), 1_700_000_000, body.into())])
            .expect("body");
        pooled::activity_detail_data(&engine.db, "a1", 1).estimated_ftp
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_ride_scored_against_an_estimate_answers_the_figure() {
        let body = r#"{"type":"Ride","icu_ftp":212,"veloq_ftp_basis":"estimate"}"#;
        assert_eq!(read(body), Some(212.0));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_ride_scored_against_a_set_figure_answers_none() {
        assert_eq!(read(r#"{"type":"Ride","icu_ftp":212}"#), None);
        assert_eq!(read(r#"{"type":"Ride"}"#), None);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_estimate_mark_without_a_positive_figure_answers_none() {
        let mark = r#""veloq_ftp_basis":"estimate""#;
        assert_eq!(read(&format!(r#"{{"type":"Ride",{mark}}}"#)), None);
        assert_eq!(
            read(&format!(r#"{{"type":"Ride","icu_ftp":0,{mark}}}"#)),
            None
        );
    }
}

mod saved_power_zones {
    use super::*;

    const RIDE: &str = r#"{"type":"Ride","icu_ftp":155,
        "icu_power_zones":[55,75,90,105,120,150,999],
        "icu_zone_times":[{"id":"Z1","secs":600},{"id":"Z2","secs":300},
          {"id":"Z3","secs":0},{"id":"Z4","secs":0},{"id":"Z5","secs":0},
          {"id":"Z6","secs":0},{"id":"Z7","secs":100},{"id":"SS","secs":450}]}"#;

    #[test]
    fn percent_of_ftp_bounds_become_watts_with_an_open_top() {
        let bands = activity_power_zones(Some(RIDE)).expect("zones");
        assert_eq!(bands.len(), 7);
        assert_eq!(
            (bands[0].zone, bands[0].min_watts, bands[0].max_watts),
            (1, 0, Some(85))
        );
        assert_eq!(
            (bands[1].zone, bands[1].min_watts, bands[1].max_watts),
            (2, 85, Some(116))
        );
        assert_eq!((bands[5].min_watts, bands[5].max_watts), (186, Some(233)));
        assert_eq!(
            (bands[6].zone, bands[6].min_watts, bands[6].max_watts),
            (7, 233, None)
        );
    }

    #[test]
    fn time_is_placed_by_zone_id_and_sweet_spot_is_left_out() {
        let bands = activity_power_zones(Some(RIDE)).expect("zones");
        assert_eq!(bands[0].seconds, 600.0);
        assert_eq!(bands[1].seconds, 300.0);
        assert_eq!(bands[6].seconds, 100.0);
        assert_eq!(bands[0].percent, 60.0);
        assert_eq!(bands.iter().map(|b| b.percent).sum::<f64>(), 100.0);
        assert_eq!(bands.iter().map(|b| b.share).sum::<u32>(), 100);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn bounds_without_the_sentinel_still_end_in_an_open_zone() {
        let body = r#"{"type":"Ride","icu_ftp":200,"icu_power_zones":[55,75,90,105,120,150],
            "icu_zone_times":[{"id":"Z1","secs":10},{"id":"Z7","secs":10}]}"#;
        let bands = activity_power_zones(Some(body)).expect("zones");
        assert_eq!(bands.len(), 7);
        assert_eq!((bands[6].min_watts, bands[6].max_watts), (300, None));
        assert_eq!(bands[6].seconds, 10.0);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn nothing_to_show_is_none() {
        let no_time = r#"{"icu_ftp":155,"icu_power_zones":[55,75,999],
            "icu_zone_times":[{"id":"Z1","secs":0}]}"#;
        let no_ftp = r#"{"icu_power_zones":[55,75,999],"icu_zone_times":[{"id":"Z1","secs":5}]}"#;
        let zero_ftp = r#"{"icu_ftp":0,"icu_power_zones":[55,75,999],
            "icu_zone_times":[{"id":"Z1","secs":5}]}"#;
        let no_zones = r#"{"icu_ftp":155,"icu_zone_times":[{"id":"Z1","secs":5}]}"#;
        let bad_bound = r#"{"icu_ftp":155,"icu_power_zones":[55,0,999],
            "icu_zone_times":[{"id":"Z1","secs":5}]}"#;
        for body in [no_time, no_ftp, zero_ftp, no_zones, bad_bound, "not json"] {
            assert!(activity_power_zones(Some(body)).is_none(), "{body}");
        }
        assert!(activity_power_zones(None).is_none());
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_detail_read_carries_the_power_zones() {
        let mut engine = crate::persistence::PersistentEngine::in_memory().expect("engine");
        engine
            .upsert_activity_bodies(&[("a1".into(), 1_700_000_000, RIDE.into())])
            .expect("body");

        let zones = pooled::activity_detail_data(&engine.db, "a1", 1).power_zones;
        assert_eq!(zones.len(), 7);
        assert_eq!(zones[1].max_watts, Some(116));
        assert!(
            pooled::activity_detail_data(&engine.db, "unknown", 1)
                .power_zones
                .is_empty()
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_detail_read_carries_the_total_time_in_power_zones() {
        let mut engine = crate::persistence::PersistentEngine::in_memory().expect("engine");
        engine
            .upsert_activity_bodies(&[("a1".into(), 1_700_000_000, RIDE.into())])
            .expect("body");

        let detail = pooled::activity_detail_data(&engine.db, "a1", 1);
        let summed: f64 = detail.power_zones.iter().map(|band| band.seconds).sum();
        assert_eq!(detail.power_zone_seconds, 1000.0);
        assert_eq!(detail.power_zone_seconds, summed);
        assert_eq!(
            pooled::activity_detail_data(&engine.db, "unknown", 1).power_zone_seconds,
            0.0
        );
    }
}

/// Expected behaviour: the detail read carries the summary intervals.icu
/// stored with the activity, so the stat cards show it with no streams. A
/// zero or a missing field is no value rather than a zero to print.
mod activity_summary {
    use super::*;

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_detail_read_carries_the_stored_summary() {
        let body = r#"{"type":"Ride","moving_time":3600,"elapsed_time":3720,
            "average_speed":8.2,"max_speed":15.4,"average_cadence":88.5}"#;
        let mut engine = crate::persistence::PersistentEngine::in_memory().expect("engine");
        engine
            .upsert_activity_bodies(&[("a1".into(), 1_700_000_000, body.into())])
            .expect("body");

        let summary = pooled::activity_detail_data(&engine.db, "a1", 1).summary;
        assert_eq!(summary.moving_time, Some(3600.0));
        assert_eq!(summary.elapsed_time, Some(3720.0));
        assert_eq!(summary.average_speed, Some(8.2));
        assert_eq!(summary.max_speed, Some(15.4));
        assert_eq!(summary.average_cadence, Some(88.5));
        assert_eq!(summary.cadence_unit, crate::FfiCadenceUnit::Rpm);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_run_carries_its_strides_as_steps() {
        let body = r#"{"type":"Run","moving_time":5800,"average_cadence":66}"#;
        let mut engine = crate::persistence::PersistentEngine::in_memory().expect("engine");
        engine
            .upsert_activity_bodies(&[("r1".into(), 1_700_000_000, body.into())])
            .expect("body");

        let summary = pooled::activity_detail_data(&engine.db, "r1", 1).summary;
        assert_eq!(summary.average_cadence, Some(132.0));
        assert_eq!(summary.cadence_unit, crate::FfiCadenceUnit::StepsPerMinute);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_zero_or_missing_field_is_no_value() {
        let body = r#"{"type":"WeightTraining","moving_time":1800,"elapsed_time":0,
            "average_speed":0,"max_speed":null}"#;
        let mut engine = crate::persistence::PersistentEngine::in_memory().expect("engine");
        engine
            .upsert_activity_bodies(&[("a1".into(), 1_700_000_000, body.into())])
            .expect("body");

        let summary = pooled::activity_detail_data(&engine.db, "a1", 1).summary;
        assert_eq!(summary.moving_time, Some(1800.0));
        assert_eq!(summary.elapsed_time, None);
        assert_eq!(summary.average_speed, None);
        assert_eq!(summary.max_speed, None);
        assert_eq!(summary.average_cadence, None);

        let unknown = pooled::activity_detail_data(&engine.db, "unknown", 1).summary;
        assert_eq!(unknown.moving_time, None);
        assert_eq!(unknown.average_speed, None);
    }
}

/// Scenario: the heart rate stat card and the zones chart on the activity
/// screen divide by one max HR, and TypeScript resolved it from three engine
/// reads. The screen read answers it now, with the same precedence, and says
/// which source answered so a default is never shown as the athlete's own.
///
/// Expected behaviour: the top of the activity's own zones, then the sport
/// setting for the activity's type, then 190 marked as the default. A value
/// an older install left in the retired local zones setting is not read.
mod activity_max_hr {
    use super::*;
    use crate::FfiMaxHrSource as Source;

    const RIDE: &str = r#"{"id":"a1","type":"Ride"}"#;
    const ZONED_RIDE: &str = r#"{"id":"a1","type":"Ride","icu_hr_zones":[130,150,170,196]}"#;
    const RIDE_185: &str = r#"[{"types":["Ride","VirtualRide"],"max_hr":185}]"#;
    const RIDE_175: &str = r#"[{"types":["Ride"],"max_hr":175}]"#;
    const RUN_185: &str = r#"[{"types":["Run"],"max_hr":185}]"#;
    const LOCAL_180: &str =
        r#"{"maxHR":180,"zones":[{"id":1,"name":"Recovery","min":0.5,"max":0.6,"color":"x"}]}"#;

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn takes_the_top_of_the_activitys_own_zones_first() {
        assert_eq!(
            resolve_max_hr(Some(ZONED_RIDE), Some(RIDE_185), None),
            (196.0, Source::ActivityZones)
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn takes_the_estimate_after_the_sport_setting_and_before_the_default() {
        use crate::persistence::fitness::sport_settings::{Sourced, ThresholdSource};
        let estimate = Some(Sourced {
            value: 181.0,
            source: ThresholdSource::Estimate,
            from: None,
        });
        assert_eq!(
            resolve_max_hr(Some(RIDE), None, estimate),
            (181.0, Source::Estimate)
        );
        assert_eq!(
            resolve_max_hr(Some(RIDE), Some(RIDE_175), estimate),
            (175.0, Source::SportSettings)
        );
        assert_eq!(
            resolve_max_hr(Some(ZONED_RIDE), None, estimate),
            (196.0, Source::ActivityZones)
        );
    }

    #[test]
    fn takes_the_sport_setting_for_an_activity_with_no_zones() {
        assert_eq!(
            resolve_max_hr(Some(RIDE), Some(RIDE_175), None),
            (175.0, Source::SportSettings)
        );
        let empty = r#"{"type":"Ride","icu_hr_zones":[]}"#;
        assert_eq!(
            resolve_max_hr(Some(empty), Some(RIDE_185), None),
            (185.0, Source::SportSettings)
        );
        let zero_top = r#"{"type":"Ride","icu_hr_zones":[130,150,0]}"#;
        assert_eq!(
            resolve_max_hr(Some(zero_top), Some(RIDE_185), None),
            (185.0, Source::SportSettings)
        );
    }

    #[test]
    fn ignores_another_sports_setting_and_an_unset_one() {
        assert_eq!(
            resolve_max_hr(Some(RIDE), Some(RUN_185), None),
            (DEFAULT_MAX_HR, Source::Default)
        );
        let unset = r#"[{"types":["Ride"],"max_hr":null}]"#;
        assert_eq!(
            resolve_max_hr(Some(RIDE), Some(unset), None),
            (DEFAULT_MAX_HR, Source::Default)
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn takes_the_default_with_nothing_else() {
        assert_eq!(
            resolve_max_hr(Some(RIDE), None, None),
            (DEFAULT_MAX_HR, Source::Default)
        );
        assert_eq!(
            resolve_max_hr(None, None, None),
            (DEFAULT_MAX_HR, Source::Default)
        );
        assert_eq!(DEFAULT_MAX_HR, 190.0);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn garbage_sources_fall_through_rather_than_fail() {
        assert_eq!(
            resolve_max_hr(Some("{"), Some("{"), None),
            (DEFAULT_MAX_HR, Source::Default)
        );
        let wrong_shape = r#"{"type":"Ride","icu_hr_zones":"many"}"#;
        assert_eq!(
            resolve_max_hr(Some(wrong_shape), Some(RIDE_185), None),
            (185.0, Source::SportSettings)
        );
    }

    /// The screen read carries the stored maximum heart rate and its source.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_detail_read_carries_the_maximum_heart_rate_and_its_source() {
        let mut engine = crate::persistence::PersistentEngine::in_memory().expect("engine");
        engine
            .upsert_activity_bodies(&[("a1".into(), 1_700_000_000, RIDE.into())])
            .expect("body");

        let bare = pooled::activity_detail_data(&engine.db, "a1", 1);
        assert_eq!(
            (bare.max_hr, bare.max_hr_source),
            (DEFAULT_MAX_HR, Source::Default)
        );

        engine.set_sport_settings(RIDE_185).expect("sport settings");
        engine
            .set_setting("veloq-hr-zones", LOCAL_180)
            .expect("local");

        let set = pooled::activity_detail_data(&engine.db, "a1", 1);
        assert_eq!(
            (set.max_hr, set.max_hr_source),
            (185.0, Source::SportSettings)
        );

        engine
            .upsert_activity_bodies(&[("a1".into(), 1_700_000_000, ZONED_RIDE.into())])
            .expect("detail body");
        let zoned = pooled::activity_detail_data(&engine.db, "a1", 1);
        assert_eq!(
            (zoned.max_hr, zoned.max_hr_source),
            (196.0, Source::ActivityZones)
        );

        let unknown = pooled::activity_detail_data(&engine.db, "unknown", 1);
        assert_eq!(
            (unknown.max_hr, unknown.max_hr_source),
            (DEFAULT_MAX_HR, Source::Default)
        );
    }

    const RIDE_DAY: i64 = 1_700_000_000;

    fn ride_engine(body: &str) -> crate::persistence::PersistentEngine {
        let mut engine = crate::persistence::PersistentEngine::in_memory().expect("engine");
        engine
            .upsert_activity_bodies(&[("a1".into(), RIDE_DAY, body.into())])
            .expect("body");
        engine
    }

    fn hand_set_max_hr(engine: &crate::persistence::PersistentEngine, value: f64) {
        hand_set_max_hr_from(engine, value, None);
    }

    fn hand_set_max_hr_from(
        engine: &crate::persistence::PersistentEngine,
        value: f64,
        from: Option<chrono::NaiveDate>,
    ) {
        crate::persistence::fitness::sport_settings::set_threshold_override(
            &engine.db,
            "Ride",
            crate::persistence::fitness::sport_settings::ThresholdField::MaxHr,
            Some(value),
            from,
        )
        .expect("hand-set max HR");
    }

    /// A max HR the athlete set by hand answers a ride with no zones of its own.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_hand_set_max_hr_answers_a_ride_with_no_zones_of_its_own() {
        let engine = ride_engine(RIDE);
        hand_set_max_hr(&engine, 172.0);

        assert_eq!(
            activity_max_hr(&engine.db, "a1"),
            (172.0, Source::AthleteSet)
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_activitys_own_zones_still_answer_before_a_hand_set_max_hr() {
        let engine = ride_engine(ZONED_RIDE);
        hand_set_max_hr(&engine, 172.0);

        assert_eq!(
            activity_max_hr(&engine.db, "a1"),
            (196.0, Source::ActivityZones)
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_hand_set_max_hr_comes_before_the_sport_setting() {
        let engine = ride_engine(RIDE);
        engine.set_sport_settings(RIDE_185).expect("sport settings");
        hand_set_max_hr(&engine, 172.0);

        assert_eq!(
            activity_max_hr(&engine.db, "a1"),
            (172.0, Source::AthleteSet)
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_sport_setting_still_answers_before_a_file_max_hr() {
        let engine = ride_engine(RIDE);
        engine.set_sport_settings(RIDE_185).expect("sport settings");
        let found = crate::fit::FitThresholds {
            max_hr: Some(176.0),
            ..Default::default()
        };
        crate::persistence::fitness::sport_settings::record_file_thresholds(
            &engine.db,
            "Ride",
            RIDE_DAY - 86_400,
            &found,
        )
        .expect("file max HR");

        assert_eq!(
            activity_max_hr(&engine.db, "a1"),
            (185.0, Source::SportSettings)
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_file_max_hr_answers_a_ride_with_no_zones_or_sport_setting() {
        let engine = ride_engine(RIDE);
        let found = crate::fit::FitThresholds {
            max_hr: Some(176.0),
            ..Default::default()
        };
        crate::persistence::fitness::sport_settings::record_file_thresholds(
            &engine.db,
            "Ride",
            RIDE_DAY - 86_400,
            &found,
        )
        .expect("file max HR");

        assert_eq!(activity_max_hr(&engine.db, "a1"), (176.0, Source::File));
    }

    /// The figure in force on the ride's own day answers it, not a later one.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_hand_set_max_hr_answers_the_ride_on_the_day_it_holds_from() {
        let engine = ride_engine(RIDE);
        hand_set_max_hr_from(&engine, 160.0, chrono::NaiveDate::from_ymd_opt(2024, 1, 1));
        hand_set_max_hr_from(&engine, 172.0, chrono::NaiveDate::from_ymd_opt(2023, 1, 1));

        assert_eq!(
            activity_max_hr(&engine.db, "a1"),
            (172.0, Source::AthleteSet)
        );
    }

    /// The saved ride's top default band ends at the max HR it is read against.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_hand_set_max_hr_sets_the_top_default_band_of_a_saved_ride() {
        let mut engine = crate::persistence::PersistentEngine::in_memory().expect("engine");
        engine
            .upsert_activity_bodies(&[(
                "a1".into(),
                1_700_000_000,
                r#"{"id":"a1","type":"Ride","icu_hr_zone_times":[60,30,0,0,0]}"#.into(),
            )])
            .expect("body");
        crate::persistence::fitness::sport_settings::set_threshold_override(
            &engine.db,
            "Ride",
            crate::persistence::fitness::sport_settings::ThresholdField::MaxHr,
            Some(172.0),
            None,
        )
        .expect("hand-set max HR");

        let bands = activity_hr_zones_from(&engine.db, "a1");
        assert_eq!(bands.last().map(|band| band.max_bpm), Some(172));
    }
}

/// Scenario: a stored original holds `hrv` messages of beat intervals.
///
/// Expected behaviour: the detail read carries them in seconds and in file
/// order, an unset slot stays a gap, and a ride with none carries an empty
/// series.
mod beat_intervals {
    use crate::persistence::screens::pooled;

    fn crc(bytes: &[u8]) -> u16 {
        const TABLE: [u16; 16] = [
            0x0000, 0xCC01, 0xD801, 0x1400, 0xF001, 0x3C00, 0x2800, 0xE401, 0xA001, 0x6C00, 0x7800,
            0xB401, 0x5000, 0x9C01, 0x8801, 0x4400,
        ];
        bytes.iter().fold(0u16, |crc, byte| {
            let tmp = TABLE[(crc & 0xF) as usize];
            let crc = (crc >> 4) & 0x0FFF ^ tmp ^ TABLE[(byte & 0xF) as usize];
            let tmp = TABLE[(crc & 0xF) as usize];
            (crc >> 4) & 0x0FFF ^ tmp ^ TABLE[((byte >> 4) & 0xF) as usize]
        })
    }

    /// A file of one `record` message and one `hrv` message per entry of `hrv`.
    fn file(hrv: &[[u16; 5]]) -> Vec<u8> {
        // record (20): heart_rate (3), uint8.
        let mut d = vec![0x40, 0, 0, 20, 0, 1, 3, 1, 2, 0x00, 150];
        if !hrv.is_empty() {
            // hrv (78): time (0), five uint16.
            d.extend([0x41, 0, 0, 78, 0, 1, 0, 10, 0x84]);
            for beats in hrv {
                d.push(0x01);
                for beat in beats {
                    d.extend(beat.to_le_bytes());
                }
            }
        }
        let mut file = vec![14u8, 0x20, 0x54, 0x08];
        file.extend((d.len() as u32).to_le_bytes());
        file.extend(b".FIT");
        let header_crc = crc(&file);
        file.extend(header_crc.to_le_bytes());
        file.extend_from_slice(&d);
        let value = crc(&file);
        file.extend(value.to_le_bytes());
        file
    }

    fn engine_holding(bytes: &[u8]) -> crate::persistence::PersistentEngine {
        let engine = crate::persistence::PersistentEngine::in_memory().expect("engine");
        crate::persistence::originals::keep_original(
            &engine.db,
            "a1",
            crate::persistence::SourceKind::Intervals,
            "fit",
            bytes,
            1_700_000_000,
        )
        .expect("keep original");
        engine
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_detail_read_carries_the_stored_beat_intervals() {
        let engine = engine_holding(&file(&[
            [800, 810, 0xFFFF, 0xFFFF, 0xFFFF],
            [790, 0xFFFF, 805, 1000, 0xFFFF],
        ]));
        let detail = pooled::activity_detail_data(&engine.db, "a1", 1);
        assert_eq!(
            detail.hrv_beat_intervals,
            [
                Some(0.8),
                Some(0.81),
                None,
                None,
                None,
                Some(0.79),
                None,
                Some(0.805),
                Some(1.0),
                None,
            ]
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_ride_without_hrv_messages_carries_no_beat_intervals() {
        let engine = engine_holding(&file(&[]));
        let detail = pooled::activity_detail_data(&engine.db, "a1", 1);
        assert!(detail.hrv_beat_intervals.is_empty());
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_ride_with_no_stored_original_carries_no_beat_intervals() {
        let engine = crate::persistence::PersistentEngine::in_memory().expect("engine");
        let detail = pooled::activity_detail_data(&engine.db, "a1", 1);
        assert!(detail.hrv_beat_intervals.is_empty());
    }
}

/// Scenario: an insight card draws a graphic of its own history, and the
/// engine read carried a series for two of eight generators. The points a
/// card needs are already held wherever the generator computed its
/// summary: a section's laps, a trend's daily estimates.
///
/// Expected behaviour: the tail of them, oldest first, capped, with
/// anything undrawable left out rather than carried into a path.
mod series_tail {
    use super::*;

    fn values(points: &[crate::FfiSeriesPoint]) -> Vec<f64> {
        points.iter().map(|p| p.value).collect()
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn takes_the_newest_points_and_keeps_them_oldest_first() {
        let got = series_tail(
            [(1.0, 10.0), (2.0, 20.0), (3.0, 30.0), (4.0, 40.0)],
            3,
            |p| p,
        );

        assert_eq!(values(&got), vec![2.0, 3.0, 4.0]);
        assert_eq!(got[0].date, 20.0);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn keeps_everything_when_there_is_less_than_the_cap() {
        let got = series_tail([(1.0, 10.0), (2.0, 20.0)], 10, |p| p);

        assert_eq!(values(&got), vec![1.0, 2.0]);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn leaves_out_a_point_that_cannot_be_drawn() {
        let got = series_tail(
            [
                (1.0, 10.0),
                (f64::NAN, 20.0),
                (3.0, f64::INFINITY),
                (4.0, 40.0),
            ],
            10,
            |p| p,
        );

        assert_eq!(values(&got), vec![1.0, 4.0]);
    }

    /// The cap is applied after the undrawable ones are dropped, so a
    /// series holding a NaN still fills the strip.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn caps_what_is_left_rather_than_what_arrived() {
        let got = series_tail(
            [(1.0, 10.0), (f64::NAN, 20.0), (3.0, 30.0), (4.0, 40.0)],
            2,
            |p| p,
        );

        assert_eq!(values(&got), vec![3.0, 4.0]);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_cap_of_nothing_carries_nothing() {
        assert!(series_tail([(1.0, 10.0)], 0, |p| p).is_empty());
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_empty_series_is_empty_rather_than_a_point_of_zeroes() {
        let none: [(f64, f64); 0] = [];
        assert!(series_tail(none, 5, |p| p).is_empty());
    }
}

/// A section with two traversals, written the way the detector writes one.
/// Enough for the performance bundle: a distance, a lap time per activity
/// and metrics rows to name them by.
fn engine_with_a_traversed_section(path: &str) -> crate::persistence::PersistentEngine {
    let mut engine = crate::persistence::PersistentEngine::new(path).expect("engine");
    for (id, date) in [("a1", 1_700_000_000i64), ("a2", 1_700_086_400)] {
        engine
            .add_activity(id.into(), track(60), "Ride".into())
            .expect("add");
        engine
            .set_activity_metrics(vec![crate::types::ActivityMetrics {
                activity_id: id.into(),
                name: format!("Fixture {id}"),
                date,
                distance: 1000.0,
                moving_time: 300,
                elapsed_time: 300,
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
    }
    let polyline = serde_json::to_string(&track(30)).expect("polyline");
    engine
        .db
        .execute(
            "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                                   distance_meters, disabled, version, source_activity_id)
             VALUES ('auto1', 'auto', 'Auto Climb', 'Ride', ?1, 800.0, 0, 1, NULL)",
            rusqlite::params![polyline],
        )
        .expect("section");
    for (activity_id, lap_time) in [("a1", 200.0f64), ("a2", 240.0)] {
        engine
            .db
            .execute(
                "INSERT INTO section_activities (section_id, activity_id, direction,
                     start_index, end_index, distance_meters, lap_time, lap_pace, excluded)
                 VALUES ('auto1', ?1, 'same', 0, 40, 800.0, ?2, ?3, 0)",
                rusqlite::params![activity_id, lap_time, 800.0 / lap_time],
            )
            .expect("traversal");
    }
    engine
}

/// The traversed section with a third, fastest outing inside the week, so
/// the section has the outings a recent record needs.
fn engine_with_a_recent_section_record(path: &str) -> crate::persistence::PersistentEngine {
    let mut engine = engine_with_a_traversed_section(path);
    engine
        .add_activity("a3".into(), track(60), "Ride".into())
        .expect("add");
    engine
        .set_activity_metrics(vec![crate::types::ActivityMetrics {
            activity_id: "a3".into(),
            name: "Fixture a3".into(),
            date: 1_700_172_800,
            distance: 1000.0,
            moving_time: 300,
            elapsed_time: 300,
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
            "INSERT INTO section_activities (section_id, activity_id, direction,
                 start_index, end_index, distance_meters, lap_time, lap_pace, excluded)
             VALUES ('auto1', 'a3', 'same', 0, 40, 800.0, 180.0, ?1, 0)",
            rusqlite::params![800.0 / 180.0],
        )
        .expect("traversal");
    engine
}

fn pooled_insights_data(
    engine: &crate::persistence::PersistentEngine,
    params: &crate::FfiInsightsParams,
) -> crate::FfiInsightsData {
    crate::persistence::read_pool::bind(&engine.db_path);
    let data =
        crate::persistence::read_pool::with_read_conn(|conn| pooled::insights_data(conn, params))
            .expect("pooled insights");
    crate::persistence::read_pool::close();
    data
}

#[test]
fn test_insights_recent_section_record_reaches_the_screen() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().expect("directory");
    let path = dir.path().join("recent_insights.db");
    let engine = engine_with_a_recent_section_record(path.to_str().unwrap());
    let params = coverage_params();
    let bundle = pooled_insights_data(&engine, &params);
    assert_eq!(bundle.recent_prs.len(), 1);
    assert_eq!(bundle.recent_prs[0].best_time, 180.0);
    assert_eq!(bundle.recent_prs[0].standing_count, 3);
    assert_eq!(bundle.recent_prs[0].percentile_faster, None);
    assert_eq!(bundle.recent_prs[0].previous_best_time, Some(200.0));
    assert_eq!(bundle.recent_prs[0].delta_seconds, Some(20.0));
}

/// Three Run outings on the fixture section, the newest the fastest and
/// newer than the ride record.
fn add_run_outings(engine: &mut crate::persistence::PersistentEngine) {
    for (id, date, lap_time) in [
        ("r1", 1_700_100_000i64, 420.0f64),
        ("r2", 1_700_150_000, 400.0),
        ("r3", 1_700_190_000, 380.0),
    ] {
        engine
            .add_activity(id.into(), track(60), "Run".into())
            .expect("add");
        engine
            .set_activity_metrics(vec![crate::types::ActivityMetrics {
                activity_id: id.into(),
                name: format!("Fixture {id}"),
                date,
                distance: 1000.0,
                moving_time: 400,
                elapsed_time: 400,
                elevation_gain: 0.0,
                avg_hr: None,
                avg_power: None,
                sport_type: "Run".into(),
                training_load: None,
                ftp: None,
                power_zone_times: None,
                hr_zone_times: None,
            }])
            .expect("metrics");
        engine
            .db
            .execute(
                "INSERT INTO section_activities (section_id, activity_id, direction,
                     start_index, end_index, distance_meters, lap_time, lap_pace, excluded)
                 VALUES ('auto1', ?1, 'same', 0, 40, 800.0, ?2, ?3, 0)",
                rusqlite::params![id, lap_time, 800.0 / lap_time],
            )
            .expect("traversal");
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn test_insights_recent_section_record_keeps_one_row_per_sport() {
    let _serial = crate::test_globals::serial_global_state();
    crate::persistence::read_cache::clear();
    let dir = tempfile::TempDir::new().expect("directory");
    let path = dir.path().join("two_sport_insights.db");
    let mut engine = engine_with_a_recent_section_record(path.to_str().unwrap());
    add_run_outings(&mut engine);
    let params = coverage_params();
    let bundle = pooled_insights_data(&engine, &params);
    let mut rows: Vec<_> = bundle
        .recent_prs
        .iter()
        .map(|pr| (pr.sport_type.clone(), pr.best_time, pr.traversal_count))
        .collect();
    rows.sort_by(|a, b| a.0.cmp(&b.0));
    assert_eq!(rows.len(), 2, "one row per sport: {rows:?}");
    assert_eq!(rows[0].0, "Ride");
    assert_eq!(rows[0].1, 180.0);
    assert_eq!(rows[1].0, "Run");
    assert_eq!(rows[1].1, 380.0);
    let lines: Vec<_> = bundle
        .recent_prs
        .iter()
        .map(|pr| pr.encoded_polyline.clone())
        .collect();
    assert!(!lines[0].is_empty(), "first row keeps its preview");
    assert_eq!(lines[0], lines[1], "both rows draw the section's line");
    let ride = bundle.recent_prs.iter().find(|p| p.sport_type == "Ride");
    assert_eq!(ride.map(|p| p.recent_efforts.len()), Some(3));
    let run = bundle.recent_prs.iter().find(|p| p.sport_type == "Run");
    assert_eq!(run.map(|p| p.recent_efforts.len()), Some(3));
}

/// The fixture's newest record is 1_700_172_800, set on its third outing.
fn params_a_fortnight_after_the_record() -> crate::FfiInsightsParams {
    let mut params = coverage_params();
    let then = 1_700_172_800i64 + 10 * 86_400;
    params.current_end = then as f64;
    params.current_start = (then - 7 * 86_400) as f64;
    params.prev_end = params.current_start;
    params.prev_start = (then - 14 * 86_400) as f64;
    params.chronic_start = (then - 35 * 86_400) as f64;
    params.today_start = (then - 86_400) as f64;
    params
}

#[test]
fn test_recent_pr_counts_are_not_capped_by_a_ranked_list() {
    // Scenario: seven Ride sections and one Run section each hold a record set inside the window.
    // Expected behaviour: the count per sport is every section, past the five the workout list holds.
    let ids: Vec<String> = (0..8).map(|n| format!("s{n}")).collect();
    let sports = ["Ride"; 7].into_iter().chain(["Run"]);
    let counts = super::recent_pr_counts(ids.iter().map(String::as_str).zip(sports));
    let count_of = |sport: &str| {
        counts
            .iter()
            .find(|c| c.sport_type == sport)
            .map(|c| c.count)
    };
    assert_eq!(count_of("Ride"), Some(7));
    assert_eq!(count_of("Run"), Some(1));
    assert_eq!(count_of("Swim"), None);
}

#[test]
fn test_recent_pr_counts_group_by_sport_family_and_count_a_section_once() {
    // Scenario: section `a` holds a Ride record and a VirtualRide record, `b` a VirtualRide
    // record, and `c` a Run record.
    // Expected behaviour: a Ride workout counts `a` once and `b`, as the list narrowed to the
    // cycling family lists them; the Run count is `c` alone.
    let counts = super::recent_pr_counts([
        ("a", "Ride"),
        ("a", "VirtualRide"),
        ("b", "VirtualRide"),
        ("c", "Run"),
    ]);
    let count_of = |sport: &str| {
        counts
            .iter()
            .find(|c| c.sport_type == sport)
            .map(|c| c.count)
    };
    assert_eq!(count_of("Ride"), Some(2));
    assert_eq!(count_of("VirtualRide"), Some(2));
    assert_eq!(count_of("Run"), Some(1));
}

#[test]
fn test_insights_recent_record_window_and_outing_floor_follow_the_params() {
    // Scenario: a record set ten days ago on a section ridden three times.
    // Expected behaviour: the window and the floor decide whether it is returned.
    let _serial = crate::test_globals::serial_global_state();
    crate::persistence::read_cache::clear();
    let dir = tempfile::TempDir::new().expect("directory");
    let path = dir.path().join("recent_window.db");
    let engine = engine_with_a_recent_section_record(path.to_str().unwrap());
    let mut params = params_a_fortnight_after_the_record();

    params.recent_pr_window_days = 7;
    assert!(pooled_insights_data(&engine, &params).recent_prs.is_empty());

    params.recent_pr_window_days = 14;
    assert_eq!(pooled_insights_data(&engine, &params).recent_prs.len(), 1);

    params.recent_pr_min_outings = 4;
    assert!(pooled_insights_data(&engine, &params).recent_prs.is_empty());
}

/// Scenario: the insights screen draws a swim pace card, and the summary card
/// read was the only place it could take the swim trend from.
///
/// Expected behaviour: the insights read carries the swim trend, equal to the
/// one the summary card read gives for the same library.
#[test]
fn test_insights_carries_the_swim_pace_trend() {
    use crate::persistence::fitness::derivations::pooled::SYNC_PACE_WINDOW_DAYS;
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().expect("directory");
    let path = dir.path().join("swim_insights.db");
    let engine = engine_with_a_recent_section_record(path.to_str().unwrap());
    engine.save_pace_snapshot(
        "Swim",
        1.0,
        None,
        None,
        1_700_000_000,
        SYNC_PACE_WINDOW_DAYS,
    );
    engine.save_pace_snapshot(
        "Swim",
        1.25,
        None,
        None,
        1_700_200_000,
        SYNC_PACE_WINDOW_DAYS,
    );
    let params = coverage_params();

    let data = pooled_insights_data(&engine, &params);

    crate::persistence::read_pool::bind(&engine.db_path);
    let card = crate::persistence::read_pool::with_read_conn(|conn| {
        pooled::summary_card(conn, 0, 1, 0, 1)
    })
    .expect("summary card");
    crate::persistence::read_pool::close();
    assert_eq!(data.swim_pace_trend.sample_count, 2);
    assert_eq!(data.swim_pace_trend.gain_percent, Some(25.0));
    assert_eq!(data.swim_pace_trend.delta_seconds, Some(20.0));
    assert_eq!(
        format!("{:?}", data.swim_pace_trend),
        format!("{:?}", card.swim_pace_trend)
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn test_insights_ranks_sports_without_pattern_detection() {
    // Ranked sections carry every eligible sport without pattern detection.
    let _serial = crate::test_globals::serial_global_state();
    crate::persistence::read_cache::clear();
    let dir = tempfile::TempDir::new().expect("directory");
    let path = dir.path().join("patternless_sport.db");
    let mut engine = engine_with_a_recent_section_record(path.to_str().unwrap());
    add_run_outings(&mut engine);
    let params = coverage_params();
    crate::persistence::read_pool::bind(&engine.db_path);
    let data =
        crate::persistence::read_pool::with_read_conn(|conn| pooled::insights_data(conn, &params))
            .expect("pooled insights");
    crate::persistence::read_pool::close();
    let run = data.ranked_sections.iter().find(|b| b.sport_type == "Run");
    assert!(
        run.is_some_and(|b| !b.sections.is_empty()),
        "Run sections are ranked from the available sports: {:?}",
        data.ranked_sections
            .iter()
            .map(|b| &b.sport_type)
            .collect::<Vec<_>>()
    );
}

fn set_insights_sport_filter(
    engine: &crate::persistence::PersistentEngine,
    category: &str,
    families: &[crate::FfiSportFamily],
) {
    crate::persistence::insights_sport_filter::write(&engine.db, category, families)
        .expect("store the filter");
}

/// Ranking ages a section against the wall clock, so the outings are placed
/// from it: the newest is ten days old, the oldest thirty.
fn outing_date(i: i32) -> i64 {
    chrono::Utc::now().timestamp() - (30 - i64::from(i) * 4) * 86_400
}

/// Insights params whose window ends now.
fn params_ending_now(record_window_days: u32) -> crate::FfiInsightsParams {
    let mut params = coverage_params();
    let then = chrono::Utc::now().timestamp();
    params.current_end = then as f64;
    params.current_start = (then - 7 * 86_400) as f64;
    params.prev_end = params.current_start;
    params.prev_start = (then - 14 * 86_400) as f64;
    params.chronic_start = (then - 35 * 86_400) as f64;
    params.today_start = (then - 86_400) as f64;
    params.recent_pr_window_days = record_window_days;
    params
}

/// The section ridden and run, six outings each and each sport getting faster,
/// the newest ten days before the window's end.
fn ridden_and_run_section(dir: &tempfile::TempDir) -> crate::persistence::PersistentEngine {
    let mut engine =
        engine_with_a_traversed_section(dir.path().join("sport_filter.db").to_str().unwrap());
    for (sport, base) in [("Ride", 300.0f64), ("Run", 420.0)] {
        for i in 0..6 {
            let id = format!("{sport}-{i}");
            let date = outing_date(i);
            let lap_time = base - f64::from(i) * 20.0;
            engine
                .add_activity(id.clone(), track(60), sport.into())
                .expect("add");
            engine
                .set_activity_metrics(vec![crate::types::ActivityMetrics {
                    activity_id: id.clone(),
                    name: format!("Fixture {id}"),
                    date,
                    distance: 1000.0,
                    moving_time: 400,
                    elapsed_time: 400,
                    elevation_gain: 0.0,
                    avg_hr: None,
                    avg_power: None,
                    sport_type: sport.into(),
                    training_load: None,
                    ftp: None,
                    power_zone_times: None,
                    hr_zone_times: None,
                }])
                .expect("metrics");
            engine
                .db
                .execute(
                    "INSERT INTO section_activities (section_id, activity_id, direction,
                         start_index, end_index, distance_meters, lap_time, lap_pace, excluded)
                     VALUES ('auto1', ?1, 'same', 0, 40, 800.0, ?2, ?3, 0)",
                    rusqlite::params![id, lap_time, 800.0 / lap_time],
                )
                .expect("traversal");
        }
    }
    engine
}

#[test]
fn test_insights_sport_filter_narrows_a_category_and_its_counts() {
    // Scenario: one section ridden and run, both trending faster.
    // Expected behaviour: Run off for section trends drops the run's trend and its count, and
    // leaves the run's record card; nothing stored reads as before.
    let _serial = crate::test_globals::serial_global_state();
    crate::persistence::read_cache::clear();
    let dir = tempfile::TempDir::new().expect("directory");
    let engine = ridden_and_run_section(&dir);
    let params = params_ending_now(7);

    let unfiltered = pooled_insights_data(&engine, &params);
    assert_eq!(unfiltered.trend_faster_count, 2, "both sports trend faster");

    set_insights_sport_filter(&engine, "section_trend", &[crate::FfiSportFamily::Run]);
    let filtered = pooled_insights_data(&engine, &params);
    assert_eq!(filtered.trend_faster_count, 1);
    let trend_sports: Vec<_> = filtered
        .trend_sections
        .iter()
        .map(|b| b.sport_type.as_str())
        .collect();
    assert_eq!(trend_sports, ["Ride"]);

    let with_records = pooled_insights_data(&engine, &params_ending_now(30));
    assert!(
        with_records
            .recent_prs
            .iter()
            .any(|pr| pr.sport_type == "Run")
    );

    set_insights_sport_filter(&engine, "section_trend", &[]);
    let cleared = pooled_insights_data(&engine, &params);
    assert_eq!(format!("{cleared:?}"), format!("{unfiltered:?}"));
}

#[test]
fn test_insights_sport_filter_hides_a_record_without_raising_a_stale_card() {
    // Scenario: Run off for section records, on a section whose run record is in the window.
    // Expected behaviour: the run's record card is gone and the stale-record exclusion still
    // holds the pair, so the same section is not offered as stale.
    let _serial = crate::test_globals::serial_global_state();
    crate::persistence::read_cache::clear();
    let dir = tempfile::TempDir::new().expect("directory");
    let engine = ridden_and_run_section(&dir);
    let params = params_ending_now(30);
    let before = pooled_insights_data(&engine, &params);
    assert!(before.recent_prs.iter().any(|pr| pr.sport_type == "Run"));

    set_insights_sport_filter(&engine, "section_pr", &[crate::FfiSportFamily::Run]);
    let after = pooled_insights_data(&engine, &params);
    assert!(after.recent_prs.iter().all(|pr| pr.sport_type != "Run"));
    assert!(
        after
            .stale_pr_opportunities
            .iter()
            .all(|o| o.sport_type != "Run")
    );
    assert_eq!(after.trend_faster_count, before.trend_faster_count);
}

#[test]
fn test_insights_partial_laps_have_no_recent_record() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().expect("directory");
    let path = dir.path().join("partial_insights.db");
    let engine = engine_with_a_recent_section_record(path.to_str().unwrap());
    engine
        .db
        .execute("UPDATE section_activities SET direction = 'partial'", [])
        .expect("partial traversals");
    let params = coverage_params();
    assert!(pooled_insights_data(&engine, &params).recent_prs.is_empty());
}

fn coverage_params() -> crate::FfiInsightsParams {
    let now = 1_700_200_000i64;
    crate::FfiInsightsParams {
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
        efficiency_min_efforts: 1,
        strength_month: crate::FfiTimestampRange {
            start_ts: (now - 28 * 86_400) as f64,
            end_ts: now as f64,
        },
        strength_weeks: vec![crate::FfiTimestampRange {
            start_ts: (now - 7 * 86_400) as f64,
            end_ts: now as f64,
        }],
        wellness_oldest: "2026-01-01".to_string(),
        wellness_newest: "2026-12-31".to_string(),
        hrv_window_days: 7,
        section_change_window_days: 14,
        stale_threshold_days: 30,
        stale_min_gain_percent: 3.0,
        stale_max_opportunities: 3,
        stale_min_traversals: 1,
        recent_pr_window_days: 7,
        recent_pr_min_outings: 3,
    }
}

fn coverage_engine(path: &str, empty: Option<usize>) -> crate::persistence::PersistentEngine {
    let p = coverage_params();
    let rides: Vec<_> = [
        (p.current_start, p.current_end),
        (p.prev_start, p.prev_end),
        (p.chronic_start, p.prev_start),
    ]
    .into_iter()
    .enumerate()
    .filter(|(i, _)| empty != Some(*i))
    .map(|(i, (from, to))| (format!("a{i}"), ((from + to) / 2.0) as i64, 100.0))
    .collect();
    insights_engine(path, &rides)
}

/// An engine whose census and synced bodies cover each ride, so every
/// insights window holding one reads as complete.
fn insights_engine(
    path: &str,
    rides: &[(String, i64, f64)],
) -> crate::persistence::PersistentEngine {
    let mut engine = crate::persistence::PersistentEngine::new(path).expect("engine");
    engine.sign_in_for_test("i1").expect("athlete");
    let mut census = Vec::new();
    let mut bodies = Vec::new();
    for (id, date, load) in rides {
        let local = chrono::DateTime::from_timestamp(*date, 0)
            .expect("date")
            .format("%Y-%m-%dT%H:%M:%S")
            .to_string();
        census.push(crate::net::types::ActivityCensusEntry {
            id: id.clone(),
            start_date_local: Some(local),
            created: None,
            icu_sync_date: Some("v1".into()),
            has_latlng: false,
            has_series: false,
        });
        bodies.push((id.clone(), *date, "{}".into()));
        engine
            .set_activity_metrics(vec![crate::types::ActivityMetrics {
                activity_id: id.clone(),
                name: "Ride".into(),
                date: *date,
                distance: 1000.0,
                moving_time: 300,
                elapsed_time: 300,
                elevation_gain: 0.0,
                avg_hr: None,
                avg_power: None,
                sport_type: "Ride".into(),
                training_load: Some(*load),
                ftp: None,
                power_zone_times: None,
                hr_zone_times: None,
            }])
            .expect("metrics");
    }
    engine
        .record_activity_census("i1", &census)
        .expect("census");
    let ids: Vec<_> = census.iter().map(|entry| entry.id.clone()).collect();
    let metrics: Vec<_> = ids
        .iter()
        .map(|id| engine.activity_metrics.get(id).expect("metrics").clone())
        .collect();
    engine
        .store_synced_activity_bodies("i1", &bodies, &ids, metrics)
        .expect("bodies");
    engine
}

/// A library signed in to another athlete holds no census of that athlete's
/// windows, so no comparison reads as complete. A library with no remote
/// source is judged from the rides it holds instead, which is not this case.
#[test]
fn test_insights_need_the_current_athletes_census() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().expect("directory");
    let engine = coverage_engine(dir.path().join("insights.db").to_str().unwrap(), None);
    let p = coverage_params();
    engine.sign_in_for_test("another-athlete").expect("athlete");
    let data = pooled_insights_data(&engine, &p);
    assert!(data.week_over_week.is_none());
    assert!(data.week_against_chronic.is_none());
}

// Each missing row leaves plausible nonzero totals behind, so only the
// census can say the denominator or numerator is still incomplete.
#[test]
fn test_insights_wait_for_each_required_window() {
    let _serial = crate::test_globals::serial_global_state();
    for missing in 0..3 {
        let dir = tempfile::TempDir::new().expect("directory");
        let mut engine = coverage_engine(dir.path().join("insights.db").to_str().unwrap(), None);
        let p = coverage_params();
        let range = [
            (p.current_start, p.current_end),
            (p.prev_start, p.prev_end),
            (p.chronic_start, p.prev_start),
        ][missing];
        let date = ((range.0 + range.1) / 2.0) as i64;
        let local = chrono::DateTime::from_timestamp(date, 0)
            .unwrap()
            .format("%Y-%m-%dT%H:%M:%S")
            .to_string();
        engine.db.execute("INSERT INTO activity_census (athlete_id, intervals_id, start_date_local, icu_sync_date) VALUES ('i1', 'owed', ?1, 'v1')", rusqlite::params![local]).expect("owed row");
        let data = pooled_insights_data(&engine, &p);
        assert_eq!(
            data.week_over_week.is_some(),
            missing == 2,
            "window {missing}"
        );
        assert!(data.week_against_chronic.is_none(), "window {missing}");
        engine
            .store_synced_activity_bodies(
                "i1",
                &[("owed".into(), date, "{}".into())],
                &["owed".into()],
                vec![crate::ActivityMetrics {
                    activity_id: "owed".into(),
                    date,
                    ..Default::default()
                }],
            )
            .expect("body");
        engine
            .set_activity_metrics(vec![crate::types::ActivityMetrics {
                activity_id: "owed".into(),
                name: "Downloaded ride".into(),
                date,
                distance: 1000.0,
                moving_time: 300,
                elapsed_time: 300,
                elevation_gain: 0.0,
                avg_hr: None,
                avg_power: None,
                sport_type: "Ride".into(),
                training_load: Some(100.0),
                ftp: None,
                power_zone_times: None,
                hr_zone_times: None,
            }])
            .expect("downloaded metrics");
        let data = pooled_insights_data(&engine, &p);
        let weekly = data.week_over_week.expect("complete weeks");
        let chronic = data.week_against_chronic.expect("complete chronic window");
        assert_eq!(weekly.ratio, [1.0, -0.5, 0.0][missing]);
        assert_eq!(chronic.ratio, [3.0, 7.0, 1.0][missing]);
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn test_insights_preserve_confirmed_empty_windows() {
    let _serial = crate::test_globals::serial_global_state();
    for empty in 0..3 {
        let dir = tempfile::TempDir::new().expect("directory");
        let engine = coverage_engine(
            dir.path().join("insights.db").to_str().unwrap(),
            Some(empty),
        );
        let p = coverage_params();
        let data = pooled_insights_data(&engine, &p);
        assert_eq!(data.week_over_week.is_some(), empty == 2);
        assert_eq!(data.week_against_chronic.is_some(), empty == 0);
    }
}

#[test]
fn test_insights_rest_day_compares_the_whole_previous_week() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().expect("directory");
    let engine = coverage_engine(dir.path().join("insights.db").to_str().unwrap(), Some(0));
    engine
        .db
        .execute(
            "UPDATE activity_metrics SET training_load = CASE activity_id \
             WHEN 'a1' THEN 400 WHEN 'a2' THEN 1600 ELSE training_load END",
            [],
        )
        .expect("period loads");
    let mut p = coverage_params();
    p.prev_end = p.prev_start + 3.0 * 3_600.0;

    let data = pooled_insights_data(&engine, &p);
    let comparison = data.week_against_chronic.expect("rest day comparison");
    let last_week = data.weekly_totals.last().expect("last week");

    assert_eq!(data.current_week.count, 0);
    assert_eq!(data.previous_week.total_tss, 400.0);
    assert_eq!(comparison.ratio, 0.0);
    assert_eq!(last_week.stats.total_tss, 400.0);
    assert_eq!(last_week.start, p.prev_start);
    assert!(!last_week.partial);
    assert_eq!(comparison.compared_start, last_week.start);
}

/// Scenario: on a Tuesday with a ride already this week, last week is only
/// part way through when the card is read.
///
/// Expected behaviour: last week against the chronic average judges the
/// whole of last week, so a part of it never reads as a week that fell
/// short. The week-over-week comparison still compares like for like.
#[test]
fn test_insights_in_progress_week_compares_the_whole_previous_week_to_chronic() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().expect("directory");
    let hour = 3_600i64;
    let day = 86_400i64;
    let mut p = coverage_params();
    p.prev_end = p.prev_start + 3.0 * 3_600.0;
    let engine = insights_engine(
        dir.path().join("insights.db").to_str().unwrap(),
        &[
            ("chronic".into(), p.chronic_start as i64 + 7 * day, 800.0),
            ("last-monday".into(), p.prev_start as i64 + hour, 400.0),
            ("last-friday".into(), p.prev_start as i64 + 4 * day, 1600.0),
            ("this-tuesday".into(), p.current_start as i64 + hour, 300.0),
        ],
    );

    let data = pooled_insights_data(&engine, &p);
    let weekly = data.week_over_week.expect("week over week");
    let chronic = data
        .week_against_chronic
        .expect("last week against chronic");

    assert_eq!(data.previous_week.total_tss, 400.0);
    assert_eq!(weekly.previous, 400.0);
    assert_eq!(weekly.ratio, -0.25);
    assert_eq!(chronic.current, 2000.0);
    assert_eq!(chronic.previous, 200.0);
    assert_eq!(chronic.ratio, 9.0);
    assert_eq!(chronic.compared_start, p.prev_start);
}

/// Scenario: the same in-progress week, with one ride of last week not yet
/// downloaded.
///
/// Expected behaviour: the week-over-week comparison still stands, since
/// the part of last week it reads is complete, and the chronic comparison
/// is withheld, since the whole of last week is not.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn test_insights_in_progress_week_withholds_chronic_while_last_week_is_partial() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().expect("directory");
    let hour = 3_600i64;
    let day = 86_400i64;
    let mut p = coverage_params();
    p.prev_end = p.prev_start + 3.0 * 3_600.0;
    let engine = insights_engine(
        dir.path().join("insights.db").to_str().unwrap(),
        &[
            ("chronic".into(), p.chronic_start as i64 + 7 * day, 800.0),
            ("last-monday".into(), p.prev_start as i64 + hour, 400.0),
            ("this-tuesday".into(), p.current_start as i64 + hour, 300.0),
        ],
    );
    let friday = p.prev_start as i64 + 4 * day;
    let local = chrono::DateTime::from_timestamp(friday, 0)
        .expect("date")
        .format("%Y-%m-%dT%H:%M:%S")
        .to_string();
    engine
        .db
        .execute(
            "INSERT INTO activity_census (athlete_id, intervals_id, start_date_local, icu_sync_date) VALUES ('i1', 'owed', ?1, 'v1')",
            rusqlite::params![local],
        )
        .expect("owed row");

    let data = pooled_insights_data(&engine, &p);

    assert!(data.week_over_week.is_some());
    assert!(data.week_against_chronic.is_none());
}

/// Scenario: on a Tuesday with a ride already this week, the card compares
/// this week so far with the same point last week.
///
/// Expected behaviour: the weekly bars still draw last week whole, and the
/// running week is the last bar, flagged partial and dated where the
/// comparison says it starts.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn test_insights_weekly_bars_draw_last_week_whole_and_this_week_so_far() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().expect("directory");
    // 2023-11-14 is a Tuesday.
    let tuesday_noon = 1_699_963_200i64;
    let (current_start, current_end, prev_start, prev_end) =
        crate::clock::week_bounds(tuesday_noon);
    let hour = 3_600i64;
    let engine = insights_engine(
        dir.path().join("insights.db").to_str().unwrap(),
        &[
            ("monday".into(), prev_start + 10 * hour, 400.0),
            (
                "friday".into(),
                prev_start + 4 * 24 * hour + 10 * hour,
                1600.0,
            ),
            ("this-monday".into(), current_start + 10 * hour, 300.0),
        ],
    );
    let p = crate::FfiInsightsParams {
        current_start: current_start as f64,
        current_end: current_end as f64,
        prev_start: prev_start as f64,
        prev_end: prev_end as f64,
        chronic_start: (prev_start - 28 * 24 * hour) as f64,
        ..coverage_params()
    };

    let data = pooled_insights_data(&engine, &p);
    let weekly = data.week_over_week.expect("week over week");
    let last_week = &data.weekly_totals[4];
    let this_week = data.weekly_totals.last().expect("this week");

    assert_eq!(data.weekly_totals.len(), 6);
    assert!(data.weekly_totals[..5].iter().all(|week| !week.partial));
    assert_eq!(last_week.start, p.prev_start);
    assert_eq!(last_week.stats.total_tss, 2000.0);
    assert_eq!(this_week.start, p.current_start);
    assert_eq!(this_week.stats.total_tss, 300.0);
    assert!(this_week.partial);
    assert_eq!(weekly.previous, 400.0);
    assert_eq!(weekly.current, 300.0);
    assert_eq!(weekly.compared_start, this_week.start);
}

/// Scenario: activities dated at exactly Monday 00:00:00, the second one
/// week ends and the next begins.
///
/// Expected behaviour: each one counts in exactly one weekly bar, the bars
/// add up to the activities there are, and the chronic baseline holds none
/// of last week.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn test_insights_boundary_second_activities_count_in_one_week() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().expect("directory");
    // 2023-11-14 is a Tuesday.
    let tuesday_noon = 1_699_963_200i64;
    let (current_start, current_end, prev_start, prev_end) =
        crate::clock::week_bounds(tuesday_noon);
    let day = 86_400i64;
    let chronic_start = prev_start - 28 * day;
    let engine = insights_engine(
        dir.path().join("insights.db").to_str().unwrap(),
        &[
            ("chronic-inner".into(), chronic_start + 7 * day, 100.0),
            ("last-monday".into(), prev_start, 200.0),
            ("this-monday".into(), current_start, 300.0),
        ],
    );
    let p = crate::FfiInsightsParams {
        current_start: current_start as f64,
        current_end: current_end as f64,
        prev_start: prev_start as f64,
        prev_end: prev_end as f64,
        chronic_start: chronic_start as f64,
        ..coverage_params()
    };

    let data = pooled_insights_data(&engine, &p);
    let counts: Vec<u32> = data.weekly_totals.iter().map(|w| w.stats.count).collect();
    let tss: Vec<f64> = data
        .weekly_totals
        .iter()
        .map(|w| w.stats.total_tss)
        .collect();

    assert_eq!(counts, vec![0, 1, 0, 0, 1, 1]);
    assert_eq!(tss, vec![0.0, 100.0, 0.0, 0.0, 200.0, 300.0]);
    assert_eq!(data.chronic_period.count, 1);
    assert_eq!(data.chronic_period.total_tss, 100.0);
    let chronic_bars: u32 = counts[..4].iter().sum();
    assert_eq!(chronic_bars, data.chronic_period.count);
    assert_eq!(data.previous_week.count, 1);
    assert_eq!(data.current_week.count, 1);
}

/// Scenario: the insights tab is opened twice with nothing changed between.
///
/// Expected behaviour: the second read is served from the section
/// performances the first one computed.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_second_pooled_insights_read_reuses_the_section_performances() {
    use tempfile::TempDir;

    let _serial = crate::test_globals::serial_global_state();
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("insights_parity.db");
    let db_path = path.to_str().expect("utf-8");
    crate::persistence::read_pool::bind(db_path);
    let mut engine = engine_with_a_traversed_section(db_path);
    engine
        .add_activity("a3".into(), track(60), "Ride".into())
        .expect("third outing");
    engine
        .set_activity_metrics(vec![crate::types::ActivityMetrics {
            activity_id: "a3".into(),
            name: "Fixture a3".into(),
            date: 1_700_150_000,
            distance: 1000.0,
            moving_time: 300,
            elapsed_time: 300,
            elevation_gain: 0.0,
            avg_hr: None,
            avg_power: None,
            sport_type: "Ride".into(),
            training_load: None,
            ftp: None,
            power_zone_times: None,
            hr_zone_times: None,
        }])
        .expect("third metrics");
    engine
        .db
        .execute(
            "INSERT INTO section_activities (section_id, activity_id, direction,
                 start_index, end_index, distance_meters, lap_time, lap_pace, excluded)
             VALUES ('auto1', 'a3', 'same', 0, 40, 800.0, 180.0, 800.0 / 180.0, 0)",
            [],
        )
        .expect("third traversal");

    let now = 1_700_200_000i64;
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
        efficiency_min_efforts: 1,
        strength_month: crate::FfiTimestampRange {
            start_ts: (now - 28 * 86_400) as f64,
            end_ts: now as f64,
        },
        strength_weeks: vec![crate::FfiTimestampRange {
            start_ts: (now - 7 * 86_400) as f64,
            end_ts: now as f64,
        }],
        wellness_oldest: "2026-01-01".to_string(),
        wellness_newest: "2026-12-31".to_string(),
        hrv_window_days: 7,
        section_change_window_days: 14,
        stale_threshold_days: 30,
        stale_min_gain_percent: 3.0,
        stale_max_opportunities: 3,
        stale_min_traversals: 1,
        recent_pr_window_days: 7,
        recent_pr_min_outings: 3,
    };

    crate::persistence::fitness::performances::pooled::reset_test_computations();
    let first =
        crate::persistence::read_pool::with_read_conn(|conn| pooled::insights_data(conn, &params))
            .expect("pooled insights");
    let first_computations = crate::persistence::fitness::performances::pooled::computations();
    assert!(
        first_computations > 0,
        "the fixture reaches section performances"
    );
    assert_eq!(first.section_count, 1, "the fixture has one section");
    let _again =
        crate::persistence::read_pool::with_read_conn(|conn| pooled::insights_data(conn, &params))
            .expect("second pooled insights");
    assert_eq!(
        crate::persistence::fitness::performances::pooled::computations(),
        first_computations,
        "the second insights read reuses the section performances"
    );
}

fn period(count: u32, total_duration: f64, total_tss: f64) -> crate::FfiPeriodStats {
    crate::FfiPeriodStats {
        count,
        total_duration,
        total_distance: 0.0,
        total_tss,
    }
}

/// Scenario: a week is compared against the one before it.
///
/// Expected behaviour: the ratio and the metric are the engine's, so a
/// reader divides nothing. Load is the metric where both weeks carry some
/// and moving time where either does not, and a period with nothing to
/// divide gets no comparison rather than one reading minus a hundred
/// percent.
#[test]
fn a_comparison_is_taken_on_load_where_both_weeks_carry_it() {
    let current = period(5, 7_200.0, 320.0);
    let previous = period(4, 5_000.0, 250.0);

    let comparison = period_comparison(&current, &previous, 0.0).expect("a comparison");

    assert!(matches!(comparison.metric, crate::FfiLoadMetric::Tss));
    assert_eq!(comparison.current, 320.0);
    assert_eq!(comparison.previous, 250.0);
    assert!(
        (comparison.ratio - 0.28).abs() < 1e-9,
        "{}",
        comparison.ratio
    );
}

#[test]
fn a_comparison_carries_the_move_judged_on_the_metric_it_was_taken_on() {
    // Load has no polarity: a rise of 70 is a move, not an improvement.
    let load = period_comparison(&period(5, 7_200.0, 320.0), &period(4, 5_000.0, 250.0), 0.0)
        .expect("one");
    assert_eq!(
        (load.direction.as_str(), load.verdict.as_str()),
        ("up", "moved")
    );

    // Seconds are judged in hours: 1,000 s is under the half-hour deadband,
    // 1,900 s is over it, and more time is better.
    let flat =
        period_comparison(&period(5, 5_000.0, 0.0), &period(4, 4_000.0, 0.0), 0.0).expect("one");
    assert_eq!(
        (flat.direction.as_str(), flat.verdict.as_str()),
        ("flat", "flat")
    );
    let more =
        period_comparison(&period(5, 6_900.0, 0.0), &period(4, 5_000.0, 0.0), 0.0).expect("one");
    assert_eq!(
        (more.direction.as_str(), more.verdict.as_str()),
        ("up", "improved")
    );
    let less =
        period_comparison(&period(5, 5_000.0, 0.0), &period(4, 6_900.0, 0.0), 0.0).expect("one");
    assert_eq!(
        (less.direction.as_str(), less.verdict.as_str()),
        ("down", "declined")
    );
}

#[test]
fn a_week_without_load_is_compared_on_moving_time() {
    let comparison =
        period_comparison(&period(5, 7_200.0, 0.0), &period(4, 5_000.0, 250.0), 0.0).expect("one");

    assert!(matches!(comparison.metric, crate::FfiLoadMetric::Duration));
    assert_eq!(comparison.current, 7_200.0);
    assert_eq!(comparison.previous, 5_000.0);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn nothing_to_divide_is_no_comparison() {
    assert!(period_comparison(&period(5, 7_200.0, 320.0), &period(0, 0.0, 0.0), 0.0).is_none());
    assert!(period_comparison(&period(0, 0.0, 0.0), &period(4, 5_000.0, 250.0), 0.0).is_none());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn each_comparison_names_the_start_of_the_week_it_judges() {
    let (week_over_week, week_against_chronic) = period_comparisons(
        &period(5, 7_200.0, 320.0),
        &period(4, 5_000.0, 250.0),
        &period(4, 5_000.0, 250.0),
        &chronic_week_average(&period(12, 20_000.0, 1_000.0)),
        (2_000.0, 1_000.0),
    );

    assert_eq!(
        week_over_week.expect("current week").compared_start,
        2_000.0
    );
    assert_eq!(
        week_against_chronic.expect("previous week").compared_start,
        1_000.0
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_week_with_no_activity_gets_no_comparison_but_the_one_before_it_still_does() {
    let (week_over_week, week_against_chronic) = period_comparisons(
        &period(0, 0.0, 0.0),
        &period(4, 5_000.0, 250.0),
        &period(4, 5_000.0, 250.0),
        &chronic_week_average(&period(12, 20_000.0, 1_000.0)),
        (2_000.0, 1_000.0),
    );

    assert!(week_over_week.is_none(), "no week to compare");
    let chronic = week_against_chronic.expect("last week against the average");
    assert_eq!(
        chronic.previous, 250.0,
        "the chronic window over four weeks"
    );
    assert_eq!(chronic.ratio, 0.0);
}

#[test]
fn the_chronic_window_is_averaged_over_four_weeks() {
    let average = chronic_week_average(&period(12, 20_000.0, 1_000.0));

    assert_eq!(average.count, 3);
    assert_eq!(average.total_duration, 5_000.0);
    assert_eq!(average.total_tss, 250.0);
}

fn register_north_land_imagery() {
    crate::basemap::set_composite(
        "satellite-global".into(),
        vec![crate::basemap::CompositeMember {
            source: "north-land".into(),
            min_zoom: 10,
            max_zoom: 20,
            boxes: vec![crate::basemap::GeoBox {
                west: 6.0,
                south: 45.0,
                east: 8.0,
                north: 47.0,
            }],
            blank_tiles: vec![],
        }],
    );
}

/// Scenario: a regional orthophoto provider holds one box of ground; one
/// route runs inside it, one outside it, one spans both, and one id is
/// unknown.
///
/// Expected behaviour: the route read says `Some(true)`, `Some(false)`,
/// `Some(true)` and `None`.
#[test]
fn the_route_read_says_whether_imagery_covers_its_activities() {
    let _serial = crate::test_globals::serial_global_state();
    register_north_land_imagery();
    let engine = crate::persistence::PersistentEngine::in_memory().expect("engine");
    for (id, lat, lng) in [("in", 46.0, 7.0), ("out", 10.0, -40.0)] {
        engine
            .db
            .execute(
                "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng, start_date)
                 VALUES (?1, 'Ride', ?2, ?2 + 0.1, ?3, ?3 + 0.1, 1740000000)",
                rusqlite::params![id, lat, lng],
            )
            .expect("bounds row");
    }
    seed_route_group(&engine, "inside", &["in"]);
    seed_route_group(&engine, "outside", &["out"]);
    seed_route_group(&engine, "both", &["out", "in"]);

    let read = |id: &str| pooled::route_detail_data(&engine.db, id).imagery_sharp;

    assert_eq!(read("inside"), Some(true));
    assert_eq!(read("outside"), Some(false));
    assert_eq!(read("both"), Some(true));
    assert_eq!(read("unknown"), None);
}

/// Scenario: the same provider box, a section whose polyline lies inside
/// it and one far outside it, and an id with no section.
///
/// Expected behaviour: the section read says `Some(true)`, `Some(false)`
/// and `None`.
#[test]
fn the_section_read_says_whether_imagery_covers_its_polyline() {
    use tempfile::TempDir;

    let _serial = crate::test_globals::serial_global_state();
    register_north_land_imagery();
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("section_imagery.db");
    let db_path = path.to_str().expect("utf-8");
    crate::persistence::read_pool::bind(db_path);
    let engine = engine_with_a_traversed_section(db_path);
    let far: Vec<crate::GpsPoint> = track(30)
        .into_iter()
        .map(|p| crate::GpsPoint {
            latitude: p.latitude - 36.0,
            longitude: p.longitude - 47.0,
            elevation: None,
        })
        .collect();
    engine
        .db
        .execute(
            "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                 distance_meters, disabled, version, source_activity_id)
             VALUES ('far', 'auto', 'Far Climb', 'Ride', ?1, 800.0, 0, 1, NULL)",
            rusqlite::params![serde_json::to_string(&far).expect("polyline")],
        )
        .expect("section");

    let read = |id: &str| pooled::section_detail_data(&engine.db, id).imagery_sharp;

    assert_eq!(read("auto1"), Some(true));
    assert_eq!(read("far"), Some(false));
    assert_eq!(read("none"), None);

    crate::persistence::read_cache::close();
}

/// The section detail bundle contains the fixture's two traversals.
#[test]
fn the_pooled_section_detail_contains_the_traversals() {
    use tempfile::TempDir;

    let _serial = crate::test_globals::serial_global_state();
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("section_detail_parity.db");
    let db_path = path.to_str().expect("utf-8");
    // Bound to this database, so the pooled overlay resolves through
    // `read_cache` as it does for the pool's own readers.
    crate::persistence::read_pool::bind(db_path);
    let engine = engine_with_a_traversed_section(db_path);

    let through_the_pool = pooled::section_detail_data(&engine.db, "auto1");
    assert_eq!(through_the_pool.activity_count, 2);
    assert_eq!(through_the_pool.activity_rows.len(), 2);
    let block_ids: Vec<&str> = through_the_pool
        .blocks
        .iter()
        .map(|b| b.id.as_str())
        .collect();
    assert_eq!(block_ids, ["performance", "efforts", "efficiency"]);
    assert_eq!(
        through_the_pool.section.as_ref().map(|s| s.id.as_str()),
        Some("auto1")
    );

    engine
        .db
        .execute(
            "UPDATE sections SET disabled = 1, superseded_by = 'cust1' WHERE id = 'auto1'",
            [],
        )
        .expect("disable section");
    engine
        .db
        .execute(
            "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                 distance_meters, source_activity_id, start_index, end_index)
             VALUES ('cust1', 'custom', 'My Portion', 'Ride', ?1, 800.0, 'a1', 4, 24)",
            rusqlite::params![serde_json::to_string(&track(30)).expect("polyline")],
        )
        .expect("custom section");
    engine
        .db
        .execute(
            "INSERT INTO section_activities (section_id, activity_id, direction,
                 start_index, end_index, distance_meters, lap_time, lap_pace, excluded)
             VALUES ('cust1', 'a1', 'same', 4, 24, 800.0, 210.0, 3.8, 0)",
            [],
        )
        .expect("custom traversal");
    engine
        .db
        .execute(
            "INSERT INTO activity_matches (route_id, activity_id, match_percentage,
                 direction, excluded) VALUES ('r1', 'a1', 100.0, 'same', 0)",
            [],
        )
        .expect("route match");
    engine
        .db
        .execute(
            "INSERT INTO route_groups (id, representative_id, activity_ids, sport_type,
                 activity_count) VALUES ('r1', 'a1', '[]', 'Ride', 2)",
            [],
        )
        .unwrap();

    for (id, section_type, disabled, source) in [
        ("auto1", "auto", true, None),
        ("cust1", "custom", false, Some("a1")),
    ] {
        let section = pooled::section_detail_data(&engine.db, id)
            .section
            .expect("pooled");
        assert_eq!(section.section_type, section_type);
        assert_eq!(section.disabled, disabled);
        assert_eq!(
            section.superseded_by.as_deref(),
            disabled.then_some("cust1")
        );
        assert_eq!(section.source_activity_id.as_deref(), source);
        assert_eq!(section.route_ids, Some(vec!["r1".to_string()]));
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_section_detail_read_skips_nearby_geometry() {
    use tempfile::TempDir;

    let _serial = crate::test_globals::serial_global_state();
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("detail_queries.db");
    let db_path = path.to_str().expect("utf-8");
    crate::persistence::read_pool::bind(db_path);
    let mut engine = engine_with_a_traversed_section(db_path);

    DETAIL_SQL.lock().unwrap().clear();
    crate::test_trace::trace_statements!(engine.db, record_detail_sql);
    let detail = pooled::section_detail_data(&engine.db, "auto1");
    crate::test_trace::untrace(&mut engine.db);

    assert!(detail.section.is_some());
    assert!(
        DETAIL_SQL
            .lock()
            .unwrap()
            .iter()
            .all(|sql| { !(sql.contains("bounds_min_lat") && sql.contains("rep_start_index")) })
    );
}

/// A window that excludes every effort returns an empty chart.
#[test]
fn the_pooled_section_performance_honours_the_time_range() {
    use tempfile::TempDir;

    let _serial = crate::test_globals::serial_global_state();
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("section_perf_window.db");
    let engine = engine_with_a_traversed_section(path.to_str().expect("utf-8"));

    // The fixture's efforts are from 2023, so a one-day window holds none.
    let detail = pooled::section_detail_performance(
        &engine.db,
        "auto1",
        1,
        None,
        None,
        crate::persistence::sections::lap_curves::pooled::CurveRead::Held,
    );
    assert!(
        detail.chart_data.points.is_empty(),
        "nothing inside a one-day window"
    );
}

/// One activity's traversals of the 800 m section `auto1`: its id, its
/// sport, how many days ago it was, and each lap as `(seconds, excluded)`.
type Effort<'a> = (&'a str, &'a str, i64, &'a [(f64, bool)]);

fn section_detail_engine(path: &str, efforts: &[Effort]) -> crate::persistence::PersistentEngine {
    let mut engine = crate::persistence::PersistentEngine::new(path).expect("engine");
    let polyline = serde_json::to_string(&track(30)).expect("polyline");
    engine
        .db
        .execute(
            "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                                   distance_meters, disabled, version, source_activity_id)
             VALUES ('auto1', 'auto', 'Shared Climb', 'Ride', ?1, 800.0, 0, 1, NULL)",
            rusqlite::params![polyline],
        )
        .expect("section");
    let now = chrono::Utc::now().timestamp();
    for (id, sport, days_ago, laps) in efforts {
        engine
            .add_activity(id.to_string(), track(200), sport.to_string())
            .expect("add");
        engine
            .set_activity_metrics(vec![crate::types::ActivityMetrics {
                activity_id: id.to_string(),
                name: format!("Fixture {id}"),
                date: now - days_ago * 86_400,
                distance: 1000.0,
                moving_time: 300,
                elapsed_time: 300,
                elevation_gain: 0.0,
                avg_hr: None,
                avg_power: None,
                sport_type: sport.to_string(),
                training_load: None,
                ftp: None,
                power_zone_times: None,
                hr_zone_times: None,
            }])
            .expect("metrics");
        for (i, (lap_time, excluded)) in laps.iter().enumerate() {
            let start = i as u32 * 50;
            engine
                .db
                .execute(
                    "INSERT INTO section_activities (section_id, activity_id, direction,
                         start_index, end_index, distance_meters, lap_time, lap_pace,
                         coverage, excluded)
                     VALUES ('auto1', ?1, 'same', ?2, ?3, 800.0, ?4, ?5, 1.0, ?6)",
                    rusqlite::params![
                        id,
                        start,
                        start + 40,
                        lap_time,
                        800.0 / lap_time,
                        *excluded as i64
                    ],
                )
                .expect("traversal");
        }
    }
    engine
}

/// The performance bundle the pooled read answers, from a cold cache.
fn performance_detail(
    engine: &mut crate::persistence::PersistentEngine,
    days: u32,
    sport: Option<&str>,
) -> crate::FfiSectionPerformanceData {
    crate::persistence::read_cache::clear();
    pooled::section_detail_performance(
        &engine.db,
        "auto1",
        days,
        sport,
        None,
        crate::persistence::sections::lap_curves::pooled::CurveRead::Held,
    )
}

/// A kilometre heading north on an even `grade`, an elevation on every point,
/// or on none with no grade.
fn kilometre(grade: Option<f64>) -> Vec<crate::GpsPoint> {
    (0..=100)
        .map(|i| {
            let along = f64::from(i) * 10.0;
            crate::GpsPoint {
                latitude: 46.0 + along / 111_194.926_6,
                longitude: 7.0,
                elevation: grade.map(|grade| 500.0 + grade * along),
            }
        })
        .collect()
}

/// A pass of [`graded_section`]: its direction, its seconds and whether the
/// athlete excluded it.
type GradedPass = (&'static str, f64, bool);

const UP_AND_DOWN: [GradedPass; 6] = [
    ("same", 360.0, false),
    ("same", 360.0, false),
    ("same", 360.0, false),
    ("reverse", 211.0, false),
    ("reverse", 211.0, false),
    ("reverse", 211.0, false),
];

/// The section `auto1` along `line`, cut from the whole track of `pass0`, with
/// one activity per pass, a day apart and the first the oldest.
fn graded_section(
    path: &str,
    sport: &str,
    line: &[crate::GpsPoint],
    passes: &[GradedPass],
) -> crate::persistence::PersistentEngine {
    let ids: Vec<String> = (0..passes.len()).map(|i| format!("pass{i}")).collect();
    let efforts: Vec<Effort> = ids
        .iter()
        .enumerate()
        .map(|(i, id)| (id.as_str(), sport, (passes.len() - i) as i64, &[][..]))
        .collect();
    let mut engine = section_detail_engine(path, &efforts);
    for (id, (direction, seconds, excluded)) in ids.iter().zip(passes) {
        engine
            .add_activity(id.clone(), line.to_vec(), sport.to_string())
            .expect("track");
        engine
            .db
            .execute(
                "UPDATE activity_metrics SET moving_time = ?2 WHERE activity_id = ?1",
                rusqlite::params![id, *seconds as i64],
            )
            .expect("moving time");
        engine
            .db
            .execute(
                "INSERT INTO section_activities (section_id, activity_id, direction,
                     start_index, end_index, distance_meters, lap_time, lap_pace,
                     coverage, excluded)
                 VALUES ('auto1', ?1, ?2, 0, ?3, 1000.0, ?4, ?5, 1.0, ?6)",
                rusqlite::params![
                    id,
                    direction,
                    line.len() as u32,
                    seconds,
                    1000.0 / seconds,
                    excluded
                ],
            )
            .expect("pass");
    }
    engine
        .db
        .execute(
            "UPDATE sections SET polyline_json = ?1, distance_meters = 1000.0, sport_type = ?2,
                    representative_activity_id = 'pass0', rep_start_index = 0,
                    rep_end_index = ?3
             WHERE id = 'auto1'",
            rusqlite::params![
                serde_json::to_string(line).expect("line"),
                sport,
                line.len() as u32
            ],
        )
        .expect("line");
    engine
}

/// Scenario: a run section run both ways has its tracks stored through the
/// bridge with a height per point.
///
/// Expected behaviour: the tracks keep those heights as recorded elevation,
/// owed to no elevation pass, and the section offers the grade-adjusted scale.
#[test]
fn heights_stored_with_a_track_offer_the_grade_adjusted_scale() {
    let _serial = crate::test_globals::serial_global_state();
    let _suspended = crate::persistence::sections::conditioning::suspend_detection();
    let dir = tempfile::TempDir::new().expect("tempdir");
    let path = dir.path().join("stored_heights.db");
    let path = path.to_str().expect("utf-8");
    let flat = kilometre(None);
    let passes = UP_AND_DOWN;
    let engine = graded_section(path, "Run", &flat, &passes);
    // No cached line, so the section reads the stretch of its reference track.
    engine
        .db
        .execute("UPDATE sections SET polyline_json = '[]'", [])
        .expect("no cached line");
    drop(engine);
    assert!(crate::persistence::persistent_engine_ffi::persistent_engine_init(path.to_string()));

    let ids: Vec<String> = (0..passes.len()).map(|i| format!("pass{i}")).collect();
    let (mut coords, mut heights, mut times) = (Vec::new(), Vec::new(), Vec::new());
    for (direction, seconds, _) in passes {
        let mut line = kilometre(Some(0.05));
        if direction == "reverse" {
            line.reverse();
        }
        for (i, p) in line.iter().enumerate() {
            coords.extend([p.latitude, p.longitude]);
            heights.push(p.elevation.expect("height"));
            times.push((i as f64 * seconds / 100.0).round() as u32);
        }
    }
    let offsets: Vec<u32> = (0..passes.len()).map(|i| (i * flat.len()) as u32).collect();
    crate::objects::activities::ActivityManager::new()
        .add(
            ids.clone(),
            coords,
            offsets.clone(),
            vec!["Run".to_string(); passes.len()],
            heights,
        )
        .expect("the add");
    crate::persistence::with_persistent_engine(|engine| {
        engine.set_time_streams_flat(&ids, &times, &offsets);
    })
    .expect("engine");

    crate::persistence::with_persistent_engine(|engine| {
        assert_eq!(
            engine.elevation_source_of_track("pass0"),
            Some(crate::persistence::ELEVATION_SOURCE_DEVICE)
        );
        assert_eq!(
            engine.elevation_state_of_track("pass0"),
            Some(crate::persistence::ELEVATION_STATE_FETCHED)
        );
        let data = performance_detail(engine, 0, None);
        assert_eq!(data.grade_adjusted_withheld, None);
        assert!(data.grade_adjusted.is_some());
    })
    .expect("engine");
}

/// A read as JSON without its grade-adjusted answer.
fn without_grade_adjusted(data: &crate::FfiSectionPerformanceData) -> serde_json::Value {
    let mut json = serde_json::to_value(data).expect("json");
    let fields = json.as_object_mut().expect("an object");
    assert!(fields.remove("gradeAdjusted").is_some());
    assert!(fields.remove("gradeAdjustedWithheld").is_some());
    json
}

/// Scenario: a kilometre on an even 5 % climb, run three times up at
/// 6:00 /km and three times down at 3:31 /km, which cost the same energy.
///
/// Expected behaviour: the six attempts read one adjusted speed within half a
/// per cent, with one trend, one histogram and one range over all six, and
/// every other field is what the same read gives with no elevation on the line.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn both_directions_of_a_climb_read_on_one_grade_adjusted_scale() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().expect("tempdir");
    let path = dir.path().join("grade_adjusted.db");
    let line = kilometre(Some(0.05));
    let mut engine = graded_section(path.to_str().expect("utf-8"), "Run", &line, &UP_AND_DOWN);

    let data = performance_detail(&mut engine, 0, None);
    assert_eq!(data.grade_adjusted_withheld, None);
    let adjusted = data.grade_adjusted.as_ref().expect("offered");

    let speeds: Vec<f64> = adjusted.attempts.iter().map(|a| a.speed).collect();
    assert_eq!(speeds.len(), 6);
    let slowest = speeds.iter().copied().fold(f64::INFINITY, f64::min);
    let quickest = speeds.iter().copied().fold(0.0, f64::max);
    assert!(quickest / slowest < 1.005, "{speeds:?}");
    // 1000 m in 360 s at C(0.05)/C(0), worked by hand from the published fit.
    assert!((speeds[0] - 3.6150).abs() < 0.005, "{speeds:?}");
    let pace = adjusted.attempts[0].speed_pace.as_ref().expect("pace text");
    assert!(pace.metric_text.starts_with("4:3"), "{pace:?}");

    let trend = adjusted.trend.as_ref().expect("six attempts have a trend");
    let days = |p: &crate::FfiSectionChartPoint| p.activity_date;
    assert_eq!(trend[0].time, days(&data.chart_data.points[0]));
    assert!((trend[trend.len() - 1].time - days(&data.chart_data.points[5])).abs() < 1.0);
    assert!(
        trend.iter().all(|p| (p.value - 3.615).abs() < 0.02),
        "flat through both"
    );
    assert_eq!(adjusted.histogram.binned, 6);
    assert!(
        speeds
            .iter()
            .all(|s| (adjusted.focus.low..=adjusted.focus.high).contains(s))
    );
    let drawn: Vec<&str> = data
        .chart_data
        .points
        .iter()
        .map(|p| p.lap_id.as_str())
        .collect();
    let joined: Vec<&str> = adjusted
        .attempts
        .iter()
        .map(|a| a.lap_id.as_str())
        .collect();
    assert_eq!(joined, drawn);

    let plain = without_grade_adjusted(&data);
    engine
        .db
        .execute(
            "UPDATE sections SET polyline_json = ?1 WHERE id = 'auto1'",
            [serde_json::to_string(&kilometre(None)).expect("line")],
        )
        .expect("bare line");
    let unadjusted = performance_detail(&mut engine, 0, None);
    assert!(unadjusted.grade_adjusted.is_none());
    assert_eq!(without_grade_adjusted(&unadjusted), plain);
}

/// The read of a [`graded_section`] over the whole record, in its own database.
fn graded_read(
    sport: &str,
    line: &[crate::GpsPoint],
    passes: &[GradedPass],
) -> crate::FfiSectionPerformanceData {
    let dir = tempfile::TempDir::new().expect("tempdir");
    let path = dir.path().join("graded.db");
    let mut engine = graded_section(path.to_str().expect("utf-8"), sport, line, passes);
    performance_detail(&mut engine, 0, None)
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_read_with_no_grade_adjusted_scale_says_why() {
    use crate::FfiGradeAdjustedWithheld as Why;
    let _serial = crate::test_globals::serial_global_state();
    let climb = kilometre(Some(0.05));
    let up = ("same", 360.0, false);
    let down = ("reverse", 211.0, false);
    let mut sparse = climb.clone();
    for point in sparse.iter_mut().step_by(2) {
        point.elevation = None;
    }

    let cases: [(&str, Vec<crate::GpsPoint>, &[GradedPass], Why); 8] = [
        ("Ride", climb.clone(), &UP_AND_DOWN, Why::Sport),
        ("Walk", climb.clone(), &UP_AND_DOWN, Why::Sport),
        ("Run", climb.clone(), &[up, up, up], Why::OneDirection),
        ("Run", climb.clone(), &[down, down, down], Why::OneDirection),
        ("Run", climb, &[up, down], Why::TooFewAttempts),
        ("Run", kilometre(None), &UP_AND_DOWN, Why::NoElevation),
        ("Run", sparse, &UP_AND_DOWN, Why::LowCoverage),
        ("Run", kilometre(Some(0.3)), &UP_AND_DOWN, Why::TooSteep),
    ];
    for (sport, line, passes, why) in cases {
        let data = graded_read(sport, &line, passes);
        assert_eq!(data.grade_adjusted_withheld, Some(why), "{sport}");
        assert!(data.grade_adjusted.is_none(), "{sport} {why:?}");
    }
}

/// Scenario: six runs and an excluded walk back down, then the three runs the
/// scale needs, with the only one down counted and then excluded.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_excluded_run_is_neither_adjusted_nor_counted_toward_the_scale() {
    let _serial = crate::test_globals::serial_global_state();
    let climb = kilometre(Some(0.05));
    let mut passes = UP_AND_DOWN.to_vec();
    // A walk back down, so a fit that held it would bend and widen.
    passes.push(("reverse", 900.0, true));
    let data = graded_read("Run", &climb, &passes);
    assert_eq!(data.excluded_points.len(), 1);
    let adjusted = data.grade_adjusted.expect("offered");
    assert_eq!(adjusted.attempts.len(), 6);
    assert_eq!(adjusted.histogram.binned, 6);
    let trend = adjusted.trend.expect("six counted runs");
    assert!(trend.iter().all(|p| (p.value - 3.615).abs() < 0.02));
    assert!(adjusted.focus.low > 3.0, "{:?}", adjusted.focus);

    let up = ("same", 360.0, false);
    let three = graded_read("Run", &climb, &[up, up, ("reverse", 211.0, false)]);
    let adjusted = three.grade_adjusted.expect("three runs, one down");
    assert_eq!(adjusted.attempts.len(), 3);
    assert!(adjusted.trend.is_none(), "three runs are no trend");
    let without = graded_read("Run", &climb, &[up, up, ("reverse", 211.0, true)]);
    assert_eq!(
        without.grade_adjusted_withheld,
        Some(crate::FfiGradeAdjustedWithheld::OneDirection)
    );
}

/// Scenario: a section line whose track still carries a terrain model's
/// heights, then one that names no track at all.
///
/// Expected behaviour: neither offers the scale, since nothing on the line was
/// recorded on the ground, and settling the track offers it.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_line_with_no_recorded_elevation_offers_no_grade_adjusted_scale() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().expect("tempdir");
    let path = dir.path().join("terrain_heights.db");
    let climb = kilometre(Some(0.05));
    let mut engine = graded_section(path.to_str().expect("utf-8"), "Run", &climb, &UP_AND_DOWN);
    let no_elevation = Some(crate::FfiGradeAdjustedWithheld::NoElevation);

    for (source, withheld) in [
        (crate::persistence::ELEVATION_SOURCE_CORRECTED, no_elevation),
        (crate::persistence::ELEVATION_SOURCE_DEVICE, None),
    ] {
        engine
            .record_elevation_source(&[("pass0".to_string(), source)])
            .expect("source");
        let data = performance_detail(&mut engine, 0, None);
        assert_eq!(data.grade_adjusted_withheld, withheld, "source {source}");
    }
    engine
        .db
        .execute("UPDATE sections SET rep_start_index = NULL", [])
        .expect("no reference");
    let data = performance_detail(&mut engine, 0, None);
    assert_eq!(data.grade_adjusted_withheld, no_elevation);
}

/// Scenario: one performance read of a section run both ways, run one way and
/// ridden both ways.
///
/// Expected behaviour: the line is read once for the first and not at all for
/// the others, which no line could serve.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_performance_read_takes_the_line_once_and_only_for_the_grade_adjusted_scale() {
    let _serial = crate::test_globals::serial_global_state();
    let climb = kilometre(Some(0.05));
    for (name, sport, passes, reads) in [
        ("both", "Run", &UP_AND_DOWN[..], 1),
        ("one_way", "Run", &UP_AND_DOWN[..3], 0),
        ("ridden", "Ride", &UP_AND_DOWN[..], 0),
    ] {
        let dir = tempfile::TempDir::new().expect("tempdir");
        let path = dir.path().join(format!("{name}.db"));
        let mut engine = graded_section(path.to_str().expect("utf-8"), sport, &climb, passes);
        DETAIL_SQL.lock().unwrap().clear();
        crate::test_trace::trace_statements!(engine.db, record_detail_sql);
        performance_detail(&mut engine, 0, None);
        crate::test_trace::untrace(&mut engine.db);
        let sql = DETAIL_SQL.lock().unwrap();
        let lines = sql
            .iter()
            .filter(|sql| sql.contains("polyline_blob"))
            .count();
        assert_eq!(lines, reads, "{name}: {sql:#?}");
    }
}

/// Scenario: a route of six whole runs along the same climb, three each way,
/// and one that strays outside the route's distance band.
///
/// Expected behaviour: the route answers as the section does, with its axis in
/// time: each attempt's time divided by its factor, the trend and the range in
/// seconds, and the straying run in none of them.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_route_reads_both_directions_on_one_grade_adjusted_time() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().expect("tempdir");
    let path = dir.path().join("grade_adjusted_route.db");
    let climb = kilometre(Some(0.05));
    let mut passes = UP_AND_DOWN.to_vec();
    passes.push(("same", 900.0, false));
    let engine = graded_section(path.to_str().expect("utf-8"), "Run", &climb, &passes);
    let ids: Vec<String> = (0..passes.len()).map(|i| format!("pass{i}")).collect();
    let members: Vec<&str> = ids.iter().map(String::as_str).collect();
    seed_route_group(&engine, "g1", &members);
    for (id, (direction, _, _)) in ids.iter().zip(&passes) {
        engine
            .db
            .execute(
                "UPDATE activity_matches SET direction = ?2 WHERE activity_id = ?1",
                rusqlite::params![id, direction],
            )
            .expect("direction");
    }
    engine
        .db
        .execute(
            "UPDATE activity_metrics SET distance = 3000.0 WHERE activity_id = 'pass6'",
            [],
        )
        .expect("strays");

    crate::persistence::read_cache::clear();
    let data = pooled::route_detail_performance(
        &engine.db,
        "g1",
        0,
        None,
        None,
        crate::persistence::sections::lap_curves::pooled::CurveRead::Held,
    );
    let adjusted = data.grade_adjusted.as_ref().unwrap_or_else(|| {
        panic!("withheld for {:?}", data.grade_adjusted_withheld);
    });
    let times: Vec<u32> = adjusted
        .attempts
        .iter()
        .filter_map(|a| a.time_secs)
        .collect();
    assert_eq!(times.len(), 6, "{:?}", adjusted.attempts);
    // 360 s up and 211 s down, each over its own factor.
    assert!(times.iter().all(|t| t.abs_diff(277) <= 1), "{times:?}");
    let trend = adjusted.trend.as_ref().expect("six counted runs");
    assert!(trend.iter().all(|p| (p.value - 276.6).abs() < 2.0));
    assert!((adjusted.focus.low..=adjusted.focus.high).contains(&276.6));
    assert!(adjusted.focus.low_pace.is_none(), "a time has no pace");
    assert_eq!(adjusted.histogram.binned, 6);
    assert_eq!(adjusted.histogram.unbinned_outside_band, 1);
    crate::persistence::read_cache::close();
}

/// Scenario: one section ridden twice, run once and hiked once in full,
/// with a run that covers only a fragment and a hike that covers a third.
///
/// Expected behaviour: the list row's count, the sum of the page's
/// per-sport counts and the page's sports all agree on the full passes.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_list_count_and_the_page_counts_agree_on_full_traversals() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().expect("tempdir");
    let path = dir.path().join("list_and_page_counts.db");
    let mut engine = section_detail_engine(
        path.to_str().expect("utf-8"),
        &[
            ("ride1", "Ride", 10, &[(200.0, false), (210.0, false)]),
            ("run1", "Run", 9, &[(400.0, false)]),
            ("hike1", "Hike", 8, &[(900.0, false)]),
        ],
    );
    for (id, direction, coverage, start) in
        [("run1", "partial", 1.0, 200), ("hike1", "same", 0.3, 300)]
    {
        engine
            .db
            .execute(
                "INSERT INTO section_activities (section_id, activity_id, direction,
                     start_index, end_index, distance_meters, lap_time, lap_pace,
                     coverage, excluded)
                 VALUES ('auto1', ?1, ?2, ?3, ?4, 250.0, 100.0, 2.5, ?5, 0)",
                rusqlite::params![id, direction, start, start + 20, coverage],
            )
            .expect("fragment");
    }

    let listed = crate::persistence::sections::queries::pooled::section_summaries_filtered(
        &engine.db,
        None,
        true,
        &std::collections::BTreeMap::new(),
    )
    .into_iter()
    .find(|s| s.id == "auto1")
    .expect("listed")
    .visit_count;
    let page = performance_detail(&mut engine, 0, None);

    let mut sports: Vec<&str> = page
        .sport_counts
        .iter()
        .map(|c| c.sport_type.as_str())
        .collect();
    sports.sort_unstable();
    assert_eq!(sports, ["Hike", "Ride", "Run"]);
    assert_eq!(page.sport_counts.iter().map(|c| c.count).sum::<u32>(), 4);
    assert_eq!(listed, 4);
}

/// Scenario: a section ridden, run, and walked where the walk's only lap
/// is excluded, then the run is retyped upstream to a hike.
///
/// Expected behaviour: the list row names the sports the page offers at all
/// time: the ride, the hike under its new type, and the walk whose lap can
/// still be restored.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_list_row_names_the_sports_the_page_offers() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().expect("tempdir");
    let path = dir.path().join("list_and_page_sports.db");
    let mut engine = section_detail_engine(
        path.to_str().expect("utf-8"),
        &[
            ("ride1", "Ride", 10, &[(200.0, false)]),
            ("run1", "Run", 9, &[(400.0, false)]),
            ("walk1", "Walk", 8, &[(900.0, true)]),
        ],
    );
    engine
        .db
        .execute(
            "UPDATE activity_metrics SET sport_type = 'Hike' WHERE activity_id = 'run1'",
            [],
        )
        .expect("retype");

    let row = crate::persistence::sections::queries::pooled::section_summaries_by_ids(
        &engine.db,
        &["auto1"],
        &std::collections::BTreeMap::new(),
    )
    .remove(0);
    let mut listed = row.sport_types;
    listed.sort_unstable();
    let mut offered: Vec<String> = performance_detail(&mut engine, 0, None)
        .sport_counts
        .into_iter()
        .map(|c| c.sport_type)
        .collect();
    offered.sort_unstable();
    assert_eq!(offered, ["Hike", "Ride", "Walk"]);
    assert_eq!(listed, offered);
}

/// Scenario: a library written before the complete-traversal rule, whose
/// triggers count every junction row and whose stored count includes a
/// fragment.
///
/// Expected behaviour: opening it replaces the triggers and recounts, so
/// the list row no longer counts the fragment.
#[test]
fn opening_a_library_with_fragment_counting_triggers_recounts_it() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().expect("tempdir");
    let path = dir.path().join("fragment_triggers.db");
    let path = path.to_str().expect("utf-8");
    {
        let engine = section_detail_engine(path, &[("ride1", "Ride", 10, &[(200.0, false)])]);
        engine
            .db
            .execute_batch(
                "DROP TRIGGER section_activities_visit_count_ai;
                 DROP TRIGGER section_activities_visit_count_section_au;
                 INSERT INTO section_activities (section_id, activity_id, direction,
                     start_index, end_index, distance_meters, lap_time, lap_pace,
                     coverage, excluded)
                 VALUES ('auto1', 'ride1', 'partial', 100, 120, 250.0, 100.0, 2.5, 1.0, 0);
                 UPDATE sections SET visit_count = 2;",
            )
            .expect("legacy state");
    }

    let engine = crate::persistence::PersistentEngine::new(path).expect("reopen");

    let count: u32 = engine
        .db
        .query_row(
            "SELECT visit_count FROM sections WHERE id = 'auto1'",
            [],
            |r| r.get(0),
        )
        .expect("count");
    assert_eq!(count, 1);
}

/// Scenario: a library written when the list row took the activity's own
/// sport and left out a sport whose laps are all excluded.
///
/// Expected behaviour: opening it recounts the stored sports, so the row
/// names the retyped sport and the restorable one the page offers.
#[test]
fn opening_a_library_with_stale_section_sports_recounts_them() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().expect("tempdir");
    let path = dir.path().join("stale_sports.db");
    let path = path.to_str().expect("utf-8");
    {
        let engine = section_detail_engine(
            path,
            &[
                ("run1", "Run", 9, &[(400.0, false)]),
                ("walk1", "Walk", 8, &[(900.0, true)]),
            ],
        );
        engine
            .db
            .execute_batch(
                "DROP TRIGGER activity_metrics_sports_ai;
                 DROP TRIGGER activity_metrics_sports_au;
                 UPDATE activity_metrics SET sport_type = 'Hike' WHERE activity_id = 'run1';
                 UPDATE sections SET sport_types = 'Run';",
            )
            .expect("legacy state");
    }

    let engine = crate::persistence::PersistentEngine::new(path).expect("reopen");

    let stored: String = engine
        .db
        .query_row(
            "SELECT sport_types FROM sections WHERE id = 'auto1'",
            [],
            |r| r.get(0),
        )
        .expect("sports");
    let mut sports: Vec<&str> = stored.split(',').collect();
    sports.sort_unstable();
    assert_eq!(sports, ["Hike", "Walk"]);
}

fn lap_ids(points: &[crate::FfiSectionChartPoint]) -> Vec<String> {
    let mut ids: Vec<String> = points.iter().map(|p| p.lap_id.clone()).collect();
    ids.sort();
    ids
}

/// Scenario: twelve rides of one section, each on a day with a stored
/// wellness row whose hrv rises with the ride's speed.
///
/// Expected behaviour: the screen read carries an hrv correlation over
/// twelve pairs, while a variable no row records is absent.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_section_performance_read_carries_wellness_correlations() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().expect("tempdir");
    let path = dir.path().join("section_correlations.db");
    let times: Vec<f64> = (0..12)
        .map(|i| 240.0 - 8.0 * ((i * 5) % 7) as f64)
        .collect();
    let laps: Vec<[(f64, bool); 1]> = times.iter().map(|t| [(*t, false)]).collect();
    let ids: Vec<String> = (0..12).map(|i| format!("ride{i}")).collect();
    let efforts: Vec<Effort> = (0..12)
        .map(|i| (ids[i].as_str(), "Ride", 20 - i as i64, &laps[i][..]))
        .collect();
    let mut engine = section_detail_engine(path.to_str().expect("utf-8"), &efforts);
    let now = chrono::Utc::now().timestamp();
    let rows: Vec<crate::persistence::wellness::WellnessRow> = (0..12)
        .map(|i| crate::persistence::wellness::WellnessRow {
            date: crate::persistence::sections::correlations::local_day(
                now - (20 - i as i64) * 86_400,
            )
            .expect("day"),
            ctl: None,
            atl: None,
            ramp_rate: None,
            hrv: Some(50.0 + 4.0 * ((i * 5) % 7) as f64 + (i % 3) as f64 * 0.4),
            resting_hr: None,
            weight: None,
            sleep_secs: None,
            sleep_score: None,
            soreness: None,
            fatigue: None,
            stress: None,
            mood: None,
            motivation: None,
            raw: None,
        })
        .collect();
    engine.upsert_wellness(&rows).expect("wellness");

    crate::persistence::read_cache::clear();
    let detail = pooled::section_detail_performance(
        &engine.db,
        "auto1",
        0,
        None,
        None,
        crate::persistence::sections::lap_curves::pooled::CurveRead::Held,
    );

    let hrv = detail
        .correlations
        .iter()
        .find(|c| c.direction == "same" && c.variable == "hrv")
        .expect("hrv is recorded");
    assert!(matches!(
        hrv.result,
        crate::FfiCorrelation::Mover { n: 12, .. }
    ));
    assert!(detail.correlations.iter().all(|c| c.variable == "hrv"));
    assert_eq!(detail.correlation_floor, 11);
}

fn wellness_row_with_hrv(date: String, hrv: f64) -> crate::persistence::wellness::WellnessRow {
    crate::persistence::wellness::WellnessRow {
        date,
        ctl: None,
        atl: None,
        ramp_rate: None,
        hrv: Some(hrv),
        resting_hr: None,
        weight: None,
        sleep_secs: None,
        sleep_score: None,
        soreness: None,
        fatigue: None,
        stress: None,
        mood: None,
        motivation: None,
        raw: None,
    }
}

/// Scenario: a busier section with a single ride and no wellness, and a
/// quieter section ridden twelve times with wellness rows.
///
/// Expected behaviour: the correlation example names the quieter section,
/// because the busier one shows none. A library of two bare rides names none.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_experimental_examples_name_sections_where_each_feature_shows() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().expect("tempdir");
    let path = dir.path().join("experimental_examples.db");
    let times: Vec<f64> = (0..12)
        .map(|i| 240.0 - 8.0 * ((i * 5) % 7) as f64)
        .collect();
    let laps: Vec<[(f64, bool); 1]> = times.iter().map(|t| [(*t, false)]).collect();
    let ids: Vec<String> = (0..12).map(|i| format!("ride{i}")).collect();
    let efforts: Vec<Effort> = (0..12)
        .map(|i| (ids[i].as_str(), "Ride", 20 - i as i64, &laps[i][..]))
        .collect();
    let mut engine = section_detail_engine(path.to_str().expect("utf-8"), &efforts);
    engine
        .db
        .execute(
            "UPDATE section_activities SET avg_hr = 150.0 + CAST(substr(activity_id, 5) AS INTEGER)",
            [],
        )
        .expect("heart rate");
    let polyline = serde_json::to_string(&track(30)).expect("polyline");
    engine
        .db
        .execute(
            "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                                   distance_meters, disabled, version, source_activity_id,
                                   visit_count)
             VALUES ('busy', 'auto', 'Busy Bare', 'Ride', ?1, 800.0, 0, 1, NULL, 99)",
            rusqlite::params![polyline],
        )
        .expect("busy section");
    let now = chrono::Utc::now().timestamp();
    let rows: Vec<_> = (0..12)
        .map(|i| {
            wellness_row_with_hrv(
                crate::persistence::sections::correlations::local_day(
                    now - (20 - i as i64) * 86_400,
                )
                .expect("day"),
                50.0 + 2.0 * i as f64 + (i % 3) as f64 * 0.4,
            )
        })
        .collect();
    engine.upsert_wellness(&rows).expect("wellness");

    crate::persistence::read_cache::clear();
    let (examples, reads) = scan_examples(&engine.db);
    assert_eq!(
        examples.section_correlation_section_id.as_deref(),
        Some("auto1")
    );
    assert_eq!(reads, 1, "the bare section is never read");

    let bare_path = dir.path().join("experimental_examples_bare.db");
    let bare = section_detail_engine(
        bare_path.to_str().expect("utf-8"),
        &[
            ("ride_a", "Ride", 3, &[(200.0, false)]),
            ("ride_b", "Ride", 4, &[(205.0, false)]),
        ],
    );
    crate::persistence::read_cache::clear();
    assert_eq!(
        experimental_examples(&bare.db),
        crate::FfiExperimentalExamples::default()
    );
}

/// Scenario: a section run both ways on a climb, and a busier copy of it with
/// no elevation on its line.
///
/// Expected behaviour: the grade-adjusted example is the one its page offers
/// the view on, and a library run one way only reads no section for it.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_grade_adjusted_example_is_the_busiest_section_offered_the_view() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().expect("tempdir");
    let climb = kilometre(Some(0.05));
    let path = dir.path().join("grade_adjusted_example.db");
    let engine = graded_section(path.to_str().expect("utf-8"), "Run", &climb, &UP_AND_DOWN);
    add_sections_ridden_like_auto1(&engine.db, 1);
    engine
        .db
        .execute(
            "UPDATE sections SET visit_count = 99 WHERE id = 'busy0'",
            [],
        )
        .expect("busier");

    crate::persistence::read_cache::clear();
    let (examples, reads) = scan_examples(&engine.db);
    assert_eq!(examples.grade_adjusted_section_id.as_deref(), Some("auto1"));
    assert_eq!(reads, 2, "the busier one first");

    let path = dir.path().join("grade_adjusted_one_way.db");
    let one_way = graded_section(
        path.to_str().expect("utf-8"),
        "Run",
        &climb,
        &UP_AND_DOWN[..3],
    );
    crate::persistence::read_cache::clear();
    assert_eq!(
        scan_examples(&one_way.db),
        (crate::FfiExperimentalExamples::default(), 0)
    );
}

/// The examples scan, with the number of sections it read in full.
fn scan_examples(conn: &rusqlite::Connection) -> (crate::FfiExperimentalExamples, usize) {
    let mut reads = 0;
    let examples = experimental_examples_with(conn, |section_id| {
        reads += 1;
        pooled::section_detail_performance(
            conn,
            section_id,
            0,
            None,
            None,
            crate::persistence::sections::lap_curves::pooled::CurveRead::Held,
        )
    });
    (examples, reads)
}

/// Twelve rides of the section the examples story names as `auto1`.
fn twelve_rides(path: &str) -> crate::persistence::PersistentEngine {
    let laps: Vec<[(f64, bool); 1]> = (0..12).map(|i| [(240.0 - 4.0 * i as f64, false)]).collect();
    let ids: Vec<String> = (0..12).map(|i| format!("ride{i}")).collect();
    let efforts: Vec<Effort> = (0..12)
        .map(|i| (ids[i].as_str(), "Ride", 20 - i as i64, &laps[i][..]))
        .collect();
    section_detail_engine(path, &efforts)
}

/// Gives `count` more visible sections the traversals of `auto1`, each
/// with a visit count one below the last, so the first is the busiest.
fn add_sections_ridden_like_auto1(conn: &rusqlite::Connection, count: usize) {
    let polyline = serde_json::to_string(&track(30)).expect("polyline");
    for i in 0..count {
        let id = format!("busy{i}");
        conn.execute(
            "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                                   distance_meters, disabled, version, source_activity_id,
                                   visit_count)
             VALUES (?1, 'auto', ?1, 'Ride', ?2, 800.0, 0, 1, NULL, ?3)",
            rusqlite::params![id, polyline, 100 - i as i64],
        )
        .expect("busy section");
        conn.execute(
            "INSERT INTO section_activities (section_id, activity_id, direction,
                 start_index, end_index, distance_meters, lap_time, lap_pace,
                 coverage, excluded)
             SELECT ?1, activity_id, direction, start_index, end_index,
                    distance_meters, lap_time, lap_pace, coverage, excluded
             FROM section_activities WHERE section_id = 'auto1'",
            rusqlite::params![id],
        )
        .expect("busy traversals");
    }
}

/// Scenario: twenty visible sections, each ridden twelve times, with no
/// heart rate and no wellness rows.
///
/// Expected behaviour: the correlation can show on none of them, so no
/// section is read in full.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_experimental_examples_read_no_section_when_no_feature_can_show() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().expect("tempdir");
    let path = dir.path().join("experimental_examples_unfeatured.db");
    let engine = twelve_rides(path.to_str().expect("utf-8"));
    add_sections_ridden_like_auto1(&engine.db, 19);

    crate::persistence::read_cache::clear();
    let (examples, reads) = scan_examples(&engine.db);
    assert_eq!(reads, 0);
    assert_eq!(examples, crate::FfiExperimentalExamples::default());
}

/// Scenario: twenty visible sections, each ridden twelve times, with heart
/// rate on the traversals of one of them and no wellness rows.
///
/// Expected behaviour: no section is read in full and no correlation is
/// named, because no wellness row exists.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_experimental_examples_read_no_section_without_wellness() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().expect("tempdir");
    let path = dir.path().join("experimental_examples_heart_rate.db");
    let engine = twelve_rides(path.to_str().expect("utf-8"));
    add_sections_ridden_like_auto1(&engine.db, 19);
    engine
        .db
        .execute(
            "UPDATE section_activities SET avg_hr = 150.0 + CAST(substr(activity_id, 5) AS INTEGER)
             WHERE section_id = 'auto1'",
            [],
        )
        .expect("heart rate");

    crate::persistence::read_cache::clear();
    let (examples, reads) = scan_examples(&engine.db);
    assert_eq!(reads, 0);
    assert_eq!(examples.section_correlation_section_id, None);
}

/// Scenario: one section ridden twelve times, with wellness rows on the
/// days of its two oldest rides only.
///
/// Expected behaviour: the section is named for the correlation. The judge
/// reports a too-few row for it, which the page shows, so the scan's gate
/// must not ask for the minimum number of pairs.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_correlation_with_too_few_pairs_still_names_its_section() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().expect("tempdir");
    let path = dir.path().join("experimental_examples_too_few.db");
    let mut engine = twelve_rides(path.to_str().expect("utf-8"));
    let now = chrono::Utc::now().timestamp();
    let rows: Vec<_> = [20_i64, 19]
        .into_iter()
        .map(|days_ago| {
            wellness_row_with_hrv(
                crate::persistence::sections::correlations::local_day(now - days_ago * 86_400)
                    .expect("day"),
                55.0,
            )
        })
        .collect();
    engine.upsert_wellness(&rows).expect("wellness");

    crate::persistence::read_cache::clear();
    let (examples, reads) = scan_examples(&engine.db);
    assert_eq!(reads, 1);
    assert_eq!(
        examples.section_correlation_section_id.as_deref(),
        Some("auto1")
    );
}

/// Scenario: a section has rides this month, one ride excluded in 2024,
/// and a run excluded this month. The athlete picks one month, the Ride
/// chip, and turns on show excluded.
///
/// Expected behaviour: the excluded attempts shown are the ones inside the
/// range and the sport, so the axis does not stretch back to 2024 and a
/// run is not drawn as a ride. Picking all time brings the old one back.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_excluded_attempts_follow_the_range_and_the_sport() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().expect("tempdir");
    let path = dir.path().join("excluded_range.db");
    let mut engine = section_detail_engine(
        path.to_str().expect("utf-8"),
        &[
            ("ride_now", "Ride", 5, &[(200.0, false)]),
            ("ride_old", "Ride", 700, &[(190.0, true)]),
            ("ride_x", "Ride", 2, &[(260.0, true)]),
            ("run_x", "Run", 3, &[(400.0, true)]),
        ],
    );

    let month = performance_detail(&mut engine, 30, Some("Ride"));
    assert_eq!(lap_ids(&month.excluded_points), vec!["ride_x_lap0"]);
    assert_eq!(lap_ids(&month.chart_data.points), vec!["ride_now_lap0"]);

    let all = performance_detail(&mut engine, 0, Some("Ride"));
    assert_eq!(
        lap_ids(&all.excluded_points),
        vec!["ride_old_lap0", "ride_x_lap0"]
    );

    // With no chip asked, which is how the screen opens, the run is still
    // another sport's attempt: the section has been run, even if every
    // run is excluded, so the answer is for the rides alone.
    let opened = performance_detail(&mut engine, 30, None);
    assert_eq!(opened.sport_type.as_deref(), Some("Ride"));
    assert_eq!(lap_ids(&opened.excluded_points), vec!["ride_x_lap0"]);
}

/// Scenario: a section ridden five days ago and 700 days ago (that lap
/// excluded), and walked once 700 days ago, the walk excluded. The athlete
/// picks one month.
///
/// Expected behaviour: the lap list holds only the recent ride, and the
/// walk is not offered, since neither has a lap in range. All time lists
/// them all again.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_lap_list_follows_the_range() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().expect("tempdir");
    let path = dir.path().join("laps_range.db");
    let mut engine = section_detail_engine(
        path.to_str().expect("utf-8"),
        &[
            ("ride_now", "Ride", 5, &[(200.0, false)]),
            ("ride_old", "Ride", 700, &[(190.0, true)]),
            ("walk_old", "Walk", 700, &[(900.0, true)]),
        ],
    );

    let month = performance_detail(&mut engine, 30, Some("Ride"));
    let listed: Vec<&str> = month
        .lap_records
        .iter()
        .map(|r| r.activity_id.as_str())
        .collect();
    assert_eq!(listed, vec!["ride_now"]);
    let sports: Vec<&str> = month
        .sport_counts
        .iter()
        .map(|c| c.sport_type.as_str())
        .collect();
    assert_eq!(sports, vec!["Ride"]);

    let all = performance_detail(&mut engine, 0, Some("Ride"));
    assert_eq!(all.lap_records.len(), 2);
}

/// Scenario: a section holding one timed pass and one pass that crosses
/// no gate, so it has no lap time.
///
/// Expected behaviour: the lap list holds both, the untimed one as a
/// partial lap with no time, never the record, and the chart and the
/// record read only the timed pass. The sport's count is both passes, as
/// the list shows them.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_untimed_pass_is_listed_as_a_partial_lap() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().expect("tempdir");
    let path = dir.path().join("untimed_pass.db");
    let mut engine = section_detail_engine(
        path.to_str().expect("utf-8"),
        &[
            ("ride_timed", "Ride", 3, &[(200.0, false)]),
            ("ride_gap", "Ride", 4, &[(210.0, false)]),
        ],
    );
    engine
        .db
        .execute(
            "UPDATE section_activities SET lap_time = NULL, lap_pace = NULL
             WHERE activity_id = 'ride_gap'",
            [],
        )
        .expect("untime");

    let detail = performance_detail(&mut engine, 0, Some("Ride"));
    let listed: Vec<&crate::SectionLap> = detail
        .lap_records
        .iter()
        .flat_map(|r| r.laps.iter())
        .collect();
    let shape: Vec<(&str, &str, f64)> = listed
        .iter()
        .map(|l| (l.id.as_str(), l.direction.as_str(), l.time))
        .collect();
    assert_eq!(
        shape,
        vec![
            ("ride_gap_lap0", "partial", 0.0),
            ("ride_timed_lap0", "same", 200.0),
        ]
    );
    assert!(!listed[0].is_record);
    assert_eq!(lap_ids(&detail.chart_data.points), vec!["ride_timed_lap0"]);
    assert_eq!(detail.performances.records.len(), 1);
    let counts: Vec<(String, u32)> = detail
        .sport_counts
        .iter()
        .map(|c| (c.sport_type.clone(), c.count))
        .collect();
    assert_eq!(
        counts,
        vec![("Ride".to_string(), 2)],
        "the count is every pass in scope, the one with no time too"
    );
}

/// Scenario: a section ridden and run, and walked once, the walk
/// excluded.
///
/// Expected behaviour: the walk keeps a pill, at no laps, so its excluded
/// lap can be found under it and restored.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_sport_with_every_lap_excluded_keeps_its_pill() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().expect("tempdir");
    let path = dir.path().join("excluded_sport.db");
    let mut engine = section_detail_engine(
        path.to_str().expect("utf-8"),
        &[
            ("ride_a", "Ride", 3, &[(200.0, false)]),
            ("ride_b", "Ride", 4, &[(205.0, false)]),
            ("run_a", "Run", 5, &[(400.0, false)]),
            ("walk_a", "Walk", 6, &[(900.0, true)]),
        ],
    );

    let opened = performance_detail(&mut engine, 0, None);
    let counts: Vec<(String, u32)> = opened
        .sport_counts
        .iter()
        .map(|c| (c.sport_type.clone(), c.count))
        .collect();
    assert_eq!(
        counts,
        vec![
            ("Ride".to_string(), 2),
            ("Run".to_string(), 1),
            ("Walk".to_string(), 0)
        ]
    );

    let walk = performance_detail(&mut engine, 0, Some("Walk"));
    let laps: Vec<(String, bool)> = walk
        .lap_records
        .iter()
        .flat_map(|r| r.laps.iter().map(|l| (l.id.clone(), l.excluded)))
        .collect();
    assert_eq!(laps, vec![("walk_a_lap0".to_string(), true)]);
}

/// Scenario: a section's record was set two years ago. The athlete picks
/// one month.
///
/// Expected behaviour: the performances the summary card and the stats
/// rows read are the month's, the same laps the chart plots, so Best and
/// Avg are figures in the chart above them.
#[test]
fn the_performances_follow_the_range() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().expect("tempdir");
    let path = dir.path().join("ranged_best.db");
    let mut engine = section_detail_engine(
        path.to_str().expect("utf-8"),
        &[
            ("old_pr", "Ride", 700, &[(150.0, false)]),
            ("this_month_a", "Ride", 10, &[(240.0, false)]),
            ("this_month_b", "Ride", 4, &[(250.0, false)]),
        ],
    );

    let month = performance_detail(&mut engine, 30, None);
    let best = month
        .performances
        .best_forward_record
        .as_ref()
        .expect("a best this month");
    assert_eq!(best.best_time, 240.0);
    let stats = month.performances.forward_stats.as_ref().expect("stats");
    assert_eq!(stats.count, 2);
    assert_eq!(stats.avg_time, Some(245.0));
    assert_eq!(month.performances.records.len(), 2);
    assert_eq!(
        month
            .calendar_summary
            .as_ref()
            .map(|c| c.forward_pr.as_ref().map(|p| p.best_time)),
        Some(Some(150.0)),
        "the calendar stays on the whole record"
    );

    let all = performance_detail(&mut engine, 0, None);
    assert_eq!(
        all.performances
            .best_forward_record
            .as_ref()
            .map(|b| b.best_time),
        Some(150.0)
    );
}

/// Scenario: a section's record was set two years ago and the athlete rode
/// it twice this month. The athlete picks one month, then all time.
///
/// Expected behaviour: the month's best is not the record, so the engine
/// says so, and all time says it is.
#[test]
fn a_ranged_best_is_a_record_only_when_it_is_the_whole_record() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().expect("tempdir");
    let path = dir.path().join("ranged_record.db");
    let mut engine = section_detail_engine(
        path.to_str().expect("utf-8"),
        &[
            ("old_pr", "Ride", 700, &[(150.0, false)]),
            ("this_month_a", "Ride", 10, &[(240.0, false)]),
            ("this_month_b", "Ride", 4, &[(250.0, false)]),
        ],
    );

    let month = performance_detail(&mut engine, 30, None);
    assert!(
        !month.best_forward_is_record,
        "a month's best is not the record"
    );
    assert!(
        !month.best_reverse_is_record,
        "no reverse lap, no reverse record"
    );

    let all = performance_detail(&mut engine, 0, None);
    assert!(all.best_forward_is_record, "all time holds the record");
}

/// Expected behaviour: a record set inside the range is the record.
#[test]
fn a_record_set_in_the_range_is_flagged_on_that_range() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().expect("tempdir");
    let path = dir.path().join("ranged_record_set.db");
    let mut engine = section_detail_engine(
        path.to_str().expect("utf-8"),
        &[
            ("older", "Ride", 700, &[(300.0, false)]),
            ("this_month", "Ride", 4, &[(240.0, false)]),
        ],
    );

    let month = performance_detail(&mut engine, 30, None);
    assert!(month.best_forward_is_record);
}

/// Expected behaviour: a lone lap has beaten nothing, and two laps tied at
/// the fastest time have beaten each other nowhere.
#[test]
fn a_lone_or_tied_best_is_not_a_record() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().expect("tempdir");

    let lone_path = dir.path().join("lone.db");
    let mut lone = section_detail_engine(
        lone_path.to_str().expect("utf-8"),
        &[("only", "Ride", 4, &[(240.0, false)])],
    );
    assert!(!performance_detail(&mut lone, 0, None).best_forward_is_record);
    crate::persistence::read_cache::clear();

    let tied_path = dir.path().join("tied.db");
    let mut tied = section_detail_engine(
        tied_path.to_str().expect("utf-8"),
        &[
            ("first", "Ride", 9, &[(240.0, false)]),
            ("second", "Ride", 4, &[(240.0, false)]),
        ],
    );
    assert!(!performance_detail(&mut tied, 0, None).best_forward_is_record);
}

/// Expected behaviour: each direction is judged against its own laps, so a
/// reverse record stands beside a forward lap that has beaten nothing.
#[test]
fn each_direction_is_judged_on_its_own_laps() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().expect("tempdir");
    let path = dir.path().join("directions.db");
    let mut engine = section_detail_engine(
        path.to_str().expect("utf-8"),
        &[
            ("forward_once", "Ride", 20, &[(100.0, false)]),
            ("back_slow", "Ride", 10, &[(260.0, false)]),
            ("back_fast", "Ride", 4, &[(240.0, false)]),
        ],
    );
    engine
        .db
        .execute(
            "UPDATE section_activities SET direction = 'reverse'
             WHERE activity_id IN ('back_slow', 'back_fast')",
            [],
        )
        .expect("reverse");

    let all = performance_detail(&mut engine, 0, None);
    assert!(!all.best_forward_is_record, "one forward lap beat nothing");
    assert!(all.best_reverse_is_record, "240 s beats 260 s in reverse");
}

/// Scenario: a lapped cross-sport section. Two rides this month, one ride
/// last year, and one run this month that lapped it three times.
///
/// Expected behaviour: the pills count laps per sport over the range the
/// header counts, with the exclusions the chart applies, so on one month
/// they read Ride 2 and Run 3, and the header under the Run chip reads 3.
#[test]
fn the_sport_counts_are_laps_over_the_range() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().expect("tempdir");
    let path = dir.path().join("sport_counts.db");
    let mut engine = section_detail_engine(
        path.to_str().expect("utf-8"),
        &[
            ("ride_a", "Ride", 3, &[(200.0, false)]),
            ("ride_b", "Ride", 6, &[(210.0, false), (220.0, true)]),
            ("ride_old", "Ride", 400, &[(205.0, false)]),
            (
                "run_a",
                "Run",
                2,
                &[(400.0, false), (410.0, false), (420.0, false)],
            ),
        ],
    );

    let month = performance_detail(&mut engine, 30, Some("Run"));
    let counts: Vec<(String, u32)> = month
        .sport_counts
        .iter()
        .map(|c| (c.sport_type.clone(), c.count))
        .collect();
    assert_eq!(
        counts,
        vec![("Ride".to_string(), 2), ("Run".to_string(), 3)],
        "outings order the pills, laps fill them"
    );
    assert_eq!(month.chart_data.points.len(), 3);

    let all = performance_detail(&mut engine, 0, Some("Run"));
    assert_eq!(all.sport_counts[0].count, 3, "rides over all time");

    // A fragment of the run's ground is a row the section's visit count
    // holds and the chart refuses, so at all time too the count under the
    // Run chip is the chart's.
    engine
        .db
        .execute(
            "INSERT INTO section_activities (section_id, activity_id, direction,
                 start_index, end_index, distance_meters, lap_time, lap_pace, coverage)
             VALUES ('auto1', 'run_a', 'same', 160, 170, 200.0, 90.0, 2.2, 0.25)",
            [],
        )
        .expect("fragment");
    engine.invalidate_perf_cache();
    let all = performance_detail(&mut engine, 0, Some("Run"));
    let run = all
        .sport_counts
        .iter()
        .find(|c| c.sport_type == "Run")
        .expect("a Run pill");
    assert_eq!(run.count, 3);
    assert_eq!(all.chart_data.points.len(), 3);
}

/// Scenario: a section with one timed ride, a fragment of its ground
/// that has no lap time, and a pass that crosses no gate and is stored as
/// a partial overlap.
///
/// Expected behaviour: the pill counts what the section's list row counts,
/// so neither untimed row is added; the lap list still shows the pass that
/// crosses no gate.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn untimed_fragments_are_not_in_the_sport_count() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().expect("tempdir");
    let path = dir.path().join("untimed_fragments.db");
    let mut engine = section_detail_engine(
        path.to_str().expect("utf-8"),
        &[("ride_a", "Ride", 3, &[(200.0, false)])],
    );
    engine
        .db
        .execute_batch(
            "INSERT INTO section_activities (section_id, activity_id, direction,
                 start_index, end_index, distance_meters, lap_time, lap_pace, coverage)
             VALUES ('auto1', 'ride_a', 'same', 160, 170, 300.0, NULL, NULL, 0.3);
             INSERT INTO section_activities (section_id, activity_id, direction,
                 start_index, end_index, distance_meters, lap_time, lap_pace, coverage)
             VALUES ('auto1', 'ride_a', 'partial', 200, 210, 900.0, NULL, NULL, 0.9);",
        )
        .expect("untimed rows");
    engine.invalidate_perf_cache();

    let listed: u32 = engine
        .db
        .query_row(
            &crate::persistence::schema::visit_count_sql("'auto1'"),
            [],
            |r| r.get(0),
        )
        .expect("visit count");
    let data = performance_detail(&mut engine, 0, Some("Ride"));
    let ride = data
        .sport_counts
        .iter()
        .find(|c| c.sport_type == "Ride")
        .expect("a Ride pill");
    assert_eq!(ride.count, listed);
    assert_eq!(ride.count, 1);
}

/// Scenario: a section ridden twice, run three laps and hiked twice, the
/// hikes crossing no gate so they have no lap time.
///
/// Expected behaviour: the hike is still offered, counted by its passes in
/// the range, so the sport menu lists all three. A hike older than the
/// range is not offered.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_sport_with_only_untimed_passes_in_range_is_offered() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().expect("tempdir");
    let path = dir.path().join("untimed_sport.db");
    let mut engine = section_detail_engine(
        path.to_str().expect("utf-8"),
        &[
            ("ride_a", "Ride", 3, &[(200.0, false)]),
            ("ride_b", "Ride", 6, &[(210.0, false)]),
            (
                "run_a",
                "Run",
                2,
                &[(400.0, false), (410.0, false), (420.0, false)],
            ),
            ("hike_a", "Hike", 4, &[(900.0, false)]),
            ("hike_b", "Hike", 5, &[(910.0, false)]),
            ("hike_old", "Hike", 400, &[(920.0, false)]),
        ],
    );
    engine
        .db
        .execute(
            "UPDATE section_activities SET lap_time = NULL, lap_pace = NULL
             WHERE activity_id LIKE 'hike%'",
            [],
        )
        .expect("untime");
    engine.invalidate_perf_cache();

    let month = performance_detail(&mut engine, 30, None);
    let mut counts: Vec<(String, u32)> = month
        .sport_counts
        .iter()
        .map(|c| (c.sport_type.clone(), c.count))
        .collect();
    counts.sort();
    assert_eq!(
        counts,
        vec![
            ("Hike".to_string(), 2),
            ("Ride".to_string(), 2),
            ("Run".to_string(), 3)
        ]
    );
    assert_eq!(month.sport_type.as_deref(), Some("Run"));
}

/// Scenario: a section run recently and ridden once over a year ago.
///
/// Expected behaviour: over a month the ride has no lap in range and no
/// excluded lap, so it is not offered, and with no chip asked the answer is
/// for the run even when the ride has the most outings.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_sport_with_no_lap_in_range_is_not_offered() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().expect("tempdir");
    let path = dir.path().join("range_empty.db");
    let mut engine = section_detail_engine(
        path.to_str().expect("utf-8"),
        &[
            ("run_a", "Run", 2, &[(400.0, false)]),
            ("ride_old_a", "Ride", 400, &[(200.0, false)]),
            ("ride_old_b", "Ride", 401, &[(205.0, false)]),
        ],
    );

    let month = performance_detail(&mut engine, 30, None);
    let counts: Vec<(String, u32)> = month
        .sport_counts
        .iter()
        .map(|c| (c.sport_type.clone(), c.count))
        .collect();
    assert_eq!(counts, vec![("Run".to_string(), 1)]);
    assert_eq!(month.sport_type.as_deref(), Some("Run"));
    assert_eq!(month.chart_data.points.len(), 1);
}

/// Scenario: a section run twice and ridden once, opened with no chip.
///
/// Expected behaviour: a record is held within one sport, so the engine
/// answers for the sport with the most outings and says so, rather than
/// ranking the ride against the runs.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn with_no_sport_asked_a_mixed_section_answers_for_its_most_ridden_sport() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().expect("tempdir");
    let path = dir.path().join("default_sport.db");
    let mut engine = section_detail_engine(
        path.to_str().expect("utf-8"),
        &[
            ("run_a", "Run", 3, &[(400.0, false)]),
            ("run_b", "Run", 9, &[(390.0, false)]),
            ("ride_a", "Ride", 5, &[(65.0, false)]),
        ],
    );

    let detail = performance_detail(&mut engine, 0, None);
    assert_eq!(detail.sport_type.as_deref(), Some("Run"));
    assert_eq!(
        lap_ids(&detail.chart_data.points),
        vec!["run_a_lap0", "run_b_lap0"]
    );
    assert_eq!(detail.chart_data.best_time_secs, Some(390.0));
}

/// Scenario: a section ridden twice and run once, the run lapping it three
/// times, opened with no chip.
///
/// Expected behaviour: the default is the sport with the most traversals
/// in the range, so the run (3) opens ahead of the ride (2) and its chip
/// is the first offered.
#[test]
fn with_no_sport_asked_the_default_is_the_sport_with_most_traversals() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().expect("tempdir");
    let path = dir.path().join("default_by_traversals.db");
    let mut engine = section_detail_engine(
        path.to_str().expect("utf-8"),
        &[
            ("ride_a", "Ride", 3, &[(200.0, false)]),
            ("ride_b", "Ride", 6, &[(210.0, false)]),
            (
                "run_a",
                "Run",
                2,
                &[(400.0, false), (410.0, false), (420.0, false)],
            ),
        ],
    );

    let detail = performance_detail(&mut engine, 0, None);
    assert_eq!(detail.sport_type.as_deref(), Some("Run"));
    assert_eq!(detail.chart_data.points.len(), 3);
}

/// A section only one sport has taken answers for that sport, so the
/// screen formats it in that sport's units without a label to fall back on.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_single_sport_section_names_its_sport() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().expect("tempdir");
    let path = dir.path().join("single_sport.db");
    let mut engine = section_detail_engine(
        path.to_str().expect("utf-8"),
        &[("run_a", "Run", 3, &[(400.0, false)])],
    );

    let detail = performance_detail(&mut engine, 0, None);
    assert_eq!(detail.sport_type.as_deref(), Some("Run"));
    assert_eq!(detail.chart_data.points.len(), 1);

    // A sport the section has never seen answers nothing, and the one
    // pill still counts the sport that took it, so the screen can see
    // the chip it asked for is not offered.
    let ride = performance_detail(&mut engine, 0, Some("Ride"));
    assert_eq!(ride.sport_type.as_deref(), Some("Ride"));
    assert!(ride.chart_data.points.is_empty());
    let counts: Vec<(String, u32)> = ride
        .sport_counts
        .iter()
        .map(|c| (c.sport_type.clone(), c.count))
        .collect();
    assert_eq!(counts, vec![("Run".to_string(), 1)]);
}

/// Scenario: an activity crosses a section three times and the athlete
/// excludes the second lap.
///
/// Expected behaviour: the lap list still holds all three, the second
/// flagged excluded so it keeps its undo, while the records, the stats
/// and the chart count the other two.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_excluded_lap_stays_in_the_lap_list_flagged() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().expect("tempdir");
    let path = dir.path().join("lap_list.db");
    let mut engine = section_detail_engine(
        path.to_str().expect("utf-8"),
        &[(
            "loop",
            "Ride",
            3,
            &[(200.0, false), (205.0, false), (210.0, false)],
        )],
    );
    engine
        .exclude_section_lap("auto1", "loop", 50)
        .expect("exclude lap 2");

    let detail = performance_detail(&mut engine, 0, None);
    let laps: Vec<(u32, bool)> = detail
        .lap_records
        .iter()
        .flat_map(|r| r.laps.iter().map(|l| (l.start_index, l.excluded)))
        .collect();
    assert_eq!(laps, vec![(0, false), (50, true), (100, false)]);
    assert_eq!(
        detail.performances.forward_stats.as_ref().map(|s| s.count),
        Some(2)
    );
    assert_eq!(detail.chart_data.points.len(), 2);
    assert!(
        detail
            .performances
            .records
            .iter()
            .flat_map(|r| &r.laps)
            .all(|l| !l.excluded)
    );
}

fn track(n: usize) -> Vec<crate::GpsPoint> {
    (0..n)
        .map(|i| crate::GpsPoint {
            latitude: 46.0 + i as f64 * 0.001,
            longitude: 7.0,
            elevation: None,
        })
        .collect()
}

/// Scenario: the widget draws 150 points, and the writer runs on every
/// background transition and every settled sync. The whole track crossed
/// the FFI boundary each time so JavaScript could keep 150 of it.
///
/// Expected behaviour: the stride happens before the crossing, and produces
/// the same points the projection would have kept.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_long_track_crosses_at_the_cap_not_at_its_length() {
    let strided = stride_track(track(5_000), 150);

    assert!(
        strided.len() <= 151,
        "150 points, plus the last one the stride missed: {}",
        strided.len()
    );
    assert_eq!(strided[0].latitude, 46.0, "it starts where the ride did");
    assert_eq!(
        strided.last().unwrap().latitude,
        46.0 + 4_999.0 * 0.001,
        "and ends where it did: the outline closes on that point"
    );
}

/// A track already under the cap is handed over whole. Striding it would
/// throw away detail for nothing.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_short_track_is_not_strided() {
    assert_eq!(stride_track(track(100), 150).len(), 100);
    assert_eq!(stride_track(track(150), 150).len(), 150);
}

/// Zero is a caller asking for no cap, not for no points.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn no_cap_means_the_whole_track() {
    assert_eq!(stride_track(track(5_000), 0).len(), 5_000);
}

/// An empty track strides to nothing rather than panicking on its last
/// index.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_empty_track_strides_to_nothing() {
    assert!(stride_track(Vec::new(), 150).is_empty());
}

/// Scenario: the feed offers the account search on a session whose source
/// cannot answer it, and hides the offer only after a tap.
///
/// Expected behaviour: the bundle carries the held source's answer as read,
/// whatever the library holds.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_startup_bundle_says_whether_the_held_source_searches() {
    use tempfile::TempDir;

    let _serial = crate::test_globals::serial_global_state();
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("remote_search_bundle.db");
    let path = path.to_str().expect("utf-8");
    let engine = crate::persistence::PersistentEngine::new(path).expect("engine");

    let window = (1_699_000_000, 1_701_000_000, 1_698_000_000, 1_699_000_000);
    let ids: Vec<String> = Vec::new();
    let read = |remote_search| {
        pooled::startup_data(
            &engine.db,
            window.0,
            window.1,
            window.2,
            window.3,
            &ids,
            remote_search,
        )
        .remote_search
    };

    assert!(read(true));
    assert!(!read(false));

    crate::persistence::read_cache::close();
}

/// Scenario: the athlete hid the climb from the feed cards and put the
/// time first.
///
/// Expected behaviour: the feed's one read carries the card stats in the
/// order the cards draw them, hidden ones included for the editor.
#[test]
fn the_startup_bundle_carries_the_feed_card_stats_in_order() {
    use crate::persistence::screen_layout::{Screen, encode};
    use tempfile::TempDir;

    let _serial = crate::test_globals::serial_global_state();
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("feed_card_bundle.db");
    let path = path.to_str().expect("utf-8");
    let engine = crate::persistence::PersistentEngine::new(path).expect("engine");
    let window = (1_699_000_000, 1_701_000_000, 1_698_000_000, 1_699_000_000);
    let ids: Vec<String> = Vec::new();
    let read = || {
        pooled::startup_data(
            &engine.db, window.0, window.1, window.2, window.3, &ids, false,
        )
        .feed_card_blocks
        .into_iter()
        .map(|b| (b.id, b.shown))
        .collect::<Vec<_>>()
    };
    let pair = |id: &str, shown| (id.to_string(), shown);

    assert_eq!(
        read(),
        [
            pair("distance", true),
            pair("duration", true),
            pair("elevation", true)
        ]
    );

    let choice = |id: &str, shown| crate::FfiLayoutChoice {
        id: id.to_string(),
        shown,
    };
    crate::persistence::settings::set_settings_on(
        &engine.db,
        &[(
            Screen::FeedCard.settings_key().to_string(),
            encode(
                Screen::FeedCard,
                &[
                    choice("duration", true),
                    choice("distance", true),
                    choice("elevation", false),
                ],
            ),
        )],
    )
    .expect("store the layout");

    assert_eq!(
        read(),
        [
            pair("duration", true),
            pair("distance", true),
            pair("elevation", false)
        ]
    );

    crate::persistence::read_cache::close();
}

/// Scenario: the feed card drew its sparklines from a second engine call
/// beside the bundle it had already read.
///
/// Expected behaviour: the bundle carries them. An athlete with no
/// wellness gets `None` rather than an empty chart.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_startup_bundle_carries_the_card_sparklines() {
    use tempfile::TempDir;

    let _serial = crate::test_globals::serial_global_state();
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("sparkline_bundle.db");
    let path = path.to_str().expect("utf-8");
    let engine = crate::persistence::PersistentEngine::new(path).expect("engine");

    let window = (1_699_000_000, 1_701_000_000, 1_698_000_000, 1_699_000_000);
    let ids: Vec<String> = Vec::new();

    assert!(
        pooled::startup_data(
            &engine.db, window.0, window.1, window.2, window.3, &ids, false
        )
        .sparklines
        .is_none(),
        "an athlete with no wellness has no line to draw"
    );

    let today = crate::persistence::wellness::today_iso();
    engine
        .db
        .execute(
            "INSERT INTO wellness (date, ctl, atl, hrv, resting_hr) VALUES (?1, 70.0, 60.0, 55.0, 48.0)",
            rusqlite::params![today],
        )
        .expect("wellness");

    let data = pooled::startup_data(
        &engine.db, window.0, window.1, window.2, window.3, &ids, false,
    );
    let lines = data.sparklines.expect("a day of wellness");
    assert_eq!(lines.fitness, vec![70]);
    assert_eq!(lines.form, vec![10], "form is fitness less fatigue");

    crate::persistence::read_cache::close();
}

/// Scenario: the eFTP chart is read from the stored wellness bodies, and
/// with none stored it told the athlete to complete power activities.
///
/// Expected behaviour: the fitness screen read says the chart's window owes
/// its download until wellness is stored, and says it is loaded once a day
/// inside the window is, whether or not that day carries an estimate.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_fitness_screen_read_says_whether_the_eftp_window_was_downloaded() {
    use tempfile::TempDir;

    let _serial = crate::test_globals::serial_global_state();
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("fitness_screen_coverage.db");
    let path = path.to_str().expect("utf-8");
    let engine = crate::persistence::PersistentEngine::new(path).expect("engine");
    let today = "2026-06-30";
    let day = crate::FfiTimestampRange {
        start_ts: 1_782_777_600.0,
        end_ts: 1_782_863_999.0,
    };
    let windows = crate::FfiFitnessScreenWindows {
        heatmap_first_day: today.into(),
        heatmap_last_day: today.into(),
        months: day.clone(),
        now_wall_seconds: 1_782_820_800.0,
    };
    let read = |today| pooled::fitness_screen_data(&engine.db, today, &[], &windows).unwrap();

    let read_now = read(today);
    assert!(read_now.ftp_trend.history.is_empty());
    assert_eq!(
        read_now.ftp_trend_coverage,
        crate::RangeCoverage::NotFetched
    );

    let before_window = "2026-03-01";
    engine
        .db
        .execute(
            "INSERT INTO wellness (date, ctl, atl) VALUES (?1, 50.0, 40.0)",
            rusqlite::params![before_window],
        )
        .expect("wellness");
    assert_eq!(
        read(today).ftp_trend_coverage,
        crate::RangeCoverage::Empty,
        "wellness stored only before the chart's window"
    );

    engine
        .db
        .execute(
            "INSERT INTO wellness (date, ctl, atl) VALUES (?1, 50.0, 40.0)",
            rusqlite::params!["2026-06-29"],
        )
        .expect("wellness");
    let read_now = read(today);
    assert!(
        read_now.ftp_trend.history.is_empty(),
        "no day carries an estimate"
    );
    assert_eq!(read_now.ftp_trend_coverage, crate::RangeCoverage::Loaded);

    crate::persistence::read_cache::close();
}

/// An empty library has no latest activity or GPS track.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_pooled_widget_snapshot_survives_an_empty_library() {
    use tempfile::TempDir;

    let _serial = crate::test_globals::serial_global_state();
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("widget_empty.db");
    let path = path.to_str().expect("utf-8");
    let engine = crate::persistence::PersistentEngine::new(path).expect("engine");

    let snapshot = pooled::widget_snapshot_data(&engine.db, 0, 1, 0, 1, 42, 150);
    assert!(snapshot.latest.is_none());
    assert!(!snapshot.latest_is_pr);
    assert!(snapshot.latest_gps.is_empty());

    crate::persistence::read_cache::close();
}

/// A ride of `moving_time` seconds over a fixed distance.
fn widget_metric(id: &str, date: i64, moving_time: u32) -> crate::types::ActivityMetrics {
    crate::types::ActivityMetrics {
        activity_id: id.into(),
        name: id.into(),
        date,
        distance: 40_000.0,
        moving_time,
        elapsed_time: moving_time + 100,
        elevation_gain: 0.0,
        avg_hr: None,
        avg_power: None,
        sport_type: "Ride".into(),
        training_load: Some(42.0),
        ftp: None,
        power_zone_times: None,
        hr_zone_times: None,
    }
}

/// Fourteen rides over one route, one a day, `latest` the newest: the best
/// takes 3000 s and the newest 3095 s, so the newest is second.
fn seed_route_of_fourteen(engine: &mut crate::persistence::PersistentEngine) {
    let ids: Vec<String> = (0..14).map(|i| format!("a{i}")).collect();
    let metrics: Vec<_> = ids
        .iter()
        .enumerate()
        .map(|(i, id)| {
            let moving_time = match i {
                3 => 3_000,
                13 => 3_095,
                _ => 3_200 + i as u32,
            };
            widget_metric(id, 1_700_000_000 + i as i64 * 86_400, moving_time)
        })
        .collect();
    engine.set_activity_metrics(metrics).expect("metrics");
    engine
        .db
        .execute(
            "INSERT INTO route_groups (id, representative_id, activity_ids, sport_type, activity_count)
             VALUES ('g1', 'a0', ?1, 'Ride', 14)",
            rusqlite::params![serde_json::to_string(&ids).unwrap()],
        )
        .expect("group");
    for id in &ids {
        engine
            .db
            .execute(
                "INSERT INTO activity_matches (route_id, activity_id, match_percentage, direction)
                 VALUES ('g1', ?1, 100.0, 'same')",
                rusqlite::params![id],
            )
            .expect("match");
    }
    engine
        .db
        .execute(
            "INSERT INTO route_names (route_id, custom_name) VALUES ('g1', 'Lake loop')",
            [],
        )
        .expect("name");
}

#[test]
fn the_widget_read_ranks_the_latest_ride_second_of_fourteen_attempts() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().expect("tempdir");
    let path = dir.path().join("widget_route_standing.db");
    let mut engine =
        crate::persistence::PersistentEngine::new(path.to_str().unwrap()).expect("engine");
    seed_route_of_fourteen(&mut engine);

    let data = pooled::widget_snapshot_data(&engine.db, 0, 1, 0, 1, 42, 150);
    let route = data.latest_comparison.route.expect("the route it rode");
    assert_eq!(route.route_name, "Lake loop");
    assert_eq!(route.rank, Some(2));
    assert_eq!(route.attempt_count, 14);
    assert_eq!(route.time_delta_seconds, Some(95), "behind the 3000 s best");
    assert_eq!(route.prior_attempt_seconds.len(), 13);
    assert_eq!(route.prior_attempt_seconds[0], 3_200, "oldest first");
    assert_eq!(route.prior_attempt_seconds[3], 3_000, "a3 holds the best");
    assert_eq!(route.prior_attempt_seconds[4], 3_204, "a4 follows it");
    assert_eq!(
        data.latest_comparison.typical_load, None,
        "a matched route needs no typical load"
    );

    crate::persistence::read_cache::close();
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_widget_read_leaves_out_attempts_the_athlete_excluded_from_the_route() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().expect("tempdir");
    let path = dir.path().join("widget_route_excluded.db");
    let mut engine =
        crate::persistence::PersistentEngine::new(path.to_str().unwrap()).expect("engine");
    seed_route_of_fourteen(&mut engine);
    engine
        .db
        .execute(
            "UPDATE activity_matches SET excluded = 1 WHERE route_id = 'g1' AND activity_id = 'a5'",
            [],
        )
        .expect("exclusion");

    let route = pooled::widget_snapshot_data(&engine.db, 0, 1, 0, 1, 42, 150)
        .latest_comparison
        .route
        .expect("the route it rode");
    assert_eq!(route.attempt_count, 13);
    assert_eq!(route.prior_attempt_seconds.len(), 12);
    assert!(!route.prior_attempt_seconds.contains(&3_205));

    crate::persistence::read_cache::close();
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_widget_read_gives_a_lone_route_member_no_standing_and_falls_back_to_load() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().expect("tempdir");
    let path = dir.path().join("widget_route_alone.db");
    let mut engine =
        crate::persistence::PersistentEngine::new(path.to_str().unwrap()).expect("engine");
    let mut prior = widget_metric("prior", 1_700_000_000, 3_000);
    prior.training_load = Some(40.0);
    let latest = widget_metric("latest", 1_700_086_400, 3_000);
    engine
        .set_activity_metrics(vec![prior, latest])
        .expect("metrics");
    engine
        .db
        .execute(
            "INSERT INTO route_groups (id, representative_id, activity_ids, sport_type, activity_count)
             VALUES ('g1', 'latest', '[\"latest\"]', 'Ride', 1)",
            [],
        )
        .expect("group");

    let data = pooled::widget_snapshot_data(&engine.db, 0, 1, 0, 1, 42, 150);
    assert_eq!(data.latest_comparison.route, None);
    assert_eq!(data.latest_comparison.typical_load, Some(40.0));

    crate::persistence::read_cache::close();
}

/// The typical load is the median of the same sport's recorded loads in
/// the four weeks before the latest activity, the latest itself left out.
#[test]
fn the_widget_read_takes_the_typical_load_from_the_same_sport_in_the_four_weeks_before() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().expect("tempdir");
    let path = dir.path().join("widget_typical_load.db");
    let mut engine =
        crate::persistence::PersistentEngine::new(path.to_str().unwrap()).expect("engine");
    const DAY: i64 = 86_400;
    let latest_date = 1_700_000_000 + 40 * DAY;
    let ride = |id: &str, days_before: i64, sport: &str, load: Option<f64>| {
        let mut m = widget_metric(id, latest_date - days_before * DAY, 3_600);
        m.sport_type = sport.into();
        m.training_load = load;
        m
    };
    let mut latest = ride("latest", 0, "Ride", Some(90.0));
    latest.training_load = Some(90.0);
    engine
        .set_activity_metrics(vec![
            latest,
            ride("r1", 2, "Ride", Some(40.0)),
            ride("r2", 9, "Ride", Some(60.0)),
            ride("r3", 27, "Ride", Some(80.0)),
            ride("r4", 29, "Ride", Some(500.0)),
            ride("no_load", 5, "Ride", None),
            ride("zero_load", 6, "Ride", Some(0.0)),
            ride("a_run", 3, "Run", Some(300.0)),
        ])
        .expect("metrics");

    let data = pooled::widget_snapshot_data(&engine.db, 0, 1, 0, 1, 42, 150);
    assert_eq!(data.latest_comparison.route, None);
    assert_eq!(
        data.latest_comparison.typical_load,
        Some(60.0),
        "the median of 40, 60 and 80, not the 500 outside the window or the run"
    );

    crate::persistence::read_cache::close();
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_widget_read_has_no_typical_load_when_nothing_of_that_sport_came_before() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().expect("tempdir");
    let path = dir.path().join("widget_typical_none.db");
    let mut engine =
        crate::persistence::PersistentEngine::new(path.to_str().unwrap()).expect("engine");
    engine
        .set_activity_metrics(vec![widget_metric("only", 1_700_000_000, 3_600)])
        .expect("metrics");

    let data = pooled::widget_snapshot_data(&engine.db, 0, 1, 0, 1, 42, 150);
    assert_eq!(data.latest_comparison.typical_load, None);
    assert_eq!(data.latest_comparison.section_pr_count, 0);

    crate::persistence::read_cache::close();
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_widget_read_counts_the_sections_the_latest_activity_set_a_record_on() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().expect("tempdir");
    let path = dir.path().join("widget_section_prs.db");
    let mut engine =
        crate::persistence::PersistentEngine::new(path.to_str().unwrap()).expect("engine");
    engine
        .set_activity_metrics(vec![
            widget_metric("old", 1_700_000_000, 3_600),
            widget_metric("new", 1_700_086_400, 3_600),
        ])
        .expect("metrics");
    for (id, start) in [("old", 1_700_000_000_i64), ("new", 1_700_086_400)] {
        engine
            .db
            .execute(
                "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng,
                                          start_date, name, distance_meters, duration_secs)
                 VALUES (?1, 'Ride', 46.0, 46.1, 7.0, 7.1, ?2, ?1, 40000.0, 3600)",
                rusqlite::params![id, start],
            )
            .expect("activity");
    }
    // `fast` and `faster` are beaten by the new ride; `slow` is not.
    for section in ["fast", "faster", "slow"] {
        engine
            .db
            .execute(
                "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                                       distance_meters, disabled, version)
                 VALUES (?1, 'auto', ?1, 'Ride', '[]', 800.0, 0, 1)",
                rusqlite::params![section],
            )
            .expect("section");
    }
    for (section, activity, lap) in [
        ("fast", "old", 240.0),
        ("fast", "new", 230.0),
        ("faster", "old", 240.0),
        ("faster", "new", 200.0),
        ("slow", "old", 240.0),
        ("slow", "new", 250.0),
    ] {
        engine
            .db
            .execute(
                "INSERT INTO section_activities (section_id, activity_id, direction, start_index,
                                                 end_index, distance_meters, lap_time, lap_pace, excluded)
                 VALUES (?1, ?2, 'same', 0, 0, 800.0, ?3, ?4, 0)",
                rusqlite::params![section, activity, lap, 800.0 / lap],
            )
            .expect("traversal");
    }

    let data = pooled::widget_snapshot_data(&engine.db, 0, 1, 0, 1, 42, 150);
    assert_eq!(data.latest_comparison.section_pr_count, 2);

    crate::persistence::read_cache::close();
}

/// Scenario: the library holds a synced ride, a demo ride, a recording no
/// upload has answered, a tracked recording the server has named and a
/// trackless one it has named.
///
/// Expected behaviour: the detail read and every row of the feed page
/// carry the intervals.icu id a web link may name, and none for the demo
/// ride or the unanswered recording.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_screen_reads_carry_the_id_a_web_link_may_name() {
    let mut engine = crate::persistence::PersistentEngine::in_memory().expect("engine");
    let points = vec![
        crate::GpsPoint::new(46.0, 7.0),
        crate::GpsPoint::new(46.001, 7.001),
    ];
    let rows = [
        ("i901", Some("i901")),
        ("demo-ride-1", None),
        ("local-ride-1", None),
        ("local-ride-2", Some("i900")),
        ("local-ride-3", Some("i903")),
    ];
    for (offset, (key, _)) in rows.iter().enumerate() {
        if *key != "local-ride-3" {
            engine
                .add_activity(key.to_string(), points.clone(), "Ride".into())
                .expect("track");
        }
        engine
            .upsert_activity_bodies(&[(
                key.to_string(),
                1_700_000_000 - offset as i64 * 86_400,
                format!("{{\"id\":\"{key}\"}}"),
            )])
            .expect("body");
    }
    assert!(engine.record_upload("local-ride-2", "i900").unwrap());
    assert!(engine.record_upload("local-ride-3", "i903").unwrap());
    crate::persistence::ride_sources::hold_stored_rides(&engine.db);

    for (key, expected) in rows {
        assert_eq!(
            pooled::activity_detail_data(&engine.db, key, 1)
                .intervals_id
                .as_deref(),
            expected,
            "detail read of {key}"
        );
    }

    let page = crate::persistence::activities::pooled::feed_card_page(
        &engine.db,
        &crate::FfiActivityBodiesQuery {
            filters: Default::default(),
            oldest_ts: None,
            newest_ts: None,
            needle: String::new(),
            sport_families: Vec::new(),
            offset: 0,
            limit: None,
            min_distance: None,
            max_distance: None,
            min_moving_time: None,
            max_moving_time: None,
            sort: None,
        },
    )
    .expect("page");
    assert_eq!(page.cards.len(), rows.len());
    for (index, (key, expected)) in rows.iter().enumerate() {
        assert_eq!(page.cards[index].id, *key, "page row {index} is {key}");
        assert_eq!(
            page.cards[index].intervals_web_id.as_deref(),
            *expected,
            "page row of {key}"
        );
    }
}

/// Scenario: a ride moved the accepted eFTP to 262 W by 6 W, another ride
/// moved nothing, and a run has a recorded eFTP step and a critical speed
/// snapshot naming it as the run that raised it.
///
/// Expected behaviour: the ride's detail read carries the recorded step
/// (256 W before, 262 W after); the ride with no step and the run carry none,
/// since the power card states only a ride's eFTP step.
#[test]
fn activity_detail_reads_the_fitness_step_the_push_states() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().expect("tempdir");
    let path = dir.path().join("activity_step.db");
    let mut engine =
        crate::persistence::PersistentEngine::new(path.to_str().unwrap()).expect("engine");
    let mut run = widget_metric("run", 1_700_000_000, 600);
    run.sport_type = "Run".into();
    engine
        .set_activity_metrics(vec![
            widget_metric("stepped", 1_700_000_000, 600),
            widget_metric("flat", 1_700_086_400, 600),
            run,
        ])
        .expect("metrics");
    engine
        .set_eftp_change("stepped", 1_700_000_000, 262.0, 6.0, "stepped")
        .expect("step");
    engine
        .set_eftp_change("run", 1_700_000_000, 250.0, 4.0, "run")
        .expect("step");
    let day = 1_700_000_000 - 1_700_000_000 % 86_400;
    engine.save_pace_snapshot("Run", 3.70, None, None, day - 86_400, 42);
    engine.save_pace_snapshot("Run", 3.80, None, None, day, 42);
    engine
        .db
        .execute(
            "UPDATE pace_history SET activity_id = 'run' WHERE date = ?",
            [day],
        )
        .expect("the snapshot names the run");
    assert!(
        crate::persistence::fitness::derivations::pooled::activity_fitness_step(&engine.db, "run")
            .is_some_and(|step| step.unit == "m/s"),
        "the run carries a critical speed step"
    );

    let step = engine
        .activity_detail_data("stepped", 1)
        .fitness_step
        .expect("the ride's step");
    assert_eq!(
        (step.before, step.after, step.unit.as_str()),
        (256.0, 262.0, "W")
    );
    assert!(
        engine
            .activity_detail_data("flat", 1)
            .fitness_step
            .is_none()
    );
    assert!(engine.activity_detail_data("run", 1).fitness_step.is_none());
    crate::persistence::read_cache::close();
}

/// Scenario: a ride's entry reached the tray with a claim, and another ride's
/// run withheld its entry.
///
/// Expected behaviour: the ride's detail read carries the claim its delivered
/// entry made; the ride with only a withheld entry carries none.
#[test]
fn activity_detail_reads_the_claim_its_notification_made() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().expect("tempdir");
    let path = dir.path().join("activity_claim.db");
    let mut engine =
        crate::persistence::PersistentEngine::new(path.to_str().unwrap()).expect("engine");
    engine
        .set_activity_metrics(vec![
            widget_metric("claimed", 1_700_000_000, 600),
            widget_metric("quiet", 1_700_086_400, 600),
        ])
        .expect("metrics");
    let claim = crate::push::claims::Claim {
        rung: Some("section-pr"),
        sentence: Some("A record on the Quarry Lap".to_string()),
        settled: Some(true),
        ..Default::default()
    };
    for (id, placement) in [
        ("claimed", crate::push::runs::Placement::Post),
        ("quiet", crate::push::runs::Placement::Withhold),
    ] {
        let settled = crate::push::claims::Settled {
            activity_id: id,
            path: crate::push::claims::ClaimPath::Webhook,
            outcome: "posted",
            placement,
            title: "New record",
            body: "A record on the Quarry Lap",
        };
        crate::push::claims::write(&engine.db, &settled, &claim).expect("the claim");
    }

    let read = engine
        .activity_detail_data("claimed", 1)
        .notification_claim
        .expect("the ride's claim");
    assert_eq!(read.rung, "section-pr");
    assert_eq!(read.title, "New record");
    assert_eq!(read.sentence.as_deref(), Some("A record on the Quarry Lap"));
    assert!(
        engine
            .activity_detail_data("quiet", 1)
            .notification_claim
            .is_none()
    );
    crate::persistence::read_cache::close();
}

#[test]
fn activity_detail_reads_its_own_load_impact() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().expect("tempdir");
    let path = dir.path().join("activity_impact.db");
    let mut engine =
        crate::persistence::PersistentEngine::new(path.to_str().unwrap()).expect("engine");
    let mut first = widget_metric("first", 1_700_000_000, 600);
    first.training_load = Some(100.0);
    let mut second = widget_metric("second", 1_700_000_000, 600);
    second.training_load = Some(100.0);
    let mut missing = widget_metric("missing", 1_700_000_000, 600);
    missing.training_load = None;
    let mut strength = widget_metric("strength", 1_700_000_000, 600);
    strength.sport_type = "WeightTraining".into();
    strength.training_load = Some(22.0);
    engine
        .set_activity_metrics(vec![first, second, missing, strength])
        .expect("metrics");
    for id in ["first", "second"] {
        let impact = engine.activity_detail_data(id, 1).fitness_impact.unwrap();
        assert!((impact.fitness - 2.35283).abs() < 1e-5);
        assert!((impact.fatigue - 13.31221).abs() < 1e-5);
    }
    let impact = engine
        .activity_detail_data("strength", 1)
        .fitness_impact
        .unwrap();
    assert_eq!(impact.fitness, 0.0);
    assert!((impact.fatigue - 2.92869).abs() < 1e-5);
    assert!(
        engine
            .activity_detail_data("missing", 1)
            .fitness_impact
            .is_none()
    );
    assert!(
        engine
            .activity_detail_data("unknown", 1)
            .fitness_impact
            .is_none()
    );
    crate::persistence::read_cache::close();
}

/// Scenario: a library holds a pool swim whose file was read, one still
/// owed its file, one settled with no lengths, and a ride.
///
/// Expected behaviour: the detail read carries the read swim's five
/// lengths, says owed and none for the other two, carries nothing for the
/// ride, and the engine's path and the pooled reader answer the same.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn activity_detail_carries_a_pool_swims_lengths_on_both_paths() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().expect("tempdir");
    let path = dir.path().join("pool_swim_detail.db");
    let mut engine =
        crate::persistence::PersistentEngine::new(path.to_str().unwrap()).expect("engine");
    let swim = |id: &str| {
        let mut metric = widget_metric(id, 1_700_000_000, 600);
        metric.sport_type = "Swim".into();
        metric
    };
    engine
        .set_activity_metrics(vec![
            swim("read"),
            swim("owed"),
            swim("settled"),
            widget_metric("ride", 1_700_000_000, 600),
        ])
        .expect("metrics");
    let fixture = crate::fit::parse::parse_fit_pool_swim(&crate::fit::pool_swim_fit()).unwrap();
    engine.settle_pool_swim("read", &fixture).unwrap();
    engine
        .settle_pool_swim("settled", &crate::fit::FitPoolSwim::default())
        .unwrap();

    let read = engine.activity_detail_data("read", 1).pool_swim.unwrap();
    assert_eq!(read.state, crate::FfiPoolSwimState::Read);
    assert_eq!(read.lengths.len(), 5);
    assert!(!read.lengths[2].active, "the third length is the rest");
    assert_eq!(read.lengths[0].swolf, Some(43.0));
    assert_eq!(read.stroke_totals.len(), 2);
    assert_eq!(
        engine
            .activity_detail_data("owed", 1)
            .pool_swim
            .map(|p| p.state),
        Some(crate::FfiPoolSwimState::Owed)
    );
    assert_eq!(
        engine
            .activity_detail_data("settled", 1)
            .pool_swim
            .map(|p| p.state),
        Some(crate::FfiPoolSwimState::NoLengths)
    );
    assert_eq!(engine.activity_detail_data("ride", 1).pool_swim, None);
    for id in ["read", "owed", "settled", "ride"] {
        assert_eq!(
            engine.activity_detail_data(id, 1).pool_swim,
            pooled::activity_detail_data(&engine.db, id, 1).pool_swim,
            "{id} reads the same on both paths"
        );
    }
    crate::persistence::read_cache::close();
}

/// Scenario: an activity has metrics and no GPS row yet.
///
/// Expected behaviour: the library count includes it and the GPS-backed
/// set does not, and the map screen reports the library count rather than
/// a count of its own.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn library_count_includes_activities_without_gps_and_the_map_reads_it() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().expect("tempdir");
    let path = dir.path().join("library_count.db");
    let mut engine =
        crate::persistence::PersistentEngine::new(path.to_str().unwrap()).expect("engine");
    engine
        .set_activity_metrics(vec![widget_metric("pending", 1_700_000_000, 600)])
        .expect("metrics");

    let conn = rusqlite::Connection::open(&path).expect("open");
    let library = crate::persistence::activities::pooled::library_count(&conn).expect("count");
    let gps_set = crate::persistence::activities::pooled::activity_count(&conn).expect("count");
    let map = pooled::map_screen_data(
        &engine.db,
        &crate::FfiMapFilter {
            is_metric: true,
            ..crate::FfiMapFilter::window(1_699_000_000, 1_701_000_000)
        },
        pooled::MapLayers::default(),
    );

    assert_eq!(library, 1);
    assert_eq!(gps_set, 0);
    assert_eq!(map.activity_count, library);
    crate::persistence::read_cache::close();
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn engine_stats_library_count_includes_activities_without_gps() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().expect("tempdir");
    let path = dir.path().join("stats_library.db");
    let mut engine =
        crate::persistence::PersistentEngine::new(path.to_str().unwrap()).expect("engine");
    engine
        .set_activity_metrics(vec![
            widget_metric("a1", 1_700_000_000, 600),
            widget_metric("a2", 1_700_100_000, 900),
        ])
        .expect("metrics");

    let stats = crate::persistence::pooled_stats(&engine.db).unwrap();
    assert_eq!(stats.activity_count, 0);
    assert_eq!(stats.library_count, 2);
    assert_eq!(engine.stats().unwrap().library_count, 2);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn test_map_screen_counts_demo_metrics_before_gps_arrives() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().expect("tempdir");
    let path = dir.path().join("map_demo.db");
    let mut engine =
        crate::persistence::PersistentEngine::new(path.to_str().unwrap()).expect("engine");
    engine
        .set_activity_metrics(vec![widget_metric("a1", 1_700_000_000, 600)])
        .expect("metrics");

    let pooled = pooled::map_screen_data(
        &engine.db,
        &crate::FfiMapFilter {
            is_metric: true,
            ..crate::FfiMapFilter::window(1_699_000_000, 1_701_000_000)
        },
        pooled::MapLayers::default(),
    );
    assert_eq!(pooled.activity_count, 1);
    assert!(pooled.activities.is_empty());
    crate::persistence::read_cache::close();
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn test_map_sport_filter_uses_current_metrics_sport() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().expect("tempdir");
    let path = dir.path().join("map_sport.db");
    let mut engine =
        crate::persistence::PersistentEngine::new(path.to_str().unwrap()).expect("engine");
    engine
        .add_activity("a1".into(), track(60), "Ride".into())
        .expect("track");
    let mut metric = widget_metric("a1", 1_700_000_000, 600);
    metric.sport_type = "GravelRide".into();
    engine.set_activity_metrics(vec![metric]).expect("metrics");

    let screen = pooled::map_screen_data(
        &engine.db,
        &crate::FfiMapFilter {
            sport_types: vec!["GravelRide".into()],
            is_metric: true,
            ..crate::FfiMapFilter::window(1_699_000_000, 1_701_000_000)
        },
        pooled::MapLayers::default(),
    );
    assert_eq!(screen.available_sport_types, vec!["GravelRide"]);
    assert_eq!(screen.activities.len(), 1);
    assert_eq!(screen.activities[0].sport_type, "GravelRide");
    crate::persistence::read_cache::close();
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn test_map_screen_filters_distance_edges_and_counts_unfiltered_window() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().expect("tempdir");
    let path = dir.path().join("map_distance.db");
    let mut engine =
        crate::persistence::PersistentEngine::new(path.to_str().unwrap()).expect("engine");
    let cases = [
        ("below", "Ride", 4_999.0, 1_700_000_000),
        ("edge", "Ride", 5_000.0, 1_700_000_000),
        ("short", "Run", 10_000.0, 1_700_000_000),
        ("long", "Unicycle", 50_000.0, 1_700_000_000),
        ("outside", "Ride", 6_000.0, 1_800_000_000),
    ];
    for (id, sport, _, _) in cases {
        engine
            .add_activity(id.into(), track(60), sport.into())
            .expect("track");
    }
    let mut metrics = Vec::new();
    for (id, sport, distance, date) in cases {
        let mut metric = widget_metric(id, date, 600);
        metric.sport_type = sport.into();
        metric.distance = distance;
        metrics.push(metric);
    }
    let mut no_gps = widget_metric("pending", 1_700_000_000, 600);
    no_gps.distance = 6_000.0;
    metrics.push(no_gps);
    engine.set_activity_metrics(metrics).expect("metrics");

    let screen = pooled::map_screen_data(
        &engine.db,
        &crate::FfiMapFilter {
            sport_types: vec!["Ride".into()],
            distance_band: crate::ffi_types::MapDistanceBand::XShort,
            is_metric: true,
            ..crate::FfiMapFilter::window(1_699_000_000, 1_701_000_000)
        },
        pooled::MapLayers::default(),
    );
    assert_eq!(screen.activity_count, 6);
    assert_eq!(screen.activities.len(), 1);
    assert_eq!(screen.activities[0].activity_id, "below");
    assert_eq!(
        screen
            .category_counts
            .iter()
            .find(|c| c.family == crate::FfiSportFamily::Ride)
            .unwrap()
            .count,
        2
    );
    assert_eq!(
        screen
            .category_counts
            .iter()
            .find(|c| c.family == crate::FfiSportFamily::Run)
            .unwrap()
            .count,
        1
    );
    assert_eq!(
        screen
            .category_counts
            .iter()
            .find(|c| c.family == crate::FfiSportFamily::Other)
            .unwrap()
            .count,
        1
    );

    let short = pooled::map_screen_data(
        &engine.db,
        &crate::FfiMapFilter {
            distance_band: crate::MapDistanceBand::Short,
            is_metric: true,
            ..crate::FfiMapFilter::window(1_699_000_000, 1_701_000_000)
        },
        pooled::MapLayers::default(),
    );
    assert_eq!(
        short
            .activities
            .iter()
            .map(|a| a.activity_id.as_str())
            .collect::<Vec<_>>(),
        vec!["edge"]
    );
    let medium = pooled::map_screen_data(
        &engine.db,
        &crate::FfiMapFilter {
            distance_band: crate::MapDistanceBand::Medium,
            is_metric: true,
            ..crate::FfiMapFilter::window(1_699_000_000, 1_701_000_000)
        },
        pooled::MapLayers::default(),
    );
    assert_eq!(
        medium
            .activities
            .iter()
            .map(|a| a.activity_id.as_str())
            .collect::<Vec<_>>(),
        vec!["short"]
    );
    let long = pooled::map_screen_data(
        &engine.db,
        &crate::FfiMapFilter {
            distance_band: crate::MapDistanceBand::Long,
            is_metric: true,
            ..crate::FfiMapFilter::window(1_699_000_000, 1_701_000_000)
        },
        pooled::MapLayers::default(),
    );
    assert_eq!(
        long.activities
            .iter()
            .map(|a| a.activity_id.as_str())
            .collect::<Vec<_>>(),
        vec!["long"]
    );
    let imperial = pooled::map_screen_data(
        &engine.db,
        &crate::FfiMapFilter {
            distance_band: crate::MapDistanceBand::Short,
            is_metric: false,
            ..crate::FfiMapFilter::window(1_699_000_000, 1_701_000_000)
        },
        pooled::MapLayers::default(),
    );
    assert_eq!(
        imperial
            .activities
            .iter()
            .map(|a| a.activity_id.as_str())
            .collect::<Vec<_>>(),
        vec!["below", "edge"]
    );
    crate::persistence::read_cache::close();
}

/// An engine whose map window holds one tracked activity per row, each with
/// the sport, name, distance in metres and moving time in seconds given.
fn engine_with_map_rows(
    dir: &tempfile::TempDir,
    rows: &[(&str, &str, &str, f64, u32)],
) -> crate::persistence::PersistentEngine {
    let path = dir.path().join("map_filter.db");
    let mut engine =
        crate::persistence::PersistentEngine::new(path.to_str().unwrap()).expect("engine");
    for (id, _, sport, _, _) in rows {
        engine
            .add_activity((*id).into(), track(60), (*sport).into())
            .expect("track");
    }
    let metrics = rows
        .iter()
        .map(|(id, name, sport, distance, moving_time)| {
            let mut metric = widget_metric(id, 1_700_000_000, *moving_time);
            metric.name = (*name).into();
            metric.sport_type = (*sport).into();
            metric.distance = *distance;
            metric
        })
        .collect();
    engine.set_activity_metrics(metrics).expect("metrics");
    engine
}

fn kept_ids(
    engine: &crate::persistence::PersistentEngine,
    filter: crate::FfiMapFilter,
) -> Vec<String> {
    let mut ids: Vec<String> =
        pooled::map_screen_data(&engine.db, &filter, pooled::MapLayers::default())
            .activities
            .into_iter()
            .map(|a| a.activity_id)
            .collect();
    ids.sort();
    ids
}

/// Scenario: the map filter bounds moving time and distance as the feed does.
///
/// Expected behaviour: both ends of a range keep their activity, one second
/// or metre outside either end drops it, and an unset bound keeps everything.
#[test]
fn the_map_filter_keeps_both_ends_of_a_duration_and_a_distance_range() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().expect("tempdir");
    let engine = engine_with_map_rows(
        &dir,
        &[
            ("short", "a", "Ride", 10_000.0, 1_799),
            ("low", "b", "Ride", 20_000.0, 1_800),
            ("high", "c", "Ride", 30_000.0, 3_600),
            ("long", "d", "Ride", 40_000.0, 3_601),
        ],
    );
    let window = crate::FfiMapFilter::window(1_699_000_000, 1_701_000_000);

    let by_time = crate::FfiMapFilter {
        min_moving_time: Some(1_800.0),
        max_moving_time: Some(3_600.0),
        ..window.clone()
    };
    assert_eq!(kept_ids(&engine, by_time), ["high", "low"]);

    let by_distance = crate::FfiMapFilter {
        min_distance: Some(20_000.0),
        max_distance: Some(30_000.0),
        ..window.clone()
    };
    assert_eq!(kept_ids(&engine, by_distance), ["high", "low"]);

    let open_ended = crate::FfiMapFilter {
        min_moving_time: Some(3_600.0),
        ..window
    };
    assert_eq!(kept_ids(&engine, open_ended), ["high", "long"]);
    crate::persistence::read_cache::close();
}

/// Scenario: an activity named with an accent, searched without one.
///
/// Expected behaviour: the map finds it, as the feed does, in either case.
#[test]
fn the_map_name_search_ignores_accents_and_case() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().expect("tempdir");
    let engine = engine_with_map_rows(
        &dir,
        &[
            ("accented", "\u{c9}palinges loop", "Ride", 10_000.0, 1_800),
            ("plain", "Lake loop", "Ride", 10_000.0, 1_800),
        ],
    );
    let window = crate::FfiMapFilter::window(1_699_000_000, 1_701_000_000);
    for needle in ["epalinges", "EPALINGES", " \u{e9}palinges "] {
        let filter = crate::FfiMapFilter {
            name_needle: needle.into(),
            ..window.clone()
        };
        assert_eq!(kept_ids(&engine, filter), ["accented"], "needle {needle:?}");
    }
    crate::persistence::read_cache::close();
}

/// Scenario: the Other chip is chosen, and the library holds a sport no
/// family lists.
///
/// Expected behaviour: the map keeps exactly the activities the chip's own
/// count includes, and a family keeps its own sports only.
#[test]
fn the_map_keeps_a_sport_no_family_lists_under_other() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().expect("tempdir");
    let engine = engine_with_map_rows(
        &dir,
        &[
            ("ride", "a", "Ride", 10_000.0, 1_800),
            ("run", "b", "Run", 10_000.0, 1_800),
            ("odd", "c", "Unicycle", 10_000.0, 1_800),
        ],
    );
    let window = crate::FfiMapFilter::window(1_699_000_000, 1_701_000_000);
    let other = crate::FfiMapFilter {
        sport_families: vec![crate::FfiSportFamily::Other],
        ..window.clone()
    };

    let screen = pooled::map_screen_data(&engine.db, &other, pooled::MapLayers::default());
    let counted = screen
        .category_counts
        .iter()
        .find(|c| c.family == crate::FfiSportFamily::Other)
        .unwrap()
        .count;
    assert_eq!(screen.activities.len() as u32, counted);
    assert_eq!(kept_ids(&engine, other), ["odd"]);

    let rides_and_runs = crate::FfiMapFilter {
        sport_families: vec![crate::FfiSportFamily::Ride, crate::FfiSportFamily::Run],
        ..window.clone()
    };
    assert_eq!(kept_ids(&engine, rides_and_runs), ["ride", "run"]);
    assert_eq!(kept_ids(&engine, window), ["odd", "ride", "run"]);
    crate::persistence::read_cache::close();
}

/// Scenario: the library holds an activity whose track has not arrived, so
/// it has a metrics row and no GPS.
///
/// Expected behaviour: the activity, route and section detail reads count
/// the metrics rows, including the activity without GPS.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_detail_reads_count_metrics_rows_without_gps() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().expect("tempdir");
    let path = dir.path().join("count_parity.db");
    let path = path.to_str().expect("utf-8");
    crate::persistence::read_pool::bind(path);
    let mut engine = engine_with_a_traversed_section(path);
    engine
        .set_activity_metrics(vec![widget_metric("no_track", 1_700_172_800, 600)])
        .expect("metrics");
    seed_route_group(&engine, "g1", &["a1", "a2"]);
    engine.load_groups().expect("groups");
    engine.load_activity_matches().expect("matches");

    let activity = pooled::activity_detail_data(&engine.db, "a1", 1).activity_count;
    let route = pooled::route_detail_data(&engine.db, "g1").activity_count;
    let section = pooled::section_detail_data(&engine.db, "auto1").activity_count;

    assert_eq!(activity, 3, "activity detail");
    assert_eq!(route, 3, "route detail");
    assert_eq!(section, 3, "section detail");
    crate::persistence::read_cache::close();
}

/// Scenario: the route page opened from the routes list carries no
/// activity and no sport filter, and a route ridden in one sport only is
/// given no chip to pick one with.
///
/// Expected behaviour: its best is still there.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn test_route_detail_opened_from_the_list_has_a_best() {
    use tempfile::TempDir;

    let _serial = crate::test_globals::serial_global_state();
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("route_from_list.db");
    let mut engine =
        crate::persistence::PersistentEngine::new(path.to_str().unwrap()).expect("engine");
    for (id, points) in [("a1", 60), ("a2", 80)] {
        engine
            .add_activity(id.into(), track(points), "Ride".into())
            .expect("add");
    }
    engine
        .set_activity_metrics(vec![
            widget_metric("a1", 1_700_000_000, 3_600),
            widget_metric("a2", 1_700_086_400, 3_500),
        ])
        .expect("metrics");
    seed_route_group(&engine, "g1", &["a1", "a2"]);
    engine.load_groups().expect("groups");
    engine.load_activity_matches().expect("matches");

    let read = pooled::route_detail_performance(
        &engine.db,
        "g1",
        0,
        None,
        None,
        crate::persistence::sections::lap_curves::pooled::CurveRead::Held,
    );
    let best = read
        .performances
        .best_forward_record
        .as_ref()
        .map(|p| p.activity_id.as_str());
    assert_eq!(best, Some("a2"));

    crate::persistence::read_cache::close();
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn test_route_detail_draws_stored_representative_after_reference_change() {
    use tempfile::TempDir;

    let _serial = crate::test_globals::serial_global_state();
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("route_representative.db");
    let mut engine =
        crate::persistence::PersistentEngine::new(path.to_str().unwrap()).expect("engine");
    let long_track = track(60);
    let short_track = long_track[30..32].to_vec();
    engine
        .add_activity("long".into(), long_track.clone(), "Ride".into())
        .expect("long activity");
    engine
        .add_activity("short".into(), short_track.clone(), "Ride".into())
        .expect("short activity");
    seed_route_group(&engine, "g1", &["long", "short"]);
    engine.load_groups().expect("groups");
    engine.load_activity_matches().expect("matches");

    let long_encoded = crate::persistence::codec::encode_polyline(&long_track);
    assert_eq!(
        pooled::route_detail_data(&engine.db, "g1").encoded_representative,
        long_encoded
    );

    engine
        .set_route_representative("g1", "short")
        .expect("set reference");
    let short_encoded = crate::persistence::codec::encode_polyline(&short_track);
    assert_eq!(
        pooled::route_detail_data(&engine.db, "g1").encoded_representative,
        short_encoded
    );
    crate::persistence::read_cache::close();
}

/// A route id nobody has returns an empty detail bundle.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_pooled_route_detail_is_empty_for_a_route_that_is_not_there() {
    use tempfile::TempDir;

    let _serial = crate::test_globals::serial_global_state();
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("route_missing.db");
    let path = path.to_str().expect("utf-8");
    let engine = crate::persistence::PersistentEngine::new(path).expect("engine");

    let detail = pooled::route_detail_data(&engine.db, "nope");
    assert!(detail.group.is_none());
    assert!(detail.map_signatures.is_empty());
    assert!(detail.encoded_representative.is_empty());

    crate::persistence::read_cache::close();
}

/// Scenario: the athlete names a detected section, then opens an activity
/// that crossed it. The row keeps the generated name, and the name the
/// athlete gave lives on the named overlay.
///
/// Expected behaviour: the encounters carry the athlete's name.
/// Scenario: the activity's Routes tab draws its route's representative
/// over the map. It read the representative's thirteen detail series for
/// that line, and downloaded them when they were not stored.
///
/// Expected behaviour: the activity read carries the representative's
/// stored signature, and nothing for an activity in no route.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_activity_detail_carries_its_routes_representative_signature() {
    use tempfile::TempDir;

    let _serial = crate::test_globals::serial_global_state();
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("activity_representative.db");
    let mut engine =
        crate::persistence::PersistentEngine::new(path.to_str().unwrap()).expect("engine");
    for id in ["leader", "follower", "loner"] {
        engine
            .add_activity(id.into(), track(60), "Ride".into())
            .expect("activity");
    }
    seed_route_group(&engine, "g1", &["leader", "follower"]);
    engine.load_groups().expect("groups");

    let signature =
        crate::persistence::routes::pooled::representative_polylines(&engine.db, &["leader"])
            .remove("leader")
            .expect("stored signature");
    assert!(!signature.is_empty());

    let detail = pooled::activity_detail_data(&engine.db, "follower", 1);
    assert_eq!(detail.route_groups.len(), 1);
    assert_eq!(detail.representative_signature, signature);
    assert_eq!(
        pooled::activity_detail_data(&engine.db, "leader", 1).representative_signature,
        signature
    );
    assert!(
        pooled::activity_detail_data(&engine.db, "loner", 1)
            .representative_signature
            .is_empty()
    );
    assert!(
        pooled::activity_detail_data(&engine.db, "follower", 3)
            .representative_signature
            .is_empty()
    );

    crate::persistence::read_cache::close();
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_activity_encounters_carry_the_corridor_name() {
    use tempfile::TempDir;

    let _serial = crate::test_globals::serial_global_state();
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("encounter_names.db");
    let path = path.to_str().expect("utf-8");
    let mut engine = engine_with_a_traversed_section(path);
    engine.load_sections().expect("sections");
    engine
        .set_section_name("auto1", Some("Col du Test"))
        .expect("name the section");

    let detail = pooled::activity_detail_data(&engine.db, "a1", 1);
    let names: Vec<&str> = detail
        .encounters
        .iter()
        .map(|e| e.section_name.as_str())
        .collect();
    assert_eq!(names, vec!["Col du Test"]);
    crate::persistence::read_cache::close();
}

/// Scenario: the same fortnight holds a re-cut on a section the athlete
/// renamed, on one with no name of its own, and on the lower part of a
/// split of a named section.
///
/// Expected behaviour: each change row carries the name the athlete is
/// shown for its section, so the feed needs no catalogue read to label it.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_insights_section_changes_carry_the_name_shown_for_the_section() {
    let _serial = crate::test_globals::serial_global_state();
    let mut engine = crate::persistence::PersistentEngine::in_memory().expect("engine");
    for (index, (id, section_type, name)) in [
        ("ridge", "auto", Some("Ridge Generated")),
        ("summit", "custom", Some("Harbour Climb")),
        ("lower", "auto", None),
        ("plain", "auto", None),
    ]
    .into_iter()
    .enumerate()
    {
        let polyline = serde_json::to_string(&track(30 + index * 5)).expect("polyline");
        engine
            .db
            .execute(
                "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                                       distance_meters, is_user_defined)
                 VALUES (?1, ?2, ?3, 'Ride', ?4, 800.0, ?5)",
                rusqlite::params![id, section_type, name, polyline, section_type == "custom"],
            )
            .expect("section");
    }
    engine
        .db
        .execute(
            "INSERT INTO section_history (section_id, at, kind, details)
             VALUES ('lower', '2026-01-01T00:00:00Z', 'formed',
                     '{\"split_from\":\"summit\",\"discriminator\":\"2\",\"line_order\":1}')",
            [],
        )
        .expect("birth");
    engine
        .set_section_name("ridge", Some("Col du Test"))
        .expect("rename");
    for id in ["ridge", "lower", "plain"] {
        engine
            .db
            .execute(
                "INSERT INTO section_history (section_id, at, kind, details)
                 VALUES (?1, datetime('now'), 'recut', NULL)",
                rusqlite::params![id],
            )
            .expect("recut");
    }

    let bundle = pooled::insights_data(&engine.db, &coverage_params());

    let mut shown: Vec<(&str, &str)> = bundle
        .recent_section_changes
        .iter()
        .map(|c| (c.section_id.as_str(), c.section_name.as_str()))
        .collect();
    shown.sort_unstable();
    let plain_number: u32 = engine
        .db
        .query_row(
            "SELECT number FROM section_numbers WHERE section_id = 'plain'",
            [],
            |row| row.get(0),
        )
        .expect("number");
    let plain_label = format!("{} {plain_number}", crate::persistence::get_section_word());
    assert_eq!(
        shown,
        vec![
            ("lower", "Harbour Climb / 1"),
            ("plain", plain_label.as_str()),
            ("ridge", "Col du Test"),
        ]
    );
    crate::persistence::read_cache::close();
}

/// Scenario: a re-cut on a section records the activity among those around
/// it, and the athlete opens that activity.
///
/// Expected behaviour: the activity screen read carries the change with its
/// section.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_activity_screen_carries_the_changes_that_name_it() {
    use tempfile::TempDir;

    let _serial = crate::test_globals::serial_global_state();
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("ledger_changes.db");
    let path = path.to_str().expect("utf-8");
    let mut engine = engine_with_a_traversed_section(path);
    engine.load_sections().expect("sections");
    engine
        .append_section_history("auto1", "recut", Some(r#"{"around":["a1"]}"#), None)
        .expect("history row");

    let detail = pooled::activity_detail_data(&engine.db, "a1", 1);
    let shape: Vec<(&str, &str)> = detail
        .ledger_changes
        .iter()
        .map(|c| (c.section_id.as_str(), c.relation.as_str()))
        .collect();
    assert_eq!(shape, vec![("auto1", "around")]);
    assert!(
        pooled::activity_detail_data(&engine.db, "unknown", 1)
            .ledger_changes
            .is_empty()
    );
    crate::persistence::read_cache::close();
}

/// Scenario: a section the athlete drew reaches the routes list and the
/// activity screen. Each surface decides what it offers (delete, rename,
/// reset) from the record's type.
///
/// Expected behaviour: the record says `custom` on the routes page and on
/// the activity screen.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_drawn_section_reads_as_custom_on_the_routes_and_activity_screens() {
    use tempfile::TempDir;

    let _serial = crate::test_globals::serial_global_state();
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("custom_type.db");
    let path = path.to_str().expect("utf-8");
    let mut engine = engine_with_a_traversed_section(path);
    engine.load_sections().expect("sections");
    let drawn = track(60)[10..50].to_vec();
    let custom = engine
        .create_section(crate::sections::CreateSectionParams {
            sport_type: "Ride".into(),
            distance_meters: tracematch::matching::calculate_route_distance(&drawn),
            polyline: drawn,
            name: Some("Drawn".into()),
            source_activity_id: Some("a1".into()),
            start_index: Some(10),
            end_index: Some(49),
        })
        .expect("draw a section");

    let type_on_routes = |screen: &crate::FfiRoutesScreenData| {
        screen
            .sections
            .iter()
            .find(|s| s.id == custom)
            .map(|s| s.section_type.clone())
    };
    let type_on_activity = |detail: &crate::FfiActivityDetailData| {
        let matched = detail
            .matched_sections
            .iter()
            .find(|s| s.id == custom)
            .map(|s| s.section_type.clone());
        let listed = detail
            .custom_sections
            .iter()
            .find(|s| s.id == custom)
            .map(|s| s.section_type.clone());
        matched.or(listed)
    };
    let query = crate::FfiRoutesScreenQuery::default();
    let routes_pooled = crate::persistence::pooled_routes_screen_data(&engine.db, query);
    let activity_pooled = pooled::activity_detail_data(&engine.db, "a1", 1);

    assert_eq!(type_on_routes(&routes_pooled).as_deref(), Some("custom"));
    assert_eq!(
        type_on_activity(&activity_pooled).as_deref(),
        Some("custom")
    );
    crate::persistence::read_cache::close();
}

/// Scenario: an activity has two custom sections, and the older one was
/// stored first.
///
/// Expected behaviour: the activity's custom sections come newest first, the
/// order the routes page lists them in, whatever order they were stored in.
#[test]
fn an_activitys_custom_sections_come_newest_first() {
    use tempfile::TempDir;

    let _serial = crate::test_globals::serial_global_state();
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("custom_order.db");
    let engine = engine_with_a_traversed_section(path.to_str().expect("utf-8"));
    let polyline = serde_json::to_string(&track(30)).expect("polyline");
    for (id, created_at) in [
        ("custom_older", "2026-01-01T00:00:00.000000000+00:00"),
        ("custom_newer", "2026-06-01T00:00:00.000000000+00:00"),
    ] {
        engine
            .db
            .execute(
                "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                                       distance_meters, disabled, version, source_activity_id,
                                       created_at)
                 VALUES (?1, 'custom', ?1, 'Ride', ?2, 800.0, 0, 1, 'a1', ?3)",
                rusqlite::params![id, polyline, created_at],
            )
            .expect("custom section");
    }

    let detail = pooled::activity_detail_data(&engine.db, "a1", 1);
    let ids: Vec<&str> = detail
        .custom_sections
        .iter()
        .map(|s| s.id.as_str())
        .collect();

    assert_eq!(ids, ["custom_newer", "custom_older"]);
    crate::persistence::read_cache::close();
}

/// Scenario: a route holds a 10 km ride, its representative, and a later
/// 5 km walk.
///
/// Expected behaviour: the detail read carries the representative's
/// distance, the figure the routes list shows, and its climbing, the
/// figure the route hero shows, never the walk's.
#[test]
fn test_route_detail_carries_the_representative_distance_and_climbing() {
    use tempfile::TempDir;

    let _serial = crate::test_globals::serial_global_state();
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("route_headline.db");
    let mut engine =
        crate::persistence::PersistentEngine::new(path.to_str().unwrap()).expect("engine");
    for (id, points) in [("a1", 60), ("a2", 80)] {
        engine
            .add_activity(id.into(), track(points), "Ride".into())
            .expect("add");
    }
    let mut ride = widget_metric("a1", 1_700_000_000, 3_600);
    ride.distance = 10_000.0;
    ride.elevation_gain = 236.0;
    let mut walk = widget_metric("a2", 1_700_086_400, 3_500);
    walk.distance = 5_000.0;
    walk.elevation_gain = 40.0;
    walk.sport_type = "Walk".into();
    engine
        .set_activity_metrics(vec![ride, walk])
        .expect("metrics");
    seed_route_group(&engine, "g1", &["a1", "a2"]);
    engine.load_groups().expect("groups");
    engine.load_activity_matches().expect("matches");

    let detail = pooled::route_detail_data(&engine.db, "g1");
    assert_eq!(detail.distance_meters, 10_000.0);
    assert_eq!(detail.elevation_gain_meters, 236.0);
    let unknown = pooled::route_detail_data(&engine.db, "nope");
    assert_eq!(unknown.distance_meters, 0.0);
    assert_eq!(unknown.elevation_gain_meters, 0.0);

    crate::persistence::read_cache::close();
}

/// Scenario: a route of three rides, one excluded.
///
/// Expected behaviour: the detail read carries the excluded ride as a row
/// with its id, name, date and moving time, so the page can name it
/// without a second read.
#[test]
fn test_route_detail_excluded_attempts_carry_name_date_and_time() {
    use tempfile::TempDir;

    let _serial = crate::test_globals::serial_global_state();
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("route_excluded_rows.db");
    let mut engine =
        crate::persistence::PersistentEngine::new(path.to_str().unwrap()).expect("engine");
    for id in ["a1", "a2", "a3"] {
        engine
            .add_activity(id.into(), track(60), "Ride".into())
            .expect("add");
    }
    let mut dawn = widget_metric("a2", 1_700_086_400, 3_456);
    dawn.name = "Dawn loop".into();
    engine
        .set_activity_metrics(vec![
            widget_metric("a1", 1_700_000_000, 3_600),
            dawn,
            widget_metric("a3", 1_700_172_800, 3_500),
        ])
        .expect("metrics");
    seed_route_group(&engine, "g1", &["a1", "a2", "a3"]);
    engine.load_groups().expect("groups");
    engine.load_activity_matches().expect("matches");
    engine
        .exclude_activity_from_route("g1", "a2")
        .expect("exclude");

    let detail = pooled::route_detail_data(&engine.db, "g1");
    assert_eq!(detail.excluded_attempts.len(), 1);
    let row = &detail.excluded_attempts[0];
    assert_eq!(row.activity_id, "a2");
    assert_eq!(row.name, "Dawn loop");
    assert_eq!(row.date, 1_700_086_400.0);
    assert_eq!(row.moving_time, 3_456);

    let unknown = pooled::route_detail_data(&engine.db, "nope");
    assert!(unknown.excluded_attempts.is_empty());

    crate::persistence::read_cache::close();
}

/// One group holding `members`, each matched forward, as detection writes
/// it.
fn seed_route_group(
    engine: &crate::persistence::PersistentEngine,
    group_id: &str,
    members: &[&str],
) {
    let ids: Vec<String> = members.iter().map(|m| m.to_string()).collect();
    engine
        .db
        .execute(
            "INSERT INTO route_groups (id, representative_id, activity_ids, sport_type)
             VALUES (?1, ?2, ?3, 'Ride')",
            rusqlite::params![group_id, members[0], serde_json::to_string(&ids).unwrap()],
        )
        .unwrap();
    for m in members {
        engine
            .db
            .execute(
                "INSERT INTO activity_matches (route_id, activity_id, match_percentage, direction)
                 VALUES (?1, ?2, 0.95, 'same')",
                rusqlite::params![group_id, m],
            )
            .unwrap();
    }
}

fn launch_window_engine(
    path: &str,
    recent_rides: usize,
    old_ride_days: Option<i64>,
) -> crate::persistence::PersistentEngine {
    let mut engine = crate::persistence::PersistentEngine::new(path).expect("engine");
    let now = chrono::Utc::now().timestamp();
    let mut bodies = Vec::new();
    for i in 0..recent_rides {
        bodies.push((
            format!("recent{i}"),
            now - (i as i64 + 1) * 86_400,
            "{}".to_string(),
        ));
    }
    if let Some(days) = old_ride_days {
        bodies.push(("old".to_string(), now - days * 86_400, "{}".to_string()));
    }
    let ids: Vec<String> = bodies.iter().map(|b| b.0.clone()).collect();
    let metrics = bodies
        .iter()
        .map(|b| crate::ActivityMetrics {
            activity_id: b.0.clone(),
            date: b.1,
            ..Default::default()
        })
        .collect();
    engine
        .store_synced_activity_bodies("i1", &bodies, &ids, metrics)
        .expect("bodies");
    engine
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn launch_data_reports_the_held_window_not_the_oldest_stored_ride() {
    let _serial = crate::test_globals::serial_global_state();
    let default = (chrono::Local::now().date_naive() - chrono::Duration::days(90)).to_string();
    let dir = tempfile::TempDir::new().expect("tempdir");

    let mut engine = launch_window_engine(
        dir.path().join("window_named.db").to_str().unwrap(),
        10,
        Some(4 * 365),
    );
    engine.sign_in_for_test("i1").expect("sign in");
    engine
        .set_setting(
            "__record_restore_pending",
            r#"[{"ground":{"rep_activity_id":"old"}}]"#,
        )
        .expect("pending record");
    let stats = engine.launch_data(None).unwrap();
    assert_eq!(stats.activity_window_oldest, default);
    assert!(stats.oldest_date.unwrap() < (chrono::Utc::now().timestamp() - 365 * 86_400) as f64);

    engine
        .record_activity_window(
            "i1",
            &(chrono::Local::now().date_naive() - chrono::Duration::days(3 * 365)).to_string(),
        )
        .expect("ask");
    let asked = (chrono::Local::now().date_naive() - chrono::Duration::days(3 * 365)).to_string();
    assert_eq!(
        engine.launch_data(None).unwrap().activity_window_oldest,
        asked
    );
    assert_eq!(engine.stats().unwrap().activity_window_oldest, asked);
}

/// The account belongs to the source row, so a launch over a library with a
/// connected source leaves no athlete stamp beside it.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn launch_data_writes_no_athlete_stamp_over_a_connected_source() {
    let _serial = crate::test_globals::serial_global_state();
    let mut engine = crate::persistence::PersistentEngine::in_memory().expect("engine");
    crate::persistence::library::sources::add(
        &engine.db,
        crate::persistence::library::sources::FfiSourceKind::Intervals,
        None,
        Some("i5"),
        1,
    )
    .expect("connect");

    engine.launch_data(None).unwrap();

    let stamped: i64 = engine
        .db
        .query_row(
            "SELECT count(*) FROM settings WHERE key = '__athlete_id'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(stamped, 0);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn launch_data_window_is_the_default_without_an_athlete_or_a_library() {
    let _serial = crate::test_globals::serial_global_state();
    let default = (chrono::Local::now().date_naive() - chrono::Duration::days(90)).to_string();
    let dir = tempfile::TempDir::new().expect("tempdir");

    let mut with_rides = launch_window_engine(
        dir.path().join("window_no_athlete.db").to_str().unwrap(),
        3,
        Some(4 * 365),
    );
    assert_eq!(
        with_rides.launch_data(None).unwrap().activity_window_oldest,
        default
    );

    let mut empty = crate::persistence::PersistentEngine::new(
        dir.path().join("window_empty.db").to_str().unwrap(),
    )
    .expect("engine");
    assert_eq!(
        empty.launch_data(None).unwrap().activity_window_oldest,
        default
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_activity_holds_a_record_by_a_section_pr_or_a_route_highlight_only() {
    use super::pooled::holds_a_record;

    let indicator = |indicator_type: &str| crate::FfiActivityIndicator {
        activity_id: "a1".into(),
        indicator_type: indicator_type.into(),
        target_id: "s1".into(),
        target_name: "Climb".into(),
        direction: "same".into(),
        lap_time: 120.0,
        trend: 0,
        label: "Climb".into(),
    };
    let highlight = |is_pr: bool| crate::FfiActivityRouteHighlight {
        activity_id: "a1".into(),
        route_id: "r1".into(),
        route_name: "Loop".into(),
        label: "Loop".into(),
        is_pr,
        trend: 0,
        trend_seconds: None,
        usual_gap_seconds: None,
        usual_loss_seconds: None,
        time_delta_seconds: None,
        pr_improvement_seconds: None,
    };

    assert!(!holds_a_record(&[], &[]));
    assert!(!holds_a_record(&[highlight(false)], &[]));
    assert!(!holds_a_record(&[], &[indicator("section_trend")]));
    assert!(holds_a_record(&[], &[indicator("section_pr")]));
    assert!(holds_a_record(&[highlight(true)], &[]));
    assert!(holds_a_record(
        &[highlight(false)],
        &[indicator("section_trend"), indicator("section_pr")]
    ));
}

mod figure_origins {
    use crate::persistence::library_sources::FfiSourceKind;
    use crate::persistence::ride_parts::{Part, stamp};
    use crate::persistence::screens::pooled;
    use crate::persistence::{Origin, PersistentEngine};

    fn holding(id: &str, parts: &[(Part, Origin)]) -> PersistentEngine {
        let engine = PersistentEngine::in_memory().unwrap();
        for &(part, origin) in parts {
            stamp(&engine.db, id, part, origin, 10).unwrap();
        }
        engine
    }

    /// Scenario: a ride recorded on the phone that intervals.icu also holds,
    /// with a load Veloq worked out.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_held_recording_veloq_scored_reads_as_computed_here() {
        let id = "local-recording-r1";
        let engine = holding(
            id,
            &[
                (Part::Figures, Origin::Veloq),
                (Part::Zones, Origin::Veloq),
                (Part::Series, Origin::PHONE),
                (Part::ServerFigures, Origin::INTERVALS),
            ],
        );
        let read = pooled::activity_detail_data(&engine.db, id, 1);
        assert!(read.figures_computed_here);
        assert!(read.zones_computed_here);
        assert_eq!(read.figures_origin, None);
        assert_eq!(read.series_origin, Some(FfiSourceKind::Phone));
        assert!(!read.series_computed_here);
        assert!(read.server_figures);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_insights_read_counts_the_rides_each_side_scored() {
        let params = super::coverage_params();
        let recent = params.current_end as i64 - 86_400;
        let old = recent - i64::from(params.active_window_days) * 86_400;
        let engine = PersistentEngine::in_memory().unwrap();
        for (id, date, origin) in [
            ("src-file-a", recent, Origin::Veloq),
            ("src-file-b", recent, Origin::Veloq),
            ("i1", recent, Origin::INTERVALS),
            ("i2", old, Origin::INTERVALS),
        ] {
            engine
                .db
                .execute(
                    "INSERT INTO activity_metrics
                     (activity_id, name, date, distance, moving_time, elapsed_time,
                      elevation_gain, sport_type) VALUES (?1, 'Spin', ?2, 0, 0, 0, 0, 'Ride')",
                    rusqlite::params![id, date],
                )
                .unwrap();
            stamp(&engine.db, id, Part::Figures, origin, 10).unwrap();
        }
        let read = pooled::insights_data(&engine.db, &params);
        assert_eq!((read.veloq_scored_rides, read.served_rides), (2, 1));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_file_ride_with_a_served_load_reads_as_served() {
        let id = "src-file-0123456789abcdef";
        let engine = holding(
            id,
            &[
                (Part::Series, Origin::FILES),
                (Part::Figures, Origin::INTERVALS),
                (Part::ServerFigures, Origin::INTERVALS),
            ],
        );
        let read = pooled::activity_detail_data(&engine.db, id, 1);
        assert!(!read.figures_computed_here);
        assert_eq!(read.figures_origin, Some(FfiSourceKind::Intervals));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_garmin_series_keeps_its_origin_beside_served_figures() {
        let id = "i100";
        let engine = holding(
            id,
            &[
                (Part::Series, Origin::GARMIN),
                (Part::Figures, Origin::INTERVALS),
                (Part::Zones, Origin::INTERVALS),
            ],
        );
        let read = pooled::activity_detail_data(&engine.db, id, 1);
        assert_eq!(read.series_origin, Some(FfiSourceKind::Garmin));
        assert_eq!(read.figures_origin, Some(FfiSourceKind::Intervals));
        assert_eq!(read.zones_origin, Some(FfiSourceKind::Intervals));
        assert!(!read.server_figures);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_ride_with_no_parts_reads_no_origin() {
        let engine = PersistentEngine::in_memory().unwrap();
        let read = pooled::activity_detail_data(&engine.db, "i1", 1);
        assert_eq!(read.figures_origin, None);
        assert_eq!(read.zones_origin, None);
        assert_eq!(read.series_origin, None);
        assert!(!read.figures_computed_here);
        assert!(!read.zones_computed_here);
        assert!(!read.series_computed_here);
        assert!(!read.server_figures);
    }
}

mod map_climb_filter {
    use super::*;

    const WHEN: i64 = 1_700_000_000;

    fn body(id: &str, distance: f64, climb: f64, altitude: bool) -> String {
        let streams = if altitude {
            r#","stream_types":["latlng","altitude"]"#
        } else {
            r#","stream_types":["latlng"]"#
        };
        format!(
            r#"{{"id":"{id}","name":"{id}","type":"Ride","distance":{distance},
                "moving_time":3000,"total_elevation_gain":{climb}{streams}}}"#
        )
    }

    /// A 40 km ride of 800 m, a 10 km ride of 50 m, a flat ride with no
    /// altitude stream (a 0 that is no measurement), each with a track, and
    /// one 10 km ride of 50 m without a track.
    fn library(engine: &mut crate::persistence::PersistentEngine) {
        for id in ["steep", "gentle", "flat"] {
            engine
                .add_activity(id.into(), track(60), "Ride".into())
                .expect("track");
        }
        let rows = [
            ("steep", body("steep", 40_000.0, 800.0, true)),
            ("gentle", body("gentle", 10_000.0, 50.0, true)),
            ("flat", body("flat", 10_000.0, 0.0, false)),
            ("untracked", body("untracked", 10_000.0, 50.0, true)),
        ]
        .map(|(id, raw)| (id.to_owned(), WHEN, raw));
        engine
            .upsert_activity_bodies_with_metrics(&rows)
            .expect("bodies");
    }

    fn kept(
        engine: &crate::persistence::PersistentEngine,
        filter: crate::FfiMapFilter,
    ) -> Vec<String> {
        let screen = pooled::map_screen_data(&engine.db, &filter, pooled::MapLayers::default());
        let mut ids: Vec<String> = screen
            .activities
            .into_iter()
            .map(|a| a.activity_id)
            .collect();
        ids.sort();
        ids
    }

    fn feed_kept(
        engine: &crate::persistence::PersistentEngine,
        figure: crate::FfiFeedFigure,
        min: Option<f64>,
        max: Option<f64>,
    ) -> Vec<String> {
        let mut query = crate::FfiActivityBodiesQuery {
            filters: Default::default(),
            oldest_ts: None,
            newest_ts: None,
            needle: String::new(),
            sport_families: Vec::new(),
            offset: 0,
            limit: None,
            min_distance: None,
            max_distance: None,
            min_moving_time: None,
            max_moving_time: None,
            sort: None,
        };
        query
            .filters
            .figures
            .push(crate::FfiFeedFigureRange { figure, min, max });
        let page =
            crate::persistence::activity::pooled::feed_card_page(&engine.db, &query).expect("page");
        let mut ids: Vec<String> = page.cards.into_iter().map(|c| c.id).collect();
        ids.sort();
        ids
    }

    fn window() -> crate::FfiMapFilter {
        crate::FfiMapFilter::window(WHEN - 1000, WHEN + 1000)
    }

    #[test]
    fn a_climb_bound_is_judged_by_the_feeds_rule() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::TempDir::new().expect("tempdir");
        let path = dir.path().join("map_climb.db");
        let mut engine =
            crate::persistence::PersistentEngine::new(path.to_str().unwrap()).expect("engine");
        library(&mut engine);

        let up_to_100 = crate::FfiMapFilter {
            max_climb: Some(100.0),
            ..window()
        };
        assert_eq!(kept(&engine, up_to_100.clone()), vec!["gentle"]);
        assert_eq!(
            kept(&engine, up_to_100),
            feed_kept(&engine, crate::FfiFeedFigure::Climb, None, Some(100.0))
                .into_iter()
                .filter(|id| id != "untracked")
                .collect::<Vec<_>>()
        );

        let steep = crate::FfiMapFilter {
            min_climb: Some(100.0),
            ..window()
        };
        assert_eq!(kept(&engine, steep), vec!["steep"]);
        crate::persistence::read_cache::close();
    }

    #[test]
    fn a_climb_per_km_bound_keeps_what_the_feed_keeps() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::TempDir::new().expect("tempdir");
        let path = dir.path().join("map_climb_rate.db");
        let mut engine =
            crate::persistence::PersistentEngine::new(path.to_str().unwrap()).expect("engine");
        library(&mut engine);

        // steep is 20 m/km, gentle 5 m/km, flat has none.
        let steep = crate::FfiMapFilter {
            min_climb_per_km: Some(10.0),
            ..window()
        };
        assert_eq!(kept(&engine, steep), vec!["steep"]);
        assert_eq!(
            feed_kept(&engine, crate::FfiFeedFigure::ClimbPerKm, Some(10.0), None),
            vec!["steep"]
        );
        let gentle = crate::FfiMapFilter {
            max_climb_per_km: Some(10.0),
            ..window()
        };
        assert_eq!(kept(&engine, gentle), vec!["gentle"]);
        crate::persistence::read_cache::close();
    }

    #[test]
    fn an_ask_without_climb_bounds_keeps_every_activity() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::TempDir::new().expect("tempdir");
        let path = dir.path().join("map_climb_none.db");
        let mut engine =
            crate::persistence::PersistentEngine::new(path.to_str().unwrap()).expect("engine");
        library(&mut engine);

        assert_eq!(kept(&engine, window()), vec!["flat", "gentle", "steep"]);
        crate::persistence::read_cache::close();
    }

    #[test]
    fn trackless_activities_are_judged_the_same_way() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::TempDir::new().expect("tempdir");
        let path = dir.path().join("map_climb_trackless.db");
        let mut engine =
            crate::persistence::PersistentEngine::new(path.to_str().unwrap()).expect("engine");
        library(&mut engine);

        let none = pooled::map_screen_data(&engine.db, &window(), pooled::MapLayers::default());
        let held = none.unmapped.downloading + none.unmapped.without_gps;
        assert_eq!(held, 1);
        let steep = pooled::map_screen_data(
            &engine.db,
            &crate::FfiMapFilter {
                min_climb: Some(100.0),
                ..window()
            },
            pooled::MapLayers::default(),
        );
        assert_eq!(steep.unmapped.downloading + steep.unmapped.without_gps, 0);
        crate::persistence::read_cache::close();
    }
}
