#[path = "../fixture_support/mod.rs"]
#[allow(dead_code)]
mod fixture_support;

use std::sync::{Mutex, MutexGuard};

static SERIAL: Mutex<()> = Mutex::new(());

/// Every test starts signed out: a credential left standing narrows the
/// detection pool to tracks with elevation, so the next test's seed would
/// detect over nothing. A test that needs a session stands one up itself.
/// A response an earlier test received is no proof for this one either: it
/// would count every failed ask against a track as the track's own.
fn serial_state() -> MutexGuard<'static, ()> {
    let guard = SERIAL.lock().unwrap_or_else(|error| error.into_inner());
    veloqrs::net::sync::clear_credentials_from_native();
    veloqrs::net::sync::route_session_to(None);
    veloqrs::net::connectivity::forget_link_proof();
    guard
}

#[path = "../lifecycle_support/mod.rs"]
mod lifecycle_support;

mod detection_final_cache;

mod detection_fixed_point;

mod detection_narrowed_pool;

mod detection_pool_invariance;

mod detection_settles;

mod detection_parallel_routes;

mod detection_determinism;

mod ffi_add_conditions;

mod conditioning_driver;

mod elevation_backfill;
