use super::fetcher::*;
use super::queue::*;
use super::*;
use crate::net::governor::Lane;
use crate::net::governor::{AuthMethod, Governor, NoopPolicy};
use crate::net::transport::Transport;
use crate::net::types::StreamDto;
use httpmock::prelude::*;
use serde_json::json;
use std::sync::Arc;

fn test_run_id(id: u64) -> u64 {
    u64::MAX - 1_000 + id
}

/// Expected behaviour: the download flag is the only thing the GPS poll
/// loop breaks on, so it has to be cleared on every way out of the fetch
/// thread. An unwind used to skip the clear at the tail and strand it.
#[test]
fn a_panicking_fetch_thread_still_clears_the_download_flag() {
    let _serial = crate::test_globals::serial_global_state();
    enqueue_download(test_run_id(1), 3, DownloadPriority::Bulk);
    assert!(get_download_progress().2, "a started download reads active");

    let unwound = std::thread::spawn(|| {
        let _slot = hold_download_slot(test_run_id(1));
        panic!("the fetch thread unwound");
    })
    .join();

    assert!(unwound.is_err(), "the thread has to have panicked");
    assert!(
        !get_download_progress().2,
        "the flag must not survive the unwind"
    );
}

#[test]
fn cancelling_all_downloads_releases_every_queued_run() {
    let _serial = crate::test_globals::serial_global_state();
    enqueue_download(test_run_id(1), 4, DownloadPriority::Bulk);
    let holder = hold_download_slot(test_run_id(1));
    enqueue_download(test_run_id(2), 9, DownloadPriority::Bulk);
    enqueue_download(test_run_id(3), 1, DownloadPriority::Interactive);
    let (released, result) = std::sync::mpsc::channel();
    let waiter = std::thread::spawn(move || {
        let _slot = hold_download_slot(test_run_id(2));
        released.send(download_cancelled(test_run_id(2))).ok();
    });

    cancel_all_downloads();

    assert!(download_cancelled(test_run_id(1)));
    assert!(download_cancelled(test_run_id(3)));
    assert_eq!(
        result.recv_timeout(std::time::Duration::from_secs(2)),
        Ok(true),
        "a queued run must wake before the slot holder leaves"
    );
    waiter.join().expect("queued run");
    drop(holder);
    leave_download_queue(test_run_id(3));
}

fn fetcher_to(base: String) -> ActivityFetcher {
    let gov = Arc::new(Governor::new(1000, Box::new(NoopPolicy)));
    ActivityFetcher::with_transport(
        Transport::with_governor(base, AuthMethod::ApiKey("k"), gov).unwrap(),
    )
}

/// A `streams.json` body: latlng split across data/data2, one series per
/// requested type. `lat`/`lng`/`alt` entries may be JSON null.
fn streams_body(
    lat: serde_json::Value,
    lng: serde_json::Value,
    series: Vec<serde_json::Value>,
) -> serde_json::Value {
    let mut out = vec![json!({"type": "latlng", "data": lat, "data2": lng})];
    out.extend(series);
    json!(out)
}

fn fetch_one(server: &MockServer, id: &str) -> ActivityMapResult {
    let f = fetcher_to(server.base_url());
    crate::runtime::block_on(f.fetch_activity_maps(
        0,
        vec![id.to_string()],
        std::collections::HashSet::new(),
        None,
    ))
    .pop()
    .unwrap()
}

/// The same fetch with this activity inside the retention window, so the
/// request is the wide one.
fn fetch_one_wide(server: &MockServer, id: &str) -> ActivityMapResult {
    let f = fetcher_to(server.base_url());
    crate::runtime::block_on(f.fetch_activity_maps(
        0,
        vec![id.to_string()],
        std::collections::HashSet::from([id.to_string()]),
        None,
    ))
    .pop()
    .unwrap()
}

fn series_named<'a>(r: &'a ActivityMapResult, kind: &str) -> Option<&'a StreamDto> {
    r.streams.iter().find(|s| s.kind == kind)
}

#[test]
fn elevation_follows_the_original_index_of_each_surviving_coordinate() {
    // Nulls at 1 and 3 of a five-sample track. Altitude is full length and
    // distinct per index, so a compaction that shifted it would show.
    let server = MockServer::start();
    server.mock(|when, then| {
        when.method(GET).path("/activity/a1/streams.json");
        then.status(200).json_body(streams_body(
            json!([46.10, null, 46.12, null, 46.14]),
            json!([7.10, null, 7.12, null, 7.14]),
            vec![json!({"type": "altitude",
                            "data": [100.0, 200.0, 300.0, 400.0, 500.0]})],
        ));
    });

    let r = fetch_one(&server, "a1");

    assert_eq!(
        r.latlngs.as_ref().unwrap(),
        &vec![[46.10, 7.10], [46.12, 7.12], [46.14, 7.14]]
    );
    assert_eq!(
        r.elevations.as_ref().unwrap(),
        &vec![Some(100.0), Some(300.0), Some(500.0)]
    );
}

/// Expected behaviour: building the track from streams already decoded
/// gives the same coordinates, elevation, series and clock as parsing
/// their JSON, so a caller holding decoded streams skips the round trip.
#[test]
fn decoded_streams_build_the_same_track_as_their_json() {
    let body = streams_body(
        json!([46.10, 46.11, 46.12]),
        json!([7.10, 7.11, 7.12]),
        vec![
            json!({"type": "time", "data": [0, 1, 2]}),
            json!({"type": "altitude", "data": [100.0, 101.0, 102.0]}),
            json!({"type": "heartrate", "data": [120, 121, 122]}),
        ],
    );
    let raw: Vec<crate::net::types::StreamDto> = serde_json::from_value(body.clone()).unwrap();

    let via_json = track_from_streams_body("a1", body.to_string().as_bytes(), true);
    let direct = track_from_streams("a1", raw, true);

    assert!(direct.success);
    assert_eq!(direct.latlngs, via_json.latlngs);
    assert_eq!(direct.elevations, via_json.elevations);
    assert_eq!(direct.times, via_json.times);
    assert_eq!(
        serde_json::to_string(&direct.streams).unwrap(),
        serde_json::to_string(&via_json.streams).unwrap()
    );
}

#[test]
fn a_track_with_no_altitude_series_still_fetches() {
    let server = MockServer::start();
    server.mock(|when, then| {
        when.method(GET).path("/activity/a1/streams.json");
        then.status(200).json_body(streams_body(
            json!([46.10, 46.11]),
            json!([7.10, 7.11]),
            vec![],
        ));
    });

    let r = fetch_one(&server, "a1");

    assert!(r.success);
    assert_eq!(r.latlngs.as_ref().unwrap().len(), 2);
    assert!(r.elevations.is_none());
}

#[test]
fn altitude_does_not_change_the_point_count() {
    let lat = json!([46.10, null, 46.12, 46.13, null]);
    let lng = json!([7.10, null, 7.12, 7.13, null]);

    let bare = MockServer::start();
    bare.mock(|when, then| {
        when.method(GET).path("/activity/a1/streams.json");
        then.status(200)
            .json_body(streams_body(lat.clone(), lng.clone(), vec![]));
    });
    let with_alt = MockServer::start();
    with_alt.mock(|when, then| {
        when.method(GET).path("/activity/a1/streams.json");
        then.status(200).json_body(streams_body(
            lat,
            lng,
            vec![json!({"type": "altitude", "data": [1.0, 2.0, 3.0, 4.0, 5.0]})],
        ));
    });

    let a = fetch_one(&bare, "a1");
    let b = fetch_one(&with_alt, "a1");

    assert_eq!(a.latlngs.as_ref().unwrap().len(), 3);
    assert_eq!(a.latlngs, b.latlngs);
    assert_eq!(
        b.elevations.as_ref().unwrap(),
        &vec![Some(1.0), Some(3.0), Some(4.0)]
    );
}

#[test]
fn a_failing_activity_does_not_sink_the_batch() {
    let server = MockServer::start();
    server.mock(|when, then| {
        when.method(GET).path("/activity/good/streams.json");
        then.status(200).json_body(streams_body(
            json!([46.9, 46.91]),
            json!([7.4, 7.41]),
            vec![],
        ));
    });
    server.mock(|when, then| {
        when.method(GET).path("/activity/gone/streams.json");
        then.status(404);
    });

    let f = fetcher_to(server.base_url());
    let results = crate::runtime::block_on(f.fetch_activity_maps(
        0,
        vec!["good".into(), "gone".into()],
        std::collections::HashSet::new(),
        None,
    ));

    let good = results.iter().find(|r| r.activity_id == "good").unwrap();
    let gone = results.iter().find(|r| r.activity_id == "gone").unwrap();
    assert!(good.success);
    assert!(!gone.success);
}

/// Scenario: a narrow track fetch for an activity that sits on a section.
///
/// Expected behaviour: it asks for `time` with the coordinates and keeps it
/// in the track's index space, so the section maths owe no second
/// `time,latlng` request for it. A clock out of step with the coordinates
/// is not kept, since it cannot address the stored points.
#[test]
fn a_narrow_fetch_keeps_the_time_it_asked_for_in_the_track_index() {
    let server = MockServer::start();
    let mock = server.mock(|when, then| {
        when.method(GET)
            .path("/activity/a1/streams.json")
            .query_param(
                "types",
                crate::net::intervals::endpoints::TRACK_STREAM_TYPES,
            );
        then.status(200).json_body(streams_body(
            json!([46.10, null, 46.12]),
            json!([7.10, null, 7.12]),
            vec![json!({"type": "time", "data": [0.0, 5.0, 10.0]})],
        ));
    });

    let r = fetch_one(&server, "a1");

    mock.assert();
    assert_eq!(
        r.times,
        vec![0, 10],
        "the dropped coordinate takes its sample"
    );
    assert!(r.streams.is_empty());
}

/// Scenario: a widened response carries a series whose sample count
/// disagrees with the coordinates.
///
/// Expected behaviour: that series is dropped and the track is still
/// stored. A series at the wrong length has no trustworthy index space,
/// and losing the activity over it would cost far more than the series.
#[test]
fn a_misaligned_series_in_a_wide_fetch_does_not_lose_the_track() {
    let server = MockServer::start();
    server.mock(|when, then| {
        when.method(GET).path("/activity/a1/streams.json");
        then.status(200).json_body(streams_body(
            json!([46.10, 46.12, 46.14]),
            json!([7.10, 7.12, 7.14]),
            vec![
                json!({"type": "watts", "data": [100.0, 300.0]}),
                json!({"type": "heartrate", "data": [140.0, 150.0, 160.0]}),
            ],
        ));
    });

    let r = fetch_one_wide(&server, "a1");

    assert!(r.success);
    assert_eq!(r.latlngs.as_ref().unwrap().len(), 3);
    assert!(
        series_named(&r, "watts").is_none(),
        "a series at the wrong length was stored"
    );
    assert!(series_named(&r, "heartrate").is_some());
}

#[test]
fn fit_download_returns_the_raw_bytes() {
    let server = MockServer::start();
    server.mock(|when, then| {
        when.method(GET).path("/activity/a1/file");
        then.status(200).body(vec![0x0Eu8, 0x10, 0x00, 0x00]);
    });

    let f = fetcher_to(server.base_url());
    let bytes = crate::runtime::block_on(f.download_fit_file("a1", Lane::Interactive)).unwrap();

    assert_eq!(bytes, vec![0x0E, 0x10, 0x00, 0x00]);
}
