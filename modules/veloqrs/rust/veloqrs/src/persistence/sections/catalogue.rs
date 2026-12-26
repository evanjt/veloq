//! The catalogue write: the transaction a detection apply or a section save
//! runs, and the exclusions and supersessions it holds through a wipe and
//! places again afterwards.

use super::no_original_line;
use super::*;
use rusqlite::OptionalExtension;

pub(super) fn capture_auto_exclusions(tx: &rusqlite::Connection) -> SqlResult<CarriedExclusions> {
    capture_auto_exclusions_where(tx, "1")
}

/// [`capture_auto_exclusions`] over the sections `within` selects, a clause on
/// the section row `s`.
fn capture_auto_exclusions_where(
    tx: &rusqlite::Connection,
    within: &str,
) -> SqlResult<CarriedExclusions> {
    // The common save carries no exclusions at all; one early-exit probe
    // spares the correlated scan below on every detection apply.
    let any: bool = tx
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM section_activities WHERE excluded = 1)",
            [],
            |row| row.get(0),
        )
        .unwrap_or(false);
    if !any {
        return Ok(CarriedExclusions::new());
    }
    let mut stmt = tx.prepare(&format!(
        concat!(
            "SELECT sa.section_id, sa.activity_id, sa.excluded, sa.start_index
         FROM section_activities sa
         JOIN sections s ON s.id = sa.section_id
         WHERE s.section_type = 'auto' AND ",
            no_original_line!(),
            "
           AND s.is_user_defined = 0 AND s.disabled = 0 AND {}
           AND EXISTS (SELECT 1 FROM section_activities e
                       WHERE e.section_id = sa.section_id
                         AND e.activity_id = sa.activity_id AND e.excluded = 1)
         ORDER BY sa.section_id, sa.activity_id, sa.start_index",
        ),
        within
    ))?;
    let rows: Vec<(String, String, bool, u32)> = stmt
        .query_map([], |row| {
            Ok((
                row.get(0)?,
                row.get(1)?,
                row.get::<_, i64>(2)? != 0,
                row.get(3)?,
            ))
        })?
        .filter_map(|r| r.ok())
        .collect();
    let mut carried = CarriedExclusions::new();
    let mut i = 0;
    while i < rows.len() {
        let (sid, aid) = (rows[i].0.clone(), rows[i].1.clone());
        let mut laps = LapCarry {
            excluded: Vec::new(),
            included: Vec::new(),
        };
        while i < rows.len() && rows[i].0 == sid && rows[i].1 == aid {
            if rows[i].2 {
                laps.excluded.push(rows[i].3);
            } else {
                laps.included.push(rows[i].3);
            }
            i += 1;
        }
        if laps.included.is_empty() {
            carried.push((sid, aid, None));
        } else {
            carried.push((sid, aid, Some(laps)));
        }
    }
    Ok(carried)
}

/// `identity_state.key` for the auto-section exclusions a catalogue wipe
/// took, held until a detection apply finds their activities in the library.
pub(super) const WIPED_EXCLUSIONS_KEY: &str = "wiped_section_exclusions";

/// Hold the exclusions on the auto sections a catalogue wipe is about to
/// delete, so the re-detect that follows can put them back on the ids the
/// identity registry re-mints.
///
/// The apply carries them across its own delete in memory, but a wipe is not
/// followed by an apply in the same transaction. With route matching off none
/// may run for weeks, and the app can close in between, so the hold is a row
/// in the same record table as the registry that re-mints the ids. Merged
/// with whatever an earlier wipe still holds: a second clear before a detect
/// finds no rows to capture and must not drop the first one's.
pub(super) fn hold_auto_exclusions_through_wipe(db: &rusqlite::Connection) -> SqlResult<()> {
    let captured = capture_auto_exclusions(db)?;
    if captured.is_empty() {
        return Ok(());
    }
    let mut held = held_auto_exclusions(db);
    held.retain(|(sid, aid, _)| !captured.iter().any(|(s, a, _)| s == sid && a == aid));
    held.extend(captured);
    write_held_auto_exclusions(db, &held)
}

pub(super) fn write_held_auto_exclusions(
    db: &rusqlite::Connection,
    held: &CarriedExclusions,
) -> SqlResult<()> {
    let blob = serde_json::to_vec(held)
        .map_err(|e| rusqlite::Error::ToSqlConversionFailure(Box::new(e)))?;
    db.execute(
        "INSERT INTO identity_state (key, blob, updated_at)
         VALUES (?, ?, datetime('now'))
         ON CONFLICT(key) DO UPDATE SET blob = excluded.blob, updated_at = excluded.updated_at",
        params![WIPED_EXCLUSIONS_KEY, blob],
    )?;
    Ok(())
}

/// What a wipe holds. An unreadable hold reads as empty rather than failing
/// the detect it would be handed to.
pub(super) fn held_auto_exclusions(db: &rusqlite::Connection) -> CarriedExclusions {
    let blob: Option<Vec<u8>> = db
        .query_row(
            "SELECT blob FROM identity_state WHERE key = ?",
            params![WIPED_EXCLUSIONS_KEY],
            |row| row.get(0),
        )
        .ok();
    let Some(blob) = blob else {
        return CarriedExclusions::new();
    };
    serde_json::from_slice(&blob).unwrap_or_else(|e| {
        log::warn!("veloqrs: [sections] held exclusions unreadable, dropped: {e}");
        CarriedExclusions::new()
    })
}

/// Release what this apply could place and keep holding the rest, in the
/// apply's own transaction. An entry is spent once its activity is back in
/// the library: the apply either put it back or found its section gone, the
/// rule it already keeps for a section that dies across its own delete. One
/// whose activity is still missing waits, because Clear cache re-detects over
/// the few activities it kept before the sync brings the rest back.
pub(super) fn release_placed_auto_exclusions(
    tx: &rusqlite::Connection,
    held: CarriedExclusions,
) -> SqlResult<()> {
    if held.is_empty() {
        return Ok(());
    }
    let mut present = tx.prepare("SELECT EXISTS(SELECT 1 FROM activities WHERE id = ?)")?;
    let mut waiting = CarriedExclusions::new();
    for entry in held {
        let back: bool = present.query_row(params![entry.1], |row| row.get(0))?;
        if !back {
            waiting.push(entry);
        }
    }
    if waiting.is_empty() {
        tx.execute(
            "DELETE FROM identity_state WHERE key = ?",
            params![WIPED_EXCLUSIONS_KEY],
        )?;
        return Ok(());
    }
    write_held_auto_exclusions(tx, &waiting)
}

/// Keep the boundary records of the cut each section now stands on, in the
/// catalogue's transaction. A section the run recorded nothing for keeps the
/// records it had, which the read only trusts where they sit beside an end of
/// its line; a section no longer in the catalogue keeps none.
fn write_section_ends(tx: &rusqlite::Connection, ends: &identity::CutEnds) -> SqlResult<()> {
    let mut clear = tx.prepare_cached("DELETE FROM section_ends WHERE section_id = ?")?;
    let mut put = tx.prepare_cached(
        "INSERT INTO section_ends (section_id, ord, record) VALUES (?, ?, ?)",
    )?;
    for (section_id, records) in ends {
        clear.execute(params![section_id])?;
        for (ord, record) in records.iter().enumerate() {
            put.execute(params![section_id, ord as i64, record.to_string()])?;
        }
    }
    tx.execute(
        "DELETE FROM section_ends WHERE section_id NOT IN (SELECT id FROM sections)",
        [],
    )?;
    Ok(())
}

/// Take the detected sections out of the catalogue, keeping every section
/// the athlete touched, and hold what the athlete decided on the ones that
/// go for the next apply. Returns how many sections went.
pub(crate) fn wipe_detected_sections(db: &rusqlite::Connection) -> SqlResult<usize> {
    // An excluded junction row is the athlete taking a lap out of a section,
    // and a re-detect that re-mints the section under its id puts it back.
    hold_auto_exclusions_through_wipe(db)?;
    // A custom section's replacement of detected ground is the athlete's
    // decision too, and a re-detect mints that ground again.
    hold_supersessions_through_wipe(db)?;
    db.execute(
        &format!(
            "DELETE FROM section_activities
             WHERE section_id IN (SELECT id FROM sections WHERE {DERIVED_SECTION_PREDICATE})"
        ),
        [],
    )?;
    let sections = db.execute(
        &format!("DELETE FROM sections WHERE {DERIVED_SECTION_PREDICATE}"),
        [],
    )?;
    // Nothing cascades from `sections` into the indicators, and with route
    // matching off no detect runs to rewrite them, so a record on a deleted
    // section went on marking the ride a PR.
    db.execute(
        "DELETE FROM activity_indicators
         WHERE indicator_type IN ('section_pr', 'section_trend')
           AND target_id NOT IN (SELECT id FROM sections)",
        [],
    )?;
    Ok(sections)
}

/// `identity_state.key` for the supersessions a catalogue wipe took: the auto
/// section id and the custom section that replaced it.
pub(super) const WIPED_SUPERSESSIONS_KEY: &str = "wiped_section_supersessions";

/// Hold which auto sections a custom section replaced, across a wipe that
/// deletes them, for the same reason and in the same place as the exclusions
/// above. Detection never supersedes on its own, only drawing a section does,
/// so without the hold a clear brings back ground the athlete replaced.
pub(super) fn hold_supersessions_through_wipe(db: &rusqlite::Connection) -> SqlResult<()> {
    let captured: Vec<(String, String)> = db
        .prepare(&format!(
            "SELECT id, superseded_by FROM sections WHERE {DERIVED_SECTION_PREDICATE}
             AND superseded_by IS NOT NULL"
        ))?
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
        .collect::<SqlResult<_>>()?;
    if captured.is_empty() {
        return Ok(());
    }
    let mut held = held_supersessions(db);
    held.retain(|(id, _)| !captured.iter().any(|(c, _)| c == id));
    held.extend(captured);
    write_held_supersessions(db, &held)
}

pub(super) fn write_held_supersessions(
    db: &rusqlite::Connection,
    held: &[(String, String)],
) -> SqlResult<()> {
    if held.is_empty() {
        db.execute(
            "DELETE FROM identity_state WHERE key = ?",
            params![WIPED_SUPERSESSIONS_KEY],
        )?;
        return Ok(());
    }
    let blob = serde_json::to_vec(held)
        .map_err(|e| rusqlite::Error::ToSqlConversionFailure(Box::new(e)))?;
    db.execute(
        "INSERT INTO identity_state (key, blob, updated_at)
         VALUES (?, ?, datetime('now'))
         ON CONFLICT(key) DO UPDATE SET blob = excluded.blob, updated_at = excluded.updated_at",
        params![WIPED_SUPERSESSIONS_KEY, blob],
    )?;
    Ok(())
}

/// What a wipe holds. An unreadable hold reads as empty, as the exclusions do.
pub(super) fn held_supersessions(db: &rusqlite::Connection) -> Vec<(String, String)> {
    let blob: Option<Vec<u8>> = db
        .query_row(
            "SELECT blob FROM identity_state WHERE key = ?",
            params![WIPED_SUPERSESSIONS_KEY],
            |row| row.get(0),
        )
        .ok();
    let Some(blob) = blob else {
        return Vec::new();
    };
    serde_json::from_slice(&blob).unwrap_or_else(|e| {
        log::warn!("veloqrs: [sections] held supersessions unreadable, dropped: {e}");
        Vec::new()
    })
}

/// Put held supersessions back on the ids this apply re-minted, in its own
/// transaction. An entry is spent once it is placed, or once the custom
/// section it names is gone, since nothing then replaces the ground. One whose
/// ground has not come back yet waits for a later apply.
pub(super) fn place_held_supersessions(
    tx: &rusqlite::Connection,
    held: Vec<(String, String)>,
) -> SqlResult<()> {
    if held.is_empty() {
        return Ok(());
    }
    let mut exists = tx.prepare("SELECT EXISTS(SELECT 1 FROM sections WHERE id = ?)")?;
    let mut waiting = Vec::new();
    for (id, target) in held {
        if !exists.query_row(params![target], |row| row.get::<_, bool>(0))? {
            continue;
        }
        if exists.query_row(params![id], |row| row.get::<_, bool>(0))? {
            tx.execute(
                "UPDATE sections SET superseded_by = ? WHERE id = ?",
                params![target, id],
            )?;
            continue;
        }
        waiting.push((id, target));
    }
    write_held_supersessions(tx, &waiting)
}

/// Put carried exclusions back after the junction re-insert. Same rules
/// as the CRUD-side reapply: full activities flag every new row; per-lap
/// state carries onto the nearest rebuilt row by `start_index`.
pub(super) fn reapply_auto_exclusions(
    tx: &rusqlite::Connection,
    carried: &CarriedExclusions,
) -> SqlResult<()> {
    for (sid, aid, fate) in carried {
        match fate {
            None => {
                tx.execute(
                    "UPDATE section_activities SET excluded = 1
                     WHERE section_id = ? AND activity_id = ?",
                    params![sid, aid],
                )?;
            }
            Some(laps) => {
                let rebuilt: Vec<u32> = {
                    let mut stmt = tx.prepare(
                        "SELECT start_index FROM section_activities
                         WHERE section_id = ? AND activity_id = ? ORDER BY start_index",
                    )?;
                    stmt.query_map(params![sid, aid], |row| row.get(0))?
                        .filter_map(|r| r.ok())
                        .collect()
                };
                for start in assign_carried_exclusions(laps, &rebuilt) {
                    tx.execute(
                        "UPDATE section_activities SET excluded = 1
                         WHERE section_id = ? AND activity_id = ? AND start_index = ?",
                        params![sid, aid, start],
                    )?;
                }
            }
        }
    }
    Ok(())
}

/// The run a catalogue save belongs to, and the activities its replay took in
/// as arrived. The save writes the run's history row in its own transaction,
/// counted from the ledger rows it wrote, so the run and the changes it made
/// land or fail together and cannot disagree.
pub(super) struct CatalogueRun<'a> {
    pub(super) run: &'a super::detection::DetectionRun,
    pub(super) arrived: &'a std::collections::BTreeSet<String>,
}

impl PersistentEngine {
    /// `from_detect` separates a detection apply from the ordinary saves a
    /// mutation makes. Only a detect re-cuts geometry, so only a detect can
    /// carry the catalogue from one detector generation to the next.
    ///
    /// `unchanged` names the derived sections memory holds as the table
    /// stores them. Each one still stored, with a pass to keep, keeps its row
    /// and passes as they stand. Every other derived row is taken and the
    /// sections memory holds are written in its place, so what the write
    /// reads and writes follows the sections that changed, not the catalogue.
    ///
    /// `run` is the run the save belongs to. Every ledger row and line version
    /// the save writes carries its key, and its history row is written before
    /// the commit. A save of an open ingest writes under the ingest's key, the
    /// one its first save took, so one download is one run.
    pub(super) fn write_catalogue(
        &mut self,
        events: &[identity::SectionLifecycleEvent],
        adoptions: &std::collections::BTreeMap<String, identity::LineSupport>,
        ends: &identity::CutEnds,
        from_detect: bool,
        unchanged: &HashSet<String>,
        run: Option<&CatalogueRun<'_>>,
    ) -> SqlResult<HashSet<String>> {
        self.identity_restore_if_owed();
        let mut skipped = HashSet::new();
        // Immediate, because a detect reads the outgoing catalogue before it
        // writes: a deferred one whose read predates a regroup's commit on
        // another connection cannot take the write lock afterwards and fails
        // without waiting.
        let tx = crate::persistence::WriteTxn::begin(&self.db)?;

        // A run of an open ingest replays the rides the run before it
        // replayed, from the same registry, so the ledger rows that run wrote
        // are taken back and this run writes the ingest's own. They go before
        // the key is held, which every ledger row written from here carries.
        let ingest_open = from_detect && self.identity.ingest_base().is_some();
        // The ingest's first save finds the catalogue the ingest began on, and
        // keeps how it showed each section for the runs after it.
        let ingest_first_save = ingest_open && self.identity.record_ingest_shown(&tx);
        let ledger_from = if ingest_open {
            self.identity.take_back_superseded(&tx)?;
            Some(identity::ledger_marks(&tx)?)
        } else {
            None
        };
        let run_key = if ingest_open {
            self.identity.ingest_run_key(run.map(|run| &run.run.key))
        } else {
            run.map(|run| run.run.key.clone())
        };
        if let Some(key) = &run_key {
            crate::persistence::job_runs::hold_run_key(&tx, key)?;
        }
        // What the detect came with, which every ledger row it writes names.
        // An open ingest is a download of older activities.
        let batch = if !from_detect {
            None
        } else if ingest_open {
            Some(changes::ChangeBatch::History)
        } else {
            Some(self.owed_batch.unwrap_or(changes::ChangeBatch::Arrival))
        };
        if let Some(batch) = batch {
            changes::hold_batch(&tx, batch)?;
        }

        // The detector that cut what is on disk no longer matches the live
        // one, so every shape it drew is about to be replaced by a different
        // algorithm's answer. Keep each one as a milestone and say so, before
        // the wipe below takes them. The row set is the wipe's own predicate:
        // a custom, accepted or disabled section keeps its line through a
        // detector change and has nothing to explain.
        let generation_change = if from_detect {
            self.detector_generation_change()
        } else {
            None
        };
        if let Some((from, to)) = &generation_change {
            let mut stmt = tx.prepare(&format!(
                "SELECT id, polyline_blob, polyline_json, representative_activity_id,
                        rep_start_index, rep_end_index, rep_reversed
                 FROM sections
                 WHERE {DERIVED_SECTION_PREDICATE}"
            ))?;
            type Prior = (
                String,
                Option<Vec<u8>>,
                Option<String>,
                Option<String>,
                Option<u32>,
                Option<u32>,
                bool,
            );
            let priors: Vec<Prior> = stmt
                .query_map([], |row| {
                    Ok((
                        row.get(0)?,
                        row.get(1)?,
                        row.get(2)?,
                        row.get(3)?,
                        row.get(4)?,
                        row.get(5)?,
                        row.get(6)?,
                    ))
                })?
                .filter_map(|r| r.ok())
                .collect();
            drop(stmt);
            for (id, blob, json, rep_id, start, end, reversed) in priors {
                // The blob is a cache. The outgoing shape is the one thing the
                // milestone exists to keep, so a cleared cache is rebuilt from
                // the triple rather than milestoned as an empty line.
                let reference = geometry::reference(rep_id.as_deref(), start, end, reversed);
                let prior = geometry::line(&tx, blob.as_deref(), json.as_deref(), reference)
                    .unwrap_or_default();
                history::record_algorithm_change_on(&tx, &id, Some(&prior), Some(from), to)?;
            }
        }

        // A detector change re-cuts every line, so nothing is left standing.
        let stored = stored_derived_ids(&tx)?;
        let kept = if generation_change.is_some() {
            HashSet::new()
        } else {
            self.rows_left_standing(&stored, unchanged)
        };
        fill_rewrite_table(
            &tx,
            &stored,
            &kept,
            self.sections
                .iter()
                .filter(|s| !s.is_user_defined && !kept.contains(&s.id))
                .map(|s| s.id.as_str()),
        )?;

        // What an adoption is about to replace: the line, reference and length
        // each derived section holds now. The identity apply fires no event
        // for a line it adopts outright, so the comparison after the insert is
        // the only place a changed extent can be seen. An open ingest replays
        // from the registry it began on, and the rows here are its last
        // provisional run's, so the shapes are that registry's.
        let outgoing: HashMap<String, OutgoingShape> = if !from_detect {
            HashMap::new()
        } else if let Some(base) = self.identity.ingest_base_sections().filter(|_| ingest_open) {
            outgoing_shapes_held(&tx, base)?
        } else {
            outgoing_shapes(&tx)?
        };

        // What each section a change names held before the wipe takes its
        // rows, so its ledger row counts the passes that joined and left. An
        // open ingest replays from the registry it began on, so its passes
        // are that registry's.
        let base_members: HashMap<String, changes::Members> =
            match self.identity.ingest_base_sections().filter(|_| ingest_open) {
                Some(base) => base.map(|s| (s.id.clone(), members_of(s))).collect(),
                None => HashMap::new(),
            };
        let prior_members = |id: &str| -> SqlResult<changes::Members> {
            if ingest_open {
                return Ok(base_members.get(id).cloned().unwrap_or_default());
            }
            changes::members_on(&tx, id)
        };
        let adopting: Vec<String> = if from_detect {
            self.sections
                .iter()
                .filter(|s| !s.is_user_defined)
                .filter(|s| {
                    outgoing
                        .get(&s.id)
                        .is_some_and(|o| adoption_moved_extent(s, o))
                })
                .map(|s| s.id.clone())
                .collect()
        } else {
            Vec::new()
        };
        let mut priors: HashMap<String, SectionPrior> = HashMap::new();
        for event in events {
            if !priors.contains_key(&event.real_id) {
                let members = prior_members(&event.real_id)?;
                priors.insert(
                    event.real_id.clone(),
                    SectionPrior {
                        members,
                        records: None,
                    },
                );
            }
        }
        for id in adopting {
            let members = prior_members(&id)?;
            let records = Some(history::current_prs_on(&tx, &id));
            priors.insert(id, SectionPrior { members, records });
        }
        drop(prior_members);
        drop(base_members);

        // Which section shows each typed name before the wipe, to say so when a
        // detect leaves one on another. The ingest's first save keeps it, since
        // every run after replays from there and tells a move from it.
        let names_before = from_detect.then(|| named::compute::compute_overlay(&tx));
        if let Some(before) = names_before.as_ref().filter(|_| ingest_first_save) {
            self.identity.record_ingest_names(before);
        }

        // Birth dates of every row the wipe takes, read BEFORE it. New payloads
        // stamp created_at at mint, but payloads persisted before that change
        // carry None forever (the registry blob round-trips it); without this
        // fallback such rows would re-stamp on every save. A row the wipe
        // spares keeps its id, so no section written below can take its date.
        let existing_created: HashMap<String, String> = {
            let mut stmt = tx.prepare(&format!(
                "SELECT id, created_at FROM sections
                 WHERE {REWRITTEN_SECTION_PREDICATE} AND created_at IS NOT NULL"
            ))?;
            stmt.query_map([], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
            })?
            .filter_map(|r| r.ok())
            .collect()
        };

        let held_supersessions = held_supersessions(&tx);
        let existing_superseded: Vec<(String, String)> = {
            let mut stmt = tx.prepare(&format!(
                "SELECT id, superseded_by FROM sections WHERE {REWRITTEN_SECTION_PREDICATE}
                 AND superseded_by IS NOT NULL"
            ))?;
            stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
                .collect::<SqlResult<_>>()?
        };

        // Exclusions are user decisions living on junction rows the wipe
        // below cascades away. Read them first so the re-insert can put
        // them back on the surviving section ids.
        // A catalogue wipe since the last apply deleted its rows already and
        // left their exclusions held for this one.
        let held_exclusions = held_auto_exclusions(&tx);
        // The means are carried for the activities whose passes are written.
        let written_activities: HashSet<&str> = self
            .sections
            .iter()
            .filter(|s| !s.is_user_defined && !kept.contains(&s.id))
            .flat_map(|s| s.activity_portions.iter().map(|p| p.activity_id.as_str()))
            .collect();
        let carried_measures = measures::CarriedMeasures::capture(&tx, &written_activities)?;
        let mut carried_exclusions = held_exclusions.clone();
        carried_exclusions.extend(capture_auto_exclusions_where(
            &tx,
            &format!("s.id IN (SELECT id FROM {REWRITE_TABLE})"),
        )?);

        // Clear the auto sections this write takes (keep custom, trimmed, and
        // accepted sections, and disabled ones, whose row is retained so enable
        // can restore it with members intact; the disabled corridor is
        // separately suppressed via section_intents, so sparing the row cannot
        // resurrect it, and keep the ones left standing).
        // Deleting the section cascades its section_activities rows (FK ON DELETE
        // CASCADE), so this needs no separate junction delete.
        // The bulk key is held from here, so the summary triggers and the
        // shown-names stamp stay out of the rows this write takes and writes.
        schema_info::set(&tx, SECTION_SUMMARY_BULK_KEY, "1")?;
        tx.execute(
            &format!("DELETE FROM sections WHERE {REWRITTEN_SECTION_PREDICATE}"),
            [],
        )?;

        // The name a row the wipe spared holds under a section's id, looked up
        // for each section written rather than read for every row.
        let mut existing_name =
            tx.prepare("SELECT name FROM sections WHERE id = ? AND name IS NOT NULL")?;

        // Insert auto-detected sections with new schema
        let mut section_stmt = tx.prepare(&format!(
            "INSERT INTO sections (
                id, section_type, name, sport_type, polyline_json, distance_meters,
                representative_activity_id, confidence, observation_count, average_spread,
                point_density_json, scale, version, is_user_defined, stability, created_at, updated_at,
                bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng,
                consensus_state_blob, polyline_blob, point_density_blob,
                elevation_gain_m, avg_grade_percent,
                rep_start_index, rep_end_index, rep_reversed, geometry_source,
                elevation_loss_m, max_grade_percent, straightness, klass, is_lift, rank_score, sport_rank_score,
                start_lat, start_lng
            ) VALUES (?, 'auto', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, {IS_LIFT_UNLESS_UNFLAGGED}, ?, ?, ?, ?)"
        ))?;
        // OR REPLACE: two passes of one activity can share a `start_index` on a
        // short section, and a UNIQUE violation would abort the whole apply.
        let mut junction_stmt = tx
            .prepare("INSERT OR REPLACE INTO section_activities (section_id, activity_id, direction, start_index, end_index, distance_meters, avg_hr, avg_power, coverage, coverage_empty, lap_time, lap_pace, projected_m, time_empty) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")?;

        // Persist only the auto (non-user-defined) catalogue. Custom and accepted
        // sections are durable rows the wipe above spares and are managed by their
        // own CRUD paths; since they now also live in the in-memory `self.sections`
        // (so the matcher and get_sections() see them), they must be filtered out
        // here or they would be re-inserted under 'auto', a UNIQUE-id collision.
        let mut sorted_sections: Vec<&FrequentSection> = self
            .sections
            .iter()
            .filter(|s| !s.is_user_defined && !kept.contains(&s.id))
            .map(|s| &**s)
            .collect();
        // Section id closes the order: it is unique, so a section new to the
        // catalogue takes the same number on every run.
        sorted_sections.sort_by(|a, b| {
            a.sport_type
                .cmp(&b.sport_type)
                .then_with(|| b.activity_ids.len().cmp(&a.activity_ids.len()))
                .then_with(|| a.id.cmp(&b.id))
        });

        // Number the new sections in the date order of their rides before the
        // insert, so the trigger finds them numbered.
        super::numbers::mint_formation_numbers(&tx, &sorted_sections)?;

        // The insert triggers recount a section's summary on every junction
        // row, quadratic in the rows a section carries. They are suspended
        // for the bulk write, from the delete above, and the saved rows are
        // recounted once below.

        // The apply stores sensor means before replacing section rows. A span
        // whose mean the last write stored keeps it, since a changed series
        // clears its means where it is written. Every other mean is taken from
        // one chunk of activities' series, and only the means outlive the
        // chunk, so the write holds one chunk at a time rather than the whole
        // library.
        let traversal_means: HashMap<String, HashMap<(u32, u32), SensorMeans>> = {
            let mut spans: HashMap<&str, HashSet<(u32, u32)>> = HashMap::new();
            for section in &sorted_sections {
                for portion in &section.activity_portions {
                    spans
                        .entry(portion.activity_id.as_str())
                        .or_default()
                        .insert((portion.start_index, portion.end_index));
                }
            }
            let mut means: HashMap<String, HashMap<(u32, u32), SensorMeans>> =
                HashMap::with_capacity(spans.len());
            // Which series each activity still has to decode.
            let mut wanted: Vec<(&str, bool, bool)> = Vec::new();
            for (&id, id_spans) in &spans {
                let mut per_span: HashMap<(u32, u32), SensorMeans> =
                    HashMap::with_capacity(id_spans.len());
                let (mut want_heart, mut want_power) = (false, false);
                for &span in id_spans {
                    let held = carried_measures.span_means(id, span).unwrap_or_default();
                    want_heart |= held.heart_rate.is_none();
                    want_power |= held.power.is_none();
                    per_span.insert(
                        span,
                        SensorMeans {
                            heart_rate: held.heart_rate,
                            power: held.power,
                        },
                    );
                }
                means.insert(id.to_string(), per_span);
                if want_heart || want_power {
                    wanted.push((id, want_heart, want_power));
                }
            }
            for chunk in wanted.chunks(STREAM_READ_CHUNK) {
                let mut heart: HashMap<String, Vec<Option<f64>>> = HashMap::new();
                let mut power: HashMap<String, Vec<Option<f64>>> = HashMap::new();
                let wants: HashMap<&str, (bool, bool)> =
                    chunk.iter().map(|&(id, h, p)| (id, (h, p))).collect();
                let sql = format!(
                    "SELECT activity_id, kind, data FROM activity_streams WHERE kind IN ('heartrate', 'watts') AND activity_id IN ({})",
                    question_marks(chunk.len())
                );
                let params_vec: Vec<&dyn rusqlite::ToSql> = chunk
                    .iter()
                    .map(|(id, _, _)| id as &dyn rusqlite::ToSql)
                    .collect();
                if let Ok(mut stmt) = tx.prepare(&sql)
                    && let Ok(rows) = stmt.query_map(params_vec.as_slice(), |row| {
                        let id: String = row.get(0)?;
                        let kind: String = row.get(1)?;
                        let bytes: Vec<u8> = row.get(2)?;
                        Ok((id, kind, bytes))
                    })
                {
                    for (id, kind, bytes) in rows.flatten() {
                        let (want_heart, want_power) =
                            wants.get(id.as_str()).copied().unwrap_or_default();
                        if !(if kind == "heartrate" {
                            want_heart
                        } else {
                            want_power
                        }) {
                            continue;
                        }
                        #[cfg(test)]
                        DECODED_SERIES.with(|n| n.set(n.get() + 1));
                        if let Some(series) = codec::decode_stored_series(&tx, &id, &kind, &bytes) {
                            if kind == "heartrate" {
                                heart.insert(id, series);
                            } else {
                                power.insert(id, series);
                            }
                        }
                    }
                }
                for &(id, _, _) in chunk {
                    let per_span = means.get_mut(id).expect("every wanted id has spans");
                    for (&(start, end), taken) in per_span.iter_mut() {
                        if taken.heart_rate.is_none() {
                            taken.heart_rate =
                                mean_over_traversal(heart.get(id).map(Vec::as_slice), start, end);
                        }
                        if taken.power.is_none() {
                            taken.power =
                                mean_over_traversal(power.get(id).map(Vec::as_slice), start, end);
                        }
                    }
                }
            }
            means
        };

        let pinned: HashSet<String> = self.pinned_section_ids().into_iter().collect();
        for section in sorted_sections {
            // The portions that will actually become junction rows. A
            // section with none of them takes zero rows, so no visit_count
            // trigger fires and the catalogue gains a "0 visits" card over an
            // empty detail screen. Skip the row entirely rather than persist it.
            // Detection prunes these before the save; this is the backstop for
            // any other caller.
            let surviving: Vec<&tracematch::SectionPortion> = section
                .activity_portions
                .iter()
                .filter(|p| self.activity_metadata.contains_key(&p.activity_id))
                .collect();
            if surviving.is_empty() && !pinned.contains(&section.id) {
                log::warn!(
                    "veloqrs: [save_sections_over] skipping section {} - {} activity_ids, {} \
                     portions, none of them pooled",
                    section.id,
                    section.activity_ids.len(),
                    section.activity_portions.len(),
                );
                skipped.insert(section.id.clone());
                continue;
            }

            // Blob is the authoritative geometry; only legacy rows carry real
            // JSON, which readers use as a fallback.
            let polyline_blob = codec::serialize_track_points(&section.polyline);
            let point_density_blob = if section.point_density.is_empty() {
                None
            } else {
                Some(
                    codec::serialize(&section.point_density)
                        .map_err(|e| rusqlite::Error::ToSqlConversionFailure(e.into()))?,
                )
            };
            let created_at = section
                .created_at
                .clone()
                .or_else(|| existing_created.get(&section.id).cloned())
                .unwrap_or_else(stamp_now);

            // A section with no name stays unnamed: the insert trigger gives it
            // a number when it is new, and it keeps the one it held otherwise.
            let name_to_save: Option<String> = existing_name
                .query_row(params![section.id], |row| row.get::<_, String>(0))
                .optional()?
                .or_else(|| section.name.clone());

            // Compute bounds from polyline
            let (bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng) =
                if section.polyline.len() >= 2 {
                    let bounds = tracematch::geo_utils::compute_bounds(&section.polyline);
                    (
                        Some(bounds.min_lat),
                        Some(bounds.max_lat),
                        Some(bounds.min_lng),
                        Some(bounds.max_lng),
                    )
                } else {
                    (None, None, None, None)
                };

            // A range is only truth alongside the activity it indexes. Without
            // one the line is an average, which is a slice of nothing.
            let geometry_source = if section.representative_range.is_some()
                && !section.representative_activity_id.is_empty()
            {
                history::SOURCE_EXACT
            } else {
                history::SOURCE_CONSENSUS
            };
            let line_shape = measures::LineShape {
                reference_activity: Some(section.representative_activity_id.as_str())
                    .filter(|id| !id.is_empty()),
                start_index: section
                    .representative_range
                    .map(|(start, _)| u64::from(start)),
                end_index: section.representative_range.map(|(_, end)| u64::from(end)),
                reversed: section.representative_range.is_some() && section.representative_reversed,
                distance_meters: section.distance_meters,
                polyline_blob: &polyline_blob,
            };
            let start = super::geometry::start_of(&section.polyline);
            section_stmt.execute(params![
                section.id,
                name_to_save,
                section.sport_type,
                codec::NO_POLYLINE_JSON,
                section.distance_meters,
                if section.representative_activity_id.is_empty() {
                    None
                } else {
                    Some(&section.representative_activity_id)
                },
                section.confidence,
                section.observation_count,
                section.average_spread,
                None::<String>, // point_density_json: legacy column, blob is authoritative
                section.scale.clone(),
                section.version,
                if section.is_user_defined { 1 } else { 0 },
                section.stability,
                created_at,
                section.updated_at,
                bounds_min_lat,
                bounds_max_lat,
                bounds_min_lng,
                bounds_max_lng,
                None::<Vec<u8>>, // consensus_state_blob: legacy column, nothing reads it
                polyline_blob,
                point_density_blob,
                section.elevation_gain_m,
                section.avg_grade_percent,
                section.representative_range.map(|(start, _)| start),
                section.representative_range.map(|(_, end)| end),
                section.representative_range.is_some() && section.representative_reversed,
                geometry_source,
                section.enrichment.elevation_loss_m,
                section.enrichment.max_grade_percent,
                section.enrichment.straightness,
                section
                    .enrichment
                    .klass
                    .map(tracematch::SectionClass::as_str),
                section.id,
                i32::from(section.enrichment.is_lift),
                section.rank.as_ref().map(|r| r.score),
                section.rank.as_ref().map(|r| r.sport_score),
                start.map(|(lat, _)| lat),
                start.map(|(_, lng)| lng),
            ])?;

            // Populate junction table with full portion details. A pass the
            // last apply measured on the same section line keeps its measure.
            // Any other has its lap and coverage columns empty: the backfills
            // measure it once the activity's track and stream are at hand.
            // `surviving` already dropped the portions whose activity the pool no
            // longer holds. The activity_id foreign key would reject those and
            // abort the entire apply, a single stale carried member bricking
            // detection for the session.
            for portion in &surviving {
                // Every surviving portion was among the traversals the means
                // were taken for, so the lookup is always present.
                let SensorMeans {
                    heart_rate: avg_hr,
                    power: avg_power,
                } = traversal_means
                    .get(&portion.activity_id)
                    .and_then(|spans| spans.get(&(portion.start_index, portion.end_index)))
                    .copied()
                    .unwrap_or_default();

                let direction = portion.direction.to_string();
                let measure = carried_measures.for_pass(
                    &section.id,
                    &line_shape,
                    &measures::PassKey::new(
                        &portion.activity_id,
                        i64::from(portion.start_index),
                        i64::from(portion.end_index),
                        &direction,
                        portion.distance_meters,
                    ),
                );
                junction_stmt.execute(params![
                    section.id,
                    portion.activity_id,
                    direction,
                    portion.start_index,
                    portion.end_index,
                    portion.distance_meters,
                    avg_hr,
                    avg_power,
                    measure.coverage,
                    measure.coverage_empty,
                    measure.lap_time,
                    measure.lap_pace,
                    measure.projected_m,
                    measure.time_empty,
                ])?;
            }
        }

        // Drop prepared statements before committing (they hold borrows on tx)
        drop(section_stmt);
        drop(junction_stmt);
        drop(existing_name);

        self.recut_forced_rides(&tx)?;
        if from_detect {
            self.cut_rides_outside_the_pool(&tx)?;
        }

        // The ledger rows below compare records, and a record is a time.
        // Every lap written above marked its activity owed.
        self.time_owed_laps(true);

        // An id this catalogue does not produce has no row to update, so its
        // supersession waits with the held ones until the ground returns.
        let mut pending = held_supersessions;
        pending.extend(existing_superseded);
        place_held_supersessions(&tx, pending)?;

        recount_section_summaries(&tx, REWRITTEN_SECTION_PREDICATE)?;
        schema_info::delete(&tx, SECTION_SUMMARY_BULK_KEY)?;

        // Sections whose id survived the re-detect get their exclusions
        // back; a section that died has no rows and the updates are no-ops.
        reapply_auto_exclusions(&tx, &carried_exclusions)?;
        release_placed_auto_exclusions(&tx, held_exclusions)?;

        // A section this write took and did not write again shows no name, so
        // badges it held no longer carry the name it shows. The bulk key kept
        // the delete from moving the stamp, so the write moves it here.
        tx.execute(
            &format!(
                "UPDATE schema_info SET value = hex(randomblob(8)) WHERE key = ?
                 AND EXISTS (SELECT 1 FROM {REWRITE_TABLE} r
                             WHERE NOT EXISTS (SELECT 1 FROM sections s WHERE s.id = r.id)
                               AND EXISTS (SELECT 1 FROM activity_indicators a
                                           WHERE a.target_id = r.id))"
            ),
            params![crate::persistence::indicators::SHOWN_NAMES_STAMP_KEY],
        )?;

        // The names the catalogue shows once written, which every ledger row
        // below stores as its section's name at the change.
        let names_after = names_before
            .as_ref()
            .map(|_| named::compute::compute_overlay(&tx));
        if let (Some(before), Some(after)) = (&names_before, &names_after) {
            // The badges showed the names as the rows stood just before.
            if before.by_section != after.by_section {
                crate::persistence::indicators::move_shown_names_stamp(&tx)?;
            }
            history::record_name_moves_on(&tx, &self.identity.names_before(before), after)?;
        }
        let shown_names = names_after.as_ref().map(|after| &after.by_section);

        // A restore that is still landing the rides its record was cut from
        // carries each section's ledger, so a change a detect finds then is
        // the record's own history cut again.
        let replaying = from_detect && crate::persistence::record_restore::replaying(&tx)?;
        let events = if replaying { &[][..] } else { events };

        // The emitter's fired lifecycle events, durable with the
        // catalogue they narrate. A geometry-bearing event versions its
        // polyline first and the history row links the version.
        for event in events {
            // The lengths and the part that moved are measured here, where
            // both lines are in hand, so a later prune of the older one
            // cannot change what the row says.
            let measured = matches!(event.kind, "recut" | "split");
            let undone = if event.kind == "restored" {
                changes::undoable_return_on(
                    &tx,
                    &event.real_id,
                    event.away_steps,
                    event.geometry.as_deref(),
                )?
            } else {
                None
            };
            let before = if measured {
                history::pooled::newest_stored_line(&tx, &event.real_id)
            } else {
                Vec::new()
            };
            let split_line = self
                .sections
                .iter()
                .find(|section| section.id == event.real_id)
                .map(|section| section.polyline.as_slice())
                .unwrap_or_default();
            let after = event.geometry.as_deref().unwrap_or(split_line);
            let version = match &event.geometry {
                Some(polyline) => Some(history::record_geometry_on(
                    &tx,
                    &event.real_id,
                    polyline,
                    false,
                    event
                        .reference
                        .as_ref()
                        .map(|(id, start, end, reversed)| (id.as_str(), *start, *end, *reversed)),
                )?),
                None => None,
            };
            let empty = changes::Members::new();
            let members_before = priors
                .get(&event.real_id)
                .map_or(&empty, |prior| &prior.members);
            let mut draft =
                changes::ChangeDraft::new(&event.real_id, event.kind, changes::Actor::Detector)
                    .details(event.details.clone())
                    .version(version)
                    .names(shown_names)
                    .members_before(Some(members_before));
            if measured {
                draft = draft.lines(&before, after);
            }
            if let Some(retired) = undone {
                draft = draft.details(Some(changes::undoes_details(
                    event.details.as_deref(),
                    retired,
                )));
                draft.quiet = true;
            }
            changes::write_change_on(&tx, draft)?;
            if let Some(retired) = undone {
                changes::settle_undone_on(&tx, retired)?;
            }
            // A re-cut re-bases the PR on the new extent. When that moves
            // the record, the ledger says so beside the re-cut, labelled
            // against the current extent: the old time was over other ground.
            if event.kind == "recut" || (event.kind == "split" && event.geometry.is_some()) {
                history::record_pr_rebase_on(&tx, &event.real_id, event.details.as_deref())?;
            }
        }

        if from_detect && !replaying {
            let narrated: HashSet<&str> = events
                .iter()
                .filter(|event| event.geometry.is_some())
                .map(|event| event.real_id.as_str())
                .collect();
            for section in self.sections.iter().filter(|s| !s.is_user_defined) {
                let Some(outgoing) = outgoing.get(&section.id) else {
                    continue;
                };
                if narrated.contains(section.id.as_str()) {
                    continue;
                }
                write_adoption_on(
                    &tx,
                    section,
                    outgoing,
                    shown_names,
                    priors.get(&section.id),
                    adoptions.get(&section.id),
                )?;
            }
        }

        // The rows this run wrote are the ones the next run of the ingest
        // takes back, so the registry names them before it is written.
        if let Some(from) = ledger_from {
            let to = identity::ledger_marks(&tx)?;
            self.identity.record_superseded(from, to);
        }

        // Write the identity-registry blob in THIS transaction so the
        // registry and the catalogue it describes commit (or roll back) together.
        if let Some(blob) = self.section_identity_blob() {
            tx.execute(
                "INSERT INTO identity_state (key, blob, updated_at)
                 VALUES (?, ?, datetime('now'))
                 ON CONFLICT(key) DO UPDATE SET blob = excluded.blob, updated_at = excluded.updated_at",
                params![identity::SECTION_IDENTITY_KEY, blob],
            )?;
            // What the registry just written is still counting, and what the
            // fold this apply follows held back for a pin, beside the
            // catalogue that leaves them waiting.
            let held = if from_detect {
                self.apply_held_lines.as_deref()
            } else {
                None
            };
            super::waiting::write_on(&tx, &self.identity.waiting_rows(), held)?;
        }

        // Provenance of the catalogue this transaction stores: which detector
        // cut it, and under which parameters. Only a detect moves it. A
        // mutation save leaves the geometry of every other section alone, so
        // advancing the marker there would retire the one-shot capture above
        // without anything having been re-cut.
        if from_detect {
            for (key, value) in [
                (CATALOGUE_METHOD_KEY, DETECTOR_METHOD.to_string()),
                (
                    CATALOGUE_CONFIG_DIGEST_KEY,
                    section_config_digest(&self.section_config),
                ),
            ] {
                schema_info::set(&tx, key, &value)?;
            }
        }

        // The run's history row, in the transaction that wrote its changes,
        // and the key let go before the commit, so no write after this one
        // takes it.
        if let Some(key) = &run_key {
            if let Some(run) = run {
                let counts = identity::SectionChangeCounts::from_ledger(&tx, key)?;
                crate::persistence::job_runs::write_keyed_run(
                    &tx,
                    &run.run.job_run(&counts),
                    run.run.started_at,
                    key,
                    Some(&run.run.items(run.arrived)),
                    Some(&run.run.detail()),
                )?;
            }
            crate::persistence::job_runs::release_run_key(&tx)?;
        }

        if batch.is_some() {
            changes::release_batch(&tx)?;
        }
        write_section_ends(&tx, ends)?;
        tx.execute(&format!("DELETE FROM {REWRITE_TABLE}"), [])?;
        tx.commit()?;
        if from_detect {
            self.owed_batch = None;
        }

        Ok(skipped)
    }

    /// The sections of `unchanged` whose row `stored` names, every pass of a
    /// pooled activity. A section holding a pass of an activity the pool no
    /// longer holds is written as any other is, which drops that pass, or the
    /// section with its last one.
    fn rows_left_standing(
        &self,
        stored: &HashSet<String>,
        unchanged: &HashSet<String>,
    ) -> HashSet<String> {
        self.sections
            .iter()
            .filter(|s| {
                !s.is_user_defined
                    && unchanged.contains(&s.id)
                    && stored.contains(&s.id)
                    && s.activity_portions
                        .iter()
                        .all(|p| self.activity_metadata.contains_key(&p.activity_id))
            })
            .map(|s| s.id.clone())
            .collect()
    }
}

/// The ids of the derived rows the table holds.
fn stored_derived_ids(tx: &rusqlite::Connection) -> SqlResult<HashSet<String>> {
    tx.prepare(&format!(
        "SELECT id FROM sections WHERE {DERIVED_SECTION_PREDICATE}"
    ))?
    .query_map([], |row| row.get(0))?
    .collect()
}

/// Fill [`REWRITE_TABLE`] with the rows a catalogue write takes: every derived
/// row `stored` names but the ones `kept` leaves standing, and every id
/// `written` names.
fn fill_rewrite_table<'a>(
    tx: &rusqlite::Connection,
    stored: &'a HashSet<String>,
    kept: &HashSet<String>,
    written: impl Iterator<Item = &'a str>,
) -> SqlResult<()> {
    tx.execute_batch(&format!(
        "CREATE TEMP TABLE IF NOT EXISTS catalogue_rewrite (id TEXT PRIMARY KEY);
         DELETE FROM {REWRITE_TABLE};"
    ))?;
    let mut add = tx.prepare(&format!(
        "INSERT OR IGNORE INTO {REWRITE_TABLE} (id) VALUES (?)"
    ))?;
    for id in stored
        .iter()
        .map(String::as_str)
        .filter(|id| !kept.contains(*id))
        .chain(written)
    {
        add.execute([id])?;
    }
    Ok(())
}
