//! Chunked GPS track loading for read-only detection pools.

use crate::persistence::codec::TrackRead;
use crate::persistence::sql::{
    ChunkedReadError, FailedChunk, TrackChunkEvent, question_marks, read_track_chunks,
};
use rusqlite::Connection;
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use tracematch::{PoolView, TrackColumns};

use super::super::SectionDetectionProgress;

/// Rows fetched per IN(...) batch, bounding the transient SQL/parse spike.
pub(crate) const CHUNK_SIZE: usize = 150;

/// One row whose blob would not decode, and why.
pub(crate) struct CorruptTrack {
    pub activity_id: String,
    pub reason: String,
}

/// One chunked pool load: the tracks in input order plus the load census.
pub(crate) struct LoadedPool {
    /// Non-empty tracks in `ids` order, each held as columns: sixteen bytes
    /// a point, and eight more only where the track carries elevation.
    pub tracks: Vec<(String, TrackColumns)>,
    /// Ids whose row was missing or decoded to no points.
    pub empty: u32,
    /// Rows whose blob failed to decode, named. The detector logs these ids
    /// and records them against the pool, so a count alone will not do.
    pub corrupt: Vec<CorruptTrack>,
    /// Rows whose blob decoded, empty tracks included. The denominator the
    /// corrupt-pool gate is measured against.
    pub readable: usize,
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum TrackLoadError {
    Cancelled,
    ReadFailed,
}

impl LoadedPool {
    /// Rows that would not decode. The numerator the gate is measured with.
    pub fn unreadable(&self) -> usize {
        self.corrupt.len()
    }
}

/// Load full-resolution tracks in [`CHUNK_SIZE`] batches, preserving `ids`
/// order and ticking `progress` once per id. Chunking caps the peak at
/// (resident tracks + one chunk's query buffers) rather than the full result
/// set; every track still ends up resident at once, which the all-pairs
/// detector requires. Reports cancellation and database failures separately.
/// Reads only; the census is returned, never recorded.
pub(crate) fn load_tracks_chunked(
    conn: &Connection,
    ids: &[String],
    progress: &SectionDetectionProgress,
    cancel: &AtomicBool,
) -> Result<LoadedPool, TrackLoadError> {
    let mut empty: u32 = 0;
    let mut corrupt: Vec<CorruptTrack> = Vec::new();
    let mut readable: usize = 0;
    let mut loaded: HashMap<String, TrackColumns> = HashMap::with_capacity(ids.len());

    let read = read_track_chunks(
        conn,
        ids,
        CHUNK_SIZE,
        FailedChunk::Abort,
        "TrackPool",
        // One hold per chunk: the statement's read mark ends with the chunk,
        // so a suspension waits for one chunk and the next waits for the
        // resume. A refusal is a cancellation, never an empty pool.
        || {
            if cancel.load(Ordering::SeqCst) {
                return Err(TrackLoadError::Cancelled);
            }
            crate::persistence::suspension::begin_read().ok_or(TrackLoadError::Cancelled)
        },
        |event| {
            let TrackChunkEvent::Row {
                activity_id: id,
                blob,
            } = event
            else {
                return Ok(());
            };
            let blob = match blob {
                Ok(blob) => blob,
                // A conversion failure belongs to one row, so it is named and
                // judged by the corrupt-pool gate.
                Err(
                    e @ (rusqlite::Error::InvalidColumnType(..)
                    | rusqlite::Error::FromSqlConversionFailure(..)),
                ) => {
                    corrupt.push(CorruptTrack {
                        activity_id: id,
                        reason: e.to_string(),
                    });
                    return Ok(());
                }
                // Anything else is the database failing, which a retry may
                // clear, so the run aborts.
                Err(e) => {
                    log::warn!("veloqrs: [TrackPool] Track row read failed: {e}");
                    return Err(TrackLoadError::ReadFailed);
                }
            };
            match TrackRead::of_row(conn, &id, &blob) {
                TrackRead::Present(track) => {
                    readable += 1;
                    // Converted as each row decodes, so only one track is ever
                    // held as whole points.
                    loaded.insert(id, TrackColumns::from_points(&track));
                }
                TrackRead::Missing => {}
                TrackRead::Corrupt(reason) => corrupt.push(CorruptTrack {
                    activity_id: id,
                    reason,
                }),
            }
            Ok(())
        },
    );
    match read {
        Ok(_) => {}
        Err(ChunkedReadError::Refused(e)) => return Err(e),
        Err(ChunkedReadError::Database(e)) => {
            log::warn!("veloqrs: [TrackPool] Batch read failed: {e}");
            return Err(TrackLoadError::ReadFailed);
        }
    }

    // Preserve the original `ids` order, tick per-track progress, and
    // classify empty vs loaded. Ids missing from the result count as empty.
    let tracks: Vec<(String, TrackColumns)> = ids
        .iter()
        .filter_map(|id| {
            progress.increment();
            match loaded.remove(id) {
                Some(track) if !track.is_empty() => Some((id.clone(), track)),
                _ => {
                    empty += 1;
                    None
                }
            }
        })
        .collect();

    Ok(LoadedPool {
        tracks,
        empty,
        corrupt,
        readable,
    })
}

/// The suspension refused a read piece: the engine is suspended and the
/// calling thread may not wait. Not an empty answer, so a caller stops.
#[derive(Debug, PartialEq, Eq)]
pub(crate) struct ReadRefused;

/// Decoded time streams for `ids`, read in [`CHUNK_SIZE`] batches, each under
/// its own read hold so a suspension waits for one batch. An id with no stored
/// stream, or whose blob does not decode, is absent from the map. A refused
/// hold is an error, never a smaller map.
pub(crate) fn load_time_streams_chunked(
    conn: &Connection,
    ids: &[&str],
) -> Result<HashMap<String, Vec<u32>>, ReadRefused> {
    let mut streams: HashMap<String, Vec<u32>> = HashMap::with_capacity(ids.len());

    for chunk in ids.chunks(CHUNK_SIZE) {
        let _read = crate::persistence::suspension::begin_read().ok_or(ReadRefused)?;
        let placeholders: String = question_marks(chunk.len());
        let sql = format!(
            "SELECT activity_id, times FROM time_streams WHERE activity_id IN ({})",
            placeholders
        );
        match conn.prepare(&sql) {
            Ok(mut stmt) => {
                let rows = stmt.query_map(rusqlite::params_from_iter(chunk.iter()), |row| {
                    Ok((row.get::<_, String>(0)?, row.get::<_, Vec<u8>>(1)?))
                });
                if let Ok(iter) = rows {
                    for (id, blob) in iter.flatten() {
                        match crate::persistence::codec::deserialize::<Vec<u32>>(&blob) {
                            Ok(times) => {
                                streams.insert(id, times);
                            }
                            Err(e) => {
                                log::error!("time_streams {id}: times decode failed: {e}");
                            }
                        }
                    }
                }
            }
            Err(e) => {
                log::warn!(
                    "veloqrs: [TrackPool] Stream batch prepare failed for chunk of {}: {:?}; skipping chunk",
                    chunk.len(),
                    e
                );
            }
        }
    }

    Ok(streams)
}

/// Per-point time offsets for `tracks`, positional and in `tracks` order.
///
/// A stream is fetched separately from its track, so its length is evidence
/// rather than a guarantee: one that disagrees with the points it claims to
/// index is not in the track's index space, and the lift veto reading it
/// would judge speed off the wrong points. Such a stream, and a missing one,
/// yield an empty row, which is how the detector reads "untimed" for that
/// track alone. `bodies.rs` applies the same rule before serving a stream to
/// the scrubber, and `lift_spans_tuned` applies it again on the far side.
pub(crate) fn load_seconds_chunked<'a>(
    conn: &Connection,
    tracks: impl Into<PoolView<'a>>,
) -> Result<Vec<Vec<u32>>, ReadRefused> {
    let tracks = tracks.into();
    let ids: Vec<&str> = tracks.iter().map(|(id, _)| id).collect();
    let mut streams = load_time_streams_chunked(conn, &ids)?;

    Ok(tracks
        .iter()
        .map(|(id, points)| match streams.remove(id) {
            Some(times) if times.len() == points.len() => times,
            _ => Vec::new(),
        })
        .collect())
}

/// Borrowed view of [`load_seconds_chunked`]'s rows, the shape the detector
/// takes. Separate because the owned rows have to outlive the view.
pub(crate) fn seconds_view(seconds: &[Vec<u32>]) -> Vec<&[u32]> {
    seconds.iter().map(Vec::as_slice).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::GpsPoint;
    use crate::persistence::PersistentEngine;

    fn track(id: &str, points: usize) -> (String, Vec<GpsPoint>) {
        (
            id.to_string(),
            (0..points)
                .map(|i| GpsPoint::new(40.0 + i as f64 * 0.0001, 10.0))
                .collect(),
        )
    }

    /// One flat call per the FFI shape: ids, all times concatenated, offsets.
    /// `time_streams` cascades off `activities`, so the row has to exist.
    fn store(engine: &mut PersistentEngine, streams: &[(&str, &[u32])]) {
        for (id, _) in streams {
            engine
                .db
                .execute(
                    "INSERT OR IGNORE INTO activities
                     (id, sport_type, min_lat, max_lat, min_lng, max_lng)
                     VALUES (?, 'Ride', 40.0, 40.1, 10.0, 10.1)",
                    rusqlite::params![id],
                )
                .unwrap();
        }
        let ids: Vec<String> = streams.iter().map(|(id, _)| id.to_string()).collect();
        let mut all: Vec<u32> = Vec::new();
        let mut offsets: Vec<u32> = Vec::new();
        for (_, times) in streams {
            offsets.push(all.len() as u32);
            all.extend_from_slice(times);
        }
        engine.set_time_streams_flat(&ids, &all, &offsets);
    }

    /// Store a `gps_tracks` row verbatim, so a deliberately unreadable blob
    /// can be put where the loader will find it.
    fn store_track_blob(engine: &mut PersistentEngine, id: &str, blob: &[u8]) {
        engine
            .db
            .execute(
                "INSERT OR IGNORE INTO activities
                 (id, sport_type, min_lat, max_lat, min_lng, max_lng)
                 VALUES (?, 'Ride', 40.0, 40.1, 10.0, 10.1)",
                rusqlite::params![id],
            )
            .unwrap();
        engine
            .db
            .execute(
                "INSERT OR REPLACE INTO gps_tracks (activity_id, track_data, point_count)
                 VALUES (?, ?, 0)",
                rusqlite::params![id, blob],
            )
            .unwrap();
    }

    /// Scenario: the worker holds the seconds of every pool track through the
    /// fold, one stream per track.
    ///
    /// Expected behaviour: they are held as stored, four bytes a point. A copy
    /// widened to `f64` would double the bytes the fold carries for nothing.
    #[test]
    fn the_seconds_are_held_as_stored() {
        const TRACKS: usize = 100;
        const POINTS: usize = 3_600;
        let mut engine = PersistentEngine::in_memory().unwrap();
        let ids: Vec<String> = (0..TRACKS).map(|i| format!("t{i}")).collect();
        let times: Vec<u32> = (0..POINTS as u32).collect();
        let streams: Vec<(&str, &[u32])> = ids
            .iter()
            .map(|id| (id.as_str(), times.as_slice()))
            .collect();
        store(&mut engine, &streams);
        let tracks: Vec<_> = ids.iter().map(|id| track(id, POINTS)).collect();

        let (held, peak) = crate::test_alloc::peak_live_during(|| {
            load_seconds_chunked(&engine.db, &tracks).unwrap()
        });

        assert_eq!(held.len(), TRACKS);
        assert!(held.iter().all(|row| row.len() == POINTS));
        assert!(
            peak < 1_600_000,
            "holding the seconds took {peak} bytes, four a point is {}",
            TRACKS * POINTS * 4
        );
    }

    /// The pool's live bytes for `TRACKS` stored tracks of `POINTS` points,
    /// each point carrying elevation or not.
    fn pool_peak(elevated: bool) -> usize {
        const TRACKS: usize = 100;
        const POINTS: usize = 3_600;
        let mut engine = PersistentEngine::in_memory().unwrap();
        let ids: Vec<String> = (0..TRACKS).map(|i| format!("t{i}")).collect();
        for id in &ids {
            let points: Vec<GpsPoint> = (0..POINTS)
                .map(|i| {
                    let (lat, lng) = (40.0 + i as f64 * 0.0001, 10.0 + i as f64 * 0.00005);
                    if elevated {
                        GpsPoint::with_elevation(lat, lng, 300.0 + (i % 50) as f64)
                    } else {
                        GpsPoint::new(lat, lng)
                    }
                })
                .collect();
            engine
                .add_activity(id.clone(), points, "Ride".to_string())
                .unwrap();
        }
        let progress = SectionDetectionProgress::default();
        let cancel = AtomicBool::new(false);

        let (pool, peak) = crate::test_alloc::peak_live_during(|| {
            load_tracks_chunked(&engine.db, &ids, &progress, &cancel).unwrap()
        });

        assert_eq!(pool.tracks.len(), TRACKS);
        assert!(pool.tracks.iter().all(|(_, t)| t.len() == POINTS));
        peak
    }

    /// Scenario: the pool holds every planned track through the fold, so its
    /// bytes a point are the floor under the whole run.
    ///
    /// Expected behaviour: a point is held as its two coordinates, sixteen
    /// bytes, and a track with no elevation pays nothing for one. A point
    /// held whole pays thirty-two, half of it the elevation's tag and padding.
    #[test]
    fn a_pool_with_no_elevation_holds_sixteen_bytes_a_point() {
        let peak = pool_peak(false);
        assert!(
            peak < 6_500_000,
            "the pool took {peak} bytes, sixteen a point is {}",
            100 * 3_600 * 16
        );
    }

    /// Scenario: every point of the pool carries an elevation.
    ///
    /// Expected behaviour: the elevation is held beside the coordinates as
    /// eight bytes a point, with no tag, so a point costs twenty-four.
    #[test]
    fn a_pool_with_elevation_holds_it_beside_the_coordinates() {
        let peak = pool_peak(true);
        assert!(
            peak < 9_500_000,
            "the pool took {peak} bytes, twenty-four a point is {}",
            100 * 3_600 * 24
        );
    }

    /// Scenario: the pool load is the one corpus both the detector and the
    /// preview cut over, and each used to walk its own copy of this loop.
    ///
    /// Expected behaviour: one loader answers both, so an unreadable row comes
    /// back named and with its reason rather than only counted. The detector
    /// logs those ids and records them against the pool, and the preview
    /// refuses on the same census, so a count alone cannot serve both.
    #[test]
    fn an_unreadable_row_comes_back_named() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        store_track_blob(&mut engine, "bad", b"not a track");

        let progress = SectionDetectionProgress::default();
        let cancel = AtomicBool::new(false);
        let ids = vec!["bad".to_string()];

        let pool = load_tracks_chunked(&engine.db, &ids, &progress, &cancel).unwrap();

        assert_eq!(pool.corrupt.len(), 1);
        assert_eq!(pool.corrupt[0].activity_id, "bad");
        assert!(!pool.corrupt[0].reason.is_empty());
        assert_eq!(pool.readable, 0);
        assert!(pool.tracks.is_empty());
    }

    /// The census the corrupt-pool gate divides: a readable row counts toward
    /// `readable` whether or not it held any points, and an id with no row at
    /// all is empty rather than unreadable.
    #[test]
    fn the_census_separates_empty_from_unreadable_from_absent() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        store_track_blob(&mut engine, "bad", b"not a track");
        engine
            .add_activity(
                "good".to_string(),
                vec![GpsPoint::new(40.0, 10.0)],
                "Ride".to_string(),
            )
            .unwrap();

        let progress = SectionDetectionProgress::default();
        let cancel = AtomicBool::new(false);
        let ids = vec!["good".to_string(), "bad".to_string(), "absent".to_string()];

        let pool = load_tracks_chunked(&engine.db, &ids, &progress, &cancel).unwrap();

        assert_eq!(pool.tracks.len(), 1);
        assert_eq!(pool.tracks[0].0, "good");
        assert_eq!(pool.corrupt.len(), 1);
        // `bad` and `absent` both yield no track, so both are empty.
        assert_eq!(pool.empty, 2);
        assert_eq!(pool.readable, 1);
    }

    #[test]
    fn a_failed_track_query_cannot_read_as_an_empty_pool() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        engine
            .add_activity(
                "good".to_string(),
                vec![GpsPoint::new(40.0, 10.0)],
                "Ride".to_string(),
            )
            .unwrap();
        engine.db.execute("DROP TABLE gps_tracks", []).unwrap();
        let progress = SectionDetectionProgress::default();
        let cancel = AtomicBool::new(false);
        let ids = vec!["good".to_string()];

        assert!(matches!(
            load_tracks_chunked(&engine.db, &ids, &progress, &cancel),
            Err(TrackLoadError::ReadFailed)
        ));
        assert!(!cancel.load(Ordering::SeqCst));
    }

    /// Scenario: one `gps_tracks` row holds text where a blob belongs, so
    /// rusqlite refuses the row read itself rather than the decode.
    ///
    /// Expected behaviour: the load either fails as a whole or names the row
    /// as corrupt. Dropping the row would count it empty and judge the pool
    /// without it, which is the silent short pool principle 1 forbids.
    #[test]
    fn a_failed_row_read_cannot_read_as_an_empty_row() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        engine
            .add_activity(
                "good".to_string(),
                vec![GpsPoint::new(40.0, 10.0)],
                "Ride".to_string(),
            )
            .unwrap();
        store_track_blob(&mut engine, "text", b"placeholder");
        engine
            .db
            .execute(
                "UPDATE gps_tracks SET track_data = 'text' WHERE activity_id = 'text'",
                [],
            )
            .unwrap();
        let stored: String = engine
            .db
            .query_row(
                "SELECT typeof(track_data) FROM gps_tracks WHERE activity_id = 'text'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(
            stored, "text",
            "the row must hold text for the read to fail"
        );

        let progress = SectionDetectionProgress::default();
        let cancel = AtomicBool::new(false);
        let ids = vec!["good".to_string(), "text".to_string()];

        let Ok(pool) = load_tracks_chunked(&engine.db, &ids, &progress, &cancel) else {
            assert!(
                !cancel.load(Ordering::SeqCst),
                "the load failed, it was not cancelled"
            );
            return;
        };
        assert!(
            pool.corrupt.iter().any(|c| c.activity_id == "text"),
            "a row that would not read must come back named as corrupt"
        );
        assert!(pool.tracks.iter().all(|(id, _)| id != "text"));
        assert_eq!(pool.readable, 1, "only the good row read");
    }

    /// Scenario: a row's `track_data` holds text, a failure local to that row.
    ///
    /// Expected behaviour: the load completes, the row is named as corrupt
    /// and never reads as empty, so the corrupt-pool gate can judge it.
    #[test]
    fn a_row_with_a_text_blob_is_named_corrupt_and_the_load_completes() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        engine
            .add_activity(
                "good".to_string(),
                vec![GpsPoint::new(40.0, 10.0)],
                "Ride".to_string(),
            )
            .unwrap();
        for id in ["text-a", "text-b"] {
            store_track_blob(&mut engine, id, b"placeholder");
            engine
                .db
                .execute(
                    "UPDATE gps_tracks SET track_data = 'text' WHERE activity_id = ?",
                    rusqlite::params![id],
                )
                .unwrap();
        }
        let progress = SectionDetectionProgress::default();
        let cancel = AtomicBool::new(false);
        let ids: Vec<String> = ["good", "text-a", "text-b"]
            .iter()
            .map(|s| s.to_string())
            .collect();

        let pool = load_tracks_chunked(&engine.db, &ids, &progress, &cancel)
            .expect("a row-local failure must not abort the load");

        let mut named: Vec<&str> = pool
            .corrupt
            .iter()
            .map(|c| c.activity_id.as_str())
            .collect();
        named.sort();
        assert_eq!(named, ["text-a", "text-b"]);
        assert!(pool.corrupt.iter().all(|c| !c.reason.is_empty()));
        assert_eq!(pool.tracks.len(), 1);
        assert_eq!(pool.readable, 1);
        assert_eq!(pool.empty, 2, "unreadable rows also yield no track");
    }

    #[test]
    fn a_stored_stream_is_returned_in_pool_order_as_seconds() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        store(&mut engine, &[("a2", &[0, 5, 10]), ("a1", &[0, 7, 14])]);

        let pool = vec![track("a1", 3), track("a2", 3)];
        let seconds = load_seconds_chunked(&engine.db, &pool).unwrap();

        assert_eq!(seconds, vec![vec![0, 7, 14], vec![0, 5, 10]]);
    }

    /// A stream is fetched separately from its track, so a shorter or longer
    /// one indexes different points. Reading it would judge speed off the
    /// wrong samples, which is worse than judging on geometry alone.
    #[test]
    fn a_stream_of_the_wrong_length_is_dropped_rather_than_misaligned() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        store(
            &mut engine,
            &[
                ("short", &[0, 5]),
                ("long", &[0, 5, 10, 15]),
                ("exact", &[0, 5, 10]),
            ],
        );

        let pool = vec![track("short", 3), track("long", 3), track("exact", 3)];
        let seconds = load_seconds_chunked(&engine.db, &pool).unwrap();

        assert!(seconds[0].is_empty(), "two times cannot index three points");
        assert!(
            seconds[1].is_empty(),
            "four times cannot index three points"
        );
        assert_eq!(seconds[2], vec![0, 5, 10]);
    }

    /// The ids are queried in `CHUNK_SIZE` batches, so a pool that straddles
    /// a batch boundary must still come back whole and in order.
    #[test]
    fn a_pool_past_one_chunk_stays_positional_across_the_boundary() {
        let mut engine = PersistentEngine::in_memory().unwrap();
        let count = CHUNK_SIZE * 2 + 7;
        let ids: Vec<String> = (0..count).map(|i| format!("a{i}")).collect();
        let times: Vec<Vec<u32>> = (0..count).map(|i| vec![0, i as u32 + 1]).collect();
        let flat: Vec<(&str, &[u32])> = ids
            .iter()
            .zip(times.iter())
            .map(|(id, t)| (id.as_str(), t.as_slice()))
            .collect();
        store(&mut engine, &flat);

        let pool: Vec<(String, Vec<GpsPoint>)> = ids.iter().map(|id| track(id, 2)).collect();
        let seconds = load_seconds_chunked(&engine.db, &pool).unwrap();

        assert_eq!(seconds.len(), count);
        for (i, row) in seconds.iter().enumerate() {
            assert_eq!(row, &vec![0, i as u32 + 1], "row {i} out of step");
        }
    }
}
