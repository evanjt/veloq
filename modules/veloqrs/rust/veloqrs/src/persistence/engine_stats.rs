//! Engine statistics: the counts from committed rows and the in-memory figures
//! the engine adds to them.

use super::*;

impl PersistentEngine {
    /// Get engine statistics.
    pub fn stats(&self) -> Result<PersistentEngineStats, VeloqError> {
        let mut stats = pooled_stats(&self.db)?;
        stats.activity_count = self.activity_metadata.len() as u32;
        stats.signature_cache_size = self.signature_cache.len() as u32;
        stats.group_count = self.groups.len() as u32;
        stats.section_count = self.sections.len() as u32;
        stats.groups_dirty = self.groups_dirty;
        stats.sections_dirty = self.sections_dirty;
        Ok(stats)
    }
}

/// Engine statistics from committed rows, and from the values published each
/// time the write lock was let go for the two flags and the cache length that
/// exist only in memory. The counts are the rows the engine's catalogues load
/// from, so they equal its own while no write is in flight.
///
/// A count that cannot be read is an error. Zero would be a library that is
/// empty, and the callers act on that: a restore guard, a first-run screen.
pub(crate) fn pooled_stats(conn: &Connection) -> Result<PersistentEngineStats, VeloqError> {
    let count = |sql: &str| -> Result<u32, VeloqError> {
        conn.query_row(sql, [], |row| row.get(0))
            .map_err(|e| VeloqError::database(e.to_string()))
    };
    let (oldest_date, newest_date): (Option<i64>, Option<i64>) = conn
        .query_row(
            "SELECT MIN(date), MAX(date) FROM activity_metrics",
            [],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .map_err(|e| VeloqError::database(e.to_string()))?;
    Ok(PersistentEngineStats {
        activity_count: count("SELECT COUNT(*) FROM activities")?,
        library_count: count("SELECT COUNT(*) FROM activity_metrics")?,
        holds_athlete_data: holds_athlete_data(conn)?,
        signature_cache_size: SIGNATURE_CACHE_LEN_FOR_READERS.load(Ordering::Acquire),
        group_count: count("SELECT COUNT(*) FROM route_groups")?,
        section_count: count("SELECT COUNT(*) FROM sections")?,
        groups_dirty: groups_dirty_for_readers(),
        sections_dirty: SECTIONS_DIRTY_FOR_READERS.load(Ordering::Acquire),
        gps_track_count: count("SELECT COUNT(*) FROM gps_tracks")?,
        oldest_date: oldest_date.map(|v| v as f64),
        newest_date: newest_date.map(|v| v as f64),
        activity_window_oldest: held_window_oldest(conn),
        sqlite_heap_bytes: memory::sqlite_heap_bytes() as f64,
        satellite_cache_bytes: crate::basemap::store()
            .map_or(0, |store| store.satellite_cache_bytes()) as f64,
        unstored_candidate_ids: Vec::new(),
    })
}

/// The ids among `ids` that no stored activity has, in the order given. An id
/// is stored when its metrics row or its GPS row is.
pub(crate) fn ids_not_stored(conn: &Connection, ids: &[String]) -> Result<Vec<String>, VeloqError> {
    let db = |e: rusqlite::Error| VeloqError::database(e.to_string());
    let mut stored = conn
        .prepare_cached(
            "SELECT EXISTS(SELECT 1 FROM activity_metrics WHERE activity_id = ?1)
                 OR EXISTS(SELECT 1 FROM activities WHERE id = ?1)",
        )
        .map_err(db)?;
    let mut missing = Vec::new();
    for id in ids {
        if !stored.query_row([id], |row| row.get::<_, bool>(0)).map_err(db)? {
            missing.push(id.clone());
        }
    }
    Ok(missing)
}

/// Whether any table of the athlete's own work holds a row. The sources table
/// only names where the data comes from, so a library that is signed in and
/// has stored nothing is still empty.
fn holds_athlete_data(conn: &Connection) -> Result<bool, VeloqError> {
    for table in tables::tables_of(tables::TableClass::Record) {
        if table == "library_sources" {
            continue;
        }
        let held: bool = conn
            .query_row(
                &format!("SELECT EXISTS(SELECT 1 FROM {table})"),
                [],
                |row| row.get(0),
            )
            .map_err(|e| VeloqError::database(e.to_string()))?;
        if held {
            return Ok(true);
        }
    }
    Ok(false)
}

/// The held window for the athlete the library is stored for. With no athlete
/// the window is the default one, as a legacy fallback read off the stored
/// bodies would name a library nobody has signed in to.
fn held_window_oldest(conn: &Connection) -> String {
    activities::pooled::activity_window_oldest(conn, &stored_athlete_id(conn))
}

/// [`held_window_oldest`] with the default window measured back from `today`.
pub(crate) fn held_window_oldest_on(conn: &Connection, today: chrono::NaiveDate) -> String {
    activities::pooled::activity_window_oldest_on(conn, &stored_athlete_id(conn), today)
}

/// The identity the library's census and held window are keyed by: the
/// connected intervals.icu account, else `garmin:<account>` while Garmin is
/// connected, else empty. Computed from the sources by `library::identity`.
pub(crate) fn stored_athlete_id(conn: &Connection) -> String {
    library::identity::stored_athlete_id(conn)
}

/// Statistics for the persistent engine.

#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct PersistentEngineStats {
    /// Activities with a mirrored GPS-backed row.
    pub activity_count: u32,
    /// Activities in the library, with or without GPS: what the athlete holds.
    pub library_count: u32,
    /// Any row of a table that holds the athlete's own work, a plan line or a saved
    /// workout as much as an activity. The library is not empty when this is set.
    pub holds_athlete_data: bool,
    pub signature_cache_size: u32,
    pub group_count: u32,
    pub section_count: u32,
    pub groups_dirty: bool,
    pub sections_dirty: bool,
    pub gps_track_count: u32,
    /// Oldest activity date (Unix timestamp in seconds), or None if no activities
    pub oldest_date: Option<f64>,
    /// Newest activity date (Unix timestamp in seconds), or None if no activities
    pub newest_date: Option<f64>,
    /// The oldest date the athlete has asked the device to hold, as `YYYY-MM-DD`.
    /// Unlike `oldest_date` it leaves out activities kept only because a
    /// section or record names them.
    pub activity_window_oldest: String,
    /// Bytes SQLite holds on the heap across every connection in the process,
    /// page caches included.
    pub sqlite_heap_bytes: f64,
    /// Bytes of satellite imagery held in memory, zero before a map has set
    /// the tile path.
    pub satellite_cache_bytes: f64,
    /// Set by the launch read alone: the ids it was handed that no stored
    /// activity has. Empty from every other read.
    pub unstored_candidate_ids: Vec<String>,
}
