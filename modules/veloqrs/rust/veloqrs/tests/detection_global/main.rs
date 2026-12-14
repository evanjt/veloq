#[path = "../fixture_support/mod.rs"]
#[allow(dead_code)]
mod fixture_support;

#[path = "../observer_support/mod.rs"]
#[allow(dead_code)]
mod observer_support;

use std::sync::{Mutex, MutexGuard};

static SERIAL: Mutex<()> = Mutex::new(());

/// Every test starts signed out: a credential left standing narrows the
/// detection pool to tracks with elevation, so the next test's seed would
/// detect over nothing. A test that needs a session stands one up itself.
fn serial_state() -> MutexGuard<'static, ()> {
    let guard = SERIAL.lock().unwrap_or_else(|error| error.into_inner());
    veloqrs::net::sync::clear_credentials_from_native();
    guard
}

mod detection_applied_event;

mod detection_disabled;

mod detection_seconds_wired;

mod detection_suspension;

mod cutover;

mod cutover_retired_from_v12;

mod cutover_staged_from_v12;

mod detection_last_run;
