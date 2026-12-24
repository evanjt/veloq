//! The load, fitness, fatigue and form earlier builds worked out, cleared.
//!
//! Veloq works none of these out: a ride's load, intensity, normalised power,
//! efficiency and decoupling, and a day's fitness, fatigue, form and ramp
//! rate, come from intervals.icu or are blank. Earlier builds scored rides
//! from their streams, folded the loads into computed wellness days, added a
//! share of the rides intervals.icu does not hold to its figures, recorded a
//! notice when a day moved between the two, and kept a switch for showing
//! them. The pass here removes the figures, once, at open: those on each ride
//! marked as Veloq's, from its row, its body and its laps, and every computed
//! load figure. A migration removed the notice and the switch.
//!
//! It touches nothing a source served, a removed intervals.icu's kept days and
//! rides included, and nothing recorded: a ride keeps its streams, its laps
//! and every other key of its body.

use rusqlite::{Connection, Result as SqlResult, params};
use serde_json::Value;

use super::ride_metrics::{WORKED_OUT_KEYS, ZONE_KEYS, mark_figures, veloq_scored_sql};
use crate::persistence::PersistentEngine;

/// The keys an earlier build wrote onto each lap of a ride it scored.
const LAP_KEYS: [&str; 2] = ["icu_training_load", "icu_intensity"];

/// Whether the library holds anything the pass removes. One query, so an open
/// with nothing to clear costs no thread.
pub(crate) fn owed(conn: &Connection) -> SqlResult<bool> {
    conn.query_row(
        &format!(
            "SELECT EXISTS (SELECT 1 FROM activity_metrics m WHERE {})
                 OR EXISTS (SELECT 1 FROM wellness_computed
                             WHERE ctl IS NOT NULL OR atl IS NOT NULL OR ramp_rate IS NOT NULL)",
            veloq_scored_sql("m.activity_id")
        ),
        [],
        |row| row.get(0),
    )
}

/// `raw` with `keys` taken off each entry of its `icu_intervals`, or `None`
/// when it holds none of them.
fn laps_without(raw: &str, keys: &[&str]) -> Option<String> {
    let mut body: Value = serde_json::from_str(raw).ok()?;
    let mut changed = false;
    for lap in body.get_mut("icu_intervals")?.as_array_mut()? {
        if let Some(entry) = lap.as_object_mut() {
            for key in keys {
                changed |= entry.remove(*key).is_some();
            }
        }
    }
    changed.then(|| body.to_string())
}

impl PersistentEngine {
    /// Remove every figure an earlier build worked out, in one write, and
    /// answer how many rides and days lost one. A library holding none answers
    /// zero and writes nothing.
    pub(crate) fn clear_worked_out_figures(&mut self) -> SqlResult<usize> {
        if !owed(&self.db)? {
            return Ok(0);
        }
        crate::persistence::begin_write_txn(&self.db)?;
        match self.clear_worked_out_in_txn() {
            Ok(cleared) => {
                crate::persistence::commit_write_txn(&self.db)?;
                for row in cleared.rows {
                    self.cache_metrics(row);
                }
                self.invalidate_perf_cache();
                Ok(cleared.count)
            }
            Err(error) => {
                crate::persistence::rollback_write_txn(&self.db);
                Err(error)
            }
        }
    }

    fn clear_worked_out_in_txn(&mut self) -> SqlResult<Cleared> {
        let scored: Vec<(String, i64, Option<String>)> = self
            .db
            .prepare(&format!(
                "SELECT m.activity_id, m.date,
                        (SELECT b.raw FROM activity_bodies b WHERE b.activity_id = m.activity_id)
                   FROM activity_metrics m
                  WHERE {}",
                veloq_scored_sql("m.activity_id")
            ))?
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))?
            .collect::<SqlResult<_>>()?;
        let mut cleared = Cleared::default();
        for (id, date, raw) in scored {
            mark_figures(&self.db, &id, None)?;
            cleared.count += 1;
            if let Some(laps) = self.get_interval_body(&id)?
                && let Some(stripped) = laps_without(&laps, &LAP_KEYS)
            {
                self.rewrite_interval_body(&id, &stripped)?;
            }
            let Some(mut body) = raw.and_then(|raw| serde_json::from_str::<Value>(&raw).ok())
            else {
                self.db.execute(
                    "UPDATE activity_metrics SET training_load = NULL WHERE activity_id = ?1",
                    params![id],
                )?;
                continue;
            };
            if let Some(map) = body.as_object_mut() {
                for key in WORKED_OUT_KEYS.iter().chain(ZONE_KEYS.iter()) {
                    map.remove(*key);
                }
            }
            let stripped = body.to_string();
            self.db.execute(
                "UPDATE activity_bodies SET raw = ?2, updated_at = strftime('%s', 'now')
                  WHERE activity_id = ?1",
                params![id, stripped],
            )?;
            crate::persistence::body_check::stamp(&self.db, &id)?;
            let row = crate::net::intervals::metrics_from_body(&stripped, date, &id)?;
            self.write_activity_metrics(&[&row], true)?;
            cleared.rows.push(row);
        }

        let days: Vec<String> = self
            .db
            .prepare(
                "SELECT date FROM wellness_computed
                  WHERE ctl IS NOT NULL OR atl IS NOT NULL OR ramp_rate IS NOT NULL",
            )?
            .query_map([], |row| row.get(0))?
            .collect::<SqlResult<_>>()?;
        cleared.count += days.len();
        crate::persistence::wellness_store::clear_computed_load(&self.db, &days)?;
        Ok(cleared)
    }
}

/// What one pass removed: the count, and each ride's row as now written.
#[derive(Default)]
struct Cleared {
    count: usize,
    rows: Vec<crate::ActivityMetrics>,
}

#[cfg(test)]
#[path = "tests/fitness_series.rs"]
mod tests;
