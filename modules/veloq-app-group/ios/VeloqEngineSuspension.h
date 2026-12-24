#ifndef VeloqEngineSuspension_h
#define VeloqEngineSuspension_h

#include <stdbool.h>
#include <stdint.h>

// The engine's C entries for suspension, out of the Rust static library the
// app links through the Veloqrs pod. This pod does not depend on that pod, so
// the signatures are declared here, and the symbols resolve when the app links.

/// The app entered the background: a suspension may now be prepared.
void veloq_engine_entered_background(void);

/// Stop the engine writing and wait up to `deadline_ms` for the writes in
/// flight to end. True when none is left open.
bool veloq_engine_prepare_for_suspension(uint32_t deadline_ms);

/// Start the engine writing again.
void veloq_engine_resume_after_suspension(void);

/// Open a stopped engine for a wake out of front, leaving the app in the
/// background so the next prepare stops it again. True when it is open.
bool veloq_engine_resume_for_wake(void);

/// A wake is done: give back its hold and stop the engine unless another wake
/// still holds it. `stop_now` stops it whatever else holds it, for a wake the
/// system cut short. Blocks for up to `deadline_ms`.
bool veloq_engine_release_wake(uint32_t deadline_ms, bool stop_now);

/// Stop the engine for a suspension unless a wake holds it, which then stops it
/// when it ends. Blocks for up to `deadline_ms`.
bool veloq_engine_stop_unless_held(uint32_t deadline_ms);

#endif
