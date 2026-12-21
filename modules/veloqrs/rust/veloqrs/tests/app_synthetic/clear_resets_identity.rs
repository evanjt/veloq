//! The identity registry lives in memory as well as on disk, so wiping the
//! tables is only half of a logout. Left in place, the departing athlete's
//! grounds stay live for the debounce window and the next athlete's first
//! detect adopts their ids, names and tombstones over shared ground.

#![cfg(feature = "synthetic")]
