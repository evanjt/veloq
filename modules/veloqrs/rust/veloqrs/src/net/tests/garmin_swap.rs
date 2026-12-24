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

fn network() -> FfiCallOutcome {
    FfiCallOutcome {
        kind: FfiCallKind::Network,
        id: None,
        status: None,
        detail: None,
        retry_at_ms: None,
        message: "connection reset".into(),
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
    /// The file read fails with this once a replace has sent, as on a
    /// connection that drops after the write.
    read_back_failure: Option<FfiCallOutcome>,
    /// The activity's JSON cannot be read, as on a flaky connection.
    json_refused: bool,
    kept_originals: RefCell<Vec<(i64, Vec<u8>)>>,
    /// The files the library keeps as the activity's served original, in order.
    served: RefCell<Vec<Vec<u8>>>,
    keep_answer: Result<(), String>,
    rereads: RefCell<u32>,
    /// What the engine remembers of a check, by activity.
    remembered: RefCell<std::collections::HashMap<String, String>>,
    /// The Garmin id the ride's linked Garmin holder names.
    linked: Option<i64>,
    /// The local key the ride is stored under and the intervals.icu id that names it.
    named: Option<(String, String)>,
    /// Every id intervals.icu was asked for, in order.
    asked: RefCell<Vec<String>>,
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
            read_back_failure: None,
            json_refused: false,
            kept_originals: RefCell::new(Vec::new()),
            served: RefCell::new(Vec::new()),
            keep_answer: Ok(()),
            rereads: RefCell::new(0),
            remembered: RefCell::new(Default::default()),
            linked: None,
            named: None,
            asked: RefCell::new(Vec::new()),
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

    fn upstream(&self, id: &str) -> String {
        match &self.named {
            Some((local, upstream)) if local == id => upstream.clone(),
            _ => id.to_string(),
        }
    }

    fn activity_json(&self, id: &str) -> Result<String, FfiCallOutcome> {
        self.asked.borrow_mut().push(id.to_string());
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

    fn activity_file(&self, id: &str) -> Result<Vec<u8>, FfiCallOutcome> {
        self.asked.borrow_mut().push(id.to_string());
        *self.file_reads.borrow_mut() += 1;
        if let Some(failure) = &self.file_failure {
            return Err(failure.clone());
        }
        if let Some(failure) = &self.read_back_failure
            && !self.sent.borrow().is_empty()
        {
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
        self.asked.borrow_mut().push(id.to_string());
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

    fn keep_served(&self, _id: &str, bytes: &[u8]) {
        self.served.borrow_mut().push(bytes.to_vec());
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
fn a_swap_whose_write_may_have_landed_keeps_the_earlier_file_when_the_read_back_fails() {
    let mut link = Fake::new(full(), thin());
    *link.answer.borrow_mut() = network();
    link.lands_unannounced = true;
    link.read_back_failure = Some(network());

    let result = replace(&link, "i500");

    assert_eq!(result.outcome, FfiSwapOutcome::InDoubt, "{result:?}");
    assert_eq!(*link.held.borrow(), full());
    assert_eq!(std::fs::read(link.kept_path("i500")).unwrap(), thin());
    assert_eq!(state(&link, "i500"), FfiSwapState::Undoable);
    assert!(link.served.borrow().is_empty());
}

#[test]
fn a_landed_swap_keeps_garmins_file_as_the_served_original_and_reads_the_activity_again() {
    let link = Fake::new(full(), thin());

    assert_eq!(replace(&link, "i500").outcome, FfiSwapOutcome::Replaced);

    assert_eq!(*link.served.borrow(), vec![full()]);
    assert_eq!(*link.rereads.borrow(), 1);
}

#[test]
fn a_swap_that_did_not_land_keeps_no_served_original() {
    let mut link = Fake::new(full(), thin());
    *link.answer.borrow_mut() = http(429);

    assert_eq!(replace(&link, "i500").outcome, FfiSwapOutcome::Failed);

    assert!(link.served.borrow().is_empty());
    assert_eq!(*link.rereads.borrow(), 0);
}

#[test]
fn an_undo_keeps_the_earlier_file_as_the_served_original_and_reads_the_activity_again() {
    let link = Fake::new(full(), thin());
    replace(&link, "i500");
    link.served.borrow_mut().clear();
    let rereads = *link.rereads.borrow();

    assert_eq!(undo(&link, "i500").outcome, FfiSwapOutcome::Restored);

    assert_eq!(*link.served.borrow(), vec![thin()]);
    assert_eq!(*link.rereads.borrow(), rereads + 1);
}

#[test]
fn a_swap_known_not_to_have_written_removes_the_earlier_file() {
    // The server refused before acting: a rate limit is answered before the
    // write, so nothing can have replaced the earlier file.
    let mut refused = Fake::new(full(), thin());
    *refused.answer.borrow_mut() = http(429);
    refused.read_back_failure = Some(network());

    assert_eq!(replace(&refused, "i500").outcome, FfiSwapOutcome::Failed);
    assert!(!refused.kept_path("i500").exists());
    assert_ne!(state(&refused, "i500"), FfiSwapState::Undoable);

    // The read-back shows the earlier file still held.
    let mut unchanged = Fake::new(full(), thin());
    *unchanged.answer.borrow_mut() = network();
    unchanged.drops = true;

    assert_eq!(replace(&unchanged, "i500").outcome, FfiSwapOutcome::Failed);
    assert_eq!(*unchanged.held.borrow(), thin());
    assert!(!unchanged.kept_path("i500").exists());
    assert_ne!(state(&unchanged, "i500"), FfiSwapState::Undoable);
}

#[test]
fn edited_intervals_are_kept_only_when_the_athlete_edited_them() {
    let mut link = Fake::new(full(), thin());
    link.json = import_json(true, "a");

    replace(&link, "i500");

    assert!(link.sent.borrow()[0].1);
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
fn an_undo_keeps_the_athletes_edited_intervals() {
    let mut link = Fake::new(full(), thin());
    link.json = import_json(true, "a");
    replace(&link, "i500");

    assert_eq!(undo(&link, "i500").outcome, FfiSwapOutcome::Restored);
    assert_eq!(*link.sent.borrow().last().unwrap(), (thin(), true));
}

#[test]
fn a_ride_stored_under_a_local_key_is_asked_for_by_its_intervals_id() {
    let mut link = Fake::new(full(), thin());
    link.named = Some(("src-garmin-7".to_string(), "i1".to_string()));

    check(&link, "src-garmin-7");
    replace(&link, "src-garmin-7");
    undo(&link, "src-garmin-7");

    let asked = link.asked.borrow();
    assert!(!asked.is_empty());
    assert!(asked.iter().all(|id| id == "i1"), "asked for {asked:?}");
}

#[test]
fn a_check_never_writes_to_intervals_icu() {
    let link = Fake::new(full(), thin());
    check(&link, "ro");
    assert!(link.sent.borrow().is_empty());
}

#[test]
fn an_activity_with_no_file_on_intervals_icu_is_neither_offered_nor_written() {
    let link = Fake::new(full(), Vec::new());

    assert_eq!(check(&link, "offer-empty"), FfiSwapState::Checkable);
    assert_eq!(replace(&link, "i500").outcome, FfiSwapOutcome::Failed);
    assert!(link.sent.borrow().is_empty());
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

#[test]
fn forgetting_every_earlier_file_removes_the_folder_with_its_contents() {
    let dir = TempDir::new().unwrap();
    let swap = dir.path().join("garmin-swap");
    std::fs::create_dir_all(&swap).unwrap();
    std::fs::write(swap.join("i500.fit"), b"earlier").unwrap();

    forget_all_in(&swap);

    assert!(!swap.exists());
}

#[test]
fn forgetting_every_earlier_file_with_no_folder_is_not_an_error() {
    let dir = TempDir::new().unwrap();

    forget_all_in(&dir.path().join("garmin-swap"));
}
