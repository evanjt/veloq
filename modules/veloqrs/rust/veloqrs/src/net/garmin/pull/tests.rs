use super::*;
use crate::net::garmin::checks::RequestKind;
use crate::net::garmin::wellness::GarminDay;
use crate::net::governor::{Governor, NoopPolicy};
use crate::{FfiGarminHalt, FfiGarminPullPhase};
use base64::Engine;
use httpmock::prelude::*;
use serde_json::json;
use std::collections::HashMap;
use std::io::Write;
use std::sync::Arc;

const TOKEN_PATH: &str = "/personalapitoken-service/personal-api/personal-api-key/token";
const LIST_PATH: &str = "/activitylist-service/activities/search/activities";

fn day(y: i32, m: u32, d: u32) -> NaiveDate {
    NaiveDate::from_ymd_opt(y, m, d).unwrap()
}

fn token() -> String {
    let b64 = |v: serde_json::Value| {
        base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(v.to_string())
    };
    let exp = (Utc::now() + Duration::hours(24)).timestamp();
    format!(
        "{}.{}.sig",
        b64(json!({"alg": "RS256"})),
        b64(json!({"exp": exp}))
    )
}

fn zip_of(bytes: &[u8]) -> Vec<u8> {
    zip_entry("ride.fit", bytes)
}

fn zip_entry(name: &str, bytes: &[u8]) -> Vec<u8> {
    let mut writer = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    writer
        .start_file(name, zip::write::SimpleFileOptions::default())
        .unwrap();
    writer.write_all(bytes).unwrap();
    writer.finish().unwrap().into_inner()
}

fn listing(ids: &[i64]) -> serde_json::Value {
    json!(
        ids.iter()
            .map(|id| json!({
                "activityId": id,
                "startTimeLocal": "2026-10-20 07:00:00",
                "startTimeGMT": "2026-10-20 05:00:00",
                "activityType": {"typeKey": "cycling"}
            }))
            .collect::<Vec<_>>()
    )
}

fn listing_on(rides: &[(i64, &str)]) -> serde_json::Value {
    json!(
        rides
            .iter()
            .map(|(id, local_day)| json!({
                "activityId": id,
                "startTimeLocal": format!("{local_day} 07:00:00"),
                "startTimeGMT": format!("{local_day} 05:00:00"),
                "activityType": {"typeKey": "cycling"}
            }))
            .collect::<Vec<_>>()
    )
}

/// A Garmin that lists and serves what a test arranges.
struct Garmin {
    server: MockServer,
    governor: Mutex<Option<Arc<Governor>>>,
}

impl Garmin {
    fn new() -> Self {
        let server = MockServer::start();
        let token = token();
        server.mock(|when, then| {
            when.method(POST).path(TOKEN_PATH);
            then.status(200).body(&token);
        });
        Self {
            server,
            governor: Mutex::new(None),
        }
    }

    fn lists<'a>(&'a self, from: &'a str, to: &'a str, ids: &[i64]) -> httpmock::Mock<'a> {
        self.server.mock(|when, then| {
            when.method(GET)
                .path(LIST_PATH)
                .query_param("startDate", from)
                .query_param("endDate", to);
            then.status(200).json_body(listing(ids));
        })
    }

    fn serves(&self, id: i64) -> httpmock::Mock<'_> {
        self.server.mock(|when, then| {
            when.method(GET)
                .path(format!("/download-service/files/activity/{id}"));
            then.status(200)
                .body(zip_of(format!("fit-{id}").as_bytes()));
        })
    }

    /// A download whose zip holds a GPX track and no FIT, which is how Garmin
    /// answers for a ride imported from another service.
    fn serves_gpx(&self, id: i64) -> httpmock::Mock<'_> {
        self.server.mock(|when, then| {
            when.method(GET)
                .path(format!("/download-service/files/activity/{id}"));
            then.status(200)
                .body(zip_entry("ride.gpx", b"<gpx version=\"1.1\"/>"));
        })
    }

    /// The whole-history listing, from which the backfill reads where
    /// Garmin's history begins.
    fn lists_history(&self, rides: &[(i64, &str)]) -> httpmock::Mock<'_> {
        self.server.mock(|when, then| {
            when.method(GET)
                .path(LIST_PATH)
                .query_param("startDate", "2000-01-01");
            then.status(200).json_body(listing_on(rides));
        })
    }

    /// Anything not arranged above lists empty. Created last, so it only
    /// answers what the others do not.
    fn lists_nothing_else(&self) {
        self.server.mock(|when, then| {
            when.method(GET).path(LIST_PATH);
            then.status(200).json_body(json!([]));
        });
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
    finished: Mutex<Vec<Vec<String>>>,
    /// Every call the store saw, in order: `ingest:ID`, `finish`, `announce:ID`.
    calls: Mutex<Vec<String>>,
    on_set: Mutex<Option<OnSet>>,
    vitals: Mutex<Vec<GarminDay>>,
    /// How each settled pull ended: `ok` or the halt.
    ends: Mutex<Vec<String>>,
    /// Each light check's record, in the order they were written.
    checks: Mutex<Vec<CheckRecord>>,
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
        self.held.lock().unwrap().insert(listed.activity_id);
        Ok(Ingested::Stored { tracked: true })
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

/// Scenario: a sync pulls a ride, and the next sync finds nothing new.
///
/// Expected behaviour: the original is downloaded once, and a second pass over
/// the same days lists them again and downloads nothing.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_second_pass_with_nothing_new_downloads_nothing() {
    let garmin = Garmin::new();
    garmin.lists("2026-09-25", "2026-10-25", &[1, 2]);
    garmin.lists("2026-09-25", "2026-10-26", &[1, 2]);
    let first = garmin.serves(1);
    let second = garmin.serves(2);
    let store = MemoryStore::with_backfill_done();

    run(&garmin, &store, day(2026, 10, 25), &never()).unwrap();
    run(&garmin, &store, day(2026, 10, 26), &never()).unwrap();

    assert_eq!(store.ingested(), vec![1, 2]);
    first.assert_calls(1);
    second.assert_calls(1);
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

/// Scenario: intervals.icu already serves a ride in full, and another is
/// stored from an earlier pull.
///
/// Expected behaviour: neither original is downloaded; the one the device
/// lacks is.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_ride_already_complete_locally_is_not_downloaded_again() {
    let garmin = Garmin::new();
    garmin.lists("2026-09-25", "2026-10-25", &[3, 4, 5]);
    let held_a = garmin.serves(3);
    let held_b = garmin.serves(4);
    let owed = garmin.serves(5);
    let store = MemoryStore::with_backfill_done();
    store.held.lock().unwrap().extend([3, 4]);

    run(&garmin, &store, day(2026, 10, 25), &never()).unwrap();

    held_a.assert_calls(0);
    held_b.assert_calls(0);
    owed.assert_calls(1);
    assert_eq!(progress(&store).stored, 1);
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

/// Scenario: Garmin answers a download with a 429 and `Retry-After`.
///
/// Expected behaviour: the pass ends paused until then without failing, the
/// ride stays owed and the watermark does not move; once the hold lifts the
/// settled run stores the ride.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_429_pauses_for_retry_after_and_the_run_continues() {
    let _clock = crate::test_globals::real_clock();
    let garmin = Garmin::new();
    garmin.lists("2026-09-25", "2026-10-25", &[5]);
    let mut refused = garmin.server.mock(|when, then| {
        when.method(GET).path("/download-service/files/activity/5");
        then.status(429).header("retry-after", "1");
    });
    let store = MemoryStore::with_backfill_done();
    let client = garmin.client();
    let before = Utc::now();

    let paused = crate::runtime::block_on(run_pass(&client, &store, day(2026, 10, 25), &never()));

    let Err(Halt::Paused { until }) = paused else {
        panic!("{paused:?}");
    };
    assert!(until - before >= Duration::seconds(1) && until - before < Duration::seconds(3));
    assert!(store.ingested().is_empty());
    assert_eq!(store.get(WATERMARK), None);
    refused.assert_calls(1);

    refused.delete();
    let served = garmin.serves(5);
    let settled =
        crate::runtime::block_on(run_settled(&client, &store, || day(2026, 10, 25), &never()));

    assert_eq!(settled, Ok(()));
    assert_eq!(store.ingested(), vec![5]);
    served.assert_calls(1);
}

/// Scenario: Garmin refuses with a 429 that names no `Retry-After`.
///
/// Expected behaviour: the pass pauses fifteen minutes, and a pass begun
/// inside the hold sends nothing.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_429_without_retry_after_pauses_fifteen_minutes_and_sends_nothing_more() {
    let garmin = Garmin::new();
    garmin.lists("2026-09-25", "2026-10-25", &[5, 6]);
    let refused = garmin.server.mock(|when, then| {
        when.method(GET).path("/download-service/files/activity/5");
        then.status(429);
    });
    let other = garmin.serves(6);
    let store = MemoryStore::with_backfill_done();
    let client = garmin.client();
    let before = Utc::now();

    let paused = crate::runtime::block_on(run_pass(&client, &store, day(2026, 10, 25), &never()));

    let Err(Halt::Paused { until }) = paused else {
        panic!("{paused:?}");
    };
    let held = until - before;
    assert!(
        held >= Duration::minutes(15) && held < Duration::minutes(16),
        "{held}"
    );
    refused.assert_calls(1);
    other.assert_calls(0);
    let again = crate::runtime::block_on(run_pass(&client, &store, day(2026, 10, 25), &never()));
    assert_eq!(again, Err(Halt::Paused { until }));
    refused.assert_calls(1);
}

/// Scenario: a history pull of thirty originals.
///
/// Expected behaviour: no two Garmin requests are scheduled less than two
/// seconds apart, the token exchange and the listing included.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_history_pull_of_thirty_originals_keeps_two_seconds_between_requests() {
    let _serial = crate::test_globals::serial_global_state();
    let garmin = Garmin::new();
    let ids: Vec<i64> = (100..130).collect();
    garmin.lists("2026-09-25", "2026-10-25", &ids);
    for id in &ids {
        garmin.serves(*id);
    }
    let store = MemoryStore::with_backfill_done();
    let client = garmin.client_on(Governor::new(1000, Box::new(NoopPolicy)));

    crate::runtime::block_on(run_pass(&client, &store, day(2026, 10, 25), &never())).unwrap();

    assert_eq!(store.ingested().len(), 30);
    let slots = client.governor().garmin_slots();
    // The token exchange, the listing, thirty originals and the trailing week of wellness.
    assert_eq!(slots.len(), 33);
    for pair in slots.windows(2) {
        assert!(
            pair[1] - pair[0] >= crate::net::governor::GARMIN_MIN_GAP,
            "{:?}",
            pair[1] - pair[0]
        );
    }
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
        server,
        governor: Mutex::new(None),
    };
    let store = MemoryStore::default();

    let ended = run(&garmin, &store, day(2026, 10, 25), &never());

    assert_eq!(ended, Err(Halt::KeyRejected));
    assert_eq!(store.get(WATERMARK), None);
    assert_eq!(store.get(CURSOR), None);
    assert!(store.ingested().is_empty());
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

/// Scenario: five originals in a row fail to download.
///
/// Expected behaviour: the pass stops as unreachable rather than spending the
/// whole library on failures.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn downloads_that_keep_failing_stop_the_pass() {
    let garmin = Garmin::new();
    let ids: Vec<i64> = (1..=8).collect();
    garmin.lists("2026-09-25", "2026-10-25", &ids);
    let failing = garmin.server.mock(|when, then| {
        when.method(GET).path_matches("/download-service/");
        then.status(404);
    });
    let store = MemoryStore::with_backfill_done();

    let ended = run(&garmin, &store, day(2026, 10, 25), &never());

    assert_eq!(ended, Err(Halt::Unreachable));
    failing.assert_calls(5);
    assert_eq!(store.get(WATERMARK), None);
}

fn refuses_download(garmin: &Garmin, id: i64) -> httpmock::Mock<'_> {
    garmin.server.mock(|when, then| {
        when.method(GET)
            .path(format!("/download-service/files/activity/{id}"));
        then.status(404);
    })
}

/// Scenario: a backfill month lists three rides and the middle one's download
/// fails on every attempt in the first pass.
///
/// Expected behaviour: the checkpoint stays before that month, and once the
/// download recovers the next pass stores the ride and moves on.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_month_with_a_failed_download_is_listed_again_by_the_next_pass() {
    let garmin = Garmin::new();
    garmin.lists("2026-09-25", "2026-10-25", &[]);
    garmin.lists("2026-09-01", "2026-09-24", &[21, 22, 23]);
    garmin.lists_history(&[(21, "2026-09-10")]);
    garmin.serves(21);
    garmin.serves(23);
    let mut failing = refuses_download(&garmin, 22);
    garmin.lists_nothing_else();
    let store = MemoryStore::default();

    run(&garmin, &store, day(2026, 10, 25), &never()).unwrap();

    assert_eq!(store.ingested(), vec![21, 23]);
    assert_eq!(store.get(CURSOR).as_deref(), Some("2026-09-25"));

    failing.delete();
    garmin.serves(22);
    run(&garmin, &store, day(2026, 10, 25), &never()).unwrap();

    assert_eq!(store.ingested(), vec![21, 23, 22]);
    assert!(store.get(CURSOR).unwrap().as_str() <= "2026-09-01");
}

/// Scenario: one ride in a backfill month never downloads.
///
/// Expected behaviour: it is tried on a bounded number of passes, then given
/// up so the backfill moves past the month and is not stalled for good.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_ride_that_never_downloads_is_given_up_after_a_bounded_number_of_passes() {
    let garmin = Garmin::new();
    garmin.lists("2026-09-25", "2026-10-25", &[]);
    garmin.lists("2026-09-01", "2026-09-24", &[31]);
    garmin.lists_history(&[(31, "2026-09-10")]);
    let failing = refuses_download(&garmin, 31);
    garmin.lists_nothing_else();
    let store = MemoryStore::default();

    for _ in 0..SKIPS_TO_GIVE_UP {
        assert_eq!(
            store.get(CURSOR).as_deref().unwrap_or("2026-09-25"),
            "2026-09-25"
        );
        run(&garmin, &store, day(2026, 10, 25), &never()).unwrap();
    }
    assert_ne!(store.get(CURSOR).as_deref(), Some("2026-09-25"));
    run(&garmin, &store, day(2026, 10, 25), &never()).unwrap();

    failing.assert_calls(SKIPS_TO_GIVE_UP as usize);
}

/// Scenario: one ride's download fails on three passes, then Garmin serves
/// it, and the athlete retries the given-up rides.
///
/// Expected behaviour: progress reports the ride as given up, the retry
/// clears it and the checkpoints, and the next pass stores the ride once.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_given_up_ride_is_counted_and_a_retry_stores_it_once_garmin_serves_it() {
    let garmin = Garmin::new();
    garmin.lists("2026-09-25", "2026-10-25", &[]);
    garmin.lists("2026-09-01", "2026-09-24", &[31]);
    garmin.lists_history(&[(31, "2026-09-10")]);
    let mut failing = refuses_download(&garmin, 31);
    garmin.lists_nothing_else();
    let store = MemoryStore::default();

    for _ in 0..SKIPS_TO_GIVE_UP {
        assert_eq!(progress(&store).given_up, 0);
        run(&garmin, &store, day(2026, 10, 25), &never()).unwrap();
    }
    assert_eq!(progress(&store).given_up, 1);
    assert_eq!(report(&PullState::Done, &progress(&store)).given_up, 1);

    failing.delete();
    garmin.serves(31);
    run(&garmin, &store, day(2026, 10, 25), &never()).unwrap();
    assert_eq!(store.ingested(), Vec::<i64>::new(), "given up, not tried");

    clear_given_up(&store);
    assert_eq!(progress(&store).given_up, 0);
    run(&garmin, &store, day(2026, 10, 25), &never()).unwrap();
    assert_eq!(store.ingested(), vec![31]);
    assert_eq!(progress(&store).given_up, 0);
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

/// Scenario: a ride in the forward window fails to store.
///
/// Expected behaviour: the watermark is not advanced past the window.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_forward_window_with_a_failed_download_keeps_its_watermark() {
    let garmin = Garmin::new();
    garmin.lists("2026-09-25", "2026-10-25", &[41]);
    refuses_download(&garmin, 41);
    let store = MemoryStore::with_backfill_done();

    run(&garmin, &store, day(2026, 10, 25), &never()).unwrap();

    assert_eq!(store.get(WATERMARK), None);
}

/// Scenario: a manual entry has no original to download.
///
/// Expected behaviour: it is skipped without a request.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_manual_entry_is_not_downloaded() {
    let garmin = Garmin::new();
    garmin.server.mock(|when, then| {
        when.method(GET).path(LIST_PATH);
        then.status(200).json_body(json!([
            {"activityId": 9, "manualActivity": true},
            {"activityId": 10, "manualActivity": false}
        ]));
    });
    let manual = garmin.serves(9);
    let recorded = garmin.serves(10);
    let store = MemoryStore::with_backfill_done();

    run(&garmin, &store, day(2026, 10, 25), &never()).unwrap();

    manual.assert_calls(0);
    recorded.assert_calls(1);
}

/// Scenario: six rides in the forward window are imports whose original is a
/// GPX track inside the zip, and a seventh is an ordinary FIT ride.
///
/// Expected behaviour: the six are given up on this pass without counting as
/// failed downloads, so the pass ends settled rather than unreachable, and the
/// seventh is stored.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn rides_whose_original_holds_no_fit_are_given_up_without_halting_the_pass() {
    let garmin = Garmin::new();
    let gpx_ids: Vec<i64> = (1..=6).collect();
    let mut ids = gpx_ids.clone();
    ids.push(7);
    garmin.lists("2026-09-25", "2026-10-25", &ids);
    let gpx: Vec<_> = gpx_ids.iter().map(|id| garmin.serves_gpx(*id)).collect();
    garmin.serves(7);
    let store = MemoryStore::with_backfill_done();

    let ended = run(&garmin, &store, day(2026, 10, 25), &never());

    assert_eq!(ended, Ok(()));
    assert_eq!(store.ingested(), vec![7]);
    assert_eq!(store.get(WATERMARK).as_deref(), Some("2026-10-25"));
    let given_up: HashMap<i64, u32> = gpx_ids.iter().map(|id| (*id, SKIPS_TO_GIVE_UP)).collect();
    assert_eq!(read_skipped(&store), given_up);
    for mock in &gpx {
        mock.assert_calls(1);
    }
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

/// Scenario: intervals.icu serves a Garmin import in full and names its file
/// where the Garmin id would be, and holds another back as a stub.
///
/// Expected behaviour: a listed ride with the served row's start and sport is
/// complete without a download, one with the held-back row's is not, and a
/// ride at another start is not.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_listed_ride_matching_a_served_import_named_by_file_is_complete() {
    let engine = crate::persistence::PersistentEngine::in_memory().unwrap();
    let insert = |id: &str, start: &str, date: i64| {
        let raw = json!({
            "id": id,
            "start_date_local": start,
            "type": "Ride",
            "source": "GARMIN_CONNECT",
            "external_id": format!("{id}.fit"),
            "elapsed_time": 3600
        })
        .to_string();
        engine
            .db
            .execute(
                "INSERT INTO activity_bodies (activity_id, date, raw) VALUES (?1, ?2, ?3)",
                rusqlite::params![id, date, raw],
            )
            .unwrap();
    };
    insert("i1", "2026-03-14T09:00:00", 1_773_478_800);
    insert("i2", "2026-03-15T09:00:00", 1_773_565_200);
    engine
        .db
        .execute(
            "INSERT INTO activity_held_back (activity_id, source, external_id)
             VALUES ('i2', 'GARMIN_CONNECT', 'i2.fit')",
            [],
        )
        .unwrap();
    let ride = |id: i64, day: u32| -> ListedActivity {
        serde_json::from_value(json!({
            "activityId": id,
            "startTimeLocal": format!("2026-03-{day} 09:00:00"),
            "startTimeGMT": format!("2026-03-{day} 07:00:00"),
            "activityType": {"typeKey": "road_biking"},
            "elapsedDuration": 3600.0
        }))
        .unwrap()
    };
    let listed = [ride(1, 14), ride(2, 15), ride(3, 16)];

    let complete = completed_among(&engine.db, &listed).unwrap();

    assert_eq!(complete, HashSet::from([1]));
}

fn progress_of(pairs: &[(&str, &str)]) -> Progress {
    let store = MemoryStore::default();
    for (key, value) in pairs {
        store.set_setting(key, value);
    }
    progress(&store)
}

/// Scenario: Garmin asked for a pause and the pass sleeps until it ends.
///
/// Expected behaviour: the report names the pause, the instant it ends, the
/// stored count and the month the history pull has reached.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_paused_pass_reports_its_resume_time_and_the_month_reached() {
    let until = Utc::now() + Duration::minutes(15);
    let seen = progress_of(&[(STORED, "42"), (CURSOR, "2025-03-01")]);

    let report = report(&PullState::Paused { until }, &seen);

    assert_eq!(report.phase, FfiGarminPullPhase::Paused);
    assert_eq!(
        report.resume_at,
        Some(crate::WholeNumber(until.timestamp_millis()))
    );
    assert_eq!(report.halt, None);
    assert_eq!(report.stored, 42);
    assert_eq!(report.reached_month.as_deref(), Some("2025-03"));
    assert!(!report.backfill_done);
}

/// Expected behaviour: every terminal state is told apart, with the reason a
/// stopped pass ended on, and a pause carries no stale halt.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_report_tells_running_done_and_each_stop_apart() {
    let seen = progress_of(&[(BACKFILL_DONE, "1")]);
    let phase = |state: PullState| report(&state, &seen);

    assert_eq!(phase(PullState::Idle).phase, FfiGarminPullPhase::Idle);
    assert_eq!(phase(PullState::Running).phase, FfiGarminPullPhase::Running);
    assert_eq!(phase(PullState::Done).phase, FfiGarminPullPhase::Done);
    assert!(phase(PullState::Done).backfill_done);
    for (halt, expected) in [
        (Halt::KeyRejected, FfiGarminHalt::KeyRejected),
        (Halt::Unreachable, FfiGarminHalt::Unreachable),
        (Halt::Unstorable, FfiGarminHalt::Unstorable),
    ] {
        let stopped = phase(PullState::Stopped(halt));
        assert_eq!(stopped.phase, FfiGarminPullPhase::Stopped);
        assert_eq!(stopped.halt, Some(expected));
        assert_eq!(stopped.resume_at, None);
    }
    assert_eq!(phase(PullState::Running).reached_month, None);
}

/// Scenario: the athlete taps pull now while a pass sleeps out an hour's hold.
///
/// Expected behaviour: the sleep ends at once and the pass goes on; with no
/// request it would sleep out the hold.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_pull_now_request_ends_the_sleep_of_a_paused_pass() {
    let hour = Utc::now() + Duration::hours(1);
    request_resume();
    let started = std::time::Instant::now();

    let resumed = crate::runtime::block_on(wait_out(hour, &never()));

    assert!(resumed);
    assert!(started.elapsed() < std::time::Duration::from_secs(5));
}

/// Expected behaviour: only the source intervals.icu names decides whether a
/// webhook's activity came from Garmin.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_webhook_activity_is_garmin_by_the_source_its_body_names() {
    assert!(body_is_from_garmin(
        r#"{"id":"i1","source":"GARMIN_CONNECT","external_id":"77"}"#
    ));
    assert!(!body_is_from_garmin(r#"{"id":"i2","source":"STRAVA"}"#));
    assert!(!body_is_from_garmin(r#"{"id":"i3"}"#));
    assert!(!body_is_from_garmin("not json"));
}

/// Scenario: a pass runs against the library open at an install.
/// Expected behaviour: a setting written reads back, a stored original counts
/// as complete, and ingesting the same original twice stores it once.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_install_store_keeps_settings_and_stores_an_original_once() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("pull_install_store.db");
    let store = InstallStore(crate::persistence::engine_install());
    let listed = ListedActivity {
        activity_id: 9_001,
        start_time_local: None,
        start_time_gmt: Some("2020-01-01 05:00:00".to_string()),
        activity_name: Some("Old ride".to_string()),
        description: None,
        activity_type: None,
        duration: None,
        elapsed_duration: None,
        distance: None,
        manual_activity: None,
    };
    let fit = crate::fit::synthetic::outdoor_ride().to_fit();

    assert_eq!(store.setting("garmin_pull_probe"), None);
    store.set_setting("garmin_pull_probe", "2026-03-01");
    assert_eq!(
        store.setting("garmin_pull_probe").as_deref(),
        Some("2026-03-01")
    );

    let other = ListedActivity {
        activity_id: 9_002,
        ..listed.clone()
    };
    assert!(store.completed(std::slice::from_ref(&listed)).is_empty());
    assert!(matches!(
        store.ingest(&listed, &fit),
        Ok(Ingested::Stored { .. })
    ));
    assert_eq!(
        store.completed(&[listed.clone(), other]),
        HashSet::from([9_001])
    );
    assert!(matches!(
        store.ingest(&listed, &fit),
        Ok(Ingested::AlreadyStored)
    ));
}

/// Scenario: the athlete asks for a pull with no Garmin key held, while a
/// pass is paused, and when a webhook names an activity.
///
/// Expected behaviour: nothing starts without a key, a paused pass is told to
/// go on at once, a stop is remembered for the next ride, and a webhook for an
/// activity the library does not hold as Garmin's starts nothing.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_pull_asks_for_nothing_without_a_key_and_wakes_a_paused_pass() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("pull_requests.db");
    let install = crate::persistence::engine_install();
    crate::net::garmin_key::GARMIN_KEY.clear();
    set_state(PullState::Idle);

    assert_eq!(start(install), Err(Refused::NoKey));
    assert_eq!(pull_now(install), Err(Refused::NoKey));
    assert!(!pull_for_webhook(install, "i404"));
    assert_eq!(state(), PullState::Idle);

    RESUME_NOW.store(false, Ordering::SeqCst);
    set_state(PullState::Paused {
        until: Utc::now() + Duration::minutes(5),
    });
    assert_eq!(pull_now(install), Ok(()));
    assert!(RESUME_NOW.load(Ordering::SeqCst));

    CANCEL.store(false, Ordering::SeqCst);
    stop();
    assert!(CANCEL.load(Ordering::SeqCst));

    CANCEL.store(false, Ordering::SeqCst);
    RESUME_NOW.store(false, Ordering::SeqCst);
    set_state(PullState::Idle);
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

const SUMMARIES_PATH: &str = "/usersummary-service/v2/dailysummaries";

impl Garmin {
    /// Daily summaries for `from` to `to`, holding one day with a resting
    /// heart rate.
    fn summarises<'a>(&'a self, from: &'a str, to: &'a str, on: &str) -> httpmock::Mock<'a> {
        let body = json!({"data": [{"calendarDate": on, "heartRate": {"restingValue": 48}}]});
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

/// Scenario: a first pass lists its recent window, then Garmin refuses the
/// first month of the activity backfill with a 429.
///
/// Expected behaviour: the pass pauses in the backfill, and the trailing week
/// of wellness is already stored by then. The year-by-year wellness backfill
/// has not started.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_first_pass_paused_in_the_activity_backfill_has_stored_the_trailing_week_of_wellness() {
    let garmin = Garmin::new();
    let week = garmin.summarises("2026-10-19", "2026-10-25", "2026-10-24");
    let year = garmin.summarises("2025-10-19", "2026-10-18", "2026-01-10");
    garmin.serves_no_wellness_else();
    garmin.lists("2026-09-25", "2026-10-25", &[]);
    garmin.lists_history(&[(7, "2026-01-10")]);
    let refused = garmin.server.mock(|when, then| {
        when.method(GET)
            .path(LIST_PATH)
            .query_param("startDate", "2026-09-01")
            .query_param("endDate", "2026-09-24");
        then.status(429).header("retry-after", "60");
    });
    garmin.lists_nothing_else();
    let store = MemoryStore::default();

    let paused = run(&garmin, &store, day(2026, 10, 25), &never());

    assert!(matches!(paused, Err(Halt::Paused { .. })), "{paused:?}");
    refused.assert_calls(1);
    week.assert_calls(1);
    year.assert_calls(0);
    assert_eq!(store.vitals_dates(), ["2026-10-24"]);
    assert_eq!(store.get(WELLNESS_CURSOR), None);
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

/// Scenario: the library open at an install is handed a Garmin day while an
/// intervals.icu account is connected.
///
/// Expected behaviour: the day is stored in Garmin's own row.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_install_store_keeps_garmin_wellness_beside_an_intervals_icu_source() {
    use crate::persistence::library_sources::{self, FfiSourceKind};
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("pull_install_wellness.db");
    let store = InstallStore(crate::persistence::engine_install());
    let garmin_hrv = || {
        crate::error::with_reader(|conn| {
            conn.query_row(
                "SELECT hrv FROM wellness_upstream WHERE date = '2026-10-24' AND source = 'garmin'",
                [],
                |row| row.get::<_, Option<f64>>(0),
            )
            .ok()
            .flatten()
        })
        .unwrap()
    };

    crate::persistence::settings_conn::with_settings_conn(|conn| {
        library_sources::add(conn, FfiSourceKind::Intervals, None, Some("i1"), 0)
    })
    .unwrap()
    .unwrap();
    assert!(store.store_vitals(&[GarminDay {
        date: "2026-10-24".into(),
        hrv: Some(61.0),
        ..GarminDay::default()
    }]));
    assert_eq!(garmin_hrv(), Some(61.0));
}

/// Scenario: a pass walks a window against the library open at an install,
/// whose Garmin source is connected.
/// Expected behaviour: the pass's checkpoints sit in the Garmin row and in no
/// setting, the row's last success is stamped, and a later halt writes its
/// error and keeps that success.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_pass_keeps_its_checkpoints_and_stamps_its_end_in_the_garmin_row() {
    use crate::persistence::library_sources::{FfiSourceKind, FfiSourceScheme, add, get};
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("pull_row_stamps.db");
    let install = crate::persistence::engine_install();
    crate::persistence::with_persistent_engine_for(install, |e| {
        add(
            &e.db,
            FfiSourceKind::Garmin,
            Some(FfiSourceScheme::PersonalKey),
            None,
            1,
        )
    })
    .unwrap()
    .unwrap();
    let garmin = Garmin::new();
    garmin.lists("2026-09-25", "2026-10-25", &[]);
    let store = InstallStore(install);
    store.set_setting(BACKFILL_DONE, "1");

    let end = crate::runtime::block_on(run_settled(
        &garmin.client(),
        &store,
        || day(2026, 10, 25),
        &never(),
    ));

    assert_eq!(end, Ok(()));
    let row = crate::persistence::with_persistent_engine_for(install, |e| {
        let leftover: i64 = e
            .db
            .query_row(
                "SELECT count(*) FROM settings WHERE key LIKE 'veloq-garmin-pull%' OR key LIKE 'veloq-garmin-backfill%'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(leftover, 0);
        get(&e.db, FfiSourceKind::Garmin).unwrap().unwrap()
    })
    .unwrap();
    assert!(row.last_success_at.is_some());
    assert_eq!(row.last_error, None);
    assert_eq!(store.setting(WATERMARK).as_deref(), Some("2026-10-25"));

    store.settled(&Err(Halt::Unreachable));
    let failed = crate::persistence::with_persistent_engine_for(install, |e| {
        get(&e.db, FfiSourceKind::Garmin).unwrap().unwrap()
    })
    .unwrap();
    assert_eq!(failed.last_success_at, row.last_success_at);
    assert_eq!(failed.last_error.as_deref(), Some("network"));
    assert_eq!(
        failed.last_error_reason,
        Some(crate::net::sync::FfiSyncErrorReason::Network)
    );

    store.settled(&Err(Halt::Cancelled));
    let cancelled = crate::persistence::with_persistent_engine_for(install, |e| {
        get(&e.db, FfiSourceKind::Garmin).unwrap().unwrap()
    })
    .unwrap();
    assert_eq!(cancelled.last_error.as_deref(), Some("network"));
}

/// Scenario: an import holds the writer claim when a Garmin pull starts.
///
/// Expected behaviour: the pull does not take the lane while the import runs,
/// and does once the import ends.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_pull_does_not_start_while_an_import_holds_the_writer_claim() {
    let _serial = crate::test_globals::serial_global_state();
    let import =
        crate::net::writer::claim(crate::net::writer::FfiWriterHolder::Import).expect("free");
    assert!(Active::take().is_err());
    assert!(!is_active());
    drop(import);
    let active = Active::take().expect("free once the import ends");
    assert!(is_active());
    drop(active);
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

/// Scenario: a background check runs at midday on the 25th. Garmin lists a
/// ride from this morning, one the library already holds, and one that started
/// three days ago and was uploaded late.
///
/// Expected behaviour: the check asks for the last two days once, downloads
/// only this morning's ride, stores and announces it, and asks for no wellness,
/// no other window and no history. No checkpoint of the full pull moves.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_light_check_lists_two_days_and_downloads_only_the_new_ride() {
    let garmin = Garmin::new();
    let two_days = garmin.server.mock(|when, then| {
        when.method(GET)
            .path(LIST_PATH)
            .query_param("startDate", "2026-10-24")
            .query_param("endDate", "2026-10-25");
        then.status(200).json_body(listing_started(&[
            (1, "2026-10-25 06:00:00"),
            (2, "2026-10-24 17:00:00"),
            (3, "2026-10-22 06:00:00"),
        ]));
    });
    let other_lists = garmin.server.mock(|when, then| {
        when.method(GET).path(LIST_PATH);
        then.status(200).json_body(json!([]));
    });
    let new = garmin.serves(1);
    let held = garmin.serves(2);
    let old = garmin.serves(3);
    let wellness = garmin.serves_no_wellness_else();
    let store = MemoryStore::default();
    store.held.lock().unwrap().insert(2);

    let checked = crate::runtime::block_on(light_check(
        &garmin.client(),
        &store,
        at("2026-10-25T12:00:00Z"),
        day(2026, 10, 25),
        None,
        &never(),
        Trigger::Background,
    ))
    .unwrap();

    two_days.assert_calls(1);
    other_lists.assert_calls(0);
    new.assert_calls(1);
    held.assert_calls(0);
    old.assert_calls(0);
    wellness.assert_calls(0);
    assert_eq!(checked.stored, 1);
    assert_eq!(
        store.calls.lock().unwrap().clone(),
        ["ingest:1", "finish", "announce:1"]
    );
    for key in [WATERMARK, CURSOR, FLOOR, BACKFILL_DONE, SKIPPED] {
        assert_eq!(store.get(key), None, "{key}");
    }
    assert!(store.vitals_dates().is_empty());
}

/// Scenario: the background check's deadline has passed before its first ride.
///
/// Expected behaviour: the listing is made, no original is downloaded, and
/// the check ends without error.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_light_check_past_its_deadline_downloads_nothing() {
    let garmin = Garmin::new();
    garmin.server.mock(|when, then| {
        when.method(GET).path(LIST_PATH);
        then.status(200)
            .json_body(listing_started(&[(1, "2026-10-25 06:00:00")]));
    });
    let new = garmin.serves(1);
    let store = MemoryStore::default();

    let checked = crate::runtime::block_on(light_check(
        &garmin.client(),
        &store,
        at("2026-10-25T12:00:00Z"),
        day(2026, 10, 25),
        Some(std::time::Instant::now()),
        &never(),
        Trigger::Background,
    ))
    .unwrap();

    new.assert_calls(0);
    assert_eq!(checked.stored, 0);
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
