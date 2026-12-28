pub(super) fn lap_record(age_days: i64, time: f64) -> crate::SectionPerformanceRecord {
    let date = chrono::Utc::now().timestamp() - age_days * 86_400;
    crate::SectionPerformanceRecord {
        avg_pace_text: None,
        best_pace_text: None,
        activity_id: format!("act{age_days}"),
        activity_name: String::new(),
        activity_date: crate::WholeNumber(date),
        laps: vec![crate::SectionLap {
            pace_text: None,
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
            is_recent_record: false,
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
        outing_copies: Vec::new(),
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
        outing_copies: Vec::new(),
    });
    assert!(empty.best.is_none() && empty.latest.is_none());
}

/// Scenario: the newest visit covered only part of the section and has no
/// counted lap, so its record carries a zero time.
///
/// Expected behaviour: the preview's latest is the newest visit that has a
/// time, never a zero one.
#[test]
fn the_page_preview_never_offers_a_zero_time_as_the_latest() {
    let counted = lap_record(10, 300.0);
    let mut half = lap_record(1, 0.0);
    half.direction = "partial".to_string();
    half.best_pace = 0.0;
    half.best_forward_time = None;
    let result = crate::SectionPerformanceResult {
        records: vec![counted.clone(), half],
        best_forward_record: Some(counted.clone()),
        best_reverse_record: None,
        best_forward_is_pr: false,
        best_reverse_is_pr: false,
        forward_stats: None,
        reverse_stats: None,
        outing_copies: Vec::new(),
    };
    let latest = super::page_preview(&result).latest.expect("latest");
    assert_eq!(latest.activity_id, counted.activity_id);
    assert_eq!(latest.time_seconds, 300.0);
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

/// Scenario: intervals.icu served a day and was then removed, which keeps the
/// day it served. An earlier build kept the 50 and 10 days the athlete typed
/// from a later date.
///
/// Expected behaviour: the fold takes the defaults, 42 and 7, for a day after
/// the served one, the thresholds read names them as the defaults, and the
/// athlete's rows stay in the table.
#[test]
fn the_athletes_stored_days_answer_nothing_once_intervals_icu_is_removed() {
    use crate::persistence::fitness::sport_settings::place_threshold_row;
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
    let from = day("2026-03-01")
        .and_time(chrono::NaiveTime::MIN)
        .and_utc()
        .timestamp();
    for (field, value) in [("fitness_days", 50.0), ("fatigue_days", 10.0)] {
        assert!(
            place_threshold_row(
                &engine.db,
                "athlete",
                "__athlete",
                field,
                value,
                Some(from),
                0
            )
            .unwrap()
        );
    }

    assert_eq!(
        super::stored_fitness_days_on(&engine.db, day("2026-04-10")),
        (42, 7)
    );
    let at = day("2026-04-10")
        .and_time(chrono::NaiveTime::MIN)
        .and_utc()
        .timestamp();
    let screen = super::thresholds_screen_at(&engine.db, at);
    for (field, value) in [
        (crate::FfiThresholdField::FitnessDays, 42.0),
        (crate::FfiThresholdField::FatigueDays, 7.0),
    ] {
        let figure = screen.profile.iter().find(|f| f.field == field).unwrap();
        assert_eq!(
            (figure.value, figure.source),
            (Some(value), Some(crate::FfiThresholdSource::Default))
        );
    }
    let kept: i64 = engine
        .db
        .query_row(
            "SELECT count(*) FROM athlete_thresholds WHERE source = 'athlete'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(kept, 2);
}

/// One activity's rows for the places table: holders as `(kind, account,
/// upstream id, first seen, gone at)`, the kept original's source, the
/// stamped parts as `(part, origin)` and the body intervals.icu served.
struct PlacesCase {
    name: &'static str,
    key: &'static str,
    holders: &'static [(&'static str, &'static str, &'static str, i64, Option<i64>)],
    original: Option<&'static str>,
    parts: &'static [(&'static str, &'static str)],
    body: Option<&'static str>,
}

/// What a case should read as.
struct PlacesExpect {
    summary_held: &'static [crate::persistence::SourceKind],
    attention: Option<super::places::FfiPlaceStatus>,
    places: &'static [(
        crate::persistence::SourceKind,
        super::places::FfiPlaceStatus,
        Option<i64>,
    )],
    recorded_here: bool,
    linked: u32,
    can_upload: bool,
    can_connect: bool,
}

/// Scenario: an intervals.icu account `ath` is connected and its whole list,
/// read on day `LISTED`, names `i2` and `l3`. Six activities: a phone
/// recording never sent, a Garmin activity that reached intervals.icu with
/// no Garmin key, a phone lift paired with its intervals.icu copy that gave
/// laps and no heart rate, a file import, one whose intervals.icu copy left
/// under this account, and one held only under another account.
///
/// Expected behaviour: each place claims only what was read. The recording
/// is not uploaded and says so on the row. The Garmin route is never called
/// "in Garmin" and offers to connect it. The lift is two linked sources and
/// names no heart rate source. The import is read and not uploaded with no
/// alarm, and its kept file can be uploaded. The departed copy is no longer there from the day it was noticed,
/// and the other account's claims nothing about now.
#[test]
fn every_activity_lists_each_place_and_what_it_can_claim() {
    use super::places::FfiPlaceStatus as S;
    use crate::persistence::SourceKind as K;
    const DAY: i64 = 86_400;
    const RECORDED: i64 = 1_766_620_800;
    const LISTED: i64 = RECORDED + 9 * DAY;
    const GONE: i64 = RECORDED + 4 * DAY;
    let cases: [(PlacesCase, PlacesExpect); 6] = [
        (
            PlacesCase {
                name: "phone recording, not uploaded",
                key: "p1",
                holders: &[("phone", "", "p1", RECORDED, None)],
                original: Some("phone"),
                parts: &[("track", "phone"), ("series", "phone")],
                body: None,
            },
            PlacesExpect {
                summary_held: &[],
                attention: Some(S::NotUploaded),
                places: &[(K::Intervals, S::NotUploaded, None)],
                recorded_here: true,
                linked: 1,
                can_upload: true,
                can_connect: false,
            },
        ),
        (
            PlacesCase {
                name: "Garmin activity through intervals.icu, no Garmin key",
                key: "i2",
                holders: &[("intervals", "ath", "i2", RECORDED - 20 * DAY, None)],
                original: None,
                parts: &[("track", "intervals"), ("series", "intervals")],
                body: Some(r#"{"name":"Morning Ride","source":"GARMIN_CONNECT"}"#),
            },
            PlacesExpect {
                summary_held: &[K::Intervals],
                attention: None,
                places: &[
                    (K::Intervals, S::Listed, Some(LISTED)),
                    (K::Garmin, S::CameFromGarmin, None),
                ],
                recorded_here: false,
                linked: 1,
                can_upload: false,
                can_connect: true,
            },
        ),
        (
            PlacesCase {
                name: "paired lift",
                key: "l3",
                holders: &[
                    ("phone", "", "l3-phone", RECORDED, None),
                    ("intervals", "ath", "l3", RECORDED, None),
                ],
                original: Some("phone"),
                parts: &[("strength", "phone"), ("laps", "intervals")],
                body: None,
            },
            PlacesExpect {
                summary_held: &[K::Intervals],
                attention: None,
                places: &[(K::Intervals, S::Listed, Some(LISTED))],
                recorded_here: true,
                linked: 2,
                can_upload: false,
                can_connect: false,
            },
        ),
        (
            PlacesCase {
                name: "file import",
                key: "f4",
                holders: &[("files", "", "digest-f4", RECORDED + DAY, None)],
                original: Some("files"),
                parts: &[("track", "files")],
                body: None,
            },
            PlacesExpect {
                summary_held: &[],
                attention: None,
                places: &[
                    (K::Intervals, S::NotUploaded, None),
                    (K::Files, S::Read, Some(RECORDED + DAY)),
                ],
                recorded_here: false,
                linked: 1,
                can_upload: true,
                can_connect: false,
            },
        ),
        (
            PlacesCase {
                name: "left intervals.icu under this account",
                key: "g5",
                holders: &[("intervals", "ath", "g5", RECORDED, Some(GONE))],
                original: None,
                parts: &[],
                body: None,
            },
            PlacesExpect {
                summary_held: &[],
                attention: Some(S::Gone),
                places: &[(K::Intervals, S::Gone, Some(GONE))],
                recorded_here: false,
                linked: 0,
                can_upload: false,
                can_connect: false,
            },
        ),
        (
            PlacesCase {
                name: "left under another account",
                key: "o6",
                holders: &[("intervals", "other", "o6", RECORDED, Some(GONE))],
                original: None,
                parts: &[],
                body: None,
            },
            PlacesExpect {
                summary_held: &[],
                attention: None,
                places: &[(K::Intervals, S::OtherAccount, None)],
                recorded_here: false,
                linked: 0,
                can_upload: false,
                can_connect: false,
            },
        ),
    ];

    let (_dir, mut engine) = days_engine();
    engine
        .db
        .execute(
            "INSERT INTO library_sources (kind, enabled, added_at, account_ref)
             VALUES ('intervals', 1, 0, 'ath')",
            [],
        )
        .unwrap();
    for (case, _) in &cases {
        for (kind, account, upstream, first_seen, gone_at) in case.holders {
            engine
                .db
                .execute(
                    "INSERT INTO ride_sources
                         (activity_id, kind, account_ref, upstream_ref, first_seen, gone_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                    rusqlite::params![case.key, kind, account, upstream, first_seen, gone_at],
                )
                .unwrap();
        }
        if let Some(source) = case.original {
            engine
                .db
                .execute(
                    "INSERT INTO ride_originals
                         (activity_id, source, format, raw_len, sha256, body, kept_at)
                     VALUES (?1, ?2, 'fit', 0, x'', x'', 0)",
                    rusqlite::params![case.key, source],
                )
                .unwrap();
        }
        for (part, origin) in case.parts {
            engine
                .db
                .execute(
                    "INSERT INTO ride_parts (activity_id, part, origin, stamped_at, derivation)
                     VALUES (?1, ?2, ?3, 0, 0)",
                    rusqlite::params![case.key, part, origin],
                )
                .unwrap();
        }
        if let Some(raw) = case.body {
            engine
                .db
                .execute(
                    "INSERT INTO activity_bodies (activity_id, date, raw) VALUES (?1, 0, ?2)",
                    rusqlite::params![case.key, raw],
                )
                .unwrap();
        }
    }
    let listed = ["i2", "l3"].map(|id| crate::net::types::ActivityCensusEntry {
        id: id.to_string(),
        ..Default::default()
    });
    engine
        .record_activity_census_at("ath", &listed, LISTED)
        .unwrap();

    for (case, expect) in &cases {
        let read = super::places::activity_places(&engine.db, case.key).unwrap();
        let name = case.name;
        assert_eq!(read.summary.held_at, expect.summary_held, "{name}: summary");
        assert_eq!(
            read.summary.attention, expect.attention,
            "{name}: attention"
        );
        assert_eq!(
            read.places
                .iter()
                .map(|place| (place.kind, place.status, place.day.map(|day| day as i64)))
                .collect::<Vec<_>>(),
            expect.places,
            "{name}: places"
        );
        assert_eq!(
            read.here.recorded_here, expect.recorded_here,
            "{name}: recorded"
        );
        assert_eq!(read.linked_sources, expect.linked, "{name}: linked");
        assert_eq!(
            read.places.iter().any(|place| place.can_upload),
            expect.can_upload,
            "{name}: upload offered"
        );
        assert_eq!(
            read.places.iter().any(|place| place.can_connect),
            expect.can_connect,
            "{name}: connect offered"
        );
        assert_eq!(
            super::places::places_summary(&engine.db, case.key),
            read.summary,
            "{name}: the row and the sheet read one answer"
        );
        let gave_heart_rate = read
            .places
            .iter()
            .flat_map(|place| place.gave.iter())
            .chain(read.here.gave.iter())
            .any(|part| part == "heartrate");
        assert!(!gave_heart_rate, "{name}: no heart rate source was stamped");
    }
    let lift = super::places::activity_places(&engine.db, "l3").unwrap();
    assert_eq!(lift.here.gave, ["strength"]);
    assert_eq!(lift.places[0].gave, ["laps"]);
}

/// Scenario: a followed lift's upload is pending under a hold that ends in the
/// future, then the same upload with the hold past.
///
/// Expected behaviour: while the hold stands the intervals.icu place says it
/// waits for the watch's copy, and the row shows that as its attention. Once the
/// hold has passed it is a plain waiting upload again.
#[test]
fn a_pending_upload_under_a_hold_says_it_waits_for_the_watch() {
    use super::places::FfiPlaceStatus as S;
    use crate::persistence::ride_uploads::{self, RideUpload, UploadKey};
    let (_dir, engine) = days_engine();
    engine
        .db
        .execute(
            "INSERT INTO library_sources (kind, enabled, added_at, account_ref)
             VALUES ('intervals', 1, 0, 'ath')",
            [],
        )
        .unwrap();
    let key = UploadKey::new("lift-held", ride_uploads::INTERVALS, "ath");
    ride_uploads::open(&engine.db, &RideUpload::new(&key, "pending")).unwrap();
    let status = |engine: &crate::persistence::PersistentEngine| {
        let read = super::places::activity_places(&engine.db, "lift-held").unwrap();
        let intervals = read
            .places
            .iter()
            .find(|place| place.kind == crate::persistence::SourceKind::Intervals)
            .map(|place| place.status);
        (intervals, read.summary.attention)
    };
    assert_eq!(status(&engine), (Some(S::Waiting), Some(S::Waiting)));

    let now = crate::persistence::attempts::now_ms();
    ride_uploads::set_hold(&engine.db, &key, now + 60_000).unwrap();
    assert_eq!(
        status(&engine),
        (Some(S::WaitingForWatch), Some(S::WaitingForWatch))
    );

    ride_uploads::set_hold(&engine.db, &key, now - 1).unwrap();
    assert_eq!(status(&engine), (Some(S::Waiting), Some(S::Waiting)));
}

/// Scenario: an activity held by a file lost its intervals.icu copy, and
/// intervals.icu sent a new moving time twice on one day and a quiet row.
///
/// Expected behaviour: the places read lists the departure and the figure
/// change, newest first, a day's repeats of one figure folded into the
/// first value and the last, and a quiet row left out. An activity with no
/// rows reads an empty list.
#[test]
fn the_places_read_lists_what_changed_folded_by_day_and_leaves_quiet_rows_out() {
    use crate::persistence::activity::history::{Change, note_left_source, write_on};
    let (_dir, engine) = days_engine();
    let figure = |before: &str, after: &str, at: &str| {
        write_on(
            &engine.db,
            None,
            &Change {
                activity_id: "c1".into(),
                event: "figure_changed".into(),
                field: Some("moving_time".into()),
                before_value: Some(before.into()),
                after_value: Some(after.into()),
                source: Some("intervals".into()),
                actor: Some("sync".into()),
                details: Some(serde_json::json!({"cause": "source_sent", "unit": "s"})),
                ..Change::default()
            },
        )
        .unwrap();
        engine
            .db
            .execute(
                "UPDATE activity_history SET at = ?1 WHERE id = last_insert_rowid()",
                [at],
            )
            .unwrap();
    };
    figure("2520", "2400", "2026-04-20 08:00:00");
    figure("2400", "2280", "2026-04-20 17:30:00");
    write_on(
        &engine.db,
        None,
        &Change {
            activity_id: "c1".into(),
            event: "returned".into(),
            quiet: true,
            ..Change::default()
        },
    )
    .unwrap();
    note_left_source(&engine.db, "c1", "intervals", "section_drawn_from").unwrap();
    engine
        .db
        .execute(
            "UPDATE activity_history SET at = '2026-05-03 09:00:00' WHERE event IN ('left_source', 'returned')",
            [],
        )
        .unwrap();

    let read = super::places::activity_places(&engine.db, "c1").unwrap();
    let rows: Vec<_> = read
        .changes
        .iter()
        .map(|c| {
            (
                c.event.as_str(),
                c.field.as_deref(),
                c.before.as_deref(),
                c.after.as_deref(),
                c.cause.as_deref(),
            )
        })
        .collect();
    assert_eq!(
        rows,
        [
            ("left_source", None, None, None, Some("section_drawn_from")),
            (
                "figure_changed",
                Some("moving_time"),
                Some("2520"),
                Some("2280"),
                Some("source_sent")
            ),
        ]
    );
    assert!(read.changes[0].day > read.changes[1].day);
    assert!(
        super::places::activity_places(&engine.db, "none")
            .unwrap()
            .changes
            .is_empty()
    );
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
    fn falls_back_to_percentage_bands_of_the_sports_max_hr() {
        assert_eq!(hr_zone_number(Some(RIDE_MAX_ONLY), "Ride", 165.0), Some(5));
        assert_eq!(hr_zone_number(Some(RIDE_MAX_ONLY), "Ride", 120.0), Some(2));
        assert_eq!(hr_zone_number(Some(RIDE_MAX_ONLY), "Ride", 50.0), Some(1));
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

    fn zones(
        body: &str,
        settings: Option<&str>,
        hr: &[Option<f64>],
        times: &[u32],
    ) -> Option<Vec<crate::FfiHrZoneBand>> {
        activity_hr_zones(Some(body), settings, None, Some(hr), Some(times))
    }

    #[test]
    fn a_rides_own_zones_band_it_before_the_sport_settings() {
        let hr = [None, Some(150.0), Some(150.0)];
        let times = [0, 1, 2];
        let edges = |body: &str| -> Vec<u32> {
            activity_hr_zones(Some(body), Some(SETTINGS), None, Some(&hr), Some(&times))
                .expect("zones")
                .iter()
                .map(|band| band.max_bpm)
                .collect()
        };
        assert_eq!(edges(RIDE), [140, 155, 170, 185, 200]);
        assert_eq!(
            edges(r#"{"type":"Ride","icu_hr_zones":[100,120,140,160,175]}"#),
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
    fn the_activitys_zone_times_are_used_without_a_stream() {
        let body = r#"{"type":"Ride","icu_hr_zone_times":[60,30,0,0,0]}"#;
        let bands = activity_hr_zones(Some(body), Some(SETTINGS), None, None, None).expect("zones");
        assert_eq!(bands[0].seconds, 60.0);
        assert!((bands[1].percent - 100.0 / 3.0).abs() < 1e-9);
        let shares: Vec<u32> = bands.iter().map(|b| b.share).collect();
        assert_eq!(shares, vec![67, 33, 0, 0, 0]);
    }

    #[test]
    fn heart_rate_shares_total_one_hundred_where_each_rounded_alone_would_not() {
        let body = r#"{"type":"Ride","icu_hr_zone_times":[60,60,60,0,0]}"#;
        let bands = activity_hr_zones(Some(body), Some(SETTINGS), None, None, None).expect("zones");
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

    /// Scenario: the athlete hid a route's direction averages and moved the
    /// calendar row above the chart.
    ///
    /// Expected behaviour: the route read returns the stored layout, the
    /// chart stays shown, an unstored library returns every block, and a
    /// layout stored before the history row keeps its order and gains it.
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

        let before_history = r#"[{"id":"stats","shown":true},{"id":"performance","shown":true},{"id":"directions","shown":false},{"id":"calendar","shown":true},{"id":"export","shown":true}]"#;
        crate::persistence::settings::set_settings_on(
            &engine.db,
            &[(
                Screen::Route.settings_key().to_string(),
                before_history.to_string(),
            )],
        )
        .unwrap();
        let read: Vec<(String, bool)> = pooled::route_detail_data(&engine.db, "none")
            .blocks
            .into_iter()
            .map(|b| (b.id, b.shown))
            .collect();
        let ids: Vec<&str> = read.iter().map(|(id, _)| id.as_str()).collect();
        assert_eq!(
            ids,
            [
                "stats",
                "performance",
                "directions",
                "calendar",
                "history",
                "export"
            ],
            "a layout stored before the history row keeps its order and gains the row"
        );
        assert!(read[4].1 && !read[2].1);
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
    const RIDE_185: &str = r#"[{"types":["Ride","VirtualRide"],"max_hr":185}]"#;
    const RIDE_175: &str = r#"[{"types":["Ride"],"max_hr":175}]"#;
    const RUN_185: &str = r#"[{"types":["Run"],"max_hr":185}]"#;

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

/// Scenario: a live section with a re-cut that moved little (stored quiet) and
/// one that cut 1.5 km off its end, and a section that was dissolved and a
/// route that merged away.
/// Expected behaviour: the insights read lists the loud re-cut with both
/// lengths and its event id, the dissolved section under its stored name, and
/// the route, and skips the quiet re-cut.
#[test]
fn test_insights_changes_cover_leavers_and_routes_and_skip_quiet_recuts() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().expect("directory");
    let path = dir.path().join("changed_insights.db");
    let mut engine = engine_with_a_traversed_section(path.to_str().unwrap());
    let quiet = engine
        .append_section_history("auto1", "recut", None, None)
        .expect("quiet row");
    engine
        .db
        .execute("UPDATE section_history SET quiet = 1 WHERE id = ?", [quiet])
        .expect("quiet");
    let loud = engine
        .append_section_history(
            "auto1",
            "recut",
            Some(r#"{"measured":{"length_before":3000.0,"length_after":1500.0,"moved":"end"}}"#),
            None,
        )
        .expect("loud row");
    engine
        .append_section_history("gone1", "dissolved", Some(r#"{"name":"Hill climb"}"#), None)
        .expect("dissolved row");
    engine
        .db
        .execute(
            "INSERT INTO route_history (route_id, kind, details) VALUES ('route_a', 'merged', '{\"routes\":[\"route_b\"]}')",
            [],
        )
        .expect("route row");
    let changes = pooled_insights_data(&engine, &coverage_params()).recent_section_changes;
    let of = |id: &str| {
        changes
            .iter()
            .filter(|c| c.section_id == id)
            .collect::<Vec<_>>()
    };
    let recuts = of("auto1");
    assert_eq!(recuts.len(), 1, "the quiet re-cut is skipped");
    assert_eq!(recuts[0].event_id, loud as f64);
    assert_eq!(recuts[0].subject, "section");
    let summary = recuts[0].summary.as_ref().expect("a summary");
    assert_eq!(summary.length_before, Some(3000.0));
    assert_eq!(summary.length_after, Some(1500.0));
    let gone = of("gone1");
    assert_eq!(gone.len(), 1);
    assert_eq!(gone[0].section_name, "Hill climb");
    assert_eq!(gone[0].kind, "dissolved");
    let route = of("route_a");
    assert_eq!(route.len(), 1);
    assert_eq!(
        (route[0].subject.as_str(), route[0].kind.as_str()),
        ("route", "merged")
    );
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

/// Scenario: a library with a recent section record, read with route matching on
/// and then off.
/// Expected behaviour: on, the record is a card the list shows; off, the engine
/// ranks no section or route card at all, so none takes a slot the app has no
/// rows to word it from.
#[test]
fn test_insights_rank_no_section_card_with_route_matching_off() {
    let _serial = crate::test_globals::serial_global_state();
    crate::persistence::read_cache::clear();
    let dir = tempfile::TempDir::new().expect("directory");
    let path = dir.path().join("route_matching_off.db");
    let engine = engine_with_a_recent_section_record(path.to_str().unwrap());
    let mut params = coverage_params();
    let on = pooled_insights_data(&engine, &params);
    assert!(on.candidates.iter().any(|c| c.category == "section_pr"));

    params.include_sections = false;
    crate::persistence::read_cache::clear();
    let off = pooled_insights_data(&engine, &params);
    let section_card = |c: &crate::FfiInsightCandidate| {
        matches!(
            c.category.as_str(),
            "section_pr" | "section_trend" | "section_changed" | "efficiency_trend" | "route"
        )
    };
    assert!(!off.candidates.iter().any(section_card));
    assert!(!off.dropped.iter().any(|d| section_card(&d.candidate)));
}

/// Scenario: a section whose every lap in the record's direction was projected
/// to its gates, and whose newest lap set the record. A control has the same
/// laps timed between the gates.
/// Expected behaviour: the recent record row says its best is estimated, and
/// the measured one does not.
#[test]
fn test_insights_recent_record_on_estimated_laps_is_marked_estimated() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().expect("directory");
    let params = coverage_params();

    let measured_path = dir.path().join("recent_measured.db");
    let measured = engine_with_a_recent_section_record(measured_path.to_str().unwrap());
    let rows = pooled_insights_data(&measured, &params).recent_prs;
    assert_eq!(rows.len(), 1);
    assert!(!rows[0].best_estimated);

    let path = dir.path().join("recent_estimated.db");
    let engine = engine_with_a_recent_section_record(path.to_str().unwrap());
    engine
        .db
        .execute("UPDATE section_activities SET projected_m = 25.0", [])
        .expect("projection");
    let rows = pooled_insights_data(&engine, &params).recent_prs;
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].best_time, 180.0);
    assert!(rows[0].best_estimated);
}

/// Adds a section ridden on each outing, given as (activity, date, lap time),
/// with the traversal rows the detector writes for each one.
fn add_ridden_section(
    engine: &mut crate::persistence::PersistentEngine,
    section_id: &str,
    outings: &[(&str, i64, f64)],
) {
    for &(activity_id, date, _) in outings {
        engine
            .add_activity(activity_id.into(), track(60), "Ride".into())
            .expect("add");
        engine
            .set_activity_metrics(vec![crate::types::ActivityMetrics {
                activity_id: activity_id.into(),
                name: format!("Fixture {activity_id}"),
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
             VALUES (?1, 'auto', ?1, 'Ride', ?2, 800.0, 0, 1, NULL)",
            rusqlite::params![section_id, polyline],
        )
        .expect("section");
    for &(activity_id, _, lap_time) in outings {
        engine
            .db
            .execute(
                "INSERT INTO section_activities (section_id, activity_id, direction,
                     start_index, end_index, distance_meters, lap_time, lap_pace, excluded)
                 VALUES (?1, ?2, 'same', 0, 40, 800.0, ?3, ?4, 0)",
                rusqlite::params![section_id, activity_id, lap_time, 800.0 / lap_time],
            )
            .expect("traversal");
    }
}

#[test]
fn test_insights_recent_prs_newest_first_with_visits_breaking_ties() {
    // Scenario: `often` is ridden five times with a record set 13 days ago, `fresh` is ridden
    // three times with a record set an hour ago, and `tied` is ridden four times with a record
    // set at the same moment as `fresh`.
    // Expected behaviour: the newest record leads, and between records set at the same moment
    // the more visited section leads, so the insights cap keeps the newest records.
    const DAY: i64 = 86_400;
    let _serial = crate::test_globals::serial_global_state();
    crate::persistence::read_cache::clear();
    let dir = tempfile::TempDir::new().expect("directory");
    let path = dir.path().join("recent_prs_order.db");
    let mut engine =
        crate::persistence::PersistentEngine::new(path.to_str().unwrap()).expect("engine");
    let now = coverage_params().current_end as i64;
    let hour_ago = now - 3_600;
    add_ridden_section(
        &mut engine,
        "often",
        &[
            ("often-1", now - 20 * DAY, 250.0),
            ("often-2", now - 16 * DAY, 245.0),
            ("often-record", now - 13 * DAY, 180.0),
            ("often-4", now - 9 * DAY, 230.0),
            ("often-5", now - 5 * DAY, 240.0),
        ],
    );
    add_ridden_section(
        &mut engine,
        "fresh",
        &[
            ("fresh-record", hour_ago, 200.0),
            ("fresh-2", now - 2 * DAY, 230.0),
            ("fresh-3", now - 4 * DAY, 240.0),
        ],
    );
    add_ridden_section(
        &mut engine,
        "tied",
        &[
            ("tied-record", hour_ago, 210.0),
            ("tied-2", now - 2 * DAY, 220.0),
            ("tied-3", now - 4 * DAY, 230.0),
            ("tied-4", now - 6 * DAY, 240.0),
        ],
    );
    let params = coverage_params();
    let order: Vec<String> = pooled_insights_data(&engine, &params)
        .recent_prs
        .into_iter()
        .map(|pr| pr.section_id)
        .collect();
    assert_eq!(order, ["tied", "fresh", "often"]);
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
fn test_insights_recent_record_is_returned_inside_the_engine_window() {
    // Scenario: a record set ten days before the read, on a section ridden three times.
    // Expected behaviour: it is returned inside the engine's recent window and not past it.
    let _serial = crate::test_globals::serial_global_state();
    crate::persistence::read_cache::clear();
    let dir = tempfile::TempDir::new().expect("directory");
    let path = dir.path().join("recent_window.db");
    let engine = engine_with_a_recent_section_record(path.to_str().unwrap());
    let mut params = params_a_fortnight_after_the_record();
    assert_eq!(pooled_insights_data(&engine, &params).recent_prs.len(), 1);

    let past = 1_700_172_800i64
        + i64::from(crate::persistence::insights::section_pr::RECENT_WINDOW_DAYS + 1) * 86_400;
    params.current_end = past as f64;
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

/// Insights params whose window ends `days_on` days from now, so the newest
/// outing, ten days old today, is that much older to the read.
fn params_ending_now(days_on: i64) -> crate::FfiInsightsParams {
    let mut params = coverage_params();
    let then = chrono::Utc::now().timestamp() + days_on * 86_400;
    params.current_end = then as f64;
    params.current_start = (then - 7 * 86_400) as f64;
    params.prev_end = params.current_start;
    params.prev_start = (then - 14 * 86_400) as f64;
    params.chronic_start = (then - 35 * 86_400) as f64;
    params.today_start = (then - 86_400) as f64;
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

/// The faster sections the read's section trend card counts, none counting
/// as zero.
fn trend_faster(data: &crate::FfiInsightsData) -> f64 {
    data.candidates
        .iter()
        .filter(|c| c.category == "section_trend")
        .flat_map(|c| c.args.iter())
        .find(|a| a.name == "faster")
        .and_then(|a| a.number)
        .unwrap_or(0.0)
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
    let params = params_ending_now(10);

    let unfiltered = pooled_insights_data(&engine, &params);
    assert_eq!(trend_faster(&unfiltered), 2.0, "both sports trend faster");
    let trend_rows = |data: &crate::FfiInsightsData| -> Vec<(String, String)> {
        let mut rows: Vec<(String, String)> = data
            .candidates
            .iter()
            .filter(|c| c.category == "section_trend")
            .flat_map(|c| c.rows.iter().map(|r| (r.id.clone(), r.sport_type.clone())))
            .collect();
        rows.sort();
        rows
    };
    assert_eq!(
        trend_rows(&unfiltered),
        [
            ("auto1".to_string(), "Ride".to_string()),
            ("auto1".to_string(), "Run".to_string()),
        ],
        "the read words one trend card over both sports"
    );

    set_insights_sport_filter(&engine, "section_trend", &[crate::FfiSportFamily::Run]);
    let filtered = pooled_insights_data(&engine, &params);
    assert_eq!(trend_faster(&filtered), 1.0);
    assert_eq!(
        trend_rows(&filtered),
        [("auto1".to_string(), "Ride".to_string())]
    );
    let trend_sports: Vec<_> = filtered
        .trend_sections
        .iter()
        .map(|b| b.sport_type.as_str())
        .collect();
    assert_eq!(trend_sports, ["Ride"]);

    let with_records = pooled_insights_data(&engine, &params_ending_now(0));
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
fn test_insights_section_trend_lists_no_pair_that_holds_a_record() {
    // Scenario: one section ridden and run, both faster, with the record window reaching the
    // newest outings and then short of them.
    // Expected behaviour: a section and sport holding a recent record is the record card's, so
    // the trend card lists no such pair; with no record in the window it lists both sports.
    let _serial = crate::test_globals::serial_global_state();
    crate::persistence::read_cache::clear();
    let dir = tempfile::TempDir::new().expect("directory");
    let engine = ridden_and_run_section(&dir);
    let trend_rows = |data: &crate::FfiInsightsData| -> Vec<(String, String)> {
        data.candidates
            .iter()
            .filter(|c| c.category == "section_trend")
            .flat_map(|c| c.rows.iter().map(|r| (r.id.clone(), r.sport_type.clone())))
            .collect()
    };

    let with_records = pooled_insights_data(&engine, &params_ending_now(0));
    let recorded: Vec<(String, String)> = with_records
        .recent_prs
        .iter()
        .map(|pr| (pr.section_id.clone(), pr.sport_type.clone()))
        .collect();
    assert!(!recorded.is_empty(), "the window reaches a record");
    for row in trend_rows(&with_records) {
        assert!(
            !recorded.contains(&row),
            "{row:?} holds a record and a trend row"
        );
    }

    let without_records = pooled_insights_data(&engine, &params_ending_now(10));
    assert!(without_records.recent_prs.is_empty());
    assert_eq!(trend_rows(&without_records).len(), 2);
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
    let params = params_ending_now(0);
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
    assert_eq!(trend_faster(&after), trend_faster(&before));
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

fn period(count: u32, total_duration: f64, total_tss: f64) -> crate::FfiPeriodStats {
    crate::FfiPeriodStats {
        count,
        total_duration,
        total_distance: 0.0,
        total_tss,
        loadless_count: 0,
    }
}

fn period_missing_load(
    count: u32,
    loadless_count: u32,
    total_duration: f64,
    total_tss: f64,
) -> crate::FfiPeriodStats {
    crate::FfiPeriodStats {
        loadless_count,
        ..period(count, total_duration, total_tss)
    }
}

/// Scenario: last week holds four one-hour activities at 60 load each; this
/// week holds four of the same length, three of them with no load recorded.
///
/// Expected behaviour: the sums are not comparable, so the comparison is taken
/// on moving time and reads flat rather than a fall of 75 %.
#[test]
fn a_week_missing_load_on_some_activities_is_compared_on_moving_time() {
    let comparison = period_comparison(
        &period_missing_load(4, 3, 14_400.0, 60.0),
        &period_missing_load(4, 0, 14_400.0, 240.0),
        0.0,
    )
    .expect("one");

    assert!(matches!(comparison.metric, crate::FfiLoadMetric::Duration));
    assert_eq!(comparison.direction, "flat");
}

#[test]
fn one_unscored_activity_in_each_week_keeps_the_load_comparison() {
    let comparison = period_comparison(
        &period_missing_load(4, 1, 14_400.0, 180.0),
        &period_missing_load(4, 1, 14_400.0, 240.0),
        0.0,
    )
    .expect("one");

    assert!(matches!(comparison.metric, crate::FfiLoadMetric::Tss));
}

#[test]
fn weeks_mostly_unscored_in_both_are_compared_on_moving_time() {
    let comparison = period_comparison(
        &period_missing_load(4, 3, 14_400.0, 60.0),
        &period_missing_load(4, 3, 14_400.0, 60.0),
        0.0,
    )
    .expect("one");

    assert!(matches!(comparison.metric, crate::FfiLoadMetric::Duration));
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
fn the_chronic_window_is_averaged_over_four_weeks() {
    let average = chronic_week_average(&period(12, 20_000.0, 1_000.0));

    assert_eq!(average.count, 3);
    assert_eq!(average.total_duration, 5_000.0);
    assert_eq!(average.total_tss, 250.0);
}

const STRENGTH_DAY: i64 = 86_400;
const STRENGTH_NOW: i64 = 1_700_200_000;

fn strength_insight_params() -> crate::FfiInsightsParams {
    let mut p = coverage_params();
    p.strength_weeks = (0..4i64)
        .map(|week| crate::FfiTimestampRange {
            start_ts: (STRENGTH_NOW - (4 - week) * 7 * STRENGTH_DAY) as f64,
            end_ts: (STRENGTH_NOW - (3 - week) * 7 * STRENGTH_DAY - 1) as f64,
        })
        .collect();
    p
}

fn strength_insight_set(order: u32) -> crate::fit::FitExerciseSet {
    crate::fit::FitExerciseSet {
        set_order: order,
        exercise_category: 0,
        exercise_name: None,
        set_type: crate::fit::STORED_ACTIVE,
        repetitions: Some(8),
        weight_kg: Some(60.0),
        duration_secs: None,
        start_time: None,
        corrected_from: None,
        side: None,
    }
}

/// Four trailing weeks, one strength session each. The two newest have their
/// FIT files parsed and sets stored; the two oldest are named upstream but
/// their files have not arrived, so they hold no outcome and no sets.
fn strength_insight_engine(
    path: &str,
    parsed_weeks: std::ops::Range<i64>,
) -> crate::persistence::PersistentEngine {
    let engine = crate::persistence::PersistentEngine::new(path).expect("engine");
    for week in 0..4i64 {
        let id = format!("strength-w{week}");
        let date = STRENGTH_NOW - (4 - week) * 7 * STRENGTH_DAY + STRENGTH_DAY;
        engine
            .db
            .execute(
                "INSERT INTO activity_metrics (activity_id, name, date, distance, moving_time,
                     elapsed_time, elevation_gain, sport_type)
                 VALUES (?1, 'Bench day', ?2, 0, 0, 0, 0, 'WeightTraining')",
                rusqlite::params![id, date],
            )
            .expect("strength metrics");
        if parsed_weeks.contains(&week) {
            engine
                .store_exercise_sets(&id, &[strength_insight_set(0), strength_insight_set(1)])
                .expect("sets");
            engine
                .mark_fit_outcome(&id, crate::persistence::strength::FitOutcome::Parsed)
                .expect("outcome");
        }
    }
    crate::persistence::ride_sources::hold_stored_rides(&engine.db);
    engine
}

/// Scenario: an athlete who trained the same sets every week installs the app.
/// The two newest weeks' FIT files have parsed, and the two oldest are still
/// queued, so their sessions hold no sets yet.
///
/// Expected behaviour: while a session in the month is still owed its file,
/// the insight bundle carries no strength series, so no progression, balance
/// or snapshot card can read the unarrived weeks as a rise from nothing.
#[test]
fn test_strength_insights_are_withheld_while_a_session_in_the_month_is_owed() {
    let dir = tempfile::TempDir::new().expect("directory");
    let engine =
        strength_insight_engine(dir.path().join("strength_owed.db").to_str().unwrap(), 2..4);

    let data = pooled_insights_data(&engine, &strength_insight_params());

    assert!(
        data.strength_series.is_none(),
        "no strength series may be read while sessions in the month are owed"
    );
}

/// Scenario: the same four weeks as the withheld case, once the two older
/// files have arrived and their sets are stored.
///
/// Expected behaviour: nothing is owed, so the strength series is read and
/// carries a progression for each muscle the sets train.
#[test]
fn test_strength_insights_return_once_the_owed_sessions_have_their_sets() {
    let dir = tempfile::TempDir::new().expect("directory");
    let engine = strength_insight_engine(
        dir.path().join("strength_settled.db").to_str().unwrap(),
        0..4,
    );

    let data = pooled_insights_data(&engine, &strength_insight_params());

    let series = data
        .strength_series
        .expect("a settled month reads its strength series");
    assert!(
        series.progressions.iter().any(|p| p.muscle_slug == "chest"),
        "the bench sets progress the chest"
    );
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
    // The open's owed passes (the detector cutover among them) rewrite the
    // catalogue on a thread of their own, and one that lands after the seeding
    // leaves the section with no passes to read.
    assert!(
        crate::persistence::persistent_engine_ffi::persistent_engine_init_without_owed_work(
            path.to_string()
        )
    );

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

/// Expected behaviour: the section page's best is recent when it is the record
/// and its holder started inside the window, 13 days yes and 15 days no, and a
/// record that is not shown as the best is never recent.
#[test]
fn a_record_is_recent_by_the_window_and_only_when_it_is_a_record() {
    let _serial = crate::test_globals::serial_global_state();
    for (days_ago, recent) in [(13, true), (15, false)] {
        let dir = tempfile::TempDir::new().expect("tempdir");
        let path = dir.path().join("recent_record.db");
        let mut engine = section_detail_engine(
            path.to_str().expect("utf-8"),
            &[
                ("older", "Ride", 700, &[(300.0, false)]),
                ("holder", "Ride", days_ago, &[(240.0, false)]),
            ],
        );
        let all = performance_detail(&mut engine, 0, None);
        assert!(all.best_forward_is_record);
        assert_eq!(all.best_forward_is_recent_record, recent, "{days_ago} days");
        assert!(!all.best_reverse_is_recent_record, "no reverse lap");
    }
    let dir = tempfile::TempDir::new().expect("tempdir");
    let path = dir.path().join("recent_not_record.db");
    let mut engine = section_detail_engine(
        path.to_str().expect("utf-8"),
        &[
            ("old_pr", "Ride", 700, &[(150.0, false)]),
            ("this_month", "Ride", 4, &[(240.0, false)]),
        ],
    );
    let month = performance_detail(&mut engine, 30, None);
    assert!(
        !month.best_forward_is_recent_record,
        "a recent best that is not the record does not shine"
    );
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

fn track(n: usize) -> Vec<crate::GpsPoint> {
    (0..n)
        .map(|i| crate::GpsPoint {
            latitude: 46.0 + i as f64 * 0.001,
            longitude: 7.0,
            elevation: None,
        })
        .collect()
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

/// The day the feed's period tests read to.
const FEED_TODAY: &str = "2026-03-01";

/// A library holding `days` days of fitness ending on [`FEED_TODAY`], rising a
/// tenth of a point a day from 20, with fatigue steady at 30.
fn feed_engine(days: u32) -> crate::persistence::PersistentEngine {
    let mut engine = crate::persistence::PersistentEngine::in_memory().expect("engine");
    let today = chrono::NaiveDate::parse_from_str(FEED_TODAY, "%Y-%m-%d").unwrap();
    let rows: Vec<_> = (0..days)
        .map(|i| crate::persistence::wellness::WellnessRow {
            date: (today - chrono::Duration::days(i64::from(days - 1 - i))).to_string(),
            ctl: Some(20.0 + f64::from(i) / 10.0),
            atl: Some(30.0),
            ramp_rate: None,
            hrv: None,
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
    engine.upsert_wellness(&rows).expect("the wellness");
    engine
}

fn store_period(engine: &crate::persistence::PersistentEngine, period: &str) {
    use crate::persistence::summary_card_choice::{default_choice, write};
    write(
        &engine.db,
        crate::widget_snapshot::SummaryPrefs {
            period: period.to_string(),
            ..default_choice()
        },
    )
    .expect("the choice");
}

/// Scenario: an athlete with over a year of fitness set the card to three
/// months.
///
/// Expected behaviour: the feed's one read gives the last 90 days, and its
/// limits and change are taken over those 90, not over the month it read
/// before or the whole year.
#[test]
fn the_feed_reads_the_period_the_card_stored() {
    let engine = feed_engine(400);

    let month = pooled::feed_sparklines(&engine.db, FEED_TODAY).expect("a month");
    assert_eq!(
        month.fitness.len(),
        30,
        "with no choice stored the card reads a month"
    );

    store_period(&engine, "3m");
    let read = pooled::feed_sparklines(&engine.db, FEED_TODAY).expect("three months");
    assert_eq!(read.fitness.len(), 90);
    assert_eq!(read.fitness_line.first(), Some(&51.0));
    assert_eq!(read.fitness_line.last(), Some(&59.9));
    assert_eq!(read.fitness_delta, Some(9));
    let scale = read.fitness_scale.expect("limits");
    assert_eq!((scale.low, scale.high), (51, 61));
}

/// Scenario: an athlete twelve days into their library set the card to three
/// months.
///
/// Expected behaviour: the feed reads the twelve days there are.
#[test]
fn a_library_shorter_than_the_period_reads_the_days_it_has() {
    let engine = feed_engine(12);
    store_period(&engine, "3m");
    let read = pooled::feed_sparklines(&engine.db, FEED_TODAY).expect("twelve days");
    assert_eq!(read.fitness.len(), 12);
    assert_eq!(read.fitness_delta, Some(1));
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

/// Scenario: a ride moved the accepted eFTP to 262 W by 6 W, another ride
/// moved nothing, and a run has a recorded eFTP step and a critical speed
/// snapshot naming it as the run that raised it.
///
/// Expected behaviour: the ride's detail read carries the recorded step
/// (256 W before, 262 W after); the ride with no step carries none. The run
/// carries its critical speed step in m/s, with the pace it reached and the
/// seconds it gained in both unit systems. The power card states only a
/// ride's step, so it is the card that filters by unit.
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
    let run_step = engine
        .activity_detail_data("run", 1)
        .fitness_step
        .expect("the run's critical speed step");
    assert_eq!(
        (run_step.before, run_step.after, run_step.unit.as_str()),
        (3.70, 3.80, "m/s")
    );
    assert_eq!(run_step.pace_metric_text.as_deref(), Some("4:23"));
    assert_eq!(run_step.pace_imperial_text.as_deref(), Some("7:04"));
    assert_eq!(run_step.seconds_metric, Some(7));
    assert_eq!(run_step.seconds_imperial, Some(11));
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
    let mut ids: Vec<String> = pooled::map_kept_activities(&engine.db, &filter)
        .expect("kept")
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
    assert_eq!(screen.kept_count, counted);
    assert_eq!(kept_ids(&engine, other), ["odd"]);

    let rides_and_runs = crate::FfiMapFilter {
        sport_families: vec![crate::FfiSportFamily::Ride, crate::FfiSportFamily::Run],
        ..window.clone()
    };
    assert_eq!(kept_ids(&engine, rides_and_runs), ["ride", "run"]);
    assert_eq!(kept_ids(&engine, window), ["odd", "ride", "run"]);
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
        let mut ids: Vec<String> = pooled::map_kept_activities(&engine.db, &filter)
            .expect("kept")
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

#[test]
fn test_stale_record_chart_holds_one_point_per_outing_in_the_record_direction() {
    // Scenario: a ridden section whose record is forwards, an outing that also ran it
    // backwards, and a faster lap estimated beside a timed one; the run on it is another sport.
    // Expected behaviour: the chart's points are the rides' best forward time each, its minimum
    // is the record, and no run, backward or estimated lap reaches it.
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().expect("directory");
    let engine = ridden_and_run_section(&dir);
    for (activity, direction, lap_time, projected) in [
        ("Ride-0", "reverse", 400.0, None),
        ("Ride-1", "same", 10.0, Some(120.0)),
    ] {
        engine
            .db
            .execute(
                "INSERT INTO section_activities (section_id, activity_id, direction,
                     start_index, end_index, distance_meters, lap_time, lap_pace, excluded,
                     projected_m)
                 VALUES ('auto1', ?1, ?2, 50, 90, 800.0, ?3, ?4, 0, ?5)",
                rusqlite::params![activity, direction, lap_time, 800.0 / lap_time, projected],
            )
            .expect("traversal");
    }
    let series = crate::persistence::records::record_direction_series(&engine.db, "auto1", "Ride");
    let times: Vec<f64> = series.iter().map(|p| p.time).collect();
    assert_eq!(
        times,
        vec![200.0, 240.0, 300.0, 280.0, 260.0, 240.0, 220.0, 200.0]
    );
    let ids: Vec<&str> = series.iter().map(|p| p.activity_id.as_str()).collect();
    assert!(ids.iter().all(|id| !id.starts_with("Run")));
    assert_eq!(ids.len(), 8, "one point per outing");
}

fn ride_figure(
    screen: &crate::FfiThresholdsScreenData,
    field: crate::FfiThresholdField,
) -> crate::FfiThresholdFigure {
    screen
        .sports
        .iter()
        .find(|s| s.sport == "Ride")
        .and_then(|s| s.figures.iter().find(|f| f.field == field))
        .cloned()
        .unwrap()
}

/// Scenario: the sport settings give Ride an FTP of 250 and a Garmin row gives
/// 260. Nothing gives a threshold heart rate, and only the sport settings give
/// a maximum heart rate.
///
/// Expected behaviour: the FTP reads 250 from the sport settings and lists
/// Garmin's 260 as another source; a figure one source gives, and one nothing
/// gives, list no others.
#[test]
fn a_figure_lists_the_values_other_sources_give() {
    use crate::persistence::fitness::sport_settings::{ThresholdField, record_source_threshold};
    use crate::persistence::library::sources::FfiSourceKind;
    let (_dir, engine) = days_engine();
    hold_intervals_icu_ride(&engine.db);
    engine
        .db
        .execute(
            "INSERT INTO sport_settings (id, data, updated_at) VALUES ('current', ?, 0)",
            [r#"[{"types":["Ride"],"ftp":250,"max_hr":190}]"#],
        )
        .unwrap();
    record_source_threshold(
        &engine.db,
        FfiSourceKind::Garmin,
        "Ride",
        ThresholdField::Ftp,
        260.0,
        0,
    )
    .unwrap();

    let screen = super::thresholds_screen_at(&engine.db, 86_400);
    let ftp = ride_figure(&screen, crate::FfiThresholdField::Ftp);
    assert_eq!(ftp.value, Some(250.0));
    assert_eq!(ftp.source, Some(crate::FfiThresholdSource::SportSettings));
    assert_eq!(
        ftp.others,
        vec![crate::FfiThresholdOther {
            value: 260.0,
            source: crate::FfiThresholdSource::Garmin,
        }]
    );
    assert!(
        ride_figure(&screen, crate::FfiThresholdField::MaxHr)
            .others
            .is_empty()
    );
    assert!(
        ride_figure(&screen, crate::FfiThresholdField::ThresholdHr)
            .others
            .is_empty()
    );
}

/// Scenario: an earlier build kept an FTP of 300 the athlete typed, while the
/// sport settings say 250 and Garmin 250.
///
/// Expected behaviour: the sport settings' 250 is read, and Garmin's equal
/// value is listed beside it; the athlete's 300 is not a source.
#[test]
fn an_athletes_stored_figure_is_neither_read_nor_listed() {
    use crate::persistence::fitness::sport_settings::{
        ThresholdField, place_threshold_row, record_source_threshold,
    };
    use crate::persistence::library::sources::FfiSourceKind;
    let (_dir, engine) = days_engine();
    hold_intervals_icu_ride(&engine.db);
    engine
        .db
        .execute(
            "INSERT INTO sport_settings (id, data, updated_at) VALUES ('current', ?, 0)",
            [r#"[{"types":["Ride"],"ftp":250}]"#],
        )
        .unwrap();
    record_source_threshold(
        &engine.db,
        FfiSourceKind::Garmin,
        "Ride",
        ThresholdField::Ftp,
        250.0,
        0,
    )
    .unwrap();
    let from = day("2026-01-01")
        .and_time(chrono::NaiveTime::MIN)
        .and_utc()
        .timestamp();
    place_threshold_row(&engine.db, "athlete", "Ride", "ftp", 300.0, Some(from), 0).unwrap();

    let at = day("2026-02-01")
        .and_time(chrono::NaiveTime::MIN)
        .and_utc()
        .timestamp();
    let ftp = ride_figure(
        &super::thresholds_screen_at(&engine.db, at),
        crate::FfiThresholdField::Ftp,
    );
    assert_eq!(ftp.value, Some(250.0));
    assert_eq!(ftp.source, Some(crate::FfiThresholdSource::SportSettings));
    assert_eq!(
        ftp.others
            .iter()
            .map(|o| (o.value, o.source))
            .collect::<Vec<_>>(),
        vec![(250.0, crate::FfiThresholdSource::Garmin)]
    );
}

/// Scenario: an activity sits in the ledger of a section that merged away, in
/// the record move that handed another activity its record, in a reference
/// anchor and in a re-cut that also carries a record move.
///
/// Expected behaviour: the activity read keeps the rows of the section that
/// is gone, under the name the ledger kept and with the live section that took
/// its ground, lists the record it gained or lost and the reference it was
/// anchored as, and shows a record move folded into a re-cut once, on the
/// re-cut.
#[test]
fn the_activity_read_keeps_the_changes_of_a_gone_section_and_lists_records_and_references() {
    let engine = crate::persistence::PersistentEngine::in_memory().expect("engine");
    engine
        .db
        .execute(
            "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                distance_meters, is_user_defined, version, created_at)
             VALUES ('s2', 'auto', 'Survivor', 'Ride', '[]', 1000.0, 0, 1, '2026-01-01T00:00:00Z')",
            [],
        )
        .expect("live section");
    let row = |section: &str, at: &str, kind: &str, details: &str| {
        engine
            .db
            .execute(
                "INSERT INTO section_history (section_id, at, kind, details)
                 VALUES (?1, ?2, ?3, ?4)",
                rusqlite::params![section, at, kind, details],
            )
            .expect("history");
    };
    row(
        "s1",
        "2026-02-01T00:00:00Z",
        "recut",
        r#"{"around":["a1"],"around_judged":true}"#,
    );
    row(
        "s1",
        "2026-02-02T00:00:00Z",
        "merged",
        r#"{"into":"s2","name":"Old climb","around":["a1"],"around_judged":true}"#,
    );
    row(
        "s2",
        "2026-03-01T00:00:00Z",
        "pr_rebased",
        r#"{"sport":"Ride","direction":"same","from_activity_id":"a1","from_time":100.0,"to_activity_id":"a2","to_time":90.0}"#,
    );
    row(
        "s2",
        "2026-04-01T00:00:00Z",
        "reference_anchored",
        r#"{"activity":"a1","start_index":0,"end_index":4}"#,
    );
    row(
        "s2",
        "2026-05-01T00:00:00Z",
        "recut",
        r#"{"around":["a1"],"around_judged":true}"#,
    );
    row(
        "s2",
        "2026-05-01T00:00:00Z",
        "pr_rebased",
        r#"{"sport":"Ride","direction":"same","from_activity_id":"a1","from_time":90.0,"to_activity_id":"a3","to_time":80.0}"#,
    );

    let read = |activity: &str| {
        let mut changes = engine.activity_detail_data(activity, 1).ledger_changes;
        changes.sort_by(|a, b| a.at.cmp(&b.at).then(a.relation.cmp(&b.relation)));
        changes
    };
    let summary = |activity: &str| -> Vec<(String, String, String, bool, Option<String>)> {
        read(activity)
            .into_iter()
            .map(|c| {
                (
                    c.section_id,
                    c.kind,
                    c.relation,
                    c.available,
                    c.survivor.map(|s| s.id),
                )
            })
            .collect()
    };
    let row_of = |s: &str, k: &str, r: &str, available: bool, survivor: Option<&str>| {
        (
            s.to_string(),
            k.to_string(),
            r.to_string(),
            available,
            survivor.map(str::to_string),
        )
    };

    assert_eq!(
        summary("a1"),
        vec![
            row_of("s1", "recut", "around", false, Some("s2")),
            row_of("s1", "merged", "around", false, Some("s2")),
            row_of("s2", "pr_rebased", "record_lost", true, None),
            row_of("s2", "reference_anchored", "reference", true, None),
            row_of("s2", "recut", "around", true, None),
        ],
        "the recut's own record move is not listed a second time"
    );
    let gone = read("a1");
    assert_eq!(gone[0].section_name.as_deref(), Some("Old climb"));
    assert_eq!(
        gone[0].survivor.as_ref().and_then(|s| s.name.as_deref()),
        Some("Survivor")
    );
    assert_eq!(gone[2].section_name.as_deref(), Some("Survivor"));

    assert_eq!(
        summary("a2"),
        vec![row_of("s2", "pr_rebased", "record_gained", true, None)]
    );
    assert_eq!(
        summary("a3"),
        vec![row_of("s2", "pr_rebased", "record_gained", true, None)],
        "a record move folded into a re-cut that names another ride is still its own row"
    );
}

/// Scenario: three activities. One detection has not processed, one it
/// processed that no ledger row names, one named by a quiet row alone, and one
/// named by two changes to one section and one to another.
///
/// Expected behaviour: the first reads `Pending`, the second and third read
/// `Unchanged`, and the last reads `Changed` with two changed sections.
#[test]
fn the_activity_read_says_whether_detection_changed_a_section_of_it() {
    use crate::FfiActivityChangeState as State;
    let engine = crate::persistence::PersistentEngine::in_memory().expect("engine");
    for id in ["quiet", "silent", "busy"] {
        engine
            .db
            .execute(
                "INSERT INTO processed_activities (activity_id) VALUES (?1)",
                [id],
            )
            .expect("processed");
    }
    let row = |section: &str, at: &str, quiet: i64, details: &str| {
        engine
            .db
            .execute(
                "INSERT INTO section_history (section_id, at, kind, details, quiet)
                 VALUES (?1, ?2, 'recut', ?3, ?4)",
                rusqlite::params![section, at, details, quiet],
            )
            .expect("history");
    };
    row(
        "s1",
        "2026-02-01T00:00:00Z",
        1,
        r#"{"around":["quiet"],"around_judged":true}"#,
    );
    row(
        "s1",
        "2026-02-02T00:00:00Z",
        0,
        r#"{"around":["busy"],"around_judged":true}"#,
    );
    row(
        "s1",
        "2026-02-03T00:00:00Z",
        0,
        r#"{"around":["busy"],"around_judged":true}"#,
    );
    row(
        "s2",
        "2026-02-04T00:00:00Z",
        0,
        r#"{"around":["busy"],"around_judged":true}"#,
    );

    let read = |id: &str| {
        let detail = engine.activity_detail_data(id, 1);
        (detail.change_state, detail.changed_section_count)
    };
    assert_eq!(read("fresh"), (State::Pending, 0));
    assert_eq!(read("silent"), (State::Unchanged, 0));
    assert_eq!(read("quiet"), (State::Unchanged, 0));
    assert_eq!(read("busy"), (State::Changed, 2));
}

/// Scenario: a re-cut names one copy of a ride, and that copy then joins a
/// second copy which joins the copy that stays. A later re-cut names two of
/// the copies at once.
///
/// Expected behaviour: each copy of the ride, the one that stays and the ones
/// that joined it, lists each change once, whichever key the activity read is
/// opened under.
#[test]
fn every_copy_of_a_joined_ride_lists_each_change_that_named_one_of_them_once() {
    let engine = crate::persistence::PersistentEngine::in_memory().expect("engine");
    engine
        .db
        .execute(
            "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                distance_meters, is_user_defined, version, created_at)
             VALUES ('s1', 'auto', 'Line', 'Ride', '[]', 1000.0, 0, 1, '2026-01-01T00:00:00Z')",
            [],
        )
        .expect("section");
    for (at, details) in [
        (
            "2026-02-01T00:00:00Z",
            r#"{"around":["phone"],"around_judged":true}"#,
        ),
        (
            "2026-03-01T00:00:00Z",
            r#"{"around":["phone","watch"],"around_judged":true}"#,
        ),
    ] {
        engine
            .db
            .execute(
                "INSERT INTO section_history (section_id, at, kind, details)
                 VALUES ('s1', ?1, 'recut', ?2)",
                rusqlite::params![at, details],
            )
            .expect("recut");
    }
    crate::persistence::ride_sources::record_merge(&engine.db, "phone", "watch")
        .expect("phone joins watch");
    crate::persistence::ride_sources::record_merge(&engine.db, "watch", "intervals")
        .expect("watch joins intervals");

    for id in ["intervals", "watch", "phone"] {
        let listed: Vec<(String, String)> = engine
            .activity_detail_data(id, 1)
            .ledger_changes
            .into_iter()
            .map(|change| (change.at, change.relation))
            .collect();
        assert_eq!(
            listed,
            [
                ("2026-03-01T00:00:00Z".to_string(), "around".to_string()),
                ("2026-02-01T00:00:00Z".to_string(), "around".to_string()),
            ],
            "opened as {id}: each change lists once, newest first"
        );
    }
}

/// Scenario: an athlete east of Greenwich raised FTP from 240 to 255 in the sport
/// settings this morning, after the last ride intervals.icu scored. It is 08:00
/// on the wall clock and ten hours earlier by the true instant.
///
/// Expected behaviour: the Thresholds page answers 255, since activity dates are
/// wall-clock seconds and "now" is the wall clock.
#[test]
fn the_thresholds_page_reads_the_wall_clock_for_a_figure_from_this_morning() {
    let (_dir, engine) = days_engine();
    let today = 20_000 * 86_400_i64;
    for (id, date) in [("i1", today - 86_400), ("i2", today + 7 * 3_600 + 1_800)] {
        engine
            .db
            .execute(
                "INSERT INTO served_thresholds (activity_id, field, sport, date, value)
                 VALUES (?1, 'icu_ftp', 'Ride', ?2, 240)",
                rusqlite::params![id, date],
            )
            .unwrap();
    }
    engine
        .db
        .execute(
            "INSERT INTO sport_settings (id, data, updated_at) VALUES ('current', ?, 0)",
            [r#"[{"types":["Ride"],"ftp":255}]"#],
        )
        .unwrap();
    let wall = today + 8 * 3_600;
    let clock = crate::clock::Clock {
        now_seconds: wall - 10 * 3_600,
        now_wall_seconds: wall,
    };

    let screen = super::thresholds_screen_on(&engine.db, clock);

    assert_eq!(
        ride_figure(&screen, crate::FfiThresholdField::Ftp).value,
        Some(255.0)
    );
    let held =
        crate::persistence::fitness::sport_settings::thresholds_now_on(&engine.db, "Ride", clock);
    assert_eq!(held.ftp.map(|figure| figure.value), Some(255.0));
}

fn told_route_row(conn: &rusqlite::Connection, route: &str, at: &str, kind: &str, details: &str) {
    conn.execute(
        "INSERT INTO route_history (route_id, at, kind, details, quiet) VALUES (?1, ?2, ?3, ?4, 0)",
        rusqlite::params![route, at, kind, details],
    )
    .unwrap();
}

/// Scenario: route `r_1` merged into `r_2`, which later merged into `r_3`,
/// the one route still standing.
///
/// Expected behaviour: the detail read of the first id says it merged and
/// names the live end of the chain with its name, and the live route has no
/// retirement and counts its own told changes.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_route_absorbed_twice_names_its_live_survivor() {
    let engine = crate::persistence::PersistentEngine::in_memory().expect("engine");
    let conn = &engine.db;
    conn.execute(
        "INSERT INTO route_groups (id, representative_id, activity_ids, sport_type)
         VALUES ('r_3', 'a1', '[\"a1\",\"a2\",\"a3\"]', 'Ride')",
        [],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO route_names (route_id, custom_name) VALUES ('r_3', 'River loop')",
        [],
    )
    .unwrap();
    told_route_row(
        conn,
        "r_1",
        "2026-05-01 08:00:00",
        "merged",
        r#"{"routes":["r_2"],"count":{"before":2,"after":0}}"#,
    );
    told_route_row(
        conn,
        "r_2",
        "2026-05-01 08:00:00",
        "absorbed",
        r#"{"routes":["r_1"],"count":{"before":2,"after":4}}"#,
    );
    told_route_row(
        conn,
        "r_2",
        "2026-09-12 08:00:00",
        "merged",
        r#"{"routes":["r_3"],"count":{"before":4,"after":0}}"#,
    );
    told_route_row(
        conn,
        "r_3",
        "2026-09-12 08:00:00",
        "absorbed",
        r#"{"routes":["r_2"],"count":{"before":2,"after":6}}"#,
    );

    let gone = pooled::route_detail_data(conn, "r_1");
    assert!(gone.group.is_none());
    let retirement = gone
        .retirement
        .expect("the merged route says where it went");
    assert_eq!(retirement.kind, "merged");
    assert_eq!(retirement.into.as_deref(), Some("r_3"));
    assert_eq!(retirement.into_name.as_deref(), Some("River loop"));
    assert_eq!(gone.history_count, 1);

    let live = pooled::route_detail_data(conn, "r_3");
    assert!(live.retirement.is_none());
    assert_eq!(live.history_count, 1);
    assert!(pooled::route_detail_data(conn, "r_9").retirement.is_none());
}

/// Scenario: activity `a1` joined `r_2` from `r_1`, a hundred other activities then joined
/// `r_2`, and `r_1` merged away into it.
///
/// Expected behaviour: the activity's detail read names the join on `r_2`, the one that took
/// it from `r_1`, and the one it left on `r_1`. It lists `r_1` as gone with `r_2` as its
/// survivor, carries the match percentage the activity holds on `r_2`, leaves quiet rows out,
/// and lists nothing for an activity no row names.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_activity_lists_the_route_changes_that_name_it_after_the_history_grows() {
    let engine = crate::persistence::PersistentEngine::in_memory().expect("engine");
    let conn = &engine.db;
    conn.execute(
        "INSERT INTO route_groups (id, representative_id, activity_ids, sport_type)
         VALUES ('r_2', 'a2', '[\"a1\",\"a2\"]', 'Ride')",
        [],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO route_names (route_id, custom_name) VALUES ('r_2', 'River loop')",
        [],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO activity_matches (route_id, activity_id, match_percentage, direction)
         VALUES ('r_2', 'a1', 96.0, 'same')",
        [],
    )
    .unwrap();
    told_route_row(
        conn,
        "r_1",
        "2026-04-01 08:00:00",
        "left",
        r#"{"activities_out":["a1"],"routes":["r_2"],"count":{"before":3,"after":2}}"#,
    );
    told_route_row(
        conn,
        "r_2",
        "2026-04-01 08:00:00",
        "joined",
        r#"{"activities_in":["a1"],"routes":["r_1"],"count":{"before":1,"after":2}}"#,
    );
    conn.execute(
        "INSERT INTO route_history (route_id, at, kind, details, quiet)
         VALUES ('r_2', '2026-04-02 08:00:00', 'joined', '{\"activities_in\":[\"a1\"]}', 1)",
        [],
    )
    .unwrap();
    for n in 0..100 {
        told_route_row(
            conn,
            "r_2",
            &format!("2026-06-01 08:{:02}:00", n % 60),
            "joined",
            &format!(r#"{{"activities_in":["x{n}"],"count":{{"before":2,"after":3}}}}"#),
        );
    }
    told_route_row(
        conn,
        "r_1",
        "2026-07-01 08:00:00",
        "merged",
        r#"{"routes":["r_2"],"count":{"before":2,"after":0}}"#,
    );

    let changes = pooled::activity_detail_data(conn, "a1", 1).route_changes;
    let mut seen: Vec<_> = changes
        .iter()
        .map(|c| (c.route_id.as_str(), c.event.kind.as_str(), c.available))
        .collect();
    seen.sort();
    assert_eq!(seen, vec![("r_1", "left", false), ("r_2", "joined", true)]);
    let left = changes.iter().find(|c| c.route_id == "r_1").unwrap();
    assert_eq!(left.survivor.as_ref().map(|s| s.id.as_str()), Some("r_2"));
    assert_eq!(left.event.routes[0].id, "r_2");
    let joined = changes.iter().find(|c| c.route_id == "r_2").unwrap();
    assert_eq!(joined.route_name.as_deref(), Some("River loop"));
    assert_eq!(joined.match_percentage, Some(96.0));
    assert_eq!(joined.event.routes[0].id, "r_1");
    assert!(
        pooled::activity_detail_data(conn, "a9", 1)
            .route_changes
            .is_empty()
    );
}

/// Scenario: a route's history holds five told changes written in one second
/// and two older ones, a run of three quiet joins between them, and the
/// upgrade's baseline.
///
/// Expected behaviour: paging two lines at a time, newest first, lists every
/// told change once, folds the quiet run into one line, leaves the baseline
/// to the recorded-since date, and ends with no further cursor.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn route_history_pages_over_equal_times_drop_and_repeat_nothing() {
    let engine = crate::persistence::PersistentEngine::in_memory().expect("engine");
    let conn = &engine.db;
    conn.execute(
        "INSERT INTO route_history (route_id, at, kind, details, actor)
         VALUES ('r_1', '2026-01-01 00:00:00', 'baseline',
                 '{\"activities_in\":[\"a1\",\"a2\"],\"count\":{\"after\":2}}', 'upgrade')",
        [],
    )
    .unwrap();
    told_route_row(
        conn,
        "r_1",
        "2026-02-01 00:00:00",
        "joined",
        r#"{"activities_in":["a3"],"routes":["r_2"],"count":{"before":2,"after":3}}"#,
    );
    told_route_row(
        conn,
        "r_1",
        "2026-02-02 00:00:00",
        "left",
        r#"{"activities_out":["a3"],"routes":["r_2"],"count":{"before":3,"after":2}}"#,
    );
    for activity in ["a4", "a5", "a6"] {
        conn.execute(
            "INSERT INTO route_history (route_id, at, kind, details, quiet)
             VALUES ('r_1', '2026-03-01 00:00:00', 'joined', ?1, 1)",
            [format!(r#"{{"activities_in":["{activity}"]}}"#)],
        )
        .unwrap();
    }
    for _ in 0..5 {
        told_route_row(
            conn,
            "r_1",
            "2026-04-01 00:00:00",
            "reference_moved",
            r#"{"reference":{"before":"a1","after":"a2"}}"#,
        );
    }
    let told: Vec<i64> = conn
        .prepare("SELECT id FROM route_history WHERE quiet = 0 AND kind <> 'baseline'")
        .unwrap()
        .query_map([], |row| row.get(0))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();

    let mut seen: Vec<f64> = Vec::new();
    let mut quiet_lines = Vec::new();
    let mut before = None;
    let mut pages = 0;
    loop {
        let page = pooled::route_history(conn, "r_1", before, 2);
        assert!(page.events.len() <= 2);
        for event in &page.events {
            if event.quiet_count > 0 {
                quiet_lines.push(event.quiet_count);
            } else {
                seen.push(event.id);
            }
        }
        pages += 1;
        assert!(pages < 10, "the cursor never ended");
        match page.next_before {
            Some(next) => before = Some(next),
            None => break,
        }
    }

    let mut expected: Vec<f64> = told.iter().map(|&id| id as f64).collect();
    expected.sort_by(|a, b| b.total_cmp(a));
    assert_eq!(seen, expected, "every told change once, newest first");
    assert_eq!(quiet_lines, [3]);
    assert_eq!(
        pooled::route_detail_data(conn, "r_1")
            .recorded_since
            .as_deref(),
        Some("2026-01-01 00:00:00")
    );
    assert_eq!(pooled::route_detail_data(conn, "r_1").history_count, 7);
}

/// Scenario: the app was closed while a census removed activities, so the
/// pictures and saved cameras kept for them were never told.
///
/// Expected behaviour: launch, given the ids those stores hold, answers the ones
/// no stored activity has, and only those.
#[test]
fn launch_names_the_held_ids_no_stored_activity_has() {
    let (_dir, mut engine) = days_engine();
    hold_intervals_icu_ride(&engine.db);
    let held: Vec<String> = ["i1", "gone", "also-gone"].map(String::from).to_vec();
    let stats = engine.launch_data(None, &held).unwrap();
    assert_eq!(stats.unstored_candidate_ids, vec!["gone", "also-gone"]);
    let none = engine.launch_data(None, &[]).unwrap();
    assert!(none.unstored_candidate_ids.is_empty());
}

mod activity_weather {
    use crate::FfiWeatherSource;
    use crate::net::types::StreamDto;
    use crate::persistence::PersistentEngine;

    fn series(kind: &str, data: &[f64]) -> StreamDto {
        StreamDto {
            kind: kind.into(),
            data: data.iter().map(|v| Some(*v)).collect(),
            data2: None,
            lists: None,
        }
    }

    fn engine_with(id: &str, streams: &[StreamDto]) -> PersistentEngine {
        let engine = PersistentEngine::in_memory().expect("engine");
        if !streams.is_empty() {
            engine.store_activity_streams(id, streams).expect("streams");
        }
        engine
    }

    fn weather_of(engine: &PersistentEngine, id: &str) -> Option<crate::FfiActivityWeather> {
        super::pooled::activity_detail_data(&engine.db, id, 1).weather
    }

    #[test]
    fn the_stored_series_give_their_lowest_and_highest_and_a_mean_bearing() {
        let engine = engine_with(
            "w",
            &[
                series("weather_temp", &[8.0, 11.0, 14.0]),
                series("wind_speed", &[2.0, 6.0, 4.0]),
                series("wind_gust", &[5.0, 11.0, 7.0]),
                series("wind_deg", &[350.0, 10.0, 350.0]),
            ],
        );
        let weather = weather_of(&engine, "w").expect("weather");
        assert_eq!(weather.temp_min, Some(8.0));
        assert_eq!(weather.temp_max, Some(14.0));
        assert_eq!(weather.wind_min, Some(2.0));
        assert_eq!(weather.wind_max, Some(6.0));
        assert_eq!(weather.gust_max, Some(11.0));
        assert_eq!(weather.feels_like_min, None);
        assert_eq!(weather.feels_like_max, None);
        let from = weather.wind_from.expect("bearing");
        assert!(from < 10.0 || from > 350.0, "north, not south: {from}");
        assert_eq!(weather.source, FfiWeatherSource::IntervalsIcu);
    }

    #[test]
    fn an_activity_with_no_weather_row_has_no_weather() {
        let engine = engine_with("w", &[series("heartrate", &[140.0, 150.0])]);
        assert!(weather_of(&engine, "w").is_none());
        assert!(weather_of(&engine, "absent").is_none());
    }

    #[test]
    fn only_the_series_held_are_answered() {
        let engine = engine_with("w", &[series("weather_temp", &[8.0, 14.0])]);
        let weather = weather_of(&engine, "w").expect("weather");
        assert_eq!(weather.temp_min, Some(8.0));
        assert_eq!(weather.temp_max, Some(14.0));
        assert_eq!(weather.wind_min, None);
        assert_eq!(weather.wind_max, None);
        assert_eq!(weather.gust_max, None);
        assert_eq!(weather.wind_from, None);
    }

    #[test]
    fn a_dead_calm_has_no_bearing() {
        let engine = engine_with(
            "w",
            &[
                series("wind_speed", &[0.0, 0.0]),
                series("wind_deg", &[90.0, 90.0]),
            ],
        );
        let weather = weather_of(&engine, "w").expect("weather");
        assert_eq!(weather.wind_max, Some(0.0));
        assert_eq!(weather.wind_from, None);
    }

    #[test]
    fn seeded_series_are_bracketed_and_the_bearing_stays_on_the_compass() {
        let mut state: u64 = 0x2545_F491_4F6C_DD1D;
        let mut next = move |span: f64| {
            state ^= state << 13;
            state ^= state >> 7;
            state ^= state << 17;
            (state % 100_000) as f64 / 100_000.0 * span
        };
        for round in 0..40 {
            let len = 1 + (next(30.0) as usize);
            let temp: Vec<f64> = (0..len).map(|_| next(60.0) - 20.0).collect();
            let speed: Vec<f64> = (0..len).map(|_| next(25.0)).collect();
            let deg: Vec<f64> = (0..len).map(|_| next(360.0)).collect();
            let id = format!("r{round}");
            let engine = engine_with(
                &id,
                &[
                    series("weather_temp", &temp),
                    series("wind_speed", &speed),
                    series("wind_deg", &deg),
                ],
            );
            let weather = weather_of(&engine, &id).expect("weather");
            let (lo, hi) = (weather.temp_min.unwrap(), weather.temp_max.unwrap());
            assert!(temp.iter().all(|t| lo <= t + 1e-2 && *t <= hi + 1e-2));
            let (lo, hi) = (weather.wind_min.unwrap(), weather.wind_max.unwrap());
            assert!(speed.iter().all(|s| lo <= s + 1e-2 && *s <= hi + 1e-2));
            if let Some(from) = weather.wind_from {
                assert!((0.0..360.0).contains(&from), "{from}");
            }
        }
    }
}
