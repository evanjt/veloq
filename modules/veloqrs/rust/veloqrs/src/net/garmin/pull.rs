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
//! the library: the trailing week every pass, or back to a watermark of its own
//! when that is further, straight after the recent window and before the
//! backfill, then a year further back each pass from a cursor of its own, after
//! the backfill, until two years in a row answer empty or the oldest ride's day
//! is reached. They are stored under Garmin's own source, and the resolver alone
//! decides which source a day shows.
//!
//! All of the pass's state is in settings rows that never travel in a backup:
//! the originals they describe are on this device. The pass runs on a thread
//! of its own, never holding the engine across a request. Garmin's pace and
//! its refusals are the Garmin lane's business (`governor`): a refusal ends
//! the request deferred, the pass waits the hold out and goes on.

use super::checks::{CheckOutcome, CheckRecord, Refusal, Tally, TokenUse, Trigger};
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
/// The newest day a trailing wellness step stored a figure for. Every pass
/// asks from here, so the days between a pass and the one before it are asked
/// for even when that pass was weeks ago.
pub(crate) const WELLNESS_WATERMARK: &str = "veloq-garmin-wellness-watermark";

/// The checkpoints a pass keeps in the Garmin source's row, which a record
/// backup leaves out. Before they moved there they were settings rows, so a
/// backup written then may still name them and the restore refuses them.
pub(crate) const SETTING_KEYS: [&str; 10] = [
    WATERMARK,
    CURSOR,
    FLOOR,
    BACKFILL_DONE,
    STORED,
    SKIPPED,
    WELLNESS_CURSOR,
    WELLNESS_EMPTY_YEARS,
    WELLNESS_DONE,
    WELLNESS_WATERMARK,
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

/// The furthest back one pass asks for wellness from its watermark, so a
/// library unopened for years asks for a year and no more.
const WELLNESS_LOOK_BACK_DAYS: i64 = 365;

/// Days of wellness one pass's backfill asks for, within the 366 days Garmin
/// answers in one request.
const WELLNESS_YEAR_DAYS: i64 = 365;

/// Backfill years in a row that answer empty before the backfill ends.
const WELLNESS_EMPTY_YEARS_TO_STOP: u32 = 2;

/// Local days a light check lists, today included. A check runs every few
/// hours, so two days reach back past the one before it, and a ride Garmin
/// dates earlier is left to the full pass's overlap.
const LIGHT_CHECK_DAYS: i64 = 2;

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
    /// Store one original. Its zone times and the curves are owed to the
    /// window it belongs to, which settles them with
    /// [`PullStore::finish`] once it has walked.
    fn ingest(&self, listed: &ListedActivity, fit: &[u8]) -> Result<Ingested, IngestError>;
    /// Store an activity typed in on Garmin from its list record, which has no
    /// original to download. Settled with [`PullStore::finish`] like any other.
    fn ingest_typed(&self, listed: &ListedActivity) -> Result<Ingested, IngestError>;
    /// Follow the name, and the sport when Garmin's type for it changed, of the
    /// listed activities the library holds under their Garmin keys. What the
    /// athlete edited in Veloq is left. A held activity absent from the list is
    /// never removed. Answers how many rows changed.
    fn follow(&self, listed: &[&ListedActivity]) -> usize;
    /// Tell the feed that a window changed rides the library already held: a
    /// join that took figures or a track, or a followed name or sport. Called
    /// once for the window, and only when something changed.
    fn changed(&self);
    /// Work out what the rides stored since the last call owe the library,
    /// once for all of them.
    fn finish(&self, keys: &[String]);
    /// Tell the athlete of a ride stored in a window that has finished, when
    /// it is news.
    /// Answers whether an entry was put forward for the app to post.
    fn announce(&self, listed: &ListedActivity) -> bool;
    /// Whether the athlete has notifications on, so a check that posts
    /// nothing can say whether that is why.
    fn notifications_on(&self) -> bool {
        true
    }
    /// Keep the record of a light check that has ended.
    fn record_check(&self, _record: &CheckRecord) {}
    /// Keep the run record of a pull that has ended.
    fn record_run(&self, _run: &PullRun) {}
    /// Remember keys a pass stored, for the run record of the pull it is in.
    fn note_stored(&self, _keys: &[String]) {}
    /// The keys noted since the last call, which clears them.
    fn take_stored(&self) -> Vec<String> {
        Vec::new()
    }
    /// Store the vitals Garmin answered for these days. False when the
    /// library is gone.
    fn store_vitals(&self, days: &[GarminDay]) -> bool;
}

/// The keys each install's running pull has stored, until its run is recorded.
static STORED_IN_PULL: std::sync::LazyLock<std::sync::Mutex<HashMap<u64, Vec<String>>>> =
    std::sync::LazyLock::new(Default::default);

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

    fn note_stored(&self, keys: &[String]) {
        STORED_IN_PULL
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .entry(self.0)
            .or_default()
            .extend_from_slice(keys);
    }

    fn take_stored(&self) -> Vec<String> {
        STORED_IN_PULL
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .remove(&self.0)
            .unwrap_or_default()
    }

    fn record_run(&self, run: &PullRun) {
        let _ = crate::persistence::with_persistent_engine_for(self.0, |e| {
            record_pull_run(&e.db, run);
        });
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

    fn ingest_typed(&self, listed: &ListedActivity) -> Result<Ingested, IngestError> {
        super::ingest::ingest_typed(self.0, listed)
    }

    fn follow(&self, listed: &[&ListedActivity]) -> usize {
        super::ingest::follow_listed(self.0, listed)
    }

    fn changed(&self) {
        crate::observer::notify(crate::observer::Announcement::ActivitiesStored);
    }

    fn finish(&self, keys: &[String]) {
        if !super::ingest::finish_batch_for(self.0, keys) {
            log::warn!("veloqrs: [garmin] a window's rides were not settled: the engine closed");
            return;
        }
        // The feed re-reads on this and on nothing a Garmin-only pull raises
        // otherwise, once for the window.
        crate::observer::notify(crate::observer::Announcement::ActivitiesStored);
    }

    fn notifications_on(&self) -> bool {
        crate::push::notifications_on()
    }

    fn record_check(&self, record: &CheckRecord) {
        let written = crate::persistence::with_persistent_engine_for(self.0, |e| {
            super::checks::write(&e.db, record, super::checks::KEPT)
        });
        if !matches!(written, Some(Ok(()))) {
            log::warn!("veloqrs: [garmin] a check's record did not write");
        }
    }

    fn announce(&self, listed: &ListedActivity) -> bool {
        if !crate::push::is_recent_ride(listed.start_time_gmt.as_deref(), Utc::now()) {
            return false;
        }
        let key = crate::persistence::origin::garmin_source_key(listed.activity_id);
        let settled = crate::push::ready_stored_ride(self.0, &key);
        crate::push::announce_pulled_ride(
            self.0,
            &key,
            listed.activity_name.as_deref().unwrap_or_default(),
            crate::push::Arrival {
                path: crate::push::claims::ClaimPath::GarminPull,
                settled,
            },
        )
    }

    fn store_vitals(&self, days: &[GarminDay]) -> bool {
        match crate::persistence::with_persistent_engine_for(self.0, |e| {
            e.store_garmin_vitals(days)
        }) {
            Some(Ok(changed)) => {
                // Once for the write, and none when it moved no shown day.
                if !changed.is_empty() {
                    crate::observer::notify(crate::observer::Announcement::BodyStored {
                        kind: "wellness".to_string(),
                        activity_id: String::new(),
                    });
                }
                true
            }
            Some(Err(e)) => {
                log::warn!("veloqrs: [garmin] wellness days did not store: {e}");
                false
            }
            None => false,
        }
    }
}

/// The Garmin activity ids intervals.icu serves in full that it imported from
/// Garmin, whose originals the library may not hold.
fn served_garmin_ids(conn: &rusqlite::Connection) -> rusqlite::Result<HashSet<i64>> {
    let mut served = HashSet::new();
    let mut stmt = conn.prepare_cached(
        "SELECT CAST(json_extract(b.raw, '$.external_id') AS TEXT)
         FROM activity_bodies b
         WHERE json_valid(b.raw)
           AND json_extract(b.raw, '$.source') = 'GARMIN_CONNECT'
           AND NOT EXISTS (SELECT 1 FROM activity_held_back h WHERE h.activity_id = b.activity_id)",
    )?;
    let rows = stmt.query_map([], |row| row.get::<_, Option<String>>(0))?;
    for external in rows {
        if let Some(id) = external?.and_then(|id| id.parse().ok()) {
            served.insert(id);
        }
    }
    Ok(served)
}

/// The Garmin activity ids whose original the library holds: a Garmin holder
/// names it, or a race held on its first leg carries it.
fn original_garmin_ids(conn: &rusqlite::Connection) -> rusqlite::Result<HashSet<i64>> {
    let mut held = HashSet::new();
    for id in
        crate::persistence::ride_sources::refs_of(conn, crate::persistence::SourceKind::Garmin)?
    {
        if let Ok(id) = id.parse() {
            held.insert(id);
        }
    }
    held.extend(crate::persistence::ride_sources::merged_garmin_ids(conn)?);
    Ok(held)
}

/// Every Garmin activity id the library holds complete: the originals a Garmin
/// holder names, the activities intervals.icu serves in full that it imported
/// from Garmin, and the races held on their first leg under the key they would
/// have been stored under. An activity it holds back as an empty stub is not
/// complete, which is what the original is downloaded to fill.
#[cfg(test)]
pub(crate) fn held_garmin_ids(conn: &rusqlite::Connection) -> rusqlite::Result<HashSet<i64>> {
    let mut held = served_garmin_ids(conn)?;
    held.extend(original_garmin_ids(conn)?);
    Ok(held)
}

/// Whether a lift the phone finished while a watch followed it, and from which
/// the watch let presses go, ran while `ride` did. Intervals.icu's copy of that
/// activity does not hold the sets the phone never heard, so only the original
/// does.
fn overlaps_followed_lift_with_gap(
    conn: &rusqlite::Connection,
    ride: &ListedActivity,
) -> rusqlite::Result<bool> {
    let Some(start) = ride
        .start_time_gmt
        .as_deref()
        .and_then(|t| chrono::NaiveDateTime::parse_from_str(t, "%Y-%m-%d %H:%M:%S").ok())
        .map(|t| t.and_utc().timestamp())
    else {
        return Ok(false);
    };
    let end = start + ride.elapsed_duration.unwrap_or(0.0).round() as i64;
    conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM strength_sessions s
                        WHERE s.kind = 'finished'
                          AND EXISTS (SELECT 1 FROM strength_watch_press p
                                      WHERE p.session_id = s.id AND p.meaning = 'gap')
                          AND COALESCE(s.started_at, s.created_at) <= ?2
                          AND COALESCE(s.ended_at, s.started_at, s.created_at) >= ?1)",
        rusqlite::params![start, end],
        |row| row.get(0),
    )
}

/// The `listed` rides the library holds complete: those [`held_garmin_ids`]
/// names, and those matching an activity intervals.icu serves in full from
/// Garmin under a file name instead of the Garmin id, by start and sport. A ride
/// held only as intervals.icu serves it is not complete while it overlaps a
/// followed lift with a gap.
pub(crate) fn completed_among(
    conn: &rusqlite::Connection,
    listed: &[ListedActivity],
) -> rusqlite::Result<HashSet<i64>> {
    let originals = original_garmin_ids(conn)?;
    let served = served_garmin_ids(conn)?;
    let mut complete = HashSet::new();
    for ride in listed {
        if originals.contains(&ride.activity_id) {
            complete.insert(ride.activity_id);
            continue;
        }
        let served = served.contains(&ride.activity_id)
            || crate::persistence::garmin_link::served_import_of_listed(conn, ride)?;
        if served && !overlaps_followed_lift_with_gap(conn, ride)? {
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
/// Whether a failed call ends the pass, as [`halt_of`] says.
pub(super) fn ends_pass(e: &GarminError) -> bool {
    halt_of(e).is_some()
}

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

/// The rides no later pass tries until the athlete retries them.
fn given_up_ids(store: &dyn PullStore) -> HashSet<i64> {
    read_skipped(store)
        .into_iter()
        .filter(|(_, passes)| *passes >= SKIPS_TO_GIVE_UP)
        .map(|(id, _)| id)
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
    /// Originals stored from it.
    stored: u32,
}

/// What a light check saw of its window, kept even when the walk halts, so
/// the check's record carries what it had done by then.
#[derive(Debug, Default)]
struct Seen {
    listed: u32,
    /// Rides the library lacks that are news.
    new: u32,
    posted: u32,
    /// Seconds from each posted ride's end to its post.
    delays: Vec<i64>,
    out_of_time: bool,
}

/// How a window walks the rides it lists.
#[derive(Clone, Copy)]
struct Walk<'a> {
    seen: Option<&'a Mutex<Seen>>,
    cancel: &'a AtomicBool,
    /// Fetch only the rides that are news at this instant, those that started
    /// within [`crate::push::is_recent_ride`]'s reach of it. `None` fetches
    /// every ride the library lacks.
    news_at: Option<DateTime<Utc>>,
    /// Stop before the next ride once this has passed, keeping what is stored.
    deadline: Option<std::time::Instant>,
    /// Whether a ride that fails counts a pass toward giving it up. A light
    /// check runs many times a day, so it leaves the count to the full pass.
    counts_skips: bool,
}

impl<'a> Walk<'a> {
    /// The full pass's walk: every ride the library lacks, until stopped.
    fn full(cancel: &'a AtomicBool) -> Self {
        Self {
            seen: None,
            cancel,
            news_at: None,
            deadline: None,
            counts_skips: true,
        }
    }

    fn past_deadline(&self) -> bool {
        self.deadline
            .is_some_and(|deadline| std::time::Instant::now() >= deadline)
    }

    fn note(&self, change: impl FnOnce(&mut Seen)) {
        if let Some(seen) = self.seen {
            change(&mut seen.lock_recover());
        }
    }

    fn fetches(&self, ride: &ListedActivity) -> bool {
        self.news_at
            .is_none_or(|now| crate::push::is_recent_ride(ride.start_time_gmt.as_deref(), now))
    }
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
    walk: Walk<'_>,
) -> Result<Window, Halt> {
    let day = |d: NaiveDate| d.format("%Y-%m-%d").to_string();
    let listed = match client
        .list_activities(&day(from), &day(to), dispatch())
        .await
    {
        Ok(listed) => listed,
        Err(e) => return Err(halt_of(&e).unwrap_or(Halt::Unreachable)),
    };
    walk.note(|seen| seen.listed = u32::try_from(listed.len()).unwrap_or(u32::MAX));
    let held = store.completed(&listed);
    let mut stored = 0u32;
    let mut stored_keys: Vec<String> = Vec::new();
    let mut stored_rides: Vec<&ListedActivity> = Vec::new();
    let mut followed: Vec<&ListedActivity> = Vec::new();
    // Whether a ride joined one the library already held, which can change the
    // row's figures, track, laps and sets without storing a new one.
    let mut joined = false;
    let mut failures = 0u32;
    // Rides whose download failed in this pass, with the count they held
    // before it, so a pass that halts on an outage can hand the counts back.
    let mut download_failed: Vec<(i64, u32)> = Vec::new();
    let mut skipped = read_skipped(store);
    let before = skipped.clone();
    let mut settled = true;
    let mut outcome = Ok(());
    for ride in &listed {
        if walk.cancel.load(Ordering::SeqCst) {
            outcome = Err(Halt::Cancelled);
            break;
        }
        if held.contains(&ride.activity_id) {
            skipped.remove(&ride.activity_id);
            followed.push(ride);
            continue;
        }
        if !walk.fetches(ride) {
            continue;
        }
        walk.note(|seen| seen.new += 1);
        if walk.past_deadline() {
            walk.note(|seen| seen.out_of_time = true);
            settled = false;
            break;
        }
        let passes = skipped.get(&ride.activity_id).copied().unwrap_or(0);
        if passes >= SKIPS_TO_GIVE_UP {
            continue;
        }
        let mut skip = |settled: &mut bool| {
            skipped.insert(ride.activity_id, passes + 1);
            *settled &= passes + 1 >= SKIPS_TO_GIVE_UP;
        };
        let ingested = if ride.manual_activity == Some(true) {
            // An activity typed in on Garmin has no file: its list record is
            // all there is of it.
            store.ingest_typed(ride)
        } else {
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
            store.ingest(ride, &fit)
        };
        match ingested {
            Ok(Ingested::Stored { .. }) => {
                stored += 1;
                stored_keys.push(crate::persistence::origin::garmin_source_key(
                    ride.activity_id,
                ));
                stored_rides.push(ride);
                failures = 0;
                skipped.remove(&ride.activity_id);
            }
            Ok(ingested @ (Ingested::AlreadyStored | Ingested::Linked { .. })) => {
                joined |= matches!(ingested, Ingested::Linked { .. });
                failures = 0;
                skipped.remove(&ride.activity_id);
            }
            // A library that cannot be written fails every ride alike, so the
            // pass stops with nothing counted against this one: once there is
            // room the same rides store. A file that cannot be read is the
            // ride's own fault, and is counted below.
            Err(IngestError::EngineClosed | IngestError::Storage(_)) => {
                outcome = Err(Halt::Unstorable);
                break;
            }
            Err(e) => {
                log::warn!("veloqrs: [garmin] an original did not store: {e}");
                skip(&mut settled);
            }
        }
    }
    let renamed = if followed.is_empty() {
        0
    } else {
        store.follow(&followed)
    };
    if walk.counts_skips && skipped != before {
        write_skipped(store, &skipped);
    }
    if stored_keys.is_empty() {
        if joined || renamed > 0 {
            store.changed();
        }
    } else {
        store.note_stored(&stored_keys);
        store.finish(&stored_keys);
        for ride in &stored_rides {
            if store.announce(ride) {
                let delay = walk.news_at.and_then(|now| seconds_since_end(ride, now));
                walk.note(|seen| {
                    seen.posted += 1;
                    seen.delays.extend(delay);
                });
            }
        }
    }
    if stored > 0 {
        let before: u32 = store
            .setting(STORED)
            .and_then(|n| n.parse().ok())
            .unwrap_or(0);
        store.set_setting(STORED, &(before + stored).to_string());
    }
    outcome.map(|()| Window { settled, stored })
}

/// One pass: the days since the watermark, then the wellness since its own
/// watermark or the trailing week, then the backfill as far as it goes, then
/// the year-by-year wellness backfill. `Ok` is everything walked, or stopped
/// short at a window that still owes a ride; a `Halt` leaves the checkpoints
/// where they are, and the next pass goes on from them. A failure of the
/// wellness steps ends them alone, and only a pause or a stop ends the pass.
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
    let recent = pull_window(client, store, from, today, Walk::full(cancel)).await?;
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

/// What a light check did.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Checked {
    /// Originals it stored.
    pub stored: u32,
}

/// Seconds from the end of a listed ride, as Garmin lists it, to `now`. `None`
/// when the listing carries no start.
fn seconds_since_end(ride: &ListedActivity, now: DateTime<Utc>) -> Option<i64> {
    let start =
        chrono::NaiveDateTime::parse_from_str(ride.start_time_gmt.as_deref()?, "%Y-%m-%d %H:%M:%S")
            .ok()?
            .and_utc();
    let length = ride.elapsed_duration.or(ride.duration).unwrap_or(0.0);
    Some((now - start).num_seconds() - length as i64)
}

/// The light check a background wake runs: the last [`LIGHT_CHECK_DAYS`] local
/// days listed once, and the original of each ride the library lacks that is
/// still news at `now` downloaded, stored and announced. It walks no backfill,
/// asks for no wellness and moves neither the watermark, the backfill's
/// cursor nor a ride's count of failed passes, so the next full pass finds the
/// same rides held and goes on from where it was.
/// Garmin's hold is the lane's: a check inside one sends nothing and ends
/// paused. `deadline` stops it before its next ride, with what it stored kept,
/// settled and announced.
///
/// However it ends, one record of it goes to the store: what started it, how
/// it ended, what it sent and what Garmin answered, what it listed and
/// posted.
pub(crate) async fn light_check(
    client: &GarminClient,
    store: &dyn PullStore,
    now: DateTime<Utc>,
    today: NaiveDate,
    deadline: Option<std::time::Instant>,
    cancel: &AtomicBool,
    trigger: Trigger,
) -> Result<Checked, Halt> {
    let began = std::time::Instant::now();
    let before = client.tally();
    let seen = Mutex::new(Seen::default());
    let walk = Walk {
        seen: Some(&seen),
        cancel,
        news_at: Some(now),
        deadline,
        counts_skips: false,
    };
    let from = today - Duration::days(LIGHT_CHECK_DAYS - 1);
    let end = pull_window(client, store, from, today, walk).await;
    if let Err(halt) = &end
        && halt.reason().is_some()
    {
        store.settled(&Err(halt.clone()));
    }
    let record = check_record(&Ran {
        started_at: now,
        took: began.elapsed(),
        trigger,
        before: &before,
        after: &client.tally(),
        seen: &seen.lock_recover(),
        end: end.as_ref().map(|_| ()).map_err(Clone::clone),
        notifications_on: store.notifications_on(),
    });
    store.record_check(&record);
    end.map(|window| Checked {
        stored: window.stored,
    })
}

/// A check that has ended, as the record is made from it.
struct Ran<'a> {
    started_at: DateTime<Utc>,
    took: std::time::Duration,
    trigger: Trigger,
    /// The client's totals before the check and after it.
    before: &'a Tally,
    after: &'a Tally,
    seen: &'a Seen,
    end: Result<(), Halt>,
    notifications_on: bool,
}

/// The record of a check that has ended.
fn check_record(ran: &Ran<'_>) -> CheckRecord {
    let Ran {
        started_at,
        took,
        trigger,
        before,
        after,
        seen,
        end,
        notifications_on,
    } = ran;
    let (started_at, took, trigger) = (*started_at, *took, *trigger);
    let requests = u32::try_from(after.sent - before.sent).unwrap_or(u32::MAX);
    let refused = after.refused > before.refused;
    let refusal = after.last_refusal.filter(|_| refused).map(|note| Refusal {
        status: 429,
        request: after.request,
        retry_after_secs: note.retry_after_secs,
    });
    let outcome = match end {
        Ok(()) if seen.out_of_time => CheckOutcome::OutOfTime,
        Ok(()) if !*notifications_on => CheckOutcome::NotificationsOff,
        Ok(()) => CheckOutcome::Checked,
        Err(Halt::Paused { .. }) if refused => CheckOutcome::Refused,
        Err(Halt::Paused { .. }) => CheckOutcome::Held,
        Err(Halt::Unreachable) => CheckOutcome::Offline,
        Err(Halt::KeyRejected | Halt::Unstorable | Halt::Cancelled) => CheckOutcome::Failed,
    };
    CheckRecord {
        started_at,
        took,
        trigger,
        outcome,
        requests,
        token: (requests > 0).then_some(if after.exchanges > before.exchanges {
            TokenUse::Exchanged
        } else {
            TokenUse::Reused
        }),
        refusal,
        hold_until: match end {
            Err(Halt::Paused { until }) => Some(*until),
            _ => None,
        },
        listed: seen.listed,
        new: seen.new,
        posted: seen.posted,
        fastest_post_secs: seen.delays.iter().copied().min(),
        slowest_post_secs: seen.delays.iter().copied().max(),
    }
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

/// Ask Garmin for the wellness of `from` to `to` and store it. Answers the
/// newest day that carried a figure, if any did.
async fn pull_wellness_days(
    client: &GarminClient,
    store: &dyn PullStore,
    from: NaiveDate,
    to: NaiveDate,
) -> Result<Option<NaiveDate>, Halt> {
    let day = |d: NaiveDate| d.format("%Y-%m-%d").to_string();
    let answer = client
        .wellness_days(&day(from), &day(to), dispatch())
        .await
        .map_err(|e| halt_of(&e).unwrap_or(Halt::Unreachable))?;
    let days: Vec<GarminDay> = answer.days.into_iter().filter(holds_a_figure).collect();
    if !days.is_empty() && !store.store_vitals(&days) {
        return Err(Halt::Unstorable);
    }
    if !answer.failed.is_empty() {
        // What the answers that came back gave is kept. The days the failed
        // kinds owe are asked for again, so the caller's checkpoint stays
        // where it was.
        log::warn!(
            "veloqrs: [garmin] wellness answers failed and are owed: {}",
            answer.failed.join(", ")
        );
        return Err(Halt::Unreachable);
    }
    Ok(days
        .iter()
        .filter_map(|day| NaiveDate::parse_from_str(&day.date, "%Y-%m-%d").ok())
        .max())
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

/// The wellness of every pass before the backfill: from the trailing week, or
/// from the watermark when that is further back, up to a year back. Once the
/// step stores without error the watermark moves to the newest day that
/// carried a figure, so the days a pass away from the last one left unasked
/// are asked for on the next.
async fn pull_trailing_wellness(
    client: &GarminClient,
    store: &dyn PullStore,
    today: NaiveDate,
) -> Result<(), Halt> {
    let week_from = today - Duration::days(WELLNESS_TRAILING_DAYS - 1);
    let look_back = today - Duration::days(WELLNESS_LOOK_BACK_DAYS);
    let from = date_setting(store, WELLNESS_WATERMARK)
        .map_or(week_from, |mark| mark.min(week_from))
        .max(look_back);
    let newest = pull_wellness_days(client, store, from, today).await?;
    let held = date_setting(store, WELLNESS_WATERMARK);
    match (newest, held) {
        (Some(newest), held) => {
            set_date(
                store,
                WELLNESS_WATERMARK,
                held.map_or(newest, |m| m.max(newest)),
            );
        }
        // A pass that asked and found no figure still answered for its days,
        // so the next starts from the first of them. Without a mark it would
        // start from its own trailing week, and the days between the two
        // would be asked for by nobody.
        (None, None) => set_date(store, WELLNESS_WATERMARK, from),
        (None, Some(_)) => {}
    }
    Ok(())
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
    let answered = pull_wellness_days(client, store, start, end)
        .await?
        .is_some();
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
        let window = pull_window(client, store, start, end, Walk::full(cancel)).await?;
        if !window.settled {
            return Ok(());
        }
        set_date(store, CURSOR, start);
    }
    Ok(())
}

/// The next sleep of a hold's wait, or `None` once `until` has passed.
fn next_sleep(until: DateTime<Utc>, now: DateTime<Utc>) -> Option<std::time::Duration> {
    if until <= now {
        return None;
    }
    Some((until - now).to_std().unwrap_or(WAIT_STEP).min(WAIT_STEP))
}

/// Sleep out `until`, in steps a stop is heard within. `false` when stopped.
///
/// The time left is read from the clock at every step. A sleep does not count
/// the time the device was suspended, so counting steps down from the first
/// read would sleep past the hold's end.
async fn wait_out(
    until: DateTime<Utc>,
    cancel: &AtomicBool,
    now: impl Fn() -> DateTime<Utc>,
) -> bool {
    loop {
        if cancel.load(Ordering::SeqCst) {
            return false;
        }
        if RESUME_NOW.swap(false, Ordering::SeqCst) {
            return true;
        }
        let Some(step) = next_sleep(until, now()) else {
            return !cancel.load(Ordering::SeqCst);
        };
        crate::net::governor::pause(step).await;
    }
}

/// A pull that has ended, as its run record keeps it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct PullRun {
    pub(crate) started_at: i64,
    /// The pull's progress when it started and when it ended.
    pub(crate) before: Progress,
    pub(crate) after: Progress,
    pub(crate) end: Result<(), Halt>,
    /// The keys of the originals the pull stored.
    pub(crate) stored_keys: Vec<String>,
    /// Garmin's ids of the rides the pull gave up on.
    pub(crate) given_up: Vec<i64>,
}

/// Record a pull's run: the originals it stored, the activities it gave up on and
/// why it ended.
pub(crate) fn record_pull_run(conn: &rusqlite::Connection, run: &PullRun) {
    use crate::persistence::job_failures::FfiJobFailureReason as Reason;
    use crate::persistence::job_runs::{
        BackgroundJob, FfiRunEnd, JobRun, RunItem, RunItemRole, RunOutcome, record_job_run_items,
    };
    let (outcome, ended_because) = match &run.end {
        Ok(()) => (RunOutcome::Complete, FfiRunEnd::Finished),
        Err(Halt::Cancelled) => (RunOutcome::Stopped, FfiRunEnd::Stopped),
        Err(Halt::Paused { .. }) => (RunOutcome::Deferred, FfiRunEnd::ServerWait),
        Err(Halt::KeyRejected) => (RunOutcome::Failed, FfiRunEnd::error(Reason::SignInExpired)),
        Err(Halt::Unreachable) => (RunOutcome::Deferred, FfiRunEnd::Offline),
        Err(Halt::Unstorable) => (RunOutcome::Failed, FfiRunEnd::error(Reason::Other)),
    };
    let added = run.after.stored.saturating_sub(run.before.stored);
    let given_up = run.after.given_up.saturating_sub(run.before.given_up);
    let items: Vec<RunItem> = run
        .stored_keys
        .iter()
        .map(|key| RunItem::activity(RunItemRole::Added, key.as_str()))
        .chain(run.given_up.iter().map(|id| {
            RunItem::activity(
                RunItemRole::Failed,
                crate::persistence::origin::garmin_source_key(*id),
            )
            .with_reason(FfiRunEnd::error(Reason::Other).token())
        }))
        .collect();
    record_job_run_items(
        conn,
        &JobRun {
            job: BackgroundJob::GarminPull,
            finished_at: crate::WholeNumber(crate::persistence::attempts::now_ms()),
            outcome,
            handled: added.saturating_add(given_up),
            added,
            changed: 0,
            retired: 0,
            failed: given_up,
            ended_because: Some(ended_because),
            left: None,
        },
        Some(run.started_at),
        &items,
    );
}

/// [`run_pass`] again after each pause Garmin asks for, until the pull is
/// done or something other than a pause stops it. A pass sleeping out a pause
/// writes nothing, so it gives up the writer claim for the sleep and takes it
/// back before its next request.
async fn run_settled(
    client: &GarminClient,
    store: &dyn PullStore,
    today: impl Fn() -> NaiveDate,
    cancel: &AtomicBool,
    lane: &mut Active,
) -> Result<(), Halt> {
    let started_at = crate::persistence::attempts::now_ms();
    let before = progress(store);
    let given_before = given_up_ids(store);
    store.take_stored();
    let end = loop {
        match run_pass(client, store, today(), cancel).await {
            Err(Halt::Paused { until }) => {
                set_state(PullState::Paused { until });
                lane.release_claim();
                if !wait_out(until, cancel, Utc::now).await || !lane.reclaim(cancel).await {
                    break Err(Halt::Cancelled);
                }
                set_state(PullState::Running);
            }
            other => {
                store.settled(&other);
                break other;
            }
        }
    };
    store.record_run(&PullRun {
        started_at,
        before,
        after: progress(store),
        end: end.clone(),
        stored_keys: store.take_stored(),
        given_up: {
            let mut ids: Vec<i64> = given_up_ids(store)
                .into_iter()
                .filter(|id| !given_before.contains(id))
                .collect();
            ids.sort_unstable();
            ids
        },
    });
    end
}

/// Whether a pass holds the Garmin lane, running or sleeping out a pause. It is
/// apart from the writer claim, which a sleeping pass gives up.
static LANE: AtomicBool = AtomicBool::new(false);

/// Holds the Garmin lane, and the writer claim while the pass writes. Clears
/// the running mark however the pass ends, a panic or a refused thread
/// included, and a state still reading Running or Paused then reads Idle, since
/// no verdict was reached.
struct Active {
    claim: Option<crate::net::writer::Claim>,
}

impl Active {
    /// The lane, or who holds the library's writer claim or the lane.
    fn take() -> Result<Self, FfiWriterHolder> {
        let claim = crate::net::writer::claim(FfiWriterHolder::GarminPull)?;
        if LANE.swap(true, Ordering::SeqCst) {
            return Err(FfiWriterHolder::GarminPull);
        }
        Ok(Self { claim: Some(claim) })
    }

    /// Give up the writer claim while the pass sleeps, keeping the lane.
    fn release_claim(&mut self) {
        self.claim = None;
    }

    /// Take the writer claim back, waiting for whoever holds it. `false` when
    /// `cancel` is set first.
    async fn reclaim(&mut self, cancel: &AtomicBool) -> bool {
        loop {
            if cancel.load(Ordering::SeqCst) {
                return false;
            }
            if let Ok(claim) = crate::net::writer::claim(FfiWriterHolder::GarminPull) {
                self.claim = Some(claim);
                return true;
            }
            tokio::time::sleep(CLAIM_POLL).await;
        }
    }
}

impl Drop for Active {
    fn drop(&mut self) {
        let mut state = STATE.lock_recover();
        if matches!(*state, PullState::Running | PullState::Paused { .. }) {
            *state = PullState::Idle;
        }
        drop(state);
        LANE.store(false, Ordering::SeqCst);
    }
}

/// How often a waiter looks again for the writer claim.
const CLAIM_POLL: std::time::Duration = std::time::Duration::from_millis(100);

/// How long a restore waits for a running pass to stop at its next activity.
const RESTORE_WAIT: std::time::Duration = std::time::Duration::from_secs(60);

/// The writer claim a record restore holds. A pass it stopped starts again
/// when the restore ends.
#[derive(Debug)]
pub(crate) struct RestoreClaim {
    claim: Option<crate::net::writer::Claim>,
    restart: Option<u64>,
}

impl Drop for RestoreClaim {
    fn drop(&mut self) {
        self.claim = None;
        if let Some(install) = self.restart {
            let _ = start(install);
        }
    }
}

/// The writer claim for a record restore at `install`. A running pass is asked
/// to stop at its next activity and waited for, since its checkpoints keep
/// what it did; a pass asleep in a hold holds no claim and is not stopped.
/// Any other holder is named in the refusal.
pub(crate) async fn claim_for_restore(install: u64) -> Result<RestoreClaim, FfiWriterHolder> {
    claim_for(FfiWriterHolder::RecordRestore, install).await
}

/// The writer claim for `holder`, a bulk writer of the library at `install`
/// that may wait for the Garmin pass: the pass is asked to stop at its next
/// activity and waited for, and starts again when the returned claim drops.
pub(crate) async fn claim_for(
    holder: FfiWriterHolder,
    install: u64,
) -> Result<RestoreClaim, FfiWriterHolder> {
    use crate::net::writer::claim;
    let held = match claim(holder) {
        Ok(claim) => {
            return Ok(RestoreClaim {
                claim: Some(claim),
                restart: None,
            });
        }
        Err(held) => held,
    };
    if held != FfiWriterHolder::GarminPull {
        return Err(held);
    }
    stop();
    let deadline = std::time::Instant::now() + RESTORE_WAIT;
    loop {
        tokio::time::sleep(CLAIM_POLL).await;
        match claim(holder) {
            Ok(claim) => {
                return Ok(RestoreClaim {
                    claim: Some(claim),
                    restart: Some(install),
                });
            }
            Err(held) if std::time::Instant::now() >= deadline => return Err(held),
            Err(_) => {}
        }
    }
}

/// Why a pass did not start.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Refused {
    /// No Garmin key is held.
    NoKey,
    /// This holder is writing the library, a running pass included.
    Held(FfiWriterHolder),
    /// The athlete paused the pull, and only they lift it.
    Paused,
}

/// The setting holding the athlete's pause of the pull.
pub(crate) const PULL_HOLD_KEY: &str = "garmin_pull_hold";

/// Whether the athlete has paused the pull, read on `conn`.
pub(crate) fn paused_on(conn: &rusqlite::Connection) -> bool {
    crate::net::backfill_pass::hold_stored(conn, PULL_HOLD_KEY).unwrap_or(false)
}

/// Whether the athlete has paused the pull. Every start asks, so no trigger
/// (a sync, the webhook, a key change) walks past their pause.
fn athlete_paused() -> bool {
    crate::error::with_reader(paused_on).unwrap_or(false)
}

/// Pause the pull: store the hold and stop the pass at its next ride. The
/// checkpoints stay, so a resume goes on from the month it reached.
pub(crate) fn pause(conn: &rusqlite::Connection) {
    if crate::net::backfill_pass::store_hold(conn, PULL_HOLD_KEY).is_err() {
        log::warn!(
            "veloqrs: [garmin] the pause could not be recorded, so the next launch may start again"
        );
    }
    stop();
}

/// Lift the athlete's pause and start a pass from the checkpoints.
pub(crate) fn resume(conn: &rusqlite::Connection, install: u64) -> Result<(), Refused> {
    let _ = crate::net::backfill_pass::lift_hold(conn, PULL_HOLD_KEY);
    start(install)
}

/// Start a pass for the library open at `install` on a thread of its own, or
/// say why not.
pub(crate) fn start(install: u64) -> Result<(), Refused> {
    if athlete_paused() {
        return Err(Refused::Paused);
    }
    if wake_lapsed_hold(Utc::now()) {
        return Ok(());
    }
    let client = crate::net::garmin_key::GARMIN_KEY
        .client()
        .ok_or(Refused::NoKey)?;
    let mut active = Active::take().map_err(Refused::Held)?;
    CANCEL.store(false, Ordering::SeqCst);
    RESUME_NOW.store(false, Ordering::SeqCst);
    set_state(PullState::Running);
    crate::threads::spawn_named("veloq-garmin", move || {
        let end = crate::runtime::block_on(run_settled(
            &client,
            &InstallStore(install),
            || chrono::Local::now().date_naive(),
            &CANCEL,
            &mut active,
        ));
        set_state(match end {
            Ok(()) => PullState::Done,
            Err(Halt::Cancelled) => PullState::Idle,
            Err(halt) => PullState::Stopped(halt),
        });
        drop(active);
    });
    Ok(())
}

/// Start a light check for the library open at `install` on a thread of its
/// own, or say why not. It holds the writer claim as a pass does, and leaves
/// the pull's state as the last pass left it.
pub(crate) fn start_light(install: u64) -> Result<(), Refused> {
    let (client, active) = take_light()?;
    crate::threads::spawn_named("veloq-garmin", move || {
        let _active = active;
        if let Err(halt) = run_light(&client, install, None, Trigger::App) {
            log::warn!("veloqrs: [garmin] the light check stopped: {halt:?}");
        }
    });
    Ok(())
}

/// Run a light check for the library open at `install` on this thread, for a
/// background wake with no JavaScript, stopping before its next ride once
/// `deadline` has passed. `token` is one an earlier process exchanged and the
/// caller kept; the client takes it when it is still good. Answers the
/// check's end and the client it ran with, whose token the caller keeps.
pub(crate) fn light_check_now(
    install: u64,
    token: Option<&str>,
    deadline: std::time::Instant,
) -> Result<(Result<Checked, Halt>, std::sync::Arc<GarminClient>), Refused> {
    let (client, active) = match take_light() {
        Ok(taken) => taken,
        Err(Refused::NoKey) => {
            InstallStore(install).record_check(&CheckRecord::unsent(
                Utc::now(),
                Trigger::Background,
                CheckOutcome::NoKey,
            ));
            return Err(Refused::NoKey);
        }
        Err(refused) => return Err(refused),
    };
    if let Some(token) = token {
        client.adopt_token(token);
    }
    let end = run_light(&client, install, Some(deadline), Trigger::Background);
    drop(active);
    Ok((end, client))
}

/// The held key's client and the writer claim, or why a check cannot start.
fn take_light() -> Result<(std::sync::Arc<GarminClient>, Active), Refused> {
    if athlete_paused() {
        return Err(Refused::Paused);
    }
    let client = crate::net::garmin_key::GARMIN_KEY
        .client()
        .ok_or(Refused::NoKey)?;
    let active = Active::take().map_err(Refused::Held)?;
    CANCEL.store(false, Ordering::SeqCst);
    Ok((client, active))
}

fn run_light(
    client: &GarminClient,
    install: u64,
    deadline: Option<std::time::Instant>,
    trigger: Trigger,
) -> Result<Checked, Halt> {
    crate::runtime::block_on(light_check(
        client,
        &InstallStore(install),
        Utc::now(),
        chrono::Local::now().date_naive(),
        deadline,
        &CANCEL,
        trigger,
    ))
}

/// Whether a pass holds the Garmin lane now, running or paused.
pub(crate) fn is_active() -> bool {
    LANE.load(Ordering::SeqCst)
}

/// Ask a paused pass to go on now rather than at the end of the pause. Garmin's
/// own hold still applies: the next request is deferred again if it has not
/// lifted.
pub(crate) fn request_resume() {
    RESUME_NOW.store(true, Ordering::SeqCst);
}

/// Wake a paused pass whose hold has lapsed, so a start does not wait out the
/// rest of its step. Answers whether a pass was woken.
fn wake_lapsed_hold(now: DateTime<Utc>) -> bool {
    let lapsed = matches!(state(), PullState::Paused { until } if until <= now);
    if lapsed {
        request_resume();
    }
    lapsed
}

/// The athlete's pull now: a paused pass goes on at once, and a stopped or
/// idle one starts, or says why not.
pub(crate) fn pull_now(install: u64) -> Result<(), Refused> {
    if athlete_paused() {
        return Err(Refused::Paused);
    }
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

/// Stop the pass and wait, without holding a thread, until it has let go of
/// the lane, so nothing it would write lands after the caller's own write. A
/// pass asleep in a hold hears the stop within a step of its sleep. Answers
/// whether a pass held the lane when it was asked, so the caller can start one
/// again once it has written.
pub(crate) async fn stop_and_wait() -> bool {
    let was_active = is_active();
    stop();
    let deadline = std::time::Instant::now() + RESTORE_WAIT;
    while is_active() && std::time::Instant::now() < deadline {
        tokio::time::sleep(CLAIM_POLL).await;
    }
    was_active
}

#[cfg(test)]
mod tests;
