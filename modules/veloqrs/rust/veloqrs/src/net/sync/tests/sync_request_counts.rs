//! Scenario: a routine sync on a library a 0.4.1 install left, against an
//! athlete whose server holds every ride the library holds and no other, a
//! profile that carries no sport settings and no stored wellness.
//!
//! Expected behaviour: every endpoint the run reaches is asked exactly as
//! often as below, and the run asks nothing else, no streams among it. The
//! counts are the run as it stands, so a change to how the sync reaches its
//! source that adds a request for each ride, or for each launch, shows here.
//!
//! The file also holds the first syncs of rides that already hold the track
//! of an imported file.

use super::*;
use crate::net::governor::{Governor, NoopPolicy};
use httpmock::prelude::*;
use serde_json::json;

fn transport_to(base: String) -> Transport {
    let gov = Arc::new(Governor::new(1000, Box::new(NoopPolicy)));
    Transport::with_governor(base, AuthMethod::ApiKey("k"), gov).expect("transport")
}

/// The day the fixture's one activity starts on, three days back.
pub(super) fn ride_day() -> String {
    (chrono::Local::now().date_naive() - chrono::Duration::days(3)).to_string()
}

pub(super) fn profile_body() -> serde_json::Value {
    json!({"id": "i1", "name": "Ada"})
}

pub(super) fn census_body() -> serde_json::Value {
    json!([{
        "id": "a1",
        "start_date_local": format!("{}T08:00:00", ride_day()),
        "created": format!("{}T09:00:00Z", ride_day()),
        "icu_sync_date": format!("{}T09:00:00Z", ride_day()),
        "stream_types": ["time", "latlng"],
    }])
}

pub(super) fn activities_body() -> serde_json::Value {
    json!([{
        "id": "a1",
        "name": "Hill loop",
        "type": "Ride",
        "start_date_local": format!("{}T08:00:00", ride_day()),
        "distance": 21000.0,
        "moving_time": 3600,
        "elapsed_time": 3700,
    }])
}

pub(super) fn detail_body() -> serde_json::Value {
    json!({
        "id": "a1",
        "icu_athlete_id": "i1",
        "name": "Hill loop",
        "type": "Ride",
        "start_date_local": format!("{}T08:00:00", ride_day()),
    })
}

pub(super) fn intervals_body() -> serde_json::Value {
    json!({"id": "a1", "icu_intervals": [], "icu_groups": []})
}

pub(super) fn curve_body() -> serde_json::Value {
    json!({"list": [], "activities": {}})
}

const FILE_RIDES: i64 = 20;
const FILE_RECORDS: u32 = 30;

/// The wall-clock start of ride `n`, ten minutes after ride `n - 1`.
fn file_ride_start(n: i64) -> chrono::NaiveDateTime {
    chrono::NaiveDateTime::parse_from_str(&format!("{}T08:00:00", ride_day()), "%Y-%m-%dT%H:%M:%S")
        .expect("a start")
        + chrono::Duration::minutes(10 * n)
}

fn file_ride_id(n: i64) -> String {
    format!("f{n}")
}

/// A file of ride `n` with `FILE_RECORDS` samples, its zone two hours ahead.
fn file_of_ride(n: i64) -> Vec<u8> {
    let mut ride = crate::fit::synthetic::outdoor_ride();
    ride.start_unix = file_ride_start(n).and_utc().timestamp() - ride.utc_offset_secs;
    assert_eq!(ride.samples.len(), FILE_RECORDS as usize);
    ride.to_fit()
}

/// A first sync of rides each already holding the track of an imported file
/// whose record count is the server's, answered per request path.
fn upstream_of_file_rides(records_of: impl Fn(i64) -> u32) -> (MockServer, Vec<usize>) {
    let server = MockServer::start();
    let start = |n| file_ride_start(n).format("%Y-%m-%dT%H:%M:%S").to_string();
    let census: Vec<_> = (0..FILE_RIDES)
        .map(|n| {
            json!({
                "id": file_ride_id(n),
                "start_date_local": start(n),
                "created": format!("{}T09:00:00Z", ride_day()),
                "icu_sync_date": format!("{}T09:00:00Z", ride_day()),
                "stream_types": ["time", "latlng"],
            })
        })
        .collect();
    let listed: Vec<_> = (0..FILE_RIDES)
        .map(|n| {
            json!({
                "id": file_ride_id(n), "name": "Loop", "type": "Ride",
                "start_date_local": start(n), "distance": 21000.0,
                "moving_time": 3600, "elapsed_time": 3700,
            })
        })
        .collect();
    let mut stream_mocks = Vec::new();
    let mut answer = |path: &str, census_only: bool, body: serde_json::Value| {
        let id = server
            .mock(|when, then| {
                let when = when.method(GET).path(path);
                if census_only {
                    when.query_param("oldest", "2000-01-01");
                }
                then.status(200).json_body(body);
            })
            .id;
        if path.ends_with("/streams.json") {
            stream_mocks.push(id);
        }
    };
    answer("/athlete/i1", false, profile_body());
    answer("/athlete/i1/sport-settings", false, json!([]));
    answer("/athlete/i1/fitness-model-events", false, json!([]));
    answer("/athlete/i1/wellness", false, json!([]));
    answer("/athlete/i1/activities", true, json!(census));
    answer("/athlete/i1/activities", false, json!(listed));
    answer("/athlete/i1/events", false, json!([]));
    answer("/athlete/i1/power-curves.json", false, curve_body());
    answer("/athlete/i1/pace-curves.json", false, curve_body());
    // The bulk answer leaves every ride out, so each body is asked alone.
    server.mock(|when, then| {
        when.method(GET).path_includes("/athlete/i1/activities/");
        then.status(200).json_body(json!([]));
    });
    for n in 0..FILE_RIDES {
        let id = file_ride_id(n);
        answer(
            &format!("/activity/{id}"),
            false,
            json!({
                "id": id, "icu_athlete_id": "i1", "name": "Loop", "type": "Ride",
                "start_date_local": start(n),
            }),
        );
        answer(
            &format!("/activity/{id}/intervals"),
            false,
            json!({
                "id": id, "icu_groups": [],
                "icu_intervals": [{
                    "id": 1, "type": "WORK", "start_index": 0,
                    "end_index": records_of(n),
                }],
            }),
        );
        answer(
            &format!("/activity/{id}/streams.json"),
            false,
            json!([{"type": "latlng", "data": [46.0, 46.1], "data2": [7.0, 7.1]},
                   {"type": "time", "data": [0, 1]}]),
        );
    }
    (server, stream_mocks)
}

/// Put the rides in the library as an earlier, cut-short sync left them, then
/// hand over the files of each.
fn rides_holding_file_tracks() {
    crate::with_persistent_engine(|e| {
        for n in 0..FILE_RIDES {
            let id = file_ride_id(n);
            let local = file_ride_start(n).and_utc().timestamp();
            e.store_synced_activity_bodies(
                "i1",
                &[(
                    id.clone(),
                    local,
                    format!("{{\"id\":\"{id}\",\"type\":\"Ride\"}}"),
                )],
                std::slice::from_ref(&id),
                vec![crate::ActivityMetrics {
                    activity_id: id.clone(),
                    date: local,
                    sport_type: "Ride".to_string(),
                    ..Default::default()
                }],
            )
            .unwrap();
        }
    })
    .expect("engine");
    let dir = tempfile::TempDir::new().unwrap();
    for n in 0..FILE_RIDES {
        std::fs::write(dir.path().join(format!("ride-{n:02}.fit")), file_of_ride(n)).unwrap();
    }
    let progress = crate::net::import::import_with(
        crate::persistence::engine_install(),
        dir.path(),
        &std::sync::atomic::AtomicBool::new(false),
        |_| {},
    )
    .expect("the walk finished");
    assert_eq!(
        progress.already_stored,
        u32::try_from(FILE_RIDES).unwrap(),
        "{progress:#?}"
    );
}

/// Run the first sync of an athlete who has signed in, which connects the
/// intervals.icu source the stored rides are held under.
fn run_first_sync(server: &MockServer) {
    crate::persistence::with_persistent_engine(|e| e.sign_in_for_test("i1").unwrap()).unwrap();
    let svc = SyncService::new();
    svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
    assert!(svc.try_begin());
    crate::runtime::block_on(perform_sync(
        &svc,
        crate::persistence::engine_install(),
        transport_to(server.base_url()),
        "i1".into(),
        false,
    ));
}

fn requests_to(server: &MockServer, mocks: &[usize]) -> usize {
    mocks
        .iter()
        .map(|id| httpmock::Mock::new(*id, server).calls())
        .sum()
}

/// Scenario: twenty rides each hold the track of an imported file, then the
/// first sync runs, and the server's interval bodies end at the file's record
/// count.
///
/// Expected behaviour: the sync asks for no streams, since every ride's track
/// is already the file's.
#[test]
fn a_first_sync_of_rides_with_matching_file_tracks_asks_for_no_streams() {
    let _serial = crate::test_globals::serial_global_state();
    let _engine = crate::test_globals::init_global_engine("sync_file_tracks_matching.db");
    let (server, streams) = upstream_of_file_rides(|_| FILE_RECORDS);
    rides_holding_file_tracks();

    run_first_sync(&server);

    assert_eq!(requests_to(&server, &streams), 0);
    assert_eq!(owed_tracks(), Vec::<String>::new());
}

/// Scenario: the same twenty rides, but the server's intervals of one end a
/// record past its file, a ride among the five newest, whose bodies the first-use step
/// fetches.
///
/// Expected behaviour: the sync asks for the streams of that ride once and of no other,
/// and no track is owed afterwards.
#[test]
fn a_first_sync_asks_for_the_streams_only_of_a_ride_whose_file_does_not_match() {
    let _serial = crate::test_globals::serial_global_state();
    let _engine = crate::test_globals::init_global_engine("sync_file_tracks_one_off.db");
    let (server, streams) =
        upstream_of_file_rides(|n| FILE_RECORDS + u32::from(n == FILE_RIDES - 1));
    rides_holding_file_tracks();

    run_first_sync(&server);

    assert_eq!(requests_to(&server, &streams), 1);
    assert_eq!(owed_tracks(), Vec::<String>::new());
}

/// The id the 0.4.1 fixture library is signed in under.
const UPGRADED_ATHLETE: &str = "i900100";

/// Every request a routine sync of the 0.4.1 library made, by endpoint.
#[derive(Debug, PartialEq)]
struct RequestCounts {
    profile: usize,
    sport_settings: usize,
    fitness_events: usize,
    wellness: usize,
    census: usize,
    listing: usize,
    calendar: usize,
    power_curves: usize,
    pace_curves: usize,
    bodies: usize,
    details: usize,
    intervals: usize,
    streams: usize,
    unlisted: usize,
}

/// Open the library as 0.4.1 left it and run one routine sync over a server
/// that answers every endpoint with what the library already holds.
fn routine_sync_of_upgraded_library() -> RequestCounts {
    let _serial = crate::test_globals::serial_global_state();
    let tmp = tempfile::TempDir::new().unwrap();
    let path = tmp.path().join("library.db");
    rusqlite::Connection::open(&path)
        .unwrap()
        .execute_batch(include_str!("../../../../tests/fixtures/v79_library.sql"))
        .unwrap();
    assert!(
        crate::persistence::persistent_engine_ffi::persistent_engine_init_without_owed_work(
            path.to_string_lossy().into_owned()
        )
    );
    crate::persistence::with_persistent_engine(|e| e.sign_in_for_test(UPGRADED_ATHLETE).unwrap())
        .unwrap();

    let held = |id: &str, kind: &str, day: &str| {
        json!({"id": id, "name": id, "type": kind, "start_date_local": format!("{day}T08:00:00"),
               "created": format!("{day}T09:00:00Z"), "icu_sync_date": format!("{day}T09:00:00Z"),
               "stream_types": ["time", "latlng"], "distance": 21000.0,
               "moving_time": 3600, "elapsed_time": 3700})
    };
    let rides = json!([
        held("lib-ride-1", "Ride", "2025-10-20"),
        held("lib-ride-2", "Ride", "2025-10-21"),
        held("lib-ride-3", "Ride", "2025-10-22"),
        held("lib-run-1", "Run", "2025-10-23"),
    ]);
    let server = MockServer::start();
    let athlete = format!("/athlete/{UPGRADED_ATHLETE}");
    let mut answer = |path: String, census_only: bool, body: serde_json::Value| {
        server
            .mock(|when, then| {
                let when = when.method(GET).path(path);
                if census_only {
                    when.query_param("oldest", "2000-01-01");
                }
                then.status(200).json_body(body);
            })
            .id
    };
    let profile = answer(
        athlete.clone(),
        false,
        json!({"id": UPGRADED_ATHLETE, "name": "Ada"}),
    );
    let sport_settings = answer(format!("{athlete}/sport-settings"), false, json!([]));
    let fitness_events = answer(format!("{athlete}/fitness-model-events"), false, json!([]));
    let wellness = answer(format!("{athlete}/wellness"), false, json!([]));
    let census = answer(format!("{athlete}/activities"), true, rides.clone());
    let listing = answer(format!("{athlete}/activities"), false, rides);
    let calendar = answer(
        format!("{athlete}/events"),
        false,
        json!([{"id": "lib-event-1", "category": "WORKOUT", "type": "Ride",
                "name": "Hill repeats", "start_date_local": "2025-10-27T00:00:00",
                "moving_time": 3600, "icu_training_load": 55}]),
    );
    let power_curves = answer(format!("{athlete}/power-curves.json"), false, curve_body());
    let pace_curves = answer(format!("{athlete}/pace-curves.json"), false, curve_body());
    let bodies = server
        .mock(|when, then| {
            when.method(GET)
                .path_includes(format!("{athlete}/activities/"));
            then.status(200).json_body(json!([]));
        })
        .id;
    let ride_ids = ["lib-ride-1", "lib-ride-2", "lib-ride-3", "lib-run-1"];
    let details: Vec<usize> = ride_ids
        .iter()
        .map(|id| {
            answer(
                format!("/activity/{id}"),
                false,
                json!({"id": id, "icu_athlete_id": UPGRADED_ATHLETE}),
            )
        })
        .collect();
    let intervals: Vec<usize> = ride_ids
        .iter()
        .map(|id| {
            answer(
                format!("/activity/{id}/intervals"),
                false,
                json!({"id": id, "icu_intervals": [], "icu_groups": []}),
            )
        })
        .collect();
    let streams = server
        .mock(|when, then| {
            when.method(GET).path_includes("/streams");
            then.status(200).json_body(json!([]));
        })
        .id;
    let unlisted = server
        .mock(|when, then| {
            when.any_request();
            then.status(404);
        })
        .id;

    let svc = SyncService::new();
    svc.set_credentials(AuthKind::ApiKey, "secret".into(), UPGRADED_ATHLETE.into());
    assert!(svc.try_begin());
    crate::runtime::block_on(perform_sync(
        &svc,
        crate::persistence::engine_install(),
        transport_to(server.base_url()),
        UPGRADED_ATHLETE.into(),
        false,
    ));
    let calls = |id| requests_to(&server, &[id]);
    RequestCounts {
        profile: calls(profile),
        sport_settings: calls(sport_settings),
        fitness_events: calls(fitness_events),
        wellness: calls(wellness),
        census: calls(census),
        listing: calls(listing),
        calendar: calls(calendar),
        power_curves: calls(power_curves),
        pace_curves: calls(pace_curves),
        bodies: calls(bodies),
        details: requests_to(&server, &details),
        intervals: requests_to(&server, &intervals),
        streams: calls(streams),
        unlisted: calls(unlisted),
    }
}

/// Scenario: the 0.4.1 library holds four rides and a planned workout, and the
/// server holds the same.
///
/// Expected behaviour: one request each for the profile, the sport settings,
/// the fitness events, the wellness and the census, the calendar's routine
/// window and its index of all time, two listings, one bulk body read, one
/// detail and one interval read for each ride, and no curve, no streams and
/// no other request.
#[test]
fn a_routine_sync_of_the_upgraded_library_asks_the_listed_endpoints() {
    assert_eq!(
        routine_sync_of_upgraded_library(),
        RequestCounts {
            profile: 1,
            sport_settings: 1,
            fitness_events: 1,
            wellness: 1,
            census: 1,
            listing: 2,
            calendar: 2,
            power_curves: 0,
            pace_curves: 0,
            bodies: 1,
            details: 4,
            intervals: 4,
            streams: 0,
            unlisted: 0,
        }
    );
}

/// The rides the library still owes a track, which the front end's track run
/// goes on to download.
fn owed_tracks() -> Vec<String> {
    let mut ids: Vec<String> =
        crate::with_persistent_engine(|e| e.gps_fetch_candidates("i1", "2000-01-01", "2100-01-01"))
            .expect("engine")
            .into_iter()
            .map(|c| c.activity_id)
            .collect();
    ids.sort();
    ids
}
