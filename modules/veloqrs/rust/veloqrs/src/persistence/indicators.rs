//! Activity indicators: materialised PR and trend badges.
//!
//! Computed once after sync/detection, stored in `activity_indicators` table.
//! Section badges are read from this table; route highlights are computed on read.

use crate::persistence::schema_info;
use crate::poison::RecoverRw;
use rusqlite::{OptionalExtension, Result as SqlResult, params};
use std::collections::{HashMap, HashSet};

use super::{PersistentEngine, codec};

/// A traversal has to beat, or miss, the running average by this fraction
/// before the feed card calls it a move. Matches the section ranking deadband.
const TREND_DEADBAND: f64 = 0.02;

/// Bump this when the indicator computation algorithm changes.
/// On next open, a version mismatch triggers a full clean recompute.
const INDICATOR_ALGORITHM_VERSION: i32 = 7;

#[cfg(test)]
thread_local! {
    /// Sections the badge passes on this thread have worked out, for tests
    /// that pin how much a writer recomputes.
    static SECTIONS_REWRITTEN: std::cell::Cell<u64> = const { std::cell::Cell::new(0) };
}

/// Sections the badge passes on this thread have worked out since the last
/// call, then zero.
#[cfg(test)]
pub(crate) fn take_sections_rewritten() -> u64 {
    SECTIONS_REWRITTEN.with(|n| n.replace(0))
}

/// `schema_info.key` of the stamp every write that can move the name a
/// section's badges carry sets afresh (`ensure_shown_names_stamp`).
pub(crate) const SHOWN_NAMES_STAMP_KEY: &str = "shown_names_stamp";

/// `schema_info.key` of the stamp and the section word the badges' names were
/// last compared under.
const BADGE_NAMES_CHECKED_KEY: &str = "badge_names_checked";

/// Move the shown-names stamp, for a write that moves a name where no trigger
/// sees it.
pub(crate) fn move_shown_names_stamp(conn: &rusqlite::Connection) -> SqlResult<()> {
    conn.execute(
        "UPDATE schema_info SET value = hex(randomblob(8)) WHERE key = ?",
        params![SHOWN_NAMES_STAMP_KEY],
    )
    .map(|_| ())
}

/// The sections a write marked, held by this connection until their badges
/// are rewritten. The ranking refresh clears its marks as a write commits, so
/// the badge pass that follows a detection or a regroup would otherwise find
/// nothing to say which sections changed. Temporary, because the badges are
/// current whenever the process that wrote the marks is the one that rewrites
/// them, and a process that ended between the two leaves them for the next
/// whole pass.
pub(crate) fn ensure_owed_table(conn: &rusqlite::Connection) -> SqlResult<()> {
    conn.execute_batch(
        "CREATE TEMP TABLE IF NOT EXISTS indicator_owed (section_id TEXT PRIMARY KEY)",
    )
}

impl PersistentEngine {
    /// Recompute all activity indicators (PRs and trends) from scratch.
    ///
    /// Called after:
    /// - `apply_sections()` (section detection finished)
    /// - Route grouping completes
    /// - Activity exclude/include changes
    /// - Data expansion (more history synced)
    ///
    /// Algorithm:
    /// 1. Clear the table
    /// 2. For each (section, direction) pair: find PR + compute per-activity trends
    /// 3. Bulk-insert all indicators
    pub fn recompute_activity_indicators(&self) -> SqlResult<()> {
        self.rewrite_indicators(None)
    }

    /// Rewrite one section's badges and nothing else.
    ///
    /// A record and a trend are earned inside one `(section, direction, sport)`
    /// group, so editing one section cannot move another's. The editors each
    /// touch one section, and the whole-table pass was measured at 31 to 39 ms
    /// of each of them on a 589-activity library.
    ///
    /// The lap-time backfill is skipped here: it is a library-wide read of the
    /// time streams and its result does not depend on which section is being
    /// edited, so it belongs to the passes that run off the UI thread.
    pub fn recompute_indicators_for_section(&self, section_id: &str) -> SqlResult<()> {
        self.rewrite_indicators(Some(section_id))
    }

    /// Rewrite the badges of the sections whose inputs changed since a pass
    /// last judged them, and no others.
    ///
    /// A section is owed when a write marked it for the ranking (the marks
    /// the ranking refresh drains into `indicator_owed`, and any still
    /// standing), when the name its badges carry is not the name it shows now,
    /// or when badges stand for a section no longer visible. The names are
    /// compared only when the shown-names stamp or the section word has moved
    /// since the last comparison, since nothing else moves one. The result equals
    /// a whole pass: a record and a trend are earned inside one
    /// `(section, direction, sport)` group, so a section nothing touched keeps
    /// the rows it has. Laps still untimed are timed first, library-wide, as
    /// the whole pass does, so a lap whose time lands late marks its section
    /// before the owed set is read.
    pub(crate) fn recompute_owed_indicators(&self) -> SqlResult<()> {
        let backfilled = self.backfill_null_lap_times()?;
        if backfilled > 0 {
            log::info!(
                "veloqrs: [indicators] Backfilled metrics for {} section portions from streams",
                backfilled
            );
        }
        ensure_owed_table(&self.db)?;
        let mut owed = std::collections::BTreeSet::<String>::new();
        {
            let mut stmt = self.db.prepare(
                "SELECT section_id FROM temp.indicator_owed
                 UNION SELECT section_id FROM section_rank_dirty
                 UNION SELECT section_id FROM section_activities
                       WHERE activity_id IN (SELECT activity_id FROM section_rank_dirty_activity)",
            )?;
            for id in stmt.query_map([], |r| r.get::<_, String>(0))? {
                owed.insert(id?);
            }
        }
        // Read before the names, so a write landing during the comparison
        // leaves a stamp this pass did not record.
        let names_at = schema_info::get(&self.db, SHOWN_NAMES_STAMP_KEY)?
            .map(|stamp| format!("{stamp} {}", super::name_words::get_section_word()));
        let names_moved =
            names_at.is_none() || schema_info::get(&self.db, BADGE_NAMES_CHECKED_KEY)? != names_at;
        if names_moved {
            let stored: Vec<(String, String)> = self
                .db
                .prepare("SELECT DISTINCT target_id, target_name FROM activity_indicators")?
                .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?
                .collect::<SqlResult<_>>()?;
            let names =
                self.load_section_names(&self.db, stored.iter().map(|(id, _)| id.as_str()))?;
            for (id, stored) in stored {
                if names.get(&id).map(String::as_str).unwrap_or("") != stored {
                    owed.insert(id);
                }
            }
        }
        for id in &owed {
            self.rewrite_indicators(Some(id))?;
        }
        self.db.execute("DELETE FROM temp.indicator_owed", [])?;
        if names_moved && let Some(names_at) = names_at {
            schema_info::set(&self.db, BADGE_NAMES_CHECKED_KEY, &names_at)?;
        }
        Ok(())
    }

    fn rewrite_indicators(&self, only_section: Option<&str>) -> SqlResult<()> {
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs() as i64)
            .unwrap_or(0);

        if only_section.is_none() {
            // Fill missing lap time and sensor means from stored streams.
            let backfilled = self.backfill_null_lap_times()?;
            if backfilled > 0 {
                log::info!(
                    "veloqrs: [indicators] Backfilled metrics for {} section portions from streams",
                    backfilled
                );
            }
        } else {
            // An edit writes its rows untimed, and the badges are earned on
            // time. Only this section's rows are read.
            self.time_untimed_laps(only_section, false);
        }

        // A writer that refreshes badges runs inside its own write
        // transaction, so the pass nests as a savepoint there and owns the
        // transaction otherwise.
        #[cfg(test)]
        {
            let worked = match only_section {
                Some(_) => 1,
                None => self
                    .db
                    .query_row(
                        "SELECT COUNT(*) FROM sections WHERE disabled = 0 AND superseded_by IS NULL",
                        [],
                        |r| r.get::<_, i64>(0).map(|n| n as u64),
                    )
                    .unwrap_or(0),
            };
            SECTIONS_REWRITTEN.with(|n| n.set(n.get() + worked));
        }

        super::begin_write_txn(&self.db)?;
        let written = (|| -> SqlResult<usize> {
            let tx = &self.db;
            match only_section {
                Some(id) => tx.execute(
                    "DELETE FROM activity_indicators WHERE target_id = ?",
                    params![id],
                )?,
                None => {
                    // A whole pass settles every section, so nothing is owed.
                    ensure_owed_table(tx)?;
                    tx.execute("DELETE FROM temp.indicator_owed", [])?;
                    tx.execute("DELETE FROM activity_indicators", [])?
                }
            };

            // Section indicators only - route highlights are computed inline
            // from in-memory groups + activity_metrics (no table needed).
            let section_count = self.compute_section_indicators(tx, now, only_section)?;

            // Stamp the algorithm version so we don't recompute until it changes.
            // A scoped pass covers one section, so it cannot claim the table is
            // current: only the whole-table pass earns the stamp.
            //
            // Zero rows is two different things and only one of them is done. A
            // library where nothing qualifies, one outing per section, has been
            // computed correctly and re-running it every open is waste. A library
            // where groups qualify on coverage but no traversal has a time has not
            // been computed at all: on the test handset, 2478 junction rows and 50 sections
            // produced nothing because every `lap_time` and every
            // `activities.distance_meters` was NULL, and the stamp is what stopped
            // the next open retrying once those arrived.
            let mut stamp = only_section.is_none();
            if stamp && section_count == 0 {
                let owed = self.untimed_repeat_groups(tx)?;
                if owed > 0 {
                    log::warn!(
                        "veloqrs: [indicators] Wrote no indicators while {} section group(s) have \
                         repeat traversals with no time; not stamping v{} so the next open retries",
                        owed,
                        INDICATOR_ALGORITHM_VERSION
                    );
                    stamp = false;
                }
            }
            if stamp {
                schema_info::set(
                    tx,
                    "indicator_version",
                    &INDICATOR_ALGORITHM_VERSION.to_string(),
                )?;
            }
            Ok(section_count)
        })();
        let section_count = match written {
            Ok(count) => {
                super::commit_write_txn(&self.db)?;
                count
            }
            Err(error) => {
                super::rollback_write_txn(&self.db);
                return Err(error);
            }
        };

        log::info!(
            "veloqrs: [indicators] Recomputed {} section indicators for {} (v{})",
            section_count,
            only_section.unwrap_or("every section"),
            INDICATOR_ALGORITHM_VERSION
        );

        Ok(())
    }

    /// Bring the indicator table up to the current algorithm, if it is behind.
    ///
    /// Once per open, not once per read. The pass rewrites every row under the
    /// write lock, and the feed reached it from inside a render memo, so the
    /// first paint after any build that bumps the version paid for the whole
    /// library on the JS thread. The version is a build constant: it cannot
    /// move while the process is running, so there is nothing for a read to
    /// re-check.
    ///
    /// Failure is logged, not propagated. Stale indicators are a wrong badge,
    /// and refusing to open the database over one would cost the athlete
    /// everything else.
    pub(super) fn recompute_indicators_if_stale(&self) {
        let stored_version: i32 = schema_info::get_integer(&self.db, "indicator_version")
            .ok()
            .flatten()
            .and_then(|v| i32::try_from(v).ok())
            .unwrap_or(0);

        if stored_version >= INDICATOR_ALGORITHM_VERSION {
            return;
        }

        log::info!(
            "veloqrs: [indicators] Version mismatch (stored={}, current={}) - recomputing",
            stored_version,
            INDICATOR_ALGORITHM_VERSION
        );
        if let Err(e) = self.recompute_activity_indicators() {
            log::warn!("veloqrs: [indicators] Recomputation failed: {}", e);
        }
    }

    /// Groups that would earn badges but for a missing time.
    ///
    /// The pair query in `compute_section_indicators` without its
    /// `lap_time IS NOT NULL` clause, so a non-zero answer beside a
    /// zero-row pass means the input was missing rather than absent: the same
    /// sections, directions and sports, qualifying on coverage and on having
    /// two distinct activities, whose times the pass could not read. Run only on the zero path, so an ordinary
    /// pass pays nothing.
    fn untimed_repeat_groups(&self, tx: &rusqlite::Connection) -> SqlResult<i64> {
        let complete = crate::persistence::records::complete_traversal_sql();
        let sport = crate::persistence::records::activity_sport_sql();
        tx.query_row(
            &format!(
                "SELECT COUNT(*) FROM (
                   SELECT sa.section_id
                   FROM section_activities sa
                   JOIN sections s ON s.id = sa.section_id
                   JOIN activities a ON a.id = sa.activity_id
                   LEFT JOIN activity_metrics am ON am.activity_id = sa.activity_id
                   WHERE sa.excluded = 0
                     AND s.disabled = 0
                     AND s.superseded_by IS NULL
                     AND sa.direction != 'partial'
                     AND ({complete})
                   GROUP BY sa.section_id, sa.direction, {sport}
                   HAVING COUNT(DISTINCT sa.activity_id) >= 2
                 )"
            ),
            [],
            |r| r.get(0),
        )
    }

    /// Compute section PRs and trends, insert into activity_indicators.
    /// Returns total number of indicators inserted.
    fn compute_section_indicators(
        &self,
        tx: &rusqlite::Connection,
        now: i64,
        only_section: Option<&str>,
    ) -> SqlResult<usize> {
        // Only measured lap times take part. A pass with no `lap_time` is
        // neither a record nor a rival, the rule the section chart's reader
        // applies, so a badge never rests on a time the chart would not list.
        // Pairs with 2+ non-excluded activities. Counting rows would let one
        // lapped session qualify against itself.
        //
        // PR completeness rules (apply to both the pair list AND the per-pair
        // traversal scan below):
        //  - Skip "partial" direction rows. A partial overlap only covers part
        //    of the section, so its lap_time is for that fragment, not a full
        //    traversal. Without this filter, a 200m partial of a 2km section
        //    can show up as a "PR" of 1:24 in feed badges.
        //  - Skip rows that span too little of the section, the same rule
        //    `covers_enough_for_record` applies in Rust, written once here as
        //    `complete_traversal_sql()` so the two cannot drift.
        //  - Group by sport. A record and a trend are earned against the same
        //    sport's efforts, so shared ground carries one of each per sport.
        //    The sport is the synced one, `activity_sport_sql()`, the sport
        //    the section ledger and the ranking judge the same lap under.
        let complete = crate::persistence::records::complete_traversal_sql();
        let sport = crate::persistence::records::activity_sport_sql();
        // One section's pass names it in the statement itself: an `? IS NULL
        // OR` guard keeps the planner off the section's index, and the pass
        // then reads every section's laps to badge one.
        let scope = if only_section.is_some() {
            "AND sa.section_id = ?1"
        } else {
            ""
        };
        let pair_sql = format!(
            "SELECT sa.section_id, sa.direction, {sport}, COUNT(DISTINCT sa.activity_id) as cnt
             FROM section_activities sa
             JOIN sections s ON s.id = sa.section_id
             JOIN activities a ON a.id = sa.activity_id
             LEFT JOIN activity_metrics am ON am.activity_id = sa.activity_id
             WHERE sa.excluded = 0
               AND sa.lap_time IS NOT NULL
               AND s.disabled = 0
               AND s.superseded_by IS NULL
               AND sa.direction != 'partial'
               AND ({complete})
               {scope}
             GROUP BY sa.section_id, sa.direction, {sport}
             HAVING cnt >= 2"
        );

        let mut pair_stmt = tx.prepare(&pair_sql)?;

        let pairs: Vec<(String, String, String)> = pair_stmt
            .query_map(rusqlite::params_from_iter(only_section), |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                ))
            })?
            .filter_map(|r| r.ok())
            .collect();

        if pairs.is_empty() {
            return Ok(0);
        }

        // The names of the sections the pairs belong to, read once
        let section_names = self.load_section_names(
            tx,
            pairs.iter().map(|(section_id, _, _)| section_id.as_str()),
        )?;

        let mut insert_stmt = tx.prepare(
            "INSERT OR REPLACE INTO activity_indicators
             (activity_id, indicator_type, target_id, target_name, direction, lap_time, trend, computed_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        )?;

        let mut total = 0;

        // For each (section, direction, sport) group: traversals ordered by date,
        // then by id, so rides that started at the same second are judged in an
        // order no restore or arrival can change.
        // Same completeness filter as the pair query above so the per-traversal
        // best matches what `get_section_performances_filtered` produces.
        let traversal_sql = format!(
            "SELECT sa.activity_id, sa.lap_time, sa.projected_m
             FROM section_activities sa
             JOIN activities a ON a.id = sa.activity_id
             LEFT JOIN activity_metrics am ON am.activity_id = sa.activity_id
             JOIN sections s ON s.id = sa.section_id
             WHERE sa.section_id = ?
               AND sa.direction = ?
               AND {sport} = ?
               AND sa.excluded = 0
               AND sa.lap_time IS NOT NULL
               AND sa.direction != 'partial'
               AND ({complete})
             ORDER BY a.start_date ASC, a.id ASC"
        );
        let mut traversal_stmt = tx.prepare(&traversal_sql)?;

        for (section_id, direction, sport_type) in &pairs {
            let passes: Vec<(String, f64, bool)> = traversal_stmt
                .query_map(params![section_id, direction, sport_type], |row| {
                    let time: Option<f64> = row.get(1)?;
                    Ok((
                        row.get::<_, String>(0)?,
                        time.unwrap_or(0.0),
                        crate::persistence::sections::lap_timing::is_estimated(row.get(2)?),
                    ))
                })?
                .filter_map(|r| r.ok())
                .filter(|(_, t, _)| *t > 0.0)
                .collect();

            // One badge per activity, earned by its fastest pass. The indicator
            // key is `(activity_id, indicator_type, target_id, direction)`, and
            // the running average below compares activities, not laps. First
            // appearance sets the order, keeping the sequence chronological.
            let mut traversals: Vec<(String, f64)> = Vec::new();
            let mut seen: HashMap<&str, usize> = HashMap::new();
            for (activity_id, time, _) in &passes {
                match seen.get(activity_id.as_str()) {
                    Some(&i) => {
                        if *time < traversals[i].1 {
                            traversals[i].1 = *time;
                        }
                    }
                    None => {
                        seen.insert(activity_id.as_str(), traversals.len());
                        traversals.push((activity_id.clone(), *time));
                    }
                }
            }

            if traversals.len() < 2 {
                continue;
            }

            // The best and the second best, so each traversal can be judged
            // against the best of the others rather than against a set it is
            // itself in. A tie at the best leaves both facing that time.
            //
            // Only the passes that may stand for a record are judged: an
            // estimated pass is the best only in a direction with no other.
            let mut record_times: HashMap<&str, f64> = HashMap::new();
            for (activity_id, time, _) in
                crate::persistence::records::standing_tier(passes.iter().collect(), |p| p.2)
            {
                let fastest = record_times.entry(activity_id.as_str()).or_insert(*time);
                *fastest = fastest.min(*time);
            }
            let (best_time, second_best_time) =
                crate::persistence::records::best_two(record_times.values().copied());

            let section_name = section_names.get(section_id).cloned().unwrap_or_default();

            // Compute running-average trend for each traversal
            let mut running_sum = 0.0f64;
            for (count, (activity_id, lap_time)) in traversals.iter().enumerate() {
                let record_time = record_times.get(activity_id.as_str()).copied();
                let is_pr = record_time.is_some_and(|time| {
                    let rival =
                        crate::persistence::records::rival_of(time, best_time, second_best_time);
                    crate::persistence::records::is_personal_record(time, rival)
                });

                let trend: i8 = if count == 0 {
                    0
                } else {
                    let avg = running_sum / count as f64;
                    crate::stats::trend::classify_time(avg, *lap_time, TREND_DEADBAND).unwrap_or(0)
                };

                // PR forces trend to 1 (improving by definition)
                let effective_trend = if is_pr { 1 } else { trend };

                if is_pr {
                    insert_stmt.execute(params![
                        activity_id,
                        "section_pr",
                        section_id,
                        &section_name,
                        direction,
                        record_time.unwrap_or(*lap_time),
                        effective_trend,
                        now,
                    ])?;
                    total += 1;
                }

                if is_pr || trend != 0 {
                    insert_stmt.execute(params![
                        activity_id,
                        "section_trend",
                        section_id,
                        &section_name,
                        direction,
                        lap_time,
                        trend, // original trend, not effective_trend
                        now,
                    ])?;
                    total += 1;
                }

                running_sum += lap_time;
            }
        }

        Ok(total)
    }

    /// The names `section_ids` show, each looked up by its id. A section with
    /// no name to show is left out.
    ///
    /// Corridor names outrank row names on auto sections, and a section with
    /// no name shows its numbered label, so the section-PR chips and
    /// notification bodies built from these show the name every screen does.
    /// A disabled section's own row name is not one of them.
    fn load_section_names<'a>(
        &self,
        conn: &rusqlite::Connection,
        section_ids: impl Iterator<Item = &'a str>,
    ) -> SqlResult<HashMap<String, String>> {
        self.ensure_named_overlay();
        let overlay = self.named_overlay.read_recover();
        let overlay = &overlay.by_section;
        let mut row_name = conn.prepare_cached(
            "SELECT name FROM sections WHERE id = ? AND name IS NOT NULL AND disabled = 0",
        )?;
        let mut names = HashMap::new();
        for id in section_ids {
            if names.contains_key(id) {
                continue;
            }
            let name = match overlay.get(id) {
                Some(name) => Some(name.clone()),
                None => match super::sections::numbers::unnamed_label(conn, id, overlay) {
                    Some(label) => Some(label),
                    None => row_name
                        .query_row([id], |row| row.get::<_, String>(0))
                        .optional()?,
                },
            };
            if let Some(name) = name {
                names.insert(id.to_owned(), name);
            }
        }
        Ok(names)
    }

    /// Read pre-computed indicators for a batch of activity IDs.
    ///
    /// A read only reads. The version cannot change while the process runs, so
    /// `recompute_indicators_if_stale` settles it once at the open and this
    /// serves whatever is stored.
    pub fn get_activity_indicators(
        &self,
        activity_ids: &[String],
    ) -> Vec<crate::FfiActivityIndicator> {
        pooled::activity_indicators(&self.db, activity_ids)
    }

    /// Backfill the per-lap columns a pass could not fill when it was written.
    ///
    /// Time streams store cumulative timestamps at each GPS point index, so
    /// `lap_time = times[end_index] - times[start_index]`, and the heart rate
    /// series is averaged over the same slice. Both arrive after the apply for
    /// an activity whose streams land later, which is why they are filled here
    /// rather than only at insert.
    ///
    /// Missing lap times remain eligible for later streams. Missing sensor means
    /// are eligible when their series exists. Returns the number of rows updated.
    ///
    /// Only the activities in `lap_backfill_owed` are read, and the pass clears
    /// their marks: a lap it could not fill waits for the write or the stream
    /// that marks its activity again, so a pass costs the same whatever the
    /// size of the library.
    fn backfill_null_lap_times(&self) -> SqlResult<usize> {
        let owed: Vec<String> = self
            .db
            .prepare_cached("SELECT activity_id FROM lap_backfill_owed")?
            .query_map([], |row| row.get(0))?
            .collect::<SqlResult<_>>()?;
        if owed.is_empty() {
            return Ok(0);
        }
        // One commit for the pass: each row on its own is its own fsync under
        // the engine write lock, and a library has thousands of them.
        let tx = crate::persistence::WriteTxn::begin(&self.db)?;
        let updated = self.backfill_owed_laps(&tx)?;
        // The pass's own writes mark the activities it read again, so the
        // marks are cleared after them.
        {
            let mut clear =
                tx.prepare_cached("DELETE FROM lap_backfill_owed WHERE activity_id = ?")?;
            for activity_id in &owed {
                clear.execute([activity_id])?;
            }
        }
        tx.commit()?;
        Ok(updated)
    }

    /// The backfill of the laps of the activities marked owed, inside the
    /// pass's transaction.
    fn backfill_owed_laps(&self, tx: &rusqlite::Connection) -> SqlResult<usize> {
        // A lap whose series a retention prune removed takes the means kept
        // before it.
        tx.execute(
            "UPDATE section_activities SET
                avg_hr = COALESCE(avg_hr, (SELECT k.avg_hr FROM kept_lap_means k
                    WHERE k.activity_id = section_activities.activity_id
                      AND k.direction = section_activities.direction
                      AND k.start_index = section_activities.start_index
                      AND k.end_index = section_activities.end_index)),
                avg_power = COALESCE(avg_power, (SELECT k.avg_power FROM kept_lap_means k
                    WHERE k.activity_id = section_activities.activity_id
                      AND k.direction = section_activities.direction
                      AND k.start_index = section_activities.start_index
                      AND k.end_index = section_activities.end_index))
             WHERE activity_id IN (SELECT activity_id FROM lap_backfill_owed)
               AND (avg_hr IS NULL OR avg_power IS NULL)
               AND EXISTS (SELECT 1 FROM kept_lap_means k
                    WHERE k.activity_id = section_activities.activity_id
                      AND k.direction = section_activities.direction
                      AND k.start_index = section_activities.start_index
                      AND k.end_index = section_activities.end_index)",
            [],
        )?;
        struct PortionRow {
            section_id: String,
            activity_id: String,
            direction: String,
            start_index: u32,
            end_index: u32,
            distance_meters: f64,
            lap_time: Option<f64>,
            avg_hr: Option<f64>,
            avg_power: Option<f64>,
        }
        let portions: Vec<PortionRow> = tx
            .prepare(
                "SELECT sa.section_id, sa.activity_id, sa.direction, sa.start_index, sa.end_index,
                        sa.distance_meters, sa.lap_time, sa.avg_hr, sa.avg_power
                 FROM section_activities sa
                 -- A traversal beginning at the activity's first point is a
                 -- lap like any other. The row to skip is the one the schema
                 -- defaults leave behind, `(0, 0)`, and the half-open end
                 -- already refuses it: a start-index floor refused every lap
                 -- that began at 0 along with it.
                 WHERE sa.activity_id IN (SELECT activity_id FROM lap_backfill_owed)
                   AND ((sa.lap_time IS NULL AND sa.time_empty = 0) OR (sa.avg_hr IS NULL AND sa.hr_empty = 0 AND EXISTS (
                     SELECT 1 FROM activity_streams s
                     WHERE s.activity_id = sa.activity_id AND s.kind = 'heartrate'
                 )) OR (sa.avg_power IS NULL AND sa.power_empty = 0 AND EXISTS (
                     SELECT 1 FROM activity_streams s
                     WHERE s.activity_id = sa.activity_id AND s.kind = 'watts'
                 )))
                   AND sa.end_index > sa.start_index
                 -- One activity's rows together, so its track is read once.
                 ORDER BY sa.activity_id",
            )?
            .query_map([], |row| {
                Ok(PortionRow {
                    section_id: row.get(0)?,
                    activity_id: row.get(1)?,
                    direction: row.get(2)?,
                    start_index: row.get(3)?,
                    end_index: row.get(4)?,
                    distance_meters: row.get(5)?,
                    lap_time: row.get(6)?,
                    avg_hr: row.get(7)?,
                    avg_power: row.get(8)?,
                })
            })?
            .filter_map(|r| r.ok())
            .collect();

        if portions.is_empty() {
            return Ok(0);
        }

        let time_activity_ids: HashSet<String> = portions
            .iter()
            .filter(|p| p.lap_time.is_none())
            .map(|p| p.activity_id.clone())
            .collect();
        let heartrate_activity_ids: HashSet<String> = portions
            .iter()
            .filter(|p| p.avg_hr.is_none())
            .map(|p| p.activity_id.clone())
            .collect();
        let power_activity_ids: HashSet<String> = portions
            .iter()
            .filter(|p| p.avg_power.is_none())
            .map(|p| p.activity_id.clone())
            .collect();

        let mut time_streams: HashMap<String, Vec<u32>> = HashMap::new();
        for activity_id in &time_activity_ids {
            if let Ok(stream) = self.db.query_row(
                "SELECT times FROM time_streams WHERE activity_id = ?",
                [activity_id],
                |row| {
                    let bytes: Vec<u8> = row.get(0)?;
                    let times: Vec<u32> = codec::deserialize(&bytes).map_err(|e| {
                        log::error!("time_streams {activity_id}: times decode failed: {e}");
                        rusqlite::Error::FromSqlConversionFailure(
                            0,
                            rusqlite::types::Type::Blob,
                            e.into(),
                        )
                    })?;
                    Ok(times)
                },
            ) {
                time_streams.insert(activity_id.clone(), stream);
            }
        }

        // One decode per activity rather than one per lap: a busy section has
        // hundreds of rows against the same series.
        let mut heart_rates: HashMap<String, Vec<Option<f64>>> = HashMap::new();
        for activity_id in &heartrate_activity_ids {
            if let Some(series) = self.load_heartrate_series(activity_id) {
                heart_rates.insert(activity_id.clone(), series);
            }
        }
        let mut power_series: HashMap<String, Vec<Option<f64>>> = HashMap::new();
        for activity_id in &power_activity_ids {
            if let Some(series) = self.load_power_series(activity_id) {
                power_series.insert(activity_id.clone(), series);
            }
        }

        if time_streams.is_empty() && heart_rates.is_empty() && power_series.is_empty() {
            return Ok(0);
        }

        let mut updated = 0usize;
        {
            // COALESCE so a column already filled is never rewritten: the row
            // is a candidate while EITHER is null, and the other one stands.
            let mut update_stmt = tx.prepare(
                "UPDATE section_activities
                 SET lap_time = COALESCE(lap_time, ?),
                     lap_pace = COALESCE(lap_pace, ?),
                     projected_m = COALESCE(projected_m, ?),
                     avg_hr = COALESCE(avg_hr, ?),
                     avg_power = COALESCE(avg_power, ?),
                     hr_empty = hr_empty OR ?,
                     power_empty = power_empty OR ?,
                     time_empty = time_empty OR ?
                 WHERE section_id = ? AND activity_id = ? AND start_index = ?",
            )?;
            let mut timer = super::sections::lap_timing::PassTimer::new(
                self,
                portions.iter().map(|p| p.section_id.as_str()),
            );
            for portion in &portions {
                let PortionRow {
                    section_id,
                    activity_id,
                    start_index: start_idx,
                    end_index: end_idx,
                    lap_time: had_time,
                    avg_hr: had_hr,
                    avg_power: had_power,
                    ..
                } = portion;
                let timed = if had_time.is_some() {
                    super::sections::lap_timing::PassTime::default()
                } else {
                    timer.time(
                        time_streams.get(activity_id).map(Vec::as_slice),
                        section_id,
                        activity_id,
                        &super::sections::lap_timing::PassSpan {
                            direction: &portion.direction,
                            start_index: *start_idx,
                            end_index: *end_idx,
                            distance_meters: portion.distance_meters,
                        },
                    )
                };
                let (lap_time, lap_pace, projected_m) = (timed.time, timed.pace, timed.projected_m);
                let avg_hr = if had_hr.is_some() {
                    None
                } else {
                    super::sections::mean_over_traversal(
                        heart_rates.get(activity_id).map(Vec::as_slice),
                        *start_idx,
                        *end_idx,
                    )
                };
                let avg_power = if had_power.is_some() {
                    None
                } else {
                    super::sections::mean_over_traversal(
                        power_series.get(activity_id).map(Vec::as_slice),
                        *start_idx,
                        *end_idx,
                    )
                };
                // A series that was read and held nothing over the traversal
                // is remembered, so the row is not decoded again until a new
                // series of that kind is stored.
                let hr_empty =
                    had_hr.is_none() && avg_hr.is_none() && heart_rates.contains_key(activity_id);
                let power_empty = had_power.is_none()
                    && avg_power.is_none()
                    && power_series.contains_key(activity_id);
                // The same for a stream that cannot time the traversal.
                let time_empty = had_time.is_none()
                    && lap_time.is_none()
                    && time_streams.contains_key(activity_id);
                if lap_time.is_none()
                    && avg_hr.is_none()
                    && avg_power.is_none()
                    && !hr_empty
                    && !power_empty
                    && !time_empty
                {
                    continue;
                }
                update_stmt.execute(params![
                    lap_time,
                    lap_pace,
                    projected_m,
                    avg_hr,
                    avg_power,
                    hr_empty,
                    power_empty,
                    time_empty,
                    section_id,
                    activity_id,
                    start_idx
                ])?;
                if lap_time.is_some() || avg_hr.is_some() || avg_power.is_some() {
                    updated += 1;
                }
            }
        }
        Ok(updated)
    }
}

/// An activity's sections counted by card: a section crossed both ways is one,
/// held at its best standing across the directions (PR, then faster, then
/// slower). A stable trend is a section and in no standing. Indicators of other
/// kinds are not sections.
pub(crate) fn section_counts(
    activity_id: &str,
    indicators: &[crate::FfiActivityIndicator],
) -> crate::FfiActivitySectionCounts {
    use std::collections::HashMap;

    // 2 PR, 1 faster, -1 slower, 0 stable.
    let mut best: HashMap<&str, i8> = HashMap::new();
    for ind in indicators {
        let rank = match ind.indicator_type.as_str() {
            "section_pr" => 2,
            "section_trend" => ind.trend.signum(),
            _ => continue,
        };
        let held = best.entry(ind.target_id.as_str()).or_insert(rank);
        // A stable section (0) holds above a slower one (-1), and sits in no bucket.
        if rank > *held {
            *held = rank;
        }
    }
    let at = |rank: i8| best.values().filter(|&&r| r == rank).count() as u32;
    crate::FfiActivitySectionCounts {
        activity_id: activity_id.to_string(),
        sections: best.len() as u32,
        prs: at(2),
        faster: at(1),
        slower: at(-1),
    }
}

/// The counts of every activity in `activity_ids` that has a section
/// indicator, in the order the ids come.
pub(crate) fn section_counts_of(
    activity_ids: &[String],
    indicators: &[crate::FfiActivityIndicator],
) -> Vec<crate::FfiActivitySectionCounts> {
    activity_ids
        .iter()
        .filter_map(|id| {
            let own: Vec<crate::FfiActivityIndicator> = indicators
                .iter()
                .filter(|i| &i.activity_id == id)
                .cloned()
                .collect();
            let counts = section_counts(id, &own);
            (counts.sections > 0).then_some(counts)
        })
        .collect()
}

/// How many cards the Sections tab lists for these encounters: one per section,
/// whatever directions it was crossed in.
pub(crate) fn encounter_card_count(encounters: &[crate::FfiSectionEncounter]) -> u32 {
    encounters
        .iter()
        .map(|e| e.section_id.as_str())
        .collect::<std::collections::HashSet<_>>()
        .len() as u32
}

/// Indicator reads that need no engine, only its database.
///
/// The engine method above is this same read on the write connection, so a
/// pooled reader and a lock holder cannot answer differently.
pub(crate) mod pooled {
    use rusqlite::Connection;

    /// The indicators recorded against each of `activity_ids`.
    pub(crate) fn activity_indicators(
        conn: &Connection,
        activity_ids: &[String],
    ) -> Vec<crate::FfiActivityIndicator> {
        if activity_ids.is_empty() {
            return vec![];
        }

        let placeholders: String = crate::persistence::sql::question_marks(activity_ids.len());
        let sql = format!(
            "SELECT activity_id, indicator_type, target_id, target_name, direction, lap_time, trend
             FROM activity_indicators
             WHERE activity_id IN ({})",
            placeholders
        );

        let mut stmt = match conn.prepare(&sql) {
            Ok(s) => s,
            Err(e) => {
                log::warn!("veloqrs: [indicators] read failed: {}", e);
                return vec![];
            }
        };

        let params: Vec<&dyn rusqlite::types::ToSql> = activity_ids
            .iter()
            .map(|id| id as &dyn rusqlite::types::ToSql)
            .collect();

        match stmt.query_map(params.as_slice(), |row| {
            let indicator_type: String = row.get(1)?;
            let target_name: String = row.get(3)?;
            let trend: i8 = row.get(6)?;
            Ok(crate::FfiActivityIndicator {
                activity_id: row.get(0)?,
                label: crate::indicator_chip_label(&indicator_type, &target_name, trend),
                indicator_type,
                target_id: row.get(2)?,
                target_name,
                direction: row.get(4)?,
                lap_time: row.get::<_, Option<f64>>(5)?.unwrap_or(0.0),
                trend,
            })
        }) {
            Ok(rows) => rows.filter_map(|r| r.ok()).collect(),
            Err(e) => {
                log::warn!("veloqrs: [indicators] query failed: {}", e);
                vec![]
            }
        }
    }
}

#[cfg(test)]
mod section_count_tests {
    use super::section_counts;
    use crate::FfiActivityIndicator;

    fn indicator(kind: &str, section: &str, direction: &str, trend: i8) -> FfiActivityIndicator {
        FfiActivityIndicator {
            activity_id: "ride".into(),
            indicator_type: kind.into(),
            target_id: section.into(),
            target_name: section.into(),
            direction: direction.into(),
            lap_time: 60.0,
            trend,
            label: String::new(),
        }
    }

    /// Scenario: section A is crossed both ways, a PR forward and a faster trend
    /// in reverse; section B once, slower. Expected behaviour: A counts once, as
    /// a PR, so the chip and the tab agree on two sections.
    #[test]
    fn a_section_crossed_both_ways_counts_once_by_its_best_standing() {
        let counts = section_counts(
            "ride",
            &[
                indicator("section_pr", "A", "same", 1),
                indicator("section_trend", "A", "reverse", 1),
                indicator("section_trend", "B", "same", -1),
            ],
        );
        assert_eq!(
            (counts.sections, counts.prs, counts.faster, counts.slower),
            (2, 1, 0, 1)
        );
    }

    #[test]
    fn faster_beats_slower_across_directions_and_stable_counts_in_no_bucket() {
        let counts = section_counts(
            "ride",
            &[
                indicator("section_trend", "A", "same", -1),
                indicator("section_trend", "A", "reverse", 1),
                indicator("section_trend", "C", "same", 0),
                indicator("route_trend", "R", "same", 1),
            ],
        );
        assert_eq!(
            (counts.sections, counts.prs, counts.faster, counts.slower),
            (2, 0, 1, 0)
        );
    }

    #[test]
    fn no_indicators_count_nothing() {
        let counts = section_counts("ride", &[]);
        assert_eq!(
            (counts.sections, counts.prs, counts.faster, counts.slower),
            (0, 0, 0, 0)
        );
    }

    #[test]
    fn standings_never_exceed_sections() {
        let counts = section_counts(
            "ride",
            &[
                indicator("section_pr", "A", "same", 1),
                indicator("section_pr", "A", "reverse", 1),
                indicator("section_trend", "A", "same", 1),
                indicator("section_trend", "B", "same", 1),
                indicator("section_trend", "C", "same", -1),
            ],
        );
        assert!(counts.prs + counts.faster + counts.slower <= counts.sections);
        assert_eq!((counts.prs, counts.faster, counts.slower), (1, 1, 1));
    }
}

#[cfg(test)]
mod tests {
    use rusqlite::params;

    use super::super::commit_counter;
    use super::PersistentEngine;
    use tracematch::GpsPoint;

    /// One activity with a time stream, in `sections` sections, each portion
    /// with no lap time yet.
    pub(super) fn engine_with_null_laps(sections: usize) -> PersistentEngine {
        let mut engine = PersistentEngine::in_memory().unwrap();
        let coords: Vec<GpsPoint> = (0..8)
            .map(|i| GpsPoint {
                latitude: 46.2 + i as f64 * 0.001,
                longitude: 7.3,
                elevation: None,
            })
            .collect();
        let line = serde_json::to_string(
            &coords
                .iter()
                .map(|p| [p.latitude, p.longitude])
                .collect::<Vec<[f64; 2]>>(),
        )
        .unwrap();
        engine
            .add_activity("a1".to_string(), coords, "Ride".to_string())
            .unwrap();
        engine
            .store_time_stream("a1", &[0, 10, 20, 30, 40, 50, 60, 70])
            .unwrap();
        for s in 0..sections {
            let sid = format!("s{s}");
            engine
                .db
                .execute(
                    "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                        distance_meters, is_user_defined, version, created_at,
                        bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng)
                     VALUES (?, 'auto', ?, 'Ride', ?, 400.0, 0, 1, '2026-01-01T00:00:00Z',
                        46.2, 46.21, 7.3, 7.31)",
                    params![sid, format!("Section {s}"), line],
                )
                .unwrap();
            engine
                .db
                .execute(
                    "INSERT INTO section_activities (section_id, activity_id, direction,
                        start_index, end_index, distance_meters)
                     VALUES (?, 'a1', 'same', 1, 8, 400.0)",
                    params![sid],
                )
                .unwrap();
        }
        engine
    }

    fn null_lap_times(engine: &PersistentEngine) -> i64 {
        engine
            .db
            .query_row(
                "SELECT COUNT(*) FROM section_activities WHERE lap_time IS NULL",
                [],
                |r| r.get(0),
            )
            .unwrap()
    }

    /// Every lap was its own autocommit and its own fsync under the engine
    /// write lock. The whole pass is one transaction.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn backfilling_many_laps_is_one_commit() {
        let mut engine = engine_with_null_laps(12);
        let commits = commit_counter::watch(&mut engine);

        assert_eq!(engine.backfill_null_lap_times().unwrap(), 12);

        assert_eq!(commit_counter::count(&commits), 1);
        assert_eq!(null_lap_times(&engine), 0);
        let lap_time: f64 = engine
            .db
            .query_row(
                "SELECT lap_time FROM section_activities WHERE section_id = 's3'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(lap_time, 70.0); // the section's two gates, the whole track
    }

    /// A portion that runs to the last point of its activity carries the
    /// stream's length as its half-open end, and gets a time like any other.
    #[test]
    fn a_portion_ending_on_the_last_point_gets_a_time() {
        let engine = engine_with_null_laps(1);
        engine
            .db
            .execute(
                "UPDATE section_activities SET end_index = 8 WHERE section_id = 's0'",
                [],
            )
            .unwrap();

        assert_eq!(engine.backfill_null_lap_times().unwrap(), 1);

        let lap_time: f64 = engine
            .db
            .query_row(
                "SELECT lap_time FROM section_activities WHERE section_id = 's0'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(lap_time, 70.0);
    }

    /// The first ride of the morning starts on the section, so its traversal
    /// begins at index 0 of its activity. That is a lap like any other, and
    /// the pass that fills the clock and the effort must see it. The row the
    /// default columns leave behind is `(0, 0)`, and the half-open end already
    /// refuses that one.
    #[test]
    fn a_portion_starting_at_the_first_point_is_filled() {
        let engine = engine_with_null_laps(1);
        engine
            .db
            .execute(
                "UPDATE section_activities SET start_index = 0, end_index = 8
                 WHERE section_id = 's0'",
                [],
            )
            .unwrap();

        assert_eq!(
            engine.backfill_null_lap_times().unwrap(),
            1,
            "a lap beginning at the activity's first point is still a lap"
        );

        let lap_time: f64 = engine
            .db
            .query_row(
                "SELECT lap_time FROM section_activities WHERE section_id = 's0'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(lap_time, 70.0);
    }

    /// The row the schema defaults leave behind is not a traversal, and it
    /// stays out on its own terms rather than on the start index's.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_default_zero_row_is_still_refused() {
        let engine = engine_with_null_laps(1);
        engine
            .db
            .execute(
                "UPDATE section_activities SET start_index = 0, end_index = 0
                 WHERE section_id = 's0'",
                [],
            )
            .unwrap();

        assert_eq!(engine.backfill_null_lap_times().unwrap(), 0);
    }

    /// A second pass finds nothing and writes nothing.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn backfilling_nothing_commits_nothing() {
        let mut engine = engine_with_null_laps(3);
        engine.backfill_null_lap_times().unwrap();
        let commits = commit_counter::watch(&mut engine);

        assert_eq!(engine.backfill_null_lap_times().unwrap(), 0);

        assert_eq!(commit_counter::count(&commits), 0);
    }

    /// A portion whose activity has no stream stays NULL, and the pass still
    /// commits once for the ones it could resolve.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_streamless_portion_stays_null_inside_the_one_commit() {
        let mut engine = engine_with_null_laps(4);
        engine
            .add_activity(
                "a2".to_string(),
                vec![
                    GpsPoint {
                        latitude: 46.3,
                        longitude: 7.4,
                        elevation: None,
                    },
                    GpsPoint {
                        latitude: 46.31,
                        longitude: 7.41,
                        elevation: None,
                    },
                ],
                "Ride".to_string(),
            )
            .unwrap();
        engine
            .db
            .execute(
                "INSERT INTO section_activities (section_id, activity_id, direction,
                    start_index, end_index, distance_meters)
                 VALUES ('s0', 'a2', 'same', 1, 8, 400.0)",
                [],
            )
            .unwrap();
        let commits = commit_counter::watch(&mut engine);

        assert_eq!(engine.backfill_null_lap_times().unwrap(), 4);

        assert_eq!(commit_counter::count(&commits), 1);
        assert_eq!(null_lap_times(&engine), 1);
    }
}

#[cfg(test)]
#[path = "tests/indicators_backfill.rs"]
mod backfill_tests;

#[cfg(test)]
mod same_start_tests {
    use rusqlite::params;

    use super::PersistentEngine;
    use super::tests::engine_with_null_laps;

    /// The section `s0` passed by `a1` a day early in 100 s, then by two rides
    /// that started at the same second, whose traversals are stored in the
    /// order given. One rides the section in 100 s, the other in 90 s.
    fn same_start_library(stored_order: [(&str, f64); 2]) -> PersistentEngine {
        let engine = engine_with_null_laps(1);
        engine
            .db
            .execute(
                "UPDATE section_activities SET lap_time = 100.0, distance_meters = 400.0
                 WHERE activity_id = 'a1'",
                [],
            )
            .unwrap();
        engine
            .db
            .execute(
                "UPDATE activities SET start_date = 1000 WHERE id = 'a1'",
                [],
            )
            .unwrap();
        for (id, lap) in stored_order {
            engine
                .db
                .execute(
                    "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng,
                        start_date)
                     VALUES (?1, 'Ride', 46.2, 46.21, 7.3, 7.31, 90000)",
                    params![id],
                )
                .unwrap();
            engine
                .db
                .execute(
                    "INSERT INTO section_activities (section_id, activity_id, direction,
                        start_index, end_index, distance_meters, lap_time)
                     VALUES ('s0', ?1, 'same', 1, 8, 400.0, ?2)",
                    params![id, lap],
                )
                .unwrap();
        }
        engine.recompute_indicators_for_section("s0").unwrap();
        engine
    }

    fn badges(engine: &PersistentEngine) -> Vec<(String, String, i64)> {
        let mut statement = engine
            .db
            .prepare(
                "SELECT activity_id, indicator_type, trend FROM activity_indicators
                 ORDER BY activity_id, indicator_type",
            )
            .unwrap();
        statement
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap()
    }

    /// Scenario: two rides start at the same second, as an import and its
    /// upstream copy can, and a restore stores their traversals in another
    /// order than the library they were backed up from.
    ///
    /// Expected behaviour: the rides are judged in start order and then by
    /// id, so the trend and record badges are the same whichever row was
    /// stored first.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn rides_with_the_same_start_take_the_same_badges_in_any_stored_order() {
        let by_id = same_start_library([("b-even", 100.0), ("b-fast", 90.0)]);
        let reversed = same_start_library([("b-fast", 90.0), ("b-even", 100.0)]);

        assert_eq!(badges(&reversed), badges(&by_id));
        assert!(
            !badges(&by_id)
                .iter()
                .any(|(id, kind, _)| id == "b-even" && kind == "section_trend"),
            "judged by id, the even ride meets only the first ride's 100 s and holds level"
        );
    }
}
