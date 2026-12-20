use super::{PersistentEngine, pooled};

const DAY: i64 = 86_400;
const NOW: i64 = 1_900_000_000;

/// A list body carrying every key a feed card draws, and one it does not.
const FULL: &str = r#"{"id":"i501","name":"Ridge traverse","type":"GravelRide",
    "start_date_local":"2026-03-14T07:05:09","distance":42195.5,"moving_time":5400,
    "total_elevation_gain":812.4,"average_heartrate":143.6,"icu_average_watts":211.7,
    "icu_training_load":96.2,"calories":1234.0,"has_weather":true,
    "average_weather_temp":17.5,"skyline_chart_bytes":"AQID",
    "stream_types":["latlng","time"],"icu_intensity":0.81}"#;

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

/// Scenario: the feed draws its cards from a typed record rather than
/// parsing every stored body, and some bodies carry no sport and no streams.
///
/// Expected behaviour: every field the card draws comes through as the body
/// carries it, a body with no sport stays without one rather than reading as
/// a ride, only a `latlng` stream counts as GPS, an `altitude` stream marks a
/// zero climb as measured, and a duration stored with a fraction is rounded
/// rather than costing the card.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn test_feed_cards_carry_every_card_field_from_the_stored_body() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    store(
        &mut engine,
        &[
            ("i501", NOW, FULL),
            ("i502", NOW - DAY, r#"{"id":"i502","moving_time":1200.6}"#),
            (
                "i503",
                NOW - 2 * DAY,
                r#"{"id":"i503","type":"Ride","total_elevation_gain":0.0,
                    "stream_types":["altitude","time"]}"#,
            ),
        ],
    );

    let page = pooled::feed_card_page(&engine.db, &query("", 0, None)).expect("page");
    assert_eq!(page.matched_count, 3);
    assert!(!page.has_more);
    assert_eq!(
        page.cards[0],
        crate::FfiFeedCard {
            id: "i501".into(),
            intervals_web_id: Some("i501".into()),
            sport_type: Some("GravelRide".into()),
            name: "Ridge traverse".into(),
            start_date_local: "2026-03-14T07:05:09".into(),
            distance: Some(42195.5),
            moving_time: Some(5400.0),
            elevation_gain: Some(812.4),
            avg_hr: Some(143.6),
            avg_power: Some(211.7),
            training_load: Some(96.2),
            calories: Some(1234.0),
            has_weather: true,
            average_weather_temp: Some(17.5),
            skyline: None,
            has_gps: true,
            has_altitude: false,
            source: crate::persistence::library_sources::FfiSourceKind::Intervals,
            sync_failure: None,
            stub: crate::net::garmin_swap::FfiStubVerdict::NotStub,
            heatmap_hidden: false,
            labels: Vec::new(),
            imagery_sharp: None,
            average_speed: None,
            max_speed: None,
            max_hr: None,
            max_power: None,
            normalised_power: None,
            intensity: Some(0.81),
            cadence: None,
            cadence_unit: None,
            elapsed_time: None,
            effort: None,
            feel: None,
            device_name: None,
            figures_origin: Some(crate::persistence::library_sources::FfiSourceKind::Intervals),
            computed_here: false,
            terrain_pose: None,
            terrain_pose_panel: None,
        }
    );

    let bare = &page.cards[1];
    assert_eq!(bare.id, "i502");
    assert_eq!(bare.sport_type, None);
    assert_eq!(bare.name, "");
    assert_eq!(bare.start_date_local, "");
    assert_eq!(bare.moving_time, Some(1201.0));
    assert_eq!(bare.distance, None);
    assert!(!bare.has_gps);
    assert!(!bare.has_altitude);
    assert!(!bare.has_weather);
    assert_eq!(bare.skyline, None);

    let climb = &page.cards[2];
    assert!(climb.has_altitude);
    assert!(!climb.has_gps);
    assert_eq!(climb.elevation_gain, Some(0.0));
}

/// Scenario: a ride recorded here was uploaded and the next sync stored the
/// server's body, which names the server's id, under the device key. A demo
/// row sits beside it.
///
/// Expected behaviour: the card is named by the row key, so a tap opens the
/// row that holds the ride, and its web link names the server's id. The demo
/// card has no web link.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn test_feed_card_is_named_by_its_row_key_and_carries_the_web_link() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    store(
        &mut engine,
        &[
            ("local-ride-1", NOW, r#"{"id":"local-ride-1"}"#),
            (
                "demo-ride-1",
                NOW - DAY,
                r#"{"id":"demo-ride-1","type":"Ride"}"#,
            ),
        ],
    );
    assert!(engine.record_upload("local-ride-1", "i900").unwrap());
    crate::persistence::ride_sources::hold_stored_rides(&engine.db);
    store(
        &mut engine,
        &[("local-ride-1", NOW, r#"{"id":"i900","type":"Ride"}"#)],
    );

    let page = pooled::feed_card_page(&engine.db, &query("", 0, None)).expect("page");
    let named: Vec<(&str, Option<&str>)> = page
        .cards
        .iter()
        .map(|c| (c.id.as_str(), c.intervals_web_id.as_deref()))
        .collect();
    assert_eq!(
        named,
        vec![("local-ride-1", Some("i900")), ("demo-ride-1", None)]
    );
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

/// Scenario: intervals.icu holds three activities it does not serve in full
/// and one it does. One stub names a Garmin id, one names a non-numeric id,
/// one carries another source.
///
/// Expected behaviour: with a key held the Garmin-id stub is updatable, and
/// without one it points at the connector. A stub from another source or with
/// an id that is not Garmin's is never offered an update, whatever the key. A
/// served activity is not a stub.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn test_feed_card_carries_one_stub_verdict_from_the_body_and_the_key() {
    use crate::net::garmin_swap::FfiStubVerdict::*;
    let mut engine = PersistentEngine::in_memory().expect("engine");
    store(
        &mut engine,
        &[
            (
                "i601",
                NOW,
                r#"{"id":"i601","_note":"stub","source":"GARMIN_CONNECT","external_id":"123456"}"#,
            ),
            (
                "i602",
                NOW - DAY,
                r#"{"id":"i602","_note":"stub","source":"GARMIN_CONNECT","external_id":"abc"}"#,
            ),
            (
                "i603",
                NOW - 2 * DAY,
                r#"{"id":"i603","_note":"stub","source":"STRAVA","external_id":"123456"}"#,
            ),
            (
                "i604",
                NOW - 3 * DAY,
                r#"{"id":"i604","source":"GARMIN_CONNECT","external_id":"123456"}"#,
            ),
        ],
    );

    let verdicts = |key_held: bool| -> Vec<_> {
        pooled::feed_card_page_with_key(&engine.db, &query("", 0, None), key_held)
            .expect("page")
            .cards
            .iter()
            .map(|c| c.stub)
            .collect()
    };
    assert_eq!(
        verdicts(true),
        vec![GarminUpdatable, NoKey, OtherSource, NotStub]
    );
    assert_eq!(verdicts(false), vec![NoKey, NoKey, OtherSource, NotStub]);
}

/// Scenario: a Garmin import whose `external_id` is a file name is held
/// back, once with a Garmin holder on its ride and once with none.
///
/// Expected behaviour: the linked stub takes the holder's Garmin id and is
/// updatable with a key; the unlinked one offers nothing and is not another
/// source.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn test_feed_card_stub_takes_its_garmin_id_from_the_linked_holder() {
    use crate::net::garmin_swap::FfiStubVerdict::*;
    let mut engine = PersistentEngine::in_memory().expect("engine");
    let body = |id: &str| {
        format!(
            r#"{{"id":"{id}","_note":"stub","source":"GARMIN_CONNECT","external_id":"rider@example.com_123456789012.fit"}}"#
        )
    };
    store(
        &mut engine,
        &[
            ("i701", NOW, &body("i701")),
            ("i702", NOW - DAY, &body("i702")),
        ],
    );
    crate::persistence::ride_sources::record(
        &engine.db,
        "i701",
        crate::persistence::SourceKind::Garmin,
        "",
        "4242",
        1,
    )
    .expect("link");

    let cards = pooled::feed_card_page_with_key(&engine.db, &query("", 0, None), true)
        .expect("page")
        .cards;
    let verdicts: Vec<_> = cards.iter().map(|c| c.stub).collect();
    assert_eq!(verdicts, vec![GarminUpdatable, NoKey]);
}

/// Scenario: the activities table marks the rows the athlete hid from the
/// heatmap, and a hidden id may also name an activity the library does not
/// hold.
///
/// Expected behaviour: only the cards of hidden activities read
/// `heatmap_hidden`, showing the activity again clears it, and a hidden id
/// with no stored body adds no card.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn test_feed_card_carries_whether_its_activity_is_hidden_from_the_heatmap() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    store(
        &mut engine,
        &[
            ("i601", NOW, r#"{"id":"i601","type":"Ride"}"#),
            ("i602", NOW - DAY, r#"{"id":"i602","type":"Ride"}"#),
            ("i603", NOW - 2 * DAY, r#"{"id":"i603","type":"Run"}"#),
        ],
    );
    engine.set_heatmap_hidden("i602", true).expect("hide");
    engine.set_heatmap_hidden("gone", true).expect("hide");

    let hidden_flags = |engine: &PersistentEngine| -> Vec<(String, bool)> {
        pooled::feed_card_page(&engine.db, &query("", 0, None))
            .expect("page")
            .cards
            .into_iter()
            .map(|c| (c.id, c.heatmap_hidden))
            .collect()
    };
    assert_eq!(
        hidden_flags(&engine),
        vec![
            ("i601".to_string(), false),
            ("i602".to_string(), true),
            ("i603".to_string(), false),
        ]
    );

    engine.set_heatmap_hidden("i602", false).expect("show");
    assert!(hidden_flags(&engine).iter().all(|(_, hidden)| !hidden));
}

/// Scenario: three activities share a name, and the feed narrows by name,
/// sport, distance and moving time together. One body has no metrics row and
/// carries its distance only in its payload.
///
/// Expected behaviour: every bound narrows every other filter, a bound equal
/// to the stored value matches, the sport chip counts narrow by the same
/// bounds, and a body without a metrics row is matched by its payload.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn test_feed_card_distance_and_duration_bounds_narrow_with_name_and_sport() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    store(
        &mut engine,
        &[
            (
                "i1",
                NOW,
                r#"{"id":"i1","name":"Loop","type":"Ride","distance":10000,"moving_time":1800}"#,
            ),
            (
                "i2",
                NOW - DAY,
                r#"{"id":"i2","name":"Loop","type":"Ride","distance":50000,"moving_time":7200}"#,
            ),
            (
                "i3",
                NOW - 2 * DAY,
                r#"{"id":"i3","name":"Loop","type":"Run","distance":50000,"moving_time":14400}"#,
            ),
        ],
    );
    let ids = |q: &crate::FfiActivityBodiesQuery| -> Vec<String> {
        pooled::feed_card_page(&engine.db, q)
            .expect("page")
            .cards
            .into_iter()
            .map(|card| card.id)
            .collect()
    };

    let mut q = query("loop", 0, None);
    q.sport_families = vec![crate::FfiSportFamily::Ride];
    q.min_distance = Some(20_000.0);
    q.max_moving_time = Some(10_800);
    assert_eq!(ids(&q), ["i2"]);
    let page = pooled::feed_card_page(&engine.db, &q).expect("page");
    assert_eq!(page.matched_count, 1);

    q.sport_families = Vec::new();
    assert_eq!(
        pooled::family_counts(&engine.db, &q).expect("counts"),
        vec![(crate::FfiSportFamily::Ride, 1)]
    );

    let mut exact = query("", 0, None);
    exact.min_distance = Some(50_000.0);
    exact.max_distance = Some(50_000.0);
    exact.min_moving_time = Some(7_200);
    exact.max_moving_time = Some(7_200);
    assert_eq!(ids(&exact), ["i2"]);

    let mut none = query("", 0, None);
    none.max_distance = Some(9_999.0);
    let page = pooled::feed_card_page(&engine.db, &none).expect("page");
    assert!(page.cards.is_empty());
    assert_eq!(page.matched_count, 0);
    assert!(!page.has_more);

    engine
        .db
        .execute("DELETE FROM activity_metrics WHERE activity_id = 'i1'", [])
        .expect("drop metrics");
    let mut short = query("", 0, None);
    short.max_distance = Some(20_000.0);
    assert_eq!(ids(&short), ["i1"]);
    short.max_moving_time = Some(1_000);
    assert!(ids(&short).is_empty());
}

/// Scenario: the feed's filter bars need the library's span. The library holds
/// a ride, a longer ride, a run, a strength session with neither distance nor
/// time, and a strength session with a duration but no distance.
///
/// Expected behaviour: the dates reach every stored activity, the strength
/// session included, while each distance and duration bound takes only the
/// positive values, so a session with none does not pull a minimum to zero.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn test_feed_filter_bounds_span_the_library_over_positive_distance_and_time() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    store(
        &mut engine,
        &[
            (
                "ride-short",
                NOW - 2 * DAY,
                r#"{"id":"ride-short","type":"Ride","name":"Hill","distance":10000.0,"moving_time":1800}"#,
            ),
            (
                "ride-long",
                NOW - DAY,
                r#"{"id":"ride-long","type":"Ride","name":"Coast","distance":50000.0,"moving_time":7200}"#,
            ),
            (
                "run-newest",
                NOW,
                r#"{"id":"run-newest","type":"Run","name":"Track","distance":21097.5,"moving_time":5400}"#,
            ),
            (
                "lift-oldest",
                NOW - 3 * DAY,
                r#"{"id":"lift-oldest","type":"WeightTraining","name":"Legs","distance":0.0,"moving_time":0}"#,
            ),
            (
                "strength-timed",
                NOW - 4 * DAY,
                r#"{"id":"strength-timed","type":"WeightTraining","name":"Core","distance":0.0,"moving_time":900}"#,
            ),
        ],
    );

    let bounds =
        crate::persistence::screens::pooled::feed_filter_bounds(&engine.db, &[]).expect("bounds");
    let bounds = crate::FfiFeedFilterBounds {
        figures: Vec::new(),
        sports: Vec::new(),
        devices: Vec::new(),
        ..bounds
    };
    assert_eq!(
        bounds,
        crate::FfiFeedFilterBounds {
            oldest_ts: Some((NOW - 4 * DAY) as f64),
            newest_ts: Some(NOW as f64),
            min_distance: Some(10_000.0),
            max_distance: Some(50_000.0),
            min_moving_time: Some(900.0),
            max_moving_time: Some(7_200.0),
            ..Default::default()
        }
    );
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

/// Scenario: the bars on a library with nothing stored yet.
///
/// Expected behaviour: every bound is absent, so the panel has no span to draw
/// rather than a span of zero.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn test_feed_filter_bounds_are_absent_on_an_empty_library() {
    let engine = PersistentEngine::in_memory().expect("engine");
    let bounds =
        crate::persistence::screens::pooled::feed_filter_bounds(&engine.db, &[]).expect("bounds");
    assert_eq!(bounds, crate::FfiFeedFilterBounds::default());
}

/// Scenario: a library whose every stored session is a strength session with
/// neither distance nor time.
///
/// Expected behaviour: the dates still answer, since the sessions are in the
/// library, and the distance and duration bounds stay absent rather than
/// reading zero.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn test_feed_filter_bounds_leave_distance_and_time_absent_without_any() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    store(
        &mut engine,
        &[(
            "lift-only",
            NOW,
            r#"{"id":"lift-only","type":"WeightTraining","name":"Press","distance":0.0,"moving_time":0}"#,
        )],
    );
    let bounds =
        crate::persistence::screens::pooled::feed_filter_bounds(&engine.db, &[]).expect("bounds");
    assert_eq!(bounds.oldest_ts, Some(NOW as f64));
    assert_eq!(bounds.newest_ts, Some(NOW as f64));
    assert_eq!(bounds.min_distance, None);
    assert_eq!(bounds.max_distance, None);
    assert_eq!(bounds.min_moving_time, None);
    assert_eq!(bounds.max_moving_time, None);
}

/// Scenario: a regional orthophoto provider holds one box of ground, and the
/// library holds a ride inside it, a ride outside it, and a body with no
/// track.
///
/// Expected behaviour: the first card reads `Some(true)`, the second
/// `Some(false)`, and the card with no bounds row reads `None`.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn test_feed_card_says_whether_a_regional_orthophoto_covers_its_ground() {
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
    let mut engine = PersistentEngine::in_memory().expect("engine");
    store(
        &mut engine,
        &[
            ("inside", NOW, r#"{"id":"inside","type":"Ride"}"#),
            ("outside", NOW - DAY, r#"{"id":"outside","type":"Ride"}"#),
            (
                "no-track",
                NOW - 2 * DAY,
                r#"{"id":"no-track","type":"Ride"}"#,
            ),
        ],
    );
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

    let sharp: Vec<(String, Option<bool>)> =
        pooled::feed_card_page(&engine.db, &query("", 0, None))
            .expect("page")
            .cards
            .into_iter()
            .map(|c| (c.id, c.imagery_sharp))
            .collect();

    assert_eq!(
        sharp,
        vec![
            ("inside".to_string(), Some(true)),
            ("outside".to_string(), Some(false)),
            ("no-track".to_string(), None),
        ]
    );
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
                    "icu_intensity":0.81,"average_cadence":88.0,"elapsed_time":3700,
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
    assert_eq!(run.intensity, Some(0.81));
    assert_eq!(run.cadence, Some(88.0));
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

fn varint(mut value: u64) -> Vec<u8> {
    let mut out = Vec::new();
    while value > 0x7f {
        out.push((value & 0x7f) as u8 | 0x80);
        value >>= 7;
    }
    out.push(value as u8);
    out
}

fn packed(field: u64, values: &[u64]) -> Vec<u8> {
    let payload: Vec<u8> = values.iter().flat_map(|v| varint(*v)).collect();
    let mut out = varint(field << 3 | 2);
    out.extend(varint(payload.len() as u64));
    out.extend(payload);
    out
}

fn skyline_body(durations: &[u64], zones: &[u64], basis: u64) -> String {
    use base64::Engine as _;
    let mut bytes = varint(1 << 3);
    bytes.extend(varint(7));
    bytes.extend(packed(2, durations));
    bytes.extend(packed(3, &vec![100; durations.len()]));
    bytes.extend(packed(4, zones));
    bytes.extend(varint(5 << 3));
    bytes.extend(varint(basis));
    let encoded = base64::engine::general_purpose::STANDARD.encode(bytes);
    format!(r#"{{"id":"s1","skyline_chart_bytes":"{encoded}"}}"#)
}

fn skyline_of(raw: &str) -> Option<crate::FfiSkyline> {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    store(&mut engine, &[("s1", NOW, raw)]);
    let page = pooled::feed_card_page(&engine.db, &query("", 0, None)).expect("page");
    page.cards[0].skyline.clone()
}

fn pairs(zones: &[crate::FfiSkylineZone]) -> Vec<(u32, u32)> {
    zones.iter().map(|z| (z.zone, z.seconds)).collect()
}

/// Scenario: the stored skyline is a protobuf the card cannot read, so the
/// engine decodes it once where the card is built.
///
/// Expected behaviour: the intervals keep their order, the zone totals sum
/// each zone's seconds easiest first, a zone outside 1 to 7 counts in the
/// nearest one, a zero-second zone is left out, and field 5 names the basis.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn test_feed_card_decodes_the_skyline_into_intervals_and_zone_totals() {
    let skyline = skyline_of(&skyline_body(
        &[300, 120, 60, 200, 0, 40],
        &[2, 4, 4, 9, 6, 0],
        1,
    ))
    .expect("skyline");
    assert_eq!(skyline.basis, crate::FfiSkylineBasis::Power);
    assert_eq!(
        pairs(&skyline.intervals),
        [(2, 300), (4, 120), (4, 60), (7, 200), (6, 0), (1, 40)]
    );
    assert_eq!(
        pairs(&skyline.zones),
        [(1, 40), (2, 300), (4, 180), (7, 200)]
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn test_feed_card_skyline_reads_the_heart_rate_basis_and_the_shorter_array() {
    let skyline = skyline_of(&skyline_body(&[600, 300, 90], &[1, 3], 2)).expect("skyline");
    assert_eq!(skyline.basis, crate::FfiSkylineBasis::HeartRate);
    assert_eq!(pairs(&skyline.intervals), [(1, 600), (3, 300)]);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn test_feed_card_skyline_is_none_when_the_bytes_cannot_be_read() {
    assert_eq!(
        skyline_of(r#"{"id":"s1","skyline_chart_bytes":"AQID"}"#),
        None
    );
    assert_eq!(
        skyline_of(r#"{"id":"s1","skyline_chart_bytes":"!!!"}"#),
        None
    );
    assert_eq!(skyline_of(r#"{"id":"s1","skyline_chart_bytes":""}"#), None);
    assert_eq!(skyline_of(&skyline_body(&[], &[], 1)), None);
    assert_eq!(skyline_of(r#"{"id":"s1"}"#), None);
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
