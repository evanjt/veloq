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
    /// A removal committed for these activities. `activity_gone` is true when
    /// the activity itself left the library, and false when only its stored
    /// track was withdrawn and the activity stays. Anything drawn from the
    /// track is stale either way; anything keyed on the activity alone, such
    /// as a saved camera, is stale only when it is gone.
    fn activities_removed(&self, activity_ids: Vec<String>, activity_gone: bool);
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
    /// A background job's run ended and its running flag already reads false.
    /// Carries no payload: the jobs list reads again.
    fn jobs_changed(&self);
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
    BodyStored {
        kind: String,
        activity_id: String,
    },
    TimeStreamsStored(Vec<String>),
    GpsTrackStored(String),
    GpsTracksMutated(Vec<String>),
    ActivitiesRemoved {
        ids: Vec<String>,
        activity_gone: bool,
    },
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
    JobsChanged,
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
            Self::ActivitiesRemoved { ids, activity_gone } => {
                observer.activities_removed(ids.clone(), *activity_gone);
            }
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
            Self::JobsChanged => observer.jobs_changed(),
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
            Self::ActivitiesRemoved { .. } => "activities_removed",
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
            Self::JobsChanged => "jobs_changed",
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

/// A job's run ended. Called after the running flag clears, so the jobs list
/// reads the job as done when it hears this.
pub(crate) fn jobs_changed() {
    notify(Announcement::JobsChanged);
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
        fn activities_removed(&self, activity_ids: Vec<String>, activity_gone: bool) {
            self.push(&format!(
                "activities_removed:{}:{activity_gone}",
                activity_ids.join(",")
            ));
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
        fn jobs_changed(&self) {
            self.push("jobs_changed");
        }
        fn remote_wrote(&self, kind: String) {
            self.push(&format!("remote_wrote:{kind}"));
        }
        fn remote_connections_changed(&self) {
            self.push("remote_connections_changed");
        }
    }
}
