//! The pass rule a library's stored traversals were counted and timed under.
//!
//! A section's rows are written once and only ever added to, so a change to
//! what counts as a pass, or to how a pass is timed, leaves every stored row
//! under the old rule.
//! The stamp in `schema_info` says which rule the rows hold, and a build that
//! moves [`PASS_RULE_VERSION`] recounts every section against its stored line
//! on the next open.

use crate::persistence::PersistentEngine;
use crate::persistence::job_runs::{
    BackgroundJob, FfiRunEnd, JobRun, RunItem, RunItemKind, RunItemRole, RunOutcome,
    record_job_run_items,
};
use crate::persistence::schema_info;
use crate::poison::Recover;
use rusqlite::params;

/// Bump this when what counts as a traversal of a section, or the time of one,
/// changes.
pub(crate) const PASS_RULE_VERSION: i32 = 5;

const STAMP_KEY: &str = "pass_rule_version";

/// The libraries whose recount is running now, by file path.
///
/// The background jobs read holds a connection and no engine, so the running
/// flag cannot live on the engine. It is process-global like the other jobs'
/// phases, keyed by path so one library's recount is never another's.
static RECOUNTING: std::sync::Mutex<Vec<String>> = std::sync::Mutex::new(Vec::new());

/// Marks a library's recount as running until it is dropped, so a panic in the
/// recount cannot leave the row spinning.
pub(crate) struct RecountRunning(String);

impl RecountRunning {
    pub(crate) fn begin(path: &str) -> Self {
        RECOUNTING.lock_recover().push(path.to_string());
        Self(path.to_string())
    }
}

impl Drop for RecountRunning {
    fn drop(&mut self) {
        {
            let mut running = RECOUNTING.lock_recover();
            if let Some(at) = running.iter().position(|path| *path == self.0) {
                running.swap_remove(at);
            }
        }
        crate::observer::jobs_changed();
    }
}

/// Whether the library at `path` has a recount running.
pub(crate) fn pass_recount_running(path: &str) -> bool {
    RECOUNTING
        .lock_recover()
        .iter()
        .any(|running| running == path)
}

/// What one recount did, for the run's last-run row and for tests.
#[derive(Debug, Clone)]
pub struct PassRecountReport {
    /// The thread the recount ran on.
    pub thread: std::thread::ThreadId,
    /// Sections it took on.
    pub sections: usize,
    /// Whether every section recounted and the rule was stamped. A member
    /// whose track does not read keeps its rows and does not hold this back.
    pub complete: bool,
    /// Members whose stored track did not read, so their rows were kept.
    pub unreadable: usize,
    /// The sections whose rows moved, with their pass counts before and
    /// after.
    pub changed: Vec<RecountedSection>,
    /// The sections whose recount failed.
    pub failed: Vec<String>,
}

/// What the repairs an open started did, each `None` when it was not owed.
pub struct SectionRepairs {
    pub recount: Option<PassRecountReport>,
    pub recut: Option<crate::persistence::sections::identity::RegistryRecutReport>,
}

/// A section the recount rewrote to different rows.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RecountedSection {
    pub id: String,
    /// Passes the section held before.
    pub before: usize,
    /// Passes it holds now.
    pub after: usize,
}

impl PersistentEngine {
    /// Start the recount of every section's rows under the current pass rule,
    /// if the stamp is behind, and the re-cut of the registry's members, if it
    /// is owed.
    ///
    /// A large upgraded library rewrites its whole junction table, which is far
    /// over the launch budget, so the recount runs on its own thread and
    /// connection, as the backup does. Screens read the stored counts until it
    /// settles, each section swapping atomically from its old rows to its new,
    /// then the engine reloads and announces. The stamp is written only when
    /// every section recounted, so an interrupted or failed run is retried on
    /// the next open. A member whose track does not read keeps its rows and is
    /// counted, not retried: a recount cannot read a track that is not there,
    /// and a track arriving later rematches its own sections. Failure is logged, not propagated: a stale count is a
    /// wrong number, and refusing to open over it would cost the athlete
    /// everything else.
    ///
    /// The re-cut reads every member's track, seconds on a large library, so
    /// it follows the recount on the same thread and writes only its result
    /// under the engine lock.
    pub(crate) fn start_section_repairs(&mut self) {
        if self.section_repairs.is_some() || self.db_path == ":memory:" {
            return;
        }
        let recount = self.stored_pass_rule() < PASS_RULE_VERSION;
        let recut = self.registry_recut_owed();
        if !recount && !recut {
            return;
        }
        let db_path = self.db_path.clone();
        let install = self
            .install_on_open
            .unwrap_or_else(crate::persistence::engine_install);
        // Taken before the thread starts, so a read right after the open
        // already sees it running.
        let running = recount.then(|| RecountRunning::begin(&db_path));
        self.section_repairs = Some(crate::threads::spawn_background(
            "veloq-recount",
            move || SectionRepairs {
                recount: running.map(|running| run_pass_recount(&db_path, install, running)),
                recut: recut.then(|| {
                    crate::persistence::sections::identity::run_registry_recut(&db_path, install)
                }),
            },
        ));
    }

    /// Wait for the repairs an open started, and take their result onto this
    /// engine. `None` when none was running.
    #[doc(hidden)]
    pub fn wait_for_section_repairs(&mut self) -> Option<SectionRepairs> {
        let mut repairs = self.section_repairs.take()?.join().ok()?;
        if repairs.recount.as_ref().is_some_and(|r| r.sections > 0) {
            self.adopt_recounted_sections();
        }
        if let Some(recut) = repairs.recut.as_mut() {
            self.store_handed_back_recut(recut);
        }
        Some(repairs)
    }

    /// Wait for the repairs an open started, and answer the recount's report.
    /// `None` when no recount was running.
    #[doc(hidden)]
    pub fn wait_for_pass_recount(&mut self) -> Option<PassRecountReport> {
        self.wait_for_section_repairs()?.recount
    }

    pub(crate) fn stored_pass_rule(&self) -> i32 {
        schema_info::get_integer(&self.db, STAMP_KEY)
            .ok()
            .flatten()
            .and_then(|v| i32::try_from(v).ok())
            .unwrap_or(0)
    }

    /// Recount every section, each in one transaction so a reader sees a
    /// section's old rows or its new and never half. Auto, pinned and
    /// user-defined sections all go through the edit path's rematch, so
    /// exclusions and hand-attached rides carry across.
    pub(crate) fn recount_every_section(&mut self, install: u64) -> PassRecountReport {
        let thread = std::thread::current().id();
        let ids: Vec<String> = match self.section_ids_for_recount() {
            Ok(ids) => ids,
            Err(e) => {
                log::warn!("veloqrs: [pass rule] could not list sections: {e}");
                return PassRecountReport {
                    thread,
                    sections: 0,
                    complete: false,
                    unreadable: 0,
                    changed: Vec::new(),
                    failed: Vec::new(),
                };
            }
        };
        let mut complete = true;
        let mut unreadable_members = 0;
        let mut changed = Vec::new();
        let mut failed = Vec::new();
        for id in &ids {
            let recounted = guarded_write(install, || {
                self.stored_section_polyline(id).and_then(|line| {
                    self.in_write_txn(|engine| {
                        let before = engine.section_rows(id).map_err(|e| e.to_string())?;
                        let rematched = engine.rematch_section_rows(id, &line)?;
                        let after = engine.section_rows(id).map_err(|e| e.to_string())?;
                        let moved = (before != after).then_some(RecountedSection {
                            id: id.clone(),
                            before: before.len(),
                            after: after.len(),
                        });
                        Ok((rematched, moved))
                    })
                })
            });
            let recounted = recounted.map(|((departed, unreadable), moved)| {
                changed.extend(moved);
                (departed, unreadable)
            });
            match recounted {
                Ok((_, unreadable)) if unreadable.is_empty() => {}
                Ok((_, unreadable)) => {
                    log::warn!(
                        "veloqrs: [pass rule] recount of {id} left {} members whose track does not read",
                        unreadable.len()
                    );
                    unreadable_members += unreadable.len();
                }
                Err(e) => {
                    log::warn!("veloqrs: [pass rule] recount of {id} failed: {e}");
                    complete = false;
                    failed.push(id.clone());
                    if !install_is_current(install) {
                        break;
                    }
                }
            }
        }
        // The rematch writes rows with no lap time. The backfill times them
        // between the section's gates before any badge reads them.
        let backfilled = guarded_write(install, || {
            self.backfill_section_performance_cache();
            Ok(())
        });
        if backfilled.is_err() {
            complete = false;
        }
        if !ids.is_empty() {
            // The indicator pass judges a record on measured coverage, and
            // the rematch wrote its rows unmeasured.
            let indicators = guarded_write(install, || {
                self.backfill_section_coverage();
                self.recompute_activity_indicators()
                    .map_err(|e| e.to_string())
            });
            if let Err(e) = indicators {
                log::warn!("veloqrs: [pass rule] indicators not recomputed: {e}");
                complete = false;
            }
        }
        if complete {
            let stamped = guarded_write(install, || {
                schema_info::set(&self.db, STAMP_KEY, &PASS_RULE_VERSION.to_string())
                    .map_err(|e| e.to_string())
            });
            if let Err(e) = stamped {
                log::warn!("veloqrs: [pass rule] could not stamp v{PASS_RULE_VERSION}: {e}");
                complete = false;
            }
        }
        PassRecountReport {
            thread,
            sections: ids.len(),
            complete,
            unreadable: unreadable_members,
            changed,
            failed,
        }
    }

    /// The rows a section holds, by activity and portion range.
    fn section_rows(&self, id: &str) -> rusqlite::Result<Vec<(String, i64, i64)>> {
        self.db
            .prepare_cached(
                "SELECT activity_id, start_index, end_index FROM section_activities
                 WHERE section_id = ?1 ORDER BY activity_id, start_index, end_index",
            )?
            .query_map([id], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))?
            .collect()
    }

    /// Put this engine's memory on the rows a recount wrote on another
    /// connection.
    pub(crate) fn adopt_recounted_sections(&mut self) {
        if let Err(e) = self.load_sections() {
            log::warn!("veloqrs: [pass rule] reloading sections failed: {e}");
        }
        self.clear_memory_caches();
        self.refresh_section_rank_inputs();
    }

    /// A library with no sections holds nothing counted under any rule, so a
    /// new install is stamped at its first open and never recounts.
    pub(crate) fn stamp_pass_rule_on_empty_library(&self) {
        if let Err(e) = self.db.execute(
            "INSERT OR IGNORE INTO schema_info (key, value)
             SELECT ?, ? WHERE NOT EXISTS (SELECT 1 FROM sections)",
            params![STAMP_KEY, PASS_RULE_VERSION.to_string()],
        ) {
            log::warn!("veloqrs: [pass rule] could not stamp a new library: {e}");
        }
    }

    fn section_ids_for_recount(&self) -> rusqlite::Result<Vec<String>> {
        let mut stmt = self.db.prepare("SELECT id FROM sections ORDER BY id")?;
        stmt.query_map([], |r| r.get(0))?.collect()
    }
}

fn install_is_current(install: u64) -> bool {
    crate::persistence::engine_install() == install
}

/// Run one of the recount's writes under the suspension hold and the
/// lifecycle lock, and only while `install` is still the open library.
///
/// The recount writes on a connection of its own, so the engine lock does not
/// gate it. Without the hold a suspension would not wait for its transaction,
/// and without the install check a restore would receive a stamp and rematched
/// rows for a library the recount never read. Refused, the write runs nothing.
pub(crate) fn guarded_write<T>(
    install: u64,
    write: impl FnOnce() -> Result<T, String>,
) -> Result<T, String> {
    use crate::persistence::guarded_write::{Refused, guarded};
    match guarded(&|| !install_is_current(install), write) {
        Ok(result) => result,
        Err(Refused::Suspended) => Err("the engine is suspended".to_string()),
        Err(Refused::Moved) => Err("the library was replaced".to_string()),
    }
}

fn run_pass_recount(db_path: &str, install: u64, running: RecountRunning) -> PassRecountReport {
    let started_at = crate::persistence::attempts::now_ms();
    let thread = std::thread::current().id();
    let opened = PersistentEngine::new_for_push(db_path).and_then(|mut engine| {
        engine.load_for_push()?;
        Ok(engine)
    });
    let (report, summary_db) = match opened {
        Ok(mut engine) => {
            let report = engine.recount_every_section(install);
            record_pass_recount(&engine.db, &report, started_at);
            (report, Some(engine))
        }
        Err(e) => {
            log::warn!("veloqrs: [pass rule] recount could not open the library: {e}");
            (
                PassRecountReport {
                    thread,
                    sections: 0,
                    complete: false,
                    unreadable: 0,
                    changed: Vec::new(),
                    failed: Vec::new(),
                },
                None,
            )
        }
    };
    drop(summary_db);
    if report.sections > 0 {
        crate::persistence::with_persistent_engine_for(install, |e| {
            e.adopt_recounted_sections();
        });
    }
    // Settled before the announcement, so the read it prompts sees the job
    // finished. Announced even for an empty library, which still wrote a run.
    drop(running);
    crate::observer::notify(crate::observer::Announcement::DetectionApplied);
    report
}

/// Record the recount's run. A recount that did not finish recounts every
/// section on the next open, so all of them are left; one that finished
/// leaves none, and names the members whose track did not read as out of
/// reach.
pub(crate) fn record_pass_recount(
    conn: &rusqlite::Connection,
    report: &PassRecountReport,
    started_at: i64,
) {
    let handled = u32::try_from(report.sections).unwrap_or(u32::MAX);
    let ended_because = if !report.complete {
        if crate::persistence::suspension::is_suspended() {
            FfiRunEnd::AppClosed
        } else {
            FfiRunEnd::error(crate::persistence::job_failures::FfiJobFailureReason::Other)
        }
    } else if report.unreadable > 0 {
        FfiRunEnd::OutOfReach
    } else {
        FfiRunEnd::Finished
    };
    let items: Vec<RunItem> = report
        .changed
        .iter()
        .map(|section| {
            RunItem::new(
                RunItemRole::Changed,
                RunItemKind::Section,
                section.id.as_str(),
            )
            .with_detail(format!("{} -> {}", section.before, section.after))
        })
        .chain(report.failed.iter().map(|id| {
            RunItem::new(RunItemRole::Failed, RunItemKind::Section, id.as_str()).with_reason(
                FfiRunEnd::error(crate::persistence::job_failures::FfiJobFailureReason::Other)
                    .token(),
            )
        }))
        .collect();
    let changed = u32::try_from(report.changed.len()).unwrap_or(u32::MAX);
    let failed = u32::try_from(report.failed.len()).unwrap_or(u32::MAX);
    record_job_run_items(
        conn,
        &JobRun {
            job: BackgroundJob::PassRecount,
            finished_at: crate::persistence::attempts::now_ms().into(),
            outcome: if report.complete {
                RunOutcome::Complete
            } else {
                RunOutcome::Partial
            },
            handled,
            added: 0,
            changed,
            retired: 0,
            failed,
            ended_because: Some(ended_because),
            left: Some(if report.complete { 0 } else { handled }),
        },
        Some(started_at),
        &items,
    );
}
