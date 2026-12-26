//! Scenario: the upload loop opens and closes each backup destination through
//! the engine, which keeps the failures in the settings row earlier builds
//! wrote.
//!
//! Expected behaviour: a row an older build left reads as it is; a failure
//! keeps the first attempt of its run; a sent copy forgets it; a permanent
//! failure is told at once and a passing one after three days; and a stop
//! asked while an upload is in flight is answered once, at that upload's end.

use super::{
    FAILURES_KEY, FfiBackupFailureKind, FfiDestinationStep, TELL_PASSING_AFTER_MS, failures_at,
};
use crate::persistence::PersistentEngine;

const NOW: i64 = 1_791_000_000_000;

fn failed(kind: FfiBackupFailureKind) -> FfiDestinationStep {
    FfiDestinationStep::Failed {
        kind: Some(kind),
        status: None,
        asked: false,
    }
}

fn sent() -> FfiDestinationStep {
    FfiDestinationStep::Sent {
        target: None,
        objects: 0,
        bytes: crate::WholeNumber(0),
    }
}

fn step(engine: &PersistentEngine, id: &str, step: FfiDestinationStep, at: i64) -> bool {
    super::destination_step_at(&engine.db, id, &step, at).unwrap()
}

#[test]
fn a_row_an_older_build_wrote_reads_as_it_is() {
    let engine = PersistentEngine::in_memory().unwrap();
    crate::persistence::settings::set_settings_on(
        &engine.db,
        &[(
            FAILURES_KEY.to_string(),
            format!(
                r#"{{"folder":{{"kind":"folder_unavailable","status":null,"at":{NOW}}},"webdav":{{"kind":"no_such_kind","at":1}}}}"#
            ),
        )],
    )
    .unwrap();
    let read = failures_at(&engine.db, NOW).unwrap();
    assert_eq!(read.len(), 1, "a kind this build cannot read is left out");
    assert_eq!(read[0].id, "folder");
    assert_eq!(read[0].kind, FfiBackupFailureKind::FolderUnavailable);
    assert_eq!(read[0].since_ms.0, NOW, "no since reads as the attempt");
    assert!(read[0].told);

    step(&engine, "folder", sent(), NOW);
    let raw = crate::persistence::settings::setting_from(&engine.db, FAILURES_KEY)
        .unwrap()
        .unwrap();
    assert!(
        raw.contains("no_such_kind"),
        "an entry this build cannot read is kept for the build that can: {raw}"
    );
}

#[test]
fn a_failure_keeps_its_first_attempt_and_a_sent_copy_forgets_it() {
    let engine = PersistentEngine::in_memory().unwrap();
    let first = NOW - TELL_PASSING_AFTER_MS;
    assert!(step(&engine, "webdav", FfiDestinationStep::Started, first));
    assert!(super::uploading());
    step(
        &engine,
        "webdav",
        failed(FfiBackupFailureKind::Transport),
        first,
    );
    assert!(!super::uploading());
    assert!(!failures_at(&engine.db, first).unwrap()[0].told);

    step(&engine, "webdav", failed(FfiBackupFailureKind::Server), NOW);
    let read = failures_at(&engine.db, NOW).unwrap();
    assert_eq!(read[0].kind, FfiBackupFailureKind::Server);
    assert_eq!(read[0].since_ms.0, first);
    assert_eq!(read[0].at_ms.0, NOW);
    assert!(read[0].told, "three days of a passing failure is told");

    assert!(step(&engine, "webdav", FfiDestinationStep::Started, NOW));
    step(
        &engine,
        "webdav",
        FfiDestinationStep::Failed {
            kind: None,
            status: None,
            asked: false,
        },
        NOW,
    );
    assert!(
        !super::uploading(),
        "an error no kind names still ends the upload"
    );
    assert_eq!(
        failures_at(&engine.db, NOW).unwrap()[0].kind,
        FfiBackupFailureKind::Server,
        "and leaves the failure on record as it was"
    );

    step(&engine, "webdav", sent(), NOW);
    assert!(failures_at(&engine.db, NOW).unwrap().is_empty());
    assert_eq!(
        crate::persistence::settings::setting_from(&engine.db, FAILURES_KEY)
            .unwrap()
            .as_deref(),
        Some(""),
        "an empty ledger is written as the app wrote it"
    );
}

#[test]
fn a_permanent_failure_is_told_at_once() {
    let engine = PersistentEngine::in_memory().unwrap();
    step(
        &engine,
        "googleDrive",
        failed(FfiBackupFailureKind::Signin),
        NOW,
    );
    step(&engine, "device", failed(FfiBackupFailureKind::Device), NOW);
    step(
        &engine,
        "folder",
        failed(FfiBackupFailureKind::Unverified),
        NOW,
    );
    let told: Vec<(String, bool)> = failures_at(&engine.db, NOW)
        .unwrap()
        .into_iter()
        .map(|failure| (failure.id, failure.told))
        .collect();
    assert_eq!(
        told,
        [
            ("device".to_string(), true),
            ("folder".to_string(), false),
            ("googleDrive".to_string(), true),
        ]
    );
}

#[test]
fn a_stop_in_flight_is_answered_once_at_the_end_of_the_destination_in_hand() {
    super::forget_uploads();
    let engine = PersistentEngine::in_memory().unwrap();
    assert!(!super::ask_upload_stop(), "nothing in flight keeps no stop");
    assert!(step(&engine, "webdav", FfiDestinationStep::Started, NOW));
    assert!(super::ask_upload_stop());
    assert!(
        !step(&engine, "webdav", sent(), NOW),
        "the loop stops at its next destination"
    );
    assert!(step(&engine, "folder", FfiDestinationStep::Started, NOW));
    assert!(
        step(&engine, "folder", sent(), NOW),
        "the next run is not stopped"
    );
}

#[test]
fn the_job_page_lists_each_destination_sent_or_owed_since_a_date() {
    use super::job_destinations_at;
    let engine = PersistentEngine::in_memory().unwrap();
    crate::persistence::settings::set_settings_on(
        &engine.db,
        &[(
            crate::persistence::seal::pack_run::DESTINATION_STAMPS_KEY.to_string(),
            format!(
                r#"{{"icloud":{{"at":{NOW}}},"webdav":{{"at":{}}}}}"#,
                NOW - 9_000
            ),
        )],
    )
    .unwrap();
    step(
        &engine,
        "webdav:objects",
        failed(FfiBackupFailureKind::Server),
        NOW - 5_000,
    );
    step(
        &engine,
        "webdav",
        failed(FfiBackupFailureKind::Server),
        NOW - 1_000,
    );

    let listed = job_destinations_at(&engine.db, NOW).unwrap();
    let ids: Vec<&str> = listed.iter().map(|d| d.id.as_str()).collect();
    assert_eq!(
        ids,
        ["icloud", "webdav"],
        "an objects slot is its destination's"
    );
    assert!(!listed[0].owed);
    assert_eq!(listed[0].sent_at_ms.map(|at| at.0), Some(NOW));
    assert_eq!(listed[0].owed_since_ms, None);
    assert!(listed[1].owed);
    assert_eq!(listed[1].owed_since_ms.map(|at| at.0), Some(NOW - 5_000));
    assert_eq!(listed[1].sent_at_ms.map(|at| at.0), Some(NOW - 9_000));
}

fn owed(engine: &PersistentEngine) -> Vec<String> {
    super::owed_destinations(&engine.db)
        .unwrap()
        .into_iter()
        .collect()
}

fn setting(engine: &PersistentEngine, key: &str) -> String {
    crate::persistence::settings::setting_from(&engine.db, key)
        .unwrap()
        .unwrap_or_default()
}

#[test]
fn a_failure_that_passes_keeps_the_copy_owed_and_a_sent_copy_takes_it_out() {
    super::forget_uploads();
    let engine = PersistentEngine::in_memory().unwrap();
    step(
        &engine,
        "webdav",
        failed(FfiBackupFailureKind::Transport),
        NOW,
    );
    step(&engine, "folder", failed(FfiBackupFailureKind::Quota), NOW);
    step(
        &engine,
        "googleDrive",
        failed(FfiBackupFailureKind::Signin),
        NOW,
    );
    assert_eq!(
        owed(&engine),
        ["googleDrive", "webdav"],
        "a passing failure and a lapsed sign-in stay owed, a failure the athlete must fix does not"
    );

    step(&engine, "webdav", sent(), NOW);
    assert_eq!(owed(&engine), ["googleDrive"]);
    step(&engine, "googleDrive", sent(), NOW);
    assert_eq!(setting(&engine, super::OWED_CARRIERS_KEY), "");
}

#[test]
fn an_error_no_kind_names_keeps_the_copy_owed_and_a_skip_says_which() {
    super::forget_uploads();
    let engine = PersistentEngine::in_memory().unwrap();
    step(
        &engine,
        "webdav",
        FfiDestinationStep::Failed {
            kind: None,
            status: None,
            asked: false,
        },
        NOW,
    );
    let skipped = |owed| FfiDestinationStep::Skipped { owed, asked: false };
    step(&engine, "folder", skipped(Some(true)), NOW);
    assert_eq!(owed(&engine), ["folder", "webdav"]);
    step(&engine, "folder", skipped(None), NOW);
    assert_eq!(
        owed(&engine),
        ["folder", "webdav"],
        "none leaves the list as it was"
    );
    step(&engine, "folder", skipped(Some(false)), NOW);
    assert_eq!(owed(&engine), ["webdav"]);

    assert!(step(&engine, "webdav", FfiDestinationStep::Started, NOW));
    assert!(super::uploading());
    step(&engine, "webdav", skipped(None), NOW);
    assert!(!super::uploading(), "a skip ends the upload in flight");
}

#[test]
fn the_objects_slot_and_the_phone_never_enter_the_owed_list() {
    super::forget_uploads();
    let engine = PersistentEngine::in_memory().unwrap();
    step(
        &engine,
        "webdav:objects",
        failed(FfiBackupFailureKind::Transport),
        NOW,
    );
    step(&engine, "device", failed(FfiBackupFailureKind::Device), NOW);
    assert!(owed(&engine).is_empty());
}

#[test]
fn a_run_the_athlete_asked_for_keeps_its_word_through_a_scheduled_one() {
    super::forget_uploads();
    let engine = PersistentEngine::in_memory().unwrap();
    let transport = |asked| FfiDestinationStep::Failed {
        kind: Some(FfiBackupFailureKind::Transport),
        status: None,
        asked,
    };
    step(&engine, "webdav", transport(true), NOW);
    step(&engine, "folder", transport(false), NOW);
    step(&engine, "webdav", transport(false), NOW);
    assert_eq!(setting(&engine, super::OWED_ASKED_KEY), r#"["webdav"]"#);
    step(&engine, "webdav", sent(), NOW);
    assert_eq!(setting(&engine, super::OWED_ASKED_KEY), "");
}

#[test]
fn a_sent_copy_writes_the_destinations_stamp_for_its_target() {
    super::forget_uploads();
    let engine = PersistentEngine::in_memory().unwrap();
    let to = |target: &str| FfiDestinationStep::Sent {
        target: Some(target.to_string()),
        objects: 0,
        bytes: crate::WholeNumber(0),
    };
    step(&engine, "webdav", to("https://dav.example.net"), NOW);
    step(&engine, "folder", to("content://tree/a"), NOW + 1);
    step(&engine, "webdav", sent(), NOW + 2);
    let stamps: serde_json::Value =
        serde_json::from_str(&setting(&engine, super::STAMPS_KEY)).unwrap();
    assert_eq!(stamps["webdav"]["at"], NOW);
    assert_eq!(stamps["webdav"]["to"], "https://dav.example.net");
    assert_eq!(stamps["folder"]["at"], NOW + 1);
}

#[test]
fn a_closing_step_adds_its_objects_and_bytes_to_the_run_tally() {
    let engine = PersistentEngine::in_memory().unwrap();
    let sent = |objects, bytes| FfiDestinationStep::Sent {
        target: None,
        objects,
        bytes: crate::WholeNumber(bytes),
    };
    step(&engine, "tally_a:objects", FfiDestinationStep::Started, NOW);
    step(&engine, "tally_a:objects", sent(12, 3_000_000_000), NOW);
    step(&engine, "tally_b:objects", FfiDestinationStep::Started, NOW);
    step(&engine, "tally_b:objects", sent(5, 2_000_000_000), NOW);
    assert_eq!(
        super::sent_this_run(),
        (17, 5_000_000_000),
        "bytes past four gigabytes are kept"
    );
    step(&engine, "tally_a", FfiDestinationStep::Started, NOW);
    step(&engine, "tally_a", sent(0, 0), NOW);
    assert_eq!(
        super::sent_this_run(),
        (5, 2_000_000_000),
        "a destination's record upload opening starts its tally over"
    );
}
