//! Edits through the registry and the sections the engine shares from it:
//! excluded members, reseeding, the open ingest a download holds, and the apply
//! of a replay.

use super::*;

impl PersistentEngine {
    /// Ids of the sections the user has pinned. A pin is durable intent that the
    /// drawn line does not move, so the detector receives them as
    /// [`tracematch::SectionUpdatePolicy::pinned_ids`] and freezes them through
    /// the fold. Sorted, so the policy carries no read order.
    pub(crate) fn pinned_section_ids(&self) -> Vec<String> {
        super::super::pooled::pinned_section_ids(&self.db)
    }

    /// A loaded section with the traversals the athlete excluded put back. The
    /// loaded catalogue leaves them out, but the registry is what a detect
    /// writes the section from when it carries it unchanged, and a member the
    /// registry lacks is written with no row for the exclusion to sit on.
    ///
    /// A section with no exclusion is returned as the loaded allocation, so the
    /// registry and the visible catalogue share it.
    pub(super) fn with_excluded_members(
        &self,
        section: &Arc<FrequentSection>,
    ) -> Arc<FrequentSection> {
        let Ok(mut stmt) = self.db.prepare_cached(
            "SELECT activity_id, direction, start_index, end_index, distance_meters
             FROM section_activities
             WHERE section_id = ? AND excluded = 1
             ORDER BY activity_id, start_index",
        ) else {
            return Arc::clone(section);
        };
        let rows = stmt.query_map(rusqlite::params![section.id], |row| {
            let direction: String = row.get(1)?;
            Ok(tracematch::SectionPortion {
                activity_id: row.get(0)?,
                start_index: row.get(2)?,
                end_index: row.get(3)?,
                distance_meters: row.get(4)?,
                direction: direction.parse().unwrap_or(tracematch::Direction::Same),
            })
        });
        let excluded: Vec<tracematch::SectionPortion> =
            rows.into_iter().flatten().flatten().collect();
        if excluded.is_empty() {
            return Arc::clone(section);
        }
        let mut whole = FrequentSection::clone(section);
        for portion in excluded {
            if !whole.activity_ids.contains(&portion.activity_id) {
                whole.activity_ids.push(portion.activity_id.clone());
            }
            whole.visit_count += 1;
            whole.activity_portions.push(portion);
        }
        Arc::new(whole)
    }

    /// The one write path for a visible section held in memory.
    ///
    /// `edit` runs on each listed visible section. An auto section that shares
    /// its identity row's payload is edited once and both keep holding the
    /// result. One whose row holds its own copy, the members the athlete
    /// excluded put back, has the edit applied to both. Any other section,
    /// custom or accepted, is edited where it is shown. So a rank, a name or a
    /// lift flag lands in the registry too and leaves the payload shared.
    pub(crate) fn edit_sections(
        &mut self,
        indices: impl IntoIterator<Item = usize>,
        mut edit: impl FnMut(usize, &mut FrequentSection),
    ) {
        self.identity_restore_if_owed();
        let indices: Vec<usize> = indices.into_iter().collect();
        // The registry an open ingest began on takes the edit too, so the
        // ingest's next run replays onto the section as it now is.
        if let Some(base) = self.identity.ingest_base_mut() {
            let mut rows: HashMap<&str, &mut Arc<FrequentSection>> = base
                .rows
                .values_mut()
                .map(|row| (row.real_id.as_str(), &mut row.section))
                .collect();
            for &idx in &indices {
                if let Some(row) = rows.get_mut(self.sections[idx].id.as_str()) {
                    edit(idx, Arc::make_mut(row));
                }
            }
        }
        let mut rows: HashMap<&str, &mut Arc<FrequentSection>> = self
            .identity
            .rows
            .values_mut()
            .map(|row| {
                let IdentityRow { real_id, section } = row;
                let real_id: &String = real_id;
                (real_id.as_str(), section)
            })
            .collect();
        for idx in indices {
            let Some(row) = rows.get_mut(self.sections[idx].id.as_str()) else {
                edit(idx, Arc::make_mut(&mut self.sections[idx]));
                continue;
            };
            if Arc::ptr_eq(row, &self.sections[idx]) {
                edit_shared(&mut self.sections, idx, row, |section| edit(idx, section));
            } else {
                edit(idx, Arc::make_mut(row));
                edit(idx, Arc::make_mut(&mut self.sections[idx]));
            }
        }
    }

    /// [`edit_sections`](Self::edit_sections) for the visible section with
    /// `section_id`. False when no such section is held.
    pub(crate) fn edit_section(
        &mut self,
        section_id: &str,
        mut edit: impl FnMut(&mut FrequentSection),
    ) -> bool {
        let Some(idx) = self.sections.iter().position(|s| s.id == section_id) else {
            return false;
        };
        self.edit_sections([idx], |_, section| edit(section));
        true
    }

    /// Point each identity row at the visible section loaded for its real id,
    /// so the two hold one payload.
    ///
    /// The tables own the section's fields, so the loaded section is what both
    /// keep, with one exception: the members stay in the order the registry
    /// holds them. The load reads them sorted, the detect that wrote them did
    /// not, and the order is what a later fold appends to, so the registry
    /// restored from its blob stays exactly the registry that wrote it. A row
    /// whose members differ from the loaded ones keeps its own payload: that
    /// is a row holding the members the athlete excluded, which the view
    /// leaves out and the registry must not lose.
    pub(crate) fn share_loaded_sections(&mut self) {
        self.identity_restore_if_owed();
        let loaded: HashMap<&str, usize> = self
            .sections
            .iter()
            .enumerate()
            .filter(|(_, s)| !s.is_user_defined)
            .map(|(idx, s)| (s.id.as_str(), idx))
            .collect();
        let mut adopt: Vec<(String, usize)> = Vec::new();
        for (pid, row) in &self.identity.rows {
            let Some(&idx) = loaded.get(row.real_id.as_str()) else {
                continue;
            };
            let visible = &self.sections[idx];
            if !Arc::ptr_eq(&row.section, visible) && same_members(&row.section, visible) {
                adopt.push((pid.clone(), idx));
            }
        }
        for (pid, idx) in adopt {
            let Some(row) = self.identity.rows.get_mut(&pid) else {
                continue;
            };
            let visible = &mut self.sections[idx];
            let shared = Arc::make_mut(visible);
            shared.activity_ids.clone_from(&row.section.activity_ids);
            shared
                .activity_portions
                .clone_from(&row.section.activity_portions);
            row.section = Arc::clone(visible);
        }
    }

    /// Seed the registry from the sections already loaded from the DB, adopting
    /// each existing id as a stable seed. Called once after `load_sections` so an
    /// existing install keeps its ids (positional, custom, or previously minted)
    /// and simply stops re-deriving them from that point, no migration, no id
    /// rewrite, user data intact.
    ///
    /// Only the wipe-managed auto sections (not user-defined) enter the registry;
    /// the durable-intent rows are owned by the DB directly and reach detection
    /// through suppression, never the registry. `seen` is primed with the whole
    /// current activity set so the first post-open detect folds nothing spuriously
    /// (the seeded sections already hold their DB members).
    ///
    /// In-memory only. The blob is derivable from the catalogue that seeded it,
    /// so the caller decides whether to persist it (see
    /// [`section_identity_reseed_decisive`](Self::section_identity_reseed_decisive)).
    pub(crate) fn section_identity_reseed(&mut self) {
        self.identity_restore_if_owed();
        let managed: Vec<Arc<FrequentSection>> = self
            .sections
            .iter()
            .filter(|s| !s.is_user_defined)
            .map(|s| self.with_excluded_members(s))
            .collect();

        let mut identity = SectionIdentity::default();
        let candidates: Vec<CandidateSection> = managed
            .iter()
            .map(|s| CandidateSection::from_section(s))
            .collect();
        // A fresh state mints one pure id per seed; join the real DB id onto each.
        let (_out, resolutions) = identity.hysteresis.step_assign(&candidates);
        for (j, section) in managed.into_iter().enumerate() {
            let real_id = section.id.clone();
            identity
                .rows
                .insert(resolutions[j].id.clone(), IdentityRow { real_id, section });
        }
        identity.seen = self.activity_metadata.keys().cloned().collect();
        // A download still storing keeps its ingest, begun afresh on the
        // reseeded registry by its next run.
        if self.identity.ingest.as_ref().is_some_and(|i| i.downloading) {
            identity.ingest = Some(Box::new(OpenIngest {
                downloading: true,
                ..OpenIngest::default()
            }));
        }
        self.identity = identity;
    }

    /// Reseed for a config change: the ids carry, and the next fold applies its
    /// dissolves and re-cuts without a streak.
    ///
    /// The debounce absorbs detector noise, and a config change is not noise:
    /// the user asked for different ground and the first batch under the new
    /// params is the answer. Without the arm, ground the new config no longer
    /// finds stays visible for `k` detects, which on a weekly-syncing library is
    /// weeks. The arm rides the registry blob, so it survives a kill and is
    /// still spent by the first fold rather than the first fold after a restart.
    pub(crate) fn section_identity_reseed_decisive(&mut self) {
        self.section_identity_reseed();
        self.identity.hysteresis.arm_decisive();
        self.section_identity_persist();
    }

    /// A download has begun storing rides: the runs from here on are one
    /// ingest. An ingest a killed download left open carries on, so the rides
    /// it stored and the rides the resumed download stores are counted
    /// together, as one download of them all would have counted them.
    ///
    /// Held in memory until a run records where the ingest began, which the
    /// save makes durable.
    pub fn ingest_download_started(&mut self) {
        self.identity_restore_if_owed();
        self.identity
            .ingest
            .get_or_insert_with(Default::default)
            .downloading = true;
    }

    /// The download has stored its last ride. The ingest closes once every
    /// stored ride has been detected, here if the runs already cover them, or
    /// after the run that does.
    ///
    /// A registry resumed from a backup held every ride the backup did not
    /// count while the download was open. When the runs already cover every
    /// stored ride, nothing else would ask for the run that counts those, so
    /// it is owed here.
    pub fn ingest_download_ended(&mut self) {
        self.identity_restore_if_owed();
        let Some(ingest) = self.identity.ingest.as_deref_mut() else {
            return;
        };
        ingest.downloading = false;
        let owes = self.identity.resumed
            && self
                .activity_metadata
                .keys()
                .any(|id| !self.identity.seen.contains(id));
        if owes {
            self.identity.owes_apply = true;
        }
        if self.identity.ingest_base().is_none() {
            self.identity.ingest = None;
            if owes {
                self.section_identity_persist();
            }
            return;
        }
        if !self.settle_open_ingest() {
            // Durable, so a kill before the closing run does not leave the
            // ingest waiting on a download that already ended.
            self.section_identity_persist();
        }
    }

    /// Close the open ingest when its download has ended and every pooled
    /// ride has been detected: the last run replayed all of them, so its view
    /// is the ingest's and nothing supersedes it. True when it closed.
    pub(crate) fn settle_open_ingest(&mut self) -> bool {
        self.identity_restore_if_owed();
        let Some(ingest) = self.identity.ingest.as_deref() else {
            return false;
        };
        if ingest.downloading
            || self
                .activity_metadata
                .keys()
                .any(|id| !self.processed_activity_ids.contains(id))
        {
            return false;
        }
        let recorded = ingest.base.is_some();
        self.identity.ingest = None;
        if recorded || self.identity.owes_apply {
            self.section_identity_persist();
        }
        true
    }

    /// Whether the saved catalogue does not yet show what the registry would,
    /// which owes a detect even with every ride detected.
    pub(crate) fn section_identity_owes_apply(&mut self) -> bool {
        self.identity_restore_if_owed();
        self.identity.owes_apply
    }

    /// Whether the registry holds where an open ingest began.
    #[cfg(any(test, feature = "synthetic"))]
    #[doc(hidden)]
    pub fn section_identity_ingest_base_held(&self) -> bool {
        self.identity.ingest_base().is_some()
    }

    /// The ids the open ingest's earlier runs minted that nothing durable
    /// holds, which a mint of this run may take again.
    ///
    /// A run replays the ingest from where it began, so a section an earlier
    /// run minted is minted again from the same ground, and has to come out
    /// under the same id or one download would number its sections by how
    /// many runs it took. An id stays held when the registry held it before
    /// the ingest, when a ledger row the earlier runs did not write names it,
    /// or when the athlete has pinned, kept or hidden its section.
    pub(super) fn superseded_section_ids(&self) -> BTreeSet<String> {
        let Some(ingest) = self.identity.ingest.as_deref() else {
            return BTreeSet::new();
        };
        let Some(base) = ingest.base.as_ref() else {
            return BTreeSet::new();
        };
        let held_before: BTreeSet<&str> = base.real_ids().collect();
        // The rows the earlier runs wrote: those under the ingest's key, or
        // with none the ranges the last of them recorded. Each statement binds
        // the key and both ranges, and reads the ranges only with no key.
        let key = ingest.run_key.as_deref();
        let LedgerRows { history, geometry } = ingest.superseded;
        let (history, geometry) = (history.unwrap_or((1, 0)), geometry.unwrap_or((1, 0)));
        let wrote_history = "(CASE WHEN ?1 IS NOT NULL THEN run_key IS ?1
                                   ELSE id BETWEEN ?2 AND ?3 END)";
        let wrote_geometry = "(CASE WHEN ?1 IS NOT NULL THEN run_key IS ?1
                                    ELSE rowid BETWEEN ?4 AND ?5 END)";
        let mut candidates: BTreeSet<String> = self
            .identity
            .real_ids()
            .chain(
                self.sections
                    .iter()
                    .filter(|s| !s.is_user_defined)
                    .map(|s| s.id.as_str()),
            )
            .filter(|id| !held_before.contains(id))
            .map(str::to_string)
            .collect();
        let named = |sql: &str| -> Vec<String> {
            self.db
                .prepare(sql)
                .and_then(|mut stmt| {
                    stmt.query_map(
                        rusqlite::params![key, history.0, history.1, geometry.0, geometry.1],
                        |row| row.get::<_, String>(0),
                    )
                    .map(|rows| rows.filter_map(|r| r.ok()).collect())
                })
                .unwrap_or_default()
        };
        candidates.extend(
            named(&format!(
                "SELECT DISTINCT section_id FROM section_history WHERE {wrote_history}"
            ))
            .into_iter()
            .chain(named(&format!(
                "SELECT DISTINCT section_id FROM section_geometry WHERE {wrote_geometry}"
            )))
            .filter(|id| !held_before.contains(id.as_str())),
        );
        // The section's id goes in as ?6, after the marks.
        let Ok(mut held) = self.db.prepare(&format!(
            "SELECT EXISTS (SELECT 1 FROM section_history
                            WHERE section_id = ?6 AND NOT {wrote_history})
                 OR EXISTS (SELECT 1 FROM section_geometry
                            WHERE section_id = ?6 AND NOT {wrote_geometry})
                 OR EXISTS (SELECT 1 FROM section_pins WHERE section_id = ?6)
                 OR EXISTS (SELECT 1 FROM section_intents WHERE id = ?6)
                 OR EXISTS (SELECT 1 FROM sections
                            WHERE id = ?6 AND NOT ({DERIVED_SECTION_PREDICATE}))"
        )) else {
            return BTreeSet::new();
        };
        candidates.retain(|id| {
            !held
                .query_row(
                    rusqlite::params![key, history.0, history.1, geometry.0, geometry.1, id],
                    |row| row.get::<_, bool>(0),
                )
                .unwrap_or(true)
        });
        candidates
    }

    /// Run a replay of detection catalogues through the identity + hysteresis
    /// layer, one hysteresis step per arrival, returning the VISIBLE catalogue
    /// to persist plus the lifecycle events the steps fired: stable ids carried
    /// onto surviving ground, fresh ids minted for new ground, dissolves and
    /// re-cuts debounced. The debounce counts arrivals, so a replay of `n`
    /// steps lands where `n` applies of one step each land, and a step of many
    /// arrivals credits each change with the arrivals dated from the first one
    /// that rode its ground. Operates on
    /// `identity` (a clone the caller commits only on a durable save) so a
    /// failed save never advances the registry past the DB; the events become
    /// durable in the same save transaction, so a rolled-back save also drops
    /// them. A replay with no step moves nothing and fires nothing.
    pub(crate) fn section_identity_apply_into<K: Ord>(
        &self,
        identity: &mut SectionIdentity,
        replay: SectionReplay<K>,
    ) -> SqlResult<ReplayApplied> {
        let context = ReplayContext::capture(self, self.apply_pool.as_ref())?;
        let section_ids = self.sections.iter().map(|s| s.id.clone()).collect();
        Ok(ReplaySource::replay(
            identity,
            replay,
            ReplaySource {
                context: &context,
                metadata: &self.activity_metadata,
                boundary_records: &self.boundary_records,
                section_ids: &section_ids,
                conn: &self.db,
            },
        ))
    }
}
