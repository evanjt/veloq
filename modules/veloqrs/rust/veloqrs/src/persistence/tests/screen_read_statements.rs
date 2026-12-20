//! Scenario: a screen read that was flat in the library starts issuing a query
//! per activity or per section, which blocks the JavaScript thread for longer
//! as the library grows and fails no other test.
//!
//! Expected behaviour: each read issues the same number of statements against a
//! library three times the size, or, for the read that returns the whole
//! catalogue, a count that grows no faster than the catalogue it returns. The
//! count reads no clock, so it holds on every machine. The virtual machine
//! steps each read takes are held to a ceiling in the same way. Neither sees a
//! Rust loop over an in-memory catalogue, which a bench would measure.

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

#[derive(Clone, Copy)]
enum Side {
    Small,
    Large,
}

/// The first section and the first route group of a seeded library, which
/// differ between the two libraries.
struct Ids {
    section: String,
    group: String,
}

fn ids(engine: &mut PersistentEngine) -> Ids {
    Ids {
        section: engine.get_section_summaries()[0].id.clone(),
        group: engine.get_groups()[0].group_id.clone(),
    }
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
        efficiency_per_sport: 5,
        efficiency_min_hr_change_bpm: 1,
        efficiency_limit: 10,
        efficiency_min_efforts: 3,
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

/// Keeps a read's result alive so the optimiser cannot drop the read.
fn consume<T>(value: T) {
    black_box(value);
}

type Read = Box<dyn Fn(Side, &mut PersistentEngine)>;

fn reads(small: Ids, large: Ids) -> Vec<(&'static str, Read)> {
    let params = insights_params();
    let week = 7 * DAY;
    let pick = std::rc::Rc::new(move |side: Side| match side {
        Side::Small => (small.section.clone(), small.group.clone()),
        Side::Large => (large.section.clone(), large.group.clone()),
    });
    let (for_section, for_performance, for_route, for_route_performance) =
        (pick.clone(), pick.clone(), pick.clone(), pick);
    vec![
        ("stats", Box::new(|_, e| consume(e.stats()))),
        (
            "last_backup_at",
            Box::new(|_, e| {
                consume(crate::persistence::screens::last_backup_at(&e.db).unwrap());
            }),
        ),
        (
            "backup_scopes",
            Box::new(|_, e| {
                consume(crate::persistence::screens::backup_scopes(&e.db).unwrap());
            }),
        ),
        (
            "activity_count",
            Box::new(|_, e| {
                consume(e.activity_count());
            }),
        ),
        (
            "get_section_summaries",
            Box::new(|_, e| consume(e.get_section_summaries())),
        ),
        (
            "map_screen_data",
            Box::new(|_, e| {
                consume(e.map_screen_data(
                    &crate::FfiMapFilter {
                        is_metric: true,
                        ..crate::FfiMapFilter::window(NOW - 365 * DAY, NOW)
                    },
                    false,
                    false,
                ))
            }),
        ),
        (
            "map_screen_data_with_route_lines",
            Box::new(|_, e| {
                consume(e.map_screen_data(
                    &crate::FfiMapFilter {
                        is_metric: true,
                        ..crate::FfiMapFilter::window(NOW - 365 * DAY, NOW)
                    },
                    true,
                    false,
                ))
            }),
        ),
        (
            "map_screen_data_with_sections",
            Box::new(|_, e| {
                consume(e.map_screen_data(
                    &crate::FfiMapFilter {
                        is_metric: true,
                        ..crate::FfiMapFilter::window(NOW - 365 * DAY, NOW)
                    },
                    false,
                    true,
                ))
            }),
        ),
        (
            "routes_screen_data",
            Box::new(|_, e| {
                // A page smaller than the smaller library's lists, so the
                // page is the same size in both and only a scan can grow.
                consume(e.get_routes_screen_data(crate::FfiRoutesScreenQuery {
                    group_limit: 10,
                    section_limit: 10,
                    min_group_activity_count: 2,
                    ..Default::default()
                }))
            }),
        ),
        (
            "startup_data",
            Box::new(move |_, e| {
                consume(e.startup_data(NOW - week, NOW, NOW - 2 * week, NOW - week, &[], false))
            }),
        ),
        (
            "activity_detail_data",
            Box::new(|_, e| consume(e.activity_detail_data("a0", 2))),
        ),
        (
            "insights_data",
            Box::new(move |_, e| consume(e.insights_data(&params))),
        ),
        (
            "section_detail_data",
            Box::new(move |side, e| consume(e.section_detail_data(&for_section(side).0))),
        ),
        (
            "section_detail_performance",
            Box::new(move |side, e| {
                consume(e.section_detail_performance(&for_performance(side).0, 365, None, None))
            }),
        ),
        (
            "route_detail_data",
            Box::new(move |side, e| consume(e.route_detail_data(&for_route(side).1))),
        ),
        (
            "route_detail_performance",
            Box::new(move |side, e| {
                consume(e.route_detail_performance(&for_route_performance(side).1, 365, None, None))
            }),
        ),
        (
            "best_efforts_data",
            Box::new(|_, e| {
                consume(e.best_efforts_data(
                    0,
                    crate::clock::Clock {
                        now_seconds: NOW,
                        now_wall_seconds: NOW,
                    },
                ))
            }),
        ),
        (
            "fitness_screen_data",
            Box::new(|_, e| {
                let span = |days: i64| FfiTimestampRange {
                    start_ts: (NOW - days * DAY) as f64,
                    end_ts: NOW as f64,
                };
                consume(e.fitness_screen_data(
                    "2025-09-04",
                    &[7, 30, 90, 180, 365],
                    &crate::FfiFitnessScreenWindows {
                        heatmap_first_day: "2024-09-01".into(),
                        heatmap_last_day: "2025-09-04".into(),
                        months: span(730),
                        now_wall_seconds: NOW as f64,
                    },
                ))
            }),
        ),
        (
            "widget_snapshot_data",
            Box::new(move |_, e| {
                consume(e.widget_snapshot_data(
                    NOW - week,
                    NOW,
                    NOW - 2 * week,
                    NOW - week,
                    14,
                    100,
                ))
            }),
        ),
    ]
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn no_screen_read_issues_more_statements_for_a_larger_library() {
    let mut small = seeded(SMALL);
    let mut large = seeded(LARGE);

    for (name, read) in reads(ids(&mut small), ids(&mut large)) {
        let a = statements_in(&mut small, |e| read(Side::Small, e));
        let b = statements_in(&mut large, |e| read(Side::Large, e));
        assert!(
            b <= a,
            "{name} ran {b} statements against {LARGE} activities and {a} against {SMALL}, \
             more than the {a} it is allowed. It is querying per row rather than \
             looking up, and it blocks the JavaScript thread for every statement."
        );
    }
}

#[test]
fn the_count_of_rides_intervals_does_not_hold_is_the_length_of_the_list() {
    let engine = seeded(SMALL);
    let listed = crate::persistence::origin::rides_intervals_does_not_hold(&engine.db)
        .unwrap()
        .len();
    let counted =
        crate::persistence::origin::count_rides_intervals_does_not_hold(&engine.db).unwrap();
    assert_eq!(counted as usize, listed);
    let screen = crate::persistence::screens::backup_screen_data(&engine.db).unwrap();
    assert_eq!(screen.rides_not_on_intervals as usize, listed);
}

static STEPS: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);

fn count_step() -> bool {
    STEPS.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    false
}

/// The SQLite virtual machine steps `read` costs on `engine`'s connection.
fn steps_in(engine: &mut PersistentEngine, read: impl FnOnce(&mut PersistentEngine)) -> usize {
    STEPS.store(0, std::sync::atomic::Ordering::SeqCst);
    engine.db.progress_handler(1, Some(count_step)).unwrap();
    read(engine);
    engine.db.progress_handler(1, None::<fn() -> bool>).unwrap();
    STEPS.load(std::sync::atomic::Ordering::SeqCst)
}

/// How many times dearer, in virtual machine steps, a read may get for three
/// times the library. Steps are counted, not timed, so the same library gives
/// the same count on every machine and the ceilings sit close to what each
/// read costs.
///
/// A read that pages, windows or looks up returns what does not grow with the
/// library, so its steps stay level. A read that returns a row per catalogue
/// entry grows with the catalogue, and a loop over it inside a loop over the
/// activities would be nine times dearer. The three reads between them grow
/// with the data they assemble but stay under linear, and their ceiling holds
/// them there.
fn step_ceiling(name: &str) -> f64 {
    match name {
        "stats"
        | "last_backup_at"
        | "backup_scopes"
        | "activity_count"
        | "map_screen_data"
        | "section_detail_performance"
        | "route_detail_performance" => 1.0,
        // The summary card walks every stored wellness day for its baselines,
        // and the seed's days grow with the library, so it grows with them and
        // no faster.
        "startup_data" | "widget_snapshot_data" => 2.4,
        // Both lists page through their order indexes and the totals come
        // from stored counts, so it stays level; the page's own groups differ
        // between the two libraries by a step.
        "routes_screen_data" => 1.01,
        // All time ranks and counts every climbing activity, so it grows with
        // the library and no faster.
        "best_efforts_data" => 3.0,
        // Two years of monthly rows and totals sum every activity in them, so
        // the fitness read grows with the library and no faster.
        "fitness_screen_data" => 3.0,
        "get_section_summaries" | "map_screen_data_with_sections" => 3.5,
        // The layer names every route it draws and counts its activities, a
        // lookup per route, so it grows with the routes and no faster.
        "map_screen_data_with_route_lines" => 3.0,
        // The wellness correlations read the stored days, which grow with the
        // library in the seed.
        "insights_data" => 1.9,
        "activity_detail_data" | "section_detail_data" | "route_detail_data" => 2.6,
        other => panic!("{other} has no step ceiling"),
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn no_screen_read_takes_more_steps_than_its_ceiling_for_a_larger_library() {
    let mut small = seeded(SMALL);
    let mut large = seeded(LARGE);

    for (name, read) in reads(ids(&mut small), ids(&mut large)) {
        let a = steps_in(&mut small, |e| read(Side::Small, e));
        let b = steps_in(&mut large, |e| read(Side::Large, e));
        let ceiling = step_ceiling(name);
        assert!(
            b as f64 <= a as f64 * ceiling,
            "{name} took {b} steps against {LARGE} activities and {a} against {SMALL}, \
             over its ceiling of {ceiling:.1}x for three times the library. It is scanning \
             rather than looking up, and it blocks the JavaScript thread for every step."
        );
    }
}

/// A library of `members` activities ridden along one line, so they form one
/// route.
fn one_route(members: usize) -> PersistentEngine {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    for i in 0..members {
        let id = format!("a{i}");
        engine
            .add_activity(id.clone(), track(0), "Ride".into())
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
    }
    assert!(
        !engine.get_groups().is_empty(),
        "the seed has no route groups"
    );
    engine.load().expect("load");
    engine
}

/// The route group `activity_id` belongs to.
fn route_holding(engine: &mut PersistentEngine, activity_id: &str) -> (String, usize) {
    let group = engine
        .get_groups()
        .iter()
        .find(|group| group.activity_ids.iter().any(|id| id == activity_id))
        .expect("the activity is on a route")
        .clone();
    (group.group_id, group.activity_ids.len())
}

/// The bytes `value` takes on its way across the FFI.
fn lowered_bytes<T: uniffi::Lower<crate::UniFfiTag>>(value: T) -> usize {
    let mut buf = Vec::new();
    T::write(value, &mut buf);
    buf.len()
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn route_detail_data_issues_no_more_statements_for_a_well_ridden_route() {
    let mut few = one_route(3);
    let mut many = one_route(300);
    let (few_id, few_members) = route_holding(&mut few, "a0");
    let (many_id, many_members) = route_holding(&mut many, "a0");
    assert_eq!((few_members, many_members), (3, 300));

    let a = statements_in(&mut few, |e| consume(e.route_detail_data(&few_id)));
    let b = statements_in(&mut many, |e| consume(e.route_detail_data(&many_id)));
    assert!(
        b <= a,
        "route_detail_data ran {b} statements on a route of 300 and {a} on a route of 3. \
         It reads each attempt on its own, and the screen waits for every one."
    );
}

/// The first section of a library of `library` activities ridden along one
/// line, listing the first `members` of them, and how many activities the
/// read lists for it.
fn well_ridden_section(library: usize, members: usize) -> (PersistentEngine, String, usize) {
    let mut engine = one_route(library);
    engine
        .create_section(CreateSectionParams {
            sport_type: "Ride".into(),
            polyline: track(0),
            distance_meters: 1_100.0,
            name: Some("Ridden line".into()),
            source_activity_id: Some("a0".into()),
            start_index: Some(0),
            end_index: Some(POINTS_PER_TRACK as u32 - 1),
        })
        .expect("create section");
    let section = engine.get_section_summaries()[0].id.clone();
    for i in 0..library {
        engine
            .db
            .execute(
                "INSERT OR REPLACE INTO activity_metrics
                 (activity_id, name, date, distance, moving_time, elapsed_time,
                  elevation_gain, sport_type)
                 VALUES (?1, 'Ride', ?2, 12345.0, 3600, 3600, 0, 'Ride')",
                rusqlite::params![format!("a{i}"), NOW - (i as i64) * DAY],
            )
            .expect("metrics");
    }
    // Creating the section attaches every ride along the line; keep `members`.
    for i in members..library {
        engine
            .db
            .execute(
                "DELETE FROM section_activities WHERE section_id = ?1 AND activity_id = ?2",
                rusqlite::params![section, format!("a{i}")],
            )
            .expect("detach");
    }
    engine.load().expect("load");
    let listed = engine.section_detail_data(&section).activity_rows.len();
    (engine, section, listed)
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn section_detail_data_issues_no_more_statements_for_a_well_ridden_section() {
    let (mut few, few_id, few_listed) = well_ridden_section(300, 3);
    let (mut many, many_id, many_listed) = well_ridden_section(300, 300);
    assert!(
        many_listed > few_listed + 10,
        "the seed lists {few_listed} and {many_listed} activities on its sections"
    );

    let a = statements_in(&mut few, |e| consume(e.section_detail_data(&few_id)));
    let b = statements_in(&mut many, |e| consume(e.section_detail_data(&many_id)));
    assert!(
        b <= a,
        "section_detail_data ran {b} statements on a section of {many_listed} activities \
         and {a} on a section of {few_listed}. It reads each activity's metrics on its own."
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn route_detail_data_carries_the_same_bytes_for_one_route_in_a_larger_library() {
    let mut small = seeded(SMALL);
    let mut large = seeded(LARGE);
    let (small_id, small_members) = route_holding(&mut small, "a0");
    let (large_id, large_members) = route_holding(&mut large, "a0");
    assert_eq!(small_members, ACTIVITIES_PER_SECTION);
    assert_eq!(large_members, ACTIVITIES_PER_SECTION);

    let a = lowered_bytes(small.route_detail_data(&small_id));
    let b = lowered_bytes(large.route_detail_data(&large_id));
    assert_eq!(
        a, b,
        "one route of {ACTIVITIES_PER_SECTION} activities crossed the FFI in {a} bytes \
         among {SMALL} activities and {b} among {LARGE}. The read carries something of \
         every route rather than this one's."
    );
    assert!(b <= 8 * 1024, "one route of four crossed in {b} bytes");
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
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn map_screen_data_carries_the_route_count_and_the_lines_only_when_asked() {
    let mut engine = seeded(LARGE);
    let routes = engine
        .get_groups()
        .iter()
        .filter(|group| group.activity_ids.len() >= 2)
        .count() as u32;
    assert!(routes > 0, "the seed has no route a map would draw");

    let plain = engine.map_screen_data(
        &crate::FfiMapFilter {
            is_metric: true,
            ..crate::FfiMapFilter::window(NOW - 365 * DAY, NOW)
        },
        false,
        false,
    );
    assert_eq!(plain.route_count, routes);
    assert!(plain.route_lines.is_none());

    let with_lines = engine.map_screen_data(
        &crate::FfiMapFilter {
            is_metric: true,
            ..crate::FfiMapFilter::window(NOW - 365 * DAY, NOW)
        },
        true,
        false,
    );
    assert_eq!(with_lines.route_count, routes);
    let layer = with_lines.route_lines.expect("the layer is on");
    // The write connection is not one the read cache vouches for, so nothing
    // read on it can be held and passed back.
    assert!(layer.stamp.is_none());
    let lines = layer.routes.expect("an unstamped read ships the lines");
    assert_eq!(lines.len() as u32, routes);
    assert!(lines.iter().all(|line| !line.polyline.is_empty()));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn map_screen_data_names_each_route_line_and_counts_its_activities() {
    let mut engine = seeded(SMALL);
    let sizes: std::collections::HashMap<String, u32> = engine
        .get_groups()
        .iter()
        .map(|group| (group.group_id.clone(), group.activity_ids.len() as u32))
        .collect();
    let read = |engine: &mut PersistentEngine| {
        engine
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
            .expect("an unstamped read ships the lines")
    };
    let lines = read(&mut engine);
    let typed = lines
        .first()
        .expect("the seed draws a route")
        .route_id
        .clone();
    engine
        .set_route_name(&typed, Some("Harbour loop"))
        .expect("rename");

    let lines = read(&mut engine);
    let shown = engine.get_all_route_names();
    for line in &lines {
        assert_eq!(Some(&line.activity_count), sizes.get(&line.route_id));
        assert_eq!(Some(&line.name), shown.get(&line.route_id));
    }
    let renamed = lines
        .iter()
        .find(|line| line.route_id == typed)
        .expect("still drawn");
    assert_eq!(renamed.name, "Harbour loop");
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

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn test_map_screen_data_section_overlay_gate() {
    let engine = seeded(SMALL);
    let count = engine.get_section_count();
    assert!(count > 0);

    let plain = engine.map_screen_data(
        &crate::FfiMapFilter {
            is_metric: true,
            ..crate::FfiMapFilter::window(NOW - 365 * DAY, NOW)
        },
        false,
        false,
    );
    assert_eq!(plain.section_count, count);
    assert!(plain.sections.is_none());

    let with_sections = engine.map_screen_data(
        &crate::FfiMapFilter {
            is_metric: true,
            ..crate::FfiMapFilter::window(NOW - 365 * DAY, NOW)
        },
        false,
        true,
    );
    assert_eq!(with_sections.section_count, count);
    let overlay = with_sections.sections.expect("sections on");
    assert!(overlay.stamp.is_none());
    assert_eq!(
        overlay
            .sections
            .expect("an unstamped read ships the overlay")
            .len() as u32,
        count
    );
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

    let mut kept = 0;
    let a = statements_in(&mut small, |e| {
        let data = e.insights_data(&params);
        eprintln!(
            "DBG {:?} {} {:?}",
            data.sport_types,
            data.section_count,
            data.ranked_sections.len()
        );
        kept = data.ranked_sections.iter().map(|b| b.sections.len()).sum();
        consume(data);
    });
    assert_eq!(kept, 5, "the cut keeps five sections");
    let b = statements_in(&mut large, |e| consume(e.insights_data(&params)));
    assert!(
        b <= a,
        "insights_data ran {b} statements against 200 sections and {a} against 20: \
         it enriches sections it then drops"
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_changes_naming_an_activity_cost_the_same_in_a_longer_ledger() {
    let names = std::collections::BTreeMap::new();
    let find = |engine: &mut PersistentEngine| {
        steps_in(engine, |e| {
            consume(
                crate::persistence::sections::history::pooled::ledger_changes_naming_activity(
                    &e.db, "target", &names,
                ),
            )
        })
    };
    let (mut short, mut long) = (ledger_of(100), ledger_of(1_000));
    let (a, b) = (find(&mut short), find(&mut long));
    assert!(
        b < a * 2,
        "finding one activity's changes took {b} steps in a ledger of 1000 rows and {a} in one \
         of 100. It reads every row."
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

/// The steps of storing one ride on ground the library already rides and
/// reading the groups that take it in.
fn store_and_regroup_steps(library: usize) -> usize {
    let mut engine = seeded(library);
    steps_in(&mut engine, |e| {
        e.add_activity("new".into(), track(0), "Ride".into())
            .expect("add the activity");
        e.update_activity_metadata(
            "new",
            Some(NOW + DAY),
            Some("ride"),
            Some(12_345.0),
            Some(3_600),
        )
        .expect("metadata");
        assert!(
            e.get_groups()
                .iter()
                .any(|group| group.activity_ids.len() > 1
                    && group.activity_ids.iter().any(|id| id == "new")),
            "the stored ride joined no route"
        );
    })
}

/// Scenario: storing one ride regroups the library, and the regroup read every
/// signature, every match row, every route row and number, and redrew every
/// route's line, so a sync blocked the engine for longer as the library grew.
///
/// Expected behaviour: the store and the regroup take the same steps, within
/// the margin ids growing a digit take, against three times the library.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn storing_one_ride_regroups_in_the_same_steps_against_a_larger_library() {
    let small = store_and_regroup_steps(SMALL);
    let large = store_and_regroup_steps(LARGE);
    assert!(
        large as f64 <= small as f64 * 1.2,
        "storing one ride and regrouping took {large} steps against {LARGE} activities and \
         {small} against {SMALL}. The regroup reads rows of routes the ride does not touch."
    );
}

/// The steps the traced count has taken, kept apart from [`STEPS`] so the two
/// counts never run into one another.
static TRACED_STEPS: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);

/// The statement being charged, and the steps charged to each statement.
type StepTally = (String, Vec<(String, usize)>);

/// The steps each statement took while the tally is held, kept only while
/// `STEP_TRACE` is set in the environment.
static STEP_TALLY: Mutex<Option<StepTally>> = Mutex::new(None);

fn count_traced_step() -> bool {
    TRACED_STEPS.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    if let Ok(mut tally) = STEP_TALLY.try_lock()
        && let Some((current, counts)) = tally.as_mut()
    {
        match counts.iter_mut().find(|(sql, _)| sql == current) {
            Some((_, n)) => *n += 1,
            None => counts.push((current.clone(), 1)),
        }
    }
    false
}

fn charge_steps_to(event: rusqlite::trace::TraceEvent<'_>) {
    if let rusqlite::trace::TraceEvent::Stmt(_, sql) = event
        && let Ok(mut tally) = STEP_TALLY.lock()
        && let Some((current, _)) = tally.as_mut()
        && !sql.starts_with("--")
    {
        *current = sql.chars().take(160).collect();
    }
}

/// The steps `work` takes on `engine`'s connection, printing the statements
/// they are charged to when `STEP_TRACE` is set.
fn traced_steps_in(
    engine: &mut PersistentEngine,
    work: impl FnOnce(&mut PersistentEngine),
) -> usize {
    let traced = std::env::var_os("STEP_TRACE").is_some();
    TRACED_STEPS.store(0, std::sync::atomic::Ordering::SeqCst);
    if traced {
        *STEP_TALLY.lock_recover() = Some((String::new(), Vec::new()));
        engine
            .db
            .trace_v2(
                rusqlite::trace::TraceEventCodes::SQLITE_TRACE_STMT,
                Some(charge_steps_to),
            )
            .expect("install statement trace");
    }
    engine
        .db
        .progress_handler(1, Some(count_traced_step))
        .unwrap();
    work(engine);
    engine.db.progress_handler(1, None::<fn() -> bool>).unwrap();
    if traced {
        engine
            .db
            .trace_v2(
                rusqlite::trace::TraceEventCodes::SQLITE_TRACE_STMT,
                None::<fn(rusqlite::trace::TraceEvent<'_>)>,
            )
            .expect("remove statement trace");
        if let Some((_, mut counts)) = STEP_TALLY.lock_recover().take() {
            counts.sort_by_key(|(_, n)| std::cmp::Reverse(*n));
            for (sql, n) in counts.iter().take(40) {
                println!("{n:>9}  {sql}");
            }
        }
    }
    TRACED_STEPS.load(std::sync::atomic::Ordering::SeqCst)
}

/// Detects sections over `engine`'s pool and stores what the detector found,
/// as the worker does: the save leaves the ranking to a pass off the engine.
fn detect_and_apply(engine: &mut PersistentEngine) {
    let (main, cache_update) = engine.detect_sections_background().recv_with_cache();
    let (sections, processed) = main.unwrap_or_default();
    engine
        .apply_sections_save_with_cache_row_ranked(sections, cache_update, None, false)
        .expect("apply the detection");
    engine.follow_committed_groups();
    engine.apply_sections_finalize();
    engine
        .save_processed_activity_ids(&processed)
        .expect("save processed ids");
}

/// The steps detecting and applying sections takes once one activity is
/// stored on ground a library of `library` activities already holds, after
/// the library's own detection has been applied and the store regrouped.
fn detection_steps_for_one_activity(library: usize) -> usize {
    let mut engine = seeded(library);
    detect_and_apply(&mut engine);
    let id = "new".to_string();
    engine
        .add_activity(id.clone(), track(0), "Ride".into())
        .expect("add the activity");
    engine
        .update_activity_metadata(
            &id,
            Some(NOW + DAY),
            Some("ride"),
            Some(12_345.0),
            Some(3_600),
        )
        .expect("metadata");
    engine.set_time_streams_flat(
        std::slice::from_ref(&id),
        &(0..POINTS_PER_TRACK as u32).collect::<Vec<_>>(),
        &[0],
    );
    assert!(
        !engine.get_groups().is_empty(),
        "no route groups after the store"
    );
    traced_steps_in(&mut engine, detect_and_apply)
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn detecting_and_applying_one_stored_activity_costs_the_same_in_a_larger_library() {
    let _one_at_a_time = COUNTING.lock_recover();
    let a = detection_steps_for_one_activity(SMALL);
    let b = detection_steps_for_one_activity(LARGE);
    println!("detection and apply: {a} steps against {SMALL} activities, {b} against {LARGE}");
    assert!(
        b as f64 <= a as f64 * 1.2,
        "detecting and applying one stored activity took {b} steps against {LARGE} activities \
         and {a} against {SMALL}. It reads a row of every activity, section or pass where it \
         needs only those the new activity touched."
    );
}

/// The corridor of `seed`, ridden a metre or two over each time, long enough
/// for the detector to draw a section along it.
fn ridden_track(seed: usize) -> Vec<GpsPoint> {
    let corridor = seed / ACTIVITIES_PER_SECTION;
    let base_lat = 46.0 + (corridor % 20) as f64 * 0.05;
    let base_lng =
        7.0 + (corridor / 20) as f64 * 0.05 + (seed % ACTIVITIES_PER_SECTION) as f64 * 0.000_02;
    (0..2 * POINTS_PER_TRACK)
        .map(|i| GpsPoint {
            latitude: base_lat + i as f64 * 0.0001,
            longitude: base_lng,
            elevation: Some(500.0 + i as f64 * 0.5),
        })
        .collect()
}

/// When ride `seed` was ridden: the rides of one corridor weeks apart, since
/// rides of one ground a few days apart are one occasion and cut no section.
fn ridden_on(seed: usize) -> i64 {
    let corridor = (seed / ACTIVITIES_PER_SECTION) as i64;
    let visit = (seed % ACTIVITIES_PER_SECTION) as i64;
    NOW - (visit * 100 + corridor) * DAY
}

/// A library of `activities` rides whose sections the detector draws itself,
/// with no section created by hand, its catalogue applied once.
fn seeded_with_a_drawn_catalogue(activities: usize) -> (tempfile::TempDir, PersistentEngine) {
    let dir = tempfile::tempdir().expect("temp dir");
    let path = dir.path().join("drawn.db");
    let mut engine = PersistentEngine::new(path.to_str().expect("path")).expect("engine");
    for i in 0..activities {
        let id = format!("a{i}");
        engine
            .add_activity(id.clone(), ridden_track(i), "Ride".into())
            .expect("add activity");
        engine
            .update_activity_metadata(
                &id,
                Some(ridden_on(i)),
                Some("ride"),
                Some(12_345.0),
                Some(3_600),
            )
            .expect("metadata");
        engine.set_time_streams_flat(std::slice::from_ref(&id), &ridden_times(i), &[0]);
    }
    crate::persistence::ride_sources::hold_stored_rides(&engine.db);
    assert!(
        !engine.get_groups().is_empty(),
        "the seed has no route groups"
    );
    detect_and_apply(&mut engine);
    // The ranking marks the apply left are drained and the badges they owe
    // written, as the library settles between two syncs.
    engine.refresh_section_rank_inputs();
    engine
        .recompute_owed_indicators()
        .expect("write the owed badges");
    let count = |sql: &str| -> i64 {
        engine
            .db
            .query_row(sql, [], |row| row.get(0))
            .expect("count rows")
    };
    assert!(
        count("SELECT COUNT(*) FROM sections WHERE section_type = 'auto'") > 0,
        "the detector drew no section over the seed"
    );
    assert!(
        count("SELECT COUNT(*) FROM activity_indicators") > 0,
        "the seed earned no badge"
    );
    (dir, engine)
}

/// The time stream of ride `seed`, each ride of a corridor at its own pace so
/// a corridor holds a record and a trend.
fn ridden_times(seed: usize) -> Vec<u32> {
    let pace = 2 + (seed % ACTIVITIES_PER_SECTION) as u32;
    (0..2 * POINTS_PER_TRACK as u32).map(|i| i * pace).collect()
}

/// The steps and the rows written detecting and applying sections take once
/// one ride is stored on ground the library's drawn catalogue already holds.
fn drawn_catalogue_cost_of_one_activity(library: usize) -> (usize, u64) {
    let (_dir, mut engine) = seeded_with_a_drawn_catalogue(library);
    let id = "new".to_string();
    engine
        .add_activity(id.clone(), ridden_track(1), "Ride".into())
        .expect("add the activity");
    engine
        .update_activity_metadata(
            &id,
            Some(NOW + DAY),
            Some("ride"),
            Some(12_345.0),
            Some(3_600),
        )
        .expect("metadata");
    engine.set_time_streams_flat(
        std::slice::from_ref(&id),
        &(0..2 * POINTS_PER_TRACK as u32).collect::<Vec<_>>(),
        &[0],
    );
    assert!(
        !engine.get_groups().is_empty(),
        "no route groups after the store"
    );
    let written_before = engine.db.total_changes();
    let steps = traced_steps_in(&mut engine, detect_and_apply);
    (steps, engine.db.total_changes() - written_before)
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn detecting_and_applying_one_stored_activity_costs_the_same_over_a_drawn_catalogue() {
    let _one_at_a_time = COUNTING.lock_recover();
    let (small_steps, small_rows) = drawn_catalogue_cost_of_one_activity(SMALL);
    let (large_steps, large_rows) = drawn_catalogue_cost_of_one_activity(LARGE);
    println!(
        "detection and apply over a drawn catalogue: {small_steps} steps and {small_rows} rows \
         against {SMALL} activities, {large_steps} steps and {large_rows} rows against {LARGE}"
    );
    assert!(
        large_rows as f64 <= small_rows as f64 * 1.2,
        "applying one stored activity's detection wrote {large_rows} rows against {LARGE} \
         activities and {small_rows} against {SMALL}. It rewrites sections the new activity \
         did not change."
    );
    assert!(
        large_steps as f64 <= small_steps as f64 * 1.2,
        "detecting and applying one stored activity took {large_steps} steps against {LARGE} \
         activities and {small_steps} against {SMALL} over a drawn catalogue. It reads a row of \
         every section, pass or badge where it needs only those the new activity touched."
    );
}
