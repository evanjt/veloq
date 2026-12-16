//! Scenario: an athlete swaps Garmin's own file into an activity intervals.icu
//! imported from Garmin, over a link that records what was sent.
//!
//! Expected behaviour: the earlier file is kept before anything is sent, the
//! write goes only to an exact Garmin import, a read-back that differs is
//! reported, a refusal changes nothing, and undo restores the earlier file.

use super::*;
use crate::fit::synthetic::{indoor_ride, outdoor_ride};
use crate::net::sync::FfiCallKind;
use std::cell::RefCell;
use tempfile::TempDir;

const GARMIN_ID: i64 = 18_342_901_776;

fn import_json(edited: bool, analysed_at: &str) -> String {
    serde_json::json!({
        "id": "i500",
        "source": "GARMIN_CONNECT",
        "external_id": GARMIN_ID.to_string(),
        "icu_intervals_edited": edited,
        "analyzed": analysed_at,
    })
    .to_string()
}

fn http(status: u16) -> FfiCallOutcome {
    FfiCallOutcome {
        kind: FfiCallKind::Http,
        id: None,
        status: Some(status),
        detail: None,
        retry_at_ms: None,
        message: format!("http {status}"),
    }
}

fn ok(id: Option<&str>) -> FfiCallOutcome {
    FfiCallOutcome {
        kind: FfiCallKind::Ok,
        id: id.map(str::to_string),
        status: None,
        detail: None,
        retry_at_ms: None,
        message: "ok".into(),
    }
}

struct Fake {
    dir: TempDir,
    key: bool,
    json: String,
    /// The file intervals.icu holds; a replace overwrites it unless `drops`.
    held: RefCell<Vec<u8>>,
    original: Result<Vec<u8>, String>,
    answer: RefCell<FfiCallOutcome>,
    /// A replace answers ok but leaves the held file as it was.
    drops: bool,
    /// The file lands on intervals.icu though the answer does not say so.
    lands_unannounced: bool,
    sent: RefCell<Vec<(Vec<u8>, bool)>>,
    kept_when_sent: RefCell<Vec<bool>>,
    file_reads: RefCell<u32>,
    json_reads: RefCell<u32>,
    /// intervals.icu refuses the file, as it does for a stub it will not serve.
    file_refused: bool,
    /// The file read fails with this instead of a refusal.
    file_failure: Option<FfiCallOutcome>,
    /// The activity's JSON cannot be read, as on a flaky connection.
    json_refused: bool,
    kept_originals: RefCell<Vec<(i64, Vec<u8>)>>,
    keep_answer: Result<(), String>,
    rereads: RefCell<u32>,
    /// What the engine remembers of a check, by activity.
    remembered: RefCell<std::collections::HashMap<String, String>>,
    /// The Garmin id the ride's linked Garmin holder names.
    linked: Option<i64>,
}

impl Fake {
    fn new(original: Vec<u8>, held: Vec<u8>) -> Self {
        Self {
            dir: TempDir::new().unwrap(),
            key: true,
            json: import_json(false, "2026-10-25T09:00:00"),
            held: RefCell::new(held),
            original: Ok(original),
            answer: RefCell::new(ok(Some("i500"))),
            drops: false,
            lands_unannounced: false,
            sent: RefCell::new(Vec::new()),
            kept_when_sent: RefCell::new(Vec::new()),
            file_reads: RefCell::new(0),
            json_reads: RefCell::new(0),
            file_refused: false,
            file_failure: None,
            json_refused: false,
            kept_originals: RefCell::new(Vec::new()),
            keep_answer: Ok(()),
            rereads: RefCell::new(0),
            remembered: RefCell::new(Default::default()),
            linked: None,
        }
    }

    fn stub(original: Vec<u8>) -> Self {
        let mut link = Self::new(original, Vec::new());
        link.json = stub_json(GARMIN_ID.to_string());
        link.file_refused = true;
        link
    }

    fn kept_path(&self, id: &str) -> PathBuf {
        self.dir.path().join(format!("{id}.previous.fit"))
    }
}

impl SwapLink for Fake {
    fn has_garmin_key(&self) -> bool {
        self.key
    }

    fn activity_json(&self, _id: &str) -> Result<String, FfiCallOutcome> {
        *self.json_reads.borrow_mut() += 1;
        if self.json_refused {
            return Err(http(503));
        }
        Ok(self.json.clone())
    }

    fn stored_json(&self, _id: &str) -> Option<String> {
        Some(self.json.clone())
    }

    fn linked_garmin_id(&self, _id: &str) -> Option<i64> {
        self.linked
    }

    fn remembered(&self, id: &str) -> Option<String> {
        self.remembered.borrow().get(id).cloned()
    }

    fn remember(&self, id: &str, value: &str) {
        self.remembered
            .borrow_mut()
            .insert(id.to_string(), value.to_string());
    }

    fn activity_file(&self, _id: &str) -> Result<Vec<u8>, FfiCallOutcome> {
        *self.file_reads.borrow_mut() += 1;
        if let Some(failure) = &self.file_failure {
            return Err(failure.clone());
        }
        if self.file_refused {
            return Err(http(403));
        }
        Ok(self.held.borrow().clone())
    }

    fn garmin_original(&self, _garmin_id: i64) -> Result<Vec<u8>, String> {
        self.original.clone()
    }

    fn replace(&self, id: &str, path: &Path, _name: &str, keep: bool) -> FfiCallOutcome {
        self.kept_when_sent
            .borrow_mut()
            .push(self.kept_path(id).is_file());
        let bytes = std::fs::read(path).expect("the staged file exists when sent");
        self.sent.borrow_mut().push((bytes.clone(), keep));
        let answer = self.answer.borrow().clone();
        if !self.drops
            && ((answer.kind == FfiCallKind::Ok && answer.id.is_some()) || self.lands_unannounced)
        {
            *self.held.borrow_mut() = bytes;
        }
        answer
    }

    fn swap_dir(&self) -> Option<PathBuf> {
        Some(self.dir.path().to_path_buf())
    }

    fn keep_original(&self, garmin_id: i64, original: &[u8], _stub: &str) -> Result<(), String> {
        self.kept_originals
            .borrow_mut()
            .push((garmin_id, original.to_vec()));
        self.keep_answer.clone()
    }

    fn reread(&self, _id: &str) {
        *self.rereads.borrow_mut() += 1;
    }
}

fn stub_json(external_id: String) -> String {
    serde_json::json!({
        "id": "i500",
        "_note": "stub",
        "source": "GARMIN_CONNECT",
        "external_id": external_id,
    })
    .to_string()
}

fn full() -> Vec<u8> {
    outdoor_ride().to_fit()
}

fn thin() -> Vec<u8> {
    indoor_ride().to_fit()
}

#[test]
fn a_swap_keeps_the_earlier_file_before_sending_and_reads_the_result_back() {
    let link = Fake::new(full(), thin());

    let result = replace(&link, "i500");

    assert_eq!(result.outcome, FfiSwapOutcome::Replaced, "{result:?}");
    assert_eq!(*link.sent.borrow(), vec![(full(), false)]);
    assert_eq!(*link.kept_when_sent.borrow(), vec![true]);
    assert_eq!(std::fs::read(link.kept_path("i500")).unwrap(), thin());
    assert_eq!(*link.held.borrow(), full());
}

#[test]
fn edited_intervals_are_kept_only_when_the_athlete_edited_them() {
    let mut link = Fake::new(full(), thin());
    link.json = import_json(true, "a");

    replace(&link, "i500");

    assert!(link.sent.borrow()[0].1);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_identical_file_sends_nothing() {
    let link = Fake::new(full(), full());

    let result = replace(&link, "i500");

    assert_eq!(result.outcome, FfiSwapOutcome::Unchanged);
    assert!(link.sent.borrow().is_empty());
    assert!(!link.kept_path("i500").exists());
}

#[test]
fn an_activity_that_is_not_a_garmin_import_is_never_written_to() {
    for json in [
        // Another source, even with a numeric external id.
        serde_json::json!({"source": "STRAVA", "external_id": "123"}),
        // A Garmin original this app uploaded under its prefixed id.
        serde_json::json!({"source": "OAUTH_CLIENT", "external_id": "garmin:123"}),
        // No external id: a match by time and length is never enough.
        serde_json::json!({"source": "GARMIN_CONNECT"}),
        // Not digits.
        serde_json::json!({"source": "GARMIN_CONNECT", "external_id": "12a"}),
        // No source.
        serde_json::json!({"external_id": "123"}),
    ] {
        let mut link = Fake::new(full(), thin());
        link.json = json.to_string();

        assert_eq!(replace(&link, "i500").outcome, FfiSwapOutcome::NotEligible);
        assert!(link.sent.borrow().is_empty(), "{json}");
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_refusal_changes_nothing_and_leaves_nothing_to_undo() {
    let link = Fake::new(full(), thin());
    *link.answer.borrow_mut() = http(422);

    let result = replace(&link, "i500");

    assert_eq!(result.outcome, FfiSwapOutcome::Refused);
    assert_eq!(*link.held.borrow(), thin());
    assert!(!link.kept_path("i500").exists());
    assert_eq!(state(&link, "refused"), FfiSwapState::Checkable);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_refused_grant_is_reported_as_permission() {
    let _serial = crate::test_globals::serial_global_state();
    let link = Fake::new(full(), thin());
    *link.answer.borrow_mut() = http(403);

    assert_eq!(
        replace(&link, "i500").outcome,
        FfiSwapOutcome::PermissionBlocked
    );
    assert!(!link.kept_path("i500").exists());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_refused_grant_raises_the_permission_announcement_and_an_expired_credential_does_not() {
    use crate::observer::{recorder::Recorder, set_observer};
    let _serial = crate::test_globals::serial_global_state();
    let recorder = Recorder::new();
    set_observer(Some(recorder.clone()));

    let expired = Fake::new(full(), thin());
    *expired.answer.borrow_mut() = http(401);
    assert_eq!(
        replace(&expired, "i500").outcome,
        FfiSwapOutcome::AuthExpired
    );
    assert!(
        !recorder
            .events()
            .contains(&"upload_permission_refused".into())
    );

    let blocked = Fake::new(full(), thin());
    *blocked.answer.borrow_mut() = http(403);
    replace(&blocked, "i500");
    let events = recorder.events();
    set_observer(None);
    assert_eq!(
        events
            .iter()
            .filter(|e| *e == "upload_permission_refused")
            .count(),
        1,
        "{events:?}"
    );
    assert_eq!(*blocked.held.borrow(), thin());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_unchanged_answer_is_reported_unchanged_and_keeps_no_earlier_file() {
    let link = Fake::new(full(), thin());
    *link.answer.borrow_mut() = ok(None);

    let result = replace(&link, "i500");

    assert_eq!(result.outcome, FfiSwapOutcome::Unchanged);
    assert!(!link.kept_path("i500").exists());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_read_back_that_differs_is_reported_and_undo_stays_offered() {
    let mut link = Fake::new(full(), thin());
    link.drops = true;

    let result = replace(&link, "i500");

    assert_eq!(result.outcome, FfiSwapOutcome::Mismatch);
    assert_eq!(state(&link, "i500"), FfiSwapState::Undoable);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_request_that_failed_in_transport_is_checked_before_it_is_called_failed() {
    let link = Fake::new(full(), thin());
    *link.answer.borrow_mut() = FfiCallOutcome {
        kind: FfiCallKind::Network,
        id: None,
        status: None,
        detail: None,
        retry_at_ms: None,
        message: "connection reset".into(),
    };
    let result = replace(&link, "i500");
    assert_eq!(result.outcome, FfiSwapOutcome::Failed);
    assert!(!link.kept_path("i500").exists());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_unreadable_answer_to_a_file_that_landed_is_checked_and_reported_replaced() {
    let mut link = Fake::new(full(), thin());
    link.lands_unannounced = true;
    *link.answer.borrow_mut() = FfiCallOutcome {
        kind: FfiCallKind::Internal,
        id: None,
        status: None,
        detail: None,
        retry_at_ms: None,
        message: "decode error: EOF while parsing a value".into(),
    };

    let result = replace(&link, "i500");

    assert_eq!(result.outcome, FfiSwapOutcome::Replaced, "{result:?}");
    assert_eq!(*link.held.borrow(), full());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_unreadable_answer_to_a_file_that_did_not_land_is_failed() {
    let link = Fake::new(full(), thin());
    *link.answer.borrow_mut() = FfiCallOutcome {
        kind: FfiCallKind::Internal,
        id: None,
        status: None,
        detail: None,
        retry_at_ms: None,
        message: "decode error: EOF while parsing a value".into(),
    };

    let result = replace(&link, "i500");

    assert_eq!(result.outcome, FfiSwapOutcome::Failed, "{result:?}");
}

#[test]
fn undo_puts_the_earlier_file_back_byte_for_byte_and_forgets_it() {
    let link = Fake::new(full(), thin());
    replace(&link, "i500");
    assert_eq!(*link.held.borrow(), full());

    let result = undo(&link, "i500");

    assert_eq!(result.outcome, FfiSwapOutcome::Restored, "{result:?}");
    assert_eq!(*link.held.borrow(), thin());
    assert!(!link.kept_path("i500").exists());
    assert_eq!(link.sent.borrow().len(), 2);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_undo_whose_earlier_file_is_empty_or_not_a_fit_sends_nothing_and_keeps_it() {
    for damaged in [Vec::new(), b"not a fit file".to_vec()] {
        let link = Fake::new(full(), thin());
        let kept = link.kept_path("i500");
        std::fs::write(&kept, &damaged).unwrap();

        let result = undo(&link, "i500");

        assert_eq!(result.outcome, FfiSwapOutcome::Failed, "{result:?}");
        assert!(link.sent.borrow().is_empty());
        assert!(kept.is_file());
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_library_wipe_removes_every_earlier_file_and_offers_no_undo() {
    let link = Fake::new(full(), thin());
    replace(&link, "i500");
    assert_eq!(state(&link, "i500"), FfiSwapState::Undoable);

    forget_all_in(link.dir.path());

    assert!(!link.kept_path("i500").exists());
    assert_ne!(state(&link, "i500"), FfiSwapState::Undoable);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn undo_with_nothing_kept_sends_nothing() {
    let link = Fake::new(full(), thin());

    assert_eq!(undo(&link, "i500").outcome, FfiSwapOutcome::Unchanged);
    assert!(link.sent.borrow().is_empty());
}

#[test]
fn a_failed_undo_keeps_the_earlier_file() {
    let link = Fake::new(full(), thin());
    replace(&link, "i500");
    *link.answer.borrow_mut() = http(500);

    assert_eq!(undo(&link, "i500").outcome, FfiSwapOutcome::Failed);
    assert!(link.kept_path("i500").is_file());
}

#[test]
fn an_undo_whose_activity_cannot_be_read_sends_nothing_and_keeps_the_earlier_file() {
    let mut link = Fake::new(full(), thin());
    link.json = import_json(true, "a");
    replace(&link, "i500");
    link.json_refused = true;

    let result = undo(&link, "i500");

    assert_eq!(result.outcome, FfiSwapOutcome::Failed, "{result:?}");
    assert_eq!(link.sent.borrow().len(), 1);
    assert_eq!(*link.held.borrow(), full());
    assert!(link.kept_path("i500").is_file());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_undo_whose_activity_does_not_say_whether_its_intervals_were_edited_sends_nothing() {
    let mut link = Fake::new(full(), thin());
    replace(&link, "i500");
    link.json = serde_json::json!({
        "id": "i500",
        "source": "GARMIN_CONNECT",
        "external_id": GARMIN_ID.to_string(),
    })
    .to_string();

    let result = undo(&link, "i500");

    assert_eq!(result.outcome, FfiSwapOutcome::Failed, "{result:?}");
    assert_eq!(link.sent.borrow().len(), 1);
    assert!(link.kept_path("i500").is_file());
}

#[test]
fn an_undo_keeps_the_athletes_edited_intervals() {
    let mut link = Fake::new(full(), thin());
    link.json = import_json(true, "a");
    replace(&link, "i500");

    assert_eq!(undo(&link, "i500").outcome, FfiSwapOutcome::Restored);
    assert_eq!(*link.sent.borrow().last().unwrap(), (thin(), true));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn garmin_being_unreachable_sends_nothing() {
    let mut link = Fake::new(full(), thin());
    link.original = Err("Garmin refused the key".into());

    assert_eq!(
        replace(&link, "i500").outcome,
        FfiSwapOutcome::GarminUnavailable
    );
    assert!(link.sent.borrow().is_empty());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_offer_shows_only_with_a_key_and_a_file_holding_more() {
    let link = Fake::new(full(), thin());
    assert_eq!(check(&link, "offer-more"), FfiSwapState::Available);

    let mut no_key = Fake::new(full(), thin());
    no_key.key = false;
    assert_eq!(state(&no_key, "offer-nokey"), FfiSwapState::Hidden);
    assert_eq!(check(&no_key, "offer-nokey"), FfiSwapState::Hidden);

    let same = Fake::new(full(), full());
    assert_eq!(check(&same, "offer-same"), FfiSwapState::Unchanged);

    let mut other = Fake::new(full(), thin());
    other.json = serde_json::json!({"source": "STRAVA", "external_id": "9"}).to_string();
    assert_eq!(state(&other, "offer-other"), FfiSwapState::Hidden);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn opening_a_served_import_asks_the_network_for_nothing_and_offers_the_check() {
    let link = Fake::new(full(), thin());

    assert_eq!(state(&link, "open"), FfiSwapState::Checkable);

    assert_eq!(*link.json_reads.borrow(), 0);
    assert_eq!(*link.file_reads.borrow(), 0);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_check_answers_available_when_garmin_holds_more_and_unchanged_when_identical() {
    let more = Fake::new(full(), thin());
    assert_eq!(check(&more, "more"), FfiSwapState::Available);

    let same = Fake::new(full(), full());
    assert_eq!(check(&same, "same"), FfiSwapState::Unchanged);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_check_that_could_not_be_made_stays_checkable_and_is_not_remembered() {
    let mut link = Fake::new(full(), thin());
    link.original = Err("garmin is down".into());

    assert_eq!(check(&link, "down"), FfiSwapState::Checkable);
    assert_eq!(state(&link, "down"), FfiSwapState::Checkable);
    assert!(link.remembered.borrow().is_empty());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_check_is_remembered_and_read_back_without_a_request() {
    let link = Fake::new(full(), thin());
    check(&link, "kept");
    let files = *link.file_reads.borrow();
    let jsons = *link.json_reads.borrow();

    assert_eq!(state(&link, "kept"), FfiSwapState::Available);
    assert_eq!(state(&link, "kept"), FfiSwapState::Available);

    assert_eq!(*link.file_reads.borrow(), files);
    assert_eq!(*link.json_reads.borrow(), jsons);

    let same = Fake::new(full(), full());
    check(&same, "kept-same");
    assert_eq!(state(&same, "kept-same"), FfiSwapState::Unchanged);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_new_analysed_time_clears_the_remembered_check() {
    let mut link = Fake::new(full(), thin());
    check(&link, "later");
    assert_eq!(state(&link, "later"), FfiSwapState::Available);

    link.json = import_json(false, "2026-10-26T09:00:00");

    assert_eq!(state(&link, "later"), FfiSwapState::Checkable);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_swap_or_an_undo_clears_the_remembered_check() {
    let link = Fake::new(full(), thin());
    check(&link, "i500");
    replace(&link, "i500");
    assert_eq!(state(&link, "i500"), FfiSwapState::Undoable);

    undo(&link, "i500");
    assert_eq!(state(&link, "i500"), FfiSwapState::Checkable);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_check_keeps_both_files_and_the_fields_garmins_holds_alone() {
    let (garmin, intervals) = (full(), thin());
    let link = Fake::new(garmin.clone(), intervals.clone());
    assert_eq!(matched(&link, "m"), None);

    check(&link, "m");
    let found = matched(&link, "m").expect("the check keeps its comparison");

    assert_eq!(found.garmin_id, GARMIN_ID.to_string());
    assert_eq!(found.garmin.size_bytes, garmin.len() as f64);
    assert_eq!(found.intervals.size_bytes, intervals.len() as f64);
    assert_eq!(found.garmin.start_unix, Some(1_773_471_600.0));
    assert_eq!(found.garmin.record_count, 30);
    assert_eq!(found.intervals.record_count, 30);
    assert!(
        found
            .missing_fields
            .contains(&"record.position_lat".to_string())
    );
    assert!(
        found
            .missing_fields
            .contains(&"record.position_long".to_string())
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_check_of_identical_files_keeps_the_match_with_no_missing_fields() {
    let link = Fake::new(full(), full());
    check(&link, "same");

    let found = matched(&link, "same").expect("an unchanged check keeps its match");
    assert!(found.missing_fields.is_empty());
    assert_eq!(found.garmin.size_bytes, found.intervals.size_bytes);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_check_that_could_not_be_made_keeps_no_match() {
    let mut link = Fake::new(full(), thin());
    link.original = Err("garmin is down".into());
    check(&link, "down");
    assert_eq!(matched(&link, "down"), None);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_new_analysed_time_drops_the_match() {
    let mut link = Fake::new(full(), thin());
    check(&link, "later");
    link.json = import_json(false, "2026-10-26T09:00:00");
    assert_eq!(matched(&link, "later"), None);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_swap_keeps_the_match_for_undo_and_an_undo_drops_it() {
    let (garmin, intervals) = (full(), thin());
    let link = Fake::new(garmin.clone(), intervals.clone());
    check(&link, "i500");
    replace(&link, "i500");

    let found = matched(&link, "i500").expect("undo shows what it restores");
    assert_eq!(found.garmin.size_bytes, garmin.len() as f64);
    assert_eq!(found.intervals.size_bytes, intervals.len() as f64);

    undo(&link, "i500");
    assert_eq!(matched(&link, "i500"), None);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_swap_with_no_earlier_check_still_keeps_the_match() {
    let link = Fake::new(full(), thin());
    replace(&link, "i500");
    assert!(matched(&link, "i500").is_some());
}

#[test]
fn a_check_never_writes_to_intervals_icu() {
    let link = Fake::new(full(), thin());
    check(&link, "ro");
    assert!(link.sent.borrow().is_empty());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_check_needs_a_garmin_import_with_a_file_to_compare() {
    let mut other = Fake::new(full(), thin());
    other.json = serde_json::json!({"source": "STRAVA", "external_id": "9"}).to_string();
    assert_eq!(check(&other, "other"), FfiSwapState::Hidden);

    let empty = Fake::new(full(), Vec::new());
    assert_eq!(check(&empty, "empty"), FfiSwapState::Checkable);
}

#[test]
fn an_activity_with_no_file_on_intervals_icu_is_neither_offered_nor_written() {
    let link = Fake::new(full(), Vec::new());

    assert_eq!(check(&link, "offer-empty"), FfiSwapState::Checkable);
    assert_eq!(replace(&link, "i500").outcome, FfiSwapOutcome::Failed);
    assert!(link.sent.borrow().is_empty());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_stub_with_a_garmin_id_is_offered_without_reading_either_file() {
    let link = Fake::stub(full());

    assert_eq!(state(&link, "stub-offer"), FfiSwapState::Fillable);
    assert_eq!(*link.file_reads.borrow(), 0);
    assert_eq!(*link.json_reads.borrow(), 0);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_stub_without_the_key_or_with_a_foreign_id_is_not_offered() {
    let mut keyless = Fake::stub(full());
    keyless.key = false;
    assert_eq!(state(&keyless, "stub-keyless"), FfiSwapState::Hidden);

    let mut foreign = Fake::stub(full());
    foreign.json = stub_json("garmin:18342901776".into());
    assert_eq!(state(&foreign, "stub-foreign"), FfiSwapState::Hidden);
    assert_eq!(
        replace(&foreign, "i500").outcome,
        FfiSwapOutcome::NotEligible
    );
    assert!(foreign.sent.borrow().is_empty());
}

#[test]
fn replacing_a_stub_posts_garmins_file_keeps_it_and_reads_the_activity_again() {
    let link = Fake::stub(full());

    let result = replace(&link, "i500");

    assert_eq!(result.outcome, FfiSwapOutcome::Replaced, "{result:?}");
    assert_eq!(*link.sent.borrow(), vec![(full(), false)]);
    assert_eq!(*link.kept_originals.borrow(), vec![(GARMIN_ID, full())]);
    assert_eq!(*link.rereads.borrow(), 1);
    assert!(
        !link.kept_path("i500").exists(),
        "a stub has no earlier file to restore"
    );
    assert_eq!(state(&link, "i500"), FfiSwapState::Fillable);
}

#[test]
fn a_stub_swap_keeps_the_athletes_edited_intervals() {
    let mut link = Fake::stub(full());
    link.json = serde_json::json!({
        "id": "i500",
        "_note": "stub",
        "source": "GARMIN_CONNECT",
        "external_id": GARMIN_ID.to_string(),
        "icu_intervals_edited": true,
    })
    .to_string();

    replace(&link, "i500");

    assert_eq!(*link.sent.borrow(), vec![(full(), true)]);
}

#[test]
fn a_stub_that_intervals_icu_refuses_to_replace_changes_nothing() {
    let link = Fake::stub(full());
    *link.answer.borrow_mut() = http(422);

    let result = replace(&link, "i500");

    assert_eq!(result.outcome, FfiSwapOutcome::Refused, "{result:?}");
    assert!(link.kept_originals.borrow().is_empty());
    assert_eq!(*link.rereads.borrow(), 0);
}

#[test]
fn a_failed_file_read_of_a_held_back_import_writes_nothing() {
    let transport = FfiCallOutcome {
        kind: FfiCallKind::Network,
        id: None,
        status: None,
        detail: None,
        retry_at_ms: None,
        message: "connection reset".into(),
    };
    for failure in [transport, http(503), http(429)] {
        let mut link = Fake::stub(full());
        link.file_failure = Some(failure.clone());

        let result = replace(&link, "i500");

        assert_eq!(result.outcome, FfiSwapOutcome::Failed, "{failure:?}");
        assert!(link.sent.borrow().is_empty(), "{failure:?}");
        assert!(link.kept_originals.borrow().is_empty(), "{failure:?}");
        assert!(!link.kept_path("i500").exists(), "{failure:?}");
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_held_back_import_is_offered_as_fillable_with_nothing_to_undo() {
    let link = Fake::stub(full());

    assert_eq!(state(&link, "stub-fillable"), FfiSwapState::Fillable);
    assert_eq!(check(&link, "stub-fillable"), FfiSwapState::Fillable);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_stub_swap_stores_nothing_when_garmin_gives_nothing_or_an_unreadable_file() {
    let mut gone = Fake::stub(full());
    gone.original = Err("Garmin refused".into());
    assert_eq!(
        replace(&gone, "i500").outcome,
        FfiSwapOutcome::GarminUnavailable
    );
    assert!(gone.sent.borrow().is_empty());

    let junk = Fake::stub(b"not a fit file".to_vec());
    assert_eq!(replace(&junk, "i500").outcome, FfiSwapOutcome::Failed);
    assert!(junk.sent.borrow().is_empty());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_stub_swap_that_could_not_be_kept_on_the_phone_still_reports_the_post() {
    let mut link = Fake::stub(full());
    link.keep_answer = Err("no room".into());

    let result = replace(&link, "i500");

    assert_eq!(result.outcome, FfiSwapOutcome::Replaced);
    assert!(result.detail.is_some_and(|d| d.contains("no room")));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_stub_intervals_icu_serves_takes_the_served_path_with_an_undo() {
    let mut link = Fake::new(full(), thin());
    link.json = stub_json(GARMIN_ID.to_string());

    let result = replace(&link, "i500");

    assert_eq!(result.outcome, FfiSwapOutcome::Replaced, "{result:?}");
    assert_eq!(std::fs::read(link.kept_path("i500")).unwrap(), thin());
    assert_eq!(*link.held.borrow(), full());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_automatic_pass_swaps_a_stub_through_the_stub_path() {
    let link = Fake::stub(full());

    let result = crate::net::garmin_auto_swap::swap_import(&link, "i500");

    assert_eq!(result.outcome, FfiSwapOutcome::Replaced, "{result:?}");
    assert_eq!(*link.sent.borrow(), vec![(full(), false)]);
    assert_eq!(*link.kept_originals.borrow(), vec![(GARMIN_ID, full())]);
}

#[test]
fn the_automatic_pass_compares_and_keeps_an_earlier_file_for_a_served_ride() {
    let link = Fake::new(full(), thin());

    let result = crate::net::garmin_auto_swap::swap_import(&link, "i500");

    assert_eq!(result.outcome, FfiSwapOutcome::Replaced, "{result:?}");
    assert_eq!(std::fs::read(link.kept_path("i500")).unwrap(), thin());
    assert_eq!(*link.held.borrow(), full());
}

#[test]
fn an_import_of_any_sport_is_swapped_and_a_manual_activity_is_not() {
    for sport in ["Ride", "Run", "Swim", "WeightTraining"] {
        let mut link = Fake::new(full(), thin());
        link.json = serde_json::json!({
            "id": "i500",
            "type": sport,
            "source": "GARMIN_CONNECT",
            "external_id": GARMIN_ID.to_string(),
        })
        .to_string();
        assert_eq!(state(&link, "sport"), FfiSwapState::Checkable, "{sport}");
    }

    let mut manual = Fake::new(full(), thin());
    manual.json = serde_json::json!({
        "id": "i500",
        "type": "Ride",
        "source": "UPLOAD",
        "external_id": GARMIN_ID.to_string(),
    })
    .to_string();
    assert_eq!(
        replace(&manual, "i500").outcome,
        FfiSwapOutcome::NotEligible
    );
    assert!(manual.sent.borrow().is_empty());
}

/// Scenario: the app's own link keeps what a check found and reads a stored body.
/// Expected behaviour: a remembered value reads back, an empty value forgets
/// it, and the stored body of an activity is served as it was stored.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_live_link_remembers_a_check_and_serves_a_stored_body() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("swap_live_link.db");
    let link = Live;

    assert_eq!(link.remembered("i77"), None);
    link.remember("i77", "checked");
    assert_eq!(link.remembered("i77").as_deref(), Some("checked"));
    link.remember("i77", "");
    assert_eq!(link.remembered("i77").as_deref().unwrap_or(""), "");

    assert_eq!(link.stored_json("i77"), None);
    let body = serde_json::json!({
        "id": "i77",
        "name": "Morning ride",
        "type": "Ride",
        "start_date_local": "2026-03-01T07:00:00",
    })
    .to_string();
    let stored = crate::persistence::with_persistent_engine(|engine| {
        crate::push::record_activity_detail(engine, "i77", &body)
    });
    assert!(matches!(stored, Some(Ok(_))), "{stored:?}");
    let served = link.stored_json("i77").expect("the body is stored");
    assert_eq!(
        serde_json::from_str::<serde_json::Value>(&served).unwrap()["name"],
        "Morning ride"
    );
}

/// Scenario: Garmin's original is kept for an activity intervals.icu already holds.
/// Expected behaviour: a stub that is not an activity is refused, and keeping
/// the same original twice stores it once and succeeds both times.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_live_link_keeps_an_original_once() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("swap_keep_original.db");
    let link = Live;
    let stub = stub_json(GARMIN_ID.to_string());

    assert!(link.keep_original(GARMIN_ID, &full(), "not json").is_err());
    assert_eq!(link.keep_original(GARMIN_ID, &full(), &stub), Ok(()));
    assert_eq!(link.keep_original(GARMIN_ID, &full(), &stub), Ok(()));
    let key = crate::persistence::origin::garmin_source_key(GARMIN_ID);
    let stored = crate::persistence::with_persistent_engine(|e| e.has_stored_activity(&key));
    assert_eq!(stored, Some(true));
}

const FILENAME_EXTERNAL_ID: &str = "rider@example.com_123456789012.fit";

fn named_by_filename(linked: Option<i64>) -> Fake {
    let mut link = Fake::stub(full());
    link.json = stub_json(FILENAME_EXTERNAL_ID.into());
    link.linked = linked;
    link
}

fn verdict_of(link: &Fake, key_held: bool) -> FfiStubVerdict {
    let body: crate::net::intervals::wire::ActivityRecord =
        serde_json::from_str(&link.json).expect("a stub body");
    stub_verdict(&body, key_held, || link.linked)
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_garmin_stub_naming_a_filename_takes_its_garmin_id_from_the_linked_holder() {
    let link = named_by_filename(Some(4242));

    assert_eq!(verdict_of(&link, true), FfiStubVerdict::GarminUpdatable);
    assert_eq!(verdict_of(&link, false), FfiStubVerdict::NoKey);
    assert_eq!(state(&link, "i500"), FfiSwapState::Fillable);
    let result = replace(&link, "i500");
    assert_eq!(result.outcome, FfiSwapOutcome::Replaced, "{result:?}");
    assert_eq!(*link.kept_originals.borrow(), vec![(4242, full())]);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_garmin_stub_naming_a_filename_with_no_link_offers_no_update_and_is_not_another_source() {
    let link = named_by_filename(None);

    assert_eq!(verdict_of(&link, true), FfiStubVerdict::NoKey);
    assert_eq!(verdict_of(&link, false), FfiStubVerdict::NoKey);
    assert_eq!(state(&link, "i500"), FfiSwapState::Hidden);
    assert_eq!(replace(&link, "i500").outcome, FfiSwapOutcome::NotEligible);
    assert!(link.sent.borrow().is_empty());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_stub_of_another_source_stays_another_source_whatever_the_link_holds() {
    let mut link = Fake::stub(full());
    link.json = serde_json::json!({
        "id": "i500", "_note": "stub", "source": "STRAVA", "external_id": "123456",
    })
    .to_string();
    link.linked = Some(4242);

    assert_eq!(verdict_of(&link, true), FfiStubVerdict::OtherSource);
    assert_eq!(replace(&link, "i500").outcome, FfiSwapOutcome::NotEligible);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_digit_external_id_wins_over_the_linked_holder() {
    let mut link = Fake::stub(full());
    link.linked = Some(4242);

    assert_eq!(verdict_of(&link, true), FfiStubVerdict::GarminUpdatable);
    replace(&link, "i500");
    assert_eq!(*link.kept_originals.borrow(), vec![(GARMIN_ID, full())]);
}
