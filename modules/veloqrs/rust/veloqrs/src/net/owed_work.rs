//! The work an open, a credential or a retry leaves owed, run on one thread of
//! its own so none of them holds the thread that asked.
//!
//! Each start below counts a queue before it decides, and on a launch those
//! counts sat on the JavaScript thread before the first screen. The run now
//! waits for the engine to answer its first feed read, so the launch's own
//! reads go first, with a short timer for a process that never reads the feed.
//! It is single flight: an ask that arrives while a run is going marks the
//! work asked again, and the run takes one more round for it, against the
//! engine installed when that round starts.
//!
//! A rebuild's catalogue copy is still asked on the caller, so its hold is in
//! place before anything the caller starts next. Detection is held from the
//! ask until the elevation pass has claimed its slot or declined, so a launch
//! sync cannot start a detect over tracks the pass is about to change. Each
//! round decodes a section registry the open left unread, then ends with a
//! conditioning run, which takes whatever the open found owed and any start
//! the hold refused.

use std::panic::{AssertUnwindSafe, catch_unwind};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Condvar, Mutex};
use std::time::{Duration, Instant};

use crate::persistence::sections::conditioning::{DetectionSuspendGuard, suspend_detection};
use crate::poison::Recover;
use crate::threads::JobSlot;

/// How long a run waits for the first feed read before going ahead.
const FEED_WAIT: Duration = Duration::from_millis(1500);

/// Whether a run holds the thread.
static RUNNING: AtomicBool = AtomicBool::new(false);

/// Set by every ask, taken by the round that answers it.
static ASKED: AtomicBool = AtomicBool::new(false);

/// Detection held for the asks no round has reached yet.
static HOLD: Mutex<Option<DetectionSuspendGuard>> = Mutex::new(None);

struct Gate {
    /// The engine has answered a feed read in this process.
    feed_answered: bool,
    /// A test holds every round until it lets go.
    #[cfg(test)]
    held: bool,
}

static GATE: Mutex<Gate> = Mutex::new(Gate {
    feed_answered: false,
    #[cfg(test)]
    held: false,
});
static GATE_MOVED: Condvar = Condvar::new();

/// `Gate::feed_answered`, so every feed read after the first takes no lock.
static FEED_ANSWERED: AtomicBool = AtomicBool::new(false);

/// Ask for the owed work. Returns at once: the work runs on its own thread,
/// or on this one if no thread can be started.
pub(crate) fn ask() {
    // A rebuild's catalogue copy holds every job below, and its end asks for
    // them itself.
    if crate::persistence::library::carry::start() {
        return;
    }
    {
        let mut hold = HOLD.lock_recover();
        if hold.is_none() {
            *hold = Some(suspend_detection());
        }
    }
    ASKED.store(true, Ordering::SeqCst);
    let Some(slot) = JobSlot::claim(&RUNNING) else {
        return;
    };
    let spawned = crate::threads::try_spawn_named("veloq-owed", move || {
        wait_for_feed();
        drain(slot);
    });
    if let Err(err) = spawned {
        log::warn!("veloqrs: [owed work] no thread, running inline: {err}");
        if let Some(slot) = JobSlot::claim(&RUNNING) {
            drain(slot);
        }
    }
}

/// The engine answered a feed read. The first one lets the owed work go.
pub(crate) fn feed_answered() {
    if FEED_ANSWERED.load(Ordering::Acquire) {
        return;
    }
    GATE.lock_recover().feed_answered = true;
    FEED_ANSWERED.store(true, Ordering::Release);
    GATE_MOVED.notify_all();
}

fn wait_for_feed() {
    let deadline = Instant::now() + FEED_WAIT;
    let mut gate = GATE.lock_recover();
    loop {
        #[cfg(test)]
        if gate.held {
            gate = GATE_MOVED.wait(gate).unwrap_or_else(|e| e.into_inner());
            continue;
        }
        let now = Instant::now();
        if gate.feed_answered || now >= deadline {
            return;
        }
        gate = GATE_MOVED
            .wait_timeout(gate, deadline - now)
            .map(|(gate, _)| gate)
            .unwrap_or_else(|e| e.into_inner().0);
    }
}

/// Run a round for every ask, and give the slot back only once no ask is left
/// that saw it taken.
fn drain(slot: JobSlot) {
    let mut slot = slot;
    loop {
        while ASKED.swap(false, Ordering::SeqCst) {
            if catch_unwind(AssertUnwindSafe(round)).is_err() {
                log::error!("veloqrs: [owed work] a round panicked");
            }
        }
        drop(slot);
        // An ask between the last swap and the drop saw the slot taken and
        // left its round to this thread.
        if !ASKED.load(Ordering::SeqCst) {
            return;
        }
        match JobSlot::claim(&RUNNING) {
            Some(again) => slot = again,
            None => return,
        }
    }
}

fn round() {
    let hold = HOLD.lock_recover().take();
    crate::net::elevation_backfill::start_owed_work_then(move || drop(hold));
    // Before the conditioning run, whose first read would restore the registry
    // under the lock.
    crate::persistence::sections::identity::restore_registry_off_lock(
        crate::persistence::engine_install(),
    );
    crate::persistence::sections::conditioning::condition_pending();
}

/// Hold every round until the returned guard drops, however long that is.
#[cfg(test)]
pub(crate) fn hold_for_test() -> TestHold {
    GATE.lock_recover().held = true;
    TestHold
}

#[cfg(test)]
pub(crate) struct TestHold;

#[cfg(test)]
impl Drop for TestHold {
    fn drop(&mut self) {
        GATE.lock_recover().held = false;
        GATE_MOVED.notify_all();
    }
}

/// Wait until no round is owed or running.
#[cfg(test)]
pub(crate) fn wait_until_idle() {
    let deadline = Instant::now() + Duration::from_secs(30);
    while RUNNING.load(Ordering::SeqCst) || ASKED.load(Ordering::SeqCst) {
        assert!(Instant::now() < deadline, "the owed work never settled");
        std::thread::sleep(Duration::from_millis(5));
    }
}

/// Settle what an earlier test left, and let rounds run without a feed read.
#[cfg(test)]
pub(crate) fn reset_for_test() {
    {
        let mut gate = GATE.lock_recover();
        gate.held = false;
        gate.feed_answered = true;
    }
    FEED_ANSWERED.store(true, Ordering::Release);
    GATE_MOVED.notify_all();
    wait_until_idle();
    *HOLD.lock_recover() = None;
}

#[cfg(test)]
#[path = "tests/owed_work.rs"]
mod tests;
