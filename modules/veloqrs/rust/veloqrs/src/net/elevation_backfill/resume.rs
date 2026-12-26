//! The ladder that restarts a stalled elevation pass.

use super::*;

/// Rounds of re-asking a pass gives the tracks the connection refused.
///
/// Bounded, and small: one ask already carries the lane's own three retries,
/// so this is the ladder above that one, for an outage that outlives a single
/// request rather than one that outlives the pass.
pub const BACKFILL_RETRY_ROUNDS: usize = 2;

/// What each retry round waits before it asks again, longest last.
pub fn backfill_retry_delays() -> [Duration; BACKFILL_RETRY_ROUNDS] {
    [Duration::from_millis(500), Duration::from_secs(2)]
}

/// How long a resume attempt waits after the one before it, longest last.
///
/// The last entry is the resting rate, five minutes: an answered track never
/// waits, so the ladder only covers an outage or pushback, and a Retry-After
/// longer than a rung is honoured by the cooldown check rather than by the
/// ladder. This is the ladder between passes, where [`backfill_retry_delays`]
/// is the one inside a single pass.
pub const RESUME_WAITS: [Duration; 3] = [
    Duration::from_secs(60),
    Duration::from_secs(120),
    Duration::from_secs(300),
];

/// What the attempt after `attempts` earlier ones waits, capped at the last rung.
pub fn resume_wait(attempts: usize) -> Duration {
    RESUME_WAITS[attempts.min(RESUME_WAITS.len() - 1)]
}

/// Whether a ladder is climbing in this process. One at a time: a second start
/// joins the ladder that is already running rather than laying a parallel one.
pub(super) static RESUME_ARMED: AtomicBool = AtomicBool::new(false);

/// Holds the single-ladder slot. Release is structural, like `JobSlot`'s, so a
/// panic anywhere in the climb cannot leave the resume armed for the life of
/// the process. The crate unwinds and the panic hook logs rather than aborting,
/// so a release written as the last statement of the thread body is skipped.
pub(super) struct ResumeGuard;

impl Drop for ResumeGuard {
    fn drop(&mut self) {
        RESUME_ARMED.store(false, Ordering::SeqCst);
    }
}

impl ResumeGuard {
    /// Claim the slot, or `None` when a ladder is already climbing.
    pub(super) fn claim() -> Option<Self> {
        RESUME_ARMED
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .ok()
            .map(|_| ResumeGuard)
    }
}

/// The ladder itself, with everything it waits on handed in.
///
/// Split out so the schedule can be exercised without spending an evening on
/// it, the same way `drain_queue_with` splits the fetch out of the walk. A
/// sleep that ends early still counts as a rung climbed, so an online edge
/// shortens the wait it lands in without resetting the ladder, and a flapping
/// connection cannot hold it at its first rung.
///
/// **This is the one background loop in the crate with no external cancel, and
/// that is deliberate.** Every other one is either bounded, like both slot
/// drivers through `wait_on_slot`, or cooperatively stopped. The queue reading
/// empty finishes the job; a pause or disabled detector ends this climb until
/// Resume or Route Matching being turned back on arms another. A
/// cancel would need a terminal state distinguishable from those, and the
/// climb it would stop costs one sleeping thread waking at most every half
/// hour, so there is nothing for a caller to gain by stopping it.
///
/// `sleep` returning false ends the climb, which is how a test stops it and
/// nothing else. `elevation_resume_ladder.rs` pins all of this, the absence
/// included.
pub fn resume_ladder(
    sleep: impl FnMut(Duration) -> bool,
    remaining: impl FnMut() -> Option<u64>,
    offline: impl FnMut() -> bool,
    paused_or_switched_off: impl FnMut() -> bool,
    engine_gone: impl FnMut() -> bool,
    attempt: impl FnMut(),
) {
    resume_ladder_with_hold(
        sleep,
        remaining,
        offline,
        paused_or_switched_off,
        engine_gone,
        || false,
        attempt,
    );
}

/// The ladder, holding every attempt while the downloads are held.
///
/// `held` answers whether a refusal, the backfill's deferral or a low pool
/// figure holds the downloads. The ladder is the outage backoff only: its waits
/// are its own rungs, and a rung that lands inside a hold sends nothing. The
/// resume sleeper is the one waker for a refusal that lifts.
pub fn resume_ladder_with_hold(
    mut sleep: impl FnMut(Duration) -> bool,
    mut remaining: impl FnMut() -> Option<u64>,
    mut offline: impl FnMut() -> bool,
    mut paused_or_switched_off: impl FnMut() -> bool,
    mut engine_gone: impl FnMut() -> bool,
    mut held: impl FnMut() -> bool,
    mut attempt: impl FnMut(),
) {
    let mut attempts = 0usize;
    let mut last_remaining = remaining();
    loop {
        // A pass that drained part of the queue since the last rung was
        // healthy, so the next follows at once and the climb starts again from
        // the bottom. Only a pass that moved nothing waits and climbs.
        let drained = matches!(
            (remaining(), last_remaining),
            (Some(now), Some(before)) if now < before
        );
        let rung = if drained {
            Duration::ZERO
        } else {
            resume_wait(attempts)
        };
        if !sleep(rung) {
            return;
        }
        attempts = if drained { 0 } else { attempts + 1 };
        let left = remaining();
        // Zero is the one answer that ends the ladder for good. A queue that
        // cannot be read is not an empty one, so it climbs and asks again.
        if left == Some(0) {
            return;
        }
        // The ladder is for a connection that is failing. A queue that shrank
        // since the last rung is being drained, so the climb starts again from
        // the bottom and a slow healthy drain never reaches the long waits.
        if let (Some(now), Some(before)) = (left, last_remaining)
            && now < before
        {
            attempts = 0;
        }
        if left.is_some() {
            last_remaining = left;
        }
        // A destroyed engine reads as an unreadable queue and so climbed for the
        // life of the process, waking every few minutes against a handle that was
        // gone. Asked separately because that is the only way to tell it from a
        // read that failed for a moment, and a moment must end nothing. A
        // restore re-arms the ladder itself and a clear empties the queue, so
        // neither path needs this climb to survive the engine it works for.
        if engine_gone() {
            return;
        }
        // A paused or switched-off install needs no further attempts. Resume
        // or switching Route Matching back on lays a new ladder.
        if paused_or_switched_off() {
            return;
        }
        // A rung spent offline costs no request and still moves up the ladder,
        // so a device that is away for an evening is not asked every minute
        // when it comes back.
        if offline() {
            continue;
        }
        // A rung inside a hold sends nothing: the sleeper restarts the
        // downloads when the hold lifts.
        if held() {
            continue;
        }
        attempt();
    }
}

/// What a production rung waits on: its own clock, or the connection coming
/// back, whichever is first. Always climbs, since in production the ladder
/// ends on the queue, pause or switch and never on the sleep.
pub fn resume_sleep(wait: Duration) -> bool {
    crate::net::connectivity::sleep_or_online_edge(wait);
    true
}

/// Put a climb on a thread, unless one is already running. Returns the thread
/// so a test can wait on it; production drops the handle and lets it run.
pub(super) fn spawn_resume_ladder(
    climb: impl FnOnce() + Send + 'static,
) -> Option<std::thread::JoinHandle<()>> {
    let slot = ResumeGuard::claim()?;
    Some(crate::threads::spawn_background("veloq-elev", move || {
        let _slot = slot;
        climb();
    }))
}

/// Whether the engine this ladder works for is still installed.
///
/// A read of the queue answers `None` for a destroyed engine and for a read
/// that failed, and the ladder must end on the first and never on the second.
/// This is the cheap, unambiguous half: no lock is taken for long and there is
/// no query behind it.
pub(super) fn engine_gone() -> bool {
    crate::persistence::lock_engine_recover().is_none()
}

/// Whether the elevation pass in flight fetches the series of the tracks it
/// owes: it holds the slot, Route Matching is on, nothing paused it, and the
/// athlete's answers grant the download.
pub(crate) fn elevation_pass_covers_series() -> bool {
    use crate::net::stream_backfill::{SeriesPermission, current_series_permission};
    BACKFILL.running.load(Ordering::SeqCst)
        && !detection_switched_off()
        && !elevation_backfill_paused()
        && crate::error::with_reader(current_series_permission)
            .ok()
            .and_then(Result::ok)
            == Some(SeriesPermission::Granted)
}

/// Put a ladder behind the pass, unless one is already climbing.
///
/// `before` is the queue as it stood before the pass that was just started, so
/// the first rung can tell that pass drained part of it. Every later read
/// waits for the pass in flight to end first: a count taken mid-pass would
/// read as no progress and put a healthy drain back on the wait.
pub(super) fn arm_resume_ladder(before: Option<u64>) {
    spawn_resume_ladder(move || {
        let mut before = before;
        resume_ladder_with_hold(
            resume_sleep,
            move || {
                if let Some(n) = before.take() {
                    return Some(n);
                }
                while BACKFILL.running.load(Ordering::SeqCst) {
                    std::thread::sleep(Duration::from_millis(250));
                }
                match with_persistent_engine(|engine| engine.elevation_backfill_remaining()) {
                    Some(Ok(n)) => Some(n),
                    _ => None,
                }
            },
            crate::net::connectivity::is_offline,
            || elevation_backfill_paused() || detection_switched_off(),
            engine_gone,
            || crate::net::resume::downloads_hold().is_some(),
            || {
                start_pass();
            },
        );
    });
}
