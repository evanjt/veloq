//! Scenario: a list page holds one activity intervals.icu answered as an empty
//! stub beside one it served in full, and a later page serves the stub's
//! activity in full.
//!
//! Expected behaviour: the stub is marked held back with its source and
//! external id and the ordinary one is not, the stream and elevation queues
//! leave the held-back one out, the activity screen read carries the mark, and
//! a later full body clears it.

use crate::persistence::PersistentEngine;
use rusqlite::params;

#[test]
fn the_stream_queue_leaves_a_sample_library_activity_out() {
    let engine = PersistentEngine::in_memory().expect("in-memory engine");
    for id in ["demo-test-0", "i500"] {
        engine
            .db
            .execute(
                "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng, start_date)
                 VALUES (?1, 'Ride', 0, 0, 0, 0, 1740000000)",
                params![id],
            )
            .unwrap();
        engine
            .db
            .execute(
                "INSERT INTO gps_tracks (activity_id, track_data, point_count, elevation_state)
                 VALUES (?1, X'00', 10, ?2)",
                params![id, i64::from(crate::persistence::ELEVATION_STATE_UNKNOWN)],
            )
            .unwrap();
    }

    crate::persistence::streams::connect_intervals_holding_synced_rows(&engine.db);

    let queued: Vec<String> = engine
        .activities_missing_streams(3)
        .unwrap()
        .into_iter()
        .map(|gap| gap.activity_id)
        .collect();
    assert_eq!(queued, vec!["i500".to_string()]);
    assert_eq!(engine.stream_backfill_remaining(3).unwrap(), 1);
}
