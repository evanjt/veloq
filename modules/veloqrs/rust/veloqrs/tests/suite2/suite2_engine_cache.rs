//! Suite #2, engine-side evidence-cache coherence.
//!
//! Phase 2 makes the engine USE tracematch's cached cluster-recompute
//! incremental: `PersistentEngine` holds a per-(sport, cluster) evidence
//! cache in memory and folds only the activities a sync newly sees, recomputing
//! just the touched cluster(s). tracematch proves the cached fold equals the
//! batch; THIS suite proves the ENGINE never desyncs that cache from the DB it
//! applies. An engine-side cache bug silently corrupts the catalogue, so the
//! contract here is strict and checked at EVERY step:
//!
//!   the engine-cached drip == the from-scratch batch over the same set.
//!
//! Driven through the real full-stack path (`ingest_step`: SQLite ingest ->
//! `detect_sections_background` -> cache-aware `apply_sections` -> DB snapshot),
//! because the detector uses the
//! cache. Two corpora: a SINGLE home cluster (every add recomputes the one
//! cluster) and a MULTI-cluster two-geography drip (each add bounces between
//! disjoint clusters, so the cache must recompute only the touched one and reuse
//! the other verbatim, the desync that Phase 2's whole point is to get right).
//!
//! Also: a restart (cold cache, catalogue in the DB) must cold-rebatch the full
//! pool, and an apply failure must drop the cache so the next detect rebuilds
//! from the real DB state.
//!
//! Run: `cargo test -p veloqrs --features synthetic --test suite2 -- suite2_engine_cache::`

// ============================================================================
// Gate 1. SINGLE-CLUSTER drip == batch at every step
//
// One home geography: every add touches the single cluster, so the cache
// recomputes the whole cluster each time. This is the tightest test of the
// cache producing the same catalogue as a fresh batch as the pool grows one at
// a time. (Single-cluster adds stay O(N), sub-linear is B1b, so keep N small.)
// ============================================================================

// ============================================================================
// Gate 2. MULTI-CLUSTER interleaved drip == batch at every step
//
// Two geographies ~220 km apart (disjoint clusters). The drip ALTERNATES
// between them, so consecutive adds land in different clusters. This is the
// Phase-2 correctness contract: folding a geo-2 activity must recompute ONLY
// geo 2's cluster and reuse geo 1's verbatim, never disturb the untouched
// cluster, never double-fold, never let the cache drift from the batch. At
// every interleaved step the accumulated set's from-scratch batch must match.
// ============================================================================

// ============================================================================
// Gate 3. RESTART cold-rebatches the full pool
//
// The cache is in-memory only, so a fresh engine after a
// restart starts cold while the catalogue lives in the DB. The risk: a cold
// cache plus one new activity must fold the WHOLE pool (cold-rebatch = batch),
// not just the one new id onto an empty cache (which would collapse the
// catalogue). Drip, drop, reopen + load, add one more, detect, the result must
// match the batch over the full post-add set.
// ============================================================================

// ============================================================================
// Gate 4. APPLY FAILURE drops the cache, next detect recovers
//
// The consistency rule: the cache must never get ahead of the applied DB. If
// `apply_sections` fails, the sections roll back and the cache is dropped, so
// the next detect cold-rebatches from the real DB state. Force a real apply
// error by making the DB file read-only around the save, then verify the next
// detect reproduces the batch catalogue. Written to assert correctness whether
// or not the platform enforces the read-only (root ignores file perms): both
// branches must land on the batch answer, so the test is meaningful and never
// flakes.
// ============================================================================
