use crate::error::{VeloqError, with_engine, with_engine_try};
use crate::persistence::run::{FfiRunProgress, FfiRunState};
use crate::persistence::start::{FfiStartOutcome, FfiStartResult};
use crate::poison::Recover;
use std::sync::Arc;

/// The figure a finished walk produced, until it is taken.
fn last_cache_size() -> std::sync::MutexGuard<'static, Option<u64>> {
    crate::persistence::persistent_engine_ffi::CACHE_SIZE_LAST.lock_recover()
}

/// Total bytes under a `z/x/y` tile tree. A tree that is not there is zero,
/// and anything not under `z/x/` is not a tile and does not count.
fn walk_cache_size(base_path: &str) -> u64 {
    let path = std::path::Path::new(base_path);
    if !path.exists() {
        return 0;
    }
    let mut total: u64 = 0;
    if let Ok(z_entries) = std::fs::read_dir(path) {
        for z_entry in z_entries.flatten() {
            if !z_entry.path().is_dir() {
                continue;
            }
            if let Ok(x_entries) = std::fs::read_dir(z_entry.path()) {
                for x_entry in x_entries.flatten() {
                    if !x_entry.path().is_dir() {
                        continue;
                    }
                    if let Ok(y_entries) = std::fs::read_dir(x_entry.path()) {
                        for y_entry in y_entries.flatten() {
                            if let Ok(meta) = y_entry.metadata() {
                                total += meta.len();
                            }
                        }
                    }
                }
            }
        }
    }
    total
}

#[derive(uniffi::Object)]
pub struct HeatmapManager {
    pub(crate) _private: (),
}

/// The heatmap pass's progress as (processed, total), (0, 0) while none runs.
pub(crate) fn tile_generation_progress() -> (u32, u32) {
    crate::persistence::persistent_engine_ffi::TILE_GENERATION_HANDLE
        .lock_recover()
        .as_ref()
        .map_or((0, 0), |handle| handle.get_progress())
}

#[cfg(test)]
impl HeatmapManager {
    fn new() -> Arc<Self> {
        Arc::new(Self { _private: () })
    }
}

#[uniffi::export]
impl HeatmapManager {
    /// Set the filesystem path for heatmap tile storage.
    /// Called once at engine init from JS (documentDirectory + "heatmap-tiles/").
    fn set_tiles_path(&self, path: String) -> Result<(), VeloqError> {
        with_engine(|e| e.set_heatmap_tiles_path(path))
    }

    /// Draw the ground the athlete is looking at before the rest of the sweep.
    ///
    /// The pass writes every zoom in full before the next one, so without this
    /// the tiles under an open map are behind the whole lower sweep on a fresh
    /// install. Read once when a pass plans its order: a camera that moves
    /// mid-pass steers the next pass, not this one. Takes no engine lock, so
    /// the map may call it on every settle.
    fn set_priority_view(&self, latitude: f64, longitude: f64, zoom: u8) {
        crate::persistence::tiles::set_tile_priority(latitude, longitude, zoom);
    }

    /// Forget the camera: no screen is waiting on any particular ground.
    fn clear_priority_view(&self) {
        crate::persistence::tiles::clear_tile_priority();
    }

    /// Hide an activity from the heatmap, or show it again.
    ///
    /// The tiles the activity reaches are redrawn without it, or with it
    /// again, by the sweep and the pass behind it. The activity stays in every
    /// list, statistic and section.
    fn set_activity_hidden(&self, activity_id: String, hidden: bool) -> Result<(), VeloqError> {
        with_engine_try(|e| e.set_heatmap_hidden(&activity_id, hidden))
    }

    /// The activities hidden from the heatmap, newest first. Takes no engine
    /// lock.
    fn hidden_activities(&self) -> Result<Vec<crate::FfiHeatmapHiddenActivity>, VeloqError> {
        crate::error::with_reader(crate::persistence::tiles::heatmap_hidden_listing)
    }

    /// Disable heatmap tile generation by clearing the tiles path.
    fn clear_tiles_path(&self) -> Result<(), VeloqError> {
        with_engine(|e| e.clear_heatmap_tiles_path())
    }

    /// Stop any tile pass, then clear every heatmap tile at `base_path`.
    ///
    /// Async because the stop waits out a pass that is drawing, seconds on a
    /// large library, and the walk is tens of thousands of files. Rejects when
    /// a pass would not stop or a tile could not be removed.
    async fn clear_tiles(&self, base_path: String) -> Result<(), VeloqError> {
        let cleared = crate::runtime::ASYNC_RUNTIME
            .spawn_blocking(move || {
                crate::persistence::tiles::clear_tile_set(std::path::Path::new(&base_path))
            })
            .await
            .unwrap_or_else(|e| Err(format!("Tile clear thread died without a result: {e}")));
        // The remembered figure describes a tree that is gone, and the row
        // that reads it is the same row the athlete just cleared from.
        *last_cache_size() = None;
        // The same variant the whole wipe fails with when its tiles would not go.
        cleared.map_err(VeloqError::database)
    }

    /// Poll tile generation progress: "idle" | "running" | "complete"
    fn poll(&self) -> Result<String, VeloqError> {
        let mut handle_guard =
            crate::persistence::persistent_engine_ffi::TILE_GENERATION_HANDLE.lock_recover();

        if handle_guard.is_none() {
            return Ok("idle".to_string());
        }

        match handle_guard.as_ref().unwrap().poll_state() {
            crate::persistence::WorkerPoll::Ready(_count) => {
                *handle_guard = None;
                Ok("complete".to_string())
            }
            crate::persistence::WorkerPoll::Running => Ok("running".to_string()),
            crate::persistence::WorkerPoll::Died => {
                // Worker died without sending. Clear the handle so the next
                // generation attempt can start instead of blocking forever.
                *handle_guard = None;
                log::error!("veloqrs: [TileManager] Tile generation thread died");
                Ok("error".to_string())
            }
        }
    }

    /// Stop the heatmap work the athlete has lost interest in.
    ///
    /// Both the tile pass and the invalidation sweep, because both are
    /// heatmap work and neither is worth finishing once the screen that wanted
    /// it is gone. Cancelling costs a stale heatmap that the next pass redraws,
    /// which is the whole reason this is the cheapest thing in the engine to
    /// make cancellable. Returns whether anything was running to stop.
    fn cancel(&self) -> Result<bool, VeloqError> {
        let mut stopped = false;

        if let Some(handle) = crate::persistence::persistent_engine_ffi::TILE_GENERATION_HANDLE
            .lock_recover()
            .as_ref()
        {
            handle.cancel();
            stopped = true;
        }

        // The handle stays in its slot: the worker is still winding down and
        // `poll` is what clears it, so taking it here would lose the outcome
        // the caller is waiting to read.
        if crate::persistence::cancel_tile_sweeps() {
            stopped = true;
        }

        Ok(stopped)
    }

    /// Get tile generation progress: (processed, total). Returns (0, 0) if idle.
    fn get_progress(&self) -> Result<Vec<u32>, VeloqError> {
        let (processed, total) = tile_generation_progress();
        Ok(vec![processed, total])
    }
}

/// The walk that measures the heatmap tile cache, as a run handle.
///
/// The walk reads directory metadata and nothing else, so it takes no engine
/// lock and no connection. What it does take is time: 40,061 tiles measured
/// 170 ms on a second test handset, against 100 ms for the whole mount that asks.
#[derive(uniffi::Object)]
pub struct CacheSizeRun {
    pub(crate) _private: (),
}

#[uniffi::export]
impl CacheSizeRun {
    #[uniffi::constructor]
    pub fn new() -> Arc<Self> {
        Arc::new(Self { _private: () })
    }

    /// Walk the tile tree at `base_path` on its own thread.
    ///
    /// A walk already running answers `Started` rather than `Busy`: the
    /// figure it will give is the one this caller wants, so the caller follows
    /// that walk instead of a second pass over the same tree.
    pub fn start(&self, base_path: String) -> FfiStartResult {
        let mut guard = cache_size_slot();
        if guard.is_none() {
            // A new walk supersedes a figure nobody took: it is about to be
            // replaced by a fresher one.
            *last_cache_size() = None;
            *guard = Some(crate::persistence::walk_cache_size_background(
                base_path,
                walk_cache_size,
            ));
        }
        FfiStartOutcome::Started.into()
    }

    /// Where the walk stands. The walk has no phases and no count it can know
    /// in advance, so only the state moves.
    pub fn progress(&self) -> FfiRunProgress {
        let mut guard = cache_size_slot();
        let state = match guard.as_ref().map(|h| h.poll_state()) {
            None if last_cache_size().is_some() => FfiRunState::Complete,
            None => FfiRunState::Idle,
            Some(crate::persistence::WorkerPoll::Running) => FfiRunState::Running,
            Some(crate::persistence::WorkerPoll::Ready(bytes)) => {
                *guard = None;
                *last_cache_size() = Some(bytes);
                FfiRunState::Complete
            }
            Some(crate::persistence::WorkerPoll::Died) => {
                *guard = None;
                log::error!("veloqrs: [CacheSizeRun] Cache-size walk died without a figure");
                FfiRunState::Failed
            }
        };
        FfiRunProgress::at(state)
    }

    /// The figure in bytes, once. None while the walk runs or after taken.
    pub fn take(&self) -> Option<f64> {
        // Read through `progress` so a walk that finished since the last read
        // is collected rather than reported as still owed.
        self.progress();
        last_cache_size().take().map(|bytes| bytes as f64)
    }

    /// Abandon the walk. Returns whether there was one.
    ///
    /// The thread is not stopped: it reads metadata only and ends on its own,
    /// and its figure goes nowhere once the slot is empty.
    pub fn cancel(&self) -> bool {
        cache_size_slot().take().is_some()
    }
}

fn cache_size_slot() -> std::sync::MutexGuard<'static, Option<crate::persistence::CacheSizeHandle>>
{
    crate::persistence::persistent_engine_ffi::CACHE_SIZE_HANDLE.lock_recover()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::poison::Recover;
    use crate::test_globals::serial_global_state;

    /// Scenario: a panic inside a tile job poisons the handle or the sweep
    /// cancel slot, and both were read with `map_err(|_| ...)` into an error. Every
    /// later call failed, so heatmap generation was over for the
    /// life of the process. Every other slot in this file already recovers.
    ///
    /// Expected behaviour: a poisoned lock is taken anyway, the same way the
    /// engine's other failover paths take theirs.
    #[test]
    fn a_poisoned_tile_lock_is_recovered_rather_than_reported_forever() {
        let _guard = serial_global_state();
        let heatmap = HeatmapManager::new();
        *crate::persistence::persistent_engine_ffi::TILE_GENERATION_HANDLE.lock_recover() = None;

        // Poison both slots the way a panicking tile job would.
        let _ = std::panic::catch_unwind(|| {
            let _held = crate::persistence::persistent_engine_ffi::TILE_GENERATION_HANDLE.lock();
            panic!("a tile job unwound");
        });
        assert!(
            crate::persistence::persistent_engine_ffi::TILE_GENERATION_HANDLE
                .lock()
                .is_err(),
            "the slot has to be poisoned for this to test anything"
        );

        assert_eq!(heatmap.poll().unwrap(), "idle");
        assert_eq!(heatmap.get_progress().unwrap(), vec![0, 0]);
        assert!(!heatmap.cancel().unwrap(), "nothing was running to stop");
    }
}
