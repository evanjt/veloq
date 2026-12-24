//! The climb total of an activity intervals.icu corrected from map heights.
//!
//! With elevation correction on, the total intervals.icu sends is worked out
//! from map heights. The one shown is what the device recorded: the total its
//! file states, else the count over the elevation it recorded, else none. An
//! activity with no correction keeps the figure as sent.
//!
//! The queue is derived, never stored: corrected bodies with no row here, and
//! those whose row was read at another version of the activity than the census
//! names now. A replaced file moves the version, so its row is read again from
//! the file asked for anew, and stands until that answers. The triggers of the
//! table's migration lay a row over every body and metrics row stored
//! afterwards.

use std::io::Read;

use rusqlite::{Connection, OptionalExtension, Result as SqlResult, params};
use tracematch::GpsPoint;

use super::activity::{ELEVATION_SOURCE_DEVICE, ELEVATION_SOURCE_RECORDED};
use super::originals::original_of;

/// The most a compressed file may inflate to.
const MAX_FILE_BYTES: u64 = 64 * 1024 * 1024;

/// The version the census names now for the activity keyed `$key`, under either
/// of its ids. NULL when the census holds no row for it.
macro_rules! census_version_sql {
    ($key:literal) => {
        concat!(
            "(SELECT c.icu_sync_date FROM activity_census c
               WHERE c.intervals_id = ",
            $key,
            " OR ",
            crate::persistence::ride_sources::intervals_names_sql!($key, "c.intervals_id"),
            " LIMIT 1)"
        )
    };
}

/// Whether the row of the body `b` was read at a version the census has since
/// moved off.
macro_rules! moved_sql {
    () => {
        concat!(
            "EXISTS (SELECT 1 FROM recorded_climbs r
                      WHERE r.activity_id = b.activity_id
                        AND r.settled_version <> ",
            census_version_sql!("b.activity_id"),
            ")"
        )
    };
}

/// A corrected activity whose recorded total is not yet known.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OwedClimb {
    pub activity_id: String,
    /// The id the activity has at intervals.icu, when it is linked there.
    pub upstream_id: Option<String>,
    /// An original is kept, or intervals.icu is known to hold none, so it can
    /// be settled with no request. Never so once its version has moved, which
    /// only the file asked for again can answer.
    pub local: bool,
}

/// The corrected activities that owe their recorded total, newest first. The
/// id a climb is asked by is the connected intervals.icu holder's, so a ride
/// held only under a departed account has none and is not asked of it.
pub fn owed(conn: &Connection) -> SqlResult<Vec<OwedClimb>> {
    conn.prepare_cached(concat!(
        "SELECT b.activity_id,
                iif(b.activity_id NOT LIKE 'demo-%' AND ",
        crate::persistence::ride_sources::named_upstream_exists_sql!("b.activity_id"),
        ", ",
        crate::persistence::ride_sources::named_upstream_sql!("b.activity_id"),
        ", NULL),
                NOT ",
        moved_sql!(),
        "
                  AND (EXISTS (SELECT 1 FROM ride_originals o WHERE o.activity_id = b.activity_id)
                    OR EXISTS (SELECT 1 FROM original_absent n
                                WHERE n.activity_id = b.activity_id))
           FROM activity_bodies b
          WHERE CASE WHEN json_valid(b.raw)
                     THEN json_extract(b.raw, '$.use_elevation_correction') END = 1
            AND (NOT EXISTS (SELECT 1 FROM recorded_climbs c
                              WHERE c.activity_id = b.activity_id)
                 OR ",
        moved_sql!(),
        ")
          ORDER BY b.date DESC, b.activity_id"
    ))?
    .query_map([], |r| {
        Ok(OwedClimb {
            activity_id: r.get(0)?,
            upstream_id: r.get(1)?,
            local: r.get(2)?,
        })
    })?
    .collect()
}

/// Whether `id` owes its recorded total, given whether its file has just been
/// asked for and answered.
fn is_owed(conn: &Connection, id: &str, asked: bool) -> SqlResult<bool> {
    conn.prepare_cached(concat!(
        "SELECT 1 FROM activity_bodies b
          WHERE b.activity_id = ?1
            AND CASE WHEN json_valid(b.raw)
                     THEN json_extract(b.raw, '$.use_elevation_correction') END = 1
            AND (NOT EXISTS (SELECT 1 FROM recorded_climbs c
                              WHERE c.activity_id = b.activity_id)
                 OR (?2 AND ",
        moved_sql!(),
        "))"
    ))?
    .exists(params![id, asked])
}

/// Give a metrics row about to be held in memory the stored total of a settled
/// activity, which the row in hand may have been built without.
pub(crate) fn overlay_metrics(
    conn: &Connection,
    metrics: &mut crate::ActivityMetrics,
) -> SqlResult<()> {
    let stored: Option<f64> = conn
        .prepare_cached(
            "SELECT m.elevation_gain FROM activity_metrics m
               JOIN recorded_climbs c ON c.activity_id = m.activity_id
              WHERE m.activity_id = ?1",
        )?
        .query_row(params![metrics.activity_id], |r| r.get(0))
        .optional()?;
    if let Some(gain) = stored {
        metrics.elevation_gain = gain;
    }
    Ok(())
}

/// A corrected activity whose shown climb is the one its device recorded, with
/// the figure intervals.icu sent beside it.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct ReplacedClimb {
    /// The climb shown, `None` when the device recorded no elevation.
    /// Unit: metre.
    pub shown: Option<f64>,
    /// The climb intervals.icu sent, `None` when it sent none.
    /// Unit: metre.
    pub sent: Option<f64>,
}

/// The climb of `id` when a recorded total stands in for the one sent, `None`
/// for an activity with no correction or whose recorded total is not settled.
///
/// # Errors
///
/// A read of the library that failed.
pub fn replaced(conn: &Connection, id: &str) -> SqlResult<Option<ReplacedClimb>> {
    conn.prepare_cached(
        "SELECT c.gain, json_extract(b.raw, '$.intervals_elevation_gain')
           FROM recorded_climbs c
           JOIN activity_bodies b ON b.activity_id = c.activity_id
          WHERE c.activity_id = ?1
            AND CASE WHEN json_valid(b.raw)
                     THEN json_extract(b.raw, '$.use_elevation_correction') END = 1",
    )?
    .query_row(params![id], |r| {
        Ok(ReplacedClimb {
            shown: r.get(0)?,
            sent: r.get(1)?,
        })
    })
    .optional()
}

impl super::PersistentEngine {
    /// Hold in memory the metrics rows of `ids` that have just been settled.
    pub(crate) fn reload_recorded_climbs(&mut self, ids: &[String]) {
        for id in ids {
            if let Some(metrics) = super::activity::pooled::metrics_of(&self.db, id) {
                self.cache_metrics(metrics);
            }
        }
        if !ids.is_empty() {
            self.invalidate_perf_cache();
        }
    }
}

/// What is known of the climb an activity's device recorded.
enum Recorded {
    /// The total in metres, `None` when no elevation was recorded.
    Known(Option<f64>),
    /// Nothing can be said yet, so the activity stays owed.
    Unknown,
}

/// The count over a series of recorded altitudes, `None` for fewer than two.
fn count(altitudes: impl Iterator<Item = f64>) -> Option<f64> {
    let points: Vec<GpsPoint> = altitudes
        .map(|altitude| GpsPoint::with_elevation(0.0, 0.0, altitude))
        .collect();
    tracematch::geo_utils::elevation_stats(&points).map(|(gain, _, _)| gain)
}

/// The total a file states, else the count over its altitudes. A file that
/// does not decode says nothing.
fn from_file(bytes: &[u8]) -> Recorded {
    let inflated;
    let bytes = if bytes.starts_with(&[0x1f, 0x8b]) {
        let mut out = Vec::new();
        let read = flate2::read::GzDecoder::new(bytes)
            .take(MAX_FILE_BYTES)
            .read_to_end(&mut out);
        if read.is_err() {
            return Recorded::Unknown;
        }
        inflated = out;
        &inflated[..]
    } else {
        bytes
    };
    // A GPX or TCX states no device total: the figure its decoder gives is a
    // bare sum of every step, so the altitudes are counted instead.
    let (activity, stated) = match veloq_import::read_text_ride(bytes) {
        Some(Ok((activity, _))) => (activity, None),
        Some(Err(_)) => return Recorded::Unknown,
        None => match veloq_import::fit::parse_fit_activity(bytes) {
            Ok(activity) => {
                let stated = activity.totals.ascent;
                (activity, stated)
            }
            Err(_) => return Recorded::Unknown,
        },
    };
    Recorded::Known(stated.or_else(|| count(activity.samples.iter().filter_map(|s| s.altitude))))
}

/// The count over the stored track, for an activity with no file anywhere.
fn from_track(conn: &Connection, id: &str) -> SqlResult<Recorded> {
    let source: Option<u8> = conn
        .query_row(
            "SELECT elevation_source FROM gps_tracks WHERE activity_id = ?1",
            params![id],
            |r| r.get(0),
        )
        .optional()?;
    if let Some(ELEVATION_SOURCE_DEVICE | ELEVATION_SOURCE_RECORDED) = source
        && let Some(points) = super::codec::read_track(conn, id).into_option("recorded climb", id)
    {
        return Ok(Recorded::Known(count(
            points.iter().filter_map(|p| p.elevation),
        )));
    }
    // A recorded altitude series that has not landed on a track yet is waited
    // for.
    let has_altitude: bool = conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM activity_bodies b, json_each(b.raw, '$.stream_types') t
                         WHERE b.activity_id = ?1 AND t.value = 'altitude')",
        params![id],
        |r| r.get(0),
    )?;
    Ok(if has_altitude {
        Recorded::Unknown
    } else {
        Recorded::Known(None)
    })
}

/// Settle one owed activity from what the library holds: its kept original,
/// else its track once intervals.icu is known to hold no file. Answers whether
/// a figure was written. A climb whose version has moved is left for
/// [`settle_answered`].
pub fn settle(conn: &Connection, id: &str, now: i64) -> SqlResult<bool> {
    settle_from_library(conn, id, false, now)
}

/// [`settle`] once the file of `id` has been asked for and answered, so what
/// the library holds is what intervals.icu serves now.
pub(crate) fn settle_answered(conn: &Connection, id: &str, now: i64) -> SqlResult<bool> {
    settle_from_library(conn, id, true, now)
}

fn settle_from_library(conn: &Connection, id: &str, asked: bool, now: i64) -> SqlResult<bool> {
    if !is_owed(conn, id, asked)? {
        return Ok(false);
    }
    let recorded = if let Some(bytes) = original_of(conn, id)? {
        from_file(&bytes)
    } else if conn
        .prepare_cached("SELECT 1 FROM original_absent WHERE activity_id = ?1")?
        .exists(params![id])?
    {
        from_track(conn, id)?
    } else {
        Recorded::Unknown
    };
    let Recorded::Known(gain) = recorded else {
        return Ok(false);
    };
    conn.execute(
        concat!(
            "INSERT OR REPLACE INTO recorded_climbs
                (activity_id, gain, settled_at, settled_version)
             VALUES (?1, ?2, ?3, ",
            census_version_sql!("?1"),
            ")"
        ),
        params![id, gain, now],
    )?;
    // Rewriting the body as it stands is what lays the figure over it.
    conn.execute(
        "UPDATE activity_bodies SET raw = raw WHERE activity_id = ?1",
        params![id],
    )?;
    super::body_check::stamp(conn, id)?;
    Ok(true)
}
