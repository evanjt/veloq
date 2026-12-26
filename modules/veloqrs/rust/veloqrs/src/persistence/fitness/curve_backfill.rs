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

use super::curves_local::{
    Summary, compute_streamed, curve_kinds_for, store_summary, summarise_streamed,
};
use super::hr_curve;
use crate::persistence::PersistentEngine;
use crate::persistence::activity_figures::{Library, Part, Published, Tally, work_off};
use crate::persistence::start::FfiStartOutcome;

/// Activities summarised under one hold of the engine lock.
const PAGE: usize = 25;

static RUNNING: AtomicBool = AtomicBool::new(false);

/// The activities that hold the streams a curve is made from and have no
/// figures for it, in every library, as a `FROM` clause whose activity is
/// `a.id`. Each kind the present sport names is owed on its own, as
/// [`super::curves_local::curve_kinds_for`] names it: a row of the sport the activity had before a
/// correction is no figure of this one. An activity with no sport is owed
/// nothing.
pub(crate) fn owed_from_sql() -> String {
    use crate::sport::{CYCLING, RUNNING, SWIMMING, WALKING, sql_list};
    let sport = "COALESCE(am.sport_type, t.sport_type)";
    let has = |kinds: &str| {
        format!(
            "EXISTS (SELECT 1 FROM activity_streams s
                      WHERE s.activity_id = a.id AND s.kind IN ({kinds}))"
        )
    };
    let lacks = |kind: &str| {
        format!(
            "NOT EXISTS (SELECT 1 FROM activity_curves c
                          WHERE c.activity_id = a.id AND c.kind = '{kind}')"
        )
    };
    let paced: Vec<&str> = [RUNNING, SWIMMING, WALKING].concat();
    format!(
        "FROM (SELECT id FROM activities UNION SELECT activity_id FROM activity_bodies) a
         LEFT JOIN activities t ON t.id = a.id
         LEFT JOIN activity_metrics am ON am.activity_id = a.id
         WHERE {sport} IS NOT NULL
           AND (({sport} IN ({cycling}) AND {watts} AND {no_power})
             OR ({sport} NOT IN ({cycling}) AND {sport} IN ({paced})
                 AND {pace} AND {no_pace})
             OR ({heart_rate} AND {no_heart_rate}))",
        cycling = sql_list(CYCLING),
        paced = sql_list(&paced),
        watts = has("'watts'"),
        no_power = lacks("power"),
        pace = has("'distance', 'velocity_smooth'"),
        no_pace = lacks("pace"),
        heart_rate = has("'heartrate'"),
        no_heart_rate = lacks(hr_curve::KIND),
    )
}

/// The owed activities, newest first.
pub(crate) fn owed_ids(conn: &Connection) -> SqlResult<Vec<String>> {
    conn.prepare(&format!(
        "SELECT a.id {} ORDER BY COALESCE(t.start_date, am.date) DESC",
        owed_from_sql()
    ))?
    .query_map([], |row| row.get::<_, String>(0))?
    .collect()
}

/// Summarise every owed activity on the caller's connection, for a fold that
/// reads the figures straight after.
pub(crate) fn summarise_owed(conn: &Connection) -> SqlResult<()> {
    for id in owed_ids(conn)? {
        summarise_streamed(conn, &id)?;
    }
    Ok(())
}

/// Work a page's figures out on a reader connection, off the engine lock.
fn compute_page(conn: &Connection, ids: &[String]) -> SqlResult<Vec<Summary>> {
    let mut out = Vec::new();
    for id in ids {
        out.extend(compute_streamed(conn, id)?);
    }
    Ok(out)
}

impl PersistentEngine {
    /// Store a page's summaries under one hold of the lock, and answer how many
    /// stored a figure. A summary whose activity changed meanwhile is dropped
    /// by [`store_summary`].
    fn store_curve_page(&mut self, page: &[Summary]) -> SqlResult<usize> {
        let mut stored = 0;
        for summary in page {
            if store_summary(&self.db, summary)? {
                stored += 1;
            }
        }
        Ok(stored)
    }

    /// Summarise up to `limit` owed activities not in `attempted`, and add
    /// them to it, so an activity that cannot be read is tried once per pass.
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
    #[cfg(test)]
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
        attempted.extend(ids.iter().cloned());
        let page = compute_page(&self.db, &ids)?;
        let stored = self.store_curve_page(&page)?;
        Ok((ids.len(), stored))
    }
}

/// Work the owed activities off and record the run. The owed ids are listed
/// once on a reader, and once more at the end for those that arrived
/// meanwhile. Each page is worked out on a reader and stored under a short
/// hold of the lock.
pub(crate) fn run_pass_in(library: &mut impl Library) -> Tally {
    let started_ms = crate::persistence::attempts::now_ms();
    let mut attempted: HashSet<String> = HashSet::new();
    let mut tally = Tally::default();
    'rounds: for _round in 0..2 {
        let owed = match crate::error::with_reader(owed_ids) {
            Ok(Ok(ids)) => ids,
            _ => break,
        };
        let todo: Vec<String> = owed
            .into_iter()
            .filter(|id| !attempted.contains(id))
            .collect();
        if todo.is_empty() {
            break;
        }
        for page in todo.chunks(PAGE) {
            attempted.extend(page.iter().cloned());
            let computed = match crate::error::with_reader(|conn| compute_page(conn, page)) {
                Ok(Ok(computed)) => computed,
                Ok(Err(error)) => {
                    log::warn!("[Figures] curve figures stopped: {error}");
                    tally.error = Some(error.to_string());
                    break 'rounds;
                }
                Err(_) => break 'rounds,
            };
            match library.with(|engine| engine.store_curve_page(&computed)) {
                None => return tally,
                Some(Ok(stored)) => tally.page(page.len(), stored),
                Some(Err(error)) => {
                    log::warn!("[Figures] curve figures stopped: {error}");
                    tally.error = Some(error.to_string());
                    break 'rounds;
                }
            }
            std::thread::yield_now();
        }
    }
    library.with(|engine| tally.record(&engine.db, started_ms));
    tally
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
    let part = Part::begin();
    crate::threads::spawn_named("veloq-curvefigs", move || {
        let _slot = slot;
        part.set_out();
        if run_pass_in(&mut Published(install)).changed > 0 {
            crate::observer::notify(crate::observer::Announcement::ActivitiesStored);
        }
    });
    FfiStartOutcome::Started
}

#[cfg(test)]
#[path = "tests/curve_backfill.rs"]
mod tests;
