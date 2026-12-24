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

/// Whether the process governor holds an upgrade's catch-up at the slower pace.
pub fn catch_up_pace_holds() -> bool {
    GOVERNOR.catch_up_pace_holds(GOVERNOR.now())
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

/// One install's share of the limits every user of the app shares, and the
/// cooldown after a refusal. The one owner of whether a request may go now.
///
/// Every decision takes `now` and every random draw is handed in, so the
/// whole of it is tested without a clock.
///
/// The OAuth proxy spends the same shared budget, on the token exchange and
/// the athlete lookup at sign-in, and the device cannot see those calls. They
/// sit outside this count, which is part of why the backfill's share leaves a
/// baseline unspent.
#[derive(Debug, Clone)]
pub struct Budget {
    backfill_allowance: Allowance,
    sync_allowance: Allowance,
    day_offset: TimeDelta,
    day: Option<NaiveDate>,
    today: DayCounts,
    backfill_recent: VecDeque<DateTime<Utc>>,
    sync_recent: VecDeque<DateTime<Utc>>,
    cooldown_until: Option<DateTime<Utc>>,
    /// Counts the refusals that set a cooldown. A request carries the count it
    /// was admitted under, so a success from before the latest refusal can be
    /// told from the probe that follows it.
    refusal_generation: u64,
    /// The end of the last `Retry-After` a refusal carried.
    asked_until: Option<DateTime<Utc>>,
    ladder_step: u32,
    refusals_in_a_row: u32,
    headerless_in_a_row: u32,
    last_probe_at: Option<DateTime<Utc>>,
    /// Until when a low budget figure on a response holds the backfill.
    low_figure_until: Option<DateTime<Utc>>,
    /// The last budget pair a response carried.
    pool_seen: Option<PoolFigure>,
    /// The budget day that carries the upgrade share. Set once.
    upgrade_day: Option<NaiveDate>,
    /// Successful responses that carried the remaining-budget pair.
    pair_responses: u32,
    /// The latest remaining-budget pair and when it arrived.
    last_pair: Option<(RateWindows, DateTime<Utc>)>,
    /// The stored switch that lifts the backfill's day cap.
    backfill_cap_lifted: bool,
    /// The stored switch that returns an upgrade's catch-up to the install's
    /// own daily share.
    catch_up_faster: bool,
    /// Whether the held credential is a personal key. The switch lifts nothing
    /// on any other sign-in, since the shared pool of the OAuth application
    /// is not the athlete's to spend.
    key_session: bool,
    /// Whether original files may draw past their tenth of the day's figure
    /// for this process. Never stored, so a restart returns to the tenth.
    originals_share_waived: bool,
}

impl Budget {
    /// The shipped allowances, with the daily reset `day_offset_secs` after
    /// midnight UTC, held to thirty minutes.
    pub fn new(day_offset_secs: u32) -> Self {
        Self::with_allowances(BACKFILL_ALLOWANCE, SYNC_ALLOWANCE, day_offset_secs)
    }

    pub fn with_allowances(backfill: Allowance, sync: Allowance, day_offset_secs: u32) -> Self {
        Self {
            backfill_allowance: backfill,
            sync_allowance: sync,
            day_offset: day_offset(day_offset_secs),
            day: None,
            today: DayCounts::default(),
            backfill_recent: VecDeque::new(),
            sync_recent: VecDeque::new(),
            cooldown_until: None,
            refusal_generation: 0,
            asked_until: None,
            ladder_step: 0,
            refusals_in_a_row: 0,
            headerless_in_a_row: 0,
            last_probe_at: None,
            low_figure_until: None,
            pool_seen: None,
            pair_responses: 0,
            last_pair: None,
            upgrade_day: None,
            backfill_cap_lifted: false,
            catch_up_faster: false,
            key_session: false,
            originals_share_waived: false,
        }
    }

    /// Waive, for this process only, the originals' tenth of the day's
    /// figure. It takes effect only while the day cap is lifted on a key
    /// session, and putting the cap back clears it.
    pub fn set_originals_share_waived(&mut self, waived: bool) {
        self.originals_share_waived = waived;
    }

    /// Whether the originals' tenth is waived and in force.
    pub fn originals_share_is_waived(&self) -> bool {
        self.originals_share_waived && self.backfill_cap_is_lifted()
    }

    /// Set the stored switch that lifts the backfill's day cap.
    pub fn set_backfill_cap_lifted(&mut self, lifted: bool) {
        self.backfill_cap_lifted = lifted;
        if !lifted {
            self.originals_share_waived = false;
        }
    }

    /// Set the stored switch that returns an upgrade's catch-up to the
    /// install's own daily share.
    pub fn set_catch_up_faster(&mut self, faster: bool) {
        self.catch_up_faster = faster;
    }

    /// Say whether the held credential is a personal key.
    pub fn set_key_session(&mut self, key_session: bool) {
        self.key_session = key_session;
    }

    /// Whether the day cap is lifted and in force.
    pub fn backfill_cap_is_lifted(&self) -> bool {
        self.backfill_cap_lifted && self.key_session
    }

    /// Whether an upgrade's catch-up draws at [`UPGRADE_CATCH_UP_PER_DAY`]: the
    /// pace the athlete can ask to lift. A lifted cap or the faster pace
    /// already asked for ends it.
    pub fn catch_up_pace_holds(&self) -> bool {
        !self.backfill_cap_is_lifted() && self.upgrade_day.is_some() && !self.catch_up_faster
    }

    /// The backfill's allowance as it stands: the shipped one, or while the day
    /// cap is lifted no day figure and a fifteen-minute window.
    ///
    /// A lifted cap does not lift the cooldown after a refusal, the ladder,
    /// `Retry-After`, the low budget figure on a response or the sync's
    /// window. The upstream's own refusal still holds the lane.
    fn backfill_allowance_today(&self) -> Allowance {
        self.backfill_allowance_for(true)
    }

    /// The backfill's allowance for a request that is `catch_up` work or not.
    /// Only catch-up work (elevation, series, originals) draws at the upgrade
    /// pace; a track download draws on the install's own share.
    fn backfill_allowance_for(&self, catch_up: bool) -> Allowance {
        if self.backfill_cap_is_lifted() {
            Allowance {
                per_fifteen_minutes: Some(LIFTED_BACKFILL_PER_FIFTEEN_MINUTES),
                per_day: None,
            }
        } else if catch_up && self.upgrade_day.is_some() && !self.catch_up_faster {
            Allowance {
                per_day: self
                    .backfill_allowance
                    .per_day
                    .map(|per_day| per_day.min(UPGRADE_CATCH_UP_PER_DAY)),
                ..self.backfill_allowance
            }
        } else {
            self.backfill_allowance
        }
    }

    /// Give the budget day `now` falls in the upgrade share. It marks once
    /// per install: a day already marked, on any date, is left as it is, so the
    /// share never applies to a second day.
    pub fn mark_upgrade_day(&mut self, now: DateTime<Utc>) {
        self.roll(now);
        if self.upgrade_day.is_none() {
            self.upgrade_day = Some(self.budget_day(now));
        }
    }

    /// End the upgrade share: the catch-up it paced has drained, or the day
    /// was stored by an earlier release and nothing is owed.
    pub fn clear_upgrade_day(&mut self) {
        self.upgrade_day = None;
    }

    /// The backfill's day figure on the budget day `now` falls in.
    fn backfill_day_share(&self, now: DateTime<Utc>) -> Option<u32> {
        self.backfill_day_share_for(now, true)
    }

    fn backfill_day_share_for(&self, now: DateTime<Utc>, catch_up: bool) -> Option<u32> {
        let per_day = self.backfill_allowance_for(catch_up).per_day?;
        if self.upgrade_day == Some(self.budget_day(now)) {
            Some(per_day.max(UPGRADE_DAY_BACKFILL_SHARE))
        } else {
            Some(per_day)
        }
    }

    /// The budget day `now` falls in: the UTC date, starting at this install's
    /// offset past midnight.
    fn budget_day(&self, now: DateTime<Utc>) -> NaiveDate {
        (now - self.day_offset).date_naive()
    }

    /// When the budget day `now` falls in ends and the daily count resets.
    pub fn next_reset(&self, now: DateTime<Utc>) -> DateTime<Utc> {
        start_of(self.budget_day(now).succ_opt().unwrap_or(NaiveDate::MAX)) + self.day_offset
    }

    /// The next midnight UTC after `now`, plus this install's offset.
    fn next_midnight(&self, now: DateTime<Utc>) -> DateTime<Utc> {
        start_of(now.date_naive().succ_opt().unwrap_or(NaiveDate::MAX)) + self.day_offset
    }

    /// Start a new day's counts when `now` has moved into one, and forget the
    /// fifteen-minute entries that have left the window.
    fn roll(&mut self, now: DateTime<Utc>) {
        let day = self.budget_day(now);
        if self.day != Some(day) {
            self.day = Some(day);
            self.today = DayCounts::default();
        }
        let horizon = now - FIFTEEN_MINUTES;
        for recent in [&mut self.backfill_recent, &mut self.sync_recent] {
            // A clock moved back leaves entries ahead of now. They are kept,
            // which only ever defers, and leave once their fifteen minutes
            // have passed by the new clock.
            while recent.front().is_some_and(|at| *at <= horizon) {
                recent.pop_front();
            }
        }
    }

    /// Until when a request for `intent` would be deferred at `now`, without
    /// counting or sending anything. `None` when it would go. A user request is
    /// deferred inside a cooldown before the `Retry-After` it carried has
    /// passed, and after that one probe goes per probe interval.
    pub fn deferred_until(&mut self, intent: Intent, now: DateTime<Utc>) -> Option<DateTime<Utc>> {
        self.roll(now);
        if let Some(until) = self.cooldown_until.filter(|until| *until > now) {
            return match intent {
                Intent::User => self.user_hold_in_cooldown(now, until),
                _ => Some(until),
            };
        }
        match intent {
            Intent::User => None,
            Intent::Sync => window_full(&self.sync_recent, self.sync_allowance),
            Intent::Backfill => self.backfill_held_until(now),
            Intent::Track => self.backfill_held_until_for(now, false),
            Intent::OriginalFile => self.original_files_held_until(now),
        }
    }

    /// Until when a user request is held inside a cooldown that ends at
    /// `until`: the `Retry-After` the refusal carried, then the interval since
    /// the last probe. `None` means it may go as the probe. The one verdict
    /// behind both `admit` and `deferred_until`.
    fn user_hold_in_cooldown(
        &self,
        now: DateTime<Utc>,
        until: DateTime<Utc>,
    ) -> Option<DateTime<Utc>> {
        if let Some(asked) = self.asked_until(now) {
            return Some(asked.min(until));
        }
        self.last_probe_at
            .filter(|last| now < *last + PROBE_INTERVAL)
            .map(|last| (last + PROBE_INTERVAL).min(until))
    }

    /// Until when the backfill's own share holds it at `now`: a low budget
    /// figure, the day's count, or a full fifteen-minute window where the
    /// allowance has one.
    fn backfill_held_until(&self, now: DateTime<Utc>) -> Option<DateTime<Utc>> {
        self.backfill_held_until_for(now, true)
    }

    fn backfill_held_until_for(&self, now: DateTime<Utc>, catch_up: bool) -> Option<DateTime<Utc>> {
        let low_figure = self.pool_hold_until(now);
        [
            low_figure,
            self.backfill_day_share_for(now, catch_up)
                .filter(|share| self.today.backfill >= *share)
                .map(|_| self.next_reset(now)),
            window_full(&self.backfill_recent, self.backfill_allowance_for(catch_up)),
        ]
        .into_iter()
        .flatten()
        .max()
    }

    /// The originals' day figure on the budget day `now` falls in: a tenth of
    /// the backfill's day figure, or while the cap is lifted a tenth of the
    /// pool's daily limit as the last response reported it (the shared limit
    /// before one has).
    fn originals_day_share(&self, now: DateTime<Utc>) -> u32 {
        if self.originals_share_is_waived() {
            return u32::MAX;
        }
        let whole = match self.backfill_day_share(now) {
            Some(share) => share,
            None => {
                let daily = self
                    .pool_seen
                    .map_or(SHARED_LIMITS.daily, |seen| seen.limit.daily);
                u32::try_from(daily).unwrap_or(u32::MAX)
            }
        };
        whole / ORIGINALS_SHARE_DIVISOR
    }

    /// Until when an original file is held at `now`: whatever holds the
    /// backfill, or the originals' own day figure being spent.
    fn original_files_held_until(&self, now: DateTime<Utc>) -> Option<DateTime<Utc>> {
        let own =
            (self.today.originals >= self.originals_day_share(now)).then(|| self.next_reset(now));
        [self.backfill_held_until(now), own]
            .into_iter()
            .flatten()
            .max()
    }

    /// Whether a request for `intent` may go at `now`. An admission is
    /// counted; a deferral sends nothing and counts nothing.
    pub fn admit(&mut self, intent: Intent, now: DateTime<Utc>) -> Admission {
        self.admit_stamped(intent, now).0
    }

    /// `admit`, with the refusal generation the request is admitted under, to
    /// hand back to `succeeded_under` with its answer.
    pub fn admit_stamped(&mut self, intent: Intent, now: DateTime<Utc>) -> (Admission, u64) {
        (self.admit_inner(intent, now), self.refusal_generation)
    }

    fn admit_inner(&mut self, intent: Intent, now: DateTime<Utc>) -> Admission {
        self.roll(now);
        if let Some(until) = self.cooldown_until.filter(|until| *until > now) {
            return match intent {
                Intent::User => match self.user_hold_in_cooldown(now, until) {
                    Some(until) => Admission::Deferred { until },
                    None => {
                        self.last_probe_at = Some(now);
                        self.today.user = self.today.user.saturating_add(1);
                        Admission::Probe
                    }
                },
                Intent::Sync | Intent::Backfill | Intent::Track | Intent::OriginalFile => {
                    Admission::Deferred { until }
                }
            };
        }
        match intent {
            Intent::User => {
                self.today.user = self.today.user.saturating_add(1);
                Admission::Admitted
            }
            Intent::Sync => {
                if let Some(until) = window_full(&self.sync_recent, self.sync_allowance) {
                    return Admission::Deferred { until };
                }
                self.sync_recent.push_back(now);
                self.today.sync = self.today.sync.saturating_add(1);
                Admission::Admitted
            }
            Intent::Backfill | Intent::Track => {
                let catch_up = intent == Intent::Backfill;
                if let Some(until) = self.backfill_held_until_for(now, catch_up) {
                    return Admission::Deferred { until };
                }
                self.backfill_recent.push_back(now);
                self.today.backfill = self.today.backfill.saturating_add(1);
                Admission::Admitted
            }
            Intent::OriginalFile => {
                if let Some(until) = self.original_files_held_until(now) {
                    return Admission::Deferred { until };
                }
                self.backfill_recent.push_back(now);
                self.today.backfill = self.today.backfill.saturating_add(1);
                self.today.originals = self.today.originals.saturating_add(1);
                Admission::Admitted
            }
        }
    }

    /// Record a 429 and say what the request that drew it does next.
    ///
    /// The first refusal in a row that is an edge burst, a `Retry-After` of
    /// five seconds or less from the edge, is retried inline. Anything else
    /// sets the cooldown: to the larger of its `Retry-After` in full and the
    /// ladder's rung, with up to a quarter more by `jitter`, a draw in
    /// `[0, 1)`, probe or not. A second header-less refusal in a row, or a
    /// refused probe that carries no `Retry-After`, says the day's quota is
    /// spent, and holds until the next reset.
    pub fn refused(
        &mut self,
        rate: &RateBudget,
        via: Option<&str>,
        body: &[u8],
        probe: bool,
        now: DateTime<Utc>,
        jitter: f64,
    ) -> AfterRefusal {
        self.roll(now);
        self.refusals_in_a_row = self.refusals_in_a_row.saturating_add(1);
        self.headerless_in_a_row = if rate.retry_after_secs.is_none() {
            self.headerless_in_a_row.saturating_add(1)
        } else {
            0
        };
        self.hold_on_low_figure(rate, now);
        let refusal = classify_refusal(rate, via, body, self.refusals_in_a_row);
        if refusal == Refusal::EdgeBurst && !probe {
            return AfterRefusal::RetryInline;
        }
        let headerless_probe = probe && rate.retry_after_secs.is_none();
        let until = if headerless_probe
            || self.headerless_in_a_row >= HEADERLESS_REFUSALS_TO_THE_RESET
        {
            self.next_midnight(now)
        } else {
            let rung = COOLDOWN_LADDER[(self.ladder_step as usize).min(COOLDOWN_LADDER.len() - 1)];
            let asked = rate
                .retry_after_secs
                .and_then(|secs| TimeDelta::try_seconds(i64::try_from(secs).ok()?))
                .unwrap_or(TimeDelta::zero());
            let wait = asked.max(rung);
            let extra = wait
                .to_std()
                .ok()
                .map(|w| w.mul_f64(COOLDOWN_JITTER * unit(jitter)))
                .and_then(|extra| TimeDelta::from_std(extra).ok())
                .unwrap_or(TimeDelta::zero());
            now.checked_add_signed(wait + extra)
                .unwrap_or(DateTime::<Utc>::MAX_UTC)
        };
        self.ladder_step = self.ladder_step.saturating_add(1);
        if let Some(asked) = rate
            .retry_after_secs
            .and_then(|secs| TimeDelta::try_seconds(i64::try_from(secs).ok()?))
            .and_then(|asked| now.checked_add_signed(asked))
        {
            self.asked_until = Some(self.asked_until(now).map_or(asked, |held| held.max(asked)));
        }
        let until = self
            .cooldown_until
            .map_or(until, |current| current.max(until));
        self.cooldown_until = Some(until);
        self.refusal_generation = self.refusal_generation.wrapping_add(1);
        AfterRefusal::Cooldown { until }
    }

    /// Record a success: the cooldown, its ladder and the run of refusals all
    /// end. A low budget figure on it still holds the backfill. Returns
    /// whether it ended a cooldown that still held.
    pub fn succeeded(&mut self, rate: &RateBudget, now: DateTime<Utc>) -> bool {
        self.succeeded_under(rate, now, self.refusal_generation)
    }

    /// `succeeded` for a request admitted under refusal generation
    /// `admitted_under`. A request sent before the latest refusal that set a
    /// cooldown says nothing of whether the refusal has lifted: its figures
    /// are kept and the cooldown, the asked wait, the ladder and the counts
    /// are left alone.
    pub fn succeeded_under(
        &mut self,
        rate: &RateBudget,
        now: DateTime<Utc>,
        admitted_under: u64,
    ) -> bool {
        if admitted_under != self.refusal_generation {
            if let Some(remaining) = rate.remaining {
                self.pair_responses = self.pair_responses.saturating_add(1);
                self.last_pair = Some((remaining, now));
            }
            self.hold_on_low_figure(rate, now);
            return false;
        }
        let ended = self.cooldown_until(now).is_some();
        self.refusals_in_a_row = 0;
        self.headerless_in_a_row = 0;
        self.ladder_step = 0;
        self.cooldown_until = None;
        self.asked_until = None;
        self.last_probe_at = None;
        if let Some(remaining) = rate.remaining {
            self.pair_responses = self.pair_responses.saturating_add(1);
            self.last_pair = Some((remaining, now));
        }
        self.hold_on_low_figure(rate, now);
        ended
    }

    /// A low remaining figure holds the backfill: below a quarter of the day
    /// until the next midnight, below a quarter of the window for the window.
    /// A hold only lengthens; it lapses when its time passes.
    fn hold_on_low_figure(&mut self, rate: &RateBudget, now: DateTime<Utc>) {
        if let Some(remaining) = rate.remaining {
            self.pool_seen = Some(PoolFigure {
                remaining,
                limit: rate.limit.unwrap_or(SHARED_LIMITS),
                seen_at: now,
            });
        }
        if let Some(until) = budget_hold_until(rate, now, self.day_offset) {
            self.low_figure_until = Some(self.low_figure_until.map_or(until, |c| c.max(until)));
        }
    }

    /// Until when a cooldown holds, or `None` when none does at `now`.
    pub fn cooldown_until(&self, now: DateTime<Utc>) -> Option<DateTime<Utc>> {
        self.cooldown_until.filter(|until| *until > now)
    }

    /// Until when the last `Retry-After` a refusal carried holds, or `None`
    /// once it has passed.
    fn asked_until(&self, now: DateTime<Utc>) -> Option<DateTime<Utc>> {
        self.asked_until.filter(|until| *until > now)
    }

    /// Until when a low figure from the shared intervals.icu pool holds the
    /// backfill at `now`, or `None` when none does.
    pub fn pool_hold_until(&self, now: DateTime<Utc>) -> Option<DateTime<Utc>> {
        self.low_figure_until.filter(|until| *until > now)
    }

    /// What outlives the process.
    pub fn stored(&self, now: DateTime<Utc>) -> StoredBudget {
        let day = self.budget_day(now);
        StoredBudget {
            cooldown_until: self.cooldown_until(now),
            asked_until: self.asked_until(now),
            day,
            backfill_today: if self.day == Some(day) {
                self.today.backfill
            } else {
                0
            },
            originals_today: if self.day == Some(day) {
                self.today.originals
            } else {
                0
            },
            day_offset_secs: u32::try_from(self.day_offset.num_seconds()).unwrap_or(0),
            ladder_step: self.ladder_step,
            upgrade_day: self.upgrade_day,
            backfill_cap_lifted: self.backfill_cap_lifted,
            catch_up_faster: self.catch_up_faster,
        }
    }

    /// Take in what another process or an earlier launch left, as of `now`.
    ///
    /// The stored install offset replaces this one, so every process starts
    /// the day at the same moment. A stored cooldown is believed no further
    /// than an hour past `now` or half an hour past the next midnight UTC,
    /// whichever is later, since a clock moved while the app was closed could
    /// otherwise hold it for days; it only ever lengthens the cooldown held
    /// here. The day's count is taken when it is for the day `now` falls in.
    pub fn adopt(&mut self, stored: &StoredBudget, now: DateTime<Utc>) {
        if stored.day_offset_secs <= MAX_DAY_OFFSET_SECS {
            self.day_offset = day_offset(stored.day_offset_secs);
        }
        self.roll(now);
        if let Some(until) = stored.cooldown_until {
            let midnight = start_of(now.date_naive().succ_opt().unwrap_or(NaiveDate::MAX));
            let ceiling = (now + STORED_COOLDOWN_CEILING).max(midnight + TimeDelta::minutes(30));
            let until = until.min(ceiling);
            if until > now {
                self.cooldown_until = Some(self.cooldown_until.map_or(until, |c| c.max(until)));
            }
        }
        if Some(stored.day) == self.day {
            self.today.backfill = self.today.backfill.max(stored.backfill_today);
            self.today.originals = self.today.originals.max(stored.originals_today);
        }
        if let Some(asked) = stored.asked_until.filter(|asked| *asked > now) {
            let ceiling = self.cooldown_until.unwrap_or(now);
            let asked = asked.min(ceiling);
            if asked > now {
                self.asked_until = Some(self.asked_until.map_or(asked, |c| c.max(asked)));
            }
        }
        self.ladder_step = self.ladder_step.max(stored.ladder_step);
        self.backfill_cap_lifted = stored.backfill_cap_lifted;
        self.catch_up_faster = stored.catch_up_faster;
        self.upgrade_day = match (self.upgrade_day, stored.upgrade_day) {
            (Some(held), Some(kept)) => Some(held.min(kept)),
            (held, kept) => held.or(kept),
        };
        self.roll(now);
    }

    /// The counts, the cooldown and the next reset at `now`.
    pub fn snapshot(&mut self, now: DateTime<Utc>) -> BudgetSnapshot {
        self.roll(now);
        BudgetSnapshot {
            pool: self.pool_seen,
            pool_hold_until: self.pool_hold_until(now),
            today: self.today,
            backfill_last_fifteen_minutes: u32::try_from(self.backfill_recent.len())
                .unwrap_or(u32::MAX),
            sync_last_fifteen_minutes: u32::try_from(self.sync_recent.len()).unwrap_or(u32::MAX),
            backfill: Allowance {
                per_day: self.backfill_day_share(now),
                ..self.backfill_allowance_today()
            },
            sync: self.sync_allowance,
            cooldown_until: self.cooldown_until(now),
            next_reset: self.next_reset(now),
            pair_responses: self.pair_responses,
            last_pair: self.last_pair,
            backfill_cap_lifted: self.backfill_cap_is_lifted(),
        }
    }
}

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

/// The least time between two announcements that the day's count moved. A
/// burst of spends announces its first change at once and its last change when
/// the window closes, so the count on screen is never older than one window.
const COUNT_NOTICE_WINDOW: Duration = Duration::from_secs(1);

/// What the count notice knows: when it last sent, and whether a send is
/// already scheduled for the close of the window.
#[derive(Debug, Default)]
struct NoticeState {
    last: Option<Instant>,
    pending: bool,
}

/// What a change to the count does about the announcement.
#[derive(Debug, PartialEq, Eq)]
enum NoticeStep {
    /// Announce now.
    Now,
    /// Announce once this long from now, when the window closes.
    Later(Duration),
    /// An announcement is already scheduled and will carry this change too.
    Held,
}

/// Decide what a change at `now` does, and record it. Pure, so the window is
/// read off the instants it is given rather than the clock.
fn notice_step(state: &mut NoticeState, now: Instant, window: Duration) -> NoticeStep {
    if state.pending {
        return NoticeStep::Held;
    }
    match state.last {
        Some(last) if now.saturating_duration_since(last) < window => {
            state.pending = true;
            NoticeStep::Later((last + window).saturating_duration_since(now))
        }
        _ => {
            state.last = Some(now);
            NoticeStep::Now
        }
    }
}

/// Record that an announcement went out at `now`, as the window's close does.
fn notice_sent(state: &mut NoticeState, now: Instant) {
    state.pending = false;
    state.last = Some(now);
}

/// Tells the observer the day's count moved, at most once per window. A window
/// that holds changes closes on a thread of its own, and at most one such
/// thread is pending at a time.
struct CountNotice {
    window: Duration,
    sink: Arc<dyn Fn() + Send + Sync>,
    state: Arc<Mutex<NoticeState>>,
}

impl CountNotice {
    fn new(window: Duration, sink: impl Fn() + Send + Sync + 'static) -> Self {
        Self {
            window,
            sink: Arc::new(sink),
            state: Arc::new(Mutex::new(NoticeState::default())),
        }
    }

    /// The count moved now.
    fn moved(&self) {
        let step = {
            let mut state = self.state.lock_recover();
            notice_step(&mut state, Instant::now(), self.window)
        };
        match step {
            NoticeStep::Now => (self.sink)(),
            NoticeStep::Held => {}
            NoticeStep::Later(wait) => self.close_window_after(wait),
        }
    }

    fn close_window_after(&self, wait: Duration) {
        let state = Arc::clone(&self.state);
        let sink = Arc::clone(&self.sink);
        let spawned = std::thread::Builder::new()
            .name("veloq-count-notice".into())
            .spawn(move || {
                std::thread::sleep(wait);
                notice_sent(&mut state.lock_recover(), Instant::now());
                sink();
            });
        if spawned.is_err() {
            // Without a thread the close cannot run later, so the held change is
            // announced now and the window restarts from here.
            notice_sent(&mut self.state.lock_recover(), Instant::now());
            (self.sink)();
        }
    }
}

/// The announcement the production governor makes: the engine's observer hears
/// the count moved.
fn announce_count_moved() {
    crate::observer::notify(crate::observer::Announcement::RequestBudgetChanged);
}

/// The process-wide dispatch choke point. Every outbound intervals.icu request
/// acquires a slot here first, so one shared limiter governs the whole process
/// rather than per-call pacers that can collectively exceed the edge's burst
/// allowance.
///
/// The baseline paces at a fixed `min_interval` (8 req/s, a third of the
/// measured sustained ceiling) plus whatever the `Policy` adds. Scheduling holds a brief
/// non-async lock; the wait happens outside the lock so it never blocks others.
///
/// A governor built with [`Governor::with_budget`] also asks its [`Budget`]
/// whether each request may go at all. One built with [`Governor::new`] alone
/// only paces, which is what a test of the pacing wants.
pub struct Governor {
    min_interval: Duration,
    next_at: std::sync::Mutex<Option<Instant>>,
    policy: Box<dyn Policy>,
    /// Acquires that actually parked waiting for a higher lane to drain. The
    /// yield is otherwise only visible as elapsed time, which reads as load
    /// rather than as policy.
    yields: std::sync::atomic::AtomicU64,
    budget: Option<std::sync::Mutex<Budget>>,
    store: Option<Arc<dyn BudgetStore>>,
    /// The Garmin lane's own gap and hold. Garmin traffic draws on none of the
    /// intervals.icu budget, and its refusals hold none of it.
    garmin: std::sync::Mutex<GarminLane>,
    garmin_gap: Duration,
    /// Where the lane's hold is kept across processes, or `None` to keep it
    /// in memory only.
    garmin_hold: Option<Arc<dyn GarminHoldStore>>,
    /// The source of every jitter draw. Zero unless a budget is installed, so
    /// a pacing-only governor waits exactly what it is asked to.
    jitter: fn() -> f64,
    /// The source of every instant the budget is asked or told about.
    clock: fn() -> DateTime<Utc>,
    /// Announces that the day's counts moved, at most once per window.
    count_notice: CountNotice,
    /// Whether a retry backoff is counted and not slept. Off in production.
    skip_backoff_waits: bool,
    /// The retry backoff not slept, in nanoseconds.
    skipped_backoff_nanos: std::sync::atomic::AtomicU64,
    /// Whether the budget answers. A test's process governor holds one that
    /// stays silent until a test takes it with [`Governor::live_budget`].
    #[cfg(test)]
    budget_live: std::sync::atomic::AtomicBool,
}

/// No jitter, for a governor whose waits a test reads back.
fn no_jitter() -> f64 {
    0.0
}

impl Governor {
    /// Build a governor paced at `max_per_sec` with the given policy.
    pub fn new(max_per_sec: u32, policy: Box<dyn Policy>) -> Self {
        let per_sec = max_per_sec.max(1) as f64;
        Self {
            min_interval: Duration::from_secs_f64(1.0 / per_sec),
            next_at: std::sync::Mutex::new(None),
            policy,
            yields: std::sync::atomic::AtomicU64::new(0),
            budget: None,
            store: None,
            garmin: std::sync::Mutex::new(GarminLane::default()),
            garmin_gap: GARMIN_MIN_GAP,
            garmin_hold: None,
            jitter: no_jitter,
            clock: Utc::now,
            count_notice: CountNotice::new(COUNT_NOTICE_WINDOW, announce_count_moved),
            skip_backoff_waits: false,
            skipped_backoff_nanos: std::sync::atomic::AtomicU64::new(0),
            #[cfg(test)]
            budget_live: std::sync::atomic::AtomicBool::new(true),
        }
    }

    /// Count each retry backoff the transport would wait instead of sleeping
    /// it, for a run that refuses requests on purpose and asserts on what
    /// follows the refusal, not on how long the retry ladder takes.
    pub fn without_backoff_waits(mut self) -> Self {
        self.skip_backoff_waits = true;
        self
    }

    /// The retry backoff counted and not slept since this governor was built.
    pub fn skipped_backoff(&self) -> Duration {
        Duration::from_nanos(
            self.skipped_backoff_nanos
                .load(std::sync::atomic::Ordering::SeqCst),
        )
    }

    /// Wait out a retry backoff, or count it when this governor skips them.
    pub(crate) async fn backoff_pause(&self, wait: Duration) {
        if self.skip_backoff_waits {
            self.skipped_backoff_nanos.fetch_add(
                u64::try_from(wait.as_nanos()).unwrap_or(u64::MAX),
                std::sync::atomic::Ordering::SeqCst,
            );
            return;
        }
        pause(wait).await;
    }

    /// [`Self::backoff_pause`] for a caller on its own thread: waits out `wait`,
    /// or counts it when this governor skips backoff waits.
    pub(crate) fn backoff_pause_blocking(&self, wait: Duration) {
        if self.skip_backoff_waits {
            self.skipped_backoff_nanos.fetch_add(
                u64::try_from(wait.as_nanos()).unwrap_or(u64::MAX),
                std::sync::atomic::Ordering::SeqCst,
            );
            return;
        }
        std::thread::sleep(wait);
    }

    /// Read every instant from `clock` rather than the wall clock, so a test
    /// can stand at a chosen time of day.
    pub fn with_clock(mut self, clock: fn() -> DateTime<Utc>) -> Self {
        self.clock = clock;
        self
    }

    /// The instant the budget is asked or told about now.
    pub fn now(&self) -> DateTime<Utc> {
        (self.clock)()
    }

    /// Ask `budget` before every request, keep its state in `store` when one
    /// is given, and draw jitter from `jitter`.
    pub fn with_budget(
        mut self,
        budget: Budget,
        store: Option<Arc<dyn BudgetStore>>,
        jitter: fn() -> f64,
    ) -> Self {
        self.budget = Some(std::sync::Mutex::new(budget));
        self.store = store;
        self.jitter = jitter;
        self
    }

    /// Space Garmin requests `gap` apart rather than [`GARMIN_MIN_GAP`].
    #[cfg(test)]
    pub fn with_garmin_gap(mut self, gap: Duration) -> Self {
        self.garmin_gap = gap;
        self
    }

    /// Keep the Garmin lane's hold in `store`, so it outlives the process.
    pub fn with_garmin_hold(mut self, store: Arc<dyn GarminHoldStore>) -> Self {
        self.garmin_hold = Some(store);
        self
    }

    fn garmin_state<R>(&self, f: impl FnOnce(&mut GarminLane) -> R) -> R {
        f(&mut self.garmin.lock_recover())
    }

    /// Until when the Garmin lane is held at `now`, or `None`: the later of
    /// this process's hold and the one kept for every process. A kept hold is
    /// never read as longer than [`GARMIN_HOLD_MAX`] from `now`, so a clock
    /// that was wrong when it was written cannot hold the lane for good.
    pub fn garmin_deferred_until(&self, now: DateTime<Utc>) -> Option<DateTime<Utc>> {
        let longest = now + TimeDelta::from_std(GARMIN_HOLD_MAX).unwrap_or(TimeDelta::hours(6));
        let kept = self
            .garmin_hold
            .as_ref()
            .and_then(|store| store.load())
            .map(|kept| kept.min(longest));
        self.garmin_state(|lane| {
            if let Some(kept) = kept
                && lane.hold_until.is_none_or(|held| held < kept)
            {
                lane.hold_until = Some(kept);
            }
            lane.hold_until.filter(|until| *until > now)
        })
    }

    /// Record a Garmin 429 and hold the lane: for its `Retry-After` when it
    /// sent one, otherwise fifteen minutes, doubling for each refusal in a
    /// row. The request count since the previous refusal is logged, so real
    /// runs measure the limit. Returns when the lane lifts.
    pub fn note_garmin_refusal(
        &self,
        retry_after_secs: Option<u64>,
        now: DateTime<Utc>,
    ) -> DateTime<Utc> {
        let until = self.garmin_state(|lane| {
            lane.refusals = lane.refusals.saturating_add(1);
            let wait = garmin_hold(lane.refusals, retry_after_secs);
            let until = now + TimeDelta::from_std(wait).unwrap_or(TimeDelta::hours(6));
            let until = lane
                .hold_until
                .filter(|held| *held > until)
                .unwrap_or(until);
            lane.hold_until = Some(until);
            log::warn!(
                "veloqrs: [garmin] refused after {} requests since the last refusal \
                 (retry-after {}), holding the lane {}s",
                lane.requests,
                retry_after_secs.map_or_else(|| "none".to_string(), |s| format!("{s}s")),
                wait.as_secs()
            );
            lane.requests = 0;
            lane.refused += 1;
            lane.last_refusal = Some(GarminRefusalNote {
                retry_after_secs,
                until,
            });
            until
        });
        if let Some(store) = &self.garmin_hold {
            store.save(until);
        }
        until
    }

    /// A Garmin request was answered: the doubling starts over.
    pub fn note_garmin_success(&self) {
        self.garmin_state(|lane| lane.refusals = 0);
    }

    /// The lane's totals since the process started.
    pub fn garmin_tally(&self) -> GarminTally {
        self.garmin_state(|lane| GarminTally {
            sent: lane.sent,
            refused: lane.refused,
            last_refusal: lane.last_refusal,
        })
    }

    /// Garmin requests dispatched since the last refusal.
    #[cfg(test)]
    pub fn garmin_requests(&self) -> u64 {
        self.garmin_state(|lane| lane.requests)
    }

    /// Claim the next Garmin slot and wait for it.
    async fn garmin_gap_wait(&self) {
        let slot = self.garmin_state(|lane| {
            let slot = garmin_slot(lane.last, Instant::now(), self.garmin_gap);
            lane.last = Some(slot);
            lane.requests += 1;
            lane.sent += 1;
            #[cfg(test)]
            lane.slots.push(slot);
            slot
        });
        let now = Instant::now();
        if slot > now {
            pause(slot - now).await;
        }
    }

    /// A jitter draw in `[0, 1)`.
    pub fn jitter(&self) -> f64 {
        (self.jitter)()
    }

    /// Run `f` against the budget with the stored state taken in first, and
    /// write the state back when `f` changed it. `None` without a budget.
    fn with_budget_state<R>(
        &self,
        now: DateTime<Utc>,
        f: impl FnOnce(&mut Budget) -> R,
    ) -> Option<R> {
        #[cfg(test)]
        if !self.budget_live.load(std::sync::atomic::Ordering::SeqCst) {
            return None;
        }
        let (result, moved) = {
            let mut budget = self.budget.as_ref()?.lock_recover();
            let before = budget.today;
            let loaded = self.store.as_ref().and_then(|store| store.load());
            if let Some(stored) = &loaded {
                budget.adopt(stored, now);
            }
            budget.set_key_session(held_key_session());
            let result = f(&mut budget);
            let after = budget.stored(now);
            if let Some(store) = &self.store
                && loaded.as_ref() != Some(&after)
            {
                store.save(&after);
            }
            (result, budget.today != before)
        };
        // The announcement is made once the count is stored and the lock is
        // released: the reader it wakes takes the same lock to read the count.
        if moved {
            self.count_notice.moved();
        }
        Some(result)
    }

    /// Whether a request for `intent` may go at `now`. A pacing-only governor
    /// admits everything.
    pub fn admit(&self, intent: Intent, now: DateTime<Utc>) -> Admission {
        self.admit_stamped(intent, now).0
    }

    /// `admit`, with the refusal generation it was admitted under, for
    /// `note_success_under`.
    pub fn admit_stamped(&self, intent: Intent, now: DateTime<Utc>) -> (Admission, u64) {
        self.with_budget_state(now, |budget| budget.admit_stamped(intent, now))
            .unwrap_or((Admission::Admitted, 0))
    }

    /// Mark the budget day `now` falls in as the upgrade day, as every
    /// process sees it. The cutover is the one caller. A pacing-only governor
    /// has no day count to mark.
    pub fn mark_upgrade_day(&self, now: DateTime<Utc>) {
        self.with_budget_state(now, |budget| budget.mark_upgrade_day(now));
    }

    /// End the upgrade share, as every process sees it.
    pub fn clear_upgrade_day(&self, now: DateTime<Utc>) {
        self.with_budget_state(now, |budget| budget.clear_upgrade_day());
    }

    /// Record a 429 and say what the request that drew it does next. `probe`
    /// is whether the budget admitted it as a cooldown's probe.
    ///
    /// A pacing-only governor retries every refusal inline, up to the
    /// transport's own limit.
    pub fn note_refusal(
        &self,
        rate: &RateBudget,
        via: Option<&str>,
        body: &[u8],
        probe: bool,
        now: DateTime<Utc>,
    ) -> AfterRefusal {
        let jitter = self.jitter();
        self.with_budget_state(now, |budget| {
            budget.refused(rate, via, body, probe, now, jitter)
        })
        .unwrap_or(AfterRefusal::RetryInline)
    }

    /// Record a success, which ends any cooldown. Returns whether it ended
    /// one, so the work the cooldown held can resume at once.
    pub fn note_success(&self, rate: &RateBudget, now: DateTime<Utc>) -> bool {
        self.with_budget_state(now, |budget| budget.succeeded(rate, now))
            .unwrap_or(false)
    }

    /// `note_success` for a request admitted under refusal generation
    /// `admitted_under`: one sent before the latest cooldown does not end it.
    pub fn note_success_under(
        &self,
        rate: &RateBudget,
        now: DateTime<Utc>,
        admitted_under: u64,
    ) -> bool {
        self.with_budget_state(now, |budget| {
            budget.succeeded_under(rate, now, admitted_under)
        })
        .unwrap_or(false)
    }

    /// Until when a refusal's cooldown holds at `now`, as every process sees
    /// it. `None` when none does, and always on a pacing-only governor.
    pub fn cooldown_until(&self, now: DateTime<Utc>) -> Option<DateTime<Utc>> {
        self.with_budget_state(now, |budget| budget.cooldown_until(now))
            .flatten()
    }

    /// Until when a low figure from the shared intervals.icu pool holds the
    /// backfill at `now`, as every process sees it. `None` when none does, and
    /// always on a pacing-only governor.
    pub fn pool_hold_until(&self, now: DateTime<Utc>) -> Option<DateTime<Utc>> {
        self.with_budget_state(now, |budget| budget.pool_hold_until(now))
            .flatten()
    }

    /// Until when a request for `intent` would be deferred at `now`, as every
    /// process sees it, counting nothing. `None` when it would go, and always
    /// on a pacing-only governor.
    pub fn deferred_until(&self, intent: Intent, now: DateTime<Utc>) -> Option<DateTime<Utc>> {
        self.with_budget_state(now, |budget| budget.deferred_until(intent, now))
            .flatten()
    }

    /// When work refused at `now` may be asked for again: the end of the
    /// cooldown, or the first rung of the cooldown ladder when none holds.
    pub fn refusal_lifts_at(&self, now: DateTime<Utc>) -> DateTime<Utc> {
        self.cooldown_until(now)
            .unwrap_or_else(|| now + COOLDOWN_LADDER[0])
    }

    /// Set or clear the stored switch that lifts the backfill's day cap, at
    /// `now`. `None` on a pacing-only governor.
    pub fn lift_backfill_cap(&self, now: DateTime<Utc>, lifted: bool) -> Option<()> {
        self.with_budget_state(now, |budget| budget.set_backfill_cap_lifted(lifted))
    }

    /// Waive or restore the originals' tenth for this process, at `now`.
    /// `None` on a pacing-only governor.
    pub fn waive_originals_share(&self, now: DateTime<Utc>, waived: bool) -> Option<()> {
        self.with_budget_state(now, |budget| budget.set_originals_share_waived(waived))
    }

    /// Whether the originals' tenth is waived and in force at `now`.
    pub fn originals_share_waived(&self, now: DateTime<Utc>) -> bool {
        self.with_budget_state(now, |budget| budget.originals_share_is_waived())
            .unwrap_or(false)
    }

    /// Whether the day cap is lifted and in force at `now`.
    pub fn backfill_cap_is_lifted(&self, now: DateTime<Utc>) -> bool {
        self.with_budget_state(now, |budget| budget.backfill_cap_is_lifted())
            .unwrap_or(false)
    }

    /// Set or clear the stored switch that returns an upgrade's catch-up to the
    /// install's own daily share, at `now`. `None` on a pacing-only governor.
    pub fn set_catch_up_faster(&self, now: DateTime<Utc>, faster: bool) -> Option<()> {
        self.with_budget_state(now, |budget| budget.set_catch_up_faster(faster))
    }

    /// Whether the slower catch-up pace holds now, as every process sees it.
    pub fn catch_up_pace_holds(&self, now: DateTime<Utc>) -> bool {
        self.with_budget_state(now, |budget| budget.catch_up_pace_holds())
            .unwrap_or(false)
    }

    /// Whether the catch-up is asked faster, as every process sees it.
    pub fn catch_up_faster(&self, now: DateTime<Utc>) -> bool {
        self.with_budget_state(now, |budget| budget.catch_up_faster)
            .unwrap_or(false)
    }

    /// The backfill's allowance on an ordinary day at `now`, as every process
    /// sees it. `None` on a pacing-only governor.
    pub fn backfill_allowance(&self, now: DateTime<Utc>) -> Option<Allowance> {
        self.with_budget_state(now, |budget| budget.backfill_allowance_today())
    }

    /// The budget at `now`, or `None` on a pacing-only governor.
    pub fn budget_snapshot(&self, now: DateTime<Utc>) -> Option<BudgetSnapshot> {
        self.with_budget_state(now, |budget| budget.snapshot(now))
    }

    /// Ask the budget for a slot, then wait for the shared pace to allow it.
    /// A deferral returns at once and sends nothing. Never holds the
    /// scheduling lock across the await.
    ///
    /// A lane with a queue limit waits for the schedule to drain to that limit
    /// before it claims anything, so it holds no slot while it waits and a
    /// higher-priority request arriving meanwhile takes the slot ahead of it.
    pub async fn acquire(&self, dispatch: impl Into<Dispatch>) -> Admission {
        self.acquire_stamped(dispatch).await.0
    }

    /// `acquire`, with the refusal generation the request was admitted under.
    pub async fn acquire_stamped(&self, dispatch: impl Into<Dispatch>) -> (Admission, u64) {
        let Dispatch { lane, intent } = dispatch.into();
        let (admission, generation) = if lane == Lane::Garmin {
            match self.garmin_deferred_until(self.now()) {
                Some(until) => (Admission::Deferred { until }, 0),
                None => (Admission::Admitted, 0),
            }
        } else {
            self.admit_stamped(intent, self.now())
        };
        if matches!(admission, Admission::Deferred { .. }) {
            return (admission, generation);
        }
        self.yield_to_higher_lanes(lane).await;
        let interval = self.min_interval + self.policy.pace(lane);
        let scheduled = {
            let mut next = self.next_at.lock_recover();
            let now = Instant::now();
            let scheduled = (*next).map_or(now, |t| t.max(now));
            *next = Some(scheduled + interval);
            scheduled
        };
        let now = Instant::now();
        if scheduled > now {
            pause(scheduled - now).await;
        }
        if lane == Lane::Garmin {
            self.garmin_gap_wait().await;
        }
        (admission, generation)
    }

    /// Park until the schedule has drained to this lane's queue limit.
    ///
    /// Capped in total, so a process under sustained interactive load delays a
    /// backfill request rather than parking it forever. The backfill is
    /// resumable either way, but a request that never dispatches also never
    /// reports a failure.
    async fn yield_to_higher_lanes(&self, lane: Lane) {
        let Some(max_ahead) = self.policy.max_queue_ahead(lane) else {
            return;
        };
        let mut waited = Duration::ZERO;
        while waited < MAX_LANE_YIELD {
            let backlog = {
                let next = self.next_at.lock_recover();
                (*next).map_or(Duration::ZERO, |t| {
                    t.saturating_duration_since(Instant::now())
                })
            };
            if backlog <= max_ahead {
                return;
            }
            if waited.is_zero() {
                self.yields
                    .fetch_add(1, std::sync::atomic::Ordering::Relaxed);
            }
            let wait = (backlog - max_ahead).min(MAX_LANE_YIELD - waited);
            pause(wait).await;
            waited += wait;
        }
    }

    /// How many acquires have parked for a higher lane since this governor was
    /// built. The one observable an idle schedule can be asserted on without
    /// timing it.
    pub fn yields(&self) -> u64 {
        self.yields.load(std::sync::atomic::Ordering::Relaxed)
    }

    /// Turn the budget on for a test of what a refusal does to the process,
    /// from an empty one. Dropping the guard empties it again and turns it
    /// off, so the refusal does not defer the next test's requests.
    #[cfg(test)]
    pub(crate) fn live_budget(&self) -> LiveBudget<'_> {
        self.reset_budget();
        self.budget_live
            .store(true, std::sync::atomic::Ordering::SeqCst);
        LiveBudget(self)
    }

    #[cfg(test)]
    fn reset_budget(&self) {
        if let Some(budget) = &self.budget {
            *budget.lock_recover() = Budget::new(0);
        }
    }
}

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

    /// Expected behaviour: ordinary backfill spending the day's 800 holds the
    /// originals too, whatever the originals have drawn.
    #[test]
    fn a_spent_backfill_share_holds_original_files() {
        let now = at("2026-03-04T10:00:00Z");
        let mut budget = Budget::new(0);
        admit_n(&mut budget, Intent::Backfill, 800, now);
        assert_eq!(
            budget.admit(Intent::OriginalFile, now),
            Admission::Deferred {
                until: at("2026-03-05T00:00:00Z")
            }
        );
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
