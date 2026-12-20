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

/// The day's counts, per intent. Only the backfill's is drawn against.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct DayCounts {
    pub user: u32,
    pub sync: u32,
    pub backfill: u32,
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
        }
    }

    /// Set the stored switch that lifts the backfill's day cap.
    pub fn set_backfill_cap_lifted(&mut self, lifted: bool) {
        self.backfill_cap_lifted = lifted;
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
        if self.backfill_cap_is_lifted() {
            Allowance {
                per_fifteen_minutes: Some(LIFTED_BACKFILL_PER_FIFTEEN_MINUTES),
                per_day: None,
            }
        } else if self.upgrade_day.is_some() && !self.catch_up_faster {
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

    /// The backfill's day figure on the budget day `now` falls in.
    fn backfill_day_share(&self, now: DateTime<Utc>) -> Option<u32> {
        let per_day = self.backfill_allowance_today().per_day?;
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
        let low_figure = self.pool_hold_until(now);
        [
            low_figure,
            self.backfill_day_share(now)
                .filter(|share| self.today.backfill >= *share)
                .map(|_| self.next_reset(now)),
            window_full(&self.backfill_recent, self.backfill_allowance_today()),
        ]
        .into_iter()
        .flatten()
        .max()
    }

    /// Whether a request for `intent` may go at `now`. An admission is
    /// counted; a deferral sends nothing and counts nothing.
    pub fn admit(&mut self, intent: Intent, now: DateTime<Utc>) -> Admission {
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
                Intent::Sync | Intent::Backfill => Admission::Deferred { until },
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
            Intent::Backfill => {
                if let Some(until) = self.backfill_held_until(now) {
                    return Admission::Deferred { until };
                }
                self.backfill_recent.push_back(now);
                self.today.backfill = self.today.backfill.saturating_add(1);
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
        AfterRefusal::Cooldown { until }
    }

    /// Record a success: the cooldown, its ladder and the run of refusals all
    /// end. A low budget figure on it still holds the backfill. Returns
    /// whether it ended a cooldown that still held.
    pub fn succeeded(&mut self, rate: &RateBudget, now: DateTime<Utc>) -> bool {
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

    /// Announce moved counts to `sink` over `window` rather than the engine's
    /// observer, so a test counts the announcements it is owed.
    #[cfg(test)]
    fn with_count_notice(
        mut self,
        window: Duration,
        sink: impl Fn() + Send + Sync + 'static,
    ) -> Self {
        self.count_notice = CountNotice::new(window, sink);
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

    /// The instants Garmin requests were scheduled to go, in order.
    #[cfg(test)]
    pub(crate) fn garmin_slots(&self) -> Vec<Instant> {
        self.garmin_state(|lane| lane.slots.clone())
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
        self.with_budget_state(now, |budget| budget.admit(intent, now))
            .unwrap_or(Admission::Admitted)
    }

    /// Mark the budget day `now` falls in as the upgrade day, as every
    /// process sees it. The cutover is the one caller. A pacing-only governor
    /// has no day count to mark.
    pub fn mark_upgrade_day(&self, now: DateTime<Utc>) {
        self.with_budget_state(now, |budget| budget.mark_upgrade_day(now));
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
        let Dispatch { lane, intent } = dispatch.into();
        let admission = if lane == Lane::Garmin {
            match self.garmin_deferred_until(self.now()) {
                Some(until) => Admission::Deferred { until },
                None => Admission::Admitted,
            }
        } else {
            self.admit(intent, self.now())
        };
        if matches!(admission, Admission::Deferred { .. }) {
            return admission;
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
        admission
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

    /// Scenario: a stream queue is priced against a daily cap of 600 requests.
    ///
    /// Expected behaviour: a queue that fits in one day has no days to report,
    /// one more request than a day's cap is two days, and an allowance without
    /// a daily cap, or a zero cap, has no day to count in.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_queue_past_one_days_cap_reports_the_whole_days_it_takes() {
        let daily = Allowance {
            per_fifteen_minutes: Some(225),
            per_day: Some(600),
        };
        assert_eq!(days_to_draw(0, daily, 600), None);
        assert_eq!(days_to_draw(1, daily, 600), None);
        assert_eq!(days_to_draw(600, daily, 600), None);
        assert_eq!(days_to_draw(601, daily, 600), Some(2));
        assert_eq!(days_to_draw(1_200, daily, 600), Some(2));
        assert_eq!(days_to_draw(1_201, daily, 600), Some(3));

        let uncapped = Allowance {
            per_fifteen_minutes: Some(225),
            per_day: None,
        };
        assert_eq!(days_to_draw(10_000, uncapped, 600), None);

        let zero = Allowance {
            per_fifteen_minutes: Some(225),
            per_day: Some(0),
        };
        assert_eq!(days_to_draw(10, zero, 0), None);
    }

    /// Scenario: 700 of today's 800 are drawn and 800 are owed.
    ///
    /// Expected behaviour: today has 100 left, so the queue takes two days, and
    /// a spent share counts the next day in full.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn what_today_has_drawn_is_not_counted_again() {
        let left = share_left(BACKFILL_ALLOWANCE.per_day, 700).unwrap();
        assert_eq!(left, 100);
        assert_eq!(days_to_draw(800, BACKFILL_ALLOWANCE, left), Some(2));
        assert_eq!(days_to_draw(100, BACKFILL_ALLOWANCE, left), None);
        assert_eq!(days_to_draw(101, BACKFILL_ALLOWANCE, left), Some(2));
        assert_eq!(share_left(Some(800), 900), Some(0));
        assert_eq!(days_to_draw(800, BACKFILL_ALLOWANCE, 0), Some(2));
        assert_eq!(share_left(None, 5), None);
    }

    /// Expected behaviour: the backfill's share is 800 requests in a budget
    /// day with no window, and a queue past it reports the whole days it takes.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_backfill_share_is_eight_hundred_a_day_with_no_window() {
        assert_eq!(BACKFILL_ALLOWANCE.per_day, Some(800));
        assert_eq!(BACKFILL_ALLOWANCE.per_fifteen_minutes, None);
        assert_eq!(days_to_draw(800, BACKFILL_ALLOWANCE, 800), None);
        assert_eq!(days_to_draw(801, BACKFILL_ALLOWANCE, 800), Some(2));
        assert_eq!(days_to_draw(2_000, BACKFILL_ALLOWANCE, 800), Some(3));
    }

    /// Expected behaviour: on the upgrade day the first day counts at 1,500,
    /// and the days after it at 800.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_upgrade_day_counts_at_its_own_share_in_the_days_to_draw() {
        let first = UPGRADE_DAY_BACKFILL_SHARE;
        assert_eq!(days_to_draw(1_500, BACKFILL_ALLOWANCE, first), None);
        assert_eq!(days_to_draw(1_501, BACKFILL_ALLOWANCE, first), Some(2));
        assert_eq!(days_to_draw(2_300, BACKFILL_ALLOWANCE, first), Some(2));
        assert_eq!(days_to_draw(2_301, BACKFILL_ALLOWANCE, first), Some(3));
    }

    /// Scenario: a fresh budget, every request at one instant.
    ///
    /// Expected behaviour: 800 backfill requests go, the 801st waits for the
    /// reset, and no fifteen-minute window holds any of them.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_fresh_budget_admits_eight_hundred_backfill_requests_at_one_instant() {
        let mut budget = Budget::new(0);
        let now = at("2026-03-04T10:00:00Z");
        admit_n(&mut budget, Intent::Backfill, 800, now);
        assert_eq!(
            budget.admit(Intent::Backfill, now),
            Admission::Deferred {
                until: at("2026-03-05T00:00:00Z")
            }
        );
        assert_eq!(budget.snapshot(now).today.backfill, 800);
    }

    /// Scenario: the day an upgrade runs its cutover.
    ///
    /// Expected behaviour: 1,500 go at one instant, the 1,501st waits for the
    /// reset, and the next budget day admits 800.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_upgrade_day_admits_fifteen_hundred_and_the_next_day_eight_hundred() {
        let mut budget = Budget::new(0);
        let now = at("2026-03-04T10:00:00Z");
        budget.mark_upgrade_day(now);
        admit_n(&mut budget, Intent::Backfill, 1_500, now);
        assert_eq!(
            budget.admit(Intent::Backfill, now),
            Admission::Deferred {
                until: at("2026-03-05T00:00:00Z")
            }
        );
        assert_eq!(budget.snapshot(now).backfill.per_day, Some(1_500));

        let next = at("2026-03-05T10:00:00Z");
        admit_n(
            &mut budget,
            Intent::Backfill,
            UPGRADE_CATCH_UP_PER_DAY,
            next,
        );
        assert!(matches!(
            budget.admit(Intent::Backfill, next),
            Admission::Deferred { .. }
        ));
        assert_eq!(
            budget.snapshot(next).backfill.per_day,
            Some(UPGRADE_CATCH_UP_PER_DAY)
        );
    }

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

    /// Expected behaviour: only the first mark counts, so the share applies to
    /// one day and a later cutover start never gives another.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_upgrade_share_applies_to_one_day_only() {
        let mut budget = Budget::new(0);
        let first = at("2026-03-04T10:00:00Z");
        budget.mark_upgrade_day(first);
        let later = at("2026-03-06T10:00:00Z");
        budget.mark_upgrade_day(later);
        admit_n(
            &mut budget,
            Intent::Backfill,
            UPGRADE_CATCH_UP_PER_DAY,
            later,
        );
        assert!(matches!(
            budget.admit(Intent::Backfill, later),
            Admission::Deferred { .. }
        ));
    }

    /// Expected behaviour: the upgrade day is stored with the budget, so a
    /// relaunch the same day keeps the share, another process sees it, and a
    /// relaunch cannot mark a second day.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_upgrade_day_survives_a_stored_round_trip() {
        let store = Arc::new(MemoryStore::default());
        let start = at("2026-03-04T10:00:00Z");
        let gov = Governor::new(1000, Box::new(NoopPolicy)).with_budget(
            Budget::new(0),
            Some(store.clone()),
            no_jitter,
        );
        gov.mark_upgrade_day(start);
        for _ in 0..1_000 {
            assert_eq!(gov.admit(Intent::Backfill, start), Admission::Admitted);
        }
        let kept = store.get().expect("the budget was written");
        assert_eq!(kept.upgrade_day, Some(start.date_naive()));

        let later = start + chrono::TimeDelta::hours(1);
        let relaunched = Governor::new(1000, Box::new(NoopPolicy)).with_budget(
            Budget::new(0),
            Some(store.clone()),
            no_jitter,
        );
        for _ in 0..500 {
            assert_eq!(
                relaunched.admit(Intent::Backfill, later),
                Admission::Admitted
            );
        }
        assert!(matches!(
            relaunched.admit(Intent::Backfill, later),
            Admission::Deferred { .. }
        ));

        let next = at("2026-03-06T10:00:00Z");
        relaunched.mark_upgrade_day(next);
        assert_eq!(
            store.get().and_then(|s| s.upgrade_day),
            Some(start.date_naive()),
            "a second mark leaves the first day"
        );
    }

    /// Expected behaviour: a refusal inside a big run still sets the cooldown
    /// and holds the next backfill request.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_refusal_inside_a_backfill_run_holds_the_next_request() {
        let mut budget = Budget::new(0);
        let now = at("2026-03-04T10:00:00Z");
        admit_n(&mut budget, Intent::Backfill, 300, now);
        let (rate, via) = via_app(60);
        let after = budget.refused(&rate, via, b"", false, now, 0.0);
        let AfterRefusal::Cooldown { until } = after else {
            panic!("a refusal from the application sets the cooldown: {after:?}");
        };
        assert_eq!(
            budget.admit(Intent::Backfill, now),
            Admission::Deferred { until }
        );
    }

    /// Expected behaviour: a low budget figure on a response holds the
    /// backfill with no window to hold it otherwise.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_low_figure_holds_the_backfill() {
        let mut budget = Budget::new(0);
        let now = at("2026-03-04T10:00:00Z");
        budget.succeeded(
            &RateBudget {
                limit: Some(RateWindows {
                    fifteen_minutes: 100,
                    daily: 1_000,
                }),
                remaining: Some(RateWindows {
                    fifteen_minutes: 10,
                    daily: 900,
                }),
                retry_after_secs: None,
            },
            now,
        );
        assert!(matches!(
            budget.admit(Intent::Backfill, now),
            Admission::Deferred { .. }
        ));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn retry_after_always_wins() {
        // Even on a 429 where the exponential base would be 1s, the server hint wins.
        assert_eq!(
            decide_backoff(Some(10), 1, true, 0.0),
            Duration::from_secs(10)
        );
        assert_eq!(
            decide_backoff(Some(3), 3, false, 0.0),
            Duration::from_secs(3)
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn retry_after_is_capped() {
        // A pathological / pool-reset-sized hint is capped inline.
        assert_eq!(decide_backoff(Some(3600), 1, true, 0.0), MAX_RETRY_AFTER);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn exponential_fallback_matches_prior_schedule() {
        // 429: 1s, 2s, 4s for attempts 1..3 (was 500ms * 2^n).
        assert_eq!(
            decide_backoff(None, 1, true, 0.0),
            Duration::from_millis(1000)
        );
        assert_eq!(
            decide_backoff(None, 2, true, 0.0),
            Duration::from_millis(2000)
        );
        assert_eq!(
            decide_backoff(None, 3, true, 0.0),
            Duration::from_millis(4000)
        );
        // transport: 400ms, 800ms, 1600ms (was 200ms * 2^n).
        assert_eq!(
            decide_backoff(None, 1, false, 0.0),
            Duration::from_millis(400)
        );
        assert_eq!(
            decide_backoff(None, 2, false, 0.0),
            Duration::from_millis(800)
        );
        assert_eq!(
            decide_backoff(None, 3, false, 0.0),
            Duration::from_millis(1600)
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn backoff_is_capped() {
        assert_eq!(decide_backoff(None, 10, true, 0.0), MAX_BACKOFF);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn bearer_header_is_passthrough() {
        assert_eq!(
            format_auth_header(AuthMethod::Bearer("abc123")),
            "Bearer abc123"
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn api_key_header_is_basic_api_key_prefixed() {
        use base64::Engine;
        let header = format_auth_header(AuthMethod::ApiKey("secret"));
        let encoded = header.strip_prefix("Basic ").expect("Basic prefix");
        let decoded = base64::engine::general_purpose::STANDARD
            .decode(encoded)
            .unwrap();
        assert_eq!(std::str::from_utf8(&decoded).unwrap(), "API_KEY:secret");
        // A round trip through one crate cannot see that crate change its alphabet or padding.
        assert_eq!(header, "Basic QVBJX0tFWTpzZWNyZXQ=");
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn parses_retry_after() {
        let retry = |v| parse_rate_headers(v, None, None).retry_after_secs;
        assert_eq!(retry(Some("370")), Some(370));
        assert_eq!(retry(Some(" 1 ")), Some(1));
        assert_eq!(retry(Some("soon")), None);
        assert_eq!(retry(Some("")), None);
        assert_eq!(parse_rate_headers(None, None, None), RateBudget::default());
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn parses_the_budget_pair_as_fifteen_minutes_then_daily() {
        let budget = parse_rate_headers(None, Some("2500,8000"), Some("1200,5400"));
        assert_eq!(
            budget.remaining,
            Some(RateWindows {
                fifteen_minutes: 1_200,
                daily: 5_400
            })
        );
        assert_eq!(budget.limit, Some(SHARED_LIMITS));
        let remaining = |v| parse_rate_headers(None, None, Some(v)).remaining;
        assert_eq!(
            remaining(" 1200 , 5400 "),
            Some(RateWindows {
                fifteen_minutes: 1_200,
                daily: 5_400
            })
        );
        assert_eq!(remaining("0,0").map(|w| w.daily), Some(0));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_budget_header_that_is_not_two_integers_is_none() {
        let remaining = |v| parse_rate_headers(None, None, Some(v)).remaining;
        for bad in [
            "1200",
            "",
            "   ",
            ",",
            "1200,",
            ",5400",
            "a,b",
            "1200,5400,9",
            "-1,5",
            "1.5,2",
        ] {
            assert_eq!(remaining(bad), None, "{bad:?}");
        }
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

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_short_empty_refusal_from_the_edge_is_a_burst() {
        assert_eq!(
            classify_refusal(&retry_after(1), None, b"", 1),
            Refusal::EdgeBurst
        );
        assert_eq!(
            classify_refusal(&retry_after(5), None, b"", 1),
            Refusal::EdgeBurst
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_refusal_through_the_application_is_its_quota() {
        assert_eq!(
            classify_refusal(&retry_after(370), Some("1.1 Caddy"), b"", 1),
            Refusal::AppQuota
        );
        assert_eq!(
            classify_refusal(&retry_after(1), Some("1.1 Caddy"), b"", 1),
            Refusal::AppQuota
        );
        assert_eq!(
            classify_refusal(&retry_after(6), None, b"", 1),
            Refusal::AppQuota
        );
        assert_eq!(
            classify_refusal(&RateBudget::default(), None, b"", 1),
            Refusal::AppQuota
        );
        assert_eq!(
            classify_refusal(&retry_after(1), None, b"{\"error\":\"quota\"}", 1),
            Refusal::AppQuota
        );
        let with_pair = RateBudget {
            remaining: Some(RateWindows {
                fifteen_minutes: 0,
                daily: 10,
            }),
            ..retry_after(1)
        };
        assert_eq!(
            classify_refusal(&with_pair, None, b"", 1),
            Refusal::AppQuota
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_second_refusal_in_a_row_is_the_quota_whatever_it_carries() {
        assert_eq!(
            classify_refusal(&retry_after(1), None, b"", 2),
            Refusal::AppQuota
        );
        assert_eq!(
            classify_refusal(&retry_after(1), None, b"", 7),
            Refusal::AppQuota
        );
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

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_success_with_a_pair_is_counted_and_kept() {
        let mut budget = Budget::new(0);
        let now = at("2026-03-04T10:00:00Z");
        budget.succeeded(&remaining(80, 900), now);
        let seen = budget.snapshot(now);
        assert_eq!(seen.pair_responses, 1);
        assert_eq!(
            seen.last_pair,
            Some((
                RateWindows {
                    fifteen_minutes: 80,
                    daily: 900
                },
                now
            ))
        );
        let ffi = FfiRequestBudget::from(seen);
        assert_eq!(ffi.last_remaining_fifteen_minutes, Some(80));
        assert_eq!(ffi.last_remaining_daily, Some(900));
        assert_eq!(ffi.last_pair_at, Some(now.timestamp() as f64));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_success_without_a_pair_leaves_the_count_and_the_last_pair() {
        let mut budget = Budget::new(0);
        let now = at("2026-03-04T10:00:00Z");
        budget.succeeded(&RateBudget::default(), now);
        let seen = budget.snapshot(now);
        assert_eq!(seen.pair_responses, 0);
        assert_eq!(seen.last_pair, None);
        assert_eq!(FfiRequestBudget::from(seen).last_pair_at, None);

        budget.succeeded(&remaining(80, 900), now);
        budget.succeeded(&RateBudget::default(), now);
        let seen = budget.snapshot(now);
        assert_eq!(seen.pair_responses, 1);
        assert!(seen.last_pair.is_some());
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_absent_or_healthy_budget_holds_nothing() {
        let now = at("2026-03-04T10:00:00Z");
        assert_eq!(
            budget_hold_until(&RateBudget::default(), now, TimeDelta::zero()),
            None
        );
        assert_eq!(
            budget_hold_until(&retry_after(370), now, TimeDelta::zero()),
            None
        );
        assert_eq!(
            budget_hold_until(&remaining(2_000, 5_400), now, TimeDelta::zero()),
            None
        );
        // Exactly a quarter left is not below a quarter.
        assert_eq!(
            budget_hold_until(&remaining(625, 2_000), now, TimeDelta::zero()),
            None
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_low_daily_figure_holds_the_backfill_until_midnight_utc() {
        let now = at("2026-03-04T22:15:00Z");
        assert_eq!(
            budget_hold_until(&remaining(2_000, 1_999), now, TimeDelta::zero()),
            Some(at("2026-03-05T00:00:00Z"))
        );
        assert_eq!(
            budget_hold_until(
                &remaining(2_000, 0),
                at("2026-03-04T00:00:00Z"),
                TimeDelta::zero()
            ),
            Some(at("2026-03-05T00:00:00Z"))
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_low_daily_figure_holds_until_the_installs_own_midnight() {
        let mut budget = Budget::new(900);
        let now = at("2026-03-04T22:15:00Z");
        budget.succeeded(&remaining(2_000, 100), now);
        assert_eq!(
            budget.pool_hold_until(now),
            Some(at("2026-03-05T00:15:00Z"))
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_low_fifteen_minute_figure_holds_the_backfill_for_the_window() {
        let now = at("2026-03-04T10:00:00Z");
        assert_eq!(
            budget_hold_until(&remaining(624, 5_400), now, TimeDelta::zero()),
            Some(at("2026-03-04T10:15:00Z"))
        );
        // Both low: the later of the two.
        assert_eq!(
            budget_hold_until(&remaining(0, 0), now, TimeDelta::zero()),
            Some(at("2026-03-05T00:00:00Z"))
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_reported_limit_is_the_denominator_when_it_arrives() {
        let now = at("2026-03-04T10:00:00Z");
        let budget = RateBudget {
            limit: Some(RateWindows {
                fifteen_minutes: 100,
                daily: 400,
            }),
            ..remaining(30, 120)
        };
        assert_eq!(budget_hold_until(&budget, now, TimeDelta::zero()), None);
        let low = RateBudget {
            limit: budget.limit,
            ..remaining(24, 120)
        };
        assert_eq!(
            budget_hold_until(&low, now, TimeDelta::zero()),
            Some(at("2026-03-04T10:15:00Z"))
        );
        // A zero limit says nothing usable, so it holds nothing rather than dividing by it.
        let zero = RateBudget {
            limit: Some(RateWindows {
                fifteen_minutes: 0,
                daily: 0,
            }),
            ..remaining(0, 0)
        };
        assert_eq!(budget_hold_until(&zero, now, TimeDelta::zero()), None);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn jitter_only_ever_lengthens_a_backoff_and_at_most_doubles_it() {
        assert_eq!(
            decide_backoff(Some(1), 1, true, 0.5),
            Duration::from_millis(1500)
        );
        assert_eq!(
            decide_backoff(None, 1, false, 0.75),
            Duration::from_millis(700)
        );
        // A bad draw neither shortens nor multiplies the wait.
        assert_eq!(
            decide_backoff(Some(2), 1, true, -3.0),
            Duration::from_secs(2)
        );
        assert_eq!(
            decide_backoff(Some(2), 1, true, 7.0),
            Duration::from_secs(4)
        );
        assert_eq!(
            decide_backoff(Some(2), 1, true, f64::NAN),
            Duration::from_secs(2)
        );
        for _ in 0..100 {
            let draw = random_unit();
            assert!((0.0..1.0).contains(&draw), "{draw}");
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

    /// Expected behaviour: asking when a request would be deferred answers
    /// what `admit` would, and counts and sends nothing.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_deferral_read_counts_nothing() {
        let one = Allowance {
            per_fifteen_minutes: Some(1),
            per_day: None,
        };
        let mut budget = Budget::with_allowances(one, one, 0);
        let now = at("2026-03-04T10:00:00Z");
        assert_eq!(budget.deferred_until(Intent::Sync, now), None);
        assert_eq!(budget.deferred_until(Intent::Sync, now), None);
        assert_eq!(budget.admit(Intent::Sync, now), Admission::Admitted);
        let until = at("2026-03-04T10:15:00Z");
        assert_eq!(budget.deferred_until(Intent::Sync, now), Some(until));
        assert_eq!(
            budget.admit(Intent::Sync, now),
            Admission::Deferred { until }
        );
        assert_eq!(budget.deferred_until(Intent::Backfill, now), None);
        assert_eq!(budget.deferred_until(Intent::User, now), None);
        assert_eq!(budget.snapshot(now).today.sync, 1);
        assert_eq!(budget.snapshot(now).today.backfill, 0);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_sync_has_a_small_allowance_and_the_user_none() {
        let mut budget = Budget::new(0);
        let now = at("2026-03-04T10:00:00Z");
        admit_n(
            &mut budget,
            Intent::Sync,
            SYNC_ALLOWANCE.per_fifteen_minutes.expect("a sync window"),
            now,
        );
        assert_eq!(
            budget.admit(Intent::Sync, now),
            Admission::Deferred {
                until: at("2026-03-04T10:15:00Z")
            }
        );
        admit_n(&mut budget, Intent::User, 5_000, now);
        let seen = budget.snapshot(now);
        assert_eq!(seen.today.user, 5_000, "every user request is counted");
        assert_eq!(
            seen.today.sync,
            SYNC_ALLOWANCE.per_fifteen_minutes.expect("a sync window")
        );
        assert_eq!(seen.today.backfill, 0);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_daily_limit_reads_the_backfill_count_and_this_installs_reset() {
        let mut budget = Budget::new(10 * 60);
        let now = at("2026-03-04T10:00:00Z");
        admit_n(&mut budget, Intent::Backfill, 7, now);
        admit_n(&mut budget, Intent::Sync, 3, now);
        let limit = FfiDailyLimit::from_snapshot(&budget.snapshot(now)).expect("a daily cap");
        assert_eq!(limit.used, 7, "sync requests are not the backfill's");
        assert_eq!(
            limit.per_day,
            BACKFILL_ALLOWANCE.per_day.expect("a daily cap")
        );
        assert_eq!(
            limit.resets_at_ms,
            at("2026-03-05T00:10:00Z").timestamp_millis() as f64
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_uncapped_backfill_has_no_daily_limit() {
        let mut budget = Budget::with_allowances(
            Allowance {
                per_fifteen_minutes: Some(100),
                per_day: None,
            },
            SYNC_ALLOWANCE,
            0,
        );
        let now = at("2026-03-04T10:00:00Z");
        assert_eq!(FfiDailyLimit::from_snapshot(&budget.snapshot(now)), None);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn budget_resets_daily_count_at_utc_midnight_with_jitter() {
        let mut budget = Budget::new(10 * 60);
        let per_day = BACKFILL_ALLOWANCE.per_day.expect("a daily allowance");
        let spacing = 1;
        let start = at("2026-03-04T20:50:00Z");
        for i in 0..i64::from(per_day) {
            let now = start + chrono::TimeDelta::seconds(spacing * i);
            assert_eq!(
                budget.admit(Intent::Backfill, now),
                Admission::Admitted,
                "{i}"
            );
        }
        let reset = at("2026-03-05T00:10:00Z");
        assert_eq!(
            budget.admit(Intent::Backfill, at("2026-03-04T23:55:00Z")),
            Admission::Deferred { until: reset }
        );
        assert_eq!(
            budget.admit(Intent::Backfill, at("2026-03-05T00:05:00Z")),
            Admission::Deferred { until: reset },
            "midnight UTC is not this install's reset"
        );
        assert_eq!(budget.admit(Intent::Backfill, reset), Admission::Admitted);
        assert_eq!(budget.snapshot(reset).today.backfill, 1);
        assert_eq!(budget.next_reset(reset), at("2026-03-06T00:10:00Z"));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_day_offset_is_held_to_thirty_minutes() {
        assert_eq!(day_offset_secs(0.0), 0);
        assert!(day_offset_secs(0.999_999) <= 1_800);
        assert_eq!(day_offset_secs(f64::NAN), 0);
        let budget = Budget::new(86_400);
        assert_eq!(
            budget.next_reset(at("2026-03-04T10:00:00Z")),
            at("2026-03-05T00:30:00Z")
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_edge_burst_is_retried_inline_and_a_second_refusal_cools_down() {
        let mut budget = Budget::new(0);
        let now = at("2026-03-04T10:00:00Z");
        assert_eq!(
            budget.refused(&retry_after(1), None, b"", false, now, 0.0),
            AfterRefusal::RetryInline
        );
        assert_eq!(
            budget.cooldown_until(now),
            None,
            "an edge burst holds nothing"
        );
        assert_eq!(
            budget.refused(&retry_after(1), None, b"", false, now, 0.0),
            AfterRefusal::Cooldown {
                until: at("2026-03-04T10:01:00Z")
            },
            "the second in a row is the ladder's first rung"
        );
        budget.succeeded(&RateBudget::default(), now);
        assert_eq!(budget.cooldown_until(now), None, "a success clears it");
        assert_eq!(
            budget.refused(&retry_after(1), None, b"", false, now, 0.0),
            AfterRefusal::RetryInline,
            "and starts the run again"
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn refused_backfill_defers_until_retry_after_and_persists() {
        let store = Arc::new(MemoryStore::default());
        let now = at("2026-03-04T10:00:00Z");
        let gov = Governor::new(1000, Box::new(NoopPolicy)).with_budget(
            Budget::new(0),
            Some(store.clone()),
            no_jitter,
        );
        let (rate, via) = via_app(600);
        let until = at("2026-03-04T10:10:00Z");
        assert_eq!(
            gov.note_refusal(&rate, via, b"", false, now),
            AfterRefusal::Cooldown { until },
            "the Retry-After in full, not capped at two minutes"
        );
        assert_eq!(
            gov.admit(Intent::Backfill, now),
            Admission::Deferred { until }
        );
        assert_eq!(gov.admit(Intent::Sync, now), Admission::Deferred { until });
        assert_eq!(store.get().and_then(|s| s.cooldown_until), Some(until));

        // A relaunch, or another process opening the same library.
        let reopened = Governor::new(1000, Box::new(NoopPolicy)).with_budget(
            Budget::new(0),
            Some(store.clone()),
            no_jitter,
        );
        let later = at("2026-03-04T10:04:00Z");
        assert_eq!(
            reopened.admit(Intent::Backfill, later),
            Admission::Deferred { until }
        );
        assert_eq!(reopened.admit(Intent::Backfill, until), Admission::Admitted);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_cooldown_climbs_the_ladder_with_jitter_on_top() {
        let mut budget = Budget::new(0);
        let now = at("2026-03-04T10:00:00Z");
        let (rate, via) = via_app(30);
        let rungs: Vec<_> = (0..5)
            .map(|_| match budget.refused(&rate, via, b"", false, now, 0.0) {
                AfterRefusal::Cooldown { until } => (until - now).num_minutes(),
                AfterRefusal::RetryInline => panic!("an application refusal was retried"),
            })
            .collect();
        assert_eq!(rungs, vec![1, 5, 15, 60, 60]);

        let mut jittered = Budget::new(0);
        assert_eq!(
            jittered.refused(&retry_after(400), via, b"", false, now, 0.5),
            AfterRefusal::Cooldown {
                until: now + chrono::TimeDelta::seconds(450)
            },
            "an eighth more at a draw of a half"
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn budget_admits_user_intent_as_one_probe_inside_a_cooldown() {
        let mut budget = Budget::new(0);
        let now = at("2026-03-04T10:00:00Z");
        let (rate, via) = via_app(3_600);
        let until = at("2026-03-04T11:15:00Z");
        assert_eq!(
            budget.refused(&rate, via, b"", false, now, 1.0),
            AfterRefusal::Cooldown { until },
            "an hour asked, a quarter more by jitter"
        );
        let asked = at("2026-03-04T11:00:00Z");
        assert_eq!(
            budget.admit(Intent::User, now),
            Admission::Deferred { until: asked }
        );
        let now = asked;
        assert_eq!(budget.admit(Intent::User, now), Admission::Probe);
        assert_eq!(
            budget.admit(Intent::User, at("2026-03-04T11:04:59Z")),
            Admission::Deferred {
                until: at("2026-03-04T11:05:00Z")
            },
            "one probe in five minutes"
        );
        assert_eq!(
            budget.admit(Intent::Sync, at("2026-03-04T11:04:59Z")),
            Admission::Deferred { until }
        );
        assert_eq!(
            budget.admit(Intent::User, at("2026-03-04T11:05:00Z")),
            Admission::Probe
        );
        // A probe that answers ends the cooldown for everyone.
        budget.succeeded(&RateBudget::default(), at("2026-03-04T11:05:01Z"));
        assert_eq!(
            budget.admit(Intent::Backfill, at("2026-03-04T11:05:01Z")),
            Admission::Admitted
        );
        admit_n(&mut budget, Intent::User, 3, at("2026-03-04T11:05:01Z"));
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

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_refused_probe_holds_for_its_own_retry_after_and_climbs_the_ladder() {
        let mut budget = Budget::new(0);
        let (rate, via) = via_app(600);
        budget.refused(&rate, via, b"", false, at("2026-03-04T10:00:00Z"), 1.0);
        let probe_at = at("2026-03-04T10:10:00Z");
        assert_eq!(budget.admit(Intent::User, probe_at), Admission::Probe);
        let (rate, via) = via_app(480);
        assert_eq!(
            budget.refused(&rate, via, b"", true, probe_at, 1.0),
            AfterRefusal::Cooldown {
                until: at("2026-03-04T10:20:00Z")
            },
            "480 s is over the five-minute rung, a quarter more by jitter"
        );
        let next_probe = at("2026-03-04T10:18:00Z");
        assert_eq!(budget.admit(Intent::User, next_probe), Admission::Probe);
        let (rate, via) = via_app(60);
        assert_eq!(
            budget.refused(&rate, via, b"", true, next_probe, 0.0),
            AfterRefusal::Cooldown {
                until: at("2026-03-04T10:33:00Z")
            },
            "the next refusal is on the fifteen-minute rung"
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn what_the_refusal_asked_is_stored_adopted_and_cleared_by_a_success() {
        let mut budget = Budget::new(0);
        let (rate, via) = via_app(600);
        let now = at("2026-03-04T10:00:00Z");
        budget.refused(&rate, via, b"", false, now, 0.0);
        let stored = budget.stored(now);
        assert_eq!(stored.asked_until, Some(at("2026-03-04T10:10:00Z")));

        let mut other = Budget::new(0);
        let later = at("2026-03-04T10:02:00Z");
        other.adopt(&stored, later);
        assert_eq!(
            other.admit(Intent::User, later),
            Admission::Deferred {
                until: at("2026-03-04T10:10:00Z")
            }
        );

        budget.succeeded(&RateBudget::default(), later);
        assert_eq!(budget.stored(later).asked_until, None);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn two_headerless_refusals_hold_until_the_next_midnight() {
        let mut budget = Budget::new(0);
        let now = at("2026-03-04T10:00:00Z");
        assert_eq!(
            budget.refused(&RateBudget::default(), None, b"", false, now, 0.0),
            AfterRefusal::Cooldown {
                until: at("2026-03-04T10:01:00Z")
            }
        );
        assert_eq!(
            budget.refused(&RateBudget::default(), None, b"", false, now, 0.0),
            AfterRefusal::Cooldown {
                until: at("2026-03-05T00:00:00Z")
            }
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_refusal_with_a_retry_after_breaks_the_headerless_run() {
        let mut budget = Budget::new(0);
        let first = at("2026-03-04T10:00:00Z");
        budget.refused(&RateBudget::default(), None, b"", false, first, 0.0);
        let (rate, via) = via_app(30);
        budget.refused(&rate, via, b"", false, at("2026-03-04T10:01:00Z"), 0.0);
        assert_eq!(
            budget.refused(
                &RateBudget::default(),
                None,
                b"",
                false,
                at("2026-03-04T10:06:00Z"),
                0.0
            ),
            AfterRefusal::Cooldown {
                until: at("2026-03-04T10:21:00Z")
            }
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_shorter_cooldown_never_shortens_a_longer_one() {
        let mut budget = Budget::new(0);
        let now = at("2026-03-04T10:00:00Z");
        budget.refused(&RateBudget::default(), None, b"", false, now, 0.0);
        budget.refused(&RateBudget::default(), None, b"", false, now, 0.0);
        let (rate, via) = via_app(60);
        assert_eq!(
            budget.refused(&rate, via, b"", false, now, 0.0),
            AfterRefusal::Cooldown {
                until: at("2026-03-05T00:00:00Z")
            }
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn stored_cooldown_is_clamped_on_read() {
        let now = at("2026-03-04T10:00:00Z");
        let stored = StoredBudget {
            cooldown_until: Some(at("2026-03-07T10:00:00Z")),
            day: now.date_naive(),
            backfill_today: 0,
            day_offset_secs: 0,
            ladder_step: 0,
            asked_until: None,
            upgrade_day: None,
            backfill_cap_lifted: false,
            catch_up_faster: false,
        };
        let mut budget = Budget::new(0);
        budget.adopt(&stored, now);
        assert_eq!(
            budget.cooldown_until(now),
            Some(at("2026-03-05T00:30:00Z")),
            "three days ahead is held to half an hour past the next midnight"
        );

        // Late in the day an hour from now is the later bound.
        let late = at("2026-03-04T23:50:00Z");
        let mut budget = Budget::new(0);
        budget.adopt(&stored, late);
        assert_eq!(
            budget.cooldown_until(late),
            Some(at("2026-03-05T00:50:00Z"))
        );

        // A cooldown already past is no cooldown.
        let mut budget = Budget::new(0);
        budget.adopt(
            &StoredBudget {
                cooldown_until: Some(at("2026-03-04T09:00:00Z")),
                ..stored
            },
            now,
        );
        assert_eq!(budget.cooldown_until(now), None);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_stored_count_is_taken_for_its_own_day_only() {
        let now = at("2026-03-04T10:00:00Z");
        let stored = StoredBudget {
            cooldown_until: None,
            day: now.date_naive(),
            backfill_today: BACKFILL_ALLOWANCE.per_day.expect("a daily allowance"),
            day_offset_secs: 0,
            ladder_step: 0,
            asked_until: None,
            upgrade_day: None,
            backfill_cap_lifted: false,
            catch_up_faster: false,
        };
        let mut budget = Budget::new(0);
        budget.adopt(&stored, now);
        assert_eq!(
            budget.admit(Intent::Backfill, now),
            Admission::Deferred {
                until: at("2026-03-05T00:00:00Z")
            },
            "another process spent today's allowance"
        );

        let mut tomorrow = Budget::new(0);
        let next = at("2026-03-05T10:00:00Z");
        tomorrow.adopt(&stored, next);
        assert_eq!(tomorrow.admit(Intent::Backfill, next), Admission::Admitted);

        // The stored offset is the install's, so every process resets together,
        // and one past thirty minutes is not believed.
        let mut offset = Budget::new(0);
        offset.adopt(
            &StoredBudget {
                day_offset_secs: 900,
                ..stored
            },
            now,
        );
        assert_eq!(offset.next_reset(now), at("2026-03-05T00:15:00Z"));
        let mut wild = Budget::new(300);
        wild.adopt(
            &StoredBudget {
                day_offset_secs: 90_000,
                ..stored
            },
            now,
        );
        assert_eq!(wild.next_reset(now), at("2026-03-05T00:05:00Z"));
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

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_store_is_written_only_when_what_it_holds_changes() {
        let store = Arc::new(MemoryStore::default());
        let gov = Governor::new(1000, Box::new(NoopPolicy)).with_budget(
            Budget::new(0),
            Some(store.clone()),
            no_jitter,
        );
        let now = at("2026-03-04T10:00:00Z");
        gov.admit(Intent::User, now);
        let first = store.saves();
        gov.admit(Intent::User, now);
        gov.admit(Intent::Sync, now);
        assert_eq!(
            store.saves(),
            first,
            "a user or sync admission changes nothing kept"
        );
        gov.admit(Intent::Backfill, now);
        assert_eq!(store.saves(), first + 1);
        assert_eq!(store.get().map(|s| s.backfill_today), Some(1));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_snapshot_carries_the_pool_figure_and_the_hold_it_set() {
        let mut budget = Budget::new(0);
        let now = at("2026-03-04T22:00:00Z");
        assert_eq!(budget.snapshot(now).pool, None);
        budget.succeeded(&remaining(2_000, 100), now);
        let seen = budget.snapshot(now);
        let pool = seen.pool.expect("a figure");
        assert_eq!(pool.remaining.daily, 100);
        assert_eq!(pool.remaining.fifteen_minutes, 2_000);
        assert_eq!(pool.limit.daily, 8_000);
        assert_eq!(pool.seen_at, now);
        assert_eq!(seen.pool_hold_until, Some(at("2026-03-05T00:00:00Z")));
        let ffi = FfiRequestBudget::from(seen);
        assert_eq!(ffi.pool_remaining_daily, Some(100));
        assert_eq!(ffi.pool_limit_daily, Some(8_000));
        assert_eq!(
            ffi.pool_hold_until,
            Some(at("2026-03-05T00:00:00Z").timestamp() as f64)
        );
        // A response without the pair leaves the last figure as it was.
        budget.succeeded(&RateBudget::default(), now);
        assert_eq!(budget.snapshot(now).pool, Some(pool));
        // The hold lapses with its time; the figure stays.
        let after = budget.snapshot(at("2026-03-05T00:00:00Z"));
        assert_eq!(after.pool_hold_until, None);
        assert_eq!(after.pool, Some(pool));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_low_figure_holds_the_backfill_and_nothing_else() {
        let mut budget = Budget::new(0);
        let now = at("2026-03-04T22:00:00Z");
        budget.succeeded(&remaining(2_000, 100), now);
        assert_eq!(
            budget.admit(Intent::Backfill, now),
            Admission::Deferred {
                until: at("2026-03-05T00:00:00Z")
            }
        );
        assert_eq!(budget.admit(Intent::Sync, now), Admission::Admitted);
        assert_eq!(budget.admit(Intent::User, now), Admission::Admitted);
        // A healthy figure later does not lift it, and it lapses on its own.
        budget.succeeded(&remaining(2_000, 6_000), now);
        assert!(matches!(
            budget.admit(Intent::Backfill, now),
            Admission::Deferred { .. }
        ));
        assert_eq!(
            budget.admit(Intent::Backfill, at("2026-03-05T00:00:00Z")),
            Admission::Admitted
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn two_garmin_slots_are_never_closer_than_the_gap() {
        let t0 = Instant::now();
        let gap = GARMIN_MIN_GAP;
        assert_eq!(gap, Duration::from_secs(2));
        assert_eq!(garmin_slot(None, t0, gap), t0);
        let first = garmin_slot(None, t0, gap);
        let second = garmin_slot(Some(first), t0, gap);
        assert_eq!(second - first, gap);
        let late = t0 + Duration::from_secs(10);
        assert_eq!(garmin_slot(Some(second), late, gap), late);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_garmin_refusal_without_retry_after_holds_fifteen_minutes_then_doubles() {
        let minutes = |m: u64| Duration::from_secs(m * 60);
        assert_eq!(garmin_hold(1, None), minutes(15));
        assert_eq!(garmin_hold(2, None), minutes(30));
        assert_eq!(garmin_hold(3, None), minutes(60));
        assert_eq!(garmin_hold(40, None), GARMIN_HOLD_MAX);
        assert_eq!(garmin_hold(1, Some(7)), Duration::from_secs(7));
        assert_eq!(garmin_hold(5, Some(7)), Duration::from_secs(7));
        assert_eq!(garmin_hold(1, Some(u64::MAX)), GARMIN_HOLD_MAX);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_garmin_refusal_holds_only_the_garmin_lane() {
        let gov = Governor::new(1000, Box::new(NoopPolicy)).with_garmin_gap(Duration::ZERO);
        let now = at("2026-10-25T10:00:00Z");
        let until = gov.note_garmin_refusal(None, now);
        assert_eq!(until, now + chrono::Duration::minutes(15));
        assert_eq!(gov.garmin_deferred_until(now), Some(until));
        assert_eq!(gov.garmin_deferred_until(until), None);
        assert_eq!(gov.cooldown_until(now), None);
        assert_eq!(gov.admit(Intent::Backfill, now), Admission::Admitted);

        let again = gov.note_garmin_refusal(None, until);
        assert_eq!(again, until + chrono::Duration::minutes(30));
        gov.note_garmin_success();
        let after_success = gov.note_garmin_refusal(None, again);
        assert_eq!(after_success, again + chrono::Duration::minutes(15));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_held_garmin_lane_sends_nothing_and_other_lanes_go() {
        let _clock = crate::test_globals::real_clock();
        crate::runtime::block_on(async {
            let gov = Governor::new(1000, Box::new(NoopPolicy)).with_garmin_gap(Duration::ZERO);
            let until = gov.note_garmin_refusal(Some(600), gov.now());
            assert!(matches!(
                gov.acquire(Lane::Garmin).await,
                Admission::Deferred { until: u } if u == until
            ));
            assert_eq!(gov.acquire(Lane::Backfill).await, Admission::Admitted);
        });
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn garmin_acquires_wait_out_the_gap_and_count_requests() {
        let _clock = crate::test_globals::real_clock();
        crate::runtime::block_on(async {
            let gap = Duration::from_millis(120);
            let gov = Governor::new(1000, Box::new(NoopPolicy)).with_garmin_gap(gap);
            let start = Instant::now();
            for _ in 0..3 {
                assert_eq!(gov.acquire(Lane::Garmin).await, Admission::Admitted);
            }
            assert!(start.elapsed() >= gap * 2, "{:?}", start.elapsed());
            assert_eq!(gov.garmin_requests(), 3);
            gov.note_garmin_refusal(None, gov.now());
            assert_eq!(gov.garmin_requests(), 0, "counted since the last refusal");
        });
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_pacing_only_governor_admits_everything_and_retries_every_refusal() {
        let gov = Governor::new(1000, Box::new(NoopPolicy));
        let now = at("2026-03-04T10:00:00Z");
        let (rate, via) = via_app(600);
        assert_eq!(
            gov.note_refusal(&rate, via, b"", false, now),
            AfterRefusal::RetryInline
        );
        assert_eq!(gov.admit(Intent::Backfill, now), Admission::Admitted);
        assert_eq!(gov.budget_snapshot(now), None);
        assert_eq!(gov.jitter(), 0.0);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_deferred_acquire_sends_nothing_and_takes_no_slot() {
        let now = chrono::Utc::now();
        let gov = Governor::new(1, Box::new(NoopPolicy)).with_budget(Budget::new(0), None, || 1.0);
        let (rate, via) = via_app(600);
        let refused_at = now - chrono::TimeDelta::seconds(601);
        gov.note_refusal(&rate, via, b"", false, refused_at);
        crate::runtime::block_on(async {
            for _ in 0..3 {
                assert!(matches!(
                    gov.acquire(Lane::Backfill).await,
                    Admission::Deferred { .. }
                ));
            }
            assert_eq!(
                *gov.next_at.lock().unwrap(),
                None,
                "a deferred request claimed a dispatch slot"
            );
            assert_eq!(
                gov.acquire(Dispatch::new(Lane::Backfill, Intent::User))
                    .await,
                Admission::Probe,
                "the intent decides, not the lane"
            );
        });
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

        fn saves(&self) -> usize {
            self.held.lock().unwrap().1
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

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn paces_concurrent_acquires_under_target_rate() {
        let _clock = crate::test_globals::real_clock();
        crate::runtime::block_on(async {
            let gov = Arc::new(Governor::new(8, Box::new(NoopPolicy)));
            let start = Instant::now();
            let handles: Vec<_> = (0..8)
                .map(|_| {
                    let g = gov.clone();
                    crate::runtime::spawn(async move { g.acquire(Lane::Interactive).await })
                })
                .collect();
            for h in handles {
                h.await.unwrap();
            }
            // 8 dispatches at 8/s span 7 intervals of 125ms = 875ms minimum.
            // sleep never returns early, so this lower bound is non-flaky.
            assert!(
                start.elapsed() >= Duration::from_millis(800),
                "8 dispatches finished too fast: {:?}",
                start.elapsed()
            );
        });
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn policy_pace_adds_to_interval() {
        let _clock = crate::test_globals::real_clock();
        struct FixedPace(Duration);
        impl Policy for FixedPace {
            fn pace(&self, _lane: Lane) -> Duration {
                self.0
            }
        }
        crate::runtime::block_on(async {
            // Tiny base interval; the 200ms policy pace dominates the spacing.
            let gov = Governor::new(1000, Box::new(FixedPace(Duration::from_millis(200))));
            let start = Instant::now();
            gov.acquire(Lane::Backfill).await;
            gov.acquire(Lane::Backfill).await;
            assert!(
                start.elapsed() >= Duration::from_millis(180),
                "policy pace not applied: {:?}",
                start.elapsed()
            );
        });
    }

    /// Expected behaviour: a lane with no queue limit claims the next slot
    /// behind the schedule however long it already is, and never parks for it
    /// to drain.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn interactive_never_yields() {
        let _clock = crate::test_globals::real_clock();
        crate::runtime::block_on(async {
            let gov = Governor::new(8, Box::new(YieldBackfillPolicy::new()));
            // Eight claims polled once each put the next free slot about a
            // second out, with none of them waited on.
            let mut cx = std::task::Context::from_waker(std::task::Waker::noop());
            let mut claims: Vec<_> = (0..8)
                .map(|_| Box::pin(gov.acquire(Lane::Interactive)))
                .collect();
            for claim in &mut claims {
                let _ = claim.as_mut().poll(&mut cx);
            }
            gov.acquire(Lane::Interactive).await;
            assert_eq!(gov.yields(), 0, "interactive parked for the queue to drain");
        });
    }

    /// Expected behaviour: a backfill request behind a long queue parks until
    /// the queue has drained, rather than taking the slot at the back of it.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn backfill_parks_behind_a_busy_schedule() {
        let _clock = crate::test_globals::real_clock();
        crate::runtime::block_on(async {
            let gov = Arc::new(Governor::new(8, Box::new(YieldBackfillPolicy::new())));
            // Eight interactive claims put the next free slot ~875ms out.
            let mut claims = Vec::new();
            for _ in 0..8 {
                let g = gov.clone();
                claims.push(crate::runtime::spawn(async move {
                    g.acquire(Lane::Interactive).await
                }));
            }
            // Let every claim land before measuring, so the schedule really is
            // backed up rather than about to be.
            tokio::time::sleep(Duration::from_millis(100)).await;
            let start = Instant::now();
            gov.acquire(Lane::Backfill).await;
            assert!(
                start.elapsed() >= Duration::from_millis(300),
                "backfill queued behind interactive instead of parking: {:?}",
                start.elapsed()
            );
            for c in claims {
                c.await.unwrap();
            }
        });
    }

    /// Expected behaviour: with nothing else in flight the backfill pays no
    /// yield at all, so a lone conversion runs at the full shared pace.
    ///
    /// The governor reports the yield itself. Reading it off the wall clock
    /// made the test a load detector: one scheduling hiccup on a busy box put
    /// an idle five-acquire loop over its bound, and because this lives in the
    /// lib target its failure aborted the workspace run before any integration
    /// binary started.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn backfill_alone_pays_no_yield() {
        let _clock = crate::test_globals::real_clock();
        crate::runtime::block_on(async {
            let gov = Governor::new(1000, Box::new(YieldBackfillPolicy::new()));
            for _ in 0..5 {
                gov.acquire(Lane::Backfill).await;
            }
            assert_eq!(
                gov.yields(),
                0,
                "an idle schedule must not make backfill wait"
            );
        });
    }

    /// A counter wired to nothing also reads zero, so the same counter has to
    /// move when the backfill really does park.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_busy_schedule_records_the_yield_it_costs() {
        let _clock = crate::test_globals::real_clock();
        crate::runtime::block_on(async {
            let gov = Arc::new(Governor::new(8, Box::new(YieldBackfillPolicy::new())));
            let mut claims = Vec::new();
            for _ in 0..8 {
                let g = gov.clone();
                claims.push(crate::runtime::spawn(async move {
                    g.acquire(Lane::Interactive).await
                }));
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
            assert_eq!(gov.yields(), 0, "interactive work has no queue limit");

            gov.acquire(Lane::Backfill).await;
            assert_eq!(gov.yields(), 1);

            for c in claims {
                c.await.unwrap();
            }
        });
    }

    // A budget figure holds the backfill through the governor's hold, never
    // through the queue limit, so there is one queue limit for the backfill
    // lane and none for interactive work, whatever has been seen.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_backfill_limit_is_one_value_and_interactive_never_waits() {
        let policy = YieldBackfillPolicy::new();
        assert_eq!(
            policy.max_queue_ahead(Lane::Backfill),
            Some(BACKFILL_MAX_QUEUE_AHEAD)
        );
        assert_eq!(policy.max_queue_ahead(Lane::Interactive), None);
        assert_eq!(policy.pace(Lane::Backfill), Duration::ZERO);
        assert_eq!(policy.pace(Lane::Interactive), Duration::ZERO);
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
        use std::sync::atomic::{AtomicUsize, Ordering};
        use std::sync::mpsc::channel;

        const WINDOW: Duration = Duration::from_secs(1);

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_change_is_announced_at_once_and_the_changes_behind_it_are_held() {
            let t0 = Instant::now();
            let mut state = NoticeState::default();
            assert_eq!(notice_step(&mut state, t0, WINDOW), NoticeStep::Now);
            assert_eq!(
                notice_step(&mut state, t0 + Duration::from_millis(100), WINDOW),
                NoticeStep::Later(Duration::from_millis(900))
            );
            assert_eq!(
                notice_step(&mut state, t0 + Duration::from_millis(200), WINDOW),
                NoticeStep::Held
            );
            notice_sent(&mut state, t0 + WINDOW);
            assert_eq!(
                notice_step(&mut state, t0 + Duration::from_millis(1500), WINDOW),
                NoticeStep::Later(Duration::from_millis(500)),
                "the window runs from the close that sent the last announcement"
            );
            assert_eq!(
                notice_step(&mut state, t0 + Duration::from_millis(3000), WINDOW),
                NoticeStep::Held,
                "an announcement is still scheduled for the window"
            );
            notice_sent(&mut state, t0 + Duration::from_millis(2000));
            assert_eq!(
                notice_step(&mut state, t0 + Duration::from_millis(4000), WINDOW),
                NoticeStep::Now
            );
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn spends_inside_one_window_reach_the_observer_once_until_it_closes() {
            let heard = Arc::new(AtomicUsize::new(0));
            let counted = Arc::clone(&heard);
            let gov = Governor::new(1000, Box::new(NoopPolicy))
                .with_budget(Budget::new(0), None, no_jitter)
                .with_count_notice(Duration::from_secs(3600), move || {
                    counted.fetch_add(1, Ordering::SeqCst);
                });
            let now = at("2026-03-04T10:00:00Z");
            assert_eq!(gov.admit(Intent::Backfill, now), Admission::Admitted);
            assert_eq!(
                heard.load(Ordering::SeqCst),
                1,
                "the first spend is announced"
            );
            for _ in 0..3 {
                assert_eq!(gov.admit(Intent::Backfill, now), Admission::Admitted);
            }
            assert_eq!(
                heard.load(Ordering::SeqCst),
                1,
                "the spends behind it wait for the window to close"
            );
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_read_that_moves_no_count_announces_nothing() {
            let heard = Arc::new(AtomicUsize::new(0));
            let counted = Arc::clone(&heard);
            let gov = Governor::new(1000, Box::new(NoopPolicy))
                .with_budget(Budget::new(0), None, no_jitter)
                .with_count_notice(Duration::from_secs(3600), move || {
                    counted.fetch_add(1, Ordering::SeqCst);
                });
            let now = at("2026-03-04T10:00:00Z");
            gov.budget_snapshot(now);
            gov.deferred_until(Intent::Backfill, now);
            gov.budget_snapshot(now);
            assert_eq!(heard.load(Ordering::SeqCst), 0);
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn the_window_close_announces_the_changes_it_held() {
            let (tx, rx) = channel();
            let gov = Governor::new(1000, Box::new(NoopPolicy))
                .with_budget(Budget::new(0), None, no_jitter)
                .with_count_notice(Duration::from_millis(50), move || {
                    let _ = tx.send(());
                });
            let now = at("2026-03-04T10:00:00Z");
            gov.admit(Intent::Backfill, now);
            for _ in 0..3 {
                gov.admit(Intent::Backfill, now);
            }
            let wait = Duration::from_secs(5);
            rx.recv_timeout(wait).expect("the first spend is announced");
            rx.recv_timeout(wait)
                .expect("the held spends are announced when the window closes");
            assert!(
                rx.try_recv().is_err(),
                "three held spends are one announcement, not three"
            );
        }
    }
}
