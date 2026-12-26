//! The governor that paces and admits each request, and the notice that the day's count moved.

use super::*;

/// The least time between two announcements that the day's count moved. A
/// burst of spends announces its first change at once and its last change when
/// the window closes, so the count on screen is never older than one window.
pub(super) const COUNT_NOTICE_WINDOW: Duration = Duration::from_secs(1);

/// What the count notice knows: when it last sent, and whether a send is
/// already scheduled for the close of the window.
#[derive(Debug, Default)]
pub(super) struct NoticeState {
    pub(super) last: Option<Instant>,
    pub(super) pending: bool,
}

/// What a change to the count does about the announcement.
#[derive(Debug, PartialEq, Eq)]
pub(super) enum NoticeStep {
    /// Announce now.
    Now,
    /// Announce once this long from now, when the window closes.
    Later(Duration),
    /// An announcement is already scheduled and will carry this change too.
    Held,
}

/// Decide what a change at `now` does, and record it. Pure, so the window is
/// read off the instants it is given rather than the clock.
pub(super) fn notice_step(state: &mut NoticeState, now: Instant, window: Duration) -> NoticeStep {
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
pub(super) fn notice_sent(state: &mut NoticeState, now: Instant) {
    state.pending = false;
    state.last = Some(now);
}

/// Tells the observer the day's count moved, at most once per window. A window
/// that holds changes closes on a thread of its own, and at most one such
/// thread is pending at a time.
pub(super) struct CountNotice {
    pub(super) window: Duration,
    pub(super) sink: Arc<dyn Fn() + Send + Sync>,
    pub(super) state: Arc<Mutex<NoticeState>>,
}

impl CountNotice {
    pub(super) fn new(window: Duration, sink: impl Fn() + Send + Sync + 'static) -> Self {
        Self {
            window,
            sink: Arc::new(sink),
            state: Arc::new(Mutex::new(NoticeState::default())),
        }
    }

    /// The count moved now.
    pub(super) fn moved(&self) {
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

    pub(super) fn close_window_after(&self, wait: Duration) {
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
pub(super) fn announce_count_moved() {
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
    pub(super) min_interval: Duration,
    pub(super) next_at: std::sync::Mutex<Option<Instant>>,
    pub(super) policy: Box<dyn Policy>,
    /// Acquires that actually parked waiting for a higher lane to drain. The
    /// yield is otherwise only visible as elapsed time, which reads as load
    /// rather than as policy.
    pub(super) yields: std::sync::atomic::AtomicU64,
    pub(super) budget: Option<std::sync::Mutex<Budget>>,
    pub(super) store: Option<Arc<dyn BudgetStore>>,
    /// The Garmin lane's own gap and hold. Garmin traffic draws on none of the
    /// intervals.icu budget, and its refusals hold none of it.
    pub(super) garmin: std::sync::Mutex<GarminLane>,
    pub(super) garmin_gap: Duration,
    /// Where the lane's hold is kept across processes, or `None` to keep it
    /// in memory only.
    pub(super) garmin_hold: Option<Arc<dyn GarminHoldStore>>,
    /// The source of every jitter draw. Zero unless a budget is installed, so
    /// a pacing-only governor waits exactly what it is asked to.
    pub(super) jitter: fn() -> f64,
    /// The source of every instant the budget is asked or told about.
    pub(super) clock: fn() -> DateTime<Utc>,
    /// Announces that the day's counts moved, at most once per window.
    pub(super) count_notice: CountNotice,
    /// Whether a retry backoff is counted and not slept. Off in production.
    pub(super) skip_backoff_waits: bool,
    /// The retry backoff not slept, in nanoseconds.
    pub(super) skipped_backoff_nanos: std::sync::atomic::AtomicU64,
    /// Whether the budget answers. A test's process governor holds one that
    /// stays silent until a test takes it with [`Governor::live_budget`].
    #[cfg(test)]
    pub(super) budget_live: std::sync::atomic::AtomicBool,
}

/// No jitter, for a governor whose waits a test reads back.
pub(super) fn no_jitter() -> f64 {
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

    pub(super) fn garmin_state<R>(&self, f: impl FnOnce(&mut GarminLane) -> R) -> R {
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
    pub(super) async fn garmin_gap_wait(&self) {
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
    pub(super) fn with_budget_state<R>(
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

    /// Whether an upgrade day is held, in the stored row or in this process.
    /// Read without rolling the day or writing the row back, so a launch that
    /// holds none counts nothing to find out.
    pub fn upgrade_day_held(&self) -> bool {
        #[cfg(test)]
        if !self.budget_live.load(std::sync::atomic::Ordering::SeqCst) {
            return false;
        }
        let Some(budget) = self.budget.as_ref() else {
            return false;
        };
        let stored = self
            .store
            .as_ref()
            .and_then(|store| store.load())
            .is_some_and(|stored| stored.upgrade_day.is_some());
        stored || budget.lock_recover().upgrade_day.is_some()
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

    /// Say whether original files are owed, at `now`. `None` on a pacing-only
    /// governor.
    pub fn note_originals_owed(&self, now: DateTime<Utc>, owed: bool) -> Option<()> {
        self.with_budget_state(now, |budget| budget.set_originals_owed(owed))
    }

    /// Waive or restore the originals' tenth for this process, at `now`.
    /// `None` on a pacing-only governor.
    pub fn waive_originals_share(&self, now: DateTime<Utc>, waived: bool) -> Option<()> {
        self.with_budget_state(now, |budget| budget.set_originals_share_waived(waived))
    }

    /// Let original files draw past their tenth for today, at `now`. `None`
    /// on a pacing-only governor.
    pub fn ask_originals_more(&self, now: DateTime<Utc>) -> Option<()> {
        self.with_budget_state(now, |budget| budget.ask_originals_more(now))
    }

    /// What original files have left today, at `now`.
    pub fn originals_day(&self, now: DateTime<Utc>) -> Option<OriginalsDay> {
        self.with_budget_state(now, |budget| budget.originals_day(now))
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

    /// Whether an upgrade day is stored and the catch-up is drawn at the
    /// install's own share, so the athlete can go back to the slower pace.
    pub fn catch_up_slower_offered(&self, now: DateTime<Utc>) -> bool {
        self.with_budget_state(now, |budget| {
            budget.catch_up_faster && budget.upgrade_day.is_some()
        })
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
    pub(super) async fn yield_to_higher_lanes(&self, lane: Lane) {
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
    pub(super) fn reset_budget(&self) {
        if let Some(budget) = &self.budget {
            *budget.lock_recover() = Budget::new(0);
        }
    }
}
