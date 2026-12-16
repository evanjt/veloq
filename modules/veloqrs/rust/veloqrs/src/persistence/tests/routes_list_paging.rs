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
use crate::{FfiGroupSort, FfiRoutesScreenQuery, FfiSectionFilters, FfiSectionSort};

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
