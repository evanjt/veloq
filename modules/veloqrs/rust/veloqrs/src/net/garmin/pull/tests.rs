use super::*;
use crate::net::garmin::checks::RequestKind;
use crate::net::garmin::wellness::GarminDay;
use crate::net::governor::{Governor, NoopPolicy};
use httpmock::prelude::*;
use serde_json::json;
use std::collections::HashMap;
use std::sync::Arc;

use crate::garmin_fake::{FakeGarmin, LIST_PATH, TOKEN_PATH, listing_on, token_expiring, zip_of};

fn day(y: i32, m: u32, d: u32) -> NaiveDate {
    NaiveDate::from_ymd_opt(y, m, d).unwrap()
}

fn token() -> String {
    token_expiring((Utc::now() + Duration::hours(24)).timestamp(), "sig")
}

/// A Garmin that lists and serves what a test arranges.
struct Garmin {
    fake: FakeGarmin,
    governor: Mutex<Option<Arc<Governor>>>,
}

impl std::ops::Deref for Garmin {
    type Target = FakeGarmin;
    fn deref(&self) -> &FakeGarmin {
        &self.fake
    }
}

impl Garmin {
    fn new() -> Self {
        let fake = FakeGarmin::start();
        fake.exchanges_for(token());
        Self {
            fake,
            governor: Mutex::new(None),
        }
    }

    fn serves(&self, id: i64) -> httpmock::Mock<'_> {
        self.serves_fit(id, format!("fit-{id}").as_bytes())
    }

    fn client(&self) -> GarminClient {
        self.client_on(
            Governor::new(1000, Box::new(NoopPolicy))
                .with_garmin_gap(std::time::Duration::ZERO)
                .without_backoff_waits(),
        )
    }

    fn client_on(&self, governor: Governor) -> GarminClient {
        let governor = Arc::new(governor);
        *self.governor.lock().unwrap() = Some(Arc::clone(&governor));
        GarminClient::with_governor(self.server.base_url(), "pasted-key", governor)
    }

    /// The retry backoff the last client built here counted and did not sleep.
    fn skipped_backoff(&self) -> std::time::Duration {
        self.governor
            .lock()
            .unwrap()
            .as_ref()
            .map_or(std::time::Duration::ZERO, |g| g.skipped_backoff())
    }
}

type OnSet = Box<dyn Fn(&str, &str) + Send + Sync>;

#[derive(Default)]
struct MemoryStore {
    settings: Mutex<HashMap<String, String>>,
    held: Mutex<HashSet<i64>>,
    ingested: Mutex<Vec<i64>>,
    /// The typed activities stored from their list record.
    typed: Mutex<Vec<i64>>,
    /// The activities each listing asked to follow.
    followed: Mutex<Vec<i64>>,
    /// The activities whose original joins a row already held, instead of
    /// storing a new one.
    joins: Mutex<HashSet<i64>>,
    /// How many rows a following reports as changed.
    renamed: Mutex<usize>,
    finished: Mutex<Vec<Vec<String>>>,
    /// Every call the store saw, in order: `ingest:ID`, `finish`, `announce:ID`.
    calls: Mutex<Vec<String>>,
    on_set: Mutex<Option<OnSet>>,
    vitals: Mutex<Vec<GarminDay>>,
    /// How each settled pull ended: `ok` or the halt.
    ends: Mutex<Vec<String>>,
    /// Each light check's record, in the order they were written.
    checks: Mutex<Vec<CheckRecord>>,
    /// The cause kept for each ride passed over, the last pass's.
    causes: Mutex<HashMap<i64, FfiJobFailureReason>>,
    /// What every original stored through this store fails with, until cleared.
    fault: Mutex<Option<Fault>>,
}

#[derive(Clone, Copy)]
enum Fault {
    /// The phone has no room: any ride fails to store.
    Full,
    /// The file cannot be read: the ride itself is at fault.
    Unreadable,
}

impl MemoryStore {
    fn with_backfill_done() -> Self {
        let store = Self::default();
        store.set_setting(BACKFILL_DONE, "1");
        store
    }

    fn ingested(&self) -> Vec<i64> {
        self.ingested.lock().unwrap().clone()
    }

    fn get(&self, key: &str) -> Option<String> {
        self.setting(key)
    }

    fn finished(&self) -> Vec<Vec<String>> {
        self.finished.lock().unwrap().clone()
    }

    fn vitals_dates(&self) -> Vec<String> {
        self.vitals
            .lock()
            .unwrap()
            .iter()
            .map(|d| d.date.clone())
            .collect()
    }
}

impl PullStore for MemoryStore {
    fn setting(&self, key: &str) -> Option<String> {
        self.settings.lock().unwrap().get(key).cloned()
    }

    fn set_setting(&self, key: &str, value: &str) {
        self.settings
            .lock()
            .unwrap()
            .insert(key.to_string(), value.to_string());
        if let Some(hook) = self.on_set.lock().unwrap().as_ref() {
            hook(key, value);
        }
    }

    fn delete_setting(&self, key: &str) {
        self.settings.lock().unwrap().remove(key);
    }

    fn settled(&self, end: &Result<(), Halt>) {
        self.ends.lock().unwrap().push(format!("{end:?}"));
    }

    fn completed(&self, listed: &[ListedActivity]) -> HashSet<i64> {
        let held = self.held.lock().unwrap();
        listed
            .iter()
            .map(|l| l.activity_id)
            .filter(|id| held.contains(id))
            .collect()
    }

    fn ingest(&self, listed: &ListedActivity, _fit: &[u8]) -> Result<Ingested, IngestError> {
        self.ingested.lock().unwrap().push(listed.activity_id);
        self.calls
            .lock()
            .unwrap()
            .push(format!("ingest:{}", listed.activity_id));
        match *self.fault.lock().unwrap() {
            Some(Fault::Full) => return Err(IngestError::Storage("disk full".into())),
            Some(Fault::Unreadable) => return Err(IngestError::Undecodable("no streams".into())),
            None => {}
        }
        self.held.lock().unwrap().insert(listed.activity_id);
        if self.joins.lock().unwrap().contains(&listed.activity_id) {
            return Ok(Ingested::Linked {
                to: "row".to_string(),
            });
        }
        Ok(Ingested::Stored { tracked: true })
    }

    fn ingest_typed(&self, listed: &ListedActivity) -> Result<Ingested, IngestError> {
        self.typed.lock().unwrap().push(listed.activity_id);
        self.calls
            .lock()
            .unwrap()
            .push(format!("typed:{}", listed.activity_id));
        self.held.lock().unwrap().insert(listed.activity_id);
        Ok(Ingested::Stored { tracked: false })
    }

    fn follow(&self, listed: &[&ListedActivity]) -> usize {
        self.followed
            .lock()
            .unwrap()
            .extend(listed.iter().map(|l| l.activity_id));
        *self.renamed.lock().unwrap()
    }

    fn changed(&self) {
        self.calls.lock().unwrap().push("changed".to_string());
    }

    fn finish(&self, keys: &[String]) {
        self.finished.lock().unwrap().push(keys.to_vec());
        self.calls.lock().unwrap().push("finish".to_string());
    }

    fn announce(&self, listed: &ListedActivity) -> bool {
        self.calls
            .lock()
            .unwrap()
            .push(format!("announce:{}", listed.activity_id));
        true
    }

    fn note_cause(&self, ride: &ListedActivity, reason: FfiJobFailureReason) {
        self.causes.lock().unwrap().insert(ride.activity_id, reason);
    }

    fn forget_cause(&self, garmin_id: i64) {
        self.causes.lock().unwrap().remove(&garmin_id);
    }

    fn record_check(&self, record: &CheckRecord) {
        self.checks.lock().unwrap().push(record.clone());
    }

    fn store_vitals(&self, days: &[GarminDay]) -> bool {
        self.vitals.lock().unwrap().extend_from_slice(days);
        true
    }
}

fn run(
    garmin: &Garmin,
    store: &MemoryStore,
    today: NaiveDate,
    cancel: &AtomicBool,
) -> Result<(), Halt> {
    crate::runtime::block_on(run_pass(&garmin.client(), store, today, cancel))
}

fn never() -> AtomicBool {
    AtomicBool::new(false)
}

/// Scenario: a window of two rides is pulled.
///
/// Expected behaviour: neither ride is announced until the window has
/// finished, since the announcement reads the metrics, the fitness series and
/// the route group that the finish works out.
#[test]
fn rides_are_announced_only_after_their_window_finishes() {
    let garmin = Garmin::new();
    garmin.lists("2026-09-25", "2026-10-25", &[1, 2]);
    garmin.serves(1);
    garmin.serves(2);
    let store = MemoryStore::with_backfill_done();

    run(&garmin, &store, day(2026, 10, 25), &never()).unwrap();

    let calls = store.calls.lock().unwrap().clone();
    assert_eq!(
        calls,
        ["ingest:1", "ingest:2", "finish", "announce:1", "announce:2"]
    );
}

/// Scenario: a window of three rides is pulled, and the next pass finds
/// nothing new.
///
/// Expected behaviour: what the stored rides owe the library is worked out
/// once for the window, over its three keys, and a pass that stores nothing
/// works nothing out.
#[test]
fn a_window_settles_its_stored_rides_once() {
    let garmin = Garmin::new();
    garmin.lists("2026-09-25", "2026-10-25", &[1, 2, 3]);
    garmin.lists("2026-09-25", "2026-10-26", &[1, 2, 3]);
    garmin.serves(1);
    garmin.serves(2);
    garmin.serves(3);
    let store = MemoryStore::with_backfill_done();

    run(&garmin, &store, day(2026, 10, 25), &never()).unwrap();
    assert_eq!(
        store.finished(),
        vec![vec![
            "src-garmin-1".to_string(),
            "src-garmin-2".to_string(),
            "src-garmin-3".to_string()
        ]]
    );

    run(&garmin, &store, day(2026, 10, 26), &never()).unwrap();
    assert_eq!(store.finished().len(), 1, "nothing stored, nothing settled");
}

/// Scenario: Garmin lists a ride dated well before the watermark, one
/// uploaded days after it was recorded.
///
/// Expected behaviour: the pass lists far enough back to find it and stores it.
#[test]
fn a_ride_uploaded_days_late_is_still_pulled() {
    let garmin = Garmin::new();
    garmin.lists("2026-09-24", "2026-10-25", &[9]);
    let download = garmin.serves(9);
    let store = MemoryStore::with_backfill_done();
    set_date(&store, WATERMARK, day(2026, 10, 24));

    run(&garmin, &store, day(2026, 10, 25), &never()).unwrap();

    download.assert_calls(1);
    assert_eq!(store.ingested(), vec![9]);
}

/// Scenario: a ride finishes at 23:50 local on the 24th, after the pass of
/// that evening listed the day.
///
/// Expected behaviour: the next day's pass lists from thirty days before the
/// watermark to the local day, so the ride is not missed across midnight UTC.
#[test]
fn a_ride_that_finished_after_the_last_pass_is_found_the_next_day() {
    let garmin = Garmin::new();
    garmin.lists("2026-09-24", "2026-10-25", &[7]);
    let download = garmin.serves(7);
    let store = MemoryStore::with_backfill_done();
    set_date(&store, WATERMARK, day(2026, 10, 24));

    run(&garmin, &store, day(2026, 10, 25), &never()).unwrap();

    download.assert_calls(1);
    assert_eq!(store.ingested(), vec![7]);
    assert_eq!(store.get(WATERMARK).as_deref(), Some("2026-10-25"));
}

/// Scenario: the backfill is stopped after two months.
///
/// Expected behaviour: it has checkpointed the second month, a new pass lists
/// the third and no earlier month again, and it ends at the oldest ride.
#[test]
fn a_backfill_killed_after_two_months_resumes_at_the_third() {
    let garmin = Garmin::new();
    garmin.lists("2026-09-25", "2026-10-25", &[]);
    let september = garmin.lists("2026-09-01", "2026-09-24", &[11]);
    let august = garmin.lists("2026-08-01", "2026-08-31", &[12]);
    let july = garmin.lists("2026-07-01", "2026-07-31", &[13]);
    garmin.lists_history(&[(13, "2026-07-15")]);
    for id in [11, 12, 13] {
        garmin.serves(id);
    }
    garmin.lists_nothing_else();
    let store = Arc::new(MemoryStore::default());
    let cancel = Arc::new(never());
    {
        let (cancel, seen) = (cancel.clone(), Arc::new(Mutex::new(0)));
        *store.on_set.lock().unwrap() = Some(Box::new(move |key, _| {
            if key == CURSOR {
                let mut seen = seen.lock().unwrap();
                *seen += 1;
                // The first checkpoint is the pass's own starting day.
                if *seen == 3 {
                    cancel.store(true, Ordering::SeqCst);
                }
            }
        }));
    }

    let stopped = run(&garmin, &store, day(2026, 10, 25), &cancel);

    assert_eq!(stopped, Err(Halt::Cancelled));
    assert_eq!(store.get(CURSOR).as_deref(), Some("2026-08-01"));
    assert_eq!(store.ingested(), vec![11, 12]);
    july.assert_calls(0);

    cancel.store(false, Ordering::SeqCst);
    *store.on_set.lock().unwrap() = None;
    run(&garmin, &store, day(2026, 10, 25), &cancel).unwrap();

    assert_eq!(store.ingested(), vec![11, 12, 13]);
    september.assert_calls(1);
    august.assert_calls(1);
    july.assert_calls(1);
    let done = progress(store.as_ref());
    assert!(done.backfill_done);
    assert_eq!(done.stored, 3);
}

/// Scenario: an athlete's history has a gap of fourteen months, with rides on
/// both sides of it.
///
/// Expected behaviour: the backfill walks through the gap to the oldest ride
/// Garmin lists, stores the rides on both sides, and ends only after the
/// month of the oldest one.
#[test]
fn the_backfill_walks_through_a_gap_longer_than_a_year() {
    let garmin = Garmin::new();
    garmin.lists("2026-09-25", "2026-10-25", &[1]);
    garmin.server.mock(|when, then| {
        when.method(GET)
            .path(LIST_PATH)
            .query_param("startDate", "2000-01-01");
        then.status(200)
            .json_body(listing_on(&[(1, "2026-10-20"), (2, "2025-06-10")]));
    });
    garmin.lists("2025-06-01", "2025-06-30", &[2]);
    for id in [1, 2] {
        garmin.serves(id);
    }
    garmin.lists_nothing_else();
    let store = MemoryStore::default();

    run(&garmin, &store, day(2026, 10, 25), &never()).unwrap();

    assert_eq!(store.ingested(), vec![1, 2]);
    let done = progress(&store);
    assert!(done.backfill_done);
    assert_eq!(done.reached, Some(day(2025, 6, 1)));
}

/// Scenario: Garmin holds nothing for the account.
///
/// Expected behaviour: the backfill is done after the first window, with no
/// month walked.
#[test]
fn an_empty_history_ends_the_backfill_without_walking_a_month() {
    let garmin = Garmin::new();
    let any = garmin.server.mock(|when, then| {
        when.method(GET).path(LIST_PATH);
        then.status(200).json_body(json!([]));
    });
    let store = MemoryStore::default();

    run(&garmin, &store, day(2026, 10, 25), &never()).unwrap();

    assert!(progress(&store).backfill_done);
    // The first window and the whole-history listing, and no month.
    any.assert_calls(2);
}

/// Scenario: Garmin rejects the key.
///
/// Expected behaviour: the pass stops as rejected, stores nothing and moves no
/// checkpoint.
#[test]
fn a_rejected_key_stops_the_pass_without_moving_a_checkpoint() {
    let server = MockServer::start();
    server.mock(|when, then| {
        when.method(POST).path(TOKEN_PATH);
        then.status(401);
    });
    let garmin = Garmin {
        fake: FakeGarmin { server },
        governor: Mutex::new(None),
    };
    let store = MemoryStore::default();

    let ended = run(&garmin, &store, day(2026, 10, 25), &never());

    assert_eq!(ended, Err(Halt::KeyRejected));
    assert_eq!(store.get(WATERMARK), None);
    assert_eq!(store.get(CURSOR), None);
    assert!(store.ingested().is_empty());
}

/// Scenario: Garmin withdraws activity access from a connected key, so the
/// activity list answers 403.
///
/// Expected behaviour: the pass halts as missing activity access, which the
/// source row keeps as a refused credential and not as a network fault, and
/// the report names it apart from an unreachable Garmin.
#[test]
fn a_403_on_the_activity_list_halts_as_no_activity_access() {
    let garmin = Garmin::new();
    garmin.server.mock(|when, then| {
        when.method(GET).path(LIST_PATH);
        then.status(403);
    });
    let store = MemoryStore::default();

    let halted = run(&garmin, &store, day(2026, 10, 25), &never());

    assert_eq!(halted, Err(Halt::NoActivityAccess));
    assert_eq!(
        Halt::NoActivityAccess.reason(),
        Some(crate::net::sync::FfiSyncErrorReason::Unauthorized)
    );
    assert_eq!(
        super::progress::report(
            &PullState::Stopped(Halt::NoActivityAccess),
            &Progress {
                stored: 0,
                reached: None,
                backfill_done: false,
                given_up: 0
            }
        )
        .halt,
        Some(crate::FfiGarminHalt::NoActivityAccess)
    );
    assert_eq!(store.get(WATERMARK), None);
}

/// Scenario: one original answers 403 while the list is served.
///
/// Expected behaviour: the 403 on a download does not end the pass as missing
/// activity access.
#[test]
fn a_403_on_a_download_is_not_missing_activity_access() {
    let garmin = Garmin::new();
    garmin.lists("2026-10-18", "2026-10-25", &[31]);
    garmin.lists_history(&[]);
    garmin.server.mock(|when, then| {
        when.method(GET).path("/download-service/files/activity/31");
        then.status(403);
    });
    garmin.lists_nothing_else();
    let store = MemoryStore::default();

    let ended = run(&garmin, &store, day(2026, 10, 25), &never());

    assert_ne!(ended, Err(Halt::NoActivityAccess));
}

/// Scenario: the first pass of a new connection halts as unreachable before
/// its window lists, and the next pass comes five days later with three rides
/// in the days that window would have covered.
///
/// Expected behaviour: the second pass starts its backfill from the window it
/// lists, so the three rides are stored rather than skipped.
#[test]
fn a_first_pass_halted_as_unreachable_does_not_strand_the_next_pass_rides() {
    let garmin = Garmin::new();
    garmin.server.mock(|when, then| {
        when.method(GET)
            .path(LIST_PATH)
            .query_param("startDate", "2026-09-25");
        then.status(404);
    });
    let store = MemoryStore::default();

    let halted = run(&garmin, &store, day(2026, 10, 25), &never());

    assert_eq!(halted, Err(Halt::Unreachable));
    assert_eq!(store.get(WATERMARK), None);

    garmin.lists("2026-09-30", "2026-10-30", &[]);
    garmin.lists("2026-09-01", "2026-09-29", &[21, 22, 23]);
    garmin.lists_history(&[(21, "2026-09-10")]);
    for id in [21, 22, 23] {
        garmin.serves(id);
    }
    garmin.lists_nothing_else();

    run(&garmin, &store, day(2026, 10, 30), &never()).unwrap();

    assert_eq!(store.ingested(), vec![21, 22, 23]);
}

/// Scenario: the first window lists a ride whose original does not download,
/// and the backfill's first window lists another that does not download
/// either. The next pass comes five days later and the first ride downloads
/// by then.
///
/// Expected behaviour: the first ride lies before the second pass's own window,
/// so the backfill of that pass has to reach it.
#[test]
fn a_ride_owed_by_an_unsettled_first_window_is_found_by_the_pass_after_it() {
    let garmin = Garmin::new();
    garmin.lists("2026-09-25", "2026-10-25", &[41]);
    let mut refusal = refuses_download(&garmin, 41);
    garmin.lists("2026-09-01", "2026-09-24", &[42]);
    refuses_download(&garmin, 42);
    garmin.lists_history(&[(42, "2026-09-10")]);
    let store = MemoryStore::default();

    run(&garmin, &store, day(2026, 10, 25), &never()).unwrap();
    assert_eq!(store.get(WATERMARK), None);

    refusal.delete();
    garmin.serves(41);
    garmin.lists("2026-09-30", "2026-10-30", &[]);
    garmin.lists("2026-09-01", "2026-09-29", &[41, 42]);
    garmin.lists_nothing_else();

    run(&garmin, &store, day(2026, 10, 30), &never()).unwrap();

    assert_eq!(store.ingested(), vec![41]);
}

fn refuses_download(garmin: &Garmin, id: i64) -> httpmock::Mock<'_> {
    garmin.server.mock(|when, then| {
        when.method(GET)
            .path(format!("/download-service/files/activity/{id}"));
        then.status(404);
    })
}

/// Scenario: a ride is given up and another has failed once.
///
/// Expected behaviour: the retry clears only the given-up one, keeps the
/// other's pass count and the stored count, and re-opens the walk.
#[test]
fn clearing_given_up_rides_keeps_the_count_of_those_still_being_tried() {
    let store = MemoryStore::default();
    store.set_setting(SKIPPED, &format!("5={SKIPS_TO_GIVE_UP},6=1"));
    store.set_setting(STORED, "12");
    store.set_setting(WATERMARK, "2026-10-25");
    store.set_setting(CURSOR, "2026-01-01");
    store.set_setting(FLOOR, "2025-01-01");
    store.set_setting(BACKFILL_DONE, "1");
    assert_eq!(progress(&store).given_up, 1);

    clear_given_up(&store);

    assert_eq!(read_skipped(&store), HashMap::from([(6, 1)]));
    assert_eq!(progress(&store).given_up, 0);
    assert_eq!(progress(&store).stored, 12);
    assert_eq!(store.get(WATERMARK), None);
    assert_eq!(store.get(BACKFILL_DONE), None);
}

/// Scenario: nothing is given up.
///
/// Expected behaviour: the retry changes nothing, so the checkpoints stay.
#[test]
fn clearing_with_nothing_given_up_leaves_the_checkpoints() {
    let store = MemoryStore::with_backfill_done();
    store.set_setting(WATERMARK, "2026-10-25");

    clear_given_up(&store);

    assert_eq!(store.get(WATERMARK).as_deref(), Some("2026-10-25"));
    assert!(store.get(BACKFILL_DONE).is_some());
}

fn body(raw: serde_json::Value) -> String {
    raw.to_string()
}

/// Scenario: the library holds a ride stored from Garmin's original, one
/// stored under a file's key with the original linked into it, one
/// intervals.icu serves in full from Garmin, one it holds back as an empty
/// stub, one from another service and a body that is not JSON.
///
/// Expected behaviour: the first three are complete and the rest are not.
#[test]
fn the_library_holds_a_garmin_ride_complete_when_it_is_stored_or_served_in_full() {
    let engine = crate::persistence::PersistentEngine::in_memory().unwrap();
    let insert = |id: &str, raw: String| {
        engine
            .db
            .execute(
                "INSERT INTO activity_bodies (activity_id, date, raw) VALUES (?1, 1, ?2)",
                rusqlite::params![id, raw],
            )
            .unwrap();
    };
    crate::persistence::ride_sources::record(
        &engine.db,
        "src-garmin-101",
        crate::persistence::SourceKind::Garmin,
        "",
        "101",
        1,
    )
    .unwrap();
    crate::persistence::ride_sources::record(
        &engine.db,
        "src-file-ab12",
        crate::persistence::SourceKind::Garmin,
        "",
        "505",
        1,
    )
    .unwrap();
    insert("src-garmin-101", body(json!({"id": "src-garmin-101"})));
    insert("src-file-ab12", body(json!({"id": "src-file-ab12"})));
    insert(
        "i2",
        body(json!({"source": "GARMIN_CONNECT", "external_id": "202", "distance": 1.0})),
    );
    insert(
        "i3",
        body(json!({"source": "GARMIN_CONNECT", "external_id": "303"})),
    );
    engine
        .db
        .execute(
            "INSERT INTO activity_held_back (activity_id, source, external_id)
             VALUES ('i3', 'GARMIN_CONNECT', '303')",
            [],
        )
        .unwrap();
    insert(
        "i4",
        body(json!({"source": "STRAVA", "external_id": "404"})),
    );
    insert("i5", "not json".to_string());

    let held = held_garmin_ids(&engine.db).unwrap();

    assert_eq!(held, HashSet::from([101, 202, 505]));
}

/// Scenario: intervals.icu serves two Garmin lifts in full. A phone lift the
/// watch followed and let presses go from ran during the first, and nothing
/// the watch followed ran during the second.
///
/// Expected behaviour: the first is not complete, so its original is fetched
/// for the sets the phone never heard. The second is complete.
#[test]
fn a_served_ride_over_a_followed_lift_with_a_gap_is_not_complete() {
    let engine = crate::persistence::PersistentEngine::in_memory().unwrap();
    let insert = |id: &str, raw: String| {
        engine
            .db
            .execute(
                "INSERT INTO activity_bodies (activity_id, date, raw) VALUES (?1, 1, ?2)",
                rusqlite::params![id, raw],
            )
            .unwrap();
    };
    insert(
        "i1",
        body(json!({"source": "GARMIN_CONNECT", "external_id": "1001"})),
    );
    insert(
        "i2",
        body(json!({"source": "GARMIN_CONNECT", "external_id": "1002"})),
    );
    // 2026-12-20 10:00:00 UTC is 1_797_760_800.
    let lift_start = 1_797_760_800_i64;
    engine
        .db
        .execute(
            "INSERT INTO strength_sessions (id, kind, started_at, ended_at, created_at)
             VALUES ('s1', 'finished', ?1, ?2, ?1)",
            rusqlite::params![lift_start + 60, lift_start + 3000],
        )
        .unwrap();
    engine
        .db
        .execute(
            "INSERT INTO strength_watch_press
                 (session_id, src, seq, at, meaning, activity, message, outcome, received_at)
             VALUES ('s1', 'w', 4, ?1, 'gap', NULL, '{}', 'lost', ?1)",
            [lift_start + 600],
        )
        .unwrap();
    let ride = |id: i64, gmt: &str| -> ListedActivity {
        serde_json::from_value(json!({
            "activityId": id,
            "startTimeGMT": gmt,
            "startTimeLocal": gmt,
            "elapsedDuration": 3600.0,
        }))
        .unwrap()
    };
    let listed = [
        ride(1001, "2026-12-20 10:00:00"),
        ride(1002, "2026-12-21 10:00:00"),
    ];

    let complete = completed_among(&engine.db, &listed).unwrap();

    assert_eq!(complete, HashSet::from([1002]));
}

/// Scenario: Garmin answers every download with a 503 for three passes, each
/// of which halts after five failures, then recovers.
///
/// Expected behaviour: a halted pass does not count against the rides it did
/// not get to try, so once Garmin recovers all five are stored and none is
/// recorded as given up.
#[test]
fn an_outage_that_halts_each_pass_does_not_give_up_the_rides_it_hit() {
    let garmin = Garmin::new();
    let ids: Vec<i64> = (1..=5).collect();
    garmin.lists("2026-09-25", "2026-10-25", &ids);
    let mut outage = garmin.server.mock(|when, then| {
        when.method(GET).path_matches("/download-service/");
        then.status(503);
    });
    let store = MemoryStore::with_backfill_done();

    for _ in 0..SKIPS_TO_GIVE_UP {
        let ended = run(&garmin, &store, day(2026, 10, 25), &never());
        assert_eq!(ended, Err(Halt::Unreachable));
    }

    assert!(
        !garmin.skipped_backoff().is_zero(),
        "the outage passes counted no retry backoff"
    );
    outage.delete();
    for id in &ids {
        garmin.serves(*id);
    }
    run(&garmin, &store, day(2026, 10, 25), &never()).unwrap();

    assert_eq!(store.ingested(), ids);
    assert!(read_skipped(&store).is_empty());
}

/// Scenario: the phone has no room for activity files for three passes, then
/// the athlete frees space.
///
/// Expected behaviour: each pass stops on the storage error without counting
/// against the ride or moving the watermark, so the ride is stored once there
/// is room, never given up.
#[test]
fn a_full_phone_stops_the_pass_and_gives_up_no_ride() {
    let garmin = Garmin::new();
    garmin.lists("2026-09-25", "2026-10-25", &[1]);
    garmin.serves(1);
    let store = MemoryStore::with_backfill_done();
    *store.fault.lock().unwrap() = Some(Fault::Full);

    for _ in 0..SKIPS_TO_GIVE_UP {
        let ended = run(&garmin, &store, day(2026, 10, 25), &never());
        assert_eq!(ended, Err(Halt::Unstorable));
    }
    assert!(read_skipped(&store).is_empty());
    assert_eq!(store.get(WATERMARK), None);

    *store.fault.lock().unwrap() = None;
    run(&garmin, &store, day(2026, 10, 25), &never()).unwrap();

    assert_eq!(store.ingested(), vec![1; SKIPS_TO_GIVE_UP as usize + 1]);
    assert!(read_skipped(&store).is_empty());
}

/// Scenario: a ride's file cannot be read, pass after pass.
///
/// Expected behaviour: the passes carry on, count against the ride and give it
/// up after the third, so one bad file never blocks the pull.
#[test]
fn an_unreadable_file_is_still_counted_and_given_up() {
    let garmin = Garmin::new();
    garmin.lists("2026-09-25", "2026-10-25", &[1]);
    garmin.serves(1);
    let store = MemoryStore::with_backfill_done();
    *store.fault.lock().unwrap() = Some(Fault::Unreadable);

    for _ in 0..=SKIPS_TO_GIVE_UP {
        run(&garmin, &store, day(2026, 10, 25), &never()).unwrap();
    }

    assert_eq!(store.ingested(), vec![1; SKIPS_TO_GIVE_UP as usize]);
    assert_eq!(read_skipped(&store).get(&1), Some(&SKIPS_TO_GIVE_UP));
}

/// Scenario: a pass holds the lane when another account's key is connected.
///
/// Expected behaviour: the stop answers that a pass was running and returns
/// only once the pass has let go of the lane, so the account row is written
/// before the old pass can write a checkpoint on it.
#[test]
fn a_stop_that_waits_returns_only_once_the_lane_is_free() {
    let _serial = crate::test_globals::serial_global_state();
    set_state(PullState::Idle);
    let held = Active::take().expect("the lane is free");
    let releaser = std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(300));
        drop(held);
    });

    let was_active = crate::runtime::block_on(stop_and_wait());

    assert!(was_active);
    assert!(
        !is_active(),
        "the lane was still held when the stop returned"
    );
    assert!(CANCEL.load(Ordering::SeqCst));
    releaser.join().unwrap();
    assert!(
        !crate::runtime::block_on(stop_and_wait()),
        "none was running"
    );
}

/// A pass thread that panics, or a thread the OS refuses, must not leave the
/// lane marked running or the state reading Running for the rest of the process.
#[test]
fn a_pass_that_panics_frees_the_lane_and_stops_reading_as_running() {
    let _serial = crate::test_globals::serial_global_state();
    set_state(PullState::Idle);

    let held = Active::take().expect("the lane is free");
    assert!(is_active());
    assert!(Active::take().is_err(), "a second pass is refused");
    drop(held);
    assert!(!is_active());

    set_state(PullState::Running);
    let unwound = std::panic::catch_unwind(|| {
        let _active = Active::take().expect("the lane is free");
        panic!("pass failed");
    });
    assert!(unwound.is_err());
    assert!(!is_active());
    assert_eq!(state(), PullState::Idle);

    set_state(PullState::Paused {
        until: Utc::now() + Duration::minutes(5),
    });
    drop(Active::take().expect("the lane is free"));
    assert_eq!(state(), PullState::Idle);

    set_state(PullState::Done);
    drop(Active::take().expect("the lane is free"));
    assert_eq!(state(), PullState::Done);
}

/// Scenario: a pass sleeps out a hold Garmin asked for, and the athlete asks
/// for a restore.
///
/// Expected behaviour: the sleeping pass gives up the writer claim, so the
/// restore is granted, yet the lane stays marked active so no second pass
/// starts and a retry is still refused. The pass takes the claim back once the
/// restore ends, and stops waiting for it when told to stop.
#[test]
fn a_pass_sleeping_out_a_hold_lets_a_restore_write() {
    use crate::net::writer::{FfiWriterHolder, claim};
    let _serial = crate::test_globals::serial_global_state();
    set_state(PullState::Idle);

    let mut held = Active::take().expect("the lane is free");
    set_state(PullState::Paused {
        until: Utc::now() + Duration::minutes(5),
    });
    held.release_claim();

    let restore = claim(FfiWriterHolder::RecordRestore).expect("a sleeping pass holds no claim");
    assert!(is_active(), "the lane stays held while the pass sleeps");
    assert!(Active::take().is_err(), "a second pass is refused");

    let stop = AtomicBool::new(false);
    let ended = std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(150));
        drop(restore);
    });
    assert!(crate::runtime::block_on(held.reclaim(&stop)));
    ended.join().unwrap();
    assert_eq!(
        crate::net::writer::holder(),
        Some(FfiWriterHolder::GarminPull)
    );

    held.release_claim();
    let other = claim(FfiWriterHolder::Import).expect("free");
    stop.store(true, Ordering::SeqCst);
    assert!(!crate::runtime::block_on(held.reclaim(&stop)));
    drop(other);
    drop(held);
    assert!(!is_active());
    set_state(PullState::Idle);
}

/// Scenario: a pass is walking activities and the athlete restores a backup.
///
/// Expected behaviour: the pass is told to stop at its next activity, the
/// restore waits for the claim and is granted it, and a restore asked while
/// another writer that is not the pass holds the claim is refused naming it.
#[test]
fn a_restore_stops_a_running_pass_and_waits_for_the_claim() {
    use crate::net::writer::{FfiWriterHolder, claim};
    let _serial = crate::test_globals::serial_global_state();
    set_state(PullState::Running);
    CANCEL.store(false, Ordering::SeqCst);

    let active = Active::take().expect("the lane is free");
    let pass = std::thread::spawn(move || {
        let _active = active;
        while !CANCEL.load(Ordering::SeqCst) {
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
    });
    let restore = crate::runtime::block_on(claim_for_restore(1)).expect("the pass yields");
    pass.join().unwrap();
    assert_eq!(
        crate::net::writer::holder(),
        Some(FfiWriterHolder::RecordRestore)
    );
    assert!(!is_active());
    drop(restore);

    let import = claim(FfiWriterHolder::Import).expect("free");
    let refused = crate::runtime::block_on(claim_for_restore(1)).unwrap_err();
    assert_eq!(refused, FfiWriterHolder::Import);
    drop(import);
    set_state(PullState::Idle);
}

/// Scenario: a pass is walking activities and the athlete starts an import.
///
/// Expected behaviour: the pass is told to stop at its next activity and the
/// import is granted the claim once it has, rather than refused.
#[test]
fn an_import_stops_a_running_pass_and_takes_the_claim() {
    use crate::net::writer::FfiWriterHolder;
    let _serial = crate::test_globals::serial_global_state();
    set_state(PullState::Running);
    CANCEL.store(false, Ordering::SeqCst);

    let active = Active::take().expect("the lane is free");
    let pass = std::thread::spawn(move || {
        let _active = active;
        while !CANCEL.load(Ordering::SeqCst) {
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
    });
    let import =
        crate::runtime::block_on(claim_for(FfiWriterHolder::Import, 1)).expect("the pass yields");
    pass.join().unwrap();
    assert_eq!(crate::net::writer::holder(), Some(FfiWriterHolder::Import));
    assert!(!is_active());
    drop(import);
    set_state(PullState::Idle);
}

const SUMMARIES_PATH: &str = "/usersummary-service/v2/dailysummaries";

impl Garmin {
    /// Daily summaries for `from` to `to`, holding one day with a resting
    /// heart rate.
    fn summarises<'a>(&'a self, from: &'a str, to: &'a str, on: &str) -> httpmock::Mock<'a> {
        self.summarises_days(from, to, &[on.to_string()])
    }

    /// Daily summaries for `from` to `to`, holding a day with a resting heart
    /// rate for each of `on`.
    fn summarises_days<'a>(
        &'a self,
        from: &'a str,
        to: &'a str,
        on: &[String],
    ) -> httpmock::Mock<'a> {
        let days: Vec<_> = on
            .iter()
            .map(|on| json!({"calendarDate": on, "heartRate": {"restingValue": 48}}))
            .collect();
        let body = json!({"data": days});
        self.server.mock(|when, then| {
            when.method(GET)
                .path(SUMMARIES_PATH)
                .query_param("startDate", from)
                .query_param("endDate", to);
            then.status(200).json_body(body);
        })
    }

    /// Every wellness path not arranged above answers with nothing. Created
    /// after the others, so it only answers what they do not.
    fn serves_no_wellness_else(&self) -> httpmock::Mock<'_> {
        self.server.mock(|when, then| {
            when.method(GET)
                .path_matches(r"^/(usersummary|hrv|sleep|weight|metrics)-service/");
            then.status(204);
        })
    }

    /// Every wellness path answers `status`.
    fn refuses_wellness(&self, status: u16) -> httpmock::Mock<'_> {
        self.server.mock(|when, then| {
            when.method(GET)
                .path_matches(r"^/(usersummary|hrv|sleep|weight|metrics)-service/");
            then.status(status);
        })
    }
}

/// Scenario: a library with no intervals.icu source is pulled twice, a day
/// apart.
///
/// Expected behaviour: each pass asks Garmin for the trailing week and one year
/// further back than the last, stores what it answers, and keeps where the year
/// reached, so the second pass goes on from the first one's cursor.
#[test]
fn a_pass_fills_the_trailing_week_and_one_more_year_from_its_cursor() {
    let garmin = Garmin::new();
    let first_week = garmin.summarises("2026-10-19", "2026-10-25", "2026-10-24");
    let first_year = garmin.summarises("2025-10-19", "2026-10-18", "2026-01-10");
    let second_week = garmin.summarises("2026-10-20", "2026-10-26", "2026-10-26");
    let second_year = garmin.summarises("2024-10-19", "2025-10-18", "2025-02-02");
    garmin.serves_no_wellness_else();
    garmin.lists_nothing_else();
    let store = MemoryStore::with_backfill_done();

    run(&garmin, &store, day(2026, 10, 25), &never()).unwrap();

    first_week.assert_calls(1);
    first_year.assert_calls(1);
    second_year.assert_calls(0);
    assert_eq!(store.vitals_dates(), ["2026-10-24", "2026-01-10"]);
    assert_eq!(store.get(WELLNESS_CURSOR).as_deref(), Some("2025-10-19"));

    run(&garmin, &store, day(2026, 10, 26), &never()).unwrap();

    second_week.assert_calls(1);
    second_year.assert_calls(1);
    first_year.assert_calls(1);
    assert_eq!(store.get(WELLNESS_CURSOR).as_deref(), Some("2024-10-19"));
    assert_eq!(store.get(WELLNESS_DONE), None);
}

/// Scenario: Garmin holds nothing for the two years before the trailing week.
///
/// Expected behaviour: the backfill ends after the second empty year, and a
/// later pass asks only for the trailing week.
#[test]
fn two_empty_years_end_the_wellness_backfill() {
    let garmin = Garmin::new();
    garmin.summarises("2026-10-19", "2026-10-25", "2026-10-24");
    let wellness = garmin.serves_no_wellness_else();
    garmin.lists_nothing_else();
    let store = MemoryStore::with_backfill_done();

    run(&garmin, &store, day(2026, 10, 25), &never()).unwrap();
    assert_eq!(
        store.get(WELLNESS_DONE),
        None,
        "one empty year is not the end"
    );
    run(&garmin, &store, day(2026, 10, 25), &never()).unwrap();
    assert!(store.get(WELLNESS_DONE).is_some());
    assert_eq!(store.get(WELLNESS_CURSOR).as_deref(), Some("2024-10-19"));

    let before = wellness.calls();
    run(&garmin, &store, day(2026, 10, 25), &never()).unwrap();

    // The trailing week's other four paths, and no year.
    assert_eq!(wellness.calls() - before, 4);
    assert_eq!(store.get(WELLNESS_CURSOR).as_deref(), Some("2024-10-19"));
}

/// Scenario: the oldest ride Garmin lists is seven months back.
///
/// Expected behaviour: the backfill year stops at that day and the backfill
/// ends there.
#[test]
fn the_wellness_backfill_ends_at_the_oldest_ride_day() {
    let garmin = Garmin::new();
    let clipped = garmin.summarises("2026-03-10", "2026-10-18", "2026-03-10");
    garmin.serves_no_wellness_else();
    garmin.lists_nothing_else();
    let store = MemoryStore::with_backfill_done();
    store.set_setting(FLOOR, "2026-03-10");

    run(&garmin, &store, day(2026, 10, 25), &never()).unwrap();

    clipped.assert_calls(1);
    assert!(store.get(WELLNESS_DONE).is_some());
    assert_eq!(store.get(WELLNESS_CURSOR).as_deref(), Some("2026-03-10"));
}

/// Scenario: Garmin refuses a wellness path with a 429 after the rides of the
/// pass are stored.
///
/// Expected behaviour: the pass pauses, the ride stays stored and the ride
/// watermark stays where the ride pull put it; the wellness cursor does not
/// move.
#[test]
fn a_429_on_a_wellness_path_leaves_the_ride_watermark_where_the_rides_put_it() {
    let garmin = Garmin::new();
    garmin.lists("2026-09-25", "2026-10-25", &[5]);
    garmin.serves(5);
    garmin.refuses_wellness(429);
    let store = MemoryStore::with_backfill_done();

    let paused = run(&garmin, &store, day(2026, 10, 25), &never());

    assert!(matches!(paused, Err(Halt::Paused { .. })), "{paused:?}");
    assert_eq!(store.ingested(), vec![5]);
    assert_eq!(store.get(WATERMARK).as_deref(), Some("2026-10-25"));
    assert_eq!(store.get(WELLNESS_CURSOR), None);
    assert!(store.vitals_dates().is_empty());
}

/// Scenario: Garmin refuses every wellness path for the key.
///
/// Expected behaviour: the ride pull ends as it would have without wellness,
/// and the wellness cursor does not move.
#[test]
fn a_refused_wellness_path_does_not_fail_the_ride_pull() {
    let garmin = Garmin::new();
    garmin.lists("2026-09-25", "2026-10-25", &[5]);
    garmin.serves(5);
    garmin.refuses_wellness(403);
    let store = MemoryStore::with_backfill_done();

    run(&garmin, &store, day(2026, 10, 25), &never()).unwrap();

    assert_eq!(store.ingested(), vec![5]);
    assert_eq!(store.get(WATERMARK).as_deref(), Some("2026-10-25"));
    assert_eq!(store.get(WELLNESS_CURSOR), None);
}

/// The `count` days after `start`, as Garmin dates them.
fn days_after(start: NaiveDate, count: i64) -> Vec<String> {
    (1..=count)
        .map(|n| (start + Duration::days(n)).format("%Y-%m-%d").to_string())
        .collect()
}

/// Scenario: a library's wellness is pulled on day D, and the next pass is
/// three weeks later, after the athlete has not opened the app.
///
/// Expected behaviour: the second pass asks from the newest day the first one
/// stored a figure for, so the fourteen days between the two passes are
/// stored, not skipped for good.
#[test]
fn a_gap_left_by_time_away_is_asked_for_on_the_next_pass() {
    let garmin = Garmin::new();
    garmin.summarises("2026-10-19", "2026-10-25", "2026-10-24");
    let away = garmin.summarises_days(
        "2026-10-24",
        "2026-11-15",
        &days_after(day(2026, 10, 25), 14),
    );
    garmin.serves_no_wellness_else();
    garmin.lists_nothing_else();
    let store = MemoryStore::with_backfill_done();

    run(&garmin, &store, day(2026, 10, 25), &never()).unwrap();
    run(&garmin, &store, day(2026, 11, 15), &never()).unwrap();

    away.assert_calls(1);
    let stored = store.vitals_dates();
    for date in days_after(day(2026, 10, 25), 14) {
        assert!(stored.contains(&date), "{date} was not stored: {stored:?}");
    }
}

/// Scenario: the wellness request of a pass three weeks after the last one
/// fails with a server error, and the request of the pass after it answers.
///
/// Expected behaviour: the failed pass does not move the watermark, so the
/// pass after it asks from the same day and stores the fourteen days in
/// between.
#[test]
fn a_failed_wellness_request_is_asked_for_again_on_the_next_pass() {
    let garmin = Garmin::new();
    garmin.summarises("2026-10-19", "2026-10-25", "2026-10-24");
    let failed = garmin.server.mock(|when, then| {
        when.method(GET)
            .path(SUMMARIES_PATH)
            .query_param("startDate", "2026-10-24")
            .query_param("endDate", "2026-11-15");
        then.status(500);
    });
    let recovered = garmin.summarises_days(
        "2026-10-24",
        "2026-11-24",
        &days_after(day(2026, 10, 25), 14),
    );
    garmin.serves_no_wellness_else();
    garmin.lists_nothing_else();
    let store = MemoryStore::with_backfill_done();

    run(&garmin, &store, day(2026, 10, 25), &never()).unwrap();
    run(&garmin, &store, day(2026, 11, 15), &never()).unwrap();
    assert!(failed.calls() > 0, "the failing request was never sent");
    run(&garmin, &store, day(2026, 11, 24), &never()).unwrap();

    recovered.assert_calls(1);
    let stored = store.vitals_dates();
    for date in days_after(day(2026, 10, 25), 14) {
        assert!(stored.contains(&date), "{date} was not stored: {stored:?}");
    }
}

/// Scenario: the watermark is two years back, as a library left unopened for
/// a long time would leave it.
///
/// Expected behaviour: the pass asks from a year back and no further, since
/// one request is capped at the span Garmin answers and a longer wait does not
/// make a longer ask.
#[test]
fn the_wellness_look_back_stops_at_a_year() {
    let garmin = Garmin::new();
    let capped = garmin.summarises("2025-10-25", "2026-10-25", "2026-10-24");
    garmin.serves_no_wellness_else();
    garmin.lists_nothing_else();
    let store = MemoryStore::with_backfill_done();
    store.set_setting(WELLNESS_WATERMARK, "2024-10-25");

    run(&garmin, &store, day(2026, 10, 25), &never()).unwrap();

    capped.assert_calls(1);
}

/// A listing of rides each with its start in UTC, as Garmin's
/// `YYYY-MM-DD HH:MM:SS`.
fn listing_started(rides: &[(i64, &str)]) -> serde_json::Value {
    json!(
        rides
            .iter()
            .map(|(id, gmt)| json!({
                "activityId": id,
                "startTimeLocal": gmt,
                "startTimeGMT": gmt,
                "activityType": {"typeKey": "cycling"}
            }))
            .collect::<Vec<_>>()
    )
}

fn at(text: &str) -> DateTime<Utc> {
    DateTime::parse_from_rfc3339(text)
        .unwrap()
        .with_timezone(&Utc)
}

/// Where a Garmin hold outlives the process, as the settings row keeps it.
#[derive(Default)]
struct MemoryHold(Mutex<Option<DateTime<Utc>>>);

impl crate::net::governor::GarminHoldStore for MemoryHold {
    fn load(&self) -> Option<DateTime<Utc>> {
        *self.0.lock().unwrap()
    }

    fn save(&self, until: DateTime<Utc>) {
        *self.0.lock().unwrap() = Some(until);
    }
}

/// Scenario: Garmin refuses a background check with a 429 asking for an hour,
/// and the process ends. The next check runs in a new process, inside the hour.
///
/// Expected behaviour: the refusal's end is kept where the next process reads
/// it, and that process's check sends Garmin nothing at all, not even the token
/// exchange, and ends paused until the same instant.
#[test]
fn a_hold_an_earlier_process_wrote_stops_the_next_check_sending_anything() {
    let hold = Arc::new(MemoryHold::default());
    let earlier = Garmin::new();
    earlier.server.mock(|when, then| {
        when.method(GET).path(LIST_PATH);
        then.status(429).header("retry-after", "3600");
    });
    let earlier_client = earlier.client_on(
        Governor::new(1000, Box::new(NoopPolicy))
            .with_garmin_gap(std::time::Duration::ZERO)
            .without_backoff_waits()
            .with_garmin_hold(hold.clone()),
    );
    let before = Utc::now();
    let refused = crate::runtime::block_on(light_check(
        &earlier_client,
        &MemoryStore::default(),
        before,
        before.date_naive(),
        None,
        &never(),
        Trigger::Background,
    ));
    let Err(Halt::Paused { until }) = refused else {
        panic!("{refused:?}");
    };
    assert!(until - before >= Duration::minutes(59), "{until}");
    assert_eq!(*hold.0.lock().unwrap(), Some(until));

    let later = MockServer::start();
    let exchange = later.mock(|when, then| {
        when.method(POST).path(TOKEN_PATH);
        then.status(200).body(token());
    });
    let anything = later.mock(|when, then| {
        when.method(GET);
        then.status(200).json_body(json!([]));
    });
    let later_client = GarminClient::with_governor(
        later.base_url(),
        "pasted-key",
        Arc::new(
            Governor::new(1000, Box::new(NoopPolicy))
                .with_garmin_gap(std::time::Duration::ZERO)
                .without_backoff_waits()
                .with_garmin_hold(hold),
        ),
    );
    let store = MemoryStore::default();
    let again = crate::runtime::block_on(light_check(
        &later_client,
        &store,
        Utc::now(),
        Utc::now().date_naive(),
        None,
        &never(),
        Trigger::Background,
    ));

    assert_eq!(again, Err(Halt::Paused { until }));
    exchange.assert_calls(0);
    anything.assert_calls(0);
    assert!(store.ingested().is_empty());
}

/// Scenario: a background check lists today and Garmin answers the listing
/// with a 429 asking for ten minutes. The client holds a token an earlier
/// process exchanged.
///
/// Expected behaviour: one row is written, ended refused, naming the status,
/// the list request, the six hundred seconds Garmin asked for, the hold it
/// set and the single request sent with the token reused.
#[test]
fn a_refused_check_leaves_one_row_naming_the_request_and_the_retry_after() {
    let garmin = Garmin::new();
    garmin.server.mock(|when, then| {
        when.method(GET).path(LIST_PATH);
        then.status(429).header("retry-after", "600");
    });
    let client = garmin.client();
    assert!(client.adopt_token(&token()));
    let store = MemoryStore::default();
    let now = Utc::now();

    let end = crate::runtime::block_on(light_check(
        &client,
        &store,
        now,
        now.date_naive(),
        None,
        &never(),
        Trigger::Background,
    ));

    let Err(Halt::Paused { until }) = end else {
        panic!("{end:?}");
    };
    let checks = store.checks.lock().unwrap();
    assert_eq!(checks.len(), 1);
    let row = &checks[0];
    assert_eq!(row.outcome, CheckOutcome::Refused);
    assert_eq!(row.trigger, Trigger::Background);
    assert_eq!(row.started_at, now);
    assert_eq!(row.requests, 1);
    assert_eq!(row.token, Some(TokenUse::Reused));
    assert_eq!(
        row.refusal,
        Some(Refusal {
            status: 429,
            request: RequestKind::List,
            retry_after_secs: Some(600),
        })
    );
    assert_eq!(row.hold_until, Some(until));
    assert_eq!((row.listed, row.new, row.posted), (0, 0, 0));
}

/// Scenario: an earlier process stored a Garmin hold that is still running,
/// and the next check starts inside it.
///
/// Expected behaviour: one row is written, ended held, with no request sent,
/// no token use and no refusal, and the hold's end.
#[test]
fn a_check_inside_a_stored_hold_leaves_a_held_row_with_no_requests() {
    let hold = Arc::new(MemoryHold::default());
    let until = Utc::now() + Duration::minutes(30);
    *hold.0.lock().unwrap() = Some(until);
    let garmin = Garmin::new();
    let client = garmin.client_on(
        Governor::new(1000, Box::new(NoopPolicy))
            .with_garmin_gap(std::time::Duration::ZERO)
            .without_backoff_waits()
            .with_garmin_hold(hold),
    );
    let store = MemoryStore::default();
    let now = Utc::now();

    let end = crate::runtime::block_on(light_check(
        &client,
        &store,
        now,
        now.date_naive(),
        None,
        &never(),
        Trigger::Background,
    ));

    assert_eq!(end, Err(Halt::Paused { until }));
    let checks = store.checks.lock().unwrap();
    assert_eq!(checks.len(), 1);
    assert_eq!(checks[0].outcome, CheckOutcome::Held);
    assert_eq!(checks[0].requests, 0);
    assert_eq!(checks[0].token, None);
    assert_eq!(checks[0].refusal, None);
    assert_eq!(checks[0].hold_until, Some(until));
}

/// Scenario: a check at midday lists one ride that ended at six that morning,
/// and one the library already holds.
///
/// Expected behaviour: the row says two listed, one new, one posted, and the
/// smallest and largest delay are the six hours between the ride's end and
/// the clock handed in.
#[test]
fn a_check_that_posts_a_ride_records_the_delay_from_its_end() {
    let garmin = Garmin::new();
    garmin.server.mock(|when, then| {
        when.method(GET).path(LIST_PATH);
        then.status(200).json_body(listing_started(&[
            (1, "2026-10-25 06:00:00"),
            (2, "2026-10-25 05:00:00"),
        ]));
    });
    garmin.serves(1);
    let store = MemoryStore::default();
    store.held.lock().unwrap().insert(2);

    crate::runtime::block_on(light_check(
        &garmin.client(),
        &store,
        at("2026-10-25T12:00:00Z"),
        day(2026, 10, 25),
        None,
        &never(),
        Trigger::Background,
    ))
    .unwrap();

    let checks = store.checks.lock().unwrap();
    assert_eq!(checks.len(), 1);
    let row = &checks[0];
    assert_eq!(row.outcome, CheckOutcome::Checked);
    assert_eq!(row.token, Some(TokenUse::Exchanged));
    assert_eq!((row.listed, row.new, row.posted), (2, 1, 1));
    assert_eq!(row.fastest_post_secs, Some(6 * 3600));
    assert_eq!(row.slowest_post_secs, Some(6 * 3600));
}

/// Scenario: the process sleeps through a hold, and the wall clock passes its end while the wait's
/// one step is in flight.
///
/// Expected behaviour: the wait ends after that step, not after the hold's full length counted
/// down from when it began.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_hold_ends_on_the_wall_clock_once_the_process_sleeps_through_it() {
    let _serial = crate::test_globals::serial_global_state();
    let until = at("2026-12-23T09:00:00Z");
    let reads = std::cell::Cell::new(0);
    let clock = || {
        let read = reads.get();
        reads.set(read + 1);
        if read == 0 {
            at("2026-12-23T03:00:00Z")
        } else {
            at("2026-12-23T09:30:00Z")
        }
    };

    let waited = crate::runtime::block_on(wait_out(until, &never(), clock));

    assert!(waited);
    assert_eq!(
        crate::test_globals::recorded_pause(),
        std::time::Duration::from_secs(30)
    );
}

/// Scenario: the athlete opens the app after a hold has lapsed, while the paused pass is still
/// waiting out its step.
///
/// Expected behaviour: the foreground start wakes that pass rather than answering Busy.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_foreground_start_wakes_a_pass_whose_hold_has_lapsed() {
    let _serial = crate::test_globals::serial_global_state();
    set_state(PullState::Paused {
        until: Utc::now() - Duration::minutes(1),
    });
    RESUME_NOW.store(false, Ordering::SeqCst);
    let pass = Active::take().expect("the lane is free");

    let started = start(0);

    assert_eq!(started, Ok(()));
    assert!(RESUME_NOW.swap(false, Ordering::SeqCst));
    drop(pass);
    set_state(PullState::Idle);
}

/// Scenario: the athlete pauses the pull, then a webhook, a sync or a light
/// check makes a start.
///
/// Expected behaviour: each answers paused and takes nothing, the checkpoints
/// stay, and a resume lifts the pause so a start is no longer refused for it.
#[test]
fn a_paused_pull_refuses_every_start_until_resumed() {
    let _serial = crate::test_globals::serial_global_state();
    set_state(PullState::Idle);
    let dir = tempfile::TempDir::new().unwrap();
    let path = dir.path().join("pull.db").to_str().unwrap().to_string();
    let writer = rusqlite::Connection::open(&path).unwrap();
    writer
        .pragma_update_and_check(None, "journal_mode", "WAL", |_| Ok(()))
        .unwrap();
    writer
        .execute(
            "CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT, updated_at INTEGER)",
            [],
        )
        .unwrap();
    crate::persistence::read_pool::bind(&path);

    pause(&writer);

    assert_eq!(start(0), Err(Refused::Paused));
    assert_eq!(pull_now(0), Err(Refused::Paused));
    assert_eq!(start_light(0), Err(Refused::Paused));
    assert_eq!(pull_for_webhook(0, "1"), false);
    assert!(!is_active());

    let resumed = resume(&writer, 0);
    assert_ne!(resumed, Err(Refused::Paused));
    assert!(!paused_on(&writer));
    crate::persistence::read_pool::close();
    set_state(PullState::Idle);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_hold_wait_sleeps_at_most_one_step_and_is_done_once_until_passes() {
    let until = at("2026-12-23T09:00:00Z");
    let cases = [
        ("2026-12-23T03:00:00Z", Some(WAIT_STEP)),
        (
            "2026-12-23T08:59:50Z",
            Some(std::time::Duration::from_secs(10)),
        ),
        ("2026-12-23T09:00:00Z", None),
        ("2026-12-23T09:30:00Z", None),
    ];
    for (now, expected) in cases {
        assert_eq!(next_sleep(until, at(now)), expected, "at {now}");
    }
}

/// Scenario: an athlete with intervals.icu history connects Garmin. The first
/// key is refused, a replacement is pasted, the pass runs again, Garmin is
/// removed, and the library is backed up and restored on a new install.
///
/// Expected behaviour: after each step the library holds the same activities
/// with one holder each, the shared day's rides are all kept, and the
/// threshold figures in force carry their source: Garmin's figures read after
/// intervals.icu's while connected, and are gone after removal and after the
/// restore.
mod connect_remove_restore {
    use super::*;
    use crate::fit::synthetic::{Thresholds, outdoor_ride};
    use crate::net::garmin::pull::InstallStore;
    use crate::persistence::fitness::sport_settings::{
        ThresholdField, ThresholdSource, thresholds_for,
    };
    use crate::persistence::library_export::{
        LibraryExportForm, LibraryExportOptions, write_library_export,
    };
    use crate::persistence::library_sources::{FfiSourceKind, FfiSourceScheme};
    use crate::persistence::ride_sources::holders_by_ride;
    use crate::persistence::{PersistentEngine, archive_import};
    use crate::test_globals::{init_global_engine, serial_global_state};
    use std::collections::BTreeMap;

    const ATHLETE: &str = "i-story";
    const GARMIN_RIDE: i64 = 7001;
    /// 2026-03-14 09:00 local on the wall clock the synthetic ride uses.
    const SHARED_DAY_RIDE: i64 = 1_773_471_600;
    const ICU_FTP: f64 = 250.0;
    const GARMIN_FTP: u16 = 281;

    fn icu_body(id: &str, sport: &str, start: i64) -> String {
        json!({
            "id": id,
            "type": sport,
            "name": format!("{sport} {id}"),
            "start_date_local": chrono::DateTime::from_timestamp(start, 0)
                .unwrap()
                .format("%Y-%m-%dT%H:%M:%S")
                .to_string(),
            "distance": 20_000.0,
            "moving_time": 3_600,
            "elapsed_time": 3_700,
            "icu_training_load": 50,
        })
        .to_string()
    }

    fn intervals_library(engine: &mut PersistentEngine) {
        engine.sign_in_for_test(ATHLETE).expect("the owner");
        let now = Utc::now().timestamp();
        crate::persistence::library_sources::add(
            &engine.db,
            FfiSourceKind::Intervals,
            Some(FfiSourceScheme::ApiKey),
            Some(ATHLETE),
            now,
        )
        .expect("the intervals.icu source");
        crate::persistence::library_sources::add(
            &engine.db,
            FfiSourceKind::Garmin,
            Some(FfiSourceScheme::PersonalKey),
            None,
            now,
        )
        .expect("the Garmin source");
        // One ride a week before, and one on the day Garmin's ride is on.
        for (id, sport, start) in [
            ("i1", "Ride", SHARED_DAY_RIDE - 4 * 86_400),
            ("i2", "Run", SHARED_DAY_RIDE + 9 * 3_600),
        ] {
            let raw = icu_body(id, sport, start);
            engine
                .store_synced_activity_bodies(
                    ATHLETE,
                    &[(id.to_string(), start, raw.clone())],
                    &[id.to_string()],
                    vec![crate::net::intervals::metrics_from_body(&raw, start, id).unwrap()],
                )
                .unwrap();
        }
        engine
            .set_sport_settings(r#"[{"types":["Ride"],"ftp":250,"max_hr":188}]"#)
            .unwrap();
        engine
            .set_athlete_profile(&format!(
                r#"{{"id":"{ATHLETE}","name":"Story Rider","weight":61.5}}"#
            ))
            .unwrap();
    }

    fn garmin_original() -> Vec<u8> {
        let mut ride = outdoor_ride();
        ride.thresholds = Some(Thresholds {
            ftp: Some(GARMIN_FTP),
            max_hr: Some(193),
            weight_kg: Some(70.0),
            ..Default::default()
        });
        ride.to_fit()
    }

    fn garmin_serving_the_ride(key_accepted: bool) -> Garmin {
        let server = MockServer::start();
        if key_accepted {
            let token = token();
            server.mock(|when, then| {
                when.method(POST).path(TOKEN_PATH);
                then.status(200).body(&token);
            });
        } else {
            server.mock(|when, then| {
                when.method(POST).path(TOKEN_PATH);
                then.status(401);
            });
        }
        let garmin = Garmin {
            fake: FakeGarmin { server },
            governor: Mutex::new(None),
        };
        garmin.lists_history(&[(GARMIN_RIDE, "2026-03-14")]);
        let listed = json!([{
            "activityId": GARMIN_RIDE,
            "startTimeLocal": "2026-03-14 09:00:00",
            "startTimeGMT": "2026-03-14 07:00:00",
            "activityType": {"typeKey": "cycling"}
        }]);
        garmin.server.mock(|when, then| {
            when.method(GET).path(LIST_PATH);
            then.status(200).json_body(listed);
        });
        let fit = zip_of(&garmin_original());
        garmin.server.mock(|when, then| {
            when.method(GET)
                .path(format!("/download-service/files/activity/{GARMIN_RIDE}"));
            then.status(200).body(fit);
        });
        garmin
    }

    /// What one step leaves: every activity with the kinds that hold it, and
    /// the Ride thresholds in force on the shared day with their sources.
    #[derive(Debug, PartialEq)]
    struct Shape {
        holders: BTreeMap<String, Vec<(String, bool)>>,
        ftp: Option<(f64, ThresholdSource)>,
        max_hr: Option<(f64, ThresholdSource)>,
        weight_kg: Option<(f64, ThresholdSource)>,
        garmin_figures: usize,
        shared_day_activities: i64,
    }

    fn shape(conn: &rusqlite::Connection) -> Shape {
        let mut holders: BTreeMap<String, Vec<(String, bool)>> = conn
            .prepare("SELECT activity_id FROM activity_metrics")
            .unwrap()
            .query_map([], |row| row.get::<_, String>(0))
            .unwrap()
            .map(|id| (id.unwrap(), Vec::new()))
            .collect();
        for (id, held) in holders_by_ride(conn).unwrap() {
            if let Some(entry) = holders.get_mut(&id) {
                *entry = held
                    .iter()
                    .map(|h| (h.kind.as_str().to_string(), h.connected))
                    .collect();
            }
        }
        let thresholds = thresholds_for(conn, "Ride", SHARED_DAY_RIDE);
        let pair = |s: Option<crate::persistence::fitness::sport_settings::Sourced>| {
            s.map(|s| (s.value, s.source))
        };
        let garmin_figures = crate::persistence::fitness::sport_settings::source_figures(
            conn,
            "Ride",
            ThresholdField::Ftp,
            SHARED_DAY_RIDE,
        )
        .iter()
        .filter(|f| f.source == ThresholdSource::Connector(FfiSourceKind::Garmin))
        .count();
        Shape {
            holders,
            ftp: pair(thresholds.ftp),
            max_hr: pair(thresholds.max_hr),
            weight_kg: pair(thresholds.weight_kg),
            garmin_figures,
            shared_day_activities: conn
                .query_row(
                    "SELECT count(*) FROM activity_metrics
                     WHERE date(date, 'unixepoch') = '2026-03-14'",
                    [],
                    |row| row.get(0),
                )
                .unwrap(),
        }
    }

    fn library_shape() -> Shape {
        crate::persistence::with_persistent_engine(|engine| shape(&engine.db)).expect("engine")
    }

    #[test]
    fn connecting_replacing_a_key_removing_and_restoring_keeps_one_row_each() {
        let _guard = serial_global_state();
        let tmp = init_global_engine("story.db");
        crate::persistence::with_persistent_engine(intervals_library).expect("engine");
        let install = crate::persistence::engine_install();
        let store = InstallStore(install);
        let today = day(2026, 3, 15);
        let before = library_shape();
        assert_eq!(before.holders.len(), 2, "{before:?}");
        assert_eq!(before.ftp.map(|f| f.0), Some(ICU_FTP));

        // The key pasted first is refused: nothing arrives, nothing moves.
        let refused = garmin_serving_the_ride(false);
        let ended = crate::runtime::block_on(run_pass(&refused.client(), &store, today, &never()));
        assert_eq!(ended, Err(Halt::KeyRejected));
        assert_eq!(library_shape(), before);
        assert_eq!(store.setting(CURSOR), None);

        // The replacement key brings the ride in, beside the intervals.icu ones.
        let garmin = garmin_serving_the_ride(true);
        crate::runtime::block_on(run_pass(&garmin.client(), &store, today, &never())).unwrap();
        let connected = library_shape();
        let garmin_key = crate::persistence::origin::garmin_source_key(GARMIN_RIDE);
        assert_eq!(connected.holders.len(), 3, "{connected:?}");
        assert_eq!(
            connected.holders[&garmin_key],
            vec![("garmin".to_string(), true)]
        );
        assert_eq!(connected.shared_day_activities, 2, "{connected:?}");
        assert_eq!(connected.garmin_figures, 1, "{connected:?}");
        assert_eq!(connected.ftp.map(|f| f.0), Some(ICU_FTP));
        assert_eq!(connected.weight_kg.map(|f| f.0), Some(61.5));

        // A second pass over the same history adds nothing.
        crate::runtime::block_on(run_pass(&garmin.client(), &store, today, &never())).unwrap();
        assert_eq!(library_shape(), connected);

        // Removing Garmin keeps its ride and takes its figures.
        let removal = crate::persistence::with_persistent_engine(|engine| {
            crate::persistence::library_sources::remove_source(
                &engine.db,
                FfiSourceKind::Garmin,
                Utc::now().timestamp(),
            )
            .unwrap()
        })
        .expect("engine");
        assert!(removal.removed);
        let removed = library_shape();
        assert_eq!(removed.holders.keys().count(), 3, "{removed:?}");
        assert_eq!(
            removed.holders[&garmin_key],
            vec![("garmin".to_string(), false)]
        );
        assert_eq!(removed.garmin_figures, 0, "{removed:?}");
        assert_eq!(removed.ftp.map(|f| f.0), Some(ICU_FTP));

        // The backup restored on a new install gives the same library.
        let archive = tmp.path().join("library.zip");
        crate::persistence::with_persistent_engine(|engine| {
            write_library_export(
                &engine.db,
                archive.to_str().unwrap(),
                LibraryExportOptions {
                    since: None,
                    until: None,
                    form: LibraryExportForm::Decrypted,
                },
                None,
                &crate::persistence::export::BulkExportProgress::default(),
            )
            .unwrap();
        })
        .expect("engine");
        let restored_path = tmp.path().join("restored.db");
        let mut restored = PersistentEngine::new(restored_path.to_str().unwrap()).unwrap();
        let prepared = archive_import::prepare(&archive, archive_import::ArchiveKey::None).unwrap();
        restored
            .restore_record_payload(prepared.record.as_ref().expect("a record").payload.clone())
            .unwrap();
        let rides = archive_import::import_rides(&restored.db, &archive, &prepared, &mut |n, _| {
            panic!("{n} holds no rows")
        })
        .unwrap();
        assert_eq!(rides.refused, 0);
        drop(restored);
        let restored = PersistentEngine::new(restored_path.to_str().unwrap()).unwrap();
        assert_eq!(shape(&restored.db), removed);
    }
}

/// Scenario: a window lists one ride with a file and one activity typed in on
/// Garmin, and the next pass lists both again.
///
/// Expected behaviour: the typed activity is stored from its list record and no
/// original is requested for it, it is settled and announced with the ride, and
/// the next pass stores nothing but asks to follow both held activities.
#[test]
fn a_typed_activity_is_stored_from_the_listing_without_a_download() {
    let garmin = Garmin::new();
    let listing = json!([
        {
            "activityId": 1,
            "activityName": "Lake loop",
            "startTimeLocal": "2026-10-20 07:00:00",
            "startTimeGMT": "2026-10-20 05:00:00",
            "activityType": {"typeKey": "cycling"}
        },
        {
            "activityId": 2,
            "activityName": "Leg day",
            "startTimeLocal": "2026-10-20 18:00:00",
            "startTimeGMT": "2026-10-20 16:00:00",
            "activityType": {"typeKey": "strength_training"},
            "manualActivity": true
        }
    ]);
    for end in ["2026-10-25", "2026-10-26"] {
        garmin.server.mock(|when, then| {
            when.method(GET)
                .path(LIST_PATH)
                .query_param("startDate", "2026-09-25")
                .query_param("endDate", end);
            then.status(200).json_body(listing.clone());
        });
    }
    let ride = garmin.serves(1);
    let typed_file = garmin.serves(2);
    let store = MemoryStore::with_backfill_done();

    run(&garmin, &store, day(2026, 10, 25), &never()).unwrap();

    assert_eq!(store.ingested(), vec![1]);
    assert_eq!(*store.typed.lock().unwrap(), vec![2]);
    typed_file.assert_calls(0);
    ride.assert_calls(1);
    assert_eq!(
        store.finished(),
        vec![vec!["src-garmin-1".to_string(), "src-garmin-2".to_string()]]
    );

    run(&garmin, &store, day(2026, 10, 26), &never()).unwrap();
    assert_eq!(store.typed.lock().unwrap().len(), 1, "stored once");
    assert_eq!(*store.followed.lock().unwrap(), vec![1, 2]);
}

fn hrv_only(date: &str, hrv: f64) -> GarminDay {
    GarminDay {
        date: date.to_string(),
        resting_hr: None,
        hrv: Some(hrv),
        sleep_secs: None,
        sleep_score: None,
        weight_kg: None,
        body_fat: None,
        vo2max: None,
        steps: None,
        answer: serde_json::Map::new(),
    }
}

/// Scenario: the install's store takes a day holding only an HRV, then the same
/// day again, then a finished window of stored rides.
///
/// Expected behaviour: the app is told of the wellness once for the day that
/// changed and not for the repeat, and of the activities once for the window.
#[test]
fn the_install_store_tells_the_app_what_a_pull_stored() {
    use crate::observer::{flush, recorder::Recorder, set_observer};
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("garmin_pull_announces.db");
    let store = InstallStore(crate::persistence::engine_install());
    let recorder = Recorder::new();
    set_observer(Some(recorder.clone()));
    flush();
    let heard = |name: &str| {
        recorder
            .events()
            .iter()
            .filter(|e| e.starts_with(name))
            .count()
    };

    assert!(store.store_vitals(&[hrv_only("2026-10-20", 61.0)]));
    flush();
    assert_eq!(
        heard("body_stored"),
        1,
        "a new day tells the wellness screens"
    );

    assert!(store.store_vitals(&[hrv_only("2026-10-20", 61.0)]));
    flush();
    assert_eq!(heard("body_stored"), 1, "the same day again tells nobody");

    store.finish(&["garmin:1".to_string()]);
    flush();
    assert_eq!(
        heard("activities_stored"),
        1,
        "a window that stored rides tells the feed"
    );
    set_observer(None);
}

/// Scenario: the wellness answers of the first pass hold no figure at all, and
/// the next pass comes thirty days later.
///
/// Expected behaviour: the first pass still leaves a watermark at the first day
/// it asked, so the second asks from there and stores the days between, not only
/// its own trailing week.
#[test]
fn a_first_week_with_no_figures_does_not_leave_a_hole() {
    let garmin = Garmin::new();
    let covering = garmin.summarises_days(
        "2026-10-19",
        "2026-11-24",
        &days_after(day(2026, 10, 25), 10),
    );
    garmin.serves_no_wellness_else();
    garmin.lists_nothing_else();
    let store = MemoryStore::with_backfill_done();

    run(&garmin, &store, day(2026, 10, 25), &never()).unwrap();
    assert_eq!(store.get(WELLNESS_WATERMARK).as_deref(), Some("2026-10-19"));
    run(&garmin, &store, day(2026, 11, 24), &never()).unwrap();

    covering.assert_calls(1);
    let stored = store.vitals_dates();
    for date in days_after(day(2026, 10, 25), 10) {
        assert!(stored.contains(&date), "{date} was not stored: {stored:?}");
    }
}

/// Scenario: windows whose rides join or rename activities the library already
/// holds, and one that changes nothing.
///
/// Expected behaviour: each window that changed a held row tells the feed once,
/// and the window that changed nothing tells nobody.
#[test]
fn a_join_or_a_followed_rename_tells_the_feed_and_a_quiet_window_does_not() {
    // (joined original, held already, rows a following changes, expects a call)
    for (joined, held, renamed, expects) in [
        (true, false, 0, true),
        (false, true, 1, true),
        (false, true, 0, false),
    ] {
        let garmin = Garmin::new();
        garmin.lists("2026-09-25", "2026-10-25", &[1]);
        garmin.serves(1);
        let store = MemoryStore::with_backfill_done();
        if joined {
            store.joins.lock().unwrap().insert(1);
        }
        if held {
            store.held.lock().unwrap().insert(1);
        }
        *store.renamed.lock().unwrap() = renamed;

        run(&garmin, &store, day(2026, 10, 25), &never()).unwrap();

        let told = store
            .calls
            .lock()
            .unwrap()
            .iter()
            .filter(|call| *call == "changed")
            .count();
        assert_eq!(
            told,
            usize::from(expects),
            "joined {joined}, held {held}, renamed {renamed}"
        );
        assert!(
            !store.calls.lock().unwrap().contains(&"finish".to_string()),
            "nothing was stored"
        );
    }
}

/// Scenario: Garmin lists two activities and the first has an activity type
/// with no `typeKey`.
///
/// Expected behaviour: the unreadable entry is skipped, the second is stored,
/// and the pass does not end as Garmin unreachable.
#[test]
fn one_unreadable_list_entry_does_not_fail_the_page() {
    let garmin = Garmin::new();
    garmin.server.mock(|when, then| {
        when.method(GET)
            .path(LIST_PATH)
            .query_param("startDate", "2026-09-25")
            .query_param("endDate", "2026-10-25");
        then.status(200).json_body(json!([
            {"activityId": 1, "activityType": {"parentTypeId": 17}},
            {
                "activityId": 2,
                "startTimeLocal": "2026-10-20 07:00:00",
                "startTimeGMT": "2026-10-20 05:00:00",
                "activityType": {"typeKey": "cycling"}
            }
        ]));
    });
    garmin.serves(2);
    let store = MemoryStore::with_backfill_done();

    let end = run(&garmin, &store, day(2026, 10, 25), &never());

    assert_eq!(end, Ok(()));
    assert_eq!(store.ingested(), vec![2]);
}

/// Scenario: the max-metrics wellness request answers 500 for ever while the
/// daily summaries answer.
///
/// Expected behaviour: the resting heart rate days are stored, and the
/// watermark stays unset, since the VO2max days are still owed.
#[test]
fn one_failing_wellness_kind_keeps_the_others() {
    let garmin = Garmin::new();
    garmin.summarises("2026-10-19", "2026-10-25", "2026-10-24");
    garmin.server.mock(|when, then| {
        when.method(GET).path_matches(r"^/metrics-service/");
        then.status(500);
    });
    garmin.serves_no_wellness_else();
    garmin.lists_nothing_else();
    let store = MemoryStore::with_backfill_done();

    run(&garmin, &store, day(2026, 10, 25), &never()).unwrap();

    assert!(store.vitals_dates().contains(&"2026-10-24".to_string()));
    assert_eq!(
        store.get(WELLNESS_WATERMARK),
        None,
        "the owed days stay owed"
    );
}

/// Scenario: a pull's run passed over rides the library already held.
///
/// Expected behaviour: the run's record counts each as skipped, once, and
/// says how many rides are still owed to a later pass.
#[test]
fn held_rides_count_as_skipped_on_the_pulls_run() {
    use crate::persistence::PersistentEngine;
    use crate::persistence::job_runs::{BackgroundJob, job_run_history_of, job_run_items};
    let engine = PersistentEngine::in_memory().unwrap();
    let progress = Progress {
        stored: 0,
        reached: None,
        backfill_done: false,
        given_up: 0,
    };
    record_pull_run(
        &engine.db,
        &PullRun {
            started_at: 1_000,
            before: progress.clone(),
            after: progress,
            end: Ok(()),
            stored_keys: Vec::new(),
            given_up: Vec::new(),
            held: vec![11, 12, 12, 13],
            left: 2,
        },
    );
    let entry = job_run_history_of(&engine.db, BackgroundJob::GarminPull, 1)
        .unwrap()
        .remove(0);
    assert_eq!(entry.left, Some(2));
    let items = job_run_items(&engine.db, entry.id.0).unwrap().unwrap();
    assert_eq!(items.skipped, 3);
}

/// Scenario: a full pass lists a ride the library already holds complete.
///
/// Expected behaviour: the ride is noted for the run's skipped count.
#[test]
fn a_full_pass_notes_the_rides_it_found_held() {
    let garmin = Garmin::new();
    garmin.lists("2026-09-25", "2026-10-25", &[7_000_001]);
    let store = MemoryStore::with_backfill_done();
    store.held.lock().unwrap().insert(7_000_001);

    run(&garmin, &store, day(2026, 10, 25), &never()).unwrap();

    assert!(HELD_THIS_RUN.lock_recover().contains(&7_000_001));
}

/// Scenario: Garmin holds no original for one ride and its file for another
/// does not decode.
///
/// Expected behaviour: each ride keeps the cause that passed it over, so the
/// error list can tell "not on Garmin" from "would not read".
#[test]
fn a_ride_passed_over_keeps_the_cause_that_passed_it_over() {
    let garmin = Garmin::new();
    garmin.lists("2026-09-25", "2026-10-25", &[1]);
    let absent = refuses_download(&garmin, 1);
    let store = MemoryStore::with_backfill_done();

    run(&garmin, &store, day(2026, 10, 25), &never()).unwrap();
    absent.assert();
    assert_eq!(
        store.causes.lock().unwrap().get(&1),
        Some(&FfiJobFailureReason::NotFound)
    );

    let garmin = Garmin::new();
    garmin.lists("2026-09-25", "2026-10-25", &[2]);
    garmin.serves(2);
    let store = MemoryStore::with_backfill_done();
    *store.fault.lock().unwrap() = Some(Fault::Unreadable);
    run(&garmin, &store, day(2026, 10, 25), &never()).unwrap();
    assert_eq!(
        store.causes.lock().unwrap().get(&2),
        Some(&FfiJobFailureReason::UnreadableFile)
    );
}
