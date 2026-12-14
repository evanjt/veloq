//! Scale-testing helpers behind the debug FFI surface.

use super::super::*;
use super::mint_local_activity_id;

impl PersistentEngine {
    /// Clone an activity N times for scale testing.
    /// Copies activity metadata and metrics under device-minted keys, so no
    /// upstream queue asks intervals.icu about a clone.
    /// Copies all section_activities entries for the source activity.
    /// Does NOT copy GPS tracks (saves memory).
    /// Returns the number of clones created.
    pub fn debug_clone_activity(&mut self, source_id: &str, count: u32) -> u32 {
        // Check source exists in metadata
        let source_meta = match self.activity_metadata.get(source_id) {
            Some(m) => m.clone(),
            None => return 0,
        };

        // Get source metrics if available
        let source_metrics = self.activity_metrics.get(source_id).cloned();

        // Get section_activities entries for source
        // section id, direction, start, end, distance, lap time, lap pace
        type EntryRow = (
            String,
            String,
            i32,
            i32,
            f64,
            Option<f64>,
            Option<f64>,
            Option<f64>,
        );
        let section_entries: Vec<EntryRow> = self
            .db
            .prepare(
                "SELECT section_id, direction, start_index, end_index, distance_meters, lap_time, lap_pace,
                        projected_m
                 FROM section_activities WHERE activity_id = ?",
            )
            .and_then(|mut stmt| {
                stmt.query_map([source_id], |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, i32>(2)?,
                        row.get::<_, i32>(3)?,
                        row.get::<_, f64>(4)?,
                        row.get::<_, Option<f64>>(5)?,
                        row.get::<_, Option<f64>>(6)?,
                        row.get::<_, Option<f64>>(7)?,
                    ))
                })
                .map(|rows| rows.filter_map(|r| r.ok()).collect())
            })
            .unwrap_or_else(|e| {
                log::warn!("veloqrs: debug_clone_activity section query failed: {e:?}");
                Vec::new()
            });

        // One commit for the batch: each row on its own would be its own fsync
        // under the engine write lock. A row that fails is logged and skipped,
        // so the rest of the batch still lands.
        let clone_ids = match in_write_txn(&self.db, || {
            let mut written = Vec::with_capacity(count as usize);
            for _ in 0..count {
                let clone_id = mint_local_activity_id();

                // Insert activity record; without it the clone doesn't exist, so
                // skip the dependent inserts rather than counting a phantom clone.
                if let Err(e) = self.db.execute(
                    "INSERT OR IGNORE INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng)
                     VALUES (?, ?, ?, ?, ?, ?)",
                    rusqlite::params![
                        clone_id,
                        source_meta.sport_type,
                        source_meta.bounds.min_lat,
                        source_meta.bounds.max_lat,
                        source_meta.bounds.min_lng,
                        source_meta.bounds.max_lng,
                    ],
                ) {
                    log::warn!("veloqrs: debug_clone_activity activity insert failed: {e:?}");
                    continue;
                }

                // Copy section_activities entries including cached performance
                for (
                    section_id,
                    direction,
                    start_idx,
                    end_idx,
                    distance,
                    lap_time,
                    lap_pace,
                    projected_m,
                ) in &section_entries
                {
                    if let Err(e) = self.db.execute(
                        "INSERT OR IGNORE INTO section_activities
                         (section_id, activity_id, direction, start_index, end_index, distance_meters,
                          lap_time, lap_pace, projected_m)
                         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                        rusqlite::params![
                            section_id,
                            clone_id,
                            direction,
                            start_idx,
                            end_idx,
                            distance,
                            lap_time,
                            lap_pace,
                            projected_m
                        ],
                    ) {
                        log::warn!("veloqrs: debug_clone_activity section insert failed: {e:?}");
                    }
                }

                written.push(clone_id);
            }
            Ok(written)
        }) {
            Ok(ids) => ids,
            Err(e) => {
                log::warn!("veloqrs: debug_clone_activity write failed: {e:?}");
                return 0;
            }
        };

        // Written through the one metrics writer after the commit, so the clones
        // reach the heatmap and their activity rows as a synced row does.
        let mut clone_metrics: Vec<ActivityMetrics> = Vec::new();
        for clone_id in &clone_ids {
            self.activity_metadata.insert(
                clone_id.clone(),
                ActivityMetadata {
                    id: clone_id.clone(),
                    sport_type: source_meta.sport_type.clone(),
                    bounds: source_meta.bounds,
                    start_point: source_meta.start_point,
                },
            );
            if let Some(ref metrics) = source_metrics {
                clone_metrics.push(ActivityMetrics {
                    activity_id: clone_id.clone(),
                    ..metrics.clone()
                });
            }
        }

        if let Err(e) = self.set_activity_metrics(clone_metrics) {
            log::warn!("veloqrs: debug_clone_activity metrics write failed: {e:?}");
        }

        let created = u32::try_from(clone_ids.len()).unwrap_or(u32::MAX);

        // Rebuild spatial index if we added any clones
        if created > 0 {
            self.rebuild_spatial_index();
        }

        created
    }
}
