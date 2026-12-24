//! The per-ride curve figures owed to activities whose streams were stored
//! before the figures were kept as the streams were written.
//!
//! A window that closed before today is worked out from those figures, so an
//! intervals.icu activity with streams and no row is missing from it.
//! [`start_backfill`] works the owed activities off on a thread of its own, in
//! pages, each under its own hold of the engine lock. The count and the pass
//! read only what is stored, so neither needs a credential, and asking at
//! every open costs one query when nothing is owed.

use rusqlite::{Connection, Result as SqlResult};
use std::collections::HashSet;
use std::sync::atomic::AtomicBool;

use super::curves_local::{curve_kinds_for, summarise_streamed};
use super::hr_curve;
use crate::persistence::start::FfiStartOutcome;
use crate::persistence::{PersistentEngine, with_persistent_engine_for};

/// Activities summarised under one hold of the engine lock.
const PAGE: usize = 25;

static RUNNING: AtomicBool = AtomicBool::new(false);

/// The activities that hold the streams a curve is made from and have no
/// figures for it, newest first, in every library.
pub(crate) fn owed_ids(conn: &Connection) -> SqlResult<Vec<String>> {
    let mut stmt = conn.prepare(
        "SELECT a.id, COALESCE(am.sport_type, t.sport_type),
                EXISTS (SELECT 1 FROM activity_streams s
                         WHERE s.activity_id = a.id AND s.kind = 'watts'),
                EXISTS (SELECT 1 FROM activity_streams s
                         WHERE s.activity_id = a.id
                           AND s.kind IN ('distance', 'velocity_smooth')),
                EXISTS (SELECT 1 FROM activity_streams s
                         WHERE s.activity_id = a.id AND s.kind = 'heartrate')
           FROM (SELECT id FROM activities UNION SELECT activity_id FROM activity_bodies) a
           LEFT JOIN activities t ON t.id = a.id
           LEFT JOIN activity_metrics am ON am.activity_id = a.id
          ORDER BY COALESCE(t.start_date, am.date) DESC",
    )?;
    let rows = stmt
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, Option<String>>(1)?,
                row.get::<_, bool>(2)?,
                row.get::<_, bool>(3)?,
                row.get::<_, bool>(4)?,
            ))
        })?
        .collect::<SqlResult<Vec<_>>>()?;
    let mut held =
        conn.prepare("SELECT 1 FROM activity_curves WHERE activity_id = ?1 AND kind = ?2 LIMIT 1")?;
    let mut owed = Vec::new();
    for (id, sport, watts, pace, heart_rate) in rows {
        let Some(sport) = sport else { continue };
        // Each kind the present sport names is owed on its own: a row of the
        // sport the activity had before a correction is no figure of this one.
        let mut curve_owed = false;
        for kind in curve_kinds_for(&sport) {
            let has_streams = match kind {
                "power" => watts,
                _ => pace,
            };
            if has_streams && !held.exists([id.as_str(), kind])? {
                curve_owed = true;
            }
        }
        let heart_rate_owed = heart_rate && !held.exists([id.as_str(), hr_curve::KIND])?;
        if curve_owed || heart_rate_owed {
            owed.push(id);
        }
    }
    Ok(owed)
}

/// Summarise every owed activity on the caller's connection, for a fold that
/// reads the figures straight after.
pub(crate) fn summarise_owed(conn: &Connection) -> SqlResult<()> {
    for id in owed_ids(conn)? {
        summarise_streamed(conn, &id)?;
    }
    Ok(())
}

impl PersistentEngine {
    /// Summarise up to `limit` owed activities not in `attempted`, and add
    /// them to it, so an activity whose streams hold nothing to summarise is
    /// tried once per pass. Returns how many it tried.
    #[cfg(test)]
    pub(crate) fn backfill_curve_figures_page(
        &mut self,
        attempted: &mut HashSet<String>,
        limit: usize,
    ) -> SqlResult<usize> {
        self.backfill_curve_figures_page_counted(attempted, limit)
            .map(|(tried, _)| tried)
    }

    /// As [`Self::backfill_curve_figures_page`], and how many of the
    /// activities it tried stored a figure.
    pub(crate) fn backfill_curve_figures_page_counted(
        &mut self,
        attempted: &mut HashSet<String>,
        limit: usize,
    ) -> SqlResult<(usize, usize)> {
        let ids: Vec<String> = owed_ids(&self.db)?
            .into_iter()
            .filter(|id| !attempted.contains(id))
            .take(limit)
            .collect();
        let mut stored = 0;
        for id in &ids {
            attempted.insert(id.clone());
            if summarise_streamed(&self.db, id)? {
                stored += 1;
            }
        }
        Ok((ids.len(), stored))
    }
}

/// Work the pages off, and answer whether any figure was stored.
fn run_pass(install: u64) -> bool {
    let mut attempted = HashSet::new();
    let mut wrote = false;
    loop {
        match with_persistent_engine_for(install, |engine| {
            engine.backfill_curve_figures_page_counted(&mut attempted, PAGE)
        }) {
            Some(Ok((0, _))) | None => return wrote,
            Some(Ok((_, stored))) => wrote |= stored > 0,
            Some(Err(error)) => {
                log::warn!("[Curves] ride curve figures backfill stopped: {error}");
                return wrote;
            }
        }
        std::thread::yield_now();
    }
}

/// Start a pass on a thread of its own when activities are owed figures.
pub fn start_backfill() -> FfiStartOutcome {
    match crate::error::with_reader(|conn| owed_ids(conn).map(|ids| ids.len())) {
        Ok(Ok(0)) => return FfiStartOutcome::NotOwed,
        Ok(Ok(_)) => {}
        _ => return FfiStartOutcome::NotReady,
    }
    let Some(slot) = crate::threads::JobSlot::claim(&RUNNING) else {
        return FfiStartOutcome::Busy;
    };
    let install = crate::persistence::engine_install();
    crate::threads::spawn_named("veloq-curvefigs", move || {
        let _slot = slot;
        if run_pass(install) {
            crate::observer::notify(crate::observer::Announcement::ActivitiesStored);
        }
    });
    FfiStartOutcome::Started
}

#[cfg(test)]
#[path = "tests/curve_backfill.rs"]
mod tests;
