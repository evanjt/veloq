//! Opens a sealed Veloq backup with its recovery key and writes the rides out,
//! each as the original file the pack holds for it.
//!
//! The container, its key derivation, its cipher and the pack and manifest
//! readers are the engine's own source files, compiled here rather than
//! rewritten, so this tool reads exactly what the app writes. The files that
//! need the engine's database (restoring and writing packs, packing a ride's
//! rows) are left out by the `veloq_unseal` cfg that `build.rs` sets.

#![forbid(unsafe_code)]

/// The path the seal sources reach their hash and MAC by.
mod remote {
    pub(crate) use veloq_link::digest;
}

#[allow(
    dead_code,
    reason = "the engine's sources are compiled whole, and this tool uses the reading half"
)]
#[path = "../../veloqrs/src/persistence/seal/mod.rs"]
pub mod seal;

mod carrier;

pub use carrier::{Error, Report, unseal};
