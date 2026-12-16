//! Scenario: the athlete's switch is on and intervals.icu has imported new
//! Garmin rides.
//!
//! Expected behaviour: only a ride imported after the switch was turned on and
//! within 48 hours is swapped, each once, and the first refusal or mismatch
//! turns the switch off with its reason.

use super::*;
use std::cell::RefCell;
use std::collections::HashMap;

const GARMIN_BODY: &str = r#"{"id":"x","source":"GARMIN_CONNECT","external_id":"18342901776"}"#;
const MANUAL_BODY: &str = r#"{"id":"y","source":"UPLOAD","external_id":"18342901777"}"#;

/// A census of activities: an id, its `created` time, its start and its body.
fn census(rows: &[(&str, Option<&str>, Option<&str>, &str)]) -> rusqlite::Connection {
    let conn = rusqlite::Connection::open_in_memory().unwrap();
    conn.execute_batch(
        "CREATE TABLE activity_census (intervals_id TEXT NOT NULL, start_date_local TEXT, created TEXT);
         CREATE TABLE activity_bodies (activity_id TEXT PRIMARY KEY, raw TEXT NOT NULL);",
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
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_switch_that_is_off_swaps_nothing() {
    for value in [None, Some("false"), Some("true"), Some("")] {
        let store = Store::new(value, vec![("i1", "2026-10-26T10:00:00Z")]);
        assert!(run_with(&store, &[]).is_empty(), "{value:?}");
    }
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
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_ride_with_no_readable_import_time_is_left_alone() {
    let store = Store::new(
        Some("2026-10-20T00:00:00Z"),
        vec![("i1", "soon"), ("i2", "")],
    );
    assert!(run_with(&store, &[]).is_empty());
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

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_stop_keeps_the_outcome_as_a_token_and_not_the_engine_text() {
    for (outcome, token) in [
        (FfiSwapOutcome::Mismatch, "mismatch"),
        (FfiSwapOutcome::Refused, "refused"),
        (FfiSwapOutcome::PermissionBlocked, "permissionblocked"),
        (FfiSwapOutcome::AuthExpired, "authexpired"),
    ] {
        let store = Store::new(
            Some("2026-10-26T09:00:00Z"),
            vec![("i1", "2026-10-26T10:00:00Z")],
        );
        run_with(&store, &[("i1", outcome)]);
        assert_eq!(
            store.setting(STOPPED).as_deref(),
            Some(token),
            "{outcome:?}"
        );
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_refusal_turns_the_switch_off() {
    for outcome in [
        FfiSwapOutcome::Refused,
        FfiSwapOutcome::PermissionBlocked,
        FfiSwapOutcome::AuthExpired,
    ] {
        let store = Store::new(
            Some("2026-10-26T09:00:00Z"),
            vec![("i1", "2026-10-26T10:00:00Z")],
        );
        run_with(&store, &[("i1", outcome)]);
        assert_eq!(
            store.setting(SWITCH).as_deref(),
            Some("false"),
            "{outcome:?}"
        );
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_ride_that_could_not_be_tried_is_tried_again_by_the_next_pass() {
    for outcome in [FfiSwapOutcome::Failed, FfiSwapOutcome::GarminUnavailable] {
        let store = Store::new(
            Some("2026-10-26T09:00:00Z"),
            vec![
                ("i1", "2026-10-26T10:00:00Z"),
                ("i2", "2026-10-26T11:00:00Z"),
            ],
        );
        assert_eq!(run_with(&store, &[("i1", outcome)]), ["i1", "i2"]);
        assert_eq!(
            store.setting(SWITCH).as_deref(),
            Some("2026-10-26T09:00:00Z")
        );
        assert_eq!(run_with(&store, &[]), ["i1"]);
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_ride_that_is_not_an_exact_import_or_holds_nothing_more_is_not_asked_again() {
    for outcome in [FfiSwapOutcome::NotEligible, FfiSwapOutcome::Unchanged] {
        let store = Store::new(
            Some("2026-10-26T09:00:00Z"),
            vec![("i1", "2026-10-26T10:00:00Z")],
        );
        assert_eq!(run_with(&store, &[("i1", outcome)]), ["i1"]);
        assert!(run_with(&store, &[]).is_empty());
    }
}

/// Scenario: the experimental row holds the athlete's choices, with or without
/// a master switch from a build that had one.
/// Expected behaviour: the Garmin update counts only when it is `true` and no
/// master switch in the row is off.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_row_counts_the_garmin_update_only_when_it_is_true_and_no_master_is_off() {
    assert!(garmin_writes_chosen(Some(CHOSEN)));
    assert!(garmin_writes_chosen(Some(
        r#"{"enabled":true,"features":{"garminUpdate":true}}"#
    )));
    assert!(!garmin_writes_chosen(Some(UNDER_OFF_MASTER)));
    assert!(!garmin_writes_chosen(Some(
        r#"{"enabled":null,"features":{"garminUpdate":true}}"#
    )));
    assert!(!garmin_writes_chosen(Some(
        r#"{"features":{"garminUpdate":"true"}}"#
    )));
    assert!(!garmin_writes_chosen(Some(
        r#"{"features":{"garminUpdate":false}}"#
    )));
    assert!(!garmin_writes_chosen(Some(
        r#"{"features":{"efficiencyTrends":true}}"#
    )));
    assert!(!garmin_writes_chosen(Some("not json")));
    assert!(!garmin_writes_chosen(Some("")));
    assert!(!garmin_writes_chosen(None));
}

/// Scenario: the athlete's switch is on and a Garmin ride sits inside the
/// window, but the Garmin update is not chosen in the experimental row: absent,
/// switched off, or switched on under a master switch that is off.
/// Expected behaviour: no swap is sent and the pass writes nothing, and once the
/// row names the Garmin update on, the ride is swapped once.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_pass_sends_no_swap_until_the_garmin_update_is_chosen() {
    let unchosen = [
        None,
        Some(r#"{"features":{"garminUpdate":false}}"#),
        Some(UNDER_OFF_MASTER),
    ];
    for row in unchosen {
        let store = Store::new(
            Some("2026-10-26T09:00:00Z"),
            vec![("i1", "2026-10-26T10:00:00Z")],
        );
        store.set_experimental(row);
        assert!(run_with(&store, &[]).is_empty(), "{row:?}");
        assert_eq!(store.setting(HANDLED), None, "{row:?}");
        assert_eq!(
            store.setting(SWITCH).as_deref(),
            Some("2026-10-26T09:00:00Z"),
            "{row:?}"
        );
    }

    let store = Store::new(
        Some("2026-10-26T09:00:00Z"),
        vec![("i1", "2026-10-26T10:00:00Z")],
    );
    assert_eq!(run_with(&store, &[]), ["i1"]);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn rides_that_left_the_window_are_forgotten() {
    let mut store = Store::new(
        Some("2026-10-20T00:00:00Z"),
        vec![("i1", "2026-10-26T10:00:00Z")],
    );
    run_with(&store, &[]);
    assert_eq!(store.setting(HANDLED).as_deref(), Some("i1"));
    store.imports.clear();
    run_with(&store, &[]);
    assert_eq!(store.setting(HANDLED).as_deref(), Some(""));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_switch_value_is_the_moment_it_was_turned_on_and_false_is_off() {
    assert_eq!(
        switched_on_since("2026-10-26T09:00:00Z"),
        Some(at("2026-10-26T09:00:00Z"))
    );
    assert_eq!(switched_on_since("false"), None);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_stub_with_no_created_time_is_swapped_by_its_start_within_the_window() {
    let conn = census(&[
        ("stub", None, Some("2026-10-26T10:00:00"), GARMIN_BODY),
        ("old", None, Some("2026-10-24T11:00:00"), GARMIN_BODY),
        ("manual", None, Some("2026-10-26T10:30:00"), MANUAL_BODY),
    ]);
    let mut store = Store::new(Some("2026-10-20T00:00:00Z"), vec![]);
    store.imports = recent_imports_in(&conn, at("2026-10-24T12:00:00Z"), at(NOW)).unwrap();

    assert_eq!(run_with(&store, &[]), ["stub"]);
}

/// Scenario: the pass reads and writes the library open at an install.
/// Expected behaviour: a setting written reads back, and an empty library
/// has no imports to swap.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_install_store_keeps_settings_and_lists_no_imports_from_an_empty_library() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("auto_swap_store.db");
    let store = InstallStore(crate::persistence::engine_install());

    assert_eq!(store.setting("garmin_auto_probe"), None);
    store.set_setting("garmin_auto_probe", "on");
    assert_eq!(store.setting("garmin_auto_probe").as_deref(), Some("on"));
    assert!(
        store
            .recent_imports(at("2026-10-25T12:00:00Z"), at(NOW))
            .is_empty()
    );
}

/// Expected behaviour: a pass whose switch is off starts nothing and leaves
/// the pass free to start later.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_pass_with_the_switch_off_does_not_start() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("auto_swap_off.db");

    start(crate::persistence::engine_install());

    assert!(!ACTIVE.load(Ordering::SeqCst));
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

/// Scenario: a bulk Garmin import stamps more Garmin rides newer than a Garmin
/// ride that is still inside the window.
/// Expected behaviour: every Garmin import in the window is returned, so the
/// older one is not dropped by a row limit.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_garmin_import_is_found_behind_two_hundred_newer_garmin_imports() {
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
            rusqlite::params![format!("bulk-{i}"), GARMIN_BODY],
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

/// Scenario: intervals.icu writes `created` with an offset for one ride and in
/// UTC for another, and the first sits just before the window's start once the
/// offset is applied.
/// Expected behaviour: the window is judged on the instant, so only the ride at
/// or after its start is returned, and the text of the two stamps is not compared.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_window_is_judged_on_the_instant_across_offset_and_utc_stamps() {
    let conn = census(&[
        (
            "outside",
            Some("2026-10-24T13:00:00+02:00"),
            None,
            GARMIN_BODY,
        ),
        ("edge", Some("2026-10-24T14:00:00+02:00"), None, GARMIN_BODY),
        ("utc", Some("2026-10-26T11:00:00"), None, GARMIN_BODY),
    ]);

    let ids: Vec<String> = recent_imports_in(&conn, at("2026-10-24T12:00:00Z"), at(NOW))
        .unwrap()
        .into_iter()
        .map(|i| i.id)
        .collect();

    assert_eq!(ids, ["utc", "edge"]);
}

/// Scenario: a pass panics while it holds the latch, and a second start comes
/// in while the first is still running.
/// Expected behaviour: the second start is refused while the first holds the
/// latch, and once the panicking pass has unwound the latch is free for the
/// next start.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_pass_that_panics_frees_the_latch_for_the_next_start() {
    static LATCH: AtomicBool = AtomicBool::new(false);
    let (release, held) = std::sync::mpsc::channel::<()>();
    let worker = spawn_pass(&LATCH, move || {
        let _ = held.recv();
        panic!("the swap failed");
    })
    .expect("the latch starts free");

    assert!(spawn_pass(&LATCH, || {}).is_none(), "one pass at a time");
    release.send(()).expect("the pass is waiting");
    assert!(worker.join().is_err());

    assert!(
        spawn_pass(&LATCH, || {}).is_some(),
        "the unwound pass released the latch"
    );
}
