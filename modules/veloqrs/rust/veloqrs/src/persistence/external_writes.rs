//! Writes another process made to the library file, and the push runs a handler
//! recorded there, as this engine sees and follows them.

use super::*;

impl PersistentEngine {
    /// The token the file carries, or zero when no handler has written one.
    ///
    /// Read off the engine's own connection, so it sees whatever another
    /// process has already committed.
    pub fn external_write_token(&self) -> u64 {
        self.get_setting(crate::persistence::settings::settings_keys::EXTERNAL_WRITE_TOKEN)
            .ok()
            .flatten()
            .and_then(|value| value.parse().ok())
            .unwrap_or(0)
    }

    /// Say that this process wrote rows another engine may be holding stale
    /// copies of.
    ///
    /// One statement, so two handlers cannot lose each other's bump. The
    /// `INSERT` seeds the row at one on an install that has never had a push,
    /// which is every install before this ships.
    pub fn note_external_write(&mut self) -> SqlResult<()> {
        let bumped: String = self.db.query_row(
            "INSERT INTO settings (key, value, updated_at) VALUES (?, '1', strftime('%s', 'now'))
             ON CONFLICT(key) DO UPDATE SET
                value = CAST(CAST(value AS INTEGER) + 1 AS TEXT),
                updated_at = excluded.updated_at
             RETURNING value",
            rusqlite::params![crate::persistence::settings::settings_keys::EXTERNAL_WRITE_TOKEN],
            |row| row.get(0),
        )?;
        // This engine's own write, so its tiers already carry the rows and it
        // owes itself no reload. On Android the handler runs in the app's
        // process against this very engine, and without this every push would
        // cost the foreground a reload for rows it had already taken. Only
        // when the bump landed directly on what was seen: any other value
        // means another process wrote in between, and its rows are still owed.
        if bumped.parse::<u64>().ok() == self.seen_external_write_token.checked_add(1) {
            self.seen_external_write_token += 1;
        }
        Ok(())
    }

    /// Record one native push run, and trim the table to the newest
    /// [`crate::push::runs::KEPT`], keeping each ride's newest posted row
    /// while the ride is news.
    ///
    /// The insert and the trim are one statement pair rather than a trigger:
    /// a trigger on insert fires again on its own delete, and the table is
    /// written by a push handler whose whole budget is a few seconds.
    ///
    /// `posted` is the title and body the run put in the tray, and `None` for a
    /// run that put nothing there. `times` is when the run started and how
    /// long each of its phases took.
    pub fn record_push_run(
        &mut self,
        activity_id: &str,
        outcome: &str,
        detail: Option<&str>,
        posted: Option<(&str, &str)>,
        times: &crate::push::runs::RunTimes,
    ) -> SqlResult<()> {
        self.record_push_run_claimed(activity_id, outcome, detail, posted, None, times)
    }

    /// [`Self::record_push_run`] with the claim the run's entry makes, written
    /// in the same transaction so a run is never recorded without the claim
    /// it settled, nor a claim without its run.
    pub fn record_push_run_claimed(
        &mut self,
        activity_id: &str,
        outcome: &str,
        detail: Option<&str>,
        posted: Option<(&str, &str)>,
        claim: Option<(
            &crate::push::claims::Settled<'_>,
            &crate::push::claims::Claim,
        )>,
        times: &crate::push::runs::RunTimes,
    ) -> SqlResult<()> {
        let tx = crate::persistence::WriteTxn::begin(&self.db)?;
        if let Some((settled, claim)) = claim {
            crate::push::claims::write(&tx, settled, claim)?;
        }
        tx.execute(
            "INSERT INTO push_runs (ts, activity_id, outcome, detail, posted_title, posted_body,
                                    started_ms, fetch_ms, index_ms, regroup_ms, sections_ms,
                                    ladder_ms)
             VALUES (strftime('%s', 'now'), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            rusqlite::params![
                activity_id,
                outcome,
                detail,
                posted.map(|p| p.0),
                posted.map(|p| p.1),
                times.started_ms,
                times.fetch_ms,
                times.index_ms,
                times.regroup_ms,
                times.sections_ms,
                times.ladder_ms,
            ],
        )?;
        // The newest posted row of each ride is what its next run is compared
        // with, so it stays for as long as the ride is news, whatever the count.
        // Every other row goes once it is outside the newest `KEPT`. Age is read
        // against the newest row written, as the claims trim does, so a clock
        // that stepped back does not drop a row still in the window.
        let news_secs = crate::push::pulled::ANNOUNCE_WITHIN.num_seconds();
        tx.execute(
            "DELETE FROM push_runs
             WHERE id NOT IN (SELECT id FROM push_runs ORDER BY ts DESC, id DESC LIMIT ?1)
               AND id NOT IN (
                   SELECT id FROM (
                       SELECT id, ts, ROW_NUMBER() OVER (
                           PARTITION BY activity_id ORDER BY ts DESC, id DESC
                       ) AS newest
                       FROM push_runs WHERE posted_title IS NOT NULL
                   )
                   WHERE newest = 1
                     AND ts >= (SELECT MAX(ts) FROM push_runs) - ?2
               )",
            rusqlite::params![crate::push::runs::KEPT, news_secs],
        )?;
        // The confirmed entry for a ride is the one the platform holds, so it
        // leaves the table on the same window as the posted run it came from.
        // Past that window the ride is no longer news and is not announced again.
        tx.execute(
            "DELETE FROM push_announced
             WHERE first_posted_at < (SELECT MAX(ts) FROM push_runs) - ?1",
            [news_secs],
        )?;
        tx.commit()
    }

    /// The outcome, title and body of the entry the platform last confirmed in
    /// the tray for `activity_id`, or `None` when none was confirmed.
    pub fn last_posted_push(
        &self,
        activity_id: &str,
    ) -> SqlResult<Option<(String, String, String)>> {
        use rusqlite::OptionalExtension;
        self.db
            .query_row(
                "SELECT outcome, title, body FROM push_announced WHERE activity_id = ?",
                [activity_id],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .optional()
    }

    /// Whether an entry was confirmed in the tray for the same ride as
    /// `activity_id` under another id: one recorded under an intervals.icu id
    /// the ride's row now holds, which is what a webhook that ran before a
    /// Garmin original or a health session took its id leaves, or for another
    /// row of the same Garmin ride, the `src-garmin-` row of its original or an
    /// intervals.icu activity whose `external_id` names the same Garmin id. The
    /// ride is announced once however many rows and routes it reached the
    /// phone by.
    pub fn ride_announced_elsewhere(&self, activity_id: &str) -> SqlResult<bool> {
        use crate::persistence::origin::{garmin_id_named, garmin_source_key};
        use crate::persistence::ride_sources::library_key;
        use rusqlite::OptionalExtension;
        let named = |id: &str| -> SqlResult<Option<i64>> {
            let fields: Option<(Option<String>, Option<String>)> = self
                .db
                .query_row(
                    "SELECT json_extract(raw, '$.source'),
                            CAST(json_extract(raw, '$.external_id') AS TEXT)
                     FROM activity_bodies WHERE activity_id = ?1 AND json_valid(raw)",
                    [id],
                    |row| Ok((row.get(0)?, row.get(1)?)),
                )
                .optional()?;
            Ok(fields.and_then(|(source, external)| {
                garmin_id_named(source.as_deref(), external.as_deref())
            }))
        };
        let key = library_key(&self.db, activity_id)?;
        let garmin_id = match crate::persistence::ride_sources::garmin_id_of(&self.db, &key) {
            Some(id) => Some(id),
            None => named(&key)?,
        };
        let mut rows = self
            .db
            .prepare("SELECT activity_id FROM push_announced WHERE activity_id <> ?1")?;
        let announced = rows
            .query_map([activity_id], |row| row.get::<_, String>(0))?
            .collect::<SqlResult<Vec<_>>>()?;
        for other in announced {
            if library_key(&self.db, &other)? == key {
                return Ok(true);
            }
            if let Some(garmin_id) = garmin_id
                && (other == garmin_source_key(garmin_id) || named(&other)? == Some(garmin_id))
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    /// Take whatever another process wrote since this engine last looked, and
    /// say whether there was anything to take.
    ///
    /// The comparison is the whole point: a foreground that reloaded on every
    /// resume would pay `load_sections` for nothing on the common resume, and
    /// one that reloaded on a flag would lose a push that landed between the
    /// read and the clear.
    pub fn take_external_writes(&mut self) -> bool {
        let token = self.external_write_token();
        if token == self.seen_external_write_token {
            return false;
        }
        if let Err(e) = self.reload_external_writes() {
            log::warn!("veloqrs: [PersistentEngine] reload after an external write: {e}");
        }
        // Advanced whether or not every loader succeeded: a failed loader is
        // logged and retried on the next push rather than on every resume from
        // here to the end of the process.
        self.seen_external_write_token = token;
        true
    }

    /// Re-read the tiers another process can have changed, and nothing else.
    ///
    /// A push handler fetches a body, stores a track, writes the metrics row
    /// and indexes the activity against the catalogue. On Android it does that
    /// through this same engine and the tiers are consistent; on iOS the
    /// notification service extension is a second process against the same
    /// file, so a foreground engine that was alive throughout holds tiers that
    /// predate every one of those rows and nothing says so.
    ///
    /// Deliberately not `load`. Measured on the host in a debug engine binary
    /// against a copy of the test handset's 29.2 MB library, so read the ratios and not
    /// the milliseconds: the
    /// five loaders here are 23.9 ms of `load`'s 39.8 ms, of which
    /// `load_sections` alone is 22.3 ms, and the memory saving is 0.7 MB of
    /// 7.7, which is not the reason. The reason is that `load` is not a
    /// read: after the loaders it checks the cutover token, reseeds and
    /// persists two identity registries, and runs an `UPDATE` over the whole
    /// activities table. Doing that on every push would reseed identity and
    /// write under the engine lock for rows that did not move.
    ///
    /// The three settings loaders are left out for the same reason they cost
    /// nothing: a handler writes no config, so re-reading it would only risk
    /// overwriting a slider the athlete moved while the push was in flight.
    ///
    /// A loader that fails is logged and the rest still run, the way `load`
    /// treats them, because a half-refreshed tier is nearer the truth than a
    /// stale one. The evidence cache is restored last and only when all five
    /// succeeded, since it is keyed on the catalogue they just replaced.
    pub fn reload_external_writes(&mut self) -> SqlResult<()> {
        let metadata = self.load_metadata();
        let groups = self.load_groups_with_registry();
        let outcomes = [
            ("metadata", metadata),
            ("groups", groups),
            ("sections", self.load_sections()),
            ("processed_activity_ids", self.load_processed_activity_ids()),
            ("activity_metrics", self.load_activity_metrics()),
        ];
        let mut first_error: Option<rusqlite::Error> = None;
        for (name, result) in outcomes {
            if let Err(e) = result {
                log::error!("veloqrs: [PersistentEngine] reload: {} failed: {}", name, e);
                if first_error.is_none() {
                    first_error = Some(e);
                }
            }
        }
        // Every read behind the ladder and the screens is computed from the
        // tiers just replaced, so a cache kept across them answers for rows
        // that are gone.
        self.clear_memory_caches();
        if first_error.is_none() {
            self.mark_evidence_cache_unrestored();
        }
        match first_error {
            Some(e) => Err(e),
            None => Ok(()),
        }
    }
}
