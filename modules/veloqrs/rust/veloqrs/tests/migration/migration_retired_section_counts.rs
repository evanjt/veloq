//! Scenario: a library written by each release in the field, holding retired
//! sections, is opened by this build, which stores the retired screen's two
//! counts.
//!
//! Expected behaviour: every ledger row survives, and the stored counts are
//! the retired list's length and how many of it hold an archived row.

use super::migration_support::*;
use rusqlite::Connection;
use tempfile::TempDir;
use veloqrs::PersistentEngine;

const DEPARTURES: &str = "
    INSERT INTO section_history (section_id, kind, details) VALUES
        ('gone_dissolved', 'formed', NULL),
        ('gone_dissolved', 'dissolved', NULL),
        ('gone_dissolved', 'archived', '{}'),
        ('gone_merged', 'merged', '{\"into\":\"elsewhere\"}'),
        ('gone_unnamed', 'superseded', '{}');";

#[test]
fn an_upgrade_from_every_release_stores_the_retired_counts() {
    let _serial = super::serial_state();
    let mut upgraded = 0;
    for release in RELEASES.iter().filter(|release| release.library.is_some()) {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("library.db");
        let before = {
            let conn = Connection::open(&path).unwrap();
            conn.execute_batch(release.library.unwrap()).unwrap();
            conn.execute_batch(DEPARTURES).unwrap();
            row_count(&conn, "section_history")
        };

        let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("open");
        engine.load().expect("load");
        let listed = engine.retired_sections();
        let data = engine.get_routes_screen_data(veloqrs::FfiRoutesScreenQuery::default());
        drop(engine);

        let conn = Connection::open(&path).unwrap();
        assert_eq!(user_version(&conn), latest_version(), "{}", release.name);
        assert_eq!(
            row_count(&conn, "section_history"),
            before,
            "{}: every ledger row is kept",
            release.name
        );
        let archived = listed
            .iter()
            .filter(|r| {
                conn.query_row(
                    "SELECT 1 FROM section_history WHERE section_id = ?1 AND kind = 'archived'",
                    [&r.section_id],
                    |_| Ok(()),
                )
                .is_ok()
            })
            .count() as u32;
        assert!(
            listed.iter().any(|r| r.section_id == "gone_dissolved")
                && listed.iter().any(|r| r.section_id == "gone_merged"),
            "{}: the sections that left are listed",
            release.name
        );
        assert_eq!(
            (data.ledger_retired_count, data.archived_retired_count),
            (listed.len() as u32, archived),
            "{}: the stored counts are the retired list's",
            release.name
        );
        upgraded += 1;
    }
    assert!(upgraded > 0, "a release with a library fixture");
}
