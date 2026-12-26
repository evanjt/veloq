//! The job that works out, from what the phone keeps, the figures each
//! activity is owed: its best efforts, zone times, curve figures and map line.
//!
//! Four passes do the work, each on a thread and in a slot of its own, so one
//! never waits for another. This module owns what they share as one job:
//! whether any part runs, the activities still missing any part (counted once
//! each, in one statement), what the job set out to do when it began, and the
//! run each part records when it ends.

use std::collections::HashSet;
use std::sync::atomic::{AtomicU32, AtomicUsize, Ordering};

use rusqlite::{Connection, Result as SqlResult};

use super::job_runs::{BackgroundJob, FfiRunEnd, JobRun, RunOutcome, record_job_run};
use super::{PersistentEngine, with_persistent_engine_for};
use crate::persistence::start::FfiStartOutcome;

/// Parts running now.
static PARTS: AtomicUsize = AtomicUsize::new(0);

/// The activities owed when the job began, zero before the count lands.
static SET_OUT: AtomicU32 = AtomicU32::new(0);

/// The activities still missing any of the four parts, each counted once.
pub(crate) fn owed_count(conn: &Connection) -> SqlResult<u64> {
    let sql = format!(
        "SELECT COUNT(*) FROM (
             SELECT a.id {}
             UNION SELECT m.activity_id {}
             UNION SELECT a.id {}
             UNION SELECT t.activity_id {}
         )",
        super::climb_bests::owed_from_sql(),
        super::fitness::ride_metrics::owed_from_where(),
        super::fitness::curve_backfill::owed_from_sql(),
        super::activity_lines::owed_from_sql(),
    );
    conn.query_row(&sql, [], |row| row.get::<_, i64>(0))
        .map(|count| u64::try_from(count).unwrap_or(0))
}

/// What the job set out to do, while any part runs.
pub(crate) fn running() -> Option<u32> {
    (PARTS.load(Ordering::SeqCst) > 0).then(|| SET_OUT.load(Ordering::SeqCst))
}

/// One part's hold on the job, taken before its thread starts so a read right
/// after the start already sees the job running, and let go when the part ends.
pub(crate) struct Part {
    first: bool,
}

impl Part {
    pub(crate) fn begin() -> Self {
        let first = PARTS.fetch_add(1, Ordering::SeqCst) == 0;
        if first {
            SET_OUT.store(0, Ordering::SeqCst);
        }
        Self { first }
    }

    /// The part that began the job counts what it sets out to do, on its own
    /// thread, so the start never waits on the count.
    pub(crate) fn set_out(&self) {
        if !self.first {
            return;
        }
        if let Ok(Ok(owed)) = crate::error::with_reader(owed_count) {
            SET_OUT.fetch_max(u32::try_from(owed).unwrap_or(u32::MAX), Ordering::SeqCst);
        }
    }
}

impl Drop for Part {
    fn drop(&mut self) {
        if PARTS.fetch_sub(1, Ordering::SeqCst) == 1 {
            SET_OUT.store(0, Ordering::SeqCst);
            crate::observer::jobs_changed();
        }
    }
}

/// Start every part the library owes, as Run now asks.
pub(crate) fn start_all() -> FfiStartOutcome {
    let outcomes = [
        super::climb_bests::start_backfill(),
        super::fitness::ride_metrics::start_backfill(),
        super::fitness::curve_backfill::start_backfill(),
        super::activity_lines::start_backfill(),
    ];
    for wanted in [
        FfiStartOutcome::Started,
        FfiStartOutcome::Busy,
        FfiStartOutcome::NotOwed,
    ] {
        if outcomes.contains(&wanted) {
            return wanted;
        }
    }
    FfiStartOutcome::NotReady
}

/// What one part's run did.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub(crate) struct Tally {
    /// Activities the part took on.
    pub(crate) handled: u32,
    /// Activities that gained the part.
    pub(crate) changed: u32,
    /// Activities taken on and left without it, which a later run meets again.
    pub(crate) failed: u32,
    /// The error that ended the run early.
    pub(crate) error: Option<String>,
}

impl Tally {
    /// Add a page: the activities it took on and those that gained the part.
    pub(crate) fn page(&mut self, took: usize, gained: usize) {
        let whole = |n: usize| u32::try_from(n).unwrap_or(u32::MAX);
        self.handled = self.handled.saturating_add(whole(took));
        self.changed = self.changed.saturating_add(whole(gained));
        self.failed = self
            .failed
            .saturating_add(whole(took.saturating_sub(gained)));
    }

    /// The run as the jobs list keeps it.
    pub(crate) fn run(&self, finished_at: i64) -> JobRun {
        let (outcome, ended_because) = match &self.error {
            Some(error) => (RunOutcome::Failed, FfiRunEnd::from_error_text(error)),
            None if self.failed > 0 => (RunOutcome::Partial, FfiRunEnd::Finished),
            None => (RunOutcome::Complete, FfiRunEnd::Finished),
        };
        JobRun {
            job: BackgroundJob::ActivityFigures,
            finished_at: crate::WholeNumber(finished_at),
            outcome,
            handled: self.handled,
            added: 0,
            changed: self.changed,
            retired: 0,
            failed: self.failed,
            ended_because: Some(ended_because),
            left: None,
        }
    }

    /// Record the run on `conn`, when it took anything on or failed.
    pub(crate) fn record(&self, conn: &Connection, started_ms: i64) {
        if self.handled > 0 || self.error.is_some() {
            record_job_run(conn, &self.run(super::attempts::now_ms()), Some(started_ms));
        }
    }
}

/// The library a part works on: the one published as an install, or an engine
/// in hand.
pub(crate) trait Library {
    fn with<T>(&mut self, work: impl FnOnce(&mut PersistentEngine) -> T) -> Option<T>;
}

/// The library published as this install, which ends the part when replaced.
pub(crate) struct Published(pub(crate) u64);

impl Library for Published {
    fn with<T>(&mut self, work: impl FnOnce(&mut PersistentEngine) -> T) -> Option<T> {
        with_persistent_engine_for(self.0, work)
    }
}

impl Library for PersistentEngine {
    fn with<T>(&mut self, work: impl FnOnce(&mut PersistentEngine) -> T) -> Option<T> {
        Some(work(self))
    }
}

/// Work a part off a page at a time, each page under its own hold of the
/// engine lock so a sync or a read waits for one page and not the library,
/// then record the run. `page` answers the activities it took on and those
/// that gained the part, and takes none once nothing is owed. A library
/// replaced meanwhile ends the part with nothing recorded, and a failed page
/// ends it as failed.
pub(crate) fn work_off(
    library: &mut impl Library,
    part: &str,
    mut page: impl FnMut(&mut PersistentEngine, &mut HashSet<String>) -> SqlResult<(usize, usize)>,
) -> Tally {
    let started_ms = super::attempts::now_ms();
    let mut attempted = HashSet::new();
    let mut tally = Tally::default();
    loop {
        match library.with(|engine| page(engine, &mut attempted)) {
            None => return tally,
            Some(Ok((0, _))) => break,
            Some(Ok((took, gained))) => tally.page(took, gained),
            Some(Err(error)) => {
                log::warn!("[Figures] {part} stopped: {error}");
                tally.error = Some(error.to_string());
                break;
            }
        }
        std::thread::yield_now();
    }
    library.with(|engine| tally.record(&engine.db, started_ms));
    tally
}
