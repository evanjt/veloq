//! The routes screen orders, filters and counts before it pages.
//!
//! Scenario: a library with more groups and sections than one page holds, and
//! a screen that asks for the first page under a name order, a search and a
//! filter set.
//!
//! Expected behaviour: the page is the first page of the whole library under
//! that order, not the first page of the catalogue re-ordered afterwards, and
//! the two review counters are taken over the unfiltered catalogue.
//!
//! Run: `cargo test --test app -p veloqrs -- routes_screen_query::`

use tempfile::TempDir;
use tracematch::{Direction, FrequentSection, GpsPoint, SectionPortion};
use veloqrs::sections::CreateSectionParams;
use veloqrs::{
    FfiGroupSort, FfiRoutesScreenQuery, FfiSectionFilters, FfiSectionSort, PersistentEngine,
};

const NOW: i64 = 1_750_000_000;
const DAY: i64 = 86_400;
const POINTS_PER_TRACK: usize = 40;
const ACTIVITIES: usize = 24;

/// One short line per activity, each in its own place so the groups do not
/// collapse into one.
fn track(seed: usize) -> Vec<GpsPoint> {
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

/// Names run Z down to A as the index rises, so an order taken over the whole
/// library and an order taken over the first page disagree on every row.
fn name_for(i: usize) -> String {
    format!("{} route", (b'Z' - (i % 26) as u8) as char)
}

/// A detected section, which is what the two review counters and the auto
/// filters are about. `is_user_defined` is the accept.
fn auto_section(id: &str, seed: usize) -> FrequentSection {
    FrequentSection {
        id: id.to_string(),
        name: Some(name_for(seed)),
        sport_type: "Ride".to_string(),
        // Its own ground, away from the custom sections, or the save drops it
        // as dominated by one of them and the catalogue has no auto at all.
        polyline: track(seed + 1_000),
        representative_activity_id: format!("a{seed}"),
        representative_range: Some((0, POINTS_PER_TRACK as u32)),
        representative_reversed: false,
        activity_ids: vec![format!("a{seed}")],
        activity_portions: vec![SectionPortion {
            activity_id: format!("a{seed}"),
            start_index: 0,
            end_index: POINTS_PER_TRACK as u32 - 1,
            distance_meters: 900.0 + seed as f64,
            direction: Direction::Same,
        }],
        visit_count: (seed + 1) as u32,
        distance_meters: 900.0 + seed as f64,
        activity_traces: Default::default(),
        confidence: 0.9,
        observation_count: 1,
        average_spread: 5.0,
        point_density: Vec::new(),
        scale: None,
        is_user_defined: false,
        stability: 1.0,
        elevation_gain_m: None,
        avg_grade_percent: None,
        enrichment: Default::default(),
        rank: None,
        version: 1,
        updated_at: None,
        created_at: None,
    }
}

fn seeded() -> PersistentEngine {
    populated(PersistentEngine::in_memory().expect("memory engine"))
}

/// The same library on a file, for the tests that reopen it.
fn seeded_on(dir: &TempDir) -> PersistentEngine {
    let path = dir.path().join("routes.db");
    populated(PersistentEngine::new(path.to_str().expect("utf-8 path")).expect("engine"))
}

fn populated(mut engine: PersistentEngine) -> PersistentEngine {
    for i in 0..ACTIVITIES {
        let id = format!("a{i}");
        engine
            .add_activity(id.clone(), track(i), "Ride".into())
            .expect("add activity");
        engine
            .update_activity_metadata(
                &id,
                Some(NOW - (i as i64) * DAY),
                Some("ride"),
                Some(1_000.0 + i as f64 * 100.0),
                Some(3_600),
            )
            .expect("metadata");
        engine
            .create_section(CreateSectionParams {
                sport_type: "Ride".into(),
                polyline: track(i),
                distance_meters: 1_100.0 + i as f64,
                name: Some(name_for(i)),
                source_activity_id: Some(id.clone()),
                start_index: Some(0),
                end_index: Some(POINTS_PER_TRACK as u32 - 1),
            })
            .expect("create section");
    }
    let detected: Vec<FrequentSection> = (0..ACTIVITIES)
        .map(|i| auto_section(&format!("auto_{i}"), i))
        .collect();
    engine.apply_sections(detected).expect("apply sections");
    // A third of them accepted, the way the athlete accepts one, so the two
    // counters are different numbers and a test cannot pass on nothing.
    let to_accept: Vec<String> = engine
        .get_section_summaries()
        .iter()
        .filter(|s| s.section_type == "auto")
        .enumerate()
        .filter(|(i, _)| i % 3 == 0)
        .map(|(_, s)| s.id.clone())
        .collect();
    for id in &to_accept {
        engine.accept_section(id).expect("accept section");
    }
    engine.load().expect("load");
    engine
}

fn query() -> FfiRoutesScreenQuery {
    FfiRoutesScreenQuery {
        group_limit: 3,
        group_offset: 0,
        section_limit: 3,
        section_offset: 0,
        min_group_activity_count: 0,
        group_sort: FfiGroupSort::Activities,
        group_descending: None,
        group_search: String::new(),
        section_sort: FfiSectionSort::Visits,
        section_descending: None,
        section_search: String::new(),
        section_filters: FfiSectionFilters {
            hide_custom: false,
            hide_auto: false,
            hide_disabled: false,
            hide_unaccepted: false,
            only_unaccepted: false,
            recent_record_days: 0,
            recent_record_min_outings: 0,
            only_wellness_links: false,
            mark_wellness_links: false,
            ..Default::default()
        },
        route_filters: Default::default(),
        group_sport_type: None,
        section_sport_type: None,
        user_lat: f64::NAN,
        user_lng: f64::NAN,
    }
}

#[test]
fn a_search_reaches_past_the_first_page() {
    let engine = seeded();

    // The name the default order puts last, so a page-sized search finds it
    // only if the search ran before the paging.
    let target = engine
        .get_routes_screen_data(FfiRoutesScreenQuery {
            section_limit: 1_000,
            ..query()
        })
        .sections
        .last()
        .expect("a section")
        .name
        .clone()
        .unwrap_or_default();

    let found = engine.get_routes_screen_data(FfiRoutesScreenQuery {
        section_search: target.clone(),
        ..query()
    });

    assert!(
        found
            .sections
            .iter()
            .any(|s| s.name.as_deref() == Some(target.as_str())),
        "searching for {target:?} found {:?}",
        found.sections.iter().map(|s| &s.name).collect::<Vec<_>>()
    );
}

/// The two chips beside the review counters say how many sections the athlete
/// can filter to. A page-sized tally is a lower bound nothing labels as one,
/// and the retired tally taken after `hide_disabled` reads zero by default.
#[test]
fn the_custom_and_retired_counters_cover_the_catalogue_not_the_page() {
    let mut engine = seeded();
    let retired: Vec<String> = engine
        .get_section_summaries()
        .iter()
        .filter(|s| s.section_type == "auto")
        .take(4)
        .map(|s| s.id.clone())
        .collect();
    for id in &retired {
        engine.disable_section(id).expect("disable section");
    }
    engine.load().expect("load");

    let page = engine.get_routes_screen_data(query());
    let whole = engine.get_routes_screen_data(FfiRoutesScreenQuery {
        section_limit: 1_000,
        ..query()
    });

    assert!(
        whole.custom_count > page.sections.len() as u32,
        "the custom counter has to exceed one page or the page could carry it"
    );
    assert_eq!(
        page.custom_count, whole.custom_count,
        "custom moved with the page size"
    );
    assert_eq!(
        page.removed_count,
        retired.len() as u32,
        "removed moved with the page size"
    );
    assert_eq!(page.removed_count, whole.removed_count);
    // A disabled row is still in the catalogue, so it is not a ledger
    // retirement: the graveyard count stays clear of the removed count.
    assert_eq!(page.ledger_retired_count, 0);
    assert_eq!(page.archived_retired_count, 0);

    // The chip's own filter is what its figure has to survive: hiding the
    // retired rows is the default, and the figure is what would come back.
    let hidden = engine.get_routes_screen_data(FfiRoutesScreenQuery {
        section_filters: FfiSectionFilters {
            hide_disabled: true,
            ..query().section_filters
        },
        ..query()
    });

    assert_eq!(hidden.removed_count, retired.len() as u32);
    assert_eq!(hidden.custom_count, whole.custom_count);
}

/// The removed count, the ledger's retired count and the archived count are
/// three different figures one screen read carries, so the entry points and
/// the "your matching changed" card cannot gate on the wrong one.
///
/// Scenario: a disabled section (still in the catalogue) on one library, and
/// a catalogue a detect dissolved with no cutover behind it on another.
///
/// Expected behaviour: the disabled row is the removed count and leaves the
/// ledger empty; the dissolved ones fill the ledger with no removed row and,
/// having no archived row, leave the archived count zero.
#[test]
fn the_removed_and_ledger_retired_counts_are_distinct() {
    // A disabled section is a removed row: still in the catalogue, so it is
    // not a ledger retirement and holds no archived row.
    let mut engine = seeded();
    let removed_id = engine
        .get_section_summaries()
        .iter()
        .find(|s| s.section_type == "auto")
        .expect("an auto section")
        .id
        .clone();
    engine
        .disable_section(&removed_id)
        .expect("disable section");
    engine.load().expect("load");

    let data = engine.get_routes_screen_data(query());
    assert_eq!(
        data.removed_count, 1,
        "the disabled row is the removed count"
    );
    assert_eq!(
        data.ledger_retired_count, 0,
        "a disabled row is still in the catalogue"
    );
    assert_eq!(
        data.archived_retired_count, 0,
        "no cutover wrote an archived row"
    );

    // A later detect dissolves the hand-drawn sections the detector itself
    // would not draw, filling the ledger with nothing removed and, absent a
    // cutover, nothing archived.
    let mut engine = seeded();
    for _ in 0..3 {
        detect_and_save(&mut engine);
    }
    engine.load().expect("load");

    let data = engine.get_routes_screen_data(query());
    let ledger = engine.retired_sections().len() as u32;
    assert!(
        ledger > 0,
        "the re-detect has to dissolve the hand-drawn sections"
    );
    assert_eq!(data.removed_count, 0, "a dissolve is not a removal");
    assert_eq!(
        data.ledger_retired_count, ledger,
        "the screen read carries the same graveyard the retired screen lists"
    );
    assert_eq!(
        data.archived_retired_count, 0,
        "no cutover wrote an archived row"
    );
}

/// One detect and its cache-aware apply, the way the app applies a finished
/// detect. The synthetic tracks share no ground, so the detector's output
/// carries none of the hand-drawn sections and each round dissolves more of
/// them into the ledger.
fn detect_and_save(engine: &mut PersistentEngine) {
    let handle = engine.detect_sections_background();
    let (main, cache_update) = handle.recv_with_cache();
    let (sections, _) = main.unwrap_or_default();
    engine
        .apply_sections_save_with_cache(sections, cache_update)
        .expect("apply the detect");
}

#[test]
fn the_review_counters_cover_the_catalogue_not_the_page() {
    let engine = seeded();

    let page = engine.get_routes_screen_data(query());
    let whole = engine.get_routes_screen_data(FfiRoutesScreenQuery {
        section_limit: 1_000,
        ..query()
    });

    assert!(
        whole.accepted_auto_count > 0 && whole.unaccepted_auto_count > 0,
        "the fixture needs both an accepted and an unaccepted auto section, \
         or this test passes on nothing: {} accepted, {} unaccepted",
        whole.accepted_auto_count,
        whole.unaccepted_auto_count
    );
    assert!(
        whole.unaccepted_auto_count > page.sections.len() as u32,
        "the counter has to exceed one page or the page could carry it"
    );
    assert_eq!(
        page.accepted_auto_count, whole.accepted_auto_count,
        "the accepted counter moved with the page size"
    );
    assert_eq!(
        page.unaccepted_auto_count, whole.unaccepted_auto_count,
        "the unaccepted counter moved with the page size"
    );
}

// ============================================================================
// The record mark the sections list draws
// ============================================================================
//
// The feed card marks the activity that set a section record and the activity
// plot marks the encounter. The list row had nothing, so the row record carries
// the same fact keyed by section: the record holder is also the latest activity
// to travel it.

/// A section `activity_id` travels, by the junction the engine wrote.
fn section_travelled_by(db: &rusqlite::Connection, activity_id: &str) -> String {
    db.query_row(
        "SELECT section_id FROM section_activities WHERE activity_id = ?1 LIMIT 1",
        rusqlite::params![activity_id],
        |r| r.get(0),
    )
    .expect("a section the activity travels")
}

/// The record row the indicator pass writes, placed by hand so the test says
/// which activity holds the record rather than depending on the pass.
fn set_record(db: &rusqlite::Connection, section_id: &str, activity_id: &str) {
    db.execute(
        "INSERT OR REPLACE INTO activity_indicators
         (activity_id, indicator_type, target_id, target_name, direction,
          lap_time, trend, computed_at)
         VALUES (?1, 'section_pr', ?2, '', 'same', 100.0, 0, 0)",
        rusqlite::params![activity_id, section_id],
    )
    .expect("insert indicator");
}

/// A lap time on `activity_id`'s pass over the section. The fixture's passes
/// carry none, and an untimed pass is not one the record rule judges.
fn time_outing(db: &rusqlite::Connection, section_id: &str, activity_id: &str, lap_time: f64) {
    db.execute(
        "UPDATE section_activities SET lap_time = ?3
         WHERE section_id = ?1 AND activity_id = ?2",
        rusqlite::params![section_id, activity_id, lap_time],
    )
    .expect("time the outing");
}

fn row_flag(engine: &PersistentEngine, section_id: &str) -> bool {
    let page = engine.get_routes_screen_data(FfiRoutesScreenQuery {
        section_limit: 1_000,
        ..query()
    });
    page.sections
        .iter()
        .find(|s| s.id == section_id)
        .unwrap_or_else(|| panic!("{section_id} is on the page"))
        .latest_is_record
}

#[test]
fn a_section_whose_latest_outing_holds_its_record_is_flagged() {
    let engine = seeded();
    let db = engine.raw_connection();

    // `a0` is the newest activity in the fixture: the dates run backwards from
    // NOW as the index rises.
    let newest = section_travelled_by(db, "a0");
    time_outing(db, &newest, "a0", 100.0);
    set_record(db, &newest, "a0");

    assert!(
        row_flag(&engine, &newest),
        "the record is held by the section's most recent outing"
    );
}

fn row_recent_flag(engine: &PersistentEngine, section_id: &str) -> bool {
    let page = engine.get_routes_screen_data(FfiRoutesScreenQuery {
        section_limit: 1_000,
        ..query()
    });
    page.sections
        .iter()
        .find(|s| s.id == section_id)
        .unwrap_or_else(|| panic!("{section_id} is on the page"))
        .latest_is_recent_record
}

/// Moves `activity_id`'s start `days_ago` days before the real clock, an hour
/// inside the day so the clock moving on cannot push a window edge out.
fn start_days_ago(db: &rusqlite::Connection, activity_id: &str, days_ago: i64) {
    let wall = chrono::Local::now().naive_local().and_utc().timestamp();
    db.execute(
        "UPDATE activities SET start_date = ?2 WHERE id = ?1",
        rusqlite::params![activity_id, wall - days_ago * DAY + 3_600],
    )
    .expect("move the start");
}

#[test]
fn a_latest_record_shines_only_while_the_latest_outing_is_recent() {
    // (label, days since the latest outing, shines)
    let cases = [
        ("thirteen_days_ago", 13, true),
        ("an_hour_inside_the_edge", 14, true),
        ("fifteen_days_ago", 15, false),
    ];
    for (label, days_ago, shines) in cases {
        let engine = seeded();
        let db = engine.raw_connection();
        let newest = section_travelled_by(db, "a0");
        time_outing(db, &newest, "a0", 100.0);
        set_record(db, &newest, "a0");
        start_days_ago(db, "a0", days_ago);

        assert!(row_flag(&engine, &newest), "{label}");
        assert_eq!(row_recent_flag(&engine, &newest), shines, "{label}");
    }
}

#[test]
fn a_latest_outing_that_holds_no_record_never_shines() {
    let engine = seeded();
    let db = engine.raw_connection();
    let newest = section_travelled_by(db, "a0");
    time_outing(db, &newest, "a0", 100.0);
    start_days_ago(db, "a0", 1);

    assert!(!row_flag(&engine, &newest));
    assert!(!row_recent_flag(&engine, &newest));
}

#[test]
fn a_record_set_on_an_older_outing_is_not_flagged() {
    let engine = seeded();
    let db = engine.raw_connection();

    // A section both `a0` and an older activity travel, with the record on the
    // older one: the athlete's last time here was not their best.
    let shared = section_travelled_by(db, "a0");
    db.execute(
        "INSERT OR REPLACE INTO section_activities
         (section_id, activity_id, direction, start_index, end_index,
          distance_meters, lap_time, excluded)
         VALUES (?1, 'a5', 'same', 0, 39, 900.0, 200.0, 0)",
        rusqlite::params![shared],
    )
    .expect("add an older traversal");
    time_outing(db, &shared, "a0", 250.0);
    set_record(db, &shared, "a5");

    assert!(
        !row_flag(&engine, &shared),
        "the record is older than the latest outing, so the row claims nothing"
    );
}

#[test]
fn a_page_shows_the_same_names_as_a_read_that_names_the_whole_catalogue() {
    let mut engine = PersistentEngine::in_memory().expect("memory engine");
    for i in 0..ACTIVITIES {
        let id = format!("a{i}");
        engine
            .add_activity(id.clone(), track(i), "Ride".into())
            .expect("add activity");
        engine
            .update_activity_metadata(
                &id,
                Some(NOW - (i as i64) * DAY),
                Some("ride"),
                Some(1_000.0),
                Some(3_600),
            )
            .expect("metadata");
    }
    let detected: Vec<FrequentSection> = (0..ACTIVITIES)
        .map(|i| FrequentSection {
            name: None,
            ..auto_section(&format!("auto_{i}"), i)
        })
        .collect();
    engine.apply_sections(detected).expect("apply sections");
    // Grouping is lazy, and `load` reads back only what was stored.
    assert!(
        !engine.get_groups().is_empty(),
        "the seed has no route groups"
    );
    engine.load().expect("load");

    let names_under = |sort: FfiSectionSort, group_sort: FfiGroupSort| {
        let screen = engine.get_routes_screen_data(FfiRoutesScreenQuery {
            group_limit: 100,
            section_limit: 100,
            section_sort: sort,
            group_sort,
            ..query()
        });
        let mut sections: Vec<_> = screen
            .sections
            .into_iter()
            .map(|s| (s.id, s.name))
            .collect();
        let mut groups: Vec<_> = screen
            .groups
            .into_iter()
            .map(|g| (g.group_id, g.custom_name))
            .collect();
        sections.sort();
        groups.sort();
        (sections, groups)
    };
    let paged = names_under(FfiSectionSort::Visits, FfiGroupSort::Activities);
    let whole = names_under(FfiSectionSort::Name, FfiGroupSort::Name);

    assert!(!paged.0.is_empty() && !paged.1.is_empty());
    assert!(
        paged.0.iter().all(|(_, name)| name.is_some()),
        "{:?}",
        paged.0
    );
    assert!(
        paged.1.iter().all(|(_, name)| name.is_some()),
        "{:?}",
        paged.1
    );
    assert_eq!(paged, whole);
}

fn reopened(dir: &TempDir) -> PersistentEngine {
    let mut engine = PersistentEngine::new(dir.path().join("routes.db").to_str().unwrap()).unwrap();
    engine.load().unwrap();
    engine
}

#[test]
fn a_sport_filter_narrows_sections_before_the_page_and_the_counts() {
    let dir = TempDir::new().expect("tempdir");
    let engine = seeded_on(&dir);
    let mut ids: Vec<String> = engine
        .get_section_summaries()
        .into_iter()
        .map(|s| s.id)
        .collect();
    ids.sort();
    drop(engine);
    let conn = rusqlite::Connection::open(dir.path().join("routes.db")).unwrap();
    conn.execute("UPDATE sections SET sport_types = 'Ride'", [])
        .unwrap();
    for id in &ids[..4] {
        conn.execute(
            "UPDATE sections SET sport_types = 'Ride,Run' WHERE id = ?1",
            [id],
        )
        .unwrap();
    }
    conn.execute(
        "UPDATE sections SET sport_types = 'Run' WHERE id = ?1",
        [&ids[0]],
    )
    .unwrap();
    drop(conn);
    let engine = reopened(&dir);

    let runs = engine.get_routes_screen_data(FfiRoutesScreenQuery {
        section_sport_type: Some("Run".into()),
        section_limit: 2,
        ..query()
    });
    assert_eq!(runs.section_count, 4, "the total is the sport's own");
    assert_eq!(runs.filtered_section_count, 4);
    assert_eq!(runs.sections.len(), 2);
    assert!(runs.has_more_sections);
    assert!(
        runs.sections
            .iter()
            .all(|s| s.sport_types.iter().any(|t| t == "Run"))
    );

    let walks = engine.get_routes_screen_data(FfiRoutesScreenQuery {
        section_sport_type: Some("Walk".into()),
        ..query()
    });
    assert_eq!(walks.section_count, 0);
    assert!(walks.sections.is_empty());

    let everything = engine.get_routes_screen_data(FfiRoutesScreenQuery {
        section_limit: 1_000,
        ..query()
    });
    assert_eq!(everything.section_count as usize, ids.len());
}

#[test]
fn a_sport_filter_keeps_the_groups_any_member_was_recorded_in() {
    let dir = TempDir::new().expect("tempdir");
    drop(seeded_on(&dir));
    let conn = rusqlite::Connection::open(dir.path().join("routes.db")).unwrap();
    for (group, members) in [("g_solo", r#"["a0"]"#), ("g_pair", r#"["a1","a2"]"#)] {
        conn.execute(
            "INSERT INTO route_groups (id, representative_id, activity_ids, sport_type)
             VALUES (?1, ?2, ?3, 'Ride')",
            rusqlite::params![group, if group == "g_solo" { "a0" } else { "a1" }, members],
        )
        .unwrap();
    }
    conn.execute(
        "UPDATE activities SET sport_type = 'Run' WHERE id IN ('a0', 'a2')",
        [],
    )
    .unwrap();
    drop(conn);
    let engine = reopened(&dir);
    let ids = |sport: &str| -> Vec<String> {
        let mut ids: Vec<String> = engine
            .get_routes_screen_data(FfiRoutesScreenQuery {
                group_sport_type: Some(sport.into()),
                group_limit: 1_000,
                ..query()
            })
            .groups
            .into_iter()
            .map(|g| g.group_id)
            .collect();
        ids.sort();
        ids
    };

    assert_eq!(ids("Run"), ["g_pair", "g_solo"]);
    assert_eq!(ids("Ride"), ["g_pair"]);
    assert!(ids("Walk").is_empty());
    let narrowed = engine.get_routes_screen_data(FfiRoutesScreenQuery {
        group_sport_type: Some("Ride".into()),
        ..query()
    });
    assert_eq!(narrowed.group_count, 2);
    assert_eq!(narrowed.filtered_group_count, 1);
}

// ============================================================================
// The best time and last attempt the sections list draws
// ============================================================================

/// The page's row for a section, read under `sort`.
fn timed_rows(
    engine: &PersistentEngine,
    sort: FfiSectionSort,
    descending: Option<bool>,
) -> Vec<veloqrs::FfiSectionWithPolyline> {
    engine
        .get_routes_screen_data(FfiRoutesScreenQuery {
            section_limit: 1_000,
            section_sort: sort,
            section_descending: descending,
            ..query()
        })
        .sections
}

#[test]
fn a_row_carries_the_fastest_timed_pass_and_the_newest_pass_date() {
    let engine = seeded();
    let db = engine.raw_connection();

    let shared = section_travelled_by(db, "a0");
    db.execute(
        "INSERT INTO section_activities
         (section_id, activity_id, direction, start_index, end_index,
          distance_meters, lap_time, excluded, coverage)
         SELECT section_id, 'a5', direction, start_index, end_index,
                distance_meters, 200.0, 0, coverage
         FROM section_activities WHERE section_id = ?1 AND activity_id = 'a0'",
        rusqlite::params![shared],
    )
    .expect("add an older traversal");
    time_outing(db, &shared, "a0", 250.0);

    let rows = timed_rows(&engine, FfiSectionSort::Visits, None);
    let row = rows.iter().find(|s| s.id == shared).expect("row");
    assert_eq!(row.best_time_secs, Some(200.0), "the older pass was faster");
    assert_eq!(
        row.last_attempt,
        Some(NOW as f64),
        "the newest pass is a0, dated at NOW"
    );

    let untimed = rows
        .iter()
        .find(|s| s.id != shared && s.best_time_secs.is_none())
        .expect("a section with no timed pass");
    assert_eq!(untimed.last_attempt, None, "no timed pass, no date");
}

#[test]
fn best_and_last_orders_run_over_the_whole_library() {
    let engine = seeded();
    let db = engine.raw_connection();

    let slow = section_travelled_by(db, "a0");
    let fast = section_travelled_by(db, "a3");
    time_outing(db, &slow, "a0", 500.0);
    time_outing(db, &fast, "a3", 90.0);

    let best = timed_rows(&engine, FfiSectionSort::Best, None);
    assert_eq!(best[0].id, fast, "fastest first");
    assert_eq!(best[1].id, slow);
    assert!(
        best[2..].iter().all(|s| s.best_time_secs.is_none()),
        "untimed sections follow"
    );

    let slowest = timed_rows(&engine, FfiSectionSort::Best, Some(true));
    assert_eq!(slowest[0].id, slow, "the other direction");
    assert!(slowest[2..].iter().all(|s| s.best_time_secs.is_none()));

    let last = timed_rows(&engine, FfiSectionSort::Last, None);
    assert_eq!(last[0].id, slow, "a0 is the newest activity");
    assert_eq!(last[1].id, fast);
}

#[test]
fn only_unaccepted_lists_exactly_the_auto_sections_not_accepted() {
    let dir = TempDir::new().expect("tempdir");
    let engine = seeded_on(&dir);

    let page = engine.get_routes_screen_data(FfiRoutesScreenQuery {
        section_limit: 1_000,
        section_filters: FfiSectionFilters {
            only_unaccepted: true,
            ..Default::default()
        },
        ..query()
    });
    let whole = engine.get_routes_screen_data(FfiRoutesScreenQuery {
        section_limit: 1_000,
        ..query()
    });

    assert!(page.unaccepted_auto_count > 0);
    assert_eq!(page.sections.len() as u32, page.unaccepted_auto_count);
    assert_eq!(page.filtered_section_count, page.unaccepted_auto_count);
    assert!(
        page.sections
            .iter()
            .all(|s| s.section_type == "auto" && !s.is_user_defined && !s.disabled)
    );
    assert_eq!(
        page.unaccepted_auto_count, whole.unaccepted_auto_count,
        "the counter is the catalogue's"
    );
}
