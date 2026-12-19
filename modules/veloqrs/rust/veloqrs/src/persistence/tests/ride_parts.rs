//! What gave each part of a ride, from the write that stores the part to the
//! one that deletes it.

use super::{Part, Stamped, below_current, fill_missing, origin_of, origins_of, stamp, stamp_at};
use crate::GpsPoint;
use crate::net::types::StreamDto;
use crate::persistence::derivation;
use crate::persistence::{Origin, PersistentEngine, SourceKind};
use rusqlite::params;

const SERVED: &str = "i100";
const RECORDED: &str = "local-recording-r1";

fn line() -> Vec<GpsPoint> {
    (0..20)
        .map(|i| GpsPoint::new(46.5 + f64::from(i) * 0.0001, 7.25))
        .collect()
}

fn heart_rate() -> StreamDto {
    StreamDto {
        kind: "heartrate".to_string(),
        data: (0..20).map(|i| Some(120.0 + f64::from(i))).collect(),
        data2: None,
        lists: None,
    }
}

fn parts(engine: &PersistentEngine, id: &str) -> Vec<(Part, Origin)> {
    origins_of(&engine.db, id)
        .unwrap()
        .into_iter()
        .map(|stamped| (stamped.part, stamped.origin))
        .collect()
}

/// A ride intervals.icu holds with a track, heart rate, laps and a body.
fn served_ride() -> PersistentEngine {
    let mut engine = PersistentEngine::in_memory().unwrap();
    engine
        .add_activity(SERVED.to_string(), line(), "Ride".to_string())
        .unwrap();
    engine
        .store_activity_streams(SERVED, &[heart_rate()])
        .unwrap();
    engine
        .set_interval_body(SERVED, r#"{"icu_intervals":[]}"#)
        .unwrap();
    engine
        .upsert_activity_bodies_with_metrics(&[(
            SERVED.to_string(),
            1_700_000_000,
            r#"{"id":"i100","type":"Ride","start_date_local":"2023-11-14T10:00:00"}"#.to_string(),
        )])
        .unwrap();
    engine
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn every_part_reads_back_from_its_word() {
    for part in Part::ALL {
        assert_eq!(Part::parse(part.as_str()), Some(part));
    }
    assert_eq!(Part::parse("photo"), None);
}

/// Expected behaviour: one row a part, naming the later source and when it
/// took over; the same source again moves nothing.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn stamping_a_part_twice_keeps_one_row_with_the_later_origin() {
    let engine = PersistentEngine::in_memory().unwrap();
    let held = |origin, stamped_at| {
        vec![Stamped {
            part: Part::Series,
            origin,
            stamped_at,
            derivation: derivation::current(Part::Series),
        }]
    };
    stamp(&engine.db, SERVED, Part::Series, Origin::INTERVALS, 10).unwrap();
    stamp(&engine.db, SERVED, Part::Series, Origin::INTERVALS, 20).unwrap();
    assert_eq!(
        origins_of(&engine.db, SERVED).unwrap(),
        held(Origin::INTERVALS, 10)
    );

    stamp(&engine.db, SERVED, Part::Series, Origin::GARMIN, 30).unwrap();
    assert_eq!(
        origins_of(&engine.db, SERVED).unwrap(),
        held(Origin::GARMIN, 30)
    );
    assert_eq!(
        origin_of(&engine.db, SERVED, Part::Series).unwrap(),
        Some(Origin::GARMIN)
    );
    assert_eq!(origin_of(&engine.db, SERVED, Part::Track).unwrap(), None);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn removing_a_ride_leaves_none_of_its_parts_named() {
    let mut engine = served_ride();
    assert_eq!(
        parts(&engine, SERVED),
        [Part::Track, Part::Series, Part::Laps, Part::ServerFigures]
            .map(|part| (part, Origin::INTERVALS))
    );

    engine.remove_activity(SERVED).unwrap();

    assert_eq!(parts(&engine, SERVED), []);
}

/// Expected behaviour: the track and the series go with their rows, and what
/// is still stored keeps its source.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_withdrawn_part_is_no_longer_named() {
    let mut engine = served_ride();
    engine.withdraw_series(SERVED).unwrap();
    assert_eq!(origin_of(&engine.db, SERVED, Part::Series).unwrap(), None);
    assert_eq!(
        origin_of(&engine.db, SERVED, Part::Track).unwrap(),
        Some(Origin::INTERVALS)
    );

    engine.withdraw_track(SERVED).unwrap();
    assert_eq!(
        parts(&engine, SERVED),
        [Part::Laps, Part::ServerFigures].map(|part| (part, Origin::INTERVALS))
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_ride_with_no_series_names_none() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    let body = crate::FfiActivityBody {
        activity_id: RECORDED.to_string(),
        date: 1_700_000_000.0,
        raw: format!(
            r#"{{"id":"{RECORDED}","type":"Ride","start_date_local":"2023-11-14T10:00:00"}}"#
        ),
    };
    engine
        .save_provisional_activity(RECORDED, line(), &body)
        .unwrap();
    engine.store_activity_streams(RECORDED, &[]).unwrap();

    assert_eq!(parts(&engine, RECORDED), [(Part::Track, Origin::PHONE)]);
}

/// Scenario: an earlier recording's own track is put back over a damaged row,
/// and intervals.icu then sends the series the ride lacked.
///
/// Expected behaviour: the track stays the phone's, and the series are
/// intervals.icu's.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_part_put_back_by_a_repair_keeps_its_source() {
    let mut engine = served_ride();
    stamp(&engine.db, SERVED, Part::Track, Origin::PHONE, 5).unwrap();
    stamp(&engine.db, SERVED, Part::Series, Origin::PHONE, 5).unwrap();

    engine.restore_stored_track(SERVED, &line(), None).unwrap();
    engine.restore_stored_series(SERVED, &heart_rate()).unwrap();
    assert_eq!(
        origin_of(&engine.db, SERVED, Part::Track).unwrap(),
        Some(Origin::PHONE)
    );
    assert_eq!(
        origin_of(&engine.db, SERVED, Part::Series).unwrap(),
        Some(Origin::PHONE)
    );

    engine
        .store_track_series(SERVED, &[heart_rate()], None)
        .unwrap();
    assert_eq!(
        origin_of(&engine.db, SERVED, Part::Track).unwrap(),
        Some(Origin::PHONE)
    );
    assert_eq!(
        origin_of(&engine.db, SERVED, Part::Series).unwrap(),
        Some(Origin::INTERVALS)
    );
}

/// Scenario: a track on the corrected elevation takes the recorded one, and the
/// corrected one moves into the ride's series.
///
/// Expected behaviour: no part arrived, so each keeps the source it named.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_elevation_moved_into_the_series_keeps_their_source() {
    use crate::persistence::activities::SourceSettled;
    use crate::persistence::{ELEVATION_SOURCE_CORRECTED, ELEVATION_STATE_FETCHED};
    let mut engine = served_ride();
    let corrected: Vec<GpsPoint> = line()
        .iter()
        .map(|p| GpsPoint::with_elevation(p.latitude, p.longitude, 100.0))
        .collect();
    let key = SERVED.to_string();
    engine
        .add_activity(key.clone(), corrected, "Ride".to_string())
        .unwrap();
    engine
        .store_activity_streams(SERVED, &[heart_rate()])
        .unwrap();
    engine
        .record_elevation_state(&[(key.clone(), ELEVATION_STATE_FETCHED)])
        .unwrap();
    engine
        .record_elevation_source(&[(key, ELEVATION_SOURCE_CORRECTED)])
        .unwrap();
    stamp(&engine.db, SERVED, Part::Track, Origin::PHONE, 5).unwrap();
    stamp(&engine.db, SERVED, Part::Series, Origin::PHONE, 5).unwrap();

    let settled = engine.settle_elevation_source(SERVED, &[93.5; 20]).unwrap();

    assert_eq!(settled, SourceSettled::Restated);
    assert!(
        engine
            .stored_stream_kinds(SERVED)
            .unwrap()
            .iter()
            .any(|kind| kind == "fixed_altitude")
    );
    for part in [Part::Track, Part::Series] {
        assert_eq!(
            origin_of(&engine.db, SERVED, part).unwrap(),
            Some(Origin::PHONE)
        );
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_ride_of_the_sample_library_names_no_source() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    engine
        .add_activity("demo-1".to_string(), line(), "Ride".to_string())
        .unwrap();
    engine
        .store_activity_streams("demo-1", &[heart_rate()])
        .unwrap();
    fill_missing(&engine.db).unwrap();

    assert_eq!(parts(&engine, "demo-1"), []);
}

/// Expected behaviour: filling names every stored part that has no row as the
/// write would have, leaves a held row as it is, and a second fill is a no-op.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn filling_names_the_unnamed_parts_and_keeps_the_named_ones() {
    let mut engine = served_ride();
    let key = crate::persistence::health_session::key_of(SourceKind::AppleHealth, "w1");
    engine
        .add_activity(key.clone(), line(), "Run".to_string())
        .unwrap();
    engine.db.execute("DELETE FROM ride_parts", []).unwrap();
    stamp(&engine.db, SERVED, Part::Track, Origin::FILES, 7).unwrap();

    crate::persistence::ride_sources::hold_for_test(&engine.db, SERVED, SERVED);

    fill_missing(&engine.db).unwrap();
    let filled = parts(&engine, SERVED);
    assert_eq!(
        filled,
        [
            (Part::Track, Origin::FILES),
            (Part::Series, Origin::INTERVALS),
            (Part::Laps, Origin::INTERVALS),
            (Part::ServerFigures, Origin::INTERVALS),
        ]
    );
    assert_eq!(parts(&engine, &key), [(Part::Track, Origin::APPLE_HEALTH)]);
    let rows = |engine: &PersistentEngine| -> i64 {
        engine
            .db
            .query_row("SELECT COUNT(*) FROM ride_parts", params![], |r| r.get(0))
            .unwrap()
    };
    let before = rows(&engine);
    fill_missing(&engine.db).unwrap();
    assert_eq!(rows(&engine), before);
    assert_eq!(parts(&engine, SERVED), filled);
}

fn held_version(engine: &PersistentEngine, part: Part) -> i64 {
    origins_of(&engine.db, SERVED)
        .unwrap()
        .into_iter()
        .find(|stamped| stamped.part == part)
        .unwrap()
        .derivation
}

/// Expected behaviour: a part stamped now reads the version its derivation
/// holds today, and server figures, stored as served, hold none.
#[test]
fn a_part_stamped_today_reads_its_current_version() {
    let engine = served_ride();
    for part in [Part::Track, Part::Series, Part::Laps] {
        assert_eq!(held_version(&engine, part), derivation::current(part));
        assert!(derivation::current(part) >= 1);
    }
    assert_eq!(held_version(&engine, Part::ServerFigures), 0);
}

/// Scenario: a part written under version 1 is written again by the same
/// origin under version 2, and then again under version 1.
///
/// Expected behaviour: the row reads 2 with `stamped_at` as it was, and a lower
/// version never takes it back.
#[test]
fn a_rising_version_updates_the_row_and_keeps_when_it_was_first_held() {
    let engine = PersistentEngine::in_memory().unwrap();
    stamp_at(&engine.db, SERVED, Part::Track, Origin::INTERVALS, 10, 1).unwrap();
    stamp_at(&engine.db, SERVED, Part::Track, Origin::INTERVALS, 20, 2).unwrap();
    let row = |engine: &PersistentEngine| origins_of(&engine.db, SERVED).unwrap()[0];
    assert_eq!((row(&engine).derivation, row(&engine).stamped_at), (2, 10));

    stamp_at(&engine.db, SERVED, Part::Track, Origin::INTERVALS, 30, 1).unwrap();
    assert_eq!((row(&engine).derivation, row(&engine).stamped_at), (2, 10));
}

/// Scenario: a part is given by another source under the same version.
///
/// Expected behaviour: the origin and its time move, and the version is the one
/// the new write carries.
#[test]
fn a_new_origin_takes_the_version_of_its_own_write() {
    let engine = PersistentEngine::in_memory().unwrap();
    stamp_at(&engine.db, SERVED, Part::Track, Origin::INTERVALS, 10, 3).unwrap();
    stamp_at(&engine.db, SERVED, Part::Track, Origin::GARMIN, 20, 1).unwrap();
    let row = origins_of(&engine.db, SERVED).unwrap()[0];
    assert_eq!(
        (row.origin, row.stamped_at, row.derivation),
        (Origin::GARMIN, 20, 1)
    );
}

/// Expected behaviour: the rides after the cursor holding a part below its
/// version, in key order, a page at a time; a ride at the current version and
/// one with only server figures are not listed.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn below_current_pages_rides_in_key_order() {
    let engine = PersistentEngine::in_memory().unwrap();
    let current = derivation::current(Part::Series);
    stamp_at(&engine.db, "i3", Part::Series, Origin::INTERVALS, 1, 0).unwrap();
    stamp_at(&engine.db, "i1", Part::Series, Origin::INTERVALS, 1, 0).unwrap();
    stamp_at(&engine.db, "i1", Part::Track, Origin::INTERVALS, 1, 0).unwrap();
    stamp_at(
        &engine.db,
        "i2",
        Part::Series,
        Origin::INTERVALS,
        1,
        current,
    )
    .unwrap();
    stamp_at(
        &engine.db,
        "i4",
        Part::ServerFigures,
        Origin::INTERVALS,
        1,
        0,
    )
    .unwrap();

    assert_eq!(below_current(&engine.db, "", 10).unwrap(), ["i1", "i3"]);
    assert_eq!(below_current(&engine.db, "", 1).unwrap(), ["i1"]);
    assert_eq!(below_current(&engine.db, "i1", 10).unwrap(), ["i3"]);
    assert_eq!(
        below_current(&engine.db, "i3", 10).unwrap(),
        Vec::<String>::new()
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_restored_row_without_a_version_reads_zero() {
    let engine = PersistentEngine::in_memory().unwrap();
    super::restore(
        &engine.db,
        SERVED,
        &Stamped {
            part: Part::Track,
            origin: Origin::INTERVALS,
            stamped_at: 4,
            derivation: 0,
        },
    )
    .unwrap();
    assert_eq!(origins_of(&engine.db, SERVED).unwrap()[0].derivation, 0);
}
