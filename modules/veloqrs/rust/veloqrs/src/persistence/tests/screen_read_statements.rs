//! Scenario: a screen read that was flat in the library starts issuing a query
//! per activity or per section, which blocks the JavaScript thread for longer
//! as the library grows and fails no other test.
//!
//! Expected behaviour: each read issues the same number of statements against a
//! library three times the size, or, for the read that returns the whole
//! catalogue, a count that grows no faster than the catalogue it returns. The
//! count reads no clock, so it holds on every machine. It does not see a Rust
//! loop over an in-memory catalogue, which a bench would measure.

use crate::poison::Recover;
use std::hint::black_box;
use std::sync::Mutex;

use tracematch::GpsPoint;

use crate::persistence::wellness::WellnessRow;
use crate::sections::CreateSectionParams;
use crate::{FfiInsightsParams, FfiTimestampRange, PersistentEngine};

const SMALL: usize = 60;
const LARGE: usize = 180;
const ACTIVITIES_PER_SECTION: usize = 4;
const POINTS_PER_TRACK: usize = 100;
const WELLNESS_DAYS_PER_ACTIVITY: i64 = 2;
const DAY: i64 = 86_400;
const NOW: i64 = 1_757_000_000;

static STATEMENTS: Mutex<usize> = Mutex::new(0);
/// One counted read at a time: the counter is shared by every test here.
static COUNTING: Mutex<()> = Mutex::new(());

fn count(_sql: &str) {
    *STATEMENTS.lock_recover() += 1;
}

fn statements_in(engine: &mut PersistentEngine, read: impl FnOnce(&mut PersistentEngine)) -> usize {
    let _one_at_a_time = COUNTING.lock_recover();
    *STATEMENTS.lock_recover() = 0;
    crate::test_trace::trace_statements!(engine.db, count);
    read(engine);
    crate::test_trace::untrace(&mut engine.db);
    *STATEMENTS.lock_recover()
}

fn track(seed: usize) -> Vec<GpsPoint> {
    let seed = seed - seed % ACTIVITIES_PER_SECTION;
    let base_lat = 46.0 + (seed % 20) as f64 * 0.05;
    let base_lng = 7.0 + (seed / 20) as f64 * 0.05;
    (0..POINTS_PER_TRACK)
        .map(|i| GpsPoint {
            latitude: base_lat + i as f64 * 0.0001,
            longitude: base_lng,
            elevation: Some(500.0 + i as f64),
        })
        .collect()
}

/// Wellness days ending today, a fixed number per activity so the days grow
/// with the library. A read that loops over days costs the same constant on a
/// library whose days do not grow, and its step ratio stays at 1 whatever it
/// does. The wellness reads take today from the clock, so the days are dated
/// from the same clock or no read reaches them.
fn seed_wellness(engine: &mut PersistentEngine, activities: usize) {
    let today = chrono::Local::now().date_naive();
    let rows: Vec<WellnessRow> = (0..activities as i64 * WELLNESS_DAYS_PER_ACTIVITY)
        .map(|back| WellnessRow {
            date: (today - chrono::Duration::days(back)).to_string(),
            ctl: Some(40.0 + (back % 30) as f64),
            atl: Some(45.0 + (back % 17) as f64),
            ramp_rate: Some(0.5),
            hrv: Some(50.0 + (back % 9) as f64 + 0.25),
            resting_hr: Some(48.0 + (back % 5) as f64),
            weight: Some(70.0),
            sleep_secs: Some(crate::WholeNumber(25_200 + back % 7_200)),
            sleep_score: Some(75.0 + (back % 20) as f64),
            soreness: Some((back % 5) as i32),
            fatigue: Some((back % 4) as i32),
            stress: Some((back % 3) as i32),
            mood: Some(3),
            motivation: Some(4),
            raw: None,
        })
        .collect();
    engine.upsert_wellness(&rows).expect("wellness");
}

fn seeded(activities: usize) -> PersistentEngine {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    for i in 0..activities {
        let id = format!("a{i}");
        engine
            .add_activity(id.clone(), track(i), "Ride".into())
            .expect("add activity");
        engine
            .update_activity_metadata(
                &id,
                Some(NOW - (i as i64) * DAY),
                Some("ride"),
                Some(12_345.0),
                Some(3_600),
            )
            .expect("metadata");
        if i % ACTIVITIES_PER_SECTION == 0 {
            engine
                .create_section(CreateSectionParams {
                    sport_type: "Ride".into(),
                    polyline: track(i),
                    distance_meters: 1_100.0,
                    name: Some(format!("Section {i}")),
                    source_activity_id: Some(id.clone()),
                    start_index: Some(0),
                    end_index: Some(POINTS_PER_TRACK as u32 - 1),
                })
                .expect("create section");
        }
    }
    seed_wellness(&mut engine, activities);
    // Grouping is lazy, and `load` reads back only what was stored.
    assert!(
        !engine.get_groups().is_empty(),
        "the seed has no route groups"
    );
    engine.load().expect("load");
    engine
}

fn insights_params() -> FfiInsightsParams {
    let week = 7 * DAY;
    FfiInsightsParams {
        history_limit: 20,
        current_start: (NOW - week) as f64,
        current_end: NOW as f64,
        prev_start: (NOW - 2 * week) as f64,
        prev_end: (NOW - week) as f64,
        chronic_start: (NOW - 4 * week) as f64,
        today_start: (NOW - DAY) as f64,
        include_sections: true,
        ranked_limit: 20,
        active_window_days: 180,
        strength_month: FfiTimestampRange {
            start_ts: (NOW - 30 * DAY) as f64,
            end_ts: NOW as f64,
        },
        strength_weeks: vec![FfiTimestampRange {
            start_ts: (NOW - week) as f64,
            end_ts: NOW as f64,
        }],
        wellness_oldest: "2026-01-01".to_string(),
        wellness_newest: "2026-12-31".to_string(),
    }
}

/// Keeps a read's result alive so the optimiser cannot drop the read.
fn consume<T>(value: T) {
    black_box(value);
}

#[test]
fn the_count_of_rides_no_source_returns_is_the_length_of_the_list() {
    let engine = seeded(SMALL);
    let listed = crate::persistence::origin::rides_no_source_returns(&engine.db)
        .unwrap()
        .len();
    let counted = crate::persistence::origin::count_rides_no_source_returns(&engine.db).unwrap();
    assert_eq!(counted as usize, listed);
    let screen = crate::persistence::screens::backup_screen_data(&engine.db).unwrap();
    assert_eq!(screen.rides_no_source_returns as usize, listed);
}

#[test]
fn map_screen_data_draws_no_routes_with_matching_off() {
    let engine = seeded(LARGE);
    engine.set_detection_enabled(false).expect("switch");

    let data = engine.map_screen_data(
        &crate::FfiMapFilter {
            is_metric: true,
            ..crate::FfiMapFilter::window(NOW - 365 * DAY, NOW)
        },
        true,
        false,
    );

    assert_eq!(data.route_count, 0);
    assert!(data.route_lines.is_none());
}

#[test]
fn map_screen_data_gives_each_route_line_the_route_list_distance() {
    let mut engine = seeded(SMALL);
    // Each activity's distance differs, so a line carrying another route's
    // figure, or none, reads wrong.
    let metrics = (0..SMALL)
        .map(|i| crate::ActivityMetrics {
            activity_id: format!("a{i}"),
            date: NOW - (i as i64) * DAY,
            distance: 10_000.0 + i as f64 * 37.0,
            ..Default::default()
        })
        .collect();
    engine.set_activity_metrics(metrics).expect("metrics");
    let listed: std::collections::HashMap<String, f64> =
        crate::persistence::routes::pooled::group_summaries(&engine.db)
            .into_iter()
            .map(|group| (group.group_id, group.distance_meters))
            .collect();

    let lines = engine
        .map_screen_data(
            &crate::FfiMapFilter {
                is_metric: true,
                ..crate::FfiMapFilter::window(NOW - 365 * DAY, NOW)
            },
            true,
            false,
        )
        .route_lines
        .expect("the layer is on")
        .routes
        .expect("an unstamped read ships the lines");
    assert!(!lines.is_empty(), "the seed draws no route");
    for line in &lines {
        let distance = listed.get(&line.route_id).copied().expect("a listed route");
        assert!(distance > 0.0);
        assert_eq!(line.distance_meters, distance, "{}", line.route_id);
    }
}

fn with_retired_sections(retired: usize) -> PersistentEngine {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    for i in 0..retired {
        let id = format!("gone_{i}");
        engine
            .append_section_history(&id, "dissolved", None, None)
            .expect("retire");
        if i % 2 == 0 {
            engine
                .append_section_history(&id, "archived", Some("{\"sport_type\":\"Ride\"}"), Some(1))
                .expect("archive");
        }
    }
    engine
}

/// A ledger of `rows` rows on one section, naming the ids `other{n}` and, on
/// one row, `target`.
fn ledger_of(rows: usize) -> PersistentEngine {
    let engine = PersistentEngine::in_memory().expect("engine");
    engine
        .db
        .execute(
            "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                distance_meters, is_user_defined, version, created_at)
             VALUES ('s1', 'auto', 'Line', 'Ride', '[]', 1000.0, 0, 1, '2026-01-01T00:00:00Z')",
            [],
        )
        .expect("section");
    for n in 0..rows {
        let ids = if n == rows / 2 {
            "\"target\"".to_string()
        } else {
            format!("\"other{n}\"")
        };
        engine
            .db
            .execute(
                "INSERT INTO section_history (section_id, at, kind, details)
                 VALUES ('s1', ?1, 'formed', ?2)",
                rusqlite::params![
                    format!("2026-01-01T00:{:02}:{:02}Z", n / 60 % 60, n % 60),
                    format!("{{\"around\":[{ids}],\"source\":\"x\"}}")
                ],
            )
            .expect("history");
    }
    engine
}

fn routes_read_statements(engine: &mut PersistentEngine) -> (usize, u32, u32) {
    let mut counts = (0, 0);
    let statements = statements_in(engine, |e| {
        let data = e.get_routes_screen_data(crate::FfiRoutesScreenQuery::default());
        counts = (data.ledger_retired_count, data.archived_retired_count);
    });
    (statements, counts.0, counts.1)
}

#[test]
fn routes_screen_data_counts_retired_sections_in_a_fixed_number_of_statements() {
    let mut few = with_retired_sections(5);
    let mut many = with_retired_sections(50);
    let (few_statements, few_ledger, few_archived) = routes_read_statements(&mut few);
    let (many_statements, many_ledger, many_archived) = routes_read_statements(&mut many);
    assert_eq!((few_ledger, few_archived), (5, 3));
    assert_eq!((many_ledger, many_archived), (50, 25));
    assert_eq!(
        many_statements, few_statements,
        "the retired counts are read per retired section"
    );
}

fn routes_page_statements(engine: &mut PersistentEngine, group_offset: u32) -> (usize, usize) {
    let mut shown = 0;
    let statements = statements_in(engine, |e| {
        let data = e.get_routes_screen_data(crate::FfiRoutesScreenQuery {
            group_limit: 100,
            group_offset,
            section_limit: 1,
            min_group_activity_count: 2,
            ..Default::default()
        });
        shown = data.groups.len();
    });
    (statements, shown)
}

#[test]
fn routes_screen_data_reads_a_page_of_routes_in_a_fixed_number_of_statements() {
    let mut few = seeded(5 * ACTIVITIES_PER_SECTION);
    let mut many = seeded(50 * ACTIVITIES_PER_SECTION);
    let (few_statements, few_shown) = routes_page_statements(&mut few, 0);
    let (many_statements, many_shown) = routes_page_statements(&mut many, 0);
    assert_eq!((few_shown, many_shown), (5, 50));
    assert_eq!(
        many_statements, few_statements,
        "the page reads something for each route it shows"
    );
}

#[test]
fn routes_screen_data_reads_no_filter_range_for_a_later_page() {
    let mut head = seeded(5 * ACTIVITIES_PER_SECTION);
    let mut later = seeded(50 * ACTIVITIES_PER_SECTION);
    let (first, first_shown) = routes_page_statements(&mut head, 0);
    let (next, next_shown) = routes_page_statements(&mut later, 45);
    assert_eq!((first_shown, next_shown), (5, 5));
    assert!(
        next < first,
        "a later page of five routes ran {next} statements and the first page of five {first}: \
         it works out the ranges again"
    );
}

#[test]
fn retired_counts_equal_the_retired_list_and_its_archived_subset() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    let departures = [
        ("a", "dissolved", None),
        ("b", "merged", Some("{\"into\":\"x\"}")),
        ("c", "superseded", Some("{\"into\":\"x\"}")),
        ("d", "superseded", Some("{\"superseded_by\":\"x\"}")),
        (
            "e",
            "superseded",
            Some("{\"into\":null,\"superseded_by\":\"x\"}"),
        ),
        ("f", "superseded", Some("{}")),
        ("g", "superseded", Some("not json")),
        ("h", "superseded", None),
    ];
    for (id, kind, details) in departures {
        engine
            .append_section_history(id, kind, details, None)
            .expect("departure");
    }
    for id in ["a", "c", "f", "h"] {
        engine
            .append_section_history(id, "archived", Some("{}"), Some(1))
            .expect("archive");
    }
    let list = engine.retired_sections();
    let archived = list
        .iter()
        .filter(|r| ["a", "c", "f", "h"].contains(&r.section_id.as_str()))
        .count() as u32;
    let data = engine.get_routes_screen_data(crate::FfiRoutesScreenQuery::default());
    assert_eq!(data.ledger_retired_count, list.len() as u32);
    assert_eq!(data.archived_retired_count, archived);
    assert_eq!((list.len(), archived), (4, 2));
}

/// A library of rides in which every ride is the source of its own section,
/// so the ranked list is longer than the cut the insights read keeps.
fn sectioned(sections: usize) -> PersistentEngine {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    for i in 0..sections {
        let id = format!("a{i}");
        engine
            .add_activity(id.clone(), track(i), "Ride".into())
            .expect("add activity");
        engine
            .set_activity_metrics(vec![crate::types::ActivityMetrics {
                activity_id: id.clone(),
                name: format!("Ride {id}"),
                date: NOW - (i as i64) * DAY,
                distance: 12_345.0,
                moving_time: 3_600,
                elapsed_time: 3_600,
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
            .create_section(CreateSectionParams {
                sport_type: "Ride".into(),
                polyline: track(i),
                distance_meters: 1_100.0,
                name: Some(format!("Lookout {i:04}")),
                source_activity_id: Some(id),
                start_index: Some(0),
                end_index: Some(POINTS_PER_TRACK as u32 - 1),
            })
            .expect("create section");
    }
    for i in 0..sections {
        let section_id = engine.get_section_summaries()[i].id.clone();
        for k in 0..ACTIVITIES_PER_SECTION {
            let lap_time = 300.0 + (k as f64) * 20.0 + (i % 7) as f64;
            engine
                .db
                .execute(
                    "INSERT INTO section_activities (section_id, activity_id, direction,
                         start_index, end_index, distance_meters, lap_time, lap_pace, excluded)
                     VALUES (?1, ?2, 'same', ?5, ?5 + 40, 800.0, ?3, ?4, 0)",
                    rusqlite::params![
                        section_id,
                        format!("a{}", (i + k) % sections),
                        lap_time,
                        800.0 / lap_time,
                        100 * (k as i64 + 1)
                    ],
                )
                .expect("traversal");
        }
    }
    engine.load().expect("load");
    engine
}

#[test]
fn insights_data_enriches_only_the_sections_it_keeps() {
    let mut params = insights_params();
    params.active_window_days = 10_000;
    params.ranked_limit = 5;
    let mut small = sectioned(20);
    let mut large = sectioned(200);

    let mut within_cut = 0;
    let mut past_cut_unnamed: Vec<String> = Vec::new();
    let a = statements_in(&mut small, |e| {
        let data = e.insights_data(&params);
        // Past the cut, the read keeps only a section a record card names.
        let named: std::collections::HashSet<&str> = data
            .recent_prs
            .iter()
            .map(|pr| pr.section_id.as_str())
            .chain(
                data.stale_pr_opportunities
                    .iter()
                    .map(|pr| pr.section_id.as_str()),
            )
            .collect();
        for batch in &data.ranked_sections {
            within_cut += batch.sections.len().min(params.ranked_limit as usize);
            past_cut_unnamed.extend(
                batch
                    .sections
                    .iter()
                    .skip(params.ranked_limit as usize)
                    .filter(|s| !named.contains(s.section_id.as_str()))
                    .map(|s| s.section_id.clone()),
            );
        }
        consume(data);
    });
    assert_eq!(within_cut, 5, "the cut keeps five sections");
    assert_eq!(
        past_cut_unnamed,
        Vec::<String>::new(),
        "past the cut, only a section a card names is kept"
    );
    let b = statements_in(&mut large, |e| consume(e.insights_data(&params)));
    assert!(
        b <= a,
        "insights_data ran {b} statements against 200 sections and {a} against 20: \
         it enriches sections it then drops"
    );
}

#[test]
fn the_ledger_index_follows_inserts_edits_deletes_and_a_backfill() {
    let engine = ledger_of(3);
    let listed = |id: &str| -> Vec<i64> {
        let mut stmt = engine
            .db
            .prepare(
                "SELECT history_id FROM section_history_activity WHERE activity_id = ?1
                 ORDER BY history_id",
            )
            .unwrap();
        stmt.query_map([id], |r| r.get(0))
            .unwrap()
            .map(Result::unwrap)
            .collect()
    };
    assert_eq!(listed("target"), [2]);

    engine
        .db
        .execute(
            "UPDATE section_history SET details = '{\"from\":\"moved\",\"around\":[]}' WHERE id = 2",
            [],
        )
        .unwrap();
    assert!(listed("target").is_empty());
    assert_eq!(listed("moved"), [2]);

    engine
        .db
        .execute("DELETE FROM section_history WHERE id = 2", [])
        .unwrap();
    assert!(listed("moved").is_empty());

    // The backfill an upgrade runs reaches rows written before the triggers.
    engine
        .db
        .execute_batch("DELETE FROM section_history_activity")
        .unwrap();
    let migration = include_str!("../../migrations/m20261220_140000_section_history_activity.sql");
    let backfill = migration
        .split("INSERT OR IGNORE INTO section_history_activity")
        .skip(1)
        .take(2)
        .map(|part| {
            let end = part.find(";\n").unwrap();
            format!(
                "INSERT OR IGNORE INTO section_history_activity{}",
                &part[..end]
            )
        })
        .collect::<Vec<_>>()
        .join(";\n");
    engine.db.execute_batch(&backfill).unwrap();
    assert_eq!(listed("other0"), [1]);
}

/// `ledger_of`, with every row's `around` list marked as judged by the writer,
/// so the activity read narrates the row that names `target`.
fn judged_ledger_of(rows: usize) -> PersistentEngine {
    let engine = ledger_of(rows);
    engine
        .db
        .execute(
            "UPDATE section_history
             SET details = json_set(details, '$.around_judged', json('true'))",
            [],
        )
        .expect("judged");
    engine
}

fn naming_target(
    engine: &mut PersistentEngine,
) -> (
    usize,
    Vec<crate::persistence::sections::history::ActivityLedgerChange>,
) {
    let mut found = Vec::new();
    let statements = statements_in(engine, |e| {
        found = crate::persistence::sections::history::pooled::ledger_changes_naming_activity(
            &e.db,
            "target",
            &std::collections::BTreeMap::new(),
        );
    });
    (statements, found)
}

#[test]
fn the_activity_read_of_a_ledger_costs_the_same_on_a_long_ledger() {
    let mut few = judged_ledger_of(5);
    let mut many = judged_ledger_of(50);
    let (few_statements, few_found) = naming_target(&mut few);
    let (many_statements, many_found) = naming_target(&mut many);
    assert_eq!((few_found.len(), many_found.len()), (1, 1));
    assert!(many_found[0].summary.is_some(), "the row keeps its summary");
    assert_eq!(
        many_statements, few_statements,
        "the activity read builds the history of every row on the section"
    );
}

#[test]
fn the_activity_read_gives_the_summary_the_whole_history_gives_the_row() {
    let mut engine = judged_ledger_of(4);
    let at = "2026-02-01T00:00:00Z";
    let recut = engine
        .append_section_history_at(
            "s1",
            "recut",
            Some("{\"around\":[\"target\"],\"around_judged\":true}"),
            None,
            at,
        )
        .expect("recut");
    for to in [90.0, 80.0] {
        engine
            .append_section_history_at(
                "s1",
                "pr_rebased",
                Some(&format!(
                    "{{\"sport\":\"Ride\",\"direction\":\"same\",\"from_time\":100.0,\"to_time\":{to}}}"
                )),
                None,
                at,
            )
            .expect("rebased");
    }
    let (_, found) = naming_target(&mut engine);
    let whole = engine.linked_section_history("s1");
    assert_eq!(found.len(), 2);
    for change in &found {
        let event = whole
            .iter()
            .find(|e| e.id == change.event_id.0 as f64)
            .expect("the row is in the history");
        assert_eq!(
            change.summary,
            event.details.as_ref().and_then(|d| d.summary.clone()),
            "{}",
            change.kind
        );
    }
    let recut_change = found
        .iter()
        .find(|c| c.event_id.0 == recut)
        .expect("the re-cut row");
    assert_eq!(
        recut_change.summary.as_ref().map(|s| s.records.len()),
        Some(2),
        "the record moves of the same instant fold into the re-cut"
    );
}

fn detail_statements(engine: &mut PersistentEngine) -> (usize, u32) {
    let mut count = 0;
    let statements = statements_in(engine, |e| {
        count = e.section_detail_data("s1").history_count;
    });
    (statements, count)
}

#[test]
fn section_detail_data_runs_the_same_statements_for_5_ledger_rows_and_100() {
    let mut few = ledger_of(5);
    let mut many = ledger_of(100);
    let (few_statements, few_count) = detail_statements(&mut few);
    let (many_statements, many_count) = detail_statements(&mut many);
    assert_eq!((few_count, many_count), (5, 100));
    assert_eq!(
        many_statements, few_statements,
        "the detail read builds every ledger row for a count"
    );
}

#[test]
fn the_detail_count_is_the_length_of_the_list_the_history_card_reads() {
    let mut engine = judged_ledger_of(4);
    let at = "2026-02-01T00:00:00Z";
    engine
        .append_section_history_at("s1", "recut", Some("{\"around_judged\":true}"), None, at)
        .expect("recut");
    for to in [90.0, 80.0] {
        engine
            .append_section_history_at(
                "s1",
                "pr_rebased",
                Some(&format!(
                    "{{\"sport\":\"Ride\",\"direction\":\"same\",\"from_time\":100.0,\"to_time\":{to}}}"
                )),
                None,
                at,
            )
            .expect("rebased");
    }
    engine
        .db
        .execute(
            "INSERT INTO section_history (section_id, at, kind, details)
             VALUES ('s1', '2026-03-01T00:00:00Z', 'archived', '{}')",
            [],
        )
        .expect("archived");
    let listed = engine.linked_section_history("s1");
    assert_eq!(listed.len(), 7, "the archived state is not listed");
    assert_eq!(
        engine.section_detail_data("s1").history_count,
        listed.len() as u32
    );
    assert_eq!(
        crate::persistence::screens::pooled::section_history_events(&engine.db, "s1").len(),
        listed.len()
    );
}
