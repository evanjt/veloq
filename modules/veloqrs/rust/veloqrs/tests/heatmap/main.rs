#[path = "../observer_support/mod.rs"]
#[allow(dead_code)]
mod observer_support;

use std::sync::{Mutex, MutexGuard};

static SERIAL: Mutex<()> = Mutex::new(());

fn serial_state() -> MutexGuard<'static, ()> {
    SERIAL.lock().unwrap_or_else(|error| error.into_inner())
}

mod tile_scheme_handler;
