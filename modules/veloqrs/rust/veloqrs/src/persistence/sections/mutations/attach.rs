//! Attaching new and stored activities to the sections they cross, and matching
//! activities to one section.

use super::*;

impl PersistentEngine {
    /// Cheap post-ingest indexing for one freshly downloaded activity: match it
    /// against existing sections, insert junction rows with portions, regroup
    /// on a worker, and refresh indicators. Does NOT create new sections - a
    /// genuinely new repeated stretch waits for the next full detection run.
    ///
    /// Cost is O(1 activity × M sections) plus a worker schedule, so it
    /// fits inside a background push handler where a full O(N²) detection
    /// cannot.
    pub fn index_new_activity(
        &mut self,
        activity_id: &str,
    ) -> Result<
        (
            IndexActivitySummary,
            Option<super::super::super::regroup::ScheduledRegroup>,
        ),
        String,
    > {
        let mut summary = IndexActivitySummary::default();
        let (matched, portions) = self.attach_activity_junctions(activity_id)?;
        // The push path stores its stream through `store_time_streams_flat`,
        // which leaves the backfill owed, and the attach writes its rows
        // untimed. One activity, so one scan.
        self.backfill_section_performance_cache();
        summary.matched_sections = matched;
        summary.inserted_portions = portions;

        // The worker refreshes indicators when it swaps the new groups.
        let mut scheduled = None;
        if self.groups_dirty && self.detection_enabled() {
            scheduled = self.schedule_regroup();
            summary.regroup_scheduled = scheduled.is_some();
        } else if summary.inserted_portions > 0 {
            self.backfill_section_coverage();
            match self.recompute_activity_indicators() {
                Ok(()) => summary.indicators_recomputed = true,
                Err(e) => log::warn!(
                    "veloqrs: [index_new_activity] indicator recompute failed: {}",
                    e
                ),
            }
        }

        log::info!(
            "veloqrs: [index_new_activity] {} matched {} sections ({} portions, regroup_scheduled={})",
            activity_id,
            summary.matched_sections,
            summary.inserted_portions,
            summary.regroup_scheduled
        );

        Ok((summary, scheduled))
    }

    /// Junction-matching core of the attach tier for an activity whose track
    /// is the one its rows were cut from.
    pub(super) fn attach_activity_junctions(
        &mut self,
        activity_id: &str,
    ) -> Result<(u32, u32), String> {
        self.attach_junctions(activity_id, false)
    }

    /// The sections the activity's track passes, with the portions on each.
    /// Empty when the track is too short or too far from every section.
    pub(in crate::persistence::sections) fn matched_section_portions(
        &self,
        activity_id: &str,
        user_made_only: bool,
    ) -> Vec<(String, Vec<SectionPortion>)> {
        let track = match self.get_gps_track(activity_id) {
            Some(t) if t.len() >= 3 => t,
            _ => return Vec::new(),
        };

        let sport_type = self.sport_of_activity(activity_id);
        let pooled = self.section_config.pool_sports;
        let forced = self.forced_section_ids(activity_id);

        // A cut builds the section's matcher and index before it tests
        // bounds, so a section out of the track's reach is passed over here,
        // on one box for the track, rather than built and then refused.
        let Some(track_bounds) = tracematch::Bounds::from_points(&track) else {
            return Vec::new();
        };
        let config = &self.section_config;

        // Every section's passes up front: get_sections() borrows the
        // in-memory Vec, and the insert loop needs &mut self. The
        // matcher is detection's own and the line is the section's stored
        // line, so the rows attach writes are the rows a fold or a rematch
        // writes over the line the section is stored under.
        self.get_sections()
            .iter()
            .filter(|section| !user_made_only || section.is_user_defined)
            .filter(|section| {
                // Mirror detection's partition, or attach builds a
                // catalogue a re-detect disagrees with.
                pooled || sport_type.as_ref().is_none_or(|s| &section.sport_type == s)
            })
            .filter_map(|section| {
                // A section the athlete attached this ride to by hand keeps
                // the rows the relaxed cut gives it.
                let relaxed = forced.contains(&section.id);
                let reach_m = if relaxed {
                    forced_reach_m(config)
                } else {
                    strict_reach_m(config)
                };
                if !may_reach(&track_bounds, &section.polyline, reach_m) {
                    return None;
                }
                let cut = if relaxed {
                    forced_portions
                } else {
                    compute_section_portions
                };
                #[cfg(test)]
                ATTACH_CUTS.with(|count| count.set(count.get() + 1));
                Some((
                    section.id.clone(),
                    cut(activity_id, &track, &section.polyline, config),
                ))
            })
            .filter(|(_, portions)| !portions.is_empty())
            .collect()
    }

    /// Match one activity against the existing catalogue and (re)write its
    /// junction rows with portions. Never creates sections and never
    /// regroups - callers own the tail. When the track changed, the attach
    /// owns all of the activity's rows: those on any section the new track no
    /// longer passes go too, since nothing else rebuilds a custom or accepted
    /// section's rows. Returns (matched section count, inserted portion count).
    pub(super) fn attach_junctions(
        &mut self,
        activity_id: &str,
        track_changed: bool,
    ) -> Result<(u32, u32), String> {
        self.attach_junctions_scoped(activity_id, track_changed, false)
    }

    /// The attach, limited to the sections the athlete made or accepted when
    /// `user_made_only`. A detect run already writes the rows of the sections
    /// it forms, and it never counts a ride on a section made by hand, so the
    /// rows of those come from here.
    pub(super) fn attach_junctions_scoped(
        &mut self,
        activity_id: &str,
        track_changed: bool,
        user_made_only: bool,
    ) -> Result<(u32, u32), String> {
        let matched = self.matched_section_portions(activity_id, user_made_only);

        if matched.is_empty() && !track_changed {
            return Ok((0, 0));
        }

        // Every portion of this activity reads the same series, so it is read
        // once here rather than once per row inside the insert.
        let heartrate = self.load_heartrate_series(activity_id);
        let power = self.load_power_series(activity_id);
        let mut dropped: Vec<String> = Vec::new();

        // One transaction for the whole activity. Each statement below used to
        // autocommit with its own fsync, under the write lock every reader
        // waits on, and a sync pays that once per stored activity.
        let result = self.in_write_txn(|engine| {
            let mut matched_sections = 0;
            let mut inserted_portions = 0;
            if track_changed {
                dropped = engine.drop_rows_off_the_track(activity_id, &matched)?;
            }
            for (section_id, portions) in &matched {
                matched_sections += 1;

                // Replace any rows a previous run (or a later full detection) left
                // for this pair, so near-duplicate start_index rows can't stack up.
                // The exclusion state is a user decision and rides across the
                // rewrite (whole snapshot: reapplying untouched pairs is a no-op).
                let exclusions = engine.capture_exclusions(section_id);
                engine
                    .db
                    .prepare_cached(
                        "DELETE FROM section_activities WHERE section_id = ? AND activity_id = ?",
                    )
                    .and_then(|mut stmt| stmt.execute(params![section_id, activity_id]))
                    .map_err(|e| format!("Failed to clear section_activities: {}", e))?;

                for portion in portions {
                    engine.insert_section_activity_with_sensors(
                        section_id,
                        activity_id,
                        &portion.direction,
                        portion.start_index,
                        portion.end_index,
                        portion.distance_meters,
                        heartrate.as_deref(),
                        power.as_deref(),
                    )?;
                    inserted_portions += 1;
                }
                engine.reapply_exclusions(section_id, &exclusions)?;
            }

            Ok((matched_sections, inserted_portions))
        });
        for section_id in matched.iter().map(|(id, _)| id).chain(&dropped) {
            self.refresh_section_in_memory(section_id);
            self.invalidate_section_cache(section_id);
        }
        self.invalidate_perf_cache();
        result
    }

    /// Delete the activity's rows from every enabled section not in `matched`,
    /// returning the sections that lost rows. A disabled section is out of
    /// the match, so its rows are left for the rescan that enabling makes. A hand attachment is not
    /// spared here: it is in `matched` while the relaxed bar still reaches
    /// the track, and a track that left it has nothing to keep.
    pub(super) fn drop_rows_off_the_track(
        &mut self,
        activity_id: &str,
        matched: &[(String, Vec<SectionPortion>)],
    ) -> Result<Vec<String>, String> {
        let held: Vec<String> = {
            let mut stmt = self
                .db
                .prepare_cached(
                    "SELECT DISTINCT section_id FROM section_activities
                     WHERE activity_id = ?
                       AND section_id NOT IN (SELECT id FROM sections WHERE disabled = 1)",
                )
                .map_err(|e| format!("Failed to list section_activities: {e}"))?;
            let rows = stmt
                .query_map(params![activity_id], |row| row.get::<_, String>(0))
                .map_err(|e| format!("Failed to list section_activities: {e}"))?;
            rows.collect::<Result<_, _>>()
                .map_err(|e| format!("Failed to list section_activities: {e}"))?
        };
        let mut dropped = Vec::new();
        for section_id in held {
            if matched.iter().any(|(id, _)| *id == section_id) {
                continue;
            }
            self.db
                .prepare_cached(
                    "DELETE FROM section_activities WHERE section_id = ? AND activity_id = ?",
                )
                .and_then(|mut stmt| stmt.execute(params![section_id, activity_id]))
                .map_err(|e| format!("Failed to clear section_activities: {e}"))?;
            dropped.push(section_id);
        }
        Ok(dropped)
    }

    /// Per-add half of the attach tier: junction rows for one just-stored
    /// activity, errors logged (ingest must not abort on one bad track).
    /// Returns (matched sections, inserted portions).
    pub fn attach_stored_activity(&mut self, activity_id: &str) -> (u32, u32) {
        self.attach_stored_activity_after(activity_id, false)
    }

    pub(super) fn attach_stored_activity_after(
        &mut self,
        activity_id: &str,
        track_changed: bool,
    ) -> (u32, u32) {
        match self.attach_junctions(activity_id, track_changed) {
            Ok(counts) => counts,
            Err(e) => {
                log::warn!("veloqrs: [attach] {} failed: {}", activity_id, e);
                (0, 0)
            }
        }
    }

    /// The attach a store makes after its track lands.
    ///
    /// While the cutover is owed the junction rows are the 0.3.x evidence the
    /// archive snapshots, so a store that left the track unchanged keeps the
    /// rows of an activity that already has them. A new activity, one with no
    /// rows yet, or a changed track still attaches.
    /// Returns the inserted portion count.
    pub fn attach_after_store(&mut self, activity_id: &str, track_changed: bool) -> u32 {
        if !track_changed && self.cutover_is_owed() && self.activity_has_junction_rows(activity_id)
        {
            return 0;
        }
        self.attach_stored_activity_after(activity_id, track_changed)
            .1
    }

    pub(super) fn activity_has_junction_rows(&self, activity_id: &str) -> bool {
        self.db
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM section_activities WHERE activity_id = ?)",
                [activity_id],
                |row| row.get::<_, i64>(0),
            )
            .map(|n| n == 1)
            .unwrap_or(false)
    }

    /// Join the rides a detect run has just taken in to the sections the
    /// athlete made or accepted, whichever path stored them. Detection folds
    /// new rides into the sections it forms and leaves these alone, so a ride
    /// that lands after such a section was placed would otherwise never join
    /// it. Returns the portions inserted.
    pub(crate) fn attach_new_rides_to_user_sections(&mut self, activity_ids: &[String]) -> u32 {
        if !self.get_sections().iter().any(|s| s.is_user_defined) {
            return 0;
        }
        let mut inserted = 0;
        for id in activity_ids {
            match self.attach_junctions_scoped(id, false, true) {
                Ok((_, portions)) => inserted += portions,
                Err(e) => log::warn!("veloqrs: [attach] {} failed: {}", id, e),
            }
        }
        inserted
    }

    /// Join the rides a detect run has just taken in to the sections the
    /// athlete removed. A removed section leaves memory, so the attach never
    /// sees it, and a restore places one before every ride it held has
    /// arrived. Each ride is cut against the removed sections its track can
    /// reach, as detection cuts a section. Returns the portions inserted.
    pub(crate) fn attach_new_rides_to_removed_sections(&mut self, activity_ids: &[String]) -> u32 {
        let removed: Vec<(String, String)> = match self.db.prepare(
            "SELECT id, sport_type FROM sections
             WHERE disabled = 1 AND superseded_by IS NULL",
        ) {
            Ok(mut stmt) => stmt
                .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
                .map(|rows| rows.flatten().collect())
                .unwrap_or_default(),
            Err(_) => return 0,
        };
        if removed.is_empty() {
            return 0;
        }
        let lines: Vec<(String, String, Vec<GpsPoint>)> = removed
            .into_iter()
            .filter_map(|(id, sport)| {
                let line = self.stored_section_polyline(&id).ok()?;
                (line.len() >= 2).then_some((id, sport, line))
            })
            .collect();
        let pooled = self.section_config.pool_sports;
        let mut inserted = 0;
        for activity_id in activity_ids {
            let Some(track) = self.get_gps_track(activity_id).filter(|t| t.len() >= 3) else {
                continue;
            };
            let Some(bounds) = tracematch::Bounds::from_points(&track) else {
                continue;
            };
            let sport_type = self.sport_of_activity(activity_id);
            let mut cut: Vec<(String, Vec<SectionPortion>)> = Vec::new();
            for (id, sport, line) in &lines {
                if !(pooled || sport_type.as_ref().is_none_or(|s| s == sport))
                    || !may_reach(&bounds, line, strict_reach_m(&self.section_config))
                {
                    continue;
                }
                let portions =
                    compute_section_portions(activity_id, &track, line, &self.section_config);
                if !portions.is_empty() {
                    cut.push((id.clone(), portions));
                }
            }
            if cut.is_empty() {
                continue;
            }
            let heartrate = self.load_heartrate_series(activity_id);
            let power = self.load_power_series(activity_id);
            let written = self.in_write_txn(|engine| {
                let mut count = 0;
                for (section_id, portions) in &cut {
                    engine
                        .db
                        .execute(
                            "DELETE FROM section_activities
                             WHERE section_id = ?1 AND activity_id = ?2 AND excluded = 0",
                            params![section_id, activity_id],
                        )
                        .map_err(|e| format!("Failed to clear section_activities: {e}"))?;
                    for portion in portions {
                        engine.insert_section_activity_with_sensors(
                            section_id,
                            activity_id,
                            &portion.direction,
                            portion.start_index,
                            portion.end_index,
                            portion.distance_meters,
                            heartrate.as_deref(),
                            power.as_deref(),
                        )?;
                        count += 1;
                    }
                }
                Ok(count)
            });
            match written {
                Ok(count) => inserted += count,
                Err(e) => log::warn!("veloqrs: [attach] {} failed: {}", activity_id, e),
            }
        }
        inserted
    }

    /// Batch tail of the attach tier: one regroup (ingest marks groups
    /// dirty) or, failing that, one indicator recompute when any junction
    /// rows landed. Returns (regroup_scheduled, indicators_recomputed, worker).
    ///
    /// The lap backfill runs here, once, for whatever streams the batch
    /// landed. `store_time_streams_flat` leaves it owed rather than paying a
    /// whole-table scan per activity under the write lock.
    pub fn attach_finalize(
        &mut self,
        inserted_portions: u32,
        conditioning_follows: bool,
    ) -> (
        bool,
        bool,
        Option<super::super::super::regroup::ScheduledRegroup>,
    ) {
        self.backfill_section_performance_cache();
        // With route matching off the groups stay owed rather than rebuilt,
        // so switching it back on regroups once.
        if self.groups_dirty && self.detection_enabled() {
            let scheduled = (!conditioning_follows)
                .then(|| self.schedule_regroup())
                .flatten();
            (scheduled.is_some(), false, scheduled)
        } else if inserted_portions > 0 {
            self.backfill_section_coverage();
            match self.recompute_activity_indicators() {
                Ok(()) => (false, true, None),
                Err(e) => {
                    log::warn!("veloqrs: [attach] indicator recompute failed: {}", e);
                    (false, false, None)
                }
            }
        } else {
            (false, false, None)
        }
    }

    /// Attach tier of the two-tier ingest: junction rows for every stored
    /// activity in the batch, then ONE regroup/indicator tail. Visits, laps,
    /// and PRs read from the junction table are current the moment this
    /// returns; new sections wait for the conditioning run.
    pub fn attach_new_activities(
        &mut self,
        activity_ids: &[String],
    ) -> (
        BatchAttachSummary,
        Option<super::super::super::regroup::ScheduledRegroup>,
    ) {
        let mut summary = BatchAttachSummary::default();
        for id in activity_ids {
            let (matched, portions) = self.attach_stored_activity(id);
            if matched > 0 {
                summary.attached_activities += 1;
                summary.inserted_portions += portions;
            }
        }

        let (regroup_scheduled, indicators, scheduled) =
            self.attach_finalize(summary.inserted_portions, false);
        summary.regroup_scheduled = regroup_scheduled;
        summary.indicators_recomputed = indicators;

        log::info!(
            "veloqrs: [attach] {}/{} activities attached ({} portions, regroup_scheduled={})",
            summary.attached_activities,
            activity_ids.len(),
            summary.inserted_portions,
            summary.regroup_scheduled
        );
        (summary, scheduled)
    }

    /// Match activities against a section polyline, adding any that overlap
    /// (≥3 points) to the junction table. Pooled, every activity is a
    /// candidate: a section's sport names it, it does not fence it.
    pub fn match_activities_to_section(
        &mut self,
        section_id: &str,
        polyline: &[GpsPoint],
        sport_type: &str,
    ) -> Result<u32, String> {
        if polyline.is_empty() {
            return Ok(0);
        }

        let mut activity_ids = if self.section_config.pool_sports {
            self.get_activity_ids()
        } else {
            self.get_activity_ids_by_sport(sport_type)
        };

        // Anything whose bounds cannot reach the line produces no portion, so
        // it is dropped before it costs a read. On a library spread across a
        // country that is nearly all of it.
        let near: HashSet<String> = self
            .activities_near_polyline(polyline, self.section_config.proximity_threshold)
            .into_iter()
            .collect();
        activity_ids.retain(|id| near.contains(id));

        if activity_ids.is_empty() {
            return Ok(0);
        }

        log::info!(
            "veloqrs: [match_activities_to_section] Checking {} activities against section {} (sport_type '{}')",
            activity_ids.len(),
            section_id,
            sport_type
        );

        let mut match_count: u32 = 0;
        let Some(line) = tracematch::PreparedLine::new(polyline, &self.section_config) else {
            return Ok(0);
        };

        // Matching a ride that travels a long line is nearly all the cost, and
        // each ride's match is independent, so a chunk of rides is matched
        // across the pool. Chunks bound the tracks held at once, and the rows
        // are written in candidate order, as one ride at a time would.
        for chunk in activity_ids.chunks(MATCH_CHUNK) {
            let tracks: Vec<(&String, Vec<GpsPoint>)> = chunk
                .iter()
                .filter_map(|aid| self.get_gps_track(aid).map(|track| (aid, track)))
                .collect();
            let matched: Vec<(&String, Vec<SectionPortion>)> = {
                use rayon::prelude::*;
                tracks
                    .par_iter()
                    .map(|(aid, track)| (*aid, line.portions(aid, track)))
                    .collect()
            };
            drop(tracks);
            for (aid, portions) in matched {
                if portions.is_empty() {
                    continue;
                }
                let heartrate = self.load_heartrate_series(aid);
                let power = self.load_power_series(aid);
                for portion in &portions {
                    self.add_section_activity_with_portion(
                        section_id,
                        portion,
                        heartrate.as_deref(),
                        power.as_deref(),
                    )?;
                }
                match_count += 1;
            }
        }

        log::info!(
            "veloqrs: [match_activities_to_section] Found {} matching activities for section {}",
            match_count,
            section_id
        );

        Ok(match_count)
    }
}
