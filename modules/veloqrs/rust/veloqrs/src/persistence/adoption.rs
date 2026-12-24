//! What a ride keeps of the zone times Veloq binned once intervals.icu serves it.
//!
//! A ride intervals.icu does not serve has its time in each zone worked out on
//! the phone and marked as Veloq's. Once intervals.icu serves the ride, the
//! server's zone times take their place as the sync delivers them; a ride it
//! does not serve keeps Veloq's and their mark. This module is the one place
//! that removes the marked zone times, and it runs inside the write that
//! stores a synced page, after the page has replaced what it names.

use rusqlite::{Result as SqlResult, params};
use serde_json::Value;

use super::PersistentEngine;
use super::fitness::ride_metrics::{ZONE_KEYS, veloq_zones_sql};
use super::ride_parts::{self, Part};
use crate::ActivityMetrics;

impl PersistentEngine {
    /// Remove the zone times marked as Veloq's from each ride a connected
    /// intervals.icu holder serves, and answer the metrics rows it rewrote so
    /// the caller can refresh the in-memory copies. A ride no holder serves
    /// keeps its zone times and their mark.
    ///
    /// Runs inside the caller's transaction. A ride keeps the rest of its body
    /// and its streams; only the zone times binned from them go. A library
    /// curve worked out here stays until a sync stores the server's body
    /// under its key, which replaces it.
    pub(crate) fn drop_veloq_figures(&self) -> SqlResult<Vec<ActivityMetrics>> {
        let marked: Vec<(String, i64, String)> = self
            .db
            .prepare(&format!(
                "SELECT m.activity_id, b.date, b.raw
                   FROM activity_metrics m
                   JOIN activity_bodies b ON b.activity_id = m.activity_id
                  WHERE {}
                    AND {}",
                veloq_zones_sql("m.activity_id"),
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
                for key in ZONE_KEYS {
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
            ride_parts::clear(&self.db, &id, Part::Zones)?;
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
