use super::fetcher::*;
use super::queue::*;
use super::*;
use crate::governor::Lane;
use crate::governor::{AuthMethod, Governor, NoopPolicy};
use crate::net::transport::Transport;
use crate::net::types::StreamDto;
use httpmock::prelude::*;
use serde_json::json;
use std::sync::Arc;
use std::sync::atomic::{AtomicU32, Ordering};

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
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_guard_clears_the_flag_on_a_clean_return_too() {
    let _serial = crate::test_globals::serial_global_state();
    enqueue_download(test_run_id(1), 1, DownloadPriority::Bulk);
    {
        let _slot = hold_download_slot(test_run_id(1));
        increment_run_download_progress(test_run_id(1));
    }
    let (_, _, active) = get_download_progress();
    assert!(!active, "a finished download reads inactive");
}

/// Scenario: three callers start a fetch-and-store, and a map tap landing
/// during the background push task's download is ordinary.
///
/// Expected behaviour: the counters belong to the run holding the slot. A
/// second start joins the queue behind it instead of resetting them, so the
/// first caller's poll still reads its own run.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_second_run_queues_rather_than_resetting_the_one_in_flight() {
    let _serial = crate::test_globals::serial_global_state();
    enqueue_download(test_run_id(1), 4, DownloadPriority::Bulk);
    let first = hold_download_slot(test_run_id(1));
    increment_run_download_progress(test_run_id(1));

    enqueue_download(test_run_id(2), 9, DownloadPriority::Bulk);
    assert_eq!(
        get_download_progress(),
        (1, 4, true),
        "the run in flight keeps its counters"
    );
    assert_eq!(
        run_download_progress(test_run_id(2)),
        (0, 9, true),
        "and the one queued behind it is waiting, not running"
    );

    drop(first);
    let _second = hold_download_slot(test_run_id(2));
    assert_eq!(
        get_download_progress(),
        (0, 9, true),
        "the queued run takes the slot with its own count"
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

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn cancellation_stops_dispatching_the_rest_of_a_bulk_download() {
    let _serial = crate::test_globals::serial_global_state();
    let server = MockServer::start();
    let ids: Vec<String> = (0..MAX_CONCURRENCY + 10)
        .map(|i| format!("cancel-{i}"))
        .collect();
    let mocks: Vec<_> = ids
        .iter()
        .map(|id| {
            server.mock(|when, then| {
                when.method(GET)
                    .path(format!("/activity/{id}/streams.json"));
                then.status(200)
                    .delay(std::time::Duration::from_millis(300))
                    .json_body(streams_body(json!([46.0, 46.1]), json!([7.0, 7.1]), vec![]));
            })
        })
        .collect();
    let fetcher = fetcher_to(server.base_url());
    enqueue_download(test_run_id(71), ids.len() as u32, DownloadPriority::Bulk);
    let slot = hold_download_slot(test_run_id(71));
    let worker = std::thread::spawn(move || {
        crate::runtime::block_on(fetcher.fetch_activity_maps_into(
            test_run_id(71),
            ids,
            Default::default(),
            None,
            || true,
            |_, _permit| {},
        ));
    });

    let until = std::time::Instant::now() + std::time::Duration::from_secs(10);
    while mocks.iter().all(|mock| mock.calls() == 0) {
        assert!(
            std::time::Instant::now() < until,
            "no request reached the fake transport"
        );
        std::thread::sleep(std::time::Duration::from_millis(5));
    }
    cancel_all_downloads();
    worker.join().expect("fetch worker");
    drop(slot);

    let dispatched: usize = mocks.iter().map(|mock| mock.calls()).sum();
    assert!(
        dispatched <= MAX_CONCURRENCY,
        "cancelled bulk run still dispatched {dispatched} requests"
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_stalled_store_bounds_bulk_dispatch_until_results_are_released() {
    let _serial = crate::test_globals::serial_global_state();
    let server = MockServer::start();
    let ids: Vec<String> = (0..2 * MAX_CONCURRENCY)
        .map(|i| format!("held-{i}"))
        .collect();
    let mocks: Vec<_> = ids
        .iter()
        .map(|id| {
            server.mock(|when, then| {
                when.method(GET)
                    .path(format!("/activity/{id}/streams.json"));
                then.status(200).json_body(streams_body(
                    json!([46.0, 46.1]),
                    json!([7.0, 7.1]),
                    vec![],
                ));
            })
        })
        .collect();
    let fetcher = fetcher_to(server.base_url());
    let run = test_run_id(72);
    enqueue_download(run, ids.len() as u32, DownloadPriority::Bulk);
    let slot = hold_download_slot(run);
    let (tx, rx) = std::sync::mpsc::channel();
    let worker = std::thread::spawn(move || {
        crate::runtime::block_on(fetcher.fetch_activity_maps_into(
            run,
            ids,
            Default::default(),
            None,
            || true,
            move |result, permit| tx.send((result, permit)).expect("store is listening"),
        ));
    });

    let held: Vec<_> = (0..MAX_CONCURRENCY)
        .map(|_| {
            rx.recv_timeout(std::time::Duration::from_secs(20))
                .expect("first window should finish")
        })
        .collect();
    std::thread::sleep(std::time::Duration::from_secs(1));
    assert_eq!(
        mocks.iter().map(httpmock::Mock::calls).sum::<usize>(),
        MAX_CONCURRENCY,
        "a store stall must stop the next dispatch"
    );
    drop(held);
    let rest: Vec<_> = (0..MAX_CONCURRENCY)
        .map(|_| {
            rx.recv_timeout(std::time::Duration::from_secs(20))
                .expect("remaining results should finish after storage resumes")
        })
        .collect();
    assert!(rest.iter().all(|(result, _)| result.success));
    drop(rest);
    worker.join().expect("fetch worker");
    assert_eq!(
        mocks.iter().map(httpmock::Mock::calls).sum::<usize>(),
        2 * MAX_CONCURRENCY
    );
    drop(slot);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn cancelling_a_bulk_run_held_at_the_store_bound_ends_dispatch() {
    let _serial = crate::test_globals::serial_global_state();
    let server = MockServer::start();
    let ids: Vec<String> = (0..MAX_CONCURRENCY + 10)
        .map(|i| format!("cancel-held-{i}"))
        .collect();
    let mocks: Vec<_> = ids
        .iter()
        .map(|id| {
            server.mock(|when, then| {
                when.method(GET)
                    .path(format!("/activity/{id}/streams.json"));
                then.status(200).json_body(streams_body(
                    json!([46.0, 46.1]),
                    json!([7.0, 7.1]),
                    vec![],
                ));
            })
        })
        .collect();
    let fetcher = fetcher_to(server.base_url());
    let run = test_run_id(73);
    enqueue_download(run, ids.len() as u32, DownloadPriority::Bulk);
    let slot = hold_download_slot(run);
    let (tx, rx) = std::sync::mpsc::channel();
    let worker = std::thread::spawn(move || {
        crate::runtime::block_on(fetcher.fetch_activity_maps_into(
            run,
            ids,
            Default::default(),
            None,
            || true,
            move |result, permit| tx.send((result, permit)).expect("store is listening"),
        ));
    });

    let held: Vec<_> = (0..MAX_CONCURRENCY)
        .map(|_| {
            rx.recv_timeout(std::time::Duration::from_secs(20))
                .expect("first window should finish")
        })
        .collect();
    cancel_all_downloads();
    worker
        .join()
        .expect("cancelled fetch must exit with all permits held");
    assert_eq!(
        mocks.iter().map(httpmock::Mock::calls).sum::<usize>(),
        MAX_CONCURRENCY
    );
    assert!(rx.try_recv().is_err(), "no result follows cancellation");
    drop(held);
    drop(slot);
}

/// Scenario: the first sync is downloading hundreds of tracks and the
/// athlete opens an activity whose own track has not landed.
///
/// Expected behaviour: that one fetch goes out beside the pass rather than
/// behind it, and the pass holds its next request back while it is out.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_tap_during_the_bulk_pass_does_not_wait_for_it() {
    let _serial = crate::test_globals::serial_global_state();
    enqueue_download(test_run_id(1), 400, DownloadPriority::Bulk);
    let _bulk = hold_download_slot(test_run_id(1));
    assert!(
        !should_yield_to_interactive(test_run_id(1)),
        "nothing is waiting on the pass yet"
    );

    enqueue_download(test_run_id(2), 1, DownloadPriority::Interactive);
    let (tx, rx) = std::sync::mpsc::channel();
    let (release_tx, release_rx) = std::sync::mpsc::channel();
    let tap = std::thread::spawn(move || {
        let slot = hold_download_slot(test_run_id(2));
        tx.send(()).ok();
        release_rx.recv().ok();
        drop(slot);
    });
    rx.recv_timeout(std::time::Duration::from_secs(2))
        .expect("the interactive run must not wait for the pass");

    assert!(
        should_yield_to_interactive(test_run_id(1)),
        "the pass holds its next request while the tap is out"
    );
    release_tx.send(()).expect("release the interactive run");
    tap.join().expect("interactive run");
}

/// The counters follow the run that fetched, not the one admitted first,
/// now that two runs can be fetching at once.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn each_run_counts_its_own_activities() {
    let _serial = crate::test_globals::serial_global_state();
    enqueue_download(test_run_id(1), 4, DownloadPriority::Bulk);
    let _bulk = hold_download_slot(test_run_id(1));
    enqueue_download(test_run_id(2), 1, DownloadPriority::Interactive);
    let _tap = hold_download_slot(test_run_id(2));

    increment_run_download_progress(test_run_id(2));

    assert_eq!(
        run_download_progress(test_run_id(1)),
        (0, 4, true),
        "the pass counted none"
    );
    assert_eq!(
        run_download_progress(test_run_id(2)),
        (1, 1, true),
        "the tap counted its own"
    );
    assert_eq!(
        get_download_progress(),
        (0, 4, true),
        "and the process-wide poll still speaks for the pass"
    );
}

/// A bulk run started while a tap is out waits for it, which is the same
/// rule from the other side.
///
/// The two deadlines are not the same kind of number and must not be
/// tuned together. The short one is the assertion: nothing may arrive
/// while the tap is out, and a loaded box only makes the waiting thread
/// slower, so contention can never turn a pass into a failure there. The
/// long one is only a way to fail rather than hang if the release never
/// unblocks, so it is set far above any scheduling delay: 2 s was close
/// enough to one that a merge gate on a busy machine failed here while the
/// same test passed alone, which reads as a break in whatever branch was
/// merging.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_bulk_run_waits_for_an_interactive_one() {
    let _serial = crate::test_globals::serial_global_state();
    enqueue_download(test_run_id(1), 1, DownloadPriority::Interactive);
    let tap = hold_download_slot(test_run_id(1));
    enqueue_download(test_run_id(2), 50, DownloadPriority::Bulk);

    let (started_tx, started_rx) = std::sync::mpsc::channel();
    let (tx, rx) = std::sync::mpsc::channel();
    let waiter = std::thread::spawn(move || {
        // Said before the call that blocks, so the wait below is for a
        // thread that is running rather than for one the scheduler has not
        // reached yet. Without it the short deadline could pass on a busy
        // box because nothing had started, which proves nothing.
        started_tx.send(()).ok();
        let slot = hold_download_slot(test_run_id(2));
        tx.send(()).ok();
        drop(slot);
    });
    started_rx.recv().expect("the waiting thread is running");
    assert!(
        rx.recv_timeout(std::time::Duration::from_millis(200))
            .is_err(),
        "the pass must not start while the tap is out"
    );

    drop(tap);
    rx.recv_timeout(std::time::Duration::from_secs(60))
        .expect("and it starts once the tap is done");
    waiter.join().expect("the waiting thread");
}

/// A poll for a run that has left the queue reads inactive whatever else is
/// downloading, which is what stops one caller settling on another's end.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_finished_run_reads_inactive_while_the_next_one_downloads() {
    let _serial = crate::test_globals::serial_global_state();
    enqueue_download(test_run_id(1), 2, DownloadPriority::Bulk);
    enqueue_download(test_run_id(2), 5, DownloadPriority::Bulk);
    drop(hold_download_slot(test_run_id(1)));
    let _second = hold_download_slot(test_run_id(2));

    assert!(!run_download_progress(test_run_id(1)).2, "run 1 is over");
    assert!(run_download_progress(test_run_id(2)).2, "run 2 is not");
}

/// A fetcher pointed at a mock server rather than the live base URL.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn bulk_track_runs_take_the_backfill_lane() {
    let _serial = crate::test_globals::serial_global_state();
    assert_eq!(track_lane(DownloadPriority::Bulk), Lane::Backfill);
    assert_eq!(track_lane(DownloadPriority::Interactive), Lane::Interactive);
    enqueue_download(test_run_id(72), 1, DownloadPriority::Bulk);
    assert_eq!(run_priority(test_run_id(72)), DownloadPriority::Bulk);
    assert_eq!(run_priority(test_run_id(73)), DownloadPriority::Interactive);
    leave_download_queue(test_run_id(72));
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

/// Scenario: the batch collected every result into a `Vec` before a single
/// row was written. 490 activities at 5,000 points is roughly 80 MB of
/// tracks plus half a megabyte of series apiece, all resident in the window
/// before storage began, and a kill during the download lost the lot.
///
/// Expected behaviour: each result is handed over the moment it lands, so
/// storage runs alongside the download rather than behind it.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn each_track_reaches_the_caller_as_it_lands_not_after_the_last_one() {
    let server = MockServer::start();
    for id in ["a1", "a2", "a3"] {
        server.mock(|when, then| {
            when.method(GET)
                .path(format!("/activity/{id}/streams.json"));
            then.status(200).json_body(streams_body(
                json!([46.0, 46.1]),
                json!([7.0, 7.1]),
                vec![],
            ));
        });
    }
    let f = fetcher_to(server.base_url());
    let (tx, rx) = std::sync::mpsc::channel();

    let handed: Vec<ActivityMapResult> = std::thread::scope(|scope| {
        let collector = scope.spawn(move || rx.into_iter().collect());
        crate::runtime::block_on(f.fetch_activity_maps_into(
            0,
            vec!["a1".to_string(), "a2".to_string(), "a3".to_string()],
            std::collections::HashSet::new(),
            None,
            || true,
            move |result, _permit| {
                tx.send(result).ok();
            },
        ));
        collector.join().unwrap()
    });

    assert_eq!(handed.len(), 3, "every result is handed over");
    assert!(
        handed.iter().all(|r| r.success),
        "and each one whole: {:?}",
        handed.iter().map(|r| &r.error).collect::<Vec<_>>()
    );
}

/// The collecting form is the streaming one with a collector on the end, so
/// the two cannot drift: one fetch, one set of results, one order of
/// arrival.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_collecting_fetch_returns_what_the_streaming_one_hands_over() {
    let server = MockServer::start();
    server.mock(|when, then| {
        when.method(GET).path("/activity/a1/streams.json");
        then.status(200)
            .json_body(streams_body(json!([46.0, 46.1]), json!([7.0, 7.1]), vec![]));
    });
    let f = fetcher_to(server.base_url());

    let collected = crate::runtime::block_on(f.fetch_activity_maps(
        0,
        vec!["a1".to_string()],
        std::collections::HashSet::new(),
        None,
    ));

    assert_eq!(collected.len(), 1);
    assert_eq!(collected[0].activity_id, "a1");
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn track_fetch_reduces_coordinates_and_derives_bounds() {
    let server = MockServer::start();
    let mock = server.mock(|when, then| {
        when.method(GET)
            .path("/activity/a1/streams.json")
            .query_param("types", "latlng,fixed_altitude,altitude,time");
        then.status(200).json_body(streams_body(
            json!([46.941, null, 46.942]),
            json!([7.441, null, 7.442]),
            vec![],
        ));
    });

    let r = fetch_one(&server, "a1");

    mock.assert();
    assert!(r.success);
    // The null hole is dropped, not carried through as a gap.
    assert_eq!(
        r.latlngs.as_ref().unwrap(),
        &vec![[46.941, 7.441], [46.942, 7.442]]
    );
    assert!(r.body_bytes > 0);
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

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn fixed_altitude_wins_over_altitude() {
    let server = MockServer::start();
    server.mock(|when, then| {
        when.method(GET).path("/activity/a1/streams.json");
        then.status(200).json_body(streams_body(
            json!([46.10, 46.11]),
            json!([7.10, 7.11]),
            vec![
                json!({"type": "altitude", "data": [100.0, 101.0]}),
                json!({"type": "fixed_altitude", "data": [900.0, 901.0]}),
            ],
        ));
    });

    let r = fetch_one(&server, "a1");

    assert_eq!(
        r.elevations.as_ref().unwrap(),
        &vec![Some(900.0), Some(901.0)]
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
    assert_eq!(direct.elevation_corrected, via_json.elevation_corrected);
    assert_eq!(direct.times, via_json.times);
    assert_eq!(
        serde_json::to_string(&direct.streams).unwrap(),
        serde_json::to_string(&via_json.streams).unwrap()
    );
}

fn decoded(series: Vec<serde_json::Value>) -> ActivityMapResult {
    let body = streams_body(json!([46.10, 46.11]), json!([7.10, 7.11]), series);
    track_from_streams_body("a1", body.to_string().as_bytes(), false)
}

/// Scenario: a ranking of climbing bests keeps to the corrected series, so
/// the track has to say which of the two its elevation is.
///
/// Expected behaviour: the corrected series is named as corrected in
/// either wire order, and the device series as not corrected.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_decoded_track_names_the_series_its_elevation_came_from() {
    let device = json!({"type": "altitude", "data": [100.0, 101.0]});
    let corrected = json!({"type": "fixed_altitude", "data": [900.0, 901.0]});

    for order in [
        vec![device.clone(), corrected.clone()],
        vec![corrected.clone(), device.clone()],
    ] {
        let r = decoded(order);
        assert_eq!(r.elevations, Some(vec![Some(900.0), Some(901.0)]));
        assert!(r.elevation_corrected);
    }

    let r = decoded(vec![device.clone()]);
    assert_eq!(r.elevations, Some(vec![Some(100.0), Some(101.0)]));
    assert!(!r.elevation_corrected);
}

/// A corrected series with no usable sample loses to the device series,
/// and the track says so rather than claiming the series it did not use.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_unusable_corrected_series_leaves_the_device_series_named() {
    for order in [
        vec![
            json!({"type": "fixed_altitude", "data": [null, null]}),
            json!({"type": "altitude", "data": [100.0, 101.0]}),
        ],
        vec![
            json!({"type": "altitude", "data": [100.0, 101.0]}),
            json!({"type": "fixed_altitude", "data": [null, null]}),
        ],
    ] {
        let r = decoded(order);
        assert_eq!(r.elevations, Some(vec![Some(100.0), Some(101.0)]));
        assert!(!r.elevation_corrected);
    }
}

/// A corrected series that cannot be placed on the track costs the
/// elevation, and with it any claim about its series.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_misaligned_corrected_series_names_no_series() {
    let r = decoded(vec![json!({"type": "fixed_altitude", "data": [900.0]})]);
    assert_eq!(r.elevations, None);
    assert!(!r.elevation_corrected);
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
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_gap_in_the_altitude_series_is_none_at_that_point_alone() {
    // A null altitude sample parses to NaN, which would poison every
    // comparison the detector makes on it.
    let server = MockServer::start();
    server.mock(|when, then| {
        when.method(GET).path("/activity/a1/streams.json");
        then.status(200).json_body(streams_body(
            json!([46.10, 46.11, 46.12]),
            json!([7.10, 7.11, 7.12]),
            vec![json!({"type": "altitude", "data": [100.0, null, 102.0]})],
        ));
    });

    let r = fetch_one(&server, "a1");

    assert_eq!(
        r.elevations.as_ref().unwrap(),
        &vec![Some(100.0), None, Some(102.0)]
    );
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
            vec![json!({"type": "fixed_altitude", "data": [1.0, 2.0, 3.0, 4.0, 5.0]})],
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
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_altitude_series_of_the_wrong_length_costs_the_elevation_not_the_track() {
    let server = MockServer::start();
    server.mock(|when, then| {
        when.method(GET).path("/activity/a1/streams.json");
        then.status(200).json_body(streams_body(
            json!([46.10, 46.11, 46.12]),
            json!([7.10, 7.11, 7.12]),
            vec![json!({"type": "altitude", "data": [100.0]})],
        ));
    });

    let r = fetch_one(&server, "a1");

    assert!(r.success);
    assert_eq!(r.latlngs.as_ref().unwrap().len(), 3);
    assert!(r.elevations.is_none());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn track_fetch_names_unauthorized_rather_than_a_bare_http_code() {
    // 401 classification is what the sync service turns into a re-login,
    // and this path could not see it before it went through Transport.
    let server = MockServer::start();
    server.mock(|when, then| {
        when.method(GET).path("/activity/a1/streams.json");
        then.status(401);
    });

    let f = fetcher_to(server.base_url());
    let results = crate::runtime::block_on(f.fetch_activity_maps(
        0,
        vec!["a1".into()],
        std::collections::HashSet::new(),
        None,
    ));

    assert!(!results[0].success);
    assert_eq!(results[0].error.as_deref(), Some("unauthorized"));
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

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn track_fetch_reports_progress_per_activity() {
    // The fetch loop bumps the process-wide download counters as it goes.
    let _serial = crate::test_globals::serial_global_state();
    let server = MockServer::start();
    server.mock(|when, then| {
        when.method(GET).path_includes("/streams.json");
        then.status(200).json_body(json!([]));
    });

    let seen = Arc::new(AtomicU32::new(0));
    let counter = Arc::clone(&seen);
    let f = fetcher_to(server.base_url());
    crate::runtime::block_on(f.fetch_activity_maps(
        0,
        vec!["a".into(), "b".into(), "c".into()],
        std::collections::HashSet::new(),
        Some(Arc::new(move |_done, _total| {
            counter.fetch_add(1, Ordering::Relaxed);
        })),
    ));

    assert_eq!(seen.load(Ordering::Relaxed), 3);
}

/// Scenario: an activity inside the retention window is synced, and the
/// durable stream store has nothing to fill it until the bulk pass widens.
///
/// Expected behaviour: the request asks for every series the app can use,
/// and the extra ones come back on the result so the storing loop can put
/// them away. The track is unchanged by the widening.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_wide_fetch_asks_for_every_series_and_carries_them_back() {
    let server = MockServer::start();
    let mock = server.mock(|when, then| {
        when.method(GET)
            .path("/activity/a1/streams.json")
            .query_param(
                "types",
                crate::net::intervals::endpoints::DEFAULT_STREAM_TYPES,
            );
        then.status(200).json_body(streams_body(
            json!([46.10, null, 46.12]),
            json!([7.10, null, 7.12]),
            vec![
                json!({"type": "watts", "data": [100.0, 200.0, 300.0]}),
                json!({"type": "heartrate", "data": [140.0, 150.0, 160.0]}),
            ],
        ));
    });

    let r = fetch_one_wide(&server, "a1");

    mock.assert();
    assert!(r.success);
    assert_eq!(r.latlngs.as_ref().unwrap().len(), 2);
    // The dropped coordinate takes its sample with it: the store holds the
    // series in the index space the track is stored in.
    assert_eq!(
        series_named(&r, "watts").map(|s| s.data.clone()),
        Some(vec![Some(100.0), Some(300.0)])
    );
    assert_eq!(
        series_named(&r, "heartrate").map(|s| s.data.clone()),
        Some(vec![Some(140.0), Some(160.0)])
    );
}

/// An activity outside the window still costs the narrow body, because the
/// prune would delete the extra series the same second they landed.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_activity_outside_the_window_still_costs_the_narrow_body() {
    let server = MockServer::start();
    let mock = server.mock(|when, then| {
        when.method(GET)
            .path("/activity/a1/streams.json")
            .query_param(
                "types",
                crate::net::intervals::endpoints::TRACK_STREAM_TYPES,
            );
        then.status(200).json_body(streams_body(
            json!([46.10, 46.12]),
            json!([7.10, 7.12]),
            vec![json!({"type": "watts", "data": [100.0, 300.0]})],
        ));
    });

    let r = fetch_one(&server, "a1");

    mock.assert();
    assert!(r.success);
    assert!(
        r.streams.is_empty(),
        "a narrow fetch stored series it never asked for"
    );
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

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_clock_out_of_step_with_the_coordinates_is_not_kept() {
    let server = MockServer::start();
    server.mock(|when, then| {
        when.method(GET).path("/activity/a1/streams.json");
        then.status(200).json_body(streams_body(
            json!([46.10, 46.11, 46.12]),
            json!([7.10, 7.11, 7.12]),
            vec![json!({"type": "time", "data": [0.0, 5.0]})],
        ));
    });

    assert!(fetch_one(&server, "a1").times.is_empty());
    assert!(fetch_one_wide(&server, "a1").times.is_empty());
}

/// The track, its elevation and its time are answered from `gps_tracks`
/// and `time_streams`, so storing them again would pay twice.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_wide_fetch_carries_no_series_the_track_already_answers() {
    let server = MockServer::start();
    server.mock(|when, then| {
        when.method(GET).path("/activity/a1/streams.json");
        then.status(200).json_body(streams_body(
            json!([46.10, 46.12]),
            json!([7.10, 7.12]),
            vec![
                json!({"type": "altitude", "data": [500.0, 510.0]}),
                json!({"type": "time", "data": [0.0, 10.0]}),
                json!({"type": "watts", "data": [100.0, 300.0]}),
            ],
        ));
    });

    let r = fetch_one_wide(&server, "a1");

    let kinds: Vec<&str> = r.streams.iter().map(|s| s.kind.as_str()).collect();
    assert_eq!(kinds, vec!["watts"]);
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

/// An empty series is not stored: a row of nothing reads downstream as
/// "the ride had no power", which stops the fetch that would fill it.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_wide_fetch_stores_no_empty_series() {
    let server = MockServer::start();
    server.mock(|when, then| {
        when.method(GET).path("/activity/a1/streams.json");
        then.status(200).json_body(streams_body(
            json!([46.10, 46.12]),
            json!([7.10, 7.12]),
            vec![json!({"type": "watts", "data": [null, null]})],
        ));
    });

    let r = fetch_one_wide(&server, "a1");

    assert!(r.streams.is_empty(), "an all-gap series was stored");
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

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn fit_download_surfaces_a_missing_file_as_an_error() {
    let server = MockServer::start();
    server.mock(|when, then| {
        when.method(GET).path("/activity/a1/file");
        then.status(404);
    });

    let f = fetcher_to(server.base_url());
    assert!(crate::runtime::block_on(f.download_fit_file("a1", Lane::Interactive)).is_err());
}

/// Scenario: the strength FIT batch ran on the Interactive lane, so a
/// background sweep of a whole library competed with whatever the athlete
/// was tapping for the shared dispatch pace.
///
/// Expected behaviour: the lane is the caller's, so the batch can yield and
/// the single fetch a card is waiting on does not.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_fit_download_runs_on_the_lane_its_caller_names() {
    let server = MockServer::start();
    server.mock(|when, then| {
        when.method(GET).path("/activity/a1/file");
        then.status(200).body(vec![0x0Eu8]);
    });
    let f = fetcher_to(server.base_url());

    assert!(crate::runtime::block_on(f.download_fit_file("a1", Lane::Backfill)).is_ok());
    assert!(crate::runtime::block_on(f.download_fit_file("a1", Lane::Interactive)).is_ok());
}

/// Scenario: the fetch-and-store thread runs to its end whatever the
/// athlete does, so a download they walked away from keeps taking the write
/// lock and keeps spending requests.
///
/// Expected behaviour: a run can be asked to stop, and the ask is scoped to
/// the run it was made during. A stale cancel must not stop the next one,
/// which is why the flag is a field on the run holding the slot: the next
/// run starts with its own clear flag.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_run_can_be_cancelled_and_the_next_one_starts_clean() {
    let _serial = crate::test_globals::serial_global_state();
    enqueue_download(test_run_id(1), 4, DownloadPriority::Bulk);
    let first = hold_download_slot(test_run_id(1));
    assert!(
        !download_cancelled(test_run_id(1)),
        "a fresh run is not cancelled"
    );

    enqueue_download(test_run_id(2), 2, DownloadPriority::Bulk);
    assert!(
        cancel_download(test_run_id(1)),
        "a run was active to cancel"
    );
    assert!(download_cancelled(test_run_id(1)), "and it is flagged");
    assert!(
        !download_cancelled(test_run_id(2)),
        "the cancel stops the run it was aimed at, not the one queued behind it"
    );

    drop(first);
    let _second = hold_download_slot(test_run_id(2));
    assert!(
        !download_cancelled(test_run_id(2)),
        "the next run starts clean, or one cancel stops every download after it"
    );
}

/// Scenario: a map tap's interactive run holds the head of the queue and a
/// bulk sync joins behind it, then the sync is abandoned.
///
/// Expected behaviour: the cancel flags the bulk run wherever it sits and
/// leaves the interactive run the athlete is waiting on alone.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_cancel_reaches_a_queued_run_and_not_the_one_ahead_of_it() {
    let _serial = crate::test_globals::serial_global_state();
    enqueue_download(test_run_id(1), 1, DownloadPriority::Interactive);
    enqueue_download(test_run_id(2), 400, DownloadPriority::Bulk);

    assert!(cancel_download(test_run_id(2)), "the queued run is found");
    assert!(download_cancelled(test_run_id(2)), "and flagged");
    assert!(
        !download_cancelled(test_run_id(1)),
        "the run at the head is not the caller's and is left to finish"
    );

    leave_download_queue(test_run_id(1));
    leave_download_queue(test_run_id(2));
}

/// Cancelling when nothing is downloading says so, rather than arming a
/// flag that the next run would read.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn cancelling_an_idle_download_flags_nothing() {
    let _serial = crate::test_globals::serial_global_state();
    enqueue_download(test_run_id(1), 1, DownloadPriority::Bulk);
    drop(hold_download_slot(test_run_id(1)));

    assert!(
        !cancel_download(test_run_id(1)),
        "there was no run to cancel"
    );
    assert!(
        !download_cancelled(test_run_id(1)),
        "so nothing is flagged for the next one"
    );
}
