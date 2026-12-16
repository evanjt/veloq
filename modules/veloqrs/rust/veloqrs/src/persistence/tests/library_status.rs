//! Scenario: a library holds an intervals.icu ride with a track and streams,
//! a Garmin original and an imported file with no track.
//!
//! Expected behaviour: one row per year and source, totals by year, by source
//! and overall, and nothing for an empty library.

use super::library_status;
use crate::persistence::PersistentEngine;
use crate::persistence::SourceKind::{self, Files, Garmin, HealthConnect, Intervals, Phone};
use crate::persistence::origin::garmin_source_key;
use crate::persistence::originals::keep_original;

const Y2024: i64 = 1_718_000_000;
const Y2025: i64 = 1_750_000_000;

fn add(engine: &PersistentEngine, id: &str, date: i64) {
    engine
        .db
        .execute(
            "INSERT INTO activity_metrics (activity_id, name, date, distance,
                moving_time, elapsed_time, elevation_gain, sport_type)
             VALUES (?1, ?1, ?2, 1000.0, 60, 60, 1.0, 'Ride')",
            rusqlite::params![id, date],
        )
        .unwrap();
    engine
        .db
        .execute(
            "INSERT INTO activities
                (id, sport_type, min_lat, max_lat, min_lng, max_lng, created_at, start_date)
             VALUES (?1, 'Ride', 0, 0, 0, 0, ?2, ?2)",
            rusqlite::params![id, date],
        )
        .unwrap();
}

fn hold(engine: &PersistentEngine, id: &str, kind: SourceKind, upstream: &str) {
    crate::persistence::ride_sources::record(&engine.db, id, kind, "", upstream, 1).unwrap();
}

#[test]
fn the_library_reads_by_year_and_source() {
    let engine = PersistentEngine::in_memory().unwrap();
    let empty = library_status(&engine.db).unwrap();
    assert!(empty.rows.is_empty() && empty.by_year.is_empty() && empty.by_source.is_empty());
    assert_eq!(empty.total.activities, 0);

    let garmin = garmin_source_key(77);
    add(&engine, "i1", Y2024);
    add(&engine, &garmin, Y2024 + 10);
    add(&engine, "src-file-abc", Y2025);
    hold(&engine, "i1", Intervals, "i1");
    hold(&engine, &garmin, Garmin, "77");
    hold(&engine, "src-file-abc", Files, "abc");
    engine
        .db
        .execute(
            "INSERT INTO gps_tracks (activity_id, track_data, point_count) VALUES ('i1', x'00', 1)",
            [],
        )
        .unwrap();
    engine
        .db
        .execute(
            "INSERT INTO activity_streams (activity_id, kind, data, sample_count)
             VALUES ('i1', 'watts', x'0102', 2)",
            [],
        )
        .unwrap();
    keep_original(
        &engine.db,
        &garmin,
        crate::persistence::SourceKind::Garmin,
        "fit",
        &[1, 2, 3],
        1,
    )
    .unwrap();

    let status = library_status(&engine.db).unwrap();
    let cells: Vec<_> = status
        .rows
        .iter()
        .map(|r| {
            (
                r.year,
                r.source,
                r.activities,
                r.with_track,
                r.with_streams,
                r.with_original,
            )
        })
        .collect();
    assert_eq!(
        cells,
        vec![
            (Some(2024), Some(Intervals), 1, 1, 1, 0),
            (Some(2024), Some(Garmin), 1, 0, 0, 1),
            (Some(2025), Some(Files), 1, 0, 0, 0),
        ]
    );
    assert_eq!(status.by_year[0].activities, 2);
    assert_eq!(status.by_year[0].first_start, Y2024 as f64);
    assert_eq!(status.by_year[0].last_start, (Y2024 + 10) as f64);
    let file = status
        .by_source
        .iter()
        .find(|r| r.source == Some(Files))
        .unwrap();
    assert_eq!(file.activities, 1);
    assert_eq!(status.total.activities, 3);
    assert_eq!(status.total.stream_bytes, 2.0);
    assert!(status.total.original_bytes > 0.0);
}

/// Scenario: an imported file's row also holds the Garmin original it was
/// matched with.
///
/// Expected behaviour: the row counts under Garmin, as the ride screen reads
/// the same row.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_file_row_holding_a_garmin_original_counts_under_garmin() {
    let engine = PersistentEngine::in_memory().unwrap();
    add(&engine, "src-file-abc", Y2025);
    crate::persistence::ride_sources::record(
        &engine.db,
        "src-file-abc",
        crate::persistence::SourceKind::Garmin,
        "",
        "555",
        1,
    )
    .unwrap();

    let status = library_status(&engine.db).unwrap();
    let cells: Vec<_> = status.rows.iter().map(|r| (r.year, r.source)).collect();
    assert_eq!(cells, vec![(Some(2025), Some(Garmin))]);
}

/// Scenario: rides whose key and holders disagree, and a health session.
///
/// Expected behaviour: each counts under the source that holds it, whatever
/// its key says.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_ride_counts_under_its_holders_whatever_its_key_says() {
    use crate::persistence::ride_sources::depart;
    let engine = PersistentEngine::in_memory().unwrap();
    add(&engine, "i5", Y2024);
    hold(&engine, "i5", Intervals, "i5");
    hold(&engine, "i5", Files, "digest-5");
    depart(&engine.db, Intervals, "", "i5", 3).unwrap();
    add(&engine, "src-health_connect-x", Y2024);
    hold(&engine, "src-health_connect-x", HealthConnect, "x");
    add(&engine, "local-ride", Y2024);
    hold(&engine, "local-ride", Phone, "local-ride");
    hold(&engine, "local-ride", Intervals, "i7");
    add(&engine, "i6", Y2024);
    hold(&engine, "i6", Intervals, "i6");

    let status = library_status(&engine.db).unwrap();
    let counted: Vec<_> = status
        .by_source
        .iter()
        .map(|r| (r.source, r.activities))
        .collect();
    assert_eq!(
        counted,
        vec![
            (Some(Intervals), 1),
            (Some(Files), 1),
            (Some(Phone), 1),
            (Some(HealthConnect), 1),
        ]
    );
}

fn holder_reads(engine: &mut PersistentEngine) -> (usize, usize) {
    use std::cell::Cell;
    thread_local! {
        static STATEMENTS: Cell<usize> = const { Cell::new(0) };
        static HOLDERS: Cell<usize> = const { Cell::new(0) };
    }
    fn count(sql: &str) {
        STATEMENTS.with(|n| n.set(n.get() + 1));
        if sql.contains("ride_holders") {
            HOLDERS.with(|n| n.set(n.get() + 1));
        }
    }
    STATEMENTS.with(|n| n.set(0));
    HOLDERS.with(|n| n.set(0));
    crate::test_trace::trace_statements!(engine.db, count);
    library_status(&engine.db).unwrap();
    crate::test_trace::untrace(&mut engine.db);
    (STATEMENTS.with(Cell::get), HOLDERS.with(Cell::get))
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_status_reads_every_rides_holders_in_one_query() {
    let mut engine = PersistentEngine::in_memory().unwrap();
    add(&engine, "i0", Y2024);
    hold(&engine, "i0", Intervals, "i0");
    let one = holder_reads(&mut engine);
    for n in 1..500 {
        let id = format!("i{n}");
        add(&engine, &id, Y2024);
        hold(&engine, &id, Intervals, &id);
    }
    let many = holder_reads(&mut engine);
    assert_eq!(many.1, 1);
    assert_eq!(many.0, one.0);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_library_names_each_source_with_its_reason_and_the_sum() {
    use crate::net::sync::FfiSyncErrorReason;
    use crate::persistence::library_sources::{FfiSourceKind, FfiSourceRun, add, stamp_error};
    let engine = PersistentEngine::in_memory().unwrap();
    add(&engine.db, FfiSourceKind::Intervals, None, None, 1).unwrap();
    add(&engine.db, FfiSourceKind::Garmin, None, None, 1).unwrap();
    stamp_error(
        &engine.db,
        FfiSourceKind::Garmin,
        FfiSyncErrorReason::Unauthorized,
    )
    .unwrap();

    let status = library_status(&engine.db).unwrap();
    let garmin = status
        .sources
        .iter()
        .find(|entry| entry.kind == FfiSourceKind::Garmin)
        .unwrap();
    assert_eq!(
        garmin.last_error_reason,
        Some(FfiSyncErrorReason::Unauthorized)
    );
    let intervals = status
        .sources
        .iter()
        .find(|entry| entry.kind == FfiSourceKind::Intervals)
        .unwrap();
    assert_eq!(intervals.last_error_reason, None);
    assert_eq!(intervals.run, FfiSourceRun::Idle);
    assert_eq!(status.state.failed.len(), 1);
    assert_eq!(status.state.failed[0].kind, FfiSourceKind::Garmin);
}
