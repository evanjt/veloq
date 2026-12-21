//! Tier 0.5, `apply_sections` atomicity + the identity remap.
//!
//! Originally this locked in the rollback contract by handing `apply_sections`
//! a section vec with DUPLICATE ids to force a `UNIQUE constraint failed:
//! sections.id` and check the transaction rolled back. That trigger is now
//! void BY DESIGN: the identity registry drops the detector's throwaway ids and
//! assigns its own stable ones (or carries the existing stable id onto surviving
//! ground), so no caller-supplied duplicate can ever reach `save_sections`. That
//! collision is exactly the crash the registry exists to eliminate, so the
//! first test now asserts the remap makes a duplicate-id vec HARMLESS.
//!
//! The rollback-on-real-failure contract itself is unchanged and still covered:
//! `suite2_engine_cache::apply_failure_drops_cache_then_recovers` forces a genuine
//! save failure (read-only DB) and verifies the engine rolls back and recovers,
//! and `suite2_concurrency_durability::crash_before_apply_recovers` guards the
//! mid-apply crash path. The second test here keeps the retry-after-a-no-op check.

#![cfg(feature = "synthetic")]
