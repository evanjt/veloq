//! Suite #2: concurrency and durability.
//!
//! The five other Suite #2 files probe identity, config, and edit survival.
//! None of them touch what happens across a process restart
//! or when a second SQLite connection reads the file mid-write. That seam is
//! this file: does a detected catalogue survive a fresh `PersistentEngine`
//! open, does the in-memory detection cache agree with the DB view the app
//! actually renders, and does the no-WAL single-writer store stay consistent
//! under a concurrent reader, racing detections, and an interrupted sync.
//!
//! One live gate per curiosity, each asserting the invariant. Everything is
//! persistence behaviour.
//!
//! A second engine is opened directly with `PersistentEngine::new(path)` on
//! the SAME db file, exactly what production's background detection thread does
//! (it clones `db_path` and opens its own connection). The harness engines are
//! owned by value, not the global `PERSISTENT_ENGINE` singleton, so this
//! exercises SQLite-level concurrency directly, not the process-wide RwLock.
//!
//! The two-engine timing tests need the machine to themselves: a heavy test
//! running alongside makes the reader observe mid-commit counts. `serialise()`
//! enforces that in-process, so the file is safe at any `--test-threads`.

// ============================================================================
// Curiosity 1: restart durability
//
// Cold-detect on engine #1, then open a FRESH engine #2 on the same file the
// way production does (`new` + `load`) and read it back. The question the whole
// app rests on: does a detected catalogue survive a restart, or was it only
// ever in memory?
// ============================================================================

// ============================================================================
// Curiosity 2: in-memory cache vs DB view seam
//
// `get_sections()` returns the in-memory `self.sections` cache;
// `get_sections_by_type(None)` reads the DB. `apply_sections_save` re-assigns
// the cache wholesale, so the risk is a mutation that touches only the DB. Both
// halves are gated: the apply path stays coherent, and a DB-only edit (disable)
// is reflected in the cache rather than leaving it one section ahead.
// ============================================================================

// ============================================================================
// Curiosity 3: two-engine read during write
//
// A writer engine runs a big expand (ingest + full re-detect + apply) on a
// background thread while a reader engine on a second connection hammers
// `get_sections_by_type(None)`. No-WAL rollback journal means a single writer
// and readers that block during the commit window. The question: do reads ever
// error, return a false-empty (`get_sections_by_type` swallows a prepare error
// to `Vec::new()`), or see a torn catalogue?
// ============================================================================

// ============================================================================
// Curiosity 4: racing detections
//
// Two `detect_sections_background` handles taken before either is `recv`d, both
// over the same unprocessed cold state, both applied in sequence. Does the
// second apply crash on a UNIQUE id, duplicate, or corrupt the catalogue?
// ============================================================================

// ============================================================================
// Curiosity 5: crash mid-sync
//
// Simulate a sync killed after activities are persisted but before detection is
// applied: ingest cold, DO NOT detect/apply, drop the engine, reopen fresh.
// The DB must be consistent (activities present, no half-written sections) and
// a subsequent detect must recover the catalogue.
// ============================================================================
