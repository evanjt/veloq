//! What a library keeps of Veloq's own figures once it holds intervals.icu.
//!
//! A library with no intervals.icu account works its ride figures, wellness
//! series and curves out on the phone and marks each as Veloq's. Once the
//! library holds anything from intervals.icu it shows none of them: the
//! server's numbers take their place as the sync delivers them for the rides
//! it serves; a ride it does not serve keeps Veloq's figures and their mark.
//! This module is the one place that removes the marked figures, and it runs inside the write that
//! stores a synced page, after the page has replaced what it names.

use rusqlite::{Connection, Result as SqlResult, params};
use serde_json::Value;

use super::PersistentEngine;
use super::fitness::curves_local::{SOURCE_LOCAL as CURVE_MARK, holds_no_server_figures};
use super::fitness::ride_metrics::{BODY_KEYS, mark_figures, veloq_scored_sql};
use crate::ActivityMetrics;

impl PersistentEngine {
    /// Remove every figure marked as Veloq's from a library that holds
    /// intervals.icu, and answer the metrics rows it rewrote so the caller can
    /// refresh the in-memory copies. Does nothing in a library with no
    /// intervals.icu activity.
    ///
    /// Runs inside the caller's transaction. A ride keeps the rest of its body
    /// and its streams; only the figures worked out from them go.
    pub(crate) fn drop_veloq_figures(&self) -> SqlResult<Vec<ActivityMetrics>> {
        if holds_no_server_figures(&self.db)? {
            return Ok(Vec::new());
        }
        let rewritten = self.drop_ride_figures()?;
        drop_wellness_figures(&self.db)?;
        drop_curves(&self.db)?;
        Ok(rewritten)
    }

    /// Strip the figures from each ride marked as Veloq's that intervals.icu
    /// now serves, and write its row again without them. A ride it does not
    /// serve keeps its figures and its mark.
    fn drop_ride_figures(&self) -> SqlResult<Vec<ActivityMetrics>> {
        let marked: Vec<(String, i64, String)> = self
            .db
            .prepare(&format!(
                "SELECT m.activity_id, b.date, b.raw
                   FROM activity_metrics m
                   JOIN activity_bodies b ON b.activity_id = m.activity_id
                  WHERE {}
                    AND {}",
                veloq_scored_sql("m.activity_id"),
                crate::persistence::ride_sources::served_figures_sql!("m.activity_id")
            ))?
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))?
            .collect::<SqlResult<_>>()?;
        let mut rewritten = Vec::with_capacity(marked.len());
        for (id, date, raw) in marked {
            let Ok(mut body) = serde_json::from_str::<Value>(&raw) else {
                continue;
            };
            if let Some(map) = body.as_object_mut() {
                for key in BODY_KEYS {
                    map.remove(key);
                }
            }
            let stripped = body.to_string();
            self.db.execute(
                "UPDATE activity_bodies SET raw = ?2, updated_at = strftime('%s', 'now')
                  WHERE activity_id = ?1",
                params![id, stripped],
            )?;
            super::body_check::stamp(&self.db, &id)?;
            mark_figures(&self.db, &id, None)?;
            let row = crate::net::intervals::metrics_from_body(&stripped, date, &id)?;
            self.write_activity_metrics(&[&row], true)?;
            rewritten.push(row);
        }
        Ok(rewritten)
    }
}

/// Clear the fitness series and eFTP Veloq worked out, and resolve the days
/// that held them: a day another source holds shows that source's values, and
/// a day only Veloq held is removed.
fn drop_wellness_figures(conn: &Connection) -> SqlResult<()> {
    super::wellness_store::clear_computed(conn)?;
    Ok(())
}

/// Remove the library curves worked out here. A server body is never one of
/// them. The per-ride curve rows stay: they are worked out from each ride's own
/// streams and rewritten when those change, and a ride intervals.icu does not
/// serve counts through them.
fn drop_curves(conn: &Connection) -> SqlResult<()> {
    conn.execute(
        "DELETE FROM curve_bodies WHERE source = ?1",
        params![CURVE_MARK],
    )?;
    Ok(())
}

#[cfg(test)]
#[path = "tests/adoption.rs"]
mod tests;
