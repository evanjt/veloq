//! The version of the code that derives each stored part of a ride.
//!
//! `ride_parts` records the version a part was written under. A part below its
//! current version here was written by code that would now write something
//! else from the same source. Each constant is raised by a change that makes
//! the same source produce different stored rows for that part, and by nothing
//! else. The route signature has its own revision in `routes.rs` and a track
//! written again reaches it through the track write.

use super::ride_parts::Part;

/// The stored points. Raised by a change to the file decoder, to the
/// preparation in `net/garmin/ingest.rs` or to the track codec.
pub const TRACK: i64 = 2;

/// The sample series. Raised by a change to the file decoder, to the
/// preparation in `net/garmin/ingest.rs` or to the series codec.
pub const SERIES: i64 = 2;

/// The laps or intervals. Raised by a change to the file decoder or to the
/// preparation that reads laps from a source.
pub const LAPS: i64 = 3;

/// The load, intensity and the other scored numbers. Raised by a change to the
/// scoring or to the file decoder whose samples it scores.
pub const FIGURES: i64 = 5;

/// The time in each zone. Raised by a change to how a ride is binned into
/// zones or to the file decoder whose samples are binned.
pub const ZONES: i64 = 3;

/// The exercise sets. Raised by a change to how a source's sets are read.
pub const STRENGTH: i64 = 1;

/// The version a write of `part` is made under now. The server's body is
/// stored as served and is derived by nothing here, and a file's body is
/// chosen by the join rather than derived, so both read 0.
#[must_use]
pub const fn current(part: Part) -> i64 {
    match part {
        Part::Track => TRACK,
        Part::Series => SERIES,
        Part::Laps => LAPS,
        Part::Figures => FIGURES,
        Part::Zones => ZONES,
        Part::ServerFigures | Part::Body => 0,
        Part::Strength => STRENGTH,
    }
}

#[cfg(test)]
#[path = "tests/derivation_golden.rs"]
mod golden_tests;
