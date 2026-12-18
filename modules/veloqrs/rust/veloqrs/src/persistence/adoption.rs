//! What a library keeps of Veloq's own figures once it holds intervals.icu.
//!
//! A library with no intervals.icu account works its ride figures, wellness
//! series and curves out on the phone and marks each as Veloq's. Once the
//! library holds anything from intervals.icu it shows none of them: the
//! server's numbers take their place as the sync delivers them for the rides
//! it serves; a ride it does not serve keeps Veloq's figures and their mark.
//! This module is the one place that removes the marked figures, and it runs inside the write that
//! stores a synced page, after the page has replaced what it names.

use rusqlite::{Result as SqlResult, params};
use serde_json::Value;

use super::PersistentEngine;
use super::fitness::ride_metrics::{BODY_KEYS, mark_figures, veloq_scored_sql};
use crate::ActivityMetrics;

impl PersistentEngine {
    /// Remove the figures marked as Veloq's from each ride a connected
    /// intervals.icu holder serves, fold the days again, and answer the metrics
    /// rows it rewrote so the caller can refresh the in-memory copies. A ride
    /// no holder serves keeps its figures.
    ///
    /// Runs inside the caller's transaction. A ride keeps the rest of its body
    /// and its streams; only the figures worked out from them go. A library
    /// curve worked out here stays until a sync stores the server's body
    /// under its key, which replaces it.
    pub(crate) fn drop_veloq_figures(&self) -> SqlResult<Vec<ActivityMetrics>> {
        let rewritten = self.drop_ride_figures()?;
        // A day the page now serves stops being Veloq's, and the days after
        // it start from its figure.
        super::fitness::fitness_series::refresh(&self.db, &super::wellness::today_iso())?;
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

#[cfg(test)]
#[path = "tests/adoption.rs"]
mod tests;
