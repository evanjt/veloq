use super::*;

/// Where a held pass waits.
#[cfg(any(test, feature = "synthetic"))]
#[derive(Clone, Copy, PartialEq)]
pub(super) enum HoldPoint {
    /// Tiles scheduled, none drawn.
    BeforeDrawing,
    /// Inside the first tile a worker reaches, past its cancel check and
    /// before its save: the tile a cancel cannot stop.
    InTile,
}

/// Both sides of a hold the pass takes, and where it waits.
#[cfg(any(test, feature = "synthetic"))]
pub(super) type Hold = (mpsc::Sender<()>, mpsc::Receiver<()>);

/// A hold the next tile pass waits on, so a test can land a cancel or a wipe
/// on a pass in flight without racing it. Built only for the synthetic test
/// lane.
#[cfg(any(test, feature = "synthetic"))]
pub(super) static TILE_PASS_HOLD: std::sync::Mutex<Option<(Hold, HoldPoint)>> =
    std::sync::Mutex::new(None);

/// The test's side of [`hold_next_tile_pass`],
/// [`hold_next_tile_pass_inside_a_tile`] and [`hold_next_tile_draw`].
/// Dropping it releases the pass or the draw, so a failed assertion never
/// leaves the worker waiting.
#[cfg(any(test, feature = "synthetic"))]
#[doc(hidden)]
pub struct TilePassHold {
    reached: mpsc::Receiver<()>,
    release: mpsc::Sender<()>,
}

#[cfg(any(test, feature = "synthetic"))]
impl TilePassHold {
    /// Block until the pass reaches its hold: its tiles scheduled, or its
    /// first tile drawn and not yet saved. A tile drawn on request holds with
    /// its tracks read and nothing drawn.
    /// Panics when the pass ended without getting there.
    pub fn wait_until_reached(&self) {
        self.reached
            .recv()
            .expect("the pass ended before it reached the hold");
    }

    /// Let the pass draw.
    pub fn release(self) {
        let _ = self.release.send(());
    }
}

/// Hold the next tile pass started in this process just before it draws.
#[cfg(any(test, feature = "synthetic"))]
#[doc(hidden)]
pub fn hold_next_tile_pass() -> TilePassHold {
    hold_next_tile_pass_at(HoldPoint::BeforeDrawing)
}

/// Hold the next tile pass inside its first tile, after the cancel check and
/// before the save, so the tile is in flight whatever is cancelled meanwhile.
#[cfg(any(test, feature = "synthetic"))]
#[doc(hidden)]
pub fn hold_next_tile_pass_inside_a_tile() -> TilePassHold {
    hold_next_tile_pass_at(HoldPoint::InTile)
}

#[cfg(any(test, feature = "synthetic"))]
pub(super) fn hold_next_tile_pass_at(point: HoldPoint) -> TilePassHold {
    let (reached_tx, reached_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel();
    *TILE_PASS_HOLD.lock_recover() = Some(((reached_tx, release_rx), point));
    TilePassHold {
        reached: reached_rx,
        release: release_tx,
    }
}

#[cfg(test)]
pub(crate) fn finish_test_tile_pass() {
    loop {
        stop_tile_pass(TILE_PASS_STOP_WAIT).expect("a tile pass did not stop after its test");
        let parked = crate::persistence::persistent_engine_ffi::TILE_GENERATION_HANDLE
            .lock_recover()
            .take();
        if let Some(handle) = parked {
            handle.recv_blocking();
            continue;
        }
        if tile_pass_slot().is_none() && tile_pass_retry().is_none() {
            return;
        }
        std::thread::sleep(Duration::from_millis(2));
    }
}

#[cfg(any(test, feature = "synthetic"))]
pub(super) static ON_REQUEST_COUNTS: Mutex<OnRequestCounts> = Mutex::new(OnRequestCounts {
    misses: 0,
    draws: 0,
    tracks_loaded: 0,
});

/// The on-request work since the last call.
#[cfg(any(test, feature = "synthetic"))]
#[doc(hidden)]
pub fn take_on_request_counts() -> OnRequestCounts {
    std::mem::take(&mut *ON_REQUEST_COUNTS.lock_recover())
}

#[cfg(any(test, feature = "synthetic"))]
pub(super) fn count_on_request(add: impl FnOnce(&mut OnRequestCounts)) {
    add(&mut ON_REQUEST_COUNTS.lock_recover());
}

#[cfg(not(any(test, feature = "synthetic")))]
pub(super) fn count_on_request(_: impl FnOnce(&mut OnRequestCounts)) {}

/// A hold the next on-request draw waits on, its tracks read and nothing
/// drawn, so a test can put a second ask beside it.
#[cfg(any(test, feature = "synthetic"))]
pub(super) static TILE_DRAW_HOLD: Mutex<Option<Hold>> = Mutex::new(None);

/// Hold the next tile drawn on request before it draws.
#[cfg(any(test, feature = "synthetic"))]
#[doc(hidden)]
pub fn hold_next_tile_draw() -> TilePassHold {
    let (reached_tx, reached_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel();
    *TILE_DRAW_HOLD.lock_recover() = Some((reached_tx, release_rx));
    TilePassHold {
        reached: reached_rx,
        release: release_tx,
    }
}
