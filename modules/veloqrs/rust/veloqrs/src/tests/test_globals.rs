use crate::objects::detection::poll_detection_once;
use crate::persistence::persistent_engine_ffi::persistent_engine_init;
use crate::persistence::sections::detection_slot::DetectionPoll;
use crate::persistence::with_persistent_engine;
use crate::poison::{Recover, RecoverRw};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{
    Arc, Barrier, Condvar, Mutex, MutexGuard, RwLock, RwLockReadGuard, RwLockWriteGuard,
};
use std::thread::{ThreadId, current};
use std::time::{Duration, Instant};
use tempfile::TempDir;
use tracematch::GpsPoint;

/// Threads released together at a start, enough that a blind install
/// overwrites more than once.
pub(crate) const RACERS: usize = 4;

/// Who holds the crate lock, so a fixture can refuse to swap the engine
/// out from under whoever does. A second private lock in another test
/// module let two tests own `PERSISTENT_ENGINE` at once, and the one that
/// finished first deleted its TempDir under the other's detection worker.
static SERIAL_HOLDER: Mutex<Option<ThreadId>> = Mutex::new(None);
static DETECTION_WORKERS: (Mutex<usize>, Condvar) = (Mutex::new(0), Condvar::new());

static DETECTION_WORKERS_HELD: (Mutex<bool>, Condvar) = (Mutex::new(false), Condvar::new());

pub(crate) struct DetectionWorkerGuard;

impl DetectionWorkerGuard {
    /// Called first thing on the worker's own thread: wait there while a
    /// test holds detection workers, so the run can neither end nor free
    /// the slot until the test lets go.
    pub(crate) fn running(self) -> Self {
        let held = DETECTION_WORKERS_HELD.0.lock_recover();
        drop(
            DETECTION_WORKERS_HELD
                .1
                .wait_while(held, |held| *held)
                .unwrap_or_else(|error| error.into_inner()),
        );
        self
    }
}

/// Lets detection workers run again when dropped, so a test that panics
/// inside the hold does not leave the next test's workers waiting.
pub(crate) struct DetectionWorkerHold;

impl Drop for DetectionWorkerHold {
    fn drop(&mut self) {
        *DETECTION_WORKERS_HELD.0.lock_recover() = false;
        DETECTION_WORKERS_HELD.1.notify_all();
    }
}

/// Keep every detection worker spawned from now on at its start until the
/// returned hold is dropped. A race of starts is then decided by the slot
/// alone: a racer the scheduler kept back past the winner's whole run
/// would otherwise find the slot free again and legitimately win too.
pub(crate) fn hold_detection_workers() -> DetectionWorkerHold {
    *DETECTION_WORKERS_HELD.0.lock_recover() = true;
    DetectionWorkerHold
}

pub(crate) fn detection_worker_started() -> DetectionWorkerGuard {
    let mut active = DETECTION_WORKERS.0.lock_recover();
    *active += 1;
    DetectionWorkerGuard
}

impl Drop for DetectionWorkerGuard {
    fn drop(&mut self) {
        let mut active = DETECTION_WORKERS.0.lock_recover();
        *active -= 1;
        DETECTION_WORKERS.1.notify_all();
    }
}

/// Refuse a wait made under the library lock. A worker takes that lock to
/// finish, so the wait would only end at its limit.
fn assert_library_lock_free(waiting_for: &str) {
    assert!(
        !crate::persistence::holds_library_lock(),
        "waiting for {waiting_for} while this thread holds the library lock \
         (PERSISTENT_ENGINE), which it takes to finish"
    );
}

/// Wait until every detection worker has exited, which is after it has
/// settled its run and is finished with the engine.
pub(crate) fn wait_for_detection_workers() {
    assert_library_lock_free("a detection worker");
    let active = DETECTION_WORKERS.0.lock_recover();
    let (active, wait) = DETECTION_WORKERS
        .1
        .wait_timeout_while(active, Duration::from_secs(120), |count| *count > 0)
        .unwrap_or_else(|error| error.into_inner());
    assert!(!wait.timed_out(), "a detection worker did not finish");
    drop(active);
    crate::observer::flush();
}

/// Wait until no regroup worker is in flight, so none outlives the test
/// that scheduled it and swaps into the next one's engine.
pub(crate) fn wait_for_regroup_workers() {
    assert_library_lock_free("a regroup worker");
    assert!(
        crate::persistence::regroup::wait_for_every_regroup(Duration::from_secs(120)),
        "a regroup worker did not finish"
    );
}

/// The crate lock plus the record of who holds it.
pub(crate) struct SerialGuard(
    #[allow(dead_code)] MutexGuard<'static, ()>,
    #[allow(dead_code)] RwLockWriteGuard<'static, ()>,
);

/// Whether `governor::pause` records a wait instead of sleeping it.
static PAUSES_RECORDED: AtomicBool = AtomicBool::new(false);
static PAUSED_NANOS: AtomicU64 = AtomicU64::new(0);

/// Excludes tests that need the real clock from tests that hold the crate
/// lock, which run with the clock's waits recorded and not slept.
fn clock_mode() -> &'static RwLock<()> {
    static MODE: RwLock<()> = RwLock::new(());
    &MODE
}

/// Held by a test that asserts on the pace or the retry ladder it really
/// waits, so no crate-lock test turns its sleeps into records meanwhile.
pub(crate) fn real_clock() -> RwLockReadGuard<'static, ()> {
    clock_mode().read_recover()
}

/// Takes the wait for the recorder when a crate-lock test is running and
/// reports whether it did.
pub(crate) fn record_pause(wait: Duration) -> bool {
    if !PAUSES_RECORDED.load(Ordering::SeqCst) {
        return false;
    }
    PAUSED_NANOS.fetch_add(wait.as_nanos() as u64, Ordering::SeqCst);
    true
}

/// The total of every wait recorded since the crate lock was taken.
pub(crate) fn recorded_pause() -> Duration {
    Duration::from_nanos(PAUSED_NANOS.load(Ordering::SeqCst))
}

impl Drop for SerialGuard {
    fn drop(&mut self) {
        PAUSES_RECORDED.store(false, Ordering::SeqCst);
        wait_for_detection_workers();
        wait_for_regroup_workers();
        crate::persistence::tiles::finish_test_tile_pass();
        crate::net::tracks::queue::reset_download_queue();
        crate::net::connectivity::reset();
        crate::net::elevation_backfill::reset_pause();
        crate::net::sync::clear_test_credentials();
        crate::persistence::suspension::reset();
        crate::remote::import::reset_for_test();
        crate::remote::export::reset_for_test();
        *SERIAL_HOLDER.lock_recover() = None;
    }
}

/// One lock for the whole crate: the engine, the detection handle and the
/// suspension counter are process-wide, so these tests run one at a time.
/// Every test that points `PERSISTENT_ENGINE` at its own database takes
/// this one, never a private mutex of its own.
pub(crate) fn serial_global_state() -> SerialGuard {
    static SERIAL: Mutex<()> = Mutex::new(());
    let guard = SERIAL.lock_recover();
    let mode = clock_mode().write_recover();
    PAUSED_NANOS.store(0, Ordering::SeqCst);
    PAUSES_RECORDED.store(true, Ordering::SeqCst);
    drain_backfill();
    wait_for_detection_workers();
    wait_for_regroup_workers();
    crate::persistence::tiles::finish_test_tile_pass();
    clear_detection_handle();
    // The last holder's engine and read pool stay open on its database
    // after its TempDir is gone, so a test that opens none of its own
    // would read that library's settings, such as route matching off.
    crate::persistence::clear_persistent_engine();
    crate::net::tracks::queue::reset_download_queue();
    crate::net::connectivity::reset();
    crate::net::elevation_backfill::reset_pause();
    crate::net::sync::clear_test_credentials();
    crate::persistence::suspension::reset();
    crate::remote::import::reset_for_test();
    crate::remote::export::reset_for_test();
    *SERIAL_HOLDER.lock_recover() = Some(current().id());
    SerialGuard(guard, mode)
}

fn assert_serial_held() {
    let holder = *SERIAL_HOLDER.lock_recover();
    assert_eq!(
        holder,
        Some(current().id()),
        "a fixture pointed the process-wide engine at a new database without \
         holding serial_global_state(). Another test's engine, detection handle \
         and TempDir are live while this one runs, and whichever finishes first \
         deletes the database the other is still writing to."
    );
}

/// Point the process-wide engine at an empty database in a fresh TempDir.
/// The directory lives as long as the returned handle, so the caller has
/// to hold it for the whole test.
pub(crate) fn init_global_engine(file_name: &str) -> TempDir {
    assert_serial_held();
    let tmp = TempDir::new().expect("tempdir");
    let db_path = tmp.path().join(file_name);
    assert!(
        persistent_engine_init(db_path.to_string_lossy().into_owned()),
        "the fixture database must open"
    );
    tmp
}

fn track(seed: f64) -> Vec<GpsPoint> {
    (0..8)
        .map(|i| GpsPoint::new(46.2 + seed + f64::from(i) * 0.001, 7.35 + seed))
        .collect()
}

/// A global engine holding unprocessed activities, so a start reaches the
/// spawn rather than the no-new-activities short circuit.
pub(crate) fn seeded_global_engine() -> TempDir {
    let tmp = init_global_engine("detection.db");
    with_persistent_engine(|engine| {
        for i in 0..6 {
            let id = format!("a{}", i);
            engine
                .add_activity(id.clone(), track(f64::from(i) * 0.05), "Ride".into())
                .expect("add activity");
            engine
                .update_activity_metadata(
                    &id,
                    Some(1_700_000_000 - i64::from(i) * 86_400),
                    Some("ride"),
                    Some(12_345.0),
                    Some(3_600),
                )
                .expect("metadata");
        }
        crate::persistence::streams::connect_intervals_holding_synced_rows(&engine.db);
    })
    .expect("engine");
    tmp
}

/// Hold the engine write lock on a thread of its own until the returned
/// sender is sent to (or dropped), so a job started meanwhile is certainly
/// still going.
pub(crate) fn hold_engine_lock() -> (std::sync::mpsc::Sender<()>, std::thread::JoinHandle<()>) {
    let (holding, held) = std::sync::mpsc::channel();
    let (release, released) = std::sync::mpsc::channel::<()>();
    let writer = std::thread::spawn(move || {
        with_persistent_engine(|_| {
            holding.send(()).ok();
            released.recv().ok();
        })
        .expect("engine");
    });
    held.recv().expect("the writer took the lock");
    (release, writer)
}

pub(crate) fn clear_detection_handle() {
    *crate::persistence::persistent_engine_ffi::SECTION_DETECTION_HANDLE.lock_recover() = None;
    // A driver from an earlier run polls the same slot every 250 ms and
    // applies whatever it finds. Emptying the slot is what ends it, but it
    // ends on its own next tick, and a run installed before then is one the
    // driver takes: it applies the result, records the outcome and leaves
    // this test's `last_outcome` reading complete before anything of its
    // own has polled. So the reset is not done until every driver has gone,
    // and no test has to remember to ask.
    wait_for_slot_drivers();
    // The outcome is the other half of "no run has happened here", and it
    // is a process-wide atomic. Leaving it standing let whichever test
    // cargo happened to run first decide whether the next one saw idle.
    crate::persistence::sections::detection_slot::reset_last_outcome();
    // And the attempt key is the third: emptying the slot without settling
    // it leaves the next start reading `InFlight` for a run that is gone.
    // In production only the poll empties the slot and it settles the key
    // in the same breath; this helper is the one place that does not.
    crate::persistence::sections::detection_slot::settle_detect(
        crate::persistence::attempts::Release::Done,
    );
}

/// Wait until no detached driver is polling the shared detection slot.
///
/// Three production paths spawn a thread that polls the slot and none of
/// them is joined, so one from an earlier test is still running when the
/// next starts and takes that run's completion. A test that has to be the
/// only poller calls this after clearing the handle.
pub(crate) fn wait_for_slot_drivers() {
    assert_library_lock_free("a detection driver");
    let deadline = Instant::now() + Duration::from_secs(60);
    while crate::persistence::sections::detection_slot::slot_drivers() > 0 {
        assert!(
            Instant::now() < deadline,
            "a detached driver is still polling the detection slot after 60s"
        );
        std::thread::sleep(Duration::from_millis(10));
    }
}

/// Drive the winning run to its end so the worker is finished with the
/// database before the fixture directory goes away.
pub(crate) fn drain_detection() {
    let deadline = Instant::now() + Duration::from_secs(120);
    loop {
        match poll_detection_once() {
            Ok(DetectionPoll::Idle) => break,
            Ok(_) => std::thread::sleep(Duration::from_millis(25)),
            Err(e) => panic!("drain failed: {:?}", e),
        }
        assert!(Instant::now() < deadline, "detection never went idle");
    }
    // A finishing worker empties the slot and publishes its outcome first,
    // then files the failure and gives the job key back. A start read in
    // between is refused as in flight, so the drain is not done until the
    // key is free.
    while detect_key_held() {
        std::thread::sleep(Duration::from_millis(10));
        assert!(
            Instant::now() < deadline,
            "the detection key was never released"
        );
    }
}

fn detect_key_held() -> bool {
    with_persistent_engine(|engine| {
        let generation = engine.lease_generation().ok();
        let row = engine.job_attempt(&crate::persistence::sections::detection_slot::detect_key());
        matches!((generation, row), (Some(g), Ok(Some(r))) if r.lease_gen == g)
    })
    .unwrap_or(false)
}

/// Wait for a detached elevation pass to release its slot. The pass holds
/// detection suspended for its whole life, and the counter is
/// process-wide, so a test that started one and returned early would
/// leave every start in the next test refused.
pub(crate) fn drain_backfill() {
    let deadline = Instant::now() + Duration::from_secs(120);
    while crate::net::elevation_backfill::pass_running()
        || crate::net::stream_backfill::pass_running()
    {
        std::thread::sleep(Duration::from_millis(25));
        assert!(
            Instant::now() < deadline,
            "the backfill pass never finished"
        );
    }
}

/// Run `start` on `RACERS` threads released together and report how many
/// claimed to have started.
pub(crate) fn race<F>(start: F) -> usize
where
    F: Fn() -> bool + Send + Sync + 'static,
{
    let barrier = Arc::new(Barrier::new(RACERS));
    let start = Arc::new(start);
    let racers: Vec<_> = (0..RACERS)
        .map(|_| {
            let barrier = Arc::clone(&barrier);
            let start = Arc::clone(&start);
            std::thread::spawn(move || {
                barrier.wait();
                start()
            })
        })
        .collect();
    racers
        .into_iter()
        .map(|r| r.join().expect("racer thread"))
        .filter(|started| *started)
        .count()
}

/// How long a writer holding the engine waits for the read before it lets
/// go. It is a hang guard and the only deadline: the writer is released
/// when the read returns, so a read slowed by a busy machine still passes,
/// and a read that waited for the writer returns only once this runs out.
const WRITER_HOLD_LIMIT: Duration = Duration::from_secs(30);

/// The saved route list, read through the pool the way the route screens
/// read it. It is the one owner's read, `routes::pooled::all_groups`.
pub(crate) fn saved_route_groups() -> Vec<crate::FfiRouteGroup> {
    crate::error::with_reader(crate::persistence::routes::pooled::all_groups)
        .unwrap()
        .into_iter()
        .map(crate::FfiRouteGroup::from)
        .collect()
}

/// Run `read` while another thread holds the engine for writing, and
/// return what it read. Fails when the read could not finish until the
/// writer let go.
pub(crate) fn read_while_writer_holds<T>(read: impl FnOnce() -> T) -> T {
    read_while_writer_holds_up_to(WRITER_HOLD_LIMIT, read)
}

/// Lets the writer go when dropped, so a read that panics does not leave
/// the engine held for the next test.
struct Release(std::sync::mpsc::Sender<()>);

impl Drop for Release {
    fn drop(&mut self) {
        let _ = self.0.send(());
    }
}

fn read_while_writer_holds_up_to<T>(limit: Duration, read: impl FnOnce() -> T) -> T {
    let (held_tx, held_rx) = std::sync::mpsc::channel();
    let (release_tx, release_rx) = std::sync::mpsc::channel();
    let writer = std::thread::spawn(move || {
        with_persistent_engine(|_| {
            held_tx.send(()).expect("signal the hold");
            release_rx.recv_timeout(limit).is_ok()
        })
    });
    held_rx.recv().expect("the writer took the engine");
    let release = Release(release_tx);
    let result = read();
    drop(release);
    let released = writer.join().expect("writer");
    assert_eq!(
        released,
        Some(true),
        "the read waited for the writer, which held the engine until it gave up after {limit:?}"
    );
    result
}

/// Make the engine's connection wait on SQLite's write lock for an hour.
///
/// A test that holds the lock on a connection of its own until its read
/// returns can then tell a read that never waited on the lock from one
/// that waited and gave up when the five-second busy timeout ran out:
/// the second now waits for as long as the lock is held, and fails at
/// [`returns_while_locked`]'s hang guard. Production code that sets its
/// own timeout for a statement restores five seconds after it, which is
/// what the engine opens with.
pub(crate) fn wait_out_any_lock() {
    with_persistent_engine(|engine| engine.db.busy_timeout(Duration::from_secs(3600)))
        .expect("engine")
        .expect("busy timeout");
}

/// Run `read` while the caller holds SQLite's write lock, and hand back
/// what it returned. The caller lets go once this returns, so a read
/// slowed by a busy machine still passes, and only a read that waited on
/// the lock fails, after [`WRITER_HOLD_LIMIT`]. Call
/// [`wait_out_any_lock`] first, or a read that waited out the busy
/// timeout passes too.
pub(crate) fn returns_while_locked<T: Send + 'static>(
    what: &str,
    read: impl FnOnce() -> T + Send + 'static,
) -> T {
    returns_within(WRITER_HOLD_LIMIT, what, read)
}

/// Run `body` on its own thread and hand back what it returns, failing if
/// it is still running after `guard`. The guard is a hang detector, set
/// below the wait the test exists to rule out, never against how fast the
/// body should be: a body slowed by a busy machine still passes. The
/// body's own panic comes through unchanged.
pub(crate) fn returns_within<T: Send + 'static>(
    guard: Duration,
    what: &str,
    body: impl FnOnce() -> T + Send + 'static,
) -> T {
    let (tx, rx) = std::sync::mpsc::channel();
    let runner = std::thread::spawn(move || {
        let _ = tx.send(body());
    });
    match rx.recv_timeout(guard) {
        Ok(value) => {
            runner.join().expect("runner");
            value
        }
        Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => {
            std::panic::resume_unwind(runner.join().expect_err("the body panicked"))
        }
        Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {
            panic!("{what} was still running after {guard:?}")
        }
    }
}

/// Scenario: a read that takes the engine lock, and one that never does
/// but is slow because the machine is busy.
///
/// Expected behaviour: the first is caught waiting for the writer, the
/// second is not, whatever the load.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_read_that_takes_the_engine_is_caught_waiting_for_the_writer() {
    let _serial = serial_global_state();
    let _tmp = init_global_engine("read_takes_the_engine.db");
    let caught = std::panic::catch_unwind(|| {
        read_while_writer_holds_up_to(Duration::from_millis(500), || {
            with_persistent_engine(|_| ())
        })
    });
    assert!(caught.is_err(), "a read behind the writer passed");
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_slow_read_that_never_takes_the_engine_is_not_a_wait() {
    let _serial = serial_global_state();
    let _tmp = init_global_engine("slow_read_under_load.db");
    let answer = read_while_writer_holds(|| {
        std::thread::sleep(Duration::from_millis(150));
        7
    });
    assert_eq!(answer, 7);
}
