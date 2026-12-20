//! The one path from a Rust background thread to the JavaScript listener map.
//!
//! Every on-demand fetch settles on a Rust thread. `engine.subscribe` is a
//! TypeScript-only map, so without this the hook that asked for the result has
//! no way to hear about it and re-reads on a timer until it lands.
//!
//! The binding blocks the calling thread until JavaScript returns, so an
//! emitter that called the observer itself would park a tokio worker for as
//! long as the JavaScript thread happened to be busy. One delivery thread owns
//! the boundary instead: an emitter pushes an `Announcement` and returns, and
//! whatever piles up while a delivery is parked is coalesced before the next
//! one. A call still has to be made after the write is committed and the engine
//! lock released, since the reader it wakes reads through that lock.

use crate::poison::{Recover, RecoverRw};
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::sync::LazyLock;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex, RwLock};
use std::time::{Duration, Instant};

/// What Rust tells TypeScript when work finishes off the JavaScript thread.
///
/// One method per event, each naming what landed rather than which query to
/// refetch, so the routing stays on the TypeScript side.
#[uniffi::export(with_foreign)]
pub trait EngineObserver: Send + Sync {
    /// A sync step completed, or a GPS pass, a detection run or a heatmap
    /// pass started, which the status carries beside the sync. Carries no
    /// payload: the reader takes a status snapshot.
    fn sync_progress(&self);
    /// A sync reached a terminal state, successful or not.
    fn sync_settled(&self);
    /// Activity rows landed in SQLite part way through a sync. The head
    /// window fires this seconds into a first launch, where the settle is
    /// still the whole profile slice, the rest of the library, the curves and
    /// every owed interval body away.
    fn activities_stored(&self);
    /// An on-demand body landed in SQLite under `kind` for `activity_id`.
    fn body_stored(&self, kind: String, activity_id: String);
    /// Time streams landed for these activities.
    fn time_streams_stored(&self, activity_ids: Vec<String>);
    /// A GPS track landed for this activity.
    fn gps_track_stored(&self, activity_id: String);
    /// These activities were re-stored with a different track from the one
    /// already held. Everything drawn from a track, the preview line included,
    /// is stale for exactly these ids and for no others.
    fn gps_tracks_mutated(&self, activity_ids: Vec<String>);
    /// A FIT file finished parsing for this activity.
    fn fit_parsed(&self, activity_id: String);
    /// A section detection run was applied to the catalogue.
    fn detection_applied(&self);
    /// A background regroup was swapped in, so the route groups, the route
    /// indicators and everything read through them differ from what a reader
    /// fetched before. Carries no payload, the reader fetches again.
    fn groups_changed(&self);
    /// A heatmap tile pass finished.
    fn tiles_generated(&self);
    /// The elevation backfill entered `phase`.
    fn backfill_phase(&self, phase: String);
    /// The sensor series download entered `phase`. It is its own event so a
    /// listener for the elevation pass is never woken by this one.
    fn stream_backfill_phase(&self, phase: String);
    /// The section cutover committed.
    fn cutover_settled(&self);
    /// A preview detection run entered `phase`. Four per run, so the screen
    /// reads progress on a transition instead of on a timer.
    fn preview_phase(&self, phase: String);
    /// A preview detection run finished.
    fn preview_finished(&self);
    /// A recording's upload moved, or the library of recordings otherwise
    /// changed under the engine. Carries no payload, the reader lists again.
    fn recordings_changed(&self);
    /// intervals.icu refused an upload for want of write permission, so every
    /// other ride would meet the same refusal until the athlete grants it.
    fn upload_permission_refused(&self);
    /// The day's request count the governor keeps moved, for any intent. Carries
    /// no payload: the reader takes a budget snapshot. The governor announces at
    /// most once a second, and the last change in a burst always goes out.
    fn request_budget_changed(&self);
    /// A linked browser changed something the phone shows. `kind` names the
    /// fact that moved, the channel a screen re-reads: `sections`, `groups`,
    /// `activities` or `settings`.
    fn remote_wrote(&self, kind: String);
    /// A linked device's connection came up or ended. Carries no payload: the
    /// reader reads the linked devices again.
    fn remote_connections_changed(&self);
}

/// One queued event, ready to hand to the observer.
///
/// The queue has to be able to tell two announcements apart to collapse the
/// repeats, and a closure is neither comparable nor nameable, so what an
/// emitter pushes is a value rather than the call itself.
#[derive(Clone, PartialEq, Eq, Debug)]
pub(crate) enum Announcement {
    SyncProgress,
    SyncSettled,
    ActivitiesStored,
    BodyStored { kind: String, activity_id: String },
    TimeStreamsStored(Vec<String>),
    GpsTrackStored(String),
    GpsTracksMutated(Vec<String>),
    FitParsed(String),
    DetectionApplied,
    GroupsChanged,
    TilesGenerated,
    BackfillPhase(String),
    StreamBackfillPhase(String),
    CutoverSettled,
    PreviewPhase(String),
    PreviewFinished,
    RecordingsChanged,
    UploadPermissionRefused,
    RequestBudgetChanged,
    RemoteWrote(String),
    RemoteConnectionsChanged,
}

impl Announcement {
    fn deliver(&self, observer: &dyn EngineObserver) {
        match self {
            Self::SyncProgress => observer.sync_progress(),
            Self::SyncSettled => observer.sync_settled(),
            Self::ActivitiesStored => observer.activities_stored(),
            Self::BodyStored { kind, activity_id } => {
                observer.body_stored(kind.clone(), activity_id.clone());
            }
            Self::TimeStreamsStored(ids) => observer.time_streams_stored(ids.clone()),
            Self::GpsTrackStored(id) => observer.gps_track_stored(id.clone()),
            Self::GpsTracksMutated(ids) => observer.gps_tracks_mutated(ids.clone()),
            Self::FitParsed(id) => observer.fit_parsed(id.clone()),
            Self::DetectionApplied => observer.detection_applied(),
            Self::GroupsChanged => observer.groups_changed(),
            Self::TilesGenerated => observer.tiles_generated(),
            Self::BackfillPhase(phase) => observer.backfill_phase(phase.clone()),
            Self::StreamBackfillPhase(phase) => observer.stream_backfill_phase(phase.clone()),
            Self::CutoverSettled => observer.cutover_settled(),
            Self::PreviewPhase(phase) => observer.preview_phase(phase.clone()),
            Self::PreviewFinished => observer.preview_finished(),
            Self::RecordingsChanged => observer.recordings_changed(),
            Self::UploadPermissionRefused => observer.upload_permission_refused(),
            Self::RequestBudgetChanged => observer.request_budget_changed(),
            Self::RemoteWrote(kind) => observer.remote_wrote(kind.clone()),
            Self::RemoteConnectionsChanged => observer.remote_connections_changed(),
        }
    }
}

impl Announcement {
    fn channel(&self) -> &'static str {
        match self {
            Self::SyncProgress => "sync_progress",
            Self::SyncSettled => "sync_settled",
            Self::ActivitiesStored => "activities_stored",
            Self::BodyStored { .. } => "body_stored",
            Self::TimeStreamsStored(_) => "time_streams_stored",
            Self::GpsTrackStored(_) => "gps_track_stored",
            Self::GpsTracksMutated(_) => "gps_tracks_mutated",
            Self::FitParsed(_) => "fit_parsed",
            Self::DetectionApplied => "detection_applied",
            Self::GroupsChanged => "groups_changed",
            Self::TilesGenerated => "tiles_generated",
            Self::BackfillPhase(_) => "backfill_phase",
            Self::StreamBackfillPhase(_) => "stream_backfill_phase",
            Self::CutoverSettled => "cutover_settled",
            Self::PreviewPhase(_) => "preview_phase",
            Self::PreviewFinished => "preview_finished",
            Self::RecordingsChanged => "recordings_changed",
            Self::UploadPermissionRefused => "upload_permission_refused",
            Self::RequestBudgetChanged => "request_budget_changed",
            Self::RemoteWrote(_) => "remote_wrote",
            Self::RemoteConnectionsChanged => "remote_connections_changed",
        }
    }
}

/// Set once an announcement has found no observer, cleared on every registration
/// change so a later withdrawal is logged again.
static UNOBSERVED_LOGGED: AtomicBool = AtomicBool::new(false);

/// True the first time it is called after a registration change. Release
/// builds drop console output, so this is the one line a handset keeps.
fn first_unobserved() -> bool {
    !UNOBSERVED_LOGGED.swap(true, Ordering::Relaxed)
}

static OBSERVER: LazyLock<RwLock<Option<Arc<dyn EngineObserver>>>> =
    LazyLock::new(|| RwLock::new(None));

/// The JavaScript runtime the registration belongs to, moved on when that
/// runtime is torn down. Written only under the `OBSERVER` write lock, so a
/// push reads it consistently with the handle it clones.
static RUNTIME: AtomicU64 = AtomicU64::new(0);

/// An announcement and the observer that was registered when it was pushed.
///
/// Delivery goes to that handle, so replacing or clearing the registration
/// never has to wait for the queue: what was announced under one observer still
/// reaches it, and nothing reaches its replacement.
struct Queued {
    observer: Arc<dyn EngineObserver>,
    announcement: Announcement,
    runtime: u64,
}

impl Queued {
    /// False once the runtime that registered the handle has been torn down.
    fn is_live(&self) -> bool {
        self.runtime == RUNTIME.load(Ordering::SeqCst)
    }

    /// Let go of the handle. One from a torn-down runtime is leaked rather
    /// than dropped, because dropping a foreign handle is a call through the
    /// binding, and the slots it calls through belong to whichever runtime is
    /// installed by then.
    fn release(self) {
        if !self.is_live() {
            std::mem::forget(self.observer);
        }
    }
}

impl PartialEq for Queued {
    fn eq(&self, other: &Self) -> bool {
        Arc::ptr_eq(&self.observer, &other.observer)
            && self.announcement == other.announcement
            && self.runtime == other.runtime
    }
}

/// What is queued, and whether the delivery thread is inside a call.
///
/// `delivering` is what makes a flush honest. An empty queue alone does not
/// mean the foreign side has been told: the thread takes the whole batch before
/// it delivers any of it, so between those two the queue is empty and the
/// observer has heard nothing.
#[derive(Default)]
struct Pending {
    queued: Vec<Queued>,
    delivering: bool,
    /// Which delivery thread is current. A thread whose own generation is
    /// behind this was abandoned inside a call that never returned, and owes
    /// the queue nothing.
    generation: u64,
}

/// The queue and the signal, with the delivery thread started on first use.
struct Announcer {
    pending: Mutex<Pending>,
    changed: Condvar,
}

static ANNOUNCER: LazyLock<Arc<Announcer>> = LazyLock::new(|| {
    let announcer = Arc::new(Announcer {
        pending: Mutex::new(Pending::default()),
        changed: Condvar::new(),
    });
    announcer.spawn(0);
    announcer
});

/// Delivery threads left parked inside a call that never returned.
static ABANDONED_ANNOUNCERS: AtomicU32 = AtomicU32::new(0);

/// How many delivery threads this process has given up on because a teardown
/// found them inside a call into a runtime that was going away.
#[cfg(test)]
pub fn abandoned_announce_threads() -> u32 {
    ABANDONED_ANNOUNCERS.load(Ordering::Relaxed)
}

impl Announcer {
    fn spawn(self: &Arc<Self>, generation: u64) {
        let thread = Arc::clone(self);
        std::thread::Builder::new()
            .name("veloq-announce".into())
            .spawn(move || thread.run(generation))
            .expect("the announce thread is the only path to the foreign observer");
    }

    /// Replace a delivery thread that is inside a call, if there is one.
    ///
    /// React Native drops a task queued on a runtime it is tearing down, and
    /// the binding's blocking post waits on a promise that task would set, so
    /// the call never returns. The thread cannot be woken or cancelled: its
    /// stack holds what the dropped task points at. It is left where it is and
    /// a new thread takes the queue. The new thread is spawned under the lock,
    /// so an announcement pushed meanwhile waits for it rather than being lost.
    fn replace_if_delivering(self: &Arc<Self>) {
        let mut pending = self.pending.lock_recover();
        if !pending.delivering {
            return;
        }
        pending.generation += 1;
        pending.delivering = false;
        let abandoned = ABANDONED_ANNOUNCERS.fetch_add(1, Ordering::Relaxed) + 1;
        log::error!(
            "veloqrs: [observer] a runtime was torn down inside an announcement; the delivery thread is abandoned and replaced, {abandoned} so far this process"
        );
        self.spawn(pending.generation);
        drop(pending);
        self.changed.notify_all();
    }

    fn push(&self, queued: Queued) {
        self.pending.lock_recover().queued.push(queued);
        self.changed.notify_all();
    }

    /// Take the batch, deliver it, signal, repeat. Returns only when a
    /// teardown has replaced this thread, after the call it was parked in.
    fn run(&self, generation: u64) {
        loop {
            let batch = {
                let mut pending = self.pending.lock_recover();
                while pending.queued.is_empty() {
                    pending = self
                        .changed
                        .wait(pending)
                        .unwrap_or_else(|e| e.into_inner());
                }
                pending.delivering = true;
                coalesce(std::mem::take(&mut pending.queued))
            };

            for queued in batch {
                if queued.is_live() {
                    deliver(&queued);
                }
                queued.release();
            }

            let mut pending = self.pending.lock_recover();
            if pending.generation != generation {
                return;
            }
            pending.delivering = false;
            drop(pending);
            self.changed.notify_all();
        }
    }

    /// Block until the queue is empty and nothing is mid-delivery.
    ///
    /// The deadline is there because a flush that cannot finish must not be the
    /// thing that hangs a test run or an engine teardown. Nothing is expected to
    /// reach it: delivery is wrapped in `catch_unwind`, so the thread outlives a
    /// foreign side that panics on every call.
    fn drain(&self) {
        let deadline = Instant::now() + Duration::from_secs(10);
        let mut pending = self.pending.lock_recover();
        while !pending.queued.is_empty() || pending.delivering {
            let left = deadline.saturating_duration_since(Instant::now());
            if left.is_zero() {
                log::error!(
                    "veloqrs: [observer] the announce queue did not drain in ten seconds, {} queued",
                    pending.queued.len()
                );
                return;
            }
            pending = self
                .changed
                .wait_timeout(pending, left)
                .unwrap_or_else(|e| e.into_inner())
                .0;
        }
    }
}

/// Drop the repeats, keeping the first of each and the order they arrived in.
///
/// The batch is whatever piled up while the previous delivery was parked on the
/// JavaScript thread, which is exactly the window the repeats come from: a
/// payload-free `sync_progress` per stored activity says the same thing as one.
/// Two announcements that differ in any field are two facts, so only an exact
/// match collapses.
fn coalesce(batch: Vec<Queued>) -> Vec<Queued> {
    let mut kept: Vec<Queued> = Vec::with_capacity(batch.len());
    for announcement in batch {
        if !kept.contains(&announcement) {
            kept.push(announcement);
        }
    }
    kept
}

/// Register the observer, replacing any previous one. `None` clears it.
///
/// One registration per process: the engine is a singleton and so is the
/// JavaScript side that owns the listener map.
///
/// This never waits on a delivery. The delivery thread may be parked on the
/// JavaScript thread, which is usually the thread calling here, so waiting for
/// the queue would hold both. An announcement pushed while one observer was
/// installed carries that observer and still reaches it, never its replacement.
pub fn set_observer(observer: Option<Arc<dyn EngineObserver>>) {
    *OBSERVER.write_recover() = observer;
    UNOBSERVED_LOGGED.store(false, Ordering::Relaxed);
}

/// The JavaScript runtime that registered the observer is being torn down.
/// Each platform's native module calls this from its `invalidate`.
///
/// A reload frees the runtime without running `clearObserver`, and the next
/// runtime installs its own vtable over the same slots and numbers its handles
/// from one again. A handle from the old runtime is then a stale number in the
/// new one: releasing it removes the new observer's entry, and a call through
/// it is read as a Rust pointer and cloned, which is a segfault.
///
/// So the registration is dropped without releasing it, and every queued
/// announcement under it is skipped on the announce thread. This never waits
/// on a delivery: the runtime's thread has already stopped, so a call parked
/// on it may never return.
#[unsafe(no_mangle)]
pub extern "C" fn veloq_runtime_torn_down() {
    crate::ffi_refuse_on_panic("runtime teardown", (), || {
        let mut observer = OBSERVER.write_recover();
        RUNTIME.fetch_add(1, Ordering::SeqCst);
        if let Some(observer) = observer.take() {
            std::mem::forget(observer);
        }
        UNOBSERVED_LOGGED.store(false, Ordering::Relaxed);
        drop(observer);
        ANNOUNCER.replace_if_delivering();
    })
}

/// Announcements that came back as a panic from the foreign side.
static OBSERVER_PANICS: AtomicU32 = AtomicU32::new(0);

/// How many announcements the foreign side has panicked out of, this process.
///
/// The device log is otherwise the only record, and it says nothing about
/// which announcement or how many the caller lost.
#[cfg(test)]
pub fn observer_panics() -> u32 {
    OBSERVER_PANICS.load(Ordering::Relaxed)
}

/// Whether an observer is registered to hear an announcement made now.
pub(crate) fn is_registered() -> bool {
    OBSERVER.read_recover().is_some()
}

/// Queue an announcement and return. The delivery happens on the announce
/// thread, so the caller never waits on the JavaScript thread.
pub(crate) fn notify(announcement: Announcement) {
    let registered = {
        let observer = OBSERVER.read_recover();
        observer
            .as_ref()
            .map(|observer| (Arc::clone(observer), RUNTIME.load(Ordering::SeqCst)))
    };
    if let Some((observer, runtime)) = registered {
        ANNOUNCER.push(Queued {
            observer,
            announcement,
            runtime,
        });
    } else if first_unobserved() {
        log::warn!(
            "veloqrs: [observer] {} announced with no observer registered; the screen is not hearing the engine until one is set",
            announcement.channel()
        );
    }
}

/// Block until every queued announcement has been delivered.
///
/// A test that emits and then reads what the observer was told needs this: the
/// emit returns before the delivery, which is the whole point of the queue.
/// Nothing in the crate's own paths waits on a delivery.
pub fn flush() {
    ANNOUNCER.drain();
}

/// Hand one announcement to the observer it was pushed under.
///
/// The handle was cloned out at push, so a call into JavaScript never holds the
/// registry.
///
/// The call is caught. uniffi's dispatch panics with "Foreign pointer not set"
/// when the vtable slot behind a registered observer was never installed, and
/// twenty of those were pulled off a device in one log. The crate is
/// `panic = unwind` and the panic hook logs rather than aborting, so before the
/// announce thread existed each one unwound the background thread that
/// announced, past whatever that thread had left to do: a released flag, a slot
/// to give back, a result to store. Announcing is not work, it is a notification
/// about work already committed, so it must not be able to fail the work, and it
/// must not be able to take the announce thread with it either.
/// `AssertUnwindSafe` because the only state across the boundary is the foreign
/// handle, which is not ours to hold invariants for, and the registry lock is
/// already released.
fn deliver(queued: &Queued) {
    if catch_unwind(AssertUnwindSafe(|| {
        queued.announcement.deliver(queued.observer.as_ref());
    }))
    .is_err()
    {
        let total = OBSERVER_PANICS.fetch_add(1, Ordering::Relaxed) + 1;
        log::error!(
            "veloqrs: [observer] the foreign side panicked on an announcement, {total} so far this process; the event is lost and the caller carries on"
        );
    }
}

/// Records what it was told, in order. Shared by every test that needs to see
/// an emit site fire.
#[cfg(test)]
pub(crate) mod recorder {
    use super::EngineObserver;
    use crate::persistence::PERSISTENT_ENGINE;
    use crate::poison::Recover;
    use std::sync::{Arc, Condvar, Mutex, MutexGuard};
    use std::time::{Duration, Instant};

    /// How long `wait_for` lets a missing announcement hold the run up.
    const WAIT_BOUND: Duration = Duration::from_secs(30);

    /// How long a track read at an announcement waits for the engine lock.
    /// Three orders of magnitude over the milliseconds a neighbour's hold
    /// takes, and a lock the announcing thread still holds never clears
    /// however long this is.
    const TRACK_READ_CEILING: Duration = Duration::from_secs(2);

    /// One `gps_track_stored` announcement as the engine stood inside it: the
    /// activity, whether the write lock was free for the announcing thread to
    /// take, and how many points the track held.
    pub(crate) type TrackRead = (String, bool, usize);

    pub(crate) struct Recorder {
        events: Mutex<Vec<String>>,
        heard: Condvar,
        track_reads: Option<Mutex<Vec<TrackRead>>>,
    }

    impl Recorder {
        pub(crate) fn new() -> Arc<Self> {
            Arc::new(Self {
                events: Mutex::new(Vec::new()),
                heard: Condvar::new(),
                track_reads: None,
            })
        }

        /// As `new`, and also reads the engine inside each `gps_track_stored`
        /// announcement, for the tests that assert what the engine held at
        /// that point. Opt-in: a read under a lock the announcing thread
        /// holds waits the full ceiling, so the other tests do not take it.
        pub(crate) fn reading_tracks() -> Arc<Self> {
            Arc::new(Self {
                events: Mutex::new(Vec::new()),
                heard: Condvar::new(),
                track_reads: Some(Mutex::new(Vec::new())),
            })
        }

        /// The track reads taken at each `gps_track_stored` announcement so
        /// far, once the announcements queued so far have been delivered.
        /// Panics unless the recorder was made by `reading_tracks`.
        pub(crate) fn track_reads(&self) -> Vec<TrackRead> {
            super::flush();
            self.track_reads
                .as_ref()
                .expect("track_reads needs a recorder made by reading_tracks")
                .lock_recover()
                .clone()
        }

        /// What it has heard once every announcement queued so far has been
        /// delivered.
        ///
        /// An emit returns before the announce thread delivers it, so a read
        /// that did not drain first would race that thread: under a loaded
        /// run it sees nothing, and a read that expects nothing passes whether
        /// or not something was announced.
        pub(crate) fn events(&self) -> Vec<String> {
            super::flush();
            self.lock().clone()
        }

        /// How many announcements named exactly `name` have arrived once every
        /// announcement queued so far has been delivered.
        pub(crate) fn count(&self, name: &str) -> usize {
            super::flush();
            self.lock().iter().filter(|event| *event == name).count()
        }

        /// Block until `count` announcements named `name` have arrived, and
        /// panic if they have not within the bound. The wait is on the
        /// delivery itself, so it does not need the queue drained first.
        pub(crate) fn wait_for(&self, name: &str, count: usize) {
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

        fn lock(&self) -> MutexGuard<'_, Vec<String>> {
            self.events.lock_recover()
        }

        fn push(&self, event: &str) {
            self.lock().push(event.to_string());
            self.heard.notify_all();
        }
    }

    /// The track's point count, read once the engine lock is free for this
    /// thread to take, and whether it was free.
    ///
    /// A `Mutex` is not reentrant, so a lock this thread still holds is never
    /// free, and no amount of retrying finds it so. A neighbour's hold is
    /// milliseconds and frees on its own. Retrying up to the ceiling tells the
    /// two apart by waiting, not by timing, and reports a lock still busy at
    /// the ceiling as busy rather than hanging.
    fn read_track_once_free(activity_id: &str) -> (bool, usize) {
        let until = Instant::now() + TRACK_READ_CEILING;
        loop {
            if let Ok(mut guard) = PERSISTENT_ENGINE.try_lock() {
                let points = guard
                    .as_mut()
                    .and_then(|engine| engine.get_gps_track(activity_id))
                    .map(|track| track.len())
                    .unwrap_or(0);
                return (true, points);
            }
            if Instant::now() >= until {
                return (false, 0);
            }
            std::thread::sleep(Duration::from_millis(2));
        }
    }

    impl EngineObserver for Recorder {
        fn sync_progress(&self) {
            self.push("sync_progress");
        }
        fn sync_settled(&self) {
            self.push("sync_settled");
        }
        fn activities_stored(&self) {
            self.push("activities_stored");
        }
        fn body_stored(&self, kind: String, activity_id: String) {
            self.push(&format!("body_stored:{kind}:{activity_id}"));
        }
        fn time_streams_stored(&self, activity_ids: Vec<String>) {
            self.push(&format!("time_streams_stored:{}", activity_ids.join(",")));
        }
        fn gps_track_stored(&self, activity_id: String) {
            if let Some(reads) = &self.track_reads {
                let (free, points) = read_track_once_free(&activity_id);
                reads
                    .lock_recover()
                    .push((activity_id.clone(), free, points));
            }
            self.push(&format!("gps_track_stored:{activity_id}"));
        }
        fn gps_tracks_mutated(&self, activity_ids: Vec<String>) {
            self.push(&format!("gps_tracks_mutated:{}", activity_ids.join(",")));
        }
        fn fit_parsed(&self, activity_id: String) {
            self.push(&format!("fit_parsed:{activity_id}"));
        }
        fn detection_applied(&self) {
            self.push("detection_applied");
        }
        fn groups_changed(&self) {
            self.push("groups_changed");
        }
        fn tiles_generated(&self) {
            self.push("tiles_generated");
        }
        fn backfill_phase(&self, phase: String) {
            self.push(&format!("backfill_phase:{phase}"));
        }
        fn stream_backfill_phase(&self, phase: String) {
            self.push(&format!("stream_backfill_phase:{phase}"));
        }
        fn cutover_settled(&self) {
            self.push("cutover_settled");
        }
        fn preview_phase(&self, phase: String) {
            self.push(&format!("preview_phase:{phase}"));
        }
        fn preview_finished(&self) {
            self.push("preview_finished");
        }
        fn recordings_changed(&self) {
            self.push("recordings_changed");
        }
        fn upload_permission_refused(&self) {
            self.push("upload_permission_refused");
        }
        fn request_budget_changed(&self) {
            self.push("request_budget_changed");
        }
        fn remote_wrote(&self, kind: String) {
            self.push(&format!("remote_wrote:{kind}"));
        }
        fn remote_connections_changed(&self) {
            self.push("remote_connections_changed");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::recorder::Recorder;
    use super::*;
    use crate::poison::Recover;
    use crate::test_globals::serial_global_state;

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_unobserved_announcement_is_logged_once_until_the_registration_changes() {
        let _guard = serial_global_state();
        set_observer(None);
        assert!(first_unobserved());
        assert!(!first_unobserved());
        set_observer(None);
        assert!(first_unobserved());
        set_observer(Some(Recorder::new()));
        notify(Announcement::SyncSettled);
        flush();
        assert!(
            first_unobserved(),
            "a delivered announcement must not consume the flag"
        );
        set_observer(None);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_registry_delivers_to_one_observer_at_a_time() {
        let _guard = serial_global_state();
        set_observer(None);
        notify(Announcement::SyncSettled);

        let first = Recorder::new();
        set_observer(Some(first.clone()));
        notify(Announcement::SyncProgress);
        notify(Announcement::BodyStored {
            kind: "power_curve".into(),
            activity_id: "a1".into(),
        });
        flush();
        assert_eq!(
            first.events(),
            vec!["sync_progress", "body_stored:power_curve:a1"]
        );

        let second = Recorder::new();
        set_observer(Some(second.clone()));
        notify(Announcement::SyncSettled);
        flush();
        assert_eq!(second.events(), vec!["sync_settled"]);
        assert_eq!(
            first.events(),
            vec!["sync_progress", "body_stored:power_curve:a1"],
            "the replaced observer hears nothing more"
        );

        set_observer(None);
        notify(Announcement::SyncSettled);
        flush();
        assert_eq!(second.events(), vec!["sync_settled"]);
    }

    /// Scenario: the JavaScript thread is mid-render and a store loop announces
    /// once per activity. The binding parks the calling thread until JavaScript
    /// returns, so before the announce thread every announcement in that window
    /// held a tokio worker for as long as the render took, and a 490-activity
    /// loop paid it once per activity.
    ///
    /// Expected behaviour: the emitter hands the announcement over and returns,
    /// and the repeats that pile up behind one slow delivery arrive as one.
    mod the_announce_thread_owns_the_boundary {
        use super::*;
        use crate::poison::Recover;
        use std::sync::mpsc::{Receiver, Sender, channel};
        use std::time::Duration;

        /// Records what it was told and what the test noted, in one order, and
        /// parks inside a settle so the queue behind it is real.
        ///
        /// The park is a gate rather than a sleep because the collapse is a
        /// property of one batch: a sleep leaves the test racing the delivery
        /// thread for whether the pushes land in the batch it already took or
        /// the next one, and it loses that race under a loaded suite.
        struct Slow {
            events: Mutex<Vec<String>>,
            entered: Mutex<Option<Sender<()>>>,
            release: Mutex<Option<Receiver<()>>>,
        }

        impl Slow {
            /// A `Slow` that reports entering a settle and waits to be let go.
            fn gated() -> (Self, Receiver<()>, Sender<()>) {
                let (entered, was_entered) = channel();
                let (release, released) = channel();
                (
                    Self {
                        events: Mutex::new(Vec::new()),
                        entered: Mutex::new(Some(entered)),
                        release: Mutex::new(Some(released)),
                    },
                    was_entered,
                    release,
                )
            }

            fn note(&self, event: &str) {
                self.events.lock_recover().push(event.to_string());
            }

            fn events(&self) -> Vec<String> {
                self.events.lock_recover().clone()
            }
        }

        impl EngineObserver for Slow {
            fn remote_wrote(&self, _kind: String) {}
            fn remote_connections_changed(&self) {}
            fn sync_progress(&self) {
                self.note("sync_progress");
            }
            fn activities_stored(&self) {
                self.note("activities_stored");
            }
            fn sync_settled(&self) {
                if let Some(entered) = self.entered.lock_recover().as_ref() {
                    let _ = entered.send(());
                }
                if let Some(released) = self.release.lock_recover().as_ref() {
                    let _ = released.recv_timeout(Duration::from_secs(5));
                }
                self.note("sync_settled");
            }
            fn body_stored(&self, _: String, _: String) {}
            fn time_streams_stored(&self, _: Vec<String>) {}
            fn gps_track_stored(&self, _: String) {}
            fn gps_tracks_mutated(&self, _: Vec<String>) {}
            fn fit_parsed(&self, _: String) {}
            fn detection_applied(&self) {}
            fn groups_changed(&self) {}
            fn tiles_generated(&self) {}
            fn backfill_phase(&self, _: String) {}
            fn stream_backfill_phase(&self, _: String) {}
            fn cutover_settled(&self) {}
            fn preview_phase(&self, _: String) {}
            fn preview_finished(&self) {}
            fn recordings_changed(&self) {}
            fn upload_permission_refused(&self) {}
            fn request_budget_changed(&self) {}
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn an_emitter_returns_before_the_callback_runs() {
            let _guard = serial_global_state();
            let (gated, was_entered, release) = Slow::gated();
            let slow = Arc::new(gated);
            set_observer(Some(slow.clone()));

            notify(Announcement::SyncSettled);
            slow.note("the emitter returned");
            was_entered
                .recv_timeout(Duration::from_secs(5))
                .expect("the announcement never reached the observer");
            let _ = release.send(());
            flush();
            set_observer(None);

            assert_eq!(
                slow.events(),
                vec!["the emitter returned", "sync_settled"],
                "the emitter waited on the foreign side"
            );
        }

        /// Scenario: a delivery is parked until the JavaScript thread returns,
        /// and the JavaScript thread then clears and re-registers the observer.
        ///
        /// Expected behaviour: both calls return while the delivery is still
        /// parked, so the thread that must release it is not the one waiting.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn replacing_the_observer_does_not_wait_for_a_parked_delivery() {
            let _guard = serial_global_state();
            let (gated, was_entered, release) = Slow::gated();
            let slow = Arc::new(gated);
            set_observer(Some(slow.clone()));

            notify(Announcement::SyncSettled);
            was_entered
                .recv_timeout(Duration::from_secs(5))
                .expect("the announcement never reached the observer");

            let (returned, was_returned) = channel();
            let caller = std::thread::spawn(move || {
                set_observer(None);
                set_observer(Some(Recorder::new()));
                let _ = returned.send(());
            });
            let result = was_returned.recv_timeout(Duration::from_secs(2));
            let _ = release.send(());
            caller.join().unwrap();
            flush();
            set_observer(None);

            assert!(
                result.is_ok(),
                "set_observer waited on a delivery parked behind its own caller"
            );
        }

        /// What was announced under one observer reaches it and not its
        /// replacement, even though the swap no longer waits for the queue.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_queued_announcement_reaches_the_observer_it_was_pushed_under() {
            let _guard = serial_global_state();
            let (gated, was_entered, release) = Slow::gated();
            let slow = Arc::new(gated);
            set_observer(Some(slow.clone()));

            notify(Announcement::SyncSettled);
            was_entered
                .recv_timeout(Duration::from_secs(5))
                .expect("the announcement never reached the observer");
            notify(Announcement::ActivitiesStored);
            let replacement = Recorder::new();
            set_observer(Some(replacement.clone()));
            let _ = release.send(());
            flush();
            set_observer(None);

            assert_eq!(slow.events(), vec!["sync_settled", "activities_stored"]);
            assert!(replacement.events().is_empty());
        }

        /// Scenario: a reload tears down the JavaScript runtime while one
        /// delivery is parked inside it and two more are queued behind it. The
        /// runtime's thread has stopped, so the parked call may never return,
        /// and the next runtime installs its own vtable over the same slots.
        ///
        /// Expected behaviour: the teardown returns without waiting, nothing
        /// queued reaches the old observer, its handle is never released into
        /// whichever runtime is installed by then, and the next registration
        /// hears what follows.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_torn_down_runtime_is_never_called_again() {
            let _guard = serial_global_state();
            let (gated, was_entered, release) = Slow::gated();
            let slow = Arc::new(gated);
            let old = Arc::downgrade(&slow);
            set_observer(Some(slow.clone()));

            notify(Announcement::SyncSettled);
            was_entered
                .recv_timeout(Duration::from_secs(5))
                .expect("the announcement never reached the observer");
            notify(Announcement::ActivitiesStored);
            notify(Announcement::SyncProgress);

            let (returned, was_returned) = channel();
            let teardown = std::thread::spawn(move || {
                veloq_runtime_torn_down();
                let _ = returned.send(());
            });
            let waited = was_returned.recv_timeout(Duration::from_secs(2));
            let _ = release.send(());
            teardown.join().unwrap();
            notify(Announcement::SyncProgress);
            flush();

            let next = Recorder::new();
            set_observer(Some(next.clone()));
            notify(Announcement::SyncSettled);
            next.wait_for("sync_settled", 1);
            let heard_next = next.events();
            set_observer(None);
            flush();

            assert!(
                waited.is_ok(),
                "the teardown waited on a delivery parked in the runtime it tears down"
            );
            assert_eq!(
                slow.events(),
                vec!["sync_settled"],
                "a queued announcement reached the observer of a torn-down runtime"
            );
            drop(slow);
            assert!(
                old.upgrade().is_some(),
                "the handle of a torn-down runtime was released through the binding"
            );
            assert_eq!(heard_next, vec!["sync_settled"]);
        }

        /// Scenario: a runtime is torn down while the delivery thread is inside
        /// a call that the dropped task will never complete. The next runtime
        /// registers an observer.
        ///
        /// Expected behaviour: a new delivery thread serves the new observer,
        /// the flush returns promptly, and when the parked call finally returns
        /// it neither delivers what it held nor clears the live thread's state.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_delivery_parked_at_teardown_does_not_silence_the_next_observer() {
            let _guard = serial_global_state();
            let (gated, was_entered, release) = Slow::gated();
            let slow = Arc::new(gated);
            set_observer(Some(slow.clone()));
            notify(Announcement::SyncSettled);
            was_entered
                .recv_timeout(Duration::from_secs(5))
                .expect("the announcement never reached the observer");
            notify(Announcement::ActivitiesStored);

            let abandoned = abandoned_announce_threads();
            veloq_runtime_torn_down();
            let next = Recorder::new();
            set_observer(Some(next.clone()));
            notify(Announcement::TilesGenerated);

            let (flushed, was_flushed) = channel();
            let waiter = std::thread::spawn(move || {
                flush();
                let _ = flushed.send(());
            });
            let flush_returned = was_flushed.recv_timeout(Duration::from_secs(2));
            let heard = next.events();
            let counted = abandoned_announce_threads() - abandoned;

            let _ = release.send(());
            waiter.join().unwrap();
            std::thread::sleep(Duration::from_millis(100));
            notify(Announcement::GroupsChanged);
            flush();
            let heard_after = next.events();
            set_observer(None);

            assert!(
                flush_returned.is_ok(),
                "the flush waited on a thread parked in a torn-down runtime"
            );
            assert_eq!(heard, vec!["tiles_generated"]);
            assert_eq!(counted, 1);
            assert_eq!(
                heard_after,
                vec!["tiles_generated", "groups_changed"],
                "the released thread disturbed the live one"
            );
            assert_eq!(slow.events(), vec!["sync_settled"]);
        }

        /// A teardown with nothing in flight replaces nothing, and two with a
        /// parked thread replace it once.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn only_a_teardown_inside_a_delivery_replaces_the_thread() {
            let _guard = serial_global_state();
            set_observer(None);
            flush();
            let before = abandoned_announce_threads();
            veloq_runtime_torn_down();
            assert_eq!(abandoned_announce_threads(), before);

            let (gated, was_entered, release) = Slow::gated();
            set_observer(Some(Arc::new(gated)));
            notify(Announcement::SyncSettled);
            was_entered
                .recv_timeout(Duration::from_secs(5))
                .expect("the announcement never reached the observer");
            veloq_runtime_torn_down();
            veloq_runtime_torn_down();
            let _ = release.send(());
            flush();
            assert_eq!(abandoned_announce_threads() - before, 1);
            set_observer(None);
        }

        /// A teardown with nothing registered, and a second one behind it, are
        /// both no-ops: a reload can follow a sign-out that already cleared it.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn a_teardown_with_no_observer_is_a_no_op() {
            let _guard = serial_global_state();
            set_observer(None);
            veloq_runtime_torn_down();
            veloq_runtime_torn_down();

            let next = Recorder::new();
            set_observer(Some(next.clone()));
            notify(Announcement::SyncSettled);
            let heard = next.events();
            set_observer(None);

            assert_eq!(heard, vec!["sync_settled"]);
        }

        /// `sync_progress` carries no payload and the reader takes one status
        /// snapshot, so a store loop announcing per activity says the same thing
        /// each time. Whatever piles up behind one parked delivery is that loop.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn repeats_behind_one_parked_delivery_arrive_once() {
            let _guard = serial_global_state();
            let (gated, was_entered, release) = Slow::gated();
            let slow = Arc::new(gated);
            set_observer(Some(slow.clone()));

            notify(Announcement::SyncSettled);
            was_entered
                .recv_timeout(Duration::from_secs(5))
                .expect("the announcement never reached the observer");
            for _ in 0..8 {
                notify(Announcement::SyncProgress);
            }
            let _ = release.send(());
            flush();
            set_observer(None);

            assert_eq!(
                slow.events(),
                vec!["sync_settled", "sync_progress"],
                "eight identical announcements did not collapse to one"
            );
        }

        /// Two announcements that differ in any field are two facts, so the
        /// collapse must not reach them.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn announcements_that_differ_are_both_delivered() {
            let _guard = serial_global_state();
            let recorder = Recorder::new();
            set_observer(Some(recorder.clone()));

            notify(Announcement::BodyStored {
                kind: "power_curve".into(),
                activity_id: "a1".into(),
            });
            notify(Announcement::BodyStored {
                kind: "power_curve".into(),
                activity_id: "a2".into(),
            });
            notify(Announcement::BodyStored {
                kind: "power_curve".into(),
                activity_id: "a1".into(),
            });
            flush();
            set_observer(None);

            let events = recorder.events();
            assert!(
                events.contains(&"body_stored:power_curve:a1".to_string())
                    && events.contains(&"body_stored:power_curve:a2".to_string()),
                "a distinct announcement was collapsed away, got {events:?}"
            );
        }
    }

    /// The sync service is the first caller, and it is the proof the path runs
    /// from a real emit site rather than only from `notify`.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_sync_service_announces_its_own_terminal_transition() {
        use crate::net::sync::{SYNC_SERVICE, SyncState};

        let _guard = serial_global_state();
        let recorder = Recorder::new();
        set_observer(Some(recorder.clone()));
        SYNC_SERVICE.finish(SyncState::Idle, None, true);
        flush();
        set_observer(None);

        assert!(
            recorder.events().contains(&"sync_settled".to_string()),
            "finish must announce the settle, got {:?}",
            recorder.events()
        );
    }

    /// A screen waiting on a `time` stream hears it land, so it never re-reads
    /// the gap on a timer.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_stored_time_stream_is_announced_once_it_has_landed() {
        use crate::net::sync::store_time_stream;
        use crate::test_globals::init_global_engine;

        let _guard = serial_global_state();
        let _tmp = init_global_engine("time_stream_announcement.db");
        crate::persistence::with_persistent_engine(|engine| {
            for id in ["a1", "a2", "a3"] {
                engine
                    .db
                    .execute(
                        "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng)
                         VALUES (?, 'Ride', 0, 0, 0, 0)",
                        rusqlite::params![id],
                    )
                    .unwrap();
            }
        })
        .unwrap();
        let recorder = Recorder::new();
        set_observer(Some(recorder.clone()));
        crate::runtime::block_on(store_time_stream(
            crate::persistence::engine_install(),
            "a1".into(),
            vec![0, 5, 10],
        ))
        .unwrap();
        crate::runtime::block_on(store_time_stream(
            crate::persistence::engine_install(),
            "a2".into(),
            vec![0, 7],
        ))
        .unwrap();
        set_observer(None);
        crate::runtime::block_on(store_time_stream(
            crate::persistence::engine_install(),
            "a3".into(),
            vec![0, 9],
        ))
        .unwrap();

        assert_eq!(
            recorder.events(),
            vec!["time_streams_stored:a1", "time_streams_stored:a2"]
        );
    }

    /// A cold start has nowhere to put the stream. Announcing it anyway would
    /// tell the screen to stop waiting for something it will never read.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_stream_with_nowhere_to_land_is_not_announced() {
        use crate::net::sync::store_time_stream;
        use crate::persistence::PERSISTENT_ENGINE;

        let _guard = serial_global_state();
        *PERSISTENT_ENGINE.lock_recover() = None;
        let recorder = Recorder::new();
        set_observer(Some(recorder.clone()));
        let stored = crate::runtime::block_on(store_time_stream(
            crate::persistence::engine_install(),
            "a1".into(),
            vec![0, 5],
        ));
        assert!(stored.is_err());
        set_observer(None);

        assert!(
            recorder.events().is_empty(),
            "nothing may be announced, got {:?}",
            recorder.events()
        );
    }

    /// Scenario: the engine starts a series pass of its own, so the Settings
    /// row has no start of its own to follow.
    ///
    /// Expected behaviour: each phase change is announced once, on the series
    /// event and never on the elevation one.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_stream_backfill_announces_every_phase_it_enters() {
        use crate::net::stream_backfill::{
            STREAM_PHASE_COMPLETE, STREAM_PHASE_FETCHING, STREAM_PHASE_IDLE, set_phase,
        };

        let _guard = serial_global_state();
        let recorder = Recorder::new();
        set_observer(Some(recorder.clone()));
        set_phase(STREAM_PHASE_FETCHING);
        set_phase(STREAM_PHASE_COMPLETE);
        flush();
        set_observer(None);
        set_phase(STREAM_PHASE_IDLE);

        assert_eq!(
            recorder.events(),
            vec![
                "stream_backfill_phase:fetching",
                "stream_backfill_phase:complete"
            ]
        );
    }

    /// The backfill sets its phase from a background thread, so the settings
    /// row hears the transition instead of re-reading the snapshot on a timer.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_elevation_backfill_announces_every_phase_it_enters() {
        use crate::net::elevation_backfill::{
            BACKFILL_PHASE_COMPLETE, BACKFILL_PHASE_FETCHING, BACKFILL_PHASE_IDLE, set_phase,
        };

        let _guard = serial_global_state();
        let recorder = Recorder::new();
        set_observer(Some(recorder.clone()));
        set_phase(BACKFILL_PHASE_FETCHING);
        set_phase(BACKFILL_PHASE_COMPLETE);
        flush();
        set_observer(None);
        set_phase(BACKFILL_PHASE_IDLE);

        assert_eq!(
            recorder.events(),
            vec!["backfill_phase:fetching", "backfill_phase:complete"]
        );
    }

    /// Scenario: twenty identical panics in one device log, `Foreign pointer
    /// not set` from uniffi's callback dispatch, each one raised inside a
    /// `notify` on a Rust background thread. The crate is `panic = unwind` and
    /// the hook logs rather than aborting, so every one of them unwound the
    /// thread that announced, past whatever that thread had left to do.
    ///
    /// Expected behaviour: announcing is not a thing that can fail the work
    /// that announced. The foreign side is not ours and a call into it is a
    /// call across a boundary, so a panic coming back over it is caught here.
    mod a_foreign_side_that_panics {
        use super::*;
        use std::sync::atomic::{AtomicU32, Ordering};

        /// Every method panics the way uniffi's dispatch does when the vtable
        /// slot was never installed, and counts itself on the way out.
        ///
        /// The count is what the assertions compare against. `OBSERVER_PANICS`
        /// is a process global and nothing stops a thread an earlier test left
        /// running from reaching a `notify` while this observer is installed,
        /// so a delta measured against a literal is a delta measured against
        /// how busy the rest of the binary happened to be.
        #[derive(Default)]
        struct Exploding {
            raised: AtomicU32,
        }

        impl Exploding {
            fn raised(&self) -> u32 {
                self.raised.load(Ordering::SeqCst)
            }
        }

        macro_rules! explode {
            ($($name:ident($($arg:ident: $ty:ty),*);)*) => {
                $(fn $name(&self $(, _: $ty)*) {
                    $(let _ = stringify!($arg);)*
                    self.raised.fetch_add(1, Ordering::SeqCst);
                    panic!("Foreign pointer not set.  This is likely a uniffi bug.");
                })*
            };
        }

        impl EngineObserver for Exploding {
            fn remote_wrote(&self, _kind: String) {}
            fn remote_connections_changed(&self) {}
            explode! {
                sync_progress();
                sync_settled();
                activities_stored();
                body_stored(kind: String, activity_id: String);
                time_streams_stored(activity_ids: Vec<String>);
                gps_track_stored(activity_id: String);
                gps_tracks_mutated(activity_ids: Vec<String>);
                fit_parsed(activity_id: String);
                detection_applied();
                groups_changed();
                tiles_generated();
                backfill_phase(phase: String);
                stream_backfill_phase(phase: String);
                cutover_settled();
                preview_phase(phase: String);
                preview_finished();
                recordings_changed();
                upload_permission_refused();
                request_budget_changed();
            }
        }

        /// Swallow the hook's output, the way the poisoned-lock tests do, so a
        /// deliberate panic does not read as a failing run.
        fn quietly<T>(f: impl FnOnce() -> T) -> T {
            let previous = std::panic::take_hook();
            std::panic::set_hook(Box::new(|_| {}));
            let out = f();
            std::panic::set_hook(previous);
            out
        }

        /// The emitter cannot unwind on a foreign panic any more, it never calls
        /// the foreign side. The thread that does is the one delivery thread in
        /// the process, so a panic taking it would end every announcement after
        /// it rather than one.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn does_not_take_the_announce_thread_with_it() {
            let _guard = serial_global_state();
            set_observer(Some(Arc::new(Exploding::default())));
            quietly(|| {
                notify(Announcement::SyncSettled);
                flush();
            });

            let good = Recorder::new();
            set_observer(Some(good.clone()));
            notify(Announcement::TilesGenerated);
            flush();
            set_observer(None);

            assert_eq!(
                good.events(),
                vec!["tiles_generated"],
                "nothing was delivered after the panic, the announce thread is gone"
            );
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn is_counted_so_the_log_is_not_the_only_record() {
            let _guard = serial_global_state();
            let exploding = Arc::new(Exploding::default());
            let before = observer_panics();
            set_observer(Some(exploding.clone()));

            quietly(|| {
                notify(Announcement::SyncSettled);
                notify(Announcement::BackfillPhase("fetching".into()));
                flush();
            });

            set_observer(None);
            assert_eq!(exploding.raised(), 2, "the two announcements did not panic");
            assert_eq!(
                observer_panics() - before,
                exploding.raised(),
                "the counter and the panics it counts disagree"
            );
        }

        /// The counter is a process global, so the guarantee is that it moves
        /// once per foreign panic, not that it moves a fixed number of times
        /// here. The guard serialises tests, not a worker an earlier one left
        /// running, and such a worker announcing into the observer installed
        /// here is a third panic nobody asked for. Against a literal that
        /// arrives as somebody else's merge failing on a change that is fine,
        /// which is what this reproduces: the two the test raises, and one from
        /// a thread standing in for that worker.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn counts_a_stray_panic_rather_than_a_fixed_number() {
            let _guard = serial_global_state();
            let exploding = Arc::new(Exploding::default());
            let before = observer_panics();
            set_observer(Some(exploding.clone()));

            quietly(|| {
                notify(Announcement::SyncSettled);
                notify(Announcement::BackfillPhase("fetching".into()));
                std::thread::spawn(|| notify(Announcement::TilesGenerated))
                    .join()
                    .expect("the stray announcement was pushed");
                flush();
            });

            set_observer(None);
            assert_eq!(
                exploding.raised(),
                3,
                "the stray announcement did not reach the observer"
            );
            assert_eq!(
                observer_panics() - before,
                exploding.raised(),
                "the counter and the panics it counts disagree"
            );
        }

        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn leaves_the_registry_usable_for_the_next_observer() {
            let _guard = serial_global_state();
            set_observer(Some(Arc::new(Exploding::default())));
            quietly(|| {
                notify(Announcement::SyncSettled);
                flush();
            });

            let good = Recorder::new();
            set_observer(Some(good.clone()));
            notify(Announcement::SyncSettled);
            flush();
            set_observer(None);

            assert_eq!(good.events(), vec!["sync_settled"]);
        }

        /// A real emit site, so this is not only a property of `notify`.
        #[test]
        #[cfg_attr(not(feature = "vault"), ignore = "vault")]
        fn does_not_stop_the_backfill_setting_its_phase() {
            use crate::net::elevation_backfill::{
                BACKFILL_PHASE_COMPLETE, BACKFILL_PHASE_FETCHING, backfill_progress, set_phase,
            };

            let _guard = serial_global_state();
            set_observer(Some(Arc::new(Exploding::default())));
            quietly(|| {
                set_phase(BACKFILL_PHASE_FETCHING);
                set_phase(BACKFILL_PHASE_COMPLETE);
                flush();
            });
            set_observer(None);

            assert_eq!(
                backfill_progress().phase,
                BACKFILL_PHASE_COMPLETE,
                "the phase moved even though announcing it panicked"
            );
        }
    }

    /// The governor's count reaches the screens as a payload-free notice on
    /// its own channel, so a screen re-reads the count without any activity
    /// having been stored.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_request_budget_change_reaches_the_observer_on_its_own_channel() {
        let _guard = serial_global_state();
        let recorder = Recorder::new();
        set_observer(Some(recorder.clone()));

        notify(Announcement::RequestBudgetChanged);
        set_observer(None);

        assert_eq!(recorder.events(), vec!["request_budget_changed"]);
    }
}
