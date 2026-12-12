#[path = "../fixture_support/mod.rs"]
#[allow(dead_code)]
mod fixture_support;

use std::sync::{Mutex, MutexGuard};

static SERIAL: Mutex<()> = Mutex::new(());

fn serial_state() -> MutexGuard<'static, ()> {
    SERIAL.lock().unwrap_or_else(|error| error.into_inner())
}

mod heatmap_idempotent;

mod heatmap_parity;

mod heatmap_tile_on_request;

mod heatmap_tile_set;

mod heatmap_work_is_cancellable;

mod tile_pass_slot;
