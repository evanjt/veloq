//! A batch stored through the FFI activity object lands a catalogue on its
//! own. Demo seeding and the recording save path both add through this
//! object rather than the sync fetcher, so nothing else starts their run.
//!
//! Sequential by nature: the object writes the process-global engine.

#![cfg(feature = "synthetic")]
