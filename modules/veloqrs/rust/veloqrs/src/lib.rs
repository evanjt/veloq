//! Veloqrs - Mobile FFI bindings for tracematch algorithms
//!
//! This crate provides:
//! - UniFFI bindings for iOS/Android
//! - SQLite persistence layer
//! - HTTP client for intervals.icu API

// Re-export algorithm types from tracematch (without UniFFI derives)
pub use tracematch::*;

// FFI-safe types with UniFFI derives
pub mod ffi_types;
pub use ffi_types::*;

// Persistence layer with SQLite storage
pub mod persistence;

/// The remote link: a linked browser reading the library over WebRTC.
pub mod remote;
pub use persistence::sections::{EvidenceRow, encode_evidence_row};
pub use persistence::{
    CacheUpdate, ExportPrivacyPreview, FitOutcome, GroupSummary, PERSISTENT_ENGINE,
    PersistentEngine, PersistentEngineStats, SectionDetectionHandle, mint_local_activity_id,
    with_persistent_engine,
};

// Shared process-wide async runtime for all outbound network work
pub mod runtime;

// Names for the pool and the workers, so a sampler can tell them apart
pub mod threads;

// Alias kept for one round; callers move to `net::governor`
pub use net::governor;

// Consolidated intervals.icu networking: transport + endpoint fetchers
pub mod net;

// FFI bindings for mobile platforms
pub mod ffi;

// Unified sections module
pub mod sections;
pub use sections::SectionSummary;

// The engine's error type and the gates every call reads and writes through
pub mod error;
pub use error::VeloqError;

// Domain objects (UniFFI Object API)
pub mod objects;
pub use objects::{
    FfiQuarantineReport, LibraryCoverage, RangeCoverage, VeloqEngine, take_quarantine_report,
};

// App-layer types that were moved out of tracematch (persistence/UI data containers)
pub mod types;
pub use types::*;

// Trend verdicts, claims, signals and correlation
pub mod stats;
// Aliases kept for one round; callers move to `stats::`
pub use stats::signal;
pub(crate) use stats::{claim, correlation, trend, trend_curve, trend_table};

pub mod clock;
/// The one sport taxonomy, three questions of an open sport string.
pub(crate) mod sport;
pub mod units;

/// Figures computed from a stored stream, such as best-window vertical power.
pub(crate) mod metrics;

// FIT file parser for strength training exercise data
pub mod fit;
pub mod strength;

// Aliases kept for one round; callers move to `fit::`
pub use fit::recording as fit_recording;
#[cfg(test)]
pub(crate) use fit::synthetic as fit_synthetic;
pub(crate) use fit::{course as fit_course, strength as fit_strength, write as fit_write};

// The pace a live recording shows and speaks
pub(crate) mod live_pace;
pub use live_pace::FfiLivePace;

// The heatmap rasteriser and its colour ramp
pub mod heatmap;
// Alias kept for one round; callers move to `heatmap::raster`
pub use heatmap::raster as tiles;

// Files written through a temp file and a rename
pub(crate) mod atomic_file;

pub(crate) mod poison;

// The Rust-owned basemap tile store: one z/x/y tree per source on disk
pub mod basemap;

// What an Android push handler with no JavaScript calls, over hand-written JNI
pub mod push;

// The enriched activity notification: one ladder and one set of templates for
// a native handler, for JavaScript and for the screen that shows the same line
pub(crate) mod notifications;

// Form: its zone edges, the number in the athlete's unit, its zone and its text,
// decided once for every surface that states it
pub(crate) mod form;

// The home-screen widget snapshot, one composer for the app and the push worker alike
pub mod widget_snapshot;

// The refresh a native caller makes with the app closed: a targeted wellness
// pull, then the widget snapshot composed from what is stored
pub(crate) mod widget_refresh;
pub use notifications::FfiActivityNotification;
pub use push::FfiPulledRideEntry;

/// Captured log lines, for the tests that assert a path says something rather
/// than dropping silently. The logger is process-wide and the lib tests share
/// one process, so the buffer is never cleared: a test filters it for a
/// fragment only it produces.
#[cfg(test)]
#[path = "tests/test_log.rs"]
pub(crate) mod test_log;

/// Counts the allocations a test makes, for the tests that hold a computation
/// to a bound on its churn. Counted per thread, so tests running in parallel
/// do not see each other's, and const-initialised so the counter itself never
/// allocates.
#[cfg(test)]
#[path = "tests/test_alloc.rs"]
pub(crate) mod test_alloc;

/// Fixtures for the process-wide engine, detection handle and suspension
/// counter. They live at the crate root because tests in several modules race
/// the same globals and have to take the same lock to stay honest.
#[cfg(test)]
#[path = "tests/test_globals.rs"]
pub(crate) mod test_globals;

/// Statement tracing for tests that count or plan what SQLite ran.
#[cfg(test)]
#[path = "tests/test_trace.rs"]
pub(crate) mod test_trace;

#[cfg(test)]
#[path = "tests/global_state.rs"]
mod global_state_tests;

#[cfg(test)]
#[path = "tests/log_level.rs"]
mod log_level_tests;

/// Helper to calculate elapsed milliseconds from an Instant
#[inline]
pub(crate) fn elapsed_ms(start: std::time::Instant) -> u64 {
    start.elapsed().as_millis() as u64
}

/// Calendar-day difference in UTC. Returns 0 for same UTC day, 1 for adjacent days, etc.
/// Uses div_euclid to correctly handle negative timestamps (pre-epoch).
#[inline]
pub(crate) fn calendar_days_between(earlier: i64, later: i64) -> u32 {
    let day_earlier = earlier.div_euclid(86400);
    let day_later = later.div_euclid(86400);
    (day_later - day_earlier).max(0) as u32
}

uniffi::setup_scaffolding!();

pub(crate) fn ffi_refuse_on_panic<T>(
    boundary: &'static str,
    refusal: T,
    call: impl FnOnce() -> T,
) -> T {
    match std::panic::catch_unwind(std::panic::AssertUnwindSafe(call)) {
        Ok(answer) => answer,
        Err(_) => {
            log::error!("[ffi] {boundary} panicked");
            refusal
        }
    }
}

/// Seven call sites reach for the logger and only the first one may set it.
#[cfg(any(target_os = "android", target_os = "ios"))]
static LOGGING_INIT: std::sync::Once = std::sync::Once::new();

/// A debug build keeps the running commentary; a device gets `Warn` and above.
///
/// The device half is not a choice about noise, it is what every build is: the
/// `.so` is compiled `--release` for every APK variant, so `debug_assertions`
/// is off on a handset whatever the app was built as. Nothing is compiled out,
/// either. The `log` crate drops a level at compile time only under its
/// `release_max_level_*` features and this crate sets none, so every `info!`
/// is in the binary and filtered at runtime. What that means in practice: a
/// line that says why a job refused to start has to be `warn!`, or nobody with
/// the phone in hand can read it. `scripts/lint-decline-visible.mjs` holds the
/// sites that answer that question to it.
fn log_level() -> log::LevelFilter {
    if cfg!(debug_assertions) {
        log::LevelFilter::Debug
    } else {
        log::LevelFilter::Warn
    }
}

#[cfg(any(target_os = "android", target_os = "ios", test))]
fn initialise_log_level() {
    log::set_max_level(log_level());
}

/// Initialise logging for Android
#[cfg(target_os = "android")]
pub(crate) fn init_logging() {
    use android_logger::Config;

    LOGGING_INIT.call_once(|| {
        android_logger::init_once(Config::default().with_tag("veloqrs"));
        initialise_log_level();
    });
}

/// Initialise logging for iOS (Apple unified logging / os_log)
#[cfg(target_os = "ios")]
pub(crate) fn init_logging() {
    LOGGING_INIT.call_once(|| {
        oslog::OsLogger::new("com.veloq.app.rust")
            .level_filter(log_level())
            .init()
            .ok();
        initialise_log_level();
    });
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
pub(crate) fn init_logging() {
    // No-op on other platforms (desktop, tests)
}

#[cfg(test)]
mod ffi_panic_tests {
    use super::ffi_refuse_on_panic;
    use super::test_log;

    #[test]
    fn test_ffi_refusal_recovers_from_panic_and_accepts_next_call() {
        test_log::capturing();
        assert!(!ffi_refuse_on_panic("push prepare", false, || panic!(
            "engine panic"
        )));
        assert!(ffi_refuse_on_panic("push prepare", false, || true));
        assert!(
            ffi_refuse_on_panic("tile fetch", std::ptr::null_mut::<u8>(), || {
                panic!("tile panic")
            })
            .is_null()
        );
        assert_eq!(
            test_log::errors_with("[ffi] push prepare panicked").len(),
            1
        );
        assert_eq!(test_log::errors_with("[ffi] tile fetch panicked").len(), 1);
    }
}
