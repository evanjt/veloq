//! Scenario: the athlete's switch is on and intervals.icu has imported new
//! Garmin rides.
//!
//! Expected behaviour: only a ride imported after the switch was turned on and
//! within 48 hours is swapped, each once, and the first refusal or mismatch
//! turns the switch off with its reason.

use super::*;
use crate::persistence::job_runs::{BackgroundJob, RunItemRole};
use std::cell::RefCell;
use std::collections::HashMap;

const GARMIN_BODY: &str = r#"{"id":"x","source":"GARMIN_CONNECT","external_id":"18342901776"}"#;
const MANUAL_BODY: &str = r#"{"id":"y","source":"UPLOAD","external_id":"18342901777"}"#;

/// A census of activities: an id, its `created` time, its start and its body.
fn census(rows: &[(&str, Option<&str>, Option<&str>, &str)]) -> rusqlite::Connection {
    let conn = rusqlite::Connection::open_in_memory().unwrap();
    conn.execute_batch(
        "CREATE TABLE activity_census (intervals_id TEXT NOT NULL, start_date_local TEXT, created TEXT);
         CREATE TABLE activity_bodies (activity_id TEXT PRIMARY KEY, raw TEXT NOT NULL);
         CREATE TABLE ride_sources (activity_id TEXT NOT NULL, kind TEXT NOT NULL, upstream_ref TEXT NOT NULL, gone_at INTEGER);",
    )
    .unwrap();
    for (id, created, start, raw) in rows {
        conn.execute(
            "INSERT INTO activity_census (intervals_id, start_date_local, created) VALUES (?1, ?2, ?3)",
            rusqlite::params![id, start, created],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO activity_bodies (activity_id, raw) VALUES (?1, ?2)",
            rusqlite::params![id, raw],
        )
        .unwrap();
    }
    conn
}

const NOW: &str = "2026-10-26T12:00:00Z";

fn at(text: &str) -> DateTime<Utc> {
    DateTime::parse_from_rfc3339(text)
        .unwrap()
        .with_timezone(&Utc)
}

struct Store {
    settings: RefCell<HashMap<String, String>>,
    runs: RefCell<Vec<(JobRun, Vec<RunItem>)>>,
    imports: Vec<Imported>,
}

/// The experimental row with the Garmin update chosen, which a fixture starts with.
const CHOSEN: &str = r#"{"features":{"garminUpdate":true}}"#;
/// The same choice as a row written under a master switch that is off: the
/// choice never showed, so it does not count.
const UNDER_OFF_MASTER: &str = r#"{"enabled":false,"features":{"garminUpdate":true}}"#;

impl Store {
    /// A store whose switch is `switch` and whose Garmin update is chosen.
    fn new(switch: Option<&str>, imports: Vec<(&str, &str)>) -> Self {
        let store = Self {
            settings: RefCell::new(HashMap::new()),
            runs: RefCell::new(Vec::new()),
            imports: imports
                .into_iter()
                .map(|(id, when)| Imported {
                    id: id.into(),
                    when: when.into(),
                })
                .collect(),
        };
        if let Some(value) = switch {
            store.set_setting(SWITCH, value);
        }
        store.set_experimental(Some(CHOSEN));
        store
    }

    /// The experimental row as `row` gives it, or absent for `None`.
    fn set_experimental(&self, row: Option<&str>) {
        let mut settings = self.settings.borrow_mut();
        match row {
            Some(row) => settings.insert(EXPERIMENTAL_ROW.into(), row.into()),
            None => settings.remove(EXPERIMENTAL_ROW),
        };
    }
}

/// The experimental row, which holds the athlete's choices.
const EXPERIMENTAL_ROW: &str = "veloq-experimental";

impl AutoStore for Store {
    fn setting(&self, key: &str) -> Option<String> {
        self.settings.borrow().get(key).cloned()
    }
    fn set_setting(&self, key: &str, value: &str) {
        self.settings.borrow_mut().insert(key.into(), value.into());
    }
    fn record(&self, _started_at: i64, run: JobRun, items: Vec<RunItem>) {
        self.runs.borrow_mut().push((run, items));
    }
    fn recent_imports(&self, _earliest: DateTime<Utc>, _now: DateTime<Utc>) -> Vec<Imported> {
        self.imports.clone()
    }
}

fn result(outcome: FfiSwapOutcome) -> FfiSwapResult {
    FfiSwapResult {
        outcome,
        detail: Some("why".into()),
    }
}

fn run_with(store: &Store, answers: &[(&str, FfiSwapOutcome)]) -> Vec<String> {
    let sent = RefCell::new(Vec::new());
    run(store, at(NOW), |id| {
        sent.borrow_mut().push(id.to_string());
        let outcome = answers
            .iter()
            .find(|(i, _)| *i == id)
            .map_or(FfiSwapOutcome::Replaced, |(_, o)| *o);
        result(outcome)
    });
    sent.into_inner()
}

#[test]
fn a_choice_made_under_an_off_master_swaps_nothing() {
    let store = Store::new(
        Some("2026-10-26T09:00:00Z"),
        vec![("i1", "2026-10-26T10:00:00Z")],
    );
    store.set_experimental(Some(UNDER_OFF_MASTER));
    assert!(run_with(&store, &[]).is_empty());
}

#[test]
fn a_ride_imported_after_the_switch_and_within_two_days_is_swapped_once() {
    let store = Store::new(
        Some("2026-10-26T09:00:00Z"),
        vec![("i1", "2026-10-26T10:00:00Z")],
    );
    assert_eq!(run_with(&store, &[]), ["i1"]);
    assert!(
        run_with(&store, &[]).is_empty(),
        "a second pass swaps it again"
    );
}

#[test]
fn rides_imported_outside_the_swap_window_are_left_alone() {
    // (label, switch time, rides as (id, imported at), ids the swap sends)
    let cases: Vec<(&str, Store, Vec<&str>)> = vec![
        (
            "a_ride_imported_before_the_switch_is_left_alone",
            Store::new(
                Some("2026-10-26T09:00:00Z"),
                vec![
                    ("i1", "2026-10-26T08:59:59Z"),
                    ("i2", "2026-10-26T09:00:00Z"),
                ],
            ),
            vec!["i2"],
        ),
        (
            "a_ride_imported_over_forty_eight_hours_ago_is_left_alone",
            Store::new(
                Some("2026-10-20T00:00:00Z"),
                vec![
                    ("old", "2026-10-24T11:59:59Z"),
                    ("edge", "2026-10-24T12:00:00Z"),
                ],
            ),
            vec!["edge"],
        ),
    ];
    for (label, store, sent) in cases {
        assert_eq!(run_with(&store, &[]), sent, "{label}");
    }
}

#[test]
fn a_mismatch_turns_the_switch_off_and_stops_the_pass() {
    let store = Store::new(
        Some("2026-10-26T09:00:00Z"),
        vec![
            ("i1", "2026-10-26T10:00:00Z"),
            ("i2", "2026-10-26T11:00:00Z"),
        ],
    );
    let sent = run_with(&store, &[("i1", FfiSwapOutcome::Mismatch)]);
    assert_eq!(sent, ["i1"]);
    assert_eq!(store.setting(SWITCH).as_deref(), Some("false"));
    assert_eq!(store.setting(STOPPED).as_deref(), Some("mismatch"));
    assert!(run_with(&store, &[]).is_empty());
}

/// Scenario: the athlete turns the switch off while a pass is swapping, which
/// the pass does not wait for. The swap for the next ride in the window is not
/// made, and that ride is left unhandled for a later pass.
#[test]
fn turning_the_switch_off_mid_pass_stops_the_remaining_swaps() {
    let store = Store::new(
        Some("2026-10-26T09:00:00Z"),
        vec![
            ("i1", "2026-10-26T10:00:00Z"),
            ("i2", "2026-10-26T11:00:00Z"),
        ],
    );
    let sent = RefCell::new(Vec::new());
    run(&store, at(NOW), |id| {
        sent.borrow_mut().push(id.to_string());
        store.set_setting(SWITCH, "false");
        result(FfiSwapOutcome::Replaced)
    });
    assert_eq!(sent.into_inner(), ["i1"]);
    assert_eq!(store.setting(HANDLED).as_deref(), Some("i1"));
    assert!(store.setting(STOPPED).is_none());
}

/// Scenario: the Garmin update is turned off in the experimental row while a
/// pass is swapping. Its later rides are not swapped, as with the switch.
#[test]
fn turning_the_garmin_update_off_mid_pass_stops_the_remaining_swaps() {
    let store = Store::new(
        Some("2026-10-26T09:00:00Z"),
        vec![
            ("i1", "2026-10-26T10:00:00Z"),
            ("i2", "2026-10-26T11:00:00Z"),
        ],
    );
    let sent = RefCell::new(Vec::new());
    run(&store, at(NOW), |id| {
        sent.borrow_mut().push(id.to_string());
        store.set_experimental(None);
        result(FfiSwapOutcome::Replaced)
    });
    assert_eq!(sent.into_inner(), ["i1"]);
    assert_eq!(store.setting(HANDLED).as_deref(), Some("i1"));
}

/// Scenario: the athlete turns the switch off during a swap that comes back as
/// a mismatch. The mismatch is not what turned the switch off, so no stop
/// reason is written over the athlete's choice.
#[test]
fn a_mismatch_after_the_switch_is_turned_off_writes_no_stop_reason() {
    let store = Store::new(
        Some("2026-10-26T09:00:00Z"),
        vec![
            ("i1", "2026-10-26T10:00:00Z"),
            ("i2", "2026-10-26T11:00:00Z"),
        ],
    );
    let sent = RefCell::new(Vec::new());
    run(&store, at(NOW), |id| {
        sent.borrow_mut().push(id.to_string());
        store.set_setting(SWITCH, "false");
        result(FfiSwapOutcome::Mismatch)
    });
    assert_eq!(sent.into_inner(), ["i1"]);
    assert!(store.setting(STOPPED).is_none());
    assert_eq!(store.setting(SWITCH).as_deref(), Some("false"));
}

/// Scenario: a bulk import from another source stamps more rows newer than a
/// Garmin ride that intervals.icu imported inside the window.
/// Expected behaviour: the Garmin ride is still found, because the import
/// lookup filters by source before it limits the rows.
#[test]
fn a_garmin_import_is_found_behind_two_hundred_newer_rows_of_another_source() {
    let conn = census(&[(
        "garmin-ride",
        Some("2026-10-26T09:00:00Z"),
        None,
        GARMIN_BODY,
    )]);
    for i in 0..250 {
        conn.execute(
            "INSERT INTO activity_census (intervals_id, start_date_local, created) VALUES (?1, NULL, ?2)",
            rusqlite::params![format!("bulk-{i}"), format!("2026-10-26T10:{:02}:{:02}Z", i / 60, i % 60)],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO activity_bodies (activity_id, raw) VALUES (?1, ?2)",
            rusqlite::params![format!("bulk-{i}"), MANUAL_BODY],
        )
        .unwrap();
    }

    let ids: Vec<String> = recent_imports_in(&conn, at("2026-10-25T12:00:00Z"), at(NOW))
        .unwrap()
        .into_iter()
        .map(|i| i.id)
        .collect();

    assert!(ids.contains(&"garmin-ride".to_string()));
}

#[test]
fn a_ride_stored_under_a_local_key_is_found_through_its_intervals_holder() {
    let conn = census(&[("i1", Some("2026-10-26T09:00:00Z"), None, MANUAL_BODY)]);
    conn.execute("DELETE FROM activity_bodies", []).unwrap();
    conn.execute(
        "INSERT INTO activity_bodies (activity_id, raw) VALUES ('src-garmin-7', ?1)",
        [GARMIN_BODY],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO ride_sources (activity_id, kind, upstream_ref, gone_at)
         VALUES ('src-garmin-7', 'intervals', 'i1', NULL)",
        [],
    )
    .unwrap();

    let ids: Vec<String> = recent_imports_in(&conn, at("2026-10-25T12:00:00Z"), at(NOW))
        .unwrap()
        .into_iter()
        .map(|i| i.id)
        .collect();

    assert_eq!(ids, vec!["src-garmin-7".to_string()]);
}

#[test]
fn a_departed_intervals_holder_does_not_lead_to_a_body() {
    let conn = census(&[("i1", Some("2026-10-26T09:00:00Z"), None, MANUAL_BODY)]);
    conn.execute("DELETE FROM activity_bodies", []).unwrap();
    conn.execute(
        "INSERT INTO activity_bodies (activity_id, raw) VALUES ('src-garmin-7', ?1)",
        [GARMIN_BODY],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO ride_sources (activity_id, kind, upstream_ref, gone_at)
         VALUES ('src-garmin-7', 'intervals', 'i1', 5)",
        [],
    )
    .unwrap();

    assert!(
        recent_imports_in(&conn, at("2026-10-25T12:00:00Z"), at(NOW))
            .unwrap()
            .is_empty()
    );
}

/// Scenario: a pass swaps one import and another comes back in doubt.
/// Expected behaviour: the pass leaves one run whose items name both
/// activities with their outcomes, marked automatic; a pass with nothing to
/// swap leaves no run.
#[test]
fn a_pass_records_one_run_naming_each_swap_and_its_outcome() {
    let store = Store::new(
        Some("2026-10-26T09:00:00Z"),
        vec![
            ("i1", "2026-10-26T10:00:00Z"),
            ("i2", "2026-10-26T11:00:00Z"),
        ],
    );
    run_with(&store, &[("i2", FfiSwapOutcome::InDoubt)]);
    {
        let runs = store.runs.borrow();
        assert_eq!(runs.len(), 1);
        let (run, items) = &runs[0];
        assert_eq!(run.job, BackgroundJob::GarminSwap);
        assert_eq!((run.handled, run.changed, run.failed), (2, 1, 1));
        let named: Vec<(&str, RunItemRole, &str)> = items
            .iter()
            .map(|i| (i.id.as_str(), i.role, i.detail.as_str()))
            .collect();
        assert!(named.contains(&("i1", RunItemRole::Changed, "automatic")));
        assert!(named.contains(&("i2", RunItemRole::Failed, "automatic")));
        assert_eq!(items.len(), 2);
    }
    store.runs.borrow_mut().clear();
    run_with(&store, &[("i2", FfiSwapOutcome::InDoubt)]);
    assert_eq!(store.runs.borrow().len(), 1, "i2 is tried again");
    store.runs.borrow_mut().clear();
    let empty = Store::new(Some("2026-10-26T09:00:00Z"), vec![]);
    run_with(&empty, &[]);
    assert!(empty.runs.borrow().is_empty());
}
