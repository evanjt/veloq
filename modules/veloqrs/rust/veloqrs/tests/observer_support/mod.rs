//! A recording observer for integration tests.
//!
//! It keeps every announcement it hears as a name, with its arguments after a
//! colon, in arrival order. The in-crate double at `observer::recorder`
//! records the same names.

use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

use veloqrs::observer::EngineObserver;

/// How long `wait_for` lets a missing announcement hold the run up.
const WAIT_BOUND: Duration = Duration::from_secs(30);

pub struct Recorder {
    events: Mutex<Vec<String>>,
    heard: Condvar,
}

impl Recorder {
    pub fn new() -> Arc<Self> {
        Arc::new(Self {
            events: Mutex::new(Vec::new()),
            heard: Condvar::new(),
        })
    }

    /// Everything heard so far, in order.
    pub fn events(&self) -> Vec<String> {
        self.lock().clone()
    }

    /// How many announcements named exactly `name` have arrived.
    pub fn count(&self, name: &str) -> usize {
        self.lock().iter().filter(|event| *event == name).count()
    }

    /// Block until `count` announcements named `name` have arrived, and panic
    /// if they have not within the bound. An emit returns before the announce
    /// thread delivers it, so a caller returning says nothing about whether the
    /// announcement is queued yet.
    pub fn wait_for(&self, name: &str, count: usize) {
        let deadline = Instant::now() + WAIT_BOUND;
        let mut events = self.lock();
        while events.iter().filter(|event| *event == name).count() < count {
            let left = deadline.saturating_duration_since(Instant::now());
            assert!(
                !left.is_zero(),
                "{name} was announced {} times, expected {count}",
                events.iter().filter(|event| *event == name).count()
            );
            events = self
                .heard
                .wait_timeout(events, left)
                .unwrap_or_else(|e| e.into_inner())
                .0;
        }
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Vec<String>> {
        self.events.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn push(&self, event: String) {
        self.lock().push(event);
        self.heard.notify_all();
    }
}

impl EngineObserver for Recorder {
    fn sync_progress(&self) {
        self.push("sync_progress".into());
    }
    fn sync_settled(&self) {
        self.push("sync_settled".into());
    }
    fn activities_stored(&self) {
        self.push("activities_stored".into());
    }
    fn body_stored(&self, kind: String, activity_id: String) {
        self.push(format!("body_stored:{kind}:{activity_id}"));
    }
    fn time_streams_stored(&self, activity_ids: Vec<String>) {
        self.push(format!("time_streams_stored:{}", activity_ids.join(",")));
    }
    fn gps_track_stored(&self, activity_id: String) {
        self.push(format!("gps_track_stored:{activity_id}"));
    }
    fn gps_tracks_mutated(&self, activity_ids: Vec<String>) {
        self.push(format!("gps_tracks_mutated:{}", activity_ids.join(",")));
    }
    fn activities_removed(&self, activity_ids: Vec<String>, activity_gone: bool) {
        self.push(format!(
            "activities_removed:{}:{activity_gone}",
            activity_ids.join(",")
        ));
    }
    fn fit_parsed(&self, activity_id: String) {
        self.push(format!("fit_parsed:{activity_id}"));
    }
    fn detection_applied(&self) {
        self.push("detection_applied".into());
    }
    fn groups_changed(&self) {
        self.push("groups_changed".into());
    }
    fn tiles_generated(&self) {
        self.push("tiles_generated".into());
    }
    fn backfill_phase(&self, phase: String) {
        self.push(format!("backfill_phase:{phase}"));
    }
    fn stream_backfill_phase(&self, phase: String) {
        self.push(format!("stream_backfill_phase:{phase}"));
    }
    fn cutover_settled(&self) {
        self.push("cutover_settled".into());
    }
    fn preview_phase(&self, phase: String) {
        self.push(format!("preview_phase:{phase}"));
    }
    fn preview_finished(&self) {
        self.push("preview_finished".into());
    }
    fn recordings_changed(&self) {
        self.push("recordings_changed".into());
    }
    fn upload_permission_refused(&self) {
        self.push("upload_permission_refused".into());
    }
    fn request_budget_changed(&self) {
        self.push("request_budget_changed".into());
    }
    fn jobs_changed(&self) {
        self.push("jobs_changed".into());
    }
    fn remote_wrote(&self, kind: String) {
        self.push(format!("remote_wrote:{kind}"));
    }
    fn remote_connections_changed(&self) {
        self.push("remote_connections_changed".into());
    }
}
