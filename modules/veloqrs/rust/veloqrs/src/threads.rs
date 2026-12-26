//! Names for the threads the engine does its work on.
//!
//! Linux gives a new thread the creating thread's `comm`, and rayon's global
//! pool is built lazily on the first `par_iter`, which is reached from an FFI
//! call on the JavaScript thread. Unnamed, every worker in the pool reports as
//! `mqt_v_js` and a per-thread sampler cannot tell a pool worker from the thread
//! it is relieving. The same inheritance is what makes a bare `thread::spawn`
//! for a long pass invisible.

use std::io;
use std::sync::Once;
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread::{Builder, JoinHandle};

static CPU_POOL: Once = Once::new();

/// Name rayon's global pool, once per process.
///
/// Call it before anything can reach a `par_iter`: the pool takes its names when
/// it is built, and a pool already built cannot be renamed.
pub fn name_cpu_pool() {
    CPU_POOL.call_once(|| {
        if let Err(err) = cpu_pool_builder().build_global() {
            log::warn!(
                "veloqrs: [threads] the rayon pool was already built, its workers keep the name of whatever thread reached it first: {err}"
            );
        }
    });
}

/// The pool's shape: the budget's worker count, named, each started at background priority.
fn cpu_pool_builder() -> rayon::ThreadPoolBuilder {
    rayon::ThreadPoolBuilder::new()
        .num_threads(cpu_budget(configured_cpus()))
        .thread_name(|i| format!("veloq-cpu-{i}"))
        .start_handler(|_| lower_background_priority())
}

/// Workers for the pool on a device with `cpus` cores: all but two, never fewer than one.
///
/// The two left over keep the JavaScript and render threads off a full runqueue
/// while a detect or tile pass runs with nobody touching the screen.
fn cpu_budget(cpus: usize) -> usize {
    cpus.saturating_sub(2).max(1)
}

/// Cores the device has, whatever cpuset the calling thread sits in.
///
/// `available_parallelism` follows the cpuset, and Android puts a headless
/// start in one that holds three of eight cores, so a pool sized from it at
/// that moment stays that size for the life of the process.
fn configured_cpus() -> usize {
    #[cfg(unix)]
    {
        // SAFETY: reads a system constant and touches no memory.
        let configured = unsafe { libc::sysconf(libc::_SC_NPROCESSORS_CONF) };
        if configured > 0 {
            return configured as usize;
        }
    }
    std::thread::available_parallelism().map_or(1, |n| n.get())
}

/// Longest thread name the kernel keeps whole.
const MAX_THREAD_NAME_BYTES: usize = 15;

/// Spawn a worker under a name a sampler can read.
///
/// Keep the name to fifteen bytes or fewer: the kernel's `comm` holds sixteen
/// including the terminator, and a truncated name is worse than a short one to
/// group by. A longer name panics in a debug build.
pub fn spawn_named<F, T>(name: &str, work: F) -> JoinHandle<T>
where
    F: FnOnce() -> T + Send + 'static,
    T: Send + 'static,
{
    try_spawn_named(name, work)
        .unwrap_or_else(|err| panic!("veloqrs: [threads] could not spawn {name}: {err}"))
}

/// Spawn a worker like [`spawn_named`], and return the refusal instead of
/// panicking.
///
/// For a caller that may already be unwinding, where a second panic would
/// abort the process rather than unwind it.
pub fn try_spawn_named<F, T>(name: &str, work: F) -> io::Result<JoinHandle<T>>
where
    F: FnOnce() -> T + Send + 'static,
    T: Send + 'static,
{
    debug_assert!(
        name.len() <= MAX_THREAD_NAME_BYTES,
        "veloqrs: [threads] {name} is {} bytes and Linux truncates thread names to {MAX_THREAD_NAME_BYTES}",
        name.len()
    );
    // `Builder::spawn` fails only where `thread::spawn` panics, when the OS
    // refuses the thread, so this is the call it replaces and not a new risk.
    Builder::new().name(name.to_string()).spawn(move || {
        crate::persistence::suspension::mark_engine_thread();
        // Anything an engine thread calls may touch a timer or the reactor,
        // which panics on a thread with no runtime entered.
        let _runtime = crate::runtime::ASYNC_RUNTIME.enter();
        work()
    })
}

/// Spawn a worker nobody is waiting on, named and run at background priority.
///
/// Use it for compute and backfill passes. A sync the athlete is watching stays
/// on `spawn_named`.
pub fn spawn_background<F, T>(name: &str, work: F) -> JoinHandle<T>
where
    F: FnOnce() -> T + Send + 'static,
    T: Send + 'static,
{
    spawn_named(name, move || {
        lower_background_priority();
        work()
    })
}

/// Spawn a worker like [`spawn_background`], and return the refusal instead of
/// panicking. See [`try_spawn_named`].
pub fn try_spawn_background<F, T>(name: &str, work: F) -> io::Result<JoinHandle<T>>
where
    F: FnOnce() -> T + Send + 'static,
    T: Send + 'static,
{
    try_spawn_named(name, move || {
        lower_background_priority();
        work()
    })
}

/// Zero the calling thread's `errno`, so a `-1` from `getpriority` can be told from a priority.
///
/// glibc and Bionic name the accessor differently.
#[cfg(any(target_os = "linux", target_os = "android"))]
fn clear_errno() {
    // SAFETY: the C library hands back the calling thread's own `errno`, which is always valid.
    unsafe {
        #[cfg(target_os = "android")]
        let location = libc::__errno();
        #[cfg(not(target_os = "android"))]
        let location = libc::__errno_location();
        *location = 0;
    }
}

/// Lower the calling thread below the JavaScript and render threads.
///
/// A new thread starts at its creator's priority, which for a worker begun from
/// an FFI call is the foreground one, so a pass nobody waits on would compete
/// with the frame on equal terms. Nice 10 on Android and Linux, which only ever
/// lowers: a thread already further down is left there. The utility QoS class
/// on iOS. A refusal is logged and the thread runs where it was.
pub fn lower_background_priority() {
    #[cfg(any(target_os = "linux", target_os = "android"))]
    {
        const BACKGROUND_NICE: libc::c_int = 10;
        // SAFETY: the calls take plain integers and touch only the calling thread.
        unsafe {
            let tid = libc::gettid() as libc::id_t;
            clear_errno();
            let current = libc::getpriority(libc::PRIO_PROCESS, tid);
            if current >= BACKGROUND_NICE {
                return;
            }
            if libc::setpriority(libc::PRIO_PROCESS, tid, BACKGROUND_NICE) != 0 {
                log::warn!(
                    "veloqrs: [threads] could not lower a worker to nice {BACKGROUND_NICE}: {}",
                    std::io::Error::last_os_error()
                );
            }
        }
    }
    #[cfg(target_os = "ios")]
    {
        // SAFETY: sets the QoS class of the calling thread only.
        let status =
            unsafe { libc::pthread_set_qos_class_self_np(libc::qos_class_t::QOS_CLASS_UTILITY, 0) };
        if status != 0 {
            log::warn!("veloqrs: [threads] could not set the utility QoS class: {status}");
        }
    }
}

/// A claim on a background job's one slot, released when the guard drops.
///
/// Take it before spawning and move it into the worker, so a panic in the pass
/// and a spawn the OS refuses both free the slot as they unwind. Dropping the
/// guard early is the explicit release, for a pass that frees its slot before
/// a last step that may start the next one.
#[must_use = "the slot is released as soon as the guard drops"]
pub(crate) struct JobSlot(&'static AtomicBool);

impl JobSlot {
    /// The slot, or `None` while another run holds it.
    pub(crate) fn claim(flag: &'static AtomicBool) -> Option<Self> {
        flag.compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .ok()
            .map(|_| Self(flag))
    }
}

impl Drop for JobSlot {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
        // After the flag, so the list the announcement wakes reads the job done.
        crate::observer::jobs_changed();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::panic::{AssertUnwindSafe, catch_unwind};

    #[test]
    fn a_panicking_pass_frees_its_slot() {
        static FLAG: AtomicBool = AtomicBool::new(false);
        let slot = JobSlot::claim(&FLAG).expect("the slot starts free");
        assert!(JobSlot::claim(&FLAG).is_none(), "one run at a time");
        let ended = spawn_named("veloq-test-slot", move || {
            let _slot = slot;
            panic!("a decoder gave up");
        })
        .join();
        assert!(ended.is_err());
        assert!(!FLAG.load(Ordering::SeqCst));
        assert!(JobSlot::claim(&FLAG).is_some(), "a later start is accepted");
    }

    #[test]
    fn an_early_drop_releases_the_slot_for_the_next_claim() {
        static FLAG: AtomicBool = AtomicBool::new(false);
        let slot = JobSlot::claim(&FLAG).expect("free");
        drop(slot);
        assert!(JobSlot::claim(&FLAG).is_some());
    }

    #[test]
    fn a_closure_dropped_unrun_frees_its_slot() {
        static FLAG: AtomicBool = AtomicBool::new(false);
        let slot = JobSlot::claim(&FLAG).expect("free");
        let work = move || drop(slot);
        let refused = catch_unwind(AssertUnwindSafe(move || drop(work)));
        assert!(refused.is_ok());
        assert!(!FLAG.load(Ordering::SeqCst));
    }
}
