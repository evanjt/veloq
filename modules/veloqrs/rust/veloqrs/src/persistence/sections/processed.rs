//! The processed set: the activities a detect has been through, loaded, saved,
//! cleared and evicted, and the count still awaiting one.

use super::*;

impl PersistentEngine {
    /// Load processed activity IDs from database (for incremental section detection).
    pub(in crate::persistence) fn load_processed_activity_ids(&mut self) -> SqlResult<()> {
        self.processed_activity_ids.clear();
        let mut stmt = self
            .db
            .prepare("SELECT activity_id FROM processed_activities")?;
        let rows = stmt.query_map([], |row| row.get::<_, String>(0))?;
        for row in rows.flatten() {
            self.processed_activity_ids.insert(row);
        }
        log::info!(
            "veloqrs: [PersistentEngine] Loaded {} processed activity IDs",
            self.processed_activity_ids.len()
        );
        Ok(())
    }

    /// How many stored activities have never been through a detect.
    ///
    /// The jobs screen lists every job always, with a resting state, and a
    /// resting row is only honest if it says what is waiting. Detection's phase
    /// cannot say: it is a process-global value starting at idle, so after a
    /// relaunch it reads idle whatever is outstanding.
    ///
    /// `processed_activities` is the durable half and is read back by
    /// `load_processed_activity_ids`, so this counts against the table rather
    /// than the in-memory set: the two agree once loaded, and only the table
    /// survives the launch the row has to be honest across.
    pub fn activities_awaiting_detection(&self) -> SqlResult<u64> {
        pooled::activities_awaiting_detection(&self.db)
    }

    /// Mark `activity_ids` processed. A detect hands back its whole pool, and
    /// the set in memory holds only ids the table holds (it is filled after
    /// the insert commits and cleared with the table), so only the ids it does
    /// not hold yet are written.
    ///
    /// A ride evicted since the running detection spawned is left out: the run
    /// read its track and clock before the store that evicted it, so it is
    /// detected only by a run that reads it again.
    pub fn save_processed_activity_ids(&mut self, activity_ids: &[String]) -> SqlResult<()> {
        let evicted = self.evicted_since_spawn();
        let activity_ids: Vec<String> = activity_ids
            .iter()
            .filter(|id| !evicted.contains(*id))
            .cloned()
            .collect();
        let activity_ids = activity_ids.as_slice();
        let tx = crate::persistence::WriteTxn::begin(&self.db)?;
        let mut stmt =
            tx.prepare("INSERT OR IGNORE INTO processed_activities (activity_id) VALUES (?)")?;
        for id in activity_ids
            .iter()
            .filter(|id| !self.processed_activity_ids.contains(*id))
        {
            stmt.execute(params![id])?;
        }
        drop(stmt);
        tx.commit()?;
        self.run_eviction_mark = None;
        // Update in-memory set
        for id in activity_ids {
            self.processed_activity_ids.insert(id.clone());
        }
        self.settle_open_ingest();
        Ok(())
    }

    /// Clear all processed activity IDs to force full re-detection.
    pub(crate) fn clear_processed_activity_ids(&mut self) {
        // The evidence cache goes first and unconditionally. Its caller has
        // already persisted the config that provoked the clear, so a cache
        // folded under the old one is wrong from here on however the DELETE
        // goes; dropping it only costs a cold rebatch.
        self.invalidate_evidence_cache();
        // Only clear the in-memory set when the DB delete succeeds; otherwise
        // the rows reload on next start and memory would disagree with disk.
        match self.db.execute("DELETE FROM processed_activities", []) {
            Ok(_) => {
                self.processed_activity_ids.clear();
                self.pending_processed_clear = false;
                log::info!(
                    "veloqrs: [PersistentEngine] Cleared all processed activity IDs for forced re-detection"
                );
            }
            Err(e) => {
                // Leaving the set intact would short-circuit the next detect on
                // every activity it holds, under a config that no longer matches
                // them. Flag it so the next detect retries before it reads.
                self.pending_processed_clear = true;
                log::warn!("veloqrs: failed to clear processed activity IDs: {e:?}");
            }
        }
    }

    /// Whether a processed-set clear is still owed. Exposed so a test can see
    /// the flag without reaching into the engine's private state.
    #[doc(hidden)]
    pub fn processed_clear_pending(&self) -> bool {
        self.pending_processed_clear
    }

    /// Re-run a clear whose DELETE failed. Called at the head of every detect,
    /// which is the first moment the stale processed set would be read.
    pub(crate) fn retry_pending_processed_clear(&mut self) {
        if !self.pending_processed_clear {
            return;
        }
        log::info!("veloqrs: retrying the processed-activity clear owed from a failed DELETE");
        self.clear_processed_activity_ids();
    }

    /// Mark where the eviction record stands as a detection run starts, so its
    /// apply can tell which rides were stored under it.
    pub(crate) fn mark_run_spawn(&mut self) {
        self.run_eviction_mark = Some(self.eviction_epoch);
    }

    /// The rides evicted since the running detection spawned: their tracks or
    /// clocks changed after the run read them.
    pub(crate) fn evicted_since_spawn(&self) -> HashSet<String> {
        let Some(mark) = self.run_eviction_mark else {
            return HashSet::new();
        };
        self.evicted_at
            .iter()
            .filter(|(_, epoch)| **epoch > mark)
            .map(|(id, _)| id.clone())
            .collect()
    }

    /// Evict specific activity IDs from the processed set (DB + in memory) so a
    /// GPS mutation forces the next detect to re-analyse just those activities,
    /// leaving the rest processed. Every id is recorded with an epoch, processed
    /// or not (see `evicted_since_spawn`). Each id the evidence cache folded is
    /// taken out of it, and only the cluster it was in owes a cut; the rest of
    /// the cache stays folded. The activities stay in the library, so the debt
    /// waits for their tracks to return to the pool. Mirrors
    /// `clear_processed_activity_ids`: memory is only changed when the writes
    /// commit, so it can't disagree with disk after a failed write.
    pub(crate) fn evict_processed_activity_ids(&mut self, activity_ids: &[String]) {
        if activity_ids.is_empty() {
            return;
        }
        // Recorded for every id, processed or not: a detection folding off the
        // lock read these ids' tracks and clocks before this store, and its
        // apply must not take them in as detected.
        self.record_evictions(activity_ids);
        if let Err(e) = crate::persistence::begin_write_txn(&self.db) {
            log::warn!("veloqrs: processed-id eviction begin failed: {e:?}");
            return;
        }
        let eviction = match self.write_eviction(activity_ids) {
            Ok(eviction) => eviction,
            Err(e) => {
                crate::persistence::rollback_write_txn(&self.db);
                log::warn!("veloqrs: processed-id eviction failed; in-memory set left intact: {e}");
                return;
            }
        };
        if let Err(e) = crate::persistence::commit_write_txn(&self.db) {
            log::warn!("veloqrs: processed-id eviction failed; in-memory set left intact: {e}");
            return;
        }
        self.publish_eviction(eviction, true);
    }

    /// Record that `activity_ids` were evicted at a new epoch, so a detection
    /// that spawned before it does not apply them as detected.
    pub(crate) fn record_evictions(&mut self, activity_ids: &[String]) {
        self.eviction_epoch += 1;
        for id in activity_ids {
            self.evicted_at.insert(id.clone(), self.eviction_epoch);
        }
    }

    /// Write an eviction's rows in the transaction the caller holds open, and
    /// return what memory takes on once it commits.
    ///
    /// The rows are the processed row of each id and, when the evidence cache
    /// folded one of them, the stored cache without it: the cluster it was in
    /// keeps the members it has left, split where they no longer connect, and
    /// owes a cut, and every other cluster keeps its own. So a restart before
    /// the next detect still knows the debt. A row that cannot be written is
    /// deleted rather than left naming the ids.
    ///
    /// Memory is left as it was, so a caller whose transaction rolls back has
    /// nothing to undo; [`Self::publish_eviction`] takes the change on after
    /// the commit.
    pub(crate) fn write_eviction(&mut self, activity_ids: &[String]) -> SqlResult<Eviction> {
        {
            let mut stmt = self
                .db
                .prepare("DELETE FROM processed_activities WHERE activity_id = ?")?;
            for id in activity_ids {
                stmt.execute(params![id])?;
            }
        }
        let mut eviction = Eviction {
            ids: activity_ids.to_vec(),
            taken: Vec::new(),
            cache: None,
        };
        // An id neither processed nor folded in memory has no cluster in the
        // cache, so the stored cache is not decoded to look for it.
        let may_be_folded = activity_ids.iter().any(|id| {
            self.processed_activity_ids.contains(id) || self.cache_folded_ids.contains(id)
        });
        if !may_be_folded {
            return Ok(eviction);
        }
        let (cache, folded) = self.evidence_cache();
        let taken: Vec<String> = activity_ids
            .iter()
            .filter(|id| folded.contains(*id))
            .cloned()
            .collect();
        if taken.is_empty() {
            return Ok(eviction);
        }
        let mut cache = cache.clone();
        let mut folded = folded.clone();
        for id in &taken {
            cache.remove_activity(id);
            folded.remove(id);
        }
        let current = self.persist_evidence_blob(&cache, &folded);
        if !current {
            super::detection::delete_evidence_rows(&self.db)?;
        }
        eviction.taken = taken;
        eviction.cache = Some((Arc::new(cache), Arc::new(folded), current));
        Ok(eviction)
    }

    /// Take on in memory what [`Self::write_eviction`] wrote: the ids leave the
    /// processed set, and the evidence cache and its folded shadow become the
    /// ones without them. `returns` says the activities stay in the library
    /// with a replaced track or clock, so the cut their old cluster owes waits
    /// for the detect that folds them again.
    pub(crate) fn publish_eviction(&mut self, eviction: Eviction, returns: bool) {
        for id in &eviction.ids {
            self.processed_activity_ids.remove(id);
        }
        if let Some((cache, folded, current)) = eviction.cache {
            self.section_evidence_cache = cache;
            self.cache_folded_ids = folded;
            self.evidence_cache_restored = true;
            self.evidence_row_current = current;
        }
        if returns {
            self.cache_returns_owed.extend(eviction.taken);
        }
    }
}
