use crate::SectionEvidenceCache;
use crate::poison::Recover;
use std::collections::HashSet;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU8, AtomicU64, Ordering};

/// The Unified detector's evidence cache after a fold, plus the id set it now
/// reflects. Carried out-of-band from the section result so the plain
/// section result type needs no channel change. The cache-aware apply stores it on the
/// engine only after `apply_sections` succeeds, so the cache can never get
/// ahead of the applied catalogue.
pub struct CacheUpdate {
    /// The per-(sport, cluster) evidence after routing this fold's new
    /// activities. Becomes the engine's `section_evidence_cache` on success.
    pub cache: SectionEvidenceCache,
    /// The activity ids the cache now folds, an engine-side shadow of the
    /// cache's per-cluster membership (tracematch does not expose it). Becomes
    /// `cache_folded_ids` on success and drives the next detect's new-id set.
    pub folded_ids: HashSet<String>,
    /// The run's pool: the activity ids read once under the engine lock when
    /// the run started, the set the worker loaded its tracks from and the set
    /// saved as processed. The apply takes in these rides and no other, so a
    /// ride stored after the read is left whole for the next run. Empty on a
    /// checkpoint, which is never applied.
    pub pool: HashSet<String>,
    /// The activity ids stored when the run started that its pool left out,
    /// the tracks still owed their elevation. The apply leaves them off the
    /// catalogue however the owed set reads by then, so a ride is only ever
    /// taken in by the run that read it. Empty on a checkpoint.
    pub held_out: HashSet<String>,
    /// A mid-fold snapshot (memos and grids stripped, dirty clusters
    /// marked), persisted while the run is polled so a killed run resumes
    /// from it. Never applied as a result.
    pub checkpoint: bool,
    /// Boundary records of the clusters this detect recomputed. A fork
    /// record names the activities its branch collected, which the ledger
    /// attaches to a change at that join as what was around it.
    pub boundaries: Vec<tracematch::BoundaryRecord>,
    /// The redraws the fold held back for the pinned sections the run
    /// started with, as the rows `section_waiting` keeps. `None` when no fold
    /// judged them: a checkpoint, or an update made without one.
    pub held_lines: Option<Vec<crate::persistence::sections::waiting::Waiting>>,
}

/// The newest mid-fold checkpoint, and only the newest.
///
/// A checkpoint is a clone of the whole catalogue plus the folded-id set of the
/// entire pool. Sent down the result channel they queued one every two seconds
/// for the length of a run nobody polls, which on a cold `force_redetect` is
/// hundreds of copies held until the apply frees the lot. Only the newest is
/// ever wanted: an older one describes less of the same fold. So the worker
/// overwrites rather than appends, and the memory is one checkpoint whether or
/// not anything is polling. Its two state bits handshake worker completion
/// with slot installation, in either order.
#[derive(Default)]
pub struct CheckpointSlot(
    std::sync::Mutex<Option<CacheUpdate>>,
    AtomicU8,
    AtomicU64,
    AtomicBool,
    AtomicU64,
    AtomicBool,
);

impl CheckpointSlot {
    /// Replace whatever is held. Never blocks the fold for a reader.
    pub fn put(&self, update: CacheUpdate) {
        *self.0.lock_recover() = Some(update);
    }

    /// Take the held checkpoint, leaving the slot empty.
    pub fn take(&self) -> Option<CacheUpdate> {
        self.0.lock_recover().take()
    }

    /// Record that this worker owns the shared detection slot.
    pub fn mark_installed(self: &Arc<Self>, install: u64) {
        self.2.store(install, Ordering::Release);
        if self.1.fetch_or(1, Ordering::SeqCst) & 2 != 0 {
            crate::persistence::sections::detection_slot::settle_finished_worker(self);
        }
    }

    /// The engine installation that owns this run.
    pub fn install(&self) -> u64 {
        self.2.load(Ordering::Acquire)
    }

    /// Mark this run as the owner of the detection attempt key.
    pub fn mark_detect_claimed(&self) {
        self.3.store(true, Ordering::Release);
    }

    /// Whether this run may settle the detection attempt key.
    pub fn detect_claimed(&self) -> bool {
        self.3.load(Ordering::Acquire)
    }

    /// Record that this run's end has been claimed by one settler. The handle
    /// still stands until that settler clears it, so the run reads as running
    /// while its key is released.
    pub(crate) fn mark_ending(&self) {
        self.5.store(true, Ordering::SeqCst);
    }

    /// Whether a settler has claimed this run's end.
    pub(crate) fn is_ending(&self) -> bool {
        self.5.load(Ordering::SeqCst)
    }

    /// Identity of the detection run holding this slot.
    pub fn run_id(&self) -> u64 {
        self.4.load(Ordering::Acquire)
    }

    pub(crate) fn mark_run_id(&self, run_id: u64) {
        self.4.store(run_id, Ordering::Release);
    }

    /// Release a self-applying run after its result channel has closed.
    pub fn mark_worker_finished(self: &Arc<Self>) {
        if self.1.fetch_or(2, Ordering::SeqCst) & 1 != 0 {
            crate::persistence::sections::detection_slot::settle_finished_worker(self);
        }
    }
}
