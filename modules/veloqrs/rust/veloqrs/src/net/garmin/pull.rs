//! Garmin's rides, pulled onto the device.
//!
//! A pass asks Garmin for the activities since a stored watermark, with an
//! overlap because Garmin dates are the athlete's local days and inclusive,
//! downloads the original of each one the device does not already hold
//! complete, and stores it through [`super::ingest`]. Behind that, a backfill
//! walks back a month at a time from the first window to the oldest ride, and
//! checkpoints the month it has finished, so a kill resumes at the next one
//! and a month that was part way is listed again with its stored rides
//! skipped.
//!
//! The pass takes its wellness vitals from Garmin whatever other source serves
//! the library: the trailing week every pass, straight after the recent window
//! and before the backfill, then a year further back each pass from a cursor of
//! its own, after the backfill, until two years in a row answer empty or the
//! oldest ride's day is reached. They are stored under
//! Garmin's own source, and the resolver alone decides which source a day shows.
//!
//! All of the pass's state is in settings rows that never travel in a backup:
//! the originals they describe are on this device. The pass runs on a thread
//! of its own, never holding the engine across a request. Garmin's pace and
//! its refusals are the Garmin lane's business (`governor`): a refusal ends
//! the request deferred, the pass waits the hold out and goes on.

use super::ingest::{IngestError, Ingested};
use super::wellness::GarminDay;
use super::wire::ListedActivity;
use super::{GarminClient, GarminError, dispatch};
use crate::net::transport::NetError;
use crate::net::writer::FfiWriterHolder;
use crate::poison::Recover;
use chrono::{DateTime, Datelike, Duration, NaiveDate, Utc};
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{LazyLock, Mutex};

/// The local day a pass last listed through.
pub(crate) const WATERMARK: &str = "veloq-garmin-pull-watermark";
/// The first day the backfill has finished: everything from here to the
/// watermark's window has been listed and its rides stored.
pub(crate) const CURSOR: &str = "veloq-garmin-backfill-cursor";
/// The local day of the oldest ride Garmin lists: where the backfill ends.
pub(crate) const FLOOR: &str = "veloq-garmin-backfill-floor";
/// Present once the backfill has reached the oldest ride.
pub(crate) const BACKFILL_DONE: &str = "veloq-garmin-backfill-done";
/// Rides this device has stored from Garmin's originals.
pub(crate) const STORED: &str = "veloq-garmin-pulled";

/// Rides whose original did not download or store, each with the passes that
/// have found it so: `id=passes,id=passes`.
pub(crate) const SKIPPED: &str = "veloq-garmin-pull-skipped";

/// The first day the wellness backfill has stored through.
pub(crate) const WELLNESS_CURSOR: &str = "veloq-garmin-wellness-cursor";
/// Backfill years in a row that Garmin answered with no wellness at all.
pub(crate) const WELLNESS_EMPTY_YEARS: &str = "veloq-garmin-wellness-empty-years";
/// Present once the wellness backfill has ended.
pub(crate) const WELLNESS_DONE: &str = "veloq-garmin-wellness-done";

/// The checkpoints a pass keeps in the Garmin source's row, which a record
/// backup leaves out. Before they moved there they were settings rows, so a
/// backup written then may still name them and the restore refuses them.
pub(crate) const SETTING_KEYS: [&str; 9] = [
    WATERMARK,
    CURSOR,
    FLOOR,
    BACKFILL_DONE,
    STORED,
    SKIPPED,
    WELLNESS_CURSOR,
    WELLNESS_EMPTY_YEARS,
    WELLNESS_DONE,
];

/// The first day Garmin could hold a ride, from which the whole history is
/// listed.
const HISTORY_START: &str = "2000-01-01";

/// Days a pass looks back from its watermark. Garmin lists by the day a ride
/// started, and a ride can be uploaded days after it, so the window is wide.
/// Rides already held are not downloaded again.
const OVERLAP_DAYS: i64 = 30;

/// Days the first pass lists; the backfill continues from before them.
const FIRST_WINDOW_DAYS: i64 = 30;

/// Downloads that fail one after another before the pass stops: Garmin is
/// answering errors, and every further ride would only add to them.
const FAILURES_TO_STOP: u32 = 5;

/// Passes that find a ride's original unobtainable before it is given up. A
/// file that never decodes would otherwise hold the checkpoints for good.
pub(crate) const SKIPS_TO_GIVE_UP: u32 = 3;

/// Days of wellness every pass asks for again, today included: Garmin fills a
/// night's HRV and sleep in the morning after it.
const WELLNESS_TRAILING_DAYS: i64 = 7;

/// Days of wellness one pass's backfill asks for, within the 366 days Garmin
/// answers in one request.
const WELLNESS_YEAR_DAYS: i64 = 365;

/// Backfill years in a row that answer empty before the backfill ends.
const WELLNESS_EMPTY_YEARS_TO_STOP: u32 = 2;

/// The longest one sleep in a hold runs, so a stop is heard within it.
const WAIT_STEP: std::time::Duration = std::time::Duration::from_secs(30);

/// Why a pass ended before it walked everything.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Halt {
    /// Stopped by the athlete or by the key going away.
    Cancelled,
    /// Garmin asked for a pause; nothing is sent before `until`.
    Paused { until: DateTime<Utc> },
    /// Garmin refused the key. Nothing more is asked until a new one is pasted.
    KeyRejected,
    /// Garmin could not be reached, or kept answering errors.
    Unreachable,
    /// The library the pass writes into is gone or not yet known.
    Unstorable,
}

impl Halt {
    /// The reason the source's row keeps as its last error, or `None` for a
    /// halt that is not a failure: the athlete stopped it, or it waits.
    fn reason(&self) -> Option<crate::net::sync::FfiSyncErrorReason> {
        use crate::net::sync::FfiSyncErrorReason as Reason;
        match self {
            Halt::Cancelled | Halt::Paused { .. } => None,
            Halt::KeyRejected => Some(Reason::Unauthorized),
            Halt::Unreachable => Some(Reason::Network),
            Halt::Unstorable => Some(Reason::Storage),
        }
    }
}

/// Where the pull stands, for the settings screen to show.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PullState {
    Idle,
    Running,
    Paused { until: DateTime<Utc> },
    Done,
    Stopped(Halt),
}

static STATE: LazyLock<Mutex<PullState>> = LazyLock::new(|| Mutex::new(PullState::Idle));
static CANCEL: AtomicBool = AtomicBool::new(false);
static RESUME_NOW: AtomicBool = AtomicBool::new(false);

fn set_state(state: PullState) {
    *STATE.lock_recover() = state;
}

/// The pull's state in this process.
pub fn state() -> PullState {
    STATE.lock_recover().clone()
}

/// What a pass reads and writes on the device.
pub(crate) trait PullStore: Send + Sync {
    /// A checkpoint, kept in the Garmin source's row.
    fn setting(&self, key: &str) -> Option<String>;
    fn set_setting(&self, key: &str, value: &str);
    /// Remove a checkpoint, so a reader finds it absent.
    fn delete_setting(&self, key: &str);
    /// Where a pull ended: the Garmin row's last success on a full walk, its
    /// last error on a halt. A pull that was cancelled says nothing.
    fn settled(&self, end: &Result<(), Halt>);
    /// Which of the `listed` rides the device holds complete: stored from
    /// Garmin's original, or served in full by intervals.icu. Read once per
    /// window, off the engine's write lock.
    fn completed(&self, listed: &[ListedActivity]) -> HashSet<i64>;
    /// Store one original. Its scores, the curves and the fitness series are
    /// owed to the window it belongs to, which settles them with
    /// [`PullStore::finish`] once it has walked.
    fn ingest(&self, listed: &ListedActivity, fit: &[u8]) -> Result<Ingested, IngestError>;
    /// Work out what the rides stored since the last call owe the library,
    /// once for all of them.
    fn finish(&self, keys: &[String]);
    /// Tell the athlete of a ride stored in a window that has finished, when
    /// it is news.
    fn announce(&self, listed: &ListedActivity);
    /// Store the vitals Garmin answered for these days. False when the
    /// library is gone.
    fn store_vitals(&self, days: &[GarminDay]) -> bool;
}

/// The library open at one install.
pub(crate) struct InstallStore(pub(crate) u64);

impl InstallStore {
    /// Write one checkpoint into the Garmin row, or remove it when `value` is
    /// `None`: the one place a pass takes the engine's write lock for one.
    fn write_setting(&self, key: &str, value: Option<&str>) {
        use crate::persistence::library_sources::{FfiSourceKind, cursor_delete, cursor_set};
        let written = crate::persistence::with_persistent_engine_for(self.0, |e| match value {
            Some(value) => cursor_set(
                &e.db,
                FfiSourceKind::Garmin,
                key,
                value,
                Utc::now().timestamp(),
            ),
            None => cursor_delete(&e.db, FfiSourceKind::Garmin, key),
        });
        if !matches!(written, Some(Ok(()))) {
            log::warn!("veloqrs: [garmin] a pull checkpoint did not write: {key}");
        }
    }
}

impl PullStore for InstallStore {
    fn setting(&self, key: &str) -> Option<String> {
        crate::error::with_reader(|conn| checkpoint(conn, key))
            .ok()
            .flatten()
    }

    fn set_setting(&self, key: &str, value: &str) {
        self.write_setting(key, Some(value));
    }

    fn delete_setting(&self, key: &str) {
        self.write_setting(key, None);
    }

    fn settled(&self, end: &Result<(), Halt>) {
        use crate::persistence::library_sources::{FfiSourceKind, stamp_error, stamp_success};
        let written = crate::persistence::with_persistent_engine_for(self.0, |e| match end {
            Ok(()) => stamp_success(&e.db, FfiSourceKind::Garmin, Utc::now().timestamp()),
            Err(halt) => halt.reason().map_or(Ok(()), |reason| {
                stamp_error(&e.db, FfiSourceKind::Garmin, reason)
            }),
        });
        if matches!(written, Some(Err(_))) {
            log::warn!("veloqrs: [garmin] the pull's end did not write");
        }
        crate::observer::notify(crate::observer::Announcement::SyncSettled);
    }

    fn completed(&self, listed: &[ListedActivity]) -> HashSet<i64> {
        crate::error::with_reader(|conn| completed_among(conn, listed))
            .ok()
            .and_then(Result::ok)
            .unwrap_or_default()
    }

    fn ingest(&self, listed: &ListedActivity, fit: &[u8]) -> Result<Ingested, IngestError> {
        // The upload switch is a settings row. `setting` reads the checkpoint
        // row, which never holds it.
        let keep_for_upload =
            crate::error::with_reader(crate::persistence::garmin_link::keeps_originals_for_upload)
                .ok()
                .and_then(Result::ok)
                .unwrap_or(false);
        super::ingest::ingest_original_in_batch(self.0, listed, fit, keep_for_upload, false)
    }

    fn finish(&self, keys: &[String]) {
        if !super::ingest::finish_batch_for(self.0, keys) {
            log::warn!("veloqrs: [garmin] a window's rides were not settled: the engine closed");
        }
    }

    fn announce(&self, listed: &ListedActivity) {
        if !crate::push::is_recent_ride(listed.start_time_gmt.as_deref(), Utc::now()) {
            return;
        }
        let key = crate::persistence::origin::garmin_source_key(listed.activity_id);
        crate::push::ready_stored_ride(self.0, &key);
        crate::push::announce_pulled_ride(
            self.0,
            &key,
            listed.activity_name.as_deref().unwrap_or_default(),
        );
    }

    fn store_vitals(&self, days: &[GarminDay]) -> bool {
        match crate::persistence::with_persistent_engine_for(self.0, |e| {
            e.store_garmin_vitals(days)
        }) {
            Some(Ok(_)) => true,
            Some(Err(e)) => {
                log::warn!("veloqrs: [garmin] wellness days did not store: {e}");
                false
            }
            None => false,
        }
    }
}

/// Every Garmin activity id the library holds complete: the originals a Garmin
/// holder names, and the activities intervals.icu serves in full that it
/// imported from Garmin. An activity it holds back as an empty stub is not
/// complete, which is what the original is downloaded to fill.
pub(crate) fn held_garmin_ids(conn: &rusqlite::Connection) -> rusqlite::Result<HashSet<i64>> {
    let mut held = HashSet::new();
    let mut served = conn.prepare_cached(
        "SELECT CAST(json_extract(b.raw, '$.external_id') AS TEXT)
         FROM activity_bodies b
         WHERE json_valid(b.raw)
           AND json_extract(b.raw, '$.source') = 'GARMIN_CONNECT'
           AND NOT EXISTS (SELECT 1 FROM activity_held_back h WHERE h.activity_id = b.activity_id)",
    )?;
    let rows = served.query_map([], |row| row.get::<_, Option<String>>(0))?;
    for external in rows {
        if let Some(id) = external?.and_then(|id| id.parse().ok()) {
            held.insert(id);
        }
    }
    for id in
        crate::persistence::ride_sources::refs_of(conn, crate::persistence::SourceKind::Garmin)?
    {
        if let Ok(id) = id.parse() {
            held.insert(id);
        }
    }
    Ok(held)
}

/// The `listed` rides the library holds complete: those [`held_garmin_ids`]
/// names, and those matching an activity intervals.icu serves in full from
/// Garmin under a file name instead of the Garmin id, by start and sport.
pub(crate) fn completed_among(
    conn: &rusqlite::Connection,
    listed: &[ListedActivity],
) -> rusqlite::Result<HashSet<i64>> {
    let held = held_garmin_ids(conn)?;
    let mut complete = HashSet::new();
    for ride in listed {
        if held.contains(&ride.activity_id)
            || crate::persistence::garmin_link::served_import_of_listed(conn, ride)?
        {
            complete.insert(ride.activity_id);
        }
    }
    Ok(complete)
}

/// A checkpoint of the Garmin source as `conn` holds it, the one reader the
/// settings screen, the library's coverage and a restore share with the pull.
pub(crate) fn checkpoint(conn: &rusqlite::Connection, key: &str) -> Option<String> {
    crate::persistence::library_sources::cursor_get(
        conn,
        crate::persistence::library_sources::FfiSourceKind::Garmin,
        key,
    )
    .ok()
    .flatten()
}

fn date_setting(store: &dyn PullStore, key: &str) -> Option<NaiveDate> {
    NaiveDate::parse_from_str(&store.setting(key)?, "%Y-%m-%d").ok()
}

fn set_date(store: &dyn PullStore, key: &str, day: NaiveDate) {
    store.set_setting(key, &day.format("%Y-%m-%d").to_string());
}

/// What the pull has done, read from the settings rows.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Progress {
    /// Originals stored from Garmin.
    pub stored: u32,
    /// The first day the backfill has finished, `None` before the first pass.
    pub reached: Option<NaiveDate>,
    /// Whether the backfill has passed the oldest ride.
    pub backfill_done: bool,
    /// Rides whose original failed on [`SKIPS_TO_GIVE_UP`] passes, which no
    /// later pass tries until the athlete retries them.
    pub given_up: u32,
}

/// The pull's progress in the library open now.
pub fn progress_now() -> Progress {
    progress(&InstallStore(0))
}

pub(crate) fn progress(store: &dyn PullStore) -> Progress {
    progress_from(&|key| store.setting(key))
}

fn progress_from(setting: &dyn Fn(&str) -> Option<String>) -> Progress {
    Progress {
        stored: setting(STORED).and_then(|n| n.parse().ok()).unwrap_or(0),
        reached: setting(CURSOR).and_then(|d| NaiveDate::parse_from_str(&d, "%Y-%m-%d").ok()),
        backfill_done: setting(BACKFILL_DONE).is_some(),
        given_up: u32::try_from(
            parse_skipped(&setting(SKIPPED).unwrap_or_default())
                .values()
                .filter(|passes| **passes >= SKIPS_TO_GIVE_UP)
                .count(),
        )
        .unwrap_or(u32::MAX),
    }
}

/// The pull as the settings screen reads it: the process's state with the
/// checkpoints on this device. `None` while no Garmin key is held, since the
/// pull is not the athlete's then.
pub(crate) fn screen_read(conn: &rusqlite::Connection) -> Option<crate::FfiGarminPull> {
    crate::net::garmin_key::GARMIN_KEY.client()?;
    let seen = progress_from(&|key| checkpoint(conn, key));
    Some(report(&state(), &seen))
}

/// [`PullState`] and [`Progress`] as the one record the screen shows.
pub(crate) fn report(state: &PullState, seen: &Progress) -> crate::FfiGarminPull {
    use crate::{FfiGarminHalt, FfiGarminPullPhase};
    let (phase, resume_at, halt) = match state {
        PullState::Idle => (FfiGarminPullPhase::Idle, None, None),
        PullState::Running => (FfiGarminPullPhase::Running, None, None),
        PullState::Done => (FfiGarminPullPhase::Done, None, None),
        PullState::Paused { until } => (
            FfiGarminPullPhase::Paused,
            Some(crate::WholeNumber(until.timestamp_millis())),
            None,
        ),
        PullState::Stopped(halt) => (
            FfiGarminPullPhase::Stopped,
            None,
            match halt {
                Halt::KeyRejected => Some(FfiGarminHalt::KeyRejected),
                Halt::Unstorable => Some(FfiGarminHalt::Unstorable),
                Halt::Unreachable | Halt::Cancelled | Halt::Paused { .. } => {
                    Some(FfiGarminHalt::Unreachable)
                }
            },
        ),
    };
    crate::FfiGarminPull {
        phase,
        resume_at,
        halt,
        stored: seen.stored,
        reached_month: seen.reached.map(|d| d.format("%Y-%m").to_string()),
        backfill_done: seen.backfill_done,
        given_up: seen.given_up,
    }
}

/// Whether an intervals.icu activity body says Garmin supplied it.
pub(crate) fn body_is_from_garmin(raw: &str) -> bool {
    serde_json::from_str::<serde_json::Value>(raw)
        .ok()
        .and_then(|body| body.get("source")?.as_str().map(|s| s == "GARMIN_CONNECT"))
        .unwrap_or(false)
}

/// How a failed Garmin call ends the pass, or `None` when only the ride it
/// was for is lost.
fn halt_of(e: &GarminError) -> Option<Halt> {
    match e {
        GarminError::KeyRejected | GarminError::KeyMalformed => Some(Halt::KeyRejected),
        GarminError::Net(NetError::Unauthorized) => Some(Halt::KeyRejected),
        GarminError::Net(NetError::Deferred { until }) => Some(Halt::Paused { until: *until }),
        GarminError::Net(NetError::RateLimited) => Some(Halt::Paused {
            until: Utc::now() + Duration::minutes(15),
        }),
        GarminError::Net(NetError::Transport(_)) => Some(Halt::Unreachable),
        GarminError::Net(_) => None,
    }
}

pub(crate) fn parse_skipped(text: &str) -> HashMap<i64, u32> {
    text.split(',')
        .filter_map(|pair| {
            let (id, passes) = pair.split_once('=')?;
            Some((id.parse().ok()?, passes.parse().ok()?))
        })
        .collect()
}

fn read_skipped(store: &dyn PullStore) -> HashMap<i64, u32> {
    parse_skipped(&store.setting(SKIPPED).unwrap_or_default())
}

/// Forget the rides given up, and the checkpoints that walked past them, so
/// the next pass lists the history again and tries each of them afresh. A ride
/// still being tried keeps its count, and so does everything stored. Changes
/// nothing when no ride is given up.
pub(crate) fn clear_given_up(store: &dyn PullStore) {
    let mut skipped = read_skipped(store);
    let before = skipped.len();
    skipped.retain(|_, passes| *passes < SKIPS_TO_GIVE_UP);
    if skipped.len() == before {
        return;
    }
    if skipped.is_empty() {
        store.delete_setting(SKIPPED);
    } else {
        write_skipped(store, &skipped);
    }
    for key in [WATERMARK, CURSOR, FLOOR, BACKFILL_DONE] {
        store.delete_setting(key);
    }
}

fn write_skipped(store: &dyn PullStore, skipped: &HashMap<i64, u32>) {
    let mut pairs: Vec<_> = skipped.iter().collect();
    pairs.sort();
    let text: Vec<String> = pairs
        .iter()
        .map(|(id, passes)| format!("{id}={passes}"))
        .collect();
    store.set_setting(SKIPPED, &text.join(","));
}

/// What a window walked.
struct Window {
    /// Whether every ride in it is stored, held, or given up. A window that is
    /// not settled owes a ride, so the checkpoint stays before it.
    settled: bool,
}

/// List `from` to `to` and store the original of each ride not yet held
/// complete. A ride whose original does not download or store is recorded and
/// tried again by later passes, up to [`SKIPS_TO_GIVE_UP`] of them. A ride
/// Garmin holds no FIT for is given up at once, and is not a failed download.
async fn pull_window(
    client: &GarminClient,
    store: &dyn PullStore,
    from: NaiveDate,
    to: NaiveDate,
    cancel: &AtomicBool,
) -> Result<Window, Halt> {
    let day = |d: NaiveDate| d.format("%Y-%m-%d").to_string();
    let listed = match client
        .list_activities(&day(from), &day(to), dispatch())
        .await
    {
        Ok(listed) => listed,
        Err(e) => return Err(halt_of(&e).unwrap_or(Halt::Unreachable)),
    };
    let held = store.completed(&listed);
    let mut stored = 0u32;
    let mut stored_keys: Vec<String> = Vec::new();
    let mut stored_rides: Vec<&ListedActivity> = Vec::new();
    let mut failures = 0u32;
    // Rides whose download failed in this pass, with the count they held
    // before it, so a pass that halts on an outage can hand the counts back.
    let mut download_failed: Vec<(i64, u32)> = Vec::new();
    let mut skipped = read_skipped(store);
    let before = skipped.clone();
    let mut settled = true;
    let mut outcome = Ok(());
    for ride in &listed {
        if cancel.load(Ordering::SeqCst) {
            outcome = Err(Halt::Cancelled);
            break;
        }
        if ride.manual_activity == Some(true) || held.contains(&ride.activity_id) {
            skipped.remove(&ride.activity_id);
            continue;
        }
        let passes = skipped.get(&ride.activity_id).copied().unwrap_or(0);
        if passes >= SKIPS_TO_GIVE_UP {
            continue;
        }
        let mut skip = |settled: &mut bool| {
            skipped.insert(ride.activity_id, passes + 1);
            *settled &= passes + 1 >= SKIPS_TO_GIVE_UP;
        };
        let fit = match client.download_original(ride.activity_id, dispatch()).await {
            Ok(Some(fit)) => fit,
            Ok(None) => {
                // Garmin answered and holds no FIT for this ride, so the ride is
                // given up on this pass rather than after the third.
                failures = 0;
                skipped.insert(ride.activity_id, SKIPS_TO_GIVE_UP);
                continue;
            }
            Err(e) => {
                if let Some(halt) = halt_of(&e) {
                    outcome = Err(halt);
                    break;
                }
                log::warn!("veloqrs: [garmin] an original did not download: {e}");
                failures += 1;
                download_failed.push((ride.activity_id, passes));
                skip(&mut settled);
                if failures >= FAILURES_TO_STOP {
                    // Five downloads in a row failing is an outage, not five
                    // bad rides, so the pass does not count against them.
                    for (id, prior) in download_failed.drain(..) {
                        if prior == 0 {
                            skipped.remove(&id);
                        } else {
                            skipped.insert(id, prior);
                        }
                    }
                    outcome = Err(Halt::Unreachable);
                    break;
                }
                continue;
            }
        };
        match store.ingest(ride, &fit) {
            Ok(Ingested::Stored { .. }) => {
                stored += 1;
                stored_keys.push(crate::persistence::origin::garmin_source_key(
                    ride.activity_id,
                ));
                stored_rides.push(ride);
                failures = 0;
                skipped.remove(&ride.activity_id);
            }
            Ok(Ingested::AlreadyStored | Ingested::Linked { .. }) => {
                failures = 0;
                skipped.remove(&ride.activity_id);
            }
            Err(IngestError::EngineClosed) => {
                outcome = Err(Halt::Unstorable);
                break;
            }
            Err(e) => {
                log::warn!("veloqrs: [garmin] an original did not store: {e}");
                skip(&mut settled);
            }
        }
    }
    if skipped != before {
        write_skipped(store, &skipped);
    }
    if !stored_keys.is_empty() {
        store.finish(&stored_keys);
        for ride in &stored_rides {
            store.announce(ride);
        }
    }
    if stored > 0 {
        let before: u32 = store
            .setting(STORED)
            .and_then(|n| n.parse().ok())
            .unwrap_or(0);
        store.set_setting(STORED, &(before + stored).to_string());
    }
    outcome.map(|()| Window { settled })
}

/// One pass: the days since the watermark, then the trailing week of wellness,
/// then the backfill as far as it goes, then the year-by-year wellness
/// backfill. `Ok` is everything walked, or stopped short at a window that
/// still owes a ride; a `Halt` leaves the checkpoints where they are, and the
/// next pass goes on from them. A failure of the wellness steps ends them
/// alone, and only a pause or a stop ends the pass.
pub(crate) async fn run_pass(
    client: &GarminClient,
    store: &dyn PullStore,
    today: NaiveDate,
    cancel: &AtomicBool,
) -> Result<(), Halt> {
    let from = match date_setting(store, WATERMARK) {
        Some(watermark) => watermark - Duration::days(OVERLAP_DAYS),
        None => today - Duration::days(FIRST_WINDOW_DAYS),
    };
    let recent = pull_window(client, store, from, today, cancel).await?;
    if date_setting(store, WATERMARK).is_none() {
        start_backfill_at(store, from);
    }
    if recent.settled {
        set_date(store, WATERMARK, today);
    }
    let trailing = pull_trailing_wellness(client, store, today).await;
    let trailing_done = trailing.is_ok();
    wellness_step_ends_pass(trailing)?;
    backfill(client, store, today, cancel).await?;
    if !trailing_done {
        return Ok(());
    }
    wellness_step_ends_pass(pull_wellness_backfill(client, store, today, cancel).await)
}

/// The wellness step ends alone on a failure of its own, and a pause or a stop
/// ends the pass. A step that fails leaves its cursor where it was, and the
/// next pass goes on from there.
fn wellness_step_ends_pass(step: Result<(), Halt>) -> Result<(), Halt> {
    match step {
        Err(halt @ (Halt::Paused { .. } | Halt::Cancelled)) => Err(halt),
        Err(halt) => {
            log::warn!("veloqrs: [garmin] the wellness step stopped: {halt:?}");
            Ok(())
        }
        Ok(()) => Ok(()),
    }
}

/// Ask Garmin for the wellness of `from` to `to` and store it. Answers whether
/// any day carried a figure.
async fn pull_wellness_days(
    client: &GarminClient,
    store: &dyn PullStore,
    from: NaiveDate,
    to: NaiveDate,
) -> Result<bool, Halt> {
    let day = |d: NaiveDate| d.format("%Y-%m-%d").to_string();
    let days = client
        .wellness_days(&day(from), &day(to), dispatch())
        .await
        .map_err(|e| halt_of(&e).unwrap_or(Halt::Unreachable))?;
    let days: Vec<GarminDay> = days.into_iter().filter(holds_a_figure).collect();
    if !days.is_empty() && !store.store_vitals(&days) {
        return Err(Halt::Unstorable);
    }
    Ok(!days.is_empty())
}

fn holds_a_figure(day: &GarminDay) -> bool {
    [
        day.resting_hr,
        day.hrv,
        day.sleep_secs,
        day.sleep_score,
        day.weight_kg,
        day.body_fat,
        day.vo2max,
        day.steps,
    ]
    .iter()
    .any(Option::is_some)
}

/// The trailing week of wellness, asked for on every pass before the backfill.
async fn pull_trailing_wellness(
    client: &GarminClient,
    store: &dyn PullStore,
    today: NaiveDate,
) -> Result<(), Halt> {
    let week_from = today - Duration::days(WELLNESS_TRAILING_DAYS - 1);
    pull_wellness_days(client, store, week_from, today)
        .await
        .map(|_| ())
}

/// The wellness backfill: one year of it before the cursor, ending after two
/// empty years in a row or at the oldest ride's day. A halt leaves the cursor
/// where it was, and the next pass asks for the same year again.
async fn pull_wellness_backfill(
    client: &GarminClient,
    store: &dyn PullStore,
    today: NaiveDate,
    cancel: &AtomicBool,
) -> Result<(), Halt> {
    if store.setting(WELLNESS_DONE).is_some() {
        return Ok(());
    }
    if cancel.load(Ordering::SeqCst) {
        return Err(Halt::Cancelled);
    }
    let week_from = today - Duration::days(WELLNESS_TRAILING_DAYS - 1);
    let reached = date_setting(store, WELLNESS_CURSOR).unwrap_or(week_from);
    let floor = date_setting(store, FLOOR);
    let end = reached - Duration::days(1);
    if floor.is_some_and(|floor| end < floor) {
        store.set_setting(WELLNESS_DONE, "1");
        return Ok(());
    }
    let year_from = end - Duration::days(WELLNESS_YEAR_DAYS - 1);
    let start = floor.map_or(year_from, |floor| year_from.max(floor));
    let answered = pull_wellness_days(client, store, start, end).await?;
    set_date(store, WELLNESS_CURSOR, start);
    let empty_years = if answered {
        0
    } else {
        store
            .setting(WELLNESS_EMPTY_YEARS)
            .and_then(|n| n.parse::<u32>().ok())
            .unwrap_or(0)
            + 1
    };
    if empty_years >= WELLNESS_EMPTY_YEARS_TO_STOP || floor.is_some_and(|floor| start <= floor) {
        store.set_setting(WELLNESS_DONE, "1");
    } else {
        store.set_setting(WELLNESS_EMPTY_YEARS, &empty_years.to_string());
    }
    Ok(())
}

/// With no watermark, no window has yet carried the checkpoints forward, so
/// the backfill starts from the window this pass listed. Called only after
/// that window lists, so a pass that halts first leaves the cursor as it was.
fn start_backfill_at(store: &dyn PullStore, from: NaiveDate) {
    set_date(store, CURSOR, from);
}

/// The local day of the oldest ride Garmin holds, from one listing of its
/// whole history. `None` when Garmin lists nothing.
async fn oldest_ride_day(
    client: &GarminClient,
    today: NaiveDate,
) -> Result<Option<NaiveDate>, Halt> {
    let listed = client
        .list_activities(
            HISTORY_START,
            &today.format("%Y-%m-%d").to_string(),
            dispatch(),
        )
        .await
        .map_err(|e| halt_of(&e).unwrap_or(Halt::Unreachable))?;
    Ok(listed
        .iter()
        .filter_map(|l| {
            let local = l.start_time_local.as_deref()?;
            NaiveDate::parse_from_str(local.get(..10)?, "%Y-%m-%d").ok()
        })
        .min())
}

async fn backfill(
    client: &GarminClient,
    store: &dyn PullStore,
    today: NaiveDate,
    cancel: &AtomicBool,
) -> Result<(), Halt> {
    while store.setting(BACKFILL_DONE).is_none() {
        if cancel.load(Ordering::SeqCst) {
            return Err(Halt::Cancelled);
        }
        let Some(reached) = date_setting(store, CURSOR) else {
            return Ok(());
        };
        let floor = match date_setting(store, FLOOR) {
            Some(floor) => floor,
            None => match oldest_ride_day(client, today).await? {
                Some(floor) => {
                    set_date(store, FLOOR, floor);
                    floor
                }
                None => {
                    store.set_setting(BACKFILL_DONE, "1");
                    break;
                }
            },
        };
        let end = reached - Duration::days(1);
        if end < floor {
            store.set_setting(BACKFILL_DONE, "1");
            break;
        }
        let start = end.with_day(1).unwrap_or(end);
        let window = pull_window(client, store, start, end, cancel).await?;
        if !window.settled {
            return Ok(());
        }
        set_date(store, CURSOR, start);
    }
    Ok(())
}

/// Sleep out `until`, in steps a stop is heard within. `false` when stopped.
async fn wait_out(until: DateTime<Utc>, cancel: &AtomicBool) -> bool {
    let mut left = (until - Utc::now()).to_std().unwrap_or_default();
    while !left.is_zero() {
        if cancel.load(Ordering::SeqCst) {
            return false;
        }
        if RESUME_NOW.swap(false, Ordering::SeqCst) {
            return true;
        }
        let step = left.min(WAIT_STEP);
        crate::net::governor::pause(step).await;
        left -= step;
    }
    !cancel.load(Ordering::SeqCst)
}

/// [`run_pass`] again after each pause Garmin asks for, until the pull is
/// done or something other than a pause stops it.
pub(crate) async fn run_settled(
    client: &GarminClient,
    store: &dyn PullStore,
    today: impl Fn() -> NaiveDate,
    cancel: &AtomicBool,
) -> Result<(), Halt> {
    loop {
        match run_pass(client, store, today(), cancel).await {
            Err(Halt::Paused { until }) => {
                set_state(PullState::Paused { until });
                if !wait_out(until, cancel).await {
                    return Err(Halt::Cancelled);
                }
                set_state(PullState::Running);
            }
            other => {
                store.settled(&other);
                return other;
            }
        }
    }
}

/// Holds the Garmin lane. Clears the running mark however the pass ends, a
/// panic or a refused thread included, and a state still reading Running or
/// Paused then reads Idle, since no verdict was reached.
struct Active {
    _claim: crate::net::writer::Claim,
}

impl Active {
    /// The lane, or who holds the library's writer claim.
    fn take() -> Result<Self, FfiWriterHolder> {
        crate::net::writer::claim(FfiWriterHolder::GarminPull).map(|_claim| Self { _claim })
    }
}

impl Drop for Active {
    fn drop(&mut self) {
        let mut state = STATE.lock_recover();
        if matches!(*state, PullState::Running | PullState::Paused { .. }) {
            *state = PullState::Idle;
        }
        drop(state);
    }
}

/// Why a pass did not start.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Refused {
    /// No Garmin key is held.
    NoKey,
    /// This holder is writing the library, a running pass included.
    Held(FfiWriterHolder),
}

/// Start a pass for the library open at `install` on a thread of its own, or
/// say why not.
pub(crate) fn start(install: u64) -> Result<(), Refused> {
    let client = crate::net::garmin_key::GARMIN_KEY
        .client()
        .ok_or(Refused::NoKey)?;
    let active = Active::take().map_err(Refused::Held)?;
    CANCEL.store(false, Ordering::SeqCst);
    RESUME_NOW.store(false, Ordering::SeqCst);
    set_state(PullState::Running);
    crate::threads::spawn_named("veloq-garmin", move || {
        let _active = active;
        let end = crate::runtime::block_on(run_settled(
            &client,
            &InstallStore(install),
            || chrono::Local::now().date_naive(),
            &CANCEL,
        ));
        set_state(match end {
            Ok(()) => PullState::Done,
            Err(Halt::Cancelled) => PullState::Idle,
            Err(halt) => PullState::Stopped(halt),
        });
    });
    Ok(())
}

/// Whether a pass holds the Garmin lane now, running or paused.
pub(crate) fn is_active() -> bool {
    crate::net::writer::holder() == Some(FfiWriterHolder::GarminPull)
}

/// Ask a paused pass to go on now rather than at the end of the pause. Garmin's
/// own hold still applies: the next request is deferred again if it has not
/// lifted.
pub(crate) fn request_resume() {
    RESUME_NOW.store(true, Ordering::SeqCst);
}

/// The athlete's pull now: a paused pass goes on at once, and a stopped or
/// idle one starts, or says why not.
pub(crate) fn pull_now(install: u64) -> Result<(), Refused> {
    if matches!(state(), PullState::Paused { .. }) {
        request_resume();
        return Ok(());
    }
    start(install)
}

/// Retry the rides given up: clear them and start a pass. Refused while a
/// pass runs or sleeps out a hold, since it reads and writes the same rows.
/// Returns whether a pass started.
pub(crate) fn retry_given_up(install: u64) -> bool {
    if is_active() || crate::net::garmin_key::GARMIN_KEY.client().is_none() {
        return false;
    }
    clear_given_up(&InstallStore(install));
    start(install).is_ok()
}

/// A webhook named `activity_id`: start a pass when the stored body says
/// Garmin supplied it. The pass keeps Garmin's pacing, which the lane owns.
pub(crate) fn pull_for_webhook(install: u64, activity_id: &str) -> bool {
    let from_garmin = crate::error::with_reader(|conn| {
        conn.query_row(
            "SELECT raw FROM activity_bodies WHERE activity_id = ?1",
            [activity_id],
            |row| row.get::<_, String>(0),
        )
        .ok()
        .is_some_and(|raw| body_is_from_garmin(&raw))
    })
    .unwrap_or(false);
    from_garmin && start(install).is_ok()
}

/// Stop the pass at its next ride. The checkpoints stay.
pub(crate) fn stop() {
    CANCEL.store(true, Ordering::SeqCst);
}

#[cfg(test)]
mod tests;
