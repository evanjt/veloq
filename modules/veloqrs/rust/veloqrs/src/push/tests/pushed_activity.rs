//! A pushed activity lands the way a sync would have landed it.
//!
//! The push fetches the detail, the detail streams and the intervals, and marks
//! the census row at the version the detail body names. The sync behind it then
//! owes nothing for that activity, and the library it leaves is the one the sync
//! alone would have written.

use super::*;
use crate::net::sync::{DETAIL_STREAM_TYPES_KEY, ready_newest_activities};
use crate::test_globals::serial_global_state;
use httpmock::prelude::*;
use serde_json::{Value, json};

const ATHLETE: &str = "i1";
const START: &str = "2026-09-17T07:30:00";

/// One invented activity as the server would answer for it: the detail body,
/// the list row, the streams and the intervals. `None` is a 404.
struct Shape {
    label: &'static str,
    id: &'static str,
    sport: &'static str,
    stream_types: Vec<&'static str>,
    streams: Option<Value>,
    intervals: Option<Value>,
}

fn coords(n: usize) -> (Vec<Value>, Vec<Value>) {
    let lat = (0..n).map(|i| json!(46.2 + i as f64 * 0.0005)).collect();
    let lng = (0..n).map(|i| json!(7.35 + i as f64 * 0.0005)).collect();
    (lat, lng)
}

fn series(kind: &str, n: usize, base: f64) -> Value {
    json!({"type": kind, "data": (0..n).map(|i| base + i as f64).collect::<Vec<_>>()})
}

fn track_streams(n: usize, extra: &[&str]) -> Value {
    let (lat, lng) = coords(n);
    let mut out = vec![
        series("time", n, 0.0),
        json!({"type": "latlng", "data": lat, "data2": lng}),
        series("altitude", n, 400.0),
        series("distance", n, 0.0),
    ];
    for kind in extra {
        out.push(series(kind, n, 120.0));
    }
    Value::Array(out)
}

fn some_intervals() -> Value {
    json!({"icu_intervals": [{"id": 1, "start_index": 0, "end_index": 10, "type": "WORK"}],
           "icu_groups": []})
}

fn no_intervals() -> Value {
    json!({"icu_intervals": [], "icu_groups": []})
}

fn shapes() -> Vec<Shape> {
    vec![
        Shape {
            label: "a ride with power",
            id: "i701",
            sport: "Ride",
            stream_types: vec![
                "time",
                "latlng",
                "altitude",
                "distance",
                "watts",
                "heartrate",
            ],
            streams: Some(track_streams(30, &["watts", "heartrate"])),
            intervals: Some(some_intervals()),
        },
        Shape {
            label: "a run with a graded pace",
            id: "i702",
            sport: "Run",
            stream_types: vec!["time", "latlng", "altitude", "distance", "ga_velocity"],
            streams: Some(track_streams(25, &["ga_velocity"])),
            intervals: Some(some_intervals()),
        },
        Shape {
            label: "a pool swim with no track",
            id: "i703",
            sport: "Swim",
            stream_types: vec!["time", "distance", "heartrate"],
            streams: Some(json!([
                series("time", 12, 0.0),
                series("distance", 12, 0.0),
                series("heartrate", 12, 110.0)
            ])),
            intervals: Some(no_intervals()),
        },
        Shape {
            label: "a manual entry with no series",
            id: "i704",
            sport: "WeightTraining",
            stream_types: vec![],
            streams: Some(json!([])),
            intervals: Some(no_intervals()),
        },
        Shape {
            label: "a stub the server holds no data behind",
            id: "i705",
            sport: "Ride",
            stream_types: vec![],
            streams: None,
            intervals: None,
        },
        Shape {
            label: "a ride with no intervals",
            id: "i706",
            sport: "Ride",
            stream_types: vec!["time", "latlng", "altitude", "distance"],
            streams: Some(track_streams(20, &[])),
            intervals: Some(no_intervals()),
        },
    ]
}

fn detail_body(shape: &Shape, sync_date: &str) -> String {
    detail_body_moving(shape, sync_date, 3600)
}

fn detail_body_moving(shape: &Shape, sync_date: &str, moving_time: u32) -> String {
    detail_body_started(shape, sync_date, moving_time, START)
}

fn detail_body_started(shape: &Shape, sync_date: &str, moving_time: u32, start: &str) -> String {
    json!({
        "id": shape.id,
        "icu_athlete_id": ATHLETE,
        "name": format!("{} at {sync_date}", shape.label),
        "type": shape.sport,
        "start_date_local": start,
        "created": "2026-09-17T09:00:00Z",
        "icu_sync_date": sync_date,
        "moving_time": moving_time,
        "elapsed_time": 3700,
        "distance": 30000.5,
        "stream_types": shape.stream_types,
    })
    .to_string()
}

/// The row a list page carries for the same activity: every field the metrics
/// row reads, since a window sync asks with the stats, and no athlete id, so
/// the body store reads it as a summary rather than a detail.
fn list_body(shape: &Shape, sync_date: &str) -> String {
    json!({
        "id": shape.id,
        "name": format!("{} at {sync_date}", shape.label),
        "type": shape.sport,
        "start_date_local": START,
        "icu_sync_date": sync_date,
        "moving_time": 3600,
        "elapsed_time": 3700,
        "distance": 30000.5,
        "stream_types": shape.stream_types,
    })
    .to_string()
}

fn census_entry(shape: &Shape, sync_date: &str) -> crate::net::types::ActivityCensusEntry {
    let record: crate::net::intervals::wire::ActivityRecord =
        serde_json::from_str(&detail_body(shape, sync_date)).expect("the body");
    crate::net::types::ActivityCensusEntry::from(&record)
}

fn serve<'a>(server: &'a MockServer, shape: &Shape, sync_date: &str) -> Vec<httpmock::Mock<'a>> {
    serve_moving(server, shape, sync_date, 3600)
}

fn serve_moving<'a>(
    server: &'a MockServer,
    shape: &Shape,
    sync_date: &str,
    moving_time: u32,
) -> Vec<httpmock::Mock<'a>> {
    serve_started(server, shape, sync_date, moving_time, START)
}

fn serve_started<'a>(
    server: &'a MockServer,
    shape: &Shape,
    sync_date: &str,
    moving_time: u32,
    start: &str,
) -> Vec<httpmock::Mock<'a>> {
    let detail = detail_body_started(shape, sync_date, moving_time, start);
    let mut mocks = vec![server.mock(|when, then| {
        when.method(GET).path(format!("/activity/{}", shape.id));
        then.status(200).body(detail.clone());
    })];
    mocks.push(server.mock(|when, then| {
        when.method(GET)
            .path(format!("/activity/{}/streams.json", shape.id));
        match &shape.streams {
            Some(body) => then.status(200).body(body.to_string()),
            None => then.status(404),
        };
    }));
    mocks.push(server.mock(|when, then| {
        when.method(GET)
            .path(format!("/activity/{}/intervals", shape.id));
        match &shape.intervals {
            Some(body) => then.status(200).body(body.to_string()),
            None => then.status(404),
        };
    }));
    // The bulk request carries nothing here, so every body is asked singly,
    // which is the path the push takes.
    mocks.push(server.mock(|when, then| {
        when.method(GET)
            .path(format!("/athlete/{ATHLETE}/activities/{}", shape.id));
        then.status(200)
            .header("content-type", "application/json")
            .body("[]");
    }));
    mocks
}

fn transport_to(server: &MockServer) -> crate::net::transport::Transport {
    let governor = std::sync::Arc::new(crate::net::governor::Governor::new(
        1000,
        Box::new(crate::net::governor::NoopPolicy),
    ));
    crate::net::transport::Transport::with_governor(
        server.base_url(),
        crate::net::governor::AuthMethod::ApiKey("k"),
        governor,
    )
    .expect("transport")
}

fn signed_in_library(file: &str) -> tempfile::TempDir {
    let tmp = crate::test_globals::init_global_engine(file);
    crate::persistence::with_persistent_engine(|engine| {
        engine.sign_in_for_test(ATHLETE).expect("the owner");
    })
    .expect("the engine");
    crate::net::sync::clear_test_credentials();
    crate::net::sync::set_credentials_from_native("api_key", "key", ATHLETE).expect("credential");
    tmp
}

fn push(id: &str) {
    let run = activity_push_run(
        crate::persistence::engine_install(),
        id,
        ATHLETE,
        &test_gate(false, false),
        test_now(),
    )
    .expect("the push ran");
    assert!(run.is_some(), "the push wrote to the library it started in");
}

fn ready_pass(server: &MockServer) {
    crate::runtime::block_on(ready_newest_activities(
        crate::persistence::engine_install(),
        &crate::net::intervals::IntervalsSession::new(transport_to(server), ATHLETE),
        &|| false,
    ))
    .expect("the ready pass");
}

fn record_census(entries: Vec<crate::net::types::ActivityCensusEntry>) {
    crate::persistence::with_persistent_engine(move |engine| {
        engine
            .record_activity_census(ATHLETE, &entries)
            .expect("the census");
    })
    .expect("the engine");
}

fn store_list_page(shape: &Shape, sync_date: &str) {
    let raw = list_body(shape, sync_date);
    let record: crate::net::intervals::wire::ActivityRecord =
        serde_json::from_str(&raw).expect("the row");
    let date = crate::net::sync::start_date_to_timestamp(Some(START)).expect("a date");
    let metrics = vec![crate::net::intervals::activity_metrics_row(record, date)];
    let id = shape.id.to_string();
    crate::persistence::with_persistent_engine(move |engine| {
        engine
            .store_synced_activity_bodies(ATHLETE, &[(id.clone(), date, raw)], &[id], metrics)
            .expect("the list page");
    })
    .expect("the engine");
}

fn stored_detail(id: &str) -> Option<String> {
    crate::persistence::with_persistent_engine(|engine| engine.get_activity_body(id))
        .expect("the engine")
}

fn stored_streams(id: &str) -> Option<String> {
    crate::persistence::with_persistent_engine(|engine| {
        engine.get_stream_body(id, DETAIL_STREAM_TYPES_KEY)
    })
    .expect("the engine")
    .expect("the read")
}

fn stored_intervals(id: &str) -> Option<String> {
    crate::persistence::with_persistent_engine(|engine| engine.get_interval_body(id))
        .expect("the engine")
        .expect("the read")
}

/// One stored row, as column name and value.
type Row = Vec<(String, String)>;

/// The census rows, as the version upstream names and the version fetched.
fn census_versions() -> Vec<(String, Option<String>, Option<String>)> {
    crate::persistence::with_persistent_engine(|engine| {
        let mut stmt = engine
            .db
            .prepare(
                "SELECT intervals_id, icu_sync_date, fetched_sync_date FROM activity_census
                 WHERE athlete_id = ?1 ORDER BY intervals_id",
            )
            .expect("the read");
        stmt.query_map([ATHLETE], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .expect("the rows")
            .collect::<Result<Vec<_>, _>>()
            .expect("the collect")
    })
    .expect("the engine")
}

/// Every row the library holds for one activity in the tables a detail screen
/// and the next sync read, with the columns that carry a wall-clock stamp left
/// out, since two runs a second apart write different ones.
fn library_rows(id: &str) -> Vec<(String, Vec<Row>)> {
    const TABLES: [(&str, &str); 9] = [
        ("activity_bodies", "activity_id"),
        ("activity_metrics", "activity_id"),
        ("stream_bodies", "activity_id"),
        ("interval_bodies", "activity_id"),
        ("gps_tracks", "activity_id"),
        ("time_streams", "activity_id"),
        ("activity_streams", "activity_id"),
        ("activities", "id"),
        ("activity_census", "intervals_id"),
    ];
    const STAMPS: [&str; 4] = ["updated_at", "created_at", "census_at", "fetched_at"];
    crate::persistence::with_persistent_engine(|engine| {
        TABLES
            .iter()
            .map(|(table, key)| {
                let mut stmt = engine
                    .db
                    .prepare(&format!(
                        "SELECT * FROM {table} WHERE {key} = ?1 ORDER BY 2"
                    ))
                    .expect("the read");
                let names: Vec<String> = stmt.column_names().map(str::to_string).collect();
                let rows = stmt
                    .query_map([id], |row| {
                        let mut out = Vec::new();
                        for (i, name) in names.iter().enumerate() {
                            if STAMPS.contains(&name.as_str()) {
                                continue;
                            }
                            let value: rusqlite::types::Value = row.get(i)?;
                            out.push((name.clone(), format!("{value:?}")));
                        }
                        Ok(out)
                    })
                    .expect("the rows")
                    .collect::<Result<Vec<_>, _>>()
                    .expect("the collect");
                (table.to_string(), rows)
            })
            .collect()
    })
    .expect("the engine")
}

/// Scenario: a push lands for an activity the census has never named, and the
/// sync runs behind it.
///
/// Expected behaviour: the newest-activities pass asks the server for nothing,
/// since the push already stored the detail, the detail streams and the
/// intervals.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_pushed_activity_leaves_the_ready_pass_nothing_to_fetch() {
    let _guard = serial_global_state();
    let _tmp = signed_in_library("pushed-ready.db");
    let server = MockServer::start();
    let _base = crate::net::sync::test_base_url(server.base_url());
    let shape = &shapes()[0];
    let _served = serve(&server, shape, "2026-09-17T09:05:00Z");

    push(shape.id);

    let quiet = MockServer::start();
    let anything = quiet.mock(|when, then| {
        when.any_request();
        then.status(500);
    });
    ready_pass(&quiet);
    assert_eq!(
        anything.calls(),
        0,
        "the sync asked for what the push stored"
    );
    crate::net::sync::clear_test_credentials();
}

/// Scenario: the sync's list page reaches a day holding a pushed activity.
///
/// Expected behaviour: the detail body the push stored stays, rather than
/// being replaced with the summary and fetched again. A later census naming a
/// moved version makes it owed once more, and the list page then replaces it.
#[test]
fn a_list_page_keeps_a_pushed_detail_until_the_census_names_a_moved_version() {
    let _guard = serial_global_state();
    let _tmp = signed_in_library("pushed-list.db");
    let shape = &shapes()[0];
    let pushed = detail_body(shape, "2026-09-17T09:05:00Z");
    crate::persistence::with_persistent_engine(|engine| {
        record_activity_detail(engine, shape.id, &pushed)
    })
    .expect("the engine")
    .expect("the record");

    store_list_page(shape, "2026-09-17T09:05:00Z");
    assert_eq!(stored_detail(shape.id).as_deref(), Some(pushed.as_str()));

    record_census(vec![census_entry(shape, "2026-09-18T10:00:00Z")]);
    let days =
        crate::persistence::with_persistent_engine(|engine| engine.fetched_activity_days(ATHLETE))
            .expect("the engine")
            .expect("the days");
    assert_eq!(
        days,
        vec![("2026-09-17".to_string(), shape.id.to_string(), true)],
        "a moved version is owed again"
    );
    store_list_page(shape, "2026-09-18T10:00:00Z");
    assert_eq!(
        stored_detail(shape.id),
        Some(list_body(shape, "2026-09-18T10:00:00Z")),
        "the summary replaces a detail the census says is stale"
    );
    crate::net::sync::clear_test_credentials();
}

/// Scenario: a detail body with no `icu_sync_date` says nothing about the
/// version it is.
///
/// Expected behaviour: no census row is written for it, so the sync still owes
/// it rather than trusting a version nobody named.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_detail_with_no_version_marks_no_census_row() {
    let _guard = serial_global_state();
    let _tmp = signed_in_library("pushed-unversioned.db");
    let body = json!({"id": "i707", "icu_athlete_id": ATHLETE, "type": "Ride",
                      "start_date_local": START})
    .to_string();

    crate::persistence::with_persistent_engine(|engine| {
        record_activity_detail(engine, "i707", &body)
    })
    .expect("the engine")
    .expect("the record");

    assert_eq!(census_versions(), vec![]);
    crate::net::sync::clear_test_credentials();
}

/// Scenario: the analysed push arrives after the uploaded one, and the
/// analysis moved `icu_sync_date` and changed the series and the intervals.
///
/// Expected behaviour: the stored detail, streams and intervals are the later
/// ones, and the census row names the later version as fetched. The same push
/// delivered twice asks for nothing the second time but the detail.
#[test]
fn an_analysed_push_after_the_upload_replaces_what_the_upload_stored() {
    let _guard = serial_global_state();
    let _tmp = signed_in_library("pushed-twice.db");
    let server = MockServer::start();
    let _base = crate::net::sync::test_base_url(server.base_url());
    let uploaded = &shapes()[0];
    let analysed = Shape {
        streams: Some(track_streams(30, &["watts", "heartrate", "w_bal"])),
        intervals: Some(json!({"icu_intervals": [
            {"id": 1, "start_index": 0, "end_index": 10, "type": "WORK"},
            {"id": 2, "start_index": 11, "end_index": 29, "type": "RECOVERY"}],
            "icu_groups": []})),
        stream_types: vec![
            "time",
            "latlng",
            "altitude",
            "distance",
            "watts",
            "heartrate",
            "w_bal",
        ],
        ..shapes().remove(0)
    };

    let served = serve(&server, uploaded, "2026-09-17T09:05:00Z");
    push(uploaded.id);
    for mut mock in served {
        mock.delete();
    }
    let served = serve(&server, &analysed, "2026-09-17T09:06:00Z");
    push(analysed.id);

    assert_eq!(
        stored_detail(analysed.id),
        Some(detail_body(&analysed, "2026-09-17T09:06:00Z"))
    );
    assert_eq!(
        stored_streams(analysed.id),
        analysed.streams.as_ref().map(Value::to_string)
    );
    assert_eq!(
        stored_intervals(analysed.id),
        analysed.intervals.as_ref().map(Value::to_string)
    );
    let later = Some("2026-09-17T09:06:00Z".to_string());
    assert_eq!(
        census_versions(),
        vec![(analysed.id.to_string(), later.clone(), later)]
    );

    push(analysed.id);
    assert_eq!(served[0].calls(), 2, "the detail is asked each time");
    assert_eq!(served[1].calls(), 1, "a repeated push asks no streams");
    assert_eq!(served[2].calls(), 1, "a repeated push asks no intervals");
    crate::net::sync::clear_test_credentials();
}

/// Scenario: the same activity reaches one library through a push and then a
/// sync, and another library through the sync alone, across the shapes the
/// server answers with.
///
/// Expected behaviour: the two libraries hold the same rows for it, and the
/// sync behind the push asks the server for nothing.
#[test]
fn a_push_then_a_sync_leaves_the_library_the_sync_alone_would() {
    let _guard = serial_global_state();
    let version = "2026-09-17T09:05:00Z";
    for shape in shapes() {
        let pushed = {
            let _tmp = signed_in_library("pushed-path.db");
            let server = MockServer::start();
            let _base = crate::net::sync::test_base_url(server.base_url());
            let _served = serve(&server, &shape, version);
            push(shape.id);

            let quiet = MockServer::start();
            let anything = quiet.mock(|when, then| {
                when.any_request();
                then.status(500);
            });
            record_census(vec![census_entry(&shape, version)]);
            store_list_page(&shape, version);
            ready_pass(&quiet);
            assert_eq!(anything.calls(), 0, "{}: the sync asked again", shape.label);
            library_rows(shape.id)
        };
        let synced = {
            let _tmp = signed_in_library("synced-path.db");
            let server = MockServer::start();
            let _served = serve(&server, &shape, version);
            record_census(vec![census_entry(&shape, version)]);
            store_list_page(&shape, version);
            ready_pass(&server);
            library_rows(shape.id)
        };
        for ((table, by_push), (_, by_sync)) in pushed.iter().zip(&synced) {
            assert_eq!(by_push, by_sync, "{}: {table}", shape.label);
        }
    }
    crate::net::sync::clear_test_credentials();
}

/// How many times the feed's channel was announced to `recorder`.
fn activities_announced(recorder: &crate::observer::recorder::Recorder) -> usize {
    recorder
        .events()
        .iter()
        .filter(|event| *event == "activities_stored")
        .count()
}

/// Scenario: the app is alive when the push runs in its process, so the feed
/// already read its list before the ride existed.
///
/// Expected behaviour: the push announces the stored ride on the feed's
/// channel, as a sync does once its rows are committed, so the list reads it
/// again rather than waiting for the next sync.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_stored_push_tells_the_feed_its_list_changed() {
    use crate::observer::{recorder::Recorder, set_observer};

    let _guard = serial_global_state();
    let _tmp = signed_in_library("pushed-announced.db");
    let server = MockServer::start();
    let _base = crate::net::sync::test_base_url(server.base_url());
    let shape = &shapes()[0];
    let _served = serve(&server, shape, "2026-09-17T09:05:00Z");
    let recorder = Recorder::new();
    set_observer(Some(recorder.clone()));

    push(shape.id);

    set_observer(None);
    let events = recorder.events();
    assert_eq!(activities_announced(&recorder), 1, "{events:?}");
    let told = events
        .iter()
        .position(|event| event == "activities_stored")
        .expect("the feed was told");
    let last_store = events
        .iter()
        .rposition(|event| {
            ["body_stored:", "gps_track_stored:", "time_streams_stored:"]
                .iter()
                .any(|kind| event.starts_with(kind))
        })
        .expect("the ride's bodies were stored");
    assert!(
        told > last_store,
        "the feed was told before the ride's bodies and index landed: {events:?}"
    );
    crate::net::sync::clear_test_credentials();
}

/// Scenario: the library changed owner under the push, so nothing of the ride
/// was written.
///
/// Expected behaviour: the feed is not told anything landed.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_dropped_push_tells_the_feed_nothing() {
    use crate::observer::{recorder::Recorder, set_observer};

    let _guard = serial_global_state();
    let _tmp = signed_in_library("pushed-dropped.db");
    crate::persistence::with_persistent_engine(|engine| {
        engine.sign_in_for_test("i7").expect("another owner");
    })
    .expect("the engine");
    let server = MockServer::start();
    let _base = crate::net::sync::test_base_url(server.base_url());
    let shape = &shapes()[0];
    let _served = serve(&server, shape, "2026-09-17T09:05:00Z");
    let recorder = Recorder::new();
    set_observer(Some(recorder.clone()));

    let run = activity_push_run(
        crate::persistence::engine_install(),
        shape.id,
        ATHLETE,
        &test_gate(false, false),
        test_now(),
    )
    .expect("the push ran");

    set_observer(None);
    assert!(
        run.is_none(),
        "the push wrote into another athlete's library"
    );
    assert_eq!(
        activities_announced(&recorder),
        0,
        "{:?}",
        recorder.events()
    );
    crate::net::sync::clear_test_credentials();
}

/// Scenario: the athlete turned notifications off, so the push stops at the
/// gate and fetches nothing.
///
/// Expected behaviour: the feed is not told anything landed.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_gated_push_tells_the_feed_nothing() {
    use crate::observer::{recorder::Recorder, set_observer};

    let _guard = serial_global_state();
    let _tmp = signed_in_library("pushed-gated.db");
    let server = MockServer::start();
    let _base = crate::net::sync::test_base_url(server.base_url());
    let shape = &shapes()[0];
    let served = serve(&server, shape, "2026-09-17T09:05:00Z");
    let recorder = Recorder::new();
    set_observer(Some(recorder.clone()));

    let answer = activity_push_json_at(shape.id, ATHLETE, test_now()).expect("the push ran");

    set_observer(None);
    assert!(answer.is_none(), "a gated push answered {answer:?}");
    assert_eq!(served[0].calls(), 0, "a gated push fetched the detail");
    assert_eq!(
        activities_announced(&recorder),
        0,
        "{:?}",
        recorder.events()
    );
    crate::net::sync::clear_test_credentials();
}

/// Turn the athlete's notifications on, which the default row leaves off.
fn notifications_on() {
    crate::persistence::with_persistent_engine(|engine| {
        engine
            .set_setting("veloq-notification-preferences", r#"{"enabled":true}"#)
            .expect("the write");
    })
    .expect("the engine");
}

/// The outcome of the newest run the push recorded for `id`.
fn last_run_outcome(id: &str) -> Option<String> {
    crate::persistence::with_persistent_engine(|engine| {
        engine
            .db
            .query_row(
                "SELECT outcome FROM push_runs WHERE activity_id = ?1 ORDER BY id DESC LIMIT 1",
                [id],
                |row| row.get(0),
            )
            .ok()
    })
    .expect("the engine")
}

/// Scenario: a webhook arrives for a ride that started thirty days before the
/// push runs, as it would for one file of a bulk upload of old activities.
///
/// Expected behaviour: the ride is stored, and the answer posts nothing. The
/// run is recorded as not news.
#[test]
fn a_push_of_a_ride_older_than_two_days_stores_it_and_posts_nothing() {
    let _guard = serial_global_state();
    let _tmp = signed_in_library("pushed-old.db");
    notifications_on();
    let server = MockServer::start();
    let _base = crate::net::sync::test_base_url(server.base_url());
    let shape = &shapes()[0];
    let _served = serve_started(
        &server,
        shape,
        "2026-08-19T12:05:00Z",
        3600,
        "2026-08-19T12:00:00",
    );

    let answer = activity_push_json_at(shape.id, ATHLETE, test_now()).expect("the push ran");

    assert_eq!(answer, None, "a ride thirty days old was announced");
    assert!(stored_detail(shape.id).is_some(), "the ride was not stored");
    assert_eq!(last_run_outcome(shape.id).as_deref(), Some("not-news"));
    crate::net::sync::clear_test_credentials();
}

/// Scenario: a ride that started 47 hours before the push runs, inside the
/// window a ride is still news for.
///
/// Expected behaviour: the push answers with an entry.
#[test]
fn a_ride_47_hours_old_is_still_announced() {
    let _guard = serial_global_state();
    let _tmp = signed_in_library("pushed-47h.db");
    notifications_on();
    let server = MockServer::start();
    let _base = crate::net::sync::test_base_url(server.base_url());
    let shape = &shapes()[0];
    let _served = serve_started(
        &server,
        shape,
        "2026-09-18T11:05:00Z",
        3600,
        "2026-09-16T13:00:00",
    );

    let answer = activity_push_json_at(shape.id, ATHLETE, test_now()).expect("the push ran");

    assert!(answer.is_some(), "a ride 47 hours old posted nothing");
    assert_ne!(last_run_outcome(shape.id).as_deref(), Some("not-news"));
    crate::net::sync::clear_test_credentials();
}

/// The route a ride over `coords(30)` joins: three earlier rides over the same
/// track, grouped and settled, each slower than the ride the test pushes.
fn grouped_route_of_three() {
    earlier_rides_over_the_track(&["i801", "i802", "i803"]);
    crate::persistence::with_persistent_engine(|engine| {
        let groups = engine.get_groups().to_vec();
        assert_eq!(groups.len(), 1, "the earlier rides form one route");
        assert!(!engine.groups_are_dirty());
    })
    .expect("the engine");
}

/// Rides over `coords(30)` stored with their figures, each slower than the
/// ride a test pushes, and no detection run over any of them.
fn earlier_rides_over_the_track(ids: &[&str]) {
    use tracematch::GpsPoint;
    let (lat, lng) = coords(30);
    let track: Vec<GpsPoint> = lat
        .iter()
        .zip(&lng)
        .map(|(la, ln)| GpsPoint::new(la.as_f64().unwrap(), ln.as_f64().unwrap()))
        .collect();
    crate::persistence::with_persistent_engine(|engine| {
        engine
            .set_notification_templates("en-AU", &super::tests::bundle())
            .expect("the bundle");
        let mut rows = Vec::new();
        for (n, id) in ids.iter().enumerate() {
            engine
                .add_activity(id.to_string(), track.clone(), "Ride".to_string())
                .expect("the earlier ride");
            rows.push(crate::ActivityMetrics {
                activity_id: id.to_string(),
                name: format!("Earlier ride {n}"),
                date: 1_757_000_000 + n as i64 * 86_400,
                distance: 30000.5,
                moving_time: 4000 + n as u32 * 100,
                elapsed_time: 4100 + n as u32 * 100,
                elevation_gain: 0.0,
                avg_hr: None,
                avg_power: None,
                sport_type: "Ride".to_string(),
                training_load: None,
                ftp: None,
                power_zone_times: None,
                hr_zone_times: None,
            });
        }
        engine.set_activity_metrics(rows).expect("the metrics");
    })
    .expect("the engine");
}

/// The sections the ladder reads for `activity_id`, by the read it makes.
fn sections_the_ladder_reads(activity_id: &str) -> Vec<crate::sections::Section> {
    crate::persistence::read_pool::with_read_conn(|conn| {
        let names = crate::persistence::sections::named::pooled::overlay_names(conn);
        crate::persistence::sections::queries::pooled::sections_for_activity(
            conn,
            activity_id,
            &names,
        )
    })
    .expect("the engine")
}

/// Scenario: a ride over ground two earlier rides crossed, where no detection
/// run has been since they were stored, so no section covers that ground when
/// the push for the third ride lands.
///
/// Expected behaviour: the push runs section detection for the ride before the
/// ladder reads, so the ride already holds the section the ladder's own read
/// returns, and the run row says detection ran first.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_pushed_third_pass_over_new_ground_holds_its_section_before_the_ladder_reads() {
    let _guard = serial_global_state();
    let _tmp = signed_in_library("pushed-new-section.db");
    earlier_rides_over_the_track(&["i811", "i812"]);
    crate::persistence::with_persistent_engine(|engine| {
        engine
            .set_setting("veloq-notification-preferences", r#"{"enabled":true}"#)
            .expect("the write");
    })
    .expect("the engine");
    assert!(
        sections_the_ladder_reads("i811").is_empty(),
        "a section stood before the push"
    );
    let server = MockServer::start();
    let _base = crate::net::sync::test_base_url(server.base_url());
    let shape = Shape {
        label: "a third ride over new ground",
        id: "i813",
        sport: "Ride",
        stream_types: vec!["time", "latlng", "altitude", "distance"],
        streams: Some(track_streams(30, &[])),
        intervals: Some(no_intervals()),
    };
    let _served = serve(&server, &shape, "2026-09-17T09:05:00Z");

    activity_push_json_at(shape.id, ATHLETE, test_now())
        .expect("an answer")
        .expect("an entry");

    let sections = sections_the_ladder_reads(shape.id);
    assert!(
        !sections.is_empty(),
        "the ride reached the ladder with no section"
    );
    let run = crate::push::runs::recent()
        .into_iter()
        .find(|run| run.activity_id == shape.id)
        .expect("the run row");
    assert_eq!(
        run.detail.as_deref(),
        Some("sections detected first"),
        "{run:?}"
    );
    crate::net::sync::clear_test_credentials();
}

/// Scenario: the push lands where the handler cannot run a detection, as in
/// the iOS extension, so it stores the detail and leaves the rest. The app's
/// own task then readies the ride, which crosses ground two earlier rides
/// crossed and no detection run has seen.
///
/// Expected behaviour: readying the ride starts its section detection, so once
/// that run applies the ride holds the section the ladder reads.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn readying_a_ride_the_extension_stored_detects_its_section() {
    let _guard = serial_global_state();
    let _tmp = signed_in_library("readied-new-section.db");
    earlier_rides_over_the_track(&["i821", "i822"]);
    let server = MockServer::start();
    let _base = crate::net::sync::test_base_url(server.base_url());
    let shape = Shape {
        label: "a third ride the extension stored",
        id: "i823",
        sport: "Ride",
        stream_types: vec!["time", "latlng", "altitude", "distance"],
        streams: Some(track_streams(30, &[])),
        intervals: Some(no_intervals()),
    };
    let sync_date = "2026-09-17T09:05:00Z";
    let _served = serve(&server, &shape, sync_date);
    store_pushed_detail(
        crate::persistence::engine_install(),
        ATHLETE,
        shape.id,
        &detail_body(&shape, sync_date),
        false,
    )
    .expect("the store")
    .expect("the library it started in");
    assert!(
        sections_the_ladder_reads(shape.id).is_empty(),
        "a section stood before the ride was readied"
    );

    let ready = crate::runtime::block_on(
        crate::net::sync::SyncManager { _private: () }.ready_activity_bodies(shape.id.to_string()),
    );
    crate::test_globals::wait_for_detection_workers();

    assert!(ready, "the ride still owes bodies");
    assert!(
        !sections_the_ladder_reads(shape.id).is_empty(),
        "the readied ride holds no section"
    );
    crate::net::sync::clear_test_credentials();
}

/// Scenario: a new ride over a route the athlete has ridden three times,
/// faster than every one of them. The push stores it, indexes it and reads the
/// ladder, and the ride joins the route only when a regroup commits.
///
/// Expected behaviour: the sentence is the route PR, read once the ride's
/// route membership has settled rather than before the regroup that settles
/// it has committed.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_new_ride_faster_than_every_earlier_one_on_its_route_is_announced_as_a_route_pr() {
    let _guard = serial_global_state();
    let _tmp = signed_in_library("pushed-route-pr.db");
    grouped_route_of_three();
    let server = MockServer::start();
    let _base = crate::net::sync::test_base_url(server.base_url());
    let shape = Shape {
        label: "a ride over the route",
        id: "i804",
        sport: "Ride",
        stream_types: vec!["time", "latlng", "altitude", "distance"],
        streams: Some(track_streams(30, &[])),
        intervals: Some(no_intervals()),
    };
    let _served = serve(&server, &shape, "2026-09-17T09:05:00Z");

    let run = activity_push_run(
        crate::persistence::engine_install(),
        shape.id,
        ATHLETE,
        &test_gate(true, false),
        test_now(),
    )
    .expect("the push ran")
    .expect("the library it started in");

    let sentence = run
        .run
        .answer
        .map_err(|quiet| quiet.outcome)
        .expect("a sentence")
        .json(crate::push::runs::Placement::Post);
    assert!(sentence.contains("Route PR"), "{sentence}");
    crate::net::sync::clear_test_credentials();
}

/// Scenario: the uploaded event posts the route PR sentence for a ride at
/// 3600 s over a route of 4000, 4100 and 4200 s. The analysed event then
/// stores the same ride at 4500 s, slower than every earlier ride, so the
/// ladder has nothing to say.
///
/// Expected behaviour: the second answer is the plain entry marked to replace
/// the tray's entry, not a repeat, and the run is recorded with the plain
/// entry so a third run compares against what the tray holds.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_later_run_that_no_longer_supports_the_claim_replaces_the_entry() {
    let _guard = serial_global_state();
    let _tmp = signed_in_library("pushed-claim-withdrawn.db");
    grouped_route_of_three();
    crate::persistence::with_persistent_engine(|engine| {
        engine
            .set_setting("veloq-notification-preferences", r#"{"enabled":true}"#)
            .expect("the write");
    })
    .expect("the engine");
    let server = MockServer::start();
    let _base = crate::net::sync::test_base_url(server.base_url());
    let shape = Shape {
        label: "a ride over the route",
        id: "i804",
        sport: "Ride",
        stream_types: vec!["time", "latlng", "altitude", "distance"],
        streams: Some(track_streams(30, &[])),
        intervals: Some(no_intervals()),
    };
    let read = |json: &str| serde_json::from_str::<Value>(json).expect("json");

    let served = serve_moving(&server, &shape, "2026-09-17T09:05:00Z", 3600);
    let first = activity_push_json_at(shape.id, ATHLETE, test_now())
        .expect("an answer")
        .expect("an entry");
    let first_entry = read(&first);
    crate::push::runs::confirm_push_posted(
        crate::persistence::engine_install(),
        shape.id,
        first_entry["title"].as_str().expect("a title"),
        first_entry["body"].as_str().expect("a body"),
    );
    for mut mock in served {
        mock.delete();
    }
    let _served = serve_moving(&server, &shape, "2026-09-17T09:06:00Z", 4500);
    let second = activity_push_json_at(shape.id, ATHLETE, test_now())
        .expect("an answer")
        .expect("an entry");

    assert!(first.contains("Route PR"), "{first}");
    let claims = crate::persistence::with_persistent_engine(|engine| {
        crate::push::claims::claims_of(&engine.db, shape.id).expect("the read")
    })
    .expect("the engine");
    let route_pr = claims.last().expect("the first run's claim");
    assert_eq!(route_pr.rung, "route_pr");
    assert_eq!(route_pr.settled, Some(true), "the regroup committed");
    let facts: Value = serde_json::from_str(&route_pr.facts).expect("json facts");
    let bucket = &facts["route"]["bucket"];
    assert_eq!(bucket["movingTime"], 3600, "{facts}");
    assert_eq!(bucket["rivalTime"], 4000, "{facts}");
    assert_eq!(bucket["rivalActivityId"], "i801", "{facts}");
    assert_eq!(bucket["attempts"], 4, "{facts}");
    assert!(route_pr.body.contains("(6:40 faster)"), "{}", route_pr.body);
    let second = read(&second);
    assert!(
        !second["title"].as_str().unwrap().contains("PR"),
        "{second}"
    );
    assert_eq!(second["replace"], true, "{second}");
    assert_eq!(second.get("repeat"), None, "{second}");
    crate::push::runs::confirm_push_posted(
        crate::persistence::engine_install(),
        shape.id,
        second["title"].as_str().unwrap(),
        second["body"].as_str().unwrap(),
    );
    let held = crate::persistence::with_persistent_engine(|engine| {
        engine.last_posted_push(shape.id).expect("the read")
    })
    .expect("the engine")
    .expect("a recorded entry");
    assert_eq!(held.1, second["title"].as_str().unwrap());

    let third = read(
        &activity_push_json_at(shape.id, ATHLETE, test_now())
            .expect("an answer")
            .expect("an entry"),
    );
    assert_eq!(third["repeat"], true, "{third}");
    assert_eq!(third.get("replace"), None, "{third}");
    crate::net::sync::clear_test_credentials();
}

/// A library that announces: notifications on and a string bundle pushed.
fn announcing_library(file: &str) -> tempfile::TempDir {
    let tmp = signed_in_library(file);
    crate::persistence::with_persistent_engine(|engine| {
        engine
            .set_setting("veloq-notification-preferences", r#"{"enabled":true}"#)
            .expect("the preferences");
        engine
            .set_notification_templates("en-AU", &super::tests::bundle())
            .expect("the strings");
    })
    .expect("the engine");
    tmp
}

fn table_count(sql: &str) -> i64 {
    crate::persistence::with_persistent_engine(|engine| {
        engine
            .db
            .query_row(sql, [], |row| row.get(0))
            .expect("the count")
    })
    .expect("the engine")
}

fn claimed_by(intervals_id: &str) -> Option<String> {
    crate::persistence::with_persistent_engine(|engine| {
        engine.activity_id_for_intervals_id(intervals_id)
    })
    .expect("the engine")
}

/// Scenario: a watch wrote a ride to the health store and to intervals.icu.
/// The health read stored the session as its own row and announced it, and
/// the app presented the entry. The webhook for the intervals.icu copy then
/// arrives, with the same start, sport and length.
///
/// Expected behaviour: the push is placed through the ride door onto the
/// health row, so the library holds one ride, the intervals.icu id is claimed
/// by that row, and the push withholds the entry the tray already holds.
#[test]
fn a_push_for_a_ride_the_health_store_already_gave_lands_on_that_row_and_alerts_once() {
    use crate::persistence::health_session::{HealthSample, HealthSession, store_session};

    let _guard = serial_global_state();
    let _tmp = announcing_library("pushed-health-twin.db");
    let install = crate::persistence::engine_install();
    let offset = 7_200;
    let start_local = crate::net::sync::start_date_to_timestamp(Some(START)).expect("a date");
    let start_unix = start_local - offset;
    let session = HealthSession {
        record_id: "rec-twin".into(),
        kind: "BIKING".into(),
        start_unix,
        end_unix: Some(start_unix + 3700),
        utc_offset_secs: Some(offset),
        samples: (0..30)
            .map(|i| HealthSample {
                unix: start_unix + i,
                lat: Some(46.2 + i as f64 * 0.0005),
                lon: Some(7.35 + i as f64 * 0.0005),
                altitude: Some(500.0),
                heart_rate: Some(130.0),
                power: None,
                speed: Some(8.0),
                cadence: None,
                distance: Some(i as f64 * 8.0),
            })
            .collect(),
        ..HealthSession::default()
    };
    let health_key = crate::persistence::with_persistent_engine(|engine| {
        match store_session(
            engine,
            crate::persistence::SourceKind::HealthConnect,
            &session,
        )
        .expect("the session")
        {
            crate::persistence::health_session::Stored::Row { key, .. } => key,
            other => panic!("the session was not stored as a row: {other:?}"),
        }
    })
    .expect("the engine");
    let shape = Shape {
        label: "the watch's ride",
        id: "i456",
        sport: "Ride",
        stream_types: vec!["time", "latlng", "altitude", "distance"],
        streams: Some(track_streams(30, &[])),
        intervals: Some(no_intervals()),
    };
    let sync_date = "2026-09-17T09:05:00Z";
    let name = format!("{} at {sync_date}", shape.label);
    assert!(crate::push::announce_pulled_ride(
        install,
        &health_key,
        &name,
        crate::push::Arrival {
            path: crate::push::claims::ClaimPath::HealthRead,
            settled: None,
        }
    ));
    let shown = crate::push::recorded_entry(&health_key).expect("the health entry");
    crate::push::confirm_pulled_ride_posted(install, &health_key, &shown.title, &shown.body);
    let server = MockServer::start();
    let _base = crate::net::sync::test_base_url(server.base_url());
    let _served = serve(&server, &shape, sync_date);

    let answer: Value = serde_json::from_str(
        &activity_push_json_at(shape.id, ATHLETE, test_now())
            .expect("an answer")
            .expect("an entry"),
    )
    .expect("json");

    assert_eq!(
        table_count("SELECT COUNT(*) FROM activities"),
        1,
        "one ride"
    );
    assert_eq!(claimed_by(shape.id).as_deref(), Some(health_key.as_str()));
    assert_eq!(answer["key"], health_key.as_str(), "{answer}");
    assert_eq!(answer["repeat"], true, "{answer}");
    assert_eq!(
        table_count("SELECT COUNT(*) FROM push_runs WHERE posted_title IS NOT NULL"),
        1,
        "the ride alerted once"
    );
    crate::net::sync::clear_test_credentials();
}

/// Scenario: a ride recorded on the phone was uploaded, and the upload's
/// answer linked the intervals.icu id to the recording's own row. The webhook
/// for that id arrives.
///
/// Expected behaviour: the answer names the recording's key, which is the row
/// the body is stored on and the screen a tap opens, not the server's id.
#[test]
fn a_push_for_an_uploaded_recording_names_the_recordings_key() {
    let _guard = serial_global_state();
    let _tmp = announcing_library("pushed-recording-key.db");
    let recording = "local-recording-r1";
    let shape = Shape {
        label: "an uploaded recording",
        id: "i457",
        sport: "Ride",
        stream_types: vec!["time", "latlng", "altitude", "distance"],
        streams: Some(track_streams(30, &[])),
        intervals: Some(no_intervals()),
    };
    let sync_date = "2026-09-17T09:05:00Z";
    let raw = detail_body(&shape, sync_date);
    crate::persistence::with_persistent_engine(|engine| {
        let date = crate::net::sync::start_date_to_timestamp(Some(START)).expect("a date");
        engine
            .db
            .execute(
                "INSERT INTO activity_bodies (activity_id, date, raw) VALUES (?1, ?2, ?3)",
                rusqlite::params![recording, date, raw],
            )
            .expect("the recording's body");
        crate::persistence::ride_sources::link_intervals(&engine.db, recording, shape.id, 1)
            .expect("the upload's link");
    })
    .expect("the engine");
    let server = MockServer::start();
    let _base = crate::net::sync::test_base_url(server.base_url());
    let _served = serve(&server, &shape, sync_date);

    let answer: Value = serde_json::from_str(
        &activity_push_json_at(shape.id, ATHLETE, test_now())
            .expect("an answer")
            .expect("an entry"),
    )
    .expect("json");

    assert_eq!(answer["key"], recording, "{answer}");
    assert_eq!(
        stored_detail(shape.id),
        None,
        "no body under the server's id"
    );
    crate::net::sync::clear_test_credentials();
}

/// The 42-day pace curve body a server would answer with, critical speed in m/s.
fn pace_curve_answer() -> Value {
    json!({"list": [{
        "id": "42d",
        "end_date_local": "2026-09-17T18:30:00",
        "days": 42,
        "paceModels": [{"type": "CS", "criticalSpeed": 4.2, "dPrime": 180, "r2": 0.97}]
    }]})
}

fn pace_snapshots(sport: &str) -> i64 {
    crate::persistence::with_persistent_engine(|engine| {
        engine
            .db
            .query_row(
                "SELECT COUNT(*) FROM pace_history WHERE sport_type = ?1 AND window_days = 42",
                [sport],
                |row| row.get(0),
            )
            .expect("the count")
    })
    .expect("the engine")
}

/// Scenario: a run or a swim is pushed, and the pace curve for its sport has
/// not been fetched yet.
///
/// Expected behaviour: the push asks the 42-day pace curve once and stores its
/// snapshot before the ladder reads. A ride asks no pace curve.
#[test]
fn a_pushed_run_or_swim_stores_the_pace_curve_before_the_ladder() {
    let cases = [("i702", "Run", 1), ("i703", "Swim", 1), ("i701", "Ride", 0)];
    for (id, family, asked) in cases {
        let _guard = serial_global_state();
        let _tmp = signed_in_library("pushed-pace.db");
        notifications_on();
        let server = MockServer::start();
        let _base = crate::net::sync::test_base_url(server.base_url());
        let shape = shapes()
            .into_iter()
            .find(|shape| shape.id == id)
            .expect("the shape");
        let _served = serve_started(
            &server,
            &shape,
            "2026-09-18T11:05:00Z",
            3600,
            "2026-09-18T07:30:00",
        );
        let curve = server.mock(|when, then| {
            when.method(GET)
                .path(format!("/athlete/{ATHLETE}/pace-curves.json"))
                .query_param("type", family)
                .query_param("curves", "42d");
            then.status(200).json_body(pace_curve_answer());
        });

        activity_push_json_at(id, ATHLETE, test_now()).expect("the push ran");

        assert_eq!(curve.calls(), asked, "{family} pace curve requests");
        assert_eq!(pace_snapshots(family), asked as i64, "{family} snapshots");
        crate::net::sync::clear_test_credentials();
    }
}

/// Scenario: a run is pushed for an old ride the ladder will not announce.
///
/// Expected behaviour: no pace curve is fetched for it.
#[test]
fn a_pushed_run_too_old_to_announce_asks_no_pace_curve() {
    let _guard = serial_global_state();
    let _tmp = signed_in_library("pushed-pace-old.db");
    notifications_on();
    let server = MockServer::start();
    let _base = crate::net::sync::test_base_url(server.base_url());
    let shape = &shapes()[1];
    let _served = serve_started(
        &server,
        shape,
        "2026-08-19T12:05:00Z",
        3600,
        "2026-08-19T12:00:00",
    );
    let curve = server.mock(|when, then| {
        when.method(GET)
            .path(format!("/athlete/{ATHLETE}/pace-curves.json"));
        then.status(200).json_body(pace_curve_answer());
    });

    activity_push_json_at(shape.id, ATHLETE, test_now()).expect("the push ran");

    assert_eq!(curve.calls(), 0);
    crate::net::sync::clear_test_credentials();
}
