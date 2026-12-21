//! The one connectivity fact Rust has, pushed over the FFI from TypeScript.
//!
//! Nothing in this crate can see the network. The lifecycle is Rust's anyway,
//! on the condition that TypeScript push the state it already computes, so
//! there is one debounce and one edge rather than two: the push
//! comes from the same place that calls `onlineManager.setOnline`
//! (`src/shared/app/NetworkContext.tsx`).
//!
//! **The value is advisory, and only ever a reason to refuse.** A missed push
//! would leave Rust declining work on a live connection, which is worse than
//! never knowing, so a state nobody has refreshed inside [`STALE_AFTER`]
//! expires back to "try" and the transport's own failure handling carries it
//! from there. Unset reads as "try" for the same reason: an install that never
//! pushes behaves exactly as it did before this existed.
//!
//! The one thing scheduled work waits on is the connection coming back, so a
//! transition to online is also an edge a sleeper can be woken by, through
//! [`sleep_or_online_edge`]. The elevation backfill's resume ladder sleeps on
//! it rather than through it.

use crate::poison::Recover;
use std::sync::{Condvar, Mutex};
use std::time::{Duration, Instant, SystemTime};

/// How long a pushed state is believed.
///
/// The foreground push is the real mechanism: `NetworkContext` re-states what
/// it knows on every `active`, and re-reads and re-states it every fifteen
/// minutes while the app stays active, so an app the user has open never ages
/// past this window. This window only covers the app that is not in the
/// foreground, where nothing refreshes the state and the only cost of
/// believing it too long is a deferred pass. The only cost of believing it too
/// briefly is a backgrounded engine asking a network the device already said
/// was gone.
///
/// So it is generous, and longer than the elevation backfill's resting rung of
/// 300 s (`net::elevation_backfill::RESUME_WAITS`), which is the slowest thing
/// that reads it. At an hour an offline push suppresses twelve resting passes and
/// then expires, and the transport carries it from there.
///
/// The age is read off the wall clock, so it counts the time a device spent
/// asleep. A backgrounded app is mostly asleep, and a monotonic age would stop
/// there and keep a push from the evening refusing work into the morning. A
/// clock set back past the stamp, which cannot be aged, reads as stale; a
/// clock set forward reads as stale too, the same direction.
pub const STALE_AFTER: Duration = Duration::from_secs(60 * 60);

static STATE: Mutex<Option<(bool, SystemTime)>> = Mutex::new(None);

/// How many times the state has gone from not online to online. A sleeper
/// compares this against the count it started with, so an edge that landed
/// before the sleep began is not mistaken for one during it.
static ONLINE_EDGES: Mutex<u64> = Mutex::new(0);
static ONLINE_EDGE: Condvar = Condvar::new();

/// How many times work has been nudged, counted beside the edges so a sleeper
/// that wants either can wait on the one condvar. A nudge wakes edge-only
/// sleepers too, and they go back to sleep because their own count is unchanged.
static NUDGES: Mutex<u64> = Mutex::new(0);

fn state() -> std::sync::MutexGuard<'static, Option<(bool, SystemTime)>> {
    STATE.lock_recover()
}

fn edges() -> std::sync::MutexGuard<'static, u64> {
    ONLINE_EDGES.lock_recover()
}

/// Record what TypeScript sees. Called on every transition and on foreground.
///
/// True when the push was an online edge, a transition from not online.
pub fn set_online(online: bool) -> bool {
    set_online_at(online, SystemTime::now())
}

/// [`set_online`] with the moment handed in, so staleness is testable.
pub fn set_online_at(online: bool, at: SystemTime) -> bool {
    let was_online = state()
        .replace((online, at))
        .is_some_and(|(online, _)| online);
    let edge = online && !was_online;
    if edge {
        *edges() += 1;
        ONLINE_EDGE.notify_all();
    }
    edge
}

/// Sleep for `wait`, or until the connection comes back, whichever is first.
///
/// True when an online edge cut the sleep short. Only a transition counts: a
/// push that repeats the online already held, an offline push, and an edge
/// that landed before this was called all leave the sleeper waiting.
pub fn sleep_or_online_edge(wait: Duration) -> bool {
    let deadline = Instant::now() + wait;
    let mut seen = edges();
    let at_start = *seen;
    loop {
        if *seen != at_start {
            return true;
        }
        let now = Instant::now();
        if now >= deadline {
            return false;
        }
        seen = ONLINE_EDGE
            .wait_timeout(seen, deadline - now)
            .unwrap_or_else(|e| e.into_inner())
            .0;
    }
}

/// Wake every [`sleep_or_online_edge_or_nudge`] sleeper, for a change that can
/// make queued work due earlier than the sleeper believes.
pub fn nudge() {
    *NUDGES.lock_recover() += 1;
    // Taking the edges lock before notifying orders this against a sleeper that
    // has read the counts and not yet started waiting.
    drop(edges());
    ONLINE_EDGE.notify_all();
}

/// [`sleep_or_online_edge`] that a [`nudge`] also cuts short.
///
/// True when an online edge or a nudge arrived during the sleep.
pub fn sleep_or_online_edge_or_nudge(wait: Duration) -> bool {
    let deadline = Instant::now() + wait;
    let nudges_now = || *NUDGES.lock_recover();
    let mut seen = edges();
    let edges_at_start = *seen;
    let nudges_at_start = nudges_now();
    loop {
        if *seen != edges_at_start || nudges_now() != nudges_at_start {
            return true;
        }
        let now = Instant::now();
        if now >= deadline {
            return false;
        }
        seen = ONLINE_EDGE
            .wait_timeout(seen, deadline - now)
            .unwrap_or_else(|e| e.into_inner())
            .0;
    }
}

/// Whether outbound work should be refused right now.
///
/// True only for a fresh, pushed offline. Unset, stale, or online all read as
/// "try", so this can never be the reason a live connection goes unused for
/// longer than [`STALE_AFTER`].
pub fn is_offline() -> bool {
    matches!(*state(), Some((false, at)) if at.elapsed().is_ok_and(|age| age < STALE_AFTER))
}

/// What was last pushed, and how long ago, for logging and for the read the
/// FFI hands back. `None` means nothing has ever been pushed. A stamp ahead of
/// the clock reports an age of zero.
#[cfg(test)]
pub fn last_push() -> Option<(bool, Duration)> {
    state().map(|(online, at)| (online, at.elapsed().unwrap_or(Duration::ZERO)))
}

/// How long a response from outside the elevation pass vouches for the link.
pub const LINK_PROOF_WINDOW: Duration = Duration::from_secs(15 * 60);

static LINK_PROOF: Mutex<Option<SystemTime>> = Mutex::new(None);

/// Record a successful response from intervals.icu to a request that is not
/// the stream ask the elevation pass makes.
///
/// The pushed state cannot tell a working link from a service that is down
/// while the device is online. An answer to some other request can: the same
/// outage that fails the stream ask fails that one too.
pub fn note_link_proof() {
    note_link_proof_at(SystemTime::now());
}

/// [`note_link_proof`] with the moment handed in, so the window is testable.
pub fn note_link_proof_at(at: SystemTime) {
    *LINK_PROOF.lock_recover() = Some(at);
}

/// Whether a response to a request outside the elevation pass arrived inside
/// [`LINK_PROOF_WINDOW`]. A stamp ahead of the clock reads as no proof.
pub fn has_link_proof() -> bool {
    LINK_PROOF
        .lock_recover()
        .is_some_and(|at| at.elapsed().is_ok_and(|age| age < LINK_PROOF_WINDOW))
}

/// Forget the last response to a request outside the elevation pass, so the
/// next failed ask is judged without it. For a caller that shares the process
/// with others and must not inherit another's proof.
pub fn forget_link_proof() {
    *LINK_PROOF.lock_recover() = None;
}

/// Forget everything pushed, returning the process to its never-pushed state.
#[cfg(test)]
pub fn reset() {
    *state() = None;
    *LINK_PROOF.lock_recover() = None;
}
