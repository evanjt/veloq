use std::io::Write;

use flate2::write::DeflateEncoder;
use flate2::{Compression, Decompress, FlushDecompress, Status};
use serde::{Deserialize, Serialize, de::DeserializeOwned};

/// Format tag prefixed to every postcard blob on write. 0xC1 is the one byte
/// the msgpack spec reserves as never used, so a framed blob can never begin a
/// legacy rmp-serde payload. The 4-byte length after the tag pins the payload,
/// so a legacy blob that happens to start with 0xC1 cannot slip through the
/// framed path by accident. Distinct from the one-byte struct-version
/// [`tag_blob`], which sits inside a body whose format is already known.
const POSTCARD_TAG: u8 = 0xC1;

/// Format tag prefixed to a quantised track blob. 0xC0 is msgpack's `nil`, and
/// a legacy points blob is always a sequence, so it can never lead one. The
/// tag is not a nicety: a quantised stream opens with its varint point count,
/// and counts 144 to 159 encode as exactly the fixarray bytes
/// [`is_rmp_array_header`] claims, so a sniffing reader would hand a 150-point
/// track to rmp. The 4-byte length after the tag pins the payload the same way
/// the postcard frame does.
const POLYLINE_TAG: u8 = 0xC0;

/// Format tag of a quantised track blob that ends in a CRC-32 of its payload.
/// 0xC2 is msgpack's `false`, which no legacy points blob (always a sequence)
/// leads with, and no other tag here uses it. Tracks are written in this frame;
/// [`POLYLINE_TAG`] blobs from before it still read, unchecked.
const POLYLINE_CRC_TAG: u8 = 0xC2;

/// Format tag of a track stored exactly: every point as received, each axis on
/// the coarsest decimal grid that reproduces its values, and a CRC-32 of the
/// payload. 0xC5 is msgpack's `bin 16`, which no legacy points blob (always a
/// sequence) leads with. Tracks are written in this frame; [`POLYLINE_CRC_TAG`]
/// and [`POLYLINE_TAG`] blobs from before it still read.
const EXACT_TRACK_TAG: u8 = 0xC5;

/// Format tag of a scalar series blob that ends in a CRC-32 of its payload.
/// 0xC3 is msgpack's `true`, and no earlier series or postcard frame leads
/// with it. [`SERIES_TAG`] blobs from before it still read, unchecked.
const SERIES_CRC_TAG: u8 = 0xC3;

/// Format tag prefixed to a deflated named-rmp blob. 0xC7 is msgpack's `ext 8`,
/// which rmp-serde writes for none of the types stored here, so a plain blob
/// from before compression never leads with it. The 4-byte length after the
/// tag is the inflated length, and a body that does not inflate to exactly
/// that many bytes is not this container, so a plain blob is still tried.
const DEFLATE_TAG: u8 = 0xC7;

/// The deflate level [`serialize_named`] writes at, chosen on its comment.
const DEFLATE_LEVEL: u32 = 2;

fn frame(tag: u8, payload: Vec<u8>) -> Vec<u8> {
    let Ok(len) = u32::try_from(payload.len()) else {
        // Oversized payload: write unframed, still readable via the fallback.
        return payload;
    };
    let mut out = Vec::with_capacity(payload.len() + 5);
    out.push(tag);
    out.extend_from_slice(&len.to_le_bytes());
    out.extend_from_slice(&payload);
    out
}

fn unframe(tag: u8, bytes: &[u8]) -> Option<&[u8]> {
    if bytes.len() < 5 || bytes[0] != tag {
        return None;
    }
    let len = u32::from_le_bytes(bytes[1..5].try_into().ok()?) as usize;
    let payload = &bytes[5..];
    (payload.len() == len).then_some(payload)
}

/// Frame a payload with its length and a trailing CRC-32 of the payload. A
/// flipped bit inside a varint stream usually still decodes, to different
/// values, so the stream cannot vouch for itself.
fn frame_checked(tag: u8, payload: Vec<u8>) -> Vec<u8> {
    let crc = crc32fast::hash(&payload);
    let mut out = frame(tag, payload);
    out.extend_from_slice(&crc.to_le_bytes());
    out
}

/// Why a checked frame was refused, so the read names the check that failed.
fn unframe_checked(tag: u8, bytes: &[u8]) -> Result<&[u8], &'static str> {
    if bytes.len() < 9 || bytes[0] != tag {
        return Err("checked frame: too short or wrong tag");
    }
    let len = u32::from_le_bytes([bytes[1], bytes[2], bytes[3], bytes[4]]) as usize;
    if bytes.len() - 9 != len {
        return Err("checked frame: length prefix disagrees with payload");
    }
    let (payload, tail) = bytes[5..].split_at(len);
    let stored = u32::from_le_bytes([tail[0], tail[1], tail[2], tail[3]]);
    if crc32fast::hash(payload) != stored {
        return Err("checked frame: CRC-32 mismatch");
    }
    Ok(payload)
}

/// The payload of a stored track in either polyline frame, the checksum
/// verified for the new one. `None` means the blob is not a polyline frame.
fn polyline_payload(bytes: &[u8]) -> Option<Result<&[u8], &'static str>> {
    match *bytes.first()? {
        POLYLINE_CRC_TAG => Some(unframe_checked(POLYLINE_CRC_TAG, bytes)),
        POLYLINE_TAG => Some(
            unframe(POLYLINE_TAG, bytes)
                .ok_or("framed polyline: length prefix disagrees with payload"),
        ),
        _ => None,
    }
}

fn frame_postcard(payload: Vec<u8>) -> Vec<u8> {
    frame(POSTCARD_TAG, payload)
}

fn unframe_postcard(bytes: &[u8]) -> Option<&[u8]> {
    unframe(POSTCARD_TAG, bytes)
}

/// Postcard decode that rejects trailing bytes. postcard::from_bytes ignores
/// leftover input, which lets a legacy rmp blob misparse as a shorter postcard
/// value with garbage contents; requiring full consumption closes that hole.
fn postcard_exact<T: DeserializeOwned>(bytes: &[u8]) -> Result<T, String> {
    match postcard::take_from_bytes(bytes) {
        Ok((value, [])) => Ok(value),
        Ok(_) => Err("postcard decode left trailing bytes".to_string()),
        Err(e) => Err(e.to_string()),
    }
}

/// Serialize a type that is postcard-safe (no skip_serializing_if on any fields).
/// Used for Vec<u32>, simple numeric arrays, etc.
pub fn serialize<T: Serialize + ?Sized>(value: &T) -> Result<Vec<u8>, String> {
    postcard::to_allocvec(value)
        .map(frame_postcard)
        .map_err(|e| e.to_string())
}

/// Deserialize a blob written by `serialize`, falling back to the legacy
/// unframed formats (postcard, then rmp-serde) for pre-tag data.
pub fn deserialize<T: DeserializeOwned>(bytes: &[u8]) -> Result<T, String> {
    if let Some(payload) = unframe_postcard(bytes)
        && let Ok(value) = postcard_exact(payload)
    {
        return Ok(value);
    }
    postcard_exact(bytes).or_else(|_| rmp_serde::from_slice(bytes).map_err(|e| e.to_string()))
}

/// Prefix a serialised body with a one-byte version tag. postcard is positional,
/// not self-describing, so a struct shape change would misparse an old blob;
/// the tag lets a reader detect the mismatch and heal (reseed) instead. Used for
/// the persisted identity-registry blobs.
pub fn tag_blob(version: u8, mut body: Vec<u8>) -> Vec<u8> {
    body.insert(0, version);
    body
}

/// The body of a version-tagged blob, or None if the tag byte is absent or does
/// not match `version`, the caller treats None like a missing blob and reseeds.
pub fn untag_blob(version: u8, bytes: &[u8]) -> Option<&[u8]> {
    match bytes.split_first() {
        Some((&v, rest)) if v == version => Some(rest),
        _ => None,
    }
}

/// GpsPoint wrapper that always serializes elevation (no skip_serializing_if).
/// GpsPoint in tracematch uses #[serde(skip_serializing_if = "Option::is_none")]
/// on elevation, which breaks postcard (a non-self-describing format).
#[derive(Serialize, Deserialize)]
struct CompactGpsPoint {
    latitude: f64,
    longitude: f64,
    elevation: Option<f64>,
}

pub fn serialize_points(points: &[crate::GpsPoint]) -> Result<Vec<u8>, String> {
    let compact: Vec<CompactGpsPoint> = points
        .iter()
        .map(|p| CompactGpsPoint {
            latitude: p.latitude,
            longitude: p.longitude,
            elevation: p.elevation,
        })
        .collect();
    postcard::to_allocvec(&compact)
        .map(frame_postcard)
        .map_err(|e| e.to_string())
}

/// Leading byte of an rmp-serde sequence: fixarray, array16 or array32. Every
/// legacy point blob is a sequence, so any other leading byte means the blob is
/// not rmp and the fallback must not be attempted on it.
fn is_rmp_array_header(b: u8) -> bool {
    matches!(b, 0x90..=0x9f | 0xdc | 0xdd)
}

/// Write a track the one way tracks are written: every point received, in the
/// exact container, checksummed. Points the detector refuses are kept and
/// marked unusable, so the athlete's record holds what arrived; readers that
/// want only usable points read through [`deserialize_points`]. Every earlier
/// container still reads, so no bulk rewrite runs, a row moves when its
/// activity is next stored.
pub fn serialize_track_points(points: &[crate::GpsPoint]) -> Vec<u8> {
    frame_checked(EXACT_TRACK_TAG, encode_exact_track(points))
}

/// The points of a track the engine will store: the gate the validity mask and
/// the parsed `latlng` share, so a stored point is never one the detector
/// would refuse.
fn storable(points: &[crate::GpsPoint]) -> Vec<crate::GpsPoint> {
    points
        .iter()
        .filter(|p| crate::net::types::is_storable(p.latitude, p.longitude))
        .copied()
        .collect()
}

/// The usable points of an incoming track as the store will hold and return
/// them. Everything derived from a track (its bounds, its route signature, its
/// drawn line) is derived from these, so it is the same value whether it was
/// made as the track arrived or later from the stored row.
pub fn as_stored(points: &[crate::GpsPoint]) -> Vec<crate::GpsPoint> {
    storable(points)
}

/// Whether a stored track blob and an incoming track are the same ground.
///
/// Both sides are normalised through the quantised encoding before they are
/// compared, which is what makes the codec change invisible to mutation
/// detection: a legacy postcard row and a fresh quantised write of the same
/// points compare equal. A blob that will not decode is not the same ground as
/// anything, so it reads as changed and the activity is re-derived.
///
/// The cost is that movement below the quantisation step, ~0.11 m of latitude
/// and 0.1 m of elevation, stops counting as a mutation.
pub fn track_matches(stored: &[u8], incoming: &[crate::GpsPoint]) -> bool {
    match deserialize_points(stored) {
        Ok(points) => encode_polyline(&storable(&points)) == encode_polyline(&storable(incoming)),
        Err(_) => false,
    }
}

/// rmp decode that rejects trailing bytes. A quantised polyline whose leading
/// varint lands in the fixarray range would otherwise decode as a short array
/// and silently return the wrong points.
fn rmp_exact<T: DeserializeOwned>(bytes: &[u8]) -> Result<T, String> {
    let mut de = rmp_serde::Deserializer::new(std::io::Cursor::new(bytes));
    let value = T::deserialize(&mut de).map_err(|e| e.to_string())?;
    let consumed = de.position() as usize;
    if consumed == bytes.len() {
        Ok(value)
    } else {
        Err(format!(
            "rmp decode left {} trailing bytes",
            bytes.len() - consumed
        ))
    }
}

/// Round a legacy container's points to the grid the quantised container
/// stores, with the same arithmetic encode and decode apply. A legacy row then
/// reads as the track its next rewrite will hold, so storing it again moves no
/// coordinate.
fn quantised(points: Vec<crate::GpsPoint>) -> Vec<crate::GpsPoint> {
    // A non-finite value has no place on the grid and stays as stored, so
    // the readers that reject such points still see them.
    let snap = |v: f64, scale: f64| {
        if v.is_finite() {
            (v * scale).round() as i64 as f64 / scale
        } else {
            v
        }
    };
    points
        .into_iter()
        .map(|p| crate::GpsPoint {
            latitude: snap(p.latitude, POLYLINE_SCALE),
            longitude: snap(p.longitude, POLYLINE_SCALE),
            elevation: p.elevation.map(|e| snap(e, ELEVATION_SCALE)),
        })
        .collect()
}

/// Decode a stored point blob, trying framed postcard, unframed postcard and
/// rmp-serde in that order. On failure the error names the containers that were
/// tried and what each said, plus the blob length and its first byte, so a log
/// line is enough to identify the format. A blob claimed by no container (the
/// quantised polyline stream carries no version byte, it opens on a varint
/// count) reports as unrecognised rather than as a postcard error.
///
/// Points from a legacy container come back rounded to the quantised grid, so
/// the read does not depend on whether the row has been rewritten yet.
pub fn deserialize_points(bytes: &[u8]) -> Result<Vec<crate::GpsPoint>, String> {
    deserialize_points_received(bytes).map(|points| storable(&points))
}

/// Every point a stored track holds, the unusable ones included, in the order
/// received. A point with a coordinate that was not a number reads back as
/// not a number: it had no value to keep.
pub fn deserialize_points_received(bytes: &[u8]) -> Result<Vec<crate::GpsPoint>, String> {
    let expand = |compact: Vec<CompactGpsPoint>| -> Vec<crate::GpsPoint> {
        compact
            .into_iter()
            .map(|p| crate::GpsPoint {
                latitude: p.latitude,
                longitude: p.longitude,
                elevation: p.elevation,
            })
            .collect()
    };
    let Some(&first) = bytes.first() else {
        return Err("empty blob, 0 B".to_string());
    };

    let mut steps: Vec<String> = Vec::new();
    let mut claimed = false;

    if first == EXACT_TRACK_TAG {
        claimed = true;
        match unframe_checked(EXACT_TRACK_TAG, bytes) {
            Ok(payload) => match decode_exact_track(payload) {
                Some(points) => return Ok(points),
                None => steps.push("exact track body: malformed stream".to_string()),
            },
            Err(reason) => steps.push(reason.to_string()),
        }
    }

    if let Some(payload) = polyline_payload(bytes) {
        claimed = true;
        match payload {
            Ok(payload) => match decode_polyline(payload) {
                Some(points) => return Ok(points),
                None => steps.push("framed polyline body: malformed stream".to_string()),
            },
            Err(reason) => steps.push(reason.to_string()),
        }
    }

    if first == POSTCARD_TAG {
        claimed = true;
        match unframe_postcard(bytes) {
            Some(payload) => match postcard_exact::<Vec<CompactGpsPoint>>(payload) {
                Ok(compact) => return Ok(quantised(expand(compact))),
                Err(e) => steps.push(format!("framed postcard body: {}", e)),
            },
            None => steps.push("framed postcard: length prefix disagrees with payload".to_string()),
        }
    }

    match postcard_exact::<Vec<CompactGpsPoint>>(bytes) {
        Ok(compact) => return Ok(quantised(expand(compact))),
        Err(e) => steps.push(format!("unframed postcard: {}", e)),
    }

    if is_rmp_array_header(first) {
        claimed = true;
        match rmp_exact::<Vec<crate::GpsPoint>>(bytes) {
            Ok(points) => return Ok(quantised(points)),
            Err(e) => steps.push(format!("rmp-serde: {}", e)),
        }
    } else {
        steps.push("rmp-serde: not attempted, no array header".to_string());
    }

    let lead = if claimed {
        "every container rejected the blob"
    } else {
        "unrecognised container"
    };
    Err(format!(
        "{}, first byte 0x{:02x}, {} B: {}",
        lead,
        first,
        bytes.len(),
        steps.join("; ")
    ))
}

// ------------------------------------------------- track reads

/// The outcome of reading one stored track. `Missing` is the absence of a row,
/// `Corrupt` is a row whose bytes did not decode. The reason names the failed
/// decode step, the blob length and the first byte, and carries no coordinate,
/// so it is safe to log.
#[derive(Debug, Clone, PartialEq)]
pub enum TrackRead {
    Present(Vec<crate::GpsPoint>),
    Missing,
    Corrupt(String),
}

impl TrackRead {
    /// Classify a stored blob. A row always holds bytes, so this never yields
    /// `Missing`.
    pub fn from_blob(bytes: &[u8]) -> Self {
        match deserialize_points(bytes) {
            Ok(points) => TrackRead::Present(points),
            Err(reason) => TrackRead::Corrupt(reason),
        }
    }

    /// Classify one stored `gps_tracks` row of `activity_id`, read through
    /// `conn`. A row that does not decode is noted as owed a repair. The
    /// decode every reader of that table goes through; [`Self::from_blob`] is
    /// for bytes that are not a stored track row.
    pub(crate) fn of_row(conn: &rusqlite::Connection, activity_id: &str, bytes: &[u8]) -> Self {
        let read = Self::from_blob(bytes);
        if matches!(read, TrackRead::Corrupt(_)) {
            super::part_repairs::note(conn, activity_id, &super::part_repairs::Part::Track);
        }
        read
    }

    /// The points, or an empty slice for a missing or corrupt read.
    pub fn points(&self) -> &[crate::GpsPoint] {
        match self {
            TrackRead::Present(points) => points,
            _ => &[],
        }
    }

    /// Degrade to `Option` for callers that still return one, logging the
    /// reason at warn first so a corrupt row is not indistinguishable from an
    /// activity that was never synced.
    pub fn into_option(self, context: &str, activity_id: &str) -> Option<Vec<crate::GpsPoint>> {
        match self {
            TrackRead::Present(points) => Some(points),
            TrackRead::Missing => None,
            TrackRead::Corrupt(reason) => {
                log::warn!(
                    "[{}] activity {}: corrupt stored points, {}",
                    context,
                    activity_id,
                    reason
                );
                None
            }
        }
    }
}

/// One activity's stored track bytes, undecoded. The single query for a
/// track blob by activity id: `None` is the absence of a row, an `Err` is a
/// query that did not run. A caller that wants the points reads through
/// [`read_track`]; one that inspects the header first, or keeps its own error
/// policy, reads the bytes here.
pub(crate) fn track_blob(
    conn: &rusqlite::Connection,
    activity_id: &str,
) -> rusqlite::Result<Option<Vec<u8>>> {
    use rusqlite::OptionalExtension;
    conn.prepare_cached("SELECT track_data FROM gps_tracks WHERE activity_id = ?")?
        .query_row([activity_id], |row| row.get::<_, Vec<u8>>(0))
        .optional()
}

/// Read and decode one stored track. A query that cannot run is `Corrupt`,
/// never `Missing`, so a failure is not mistaken for an activity that was
/// never synced.
pub(crate) fn read_track(conn: &rusqlite::Connection, activity_id: &str) -> TrackRead {
    match track_blob(conn, activity_id) {
        Ok(Some(bytes)) => TrackRead::of_row(conn, activity_id, &bytes),
        Ok(None) => TrackRead::Missing,
        Err(e) => TrackRead::Corrupt(format!("track query failed: {e}")),
    }
}

/// What one full walk over the stored tracks saw. `failed` counts rows the
/// driver could not hand over at all, so a caller can say its result is
/// incomplete instead of reporting a short list as the whole library.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct TrackWalk {
    /// Rows handed to the callback, corrupt ones included.
    pub visited: usize,
    /// Rows whose bytes did not decode.
    pub corrupt: usize,
    /// Rows lost to a query or column-read failure.
    pub failed: usize,
}

impl TrackWalk {
    /// True when the walk did not see every stored row.
    pub fn is_incomplete(&self) -> bool {
        self.failed > 0
    }
}

/// Types containing GpsPoint (like FrequentSection) can't use postcard
/// due to skip_serializing_if on GpsPoint.elevation. Use rmp-serde for these.
/// Single-format both ways, so no frame is needed: there is no fallback that
/// could misparse a foreign blob.
pub fn serialize_gps_composite<T: Serialize>(value: &T) -> Result<Vec<u8>, String> {
    rmp_serde::to_vec(value).map_err(|e| e.to_string())
}

/// Encode a value whose graph contains `skip_serializing_if` fields.
///
/// [`serialize_gps_composite`] writes structs as positional arrays, so a
/// skipped field shortens the array and every field after it decodes as the
/// wrong type. Naming the fields costs bytes and buys a decode that survives
/// an absent `Option` anywhere in the graph. Read back with
/// [`deserialize_gps_composite`], which accepts both shapes.
///
/// The names repeat on every point and are about half of the plain bytes,
/// and the blobs written this way are rewritten whole, so the body is
/// deflated behind [`DEFLATE_TAG`]. The `zip` dependency puts flate2 on its
/// zlib-rs backend, where level 1 took 1.99 MB for a 5.7 MB named body and
/// level 2 took 1.79 MB for twice the encode time, about 21 ms in release on
/// a busy desktop. Higher levels saved under 6 % more and inflating took 4 ms
/// at every level.
pub fn serialize_named<T: Serialize>(value: &T) -> Result<Vec<u8>, String> {
    let body = rmp_serde::to_vec_named(value).map_err(|e| e.to_string())?;
    Ok(deflate_framed(&body).unwrap_or(body))
}

/// Read an rmp blob in either shape, deflated behind [`DEFLATE_TAG`] or plain.
pub fn deserialize_gps_composite<T: DeserializeOwned>(bytes: &[u8]) -> Result<T, String> {
    let inflated = match inflate_framed(bytes) {
        Some(body) => match rmp_serde::from_slice(&body) {
            Ok(value) => return Ok(value),
            Err(e) => Some(e.to_string()),
        },
        None => None,
    };
    rmp_serde::from_slice(bytes).map_err(|e| match inflated {
        Some(framed) => format!("deflated body: {framed}; plain: {e}"),
        None => e.to_string(),
    })
}

/// A body deflated behind its tag and inflated length, or None when it is too
/// long to frame, which the caller writes plain.
fn deflate_framed(body: &[u8]) -> Option<Vec<u8>> {
    let len = u32::try_from(body.len()).ok()?;
    let mut out = Vec::with_capacity(body.len() / 3 + 5);
    out.push(DEFLATE_TAG);
    out.extend_from_slice(&len.to_le_bytes());
    let mut encoder = DeflateEncoder::new(out, Compression::new(DEFLATE_LEVEL));
    encoder.write_all(body).ok()?;
    encoder.finish().ok()
}

/// The inflated body of a [`deflate_framed`] blob, or None when the bytes are
/// not one: another tag, a stream that stops before its end marker, bytes
/// after it, or a length the body does not match. A torn tail can still
/// inflate to every byte of the body, so the end marker is what proves the
/// write finished.
fn inflate_framed(bytes: &[u8]) -> Option<Vec<u8>> {
    if bytes.len() < 5 || bytes[0] != DEFLATE_TAG {
        return None;
    }
    let len = u32::from_le_bytes(bytes[1..5].try_into().ok()?) as usize;
    let payload = &bytes[5..];
    // The buffer grows with what actually inflates, so a torn header that
    // claims gigabytes reserves no more than the body produces.
    let mut out = Vec::with_capacity(len.min(payload.len().saturating_mul(4)) + 1);
    let mut inflater = Decompress::new(false);
    loop {
        if out.len() == out.capacity() {
            out.reserve(out.len().min(len + 1 - out.len()).max(1));
        }
        let before = (inflater.total_in(), out.len());
        let consumed = usize::try_from(inflater.total_in()).ok()?;
        let status = inflater
            .decompress_vec(&payload[consumed..], &mut out, FlushDecompress::Finish)
            .ok()?;
        if out.len() > len {
            return None;
        }
        match status {
            Status::StreamEnd => break,
            _ if (inflater.total_in(), out.len()) == before => return None,
            _ => {}
        }
    }
    let whole = usize::try_from(inflater.total_in()).ok()? == payload.len();
    (whole && out.len() == len).then_some(out)
}

/// What every write puts in `sections.polyline_json`. The blob is the
/// authoritative geometry; only rows written before blob authority carry
/// real JSON, which readers use as a fallback.
pub const NO_POLYLINE_JSON: Option<&str> = None;

/// Decode a section polyline row: blob first (authoritative), JSON fallback for
/// legacy rows. A decodable blob always wins; the JSON path only runs when the
/// blob is missing or corrupt.
pub fn decode_polyline_row(
    blob: Option<&[u8]>,
    json: Option<&str>,
) -> Result<Vec<crate::GpsPoint>, String> {
    if let Some(bytes) = blob {
        match deserialize_points(bytes) {
            Ok(points) => return Ok(points),
            Err(e) => log::warn!(
                "decode_polyline_row: blob decode failed ({}); trying JSON fallback",
                e
            ),
        }
    }
    match json {
        Some(j) if !j.trim().is_empty() => {
            serde_json::from_str(j).map_err(|e| format!("polyline JSON decode failed: {}", e))
        }
        _ => Err("no stored polyline (blob missing and JSON empty)".to_string()),
    }
}

// ------------------------------------------------- quantised polylines
// `section_geometry` (encoding 1). Corpus-measured (lab geometry_codec,
// REPORT round 10): ~3.1 B/point vs ~62 B/point JSON, and 1e-6 deg
// quantisation is exact on real 6-decimal exports, so a revert restores
// the line a rider follows. Elevation quantises to 0.1 m, so a revert
// restores a height to a decimetre and not to the stored f64. Comparison
// is encoded bytes against encoded bytes, so neither flaps. Each version
// is stored independently
// (no cross-version delta chains): the 10-year retention budget holds
// without them, every row decodes alone, and a quarantine salvage
// cannot lose a version to a torn predecessor.

/// Lat/lng counts per degree: 1e-6 deg, ~0.11 m worst case.
const POLYLINE_SCALE: f64 = 1e6;
/// Elevation counts per metre: 0.1 m.
const ELEVATION_SCALE: f64 = 10.0;

/// Elevation carriage in the stream header.
const ELE_NONE: u8 = 0;
const ELE_ALL: u8 = 1;
const ELE_MIXED: u8 = 2;

pub(super) fn zigzag(v: i64) -> u64 {
    ((v << 1) ^ (v >> 63)) as u64
}

pub(super) fn unzigzag(v: u64) -> i64 {
    ((v >> 1) as i64) ^ -((v & 1) as i64)
}

pub(super) fn write_varint(out: &mut Vec<u8>, mut v: u64) {
    loop {
        let b = (v & 0x7f) as u8;
        v >>= 7;
        if v == 0 {
            out.push(b);
            break;
        }
        out.push(b | 0x80);
    }
}

pub(super) fn read_varint(bytes: &[u8], pos: &mut usize) -> Option<u64> {
    let mut v = 0u64;
    let mut shift = 0u32;
    loop {
        let b = *bytes.get(*pos)?;
        *pos += 1;
        v |= u64::from(b & 0x7f) << shift;
        if b & 0x80 == 0 {
            return Some(v);
        }
        if shift >= 63 {
            return None;
        }
        shift += 7;
    }
}

/// An elevation that is not a number is unknown, never a height: written as
/// one it would quantise to 0 m, or to the edge of the integer range, and read
/// back as sea level or as nonsense.
fn known_elevation(p: &crate::GpsPoint) -> Option<f64> {
    p.elevation.filter(|e| e.is_finite())
}

/// Quantised zigzag-varint polyline stream: point count, elevation mode
/// (none / all / mixed with a presence bitmap), then per point the deltas of
/// the quantised lat, lng, and (where present) elevation. Exact on 6-decimal
/// coordinates and 0.1 m elevations; None elevations survive as None, and a
/// non-finite one is written as None.
///
/// The one encoding of a track: it is the stored body of every quantised track
/// row, inside its frame, and it is what every encoded track crossing the FFI
/// carries, unframed. The TypeScript `decodeCoords` reads it, and
/// `tests/fixtures/track_codec_vectors.json` pins the bytes for both suites.
pub fn encode_polyline(points: &[crate::GpsPoint]) -> Vec<u8> {
    let points = storable(points);
    let points = points.as_slice();
    let mut out = Vec::new();
    write_varint(&mut out, points.len() as u64);
    let with_ele = points
        .iter()
        .filter(|p| known_elevation(p).is_some())
        .count();
    let mode = match with_ele {
        0 => ELE_NONE,
        n if n == points.len() => ELE_ALL,
        _ => ELE_MIXED,
    };
    out.push(mode);
    if mode == ELE_MIXED {
        let mut bitmap = vec![0u8; points.len().div_ceil(8)];
        for (i, p) in points.iter().enumerate() {
            if known_elevation(p).is_some() {
                bitmap[i / 8] |= 1 << (i % 8);
            }
        }
        out.extend_from_slice(&bitmap);
    }
    let (mut plat, mut plng, mut pele) = (0i64, 0i64, 0i64);
    for p in points {
        let lat = (p.latitude * POLYLINE_SCALE).round() as i64;
        let lng = (p.longitude * POLYLINE_SCALE).round() as i64;
        write_varint(&mut out, zigzag(lat - plat));
        write_varint(&mut out, zigzag(lng - plng));
        plat = lat;
        plng = lng;
        if mode != ELE_NONE
            && let Some(e) = known_elevation(p)
        {
            let e = (e * ELEVATION_SCALE).round() as i64;
            write_varint(&mut out, zigzag(e - pele));
            pele = e;
        }
    }
    out
}

/// Axis byte of an exact track: a decimal count up to [`EXACT_MAX_DECIMALS`],
/// or this marker for values written as eight raw bytes each.
const AXIS_RAW: u8 = 0xFF;
const EXACT_MAX_DECIMALS: u8 = 9;

/// Whether `v` reads back as itself from `q / scale`, the same arithmetic the
/// read applies.
fn survives_axis(v: f64, scale: f64) -> bool {
    let q = (v * scale).round();
    q.abs() < SERIES_MAX_QUANTISED && ((q as i64) as f64 / scale).to_bits() == v.to_bits()
}

/// The coarsest grid at which every value survives, so a track recorded to
/// six decimals costs what it did on the fixed grid.
fn choose_axis(values: impl Iterator<Item = f64> + Clone) -> u8 {
    (0..=EXACT_MAX_DECIMALS)
        .find(|&d| {
            let scale = 10f64.powi(i32::from(d));
            values.clone().all(|v| survives_axis(v, scale))
        })
        .unwrap_or(AXIS_RAW)
}

/// Whether a point is held with a value: a coordinate that is not a number has
/// none, and is written as the previous point's.
fn has_position(p: &crate::GpsPoint) -> bool {
    p.latitude.is_finite() && p.longitude.is_finite()
}

fn write_bitmap(out: &mut Vec<u8>, len: usize, set: impl Fn(usize) -> bool) {
    let mut bitmap = vec![0u8; len.div_ceil(8)];
    for i in 0..len {
        if set(i) {
            bitmap[i / 8] |= 1 << (i % 8);
        }
    }
    out.extend_from_slice(&bitmap);
}

/// A track with every point as received: the point count, the three axis
/// grids, the elevation mode (none / all / mixed, with a bitmap), a position
/// flag (1 when every point has a position, else 0 and a bitmap of the ones
/// that do), then per point the deltas of the gridded values, or the raw
/// eight bytes of an axis no grid holds.
fn encode_exact_track(points: &[crate::GpsPoint]) -> Vec<u8> {
    let lat_axis = choose_axis(
        points
            .iter()
            .filter(|p| has_position(p))
            .map(|p| p.latitude),
    );
    let lng_axis = choose_axis(
        points
            .iter()
            .filter(|p| has_position(p))
            .map(|p| p.longitude),
    );
    let ele_axis = choose_axis(points.iter().filter_map(known_elevation));
    let mut out = Vec::new();
    write_varint(&mut out, points.len() as u64);
    out.extend_from_slice(&[lat_axis, lng_axis, ele_axis]);
    let with_ele = points
        .iter()
        .filter(|p| known_elevation(p).is_some())
        .count();
    let mode = match with_ele {
        0 => ELE_NONE,
        n if n == points.len() => ELE_ALL,
        _ => ELE_MIXED,
    };
    out.push(mode);
    if mode == ELE_MIXED {
        write_bitmap(&mut out, points.len(), |i| {
            known_elevation(&points[i]).is_some()
        });
    }
    if points.iter().all(has_position) {
        out.push(1);
    } else {
        out.push(0);
        write_bitmap(&mut out, points.len(), |i| has_position(&points[i]));
    }
    let scale = |axis: u8| 10f64.powi(i32::from(axis));
    let (mut plat, mut plng, mut pele) = (0i64, 0i64, 0i64);
    let put = |out: &mut Vec<u8>, axis: u8, v: f64, prev: &mut i64| {
        if axis == AXIS_RAW {
            out.extend_from_slice(&v.to_le_bytes());
        } else {
            let q = (v * scale(axis)).round() as i64;
            write_varint(out, zigzag(q - *prev));
            *prev = q;
        }
    };
    let (mut last_lat, mut last_lng) = (0.0, 0.0);
    for p in points {
        if has_position(p) {
            (last_lat, last_lng) = (p.latitude, p.longitude);
        }
        put(&mut out, lat_axis, last_lat, &mut plat);
        put(&mut out, lng_axis, last_lng, &mut plng);
        if mode != ELE_NONE
            && let Some(e) = known_elevation(p)
        {
            put(&mut out, ele_axis, e, &mut pele);
        }
    }
    out
}

/// Decode [`encode_exact_track`] output. `None` on any truncated or malformed
/// stream; never panics on foreign bytes.
fn decode_exact_track(bytes: &[u8]) -> Option<Vec<crate::GpsPoint>> {
    let mut pos = 0usize;
    let n = usize::try_from(read_varint(bytes, &mut pos)?).ok()?;
    if n > max_points_in(bytes.len().saturating_sub(pos)) {
        return None;
    }
    let axes = bytes.get(pos..pos + 3)?;
    let (lat_axis, lng_axis, ele_axis) = (axes[0], axes[1], axes[2]);
    pos += 3;
    if [lat_axis, lng_axis, ele_axis]
        .iter()
        .any(|&a| a != AXIS_RAW && a > EXACT_MAX_DECIMALS)
    {
        return None;
    }
    let mode = *bytes.get(pos)?;
    pos += 1;
    if mode > ELE_MIXED {
        return None;
    }
    let take_bitmap = |pos: &mut usize| -> Option<&[u8]> {
        let len = n.div_ceil(8);
        let slice = bytes.get(*pos..*pos + len)?;
        *pos += len;
        Some(slice)
    };
    let ele_bitmap: &[u8] = if mode == ELE_MIXED {
        take_bitmap(&mut pos)?
    } else {
        &[]
    };
    let position_bitmap: Option<&[u8]> = match *bytes.get(pos)? {
        1 => {
            pos += 1;
            None
        }
        0 => {
            pos += 1;
            Some(take_bitmap(&mut pos)?)
        }
        _ => return None,
    };
    let get = |axis: u8, prev: &mut i64, pos: &mut usize| -> Option<f64> {
        if axis == AXIS_RAW {
            let raw = bytes.get(*pos..*pos + 8)?;
            *pos += 8;
            Some(f64::from_le_bytes(raw.try_into().ok()?))
        } else {
            *prev = prev.checked_add(unzigzag(read_varint(bytes, pos)?))?;
            Some(*prev as f64 / 10f64.powi(i32::from(axis)))
        }
    };
    let mut points = Vec::with_capacity(n.min(POLYLINE_RESERVE_CAP));
    let (mut lat, mut lng, mut ele) = (0i64, 0i64, 0i64);
    for i in 0..n {
        let latitude = get(lat_axis, &mut lat, &mut pos)?;
        let longitude = get(lng_axis, &mut lng, &mut pos)?;
        let has_ele = match mode {
            ELE_ALL => true,
            ELE_MIXED => ele_bitmap[i / 8] & (1 << (i % 8)) != 0,
            _ => false,
        };
        let elevation = if has_ele {
            Some(get(ele_axis, &mut ele, &mut pos)?)
        } else {
            None
        };
        // A point that never had a position was written as its neighbour's.
        let positioned = position_bitmap.is_none_or(|b| b[i / 8] & (1 << (i % 8)) != 0);
        points.push(if positioned {
            crate::GpsPoint {
                latitude,
                longitude,
                elevation,
            }
        } else {
            crate::GpsPoint {
                latitude: f64::NAN,
                longitude: f64::NAN,
                elevation,
            }
        });
    }
    (pos == bytes.len()).then_some(points)
}

/// Degrees to whole units in a packed line: 1e-5 degree, about 1.1 m.
const PACKED_LINE_SCALE: f64 = 1e5;

/// A line as one integer array for a client that parses a message and cannot decompress one:
/// the point count, then 1 when elevation follows or 0 when it does not, then per point the
/// latitude, longitude and, with elevation, the elevation in whole metres. The first point is
/// absolute and every later one is its difference from the point before. A point with no
/// elevation in a line that has some repeats the elevation before it.
pub fn pack_line(points: &[crate::GpsPoint]) -> Vec<i32> {
    let with_elevation = points.iter().any(|p| known_elevation(p).is_some());
    let mut out = Vec::with_capacity(2 + points.len() * if with_elevation { 3 } else { 2 });
    out.push(i32::try_from(points.len()).unwrap_or(i32::MAX));
    out.push(i32::from(with_elevation));
    let (mut lat, mut lng, mut ele) = (0i64, 0i64, 0i64);
    for p in points {
        let next_lat = (p.latitude * PACKED_LINE_SCALE).round() as i64;
        let next_lng = (p.longitude * PACKED_LINE_SCALE).round() as i64;
        out.push(packed_value(next_lat - lat));
        out.push(packed_value(next_lng - lng));
        (lat, lng) = (next_lat, next_lng);
        if with_elevation {
            let next_ele = known_elevation(p).map_or(ele, |e| e.round() as i64);
            out.push(packed_value(next_ele - ele));
            ele = next_ele;
        }
    }
    out
}

// The packed line crosses the FFI as plain numbers, and a 64-bit integer would reach
// TypeScript as a bigint, which JSON.stringify refuses. Coordinates at this scale and
// metre elevations stay far inside 32 bits.
fn packed_value(value: i64) -> i32 {
    i32::try_from(value).unwrap_or(if value < 0 { i32::MIN } else { i32::MAX })
}

/// Read [`pack_line`] output back. `None` when the array is not one: a short header, a count
/// that the values do not match, or a flag that is neither 0 nor 1.
pub fn unpack_line(packed: &[i32]) -> Option<Vec<crate::GpsPoint>> {
    let (&count, rest) = packed.split_first()?;
    let (&flag, values) = rest.split_first()?;
    let count = usize::try_from(count).ok()?;
    let width = match flag {
        0 => 2,
        1 => 3,
        _ => return None,
    };
    if values.len() != count.checked_mul(width)? {
        return None;
    }
    let (mut lat, mut lng, mut ele) = (0i64, 0i64, 0i64);
    Some(
        values
            .chunks_exact(width)
            .map(|delta| {
                lat = lat.saturating_add(i64::from(delta[0]));
                lng = lng.saturating_add(i64::from(delta[1]));
                let elevation = (width == 3).then(|| {
                    ele = ele.saturating_add(i64::from(delta[2]));
                    ele as f64
                });
                crate::GpsPoint {
                    latitude: lat as f64 / PACKED_LINE_SCALE,
                    longitude: lng as f64 / PACKED_LINE_SCALE,
                    elevation,
                }
            })
            .collect(),
    )
}

/// Whether a stored track blob carries elevation on any point, read from the
/// header of a quantised track without decoding a point. `None` for a
/// container whose header does not say (a legacy one), which the caller
/// decodes.
pub fn track_blob_carries_elevation(bytes: &[u8]) -> Option<bool> {
    if bytes.first() == Some(&EXACT_TRACK_TAG) {
        let payload = unframe_checked(EXACT_TRACK_TAG, bytes).ok()?;
        let mut pos = 0usize;
        let count = read_varint(payload, &mut pos)?;
        let mode = *payload.get(pos + 3)?;
        return Some(count > 0 && mode != ELE_NONE);
    }
    let payload = polyline_payload(bytes)?.ok()?;
    let mut pos = 0usize;
    let count = read_varint(payload, &mut pos)?;
    let mode = *payload.get(pos)?;
    Some(count > 0 && mode != ELE_NONE)
}

/// The most points `remaining` bytes could possibly encode.
///
/// Two varint bytes per point is the floor: one for the latitude delta, one for
/// the longitude delta, both at their smallest. The bound multiplied by eight
/// instead, so a 4 MB torn blob could claim 32 million points, the reserve
/// below asked for about a gigabyte of `GpsPoint` and aborted. Every launch
/// decodes every blob, so the abort recurred on each one and the database never
/// reached quarantine.
fn max_points_in(remaining: usize) -> usize {
    remaining / 2
}

/// How much of a claimed count is reserved up front.
///
/// The bound above is what the bytes could hold, not what a track is: a real
/// one is about 18,000 points for a five-hour ride. Reserving the bound would
/// still hand a torn 4 MB blob a 64 MB allocation, so the rest is grown as the
/// points actually decode.
const POLYLINE_RESERVE_CAP: usize = 65_536;

/// Decode [`encode_polyline`] output. None on any truncated or malformed
/// stream; never panics on foreign bytes.
pub fn decode_polyline(bytes: &[u8]) -> Option<Vec<crate::GpsPoint>> {
    let mut pos = 0usize;
    let n = usize::try_from(read_varint(bytes, &mut pos)?).ok()?;
    // A varint can claim an absurd count; bound by what the remaining bytes
    // could possibly hold.
    if n > max_points_in(bytes.len().saturating_sub(pos)) {
        return None;
    }
    let mode = *bytes.get(pos)?;
    pos += 1;
    let bitmap: &[u8] = if mode == ELE_MIXED {
        let len = n.div_ceil(8);
        let b = bytes.get(pos..pos + len)?;
        pos += len;
        b
    } else {
        &[]
    };
    let mut points = Vec::with_capacity(n.min(POLYLINE_RESERVE_CAP));
    let (mut lat, mut lng, mut ele) = (0i64, 0i64, 0i64);
    for i in 0..n {
        lat = lat.checked_add(unzigzag(read_varint(bytes, &mut pos)?))?;
        lng = lng.checked_add(unzigzag(read_varint(bytes, &mut pos)?))?;
        let has_ele = match mode {
            ELE_ALL => true,
            ELE_MIXED => bitmap[i / 8] & (1 << (i % 8)) != 0,
            _ => false,
        };
        let elevation = if has_ele {
            ele = ele.checked_add(unzigzag(read_varint(bytes, &mut pos)?))?;
            Some(ele as f64 / ELEVATION_SCALE)
        } else {
            None
        };
        points.push(crate::GpsPoint {
            latitude: lat as f64 / POLYLINE_SCALE,
            longitude: lng as f64 / POLYLINE_SCALE,
            elevation,
        });
    }
    // A blob that does not end where its count says is another container read
    // as this one.
    (pos == bytes.len()).then_some(points)
}

/// Framed tag for a quantised scalar series. Distinct from [`POLYLINE_TAG`] so
/// a series blob can never be handed to the point decoder.
const SERIES_TAG: u8 = 0xC1;

/// Sample carriage in a series header, mirroring the polyline's elevation modes.
const SERIES_NONE: u8 = 0;
const SERIES_ALL: u8 = 1;
const SERIES_MIXED: u8 = 2;

/// Most samples an all-gap series may claim: about twelve days at 1 Hz.
const SERIES_NONE_MAX_SAMPLES: usize = 1 << 20;

/// Counts per unit for each series the store holds. A scale is chosen so the
/// server's own precision is exact rather than approximated: the integer
/// series count in ones, speeds in hundredths of a metre per second, distance
/// and temperature in tenths.
///
/// The scale is written into the blob rather than looked up on read, so a
/// future change here cannot silently rescale everything already stored.
pub fn series_scale(kind: &str) -> f64 {
    match kind {
        "velocity_smooth" | "ga_velocity" | "grade_smooth" => 100.0,
        "distance" | "temp" => 10.0,
        _ => 1.0,
    }
}

/// Quantised zigzag-varint scalar series: sample count, scale, presence mode
/// (none / all / mixed with a bitmap), then the deltas of the quantised
/// samples. Exact at the scale it records; gaps survive as gaps.
///
/// This is the polyline codec's technique on one dimension rather than three,
/// deliberately: the packing format is the quantised codec, not a design of
/// its own.
pub fn encode_series(values: &[Option<f64>], scale: f64) -> Vec<u8> {
    let mut body = Vec::new();
    write_varint(&mut body, values.len() as u64);
    write_varint(&mut body, scale.round() as u64);
    let present = values.iter().filter(|v| v.is_some()).count();
    let mode = match present {
        0 => SERIES_NONE,
        n if n == values.len() => SERIES_ALL,
        _ => SERIES_MIXED,
    };
    body.push(mode);
    if mode == SERIES_MIXED {
        let mut bitmap = vec![0u8; values.len().div_ceil(8)];
        for (i, v) in values.iter().enumerate() {
            if v.is_some() {
                bitmap[i / 8] |= 1 << (i % 8);
            }
        }
        body.extend_from_slice(&bitmap);
    }
    let mut prev = 0i64;
    for v in values.iter().flatten() {
        // A NaN or an infinity has no quantised form, so it stores as the
        // previous sample's value rather than as a wild delta. The server does
        // not send them; a body that does is malformed, not meaningful.
        let q = if v.is_finite() {
            (v * scale).round() as i64
        } else {
            prev
        };
        write_varint(&mut body, zigzag(q - prev));
        prev = q;
    }
    frame_checked(SERIES_CRC_TAG, body)
}

/// Framed tag for a series stored as raw floats, for samples no power-of-ten
/// scale holds exactly.
const SERIES_FLOAT_TAG: u8 = 0xC4;

/// Largest decimal count the quantised form is tried at, and the largest
/// quantised magnitude a sample may take: an `f64` holds every integer below
/// 2^53.
const SERIES_MAX_DECIMALS: i32 = 9;
const SERIES_MAX_QUANTISED: f64 = 9_007_199_254_740_992.0;

/// A series stored so every sample reads back as the value it had, whatever
/// the kind. The smallest power of ten at which every sample survives the
/// quantised form's own read is used; when none does, a sample that is the
/// shortest decimal of a 32-bit float (what the server sends) is stored as
/// that float's four bytes, and anything else as its eight. The result is
/// proved by decoding it, never trusted from the scale.
///
/// A sample that is not finite is a gap: it has no value to keep.
pub fn encode_series_exact(values: &[Option<f64>]) -> Vec<u8> {
    let values: Vec<Option<f64>> = values.iter().map(|v| v.filter(|x| x.is_finite())).collect();
    for decimals in 0..=SERIES_MAX_DECIMALS {
        let scale = 10f64.powi(decimals);
        if values.iter().flatten().all(|&v| survives_scale(v, scale)) {
            let blob = encode_series(&values, scale);
            if decodes_to(&blob, &values) {
                return blob;
            }
        }
    }
    let wide = !values.iter().flatten().all(|&v| is_shortest_f32(v));
    let blob = encode_float_series(&values, wide);
    debug_assert!(decodes_to(&blob, &values));
    blob
}

fn survives_scale(v: f64, scale: f64) -> bool {
    let q = (v * scale).round();
    q.abs() < SERIES_MAX_QUANTISED && ((q as i64) as f64 / scale).to_bits() == v.to_bits()
}

/// The shortest decimal of the sample's 32-bit float, read back as a 64-bit
/// one, is the sample.
fn is_shortest_f32(v: f64) -> bool {
    f32_wire_value(v as f32).to_bits() == v.to_bits()
}

fn f32_wire_value(f: f32) -> f64 {
    format!("{f}").parse::<f64>().unwrap_or(f64::NAN)
}

fn decodes_to(blob: &[u8], values: &[Option<f64>]) -> bool {
    decode_series(blob).is_some_and(|back| {
        back.len() == values.len()
            && back
                .iter()
                .zip(values)
                .all(|(a, b)| a.map(f64::to_bits) == b.map(f64::to_bits))
    })
}

fn encode_float_series(values: &[Option<f64>], wide: bool) -> Vec<u8> {
    let mut body = Vec::new();
    write_varint(&mut body, values.len() as u64);
    body.push(if wide { 8 } else { 4 });
    let present = values.iter().filter(|v| v.is_some()).count();
    let mode = match present {
        0 => SERIES_NONE,
        n if n == values.len() => SERIES_ALL,
        _ => SERIES_MIXED,
    };
    body.push(mode);
    if mode == SERIES_MIXED {
        let mut bitmap = vec![0u8; values.len().div_ceil(8)];
        for (i, v) in values.iter().enumerate() {
            if v.is_some() {
                bitmap[i / 8] |= 1 << (i % 8);
            }
        }
        body.extend_from_slice(&bitmap);
    }
    for v in values.iter().flatten() {
        if wide {
            body.extend_from_slice(&v.to_le_bytes());
        } else {
            body.extend_from_slice(&(*v as f32).to_le_bytes());
        }
    }
    frame_checked(SERIES_FLOAT_TAG, body)
}

fn decode_float_series(bytes: &[u8]) -> Option<Vec<Option<f64>>> {
    let body = unframe_checked(SERIES_FLOAT_TAG, bytes).ok()?;
    let mut pos = 0usize;
    let n = usize::try_from(read_varint(body, &mut pos)?).ok()?;
    let width = usize::from(*body.get(pos)?);
    if width != 4 && width != 8 {
        return None;
    }
    let mode = *body.get(pos + 1)?;
    pos += 2;
    if mode == SERIES_NONE {
        if n > SERIES_NONE_MAX_SAMPLES || pos != body.len() {
            return None;
        }
    } else if n > body.len().saturating_sub(pos).saturating_mul(8) {
        return None;
    }
    let bitmap: &[u8] = if mode == SERIES_MIXED {
        let len = n.div_ceil(8);
        let slice = body.get(pos..pos + len)?;
        pos += len;
        slice
    } else {
        &[]
    };
    let mut out = Vec::with_capacity(n.min(POLYLINE_RESERVE_CAP));
    for i in 0..n {
        let present = match mode {
            SERIES_ALL => true,
            SERIES_NONE => false,
            SERIES_MIXED => bitmap.get(i / 8).is_some_and(|b| b & (1 << (i % 8)) != 0),
            _ => return None,
        };
        if !present {
            out.push(None);
            continue;
        }
        let raw = body.get(pos..pos + width)?;
        pos += width;
        out.push(Some(if width == 8 {
            f64::from_le_bytes(raw.try_into().ok()?)
        } else {
            f32_wire_value(f32::from_le_bytes(raw.try_into().ok()?))
        }));
    }
    (pos == body.len()).then_some(out)
}

/// Decode one stored row of `activity_streams`: [`decode_series`], and a row
/// that does not decode is noted as owed a repair. The read every reader of
/// that table goes through.
pub(crate) fn decode_stored_series(
    conn: &rusqlite::Connection,
    activity_id: &str,
    kind: &str,
    bytes: &[u8],
) -> Option<Vec<Option<f64>>> {
    let decoded = decode_series(bytes);
    if decoded.is_none() {
        super::part_repairs::note(
            conn,
            activity_id,
            &super::part_repairs::Part::Series(kind.to_owned()),
        );
    }
    decoded
}

/// Framed tag for a list-valued series: one container holding the per-sample
/// counts and the flattened members. Distinct from every scalar series tag, so
/// [`decode_series`] reads it as foreign rather than as a series of numbers.
const SERIES_LIST_TAG: u8 = 0xC5;

/// Pack a series whose samples are lists of numbers. A sample's count is `None`
/// for a null sample and `Some(0)` for an empty list, so both read back as they
/// arrived; the members of every list follow one another in a second series.
/// Both go through [`encode_series_exact`].
pub fn encode_list_series(samples: &[Option<Vec<f64>>]) -> Vec<u8> {
    let counts: Vec<Option<f64>> = samples
        .iter()
        .map(|s| s.as_ref().map(|l| l.len() as f64))
        .collect();
    let members: Vec<Option<f64>> = samples
        .iter()
        .flatten()
        .flatten()
        .map(|v| Some(*v))
        .collect();
    let counts = encode_series_exact(&counts);
    let members = encode_series_exact(&members);
    let mut body = Vec::new();
    write_varint(&mut body, counts.len() as u64);
    body.extend_from_slice(&counts);
    body.extend_from_slice(&members);
    frame_checked(SERIES_LIST_TAG, body)
}

/// Decode [`encode_list_series`] output. `None` on anything truncated,
/// malformed, or not a list series; never panics on foreign bytes.
pub fn decode_list_series(bytes: &[u8]) -> Option<Vec<Option<Vec<f64>>>> {
    let body = unframe_checked(SERIES_LIST_TAG, bytes).ok()?;
    let mut pos = 0usize;
    let counts_len = usize::try_from(read_varint(body, &mut pos)?).ok()?;
    let counts = decode_series(body.get(pos..pos.checked_add(counts_len)?)?)?;
    let members = decode_series(&body[pos + counts_len..])?;
    let mut members = members.into_iter();
    let mut out = Vec::with_capacity(counts.len());
    for count in counts {
        out.push(match count {
            None => None,
            Some(n) if n >= 0.0 && n.fract() == 0.0 => {
                let n = n as usize;
                let list: Vec<f64> = members.by_ref().take(n).flatten().collect();
                if list.len() != n {
                    return None;
                }
                Some(list)
            }
            Some(_) => return None,
        });
    }
    members.next().is_none().then_some(out)
}

/// Whether a stored series blob holds every sample as it arrived: the checked
/// or float frame [`encode_series_exact`] writes, or a list series. A blob in
/// the unchecked [`SERIES_TAG`] frame was rounded to its kind's fixed scale
/// before the exact form existed, so its values may not be the ones served.
pub(crate) fn series_blob_is_exact(bytes: &[u8]) -> bool {
    matches!(
        bytes.first(),
        Some(&(SERIES_CRC_TAG | SERIES_FLOAT_TAG | SERIES_LIST_TAG))
    )
}

/// The scale a series blob in the unchecked [`SERIES_TAG`] frame was rounded
/// at, the counts per unit its header records. `None` for a blob in any other
/// frame or one whose header does not read.
pub(crate) fn rounded_series_scale(bytes: &[u8]) -> Option<f64> {
    let body = unframe(SERIES_TAG, bytes)?;
    let mut pos = 0usize;
    read_varint(body, &mut pos)?;
    let scale = read_varint(body, &mut pos)?;
    (scale > 0).then_some(scale as f64)
}

/// Whether a stored track blob holds every point as it arrived: the frame
/// [`serialize_track_points`] writes now. The quantised frames before it
/// rounded each axis.
pub(crate) fn track_blob_is_exact(bytes: &[u8]) -> bool {
    bytes.first() == Some(&EXACT_TRACK_TAG)
}

/// Decode [`encode_series`] output. `None` on anything truncated, malformed or
/// not a series blob; never panics on foreign bytes.
pub fn decode_series(bytes: &[u8]) -> Option<Vec<Option<f64>>> {
    let body = match *bytes.first()? {
        SERIES_FLOAT_TAG => return decode_float_series(bytes),
        SERIES_CRC_TAG => unframe_checked(SERIES_CRC_TAG, bytes).ok()?,
        _ => unframe(SERIES_TAG, bytes)?,
    };
    let mut pos = 0usize;
    let n = usize::try_from(read_varint(body, &mut pos)?).ok()?;
    let scale = read_varint(body, &mut pos)? as f64;
    if scale <= 0.0 {
        return None;
    }
    let mode = *body.get(pos)?;
    pos += 1;
    // A varint can claim an absurd count. An all-gap series spends no bytes per
    // sample, so it is bounded by a fixed ceiling and must end at the mode
    // byte; every other mode by what the remaining bytes could hold, one byte
    // per present sample at minimum.
    if mode == SERIES_NONE {
        if n > SERIES_NONE_MAX_SAMPLES || pos != body.len() {
            return None;
        }
    } else if n > body.len().saturating_sub(pos).saturating_mul(8) {
        return None;
    }
    let bitmap: &[u8] = if mode == SERIES_MIXED {
        let len = n.div_ceil(8);
        let slice = body.get(pos..pos + len)?;
        pos += len;
        slice
    } else {
        &[]
    };
    // Same reason as the polyline reserve: `SERIES_NONE` spends no bytes per
    // sample, so a torn blob's count is bounded only by the guard above.
    let mut out = Vec::with_capacity(n.min(POLYLINE_RESERVE_CAP));
    let mut prev = 0i64;
    for i in 0..n {
        let present = match mode {
            SERIES_ALL => true,
            SERIES_NONE => false,
            SERIES_MIXED => bitmap.get(i / 8).is_some_and(|b| b & (1 << (i % 8)) != 0),
            _ => return None,
        };
        if !present {
            out.push(None);
            continue;
        }
        prev = prev.checked_add(unzigzag(read_varint(body, &mut pos)?))?;
        out.push(Some(prev as f64 / scale));
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::GpsPoint;

    fn pt(lat: f64, lng: f64, ele: Option<f64>) -> GpsPoint {
        GpsPoint {
            latitude: lat,
            longitude: lng,
            elevation: ele,
        }
    }

    /// Expected behaviour: a packed line reads back to the points within 1e-5 degree and 1 m,
    /// a line with no elevation packs two values a point, a missing elevation repeats the one
    /// before it, an empty line packs its header alone, and a foreign array reads as `None`.
    /// Expected behaviour: a list series reads back sample for sample, null and
    /// empty kept apart; a scalar reader refuses it and a torn one is `None`.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_list_series_reads_back_exactly() {
        let samples = vec![
            Some(vec![812.0, 799.0]),
            None,
            Some(vec![]),
            Some(vec![805.5]),
        ];
        let blob = encode_list_series(&samples);
        assert_eq!(decode_list_series(&blob), Some(samples));
        assert_eq!(decode_series(&blob), None);
        assert_eq!(decode_list_series(&blob[..blob.len() - 3]), None);
        assert_eq!(decode_list_series(&encode_list_series(&[])), Some(vec![]));
        let all_null = vec![None, None];
        assert_eq!(
            decode_list_series(&encode_list_series(&all_null)),
            Some(all_null)
        );
    }

    #[test]
    fn a_packed_line_reads_back_and_a_foreign_array_does_not() {
        let line = [
            pt(46.00001, 7.00002, Some(400.4)),
            pt(46.00040, 6.99990, None),
            pt(46.00100, 7.00100, Some(412.0)),
        ];
        let packed = pack_line(&line);
        assert_eq!(&packed[..2], &[3, 1]);
        let back = unpack_line(&packed).expect("a packed line");
        assert_eq!(back.len(), 3);
        for (b, l) in back.iter().zip(&line) {
            assert!((b.latitude - l.latitude).abs() <= 1e-5);
            assert!((b.longitude - l.longitude).abs() <= 1e-5);
        }
        assert_eq!(back[0].elevation, Some(400.0));
        assert_eq!(back[1].elevation, Some(400.0));
        assert_eq!(back[2].elevation, Some(412.0));

        let flat = pack_line(&[pt(46.0, 7.0, None), pt(46.1, 7.1, None)]);
        assert_eq!(flat.len(), 2 + 2 * 2);
        assert!(
            unpack_line(&flat)
                .expect("a flat line")
                .iter()
                .all(|p| p.elevation.is_none())
        );

        assert_eq!(pack_line(&[]), vec![0, 0]);
        assert_eq!(unpack_line(&[0, 0]).map(|p| p.len()), Some(0));

        assert!(unpack_line(&[]).is_none());
        assert!(unpack_line(&[1]).is_none());
        assert!(
            unpack_line(&[2, 0, 1, 1]).is_none(),
            "count beyond the values"
        );
        assert!(
            unpack_line(&[1, 0, 1, 1, 9]).is_none(),
            "values beyond the count"
        );
        assert!(unpack_line(&[1, 2, 1, 1]).is_none(), "an unknown flag");
        assert!(unpack_line(&[-1, 0]).is_none(), "a negative count");
        assert!(unpack_line(&[i32::MAX, 1]).is_none(), "an absurd count");
    }

    /// Scenario: the store moves to the quantised codec while rows written by
    /// every earlier container are still on disk.
    ///
    /// Expected behaviour: the new container is recognised by its own tag
    /// rather than by sniffing, because a quantised stream of 144 to 159 points
    /// begins with exactly the bytes the rmp fixarray sniff claims.
    #[test]
    fn track_blob_round_trips_through_the_quantised_container() {
        let points = vec![
            pt(46.123456, 7.654321, Some(1234.5)),
            pt(46.123556, 7.654221, None),
        ];
        let blob = serialize_track_points(&points);
        assert_eq!(blob[0], EXACT_TRACK_TAG);
        assert_eq!(deserialize_points(&blob).unwrap(), points);
    }

    /// Scenario: one bit flips inside a stored track or series blob.
    ///
    /// Expected behaviour: every flip is refused, never read as other values.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn every_flipped_bit_in_a_track_or_series_is_refused() {
        let points: Vec<GpsPoint> = (0..3_600i64)
            .map(|i| GpsPoint {
                latitude: (46_000_000 + i * 30) as f64 / POLYLINE_SCALE,
                longitude: (7_000_000 + ((i * 7) % 211) * 20) as f64 / POLYLINE_SCALE,
                elevation: Some(400.0 + (i % 97) as f64 * 0.5),
            })
            .collect();
        let track = serialize_track_points(&points);
        let values: Vec<Option<f64>> = (0..3_600)
            .map(|i| (i % 50 != 0).then_some(120.0 + (i % 31) as f64))
            .collect();
        let series = encode_series(&values, 1.0);
        assert_eq!(deserialize_points(&track).unwrap(), points);
        assert_eq!(decode_series(&series), Some(values));

        for (name, blob) in [("track", track), ("series", series)] {
            let bits = blob.len() * 8;
            for k in 0..2_000usize {
                let bit = k * bits / 2_000;
                let mut bad = blob.clone();
                bad[bit / 8] ^= 1 << (bit % 8);
                let refused = if name == "track" {
                    deserialize_points(&bad).is_err()
                } else {
                    decode_series(&bad).is_none()
                };
                assert!(refused, "{name} bit {bit} was read");
            }
        }
    }

    #[test]
    fn a_checksum_failure_names_the_check() {
        let mut blob = serialize_track_points(&[pt(46.1, 7.6, None), pt(46.2, 7.7, None)]);
        let last = blob.len() - 1;
        blob[last] ^= 1;
        let reason = deserialize_points(&blob).unwrap_err();
        assert!(reason.contains("CRC-32"), "{reason}");
        assert_eq!(track_blob_carries_elevation(&blob), None);
    }

    /// Scenario: a row written before the checksum frame.
    ///
    /// Expected behaviour: it reads as the same points, and the header read
    /// and the match test see both frames.
    #[test]
    fn a_track_and_series_from_before_the_checksum_still_read() {
        let points = vec![
            pt(46.123456, 7.654321, Some(1234.5)),
            pt(46.1236, 7.6543, None),
        ];
        let old = frame(POLYLINE_TAG, encode_polyline(&points));
        assert_eq!(old[0], 0xC0);
        assert_eq!(deserialize_points(&old).unwrap(), points);
        assert_eq!(track_blob_carries_elevation(&old), Some(true));
        assert!(track_matches(&old, &points));
        assert!(track_matches(&serialize_track_points(&points), &points));
        assert_eq!(
            track_blob_carries_elevation(&serialize_track_points(&points)),
            Some(true)
        );

        let values = vec![Some(1.0), None, Some(3.0)];
        let mut body = Vec::new();
        write_varint(&mut body, 3);
        write_varint(&mut body, 1);
        body.push(SERIES_MIXED);
        body.push(0b101);
        write_varint(&mut body, zigzag(1));
        write_varint(&mut body, zigzag(2));
        assert_eq!(decode_series(&frame(SERIES_TAG, body)), Some(values));
    }

    #[test]
    fn a_track_in_the_fixarray_collision_range_is_not_read_as_rmp() {
        for n in 144..=159usize {
            let points: Vec<GpsPoint> = (0..n)
                .map(|i| pt(46.0 + i as f64 * 0.000_01, 7.0, Some(500.0)))
                .collect();
            let blob = serialize_track_points(&points);
            assert_eq!(
                deserialize_points(&blob).unwrap(),
                points,
                "{n} points decoded as something other than the track written"
            );
        }
    }

    fn full_precision_points() -> Vec<GpsPoint> {
        vec![
            pt(46.12345678, 7.12345678, Some(1234.56789)),
            pt(46.123_456_49, -7.987_654_51, None),
            pt(-33.000_000_5, 151.999_999_5, Some(-12.04)),
        ]
    }

    fn legacy_blobs(points: &[GpsPoint]) -> Vec<(&'static str, Vec<u8>)> {
        let compact: Vec<CompactGpsPoint> = points
            .iter()
            .map(|p| CompactGpsPoint {
                latitude: p.latitude,
                longitude: p.longitude,
                elevation: p.elevation,
            })
            .collect();
        vec![
            ("framed postcard", serialize_points(points).unwrap()),
            (
                "unframed postcard",
                postcard::to_allocvec(&compact).unwrap(),
            ),
            ("rmp", rmp_serde::to_vec(points).unwrap()),
        ]
    }

    /// Scenario: a track written before the quantised container holds
    /// coordinates at seven or more decimals.
    ///
    /// Expected behaviour: every legacy container reads back as the points
    /// the quantised container would hold, so rewriting the row moves nothing.
    #[test]
    fn legacy_containers_read_in_their_quantised_form() {
        let points = full_precision_points();
        let expected = decode_polyline(&encode_polyline(&points)).unwrap();
        assert_ne!(expected, points, "fixture must carry sub-step precision");
        for (name, blob) in legacy_blobs(&points) {
            let read = deserialize_points(&blob).unwrap();
            assert_eq!(read.len(), expected.len(), "{name}");
            for (r, e) in read.iter().zip(&expected) {
                assert_eq!(
                    r.latitude.to_bits(),
                    e.latitude.to_bits(),
                    "{name} latitude"
                );
                assert_eq!(
                    r.longitude.to_bits(),
                    e.longitude.to_bits(),
                    "{name} longitude"
                );
                assert_eq!(
                    r.elevation.map(f64::to_bits),
                    e.elevation.map(f64::to_bits),
                    "{name} elevation"
                );
            }
        }
    }

    #[test]
    fn a_legacy_read_rewritten_and_read_again_is_the_identity() {
        let points = full_precision_points();
        for (name, blob) in legacy_blobs(&points) {
            let first = deserialize_points(&blob).unwrap();
            let again = deserialize_points(&serialize_track_points(&first)).unwrap();
            assert_eq!(first, again, "{name}");
        }
    }

    #[test]
    fn every_legacy_container_still_decodes() {
        let points = vec![pt(46.1, 7.2, Some(500.0)), pt(46.2, 7.3, None)];
        let framed = serialize_points(&points).unwrap();
        assert_eq!(deserialize_points(&framed).unwrap(), points);

        let compact: Vec<CompactGpsPoint> = points
            .iter()
            .map(|p| CompactGpsPoint {
                latitude: p.latitude,
                longitude: p.longitude,
                elevation: p.elevation,
            })
            .collect();
        let unframed = postcard::to_allocvec(&compact).unwrap();
        assert_eq!(deserialize_points(&unframed).unwrap(), points);

        let rmp = rmp_serde::to_vec(&points).unwrap();
        assert_eq!(deserialize_points(&rmp).unwrap(), points);
    }

    /// Scenario: the first sync after the upgrade re-sends every activity the
    /// athlete already has, and their stored blobs are unquantised postcard.
    ///
    /// Expected behaviour: none of them counts as mutated. A raw comparison
    /// would call all of them changed, evict the whole library from the
    /// processed set, and re-derive the catalogue.
    #[test]
    fn a_verbatim_reingest_is_not_a_mutation_across_the_codec_change() {
        let points = vec![
            pt(46.123456, 7.654321, Some(1234.5)),
            pt(46.223456, 7.554321, None),
        ];
        for stored in [
            serialize_points(&points).unwrap(),
            rmp_serde::to_vec(&points).unwrap(),
            serialize_track_points(&points),
        ] {
            assert!(
                track_matches(&stored, &points),
                "a re-ingest of the same points was called a mutation"
            );
        }
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_moved_point_is_still_a_mutation() {
        let points = vec![pt(46.123456, 7.654321, Some(1234.5))];
        let moved = vec![pt(46.123556, 7.654321, Some(1234.5))];
        let stored = serialize_track_points(&points);
        assert!(!track_matches(&stored, &moved));

        // A shorter track over the same opening point is a mutation too.
        assert!(!track_matches(
            &serialize_track_points(&[points[0], moved[0]]),
            &points
        ));
    }

    /// Movement below the quantisation step stops being visible, which is the
    /// price of one codec. 1e-7 degrees is ~11 mm.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn movement_below_the_quantisation_step_is_not_a_mutation() {
        let stored = serialize_track_points(&[pt(46.123456, 7.654321, Some(1234.5))]);
        assert!(track_matches(
            &stored,
            &[pt(46.1234561, 7.6543211, Some(1234.51))]
        ));
    }

    /// A point the detector would refuse is kept in the stored track but is
    /// never returned to a reader of usable points, and a track that differs
    /// only by such points is the same ground.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_stored_track_returns_only_storable_points() {
        let good = [pt(46.1, 7.2, Some(10.0)), pt(46.2, 7.3, Some(11.0))];
        let noisy = [
            good[0],
            pt(f64::NAN, 7.25, None),
            pt(91.0, 7.25, None),
            pt(46.15, -181.0, Some(5.0)),
            good[1],
        ];
        let blob = serialize_track_points(&noisy);
        assert_eq!(deserialize_points(&blob).unwrap(), good);
        assert_eq!(deserialize_points_received(&blob).unwrap().len(), 5);
        assert!(track_matches(&blob, &noisy));
        assert!(track_matches(&blob, &good));
        let only_unusable = serialize_track_points(&[pt(f64::INFINITY, 0.0, None)]);
        assert!(deserialize_points(&only_unusable).unwrap().is_empty());
    }

    /// Scenario: a track holds finer coordinates than 1e-6 degrees and 0.1 m,
    /// and a point the detector refuses.
    /// Expected behaviour: the stored track reads back every point received,
    /// bit for bit, and the usable reader still returns only the usable ones.
    #[test]
    fn a_stored_track_reads_back_every_point_as_received() {
        let received = [
            pt(46.5197123, 6.6323419, Some(412.37)),
            pt(91.0, 7.25, Some(5.0)),
            pt(46.51971234, -0.124847524, None),
            pt(f64::NAN, 7.0, None),
            pt(46.5197129, 6.6323422, Some(412.4)),
        ];
        let blob = serialize_track_points(&received);
        let all = deserialize_points_received(&blob).unwrap();
        assert_eq!(all.len(), received.len());
        for (read, sent) in all.iter().zip(&received) {
            if sent.latitude.is_finite() && sent.longitude.is_finite() {
                assert_eq!(read.latitude.to_bits(), sent.latitude.to_bits());
                assert_eq!(read.longitude.to_bits(), sent.longitude.to_bits());
                assert_eq!(
                    read.elevation.map(f64::to_bits),
                    sent.elevation.map(f64::to_bits)
                );
            }
        }
        let usable = deserialize_points(&blob).unwrap();
        assert_eq!(usable.len(), 3);
        assert_eq!(usable[0], received[0]);
        assert_eq!(usable[2], received[4]);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_track_on_a_coarse_grid_stays_compact_and_a_flipped_bit_is_refused() {
        let line: Vec<GpsPoint> = (0..200)
            .map(|i| {
                pt(
                    46.0 + f64::from(i) * 1e-4,
                    6.0 + f64::from(i) * 1e-4,
                    Some(400.0),
                )
            })
            .collect();
        let blob = serialize_track_points(&line);
        assert!(blob.len() < line.len() * 5, "{} B", blob.len());
        assert_eq!(deserialize_points(&blob).unwrap(), line);
        let mut torn = blob.clone();
        torn[blob.len() / 2] ^= 0x10;
        assert!(deserialize_points(&torn).is_err());
        assert!(deserialize_points(&blob[..blob.len() - 1]).is_err());
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_corrupt_stored_blob_counts_as_a_mutation() {
        assert!(!track_matches(&[0x07, 0x07, 0x07], &[pt(46.1, 7.2, None)]));
        assert!(!track_matches(&[], &[pt(46.1, 7.2, None)]));
    }

    fn track_table() -> rusqlite::Connection {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE gps_tracks (activity_id TEXT PRIMARY KEY, track_data BLOB)",
        )
        .unwrap();
        conn
    }

    /// Scenario: one stored track is read as present, absent, undecodable, or unreadable.
    /// Expected behaviour: each outcome is its own `TrackRead`, an absent row is never reported as
    /// corrupt, and a query that cannot run is corrupt rather than missing.
    #[test]
    fn a_stored_track_reads_as_present_missing_or_corrupt() {
        let conn = track_table();
        let line = [pt(46.0, 7.0, Some(400.0)), pt(46.001, 7.001, Some(401.0))];
        conn.execute(
            "INSERT INTO gps_tracks VALUES ('ok', ?1), ('bad', x'070707')",
            [serialize_points(&line).unwrap()],
        )
        .unwrap();

        assert!(matches!(read_track(&conn, "ok"), TrackRead::Present(p) if p.len() == 2));
        assert_eq!(read_track(&conn, "absent"), TrackRead::Missing);
        assert!(matches!(read_track(&conn, "bad"), TrackRead::Corrupt(_)));
        assert_eq!(track_blob(&conn, "absent").unwrap(), None);
        assert_eq!(track_blob(&conn, "bad").unwrap(), Some(vec![7, 7, 7]));

        conn.execute_batch("DROP TABLE gps_tracks").unwrap();
        assert!(matches!(read_track(&conn, "ok"), TrackRead::Corrupt(_)));
        assert!(track_blob(&conn, "ok").is_err());
    }

    /// A realistic 6-decimal line, built the way real data arrives: parsed
    /// from decimal strings. On such doubles the round-trip is bit-exact
    /// (correctly-rounded division by an exact 1e6 lands on the same
    /// nearest-double the parser picked), not merely within tolerance.
    #[test]
    fn polyline_round_trips_exactly_on_six_decimal_coordinates() {
        let dec = |v: f64, places: usize| -> f64 { format!("{v:.places$}").parse().unwrap() };
        let points: Vec<GpsPoint> = (0..500)
            .map(|i| {
                pt(
                    dec(46.0 + (i as f64) * 0.000_09, 6),
                    dec(7.0 - (i as f64) * 0.000_113, 6),
                    Some(dec(500.0 + (i as f64) * 0.7, 1)),
                )
            })
            .collect();
        let bytes = encode_polyline(&points);
        assert_eq!(decode_polyline(&bytes).unwrap(), points);
        assert!(
            bytes.len() < points.len() * 8,
            "the stream must stay in the measured few-bytes-per-point band, got {} B for {} points",
            bytes.len(),
            points.len()
        );
    }

    #[test]
    fn encode_polyline_drops_points_the_engine_does_not_store() {
        let good = crate::GpsPoint::new(46.5, 6.6);
        let nan = crate::GpsPoint::new(f64::NAN, 6.6);
        let out_of_range = crate::GpsPoint::new(91.0, 6.6);
        let decoded = decode_polyline(&encode_polyline(&[good, nan, out_of_range, good])).unwrap();
        assert_eq!(decoded.len(), 2);
    }

    #[test]
    fn decode_polyline_rejects_trailing_bytes() {
        let mut bytes = encode_polyline(&[
            crate::GpsPoint::new(46.5, 6.6),
            crate::GpsPoint::new(46.6, 6.7),
        ]);
        assert!(decode_polyline(&bytes).is_some());
        bytes.push(0);
        assert_eq!(decode_polyline(&bytes), None);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn polyline_without_elevation_round_trips() {
        let points = vec![pt(46.2, 7.36, None), pt(46.200_51, 7.360_72, None)];
        assert_eq!(decode_polyline(&encode_polyline(&points)).unwrap(), points);
    }

    /// Mixed elevation presence: None points must come back as None, not 0.0.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn mixed_elevation_presence_survives() {
        let points = vec![
            pt(46.2, 7.36, Some(512.3)),
            pt(46.200_51, 7.360_72, None),
            pt(46.201_02, 7.361_44, Some(514.8)),
            pt(46.201_53, 7.362_16, None),
        ];
        assert_eq!(decode_polyline(&encode_polyline(&points)).unwrap(), points);
    }

    /// The stored header says whether a track carries elevation without a
    /// point being decoded; a container with no such header says nothing.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_stored_track_header_says_whether_it_carries_elevation() {
        let with = vec![pt(46.2, 7.36, Some(512.3)), pt(46.2005, 7.3607, None)];
        let without = vec![pt(46.2, 7.36, None), pt(46.2005, 7.3607, None)];
        assert_eq!(
            track_blob_carries_elevation(&serialize_track_points(&with)),
            Some(true)
        );
        assert_eq!(
            track_blob_carries_elevation(&serialize_track_points(&without)),
            Some(false)
        );
        assert_eq!(
            track_blob_carries_elevation(&serialize_track_points(&[])),
            Some(false)
        );
        assert_eq!(
            track_blob_carries_elevation(&serialize_points(&with).unwrap()),
            None
        );
        assert_eq!(track_blob_carries_elevation(&[]), None);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn empty_and_single_point_round_trip() {
        assert_eq!(decode_polyline(&encode_polyline(&[])).unwrap(), vec![]);
        let one = vec![pt(-37.813_6, 144.963_1, Some(31.0))];
        assert_eq!(decode_polyline(&encode_polyline(&one)).unwrap(), one);
    }

    #[test]
    fn foreign_bytes_decode_to_none_not_panic() {
        assert!(decode_polyline(&[]).is_none());
        assert!(decode_polyline(&[0xff; 32]).is_none());
        assert!(decode_polyline(b"not a polyline").is_none());
        let mut truncated = encode_polyline(&[pt(46.2, 7.36, Some(500.0))]);
        truncated.truncate(truncated.len() - 1);
        assert!(decode_polyline(&truncated).is_none());
    }

    /// Scenario: a varint of `u64::MAX` unzigzags to `i64::MIN`, so the second
    /// delta overflows the running sum.
    ///
    /// Expected behaviour: both decoders return None rather than panicking in
    /// debug or wrapping into nonsense coordinates in release.
    #[test]
    fn overflowing_deltas_decode_to_none_not_wrap() {
        let mut poly = Vec::new();
        write_varint(&mut poly, 2);
        poly.push(ELE_NONE);
        for v in [u64::MAX, 0, u64::MAX, 0] {
            write_varint(&mut poly, v);
        }
        assert!(decode_polyline(&poly).is_none());

        let mut with_ele = Vec::new();
        write_varint(&mut with_ele, 2);
        with_ele.push(ELE_ALL);
        for v in [0, 0, u64::MAX, 0, 0, u64::MAX, u64::MAX] {
            write_varint(&mut with_ele, v);
        }
        assert!(decode_polyline(&with_ele).is_none());

        let mut body = Vec::new();
        write_varint(&mut body, 2);
        write_varint(&mut body, 1);
        body.push(SERIES_ALL);
        for v in [u64::MAX, u64::MAX] {
            write_varint(&mut body, v);
        }
        assert!(decode_series(&frame(SERIES_TAG, body)).is_none());
    }

    // ------------------------------------------- postcard framing

    fn framing_points() -> Vec<GpsPoint> {
        vec![pt(46.2276, 7.3589, Some(512.0)), pt(46.2301, 7.3612, None)]
    }

    fn compact(points: &[GpsPoint]) -> Vec<CompactGpsPoint> {
        points
            .iter()
            .map(|p| CompactGpsPoint {
                latitude: p.latitude,
                longitude: p.longitude,
                elevation: p.elevation,
            })
            .collect()
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn framed_round_trip() {
        let original: Vec<u32> = vec![0, 1, 127, 128, 300, u32::MAX];
        let blob = serialize(&original).unwrap();
        assert_eq!(blob[0], POSTCARD_TAG);
        let decoded: Vec<u32> = deserialize(&blob).unwrap();
        assert_eq!(decoded, original);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn framed_points_round_trip() {
        let original = framing_points();
        let blob = serialize_points(&original).unwrap();
        assert_eq!(blob[0], POSTCARD_TAG);
        let decoded = deserialize_points(&blob).unwrap();
        assert_eq!(decoded.len(), original.len());
        assert_eq!(decoded[0].latitude, original[0].latitude);
        assert_eq!(decoded[1].elevation, None);
    }

    #[test]
    fn legacy_unframed_postcard_blob_decodes() {
        let original: Vec<u32> = vec![10, 20, 30];
        let legacy = postcard::to_allocvec(&original).unwrap();
        let decoded: Vec<u32> = deserialize(&legacy).unwrap();
        assert_eq!(decoded, original);

        let legacy_points = postcard::to_allocvec(&compact(&framing_points())).unwrap();
        assert_eq!(deserialize_points(&legacy_points).unwrap().len(), 2);
    }

    #[test]
    fn legacy_rmp_blob_decodes() {
        let original: Vec<u32> = vec![10, 200, 70000];
        let legacy = rmp_serde::to_vec(&original).unwrap();
        let decoded: Vec<u32> = deserialize(&legacy).unwrap();
        assert_eq!(decoded, original);

        let with_elevation: Vec<GpsPoint> = framing_points()
            .into_iter()
            .map(|mut p| {
                p.elevation = Some(400.0);
                p
            })
            .collect();
        let legacy_points = rmp_serde::to_vec(&with_elevation).unwrap();
        let decoded = deserialize_points(&legacy_points).unwrap();
        assert_eq!(decoded.len(), 2);
        assert_eq!(decoded[0].elevation, Some(400.0));
    }

    /// Scenario: a legacy rmp array16 blob whose bytes also parse as a shorter
    /// postcard Vec<u32> when trailing input is ignored.
    /// Expected behaviour: the exact-consumption guard rejects the postcard
    /// misparse and the rmp fallback returns the true contents.
    #[test]
    fn legacy_rmp_blob_never_misparsed_as_postcard() {
        let original: Vec<u32> = vec![1; 300];
        let legacy = rmp_serde::to_vec(&original).unwrap();

        // Prove the ambiguity is real: trailing-tolerant postcard accepts these
        // bytes as a different, garbage vector.
        let misparse = postcard::from_bytes::<Vec<u32>>(&legacy).unwrap();
        assert_ne!(misparse, original);

        let decoded: Vec<u32> = deserialize(&legacy).unwrap();
        assert_eq!(decoded, original);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn trailing_bytes_rejected() {
        let mut framed = serialize(&vec![1u32, 2, 3]).unwrap();
        framed.extend_from_slice(&[0xFF, 0xFF]);
        assert!(deserialize::<Vec<u32>>(&framed).is_err());

        let mut unframed = postcard::to_allocvec(&compact(&framing_points())).unwrap();
        unframed.extend_from_slice(&[0xFF, 0xFF]);
        assert!(deserialize_points(&unframed).is_err());
    }

    #[test]
    fn truncated_framed_blob_errors_instead_of_garbage() {
        let blob = serialize_points(&framing_points()).unwrap();
        assert!(deserialize_points(&blob[..blob.len() - 1]).is_err());
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn tampered_frame_length_errors_instead_of_garbage() {
        let mut blob = serialize(&vec![1u32, 2, 3]).unwrap();
        blob[1] = blob[1].wrapping_add(1);
        assert!(deserialize::<Vec<u32>>(&blob).is_err());
    }

    /// The struct-version tag and the postcard frame are independent layers:
    /// framing a body must not disturb `tag_blob`/`untag_blob`.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn version_tag_and_postcard_frame_compose() {
        let body = serialize(&vec![7u32, 8, 9]).unwrap();
        let tagged = tag_blob(3, body);
        assert_eq!(tagged[0], 3);
        assert!(untag_blob(4, &tagged).is_none());
        let payload = untag_blob(3, &tagged).expect("version 3 body");
        assert_eq!(deserialize::<Vec<u32>>(payload).unwrap(), vec![7, 8, 9]);
    }

    /// The quantised polyline codec is its own format with its own framing and
    /// must stay readable alongside the postcard tag.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn quantised_polyline_is_untouched_by_framing() {
        let points = framing_points();
        let quantised = encode_polyline(&points);
        assert_ne!(
            quantised.first(),
            Some(&POSTCARD_TAG),
            "the quantised stream is not postcard and must not be framed"
        );
        assert_eq!(decode_polyline(&quantised).unwrap().len(), points.len());
    }

    fn sample_section() -> crate::FrequentSection {
        let polyline = vec![
            crate::GpsPoint::with_elevation(45.0, 8.0, 400.0),
            crate::GpsPoint::with_elevation(45.001, 8.0, 405.0),
        ];
        crate::FrequentSection {
            id: "sec_1".to_string(),
            name: None,
            sport_type: "Ride".to_string(),
            distance_meters: 111.0,
            point_density: vec![2; polyline.len()],
            polyline,
            representative_activity_id: String::new(),
            representative_range: None,
            representative_reversed: false,
            activity_ids: vec![],
            activity_portions: vec![],
            visit_count: 0,
            activity_traces: std::collections::HashMap::new(),
            confidence: 0.9,
            observation_count: 3,
            average_spread: 4.0,
            scale: None,
            is_user_defined: false,
            stability: 1.0,
            elevation_gain_m: Some(12.0),
            avg_grade_percent: Some(1.5),
            version: 7,
            updated_at: None,
            created_at: None,
            enrichment: Default::default(),
            rank: None,
        }
    }

    /// A `skip_serializing_if` field is safe in a positional encoding only
    /// when nothing follows it. `FrequentSection` skips `elevation_gain_m`
    /// and `avg_grade_percent` and then declares `version: u32`, so a section
    /// with no elevation writes a short array and `version` reads whatever
    /// came next. `GpsPoint` skips `elevation` last, which is why it survives.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_section_without_elevation_needs_the_named_encoding() {
        let section = crate::FrequentSection {
            elevation_gain_m: None,
            avg_grade_percent: None,
            ..sample_section()
        };

        let positional = serialize_gps_composite(&section).expect("encode");
        assert!(
            deserialize_gps_composite::<crate::FrequentSection>(&positional).is_err(),
            "the positional encoding round-tripped, so this rule has changed \
             and every caller that relies on it should be revisited"
        );

        let named = serialize_named(&section).expect("encode");
        let back = deserialize_gps_composite::<crate::FrequentSection>(&named)
            .expect("the named encoding survives the skipped fields");
        assert_eq!(back.id, section.id);
        assert_eq!(back.version, section.version);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_trailing_skipped_field_survives_either_encoding() {
        let points = vec![crate::GpsPoint::new(45.0, 8.0); 3];
        let positional = serialize_gps_composite(&points).expect("encode");
        assert_eq!(
            deserialize_gps_composite::<Vec<crate::GpsPoint>>(&positional)
                .expect("elevation is the last field")
                .len(),
            3
        );
    }

    /// Scenario: a torn blob's leading varint claims a point count the bytes
    /// could not possibly hold. The bound allowed eight points per remaining
    /// byte where the encoding's floor is one point per two bytes, so a 4 MB
    /// blob could claim 32 million points, the decoder reserved about a
    /// gigabyte for them and aborted. Every launch decodes every blob, so the
    /// abort recurred on each one and the database never reached quarantine.
    ///
    /// Expected behaviour: a count above what the bytes could hold is refused
    /// before anything is reserved.
    #[test]
    fn a_claimed_count_is_bounded_by_two_bytes_per_point() {
        assert_eq!(max_points_in(4 << 20), 2 << 20, "two bytes per point");
        assert_eq!(max_points_in(0), 0);
        assert_eq!(max_points_in(1), 0, "one byte cannot hold a point");
    }

    /// A varint count far beyond the blob returns None, and does so from the
    /// bound rather than by running out of bytes mid-decode.
    #[test]
    fn a_blob_claiming_more_points_than_it_holds_decodes_to_nothing() {
        // Four points per remaining byte: inside the old bound of eight, so the
        // old guard let it through and reserved for every one of them.
        let payload = 4096usize;
        let claimed = payload * 4;
        let mut torn = Vec::new();
        write_varint(&mut torn, claimed as u64);
        torn.push(ELE_NONE);
        torn.extend(std::iter::repeat_n(0u8, payload));

        assert!(claimed > max_points_in(torn.len()), "the claim is absurd");
        assert_eq!(decode_polyline(&torn), None);
    }

    /// The bound must not refuse a real track. A five-hour ride at 1 Hz is
    /// about 18,000 points and encodes well above the two-byte floor.
    #[test]
    fn a_long_real_track_still_round_trips() {
        let points: Vec<GpsPoint> = (0..18_000)
            .map(|i| GpsPoint {
                latitude: 46.0 + i as f64 * 0.00001,
                longitude: 7.0 + i as f64 * 0.00001,
                elevation: Some(400.0 + (i % 100) as f64),
            })
            .collect();
        let bytes = encode_polyline(&points);
        assert_eq!(decode_polyline(&bytes).unwrap().len(), points.len());
    }

    /// Scenario: a series with no present sample spends no bytes per sample,
    /// so the decoder's per-byte bound refused every one longer than 16.
    ///
    /// Expected behaviour: an all-gap series round-trips at any realistic length.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_all_gap_series_round_trips_past_sixteen_samples() {
        for len in [17usize, 20, 10_000] {
            let values = vec![None; len];
            let bytes = encode_series(&values, 1.0);
            assert_eq!(decode_series(&bytes), Some(values), "length {len}");
        }
    }

    /// A torn all-gap body claiming millions of samples with trailing bytes is
    /// refused before anything is built.
    #[test]
    fn an_all_gap_body_with_a_huge_count_or_trailing_bytes_decodes_to_nothing() {
        let mut huge = Vec::new();
        write_varint(&mut huge, 32_000_000);
        write_varint(&mut huge, 1);
        huge.push(SERIES_NONE);
        huge.extend(std::iter::repeat_n(0u8, 4 << 20));
        assert_eq!(decode_series(&frame(SERIES_TAG, huge)), None);

        let mut trailing = Vec::new();
        write_varint(&mut trailing, 20);
        write_varint(&mut trailing, 1);
        trailing.push(SERIES_NONE);
        trailing.push(0);
        assert_eq!(decode_series(&frame(SERIES_TAG, trailing)), None);
    }

    #[test]
    fn a_present_series_still_refuses_a_count_the_bytes_cannot_hold() {
        let mut torn = Vec::new();
        write_varint(&mut torn, 4096 * 8 + 1);
        write_varint(&mut torn, 1);
        torn.push(SERIES_ALL);
        torn.extend(std::iter::repeat_n(0u8, 4096));
        assert_eq!(decode_series(&frame(SERIES_TAG, torn)), None);
    }

    #[derive(Deserialize)]
    struct TrackVectors {
        cases: Vec<TrackVector>,
    }

    #[derive(Deserialize)]
    struct TrackVector {
        name: String,
        points: Vec<(f64, f64, Option<f64>)>,
        bytes: Vec<u8>,
    }

    /// Scenario: a track crosses the bridge as bytes and the TypeScript decoder
    /// reads them.
    ///
    /// Expected behaviour: the engine writes exactly the bytes the shared
    /// vectors pin, which the TypeScript suite decodes from the same file, so a
    /// change to the stream on one side fails the other.
    #[test]
    fn polyline_writes_the_vectors_the_typescript_decoder_reads() {
        let vectors: TrackVectors = serde_json::from_str(include_str!(
            "../../tests/fixtures/track_codec_vectors.json"
        ))
        .unwrap();
        assert!(!vectors.cases.is_empty());
        for case in vectors.cases {
            let points: Vec<GpsPoint> = case
                .points
                .iter()
                .map(|&(lat, lng, ele)| pt(lat, lng, ele))
                .collect();
            assert_eq!(encode_polyline(&points), case.bytes, "{}", case.name);
            assert_eq!(decode_polyline(&case.bytes), Some(points), "{}", case.name);
            for cut in 0..case.bytes.len() {
                assert_eq!(decode_polyline(&case.bytes[..cut]), None, "{}", case.name);
            }
        }
    }

    /// Scenario: the store keeps the athlete's series, and a value finer than
    /// the kind's old fixed scale (an altitude to the centimetre, a ratio of
    /// many decimals) was rounded away.
    ///
    /// Expected behaviour: every kind reads back bit for bit.
    #[test]
    fn stored_series_read_back_exactly_for_every_kind() {
        let fine = [Some(412.37), Some(413.0), None, Some(22.45)];
        let wide = [Some(5.9001486e-5_f32 as f64), None, Some(0.1_f32 as f64)];
        let wide: Vec<Option<f64>> = wide
            .iter()
            .map(|v| v.map(|x| format!("{}", x as f32).parse::<f64>().unwrap()))
            .collect();
        let local = [Some(1.0 / 3.0), Some(-2.5e-12), None];
        for kind in [
            "altitude",
            "w_bal",
            "an_unknown_kind",
            "distance",
            "heartrate",
        ] {
            for values in [&fine[..], &wide[..], &local[..], &[][..], &[None, None][..]] {
                let blob = encode_series_exact(values);
                let back = decode_series(&blob).expect(kind);
                assert_eq!(back.len(), values.len(), "{kind}");
                for (a, b) in values.iter().zip(&back) {
                    assert_eq!(
                        a.map(f64::to_bits),
                        b.map(f64::to_bits),
                        "{kind} {values:?}"
                    );
                }
            }
        }
    }

    /// Expected behaviour: a series whole at a coarse scale keeps the compact
    /// quantised form, so exactness costs nothing where nothing is lost.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_series_exact_at_a_coarse_scale_stays_quantised() {
        let hr: Vec<Option<f64>> = (0..50).map(|i| Some(f64::from(100 + i % 7))).collect();
        assert_eq!(encode_series_exact(&hr), encode_series(&hr, 1.0));
        let alt = [Some(412.3), Some(413.0), Some(22.4)];
        assert_eq!(encode_series_exact(&alt), encode_series(&alt, 10.0));
    }

    /// Expected behaviour: blobs written before the exact form, in either
    /// framing, still decode to what they held.
    #[test]
    fn series_blobs_from_before_the_exact_form_still_decode() {
        let values = vec![Some(100.0), None, Some(101.0)];
        let mut body = Vec::new();
        write_varint(&mut body, 3);
        write_varint(&mut body, 1);
        body.push(SERIES_MIXED);
        body.push(0b101);
        write_varint(&mut body, zigzag(100));
        write_varint(&mut body, zigzag(1));
        assert_eq!(
            decode_series(&frame(SERIES_TAG, body)),
            Some(values.clone())
        );
        assert_eq!(decode_series(&encode_series(&values, 1.0)), Some(values));
    }

    #[derive(Deserialize)]
    struct SeriesVectors {
        cases: Vec<SeriesVector>,
    }

    #[derive(Deserialize)]
    struct SeriesVector {
        name: String,
        scale: f64,
        values: Vec<Option<f64>>,
        bytes: Vec<u8>,
    }

    /// Scenario: a series crosses the link in the store's quantised encoding and
    /// the page decodes it.
    ///
    /// Expected behaviour: the engine writes exactly the bytes the shared
    /// vectors pin, which the TypeScript suite decodes from the same file, and a
    /// series cut short decodes to nothing.
    #[test]
    fn series_writes_the_vectors_the_typescript_decoder_reads() {
        let vectors: SeriesVectors = serde_json::from_str(include_str!(
            "../../tests/fixtures/series_codec_vectors.json"
        ))
        .unwrap();
        assert!(!vectors.cases.is_empty());
        for case in vectors.cases {
            assert_eq!(
                encode_series(&case.values, case.scale),
                case.bytes,
                "{}",
                case.name
            );
            assert_eq!(
                decode_series(&case.bytes),
                Some(case.values),
                "{}",
                case.name
            );
            for cut in 0..case.bytes.len() {
                assert_eq!(decode_series(&case.bytes[..cut]), None, "{}", case.name);
            }
        }
    }

    /// An elevation that is not a number is unknown, and sea level is a value,
    /// so a NaN must not come back as 0 m.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_non_finite_elevation_is_written_as_absent() {
        let points = [
            pt(46.5, 6.6, Some(f64::NAN)),
            pt(46.5001, 6.6001, Some(f64::INFINITY)),
            pt(46.5002, 6.6002, Some(0.0)),
        ];
        let elevations: Vec<Option<f64>> = decode_polyline(&encode_polyline(&points))
            .unwrap()
            .iter()
            .map(|p| p.elevation)
            .collect();
        assert_eq!(elevations, vec![None, None, Some(0.0)]);

        let none_known = [pt(46.5, 6.6, Some(f64::NAN))];
        assert_eq!(
            encode_polyline(&none_known),
            encode_polyline(&[pt(46.5, 6.6, None)])
        );
    }

    /// A value with the shape of the persisted evidence cache: clusters keyed
    /// by sport, each with a consensus line, member ids and support counts.
    #[derive(Debug, PartialEq, Serialize, Deserialize)]
    struct ShapedCache {
        version: u32,
        sports: std::collections::BTreeMap<String, Vec<ShapedCluster>>,
    }

    #[derive(Debug, PartialEq, Serialize, Deserialize)]
    struct ShapedCluster {
        id: String,
        consensus: Vec<GpsPoint>,
        members: Vec<String>,
        support: Vec<u32>,
    }

    /// 1,000 points over ten clusters, at the six decimals and decimetre a
    /// recorded track carries, every seventh point with no elevation.
    fn shaped_cache() -> ShapedCache {
        let clusters = (0..10)
            .map(|c| ShapedCluster {
                id: format!("cluster_{c}"),
                consensus: (0..100)
                    .map(|i| {
                        let n = f64::from(c * 100 + i);
                        let lat = ((46.512_345 + n * 0.000_037 + (n * 0.3).sin() * 0.000_211)
                            * 1e6)
                            .round()
                            / 1e6;
                        let lng = ((6.631_234 + n * 0.000_052 + (n * 0.2).cos() * 0.000_173) * 1e6)
                            .round()
                            / 1e6;
                        let ele = (i % 7 != 0)
                            .then(|| ((372.0 + (n * 0.05).sin() * 41.3) * 10.0).round() / 10.0);
                        pt(lat, lng, ele)
                    })
                    .collect(),
                members: (0..12)
                    .map(|m| format!("i{}", 90_000_000 + c * 12 + m))
                    .collect(),
                support: (0..100).map(|i| (i * 7 + c) % 13).collect(),
            })
            .collect();
        ShapedCache {
            version: 9,
            sports: [("Ride".to_string(), clusters)].into_iter().collect(),
        }
    }

    /// Scenario: the evidence cache and the section registry are named rmp,
    /// where the field names repeated on every point are about half the bytes,
    /// and the whole row is rewritten on every apply.
    ///
    /// Expected behaviour: the named encoding is written compressed, decodes
    /// to the same bits, and takes at most a third of the plain bytes.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_named_composite_round_trips_compressed_at_a_third_of_the_plain_bytes() {
        let value = shaped_cache();
        let plain = rmp_serde::to_vec_named(&value).expect("encode");
        let stored = serialize_named(&value).expect("encode");

        let back: ShapedCache = deserialize_gps_composite(&stored).expect("decode");
        assert_eq!(back, value);
        assert_eq!(rmp_serde::to_vec_named(&back).expect("encode"), plain);
        assert!(
            stored.len() * 3 <= plain.len(),
            "{} B stored against {} B plain",
            stored.len(),
            plain.len()
        );
    }

    /// Every evidence cache and registry on an installed device was written
    /// plain. Reading one must not fall to a cold rebatch or a reseed.
    #[test]
    fn a_plain_named_blob_from_before_compression_still_decodes() {
        let value = shaped_cache();
        let plain = rmp_serde::to_vec_named(&value).expect("encode");

        let back: ShapedCache = deserialize_gps_composite(&plain).expect("decode");
        assert_eq!(back, value);
    }

    /// A torn write leaves a prefix of the compressed body. It has to read as
    /// unreadable, which the callers turn into a rebatch or a reseed, never as
    /// a shorter value. Every cut through the header and the tail, and a
    /// stride through the body between.
    #[test]
    fn a_torn_compressed_blob_is_refused_at_every_cut() {
        let stored = serialize_named(&shaped_cache()).expect("encode");
        let tail = stored.len().saturating_sub(64);
        let cuts = (0..64.min(tail))
            .chain((64..tail).step_by(37))
            .chain(tail..stored.len());
        for cut in cuts {
            assert!(
                deserialize_gps_composite::<ShapedCache>(&stored[..cut]).is_err(),
                "a blob cut at {cut} of {} B decoded",
                stored.len()
            );
        }
    }

    /// A header claiming more bytes than the body holds is refused without
    /// reserving what it claims.
    #[test]
    fn a_compressed_header_that_overstates_its_length_is_refused() {
        let mut stored = serialize_named(&shaped_cache()).expect("encode");
        stored[1..5].copy_from_slice(&u32::MAX.to_le_bytes());
        assert!(deserialize_gps_composite::<ShapedCache>(&stored).is_err());
    }
}
