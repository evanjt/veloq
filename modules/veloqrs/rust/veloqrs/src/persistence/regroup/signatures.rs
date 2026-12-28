//! Reading the route signatures a regroup groups over, whole or by key.

use super::super::codec::TrackRead;
use super::super::sections::detection::{log_corrupt_tracks, pool_is_usable};
use super::super::sections::track_pool::CorruptTrack;
use crate::GpsPoint;
use rusqlite::{Connection, OptionalExtension, Result as SqlResult};
use tracematch::{Bounds, RouteSignature};

/// Load all route signatures from the DB (standalone, no engine needed).
/// Returns the signatures that decoded and the ones that did not, so the
/// caller decides whether a reduced pool may be grouped over. A statement or
/// row that cannot be read is an error, never an empty pool.
pub(in crate::persistence) fn load_all_signatures(
    conn: &Connection,
) -> SqlResult<(Vec<RouteSignature>, Vec<CorruptTrack>)> {
    let mut stmt = conn.prepare(
        "SELECT activity_id, points, start_point_lat, start_point_lng,
                end_point_lat, end_point_lng, total_distance
         FROM signatures",
    )?;

    let rows = stmt.query_map([], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, Vec<u8>>(1)?,
            GpsPoint::new(row.get(2)?, row.get(3)?),
            GpsPoint::new(row.get(4)?, row.get(5)?),
            row.get::<_, f64>(6)?,
        ))
    })?;

    let mut signatures: Vec<RouteSignature> = Vec::new();
    let mut corrupt: Vec<CorruptTrack> = Vec::new();

    for row in rows {
        match decode_signature(row?) {
            Ok(signature) => signatures.push(signature),
            Err(track) => corrupt.push(track),
        }
    }

    Ok((signatures, corrupt))
}

/// One `signatures` row as the reads above take it: the id, the points blob,
/// the start and end points and the length.
pub(super) type SignatureRow = (String, Vec<u8>, GpsPoint, GpsPoint, f64);

pub(super) fn decode_signature(
    (id, blob, start_point, end_point, total_distance): SignatureRow,
) -> Result<RouteSignature, CorruptTrack> {
    let points: Vec<GpsPoint> = match TrackRead::from_blob(&blob) {
        TrackRead::Present(points) => points,
        TrackRead::Missing => Vec::new(),
        TrackRead::Corrupt(reason) => {
            return Err(CorruptTrack {
                activity_id: id,
                reason,
            });
        }
    };
    let bounds = Bounds::from_points(&points).unwrap_or(Bounds {
        min_lat: 0.0,
        max_lat: 0.0,
        min_lng: 0.0,
        max_lng: 0.0,
    });
    let center = bounds.center();
    Ok(RouteSignature {
        activity_id: id,
        points,
        total_distance,
        start_point,
        end_point,
        bounds,
        center,
    })
}

/// The signatures of `ids`, each looked up by key, skipping an id that has
/// none. `None` when one cannot be read or decoded, which leaves the decision
/// to the read of the whole pool and its tolerance for unreadable rows.
pub(super) fn signatures_of<'a>(
    conn: &Connection,
    ids: impl IntoIterator<Item = &'a str>,
) -> Option<Vec<RouteSignature>> {
    let read = || -> SqlResult<Vec<SignatureRow>> {
        let mut stmt = conn.prepare_cached(
            "SELECT activity_id, points, start_point_lat, start_point_lng,
                    end_point_lat, end_point_lng, total_distance
             FROM signatures WHERE activity_id = ?1",
        )?;
        let mut rows = Vec::new();
        for id in ids {
            let row = stmt
                .query_row([id], |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, Vec<u8>>(1)?,
                        GpsPoint::new(row.get(2)?, row.get(3)?),
                        GpsPoint::new(row.get(4)?, row.get(5)?),
                        row.get::<_, f64>(6)?,
                    ))
                })
                .optional()?;
            rows.extend(row);
        }
        Ok(rows)
    };
    let rows = match read() {
        Ok(rows) => rows,
        Err(error) => {
            log::warn!("veloqrs: [regroup] signatures unreadable by key: {error}");
            return None;
        }
    };
    let mut signatures = Vec::with_capacity(rows.len());
    for row in rows {
        match decode_signature(row) {
            Ok(signature) => signatures.push(signature),
            Err(track) => {
                log::warn!(
                    "veloqrs: [regroup] signature of {} unreadable: {}",
                    track.activity_id,
                    track.reason
                );
                return None;
            }
        }
    }
    Some(signatures)
}

/// The signatures of every one of `ids`, `None` when one has none or cannot
/// be read.
pub(super) fn every_signature_of(conn: &Connection, ids: &[&str]) -> Option<Vec<RouteSignature>> {
    let signatures = signatures_of(conn, ids.iter().copied())?;
    (signatures.len() == ids.len()).then_some(signatures)
}

/// Members whose signatures are read at once to take their outlines.
const OUTLINE_READ_CHUNK: usize = 32;

/// The outline of every one of `ids`, each signature read a chunk at a time
/// and dropped once its outline is taken. `None` when one has no signature or
/// cannot be read.
pub(super) fn outlines_of(
    conn: &Connection,
    ids: &[&str],
) -> Option<Vec<tracematch::MemberOutline>> {
    let mut outlines = Vec::with_capacity(ids.len());
    for chunk in ids.chunks(OUTLINE_READ_CHUNK) {
        let signatures = every_signature_of(conn, chunk)?;
        outlines.extend(signatures.iter().map(tracematch::MemberOutline::of));
    }
    Some(outlines)
}

/// The signatures a regroup may group over, or `None` when it must keep the
/// catalogue it holds: the pool could not be read, too much of it is
/// unreadable, or nothing is left of it. Both regroup writers go through this,
/// so neither can dissolve routes and delete their names over a pool the other
/// would have refused.
pub(in crate::persistence) fn usable_signatures(
    conn: &Connection,
    context: &str,
) -> Option<Vec<RouteSignature>> {
    let (signatures, corrupt) = match load_all_signatures(conn) {
        Ok(pool) => pool,
        Err(e) => {
            log::error!(
                "veloqrs: [{context}] Keeping the existing groups: signatures unreadable: {e}"
            );
            return None;
        }
    };
    if !corrupt.is_empty() {
        log_corrupt_tracks(context, signatures.len(), &corrupt);
        if !pool_is_usable(signatures.len(), corrupt.len()) {
            log::error!(
                "veloqrs: [{context}] Keeping the existing groups: too much of the signature pool is unreadable to regroup over"
            );
            return None;
        }
    }
    if signatures.is_empty() {
        return None;
    }
    Some(signatures)
}
