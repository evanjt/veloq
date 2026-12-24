//! Scale-testing helpers and the development seed behind the debug FFI surface.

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

/// The account a development seed names for its Garmin source.
pub const SEED_GARMIN_ACCOUNT: &str = "seed-garmin";

/// The key of the ride every seeded source holds, which is also the id
/// intervals.icu would call it by.
pub const SEED_RIDE: &str = "i90000001";

/// What Garmin calls the seeded ride.
const SEED_GARMIN_RIDE: &str = "90000001";

impl PersistentEngine {
    /// Seed the sources `kinds` and one ride every one of them holds, for a
    /// development build to draw a library of several sources without signing
    /// in to any of them.
    ///
    /// intervals.icu is connected by API key under `athlete_id`, and Garmin by
    /// Personal key under [`SEED_GARMIN_ACCOUNT`]. No credential is written:
    /// the app holds those. The ride is yesterday's hour on the bike, stored as
    /// a synced body is, and held by each seeded source under that source's
    /// account. A kind other than the two writes nothing. Seeding again
    /// rewrites the same rows. Returns the ride's key.
    pub fn debug_seed_sources(
        &mut self,
        kinds: &[crate::persistence::library_sources::FfiSourceKind],
        athlete_id: &str,
        now: i64,
    ) -> rusqlite::Result<String> {
        use crate::persistence::library_sources::{FfiSourceKind, FfiSourceScheme};
        use crate::persistence::ride_sources;

        let seeded = |kind: &FfiSourceKind| match kind {
            FfiSourceKind::Intervals => Some((FfiSourceScheme::ApiKey, athlete_id, SEED_RIDE)),
            FfiSourceKind::Garmin => Some((
                FfiSourceScheme::PersonalKey,
                SEED_GARMIN_ACCOUNT,
                SEED_GARMIN_RIDE,
            )),
            _ => None,
        };
        for kind in kinds {
            if let Some((scheme, account, _)) = seeded(kind) {
                crate::persistence::library_sources::add(
                    &self.db,
                    *kind,
                    Some(scheme),
                    Some(account),
                    now,
                )?;
            }
        }

        let date = now - 86_400;
        let start = chrono::DateTime::from_timestamp(date, 0)
            .map(|at| at.format("%Y-%m-%dT%H:%M:%S").to_string())
            .unwrap_or_default();
        let raw = serde_json::json!({
            "id": SEED_RIDE,
            "start_date_local": start,
            "type": "Ride",
            "name": "Morning ride",
            "moving_time": 3_600,
            "elapsed_time": 3_720,
            "distance": 30_000.0,
        })
        .to_string();
        self.upsert_activity_bodies_with_metrics(&[(SEED_RIDE.to_string(), date, raw)])?;

        for kind in kinds {
            if let Some((_, account, upstream)) = seeded(kind) {
                ride_sources::record(&self.db, SEED_RIDE, *kind, account, upstream, now)?;
            }
        }
        Ok(SEED_RIDE.to_string())
    }
}

#[cfg(test)]
mod seed_tests {
    use super::*;
    use crate::persistence::PersistentEngine;
    use crate::persistence::library_sources::FfiSourceKind;
    use tempfile::TempDir;

    const NOW: i64 = 1_790_000_000;

    fn library() -> (TempDir, PersistentEngine) {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("routes.db");
        let engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
        (dir, engine)
    }

    /// The connected sources, each with its account, in kind order.
    fn connected(engine: &PersistentEngine) -> Vec<(FfiSourceKind, Option<String>)> {
        let mut rows: Vec<_> = crate::persistence::library_sources::list(&engine.db)
            .unwrap()
            .into_iter()
            .filter(|source| source.enabled)
            .map(|source| (source.kind, source.account_ref))
            .collect();
        rows.sort_by_key(|(kind, _)| *kind as u8);
        rows
    }

    /// The sources that hold `ride` and are connected under its account, in
    /// kind order.
    fn holders(engine: &PersistentEngine, ride: &str) -> Vec<(FfiSourceKind, String)> {
        let mut rows: Vec<_> = crate::persistence::ride_sources::holders_of(&engine.db, ride)
            .unwrap()
            .into_iter()
            .filter(|holder| holder.connected)
            .map(|holder| (holder.kind, holder.account_ref))
            .collect();
        rows.sort_by_key(|(kind, _)| *kind as u8);
        rows
    }

    /// The rides the library stores, by their stored bodies.
    fn rides(engine: &PersistentEngine) -> i64 {
        engine
            .db
            .query_row("SELECT COUNT(*) FROM activity_bodies", [], |row| row.get(0))
            .unwrap()
    }

    /// Scenario: a development build seeds intervals.icu and Garmin into an
    /// empty library.
    ///
    /// Expected behaviour: both sources are connected, intervals.icu under the
    /// athlete the app signs in as, and the library holds one ride that both
    /// hold under those accounts.
    #[test]
    fn a_seed_of_two_sources_connects_both_and_one_ride_both_hold() {
        let (_dir, mut engine) = library();

        let ride = engine
            .debug_seed_sources(
                &[FfiSourceKind::Intervals, FfiSourceKind::Garmin],
                "i100001",
                NOW,
            )
            .unwrap();

        assert_eq!(ride, SEED_RIDE);
        assert_eq!(
            connected(&engine),
            vec![
                (FfiSourceKind::Intervals, Some("i100001".to_string())),
                (FfiSourceKind::Garmin, Some(SEED_GARMIN_ACCOUNT.to_string())),
            ]
        );
        assert_eq!(
            holders(&engine, &ride),
            vec![
                (FfiSourceKind::Intervals, "i100001".to_string()),
                (FfiSourceKind::Garmin, SEED_GARMIN_ACCOUNT.to_string()),
            ]
        );
        assert_eq!(rides(&engine), 1);
    }

    /// Scenario: a development build seeds intervals.icu alone, the library a
    /// rejected session ends at the login screen.
    ///
    /// Expected behaviour: intervals.icu is the one connected source and the
    /// one holder of the ride. Garmin has no row at all.
    #[test]
    fn a_seed_of_intervals_alone_connects_it_alone() {
        let (_dir, mut engine) = library();

        let ride = engine
            .debug_seed_sources(&[FfiSourceKind::Intervals], "i100001", NOW)
            .unwrap();

        assert_eq!(
            connected(&engine),
            vec![(FfiSourceKind::Intervals, Some("i100001".to_string()))]
        );
        assert_eq!(
            holders(&engine, &ride),
            vec![(FfiSourceKind::Intervals, "i100001".to_string())]
        );
        let garmin_rows: i64 = engine
            .db
            .query_row(
                "SELECT COUNT(*) FROM library_sources WHERE kind = 'garmin'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(garmin_rows, 0);
    }

    /// Scenario: the seed link is opened twice, and once with a kind the seed
    /// does not cover.
    ///
    /// Expected behaviour: the second seed rewrites the same rows, so the
    /// library still holds one ride and one row per source, and a kind other
    /// than the two adds no source and no holder.
    #[test]
    fn seeding_again_rewrites_the_same_rows_and_another_kind_adds_nothing() {
        let (_dir, mut engine) = library();
        let kinds = [FfiSourceKind::Intervals, FfiSourceKind::Garmin];
        engine.debug_seed_sources(&kinds, "i100001", NOW).unwrap();

        engine
            .debug_seed_sources(
                &[
                    FfiSourceKind::Intervals,
                    FfiSourceKind::Garmin,
                    FfiSourceKind::Files,
                ],
                "i100001",
                NOW + 60,
            )
            .unwrap();

        assert_eq!(rides(&engine), 1);
        assert_eq!(connected(&engine).len(), 2);
        assert_eq!(holders(&engine, SEED_RIDE).len(), 2);
    }
}
