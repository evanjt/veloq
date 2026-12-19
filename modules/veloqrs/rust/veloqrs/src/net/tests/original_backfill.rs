//! Scenario: activities linked to intervals.icu are synced and the original
//! file of each is asked for. A mock server serves a FIT body for one, 404 for
//! another and fails a third.
//!
//! Expected behaviour: the served file is kept byte for byte with its digest,
//! the 404 is recorded as having no file and not asked again, and the failure
//! stays owed.

use super::*;
use crate::net::stream_backfill::series_permission;
use crate::persistence::PersistentEngine;
use crate::persistence::originals::{keep_original, original_of, stored_original_of};
use crate::persistence::recorded_climbs;
use httpmock::prelude::*;

fn fit_body() -> Vec<u8> {
    let mut b = vec![14u8, 0x10, 0, 0, 0, 0, 0, 0];
    b.extend_from_slice(b".FIT");
    b.extend((0..600u32).map(|i| (i % 253) as u8));
    b
}

fn add(engine: &PersistentEngine, id: &str, upstream: &str, date: i64) {
    engine
        .db
        .execute(
            "INSERT INTO activities
                (id, sport_type, min_lat, max_lat, min_lng, max_lng, created_at, start_date)
             VALUES (?1, 'Ride', 0, 0, 0, 0, ?2, ?2)",
            rusqlite::params![id, date],
        )
        .unwrap();
    if !upstream.is_empty() {
        crate::persistence::ride_sources::record(
            &engine.db,
            id,
            crate::persistence::SourceKind::Intervals,
            "",
            upstream,
            date,
        )
        .unwrap();
    }
}

fn transport(base: String) -> crate::net::transport::Transport {
    let gov = std::sync::Arc::new(crate::net::governor::Governor::new(
        1000,
        Box::new(crate::net::governor::NoopPolicy),
    ));
    crate::net::transport::Transport::with_governor(
        base,
        crate::net::governor::AuthMethod::ApiKey("k"),
        gov,
    )
    .unwrap()
}

fn pass(server: &MockServer, engine: &PersistentEngine) -> Applied {
    let session = crate::net::live_source(transport(server.base_url()), String::new());
    let queue = originals_owed(&engine.db).unwrap();
    let results = crate::runtime::block_on(fetch_batch(&session, &queue));
    apply_batch(&engine.db, &results, 7).unwrap()
}

#[test]
fn a_served_file_is_kept_exactly_and_an_absent_one_is_not_asked_again() {
    let engine = PersistentEngine::in_memory().unwrap();
    add(&engine, "i1", "i1", 300);
    add(&engine, "i2", "i2", 200);
    add(&engine, "i3", "i3", 100);
    let server = MockServer::start();
    let fit = fit_body();
    let sent = fit.clone();
    let served = server.mock(|when, then| {
        when.method(GET).path("/activity/i1/file");
        then.status(200).body(sent);
    });
    let missing = server.mock(|when, then| {
        when.method(GET).path("/activity/i2/file");
        then.status(404);
    });
    let mut failing = server.mock(|when, then| {
        when.method(GET).path("/activity/i3/file");
        then.status(500);
    });

    let first = pass(&server, &engine);

    assert_eq!(first, Applied { kept: 1, absent: 1 });
    assert_eq!(original_of(&engine.db, "i1").unwrap(), Some(fit.clone()));
    let stored = stored_original_of(&engine.db, "i1").unwrap().unwrap();
    assert_eq!(stored.source, ORIGINAL_SOURCE.as_str());
    assert_eq!(stored.format, "fit");
    assert_eq!(stored.raw_len as usize, fit.len());
    let digest: Vec<u8> = engine
        .db
        .query_row(
            "SELECT sha256 FROM ride_originals WHERE activity_id = 'i1'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(digest, crate::remote::digest::sha256(&[&fit]).to_vec());
    let owed: Vec<String> = originals_owed(&engine.db)
        .unwrap()
        .into_iter()
        .map(|o| o.activity_id)
        .collect();
    assert_eq!(owed, vec!["i3".to_string()], "the failure is still owed");

    failing.delete();
    let again = server.mock(|when, then| {
        when.method(GET).path("/activity/i3/file");
        then.status(200).body(vec![1u8, 2, 3]);
    });
    let second = pass(&server, &engine);

    assert_eq!(second, Applied { kept: 1, absent: 0 });
    served.assert_calls(1);
    missing.assert_calls(1);
    again.assert_calls(1);
    assert!(originals_owed(&engine.db).unwrap().is_empty());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_activity_with_an_original_or_no_upstream_link_is_not_owed() {
    let engine = PersistentEngine::in_memory().unwrap();
    add(&engine, "kept", "u1", 3);
    add(&engine, "demo-1", "u2", 2);
    engine
        .db
        .execute(
            "INSERT INTO activities
                (id, sport_type, min_lat, max_lat, min_lng, max_lng, created_at, start_date)
             VALUES ('local-1', 'Ride', 0, 0, 0, 0, 1, 1)",
            [],
        )
        .unwrap();
    keep_original(
        &engine.db,
        "kept",
        crate::persistence::SourceKind::Garmin,
        "fit",
        &fit_body(),
        1,
    )
    .unwrap();
    assert!(originals_owed(&engine.db).unwrap().is_empty());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_file_is_labelled_by_its_own_bytes() {
    assert_eq!(format_of(&fit_body()), "fit");
    assert_eq!(
        format_of(b"<?xml version=\"1.0\"?><gpx version=\"1.1\"></gpx>"),
        "gpx"
    );
    assert_eq!(
        format_of(b"<?xml version=\"1.0\"?><TrainingCenterDatabase></TrainingCenterDatabase>"),
        "tcx"
    );
    assert_eq!(format_of(&[1, 2, 3]), "bin");
}

#[test]
fn the_originals_pass_starts_at_any_size_and_only_the_stop_holds_it() {
    let may = |owed: usize, held: bool, running: bool| {
        should_autostart(owed, series_permission(held), running)
    };
    assert!(may(10_000, false, false));
    assert!(!may(0, false, false));
    assert!(!may(5, false, true));
    assert!(!may(1, true, false));
    assert!(!may(10_000, true, false));
}

#[test]
fn the_climb_files_are_asked_for_at_any_size_but_never_past_the_stop() {
    assert!(climbs_may_start(3, SeriesPermission::Granted));
    assert!(climbs_may_start(10_000, SeriesPermission::Granted));
    assert!(!climbs_may_start(3, SeriesPermission::Held));
    assert!(!climbs_may_start(0, SeriesPermission::Granted));
}

/// A FIT file whose session states `ascent` metres, or states none.
fn climbing_fit(ascent: Option<u16>) -> Vec<u8> {
    let mut ride = crate::fit::synthetic::outdoor_ride();
    ride.totals.ascent = ascent;
    ride.to_fit()
}

fn body(engine: &mut PersistentEngine, id: &str, gain: f64, corrected: bool) {
    let raw = serde_json::json!({
        "id": id,
        "type": "Ride",
        "total_elevation_gain": gain,
        "use_elevation_correction": corrected,
    })
    .to_string();
    add(engine, id, id, 300);
    engine
        .upsert_activity_bodies_with_metrics(&[(id.to_string(), 300, raw)])
        .unwrap();
}

/// The climb the feed card draws and the one the period totals sum.
fn climb_of(engine: &PersistentEngine, id: &str) -> (Option<f64>, f64) {
    let raw = engine.get_activity_body(id).unwrap();
    let card = crate::persistence::activity::feed_card(|| None, id, None, &raw, false, None)
        .expect("a card");
    let total = engine
        .db
        .query_row(
            "SELECT elevation_gain FROM activity_metrics WHERE activity_id = ?1",
            [id],
            |r| r.get(0),
        )
        .unwrap();
    (card.elevation_gain, total)
}

fn serve(server: &MockServer, id: &str, file: Vec<u8>) {
    server.mock(|when, then| {
        when.method(GET).path(format!("/activity/{id}/file"));
        then.status(200).body(file);
    });
}

/// Expected behaviour: a corrected activity reads its own file's total, on the
/// card and in the totals, through a later sync of the same figure, and an
/// uncorrected one keeps the figure it was sent with.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_corrected_climb_reads_the_total_its_file_recorded() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    body(&mut engine, "i1", 160.0, true);
    body(&mut engine, "i2", 200.0, false);
    let server = MockServer::start();
    serve(&server, "i1", climbing_fit(Some(118)));
    serve(&server, "i2", climbing_fit(Some(90)));

    pass(&server, &engine);

    assert_eq!(climb_of(&engine, "i1"), (Some(118.0), 118.0));
    assert_eq!(climb_of(&engine, "i2"), (Some(200.0), 200.0));

    body_again(&mut engine, "i1", 160.0);
    assert_eq!(climb_of(&engine, "i1"), (Some(118.0), 118.0));
    assert_eq!(engine.activity_metrics["i1"].elevation_gain, 118.0);
    let kept: f64 = engine
        .db
        .query_row(
            "SELECT json_extract(raw, '$.intervals_elevation_gain')
             FROM activity_bodies WHERE activity_id = 'i1'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(kept, 160.0, "the figure sent is kept beside it");
}

/// A later sync writing the same corrected body over the settled one.
fn body_again(engine: &mut PersistentEngine, id: &str, gain: f64) {
    let raw = serde_json::json!({
        "id": id,
        "type": "Ride",
        "total_elevation_gain": gain,
        "use_elevation_correction": true,
    })
    .to_string();
    engine
        .upsert_activity_bodies_with_metrics(&[(id.to_string(), 300, raw)])
        .unwrap();
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn only_a_corrected_activity_owes_its_recorded_climb() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    body(&mut engine, "i1", 160.0, true);
    body(&mut engine, "i2", 200.0, false);

    let owed: Vec<String> = recorded_climbs::owed(&engine.db)
        .unwrap()
        .into_iter()
        .map(|climb| climb.activity_id)
        .collect();

    assert_eq!(owed, vec!["i1".to_string()]);
}

/// Scenario: the request for the file never reaches the server.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_climb_whose_file_did_not_arrive_stays_owed_as_sent() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    body(&mut engine, "i1", 160.0, true);
    let server = MockServer::start();
    server.mock(|when, then| {
        when.method(GET).path("/activity/i1/file");
        then.status(500);
    });

    pass(&server, &engine);

    assert_eq!(climb_of(&engine, "i1"), (Some(160.0), 160.0));
    assert_eq!(recorded_climbs::owed(&engine.db).unwrap().len(), 1);
}

/// A file with no session total is counted from its own altitudes, and one
/// with no altitude either shows no climb.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_file_with_no_total_is_counted_and_one_with_no_altitude_has_no_climb() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    body(&mut engine, "i1", 160.0, true);
    body(&mut engine, "i2", 90.0, true);
    let flat = crate::fit::synthetic::indoor_ride().to_fit();
    let mut climbing = crate::fit::synthetic::outdoor_ride();
    climbing.totals.ascent = None;
    for (i, sample) in climbing.samples.iter_mut().enumerate() {
        sample.altitude = Some(400.0 + 5.0 * i as f64);
    }
    let points: Vec<tracematch::GpsPoint> = climbing
        .samples
        .iter()
        .filter_map(|s| s.altitude)
        .map(|altitude| tracematch::GpsPoint::with_elevation(0.0, 0.0, altitude))
        .collect();
    let counted = tracematch::geo_utils::elevation_stats(&points).unwrap().0;
    let server = MockServer::start();
    serve(&server, "i1", climbing.to_fit());
    serve(&server, "i2", flat);

    pass(&server, &engine);

    let first = climb_of(&engine, "i1").1;
    assert!(
        counted > 0.0 && (first - counted).abs() < 0.5,
        "{first} {counted}"
    );
    assert_eq!(climb_of(&engine, "i2"), (None, 0.0));
}

/// A kept original answers with no request, and so does a library with no file
/// upstream and no altitude.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_kept_original_or_a_known_absence_settles_with_no_request() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    body(&mut engine, "i1", 160.0, true);
    body(&mut engine, "i2", 90.0, true);
    keep_original(
        &engine.db,
        "i1",
        ORIGINAL_SOURCE,
        "fit",
        &climbing_fit(Some(118)),
        7,
    )
    .unwrap();
    mark_original_absent(&engine.db, "i2", 7).unwrap();

    assert!(
        recorded_climbs::owed(&engine.db)
            .unwrap()
            .iter()
            .all(|c| c.local)
    );
    assert!(recorded_climbs::settle(&engine.db, "i1", 8).unwrap());
    assert!(recorded_climbs::settle(&engine.db, "i2", 8).unwrap());
    assert!(!recorded_climbs::settle(&engine.db, "i1", 9).unwrap());

    assert_eq!(climb_of(&engine, "i1"), (Some(118.0), 118.0));
    assert_eq!(climb_of(&engine, "i2"), (None, 0.0));
}

/// The census naming `id` at `version`, as a sync writes it.
fn census(engine: &mut PersistentEngine, id: &str, version: &str) {
    engine
        .record_activity_census(
            "i-athlete",
            &[crate::net::types::ActivityCensusEntry {
                id: id.to_string(),
                start_date_local: None,
                created: None,
                icu_sync_date: Some(version.to_string()),
                has_latlng: true,
                has_series: true,
            }],
        )
        .unwrap();
}

/// One pass over the files the climbs wait on.
fn climb_pass(server: &MockServer, engine: &PersistentEngine) {
    let session = crate::net::live_source(transport(server.base_url()), String::new());
    let queue = queue_of(
        &recorded_climbs::owed(&engine.db).unwrap(),
        Vec::new(),
        false,
    );
    let results = crate::runtime::block_on(fetch_batch(&session, &queue));
    apply_batch(&engine.db, &results, 7).unwrap();
}

/// Scenario: a settled ride's file is replaced at intervals.icu with one of
/// another climb.
///
/// Expected behaviour: the climb is owed again, the new file is asked for and
/// its total shown, and the earlier file is still held.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_replaced_file_settles_the_climb_again() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    body(&mut engine, "i1", 160.0, true);
    census(&mut engine, "i1", "2026-06-01T10:00:00Z");
    let server = MockServer::start();
    let mut first = server.mock(|when, then| {
        when.method(GET).path("/activity/i1/file");
        then.status(200).body(climbing_fit(Some(118)));
    });
    climb_pass(&server, &engine);
    assert_eq!(climb_of(&engine, "i1"), (Some(118.0), 118.0));

    first.delete();
    serve(&server, "i1", climbing_fit(Some(90)));
    census(&mut engine, "i1", "2026-06-02T10:00:00Z");
    assert!(!recorded_climbs::settle(&engine.db, "i1", 8).unwrap());
    climb_pass(&server, &engine);

    assert_eq!(climb_of(&engine, "i1"), (Some(90.0), 90.0));
    assert!(recorded_climbs::owed(&engine.db).unwrap().is_empty());
    assert_eq!(
        original_of(&engine.db, "i1").unwrap(),
        Some(climbing_fit(Some(90)))
    );
    assert_eq!(
        crate::persistence::originals::extra_originals_of(&engine.db, "i1").unwrap(),
        vec![climbing_fit(Some(118))]
    );
}

/// An edit that moves the version and leaves the file asks once more and holds
/// one copy, and a request that fails leaves the figure shown and owed.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_moved_version_keeps_one_copy_and_waits_for_its_file() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    body(&mut engine, "i1", 160.0, true);
    census(&mut engine, "i1", "2026-06-01T10:00:00Z");
    let server = MockServer::start();
    let mut served = server.mock(|when, then| {
        when.method(GET).path("/activity/i1/file");
        then.status(200).body(climbing_fit(Some(118)));
    });
    climb_pass(&server, &engine);

    census(&mut engine, "i1", "2026-06-02T10:00:00Z");
    climb_pass(&server, &engine);
    served.assert_calls(2);
    assert!(recorded_climbs::owed(&engine.db).unwrap().is_empty());
    assert!(
        crate::persistence::originals::extra_originals_of(&engine.db, "i1")
            .unwrap()
            .is_empty()
    );

    served.delete();
    server.mock(|when, then| {
        when.method(GET).path("/activity/i1/file");
        then.status(500);
    });
    census(&mut engine, "i1", "2026-06-03T10:00:00Z");
    climb_pass(&server, &engine);
    assert_eq!(climb_of(&engine, "i1"), (Some(118.0), 118.0));
    assert_eq!(recorded_climbs::owed(&engine.db).unwrap().len(), 1);
}

/// Scenario: the download ask prices the original files an athlete still owes
/// at one flat rate, whatever their format.
///
/// Expected behaviour: nothing owed costs nothing, each owed original costs one
/// rate, and a count too large for the price saturates rather than wraps.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn each_owed_original_is_priced_at_the_one_flat_rate() {
    assert_eq!(owed_original_bytes(0), 0);
    assert_eq!(owed_original_bytes(1), WIRE_BYTES_PER_ORIGINAL);
    assert_eq!(owed_original_bytes(1_000), 1_000 * WIRE_BYTES_PER_ORIGINAL);
    assert_eq!(owed_original_bytes(u64::MAX), u64::MAX);
}

#[test]
fn a_pause_holds_the_pass_until_the_athlete_lifts_it_and_the_series_stop_is_separate() {
    let engine = PersistentEngine::in_memory().unwrap();
    assert!(!originals_paused(&engine.db).unwrap());
    assert_eq!(
        effective_permission(&engine.db).unwrap(),
        SeriesPermission::Granted
    );

    engine.set_setting(ORIGINALS_HOLD_KEY, "held").unwrap();
    assert!(originals_paused(&engine.db).unwrap());
    assert_eq!(
        effective_permission(&engine.db).unwrap(),
        SeriesPermission::Held
    );
    assert!(!should_autostart(
        5,
        effective_permission(&engine.db).unwrap(),
        false
    ));
    assert!(
        !crate::net::stream_backfill::autostart_held(&engine.db).unwrap(),
        "pausing the originals does not stop the series download"
    );

    engine.delete_setting(ORIGINALS_HOLD_KEY).unwrap();
    assert_eq!(
        effective_permission(&engine.db).unwrap(),
        SeriesPermission::Granted
    );
}
