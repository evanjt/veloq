//! Each method answers what the app's own read answers.

use super::*;
use crate::persistence::PersistentEngine;
use crate::persistence::library_export::{MAX_NARROWING_KEYS, RideNarrowing};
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

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_feed_page_is_the_feed_read_itself() {
    let engine = engine_with_rides();
    let got = reply(
        &engine,
        r#"{"id":7,"method":"feed.page","params":{"limit":1}}"#,
    );

    let query = crate::FfiActivityBodiesQuery {
        filters: Default::default(),
        oldest_ts: None,
        newest_ts: None,
        needle: String::new(),
        sport_families: Vec::new(),
        offset: 0,
        limit: Some(1),
        min_distance: None,
        max_distance: None,
        min_moving_time: None,
        max_moving_time: None,
        sort: None,
    };
    let page =
        crate::persistence::activities::pooled::feed_card_page(&engine.db, &query).expect("page");
    assert_eq!(got["id"], 7);
    let mut read = got["result"].clone();
    read.as_object_mut().unwrap().remove("previews");
    read.as_object_mut().unwrap().remove("familyCounts");
    assert_eq!(read, serde_json::to_value(&page).unwrap());
    assert_eq!(got["result"]["matchedCount"], 2);
    assert_eq!(got["result"]["hasMore"], true);
    assert_eq!(got["result"]["cards"][0]["id"], "i2");
}

fn engine_with_distances() -> PersistentEngine {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    let body = |id: &str, distance: f64, name: &str| {
        format!(
            r#"{{"id":"{id}","type":"Ride","name":"{name}","distance":{distance},"moving_time":{},"total_elevation_gain":{},"icu_training_load":{},"stream_types":["latlng"]}}"#,
            distance / 10.0,
            distance / 100.0,
            distance / 1000.0
        )
    };
    engine
        .upsert_activity_bodies_with_metrics(&[
            ("a".into(), 1_700_000_000, body("a", 120_000.0, "Long one")),
            ("b".into(), 1_700_100_000, body("b", 30_000.0, "Short one")),
            ("c".into(), 1_700_200_000, body("c", 60_000.0, "Middle one")),
        ])
        .expect("bodies");
    engine
}

/// Scenario: the longest activity is the oldest, and the shortest is not the
/// newest.
///
/// Expected behaviour: a sort orders the whole match before the page is cut,
/// in either direction, and a lean ask answers the nine-field row.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_feed_page_sorts_the_whole_match_before_it_is_cut() {
    let engine = engine_with_distances();
    let ask = |params: &str| {
        reply(
            &engine,
            &format!(r#"{{"id":1,"method":"feed.page","params":{params}}}"#),
        )
    };
    let longest = ask(r#"{"limit":1,"sort":{"key":"distance","descending":true}}"#);
    assert_eq!(longest["result"]["cards"][0]["id"], "a");
    assert_eq!(longest["result"]["matchedCount"], 3);
    assert_eq!(longest["result"]["hasMore"], true);
    let shortest = ask(r#"{"limit":1,"sort":{"key":"distance","descending":false}}"#);
    assert_eq!(shortest["result"]["cards"][0]["id"], "b");
    let unsorted = ask(r#"{"limit":1}"#);
    assert_eq!(unsorted["result"]["cards"][0]["id"], "c");
    let second = ask(r#"{"limit":1,"offset":1,"sort":{"key":"distance","descending":true}}"#);
    assert_eq!(second["result"]["cards"][0]["id"], "c");
    let by_name = ask(r#"{"limit":1,"sort":{"key":"name","descending":false}}"#);
    assert_eq!(by_name["result"]["cards"][0]["id"], "a");
    let by_load = ask(r#"{"limit":1,"sort":{"key":"trainingLoad","descending":true}}"#);
    assert_eq!(by_load["result"]["cards"][0]["id"], "a");
    let by_date = ask(r#"{"limit":1,"sort":{"key":"date","descending":false}}"#);
    assert_eq!(by_date["result"]["cards"][0]["id"], "a");

    let lean = ask(r#"{"limit":1,"lean":true,"sort":{"key":"distance","descending":true}}"#);
    let row = lean["result"]["rows"][0].as_object().expect("row");
    let mut fields: Vec<&str> = row.keys().map(String::as_str).collect();
    fields.sort_unstable();
    assert_eq!(
        fields,
        [
            "averageSpeed",
            "cadence",
            "cadenceUnit",
            "deviceName",
            "distance",
            "effort",
            "elapsedTime",
            "elevationGain",
            "feel",
            "hasTrack",
            "id",
            "intensity",
            "maxHr",
            "maxPower",
            "maxSpeed",
            "movingTime",
            "name",
            "normalisedPower",
            "sportType",
            "startDateLocal",
            "trainingLoad"
        ]
    );
    assert_eq!(row["id"], "a");
    assert_eq!(row["hasTrack"], true);
    assert_eq!(lean["result"]["cards"], json!([]));
    assert_eq!(lean["result"]["matchedCount"], 3);
}

/// Scenario: a page holding an outdoor ride with a stored track and an
/// indoor ride with none.
///
/// Expected behaviour: the page carries the phone card's preview line for the
/// ride and none for the indoor one.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_feed_page_carries_each_gps_cards_preview_line() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    engine
        .upsert_activity_bodies(&[
            (
                "out".into(),
                1_737_040_000,
                r#"{"id":"out","type":"Ride","name":"Outdoor","stream_types":["latlng","time"]}"#
                    .into(),
            ),
            (
                "in".into(),
                1_736_940_000,
                r#"{"id":"in","type":"VirtualRide","name":"Indoor","stream_types":["watts"]}"#
                    .into(),
            ),
        ])
        .expect("bodies");
    let points: Vec<crate::GpsPoint> = (0..120)
        .map(|i| crate::GpsPoint::new(46.5 + f64::from(i) * 0.0004, 6.6 + f64::from(i) * 0.0002))
        .collect();
    engine
        .add_activity("out".into(), points, "Ride".into())
        .expect("track");

    let got = reply(
        &engine,
        r#"{"id":9,"method":"feed.page","params":{"limit":10}}"#,
    );

    let phone = crate::persistence::screens::pooled::preview_track(&engine.db, "out")
        .expect("the phone's preview");
    let previews = got["result"]["previews"].as_array().expect("previews");
    assert_eq!(previews.len(), 1);
    assert_eq!(previews[0], serde_json::to_value(&phone).unwrap());
}

/// Scenario: the site's activities table marks the rows hidden from the
/// heatmap, and one ride is hidden.
///
/// Expected behaviour: the page's card for that ride reads `heatmapHidden`
/// true on the wire and the other card reads false.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_feed_page_marks_the_cards_hidden_from_the_heatmap() {
    let mut engine = engine_with_rides();
    engine.set_heatmap_hidden("i1", true).expect("hide");
    let got = reply(
        &engine,
        r#"{"id":3,"method":"feed.page","params":{"limit":10}}"#,
    );
    let cards = got["result"]["cards"].as_array().expect("cards");
    let hidden: Vec<(&str, bool)> = cards
        .iter()
        .map(|c| {
            (
                c["id"].as_str().unwrap(),
                c["heatmapHidden"].as_bool().unwrap(),
            )
        })
        .collect();
    assert_eq!(hidden, vec![("i2", false), ("i1", true)]);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_page_larger_than_the_cap_is_cut_to_it() {
    let engine = engine_with_rides();
    let got = reply(
        &engine,
        &format!(
            r#"{{"id":1,"method":"feed.page","params":{{"limit":{}}}}}"#,
            MAX_PAGE * 10
        ),
    );
    assert_eq!(got["result"]["cards"].as_array().unwrap().len(), 2);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_summary_is_the_detail_read_summary() {
    let engine = engine_with_rides();
    let got = reply(
        &engine,
        r#"{"id":2,"method":"activity.summary","params":{"id":"i1"}}"#,
    );
    let detail = crate::persistence::screens::pooled::activity_detail_data(&engine.db, "i1", 1);
    assert_eq!(
        got["result"],
        serde_json::to_value(&detail.summary).unwrap()
    );
    assert_eq!(got["result"]["movingTime"], 3600.0);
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

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_unknown_method_is_an_error_not_a_panic() {
    let engine = engine_with_rides();
    let got = reply(&engine, r#"{"id":3,"method":"activities.delete"}"#);
    assert_eq!(got["id"], 3);
    assert_eq!(got["error"], "unknown method: activities.delete");
    assert!(got.get("result").is_none());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn bad_params_and_malformed_requests_are_errors() {
    let engine = engine_with_rides();
    let got = reply(
        &engine,
        r#"{"id":4,"method":"activity.summary","params":{}}"#,
    );
    assert!(got["error"].as_str().unwrap().starts_with("bad params"));
    let got = reply(&engine, "not json");
    assert_eq!(got["id"], Value::Null);
    assert_eq!(got["error"], "malformed request");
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
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_rename_with_bad_params_is_refused() {
    let mut engine = engine_with_a_section();
    let got = written(
        &mut engine,
        r#"{"id":1,"method":"section.rename","params":{"id":"s_a"}}"#,
    );
    assert!(got["error"].as_str().unwrap().starts_with("bad params"));
    assert_eq!(name_of(&engine, "s_a").as_deref(), Some("Climb 1"));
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
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_empty_library_lists_no_names() {
    let engine = engine_with_a_section();
    assert_eq!(
        result_of(&engine, "sections.names", "{}"),
        json!({ "names": [] })
    );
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
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_name_that_is_not_there_is_refused_and_nothing_is_logged() {
    let mut engine = engine_linked_with(&["read", "edit", "delete"]);
    written(&mut engine, &rename_request(1, "s_a", "Col"));
    let intent = named_intent(&engine);
    written(&mut engine, &remove_name_request(2, &intent));
    let logged_before = writes_logged(&engine);

    let second = written(&mut engine, &remove_name_request(3, &intent));
    assert_eq!(second["error"], format!("Name not found: {intent}"));
    let unknown = written(&mut engine, &remove_name_request(4, "ni_never"));
    assert_eq!(unknown["error"], "Name not found: ni_never");
    assert_eq!(writes_logged(&engine), logged_before);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_read_only_device_is_refused_a_name_removal() {
    let mut engine = engine_linked_with(&["read"]);
    engine
        .set_section_name("s_a", Some("Col"))
        .expect("the name is set");
    let intent = named_intent(&engine);
    let got = written(&mut engine, &remove_name_request(1, &intent));
    assert_eq!(
        got["error"],
        "not permitted: this device has no delete scope"
    );
    assert_eq!(
        result_of(&engine, "sections.names", "{}")["names"][0]["name"],
        "Col"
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
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_rename_over_the_link_is_logged_under_the_browser_that_made_it() {
    let mut engine = engine_with_a_section();
    written(&mut engine, &rename_request(1, "s_a", "Col"));

    let rows = logged(&engine);
    assert_eq!(rows.len(), 1);
    let device =
        crate::persistence::linked_devices::list(&engine.db, &[], crate::remote::service::now())
            .unwrap()[0]
            .id
            .clone();
    assert_eq!(rows[0].device_id, device);
    assert_eq!(rows[0].method, "section.rename");
    assert_eq!(rows[0].target_id, "s_a");
    assert_eq!(rows[0].summary, "Renamed section Climb 1 to Col");
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn clearing_a_name_is_logged_as_a_clear() {
    let mut engine = engine_with_a_section();
    written(&mut engine, &rename_request(1, "s_a", ""));
    assert_eq!(
        logged(&engine)[0].summary,
        "Cleared the name of section Climb 1"
    );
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
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_log_keeps_the_last_two_hundred_writes() {
    let mut engine = engine_with_a_section();
    for k in 0..201 {
        written(&mut engine, &rename_request(k, "s_a", &format!("Name {k}")));
    }
    let rows = logged(&engine);
    assert_eq!(rows.len(), 200);
    assert_eq!(rows[0].summary, "Renamed section Name 199 to Name 200");
    assert!(rows.iter().all(|row| !row.summary.ends_with("to Name 0")));
}

#[test]
fn unlinking_a_browser_removes_its_log() {
    let mut engine = engine_with_a_section();
    written(&mut engine, &rename_request(1, "s_a", "Col"));
    let device =
        crate::persistence::linked_devices::list(&engine.db, &[], crate::remote::service::now())
            .unwrap()[0]
            .id
            .clone();
    crate::persistence::linked_devices::remove(&engine.db, &device).unwrap();
    let left: i64 = engine
        .db
        .query_row("SELECT COUNT(*) FROM remote_writes", [], |row| row.get(0))
        .unwrap();
    assert_eq!(left, 0);
}

#[test]
fn a_write_from_an_unlinked_peer_is_logged_nowhere() {
    let mut engine = engine_with_a_section();
    let reply = answer_write(
        &mut engine,
        "sha-256 FF:FF",
        &rename_request(1, "s_a", "Col"),
    )
    .reply;
    assert!(reply.contains("result"));
    assert_eq!(writes_logged(&engine), 0);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_rename_announces_the_sections_that_moved_once_and_a_refusal_announces_nothing() {
    use crate::observer::{recorder::Recorder, set_observer};
    let _serial = crate::test_globals::serial_global_state();
    let recorder = Recorder::new();
    set_observer(Some(recorder.clone()));

    let mut engine = engine_with_a_section();
    for request in [
        rename_request(1, "s_a", "Col"),
        rename_request(2, "s_b", "Col"),
        r#"{"id":3,"method":"nope"}"#.to_owned(),
    ] {
        answer_write(&mut engine, BROWSER, &request).announce();
    }
    let events = recorder.events();
    set_observer(None);

    assert_eq!(events, ["remote_wrote:sections"]);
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
            "detection.setEnabled",
            "detection.setStrictness",
            "detection.setSectionConfig",
            "detection.previewStart",
            "detection.previewCancel",
            "settings.set",
            "calendar.fetchWindow",
            "settings.setThreshold",
            "settings.setZones",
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
            r#"{"currentStart":0,"currentEnd":1737050000,"prevStart":0,"prevEnd":0,"chronicStart":0,"todayStart":1737000000,"includeSections":true,"rankedLimit":50,"historyLimit":20,"activeWindowDays":90,"efficiencyPerSport":5,"efficiencyMinHrChangeBpm":1,"efficiencyLimit":2,"efficiencyMinEfforts":1,"strengthMonth":{"startTs":1734630000,"endTs":1737050000},"strengthWeeks":[],"wellnessOldest":"2025-01-01","wellnessNewest":"2025-01-31","hrvWindowDays":7,"sectionChangeWindowDays":14,"staleThresholdDays":30,"staleMinGainPercent":3.0,"staleMaxOpportunities":3,"staleMinTraversals":1,"recentPrWindowDays":7,"recentPrMinOutings":3}"#
        }
        "insights.plannedEvents" => r#"{"oldestTs":0,"newestTs":86400}"#,
        "insights.workoutSections" => r#"{"sportType":"Ride","limit":5}"#,
        "calendar.fetchWindow" => r#"{"oldest":"2026-06-01","newest":"2026-06-30"}"#,
        "calendar.screen" => {
            r#"{"oldest":"2026-06-01","newest":"2026-06-30","nowWallSeconds":1780000000,"grain":"days"}"#
        }
        "settings.get" => r#"{"keys":["veloq-unit-preference"]}"#,
        "settings.set" => r#"{"key":"veloq-theme-preference","value":"dark"}"#,
        "settings.setThreshold" => r#"{"sport":"Ride","field":"ftp","value":250.0}"#,
        "settings.setZones" => r#"{"sport":"Ride","kind":"power","upper":[55.0,75.0,999.0]}"#,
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
        | "export.strengthJson"
        | "export.strengthCsv" => r#"{"id":"i1"}"#,
        "export.estimate" => r#"{"form":"decrypted"}"#,
        "export.routeGpx" | "export.routeFit" => r#"{"id":"g1","sport":"Ride"}"#,
        "export.sectionGpx" | "export.sectionFit" => r#"{"id":"s1","sport":"Ride"}"#,
        "geo.route" | "geo.routeLatest" | "geo.routeAttempts" => r#"{"groupId":"g1"}"#,
        "geo.section" | "geo.sectionPasses" => r#"{"sectionId":"s1"}"#,
        "geo.sectionVersion" => r#"{"sectionId":"s1","version":1}"#,
        "nearby.places" => r#"{"latitude":46.0,"longitude":7.0,"sport":"Ride"}"#,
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
        "fitness.hrCurve" => r#"{"sport":"Ride","days":42}"#,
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
        "route.detail" | "route.attempts" => r#"{"id":"g1"}"#,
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

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn hello_names_the_protocol_the_app_and_every_method() {
    let engine = engine_with_rides();
    let got = reply(
        &engine,
        r#"{"id":9,"method":"link.hello","params":{"protocol":3,"page":"test page"}}"#,
    );
    assert_eq!(got["id"], 9);
    assert_eq!(got["result"]["protocol"], 3);
    assert_eq!(got["result"]["app"], env!("CARGO_PKG_VERSION"));
    let listed: Vec<&str> = got["result"]["methods"]
        .as_array()
        .expect("a method list")
        .iter()
        .map(|name| name.as_str().expect("a name"))
        .collect();
    let table: Vec<&str> = METHODS.iter().map(|method| method.name).collect();
    assert_eq!(listed, table);
    assert!(listed.contains(&"feed.page"));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn hello_carries_the_phones_name_only_when_it_has_one() {
    let named =
        serde_json::to_value(hello_answer("  Pixel 8 ", PROTOCOL_VERSION, &[])).expect("json");
    assert_eq!(named["device"], "Pixel 8");
    for blank in ["", "   "] {
        let unnamed =
            serde_json::to_value(hello_answer(blank, PROTOCOL_VERSION, &[])).expect("json");
        assert!(unnamed.get("device").is_none(), "{unnamed}");
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn hello_names_the_direct_listener_only_while_one_is_open() {
    let open = serde_json::to_value(hello_answer(
        "",
        PROTOCOL_VERSION,
        &[
            "192.0.2.7:29171".parse().unwrap(),
            "203.0.113.4:29171".parse().unwrap(),
        ],
    ))
    .expect("json");
    assert_eq!(open["direct"]["address"], "192.0.2.7");
    assert_eq!(open["direct"]["port"], 29171);
    assert_eq!(
        open["directOthers"],
        json!([{ "address": "203.0.113.4", "port": 29171 }])
    );
    let closed = serde_json::to_value(hello_answer("", PROTOCOL_VERSION, &[])).expect("json");
    assert!(closed.get("direct").is_none(), "{closed}");
    assert_eq!(closed["directOthers"], json!([]));
}

#[test]
fn hello_from_a_page_on_a_newer_protocol_alone_is_refused_with_the_phones_range() {
    let got =
        refused(r#"{"id":1,"method":"link.hello","params":{"protocol":5,"page":"newer page"}}"#);
    assert_eq!(got["error"], VERSION);
    assert_eq!(got["minProtocol"], MIN_PROTOCOL_VERSION);
    assert_eq!(got["maxProtocol"], PROTOCOL_VERSION);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn hello_from_a_page_that_speaks_a_range_answers_the_highest_common_version() {
    let engine = engine_with_rides();
    let got = reply(
        &engine,
        r#"{"id":1,"method":"link.hello","params":{"protocol":4,"minProtocol":2,"page":"p"}}"#,
    );
    assert_eq!(got["result"]["protocol"], 4);
    assert_eq!(got["result"]["minProtocol"], MIN_PROTOCOL_VERSION);
    assert_eq!(got["result"]["maxProtocol"], PROTOCOL_VERSION);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn hello_from_a_page_built_for_the_previous_version_alone_answers_that_version() {
    let engine = engine_with_rides();
    let got = reply(
        &engine,
        r#"{"id":1,"method":"link.hello","params":{"protocol":2,"page":"older page"}}"#,
    );
    assert_eq!(got["result"]["protocol"], 2);
    let listed = got["result"]["methods"].as_array().expect("a method list");
    assert_eq!(listed.len(), METHODS.len());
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
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_hello_whose_range_meets_this_builds_is_not_refused() {
    for params in [
        r#"{"protocol":2,"page":"p"}"#,
        r#"{"protocol":3,"page":"p"}"#,
        r#"{"protocol":3,"minProtocol":2,"page":"p"}"#,
        r#"{"protocol":9,"minProtocol":2,"page":"p"}"#,
    ] {
        let request = format!(r#"{{"id":1,"method":"link.hello","params":{params}}}"#);
        assert!(refusal(&request).is_none(), "{params}");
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

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_request_with_no_protocol_is_answered_in_the_oldest_format() {
    assert_eq!(
        wire_of(r#"{"id":1,"method":"feed.page"}"#),
        MIN_PROTOCOL_VERSION
    );
    assert_eq!(wire_of("not json"), MIN_PROTOCOL_VERSION);
    assert_eq!(wire_of(r#"{"id":1,"protocol":3}"#), 3);
    assert_eq!(wire_of(r#"{"id":1,"protocol":2}"#), 2);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_previous_version_gets_each_reply_as_one_text_message() {
    let reply = format!(r#"{{"id":4,"result":"{}"}}"#, "x".repeat(3 * FRAME_BYTES));
    let sent = messages(&reply, 2);
    assert_eq!(sent.len(), 1);
    assert!(!sent[0].binary, "the previous format is text");
    assert_eq!(sent[0].bytes, reply.as_bytes());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_current_version_gets_binary_frames() {
    let sent = messages(r#"{"id":4,"result":1}"#, PROTOCOL_VERSION);
    assert_eq!(sent.len(), 1);
    assert!(sent[0].binary);
    assert_eq!(sent[0].bytes[0], FRAME_VERSION);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn every_listed_method_answers_a_well_formed_ask() {
    let mut engine = engine_with_a_route_and_a_section();
    crate::persistence::linked_devices::add(&engine.db, "Laptop", BROWSER, None, 1_700_000_000)
        .expect("link the browser that reads");
    let reader = Caller {
        browser: BROWSER,
        ..Caller::default()
    };
    let cut = create_a_section(&mut engine, 5, 30);
    engine
        .save_strength_draft(None, "Seed", Vec::new(), Vec::new(), 1)
        .expect("a saved workout for the download ask");
    saved_id(
        &mut engine,
        r#"{"id":"saved-1","name":"Seed","exercises":[{"category":7,"sets":[{"reps":8}]}],"groups":[]}"#,
    );
    let mut sections = engine_with_a_route_and_a_section();
    add_a_second_section(&engine);
    add_a_second_section(&sections);
    sections.reload_groups_from_db();
    let retired = retire_a_section(&mut sections);
    let made = create_a_section(&mut sections, 5, 30);
    crate::persistence::linked_devices::add(
        &sections.db,
        "Laptop",
        BROWSER,
        None,
        crate::remote::service::now(),
    )
    .expect("link the browser");
    sections
        .save_strength_draft(None, "Seed", Vec::new(), Vec::new(), 1)
        .expect("a saved workout for the rename and delete asks");
    sections
        .start_live_strength_session(
            &crate::persistence::strength_live::StartFrom::Blank,
            1_700_000_000,
        )
        .expect("a live session for the live edit ask");
    sections
        .store_exercise_sets("watch-1", &[a_set(0, 40.0)])
        .expect("a watch session for the correction asks");
    sections
        .set_section_name("s1", Some("Col"))
        .expect("a name for the remove-name ask");
    let named = named_intent(&sections);
    let kept_view = crate::persistence::saved_views::save(&sections.db, "Seed", "#/seed", 1)
        .expect("a saved view for the rename, reorder and remove asks")
        .view
        .id;
    for method in METHODS {
        if phone_kind(method.name).is_some() {
            // Held for the app, which answers it; `phone_ask` tests drive them.
            continue;
        }
        if is_spool(method.name) {
            // Answered without the engine; `service.rs` drives them through the gate.
            continue;
        }
        if is_link(method.name) {
            // Answered for the asking browser; `service.rs` drives it through the gate.
            continue;
        }
        if method.name == "detection.groupingPreview" {
            // Runs over the process-wide engine; `detection_preview` drives it.
            continue;
        }
        if method.name == "activity.readyMany" {
            // Fetching starts a job on the process-wide session, which this library has none of:
            // it is refused for want of an account, as a well-formed ask must be.
            let request = format!(
                r#"{{"id":5,"method":"{}","params":{}}}"#,
                method.name,
                sample_params(method.name)
            );
            let got = written(&mut sections, &request);
            assert_eq!(got["error"], "no account is signed in", "{got}");
            assert_eq!(got["id"], 5);
            continue;
        }
        let params = if method.name == "section.restore" {
            format!(r#"{{"id":"{retired}"}}"#)
        } else if method.name == "section.removeName" {
            format!(r#"{{"intentId":"{named}"}}"#)
        } else if method.name == "section.delete" {
            format!(r#"{{"id":"{made}"}}"#)
        } else if method.name == "section.extensionTrack" {
            format!(r#"{{"id":"{cut}"}}"#)
        } else if method.name == "views.rename" || method.name == "views.remove" {
            let name = r#","name":"Year""#;
            let name = if method.name == "views.rename" {
                name
            } else {
                ""
            };
            format!(r#"{{"id":"{kept_view}"{name}}}"#)
        } else if method.name == "views.reorder" {
            let ids: Vec<String> = crate::persistence::saved_views::list(&sections.db)
                .expect("the views")
                .into_iter()
                .map(|view| view.id)
                .collect();
            json!({ "ids": ids }).to_string()
        } else {
            sample_params(method.name).to_owned()
        };
        let request = format!(r#"{{"id":5,"method":"{}","params":{params}}}"#, method.name);
        let got = if method.is_write() {
            written(&mut sections, &request)
        } else {
            reply_from(&engine, &reader, &request)
        };
        assert!(
            got.get("result").is_some(),
            "{} answered {got}",
            method.name
        );
        assert_eq!(got["id"], 5);
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn method_names_are_unique() {
    let mut names: Vec<&str> = METHODS.iter().map(|method| method.name).collect();
    names.sort_unstable();
    let count = names.len();
    names.dedup();
    assert_eq!(names.len(), count);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_page_schema_input_is_the_rendered_table() {
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../../../web/connect/methods.json"
    );
    let rendered = methods_json();
    let kept = std::fs::read_to_string(path).unwrap_or_default();
    assert!(
        kept == rendered,
        "web/connect/methods.json is out of date with METHODS; it should read:\n{rendered}"
    );
}

/// The command lists and calls methods from its own built-in copy of the table,
/// so a row or a right that differs is one a computer cannot reach.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_command_line_holds_every_method_and_the_right_it_needs() {
    let held: Vec<(&str, &str, bool)> = veloq_cli::methods::METHODS
        .iter()
        .map(|method| (method.name.as_str(), method.scope.as_str(), method.write))
        .collect();
    let answered: Vec<(&str, &str, bool)> = METHODS
        .iter()
        .map(|method| (method.name, method.scope.word(), method.is_write()))
        .collect();
    assert_eq!(held, answered);
    for method in METHODS {
        assert!(
            veloq_cli::methods::find(method.name).is_some(),
            "{}",
            method.name
        );
    }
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
const CATALOGUE_COLUMNS: &[&str] = &["doc", "scope", "reads", "item", "clock", "hold"];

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

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_wire_pins_are_in_version_order() {
    for pair in WIRE_PINS.windows(2) {
        assert!(pair[0].0 < pair[1].0, "pins out of order: {pair:?}");
    }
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
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_small_reply_is_one_plain_last_frame() {
    let reply = json!({ "id": 3, "result": "short" }).to_string();
    let cut = frames(&reply);
    assert_eq!(cut.len(), 1);
    assert_eq!(cut[0][1], FRAME_LAST);
    assert_eq!(joined(&cut), (3, reply));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_reply_over_the_gzip_threshold_travels_gzipped_and_smaller() {
    let reply = json!({ "id": 4, "result": "0123456789".repeat(1000) }).to_string();
    assert!(reply.len() > GZIP_OVER);
    let cut = frames(&reply);
    assert_eq!(cut[0][1] & FRAME_GZIP, FRAME_GZIP);
    let wire: usize = cut.iter().map(|f| f.len() - FRAME_HEADER_BYTES).sum();
    assert!(wire < reply.len());
    assert_eq!(joined(&cut), (4, reply));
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

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_reply_with_no_numeric_id_travels_under_id_zero() {
    let reply = json!({ "id": null, "error": "malformed request" }).to_string();
    assert_eq!(joined(&frames(&reply)), (0, reply));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_empty_reply_is_one_empty_last_frame() {
    let cut = frames("");
    assert_eq!(cut.len(), 1);
    assert_eq!(cut[0].len(), FRAME_HEADER_BYTES);
    assert_eq!(cut[0][1], FRAME_LAST);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_feed_page_narrows_by_sport_family_and_window() {
    let engine = engine_with_rides();
    let got = reply(
        &engine,
        r#"{"id":10,"method":"feed.page","params":{"sportFamilies":["run"]}}"#,
    );
    let cards = got["result"]["cards"].as_array().unwrap();
    assert_eq!(cards.len(), 1);
    assert_eq!(cards[0]["id"], "i2");
    assert_eq!(got["result"]["matchedCount"], 1);

    let got = reply(
        &engine,
        r#"{"id":11,"method":"feed.page","params":{"oldestTs":1737000000,"newestTs":1737100000}}"#,
    );
    let cards = got["result"]["cards"].as_array().unwrap();
    assert_eq!(cards.len(), 1);
    assert_eq!(cards[0]["id"], "i2");
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_feed_page_counts_each_family_under_the_search_and_window_but_not_the_family_chips() {
    let engine = engine_with_rides();
    let counts = |params: &str| {
        let got = reply(
            &engine,
            &format!(r#"{{"id":20,"method":"feed.page","params":{params}}}"#),
        );
        got["result"]["familyCounts"].clone()
    };
    assert_eq!(
        counts("{}"),
        json!([{"family": "ride", "count": 1}, {"family": "run", "count": 1}])
    );
    assert_eq!(
        counts(r#"{"sportFamilies":["run"]}"#),
        json!([{"family": "ride", "count": 1}, {"family": "run", "count": 1}])
    );
    assert_eq!(
        counts(r#"{"needle":"track"}"#),
        json!([{"family": "run", "count": 1}])
    );
    assert_eq!(
        counts(r#"{"oldestTs":1737000000,"newestTs":1737100000}"#),
        json!([{"family": "run", "count": 1}])
    );
    assert_eq!(counts(r#"{"needle":"nothing matches this"}"#), json!([]));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_summary_card_is_the_summary_card_read_itself() {
    let engine = engine_with_rides();
    let now = 1_737_050_000.0_f64;
    let got = reply(
        &engine,
        &format!(r#"{{"id":12,"method":"feed.summary","params":{{"nowWallSeconds":{now}}}}}"#),
    );
    let (cs, ce, ps, pe) = crate::clock::week_bounds(now as i64);
    let card = crate::persistence::screens::pooled::summary_card(&engine.db, cs, ce, ps, pe);
    assert_eq!(got["result"], serde_json::to_value(&card).unwrap());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_sparklines_are_the_sparklines_read_itself() {
    let engine = engine_with_rides();
    let got = reply(
        &engine,
        r#"{"id":13,"method":"feed.sparklines","params":{"days":30}}"#,
    );
    let lines = crate::persistence::wellness::pooled::sparklines_to(
        &engine.db,
        30,
        &crate::persistence::wellness::today_iso(),
    )
    .expect("sparklines");
    assert_eq!(got["result"], serde_json::to_value(&lines).unwrap());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_highlights_are_the_highlight_bundle_of_the_cards_asked() {
    let engine = engine_with_rides();
    let got = reply(
        &engine,
        r#"{"id":14,"method":"feed.highlights","params":{"ids":["i1","i2"]}}"#,
    );
    let ids = vec!["i1".to_string(), "i2".to_string()];
    let bundle = crate::objects::activities::highlights_bundle(&engine.db, &ids);
    assert_eq!(got["result"], serde_json::to_value(&bundle).unwrap());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn highlights_for_more_ids_than_a_page_are_cut_to_a_page() {
    let engine = engine_with_rides();
    let ids: Vec<String> = (0..MAX_PAGE * 2).map(|n| format!("x{n}")).collect();
    let capped: Vec<String> = ids[..MAX_PAGE as usize].to_vec();
    let got = reply(
        &engine,
        &json!({"id":15,"method":"feed.highlights","params":{"ids":ids}}).to_string(),
    );
    let bundle = crate::objects::activities::highlights_bundle(&engine.db, &capped);
    assert_eq!(got["result"], serde_json::to_value(&bundle).unwrap());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_totals_answer_the_totals_read_for_the_ids_and_refuse_too_many() {
    let engine = engine_with_rides();
    let got = reply(
        &engine,
        r#"{"id":16,"method":"feed.totals","params":{"ids":["i1","i2"]}}"#,
    );
    let ids = vec!["i1".to_string(), "i2".to_string()];
    let totals = crate::persistence::activities::pooled::feed_totals(
        &engine.db,
        crate::persistence::activities::pooled::TotalsOf::Ids(&ids),
    )
    .unwrap();
    assert_eq!(got["result"], serde_json::to_value(totals).unwrap());

    let many: Vec<String> = (0..=MAX_TOTAL_IDS).map(|n| format!("x{n}")).collect();
    let refused = reply(
        &engine,
        &json!({"id":17,"method":"feed.totals","params":{"ids":many}}).to_string(),
    );
    assert!(refused.get("error").is_some(), "{refused}");
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_routes_screen_answers_the_routes_read_for_the_same_query() {
    let engine = engine_with_a_section();
    let got = reply(
        &engine,
        r#"{"id":3,"method":"routes.screen","params":{"sectionSort":"name","sectionSearch":"climb","sectionLimit":1,"sectionFilters":{"hideCustom":false,"hideAuto":false,"hideDisabled":false,"hideUnaccepted":false}}}"#,
    );
    let query = crate::FfiRoutesScreenQuery {
        section_sort: crate::FfiSectionSort::Name,
        section_search: "climb".into(),
        section_limit: 1,
        ..Default::default()
    };
    let read = crate::persistence::pooled_routes_screen_data(&engine.db, query);
    assert_eq!(got["result"], serde_json::to_value(&read).unwrap());
    assert_eq!(got["result"]["sections"].as_array().unwrap().len(), 1);
    assert!(got["result"]["filteredSectionCount"].as_u64().unwrap() >= 2);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_empty_routes_ask_reads_the_screens_defaults() {
    let engine = engine_with_a_section();
    let got = reply(&engine, r#"{"id":3,"method":"routes.screen","params":{}}"#);
    let read = crate::persistence::pooled_routes_screen_data(&engine.db, Default::default());
    assert_eq!(got["result"], serde_json::to_value(&read).unwrap());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_section_detail_is_the_section_detail_read_with_its_history_and_versions() {
    let engine = engine_with_a_section();
    let got = reply(
        &engine,
        r#"{"id":4,"method":"section.detail","params":{"id":"s_a"}}"#,
    );
    let read = crate::persistence::screens::pooled::section_detail_data(&engine.db, "s_a");
    assert_eq!(got["result"], as_link_answer(&read));
    assert!(got["result"].get("history").is_some());
    assert!(got["result"].get("geometryVersions").is_some());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_route_detail_is_the_route_detail_read() {
    let engine = engine_with_a_route_and_a_section();
    let got = reply(
        &engine,
        r#"{"id":5,"method":"route.detail","params":{"id":"g1"}}"#,
    );
    let read = crate::persistence::screens::pooled::route_detail_data(&engine.db, "g1");
    assert_eq!(got["result"], as_link_answer(&read));
}

/// `scripts/generate-link-schema.mjs` writes these enums by hand, as serde
/// writes them; this is the other half of that pin.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_empty_reasons_are_written_as_the_page_schema_says() {
    use crate::{FfiCatalogueEmptyReason as Reason, FfiDetectionHold as Hold};
    let json = |reason: &Reason| serde_json::to_value(reason).unwrap();
    assert_eq!(json(&Reason::NoGpsActivities), "noGpsActivities");
    assert_eq!(
        json(&Reason::NotYetRun { awaiting: 3 }),
        serde_json::json!({ "notYetRun": { "awaiting": 3 } })
    );
    assert_eq!(
        json(&Reason::Running {
            phase: "analyzing".into(),
            percent: 40
        }),
        serde_json::json!({ "running": { "phase": "analyzing", "percent": 40 } })
    );
    assert_eq!(
        json(&Reason::NoneFound { min_activities: 2 }),
        serde_json::json!({ "noneFound": { "minActivities": 2 } })
    );
    assert_eq!(
        json(&Reason::Held {
            hold: Hold::ElevationWaiting { remaining: 4 }
        }),
        serde_json::json!({ "held": { "hold": { "elevationWaiting": { "remaining": 4 } } } })
    );
    for (hold, name) in [
        (Hold::ElevationPaused, "elevationPaused"),
        (Hold::ElevationRunning, "elevationRunning"),
        (Hold::Cutover, "cutover"),
    ] {
        assert_eq!(serde_json::to_value(&hold).unwrap(), name);
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_message_is_a_cancel_an_ask_or_nothing_to_answer() {
    assert_eq!(
        incoming(r#"{"method":"cancel","params":{"id":7}}"#),
        Incoming::Cancel(7)
    );
    assert_eq!(
        incoming(r#"{"id":3,"method":"cancel","params":{"id":7}}"#),
        Incoming::Cancel(7),
        "a cancel is withdrawn whatever id it carries"
    );
    assert_eq!(incoming(r#"{"method":"cancel"}"#), Incoming::Ignore);
    assert_eq!(
        incoming(r#"{"method":"cancel","params":{"id":"x"}}"#),
        Incoming::Ignore
    );
    assert_eq!(
        incoming(r#"{"id":5,"method":"feed.page"}"#),
        Incoming::Ask(Some(5))
    );
    assert_eq!(incoming("not json"), Incoming::Ask(None));
    assert_eq!(incoming(r#"{"method":"feed.page"}"#), Incoming::Ask(None));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_busy_reply_names_the_ask_it_refuses() {
    let got: Value = serde_json::from_str(&busy(Some(17))).unwrap();
    assert_eq!(got, json!({ "id": 17, "error": "busy" }));
}

/// Scenario: an ask carries an id a frame cannot hold, zero or one past the
/// 32-bit range. Expected behaviour: the ask is refused, and the largest id a
/// frame holds is still answered.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_ask_id_a_frame_cannot_carry_is_refused() {
    let past = u64::from(u32::MAX) + 1;
    assert_eq!(
        incoming(&format!(r#"{{"id":{past},"method":"feed.page"}}"#)),
        Incoming::Refuse(past)
    );
    assert_eq!(
        incoming(r#"{"id":0,"method":"feed.page"}"#),
        Incoming::Refuse(0)
    );
    assert_eq!(
        incoming(&format!(r#"{{"id":{},"method":"feed.page"}}"#, u32::MAX)),
        Incoming::Ask(Some(u64::from(u32::MAX)))
    );
}

/// Scenario: a refused ask. Expected behaviour: the error names the id the ask
/// sent in full, past the 32 bits a frame header holds, so the text reply can
/// be matched to it.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_refused_ask_names_the_id_it_was_sent_under() {
    let past = u64::from(u32::MAX) + 1;
    let got: Value = serde_json::from_str(&super::super::protocol::refused(past)).unwrap();
    assert_eq!(got, json!({ "id": past, "error": BAD_ID }));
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
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn wellness_is_the_wellness_read_with_its_coverage() {
    let engine = engine_with_fitness();
    let got = result_of(
        &engine,
        "fitness.wellness",
        r#"{"oldest":"2026-01-01","newest":"2026-01-31"}"#,
    );
    let days = crate::persistence::wellness::pooled::days_with_coverage(
        &engine.db,
        "2026-01-01",
        "2026-01-31",
    )
    .expect("days");
    assert_eq!(got, serde_json::to_value(&days).unwrap());
    assert_eq!(got["days"].as_array().unwrap().len(), 2);
    assert_eq!(got["days"][1]["ctl"], 41.5);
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
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_pace_curve_is_null_when_never_fetched() {
    let engine = engine_with_fitness();
    let got = result_of(
        &engine,
        "fitness.paceCurve",
        r#"{"sport":"Run","days":42,"gap":true}"#,
    );
    assert_eq!(got["curve"], Value::Null);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn loads_and_zones_are_their_reads() {
    let engine = engine_with_fitness();
    let loads = result_of(
        &engine,
        "fitness.loads",
        r#"{"startTs":0,"endTs":2000000000}"#,
    );
    let read = crate::persistence::fitness::derivations::pooled::daily_activity_loads(
        &engine.db,
        0,
        2_000_000_000,
    );
    assert_eq!(loads["days"], serde_json::to_value(&read).unwrap());
    let summed: f64 = read.iter().filter_map(|day| day.total).sum();
    assert_eq!(loads["total"], json!(summed));

    let zones = result_of(
        &engine,
        "fitness.zones",
        r#"{"sportType":"Ride","zoneType":"power","startTs":0,"endTs":2000000000}"#,
    );
    let read = crate::persistence::fitness::derivations::pooled::zone_distribution_named(
        &engine.db,
        "Ride",
        "power",
        0,
        2_000_000_000,
    );
    assert_eq!(zones, serde_json::to_value(&read).unwrap());

    let series = result_of(
        &engine,
        "fitness.zoneSeries",
        r#"{"sportType":"Ride","zoneType":"power","startTs":0,"endTs":1209600,"bucket":"week"}"#,
    );
    let read = crate::persistence::fitness::derivations::pooled::zone_series(
        &engine.db,
        "Ride",
        "power",
        0,
        1_209_600,
        crate::persistence::fitness::derivations::pooled::ZoneBucket::Week,
    )
    .unwrap();
    assert_eq!(series, serde_json::to_value(&read).unwrap());
    assert!(!series["buckets"].as_array().unwrap().is_empty());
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

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn best_efforts_carry_the_power_the_stored_curve_holds() {
    let engine = engine_with_fitness();
    let got = result_of(&engine, "fitness.bestEfforts", r#"{"days":42}"#);
    assert_eq!(got["sports"][0]["sport"], "Ride");
    assert_eq!(got["sports"][0]["fetched"], true);
    assert!(!got["sports"][0]["efforts"].as_array().unwrap().is_empty());
}

const INSIGHTS_ASK: &str = r#"{"currentStart":0,"currentEnd":1737050000,"prevStart":0,"prevEnd":0,"chronicStart":0,"todayStart":1737000000,"includeSections":false,"rankedLimit":50,"historyLimit":20,"activeWindowDays":28,"efficiencyPerSport":5,"efficiencyMinHrChangeBpm":1,"efficiencyLimit":2,"efficiencyMinEfforts":3,"strengthMonth":{"startTs":1734600000,"endTs":1737050000},"strengthWeeks":[{"startTs":1736400000,"endTs":1737050000}],"wellnessOldest":"2025-01-01","wellnessNewest":"2025-12-31","hrvWindowDays":7,"sectionChangeWindowDays":14,"staleThresholdDays":30,"staleMinGainPercent":3.0,"staleMaxOpportunities":3,"staleMinTraversals":2,"recentPrWindowDays":14,"recentPrMinOutings":3}"#;

/// Scenario: the page asks for the insights read with the phone's parameters,
/// the week bounds left for the engine to fill.
///
/// Expected behaviour: the answer is the insights read itself over those
/// parameters once the engine has set the week bounds.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_insights_data_over_a_fitness_library_is_the_insights_read() {
    let engine = engine_with_fitness();
    let got = result_of(&engine, "insights.data", INSIGHTS_ASK);
    let ask: crate::FfiInsightsParams = serde_json::from_str(INSIGHTS_ASK).unwrap();
    let ask = crate::objects::fitness::with_week_bounds(ask);
    let read = crate::persistence::screens::pooled::insights_data(&engine.db, &ask);
    assert_eq!(got, wire(&read));
    assert_eq!(got["weeklyTotals"].as_array().unwrap().len(), 5);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_insights_ask_missing_a_parameter_is_bad_params() {
    let engine = engine_with_fitness();
    let got = reply(
        &engine,
        r#"{"id":1,"method":"insights.data","params":{"currentEnd":1737050000}}"#,
    );
    assert!(
        got["error"]
            .as_str()
            .unwrap_or_default()
            .starts_with("bad params")
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_fitness_screen_is_the_screen_read() {
    let engine = engine_with_fitness();
    let windows = r#"{"heatmapFirstDay":"2025-01-01","heatmapLastDay":"2025-12-31","months":{"startTs":0,"endTs":86400},"nowWallSeconds":86400}"#;
    let got = result_of(
        &engine,
        "fitness.screen",
        &format!(r#"{{"spanDays":[42],"windows":{windows}}}"#),
    );
    let windows: crate::FfiFitnessScreenWindows = serde_json::from_str(windows).unwrap();
    let read = crate::persistence::screens::pooled::fitness_screen_data(
        &engine.db,
        &crate::persistence::wellness::today_iso(),
        &[42],
        &windows,
    )
    .expect("screen");
    assert_eq!(got, serde_json::to_value(&read).unwrap());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_range_the_phone_would_not_ask_for_is_bad_params() {
    let engine = engine_with_fitness();
    for (method, params) in [
        (
            "fitness.wellness",
            r#"{"oldest":"2026-02-01","newest":"2026-01-01"}"#,
        ),
        (
            "fitness.wellness",
            r#"{"oldest":"January","newest":"2026-01-01"}"#,
        ),
        ("fitness.loads", r#"{"startTs":100,"endTs":50}"#),
        (
            "fitness.periods",
            r#"{"current":{"startTs":100,"endTs":50},"previous":{"startTs":0,"endTs":10}}"#,
        ),
        (
            "fitness.zones",
            r#"{"sportType":"Ride","zoneType":"power","startTs":100,"endTs":50}"#,
        ),
        (
            "fitness.zoneSeries",
            r#"{"sportType":"Ride","zoneType":"power","startTs":0,"endTs":50,"bucket":"year"}"#,
        ),
        (
            "fitness.zoneSeries",
            r#"{"sportType":"Ride","zoneType":"power","startTs":0,"endTs":2000000000,"bucket":"week"}"#,
        ),
        ("fitness.powerCurve", r#"{"sport":"Ride","days":-1}"#),
        ("fitness.bestEfforts", r#"{"days":-5}"#),
        (
            "calendar.screen",
            r#"{"oldest":"2026-01-01","newest":"2027-02-05","nowWallSeconds":0,"grain":"weeks"}"#,
        ),
        (
            "calendar.screen",
            r#"{"oldest":"2026-02-01","newest":"2026-01-01","nowWallSeconds":0,"grain":"days"}"#,
        ),
    ] {
        let got = reply(
            &engine,
            &format!(r#"{{"id":1,"method":"{method}","params":{params}}}"#),
        );
        let error = got["error"].as_str().unwrap_or_default();
        assert!(error.starts_with("bad params"), "{method} answered {got}");
    }
}

/// A result as the browser receives it: serialised to text and parsed back, so
/// a float is compared as the reply carries it rather than as the engine held it.
fn wire<T: serde::Serialize>(value: &T) -> Value {
    serde_json::from_str(&serde_json::to_string(value).expect("a serialised result"))
        .expect("a parsed result")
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

fn primary_slug() -> String {
    crate::strength::muscles::exercise_muscle_groups(CATEGORY)
        .iter()
        .find(|muscle| muscle.intensity == 2)
        .expect("a primary muscle for the category")
        .slug
        .to_string()
}

/// A wall-clock instant two days into the fixture's week.
const NOW_WALL: i64 = WEIGHT_TRAINING_BASE + 2 * DAY + 1_000;

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_strength_screen_is_the_strength_read_over_the_phones_windows() {
    let engine = engine_with_strength();
    let got = reply(
        &engine,
        &format!(
            r#"{{"id":20,"method":"strength.screen","params":{{"nowWallSeconds":{NOW_WALL},"periodDays":7}}}}"#
        ),
    );
    let (start, end, weeks) = crate::objects::strength::screen_windows(NOW_WALL, 7, STRENGTH_WEEKS);
    let read = crate::objects::strength::strength_screen_from(&engine.db, start, end, weeks)
        .expect("the strength read");
    assert_eq!(got["id"], 20);
    assert!(got.get("result").is_some(), "{got}");
    let metric = crate::strength::weight::WeightUnit::Kilogram;
    assert_eq!(got["result"], wire(&link_screen(read, metric)));
    assert!(got.get("result").is_some(), "{got}");
    assert_eq!(got["result"]["summary"]["activityCount"], 2);
    assert!(got.get("result").is_some(), "{got}");
    assert_eq!(got["result"]["weekly"].as_array().unwrap().len(), 4);
}

#[test]
fn the_period_is_the_days_ending_tonight_and_the_weeks_are_seven_days_each() {
    let (start, end, weeks) = crate::objects::strength::screen_windows(NOW_WALL, 7, STRENGTH_WEEKS);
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
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_exercise_detail_is_the_exercise_read_itself() {
    let engine = engine_with_strength();
    let got = reply(
        &engine,
        &format!(
            r#"{{"id":21,"method":"strength.exercise","params":{{"exerciseCategory":{CATEGORY}}}}}"#
        ),
    );
    let read = crate::persistence::screens::exercise_detail_data(&engine.db, CATEGORY)
        .expect("the exercise read");
    assert!(got.get("result").is_some(), "{got}");
    let metric = crate::strength::weight::WeightUnit::Kilogram;
    assert_eq!(got["result"], wire(&link_exercise(read, metric)));
    assert!(got.get("result").is_some(), "{got}");
    assert_eq!(got["result"]["sessions"].as_array().unwrap().len(), 2);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_muscle_detail_is_the_muscle_read_of_one_activity() {
    let engine = engine_with_strength();
    let slug = primary_slug();
    let got = reply(
        &engine,
        &json!({"id":22,"method":"strength.muscle","params":{"activityId":"s1","muscleSlug":slug}})
            .to_string(),
    );
    let read = crate::objects::strength::muscle_detail_from(&engine.db, "s1", &slug)
        .expect("the muscle read");
    assert!(got.get("result").is_some(), "{got}");
    assert_eq!(got["result"], wire(&read));
    assert!(got.get("result").is_some(), "{got}");
    assert_eq!(got["result"]["totalSets"], 2.0);
}

fn recording(
    id: &str,
    created_at: i64,
    athlete: Option<&str>,
) -> crate::persistence::recordings::FfiRecordingEntry {
    crate::persistence::recordings::FfiRecordingEntry {
        id: id.to_string(),
        kind: "fit".to_string(),
        fit_path: format!("/recordings/{id}.fit"),
        streams_path: None,
        activity_type: "Ride".to_string(),
        name: format!("Ride {id}"),
        start_time: created_at as f64,
        duration_seconds: 3600.0,
        distance_meters: 20_000.0,
        elevation_gain: Some(120.0),
        avg_heartrate: Some(148.0),
        paired_event_id: None,
        created_at: created_at as f64,
        upload_status: "pending".to_string(),
        retry_count: 0,
        last_attempt_at: None,
        last_error: None,
        engine_activity_id: None,
        athlete_id: athlete.map(str::to_string),
        notes: None,
        rpe: None,
        uploads: Vec::new(),
    }
}

/// One recording queued to each account and one with none.
fn engine_with_recordings() -> PersistentEngine {
    let engine = PersistentEngine::in_memory().expect("engine");
    for row in [
        recording("a1", 3_000, Some("iA")),
        recording("b1", 2_000, Some("iB")),
        recording("u1", 1_000, None),
    ] {
        engine.insert_recording(&row).expect("a recording");
    }
    engine
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_recordings_list_is_every_recording_whichever_account_is_signed_in() {
    let engine = engine_with_recordings();
    for (id, athlete) in [(23, Some("iB")), (24, None)] {
        let request = format!(r#"{{"id":{id},"method":"recordings.list","params":{{}}}}"#);
        let got = reply_as(&engine, athlete, &request);
        let read =
            crate::persistence::recordings::pooled::list(&engine.db).expect("the recordings read");
        assert!(got.get("result").is_some(), "{got}");
        assert_eq!(got["result"], json!({ "recordings": wire(&read) }));
        let ids: Vec<&str> = got["result"]["recordings"]
            .as_array()
            .unwrap()
            .iter()
            .map(|row| row["id"].as_str().unwrap())
            .collect();
        assert_eq!(ids, ["a1", "b1", "u1"]);
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_recording_stamped_for_another_account_is_answered() {
    let engine = engine_with_recordings();
    let got = reply_as(
        &engine,
        Some("iB"),
        r#"{"id":25,"method":"recordings.get","params":{"id":"a1"}}"#,
    );
    let read = crate::persistence::recordings::pooled::recording(&engine.db, "a1")
        .expect("the recording read");
    assert!(read.is_some());
    assert!(got.get("result").is_some(), "{got}");
    assert_eq!(got["result"], json!({ "recording": wire(&read) }));

    let got = reply_as(
        &engine,
        Some("iB"),
        r#"{"id":26,"method":"recordings.get","params":{"id":"missing"}}"#,
    );
    assert_eq!(got["result"], json!({ "recording": null }));
}

fn reply_from(engine: &PersistentEngine, caller: &Caller, request: &str) -> Value {
    serde_json::from_str(&answer_from(&engine.db, caller, request)).expect("a JSON reply")
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_allowed_setting_is_the_setting_the_phone_reads() {
    let engine = engine_with_rides();
    engine
        .db
        .execute(
            "INSERT INTO settings (key, value) VALUES ('veloq-unit-preference', 'imperial')",
            [],
        )
        .unwrap();
    let got = reply(
        &engine,
        r#"{"id":1,"method":"settings.get","params":{"keys":["veloq-unit-preference","veloq-theme-preference"]}}"#,
    );
    let phone =
        crate::persistence::settings::setting_from(&engine.db, "veloq-unit-preference").unwrap();
    assert_eq!(phone.as_deref(), Some("imperial"));
    assert_eq!(
        got["result"]["values"],
        json!([
            { "key": "veloq-unit-preference", "value": "imperial" },
            { "key": "veloq-theme-preference", "value": null },
        ])
    );
    assert_eq!(got["result"]["refused"], json!([]));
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

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn preferences_answer_named_fields_and_no_stored_json() {
    let engine = engine_with_rides();
    engine
        .set_setting(
            "veloq-notification-preferences",
            r#"{"enabled":true,"privacyAccepted":true,"pendingUnregister":false,"pendingUnregisterAthleteId":"i77","categories":{"sectionPr":true,"fitnessMilestone":false}}"#,
        )
        .unwrap();
    engine
        .set_setting("veloq-map-preferences", r#"{"defaultStyle":"dark"}"#)
        .unwrap();
    let got = reply(&engine, r#"{"id":1,"method":"settings.preferences"}"#);
    assert_eq!(got["result"]["maps"]["defaultStyle"], "dark");
    assert_eq!(got["result"]["summaryCard"]["heroMetric"], "fitness");
    assert_eq!(
        got["result"]["summaryCard"]["supportingMetrics"],
        json!(["ftp", "weekHours", "weight"]),
        "the card the phone draws with nothing chosen"
    );
    engine
        .set_setting(
            "veloq-summary-card",
            r#"{"enabled":true,"heroMetric":"hrv","showSparkline":false,"supportingMetrics":["rhr"]}"#,
        )
        .unwrap();
    let got = reply(&engine, r#"{"id":1,"method":"settings.preferences"}"#);
    assert_eq!(got["result"]["summaryCard"]["heroMetric"], "hrv");
    assert_eq!(
        got["result"]["notifications"],
        json!({"enabled": true, "sectionPr": true, "fitnessMilestone": false})
    );
    assert!(!got.to_string().contains("i77"));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_profile_is_the_profile_the_phone_reads() {
    let engine = engine_with_rides();
    engine
        .set_athlete_profile(r#"{"id":"i42","name":"Ada","icu_weight":61.5}"#)
        .unwrap();
    let got = reply(&engine, r#"{"id":1,"method":"settings.profile"}"#);
    let profile = crate::persistence::profile::athlete_profile(&engine.db);
    assert_eq!(got["result"], serde_json::to_value(&profile).unwrap());
    assert_eq!(got["result"]["name"], "Ada");
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn each_status_is_the_read_the_phone_screen_makes() {
    let engine = engine_with_rides();
    let status = |method: &str| {
        reply(
            &engine,
            &format!(r#"{{"id":1,"method":"{method}","params":{{}}}}"#),
        )["result"]
            .clone()
    };
    let jobs = crate::persistence::screens::jobs_list_data(&engine.db).unwrap();
    assert_eq!(
        status("status.jobsList"),
        serde_json::to_value(&jobs).unwrap()
    );
    let cache = crate::persistence::screens::cache_screen_data(&engine.db).unwrap();
    assert_eq!(
        status("status.cache"),
        serde_json::to_value(&cache).unwrap()
    );
    let library = crate::persistence::screens::library_status(&engine.db).unwrap();
    assert_eq!(
        status("status.library"),
        serde_json::to_value(&library).unwrap()
    );
    let backup = crate::persistence::screens::backup_screen_data(&engine.db).unwrap();
    assert_eq!(
        status("status.backup"),
        serde_json::to_value(&backup).unwrap()
    );
    let coverage = crate::net::sync::library_coverage_of(&engine.db);
    assert_eq!(
        status("status.coverage"),
        serde_json::to_value(coverage).unwrap()
    );
    assert!(status("status.sync").get("state").is_some());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_linked_devices_mark_the_browser_that_asked() {
    let engine = engine_with_rides();
    crate::persistence::linked_devices::add(
        &engine.db,
        "Laptop",
        "sha-256 AA",
        None,
        crate::remote::service::now(),
    )
    .unwrap();
    crate::persistence::linked_devices::add(
        &engine.db,
        "Desk",
        "sha-256 BB",
        None,
        crate::remote::service::now(),
    )
    .unwrap();
    let connections = vec![("sha-256 BB".to_string(), 30)];
    let caller = Caller {
        browser: "sha-256 BB",
        connections: &connections,
        ..Caller::default()
    };
    let got = reply_from(
        &engine,
        &caller,
        r#"{"id":1,"method":"status.linkedDevices","params":{}}"#,
    );
    let devices = got["result"]["devices"].as_array().unwrap();
    assert_eq!(devices.len(), 2);
    let desk = devices.iter().find(|d| d["name"] == "Desk").unwrap();
    assert_eq!(got["result"]["thisBrowser"], desk["id"]);
    assert_eq!(desk["connectedSince"], 30.0);
    let text = got.to_string();
    assert!(!text.contains("sha-256"), "a fingerprint crossed: {text}");

    let stranger = Caller {
        browser: "sha-256 CC",
        connections: &connections,
        ..Caller::default()
    };
    let got = reply_from(
        &engine,
        &stranger,
        r#"{"id":2,"method":"status.linkedDevices","params":{}}"#,
    );
    assert_eq!(got["result"]["thisBrowser"], Value::Null);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_connections_answer_the_asking_browsers_own_history_newest_first() {
    let engine = engine_with_rides();
    let laptop =
        crate::persistence::linked_devices::add(&engine.db, "Laptop", "sha-256 AA", None, 10)
            .unwrap();
    crate::persistence::linked_devices::add(&engine.db, "Desk", "sha-256 BB", None, 20).unwrap();
    let address: std::net::IpAddr = "203.0.113.7".parse().unwrap();
    for at in [100, 200] {
        crate::persistence::linked_devices::open_connection(
            &engine.db,
            "sha-256 AA",
            address,
            None,
            crate::remote::Route::Relay,
            at,
        )
        .unwrap();
    }
    for at in [150, 250] {
        crate::persistence::linked_devices::open_connection(
            &engine.db,
            "sha-256 BB",
            address,
            None,
            crate::remote::Route::Relay,
            at,
        )
        .unwrap();
    }

    let asker = Caller {
        browser: "sha-256 AA",
        ..Caller::default()
    };
    let got = reply_from(
        &engine,
        &asker,
        r#"{"id":1,"method":"status.connections","params":{}}"#,
    );
    let rows = got["result"]["connections"].as_array().unwrap();
    let started: Vec<f64> = rows
        .iter()
        .map(|row| row["startedAt"].as_f64().unwrap())
        .collect();
    assert_eq!(started, vec![200.0, 100.0]);
    assert!(
        rows.iter()
            .all(|row| row["deviceId"].as_str() == Some(laptop.as_str())),
        "another browser's rows crossed: {got}"
    );

    let limited = reply_from(
        &engine,
        &asker,
        r#"{"id":2,"method":"status.connections","params":{"limit":1}}"#,
    );
    assert_eq!(
        limited["result"]["connections"].as_array().unwrap().len(),
        1
    );

    let stranger = Caller {
        browser: "sha-256 CC",
        ..Caller::default()
    };
    let got = reply_from(
        &engine,
        &stranger,
        r#"{"id":3,"method":"status.connections","params":{}}"#,
    );
    assert_eq!(got["error"], "not linked");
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
            }],
        )
        .expect("sets");
    engine
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_detail_is_the_detail_read_itself() {
    let engine = engine_with_a_whole_ride();
    let got = result_of(&engine, "activity.detail", r#"{"id":"r1"}"#);
    let read = crate::persistence::screens::pooled::activity_detail_data(&engine.db, "r1", 1);
    assert_eq!(got, as_link_answer(&read));
    assert_eq!(got["customSections"][0]["id"], "c1");
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_neighbours_are_the_rows_either_side_in_the_feed() {
    let engine = engine_with_rides();
    let newest = result_of(&engine, "activity.neighbours", r#"{"id":"i2"}"#);
    assert_eq!(newest, json!({"newer": null, "older": "i1"}));
    let oldest = result_of(&engine, "activity.neighbours", r#"{"id":"i1"}"#);
    assert_eq!(oldest, json!({"newer": "i2", "older": null}));
    let missing = result_of(&engine, "activity.neighbours", r#"{"id":"nope"}"#);
    assert_eq!(missing, json!({"newer": null, "older": null}));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_record_is_the_typed_record_the_phone_reads() {
    let engine = engine_with_a_whole_ride();
    let got = result_of(&engine, "activity.record", r#"{"id":"r1"}"#);
    let read = crate::persistence::activities::pooled::activity_record(&engine.db, "r1")
        .unwrap()
        .unwrap();
    assert_eq!(got["record"], serde_json::to_value(&read).unwrap());
    let missing = result_of(&engine, "activity.record", r#"{"id":"nope"}"#);
    assert_eq!(missing["record"], Value::Null);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_streams_are_the_chart_series_with_bytes_as_base64() {
    let engine = engine_with_a_whole_ride();
    let got = result_of(
        &engine,
        "activity.streams",
        r#"{"id":"r1","types":["watts","time"]}"#,
    );
    let (body, _) =
        crate::persistence::bodies::pooled::stream_body(&engine.db, "r1", "time,watts").unwrap();
    let read = crate::net::chart_streams::chart_streams_from_body(&body.unwrap(), "Ride").unwrap();
    assert_eq!(got, serde_json::to_value(&read).unwrap());
    let watts = got["watts"].as_str().expect("a base64 string");
    assert!(!watts.is_empty());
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

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn streams_for_an_activity_with_none_are_empty_not_an_error() {
    let engine = engine_with_a_whole_ride();
    let got = result_of(
        &engine,
        "activity.streams",
        r#"{"id":"nope","types":["watts"]}"#,
    );
    assert_eq!(got["watts"], "");
    assert_eq!(got["latlng"], "");
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_laps_are_the_stored_intervals() {
    let engine = engine_with_a_whole_ride();
    let got = result_of(&engine, "activity.intervals", r#"{"id":"r1"}"#);
    let read = crate::persistence::intervals::activity_intervals(&engine.db, "r1")
        .unwrap()
        .unwrap();
    assert_eq!(got["intervals"], serde_json::to_value(&read).unwrap());
    assert_eq!(got["intervals"]["intervals"].as_array().unwrap().len(), 2);
    crate::persistence::ride_sources::hold_for_test(&engine.db, "nope", "nope");
    let none = result_of(&engine, "activity.intervals", r#"{"id":"nope"}"#);
    assert_eq!(none["intervals"], Value::Null);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_custom_sections_are_those_naming_the_activity() {
    let engine = engine_with_a_whole_ride();
    let got = result_of(&engine, "activity.sections", r#"{"id":"r1"}"#);
    assert_eq!(got["sections"].as_array().unwrap().len(), 1);
    assert_eq!(got["sections"][0]["id"], "c1");
    let none = result_of(&engine, "activity.sections", r#"{"id":"nope"}"#);
    assert!(none["sections"].as_array().unwrap().is_empty());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_exercise_sets_are_the_session_the_phone_reads() {
    let engine = engine_with_a_whole_ride();
    let got = result_of(&engine, "activity.exerciseSets", r#"{"id":"r1"}"#);
    assert_eq!(got["activeSetCount"], 1);
    assert_eq!(got["sets"][0]["repetitions"], 5);
    let none = result_of(&engine, "activity.exerciseSets", r#"{"id":"nope"}"#);
    assert_eq!(none["activeSetCount"], 0);
}

fn engine_with_a_mapped_ride() -> PersistentEngine {
    let mut engine = engine_with_rides();
    engine
        .upsert_activity_bodies(&[(
            "out".into(),
            1_737_050_000,
            r#"{"id":"out","type":"Ride","name":"Lake loop","distance":42000,"stream_types":["latlng","time"]}"#
                .into(),
        )])
        .expect("bodies");
    engine
}

/// Scenario: a range and a sport asked of the map over the link.
///
/// Expected behaviour: the activities, counts and unmapped figures are the
/// ones the engine's own map read answers for the same parameters, with no
/// layer in them.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_map_screen_is_the_map_read_without_its_layers() {
    let engine = engine_with_a_mapped_ride();
    let got = reply(
        &engine,
        r#"{"id":3,"method":"map.screen","params":{"startDate":0,"endDate":2000000000,"sportTypes":["Ride"],"distanceBand":"all","isMetric":true,"nameNeedle":""}}"#,
    );

    let read = crate::persistence::screens::pooled::map_screen_data(
        &engine.db,
        &crate::FfiMapFilter {
            sport_types: vec!["Ride".into()],
            is_metric: true,
            ..crate::FfiMapFilter::window(0, 2_000_000_000)
        },
        crate::persistence::screens::pooled::MapLayers::default(),
    );
    assert_eq!(
        got["result"]["screen"],
        serde_json::to_value(&read).unwrap()
    );
    assert!(got["result"]["screen"]["routeLines"].is_null());
    assert!(got["result"]["screen"]["sections"].is_null());
    assert_eq!(
        got["result"]["screen"]["activityCount"],
        read.activity_count
    );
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
    let listed: Vec<String> = screen["result"]["screen"]["activities"]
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

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_listed_tracks_ask_is_a_well_formed_ask() {
    let engine = engine_with_a_route_and_a_section();
    let params = sample_params("geo.tracks");

    let got = reply(
        &engine,
        &format!(r#"{{"id":5,"method":"geo.tracks","params":{params}}}"#),
    );

    assert_eq!(got["result"]["count"], 2);
    assert_eq!(got["result"]["drawn"], 2);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_tracks_layer_under_a_limit_draws_the_newest() {
    let engine = engine_with_mapped_activities(30, 0);

    let got = reply(&engine, &tracks_ask("[]", 10));

    let newest: Vec<String> = (20..30).rev().map(|at| format!("x{at}")).collect();
    assert_eq!(drawn_ids(&got), newest);
    assert_eq!(got["result"]["count"], 30);
    assert_eq!(got["result"]["drawn"], 10);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_filter_keeping_more_than_the_ceiling_draws_nothing_and_says_how_many_it_kept() {
    let engine = engine_with_mapped_activities(2_001, 0);

    let got = reply(&engine, &tracks_ask("[]", 5_000));

    assert_eq!(got["result"]["count"], 2_001);
    assert_eq!(got["result"]["drawn"], 0);
    assert!(drawn_ids(&got).is_empty());
    let at_ceiling = engine_with_mapped_activities(2_000, 0);
    let got = reply(&at_ceiling, &tracks_ask("[]", 5_000));
    assert_eq!(got["result"]["drawn"], 2_000);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_activity_with_no_line_yet_is_counted_and_not_drawn() {
    let engine = engine_with_mapped_activities(3, 0);
    engine
        .db
        .execute("DELETE FROM activity_lines WHERE activity_id = 'x1'", [])
        .unwrap();

    let got = reply(&engine, &tracks_ask("[]", 10));

    assert_eq!(drawn_ids(&got), ["x2", "x0"]);
    assert_eq!(got["result"]["count"], 3);
    assert_eq!(got["result"]["drawn"], 2);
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
        screen["result"]["screen"]["activities"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_map_screen_refuses_a_distance_band_it_does_not_know() {
    let engine = engine_with_rides();
    let got = reply(
        &engine,
        r#"{"id":3,"method":"map.screen","params":{"startDate":0,"endDate":1,"distanceBand":"marathon"}}"#,
    );
    assert!(got["error"].as_str().unwrap().starts_with("bad params"));
}

fn encoded(points: &[(f64, f64)]) -> Vec<u8> {
    let points: Vec<crate::GpsPoint> = points
        .iter()
        .map(|&(lat, lng)| crate::GpsPoint::new(lat, lng))
        .collect();
    crate::persistence::codec::encode_polyline(&points)
}

fn section(id: &str, name: Option<&str>, points: &[(f64, f64)]) -> crate::FfiMapSection {
    crate::FfiMapSection {
        id: id.into(),
        name: name.map(Into::into),
        sport_types: vec!["Ride".into()],
        visit_count: 7,
        distance_meters: 412.5,
        klass: None,
        max_grade_percent: None,
        last_date: Some(1_700_000_000.0),
        encoded_polyline: encoded(points),
    }
}

/// Scenario: a section line under two finite points, and a good one.
///
/// Expected behaviour: one feature, carrying the id, name, visit count,
/// length and palette key; the single-point section is left out.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_section_layer_writes_one_feature_per_section_with_a_line() {
    let sections = [
        section("s_a", Some("Col \"1\""), &[(46.2, 7.3), (46.21, 7.31)]),
        section("s_b", None, &[(46.3, 7.3)]),
    ];

    let text = crate::basemap::sections_features(sections.iter());

    let layer: Value = serde_json::from_str(&text).expect("GeoJSON");
    let features = layer["features"].as_array().unwrap();
    assert_eq!(features.len(), 1);
    let feature = &features[0];
    assert_eq!(feature["geometry"]["type"], "LineString");
    assert_eq!(
        feature["geometry"]["coordinates"],
        json!([[7.3, 46.2], [7.31, 46.21]])
    );
    assert_eq!(feature["properties"]["id"], "s_a");
    assert_eq!(feature["properties"]["name"], "Col \"1\"");
    assert_eq!(feature["properties"]["visitCount"], 7);
    assert_eq!(feature["properties"]["distanceMeters"], 412.5);
    assert_eq!(feature["properties"]["lastDate"], 1_700_000_000_i64);
    assert_eq!(
        feature["properties"]["palette"],
        crate::basemap::palette_key("s_a")
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_section_layer_is_empty_without_sections() {
    let engine = engine_with_rides();
    let got = reply(&engine, r#"{"id":1,"method":"geo.sections","params":{}}"#);
    let layer: Value = serde_json::from_str(got["result"]["text"].as_str().unwrap()).unwrap();
    assert_eq!(layer, json!({"type":"FeatureCollection","features":[]}));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_route_layer_is_the_collection_the_phone_fetches() {
    let engine = engine_with_rides();
    let got = reply(&engine, r#"{"id":1,"method":"geo.routeLines","params":{}}"#);
    assert_eq!(
        got["result"]["text"],
        crate::basemap::route_lines_collection(&engine.db).unwrap()
    );
}

/// Scenario: a tile the pass drew, one with no heat, and tiles outside the
/// heatmap's zooms or off the world.
///
/// Expected behaviour: the drawn tile is the bytes the phone's tile source
/// serves over that base; a tile with no heat is null; z0, z18, an unknown
/// base and a column off the world are errors.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_heatmap_tile_is_the_tile_the_phone_serves() {
    let _serial = crate::test_globals::serial_global_state();
    let tmp = tempfile::tempdir().expect("tempdir");
    let drawn_png = crate::heatmap::raster::encode_indexed_png(&vec![1u8; 512 * 512]);
    let column = tmp.path().join("3").join("1");
    std::fs::create_dir_all(&column).expect("column");
    std::fs::write(column.join("2.png"), drawn_png).expect("tile");
    crate::persistence::tiles::serve_heatmap_dir_for_test(Some(tmp.path()));
    let engine = engine_with_rides();
    let ask = |z: u32, x: u32, y: u32, base: &str| {
        reply(
            &engine,
            &format!(
                r#"{{"id":1,"method":"heatmap.tile","params":{{"z":{z},"x":{x},"y":{y},"base":"{base}"}}}}"#
            ),
        )
    };

    let drawn = ask(3, 1, 2, "dark");
    let empty = ask(3, 1, 3, "dark");
    let too_deep = ask(18, 0, 0, "dark");
    let world = ask(0, 0, 0, "dark");
    let unknown = ask(3, 1, 2, "sepia");
    let off = ask(3, 8, 2, "dark");
    let phone = match crate::basemap::lookup_tile("heatmap-dark", 3, 1, 2) {
        crate::basemap::TileLookup::Ready(bytes) => bytes,
        _ => panic!("the phone serves the drawn tile"),
    };
    crate::persistence::tiles::serve_heatmap_dir_for_test(None);

    use base64::Engine as _;
    assert_eq!(
        base64::engine::general_purpose::STANDARD
            .decode(drawn["result"]["png"].as_str().unwrap())
            .unwrap(),
        phone
    );
    assert!(empty["result"]["png"].is_null());
    for refused in [too_deep, world, unknown, off] {
        assert!(refused["error"].is_string(), "{refused}");
    }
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
        efficiency_per_sport: 5,
        efficiency_min_hr_change_bpm: 1,
        efficiency_limit: 2,
        efficiency_min_efforts: 1,
        strength_month: crate::FfiTimestampRange {
            start_ts: (now - 28 * 86_400) as f64,
            end_ts: now as f64,
        },
        strength_weeks: Vec::new(),
        wellness_oldest: "2025-01-01".into(),
        wellness_newest: "2025-01-31".into(),
        hrv_window_days: 7,
        section_change_window_days: 14,
        stale_threshold_days: 30,
        stale_min_gain_percent: 3.0,
        stale_max_opportunities: 3,
        stale_min_traversals: 1,
        recent_pr_window_days: 7,
        recent_pr_min_outings: 3,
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
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_insights_read_is_the_insights_screen_read_itself() {
    let engine = engine_with_ride_metrics();
    let ask = insights_ask(1_737_050_000);
    let request = json!({"id": 11, "method": "insights.data", "params": ask}).to_string();
    let got = reply(&engine, &request);

    let params = crate::objects::fitness::with_week_bounds(ask);
    let read = crate::persistence::screens::pooled::insights_data(&engine.db, &params);
    assert_eq!(got["id"], 11);
    assert_eq!(got["result"], serde_json::to_value(&read).unwrap());
    // The week the bounds put 1_737_050_000 in holds both rides.
    assert_eq!(got["result"]["currentWeek"]["count"], 2);
    assert_eq!(got["result"]["currentWeek"]["totalDuration"], 5400.0);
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

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_planned_events_and_workout_sections_are_the_phones_reads() {
    let engine = engine_with_rides();
    let got = reply(
        &engine,
        r#"{"id":13,"method":"insights.plannedEvents","params":{"oldestTs":0,"newestTs":2000000000}}"#,
    );
    let events = crate::persistence::calendar::pooled::planned_events(&engine.db, 0, 2_000_000_000)
        .expect("events");
    assert_eq!(
        got["result"],
        json!({ "events": serde_json::to_value(&events).unwrap() })
    );

    let got = reply(
        &engine,
        r#"{"id":14,"method":"insights.workoutSections","params":{"sportType":"Ride","limit":5}}"#,
    );
    assert_eq!(got["result"], json!({ "sections": [] }));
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

fn as_json<T: Serialize>(value: &T) -> Value {
    serde_json::to_value(value).expect("serialises")
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_routes_screen_is_the_screen_read_itself() {
    let engine = engine_with_a_route_and_a_section();
    let got = result_of(
        &engine,
        "routes.screen",
        r#"{"groupLimit":10,"sectionSearch":"lake"}"#,
    );
    let query = crate::FfiRoutesScreenQuery {
        group_limit: 10,
        section_search: "lake".into(),
        ..Default::default()
    };
    let read = crate::persistence::pooled_routes_screen_data(&engine.db, query);
    assert_eq!(got, as_json(&read));
    assert_eq!(got["sections"].as_array().map(Vec::len), Some(1));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_routes_page_larger_than_the_cap_is_cut_to_it() {
    let engine = engine_with_a_route_and_a_section();
    let got = result_of(
        &engine,
        "routes.screen",
        r#"{"groupLimit":100000,"sectionLimit":100000}"#,
    );
    let query = crate::FfiRoutesScreenQuery {
        group_limit: MAX_PAGE,
        section_limit: MAX_PAGE,
        ..Default::default()
    };
    let read = crate::persistence::pooled_routes_screen_data(&engine.db, query);
    assert_eq!(got, as_json(&read));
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

/// What the link answers for a read about one item, from the phone's record.
fn as_link_answer<T: Serialize>(value: &T) -> Value {
    let mut answer = serde_json::to_value(value).expect("serialises");
    super::drop_library_figures(&mut answer);
    answer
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

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn route_reads_are_the_phones_reads() {
    use crate::persistence::sections::lap_curves::pooled::CurveRead;
    let engine = engine_with_a_route_and_a_section();
    let detail = result_of(&engine, "route.detail", r#"{"id":"g1"}"#);
    assert_eq!(
        detail,
        as_link_answer(&crate::persistence::screens::pooled::route_detail_data(
            &engine.db, "g1"
        ))
    );
    assert_eq!(detail["group"]["groupId"], "g1");

    let performance = result_of(
        &engine,
        "route.performance",
        r#"{"id":"g1","timeRangeDays":365,"sportFilter":"Ride","highlightActivityId":"r1"}"#,
    );
    assert_eq!(
        performance,
        as_json(
            &crate::persistence::screens::pooled::route_detail_performance(
                &engine.db,
                "g1",
                365,
                Some("Ride"),
                Some("r1"),
                CurveRead::Computed,
            )
        )
    );
    assert_eq!(performance["curvesPending"], false);

    let attempts = result_of(
        &engine,
        "route.attempts",
        r#"{"id":"g1","currentActivityId":"r2"}"#,
    );
    assert_eq!(
        attempts,
        as_json(
            &crate::persistence::fitness::performances::route_performance_page_of(
                &engine.db,
                "g1",
                Some("r2"),
                None,
            )
        )
    );
    assert_eq!(attempts["performances"].as_array().map(Vec::len), Some(2));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn section_reads_are_the_phones_reads() {
    use crate::persistence::sections::lap_curves::pooled::CurveRead;
    let engine = engine_with_a_route_and_a_section();
    let detail = result_of(&engine, "section.detail", r#"{"id":"s1"}"#);
    assert_eq!(
        detail,
        as_link_answer(&crate::persistence::screens::pooled::section_detail_data(
            &engine.db, "s1"
        ))
    );
    assert_eq!(detail["section"]["id"], "s1");

    let performance = result_of(
        &engine,
        "section.performance",
        r#"{"id":"s1","timeRangeDays":3650}"#,
    );
    assert_eq!(
        performance,
        as_json(
            &crate::persistence::screens::pooled::section_detail_performance(
                &engine.db,
                "s1",
                3650,
                None,
                None,
                CurveRead::Computed,
            )
        )
    );

    let excluded = result_of(&engine, "section.excluded", r#"{"id":"s1"}"#);
    assert_eq!(excluded["activityIds"], json!(["r2"]));
    assert_eq!(
        result_of(&engine, "sections.retired", "{}"),
        as_json(&*crate::persistence::screens::pooled::retired_map_data(
            &engine.db
        ))
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_section_history_carries_both_versions_and_the_names_its_chips_draw() {
    let engine = engine_with_a_route_and_a_section();
    let got = result_of(&engine, "section.history", r#"{"id":"s1"}"#);
    let detail = result_of(&engine, "section.detail", r#"{"id":"s1"}"#);
    assert_eq!(got["history"], detail["history"]);
    assert_eq!(got["geometryVersions"], detail["geometryVersions"]);
    assert_eq!(got["pinnedVersion"], detail["pinnedVersion"]);
    assert!(!got["history"].as_array().expect("rows").is_empty());
    let names: Vec<(&str, &str)> = got["names"]
        .as_array()
        .expect("names")
        .iter()
        .map(|n| {
            (
                n["activityId"].as_str().unwrap(),
                n["name"].as_str().unwrap(),
            )
        })
        .collect();
    assert_eq!(names, vec![("r1", "Loop r1"), ("r2", "Loop r2")]);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_unknown_route_or_section_is_an_error_naming_it() {
    let engine = engine_with_a_route_and_a_section();
    for (method, params, named) in [
        ("route.detail", r#"{"id":"nope"}"#, "nope"),
        (
            "route.performance",
            r#"{"id":"nope","timeRangeDays":30}"#,
            "nope",
        ),
        ("route.attempts", r#"{"id":"nope"}"#, "nope"),
        (
            "route.series",
            r#"{"id":"nope","laps":[],"series":[]}"#,
            "nope",
        ),
        (
            "section.series",
            r#"{"id":"ghost","laps":[],"series":[]}"#,
            "ghost",
        ),
        ("section.detail", r#"{"id":"ghost"}"#, "ghost"),
        (
            "section.performance",
            r#"{"id":"ghost","timeRangeDays":30}"#,
            "ghost",
        ),
        ("section.history", r#"{"id":"ghost"}"#, "ghost"),
        ("section.excluded", r#"{"id":"ghost"}"#, "ghost"),
    ] {
        let error = error_of(&engine, method, params);
        assert!(error.contains(named), "{method} answered {error}");
    }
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

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn heatmap_progress_is_zero_while_no_pass_runs() {
    let engine = engine_with_rides();
    let got = reply(
        &engine,
        r#"{"id":1,"method":"heatmap.progress","params":{}}"#,
    );
    assert_eq!(got["result"], json!({"processed":0,"total":0}));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_catalogue_reason_that_carries_data_is_written_as_the_page_reads_it() {
    use crate::{FfiCatalogueEmptyReason as Reason, FfiDetectionHold as Hold};
    for (reason, written) in [
        (Reason::NoGpsActivities, json!("noGpsActivities")),
        (
            Reason::NotYetRun { awaiting: 3 },
            json!({"notYetRun": {"awaiting": 3}}),
        ),
        (
            Reason::Running {
                phase: "scan".into(),
                percent: 40,
            },
            json!({"running": {"phase": "scan", "percent": 40}}),
        ),
        (
            Reason::Held {
                hold: Hold::ElevationWaiting { remaining: 7 },
            },
            json!({"held": {"hold": {"elevationWaiting": {"remaining": 7}}}}),
        ),
        (
            Reason::Held {
                hold: Hold::Cutover,
            },
            json!({"held": {"hold": "cutover"}}),
        ),
        (
            Reason::NoneFound { min_activities: 2 },
            json!({"noneFound": {"minActivities": 2}}),
        ),
    ] {
        assert_eq!(as_json(&reason), written);
    }
    assert_eq!(
        as_json(&crate::FfiCorrelation::TooFew { n: 4 }),
        json!({"tooFew": {"n": 4}})
    );
    assert_eq!(
        as_json(&crate::FfiCorrelation::Mover {
            r: 0.5,
            n: 30,
            low: 0.1,
            high: 0.8
        }),
        json!({"mover": {"r": 0.5, "n": 30, "low": 0.1, "high": 0.8}})
    );
    assert_eq!(as_json(&Hold::ElevationPaused), json!("elevationPaused"));
    assert_eq!(as_json(&Hold::ElevationRunning), json!("elevationRunning"));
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
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_activity_without_a_track_or_sections_answers_empty_collections() {
    let engine = engine_with_rides();
    let empty = json!({"type":"FeatureCollection","features":[]});
    for method in ["geo.track", "geo.activityOverlay"] {
        let got = reply(
            &engine,
            &format!(r#"{{"id":1,"method":"{method}","params":{{"id":"i1"}}}}"#),
        );
        let layer: Value = serde_json::from_str(got["result"]["text"].as_str().unwrap()).unwrap();
        assert_eq!(layer, empty, "{method}");
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_track_is_the_line_the_phone_fetches() {
    let mut engine = engine_with_rides();
    let points = vec![
        crate::GpsPoint::new(46.2, 7.3),
        crate::GpsPoint::new(46.21, 7.31),
        crate::GpsPoint::new(46.22, 7.32),
    ];
    engine
        .add_activity("i1".into(), points.clone(), "Ride".into())
        .expect("track");
    let got = reply(
        &engine,
        r#"{"id":1,"method":"geo.track","params":{"id":"i1"}}"#,
    );
    assert_eq!(got["result"]["text"], crate::basemap::line_feature(&points));
}

/// Scenario: a ride ends at the door with a 100 m export privacy radius set.
/// Expected behaviour: the browser's GPX answer holds none of the door points,
/// one elevation per point, and the bytes the phone's own share is made from.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_gpx_the_browser_saves_is_trimmed_and_is_the_phones_file() {
    let mut engine = engine_with_rides();
    let door = crate::GpsPoint::new(46.2333, 7.36);
    let points: Vec<crate::GpsPoint> = [0.0, 0.0001, 0.0002, 0.1, 0.2, 0.0001]
        .iter()
        .enumerate()
        .map(|(i, step)| crate::GpsPoint {
            latitude: door.latitude + step,
            elevation: Some(400.0 + i as f64),
            ..door
        })
        .collect();
    engine
        .add_activity("i1".into(), points, "Ride".into())
        .expect("track");
    for (key, value) in [
        ("__export_home_lat", "46.2333"),
        ("__export_home_lng", "7.36"),
        ("__export_privacy_radius_m", "100"),
    ] {
        engine.set_setting(key, value).expect("setting");
    }

    let got = reply(
        &engine,
        r#"{"id":1,"method":"export.activityGpx","params":{"id":"i1"}}"#,
    );

    assert_eq!(got["result"]["outcome"], "ready", "{got}");
    let content = got["result"]["file"]["content"].as_str().expect("content");
    assert_eq!(content.matches("<trkpt").count(), 2, "{content}");
    assert_eq!(content.matches("<ele>").count(), 2, "{content}");
    let phone = match crate::persistence::export::activity_gpx_file_from(&engine.db, "i1") {
        Ok(crate::persistence::export::ActivityGpx::Ready(file)) => file,
        other => panic!("{other:?}"),
    };
    let without_stamp = |gpx: &str| {
        gpx.lines()
            .filter(|l| !l.contains("<desc>Exported"))
            .collect::<Vec<_>>()
            .join("\n")
    };
    assert_eq!(without_stamp(content), without_stamp(&phone.content));
    assert_eq!(got["result"]["file"]["filename"], phone.filename);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_browser_is_told_no_track_from_a_trimmed_away_track() {
    let engine = engine_with_rides();
    let got = reply(
        &engine,
        r#"{"id":1,"method":"export.activityGpx","params":{"id":"i2"}}"#,
    );
    assert_eq!(got["result"]["outcome"], "noTrack", "{got}");
    assert!(got["result"].get("file").is_none());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_browser_is_told_an_activity_with_no_rows_has_no_fit_file() {
    let engine = engine_with_rides();
    let got = reply(
        &engine,
        r#"{"id":1,"method":"export.activityFit","params":{"id":"no-such-ride"}}"#,
    );
    assert_eq!(got["result"]["outcome"], "noRows", "{got}");
    assert!(got["result"].get("file").is_none());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_browser_is_sent_the_strength_files_the_phone_shares() {
    use crate::persistence::export::strength;

    let engine = engine_with_rides();
    engine
        .store_exercise_sets(
            "i1",
            &[crate::fit::FitExerciseSet {
                set_order: 0,
                exercise_category: 0,
                exercise_name: Some(1),
                set_type: 0,
                repetitions: Some(5),
                weight_kg: Some(60.0),
                duration_secs: None,
                start_time: Some(1_767_592_800),
                corrected_from: None,
            }],
        )
        .unwrap();
    for (method, phone) in [
        (
            "export.strengthJson",
            strength::strength_session_json(&engine.db, "i1"),
        ),
        (
            "export.strengthCsv",
            strength::strength_session_csv(&engine.db, "i1"),
        ),
    ] {
        let phone = phone.unwrap().unwrap();
        let ask = format!(r#"{{"id":1,"method":"{method}","params":{{"id":"i1"}}}}"#);
        let got = reply(&engine, &ask);
        assert_eq!(got["result"]["outcome"], "ready", "{got}");
        assert_eq!(got["result"]["file"]["filename"], phone.filename);
        assert_eq!(got["result"]["file"]["content"], phone.content);

        let none = reply(&engine, &ask.replace("\"i1\"", "\"i2\""));
        assert_eq!(none["result"]["outcome"], "noSets", "{none}");
        assert!(none["result"].get("file").is_none());
    }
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

/// The GPX text with its export stamp line left out, which carries the time the file was made.
fn without_export_stamp(gpx: &str) -> String {
    gpx.lines()
        .filter(|l| !l.contains("<desc>Exported"))
        .collect::<Vec<_>>()
        .join("\n")
}

/// Expected behaviour: the route and section GPX the browser saves is the file the phone's share
/// writes for the same line and sport, with or without a sport.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_route_and_section_gpx_the_browser_saves_is_the_phones_file() {
    use crate::persistence::export::{route_gpx_file_from, section_gpx_file_from};

    let engine = engine_with_a_route_and_a_section();
    for (method, id, sport) in [
        ("export.routeGpx", "g1", Some("Ride")),
        ("export.routeGpx", "g1", None),
        ("export.sectionGpx", "s1", Some("Ride")),
        ("export.sectionGpx", "s1", None),
    ] {
        let params = match sport {
            Some(sport) => format!(r#"{{"id":"{id}","sport":"{sport}"}}"#),
            None => format!(r#"{{"id":"{id}"}}"#),
        };
        let got = reply(
            &engine,
            &format!(r#"{{"id":1,"method":"{method}","params":{params}}}"#),
        );
        let phone = if method == "export.routeGpx" {
            route_gpx_file_from(&engine.db, id, sport)
        } else {
            section_gpx_file_from(&engine.db, id, sport)
        }
        .expect("the phone's writer")
        .unwrap_or_else(|| panic!("{method} {id}: the phone wrote no file"));

        let content = got["result"]["file"]["content"]
            .as_str()
            .unwrap_or_else(|| panic!("{method} answered {got}"));
        assert_eq!(
            without_export_stamp(content),
            without_export_stamp(&phone.content),
            "{method} {id} {sport:?}"
        );
        assert_eq!(
            got["result"]["file"]["filename"], phone.filename,
            "{method}"
        );
    }
}

/// Expected behaviour: the route and section FIT the browser saves is the course the phone's share
/// writes, carrying the same points. The course's start is the wall clock, so the bytes change
/// from one second to the next and the points are compared instead.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_route_and_section_fit_the_browser_saves_is_the_phones_course() {
    use crate::fit::parse::parse_fit_track;
    use crate::persistence::export::{route_fit_course_from, section_fit_course_from};
    use base64::Engine as _;

    let engine = engine_with_a_route_and_a_section();
    for (method, id) in [("export.routeFit", "g1"), ("export.sectionFit", "s1")] {
        let got = reply(
            &engine,
            &format!(r#"{{"id":1,"method":"{method}","params":{{"id":"{id}","sport":"Ride"}}}}"#),
        );
        let phone = if method == "export.routeFit" {
            route_fit_course_from(&engine.db, id, Some("Ride"))
        } else {
            section_fit_course_from(&engine.db, id, Some("Ride"))
        }
        .expect("the phone's writer")
        .unwrap_or_else(|| panic!("{method} {id}: the phone wrote no course"));

        let bytes = base64::engine::general_purpose::STANDARD
            .decode(
                got["result"]["file"]["content"]
                    .as_str()
                    .unwrap_or_else(|| panic!("{method} answered {got}")),
            )
            .expect("base64 FIT bytes");
        assert_eq!(
            got["result"]["file"]["filename"], phone.filename,
            "{method}"
        );
        let track = parse_fit_track(&bytes).expect("a FIT course");
        assert!(!track.is_empty(), "{method} carries no points");
        assert_eq!(
            track,
            parse_fit_track(&phone.content).expect("the phone's course"),
            "{method}"
        );
    }
}

/// Expected behaviour: a route or section that is not in the library is an error for each export,
/// and a section with no stored line has no file to save and answers null rather than an error.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_unknown_route_or_section_is_an_error_and_an_empty_line_has_no_file() {
    let engine = engine_with_a_route_and_a_section();
    for (method, error) in [
        ("export.routeGpx", "unknown route"),
        ("export.routeFit", "unknown route"),
        ("export.sectionGpx", "unknown section"),
        ("export.sectionFit", "unknown section"),
    ] {
        let got = reply(
            &engine,
            &format!(r#"{{"id":1,"method":"{method}","params":{{"id":"nope"}}}}"#),
        );
        assert!(
            got.get("result").is_none(),
            "{method} answered {got} for an unknown id"
        );
        assert!(
            got["error"].as_str().unwrap_or_default().contains(error),
            "{method} answered {got}"
        );
    }

    engine
        .db
        .execute(
            "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                distance_meters, disabled, version, source_activity_id)
             VALUES ('s2', 'auto', 'Empty line', 'Ride', '[]', 0.0, 0, 1, NULL)",
            [],
        )
        .expect("section");
    for method in ["export.sectionGpx", "export.sectionFit"] {
        let got = reply(
            &engine,
            &format!(r#"{{"id":1,"method":"{method}","params":{{"id":"s2","sport":"Ride"}}}}"#),
        );
        assert_eq!(
            got["result"]["file"],
            Value::Null,
            "{method} answered {got}"
        );
    }
}

fn geo_text(engine: &PersistentEngine, method: &str, params: &str) -> String {
    let got = reply(
        engine,
        &format!(r#"{{"id":1,"method":"{method}","params":{params}}}"#),
    );
    got["result"]["text"]
        .as_str()
        .unwrap_or_else(|| panic!("{method} answered {got}"))
        .to_string()
}

/// Expected behaviour: the route's line is the stored representative's
/// track written as a line feature, byte for byte; an unknown group is the
/// empty collection.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_route_line_is_the_stored_representative() {
    let engine = engine_with_a_route_and_a_section();
    let representative = engine
        .get_representative_route("g1")
        .expect("representative");
    assert_eq!(
        geo_text(&engine, "geo.route", r#"{"groupId":"g1"}"#),
        crate::basemap::line_feature(&representative)
    );
    let empty = r#"{"type":"FeatureCollection","features":[]}"#;
    assert_eq!(
        geo_text(&engine, "geo.route", r#"{"groupId":"nope"}"#),
        empty
    );
    assert_eq!(
        geo_text(&engine, "geo.routeLatest", r#"{"groupId":"nope"}"#),
        empty
    );
}

/// Expected behaviour: the latest ride is the group's newest member by date,
/// written as its stored track.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_latest_ride_is_the_newest_member_of_the_group() {
    let engine = engine_with_a_route_and_a_section();
    // r2 is a day newer than r1; give it a distinct track.
    let shifted: Vec<crate::GpsPoint> = (0..60)
        .map(|i| crate::GpsPoint {
            latitude: 46.0 + f64::from(i) * 0.001,
            longitude: 7.5,
            elevation: None,
        })
        .collect();
    let mut engine = engine;
    engine
        .add_activity("r2".into(), shifted, "Ride".into())
        .expect("retrack r2");
    let latest = engine.get_gps_track("r2").expect("r2 track");
    assert_eq!(
        geo_text(&engine, "geo.routeLatest", r#"{"groupId":"g1"}"#),
        crate::basemap::line_feature(&latest)
    );
}

/// Scenario: a route group of two attempts, one of which holds no track.
///
/// Expected behaviour: one `LineString` per member with a stored track, each
/// the stored track written as the track read writes it and carrying the
/// activity id; a member with no track is left out; an unknown group is the
/// empty collection.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_route_attempts_are_every_members_stored_track() {
    let engine = engine_with_a_route_and_a_section();
    let layer: Value = serde_json::from_str(&geo_text(
        &engine,
        "geo.routeAttempts",
        r#"{"groupId":"g1"}"#,
    ))
    .expect("GeoJSON");
    let features = layer["features"].as_array().unwrap();
    let mut ids: Vec<&str> = features
        .iter()
        .map(|f| f["properties"]["activityId"].as_str().unwrap())
        .collect();
    ids.sort_unstable();
    assert_eq!(ids, ["r1", "r2"]);
    for feature in features {
        let id = feature["properties"]["activityId"].as_str().unwrap();
        let track = engine.get_gps_track(id).unwrap();
        let want: Value = serde_json::from_str(&crate::basemap::line_feature(&track)).unwrap();
        assert_eq!(feature["geometry"], want["geometry"]);
    }

    engine
        .db
        .execute("DELETE FROM gps_tracks WHERE activity_id = 'r2'", [])
        .expect("an attempt with no track");
    let layer: Value = serde_json::from_str(&geo_text(
        &engine,
        "geo.routeAttempts",
        r#"{"groupId":"g1"}"#,
    ))
    .unwrap();
    assert_eq!(layer["features"].as_array().unwrap().len(), 1);

    let empty = r#"{"type":"FeatureCollection","features":[]}"#;
    assert_eq!(
        geo_text(&engine, "geo.routeAttempts", r#"{"groupId":"nope"}"#),
        empty
    );
}

/// Scenario: a section with passes by two activities, and one by an activity
/// that holds no track.
///
/// Expected behaviour: one `LineString` per pass with a track, sliced at the
/// stored track's positions `start_index` to `end_index` inclusive and thinned
/// to the collection tolerance, with the
/// activity id, direction and distance; the pass with no track is left out
/// and counted in the collection's `withoutTrack`.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn section_passes_are_sliced_from_each_stored_track() {
    let mut engine = engine_with_a_route_and_a_section();
    engine
        .add_activity(
            "gone".into(),
            vec![crate::GpsPoint::new(46.0, 7.0); 6],
            "Ride".into(),
        )
        .expect("an activity");
    engine
        .db
        .execute("DELETE FROM gps_tracks WHERE activity_id = 'gone'", [])
        .expect("an activity with no track");
    engine
        .db
        .execute("UPDATE section_activities SET excluded = 0, start_index = 10, end_index = 20 WHERE activity_id = 'r2'", [])
        .expect("r2 pass");
    engine
        .db
        .execute(
            "INSERT INTO section_activities (section_id, activity_id, direction,
                 start_index, end_index, distance_meters, lap_time, lap_pace, excluded)
             VALUES ('s1', 'gone', 'reverse', 0, 5, 100.0, 20.0, 5.0, 0)",
            [],
        )
        .expect("a pass with no track");

    let text = geo_text(&engine, "geo.sectionPasses", r#"{"sectionId":"s1"}"#);

    let layer: Value = serde_json::from_str(&text).expect("GeoJSON");
    assert_eq!(layer["properties"]["withoutTrack"], 1);
    let features = layer["features"].as_array().unwrap();
    assert_eq!(features.len(), 2);
    for (feature, (activity, from, to)) in features
        .iter()
        .zip([("r1", 0usize, 40usize), ("r2", 10, 20)])
    {
        let track = engine.get_gps_track(activity).unwrap();
        let slice =
            crate::basemap::line_feature(&crate::basemap::for_collection(&track[from..=to]));
        let want: Value = serde_json::from_str(&slice).unwrap();
        assert_eq!(feature["geometry"], want["geometry"]);
        assert_eq!(feature["properties"]["activityId"], activity);
        assert_eq!(feature["properties"]["direction"], "same");
        assert!(feature["properties"]["distanceMeters"].is_number());
    }
}

/// Expected behaviour: the section's line carries its id, name and palette;
/// an unknown section is the empty collection for both reads.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_section_line_carries_its_identity() {
    let engine = engine_with_a_route_and_a_section();
    let layer: Value =
        serde_json::from_str(&geo_text(&engine, "geo.section", r#"{"sectionId":"s1"}"#)).unwrap();
    let features = layer["features"].as_array().unwrap();
    assert_eq!(features.len(), 1);
    assert_eq!(features[0]["properties"]["id"], "s1");
    assert_eq!(features[0]["properties"]["name"], "Lake climb");
    assert_eq!(
        features[0]["properties"]["palette"],
        crate::basemap::palette_key("s1")
    );
    let empty = json!({"type":"FeatureCollection","features":[]});
    for method in ["geo.section", "geo.sectionPasses"] {
        let got: Value =
            serde_json::from_str(&geo_text(&engine, method, r#"{"sectionId":"nope"}"#)).unwrap();
        assert_eq!(got["features"], empty["features"], "{method}");
    }
}

/// Scenario: a watch asks for one section's line, capped and packed, because it holds a few
/// hundred points at most and parses a message with no decompression.
///
/// Expected behaviour: asked with `maxPoints` and `packed`, the reply carries the line as one
/// integer array that decodes to the same number of points as the line strided to the same cap,
/// each within 1e-5 degree and 1 m of it, in no more bytes than the cap packs to at worst; asked
/// with neither, the reply is the GeoJSON it has always been, with no packed line.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_packed_section_line_is_capped_and_small() {
    let engine = engine_with_a_route_and_a_section();
    // A riding-pace climb, about 8 m a point: 5.7 m north, 5.7 m east and 0.8 m up each step.
    let climb: Vec<[f64; 3]> = (0..720)
        .map(|i| {
            let i = f64::from(i);
            [46.0 + i * 0.0000508, 7.0 + i * 0.0000732, 400.0 + i * 0.8]
        })
        .collect();
    engine
        .db
        .execute(
            "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                distance_meters, disabled, version, source_activity_id)
             VALUES ('climb', 'auto', 'Long climb', 'Ride', ?1, 2400.0, 0, 1, NULL)",
            [serde_json::to_string(&climb).unwrap()],
        )
        .expect("a 720-point section");

    let got = reply(
        &engine,
        r#"{"id":1,"method":"geo.section","params":{"sectionId":"climb","maxPoints":64,"packed":true}}"#,
    );
    let packed = got["result"]["packedLine"]
        .as_array()
        .unwrap_or_else(|| panic!("geo.section answered {got}"));
    let ints: Vec<i32> = packed
        .iter()
        .map(|v| i32::try_from(v.as_i64().unwrap()).unwrap())
        .collect();
    // The worst the 64-point cap packs to: the header `[64,1`, the absolute first point at its
    // widest (lat 4600000, lng 700000, elevation 400), then 63 points of three deltas, each value
    // a comma, a sign and up to four digits.
    let worst = "[64,1,4600000,700000,400".len() + 189 * ",-9999".len() + "]".len();
    let bytes = serde_json::to_string(packed).unwrap().len();
    assert!(bytes <= worst, "{bytes} bytes, past the worst of {worst}");

    let decoded = crate::persistence::codec::unpack_line(&ints).expect("a packed line");
    let line: Vec<crate::GpsPoint> = climb
        .iter()
        .map(|p| crate::GpsPoint {
            latitude: p[0],
            longitude: p[1],
            elevation: Some(p[2]),
        })
        .collect();
    let want = crate::persistence::screens::capped_line(&line, 64);
    assert_eq!(decoded.len(), want.len());
    for (d, w) in decoded.iter().zip(&want) {
        assert!((d.latitude - w.latitude).abs() <= 1e-5);
        assert!((d.longitude - w.longitude).abs() <= 1e-5);
        assert!((d.elevation.unwrap() - w.elevation.unwrap()).abs() <= 1.0);
    }

    let plain = reply(
        &engine,
        r#"{"id":1,"method":"geo.section","params":{"sectionId":"s1"}}"#,
    );
    assert!(plain["result"].get("packedLine").is_none());
    assert!(
        plain["result"]["text"]
            .as_str()
            .unwrap()
            .contains("FeatureCollection")
    );
}

/// Scenario: the page draws one stored geometry version of a section under the section.
///
/// Expected behaviour: a version's line is that version's stored points as one line feature
/// carrying the section id and the version, not the section's current line; an unknown version
/// or section is the empty collection; a version that is not a whole number is refused.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_stored_version_is_drawn_as_its_own_line() {
    let mut engine = engine_with_a_route_and_a_section();
    let id = create_a_section(&mut engine, 5, 30);
    written(
        &mut engine,
        &format!(
            r#"{{"id":3,"method":"section.editBounds","params":{{"id":"{id}","edit":"trim","startIndex":0,"endIndex":10}}}}"#
        ),
    );
    let first = engine.section_geometry_versions(&id)[0].version;
    let ask = format!(r#"{{"sectionId":"{id}","version":{first}}}"#);
    let layer: Value =
        serde_json::from_str(&geo_text(&engine, "geo.sectionVersion", &ask)).unwrap();
    let features = layer["features"].as_array().unwrap();
    assert_eq!(features.len(), 1);
    assert_eq!(features[0]["properties"]["id"], id.as_str());
    assert_eq!(features[0]["properties"]["version"], first);
    let stored = engine
        .section_geometry_polyline(&id, first)
        .expect("the stored version");
    assert_eq!(
        features[0]["geometry"]["coordinates"]
            .as_array()
            .unwrap()
            .len(),
        stored.len()
    );
    assert_ne!(
        features[0]["geometry"]["coordinates"]
            .as_array()
            .unwrap()
            .len(),
        polyline_of(&engine, &id).len() / 2,
        "the line is the stored version, not the current one"
    );

    let empty = json!([]);
    for ask in [
        format!(r#"{{"sectionId":"{id}","version":99}}"#),
        r#"{"sectionId":"nope","version":1}"#.to_owned(),
    ] {
        let got: Value =
            serde_json::from_str(&geo_text(&engine, "geo.sectionVersion", &ask)).unwrap();
        assert_eq!(got["features"], empty, "{ask}");
    }
    let got = reply(
        &engine,
        &format!(
            r#"{{"id":1,"method":"geo.sectionVersion","params":{{"sectionId":"{id}","version":1.5}}}}"#
        ),
    );
    assert!(got.get("error").is_some(), "{got}");
}

/// Scenario: the page undoes a bounds edit by reverting to the version that was live before it:
/// the pinned one, else the newest, else the first, which the first edit stores for the line it
/// replaces.
///
/// Expected behaviour: after a trim, and after an expand made on the line a revert put back, a
/// revert to the version read before the edit puts back the line the edit replaced.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn reverting_to_the_version_live_before_an_edit_puts_the_line_back() {
    let mut engine = engine_with_a_route_and_a_section();
    let id = create_a_section(&mut engine, 5, 30);
    for edit in [
        r#""edit":"trim","startIndex":2,"endIndex":12"#,
        r#""edit":"expand","activityId":"r1","startIndex":0,"endIndex":40"#,
    ] {
        let history = result_of(&engine, "section.history", &format!(r#"{{"id":"{id}"}}"#));
        let newest = history["geometryVersions"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|version| version["version"].as_i64())
            .max();
        let live = history["pinnedVersion"].as_i64().or(newest).unwrap_or(1);
        let before = polyline_of(&engine, &id);
        written(
            &mut engine,
            &format!(r#"{{"id":3,"method":"section.editBounds","params":{{"id":"{id}",{edit}}}}}"#),
        );
        assert_ne!(polyline_of(&engine, &id), before, "{edit}");
        written(
            &mut engine,
            &format!(
                r#"{{"id":4,"method":"section.editBounds","params":{{"id":"{id}","edit":"revert","version":{live}}}}}"#
            ),
        );
        assert_eq!(polyline_of(&engine, &id), before, "{edit}");
    }
}

/// Scenario: the page lets the athlete drag a section's ends beyond its line, along the
/// track of the activity the section was cut from.
///
/// Expected behaviour: the extension track answers the reference activity, its whole stored
/// track and the inclusive indices where the section's line runs on it; a section that does not
/// exist is refused.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_extension_track_is_the_references_track_with_the_lines_range_on_it() {
    let mut engine = engine_with_a_route_and_a_section();
    let id = create_a_section(&mut engine, 5, 30);
    let got = result_of(
        &engine,
        "section.extensionTrack",
        &format!(r#"{{"id":"{id}"}}"#),
    );
    assert_eq!(got["activityId"], "r1");
    let track = crate::persistence::activities::pooled::gps_track(&engine.db, "r1")
        .expect("the stored track");
    let sent = {
        use base64::Engine as _;
        base64::engine::general_purpose::STANDARD
            .decode(got["encodedTrack"].as_str().expect("base64"))
            .expect("base64 bytes")
    };
    assert_eq!(sent, crate::persistence::codec::encode_polyline(&track));
    assert_eq!(got["sectionStartIdx"], 5);
    assert_eq!(got["sectionEndIdx"], 30);

    let refused = reply(
        &engine,
        r#"{"id":1,"method":"section.extensionTrack","params":{"id":"ghost"}}"#,
    );
    assert!(refused.get("error").is_some(), "{refused}");
}

/// The route-and-section engine with a browser linked, a second section and a
/// second named route, and one route attempt under the first route.
fn engine_for_edits() -> PersistentEngine {
    let engine = engine_with_a_route_and_a_section();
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
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn unaccepting_a_section_that_is_not_there_is_refused_and_changes_nothing() {
    let mut engine = engine_for_edits();
    send(&mut engine, "section.accept", r#"{"id":"s1"}"#);
    let got = send(&mut engine, "section.unaccept", r#"{"ids":["s1","nope"]}"#);
    assert_eq!(got["error"], "Section not found: nope");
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

const STRICTNESS: &str = r#"{"minMatchPct":61.0,"endpointThreshold":150.0}"#;
const SECTION_CONFIG: &str = r#"{"proximityThreshold":150.0,"minSectionLength":300.0,"maxSectionLength":100000.0,"minActivities":3,"divergenceThreshold":0.2}"#;

fn write_request(method: &str, params: &str) -> String {
    format!(r#"{{"id":1,"method":"{method}","params":{params}}}"#)
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_strictness_write_is_the_one_the_phone_reads_back() {
    let mut engine = engine_with_no_catalogue();
    let got = written(
        &mut engine,
        &write_request("detection.setStrictness", STRICTNESS),
    );
    assert_eq!(got["result"]["ok"], true);
    assert_eq!(engine.match_strictness(), (61.0, 150.0));
    let stored = crate::persistence::settings::match_config_from(&engine.db).unwrap();
    assert_eq!(
        (stored.min_match_percentage, stored.endpoint_threshold),
        (61.0, 150.0)
    );
    let row = &logged(&engine)[0];
    assert_eq!(row.method, "detection.setStrictness");
    assert!(row.summary.contains("61") && row.summary.contains("150"));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_strictness_the_phones_numeric_box_refuses_is_refused_and_changes_nothing() {
    let mut engine = engine_with_no_catalogue();
    let before = engine.match_strictness();
    for params in [
        r#"{"minMatchPct":101.0,"endpointThreshold":150.0}"#,
        r#"{"minMatchPct":0.0,"endpointThreshold":150.0}"#,
        r#"{"minMatchPct":60.0,"endpointThreshold":-5.0}"#,
        r#"{"minMatchPct":60.0}"#,
    ] {
        let got = written(
            &mut engine,
            &write_request("detection.setStrictness", params),
        );
        assert!(got.get("error").is_some(), "{params} answered {got}");
    }
    assert_eq!(engine.match_strictness(), before);
    assert!(logged(&engine).is_empty());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_section_config_write_is_the_config_the_phone_reads_back() {
    let mut engine = engine_with_no_catalogue();
    let got = written(
        &mut engine,
        &write_request("detection.setSectionConfig", SECTION_CONFIG),
    );
    assert_eq!(got["result"]["ok"], true);
    let stored = crate::persistence::settings::section_config_from(&engine.db).unwrap();
    assert_eq!(stored.proximity_threshold, 150.0);
    assert_eq!(stored.min_section_length, 300.0);
    assert_eq!(stored.max_section_length, 100000.0);
    assert_eq!(stored.min_activities, 3);
    assert_eq!(stored.divergence_threshold, 0.2);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_section_config_the_phone_refuses_is_refused_and_changes_nothing() {
    let mut engine = engine_with_no_catalogue();
    let before = engine.get_section_config();
    for params in [
        SECTION_CONFIG.replace("\"minActivities\":3", "\"minActivities\":0"),
        SECTION_CONFIG.replace(
            "\"proximityThreshold\":150.0",
            "\"proximityThreshold\":-1.0",
        ),
        SECTION_CONFIG.replace("\"divergenceThreshold\":0.2", "\"divergenceThreshold\":0.0"),
    ] {
        let got = written(
            &mut engine,
            &write_request("detection.setSectionConfig", &params),
        );
        assert!(got.get("error").is_some(), "{params} answered {got}");
    }
    assert_eq!(engine.get_section_config(), before);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn switching_detection_on_stores_one_and_asks_for_one_backfill_start() {
    let mut engine = engine_with_no_catalogue();
    engine.set_detection_enabled(false).unwrap();

    let off = answer_write(
        &mut engine,
        BROWSER,
        &write_request("detection.setEnabled", r#"{"enabled":false}"#),
    );
    assert!(!off.starts_backfill());

    let on = answer_write(
        &mut engine,
        BROWSER,
        &write_request("detection.setEnabled", r#"{"enabled":true}"#),
    );
    assert!(on.starts_backfill());
    assert_eq!(
        crate::persistence::settings::setting_from(&engine.db, "__detection_enabled")
            .unwrap()
            .as_deref(),
        Some("1")
    );
    assert_eq!(
        logged(&engine)[0].summary,
        "Switched route matching from off to on"
    );

    let refused = answer_write(
        &mut engine,
        BROWSER,
        &write_request("detection.setEnabled", "{}"),
    );
    assert!(!refused.starts_backfill());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_detection_read_answers_what_the_three_engine_reads_answer() {
    let mut engine = engine_with_no_catalogue();
    written(
        &mut engine,
        &write_request("detection.setStrictness", STRICTNESS),
    );
    written(
        &mut engine,
        &write_request("detection.setSectionConfig", SECTION_CONFIG),
    );
    written(
        &mut engine,
        &write_request("detection.setEnabled", r#"{"enabled":false}"#),
    );

    let got = result_of(&engine, "detection.settings", "{}");
    assert_eq!(got["enabled"], false);
    assert_eq!(got["strictness"]["minMatchPct"], 61.0);
    assert_eq!(got["strictness"]["endpointThreshold"], 150.0);
    assert_eq!(got["sectionConfig"]["proximityThreshold"], 150.0);
    assert_eq!(got["sectionConfig"]["minActivities"], 3);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_detection_write_announces_the_settings_channel() {
    use crate::observer::{recorder::Recorder, set_observer};
    let _serial = crate::test_globals::serial_global_state();
    let recorder = Recorder::new();
    set_observer(Some(recorder.clone()));
    let mut engine = engine_with_no_catalogue();
    answer_write(
        &mut engine,
        BROWSER,
        &write_request("detection.setStrictness", STRICTNESS),
    )
    .announce();
    let events = recorder.events();
    set_observer(None);
    assert_eq!(events, ["remote_wrote:settings"]);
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

fn a_fifty_kg_set() -> Value {
    json!({"reps":8,"weight":50.0,"durationSecs":null,"side":null,"warmUp":false})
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
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_picker_is_the_exercise_picker_read_in_its_own_order() {
    let engine = linked_strength_engine();
    engine
        .db
        .execute(
            "INSERT INTO activity_metrics (activity_id, name, date, distance, moving_time,
                 elapsed_time, elevation_gain, sport_type)
             VALUES ('s3', 'Bench day', ?1, 0, 0, 0, 0, 'WeightTraining')",
            [WEIGHT_TRAINING_BASE + DAY],
        )
        .expect("an activity");
    let named = crate::fit::FitExerciseSet {
        exercise_category: 0,
        exercise_name: Some(1),
        ..a_set(0, 60.0)
    };
    engine.store_exercise_sets("s3", &[named]).expect("sets");
    let got = result_of(
        &engine,
        "strength.picker",
        &format!(r#"{{"query":"","nowWallSeconds":{NOW_WALL}}}"#),
    );
    let read = crate::persistence::screens::exercise_picker_data(
        &engine.db,
        &[],
        None,
        None,
        "",
        None,
        NOW_WALL,
    )
    .expect("the picker read");
    assert_eq!(got["rows"], wire(&read.rows));
    assert_eq!(got["equipment"], wire(&read.equipment));
    assert_eq!(got["rows"][0]["category"], 0);
    assert_eq!(got["rows"][0]["name"], 1);
    assert_eq!(got["rows"][0]["lastDoneDays"], 1);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_unknown_filter_word_matches_nothing_as_it_does_on_the_phone() {
    let engine = linked_strength_engine();
    let got = result_of(
        &engine,
        "strength.picker",
        &format!(r#"{{"equipment":["no-such-kit"],"nowWallSeconds":{NOW_WALL}}}"#),
    );
    assert_eq!(got["rows"], json!([]));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn last_time_is_the_latest_sessions_working_sets_and_null_for_an_exercise_never_done() {
    let engine = linked_strength_engine();
    let got = result_of(
        &engine,
        "strength.lastTime",
        &format!(r#"{{"category":{CATEGORY},"nowWallSeconds":{NOW_WALL}}}"#),
    );
    assert_eq!(got["lastTime"]["daysAgo"], 1);
    assert_eq!(got["lastTime"]["sets"], json!([a_fifty_kg_set()]));
    let never = result_of(
        &engine,
        "strength.lastTime",
        &format!(r#"{{"category":28,"name":3,"nowWallSeconds":{NOW_WALL}}}"#),
    );
    assert_eq!(never["lastTime"], Value::Null);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_groups_are_the_recent_groups_each_with_the_sets_it_starts_from() {
    let engine = linked_strength_engine();
    let got = result_of(
        &engine,
        "strength.groups",
        &format!(r#"{{"nowWallSeconds":{NOW_WALL}}}"#),
    );
    let groups = got["groups"].as_array().expect("groups");
    let read = engine.recent_strength_groups().expect("the groups read");
    assert_eq!(groups.len(), read.len());
    assert_eq!(groups[0]["signature"], read[0].signature);
    assert_eq!(groups[0]["times"], read[0].times);
    assert_eq!(groups[0]["exercises"][0]["category"], CATEGORY);
    assert_eq!(groups[0]["exercises"][0]["sets"], json!([a_fifty_kg_set()]));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_saved_workout_is_listed_and_read_back_as_it_was_built() {
    let mut engine = linked_strength_engine();
    assert_eq!(
        result_of(&engine, "strength.workouts", "{}")["workouts"],
        json!([])
    );
    let id = saved_id(&mut engine, PUSH_WORKOUT);

    let listed = result_of(&engine, "strength.workouts", "{}");
    assert_eq!(listed["workouts"][0]["id"], id);
    assert_eq!(listed["workouts"][0]["name"], "Push");
    assert_eq!(listed["workouts"][0]["exerciseCount"], 2);
    assert_eq!(listed["workouts"][0]["setCount"], 3);

    let read = result_of(&engine, "strength.workout", &format!(r#"{{"id":"{id}"}}"#));
    let workout = &read["workout"];
    assert_eq!(workout["name"], "Push");
    assert_eq!(workout["exercises"][0]["restSecs"], 90);
    assert_eq!(workout["exercises"][0]["sets"][1]["weight"], 45.0);
    assert_eq!(workout["exercises"][1]["name"], 1);
    assert_eq!(workout["exercises"][1]["sets"][0]["durationSecs"], 30.0);
    assert_eq!(workout["groups"], json!([{"groupNo":1,"restSecs":120}]));

    let stored = engine
        .get_strength_session(&id)
        .expect("read")
        .expect("stored");
    assert_eq!(
        stored.kind,
        crate::persistence::strength_sessions::SessionKind::Saved
    );
    assert!(stored.exercises[0].sets.iter().all(|set| !set.done));
    assert_eq!(stored.exercises[0].sets[0].planned_reps, Some(8));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn saving_with_an_id_replaces_that_workout_and_keeps_one_row() {
    let mut engine = linked_strength_engine();
    let id = saved_id(&mut engine, PUSH_WORKOUT);
    let again = format!(
        r#"{{"id":"{id}","name":"Push B","exercises":[{{"category":7,"sets":[{{"reps":5,"weight":60.0}}]}}],"groups":[]}}"#
    );
    assert_eq!(saved_id(&mut engine, &again), id);
    let listed = result_of(&engine, "strength.workouts", "{}");
    assert_eq!(listed["workouts"].as_array().unwrap().len(), 1);
    assert_eq!(listed["workouts"][0]["name"], "Push B");
    assert_eq!(listed["workouts"][0]["setCount"], 1);
}

const SETUP: &str = r#"{"bars":[{"kind":"dumbbellHandle","weight":6.0,"count":2},{"kind":"barbell","weight":20.0,"count":1}],"plates":[{"weight":5.0,"count":8},{"weight":1.25,"count":4}],"fixed":[{"kind":"kettlebell","weight":16.0,"count":1}]}"#;

fn set_equipment(engine: &mut PersistentEngine, ask: &str) -> Value {
    written(engine, &write_request("strength.setEquipment", ask))
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_equipment_setup_written_is_the_one_read_back() {
    let mut engine = linked_strength_engine();
    let empty = result_of(&engine, "strength.equipment", "{}");
    assert_eq!(empty["weightSymbol"], "kg");
    assert_eq!(empty["setup"], Value::Null);

    assert_eq!(set_equipment(&mut engine, SETUP)["result"]["ok"], true);
    assert_eq!(
        result_of(&engine, "strength.equipment", "{}")["setup"],
        serde_json::from_str::<Value>(SETUP).unwrap()
    );

    let zero = set_equipment(
        &mut engine,
        r#"{"bars":[],"plates":[{"weight":2.5,"count":0}],"fixed":[]}"#,
    );
    let why = zero["error"].as_str().unwrap();
    assert!(why.contains("plates[0].count"), "{why}");
    assert_eq!(
        result_of(&engine, "strength.equipment", "{}")["setup"],
        serde_json::from_str::<Value>(SETUP).unwrap()
    );

    let cleared = set_equipment(&mut engine, r#"{"bars":[],"plates":[],"fixed":[]}"#);
    assert_eq!(cleared["result"]["ok"], true);
    assert_eq!(
        result_of(&engine, "strength.equipment", "{}")["setup"],
        Value::Null
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_equipment_document_is_taken_as_the_phone_wrote_it() {
    let mut engine = linked_strength_engine();
    set_equipment(&mut engine, SETUP);
    let document = crate::persistence::export::strength::equipment_setup_json(&engine.db).unwrap();
    set_equipment(&mut engine, r#"{"bars":[],"plates":[],"fixed":[]}"#);

    let ask = json!({ "document": document }).to_string();
    assert_eq!(set_equipment(&mut engine, &ask)["result"]["ok"], true);
    assert_eq!(
        result_of(&engine, "strength.equipment", "{}")["setup"],
        serde_json::from_str::<Value>(SETUP).unwrap()
    );

    let bad = json!({ "document": "{}" }).to_string();
    let why = set_equipment(&mut engine, &bad)["error"].to_string();
    assert!(why.contains("format"), "{why}");
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_pound_athlete_reads_the_pounds_entered() {
    let mut engine = linked_strength_engine();
    engine
        .set_setting("veloq-unit-preference", "imperial")
        .unwrap();
    let ask = r#"{"bars":[{"kind":"barbell","weight":45.0,"count":1}],"plates":[{"weight":1.25,"count":2}],"fixed":[]}"#;
    assert_eq!(set_equipment(&mut engine, ask)["result"]["ok"], true);
    let read = result_of(&engine, "strength.equipment", "{}");
    assert_eq!(read["weightSymbol"], "lb");
    assert_eq!(read["setup"], serde_json::from_str::<Value>(ask).unwrap());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_save_is_refused_for_an_empty_name_or_an_id_that_is_not_a_saved_workout() {
    let mut engine = linked_strength_engine();
    let empty = written(
        &mut engine,
        &write_request(
            "strength.saveWorkout",
            r#"{"name":"  ","exercises":[],"groups":[]}"#,
        ),
    );
    assert!(empty.get("error").is_some(), "{empty}");
    let missing = written(
        &mut engine,
        &write_request(
            "strength.saveWorkout",
            r#"{"id":"s1","name":"Over a ride","exercises":[],"groups":[]}"#,
        ),
    );
    assert!(missing.get("error").is_some(), "{missing}");
    assert_eq!(
        result_of(&engine, "strength.workouts", "{}")["workouts"],
        json!([])
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_saved_workout_is_renamed_and_deleted_without_touching_the_library() {
    let mut engine = linked_strength_engine();
    let id = saved_id(&mut engine, PUSH_WORKOUT);
    let renamed = written(
        &mut engine,
        &write_request(
            "strength.renameWorkout",
            &format!(r#"{{"id":"{id}","name":"Upper"}}"#),
        ),
    );
    assert!(renamed.get("error").is_none(), "{renamed}");
    assert_eq!(
        result_of(&engine, "strength.workouts", "{}")["workouts"][0]["name"],
        "Upper"
    );
    let deleted = written(
        &mut engine,
        &write_request("strength.deleteWorkout", &format!(r#"{{"id":"{id}"}}"#)),
    );
    assert!(deleted.get("error").is_none(), "{deleted}");
    assert_eq!(
        result_of(&engine, "strength.workouts", "{}")["workouts"],
        json!([])
    );
    let gone = written(
        &mut engine,
        &write_request("strength.deleteWorkout", &format!(r#"{{"id":"{id}"}}"#)),
    );
    assert!(gone.get("error").is_some(), "{gone}");
    assert_eq!(
        result_of(
            &engine,
            "strength.lastTime",
            &format!(r#"{{"category":{CATEGORY},"nowWallSeconds":{NOW_WALL}}}"#)
        )["lastTime"]["sets"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_deleted_workout_comes_back_through_restore_with_its_place_in_the_list() {
    let mut engine = linked_strength_engine();
    let id = saved_id(&mut engine, PUSH_WORKOUT);
    let row = result_of(&engine, "strength.workouts", "{}")["workouts"][0].clone();
    let workout =
        result_of(&engine, "strength.workout", &format!(r#"{{"id":"{id}"}}"#))["workout"].clone();
    let deleted = written(
        &mut engine,
        &write_request("strength.deleteWorkout", &format!(r#"{{"id":"{id}"}}"#)),
    );
    assert!(deleted.get("error").is_none(), "{deleted}");

    let ask = json!({
        "id": workout["id"],
        "name": workout["name"],
        "exercises": workout["exercises"],
        "groups": workout["groups"],
        "createdAt": row["createdAt"],
        "lastUsedAt": row["lastUsedAt"],
    });
    let restored = written(
        &mut engine,
        &write_request("strength.restoreWorkout", &ask.to_string()),
    );
    assert!(restored.get("error").is_none(), "{restored}");
    assert_eq!(
        result_of(&engine, "strength.workouts", "{}")["workouts"][0],
        row
    );
    assert_eq!(
        result_of(&engine, "strength.workout", &format!(r#"{{"id":"{id}"}}"#))["workout"],
        workout
    );
    let again = written(
        &mut engine,
        &write_request("strength.restoreWorkout", &ask.to_string()),
    );
    assert!(again.get("error").is_some(), "{again}");
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_workout_deleted_through_the_link_is_listed_and_recovered_on_the_phone() {
    let mut engine = linked_strength_engine();
    let id = saved_id(&mut engine, PUSH_WORKOUT);
    let deleted = written(
        &mut engine,
        &write_request("strength.deleteWorkout", &format!(r#"{{"id":"{id}"}}"#)),
    );
    assert!(deleted.get("error").is_none(), "{deleted}");

    let after_delete = crate::objects::strength_live::start_data(&engine.db, NOW_WALL).unwrap();
    assert!(after_delete.workouts.is_empty());
    assert_eq!(after_delete.removed.len(), 1);
    assert_eq!(after_delete.removed[0].id, id);
    assert_eq!(after_delete.removed[0].name, "Push");
    assert_eq!(after_delete.removed[0].exercise_count, 2);
    assert_eq!(after_delete.removed[0].set_count, 3);

    crate::objects::strength_live::recover_workout(&mut engine, &id).unwrap();

    let after_recover = crate::objects::strength_live::start_data(&engine.db, NOW_WALL).unwrap();
    assert!(after_recover.removed.is_empty());
    assert_eq!(after_recover.workouts.len(), 1);
    assert_eq!(after_recover.workouts[0].id, id);
    assert_eq!(after_recover.workouts[0].exercise_count, 2);
    assert_eq!(after_recover.workouts[0].set_count, 3);
    let workout =
        result_of(&engine, "strength.workout", &format!(r#"{{"id":"{id}"}}"#))["workout"].clone();
    assert_eq!(workout["exercises"].as_array().map(Vec::len), Some(2));

    assert!(crate::objects::strength_live::recover_workout(&mut engine, &id).is_err());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_workout_saves_while_a_session_is_live_and_the_live_session_is_untouched() {
    use crate::persistence::strength_live::StartFrom;
    let mut engine = linked_strength_engine();
    let live = engine
        .start_live_strength_session(&StartFrom::Blank, NOW_WALL)
        .expect("a live session");
    saved_id(&mut engine, PUSH_WORKOUT);
    assert_eq!(engine.live_strength_session().expect("read"), Some(live));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_workout_read_for_an_id_that_is_not_a_saved_workout_is_null() {
    let engine = linked_strength_engine();
    let got = result_of(&engine, "strength.workout", r#"{"id":"s1"}"#);
    assert_eq!(got["workout"], Value::Null);
}

fn live_with_a_pressing_exercise(engine: &mut PersistentEngine) {
    use crate::persistence::strength_live::{LiveEdit, StartFrom};
    engine
        .start_live_strength_session(&StartFrom::Blank, NOW_WALL)
        .expect("a live session");
    for edit in [
        LiveEdit::AddExercise {
            category: 7,
            name: None,
        },
        LiveEdit::Begin,
    ] {
        engine
            .edit_live_strength_session(&edit, NOW_WALL)
            .expect("an edit");
    }
    let mut session = engine.live_strength_session().unwrap().unwrap();
    session.exercises[0].sets = ["40.0", "40.0", "40.0"]
        .iter()
        .map(|kg| crate::persistence::strength_sessions::SessionSet {
            reps: Some(8),
            weight_kg: kg.parse().ok(),
            ..Default::default()
        })
        .collect();
    engine.save_strength_session(&session).expect("sets");
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_live_read_is_null_with_no_session_and_the_session_with_its_focus_when_one_is_live() {
    let mut engine = linked_strength_engine();
    let none = result_of(&engine, "strength.live", "{}");
    assert_eq!(none["session"], Value::Null);
    assert_eq!(none["focus"], Value::Null);

    live_with_a_pressing_exercise(&mut engine);
    let live = result_of(&engine, "strength.live", "{}");
    assert_eq!(
        live["session"]["exercises"][0]["sets"]
            .as_array()
            .unwrap()
            .len(),
        3
    );
    assert_eq!(live["session"]["begun"], true);
    assert_eq!(live["focus"]["phase"], "set");
    assert_eq!(live["focus"]["current"]["setNumber"], 1);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_tick_through_the_link_completes_the_set_in_the_engine_and_the_answer_carries_it() {
    let mut engine = linked_strength_engine();
    live_with_a_pressing_exercise(&mut engine);
    let got = written(
        &mut engine,
        &write_request(
            "strength.liveEdit",
            r#"{"edit":{"kind":"completeSet","exercise":0,"set":0}}"#,
        ),
    );
    assert!(got.get("error").is_none(), "{got}");
    assert_eq!(
        got["result"]["session"]["exercises"][0]["sets"][0]["done"],
        true
    );
    let held = engine.live_strength_session().unwrap().unwrap();
    assert!(held.exercises[0].sets[0].done);
    assert!(!held.exercises[0].sets[1].done);
    let read = result_of(&engine, "strength.live", "{}");
    assert_eq!(read["session"], got["result"]["session"]);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_weight_change_through_the_link_flows_down_the_sets_that_held_the_value() {
    let mut engine = linked_strength_engine();
    live_with_a_pressing_exercise(&mut engine);
    written(
        &mut engine,
        &write_request(
            "strength.liveEdit",
            r#"{"edit":{"kind":"completeSet","exercise":0,"set":0}}"#,
        ),
    );
    let got = written(
        &mut engine,
        &write_request(
            "strength.liveEdit",
            r#"{"edit":{"kind":"setWeightEntered","exercise":0,"set":1,"value":45.0}}"#,
        ),
    );
    assert!(got.get("error").is_none(), "{got}");
    let sets = &got["result"]["session"]["exercises"][0]["sets"];
    assert_eq!(sets[0]["weightKg"], 40.0);
    assert_eq!(sets[1]["weightKg"], 45.0);
    assert_eq!(sets[2]["weightKg"], 45.0);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_live_write_with_no_session_is_refused_with_a_reason() {
    let mut engine = linked_strength_engine();
    let got = written(
        &mut engine,
        &write_request("strength.liveEdit", r#"{"edit":{"kind":"startRest"}}"#),
    );
    let error = got["error"].as_str().expect("a refusal");
    assert!(error.contains("no strength session is live"), "{error}");
    assert!(engine.live_strength_session().unwrap().is_none());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_refused_live_edit_leaves_the_session_and_logs_nothing() {
    let mut engine = linked_strength_engine();
    live_with_a_pressing_exercise(&mut engine);
    let before = engine.live_strength_session().unwrap();
    let got = written(
        &mut engine,
        &write_request(
            "strength.liveEdit",
            r#"{"edit":{"kind":"completeSet","exercise":0,"set":9}}"#,
        ),
    );
    assert!(got.get("error").is_some(), "{got}");
    assert_eq!(engine.live_strength_session().unwrap(), before);
}

/// The exercise `s1`'s file gives every set of `linked_strength_engine`.
fn file_exercise_name() -> String {
    crate::strength::muscles::exercise_display_name(CATEGORY, None)
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_correction_over_the_link_changes_the_named_sets_and_the_read_shows_them() {
    let mut engine = linked_strength_engine();
    let got = written(
        &mut engine,
        &write_request(
            "strength.correctSets",
            r#"{"activityId":"s1","setOrders":[1],"category":28,"name":3}"#,
        ),
    );
    assert!(got.get("error").is_none(), "{got}");
    assert_eq!(
        got["result"]["sets"][1]["displayName"],
        crate::strength::muscles::exercise_display_name(28, Some(3))
    );
    assert_eq!(
        got["result"]["sets"][1]["recordedDisplayName"],
        file_exercise_name()
    );
    assert_eq!(got["result"]["sets"][0]["recordedDisplayName"], Value::Null);

    let read = result_of(&engine, "activity.exerciseSets", r#"{"id":"s1"}"#);
    assert_eq!(
        read["sets"][1]["displayName"],
        got["result"]["sets"][1]["displayName"]
    );
    assert_eq!(read["sets"][1]["recordedDisplayName"], file_exercise_name());
    let row = &logged(&engine)[0];
    assert_eq!(row.method, "strength.correctSets");
    assert_eq!(row.target_id, "s1");
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_correction_of_a_session_the_phone_recorded_is_refused_and_changes_nothing() {
    let mut engine = linked_strength_engine();
    engine
        .db
        .execute(
            "INSERT INTO strength_sessions (id, kind, activity_key, started_at, ended_at, created_at)
             VALUES ('phone-1', 'finished', 's1', 1, 2, 3)",
            [],
        )
        .expect("a phone session");
    let before = result_of(&engine, "activity.exerciseSets", r#"{"id":"s1"}"#);

    let got = written(
        &mut engine,
        &write_request(
            "strength.correctSets",
            r#"{"activityId":"s1","setOrders":[1],"category":28,"name":3}"#,
        ),
    );

    assert!(
        got["error"]
            .as_str()
            .is_some_and(|error| error.contains("recorded on the phone")),
        "{got}"
    );
    assert_eq!(
        result_of(&engine, "activity.exerciseSets", r#"{"id":"s1"}"#),
        before
    );
    assert!(logged(&engine).is_empty());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_revert_over_the_link_puts_the_watch_exercise_back() {
    let mut engine = linked_strength_engine();
    written(
        &mut engine,
        &write_request(
            "strength.correctSets",
            r#"{"activityId":"s1","setOrders":[0,1],"category":28,"name":3}"#,
        ),
    );

    let got = written(
        &mut engine,
        &write_request(
            "strength.revertSets",
            r#"{"activityId":"s1","setOrders":[1]}"#,
        ),
    );

    assert!(got.get("error").is_none(), "{got}");
    assert_eq!(
        got["result"]["sets"][1]["displayName"],
        file_exercise_name()
    );
    assert_eq!(got["result"]["sets"][1]["recordedDisplayName"], Value::Null);
    assert_eq!(
        got["result"]["sets"][0]["displayName"],
        crate::strength::muscles::exercise_display_name(28, Some(3))
    );
    assert_eq!(logged(&engine)[0].method, "strength.revertSets");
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

fn add_a_second_section(engine: &PersistentEngine) {
    engine
        .db
        .execute(
            "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                distance_meters, disabled, version, source_activity_id)
             VALUES ('s2', 'auto', 'Lake descent', 'Ride', '[[46.0,7.0],[46.0005,7.0]]', 400.0, 0, 1, NULL)",
            [],
        )
        .expect("section");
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

/// Scenario: the page cuts a section by hand on the phone's library, and
/// nothing else is written after it, so no detect runs to rank the catalogue.
///
/// Expected behaviour: once the write is announced the new section carries
/// both scores, as a cut on the phone does.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_section_cut_from_the_page_is_ranked_once_announced() {
    let _serial = crate::test_globals::serial_global_state();
    let _tmp = crate::test_globals::seeded_global_engine();
    let request = r#"{"id":1,"method":"section.create","params":{"activityId":"a0","startIndex":0,"endIndex":7,"sport":"Ride"}}"#;
    let answered =
        crate::persistence::with_persistent_engine(|engine| answer_write(engine, BROWSER, request))
            .expect("engine");
    let reply: Value = serde_json::from_str(&answered.announce()).expect("a reply");
    let id = reply["result"]["sectionId"]
        .as_str()
        .unwrap_or_else(|| panic!("section.create answered {reply}"))
        .to_owned();
    let (pooled, sport): (Option<f64>, Option<f64>) =
        crate::persistence::with_persistent_engine(|engine| {
            engine
                .db
                .query_row(
                    "SELECT rank_score, sport_rank_score FROM sections WHERE id = ?1",
                    [&id],
                    |row| Ok((row.get(0)?, row.get(1)?)),
                )
                .expect("the section is stored")
        })
        .expect("engine");
    assert!(
        pooled.is_some() && sport.is_some(),
        "the cut left the section unranked: {pooled:?}, {sport:?}"
    );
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
        !retirement_row_exists(&engine, &drawn),
        "nothing was archived to restore"
    );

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

fn threshold_figure(thresholds: &Value, sport: &str, field: &str) -> Value {
    thresholds["sports"]
        .as_array()
        .unwrap()
        .iter()
        .find(|entry| entry["sport"] == sport)
        .unwrap()["figures"]
        .as_array()
        .unwrap()
        .iter()
        .find(|figure| figure["field"] == field)
        .unwrap()
        .clone()
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_threshold_written_over_the_link_is_the_athletes_figure_until_cleared() {
    let mut engine = engine_with_no_catalogue();
    let before = result_of(&engine, "settings.thresholds", "{}");
    assert_eq!(
        threshold_figure(&before, "Ride", "ftp")["source"],
        Value::Null
    );
    assert_eq!(
        before["hrZoneDefaultPercents"].as_array().unwrap().len(),
        crate::persistence::screens::thresholds_screen_data(&engine.db)
            .hr_zone_default_percents
            .len()
    );

    let got = written(
        &mut engine,
        &write_request(
            "settings.setThreshold",
            r#"{"sport":"Ride","field":"ftp","value":262.0}"#,
        ),
    );
    assert_eq!(got["result"]["ok"], true);
    let set = result_of(&engine, "settings.thresholds", "{}");
    let ftp = threshold_figure(&set, "Ride", "ftp");
    assert_eq!(ftp["value"], 262.0);
    assert_eq!(ftp["source"], "athlete");
    assert_eq!(threshold_figure(&set, "Run", "ftp")["source"], Value::Null);
    let row = &logged(&engine)[0];
    assert_eq!(row.method, "settings.setThreshold");
    assert!(row.summary.contains("262"), "{}", row.summary);

    written(
        &mut engine,
        &write_request(
            "settings.setThreshold",
            r#"{"sport":"Ride","field":"ftp","value":null}"#,
        ),
    );
    let cleared = result_of(&engine, "settings.thresholds", "{}");
    assert_eq!(
        threshold_figure(&cleared, "Ride", "ftp")["source"],
        Value::Null
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_threshold_the_engine_refuses_is_refused_and_changes_nothing() {
    let mut engine = engine_with_no_catalogue();
    for params in [
        r#"{"sport":"Ride","field":"ftp","value":0.0}"#,
        r#"{"sport":"Ride","field":"ftp","value":-5.0}"#,
        r#"{"sport":"Swim","field":"ftp","value":200.0}"#,
        r#"{"sport":"Ride","field":"cadence","value":90.0}"#,
        r#"{"sport":"Ride","field":"ftp"}"#,
    ] {
        let got = written(&mut engine, &write_request("settings.setThreshold", params));
        assert!(got.get("error").is_some(), "{params} answered {got}");
    }
    let after = result_of(&engine, "settings.thresholds", "{}");
    assert_eq!(
        threshold_figure(&after, "Ride", "ftp")["source"],
        Value::Null
    );
    assert!(logged(&engine).is_empty());
}

/// Scenario: a browser sets cycling's power zones over the link, then clears
/// them, and asks for zones the phone would refuse.
///
/// Expected behaviour: the thresholds read names the athlete's bounds as the
/// athlete's until cleared, the write is logged, and a refused list changes
/// nothing.
#[test]
fn zones_written_over_the_link_are_the_athletes_until_cleared() {
    let mut engine = engine_with_no_catalogue();
    let power = |read: &Value| {
        let ride = read["sports"]
            .as_array()
            .unwrap()
            .iter()
            .find(|s| s["sport"] == "Ride")
            .unwrap()
            .clone();
        (ride["powerZones"].clone(), ride["powerZoneSource"].clone())
    };
    assert_eq!(
        power(&result_of(&engine, "settings.thresholds", "{}")).1,
        "default"
    );

    let got = written(
        &mut engine,
        &write_request(
            "settings.setZones",
            r#"{"sport":"Ride","kind":"power","upper":[50,70,85,100,115,140]}"#,
        ),
    );
    assert_eq!(got["result"]["ok"], true);
    assert_eq!(
        power(&result_of(&engine, "settings.thresholds", "{}")),
        (
            serde_json::json!([50.0, 70.0, 85.0, 100.0, 115.0, 140.0, 999.0]),
            Value::from("athlete")
        )
    );
    assert_eq!(logged(&engine)[0].method, "settings.setZones");

    for refused in [
        r#"{"sport":"Ride","kind":"power","upper":[90,80]}"#,
        r#"{"sport":"Ride","kind":"power","upper":[]}"#,
        r#"{"sport":"Swim","kind":"power","upper":[50,90]}"#,
        r#"{"sport":"Ride","kind":"cadence","upper":[50,90]}"#,
        r#"{"sport":"Ride","kind":"power"}"#,
    ] {
        let got = written(&mut engine, &write_request("settings.setZones", refused));
        assert!(got.get("error").is_some(), "{refused} answered {got}");
    }
    assert_eq!(
        power(&result_of(&engine, "settings.thresholds", "{}")).1,
        "athlete"
    );

    written(
        &mut engine,
        &write_request(
            "settings.setZones",
            r#"{"sport":"Ride","kind":"power","upper":null}"#,
        ),
    );
    assert_eq!(
        power(&result_of(&engine, "settings.thresholds", "{}")).1,
        "default"
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_display_setting_written_over_the_link_is_the_one_the_phone_reads_back() {
    let mut engine = engine_with_no_catalogue();
    let got = written(
        &mut engine,
        &write_request(
            "settings.set",
            r#"{"key":"veloq-theme-preference","value":"dark"}"#,
        ),
    );
    assert_eq!(got["result"]["ok"], true);
    assert_eq!(
        crate::persistence::settings::setting_from(&engine.db, "veloq-theme-preference")
            .unwrap()
            .as_deref(),
        Some("dark")
    );
    let read = result_of(
        &engine,
        "settings.get",
        r#"{"keys":["veloq-theme-preference"]}"#,
    );
    assert_eq!(read["values"][0]["value"], "dark");
    assert_eq!(logged(&engine)[0].method, "settings.set");
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_setting_the_link_may_not_write_or_a_value_it_does_not_take_changes_nothing() {
    let mut engine = engine_with_no_catalogue();
    for params in [
        r#"{"key":"intervals-api-key","value":"x"}"#,
        r#"{"key":"__library_id","value":"i1"}"#,
        r#"{"key":"veloq-map-preferences","value":"{}"}"#,
        r#"{"key":"veloq-theme-preference","value":"neon"}"#,
        r#"{"key":"veloq-unit-preference","value":"furlongs"}"#,
        r#"{"key":"veloq-primary-sport","value":"Curling"}"#,
        r#"{"key":"veloq-theme-preference"}"#,
    ] {
        let got = written(&mut engine, &write_request("settings.set", params));
        assert!(got.get("error").is_some(), "{params} answered {got}");
    }
    assert_eq!(
        crate::persistence::settings::setting_from(&engine.db, "veloq-theme-preference").unwrap(),
        None
    );
    assert!(logged(&engine).is_empty());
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

/// A ridden section with `count` traversals a day apart, oldest first. The
/// quickest is the one at `fastest`, never the newest.
fn engine_with_a_climb_ridden(count: usize, fastest: usize) -> PersistentEngine {
    let mut engine = engine_with_rides();
    let day = 86_400i64;
    let start = 1_700_000_000i64;
    let ids: Vec<String> = (0..count).map(|i| format!("c{i}")).collect();
    let metrics: Vec<crate::types::ActivityMetrics> = ids
        .iter()
        .enumerate()
        .map(|(i, id)| crate::types::ActivityMetrics {
            activity_id: id.clone(),
            name: format!("Ride {i}"),
            date: start + day * i as i64,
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
    for id in &ids {
        let track = (0..60)
            .map(|i| crate::GpsPoint {
                latitude: 46.0 + f64::from(i) * 0.001,
                longitude: 7.0,
                elevation: None,
            })
            .collect();
        engine
            .add_activity(id.clone(), track, "Ride".into())
            .expect("activity");
    }
    engine.set_activity_metrics(metrics).expect("metrics");
    engine
        .db
        .execute(
            "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                distance_meters, disabled, version, source_activity_id, elevation_gain_m)
             VALUES ('s1', 'auto', 'Lake climb', 'Ride', '[[46.0,7.0],[46.001,7.0]]', 800.0, 0, 1, NULL, 95.0)",
            [],
        )
        .expect("section");
    for (i, id) in ids.iter().enumerate() {
        let lap_time = if i == fastest {
            150.0f64
        } else {
            200.0 + i as f64
        };
        engine
            .db
            .execute(
                "INSERT INTO section_activities (section_id, activity_id, direction,
                     start_index, end_index, distance_meters, lap_time, lap_pace, excluded)
                 VALUES ('s1', ?1, 'same', 0, 40, 800.0, ?2, ?3, 0)",
                rusqlite::params![id, lap_time, 800.0 / lap_time],
            )
            .expect("traversal");
    }
    engine
}

fn reply_bytes(engine: &PersistentEngine, method: &str, params: &str) -> usize {
    let request = format!(r#"{{"id":1,"method":"{method}","params":{params}}}"#);
    let caller = Caller::default();
    reply_from(engine, &caller, &request).to_string().len()
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_sections_standing_is_its_best_its_newest_attempts_and_its_count_in_a_few_kilobytes() {
    let engine = engine_with_a_climb_ridden(40, 12);
    let got = result_of(
        &engine,
        "section.standing",
        r#"{"id":"s1","timeRangeDays":36500}"#,
    );
    assert_eq!(got["id"], "s1");
    assert_eq!(got["name"], "Lake climb");
    assert_eq!(got["distanceMeters"], 800.0);
    assert_eq!(got["elevationGainM"], 95.0);
    assert_eq!(got["traversalCount"], 40);
    assert_eq!(got["best"]["forward"]["activityId"], "c12");
    assert_eq!(got["best"]["forward"]["timeSecs"], 150.0);
    assert_eq!(
        got["best"]["forward"]["date"].as_f64(),
        Some((1_700_000_000i64 + 12 * 86_400) as f64)
    );
    assert!(got["best"]["reverse"].is_null());

    let recent = got["recent"].as_array().expect("recent attempts");
    assert_eq!(recent.len(), 40);
    assert_eq!(recent[0]["activityId"], "c39");
    assert_eq!(recent[1]["activityId"], "c38");
    assert_eq!(recent[0]["timeSecs"], 239.0);

    let standing = reply_bytes(
        &engine,
        "section.standing",
        r#"{"id":"s1","timeRangeDays":36500}"#,
    );
    let whole = reply_bytes(
        &engine,
        "section.performance",
        r#"{"id":"s1","timeRangeDays":36500}"#,
    );
    assert!(standing < 8 * 1024, "standing is {standing} bytes");
    assert!(whole > 70 * 1024, "performance is {whole} bytes");
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_standings_attempts_are_capped_at_a_page_and_a_limit_narrows_them() {
    let engine = engine_with_a_climb_ridden(120, 3);
    let all = result_of(
        &engine,
        "section.standing",
        r#"{"id":"s1","timeRangeDays":36500,"recentLimit":500}"#,
    );
    assert_eq!(
        all["recent"].as_array().map(Vec::len),
        Some(MAX_PAGE as usize)
    );
    assert_eq!(all["traversalCount"], 120);
    let two = result_of(
        &engine,
        "section.standing",
        r#"{"id":"s1","timeRangeDays":36500,"recentLimit":2}"#,
    );
    assert_eq!(two["recent"].as_array().map(Vec::len), Some(2));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_standings_trend_covers_the_window_the_caller_names() {
    let engine = engine_with_a_climb_ridden(40, 12);
    let wide = result_of(
        &engine,
        "section.standing",
        r#"{"id":"s1","timeRangeDays":36500}"#,
    );
    assert_eq!(wide["trend"]["forward"]["count"], 40);
    assert!(wide["trend"]["forward"]["avgTimeSecs"].as_f64().is_some());
    // The newest attempt is from 2023, so a one-day window holds none.
    let narrow = result_of(
        &engine,
        "section.standing",
        r#"{"id":"s1","timeRangeDays":1}"#,
    );
    assert_eq!(narrow["traversalCount"], 40);
    assert!(narrow["trend"]["forward"].is_null());
    assert_eq!(narrow["recent"].as_array().map(Vec::len), Some(0));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_standings_window_that_ends_before_the_attempts_holds_none_of_them() {
    let engine = engine_with_a_climb_ridden(40, 12);
    let open_ended = result_of(
        &engine,
        "section.standing",
        r#"{"id":"s1","timeRangeDays":36500,"timeRangeEnd":4102444800}"#,
    );
    assert_eq!(open_ended["trend"]["forward"]["count"], 40);
    let ended_early = result_of(
        &engine,
        "section.standing",
        r#"{"id":"s1","timeRangeDays":36500,"timeRangeEnd":86400}"#,
    );
    assert!(ended_early["trend"]["forward"].is_null());
    assert_eq!(ended_early["recent"].as_array().map(Vec::len), Some(0));
    assert_eq!(ended_early["traversalCount"], 40);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_section_nobody_has_ridden_answers_its_own_fields_and_an_unknown_id_is_an_error() {
    let engine = engine_with_a_climb_ridden(0, 0);
    let got = result_of(
        &engine,
        "section.standing",
        r#"{"id":"s1","timeRangeDays":365}"#,
    );
    assert_eq!(got["name"], "Lake climb");
    assert_eq!(got["traversalCount"], 0);
    assert!(got["best"]["forward"].is_null());
    assert_eq!(got["recent"], json!([]));
    assert!(
        error_of(
            &engine,
            "section.standing",
            r#"{"id":"nope","timeRangeDays":365}"#
        )
        .contains("unknown section")
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_activity_preview_is_its_figures_sections_route_and_a_bounded_profile_in_one_call() {
    let mut engine = engine_with_a_route_and_a_section();
    let hill: Vec<crate::GpsPoint> = (0..1000)
        .map(|i| crate::GpsPoint {
            latitude: 46.0 + f64::from(i) * 0.0001,
            longitude: 7.0,
            elevation: Some(400.0 + f64::from(i)),
        })
        .collect();
    engine
        .add_activity("hill".into(), hill, "Ride".into())
        .expect("activity");
    engine
        .db
        .execute(
            "INSERT INTO activity_metrics (activity_id, name, date, distance, moving_time,
                elapsed_time, elevation_gain, sport_type)
             VALUES ('hill', 'Hill', 1700000000, 5000.0, 1200, 1300, 999.0, 'Ride')",
            [],
        )
        .expect("metrics");
    engine
        .db
        .execute_batch(
            "INSERT INTO activity_matches (route_id, activity_id, match_percentage, direction, excluded)
             VALUES ('g1', 'r1', 100.0, 'same', 0), ('g1', 'r2', 100.0, 'same', 0)",
        )
        .expect("matches");
    engine
        .db
        .execute(
            "UPDATE activity_metrics SET moving_time = 400 WHERE activity_id = 'r2'",
            [],
        )
        .expect("a slower second outing");
    let got = result_of(&engine, "activity.preview", r#"{"id":"r1"}"#);
    assert_eq!(got["id"], "r1");
    assert_eq!(got["name"], "Loop r1");
    assert_eq!(got["sportType"], "Ride");
    assert_eq!(got["distanceMeters"], 1000.0);
    assert_eq!(got["movingTimeSecs"], 300.0);

    let detail = result_of(&engine, "activity.detail", r#"{"id":"r1"}"#);
    let encountered: Vec<&Value> = detail["encounters"]
        .as_array()
        .expect("encounters")
        .iter()
        .map(|e| &e["sectionId"])
        .collect();
    let previewed: Vec<&Value> = got["sections"]
        .as_array()
        .expect("sections")
        .iter()
        .map(|s| &s["id"])
        .collect();
    assert!(!previewed.is_empty());
    assert_eq!(previewed, encountered);
    assert_eq!(got["sections"][0]["name"], "Lake climb");
    assert_eq!(got["sections"][0]["lapTimeSecs"], 200.0);

    assert_eq!(got["route"]["id"], "g1");
    assert_eq!(got["route"]["rank"], 1);
    assert_eq!(got["route"]["attempts"], 2);

    let tall = result_of(&engine, "activity.preview", r#"{"id":"hill"}"#);
    let profile = tall["profile"].as_array().expect("profile");
    assert_eq!(profile.len(), 200);
    assert_eq!(profile[0], 400.0);
    assert_eq!(profile[199], 1399.0);
    assert!(tall["track"].as_str().is_some_and(|t| !t.is_empty()));

    let flat = result_of(&engine, "activity.preview", r#"{"id":"r2"}"#);
    assert_eq!(flat["profile"], json!([]));
    assert_eq!(flat["route"]["rank"], 2);
    assert!(error_of(&engine, "activity.preview", r#"{"id":"nope"}"#).contains("unknown activity"));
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

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_route_standing_agrees_with_the_route_performance_it_summarises() {
    let engine = engine_with_a_route_and_a_section();
    let standing = result_of(
        &engine,
        "route.standing",
        r#"{"id":"g1","timeRangeDays":36500}"#,
    );
    let whole = result_of(
        &engine,
        "route.performance",
        r#"{"id":"g1","timeRangeDays":36500}"#,
    );
    let best = &whole["performances"]["bestForwardRecord"];
    assert!(!best.is_null());
    assert_eq!(standing["id"], "g1");
    assert_eq!(
        standing["best"]["forward"]["activityId"],
        best["activityId"]
    );
    assert_eq!(standing["best"]["forward"]["timeSecs"], best["bestTime"]);
    assert_eq!(
        standing["attempts"].as_u64(),
        whole["performances"]["forwardStats"]["count"].as_u64()
    );
    assert_eq!(standing["attempts"], 2);
    assert_eq!(standing["recent"].as_array().map(Vec::len), Some(1));
    assert!(standing["trend"]["forward"]["count"].as_u64().is_some());
    assert!(
        error_of(
            &engine,
            "route.standing",
            r#"{"id":"nope","timeRangeDays":365}"#
        )
        .contains("unknown route")
    );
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
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn export_begin_carries_the_sport_and_key_lists_and_refuses_what_it_cannot_take() {
    let (_, none) = export_options(json!({"form": "decrypted"})).unwrap();
    assert_eq!(none, RideNarrowing::default());
    let (_, empty) =
        export_options(json!({"form": "decrypted", "sports": [], "keys": null})).unwrap();
    assert_eq!(empty, RideNarrowing::default());
    let (_, named) =
        export_options(json!({"form": "decrypted", "sports": ["Run"], "keys": ["a", "b"]}))
            .unwrap();
    assert_eq!(named.sports, vec!["Run".to_string()]);
    assert_eq!(named.keys, vec!["a".to_string(), "b".to_string()]);

    let unknown = export_options(json!({"form": "decrypted", "sports": ["Jogging"]})).unwrap_err();
    assert!(unknown.contains("Jogging"), "{unknown}");
    let keys: Vec<String> = (0..=MAX_NARROWING_KEYS).map(|i| format!("k{i}")).collect();
    let long = export_options(json!({"form": "decrypted", "keys": keys})).unwrap_err();
    assert!(long.contains(&MAX_NARROWING_KEYS.to_string()), "{long}");
    let exact: Vec<String> = (0..MAX_NARROWING_KEYS).map(|i| format!("k{i}")).collect();
    assert!(export_options(json!({"form": "decrypted", "keys": exact})).is_ok());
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

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_exercise_detail_gives_weights_in_the_athletes_unit_with_its_symbol() {
    let engine = engine_with_strength();
    let ask = format!(
        r#"{{"id":30,"method":"strength.exercise","params":{{"exerciseCategory":{CATEGORY}}}}}"#
    );
    let metric = reply(&engine, &ask);
    assert_eq!(metric["result"]["weightSymbol"], "kg");
    assert_eq!(
        metric["result"]["records"]["bestSet"]["bestSet"]["weight"],
        50.0
    );

    a_pound_athlete(&engine);
    let got = reply(&engine, &ask);
    let read = crate::persistence::screens::exercise_detail_data(&engine.db, CATEGORY)
        .expect("the exercise read");
    let result = &got["result"];
    assert_eq!(result["weightSymbol"], "lb");
    assert_eq!(
        result["records"]["bestSet"]["bestSet"]["weight"],
        pounds(50.0)
    );
    let session = &result["sessions"][0];
    let kg = read.sessions[0].best_set.weight_kg.expect("a weight");
    assert_eq!(session["bestSet"]["weight"], pounds(kg));
    assert_eq!(
        session["estimatedOneRepMax"],
        pounds(
            read.sessions[0]
                .estimated_one_rep_max_kg
                .expect("an estimate")
        )
    );
    assert_eq!(session["volume"], pounds(read.sessions[0].volume_kg));
    assert_eq!(session["setCount"], read.sessions[0].set_count);
    let first = &read.sessions[0].sets[0];
    assert_eq!(
        session["sets"][0]["weight"],
        pounds(first.weight_kg.expect("a weight"))
    );
    assert_eq!(session["setBestSetRecord"], true);
    assert_eq!(
        result["records"]["oneRepMax"]["value"],
        pounds(read.records.one_rep_max.as_ref().expect("a record").value)
    );
    assert_eq!(
        result["records"]["bestVolume"]["value"],
        pounds(read.records.best_volume.as_ref().expect("a record").value)
    );
    assert!(session.get("estimatedOneRepMaxKg").is_none(), "{session}");
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_strength_screen_gives_exercise_volume_in_the_athletes_unit() {
    let engine = engine_with_strength();
    a_pound_athlete(&engine);
    let got = reply(
        &engine,
        &format!(
            r#"{{"id":31,"method":"strength.screen","params":{{"nowWallSeconds":{NOW_WALL},"periodDays":7}}}}"#
        ),
    );
    let (start, end, weeks) = crate::objects::strength::screen_windows(NOW_WALL, 7, STRENGTH_WEEKS);
    let read = crate::objects::strength::strength_screen_from(&engine.db, start, end, weeks)
        .expect("the strength read");
    assert_eq!(got["result"]["weightSymbol"], "lb");
    let first = &read.exercises[0].exercises[0];
    let shown = &got["result"]["exercises"][0]["exercises"][0];
    assert_eq!(shown["volume"], pounds(first.volume_kg));
    assert!(shown.get("volumeKg").is_none(), "{shown}");
    let muscle = &got["result"]["summary"]["muscleVolumes"][0];
    assert_eq!(
        muscle["volume"],
        pounds(read.summary.muscle_volumes[0].volume_kg)
    );
    assert!(muscle.get("volumeKg").is_none(), "{muscle}");
    assert!(got["result"]["weekly"][3]["muscleVolumes"][0]["volume"].is_number());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_live_answer_gives_each_exercises_done_volume_and_the_unit_symbol() {
    let mut engine = linked_strength_engine();
    a_pound_athlete(&engine);
    engine
        .start_live_strength_session(
            &crate::persistence::strength_live::StartFrom::Activity("s1".to_string()),
            1_700_000_000,
        )
        .expect("a live session");
    let live = |engine: &PersistentEngine| {
        reply(engine, r#"{"id":32,"method":"strength.live","params":{}}"#)["result"].clone()
    };
    let before = live(&engine);
    assert_eq!(before["weightSymbol"], "lb");
    assert_eq!(before["exerciseVolumes"], json!([0.0]));

    let edit = |engine: &mut PersistentEngine, kind: &str| {
        let got = written(
            engine,
            &write_request(
                "strength.liveEdit",
                &format!(r#"{{"edit":{{"kind":"{kind}","exercise":0,"set":0}}}}"#),
            ),
        );
        assert!(got.get("error").is_none(), "{got}");
    };
    edit(&mut engine, "completeSet");
    let ticked = live(&engine);
    let weight = ticked["session"]["exercises"][0]["sets"][0]["weightKg"]
        .as_f64()
        .expect("a weight");
    let volume = ticked["exerciseVolumes"][0].as_f64().expect("a volume");
    assert!(volume > 0.0, "{ticked}");
    assert_eq!(volume, pounds(weight * 8.0));
    let warm_up = written(
        &mut engine,
        &write_request(
            "strength.liveEdit",
            r#"{"edit":{"kind":"setWarmUp","exercise":0,"set":0,"flag":true}}"#,
        ),
    );
    assert!(warm_up.get("error").is_none(), "{warm_up}");
    assert_eq!(live(&engine)["exerciseVolumes"], json!([0.0]));
    let unmarked = written(
        &mut engine,
        &write_request(
            "strength.liveEdit",
            r#"{"edit":{"kind":"setWarmUp","exercise":0,"set":0,"flag":false}}"#,
        ),
    );
    assert!(unmarked.get("error").is_none(), "{unmarked}");
    edit(&mut engine, "reopenSet");
    assert_eq!(live(&engine)["exerciseVolumes"], json!([0.0]));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_pound_athletes_workout_is_read_and_saved_in_pounds() {
    let mut engine = linked_strength_engine();
    a_pound_athlete(&engine);
    let id = saved_id(
        &mut engine,
        r#"{"name":"Press","exercises":[{"category":7,"sets":[{"reps":5,"weight":110.0}]}],"groups":[]}"#,
    );
    let stored = crate::persistence::strength_saved::saved_workout_of(&engine.db, &id)
        .expect("a read")
        .expect("the workout");
    let kg = stored.exercises[0].sets[0].weight_kg.expect("a weight");
    assert!((kg - 110.0 / 2.204_622_621_848_776).abs() < 1e-9, "{kg}");

    let got = reply(
        &engine,
        &format!(r#"{{"id":33,"method":"strength.workout","params":{{"id":"{id}"}}}}"#),
    );
    assert_eq!(
        got["result"]["workout"]["exercises"][0]["sets"][0]["weight"],
        110.0
    );
    assert_eq!(got["result"]["weightSymbol"], "lb");
    let picker = reply(
        &engine,
        r#"{"id":34,"method":"strength.picker","params":{"query":"","nowWallSeconds":1737050000}}"#,
    );
    assert_eq!(picker["result"]["weightSymbol"], "lb");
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
    let read = crate::persistence::screens::exercise_detail_data(&engine.db, CATEGORY)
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
    use super::*;
    use crate::error::with_reader;
    use crate::persistence::with_persistent_engine;
    use crate::test_globals::{init_global_engine, seeded_global_engine, serial_global_state};

    fn read(method: &str, params: &str) -> Value {
        let request = format!(r#"{{"id":9,"method":"{method}","params":{params}}}"#);
        let text = with_reader(|conn| answer_from(conn, &Caller::default(), &request))
            .expect("engine open");
        serde_json::from_str(&text).expect("json")
    }

    fn spool(method: &str, params: &str) -> Value {
        let request = format!(r#"{{"id":9,"method":"{method}","params":{params}}}"#);
        serde_json::from_str(&answer_spool(BROWSER, &request)).expect("json")
    }

    fn config() -> &'static str {
        r#"{"proximityThreshold":200.0,"minSectionLength":150.0,"maxSectionLength":200000.0,"minActivities":2,"divergenceThreshold":0.15}"#
    }

    fn start_at(lat: f64, lng: f64) -> Value {
        spool(
            "detection.previewStart",
            &format!(r#"{{"lat":{lat},"lng":{lng},"config":{}}}"#, config()),
        )
    }

    fn wait_for_end() -> Value {
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(120);
        loop {
            let got = read("detection.previewProgress", "{}");
            if got["result"]["state"] != "running" {
                return got;
            }
            assert!(std::time::Instant::now() < deadline, "preview never ended");
            std::thread::sleep(std::time::Duration::from_millis(25));
        }
    }

    fn stored() -> (String, String) {
        let settings = read("detection.settings", "{}")["result"].to_string();
        let catalogue = with_persistent_engine(|engine| {
            engine
                .db
                .query_row(
                    "SELECT COUNT(*) || ':' || COALESCE(SUM(LENGTH(id)), 0) FROM sections",
                    [],
                    |row| row.get::<_, String>(0),
                )
                .expect("catalogue")
        })
        .expect("engine");
        (settings, catalogue)
    }

    fn clear_slot() {
        use crate::poison::Recover;
        *crate::persistence::sections::preview::SECTION_PREVIEW_HANDLE.lock_recover() = None;
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_empty_library_has_no_areas_and_a_seeded_one_has_its_area() {
        let _guard = serial_global_state();
        let _tmp = init_global_engine("empty.db");
        let got = read("detection.previewAreas", r#"{"limit":5}"#);
        assert_eq!(got["result"]["areas"], json!([]), "{got}");
        drop(_tmp);

        let _tmp = seeded_global_engine();
        let got = read("detection.previewAreas", r#"{"limit":5}"#);
        let areas = got["result"]["areas"].as_array().expect("areas");
        assert!(!areas.is_empty(), "{got}");
        assert!(areas[0]["lat"].is_number() && areas[0]["binKey"].is_string());
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_live_catalogue_of_an_uncovered_point_is_none() {
        let _guard = serial_global_state();
        let _tmp = seeded_global_engine();
        let got = read("detection.previewCurrent", r#"{"lat":0.0,"lng":0.0}"#);
        assert!(got["result"]["sections"].is_null(), "{got}");
        let area = read("detection.previewAreas", r#"{"limit":1}"#)["result"]["areas"][0].clone();
        let got = read(
            "detection.previewCurrent",
            &format!(r#"{{"lat":{},"lng":{}}}"#, area["lat"], area["lng"]),
        );
        assert!(got["result"]["sections"].is_array(), "{got}");
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_preview_runs_to_a_payload_taken_once_and_stores_nothing() {
        let _guard = serial_global_state();
        let _tmp = seeded_global_engine();
        clear_slot();
        let area = read("detection.previewAreas", r#"{"limit":1}"#)["result"]["areas"][0].clone();
        let before = stored();

        let started = start_at(area["lat"].as_f64().unwrap(), area["lng"].as_f64().unwrap());
        assert_eq!(started["result"]["outcome"], "started", "{started}");

        let second = start_at(area["lat"].as_f64().unwrap(), area["lng"].as_f64().unwrap());
        assert_eq!(second["result"]["outcome"], "busy", "{second}");

        let ended = wait_for_end();
        assert_eq!(ended["result"]["state"], "complete", "{ended}");

        let taken = read("detection.previewTake", "{}");
        let payload = &taken["result"]["payload"];
        assert!(payload["counts"]["proposed"].is_number(), "{taken}");
        for section in payload["sections"].as_array().expect("sections") {
            assert!(section["packedLine"].is_array(), "{section}");
        }
        let again = read("detection.previewTake", "{}");
        assert!(again["result"]["payload"].is_null(), "{again}");

        assert_eq!(stored(), before, "a preview writes nothing");
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_start_where_no_activity_is_covers_is_not_owed_and_cancel_reports_the_slot() {
        let _guard = serial_global_state();
        let _tmp = seeded_global_engine();
        clear_slot();
        let got = start_at(0.0, 0.0);
        assert_eq!(got["result"]["outcome"], "notOwed", "{got}");
        let cancelled = spool("detection.previewCancel", "{}");
        assert_eq!(cancelled["result"]["cancelled"], false, "{cancelled}");
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_start_with_a_config_the_phone_refuses_is_an_error() {
        let _guard = serial_global_state();
        let _tmp = seeded_global_engine();
        clear_slot();
        let got = spool(
            "detection.previewStart",
            r#"{"lat":46.2,"lng":7.35,"config":{"proximityThreshold":-1.0,"minSectionLength":150.0,"maxSectionLength":200000.0,"minActivities":2,"divergenceThreshold":0.15}}"#,
        );
        assert!(got["error"].is_string(), "{got}");
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_grouping_preview_answers_its_groups_and_stores_nothing() {
        let _guard = serial_global_state();
        let _tmp = seeded_global_engine();
        let before = stored();
        let got = read(
            "detection.groupingPreview",
            r#"{"strictness":{"minMatchPct":60.0,"endpointThreshold":200.0}}"#,
        );
        let outcome = got["result"]["outcome"].as_str().expect("outcome");
        assert!(["grouped", "refused"].contains(&outcome), "{got}");
        assert!(got["result"]["groups"].is_array(), "{got}");
        let bad = read(
            "detection.groupingPreview",
            r#"{"strictness":{"minMatchPct":160.0,"endpointThreshold":200.0}}"#,
        );
        assert!(bad["error"].is_string(), "{bad}");
        assert_eq!(stored(), before);
    }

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
    "section.mergePreview",
    "strength.live",
    "recordings.list",
    "recordings.get",
    "nearby.places",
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
    "export.activityGpx",
    "export.activityFit",
    "export.routeGpx",
    "export.routeFit",
    "export.sectionGpx",
    "export.sectionFit",
    "fitness.hrCurve",
    "fitness.powerCurve",
    "fitness.paceCurve",
    "fitness.curveSet",
];

/// A write one domain's rows take, run against the engine.
type Write = (Domain, Box<dyn Fn(&mut PersistentEngine)>);

#[test]
fn a_write_moves_only_the_answers_that_declare_its_domain() {
    // The routes screen reads the process engine's regroup flag, which a test
    // on that engine moves at any moment unless this one holds it still.
    let _serial = crate::test_globals::serial_global_state();
    let mut engine = engine_with_every_domain();
    let cut = create_a_section(&mut engine, 5, 30);
    crate::persistence::linked_devices::add(&engine.db, "Laptop", BROWSER, None, 1_700_000_000)
        .expect("link the browser that reads");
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
                        r#"{"id":"i3","type":"Swim","name":"Lake lengths","moving_time":900}"#
                            .into(),
                    )])
                    .expect("an activity");
            }),
        ),
        (
            Domain::Series,
            Box::new(|engine| store_streams(engine, "i2")),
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
            if was == is {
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
fn sync_changes_names_what_moved_since_a_revision_and_resets_another_epoch() {
    let mut engine = engine_with_rides();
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
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_edit_the_engine_refuses_passes_its_text_through_and_changes_nothing() {
    let mut engine = engine_for_edits();
    let got = send(
        &mut engine,
        "activity.setEdit",
        r#"{"activityId":"r1","edit":{"rpe":11}}"#,
    );
    assert!(
        got["error"].as_str().is_some_and(|e| !e.is_empty()),
        "{got}"
    );
    assert!(logged(&engine).is_empty());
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

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn labels_set_over_more_ids_than_the_limit_are_refused_with_the_limit() {
    let mut engine = engine_for_edits();
    let many: Vec<String> = (0..=MAX_TOTAL_IDS).map(|n| format!("x{n}")).collect();
    let got = written(
        &mut engine,
        &json!({"id":1,"method":"activity.setLabels","params":{"activityIds":many,"add":["a"],"remove":[]}})
            .to_string(),
    );
    let error = got["error"].as_str().expect("a refusal");
    assert!(error.contains(&MAX_TOTAL_IDS.to_string()), "{error}");
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn renaming_onto_a_held_label_answers_the_merged_count_and_removing_answers_the_carriers() {
    let mut engine = engine_for_edits();
    send(
        &mut engine,
        "activity.setLabels",
        r#"{"activityIds":["r1"],"add":["gravel"],"remove":[]}"#,
    );
    send(
        &mut engine,
        "activity.setLabels",
        r#"{"activityIds":["r1","r2"],"add":["dirt"],"remove":[]}"#,
    );
    let renamed = send(
        &mut engine,
        "labels.rename",
        r#"{"from":"gravel","to":"dirt"}"#,
    );
    assert_eq!(renamed["result"]["activityIds"], json!(["r1"]));
    let list = labelled(&engine);
    assert_eq!(list["labels"].as_array().unwrap().len(), 1);
    assert_eq!(list["labels"][0]["activityCount"], 2);

    let removed = send(&mut engine, "labels.remove", r#"{"label":"dirt"}"#);
    assert_eq!(removed["result"]["activityIds"], json!(["r1", "r2"]));
    assert_eq!(labelled(&engine)["labels"], json!([]));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_device_without_edit_is_refused_each_edit_and_label_write() {
    let mut engine = engine_linked_with(&["read"]);
    for (method, params, scope) in [
        (
            "activity.setEdit",
            r#"{"activityId":"r1","edit":{}}"#,
            "edit",
        ),
        (
            "activity.setLabels",
            r#"{"activityIds":["r1"],"add":["a"],"remove":[]}"#,
            "edit",
        ),
        ("labels.rename", r#"{"from":"a","to":"b"}"#, "edit"),
        ("labels.remove", r#"{"label":"a"}"#, "delete"),
    ] {
        let got = send(&mut engine, method, params);
        assert_eq!(
            got["error"],
            format!("not permitted: this device has no {scope} scope"),
            "{method}"
        );
    }
    assert_eq!(writes_logged(&engine), 0);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_label_totals_answer_the_label_totals_read_for_the_same_filter() {
    let mut engine = engine_for_edits();
    send(
        &mut engine,
        "activity.setLabels",
        r#"{"activityIds":["i1"],"add":["gravel"],"remove":[]}"#,
    );
    let got = result_of(&engine, "feed.labelTotals", "{}");
    let query = crate::FfiActivityBodiesQuery {
        oldest_ts: None,
        newest_ts: None,
        needle: String::new(),
        sport_families: Vec::new(),
        offset: 0,
        limit: None,
        min_distance: None,
        max_distance: None,
        min_moving_time: None,
        max_moving_time: None,
        sort: None,
        filters: crate::FfiFeedFilters::default(),
    };
    let read =
        crate::persistence::activities::pooled::feed_label_totals(&engine.db, &query).unwrap();
    assert_eq!(got, serde_json::to_value(read).unwrap());
    assert_eq!(got["labels"][0]["label"], "gravel");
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

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn reading_a_session_document_answers_its_preview_and_stores_nothing() {
    let (_dir, engine) = library_on_disk(&["read", "import"]);
    let got = result_of(&engine, "strength.readSession", &session_ask(json!({})));
    assert_eq!(got["outcome"], "read");
    assert_eq!(got["preview"]["setCount"], 1);
    assert_eq!(got["needsStart"], false);
    assert_eq!(got["needsLength"], false);
    // Nobody is signed in, so a finished session would stay on the phone.
    assert_eq!(got["keptReason"], "sourceCannotUpload");
    assert_eq!(strength_rows(&engine), (0, 0, 0));

    let refused = result_of(
        &engine,
        "strength.readSession",
        r#"{"text":"nothing here","fileName":"a.csv"}"#,
    );
    assert_eq!(refused["outcome"], "refused");
    assert_eq!(refused["refusal"]["kind"], "missingColumn");
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_session_imported_as_a_workout_adds_a_saved_workout_and_no_recording() {
    let (_dir, mut engine) = library_on_disk(&["read", "import"]);
    let got = import_session(&mut engine, json!({ "as": "workout", "name": "Monday" }));
    assert_eq!(got["result"]["outcome"], "saved", "{got}");
    assert!(got["result"]["workoutId"].is_string());
    assert_eq!(strength_rows(&engine), (1, 0, 0));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_session_imported_as_finished_adds_one_recording() {
    let (_dir, mut engine) = library_on_disk(&["read", "import"]);
    let got = import_session(&mut engine, json!({ "as": "finished", "name": "Monday" }));
    assert_eq!(got["result"]["outcome"], "imported", "{got}");
    assert_eq!(got["result"]["keptReason"], "sourceCannotUpload");
    assert_eq!(strength_rows(&engine), (0, 1, 1));

    let again = import_session(&mut engine, json!({ "as": "finished" }));
    assert_eq!(again["result"]["outcome"], "alreadyHeld", "{again}");
    assert_eq!(again["result"]["activityId"], got["result"]["activityId"]);
    assert_eq!(strength_rows(&engine), (0, 1, 1));
    assert_eq!(writes_logged(&engine), 1);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_session_import_without_a_known_as_or_over_the_size_is_refused_by_name() {
    let (_dir, mut engine) = library_on_disk(&["read", "import"]);
    for extra in [json!({}), json!({ "as": "upload" })] {
        let got = import_session(&mut engine, extra);
        assert_eq!(got["error"], "as is not workout or finished", "{got}");
    }
    let big = json!({
        "text": " ".repeat(STRENGTH_DOCUMENT_MAX_BYTES + 1),
        "fileName": "big.json",
        "as": "workout",
    })
    .to_string();
    let too_big = format!("the document is over {STRENGTH_DOCUMENT_MAX_BYTES} bytes");
    let got = written(&mut engine, &write_request("strength.importSession", &big));
    assert_eq!(got["error"], too_big.as_str());
    let got = reply(
        &engine,
        &format!(r#"{{"id":1,"method":"strength.readSession","params":{big}}}"#),
    );
    assert_eq!(got["error"], too_big.as_str());
    assert_eq!(strength_rows(&engine), (0, 0, 0));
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

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_browser_without_the_import_scope_is_refused_both_session_methods() {
    let (_dir, mut engine) = library_on_disk(&["read", "edit"]);
    let refusal = "not permitted: this device has no import scope";
    let got = import_session(&mut engine, json!({ "as": "workout" }));
    assert_eq!(got["error"], refusal);
    let held = crate::remote::scope::Scopes::parse(["read", "edit"]);
    assert_eq!(
        crate::remote::scope::refusal(held, "strength.readSession").as_deref(),
        Some(refusal)
    );
    assert_eq!(strength_rows(&engine), (0, 0, 0));
}
