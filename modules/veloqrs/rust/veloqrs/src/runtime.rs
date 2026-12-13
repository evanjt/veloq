//! Shared process-wide async runtime.
//!
//! Every outbound network call used to build its own multi-thread tokio runtime
//! per FFI call, then drop it. That is wasteful and means
//! there is no single place to host a long-lived service loop. This module owns
//! one runtime for the whole process; all fetches and the future sync service run
//! on it.

use std::sync::LazyLock;
use tokio::runtime::Runtime;

/// Workers on the shared runtime. A full sync keeps them well under one core,
/// since they wait on the network, so more would only add threads to schedule.
const NET_WORKER_THREADS: usize = 2;

/// One multi-thread tokio runtime for the whole process, built lazily on first
/// use and kept for the process lifetime.
pub static ASYNC_RUNTIME: LazyLock<Runtime> = LazyLock::new(|| {
    tokio::runtime::Builder::new_multi_thread()
        .worker_threads(NET_WORKER_THREADS)
        .thread_name("veloq-net")
        // Workers and the blocking pool alike are the engine's own, and wait
        // out a suspension rather than being refused.
        .on_thread_start(crate::persistence::suspension::mark_engine_thread)
        .enable_all()
        .build()
        .expect("failed to build shared tokio runtime")
});

/// Drive a future to completion on the shared runtime, blocking the caller.
///
/// For sync FFI entry points that need a result inline. Must not be called from
/// inside a task already running on `ASYNC_RUNTIME` (tokio forbids nested
/// `block_on`); those should `.await` directly instead.
pub fn block_on<F: std::future::Future>(fut: F) -> F::Output {
    ASYNC_RUNTIME.block_on(fut)
}

/// Run `build` with the shared runtime entered on the calling thread.
///
/// An HTTP client may register with the reactor while it is built, which
/// panics on a plain thread that has no runtime entered. Every client is built
/// through this, so a thread the engine spawns for itself is safe to build one
/// on. Sending still goes through [`block_on`].
pub fn in_context<T>(build: impl FnOnce() -> T) -> T {
    let _guard = ASYNC_RUNTIME.enter();
    build()
}

/// Spawn a future onto the shared runtime without blocking the caller.
pub fn spawn<F>(fut: F) -> tokio::task::JoinHandle<F::Output>
where
    F: std::future::Future + Send + 'static,
    F::Output: Send + 'static,
{
    ASYNC_RUNTIME.spawn(fut)
}

#[cfg(test)]
mod tests {
    use super::*;

    use tokio::sync::{mpsc, oneshot};

    /// A plain thread has no runtime entered, and a client built through
    /// `in_context` finds the shared one.
    #[test]
    fn in_context_enters_the_shared_runtime_on_a_plain_thread() {
        let (before, inside, after) = std::thread::spawn(|| {
            let before = tokio::runtime::Handle::try_current().is_ok();
            let inside = in_context(|| tokio::runtime::Handle::try_current().is_ok());
            let after = tokio::runtime::Handle::try_current().is_ok();
            (before, inside, after)
        })
        .join()
        .unwrap();
        assert!(!before);
        assert!(inside);
        assert!(!after);
    }

    /// The service-loop property: a task spawned outside any `block_on` is
    /// still alive and reachable from a later, independent `block_on`. A
    /// per-call runtime would drop the pool at the end of `spawn`, cancelling
    /// the loop and leaving the reply channel closed.
    #[test]
    fn spawned_work_survives_between_independent_block_on_calls() {
        let (tx, mut rx) = mpsc::unbounded_channel::<oneshot::Sender<String>>();

        spawn(async move {
            while let Some(reply) = rx.recv().await {
                let name = std::thread::current()
                    .name()
                    .unwrap_or_default()
                    .to_string();
                let _ = reply.send(name);
            }
        });

        let worker_name = block_on(async {
            let (reply_tx, reply_rx) = oneshot::channel();
            tx.send(reply_tx).expect("service loop must still be alive");
            reply_rx
                .await
                .expect("service loop must answer, not have been dropped")
        });

        assert_eq!(
            worker_name, "veloq-net",
            "spawned work must land on the named shared pool"
        );
    }

    /// `block_on` returns the future's own output rather than a default, and
    /// nested `spawn` handles join back into the same call.
    #[test]
    fn block_on_returns_the_joined_output_of_spawned_tasks() {
        let out = block_on(async {
            let a = spawn(async { "left".to_string() });
            let b = spawn(async { "right".to_string() });
            format!("{}-{}", a.await.unwrap(), b.await.unwrap())
        });
        assert_eq!(out, "left-right");
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn shared_runtime_runs_the_network_worker_budget() {
        assert_eq!(ASYNC_RUNTIME.metrics().num_workers(), NET_WORKER_THREADS);
        assert_eq!(NET_WORKER_THREADS, 2);
    }
}
