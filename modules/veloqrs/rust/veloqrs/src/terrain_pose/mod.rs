//! One 3D bearing and pitch per activity, chosen by the engine on a fixed
//! elevation grid and stored, so the card, its stand-in and the activity page
//! all draw the activity at the same angle.

pub(crate) mod grid;
pub(crate) mod rule;

pub use rule::WindowClass;

#[cfg(test)]
mod tests;

/// The exaggeration terrain is drawn with. The rule judges the ground as it is
/// drawn, so it reads heights at this scale.
pub const TERRAIN_EXAGGERATION: f64 = 1.5;

/// Names the rule, its frames and its grid together. A stored pose at another
/// version reads as absent and is chosen again on the next ask.
pub const POSE_RULE_VERSION: i64 = 1;

use std::collections::HashMap;
use std::sync::LazyLock;
use std::sync::atomic::{AtomicU64, Ordering};

use futures::future::BoxFuture;
use tokio::sync::oneshot;

use crate::error::VeloqError;
use crate::persistence::attempts::{ClaimGuard, JobKey, Release, now_ms};
use crate::persistence::start::FfiStartOutcome;
use crate::persistence::terrain_pose::{self as stored_pose, FfiTerrainPose};
use crate::poison::Recover;

/// Where an elevation tile comes from: its bytes, or the status the store or
/// the host refused it with.
pub(crate) type TileSource = fn(u8, u32, u32) -> BoxFuture<'static, Result<Vec<u8>, u16>>;

/// The asks being answered, by activity and window class, each with the callers that joined it.
type Waiting = HashMap<(String, WindowClass), Vec<oneshot::Sender<Option<FfiTerrainPose>>>>;
static IN_FLIGHT: LazyLock<std::sync::Mutex<Waiting>> = LazyLock::new(Default::default);

/// How many times the rule has run in this process: a work counter, so a test
/// can say an ask ran no search rather than how long it took.
static SEARCHES: AtomicU64 = AtomicU64::new(0);

#[cfg(test)]
pub(crate) fn searches() -> u64 {
    SEARCHES.load(Ordering::SeqCst)
}

/// The pose of an activity: the stored one, or one chosen now and stored.
///
/// None when the activity has no track, or an elevation tile cannot be had.
/// Nothing is stored then, and the attempt backs off so a card that remounts
/// does not ask the host again at once. A second ask for an activity already
/// being answered waits for that answer rather than starting its own.
///
/// Runs on the shared runtime and its blocking threads, never on the thread
/// that awaits it.
pub async fn resolve(
    activity_id: String,
    class: WindowClass,
) -> Result<Option<FfiTerrainPose>, VeloqError> {
    crate::runtime::ASYNC_RUNTIME
        .spawn(resolve_with(activity_id, class, store_tile))
        .await
        .map_err(|e| VeloqError::database(format!("the terrain pose task ended early: {e}")))
}

/// [`resolve`] with the tiles taken from `tiles`.
pub(crate) async fn resolve_with(
    activity_id: String,
    class: WindowClass,
    tiles: TileSource,
) -> Option<FfiTerrainPose> {
    let ask = (activity_id.clone(), class);
    let joined = {
        let mut waiting = IN_FLIGHT.lock_recover();
        match waiting.get_mut(&ask) {
            Some(callers) => {
                let (send, receive) = oneshot::channel();
                callers.push(send);
                Some(receive)
            }
            None => {
                waiting.insert(ask.clone(), Vec::new());
                None
            }
        }
    };
    if let Some(answer) = joined {
        return answer.await.ok().flatten();
    }
    let leading = Leading(Some(ask));
    let pose = choose(&activity_id, class, tiles).await;
    leading.answer(pose);
    pose
}

/// The one ask for an activity that does the work. Dropped without an answer,
/// the callers that joined it are answered none.
struct Leading(Option<(String, WindowClass)>);

impl Leading {
    fn answer(mut self, pose: Option<FfiTerrainPose>) {
        let Some(id) = self.0.take() else { return };
        let callers = IN_FLIGHT.lock_recover().remove(&id).unwrap_or_default();
        for caller in callers {
            // A caller that stopped waiting has nothing to be told.
            let _ = caller.send(pose);
        }
    }
}

impl Drop for Leading {
    fn drop(&mut self) {
        if let Some(id) = self.0.take() {
            IN_FLIGHT.lock_recover().remove(&id);
        }
    }
}

/// Run `work` on a blocking thread of the shared runtime. None when the
/// thread died without an answer.
async fn blocking<T: Send + 'static>(work: impl FnOnce() -> T + Send + 'static) -> Option<T> {
    crate::runtime::ASYNC_RUNTIME
        .spawn_blocking(work)
        .await
        .ok()
}

/// What stopped a pose being chosen, as the attempts ledger records it.
fn failed(
    install: u64,
    key: JobKey,
    refusal: FfiStartOutcome,
    why: &str,
) -> Option<FfiTerrainPose> {
    crate::persistence::attempts::release_job_for(
        install,
        key,
        Release::failed(refusal, Some(why)),
    );
    None
}

async fn choose(
    activity_id: &str,
    class: WindowClass,
    tiles: TileSource,
) -> Option<FfiTerrainPose> {
    let install = crate::persistence::engine_install();
    let id = activity_id.to_string();
    if let Some(pose) = blocking(move || {
        crate::error::with_reader(|conn| stored_pose::stored(conn, &id, class))
            .ok()
            .flatten()
    })
    .await
    .flatten()
    {
        return Some(pose);
    }

    let key = JobKey::new("terrain_pose", &[activity_id, class.as_str()]);
    let claim_key = key.clone();
    let claim = blocking(move || {
        crate::persistence::with_persistent_engine_for(install, |engine| {
            engine.claim_job(&claim_key, now_ms())
        })
    })
    .await
    .flatten();
    if !matches!(claim, Some(Ok(crate::persistence::attempts::Claim::Taken))) {
        return None;
    }
    let guard = ClaimGuard::new(install, key.clone());

    let id = activity_id.to_string();
    let track = blocking(move || {
        crate::error::with_reader(|conn| {
            crate::persistence::activities::pooled::gps_track(conn, &id)
        })
        .ok()
        .flatten()
    })
    .await
    .flatten()
    .unwrap_or_default();
    let points: Vec<(f64, f64)> = track.iter().map(|p| (p.latitude, p.longitude)).collect();
    let planned = grid::Local::around(&points).and_then(|local| {
        let en: Vec<(f64, f64)> = points
            .iter()
            .map(|&(lat, lng)| local.en(lat, lng))
            .collect();
        grid::GridPlan::for_track(local, &en).map(|plan| (plan, en))
    });
    guard.hand_over();
    let Some((plan, en)) = planned else {
        return failed(install, key, FfiStartOutcome::NotOwed, "no track to pose");
    };

    let wanted = plan.tiles();
    let fetched = futures::future::join_all(wanted.iter().map(|&(x, y)| tiles(plan.z, x, y))).await;
    let mut pngs = Vec::with_capacity(fetched.len());
    for (tile, bytes) in wanted.iter().zip(fetched) {
        match bytes {
            Ok(bytes) => pngs.push(bytes),
            Err(status) => {
                let why = format!(
                    "elevation tile {}/{}/{} refused with {status}",
                    plan.z, tile.0, tile.1
                );
                return failed(install, key, FfiStartOutcome::Offline, &why);
            }
        }
    }

    let chosen = blocking(move || {
        let heights: Option<Vec<Vec<f64>>> = pngs
            .iter()
            .map(|png| grid::terrarium_heights(png))
            .collect();
        let grid = plan.build(&heights?)?;
        SEARCHES.fetch_add(1, Ordering::SeqCst);
        rule::pick(&grid, &en, class, &mut rule::Work::default())
    })
    .await
    .flatten();
    let Some(pose) = chosen else {
        return failed(
            install,
            key,
            FfiStartOutcome::NotOwed,
            "an elevation tile did not decode",
        );
    };
    let pose = FfiTerrainPose {
        bearing: pose.bearing,
        pitch: pose.pitch,
    };

    let id = activity_id.to_string();
    let kept = blocking(move || {
        crate::persistence::with_persistent_engine_for(install, |engine| {
            stored_pose::store(&engine.db, &id, class, pose)
                .and_then(|()| engine.release_job(&key, Release::Done, now_ms()))
        })
    })
    .await
    .flatten();
    if let Some(Err(e)) = kept {
        log::warn!("veloqrs: [terrain_pose] could not keep the pose of {activity_id}: {e}");
    }
    Some(pose)
}

/// An elevation tile from the store the maps read, asking the host on a miss
/// and keeping what it sends.
fn store_tile(z: u8, x: u32, y: u32) -> BoxFuture<'static, Result<Vec<u8>, u16>> {
    Box::pin(async move {
        let lookup =
            blocking(move || crate::basemap::lookup_tile(crate::basemap::TERRAIN_SOURCE, z, x, y))
                .await
                .ok_or(crate::basemap::UPSTREAM_FAILED)?;
        match lookup {
            crate::basemap::TileLookup::Ready(bytes) => Ok(bytes),
            crate::basemap::TileLookup::Refused(status) => Err(status),
            crate::basemap::TileLookup::Miss(miss) => miss.fetch().await,
        }
    })
}
