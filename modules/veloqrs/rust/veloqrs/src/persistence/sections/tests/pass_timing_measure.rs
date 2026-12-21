//! What timing a pass between the section's gates leaves untimed, against the
//! sample-snapped timing it replaced, over the corpora.
//!
//! It folds each corpus cold the way the bitwise gate does, then times every
//! pass of every section under both rules through the same `time_pass` the
//! engine runs. The gate asserts that no pass the snapped rule timed is left
//! untimed, on GeoLife and, when the private corpus is present, on that.
//! Nothing here prints a coordinate, an activity id, a section name or a
//! corpus directory name.
//!
//!     cargo test -p veloqrs --release --features real-corpus --lib \
//!         pass_timing_measure -- --nocapture

#[path = "../../../../../tracematch/examples/common/geolife.rs"]
pub(crate) mod geolife;

// --- The gate geometry, repeated here so a missing crossing can be attributed
// to its gate without opening the module under measurement. ---
