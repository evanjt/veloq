//! A recording's `athlete_id` names only the intervals.icu account it queues
//! to. A library from the last release stamped a library id or a `garmin:`
//! name there, and the upgrade clears both.
//!
//! Expected behaviour: every row survives, an intervals.icu account stays, and
//! a library id, a `garmin:` name and an absent stamp all end as `NULL`.

use super::migration_support::*;
use rusqlite::Connection;
use tempfile::TempDir;
use veloqrs::PersistentEngine;

fn recording_insert(id: &str, athlete: &str) -> String {
    format!(
        "INSERT INTO recordings (id, fit_path, activity_type, name, start_time, \
         duration_seconds, distance_meters, created_at, upload_status, athlete_id) \
         VALUES ('{id}', 'recordings/{id}.fit', 'Ride', 'Ride {id}', 0, 3600, 20000, 8, \
         'pending', {athlete})"
    )
}

#[test]
fn an_upgrade_keeps_every_recording_and_clears_ids_that_name_no_account() {
    let _serial_state = super::serial_state();
    let release = latest_release();
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("routes.db");
    let conn = Connection::open(&path).expect("open fixture");
    conn.execute_batch(release.library.expect("the latest release has a library"))
        .expect("replay fixture");
    conn.execute_batch(&format!(
        "INSERT OR REPLACE INTO settings (key, value) VALUES ('__library_id', 'lib-0f3a');
         {}; {}; {}; {}; {};",
        recording_insert("acct", "'i5'"),
        recording_insert("garmin", "'garmin:9'"),
        recording_insert("files", "'lib-0f3a'"),
        recording_insert("bare", "NULL"),
        recording_insert("other-library", "'lib-9999'"),
    ))
    .expect("recordings under each kind of stamp");
    let before: i64 = conn
        .query_row("SELECT COUNT(*) FROM recordings", [], |r| r.get(0))
        .unwrap();
    drop(conn);

    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("open engine");
    engine.load().expect("load");
    drop(engine);

    let conn = Connection::open(&path).expect("reopen");
    let after: i64 = conn
        .query_row("SELECT COUNT(*) FROM recordings", [], |r| r.get(0))
        .unwrap();
    assert_eq!(before, after, "no recording is lost");
    let stamp = |id: &str| -> Option<String> {
        conn.query_row(
            "SELECT athlete_id FROM recordings WHERE id = ?1",
            [id],
            |r| r.get(0),
        )
        .unwrap()
    };
    assert_eq!(stamp("acct").as_deref(), Some("i5"));
    assert_eq!(stamp("garmin"), None);
    assert_eq!(stamp("files"), None);
    assert_eq!(stamp("bare"), None);
    assert_eq!(stamp("other-library").as_deref(), Some("lib-9999"));
    let upload_account = |id: &str| -> String {
        conn.query_row(
            "SELECT account_ref FROM ride_uploads WHERE activity_id = ?1",
            [format!("local-recording-{id}")],
            |r| r.get(0),
        )
        .unwrap()
    };
    assert_eq!(upload_account("acct"), "i5");
    assert_eq!(upload_account("garmin"), "");
    assert_eq!(upload_account("files"), "");
    assert_eq!(upload_account("other-library"), "lib-9999");
}
