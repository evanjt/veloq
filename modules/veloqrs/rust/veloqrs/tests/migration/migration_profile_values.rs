//! Scenario: a library from the 0.4.0 release, at schema 79, is opened by the
//! build that keeps the athlete's own profile values.
//!
//! Expected behaviour: the upgraded library starts with no profile
//! values, and the released library's intervals.icu profile body is
//! kept and still answers the athlete's id. Weight and resting heart rate now
//! resolve from the library's wellness days, so the resolved profile answers
//! even for a library with no stored body.

use super::migration_support;
use super::released_upgrades::{open_read_only, upgraded_040};

use migration_support::*;
use rusqlite::Connection;
use tempfile::TempDir;
use veloqrs::PersistentEngine;

#[test]
fn an_upgraded_library_starts_with_no_profile_values() {
    let _serial = super::serial_state();
    let dir = TempDir::new().unwrap();
    let released = upgraded_040();
    let conn = open_read_only(&released.before);
    assert!(!tables_at(&conn).contains(&"profile_values".to_string()));
    let body = veloqrs::persistence::settings::athlete_profile_from(&conn);
    let body_id = body
        .as_deref()
        .and_then(|raw| serde_json::from_str::<serde_json::Value>(raw).ok())
        .and_then(|value| {
            value
                .get("id")
                .and_then(|id| id.as_str().map(str::to_string))
        });
    drop(conn);
    let path = released.copy_after_into(dir.path());

    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("open");
    engine.load().expect("load");
    drop(engine);

    let conn = Connection::open(&path).unwrap();
    assert_eq!(user_version(&conn), latest_version());
    assert_eq!(row_count(&conn, "profile_values"), Some(0));
    assert_eq!(
        veloqrs::persistence::settings::athlete_profile_from(&conn),
        body,
        "the released profile body is kept as it was"
    );
    assert_eq!(
        veloqrs::persistence::profile::athlete_profile(&conn).and_then(|profile| profile.id),
        body_id,
        "the released profile answers the id it did"
    );
}
