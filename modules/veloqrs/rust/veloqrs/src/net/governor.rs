//! Networking governor: the single choke point all outbound intervals.icu
//! requests pass through.
//!
//! This module owns the transport-agnostic *policy* seams - retry backoff,
//! `Authorization` header formatting, the rate headers a response carries and
//! what a 429 was. They are pure functions so they can be unit-tested without a
//! network. Priority lanes are layered on top through `Policy`.
//!
//! It also owns the one answer to whether a request may go now: the [`Budget`]
//! every install draws on its share of the limits all of the app's users share,
//! and the cooldown after a refusal.

use crate::poison::Recover;
use std::collections::VecDeque;
use std::sync::{Arc, LazyLock, Mutex};
use std::time::{Duration, Instant};

use chrono::{DateTime, NaiveDate, TimeDelta, Utc};

mod headers;
pub use headers::*;

/// Upper bound on any exponential-backoff wait.
const MAX_BACKOFF: Duration = Duration::from_secs(8);

/// Upper bound on how long a `Retry-After` is waited out inline. A budgeted
/// governor only ever retries inline on an edge burst, whose `Retry-After` is
/// five seconds or less; anything longer sets the cooldown instead, which
/// sends nothing until it lapses rather than holding a request open.
const MAX_RETRY_AFTER: Duration = Duration::from_secs(120);

/// The least time between two Garmin requests. Garmin publishes no limit, and
/// a burst of about six back-to-back Personal API requests has been refused
/// where twelve spaced two seconds apart all passed.
pub const GARMIN_MIN_GAP: Duration = Duration::from_secs(2);

/// How long a Garmin refusal that names no `Retry-After` holds the lane the
/// first time. Each refusal in a row doubles it.
const GARMIN_HOLD_START: Duration = Duration::from_secs(15 * 60);

/// The longest the Garmin lane is held, whatever a `Retry-After` or the
/// doubling asks for.
pub(crate) const GARMIN_HOLD_MAX: Duration = Duration::from_secs(6 * 60 * 60);

/// When a Garmin request after one dispatched at `last` may go, at `now`.
pub(crate) fn garmin_slot(last: Option<Instant>, now: Instant, gap: Duration) -> Instant {
    last.map_or(now, |last| now.max(last + gap))
}

/// How long the Garmin lane is held after its `refusals`-th refusal in a row
/// (1-based): the `Retry-After` in full when Garmin sent one, otherwise
/// fifteen minutes doubling.
pub(crate) fn garmin_hold(refusals: u32, retry_after_secs: Option<u64>) -> Duration {
    let wait = match retry_after_secs {
        Some(secs) => Duration::from_secs(secs),
        None => GARMIN_HOLD_START.saturating_mul(1u32 << refusals.saturating_sub(1).min(16)),
    };
    wait.min(GARMIN_HOLD_MAX)
}

/// Where the end of the Garmin lane's hold outlives the process: read before
/// every Garmin request, so a hold an earlier process took is honoured by a
/// background check in a process of its own, and written on every refusal.
pub trait GarminHoldStore: Send + Sync {
    fn load(&self) -> Option<DateTime<Utc>>;
    fn save(&self, until: DateTime<Utc>);
}

/// What the Garmin lane's newest refusal carried and set.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct GarminRefusalNote {
    /// The seconds Garmin's `Retry-After` named, when it sent one.
    pub retry_after_secs: Option<u64>,
    /// When the hold the refusal set lifts.
    pub until: DateTime<Utc>,
}

/// The Garmin lane's running totals, read before and after a run to tell what
/// the run sent and met.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct GarminTally {
    /// Requests dispatched since the process started.
    pub sent: u64,
    /// Refusals since the process started.
    pub refused: u64,
    /// The newest refusal, if any.
    pub last_refusal: Option<GarminRefusalNote>,
}

/// What the Garmin lane has done since the process started.
#[derive(Default)]
struct GarminLane {
    /// When the last request was scheduled to go.
    last: Option<Instant>,
    /// Nothing is sent in the lane before this.
    hold_until: Option<DateTime<Utc>>,
    /// Refusals since the last success.
    refusals: u32,
    /// Requests dispatched since the last refusal.
    requests: u64,
    /// Requests dispatched since the process started, which a refusal does
    /// not reset.
    sent: u64,
    /// Refusals since the process started.
    refused: u64,
    /// The newest refusal's `Retry-After` and the end of the hold it set.
    last_refusal: Option<GarminRefusalNote>,
    /// Every slot handed out, for a test to read the spacing off.
    #[cfg(test)]
    slots: Vec<Instant>,
}

/// The one place a retry backoff, a pacing wait or a lane yield sleeps.
///
/// Tests that hold the crate lock record the wait instead of spending it, so
/// what the code asked for stays observable without the suite waiting it out.
pub(crate) async fn pause(wait: Duration) {
    #[cfg(test)]
    if crate::test_globals::record_pause(wait) {
        return;
    }
    tokio::time::sleep(wait).await;
}

/// Decide how long to wait before retrying a failed request.
///
/// The server's `Retry-After` (seconds) always wins when present - it knows its
/// own reset window. Absent that, fall back to exponential backoff. `attempt` is
/// the 1-based retry number; `rate_limited` distinguishes a 429 (longer base)
/// from a transport error.
///
/// `jitter` is a draw in `[0, 1)` and adds up to the whole wait again on top,
/// so retries from many installs refused at the same moment spread out rather
/// than arriving together. It only ever lengthens the wait: a retry never goes
/// before the server asked.
pub fn decide_backoff(
    retry_after_secs: Option<u64>,
    attempt: u32,
    rate_limited: bool,
    jitter: f64,
) -> Duration {
    let wait = if let Some(secs) = retry_after_secs {
        Duration::from_secs(secs).min(MAX_RETRY_AFTER)
    } else {
        let base_ms: u64 = if rate_limited { 500 } else { 200 };
        let shift = attempt.min(4);
        Duration::from_millis(base_ms.saturating_mul(1u64 << shift)).min(MAX_BACKOFF)
    };
    wait + wait.mul_f64(unit(jitter))
}

/// A jitter draw held to `[0, 1]`, so a caller's bad value can neither shorten
/// a wait nor multiply it.
fn unit(jitter: f64) -> f64 {
    if jitter.is_finite() {
        jitter.clamp(0.0, 1.0)
    } else {
        0.0
    }
}

/// A draw in `[0, 1)` for jitter. Not cryptographic and not meant to be: it
/// only has to differ between installs and between calls. `RandomState` is
/// seeded per process from the operating system and every `new` moves its
/// keys, so hashing nothing yields a fresh value each call without a crate.
pub fn random_unit() -> f64 {
    use std::hash::{BuildHasher, Hasher};
    let bits = std::collections::hash_map::RandomState::new()
        .build_hasher()
        .finish();
    (bits >> 11) as f64 / (1u64 << 53) as f64
}

/// The shared limits every install of the app draws on, as the application
/// publishes them. Used as the denominator when a response carries
/// `X-RateLimit-Remaining` without `X-RateLimit-Limit`.
const SHARED_LIMITS: RateWindows = RateWindows {
    fifteen_minutes: 2_500,
    daily: 8_000,
};

/// Below this share of a window left, the backfill stops drawing on it.
const LOW_REMAINING_PERCENT: u64 = 25;

/// The full rolling window, which is how long a low 15-minute figure holds the
/// backfill: the oldest request in it has left by then.
const FIFTEEN_MINUTES: chrono::TimeDelta = chrono::TimeDelta::minutes(15);

/// When the backfill may draw on the shared budget again, read from a
/// response's budget pair at `now`, or `None` when the pair is absent or
/// healthy.
///
/// Below a quarter of the day left it holds until the next midnight UTC plus
/// `day_offset`, when the daily count resets for this install. Below a quarter of the 15-minute window left it
/// holds for the window. A figure only ever holds the backfill: nothing here
/// speeds anything up, and work a user is waiting on is never gated by it.
pub fn budget_hold_until(
    budget: &RateBudget,
    now: chrono::DateTime<chrono::Utc>,
    day_offset: TimeDelta,
) -> Option<chrono::DateTime<chrono::Utc>> {
    let remaining = budget.remaining?;
    let limit = budget.limit.unwrap_or(SHARED_LIMITS);
    let low = |left: u64, of: u64| {
        of > 0 && left.saturating_mul(100) < of.saturating_mul(LOW_REMAINING_PERCENT)
    };
    if low(remaining.daily, limit.daily) {
        let tomorrow = now.date_naive().succ_opt()?;
        return Some(tomorrow.and_hms_opt(0, 0, 0)?.and_utc() + day_offset);
    }
    if low(remaining.fifteen_minutes, limit.fifteen_minutes) {
        return Some(now + FIFTEEN_MINUTES);
    }
    None
}

/// What a request is for, which decides whether the shared budget lets it go.
///
/// It is stated by the caller and is independent of the [`Lane`], which only
/// paces: the upload read-back that gates deleting a recording is paced as
/// backfill and is still work a user is waiting on.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Intent {
    /// A user is waiting on it: a tapped screen, a window a scroll or the
    /// range slider asks for, an upload and its read-back, push enrichment,
    /// a credential check. Always admitted and always counted, but for the
    /// probe a cooldown allows.
    User,
    /// The sync's own small requests: the profile slice, the census, the
    /// calendar, the newest five and the window at the head of the feed. A
    /// small allowance, and nothing at all under a cooldown.
    Sync,
    /// Work nobody is waiting on: the interval sweep, curves, elevation,
    /// streams, time streams, record restore and the history behind the
    /// newest window. Draws on the install's own share of the shared limits.
    Backfill,
    /// An activity's original file, fetched for the backup. Counted against
    /// the backfill's share and also against its own, a tenth of the day's
    /// figure, so the files cannot spend the share the other downloads draw on.
    OriginalFile,
    /// A track download of the sync's own pass over the window. Counted
    /// against the backfill's day count, but held by the install's own share:
    /// an upgrade's catch-up pace never applies to it, so the maps of new
    /// activities do not wait on the trickle.
    Track,
}

/// How a request asks for a slot: the lane it is paced in and what it is for.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Dispatch {
    pub lane: Lane,
    pub intent: Intent,
}

impl Dispatch {
    pub const fn new(lane: Lane, intent: Intent) -> Self {
        Self { lane, intent }
    }
}

/// A lane alone states the intent it has always meant: interactive work is a
/// user waiting, backfill is backfill. A caller whose purpose differs from its
/// pacing says so with [`Dispatch::new`].
impl From<Lane> for Dispatch {
    fn from(lane: Lane) -> Self {
        let intent = match lane {
            Lane::Interactive => Intent::User,
            Lane::Backfill | Lane::Garmin => Intent::Backfill,
        };
        Self { lane, intent }
    }
}

/// The budget's answer to a request.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Admission {
    /// Send it.
    Admitted,
    /// Send it as the one request a cooldown lets through to ask whether the
    /// refusal has lifted. It goes only after the `Retry-After` the refusal
    /// carried has passed, and is never retried inline. A refusal of it
    /// that carries a `Retry-After` holds for that, on the ladder; one that
    /// carries none holds everything until the daily reset.
    Probe,
    /// Send nothing before `until`. Not a failure: the work is still owed.
    Deferred { until: DateTime<Utc> },
}

/// What a refusal leaves the request that drew it to do.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AfterRefusal {
    /// An edge burst: wait its short `Retry-After` and send again.
    RetryInline,
    /// The cooldown holds until `until`. Nothing more is sent for it.
    Cooldown { until: DateTime<Utc> },
}

/// One intent's share: how many requests in any rolling fifteen minutes, if
/// the intent has a window, and how many in a budget day.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Allowance {
    pub per_fifteen_minutes: Option<u32>,
    pub per_day: Option<u32>,
}

/// The backfill's share for one install: 800 in a budget day and no window.
///
/// The day figure is the install's agreed share of the application's daily
/// limit. The upstream limit is per day, so the backfill draws it as fast as
/// the dispatch pace allows and is held only by the day's count, a cooldown
/// after a refusal and a low budget figure on a response.
pub const BACKFILL_ALLOWANCE: Allowance = Allowance {
    per_fifteen_minutes: None,
    per_day: Some(800),
};

/// The backfill's share for the one budget day on which an upgrade from a
/// catalogue cut by an earlier release runs its cutover. It replaces the day's
/// figure for that day alone and never applies again.
pub const UPGRADE_DAY_BACKFILL_SHARE: u32 = 1_500;

/// The backfill's day figure on the days after an upgrade's cutover day,
/// while the athlete has not asked for the catch-up faster. Asked faster, the
/// install's own [`BACKFILL_ALLOWANCE`] applies.
pub const UPGRADE_CATCH_UP_PER_DAY: u32 = 100;

/// The originals' share of the backfill's day figure, as a divisor: one tenth.
const ORIGINALS_SHARE_DIVISOR: u32 = 10;

/// The backfill's window while its day cap is lifted: below the 2,500 requests
/// in fifteen minutes a personal key allows, so the sync and the athlete's own
/// reads keep room beside it.
pub const LIFTED_BACKFILL_PER_FIFTEEN_MINUTES: u32 = 2_000;

/// The whole days an allowance's daily cap takes to draw `owed` requests, when
/// that is more than one day. `None` when the queue fits in what is left of
/// today, or when the allowance has no daily cap to count against.
///
/// `left_today` is what today's share still has to draw: the day's own figure
/// (larger on the upgrade day) less what the backfill has already drawn. Every
/// day after today draws the allowance's `per_day`.
pub fn days_to_draw(owed: u64, allowance: Allowance, left_today: u32) -> Option<u32> {
    let per_day = u64::from(allowance.per_day?);
    let left_today = u64::from(left_today);
    if per_day == 0 || owed <= left_today {
        return None;
    }
    let after_today = owed - left_today;
    Some(u32::try_from(1 + after_today.div_ceil(per_day)).unwrap_or(u32::MAX))
}

/// What the backfill has left to draw in a budget day whose share is `share`,
/// after `drawn` requests. Zero once the share is spent; `None` with no share.
pub fn share_left(share: Option<u32>, drawn: u32) -> Option<u32> {
    share.map(|share| share.saturating_sub(drawn))
}

/// Whether the held credential is a personal key, the only sign-in the day
/// cap may be lifted on.
fn held_key_session() -> bool {
    crate::net::sync::held_auth_kind() == Some(crate::net::sync::AuthKind::ApiKey)
}

/// The backfill's share of the budget day the process governor is in now and
/// what it has drawn so far: the upgrade day's figure while it is that day,
/// else the allowance's. The share is `None` where the backfill has no daily
/// cap.
pub fn backfill_day_today() -> (Option<u32>, u32) {
    match GOVERNOR.budget_snapshot(GOVERNOR.now()) {
        Some(seen) => (seen.backfill.per_day, seen.today.backfill),
        None => (BACKFILL_ALLOWANCE.per_day, 0),
    }
}

/// The backfill's allowance on an ordinary day, as the process governor holds
/// it now: no day figure while the day cap is lifted, the shipped allowance
/// where the governor only paces.
pub fn backfill_allowance_now() -> Allowance {
    GOVERNOR
        .backfill_allowance(GOVERNOR.now())
        .unwrap_or(BACKFILL_ALLOWANCE)
}

/// The sync's share: a full pass asks about twenty, so fifty in any fifteen
/// minutes lets two run back to back and stops a loop.
pub const SYNC_ALLOWANCE: Allowance = Allowance {
    per_fifteen_minutes: Some(50),
    per_day: None,
};

/// How often a cooldown lets one user request through to probe it.
const PROBE_INTERVAL: TimeDelta = TimeDelta::minutes(5);

/// The cooldown a refusal sets when its `Retry-After` asks for less, by how
/// many cooldowns have run since the last success.
const COOLDOWN_LADDER: [TimeDelta; 4] = [
    TimeDelta::minutes(1),
    TimeDelta::minutes(5),
    TimeDelta::minutes(15),
    TimeDelta::minutes(60),
];

/// Up to a quarter more on top of a cooldown, so installs refused together do
/// not all come back at the same second.
const COOLDOWN_JITTER: f64 = 0.25;

/// Header-less refusals in a row that read as the day's quota being spent.
const HEADERLESS_REFUSALS_TO_THE_RESET: u32 = 2;

/// The widest per-install offset on the daily reset, so every install does
/// not start its day at midnight UTC together.
const MAX_DAY_OFFSET_SECS: u32 = 30 * 60;

/// The longest a stored cooldown is believed past `now`, beside the next
/// reset. A clock changed while the app was closed must not hold it for days.
const STORED_COOLDOWN_CEILING: TimeDelta = TimeDelta::minutes(60);

/// The day's counts, per intent. The backfill's and the originals' are drawn
/// against; `backfill` includes the original files.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct DayCounts {
    pub user: u32,
    pub sync: u32,
    pub backfill: u32,
    /// Original files admitted, which are also in `backfill`.
    pub originals: u32,
}

/// What the budget keeps across a relaunch and between the processes that
/// open the library: the app, the Android workers and the iOS extension.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct StoredBudget {
    pub cooldown_until: Option<DateTime<Utc>>,
    /// The end of the `Retry-After` the last refusal carried, before which a
    /// user request is not sent as a probe.
    pub asked_until: Option<DateTime<Utc>>,
    /// The budget day the count belongs to.
    pub day: NaiveDate,
    /// Backfill requests admitted on `day`.
    pub backfill_today: u32,
    /// Original files admitted on `day`, which `backfill_today` also holds.
    pub originals_today: u32,
    /// This install's offset on the daily reset, in seconds.
    pub day_offset_secs: u32,
    /// Cooldowns since the last success, which is the ladder's rung.
    pub ladder_step: u32,
    /// The budget day that carries the upgrade share, or none while no
    /// cutover has marked one.
    pub upgrade_day: Option<NaiveDate>,
    /// Whether the athlete lifted the backfill's day cap. It is written from
    /// outside the budget, so the stored value is the one that holds.
    pub backfill_cap_lifted: bool,
    /// Whether the athlete asked for an upgrade's catch-up at the install's
    /// own daily share rather than [`UPGRADE_CATCH_UP_PER_DAY`].
    pub catch_up_faster: bool,
    /// The budget day the athlete asked original files to use what is left of
    /// the day's requests. It holds for that day alone.
    pub originals_more_day: Option<NaiveDate>,
}

/// Where the budget's state outlives the process. Read before every
/// decision, so a cooldown another process set is honoured here, and written
/// whenever the state it holds changes.
pub trait BudgetStore: Send + Sync {
    fn load(&self) -> Option<StoredBudget>;
    fn save(&self, stored: &StoredBudget);
}

/// The shared pool's budget pair as the last response that carried one read
/// it. Kept for the process only: the next response refreshes it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PoolFigure {
    pub remaining: RateWindows,
    /// The response's limit pair, or the shared limits when it sent none.
    pub limit: RateWindows,
    pub seen_at: DateTime<Utc>,
}

/// The budget at a moment, as the Developer Dashboard shows it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct BudgetSnapshot {
    /// The last budget pair a response carried, or none seen this process.
    pub pool: Option<PoolFigure>,
    /// Until when a low pool figure holds the backfill, or none.
    pub pool_hold_until: Option<DateTime<Utc>>,
    pub today: DayCounts,
    pub backfill_last_fifteen_minutes: u32,
    pub sync_last_fifteen_minutes: u32,
    pub backfill: Allowance,
    pub sync: Allowance,
    pub cooldown_until: Option<DateTime<Utc>>,
    pub next_reset: DateTime<Utc>,
    /// Successful responses that carried the remaining-budget pair.
    pub pair_responses: u32,
    /// The latest remaining-budget pair and when it arrived.
    pub last_pair: Option<(RateWindows, DateTime<Utc>)>,
    pub backfill_cap_lifted: bool,
}

/// The request budget as the Developer Dashboard shows it. Instants are
/// seconds since the epoch, the unit every other date on the surface uses.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiRequestBudget {
    pub user_today: u32,
    pub sync_today: u32,
    pub backfill_today: u32,
    pub backfill_per_day: Option<u32>,
    pub backfill_last_fifteen_minutes: u32,
    pub backfill_per_fifteen_minutes: Option<u32>,
    pub sync_last_fifteen_minutes: u32,
    pub sync_per_fifteen_minutes: Option<u32>,
    /// Until when a refusal's cooldown holds, or none.
    pub cooldown_until: Option<f64>,
    /// Requests the shared pool reported left in its 15-minute window, or
    /// none when no response has carried the pair this process.
    pub pool_remaining_fifteen_minutes: Option<u32>,
    /// Requests the shared pool reported left in its day.
    pub pool_remaining_daily: Option<u32>,
    /// The pool's 15-minute limit, as the response sent it or the shared one.
    pub pool_limit_fifteen_minutes: Option<u32>,
    /// The pool's daily limit, as the response sent it or the shared one.
    pub pool_limit_daily: Option<u32>,
    /// When the pair was read.
    pub pool_seen_at: Option<f64>,
    /// Until when a low pool figure holds the backfill, or none.
    pub pool_hold_until: Option<f64>,
    /// When this install's daily count next resets.
    pub next_reset: f64,
    /// Successful responses that carried the remaining-budget pair. The
    /// personal-key path sends none, so a count of zero beside that sign-in is
    /// expected and the budget hold never applies there.
    pub pair_responses: u32,
    /// The latest pair's rolling 15-minute figure.
    pub last_remaining_fifteen_minutes: Option<u32>,
    /// The latest pair's UTC-day figure.
    pub last_remaining_daily: Option<u32>,
    /// When the latest pair arrived.
    pub last_pair_at: Option<f64>,
    /// Whether the backfill's day cap is lifted and in force: set, and the
    /// held credential is a personal key.
    pub backfill_cap_lifted: bool,
    /// The scheme of the held credential, `"oauth"` or `"apiKey"`, or none
    /// while signed out.
    pub signed_in_with: Option<String>,
}

impl From<BudgetSnapshot> for FfiRequestBudget {
    fn from(seen: BudgetSnapshot) -> Self {
        let seconds = |at: DateTime<Utc>| at.timestamp() as f64;
        let count = |n: u64| u32::try_from(n).unwrap_or(u32::MAX);
        Self {
            user_today: seen.today.user,
            sync_today: seen.today.sync,
            backfill_today: seen.today.backfill,
            backfill_per_day: seen.backfill.per_day,
            backfill_last_fifteen_minutes: seen.backfill_last_fifteen_minutes,
            backfill_per_fifteen_minutes: seen.backfill.per_fifteen_minutes,
            sync_last_fifteen_minutes: seen.sync_last_fifteen_minutes,
            sync_per_fifteen_minutes: seen.sync.per_fifteen_minutes,
            cooldown_until: seen.cooldown_until.map(seconds),
            pool_remaining_fifteen_minutes: seen.pool.map(|p| count(p.remaining.fifteen_minutes)),
            pool_remaining_daily: seen.pool.map(|p| count(p.remaining.daily)),
            pool_limit_fifteen_minutes: seen.pool.map(|p| count(p.limit.fifteen_minutes)),
            pool_limit_daily: seen.pool.map(|p| count(p.limit.daily)),
            pool_seen_at: seen.pool.map(|p| seconds(p.seen_at)),
            pool_hold_until: seen.pool_hold_until.map(seconds),
            next_reset: seconds(seen.next_reset),
            pair_responses: seen.pair_responses,
            last_remaining_fifteen_minutes: seen
                .last_pair
                .map(|(pair, _)| u32::try_from(pair.fifteen_minutes).unwrap_or(u32::MAX)),
            last_remaining_daily: seen
                .last_pair
                .map(|(pair, _)| u32::try_from(pair.daily).unwrap_or(u32::MAX)),
            last_pair_at: seen.last_pair.map(|(_, at)| seconds(at)),
            backfill_cap_lifted: seen.backfill_cap_lifted,
            signed_in_with: None,
        }
    }
}

/// What the backfill has drawn of its daily allowance, as the sync settings
/// show it. Instants are epoch milliseconds, the unit the background jobs read
/// uses.
#[derive(Debug, Clone, Copy, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiDailyLimit {
    /// Requests the backfill has drawn in this budget day.
    /// Unit: count.
    pub used: u32,
    /// The backfill's requests for a budget day.
    /// Unit: count.
    pub per_day: u32,
    /// When this install's daily count next resets.
    /// Unit: epoch_millisecond.
    pub resets_at_ms: f64,
}

impl FfiDailyLimit {
    /// The day's figure from a budget snapshot, or `None` when the backfill has
    /// no daily cap to draw against.
    pub fn from_snapshot(seen: &BudgetSnapshot) -> Option<Self> {
        Some(Self {
            used: seen.today.backfill,
            per_day: seen.backfill.per_day?,
            resets_at_ms: seen.next_reset.timestamp_millis() as f64,
        })
    }
}

/// The originals' daily figure from the process governor: what the original
/// files have drawn of their own share, or `None` where it only paces.
pub fn originals_daily_limit() -> Option<FfiDailyLimit> {
    let now = GOVERNOR.now();
    GOVERNOR.with_budget_state(now, |budget| {
        let seen = budget.snapshot(now);
        FfiDailyLimit {
            used: seen.today.originals,
            per_day: budget.originals_day_share(now),
            resets_at_ms: seen.next_reset.timestamp_millis() as f64,
        }
    })
}

/// What original files have left today, from the process governor.
pub fn originals_day() -> Option<OriginalsDay> {
    GOVERNOR.originals_day(GOVERNOR.now())
}

/// Whether the process governor holds an upgrade's catch-up at the slower pace.
pub fn catch_up_pace_holds() -> bool {
    GOVERNOR.catch_up_pace_holds(GOVERNOR.now())
}

/// Whether the catch-up runs at the faster pace while an upgrade day is stored.
pub fn catch_up_slower_offered() -> bool {
    GOVERNOR.catch_up_slower_offered(GOVERNOR.now())
}

/// The backfill's daily figure from the process governor, or `None` where it
/// only paces.
pub fn daily_limit() -> Option<FfiDailyLimit> {
    GOVERNOR
        .budget_snapshot(GOVERNOR.now())
        .and_then(|seen| FfiDailyLimit::from_snapshot(&seen))
}

/// The process governor's budget for the dashboard, or `None` where it only
/// paces.
pub fn request_budget() -> Option<FfiRequestBudget> {
    GOVERNOR.budget_snapshot(GOVERNOR.now()).map(|seen| {
        let mut budget = FfiRequestBudget::from(seen);
        budget.signed_in_with = crate::net::sync::held_auth_kind().map(|kind| match kind {
            crate::net::sync::AuthKind::OAuth => "oauth".to_string(),
            crate::net::sync::AuthKind::ApiKey => "apiKey".to_string(),
        });
        budget
    })
}

mod budget;
pub use budget::*;

/// When the oldest entry leaves a full window, or `None` while it has room.
fn window_full(recent: &VecDeque<DateTime<Utc>>, allowance: Allowance) -> Option<DateTime<Utc>> {
    let cap = allowance.per_fifteen_minutes? as usize;
    if recent.len() < cap {
        return None;
    }
    // The entry whose leaving brings the window back under its cap.
    recent
        .get(recent.len() - cap)
        .map(|oldest| *oldest + FIFTEEN_MINUTES)
}

fn day_offset(secs: u32) -> TimeDelta {
    TimeDelta::seconds(i64::from(secs.min(MAX_DAY_OFFSET_SECS)))
}

fn start_of(day: NaiveDate) -> DateTime<Utc> {
    day.and_time(chrono::NaiveTime::MIN).and_utc()
}

/// A fresh install's offset on the daily reset, from a jitter draw.
pub fn day_offset_secs(jitter: f64) -> u32 {
    (unit(jitter) * f64::from(MAX_DAY_OFFSET_SECS)) as u32 % (MAX_DAY_OFFSET_SECS + 1)
}

/// Request priority lane.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Lane {
    /// A user is waiting on this (a tapped screen, an upload).
    Interactive,
    /// Opportunistic history backfill - yields to interactive work.
    Backfill,
    /// Requests to Garmin. Paced on the shared schedule and yielding to
    /// interactive work like backfill, but a lane of its own so a Garmin pass
    /// is told apart from an intervals.icu one.
    Garmin,
}

/// Policy layered on top of the baseline pace. It decides both how long a lane
/// waits before it may dispatch and how far behind existing traffic a lane is
/// willing to queue.
pub trait Policy: Send + Sync {
    /// Extra delay to add before dispatching a request in `lane`.
    ///
    /// This lengthens the shared interval, so it slows every lane behind this
    /// request too. Use it to slow the process as a whole, never to demote one
    /// lane relative to another.
    fn pace(&self, lane: Lane) -> Duration;

    /// How far ahead the shared schedule may already run before a request in
    /// `lane` waits for it to drain instead of claiming a slot behind it.
    /// `None` never yields, which is the right answer for work a user is
    /// waiting on. Defaults to `None`.
    fn max_queue_ahead(&self, _lane: Lane) -> Option<Duration> {
        None
    }
}

/// The identity policy: no extra pacing and no yielding. Used by tests that
/// want the bare baseline pace.
pub struct NoopPolicy;

impl Policy for NoopPolicy {
    fn pace(&self, _lane: Lane) -> Duration {
        Duration::ZERO
    }
}

/// How far behind existing traffic a backfill request will queue before it
/// parks and lets the schedule drain. Two dispatch slots at the baseline pace,
/// so a lone backfill runs at full speed and a backfill competing with a tapped
/// screen steps aside within one request.
const BACKFILL_MAX_QUEUE_AHEAD: Duration = Duration::from_millis(250);

/// The shipped policy: interactive work never waits, backfill work fills the
/// gaps between it.
///
/// Yielding is expressed as a queue limit rather than as extra pace, because
/// pace lengthens the shared interval and would slow the tapped screen along
/// with the backfill. A queue limit costs the backfill request alone: it holds
/// no slot while it waits, so an interactive request that arrives meanwhile
/// takes the slot the backfill would have had.
#[derive(Default)]
pub struct YieldBackfillPolicy;

impl YieldBackfillPolicy {
    pub fn new() -> Self {
        Self
    }
}

impl Policy for YieldBackfillPolicy {
    fn pace(&self, _lane: Lane) -> Duration {
        Duration::ZERO
    }

    fn max_queue_ahead(&self, lane: Lane) -> Option<Duration> {
        match lane {
            Lane::Interactive => None,
            Lane::Backfill | Lane::Garmin => Some(BACKFILL_MAX_QUEUE_AHEAD),
        }
    }
}

mod dispatch;
pub use dispatch::*;

/// The budget of a test's process governor, on while it is held.
#[cfg(test)]
pub(crate) struct LiveBudget<'a>(&'a Governor);

#[cfg(test)]
impl Drop for LiveBudget<'_> {
    fn drop(&mut self) {
        self.0
            .budget_live
            .store(false, std::sync::atomic::Ordering::SeqCst);
        self.0.reset_budget();
    }
}

/// Longest a single request will park waiting for a busier lane to drain.
const MAX_LANE_YIELD: Duration = Duration::from_secs(60);

/// Largest sustained dispatch rate. Measured 2026-09-05 against the live API:
/// paced runs up to 25 req/s pass clean, and refusals come from a Cloudflare
/// burst allowance of about thirty requests in flight, answered with
/// `Retry-After: 1`. Eight a second is a third of that ceiling, with room for
/// the retry loop's worst case on top.
const MAX_DISPATCH_PER_SEC: u32 = 8;

/// The shared process-wide governor. Held in an `Arc` so transports clone a
/// handle to the same limiter (and tests can inject a fast local one for
/// isolation).
///
/// It carries the shipped budget, kept in the settings rows. The crate's own
/// tests share this one governor across every test in the process, so there
/// it only paces: a refusal one test provokes must not defer the next test's
/// requests. A test of the budget builds its own, or takes this one's with
/// `live_budget` for the length of the test.
pub static GOVERNOR: LazyLock<Arc<Governor>> = LazyLock::new(|| {
    let governor = Governor::new(MAX_DISPATCH_PER_SEC, Box::new(YieldBackfillPolicy::new()));
    #[cfg(not(test))]
    let governor = governor
        .with_budget(
            Budget::new(day_offset_secs(random_unit())),
            Some(Arc::new(crate::persistence::settings::RequestBudgetRows)),
            random_unit,
        )
        .with_garmin_hold(Arc::new(crate::persistence::settings::GarminHoldRow));
    #[cfg(test)]
    let governor = {
        let governor = governor.with_budget(Budget::new(0), None, random_unit);
        governor
            .budget_live
            .store(false, std::sync::atomic::Ordering::SeqCst);
        governor
    };
    Arc::new(governor)
});

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    /// Scenario: an install that has run its upgrade day, on the day after it.
    ///
    /// Expected behaviour: the catch-up draws 100 a day until the athlete asks
    /// for it faster, which returns the install's own 800. An install that never
    /// had an upgrade day keeps 800 either way.
    #[test]
    fn the_catch_up_after_the_upgrade_day_draws_a_hundred_a_day_until_asked_faster() {
        let next = at("2026-03-05T10:00:00Z");
        let mut budget = Budget::new(0);
        budget.mark_upgrade_day(at("2026-03-04T10:00:00Z"));
        assert_eq!(budget.snapshot(next).backfill.per_day, Some(100));

        budget.set_catch_up_faster(true);
        assert_eq!(budget.snapshot(next).backfill.per_day, Some(800));
        admit_n(&mut budget, Intent::Backfill, 800, next);
        assert!(matches!(
            budget.admit(Intent::Backfill, next),
            Admission::Deferred { .. }
        ));

        let mut fresh = Budget::new(0);
        assert_eq!(
            fresh.snapshot(next).backfill.per_day,
            Some(800),
            "a first sign-in's download is not an upgrade's catch-up"
        );
    }

    /// Scenario: the catch-up's hundred are spent on a day after the upgrade.
    ///
    /// Expected behaviour: a track request is still admitted against the
    /// install's own share, while the catch-up's elevation and series
    /// requests wait for the next day.
    #[test]
    fn a_track_request_is_admitted_after_the_catch_up_hundred_are_spent() {
        let next = at("2026-03-05T10:00:00Z");
        let mut budget = Budget::new(0);
        budget.mark_upgrade_day(at("2026-03-04T10:00:00Z"));
        admit_n(&mut budget, Intent::Backfill, 100, next);
        assert!(matches!(
            budget.admit(Intent::Backfill, next),
            Admission::Deferred { .. }
        ));
        assert_eq!(budget.admit(Intent::Track, next), Admission::Admitted);
        assert_eq!(budget.admit(Intent::Track, next), Admission::Admitted);

        let mut plain = Budget::new(0);
        admit_n(&mut plain, Intent::Track, 800, next);
        assert!(matches!(
            plain.admit(Intent::Track, next),
            Admission::Deferred { .. }
        ));
    }

    /// Scenario: the upgrade's catch-up has drained, or the stored day came
    /// from an earlier release and nothing is owed.
    ///
    /// Expected behaviour: clearing the day returns the install's own 800, and
    /// the day is not marked again by a later read.
    #[test]
    fn clearing_the_upgrade_day_returns_the_install_share() {
        let next = at("2026-03-05T10:00:00Z");
        let mut budget = Budget::new(0);
        budget.mark_upgrade_day(at("2026-03-04T10:00:00Z"));
        assert!(budget.catch_up_pace_holds());
        budget.clear_upgrade_day();
        assert!(!budget.catch_up_pace_holds());
        assert_eq!(budget.snapshot(next).backfill.per_day, Some(800));
        assert_eq!(budget.stored(next).upgrade_day, None);
    }

    /// Expected behaviour: a personal key's lifted cap still wins over the
    /// catch-up pace, and the faster switch survives the stored round trip.
    #[test]
    fn the_faster_switch_is_stored_and_a_lifted_cap_overrides_the_pace() {
        let now = at("2026-03-05T10:00:00Z");
        let store = Arc::new(MemoryStore::default());
        let gov = Governor::new(1000, Box::new(NoopPolicy)).with_budget(
            Budget::new(0),
            Some(store.clone()),
            no_jitter,
        );
        gov.mark_upgrade_day(at("2026-03-04T10:00:00Z"));
        assert!(!gov.catch_up_faster(now));
        gov.set_catch_up_faster(now, true);
        assert_eq!(store.get().map(|s| s.catch_up_faster), Some(true));
        assert!(gov.catch_up_faster(now));
        gov.set_catch_up_faster(now, false);
        assert_eq!(store.get().map(|s| s.catch_up_faster), Some(false));

        let mut budget = Budget::new(0);
        budget.mark_upgrade_day(at("2026-03-04T10:00:00Z"));
        budget.set_backfill_cap_lifted(true);
        budget.set_key_session(true);
        assert_eq!(budget.snapshot(now).backfill.per_day, None);
    }

    fn at(rfc3339: &str) -> chrono::DateTime<chrono::Utc> {
        chrono::DateTime::parse_from_rfc3339(rfc3339)
            .unwrap()
            .with_timezone(&chrono::Utc)
    }

    fn retry_after(secs: u64) -> RateBudget {
        RateBudget {
            retry_after_secs: Some(secs),
            ..RateBudget::default()
        }
    }

    fn remaining(fifteen_minutes: u64, daily: u64) -> RateBudget {
        RateBudget {
            remaining: Some(RateWindows {
                fifteen_minutes,
                daily,
            }),
            ..RateBudget::default()
        }
    }

    fn via_app(secs: u64) -> (RateBudget, Option<&'static str>) {
        (retry_after(secs), Some("1.1 Caddy"))
    }

    /// Admit `n` requests for `intent` at `now`, asserting each goes.
    fn admit_n(budget: &mut Budget, intent: Intent, n: u32, now: chrono::DateTime<chrono::Utc>) {
        for i in 0..n {
            assert_eq!(
                budget.admit(intent, now),
                Admission::Admitted,
                "request {i}"
            );
        }
    }

    #[test]
    fn a_low_daily_figure_holds_until_the_installs_own_midnight() {
        let mut budget = Budget::new(900);
        let now = at("2026-03-04T22:15:00Z");
        budget.succeeded(&remaining(2_000, 100), now);
        assert_eq!(
            budget.pool_hold_until(now),
            Some(at("2026-03-05T00:15:00Z"))
        );
        assert_eq!(
            budget.backfill_held_until(now),
            Some(at("2026-03-05T00:15:00Z")),
            "the backfill holds on the same figure"
        );
    }

    #[test]
    fn a_success_sent_before_a_refusal_leaves_its_cooldown_alone() {
        let sent = at("2026-03-04T10:00:00Z");
        let refused_at = at("2026-03-04T10:00:00Z");
        let answered = at("2026-03-04T10:00:01Z");
        let mut budget = Budget::new(0);
        let (first, before) = budget.admit_stamped(Intent::Track, sent);
        let (second, also_before) = budget.admit_stamped(Intent::Track, sent);
        assert_eq!((first, second), (Admission::Admitted, Admission::Admitted));
        let (rate, via) = via_app(600);
        let AfterRefusal::Cooldown { until } =
            budget.refused(&rate, via, b"", false, refused_at, 0.0)
        else {
            panic!("a 600 second Retry-After from the application holds");
        };
        assert_eq!(before, also_before);

        let ended = budget.succeeded_under(&remaining(900, 9_000), answered, also_before);

        assert!(!ended, "a request sent before the refusal ends nothing");
        assert_eq!(budget.cooldown_until(answered), Some(until));
        assert!(budget.asked_until(answered).is_some());
        assert_eq!(
            budget.admit(Intent::Track, answered),
            Admission::Deferred { until },
            "the next track waits out what intervals.icu asked"
        );
        assert_eq!(budget.pair_responses, 1, "its figures are still taken in");
    }

    #[test]
    fn a_probe_admitted_after_the_refusal_ends_the_cooldown() {
        let mut budget = Budget::new(0);
        let (rate, via) = via_app(60);
        budget.refused(&rate, via, b"", false, at("2026-03-04T10:00:00Z"), 1.0);
        let probe_at = at("2026-03-04T10:01:00Z");
        let (admission, generation) = budget.admit_stamped(Intent::User, probe_at);
        assert_eq!(admission, Admission::Probe);

        let ended = budget.succeeded_under(&RateBudget::default(), probe_at, generation);

        assert!(ended);
        assert_eq!(budget.cooldown_until(probe_at), None);
        assert_eq!(budget.admit(Intent::Track, probe_at), Admission::Admitted);
    }

    #[test]
    fn a_headerless_refused_probe_holds_until_the_next_midnight() {
        let mut budget = Budget::new(20 * 60);
        let now = at("2026-03-04T10:00:00Z");
        let (rate, via) = via_app(60);
        budget.refused(&rate, via, b"", false, now, 1.0);
        let probe_at = at("2026-03-04T10:01:00Z");
        assert_eq!(budget.admit(Intent::User, probe_at), Admission::Probe);
        assert_eq!(
            budget.refused(&RateBudget::default(), None, b"", true, probe_at, 0.0),
            AfterRefusal::Cooldown {
                until: at("2026-03-05T00:20:00Z")
            },
            "a probe refused with no Retry-After says the day is spent"
        );
    }

    #[test]
    fn a_user_request_inside_the_probe_interval_is_held_as_admit_holds_it() {
        let mut budget = Budget::new(0);
        let (rate, via) = via_app(3_600);
        budget.refused(&rate, via, b"", false, at("2026-03-04T10:00:00Z"), 1.0);
        let probe_at = at("2026-03-04T11:00:00Z");
        assert_eq!(budget.admit(Intent::User, probe_at), Admission::Probe);
        let inside = at("2026-03-04T11:01:00Z");
        let end = at("2026-03-04T11:05:00Z");
        assert_eq!(budget.deferred_until(Intent::User, inside), Some(end));
        assert_eq!(
            budget.admit(Intent::User, inside),
            Admission::Deferred { until: end }
        );
    }

    #[test]
    fn a_user_request_waits_out_the_retry_after_before_it_probes() {
        let mut budget = Budget::new(0);
        let (rate, via) = via_app(600);
        budget.refused(&rate, via, b"", false, at("2026-03-04T10:00:00Z"), 1.0);
        let inside = at("2026-03-04T10:02:00Z");
        let end = at("2026-03-04T10:10:00Z");
        assert_eq!(budget.deferred_until(Intent::User, inside), Some(end));
        assert_eq!(
            budget.admit(Intent::User, inside),
            Admission::Deferred { until: end }
        );
        assert_eq!(budget.admit(Intent::User, end), Admission::Probe);
    }

    fn lifted_key_budget() -> Budget {
        let mut budget = Budget::new(0);
        budget.set_backfill_cap_lifted(true);
        budget.set_key_session(true);
        budget
    }

    /// Scenario: the day cap is lifted on a key session.
    /// Expected behaviour: the 801st request of a day goes, and so does the
    /// upgrade day's 1,501st, with the window of 2,000 in fifteen minutes the
    /// only hold; the same budget unlifted defers the 801st to the reset.
    #[test]
    fn a_lifted_day_cap_admits_past_the_day_share_and_holds_at_the_window() {
        let now = at("2026-03-04T10:00:00Z");
        let mut plain = Budget::new(0);
        admit_n(&mut plain, Intent::Backfill, 800, now);
        assert_eq!(
            plain.admit(Intent::Backfill, now),
            Admission::Deferred {
                until: at("2026-03-05T00:00:00Z")
            }
        );

        let mut lifted = lifted_key_budget();
        admit_n(&mut lifted, Intent::Backfill, 2_000, now);
        assert_eq!(
            lifted.admit(Intent::Backfill, now),
            Admission::Deferred {
                until: now + FIFTEEN_MINUTES
            },
            "the 2,001st in fifteen minutes waits for the window"
        );
        let later = now + FIFTEEN_MINUTES;
        assert_eq!(lifted.admit(Intent::Backfill, later), Admission::Admitted);
        assert_eq!(lifted.snapshot(later).backfill.per_day, None);

        let mut upgrade = lifted_key_budget();
        upgrade.mark_upgrade_day(now);
        let mut t = now;
        for i in 0..1_501 {
            if i % 1_000 == 0 {
                t = now + FIFTEEN_MINUTES * (i / 1_000 + 1);
            }
            assert_eq!(
                upgrade.admit(Intent::Backfill, t),
                Admission::Admitted,
                "{i}"
            );
        }
    }

    /// Scenario: original files draw on a tenth of the backfill's day share.
    /// Expected behaviour: the 81st original file of a day waits for the reset,
    /// ordinary backfill still has the other 720 requests, and the originals
    /// count against the day's 800 as well.
    #[test]
    fn original_files_take_a_tenth_of_the_backfill_day_share() {
        let now = at("2026-03-04T10:00:00Z");
        let reset = at("2026-03-05T00:00:00Z");
        let mut budget = Budget::new(0);
        admit_n(&mut budget, Intent::OriginalFile, 80, now);
        assert_eq!(
            budget.admit(Intent::OriginalFile, now),
            Admission::Deferred { until: reset }
        );
        assert_eq!(
            budget.deferred_until(Intent::OriginalFile, now),
            Some(reset)
        );
        admit_n(&mut budget, Intent::Backfill, 720, now);
        assert_eq!(budget.today.backfill, 800);
        assert_eq!(
            budget.admit(Intent::Backfill, now),
            Admission::Deferred { until: reset }
        );
        assert_eq!(
            budget.admit(Intent::OriginalFile, reset),
            Admission::Admitted
        );
    }

    /// Expected behaviour: a track download spending the day's 800 holds the
    /// originals too, whatever the originals have drawn.
    #[test]
    fn a_spent_day_share_holds_original_files() {
        let now = at("2026-03-04T10:00:00Z");
        let mut budget = Budget::new(0);
        admit_n(&mut budget, Intent::Track, 800, now);
        assert_eq!(
            budget.admit(Intent::OriginalFile, now),
            Admission::Deferred {
                until: at("2026-03-05T00:00:00Z")
            }
        );
    }

    /// Scenario: original files are owed, and the other downloads draw first.
    /// Expected behaviour: the backfill stops at 720 of the 800, the originals
    /// then draw all 80 and the 81st waits, with the day's total at 800. With
    /// none owed the backfill draws the 800. A track download is never held
    /// back for an original, and the slower upgrade pace on a later day
    /// leaves the originals their 80.
    #[test]
    fn original_files_keep_their_tenth_of_the_day_free() {
        let now = at("2026-03-04T10:00:00Z");
        let reset = at("2026-03-05T00:00:00Z");

        let mut owed = Budget::new(0);
        owed.set_originals_owed(true);
        let mut drawn = 0;
        while owed.admit(Intent::Backfill, now) == Admission::Admitted {
            drawn += 1;
        }
        assert_eq!(drawn, 720);
        admit_n(&mut owed, Intent::OriginalFile, 79, now);
        assert_eq!(owed.admit(Intent::OriginalFile, now), Admission::Admitted);
        assert_eq!(
            owed.admit(Intent::OriginalFile, now),
            Admission::Deferred { until: reset }
        );
        assert_eq!(owed.today.originals, 80);

        let mut none = Budget::new(0);
        admit_n(&mut none, Intent::Backfill, 800, now);
        assert!(matches!(
            none.admit(Intent::Backfill, now),
            Admission::Deferred { .. }
        ));

        let mut track = Budget::new(0);
        track.set_originals_owed(true);
        admit_n(&mut track, Intent::Backfill, 720, now);
        assert!(matches!(
            track.admit(Intent::Backfill, now),
            Admission::Deferred { .. }
        ));
        assert_eq!(track.admit(Intent::Track, now), Admission::Admitted);

        let mut upgraded = Budget::new(0);
        upgraded.set_originals_owed(true);
        upgraded.mark_upgrade_day(now);
        let later = now + TimeDelta::days(1);
        admit_n(&mut upgraded, Intent::OriginalFile, 80, later);
        assert!(matches!(
            upgraded.admit(Intent::OriginalFile, later),
            Admission::Deferred { .. }
        ));
        admit_n(&mut upgraded, Intent::Backfill, 100, later);
        assert!(matches!(
            upgraded.admit(Intent::Backfill, later),
            Admission::Deferred { .. }
        ));
    }

    /// Expected behaviour: the upgrade day's share of 1,500 gives the
    /// originals 150, and the stored count is adopted by another process.
    #[test]
    fn the_originals_share_follows_the_upgrade_day_and_is_stored() {
        let now = at("2026-03-04T10:00:00Z");
        let mut budget = Budget::new(0);
        budget.mark_upgrade_day(now);
        admit_n(&mut budget, Intent::OriginalFile, 150, now);
        assert!(matches!(
            budget.admit(Intent::OriginalFile, now),
            Admission::Deferred { .. }
        ));
        let stored = budget.stored(now);
        assert_eq!(stored.originals_today, 150);
        let mut other = Budget::new(0);
        other.adopt(&stored, now);
        assert_eq!(other.today.originals, 150);
    }

    /// Expected behaviour: with the cap lifted on a key session the originals
    /// draw a tenth of the pool's daily limit as the last response reported
    /// it, or of the shared limit before any response.
    #[test]
    fn a_lifted_cap_gives_original_files_a_tenth_of_the_pool_daily_limit() {
        let now = at("2026-03-04T10:00:00Z");
        let mut shared = lifted_key_budget();
        let mut t = now;
        for i in 0..800 {
            if i % 500 == 0 {
                t = now + FIFTEEN_MINUTES * (i / 500 + 1);
            }
            assert_eq!(shared.admit(Intent::OriginalFile, t), Admission::Admitted);
        }
        assert!(matches!(
            shared.admit(Intent::OriginalFile, t),
            Admission::Deferred { until } if until == at("2026-03-05T00:00:00Z")
        ));

        let mut seen = lifted_key_budget();
        seen.pool_seen = Some(PoolFigure {
            remaining: RateWindows {
                fifteen_minutes: 2_000,
                daily: 4_000,
            },
            limit: RateWindows {
                fifteen_minutes: 2_500,
                daily: 5_000,
            },
            seen_at: now,
        });
        let mut t = now;
        for i in 0..500 {
            if i % 500 == 0 {
                t = now + FIFTEEN_MINUTES;
            }
            assert_eq!(seen.admit(Intent::OriginalFile, t), Admission::Admitted);
        }
        assert!(matches!(
            seen.admit(Intent::OriginalFile, t),
            Admission::Deferred { until } if until == at("2026-03-05T00:00:00Z")
        ));
    }

    /// Scenario: 80 originals and 300 other requests drawn, then the athlete
    /// asks for more today.
    ///
    /// Expected behaviour: the 81st original is admitted, originals stop once
    /// the day's total reaches 720, a track still goes, a second process keeps
    /// the ask for that day, and the next day returns the tenth.
    #[test]
    fn asking_for_more_originals_today_draws_to_720_and_returns_the_tenth_at_the_reset() {
        let now = at("2026-03-04T10:00:00Z");
        let mut budget = Budget::new(0);
        admit_n(&mut budget, Intent::OriginalFile, 80, now);
        admit_n(&mut budget, Intent::Backfill, 300, now);
        assert!(matches!(
            budget.admit(Intent::OriginalFile, now),
            Admission::Deferred { .. }
        ));
        assert_eq!(budget.originals_day(now).room, 340);

        budget.ask_originals_more(now);
        let mut second = Budget::new(0);
        second.adopt(&budget.stored(now), now);
        for b in [&mut budget, &mut second] {
            assert_eq!(b.admit(Intent::OriginalFile, now), Admission::Admitted);
        }
        admit_n(&mut budget, Intent::OriginalFile, 339, now);
        assert_eq!(budget.day_total(), 720);
        assert!(matches!(
            budget.admit(Intent::OriginalFile, now),
            Admission::Deferred { .. }
        ));
        assert_eq!(budget.admit(Intent::Track, now), Admission::Admitted);
        assert_eq!(budget.originals_day(now).room, 0);

        let next = at("2026-03-05T10:00:00Z");
        assert_eq!(budget.stored(next).originals_more_day, None);
        let mut after = Budget::new(0);
        after.adopt(&budget.stored(now), next);
        admit_n(&mut after, Intent::OriginalFile, 80, next);
        assert!(matches!(
            after.admit(Intent::OriginalFile, next),
            Admission::Deferred { .. }
        ));
    }

    /// Expected behaviour: with the cap lifted on a key session and the
    /// waiver set, original files draw past their tenth; the waiver does
    /// nothing without a lifted cap, and putting the cap back clears it.
    #[test]
    fn the_originals_waiver_admits_past_the_tenth_only_while_the_cap_is_lifted() {
        let now = at("2026-03-04T10:00:00Z");
        let mut waived = lifted_key_budget();
        waived.set_originals_share_waived(true);
        let mut t = now;
        for i in 0..1_500 {
            if i % 500 == 0 {
                t = now + FIFTEEN_MINUTES * (i / 500 + 1);
            }
            assert_eq!(waived.admit(Intent::OriginalFile, t), Admission::Admitted);
        }

        let mut unlifted = Budget::new(0);
        unlifted.set_key_session(true);
        unlifted.set_originals_share_waived(true);
        assert!(!unlifted.originals_share_is_waived());

        waived.set_backfill_cap_lifted(false);
        assert!(!waived.originals_share_is_waived());
        waived.set_backfill_cap_lifted(true);
        assert!(
            !waived.originals_share_is_waived(),
            "the waiver does not return with the cap"
        );
    }

    /// Expected behaviour: a lifted cap lifts neither the cooldown after a
    /// refusal nor the sync's window.
    #[test]
    fn a_lifted_day_cap_leaves_the_cooldown_and_the_sync_window() {
        let now = at("2026-03-04T10:00:00Z");
        let mut budget = lifted_key_budget();
        let (rate, via) = via_app(600);
        let until = at("2026-03-04T10:10:00Z");
        assert_eq!(
            budget.refused(&rate, via, b"", false, now, 0.0),
            AfterRefusal::Cooldown { until }
        );
        assert_eq!(
            budget.admit(Intent::Backfill, now),
            Admission::Deferred { until }
        );
        assert_eq!(budget.admit(Intent::Backfill, until), Admission::Admitted);

        let mut synced = lifted_key_budget();
        admit_n(
            &mut synced,
            Intent::Sync,
            SYNC_ALLOWANCE.per_fifteen_minutes.expect("a sync window"),
            now,
        );
        assert!(matches!(
            synced.admit(Intent::Sync, now),
            Admission::Deferred { .. }
        ));
    }

    /// Expected behaviour: the switch lifts nothing unless the held credential
    /// is a personal key, and the stored value survives a masked decision.
    #[test]
    fn the_switch_lifts_nothing_off_a_key_session_and_is_kept_in_the_store() {
        let now = at("2026-03-04T10:00:00Z");
        let store = Arc::new(MemoryStore::default());
        let gov = Governor::new(1000, Box::new(NoopPolicy)).with_budget(
            Budget::new(0),
            Some(store.clone()),
            no_jitter,
        );
        gov.lift_backfill_cap(now, true);
        assert_eq!(store.get().map(|s| s.backfill_cap_lifted), Some(true));
        // No credential is held in this process, so the cap stays.
        let seen = gov.budget_snapshot(now).expect("a budget");
        assert_eq!(seen.backfill.per_day, BACKFILL_ALLOWANCE.per_day);
        assert!(!seen.backfill_cap_lifted);
        assert_eq!(
            store.get().map(|s| s.backfill_cap_lifted),
            Some(true),
            "a decision made without a key does not erase the switch"
        );
        gov.lift_backfill_cap(now, false);
        assert_eq!(store.get().map(|s| s.backfill_cap_lifted), Some(false));
    }

    /// A store in memory, standing in for the settings rows.
    #[derive(Default)]
    struct MemoryStore {
        held: std::sync::Mutex<(Option<StoredBudget>, usize)>,
    }

    impl MemoryStore {
        fn get(&self) -> Option<StoredBudget> {
            self.held.lock().unwrap().0
        }
    }

    impl BudgetStore for MemoryStore {
        fn load(&self) -> Option<StoredBudget> {
            self.get()
        }

        fn save(&self, stored: &StoredBudget) {
            let mut held = self.held.lock().unwrap();
            held.0 = Some(*stored);
            held.1 += 1;
        }
    }

    /// Eight requests a second leaves 125 ms between dispatches. The schedule
    /// is read after the first and after the eighth, so the spacing is seen
    /// without any wait being spent: the recorder takes each pause.
    #[test]
    fn the_production_rate_advances_the_schedule_seven_intervals_across_eight() {
        let _serial = crate::test_globals::serial_global_state();
        crate::runtime::block_on(async {
            let gov = Governor::new(MAX_DISPATCH_PER_SEC, Box::new(YieldBackfillPolicy::new()));
            gov.acquire(Lane::Interactive).await;
            let first =
                (*gov.next_at.lock().unwrap()).expect("the first dispatch books the next slot");
            for _ in 1..8 {
                gov.acquire(Lane::Interactive).await;
            }
            let last = (*gov.next_at.lock().unwrap()).expect("the schedule is held");
            let advanced = last.duration_since(first);
            assert!(
                advanced >= Duration::from_millis(7 * 125),
                "eight dispatches advanced the schedule by {advanced:?}, under seven intervals of 125 ms"
            );
        });
    }

    /// Scenario: a budget restarted from what an earlier launch stored.
    ///
    /// Expected behaviour: the stored day count, the ladder step, the install's
    /// day offset and the switches are the budget's after `adopt`, and a count
    /// stored for another day is not.
    #[test]
    fn adopt_takes_the_stored_day_ladder_offset_and_switches() {
        let now = at("2026-03-04T10:00:00Z");
        let stored = StoredBudget {
            cooldown_until: Some(at("2026-03-04T10:30:00Z")),
            day: now.date_naive(),
            backfill_today: 7,
            originals_today: 3,
            day_offset_secs: 900,
            ladder_step: 2,
            asked_until: None,
            upgrade_day: None,
            backfill_cap_lifted: true,
            catch_up_faster: true,
            originals_more_day: None,
        };
        let mut budget = Budget::new(0);
        budget.adopt(&stored, now);
        assert_eq!(budget.today.backfill, 7);
        assert_eq!(budget.today.originals, 3);
        assert_eq!(budget.ladder_step, 2);
        assert_eq!(budget.day_offset, day_offset(900));
        assert_eq!(budget.cooldown_until(now), Some(at("2026-03-04T10:30:00Z")));
        assert!(budget.backfill_cap_lifted);
        assert!(budget.catch_up_faster);

        let mut other_day = Budget::new(0);
        other_day.adopt(
            &StoredBudget {
                day: now.date_naive().pred_opt().unwrap(),
                ..stored
            },
            now,
        );
        assert_eq!(other_day.today.backfill, 0);
    }

    /// Scenario: the process governor spends backfill requests, and its test
    /// budget is taken, dropped and taken again.
    ///
    /// Expected behaviour: `daily_limit` reports the spent count against the
    /// day's share, and a fresh `live_budget` starts from an empty count.
    #[test]
    fn the_daily_limit_reports_the_spent_count_and_a_fresh_budget_starts_empty() {
        {
            let _live = GOVERNOR.live_budget();
            let now = GOVERNOR.now();
            assert_eq!(GOVERNOR.admit(Intent::Backfill, now), Admission::Admitted);
            assert_eq!(GOVERNOR.admit(Intent::Backfill, now), Admission::Admitted);
            let limit = daily_limit().expect("the budget is live");
            assert_eq!(limit.used, 2);
            assert_eq!(
                Some(limit.per_day),
                BACKFILL_ALLOWANCE.per_day,
                "the day's figure is the backfill's allowance"
            );
            assert!(limit.resets_at_ms > now.timestamp_millis() as f64);
        }
        assert!(daily_limit().is_none(), "a dropped budget only paces");
        let _live = GOVERNOR.live_budget();
        assert_eq!(
            daily_limit().expect("the budget is live").used,
            0,
            "the spends of the last test are not carried over"
        );
    }

    /// Scenario: the daily line sits beside the downloads it counts, and it has
    /// to move when the governor spends a request, not only when a batch of
    /// activities is committed.
    ///
    /// Expected behaviour: a change is announced at once when the window is
    /// open, the changes behind it are held into the one announcement the
    /// window's close makes, and a read that moves no count announces nothing.
    mod the_count_notice {
        use super::*;

        use std::sync::mpsc::channel;

        #[test]
        fn a_change_inside_an_open_window_is_announced_again_when_it_closes() {
            let (tx, rx) = channel();
            let notice = CountNotice::new(Duration::from_millis(20), move || {
                let _ = tx.send(());
            });
            notice.moved();
            rx.recv_timeout(Duration::from_secs(5))
                .expect("the first change is announced at once");
            notice.moved();
            notice.moved();
            rx.recv_timeout(Duration::from_secs(5))
                .expect("the held changes are announced when the window closes");
            assert!(
                !notice.state.lock_recover().pending,
                "the close frees the next window"
            );
            assert!(
                rx.recv_timeout(Duration::from_millis(100)).is_err(),
                "two held changes are one announcement"
            );
            notice.moved();
            assert!(
                !notice.state.lock_recover().pending,
                "a change after the close opens a window rather than joining the last"
            );
        }
    }
}
