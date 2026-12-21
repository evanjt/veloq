//! Scenario: a library holds an intervals.icu ride with a track and streams,
//! a Garmin original and an imported file with no track.
//!
//! Expected behaviour: one row per year and source, totals by year, by source
//! and overall, and nothing for an empty library.

use super::library_status;
use crate::persistence::PersistentEngine;
use crate::persistence::SourceKind::{self, Files, Garmin, Intervals};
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
