use super::*;
use crate::persistence::settings::{set_settings_on, setting_from};

/// The card as the 0.4.0 settings page wrote it: `JSON.stringify` of the store.
const BLOB_FROM_0_4_0: &str = r#"{"enabled":true,"heroMetric":"hrv","showSparkline":false,"supportingMetrics":["rhr","weekCount","form"]}"#;

/// The 0.4.0 release's library, as its engine left it.
const LIBRARY_FROM_0_4_0: &str = include_str!("../../../tests/fixtures/v79_library.sql");

fn settings_table() -> Connection {
    let conn = Connection::open_in_memory().unwrap();
    conn.execute_batch(
        "CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER)",
    )
    .unwrap();
    conn
}

fn store(conn: &Connection, key: &str, value: &str) {
    set_settings_on(conn, &[(key.to_string(), value.to_string())]).unwrap();
}

fn prefs(hero: &str, sparkline: bool, supporting: &[&str]) -> SummaryPrefs {
    SummaryPrefs {
        enabled: true,
        hero_metric: hero.to_string(),
        show_sparkline: sparkline,
        supporting_metrics: supporting.iter().map(|s| s.to_string()).collect(),
    }
}

/// Scenario: an athlete set the card to HRV with no sparkline on 0.4.0 and
/// upgrades. The blob sits in the settings table of the library that release
/// wrote.
///
/// Expected behaviour: the first adoption writes the choice under the key and
/// deletes the blob. A second finds nothing to adopt, and a later edit is what
/// the card reads, never the blob.
#[test]
fn a_blob_written_by_0_4_0_is_adopted_once_and_not_read_again() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = tempfile::TempDir::new().unwrap();
    let path = dir.path().join("library.db");
    {
        let seed = Connection::open(&path).unwrap();
        seed.execute_batch(LIBRARY_FROM_0_4_0).unwrap();
        store(&seed, LEGACY_SUMMARY_CARD, BLOB_FROM_0_4_0);
    }
    let engine = crate::persistence::PersistentEngine::new(path.to_str().unwrap()).unwrap();
    let conn = &engine.db;

    assert!(adopt_legacy(conn).unwrap());

    let adopted = prefs("hrv", false, &["rhr", "weekCount", "form"]);
    assert_eq!(read(conn), adopted);
    assert_eq!(setting_from(conn, LEGACY_SUMMARY_CARD).unwrap(), None);
    assert_eq!(
        decode(&setting_from(conn, SUMMARY_CARD).unwrap().unwrap()),
        Some(adopted)
    );

    assert!(!adopt_legacy(conn).unwrap());
    let edited = write(conn, prefs("form", true, &["ftp"])).unwrap();
    assert!(!adopt_legacy(conn).unwrap());
    assert_eq!(read(conn), edited);
    assert_eq!(edited.hero_metric, "form");

    crate::persistence::read_cache::close();
}

/// Scenario: the card was edited on this build, then a backup taken on 0.4.0
/// is restored, which writes the blob back.
///
/// Expected behaviour: the restored blob is the newer choice and wins once.
#[test]
fn a_restored_blob_is_taken_over_the_key() {
    let conn = settings_table();
    write(&conn, prefs("form", true, &["ftp"])).unwrap();
    store(&conn, LEGACY_SUMMARY_CARD, BLOB_FROM_0_4_0);

    assert_eq!(read(&conn).hero_metric, "hrv");
    assert!(adopt_legacy(&conn).unwrap());
    assert_eq!(read(&conn).hero_metric, "hrv");
    assert_eq!(setting_from(&conn, LEGACY_SUMMARY_CARD).unwrap(), None);
}

#[test]
fn a_blob_that_is_not_a_choice_is_dropped_and_the_key_kept() {
    let conn = settings_table();
    let kept = write(&conn, prefs("hrv", true, &["rhr"])).unwrap();
    store(&conn, LEGACY_SUMMARY_CARD, r#"{"heroMetric":"altitude"}"#);

    assert!(adopt_legacy(&conn).unwrap());

    assert_eq!(read(&conn), kept);
    assert_eq!(setting_from(&conn, LEGACY_SUMMARY_CARD).unwrap(), None);
}

#[test]
fn nothing_stored_reads_the_default_and_adopts_nothing() {
    let conn = settings_table();
    assert!(!adopt_legacy(&conn).unwrap());
    assert_eq!(read(&conn), default_choice());
    assert_eq!(stored_choice(&conn), None);
}

/// Scenario: a 0.3.x build let weight be the hero; the card draws only three.
///
/// Expected behaviour: the hero becomes fitness and the rest is kept.
#[test]
fn a_hero_the_card_cannot_draw_becomes_fitness() {
    let decoded =
        decode(r#"{"enabled":false,"heroMetric":"weight","supportingMetrics":["css"]}"#).unwrap();
    assert_eq!(decoded.hero_metric, "fitness");
    assert!(!decoded.enabled);
    assert!(decoded.show_sparkline, "a field left out takes the default");
    assert_eq!(decoded.supporting_metrics, ["css"]);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_value_of_the_wrong_shape_is_no_choice() {
    for bad in [
        "not json",
        "[]",
        r#"{"enabled":"yes"}"#,
        r#"{"supportingMetrics":"ftp"}"#,
        r#"{"supportingMetrics":["ftp","altitude"]}"#,
    ] {
        assert_eq!(decode(bad), None, "{bad}");
    }
}

#[test]
fn a_written_choice_keeps_four_known_metrics_once_each() {
    let conn = settings_table();
    let stored = write(
        &conn,
        prefs(
            "hrv",
            true,
            &[
                "ftp",
                "ftp",
                "altitude",
                "rhr",
                "weekHours",
                "weight",
                "css",
            ],
        ),
    )
    .unwrap();
    assert_eq!(
        stored.supporting_metrics,
        ["ftp", "rhr", "weekHours", "weight"]
    );
    assert_eq!(read(&conn), stored);
}
