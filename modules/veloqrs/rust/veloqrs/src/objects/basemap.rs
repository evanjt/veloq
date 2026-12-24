use crate::basemap;
use crate::error::VeloqError;
use std::sync::Arc;

/// The basemap tile store's FFI surface.
///
/// Everything here answers from the filesystem, so none of it needs a live
/// WebView, a network or the engine lock. The directory itself is the caller's
/// to choose: a basemap tile cannot be redrawn from local data, so it must not
/// be handed a path the OS purges.
/// The loopback listener's port, the token its paths start with and the
/// SHA-256 of the certificate it serves, in lowercase hex.
#[derive(serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct TileListenerAddress {
    pub port: u16,
    pub token: String,
    pub fingerprint: String,
}

#[derive(uniffi::Object)]
pub struct BasemapManager {
    pub(crate) _private: (),
}

#[uniffi::export]
impl BasemapManager {
    #[uniffi::constructor]
    fn new() -> Arc<Self> {
        Arc::new(Self { _private: () })
    }

    /// Set the filesystem path for the basemap tile tree. Called once at
    /// engine init from JS, the way `setTilesPath` hands over the heatmap path.
    fn set_path(&self, path: String) {
        basemap::set_path(path);
    }

    /// Where one source's tiles come from, as a `{z}/{x}/{y}` template.
    /// Handed over at style load: the vector snapshot path and the per-country
    /// satellite choice are both decided in the page, not compiled in.
    fn set_source_template(&self, source: String, url_template: String) {
        basemap::set_template(source, url_template);
    }

    /// The providers one composite source answers from, in priority order.
    /// The page asks for the composite's name and Rust picks, per tile, the
    /// first member whose boxes and zoom range hold it. Each member is a
    /// source of its own with a template set by `set_source_template`.
    fn set_composite_source(&self, source: String, members: Vec<basemap::CompositeMember>) {
        basemap::set_composite(source, members);
    }

    /// Whether a regional orthophoto covers the point, so a map that is not
    /// about one activity can tell if imagery is sharp where it is centred.
    /// None while the satellite composite is not registered.
    fn regional_imagery_covers_point(&self, lng: f64, lat: f64) -> Option<bool> {
        basemap::regional_imagery_covers_point(lng, lat)
    }

    /// Where the Android map page asks for basemap tiles: the loopback port,
    /// the per-launch token every path starts with and the fingerprint of the
    /// certificate it serves. Binds the listener on
    /// the first call, and binds it again when a probe of its own port finds
    /// that it no longer answers, which is what a return from the background
    /// calls this for. None on every other platform, and when no port could be
    /// bound, which leaves the page on its upstream hosts.
    fn tile_listener(&self) -> Option<TileListenerAddress> {
        #[cfg(target_os = "android")]
        {
            match basemap::listener::address() {
                Ok(address) => Some(TileListenerAddress {
                    port: address.port,
                    token: address.token,
                    fingerprint: address.fingerprint,
                }),
                Err(e) => {
                    log::warn!("[basemap] {}", e);
                    None
                }
            }
        }
        #[cfg(not(target_os = "android"))]
        None
    }

    /// Total bytes across every source, answered without a WebView.
    ///
    /// Async because the first read of a session loads every source's sidecar,
    /// and a source with none is rebuilt by walking its tree: about 330 ms on
    /// the test handset at the 400 MB ceiling, on a screen with a 100 ms mount budget.
    async fn get_cache_size(&self) -> f64 {
        off_the_caller(|| Ok(basemap::store().map(|s| s.size()).unwrap_or(0)))
            .await
            .unwrap_or(0) as f64
    }

    /// Bytes held for one source. Async for the reason
    /// [`get_cache_size`](Self::get_cache_size) is.
    async fn get_source_size(&self, source: String) -> f64 {
        off_the_caller(move || Ok(basemap::store().map(|s| s.size_of(&source)).unwrap_or(0)))
            .await
            .unwrap_or(0) as f64
    }

    /// Drop every tile that is not part of the pinned pre-seed, across every
    /// source. Async for the reason [`set_budget`](Self::set_budget) is: it
    /// can delete thousands of files.
    async fn clear_unpinned_tiles(&self) -> Result<u32, VeloqError> {
        let store = store()?;
        off_the_caller(move || store.clear_all_opportunistic().map_err(tile_store_error)).await
    }

    /// Drop every basemap tile, pinned pre-seed included. Async for the
    /// reason [`clear_unpinned_tiles`](Self::clear_unpinned_tiles) is.
    async fn clear_tiles(&self) -> Result<u32, VeloqError> {
        let store = store()?;
        off_the_caller(move || store.clear().map_err(tile_store_error)).await
    }

    /// Hits, misses and fetches since start or the last reset, one row per
    /// source. Empty when no path has been set.
    fn tile_counts(&self) -> Vec<basemap::SourceTileCounts> {
        basemap::store()
            .map(|s| s.source_tile_counts())
            .unwrap_or_default()
    }

    /// Zero the tile counters.
    fn reset_tile_counts(&self) {
        if let Some(store) = basemap::store() {
            store.reset_tile_counts();
        }
    }

    /// Write every source's sidecar back to disk.
    ///
    /// Called when the app goes to the background. The store writes a sidecar
    /// on its own only every `FLUSH_EVERY` operations, and Android kills the
    /// process without unwinding it, so `Drop` never runs: without this a
    /// source that never crossed the cadence had no sidecar at all, and the
    /// next launch rebuilt its index by walking the whole tree on whichever
    /// thread first asked for a size. Quiet when no path has been set, so a
    /// launch that never opened a map can background without an error.
    fn flush(&self) -> Result<(), VeloqError> {
        match basemap::store() {
            Some(store) => store.flush().map_err(tile_store_error),
            None => Ok(()),
        }
    }

    /// Keep the whole tree under the athlete's ceiling, in bytes, and bring it
    /// under at once. One pool, least recently read first across every source
    /// and the pinned pre-seed last, because the athlete sets one number.
    /// Every tile stored afterwards is held to it too. Answers how many tiles
    /// went.
    ///
    /// Async because lowering the ceiling can delete thousands of files.
    async fn set_budget(&self, budget_bytes: f64) -> Result<u32, VeloqError> {
        let budget_bytes = crate::ffi_types::uint_from_wire(budget_bytes);
        let store = store()?;
        off_the_caller(move || store.set_budget(budget_bytes).map_err(tile_store_error)).await
    }
}

/// The tile store's reads and writes the Rust tests drive directly. The page
/// reaches the store through the loopback listener and the interceptor, so
/// none of these is exported across the boundary.
#[cfg(test)]
impl BasemapManager {}

/// Run `work` on a blocking thread of the shared runtime, so the JS thread
/// that awaits it is free while the filesystem is walked.
async fn off_the_caller<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, VeloqError> + Send + 'static,
) -> Result<T, VeloqError> {
    crate::runtime::ASYNC_RUNTIME
        .spawn_blocking(work)
        .await
        .unwrap_or_else(|e| {
            Err(VeloqError::TileStore {
                msg: format!("the tile store thread died without a result: {e}"),
            })
        })
}

fn store() -> Result<Arc<basemap::TileStore>, VeloqError> {
    basemap::store().ok_or(VeloqError::TileStore {
        msg: "no basemap tile path has been set".to_string(),
    })
}

fn tile_store_error(e: std::io::Error) -> VeloqError {
    VeloqError::TileStore { msg: e.to_string() }
}
