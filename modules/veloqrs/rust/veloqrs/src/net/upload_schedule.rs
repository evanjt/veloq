//! When the recording upload queue is due, decided in Rust, and the drain that
//! follows.
//!
//! One worker sleeps until the earliest pending recording is due or the
//! connection comes back, then drains the queue itself through
//! `upload_recording::drain`, in the foreground or not. It sweeps the landed
//! uploads through `upload_recording::sweep` when it starts, after each drain,
//! and on an online wake while the last sweep left work owed, which is what
//! deletes a ride once intervals.icu has it.
//!
//! The worker re-reads the queue on every wake and never trusts a clock it
//! computed earlier. Anything that can make a recording due sooner than the
//! sleeper believes nudges it (a recording saved, a ride requeued, a failed
//! attempt that set a new backoff, the athlete granting write permission).

use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use crate::error::with_reader;
use crate::net::connectivity;
use crate::net::upload_recording::{Live, drain, sweep};
use crate::persistence::recordings::pooled;

/// How long the worker rests when nothing wakes it: with nothing pending, while
/// offline, and after a drain. A drain stops on an outcome the rest of the
/// queue would meet too, a refused credential among them, which sets no
/// backoff, so resting here is what keeps that ride from being sent in a loop.
pub const RESTING_WAIT: Duration = Duration::from_secs(5 * 60);

/// The schedule, with everything it reads and does handed in.
///
/// `sweep` finishes what an upload could not in the moment, and answers whether
/// it left work owed. It runs once when the loop starts, for whatever an earlier
/// process left, after every drain, for what that drain landed, and on an
/// online wake while the last sweep answered owed, since nothing else would
/// bring it back once the queue is empty.
///
/// `next_due` answers the epoch millisecond the earliest pending recording is
/// due at, `None` when nothing is pending or the queue cannot be read. `wait`
/// sleeps for at most the duration and returns false to end the loop, which is
/// how a test stops it and nothing else.
pub fn schedule_loop(
    mut now_ms: impl FnMut() -> i64,
    mut next_due: impl FnMut() -> Option<i64>,
    mut wait: impl FnMut(Duration) -> bool,
    mut offline: impl FnMut() -> bool,
    mut drain: impl FnMut(),
    mut sweep: impl FnMut() -> bool,
) {
    let mut owed = sweep();
    loop {
        // A sweep asked for while offline stays owed until the device is back.
        owed |= SWEEP_ASKED.swap(false, Ordering::SeqCst);
        let mut drained = false;
        let rest = match next_due() {
            None => RESTING_WAIT,
            Some(due) if due > now_ms() => {
                Duration::from_millis((due - now_ms()) as u64).min(RESTING_WAIT)
            }
            Some(_) if offline() => RESTING_WAIT,
            Some(_) => {
                drain();
                drained = true;
                RESTING_WAIT
            }
        };
        if drained || (owed && !offline()) {
            owed = sweep();
        }
        if !wait(rest) {
            return;
        }
    }
}

static RUNNING: AtomicBool = AtomicBool::new(false);

/// Work the sweep finishes was made outside the schedule, such as a correction
/// of a landed lift that owes intervals.icu its new file.
static SWEEP_ASKED: AtomicBool = AtomicBool::new(false);

/// Have the schedule run its sweep on its next pass, and wake it.
pub fn ask_for_sweep() {
    SWEEP_ASKED.store(true, Ordering::SeqCst);
    start_or_wake();
}

/// Whether a drain of the queue is in flight now, apart from the worker's
/// sleep between drains.
static DRAINING: AtomicBool = AtomicBool::new(false);

/// The athlete cancelled the drain, so the worker leaves the queue alone until
/// Run now, or until the next launch, which starts it clear.
static CANCELLED: AtomicBool = AtomicBool::new(false);

/// Whether the athlete has cancelled the drain and not asked again.
pub(crate) fn cancelled() -> bool {
    CANCELLED.load(Ordering::SeqCst)
}

/// Stop the drain after the file in flight, and keep the worker from starting
/// another until [`run_now`]. Answers whether a drain was running.
pub(crate) fn cancel() -> bool {
    let draining = draining();
    if draining {
        CANCELLED.store(true, Ordering::SeqCst);
    }
    draining
}

/// A drain that ran to its end has nothing left for a cancel to hold back.
pub(crate) fn forget_cancel() {
    CANCELLED.store(false, Ordering::SeqCst);
}

/// Lift a cancel and drain what is pending now.
pub(crate) fn run_now() {
    CANCELLED.store(false, Ordering::SeqCst);
    start_or_wake();
}

/// Whether the worker is draining the queue now.
pub(crate) fn draining() -> bool {
    DRAINING.load(Ordering::SeqCst)
}

/// Start the worker if it is not running, and wake it either way.
///
/// Idempotent: the app calls it when the engine is ready and again after the
/// athlete grants write permission.
pub fn start_or_wake() {
    if let Some(slot) = crate::threads::JobSlot::claim(&RUNNING) {
        crate::threads::spawn_named("veloq-upsched", move || {
            let _slot = slot;
            schedule_loop(
                || chrono::Utc::now().timestamp_millis(),
                || {
                    // A lift saved now is queued before the queue is read.
                    crate::objects::strength_live::settle_due_lift();
                    with_reader(pooled::next_due_at)
                        .ok()
                        .and_then(Result::ok)
                        .flatten()
                },
                |wait| {
                    connectivity::sleep_or_online_edge_or_nudge(wait);
                    true
                },
                connectivity::is_offline,
                || {
                    if cancelled() {
                        return;
                    }
                    DRAINING.store(true, Ordering::SeqCst);
                    drain(&Live, &|| chrono::Utc::now().timestamp_millis());
                    DRAINING.store(false, Ordering::SeqCst);
                },
                || sweep(&Live, &|| chrono::Utc::now().timestamp_millis()),
            );
        });
    }
    connectivity::nudge();
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::{Cell, RefCell};
    use std::collections::VecDeque;

    /// Runs `schedule_loop` over a scripted clock: each wake advances time by
    /// the slept duration (or by the scripted jump), and the loop stops after
    /// `wakes` of them. Returns how many drains ran and how long each wait was.
    struct Run {
        drained: usize,
        _waits: Vec<Duration>,
        _order: String,
    }

    fn run(
        start: i64,
        due: impl Fn(i64) -> Option<i64>,
        offline: impl Fn(i64) -> bool,
        wakes: usize,
    ) -> Run {
        run_with_sweeps(start, due, offline, wakes, Vec::new())
    }

    /// `run`, with each sweep answering the next of `owed` in turn, and nothing
    /// owed once those answers run out.
    fn run_with_sweeps(
        start: i64,
        due: impl Fn(i64) -> Option<i64>,
        offline: impl Fn(i64) -> bool,
        wakes: usize,
        owed: Vec<bool>,
    ) -> Run {
        let now = Cell::new(start);
        let drained = Cell::new(0);
        let waits = RefCell::new(Vec::new());
        let order = RefCell::new(String::new());
        let owed = RefCell::new(VecDeque::from(owed));
        schedule_loop(
            || now.get(),
            || due(now.get()),
            |wait| {
                waits.borrow_mut().push(wait);
                now.set(now.get() + wait.as_millis() as i64);
                waits.borrow().len() < wakes
            },
            || offline(now.get()),
            || {
                drained.set(drained.get() + 1);
                order.borrow_mut().push('d');
            },
            || {
                order.borrow_mut().push('s');
                owed.borrow_mut().pop_front().unwrap_or(false)
            },
        );
        Run {
            drained: drained.get(),
            _waits: waits.into_inner(),
            _order: order.into_inner(),
        }
    }

    #[test]
    fn a_due_ride_online_is_drained() {
        let r = run(1_000, |_| Some(0), |_| false, 1);
        assert_eq!(r.drained, 1);
    }

    #[test]
    fn a_worker_that_panics_frees_the_slot_for_the_next_start() {
        static LATCH: AtomicBool = AtomicBool::new(false);
        let held = crate::threads::JobSlot::claim(&LATCH).expect("the slot starts free");
        assert!(
            crate::threads::JobSlot::claim(&LATCH).is_none(),
            "one worker at a time"
        );
        let worker = std::thread::spawn(move || {
            let _held = held;
            panic!("the drain failed");
        });
        assert!(worker.join().is_err());
        assert!(
            crate::threads::JobSlot::claim(&LATCH).is_some(),
            "the unwound worker released the slot"
        );
    }
}
