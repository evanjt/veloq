//! Scenario: the routes screen asks for a page of groups and a page of sections
//! in an order a stored column answers, and the engine reads that page through
//! the order's index and the stored counts rather than walking the catalogue.
//!
//! Expected behaviour: for every such order, filter set, minimum and offset, the
//! page, the totals, `has_more` and the counters equal what walking the whole
//! catalogue gives, ties and removed rows included. A list that searches,
//! filters by sport, or orders by name, by the representative's distance or by
//! nearness is not paged in SQL and is walked.

use rusqlite::params;

use crate::persistence::PersistentEngine;
use crate::{
    FfiGroupSort, FfiRouteFilters, FfiRoutesScreenQuery, FfiSectionFilters, FfiSectionKind,
    FfiSectionSort, FfiSportFamily,
};

/// Sections of every kind, with ties in each order so the tie rule decides,
/// and ids that do not follow the insert order.
fn seed_sections(engine: &PersistentEngine) {
    for i in 0..15usize {
        let id = format!("s{:02}", (i * 7) % 15);
        let section_type = if i % 4 == 0 { "custom" } else { "auto" };
        let user_defined: Option<i32> = match i % 3 {
            0 => Some(1),
            1 => Some(0),
            _ => None,
        };
        let disabled = i32::from(i % 5 == 0);
        let rank: Option<f64> = (i % 4 != 1).then(|| ((i * 3) % 5) as f64 / 10.0);
        engine
            .db
            .execute(
                "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                                       distance_meters, is_user_defined, disabled,
                                       visit_count, rank_score)
                 VALUES (?1, ?2, ?3, 'Ride', '[]', ?4, ?5, ?6, ?7, ?8)",
                params![
                    id,
                    section_type,
                    format!("Hill {i}"),
                    1_000.0 + (i % 3) as f64 * 100.0,
                    user_defined,
                    disabled,
                    ((i * 7) % 4) as i64,
                    rank,
                ],
            )
            .unwrap();
    }
    engine
        .db
        .execute_batch("UPDATE sections SET superseded_by = 's01' WHERE id IN ('s04', 's09');")
        .unwrap();
}

/// Groups whose counts tie, inserted so the rowid order is not the id order.
fn seed_groups(engine: &PersistentEngine) {
    for (i, count) in [3u32, 1, 4, 3, 2, 4, 1, 3, 5].into_iter().enumerate() {
        let ids: Vec<String> = (0..count).map(|n| format!("a{i}_{n}")).collect();
        engine
            .db
            .execute(
                "INSERT INTO route_groups (id, representative_id, activity_ids, sport_type,
                                           activity_count)
                 VALUES (?1, ?2, ?3, 'Ride', ?4)",
                params![
                    format!("g{}", 8 - i),
                    ids[0],
                    serde_json::to_string(&ids).unwrap(),
                    count
                ],
            )
            .unwrap();
    }
}

fn library() -> PersistentEngine {
    let engine = PersistentEngine::in_memory().expect("engine");
    seed_sections(&engine);
    seed_groups(&engine);
    engine
}

fn base() -> FfiRoutesScreenQuery {
    FfiRoutesScreenQuery {
        user_lat: f64::NAN,
        user_lng: f64::NAN,
        ..Default::default()
    }
}

fn all_filters() -> Vec<FfiSectionFilters> {
    (0..16u8)
        .map(|bits| FfiSectionFilters {
            hide_custom: bits & 1 != 0,
            hide_auto: bits & 2 != 0,
            hide_disabled: bits & 4 != 0,
            hide_unaccepted: bits & 8 != 0,
            only_unaccepted: false,
            recent_record_days: 0,
            recent_record_min_outings: 0,
            only_wellness_links: false,
            mark_wellness_links: false,
            ..Default::default()
        })
        .collect()
}

type SectionView = (Vec<String>, u32, u32, bool, [u32; 4]);

fn section_view(page: &super::PooledSectionPage) -> SectionView {
    (
        page.sections.iter().map(|s| s.id.clone()).collect(),
        page.total_count,
        page.filtered_count,
        page.has_more,
        [
            page.unaccepted_auto_count,
            page.accepted_auto_count,
            page.custom_count,
            page.removed_count,
        ],
    )
}

type GroupView = (Vec<String>, u32, u32, bool);

fn group_view(page: &super::PooledGroupPage) -> GroupView {
    (
        page.groups.iter().map(|g| g.group_id.clone()).collect(),
        page.total_count,
        page.filtered_count,
        page.has_more,
    )
}

#[test]
fn a_section_page_read_through_its_index_equals_the_walk() {
    let engine = library();
    let mut compared = 0;
    for section_sort in [
        FfiSectionSort::Visits,
        FfiSectionSort::Distance,
        FfiSectionSort::Signature,
        FfiSectionSort::Nearby,
    ] {
        for section_filters in all_filters() {
            for (section_offset, section_limit) in [(0, 4), (3, 4), (0, 50), (13, 4), (20, 4)] {
                let query = FfiRoutesScreenQuery {
                    section_sort,
                    section_filters: section_filters.clone(),
                    section_offset,
                    section_limit,
                    ..base()
                };
                let paged = super::paged_section_page(&engine.db, &query)
                    .unwrap_or_else(|| panic!("{section_sort:?} was not paged in SQL"));
                let walked = super::walked_section_page(
                    &engine.db,
                    &query,
                    crate::persistence::sections::ranking::wall_now(),
                );
                assert_eq!(
                    section_view(&paged),
                    section_view(&walked),
                    "{section_sort:?} {section_filters:?} at {section_offset}+{section_limit}"
                );
                compared += usize::from(!walked.sections.is_empty());
            }
        }
    }
    assert!(compared > 100, "only {compared} comparisons had rows");
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_group_page_read_through_its_index_equals_the_walk() {
    let engine = library();
    for group_sort in [FfiGroupSort::Activities, FfiGroupSort::Nearby] {
        for min_group_activity_count in [0, 2, 3, 6] {
            for (group_offset, group_limit) in [(0, 3), (2, 3), (0, 50), (8, 3), (20, 3)] {
                let query = FfiRoutesScreenQuery {
                    group_sort,
                    min_group_activity_count,
                    group_offset,
                    group_limit,
                    ..base()
                };
                let paged = super::paged_group_page(&engine.db, &query)
                    .unwrap_or_else(|| panic!("{group_sort:?} was not paged in SQL"));
                let walked = super::walked_group_page(&engine.db, &query);
                assert_eq!(
                    group_view(&paged),
                    group_view(&walked),
                    "{group_sort:?} min {min_group_activity_count} at {group_offset}+{group_limit}"
                );
            }
        }
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_list_no_stored_column_orders_is_walked() {
    let engine = library();
    let located = FfiRoutesScreenQuery {
        user_lat: 46.0,
        user_lng: 7.0,
        ..base()
    };
    let walked_sections = [
        FfiRoutesScreenQuery {
            section_search: "hill".into(),
            ..base()
        },
        FfiRoutesScreenQuery {
            section_sort: FfiSectionSort::Name,
            ..base()
        },
        FfiRoutesScreenQuery {
            section_sport_type: Some("Ride".into()),
            ..base()
        },
        FfiRoutesScreenQuery {
            section_sort: FfiSectionSort::Nearby,
            ..located.clone()
        },
    ];
    for query in &walked_sections {
        assert!(super::paged_section_page(&engine.db, query).is_none());
    }
    let walked_groups = [
        FfiRoutesScreenQuery {
            group_search: "loop".into(),
            ..base()
        },
        FfiRoutesScreenQuery {
            group_sort: FfiGroupSort::Name,
            ..base()
        },
        FfiRoutesScreenQuery {
            group_sort: FfiGroupSort::Distance,
            ..base()
        },
        FfiRoutesScreenQuery {
            group_sport_type: Some("Ride".into()),
            ..base()
        },
        FfiRoutesScreenQuery {
            group_sort: FfiGroupSort::Nearby,
            ..located
        },
    ];
    for query in &walked_groups {
        assert!(super::paged_group_page(&engine.db, query).is_none());
    }
}

/// A group written before the count was stored has none, so the count index
/// cannot place it. The list walks rather than leave it out or misplace it.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_group_with_no_stored_count_sends_the_list_to_the_walk() {
    let engine = library();
    engine
        .db
        .execute(
            "INSERT INTO route_groups (id, representative_id, activity_ids, sport_type)
             VALUES ('g_old', 'b0', '[\"b0\",\"b1\",\"b2\",\"b3\",\"b4\",\"b5\"]', 'Ride')",
            [],
        )
        .unwrap();
    let query = FfiRoutesScreenQuery {
        min_group_activity_count: 2,
        ..base()
    };

    assert!(super::paged_group_page(&engine.db, &query).is_none());
    let page = super::pooled_route_group_page(&engine.db, &query);
    assert_eq!(page.groups[0].group_id, "g_old");
    assert_eq!(page.total_count, 8);
    assert_eq!(
        group_view(&page),
        group_view(&super::walked_group_page(&engine.db, &query))
    );
}

/// One group with `count` members in `sport`, and the activities behind them
/// so a sport filter can read each member's sport.
fn add_group(engine: &PersistentEngine, id: &str, count: u32, sport: &str) {
    let ids: Vec<String> = (0..count).map(|n| format!("{id}_a{n}")).collect();
    engine
        .db
        .execute(
            "INSERT INTO route_groups (id, representative_id, activity_ids, sport_type,
                                       activity_count)
             VALUES (?1, ?2, ?3, ?4, ?5)",
            params![
                id,
                ids[0],
                serde_json::to_string(&ids).unwrap(),
                sport,
                count
            ],
        )
        .unwrap();
    for activity in &ids {
        engine
            .db
            .execute(
                "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng, start_date)
                 VALUES (?1, ?2, 0, 0, 0, 0, 1740000000)",
                params![activity, sport],
            )
            .unwrap();
    }
}

/// Six routes ridden at least twice, two of them named "loop" by the athlete,
/// and forty groups ridden once.
fn routes_and_one_offs() -> PersistentEngine {
    let engine = PersistentEngine::in_memory().expect("engine");
    for i in 0..6u32 {
        add_group(&engine, &format!("r{i}"), 2 + i, "Ride");
    }
    for i in 0..40u32 {
        add_group(&engine, &format!("one{i}"), 1, "Ride");
    }
    engine
        .db
        .execute_batch(
            "INSERT INTO route_names (route_id, custom_name) VALUES ('r0', 'Harbour loop');
             INSERT INTO route_names (route_id, custom_name) VALUES ('r1', 'Quarry loop');",
        )
        .unwrap();
    engine
}

/// Scenario: the athlete opens the routes list with nothing searched and no sport
/// chosen, in a library of six routes ridden at least twice and forty ridden once.
///
/// Expected behaviour: the list's total is the routes the minimum leaves, so the
/// header reads six and not six of forty-six. A search narrows the shown count
/// against that total, and so does a sport, which is applied after the total.
#[test]
fn the_list_total_is_the_routes_the_minimum_leaves() {
    let engine = routes_and_one_offs();
    let minimum = FfiRoutesScreenQuery {
        min_group_activity_count: 2,
        ..base()
    };

    let paged = super::pooled_route_group_page(&engine.db, &minimum);
    assert_eq!((paged.total_count, paged.filtered_count), (6, 6));
    assert_eq!(paged.groups.len(), 6);

    let walked = super::pooled_route_group_page(
        &engine.db,
        &FfiRoutesScreenQuery {
            group_sort: FfiGroupSort::Distance,
            ..minimum.clone()
        },
    );
    assert_eq!((walked.total_count, walked.filtered_count), (6, 6));

    let searched = super::pooled_route_group_page(
        &engine.db,
        &FfiRoutesScreenQuery {
            group_search: "loop".into(),
            ..minimum.clone()
        },
    );
    assert_eq!((searched.total_count, searched.filtered_count), (6, 2));

    add_group(&engine, "run", 2, "Run");
    let ride = super::pooled_route_group_page(
        &engine.db,
        &FfiRoutesScreenQuery {
            group_sport_type: Some("Ride".into()),
            ..minimum.clone()
        },
    );
    assert_eq!((ride.total_count, ride.filtered_count), (7, 6));
    let run = super::pooled_route_group_page(
        &engine.db,
        &FfiRoutesScreenQuery {
            group_sport_type: Some("Run".into()),
            ..minimum
        },
    );
    assert_eq!((run.total_count, run.filtered_count), (7, 1));
}

/// Scenario: the athlete switches the Removed filter on in a catalogue of ten
/// visible and five removed sections.
///
/// Expected behaviour: the total is the scope the list draws from, so it moves
/// with the filter and the shown count never exceeds it, on the paged read and
/// on the walked one, searched or not.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_sections_total_includes_removed_sections_when_the_filter_shows_them() {
    let engine = library();
    let filters = |hide_disabled| FfiSectionFilters {
        hide_custom: false,
        hide_auto: false,
        hide_disabled,
        hide_unaccepted: false,
        only_unaccepted: false,
        recent_record_days: 0,
        recent_record_min_outings: 0,
        only_wellness_links: false,
        mark_wellness_links: false,
        ..Default::default()
    };
    for sort in [FfiSectionSort::Visits, FfiSectionSort::Name] {
        let shown = super::pooled_route_section_page(
            &engine.db,
            &FfiRoutesScreenQuery {
                section_sort: sort,
                section_filters: filters(false),
                section_limit: 50,
                ..base()
            },
            crate::persistence::sections::ranking::wall_now(),
        );
        assert_eq!(
            (shown.total_count, shown.filtered_count),
            (15, 15),
            "{sort:?}"
        );

        let hidden = super::pooled_route_section_page(
            &engine.db,
            &FfiRoutesScreenQuery {
                section_sort: sort,
                section_filters: filters(true),
                section_limit: 50,
                ..base()
            },
            crate::persistence::sections::ranking::wall_now(),
        );
        assert_eq!(
            (hidden.total_count, hidden.filtered_count),
            (10, 10),
            "{sort:?}"
        );
    }

    let searched = super::pooled_route_section_page(
        &engine.db,
        &FfiRoutesScreenQuery {
            section_search: "hill 1".into(),
            section_filters: filters(false),
            section_limit: 50,
            ..base()
        },
        crate::persistence::sections::ranking::wall_now(),
    );
    assert_eq!(searched.total_count, 15);
    assert!(searched.filtered_count < 15 && searched.filtered_count > 0);
}

/// Every section id the list answers, page after page, in the order asked.
fn section_ids_by_page(engine: &PersistentEngine, query: &FfiRoutesScreenQuery) -> Vec<String> {
    let mut ids = Vec::new();
    for at in 0.. {
        let page = super::pooled_route_section_page(
            &engine.db,
            &FfiRoutesScreenQuery {
                section_offset: at * 4,
                section_limit: 4,
                ..query.clone()
            },
            crate::persistence::sections::ranking::wall_now(),
        );
        ids.extend(page.sections.iter().map(|s| s.id.clone()));
        if !page.has_more {
            break;
        }
    }
    ids
}

fn group_ids_by_page(engine: &PersistentEngine, query: &FfiRoutesScreenQuery) -> Vec<String> {
    let mut ids = Vec::new();
    for at in 0.. {
        let page = super::pooled_route_group_page(
            &engine.db,
            &FfiRoutesScreenQuery {
                group_offset: at * 3,
                group_limit: 3,
                ..query.clone()
            },
        );
        ids.extend(page.groups.iter().map(|g| g.group_id.clone()));
        if !page.has_more {
            break;
        }
    }
    ids
}

/// Scenario: a header is clicked a second time, so the same sort key is asked
/// for in the other direction.
///
/// Expected behaviour: across every page the list is the other direction's
/// list reversed, a removed section still follows every shown one, and a
/// section the engine has not ranked stays last in either direction.
#[test]
fn a_section_list_in_the_other_direction_is_the_reverse_across_pages() {
    let engine = library();
    let removed: std::collections::HashSet<String> = super::pooled_route_section_page(
        &engine.db,
        &FfiRoutesScreenQuery {
            section_limit: 50,
            ..base()
        },
        crate::persistence::sections::ranking::wall_now(),
    )
    .sections
    .iter()
    .filter(|s| s.disabled || s.superseded_by.is_some())
    .map(|s| s.id.clone())
    .collect();
    let unranked: std::collections::HashSet<String> = super::pooled_route_section_page(
        &engine.db,
        &FfiRoutesScreenQuery {
            section_limit: 50,
            ..base()
        },
        crate::persistence::sections::ranking::wall_now(),
    )
    .sections
    .iter()
    .filter(|s| s.rank_score.is_none())
    .map(|s| s.id.clone())
    .collect();
    assert!(!removed.is_empty() && !unranked.is_empty());

    for (section_sort, natural_descending) in [
        (FfiSectionSort::Visits, true),
        (FfiSectionSort::Signature, true),
        (FfiSectionSort::Distance, true),
        (FfiSectionSort::Name, false),
    ] {
        let ask = |descending: Option<bool>| FfiRoutesScreenQuery {
            section_sort,
            section_descending: descending,
            section_filters: FfiSectionFilters {
                hide_disabled: false,
                ..FfiSectionFilters::default()
            },
            ..base()
        };
        let natural = section_ids_by_page(&engine, &ask(None));
        assert_eq!(natural.len(), 15, "{section_sort:?}");
        assert_eq!(
            natural,
            section_ids_by_page(&engine, &ask(Some(natural_descending))),
            "{section_sort:?} named in its own direction"
        );

        let flipped = section_ids_by_page(&engine, &ask(Some(!natural_descending)));
        let split = |ids: &[String], tail: &std::collections::HashSet<String>| {
            let mut shown: Vec<String> = ids
                .iter()
                .filter(|id| !tail.contains(*id))
                .cloned()
                .collect();
            let mut last: Vec<String> = ids
                .iter()
                .filter(|id| tail.contains(*id))
                .cloned()
                .collect();
            shown.reverse();
            last.reverse();
            (shown, last)
        };
        let (shown_reversed, removed_reversed) = split(&natural, &removed);
        let expected: Vec<String> = if section_sort == FfiSectionSort::Signature {
            // The ranked ones reverse; the unranked tail keeps its place.
            let ranked: Vec<String> = natural
                .iter()
                .filter(|id| !removed.contains(*id) && !unranked.contains(*id))
                .rev()
                .cloned()
                .collect();
            let unranked_shown: Vec<String> = natural
                .iter()
                .filter(|id| !removed.contains(*id) && unranked.contains(*id))
                .cloned()
                .collect();
            let ranked_removed: Vec<String> = natural
                .iter()
                .filter(|id| removed.contains(*id) && !unranked.contains(*id))
                .rev()
                .cloned()
                .collect();
            let unranked_removed: Vec<String> = natural
                .iter()
                .filter(|id| removed.contains(*id) && unranked.contains(*id))
                .cloned()
                .collect();
            [ranked, unranked_shown, ranked_removed, unranked_removed].concat()
        } else {
            [shown_reversed, removed_reversed].concat()
        };
        assert_eq!(flipped, expected, "{section_sort:?} reversed");
    }
}

#[test]
fn a_group_list_in_the_other_direction_is_the_reverse_across_pages() {
    let engine = library();
    for (group_sort, natural_descending) in [
        (FfiGroupSort::Activities, true),
        (FfiGroupSort::Distance, true),
        (FfiGroupSort::Name, false),
    ] {
        let ask = |descending: Option<bool>| FfiRoutesScreenQuery {
            group_sort,
            group_descending: descending,
            ..base()
        };
        let natural = group_ids_by_page(&engine, &ask(None));
        assert_eq!(natural.len(), 9, "{group_sort:?}");
        assert_eq!(
            natural,
            group_ids_by_page(&engine, &ask(Some(natural_descending))),
            "{group_sort:?} named in its own direction"
        );
        let mut reversed = natural.clone();
        reversed.reverse();
        assert_eq!(
            group_ids_by_page(&engine, &ask(Some(!natural_descending))),
            reversed,
            "{group_sort:?} reversed"
        );
    }
}

#[test]
fn a_list_in_the_other_direction_is_walked_not_read_through_the_index() {
    let engine = library();
    let flipped_sections = FfiRoutesScreenQuery {
        section_sort: FfiSectionSort::Visits,
        section_descending: Some(false),
        ..base()
    };
    assert!(super::paged_section_page(&engine.db, &flipped_sections).is_none());
    let flipped_groups = FfiRoutesScreenQuery {
        group_descending: Some(false),
        ..base()
    };
    assert!(super::paged_group_page(&engine.db, &flipped_groups).is_none());
    assert!(super::paged_group_page(&engine.db, &base()).is_some());
}

/// Scenario: the device sits ten hours east of UTC, so the wall clock activity
/// dates are kept in runs ten hours ahead of the true instant. A section's
/// record was set an hour more than the window before the wall-clock now.
///
/// Expected behaviour: the recent-record filter measures its window from the
/// wall-clock now it is given, so it drops that section, as the insights read
/// does.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_recent_record_filter_measures_its_window_from_the_wall_clock_now() {
    let engine = PersistentEngine::in_memory().expect("engine");
    let now_wall = chrono::Utc::now().timestamp() + 10 * 3_600;
    engine
        .db
        .execute(
            "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                                   distance_meters, disabled, version, source_activity_id)
             VALUES ('birch_loop', 'auto', 'Birch Loop', 'Ride', '[]', 800.0, 0, 1, NULL)",
            [],
        )
        .unwrap();
    let record_age = 7 * 86_400 + 3_600;
    for (n, lap, age) in [
        (0, 240.0, record_age),
        (1, 250.0, 3 * 86_400),
        (2, 260.0, 86_400),
    ] {
        let id = format!("birch_{n}");
        let date = now_wall - age;
        engine
            .db
            .execute(
                "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng,
                                         start_date, name, distance_meters, duration_secs)
                 VALUES (?1, 'Ride', 46.0, 46.1, 7.0, 7.1, ?2, ?1, 1000.0, 300)",
                params![id, date],
            )
            .unwrap();
        engine
            .db
            .execute(
                "INSERT INTO activity_metrics (activity_id, name, date, distance, moving_time,
                                               elapsed_time, elevation_gain, sport_type)
                 VALUES (?1, ?1, ?2, 1000.0, 300, 300, 0.0, 'Ride')",
                params![id, date],
            )
            .unwrap();
        engine
            .db
            .execute(
                "INSERT INTO section_activities (section_id, activity_id, direction, start_index,
                                                 end_index, distance_meters, lap_time, lap_pace,
                                                 excluded)
                 VALUES ('birch_loop', ?1, 'same', 0, 40, 800.0, ?2, ?3, 0)",
                params![id, lap, 800.0 / lap],
            )
            .unwrap();
    }
    let query = |recent_record_days| FfiRoutesScreenQuery {
        section_filters: FfiSectionFilters {
            recent_record_days,
            recent_record_min_outings: 3,
            ..Default::default()
        },
        ..base()
    };
    let listed = |days, now| {
        super::walked_section_page(&engine.db, &query(days), now)
            .sections
            .len()
    };
    assert_eq!(listed(0, now_wall), 1, "no window narrows nothing");
    assert_eq!(listed(8, now_wall), 1, "a record inside the window stays");
    assert_eq!(listed(7, now_wall), 0, "a record past the window goes");
}

/// Scenario: a section ridden three times this week and run three times a month
/// ago, so its only recent record is a ride record.
///
/// Expected behaviour: the recent-record filter judges the record in the sport
/// family the list is narrowed to, so the section is listed under Ride and not
/// under Run, and the Run list is not widened by the ride record.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_recent_record_filter_judges_records_in_the_chosen_sport() {
    let engine = PersistentEngine::in_memory().expect("engine");
    let now_wall = chrono::Utc::now().timestamp();
    engine
        .db
        .execute(
            "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                                   distance_meters, disabled, version, source_activity_id)
             VALUES ('birch_loop', 'auto', 'Birch Loop', 'Ride', '[]', 800.0, 0, 1, NULL)",
            [],
        )
        .unwrap();
    for (sport, ages) in [
        ("Ride", [3 * 86_400, 2 * 86_400, 86_400]),
        ("Run", [30 * 86_400, 29 * 86_400, 28 * 86_400]),
    ] {
        for (n, age) in ages.into_iter().enumerate() {
            let id = format!("birch_{sport}_{n}");
            let date = now_wall - age;
            let lap = 240.0 + 10.0 * n as f64;
            engine
                .db
                .execute(
                    "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng,
                                             start_date, name, distance_meters, duration_secs)
                     VALUES (?1, ?3, 46.0, 46.1, 7.0, 7.1, ?2, ?1, 1000.0, 300)",
                    params![id, date, sport],
                )
                .unwrap();
            engine
                .db
                .execute(
                    "INSERT INTO activity_metrics (activity_id, name, date, distance, moving_time,
                                                   elapsed_time, elevation_gain, sport_type)
                     VALUES (?1, ?1, ?2, 1000.0, 300, 300, 0.0, ?3)",
                    params![id, date, sport],
                )
                .unwrap();
            engine
                .db
                .execute(
                    "INSERT INTO section_activities (section_id, activity_id, direction,
                                                     start_index, end_index, distance_meters,
                                                     lap_time, lap_pace, excluded)
                     VALUES ('birch_loop', ?1, 'same', 0, 40, 800.0, ?2, ?3, 0)",
                    params![id, lap, 800.0 / lap],
                )
                .unwrap();
        }
    }
    let listed = |sport: Option<&str>, days| {
        let query = FfiRoutesScreenQuery {
            section_sport_type: sport.map(str::to_string),
            section_filters: FfiSectionFilters {
                recent_record_days: days,
                recent_record_min_outings: 3,
                ..Default::default()
            },
            ..base()
        };
        super::walked_section_page(&engine.db, &query, now_wall)
            .sections
            .len()
    };
    assert_eq!(listed(Some("Ride"), 14), 1, "the ride record is recent");
    assert_eq!(listed(Some("Run"), 14), 0, "the run record is a month old");
    assert_eq!(
        listed(Some("Run"), 0),
        1,
        "with no filter the run list keeps it"
    );
    assert_eq!(listed(None, 14), 1, "with no sport any record counts");
}

fn nearby_query() -> FfiRoutesScreenQuery {
    FfiRoutesScreenQuery {
        user_lat: 46.0,
        user_lng: 7.0,
        group_sort: FfiGroupSort::Nearby,
        section_sort: FfiSectionSort::Nearby,
        ..Default::default()
    }
}

/// A route whose box spans `half_span` degrees about `(centre_lat, 7.0)` and
/// whose representative starts at `(start_lat, 7.0)`.
fn add_located_route(
    engine: &PersistentEngine,
    id: &str,
    centre_lat: f64,
    half_span: f64,
    start_lat: f64,
) {
    add_group(engine, id, 2, "Ride");
    engine
        .db
        .execute(
            "UPDATE route_groups SET bounds_min_lat = ?2, bounds_max_lat = ?3,
                    bounds_min_lng = 6.9, bounds_max_lng = 7.1 WHERE id = ?1",
            params![id, centre_lat - half_span, centre_lat + half_span],
        )
        .unwrap();
    engine
        .db
        .execute(
            "INSERT INTO signatures (activity_id, points, start_point_lat, start_point_lng,
                                     end_point_lat, end_point_lng, total_distance, point_count)
             VALUES (?1, x'ff', ?2, 7.0, ?2, 7.0, 0, 2)",
            params![format!("{id}_a0"), start_lat],
        )
        .unwrap();
}

fn add_located_section(
    engine: &PersistentEngine,
    id: &str,
    centre_lat: f64,
    half_span: f64,
    start_lat: f64,
) {
    let line = serde_json::to_string(&[
        crate::GpsPoint {
            latitude: start_lat,
            longitude: 7.0,
            elevation: None,
        },
        crate::GpsPoint {
            latitude: start_lat + 2.0 * half_span,
            longitude: 7.0,
            elevation: None,
        },
    ])
    .unwrap();
    engine
        .db
        .execute(
            "INSERT INTO sections (id, section_type, name, sport_type, polyline_json, distance_meters,
                                   visit_count, bounds_min_lat, bounds_max_lat, bounds_min_lng,
                                   bounds_max_lng)
             VALUES (?1, 'auto', ?1, 'Ride', ?2, 10000, 3, ?3, ?4, 6.9, 7.1)",
            params![id, line, centre_lat - half_span, centre_lat + half_span],
        )
        .unwrap();
}

/// Scenario: a 40 km loop starts at the athlete's door, so its box centre is
/// 20 km north; a short route starts 5 km away.
///
/// Expected behaviour: the long route ranks first and reads 0 km, because
/// nearness is the distance to the start.
#[test]
fn a_long_route_starting_at_the_door_ranks_by_its_start() {
    let engine = PersistentEngine::in_memory().expect("engine");
    add_located_route(&engine, "short", 46.045, 0.0005, 46.045);
    add_located_route(&engine, "long", 46.18, 0.18, 46.0);
    let page = super::pooled_route_group_page(&engine.db, &nearby_query());
    let order: Vec<&str> = page.groups.iter().map(|g| g.group_id.as_str()).collect();
    assert_eq!(order, ["long", "short"]);
    assert!(page.groups[0].nearby_distance_meters.unwrap() < 1.0);
}

/// Expected behaviour: the same for a 10 km section.
#[test]
fn a_long_section_starting_at_the_door_ranks_by_its_start() {
    let engine = PersistentEngine::in_memory().expect("engine");
    add_located_section(&engine, "aaa_short", 46.045, 0.0005, 46.045);
    add_located_section(&engine, "long", 46.045, 0.045, 46.0);
    let page = super::pooled_route_section_page(&engine.db, &nearby_query(), 0);
    let order: Vec<&str> = page.sections.iter().map(|s| s.id.as_str()).collect();
    assert_eq!(order, ["long", "aaa_short"]);
    assert!(page.sections[0].nearby_distance_meters.unwrap() < 1.0);
}

/// The Nearby sections, with their distances, and the section lines the read
/// resolved.
fn nearby_ids_and_lines(
    engine: &PersistentEngine,
    query: &FfiRoutesScreenQuery,
) -> (Vec<(String, Option<f64>)>, usize) {
    use crate::persistence::sections::geometry::lines_resolved;
    let before = lines_resolved();
    let page = super::pooled_route_section_page(&engine.db, query, 0);
    let listed = page
        .sections
        .iter()
        .map(|s| (s.id.clone(), s.nearby_distance_meters))
        .collect();
    (listed, lines_resolved() - before)
}

/// The lines the same page resolves in name order with no filter, which are
/// only the lines it draws.
fn lines_a_name_page_draws(engine: &PersistentEngine, query: &FfiRoutesScreenQuery) -> usize {
    let query = FfiRoutesScreenQuery {
        section_sort: FfiSectionSort::Name,
        section_filters: FfiSectionFilters::default(),
        ..query.clone()
    };
    nearby_ids_and_lines(engine, &query).1
}

/// A file at `path` holding `count` sections north of the athlete, written
/// with no start of their own, as a library from before starts were stored
/// holds them. Each box centre lies away from its start, and the ids do not
/// follow the distance.
fn spread_library(path: &str, count: usize) -> PersistentEngine {
    let engine = PersistentEngine::new(path).expect("engine");
    for i in 0..count {
        let start_lat = 46.0 + ((i * 37) % count) as f64 * 0.0005;
        let half_span = 0.001 + (i % 7) as f64 * 0.01;
        add_located_section(
            &engine,
            &format!("n{i:03}"),
            start_lat + half_span,
            half_span,
            start_lat,
        );
    }
    engine
}

/// Scenario: the sections list opens on Nearby with a distance filter, a page
/// of ten over 200 sections.
///
/// Expected behaviour: the order and the filter read each section's stored
/// start, so the read resolves no more lines than a name-ordered page of ten
/// draws, and the page and its distances equal those read from each line's
/// first point before the starts were stored.
#[test]
fn a_nearby_page_reads_stored_starts_rather_than_every_line() {
    let dir = tempfile::tempdir().expect("tempdir");
    let path = dir.path().join("routes.db");
    let path = path.to_str().expect("path");
    let query = FfiRoutesScreenQuery {
        section_limit: 10,
        section_filters: FfiSectionFilters {
            max_away_m: Some(8_000.0),
            ..Default::default()
        },
        ..nearby_query()
    };
    let from_lines = nearby_ids_and_lines(&spread_library(path, 200), &query).0;

    let reopened = PersistentEngine::new(path).expect("reopen");
    let (listed, resolved) = nearby_ids_and_lines(&reopened, &query);

    assert_eq!(listed.len(), 10);
    assert_eq!(listed, from_lines);
    assert_eq!(resolved, lines_a_name_page_draws(&reopened, &query));
}

/// A section whose line runs south from 46.010 to the athlete's latitude in
/// eleven points.
fn add_southbound_section(engine: &PersistentEngine, id: &str) {
    let line: Vec<crate::GpsPoint> = (0..=10)
        .map(|i| crate::GpsPoint {
            latitude: 46.010 - f64::from(i) * 0.001,
            longitude: 7.0,
            elevation: None,
        })
        .collect();
    engine
        .db
        .execute(
            "INSERT INTO sections (id, section_type, name, sport_type, polyline_blob,
                                   distance_meters, visit_count, bounds_min_lat, bounds_max_lat,
                                   bounds_min_lng, bounds_max_lng)
             VALUES (?1, 'auto', ?1, 'Ride', ?2, 1100, 3, 46.0, 46.010, 7.0, 7.0)",
            params![id, crate::persistence::codec::serialize_track_points(&line)],
        )
        .unwrap();
}

fn nearby_order(engine: &PersistentEngine) -> Vec<String> {
    let page = super::pooled_route_section_page(&engine.db, &nearby_query(), 0);
    page.sections.into_iter().map(|s| s.id).collect()
}

/// Scenario: a section starting 1.1 km north is trimmed to its last stretch,
/// which starts 445 m north, nearer than a section starting 556 m north.
///
/// Expected behaviour: Nearby orders it by its new start, read from the row
/// without resolving its line.
#[test]
fn a_trimmed_section_is_ordered_by_its_new_start() {
    let dir = tempfile::tempdir().expect("tempdir");
    let path = dir.path().join("routes.db");
    let path = path.to_str().expect("path");
    {
        let engine = PersistentEngine::new(path).expect("engine");
        add_southbound_section(&engine, "southbound");
        add_located_section(&engine, "middle", 46.0055, 0.0005, 46.005);
    }
    let mut engine = PersistentEngine::new(path).expect("reopen");
    assert_eq!(nearby_order(&engine), ["middle", "southbound"]);

    engine.trim_section("southbound", 6, 10).expect("trim");

    let (listed, resolved) = nearby_ids_and_lines(&engine, &nearby_query());
    let ids: Vec<&str> = listed.iter().map(|(id, _)| id.as_str()).collect();
    assert_eq!(ids, ["southbound", "middle"]);
    let away = listed[0].1.expect("a distance");
    assert!((away - 444.8).abs() < 1.0, "{away}");
    assert_eq!(resolved, lines_a_name_page_draws(&engine, &nearby_query()));
}

/// Scenario: a writer that stores no start replaces a section's line with one
/// that starts nearer than another section.
///
/// Expected behaviour: the start stored for the old line is not used, and the
/// section is measured by its new line.
#[test]
fn a_line_rewritten_without_its_start_is_measured_by_the_new_line() {
    let dir = tempfile::tempdir().expect("tempdir");
    let path = dir.path().join("routes.db");
    let path = path.to_str().expect("path");
    {
        let engine = PersistentEngine::new(path).expect("engine");
        add_located_section(&engine, "moved", 46.0105, 0.0005, 46.010);
        add_located_section(&engine, "fixed", 46.0055, 0.0005, 46.005);
    }
    let engine = PersistentEngine::new(path).expect("reopen");
    assert_eq!(nearby_order(&engine), ["fixed", "moved"]);

    let line = [
        crate::GpsPoint {
            latitude: 46.001,
            longitude: 7.0,
            elevation: None,
        },
        crate::GpsPoint {
            latitude: 46.002,
            longitude: 7.0,
            elevation: None,
        },
    ];
    engine
        .db
        .execute(
            "UPDATE sections SET polyline_blob = ?1, polyline_json = NULL WHERE id = 'moved'",
            params![crate::persistence::codec::serialize_track_points(&line)],
        )
        .unwrap();

    assert_eq!(nearby_order(&engine), ["moved", "fixed"]);
}

/// A located section of `length` metres starting at `start_lat`, with a stored
/// `trend` in `sport` and one outing `days_ago` days before `now_wall`.
fn add_ranked_section(
    engine: &PersistentEngine,
    id: &str,
    start_lat: f64,
    length: f64,
    (sport, trend, days_ago): (&str, i8, i64),
    now_wall: i64,
) {
    add_located_section(engine, id, start_lat + 0.01, 0.01, start_lat);
    let date = now_wall - days_ago * 86_400;
    engine
        .db
        .execute(
            "UPDATE sections SET distance_meters = ?2 WHERE id = ?1",
            params![id, length],
        )
        .unwrap();
    engine
        .db
        .execute(
            "INSERT INTO section_rank_inputs (section_id, sport_type, traversal_count, last_date,
                    improvement_score, anomaly_score, best_time_secs, median_recent_secs, trend)
             VALUES (?1, ?2, 9, ?3, 0, 0, 100, 100, ?4)",
            params![id, sport, date, trend],
        )
        .unwrap();
    let activity = format!("{id}_a");
    engine
        .db
        .execute(
            "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng, start_date)
             VALUES (?1, ?2, 0, 0, 0, 0, ?3)",
            params![activity, sport, date],
        )
        .unwrap();
    engine
        .db
        .execute(
            "INSERT INTO section_activities (section_id, activity_id, direction, start_index,
                                             end_index, distance_meters, lap_time, lap_pace,
                                             excluded)
             VALUES (?1, ?2, 'same', 0, 40, ?3, 100.0, 8.0, 0)",
            params![id, activity, length],
        )
        .unwrap();
    // The stored inputs are the ones this section's page reads, so no
    // traversal is left marked for a rescore.
    engine
        .db
        .execute_batch("DELETE FROM section_rank_dirty; DELETE FROM section_rank_dirty_activity;")
        .unwrap();
}

/// Scenario: Nearby with a page of one, over a library whose nearest section
/// is slower and whose second nearest is faster.
///
/// Expected behaviour: each narrowing is applied to the whole library before
/// the page is cut, so the page holds the nearest match and the count covers
/// every match. A position-less list filters nothing by distance. Last done
/// follows the chosen sport.
#[test]
fn section_filters_narrow_the_library_before_the_page_is_cut() {
    let engine = PersistentEngine::in_memory().expect("engine");
    let now = crate::persistence::sections::ranking::wall_now();
    // Metres from the athlete at latitude 46.0: about 111 per 0.001 degrees.
    add_ranked_section(
        &engine,
        "near_slower",
        46.002,
        3_000.0,
        ("Ride", -1, 2),
        now,
    );
    add_ranked_section(&engine, "mid_faster", 46.010, 8_000.0, ("Ride", 1, 20), now);
    add_ranked_section(
        &engine,
        "far_faster",
        46.050,
        12_000.0,
        ("Ride", 1, 25),
        now,
    );
    add_ranked_section(&engine, "run_only", 46.020, 5_000.0, ("Run", 1, 1), now);
    let page = |sport: Option<&str>, filters: FfiSectionFilters| {
        let query = FfiRoutesScreenQuery {
            section_limit: 1,
            section_sport_type: sport.map(String::from),
            section_filters: filters,
            ..nearby_query()
        };
        let page = super::pooled_route_section_page(&engine.db, &query, now);
        (
            page.sections.first().map(|s| s.id.clone()),
            page.filtered_count,
        )
    };

    assert_eq!(
        page(None, FfiSectionFilters::default()),
        (Some("near_slower".into()), 4)
    );
    let faster = FfiSectionFilters {
        trend_filter: 1,
        ..Default::default()
    };
    assert_eq!(
        page(Some("Ride"), faster.clone()),
        (Some("mid_faster".into()), 2)
    );
    let slower = FfiSectionFilters {
        trend_filter: -1,
        ..Default::default()
    };
    assert_eq!(page(Some("Ride"), slower), (Some("near_slower".into()), 1));

    let away = FfiSectionFilters {
        min_away_m: Some(500.0),
        max_away_m: Some(2_300.0),
        ..faster.clone()
    };
    assert_eq!(page(Some("Ride"), away), (Some("mid_faster".into()), 1));
    let inclusive = FfiSectionFilters {
        min_length_m: Some(8_000.0),
        max_length_m: Some(12_000.0),
        ..Default::default()
    };
    assert_eq!(
        page(Some("Ride"), inclusive),
        (Some("mid_faster".into()), 2)
    );

    let recent = FfiSectionFilters {
        max_days_since_last: Some(21),
        ..Default::default()
    };
    assert_eq!(
        page(Some("Ride"), recent.clone()),
        (Some("near_slower".into()), 2)
    );
    assert_eq!(page(Some("Run"), recent), (Some("run_only".into()), 1));

    let unlocated = FfiRoutesScreenQuery {
        section_limit: 10,
        section_filters: FfiSectionFilters {
            min_away_m: Some(1.0),
            max_away_m: Some(2.0),
            ..Default::default()
        },
        ..FfiRoutesScreenQuery {
            user_lat: f64::NAN,
            user_lng: f64::NAN,
            ..nearby_query()
        }
    };
    assert_eq!(
        super::pooled_route_section_page(&engine.db, &unlocated, now).filtered_count,
        4
    );
}

/// Expected behaviour: a list with any of the new narrowings is never read
/// through the stored-order shortcut, which does not apply them.
#[test]
fn a_list_with_a_range_or_trend_filter_is_walked() {
    let engine = library();
    for filters in [
        FfiSectionFilters {
            trend_filter: 1,
            ..Default::default()
        },
        FfiSectionFilters {
            min_away_m: Some(1.0),
            ..Default::default()
        },
        FfiSectionFilters {
            max_away_m: Some(1.0),
            ..Default::default()
        },
        FfiSectionFilters {
            min_length_m: Some(1.0),
            ..Default::default()
        },
        FfiSectionFilters {
            max_length_m: Some(1.0),
            ..Default::default()
        },
        FfiSectionFilters {
            max_days_since_last: Some(1),
            ..Default::default()
        },
    ] {
        let query = FfiRoutesScreenQuery {
            section_filters: filters.clone(),
            ..base()
        };
        assert!(
            super::paged_section_page(&engine.db, &query).is_none(),
            "{filters:?}"
        );
    }
}

/// Local wall-clock seconds of a calendar day, the way the attempt's date is
/// stored.
fn day(year: i32, month: u32, date: u32) -> i64 {
    chrono::NaiveDate::from_ymd_opt(year, month, date)
        .unwrap()
        .and_hms_opt(8, 0, 0)
        .unwrap()
        .and_utc()
        .timestamp()
}

/// One attempt of a route: its sport, local date and moving time, with
/// `excluded` taking it out of the route.
fn set_attempt(
    engine: &PersistentEngine,
    group: &str,
    n: u32,
    (sport, date, moving_time): (&str, i64, i64),
    excluded: bool,
) {
    let activity = format!("{group}_a{n}");
    engine
        .db
        .execute(
            "INSERT OR REPLACE INTO activity_metrics (activity_id, name, date, distance,
                                                      moving_time, elapsed_time, elevation_gain,
                                                      sport_type)
             VALUES (?1, ?1, ?2, ?3, ?4, ?4, 0, ?5)",
            params![
                activity,
                date,
                1_000.0 * f64::from(n + 1),
                moving_time,
                sport
            ],
        )
        .unwrap();
    if excluded {
        engine
            .db
            .execute(
                "INSERT INTO activity_matches (route_id, activity_id, match_percentage,
                                               direction, excluded)
                 VALUES (?1, ?2, 100, 'same', 1)",
                params![group, activity],
            )
            .unwrap();
    }
}

/// Five routes whose attempts differ in sport, month, year, time and whether
/// they count.
fn timed_library() -> PersistentEngine {
    let engine = PersistentEngine::in_memory().expect("engine");
    for (id, count) in [("mixed", 2), ("winter", 2), ("jan_run", 2), ("kept_out", 2)] {
        add_group(&engine, id, count, "Ride");
    }
    add_group(&engine, "zeroes", 3, "Ride");
    // A January ride and a July run.
    set_attempt(&engine, "mixed", 0, ("Ride", day(2025, 1, 10), 600), false);
    set_attempt(&engine, "mixed", 1, ("Run", day(2025, 7, 10), 1_200), false);
    // December of one year and February of the next.
    set_attempt(&engine, "winter", 0, ("Run", day(2024, 12, 20), 900), false);
    set_attempt(&engine, "winter", 1, ("Run", day(2025, 2, 3), 1_100), false);
    set_attempt(&engine, "jan_run", 0, ("Run", day(2025, 1, 5), 800), false);
    set_attempt(&engine, "jan_run", 1, ("Ride", day(2025, 2, 1), 700), false);
    // The January run is the athlete's, taken out of the route.
    set_attempt(
        &engine,
        "kept_out",
        0,
        ("Ride", day(2025, 6, 1), 500),
        false,
    );
    set_attempt(
        &engine,
        "kept_out",
        1,
        ("Run", day(2025, 1, 9), 2_000),
        true,
    );
    // A zero time does not count towards the usual time.
    set_attempt(&engine, "zeroes", 0, ("Ride", day(2025, 4, 1), 0), false);
    set_attempt(&engine, "zeroes", 1, ("Ride", day(2025, 4, 2), 400), false);
    set_attempt(&engine, "zeroes", 2, ("Ride", day(2025, 4, 3), 440), false);
    engine
}

fn routes_where(engine: &PersistentEngine, filters: FfiRouteFilters) -> Vec<String> {
    let mut ids = group_ids_by_page(
        engine,
        &FfiRoutesScreenQuery {
            route_filters: filters,
            ..base()
        },
    );
    ids.sort();
    ids
}

/// Scenario: the athlete asks for Run in January, then for December to
/// February, in a library where one route has a January ride and a July run.
///
/// Expected behaviour: sport and month are judged on the same attempt, so the
/// mixed route does not match Run with January, an attempt taken out of its
/// route does not count, and December to February matches across years.
#[test]
fn a_sport_and_a_month_match_on_the_same_attempt() {
    let engine = timed_library();
    let run_in_january = FfiRouteFilters {
        sport_families: vec![FfiSportFamily::Run],
        months: vec![1],
        ..Default::default()
    };
    assert_eq!(routes_where(&engine, run_in_january), ["jan_run"]);

    let winter = FfiRouteFilters {
        months: vec![12, 1, 2],
        ..Default::default()
    };
    assert_eq!(
        routes_where(&engine, winter),
        ["jan_run", "mixed", "winter"]
    );

    let runs = FfiRouteFilters {
        sport_families: vec![FfiSportFamily::Run],
        ..Default::default()
    };
    assert_eq!(routes_where(&engine, runs), ["jan_run", "mixed", "winter"]);
    let rides_and_runs = FfiRouteFilters {
        sport_families: vec![FfiSportFamily::Ride, FfiSportFamily::Run],
        months: vec![7],
        ..Default::default()
    };
    assert_eq!(routes_where(&engine, rides_and_runs), ["mixed"]);
}

/// Expected behaviour: the usual time is the median moving time of the counted
/// attempts in the chosen sports, both ends of the range are kept, a zero time
/// and an excluded attempt are not counted, and a route with no usual time is
/// dropped by a time range.
#[test]
fn the_usual_time_is_the_median_of_counted_attempts_in_the_chosen_sports() {
    let engine = timed_library();
    let usual = |filters: FfiRouteFilters| -> Vec<(String, Option<f64>)> {
        let page = super::pooled_route_group_page(
            &engine.db,
            &FfiRoutesScreenQuery {
                route_filters: filters,
                ..base()
            },
        );
        let mut rows: Vec<_> = page
            .groups
            .iter()
            .map(|g| (g.group_id.clone(), g.usual_time_s))
            .collect();
        rows.sort_by(|a, b| a.0.cmp(&b.0));
        rows
    };
    assert_eq!(
        usual(FfiRouteFilters::default()),
        [
            ("jan_run".to_string(), Some(750.0)),
            ("kept_out".to_string(), Some(500.0)),
            ("mixed".to_string(), Some(900.0)),
            ("winter".to_string(), Some(1_000.0)),
            ("zeroes".to_string(), Some(420.0)),
        ]
    );
    let runs = usual(FfiRouteFilters {
        sport_families: vec![FfiSportFamily::Run],
        ..Default::default()
    });
    assert_eq!(
        runs,
        [
            ("jan_run".to_string(), Some(800.0)),
            ("mixed".to_string(), Some(1_200.0)),
            ("winter".to_string(), Some(1_000.0)),
        ]
    );

    let between = FfiRouteFilters {
        min_usual_time_s: Some(750.0),
        max_usual_time_s: Some(1_000.0),
        ..Default::default()
    };
    assert_eq!(
        routes_where(&engine, between),
        ["jan_run", "mixed", "winter"]
    );
    // The only run on this route was taken out of it, so it has no usual time
    // in runs and no range reaches it.
    let any_time_in_runs = FfiRouteFilters {
        sport_families: vec![FfiSportFamily::Run],
        max_usual_time_s: Some(10_000.0),
        ..Default::default()
    };
    assert_eq!(
        routes_where(&engine, any_time_in_runs),
        ["jan_run", "mixed", "winter"]
    );
}

/// Expected behaviour: the length range keeps both ends over the
/// representative's distance, a distance range with no position filters
/// nothing, and a located one reads the start's distance.
#[test]
fn length_and_distance_away_narrow_routes_and_a_missing_position_narrows_nothing() {
    let engine = timed_library();
    for (id, metres) in [
        ("mixed", 5_000.0),
        ("winter", 8_000.0),
        ("jan_run", 12_000.0),
    ] {
        engine
            .db
            .execute(
                "UPDATE activity_metrics SET distance = ?2 WHERE activity_id = ?1",
                params![format!("{id}_a0"), metres],
            )
            .unwrap();
    }
    let lengths = FfiRouteFilters {
        min_length_m: Some(5_000.0),
        max_length_m: Some(8_000.0),
        ..Default::default()
    };
    assert_eq!(routes_where(&engine, lengths), ["mixed", "winter"]);

    let unlocated = FfiRouteFilters {
        min_away_m: Some(1.0),
        max_away_m: Some(2.0),
        ..Default::default()
    };
    assert_eq!(routes_where(&engine, unlocated).len(), 5);

    for (id, start_lat) in [("mixed", 46.002), ("winter", 46.010), ("jan_run", 46.050)] {
        engine
            .db
            .execute(
                "INSERT INTO signatures (activity_id, points, start_point_lat, start_point_lng,
                                         end_point_lat, end_point_lng, total_distance, point_count)
                 VALUES (?1, x'ff', ?2, 7.0, ?2, 7.0, 0, 2)",
                params![format!("{id}_a0"), start_lat],
            )
            .unwrap();
    }
    let located = FfiRoutesScreenQuery {
        route_filters: FfiRouteFilters {
            min_away_m: Some(500.0),
            max_away_m: Some(2_300.0),
            ..Default::default()
        },
        ..nearby_query()
    };
    assert_eq!(group_ids_by_page(&engine, &located), ["winter"]);
}

/// Expected behaviour: page two of a filtered list continues the filtered
/// list, its count is the filtered one, and a filtered list is walked rather
/// than read through the count index.
#[test]
fn a_filtered_route_list_pages_over_its_matches() {
    let engine = timed_library();
    let query = FfiRoutesScreenQuery {
        route_filters: FfiRouteFilters {
            months: vec![12, 1, 2],
            ..Default::default()
        },
        group_limit: 2,
        ..base()
    };
    assert!(super::paged_group_page(&engine.db, &query).is_none());
    let first = super::pooled_route_group_page(&engine.db, &query);
    let second = super::pooled_route_group_page(
        &engine.db,
        &FfiRoutesScreenQuery {
            group_offset: 2,
            ..query.clone()
        },
    );
    assert_eq!(first.filtered_count, 3);
    assert!(first.has_more);
    assert_eq!(second.groups.len(), 1);
    assert!(!second.has_more);
    let mut seen: Vec<_> = first
        .groups
        .iter()
        .chain(&second.groups)
        .map(|g| g.group_id.as_str())
        .collect();
    seen.sort();
    assert_eq!(seen, ["jan_run", "mixed", "winter"]);
}

/// Expected behaviour: the read reports the families that have routes and the
/// length and usual-time bounds over the whole list, whatever is filtered.
#[test]
fn the_read_reports_the_families_and_the_bounds_the_filters_are_drawn_over() {
    let engine = timed_library();
    let data = super::routes_screen_data(
        &engine.db,
        FfiRoutesScreenQuery {
            route_filters: FfiRouteFilters {
                months: vec![7],
                ..Default::default()
            },
            ..base()
        },
        false,
    );
    assert_eq!(
        data.route_sport_families,
        [FfiSportFamily::Ride, FfiSportFamily::Run]
    );
    assert_eq!(data.route_usual_time_min_s, Some(420.0));
    assert_eq!(data.route_usual_time_max_s, Some(1_000.0));
    assert_eq!(data.route_length_min_m, Some(1_000.0));
    assert_eq!(data.route_length_max_m, Some(1_000.0));
}

/// Sections with a known climb, descent, rolling stretch, flat stretch and a
/// section nothing is known about, so a bound on elevation has every case.
fn elevation_library() -> PersistentEngine {
    let engine = PersistentEngine::in_memory().expect("engine");
    for (id, length, gain, loss, grade, klass) in [
        (
            "up",
            3_000.0,
            Some(120.0),
            Some(5.0),
            Some(5.5),
            Some("climb"),
        ),
        (
            "down",
            2_000.0,
            Some(3.0),
            Some(90.0),
            Some(-6.0),
            Some("descent"),
        ),
        (
            "rolling",
            4_000.0,
            Some(40.0),
            Some(20.0),
            Some(2.0),
            Some("rolling"),
        ),
        (
            "flat",
            5_000.0,
            Some(4.0),
            Some(3.0),
            Some(0.1),
            Some("flat"),
        ),
        ("unknown", 6_000.0, None, None, None, None),
    ] {
        engine
            .db
            .execute(
                "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                                       distance_meters, is_user_defined, visit_count,
                                       elevation_gain_m, elevation_loss_m,
                                       avg_grade_percent, klass)
                 VALUES (?1, 'auto', ?1, 'Ride', '[]', ?2, 1, 1, ?3, ?4, ?5, ?6)",
                params![id, length, gain, loss, grade, klass],
            )
            .unwrap();
    }
    engine
}

fn sections_where(engine: &PersistentEngine, filters: FfiSectionFilters) -> (Vec<String>, u32) {
    let query = FfiRoutesScreenQuery {
        section_limit: 1,
        section_filters: filters,
        section_sort: FfiSectionSort::Distance,
        section_descending: Some(false),
        ..base()
    };
    let page = super::pooled_route_section_page(&engine.db, &query, 0);
    (
        page.sections.iter().map(|s| s.id.clone()).collect(),
        page.filtered_count,
    )
}

/// Scenario: the athlete bounds sections by average grade, signed as the
/// section's page states it, with a page of one.
///
/// Expected behaviour: the count is every match, a descent is below 0 and
/// fails a climb's bound, and a section with no elevation fails any bound.
#[test]
fn an_average_grade_bound_counts_every_match_and_keeps_its_sign() {
    let engine = elevation_library();
    let at_least_five = FfiSectionFilters {
        min_grade_percent: Some(5.0),
        ..Default::default()
    };
    assert_eq!(
        sections_where(&engine, at_least_five),
        (vec!["up".to_string()], 1)
    );
    let descents = FfiSectionFilters {
        min_grade_percent: Some(-10.0),
        max_grade_percent: Some(-5.0),
        ..Default::default()
    };
    assert_eq!(
        sections_where(&engine, descents),
        (vec!["down".to_string()], 1)
    );
    let up_to_three = FfiSectionFilters {
        max_grade_percent: Some(3.0),
        ..Default::default()
    };
    assert_eq!(sections_where(&engine, up_to_three).1, 3);
    let with_length = FfiSectionFilters {
        min_grade_percent: Some(0.0),
        min_length_m: Some(3_500.0),
        ..Default::default()
    };
    assert_eq!(sections_where(&engine, with_length).1, 2);
}

/// Scenario: the athlete bounds sections by climb, the figure the row prints.
///
/// Expected behaviour: a descent counts by its loss, a stretch under 10 m has
/// no figure and fails, and the row carries the figure the bound read.
#[test]
fn a_climb_bound_reads_the_figure_the_row_prints() {
    let engine = elevation_library();
    let at_least_fifty = FfiSectionFilters {
        min_climb_m: Some(50.0),
        ..Default::default()
    };
    assert_eq!(sections_where(&engine, at_least_fifty).1, 2);
    let up_to_hundred = FfiSectionFilters {
        max_climb_m: Some(100.0),
        ..Default::default()
    };
    let (_, count) = sections_where(&engine, up_to_hundred);
    assert_eq!(count, 2);
    let query = FfiRoutesScreenQuery {
        section_limit: 10,
        ..base()
    };
    let page = super::pooled_route_section_page(&engine.db, &query, 0);
    let shown = |id: &str| {
        page.sections
            .iter()
            .find(|s| s.id == id)
            .map(|s| (s.elevation_m, s.elevation_is_loss))
    };
    assert_eq!(shown("up"), Some((Some(120.0), false)));
    assert_eq!(shown("down"), Some((Some(90.0), true)));
    assert_eq!(shown("flat"), Some((None, false)));
    assert_eq!(shown("unknown"), Some((None, false)));
}

/// Expected behaviour: a list with a climb or grade bound is walked, never
/// read through the stored-order shortcut.
#[test]
fn a_list_with_a_climb_or_grade_bound_is_walked() {
    let engine = library();
    for filters in [
        FfiSectionFilters {
            min_climb_m: Some(1.0),
            ..Default::default()
        },
        FfiSectionFilters {
            max_climb_m: Some(1.0),
            ..Default::default()
        },
        FfiSectionFilters {
            min_grade_percent: Some(1.0),
            ..Default::default()
        },
        FfiSectionFilters {
            max_grade_percent: Some(1.0),
            ..Default::default()
        },
    ] {
        let query = FfiRoutesScreenQuery {
            section_filters: filters.clone(),
            ..base()
        };
        assert!(
            super::paged_section_page(&engine.db, &query).is_none(),
            "{filters:?}"
        );
    }
}

/// Scenario: routes whose representative climbed a lot over a long way, a
/// little over a short way, nothing with an altitude stream, and nothing with
/// none.
///
/// Expected behaviour: the bounds read the feed's climb rule, so a zero with
/// no altitude is no climb and fails; a representative under 1 km has no
/// climb per km.
#[test]
fn route_climb_and_climb_per_km_use_the_feed_climb_rule() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    let mut rows = Vec::new();
    for (id, distance, climb, altitude) in [
        ("big", 20_000.0, 1_000.0, true),
        ("steep", 2_000.0, 300.0, true),
        ("flat_altitude", 10_000.0, 0.0, true),
        ("no_altitude", 10_000.0, 0.0, false),
        ("short", 500.0, 50.0, true),
    ] {
        add_group(&engine, id, 2, "Ride");
        let streams = if altitude {
            r#"["altitude"]"#
        } else {
            r#"["time"]"#
        };
        rows.push((
            format!("{id}_a0"),
            1_740_000_000_i64,
            format!(
                r#"{{"id":"{id}_a0","type":"Ride","distance":{distance},
                    "total_elevation_gain":{climb},"stream_types":{streams}}}"#
            ),
        ));
    }
    engine.upsert_activity_bodies_with_metrics(&rows).unwrap();

    let up_to_hundred = FfiRouteFilters {
        max_climb_m: Some(100.0),
        ..Default::default()
    };
    assert_eq!(
        routes_where(&engine, up_to_hundred),
        ["flat_altitude", "short"]
    );
    let steep = FfiRouteFilters {
        min_climb_per_km: Some(100.0),
        ..Default::default()
    };
    assert_eq!(routes_where(&engine, steep), ["steep"]);
    let gentle = FfiRouteFilters {
        min_climb_per_km: Some(0.0),
        max_climb_per_km: Some(60.0),
        ..Default::default()
    };
    assert_eq!(routes_where(&engine, gentle), ["big", "flat_altitude"]);
    let query = FfiRoutesScreenQuery {
        route_filters: FfiRouteFilters {
            min_climb_m: Some(1.0),
            ..Default::default()
        },
        ..base()
    };
    assert!(super::paged_group_page(&engine.db, &query).is_none());
}

/// Scenario: two climbs of 120 m and 300 m gain, a descent, and two flat
/// stretches, asked for by kind and ordered by gain or by grade with a page of
/// one.
///
/// Expected behaviour: the kind keeps only that kind before the page, the gain
/// order reads the figure the row prints, the grade order is signed, and the
/// default direction is high to low.
#[test]
fn the_kind_and_the_gain_and_grade_orders_apply_before_the_page() {
    let engine = PersistentEngine::in_memory().expect("engine");
    for (id, gain, loss, grade, klass) in [
        ("climb_small", Some(120.0), Some(4.0), Some(4.0), "climb"),
        ("climb_big", Some(300.0), Some(10.0), Some(8.0), "climb"),
        ("drop", Some(5.0), Some(200.0), Some(-9.0), "descent"),
        ("flat_a", Some(3.0), Some(3.0), Some(0.2), "flat"),
        ("flat_b", None, None, None, "flat"),
    ] {
        engine
            .db
            .execute(
                "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                                       distance_meters, is_user_defined, visit_count,
                                       elevation_gain_m, elevation_loss_m,
                                       avg_grade_percent, klass)
                 VALUES (?1, 'auto', ?1, 'Ride', '[]', 1000, 1, 1, ?2, ?3, ?4, ?5)",
                params![id, gain, loss, grade, klass],
            )
            .unwrap();
    }
    let read = |kind: Option<FfiSectionKind>,
                sort: FfiSectionSort,
                descending: Option<bool>,
                limit: u32| {
        let query = FfiRoutesScreenQuery {
            section_limit: limit,
            section_filters: FfiSectionFilters {
                kind,
                ..Default::default()
            },
            section_sort: sort,
            section_descending: descending,
            ..base()
        };
        let page = super::pooled_route_section_page(&engine.db, &query, 0);
        (
            page.sections
                .iter()
                .map(|s| s.id.clone())
                .collect::<Vec<_>>(),
            page.filtered_count,
        )
    };
    let climbs = Some(FfiSectionKind::Climb);
    assert_eq!(
        read(climbs, FfiSectionSort::Gain, None, 10),
        (vec!["climb_big".to_string(), "climb_small".to_string()], 2)
    );
    assert_eq!(
        read(climbs, FfiSectionSort::Gain, None, 1),
        (vec!["climb_big".to_string()], 2)
    );
    assert_eq!(
        read(climbs, FfiSectionSort::Gain, Some(false), 1).0,
        vec!["climb_small".to_string()]
    );
    let descents = Some(FfiSectionKind::Descent);
    assert_eq!(
        read(descents, FfiSectionSort::Gain, None, 10),
        (vec!["drop".to_string()], 1)
    );
    // The figure the row prints is the loss for a descent, so it leads here.
    assert_eq!(
        read(None, FfiSectionSort::Gain, None, 1).0,
        vec!["climb_big".to_string()]
    );
    assert_eq!(
        read(None, FfiSectionSort::Grade, None, 10).0,
        ["climb_big", "climb_small", "flat_a", "drop", "flat_b"]
    );
    assert_eq!(
        read(None, FfiSectionSort::Grade, Some(false), 10).0,
        ["drop", "flat_a", "climb_small", "climb_big", "flat_b"]
    );
}

/// Expected behaviour: a kind, the gain order and the grade order decline the
/// stored-order shortcut.
#[test]
fn a_kind_or_a_gain_or_grade_order_is_walked() {
    let engine = library();
    let with_kind = FfiRoutesScreenQuery {
        section_filters: FfiSectionFilters {
            kind: Some(FfiSectionKind::Climb),
            ..Default::default()
        },
        ..base()
    };
    assert!(super::paged_section_page(&engine.db, &with_kind).is_none());
    for sort in [FfiSectionSort::Gain, FfiSectionSort::Grade] {
        let query = FfiRoutesScreenQuery {
            section_sort: sort,
            ..base()
        };
        assert!(super::paged_section_page(&engine.db, &query).is_none());
    }
}
