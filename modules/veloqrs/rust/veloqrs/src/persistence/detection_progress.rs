//! The progress a section detection run shares with the threads that watch it.

use super::*;

/// Progress state for section detection, shared between threads.

#[derive(Debug, Clone)]
pub struct SectionDetectionProgress {
    /// Current phase: "loading", "analyzing", "saving", "diffing"
    /// (preview only), "complete"
    pub phase: Arc<std::sync::Mutex<String>>,
    /// Number of items completed in current phase
    pub completed: Arc<AtomicU32>,
    /// Total items in current phase
    pub total: Arc<AtomicU32>,
    /// Stored tracks the run's load could not decode. Written once by the
    /// worker right after the load; the run row's `failed` reads it.
    pub unreadable: Arc<AtomicU32>,
    /// The activities whose stored tracks the load could not decode, which
    /// the run row names as failed.
    pub unreadable_ids: Arc<std::sync::Mutex<Vec<String>>>,
    /// Activities in the pool the run loaded, zero until it has loaded one.
    pub pool_size: Arc<AtomicU32>,
    /// Raised by the worker just before its final apply takes the engine lock.
    /// A mid-fold checkpoint still on its way to the evidence row is dropped
    /// from then on, so it can never overwrite the final row.
    pub checkpoints_sealed: Arc<AtomicBool>,
    /// When the run was built, in epoch milliseconds. The run's history row
    /// carries it as the start.
    pub started_at: i64,
    /// The key of the run's history row, minted with the run so the worker's
    /// regroup writes its route history under the key the apply files the run
    /// by.
    pub(crate) run_key: String,
    /// Where the run's time went, written with its history row.
    phases: Arc<std::sync::Mutex<Vec<(&'static str, u64)>>>,
}

impl SectionDetectionProgress {
    pub fn new() -> Self {
        Self {
            phase: Arc::new(std::sync::Mutex::new("loading".to_string())),
            completed: Arc::new(AtomicU32::new(0)),
            total: Arc::new(AtomicU32::new(0)),
            unreadable: Arc::new(AtomicU32::new(0)),
            unreadable_ids: Arc::new(std::sync::Mutex::new(Vec::new())),
            pool_size: Arc::new(AtomicU32::new(0)),
            checkpoints_sealed: Arc::new(AtomicBool::new(false)),
            started_at: crate::persistence::attempts::now_ms(),
            run_key: job_runs::RunKey::mint().as_str().to_owned(),
            phases: Arc::new(std::sync::Mutex::new(Vec::new())),
        }
    }

    /// Note how long a phase of the run took, a token from `PHASE_TOKENS`.
    pub(crate) fn note_phase(&self, phase: &'static str, millis: u128) {
        let mut held = self.phases.lock_recover();
        held.retain(|(noted, _)| *noted != phase);
        held.push((phase, u64::try_from(millis).unwrap_or(u64::MAX)));
    }

    /// The phases noted so far.
    pub(crate) fn phases(&self) -> Vec<(&'static str, u64)> {
        self.phases.lock_recover().clone()
    }

    /// Stop this run's checkpoints from reaching the evidence row.
    pub fn seal_checkpoints(&self) {
        self.checkpoints_sealed.store(true, Ordering::SeqCst);
    }

    /// Whether the final apply has begun, so a checkpoint is stale.
    pub fn checkpoints_are_sealed(&self) -> bool {
        self.checkpoints_sealed.load(Ordering::SeqCst)
    }

    /// Record what the load found: the pool's size and how many of its rows
    /// would not decode.
    pub fn set_pool(&self, pool_size: usize, unreadable: Vec<String>) {
        self.pool_size
            .store(pool_size.min(u32::MAX as usize) as u32, Ordering::SeqCst);
        self.unreadable.store(
            unreadable.len().min(u32::MAX as usize) as u32,
            Ordering::SeqCst,
        );
        *self.unreadable_ids.lock_recover() = unreadable;
    }

    /// The activities whose tracks the load could not decode.
    pub fn unreadable_ids(&self) -> Vec<String> {
        self.unreadable_ids.lock_recover().clone()
    }

    /// The pool size and unreadable count the load recorded.
    pub fn pool(&self) -> (u32, u32) {
        (
            self.pool_size.load(Ordering::SeqCst),
            self.unreadable.load(Ordering::SeqCst),
        )
    }

    pub fn set_phase(&self, phase: &str, total: u32) {
        *self.phase.lock_recover() = phase.to_string();
        self.completed.store(0, Ordering::SeqCst);
        self.total.store(total, Ordering::SeqCst);
    }

    pub fn increment(&self) {
        self.completed.fetch_add(1, Ordering::SeqCst);
    }

    pub fn set_progress(&self, completed: usize, total: usize) {
        self.total
            .store(total.min(u32::MAX as usize) as u32, Ordering::SeqCst);
        self.completed
            .store(completed.min(u32::MAX as usize) as u32, Ordering::SeqCst);
    }

    pub fn get_phase(&self) -> String {
        self.phase.lock_recover().clone()
    }

    pub fn get_completed(&self) -> u32 {
        self.completed.load(Ordering::SeqCst)
    }

    pub fn get_total(&self) -> u32 {
        self.total.load(Ordering::SeqCst)
    }

    /// Phase-weighted overall percent (0–100).
    ///
    /// The fold occupies the share between loading and saving.
    pub fn get_percent(&self) -> u32 {
        let phase = self.get_phase();
        let completed = self.get_completed();
        let total = self.get_total();
        let fraction = if total > 0 {
            (completed as f64 / total as f64).min(1.0)
        } else {
            0.0
        };

        let (accumulated, weight) = match phase.as_str() {
            "loading" => (0.0, 0.04),
            "analyzing" => (0.04, 0.81),
            "saving" => (0.85, 0.08),
            "recomputing_indicators" => (0.93, 0.04),
            // Preview only: the detect is already done and the catalogues are
            // being compared, so the bar sits near the end rather than falling
            // through to the unknown-phase 50.
            "diffing" => (0.97, 0.03),
            "complete" => (1.0, 0.0),
            _ => return 50,
        };
        let pct = (accumulated + weight * fraction) * 100.0;
        (pct.round() as u32).min(100)
    }
}

impl Default for SectionDetectionProgress {
    fn default() -> Self {
        Self::new()
    }
}
