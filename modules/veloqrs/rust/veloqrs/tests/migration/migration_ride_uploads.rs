//! Upload state on a library upgraded from the last release.
//!
//! Scenario: a 0.4.0 library holds a recording still waiting to upload, one
//! uploaded with the id intervals.icu gave it, and one that failed twice, and
//! this build opens it.
//!
//! Expected behaviour: each recording's ride has one `'intervals'` upload row
//! with the state, the id, the attempts and the account the recording had, and
//! no recording is lost.

use super::migration_support::*;
use rusqlite::{Connection, params};
use tempfile::TempDir;
use veloqrs::PersistentEngine;

#[test]
fn an_upgraded_library_keeps_each_recordings_upload_as_one_intervals_row() {
    let _serial_state = super::serial_state();
    let release = RELEASES
        .iter()
        .find(|r| r.user_version == 79)
        .expect("the 0.4.0 library");
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("routes.db");
    let conn = Connection::open(&path).expect("open fixture");
    replay_library(
        &conn,
        release.library.expect("the 0.4.0 release has a library"),
    );
    conn.execute_batch(
        "INSERT INTO recordings (id, fit_path, activity_type, name, start_time, duration_seconds,
                                 distance_meters, created_at, upload_status, retry_count,
                                 last_attempt_at, last_error, intervals_activity_id,
                                 engine_activity_id, engine_reconciled, athlete_id, rpe, rpe_sent)
         VALUES ('owed', 'recordings/owed.fit', 'Ride', 'Owed', 0, 3600, 20000, 1, 'pending', 0,
                 NULL, NULL, NULL, 'local-owed', 0, 'i4242', NULL, 0),
                ('landed', 'recordings/landed.fit', 'Ride', 'Landed', 0, 3600, 20000, 2,
                 'uploaded', 0, NULL, NULL, 'i9001', 'local-landed', 1, 'i4242', 6, 1),
                ('refused', 'recordings/refused.fit', 'Run', 'Refused', 0, 1800, 5000, 3,
                 'failed', 2, 1700000000000, 'the server refused the file', NULL, NULL, 0,
                 NULL, NULL, 0);",
    )
    .expect("three recordings in three upload states");
    let recordings_before = row_count(&conn, "recordings");
    drop(conn);

    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("open engine");
    engine.load().expect("load");
    drop(engine);

    let conn = Connection::open(&path).expect("reopen");
    assert_eq!(user_version(&conn), latest_version());
    assert_eq!(
        row_count(&conn, "recordings"),
        recordings_before,
        "no recording is lost"
    );

    type Row = (
        String,
        String,
        Option<String>,
        i64,
        Option<i64>,
        Option<String>,
        i64,
        i64,
        Option<i64>,
    );
    let upload_of = |activity_id: &str| -> Vec<Row> {
        conn.prepare(
            "SELECT account_ref, state, upstream_ref, attempts, last_attempt_at, last_error,
                    linked, effort_sent, confirmed_at
             FROM ride_uploads WHERE activity_id = ?1 AND target = 'intervals'",
        )
        .unwrap()
        .query_map(params![activity_id], |r| {
            Ok((
                r.get(0)?,
                r.get(1)?,
                r.get(2)?,
                r.get(3)?,
                r.get(4)?,
                r.get(5)?,
                r.get(6)?,
                r.get(7)?,
                r.get(8)?,
            ))
        })
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap()
    };

    assert_eq!(
        upload_of("local-owed"),
        vec![(
            "i4242".into(),
            "pending".into(),
            None,
            0,
            None,
            None,
            0,
            0,
            None
        )]
    );
    assert_eq!(
        upload_of("local-landed"),
        vec![(
            "i4242".into(),
            "uploaded".into(),
            Some("i9001".into()),
            0,
            None,
            None,
            1,
            1,
            None
        )]
    );
    // No engine key yet: the row sits under the key the recording's ride is
    // written under before an upload names it, and an unstamped recording
    // names no account.
    assert_eq!(
        upload_of("local-recording-refused"),
        vec![(
            String::new(),
            "failed".into(),
            None,
            2,
            Some(1_700_000_000_000),
            Some("the server refused the file".into()),
            0,
            0,
            None
        )]
    );
    // The release's own library holds recordings of its own, and each of
    // those has its one row too.
    assert_eq!(
        row_count(&conn, "ride_uploads"),
        recordings_before,
        "one upload row per recording"
    );

    // The engine reads the recording's upload from its row.
    let engine = PersistentEngine::new(path.to_str().unwrap()).expect("open engine");
    let refused = engine
        .get_recording("refused")
        .expect("read")
        .expect("the failed recording");
    assert_eq!(refused.upload_status, "failed");
    assert_eq!(refused.retry_count, 2);
    let landed = engine
        .get_recording("landed")
        .expect("read")
        .expect("the uploaded recording");
    assert_eq!(landed.intervals_ref(), Some("i9001"));
    assert!(landed.linked());
    assert!(landed.effort_sent());

    let columns: Vec<String> = conn
        .prepare("SELECT name FROM pragma_table_info('recordings')")
        .unwrap()
        .query_map([], |r| r.get(0))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    for gone in [
        "upload_status",
        "retry_count",
        "last_attempt_at",
        "last_error",
        "intervals_activity_id",
        "engine_reconciled",
        "rpe_sent",
        "upload_in_doubt",
    ] {
        assert!(
            !columns.iter().any(|c| c == gone),
            "{gone} stays on the recording after the upload is its own row"
        );
    }
}
