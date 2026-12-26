use std::collections::HashMap;
use std::sync::Mutex;

use super::*;
use crate::net::upload_schedule::schedule_loop;
use crate::persistence::record_backup::collect_record_payload;
use crate::persistence::{PersistentEngine, with_persistent_engine};
use crate::test_globals::{init_global_engine, serial_global_state};
use tempfile::TempDir;

const ATHLETE: &str = "i1";
const NOW: i64 = 1_700_000_000_000;

/// intervals.icu as a script: each send takes the next answer, and every
/// request is written down so a test can say what was and was not sent.
struct Fake {
    athlete: Mutex<Option<String>>,
    /// Who holds the credential once the post has gone out, for a sign-in
    /// that lands while the request is in flight.
    athlete_after_send: Option<Option<String>>,
    /// Each send's answer, and the id of the activity the server created for
    /// it whatever the answer said, `None` when it created nothing.
    answers: Mutex<Vec<(FfiCallOutcome, Option<String>)>>,
    /// The activities intervals.icu holds, as the duplicate check lists them.
    server: Mutex<Vec<ListedUpload>>,
    /// Whether a manual create keeps the external id it was sent.
    keeps_external_id: bool,
    /// What looking for a landed activity answers instead of the server's
    /// list, for a look that fails.
    find_answer: Option<FfiCallOutcome>,
    looked: Mutex<Vec<String>>,
    rpe_answer: FfiCallKind,
    writes: WriteSet,
    sent: Mutex<Vec<String>>,
    /// The external id each file send carried.
    external_ids: Mutex<Vec<String>>,
    /// The description each file send carried.
    descriptions: Mutex<Vec<Option<String>>>,
    /// The name each file send carried.
    names: Mutex<Vec<String>>,
    /// The FIT path each file send was handed.
    sent_paths: Mutex<Vec<String>>,
    /// The bytes the file a send named held at the moment it was sent.
    sent_bytes: Mutex<Vec<Option<Vec<u8>>>>,
    manual_bodies: Mutex<Vec<ManualEntry>>,
    rpe: Mutex<Vec<(String, u32)>>,
    during_send: Option<Box<dyn Fn() + Send + Sync>>,
    during_look: Option<Box<dyn Fn() + Send + Sync>>,
    /// What reading each activity back answers, by intervals id. An id with
    /// no answer reads as a request that never arrived.
    read_back: Mutex<HashMap<String, FfiCallOutcome>>,
    read: Mutex<Vec<String>>,
    during_read_back: Option<Box<dyn Fn() + Send + Sync>>,
    /// What replacing a file answers.
    replace_answer: FfiCallKind,
    /// The status a refused replacement carries.
    replace_status: Option<u16>,
    /// Each replacement asked for: the activity and the bytes of the file.
    replaced: Mutex<Vec<(String, Vec<u8>)>>,
    /// The description intervals.icu holds for every activity, `None` for none.
    held_description: Mutex<Option<String>>,
    /// What reading the description answers.
    description_answer: FfiCallKind,
    /// Each description written: the activity and the text.
    described: Mutex<Vec<(String, String)>>,
    /// What sending a pairing answers.
    pair_answer: FfiCallKind,
    /// Each pairing sent: the activity and the planned event.
    paired: Mutex<Vec<(String, i64)>>,
    /// The lift intervals.icu holds over the phone's, `None` for none.
    watch_copy: Mutex<Option<String>>,
    /// How many times the day was listed for an overlapping lift.
    overlap_looks: Mutex<usize>,
}

impl Fake {
    fn answering(answers: Vec<FfiCallOutcome>) -> Self {
        Self::scripted(
            answers
                .into_iter()
                .map(|reply| {
                    let created = (reply.kind == FfiCallKind::Ok)
                        .then(|| reply.id.clone())
                        .flatten();
                    (reply, created)
                })
                .collect(),
        )
    }

    /// Each send answers its reply, and the server creates the activity named
    /// beside it whatever the reply says.
    fn scripted(answers: Vec<(FfiCallOutcome, Option<String>)>) -> Self {
        Self {
            athlete: Mutex::new(Some(ATHLETE.to_string())),
            athlete_after_send: None,
            answers: Mutex::new(answers.into_iter().rev().collect()),
            server: Mutex::new(Vec::new()),
            keeps_external_id: true,
            find_answer: None,
            looked: Mutex::new(Vec::new()),
            rpe_answer: FfiCallKind::Ok,
            writes: WriteSet::ALL,
            sent: Mutex::new(Vec::new()),
            external_ids: Mutex::new(Vec::new()),
            descriptions: Mutex::new(Vec::new()),
            names: Mutex::new(Vec::new()),
            sent_paths: Mutex::new(Vec::new()),
            sent_bytes: Mutex::new(Vec::new()),
            manual_bodies: Mutex::new(Vec::new()),
            rpe: Mutex::new(Vec::new()),
            during_send: None,
            during_look: None,
            read_back: Mutex::new(HashMap::new()),
            read: Mutex::new(Vec::new()),
            during_read_back: None,
            replace_answer: FfiCallKind::Ok,
            replace_status: None,
            replaced: Mutex::new(Vec::new()),
            held_description: Mutex::new(None),
            description_answer: FfiCallKind::Ok,
            described: Mutex::new(Vec::new()),
            pair_answer: FfiCallKind::Ok,
            paired: Mutex::new(Vec::new()),
            watch_copy: Mutex::new(None),
            overlap_looks: Mutex::new(0),
        }
    }

    /// Script what reading `intervals_id` back answers.
    fn reads(self, intervals_id: &str, answer: FfiCallOutcome) -> Self {
        self.read_back
            .lock()
            .unwrap()
            .insert(intervals_id.to_string(), answer);
        self
    }

    fn read(&self) -> Vec<String> {
        self.read.lock().unwrap().clone()
    }

    fn sent(&self) -> Vec<String> {
        self.sent.lock().unwrap().clone()
    }

    fn answer(&self, ride: &FfiRecordingEntry, created: ListedUpload) -> FfiCallOutcome {
        self.sent.lock().unwrap().push(ride.id.clone());
        if let Some(during) = &self.during_send {
            during();
        }
        if let Some(after) = &self.athlete_after_send {
            *self.athlete.lock().unwrap() = after.clone();
        }
        let (reply, created_id) = self
            .answers
            .lock()
            .unwrap()
            .pop()
            .expect("a send the script did not expect");
        if let Some(id) = created_id {
            self.server.lock().unwrap().push(ListedUpload {
                upstream_ref: id,
                ..created
            });
        }
        reply
    }

    /// The activities the server holds, by id.
    fn created(&self) -> Vec<String> {
        self.server
            .lock()
            .unwrap()
            .iter()
            .map(|a| a.upstream_ref.clone())
            .collect()
    }

    fn looked(&self) -> Vec<String> {
        self.looked.lock().unwrap().clone()
    }
}

impl Uplink for Fake {
    fn writes(&self) -> WriteSet {
        self.writes
    }

    fn signed_in(&self) -> Option<String> {
        self.athlete.lock().unwrap().clone()
    }

    fn send_file(
        &self,
        ride: &FfiRecordingEntry,
        _resolution: &Resolution,
        external_id: &str,
    ) -> FfiCallOutcome {
        self.sent_paths.lock().unwrap().push(ride.fit_path.clone());
        self.sent_bytes
            .lock()
            .unwrap()
            .push(std::fs::read(&ride.fit_path).ok());
        self.descriptions.lock().unwrap().push(ride.notes.clone());
        self.names.lock().unwrap().push(ride.name.clone());
        self.external_ids
            .lock()
            .unwrap()
            .push(external_id.to_string());
        let created = ListedUpload {
            external_ref: Some(external_id.to_string()),
            sport: Some(ride.activity_type.clone()),
            ..ListedUpload::default()
        };
        self.answer(ride, created)
    }

    fn send_manual(&self, ride: &FfiRecordingEntry, body: ManualEntry) -> FfiCallOutcome {
        let created = ListedUpload {
            external_ref: self.keeps_external_id.then(|| body.external_ref.clone()),
            start_local: Some(body.start_local.clone()),
            sport: Some(body.sport.clone()),
            ..ListedUpload::default()
        };
        self.manual_bodies.lock().unwrap().push(body);
        self.answer(ride, created)
    }

    fn find_landed(
        &self,
        ride: &FfiRecordingEntry,
        manual: Option<&ManualEntry>,
        external_id: &str,
    ) -> FfiCallOutcome {
        self.looked.lock().unwrap().push(ride.id.clone());
        if let Some(during) = &self.during_look {
            during();
        }
        if let Some(failed) = &self.find_answer {
            return failed.clone();
        }
        let found = landed_match(external_id, manual, &self.server.lock().unwrap());
        answer(FfiCallKind::Ok, found.as_deref(), None)
    }

    fn find_overlapping_lift(
        &self,
        _ride: &FfiRecordingEntry,
        _wall: (i64, i64),
    ) -> FfiCallOutcome {
        *self.overlap_looks.lock().unwrap() += 1;
        let copy = self.watch_copy.lock().unwrap().clone();
        answer(FfiCallKind::Ok, copy.as_deref(), None)
    }

    fn send_rpe(&self, _athlete: Option<&str>, intervals_id: &str, rpe: u32) -> FfiCallOutcome {
        self.rpe
            .lock()
            .unwrap()
            .push((intervals_id.to_string(), rpe));
        answer(self.rpe_answer, None, None)
    }

    fn send_pairing(
        &self,
        _athlete: Option<&str>,
        intervals_id: &str,
        event: i64,
    ) -> FfiCallOutcome {
        self.paired
            .lock()
            .unwrap()
            .push((intervals_id.to_string(), event));
        answer(self.pair_answer, None, None)
    }

    fn replace_file(&self, upstream_ref: &str, path: &Path, _filename: &str) -> FfiCallOutcome {
        self.replaced.lock().unwrap().push((
            upstream_ref.to_string(),
            std::fs::read(path).unwrap_or_default(),
        ));
        answer(self.replace_answer, Some(upstream_ref), self.replace_status)
    }

    fn read_description(&self, _upstream_ref: &str) -> Result<Option<String>, FfiCallOutcome> {
        if self.description_answer != FfiCallKind::Ok {
            return Err(answer(self.description_answer, None, None));
        }
        Ok(self.held_description.lock().unwrap().clone())
    }

    fn send_description(&self, upstream_ref: &str, text: &str) -> FfiCallOutcome {
        self.described
            .lock()
            .unwrap()
            .push((upstream_ref.to_string(), text.to_string()));
        answer(FfiCallKind::Ok, Some(upstream_ref), None)
    }

    fn read_back(&self, _athlete: Option<&str>, intervals_id: &str) -> FfiCallOutcome {
        self.read.lock().unwrap().push(intervals_id.to_string());
        if let Some(during) = &self.during_read_back {
            during();
        }
        self.read_back
            .lock()
            .unwrap()
            .get(intervals_id)
            .cloned()
            .unwrap_or_else(|| answer(FfiCallKind::Network, None, None))
    }
}

fn answer(kind: FfiCallKind, id: Option<&str>, status: Option<u16>) -> FfiCallOutcome {
    FfiCallOutcome {
        kind,
        id: id.map(str::to_string),
        status,
        detail: None,
        retry_at_ms: None,
        message: format!("{kind:?}"),
    }
}

fn landed(id: &str) -> FfiCallOutcome {
    answer(FfiCallKind::Ok, Some(id), None)
}

fn http(status: u16, detail: &str) -> FfiCallOutcome {
    FfiCallOutcome {
        detail: Some(detail.to_string()),
        ..answer(FfiCallKind::Http, None, Some(status))
    }
}

/// A pending ride whose FIT is on disk, recorded by the signed-in athlete.
fn ride(dir: &TempDir, id: &str, created_at: i64) -> FfiRecordingEntry {
    let fit = dir.path().join(format!("{id}.fit"));
    std::fs::write(&fit, b"not parsed by the fake").unwrap();
    FfiRecordingEntry {
        id: id.to_string(),
        kind: "fit".to_string(),
        fit_path: format!("file://{}", fit.display()),
        streams_path: None,
        activity_type: "Ride".to_string(),
        name: format!("Ride {id}"),
        start_time: created_at as f64,
        duration_seconds: 3600.0,
        distance_meters: 20_000.0,
        elevation_gain: None,
        avg_heartrate: None,
        paired_event_id: None,
        created_at: created_at as f64,
        upload_status: "pending".to_string(),
        retry_count: 0,
        last_attempt_at: None,
        last_error: None,
        engine_activity_id: None,
        athlete_id: Some(ATHLETE.to_string()),
        notes: None,
        rpe: None,
        name_typed: None,
        uploads: Vec::new(),
    }
}

/// Insert the recording as the save does, with nothing yet stored for its ride.
fn insert_unplaced(entry: &FfiRecordingEntry) {
    with_persistent_engine(|e| e.insert_recording(entry).unwrap()).unwrap();
}

/// Insert the recording after its save has placed it: a recording that names
/// no engine key has its own row stored under the key the save gives it.
fn insert(entry: &FfiRecordingEntry) {
    if entry.engine_activity_id.is_none() {
        let key = crate::persistence::recordings::provisional_activity_id(&entry.id);
        with_persistent_engine(|e| {
            e.db.execute(
                "INSERT OR IGNORE INTO activity_bodies (activity_id, date, raw) VALUES (?1, 0, '{}')",
                [&key],
            )
            .unwrap()
        })
        .unwrap();
    }
    insert_unplaced(entry);
}

/// The row as the database holds it, read whatever install is open.
fn row(id: &str) -> FfiRecordingEntry {
    with_persistent_engine(|e| e.get_recording(id).unwrap())
        .unwrap()
        .expect("the row")
}

/// Give the ride the provisional activity a save writes, under `key`.
fn with_provisional(mut entry: FfiRecordingEntry, key: &str) -> FfiRecordingEntry {
    let body = crate::FfiActivityBody {
        activity_id: key.to_string(),
        date: 1_700_000_000.0,
        raw: format!(r#"{{"id":"{key}","name":"Ride","type":"Ride","distance":50}}"#),
    };
    with_persistent_engine(|e| {
        e.save_provisional_activity(
            key,
            vec![
                tracematch::GpsPoint::new(46.0, 7.0),
                tracematch::GpsPoint::new(46.001, 7.001),
            ],
            &body,
        )
        .unwrap()
    })
    .unwrap();
    entry.engine_activity_id = Some(key.to_string());
    entry
}

fn intervals_id_of_activity(key: &str) -> Option<String> {
    with_persistent_engine(|e| crate::persistence::ride_sources::intervals_ref_of(&e.db, key))
        .unwrap()
}

fn now() -> i64 {
    NOW
}

/// One pass of the schedule worker over the open engine, as the app runs it,
/// with the request faked: the queue says a ride is due, and the worker acts.
fn one_scheduled_pass(uplink: &dyn Uplink) {
    let mut wakes = 0;
    schedule_loop(
        now,
        || {
            crate::error::with_reader(crate::persistence::recordings::pooled::next_due_at)
                .ok()
                .and_then(Result::ok)
                .flatten()
        },
        |_| {
            wakes += 1;
            wakes < 1
        },
        || false,
        || drain(uplink, &now),
        || sweep(uplink, &now),
    );
}

/// Scenario: a ride is due and the device is online, and nothing on the
/// JavaScript side is running.
/// Expected behaviour: the schedule uploads it itself, the row is `uploaded`
/// with the server's id, and the provisional row has taken that id so the next
/// sync does not store the ride twice.
#[test]
fn a_due_ride_online_is_uploaded_and_its_provisional_row_reconciled() {
    let _serial = serial_global_state();
    let dir = init_global_engine("upload_due_ride.db");
    insert(&with_provisional(ride(&dir, "r1", 1_000), "local-r1"));
    let fake = Fake::answering(vec![landed("i9")]);

    one_scheduled_pass(&fake);

    assert_eq!(fake.sent(), vec!["r1"]);
    let r1 = row("r1");
    assert_eq!(r1.upload_status, "uploaded");
    assert_eq!(r1.intervals_ref(), Some("i9"));
    assert!(r1.linked(), "the provisional row took the id");
    assert_eq!(intervals_id_of_activity("local-r1").as_deref(), Some("i9"));
}

/// Scenario: two rides are due and the grant lacks write permission.
/// Expected behaviour: the first is `permissionBlocked`, the drain stops there
/// and the second is never sent, and the refusal is announced.
#[test]
fn a_403_leaves_the_ride_permission_blocked_and_stops_the_drain() {
    let _serial = serial_global_state();
    let dir = init_global_engine("upload_403.db");
    insert(&ride(&dir, "r1", 1_000));
    insert(&ride(&dir, "r2", 2_000));
    let fake = Fake::answering(vec![http(403, "forbidden")]);

    one_scheduled_pass(&fake);

    assert_eq!(fake.sent(), vec!["r1"], "the second ride is not sent");
    assert_eq!(row("r1").upload_status, "permissionBlocked");
    assert_eq!(row("r2").upload_status, "pending");
}

/// Scenario: a restore lands while the request is in flight, which moves the
/// engine install on, and the server answers that it took the ride.
/// Expected behaviour: nothing is written: the row stays where the begin left
/// it, with no id, and the provisional row carries none.
#[test]
fn a_ride_whose_install_changed_mid_request_writes_nothing() {
    let _serial = serial_global_state();
    let dir = init_global_engine("upload_install_moved.db");
    let mut entry = with_provisional(ride(&dir, "r1", 1_000), "local-r1");
    entry.rpe = Some(6);
    insert(&entry);
    let mut fake = Fake::answering(vec![landed("i9")]);
    fake.during_send = Some(Box::new(crate::persistence::invalidate_engine_install));

    let result = upload_ride("r1", false, &fake, &now);

    assert_eq!(result.outcome, FfiUploadOutcome::Uploaded);
    let r1 = row("r1");
    assert_eq!(r1.upload_status, "uploading");
    assert_eq!(r1.intervals_ref(), None);
    assert!(!r1.linked());
    assert!(!r1.effort_sent());
    assert_eq!(intervals_id_of_activity("local-r1"), None);
}

/// Scenario: a partial clear moves the install while a ride's request is out,
/// and the request then succeeds.
/// Expected behaviour: the outcome is dropped, and the ride is released as in
/// doubt once its run ends, so it is never left uploading and the next drain
/// looks on the target before it sends again.
#[test]
fn a_ride_whose_install_moved_in_a_partial_clear_is_released_when_its_run_ends() {
    let _serial = serial_global_state();
    let dir = init_global_engine("upload_partial_clear_release.db");
    insert(&ride(&dir, "r1", 1_000));
    let mut fake = Fake::answering(vec![landed("i9")]);
    fake.during_send = Some(Box::new(|| {
        owe_release_to_live_runs();
        crate::persistence::invalidate_engine_install();
    }));

    let result = upload_ride("r1", false, &fake, &now);

    assert_eq!(result.outcome, FfiUploadOutcome::Uploaded);
    let r1 = row("r1");
    assert_eq!(r1.upload_status, "pending");
    assert!(in_doubt("r1"));
    assert_eq!(r1.intervals_ref(), None);

    drain(&fake, &an_hour_later);
    assert_eq!(fake.sent(), vec!["r1".to_string()], "sent once, not twice");
}

/// Scenario: each answer the server can give for one ride.
/// Expected behaviour: each lands the ride in the state the queue has always
/// put it in, and answers the outcome the review screen branches on.
#[test]
fn each_answer_moves_the_ride_by_its_own_transition() {
    let _serial = serial_global_state();
    let dir = init_global_engine("upload_answers.db");
    let cases = [
        (
            answer(FfiCallKind::Unauthorized, None, Some(401)),
            FfiUploadOutcome::AuthExpired,
            "pending",
            0,
        ),
        (
            answer(FfiCallKind::Network, None, None),
            FfiUploadOutcome::Network,
            "pending",
            0,
        ),
        (http(500, "busy"), FfiUploadOutcome::Retriable, "pending", 1),
        (
            answer(FfiCallKind::RateLimited, None, Some(429)),
            FfiUploadOutcome::Retriable,
            "pending",
            1,
        ),
        (
            answer(FfiCallKind::Internal, None, None),
            FfiUploadOutcome::Retriable,
            "pending",
            1,
        ),
        (
            http(400, "bad file"),
            FfiUploadOutcome::Rejected,
            "failed",
            0,
        ),
    ];
    for (i, (reply, outcome, status, retries)) in cases.into_iter().enumerate() {
        let id = format!("r{i}");
        insert(&ride(&dir, &id, 1_000 + i as i64));
        let fake = Fake::answering(vec![reply]);
        let result = upload_ride(&id, false, &fake, &now);
        assert_eq!(result.outcome, outcome, "{id}");
        let now_row = row(&id);
        assert_eq!(now_row.upload_status, status, "{id}");
        assert_eq!(now_row.retry_count, retries, "{id}");
    }
    assert_eq!(
        row("r5").last_error.as_deref(),
        Some("bad file"),
        "the server's own words are kept"
    );
}

/// Scenario: another athlete signs in while the post is in flight, so the
/// engine refuses to send it under their credential.
/// Expected behaviour: the ride is held for its own athlete rather than
/// requeued for the one now signed in.
#[test]
fn a_post_refused_for_another_athlete_holds_the_ride() {
    let _serial = serial_global_state();
    let dir = init_global_engine("upload_refused_other.db");
    insert(&ride(&dir, "r1", 1_000));
    let mut fake = Fake::answering(vec![answer(FfiCallKind::OtherAthlete, None, None)]);
    fake.athlete_after_send = Some(Some("i2".into()));

    let result = upload_ride("r1", false, &fake, &now);

    assert_eq!(result.outcome, FfiUploadOutcome::OtherAthlete);
    let r1 = row("r1");
    assert_eq!(r1.upload_status, "localOnly");
    assert_eq!(r1.intervals_ref(), None);
}

/// Scenario: a ride stamped with another athlete, and one with no stamp, are
/// due while this athlete is signed in.
/// Expected behaviour: neither is sent, both are held, and the drain stops.
#[test]
fn another_athletes_ride_is_held_and_never_sent() {
    let _serial = serial_global_state();
    let dir = init_global_engine("upload_other_athlete.db");
    let mut theirs = ride(&dir, "r1", 1_000);
    theirs.athlete_id = Some("i2".into());
    insert(&theirs);
    let mut nobodys = ride(&dir, "r2", 2_000);
    nobodys.athlete_id = None;
    insert(&nobodys);
    let fake = Fake::answering(vec![]);

    assert_eq!(
        upload_ride("r1", false, &fake, &now).outcome,
        FfiUploadOutcome::OtherAthlete
    );
    drain(&fake, &now);

    assert!(fake.sent().is_empty());
    assert_eq!(row("r1").upload_status, "localOnly");
    assert_eq!(row("r2").upload_status, "localOnly");
}

/// Scenario: a ride with no account, from a queue adopted before one was
/// connected, is uploaded by hand while an athlete is signed in.
/// Expected behaviour: it is sent under the signed-in account, and the row
/// names that account from then on.
#[test]
fn a_manual_upload_of_an_unowned_ride_is_sent_under_the_signed_in_athlete() {
    let _serial = serial_global_state();
    let dir = init_global_engine("upload_unowned_manual.db");
    let mut unowned = ride(&dir, "r1", 1_000);
    unowned.athlete_id = None;
    insert(&unowned);
    let fake = Fake::answering(vec![landed("i9")]);

    let result = upload_ride("r1", true, &fake, &now);

    assert_eq!(result.outcome, FfiUploadOutcome::Uploaded);
    assert_eq!(fake.sent(), vec!["r1"]);
    assert_eq!(row("r1").athlete_id.as_deref(), Some(ATHLETE));
}

/// Scenario: a ride with no account is uploaded by hand while nobody is signed
/// in, so there is no account it could be sent under.
/// Expected behaviour: it is neither sent nor moved, and keeps its account
/// empty.
#[test]
fn a_manual_upload_of_an_unowned_ride_waits_while_nobody_is_signed_in() {
    let _serial = serial_global_state();
    let dir = init_global_engine("upload_unowned_nobody.db");
    let mut unowned = ride(&dir, "r1", 1_000);
    unowned.athlete_id = None;
    insert(&unowned);
    let fake = Fake::answering(vec![]);
    *fake.athlete.lock().unwrap() = None;

    let result = upload_ride("r1", true, &fake, &now);

    assert_eq!(result.outcome, FfiUploadOutcome::OtherAthlete);
    assert!(fake.sent().is_empty());
    assert_eq!(row("r1").athlete_id, None);
    assert_eq!(row("r1").upload_status, "pending");
}

/// Scenario: a ride whose FIT has gone from the device is due, ahead of one
/// whose file is there.
/// Expected behaviour: the first parks as failed and says why, and the drain
/// goes on to upload the second.
#[test]
fn a_missing_file_parks_the_ride_and_the_drain_goes_on() {
    let _serial = serial_global_state();
    let dir = init_global_engine("upload_missing.db");
    let mut gone = ride(&dir, "r1", 1_000);
    gone.fit_path = format!("file://{}/nowhere.fit", dir.path().display());
    insert(&gone);
    insert(&ride(&dir, "r2", 2_000));
    let fake = Fake::answering(vec![landed("i9")]);

    drain(&fake, &now);

    assert_eq!(fake.sent(), vec!["r2"]);
    let r1 = row("r1");
    assert_eq!(r1.upload_status, "failed");
    assert_eq!(r1.last_error.as_deref(), Some("FIT file missing on device"));
    assert_eq!(row("r2").upload_status, "uploaded");
}

/// Scenario: a 500 counts an attempt and sets a backoff, and the drain runs
/// again straight after.
/// Expected behaviour: the ride is not due yet, so it is not sent twice.
#[test]
fn a_ride_in_its_backoff_is_not_sent_again_by_the_next_drain() {
    let _serial = serial_global_state();
    let dir = init_global_engine("upload_backoff.db");
    insert(&ride(&dir, "r1", 1_000));
    let fake = Fake::answering(vec![http(503, "busy")]);

    drain(&fake, &now);
    drain(&fake, &now);

    assert_eq!(fake.sent(), vec!["r1"]);
}

/// Scenario: the athlete taps Upload now on a ride that parked as failed, and
/// again on one already in flight.
/// Expected behaviour: the parked ride is requeued and sent; the one in flight
/// is not sent a second time.
#[test]
fn upload_now_requeues_a_parked_ride_and_leaves_one_in_flight() {
    let _serial = serial_global_state();
    let dir = init_global_engine("upload_now.db");
    let mut parked = ride(&dir, "r1", 1_000);
    parked.upload_status = "failed".into();
    parked.retry_count = 5;
    insert(&parked);
    let mut sending = ride(&dir, "r2", 2_000);
    sending.upload_status = "uploading".into();
    insert(&sending);
    let fake = Fake::answering(vec![landed("i9")]);

    assert_eq!(
        upload_ride("r1", true, &fake, &now).outcome,
        FfiUploadOutcome::Uploaded
    );
    assert_eq!(
        upload_ride("r2", true, &fake, &now).outcome,
        FfiUploadOutcome::NotStarted
    );

    assert_eq!(fake.sent(), vec!["r1"]);
    assert_eq!(row("r1").upload_status, "uploaded");
    assert_eq!(row("r2").upload_status, "uploading");
}

/// Scenario: an automatic pass meets a ride another run already began.
/// Expected behaviour: it is not sent, and the answer says nothing started.
#[test]
fn a_ride_that_is_not_pending_is_not_sent_by_an_automatic_pass() {
    let _serial = serial_global_state();
    let dir = init_global_engine("upload_not_pending.db");
    let mut sending = ride(&dir, "r1", 1_000);
    sending.upload_status = "uploading".into();
    insert(&sending);
    let fake = Fake::answering(vec![]);

    let result = upload_ride("r1", false, &fake, &now);

    assert_eq!(result.outcome, FfiUploadOutcome::NotStarted);
    assert!(fake.sent().is_empty());
    assert_eq!(
        upload_ride("nobody", false, &fake, &now).outcome,
        FfiUploadOutcome::NotStarted
    );
}

/// Scenario: a manual entry with its body on disk, and one whose body is gone.
/// Expected behaviour: the first posts the stored body with its times rounded
/// to whole seconds; the second parks as missing with nothing sent.
#[test]
fn a_manual_entry_posts_its_stored_body() {
    let _serial = serial_global_state();
    let dir = init_global_engine("upload_manual.db");
    let body_path = dir.path().join("m1.json");
    std::fs::write(
        &body_path,
        r#"{"type":"Rowing","name":"Erg","start_date_local":"2026-01-02T07:00:00",
            "elapsed_time":1800.4,"moving_time":1799.6,"distance":6000,"trainer":true}"#,
    )
    .unwrap();
    let mut entry = ride(&dir, "m1", 1_000);
    entry.kind = "manual".into();
    entry.fit_path = String::new();
    entry.streams_path = Some(format!("file://{}", body_path.display()));
    insert(&entry);
    let mut bodiless = entry.clone();
    bodiless.id = "m2".into();
    bodiless.created_at = 2_000.0;
    bodiless.streams_path = Some(format!("{}/gone.json", dir.path().display()));
    insert(&bodiless);
    let fake = Fake::answering(vec![landed("i9")]);

    assert_eq!(
        upload_ride("m1", false, &fake, &now).outcome,
        FfiUploadOutcome::Uploaded
    );
    let missing = upload_ride("m2", false, &fake, &now);

    let posted = fake.manual_bodies.lock().unwrap().clone();
    assert_eq!(posted.len(), 1);
    assert_eq!(posted[0].sport, "Rowing");
    assert_eq!(posted[0].elapsed_s, 1800);
    assert_eq!(posted[0].moving_s, Some(1800));
    assert!(posted[0].trainer);
    assert!(!posted[0].commute);
    assert_eq!(
        posted[0].external_ref, "m1",
        "the entry is posted under its own id"
    );
    assert_eq!(missing.outcome, FfiUploadOutcome::Missing);
    assert_eq!(row("m2").upload_status, "failed");
    assert_eq!(fake.sent(), vec!["m1"]);
}

/// Scenario: a manual entry recorded against a planned workout lands. The
/// create request does not carry the pairing.
/// Expected behaviour: the pairing goes up on the activity the create made,
/// and the recording settles as uploaded.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_manual_entry_landed_against_a_planned_workout_is_paired_on_its_activity() {
    let _serial = serial_global_state();
    let dir = init_global_engine("upload_manual_paired.db");
    let mut entry = manual_entry(&dir, "m1", 1_000);
    entry.paired_event_id = Some(42.0);
    insert(&entry);
    let fake = Fake::answering(vec![landed("i9")]);

    assert_eq!(
        upload_ride("m1", false, &fake, &now).outcome,
        FfiUploadOutcome::Uploaded
    );

    assert_eq!(
        *fake.paired.lock().unwrap(),
        vec![("i9".to_string(), 42)],
        "the pairing goes to the activity the create made"
    );
    assert_eq!(row("m1").upload_status, "uploaded");
}

/// Scenario: a manual entry against a planned workout lands, and intervals.icu
/// refuses the pairing request. The next sweep finds the server answering.
/// Expected behaviour: the upload still reads as uploaded with its id, the
/// pairing stays owed, and the sweep sends it once.
#[test]
fn a_refused_pairing_keeps_the_upload_and_the_next_sweep_sends_it() {
    let _serial = serial_global_state();
    let dir = init_global_engine("upload_manual_pairing_refused.db");
    let mut entry = manual_entry(&dir, "m1", 1_000);
    entry.paired_event_id = Some(42.0);
    insert(&entry);
    let mut refusing = Fake::answering(vec![landed("i9")]);
    refusing.pair_answer = FfiCallKind::Network;

    let result = upload_ride("m1", false, &refusing, &now);

    assert_eq!(
        result.outcome,
        FfiUploadOutcome::Uploaded,
        "a refused pairing is not a failed upload"
    );
    assert_eq!(row("m1").upload_status, "uploaded");
    assert!(
        exists("m1"),
        "the recording is kept while its pairing is owed"
    );
    assert_eq!(
        *refusing.paired.lock().unwrap(),
        vec![("i9".to_string(), 42)]
    );

    let taking = Fake::answering(vec![]);
    sweep(&taking, &now);

    assert_eq!(
        *taking.paired.lock().unwrap(),
        vec![("i9".to_string(), 42)],
        "the sweep sends the owed pairing"
    );
    assert!(
        with_persistent_engine(|e| e.recording_pairing_sent("m1").unwrap()).unwrap(),
        "the pairing is kept as sent once the server takes it"
    );
}

/// Scenario: a manual entry stored without the optional fields.
/// Expected behaviour: the request omits each unset field rather than sending
/// a null, and the two flags go up as false.
#[test]
fn a_stored_manual_body_omits_what_it_does_not_say() {
    let stored = crate::persistence::manual_entries::StoredEntry {
        activity_id: "local-recording-m1".into(),
        recording_id: Some("m1".into()),
        sport: "Yoga".into(),
        name: "Evening".into(),
        start_time: 1_785_952_800_000,
        utc_offset_s: Some(7_200),
        elapsed_s: 1800,
        moving_s: None,
        distance_m: None,
        elevation_gain_m: None,
        avg_heartrate_bpm: None,
        description: None,
        trainer: false,
        commute: false,
    };
    let body = ManualEntry::from_stored(&stored, "m1");
    assert_eq!(body.start_local, "2026-08-05T20:00:00");
    assert_eq!(body.distance_m, None);
    assert_eq!(body.moving_s, None);
    assert_eq!(body.sport, "Yoga");
    assert!(!body.trainer);
    assert!(!body.commute);
}

/// A manual entry with its body on disk, recorded by the signed-in athlete.
fn manual_entry(dir: &TempDir, id: &str, created_at: i64) -> FfiRecordingEntry {
    let body_path = dir.path().join(format!("{id}.manual.json"));
    std::fs::write(
        &body_path,
        r#"{"type":"Rowing","name":"Erg","start_date_local":"2026-01-02T07:00:00",
            "elapsed_time":1800}"#,
    )
    .unwrap();
    let mut entry = ride(dir, id, created_at);
    entry.kind = "manual".into();
    entry.fit_path = String::new();
    entry.streams_path = Some(format!("file://{}", body_path.display()));
    entry
}

fn in_doubt(id: &str) -> bool {
    with_persistent_engine(|e| e.recording_upload_in_doubt(id).unwrap())
        .unwrap()
        .expect("the row")
}

/// An hour on, past any backoff a first attempt sets.
fn an_hour_later() -> i64 {
    NOW + 3_600_000
}

/// Scenario: a manual entry's create is applied by the server, but the answer
/// is lost: once to a read timeout, once to a proxy's 502. The queue drains
/// again once the backoff has run.
/// Expected behaviour: the second drain finds the activity on the server and
/// settles the ride as uploaded with its id, and the server holds one
/// activity, never two.
#[test]
fn a_manual_entry_whose_create_landed_unanswered_is_not_posted_again() {
    let _serial = serial_global_state();
    let dir = init_global_engine("upload_manual_unanswered.db");
    let lost_answers = [
        answer(FfiCallKind::Network, None, None),
        http(502, "bad gateway"),
    ];
    for (i, lost) in lost_answers.into_iter().enumerate() {
        let id = format!("m{i}");
        let mut entry = manual_entry(&dir, &id, 1_000 + i as i64);
        entry.rpe = Some(5);
        insert(&entry);
        let created = format!("i{}", 90 + i);
        let fake = Fake::scripted(vec![
            (lost, Some(created.clone())),
            (landed("i-duplicate"), Some("i-duplicate".into())),
        ]);

        drain(&fake, &now);
        drain(&fake, &an_hour_later);

        assert_eq!(fake.sent(), vec![id.clone()], "{id} was posted again");
        assert_eq!(fake.created(), vec![created.clone()], "{id}");
        let settled = row(&id);
        assert_eq!(settled.upload_status, "uploaded", "{id}");
        assert_eq!(settled.intervals_ref(), Some(created.as_str()), "{id}");
        assert!(!in_doubt(&id), "{id}");
        assert_eq!(
            *fake.rpe.lock().unwrap(),
            vec![(created, 5)],
            "the effort goes to the activity found"
        );
    }
}

/// Scenario: the server applies a manual create and drops the external id it
/// was sent, and the answer is lost to a timeout.
/// Expected behaviour: the next attempt finds the activity by its start and
/// type, and posts nothing.
#[test]
fn a_landed_manual_entry_without_its_external_id_is_found_by_start_and_type() {
    let _serial = serial_global_state();
    let dir = init_global_engine("upload_manual_no_external_id.db");
    insert(&manual_entry(&dir, "m1", 1_000));
    let mut fake = Fake::scripted(vec![(
        answer(FfiCallKind::Network, None, None),
        Some("i9".into()),
    )]);
    fake.keeps_external_id = false;

    drain(&fake, &now);
    drain(&fake, &an_hour_later);

    assert_eq!(fake.sent(), vec!["m1"]);
    assert_eq!(row("m1").intervals_ref(), Some("i9"));
}

/// Scenario: a phone recording still waiting to upload is backed up, and the
/// backup is restored on a new phone where intervals.icu already holds the
/// activity the owed upload would post.
/// Expected behaviour: the restored upload looks for that activity first, so
/// nothing is sent and the recording settles under the id the server holds.
#[test]
fn a_restored_owed_upload_looks_for_the_activity_before_it_is_sent() {
    let _serial = serial_global_state();
    let dir = init_global_engine("upload_restored_owed_look.db");
    moved_container(&dir);
    let bytes: Vec<u8> = (0..2500u32).map(|i| (i % 233) as u8).collect();

    let source_dir = TempDir::new().unwrap();
    let source =
        PersistentEngine::new(source_dir.path().join("source.db").to_str().unwrap()).unwrap();
    source.insert_recording(&ride(&dir, "r1", 1_000)).unwrap();
    let backup = serde_json::to_string(&collect_record_payload(&source.db).unwrap()).unwrap();

    // The ride the restore places the recording on, with the original kept
    // under it. The recording's own file does not travel, so it is sent from
    // the kept original.
    with_provisional(ride(&dir, "r1", 1_000), "local-r1");
    with_persistent_engine(|e| {
        crate::persistence::originals::keep_original(
            &e.db,
            "local-r1",
            crate::persistence::SourceKind::Phone,
            "fit",
            &bytes,
            1,
        )
        .unwrap();
        let result = e.restore_record_json(&backup).unwrap();
        assert_eq!(result.unplaced, 0);
    })
    .unwrap();
    let fake = Fake::answering(vec![landed("i9")]);
    fake.server.lock().unwrap().push(ListedUpload {
        upstream_ref: "i9".into(),
        external_ref: Some("r1".into()),
        ..ListedUpload::default()
    });

    upload_ride("r1", false, &fake, &now);
    set_files_root("");

    assert_eq!(fake.looked(), vec!["r1"]);
    assert!(fake.sent().is_empty(), "the restored ride was sent again");
    let settled = row("r1");
    assert_eq!(settled.upload_status, "uploaded");
    assert_eq!(settled.intervals_ref(), Some("i9"));
}

/// Scenario: a ride joined an activity intervals.icu already holds, and the
/// athlete saves it by hand.
/// Expected behaviour: nothing is sent and the answer says the activity was
/// held. A ride that was sent says no such thing.
#[test]
fn a_ride_joined_to_a_held_activity_answers_held_and_a_sent_one_does_not() {
    let _serial = serial_global_state();
    let dir = init_global_engine("upload_held_answer.db");
    insert(&with_provisional(ride(&dir, "r1", 1_000), "local-r1"));
    insert(&with_provisional(ride(&dir, "r2", 2_000), "local-r2"));
    with_persistent_engine(|e| {
        crate::persistence::ride_sources::link_intervals(&e.db, "local-r1", "i500", 1).unwrap()
    })
    .unwrap();
    let fake = Fake::answering(vec![landed("i9")]);

    let held = upload_ride("r1", true, &fake, &now);
    let sent = upload_ride("r2", true, &fake, &now);

    assert_eq!(held.outcome, FfiUploadOutcome::Uploaded);
    assert!(held.held_upstream);
    assert_eq!(sent.outcome, FfiUploadOutcome::Uploaded);
    assert!(!sent.held_upstream);
    assert_eq!(fake.sent(), vec!["r2"]);
}

/// Scenario: the save joined the recording to an activity intervals.icu holds
/// before the athlete's manual upload runs. The join closed the upload under
/// the recording's own key and moved the recording onto the row it joined.
/// Expected behaviour: nothing is sent and the manual call still answers that
/// the activity was held, once: the answer is read out of the engine's memory
/// and a second call reads the row alone.
#[test]
fn a_join_that_closed_the_upload_first_still_answers_held() {
    let _serial = serial_global_state();
    let dir = init_global_engine("upload_held_join_first.db");
    insert(&with_provisional(
        ride(&dir, "r1", 1_000),
        "local-recording-r1",
    ));
    // The activity the sync stored: a row with no recording and no upload.
    with_provisional(ride(&dir, "r2", 2_000), "held-row");
    with_persistent_engine(|e| {
        crate::persistence::ride_sources::link_intervals(&e.db, "held-row", "i500", 1).unwrap();
        crate::persistence::ride_uploads::settle_on_join(
            &e.db,
            "local-recording-r1",
            "held-row",
            5,
        )
        .unwrap();
        e.db.execute(
            "UPDATE recordings SET engine_activity_id = 'held-row' WHERE id = 'r1'",
            [],
        )
        .unwrap();
    })
    .unwrap();
    let fake = Fake::answering(vec![landed("i9")]);

    let result = upload_ride("r1", true, &fake, &now);
    let again = upload_ride("r1", true, &fake, &now);

    assert_eq!(result.outcome, FfiUploadOutcome::Uploaded);
    assert!(result.held_upstream);
    assert!(!again.held_upstream, "the answer is read once");
    assert!(fake.sent().is_empty());
}

/// Scenario: the watch's copy of an activity is stored and held by
/// intervals.icu, and the athlete saves the phone's recording of it. The save
/// inserts the recording, which wakes the schedule, before it has placed the
/// recording on a row.
/// Expected behaviour: a drain in that gap sends nothing, since the recording's
/// key names no stored row yet, and once the join has landed a second drain
/// still sends nothing and the upload is closed under the held activity.
#[test]
fn a_recording_is_not_sent_before_its_save_has_placed_it() {
    let _serial = serial_global_state();
    let dir = init_global_engine("upload_unplaced_recording.db");
    with_provisional(ride(&dir, "w1", 500), "i200");
    with_persistent_engine(|e| {
        crate::persistence::ride_sources::link_intervals(&e.db, "i200", "i200", 1).unwrap()
    })
    .unwrap();
    insert_unplaced(&ride(&dir, "r1", 1_000));
    let fake = Fake::answering(vec![landed("i300")]);

    drain(&fake, &now);
    assert!(fake.sent().is_empty(), "sent before the save placed it");
    assert_eq!(
        with_persistent_engine(
            |e| crate::persistence::recordings::pooled::next_due_at(&e.db).unwrap()
        )
        .unwrap(),
        None,
        "an unplaced recording is not due"
    );

    with_persistent_engine(|e| {
        crate::persistence::ride_uploads::settle_on_join(&e.db, "local-recording-r1", "i200", 5)
            .unwrap();
        e.db.execute(
            "UPDATE recordings SET engine_activity_id = 'i200' WHERE id = 'r1'",
            [],
        )
        .unwrap();
    })
    .unwrap();
    drain(&fake, &now);

    assert!(fake.sent().is_empty(), "the joined recording was sent");
    let settled = row("r1");
    assert_eq!(settled.upload_status, "uploaded");
    assert_eq!(settled.intervals_ref(), Some("i200"));
}

/// Scenario: a create times out without reaching the server, and the next
/// attempt looks and finds nothing.
/// Expected behaviour: the entry is posted again and lands, and the mark is
/// gone once it has.
#[test]
fn a_ride_the_server_does_not_hold_is_sent_again_after_the_look() {
    let _serial = serial_global_state();
    let dir = init_global_engine("upload_manual_not_landed.db");
    insert(&manual_entry(&dir, "m1", 1_000));
    let fake = Fake::scripted(vec![
        (answer(FfiCallKind::Network, None, None), None),
        (landed("i10"), Some("i10".into())),
    ]);

    drain(&fake, &now);
    assert!(in_doubt("m1"), "a lost answer leaves the ride in doubt");
    drain(&fake, &an_hour_later);

    assert_eq!(fake.looked(), vec!["m1"]);
    assert_eq!(fake.sent(), vec!["m1", "m1"]);
    assert_eq!(fake.created(), vec!["i10"]);
    let settled = row("m1");
    assert_eq!(settled.upload_status, "uploaded");
    assert_eq!(settled.intervals_ref(), Some("i10"));
    assert!(!in_doubt("m1"));
}

/// Scenario: the server created the activity, but its answer carried no id.
/// Expected behaviour: the ride looks for the activity and settles as it, with
/// the provisional row reconciled, so the next sync does not store it twice.
#[test]
fn a_landed_answer_with_no_id_is_settled_by_looking_for_the_activity() {
    let _serial = serial_global_state();
    let dir = init_global_engine("upload_idless_answer.db");
    insert(&with_provisional(ride(&dir, "r1", 1_000), "local-r1"));
    let fake = Fake::scripted(vec![(
        answer(FfiCallKind::Ok, None, None),
        Some("i9".into()),
    )]);

    one_scheduled_pass(&fake);

    assert_eq!(fake.sent(), vec!["r1"]);
    assert_eq!(fake.looked(), vec!["r1"]);
    let r1 = row("r1");
    assert_eq!(r1.upload_status, "uploaded");
    assert_eq!(r1.intervals_ref(), Some("i9"));
    assert!(r1.linked());
    assert_eq!(intervals_id_of_activity("local-r1").as_deref(), Some("i9"));
}

/// Scenario: the answer carried no id and the look finds nothing.
/// Expected behaviour: the ride is not uploaded. It stays pending and in
/// doubt, so the next attempt looks before it posts.
#[test]
fn a_landed_answer_with_no_id_and_no_find_leaves_the_ride_in_doubt() {
    let _serial = serial_global_state();
    let dir = init_global_engine("upload_idless_unfound.db");
    insert(&ride(&dir, "r1", 1_000));
    let fake = Fake::scripted(vec![(answer(FfiCallKind::Ok, None, None), None)]);

    let result = upload_ride("r1", false, &fake, &now);

    assert_eq!(result.outcome, FfiUploadOutcome::Retriable);
    assert_eq!(fake.looked(), vec!["r1"]);
    assert_eq!(row("r1").upload_status, "pending");
    assert!(in_doubt("r1"));
}

/// Scenario: a ride in doubt is due, and the look itself fails: once to the
/// network, once to a 500, once to a 400.
/// Expected behaviour: nothing is posted, the ride stays pending and in doubt,
/// and the next attempt looks again.
#[test]
fn a_failed_look_sends_nothing_and_keeps_the_ride_in_doubt() {
    let _serial = serial_global_state();
    let dir = init_global_engine("upload_look_failed.db");
    let failures = [
        (
            answer(FfiCallKind::Network, None, None),
            FfiUploadOutcome::Network,
        ),
        (http(500, "busy"), FfiUploadOutcome::Retriable),
        (http(400, "bad window"), FfiUploadOutcome::Retriable),
    ];
    for (i, (failure, outcome)) in failures.into_iter().enumerate() {
        let id = format!("m{i}");
        insert(&manual_entry(&dir, &id, 1_000 + i as i64));
        with_persistent_engine(|e| e.set_recording_upload_in_doubt(&id, true).unwrap()).unwrap();
        let mut fake = Fake::answering(vec![]);
        fake.find_answer = Some(failure);

        let result = upload_ride(&id, false, &fake, &now);

        assert_eq!(result.outcome, outcome, "{id}");
        assert_eq!(fake.looked(), vec![id.clone()], "{id}");
        assert!(fake.sent().is_empty(), "{id}");
        assert_eq!(row(&id).upload_status, "pending", "{id}");
        assert!(in_doubt(&id), "{id}");
    }
}

/// Scenario: a ride is in doubt, and a restore moves the install on while the
/// look for it is out.
/// Expected behaviour: the mark cannot be written under the live install, so
/// nothing is sent.
#[test]
fn a_ride_whose_install_changed_during_the_look_is_not_sent() {
    let _serial = serial_global_state();
    let dir = init_global_engine("upload_install_moved_look.db");
    insert(&ride(&dir, "r1", 1_000));
    with_persistent_engine(|e| e.set_recording_upload_in_doubt("r1", true).unwrap()).unwrap();
    let mut fake = Fake::answering(vec![landed("i9")]);
    fake.during_look = Some(Box::new(crate::persistence::invalidate_engine_install));

    upload_ride("r1", false, &fake, &now);

    assert_eq!(fake.looked(), vec!["r1"]);
    assert!(fake.sent().is_empty());
}

/// Scenario: the write that marks a ride in doubt fails.
/// Expected behaviour: nothing is sent, the ride waits as a held send and
/// keeps its attempts, and the next attempt can send once the mark can be
/// written.
#[test]
fn a_ride_whose_mark_cannot_be_written_is_not_sent() {
    let _serial = serial_global_state();
    let dir = init_global_engine("upload_mark_failed.db");
    insert(&ride(&dir, "r1", 1_000));
    with_persistent_engine(|e| {
        e.db.execute_batch(
            "CREATE TRIGGER refuse_mark BEFORE UPDATE OF in_doubt ON ride_uploads \
             WHEN NEW.in_doubt = 1 BEGIN SELECT RAISE(ABORT, 'read-only mark'); END",
        )
        .unwrap();
    })
    .unwrap();
    let fake = Fake::answering(vec![landed("i9")]);

    let result = upload_ride("r1", false, &fake, &now);

    assert!(fake.sent().is_empty());
    assert_eq!(result.outcome, FfiUploadOutcome::Network);
    assert_eq!(row("r1").upload_status, "pending");
    assert_eq!(row("r1").retry_count, 0);
    assert!(!in_doubt("r1"));
}

/// Scenario: a ride's request is in flight, and the answers that follow: a
/// rate limit and a rejection the server gave before acting, and a 408.
/// Expected behaviour: the ride is in doubt while the request is out; a
/// refusal settles it, so the next attempt posts without looking, and a 408
/// leaves it in doubt.
#[test]
fn the_mark_is_written_before_the_request_and_cleared_by_a_refusal() {
    let _serial = serial_global_state();
    let dir = init_global_engine("upload_mark_cleared.db");
    let cases = [
        (answer(FfiCallKind::RateLimited, None, Some(429)), false),
        (http(400, "bad file"), false),
        (http(403, "forbidden"), false),
        (http(408, "timeout"), true),
    ];
    for (i, (reply, doubt_after)) in cases.into_iter().enumerate() {
        let id = format!("r{i}");
        insert(&ride(&dir, &id, 1_000 + i as i64));
        let seen = std::sync::Arc::new(Mutex::new(None));
        let mut fake = Fake::answering(vec![reply]);
        let (seen_in, watched) = (seen.clone(), id.clone());
        fake.during_send = Some(Box::new(move || {
            *seen_in.lock().unwrap() = Some(in_doubt(&watched));
        }));

        upload_ride(&id, false, &fake, &now);

        assert_eq!(*seen.lock().unwrap(), Some(true), "{id} in flight");
        assert_eq!(in_doubt(&id), doubt_after, "{id} after");
        assert!(fake.looked().is_empty(), "{id}");
    }
}

/// Scenario: the app was killed while a ride was uploading.
/// Expected behaviour: releasing it leaves it in doubt, so its next attempt
/// looks for it before sending.
#[test]
fn a_ride_stranded_mid_upload_is_in_doubt() {
    let _serial = serial_global_state();
    let dir = init_global_engine("upload_stranded_doubt.db");
    let mut stranded = ride(&dir, "r1", 1_000);
    stranded.upload_status = "uploading".into();
    insert(&stranded);

    with_persistent_engine(|e| e.release_stranded_uploads(NOW).unwrap()).unwrap();

    assert!(in_doubt("r1"));
}

/// Scenario: a FIT upload's answer is lost after the server took it, and the
/// server filed it under the file's name rather than the external id.
/// Expected behaviour: the next attempt finds it by that name and sends
/// nothing.
#[test]
fn a_landed_file_upload_is_found_by_its_file_name() {
    let _serial = serial_global_state();
    let dir = init_global_engine("upload_file_landed_unanswered.db");
    insert(&ride(&dir, "r1", 1_000));
    let fake = Fake::scripted(vec![(
        answer(FfiCallKind::Network, None, None),
        Some("i9".into()),
    )]);

    drain(&fake, &now);
    fake.server.lock().unwrap()[0].external_ref = Some("r1.fit".into());
    drain(&fake, &an_hour_later);

    assert_eq!(fake.sent(), vec!["r1"]);
    assert_eq!(row("r1").intervals_ref(), Some("i9"));
}

fn listed(id: &str, external_id: Option<&str>, start: &str, kind: &str) -> ListedUpload {
    ListedUpload {
        upstream_ref: id.into(),
        external_ref: external_id.map(str::to_string),
        start_local: Some(start.into()),
        sport: Some(kind.into()),
    }
}

fn rowing_body() -> ManualEntry {
    ManualEntry {
        sport: "Rowing".into(),
        name: "Erg".into(),
        start_local: "2026-01-02T07:00:00".into(),
        elapsed_s: 1800,
        moving_s: None,
        distance_m: None,
        elevation_gain_m: None,
        avg_heartrate_bpm: None,
        description: None,
        trainer: false,
        commute: false,
        external_ref: "m1".into(),
    }
}

/// Scenario: the activities around a recording, as the server lists them.
/// Expected behaviour: the ride's own external id matches in either form; an
/// activity with no external id matches a manual entry on start and type; an
/// activity another source filed, at the same start and type, never matches,
/// and neither does anything for a file upload without its external id.
#[test]
fn a_landed_activity_is_matched_by_its_external_id_or_a_bare_start_and_type() {
    let body = rowing_body();
    let start = "2026-01-02T07:00:00";

    let own = [listed("i1", Some("m1"), "2026-03-01T00:00:00", "Ride")];
    assert_eq!(landed_match("m1", None, &own).as_deref(), Some("i1"));
    let named = [listed("i2", Some("m1.fit"), start, "Rowing")];
    assert_eq!(landed_match("m1", None, &named).as_deref(), Some("i2"));

    let bare = [
        listed("i3", None, "2026-01-02T07:00:00.000", "Rowing"),
        listed("i4", Some(""), start, "Rowing"),
    ];
    assert_eq!(
        landed_match("m1", Some(&body), &bare).as_deref(),
        Some("i3")
    );
    assert_eq!(
        landed_match("m1", None, &bare),
        None,
        "a file has no fallback"
    );

    let others = [
        listed("i5", Some("98765432100"), start, "Rowing"),
        listed("i6", None, start, "Run"),
        listed("i7", None, "2026-01-02T07:00:01", "Rowing"),
        listed("i8", Some("m10"), start, "Rowing"),
    ];
    assert_eq!(landed_match("m1", Some(&body), &others), None);
    assert_eq!(landed_match("m1", Some(&body), &[]), None);
}

/// Scenario: the schedule begins a ride before the save has attached its
/// provisional key, and the save attaches it while the request is in flight.
/// Expected behaviour: the landed upload still writes the server's id onto the
/// provisional row.
#[test]
fn a_key_attached_while_the_request_is_in_flight_is_reconciled() {
    let _serial = serial_global_state();
    let dir = init_global_engine("upload_late_key.db");
    let keyed = with_provisional(ride(&dir, "r1", 1_000), "local-r1");
    let mut unkeyed = keyed.clone();
    unkeyed.engine_activity_id = None;
    insert(&unkeyed);
    let mut fake = Fake::answering(vec![landed("i9")]);
    fake.during_send = Some(Box::new(|| {
        with_persistent_engine(|e| e.set_recording_engine_activity("r1", "local-r1").unwrap());
    }));

    upload_ride("r1", false, &fake, &now);

    assert!(row("r1").linked());
    assert_eq!(intervals_id_of_activity("local-r1").as_deref(), Some("i9"));
}

/// Scenario: a ride is due while nobody is signed in.
/// Expected behaviour: there is nobody to hold it from, so it is neither sent
/// nor moved, and waits for its athlete.
#[test]
fn nobody_signed_in_leaves_the_ride_as_it_is() {
    let _serial = serial_global_state();
    let dir = init_global_engine("upload_nobody.db");
    insert(&ride(&dir, "r1", 1_000));
    let fake = Fake::answering(vec![]);
    *fake.athlete.lock().unwrap() = None;

    let result = upload_ride("r1", false, &fake, &now);

    assert_eq!(result.outcome, FfiUploadOutcome::OtherAthlete);
    assert!(fake.sent().is_empty());
    assert_eq!(row("r1").upload_status, "pending");
}

/// Scenario: a ride lands, with no effort set on the review screen.
/// Expected behaviour: its FIT stays on the device, because a 200 is not a
/// confirmation and the file is the only other copy, and no effort is sent.
#[test]
fn a_landed_upload_keeps_its_file_and_sends_no_effort_it_was_not_given() {
    let _serial = serial_global_state();
    let dir = init_global_engine("upload_keeps_file.db");
    let entry = ride(&dir, "r1", 1_000);
    insert(&entry);
    let fake = Fake::answering(vec![landed("i9")]);

    upload_ride("r1", false, &fake, &now);

    assert!(fit_on_disk(&entry));
    assert!(fake.rpe.lock().unwrap().is_empty());
    assert!(!row("r1").effort_sent());
}

/// Scenario: a strength session lands, and a ride lands beside it.
/// Expected behaviour: the session's own FIT is read for its sets under the
/// activity the server created, so it is settled; the ride's is not read, and
/// neither upload fails over it.
#[test]
fn a_strength_session_is_read_for_its_sets_under_the_server_id() {
    let _serial = serial_global_state();
    let dir = init_global_engine("upload_strength.db");
    let mut session = ride(&dir, "s1", 1_000);
    session.activity_type = "WeightTraining".into();
    std::fs::write(
        crate::net::transport::strip_file_scheme(&session.fit_path),
        crate::fit::recorded_ride_fit(),
    )
    .unwrap();
    insert(&session);
    insert(&ride(&dir, "r1", 2_000));
    let fake = Fake::answering(vec![landed("i9"), landed("i10")]);

    assert_eq!(
        upload_ride("s1", false, &fake, &now).outcome,
        FfiUploadOutcome::Uploaded
    );
    assert_eq!(
        upload_ride("r1", false, &fake, &now).outcome,
        FfiUploadOutcome::Uploaded
    );

    with_persistent_engine(|e| {
        assert!(e.is_fit_processed("i9").unwrap(), "the session is settled");
        assert!(
            !e.is_fit_processed("i10").unwrap(),
            "a ride has no sets to read"
        );
    })
    .unwrap();
}

/// Scenario: the live uplink against a stand-in for intervals.icu, with the
/// review's name, notes, paired workout and effort on the ride.
/// Expected behaviour: the file goes up under the athlete who recorded it with
/// the name, notes and paired workout, then the effort goes to the activity
/// the upload created.
#[test]
fn the_live_uplink_sends_what_the_review_saved() {
    use httpmock::prelude::*;
    let _serial = serial_global_state();
    let dir = init_global_engine("upload_live.db");
    let server = MockServer::start();
    let _base = crate::net::sync::test_base_url(server.base_url());
    let _creds = crate::net::sync::test_credentials();
    let posted = server.mock(|when, then| {
        when.method(POST)
            .path("/athlete/1/activities")
            .query_param("external_id", "r1")
            .body_includes("filename=\"r1.fit\"")
            .body_includes("Bern loop")
            .body_includes("legs heavy")
            .body_includes("4321");
        then.status(200)
            .json_body(serde_json::json!({ "id": "i999" }));
    });
    let effort = server.mock(|when, then| {
        when.method(PUT)
            .path("/activity/i999")
            .body_includes("\"icu_rpe\":6");
        then.status(200).json_body(serde_json::json!({}));
    });
    let mut entry = ride(&dir, "r1", 1_000);
    entry.athlete_id = Some("1".into());
    entry.name = "Bern loop".into();
    entry.notes = Some("legs heavy".into());
    entry.paired_event_id = Some(4321.0);
    entry.rpe = Some(6);
    insert(&entry);

    let result = upload_ride("r1", false, &Live, &now);

    assert_eq!(result.outcome, FfiUploadOutcome::Uploaded);
    posted.assert();
    effort.assert();
    let r1 = row("r1");
    assert_eq!(r1.intervals_ref(), Some("i999"));
    assert!(r1.effort_sent());
}

/// A ride the server took, as the row reads once the upload has landed.
fn landed_ride(dir: &TempDir, id: &str, intervals_id: &str) -> FfiRecordingEntry {
    FfiRecordingEntry {
        upload_status: "uploaded".to_string(),
        ..ride(dir, id, 1_000)
    }
    .landed(intervals_id, false)
}

fn gone() -> FfiCallOutcome {
    http(404, "not found")
}

fn present() -> FfiCallOutcome {
    landed("ignored")
}

fn exists(id: &str) -> bool {
    with_persistent_engine(|e| e.get_recording(id).unwrap())
        .unwrap()
        .is_some()
}

/// Scenario: a landed ride intervals.icu reads back, owing no effort, with its
/// FIT and a manual entry's body on the device.
/// Expected behaviour: the sweep deletes the row and both files.
#[test]
fn a_ride_read_back_present_is_deleted_with_its_files() {
    let _serial = serial_global_state();
    let dir = init_global_engine("sweep_present.db");
    let mut entry = landed_ride(&dir, "r1", "i9");
    let body = dir.path().join("r1.manual.json");
    std::fs::write(&body, "{}").unwrap();
    entry.streams_path = Some(format!("file://{}", body.display()));
    insert(&entry);
    let fake = Fake::answering(vec![]).reads("i9", present());

    sweep(&fake, &now);

    assert_eq!(fake.read(), vec!["i9"]);
    assert!(!exists("r1"), "the row is gone");
    assert!(!fit_on_disk(&entry), "the FIT is gone");
    assert!(!body.exists(), "the body is gone");
}

/// Scenario: a landed ride intervals.icu reads back, whose ride is also owed
/// to a second target that has not had it.
/// Expected behaviour: the sweep confirms the intervals.icu upload and keeps
/// the recording and its FIT, since the second target still needs them, and
/// the next sweep does not read the confirmed upload back again.
#[test]
fn a_ride_owed_to_a_second_target_keeps_its_recording_through_the_sweep() {
    use crate::persistence::ride_uploads::{self, RideUpload, UploadKey};
    let _serial = serial_global_state();
    let dir = init_global_engine("sweep_second_target.db");
    let entry = landed_ride(&dir, "r1", "i9");
    insert(&entry);
    with_persistent_engine(|e| {
        let owed = UploadKey::new("local-recording-r1", "elsewhere", ATHLETE);
        ride_uploads::open(&e.db, &RideUpload::new(&owed, "pending")).unwrap();
    })
    .unwrap();
    let fake = Fake::answering(vec![]).reads("i9", present());

    sweep(&fake, &now);
    sweep(&fake, &now);

    assert_eq!(
        fake.read(),
        vec!["i9"],
        "a confirmed upload is read back once"
    );
    assert!(exists("r1"), "the row stays while another target is owed");
    assert!(
        fit_on_disk(&entry),
        "the FIT stays while another target is owed"
    );
    assert!(
        with_persistent_engine(|e| e.recording_upload_confirmed("r1").unwrap()).unwrap(),
        "the intervals.icu upload is confirmed"
    );
}

/// Scenario: a landed ride intervals.icu answers 404 for.
/// Expected behaviour: the ride parks as failed with the reason, and its FIT
/// stays, since it is now the only copy.
#[test]
fn a_ride_read_back_gone_parks_with_its_file_kept() {
    let _serial = serial_global_state();
    let dir = init_global_engine("sweep_gone.db");
    let entry = landed_ride(&dir, "r1", "i9");
    insert(&entry);
    let fake = Fake::answering(vec![]).reads("i9", gone());

    sweep(&fake, &now);

    let r1 = row("r1");
    assert_eq!(r1.upload_status, "failed");
    assert_eq!(
        r1.last_error.as_deref(),
        Some("intervals.icu no longer has this activity")
    );
    assert!(fit_on_disk(&entry));
}

/// Scenario: a landed ride whose read-back never reached the server, and one
/// the server refused to answer for.
/// Expected behaviour: neither is an answer, so both stay uploaded with their
/// files.
#[test]
fn a_ride_whose_read_back_is_unknown_is_kept() {
    let _serial = serial_global_state();
    let dir = init_global_engine("sweep_unknown.db");
    let offline = landed_ride(&dir, "r1", "i9");
    insert(&offline);
    let refused = landed_ride(&dir, "r2", "i10");
    insert(&refused);
    let fake = Fake::answering(vec![]).reads("i10", http(500, "busy"));

    let owed = sweep(&fake, &now);

    assert_eq!(row("r1").upload_status, "uploaded");
    assert_eq!(row("r2").upload_status, "uploaded");
    assert!(fit_on_disk(&offline));
    assert!(fit_on_disk(&refused));
    assert!(owed, "an unanswered read-back is work owed");
}

/// Scenario: a landed ride owes its effort, and the server refuses the effort
/// on one sweep and takes it on the next.
/// Expected behaviour: the first sweep keeps the ride and its file, since the
/// row is the effort's only record; the second sends the effort to the
/// activity the upload created and then deletes the ride.
#[test]
fn a_ride_owing_its_effort_is_kept_until_the_effort_is_sent() {
    let _serial = serial_global_state();
    let dir = init_global_engine("sweep_owed_effort.db");
    let mut entry = landed_ride(&dir, "r1", "i9");
    entry.rpe = Some(7);
    insert(&entry);

    let mut refusing = Fake::answering(vec![]).reads("i9", present());
    refusing.rpe_answer = FfiCallKind::Network;
    let owed = sweep(&refusing, &now);

    assert_eq!(*refusing.rpe.lock().unwrap(), vec![("i9".to_string(), 7)]);
    assert!(exists("r1"), "kept while the effort is owed");
    assert!(!row("r1").effort_sent());
    assert!(fit_on_disk(&entry));
    assert!(owed, "a refused effort is work owed");

    let taking = Fake::answering(vec![]).reads("i9", present());
    let owed = sweep(&taking, &now);

    assert_eq!(*taking.rpe.lock().unwrap(), vec![("i9".to_string(), 7)]);
    assert!(!exists("r1"), "deleted once the effort is sent");
    assert!(!fit_on_disk(&entry));
    assert!(!owed, "nothing is owed once the effort is sent");
}

/// Scenario: a recording joined an activity intervals.icu already holds, so
/// its upload is closed and confirmed at the join, and the request that sends
/// the athlete's effort fails.
/// Expected behaviour: the sweep keeps the recording and owes the effort, and
/// the next sweep sends it and then deletes the recording.
#[test]
fn a_joined_ride_owing_its_effort_is_kept_until_the_effort_is_sent() {
    let _serial = serial_global_state();
    let dir = init_global_engine("sweep_joined_effort.db");
    let mut entry = landed_ride(&dir, "r1", "i9");
    entry.rpe = Some(8);
    insert(&entry);
    with_persistent_engine(|e| e.confirm_recording_upload("r1", NOW).unwrap()).unwrap();

    let mut refusing = Fake::answering(vec![]).reads("i9", present());
    refusing.rpe_answer = FfiCallKind::Network;
    let owed = sweep(&refusing, &now);

    assert_eq!(*refusing.rpe.lock().unwrap(), vec![("i9".to_string(), 8)]);
    assert!(exists("r1"), "the effort is on neither side once it goes");
    assert!(owed, "a refused effort is work owed");

    let taking = Fake::answering(vec![]).reads("i9", present());
    let owed = sweep(&taking, &now);

    assert_eq!(*taking.rpe.lock().unwrap(), vec![("i9".to_string(), 8)]);
    assert!(!exists("r1"), "deleted once the effort is sent");
    assert!(!owed);
}

/// Scenario: a landed ride owing its effort, read back gone.
/// Expected behaviour: it parks like any vanished upload, with its file.
#[test]
fn a_ride_owing_its_effort_read_back_gone_parks() {
    let _serial = serial_global_state();
    let dir = init_global_engine("sweep_owed_gone.db");
    let mut entry = landed_ride(&dir, "r1", "i9");
    entry.rpe = Some(7);
    insert(&entry);
    let mut fake = Fake::answering(vec![]).reads("i9", gone());
    fake.rpe_answer = FfiCallKind::Network;

    sweep(&fake, &now);

    assert_eq!(row("r1").upload_status, "failed");
    assert!(fit_on_disk(&entry));
}

/// Scenario: a ride landed while the engine was closed, so its provisional row
/// never took the server's id, and the server holds it.
/// Expected behaviour: the sweep writes the id onto the provisional row first,
/// so the next sync does not store the ride twice, and only then deletes the
/// recording.
#[test]
fn a_landed_ride_is_reconciled_before_it_is_confirmed() {
    let _serial = serial_global_state();
    let dir = init_global_engine("sweep_reconcile.db");
    let entry = with_provisional(landed_ride(&dir, "r1", "i9"), "local-r1");
    insert(&entry);
    let fake = Fake::answering(vec![]).reads("i9", present());

    sweep(&fake, &now);

    assert_eq!(intervals_id_of_activity("local-r1").as_deref(), Some("i9"));
    assert!(!exists("r1"));
}

/// Scenario: landed rides while nobody is signed in, and while another
/// athlete is.
/// Expected behaviour: nothing is read back and no effort is sent, since the
/// request would go under nobody's credential or someone else's, and every
/// ride stays as it is.
#[test]
fn nothing_is_read_back_for_a_ride_that_is_not_the_signed_in_athletes() {
    let _serial = serial_global_state();
    let dir = init_global_engine("sweep_other_athlete.db");
    let mut mine = landed_ride(&dir, "r1", "i9");
    mine.rpe = Some(5);
    insert(&mine);
    let mut theirs = landed_ride(&dir, "r2", "i10");
    theirs.athlete_id = Some("i2".into());
    theirs.rpe = Some(5);
    insert(&theirs);

    let nobody = Fake::answering(vec![])
        .reads("i9", present())
        .reads("i10", gone());
    *nobody.athlete.lock().unwrap() = None;
    sweep(&nobody, &now);
    assert!(nobody.read().is_empty());
    assert!(nobody.rpe.lock().unwrap().is_empty());

    let me = Fake::answering(vec![])
        .reads("i9", gone())
        .reads("i10", gone());
    sweep(&me, &now);
    assert_eq!(me.read(), vec!["i9"], "only the signed-in athlete's ride");
    assert_eq!(*me.rpe.lock().unwrap(), vec![("i9".to_string(), 5)]);
    assert_eq!(row("r2").upload_status, "uploaded");
    assert!(!row("r2").effort_sent());
    assert!(fit_on_disk(&theirs));
}

/// Scenario: a restore lands while a landed ride is being read back.
/// Expected behaviour: the answer is not written into the library that
/// replaced the one it was asked for, and the file stays.
#[test]
fn a_read_back_that_outlived_its_install_deletes_nothing() {
    let _serial = serial_global_state();
    let dir = init_global_engine("sweep_install_moved.db");
    let entry = landed_ride(&dir, "r1", "i9");
    insert(&entry);
    let mut fake = Fake::answering(vec![]).reads("i9", present());
    fake.during_read_back = Some(Box::new(crate::persistence::invalidate_engine_install));

    sweep(&fake, &now);

    assert!(exists("r1"));
    assert!(fit_on_disk(&entry));
}

/// Scenario: a pending ride, a parked one and one still in flight.
/// Expected behaviour: the sweep reads none of them back and touches none:
/// only a landed upload is confirmed.
#[test]
fn only_a_landed_upload_is_read_back() {
    let _serial = serial_global_state();
    let dir = init_global_engine("sweep_only_landed.db");
    for (id, status) in [("r1", "pending"), ("r2", "failed"), ("r3", "uploading")] {
        let mut entry = ride(&dir, id, 1_000);
        entry.upload_status = status.into();
        insert(&entry.landed(&format!("i-{id}"), false));
    }
    let fake = Fake::answering(vec![])
        .reads("i-r1", present())
        .reads("i-r2", present())
        .reads("i-r3", present());

    sweep(&fake, &now);

    assert!(fake.read().is_empty());
    assert!(exists("r1") && exists("r2") && exists("r3"));
}

/// Scenario: the schedule's own pass uploads a due ride, and the server reads
/// it straight back.
/// Expected behaviour: the sweep after the drain deletes the ride, so nothing
/// on the JavaScript side has to run for a landed ride to leave the device.
#[test]
fn the_schedule_confirms_and_deletes_what_its_drain_uploaded() {
    let _serial = serial_global_state();
    let dir = init_global_engine("sweep_after_drain.db");
    let entry = ride(&dir, "r1", 1_000);
    insert(&entry);
    let fake = Fake::answering(vec![landed("i9")]).reads("i9", present());

    one_scheduled_pass(&fake);

    assert_eq!(fake.sent(), vec!["r1"]);
    assert!(!exists("r1"));
    assert!(!fit_on_disk(&entry));
}

/// The documents directory of an install whose container an update moved: a
/// `recordings/` directory under a temporary root, handed over as the app
/// hands it, with its scheme.
fn moved_container(dir: &TempDir) -> std::path::PathBuf {
    let recordings = dir.path().join("docs").join("recordings");
    std::fs::create_dir_all(&recordings).unwrap();
    set_files_root(&format!("file://{}/docs/", dir.path().display()));
    recordings
}

/// Scenario: a strength session stored by its name under the documents
/// directory, and one stored by an absolute path into a container an update
/// has since moved, both landing.
/// Expected behaviour: the sets are read out of each session's FIT where it
/// sits now, so both activities are settled.
#[test]
fn a_strength_session_is_read_for_its_sets_from_the_live_documents_directory() {
    let _serial = serial_global_state();
    let dir = init_global_engine("upload_strength_files_root.db");
    let recordings = moved_container(&dir);
    let mut named = ride(&dir, "named", 1_000);
    named.fit_path = "recordings/named.fit".into();
    let mut moved = ride(&dir, "moved", 2_000);
    moved.fit_path = "file:///old-container/Documents/recordings/moved.fit".into();
    for session in [&mut named, &mut moved] {
        session.activity_type = "WeightTraining".into();
        std::fs::write(
            recordings.join(format!("{}.fit", session.id)),
            crate::fit::recorded_ride_fit(),
        )
        .unwrap();
        insert(session);
    }
    let fake = Fake::answering(vec![landed("i1"), landed("i2")]);

    let named_outcome = upload_ride("named", false, &fake, &now).outcome;
    let moved_outcome = upload_ride("moved", false, &fake, &now).outcome;
    set_files_root("");

    assert_eq!(named_outcome, FfiUploadOutcome::Uploaded);
    assert_eq!(moved_outcome, FfiUploadOutcome::Uploaded);
    with_persistent_engine(|e| {
        assert!(
            e.is_fit_processed("i1").unwrap(),
            "the named session is settled"
        );
        assert!(
            e.is_fit_processed("i2").unwrap(),
            "the moved session is settled"
        );
    })
    .unwrap();
}

/// Scenario: a strength session recorded on the phone, with side and groups
/// only its session rows hold, lands as an upload.
/// Expected behaviour: the session takes the id intervals.icu gave the ride
/// and its sets stay under the ride's key as the session wrote them; the file
/// is not read again, so its verdict stays the session's.
#[test]
fn a_recorded_strength_session_keeps_its_own_sets_when_the_upload_lands() {
    use crate::persistence::strength_sessions::{
        SessionExercise, SessionKind, SessionSet, StrengthSession,
    };
    let _serial = serial_global_state();
    let dir = init_global_engine("upload_strength_session.db");
    let mut entry = ride(&dir, "lift", 1_000);
    entry.activity_type = "WeightTraining".into();
    // The file holds no sets, so reading it would settle the ride as empty.
    std::fs::write(dir.path().join("lift.fit"), crate::fit::recorded_ride_fit()).unwrap();
    let entry = with_provisional(entry, "local-lift");
    insert(&entry);
    with_persistent_engine(|e| {
        e.save_strength_session(&StrengthSession {
            id: "lift-session".into(),
            kind: SessionKind::Finished,
            name: None,
            activity_key: Some("local-lift".into()),
            intervals_id: None,
            started_at: Some(900),
            ended_at: Some(1_900),
            last_used_at: None,
            created_at: 900,
            exercises: vec![SessionExercise {
                exercise_category: 0,
                exercise_name: Some(1),
                group_no: None,
                rest_secs: None,
                sets: vec![SessionSet {
                    reps: Some(10),
                    weight_kg: Some(60.0),
                    side: Some("left".into()),
                    done: true,
                    ..SessionSet::default()
                }],
            }],
            groups: Vec::new(),
            rests: Vec::new(),
            current_exercise: None,
            current_set: None,
            rest_started_at: None,
            rest_target_secs: None,
            paired_event_id: None,
            line_id: None,
            heart_rate: Vec::new(),
            notes: Vec::new(),
            next_set_key: 0,
        })
        .unwrap()
    })
    .unwrap();
    let fake = Fake::answering(vec![landed("i-lift")]);

    let outcome = upload_ride("lift", false, &fake, &now).outcome;

    assert_eq!(outcome, FfiUploadOutcome::Uploaded);
    with_persistent_engine(|e| {
        assert_eq!(e.get_exercise_sets("local-lift").unwrap().len(), 1);
        assert_eq!(e.get_exercise_sets("i-lift").unwrap().len(), 0);
        let session = e.get_strength_session("lift-session").unwrap().unwrap();
        assert_eq!(session.intervals_id.as_deref(), Some("i-lift"));
        assert_eq!(session.exercises[0].sets[0].side.as_deref(), Some("left"));
        let has_sets: i64 =
            e.db.query_row(
                "SELECT has_sets FROM fit_file_status WHERE activity_id = 'local-lift'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(has_sets, 1, "the session's verdict, not the file's");
    })
    .unwrap();
}

/// Scenario: a lift's upload lands before its save has placed the recording,
/// so no stored row holds the id intervals.icu gave it.
/// Expected behaviour: the file's sets are not stored under that id, where
/// nothing reads them; the sweep imports them once a row holds the id.
#[test]
fn a_lift_landing_before_its_save_stores_no_sets_under_an_id_no_row_holds() {
    use crate::fit::strength::{SetKind, StrengthSession as WatchSession, WrittenSet};
    let _serial = serial_global_state();
    let dir = init_global_engine("upload_strength_unplaced.db");
    let mut entry = ride(&dir, "lift", 1_000);
    entry.activity_type = "WeightTraining".into();
    let fit = WatchSession {
        start_unix: 1_700_000_000,
        sets: vec![WrittenSet {
            kind: SetKind::Active,
            category: Some(28),
            name: Some(1),
            repetitions: Some(10),
            weight_kg: Some(40.0),
            start_offset_secs: 0,
            duration_secs: 30.0,
            side: None,
        }],
        heart_rate: Vec::new(),
        weight_unit: crate::strength::weight::WeightUnit::Kilogram,
    }
    .to_fit();
    assert!(
        !crate::fit::parse::parse_fit_strength_sets(&fit)
            .unwrap()
            .is_empty()
    );
    std::fs::write(dir.path().join("lift.fit"), fit).unwrap();
    insert_unplaced(&entry);
    let fake = Fake::answering(vec![landed("i-lift")]);

    let outcome = upload_ride("lift", false, &fake, &now).outcome;

    assert_eq!(outcome, FfiUploadOutcome::Uploaded);
    with_persistent_engine(|e| {
        assert_eq!(e.get_exercise_sets("i-lift").unwrap().len(), 0);
    })
    .unwrap();
}

/// A lift recorded on the phone whose upload landed under `account` and whose
/// first set was corrected afterwards, so intervals.icu owes it a new file.
fn corrected_landed_lift(dir: &tempfile::TempDir, account: &str) {
    use crate::persistence::strength_sessions::{
        RecordedSetEdit, SessionExercise, SessionKind, SessionSet, StrengthSession,
    };
    with_persistent_engine(|e| {
        e.save_strength_session(&StrengthSession {
            id: "lift-session".into(),
            kind: SessionKind::Finished,
            name: None,
            activity_key: Some("i-lift".into()),
            intervals_id: Some("i-lift".into()),
            started_at: Some(900),
            ended_at: Some(1_900),
            last_used_at: None,
            created_at: 900,
            exercises: vec![SessionExercise {
                exercise_category: 0,
                exercise_name: Some(1),
                group_no: None,
                rest_secs: None,
                sets: vec![SessionSet {
                    reps: Some(10),
                    weight_kg: Some(60.0),
                    done: true,
                    done_at: Some(1_000),
                    ..SessionSet::default()
                }],
            }],
            groups: Vec::new(),
            rests: Vec::new(),
            current_exercise: None,
            current_set: None,
            rest_started_at: None,
            rest_target_secs: None,
            paired_event_id: None,
            line_id: None,
            heart_rate: Vec::new(),
            notes: Vec::new(),
            next_set_key: 0,
        })
        .unwrap();
        e.db.execute(
            "INSERT INTO ride_uploads (activity_id, target, account_ref, state, upstream_ref)
             VALUES ('i-lift', 'intervals', ?1, 'uploaded', 'i-lift')",
            [account],
        )
        .unwrap();
        e.edit_recorded_strength_set(
            "i-lift",
            &RecordedSetEdit::Values {
                set_order: 0,
                reps: Some(8),
                weight_kg: Some(60.0),
                duration_secs: None,
                side: None,
            },
            dir.path(),
        )
        .unwrap();
    })
    .unwrap();
}

/// Scenario: a lift recorded on the phone landed as `i-lift`, and the athlete
/// then corrected its only set from 10 reps to 8. The first sweep's
/// replacement is refused, the second lands.
/// Expected behaviour: each sweep sends the corrected file in place of the one
/// intervals.icu holds, under the activity's own id; the refused one stays owed
/// and the landed one owes nothing more, so a third sweep sends nothing.
#[test]
fn a_corrected_lift_s_file_replaces_the_landed_one_until_it_lands() {
    use crate::persistence::strength_sessions::{
        RecordedSetEdit, SessionExercise, SessionKind, SessionSet, StrengthSession,
    };
    let _serial = serial_global_state();
    let dir = init_global_engine("upload_strength_replace.db");
    moved_container(&dir);
    corrected_landed_lift(&dir, ATHLETE);
    let reps_sent = |fake: &Fake| -> Vec<(String, Option<u16>)> {
        fake.replaced
            .lock()
            .unwrap()
            .iter()
            .map(|(id, bytes)| {
                let sets = crate::fit::parse::parse_fit_strength_sets(bytes).unwrap();
                (id.clone(), sets[0].repetitions)
            })
            .collect()
    };
    let refused = Fake {
        replace_answer: FfiCallKind::Network,
        ..Fake::answering(Vec::new())
    };
    let landing = Fake::answering(Vec::new());

    assert!(sweep(&refused, &now), "a refused replacement is owed");
    let after_backoff = || NOW + 3_600_000;
    assert!(!sweep(&landing, &after_backoff));
    let after = Fake::answering(Vec::new());
    sweep(&after, &after_backoff);
    set_files_root("");

    assert_eq!(reps_sent(&refused), vec![("i-lift".to_string(), Some(8))]);
    assert_eq!(reps_sent(&landing), vec![("i-lift".to_string(), Some(8))]);
    assert!(reps_sent(&after).is_empty());
    let staged = std::fs::read_dir(dir.path().join("docs").join("recordings"))
        .unwrap()
        .count();
    assert_eq!(staged, 0, "the staged file is removed after each request");
}

/// Scenario: a corrected lift's replacement fails on a dropped connection and
/// waits five minutes, the phone comes back after one, and the schedule sweeps.
/// Expected behaviour: the lift is not yet due so nothing is sent, but the
/// sweep still answers that work is owed, so the schedule sweeps again once
/// the wait has passed and the file goes.
#[test]
fn a_lift_waiting_out_a_failed_replacement_keeps_the_sweep_owed() {
    let _serial = serial_global_state();
    let dir = init_global_engine("upload_strength_replace_waiting.db");
    moved_container(&dir);
    corrected_landed_lift(&dir, ATHLETE);
    let refused = Fake {
        replace_answer: FfiCallKind::Network,
        ..Fake::answering(Vec::new())
    };
    assert!(sweep(&refused, &now), "a refused replacement is owed");

    let early = Fake::answering(Vec::new());
    let one_minute_on = || NOW + 60_000;
    let owed = sweep(&early, &one_minute_on);
    let due = Fake::answering(Vec::new());
    let after_wait = || NOW + 6 * 60_000;
    let owed_after = sweep(&due, &after_wait);
    set_files_root("");

    assert!(early.replaced.lock().unwrap().is_empty());
    assert!(
        owed,
        "the lift still waits, so the schedule must sweep again"
    );
    assert_eq!(due.replaced.lock().unwrap().len(), 1);
    assert!(!owed_after, "nothing is owed once the file landed");
}

/// Scenario: a corrected lift's replacement is refused for good, the activity
/// is gone from intervals.icu, or the network is down.
/// Expected behaviour: a 404 owes nothing after, a 403 parks after one try and
/// shows why, and a network failure waits longer after each try.
#[test]
fn a_refused_replacement_settles_parks_or_waits_by_its_answer() {
    let _serial = serial_global_state();
    let dir = init_global_engine("upload_strength_replace_refused.db");
    moved_container(&dir);
    let refusing = |kind, status| Fake {
        replace_answer: kind,
        replace_status: status,
        ..Fake::answering(Vec::new())
    };
    let count = |fake: &Fake| fake.replaced.lock().unwrap().len();
    let day = |n: i64| move || NOW + n * 86_400_000;

    corrected_landed_lift(&dir, ATHLETE);
    let gone = refusing(FfiCallKind::Http, Some(404));
    assert!(!sweep(&gone, &now), "a missing activity is not owed");
    let later = refusing(FfiCallKind::Ok, None);
    sweep(&later, &day(1));
    assert_eq!(
        (count(&gone), count(&later)),
        (1, 0),
        "a 404 settles the debt"
    );

    let dir = init_global_engine("upload_strength_replace_forbidden.db");
    moved_container(&dir);
    corrected_landed_lift(&dir, ATHLETE);
    let forbidden = refusing(FfiCallKind::Http, Some(403));
    assert!(!sweep(&forbidden, &now), "a parked replacement is not owed");
    let later = refusing(FfiCallKind::Ok, None);
    sweep(&later, &day(30));
    assert_eq!((count(&forbidden), count(&later)), (1, 0), "a 403 parks");
    let parked = with_persistent_engine(|e| e.strength_file_replacement_parked("lift-session"))
        .unwrap()
        .unwrap();
    assert!(parked.is_some(), "the parked lift says why");

    let dir = init_global_engine("upload_strength_replace_network.db");
    moved_container(&dir);
    corrected_landed_lift(&dir, ATHLETE);
    let minutes = |n: i64| move || NOW + n * 60_000;
    let down = || refusing(FfiCallKind::Network, None);
    let (first, early, second, soon, third) = (down(), down(), down(), down(), down());
    assert!(sweep(&first, &now));
    sweep(&early, &minutes(1));
    assert!(sweep(&second, &minutes(6)));
    sweep(&soon, &minutes(12));
    sweep(&third, &minutes(17));
    assert_eq!(
        [&first, &early, &second, &soon, &third].map(count),
        [1, 0, 1, 0, 1],
        "each wait is longer than the last"
    );
    set_files_root("");
}

/// Scenario: a corrected lift's file replacement lands, after its upload sent
/// a sets summary as the description.
/// Expected behaviour: the new summary replaces the description only while
/// intervals.icu still holds the text Veloq sent, notes stay, and a failed
/// read keeps the debt so the description is tried again.
#[test]
fn a_landed_replacement_rewrites_the_description_only_while_it_is_the_one_sent() {
    let _serial = serial_global_state();
    let sent_before = "Bench Press: 10 × 60 kg\n\nFelt strong";
    let holding = |text: Option<&str>| {
        let fake = Fake::answering(Vec::new());
        *fake.held_description.lock().unwrap() = text.map(str::to_string);
        fake
    };
    let prepare = |name: &str| {
        let dir = init_global_engine(name);
        moved_container(&dir);
        corrected_landed_lift(&dir, ATHLETE);
        with_persistent_engine(|e| {
            e.record_strength_description_sent(
                "lift-session",
                Some(sent_before),
                Some("Felt strong"),
            )
            .unwrap()
        })
        .unwrap();
    };

    prepare("upload_strength_description_same.db");
    let same = holding(Some(sent_before));
    assert!(!sweep(&same, &now));
    let described = same.described.lock().unwrap().clone();
    assert_eq!(described.len(), 1);
    assert_eq!(described[0].0, "i-lift");
    assert!(
        described[0].1.contains("8 × 60") && described[0].1.ends_with("\n\nFelt strong"),
        "the new sets, then the notes: {}",
        described[0].1
    );
    let kept = with_persistent_engine(|e| e.strength_description_sent("lift-session"))
        .unwrap()
        .unwrap();
    assert_eq!(kept.map(|(text, _)| text), Some(described[0].1.clone()));

    prepare("upload_strength_description_edited.db");
    let edited = holding(Some("Edited by hand"));
    assert!(!sweep(&edited, &now));
    assert!(edited.described.lock().unwrap().is_empty());

    prepare("upload_strength_description_unreadable.db");
    let down = Fake {
        description_answer: FfiCallKind::Network,
        ..holding(Some(sent_before))
    };
    assert!(sweep(&down, &now), "an unread description is still owed");
    assert!(down.described.lock().unwrap().is_empty());
    let later = holding(Some(sent_before));
    sweep(&later, &|| NOW + 3_600_000);
    assert_eq!(later.described.lock().unwrap().len(), 1);
    set_files_root("");
}

/// Scenario: a lift's upload landed under one account and another is signed in.
/// Expected behaviour: nothing is sent, and the debt stays for its account.
#[test]
fn a_corrected_lift_is_replaced_only_by_the_account_that_took_it() {
    let _serial = serial_global_state();
    let dir = init_global_engine("upload_strength_replace_account.db");
    moved_container(&dir);
    corrected_landed_lift(&dir, "someone-else");
    let wrong = Fake::answering(Vec::new());
    sweep(&wrong, &now);
    assert!(wrong.replaced.lock().unwrap().is_empty());

    let right = Fake::answering(Vec::new());
    *right.athlete.lock().unwrap() = Some("someone-else".to_string());
    sweep(&right, &now);
    set_files_root("");
    assert_eq!(right.replaced.lock().unwrap().len(), 1);
}

/// Scenario: a ride stored by its name under the documents directory, and one
/// stored by an absolute path into a container an update has since moved.
/// Expected behaviour: both files are found under the live documents directory
/// and sent from there, and neither ride is parked as missing.
#[test]
fn a_ride_is_sent_from_the_live_documents_directory_whatever_its_row_stored() {
    let _serial = serial_global_state();
    let dir = init_global_engine("upload_files_root.db");
    let recordings = moved_container(&dir);
    for id in ["named", "moved"] {
        std::fs::write(recordings.join(format!("{id}.fit")), b"fit").unwrap();
    }
    let mut named = ride(&dir, "named", 1_000);
    named.fit_path = "recordings/named.fit".into();
    let mut moved = ride(&dir, "moved", 2_000);
    moved.fit_path = "file:///old-container/Documents/recordings/moved.fit".into();
    insert(&named);
    insert(&moved);
    let fake = Fake::answering(vec![landed("i1"), landed("i2")]);

    drain(&fake, &now);
    set_files_root("");

    assert_eq!(fake.sent(), vec!["named", "moved"]);
    let sent = fake.sent_paths.lock().unwrap().clone();
    assert_eq!(
        sent.iter()
            .map(|p| std::path::PathBuf::from(crate::net::transport::strip_file_scheme(p)))
            .collect::<Vec<_>>(),
        vec![recordings.join("named.fit"), recordings.join("moved.fit")]
    );
    assert_eq!(row("named").upload_status, "uploaded");
    assert_eq!(row("moved").upload_status, "uploaded");
}

/// Scenario: a manual entry whose body is stored by its name.
/// Expected behaviour: the body is read from the live documents directory.
#[test]
fn a_manual_body_stored_by_name_is_read_from_the_live_documents_directory() {
    let _serial = serial_global_state();
    let dir = init_global_engine("upload_files_root_manual.db");
    let recordings = moved_container(&dir);
    std::fs::write(
        recordings.join("m1.manual.json"),
        r#"{"type":"Rowing","name":"Erg","start_date_local":"2026-01-02T07:00:00",
            "elapsed_time":1800}"#,
    )
    .unwrap();
    let mut entry = ride(&dir, "m1", 1_000);
    entry.kind = "manual".into();
    entry.fit_path = String::new();
    entry.streams_path = Some("recordings/m1.manual.json".into());
    insert(&entry);
    let fake = Fake::answering(vec![landed("i9")]);

    let result = upload_ride("m1", false, &fake, &now);
    set_files_root("");

    assert_eq!(result.outcome, FfiUploadOutcome::Uploaded);
    assert_eq!(fake.manual_bodies.lock().unwrap().len(), 1);
}

/// Scenario: a ride stored by its name is due before the app has said where
/// its documents directory is.
/// Expected behaviour: nothing is sent and the ride is not parked as missing,
/// since its file may well be there.
#[test]
fn a_ride_stored_by_name_waits_for_the_documents_directory() {
    let _serial = serial_global_state();
    let dir = init_global_engine("upload_files_root_unset.db");
    set_files_root("");
    let mut named = ride(&dir, "named", 1_000);
    named.fit_path = "recordings/named.fit".into();
    insert(&named);
    let fake = Fake::answering(vec![]);

    let result = upload_ride("named", false, &fake, &now);

    assert_eq!(result.outcome, FfiUploadOutcome::NotStarted);
    assert!(fake.sent().is_empty());
    assert_eq!(row("named").upload_status, "pending");
    assert_eq!(row("named").last_error, None);
}

/// Scenario: a landed ride stored by its names reads back present.
/// Expected behaviour: its files under the live documents directory go with
/// the row.
#[test]
fn a_confirmed_ride_stored_by_name_is_deleted_with_its_files() {
    let _serial = serial_global_state();
    let dir = init_global_engine("sweep_files_root.db");
    let recordings = moved_container(&dir);
    std::fs::write(recordings.join("r1.fit"), b"fit").unwrap();
    std::fs::write(recordings.join("r1.manual.json"), "{}").unwrap();
    let mut entry = landed_ride(&dir, "r1", "i9");
    entry.fit_path = "recordings/r1.fit".into();
    entry.streams_path = Some("file:///old-container/Documents/recordings/r1.manual.json".into());
    insert(&entry);
    let fake = Fake::answering(vec![]).reads("i9", present());

    sweep(&fake, &now);
    set_files_root("");

    assert!(!exists("r1"), "the row is gone");
    assert!(!recordings.join("r1.fit").exists(), "the FIT is gone");
    assert!(
        !recordings.join("r1.manual.json").exists(),
        "the body is gone"
    );
}

/// The Garmin id the stored originals in these tests carry.
const GARMIN_ID: i64 = 18_342_901_776;

fn garmin_key() -> String {
    crate::persistence::origin::garmin_source_key(GARMIN_ID)
}

/// Store the original of `GARMIN_ID` with its FIT kept under the documents
/// directory `dir`, as the pull does when the upload switch is on. Answers the
/// FIT's bytes.
fn store_garmin_original(dir: &TempDir) -> Vec<u8> {
    use crate::net::garmin::wire::ListedActivity as Listed;
    set_files_root(&dir.path().to_string_lossy());
    let listed: Listed = serde_json::from_value(serde_json::json!({
        "activityId": GARMIN_ID,
        "activityName": "Lake loop",
        "startTimeLocal": "2026-03-14 09:00:00",
        "startTimeGMT": "2026-03-14 07:00:00",
        "activityType": {"typeKey": "cycling"},
        "duration": 99.0,
        "elapsedDuration": 99.0,
        "distance": 1.0
    }))
    .unwrap();
    let fit = crate::fit::synthetic::outdoor_ride().to_fit();
    with_persistent_engine(|e| {
        crate::net::garmin::ingest::ingest_into(e, &listed, &fit).expect("stored")
    })
    .unwrap();
    fit
}

/// The files kept under the Garmin ride's key, each with the source word it
/// was kept under, the original first.
fn kept_under_garmin_key() -> Vec<(String, Vec<u8>)> {
    with_persistent_engine(|e| {
        let key = garmin_key();
        let mut files = Vec::new();
        if let Some(bytes) = crate::persistence::originals::original_of(&e.db, &key).unwrap() {
            let source: String =
                e.db.query_row(
                    "SELECT source FROM ride_originals WHERE activity_id = ?1",
                    [&key],
                    |row| row.get(0),
                )
                .unwrap();
            files.push((source, bytes));
        }
        for (source, _, bytes) in
            crate::persistence::originals::extra_files_by_source_of(&e.db, &key).unwrap()
        {
            files.push((source, bytes));
        }
        files
    })
    .unwrap()
}

/// The bytes of the file the Garmin ride holds from `source`, if it holds one.
fn kept_from(source: crate::persistence::SourceKind) -> Option<Vec<u8>> {
    kept_under_garmin_key()
        .into_iter()
        .find(|(word, _)| word == source.as_str())
        .map(|(_, bytes)| bytes)
}

/// A FIT file the athlete imported of the Garmin ride, different from Garmin's.
fn imported_fit() -> Vec<u8> {
    crate::fit::synthetic::indoor_ride().to_fit()
}

fn garmin_upload_switch(on: bool) {
    with_persistent_engine(|e| {
        e.set_setting("veloq-garmin-upload", if on { "true" } else { "false" })
            .unwrap()
    })
    .unwrap();
}

/// The Garmin update chosen in the experimental row, which an upload writes
/// to intervals.icu under.
fn garmin_update_chosen() {
    with_persistent_engine(|e| {
        e.set_setting(
            "veloq-experimental",
            r#"{"features":{"garminUpdate":true}}"#,
        )
        .unwrap()
    })
    .unwrap();
}

fn a_sync_has_completed() {
    with_persistent_engine(|e| {
        e.set_setting(
            crate::persistence::settings::settings_keys::SYNC_LAST_SUCCESS_AT,
            "2026-03-14T10:00:00Z",
        )
        .unwrap()
    })
    .unwrap();
}

/// Whether the originals owner still holds the Garmin ride's FIT.
fn garmin_fit_on_disk() -> bool {
    with_persistent_engine(|e| {
        crate::persistence::originals::original_of(&e.db, &garmin_key())
            .unwrap()
            .is_some()
    })
    .unwrap()
}

/// Whether a staged copy of the Garmin ride's FIT is left under the documents
/// directory.
fn garmin_file_left_behind() -> bool {
    recording_file(&format!("{RECORDINGS_DIR}/{}.fit", garmin_key())).is_some_and(|p| p.is_file())
}

/// Scenario: a Garmin original no intervals.icu activity holds, the athlete's
/// upload switch on, and a sync that has completed.
/// Expected behaviour: one pass uploads it once with the Garmin id as its
/// external id, the Garmin row takes the id the answer gave, and a second pass
/// sends nothing.
#[test]
fn an_unmatched_original_with_the_switch_on_uploads_once_under_its_garmin_id() {
    let _serial = serial_global_state();
    let dir = init_global_engine("upload_garmin_once.db");
    store_garmin_original(&dir);
    garmin_upload_switch(true);
    garmin_update_chosen();
    a_sync_has_completed();
    let fake = Fake::answering(vec![landed("i77")]);

    sweep(&fake, &now);
    one_scheduled_pass(&fake);
    one_scheduled_pass(&fake);

    assert_eq!(fake.sent(), vec![garmin_key()]);
    assert_eq!(
        *fake.external_ids.lock().unwrap(),
        vec![format!("garmin:{GARMIN_ID}")]
    );
    assert_eq!(
        intervals_id_of_activity(&garmin_key()).as_deref(),
        Some("i77")
    );
    assert_eq!(row(&garmin_key()).upload_status, "uploaded");
}

/// Scenario: intervals.icu refuses the write grant for a Garmin original.
/// Expected behaviour: the ride parks as permission blocked and its FIT stays.
#[test]
fn a_refused_scope_parks_a_garmin_original_with_its_file() {
    let _serial = serial_global_state();
    let dir = init_global_engine("upload_garmin_403.db");
    store_garmin_original(&dir);
    garmin_upload_switch(true);
    garmin_update_chosen();
    a_sync_has_completed();
    let fake = Fake::answering(vec![http(403, "forbidden")]);

    sweep(&fake, &now);
    one_scheduled_pass(&fake);

    assert_eq!(row(&garmin_key()).upload_status, "permissionBlocked");
    assert!(garmin_fit_on_disk());
    assert!(
        !garmin_file_left_behind(),
        "a staged copy is removed after the attempt"
    );
    assert_eq!(intervals_id_of_activity(&garmin_key()), None);
}

/// Scenario: one run holds a Garmin ride and has staged its FIT; a second,
/// scheduled run for the same ride starts meanwhile.
/// Expected behaviour: the second run is refused before it stages anything, so
/// the first run's file is still there and nothing is sent.
#[test]
fn a_refused_run_leaves_the_running_rides_staged_file_alone() {
    let _serial = serial_global_state();
    let dir = init_global_engine("upload_garmin_second_run.db");
    store_garmin_original(&dir);
    garmin_upload_switch(true);
    garmin_update_chosen();
    a_sync_has_completed();
    let fake = Fake::answering(vec![]);
    sweep(&fake, &now);
    let install = crate::persistence::engine_install();
    let id = garmin_key();

    let winner = Flight::begin(install, &id, &now).expect("the first run begins");
    let live = with_live_paths(row(&id)).expect("live paths");
    assert!(stage_original(
        install,
        &live,
        &Resolution::of(install, &live)
    ));

    let result = upload_ride_under(install, &id, false, &fake, &now);

    assert_eq!(result.outcome, FfiUploadOutcome::NotStarted);
    assert!(
        garmin_file_left_behind(),
        "the running ride's file is not the refused run's to delete"
    );
    assert!(fake.sent().is_empty());
    drop(winner);
}

/// Scenario: a Garmin original has uploaded, and intervals.icu answers the
/// read-back first with nothing and then with the activity.
/// Expected behaviour: the queue row goes once the read-back says present, the
/// Garmin row keeps its activity, and the original stays kept.
#[test]
fn a_garmin_fit_is_kept_after_the_read_back_says_present() {
    let _serial = serial_global_state();
    let dir = init_global_engine("upload_garmin_read_back.db");
    store_garmin_original(&dir);
    garmin_upload_switch(true);
    garmin_update_chosen();
    a_sync_has_completed();
    let fake = Fake::answering(vec![landed("i77")]);

    sweep(&fake, &now);
    one_scheduled_pass(&fake);
    assert!(garmin_fit_on_disk(), "no read-back answered yet");
    assert!(exists(&garmin_key()));

    let fake = Fake::answering(vec![]).reads("i77", present());
    sweep(&fake, &now);

    assert!(
        garmin_fit_on_disk(),
        "the original is the athlete's to keep"
    );
    assert!(!garmin_file_left_behind());
    assert!(!exists(&garmin_key()));
    assert!(with_persistent_engine(|e| e.has_stored_activity(&garmin_key())).unwrap());
    assert_eq!(
        intervals_id_of_activity(&garmin_key()).as_deref(),
        Some("i77")
    );
}

/// Scenario: the athlete imported a file of a Garmin ride, which is held beside
/// Garmin's original, and Garmin's file uploads and reads back present.
/// Expected behaviour: the upload sends Garmin's bytes, and both files stay
/// kept once the read-back says present.
#[test]
fn a_garmin_upload_keeps_an_import_held_beside_its_file() {
    let _serial = serial_global_state();
    let dir = init_global_engine("upload_garmin_beside_import.db");
    let garmin = store_garmin_original(&dir);
    let imported = imported_fit();
    with_persistent_engine(|e| {
        crate::persistence::originals::set_aside(
            &e.db,
            &garmin_key(),
            crate::persistence::SourceKind::Files,
            "fit",
            &imported,
            1,
        )
        .unwrap()
    })
    .unwrap();
    garmin_upload_switch(true);
    garmin_update_chosen();
    a_sync_has_completed();
    let fake = Fake::answering(vec![landed("i77")]);

    sweep(&fake, &now);
    one_scheduled_pass(&fake);
    assert_eq!(*fake.sent_bytes.lock().unwrap(), vec![Some(garmin.clone())]);

    let fake = Fake::answering(vec![]).reads("i77", present());
    sweep(&fake, &now);

    assert_eq!(
        kept_from(crate::persistence::SourceKind::Garmin),
        Some(garmin),
        "Garmin's file stays kept once its read-back is present"
    );
    assert_eq!(
        kept_from(crate::persistence::SourceKind::Files),
        Some(imported),
        "the import stays beside it"
    );
    assert!(!exists(&garmin_key()));
}

/// Scenario: the athlete's import is the original of a Garmin ride, with
/// Garmin's file held beside it, and Garmin's file uploads and reads back
/// present.
/// Expected behaviour: the upload sends Garmin's bytes rather than the import,
/// and both files stay kept once the read-back says present, the import still
/// the original.
#[test]
fn a_garmin_upload_sends_garmin_s_file_and_keeps_both_when_an_import_is_the_original() {
    let _serial = serial_global_state();
    let dir = init_global_engine("upload_garmin_import_original.db");
    let garmin = store_garmin_original(&dir);
    let imported = imported_fit();
    with_persistent_engine(|e| {
        crate::persistence::originals::replace_original(
            &e.db,
            &garmin_key(),
            crate::persistence::SourceKind::Files,
            "fit",
            &imported,
            1,
        )
        .unwrap()
    })
    .unwrap();
    garmin_upload_switch(true);
    garmin_update_chosen();
    a_sync_has_completed();
    let fake = Fake::answering(vec![landed("i77")]);

    sweep(&fake, &now);
    one_scheduled_pass(&fake);
    assert_eq!(*fake.sent_bytes.lock().unwrap(), vec![Some(garmin.clone())]);

    let fake = Fake::answering(vec![]).reads("i77", present());
    sweep(&fake, &now);

    assert_eq!(
        kept_from(crate::persistence::SourceKind::Garmin),
        Some(garmin),
        "Garmin's file stays kept once its read-back is present"
    );
    assert_eq!(
        kept_under_garmin_key().first().cloned(),
        Some((
            crate::persistence::SourceKind::Files.as_str().to_string(),
            imported
        )),
        "the import is still the original"
    );
    assert!(!exists(&garmin_key()));
}

/// A finished session of two exercises under `key`, as a recording saved it.
fn finished_strength_session(key: &str) -> crate::persistence::strength_sessions::StrengthSession {
    use crate::persistence::strength_sessions::{
        SessionExercise, SessionKind, SessionSet, StrengthSession,
    };
    let exercise = crate::strength::catalogue::all()
        .find(|e| e.label_key == "barbell_bench_press")
        .unwrap();
    let set = |reps, kg| SessionSet {
        reps: Some(reps),
        weight_kg: Some(kg),
        done: true,
        done_at: Some(1_000),
        ..SessionSet::default()
    };
    StrengthSession {
        id: format!("session-{key}"),
        kind: SessionKind::Finished,
        name: None,
        activity_key: Some(key.to_string()),
        intervals_id: None,
        started_at: Some(900),
        ended_at: Some(2_000),
        last_used_at: None,
        created_at: 900,
        exercises: vec![SessionExercise {
            exercise_category: exercise.category,
            exercise_name: Some(exercise.name),
            sets: vec![set(5, 60.0), set(5, 62.5)],
            ..SessionExercise::default()
        }],
        groups: vec![],
        rests: vec![],
        current_exercise: None,
        current_set: None,
        rest_started_at: None,
        rest_target_secs: None,
        paired_event_id: None,
        line_id: None,
        heart_rate: Vec::new(),
        notes: Vec::new(),
        next_set_key: 0,
    }
}

fn strength_ride(dir: &TempDir, id: &str, key: &str) -> FfiRecordingEntry {
    let mut entry = with_provisional(ride(dir, id, 1_000), key);
    entry.activity_type = "WeightTraining".to_string();
    entry.notes = Some("Felt strong".to_string());
    entry
}

/// Scenario: a strength recording with a finished session uploads as a file.
/// Expected behaviour: the description is the sets' summary, then the notes.
#[test]
fn a_strength_file_upload_describes_its_sets_before_the_notes() {
    let _serial = serial_global_state();
    let dir = init_global_engine("upload_strength_summary.db");
    insert(&strength_ride(&dir, "s1", "local-s1"));
    with_persistent_engine(|e| {
        e.save_strength_session(&finished_strength_session("local-s1"))
            .unwrap()
    })
    .unwrap();
    let fake = Fake::answering(vec![landed("i9")]);

    one_scheduled_pass(&fake);

    assert_eq!(
        fake.descriptions.lock().unwrap().clone(),
        vec![Some(
            "Barbell Bench Press: 5 × 60, 5 × 62.5 kg\n\nFelt strong".to_string()
        )]
    );
    assert_eq!(row("s1").notes.as_deref(), Some("Felt strong"));
    let kept = with_persistent_engine(|e| e.strength_description_sent("session-local-s1"))
        .unwrap()
        .unwrap();
    assert_eq!(
        kept,
        Some((
            "Barbell Bench Press: 5 × 60, 5 × 62.5 kg\n\nFelt strong".to_string(),
            Some("Felt strong".to_string())
        )),
        "the text sent is kept with the notes it carried"
    );
}

/// Scenario: a lift uploads, intervals.icu stores it and the answer is lost.
/// The athlete corrects a set while the upload is in doubt, and the next
/// attempt looks and finds the activity the first request made.
/// Expected behaviour: the lift settles as that activity, the file it holds is
/// the earlier one so a replacement is owed and sent with the corrected set,
/// and the description kept is the one the first request carried.
#[test]
fn a_set_corrected_while_the_upload_is_in_doubt_is_sent_after_it_settles() {
    use crate::persistence::strength_sessions::RecordedSetEdit;
    let _serial = serial_global_state();
    let dir = init_global_engine("upload_strength_corrected_in_doubt.db");
    moved_container(&dir);
    insert(&strength_ride(&dir, "s1", "local-s1"));
    with_persistent_engine(|e| {
        e.save_strength_session(&finished_strength_session("local-s1"))
            .unwrap()
    })
    .unwrap();
    let first = "Barbell Bench Press: 5 × 60, 5 × 62.5 kg\n\nFelt strong";
    let fake = Fake::scripted(vec![(
        answer(FfiCallKind::Network, None, None),
        Some("i10".into()),
    )]);
    drain(&fake, &now);
    assert!(in_doubt("s1"), "a lost answer leaves the ride in doubt");

    with_persistent_engine(|e| {
        e.edit_recorded_strength_set(
            "local-s1",
            &RecordedSetEdit::Values {
                set_order: 0,
                reps: Some(6),
                weight_kg: Some(60.0),
                duration_secs: None,
                side: None,
            },
            dir.path(),
        )
        .unwrap()
    })
    .unwrap();
    drain(&fake, &an_hour_later);
    let kept = with_persistent_engine(|e| e.strength_description_sent("session-local-s1"))
        .unwrap()
        .unwrap();
    let replacing = Fake::answering(Vec::new());
    sweep(&replacing, &an_hour_later);
    set_files_root("");

    assert_eq!(fake.looked(), vec!["s1"]);
    assert_eq!(row("s1").intervals_ref(), Some("i10"));
    assert_eq!(
        kept.map(|(text, _)| text).as_deref(),
        Some(first),
        "the look keeps the text the first request carried"
    );
    let sent: Vec<_> = replacing
        .replaced
        .lock()
        .unwrap()
        .iter()
        .map(|(id, bytes)| {
            let sets = crate::fit::parse::parse_fit_strength_sets(bytes).unwrap();
            (id.clone(), sets[0].repetitions)
        })
        .collect();
    assert_eq!(sent, vec![("i10".to_string(), Some(6))]);
}

/// Expected behaviour: with the summary setting off only the notes go up.
#[test]
fn the_summary_setting_off_sends_only_the_notes() {
    let _serial = serial_global_state();
    let dir = init_global_engine("upload_strength_summary_off.db");
    insert(&strength_ride(&dir, "s1", "local-s1"));
    with_persistent_engine(|e| {
        e.save_strength_session(&finished_strength_session("local-s1"))
            .unwrap();
        e.set_setting(
            crate::persistence::settings::settings_keys::STRENGTH_SUMMARY,
            "0",
        )
        .unwrap();
    })
    .unwrap();
    let fake = Fake::answering(vec![landed("i9")]);

    one_scheduled_pass(&fake);

    assert_eq!(
        fake.descriptions.lock().unwrap().clone(),
        vec![Some("Felt strong".to_string())]
    );
}

/// Expected behaviour: a strength file with no session behind it, and a ride
/// of another sport, keep their own notes as the description.
#[test]
fn a_file_with_no_session_keeps_its_notes_as_the_description() {
    let _serial = serial_global_state();
    let dir = init_global_engine("upload_strength_no_session.db");
    insert(&strength_ride(&dir, "s1", "local-s1"));
    let fake = Fake::answering(vec![landed("i9")]);

    one_scheduled_pass(&fake);

    assert_eq!(
        fake.descriptions.lock().unwrap().clone(),
        vec![Some("Felt strong".to_string())]
    );
}

/// Expected behaviour: an earlier attempt's strength file is found on the
/// server by the external id it was sent under, as any file upload is.
#[test]
fn a_landed_strength_file_is_found_by_its_external_id() {
    let listed = vec![ListedUpload {
        upstream_ref: "i77".to_string(),
        external_ref: Some("s1.fit".to_string()),
        sport: Some("WeightTraining".to_string()),
        ..ListedUpload::default()
    }];
    assert_eq!(landed_match("s1", None, &listed).as_deref(), Some("i77"));
}

/// Scenario: a recording a restore placed again, owed its upload, whose FIT is
/// held only by the ride's kept original.
/// Expected behaviour: the upload sends the kept bytes, the row lands, and no
/// staged file is left behind.
#[test]
fn a_restored_recording_with_no_file_is_sent_from_its_kept_original() {
    let _serial = serial_global_state();
    let dir = init_global_engine("upload_restored_original.db");
    let recordings = moved_container(&dir);
    let bytes: Vec<u8> = (0..2500u32).map(|i| (i % 233) as u8).collect();
    let mut entry = ride(&dir, "restored", 1_000);
    entry.fit_path = "recordings/restored.fit".into();
    entry.engine_activity_id = Some("local-recording-restored".into());
    std::fs::remove_file(dir.path().join("restored.fit")).unwrap();
    insert(&entry);
    with_persistent_engine(|e| {
        crate::persistence::originals::keep_original(
            &e.db,
            "local-recording-restored",
            crate::persistence::SourceKind::Phone,
            "fit",
            &bytes,
            1,
        )
        .unwrap();
    })
    .unwrap();
    let fake = Fake::answering(vec![landed("i5")]);

    let outcome = upload_ride("restored", false, &fake, &now).outcome;
    set_files_root("");

    assert_eq!(outcome, FfiUploadOutcome::Uploaded);
    let sent = fake.sent_bytes.lock().unwrap().clone();
    assert!(sent == vec![Some(bytes)], "the kept original was sent");
    assert!(!recordings.join("restored.fit").exists());
}

fn edit_of(key: &str, name: &str, sport: Option<&str>, rpe: u32) {
    let edit = crate::persistence::activity::edits::ActivityEdit {
        name: Some(name.to_string()),
        sport: sport.map(str::to_string),
        description: Some(format!("{name} notes")),
        rpe: Some(rpe),
    };
    with_persistent_engine(|e| e.set_activity_edit(key, &edit).unwrap()).unwrap();
}

/// Scenario: a recording saved offline is renamed and re-rated in the feed
/// before it uploads.
/// Expected behaviour: the file goes up with the edited name and notes, and
/// the effort sent after it is the edited one.
#[test]
fn an_edit_made_before_the_upload_is_what_is_sent() {
    let _serial = serial_global_state();
    let dir = init_global_engine("upload_edited_file.db");
    let mut entry = with_provisional(ride(&dir, "e1", 1_000), "prov-e1");
    entry.name = "Morning Run".into();
    entry.rpe = Some(5);
    insert(&entry);
    edit_of("prov-e1", "Club 10 km", None, 8);
    let fake = Fake::answering(vec![landed("i9")]);

    assert_eq!(
        upload_ride("e1", false, &fake, &now).outcome,
        FfiUploadOutcome::Uploaded
    );

    assert_eq!(*fake.names.lock().unwrap(), vec!["Club 10 km"]);
    assert_eq!(
        *fake.descriptions.lock().unwrap(),
        vec![Some("Club 10 km notes".to_string())]
    );
    assert_eq!(*fake.rpe.lock().unwrap(), vec![("i9".to_string(), 8)]);
}

/// Scenario: a recording saved offline as a ride is renamed and its sport
/// changed to a run in the feed before it uploads.
/// Expected behaviour: the bytes sent decode as a run, while the file the row
/// names keeps the sport it was written with and no copy is left behind.
#[test]
fn an_edited_sport_is_written_into_the_file_that_is_sent() {
    let _serial = serial_global_state();
    let dir = init_global_engine("upload_edited_sport.db");
    let mut entry = with_provisional(ride(&dir, "s1", 1_000), "prov-s1");
    let kept = crate::fit::recording::FfiRecordingFit {
        activity_type: "Ride".into(),
        start_unix_millis: 1_700_000_000_000.0,
        streams: crate::fit::recording::FfiRecordingStreams {
            time: vec![0.0, 1.0, 2.0],
            ..Default::default()
        },
        laps: Vec::new(),
        paused_seconds: 0.0,
    }
    .to_fit();
    let path = entry.fit_path.trim_start_matches("file://").to_string();
    std::fs::write(&path, &kept).unwrap();
    insert(&entry);
    edit_of("prov-s1", "Club 10 km", Some("Run"), 8);
    let fake = Fake::answering(vec![landed("i9")]);

    assert_eq!(
        upload_ride("s1", false, &fake, &now).outcome,
        FfiUploadOutcome::Uploaded
    );

    let sent = fake.sent_bytes.lock().unwrap()[0].clone().unwrap();
    assert_ne!(sent, kept);
    let sport_of = |file: &[u8]| {
        fitparser::from_bytes(file)
            .unwrap()
            .into_iter()
            .find(|r| r.kind() == fitparser::profile::MesgNum::Session)
            .and_then(|r| {
                r.fields()
                    .iter()
                    .find(|f| f.name() == "sport")
                    .map(|f| f.value().to_string())
            })
    };
    assert_eq!(sport_of(&sent).as_deref(), Some("running"));
    assert_eq!(sport_of(&kept).as_deref(), Some("cycling"));
    assert_eq!(std::fs::read(&path).unwrap(), kept);
    assert!(!dir.path().join("sport-s1.fit").exists());
    assert_eq!(*fake.names.lock().unwrap(), vec!["Club 10 km"]);
}

/// Scenario: a manual entry is edited, sport included, before it uploads.
/// Expected behaviour: the body posted carries the edited name, sport and
/// description.
#[test]
fn an_edit_made_before_a_manual_upload_replaces_its_body_fields() {
    let _serial = serial_global_state();
    let dir = init_global_engine("upload_edited_manual.db");
    let entry = manual_entry(&dir, "m1", 1_000);
    insert(&entry);
    edit_of("local-recording-m1", "Club erg", Some("VirtualRide"), 8);
    let fake = Fake::answering(vec![landed("i9")]);

    upload_ride("m1", false, &fake, &now);

    let posted = fake.manual_bodies.lock().unwrap().clone();
    assert_eq!(posted.len(), 1);
    assert_eq!(posted[0].name, "Club erg");
    assert_eq!(posted[0].sport, "VirtualRide");
    assert_eq!(posted[0].description.as_deref(), Some("Club erg notes"));
}

/// Scenario: a ride landed with its effort, and the athlete edits the name
/// and the effort afterwards.
/// Expected behaviour: the edit stays on the phone; nothing more is sent.
#[test]
fn an_edit_made_after_landing_is_not_sent() {
    let _serial = serial_global_state();
    let dir = init_global_engine("upload_edit_after_landing.db");
    let mut entry = landed_ride(&dir, "l1", "i9");
    entry.engine_activity_id = Some("prov-l1".into());
    entry.rpe = Some(5);
    insert(&entry);
    with_persistent_engine(|e| e.set_recording_rpe_sent("l1").unwrap()).unwrap();
    edit_of("prov-l1", "Renamed later", None, 8);
    let fake = Fake::answering(vec![]).reads("i9", present());

    sweep(&fake, &now);

    assert!(fake.names.lock().unwrap().is_empty());
    assert!(fake.rpe.lock().unwrap().is_empty());
}

/// A lift's paired record as the library holds it, read by what an athlete
/// meets: the activities, the phone's sets, the watch's heart rate, and what
/// the download would hold.
mod paired_lift {
    use super::*;
    use crate::fit::strength::{
        HeartRateSample, SetKind, StrengthSession as WatchSession, WrittenSet,
    };
    use crate::objects::activities::tests::strength_join::{START, finish_on_phone, join};
    use crate::persistence::PersistentEngine;

    pub(super) const WATCH_ROW: &str = "src-garmin-9001";
    pub(super) const PHONE_ROW: &str = "local-recording-r1";

    /// The watch's lift of three 40 kg sets with a heart rate reading every
    /// ten seconds, stored as the Garmin original 9001.
    pub(super) fn store_watch(engine: &mut PersistentEngine, start: i64) {
        let sets = (0..3)
            .map(|i| WrittenSet {
                kind: SetKind::Active,
                category: Some(28),
                name: Some(1),
                repetitions: Some(10),
                weight_kg: Some(40.0),
                start_offset_secs: 600 * i,
                duration_secs: 30.0,
                side: None,
            })
            .collect();
        let fit = WatchSession {
            start_unix: start,
            sets,
            heart_rate: (0..60)
                .map(|i| HeartRateSample {
                    offset_secs: i * 10,
                    bpm: 120 + (i % 20) as u8,
                })
                .collect(),
            weight_unit: crate::strength::weight::WeightUnit::Kilogram,
        }
        .to_fit();
        let gmt = chrono::DateTime::from_timestamp(start, 0)
            .unwrap()
            .format("%Y-%m-%d %H:%M:%S")
            .to_string();
        let listed: crate::net::garmin::wire::ListedActivity =
            serde_json::from_value(serde_json::json!({
                "activityId": 9001,
                "activityName": "Strength",
                "startTimeLocal": gmt,
                "startTimeGMT": gmt,
                "activityType": {"typeKey": "strength_training"},
            }))
            .unwrap();
        crate::net::garmin::ingest::ingest_into(engine, &listed, &fit).unwrap();
    }

    /// The phone's health store holds the same strength workout, with a heart
    /// rate reading every twenty seconds, stored as a Health Connect session.
    /// Answers the row it lives under.
    pub(super) fn store_health(engine: &mut PersistentEngine, start: i64) -> String {
        use crate::persistence::health_session::{
            HealthReading, HealthSession, key_of, store_session,
        };
        let session = HealthSession {
            heart_rate: (0..30)
                .map(|i| HealthReading {
                    start_ms: (start + i * 20) * 1_000,
                    end_ms: None,
                    value: 110.0 + i as f64,
                })
                .collect(),
            record_id: "hc-1".into(),
            kind: "strengthtraining".into(),
            start_unix: start,
            end_unix: Some(start + 600),
            ..HealthSession::default()
        };
        store_session(
            engine,
            crate::persistence::SourceKind::HealthConnect,
            &session,
        )
        .unwrap();
        key_of(crate::persistence::SourceKind::HealthConnect, "hc-1")
    }

    /// The phone finishes a four-set lift at `start`, and the save runs its
    /// join, as the door does. Answers the row the lift lives under.
    pub(super) fn finish_and_save(dir: &TempDir, start: i64) -> String {
        with_persistent_engine(|e| {
            let fit = finish_on_phone(e, &dir.path().join("docs"), start);
            join(e, &fit).unwrap_or_else(|| PHONE_ROW.to_string())
        })
        .unwrap()
    }

    pub(super) fn activity_rows() -> Vec<String> {
        with_persistent_engine(|e| {
            e.db.prepare("SELECT activity_id FROM activity_bodies ORDER BY activity_id")
                .unwrap()
                .query_map([], |row| row.get(0))
                .unwrap()
                .collect::<Result<_, _>>()
                .unwrap()
        })
        .unwrap()
    }

    /// What a FIT file holds of a lift: the weights of its active sets and
    /// whether any sample carries a heart rate.
    pub(super) fn reads(file: &[u8]) -> (Vec<Option<f64>>, bool) {
        let weights = crate::fit::parse::parse_fit_strength_sets(file)
            .unwrap()
            .iter()
            .filter(|s| s.set_type == 0)
            .map(|s| s.weight_kg)
            .collect();
        let heart_rate = crate::fit::parse_fit_activity(file)
            .unwrap()
            .samples
            .iter()
            .any(|s| s.heart_rate.is_some());
        (weights, heart_rate)
    }

    pub(super) fn exported(key: &str) -> Vec<u8> {
        with_persistent_engine(|e| {
            match crate::persistence::export::activity_fit_file_from(&e.db, key).unwrap() {
                crate::persistence::export::ActivityFit::Ready(file) => file.content,
                _ => panic!("the lift has a file"),
            }
        })
        .unwrap()
    }

    pub(super) fn start() -> i64 {
        START
    }

    /// The phone finishes the lift and stores its own row, as the save does
    /// when no other row holds the workout.
    pub(super) fn save_alone(dir: &TempDir, start: i64) {
        with_persistent_engine(|e| {
            let fit = finish_on_phone(e, &dir.path().join("docs"), start);
            let prepared = crate::net::garmin::ingest::prepare_file(PHONE_ROW, &fit).unwrap();
            crate::net::garmin::ingest::store(
                e,
                &prepared,
                &fit,
                crate::net::garmin::ingest::Kept::Table {
                    source: crate::persistence::SourceKind::Phone,
                },
            )
            .unwrap();
        })
        .unwrap();
    }

    /// The upload lands as `i-lift`, is confirmed and the recording goes, as
    /// the upload sweep leaves it.
    pub(super) fn upload_lands_and_recording_goes() {
        use crate::persistence::ride_uploads::UploadTransition;
        with_persistent_engine(|e| {
            for transition in [
                UploadTransition::Requeue,
                UploadTransition::Begin,
                UploadTransition::Uploaded {
                    install: 0.0,
                    upstream_ref: Some("i-lift".to_string()),
                },
            ] {
                e.transition_recording("r1", &transition, 1).unwrap();
            }
            assert!(e.confirm_recording_upload("r1", 2).unwrap());
            e.delete_recording("r1").unwrap().expect("the recording");
        })
        .unwrap();
    }

    /// Calories the watch counted, which its file's session carries.
    pub(super) fn watch_counted_calories(key: &str, kcal: u32) {
        with_persistent_engine(|e| {
            e.db.execute(
                "UPDATE activity_bodies SET raw = json_set(raw, '$.calories', ?2)
                 WHERE activity_id = ?1",
                rusqlite::params![key, kcal],
            )
            .unwrap();
        })
        .unwrap();
    }

    pub(super) fn calories_of(key: &str) -> Option<f64> {
        with_persistent_engine(|e| {
            e.db.query_row(
                "SELECT json_extract(raw, '$.calories') FROM activity_bodies WHERE activity_id = ?1",
                [key],
                |row| row.get(0),
            )
            .unwrap()
        })
        .unwrap()
    }

    pub(super) fn sets_under(key: &str) -> i64 {
        with_persistent_engine(|e| {
            crate::objects::activities::tests::strength_join::sets_under(e, key)
        })
        .unwrap()
    }
}

/// Scenario: one lift recorded on the phone and the watch, reaching the
/// library in each order the athlete meets: the watch first, the phone first
/// with its upload owed, and the phone first with its upload confirmed and its
/// recording gone.
/// Expected behaviour: whatever the order the library holds one activity, with
/// the phone's four sets, the watch's heart rate in the file the download
/// holds, and the watch's calories.
#[test]
fn a_lift_on_two_devices_is_one_activity_whatever_arrives_first() {
    use paired_lift::*;
    enum Order {
        WatchFirst,
        PhoneFirstUploadOwed,
        PhoneFirstUploadConfirmed,
    }
    for order in [
        Order::WatchFirst,
        Order::PhoneFirstUploadOwed,
        Order::PhoneFirstUploadConfirmed,
    ] {
        let _serial = serial_global_state();
        let dir = init_global_engine("upload_paired_orders.db");
        moved_container(&dir);
        match order {
            Order::WatchFirst => {
                with_persistent_engine(|e| store_watch(e, start())).unwrap();
                finish_and_save(&dir, start() + 180);
            }
            Order::PhoneFirstUploadOwed => {
                save_alone(&dir, start() + 180);
                with_persistent_engine(|e| store_watch(e, start())).unwrap();
            }
            Order::PhoneFirstUploadConfirmed => {
                save_alone(&dir, start() + 180);
                upload_lands_and_recording_goes();
                with_persistent_engine(|e| store_watch(e, start())).unwrap();
            }
        }
        set_files_root("");

        let rows = activity_rows();
        assert_eq!(rows.len(), 1, "one activity, never two");
        let key = rows[0].as_str();
        assert_eq!(sets_under(key), 4, "the phone's own sets");
        assert_eq!(
            reads(&exported(key)),
            (vec![Some(16.0); 4], true),
            "the download holds the phone's sets and the watch's heart rate"
        );
    }
}

/// Scenario: the watch's lift, with a heart rate, is stored first; the athlete
/// then finishes the same lift on the phone, whose upload is still owed.
/// Expected behaviour: one activity holds the phone's four sets and the
/// watch's heart rate, and the file the uplink is sent holds both.
#[test]
fn a_lift_the_phone_finishes_after_the_watch_is_sent_with_the_watchs_heart_rate() {
    use paired_lift::*;
    let _serial = serial_global_state();
    let dir = init_global_engine("upload_paired_watch_first.db");
    moved_container(&dir);
    with_persistent_engine(|e| store_watch(e, start())).unwrap();

    let row = finish_and_save(&dir, start() + 180);

    assert_eq!(row, WATCH_ROW);
    assert_eq!(activity_rows(), vec![WATCH_ROW.to_string()]);
    assert_eq!(reads(&exported(WATCH_ROW)), (vec![Some(16.0); 4], true));
    let fake = Fake::answering(vec![landed("i-lift")]);
    let outcome = upload_ride("r1", true, &fake, &now).outcome;
    set_files_root("");
    assert_eq!(outcome, FfiUploadOutcome::Uploaded);
    let sent = fake.sent_bytes.lock().unwrap().clone();
    assert_eq!(sent.len(), 1, "one file is sent");
    assert_eq!(
        reads(sent[0].as_ref().expect("a file")),
        (vec![Some(16.0); 4], true),
        "the uplink carries the phone's sets and the watch's heart rate"
    );
}

/// Scenario: the health store's copy of a strength workout, with a heart rate,
/// is stored first; the athlete then finishes the same lift on the phone, whose
/// upload is still owed.
/// Expected behaviour: the file the uplink is sent holds the phone's four sets
/// and no heart rate. The health app's readings never leave the phone.
#[test]
fn a_lift_the_phone_finishes_after_a_health_workout_is_sent_without_its_heart_rate() {
    use paired_lift::*;
    let _serial = serial_global_state();
    let dir = init_global_engine("upload_paired_health_first.db");
    moved_container(&dir);
    let health = with_persistent_engine(|e| store_health(e, start())).unwrap();

    let row = finish_and_save(&dir, start() + 180);

    assert_eq!(row, health, "the phone's lift joined the health workout");
    assert_eq!(activity_rows(), vec![health.clone()]);
    let fake = Fake::answering(vec![landed("i-lift")]);
    let outcome = upload_ride("r1", true, &fake, &now).outcome;
    set_files_root("");
    assert_eq!(outcome, FfiUploadOutcome::Uploaded);
    let sent = fake.sent_bytes.lock().unwrap().clone();
    assert_eq!(sent.len(), 1, "one file is sent");
    assert_eq!(
        reads(sent[0].as_ref().expect("a file")),
        (vec![Some(16.0); 4], false),
        "the uplink carries the phone's sets and no health heart rate"
    );
}

/// Scenario: the health store's copy and the phone's lift are one activity,
/// uploaded once; the athlete then corrects a weight.
/// Expected behaviour: the file intervals.icu is sent in its place holds the
/// corrected weight and no heart rate, because the health app's readings
/// never go to intervals.icu.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_corrected_lift_paired_with_a_health_workout_is_replaced_without_its_heart_rate() {
    use crate::persistence::strength_sessions::RecordedSetEdit;
    use paired_lift::*;
    let _serial = serial_global_state();
    let dir = init_global_engine("upload_paired_health_correction.db");
    moved_container(&dir);
    let health = with_persistent_engine(|e| store_health(e, start())).unwrap();
    assert_eq!(finish_and_save(&dir, start() + 180), health);
    let landing = Fake::answering(vec![landed("i-lift")]);
    assert_eq!(
        upload_ride("r1", true, &landing, &now).outcome,
        FfiUploadOutcome::Uploaded
    );

    with_persistent_engine(|e| {
        e.edit_recorded_strength_set(
            &health,
            &RecordedSetEdit::Values {
                set_order: 0,
                reps: Some(10),
                weight_kg: Some(62.5),
                duration_secs: None,
                side: None,
            },
            &dir.path().join("docs"),
        )
        .unwrap()
    })
    .unwrap();
    let after = Fake::answering(Vec::new());
    sweep(&after, &now);
    let replaced = after.replaced.lock().unwrap().clone();
    assert_eq!(replaced.len(), 1, "the corrected file is owed once");
    assert_eq!(replaced[0].0, "i-lift");
    let (weights, heart_rate) = reads(&replaced[0].1);
    assert_eq!(weights[0], Some(62.5));
    assert!(!heart_rate, "the replacement carries no health heart rate");
}

/// Scenario: the watch's lift and the phone's are one activity, uploaded once;
/// the athlete then corrects a weight, and later parts the pair.
/// Expected behaviour: the file intervals.icu is sent in place of the first
/// holds the corrected weight and the watch's heart rate, the watch's calories
/// stay on the activity, and parting gives each device its own file and sets.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_paired_lift_keeps_the_watchs_figures_through_correction_and_parting() {
    use crate::persistence::strength_sessions::RecordedSetEdit;
    use paired_lift::*;
    let _serial = serial_global_state();
    let dir = init_global_engine("upload_paired_correction.db");
    moved_container(&dir);
    with_persistent_engine(|e| store_watch(e, start())).unwrap();
    finish_and_save(&dir, start() + 180);
    watch_counted_calories(WATCH_ROW, 310);
    let landing = Fake::answering(vec![landed("i-lift")]);
    assert_eq!(
        upload_ride("r1", true, &landing, &now).outcome,
        FfiUploadOutcome::Uploaded
    );
    assert_eq!(calories_of(WATCH_ROW), Some(310.0));

    with_persistent_engine(|e| {
        e.edit_recorded_strength_set(
            WATCH_ROW,
            &RecordedSetEdit::Values {
                set_order: 0,
                reps: Some(10),
                weight_kg: Some(62.5),
                duration_secs: None,
                side: None,
            },
            &dir.path().join("docs"),
        )
        .unwrap()
    })
    .unwrap();
    let after = Fake::answering(Vec::new());
    sweep(&after, &now);
    let replaced = after.replaced.lock().unwrap().clone();
    assert_eq!(replaced.len(), 1, "the corrected file is owed once");
    assert_eq!(replaced[0].0, "i-lift");
    let (weights, heart_rate) = reads(&replaced[0].1);
    assert_eq!(weights[0], Some(62.5));
    assert!(heart_rate, "the replacement keeps the watch's heart rate");
    assert_eq!(activity_rows(), vec![WATCH_ROW.to_string()]);
    assert_eq!(calories_of(WATCH_ROW), Some(310.0));

    with_persistent_engine(|e| assert_eq!(e.part_lift(WATCH_ROW).unwrap(), PHONE_ROW)).unwrap();
    set_files_root("");
    assert_eq!(
        activity_rows(),
        vec![PHONE_ROW.to_string(), WATCH_ROW.to_string()]
    );
    assert_eq!(sets_under(PHONE_ROW), 4);
    assert_eq!(sets_under(WATCH_ROW), 3);
    assert_eq!(reads(&exported(WATCH_ROW)).0, vec![Some(40.0); 3]);
    let (phone_weights, phone_heart_rate) = reads(&exported(PHONE_ROW));
    assert_eq!(phone_weights.len(), 4);
    assert!(!phone_heart_rate, "the phone's own file has none");
}

/// Import one FIT file into the open library, with the documents directory
/// `dir`, and answer the ride's key. The import keeps the file as the ride's
/// original and opens no upload.
fn import_one_ride(dir: &TempDir) -> (String, Vec<u8>) {
    set_files_root(&dir.path().to_string_lossy());
    let files = TempDir::new().unwrap();
    let fit = crate::fit::synthetic::outdoor_ride().to_fit();
    std::fs::write(files.path().join("lake.fit"), &fit).unwrap();
    crate::net::import::import_with(
        crate::persistence::engine_install(),
        files.path(),
        &std::sync::atomic::AtomicBool::new(false),
        |_| {},
    )
    .expect("the walk finished");
    let key = with_persistent_engine(|e| {
        e.db.query_row(
            "SELECT activity_id FROM activity_bodies WHERE activity_id LIKE 'src-file-%'",
            [],
            |row| row.get::<_, String>(0),
        )
        .unwrap()
    })
    .unwrap();
    (key, fit)
}

fn live_intervals_ref_of(key: &str) -> Option<String> {
    with_persistent_engine(|e| crate::persistence::ride_sources::live_intervals_ref(&e.db, key))
        .unwrap()
}

/// Every automatic pass, with a server that takes no upload.
fn passes_send_nothing(why: &str) {
    let quiet = Fake::answering(vec![]);
    sweep(&quiet, &now);
    one_scheduled_pass(&quiet);
    sweep(&quiet, &now);
    assert!(quiet.sent().is_empty(), "{why}");
}

/// Scenario: a ride imported from a file, its original kept and never sent.
/// The athlete uploads it from its page, it lands and reads back present, the
/// athlete asks again while intervals.icu holds it, then intervals.icu stops
/// listing it and the athlete asks once more.
/// Expected behaviour: no automatic pass ever sends it, the first request
/// sends the kept original once, the request while it is held sends nothing,
/// and the request after it left looks for it on the server first and then
/// sends it once more.
#[test]
fn a_kept_original_is_sent_on_request_and_again_only_once_intervals_icu_lost_it() {
    let _serial = serial_global_state();
    let dir = init_global_engine("upload_kept_original_on_request.db");
    let (key, fit) = import_one_ride(&dir);
    passes_send_nothing("an import is never sent by itself");

    let first = Fake::answering(vec![landed("i77")]).reads("i77", present());
    assert_eq!(
        upload_ride(&key, true, &first, &now).outcome,
        FfiUploadOutcome::Uploaded
    );
    assert_eq!(first.sent(), vec![key.clone()]);
    assert_eq!(*first.sent_bytes.lock().unwrap(), vec![Some(fit.clone())]);
    sweep(&first, &now);
    assert_eq!(live_intervals_ref_of(&key).as_deref(), Some("i77"));
    passes_send_nothing("a landed import is not sent again by itself");

    let held = Fake::answering(vec![]);
    assert_ne!(
        upload_ride(&key, true, &held, &now).outcome,
        FfiUploadOutcome::Uploaded
    );
    assert!(held.sent().is_empty(), "intervals.icu still holds it");

    with_persistent_engine(|e| {
        crate::persistence::ride_sources::depart(
            &e.db,
            crate::persistence::SourceKind::Intervals,
            ATHLETE,
            "i77",
            NOW / 1000,
        )
        .unwrap()
    })
    .unwrap();
    passes_send_nothing("a ride that left intervals.icu is not sent again by itself");

    let again = Fake::answering(vec![landed("i78")]);
    assert_eq!(
        upload_ride(&key, true, &again, &now).outcome,
        FfiUploadOutcome::Uploaded
    );
    assert_eq!(
        again.looked(),
        vec![key.clone()],
        "the server is asked first"
    );
    assert_eq!(again.sent(), vec![key.clone()]);
    assert_eq!(*again.sent_bytes.lock().unwrap(), vec![Some(fit)]);
    assert_eq!(live_intervals_ref_of(&key).as_deref(), Some("i78"));
    passes_send_nothing("the second upload is sent once");
}

const DAY_MS: i64 = 24 * 60 * 60 * 1000;

/// A followed lift saved by hand: its row exists and its upload waits a day
/// past the lift's end, as the save leaves it.
fn insert_followed(entry: &FfiRecordingEntry) {
    insert(entry);
    with_persistent_engine(|e| {
        let key = crate::persistence::ride_uploads::UploadKey::new(
            &crate::persistence::recordings::provisional_activity_id(&entry.id),
            "intervals",
            ATHLETE,
        );
        crate::persistence::ride_uploads::set_hold(&e.db, &key, NOW + DAY_MS).unwrap();
    })
    .unwrap();
}

/// Scenario: a lift a watch followed is saved by hand, then the watch's copy
/// arrives through intervals.icu and joins the lift's row.
/// Expected behaviour: nothing is sent while the copy is awaited, and nothing
/// is sent once it has joined, even after the hold's day has passed.
#[test]
fn a_followed_lift_is_not_sent_when_the_watch_copy_arrives() {
    let _serial = serial_global_state();
    let dir = init_global_engine("upload_followed_copy_arrives.db");
    insert_followed(&ride(&dir, "r1", 1_000));
    let fake = Fake::answering(vec![landed("i9")]);

    drain(&fake, &now);
    assert!(fake.sent().is_empty(), "sent while the copy was awaited");
    assert_eq!(
        with_persistent_engine(
            |e| crate::persistence::recordings::pooled::next_due_at(&e.db).unwrap()
        )
        .unwrap(),
        Some(NOW + DAY_MS),
        "the schedule wakes for the end of the wait"
    );

    with_persistent_engine(|e| {
        let key = "local-recording-r1";
        e.db.execute(
            "INSERT OR IGNORE INTO activity_bodies (activity_id, date, raw) VALUES ('i200', 0, '{}')",
            [],
        )
        .unwrap();
        crate::persistence::ride_sources::link_intervals(&e.db, "i200", "i200", 1).unwrap();
        crate::persistence::ride_uploads::settle_on_join(&e.db, key, "i200", 5).unwrap();
        e.db.execute(
            "UPDATE recordings SET engine_activity_id = 'i200' WHERE id = 'r1'",
            [],
        )
        .unwrap();
    })
    .unwrap();
    drain(&fake, &|| NOW + 2 * DAY_MS);

    assert!(fake.sent().is_empty(), "the joined lift was sent");
    assert_eq!(row("r1").upload_status, "uploaded");
}

/// Scenario: the app opens a week after a followed lift, and intervals.icu
/// lists the watch's copy, which has not synced yet.
/// Expected behaviour: nothing is sent and the upload closes under the copy.
#[test]
fn a_followed_lift_is_not_sent_when_a_copy_is_listed_a_week_later() {
    let _serial = serial_global_state();
    let dir = init_global_engine("upload_followed_copy_listed.db");
    insert_followed(&ride(&dir, "r1", 1_000));
    let fake = Fake::answering(vec![landed("i9")]);
    *fake.watch_copy.lock().unwrap() = Some("i77".to_string());

    drain(&fake, &|| NOW + 7 * DAY_MS);

    assert!(fake.sent().is_empty(), "the phone's file went up");
    assert_eq!(*fake.overlap_looks.lock().unwrap(), 1);
    assert_eq!(row("r1").upload_status, "uploaded");
}

/// Scenario: the same week later with no copy listed, then another lift.
/// Expected behaviour: the lift is sent once after one look, and the next
/// followed lift goes with no hold until a copy next arrives.
#[test]
fn a_followed_lift_with_no_copy_is_sent_once_and_the_next_goes_at_once() {
    let _serial = serial_global_state();
    let dir = init_global_engine("upload_followed_no_copy.db");
    insert_followed(&ride(&dir, "r1", 1_000));
    let fake = Fake::answering(vec![landed("i9"), landed("i10")]);

    drain(&fake, &|| NOW + 7 * DAY_MS);
    drain(&fake, &|| NOW + 7 * DAY_MS);

    assert_eq!(fake.sent(), vec!["r1"], "sent once");
    assert_eq!(*fake.overlap_looks.lock().unwrap(), 1);
    assert!(
        with_persistent_engine(|e| crate::persistence::ride_uploads::hold_lapsed(&e.db).unwrap())
            .unwrap()
    );
}
