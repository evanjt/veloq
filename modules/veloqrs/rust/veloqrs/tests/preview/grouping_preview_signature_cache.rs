//! Starting a grouping preview must not touch the signature cache.
//!
//! The preview groups the whole library, so it wants every signature at once.
//! Walking them through `get_signature` on a library larger than the 200-entry
//! LRU evicts what the rest of the app warmed and reads every blob back a row
//! at a time. That is the failure `load_all_signatures` was written to avoid
//! and documents in its own comment, and the preview is the caller that never
//! got it.
//!
//! Coordinates here are synthetic.
//!
//! Run: `cargo test -p veloqrs --test preview -- grouping_preview_signature_cache::`
