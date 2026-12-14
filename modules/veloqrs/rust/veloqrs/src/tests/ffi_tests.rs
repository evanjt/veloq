use crate::net::tracks::run::{
    FetchThread, TrackRefusal, counts_as_failure, elevation_state_of, final_refusal,
    store_downloaded_track, store_track, track_points, usable_track,
};
use crate::poison::Recover;

/// Scenario: the storing loop unwinds while the fetch thread is still
/// dispatching tracks.
///
/// Expected behaviour: dropping the thread's guard cancels the run and
/// waits for the thread, so no dispatch loop outlives the run.
#[test]
fn a_fetch_thread_is_stopped_and_joined_when_its_guard_drops() {
    let _serial = crate::test_globals::serial_global_state();
    let run = 987_654_321;
    crate::net::tracks::queue::enqueue_download(
        run,
        1,
        crate::net::tracks::queue::DownloadPriority::Bulk,
    );
    let stopped = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let flag = Arc::clone(&stopped);
    let handle = std::thread::spawn(move || {
        while !crate::net::tracks::queue::download_cancelled(run) {
            std::thread::sleep(std::time::Duration::from_millis(5));
        }
        flag.store(true, std::sync::atomic::Ordering::SeqCst);
    });
    drop(FetchThread {
        run,
        handle: Some(handle),
    });
    assert!(stopped.load(std::sync::atomic::Ordering::SeqCst));
    crate::net::tracks::queue::leave_download_queue(run);
}

/// Scenario: a push names one activity and the fetch comes back. Three
/// answers are not a track, and a caller with one notification to write
/// needs to tell them apart.
mod usable_track {
    use super::*;

    fn result(
        latlngs: Option<Vec<[f64; 2]>>,
        success: bool,
    ) -> crate::net::tracks::fetcher::ActivityMapResult {
        crate::net::tracks::fetcher::ActivityMapResult {
            activity_id: "a1".to_string(),
            latlngs,
            elevations: None,
            elevation_corrected: false,
            body_bytes: 0,
            streams: Vec::new(),
            times: Vec::new(),
            success,
            error: if success {
                None
            } else {
                Some("HTTP 503".to_string())
            },
        }
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_two_point_track_is_usable() {
        let r = result(Some(vec![[-37.81, 144.96], [-37.82, 144.97]]), true);
        assert_eq!(usable_track(&r).unwrap().len(), 2);
    }

    #[test]
    fn a_failed_fetch_carries_what_the_transport_said() {
        let r = result(None, false);
        assert_eq!(
            usable_track(&r),
            Err(TrackRefusal::Fetch("HTTP 503".to_string()))
        );
    }

    #[test]
    fn a_failed_fetch_with_a_track_is_still_a_failed_fetch() {
        // A partial response must not be read as data: success is the gate.
        let r = result(Some(vec![[-37.81, 144.96], [-37.82, 144.97]]), false);
        assert!(matches!(usable_track(&r), Err(TrackRefusal::Fetch(_))));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_failed_fetch_is_reported_and_retried() {
        assert!(counts_as_failure(&TrackRefusal::Fetch(
            "timeout".to_string()
        )));
    }

    #[test]
    fn only_a_final_refusal_is_recorded() {
        use crate::persistence::TrackRefusalKind;
        assert_eq!(final_refusal(&TrackRefusal::Fetch("timeout".into())), None);
        assert_eq!(
            final_refusal(&TrackRefusal::NoTrack),
            Some(TrackRefusalKind::NoTrack)
        );
        assert_eq!(
            final_refusal(&TrackRefusal::TooShort),
            Some(TrackRefusalKind::TooShort)
        );
    }

    #[test]
    fn an_activity_with_no_track_is_not_a_failed_download() {
        assert!(!counts_as_failure(&TrackRefusal::NoTrack));
        assert!(!counts_as_failure(&TrackRefusal::TooShort));
    }

    #[test]
    fn no_latlng_series_is_an_indoor_ride_not_a_failure() {
        assert_eq!(
            usable_track(&result(None, true)),
            Err(TrackRefusal::NoTrack)
        );
    }

    #[test]
    fn one_point_is_too_short_to_be_a_line() {
        let r = result(Some(vec![[-37.81, 144.96]]), true);
        assert_eq!(usable_track(&r), Err(TrackRefusal::TooShort));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_empty_series_is_too_short_rather_than_absent() {
        assert_eq!(
            usable_track(&result(Some(vec![]), true)),
            Err(TrackRefusal::TooShort)
        );
    }

    /// The length check runs twice on purpose. A series long enough to be a
    /// line can filter down to nothing: `is_storable`
    /// in `net/types.rs` drops a non-finite coordinate and one
    /// outside the world, and a caller that trusted the first check would
    /// hand the engine one point or none. The null island passes that gate
    /// and is stored, which is why it is not the case used here.
    #[test]
    fn a_long_series_of_unstorable_points_is_too_short() {
        let r = result(
            Some(vec![[999.0, 999.0], [f64::NAN, 0.0], [0.0, -181.0]]),
            true,
        );
        assert_eq!(usable_track(&r), Err(TrackRefusal::TooShort));
    }

    /// And a mixed series keeps what is storable, so one bad sample does
    /// not cost the ride its map.
    #[test]
    fn one_unstorable_sample_does_not_cost_the_track() {
        let r = result(
            Some(vec![[-37.81, 144.96], [999.0, 999.0], [-37.82, 144.97]]),
            true,
        );
        assert_eq!(usable_track(&r).unwrap().len(), 2);
    }
}

use std::sync::Arc;
use std::time::Duration;

use crate::observer::recorder::Recorder;
use crate::observer::{EngineObserver, set_observer};
use crate::persistence::{
    ELEVATION_STATE_FETCHED, ELEVATION_STATE_UNAVAILABLE, ElevationSeries, PERSISTENT_ENGINE,
};
use crate::test_globals::{init_global_engine, serial_global_state};
use tracematch::GpsPoint;

fn downloaded_track(seed: f64) -> Vec<GpsPoint> {
    (0..8)
        .map(|i| GpsPoint::new(46.2 + seed + f64::from(i) * 0.001, 7.35 + seed))
        .collect()
}

fn elevated_track(seed: f64) -> Vec<GpsPoint> {
    (0..8)
        .map(|i| {
            GpsPoint::with_elevation(
                46.2 + seed + f64::from(i) * 0.001,
                7.35 + seed,
                500.0 + f64::from(i),
            )
        })
        .collect()
}

fn stored_source(id: &str) -> Option<u8> {
    crate::persistence::with_persistent_engine(|engine| engine.elevation_source_of_track(id))
        .expect("engine")
}

/// Scenario: the bulk ingest, the single fetch and the first-use step all
/// store through here, from a response whose elevation is the corrected
/// series, the device one, or neither.
///
/// Expected behaviour: each track records the series its points carry, a
/// track with no elevation claims none, and storing the same activity again
/// records it again rather than leaving the reset of the replace.
#[test]
fn a_stored_track_records_the_series_its_elevation_came_from() {
    let _serial = serial_global_state();
    let _tmp = init_global_engine("gps_elevation_source.db");
    let install = crate::persistence::engine_install();
    let store = |id: &str, points: Vec<GpsPoint>, series: ElevationSeries| {
        store_track(install, id, points, series, "Ride".into(), &[], &[], false)
            .expect("current install")
            .0
    };

    assert!(store(
        "ridge",
        elevated_track(0.0),
        ElevationSeries::Corrected
    ));
    assert!(store(
        "valley",
        elevated_track(0.1),
        ElevationSeries::Device
    ));
    assert!(store(
        "flat",
        downloaded_track(0.2),
        ElevationSeries::Corrected
    ));

    assert_eq!(
        stored_source("ridge"),
        Some(crate::persistence::ELEVATION_SOURCE_CORRECTED)
    );
    assert_eq!(
        stored_source("valley"),
        Some(crate::persistence::ELEVATION_SOURCE_DEVICE)
    );
    assert_eq!(
        stored_source("flat"),
        Some(crate::persistence::ELEVATION_SOURCE_UNKNOWN)
    );

    assert!(store(
        "ridge",
        elevated_track(0.0),
        ElevationSeries::Corrected
    ));
    assert_eq!(
        stored_source("ridge"),
        Some(crate::persistence::ELEVATION_SOURCE_CORRECTED),
        "a re-ingest keeps the series"
    );
    assert!(store(
        "valley",
        elevated_track(0.1),
        ElevationSeries::Corrected
    ));
    assert_eq!(
        stored_source("valley"),
        Some(crate::persistence::ELEVATION_SOURCE_CORRECTED),
        "a re-ingest from the other series records that one"
    );
}

/// Scenario: the push path stores a track and then indexes it, and the
/// index attaches the activity to the catalogue itself.
/// Expected behaviour: storing without the attach writes no junction rows,
/// and the one index that follows writes the same rows an attaching store
/// does.
#[test]
fn a_store_without_attach_leaves_the_junction_rows_to_the_index() {
    let _serial = serial_global_state();
    let _tmp = init_global_engine("store_without_attach.db");
    let install = crate::persistence::engine_install();
    for id in ["seed-a", "seed-b", "seed-c"] {
        store_downloaded_track(
            install,
            id,
            downloaded_track(0.0),
            ElevationSeries::Corrected,
            "Ride".into(),
            &[],
            &[],
        )
        .expect("current install");
    }
    crate::persistence::with_persistent_engine(|engine| {
        let handle = engine.detect_sections_background();
        let (sections, _) = handle.recv().expect("the detect ran");
        engine.apply_sections(sections).unwrap();
        assert!(!engine.get_sections().is_empty(), "a catalogue to match");
    })
    .expect("engine");

    let (stored, portions, _) = store_track(
        install,
        "pushed",
        downloaded_track(0.0),
        ElevationSeries::Corrected,
        "Ride".into(),
        &[],
        &[],
        false,
    )
    .expect("current install");
    assert!(stored);
    assert_eq!(portions, 0, "no attach ran in the store");
    let after_store = crate::persistence::with_persistent_engine(|engine| {
        engine.get_sections_for_activity("pushed").len()
    })
    .expect("engine");
    assert_eq!(after_store, 0, "the store wrote no junction rows");

    let (summary, scheduled) = crate::persistence::with_persistent_engine(|engine| {
        engine.index_new_activity("pushed").unwrap()
    })
    .expect("engine");
    if let Some(scheduled) = scheduled {
        scheduled.start();
    }
    assert!(summary.matched_sections >= 1, "{summary:?}");
    let after_index = crate::persistence::with_persistent_engine(|engine| {
        engine.get_sections_for_activity("pushed").len()
    })
    .expect("engine");
    assert!(after_index >= 1);
}

#[test]
fn a_track_from_a_closed_install_does_not_enter_the_new_library() {
    let _serial = serial_global_state();
    let _old = init_global_engine("old-download.db");
    let install = crate::persistence::engine_install();
    let _new = init_global_engine("new-download.db");

    let stored = store_downloaded_track(
        install,
        "old-athlete",
        downloaded_track(0.0),
        ElevationSeries::Corrected,
        "Ride".into(),
        &[],
        &[],
    );

    assert!(stored.is_none(), "the old run must stop after reinstall");
    assert!(
        crate::persistence::with_persistent_engine(|engine| {
            engine.get_gps_track("old-athlete").is_none()
        })
        .expect("new engine"),
        "the new library must have no track from the old run"
    );
}

#[test]
fn a_downloaded_track_is_announced_with_the_lock_released() {
    let _serial = serial_global_state();
    let _tmp = init_global_engine("gps_announce.db");
    let recorder = Recorder::reading_tracks();
    set_observer(Some(recorder.clone()));

    let (stored, _portions, _install) = store_downloaded_track(
        crate::persistence::engine_install(),
        "a1",
        downloaded_track(0.0),
        ElevationSeries::Corrected,
        "Ride".into(),
        &[],
        &[],
    )
    .expect("current install");
    crate::observer::flush();
    set_observer(None);

    assert!(stored, "the fixture track must store");
    assert_eq!(
        recorder.track_reads(),
        vec![("a1".to_string(), true, 8)],
        "the announcement names the activity, leaves the write lock free and follows the commit"
    );
}

/// Scenario: the machine is busy. Another thread holds the engine write
/// lock for a few milliseconds while the announcement fires.
///
/// Expected behaviour: the test above still passes. It is asserting that
/// the announcing thread released the lock, and a lock another thread holds
/// for a moment is not that. Reading it as one is why the merge gate failed
/// twice on branches that touch none of this.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_foreign_thread_holding_the_lock_is_not_an_announcement_under_it() {
    let _serial = serial_global_state();
    let _tmp = init_global_engine("gps_announce_busy.db");
    let recorder = Recorder::reading_tracks();
    set_observer(Some(recorder.clone()));

    // A neighbour holding the write lock as the announcement fires and
    // letting go shortly after, which is what a background worker from
    // another test does on a loaded box. Transient, not permanent: a hold
    // that never ends is the regression this guards, not this scenario.
    let taken = Arc::new(std::sync::Barrier::new(2));
    let neighbour = {
        let taken = taken.clone();
        std::thread::spawn(move || {
            let _held = PERSISTENT_ENGINE.lock_recover();
            taken.wait();
            std::thread::sleep(Duration::from_millis(100));
        })
    };
    taken.wait();

    recorder.gps_track_stored("a1".to_string());
    neighbour.join().expect("the neighbour thread");
    crate::observer::flush();
    set_observer(None);

    let (id, free, _points) = recorder
        .track_reads()
        .into_iter()
        .next()
        .expect("one announcement");
    assert_eq!(id, "a1");
    assert!(
        free,
        "a lock a neighbour held for a moment read as an announcement made under it"
    );
}

/// Scenario: a wide fetch carries `time` beside `latlng`, and the store
/// loop dropped it. `get_activities_missing_time_streams` then named every
/// activity just stored, and each was fetched again, serially, for the
/// heaviest series in the response.
#[test]
fn a_widened_track_stores_its_time_series_with_the_points() {
    let _serial = serial_global_state();
    let _tmp = init_global_engine("gps_times.db");

    let times: Vec<u32> = (0..8).map(|i| i * 10).collect();
    let (stored, _portions, _install) = store_downloaded_track(
        crate::persistence::engine_install(),
        "a1",
        downloaded_track(0.0),
        ElevationSeries::Corrected,
        "Ride".into(),
        &[],
        &times,
    )
    .expect("current install");

    assert!(stored, "the fixture track must store");
    let missing = crate::persistence::with_persistent_engine(|engine| {
        engine.get_activities_missing_time_streams(&["a1".to_string()])
    })
    .expect("the engine is open");
    assert!(
        missing.is_empty(),
        "the second pass must find nothing to fetch again, it found {:?}",
        missing
    );
}

/// A narrow fetch carries no `time`, so the second pass is still what
/// fills it and must still see the activity.
#[test]
fn a_narrow_track_still_owes_its_time_series() {
    let _serial = serial_global_state();
    let _tmp = init_global_engine("gps_no_times.db");

    store_downloaded_track(
        crate::persistence::engine_install(),
        "a1",
        downloaded_track(0.0),
        ElevationSeries::Corrected,
        "Ride".into(),
        &[],
        &[],
    );

    let missing = crate::persistence::with_persistent_engine(|engine| {
        engine.get_activities_missing_time_streams(&["a1".to_string()])
    })
    .expect("the engine is open");
    assert_eq!(missing, vec!["a1".to_string()]);
}

/// Scenario: every released 0.3.x stored the raw `time` series, which keeps
/// the samples the `latlng` mask drops, so the stored stream is longer than
/// its track by the number of unfixed samples. On the July export that is
/// 587 of 733 activities. Nothing corrected it: this query asked only
/// whether a row existed, so the sync never fetched one again.
///
/// Expected behaviour: a stream whose length disagrees with its track reads
/// as missing, which is what puts it back in front of the sync.
#[test]
fn a_stream_that_is_not_the_track_length_is_owed_again() {
    let _serial = serial_global_state();
    let _tmp = init_global_engine("gps_misaligned.db");

    let track = downloaded_track(0.0);
    let long: Vec<u32> = (0..(track.len() as u32 + 3)).map(|i| i * 10).collect();
    store_downloaded_track(
        crate::persistence::engine_install(),
        "a1",
        track,
        ElevationSeries::Corrected,
        "Ride".into(),
        &[],
        &long,
    );

    let missing = crate::persistence::with_persistent_engine(|engine| {
        // The store caches it in memory, and the in-memory check runs
        // first; a fresh launch reads it off disk, which is the shape this
        // is about.
        engine.forget_time_stream_for_test("a1");
        engine.get_activities_missing_time_streams(&["a1".to_string()])
    })
    .expect("the engine is open");

    assert_eq!(
        missing,
        vec!["a1".to_string()],
        "a stream in the wrong index space is owed again"
    );
}

#[test]
fn a_re_ingested_track_is_announced_again() {
    let _serial = serial_global_state();
    let _tmp = init_global_engine("gps_reannounce.db");
    let recorder = Recorder::new();
    set_observer(Some(recorder.clone()));

    let install = crate::persistence::engine_install();
    assert!(
        store_downloaded_track(
            install,
            "a1",
            downloaded_track(0.0),
            ElevationSeries::Corrected,
            "Ride".into(),
            &[],
            &[],
        )
        .is_some_and(|(stored, _, _)| stored)
    );
    crate::observer::flush();
    assert_eq!(recorder.count("gps_track_stored:a1"), 1);
    assert_eq!(crate::persistence::engine_install(), install);
    assert!(
        store_downloaded_track(
            install,
            "a1",
            downloaded_track(0.5),
            ElevationSeries::Corrected,
            "Ride".into(),
            &[],
            &[],
        )
        .is_some_and(|(stored, _, _)| stored)
    );
    crate::observer::flush();
    set_observer(None);

    assert_eq!(recorder.count("gps_track_stored:a1"), 2);
}

#[test]
fn a_track_carrying_any_elevation_reads_as_fetched() {
    let points = track_points(
        &[[46.0, 7.0], [46.1, 7.1], [46.2, 7.2]],
        Some(&[None, Some(1400.0), None]),
    );
    assert_eq!(elevation_state_of(&points), ELEVATION_STATE_FETCHED);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_track_left_flat_reads_as_unavailable() {
    let points = track_points(&[[46.0, 7.0], [46.1, 7.1]], None);
    assert_eq!(elevation_state_of(&points), ELEVATION_STATE_UNAVAILABLE);
}

#[test]
fn an_altitude_series_of_only_gaps_reads_as_unavailable() {
    // A series that arrives all-null leaves the track flat, so it is
    // provenance-unavailable rather than fetched.
    let points = track_points(&[[46.0, 7.0], [46.1, 7.1]], Some(&[None, None]));
    assert_eq!(elevation_state_of(&points), ELEVATION_STATE_UNAVAILABLE);
}

#[test]
fn a_non_finite_altitude_series_reads_as_unavailable() {
    let points = track_points(
        &[[46.0, 7.0], [46.1, 7.1]],
        Some(&[Some(f64::NAN), Some(f64::INFINITY)]),
    );
    assert_eq!(elevation_state_of(&points), ELEVATION_STATE_UNAVAILABLE);
}

#[test]
fn each_point_keeps_the_elevation_of_its_own_index() {
    let latlngs = [[46.10, 7.10], [46.11, 7.11], [46.12, 7.12]];
    let elevations = [Some(100.0), Some(200.0), Some(300.0)];

    let pts = track_points(&latlngs, Some(&elevations));

    assert_eq!(pts.len(), 3);
    assert_eq!(pts[0].elevation, Some(100.0));
    assert_eq!(pts[1].elevation, Some(200.0));
    assert_eq!(pts[2].elevation, Some(300.0));
}

#[test]
fn a_rejected_coordinate_takes_its_own_elevation_with_it() {
    // The middle coordinate is out of range, so the surviving pair must
    // still read elevations 100 and 300, never 100 and 200.
    let latlngs = [[46.10, 7.10], [999.0, 7.11], [46.12, 7.12]];
    let elevations = [Some(100.0), Some(200.0), Some(300.0)];

    let pts = track_points(&latlngs, Some(&elevations));

    assert_eq!(pts.len(), 2);
    assert_eq!(pts[0].elevation, Some(100.0));
    assert_eq!(pts[1].elevation, Some(300.0));
}

#[test]
fn a_missing_or_non_finite_elevation_leaves_the_point_without_one() {
    let latlngs = [[46.10, 7.10], [46.11, 7.11], [46.12, 7.12]];
    let elevations = [Some(100.0), None, Some(f64::NAN)];

    let pts = track_points(&latlngs, Some(&elevations));

    assert_eq!(pts[0].elevation, Some(100.0));
    assert_eq!(pts[1].elevation, None);
    assert_eq!(pts[2].elevation, None);
}

#[test]
fn no_elevation_series_yields_a_full_track_without_elevation() {
    let latlngs = [[46.10, 7.10], [46.11, 7.11]];

    let pts = track_points(&latlngs, None);

    assert_eq!(pts.len(), 2);
    assert!(pts.iter().all(|p| p.elevation.is_none()));
}

#[test]
fn coordinate_validity_gates_are_unchanged() {
    let latlngs = [
        [46.10, 7.10],
        [f64::NAN, 7.11],
        [46.12, f64::INFINITY],
        [91.0, 7.13],
        [46.14, 181.0],
        [-90.0, -180.0],
    ];

    let pts = track_points(&latlngs, None);

    assert_eq!(pts.len(), 2);
    assert_eq!(pts[0].latitude, 46.10);
    assert_eq!(pts[1].latitude, -90.0);
}
