use super::*;
use crate::test_globals::{init_global_engine, serial_global_state};

const DAY: f64 = 86_400.0;
/// A fixed "now", so the library's shape does not move with the clock.
const NOW: f64 = 1_900_000_000.0;

fn library_body(id: &str, name: &str, sport: &str) -> String {
    format!(r#"{{"id":"{id}","name":"{name}","type":"{sport}"}}"#)
}

/// A recent month of runs, then two years of nothing the feed would page in
/// before its window cap, then the old activities the search has to reach.
fn seed_library() {
    let mut rows: Vec<crate::FfiActivityBody> = (0..30)
        .map(|day| crate::FfiActivityBody {
            activity_id: format!("run{day}"),
            date: NOW - day as f64 * DAY,
            raw: library_body(&format!("run{day}"), "Harbour loop", "Run"),
        })
        .collect();
    for (id, days_ago, name, sport) in [
        ("old-ride", 800.0, "Lantern Valley Classic", "Ride"),
        ("old-swim", 700.0, "Reservoir crossing", "OpenWaterSwim"),
        ("old-walk", 650.0, "Église stroll", "Walk"),
        ("club-a", 400.0, "Tuesday club spin", "VirtualRide"),
        ("club-b", 500.0, "Tuesday club spin", "GravelRide"),
        ("club-c", 600.0, "Tuesday club spin", "Ride"),
    ] {
        rows.push(crate::FfiActivityBody {
            activity_id: id.into(),
            date: NOW - days_ago * DAY,
            raw: library_body(id, name, sport),
        });
    }
    ActivityManager::new().upsert_activity_bodies(rows).unwrap();
}

fn search(
    needle: &str,
    family: Option<crate::FfiSportFamily>,
    offset: u32,
    limit: u32,
) -> crate::FfiFeedCardsPage {
    ActivityManager::new()
        .get_feed_cards(crate::FfiActivityBodiesQuery {
            filters: Default::default(),
            oldest_ts: None,
            newest_ts: None,
            needle: needle.into(),
            sport_families: family.into_iter().collect(),
            offset,
            limit: Some(limit),
            min_distance: None,
            max_distance: None,
            min_moving_time: None,
            max_moving_time: None,
            sort: None,
        })
        .unwrap()
}

fn named_sort(descending: bool, offset: u32, limit: u32) -> crate::FfiFeedCardsPage {
    ActivityManager::new()
        .get_feed_cards(crate::FfiActivityBodiesQuery {
            filters: Default::default(),
            oldest_ts: None,
            newest_ts: None,
            needle: String::new(),
            sport_families: vec![],
            offset,
            limit: Some(limit),
            min_distance: None,
            max_distance: None,
            min_moving_time: None,
            max_moving_time: None,
            sort: Some(crate::FfiFeedSort {
                key: crate::FfiFeedSortKey::Name,
                descending,
            }),
        })
        .unwrap()
}

fn ids(page: &crate::FfiFeedCardsPage) -> Vec<String> {
    page.cards.iter().map(|card| card.id.clone()).collect()
}

/// Scenario: the feed reads thirty-day windows and holds ten of them at most,
/// so an activity two years back is in no page it has loaded.
/// Expected behaviour: the search and the sport chips answer over the whole
/// stored library, newest first, and count what they matched there.
#[test]
fn test_feed_search_reaches_activities_past_the_loaded_windows() {
    let _serial = serial_global_state();
    let _dir = init_global_engine("feed_search_whole_library.db");
    seed_library();

    let by_name = search("  lantern VALLEY ", None, 0, 30);
    assert_eq!(ids(&by_name), vec!["old-ride"]);
    assert_eq!(by_name.matched_count, 1);
    assert!(!by_name.has_more);

    let by_accent = search("ÉGLISE", None, 0, 30);
    assert_eq!(ids(&by_accent), vec!["old-walk"]);

    let by_type = search("openwater", None, 0, 30);
    assert_eq!(ids(&by_type), vec!["old-swim"]);

    let swims = search("", Some(crate::FfiSportFamily::Water), 0, 30);
    assert_eq!(ids(&swims), vec!["old-swim"]);

    let cycling = search("", Some(crate::FfiSportFamily::Ride), 0, 30);
    assert_eq!(
        ids(&cycling),
        vec!["club-a", "club-b", "club-c", "old-ride"]
    );

    let foot = search("", Some(crate::FfiSportFamily::Foot), 0, 30);
    assert_eq!(ids(&foot), vec!["old-walk"]);

    let other = search("", Some(crate::FfiSportFamily::Other), 0, 30);
    assert!(other.cards.is_empty());

    let cycling_and_foot = ActivityManager::new()
        .get_feed_cards(crate::FfiActivityBodiesQuery {
            filters: Default::default(),
            oldest_ts: None,
            newest_ts: None,
            needle: String::new(),
            sport_families: vec![crate::FfiSportFamily::Ride, crate::FfiSportFamily::Foot],
            offset: 0,
            limit: Some(30),
            min_distance: None,
            max_distance: None,
            min_moving_time: None,
            max_moving_time: None,
            sort: None,
        })
        .unwrap();
    assert_eq!(
        ids(&cycling_and_foot),
        vec!["club-a", "club-b", "club-c", "old-walk", "old-ride"]
    );
    assert_eq!(cycling_and_foot.matched_count, 5);

    let runs = search("", Some(crate::FfiSportFamily::Run), 0, 30);
    assert_eq!(runs.matched_count, 30);
    assert_eq!(ids(&runs)[0], "run0");

    let both = search("lantern", Some(crate::FfiSportFamily::Run), 0, 30);
    assert!(both.cards.is_empty());
    assert_eq!(both.matched_count, 0);
    assert!(!both.has_more);

    let nothing = search("no such activity", None, 0, 30);
    assert!(nothing.cards.is_empty());
    assert_eq!(nothing.matched_count, 0);
}

/// Scenario: a search with more matches than a page.
/// Expected behaviour: each page continues where the last stopped, the count
/// is the whole match, and the last page says there is no more.
#[test]
fn test_feed_search_pages_newest_first_and_counts_the_whole_match() {
    let _serial = serial_global_state();
    let _dir = init_global_engine("feed_search_paging.db");
    seed_library();

    let first = search("club", None, 0, 2);
    assert_eq!(ids(&first), vec!["club-a", "club-b"]);
    assert_eq!(first.matched_count, 3);
    assert!(first.has_more);

    let second = search("club", None, 2, 2);
    assert_eq!(ids(&second), vec!["club-c"]);
    assert_eq!(second.matched_count, 3);
    assert!(!second.has_more);

    let past_the_end = search("club", None, 9, 2);
    assert!(past_the_end.cards.is_empty());
    assert!(!past_the_end.has_more);

    let unpaged = search("club", None, 0, 0);
    assert!(unpaged.cards.is_empty());
    assert_eq!(unpaged.matched_count, 3);
    assert!(unpaged.has_more);
}

/// Scenario: a body that has no metrics row, which the repair sweep has not
/// reached yet, and a body that will not parse.
/// Expected behaviour: the first is still found by its stored name and type,
/// and the second is skipped rather than failing the whole search.
#[test]
fn test_feed_search_reads_a_body_with_no_metrics_row_and_skips_a_corrupt_one() {
    let _serial = serial_global_state();
    let _dir = init_global_engine("feed_search_unmetered.db");
    seed_library();
    crate::with_persistent_engine(|engine| {
        engine
            .db
            .execute_batch(&format!(
                "INSERT INTO activity_bodies (activity_id, date, raw) VALUES
                     ('bare', {date}, '{raw}'),
                     ('broken', {date}, '{{not json');",
                date = (NOW - 900.0 * DAY) as i64,
                raw = library_body("bare", "Quarry hill repeats", "Swim"),
            ))
            .unwrap();
    })
    .unwrap();

    assert_eq!(ids(&search("quarry", None, 0, 30)), vec!["bare"]);
    assert_eq!(
        ids(&search("", Some(crate::FfiSportFamily::Water), 0, 30)),
        vec!["old-swim", "bare"]
    );
}

#[test]
fn a_route_chip_names_the_route_and_marks_a_record() {
    assert_eq!(crate::route_chip_label("Lake loop", true), "Lake loop PR");
    assert_eq!(crate::route_chip_label("Lake loop", false), "Lake loop");
}

#[test]
fn an_indicator_chip_marks_a_section_record_or_the_trend_and_never_shows_the_kind() {
    assert_eq!(
        crate::indicator_chip_label("section_pr", "Hill", 0),
        "Hill PR"
    );
    assert_eq!(
        crate::indicator_chip_label("section_pr", "Hill", -1),
        "Hill PR"
    );
    assert_eq!(
        crate::indicator_chip_label("section_trend", "Hill", 1),
        "Hill ↑"
    );
    assert_eq!(
        crate::indicator_chip_label("route_trend", "Loop", -1),
        "Loop ↓"
    );
    assert_eq!(
        crate::indicator_chip_label("section_trend", "Hill", 0),
        "Hill"
    );
}

/// Scenario: names that differ by accent and case.
/// Expected behaviour: a plain-letter search finds the accented name, and the
/// Name order places each accented name among its base letter, ascending and
/// descending, with paging taken after the order.
#[test]
fn test_feed_name_search_and_order_fold_accents() {
    let _serial = serial_global_state();
    let _dir = init_global_engine("feed_name_fold.db");
    let rows = [
        ("zurich", "Zurich loop"),
        ("soseaua", "Șoseaua ride"),
        ("alpine", "alpine climb"),
        ("epalinges", "Épalinges drag"),
        ("ostersund", "Östersund tempo"),
    ]
    .iter()
    .enumerate()
    .map(|(day, (id, name))| crate::FfiActivityBody {
        activity_id: (*id).into(),
        date: NOW - day as f64 * DAY,
        raw: library_body(id, name, "Ride"),
    })
    .collect();
    ActivityManager::new().upsert_activity_bodies(rows).unwrap();

    assert_eq!(ids(&search("epalinges", None, 0, 30)), vec!["epalinges"]);
    assert_eq!(ids(&search("OSTERSUND", None, 0, 30)), vec!["ostersund"]);

    assert_eq!(
        ids(&named_sort(false, 0, 30)),
        vec!["alpine", "epalinges", "ostersund", "soseaua", "zurich"]
    );
    assert_eq!(
        ids(&named_sort(true, 0, 30)),
        vec!["zurich", "soseaua", "ostersund", "epalinges", "alpine"]
    );
    let page = named_sort(false, 1, 2);
    assert_eq!(ids(&page), vec!["epalinges", "ostersund"]);
    assert_eq!(page.matched_count, 5);
    assert!(page.has_more);
}
