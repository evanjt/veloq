//! Scenario: a ride arrives with no wall clock of its own, and the library
//! holds rides around it.
//!
//! Expected behaviour: the zone is taken from the nearest ride within a few
//! days whose source gave both clocks, never from a ride whose zone was itself
//! guessed or from a file stored at its UTC start.

use super::{INFERRED_KEY, NEIGHBOUR_SECS, library_offset};
use crate::persistence::PersistentEngine;

const START: i64 = 1_780_866_000;
const HOUR: i64 = 3_600;

fn engine() -> PersistentEngine {
    PersistentEngine::in_memory().expect("in-memory engine")
}

/// A ride that started at the UTC instant `utc` on a wall clock `offset`
/// ahead, its body carrying `extra` fields.
fn ride(engine: &PersistentEngine, key: &str, utc: i64, offset: i64, extra: &str) {
    let stamp = chrono::DateTime::from_timestamp(utc, 0)
        .unwrap()
        .format("%Y-%m-%dT%H:%M:%SZ");
    engine
        .db
        .execute(
            "INSERT INTO activity_bodies (activity_id, date, raw) VALUES (?1, ?2, ?3)",
            rusqlite::params![
                key,
                utc + offset,
                format!(r#"{{"type":"Run","start_date":"{stamp}"{extra}}}"#)
            ],
        )
        .unwrap();
}

fn keep_original(engine: &PersistentEngine, key: &str) {
    engine
        .db
        .execute(
            "INSERT INTO ride_originals
                (activity_id, source, format, raw_len, sha256, body, kept_at, body_codec, lost_at)
             VALUES (?1, 'files', 'gpx', 1, ?2, X'00', 1, 'deflate', NULL)",
            rusqlite::params![key, vec![0u8; 32]],
        )
        .unwrap();
}

#[test]
fn the_nearest_ride_with_both_clocks_gives_the_zone() {
    let engine = engine();
    ride(&engine, "far", START - 2 * 86_400, 2 * HOUR, "");
    ride(&engine, "near", START + 5 * HOUR, 10 * HOUR, "");
    assert_eq!(library_offset(&engine.db, START).unwrap(), Some(10 * HOUR));
}

#[test]
fn a_library_with_no_ride_close_enough_gives_none() {
    let engine = engine();
    assert_eq!(library_offset(&engine.db, START).unwrap(), None);
    ride(&engine, "old", START - NEIGHBOUR_SECS - 1, 10 * HOUR, "");
    ride(&engine, "later", START + NEIGHBOUR_SECS + 1, 10 * HOUR, "");
    assert_eq!(library_offset(&engine.db, START).unwrap(), None);
    ride(&engine, "edge", START + NEIGHBOUR_SECS, -5 * HOUR, "");
    assert_eq!(library_offset(&engine.db, START).unwrap(), Some(-5 * HOUR));
}

#[test]
fn a_guessed_zone_is_never_taken_as_a_neighbour() {
    let engine = engine();
    ride(
        &engine,
        "guessed",
        START + HOUR,
        HOUR,
        &format!(r#","{INFERRED_KEY}":true"#),
    );
    ride(&engine, "given", START + 2 * 86_400, 10 * HOUR, "");
    assert_eq!(library_offset(&engine.db, START).unwrap(), Some(10 * HOUR));
}

#[test]
fn a_file_stored_at_its_utc_start_is_not_a_zone() {
    let engine = engine();
    ride(&engine, "src-file-old", START + HOUR, 0, "");
    keep_original(&engine, "src-file-old");
    assert_eq!(library_offset(&engine.db, START).unwrap(), None);
    // A synced ride in UTC with no file behind it is a zone of zero.
    ride(&engine, "i1", START + 2 * HOUR, 0, "");
    assert_eq!(library_offset(&engine.db, START).unwrap(), Some(0));
}
