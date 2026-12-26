/// Scenario: the device is out of space when a track's answer is stored.
/// Expected behaviour: the failure is not held against the track; any
/// other store failure still is.
#[test]
fn a_full_disk_is_not_held_against_the_track() {
    let full =
        rusqlite::Error::SqliteFailure(rusqlite::ffi::Error::new(rusqlite::ffi::SQLITE_FULL), None);
    let corrupt = rusqlite::Error::SqliteFailure(
        rusqlite::ffi::Error::new(rusqlite::ffi::SQLITE_CORRUPT),
        None,
    );
    assert!(!counts_against_track(&full));
    assert!(counts_against_track(&corrupt));
}

use super::*;
use crate::test_globals::{init_global_engine, seeded_global_engine, serial_global_state};
use tempfile::TempDir;

/// A restore lands while a pass is splicing. The batch finishes and writes
/// elevation computed from the old library's tracks into the restored
/// database, which is the item's failing case with this worker in it.
#[test]
fn a_splice_from_the_library_before_a_restore_writes_nothing() {
    let _serial = serial_global_state();
    let _first = init_global_engine("elevation_splice_first.db");
    let started_against = engine_install();

    let _second = init_global_engine("elevation_splice_second.db");
    assert_ne!(engine_install(), started_against);

    let (spliced, moved, _) = splice_batch(
        started_against,
        &[("a1".to_string(), vec![100.0, 101.0])],
        &[],
        &Default::default(),
    );

    assert_eq!(spliced, 0, "the splice is lost, not applied");
    assert!(moved.is_empty(), "nothing is reported as moved either");
}

/// Scenario: a series of the stored length splices onto the points in
/// place, which re-ingests nothing.
///
/// Expected behaviour: the track is still announced as mutated, because a
/// card drawn from its preview line holds the flat fallback until told.
#[test]
fn a_same_length_splice_announces_the_track() {
    use crate::observer::{recorder::Recorder, set_observer};
    let _serial = serial_global_state();
    let _dir = seeded_global_engine();
    let recorder = Recorder::new();
    set_observer(Some(recorder.clone()));

    let (spliced, _, _) = splice_batch(
        engine_install(),
        &[(
            "a0".to_string(),
            vec![100.0, 101.0, 102.0, 103.0, 104.0, 105.0, 106.0, 107.0],
        )],
        &[],
        &Default::default(),
    );
    let events = recorder.events();
    set_observer(None);

    assert_eq!(spliced, 1);
    assert!(
        events.contains(&"gps_tracks_mutated:a0".to_string()),
        "a spliced track must be announced: {events:?}"
    );
}

/// Scenario: the whole-series answer carries the stored length, so the
/// track takes its elevation in place.
///
/// Expected behaviour: it is announced like any other replaced track.
#[test]
fn a_same_length_wide_answer_announces_the_track() {
    use crate::observer::{recorder::Recorder, set_observer};
    let _serial = serial_global_state();
    let _dir = seeded_global_engine();
    let recorder = Recorder::new();
    set_observer(Some(recorder.clone()));

    let answer = WideAnswer {
        latlng: (0..8)
            .map(|i| [46.2 + f64::from(i) * 0.001, 7.35])
            .collect(),
        altitude: (0..8).map(|i| 100.0 + f64::from(i)).collect(),
        streams: Vec::new(),
        clock: TrackClock::Absent,
    };
    let (_, _, stored) = splice_batch(
        engine_install(),
        &[],
        &[("a0".to_string(), answer)],
        &Default::default(),
    );
    let events = recorder.events();
    set_observer(None);

    assert_eq!(stored.elevated, 1);
    assert!(
        events.contains(&"gps_tracks_mutated:a0".to_string()),
        "a spliced track must be announced: {events:?}"
    );
}

/// The stamp must not refuse the pass it belongs to.
#[test]
fn a_splice_into_the_library_it_started_against_still_runs() {
    let _serial = serial_global_state();
    let _dir = seeded_global_engine();

    let (spliced, moved, _) = splice_batch(
        engine_install(),
        &[("a0".to_string(), vec![100.0, 101.0])],
        &[],
        &Default::default(),
    );

    assert_eq!(
        spliced + moved.len() as u32,
        1,
        "the batch reached the engine and answered for its one track"
    );
}

/// A gap keeps its own index rather than shifting the samples after it.
#[test]
fn a_gap_in_altitude_costs_only_its_own_sample() {
    let parsed = ParsedStreams {
        latlng: vec![[46.0, 7.0], [46.1, 7.1], [46.2, 7.2]],
        altitude: vec![500.0, f64::NAN, 520.0],
        ..ParsedStreams::default()
    };
    let Fetched::Elevated(points, _) = reduce(parsed) else {
        panic!("a finite sample makes the track elevated");
    };
    assert_eq!(points.len(), 3);
    assert_eq!(points[0].elevation, Some(500.0));
    assert_eq!(points[1].elevation, None);
    assert_eq!(points[2].elevation, Some(520.0));
    assert_eq!(points[2].latitude, 46.2);
}

#[test]
fn a_track_cannot_outlive_its_activity_row() {
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("orphan.db");
    let engine = PersistentEngine::new(path.to_str().unwrap()).expect("engine opens");

    let orphan = engine.db.execute(
        "INSERT INTO gps_tracks (activity_id, track_data, point_count, elevation_state)
         VALUES ('orphan', X'00', 0, 0)",
        [],
    );

    assert!(orphan.is_err(), "the foreign key is enforced");
}

/// Scenario: demo mode seeds its tracks on the device, coordinates only,
/// under `demo-` keys no upstream has ever held, and demo mode carries no
/// credential to ask with.
///
/// Expected behaviour: those tracks are not owed. Counted, they would hold
/// detection on "waiting" and hold the cutover for ever, since nothing
/// could ever answer for them.
mod demo_keys {
    use super::*;
    use crate::net::governor::{AuthMethod, Governor, NoopPolicy};
    use crate::persistence::with_persistent_engine;
    use httpmock::prelude::*;
    use std::sync::Arc;
    use tracematch::GpsPoint;

    fn engine_with(ids: &[&str]) -> TempDir {
        let tmp = init_global_engine("elevation_demo_keys.db");
        with_persistent_engine(|engine| {
            for (n, id) in ids.iter().enumerate() {
                let seed = n as f64 * 0.05;
                let track = (0..8)
                    .map(|i| GpsPoint::new(46.2 + seed + i as f64 * 0.001, 7.35 + seed))
                    .collect();
                engine
                    .add_activity(id.to_string(), track, "Ride".into())
                    .expect("add activity");
            }
            crate::persistence::ride_sources::hold_stored_rides(&engine.db);
        })
        .expect("engine");
        tmp
    }

    fn queued() -> Vec<String> {
        let mut ids: Vec<String> = with_persistent_engine(|e| e.tracks_missing_elevation())
            .expect("engine")
            .expect("queue")
            .into_iter()
            .map(|(id, _)| id)
            .collect();
        ids.sort();
        ids
    }

    fn remaining() -> u64 {
        with_persistent_engine(|e| e.elevation_backfill_remaining())
            .expect("engine")
            .expect("count")
    }

    #[test]
    fn a_demo_track_is_never_asked_for_beside_a_synced_one() {
        let _serial = serial_global_state();
        let _tmp = engine_with(&["i1", "demo-test-0"]);
        crate::net::sync::set_credentials_from_native("api_key", "secret", "1")
            .expect("test credential");
        let server = MockServer::start();
        let demo = server.mock(|when, then| {
            when.method(GET).path("/activity/demo-test-0/streams.json");
            then.status(404);
        });
        let synced = server.mock(|when, then| {
            when.method(GET).path("/activity/i1/streams.json");
            then.status(404);
        });

        assert_eq!(queued(), vec!["i1".to_string()]);
        assert_eq!(remaining(), 1);

        let gov = Arc::new(Governor::new(1000, Box::new(NoopPolicy)));
        let transport =
            Transport::with_governor(server.base_url(), AuthMethod::ApiKey("secret"), gov).unwrap();
        run_elevation_backfill(&transport, "1");

        demo.assert_calls(0);
        assert!(synced.calls() > 0, "the synced track is still asked");
    }
}

/// Scenario: the network lifecycle is Rust's, so a pass has to react to
/// the connectivity TypeScript pushes rather than spending its
/// whole queue discovering the network is gone one request at a time.
///
/// Expected behaviour: the state is advisory. Never pushed means try, a
/// pushed offline stops the walk where it stands, and a flip back to
/// online lets the next walk run.
mod offline {
    use super::*;
    use crate::net::connectivity;

    fn queue(n: usize) -> Vec<(String, String)> {
        (0..n)
            .map(|i| (format!("a{}", i), "Ride".to_string()))
            .collect()
    }

    /// One flat point per id, which stores as unavailable rather than
    /// elevated. Whether it lands is not what these tests measure; what
    /// they measure is how many ids the walk asked about.
    fn answer(ids: &[String]) -> Vec<(String, Fetched)> {
        ids.iter()
            .map(|id| (id.clone(), Fetched::NoAltitude))
            .collect()
    }

    /// Scenario: a restore installs another library while a walk is part
    /// way through its queue.
    ///
    /// Expected behaviour: the walk ends at the next batch boundary without
    /// fetching for the old library, and its stop is not a terminal cut.
    #[test]
    fn a_restore_mid_walk_ends_it_before_the_next_batch() {
        let _serial = serial_global_state();
        connectivity::reset();
        let _first = init_global_engine("elevation_walk_first.db");
        let started_against = engine_install();
        let _second_dir = std::cell::RefCell::new(None);

        let mut asked = 0usize;
        let walk = drain_queue_with(started_against, &queue(3 * BATCH), true, |ids, _ask| {
            asked += ids.len();
            _second_dir.replace(Some(init_global_engine("elevation_walk_second.db")));
            answer(ids)
        });

        assert_ne!(engine_install(), started_against);
        assert_eq!(asked, BATCH, "no batch is fetched after the install moved");
        assert!(matches!(walk.stopped, Some(Stopped::Superseded)));
        assert_eq!(walk.unasked.len(), 2 * BATCH);
    }
}

/// What the planner says it does for `sql`, one line per step.
fn plan_of(conn: &rusqlite::Connection, sql: &str, binds: &[i64]) -> Vec<String> {
    conn.prepare(&format!("EXPLAIN QUERY PLAN {sql}"))
        .unwrap()
        .query_map(rusqlite::params_from_iter(binds), |r| r.get::<_, String>(3))
        .unwrap()
        .map(Result::unwrap)
        .collect()
}

/// Scenario: the elevation queues look for the tracks owed work among stored
/// tracks whose point bodies are large.
///
/// Expected behaviour: each queue finds its tracks from an index on the
/// track's state columns, never by scanning `gps_tracks`, so the pages read do
/// not grow with the size of the bodies.
#[test]
fn the_elevation_queues_find_their_tracks_without_scanning_bodies() {
    let engine = PersistentEngine::in_memory().expect("engine");
    let fetched = i64::from(crate::persistence::ELEVATION_STATE_FETCHED);
    let corrected = i64::from(crate::persistence::ELEVATION_SOURCE_CORRECTED);
    let queues = [
        (
            "source queue",
            ELEVATION_SOURCE_QUEUE_SQL,
            source_queue_params().to_vec(),
        ),
        (
            "held elevation",
            crate::persistence::activities::HELD_ELEVATION_SQL,
            vec![fetched, corrected],
        ),
        ("backfill queue", ELEVATION_QUEUE_SQL, vec![fetched]),
    ];
    for (name, sql, binds) in queues {
        let plan = plan_of(&engine.db, sql, &binds);
        assert!(
            plan.iter().all(|step| !step.starts_with("SCAN g")),
            "{name} scans gps_tracks: {plan:?}"
        );
        assert!(
            plan.iter()
                .any(|step| step.contains("gps_tracks") && step.contains("INDEX")),
            "{name} reads no index on gps_tracks: {plan:?}"
        );
    }
}
