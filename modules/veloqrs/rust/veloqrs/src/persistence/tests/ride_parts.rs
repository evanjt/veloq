//! What gave each part of a ride, from the write that stores the part to the
//! one that deletes it.

use super::{Part, origins_of, stamp_at, supplied_by};
use crate::GpsPoint;
use crate::net::types::StreamDto;
use crate::persistence::derivation;
use crate::persistence::{Origin, PersistentEngine};

const SERVED: &str = "i100";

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

/// Scenario: the phone recorded a ride and a Garmin file joined it without
/// giving a part, and the figures are intervals.icu's.
///
/// Expected behaviour: each part is named by the source that gave it, the file
/// that gave nothing is named for nothing, and a part Veloq worked out is left
/// out.
#[test]
fn the_parts_a_ride_is_read_from_name_only_the_sources_that_gave_them() {
    use crate::persistence::SourceKind;
    let engine = PersistentEngine::in_memory().unwrap();
    stamp_at(&engine.db, SERVED, Part::Track, Origin::PHONE, 10, 1).unwrap();
    stamp_at(&engine.db, SERVED, Part::Laps, Origin::PHONE, 10, 1).unwrap();
    stamp_at(&engine.db, SERVED, Part::Figures, Origin::INTERVALS, 10, 1).unwrap();
    stamp_at(&engine.db, SERVED, Part::Zones, Origin::Veloq, 10, 1).unwrap();
    stamp_at(&engine.db, SERVED, Part::Series, Origin::GARMIN, 20, 1).unwrap();
    assert_eq!(
        supplied_by(&engine.db, SERVED).unwrap(),
        vec![
            (Part::Track, SourceKind::Phone),
            (Part::Series, SourceKind::Garmin),
            (Part::Laps, SourceKind::Phone),
            (Part::Figures, SourceKind::Intervals),
        ]
    );
    assert!(supplied_by(&engine.db, "unknown").unwrap().is_empty());
}
