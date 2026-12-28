//! Each method answers what the app's own read answers.

use super::examples::parse_asked_record;
use super::*;
use crate::persistence::PersistentEngine;
use serde_json::{Value, json};

fn engine_with_rides() -> PersistentEngine {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    engine
        .upsert_activity_bodies(&[
            (
                "i1".into(),
                1_736_940_000,
                r#"{"id":"i1","type":"Ride","name":"Morning loop","moving_time":3600}"#.into(),
            ),
            (
                "i2".into(),
                1_737_040_000,
                r#"{"id":"i2","type":"Run","name":"Track session","moving_time":1800}"#.into(),
            ),
        ])
        .expect("bodies");
    engine
}

fn reply(engine: &PersistentEngine, request: &str) -> Value {
    reply_as(engine, None, request)
}

fn reply_as(engine: &PersistentEngine, athlete: Option<&str>, request: &str) -> Value {
    let caller = Caller {
        athlete,
        ..Caller::default()
    };
    reply_from(engine, &caller, request)
}

/// Scenario: a page asks where the import stands.
///
/// Expected behaviour: the answer carries the counts and the run, and no list
/// of the rides stored: the result page read lists them.
#[test]
fn the_import_status_answers_counts_and_no_rows() {
    let engine = engine_with_rides();
    let got = reply(
        &engine,
        r#"{"id":4,"method":"import.status","params":{"importId":4000000000}}"#,
    );
    let status = got["result"].as_object().expect("status");
    assert!(status["ambiguous"].is_u64(), "{got}");
    for gone in ["rows", "storedKeys", "ambiguousKeys"] {
        assert!(
            !status.contains_key(gone),
            "{gone} is still answered: {got}"
        );
    }
}

/// An engine holding three rides an import stored under file keys, the first
/// two cleanly and the last beside a candidate, one held ride the import
/// linked, and a run of those entries.
fn engine_with_import_run() -> (PersistentEngine, i64) {
    use crate::persistence::import_runs::{
        self, EntryRecord, FileFacts, Origin, Outcome, RunState,
    };
    let mut engine = PersistentEngine::in_memory().expect("engine");
    let digests = ["aa", "bb", "cc", "dd"].map(|pair| pair.repeat(32));
    let key = |digest: &str| crate::persistence::origin::file_source_key_of_digest(digest);
    engine
        .upsert_activity_bodies_with_metrics(&[
            (
                key(&digests[0]),
                1_736_940_000,
                r#"{"id":"x","type":"Ride","name":"Hill repeats","moving_time":3600}"#.into(),
            ),
            (
                key(&digests[1]),
                1_737_040_000,
                r#"{"id":"x","type":"Run","name":"Canal loop","moving_time":1800}"#.into(),
            ),
            (
                key(&digests[2]),
                1_736_840_000,
                r#"{"id":"x","type":"Swim","name":"Lane swim","moving_time":2400}"#.into(),
            ),
            (
                "held-before".into(),
                1_736_740_000,
                r#"{"id":"x","type":"Ride","name":"Older ride","moving_time":900}"#.into(),
            ),
        ])
        .expect("bodies");
    let (run_id, _) = import_runs::open_run(
        &engine.db,
        Origin::Link,
        None,
        "collection",
        "rides.zip",
        10,
    )
    .expect("run");
    let entry = |idx: u64, digest: &str, outcome: Outcome| EntryRecord {
        idx,
        path: format!("{idx}.fit"),
        size: Some(10),
        sha256: Some(digest.to_owned()),
        outcome,
        activity_id: None,
        reason: None,
        facts: FileFacts::default(),
        rivals: Vec::new(),
        copy_of: None,
    };
    for (idx, (digest, outcome)) in [
        (&digests[0], Outcome::Stored),
        (&digests[1], Outcome::Stored),
        (&digests[2], Outcome::Ambiguous),
        (&digests[3], Outcome::Linked),
    ]
    .into_iter()
    .enumerate()
    {
        import_runs::record_entry(&engine.db, run_id, &entry(idx as u64, digest, outcome), 11)
            .expect("entry");
    }
    import_runs::end_run(&engine.db, run_id, RunState::Done, None, 12).expect("end");
    (engine, run_id)
}

/// Scenario: a finished import stored three rides, one beside a candidate, and
/// the page lists them by outcome.
///
/// Expected behaviour: `import.resultPage` by run id pages the stored rides
/// with their ids, the possible duplicates alone with the
/// rides they could be, and the file that only linked to a held ride under its
/// own outcome; a run that does not exist answers no entries.
#[test]
fn the_result_page_lists_the_entries_of_each_outcome() {
    let (engine, run_id) = engine_with_import_run();
    let page = |run: i64, filter: &str, offset: u32, limit: u32| {
        let request = json!({
            "id": 7,
            "method": "import.resultPage",
            "params": {"runId": run, "filter": filter, "offset": offset, "limit": limit}
        });
        reply(&engine, &request.to_string())["result"]["entries"].clone()
    };
    let stored = page(run_id, "stored", 0, 10);
    assert_eq!(stored.as_array().map(Vec::len), Some(3), "{stored}");
    let second = page(run_id, "stored", 1, 10);
    assert_eq!(second.as_array().map(Vec::len), Some(2), "{second}");
    assert_eq!(
        page(run_id, "possibleDuplicate", 0, 10)
            .as_array()
            .map(Vec::len),
        Some(1)
    );
    assert_eq!(
        page(run_id, "linked", 0, 10).as_array().map(Vec::len),
        Some(1)
    );
    assert_eq!(
        page(run_id + 99, "stored", 0, 10).as_array().map(Vec::len),
        Some(0)
    );
}

/// Scenario: the page opens the rides one import added in the activity list.
///
/// Expected behaviour: `feed.page` narrowed to the run answers exactly the
/// rides the run stored, the one it stored beside a candidate included and the
/// one it only linked left out, and a run no row belongs to answers none.
#[test]
fn the_feed_page_filtered_to_an_import_run_answers_the_rides_it_stored() {
    let (engine, run_id) = engine_with_import_run();
    let ask = |run: i64| {
        let request = json!({
            "id": 9,
            "method": "feed.page",
            "params": {
                "lean": true,
                "filters": {
                    "figures": [], "sports": [], "devices": [], "flags": [],
                    "importRun": run
                }
            }
        });
        reply(&engine, &request.to_string())
    };
    let got = ask(run_id);
    assert_eq!(got["result"]["matchedCount"], 3, "{got}");
    let mut names: Vec<String> = got["result"]["rows"]
        .as_array()
        .unwrap()
        .iter()
        .map(|row| row["id"].as_str().unwrap().to_owned())
        .collect();
    names.sort();
    let mut expected: Vec<String> = engine_with_import_run_keys();
    expected.sort();
    assert_eq!(names, expected);
    let none = ask(run_id + 100);
    assert_eq!(none["result"]["matchedCount"], 0, "{none}");
}

fn engine_with_import_run_keys() -> Vec<String> {
    ["aa", "bb", "cc"]
        .map(|pair| crate::persistence::origin::file_source_key_of_digest(&pair.repeat(32)))
        .to_vec()
}

/// Scenario: a page asks where an import stands without naming which.
///
/// Expected behaviour: the status is keyed by the import id `import.begin`
/// answered, so an ask without one is refused rather than answered with
/// whatever the phone last ran.
#[test]
fn the_import_status_needs_an_import_id() {
    let engine = engine_with_rides();
    let got = reply(&engine, r#"{"id":4,"method":"import.status","params":{}}"#);
    assert!(got["error"].is_string(), "{got}");
}

/// Scenario: a page stops the import job the phone is running.
///
/// Expected behaviour: the stop is a spool method the phone answers as done,
/// and it needs the import scope like the other import methods.
#[test]
fn the_import_stop_is_answered_and_needs_no_engine() {
    assert!(is_spool("import.stop"));
    let got: Value = serde_json::from_str(&answer_spool(
        "sha-256 AA:BB:CC",
        r#"{"id":5,"method":"import.stop","params":{}}"#,
    ))
    .expect("json");
    assert_eq!(got["result"]["ok"], true, "{got}");
}

/// Scenario: a page about to send three files asks which the phone holds.
///
/// Expected behaviour: the digest of the file a ride was read from is held and
/// names that ride, the other two are unknown, and the answer keeps the order
/// of the ask.
#[test]
fn the_import_check_names_the_files_the_library_holds() {
    let engine = engine_with_rides();
    let held = "a".repeat(64);
    let other = "b".repeat(64);
    let unread = "c".repeat(64);
    crate::persistence::ride_sources::record(
        &engine.db,
        "i1",
        crate::persistence::SourceKind::Files,
        "",
        &held,
        1_736_940_000,
    )
    .expect("record the source");
    let request = serde_json::json!({
        "id": 5,
        "method": "import.check",
        "params": {"sha256s": [other, held, unread]},
    });
    let got = reply(&engine, &request.to_string());
    let files = got["result"]["files"].as_array().expect("files");
    assert_eq!(files.len(), 3, "{got}");
    assert_eq!(files[0]["held"], false, "{got}");
    assert_eq!(files[1]["held"], true, "{got}");
    assert_eq!(files[1]["sha256"], held, "{got}");
    assert_eq!(files[1]["activityId"], "i1", "{got}");
    assert_eq!(files[2]["held"], false, "{got}");
}

const BROWSER: &str = "sha-256 AA:BB:CC";

fn engine_with_a_section() -> PersistentEngine {
    let engine = PersistentEngine::in_memory().expect("engine");
    for (id, name) in [("s_a", "Climb 1"), ("s_b", "Climb 2")] {
        engine
            .db
            .execute(
                "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                    distance_meters, is_user_defined, version, created_at,
                    bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng)
                 VALUES (?1, 'auto', ?2, 'Ride', '[[46.2,7.3],[46.21,7.3]]', 400.0, 0, 1,
                    '2026-01-01T00:00:00Z', 46.2, 46.21, 7.3, 7.31)",
                [id, name],
            )
            .expect("insert the section");
    }
    crate::persistence::linked_devices::add(
        &engine.db,
        "Laptop",
        BROWSER,
        None,
        crate::remote::service::now(),
    )
    .expect("link the browser");
    engine
}

fn written(engine: &mut PersistentEngine, request: &str) -> Value {
    serde_json::from_str(&answer_write(engine, BROWSER, request).reply).expect("a JSON reply")
}

fn name_of(engine: &PersistentEngine, id: &str) -> Option<String> {
    crate::persistence::sections::naming::pooled::all_section_names(&engine.db).remove(id)
}

#[test]
fn a_rename_is_the_rename_the_phone_makes() {
    let mut engine = engine_with_a_section();
    let got = written(
        &mut engine,
        r#"{"id":9,"method":"section.rename","params":{"id":"s_a","name":"Col"}}"#,
    );
    assert_eq!(got["id"], 9);
    assert_eq!(got["result"], serde_json::json!({ "ok": true }));
    assert_eq!(name_of(&engine, "s_a").as_deref(), Some("Col"));
}

#[test]
fn a_taken_name_keeps_its_name_in_the_refusal_and_changes_nothing() {
    let mut engine = engine_with_a_section();
    written(
        &mut engine,
        r#"{"id":1,"method":"section.rename","params":{"id":"s_a","name":"Col"}}"#,
    );
    let got = written(
        &mut engine,
        r#"{"id":2,"method":"section.rename","params":{"id":"s_b","name":"Col"}}"#,
    );
    assert_eq!(got["error"], "Another section is already named Col");
    assert_eq!(name_of(&engine, "s_b").as_deref(), Some("Climb 2"));
}

#[test]
fn the_phone_only_operations_are_unknown_on_both_channels() {
    let mut engine = engine_with_a_section();
    let before = row_counts(&engine);
    for method in ["account.signOut", "library.clear", "linkedDevices.remove"] {
        let request = format!(r#"{{"id":5,"method":"{method}","params":{{"id":"1"}}}}"#);
        assert!(!is_write(method));
        let got = written(&mut engine, &request);
        assert_eq!(got["error"], format!("unknown method: {method}"));
        let got = reply(&engine, &request);
        assert_eq!(got["error"], format!("unknown method: {method}"));
    }
    assert_eq!(row_counts(&engine), before);
}

#[test]
fn a_write_is_not_answered_on_the_read_channel() {
    let engine = engine_with_a_section();
    let got = reply(
        &engine,
        r#"{"id":1,"method":"section.rename","params":{"id":"s_a","name":"Col"}}"#,
    );
    assert_eq!(got["error"], "unknown method: section.rename");
    assert_eq!(name_of(&engine, "s_a").as_deref(), Some("Climb 1"));
}

fn rename_request(id: u32, section: &str, name: &str) -> String {
    format!(
        r#"{{"id":{id},"method":"section.rename","params":{{"id":"{section}","name":"{name}"}}}}"#
    )
}

fn logged(engine: &PersistentEngine) -> Vec<crate::persistence::linked_devices::RemoteWrite> {
    let device =
        crate::persistence::linked_devices::list(&engine.db, &[], crate::remote::service::now())
            .expect("devices")[0]
            .id
            .clone();
    crate::persistence::linked_devices::recent_writes(&engine.db, &device, 500).expect("writes")
}

fn engine_linked_with(scope: &[&str]) -> PersistentEngine {
    let engine = engine_with_a_section();
    crate::persistence::linked_devices::add_with_scope(
        &engine.db,
        "Laptop",
        BROWSER,
        None,
        crate::remote::service::now(),
        "computer",
        crate::remote::scope::Scopes::parse(scope.iter().copied()).expect("scope words"),
    )
    .expect("link with a scope");
    engine
}

fn writes_logged(engine: &PersistentEngine) -> i64 {
    engine
        .db
        .query_row("SELECT COUNT(*) FROM remote_writes", [], |row| row.get(0))
        .unwrap()
}

#[test]
fn a_read_only_device_is_refused_a_rename_and_nothing_is_logged() {
    let mut engine = engine_linked_with(&["read"]);
    let got = written(&mut engine, &rename_request(1, "s_a", "Col"));
    assert_eq!(got["id"], 1);
    assert_eq!(got["error"], "not permitted: this device has no edit scope");
    assert_eq!(name_of(&engine, "s_a").as_deref(), Some("Climb 1"));
    assert_eq!(writes_logged(&engine), 0);
}

#[test]
fn a_device_with_edit_may_rename_but_not_delete() {
    let mut engine = engine_linked_with(&["read", "edit"]);
    let renamed = written(&mut engine, &rename_request(1, "s_a", "Col"));
    assert_eq!(renamed["result"], json!({ "ok": true }));
    let deleted = written(
        &mut engine,
        r#"{"id":2,"method":"section.delete","params":{"id":"never-existed"}}"#,
    );
    assert_eq!(
        deleted["error"],
        "not permitted: this device has no delete scope"
    );
    assert_eq!(writes_logged(&engine), 1);
}

/// Scenario: a linked page adds a line to the athlete's own week plan, moves
/// it a day, and reads the calendar.
///
/// Expected behaviour: the calendar answer and the phone's own list hold the
/// line the page added, on the day it was moved to.
#[test]
fn a_line_added_over_the_link_is_the_line_the_calendar_and_the_phone_read() {
    let mut engine = engine_with_a_section();
    let added = written(
        &mut engine,
        r#"{"id":1,"method":"calendar.weekAdd","params":{"draft":{"week":"2026-06-03","day":"2026-06-03","sport":"Run","text":"Easy hour"}}}"#,
    );
    let id = added["result"]["after"][0]["id"]
        .as_str()
        .expect("the line's id")
        .to_owned();
    let moved = written(
        &mut engine,
        &format!(
            r#"{{"id":2,"method":"calendar.weekMove","params":{{"id":"{id}","days":1,"withLater":false}}}}"#
        ),
    );
    assert_eq!(moved["result"]["after"][0]["day"], "2026-06-04", "{moved}");

    let phone = crate::persistence::week_plan::list_week(&engine.db, "2026-06-01").expect("list");
    assert_eq!(phone.len(), 1);
    assert_eq!(phone[0].id, id);
    assert_eq!(phone[0].day.as_deref(), Some("2026-06-04"));

    let screen = reply(
        &engine,
        r#"{"id":3,"method":"calendar.screen","params":{"oldest":"2026-06-01","newest":"2026-06-30","nowWallSeconds":1780000000,"grain":"days"}}"#,
    );
    let mut found = Vec::new();
    collect_keyed(&screen["result"], &id, &mut found);
    assert!(
        found.iter().any(|entry| entry["day"] == "2026-06-04"),
        "the screen holds the line on its day: {screen}"
    );
}

fn collect_keyed<'a>(value: &'a Value, key: &str, found: &mut Vec<&'a Value>) {
    match value {
        Value::Object(map) => {
            if map.get("key").and_then(Value::as_str) == Some(key) {
                found.push(value);
            }
            map.values()
                .for_each(|inner| collect_keyed(inner, key, found));
        }
        Value::Array(items) => items
            .iter()
            .for_each(|inner| collect_keyed(inner, key, found)),
        _ => {}
    }
}

/// Scenario: a link without the Edit scope asks to add a line.
///
/// Expected behaviour: it is refused and the week plan holds nothing.
#[test]
fn a_read_only_device_cannot_add_a_week_plan_line() {
    let mut engine = engine_linked_with(&["read"]);
    let got = written(
        &mut engine,
        r#"{"id":1,"method":"calendar.weekAdd","params":{"draft":{"week":"2026-06-03","day":null,"sport":"Run","text":"Easy hour"}}}"#,
    );
    assert_eq!(got["error"], "not permitted: this device has no edit scope");
    let lines = crate::persistence::week_plan::list_week(&engine.db, "2026-06-01").expect("list");
    assert!(lines.is_empty());
}

/// Scenario: a page previews a fill from an earlier week and is offered the
/// weeks it can copy from, newest first, beside the lines.
///
/// Expected behaviour: the preview lists the week holding a line, so the page
/// can offer the choice the phone offers.
#[test]
fn a_fill_preview_lists_the_weeks_it_can_copy_from() {
    let mut engine = engine_with_a_section();
    written(
        &mut engine,
        r#"{"id":1,"method":"calendar.weekAdd","params":{"draft":{"week":"2026-06-01","day":"2026-06-02","sport":"Ride","text":"Hills"}}}"#,
    );
    let preview = reply(
        &engine,
        r#"{"id":2,"method":"calendar.weekFillPreview","params":{"week":"2026-06-08","fromWeek":"2026-06-01"}}"#,
    );
    assert_eq!(
        preview["result"]["weeks"][0]["week"], "2026-06-01",
        "{preview}"
    );
    assert_eq!(preview["result"]["weeks"][0]["planned"], 1, "{preview}");
}

/// Scenario: a page previews a fill from a week holding a line, accepts it,
/// edits the copy and removes it.
///
/// Expected behaviour: each answer is the phone's own change, and the list
/// ends empty.
#[test]
fn a_page_fills_edits_and_removes_lines_as_the_phone_does() {
    let mut engine = engine_with_a_section();
    written(
        &mut engine,
        r#"{"id":1,"method":"calendar.weekAdd","params":{"draft":{"week":"2026-06-01","day":"2026-06-02","sport":"Ride","text":"Hills"}}}"#,
    );
    let preview = reply(
        &engine,
        r#"{"id":2,"method":"calendar.weekFillPreview","params":{"week":"2026-06-08","fromWeek":"2026-06-01"}}"#,
    );
    let drafts = preview["result"]["lines"].clone();
    assert_eq!(drafts[0]["day"], "2026-06-09", "{preview}");
    let accepted = written(
        &mut engine,
        &json!({"id":3,"method":"calendar.weekFillAccept","params":{"week":"2026-06-08","drafts":drafts}})
            .to_string(),
    );
    let copy = accepted["result"]["after"][0]["id"]
        .as_str()
        .expect("copy id")
        .to_owned();
    let edited = written(
        &mut engine,
        &json!({"id":4,"method":"calendar.weekEdit","params":{"id":copy,"draft":{"week":"2026-06-08","day":null,"sport":"Ride","text":"Flat"}}})
            .to_string(),
    );
    assert_eq!(edited["result"]["after"][0]["text"], "Flat", "{edited}");
    written(
        &mut engine,
        &json!({"id":5,"method":"calendar.weekRemove","params":{"id":copy}}).to_string(),
    );
    let lines = crate::persistence::week_plan::list_week(&engine.db, "2026-06-08").expect("list");
    assert!(lines.is_empty());
}

fn remove_name_request(id: u32, intent: &str) -> String {
    format!(r#"{{"id":{id},"method":"section.removeName","params":{{"intentId":"{intent}"}}}}"#)
}

fn named_intent(engine: &PersistentEngine) -> String {
    engine.get_named_corridors().remove(0).intent_id
}

#[test]
fn the_names_list_answers_each_name_with_the_section_showing_it() {
    let mut engine = engine_with_a_section();
    written(&mut engine, &rename_request(1, "s_a", "Col"));
    let got = result_of(&engine, "sections.names", "{}");
    let names = got["names"].as_array().expect("a list of names");
    assert_eq!(names.len(), 1);
    assert_eq!(names[0]["name"], "Col");
    assert_eq!(names[0]["sectionId"], "s_a");
    assert_eq!(names[0]["intentId"], named_intent(&engine));
}

#[test]
fn a_name_outlives_the_section_it_showed_with_no_section_id() {
    let mut engine = engine_with_a_section();
    written(&mut engine, &rename_request(1, "s_a", "Col"));
    engine
        .db
        .execute("DELETE FROM sections", [])
        .expect("no section is left on the ground");
    let got = result_of(&engine, "sections.names", "{}");
    assert_eq!(got["names"][0]["name"], "Col");
    assert!(got["names"][0]["sectionId"].is_null());
}

#[test]
fn section_remove_name_takes_the_name_back() {
    let mut engine = engine_with_a_section();
    written(&mut engine, &rename_request(1, "s_a", "Col"));
    let intent = named_intent(&engine);
    let got = written(&mut engine, &remove_name_request(2, &intent));
    assert_eq!(got["result"], json!({ "ok": true }));
    assert_eq!(
        result_of(&engine, "sections.names", "{}"),
        json!({ "names": [] })
    );
}

#[test]
fn a_device_linked_with_the_plain_add_keeps_every_right() {
    let mut engine = engine_with_a_section();
    let renamed = written(&mut engine, &rename_request(1, "s_a", "Col"));
    assert_eq!(renamed["result"], json!({ "ok": true }));
    let deleted = written(
        &mut engine,
        r#"{"id":2,"method":"section.delete","params":{"id":"never-existed"}}"#,
    );
    let error = deleted["error"].as_str().expect("the delete is answered");
    assert!(!error.starts_with("not permitted"), "{error}");
}

#[test]
fn a_refused_write_leaves_no_row() {
    let mut engine = engine_with_a_section();
    written(&mut engine, &rename_request(1, "s_a", "Col"));
    let taken = written(&mut engine, &rename_request(2, "s_b", "Col"));
    assert!(taken.get("error").is_some());
    let bad = written(
        &mut engine,
        r#"{"id":3,"method":"section.rename","params":{"id":"s_a"}}"#,
    );
    assert!(bad.get("error").is_some());
    assert_eq!(logged(&engine).len(), 1);
}

#[test]
fn unlinking_a_browser_moves_its_log_to_the_removed_list() {
    let mut engine = engine_with_a_section();
    written(&mut engine, &rename_request(1, "s_a", "Col"));
    let device =
        crate::persistence::linked_devices::list(&engine.db, &[], crate::remote::service::now())
            .unwrap()[0]
            .id
            .clone();
    crate::persistence::linked_devices::remove(&engine.db, &device).unwrap();
    assert_eq!(writes_logged(&engine), 0);
    let removed = crate::persistence::linked_devices::removed_links(&engine.db).unwrap();
    assert_eq!(removed.len(), 1);
    assert_eq!(removed[0].writes.len(), 1);
}

/// Expected behaviour: removing a computer keeps what each of its kept writes
/// replaced on the removed list, so the earlier state outlives the link.
#[test]
fn unlinking_a_browser_keeps_what_its_writes_replaced() {
    let mut engine = engine_with_typed_text();
    send(
        &mut engine,
        "labels.rename",
        r#"{"from":"gravel","to":"dirt"}"#,
    );
    let row = newest_row(&engine);
    let kept: String = engine
        .db
        .query_row("SELECT undo FROM remote_writes WHERE id = ?1", [row], |r| {
            r.get(0)
        })
        .expect("the stored undo");
    let device = logged(&engine)[0].device_id.clone();
    crate::persistence::linked_devices::remove(&engine.db, &device).expect("removed");
    let carried: String = engine
        .db
        .query_row("SELECT undo FROM removed_link_writes", [], |r| r.get(0))
        .expect("the undo on the removed list");
    assert_eq!(carried, kept);
    assert!(crate::persistence::link::undo::earlier_of(Some(&carried)).is_some());
}

/// A write that changes what the phone holds leaves one line, or the table
/// states why it does not.
#[test]
fn every_spool_and_phone_write_logs_a_line_or_states_why_not() {
    use super::params::Logging;
    let mut seen = 0;
    for method in METHODS {
        let Some(logging) = method.run.logging() else {
            continue;
        };
        seen += 1;
        match logging {
            Logging::Line { summary, .. } => assert!(!summary.is_empty(), "{}", method.name),
            Logging::NotLogged(reason) => assert!(!reason.is_empty(), "{}", method.name),
        }
    }
    assert!(seen >= 12, "{seen}");
}

#[test]
fn the_calls_that_change_what_the_phone_holds_leave_a_line() {
    let ask = serde_json::json!({ "importId": 7 });
    for name in [
        "garmin.connectKey",
        "garmin.disconnect",
        "import.stop",
        "import.cancel",
        "import.confirm",
        "calendar.fetchWindow",
        "export.begin",
    ] {
        let logging = method(name).and_then(|m| m.run.logging()).expect(name);
        assert!(logging.line(&ask).is_some(), "{name}");
    }
    let polls = [
        "import.begin",
        "export.status",
        "export.read",
        "export.done",
    ];
    for name in polls {
        let logging = method(name).and_then(|m| m.run.logging()).expect(name);
        assert!(logging.line(&ask).is_none(), "{name}");
    }
    let confirm = method("import.confirm")
        .and_then(|m| m.run.logging())
        .unwrap();
    assert_eq!(confirm.line(&ask).unwrap().0, "7");
}

#[test]
fn a_write_from_an_unlinked_peer_is_refused_and_logged_nowhere() {
    let mut engine = engine_with_a_section();
    let got: Value = serde_json::from_str(
        &answer_write(
            &mut engine,
            "sha-256 FF:FF",
            &rename_request(1, "s_a", "Col"),
        )
        .reply,
    )
    .expect("a JSON reply");
    assert_eq!(got["id"], 1);
    assert_eq!(got["error"], crate::remote::scope::NOT_LINKED);
    assert_eq!(name_of(&engine, "s_a").as_deref(), Some("Climb 1"));
    assert_eq!(writes_logged(&engine), 0);
}

#[test]
fn a_write_from_a_lapsed_link_is_refused_and_logged_nowhere() {
    let mut engine = engine_with_a_section();
    engine
        .db
        .execute(
            "UPDATE linked_devices SET ends_at = 1, grace_until = 1 WHERE fingerprint = ?1",
            [BROWSER],
        )
        .expect("lapse the link");
    let got = written(&mut engine, &rename_request(1, "s_a", "Col"));
    assert_eq!(got["error"], crate::remote::scope::NOT_LINKED);
    assert_eq!(name_of(&engine, "s_a").as_deref(), Some("Climb 1"));
    assert_eq!(writes_logged(&engine), 0);
}

fn row_counts(engine: &PersistentEngine) -> (i64, i64, i64) {
    let count = |table: &str| {
        engine
            .db
            .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| {
                row.get(0)
            })
            .expect("count")
    };
    (
        count("linked_devices"),
        count("activities"),
        count("sections"),
    )
}

/// Adding a write method is a visible change here, never a quiet widening.
#[test]
fn the_write_table_is_exactly_these_methods() {
    let writes: Vec<&str> = METHODS
        .iter()
        .filter(|method| method.is_write())
        .map(|method| method.name)
        .collect();
    assert_eq!(
        writes,
        [
            "link.unlink",
            "section.rename",
            "section.removeName",
            "section.setLift",
            "section.accept",
            "section.acceptMany",
            "section.acceptAll",
            "section.unaccept",
            "section.enable",
            "section.disable",
            "section.setEnabledMany",
            "section.delete",
            "section.excludeActivity",
            "section.includeActivity",
            "section.excludeLap",
            "section.includeLap",
            "section.editBounds",
            "section.create",
            "section.merge",
            "section.restore",
            "route.rename",
            "route.excludeActivity",
            "route.includeActivity",
            "route.setReference",
            "route.resetReference",
            "heatmap.setHidden",
            "heatmap.setHiddenMany",
            "activity.setEdit",
            "activity.setLabels",
            "labels.rename",
            "labels.remove",
            "activity.readyMany",
            "activity.stopReadyMany",
            "jobs.command",
            "detection.setEnabled",
            "detection.setStrictness",
            "detection.setSectionConfig",
            "detection.previewStart",
            "detection.previewCancel",
            "settings.set",
            "calendar.fetchWindow",
            "calendar.weekAdd",
            "calendar.weekEdit",
            "calendar.weekMove",
            "calendar.weekRemove",
            "calendar.weekFillAccept",
            "strength.saveWorkout",
            "strength.importSession",
            "strength.renameWorkout",
            "strength.deleteWorkout",
            "strength.restoreWorkout",
            "strength.setEquipment",
            "strength.liveEdit",
            "strength.correctSets",
            "strength.revertSets",
            "views.save",
            "views.rename",
            "views.reorder",
            "views.remove",
            "import.begin",
            "import.commit",
            "import.confirm",
            "import.cancel",
            "import.stop",
            "export.begin",
            "export.status",
            "export.read",
            "export.done",
            "garmin.connectKey",
            "garmin.disconnect",
        ]
    );
    for name in writes {
        assert!(is_write(name));
    }
}

/// A well-formed ask for each method. A method added to the table without
/// one fails `every_listed_method_answers_a_well_formed_ask`.
fn sample_params(method: &str) -> &'static str {
    match method {
        "link.hello" => r#"{"protocol":3,"page":"test page"}"#,
        "feed.page" => r#"{"offset":0,"limit":1}"#,
        "feed.summary" => r#"{"nowWallSeconds":1737050000}"#,
        "feed.sparklines" => r#"{"days":30}"#,
        "feed.highlights" => r#"{"ids":["i1"]}"#,
        "feed.totals" => r#"{"ids":["i1"]}"#,
        "feed.labelTotals" => "{}",
        "labels.list" => "{}",
        "activity.setEdit" => r#"{"activityId":"r1","edit":{"name":"Evening loop"}}"#,
        "activity.setLabels" => r#"{"activityIds":["r1","r2"],"add":["gravel"],"remove":[]}"#,
        "labels.rename" => r#"{"from":"gravel","to":"dirt"}"#,
        "labels.remove" => r#"{"label":"gravel"}"#,
        "feed.filterBounds" => "{}",
        "activity.summary"
        | "activity.detail"
        | "activity.record"
        | "activity.neighbours"
        | "activity.intervals"
        | "activity.sections"
        | "activity.exerciseSets"
        | "section.extensionTrack" => r#"{"id":"i1"}"#,
        "activity.streams" => r#"{"id":"i1","types":["time","watts"]}"#,
        "activity.range" => r#"{"id":"i1","from":0,"to":10}"#,
        "insights.data" => {
            r#"{"currentStart":0,"currentEnd":1737050000,"prevStart":0,"prevEnd":0,"chronicStart":0,"todayStart":1737000000,"includeSections":true,"rankedLimit":50,"historyLimit":20,"activeWindowDays":90,"strengthMonth":{"startTs":1734630000,"endTs":1737050000},"strengthWeeks":[],"wellnessOldest":"2025-01-01","wellnessNewest":"2025-01-31"}"#
        }
        "insights.plannedEvents" => r#"{"oldestTs":0,"newestTs":86400}"#,
        "insights.workoutSections" => r#"{"sportType":"Ride","limit":5}"#,
        "calendar.fetchWindow" => r#"{"oldest":"2026-06-01","newest":"2026-06-30"}"#,
        "calendar.weekAdd" => {
            r#"{"draft":{"week":"2026-06-01","day":null,"sport":"Run","text":"Easy hour"}}"#
        }
        "calendar.weekEdit" => {
            r#"{"id":"line-1","draft":{"week":"2026-06-01","day":null,"sport":"Run","text":"Long"}}"#
        }
        "calendar.weekMove" => r#"{"id":"line-1","days":1,"withLater":false}"#,
        "calendar.weekRemove" => r#"{"id":"line-1"}"#,
        "calendar.weekFillPreview" => r#"{"week":"2026-06-08","fromWeek":"2026-06-01"}"#,
        "calendar.weekFillAccept" => r#"{"week":"2026-06-08","drafts":[]}"#,
        "calendar.screen" => {
            r#"{"oldest":"2026-06-01","newest":"2026-06-30","nowWallSeconds":1780000000,"grain":"days"}"#
        }
        "settings.get" => r#"{"keys":["veloq-unit-preference"]}"#,
        "settings.set" => r#"{"key":"veloq-theme-preference","value":"dark"}"#,
        "settings.profile"
        | "settings.preferences"
        | "settings.thresholds"
        | "settings.thresholdHistory"
        | "status.jobsList"
        | "status.cache"
        | "status.library"
        | "status.backup"
        | "status.linkedDevices"
        | "status.connections"
        | "status.coverage"
        | "status.sync" => "{}",
        "section.rename" => r#"{"id":"s_a","name":"Col"}"#,
        "section.setLift" => r#"{"id":"s1","isLift":true}"#,
        "section.accept" | "section.enable" | "section.disable" => r#"{"id":"s1"}"#,
        "section.acceptAll" => "{}",
        "section.unaccept" => r#"{"ids":["s1"]}"#,
        "section.setEnabledMany" => r#"{"ids":["s2"],"enabled":false}"#,
        "section.acceptMany" => r#"{"ids":["s2"]}"#,
        "section.excludeActivity" | "section.includeActivity" => r#"{"id":"s1","activityId":"r1"}"#,
        "section.excludeLap" | "section.includeLap" => {
            r#"{"id":"s1","activityId":"r1","startIndex":0}"#
        }
        "section.editBounds" | "section.boundsPreview" => {
            r#"{"id":"s1","edit":"expand","activityId":"r1","startIndex":0,"endIndex":10}"#
        }
        "section.create" => r#"{"activityId":"r1","startIndex":5,"endIndex":20,"sport":"Ride"}"#,
        "section.mergePreview" | "section.merge" => r#"{"primaryId":"s1","secondaryId":"s2"}"#,
        "section.delete" | "section.restore" => r#"{"id":"s1"}"#,
        "route.rename" => r#"{"id":"g1","name":"Valley loop"}"#,
        "route.setReference" => r#"{"id":"g1","activityId":"r2"}"#,
        "route.resetReference" => r#"{"id":"g1"}"#,
        "route.excludeActivity" | "route.includeActivity" => r#"{"id":"g1","activityId":"r1"}"#,
        "heatmap.setHidden" => r#"{"activityId":"r1","hidden":true}"#,
        "heatmap.setHiddenMany" => r#"{"activityIds":["r1","r2"],"hidden":true}"#,
        "activity.readyMany" => r#"{"activityIds":["r1","r2"]}"#,
        "activity.stopReadyMany" => "{}",
        "jobs.command" => r#"{"job":"streamBackfill","control":"pause"}"#,
        "detection.settings" => "{}",
        "detection.setEnabled" => r#"{"enabled":false}"#,
        "detection.setStrictness" => r#"{"minMatchPct":60.0,"endpointThreshold":200.0}"#,
        "detection.setSectionConfig" => {
            r#"{"proximityThreshold":200.0,"minSectionLength":150.0,"maxSectionLength":200000.0,"minActivities":2,"divergenceThreshold":0.15}"#
        }
        "detection.previewAreas" => r#"{"limit":3}"#,
        "detection.previewCurrent" => r#"{"lat":46.2,"lng":7.35}"#,
        "detection.previewStart" => {
            r#"{"lat":46.2,"lng":7.35,"config":{"proximityThreshold":200.0,"minSectionLength":150.0,"maxSectionLength":200000.0,"minActivities":2,"divergenceThreshold":0.15}}"#
        }
        "detection.previewProgress" | "detection.previewTake" | "detection.previewCancel" => "{}",
        "detection.groupingPreview" => {
            r#"{"strictness":{"minMatchPct":60.0,"endpointThreshold":200.0}}"#
        }
        "map.screen" => {
            r#"{"startDate":0,"endDate":2000000000,"sportTypes":["Ride"],"distanceBand":"all"}"#
        }
        "geo.tracks" => {
            r#"{"startDate":0,"endDate":2000000000,"sportTypes":["Ride"],"distanceBand":"all","limit":50}"#
        }
        "geo.routeLines" | "geo.sections" | "heatmap.progress" => "{}",
        "import.status" | "import.summary" | "import.result" => r#"{"importId":1}"#,
        "import.resultPage" => r#"{"importId":1,"filter":"stored","offset":0,"limit":10}"#,
        "import.entries" => r#"{"importId":1,"filter":{"kind":"new"},"offset":0,"limit":10}"#,
        "import.check" => r#"{"sha256s":[]}"#,
        "geo.track"
        | "geo.activityOverlay"
        | "export.activityGpx"
        | "export.activityFit"
        | "export.activityOriginalFit"
        | "export.strengthJson"
        | "export.strengthCsv" => r#"{"id":"i1"}"#,
        "export.estimate" => r#"{"form":"decrypted"}"#,
        "export.routeGpx" | "export.routeFit" => r#"{"id":"g1","sport":"Ride"}"#,
        "export.sectionGpx" | "export.sectionFit" => r#"{"id":"s1","sport":"Ride"}"#,
        "geo.route" | "geo.routeLatest" | "geo.routeAttempts" => r#"{"groupId":"g1"}"#,
        "geo.section" | "geo.sectionPasses" => r#"{"sectionId":"s1"}"#,
        "geo.sectionVersion" => r#"{"sectionId":"s1","version":1}"#,
        "nearby.places" => r#"{"latitude":46.0,"longitude":7.0,"sport":"Ride"}"#,
        "nearby.fit" => {
            r#"{"owner":"athlete","key":"l1","latitude":46.0,"longitude":7.0,"terrain":"all"}"#
        }
        "heatmap.tile" => r#"{"z":3,"x":1,"y":2,"base":"dark"}"#,
        "heatmap.underPoint" => r#"{"latitude":46.2,"longitude":7.35,"zoom":14}"#,
        "fitness.screen" => {
            r#"{"spanDays":[42],"windows":{"heatmapFirstDay":"2025-01-01","heatmapLastDay":"2025-12-31","months":{"startTs":0,"endTs":86400},"nowWallSeconds":86400}}"#
        }
        "fitness.wellness" => r#"{"oldest":"2026-01-01","newest":"2026-01-31"}"#,
        "fitness.loads" => r#"{"startTs":0,"endTs":86400}"#,
        "fitness.periods" => {
            r#"{"current":{"startTs":86400,"endTs":172800},"previous":{"startTs":0,"endTs":86399},"sportFamilies":[]}"#
        }
        "fitness.zones" => r#"{"sportType":"Ride","zoneType":"power","startTs":0,"endTs":86400}"#,
        "fitness.zoneSeries" => {
            r#"{"sportType":"Ride","zoneType":"power","startTs":0,"endTs":86400,"bucket":"week"}"#
        }
        "fitness.activities" => r#"{"startTs":0,"endTs":86400,"sportFamilies":[],"pair":null}"#,
        "fitness.totals" => r#"{"startTs":0,"endTs":86400,"bucket":"week","sportFamilies":[]}"#,
        "fitness.powerCurve" => r#"{"sport":"Ride","days":42}"#,
        "fitness.paceCurve" => r#"{"sport":"Run","days":42,"gap":false}"#,
        "fitness.hrCurve" => r#"{"sport":"Ride","days":42,"endTs":1737050000}"#,
        "fitness.curveSet" => r#"{"kind":"power","sport":"Ride","windows":[{"days":42}]}"#,
        "fitness.bestEfforts" => r#"{"days":42}"#,
        "compare.series" => r#"{"ids":["i1","i2"],"axis":"time","types":["watts"]}"#,
        "compare.curves" => r#"{"ids":["i1","i2"],"kind":"power"}"#,
        "strength.screen" => r#"{"nowWallSeconds":1737050000,"periodDays":30}"#,
        "strength.exercise" => r#"{"exerciseCategory":7}"#,
        "strength.muscle" => r#"{"activityId":"s1","muscleSlug":"chest"}"#,
        "strength.picker" => r#"{"query":"press","nowWallSeconds":1737050000}"#,
        "strength.lastTime" => r#"{"category":7,"nowWallSeconds":1737050000}"#,
        "strength.groups" => r#"{"nowWallSeconds":1737050000}"#,
        "strength.workouts" | "strength.exercises" => "{}",
        "strength.workout" => r#"{"id":"saved-1"}"#,
        "export.strengthWorkout" => r#"{"id":"saved-1","form":"json"}"#,
        "strength.saveWorkout" => {
            r#"{"name":"Push","exercises":[{"category":7,"sets":[{"reps":8,"weight":20.0}]}],"groups":[]}"#
        }
        "strength.renameWorkout" => r#"{"id":"saved-1","name":"Pull"}"#,
        "strength.deleteWorkout" => r#"{"id":"saved-1"}"#,
        "strength.restoreWorkout" => r#"{"id":"saved-1","name":"Push","createdAt":1737050000.0}"#,
        "strength.equipment" => "{}",
        "strength.setEquipment" => r#"{"bars":[],"plates":[],"fixed":[]}"#,
        "strength.live" => "{}",
        "strength.readSession" => r#"{"text":"","fileName":"a.csv"}"#,
        "strength.importSession" => r#"{"text":"","fileName":"a.csv","as":"workout"}"#,
        "strength.liveEdit" => r#"{"edit":{"kind":"begin"}}"#,
        "strength.correctSets" => {
            r#"{"activityId":"watch-1","setOrders":[0],"category":28,"name":3}"#
        }
        "strength.revertSets" => r#"{"activityId":"watch-1","setOrders":[0]}"#,
        "sync.changes" => r#"{"epoch":"","revision":0}"#,
        "link.unlink" => "{}",
        "views.list" => "{}",
        "views.save" => r##"{"name":"Season","address":"#/fitness"}"##,
        "views.rename" => r#"{"id":"view-1","name":"Year"}"#,
        "views.reorder" => r#"{"ids":["view-1"]}"#,
        "views.remove" => r#"{"id":"view-1"}"#,
        "recordings.list" => "{}",
        "recordings.get" => r#"{"id":"b1"}"#,
        "routes.screen" | "sections.retired" | "sections.names" => "{}",
        "route.detail" | "route.attempts" | "route.history" => r#"{"id":"g1"}"#,
        "route.performance" => r#"{"id":"g1","timeRangeDays":365}"#,
        "route.series" => {
            r#"{"id":"g1","laps":[{"activityId":"r1","startIndex":0}],"series":["speed","heartRate"]}"#
        }
        "section.detail" | "section.history" | "section.excluded" => r#"{"id":"s1"}"#,
        "section.performance" => r#"{"id":"s1","timeRangeDays":365}"#,
        "section.series" => r#"{"id":"s1","laps":[],"series":["power","cadence"]}"#,
        "section.standing" => r#"{"id":"s1","timeRangeDays":365}"#,
        "route.standing" => r#"{"id":"g1","timeRangeDays":365}"#,
        "activity.preview" => r#"{"id":"r1"}"#,
        other => panic!("no sample ask for {other}"),
    }
}

/// What `method` answers an ask that its params record refuses, or `None` when
/// the ask was taken. Each kind of method is reached by the function its row
/// names, which parses its ask before it touches anything.
fn refusal_of(engine: &mut PersistentEngine, method: &Method, ask: Value) -> Option<String> {
    match &method.run {
        Run::Read(run) => run(&engine.db, ask).err(),
        Run::ReadAs(run) => run(&engine.db, &Caller::default(), ask).err(),
        Run::Write(run) => run(engine, ask).err(),
        Run::Spool(run, _) => run("browser", ask).err(),
        Run::SpoolRaw(run, _) => run("browser", ask).err(),
        Run::Link(run) => run("browser", ask).err(),
        Run::Phone { .. } if method.name == "garmin.connectKey" => garmin_key_of(ask).err(),
        Run::Phone { .. } => panic!("{} takes a field no test reaches", method.name),
    }
}

/// The fields of `example` a parse of it refuses to miss, found by dropping
/// each in turn: `refuses` answers what the record says to the ask left.
fn refused_when_dropped(
    what: &str,
    example: &str,
    mut refuses: impl FnMut(Value) -> Option<String>,
) {
    let ask: Value = serde_json::from_str(example).expect("an example is JSON");
    let fields = ask.as_object().expect("an example is an object");
    for key in fields.keys() {
        let mut without = fields.clone();
        without.remove(key);
        let refusal = refuses(Value::Object(without)).unwrap_or_else(|| {
            panic!(
                "{what} takes an ask without `{key}`, so its example names a field it does not need"
            )
        });
        assert!(
            refusal.contains(&format!("missing field `{key}`")),
            "{what} refused an ask without `{key}` for another reason: {refusal}"
        );
    }
}

/// Scenario: the published schema marks as required the fields of each method's
/// example, so a client sends what the phone needs and no more.
///
/// Expected behaviour: every method has an example, the example is taken, and
/// without any one of its fields the ask is refused as missing that field, so
/// the example holds each field the engine refuses to miss and no other.
#[test]
fn every_methods_example_holds_the_fields_its_ask_refuses_to_miss_and_no_other() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    for method in METHODS {
        let text =
            example(method.name).unwrap_or_else(|| panic!("{} has no example ask", method.name));
        refused_when_dropped(method.name, text, |ask| {
            refusal_of(&mut engine, method, ask)
        });
        // A read is safe to run whole: it is taken, whatever it answers.
        let reads = matches!(method.run, Run::Read(_) | Run::ReadAs(..));
        if reads && method.name != "detection.groupingPreview" {
            let ask: Value = serde_json::from_str(text).expect("JSON");
            let refusal = refusal_of(&mut engine, method, ask);
            assert!(
                refusal.is_none_or(|refusal| !refusal.contains("bad params")),
                "{}'s example is not taken as its ask",
                method.name
            );
        }
    }
}

#[test]
fn an_ask_that_reads_a_whole_screen_needs_no_field_and_one_that_names_a_place_needs_three() {
    assert_eq!(example("routes.screen"), Some("{}"));
    let nearby: Value =
        serde_json::from_str(example("nearby.places").expect("an example")).expect("JSON");
    let mut named: Vec<&str> = nearby
        .as_object()
        .expect("an object")
        .keys()
        .map(String::as_str)
        .collect();
    named.sort_unstable();
    assert_eq!(named, ["latitude", "longitude", "sport"]);
}

/// Scenario: a record an ask holds in a field is marked required the same way,
/// from its own serde attributes.
///
/// Expected behaviour: each listed record takes its example and refuses it
/// without any one of its fields as missing that field.
#[test]
fn every_record_nested_in_an_ask_holds_the_fields_it_refuses_to_miss_and_no_other() {
    for (name, text) in ASKED_RECORDS {
        let whole: Value = serde_json::from_str(text).expect("JSON");
        assert_eq!(
            parse_asked_record(name, whole),
            Ok(()),
            "{name} does not take its example"
        );
        refused_when_dropped(name, text, |ask| parse_asked_record(name, ask).err());
    }
}

#[test]
fn hello_from_a_page_on_a_newer_protocol_alone_is_refused_with_the_phones_range() {
    let got =
        refused(r#"{"id":1,"method":"link.hello","params":{"protocol":5,"page":"newer page"}}"#);
    assert_eq!(got["error"], VERSION);
    assert_eq!(got["minProtocol"], MIN_PROTOCOL_VERSION);
    assert_eq!(got["maxProtocol"], PROTOCOL_VERSION);
}

/// The reply a request is refused with, read back as JSON.
fn refused(request: &str) -> Value {
    let reply = refusal(request).expect("a refusal");
    serde_json::from_str(&reply).expect("a JSON reply")
}

#[test]
fn a_hello_whose_range_does_not_meet_this_builds_is_refused_with_the_range() {
    let got = refused(
        r#"{"id":7,"method":"link.hello","params":{"protocol":6,"minProtocol":5,"page":"newer page"}}"#,
    );
    assert_eq!(got["id"], 7);
    assert_eq!(got["error"], VERSION);
    assert_eq!(got["minProtocol"], MIN_PROTOCOL_VERSION);
    assert_eq!(got["maxProtocol"], PROTOCOL_VERSION);
}

#[test]
fn a_hello_from_a_page_below_the_range_is_refused_with_the_range() {
    for params in [
        r#"{"protocol":1,"page":"p"}"#,
        r#"{"protocol":0,"minProtocol":0,"page":"p"}"#,
    ] {
        let got = refused(&format!(
            r#"{{"id":1,"method":"link.hello","params":{params}}}"#
        ));
        assert_eq!(got["error"], VERSION, "{params}");
        assert_eq!(got["maxProtocol"], PROTOCOL_VERSION, "{params}");
    }
}

#[test]
fn a_hello_whose_minimum_is_above_its_maximum_is_refused() {
    let got = refused(
        r#"{"id":1,"method":"link.hello","params":{"protocol":2,"minProtocol":3,"page":"p"}}"#,
    );
    assert_eq!(got["error"], VERSION);
}

#[test]
fn an_ask_naming_a_version_outside_the_window_is_refused() {
    for version in [0, 1, 5, 9] {
        let got = refused(&format!(
            r#"{{"id":5,"method":"feed.page","protocol":{version}}}"#
        ));
        assert_eq!(got["id"], 5);
        assert_eq!(got["error"], VERSION, "protocol {version}");
        assert_eq!(got["minProtocol"], MIN_PROTOCOL_VERSION);
        assert_eq!(got["maxProtocol"], PROTOCOL_VERSION);
    }
}

#[test]
fn an_ask_naming_a_version_inside_the_window_or_none_is_not_refused() {
    for request in [
        r#"{"id":1,"method":"feed.page"}"#,
        r#"{"id":1,"method":"feed.page","protocol":2}"#,
        r#"{"id":1,"method":"feed.page","protocol":3}"#,
        "not json",
    ] {
        assert!(refusal(request).is_none(), "{request}");
    }
}

#[test]
fn the_highest_version_both_sides_speak_is_chosen() {
    assert_eq!(negotiate(2, 3), Some(3));
    assert_eq!(negotiate(3, 3), Some(3));
    assert_eq!(negotiate(2, 2), Some(2));
    assert_eq!(negotiate(1, 9), Some(PROTOCOL_VERSION));
    assert_eq!(negotiate(PROTOCOL_VERSION + 1, PROTOCOL_VERSION + 2), None);
    assert_eq!(negotiate(0, MIN_PROTOCOL_VERSION - 1), None);
    assert_eq!(negotiate(3, 2), None, "an empty range matches nothing");
}

/// The published reference quotes each method's doc string, so a row without
/// one, or with the same sentence as another, is a gap in it.
#[test]
fn every_method_has_its_own_doc_string() {
    let mut seen = std::collections::HashSet::new();
    for method in METHODS {
        assert!(
            !method.doc.trim().is_empty(),
            "{} has no doc string",
            method.name
        );
        assert!(
            method.doc.trim_end().ends_with('.'),
            "{}'s doc string is not a sentence",
            method.name
        );
        assert!(
            seen.insert(method.doc),
            "{} repeats another method's doc string",
            method.name
        );
    }
}

/// The wire format each protocol version was cut for, oldest first. Append a
/// pin when the wire format changes and `PROTOCOL_VERSION` bumps with it; a pin
/// already written is never edited.
const WIRE_PINS: &[(u32, &str)] = &[
    (
        3,
        "e6b07a998045c0d6dd008df12fac3bfc8f3d79862ae455194b8202cb0746edd9",
    ),
    (
        4,
        "e6b07a998045c0d6dd008df12fac3bfc8f3d79862ae455194b8202cb0746edd9",
    ),
];

/// Columns of the table that describe a read to a client and are never sent in a
/// reply, so adding one leaves the wire format where it was.
const CATALOGUE_COLUMNS: &[&str] = &["doc", "example", "scope", "reads", "item", "clock", "hold"];

/// The wire format as a fingerprint: every constant a page reads from a reply
/// frame, and the columns of each row of the method table. The version is not
/// in it, so a pin pairs the two. The doc string is prose for the published
/// reference and is not on the wire, so it is not a column here.
fn wire_fingerprint() -> String {
    let table: Value = serde_json::from_str(&methods_json()).expect("the table is JSON");
    let mut columns: Vec<&str> = table["methods"][0]
        .as_object()
        .expect("a row of the table")
        .keys()
        .map(String::as_str)
        .filter(|column| !CATALOGUE_COLUMNS.contains(column))
        .collect();
    columns.sort_unstable();
    let text = format!(
        "frame-bytes={FRAME_BYTES};header-bytes={FRAME_HEADER_BYTES};\
         frame-version={FRAME_VERSION};gzip={FRAME_GZIP};last={FRAME_LAST};\
         columns={}",
        columns.join(",")
    );
    crate::remote::digest::sha256(&[text.as_bytes()])
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

#[test]
fn the_wire_format_is_pinned_to_the_protocol_version() {
    let (version, pinned) = *WIRE_PINS.last().expect("at least one pin");
    let current = wire_fingerprint();
    assert_eq!(
        version, PROTOCOL_VERSION,
        "the newest pin is for version {version}; a bump to {PROTOCOL_VERSION} needs its pin appended"
    );
    assert_eq!(
        current, pinned,
        "the wire format changed without a new protocol version: bump PROTOCOL_VERSION and append ({PROTOCOL_VERSION}, \"{current}\") to WIRE_PINS"
    );
}

/// The reply a frame set carries: the bodies in order, inflated when the
/// frames say gzip. Panics on a frame set a page would reject.
fn joined(cut: &[Vec<u8>]) -> (u32, String) {
    let mut body = Vec::new();
    let mut id = None;
    let mut gzip = false;
    for (k, frame) in cut.iter().enumerate() {
        assert!(frame.len() <= FRAME_BYTES, "a frame over the limit");
        assert_eq!(frame[0], FRAME_VERSION);
        let this = u32::from_be_bytes(frame[2..6].try_into().unwrap());
        assert_eq!(*id.get_or_insert(this), this);
        assert_eq!(
            u32::from_be_bytes(frame[6..10].try_into().unwrap()),
            k as u32
        );
        assert_eq!(frame[1] & FRAME_LAST != 0, k + 1 == cut.len());
        gzip = frame[1] & FRAME_GZIP != 0;
        body.extend_from_slice(&frame[FRAME_HEADER_BYTES..]);
    }
    if gzip {
        let mut text = String::new();
        std::io::Read::read_to_string(&mut flate2::read::GzDecoder::new(&body[..]), &mut text)
            .expect("a gzip body");
        return (id.unwrap(), text);
    }
    (id.unwrap(), String::from_utf8(body).expect("text"))
}

#[test]
fn a_reply_that_stays_large_once_gzipped_is_cut_into_frames_that_join_back() {
    let mut state = 0x9E37_79B9u32;
    let noise: String = (0..200_000)
        .map(|_| {
            state ^= state << 13;
            state ^= state >> 17;
            state ^= state << 5;
            char::from(b'A' + (state >> 8) as u8 % 52)
        })
        .collect();
    let reply = json!({ "id": 5, "result": noise }).to_string();
    let cut = frames(&reply);
    assert!(cut.len() > 3);
    assert!(cut.iter().all(|frame| frame.len() <= FRAME_BYTES));
    assert_eq!(joined(&cut), (5, reply));
}

const POWER_BODY: &str = r#"{"list":[{"secs":[1,60,300],"values":[900,420,310],"activity_id":["i1","i1","i1"],"days":42}],"activities":{"i1":{"id":"i1","name":"Morning loop"}}}"#;

fn engine_with_fitness() -> PersistentEngine {
    use crate::persistence::bodies::CurveKind;
    let mut engine = engine_with_rides();
    let day = |date: &str, ctl: f64, atl: f64| crate::persistence::wellness::WellnessRow {
        date: date.into(),
        ctl: Some(ctl),
        atl: Some(atl),
        ramp_rate: None,
        hrv: None,
        resting_hr: None,
        weight: None,
        sleep_secs: None,
        sleep_score: None,
        soreness: None,
        fatigue: None,
        stress: None,
        mood: None,
        motivation: None,
        raw: None,
    };
    engine
        .upsert_wellness(&[day("2026-01-10", 40.0, 35.0), day("2026-01-11", 41.5, 38.0)])
        .expect("wellness");
    engine
        .set_curve_body(CurveKind::Power, "Ride", 42, false, POWER_BODY)
        .expect("curve");
    engine
}

fn result_of(engine: &PersistentEngine, method: &str, params: &str) -> Value {
    let got = reply(
        engine,
        &format!(r#"{{"id":1,"method":"{method}","params":{params}}}"#),
    );
    assert!(got.get("error").is_none(), "{method} answered {got}");
    got["result"].clone()
}

#[test]
fn the_power_curve_is_the_stored_curve_and_null_when_never_fetched() {
    let engine = engine_with_fitness();
    let got = result_of(
        &engine,
        "fitness.powerCurve",
        r#"{"sport":"Ride","days":42}"#,
    );
    let (_, curve) = crate::persistence::curves::pooled::power_curve_with_unserved(
        &engine.db,
        "Ride",
        42,
        crate::clock::Clock::now(),
    )
    .expect("curve");
    assert_eq!(got["curve"], serde_json::to_value(&curve).unwrap());
    assert_eq!(got["curve"]["watts"], json!([900.0, 420.0, 310.0]));

    let none = result_of(
        &engine,
        "fitness.powerCurve",
        r#"{"sport":"Ride","days":7}"#,
    );
    assert_eq!(none["curve"], Value::Null);
}

/// The wellness day a health platform measured is among the days a linked
/// device reads, with the figures the platform gave and the source of each.
#[test]
fn a_health_platform_wellness_day_is_served_to_a_linked_device() {
    use crate::persistence::library_sources::FfiSourceKind;
    use crate::persistence::wellness::HealthPlatformDay;
    let mut engine = engine_with_fitness();
    engine
        .upsert_health_platform_wellness(
            FfiSourceKind::AppleHealth,
            &[HealthPlatformDay {
                date: "2026-01-12".into(),
                hrv: Some(61.0),
                hrv_method: None,
                resting_hr: Some(52.0),
                weight: None,
                sleep_secs: None,
                steps: None,
            }],
        )
        .expect("a health platform day");

    let got = result_of(
        &engine,
        "fitness.wellness",
        r#"{"oldest":"2026-01-12","newest":"2026-01-12"}"#,
    );
    let day = &got["days"][0];
    assert_eq!(day["date"], json!("2026-01-12"));
    assert_eq!(day["hrv"], json!(61.0));
    assert_eq!(day["restingHr"], json!(52.0));
    assert!(!day["restingHrSource"].is_null(), "{day}");
}

/// An intervals.icu ride of `watts` held for `secs` seconds from `start`.
fn add_powered_ride(engine: &PersistentEngine, id: &str, start: i64, watts: f64, secs: usize) {
    use crate::net::types::StreamDto;
    engine
        .db
        .execute(
            "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng,
                                     start_date, name, distance_meters, duration_secs)
             VALUES (?1, 'Ride', 0, 0, 0, 0, ?2, ?1, 0, 0)",
            rusqlite::params![id, start],
        )
        .unwrap();
    engine
        .db
        .execute(
            "INSERT INTO activity_metrics (activity_id, name, date, distance, moving_time,
                                           elapsed_time, elevation_gain, sport_type)
             VALUES (?1, ?1, ?2, 0, 0, 0, 0, 'Ride')",
            rusqlite::params![id, start],
        )
        .unwrap();
    let series = |kind: &str, data: Vec<f64>| StreamDto {
        kind: kind.into(),
        data: data.into_iter().map(Some).collect(),
        data2: None,
        lists: None,
    };
    engine
        .store_trackless_streams(
            id,
            &[
                series("time", (0..secs).map(|t| t as f64).collect()),
                series("watts", vec![watts; secs]),
            ],
        )
        .unwrap();
}

/// Scenario: a custom range closed in 2023 on a library whose stored curve
/// covers the last 42 days. Expected behaviour: the three curve reads answer
/// from the rides inside the range, never from the stored curve that ends
/// today.
#[test]
fn a_curve_read_for_a_window_that_closed_earlier_is_worked_out_from_its_rides() {
    let engine = engine_with_fitness();
    let end: i64 = 1_700_000_000;
    add_powered_ride(&engine, "i-in-range", end - 10 * 86_400, 280.0, 1300);

    let got = result_of(
        &engine,
        "fitness.powerCurve",
        &format!(r#"{{"sport":"Ride","days":42,"endTs":{end}}}"#),
    );

    assert_eq!(got["curve"]["source"], "veloq");
    assert_ne!(got["curve"]["watts"], json!([900.0, 420.0, 310.0]));
    let held: Vec<&str> = got["curve"]["activityIds"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(Value::as_str)
        .collect();
    assert!(!held.is_empty() && held.iter().all(|id| *id == "i-in-range"));

    let none = result_of(
        &engine,
        "fitness.powerCurve",
        &format!(
            r#"{{"sport":"Ride","days":42,"endTs":{}}}"#,
            end - 400 * 86_400
        ),
    );
    assert_eq!(none["curve"], Value::Null, "no ride, so no curve");

    let pace = result_of(
        &engine,
        "fitness.paceCurve",
        &format!(r#"{{"sport":"Run","days":42,"endTs":{end},"gap":true}}"#),
    );
    assert_eq!(pace["curve"], Value::Null);

    let efforts = result_of(
        &engine,
        "fitness.bestEfforts",
        &format!(r#"{{"days":42,"endTs":{end}}}"#),
    );
    let ride = efforts["sports"]
        .as_array()
        .unwrap()
        .iter()
        .find(|s| s["sport"] == "Ride")
        .unwrap();
    assert_eq!(ride["fetched"], true);
    assert!(
        ride["efforts"]
            .as_array()
            .unwrap()
            .iter()
            .any(|e| e["activityId"] == "i-in-range")
    );
}

#[test]
fn activities_answer_through_the_dispatcher_and_an_unknown_column_is_refused() {
    let engine = engine_with_fitness();
    let got = result_of(
        &engine,
        "fitness.activities",
        r#"{"startTs":0,"endTs":4102444800,"sportFamilies":[],"pair":{"x":"distance","y":"load"}}"#,
    );
    let ids = got["ids"].as_array().expect("ids");
    assert!(got["distance"].is_string(), "{got}");
    assert_eq!(got["matchedCount"].as_u64(), Some(ids.len() as u64));

    let refusal = error_of(
        &engine,
        "fitness.activities",
        r#"{"startTs":0,"endTs":86400,"sportFamilies":[],"pair":{"x":"distance","y":"mood"}}"#,
    );
    assert!(refusal.starts_with("bad params"), "{refusal}");
}

#[test]
fn totals_answer_through_the_dispatcher_and_a_window_ending_before_it_starts_is_refused() {
    let engine = engine_with_fitness();
    let got = result_of(
        &engine,
        "fitness.totals",
        r#"{"startTs":1735689600,"endTs":1738281600,"bucket":"month","sportFamilies":["ride"]}"#,
    );
    let months = got["buckets"].as_array().expect("buckets");
    assert_eq!(months[0]["startDay"], "2025-01-01");
    assert!(got["coverage"].is_string(), "{got}");
    assert!(got["cumulative"].is_array());

    let all_time = result_of(
        &engine,
        "fitness.totals",
        r#"{"startTs":null,"endTs":1738281600,"bucket":"month","sportFamilies":["ride"]}"#,
    );
    assert!(all_time["buckets"].is_array(), "{all_time}");
    assert!(all_time["cumulative"].is_array(), "{all_time}");

    let refusal = error_of(
        &engine,
        "fitness.totals",
        r#"{"startTs":100,"endTs":50,"bucket":"week","sportFamilies":[]}"#,
    );
    assert!(refusal.starts_with("bad params"), "{refusal}");
    let too_many = error_of(
        &engine,
        "fitness.totals",
        r#"{"startTs":0,"endTs":2000000000,"bucket":"week","sportFamilies":[]}"#,
    );
    assert!(too_many.starts_with("bad params"), "{too_many}");
}

const DAY: i64 = 86_400;
const WEIGHT_TRAINING_BASE: i64 = 1_700_000_000;
const CATEGORY: u16 = 7;

fn a_set(order: u32, weight_kg: f64) -> crate::fit::FitExerciseSet {
    crate::fit::FitExerciseSet {
        set_order: order,
        exercise_category: CATEGORY,
        exercise_name: None,
        set_type: 0,
        repetitions: Some(8),
        weight_kg: Some(weight_kg),
        duration_secs: None,
        start_time: None,
        corrected_from: None,
        side: None,
    }
}

/// Two strength sessions a day apart, a ride the strength reads must not see,
/// and one muscle the category trains as primary.
fn engine_with_strength() -> PersistentEngine {
    let engine = PersistentEngine::in_memory().expect("engine");
    for (id, name, date, sport) in [
        ("s1", "Push day", WEIGHT_TRAINING_BASE, "WeightTraining"),
        (
            "s2",
            "Pull day",
            WEIGHT_TRAINING_BASE + DAY,
            "WeightTraining",
        ),
        ("r1", "Lake loop", WEIGHT_TRAINING_BASE, "Ride"),
    ] {
        engine
            .db
            .execute(
                "INSERT INTO activity_metrics (activity_id, name, date, distance, moving_time,
                     elapsed_time, elevation_gain, sport_type)
                 VALUES (?1, ?2, ?3, 0, 0, 0, 0, ?4)",
                rusqlite::params![id, name, date, sport],
            )
            .expect("an activity");
    }
    engine
        .store_exercise_sets("s1", &[a_set(0, 40.0), a_set(1, 42.5)])
        .expect("sets");
    engine
        .store_exercise_sets("s2", &[a_set(0, 50.0)])
        .expect("sets");
    engine
        .mark_fit_outcome("s1", crate::persistence::FitOutcome::Parsed)
        .expect("outcome");
    engine
        .mark_fit_outcome("s2", crate::persistence::FitOutcome::Parsed)
        .expect("outcome");
    engine
}

/// A wall-clock instant two days into the fixture's week.
const NOW_WALL: i64 = WEIGHT_TRAINING_BASE + 2 * DAY + 1_000;

#[test]
fn the_period_is_the_days_ending_tonight_and_the_weeks_are_seven_days_each() {
    let (start, end, weeks) =
        crate::objects::strength::screen_windows(NOW_WALL, 7, None, STRENGTH_WEEKS);
    let day_start = |ts: i64| ts.div_euclid(DAY) * DAY;
    assert_eq!(end, day_start(NOW_WALL) + DAY - 1);
    assert_eq!(start, day_start(NOW_WALL) - 6 * DAY);
    assert_eq!(weeks.len(), 4);
    assert_eq!(weeks[3].end_ts, end as f64);
    for week in &weeks {
        assert_eq!(week.end_ts - week.start_ts + 1.0, (7 * DAY) as f64);
    }
    for pair in weeks.windows(2) {
        assert_eq!(pair[1].start_ts, pair[0].end_ts + 1.0);
    }
}

#[test]
fn a_period_that_closed_before_today_counts_only_its_own_days() {
    let engine = engine_with_strength();
    let first_day_end = WEIGHT_TRAINING_BASE.div_euclid(DAY) * DAY + DAY - 1;
    let activity_count = |ask: &str| {
        let request = write_request("strength.screen", ask);
        let got: Value =
            serde_json::from_str(&answer_from(&engine.db, &Caller::default(), &request))
                .expect("a JSON reply");
        assert!(got.get("error").is_none(), "{got}");
        got["result"]["summary"]["activityCount"].as_u64().unwrap()
    };
    let to_today = format!(r#"{{"nowWallSeconds":{NOW_WALL},"periodDays":30}}"#);
    assert_eq!(activity_count(&to_today), 2);
    let closed =
        format!(r#"{{"nowWallSeconds":{NOW_WALL},"periodDays":30,"endTs":{first_day_end}}}"#);
    assert_eq!(activity_count(&closed), 1);
    let none = format!(r#"{{"nowWallSeconds":{NOW_WALL},"periodDays":30,"endTs":null}}"#);
    assert_eq!(activity_count(&none), 2);
}

#[test]
fn the_period_ends_on_the_day_it_is_given_and_the_weeks_still_end_tonight() {
    let day_start = |ts: i64| ts.div_euclid(DAY) * DAY;
    let end_ts = NOW_WALL - 5 * DAY;
    let (start, end, weeks) =
        crate::objects::strength::screen_windows(NOW_WALL, 7, Some(end_ts), STRENGTH_WEEKS);
    assert_eq!(end, day_start(end_ts) + DAY - 1);
    assert_eq!(start, day_start(end_ts) - 6 * DAY);
    assert_eq!(weeks[3].end_ts, (day_start(NOW_WALL) + DAY - 1) as f64);
}

fn reply_from(engine: &PersistentEngine, caller: &Caller, request: &str) -> Value {
    serde_json::from_str(&answer_from(&engine.db, caller, request)).expect("a JSON reply")
}

#[test]
fn a_setting_outside_the_allow_list_is_refused_and_its_value_never_crosses() {
    let engine = engine_with_rides();
    let secret = "k3y-value-that-must-not-cross";
    for key in ["intervals-api-key", "__library_id", "oauth-token"] {
        engine
            .db
            .execute(
                "INSERT OR REPLACE INTO settings (key, value) VALUES (?1, ?2)",
                [key, secret],
            )
            .unwrap();
    }
    let text = answer(
        &engine.db,
        r#"{"id":1,"method":"settings.get","params":{"keys":["intervals-api-key","veloq-unit-preference","__library_id","oauth-token"]}}"#,
    );
    assert!(!text.contains(secret), "{text}");
    let got: Value = serde_json::from_str(&text).unwrap();
    assert_eq!(
        got["result"]["refused"],
        json!(["intervals-api-key", "__library_id", "oauth-token"])
    );
    let answered: Vec<&str> = got["result"]["values"]
        .as_array()
        .unwrap()
        .iter()
        .map(|row| row["key"].as_str().unwrap())
        .collect();
    assert_eq!(answered, ["veloq-unit-preference"]);
}

#[test]
fn no_allowed_setting_key_is_a_credential_or_an_account_key() {
    for key in SETTING_KEYS {
        let lowered = key.to_lowercase();
        assert!(
            ![
                "key",
                "token",
                "secret",
                "password",
                "credential",
                "athlete"
            ]
            .iter()
            .any(|word| lowered.contains(word)),
            "{key}"
        );
        assert!(!key.starts_with("__"), "{key}");
    }
}

#[test]
fn the_stored_preference_objects_are_not_readable_as_settings() {
    for key in [
        "veloq-map-preferences",
        "veloq-notification-preferences",
        "dashboard_summary_card",
        "veloq-summary-card",
    ] {
        assert!(!SETTING_KEYS.contains(&key), "{key}");
    }
}

const WATTS_BODY: &str =
    r#"[{"type":"time","data":[0,1,2,3]},{"type":"watts","data":[100,150,200,250]}]"#;

/// A ride with series, two laps, a custom section cut from it and one
/// strength set stored under another activity.
fn engine_with_a_whole_ride() -> PersistentEngine {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    engine
        .upsert_activity_bodies(&[(
            "r1".into(),
            1_736_940_000,
            r#"{"id":"r1","type":"Ride","name":"Hill repeats","moving_time":3600}"#.into(),
        )])
        .expect("bodies");
    engine
        .set_interval_body(
            "r1",
            r#"{"icu_intervals":[
                {"id":1,"type":"WORK","start_time":0,"end_time":2,"start_index":0,"end_index":2},
                {"id":2,"type":"RECOVERY","start_time":2,"end_time":4,"start_index":2,"end_index":4}]}"#,
        )
        .expect("laps");
    engine
        .set_stream_body("r1", "time,watts", WATTS_BODY)
        .expect("series");
    engine
        .db
        .execute(
            "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                distance_meters, is_user_defined, version, created_at, source_activity_id,
                bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng)
             VALUES ('c1', 'custom', 'Lantern', 'Ride', '[[46.2,7.3],[46.21,7.3]]', 400.0, 1, 1,
                '2026-01-01T00:00:00Z', 'r1', 46.2, 46.21, 7.3, 7.31)",
            [],
        )
        .expect("insert the section");
    engine
        .store_exercise_sets(
            "r1",
            &[crate::fit::FitExerciseSet {
                set_order: 0,
                exercise_category: 7,
                exercise_name: None,
                set_type: 0,
                repetitions: Some(5),
                weight_kg: Some(40.0),
                duration_secs: Some(30.0),
                start_time: None,
                corrected_from: None,
                side: None,
            }],
        )
        .expect("sets");
    engine
}

/// Scenario: the page asks `activity.streams` packed.
///
/// Expected behaviour: each series decodes to the samples the float answer of
/// the same ask carries, and the answer is smaller than the float one.
#[test]
fn a_packed_streams_ask_decodes_to_the_float_answer() {
    let engine = engine_with_a_whole_ride();
    let ask = |packed: bool| format!(r#"{{"id":"r1","types":["watts","time"],"packed":{packed}}}"#);
    let as_floats = result_of(&engine, "activity.streams", &ask(false));
    let packed = result_of(&engine, "activity.streams", &ask(true));
    let bytes = |answer: &Value, field: &str| {
        use base64::Engine as _;
        base64::engine::general_purpose::STANDARD
            .decode(answer[field].as_str().unwrap())
            .unwrap()
    };
    for field in ["watts", "time"] {
        let wide = bytes(&as_floats, field);
        let narrow = bytes(&packed, field);
        let decoded = crate::persistence::codec::decode_series(&narrow).expect("stored form");
        assert_eq!(decoded.len() * 8, wide.len(), "{field}");
        for (at, sample) in decoded.iter().enumerate() {
            let float = f64::from_le_bytes(wide[at * 8..at * 8 + 8].try_into().unwrap());
            match sample {
                Some(value) => assert!((value - float).abs() < 0.5, "{field} {at}"),
                None => assert!(float.is_nan(), "{field} {at}"),
            }
        }
        assert!(narrow.len() < wide.len(), "{field}");
    }
    assert_eq!(packed["latlng"], as_floats["latlng"]);
}

/// A library of `rides` rides and `runs` runs, each with a short track and a
/// metrics row, the newest id last: `x0` is the oldest.
fn engine_with_mapped_activities(rides: usize, runs: usize) -> PersistentEngine {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    let mut stored = Vec::new();
    let mut metrics = Vec::new();
    for at in 0..rides + runs {
        let sport = if at < rides { "Ride" } else { "Run" };
        let id = format!("x{at}");
        let track = (0..4)
            .map(|i| crate::GpsPoint {
                latitude: 46.0 + f64::from(i) * 0.001,
                longitude: 7.0 + at as f64 * 0.0001,
                elevation: None,
            })
            .collect();
        stored.push((id.clone(), track, sport.to_string()));
        metrics.push(crate::types::ActivityMetrics {
            activity_id: id.clone(),
            name: format!("Out {id}"),
            date: 1_700_000_000 + at as i64 * 86_400,
            distance: 1000.0,
            moving_time: 300,
            elapsed_time: 300,
            elevation_gain: 0.0,
            avg_hr: None,
            avg_power: None,
            sport_type: sport.to_string(),
            training_load: None,
            ftp: None,
            power_zone_times: None,
            hr_zone_times: None,
        });
    }
    engine.add_activities_batch(stored).expect("activities");
    engine.set_activity_metrics(metrics).expect("metrics");
    engine
}

fn tracks_ask(sports: &str, limit: u32) -> String {
    format!(
        r#"{{"id":4,"method":"geo.tracks","params":{{"startDate":0,"endDate":2000000000,"sportTypes":{sports},"distanceBand":"all","isMetric":true,"nameNeedle":"","limit":{limit}}}}}"#
    )
}

fn drawn_ids(got: &Value) -> Vec<String> {
    let layer: Value =
        serde_json::from_str(got["result"]["text"].as_str().expect("text")).expect("GeoJSON");
    layer["features"]
        .as_array()
        .expect("features")
        .iter()
        .map(|feature| {
            feature["properties"]["id"]
                .as_str()
                .expect("id")
                .to_string()
        })
        .collect()
}

/// Scenario: the map asked for its lines under a sport filter.
///
/// Expected behaviour: the lines are exactly the activities `map.screen` lists
/// under the same ask, in its order, each carrying its sport and date.
#[test]
fn the_tracks_layer_draws_the_activities_the_map_screen_lists_in_its_order() {
    let engine = engine_with_mapped_activities(5, 3);

    let screen = reply(
        &engine,
        r#"{"id":3,"method":"map.screen","params":{"startDate":0,"endDate":2000000000,"sportTypes":["Run"],"distanceBand":"all","isMetric":true,"nameNeedle":""}}"#,
    );
    let listed: Vec<String> = screen["result"]["activities"]
        .as_array()
        .expect("activities")
        .iter()
        .map(|a| a["activityId"].as_str().expect("id").to_string())
        .collect();
    let got = reply(&engine, &tracks_ask(r#"["Run"]"#, 100));

    assert_eq!(listed, ["x7", "x6", "x5"]);
    assert_eq!(drawn_ids(&got), listed);
    assert_eq!(got["result"]["count"], 3);
    assert_eq!(got["result"]["drawn"], 3);
    let layer: Value = serde_json::from_str(got["result"]["text"].as_str().unwrap()).unwrap();
    let first = &layer["features"][0];
    assert_eq!(first["properties"]["sport"], "Run");
    assert_eq!(first["properties"]["date"], 1_700_000_000 + 7 * 86_400);
    assert_eq!(first["geometry"]["type"], "LineString");
}

/// Scenario: a browser ask names a sport family and a moving-time range
/// besides the band, or names the band alone.
///
/// Expected behaviour: the new fields narrow the lines and the screen read
/// through the one filter, and an ask with the band alone keeps everything.
#[test]
fn the_browser_asks_take_families_and_ranges_beside_the_band() {
    let engine = engine_with_mapped_activities(2, 1);
    let ask = |extra: &str| {
        format!(
            r#"{{"id":4,"method":"geo.tracks","params":{{"startDate":0,"endDate":2000000000,"distanceBand":"all","limit":10{extra}}}}}"#
        )
    };

    assert_eq!(drawn_ids(&reply(&engine, &ask(""))), ["x2", "x1", "x0"]);
    assert_eq!(
        drawn_ids(&reply(&engine, &ask(r#","sportFamilies":["run"]"#))),
        ["x2"]
    );
    assert!(drawn_ids(&reply(&engine, &ask(r#","minMovingTime":301"#))).is_empty());
    assert_eq!(
        drawn_ids(&reply(
            &engine,
            &ask(r#","maxMovingTime":300,"minDistance":1000"#)
        ))
        .len(),
        3
    );

    let screen = reply(
        &engine,
        r#"{"id":3,"method":"map.screen","params":{"startDate":0,"endDate":2000000000,"distanceBand":"all","sportFamilies":["ride"]}}"#,
    );
    assert_eq!(
        screen["result"]["activities"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
}

fn insights_ask(now: i64) -> crate::FfiInsightsParams {
    crate::FfiInsightsParams {
        history_limit: 20,
        current_start: 0.0,
        current_end: now as f64,
        prev_start: 0.0,
        prev_end: 0.0,
        chronic_start: 0.0,
        today_start: (now - 50_000) as f64,
        include_sections: true,
        ranked_limit: 50,
        active_window_days: 90,
        strength_month: crate::FfiTimestampRange {
            start_ts: (now - 28 * 86_400) as f64,
            end_ts: now as f64,
        },
        strength_weeks: Vec::new(),
        wellness_oldest: "2025-01-01".into(),
        wellness_newest: "2025-01-31".into(),
    }
}

/// The two rides with the metrics rows the insights read totals.
fn engine_with_ride_metrics() -> PersistentEngine {
    let mut engine = engine_with_rides();
    let metrics =
        |id: &str, date: i64, sport: &str, moving_time: u32| crate::types::ActivityMetrics {
            activity_id: id.into(),
            name: id.into(),
            date,
            distance: 20_000.0,
            moving_time,
            elapsed_time: moving_time,
            elevation_gain: 0.0,
            avg_hr: None,
            avg_power: None,
            sport_type: sport.into(),
            training_load: Some(50.0),
            ftp: None,
            power_zone_times: None,
            hr_zone_times: None,
        };
    engine
        .set_activity_metrics(vec![
            metrics("i1", 1_736_940_000, "Ride", 3600),
            metrics("i2", 1_737_040_000, "Run", 1800),
        ])
        .expect("metrics");
    engine
}

#[test]
fn the_insights_read_derives_its_week_windows_from_the_clock_it_is_given() {
    let engine = engine_with_ride_metrics();
    // The ask carries zeros for every window, as the phone's does: a page that
    // sent its own would otherwise get a different week from the phone.
    let mut ask = insights_ask(1_737_050_000);
    ask.current_start = 5.0;
    ask.chronic_start = 7.0;
    let request = json!({"id": 12, "method": "insights.data", "params": ask}).to_string();
    let got = reply(&engine, &request);
    assert_eq!(got["result"]["currentWeek"]["count"], 2);
}

/// Two rides on one route and one section they both traverse, with a ledger
/// row that names a ride and a retired section.
fn engine_with_a_route_and_a_section() -> PersistentEngine {
    let mut engine = engine_with_rides();
    let metrics: Vec<crate::types::ActivityMetrics> =
        [("r1", 1_700_000_000i64), ("r2", 1_700_086_400)]
            .into_iter()
            .map(|(id, date)| crate::types::ActivityMetrics {
                activity_id: id.into(),
                name: format!("Loop {id}"),
                date,
                distance: 1000.0,
                moving_time: 300,
                elapsed_time: 300,
                elevation_gain: 0.0,
                avg_hr: None,
                avg_power: None,
                sport_type: "Ride".into(),
                training_load: None,
                ftp: None,
                power_zone_times: None,
                hr_zone_times: None,
            })
            .collect();
    for id in ["r1", "r2"] {
        let track = (0..60)
            .map(|i| crate::GpsPoint {
                latitude: 46.0 + f64::from(i) * 0.001,
                longitude: 7.0,
                elevation: None,
            })
            .collect();
        engine
            .add_activity(id.into(), track, "Ride".into())
            .expect("activity");
    }
    engine.set_activity_metrics(metrics).expect("metrics");
    crate::persistence::linked_devices::add(
        &engine.db,
        "Laptop",
        BROWSER,
        None,
        crate::remote::service::now(),
    )
    .expect("link the browser");
    engine
        .db
        .execute(
            "INSERT INTO route_groups (id, representative_id, activity_ids, sport_type, activity_count)
             VALUES ('g1', 'r1', '[\"r1\",\"r2\"]', 'Ride', 2)",
            [],
        )
        .expect("group");
    engine
        .db
        .execute(
            "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                distance_meters, disabled, version, source_activity_id)
             VALUES ('s1', 'auto', 'Lake climb', 'Ride', '[[46.0,7.0],[46.001,7.0]]', 800.0, 0, 1, NULL)",
            [],
        )
        .expect("section");
    for (activity, lap_time) in [("r1", 200.0f64), ("r2", 240.0)] {
        engine
            .db
            .execute(
                "INSERT INTO section_activities (section_id, activity_id, direction,
                     start_index, end_index, distance_meters, lap_time, lap_pace, excluded)
                 VALUES ('s1', ?1, 'same', 0, 40, 800.0, ?2, ?3, ?4)",
                rusqlite::params![
                    activity,
                    lap_time,
                    800.0 / lap_time,
                    i32::from(activity == "r2")
                ],
            )
            .expect("traversal");
    }
    engine
        .append_section_history(
            "s1",
            "recut",
            Some(r#"{"around":["r1","r2","gone"]}"#),
            None,
        )
        .expect("ledger row");
    engine
}

fn error_of(engine: &PersistentEngine, method: &str, params: &str) -> String {
    let got = reply(
        engine,
        &format!(r#"{{"id":1,"method":"{method}","params":{params}}}"#),
    );
    got["error"]
        .as_str()
        .unwrap_or_else(|| panic!("{method} answered {got}"))
        .to_owned()
}

/// The figures read off the whole library: a count of it at the top of the
/// answer, a rank among all its sections wherever a section sits. A nested
/// `activityCount` is a section's own and stays.
fn library_figures_in(value: &Value, path: &str, found: &mut Vec<String>) {
    match value {
        Value::Object(map) => {
            for (key, inner) in map {
                let here = format!("{path}.{key}");
                let top_count =
                    path.is_empty() && matches!(key.as_str(), "activityCount" | "sectionCount");
                if top_count || matches!(key.as_str(), "rankScore" | "sportRankScore") {
                    found.push(here.clone());
                }
                library_figures_in(inner, &here, found);
            }
        }
        Value::Array(items) => {
            for item in items {
                library_figures_in(item, path, found);
            }
        }
        _ => {}
    }
}

#[test]
fn a_per_item_answer_carries_no_figure_read_off_the_whole_library() {
    let engine = engine_with_a_route_and_a_section();
    for (method, params) in [
        ("route.detail", r#"{"id":"g1"}"#),
        ("section.detail", r#"{"id":"s1"}"#),
        ("activity.detail", r#"{"id":"r1"}"#),
        ("activity.detail", r#"{"id":"r2"}"#),
    ] {
        let answer = result_of(&engine, method, params);
        let mut found = Vec::new();
        library_figures_in(&answer, "", &mut found);
        assert!(found.is_empty(), "{method} {params} carries {found:?}");
    }
    let section = result_of(&engine, "section.detail", r#"{"id":"s1"}"#);
    assert_eq!(section["section"]["id"], "s1");
}

/// Scenario: a click on the page's heatmap asks what lies under the point,
/// with the heatmap on and with it off, and a zoom outside the heatmap's.
///
/// Expected behaviour: the answer is the record the phone's own under-point
/// read returns for the same point and zoom, serialised as the page reads it:
/// the activity whose track passes the point is listed and the one whose box
/// holds the point but whose track does not is not. A heatmap that is off
/// answers the empty record; a zoom outside 1 to 17 and a point that is not a
/// coordinate are errors.
#[test]
fn the_under_point_answer_is_the_phones_own_read() {
    use crate::test_globals::{init_global_engine, serial_global_state};
    use tracematch::GpsPoint;

    let _serial = serial_global_state();
    let _tmp = init_global_engine("link-under-point.db");
    let line = |lng: f64| -> Vec<GpsPoint> {
        (0..40)
            .map(|i| GpsPoint::new(46.18 + 0.04 * f64::from(i) / 39.0, lng))
            .collect()
    };
    let ring = vec![
        GpsPoint::new(46.19, 7.34),
        GpsPoint::new(46.19, 7.36),
        GpsPoint::new(46.21, 7.36),
        GpsPoint::new(46.21, 7.34),
        GpsPoint::new(46.19, 7.34),
    ];
    crate::persistence::with_persistent_engine(|e| {
        for (id, track) in [("near", line(7.35)), ("ring", ring)] {
            e.add_activity(id.into(), track, "Ride".into())
                .expect("activity");
            e.set_activity_metrics(vec![crate::ActivityMetrics {
                activity_id: id.into(),
                name: format!("ride {id}"),
                date: 1_700_000_000,
                distance: 10_000.0,
                moving_time: 1_800,
                elapsed_time: 1_900,
                elevation_gain: 0.0,
                avg_hr: None,
                avg_power: None,
                sport_type: "Ride".into(),
                training_load: None,
                ftp: None,
                power_zone_times: None,
                hr_zone_times: None,
            }])
            .expect("metrics");
        }
        crate::persistence::tiles::serve_engine_for_test(e);
    })
    .expect("engine");
    let engine = engine_with_rides();
    let ask = |latitude: f64, longitude: f64, zoom: u32| {
        reply(
            &engine,
            &format!(
                r#"{{"id":1,"method":"heatmap.underPoint","params":{{"latitude":{latitude},"longitude":{longitude},"zoom":{zoom}}}}}"#
            ),
        )
    };

    let open = ask(46.2, 7.35, 14);
    let too_deep = ask(46.2, 7.35, 18);
    let world = ask(46.2, 7.35, 0);
    let off_the_globe = ask(146.2, 7.35, 14);
    let phone = crate::persistence::under_point::activities_under_point(46.2, 7.35, 14)
        .expect("the phone's read");
    crate::persistence::tiles::serve_heatmap_dir_for_test(None);
    let closed = ask(46.2, 7.35, 14);

    assert_eq!(open["result"], serde_json::to_value(&phone).unwrap());
    assert_eq!(phone.total, 1);
    assert_eq!(phone.groups[0].activities[0].id, "near");
    assert!(closed["result"]["groups"].as_array().unwrap().is_empty());
    assert_eq!(closed["result"]["total"], json!(0));
    for refused in [&too_deep, &world, &off_the_globe] {
        assert!(refused["error"].is_string(), "answered {refused}");
    }
}

/// Scenario: a list of routes asks the link's nearby read for routes alone, so the sections that
/// start nearer the point do not take the places the routes were asked for.
///
/// Expected behaviour: with `kinds` naming routes the read answers ten routes; with `kinds`
/// absent or empty it answers both kinds, the three sections nearest first and then seven routes;
/// a kind it does not know is refused.
#[test]
fn nearby_places_lists_the_kinds_asked_so_sections_do_not_crowd_routes() {
    use crate::persistence::nearby_routes::NEARBY_LIMIT;
    use crate::persistence::nearby_routes_tests::{add_route_of, add_section};

    let mut engine = PersistentEngine::in_memory().expect("engine");
    for i in 0..NEARBY_LIMIT {
        add_route_of(
            &mut engine,
            &format!("r{i:02}"),
            800.0 + i as f64 * 50.0,
            "Ride",
            &[1_800, 1_700],
        );
    }
    for (i, north) in [100.0, 200.0, 300.0].into_iter().enumerate() {
        add_section(
            &mut engine,
            &format!("climb{i}"),
            north,
            &[(80.0, 1_695_000_000)],
        );
    }
    let kinds_answered = |kinds: &str| -> Vec<String> {
        let got = reply(
            &engine,
            &format!(
                r#"{{"id":1,"method":"nearby.places","params":{{"latitude":46.0,"longitude":7.0,"sport":"Ride"{kinds}}}}}"#
            ),
        );
        assert!(got["error"].is_null(), "answered {got}");
        got["result"]["places"]
            .as_array()
            .expect("the places")
            .iter()
            .map(|place| place["kind"].as_str().expect("a kind").to_owned())
            .collect()
    };
    let of_kind =
        |kinds: &[String], kind: &str| kinds.iter().filter(|k| k.as_str() == kind).count();

    let routes_only = kinds_answered(r#","kinds":["route"]"#);
    assert_eq!(routes_only, vec!["route".to_owned(); NEARBY_LIMIT]);

    let both = kinds_answered("");
    assert_eq!(both.len(), NEARBY_LIMIT);
    assert_eq!(of_kind(&both, "section"), 3);
    assert_eq!(of_kind(&both, "route"), 7);
    assert!(
        both[..3].iter().all(|k| k.as_str() == "section"),
        "{both:?}"
    );
    assert_eq!(kinds_answered(r#","kinds":[]"#), both);

    let unknown = reply(
        &engine,
        r#"{"id":1,"method":"nearby.places","params":{"latitude":46.0,"longitude":7.0,"sport":"Ride","kinds":["walk"]}}"#,
    );
    assert!(unknown["error"].is_string(), "answered {unknown}");
}

fn overlay_line(points: &[(f64, f64)]) -> Vec<u8> {
    let points: Vec<crate::GpsPoint> = points
        .iter()
        .map(|&(lat, lng)| crate::GpsPoint::new(lat, lng))
        .collect();
    crate::persistence::codec::encode_polyline(&points)
}

/// Scenario: two matched sections, one traced in two directions, the first
/// holding the record.
///
/// Expected behaviour: both section lines, a portion per direction in the
/// order of the encounters, and a record point at the first section's start.
#[test]
fn the_overlay_writes_sections_portions_and_the_record_point() {
    let s_a = overlay_line(&[(46.2, 7.3), (46.21, 7.31)]);
    let s_b = overlay_line(&[(46.3, 7.3), (46.31, 7.31)]);
    let trace = overlay_line(&[(46.2, 7.3), (46.205, 7.305)]);
    let sections = [
        crate::basemap::OverlaySection {
            id: "s_a",
            name: Some("Col"),
            polyline: &s_a,
        },
        crate::basemap::OverlaySection {
            id: "s_b",
            name: None,
            polyline: &s_b,
        },
    ];
    let encounters = [
        crate::basemap::OverlayEncounter {
            section_id: "s_b",
            direction: "reverse",
            is_pr: false,
        },
        crate::basemap::OverlayEncounter {
            section_id: "s_a",
            direction: "forward",
            is_pr: true,
        },
        crate::basemap::OverlayEncounter {
            section_id: "s_a",
            direction: "reverse",
            is_pr: false,
        },
    ];

    let text = crate::basemap::activity_overlay_features(
        &sections,
        &[("s_a", trace.as_slice())],
        &encounters,
        &["s_a"],
    );

    let layer: Value = serde_json::from_str(&text).expect("GeoJSON");
    let features = layer["features"].as_array().unwrap();
    let kinds: Vec<_> = features
        .iter()
        .map(|f| f["properties"]["kind"].as_str().unwrap())
        .collect();
    assert_eq!(kinds, ["section", "section", "portion", "portion", "pr"]);
    assert_eq!(features[0]["properties"]["id"], "s_b");
    assert_eq!(features[1]["properties"]["id"], "s_a");
    assert_eq!(features[1]["properties"]["name"], "Col");
    assert_eq!(features[1]["properties"]["isPR"], true);
    assert_eq!(features[0]["properties"]["isPR"], false);
    assert_eq!(features[2]["properties"]["direction"], "forward");
    assert_eq!(features[2]["properties"]["isPR"], true);
    assert_eq!(features[3]["properties"]["direction"], "reverse");
    assert_eq!(features[3]["properties"]["isPR"], false);
    assert_eq!(features[2]["properties"]["sectionId"], "s_a");
    assert_eq!(
        features[4]["geometry"],
        json!({"type":"Point","coordinates":[7.3, 46.2]})
    );
    assert!(features[1]["properties"]["colorIndex"].as_u64().unwrap() < 5);
}

#[test]
fn the_overlay_leaves_out_a_line_under_two_points() {
    let one = overlay_line(&[(46.2, 7.3)]);
    let sections = [crate::basemap::OverlaySection {
        id: "s_a",
        name: None,
        polyline: &one,
    }];
    let text = crate::basemap::activity_overlay_features(
        &sections,
        &[("s_a", one.as_slice())],
        &[],
        &["s_a"],
    );
    let layer: Value = serde_json::from_str(&text).unwrap();
    assert_eq!(layer, json!({"type":"FeatureCollection","features":[]}));
}

#[test]
fn a_saved_workout_downloads_in_each_form_and_an_unknown_one_is_refused() {
    use base64::Engine as _;

    let mut engine = linked_strength_engine();
    let id = saved_id(&mut engine, PUSH_WORKOUT);
    let json = crate::persistence::export::strength::strength_workout_json(&engine.db, &id)
        .expect("the phone's file");
    let fit = engine.export_strength_workout_fit(&id).expect("the fit");
    let ask = |id: &str, form: &str| {
        reply(
            &engine,
            &format!(
                r#"{{"id":1,"method":"export.strengthWorkout","params":{{"id":"{id}","form":"{form}"}}}}"#
            ),
        )
    };
    for (form, name, content) in [
        ("json", json.filename.as_str(), json.content.as_bytes()),
        ("fit", "Push.fit", fit.as_slice()),
    ] {
        let got = ask(&id, form);
        assert_eq!(got["result"]["filename"], name, "{got}");
        let sent = base64::engine::general_purpose::STANDARD
            .decode(got["result"]["content"].as_str().expect("content"))
            .expect("base64");
        assert_eq!(sent, content, "{form}");

        let unknown = ask("absent", form);
        assert!(unknown.get("error").is_some(), "{unknown}");
    }
    let other = ask(&id, "csv");
    assert!(other.get("error").is_some(), "{other}");
}

/// The route-and-section engine with a browser linked, a second section and a
/// second named route, and one route attempt under the first route.
fn engine_for_edits() -> PersistentEngine {
    let engine = engine_with_a_route_and_a_section();
    engine
        .db
        .execute(
            "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                distance_meters, disabled, version, source_activity_id)
             VALUES ('s2', 'auto', 'Ridge', 'Ride', '[[46.0,7.0],[46.001,7.0]]', 800.0, 0, 1, NULL)",
            [],
        )
        .expect("second section");
    engine
        .db
        .execute(
            "INSERT INTO route_groups (id, representative_id, activity_ids, sport_type, activity_count)
             VALUES ('g2', 'r2', '[\"r2\"]', 'Ride', 1)",
            [],
        )
        .expect("second group");
    for activity in ["r1", "r2"] {
        engine
            .db
            .execute(
                "INSERT INTO activity_matches (route_id, activity_id, match_percentage, direction)
                 VALUES ('g1', ?1, 100.0, 'same')",
                [activity],
            )
            .expect("match");
    }
    engine
}

fn send(engine: &mut PersistentEngine, method: &str, params: &str) -> Value {
    written(
        engine,
        &format!(r#"{{"id":1,"method":"{method}","params":{params}}}"#),
    )
}

fn section_of(engine: &PersistentEngine, id: &str) -> crate::FfiSection {
    crate::persistence::screens::pooled::section_detail_data(&engine.db, id)
        .section
        .expect("the section")
}

fn excluded_in_section(engine: &PersistentEngine, id: &str) -> Vec<String> {
    crate::persistence::screens::pooled::section_detail_data(&engine.db, id).excluded_activity_ids
}

fn excluded_in_route(engine: &PersistentEngine, id: &str) -> Vec<String> {
    crate::persistence::screens::pooled::route_detail_data(&engine.db, id)
        .excluded_attempts
        .into_iter()
        .map(|row| row.activity_id)
        .collect()
}

#[test]
fn a_lift_mark_is_the_one_the_phone_makes_and_unmarking_takes_it_back() {
    let mut engine = engine_for_edits();
    let got = send(
        &mut engine,
        "section.setLift",
        r#"{"id":"s1","isLift":true}"#,
    );
    assert_eq!(got["result"], json!({ "ok": true }));
    assert!(section_of(&engine, "s1").is_lift);
    send(
        &mut engine,
        "section.setLift",
        r#"{"id":"s1","isLift":false}"#,
    );
    assert!(!section_of(&engine, "s1").is_lift);
}

#[test]
fn accepting_a_section_pins_it_and_accepting_all_pins_the_rest() {
    let mut engine = engine_for_edits();
    assert!(!section_of(&engine, "s1").is_user_defined);
    send(&mut engine, "section.accept", r#"{"id":"s1"}"#);
    assert!(section_of(&engine, "s1").is_user_defined);
    assert!(!section_of(&engine, "s2").is_user_defined);
    let got = send(&mut engine, "section.acceptAll", "{}");
    assert_eq!(got["result"], json!({ "ok": true, "ids": ["s2"] }));
    assert!(section_of(&engine, "s2").is_user_defined);
}

/// Three more rows beside `s1` and `s2`: two detected and one the athlete drew.
fn engine_with_five_sections() -> PersistentEngine {
    let engine = engine_for_edits();
    for (id, kind) in [("s3", "auto"), ("s4", "auto"), ("s5", "custom")] {
        engine
            .db
            .execute(
                "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                    distance_meters, disabled, version, source_activity_id)
                 VALUES (?1, ?2, 'Spur', 'Ride', '[[46.0,7.0],[46.001,7.0]]', 800.0, 0, 1, NULL)",
                rusqlite::params![id, kind],
            )
            .expect("more sections");
    }
    engine
}

#[test]
fn accepting_many_sections_accepts_those_and_leaves_the_rest_for_accept_all() {
    let mut engine = engine_with_five_sections();
    let got = send(
        &mut engine,
        "section.acceptMany",
        r#"{"ids":["s1","s3","s4"]}"#,
    );
    assert_eq!(
        got["result"],
        json!({ "ok": true, "ids": ["s1", "s3", "s4"] })
    );
    for id in ["s1", "s3", "s4"] {
        assert!(section_of(&engine, id).is_user_defined, "{id} is accepted");
    }
    assert!(!section_of(&engine, "s2").is_user_defined);
    let rest = send(&mut engine, "section.acceptAll", "{}");
    assert_eq!(rest["result"], json!({ "ok": true, "ids": ["s2"] }));
}

#[test]
fn accepting_many_is_refused_whole_when_one_is_drawn_accepted_or_missing() {
    for (second, text) in [
        ("s5", "Section was not detected: s5"),
        ("s2", "Section is already accepted: s2"),
        ("nope", "Section not found: nope"),
    ] {
        let mut engine = engine_with_five_sections();
        send(&mut engine, "section.accept", r#"{"id":"s2"}"#);
        let before = logged(&engine).len();
        let got = send(
            &mut engine,
            "section.acceptMany",
            &format!(r#"{{"ids":["s1","{second}"]}}"#),
        );
        assert_eq!(got["error"], text);
        assert!(
            !section_of(&engine, "s1").is_user_defined,
            "s1 is left alone when {second} is refused"
        );
        assert_eq!(
            logged(&engine).len(),
            before,
            "a refused call is not logged"
        );
    }
}

#[test]
fn accepting_many_names_the_sections_it_accepted_so_unaccept_takes_them_back() {
    let mut engine = engine_with_five_sections();
    let got = send(&mut engine, "section.acceptMany", r#"{"ids":["s3","s4"]}"#);
    let ids = got["result"]["ids"].clone();
    send(
        &mut engine,
        "section.unaccept",
        &json!({ "ids": ids }).to_string(),
    );
    assert!(!section_of(&engine, "s3").is_user_defined);
    assert!(!section_of(&engine, "s4").is_user_defined);
}

#[test]
fn accepting_no_sections_is_a_no_op() {
    let mut engine = engine_with_five_sections();
    let got = send(&mut engine, "section.acceptMany", r#"{"ids":[]}"#);
    assert_eq!(got["result"], json!({ "ok": true, "ids": [] }));
}

#[test]
fn unaccepting_returns_exactly_the_sections_that_accepting_all_changed() {
    let mut engine = engine_for_edits();
    send(&mut engine, "section.accept", r#"{"id":"s1"}"#);
    let accepted = send(&mut engine, "section.acceptAll", "{}");
    let ids = accepted["result"]["ids"].clone();
    assert_eq!(ids, json!(["s2"]));
    let got = send(
        &mut engine,
        "section.unaccept",
        &json!({ "ids": ids }).to_string(),
    );
    assert_eq!(got["result"], json!({ "ok": true }));
    assert!(!section_of(&engine, "s2").is_user_defined);
    assert!(
        section_of(&engine, "s1").is_user_defined,
        "a section accepted before the batch stays accepted"
    );
}

#[test]
fn unaccepting_a_section_hands_it_back_to_detection_and_can_be_accepted_again() {
    let mut engine = engine_for_edits();
    send(&mut engine, "section.accept", r#"{"id":"s1"}"#);
    let got = send(&mut engine, "section.unaccept", r#"{"ids":["s1"]}"#);
    assert_eq!(got["result"], json!({ "ok": true }));
    assert!(!section_of(&engine, "s1").is_user_defined);
    send(&mut engine, "section.accept", r#"{"id":"s1"}"#);
    assert!(section_of(&engine, "s1").is_user_defined);
}

#[test]
fn unaccepting_nothing_is_a_no_op() {
    let mut engine = engine_for_edits();
    let got = send(&mut engine, "section.unaccept", r#"{"ids":[]}"#);
    assert_eq!(got["result"], json!({ "ok": true }));
}

#[test]
fn accepting_a_section_that_is_not_there_is_refused() {
    let mut engine = engine_for_edits();
    let got = send(&mut engine, "section.accept", r#"{"id":"nope"}"#);
    assert_eq!(got["error"], "Section not found: nope");
    assert_eq!(logged(&engine).len(), 0);
}

#[test]
fn disabling_a_section_then_enabling_it_leaves_it_as_it_began() {
    let mut engine = engine_for_edits();
    send(&mut engine, "section.disable", r#"{"id":"s1"}"#);
    assert!(section_of(&engine, "s1").disabled);
    send(&mut engine, "section.enable", r#"{"id":"s1"}"#);
    assert!(!section_of(&engine, "s1").disabled);
}

/// Scenario: a custom section is disabled from the browser. Its undo enables
/// it again, but a hidden custom section is counted as removed and the browser
/// has no delete for it, so the disable is refused and the section stays shown.
#[test]
fn a_custom_section_is_not_disabled_over_the_link() {
    let mut engine = engine_with_a_route_and_a_section();
    let drawn = create_a_section(&mut engine, 5, 30);
    let ask = format!(r#"{{"id":"{drawn}"}}"#);

    let got = send(&mut engine, "section.disable", &ask);
    assert!(got.get("error").is_some(), "{got}");
    assert!(!section_of(&engine, &drawn).disabled);

    let many = format!(r#"{{"ids":["s1","{drawn}"],"enabled":false}}"#);
    let got = send(&mut engine, "section.setEnabledMany", &many);
    assert!(got.get("error").is_some(), "{got}");
    assert!(!section_of(&engine, &drawn).disabled);
    assert!(
        !section_of(&engine, "s1").disabled,
        "nothing was half-applied"
    );

    let got = send(&mut engine, "section.disable", r#"{"id":"s1"}"#);
    assert_eq!(
        got["result"]["ok"], true,
        "a detected section still disables"
    );
}

#[test]
fn hiding_many_sections_is_one_write_the_same_write_undoes() {
    let mut engine = engine_with_five_sections();
    let ask = |enabled: bool| format!(r#"{{"ids":["s1","s3","s4"],"enabled":{enabled}}}"#);
    let hidden = send(&mut engine, "section.setEnabledMany", &ask(false));
    assert_eq!(hidden["result"], json!({ "ok": true }));
    for id in ["s1", "s3", "s4"] {
        assert!(section_of(&engine, id).disabled, "{id} is hidden");
    }
    for id in ["s2", "s5"] {
        assert!(!section_of(&engine, id).disabled, "{id} is left alone");
    }
    let rows = logged(&engine);
    assert_eq!(rows.len(), 1, "three sections were logged as {rows:?}");
    assert_eq!(rows[0].method, "section.setEnabledMany");
    assert_eq!(rows[0].summary, "Disabled 3 sections");

    send(&mut engine, "section.setEnabledMany", &ask(true));
    for id in ["s1", "s3", "s4"] {
        assert!(!section_of(&engine, id).disabled, "{id} is shown again");
    }
    let rows = logged(&engine);
    assert_eq!(rows.len(), 2);
    assert!(rows.iter().any(|row| row.summary == "Enabled 3 sections"));
}

#[test]
fn hiding_many_sections_is_refused_whole_when_one_is_missing() {
    let mut engine = engine_with_five_sections();
    let got = send(
        &mut engine,
        "section.setEnabledMany",
        r#"{"ids":["s1","nope"],"enabled":false}"#,
    );
    assert_eq!(got["error"], "Section not found: nope");
    assert!(!section_of(&engine, "s1").disabled);
    assert!(logged(&engine).is_empty(), "a refused call is not logged");
}

#[test]
fn hiding_one_section_in_the_many_write_reads_as_one_section() {
    let mut engine = engine_with_five_sections();
    send(
        &mut engine,
        "section.setEnabledMany",
        r#"{"ids":["s1"],"enabled":false}"#,
    );
    assert_eq!(logged(&engine)[0].summary, "Disabled 1 section");
}

#[test]
fn excluding_an_activity_then_including_it_leaves_the_section_as_it_began() {
    let mut engine = engine_for_edits();
    let began = excluded_in_section(&engine, "s1");
    let ask = r#"{"id":"s1","activityId":"r1"}"#;
    send(&mut engine, "section.excludeActivity", ask);
    let mut excluded = excluded_in_section(&engine, "s1");
    excluded.sort();
    assert_eq!(excluded, ["r1", "r2"]);
    send(&mut engine, "section.includeActivity", ask);
    send(
        &mut engine,
        "section.includeActivity",
        r#"{"id":"s1","activityId":"r2"}"#,
    );
    send(
        &mut engine,
        "section.excludeActivity",
        r#"{"id":"s1","activityId":"r2"}"#,
    );
    assert_eq!(excluded_in_section(&engine, "s1"), ["r2"]);
    assert_eq!(began, ["r2"]);
}

#[test]
fn excluding_a_lap_counts_one_traversal_out_and_including_it_counts_it_back() {
    let mut engine = engine_for_edits();
    let counted = |engine: &PersistentEngine| -> i64 {
        engine
            .db
            .query_row(
                "SELECT COUNT(*) FROM section_activities
                 WHERE section_id = 's1' AND activity_id = 'r1' AND excluded = 0",
                [],
                |row| row.get(0),
            )
            .expect("count")
    };
    assert_eq!(counted(&engine), 1);
    let ask = r#"{"id":"s1","activityId":"r1","startIndex":0}"#;
    send(&mut engine, "section.excludeLap", ask);
    assert_eq!(counted(&engine), 0);
    send(&mut engine, "section.includeLap", ask);
    assert_eq!(counted(&engine), 1);
}

#[test]
fn a_route_rename_is_the_phones_and_a_taken_name_is_refused_as_the_phone_refuses_it() {
    let mut engine = engine_for_edits();
    let got = send(
        &mut engine,
        "route.rename",
        r#"{"id":"g2","name":"Valley loop"}"#,
    );
    assert_eq!(got["result"], json!({ "ok": true }));
    let shown = |engine: &PersistentEngine, id: &str| {
        crate::persistence::screens::pooled::route_detail_data(&engine.db, id)
            .group
            .and_then(|group| group.custom_name)
    };
    assert_eq!(shown(&engine, "g2").as_deref(), Some("Valley loop"));
    let got = send(
        &mut engine,
        "route.rename",
        r#"{"id":"g1","name":"Valley loop"}"#,
    );
    assert_eq!(got["error"], "Another route is already named Valley loop");
    assert_ne!(shown(&engine, "g1").as_deref(), Some("Valley loop"));
}

#[test]
fn a_route_exclusion_round_trips() {
    let mut engine = engine_for_edits();
    assert!(excluded_in_route(&engine, "g1").is_empty());
    let ask = r#"{"id":"g1","activityId":"r1"}"#;
    send(&mut engine, "route.excludeActivity", ask);
    assert_eq!(excluded_in_route(&engine, "g1"), ["r1"]);
    send(&mut engine, "route.includeActivity", ask);
    assert!(excluded_in_route(&engine, "g1").is_empty());
}

#[test]
fn hiding_an_activity_from_the_heatmap_lists_it_and_showing_it_takes_it_off() {
    let mut engine = engine_for_edits();
    let listed = |engine: &PersistentEngine| -> Vec<String> {
        crate::persistence::tiles::heatmap_hidden_listing(&engine.db)
            .into_iter()
            .map(|row| row.activity_id)
            .collect()
    };
    send(
        &mut engine,
        "heatmap.setHidden",
        r#"{"activityId":"r1","hidden":true}"#,
    );
    assert_eq!(listed(&engine), ["r1"]);
    send(
        &mut engine,
        "heatmap.setHidden",
        r#"{"activityId":"r1","hidden":false}"#,
    );
    assert!(listed(&engine).is_empty());
}

#[test]
fn hiding_many_activities_from_the_heatmap_is_one_write_the_same_write_undoes() {
    let mut engine = engine_for_edits();
    let listed = |engine: &PersistentEngine| -> Vec<String> {
        let mut ids: Vec<String> = crate::persistence::tiles::heatmap_hidden_listing(&engine.db)
            .into_iter()
            .map(|row| row.activity_id)
            .collect();
        ids.sort_unstable();
        ids
    };
    let hidden = send(
        &mut engine,
        "heatmap.setHiddenMany",
        r#"{"activityIds":["r1","r2"],"hidden":true}"#,
    );
    assert_eq!(hidden["result"]["ok"], true);
    assert_eq!(listed(&engine), ["r1", "r2"]);
    let rows = logged(&engine);
    assert_eq!(rows.len(), 1, "two activities were logged as {rows:?}");
    assert_eq!(rows[0].method, "heatmap.setHiddenMany");
    assert_eq!(rows[0].summary, "Hid 2 activities from the heatmap");

    send(
        &mut engine,
        "heatmap.setHiddenMany",
        r#"{"activityIds":["r1","r2"],"hidden":false}"#,
    );
    assert!(listed(&engine).is_empty());
    let rows = logged(&engine);
    assert_eq!(rows.len(), 2);
    assert!(
        rows.iter()
            .any(|row| row.summary == "Showed 2 activities on the heatmap")
    );
}

#[test]
fn hiding_one_activity_in_the_many_write_reads_as_one_activity() {
    let mut engine = engine_for_edits();
    send(
        &mut engine,
        "heatmap.setHiddenMany",
        r#"{"activityIds":["r1"],"hidden":true}"#,
    );
    assert_eq!(
        logged(&engine)[0].summary,
        "Hid 1 activity from the heatmap"
    );
}

#[test]
fn hiding_no_activities_is_refused_and_logs_nothing() {
    let mut engine = engine_for_edits();
    let got = send(
        &mut engine,
        "heatmap.setHiddenMany",
        r#"{"activityIds":[],"hidden":true}"#,
    );
    assert!(got.get("error").is_some(), "answered {got}");
    assert!(logged(&engine).is_empty());
}

#[test]
fn every_edit_leaves_one_row_naming_its_target() {
    let mut engine = engine_for_edits();
    let edits = [
        (
            "section.setLift",
            r#"{"id":"s1","isLift":true}"#,
            "Marked section Lake climb as a lift",
        ),
        (
            "section.accept",
            r#"{"id":"s1"}"#,
            "Accepted section Lake climb",
        ),
        (
            "section.disable",
            r#"{"id":"s1"}"#,
            "Disabled section Lake climb",
        ),
        (
            "section.enable",
            r#"{"id":"s1"}"#,
            "Enabled section Lake climb",
        ),
        (
            "section.excludeActivity",
            r#"{"id":"s1","activityId":"r1"}"#,
            "Excluded Loop r1 from section Lake climb",
        ),
        (
            "route.excludeActivity",
            r#"{"id":"g1","activityId":"r1"}"#,
            "Excluded Loop r1 from route g1",
        ),
        (
            "heatmap.setHidden",
            r#"{"activityId":"r1","hidden":true}"#,
            "Hid Loop r1 from the heatmap",
        ),
    ];
    for (method, params, _) in edits {
        send(&mut engine, method, params);
    }
    let rows = logged(&engine);
    assert_eq!(rows.len(), edits.len());
    for (method, _, summary) in edits {
        let row = rows.iter().find(|row| row.method == method).expect(method);
        assert_eq!(row.summary, summary);
    }
}

#[test]
fn each_edit_announces_the_channel_a_screen_re_reads() {
    use crate::observer::{recorder::Recorder, set_observer};
    let _serial = crate::test_globals::serial_global_state();
    let recorder = Recorder::new();
    set_observer(Some(recorder.clone()));
    let mut engine = engine_for_edits();
    for (method, params) in [
        ("section.setLift", r#"{"id":"s1","isLift":true}"#),
        (
            "section.excludeActivity",
            r#"{"id":"s1","activityId":"r1"}"#,
        ),
        ("route.excludeActivity", r#"{"id":"g1","activityId":"r1"}"#),
        ("route.rename", r#"{"id":"g1","name":"Valley loop"}"#),
        ("heatmap.setHidden", r#"{"activityId":"r1","hidden":true}"#),
        (
            "heatmap.setHiddenMany",
            r#"{"activityIds":["r1","r2"],"hidden":true}"#,
        ),
    ] {
        let request = format!(r#"{{"id":1,"method":"{method}","params":{params}}}"#);
        answer_write(&mut engine, BROWSER, &request).announce();
        // Identical announcements queued in one batch are coalesced, so each
        // write is delivered before the next or a loaded run sees one of two.
        crate::observer::flush();
    }
    let events = recorder.events();
    set_observer(None);
    assert_eq!(
        events,
        [
            "remote_wrote:sections",
            "remote_wrote:sections",
            "remote_wrote:groups",
            "remote_wrote:groups",
            "remote_wrote:activities",
            "remote_wrote:activities",
        ]
    );
}

/// A linked browser and a library with no catalogue, so no detector cutover is
/// owed and a section config can change.
fn engine_with_no_catalogue() -> PersistentEngine {
    let engine = PersistentEngine::in_memory().expect("engine");
    crate::persistence::linked_devices::add(
        &engine.db,
        "Laptop",
        BROWSER,
        None,
        crate::remote::service::now(),
    )
    .expect("link the browser");
    engine
}

fn write_request(method: &str, params: &str) -> String {
    format!(r#"{{"id":1,"method":"{method}","params":{params}}}"#)
}

fn linked_strength_engine() -> PersistentEngine {
    let engine = engine_with_strength();
    crate::persistence::linked_devices::add(
        &engine.db,
        "Laptop",
        BROWSER,
        None,
        crate::remote::service::now(),
    )
    .expect("link the browser");
    engine
}

const PUSH_WORKOUT: &str = r#"{"name":"  Push  ","exercises":[
    {"category":7,"groupNo":1,"restSecs":90,"sets":[{"reps":8,"weight":40.0},{"reps":6,"weight":45.0}]},
    {"category":0,"name":1,"groupNo":1,"sets":[{"durationSecs":30.0}]}],
    "groups":[{"groupNo":1,"restSecs":120}]}"#;

fn saved_id(engine: &mut PersistentEngine, ask: &str) -> String {
    let got = written(engine, &write_request("strength.saveWorkout", ask));
    assert!(got.get("error").is_none(), "{got}");
    got["result"]["id"]
        .as_str()
        .expect("the new id")
        .to_string()
}

#[test]
fn a_workout_read_and_saved_straight_back_keeps_every_weight() {
    let mut engine = linked_strength_engine();
    let id = saved_id(
        &mut engine,
        r#"{"name":"Legs","exercises":[{"category":7,"sets":[{"reps":8,"weight":16.25},{"reps":8,"weight":1.125}]}],"groups":[]}"#,
    );
    let read = reply(
        &engine,
        &format!(r#"{{"id":1,"method":"strength.workout","params":{{"id":"{id}"}}}}"#),
    );
    let workout = &read["result"]["workout"];
    let again = json!({
        "id": id,
        "name": "Legs renamed",
        "exercises": workout["exercises"],
        "groups": workout["groups"],
    });
    let saved = written(
        &mut engine,
        &write_request("strength.saveWorkout", &again.to_string()),
    );
    assert!(saved.get("error").is_none(), "{saved}");
    let reread = reply(
        &engine,
        &format!(r#"{{"id":2,"method":"strength.workout","params":{{"id":"{id}"}}}}"#),
    );
    let weights: Vec<&Value> = reread["result"]["workout"]["exercises"][0]["sets"]
        .as_array()
        .expect("sets")
        .iter()
        .map(|set| &set["weight"])
        .collect();
    assert_eq!(weights, vec![&json!(16.25), &json!(1.125)], "{reread}");
}

#[test]
fn saved_views_are_kept_arranged_and_removed_over_the_link() {
    let mut engine = linked_strength_engine();
    let saved = written(
        &mut engine,
        &write_request(
            "views.save",
            r##"{"name":"Season","address":"#/fitness?period=season"}"##,
        ),
    );
    assert!(saved.get("error").is_none(), "{saved}");
    assert_eq!(saved["result"]["replaced"], false);
    let first = saved["result"]["view"]["id"].as_str().unwrap().to_owned();
    let second = written(
        &mut engine,
        &write_request(
            "views.save",
            r##"{"name":"Rides","address":"#/activities"}"##,
        ),
    )["result"]["view"]["id"]
        .as_str()
        .unwrap()
        .to_owned();

    let again = written(
        &mut engine,
        &write_request("views.save", r##"{"name":"season","address":"#/compare"}"##),
    );
    assert_eq!(again["result"]["replaced"], true);
    assert_eq!(again["result"]["view"]["id"], first.as_str());

    let taken = written(
        &mut engine,
        &write_request(
            "views.rename",
            &format!(r#"{{"id":"{second}","name":"SEASON"}}"#),
        ),
    );
    assert!(taken.get("error").is_some(), "{taken}");
    let renamed = written(
        &mut engine,
        &write_request(
            "views.rename",
            &format!(r#"{{"id":"{second}","name":"Everything"}}"#),
        ),
    );
    assert_eq!(renamed["result"]["name"], "Everything");

    let order = written(
        &mut engine,
        &write_request(
            "views.reorder",
            &format!(r#"{{"ids":["{second}","{first}"]}}"#),
        ),
    );
    assert!(order.get("error").is_none(), "{order}");
    let listed = result_of(&engine, "views.list", "{}");
    let names: Vec<&str> = listed["views"]
        .as_array()
        .unwrap()
        .iter()
        .map(|view| view["name"].as_str().unwrap())
        .collect();
    assert_eq!(names, ["Everything", "Season"]);
    assert_eq!(listed["views"][1]["address"], "#/compare");

    let removed = written(
        &mut engine,
        &write_request("views.remove", &format!(r#"{{"id":"{first}"}}"#)),
    );
    assert!(removed.get("error").is_none(), "{removed}");
    let methods: Vec<String> = logged(&engine).into_iter().map(|w| w.method).collect();
    assert!(methods.contains(&"views.remove".to_string()), "{methods:?}");
    assert_eq!(
        result_of(&engine, "views.list", "{}")["views"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
}

#[test]
fn a_view_with_an_address_that_is_not_a_page_is_refused_over_the_link() {
    let mut engine = linked_strength_engine();
    let got = written(
        &mut engine,
        &write_request("views.save", r#"{"name":"Elsewhere","address":"/fitness"}"#),
    );
    assert!(got.get("error").is_some(), "{got}");
    assert_eq!(result_of(&engine, "views.list", "{}")["views"], json!([]));
}

fn polyline_of(engine: &PersistentEngine, id: &str) -> Vec<f64> {
    crate::persistence::sections::pooled::section_polyline(&engine.db, id)
}

fn exists(engine: &PersistentEngine, id: &str) -> bool {
    engine
        .db
        .query_row(
            "SELECT COUNT(*) > 0 FROM sections WHERE id = ?1",
            [id],
            |row| row.get(0),
        )
        .expect("count")
}

fn create_a_section(engine: &mut PersistentEngine, start: u32, end: u32) -> String {
    let got = written(
        engine,
        &format!(
            r#"{{"id":1,"method":"section.create","params":{{"activityId":"r1","startIndex":{start},"endIndex":{end},"sport":"Ride"}}}}"#
        ),
    );
    got["result"]["sectionId"]
        .as_str()
        .unwrap_or_else(|| panic!("section.create answered {got}"))
        .to_owned()
}

/// A custom section the athlete gave up for the auto section on its ground:
/// it sits on the retired list with a version to restore.
fn retire_a_section(engine: &mut PersistentEngine) -> String {
    let custom = create_a_section(engine, 0, 1);
    engine.prefer_section("s1", &custom).expect("prefer");
    assert!(!exists(engine, &custom));
    custom
}

/// Scenario: the page cuts a custom section from a range of a ride's track.
///
/// Expected behaviour: the section holds the points of that inclusive range,
/// as the phone's own cut does, and the write is logged under the browser.
#[test]
fn a_custom_section_is_cut_from_the_range_of_a_ride() {
    let mut engine = engine_with_a_route_and_a_section();
    crate::persistence::linked_devices::add(
        &engine.db,
        "Laptop",
        BROWSER,
        None,
        crate::remote::service::now(),
    )
    .expect("link the browser");
    let id = create_a_section(&mut engine, 5, 20);
    let line = polyline_of(&engine, &id);
    assert_eq!(line.len(), 16 * 2);
    assert!((line[0] - 46.005).abs() < 1e-6);
    assert!((line[line.len() - 2] - 46.020).abs() < 1e-6);
    let rows = logged(&engine);
    assert_eq!(rows[0].method, "section.create");
    assert_eq!(rows[0].target_id, id);
}

#[test]
fn a_range_the_track_does_not_hold_cuts_nothing() {
    let mut engine = engine_with_a_route_and_a_section();
    let before = row_counts(&engine);
    for params in [
        r#"{"activityId":"r1","startIndex":20,"endIndex":5,"sport":"Ride"}"#,
        r#"{"activityId":"r1","startIndex":5,"endIndex":60,"sport":"Ride"}"#,
        r#"{"activityId":"nobody","startIndex":1,"endIndex":5,"sport":"Ride"}"#,
        r#"{"activityId":"r1","startIndex":1,"sport":"Ride"}"#,
    ] {
        let got = written(
            &mut engine,
            &format!(r#"{{"id":1,"method":"section.create","params":{params}}}"#),
        );
        assert!(got.get("error").is_some(), "{params} answered {got}");
    }
    assert_eq!(row_counts(&engine), before);
}

/// Scenario: the page trims a section, expands it, then resets it.
///
/// Expected behaviour: each edit leaves the line the phone's edit leaves.
#[test]
fn a_bounds_edit_changes_the_line_as_the_phones_edit_does() {
    let mut engine = engine_with_a_route_and_a_section();
    let id = create_a_section(&mut engine, 5, 30);
    let edit = |engine: &mut PersistentEngine, params: &str| {
        written(
            engine,
            &format!(r#"{{"id":3,"method":"section.editBounds","params":{params}}}"#),
        )
    };

    let got = edit(
        &mut engine,
        &format!(r#"{{"id":"{id}","edit":"trim","startIndex":0,"endIndex":10}}"#),
    );
    assert_eq!(got["result"]["ok"], true, "{got}");
    assert_eq!(got["result"]["departed"], json!([]));
    assert_eq!(polyline_of(&engine, &id).len(), 11 * 2);

    let got = edit(&mut engine, &format!(r#"{{"id":"{id}","edit":"reset"}}"#));
    assert_eq!(got["result"]["ok"], true, "{got}");
    assert_eq!(polyline_of(&engine, &id).len(), 26 * 2);

    let got = edit(
        &mut engine,
        &format!(
            r#"{{"id":"{id}","edit":"expand","activityId":"r1","startIndex":0,"endIndex":40}}"#
        ),
    );
    assert_eq!(got["result"]["ok"], true, "{got}");
    assert_eq!(polyline_of(&engine, &id).len(), 41 * 2);
}

#[test]
fn a_reference_edit_marks_the_section_user_defined_and_resets() {
    let mut engine = engine_with_a_route_and_a_section();
    let id = create_a_section(&mut engine, 5, 30);
    engine
        .db
        .execute(
            "UPDATE sections SET is_user_defined = 0 WHERE id = ?1",
            [&id],
        )
        .expect("clear");
    let user_defined = |engine: &PersistentEngine| -> bool {
        engine
            .db
            .query_row(
                "SELECT is_user_defined FROM sections WHERE id = ?1",
                [&id],
                |row| row.get(0),
            )
            .expect("flag")
    };
    let got = written(
        &mut engine,
        &format!(
            r#"{{"id":3,"method":"section.editBounds","params":{{"id":"{id}","edit":"setReference","activityId":"r2"}}}}"#
        ),
    );
    assert_eq!(got["result"]["ok"], true, "{got}");
    assert!(user_defined(&engine));
    let got = written(
        &mut engine,
        &format!(
            r#"{{"id":4,"method":"section.editBounds","params":{{"id":"{id}","edit":"resetReference"}}}}"#
        ),
    );
    assert_eq!(got["result"]["ok"], true, "{got}");
}

/// Scenario: the page sets a ride as a custom section's reference, then offers a ride
/// that never covers the section, then hands the reference back.
///
/// Expected behaviour: the ride that covers the line becomes the reference, a ride that is
/// not a pass of the section is refused and leaves the line as it was, and the reset puts
/// back the line the section had before its reference was set.
#[test]
fn a_reference_is_refused_for_a_ride_that_is_not_a_pass_and_reset_restores_the_line() {
    let mut engine = engine_with_a_route_and_a_section();
    let far_track = (0..60)
        .map(|i| crate::GpsPoint {
            latitude: 47.0 + f64::from(i) * 0.001,
            longitude: 8.0,
            elevation: None,
        })
        .collect();
    engine
        .add_activity("r3".into(), far_track, "Ride".into())
        .expect("activity");
    let id = create_a_section(&mut engine, 5, 30);
    let drawn = polyline_of(&engine, &id);

    let refused = written(
        &mut engine,
        &format!(
            r#"{{"id":2,"method":"section.editBounds","params":{{"id":"{id}","edit":"setReference","activityId":"r3"}}}}"#
        ),
    );
    assert!(refused.get("error").is_some(), "{refused}");
    assert_eq!(polyline_of(&engine, &id), drawn);

    let unknown = written(
        &mut engine,
        &format!(
            r#"{{"id":3,"method":"section.editBounds","params":{{"id":"{id}","edit":"setReference","activityId":"nobody"}}}}"#
        ),
    );
    assert!(unknown.get("error").is_some(), "{unknown}");
    assert_eq!(polyline_of(&engine, &id), drawn);

    let set = written(
        &mut engine,
        &format!(
            r#"{{"id":4,"method":"section.editBounds","params":{{"id":"{id}","edit":"setReference","activityId":"r2"}}}}"#
        ),
    );
    assert_eq!(set["result"]["ok"], true, "{set}");
    let reset = written(
        &mut engine,
        &format!(
            r#"{{"id":5,"method":"section.editBounds","params":{{"id":"{id}","edit":"resetReference"}}}}"#
        ),
    );
    assert_eq!(reset["result"]["ok"], true, "{reset}");
    assert_eq!(polyline_of(&engine, &id), drawn);
}

/// Expected behaviour: an edit missing what it needs, or naming one the
/// protocol does not carry, is refused and the line is unchanged.
#[test]
fn a_bounds_edit_missing_its_parameters_is_refused_and_changes_nothing() {
    let mut engine = engine_with_a_route_and_a_section();
    let id = create_a_section(&mut engine, 5, 30);
    let before = polyline_of(&engine, &id);
    for params in [
        format!(r#"{{"id":"{id}","edit":"trim","startIndex":0}}"#),
        format!(r#"{{"id":"{id}","edit":"expand","startIndex":0,"endIndex":4}}"#),
        format!(r#"{{"id":"{id}","edit":"setReference"}}"#),
        format!(r#"{{"id":"{id}","edit":"revert"}}"#),
        format!(r#"{{"id":"{id}","edit":"delete"}}"#),
        format!(r#"{{"id":"{id}","edit":"trim","startIndex":9,"endIndex":3}}"#),
        r#"{"id":"missing","edit":"reset"}"#.to_owned(),
    ] {
        let got = written(
            &mut engine,
            &format!(r#"{{"id":3,"method":"section.editBounds","params":{params}}}"#),
        );
        assert!(got.get("error").is_some(), "{params} answered {got}");
    }
    assert_eq!(polyline_of(&engine, &id), before);
}

#[test]
fn a_revert_puts_a_stored_version_back() {
    let mut engine = engine_with_a_route_and_a_section();
    let id = create_a_section(&mut engine, 5, 30);
    written(
        &mut engine,
        &format!(
            r#"{{"id":3,"method":"section.editBounds","params":{{"id":"{id}","edit":"trim","startIndex":0,"endIndex":10}}}}"#
        ),
    );
    let versions = engine.section_geometry_versions(&id);
    assert!(versions.len() >= 2, "{versions:?}");
    let first = versions[0].version;
    let got = written(
        &mut engine,
        &format!(
            r#"{{"id":4,"method":"section.editBounds","params":{{"id":"{id}","edit":"revert","version":{first}}}}}"#
        ),
    );
    assert_eq!(got["result"]["ok"], true, "{got}");
    assert_eq!(polyline_of(&engine, &id).len(), 26 * 2);
}

/// Scenario: the editor asks what a trim would measure, then saves it.
///
/// Expected behaviour: the preview writes nothing and its distance and grade
/// are the ones the section reports after the same trim; an edit that takes no
/// range is refused.
#[test]
fn a_bounds_preview_reports_what_the_trim_then_stores() {
    let mut engine = engine_with_a_route_and_a_section();
    let id = create_a_section(&mut engine, 5, 30);
    let ask = format!(r#"{{"id":"{id}","edit":"trim","startIndex":0,"endIndex":10}}"#);
    let before = row_counts(&engine);
    let line_before = polyline_of(&engine, &id);

    let got = reply(
        &engine,
        &format!(r#"{{"id":1,"method":"section.boundsPreview","params":{ask}}}"#),
    );
    let preview = got["result"].clone();
    assert!(preview["distanceMeters"].as_f64().unwrap() > 0.0, "{got}");
    assert!(preview["lapsRemeasured"].is_u64(), "{got}");
    assert_eq!(row_counts(&engine), before);
    assert_eq!(polyline_of(&engine, &id), line_before);
    assert!(!is_write("section.boundsPreview"));

    let refused = reply(
        &engine,
        &format!(
            r#"{{"id":2,"method":"section.boundsPreview","params":{{"id":"{id}","edit":"reset"}}}}"#
        ),
    );
    assert!(refused.get("error").is_some(), "{refused}");

    written(
        &mut engine,
        &format!(r#"{{"id":3,"method":"section.editBounds","params":{ask}}}"#),
    );
    let detail = reply(
        &engine,
        &format!(r#"{{"id":4,"method":"section.detail","params":{{"id":"{id}"}}}}"#),
    );
    assert_eq!(
        detail["result"]["section"]["distanceMeters"], preview["distanceMeters"],
        "{detail}"
    );
}

/// Scenario: the page previews a merge of two sections, then merges them.
///
/// Expected behaviour: the preview writes nothing and names the rides the
/// merge would leave out; the merge keeps the primary, deletes the secondary
/// and names the rides that left.
#[test]
fn a_merge_keeps_the_primary_and_a_preview_writes_nothing() {
    let mut engine = engine_with_a_route_and_a_section();
    let primary = create_a_section(&mut engine, 0, 40);
    let secondary = create_a_section(&mut engine, 5, 20);
    let ask = format!(r#"{{"primaryId":"{primary}","secondaryId":"{secondary}"}}"#);
    let before = row_counts(&engine);

    let got = reply(
        &engine,
        &format!(r#"{{"id":1,"method":"section.mergePreview","params":{ask}}}"#),
    );
    assert_eq!(got["result"]["dropped"], json!([]), "{got}");
    assert!(got["result"]["lapsRemeasured"].is_u64(), "{got}");
    assert_eq!(row_counts(&engine), before);
    assert!(is_write("section.merge") && !is_write("section.mergePreview"));

    let got = written(
        &mut engine,
        &format!(r#"{{"id":2,"method":"section.merge","params":{ask}}}"#),
    );
    assert_eq!(got["result"]["sectionId"], primary.as_str(), "{got}");
    assert_eq!(got["result"]["departed"], json!([]));
    assert!(exists(&engine, &primary));
    assert!(!exists(&engine, &secondary));

    let got = written(
        &mut engine,
        &format!(
            r#"{{"id":3,"method":"section.merge","params":{{"primaryId":"{primary}","secondaryId":"{primary}"}}}}"#
        ),
    );
    assert!(got.get("error").is_some(), "{got}");
}

/// Scenario: the page merges two drawn sections and the athlete taps Undo,
/// which restores the section that was merged away.
///
/// Expected behaviour: the merge leaves a restorable state, so the restore
/// answers ok and the section is back with the line it had at the merge.
#[test]
fn a_merged_away_section_is_restored_with_the_line_it_had() {
    let mut engine = engine_with_a_route_and_a_section();
    let primary = create_a_section(&mut engine, 0, 40);
    let secondary = create_a_section(&mut engine, 5, 20);
    let line_at_merge = polyline_of(&engine, &secondary);
    let ask = format!(r#"{{"primaryId":"{primary}","secondaryId":"{secondary}"}}"#);
    written(
        &mut engine,
        &format!(r#"{{"id":1,"method":"section.merge","params":{ask}}}"#),
    );
    assert!(!exists(&engine, &secondary));

    let got = written(
        &mut engine,
        &format!(r#"{{"id":2,"method":"section.restore","params":{{"id":"{secondary}"}}}}"#),
    );
    assert_eq!(got["result"]["ok"], true, "{got}");
    assert!(exists(&engine, &secondary));
    assert_eq!(polyline_of(&engine, &secondary), line_at_merge);
}

fn pin_of(engine: &PersistentEngine, id: &str) -> Option<i64> {
    engine
        .db
        .query_row(
            "SELECT version FROM section_pins WHERE section_id = ?1",
            [id],
            |row| row.get(0),
        )
        .map(Some)
        .or_else(|e| match e {
            rusqlite::Error::QueryReturnedNoRows => Ok(None),
            e => Err(e),
        })
        .expect("pin")
}

fn excluded_rows(engine: &PersistentEngine, id: &str) -> i64 {
    engine
        .db
        .query_row(
            "SELECT COUNT(*) FROM section_activities WHERE section_id = ?1 AND excluded = 1",
            [id],
            |row| row.get(0),
        )
        .expect("count")
}

/// Scenario: a merge renames the kept section from the donor, drops its pin
/// and carries the donor's exclusions onto it; the athlete then restores the
/// donor.
///
/// Expected behaviour: the donor comes back, and the kept section is as it was
/// before the merge: its own name, its pin, and none of the donor's exclusions.
#[test]
fn restoring_a_merged_donor_puts_the_kept_section_back_as_it_was() {
    let mut engine = engine_with_a_route_and_a_section();
    let primary = create_a_section(&mut engine, 0, 40);
    let secondary = create_a_section(&mut engine, 5, 20);
    let got = written(
        &mut engine,
        &format!(
            r#"{{"id":1,"method":"section.rename","params":{{"id":"{secondary}","name":"Donor"}}}}"#
        ),
    );
    assert_eq!(got["result"]["ok"], true, "{got}");
    engine
        .pin_at_current_geometry(&primary)
        .expect("pin the kept section");
    let pinned = pin_of(&engine, &primary).expect("a pin");
    engine
        .set_section_exclusion(&secondary, "r1", None, true)
        .expect("exclude on the donor");
    let name_before = name_of(&engine, &primary);
    assert_eq!(excluded_rows(&engine, &primary), 0);

    let got = written(
        &mut engine,
        &format!(
            r#"{{"id":2,"method":"section.merge","params":{{"primaryId":"{primary}","secondaryId":"{secondary}"}}}}"#
        ),
    );
    assert_eq!(got["result"]["sectionId"], primary.as_str(), "{got}");
    assert_eq!(name_of(&engine, &primary).as_deref(), Some("Donor"));
    assert_eq!(pin_of(&engine, &primary), None);
    assert!(excluded_rows(&engine, &primary) > 0);

    let got = written(
        &mut engine,
        &format!(r#"{{"id":3,"method":"section.restore","params":{{"id":"{secondary}"}}}}"#),
    );
    assert_eq!(got["result"]["ok"], true, "{got}");
    assert!(exists(&engine, &secondary));
    assert_eq!(name_of(&engine, &primary), name_before);
    assert_eq!(pin_of(&engine, &primary), Some(pinned));
    assert_eq!(excluded_rows(&engine, &primary), 0);
}

fn superseded_by_of(engine: &PersistentEngine, id: &str) -> Option<String> {
    engine
        .db
        .query_row(
            "SELECT superseded_by FROM sections WHERE id = ?1",
            [id],
            |row| row.get(0),
        )
        .expect("superseded_by")
}

fn merge_then_restore(engine: &mut PersistentEngine, kept: &str, donor: &str) {
    let got = written(
        engine,
        &format!(
            r#"{{"id":2,"method":"section.merge","params":{{"primaryId":"{kept}","secondaryId":"{donor}"}}}}"#
        ),
    );
    assert_eq!(got["result"]["sectionId"], kept, "{got}");
    assert!(
        !engine.section_identity_holds(kept),
        "a merge takes the kept section out of the registry"
    );
    let got = written(
        engine,
        &format!(r#"{{"id":3,"method":"section.restore","params":{{"id":"{donor}"}}}}"#),
    );
    assert_eq!(got["result"]["ok"], true, "{got}");
}

/// Scenario: the athlete merges a drawn section into a detected one that has
/// a name and an excluded ride, then restores the drawn one.
///
/// Expected behaviour: the detected section is a detected row again, so the
/// registry holds its id and the next detection carries it rather than
/// deleting it; its name and exclusion are kept.
#[test]
fn restoring_a_merged_donor_hands_the_detected_kept_section_back_to_detection() {
    let mut engine = engine_with_a_route_and_a_section();
    let donor = create_a_section(&mut engine, 30, 50);
    assert!(excluded_rows(&engine, "s1") > 0);

    merge_then_restore(&mut engine, "s1", &donor);

    assert!(engine.section_identity_holds("s1"));
    let user_defined: bool = engine
        .db
        .query_row(
            "SELECT is_user_defined FROM sections WHERE id = 's1'",
            [],
            |row| row.get(0),
        )
        .expect("flag");
    assert!(!user_defined);
    assert_eq!(name_of(&engine, "s1").as_deref(), Some("Lake climb"));
    assert!(excluded_rows(&engine, "s1") > 0);
    assert_eq!(superseded_by_of(&engine, "s1"), None);
}

/// Scenario: a merge is undone, the athlete then excludes the ride the merge
/// carried on the kept section, deletes the donor and restores it again.
///
/// Expected behaviour: the second restore finds the donor's own deletion as
/// its newest departure, not the merge undone before, so it leaves the kept
/// section's exclusion standing.
#[test]
fn restoring_a_deleted_donor_leaves_the_kept_sections_own_exclusion() {
    let mut engine = engine_with_a_route_and_a_section();
    let kept = create_a_section(&mut engine, 0, 40);
    let donor = create_a_section(&mut engine, 5, 20);
    engine
        .set_section_exclusion(&donor, "r1", None, true)
        .expect("exclude on the donor");

    merge_then_restore(&mut engine, &kept, &donor);
    assert_eq!(excluded_rows(&engine, &kept), 0);

    engine
        .set_section_exclusion(&kept, "r1", None, true)
        .expect("exclude on the kept section");
    assert!(excluded_rows(&engine, &kept) > 0);
    let got = written(
        &mut engine,
        &format!(r#"{{"id":4,"method":"section.delete","params":{{"id":"{donor}"}}}}"#),
    );
    assert!(got.get("error").is_none(), "{got}");
    assert!(!exists(&engine, &donor));

    let got = written(
        &mut engine,
        &format!(r#"{{"id":5,"method":"section.restore","params":{{"id":"{donor}"}}}}"#),
    );
    assert_eq!(got["result"]["ok"], true, "{got}");
    assert!(exists(&engine, &donor));
    assert!(excluded_rows(&engine, &kept) > 0);
}

/// Scenario: as above, with a drawn section that covers the whole detected
/// one.
///
/// Expected behaviour: the restored section does not hide the one it was
/// merged into.
#[test]
fn a_restored_donor_covering_the_kept_section_does_not_hide_it() {
    let mut engine = engine_with_a_route_and_a_section();
    let donor = create_a_section(&mut engine, 0, 40);

    merge_then_restore(&mut engine, "s1", &donor);

    assert!(exists(&engine, "s1"));
    assert_eq!(superseded_by_of(&engine, "s1"), None);
}

/// Scenario: a custom section the athlete gave up sits on the retired list;
/// the page restores it.
#[test]
fn a_retired_section_is_restored_and_a_live_one_is_refused() {
    let mut engine = engine_with_a_route_and_a_section();
    let id = retire_a_section(&mut engine);
    let live = create_a_section(&mut engine, 5, 30);
    let got = written(
        &mut engine,
        &format!(r#"{{"id":3,"method":"section.restore","params":{{"id":"{live}"}}}}"#),
    );
    assert!(
        got.get("error").is_some(),
        "a live section is not retired: {got}"
    );

    let got = written(
        &mut engine,
        &format!(r#"{{"id":4,"method":"section.restore","params":{{"id":"{id}"}}}}"#),
    );
    assert_eq!(got["result"]["ok"], true, "{got}");
    assert!(exists(&engine, &id));
    let got = written(
        &mut engine,
        r#"{"id":5,"method":"section.restore","params":{"id":"never-existed"}}"#,
    );
    assert!(got.get("error").is_some(), "{got}");
}

fn retirement_row_exists(engine: &PersistentEngine, id: &str) -> bool {
    crate::persistence::sections::history::pooled::retirement_of(&engine.db, id).is_some()
}

/// Scenario: the page's Remove on a section the athlete made, which the phone
/// offers as Delete behind a confirmation.
///
/// Expected behaviour: the delete is the phone's own. A section with an
/// archived state goes to the retired list, where Restore brings it back; one
/// without is gone. A detected section is refused and stays, and so does one
/// that is not there.
#[test]
fn a_made_section_is_deleted_as_the_phone_does_and_a_detected_one_is_refused() {
    let mut engine = engine_with_a_route_and_a_section();
    crate::persistence::linked_devices::add(
        &engine.db,
        "Laptop",
        BROWSER,
        None,
        crate::remote::service::now(),
    )
    .expect("link the browser");
    assert!(is_write("section.delete"));
    let delete = |engine: &mut PersistentEngine, id: &str| {
        written(
            engine,
            &format!(r#"{{"id":2,"method":"section.delete","params":{{"id":"{id}"}}}}"#),
        )
    };

    let got = delete(&mut engine, "s1");
    assert!(got.get("error").is_some(), "a detected section: {got}");
    assert!(exists(&engine, "s1"));
    assert!(!retirement_row_exists(&engine, "s1"));
    let got = delete(&mut engine, "never-existed");
    assert!(got.get("error").is_some(), "{got}");

    let drawn = create_a_section(&mut engine, 5, 30);
    let got = delete(&mut engine, &drawn);
    assert_eq!(got["result"]["ok"], true, "{got}");
    assert!(!exists(&engine, &drawn));
    assert!(
        retirement_row_exists(&engine, &drawn),
        "a drawn section goes to the retired list"
    );
    let got = written(
        &mut engine,
        &format!(r#"{{"id":4,"method":"section.restore","params":{{"id":"{drawn}"}}}}"#),
    );
    assert_eq!(got["result"]["ok"], true, "{got}");
    assert!(exists(&engine, &drawn));
    let got = delete(&mut engine, &drawn);
    assert_eq!(got["result"]["ok"], true, "{got}");

    let kept = retire_a_section(&mut engine);
    let got = written(
        &mut engine,
        &format!(r#"{{"id":5,"method":"section.restore","params":{{"id":"{kept}"}}}}"#),
    );
    assert_eq!(got["result"]["ok"], true, "{got}");
    assert!(exists(&engine, &kept));
    let got = delete(&mut engine, &kept);
    assert_eq!(got["result"]["ok"], true, "{got}");
    assert!(!exists(&engine, &kept));
    assert!(retirement_row_exists(&engine, &kept));
}

fn representative_of(engine: &PersistentEngine, route: &str) -> String {
    engine
        .db
        .query_row(
            "SELECT representative_id FROM route_groups WHERE id = ?1",
            [route],
            |row| row.get(0),
        )
        .expect("route")
}

/// Scenario: the page names a route's reference ride, then hands the choice
/// back to the grouping.
#[test]
fn a_route_reference_is_set_and_reset_as_the_phone_does() {
    let mut engine = engine_with_a_route_and_a_section();
    engine.reload_groups_from_db();
    crate::persistence::linked_devices::add(
        &engine.db,
        "Laptop",
        BROWSER,
        None,
        crate::remote::service::now(),
    )
    .expect("link the browser");
    let got = written(
        &mut engine,
        r#"{"id":1,"method":"route.setReference","params":{"id":"g1","activityId":"r2"}}"#,
    );
    assert_eq!(got["result"]["ok"], true, "{got}");
    assert_eq!(representative_of(&engine, "g1"), "r2");
    let got = written(
        &mut engine,
        r#"{"id":2,"method":"route.resetReference","params":{"id":"g1"}}"#,
    );
    assert_eq!(got["result"]["ok"], true, "{got}");
    let rows = logged(&engine);
    assert_eq!(rows.len(), 2);
    assert_eq!(rows[0].method, "route.resetReference");

    let got = written(
        &mut engine,
        r#"{"id":3,"method":"route.setReference","params":{"id":"g1","activityId":"nobody"}}"#,
    );
    assert!(got.get("error").is_some(), "{got}");
    assert_eq!(logged(&engine).len(), 2, "a refusal leaves no row");
}

/// Expected behaviour: a delete-shaped method is unknown on both channels,
/// whatever its name. `section.delete` is the one exception, a section the
/// athlete made, deleted as the phone does.
#[test]
fn a_delete_shaped_method_is_still_refused() {
    let mut engine = engine_with_a_route_and_a_section();
    let before = row_counts(&engine);
    for method in [
        "section.remove",
        "section.deleteCustom",
        "route.delete",
        "route.remove",
    ] {
        let request = format!(r#"{{"id":5,"method":"{method}","params":{{"id":"s1"}}}}"#);
        assert!(!is_write(method));
        let got = written(&mut engine, &request);
        assert_eq!(got["error"], format!("unknown method: {method}"));
        let got = reply(&engine, &request);
        assert_eq!(got["error"], format!("unknown method: {method}"));
    }
    assert_eq!(row_counts(&engine), before);
}

/// Scenario: a browser asks the phone to set a threshold and zone bounds, as
/// the link once allowed.
///
/// Expected behaviour: both are unknown methods on both channels, and the
/// thresholds read still names the defaults.
#[test]
fn the_threshold_and_zone_writes_are_unknown_methods() {
    let mut engine = engine_with_no_catalogue();
    let before = result_of(&engine, "settings.thresholds", "{}");
    for (method, params) in [
        (
            "settings.setThreshold",
            r#"{"sport":"Ride","field":"ftp","value":250.0}"#,
        ),
        (
            "settings.setZones",
            r#"{"sport":"Ride","kind":"power","upper":[50,70,85,100,115,140]}"#,
        ),
    ] {
        assert!(!is_write(method));
        let got = written(&mut engine, &write_request(method, params));
        assert_eq!(got["error"], format!("unknown method: {method}"));
        let got = reply(&engine, &write_request(method, params));
        assert_eq!(got["error"], format!("unknown method: {method}"));
    }
    assert_eq!(result_of(&engine, "settings.thresholds", "{}"), before);
    assert_eq!(writes_logged(&engine), 0);
}

#[test]
fn every_writable_setting_is_a_readable_one() {
    for key in WRITABLE_SETTINGS.iter().map(|setting| setting.key) {
        assert!(SETTING_KEYS.contains(&key), "{key}");
    }
}

/// Scenario: the fitness page prints the period's total load beside its bars.
///
/// Expected behaviour: the total is the sum of the days' recorded loads, with a
/// day that records none adding nothing and an empty window totalling zero.
#[test]
fn the_loads_total_is_the_sum_of_the_days_recorded_loads() {
    let day = |date: &str, total: Option<f64>| crate::FfiDayLoad {
        date: date.into(),
        status: crate::FfiDayLoadStatus::Complete,
        total,
        activity_count: 1,
    };

    let reply = FfiLinkDayLoads::of(vec![
        day("2026-09-01", Some(40.0)),
        day("2026-09-02", None),
        day("2026-09-03", Some(25.5)),
    ]);
    assert_eq!(reply.total, 65.5);
    assert_eq!(reply.days.len(), 3);
    assert_eq!(FfiLinkDayLoads::of(Vec::new()).total, 0.0);
}

#[test]
fn an_activity_preview_says_whether_its_route_leaves_it_out() {
    let mut engine = engine_with_a_route_and_a_section();
    engine
        .db
        .execute_batch(
            "INSERT INTO activity_matches (route_id, activity_id, match_percentage, direction, excluded)
             VALUES ('g1', 'r1', 100.0, 'same', 0), ('g1', 'r2', 100.0, 'same', 0)",
        )
        .expect("matches");
    let before = result_of(&engine, "activity.preview", r#"{"id":"r1"}"#);
    assert_eq!(before["route"]["excluded"], false);

    send(
        &mut engine,
        "route.excludeActivity",
        r#"{"id":"g1","activityId":"r1"}"#,
    );
    let after = result_of(&engine, "activity.preview", r#"{"id":"r1"}"#);
    assert_eq!(after["route"]["id"], "g1");
    assert_eq!(after["route"]["excluded"], true);

    let other = result_of(&engine, "activity.preview", r#"{"id":"r2"}"#);
    assert_eq!(other["route"]["excluded"], false);
}

/// Scenario: a route holds three activities and the athlete left the fastest
/// out because it was a bad recording.
/// Expected behaviour: the next fastest is first of the two the route page
/// counts, the left-out one has no place, and a route with one activity left
/// has no rank to give.
#[test]
fn an_activity_preview_ranks_among_the_attempts_the_route_page_counts() {
    let mut engine = engine_with_a_route_and_a_section();
    engine
        .add_activity(
            "r3".into(),
            (0..60)
                .map(|i| crate::GpsPoint {
                    latitude: 46.0 + f64::from(i) * 0.001,
                    longitude: 7.0,
                    elevation: None,
                })
                .collect(),
            "Ride".into(),
        )
        .expect("activity");
    engine
        .set_activity_metrics(vec![crate::types::ActivityMetrics {
            activity_id: "r3".into(),
            name: "Loop r3".into(),
            date: 1_700_172_800,
            distance: 1000.0,
            moving_time: 300,
            elapsed_time: 300,
            elevation_gain: 0.0,
            avg_hr: None,
            avg_power: None,
            sport_type: "Ride".into(),
            training_load: None,
            ftp: None,
            power_zone_times: None,
            hr_zone_times: None,
        }])
        .expect("metrics");
    engine
        .db
        .execute_batch(
            "UPDATE activity_metrics SET moving_time = 200 WHERE activity_id = 'r1';
             UPDATE activity_metrics SET moving_time = 250 WHERE activity_id = 'r2';
             UPDATE route_groups SET activity_ids = '[\"r1\",\"r2\",\"r3\"]', activity_count = 3
              WHERE id = 'g1';
             INSERT INTO activity_matches (route_id, activity_id, match_percentage, direction, excluded)
             VALUES ('g1', 'r1', 100.0, 'same', 0), ('g1', 'r2', 100.0, 'same', 0),
                    ('g1', 'r3', 100.0, 'same', 0)",
        )
        .expect("a route of three");
    let before = result_of(&engine, "activity.preview", r#"{"id":"r2"}"#);
    assert_eq!(before["route"]["rank"], 2);
    assert_eq!(before["route"]["attempts"], 3);

    send(
        &mut engine,
        "route.excludeActivity",
        r#"{"id":"g1","activityId":"r1"}"#,
    );
    let after = result_of(&engine, "activity.preview", r#"{"id":"r2"}"#);
    assert_eq!(after["route"]["rank"], 1);
    assert_eq!(after["route"]["attempts"], 2);
    let left_out = result_of(&engine, "activity.preview", r#"{"id":"r1"}"#);
    assert_eq!(left_out["route"]["excluded"], true);
    assert!(left_out["route"]["rank"].is_null());

    send(
        &mut engine,
        "route.excludeActivity",
        r#"{"id":"g1","activityId":"r3"}"#,
    );
    let alone = result_of(&engine, "activity.preview", r#"{"id":"r2"}"#);
    assert!(alone["route"]["rank"].is_null());
    assert_eq!(alone["route"]["attempts"], 1);
}

#[test]
fn raw_frames_carry_the_bytes_under_the_raw_flag_and_never_gzip() {
    let bytes: Vec<u8> = (0..3 * (FRAME_BYTES - FRAME_HEADER_BYTES) + 7)
        .map(|n| (n % 251) as u8)
        .collect();
    let frames = raw_frames(9, &bytes);
    assert_eq!(frames.len(), 4);
    let mut joined = Vec::new();
    for (seq, frame) in frames.iter().enumerate() {
        assert!(frame.len() <= FRAME_BYTES);
        assert_eq!(frame[0], FRAME_VERSION);
        let last = seq == frames.len() - 1;
        assert_eq!(frame[1], FRAME_RAW | if last { FRAME_LAST } else { 0 });
        assert_eq!(frame[1] & FRAME_GZIP, 0);
        assert_eq!(u32::from_be_bytes(frame[2..6].try_into().unwrap()), 9);
        assert_eq!(
            u32::from_be_bytes(frame[6..10].try_into().unwrap()),
            seq as u32
        );
        joined.extend_from_slice(&frame[FRAME_HEADER_BYTES..]);
    }
    assert_eq!(joined, bytes);
}

#[test]
fn a_raw_answer_needs_framed_protocol_and_older_pages_get_an_error_text() {
    let answer = Answer::Raw {
        id: 4,
        bytes: vec![1, 2, 3],
    };
    let framed = answer.messages(FRAMED_FROM);
    assert!(framed.iter().all(|message| message.binary));
    let older = answer.messages(FRAMED_FROM - 1);
    assert_eq!(older.len(), 1);
    assert!(!older[0].binary);
    assert!(String::from_utf8_lossy(&older[0].bytes).contains("error"));
}

#[test]
fn export_read_is_a_spool_write_and_the_other_export_methods_are_too() {
    for name in [
        "export.begin",
        "export.status",
        "export.read",
        "export.done",
    ] {
        assert!(is_write(name), "{name}");
        assert!(is_spool(name), "{name}");
    }
    assert!(is_spool_bytes("export.read"));
    assert!(!is_spool_bytes("export.status"));
}

#[test]
fn export_begin_maps_its_form_to_the_one_writer() {
    use crate::persistence::library_export::LibraryExportForm;
    let encrypted = export_options(json!({"since": 12.0, "form": "encrypted"}))
        .unwrap()
        .0;
    assert_eq!(encrypted.form, LibraryExportForm::Encrypted);
    assert_eq!(encrypted.since, Some(12.0));
    let decrypted = export_options(json!({"since": null, "form": "decrypted"}))
        .unwrap()
        .0;
    assert_eq!(decrypted.form, LibraryExportForm::Decrypted);
    assert_eq!(decrypted.since, None);
    assert_eq!(decrypted.until, None);
    let bounded = export_options(json!({"since": 12.0, "until": 20.0, "form": "encrypted"}))
        .unwrap()
        .0;
    assert_eq!(bounded.until, Some(20.0));
    assert!(export_options(json!({"until": "soon", "form": "encrypted"})).is_err());
}

#[test]
fn export_estimate_is_a_read_and_answers_the_rides_and_bytes() {
    assert!(!is_write("export.estimate"));
    let engine = PersistentEngine::in_memory().unwrap();
    let conn = &engine.db;
    let answer = export_estimate(conn, json!({"form": "decrypted"})).unwrap();
    assert_eq!(answer["rides"], 0);
    assert_eq!(answer["bytes"], 0.0);
    let refused = export_estimate(conn, json!({"form": "plain"})).unwrap_err();
    assert!(refused.contains("plain"), "{refused}");
}

/// Scenario: the Connect export pane asks `export.estimate` for every form before it
/// offers them, on a phone whose recovery key is not saved, so no sealed export can be
/// made. Expected behaviour: the estimate refuses `encrypted` by the rule `export.begin`
/// applies, naming that form first so the pane disables it; the open form still answers;
/// and once a key is held the sealed form answers too.
#[test]
fn export_estimate_refuses_the_sealed_form_while_no_recovery_key_is_held() {
    use crate::persistence::seal::{OsRandom, Sealing};
    let _serial = crate::test_globals::serial_global_state();
    let engine = PersistentEngine::in_memory().unwrap();
    let conn = &engine.db;
    crate::remote::export::hold_seal(None);
    let refused = export_estimate(conn, json!({"form": "encrypted"})).unwrap_err();
    assert!(refused.contains("recovery key"), "{refused}");
    assert!(refused.contains("`encrypted`"), "{refused}");
    let open = export_estimate(conn, json!({"form": "decrypted"})).unwrap();
    assert_eq!(open["rides"], 0);
    let held = Sealing::new(b"a held secret", &mut OsRandom).expect("a data key");
    crate::remote::export::hold_seal(Some(held));
    let sealed = export_estimate(conn, json!({"form": "encrypted"}));
    crate::remote::export::hold_seal(None);
    assert_eq!(sealed.expect("a held key answers")["rides"], 0);
}

#[test]
fn export_begin_refuses_a_missing_form_an_unknown_form_and_the_retired_originals_field() {
    assert!(export_options(json!({"since": null})).is_err());
    assert!(export_options(json!({"since": null, "form": "plain"})).is_err());
    let error =
        export_options(json!({"since": null, "form": "encrypted", "originals": true})).unwrap_err();
    assert!(error.contains("originals"), "{error}");
    assert!(export_options(json!({"since": "soon", "form": "encrypted"})).is_err());
}

/// Scenario: a Connect page built before the phone retired a params field asks
/// with it, on the same protocol version the phone speaks. Expected behaviour:
/// the phone answers that the page is older than itself and names its own
/// build, rather than a serde error about an unknown field.
#[test]
fn an_export_begin_carrying_the_retired_originals_field_gets_the_reload_answer() {
    let old_page = json!({
        "id": 7, "method": "export.begin", "protocol": PROTOCOL_VERSION,
        "params": {"since": null, "originals": true},
    })
    .to_string();
    let reply: Value = serde_json::from_str(&stale_page(&old_page).expect("a reload answer"))
        .expect("a JSON reply");
    assert_eq!(reply["id"], 7);
    assert_eq!(reply["reload"], true);
    assert_eq!(reply["app"], env!("CARGO_PKG_VERSION"));
    let error = reply["error"].as_str().expect("an error text");
    assert!(error.contains("reload"), "{error}");
    assert!(error.contains(env!("CARGO_PKG_VERSION")), "{error}");
    assert!(!error.contains("bad params"), "{error}");

    let current = json!({
        "id": 8, "method": "export.begin", "protocol": PROTOCOL_VERSION,
        "params": {"since": null, "form": "encrypted"},
    })
    .to_string();
    assert_eq!(stale_page(&current), None);
    let other_method = json!({
        "id": 9, "method": "feed.page", "params": {"originals": true},
    })
    .to_string();
    assert_eq!(stale_page(&other_method), None);
    assert_eq!(stale_page("not json"), None);
}

fn a_pound_athlete(engine: &PersistentEngine) {
    engine
        .set_setting("veloq-unit-preference", "imperial")
        .expect("the unit system");
}

fn pounds(kg: f64) -> f64 {
    crate::strength::weight::display_weight(kg, crate::strength::weight::WeightUnit::Pound)
}

fn watch_caller() -> Caller<'static> {
    Caller {
        reach: Reach::Watch,
        ..Caller::default()
    }
}

#[test]
fn a_watch_reads_the_hello_and_a_section_line() {
    let engine = engine_with_a_section();
    let hello = reply_from(
        &engine,
        &watch_caller(),
        r#"{"id":1,"method":"link.hello","params":{"protocol":4,"minProtocol":2,"page":"watch"}}"#,
    );
    assert_eq!(hello["result"]["protocol"], PROTOCOL_VERSION);
    let line = reply_from(
        &engine,
        &watch_caller(),
        r#"{"id":2,"method":"geo.section","params":{"sectionId":"s_a"}}"#,
    );
    assert!(line.get("error").is_none(), "{line}");
    assert!(line["result"].to_string().contains("46.2"), "{line}");
}

#[test]
fn a_watch_is_refused_every_method_outside_its_reads() {
    let engine = engine_with_a_section();
    for (id, request) in [
        (
            3,
            r#"{"id":3,"method":"section.rename","params":{"id":"s_a","name":"Nope"}}"#,
        ),
        (4, r#"{"id":4,"method":"feed.page","params":{"limit":1}}"#),
    ] {
        let got = reply_from(&engine, &watch_caller(), request);
        assert_eq!(got["id"], id);
        assert!(
            got["error"].as_str().unwrap().starts_with("unknown method"),
            "{got}"
        );
    }
    assert_eq!(writes_logged(&engine), 0);
    assert_eq!(name_of(&engine, "s_a").as_deref(), Some("Climb 1"));
}

#[test]
fn the_same_read_is_still_answered_to_a_caller_that_is_not_a_watch() {
    let engine = engine_with_rides();
    let got = reply_from(
        &engine,
        &Caller::default(),
        r#"{"id":4,"method":"feed.page","params":{"limit":1}}"#,
    );
    assert!(got.get("error").is_none(), "{got}");
}

#[test]
fn the_watch_scope_names_only_methods_the_table_holds() {
    for name in WATCH_METHODS {
        assert!(method(name).is_some(), "{name} is not a method");
    }
}

#[test]
fn the_curve_set_answers_through_the_dispatcher_and_refuses_seven_windows() {
    let engine = engine_with_fitness();
    let window = r#"{"days":30,"endTs":1000}"#;
    let ask = |count: usize| {
        let windows = vec![window; count].join(",");
        reply(
            &engine,
            &format!(
                r#"{{"id":1,"method":"fitness.curveSet","params":{{"kind":"power","sport":"Ride","windows":[{windows}]}}}}"#
            ),
        )
    };

    let six = ask(6);
    assert_eq!(
        six["result"]["curves"].as_array().unwrap().len(),
        6,
        "{six}"
    );
    assert_eq!(
        six["result"]["checkpoints"][0]["windows"]
            .as_array()
            .unwrap()
            .len(),
        6
    );
    for count in [0, 7] {
        let got = ask(count);
        let error = got["error"].as_str().unwrap_or_default();
        assert!(
            error.starts_with("bad params"),
            "{count} windows answered {got}"
        );
    }
}

#[test]
fn the_heart_rate_curve_answers_through_the_dispatcher_with_nothing_owed_in_an_empty_window() {
    let engine = engine_with_fitness();
    let got = reply(
        &engine,
        r#"{"id":1,"method":"fitness.hrCurve","params":{"sport":"Ride","days":30,"endTs":1000}}"#,
    );

    let curve = &got["result"]["curve"];
    assert_eq!(curve["sport"], "Ride", "{got}");
    assert_eq!(curve["secs"].as_array().map(Vec::len), Some(0), "{got}");
    assert_eq!(curve["owed"], 0);
    assert_eq!(curve["source"], "veloq");

    let negative = reply(
        &engine,
        r#"{"id":2,"method":"fitness.hrCurve","params":{"sport":"Ride","days":-1}}"#,
    );
    assert!(
        negative["error"]
            .as_str()
            .unwrap_or_default()
            .starts_with("bad params"),
        "{negative}"
    );
}

#[test]
fn export_begin_maps_the_gpx_fit_and_table_forms() {
    use crate::persistence::library_export::LibraryExportForm;
    for (wire, form) in [
        ("gpx", LibraryExportForm::Gpx),
        ("fit", LibraryExportForm::Fit),
        ("table", LibraryExportForm::Table),
    ] {
        let options = export_options(json!({"form": wire})).unwrap().0;
        assert_eq!(options.form, form, "{wire}");
    }
}

#[test]
fn the_exercise_index_row_carries_the_detail_records_in_the_athletes_unit() {
    let engine = engine_with_strength();
    a_pound_athlete(&engine);
    let got = reply(
        &engine,
        r#"{"id":31,"method":"strength.exercises","params":{}}"#,
    );
    let read = crate::persistence::screens::exercise_detail_data(&engine.db, CATEGORY, None)
        .expect("the exercise read");
    let result = &got["result"];
    assert_eq!(result["weightSymbol"], "lb");
    let row = result["exercises"]
        .as_array()
        .expect("rows")
        .iter()
        .find(|row| row["exerciseCategory"] == CATEGORY)
        .expect("the exercise's row");
    assert_eq!(row["sessions"], read.sessions.len());
    assert_eq!(
        row["oneRepMax"]["value"],
        pounds(read.records.one_rep_max.as_ref().expect("a record").value)
    );
    assert_eq!(
        row["bestSet"]["bestSet"]["weight"],
        pounds(
            read.records
                .best_set
                .as_ref()
                .and_then(|s| s.best_set.weight_kg)
                .expect("a weight")
        )
    );
}

#[test]
fn the_comparison_reads_answer_through_the_dispatcher_and_refuse_the_wrong_counts() {
    let engine = engine_with_rides();
    let ids = |count: usize| {
        (0..count)
            .map(|at| format!(r#""i{at}""#))
            .collect::<Vec<_>>()
            .join(",")
    };
    for method in ["compare.series", "compare.curves"] {
        let ask = |count: usize, points: u32| {
            let rest = if method == "compare.series" {
                format!(r#""axis":"time","types":["watts"],"points":{points}"#)
            } else {
                r#""kind":"power""#.to_owned()
            };
            reply(
                &engine,
                &format!(
                    r#"{{"id":1,"method":"{method}","params":{{"ids":[{}],{rest}}}}}"#,
                    ids(count)
                ),
            )
        };
        for count in [2, 10] {
            let got = ask(count, 100);
            assert!(
                got.get("error").is_none(),
                "{method} {count} answered {got}"
            );
        }
        for count in [0, 1, 11] {
            let got = ask(count, 100);
            let error = got["error"].as_str().unwrap_or_default();
            assert!(
                error.starts_with("bad params"),
                "{method} {count} answered {got}"
            );
        }
    }
    let got = reply(
        &engine,
        r#"{"id":1,"method":"compare.series","params":{"ids":["i1","i2"],"axis":"time","types":["watts"],"points":2001}}"#,
    );
    assert!(
        got["error"]
            .as_str()
            .unwrap_or_default()
            .starts_with("bad params"),
        "{got}"
    );
    let got = reply(
        &engine,
        r#"{"id":1,"method":"compare.series","params":{"ids":["i1","i2"],"axis":"time","types":[]}}"#,
    );
    assert!(
        got["error"]
            .as_str()
            .unwrap_or_default()
            .starts_with("bad params"),
        "{got}"
    );
}

mod detection_preview {

    #[test]
    fn a_read_only_device_is_refused_the_start_and_the_cancel() {
        let held = crate::remote::scope::Scopes::READ_ONLY;
        for method in ["detection.previewStart", "detection.previewCancel"] {
            assert_eq!(
                crate::remote::scope::refusal(Some(held), method).as_deref(),
                Some("not permitted: this device has no edit scope"),
                "{method}"
            );
        }
        for method in [
            "detection.previewAreas",
            "detection.previewCurrent",
            "detection.previewProgress",
            "detection.previewTake",
            "detection.groupingPreview",
        ] {
            assert_eq!(crate::remote::scope::refusal(Some(held), method), None);
        }
    }
}

const NEVER_KEPT: &[&str] = &[
    "link.hello",
    "activity.preview",
    "section.boundsPreview",
    "calendar.weekFillPreview",
    "section.mergePreview",
    "strength.live",
    "recordings.list",
    "recordings.get",
    "nearby.places",
    "nearby.fit",
    "heatmap.tile",
    "heatmap.progress",
    "heatmap.underPoint",
    "status.jobsList",
    "status.cache",
    "status.library",
    "status.backup",
    "status.linkedDevices",
    "status.connections",
    "status.coverage",
    "status.sync",
    "detection.previewAreas",
    "detection.previewCurrent",
    "detection.previewProgress",
    "detection.previewTake",
    "detection.groupingPreview",
    "garmin.state",
    "export.estimate",
    "import.status",
    "import.entries",
    "import.summary",
    "import.result",
    "import.resultPage",
    "import.check",
    "strength.readSession",
    "sync.changes",
];

fn declared(name: &str) -> Reading {
    method(name)
        .unwrap_or_else(|| panic!("{name} is not a method"))
        .read
        .unwrap_or_else(|| panic!("{name} declares no read"))
}

#[test]
fn every_read_declares_what_it_depends_on_and_a_write_declares_none() {
    for method in METHODS {
        let live = NEVER_KEPT.contains(&method.name);
        match (method.is_write() || is_spool(method.name), method.read) {
            (true, None) => {}
            (true, Some(_)) => panic!("{} is a write and declares a read", method.name),
            (false, None) => panic!("{} is a read and declares nothing", method.name),
            (false, Some(read)) => {
                assert_eq!(
                    read.hold == Hold::Live,
                    live,
                    "{}: the list of reads a client never keeps is pinned",
                    method.name
                );
                if live {
                    assert!(read.reads.is_empty() && read.item.is_none() && read.clock.is_empty());
                } else {
                    assert!(
                        !read.reads.is_empty(),
                        "{} is kept and reads no domain",
                        method.name
                    );
                }
                if let Some((domain, _)) = read.item {
                    assert!(
                        read.reads.contains(&domain)
                            || read.hold == Hold::Stored
                            || domain == Domain::Series,
                        "{} is about an item of a domain it does not read",
                        method.name
                    );
                }
            }
        }
    }
}

#[test]
fn every_item_read_answers_with_no_figure_read_off_the_library() {
    let mut engine = engine_with_every_domain();
    let cut = create_a_section(&mut engine, 5, 30);
    let reader = Caller {
        browser: BROWSER,
        ..Caller::default()
    };
    let answered = every_read_answered(&engine, &reader, &cut);
    let mut carried = Vec::new();
    for (name, answer) in &answered {
        if declared(name).item.is_none() {
            continue;
        }
        let mut found = Vec::new();
        library_figures_in(&answer["result"], "", &mut found);
        if !found.is_empty() {
            carried.push(format!("{name} carries {found:?}"));
        }
    }
    assert!(carried.is_empty(), "{carried:#?}");
    for name in [
        "activity.detail",
        "activity.sections",
        "route.detail",
        "section.detail",
    ] {
        let answer = &answered
            .iter()
            .find(|(read, _)| *read == name)
            .expect("a read in the table")
            .1;
        assert!(
            answer.get("result").is_some(),
            "{name} is not answered in the fixture: {answer}"
        );
    }
}

#[test]
fn a_detail_read_names_its_domains_and_its_item_and_a_summary_its_clock() {
    let detail = declared("activity.detail");
    for domain in [Domain::Activities, Domain::Sections, Domain::Routes] {
        assert!(detail.reads.contains(&domain), "{domain:?}");
    }
    assert_eq!(detail.item, Some((Domain::Activities, "id")));
    assert_eq!(detail.hold, Hold::Held);
    assert_eq!(declared("feed.summary").clock, ["nowWallSeconds"]);
    assert_eq!(declared("activity.streams").hold, Hold::Stored);
}

#[test]
fn the_catalogue_carries_the_four_fields_on_every_row() {
    let table: Value = serde_json::from_str(&methods_json()).expect("the table is JSON");
    for row in table["methods"].as_array().expect("rows") {
        for column in ["reads", "item", "clock", "hold"] {
            assert!(row.get(column).is_some(), "{} has no {column}", row["name"]);
        }
    }
    let detail = table["methods"]
        .as_array()
        .and_then(|rows| rows.iter().find(|row| row["name"] == "activity.detail"))
        .expect("activity.detail");
    assert_eq!(
        detail["item"],
        json!({ "domain": "activities", "argument": "id" })
    );
    assert_eq!(detail["hold"], "held");
}

/// A library with something in every domain a read can depend on: two rides
/// with tracks and streams, a route and a section, wellness days, a strength
/// session and a saved workout, a planned event and a setting.
fn engine_with_every_domain() -> PersistentEngine {
    let mut engine = engine_with_a_route_and_a_section();
    crate::persistence::route_changes::write_athlete_change_on(
        &engine.db,
        "g1",
        crate::persistence::route_changes::KIND_RENAMED,
        json!({"name": {"before": null, "after": "Valley loop"}}),
    )
    .expect("a route history row");
    engine
        .set_activity_labels(&["i1".to_owned()], &["Commute".to_owned()], &[])
        .expect("a label");
    engine
        .upsert_wellness(&[crate::persistence::wellness::WellnessRow {
            date: "2026-01-10".into(),
            ctl: Some(40.0),
            atl: Some(35.0),
            ramp_rate: None,
            hrv: None,
            resting_hr: None,
            weight: None,
            sleep_secs: None,
            sleep_score: None,
            soreness: None,
            fatigue: None,
            stress: None,
            mood: None,
            motivation: None,
            raw: None,
        }])
        .expect("wellness");
    engine
        .store_exercise_sets("watch-1", &[a_set(0, 40.0)])
        .expect("a strength session");
    engine
        .save_strength_draft(None, "Seed", Vec::new(), Vec::new(), 1)
        .expect("a saved workout");
    saved_id(
        &mut engine,
        r#"{"id":"saved-1","name":"Seed","exercises":[{"category":7,"sets":[{"reps":8,"weight":20.0}]}],"groups":[]}"#,
    );
    let day = 1_767_312_000i64;
    engine
        .replace_calendar_events(
            day,
            day + 86_399,
            &[(
                "7001".into(),
                day,
                json!({
                    "id": 7001, "name": "Hill repeats", "category": "WORKOUT",
                    "start_date_local": "2026-01-02T00:00:00", "type": "Ride",
                    "moving_time": 840
                })
                .to_string(),
            )],
        )
        .expect("a planned event");
    engine
        .db
        .execute(
            "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng,
                                     start_date, name, distance_meters, duration_secs)
             VALUES ('pool1', 'Swim', 0, 0, 0, 0, 1700000000, 'Lane swim', 0, 0)",
            [],
        )
        .expect("a swim");
    engine
        .db
        .execute(
            "INSERT INTO activity_metrics (activity_id, name, date, distance, moving_time,
                                           elapsed_time, elevation_gain, sport_type)
             VALUES ('pool1', 'Lane swim', 1700000000, 0, 0, 0, 0, 'Swim')",
            [],
        )
        .expect("a swim's figures");
    store_streams(&engine, "i1");
    engine
        .set_interval_body(
            "i1",
            r#"{"icu_intervals":[
                {"id":1,"type":"WORK","start_time":0,"end_time":2,"start_index":0,"end_index":2}]}"#,
        )
        .expect("laps");
    for id in ["r1", "r2"] {
        let blob = crate::persistence::codec::serialize(&vec![300.0_f32; 61]).expect("a curve");
        engine
            .db
            .execute(
                "INSERT INTO activity_curves (activity_id, kind, points) VALUES (?1, 'power', ?2)",
                rusqlite::params![id, blob],
            )
            .expect("an activity curve");
    }
    add_powered_ride(&engine, "p1", 1_700_000_000 - 10 * 86_400, 280.0, 1300);
    engine
        .set_section_name("s1", Some("Col"))
        .expect("a section name");
    engine
        .db
        .execute(
            "INSERT INTO athlete_profile (id, data, updated_at)
             VALUES ('current', '{\"id\":\"a1\",\"name\":\"Test Athlete\",\"weight\":70.0}', 1)",
            [],
        )
        .expect("a profile");
    crate::persistence::saved_views::save(&engine.db, "Season", "#/fitness", 1)
        .expect("a saved view");
    engine
}

fn store_streams(engine: &PersistentEngine, id: &str) {
    engine
        .set_stream_body(id, "time,watts", WATTS_BODY)
        .expect("streams");
}

/// Every read of the table answered with fixed arguments.
fn every_read_answered(
    engine: &PersistentEngine,
    caller: &Caller,
    cut: &str,
) -> Vec<(&'static str, Value)> {
    METHODS
        .iter()
        .filter(|method| !method.is_write() && phone_kind(method.name).is_none())
        .filter(|method| method.name != "detection.groupingPreview")
        .map(|method| {
            let params = match method.name {
                "section.extensionTrack" => format!(r#"{{"id":"{cut}"}}"#),
                "activity.sections" => r#"{"id":"r1"}"#.to_owned(),
                "activity.exerciseSets" => r#"{"id":"watch-1"}"#.to_owned(),
                "fitness.powerCurve" => {
                    r#"{"sport":"Ride","days":42,"endTs":1700000000}"#.to_owned()
                }
                "compare.curves" => r#"{"ids":["r1","r2"],"kind":"power"}"#.to_owned(),
                "feed.sparklines" => r#"{"days":100000}"#.to_owned(),
                "insights.plannedEvents" => r#"{"oldestTs":0,"newestTs":2000000000}"#.to_owned(),
                "activity.detail" => r#"{"id":"pool1"}"#.to_owned(),
                "fitness.loads" => r#"{"startTs":0,"endTs":2000000000}"#.to_owned(),
                "fitness.activities" => {
                    r#"{"startTs":0,"endTs":2000000000,"sportFamilies":[],"pair":null}"#.to_owned()
                }
                "fitness.zones" => {
                    r#"{"sportType":"Ride","zoneType":"power","startTs":0,"endTs":2000000000}"#
                        .to_owned()
                }
                other => sample_params(other).to_owned(),
            };
            let request = format!(r#"{{"id":5,"method":"{}","params":{params}}}"#, method.name);
            (method.name, reply_from(engine, caller, &request))
        })
        .collect()
}

/// Whether an answer carries anything: a non-empty string, a non-zero number or a
/// true flag somewhere in it.
fn carries_something(value: &Value) -> bool {
    match value {
        Value::Null => false,
        Value::Bool(flag) => *flag,
        Value::Number(number) => number.as_f64().is_some_and(|n| n != 0.0),
        Value::String(text) => !text.is_empty(),
        Value::Array(items) => items.iter().any(carries_something),
        Value::Object(fields) => fields.values().any(carries_something),
    }
}

/// Reads the fixture leaves with nothing in them: they answer from derived figures (best
/// efforts, zone times, a stored pace curve) that no write a test can make here fills.
const EMPTY_IN_THE_FIXTURE: &[&str] = &["feed.highlights", "fitness.zones", "fitness.paceCurve"];

/// Reads whose answer carries the instant it was made, a timestamp in an exported file or a
/// computed-at field, with no argument naming it. Two answers a second apart differ whatever
/// was written between them, so the domain check leaves them out.
const READS_THE_WALL_CLOCK: &[&str] = &[
    "fitness.hrCurve",
    "fitness.powerCurve",
    "fitness.paceCurve",
    "fitness.curveSet",
];

/// An export's answer with the instant it was made taken out, so two answers differ only when
/// the file they carry does. A GPX loses its `<time>` and `Exported` description lines. A FIT file is binary and carries
/// the clock in its header, so it is compared by its name and length.
fn without_export_time(name: &str, answer: &Value) -> Value {
    if !name.starts_with("export.") {
        return answer.clone();
    }
    let mut answer = answer.clone();
    if let Some(content) = answer["result"]["file"]["content"]
        .as_str()
        .map(str::to_owned)
    {
        let kept = if name.ends_with("Gpx") {
            content
                .lines()
                .filter(|line| {
                    let line = line.trim_start();
                    !line.starts_with("<time>") && !line.starts_with("<desc>Exported ")
                })
                .collect::<Vec<_>>()
                .join("\n")
        } else {
            format!("{} bytes", content.len())
        };
        answer["result"]["file"]["content"] = json!(kept);
    }
    answer
}

/// A write one domain's rows take, run against the engine.
type Write = (Domain, Box<dyn Fn(&mut PersistentEngine)>);

#[test]
fn a_write_moves_only_the_answers_that_declare_its_domain() {
    // The routes screen reads the process engine's regroup flag, which a test
    // on that engine moves at any moment unless this one holds it still.
    let _serial = crate::test_globals::serial_global_state();
    let mut engine = engine_with_every_domain();
    let cut = create_a_section(&mut engine, 5, 30);
    let reader = Caller {
        browser: BROWSER,
        ..Caller::default()
    };
    let steps: Vec<Write> = vec![
        (
            Domain::Activities,
            Box::new(|engine| {
                engine
                    .upsert_activity_bodies(&[(
                        "i3".into(),
                        1_737_100_000,
                        r#"{"id":"i3","type":"Swim","name":"Lake lengths","moving_time":900,"icu_ftp":287}"#
                            .into(),
                    )])
                    .expect("an activity");
                // A strength activity the exercise history joins for its name and date.
                engine
                    .db
                    .execute(
                        "INSERT OR REPLACE INTO activity_metrics (activity_id, name, date,
                             distance, moving_time, elapsed_time, elevation_gain, sport_type)
                         VALUES ('watch-1', 'Garage session', 1737000000, 0, 0, 0, 0,
                                 'WeightTraining')",
                        [],
                    )
                    .expect("a renamed strength activity");
            }),
        ),
        (
            Domain::Series,
            Box::new(|engine| {
                store_streams(engine, "i2");
                // The pool swim's file lands: its lengths and the pool's size.
                engine
                    .db
                    .execute(
                        "INSERT INTO swim_lengths (activity_id, length_index, elapsed_secs,
                             total_strokes) VALUES ('pool1', 0, 30.0, 18)",
                        [],
                    )
                    .expect("a length");
                engine
                    .db
                    .execute(
                        "INSERT INTO pool_swims (activity_id, pool_length_m) VALUES ('pool1', 25.0)",
                        [],
                    )
                    .expect("a pool");
                engine
                    .mark_fit_outcome("pool1", crate::persistence::FitOutcome::Parsed)
                    .expect("a settled file");
            }),
        ),
        (
            Domain::Sections,
            Box::new(|engine| {
                create_a_section(engine, 5, 30);
            }),
        ),
        (
            Domain::Routes,
            Box::new(|engine| {
                written(
                    engine,
                    r#"{"id":1,"method":"route.rename","params":{"id":"g1","name":"Valley loop"}}"#,
                );
            }),
        ),
        (
            Domain::Wellness,
            Box::new(|engine| {
                // 1970-01-02 is the last day of the periods window the fixture asks for.
                let day =
                    |date: &str, ctl: f64, atl: f64| crate::persistence::wellness::WellnessRow {
                        date: date.into(),
                        ctl: Some(ctl),
                        atl: Some(atl),
                        ramp_rate: None,
                        hrv: None,
                        resting_hr: None,
                        weight: None,
                        sleep_secs: None,
                        sleep_score: None,
                        soreness: None,
                        fatigue: None,
                        stress: None,
                        mood: None,
                        motivation: None,
                        raw: None,
                    };
                engine
                    .upsert_wellness(&[day("1970-01-02", 12.0, 9.0)])
                    .expect("a wellness day in the periods window");
                engine
                    .upsert_wellness(&[crate::persistence::wellness::WellnessRow {
                        date: "2026-01-11".into(),
                        ctl: Some(41.5),
                        atl: Some(38.0),
                        ramp_rate: None,
                        hrv: None,
                        resting_hr: None,
                        weight: None,
                        sleep_secs: None,
                        sleep_score: None,
                        soreness: None,
                        fatigue: None,
                        stress: None,
                        mood: None,
                        motivation: None,
                        raw: None,
                    }])
                    .expect("a wellness day");
            }),
        ),
        (
            Domain::Strength,
            Box::new(|engine| {
                engine
                    .store_exercise_sets("watch-2", &[a_set(0, 55.0)])
                    .expect("a strength set");
            }),
        ),
        (
            Domain::Calendar,
            Box::new(|engine| {
                let day = 1_767_312_000i64;
                engine
                    .replace_calendar_events(
                        day,
                        day + 86_399,
                        &[(
                            "7002".into(),
                            day,
                            json!({
                                "id": 7002, "name": "Tempo", "category": "WORKOUT",
                                "start_date_local": "2026-01-02T00:00:00", "type": "Ride",
                                "moving_time": 1800
                            })
                            .to_string(),
                        )],
                    )
                    .expect("a planned event");
            }),
        ),
        (
            Domain::Settings,
            Box::new(|engine| {
                written(
                    engine,
                    r#"{"id":1,"method":"settings.set","params":{"key":"veloq-unit-preference","value":"imperial"}}"#,
                );
            }),
        ),
        (
            Domain::Settings,
            Box::new(|engine| {
                engine
                    .set_setting("__export_privacy_radius_m", "5000")
                    .expect("a wider export trim");
            }),
        ),
    ];

    let mut empty = Vec::new();
    for (name, answer) in every_read_answered(&engine, &reader, &cut) {
        if declared(name).hold == Hold::Live {
            continue;
        }
        assert!(answer.get("result").is_some(), "{name} answered {answer}");
        if !carries_something(&answer["result"]) {
            empty.push(name);
        }
    }
    assert_eq!(
        empty, EMPTY_IN_THE_FIXTURE,
        "the reads the fixture leaves empty are pinned"
    );

    let mut wrong = Vec::new();
    for (domain, write) in &steps {
        let before = every_read_answered(&engine, &reader, &cut);
        write(&mut engine);
        let after = every_read_answered(&engine, &reader, &cut);
        for ((name, was), (_, is)) in before.iter().zip(&after) {
            if without_export_time(name, was) == without_export_time(name, is) {
                continue;
            }
            let read = declared(name);
            if read.hold == Hold::Live || READS_THE_WALL_CLOCK.contains(name) {
                continue;
            }
            if read.hold == Hold::Stored {
                wrong.push(format!("{name} is stored and moved on {domain:?}"));
            } else if !read.reads.contains(domain) {
                wrong.push(format!(
                    "{name} moved on {domain:?} and does not declare it"
                ));
            }
        }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}

/// The text of a reply's `result`, as the reply carried it.
fn result_text(reply: &str) -> String {
    let fields: std::collections::HashMap<&str, &serde_json::value::RawValue> =
        serde_json::from_str(reply).expect("a JSON reply");
    fields["result"].get().to_owned()
}

fn ask_have(engine: &PersistentEngine, method: &str, params: &str, have: Option<&str>) -> String {
    let mut request = json!({ "id": 5, "method": method, "params": serde_json::from_str::<Value>(params).unwrap() });
    if let Some(have) = have {
        request["have"] = json!(have);
    }
    answer_from(&engine.db, &Caller::default(), &request.to_string())
}

const FEED_ASK: &str = r#"{"limit":5}"#;

#[test]
fn a_read_asked_with_the_digest_of_its_own_result_answers_same_and_no_result() {
    let engine = engine_with_rides();
    let whole = ask_have(&engine, "feed.page", FEED_ASK, None);
    let digest = veloq_link::digest::result_digest(&result_text(&whole));

    let got: Value =
        serde_json::from_str(&ask_have(&engine, "feed.page", FEED_ASK, Some(&digest))).unwrap();
    assert_eq!(got, json!({ "id": 5, "same": true }));
}

#[test]
fn a_read_whose_answer_moved_is_answered_whole_with_the_digest_held_before() {
    let mut engine = engine_with_rides();
    let before = ask_have(&engine, "feed.page", FEED_ASK, None);
    let digest = veloq_link::digest::result_digest(&result_text(&before));
    engine
        .upsert_activity_bodies(&[(
            "i3".into(),
            1_737_140_000,
            r#"{"id":"i3","type":"Ride","name":"Late loop","moving_time":900}"#.into(),
        )])
        .expect("bodies");

    let after = ask_have(&engine, "feed.page", FEED_ASK, Some(&digest));
    let got: Value = serde_json::from_str(&after).unwrap();
    assert!(got.get("same").is_none());
    assert_eq!(got["result"]["matchedCount"], 3);
}

#[test]
fn a_wrong_or_malformed_digest_is_answered_whole() {
    let engine = engine_with_rides();
    let whole = ask_have(&engine, "feed.page", FEED_ASK, None);
    for have in ["0".repeat(64), String::new(), "not a digest".to_owned()] {
        let got = ask_have(&engine, "feed.page", FEED_ASK, Some(&have));
        assert_eq!(got, whole);
    }
}

#[test]
fn have_on_a_write_changes_nothing() {
    let engine = engine_with_rides();
    let got: Value = serde_json::from_str(&ask_have(
        &engine,
        "feed.page",
        FEED_ASK,
        Some(&veloq_link::digest::result_digest("null")),
    ))
    .unwrap();
    assert!(got.get("same").is_none());
    let write = method("views.save").expect("a write");
    assert!(write.is_write());
    // A pooled connection never runs a write, with or without `have`.
    let request = json!({"id":5,"method":"views.save","params":{},"have":"0".repeat(64)});
    let got: Value = serde_json::from_str(&answer_from(
        &engine.db,
        &Caller::default(),
        &request.to_string(),
    ))
    .unwrap();
    assert!(got.get("same").is_none());
    assert!(got["error"].is_string());
}

#[test]
fn one_read_asked_twice_gives_identical_result_text_for_every_held_read() {
    let engine = engine_with_rides();
    let mut checked = 0;
    for method in METHODS {
        let Some(read) = method.read else { continue };
        if read.hold != Hold::Held || method.is_write() {
            continue;
        }
        let first = ask_have(&engine, method.name, sample_params(method.name), None);
        let second = ask_have(&engine, method.name, sample_params(method.name), None);
        assert_eq!(first, second, "{} answered two texts", method.name);
        checked += 1;
    }
    assert!(checked > 10);
}

#[test]
fn a_heart_rate_curve_over_a_pinned_window_is_stamped_with_its_end() {
    let engine = engine_with_rides();
    let got = reply(
        &engine,
        r#"{"id":1,"method":"fitness.hrCurve","params":{"sport":"Ride","days":42,"endTs":1737050000}}"#,
    );
    assert_eq!(got["result"]["curve"]["computedAt"], 1_737_050_000.0);
}

#[test]
fn sync_changes_names_what_moved_since_a_revision_and_resets_another_epoch() {
    let mut engine = engine_with_rides();
    // The feed is open while a browser is linked.
    crate::persistence::linked_devices::add(&engine.db, "Desk", "fp-desk", None, 1)
        .expect("link");
    let start = reply(
        &engine,
        r#"{"id":1,"method":"sync.changes","params":{"epoch":"","revision":0}}"#,
    );
    assert_eq!(start["result"]["reset"], true);
    let epoch = start["result"]["epoch"].as_str().unwrap().to_owned();
    let revision = start["result"]["revision"].as_u64().unwrap();

    let ask = |engine: &PersistentEngine, epoch: &str, revision: u64| {
        reply(
            engine,
            &json!({"id":2,"method":"sync.changes","params":{"epoch":epoch,"revision":revision}})
                .to_string(),
        )
    };
    let settled = ask(&engine, &epoch, revision);
    let revision = settled["result"]["revision"].as_u64().unwrap();
    let quiet = ask(&engine, &epoch, revision);
    assert_eq!(quiet["result"]["reset"], false);
    assert_eq!(quiet["result"]["domains"], json!([]));
    assert_eq!(quiet["result"]["changed"], json!({}));

    engine
        .upsert_activity_bodies(&[(
            "i3".into(),
            1_737_140_000,
            r#"{"id":"i3","type":"Ride","name":"Late loop","moving_time":900}"#.into(),
        )])
        .expect("bodies");
    let moved = ask(&engine, &epoch, revision);
    assert_eq!(moved["result"]["reset"], false);
    assert!(
        moved["result"]["domains"]
            .as_array()
            .unwrap()
            .contains(&json!("activities"))
    );
    assert!(
        moved["result"]["changed"]["activities"]
            .as_array()
            .unwrap()
            .contains(&json!("i3"))
    );
    assert!(moved["result"]["revision"].as_u64().unwrap() > revision);

    let other = ask(&engine, "another-epoch", revision);
    assert_eq!(other["result"]["reset"], true);
    assert_eq!(other["result"]["epoch"], json!(epoch));
}

fn labelled(engine: &PersistentEngine) -> Value {
    reply(engine, r#"{"id":3,"method":"labels.list","params":{}}"#)["result"].clone()
}

#[test]
fn setting_an_edit_is_read_back_by_the_detail_and_the_feed_and_moves_the_activity() {
    let mut engine = engine_for_edits();
    let epoch = reply(
        &engine,
        r#"{"id":1,"method":"sync.changes","params":{"epoch":"","revision":0}}"#,
    );
    let (epoch, revision) = (
        epoch["result"]["epoch"].as_str().unwrap().to_owned(),
        epoch["result"]["revision"].as_u64().unwrap(),
    );

    let set = send(
        &mut engine,
        "activity.setEdit",
        r#"{"activityId":"i1","edit":{"name":"Evening loop"}}"#,
    );
    assert_eq!(
        set["result"]["edited"]["name"],
        json!(null),
        "the old value"
    );
    assert_eq!(set["result"]["source"]["name"], "Morning loop");
    assert_eq!(logged(&engine)[0].summary, "Edited i1");

    let detail = result_of(&engine, "activity.detail", r#"{"id":"i1"}"#);
    assert_eq!(detail["edits"]["edited"]["name"], "Evening loop");
    let feed = result_of(&engine, "feed.page", r#"{"offset":0,"limit":10}"#);
    assert!(feed.to_string().contains("Evening loop"), "{feed}");

    let moved = reply(
        &engine,
        &json!({"id":2,"method":"sync.changes","params":{"epoch":epoch,"revision":revision}})
            .to_string(),
    );
    assert!(
        moved["result"]["changed"]["activities"]
            .as_array()
            .unwrap()
            .contains(&json!("i1")),
        "{moved}"
    );

    send(
        &mut engine,
        "activity.setEdit",
        r#"{"activityId":"i1","edit":{}}"#,
    );
    let detail = result_of(&engine, "activity.detail", r#"{"id":"i1"}"#);
    assert_eq!(detail["edits"]["edited"]["name"], json!(null));
    let feed = result_of(&engine, "feed.page", r#"{"offset":0,"limit":10}"#);
    assert!(feed.to_string().contains("Morning loop"), "{feed}");
    assert!(!feed.to_string().contains("Evening loop"), "{feed}");
}

#[test]
fn labels_set_over_known_ids_answer_what_changed_and_a_repeat_changes_nothing() {
    let mut engine = engine_for_edits();
    engine
        .upsert_activity_bodies(&[(
            "r3".into(),
            1_737_140_000,
            r#"{"id":"r3","type":"Ride","name":"Third","moving_time":900}"#.into(),
        )])
        .expect("third");
    let ask = r#"{"activityIds":["r1","r2","r3"],"add":["Gravel"],"remove":[]}"#;
    let first = send(&mut engine, "activity.setLabels", ask);
    let changes = &first["result"]["changes"];
    assert_eq!(changes[0]["label"], "Gravel");
    assert_eq!(changes[0]["added"], true);
    assert_eq!(changes[0]["activityIds"], json!(["r1", "r2", "r3"]));
    assert_eq!(logged(&engine)[0].summary, "Added 1 label to 3 activities");

    let again = send(&mut engine, "activity.setLabels", ask);
    assert_eq!(again["result"]["changes"][0]["activityIds"], json!([]));

    let list = labelled(&engine);
    assert_eq!(list["labels"][0]["label"], "Gravel");
    assert_eq!(list["labels"][0]["activityCount"], 3);
}

#[test]
fn labels_set_over_an_unknown_id_change_none() {
    let mut engine = engine_for_edits();
    let got = send(
        &mut engine,
        "activity.setLabels",
        r#"{"activityIds":["r1","r2","nowhere"],"add":["Gravel"],"remove":[]}"#,
    );
    assert!(
        got["error"].as_str().is_some_and(|e| e.contains("nowhere")),
        "{got}"
    );
    assert_eq!(labelled(&engine)["labels"], json!([]));
    assert!(logged(&engine).is_empty());
}

const SESSION_DOCUMENT: &str = r#"{"format":"veloq.strengthSession","version":1,"date":"2026-01-05T06:00:00Z","exercises":[{"exercise":{"fitCategory":28,"fitName":0},"sets":[{"type":"working","reps":8,"weight":40.0,"unit":"kg","durationSeconds":30,"startedAt":"2026-01-05T06:00:00Z"}]}]}"#;

/// A library on disk, which a finished import writes its file beside.
fn library_on_disk(scope: &[&str]) -> (tempfile::TempDir, PersistentEngine) {
    let dir = tempfile::TempDir::new().expect("a directory");
    let path = dir.path().join("routes.db");
    let engine = PersistentEngine::new(path.to_str().expect("a path")).expect("engine");
    crate::persistence::linked_devices::add_with_scope(
        &engine.db,
        "Laptop",
        BROWSER,
        None,
        crate::remote::service::now(),
        "computer",
        crate::remote::scope::Scopes::parse(scope.iter().copied()).expect("scope words"),
    )
    .expect("link with a scope");
    (dir, engine)
}

fn session_ask(extra: Value) -> String {
    let mut ask = json!({ "text": SESSION_DOCUMENT, "fileName": "monday.json" });
    ask.as_object_mut()
        .expect("an object")
        .extend(extra.as_object().expect("an object").clone());
    ask.to_string()
}

fn rows_of(engine: &PersistentEngine, table: &str) -> i64 {
    engine
        .db
        .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| {
            row.get(0)
        })
        .expect("a count")
}

/// Saved workouts, finished sessions and recordings.
fn strength_rows(engine: &PersistentEngine) -> (i64, i64, i64) {
    (
        rows_of(engine, "strength_sessions WHERE kind = 'saved'"),
        rows_of(engine, "strength_sessions WHERE kind = 'finished'"),
        rows_of(engine, "recordings"),
    )
}

fn import_session(engine: &mut PersistentEngine, extra: Value) -> Value {
    written(
        engine,
        &write_request("strength.importSession", &session_ask(extra)),
    )
}

/// The session document's sets planned in a FIT workout file, as base64.
fn plan_fit_base64() -> String {
    use base64::Engine as _;

    let (_dir, mut engine) = library_on_disk(&["read", "import"]);
    let saved = import_session(&mut engine, json!({ "as": "workout", "name": "Monday" }));
    let id = saved["result"]["workoutId"].as_str().expect("an id");
    let fit = engine.export_strength_workout_fit(id).expect("the fit");
    base64::engine::general_purpose::STANDARD.encode(fit)
}

#[test]
fn a_plan_is_refused_as_finished_and_saved_as_a_workout() {
    let ask = json!({ "text": "", "bytes": plan_fit_base64(), "fileName": "monday.fit" });
    let (_dir, mut engine) = library_on_disk(&["read", "import"]);

    let read = result_of(&engine, "strength.readSession", &ask.to_string());
    assert_eq!(read["preview"]["isPlan"], true, "{read}");

    let mut finished = ask.clone();
    finished["as"] = json!("finished");
    finished["start"] = json!(1_700_000_000);
    finished["lengthSecs"] = json!(600);
    let got = written(
        &mut engine,
        &write_request("strength.importSession", &finished.to_string()),
    );
    assert_eq!(got["result"]["refusal"]["kind"], "planNotDone", "{got}");
    assert_eq!(strength_rows(&engine), (0, 0, 0));

    let mut workout = ask;
    workout["as"] = json!("workout");
    let got = written(
        &mut engine,
        &write_request("strength.importSession", &workout.to_string()),
    );
    assert_eq!(got["result"]["outcome"], "saved", "{got}");
    assert_eq!(strength_rows(&engine), (1, 0, 0));
}

/// Every fact the athlete typed that a kept write can change, as rows: the
/// labels with their dates, the activity edits, the route names, the named
/// section intents and the section rows' own names.
fn typed_state(engine: &PersistentEngine) -> Vec<String> {
    [
        "SELECT activity_id, label, label_key, added_at FROM activity_labels
         ORDER BY activity_id, label_key",
        "SELECT activity_id, name, sport, description, rpe FROM activity_edits
         ORDER BY activity_id",
        "SELECT route_id, custom_name FROM route_names ORDER BY route_id",
        "SELECT id, name, created_at, sport_type, polyline_json, hex(polyline_blob)
         FROM section_intents WHERE kind = 'named' ORDER BY id",
        "SELECT id, name FROM sections ORDER BY id",
    ]
    .iter()
    .flat_map(|query| {
        let mut statement = engine.db.prepare(query).expect("a query");
        let columns = statement.column_count();
        statement
            .query_map([], |row| {
                (0..columns)
                    .map(|i| row.get_ref(i).map(|value| format!("{value:?}")))
                    .collect::<rusqlite::Result<Vec<_>>>()
                    .map(|values| values.join(" | "))
            })
            .expect("rows")
            .collect::<rusqlite::Result<Vec<_>>>()
            .expect("rows")
    })
    .collect()
}

/// The newest logged write's row id.
fn newest_row(engine: &PersistentEngine) -> i64 {
    logged(engine)[0].id.parse().expect("a row id")
}

fn put_back(engine: &mut PersistentEngine, row: i64) -> crate::persistence::link::undo::PutBack {
    engine
        .put_back_remote_write(row, crate::remote::service::now())
        .expect("the put back runs")
}

/// The library the put-back cases start from: labels typed on two
/// activities, one an hour apart, an edit on a third, a typed route name and a
/// named section.
fn engine_with_typed_text() -> PersistentEngine {
    let mut engine = engine_for_edits();
    for (activity, label, at) in [
        ("r1", "Gravel", 1_000),
        ("r1", "Dirt", 4_600),
        ("r2", "Gravel", 2_000),
    ] {
        engine
            .db
            .execute(
                "INSERT INTO activity_labels (activity_id, label, label_key, added_at)
                 VALUES (?1, ?2, lower(?2), ?3)",
                rusqlite::params![activity, label, at],
            )
            .expect("a label");
    }
    engine
        .set_activity_edit(
            "i1",
            &crate::persistence::activity_edits::ActivityEdit {
                name: Some("Hill repeats".into()),
                description: Some("Six by four minutes".into()),
                rpe: Some(8),
                ..Default::default()
            },
        )
        .expect("an edit");
    engine
        .set_route_name("g1", Some("Lakeside"))
        .expect("a route name");
    engine
        .set_section_name("s1", Some("Ridge top"))
        .expect("a section name");
    engine
}

/// Scenario: the page read an activity, the phone then set its name, and the
/// page saves a description naming only that field.
/// Expected behaviour: the description and the phone's name are both held; a
/// save that names no fields still replaces the whole edit.
#[test]
fn a_save_naming_its_fields_keeps_what_the_phone_set_meanwhile() {
    let mut engine = engine_for_edits();
    engine
        .set_activity_edit(
            "i1",
            &crate::persistence::activity_edits::ActivityEdit {
                name: Some("Typed on the phone".into()),
                ..Default::default()
            },
        )
        .expect("the phone's name");

    send(
        &mut engine,
        "activity.setEdit",
        r#"{"activityId":"i1","edit":{"description":"Typed on the page"},"changed":["description"]}"#,
    );
    let held = crate::persistence::activity_edits::of(&engine.db, "i1")
        .expect("edits")
        .edited;
    assert_eq!(held.name.as_deref(), Some("Typed on the phone"));
    assert_eq!(held.description.as_deref(), Some("Typed on the page"));

    send(
        &mut engine,
        "activity.setEdit",
        r#"{"activityId":"i1","edit":{"rpe":6}}"#,
    );
    let held = crate::persistence::activity_edits::of(&engine.db, "i1")
        .expect("edits")
        .edited;
    assert_eq!(held.name, None);
    assert_eq!(held.rpe, Some(6));
}

/// Scenario: a linked computer changes text the athlete typed (labels folded
/// into one another, an activity's edits cleared, names replaced or removed).
/// Expected behaviour: each kept write is put back from its log row alone, and
/// every typed fact reads as it did before the write.
#[test]
fn every_kept_write_is_put_back_to_the_state_before_it() {
    for (method, params) in [
        ("labels.rename", r#"{"from":"gravel","to":"dirt"}"#),
        ("labels.remove", r#"{"label":"gravel"}"#),
        (
            "activity.setLabels",
            r#"{"activityIds":["r1","r2","r1"],"add":["Climb"],"remove":["Dirt"]}"#,
        ),
        ("activity.setEdit", r#"{"activityId":"i1","edit":{}}"#),
        ("section.rename", r#"{"id":"s1","name":"Col"}"#),
        ("section.rename", r#"{"id":"s1","name":""}"#),
        ("route.rename", r#"{"id":"g1","name":"Valley loop"}"#),
        ("route.rename", r#"{"id":"g1","name":""}"#),
    ] {
        let mut engine = engine_with_typed_text();
        let before = typed_state(&engine);
        let got = send(&mut engine, method, params);
        assert!(got.get("error").is_none(), "{method} {params}: {got}");
        assert_ne!(
            typed_state(&engine),
            before,
            "{method} {params} changed nothing"
        );
        let row = newest_row(&engine);
        assert!(logged(&engine)[0].can_put_back, "{method} {params}");

        let done = put_back(&mut engine, row);

        assert_eq!(done.refused, None, "{method} {params}");
        assert_eq!(typed_state(&engine), before, "{method} {params}");
        assert!(!logged(&engine)[0].can_put_back, "{method} {params}");
        assert!(
            logged(&engine)[0].put_back_at.is_some(),
            "{method} {params}"
        );
    }
}

#[test]
fn a_removed_section_name_is_put_back_onto_its_section() {
    let mut engine = engine_with_typed_text();
    let before = typed_state(&engine);
    let intent = named_intent(&engine);
    written(&mut engine, &remove_name_request(1, &intent));
    assert_eq!(
        result_of(&engine, "sections.names", "{}"),
        json!({ "names": [] })
    );

    let row = newest_row(&engine);
    let done = put_back(&mut engine, row);

    assert_eq!(done.refused, None);
    assert_eq!(typed_state(&engine), before);
    let names = result_of(&engine, "sections.names", "{}");
    assert_eq!(names["names"][0]["name"], "Ridge top");
    assert_eq!(names["names"][0]["sectionId"], "s1");
}

/// Expected behaviour: a label folded into one the activities already held is
/// put back on exactly the activities that held it, with the dates they held it
/// from, and the label it was folded into stays where it was before.
#[test]
fn a_label_renamed_onto_a_held_label_is_put_back_where_it_was() {
    let mut engine = engine_with_typed_text();
    send(
        &mut engine,
        "labels.rename",
        r#"{"from":"gravel","to":"dirt"}"#,
    );
    let labels = |engine: &PersistentEngine, id: &str| {
        crate::persistence::activity_labels::of(&engine.db, id).expect("labels")
    };
    assert_eq!(labels(&engine, "r1"), ["Dirt"]);
    assert_eq!(labels(&engine, "r2"), ["Dirt"]);

    let row = newest_row(&engine);
    put_back(&mut engine, row);

    assert_eq!(labels(&engine, "r1"), ["Gravel", "Dirt"]);
    assert_eq!(labels(&engine, "r2"), ["Gravel"]);
}

/// Scenario: the athlete edits the item on the phone after the computer's
/// write. Expected behaviour: the put back is refused and the later edit
/// stands, whatever the kind of write.
#[test]
fn a_put_back_never_overwrites_a_later_edit() {
    use crate::persistence::link::undo::PutBackRefusal;
    type Later = fn(&mut PersistentEngine);
    let cases: [(&str, &str, Later); 5] = [
        (
            "labels.rename",
            r#"{"from":"gravel","to":"dirt"}"#,
            |engine| {
                engine
                    .set_activity_labels(&["r2".into()], &["Mud".into()], &[])
                    .expect("a later label");
            },
        ),
        (
            "activity.setEdit",
            r#"{"activityId":"i1","edit":{}}"#,
            |engine| {
                engine
                    .set_activity_edit(
                        "i1",
                        &crate::persistence::activity_edits::ActivityEdit {
                            name: Some("Typed later".into()),
                            ..Default::default()
                        },
                    )
                    .expect("a later edit");
            },
        ),
        ("section.rename", r#"{"id":"s1","name":"Col"}"#, |engine| {
            engine
                .set_section_name("s1", Some("Typed later"))
                .expect("a later name");
        }),
        (
            "route.rename",
            r#"{"id":"g1","name":"Valley loop"}"#,
            |engine| {
                engine
                    .set_route_name("g1", Some("Typed later"))
                    .expect("a later name");
            },
        ),
        ("labels.remove", r#"{"label":"gravel"}"#, |engine| {
            engine
                .set_activity_labels(&["r1".into()], &["Gravel".into()], &[])
                .expect("the label typed again");
        }),
    ];
    for (method, params, later) in cases {
        let mut engine = engine_with_typed_text();
        send(&mut engine, method, params);
        let row = newest_row(&engine);
        later(&mut engine);
        let edited = typed_state(&engine);

        let done = put_back(&mut engine, row);

        assert_eq!(done.refused, Some(PutBackRefusal::ChangedSince), "{method}");
        assert_eq!(typed_state(&engine), edited, "{method}");
        assert!(logged(&engine)[0].can_put_back, "{method}");
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_row_is_put_back_once_and_an_unkept_or_missing_one_is_refused() {
    use crate::persistence::link::undo::PutBackRefusal;
    let mut engine = engine_with_typed_text();
    send(
        &mut engine,
        "route.rename",
        r#"{"id":"g1","name":"Valley loop"}"#,
    );
    let row = newest_row(&engine);
    assert_eq!(put_back(&mut engine, row).refused, None);
    assert_eq!(
        put_back(&mut engine, row).refused,
        Some(PutBackRefusal::AlreadyPutBack)
    );

    send(
        &mut engine,
        "section.setLift",
        r#"{"id":"s1","isLift":true}"#,
    );
    let unkept = newest_row(&engine);
    assert!(!logged(&engine)[0].can_put_back);
    assert_eq!(
        put_back(&mut engine, unkept).refused,
        Some(PutBackRefusal::NotKept)
    );
    assert_eq!(
        put_back(&mut engine, unkept + 100).refused,
        Some(PutBackRefusal::Gone)
    );
}

/// Expected behaviour: a write whose earlier state passes the cap is logged as
/// not kept, so a bulk change cannot grow the log without bound.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_earlier_state_past_the_cap_is_not_kept() {
    use crate::persistence::link::undo::{self, Earlier, MAX_UNDO_BYTES, Undo};
    let activities = (0..MAX_UNDO_BYTES / 20)
        .map(|n| crate::persistence::activity_labels::LabelsBefore {
            activity_id: format!("a{n}"),
            before: vec![("Gravel".into(), 1)],
            after: Vec::new(),
        })
        .collect();
    let stored = undo::stored(&Undo::Earlier(Earlier::Labels { activities }));
    assert!(stored.len() <= MAX_UNDO_BYTES);
    assert_eq!(undo::earlier_of(Some(&stored)), None);
    assert_eq!(
        serde_json::from_str::<Undo>(&stored).expect("an undo"),
        Undo::Irreversible(undo::TOO_LARGE.to_owned())
    );
}

#[test]
fn a_key_that_joined_another_is_answered_with_the_row_that_stays() {
    let engine = engine_with_rides();
    engine
        .db
        .execute(
            "INSERT INTO merged_rides (gone_key, kept_key) VALUES ('local-ab12', 'i1')",
            [],
        )
        .unwrap();

    let got = result_of(&engine, "activity.record", r#"{"id":"local-ab12"}"#);

    assert_eq!(got["record"]["id"], "i1");
}

use crate::persistence::job_registry::FfiJobControl;
use crate::persistence::job_runs::BackgroundJob;

/// Stores `count` activities that each owe a stream series, so the series download has work and
/// offers a pause.
fn engine_owing_streams(scope: &[&str], count: u32) -> PersistentEngine {
    let engine = engine_linked_with(scope);
    engine.db.execute_batch("BEGIN").unwrap();
    for i in 0..count {
        let id = format!("owed-{i}");
        engine
            .db
            .execute(
                "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng, start_date)
                 VALUES (?, 'Ride', 0, 0, 0, 0, strftime('%s', 'now') - 86400)",
                [&id],
            )
            .unwrap();
        engine
            .db
            .execute(
                "INSERT INTO gps_tracks (activity_id, track_data, point_count) VALUES (?, X'00', 10)",
                [&id],
            )
            .unwrap();
        engine
            .db
            .execute(
                "INSERT INTO activity_metrics
                     (activity_id, name, date, distance, moving_time, elapsed_time,
                      elevation_gain, sport_type)
                 VALUES (?, 'r', 0, 0, 600, 600, 0, 'Ride')",
                [&id],
            )
            .unwrap();
    }
    crate::persistence::streams::connect_intervals_holding_synced_rows(&engine.db);
    engine.db.execute_batch("COMMIT").unwrap();
    engine
}

const PAUSE_STREAMS: &str = r#"{"job":"streamBackfill","control":"pause"}"#;

fn command_on(engine: &PersistentEngine, ask: &str) -> Result<FfiLinkJobCommandAnswer, String> {
    job_command(
        &engine.db,
        serde_json::from_str(ask).expect("an ask is JSON"),
    )
}

/// Scenario: a linked page pauses the activity data download while nothing runs.
///
/// Expected behaviour: the hold the phone's own Pause stores is stored and the answer says it was
/// done. The line the phone's list of recent writes shows names the job and the command.
#[test]
fn pausing_the_activity_data_download_over_the_link_stores_the_phones_hold() {
    let engine = engine_owing_streams(&["read", "edit"], 3);
    assert!(!crate::net::stream_backfill::autostart_held(&engine.db).unwrap());

    let outcome = command_on(&engine, PAUSE_STREAMS).unwrap();

    assert!(outcome.done, "{outcome:?}");
    assert!(crate::net::stream_backfill::autostart_held(&engine.db).unwrap());
    assert_eq!(
        job_command_summary(BackgroundJob::StreamBackfill, FfiJobControl::Pause),
        "Downloading activity data: paused"
    );
}

#[test]
fn a_read_only_device_is_refused_a_job_command_and_nothing_is_held() {
    let mut engine = engine_owing_streams(&["read"], 3);
    let request = format!(r#"{{"id":1,"method":"jobs.command","params":{PAUSE_STREAMS}}}"#);

    let got = written(&mut engine, &request);

    assert_eq!(got["error"], "not permitted: this device has no edit scope");
    assert!(!crate::net::stream_backfill::autostart_held(&engine.db).unwrap());
    assert_eq!(writes_logged(&engine), 0);
}

#[test]
fn a_job_command_the_row_does_not_offer_answers_the_reason_and_holds_nothing() {
    let engine = engine_owing_streams(&["read", "edit"], 3);

    let outcome = command_on(&engine, r#"{"job":"passRecount","control":"pause"}"#).unwrap();

    assert_eq!(
        serde_json::to_value(outcome).unwrap(),
        json!({ "done": false, "reason": "notStoppable" })
    );
}

#[test]
fn a_job_command_naming_a_job_the_engine_does_not_run_is_refused() {
    let engine = engine_owing_streams(&["read", "edit"], 0);

    let refusal = command_on(&engine, r#"{"job":"notAJob","control":"pause"}"#).unwrap_err();

    assert!(refusal.contains("notAJob"), "{refusal}");
}
