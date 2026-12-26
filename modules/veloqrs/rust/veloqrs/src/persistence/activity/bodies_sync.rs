//! Synced activity bodies: storing, reading and metric backfill of the stored intervals.icu records.

use super::*;
use crate::persistence::fitness::ride_metrics;

/// Record that the body just stored for `id` is one intervals.icu served.
pub(super) fn stamp_served(conn: &rusqlite::Connection, id: &str) -> SqlResult<()> {
    super::super::ride_parts::stamp_now(conn, id, Part::ServerFigures, Origin::INTERVALS)
}

/// `raw`, a body intervals.icu served for `id`, with the figures a file gave
/// the stored body and the served one lacks kept.
pub(super) fn with_file_figures(
    conn: &rusqlite::Connection,
    id: &str,
    raw: &str,
) -> SqlResult<String> {
    let stored: Option<String> = conn
        .query_row(
            "SELECT raw FROM activity_bodies WHERE activity_id = ?1",
            params![id],
            |row| row.get(0),
        )
        .optional()?;
    Ok(match stored {
        Some(stored) => {
            let file_stamped = matches!(
                super::super::ride_parts::origin_of(conn, id, Part::Body)?,
                Some(Origin::Source(kind)) if kind != crate::persistence::SourceKind::Intervals
            );
            crate::net::garmin::ingest::carry_file_figures_from(&stored, raw, file_stamped)
        }
        None => raw.to_string(),
    })
}

/// Record that the `raw` body just stored for `id` is one intervals.icu
/// served, or withdraw the record when it is a stub, which serves no figures.
pub(super) fn stamp_body_served(conn: &rusqlite::Connection, id: &str, raw: &str) -> SqlResult<()> {
    let stub = serde_json::from_str::<crate::net::intervals::wire::ActivityRecord>(raw)
        .is_ok_and(|record| record.is_held_back());
    if stub {
        super::super::ride_parts::clear(conn, id, Part::ServerFigures)
    } else {
        stamp_served(conn, id)
    }
}

impl PersistentEngine {
    // ========================================================================
    // Activity Bodies (untyped intervals.icu payloads)
    // ========================================================================

    /// Store the untyped body intervals.icu sent for each activity, keyed by id. Idempotent: a
    /// re-sync overwrites the day's payload in place.
    pub fn upsert_activity_bodies(&mut self, rows: &[(String, i64, String)]) -> SqlResult<()> {
        if rows.is_empty() {
            return Ok(());
        }
        let tx = crate::persistence::WriteTxn::begin(&self.db)?;
        {
            let mut stmt = tx.prepare(
                "INSERT INTO activity_bodies (activity_id, date, raw, updated_at)
                 VALUES (?, ?, ?, strftime('%s', 'now'))
                 ON CONFLICT(activity_id) DO UPDATE SET
                    date = excluded.date,
                    raw = excluded.raw,
                    updated_at = excluded.updated_at",
            )?;
            for (activity_id, date, raw) in rows {
                if super::super::activity_held_back::keeps_stored_body(&tx, activity_id, raw)? {
                    super::super::activity_held_back::sync_from_body(&tx, activity_id, raw)?;
                    continue;
                }
                let raw = with_file_figures(&tx, activity_id, raw)?;
                stmt.execute(params![activity_id, date, raw])?;
                super::super::body_check::stamp(&tx, activity_id)?;
                stamp_body_served(&tx, activity_id, &raw)?;
                ride_metrics::take_served_figures(&tx, activity_id)?;
            }
        }
        tx.commit()
    }

    /// Store one activity's detail body over the list row a sync wrote, and
    /// its derived metrics in the same transaction.
    ///
    /// `updated_at` stays where the row already had it, because the curve
    /// sweep reads it as when the activity arrived on this device. Opening an
    /// activity is not an arrival, and moving it would refetch every curve of
    /// the activity's sport family on the next sync.
    pub fn store_activity_detail_body(
        &mut self,
        activity_id: &str,
        date: i64,
        raw: &str,
    ) -> SqlResult<()> {
        self.store_activity_detail_bodies(&[(activity_id.to_owned(), date, raw.to_owned())])
    }

    /// [`Self::store_activity_detail_body`] for several activities, in one
    /// transaction.
    pub fn store_activity_detail_bodies(
        &mut self,
        rows: &[(String, i64, String)],
    ) -> SqlResult<()> {
        self.store_bodies_with_metrics(rows, true)?;
        // The push reads the step an activity caused straight after, before any
        // list window has turned it into a row, so every detail body that
        // records one leaves its marker here, whichever fetch brought it.
        for (activity_id, date, raw) in rows {
            if let Some((eftp, delta, name)) =
                crate::persistence::fitness::derivations::eftp_change_from_detail_body(raw)
            {
                self.set_eftp_change(activity_id, *date, eftp, delta, &name)?;
            }
        }
        Ok(())
    }

    /// Store bodies and their derived metrics in one transaction.
    pub fn upsert_activity_bodies_with_metrics(
        &mut self,
        rows: &[(String, i64, String)],
    ) -> SqlResult<()> {
        self.store_bodies_with_metrics(rows, false)
    }

    /// `keep_arrival` leaves an existing row's `updated_at` alone, for a
    /// rewrite that is not an arrival.
    fn store_bodies_with_metrics(
        &mut self,
        rows: &[(String, i64, String)],
        keep_arrival: bool,
    ) -> SqlResult<()> {
        if rows.is_empty() {
            return Ok(());
        }
        self.store_bodies_with_metrics_and(rows, keep_arrival, |_| Ok(()))
    }

    /// Store one pushed activity's detail body and its metrics as the sync's
    /// detail fetch does, and mark its census row fetched at the version the
    /// body names, all in one transaction.
    ///
    /// A list page keeps a stored detail only when the census row says it was
    /// fetched at the version upstream still names, so a detail stored with no
    /// row is replaced by the summary and fetched again. The row is written
    /// only when the body carries `icu_sync_date`: a body that names no version
    /// cannot vouch for one. A census pull that later names a moved version
    /// leaves the row owed, which is what refetches it.
    ///
    /// Returns whether the body names a version other than the one the row last
    /// recorded as fetched, which means upstream changed the activity after it
    /// was stored here. The interval body is dropped then, as a list page drops
    /// it for a moved version, so a failed refetch leaves it owed rather than
    /// stale.
    pub fn store_pushed_activity_detail(
        &mut self,
        athlete_id: Option<&str>,
        activity_id: &str,
        date: i64,
        raw: &str,
        census: &crate::net::types::ActivityCensusEntry,
    ) -> SqlResult<bool> {
        let row = [(activity_id.to_owned(), date, raw.to_owned())];
        self.store_bodies_with_metrics_and(&row, true, |db| {
            // The body came from intervals.icu under the census row's id, so the
            // ride is linked by it, as the sync's page store links one.
            if !census.id.is_empty() {
                super::super::ride_sources::link_intervals(
                    db,
                    activity_id,
                    &census.id,
                    chrono::Utc::now().timestamp(),
                )?;
            }
            let (Some(athlete_id), Some(version)) = (athlete_id, census.icu_sync_date.as_deref())
            else {
                return Ok(false);
            };
            let fetched: Option<Option<String>> = db
                .query_row(
                    "SELECT fetched_sync_date FROM activity_census
                     WHERE athlete_id = ?1 AND intervals_id = ?2",
                    params![athlete_id, census.id],
                    |r| r.get(0),
                )
                .optional()?;
            let moved = matches!(fetched, Some(Some(ref at)) if at != version);
            if moved {
                let dropped = db.execute(
                    &format!(
                        "DELETE FROM interval_bodies WHERE activity_id = ?1 AND NOT ({})",
                        super::super::file_track_checks::laps_from_file_of("?1")
                    ),
                    params![activity_id],
                )?;
                if dropped > 0 {
                    super::super::ride_parts::clear(db, activity_id, Part::Laps)?;
                }
            }
            db.execute(
                "INSERT INTO activity_census
                     (athlete_id, intervals_id, start_date_local, created, icu_sync_date,
                      has_latlng, has_series, fetched_sync_date)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?5)
                 ON CONFLICT(athlete_id, intervals_id) DO UPDATE SET
                     start_date_local =
                         COALESCE(excluded.start_date_local, activity_census.start_date_local),
                     created = COALESCE(excluded.created, activity_census.created),
                     icu_sync_date = excluded.icu_sync_date,
                     has_latlng = excluded.has_latlng,
                     has_series = excluded.has_series,
                     fetched_sync_date = excluded.fetched_sync_date",
                params![
                    athlete_id,
                    census.id,
                    census.start_date_local,
                    census.created,
                    version,
                    census.has_latlng,
                    census.has_series
                ],
            )?;
            reopen_changed_answers(db)?;
            Ok(moved)
        })
    }

    /// Place one pushed intervals.icu activity through the ride door, as the
    /// sync's page store places each activity no row claims, and answer the key
    /// the library holds it under.
    ///
    /// A row that already holds the ride, a health session, a phone recording
    /// or a Garmin original, is given the id, so the body lands on that row
    /// rather than on a twin keyed by the id. A body with no start cannot be
    /// compared to anything and keeps the id.
    pub fn place_pushed_activity(&mut self, upstream_id: &str, raw: &str) -> SqlResult<String> {
        if let Some(key) = super::super::ride_sources::intervals_holder(&self.db, upstream_id)? {
            return Ok(key);
        }
        let start = serde_json::from_str::<serde_json::Value>(raw)
            .ok()
            .and_then(|body| {
                crate::net::sync::start_date_to_timestamp(
                    body.get("start_date_local").and_then(|v| v.as_str()),
                )
            });
        let Some(date) = start else {
            return Ok(upstream_id.to_string());
        };
        let incoming = [super::super::garmin_link::IncomingActivity {
            upstream_id,
            date,
            raw,
        }];
        crate::persistence::begin_write_txn(&self.db)?;
        let placed = super::super::garmin_link::place_incoming(&self.db, &incoming)
            .and_then(|_| super::super::ride_sources::library_key(&self.db, upstream_id));
        match placed {
            Ok(key) => {
                crate::persistence::commit_write_txn(&self.db)?;
                Ok(key)
            }
            Err(error) => {
                crate::persistence::rollback_write_txn(&self.db);
                Err(error)
            }
        }
    }

    /// Store bodies intervals.icu sent and their metrics, then run `inside` before the commit, so
    /// whatever it writes lands or rolls back with them.
    fn store_bodies_with_metrics_and<T>(
        &mut self,
        rows: &[(String, i64, String)],
        keep_arrival: bool,
        inside: impl FnOnce(&rusqlite::Connection) -> SqlResult<T>,
    ) -> SqlResult<T> {
        let carried: Vec<String> = rows
            .iter()
            .map(|(id, _, raw)| with_file_figures(&self.db, id, raw))
            .collect::<SqlResult<_>>()?;
        let metrics: Vec<ActivityMetrics> = rows
            .iter()
            .zip(&carried)
            .map(|((id, date, _), raw)| metrics_from_body(raw, *date, id))
            .collect::<SqlResult<_>>()?;
        let upsert = if keep_arrival {
            "INSERT INTO activity_bodies (activity_id, date, raw, updated_at)
             VALUES (?1, ?2, ?3, strftime('%s', 'now'))
             ON CONFLICT(activity_id) DO UPDATE SET date = excluded.date, raw = excluded.raw"
        } else {
            "INSERT INTO activity_bodies (activity_id, date, raw, updated_at)
             VALUES (?1, ?2, ?3, strftime('%s', 'now'))
             ON CONFLICT(activity_id) DO UPDATE SET
                 date=excluded.date, raw=excluded.raw, updated_at=excluded.updated_at"
        };
        crate::persistence::begin_write_txn(&self.db)?;
        let mut kept = vec![false; rows.len()];
        let mut settled: Vec<(String, String)> = Vec::new();
        let result = (|| {
            for (((id, date, raw), carried), keeps) in
                rows.iter().zip(&carried).zip(kept.iter_mut())
            {
                *keeps = super::super::activity_held_back::keeps_stored_body(&self.db, id, raw)?;
                if *keeps {
                    super::super::activity_held_back::sync_from_body(&self.db, id, raw)?;
                    continue;
                }
                self.db.execute(upsert, params![id, date, carried])?;
                super::super::body_check::stamp(&self.db, id)?;
                stamp_body_served(&self.db, id, carried)?;
                ride_metrics::take_served_figures(&self.db, id)?;
            }
            let written: Vec<&ActivityMetrics> = metrics
                .iter()
                .zip(&kept)
                .filter(|(_, keeps)| !**keeps)
                .map(|(metric, _)| metric)
                .collect();
            self.write_activity_metrics(&written, true)?;
            for metric in &written {
                if let Some(sport) =
                    super::edits::join_sport_of_held_session(&self.db, &metric.activity_id)?
                {
                    settled.push((metric.activity_id.clone(), sport));
                }
            }
            let answer = inside(&self.db)?;
            super::super::plan_pairs::claim_returned(&self.db)?;
            crate::persistence::commit_write_txn(&self.db)?;
            Ok(answer)
        })();
        let answer = match result {
            Ok(answer) => answer,
            Err(error) => {
                crate::persistence::rollback_write_txn(&self.db);
                return Err(error);
            }
        };
        for (mut metric, keeps) in metrics.into_iter().zip(kept) {
            if !keeps {
                if let Some((_, sport)) = settled.iter().find(|(id, _)| *id == metric.activity_id) {
                    metric.sport_type = sport.clone();
                }
                self.cache_metrics(metric);
            }
        }
        self.invalidate_perf_cache();
        Ok(answer)
    }

    /// Store a fetched page and advance its census versions in one transaction.
    ///
    /// Each activity no row claims yet is placed through the ride door, so it
    /// lands on the row that already holds its ride. Answers how many were
    /// stored on their own because several rows held the same ride.
    pub fn store_synced_activity_bodies(
        &mut self,
        athlete_id: &str,
        rows: &[(String, i64, String)],
        upstream_ids: &[String],
        metrics: Vec<ActivityMetrics>,
    ) -> SqlResult<usize> {
        self.store_synced_activity_bodies_counted(athlete_id, rows, upstream_ids, metrics)
            .map(|stored| stored.ambiguous)
    }

    /// As `store_synced_activity_bodies`, and also says how many stored
    /// bodies the page changed: rows that held a body before and hold a
    /// different one after. A rewrite with the same body is not a change.
    pub fn store_synced_activity_bodies_counted(
        &mut self,
        athlete_id: &str,
        rows: &[(String, i64, String)],
        upstream_ids: &[String],
        metrics: Vec<ActivityMetrics>,
    ) -> SqlResult<StoredBodies> {
        self.store_synced_activity_bodies_in_run(athlete_id, rows, upstream_ids, metrics, None)
    }

    /// As [`Self::store_synced_activity_bodies_counted`] for a run: the figure
    /// changes the page writes carry the run's key.
    pub(crate) fn store_synced_activity_bodies_in_run(
        &mut self,
        athlete_id: &str,
        rows: &[(String, i64, String)],
        upstream_ids: &[String],
        mut metrics: Vec<ActivityMetrics>,
        run_key: Option<&crate::persistence::job_runs::RunKey>,
    ) -> SqlResult<StoredBodies> {
        if rows.len() != upstream_ids.len() || rows.len() != metrics.len() {
            return Err(rusqlite::Error::InvalidParameterName(
                "synced activity page lengths differ".into(),
            ));
        }
        let mut rows = rows.to_vec();
        crate::persistence::begin_write_txn(&self.db)?;
        if let Some(key) = run_key
            && let Err(error) = crate::persistence::job_runs::hold_run_key(&self.db, key)
        {
            crate::persistence::rollback_write_txn(&self.db);
            return Err(error);
        }
        let mut orphans: Vec<String> = Vec::new();
        let mut ambiguous = 0;
        let mut changed = 0usize;
        let mut added: Vec<String> = Vec::new();
        let mut changed_ids: Vec<String> = Vec::new();
        let result = (|| {
            // The keys were chosen before this write took the lock, and an
            // upload can claim an id in between. The claim is read again under
            // the lock, so a page never stores a second row beside the one
            // that holds the id, and a copy an earlier page left beside it goes.
            let mut claims = self.claimed_keys_of(upstream_ids)?;
            let unclaimed: Vec<super::super::garmin_link::IncomingActivity<'_>> = rows
                .iter()
                .zip(upstream_ids)
                .filter(|(_, upstream_id)| !claims.contains_key(*upstream_id))
                .map(
                    |((_, date, raw), upstream_id)| super::super::garmin_link::IncomingActivity {
                        upstream_id,
                        date: *date,
                        raw,
                    },
                )
                .collect();
            let placed = super::super::garmin_link::place_incoming(&self.db, &unclaimed)?;
            drop(unclaimed);
            ambiguous = placed.ambiguous;
            claims.extend(placed.linked);
            for (index, upstream_id) in upstream_ids.iter().enumerate() {
                let Some(claimed) = claims.get(upstream_id) else {
                    continue;
                };
                rows[index].0 = claimed.clone();
                metrics[index].activity_id = claimed.clone();
                if claimed != upstream_id && drop_trackless_copy(&self.db, upstream_id, claimed)? {
                    orphans.push(upstream_id.clone());
                }
            }
            // A stub says nothing about a ride whose row keeps a body of its
            // own, so that row keeps its body and its figures.
            let keeps_body: Vec<bool> = rows
                .iter()
                .map(|(key, _, raw)| {
                    super::super::activity_held_back::keeps_stored_body(&self.db, key, raw)
                })
                .collect::<SqlResult<_>>()?;
            let stored_detail = detail_body_present("activity_bodies.raw");
            let incoming_detail = detail_body_present("excluded.raw");
            let mut body = self.db.prepare(&format!(
                "INSERT INTO activity_bodies (activity_id, date, raw, updated_at)
                 VALUES (?1, ?2, ?3, strftime('%s', 'now'))
                 ON CONFLICT(activity_id) DO UPDATE SET
                    date = excluded.date,
                    raw = CASE WHEN ({stored_detail}) AND NOT ({incoming_detail})
                         AND EXISTS (SELECT 1 FROM activity_census c
                                     WHERE c.athlete_id = ?4 AND c.intervals_id = ?5
                                       AND c.fetched_sync_date IS NOT NULL
                                       AND NOT ({changed}))
                         THEN activity_bodies.raw ELSE excluded.raw END,
                    updated_at = excluded.updated_at",
                changed = CENSUS_ROW_CHANGED.as_str()
            ))?;
            let mut invalidate = self.db.prepare(&format!(
                "DELETE FROM interval_bodies WHERE activity_id = ?3
                 AND NOT ({file_laps})
                 AND EXISTS (SELECT 1 FROM activity_census c
                             WHERE c.athlete_id = ?1 AND c.intervals_id = ?2
                               AND c.fetched_sync_date IS NOT NULL
                               AND ({changed}))",
                file_laps = super::super::file_track_checks::laps_from_file_of("?3"),
                changed = CENSUS_ROW_CHANGED.as_str()
            ))?;
            let mut mark = self.db.prepare(&format!(
                "UPDATE activity_census SET fetched_sync_date = {version_mark}
                 WHERE athlete_id = ?1 AND intervals_id = ?2",
                version_mark = census_fetch_mark("icu_sync_date")
            ))?;
            let mut newly_held_back = 0u32;
            let account = super::super::ride_sources::account_for(
                &self.db,
                crate::persistence::SourceKind::Intervals,
            )?;
            let mut keeps_body = keeps_body;
            for (index, (((local_id, date, raw), upstream_id), keeps)) in rows
                .iter()
                .zip(upstream_ids)
                .zip(keeps_body.clone())
                .enumerate()
            {
                super::super::ride_sources::record(
                    &self.db,
                    local_id,
                    crate::persistence::SourceKind::Intervals,
                    &account,
                    upstream_id,
                    chrono::Utc::now().timestamp(),
                )?;
                // A ride two intervals.icu copies hold shows the one copy the
                // engine asks about, so the other copy's body leaves it alone.
                let other_copy = super::super::ride_sources::named_upstream(&self.db, local_id)
                    .is_some_and(|named| named != *upstream_id);
                keeps_body[index] = keeps || other_copy;
                if !keeps && !other_copy {
                    let before = stored_raw(&self.db, local_id)?;
                    let had_served = super::super::ride_parts::origin_of(
                        &self.db,
                        local_id,
                        Part::ServerFigures,
                    )?
                    .is_some();
                    // The figures a joined file gave the stored body ride onto
                    // the served one, as every other served write carries them.
                    let carried = with_file_figures(&self.db, local_id, raw)?;
                    body.execute(params![local_id, date, carried, athlete_id, upstream_id])?;
                    let after = stored_raw(&self.db, local_id)?;
                    if had_served
                        && let (Some(before), Some(after)) = (&before, &after)
                        && before != after
                    {
                        super::history::note_figure_changes(
                            &self.db,
                            local_id,
                            before,
                            after,
                            super::history::Cause::Served,
                            None,
                        )?;
                    }
                    match before {
                        None => added.push(local_id.clone()),
                        Some(before) if after.as_ref().is_some_and(|after| *after != before) => {
                            changed += 1;
                            changed_ids.push(local_id.clone());
                        }
                        Some(_) => {}
                    }
                    // The row's figures are those of the body now stored, which
                    // is the kept detail or the served one with the file's
                    // figures, and not the list record's alone.
                    if let Some(after) = after.as_deref().filter(|after| *after != raw.as_str())
                        && let Ok(own) = metrics_from_body(after, *date, local_id)
                    {
                        metrics[index] = own;
                    }
                    super::super::body_check::stamp(&self.db, local_id)?;
                    stamp_body_served(&self.db, local_id, &carried)?;
                    ride_metrics::take_served_figures(&self.db, local_id)?;
                    if super::super::activity_held_back::sync_from_body(&self.db, local_id, raw)? {
                        newly_held_back += 1;
                    }
                }
                if keeps {
                    super::super::activity_held_back::sync_from_body(&self.db, local_id, raw)?;
                }
                if invalidate.execute(params![athlete_id, upstream_id, local_id])? > 0 {
                    super::super::ride_parts::clear(&self.db, local_id, Part::Laps)?;
                }
            }
            drop(body);
            drop(invalidate);
            super::super::plan_pairs::claim_returned(&self.db)?;
            super::super::activity_held_back::add_to_last_download(&self.db, newly_held_back)?;
            let written: Vec<bool> = keeps_body.iter().map(|keeps| !keeps).collect();
            metrics = std::mem::take(&mut metrics)
                .into_iter()
                .zip(&written)
                .filter_map(|(metric, write)| write.then_some(metric))
                .collect();
            self.write_activity_metrics(&metrics.iter().collect::<Vec<_>>(), true)?;
            for metric in &mut metrics {
                if let Some(sport) =
                    super::edits::join_sport_of_held_session(&self.db, &metric.activity_id)?
                {
                    metric.sport_type = sport;
                }
            }
            // The page has replaced what it names, so what is still marked as
            // Veloq's in a library that now holds intervals.icu goes.
            metrics.extend(self.drop_veloq_figures()?);
            for upstream_id in upstream_ids {
                mark.execute(params![athlete_id, upstream_id])?;
            }
            Ok(())
        })();
        let result = match result.and_then(|()| match run_key {
            Some(_) => crate::persistence::job_runs::release_run_key(&self.db),
            None => Ok(()),
        }) {
            Ok(()) => crate::persistence::commit_write_txn(&self.db),
            Err(error) => {
                crate::persistence::rollback_write_txn(&self.db);
                Err(error)
            }
        };
        result?;
        for orphan in &orphans {
            self.activity_metrics.remove(orphan);
        }
        for metric in metrics {
            self.cache_metrics(metric);
        }
        // A leg the page brought may complete a race stored before it.
        self.settle_covered_races();
        self.invalidate_perf_cache();
        Ok(StoredBodies {
            ambiguous,
            changed,
            added,
            changed_ids,
        })
    }

    /// One activity's untyped body, or None when the engine has not got it.
    ///
    /// `activity_bodies` is keyed by the id, so this is a primary-key lookup.
    /// The window read below is for the feed, which wants a page; a caller
    /// after a single activity that scans that page and parses every body to
    /// find one id does the whole window's JSON work in JavaScript.
    pub fn get_activity_body(&self, activity_id: &str) -> Option<String> {
        pooled::activity_body(&self.db, activity_id).ok().flatten()
    }

    /// Untyped activity bodies over an inclusive timestamp window, newest
    /// first to match the order intervals.icu returns and the feed renders.
    pub fn get_activity_bodies(&self, oldest_ts: i64, newest_ts: i64) -> SqlResult<Vec<String>> {
        pooled::activity_bodies(&self.db, oldest_ts, newest_ts)
    }

    /// Every stored body whose activity has no `activity_metrics` row, as
    /// `(activity_id, date, raw)`.
    ///
    /// The sync writes both tables in one closure and only warns when the
    /// metrics half fails, so an activity can hold a body and no metrics row.
    /// It is then absent from every aggregate reading `activity_metrics`, which
    /// is the whole Health tab, until an unrelated resync carries it again.
    /// This is what the repair sweep reads. Ordinarily it answers nothing, so
    /// the cost is the anti-join and no rows.
    pub fn activity_bodies_without_metrics(&self) -> SqlResult<Vec<(String, i64, String)>> {
        super::super::fitness::bodies_without_metrics(&self.db)
    }
}

/// What a stored page did beyond writing its rows.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StoredBodies {
    /// Activities stored on their own because several rows held the same ride.
    pub ambiguous: usize,
    /// Stored bodies the page replaced with a different body.
    pub changed: usize,
    /// The keys the page inserted, which held no body before.
    pub added: Vec<String>,
    /// The keys whose stored body the page replaced with a different one.
    pub changed_ids: Vec<String>,
}

fn stored_raw(conn: &rusqlite::Connection, activity_id: &str) -> SqlResult<Option<String>> {
    use rusqlite::OptionalExtension;
    conn.query_row(
        "SELECT raw FROM activity_bodies WHERE activity_id = ?1",
        [activity_id],
        |row| row.get(0),
    )
    .optional()
}
