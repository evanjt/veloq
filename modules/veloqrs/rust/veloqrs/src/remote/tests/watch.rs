//! A watch's hello is answered from the link's own version window.

use super::*;
use crate::remote::protocol::{MIN_PROTOCOL_VERSION, PROTOCOL_VERSION};
use serde_json::Value;

fn parsed(reply: &str) -> Value {
    serde_json::from_str(reply).unwrap()
}

#[test]
fn watch_inside_window_gets_highest_shared_version() {
    let reply = parsed(&hello_reply(2, 9));
    assert_eq!(reply["id"], 0);
    assert_eq!(reply["result"]["protocol"], PROTOCOL_VERSION);
    assert_eq!(reply["result"]["minProtocol"], MIN_PROTOCOL_VERSION);
    assert_eq!(reply["result"]["maxProtocol"], PROTOCOL_VERSION);
}

#[test]
fn watch_speaking_only_an_older_version_gets_that_version() {
    let reply = parsed(&hello_reply(MIN_PROTOCOL_VERSION, MIN_PROTOCOL_VERSION));
    assert_eq!(reply["result"]["protocol"], MIN_PROTOCOL_VERSION);
}

#[test]
fn watch_below_window_is_refused_with_both_ranges() {
    let reply = parsed(&hello_reply(0, MIN_PROTOCOL_VERSION - 1));
    assert_eq!(reply["error"], "version");
    assert_eq!(reply["minProtocol"], MIN_PROTOCOL_VERSION);
    assert_eq!(reply["maxProtocol"], PROTOCOL_VERSION);
    assert!(reply.get("result").is_none());
}

#[test]
fn watch_above_window_is_refused() {
    let reply = parsed(&hello_reply(PROTOCOL_VERSION + 1, PROTOCOL_VERSION + 2));
    assert_eq!(reply["error"], "version");
}

#[test]
fn inverted_range_is_refused() {
    assert_eq!(parsed(&hello_reply(5, 2))["error"], "version");
}

#[test]
fn wider_hello_after_a_refusal_is_answered() {
    assert_eq!(parsed(&hello_reply(0, 1))["error"], "version");
    let reply = parsed(&hello_reply(0, PROTOCOL_VERSION));
    assert_eq!(reply["result"]["protocol"], PROTOCOL_VERSION);
}

#[test]
fn request_naming_a_version_outside_the_window_is_refused_before_dispatch() {
    let reply = parsed(&answer(
        r#"{"id":4,"method":"feed.page","params":{},"protocol":99}"#,
    ));
    assert_eq!(reply["id"], 4);
    assert_eq!(reply["error"], "version");
}

#[test]
fn hello_request_through_answer_matches_hello_reply() {
    let request = format!(
        r#"{{"id":0,"method":"link.hello","params":{{"protocol":{PROTOCOL_VERSION},"minProtocol":{MIN_PROTOCOL_VERSION},"page":"watch"}}}}"#
    );
    assert_eq!(
        parsed(&answer(&request))["result"],
        parsed(&hello_reply(MIN_PROTOCOL_VERSION, PROTOCOL_VERSION))["result"]
    );
}

#[test]
fn a_write_is_not_answered_to_a_watch() {
    let reply = parsed(&answer(r#"{"id":2,"method":"settings.set","params":{}}"#));
    assert!(reply["error"].is_string());
}

const NEARBY_REQUEST: &str = r#"{"id":7,"method":"nearby.places","params":{"latitude":46.0,"longitude":7.0,"sport":"Ride"}}"#;

/// Scenario: a watch wakes the phone's app and asks for the places near it while the engine is
/// closed.
///
/// Expected behaviour: the engine opens at the database it is handed and the reply is the link's
/// answer to that request, carrying the watch's own id; no database file answers nothing.
#[test]
fn a_nearby_ask_with_the_engine_closed_opens_it_and_keeps_the_request_id() {
    let _guard = crate::test_globals::serial_global_state();
    crate::persistence::clear_persistent_engine();
    let tmp = tempfile::tempdir().unwrap();
    let db = tmp.path().join("routes.db");
    std::fs::File::create(&db).unwrap();

    let reply = answer_at(db.to_str().unwrap(), NEARBY_REQUEST).expect("an answer");

    let reply = parsed(&reply);
    assert_eq!(reply["id"], 7, "{reply}");
    assert_eq!(reply["result"]["places"], serde_json::json!([]), "{reply}");
    crate::persistence::clear_persistent_engine();
}

#[test]
fn a_nearby_ask_with_no_database_answers_nothing() {
    assert_eq!(
        answer_at("/nonexistent/dir/routes.db", NEARBY_REQUEST),
        None
    );
}

#[test]
fn a_write_asked_while_the_engine_is_closed_is_still_unknown_to_the_watch() {
    let _guard = crate::test_globals::serial_global_state();
    crate::persistence::clear_persistent_engine();
    let tmp = tempfile::tempdir().unwrap();
    let db = tmp.path().join("routes.db");
    std::fs::File::create(&db).unwrap();

    let reply = answer_at(
        db.to_str().unwrap(),
        r#"{"id":3,"method":"settings.set","params":{}}"#,
    )
    .expect("an answer");

    assert!(parsed(&reply)["error"].is_string());
    crate::persistence::clear_persistent_engine();
}
