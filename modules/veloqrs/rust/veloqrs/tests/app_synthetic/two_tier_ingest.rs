//! Two-tier ingest: the download loop attaches each stored activity to the
//! existing catalogue instantly (junction rows, one regroup tail), while
//! full detection is deferred to the conditioning cadence.
//!
//! Scenario: a library already has detected sections, then a sync stores a
//! batch of new activities over the same corridor.
//! Expected behaviour: attach_new_activities inserts junction rows for every
//! stored activity and schedules one group and indicator refresh for the batch,
//! without creating or destroying any section.

#![cfg(feature = "synthetic")]

// --- Lapped activities attach every pass ---
//
// A track crossing sectioned ground several times owes one junction row per
// pass. The attach path counts passes with the detector's own matcher, so
// the rows it writes are the rows a full detection over the same set would
// write, revolution for revolution.
