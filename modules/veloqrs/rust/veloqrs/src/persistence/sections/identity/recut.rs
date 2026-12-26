//! The registry's members cut over the line their section holds.
//!
//! An arrival folded into a carried section used to be given the passes of the
//! run's own cut, counted over that run's line, so a section that kept one line
//! through several arrivals holds rows cut over several lines. The registry
//! payload is the source the stored rows are written from, so the repair is
//! made there, once per install.

use super::*;
use crate::persistence::schema_info;

/// `schema_info` key set once every registered section's members are cut over
/// the line the section holds.
const RECUT_KEY: &str = "registry_portions_recut";

/// A pass is its span and direction on the activity's own track. Its distance
/// follows from them, so a stored distance that differs only in rounding is not
/// a pass cut over another line, and re-timing it would move the athlete's
/// laps for nothing.
fn same_pass(a: &tracematch::SectionPortion, b: &tracematch::SectionPortion) -> bool {
    a.start_index == b.start_index && a.end_index == b.end_index && a.direction == b.direction
}

fn same_passes(a: &[&tracematch::SectionPortion], b: &[tracematch::SectionPortion]) -> bool {
    a.len() == b.len() && a.iter().zip(b).all(|(x, y)| same_pass(x, y))
}

impl SectionIdentity {
    /// Re-cut every member of every visible row over the row's own line.
    ///
    /// A member's portions are replaced when the cut gives a pass and it
    /// differs, and kept when it gives none or the track does not read: that is
    /// unknown, not departed. Returns the members changed.
    pub(super) fn recut_portions(
        &mut self,
        track_of: &mut dyn FnMut(&str) -> Option<Vec<GpsPoint>>,
        config: &SectionConfig,
    ) -> usize {
        let mut changed = 0;
        for row in self.rows.values_mut() {
            let Some(line) = tracematch::PreparedLine::new(&row.section.polyline, config) else {
                continue;
            };
            let mut replacements: Vec<(String, Vec<tracematch::SectionPortion>)> = Vec::new();
            for aid in &row.section.activity_ids {
                let Some(track) = track_of(aid) else { continue };
                let cut = line.portions(aid, &track);
                if cut.is_empty() {
                    continue;
                }
                let held: Vec<_> = row
                    .section
                    .activity_portions
                    .iter()
                    .filter(|p| p.activity_id == *aid)
                    .collect();
                if !same_passes(&held, &cut) {
                    replacements.push((aid.clone(), cut));
                }
            }
            if replacements.is_empty() {
                continue;
            }
            changed += replacements.len();
            let section = Arc::make_mut(&mut row.section);
            for (aid, cut) in replacements {
                let at = section
                    .activity_portions
                    .iter()
                    .position(|p| p.activity_id == aid)
                    .unwrap_or(section.activity_portions.len());
                section.activity_portions.retain(|p| p.activity_id != aid);
                let at = at.min(section.activity_portions.len());
                section.activity_portions.splice(at..at, cut);
            }
        }
        changed
    }
}

/// The re-cut computed off the engine: the registry blob it read, as stored,
/// and that registry with its members re-cut.
pub(crate) struct RecutPlan {
    stored: Vec<u8>,
    identity: SectionIdentity,
    changed: usize,
}

/// What one re-cut off the open did.
pub struct RegistryRecutReport {
    /// The thread that read the tracks.
    pub thread: std::thread::ThreadId,
    /// Members whose passes the re-cut replaced.
    pub changed: usize,
    /// Whether the rows and the marker were written.
    pub stored: bool,
    /// How long the store held the engine lock.
    pub lock_hold: Option<std::time::Duration>,
    /// A plan no engine took, which the engine that waits for the repairs
    /// stores itself.
    plan: Option<RecutPlan>,
}

/// Re-cut the registry of the library at `db_path` on this thread and its own
/// connection, then store the result through the engine `install` names.
///
/// Every track is read here, with no lock held. A registry that moved while
/// the cut ran is not written over: the marker stays unset and the next open
/// cuts it again.
pub(crate) fn run_registry_recut(db_path: &str, install: u64) -> RegistryRecutReport {
    let mut report = RegistryRecutReport {
        thread: std::thread::current().id(),
        changed: 0,
        stored: false,
        lock_hold: None,
        plan: None,
    };
    let opened = PersistentEngine::new_for_push(db_path).and_then(|mut engine| {
        engine.load_for_push()?;
        Ok(engine)
    });
    let mut engine = match opened {
        Ok(engine) => engine,
        Err(e) => {
            log::warn!("veloqrs: [registry recut] could not open the library: {e}");
            return report;
        }
    };
    let Some(plan) = engine.plan_registry_recut() else {
        return report;
    };
    report.changed = plan.changed;
    let mut slot = Some(plan);
    // The lifecycle lock first: the open that started this thread holds it
    // until its engine is installed, and the store needs that engine.
    let moved = || crate::persistence::engine_install() != install;
    let stored = crate::persistence::guarded_write::guarded(&moved, || {
        crate::persistence::with_persistent_engine_for(install, |open| {
            // An engine on another file shares the install number only in tests.
            if open.db_path != db_path {
                return None;
            }
            slot.take().map(|plan| open.store_registry_recut(plan))
        })
        .flatten()
    })
    .ok()
    .flatten();
    match stored {
        Some(Ok(hold)) => {
            report.stored = true;
            report.lock_hold = Some(hold);
            if report.changed > 0 {
                let measured =
                    crate::persistence::sections::pass_rule::guarded_write(install, || {
                        engine.measure_re_cut_rows();
                        Ok(())
                    });
                if let Err(e) = measured {
                    log::warn!("veloqrs: [registry recut] coverage not measured: {e}");
                }
                crate::observer::notify(crate::observer::Announcement::DetectionApplied);
            }
        }
        Some(Err(e)) => log::warn!("veloqrs: [registry recut] not stored: {e}"),
        None => report.plan = slot.take(),
    }
    report
}

impl PersistentEngine {
    /// Whether the re-cut is owed on this library. A library with no
    /// registered section holds nothing cut over another line and is stamped
    /// here, without a read.
    pub(crate) fn registry_recut_owed(&mut self) -> bool {
        // The stamp first: a settled library owes no re-cut, and its open
        // leaves the registry's decode for later.
        if schema_info::get(&self.db, RECUT_KEY)
            .ok()
            .flatten()
            .is_some()
        {
            return false;
        }
        self.identity_restore_if_owed();
        if !self.identity.rows.is_empty() {
            return true;
        }
        if let Err(e) = schema_info::set(&self.db, RECUT_KEY, "1") {
            log::warn!("veloqrs: [registry recut] could not stamp: {e}");
        }
        false
    }

    /// Re-cut the stored registry's members over their sections' own lines,
    /// reading every member's track. `None` when the re-cut is stamped or no
    /// registry reads.
    fn plan_registry_recut(&self) -> Option<RecutPlan> {
        if schema_info::get(&self.db, RECUT_KEY)
            .ok()
            .flatten()
            .is_some()
        {
            return None;
        }
        let stored = match stored_registry(&self.db) {
            Ok(Some(stored)) => stored,
            Ok(None) => return None,
            Err(e) => {
                log::warn!("veloqrs: [registry recut] could not read the registry: {e}");
                return None;
            }
        };
        let Some(mut identity) = codec::untag_blob(SECTION_IDENTITY_BLOB_VERSION, &stored)
            .and_then(|body| codec::deserialize_gps_composite::<SectionIdentity>(body).ok())
        else {
            log::warn!("veloqrs: [registry recut] the registry does not decode");
            return None;
        };
        let changed =
            identity.recut_portions(&mut |aid| self.get_gps_track(aid), &self.section_config);
        Some(RecutPlan {
            stored,
            identity,
            changed,
        })
    }

    /// Write a re-cut's registry, the catalogue it shows and the marker in one
    /// transaction, if the stored registry is still the one it was cut from.
    /// Returns how long it took, which is how long the caller held the lock.
    fn store_registry_recut(&mut self, plan: RecutPlan) -> Result<std::time::Duration, String> {
        let began = std::time::Instant::now();
        self.identity_restore_if_owed();
        let current = stored_registry(&self.db).map_err(|e| e.to_string())?;
        if current.as_deref() != Some(plan.stored.as_slice()) {
            return Err("the registry moved while the re-cut ran".to_string());
        }
        if plan.changed == 0 {
            schema_info::set(&self.db, RECUT_KEY, "1").map_err(|e| e.to_string())?;
            return Ok(began.elapsed());
        }
        let previous = std::mem::replace(&mut self.identity, plan.identity);
        self.share_loaded_sections();
        let written = self.in_write_txn(|engine| {
            engine
                .apply_section_registry_view()
                .map_err(|e| e.to_string())?;
            schema_info::set(&engine.db, RECUT_KEY, "1").map_err(|e| e.to_string())
        });
        if let Err(e) = written {
            self.identity = previous;
            if let Err(e) = self.load_sections() {
                log::warn!("veloqrs: [registry recut] reloading sections failed: {e}");
            }
            self.clear_memory_caches();
            return Err(e);
        }
        // The save ranked on a connection of its own, which could not see
        // rows this transaction had not yet committed.
        self.rank_after_write();
        let hold = began.elapsed();
        log::info!(
            "veloqrs: [registry recut] stored {} members, engine lock held {} ms",
            plan.changed,
            hold.as_millis()
        );
        Ok(hold)
    }

    /// Store a re-cut no engine took on its thread, on this one.
    pub(crate) fn store_handed_back_recut(&mut self, report: &mut RegistryRecutReport) {
        let Some(plan) = report.plan.take() else {
            return;
        };
        match self.store_registry_recut(plan) {
            Ok(hold) => {
                report.stored = true;
                report.lock_hold = Some(hold);
                if report.changed > 0 {
                    self.measure_re_cut_rows();
                }
            }
            Err(e) => log::warn!("veloqrs: [registry recut] not stored: {e}"),
        }
    }

    /// Measure the coverage of the rows a re-cut wrote, which reads their
    /// tracks, then rank their sections on it.
    fn measure_re_cut_rows(&mut self) {
        self.backfill_section_coverage();
        self.refresh_section_rank_inputs();
    }

    /// Re-cut the registry's members over their sections' own lines on this
    /// thread and write the registry's view of the catalogue, so the stored
    /// rows follow and the changed passes are timed afresh. Returns the
    /// members changed. The open runs the re-cut off its thread instead.
    #[doc(hidden)]
    pub fn recut_registry_portions(&mut self) -> usize {
        self.identity_restore_if_owed();
        let config = self.section_config.clone();
        let mut identity = std::mem::take(&mut self.identity);
        let changed = identity.recut_portions(&mut |aid| self.get_gps_track(aid), &config);
        self.identity = identity;
        if changed == 0 {
            return 0;
        }
        if let Err(e) = self.apply_section_registry_view() {
            log::warn!("veloqrs: [registry recut] could not write the catalogue: {e}");
            return 0;
        }
        self.backfill_section_coverage();
        // Rewriting a section's row drops its stored ranking inputs, and this
        // runs outside the write path that would restore them.
        self.refresh_section_rank_inputs();
        changed
    }
}

pub(super) fn stored_registry(conn: &Connection) -> SqlResult<Option<Vec<u8>>> {
    conn.query_row(
        "SELECT blob FROM identity_state WHERE key = ?",
        rusqlite::params![SECTION_IDENTITY_KEY],
        |row| row.get(0),
    )
    .optional()
}
