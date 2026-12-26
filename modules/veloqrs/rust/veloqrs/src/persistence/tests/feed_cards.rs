use super::{PersistentEngine, pooled};

const DAY: i64 = 86_400;
const NOW: i64 = 1_900_000_000;

fn query(needle: &str, offset: u32, limit: Option<u32>) -> crate::FfiActivityBodiesQuery {
    crate::FfiActivityBodiesQuery {
        filters: Default::default(),
        oldest_ts: None,
        newest_ts: None,
        needle: needle.into(),
        sport_families: Vec::new(),
        offset,
        limit,
        min_distance: None,
        max_distance: None,
        min_moving_time: None,
        max_moving_time: None,
        sort: None,
    }
}

fn store(engine: &mut PersistentEngine, rows: &[(&str, i64, &str)]) {
    let rows: Vec<(String, i64, String)> = rows
        .iter()
        .map(|(key, date, raw)| (key.to_string(), *date, raw.to_string()))
        .collect();
    engine
        .upsert_activity_bodies_with_metrics(&rows)
        .expect("bodies");
    crate::persistence::ride_sources::hold_stored_rides(&engine.db);
}

/// Scenario: a feed search pages over typed cards, and one stored row will
/// not parse.
///
/// Expected behaviour: the search, the count and the paging are the body
/// read's, and the corrupt row is left off the page rather than failing it.
/// Unfiltered it still counts, so the offsets of the pages after it hold.
#[test]
fn test_feed_card_search_pages_like_the_body_read_and_skips_a_corrupt_row() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    store(
        &mut engine,
        &[
            (
                "i601",
                NOW,
                r#"{"id":"i601","name":"Tuesday club spin","type":"VirtualRide"}"#,
            ),
            (
                "i602",
                NOW - DAY,
                r#"{"id":"i602","name":"Harbour loop","type":"Run"}"#,
            ),
            (
                "i603",
                NOW - 2 * DAY,
                r#"{"id":"i603","name":"Tuesday club spin","type":"Ride"}"#,
            ),
            (
                "i604",
                NOW - 3 * DAY,
                r#"{"id":"i604","name":"Tuesday club spin","type":"Ride"}"#,
            ),
        ],
    );
    engine
        .db
        .execute(
            "INSERT INTO activity_bodies (activity_id, date, raw) VALUES ('broken', ?1, '{not json')",
            [NOW - DAY / 2],
        )
        .unwrap();

    let first = pooled::feed_card_page(&engine.db, &query("CLUB", 0, Some(2))).expect("page");
    let ids: Vec<&str> = first.cards.iter().map(|c| c.id.as_str()).collect();
    assert_eq!(ids, ["i601", "i603"]);
    assert_eq!(first.matched_count, 3);
    assert!(first.has_more);
    assert_eq!(first.cards[0].sport_type.as_deref(), Some("VirtualRide"));

    let second = pooled::feed_card_page(&engine.db, &query("club", 2, Some(2))).expect("page");
    let ids: Vec<&str> = second.cards.iter().map(|c| c.id.as_str()).collect();
    assert_eq!(ids, ["i604"]);
    assert!(!second.has_more);

    let window = pooled::feed_card_page(&engine.db, &query("", 0, None)).expect("page");
    let ids: Vec<&str> = window.cards.iter().map(|c| c.id.as_str()).collect();
    assert_eq!(ids, ["i601", "i602", "i603", "i604"]);
    assert_eq!(window.matched_count, 5);
}

/// Scenario: runs up to 21 km and rides up to 180 km in one library.
///
/// Expected behaviour: with the Run family chosen the distance and duration
/// bounds read over the runs only, with Run and Ride together over both, and
/// with no family over the whole library. A family nothing is in leaves both
/// bounds absent, and the dates and facets still span the library.
#[test]
fn test_feed_filter_bounds_follow_the_chosen_sport_families() {
    use crate::FfiSportFamily::{Ride, Run, Water};
    let mut engine = PersistentEngine::in_memory().expect("engine");
    store(
        &mut engine,
        &[
            (
                "run-short",
                NOW - 3 * DAY,
                r#"{"id":"run-short","type":"Run","distance":5000.0,"moving_time":1500}"#,
            ),
            (
                "run-long",
                NOW - 2 * DAY,
                r#"{"id":"run-long","type":"Run","distance":21000.0,"moving_time":6000}"#,
            ),
            (
                "ride-short",
                NOW - DAY,
                r#"{"id":"ride-short","type":"Ride","distance":30000.0,"moving_time":3600}"#,
            ),
            (
                "ride-long",
                NOW,
                r#"{"id":"ride-long","type":"Ride","distance":180000.0,"moving_time":21600}"#,
            ),
        ],
    );
    let read = |families: &[crate::FfiSportFamily]| {
        crate::persistence::screens::pooled::feed_filter_bounds(&engine.db, families)
            .expect("bounds")
    };

    let run = read(&[Run]);
    assert_eq!(
        (run.min_distance, run.max_distance),
        (Some(5_000.0), Some(21_000.0))
    );
    assert_eq!(
        (run.min_moving_time, run.max_moving_time),
        (Some(1_500.0), Some(6_000.0))
    );
    assert_eq!(run.oldest_ts, Some((NOW - 3 * DAY) as f64));
    assert_eq!(run.sports.len(), 2);

    let both = read(&[Run, Ride]);
    assert_eq!(
        (both.min_distance, both.max_distance),
        (Some(5_000.0), Some(180_000.0))
    );

    let none = read(&[]);
    assert_eq!(
        (none.min_distance, none.max_distance),
        (Some(5_000.0), Some(180_000.0))
    );

    let empty = read(&[Water]);
    assert_eq!((empty.min_distance, empty.max_distance), (None, None));
    assert_eq!((empty.min_moving_time, empty.max_moving_time), (None, None));
}

/// Scenario: a library holds rides and a run on two devices, only some of
/// which carry a load or a temperature.
///
/// Expected behaviour: the bounds answer the lowest and highest of each
/// figure some activity holds, leave out a figure none holds, and list each
/// sport and device with its count, most first.
#[test]
fn test_feed_filter_bounds_answer_figure_extremes_and_facets() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    store(
        &mut engine,
        &[
            (
                "a",
                NOW - 3 * DAY,
                r#"{"id":"a","type":"Ride","device_name":"Edge 530","icu_training_load":40,"average_temp":4.5}"#,
            ),
            (
                "b",
                NOW - 2 * DAY,
                r#"{"id":"b","type":"Ride","device_name":"Edge 530","icu_training_load":120,"average_weather_temp":18}"#,
            ),
            (
                "c",
                NOW - DAY,
                r#"{"id":"c","type":"Run","device_name":"Watch 9"}"#,
            ),
            ("d", NOW, r#"{"id":"d","type":"Ride"}"#),
        ],
    );

    let bounds =
        crate::persistence::screens::pooled::feed_filter_bounds(&engine.db, &[]).expect("bounds");

    let range = |figure| {
        bounds
            .figures
            .iter()
            .find(|f| f.figure == figure)
            .map(|f| (f.min, f.max))
    };
    assert_eq!(range(crate::FfiFeedFigure::Load), Some((40.0, 120.0)));
    assert_eq!(range(crate::FfiFeedFigure::Temperature), Some((4.5, 18.0)));
    assert_eq!(range(crate::FfiFeedFigure::Cadence), None);
    let facet = |list: &[crate::FfiFeedFacet]| -> Vec<(String, u32)> {
        list.iter().map(|f| (f.value.clone(), f.count)).collect()
    };
    assert_eq!(
        facet(&bounds.sports),
        [("Ride".to_owned(), 3), ("Run".to_owned(), 1)]
    );
    assert_eq!(
        facet(&bounds.devices),
        [("Edge 530".to_owned(), 2), ("Watch 9".to_owned(), 1)]
    );
}

/// Scenario: a run stored at 88 strides a minute and a ride at 90 revolutions,
/// whose cards show 176 steps and 90 revolutions.
///
/// Expected behaviour: a Cadence minimum of 160 lists the run, the bounds read
/// 90 to 176, and the highest-first order puts the run before the ride, since
/// the filter, the range and the sort all use the figure the card shows.
#[test]
fn test_feed_cadence_filter_bounds_and_sort_use_the_shown_unit() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    store(
        &mut engine,
        &[
            (
                "ride",
                NOW,
                r#"{"id":"ride","type":"Ride","average_cadence":90.0}"#,
            ),
            (
                "run",
                NOW - DAY,
                r#"{"id":"run","type":"Run","average_cadence":88.0}"#,
            ),
        ],
    );
    let mut q = query("", 0, None);
    q.filters.figures = vec![crate::FfiFeedFigureRange {
        figure: crate::FfiFeedFigure::Cadence,
        min: Some(160.0),
        max: None,
    }];
    assert_eq!(card_ids(&engine, &q), ["run"]);

    let bounds =
        crate::persistence::screens::pooled::feed_filter_bounds(&engine.db, &[]).expect("bounds");
    let cadence = bounds
        .figures
        .iter()
        .find(|f| f.figure == crate::FfiFeedFigure::Cadence)
        .map(|f| (f.min, f.max));
    assert_eq!(cadence, Some((90.0, 176.0)));

    for (descending, want) in [(true, ["run", "ride"]), (false, ["ride", "run"])] {
        let mut q = query("", 0, None);
        q.sort = Some(crate::FfiFeedSort {
            key: crate::FfiFeedSortKey::Cadence,
            descending,
        });
        assert_eq!(card_ids(&engine, &q), want);
    }
}

/// Scenario: a table orders the feed by a figure the card shows, and one
/// activity carries no such figure.
///
/// Expected behaviour: the rows with the figure come in order in either
/// direction and the row without it is last each time.
#[test]
fn test_feed_orders_by_average_heart_rate_with_missing_last() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    store(
        &mut engine,
        &[
            ("a", NOW, r#"{"id":"a","average_heartrate":150.5}"#),
            ("b", NOW - DAY, r#"{"id":"b"}"#),
            (
                "c",
                NOW - 2 * DAY,
                r#"{"id":"c","average_heartrate":120.0}"#,
            ),
            (
                "d",
                NOW - 3 * DAY,
                r#"{"id":"d","average_heartrate":135.0}"#,
            ),
        ],
    );
    for (descending, expected) in [(false, ["c", "d", "a", "b"]), (true, ["a", "d", "c", "b"])] {
        let mut q = query("", 0, None);
        q.sort = Some(crate::FfiFeedSort {
            key: crate::FfiFeedSortKey::AverageHeartRate,
            descending,
        });
        let ids: Vec<String> = pooled::feed_card_page(&engine.db, &q)
            .expect("page")
            .cards
            .into_iter()
            .map(|c| c.id)
            .collect();
        assert_eq!(ids, expected, "descending {descending}");
    }
}

/// Scenario: a ride read from a file carries only the device's peak power, and
/// another ride carries both that and intervals.icu's pMax.
///
/// Expected behaviour: the first card shows the device's peak, and the second
/// shows the served pMax.
#[test]
fn test_feed_card_shows_the_device_peak_where_no_served_pmax_exists() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    store(
        &mut engine,
        &[
            (
                "f",
                NOW,
                r#"{"id":"f","type":"Ride","device_max_power":912.0}"#,
            ),
            (
                "s",
                NOW - DAY,
                r#"{"id":"s","type":"Ride","icu_pm_p_max":900.0,"device_max_power":912.0}"#,
            ),
        ],
    );
    let cards = pooled::feed_card_page(&engine.db, &query("", 0, None))
        .expect("page")
        .cards;
    assert_eq!(cards[0].max_power, Some(912.0));
    assert_eq!(cards[1].max_power, Some(900.0));
}

/// Scenario: a file ride with a device peak of 912 W sits among rides with a
/// served pMax of 900 W and none, sorted by peak power.
///
/// Expected behaviour: the file ride takes its place by the device's peak in
/// both directions, and a ride with no peak at all sorts last.
#[test]
fn test_feed_card_sorts_a_file_ride_by_its_device_peak() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    store(
        &mut engine,
        &[
            (
                "f",
                NOW,
                r#"{"id":"f","type":"Ride","device_max_power":912.0}"#,
            ),
            (
                "s",
                NOW - DAY,
                r#"{"id":"s","type":"Ride","icu_pm_p_max":900.0}"#,
            ),
            ("n", NOW - 2 * DAY, r#"{"id":"n","type":"Ride"}"#),
        ],
    );
    for (descending, expected) in [(false, ["s", "f", "n"]), (true, ["f", "s", "n"])] {
        let mut q = query("", 0, None);
        q.sort = Some(crate::FfiFeedSort {
            key: crate::FfiFeedSortKey::MaxPower,
            descending,
        });
        let ids: Vec<String> = pooled::feed_card_page(&engine.db, &q)
            .expect("page")
            .cards
            .into_iter()
            .map(|c| c.id)
            .collect();
        assert_eq!(ids, expected, "descending {descending}");
    }
}

/// Scenario: a ride with long stops stores an average speed over elapsed
/// time, and another ride has no distance or moving time.
///
/// Expected behaviour: the card and the speed order use distance over moving
/// time (13536 m in 3600 s is 3.76 m/s), the stored speed standing only where
/// either is missing, so the stopped ride sorts above the 3.0 m/s one.
#[test]
fn test_feed_card_average_speed_is_over_moving_time() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    store(
        &mut engine,
        &[
            (
                "stops",
                NOW,
                r#"{"id":"stops","type":"Ride","average_speed":2.07,"distance":13536.0,
                    "moving_time":3600,"elapsed_time":6540}"#,
            ),
            (
                "bare",
                NOW - DAY,
                r#"{"id":"bare","type":"Ride","average_speed":3.0}"#,
            ),
        ],
    );
    let cards = pooled::feed_card_page(&engine.db, &query("", 0, None))
        .expect("page")
        .cards;
    let speed = |id: &str| cards.iter().find(|c| c.id == id).unwrap().average_speed;
    assert!((speed("stops").unwrap() - 3.76).abs() < 1e-9);
    assert_eq!(speed("bare"), Some(3.0));
    for (descending, expected) in [(false, ["bare", "stops"]), (true, ["stops", "bare"])] {
        let mut q = query("", 0, None);
        q.sort = Some(crate::FfiFeedSort {
            key: crate::FfiFeedSortKey::AverageSpeed,
            descending,
        });
        let ids: Vec<String> = pooled::feed_card_page(&engine.db, &q)
            .expect("page")
            .cards
            .into_iter()
            .map(|c| c.id)
            .collect();
        assert_eq!(ids, expected, "descending {descending}");
    }
}

/// Scenario: a body carries the further figures a table column shows.
///
/// Expected behaviour: the card carries each as the body holds it, and a
/// body without them carries none.
#[test]
fn test_feed_card_carries_the_further_figures() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    store(
        &mut engine,
        &[
            (
                "r",
                NOW,
                r#"{"id":"r","type":"Run","average_speed":3.4,"max_speed":5.1,
                    "max_heartrate":181.0,"icu_pm_p_max":900.0,"icu_weighted_avg_watts":250.0,
                    "icu_intensity":81.4,"average_cadence":88.0,"elapsed_time":3700,
                    "icu_rpe":6,"feel":2,"device_name":"Watch X"}"#,
            ),
            (
                "p",
                NOW - DAY,
                r#"{"id":"p","type":"Ride","average_cadence":90.0}"#,
            ),
            ("n", NOW - 2 * DAY, r#"{"id":"n"}"#),
        ],
    );
    let cards = pooled::feed_card_page(&engine.db, &query("", 0, None))
        .expect("page")
        .cards;
    let run = &cards[0];
    assert_eq!(run.average_speed, Some(3.4));
    assert_eq!(run.max_speed, Some(5.1));
    assert_eq!(run.max_hr, Some(181.0));
    assert_eq!(run.max_power, Some(900.0));
    assert_eq!(run.normalised_power, Some(250.0));
    assert_eq!(run.intensity, Some(81.4));
    assert_eq!(run.cadence, Some(176.0));
    assert_eq!(run.cadence_unit.as_deref(), Some("spm"));
    assert_eq!(run.elapsed_time, Some(3700.0));
    assert_eq!(run.effort, Some(6.0));
    assert_eq!(run.feel, Some(2.0));
    assert_eq!(run.device_name.as_deref(), Some("Watch X"));
    assert_eq!(cards[1].cadence_unit.as_deref(), Some("rpm"));
    let bare = &cards[2];
    assert_eq!(bare.cadence, None);
    assert_eq!(bare.cadence_unit, None);
    assert_eq!(bare.device_name, None);
}

fn totals_query(families: Vec<crate::FfiSportFamily>) -> crate::FfiActivityBodiesQuery {
    crate::FfiActivityBodiesQuery {
        sport_families: families,
        ..query("", 0, None)
    }
}

fn figure_sum(
    cards: &[crate::FfiFeedCard],
    pick: impl Fn(&crate::FfiFeedCard) -> Option<f64>,
) -> crate::FfiFeedSum {
    let values: Vec<f64> = cards.iter().filter_map(pick).collect();
    crate::FfiFeedSum {
        sum: values.iter().sum(),
        rows: values.len() as u32,
    }
}

/// Scenario: five stored runs and rides, one run with no distance.
///
/// Expected behaviour: the totals under a sport filter and by ids equal the
/// sums of the rows the feed read returns for the same ask, the distance
/// total counts the four rows that carry it, and an empty match answers zero
/// rows and no sums.
#[test]
fn test_feed_totals_equal_the_sums_of_the_rows_the_feed_reads() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    store(
        &mut engine,
        &[
            (
                "r1",
                NOW,
                r#"{"id":"r1","type":"Run","distance":10000.0,"moving_time":3000,
                    "elapsed_time":3200,"total_elevation_gain":100.5,
                    "icu_training_load":60.0,"calories":700.0}"#,
            ),
            (
                "r2",
                NOW - DAY,
                r#"{"id":"r2","type":"Run","distance":5000.0,"moving_time":1500,
                    "elapsed_time":1600,"total_elevation_gain":20.0,
                    "icu_training_load":30.0}"#,
            ),
            (
                "r3",
                NOW - 2 * DAY,
                r#"{"id":"r3","type":"Run","moving_time":1800,"elapsed_time":1900,
                    "icu_training_load":35.0,"calories":300.0}"#,
            ),
            (
                "r4",
                NOW - 3 * DAY,
                r#"{"id":"r4","type":"Run","distance":8000.0,"moving_time":2400,
                    "total_elevation_gain":0.0}"#,
            ),
            (
                "b1",
                NOW - 4 * DAY,
                r#"{"id":"b1","type":"Ride","distance":40000.0,"moving_time":4000,
                    "elapsed_time":4400,"total_elevation_gain":500.0,
                    "icu_training_load":80.0,"calories":1500.0}"#,
            ),
        ],
    );

    let runs = totals_query(vec![crate::FfiSportFamily::of("Run")]);
    let page = pooled::feed_card_page(&engine.db, &runs).expect("page");
    assert_eq!(page.cards.len(), 4);
    let totals = pooled::feed_totals(&engine.db, pooled::TotalsOf::Match(&runs)).expect("totals");
    assert_eq!(totals.count, page.matched_count);
    assert_eq!(totals.distance, figure_sum(&page.cards, |c| c.distance));
    assert_eq!(
        totals.moving_time,
        figure_sum(&page.cards, |c| c.moving_time)
    );
    assert_eq!(totals.climb, figure_sum(&page.cards, |c| c.elevation_gain));
    assert_eq!(totals.load, figure_sum(&page.cards, |c| c.training_load));
    assert_eq!(totals.calories, figure_sum(&page.cards, |c| c.calories));
    assert_eq!(totals.distance.rows, 3);
    assert_eq!(totals.distance.sum, 23000.0);
    assert_eq!(totals.elapsed_time.rows, 3);
    assert_eq!(totals.elapsed_time.sum, 6700.0);
    assert_eq!(totals.climb.rows, 3);

    let ids: Vec<String> = ["r1", "r3", "b1"].map(String::from).to_vec();
    let by_ids = pooled::feed_totals(&engine.db, pooled::TotalsOf::Ids(&ids)).expect("by ids");
    assert_eq!(by_ids.count, 3);
    assert_eq!(by_ids.distance.sum, 50000.0);
    assert_eq!(by_ids.distance.rows, 2);
    assert_eq!(by_ids.moving_time.sum, 8800.0);
    assert_eq!(by_ids.calories.sum, 2500.0);

    let none = totals_query(vec![crate::FfiSportFamily::of("Swim")]);
    let empty = pooled::feed_totals(&engine.db, pooled::TotalsOf::Match(&none)).expect("empty");
    assert_eq!(empty, crate::FfiFeedTotals::default());
    let no_ids = pooled::feed_totals(&engine.db, pooled::TotalsOf::Ids(&[])).expect("no ids");
    assert_eq!(no_ids, crate::FfiFeedTotals::default());
}

/// Scenario: a ride from each health store sits in the feed beside one from
/// intervals.icu.
///
/// Expected behaviour: each card carries the source its ride is held by.
#[test]
fn test_feed_cards_carry_the_source_of_each_ride() {
    use crate::persistence::health_session::{HealthSession, store_session};
    use crate::persistence::library_sources::FfiSourceKind;

    let mut engine = PersistentEngine::in_memory().expect("engine");
    store(
        &mut engine,
        &[("i701", NOW, r#"{"id":"i701","type":"Ride"}"#)],
    );
    for (kind, record_id, start) in [
        (FfiSourceKind::HealthConnect, "hc-1", NOW - DAY),
        (FfiSourceKind::AppleHealth, "ah-1", NOW - 2 * DAY),
    ] {
        let session = HealthSession {
            record_id: record_id.into(),
            kind: "biking".into(),
            start_unix: start,
            end_unix: Some(start + 600),
            ..Default::default()
        };
        store_session(&mut engine, kind, &session).expect("session");
    }

    let page = pooled::feed_card_page(&engine.db, &query("", 0, None)).expect("page");
    let sources: Vec<FfiSourceKind> = page.cards.iter().map(|c| c.source).collect();
    assert_eq!(
        sources,
        [
            FfiSourceKind::Intervals,
            FfiSourceKind::HealthConnect,
            FfiSourceKind::AppleHealth
        ]
    );
}

fn climb_library() -> PersistentEngine {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    store(
        &mut engine,
        &[
            (
                "flat-with-altitude",
                NOW,
                r#"{"id":"flat-with-altitude","type":"Ride","distance":20000.0,
                    "total_elevation_gain":0.0,"stream_types":["altitude","time"]}"#,
            ),
            (
                "strength-recorded",
                NOW - DAY,
                r#"{"id":"strength-recorded","type":"WeightTraining","distance":0,
                    "total_elevation_gain":0,"stream_types":["time"]}"#,
            ),
            (
                "run-hilly",
                NOW - 2 * DAY,
                r#"{"id":"run-hilly","type":"Run","distance":10000.0,
                    "total_elevation_gain":400.0,"stream_types":["altitude"]}"#,
            ),
            (
                "ride-big",
                NOW - 3 * DAY,
                r#"{"id":"ride-big","type":"Ride","distance":100000.0,
                    "total_elevation_gain":1000.0,"stream_types":["altitude"]}"#,
            ),
        ],
    );
    engine
}

fn climb_query(figure: crate::FfiFeedFigure, max: Option<f64>) -> crate::FfiActivityBodiesQuery {
    let mut q = query("", 0, None);
    q.filters.figures = vec![crate::FfiFeedFigureRange {
        figure,
        min: None,
        max,
    }];
    q
}

fn card_ids(engine: &PersistentEngine, q: &crate::FfiActivityBodiesQuery) -> Vec<String> {
    pooled::feed_card_page(&engine.db, q)
        .expect("page")
        .cards
        .into_iter()
        .map(|c| c.id)
        .collect()
}

/// Scenario: "up to 100 m" over a flat ride that recorded altitude and a
/// strength session whose body holds a climb of 0 with no altitude stream.
///
/// Expected behaviour: the ride is a measured 0 and passes, the session has
/// no climb and fails the bound.
#[test]
fn test_climb_bound_counts_zero_only_with_an_altitude_stream() {
    let engine = climb_library();
    let q = climb_query(crate::FfiFeedFigure::Climb, Some(100.0));
    assert_eq!(card_ids(&engine, &q), ["flat-with-altitude"]);
}

/// Scenario: the Run family is chosen and the bars are drawn.
///
/// Expected behaviour: the climb bar spans the runs only, not the library.
#[test]
fn test_climb_bounds_follow_the_chosen_sport_families() {
    let engine = climb_library();
    let bounds = crate::persistence::screens::pooled::feed_filter_bounds(
        &engine.db,
        &[crate::FfiSportFamily::Run],
    )
    .expect("bounds");
    let climb = bounds
        .figures
        .iter()
        .find(|f| f.figure == crate::FfiFeedFigure::Climb)
        .map(|f| (f.min, f.max));
    assert_eq!(climb, Some((400.0, 400.0)));
}

/// Scenario: a 10 km ride with 300 m, a 40 km ride with 300 m and a 600 m
/// walk with 30 m.
///
/// Expected behaviour: a climb per kilometre of 20 m or more keeps the first
/// alone, the walk being under a kilometre has none, and the bar spans the
/// two rides' 30 and 7.5 m per kilometre.
#[test]
fn test_climb_per_km_bound_keeps_steep_activities_and_skips_short_ones() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    store(
        &mut engine,
        &[
            (
                "short-steep",
                NOW,
                r#"{"id":"short-steep","type":"Ride","distance":10000.0,"total_elevation_gain":300.0}"#,
            ),
            (
                "long-gentle",
                NOW - DAY,
                r#"{"id":"long-gentle","type":"Ride","distance":40000.0,"total_elevation_gain":300.0}"#,
            ),
            (
                "short-walk",
                NOW - 2 * DAY,
                r#"{"id":"short-walk","type":"Walk","distance":600.0,"total_elevation_gain":30.0}"#,
            ),
        ],
    );
    let mut q = climb_query(crate::FfiFeedFigure::ClimbPerKm, None);
    q.filters.figures[0].min = Some(20.0);
    assert_eq!(card_ids(&engine, &q), ["short-steep"]);
    assert_eq!(
        pooled::feed_card_page(&engine.db, &q)
            .expect("page")
            .matched_count,
        1
    );

    let bounds =
        crate::persistence::screens::pooled::feed_filter_bounds(&engine.db, &[]).expect("bounds");
    let span = bounds
        .figures
        .iter()
        .find(|f| f.figure == crate::FfiFeedFigure::ClimbPerKm)
        .map(|f| (f.min, f.max));
    assert_eq!(span, Some((7.5, 30.0)));
}

/// Scenario: the feed is ordered by climb and one activity has none.
///
/// Expected behaviour: the activity with no climb is last in both directions.
#[test]
fn test_climb_order_puts_an_activity_with_none_last() {
    let engine = climb_library();
    for (descending, expected) in [
        (
            false,
            [
                "flat-with-altitude",
                "run-hilly",
                "ride-big",
                "strength-recorded",
            ],
        ),
        (
            true,
            [
                "ride-big",
                "run-hilly",
                "flat-with-altitude",
                "strength-recorded",
            ],
        ),
    ] {
        let mut q = query("", 0, None);
        q.sort = Some(crate::FfiFeedSort {
            key: crate::FfiFeedSortKey::ElevationGain,
            descending,
        });
        assert_eq!(card_ids(&engine, &q), expected, "descending {descending}");
    }
}

/// Scenario: the feed's first page asks for the library's dates, and the
/// filter panel asks for the full bounds, with and without a sport chosen.
///
/// Expected behaviour: the dates read issues no statement over the stored
/// bodies and the full bounds issue exactly one, whatever sport is chosen.
#[test]
fn test_feed_dates_read_no_body_and_the_bounds_read_them_once() {
    use crate::poison::Recover;
    use std::sync::Mutex;
    static BODY_STATEMENTS: Mutex<usize> = Mutex::new(0);
    fn count(sql: &str) {
        if sql.contains("activity_bodies") {
            *BODY_STATEMENTS.lock_recover() += 1;
        }
    }
    let _serial = crate::test_globals::serial_global_state();
    let mut engine = PersistentEngine::in_memory().expect("engine");
    store(
        &mut engine,
        &[
            (
                "a",
                NOW - DAY,
                r#"{"id":"a","type":"Ride","device_name":"Edge 530"}"#,
            ),
            (
                "b",
                NOW,
                r#"{"id":"b","type":"Run","device_name":"Watch 9"}"#,
            ),
        ],
    );
    let mut body_statements = |read: &dyn Fn(&PersistentEngine)| {
        *BODY_STATEMENTS.lock_recover() = 0;
        crate::test_trace::trace_statements!(engine.db, count);
        read(&engine);
        crate::test_trace::untrace(&mut engine.db);
        *BODY_STATEMENTS.lock_recover()
    };

    let span = std::cell::RefCell::new(None);
    assert_eq!(
        body_statements(&|engine| {
            *span.borrow_mut() = Some(
                crate::persistence::screens::pooled::feed_date_span(&engine.db).expect("span"),
            );
        }),
        0
    );
    let span = span.into_inner().expect("span");
    assert_eq!(span.oldest_ts, Some((NOW - DAY) as f64));
    assert_eq!(span.newest_ts, Some(NOW as f64));

    for families in [&[][..], &[crate::FfiSportFamily::Run][..]] {
        assert_eq!(
            body_statements(&|engine| {
                crate::persistence::screens::pooled::feed_filter_bounds(&engine.db, families)
                    .expect("bounds");
            }),
            1,
            "{families:?}"
        );
    }
}

/// Scenario: a sport search with a page of 30 over 300 stored activities.
///
/// Expected behaviour: the scan over the library selects no body, and only
/// the page's own 30 bodies are read, by key, so a later page does not copy
/// the earlier pages' bodies out again. The matches and count are unchanged.
#[test]
fn test_feed_sport_search_reads_only_the_pages_bodies() {
    use crate::poison::Recover;
    use std::sync::Mutex;
    static SCANS_WITH_BODY: Mutex<usize> = Mutex::new(0);
    static BODY_BY_KEY: Mutex<usize> = Mutex::new(0);
    fn count(sql: &str) {
        if sql.contains("SELECT b.raw") {
            *SCANS_WITH_BODY.lock_recover() += 1;
        }
        if sql.contains("SELECT raw FROM activity_bodies WHERE activity_id") {
            *BODY_BY_KEY.lock_recover() += 1;
        }
    }
    let _serial = crate::test_globals::serial_global_state();
    let mut engine = PersistentEngine::in_memory().expect("engine");
    let rows: Vec<(String, i64, String)> = (0..300)
        .map(|n| {
            (
                format!("r{n}"),
                NOW - n * DAY,
                format!(r#"{{"id":"r{n}","type":"Ride","name":"Ride {n}"}}"#),
            )
        })
        .collect();
    let rows: Vec<(&str, i64, &str)> = rows
        .iter()
        .map(|(k, d, r)| (k.as_str(), *d, r.as_str()))
        .collect();
    store(&mut engine, &rows);

    let mut q = query("", 30, Some(30));
    q.sport_families = vec![crate::FfiSportFamily::Ride];
    *SCANS_WITH_BODY.lock_recover() = 0;
    *BODY_BY_KEY.lock_recover() = 0;
    crate::test_trace::trace_statements!(engine.db, count);
    let page = pooled::feed_card_page_with_key(&engine.db, &q, false).expect("page");
    crate::test_trace::untrace(&mut engine.db);

    assert_eq!(page.cards.len(), 30);
    assert_eq!(page.matched_count, 300);
    assert_eq!(
        *SCANS_WITH_BODY.lock_recover(),
        0,
        "the scan selected bodies"
    );
    assert_eq!(*BODY_BY_KEY.lock_recover(), 30);
}
