#[path = "../fixture_support/mod.rs"]
#[allow(dead_code)]
mod fixture_support;

use std::sync::{Mutex, MutexGuard};

static SERIAL: Mutex<()> = Mutex::new(());

fn serial_state() -> MutexGuard<'static, ()> {
    SERIAL.lock().unwrap_or_else(|error| error.into_inner())
}

/// Shortens the wait an engine open spends on a lock held for the whole open,
/// and puts the production wait back when the test ends.
struct ShortOpenWait(std::time::Duration);

impl ShortOpenWait {
    fn new() -> Self {
        Self(veloqrs::persistence::set_open_busy_timeout(
            std::time::Duration::from_millis(50),
        ))
    }
}

impl Drop for ShortOpenWait {
    fn drop(&mut self) {
        veloqrs::persistence::set_open_busy_timeout(self.0);
    }
}

#[path = "../migration_support/mod.rs"]
mod migration_support;

mod activity_census_coverage;

mod activity_distance_from_metrics;

mod activity_intervals_id;

mod activity_metrics_heatmap;

mod activity_origin_queues;

mod activity_range_coverage;

mod activity_window_coverage;

mod backup_off_the_lock;

mod clear_wipes_every_table;

mod corrupt_pool;

mod derived_data_clear;

mod journal_mode;

mod orphan_supersession_repair;

mod recording_athlete_stamp;

mod recording_kind_column;

mod recording_upload_recovery;

mod strength_sessions;

mod settings_batch_write;

mod settings_write_skip;

mod sync_activity_census;

mod clear_runs_off_the_calling_thread;

mod engine_init_failover;

mod engine_init_outcome;

mod engine_poison_reload;

mod engine_write_off_async_workers;

mod missing_time_streams_off_the_lock;

mod read_pool_does_not_wait_on_the_writer;

mod reference_activity_guard;
