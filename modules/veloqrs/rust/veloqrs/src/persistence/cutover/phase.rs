use super::{PHASE_FAILED, PHASE_FAILED_AFTER_APPLY, PHASE_IDLE, set_phase};
use log::info;

/// Moves the phase and times each one on the way past.
///
/// A cutover is a run the user waits through at launch, and a field report of a
/// slow one names no phase. Timing rides on the transition rather than on a
/// wrapper around each step so a phase added later is timed by construction,
/// and the drop closes the open phase when a run fails partway, which is the
/// run whose duration matters most.
pub(super) struct PhaseClock {
    phase: crate::ffi::FfiCutoverPhase,
    started: std::time::Instant,
    run_started: std::time::Instant,
    /// Whether the new catalogue has replaced the old one, so a failure from
    /// here on is not one that left the sections unchanged.
    applied: bool,
}

impl PhaseClock {
    pub(super) fn new() -> Self {
        let now = std::time::Instant::now();
        Self {
            phase: PHASE_IDLE,
            started: now,
            run_started: now,
            applied: false,
        }
    }

    /// Close the phase in progress and open `next`.
    pub(super) fn enter(&mut self, next: crate::ffi::FfiCutoverPhase) {
        self.close();
        self.phase = next;
        self.started = std::time::Instant::now();
        set_phase(next);
    }

    /// Close the phase in progress and settle on a terminal phase, which has no
    /// duration of its own.
    pub(super) fn finish(mut self, terminal: crate::ffi::FfiCutoverPhase) {
        self.close();
        self.phase = PHASE_IDLE;
        set_phase(terminal);
    }

    fn close(&mut self) {
        if self.phase == PHASE_IDLE {
            return;
        }
        info!(
            "veloqrs: [cutover] Phase {} took {}ms",
            self.phase.name(),
            crate::elapsed_ms(self.started)
        );
    }

    pub(super) fn mark_applied(&mut self) {
        self.applied = true;
    }

    pub(super) fn run_ms(&self) -> u64 {
        crate::elapsed_ms(self.run_started)
    }
}

impl Drop for PhaseClock {
    fn drop(&mut self) {
        self.close();
        // The only code that runs on every abnormal exit. `enter` erased the
        // marker `run_cutover_claimed` set up front, and `finish` settles the
        // phase to idle before dropping, so a clock still inside a phase here
        // is a run that died in it.
        if self.phase != PHASE_IDLE {
            set_phase(if self.applied {
                PHASE_FAILED_AFTER_APPLY
            } else {
                PHASE_FAILED
            });
        }
    }
}
