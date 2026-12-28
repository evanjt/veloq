use super::*;
use crate::net::governor::{Governor, NoopPolicy};
use crate::net::tracks::queue::{
    DownloadPriority, enqueue_download, leave_download_queue, should_yield_to_interactive,
};
use crate::persistence::with_persistent_engine;
use crate::test_globals::serial_global_state;
use crate::types::ActivityMetrics;
use httpmock::prelude::*;
use serde_json::json;

const BULK_RUN: u64 = u64::MAX - 100;

fn transport_to(server: &MockServer) -> Transport {
    let governor = Arc::new(Governor::new(1000, Box::new(NoopPolicy)));
    Transport::with_governor(server.base_url(), AuthMethod::ApiKey("k"), governor)
        .expect("transport")
}

fn library_of(count: i64) {
    let metrics = (0..count)
        .map(|index| ActivityMetrics {
            activity_id: format!("r{index}"),
            name: format!("r{index}"),
            date: 1_700_000_000 - index * 86_400,
            distance: 1000.0,
            moving_time: 600,
            elapsed_time: 600,
            elevation_gain: 0.0,
            avg_hr: None,
            avg_power: None,
            sport_type: "Ride".to_string(),
            training_load: None,
            ftp: None,
            power_zone_times: None,
            hr_zone_times: None,
        })
        .collect::<Vec<_>>();
    with_persistent_engine(move |engine| {
        engine.set_activity_metrics(metrics).expect("store metrics");
        crate::persistence::ride_sources::hold_stored_rides(&engine.db);
    })
    .expect("engine");
}

fn run_with_bulk(server: &MockServer, cancelled: bool) -> Result<(), NetError> {
    enqueue_download(BULK_RUN, 64, DownloadPriority::Bulk);
    let outcome = crate::runtime::block_on(ready_newest_activities(
        crate::persistence::engine_install(),
        &crate::net::intervals::IntervalsSession::new(transport_to(server), "i1"),
        &|| {
            assert!(
                should_yield_to_interactive(BULK_RUN),
                "bulk must yield while first use is active"
            );
            cancelled
        },
    ));
    assert!(
        !should_yield_to_interactive(BULK_RUN),
        "the step releases bulk on exit"
    );
    leave_download_queue(BULK_RUN);
    outcome
}

fn mock_all_bodies(server: &MockServer) {
    for count in 1..=FIRST_USE_ACTIVITIES as usize {
        let ids: Vec<String> = (0..count).map(|index| format!("r{index}")).collect();
        let items: Vec<_> = ids
            .iter()
            .map(|id| {
                json!({"id": id, "icu_athlete_id": "i1",
                       "start_date_local": "2026-09-01T08:30:00",
                       "type": "Ride", "icu_intervals": []})
            })
            .collect();
        server.mock(|when, then| {
            when.method(GET)
                .path(format!("/athlete/i1/activities/{}", ids.join(",")))
                .query_param("intervals", "true");
            then.status(200).json_body(json!(items));
        });
    }
    server.mock(|when, then| {
        when.method(GET)
            .path_matches(r"^/activity/r\d/streams\.json$");
        then.status(200).json_body(json!([]));
    });
    server.mock(|when, then| {
        when.method(GET).path_matches(r"^/activity/r\d/intervals$");
        then.status(200).json_body(json!({"icu_intervals": []}));
    });
    server.mock(|when, then| {
        when.method(GET).path_matches(r"^/activity/r\d$");
        then.status(200).json_body(json!({
            "id": "r",
            "icu_athlete_id": "i1",
            "start_date_local": "2026-09-01T08:30:00",
            "type": "Ride"
        }));
    });
}

#[test]
fn test_ready_newest_activities_cancellation_releases_bulk() {
    let _guard = serial_global_state();
    let _dir = crate::test_globals::init_global_engine("first-use-queue.db");
    library_of(1);
    let server = MockServer::start();

    assert!(run_with_bulk(&server, true).is_ok());
}

#[test]
fn test_ready_newest_activities_failure_releases_bulk() {
    let _guard = serial_global_state();
    let _dir = crate::test_globals::init_global_engine("first-use-queue.db");
    library_of(1);
    let server = MockServer::start();
    server.mock(|when, then| {
        when.method(GET);
        then.status(500);
    });

    assert!(run_with_bulk(&server, false).is_err());
}

fn owing(id: &str) -> Option<crate::persistence::BodiesOwed> {
    with_persistent_engine(|engine| {
        engine
            .activity_owing_bodies(id, detail_stream_types_key())
            .expect("owed read")
    })
    .expect("engine")
}

/// Scenario: a library synced before a saved walk was kept once holds the
/// recording's row, which claims the server's id, and a trackless copy keyed
/// by that id beside it. The first-use pass finds the copy owing its track.
///
/// Expected behaviour: the pass ends clean, the copy is gone, and the walk is
/// held once, under the recording's key, with its track.
#[test]
fn test_first_use_pass_settles_a_server_keyed_copy_beside_its_claiming_row() {
    let _guard = serial_global_state();
    let _dir = crate::test_globals::init_global_engine("first-use-queue.db");
    let walk = (0..3)
        .map(|i| crate::GpsPoint {
            latitude: 46.0 + f64::from(i) * 0.001,
            longitude: 7.0,
            elevation: None,
        })
        .collect::<Vec<_>>();
    let body = |id: &str| crate::FfiActivityBody {
        activity_id: id.into(),
        date: 1_767_340_800.0,
        raw: format!(
            r#"{{"id":"{id}","icu_athlete_id":"i1","start_date_local":"2026-01-02T08:00:00","type":"Walk"}}"#
        ),
    };
    with_persistent_engine(|engine| {
        engine
            .save_provisional_activity("local-w1", walk, &body("local-w1"))
            .expect("save walk");
        assert!(engine.record_upload("local-w1", "i42").expect("upload"));
        crate::persistence::ride_sources::hold_stored_rides(&engine.db);
        engine
            .db
            .execute(
                "INSERT INTO activity_bodies (activity_id, date, raw, updated_at)
                 VALUES ('i42', 1767340800, ?1, 0)",
                [body("i42").raw],
            )
            .expect("copy body");
        engine
            .set_activity_metrics(vec![ActivityMetrics {
                activity_id: "i42".into(),
                name: "Walk".into(),
                date: 1_767_340_800,
                distance: 700.0,
                moving_time: 500,
                elapsed_time: 500,
                elevation_gain: 0.0,
                avg_hr: None,
                avg_power: None,
                sport_type: "Walk".into(),
                training_load: None,
                ftp: None,
                power_zone_times: None,
                hr_zone_times: None,
            }])
            .expect("copy metrics");
    })
    .expect("engine");
    // The claiming row itself still owes its bodies, asked under the server's id.
    let server = MockServer::start();
    server.mock(|when, then| {
        when.method(GET).path("/activity/i42/streams.json");
        then.status(200).json_body(json!([
            {"type": "latlng", "data": [46.0, 46.001, 46.002], "data2": [7.0, 7.0, 7.0]}
        ]));
    });
    server.mock(|when, then| {
        when.method(GET).path("/activity/i42/intervals");
        then.status(200).json_body(json!({"icu_intervals": []}));
    });
    server.mock(|when, then| {
        when.method(GET).path("/athlete/i1/activities/i42");
        then.status(200)
            .json_body(json!([{"id": "i42", "icu_athlete_id": "i1",
            "start_date_local": "2026-01-02T08:00:00", "type": "Walk", "icu_intervals": []}]));
    });
    server.mock(|when, then| {
        when.method(GET).path("/activity/i42");
        then.status(200)
            .json_body(json!({"id": "i42", "icu_athlete_id": "i1",
            "start_date_local": "2026-01-02T08:00:00", "type": "Walk"}));
    });

    let outcome = run_with_bulk(&server, false);

    let held = with_persistent_engine(|engine| {
        let mut stmt = engine
            .db
            .prepare("SELECT id FROM activities UNION SELECT activity_id FROM activity_bodies ORDER BY 1")
            .unwrap();
        stmt.query_map([], |r| r.get::<_, String>(0))
            .unwrap()
            .map(Result::unwrap)
            .collect::<Vec<_>>()
    })
    .expect("engine");
    assert!(outcome.is_ok(), "{outcome:?}");
    assert_eq!(held, vec!["local-w1".to_string()]);
}

fn sync_failure_of(
    id: &str,
) -> Option<crate::persistence::activity_sync_failures::ActivitySyncFailure> {
    with_persistent_engine(|engine| {
        crate::persistence::activity_sync_failures::of(&engine.db, id).expect("failure read")
    })
    .expect("engine")
}

fn feed_failure_of(
    id: &str,
) -> Option<crate::persistence::activity_sync_failures::ActivitySyncFailure> {
    let query = crate::FfiActivityBodiesQuery {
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
    let page = with_persistent_engine(|engine| {
        crate::persistence::activities::pooled::feed_card_page(&engine.db, &query).expect("page")
    })
    .expect("engine");
    page.cards
        .into_iter()
        .find(|card| card.id == id)
        .unwrap_or_else(|| panic!("{id} has a card"))
        .sync_failure
}

fn detail_failure_of(
    id: &str,
) -> Option<crate::persistence::activity_sync_failures::ActivitySyncFailure> {
    with_persistent_engine(|engine| engine.activity_detail_data(id, 2).sync_failure)
        .expect("engine")
}

/// Mocks every body for every activity but `r0`, whose streams body does not
/// decode. Registered ahead of the general mocks, which the server consults
/// in order.
fn mock_bodies_with_an_undecodable_streams_body(server: &MockServer) {
    server.mock(|when, then| {
        when.method(GET).path("/activity/r0/streams.json");
        then.status(200)
            .json_body(json!({"not": "a list of streams"}));
    });
    mock_all_bodies(server);
}

/// Scenario: one of the newest activities has a streams body that does not
/// decode, and the others are healthy.
///
/// Expected behaviour: the step completes, the healthy activities are ready,
/// the broken one still owes its streams, and the fault is kept against that
/// activity alone, where the feed card and the detail read both carry it.
#[test]
fn test_a_fault_one_activity_causes_does_not_fail_the_step() {
    let _guard = serial_global_state();
    let _dir = crate::test_globals::init_global_engine("first-use-queue.db");
    library_of(3);
    let server = MockServer::start();
    mock_bodies_with_an_undecodable_streams_body(&server);

    assert!(run_with_bulk(&server, false).is_ok());

    assert!(owing("r1").is_none() && owing("r2").is_none());
    assert!(owing("r0").is_some_and(|gap| gap.streams));
    let failure = sync_failure_of("r0").expect("r0 is marked");
    assert!(failure.message.contains("r0"), "{}", failure.message);
    assert_eq!(sync_failure_of("r1"), None);
    assert_eq!(sync_failure_of("r2"), None);
    assert_eq!(feed_failure_of("r0"), Some(failure.clone()));
    assert_eq!(feed_failure_of("r1"), None);
    assert_eq!(detail_failure_of("r0"), Some(failure));
    assert_eq!(detail_failure_of("r1"), None);
}

/// Scenario: the server fails every request.
///
/// Expected behaviour: the fault is the network's and not an activity's, so
/// the step fails as before and no activity is marked.
#[test]
fn test_a_server_fault_still_fails_the_step_and_marks_no_activity() {
    let _guard = serial_global_state();
    let _dir = crate::test_globals::init_global_engine("first-use-queue.db");
    library_of(2);
    let server = MockServer::start();
    server.mock(|when, then| {
        when.method(GET);
        then.status(500);
    });

    assert!(run_with_bulk(&server, false).is_err());
    assert_eq!(sync_failure_of("r0"), None);
    assert_eq!(sync_failure_of("r1"), None);
}

/// Scenario: intervals.icu answers 403 for the streams of one activity.
///
/// Expected behaviour: the refusal is the activity's own, so the step
/// completes, the activity no longer owes its streams, and a second pass
/// makes no streams request for it.
#[test]
fn test_a_403_on_one_activitys_streams_is_withheld_and_not_asked_again() {
    let _guard = serial_global_state();
    let _dir = crate::test_globals::init_global_engine("first-use-queue.db");
    library_of(2);
    let server = MockServer::start();
    let refused = server.mock(|when, then| {
        when.method(GET).path("/activity/r0/streams.json");
        then.status(403);
    });
    mock_all_bodies(&server);

    assert!(run_with_bulk(&server, false).is_ok());
    assert!(owing("r0").is_none_or(|gap| !gap.streams));
    assert_eq!(refused.hits(), 1);

    assert!(run_with_bulk(&server, false).is_ok());
    assert_eq!(refused.hits(), 1);
}

/// The series the detail screen's charts read, including the weather lanes,
/// sorted and comma-joined as the screen builds its stored-body key.
const DETAIL_READ_KEY: &str = "altitude,cadence,distance,feels_like,fixed_altitude,ga_velocity,\
     grade_smooth,heartrate,latlng,temp,time,velocity_smooth,w_bal,watts,weather_temp,\
     wind_deg,wind_gust,wind_speed";

/// Scenario: a first open fetches an activity's detail streams.
///
/// Expected behaviour: the request names the weather series, and the body is
/// stored under the key the detail screen reads, so a later open finds it and
/// the activity no longer owes its streams.
#[test]
fn test_first_use_stores_weather_streams_under_the_detail_read_key() {
    let _guard = serial_global_state();
    let _dir = crate::test_globals::init_global_engine("first-use-queue.db");
    library_of(1);
    let server = MockServer::start();
    let asked = server.mock(|when, then| {
        when.method(GET)
            .path("/activity/r0/streams.json")
            .query_param("types", DETAIL_READ_KEY);
        then.status(200).json_body(json!([]));
    });
    mock_all_bodies(&server);

    assert!(run_with_bulk(&server, false).is_ok());

    assert_eq!(asked.hits(), 1);
    let stored = with_persistent_engine(|engine| engine.get_stream_body("r0", DETAIL_READ_KEY))
        .expect("engine")
        .expect("read");
    assert!(stored.is_some());
    assert!(owing("r0").is_none_or(|gap| !gap.streams));
}

/// The list the front end reads over the bridge is the one the stored body's
/// key is built from, so the read and the first-use write cannot drift.
#[test]
fn test_detail_stream_types_key_is_the_sorted_list_the_engine_exports() {
    let mut types = crate::objects::activities::ActivityManager::new().detail_stream_types();
    types.sort();
    assert_eq!(types.join(","), detail_stream_types_key());
    assert_eq!(detail_stream_types_key(), DETAIL_READ_KEY);
}
