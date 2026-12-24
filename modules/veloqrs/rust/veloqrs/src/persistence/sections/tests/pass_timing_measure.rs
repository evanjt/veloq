//! Support for the corpus measures: the GeoLife loader they read through, and
//! the gate geometry repeated here so a missing crossing is attributed to its
//! gate. This file holds no test of its own. The measures that use it are
//! `arrival_order_measure` and `notification_agreement_measure`.
//!
//!     cargo test -p veloqrs --release --features real-corpus --lib \
//!         arrival_order_measure -- --nocapture

#[path = "../../../../../tracematch/examples/common/geolife.rs"]
pub(crate) mod geolife;

// --- The gate geometry, repeated here so a missing crossing can be attributed
// to its gate without opening the module under measurement. ---
