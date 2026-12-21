//! What a resting detection row rests on.
//!
//! The jobs screen lists every job always, with a resting state, and a resting
//! row is only honest if it says what is waiting. Detection's phase cannot say:
//! it is a process-global value starting at idle, so after a relaunch it reads
//! idle whatever is outstanding.
//!
//! The persisted `processed_activities` table is the durable fact. An activity
//! that is not in it has never been through a detect, and the count of those is
//! what a run still owes.
//!
//! Coordinates here are synthetic.
//!
//! Run: `cargo test --test detection -p veloqrs -- detection_owed_count::`
