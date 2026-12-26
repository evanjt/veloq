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
        show_fatigue_line: false,
        supporting_metrics: supporting.iter().map(|s| s.to_string()).collect(),
        period: "1m".to_string(),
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
fn a_blob_without_the_fatigue_line_reads_it_off_and_a_written_one_persists() {
    let decoded = decode(BLOB_FROM_0_4_0).unwrap();
    assert!(!decoded.show_fatigue_line);
    assert_eq!(decoded.hero_metric, "hrv");
    let conn = settings_table();
    let stored = write(
        &conn,
        SummaryPrefs {
            show_fatigue_line: true,
            ..prefs("fitness", true, &["ftp"])
        },
    )
    .unwrap();
    assert!(stored.show_fatigue_line);
    assert!(read(&conn).show_fatigue_line);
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

/// The card as 0.4.1 stored it under its key: every field but the period.
const CHOICE_FROM_0_4_1: &str = r#"{"enabled":true,"heroMetric":"form","showSparkline":true,"showFatigueLine":true,"supportingMetrics":["rhr","ftp"]}"#;

/// Scenario: an athlete set the card on 0.4.1, before it had a period, and
/// upgrades.
///
/// Expected behaviour: the choice reads one month, and its hero, fatigue line
/// and metrics are kept.
#[test]
fn a_choice_stored_by_0_4_1_reads_one_month_and_keeps_the_rest() {
    let conn = settings_table();
    store(&conn, SUMMARY_CARD, CHOICE_FROM_0_4_1);

    let choice = read(&conn);
    assert_eq!(choice.period, "1m");
    assert_eq!(choice.hero_metric, "form");
    assert!(choice.show_fatigue_line);
    assert_eq!(choice.supporting_metrics, ["rhr", "ftp"]);
    assert_eq!(period_days(&choice.period), 30);
}

/// Scenario: a period no build offers, or one of the wrong type, is stored.
///
/// Expected behaviour: it reads one month and the rest of the choice stands.
#[test]
fn an_unknown_period_reads_one_month_and_keeps_the_choice() {
    for period in [r#""2w""#, "90", "null"] {
        let json =
            format!(r#"{{"heroMetric":"hrv","supportingMetrics":["css"],"period":{period}}}"#);
        let decoded = decode(&json).expect("the choice stands");
        assert_eq!(decoded.period, "1m", "{period}");
        assert_eq!(decoded.hero_metric, "hrv");
        assert_eq!(decoded.supporting_metrics, ["css"]);
    }
}

/// Scenario: the athlete steps the card to each period in turn.
///
/// Expected behaviour: each is stored and read back with the days it covers,
/// and an unknown one written is held to one month.
#[test]
fn each_period_is_stored_with_its_days() {
    let conn = settings_table();
    for (period, days) in [("7d", 7), ("1m", 30), ("3m", 90), ("6m", 180), ("1y", 365)] {
        let stored = write(
            &conn,
            SummaryPrefs {
                period: period.to_string(),
                ..prefs("fitness", true, &["ftp"])
            },
        )
        .unwrap();
        assert_eq!(stored.period, period);
        assert_eq!(read(&conn).period, period);
        assert_eq!(period_days(period), days);
    }
    let held = write(
        &conn,
        SummaryPrefs {
            period: "all".to_string(),
            ..prefs("fitness", true, &["ftp"])
        },
    )
    .unwrap();
    assert_eq!(held.period, "1m");
}

/// A library with the tables the default reads and nothing in them: files and
/// recordings only, no source that brings fitness.
fn library_without_fitness() -> Connection {
    let conn = settings_table();
    conn.execute_batch(
        "CREATE TABLE library_sources (kind TEXT PRIMARY KEY, enabled INTEGER NOT NULL);
         CREATE TABLE wellness_intervals (date TEXT PRIMARY KEY, ctl REAL, atl REAL);",
    )
    .unwrap();
    conn
}

fn serve_ctl_day(conn: &Connection) {
    conn.execute(
        "INSERT INTO wellness_intervals (date, ctl, atl) VALUES ('2026-12-01', 40.0, 45.0)",
        [],
    )
    .unwrap();
}

/// Scenario: an athlete records and imports files, with no source that brings
/// fitness. They change the card's period, and later connect intervals.icu
/// data that serves a day of fitness.
///
/// Expected behaviour: the card leads with the week's time and has no eFTP
/// slot. Changing the period stores no headline, so once fitness is served it
/// takes the lead by itself.
#[test]
fn a_library_without_fitness_leads_with_the_week_until_fitness_is_served() {
    let conn = library_without_fitness();
    let before = read(&conn);
    assert_eq!(before.hero_metric, "weekHours");
    assert_eq!(before.supporting_metrics, ["weekCount", "weight"]);
    assert!(!before.supporting_metrics.contains(&"ftp".to_string()));

    let stored = write(
        &conn,
        SummaryPrefs {
            period: "3m".to_string(),
            ..before.clone()
        },
    )
    .unwrap();
    assert_eq!(stored.hero_metric, "weekHours");
    assert_eq!(read(&conn).period, "3m");

    serve_ctl_day(&conn);
    let after = read(&conn);
    assert_eq!(after.hero_metric, "fitness");
    assert_eq!(after.supporting_metrics, ["ftp", "weekHours", "weight"]);
    assert_eq!(after.period, "3m");
}

#[test]
fn a_library_holding_fitness_or_connected_to_intervals_keeps_the_fitness_card() {
    let held = library_without_fitness();
    serve_ctl_day(&held);
    assert_eq!(read(&held), default_choice());

    let connected = library_without_fitness();
    connected
        .execute(
            "INSERT INTO library_sources (kind, enabled) VALUES ('intervals', 1)",
            [],
        )
        .unwrap();
    assert_eq!(read(&connected), default_choice());
}

/// Scenario: an athlete picked fitness by hand in a library with none.
///
/// Expected behaviour: the pick differs from the default, so it is stored and
/// returned unchanged.
#[test]
fn a_hero_picked_by_hand_that_differs_from_the_default_is_kept() {
    let conn = library_without_fitness();
    let picked = write(&conn, prefs("fitness", true, &["ftp", "weight"])).unwrap();
    assert_eq!(picked.hero_metric, "fitness");
    assert_eq!(read(&conn).hero_metric, "fitness");
    assert_eq!(read(&conn).supporting_metrics, ["ftp", "weight"]);
}

#[test]
fn the_week_headline_is_a_hero_the_card_can_draw() {
    assert!(HERO_METRICS.contains(&"weekHours"));
}
