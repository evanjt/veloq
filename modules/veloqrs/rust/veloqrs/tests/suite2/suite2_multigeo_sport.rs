//! Suite #2, multi-geography + multi-sport pooled detection (invariant 2).
//!
//! Invariant 2: a trace is a trace. Detection sees every sport together, sport
//! belongs to the comparison layer, and `section.sport_type` is a derived
//! attribute of one ground, not a key the detector splits on. The visible
//! catalogue therefore must be stable under two things that should be
//! irrelevant to it: WHERE else in the world the user rides, and WHICH sport
//! happens to travel a shared corridor most.
//!
//! The detector is the probe here because the
//! behaviour under test lives in the detector: it cuts one pool and emits
//! sections ordered by each cluster's south-west corner. Identity is layered on
//! top, so an id must stay on its ground while that emission order moves
//! underneath it.
//!
//! One gate per curiosity, and all of them run in the default lane. Snapshots
//! read the user-visible DB view, so every count is what the app renders.
//!
//! Data is synthetic and deterministic (`LifecycleCorpus`, seeded). A second
//! geography is a corpus at a shifted origin with namespaced activity ids so
//! the two never collide in the engine.
//!
//! Run: `cargo test -p veloqrs --features synthetic --test suite2 -- suite2_multigeo_sport::`

// ============================================================================
// Inlined helpers (the harness is read-only; these are private to this suite)
// ============================================================================

// ============================================================================
// Curiosity 1. SPATIAL PERTURBATION (identity across space)
// ============================================================================
//
// A second, distant city is added to a detected library. Emission still orders
// clusters by their south-west corner, so a city placed further SOUTH sorts
// ahead of the first and shifts every emission position. Identity must not
// follow that: the id a section holds has to be a function of its own ground,
// not of how many sections sort ahead of it in the whole catalogue.

// ============================================================================
// Curiosity 2. SPORT DERIVATION ON A SHARED CORRIDOR
// ============================================================================
//
// Corridor 2 in the corpus is travelled by both Ride and Run (ground-truth
// `sport_types = [Ride, Run]`). Pooled detection treats that as ONE ground with
// a derived sport, keeping a per-sport comparison view on top. The heading it
// derives is still the identity's first assignment, so it tracks which sport
// arrived first rather than which sport owns the ground.

// ============================================================================
// Curiosity 3. ADD-A-SECOND-SPORT IDENTITY
// ============================================================================
//
// A Ride-only corridor exists, then Run passes of the SAME ground arrive. Under
// invariant 2 the section is the ground: it keeps its id, and the second sport
// is absorbed. The Run batch here is >= 50% new, so it takes the FULL re-detect
// path, the harder case, where the whole pool is re-cut and the id has to be
// handed to the surviving candidate rather than re-minted.

// ============================================================================
// Curiosity 4. REVERSE DIRECTION
// ============================================================================
//
// A corridor travelled both ways is one corridor. The unified detector rasters
// tracks into a coverage grid, which is direction-blind, so a reverse pass joins
// the forward section rather than spawning a mirror on the same ground.
