//! Which date windows of the library the census has covered.

use super::*;

/// The settings key holding the oldest date this athlete has asked the device
/// to hold. Keyed by athlete so a second sign-in never reads the first's.
pub(crate) const ACTIVITY_WINDOW_KEY_PREFIX: &str = "__activity_window_oldest:";

pub(super) fn activity_window_key(athlete_id: &str) -> String {
    format!("{ACTIVITY_WINDOW_KEY_PREFIX}{athlete_id}")
}

impl PersistentEngine {
    /// Whether a date window owes nothing: every activity the census names
    /// inside it is stored locally, at the version the census names.
    ///
    /// "Stored" is a row in `activity_bodies`, which is what a window sync
    /// writes and what the feed reads. It is keyed by the local key, which for
    /// an activity this device uploaded is not the server's id, so the census
    /// id is matched against the key directly and through
    /// the holder `ride_sources` names. Reading `activities` alone would answer
    /// "missing" for every synced activity whose track was never downloaded,
    /// which is most of them.
    ///
    /// The window is inclusive of both ends and compared by date, because the
    /// caller asks in days and `start_date_local` carries a time.
    ///
    /// An athlete with no census rows at all is never covered. Nothing has been
    /// pulled for them, so an empty table is ignorance rather than an empty
    /// account, and reading it as coverage is what would leave a second
    /// sign-in with an empty feed and no download to fill it.
    pub fn window_is_covered(&self, athlete_id: &str, oldest: &str, newest: &str) -> bool {
        pooled::window_is_covered(&self.db, athlete_id, oldest, newest)
    }

    /// The days inside a window that still owe a download, ascending.
    ///
    /// The owed test is the shared census predicate: a row never marked, a row
    /// whose version moved upstream, or a row with no stored body all owe it.
    ///
    /// `None` is ignorance rather than "nothing owed": no census for this
    /// athlete, or a read that failed. The caller falls back to the fixed
    /// window it used before the census existed, because an empty table is the
    /// pull not having happened and reading it as coverage is what would leave
    /// a fresh sign-in with an empty feed and no download to fill it.
    pub fn owed_dates_in_window(
        &self,
        athlete_id: &str,
        oldest: &str,
        newest: &str,
    ) -> Option<Vec<String>> {
        if athlete_id.is_empty() {
            return None;
        }
        let known: i64 = self
            .db
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM activity_census WHERE athlete_id = ?)",
                params![athlete_id],
                |row| row.get(0),
            )
            .map_err(|e| log::warn!("veloqrs: [census] owed probe failed: {}", e))
            .ok()?;
        if known == 0 {
            return None;
        }
        let mut stmt = self
            .db
            .prepare(&format!(
                "SELECT DISTINCT date(c.start_date_local) FROM activity_census c
                 WHERE c.athlete_id = ?1
                   AND c.start_date_local IS NOT NULL
                   AND date(c.start_date_local) >= date(?2)
                   AND date(c.start_date_local) <= date(?3)
                   AND ({owed})
                 ORDER BY 1",
                owed = CENSUS_ROW_OWED.as_str(),
            ))
            .map_err(|e| log::warn!("veloqrs: [census] owed prepare failed: {}", e))
            .ok()?;
        let rows = stmt
            .query_map(params![athlete_id, oldest, newest], |row| {
                row.get::<_, String>(0)
            })
            .map_err(|e| log::warn!("veloqrs: [census] owed read failed: {}", e))
            .ok()?;
        Some(rows.flatten().collect())
    }

    /// Fetched activities by date, with whether the upstream version moved.
    pub fn fetched_activity_days(&self, athlete_id: &str) -> Option<Vec<(String, String, bool)>> {
        let mut stmt = self
            .db
            .prepare(&format!(
                "SELECT date(c.start_date_local), c.intervals_id, ({changed})
             FROM activity_census c
             WHERE c.athlete_id = ?1 AND c.start_date_local IS NOT NULL
               AND c.fetched_sync_date IS NOT NULL
             ORDER BY 1",
                changed = CENSUS_ROW_CHANGED.as_str()
            ))
            .map_err(|e| log::warn!("veloqrs: [census] fetched days prepare failed: {e}"))
            .ok()?;
        let rows = stmt
            .query_map(params![athlete_id], |row| {
                Ok((row.get(0)?, row.get(1)?, row.get(2)?))
            })
            .map_err(|e| log::warn!("veloqrs: [census] fetched days read failed: {e}"))
            .ok()?;
        rows.collect::<SqlResult<Vec<_>>>()
            .map_err(|e| log::warn!("veloqrs: [census] fetched days collect failed: {e}"))
            .ok()
    }

    /// What a date range holds, for a screen rather than for a sync.
    ///
    /// `window_is_covered` collapses to a bool because a sync only asks
    /// whether it owes the download. A chart needs the third answer: a range
    /// with nothing in it and a range nobody pulled both draw an empty axis,
    /// and every reader said "no data" for both.
    ///
    /// The owed test is `window_is_covered`'s, so the two cannot drift: a row
    /// never marked, a row whose version moved upstream since, or a row with no
    /// stored body all owe the download.
    ///
    /// Ignorance is never `Empty`. An athlete with no census at all, or no
    /// athlete at all, owes the range, because an empty table is the pull not
    /// having happened and reading it as an empty account is what would tell a
    /// fresh sign-in they had never trained.
    pub fn range_coverage(&self, athlete_id: &str, oldest: &str, newest: &str) -> RangeCoverage {
        pooled::range_coverage(&self.db, athlete_id, oldest, newest)
    }

    /// How much of the athlete's library is on the device, for the sync row.
    ///
    /// Every progress figure before this one was the current run's own queue,
    /// so a library of 1,598 rides with 400 tracks stored showed "12/12" and
    /// then nothing: the rides no pass had queued were invisible, online and
    /// off. These four are the window the athlete asked for, from the census,
    /// which is what the server says the account holds inside it.
    ///
    /// Two pairs rather than one, because they converge at different times:
    /// the activity pages arrive with the window syncs, the tracks with the GPS
    /// pass, and a row of either can be current while the other is short.
    ///
    /// An athlete with no census answers zeros. Nothing has been pulled, so
    /// every figure would be a claim about an account nobody has read, and a
    /// zero pair reads as "nothing to report" on every surface.
    pub fn library_coverage(&self, athlete_id: &str) -> LibraryCoverage {
        pooled::library_coverage(&self.db, athlete_id)
    }

    /// Record that the athlete has asked the device to hold activities back to
    /// `oldest` (`YYYY-MM-DD`). The window only ever widens, so a later, shorter
    /// ask leaves it alone, and an empty athlete records nothing.
    pub fn record_activity_window(&self, athlete_id: &str, oldest: &str) -> SqlResult<()> {
        if athlete_id.is_empty() || oldest.len() < 10 {
            return Ok(());
        }
        let oldest = &oldest[..10];
        let held = pooled::activity_window_oldest(&self.db, athlete_id);
        if oldest < held.as_str() {
            self.set_setting(&activity_window_key(athlete_id), oldest)?;
        } else if self
            .get_setting(&activity_window_key(athlete_id))?
            .is_none()
        {
            self.set_setting(&activity_window_key(athlete_id), &held)?;
        }
        Ok(())
    }
}
