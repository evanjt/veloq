use super::{
    ActivityNeighbours, Bounds, CENSUS_ROW_OWED, CENSUS_TRACK_SETTLED_OUT, CENSUS_TRACK_STORED,
    CENSUS_TRACK_UNAVAILABLE, LibraryCoverage, RangeCoverage, RouteSignature, SqlResult,
    signature_from_parts,
};
use crate::persistence::terrain_pose::stored as stored_pose;
use rusqlite::{Connection, OptionalExtension, params};
use std::collections::HashMap;
use tracematch::GpsPoint;

mod metrics;
pub(crate) use metrics::*;

/// The day of the oldest ride the library holds metrics for,
/// `YYYY-MM-DD`, or `None` with no rides.
pub(crate) fn oldest_ride_day(conn: &Connection) -> SqlResult<Option<String>> {
    conn.query_row(
        "SELECT date(MIN(date), 'unixepoch') FROM activity_metrics",
        [],
        |row| row.get(0),
    )
}

/// Every activity id the library holds: the rows the engine's in-memory
/// catalogue is loaded from.
pub(crate) fn activity_ids(conn: &Connection) -> SqlResult<Vec<String>> {
    let mut stmt = conn.prepare_cached("SELECT id FROM activities")?;
    stmt.query_map([], |row| row.get(0))?.collect()
}

/// Every activity's bounding box, as the rows the engine's catalogue is
/// loaded from hold it, for a pass that works off where the athlete rides
/// rather than off their tracks.
pub(crate) fn activity_bounds(conn: &Connection) -> SqlResult<Vec<Bounds>> {
    let mut stmt =
        conn.prepare_cached("SELECT min_lat, max_lat, min_lng, max_lng FROM activities")?;
    stmt.query_map([], |row| {
        Ok(Bounds {
            min_lat: row.get(0)?,
            max_lat: row.get(1)?,
            min_lng: row.get(2)?,
            max_lng: row.get(3)?,
        })
    })?
    .collect()
}

/// Whether a regional orthophoto covers this activity's ground. None when
/// the activity has no bounds row or no satellite composite is registered.
pub(crate) fn imagery_sharp(conn: &Connection, id: &str) -> Option<bool> {
    imagery_sharp_over(conn, &[id.to_string()])
}

/// Whether a regional orthophoto covers any ground the activities' bounds
/// rows span together. None when none of them has a bounds row or no
/// satellite composite is registered.
pub(crate) fn imagery_sharp_over(conn: &Connection, ids: &[String]) -> Option<bool> {
    const CHUNK: usize = 500;

    let mut union: Option<crate::basemap::GeoBox> = None;
    for chunk in ids.chunks(CHUNK) {
        let placeholders = crate::persistence::sql::question_marks(chunk.len());
        let sql = format!(
            "SELECT MIN(min_lat), MAX(max_lat), MIN(min_lng), MAX(max_lng) FROM activities
             WHERE id IN ({placeholders}) AND min_lat IS NOT NULL AND max_lat IS NOT NULL
               AND min_lng IS NOT NULL AND max_lng IS NOT NULL"
        );
        let params_vec: Vec<&dyn rusqlite::ToSql> =
            chunk.iter().map(|s| s as &dyn rusqlite::ToSql).collect();
        let found = conn
            .prepare_cached(&sql)
            .ok()?
            .query_row(params_vec.as_slice(), |row| {
                let edge = |i: usize| row.get::<_, Option<f64>>(i);
                Ok(match (edge(0)?, edge(1)?, edge(2)?, edge(3)?) {
                    (Some(south), Some(north), Some(west), Some(east)) => {
                        Some(crate::basemap::GeoBox {
                            west,
                            south,
                            east,
                            north,
                        })
                    }
                    _ => None,
                })
            })
            .ok()?;
        union = match (union, found) {
            (Some(a), Some(b)) => Some(crate::basemap::GeoBox {
                south: a.south.min(b.south),
                north: a.north.max(b.north),
                west: a.west.min(b.west),
                east: a.east.max(b.east),
            }),
            (a, b) => a.or(b),
        };
    }
    crate::basemap::regional_imagery_covers(&union?)
}

/// Whether the library holds this activity.
pub(crate) fn has_activity(conn: &Connection, id: &str) -> SqlResult<bool> {
    conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM activities WHERE id = ?)",
        params![id],
        |row| row.get(0),
    )
}

/// How many activities the library holds, GPS or not: every metrics row.
/// The screen reads report this one.
pub(crate) fn library_count(conn: &Connection) -> SqlResult<u32> {
    conn.query_row("SELECT COUNT(*) FROM activity_metrics", [], |row| {
        row.get(0)
    })
}

/// How many activities the engine's mirrored set holds: those with a GPS
/// row. The activity set exports and the spatial index report this one.
pub(crate) fn activity_count(conn: &Connection) -> SqlResult<u32> {
    conn.query_row("SELECT COUNT(*) FROM activities", [], |row| row.get(0))
}

#[cfg(test)]
const VIEWPORT_SQL: &str = "SELECT id FROM activities
     WHERE min_lat <= ?2 AND max_lat >= ?1 AND min_lng <= ?4 AND max_lng >= ?3";

/// The activities whose stored bounds intersect a window, edges included:
/// the rule the engine's spatial index applies. A window given with its
/// corners swapped is read as the box between them.
#[cfg(test)]
pub(crate) fn activities_in_viewport(conn: &Connection, bounds: &Bounds) -> Vec<String> {
    let (min_lat, max_lat) = ordered(bounds.min_lat, bounds.max_lat);
    let (min_lng, max_lng) = ordered(bounds.min_lng, bounds.max_lng);
    let run = || -> rusqlite::Result<Vec<String>> {
        let mut stmt = conn.prepare_cached(VIEWPORT_SQL)?;
        stmt.query_map(params![min_lat, max_lat, min_lng, max_lng], |row| {
            row.get(0)
        })?
        .collect()
    };
    run().unwrap_or_else(|e| {
        log::warn!("veloqrs: [maps] viewport read failed: {}", e);
        Vec::new()
    })
}

#[cfg(test)]
fn ordered(a: f64, b: f64) -> (f64, f64) {
    if a <= b { (a, b) } else { (b, a) }
}

pub(crate) fn window_is_covered(
    conn: &Connection,
    athlete_id: &str,
    oldest: &str,
    newest: &str,
) -> bool {
    if athlete_id.is_empty() {
        return false;
    }
    let known: i64 = match conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM activity_census WHERE athlete_id = ?)",
        params![athlete_id],
        |row| row.get(0),
    ) {
        Ok(known) => known,
        Err(e) => {
            log::warn!("veloqrs: [census] coverage probe failed: {}", e);
            return false;
        }
    };
    if known == 0 {
        return false;
    }
    let owed: i64 = match conn.query_row(
        &format!(
            "SELECT COUNT(*) FROM activity_census c
             WHERE c.athlete_id = ?1
               AND c.start_date_local IS NOT NULL
               AND date(c.start_date_local) >= date(?2)
               AND date(c.start_date_local) <= date(?3)
               AND ({owed})",
            owed = CENSUS_ROW_OWED.as_str(),
        ),
        params![athlete_id, oldest, newest],
        |row| row.get(0),
    ) {
        Ok(owed) => owed,
        Err(e) => {
            log::warn!("veloqrs: [census] coverage read failed: {}", e);
            return false;
        }
    };
    owed == 0
}

/// The day of the oldest activity the census names for the athlete,
/// `YYYY-MM-DD`, or `None` when it names none.
pub(crate) fn census_oldest_day(conn: &Connection, athlete_id: &str) -> SqlResult<Option<String>> {
    conn.query_row(
        "SELECT MIN(date(start_date_local)) FROM activity_census
         WHERE athlete_id = ?1 AND start_date_local IS NOT NULL",
        params![athlete_id],
        |row| row.get(0),
    )
}

/// How many activities the census names for the athlete from `oldest` to
/// `newest`, both inclusive, that still owe their download, by the owed
/// test `range_coverage` uses.
pub(crate) fn census_owed_count(
    conn: &Connection,
    athlete_id: &str,
    oldest: &str,
    newest: &str,
) -> SqlResult<u32> {
    conn.query_row(
        &format!(
            "SELECT COUNT(*) FROM activity_census c
             WHERE c.athlete_id = ?1
               AND c.start_date_local IS NOT NULL
               AND date(c.start_date_local) >= date(?2)
               AND date(c.start_date_local) <= date(?3)
               AND ({owed})",
            owed = CENSUS_ROW_OWED.as_str(),
        ),
        params![athlete_id, oldest, newest],
        |row| row.get(0),
    )
}

/// Which rows a library's reads count, decided once from the sources the
/// library holds. An intervals.icu athlete names a census. A Garmin-only
/// sign-in, or a connected Garmin source with no athlete, names the Garmin
/// rows, which have no census and are judged by how far the backfill has got.
/// A library with no remote source holds what it stores and owes nothing.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum LibraryKind<'a> {
    Census(&'a str),
    Garmin,
    Held,
}

/// The kind of the library signed in as `athlete_id`, which is empty when no
/// intervals.icu credential is held.
fn library_kind<'a>(conn: &Connection, athlete_id: &'a str) -> LibraryKind<'a> {
    if athlete_id.starts_with(crate::persistence::origin::GARMIN_LIBRARY_PREFIX) {
        return LibraryKind::Garmin;
    }
    if !athlete_id.is_empty() {
        return LibraryKind::Census(athlete_id);
    }
    match crate::persistence::library_sources::is_enabled(
        conn,
        crate::persistence::library_sources::FfiSourceKind::Garmin,
    ) {
        Ok(true) => LibraryKind::Garmin,
        Ok(false) => LibraryKind::Held,
        // A read that failed answers as Garmin, which owes ranges rather than
        // claiming them.
        Err(e) => {
            log::warn!("veloqrs: [library] garmin source read failed: {}", e);
            LibraryKind::Garmin
        }
    }
}

/// The Garmin checkpoint `key` as a day.
fn day_setting(conn: &Connection, key: &str) -> Option<chrono::NaiveDate> {
    crate::net::garmin::pull::checkpoint(conn, key)
        .and_then(|text| chrono::NaiveDate::parse_from_str(&text, "%Y-%m-%d").ok())
}

/// The first day the Garmin backfill has finished, which every ride from
/// there on is stored for.
fn garmin_backfill_reached(conn: &Connection) -> Option<chrono::NaiveDate> {
    day_setting(conn, crate::net::garmin::pull::CURSOR)
}

fn garmin_backfill_done(conn: &Connection) -> bool {
    crate::net::garmin::pull::checkpoint(conn, crate::net::garmin::pull::BACKFILL_DONE).is_some()
}

/// Every stored body, or with `garmin` only those a Garmin source holds, and
/// those with a track.
fn bodies_coverage(conn: &Connection, garmin: bool) -> LibraryCoverage {
    let counted = conn.query_row(
        "SELECT COUNT(*),
                COUNT(*) FILTER (WHERE EXISTS (
                    SELECT 1 FROM gps_tracks t WHERE t.activity_id = b.activity_id))
         FROM activity_bodies b
         WHERE NOT ?1 OR EXISTS (
             SELECT 1 FROM ride_sources g
             WHERE g.activity_id = b.activity_id AND g.kind = 'garmin')",
        params![garmin],
        |row| Ok((row.get::<_, u32>(0)?, row.get::<_, u32>(1)?)),
    );
    match counted {
        Ok((rows, tracks)) => LibraryCoverage {
            upstream: rows,
            fetched: rows,
            tracks_upstream: tracks,
            tracks_stored: tracks,
        },
        Err(e) => {
            log::warn!("veloqrs: [library] library coverage read failed: {}", e);
            LibraryCoverage::default()
        }
    }
}

/// The Garmin rows stored, and those with a track.
pub(crate) fn garmin_library_coverage(conn: &Connection) -> LibraryCoverage {
    bodies_coverage(conn, true)
}

/// Whether the Garmin backfill has listed the local day `from`: it is done, or
/// its cursor has reached back to `from`. The one rule a range and a period
/// are both judged by. Before that the day is owed, whatever is stored in it.
fn garmin_reaches_day(conn: &Connection, from: chrono::NaiveDate) -> bool {
    garmin_backfill_done(conn) || garmin_backfill_reached(conn).is_some_and(|cursor| from >= cursor)
}

/// A range of a Garmin library is judged only where the backfill has
/// listed: from its cursor on, or anywhere once it has passed the oldest
/// ride. Before that the range is owed, whatever is stored in it.
fn garmin_range_coverage(conn: &Connection, oldest: &str, newest: &str) -> RangeCoverage {
    let Ok(from) = chrono::NaiveDate::parse_from_str(oldest, "%Y-%m-%d") else {
        return RangeCoverage::NotFetched;
    };
    if !garmin_reaches_day(conn, from) {
        return RangeCoverage::NotFetched;
    }
    let inside: SqlResult<i64> = conn.query_row(
        "SELECT COUNT(*) FROM activity_bodies b
         WHERE EXISTS (SELECT 1 FROM ride_sources g
                       WHERE g.activity_id = b.activity_id AND g.kind = 'garmin')
           AND date(b.date, 'unixepoch') BETWEEN date(?1) AND date(?2)",
        params![oldest, newest],
        |row| row.get(0),
    );
    match inside {
        Ok(0) => RangeCoverage::Empty,
        Ok(_) => RangeCoverage::Loaded,
        Err(e) => {
            log::warn!("veloqrs: [garmin] range coverage read failed: {}", e);
            RangeCoverage::NotFetched
        }
    }
}

/// A range of a library with no remote source. Nothing is owed, so the range
/// is loaded where a stored body sits in it and empty where the library holds
/// bodies but none there. A library holding nothing at all has not been pulled
/// from anywhere, so the range stays not fetched.
fn held_range_coverage(conn: &Connection, oldest: &str, newest: &str) -> RangeCoverage {
    let is_day = |day: &str| chrono::NaiveDate::parse_from_str(day, "%Y-%m-%d").is_ok();
    if !is_day(oldest) || !is_day(newest) {
        return RangeCoverage::NotFetched;
    }
    let counted: SqlResult<(i64, i64)> = conn.query_row(
        "SELECT COUNT(*) FILTER (WHERE date(b.date, 'unixepoch') BETWEEN date(?1) AND date(?2)),
                COUNT(*)
         FROM activity_bodies b",
        params![oldest, newest],
        |row| Ok((row.get(0)?, row.get(1)?)),
    );
    match counted {
        Ok((inside, stored)) => held_answer(stored > 0, inside > 0),
        Err(e) => {
            log::warn!("veloqrs: [library] range coverage read failed: {}", e);
            RangeCoverage::NotFetched
        }
    }
}

/// What a library with no remote source answers for a range: nothing is owed,
/// so an empty range is empty and only a library holding no bodies at all is
/// not fetched.
fn held_answer(holds_any: bool, holds_inside: bool) -> RangeCoverage {
    match (holds_any, holds_inside) {
        (false, _) => RangeCoverage::NotFetched,
        (true, false) => RangeCoverage::Empty,
        (true, true) => RangeCoverage::Loaded,
    }
}

/// [`held_range_coverage`] over a period bounded to the second, both ends
/// inclusive, in the local wall time the bodies keep.
fn held_period_coverage(conn: &Connection, start: i64, end: i64) -> RangeCoverage {
    let counted: SqlResult<(bool, bool)> = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM activity_bodies b WHERE b.date BETWEEN ?1 AND ?2),
                EXISTS(SELECT 1 FROM activity_bodies)",
        params![start, end],
        |row| Ok((row.get(0)?, row.get(1)?)),
    );
    match counted {
        Ok((inside, stored)) => held_answer(stored, inside),
        Err(e) => {
            log::warn!("veloqrs: [library] period coverage read failed: {}", e);
            RangeCoverage::NotFetched
        }
    }
}

pub(crate) fn range_coverage(
    conn: &Connection,
    athlete_id: &str,
    oldest: &str,
    newest: &str,
) -> RangeCoverage {
    let athlete_id = match library_kind(conn, athlete_id) {
        LibraryKind::Census(athlete_id) => athlete_id,
        LibraryKind::Garmin => return garmin_range_coverage(conn, oldest, newest),
        LibraryKind::Held => return held_range_coverage(conn, oldest, newest),
    };
    let counted: SqlResult<(i64, i64)> = conn.query_row(
        &format!(
            "SELECT COUNT(*), COUNT(*) FILTER (WHERE {owed})
             FROM activity_census c
             WHERE c.athlete_id = ?1
               AND c.start_date_local IS NOT NULL
               AND date(c.start_date_local) >= date(?2)
               AND date(c.start_date_local) <= date(?3)",
            owed = CENSUS_ROW_OWED.as_str(),
        ),
        params![athlete_id, oldest, newest],
        |row| Ok((row.get(0)?, row.get(1)?)),
    );
    census_coverage(conn, athlete_id, counted)
}

/// The coverage of a range from the census rows inside it and the owed
/// among them, which every range reader counts over its own bounds.
fn census_coverage(
    conn: &Connection,
    athlete_id: &str,
    counted: SqlResult<(i64, i64)>,
) -> RangeCoverage {
    let (inside, owed) = match counted {
        Ok(counted) => counted,
        Err(e) => {
            log::warn!("veloqrs: [census] range coverage read failed: {}", e);
            return RangeCoverage::NotFetched;
        }
    };
    if owed > 0 {
        return RangeCoverage::NotFetched;
    }
    if inside > 0 {
        return RangeCoverage::Loaded;
    }
    // Nothing inside the range. Whether that is an empty range or an
    // unpulled census is the whole question, and only the table as a whole
    // answers it.
    let known: i64 = match conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM activity_census WHERE athlete_id = ?)",
        params![athlete_id],
        |row| row.get(0),
    ) {
        Ok(known) => known,
        Err(e) => {
            log::warn!("veloqrs: [census] range probe failed: {}", e);
            return RangeCoverage::NotFetched;
        }
    };
    if known == 0 {
        RangeCoverage::NotFetched
    } else {
        RangeCoverage::Empty
    }
}

/// The oldest date the athlete has asked the device to hold, as `YYYY-MM-DD`.
///
/// The earlier of the default window and what is stored for this athlete.
/// With no athlete it is the default window.
/// With nothing stored, an install upgrading from before the window was
/// recorded reads it off the oldest activity it holds, leaving out the ones
/// kept only because a section or record names them.
pub(crate) fn activity_window_oldest(conn: &Connection, athlete_id: &str) -> String {
    activity_window_oldest_on(conn, athlete_id, chrono::Local::now().date_naive())
}

/// [`activity_window_oldest`] with the default window measured back from
/// `today`, for a read that is told the day it answers for.
pub(crate) fn activity_window_oldest_on(
    conn: &Connection,
    athlete_id: &str,
    today: chrono::NaiveDate,
) -> String {
    let default = (today - chrono::Duration::days(crate::net::sync::ACTIVITY_DAYS)).to_string();
    let athlete_id = match library_kind(conn, athlete_id) {
        LibraryKind::Census(athlete_id) => athlete_id,
        LibraryKind::Garmin => {
            return match garmin_backfill_reached(conn) {
                Some(reached) if reached.to_string() < default => reached.to_string(),
                _ => default,
            };
        }
        LibraryKind::Held => return default,
    };
    let stored: Option<String> = conn
        .query_row(
            "SELECT value FROM settings WHERE key = ?1",
            params![super::activity_window_key(athlete_id)],
            |row| row.get(0),
        )
        .optional()
        .ok()
        .flatten();
    let held = stored.or_else(|| {
        conn.query_row(
            &format!(
                "SELECT date(MIN(date), 'unixepoch')
                 FROM (SELECT activity_id AS id, date FROM activity_bodies)
                 WHERE {}",
                super::REFERENCE_ACTIVITY_EXCLUSION
            ),
            [],
            |row| row.get::<_, Option<String>>(0),
        )
        .ok()
        .flatten()
    });
    match held {
        Some(held) if held < default => held,
        _ => default,
    }
}

/// Whether the account holds activities this device has not stored, so a
/// record judged over the stored ones may not be the athlete's record.
///
/// Read off the census with no window, unlike [`library_coverage`], which
/// counts only the window the athlete asked for.
pub(crate) fn history_not_stored(conn: &Connection) -> bool {
    conn.query_row(
        &format!(
            "SELECT EXISTS(SELECT 1 FROM activity_census c WHERE {owed})",
            owed = CENSUS_ROW_OWED.as_str()
        ),
        [],
        |row| row.get(0),
    )
    .unwrap_or_else(|e| {
        log::warn!("veloqrs: [census] history probe failed: {}", e);
        false
    })
}

pub(crate) fn library_coverage(conn: &Connection, athlete_id: &str) -> LibraryCoverage {
    let athlete_id = match library_kind(conn, athlete_id) {
        LibraryKind::Census(athlete_id) => athlete_id,
        LibraryKind::Garmin => return garmin_library_coverage(conn),
        LibraryKind::Held => return bodies_coverage(conn, false),
    };
    let window_oldest = activity_window_oldest(conn, athlete_id);
    let counted: SqlResult<LibraryCoverage> = conn.query_row(
        &format!(
            "SELECT COUNT(*),
                    COUNT(*) FILTER (WHERE NOT ({owed})),
                    COUNT(*) FILTER (WHERE c.has_latlng = 1 AND NOT ({refused})),
                    COUNT(*) FILTER (WHERE c.has_latlng = 1 AND NOT ({refused})
                                       AND {stored})
             FROM activity_census c
             WHERE c.athlete_id = ?1
               AND c.start_date_local IS NOT NULL
               AND date(c.start_date_local) >= date(?2)",
            owed = CENSUS_ROW_OWED.as_str(),
            refused = CENSUS_TRACK_SETTLED_OUT.as_str(),
            stored = CENSUS_TRACK_STORED,
        ),
        params![athlete_id, window_oldest],
        |row| {
            Ok(LibraryCoverage {
                upstream: row.get(0)?,
                fetched: row.get(1)?,
                tracks_upstream: row.get(2)?,
                tracks_stored: row.get(3)?,
            })
        },
    );
    match counted {
        Ok(counted) => counted,
        Err(e) => {
            log::warn!("veloqrs: [census] library coverage read failed: {}", e);
            LibraryCoverage::default()
        }
    }
}

/// The tracks a GPS pass still owes inside a day range, newest first: the
/// census says the activity has one upstream, its body is stored, the
/// device holds no track for it and the engine has not given up on it.
/// The sport is the body's own `type`, then the metrics row's, then
/// [`crate::sport::UNKNOWN`]. The start is the local wall-clock time read
/// as UTC, as the stored dates are.
pub(crate) fn gps_fetch_candidates(
    conn: &Connection,
    athlete_id: &str,
    oldest: &str,
    newest: &str,
) -> Vec<crate::ffi::ActivitySportMapping> {
    if athlete_id.is_empty() {
        return Vec::new();
    }
    let read = || -> SqlResult<Vec<crate::ffi::ActivitySportMapping>> {
        let mut stmt = conn.prepare(&format!(
            concat!(
                "SELECT c.intervals_id,
                    COALESCE(NULLIF(json_extract(b.raw, '$.type'), ''),
                             NULLIF(m.sport_type, ''),
                             {unknown}),
                    CAST(strftime('%s', c.start_date_local) AS REAL)
             FROM activity_census c
             JOIN activity_bodies b
               ON b.rowid = (SELECT b2.rowid FROM activity_bodies b2
                             WHERE b2.activity_id = c.intervals_id
                                OR b2.activity_id = ",
                crate::persistence::ride_sources::intervals_holder_sql!("c.intervals_id"),
                "
                             LIMIT 1)
             LEFT JOIN activity_metrics m ON m.activity_id = b.activity_id
             WHERE c.athlete_id = ?1
               AND c.has_latlng = 1
               AND NOT ({settled_out})
               AND NOT {stored}
               AND c.start_date_local IS NOT NULL
               AND date(c.start_date_local) BETWEEN date(?2) AND date(?3)
             ORDER BY c.start_date_local DESC, c.intervals_id"
            ),
            settled_out = CENSUS_TRACK_SETTLED_OUT.as_str(),
            stored = CENSUS_TRACK_STORED,
            unknown = crate::sport::sql_list(&[crate::sport::UNKNOWN]),
        ))?;
        stmt.query_map(params![athlete_id, oldest, newest], |row| {
            Ok(crate::ffi::ActivitySportMapping {
                activity_id: row.get(0)?,
                sport_type: row.get(1)?,
                start_date: row.get(2)?,
            })
        })?
        .collect()
    };
    read().unwrap_or_else(|e| {
        log::warn!("veloqrs: [census] gps fetch candidate read failed: {}", e);
        Vec::new()
    })
}

/// The census ids whose track was refused for good at the version the
/// census still names.
pub(crate) fn refused_track_ids(conn: &Connection, athlete_id: &str) -> Vec<String> {
    let read = || -> SqlResult<Vec<String>> {
        let mut stmt = conn.prepare(&format!(
            "SELECT c.intervals_id FROM activity_census c
             WHERE c.athlete_id = ?1 AND ({refused})",
            refused = super::CENSUS_TRACK_REFUSED,
        ))?;
        stmt.query_map(params![athlete_id], |row| row.get(0))?
            .collect()
    };
    read().unwrap_or_else(|e| {
        log::warn!("veloqrs: [census] refused track read failed: {}", e);
        Vec::new()
    })
}

/// The census ids whose track failed the limit of settled runs at the
/// version the census still names.
pub(crate) fn unavailable_track_ids(conn: &Connection, athlete_id: &str) -> Vec<String> {
    let read = || -> SqlResult<Vec<String>> {
        let mut stmt = conn.prepare(&format!(
            "SELECT c.intervals_id FROM activity_census c
             WHERE c.athlete_id = ?1 AND ({unavailable})",
            unavailable = CENSUS_TRACK_UNAVAILABLE.as_str(),
        ))?;
        stmt.query_map(params![athlete_id], |row| row.get(0))?
            .collect()
    };
    read().unwrap_or_else(|e| {
        log::warn!("veloqrs: [census] unavailable track read failed: {}", e);
        Vec::new()
    })
}

/// The tracks the engine has given up on for an athlete, newest first,
/// each with the name its stored body carries. A refused track is a final
/// answer about the activity and is not listed.
pub(crate) fn given_up_tracks(conn: &Connection, athlete_id: &str) -> crate::FfiGivenUpTracks {
    if athlete_id.is_empty() {
        return crate::FfiGivenUpTracks::default();
    }
    let read = || -> SqlResult<Vec<crate::FfiGivenUpTrack>> {
        let mut stmt = conn.prepare(&format!(
            concat!(
                "SELECT c.intervals_id,
                    COALESCE((SELECT json_extract(b.raw, '$.name')
                              FROM activity_bodies b
                              WHERE (b.activity_id = c.intervals_id
                                     OR b.activity_id = ",
                crate::persistence::ride_sources::intervals_holder_sql!("c.intervals_id"),
                ")
                                AND json_valid(b.raw)
                              LIMIT 1), ''),
                    COALESCE(c.start_date_local, '')
             FROM activity_census c
             WHERE c.athlete_id = ?1 AND ({unavailable}) AND NOT ({refused})
             ORDER BY c.start_date_local DESC, c.intervals_id"
            ),
            unavailable = CENSUS_TRACK_UNAVAILABLE.as_str(),
            refused = super::CENSUS_TRACK_REFUSED,
        ))?;
        stmt.query_map(params![athlete_id], |row| {
            Ok(crate::FfiGivenUpTrack {
                activity_id: row.get(0)?,
                name: row.get(1)?,
                start_date_local: row.get(2)?,
            })
        })?
        .collect()
    };
    crate::FfiGivenUpTracks {
        tracks: read().unwrap_or_else(|e| {
            log::warn!("veloqrs: [census] given-up track read failed: {}", e);
            Vec::new()
        }),
    }
}

/// The sport an activity was recorded as, wherever it is stored: the
/// metrics row, else the track's, else the stored body's type. An activity
/// with no GPS has no `activities` row, and one stored only as a body has
/// no metrics row.
pub(crate) fn activity_sport(conn: &Connection, activity_id: &str) -> Option<String> {
    conn.query_row(
        "SELECT COALESCE(
             (SELECT sport_type FROM activity_metrics WHERE activity_id = ?1),
             (SELECT sport_type FROM activities WHERE id = ?1),
             (SELECT json_extract(raw, '$.type') FROM activity_bodies
              WHERE activity_id = ?1 AND json_valid(raw)))",
        params![activity_id],
        |row| row.get::<_, Option<String>>(0),
    )
    .ok()
    .flatten()
}

/// One activity's stored body typed as the detail screen reads it, or
/// `None` when nothing is stored under `activity_id` or the body is not
/// a JSON object. A read that fails is an error: answered as `None`, the
/// screen would wait for a download of a body that is already stored.
pub(crate) fn activity_record(
    conn: &Connection,
    activity_id: &str,
) -> SqlResult<Option<crate::FfiActivityRecord>> {
    Ok(match activity_read(conn, activity_id)? {
        crate::FfiActivityRead::Held { record } => Some(record),
        _ => None,
    })
}

/// What the detail screen finds under `activity_id`: the record, or why
/// there is none.
pub(crate) fn activity_read(
    conn: &Connection,
    activity_id: &str,
) -> SqlResult<crate::FfiActivityRead> {
    let read = |key: &str| -> SqlResult<Option<crate::FfiActivityRecord>> {
        Ok(activity_body(conn, key)?.and_then(|raw| super::activity_record(key, &raw)))
    };
    if let Some(record) = read(activity_id)? {
        return Ok(crate::FfiActivityRead::Held { record });
    }
    let key = crate::persistence::ride_sources::stored_key(conn, activity_id)?;
    if key != activity_id {
        if let Some(record) = read(&key)? {
            return Ok(crate::FfiActivityRead::Held { record });
        }
    }
    if let Some(gone) = removal_of(conn, activity_id)? {
        return Ok(crate::FfiActivityRead::Removed { gone });
    }
    if let Some(gone) = lost_details_of(conn, &key)? {
        return Ok(crate::FfiActivityRead::DetailsLost { gone });
    }
    Ok(crate::FfiActivityRead::NotHeld)
}

/// The newest removal of `id`: its history row, which carries what the
/// activity was and why it went, else the bare tombstone of a removal from
/// before the history, which gives a day and no reason.
fn removal_of(conn: &Connection, id: &str) -> SqlResult<Option<crate::FfiActivityGone>> {
    let row: Option<(Option<i64>, Option<String>)> = conn
        .prepare_cached(
            "SELECT CAST(strftime('%s', at) AS INTEGER), details FROM activity_history
             WHERE activity_id = ?1 AND event = 'removed'
             ORDER BY id DESC LIMIT 1",
        )?
        .query_row(params![id], |row| Ok((row.get(0)?, row.get(1)?)))
        .optional()?;
    if let Some((at, details)) = row {
        let details: serde_json::Value = details
            .and_then(|text| serde_json::from_str(&text).ok())
            .unwrap_or_default();
        let text = |key: &str| {
            details
                .get(key)
                .and_then(|v| v.as_str())
                .map(str::to_string)
        };
        return Ok(Some(crate::FfiActivityGone {
            name: text("name"),
            sport_type: text("sport"),
            start_day: text("start").map(|start| start.chars().take(10).collect()),
            distance: details.get("distance").and_then(|v| v.as_f64()),
            at: at.map(|at: i64| at as f64),
            cause: text("cause"),
        }));
    }
    let at: Option<i64> = conn
        .prepare_cached("SELECT removed_at FROM removed_rides WHERE activity_id = ?1")?
        .query_row(params![id], |row| row.get(0))
        .optional()?;
    Ok(at.map(|at| crate::FfiActivityGone {
        name: None,
        sport_type: None,
        start_day: None,
        distance: None,
        at: Some(at as f64),
        cause: None,
    }))
}

/// The stored body of `key` failed its check and nothing could rebuild it, so
/// the repair marked it lost. A repair still owed is not this: it may yet
/// succeed, and the screen keeps waiting.
fn lost_details_of(conn: &Connection, key: &str) -> SqlResult<Option<crate::FfiActivityGone>> {
    use crate::persistence::part_repairs::{Part, unreadable_parts};
    if !unreadable_parts(conn, key)?.contains(&Part::Body) {
        return Ok(None);
    }
    let at: Option<i64> = conn
        .prepare_cached(
            "SELECT lost_at FROM stored_part_repairs WHERE activity_id = ?1 AND part = ?2",
        )?
        .query_row(params![key, Part::Body.token()], |row| row.get(0))
        .optional()?
        .flatten();
    let held: Option<(String, String, i64, f64)> = conn
        .prepare_cached(
            "SELECT name, sport_type, date, distance FROM activity_metrics
             WHERE activity_id = ?1",
        )?
        .query_row(params![key], |row| {
            Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?))
        })
        .optional()?;
    let (name, sport_type, start_day, distance) = match held {
        Some((name, sport, date, distance)) => (
            Some(name).filter(|n| !n.is_empty()),
            Some(sport).filter(|s| !s.is_empty()),
            chrono::DateTime::from_timestamp(date, 0).map(|t| t.format("%Y-%m-%d").to_string()),
            Some(distance).filter(|d| d.is_finite()),
        ),
        None => (None, None, None, None),
    };
    Ok(Some(crate::FfiActivityGone {
        name,
        sport_type,
        start_day,
        distance,
        at: at.map(|at| at as f64),
        cause: None,
    }))
}

/// The activities either side of one in the feed's own order, which is
/// newest first with a tie on the date broken by the key, largest first.
/// Both are `None` for a key the library does not hold.
pub(crate) fn activity_neighbours(
    conn: &Connection,
    activity_id: &str,
) -> SqlResult<ActivityNeighbours> {
    let date_of = |key: &str| -> SqlResult<Option<i64>> {
        conn.query_row(
            "SELECT date FROM activity_bodies WHERE activity_id = ?1",
            params![key],
            |row| row.get(0),
        )
        .optional()
    };
    let mut activity_id = activity_id.to_string();
    let mut held = date_of(&activity_id)?;
    if held.is_none() {
        let key = crate::persistence::ride_sources::stored_key(conn, &activity_id)?;
        if key != activity_id {
            held = date_of(&key)?;
            activity_id = key;
        }
    }
    let activity_id = activity_id.as_str();
    let Some(date) = held else {
        return Ok(ActivityNeighbours::default());
    };
    let beyond = |comparison: &str, direction: &str| -> SqlResult<Option<String>> {
        conn.prepare_cached(&format!(
            "SELECT activity_id FROM activity_bodies
             WHERE (date, activity_id) {comparison} (?1, ?2)
             ORDER BY date {direction}, activity_id {direction}
             LIMIT 1"
        ))?
        .query_row(params![date, activity_id], |row| row.get(0))
        .optional()
    };
    Ok(ActivityNeighbours {
        newer: beyond(">", "ASC")?,
        older: beyond("<", "DESC")?,
    })
}

/// The stored body under `activity_id`, `None` when there is none and an
/// error when the read itself fails.
pub(crate) fn activity_body(conn: &Connection, activity_id: &str) -> SqlResult<Option<String>> {
    crate::persistence::body_check::read(conn, activity_id)
}

pub(crate) fn activity_bodies(
    conn: &Connection,
    oldest_ts: i64,
    newest_ts: i64,
) -> rusqlite::Result<Vec<String>> {
    let mut stmt = conn.prepare(
        "SELECT activity_id, raw, raw_crc FROM activity_bodies
         WHERE date >= ? AND date <= ?
         ORDER BY date DESC",
    )?;
    let rows: Vec<(String, String, Option<i64>)> = stmt
        .query_map(params![oldest_ts, newest_ts], |row| {
            Ok((row.get(0)?, row.get(1)?, row.get(2)?))
        })?
        .collect::<rusqlite::Result<_>>()?;
    Ok(rows
        .into_iter()
        .filter_map(|(id, raw, crc)| crate::persistence::body_check::accept(conn, &id, raw, crc))
        .collect())
}

/// The stored key that claims the intervals.icu id `intervals_id`. None when
/// no row claims it, and the caller then uses the id as the key.
pub(crate) fn claiming_key(conn: &Connection, intervals_id: &str) -> Option<String> {
    crate::persistence::ride_sources::intervals_holder(conn, intervals_id)
        .ok()
        .flatten()
}

/// The intervals.icu id `ride_sources` holds for an activity, whichever table
/// holds its row. None for one the server has never named.
pub(crate) fn stored_intervals_id(conn: &Connection, activity_id: &str) -> Option<String> {
    crate::persistence::ride_sources::named_upstream(conn, activity_id)
}

/// The feed's read: the bodies matched and paged, each typed as the card
/// draws it. A body that will not parse is left off the
/// page and still counts, so the offsets of the pages after it hold.
pub(crate) fn feed_card_page(
    conn: &Connection,
    query: &crate::FfiActivityBodiesQuery,
) -> rusqlite::Result<crate::FfiFeedCardsPage> {
    let key_held = crate::net::garmin_key::GARMIN_KEY.client().is_some();
    feed_card_page_with_key(conn, query, key_held)
}

/// [`feed_card_page`] with the Garmin key's presence given, which a stub's
/// card reads to choose between an update and a pointer to the connector.
pub(crate) fn feed_card_page_with_key(
    conn: &Connection,
    query: &crate::FfiActivityBodiesQuery,
    key_held: bool,
) -> rusqlite::Result<crate::FfiFeedCardsPage> {
    let mut cards = Vec::new();
    let (matched_count, has_more) = page_bodies(conn, query, |raw, key, web_id| {
        match super::feed_card(
            || crate::persistence::ride_sources::garmin_id_of(conn, &key),
            &key,
            web_id,
            &raw,
            key_held,
            crate::persistence::ride_parts::origin_of(
                conn,
                &key,
                crate::persistence::ride_parts::Part::Figures,
            )
            .unwrap_or_default(),
        ) {
            Some(mut card) => {
                card.source = crate::persistence::ride_sources::label_of(
                    &crate::persistence::ride_sources::holders_of(conn, &key).unwrap_or_default(),
                );
                card.sync_failure =
                    crate::persistence::activity_sync_failures::of(conn, &key).unwrap_or_default();
                card.heatmap_hidden = crate::persistence::tiles::is_heatmap_hidden(conn, &key);
                card.labels =
                    crate::persistence::activity_labels::of(conn, &key).unwrap_or_default();
                card.imagery_sharp = imagery_sharp(conn, &key);
                card.terrain_pose = stored_pose(
                    conn,
                    &key,
                    crate::persistence::terrain_pose::WindowClass::Sheet,
                );
                card.terrain_pose_panel = stored_pose(
                    conn,
                    &key,
                    crate::persistence::terrain_pose::WindowClass::Panel,
                );
                cards.push(card);
            }
            None => log::warn!("veloqrs: [feed] stored body for {} skipped", key),
        }
    })?;
    Ok(crate::FfiFeedCardsPage {
        cards,
        matched_count,
        has_more,
    })
}

/// The set a totals read answers over.
pub(crate) enum TotalsOf<'a> {
    /// Every activity the feed's filter matches.
    Match(&'a crate::FfiActivityBodiesQuery),
    /// The activities under these row keys.
    Ids(&'a [String]),
}

/// The figures of one activity a totals read sums.
struct RowFigures {
    distance: Option<f64>,
    moving_time: Option<f64>,
    elapsed_time: Option<f64>,
    climb: Option<f64>,
    load: Option<f64>,
    calories: Option<f64>,
}

fn add_figures(totals: &mut crate::FfiFeedTotals, figures: &RowFigures) {
    let add = |sum: &mut crate::FfiFeedSum, value: Option<f64>| {
        if let Some(value) = value {
            sum.sum += value;
            sum.rows += 1;
        }
    };
    totals.count += 1;
    add(&mut totals.distance, figures.distance);
    add(&mut totals.moving_time, figures.moving_time);
    add(&mut totals.elapsed_time, figures.elapsed_time);
    add(&mut totals.climb, figures.climb);
    add(&mut totals.load, figures.load);
    add(&mut totals.calories, figures.calories);
}

/// Visit every activity a totals read covers, with its figures and
/// labels. The set goes through the one
/// [`Matcher`](crate::persistence::feed_match::Matcher) the page uses.
fn scan_totals(
    conn: &Connection,
    of: TotalsOf<'_>,
    with_labels: bool,
    mut visit: impl FnMut(&crate::persistence::feed_match::Facts, &RowFigures),
) -> rusqlite::Result<()> {
    use crate::FfiFeedFigure as Figure;
    use crate::persistence::feed_match::{FACT_PREFIX, Facts, Matcher, OWN_COLUMNS_AT};
    let open = crate::FfiActivityBodiesQuery {
        oldest_ts: None,
        newest_ts: None,
        needle: String::new(),
        sport_families: Vec::new(),
        offset: 0,
        limit: None,
        min_distance: None,
        max_distance: None,
        min_moving_time: None,
        max_moving_time: None,
        sort: None,
        filters: Default::default(),
    };
    let (query, ids) = match of {
        TotalsOf::Match(query) => (query, None),
        TotalsOf::Ids([]) => return Ok(()),
        TotalsOf::Ids(ids) => (&open, Some(ids)),
    };
    let matcher = if with_labels {
        Matcher::for_label_totals(query)
    } else {
        Matcher::for_figures(query)
    };
    let by_id = ids.map_or_else(String::new, |ids| {
        format!(
            " AND b.activity_id IN ({})",
            crate::persistence::sql::question_marks(ids.len())
        )
    });
    let mut stmt = conn.prepare(&format!(
        "SELECT {FACT_PREFIX}, {columns},
                CASE WHEN json_valid(b.raw) THEN json_extract(b.raw, '$.distance') END,
                CASE WHEN json_valid(b.raw) THEN json_extract(b.raw, '$.moving_time') END
         FROM activity_bodies b
         LEFT JOIN activity_metrics m ON m.activity_id = b.activity_id
         WHERE b.date >= ? AND b.date <= ?{by_id}",
        columns = matcher.columns(),
    ))?;
    let mut args: Vec<rusqlite::types::Value> = vec![
        query
            .oldest_ts
            .map_or(i64::MIN, crate::ffi_types::int_from_wire)
            .into(),
        query
            .newest_ts
            .map_or(i64::MAX, crate::ffi_types::int_from_wire)
            .into(),
    ];
    args.extend(ids.into_iter().flatten().map(|id| id.clone().into()));
    let mut rows = stmt.query(rusqlite::params_from_iter(args))?;
    while let Some(row) = rows.next()? {
        let Some(facts) = Facts::read(row)? else {
            continue;
        };
        if !matcher.admits(&facts, true) {
            continue;
        }
        // The body's own figures, as the card reads them: the metrics row
        // keeps a missing distance as zero.
        let figures = RowFigures {
            distance: row.get::<_, Option<f64>>(OWN_COLUMNS_AT)?,
            moving_time: row.get::<_, Option<f64>>(OWN_COLUMNS_AT + 1)?,
            elapsed_time: facts.figure(Figure::ElapsedTime),
            climb: facts.stored_climb(),
            load: facts.figure(Figure::Load),
            calories: facts.figure(Figure::Calories),
        };
        visit(&facts, &figures);
    }
    Ok(())
}

/// The totals of a set of activities: the count, and for each figure the
/// sum and how many rows carried it. A set named by a filter goes through
/// the one [`Matcher`](crate::persistence::feed_match::Matcher) the page
/// uses, so a total and its list agree; a set named by ids is the rows
/// under those keys, the filter not applied.
pub(crate) fn feed_totals(
    conn: &Connection,
    of: TotalsOf<'_>,
) -> rusqlite::Result<crate::FfiFeedTotals> {
    let mut totals = crate::FfiFeedTotals::default();
    scan_totals(conn, of, false, |_, figures| {
        add_figures(&mut totals, figures);
    })?;
    Ok(totals)
}

/// The totals of what a filter matches, one group per label the matched
/// activities carry and one for those with none. An activity with two
/// labels is in both groups; `total` counts it once. Groups run most
/// activities first, then by label.
pub(crate) fn feed_label_totals(
    conn: &Connection,
    query: &crate::FfiActivityBodiesQuery,
) -> rusqlite::Result<crate::FfiFeedLabelTotals> {
    use std::collections::HashMap;
    let mut answer = crate::FfiFeedLabelTotals::default();
    let mut groups: HashMap<String, crate::FfiFeedLabelTotal> = HashMap::new();
    scan_totals(conn, TotalsOf::Match(query), true, |facts, figures| {
        add_figures(&mut answer.total, figures);
        if facts.labels().is_empty() {
            add_figures(&mut answer.unlabelled, figures);
        }
        for label in facts.labels() {
            let group = groups
                .entry(crate::persistence::activity_labels::key_of(label))
                .or_insert_with(|| crate::FfiFeedLabelTotal {
                    label: label.clone(),
                    totals: crate::FfiFeedTotals::default(),
                });
            add_figures(&mut group.totals, figures);
        }
    })?;
    let mut ordered: Vec<(String, crate::FfiFeedLabelTotal)> = groups.into_iter().collect();
    ordered.sort_by(|(a_key, a), (b_key, b)| {
        b.totals
            .count
            .cmp(&a.totals.count)
            .then_with(|| a_key.cmp(b_key))
    });
    answer.labels = ordered.into_iter().map(|(_, group)| group).collect();
    Ok(answer)
}

/// How many stored bodies each sport family holds in the query's window
/// under every narrowing but the family filter, so a chip shows what
/// turning it on would list. Families with no body are absent. It matches
/// through the same [`Matcher`](crate::persistence::feed_match::Matcher)
/// the page does.
pub(crate) fn family_counts(
    conn: &Connection,
    query: &crate::FfiActivityBodiesQuery,
) -> rusqlite::Result<Vec<(crate::FfiSportFamily, u32)>> {
    let matcher = crate::persistence::feed_match::Matcher::new(query);
    let mut stmt = conn.prepare_cached(&format!(
        "SELECT {prefix}, {columns}
         FROM activity_bodies b
         LEFT JOIN activity_metrics m ON m.activity_id = b.activity_id
         WHERE b.date >= ?1 AND b.date <= ?2",
        prefix = crate::persistence::feed_match::FACT_PREFIX,
        columns = matcher.columns(),
    ))?;
    let mut rows = stmt.query(params![
        query
            .oldest_ts
            .map_or(i64::MIN, crate::ffi_types::int_from_wire),
        query
            .newest_ts
            .map_or(i64::MAX, crate::ffi_types::int_from_wire)
    ])?;
    let mut counts = [0u32; crate::FfiSportFamily::ALL.len()];
    while let Some(row) = rows.next()? {
        let Some(facts) = crate::persistence::feed_match::Facts::read(row)? else {
            continue;
        };
        if !matcher.admits(&facts, false) {
            continue;
        }
        let family = crate::FfiSportFamily::of(facts.sport());
        if let Some(at) = crate::FfiSportFamily::ALL.iter().position(|f| *f == family) {
            counts[at] += 1;
        }
    }
    Ok(crate::FfiSportFamily::ALL
        .into_iter()
        .zip(counts)
        .filter(|(_, count)| *count > 0)
        .collect())
}

/// The `ORDER BY` terms of the feed read. The Name order is not here: it
/// folds accents, which SQL cannot, so [`page_bodies`] orders it after the
/// match. The sorted value is the metrics
/// column, with the stored body read where the metrics row is missing, so
/// a row keeps its place (the climb is the matcher's rule over the body); a row with no value comes last in either
/// direction. Ties fall back to newest first.
fn order_clause(sort: Option<crate::FfiFeedSort>) -> String {
    use crate::FfiFeedSortKey as Key;
    let body = |field: &str| {
        format!("CASE WHEN json_valid(b.raw) THEN json_extract(b.raw, '$.{field}') END")
    };
    let Some(sort) = sort else {
        return "b.date DESC, b.activity_id DESC".into();
    };
    let direction = if sort.descending { "DESC" } else { "ASC" };
    let value = match sort.key {
        Key::Date => return format!("b.date {direction}, b.activity_id {direction}"),
        Key::Distance => format!("COALESCE(m.distance, {})", body("distance")),
        Key::MovingTime => format!("COALESCE(m.moving_time, {})", body("moving_time")),
        Key::ElevationGain => crate::persistence::feed_match::climb_sql("b.raw"),
        Key::TrainingLoad => {
            format!("COALESCE(m.training_load, {})", body("icu_training_load"))
        }
        Key::Name => return "b.date DESC, b.activity_id DESC".into(),
        Key::AverageHeartRate => body("average_heartrate"),
        Key::MaxHeartRate => body("max_heartrate"),
        Key::AveragePower => body("icu_average_watts"),
        Key::MaxPower => format!(
            "COALESCE({}, {})",
            body("icu_pm_p_max"),
            body("device_max_power")
        ),
        Key::NormalisedPower => body("icu_weighted_avg_watts"),
        Key::Intensity => body("icu_intensity"),
        Key::AverageSpeed => crate::persistence::feed_match::shown_average_speed_sql(
            "b.raw",
            &format!("COALESCE(m.distance, {})", body("distance")),
            &format!("COALESCE(m.moving_time, {})", body("moving_time")),
        ),
        Key::MaxSpeed => body("max_speed"),
        Key::Cadence => crate::sport::cadence_per_minute_sql(
            &body("average_cadence"),
            "COALESCE(m.sport_type, CASE WHEN json_valid(b.raw) THEN json_extract(b.raw, '$.type') END)",
        ),
        Key::Calories => body("calories"),
        Key::Temperature => format!(
            "COALESCE({}, {})",
            body("average_weather_temp"),
            body("average_temp")
        ),
        Key::ElapsedTime => body("elapsed_time"),
        Key::Effort => body("icu_rpe"),
        Key::Feel => body("feel"),
    };
    format!("({value}) IS NULL, {value} {direction}, b.date DESC, b.activity_id DESC")
}

/// The bodies in a window, newest first, narrowed by a search and a sport
/// chip, then paged. The match runs over the whole window before the page
/// is taken, and the count is of every match. `take` receives each body
/// on the page with its row key and web link id. Answers the count and
/// whether more follow the page.
///
/// The match is the shared [`Matcher`](crate::persistence::feed_match::Matcher).
/// The name and sport come from `activity_metrics`, which the body write
/// fills in the same transaction; every other figure is read from the
/// stored body in the same statement, and only when a filter asks for it.
/// A body the metrics write missed is matched on its own payload, and one
/// that will not parse matches no search. The scan copies a body out only for a row the metrics write
/// missed, and the page's own rows are read by key afterwards.
fn page_bodies(
    conn: &Connection,
    query: &crate::FfiActivityBodiesQuery,
    mut take: impl FnMut(String, String, Option<String>),
) -> rusqlite::Result<(u32, bool)> {
    let judge = crate::persistence::feed_match::Matcher::new(query);
    let filtered = judge.is_active();
    let first = query.offset as usize;
    let last = query
        .limit
        .map_or(usize::MAX, |limit| first.saturating_add(limit as usize));

    let mut stmt = conn.prepare_cached(&format!(
        concat!(
            "SELECT {prefix}, {columns},
                b.activity_id, ",
            crate::persistence::ride_sources::named_upstream_sql!("b.activity_id"),
            ",
                COALESCE(m.name, {name_body})
         FROM activity_bodies b
         LEFT JOIN activity_metrics m ON m.activity_id = b.activity_id
         WHERE b.date >= ?1 AND b.date <= ?2
         ORDER BY {order}"
        ),
        prefix = crate::persistence::feed_match::SCAN_PREFIX,
        columns = judge.columns(),
        name_body = "CASE WHEN json_valid(b.raw) THEN json_extract(b.raw, '$.name') END",
        order = order_clause(query.sort),
    ))?;
    let mut raw = conn.prepare_cached("SELECT raw FROM activity_bodies WHERE activity_id = ?1")?;
    let mut rows = stmt.query(params![
        query
            .oldest_ts
            .map_or(i64::MIN, crate::ffi_types::int_from_wire),
        query
            .newest_ts
            .map_or(i64::MAX, crate::ffi_types::int_from_wire)
    ])?;
    let by_name = query
        .sort
        .filter(|sort| matches!(sort.key, crate::FfiFeedSortKey::Name));
    // Under the Name order a match is kept as its folded name and key, in
    // the newest-first order the read gave, and ordered after the scan.
    let mut named: Vec<(Option<String>, String, Option<String>)> = Vec::new();
    let mut matched = 0usize;
    const OWN: usize = crate::persistence::feed_match::OWN_COLUMNS_AT;
    while let Some(row) = rows.next()? {
        let hit = !filtered
            || match crate::persistence::feed_match::Facts::read(row)? {
                Some(facts) => judge.admits(&facts, true),
                None => false,
            };
        if !hit {
            continue;
        }
        if by_name.is_some() {
            named.push((
                row.get::<_, Option<String>>(OWN + 2)?
                    .map(|n| crate::persistence::name_fold::fold_name(&n)),
                row.get(OWN)?,
                row.get(OWN + 1)?,
            ));
        } else if (first..last).contains(&matched) {
            let key = row.get::<_, String>(OWN)?;
            let web_id =
                super::intervals_web_id(&key, row.get::<_, Option<String>>(OWN + 1)?.as_deref());
            let body: String = raw.query_row(params![key], |r| r.get(0))?;
            take(body, key, web_id);
        }
        matched += 1;
    }
    if let Some(sort) = by_name {
        // A row with no name comes last in either direction, and equal
        // names keep their newest-first order.
        named.sort_by(|a, b| match (&a.0, &b.0) {
            (Some(x), Some(y)) if sort.descending => y.cmp(x),
            (Some(x), Some(y)) => x.cmp(y),
            (Some(_), None) => std::cmp::Ordering::Less,
            (None, Some(_)) => std::cmp::Ordering::Greater,
            (None, None) => std::cmp::Ordering::Equal,
        });
        for (_, key, web_id) in named
            .into_iter()
            .skip(first)
            .take(last.saturating_sub(first))
        {
            let body: String = raw.query_row(params![key], |r| r.get(0))?;
            let web_id = super::intervals_web_id(&key, web_id.as_deref());
            take(body, key, web_id);
        }
    }
    Ok((matched as u32, matched > last))
}

pub(crate) fn time_stream(conn: &Connection, activity_id: &str) -> Option<Vec<u32>> {
    let blob: Vec<u8> = conn
        .query_row(
            "SELECT times FROM time_streams WHERE activity_id = ?",
            params![activity_id],
            |row| row.get(0),
        )
        .ok()?;
    match super::codec::deserialize(&blob) {
        Ok(times) => Some(times),
        Err(e) => {
            log::error!("time_streams {activity_id}: times read failed: {e}");
            None
        }
    }
}

/// Whether a period's activity inputs are complete for the saved athlete.
/// These timestamps encode local wall time, like `activity_metrics.date`.
pub(crate) fn period_is_covered(conn: &Connection, start: i64, end: i64) -> bool {
    period_coverage(conn, start, end) != RangeCoverage::NotFetched
}

/// [`range_coverage`] for the saved athlete over a period bounded to the
/// second, both ends inclusive, in the local wall time
/// `activity_metrics.date` keeps. A comparison of two periods asks this of
/// each, so a total summed from part of a period is never set against a
/// whole one. A library with no remote source is judged from the bodies it
/// stores, and a Garmin library by how far its backfill has got, as
/// [`range_coverage`] judges each.
pub(crate) fn period_coverage(conn: &Connection, start: i64, end: i64) -> RangeCoverage {
    let athlete = crate::persistence::stored_athlete_id(conn);
    match library_kind(conn, &athlete) {
        LibraryKind::Held => held_period_coverage(conn, start, end),
        LibraryKind::Garmin => garmin_period_coverage(conn, start, end),
        LibraryKind::Census(athlete_id) => {
            let counted = conn.query_row(
                &format!(
                    "SELECT COUNT(*), COUNT(*) FILTER (WHERE {owed})
                     FROM activity_census c
                     WHERE c.athlete_id = ?1
                       AND unixepoch(c.start_date_local) BETWEEN ?2 AND ?3",
                    owed = CENSUS_ROW_OWED.as_str(),
                ),
                params![athlete_id, start, end],
                |row| Ok((row.get(0)?, row.get(1)?)),
            );
            census_coverage(conn, athlete_id, counted)
        }
    }
}

/// [`period_coverage`] for a Garmin library. The period is judged by the
/// backfill rule a range is, from the period's first local day, and answered
/// from every stored body in it: the period's totals count the activities of
/// every source, not only the Garmin ones.
fn garmin_period_coverage(conn: &Connection, start: i64, end: i64) -> RangeCoverage {
    let Some(first) = chrono::DateTime::from_timestamp(start, 0).map(|at| at.date_naive()) else {
        return RangeCoverage::NotFetched;
    };
    if !garmin_reaches_day(conn, first) {
        return RangeCoverage::NotFetched;
    }
    let inside: SqlResult<bool> = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM activity_bodies b WHERE b.date BETWEEN ?1 AND ?2)",
        params![start, end],
        |row| row.get(0),
    );
    match inside {
        Ok(true) => RangeCoverage::Loaded,
        Ok(false) => RangeCoverage::Empty,
        Err(e) => {
            log::warn!("veloqrs: [garmin] period coverage read failed: {}", e);
            RangeCoverage::NotFetched
        }
    }
}

/// The stored signature line for each of `ids`, for the route detail map.
pub(crate) fn map_signatures_for_ids(
    conn: &Connection,
    ids: &[String],
) -> Vec<crate::ffi_types::FfiMapSignature> {
    if ids.is_empty() {
        return Vec::new();
    }

    let placeholders = crate::persistence::sql::question_marks(ids.len());
    let sql = format!(
        "SELECT activity_id, points FROM signatures WHERE activity_id IN ({})",
        placeholders
    );
    let params_vec: Vec<&dyn rusqlite::ToSql> =
        ids.iter().map(|s| s as &dyn rusqlite::ToSql).collect();
    map_signatures(conn, &sql, params_vec.as_slice())
}

/// Every stored signature line in one query, for the map tab.
pub(crate) fn all_map_signatures(conn: &Connection) -> Vec<crate::ffi_types::FfiMapSignature> {
    map_signatures(conn, "SELECT activity_id, points FROM signatures", &[])
}

/// Signature lines as the map draws them: encoded, with the centre of
/// their bounds. A row whose blob does not decode, or holds no points, is
/// skipped.
fn map_signatures(
    conn: &Connection,
    sql: &str,
    params: &[&dyn rusqlite::ToSql],
) -> Vec<crate::ffi_types::FfiMapSignature> {
    let mut stmt = match conn.prepare(sql) {
        Ok(s) => s,
        Err(_) => return Vec::new(),
    };
    let rows = match stmt.query_map(params, |row| {
        let activity_id: String = row.get(0)?;
        let points_blob: Vec<u8> = row.get(1)?;
        Ok((activity_id, points_blob))
    }) {
        Ok(r) => r,
        Err(_) => return Vec::new(),
    };

    let mut result = Vec::new();
    for row in rows {
        let (activity_id, points_blob) = match row {
            Ok(r) => r,
            Err(_) => continue,
        };
        let Some(points) =
            super::TrackRead::from_blob(&points_blob).into_option("map_signatures", &activity_id)
        else {
            continue;
        };
        if points.is_empty() {
            continue;
        }

        // Compute center from bounds
        let bounds = Bounds::from_points(&points).unwrap_or(Bounds {
            min_lat: 0.0,
            max_lat: 0.0,
            min_lng: 0.0,
            max_lng: 0.0,
        });
        let center = bounds.center();

        result.push(crate::ffi_types::FfiMapSignature {
            activity_id,
            encoded_coords: crate::persistence::codec::encode_polyline(&points),
            center_lat: center.latitude,
            center_lng: center.longitude,
        });
    }
    result
}

/// One activity's stored GPS track.
///
/// The same read as [`super::PersistentEngine::get_gps_track`], on a
/// connection rather than the engine, and it classifies a bad blob the
/// same way: a corrupt row is a warning and a `None`, never a track that
/// was never synced.
pub(crate) fn gps_track(conn: &Connection, activity_id: &str) -> Option<Vec<GpsPoint>> {
    super::codec::read_track(conn, activity_id).into_option("gps_track", activity_id)
}

/// One activity's stored GPS track with the elevation its device recorded, the
/// read for anything that shows, exports or computes from elevation.
///
/// A track still carrying the corrected series answers with none on any point.
/// The matcher and the detector read [`gps_track`]: what they cut from has to
/// stay as stored until the recorded series has settled, or a catalogue would
/// move for tracks nothing new was learnt about.
pub(crate) fn recorded_track(conn: &Connection, activity_id: &str) -> Option<Vec<GpsPoint>> {
    // Read before the points, so a settle landing between the two reads hides
    // an elevation rather than showing the corrected one.
    let owed = super::elevation_is_owed(conn, activity_id).unwrap_or_else(|e| {
        log::warn!("[recorded_track] activity {activity_id}: source not read: {e}");
        true
    });
    let points = gps_track(conn, activity_id)?;
    Some(if owed {
        super::without_elevation(points)
    } else {
        points
    })
}

/// Load a stored signature. A corrupt points blob names itself in the log
/// before the read gives up, so route grouping never drops an activity in
/// silence.
pub(crate) fn signature(conn: &Connection, id: &str) -> Option<RouteSignature> {
    // Cached, because a regroup runs this once per activity and the parse
    // is the whole cost of a row that decodes in microseconds.
    let mut stmt = match conn
        .prepare_cached(
            "SELECT points, start_point_lat, start_point_lng, end_point_lat, end_point_lng, total_distance
             FROM signatures WHERE activity_id = ?",
        ) {
        Ok(s) => s,
        Err(e) => {
            log::warn!("[load_signature_from_db] activity {}: query failed: {}", id, e);
            return None;
        }
    };

    let row = stmt
        .query_row(params![id], |row| {
            Ok((
                row.get::<_, Vec<u8>>(0)?,
                GpsPoint::new(row.get(1)?, row.get(2)?),
                GpsPoint::new(row.get(3)?, row.get(4)?),
                row.get::<_, f64>(5)?,
            ))
        })
        .optional();

    let (points_blob, start_point, end_point, total_distance) = match row {
        Ok(Some(values)) => values,
        Ok(None) => return None,
        Err(e) => {
            log::warn!(
                "[load_signature_from_db] activity {}: row read failed: {}",
                id,
                e
            );
            return None;
        }
    };

    signature_from_parts(id, &points_blob, start_point, end_point, total_distance)
}

/// The signature rebuilt from the stored track, for a stored one that
/// carries no elevation over a track that does.
///
/// A signature written before the matcher kept each vertex's elevation
/// has none, so the line a card draws from it cannot place the camera the
/// detail places from the full altitude. `None` when the stored signature
/// already carries elevation, when the track has none or is missing or
/// unreadable, or when no signature can be built from it. The header of
/// the stored track says whether it carries elevation, so a track without
/// costs a row read and no decode.
pub(crate) fn signature_with_track_elevation(
    conn: &Connection,
    id: &str,
    stored: &RouteSignature,
) -> Option<RouteSignature> {
    if super::carries_elevation(&stored.points) {
        return None;
    }
    let blob: Vec<u8> = super::codec::track_blob(conn, id).ok()??;
    if super::codec::track_blob_carries_elevation(&blob) == Some(false) {
        return None;
    }
    let super::codec::TrackRead::Present(points) = super::codec::TrackRead::of_row(conn, id, &blob)
    else {
        return None;
    };
    if !super::carries_elevation(&points) {
        return None;
    }
    let config = crate::persistence::settings::match_config_from(conn).unwrap_or_default();
    RouteSignature::from_points(id, &points, &config)
        .filter(|rebuilt| super::carries_elevation(&rebuilt.points))
}

/// Every recorded change to the ride `key`, newest first: the rows written
/// under its own key and under each key that joined it, since a row names the
/// key the ride had when it was written. A join made before joins were
/// recorded cannot be followed.
#[cfg_attr(
    not(test),
    expect(
        dead_code,
        reason = "the activity's change list is the first to read it"
    )
)]
pub(crate) fn changes_of(
    conn: &Connection,
    key: &str,
) -> SqlResult<Vec<super::history::HistoryRow>> {
    let keys = crate::persistence::ride_sources::keys_of_ride(conn, key)?;
    let marks = vec!["?"; keys.len()].join(", ");
    let mut stmt = conn.prepare(&format!(
        "SELECT {} FROM activity_history WHERE activity_id IN ({marks})
         ORDER BY at DESC, id DESC",
        super::history::ROW_COLUMNS
    ))?;
    stmt.query_map(
        rusqlite::params_from_iter(keys.iter()),
        super::history::row_of,
    )?
    .collect()
}
