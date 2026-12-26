//! The request budget: what has been spent in each window and when the next ask may go.

use super::*;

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
    pub(super) backfill_allowance: Allowance,
    pub(super) sync_allowance: Allowance,
    pub(super) day_offset: TimeDelta,
    pub(super) day: Option<NaiveDate>,
    pub(super) today: DayCounts,
    pub(super) backfill_recent: VecDeque<DateTime<Utc>>,
    pub(super) sync_recent: VecDeque<DateTime<Utc>>,
    pub(super) cooldown_until: Option<DateTime<Utc>>,
    /// Counts the refusals that set a cooldown. A request carries the count it
    /// was admitted under, so a success from before the latest refusal can be
    /// told from the probe that follows it.
    pub(super) refusal_generation: u64,
    /// The end of the last `Retry-After` a refusal carried.
    pub(super) asked_until: Option<DateTime<Utc>>,
    pub(super) ladder_step: u32,
    pub(super) refusals_in_a_row: u32,
    pub(super) headerless_in_a_row: u32,
    pub(super) last_probe_at: Option<DateTime<Utc>>,
    /// Until when a low budget figure on a response holds the backfill.
    pub(super) low_figure_until: Option<DateTime<Utc>>,
    /// The last budget pair a response carried.
    pub(super) pool_seen: Option<PoolFigure>,
    /// The budget day that carries the upgrade share. Set once.
    pub(super) upgrade_day: Option<NaiveDate>,
    /// Successful responses that carried the remaining-budget pair.
    pub(super) pair_responses: u32,
    /// The latest remaining-budget pair and when it arrived.
    pub(super) last_pair: Option<(RateWindows, DateTime<Utc>)>,
    /// The stored switch that lifts the backfill's day cap.
    pub(super) backfill_cap_lifted: bool,
    /// The stored switch that returns an upgrade's catch-up to the install's
    /// own daily share.
    pub(super) catch_up_faster: bool,
    /// Whether the held credential is a personal key. The switch lifts nothing
    /// on any other sign-in, since the shared pool of the OAuth application
    /// is not the athlete's to spend.
    pub(super) key_session: bool,
    /// Whether original files may draw past their tenth of the day's figure
    /// for this process. Never stored, so a restart returns to the tenth.
    pub(super) originals_share_waived: bool,
    /// Whether original files are owed and may be asked for, as the pass that
    /// owns them last said. Never stored: it is the library's fact, read again
    /// at every start.
    pub(super) originals_owed: bool,
    /// The budget day the athlete asked original files to draw past their
    /// tenth. Stored, so a relaunch and the background worker honour it.
    pub(super) originals_more_day: Option<NaiveDate>,
}

/// What original files may still draw on a budget day, for the control that
/// asks for more of it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct OriginalsDay {
    /// What the originals' own tenth has left, nothing once more was asked.
    pub left_of_share: u32,
    /// The requests original files may still draw today when more is asked:
    /// what is under the day's ceiling that keeps the new activities' part back.
    pub room: u32,
    /// Whether more was asked for today.
    pub asked: bool,
    pub next_reset: DateTime<Utc>,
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
            originals_owed: false,
            originals_more_day: None,
        }
    }

    /// Let original files draw past their tenth for the budget day `now` falls
    /// in, up to the day's ceiling. The next day returns the tenth.
    pub fn ask_originals_more(&mut self, now: DateTime<Utc>) {
        self.roll(now);
        self.originals_more_day = Some(self.budget_day(now));
    }

    pub(super) fn originals_more_asked(&self, now: DateTime<Utc>) -> bool {
        self.originals_more_day == Some(self.budget_day(now))
    }

    /// Where original files stop on a day they were asked for more: the day's
    /// figure less its originals' tenth, which stays free for new activities.
    pub(super) fn originals_more_ceiling(&self, now: DateTime<Utc>) -> u32 {
        let whole = self.backfill_day_share_for(now, false).unwrap_or_else(|| {
            u32::try_from(
                self.pool_seen
                    .map_or(SHARED_LIMITS.daily, |s| s.limit.daily),
            )
            .unwrap_or(u32::MAX)
        });
        whole - whole / ORIGINALS_SHARE_DIVISOR
    }

    /// Every request counted today, whatever its intent.
    pub(super) fn day_total(&self) -> u32 {
        self.today
            .user
            .saturating_add(self.today.sync)
            .saturating_add(self.today.backfill)
    }

    /// What original files have left today, and the room a request for more
    /// would use.
    pub fn originals_day(&mut self, now: DateTime<Utc>) -> OriginalsDay {
        self.roll(now);
        let asked = self.originals_more_asked(now);
        OriginalsDay {
            left_of_share: if asked {
                0
            } else {
                self.originals_day_share(now)
                    .saturating_sub(self.today.originals)
            },
            room: self
                .originals_more_ceiling(now)
                .saturating_sub(self.day_total()),
            asked,
            next_reset: self.next_reset(now),
        }
    }

    /// Say whether original files are owed, so the catch-up downloads leave
    /// the originals the part of the day's figure they have not drawn yet.
    pub fn set_originals_owed(&mut self, owed: bool) {
        self.originals_owed = owed;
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
    pub(super) fn backfill_allowance_today(&self) -> Allowance {
        self.backfill_allowance_for(true)
    }

    /// The backfill's allowance for a request that is `catch_up` work or not.
    /// Only catch-up work (elevation, series, originals) draws at the upgrade
    /// pace; a track download draws on the install's own share.
    pub(super) fn backfill_allowance_for(&self, catch_up: bool) -> Allowance {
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
    pub(super) fn backfill_day_share(&self, now: DateTime<Utc>) -> Option<u32> {
        self.backfill_day_share_for(now, true)
    }

    pub(super) fn backfill_day_share_for(&self, now: DateTime<Utc>, catch_up: bool) -> Option<u32> {
        let per_day = self.backfill_allowance_for(catch_up).per_day?;
        if self.upgrade_day == Some(self.budget_day(now)) {
            Some(per_day.max(UPGRADE_DAY_BACKFILL_SHARE))
        } else {
            Some(per_day)
        }
    }

    /// The budget day `now` falls in: the UTC date, starting at this install's
    /// offset past midnight.
    pub(super) fn budget_day(&self, now: DateTime<Utc>) -> NaiveDate {
        (now - self.day_offset).date_naive()
    }

    /// When the budget day `now` falls in ends and the daily count resets.
    pub fn next_reset(&self, now: DateTime<Utc>) -> DateTime<Utc> {
        start_of(self.budget_day(now).succ_opt().unwrap_or(NaiveDate::MAX)) + self.day_offset
    }

    /// The next midnight UTC after `now`, plus this install's offset.
    pub(super) fn next_midnight(&self, now: DateTime<Utc>) -> DateTime<Utc> {
        start_of(now.date_naive().succ_opt().unwrap_or(NaiveDate::MAX)) + self.day_offset
    }

    /// Start a new day's counts when `now` has moved into one, and forget the
    /// fifteen-minute entries that have left the window.
    pub(super) fn roll(&mut self, now: DateTime<Utc>) {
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
    pub(super) fn user_hold_in_cooldown(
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
    pub(super) fn backfill_held_until(&self, now: DateTime<Utc>) -> Option<DateTime<Utc>> {
        self.backfill_held_until_for(now, true)
    }

    /// `catch_up` is work the upgrade's slower pace limits and that leaves the
    /// originals their part of the day. A track download and an original file
    /// are neither: they draw on the install's own day figure.
    pub(super) fn backfill_held_until_for(
        &self,
        now: DateTime<Utc>,
        catch_up: bool,
    ) -> Option<DateTime<Utc>> {
        let low_figure = self.pool_hold_until(now);
        let reserve = if catch_up {
            self.originals_reserve(now)
        } else {
            0
        };
        let whole = self
            .backfill_day_share_for(now, false)
            .filter(|share| self.today.backfill.saturating_add(reserve) >= *share)
            .map(|_| self.next_reset(now));
        // The slower pace counts only the downloads that are not originals.
        let paced = self
            .backfill_day_share_for(now, true)
            .filter(|_| {
                catch_up
                    && self.backfill_day_share_for(now, false)
                        != self.backfill_day_share_for(now, true)
            })
            .filter(|share| self.today.backfill.saturating_sub(self.today.originals) >= *share)
            .map(|_| self.next_reset(now));
        [
            low_figure,
            whole,
            paced,
            window_full(&self.backfill_recent, self.backfill_allowance_for(catch_up)),
        ]
        .into_iter()
        .flatten()
        .max()
    }

    /// What the catch-up downloads leave of the day's figure: the originals'
    /// share they have not drawn yet, while original files are owed.
    pub(super) fn originals_reserve(&self, now: DateTime<Utc>) -> u32 {
        if !self.originals_owed
            || self.originals_share_is_waived()
            || self.originals_more_asked(now)
        {
            return 0;
        }
        self.originals_day_share(now)
            .saturating_sub(self.today.originals)
    }

    /// The originals' day figure on the budget day `now` falls in: a tenth of
    /// the backfill's day figure, or while the cap is lifted a tenth of the
    /// pool's daily limit as the last response reported it (the shared limit
    /// before one has).
    pub(super) fn originals_day_share(&self, now: DateTime<Utc>) -> u32 {
        if self.originals_share_is_waived() {
            return u32::MAX;
        }
        if self.originals_more_asked(now) {
            return self.originals_more_ceiling(now);
        }
        // The install's own share, whatever pace the catch-up is on.
        let whole = match self.backfill_day_share_for(now, false) {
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
    pub(super) fn original_files_held_until(&self, now: DateTime<Utc>) -> Option<DateTime<Utc>> {
        let own =
            (self.today.originals >= self.originals_day_share(now)).then(|| self.next_reset(now));
        // Past their tenth, the originals leave the rest of the day to everything else.
        let ceiling = (self.originals_more_asked(now)
            && !self.originals_share_is_waived()
            && self.day_total() >= self.originals_more_ceiling(now))
        .then(|| self.next_reset(now));
        [self.backfill_held_until_for(now, false), own, ceiling]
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

    pub(super) fn admit_inner(&mut self, intent: Intent, now: DateTime<Utc>) -> Admission {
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
    pub(super) fn hold_on_low_figure(&mut self, rate: &RateBudget, now: DateTime<Utc>) {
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
    pub(super) fn asked_until(&self, now: DateTime<Utc>) -> Option<DateTime<Utc>> {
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
            originals_more_day: self.originals_more_day.filter(|asked| *asked == day),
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
        self.originals_more_day = stored.originals_more_day;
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
