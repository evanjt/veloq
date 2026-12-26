//! The one slot per library that keeps a single regroup in flight, and the waits on it.

use super::*;

/// The libraries with a regroup in flight, on the worker below or inside a
/// detection run, by database path. Two at once on one library would each
/// group it and the second write would be refused over the first, so the
/// second does nothing instead. A regroup on another library groups other
/// rows and has nothing to wait for.
static REGROUP_SLOT: (Mutex<BTreeSet<String>>, Condvar) =
    (Mutex::new(BTreeSet::new()), Condvar::new());

/// The one regroup in flight on a library. Dropping it frees the slot,
/// however its holder ended.
pub(crate) struct RegroupClaim(String);

/// Take the library's slot, or `None` while another regroup holds it.
pub(crate) fn claim_regroup(db_path: &str) -> Option<RegroupClaim> {
    let mut held = REGROUP_SLOT.0.lock_recover();
    if !held.insert(db_path.to_owned()) {
        return None;
    }
    Some(RegroupClaim(db_path.to_owned()))
}

/// Whether a regroup holds the library's slot now, on the worker or inside a
/// detection run, which is what a screen reads to say routes are being
/// computed.
pub(crate) fn regroup_in_flight(db_path: &str) -> bool {
    REGROUP_SLOT.0.lock_recover().contains(db_path)
}

/// Whether a regroup holds any library's slot now.
pub(crate) fn any_regroup_in_flight() -> bool {
    !REGROUP_SLOT.0.lock_recover().is_empty()
}

impl Drop for RegroupClaim {
    fn drop(&mut self) {
        REGROUP_SLOT.0.lock_recover().remove(&self.0);
        REGROUP_SLOT.1.notify_all();
        // The regroup's own `GroupsChanged` can come before this claim drops.
        crate::observer::jobs_changed();
    }
}

/// Wait until no regroup is in flight on the library, and say whether that
/// happened within `limit`.
pub(crate) fn wait_for_regroup(db_path: &str, limit: Duration) -> bool {
    let held = REGROUP_SLOT.0.lock_recover();
    let (_held, wait) = REGROUP_SLOT
        .1
        .wait_timeout_while(held, limit, |held| held.contains(db_path))
        .unwrap_or_else(|e| e.into_inner());
    !wait.timed_out()
}

/// Wait until no regroup is in flight on any library, for a caller that holds
/// no path.
#[cfg(test)]
pub(crate) fn wait_for_every_regroup(limit: Duration) -> bool {
    let held = REGROUP_SLOT.0.lock_recover();
    let (_held, wait) = REGROUP_SLOT
        .1
        .wait_timeout_while(held, limit, |held| !held.is_empty())
        .unwrap_or_else(|e| e.into_inner());
    !wait.timed_out()
}
