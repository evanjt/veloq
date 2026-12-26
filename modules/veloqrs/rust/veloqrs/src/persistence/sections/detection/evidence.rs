//! The rows the evidence cache is stored as: its blob version, the encoding of
//! a cache beside the digest it was folded under, and the clusters it holds,
//! which a light run reads without decoding the cache.

use super::*;
use rusqlite::OptionalExtension;

/// Blob version for the persisted evidence cache. A shape change to
/// `SectionEvidenceCache` or `LeafMemos` bumps this, and the old row is then
/// read as a miss rather than decoded into something that no longer means
/// what it says.
pub(super) const EVIDENCE_CACHE_BLOB_VERSION: u8 = 1;

/// Encode a finished run's evidence cache on the calling thread, ready to hand
/// to the apply.
///
/// The digest is read under a lock of its own and the encode runs with that
/// lock released, which is what `persist_checkpoint` does every two seconds for
/// the length of a detect. The final apply did it under the write lock instead,
/// so a 1,000-activity library held every reader out for the 60 ms the encode
/// took, on top of the save.
///
/// `None` when there is no cache to file, no engine to read a digest from, or
/// nothing encodable. Each leaves the apply to its own path, which is a cold
/// rebatch on the next open at worst.
///
/// Call this before the apply takes its lock, never inside it: the digest read
/// takes the engine lock itself, and `PERSISTENT_ENGINE` is a plain `Mutex`, so
/// a re-entrant take on one thread deadlocks rather than warns. That is what
/// keeps the encode off the lock, and it is why this is a free function and not
/// a method on the engine.
pub(crate) fn encode_cache_for_apply(update: Option<&CacheUpdate>) -> Option<EvidenceRow> {
    let update = update?;
    if update.folded_ids.is_empty() {
        return None;
    }
    let digest = super::super::super::with_persistent_engine(|e| e.evidence_config_digest())?;
    encode_evidence_row(&update.cache, &update.folded_ids, digest)
}

/// One encoded `evidence_cache` row, ready to write, with the clusters the
/// cache holds, which are written beside it.
pub struct EvidenceRow {
    pub digest: String,
    pub folded_blob: Vec<u8>,
    pub cache_blob: Vec<u8>,
    pub dirty_clusters: usize,
    pub clusters: Vec<tracematch::sections::ClusterProjection>,
}

/// Encode the cache and its folded-id shadow. No engine, so a caller holding
/// the checkpoint can pay the encode on its own thread.
///
/// This is the expensive half: about 13 MB of named body and 60 ms at 1,000
/// activities before the body is deflated, which adds to the time and writes
/// a row about a fifth of the size at 480 activities. The blob grows faster
/// than per activity, so it is not extrapolated linearly.
/// `benches/evidence_cache_write_cost.rs` takes the figures. Run inside the
/// engine lock it was that long a hold every two seconds for the length of a
/// detect, and every screen read arriving during one waited it out.
pub fn encode_evidence_row(
    cache: &SectionEvidenceCache,
    folded_ids: &HashSet<String>,
    digest: String,
) -> Option<EvidenceRow> {
    let folded: Vec<String> = {
        let mut ids: Vec<String> = folded_ids.iter().cloned().collect();
        ids.sort();
        ids
    };

    // Named fields: the cache carries `GpsPoint`s, whose skipped elevation
    // would shorten a positional encoding and misalign everything after it.
    let cache_blob = match codec::serialize_named(cache) {
        Ok(bytes) => codec::tag_blob(EVIDENCE_CACHE_BLOB_VERSION, bytes),
        Err(e) => {
            log::warn!("veloqrs: evidence cache not encodable, staying cold: {e}");
            return None;
        }
    };
    let folded_blob = match codec::serialize_gps_composite(&folded) {
        Ok(bytes) => codec::tag_blob(EVIDENCE_CACHE_BLOB_VERSION, bytes),
        Err(e) => {
            log::warn!("veloqrs: folded ids not encodable, staying cold: {e}");
            return None;
        }
    };

    Some(EvidenceRow {
        digest,
        folded_blob,
        cache_blob,
        dirty_clusters: cache.dirty_clusters(),
        clusters: cache.cluster_projections(),
    })
}

/// Where a new activity's pool projects, answered from the stored clusters
/// without decoding the evidence cache.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum ClusterProjectionRead {
    /// The activity joins one cluster, which projects at this latitude.
    Joins(f64),
    /// The activity touches no cluster and starts its own, so the pool's own
    /// mean is the latitude a full run would take.
    Starts,
    /// The light run cannot know the latitude: the activity bridges clusters,
    /// which a full run merges and re-projects, the cluster it joins has no
    /// known latitude, or no fold is stored under the config in force.
    Refused,
}

/// Make the stored clusters equal `clusters`, writing only the clusters and
/// members that differ from what is stored. Runs inside the transaction that writes the
/// evidence row, so the two never describe different caches.
///
/// A store that adds one activity adds one member, so the rows written do
/// not follow the library, even when one pooled cluster holds all of it.
fn write_cluster_rows(
    conn: &Connection,
    clusters: &[tracematch::sections::ClusterProjection],
) -> SqlResult<()> {
    let mut stored_lat = conn.prepare_cached(
        "SELECT projection_lat FROM evidence_clusters WHERE sport = ?1 AND cluster = ?2",
    )?;
    let mut stored_members = conn.prepare_cached(
        "SELECT activity_id FROM evidence_cluster_members
         WHERE sport = ?1 AND cluster = ?2 ORDER BY activity_id",
    )?;
    let mut drop_member = conn.prepare_cached(
        "DELETE FROM evidence_cluster_members WHERE sport = ?1 AND cluster = ?2 AND activity_id = ?3",
    )?;
    let mut set_lat = conn.prepare_cached(
        "UPDATE evidence_clusters SET projection_lat = ?1 WHERE sport = ?2 AND cluster = ?3",
    )?;
    let mut cluster_row = conn.prepare_cached(
        "INSERT INTO evidence_clusters (sport, cluster, projection_lat) VALUES (?1, ?2, ?3)",
    )?;
    let mut member_row = conn.prepare_cached(
        "INSERT OR IGNORE INTO evidence_cluster_members (sport, cluster, activity_id)
         VALUES (?1, ?2, ?3)",
    )?;
    let mut counts: HashMap<&str, i64> = HashMap::new();
    for cluster in clusters {
        let next = counts.entry(cluster.sport.as_str()).or_insert(0);
        let at = *next;
        *next += 1;

        let mut wanted: Vec<&str> = cluster.member_ids.iter().map(String::as_str).collect();
        wanted.sort_unstable();
        wanted.dedup();
        let lat: Option<Option<f64>> = stored_lat
            .query_row(params![cluster.sport, at], |r| r.get(0))
            .optional()?;
        match lat {
            None => {
                cluster_row.execute(params![cluster.sport, at, cluster.projection_lat])?;
            }
            Some(held) if held != cluster.projection_lat => {
                set_lat.execute(params![cluster.projection_lat, cluster.sport, at])?;
            }
            Some(_) => {}
        }
        // A merge sorted-walks the stored ids against the wanted ones, so a
        // cluster that gained one member writes that member and no other.
        let held: Vec<String> = stored_members
            .query_map(params![cluster.sport, at], |r| r.get(0))?
            .collect::<SqlResult<_>>()?;
        let (mut i, mut j) = (0, 0);
        while i < held.len() || j < wanted.len() {
            let order = match (held.get(i), wanted.get(j)) {
                (Some(h), Some(w)) => h.as_str().cmp(w),
                (Some(_), None) => std::cmp::Ordering::Less,
                (None, _) => std::cmp::Ordering::Greater,
            };
            match order {
                std::cmp::Ordering::Equal => {
                    i += 1;
                    j += 1;
                }
                std::cmp::Ordering::Less => {
                    drop_member.execute(params![cluster.sport, at, held[i]])?;
                    i += 1;
                }
                std::cmp::Ordering::Greater => {
                    member_row.execute(params![cluster.sport, at, wanted[j]])?;
                    j += 1;
                }
            }
        }
    }

    // Whatever sits past the clusters now wanted, or under a sport no cluster
    // names, belongs to a cache that no longer exists.
    let held: Vec<(String, i64)> = conn
        .prepare_cached("SELECT sport, MAX(cluster) FROM evidence_clusters GROUP BY sport")?
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<SqlResult<_>>()?;
    for (sport, top) in held {
        let keep = counts.get(sport.as_str()).copied().unwrap_or(0);
        if top >= keep {
            conn.execute(
                "DELETE FROM evidence_cluster_members WHERE sport = ?1 AND cluster >= ?2",
                params![sport, keep],
            )?;
            conn.execute(
                "DELETE FROM evidence_clusters WHERE sport = ?1 AND cluster >= ?2",
                params![sport, keep],
            )?;
        }
    }
    Ok(())
}

fn clear_cluster_rows(conn: &Connection) -> SqlResult<()> {
    conn.execute_batch("DELETE FROM evidence_clusters; DELETE FROM evidence_cluster_members;")
}

/// Delete the evidence row and the clusters written with it, inside whatever
/// transaction the caller holds. Every clear of the stored cache goes through
/// this, so the clusters never outlive the row they describe.
pub(crate) fn delete_evidence_rows(conn: &Connection) -> SqlResult<()> {
    conn.execute("DELETE FROM evidence_cache", [])?;
    clear_cluster_rows(conn)
}

impl PersistentEngine {
    /// Write an already-encoded row and its clusters in one transaction. The
    /// lock is held for the writes alone.
    ///
    /// Returns whether the row took. Whatever it holds now, it is no longer
    /// known to be the cache in memory, so a caller that wrote that cache says
    /// so itself.
    pub fn write_evidence_row(&mut self, row: &EvidenceRow) -> bool {
        self.evidence_row_current = false;
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs() as i64)
            .unwrap_or(0);

        let written = crate::persistence::in_write_txn(&self.db, || {
            self.db.execute(
                "INSERT INTO evidence_cache (id, config_digest, folded_ids, cache, updated_at, dirty_clusters)
                 VALUES (1, ?1, ?2, ?3, ?4, ?5)
                 ON CONFLICT(id) DO UPDATE SET
                     config_digest = excluded.config_digest,
                     folded_ids = excluded.folded_ids,
                     cache = excluded.cache,
                     updated_at = excluded.updated_at,
                     dirty_clusters = excluded.dirty_clusters",
                params![row.digest, row.folded_blob, row.cache_blob, now, row.dirty_clusters as i64],
            )?;
            write_cluster_rows(&self.db, &row.clusters)
        });
        if let Err(e) = written {
            log::warn!("veloqrs: evidence cache not written, staying cold: {e}");
            return false;
        }
        true
    }

    /// Drop the persisted evidence cache row and its clusters. Paired with
    /// every in-memory invalidation, so a restart can never adopt a cache the
    /// running engine had already decided was stale.
    pub(crate) fn clear_persisted_evidence_cache(&mut self) {
        self.evidence_row_current = false;
        let cleared = crate::persistence::in_write_txn(&self.db, || delete_evidence_rows(&self.db));
        if let Err(e) = cleared {
            log::warn!("veloqrs: evidence cache row not cleared: {e}");
        }
    }

    /// Which stored cluster an activity with these bounds joins under its
    /// sport, and that cluster's projection latitude.
    ///
    /// Read from the cluster rows and the members' `activities` bounds, never
    /// from the cache blob. The routing is the fold's own,
    /// [`tracematch::sections::clusters_touched_by`] over
    /// [`tracematch::sections::CLUSTER_GAP_M`], and the bucket is the fold's:
    /// one pooled bucket under `pool_sports`, the sport otherwise.
    pub fn cluster_projection_for(
        &self,
        sport_type: &str,
        bounds: &tracematch::Bounds,
    ) -> ClusterProjectionRead {
        match self.read_cluster_projection(sport_type, bounds) {
            Ok(read) => read,
            Err(e) => {
                log::warn!("veloqrs: stored clusters unreadable, refusing the light run: {e}");
                ClusterProjectionRead::Refused
            }
        }
    }

    fn read_cluster_projection(
        &self,
        sport_type: &str,
        bounds: &tracematch::Bounds,
    ) -> SqlResult<ClusterProjectionRead> {
        // The clusters are as current as the row they were written with, and a
        // row under another config is one the next restore drops.
        let stored: Option<String> = self
            .db
            .query_row(
                "SELECT config_digest FROM evidence_cache WHERE id = 1",
                [],
                |r| r.get(0),
            )
            .optional()?;
        let any_cluster: bool =
            self.db
                .query_row("SELECT EXISTS (SELECT 1 FROM evidence_clusters)", [], |r| {
                    r.get(0)
                })?;
        if stored.as_deref() != Some(self.evidence_config_digest().as_str()) || !any_cluster {
            return Ok(ClusterProjectionRead::Refused);
        }

        let bucket = if self.section_config.pool_sports {
            tracematch::sections::POOLED_SPORT
        } else {
            sport_type
        };
        let mut lats: Vec<Option<f64>> = Vec::new();
        let mut footprints: Vec<tracematch::sections::ClusterFootprint> = Vec::new();
        {
            let mut clusters = self.db.prepare_cached(
                "SELECT cluster, projection_lat FROM evidence_clusters
                 WHERE sport = ?1 ORDER BY cluster",
            )?;
            let mut slot: HashMap<i64, usize> = HashMap::new();
            for row in clusters.query_map([bucket], |r| {
                Ok((r.get::<_, i64>(0)?, r.get::<_, Option<f64>>(1)?))
            })? {
                let (cluster, lat) = row?;
                slot.insert(cluster, footprints.len());
                lats.push(lat);
                footprints.push(tracematch::sections::ClusterFootprint {
                    member_ids: Vec::new(),
                    member_bboxes: Vec::new(),
                    union_bbox: (f64::MAX, f64::MIN, f64::MAX, f64::MIN),
                });
            }
            // A member deleted since the fold has no row and routes nothing,
            // as it would not in the next fold either.
            let mut members = self.db.prepare_cached(
                "SELECT m.cluster, m.activity_id, a.min_lat, a.max_lat, a.min_lng, a.max_lng
                 FROM evidence_cluster_members m
                 JOIN activities a ON a.id = m.activity_id
                 WHERE m.sport = ?1",
            )?;
            for row in members.query_map([bucket], |r| {
                Ok((
                    r.get::<_, i64>(0)?,
                    r.get::<_, String>(1)?,
                    (r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?),
                ))
            })? {
                let (cluster, id, bbox): (i64, String, (f64, f64, f64, f64)) = row?;
                let Some(&at) = slot.get(&cluster) else {
                    continue;
                };
                let footprint = &mut footprints[at];
                let u = &mut footprint.union_bbox;
                u.0 = u.0.min(bbox.0);
                u.1 = u.1.max(bbox.1);
                u.2 = u.2.min(bbox.2);
                u.3 = u.3.max(bbox.3);
                footprint.member_ids.push(id);
                footprint.member_bboxes.push(bbox);
            }
        }

        let bbox = (
            bounds.min_lat,
            bounds.max_lat,
            bounds.min_lng,
            bounds.max_lng,
        );
        let touched = tracematch::sections::clusters_touched_by(
            &footprints,
            bbox,
            tracematch::sections::CLUSTER_GAP_M,
        );
        Ok(match touched.as_slice() {
            [] => ClusterProjectionRead::Starts,
            [one] => {
                lats[*one].map_or(ClusterProjectionRead::Refused, ClusterProjectionRead::Joins)
            }
            _ => ClusterProjectionRead::Refused,
        })
    }
}

impl PersistentEngine {
    /// Adopt the persisted evidence cache if it was folded under the config
    /// now in force. Returns whether it was adopted.
    ///
    /// A missing, stale, mistagged or undecodable row leaves the engine cold,
    /// which is the state every engine started in before this row existed.
    /// The row is deleted in that case so the next write is a clean insert.
    pub(crate) fn restore_evidence_cache(&mut self) -> bool {
        self.evidence_cache_restored = true;
        let digest = crate::persistence::sections::section_config_digest(&self.section_config);

        let row: Option<(String, Vec<u8>, Vec<u8>)> = self
            .db
            .query_row(
                "SELECT config_digest, folded_ids, cache FROM evidence_cache WHERE id = 1",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .ok();

        let Some((stored_digest, folded_blob, cache_blob)) = row else {
            return false;
        };

        if stored_digest != digest {
            log::info!("veloqrs: evidence cache was folded under another config, dropping it");
            self.clear_persisted_evidence_cache();
            return false;
        }

        self.evidence_cache_decodes += 1;
        let decoded = codec::untag_blob(EVIDENCE_CACHE_BLOB_VERSION, &cache_blob)
            .ok_or_else(|| "cache blob tag".to_string())
            .and_then(codec::deserialize_gps_composite::<SectionEvidenceCache>)
            .and_then(|cache| {
                // The blob tag only frames the row. A layout bump changes what
                // the decoded cluster shape means, so the cache's own version
                // is the guard that decides whether it can be trusted.
                if !cache.is_current() {
                    return Err("cache layout version".to_string());
                }
                let folded = codec::untag_blob(EVIDENCE_CACHE_BLOB_VERSION, &folded_blob)
                    .ok_or_else(|| "folded blob tag".to_string())
                    .and_then(codec::deserialize_gps_composite::<Vec<String>>)?;
                Ok((cache, folded))
            });

        match decoded {
            Ok((cache, folded)) => {
                self.section_evidence_cache = Arc::new(cache);
                self.cache_folded_ids = Arc::new(folded.into_iter().collect());
                self.evidence_row_current = true;
                true
            }
            Err(e) => {
                log::error!("evidence_cache 1: unreadable row, starting cold: {e}");
                self.clear_persisted_evidence_cache();
                false
            }
        }
    }
}

#[cfg(test)]
mod cluster_rows_tests {
    use super::*;
    use tracematch::sections::ClusterProjection;

    fn cluster(sport: &str, ids: &[&str], lat: Option<f64>) -> ClusterProjection {
        ClusterProjection {
            sport: sport.into(),
            member_ids: ids.iter().map(|s| s.to_string()).collect(),
            projection_lat: lat,
        }
    }

    fn stored(conn: &Connection) -> Vec<(String, i64, Option<f64>, Vec<String>)> {
        let mut out = Vec::new();
        let mut q = conn
            .prepare("SELECT sport, cluster, projection_lat FROM evidence_clusters ORDER BY 1, 2")
            .unwrap();
        let rows: Vec<(String, i64, Option<f64>)> = q
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .unwrap()
            .map(Result::unwrap)
            .collect();
        for (sport, at, lat) in rows {
            let ids = conn
                .prepare(
                    "SELECT activity_id FROM evidence_cluster_members
                     WHERE sport = ?1 AND cluster = ?2 ORDER BY 1",
                )
                .unwrap()
                .query_map(params![sport, at], |r| r.get(0))
                .unwrap()
                .map(Result::unwrap)
                .collect();
            out.push((sport, at, lat, ids));
        }
        out
    }

    /// Storing one activity into one pooled cluster that holds a whole library
    /// writes that member's row, not the library's, and a change of shape
    /// still leaves the stored clusters equal to the wanted ones.
    #[test]
    fn a_cluster_gaining_one_member_writes_one_row() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(include_str!(
            "../../../migrations/m20261222_004802_evidence_clusters.sql"
        ))
        .unwrap();
        let ids: Vec<String> = (0..200).map(|i| format!("a{i:03}")).collect();
        let all: Vec<&str> = ids.iter().map(String::as_str).collect();

        write_cluster_rows(&conn, &[cluster("All", &all[..199], Some(46.0))]).unwrap();
        let before = conn.total_changes();
        write_cluster_rows(&conn, &[cluster("All", &all, Some(46.0))]).unwrap();
        assert_eq!(conn.total_changes() - before, 1);
        assert_eq!(stored(&conn)[0].3.len(), 200);

        // A merge drops a cluster, moves a latitude, and drops a sport.
        write_cluster_rows(
            &conn,
            &[
                cluster("All", &all[..3], None),
                cluster("Run", &["r1"], Some(1.0)),
            ],
        )
        .unwrap();
        write_cluster_rows(&conn, &[cluster("All", &["a001", "zz"], Some(2.0))]).unwrap();
        assert_eq!(
            stored(&conn),
            vec![(
                "All".to_string(),
                0,
                Some(2.0),
                vec!["a001".to_string(), "zz".to_string()]
            )]
        );
    }
}
