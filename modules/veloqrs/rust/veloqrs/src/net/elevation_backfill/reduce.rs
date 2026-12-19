//! The reduction of a fetched answer to the store step's cases.

use super::*;

/// Reduce an elevation-only response to the store step's cases.
///
/// A response with no altitude series at all cannot be read here: with the
/// coordinates left out of the request there is nothing to tell "upstream has
/// no altitude for this ride" from "upstream answered with nothing at all",
/// and those end differently, one permanently and one on the next run. It
/// comes back as [`Fetched::Empty`], which sends that activity to the whole
/// track ask, where the coordinates settle it.
pub(super) fn reduce_altitudes(parsed: Option<ParsedStreams>) -> Fetched {
    let Some(parsed) = parsed else {
        return Fetched::Empty;
    };
    if !parsed.altitude.iter().any(|e| e.is_finite()) {
        return Fetched::NoAltitude;
    }
    Fetched::Altitudes(parsed.altitude)
}

/// Reduce a whole-track response to the store step's cases. Coordinates and
/// altitude already share one index space, so a sample's elevation is the one
/// at its own index or none at all.
pub(super) fn reduce(parsed: ParsedStreams) -> Fetched {
    if parsed.latlng.is_empty() {
        return Fetched::Empty;
    }
    let usable = parsed.altitude.iter().any(|e| e.is_finite());
    if !usable || parsed.latlng.len() < 2 {
        return Fetched::NoAltitude;
    }
    let points = crate::net::tracks::run::parsed_points(&parsed.latlng, &parsed.altitude);
    let times = track_times(&parsed);
    Fetched::Elevated(points, times)
}

/// One track's answer to the whole series set, reduced to the index space its
/// coordinates make.
pub(super) struct WideAnswer {
    /// The coordinates upstream holds, null samples dropped.
    pub(super) latlng: Vec<[f64; 2]>,
    /// The altitude the device recorded, one per coordinate.
    pub(super) altitude: Vec<f64>,
    /// The series the stream store keeps, in the same index space.
    pub(super) streams: Vec<StreamDto>,
    /// What the answer says about the clock in the same index space.
    pub(super) clock: TrackClock,
}

impl WideAnswer {
    pub(super) fn has_altitude(&self) -> bool {
        self.altitude.iter().any(|e| e.is_finite())
    }

    /// The track the answer describes, a sample's elevation the one at its own
    /// index or none.
    pub(super) fn points(&self) -> Vec<GpsPoint> {
        crate::net::tracks::run::parsed_points(&self.latlng, &self.altitude)
    }
}

/// Reduce an answer to the whole series set to the store step's cases.
///
/// With coordinates in it the answer is read whole. Without any it is read
/// on the elevation ask's terms, since that is all it can say: its altitude
/// is in upstream's own index, matched against the stored track by length,
/// and nothing in it is addressable as a series. An answer with neither
/// settles nothing, the same as an empty whole-track ask.
pub(super) fn reduce_wide(raw: Vec<StreamDto>) -> Fetched {
    let streams = storable_series(&raw);
    let carries_altitude = raw
        .iter()
        .any(|s| s.kind == "altitude" || s.kind == "fixed_altitude");
    let parsed = parse_streams(raw);
    if parsed.misaligned.iter().any(|m| m.series == "latlng") {
        return Fetched::Failed(NetError::Decode(
            "latlng misaligned in the series answer".to_string(),
        ));
    }
    if parsed.latlng.is_empty() {
        return if carries_altitude {
            reduce_altitudes(Some(parsed))
        } else {
            Fetched::Empty
        };
    }
    let clock = track_clock(&parsed);
    Fetched::Wide(WideAnswer {
        latlng: parsed.latlng,
        altitude: parsed.altitude,
        streams,
        clock,
    })
}
