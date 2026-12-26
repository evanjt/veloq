//! The heatmap tile sweep a removal or a new track owes: the ground it covers and the thread
//! that deletes the tiles under it.

use super::*;

/// What one activity's sweep deletes.
#[derive(Debug, Clone, PartialEq)]
pub(in crate::persistence::activity) enum SweepGround {
    /// Every tile in the box at every zoom, for a removed activity, whose
    /// bounds are all that survive its delete.
    Bounds(Bounds),
    /// The tiles `tiles_along_track` gives for the track at every zoom, which
    /// are the tiles a pass draws it into and so the only ones it changed.
    Track(Vec<GpsPoint>),
}

/// How far past a box the sweep reaches, for points that bled into a
/// neighbouring tile (about 111 m at the equator).
const SWEEP_MARGIN: f64 = 0.001;

/// The tile ranges a sweep of `bound` deletes, one per zoom.
pub(super) fn bounds_ground_spans(
    bound: &Bounds,
    config: &crate::heatmap::raster::HeatmapConfig,
) -> Vec<crate::heatmap::raster::TileSpan> {
    crate::heatmap::raster::bounds_spans(
        bound.min_lat - SWEEP_MARGIN,
        bound.max_lat + SWEEP_MARGIN,
        bound.min_lng - SWEEP_MARGIN,
        bound.max_lng + SWEEP_MARGIN,
        config.min_zoom,
        config.max_zoom,
    )
}

/// Delete the heatmap tiles under `ground`, on a thread of its own, then mark
/// the set dirty and ask for the pass that redraws it.
///
/// Tile invalidation is file deletes on disk, tens of thousands of them for a
/// long ride's box. Run where the caller stands it holds the engine write
/// lock, or the JS thread, for the whole walk and convoys every foreground
/// read behind it. The sweep needs the path and the ground and never the
/// engine, so it takes neither until it asks for the pass.
///
/// The whole set is handed over at once rather than one call per activity: a
/// census reconcile removes as many activities as the athlete deleted, and a
/// thread apiece is worse than the hold it replaces.
pub(in crate::persistence::activity) fn spawn_tile_sweep(
    tiles_path: String,
    ground: Vec<SweepGround>,
    reason: &'static str,
) {
    let count = ground.len();
    let registration = crate::persistence::register_tile_sweep();
    let cancel = registration.token();
    // Read under the caller's engine lock, so the pass is asked of this
    // library and not of one signed in while the sweep ran.
    let install = crate::persistence::engine_install();
    crate::threads::spawn_background("veloq-sweep", move || {
        // Held for the life of the sweep, the pass request included. Dropping
        // it takes this sweep's registration and leaves every sibling's, so a
        // sweep that ends cannot make another one unstoppable.
        let _registration = registration;
        let config = crate::heatmap::raster::HeatmapConfig::default();
        let path = std::path::Path::new(&tiles_path);
        let mut total_deleted = 0;
        let mut stopped = false;
        let mut swept: Vec<crate::heatmap::raster::TileSpan> = Vec::new();
        for one in &ground {
            // Per activity, which is the sweep's only boundary: one is a
            // bounded walk of one activity's tiles, and there are as many of
            // them as the caller handed over.
            if cancel.is_cancelled() {
                stopped = true;
                break;
            }
            swept.extend(match one {
                SweepGround::Bounds(bound) => bounds_ground_spans(bound, &config),
                SweepGround::Track(track) => {
                    crate::heatmap::raster::track_spans(track, config.min_zoom, config.max_zoom)
                }
            });
            total_deleted += match one {
                SweepGround::Bounds(bound) => crate::heatmap::raster::invalidate_tiles_in_bounds(
                    path,
                    bound.min_lat - SWEEP_MARGIN,
                    bound.max_lat + SWEEP_MARGIN,
                    bound.min_lng - SWEEP_MARGIN,
                    bound.max_lng + SWEEP_MARGIN,
                    config.min_zoom,
                    config.max_zoom,
                ),
                SweepGround::Track(track) => crate::heatmap::raster::invalidate_tiles_along_track(
                    path,
                    track,
                    config.min_zoom,
                    config.max_zoom,
                ),
            };
        }
        // Marked after the sweep, never before. A mark set first can be cleared
        // by a generation run that finishes between the mark and the delete, and
        // nothing then redraws the ground the sweep took.
        //
        // A cancelled sweep marks too, and must: it deleted tiles for the
        // ground it reached, and the ground it never reached still changed.
        // Either way the set is owed a redraw.
        crate::persistence::tiles::mark_tiles_swept(&tiles_path, &swept);
        if stopped {
            // The athlete stopped the heatmap work, so nothing asks for more.
            log::info!(
                "[heatmap] Sweep cancelled after {} tiles, the set stays dirty",
                total_deleted
            );
            return;
        }
        if total_deleted > 0 {
            log::info!(
                "[heatmap] Invalidated {} tiles for {} {}",
                total_deleted,
                count,
                reason
            );
        }
        // Only a deep tile is drawn when the map asks for it, so what this
        // deleted below that is a hole until a pass redraws it. A pass already
        // running refuses this one and runs again when it ends, because the
        // mark above moved under it.
        crate::persistence::tiles::request_tile_pass(&tiles_path, install);
    });
}

/// The ground a heatmap tile sweep is owed for: the tracks of the activities
/// new to the catalogue, and for each one whose track changed, its new track
/// and the ground it covered before.
///
/// The batch already draws this line for the processed set, where a verbatim
/// re-ingest is not a mutation and has to stay idempotent. The tile sweep did
/// not ask, so an unchanged activity had the tiles it reaches deleted, tiles
/// that were still correct, and the whole set marked dirty for a redraw
/// nothing needed. A routine sync is mostly unchanged activities.
///
/// A track and not its box: a loop round a town has the town inside its box,
/// and the store would otherwise delete every home tile it never crosses.
pub(in crate::persistence::activity) fn ground_needing_tile_sweep(
    batch: &[(String, Vec<GpsPoint>, String)],
    known_before: &std::collections::HashSet<String>,
    covered_before: &HashMap<String, SweepGround>,
) -> Vec<SweepGround> {
    let mut owed = Vec::new();
    for (id, coords, _) in batch {
        let changed = covered_before.get(id);
        if known_before.contains(id) && changed.is_none() {
            continue;
        }
        owed.push(SweepGround::Track(coords.clone()));
        if let Some(before) = changed {
            owed.push(before.clone());
        }
    }
    owed
}
