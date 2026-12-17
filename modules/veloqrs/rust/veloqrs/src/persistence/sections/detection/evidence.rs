//! The rows the evidence cache is stored as: its blob version and the encoding of
//! a cache beside the digest it was folded under.

use super::*;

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

/// One encoded `evidence_cache` row, ready to write.
pub struct EvidenceRow {
    pub digest: String,
    pub folded_blob: Vec<u8>,
    pub cache_blob: Vec<u8>,
    pub dirty_clusters: usize,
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
    })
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
