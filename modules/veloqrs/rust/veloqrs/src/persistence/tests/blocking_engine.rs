use std::sync::atomic::Ordering;

use super::{ENGINE_INSTALL, with_persistent_engine_blocking, with_persistent_engine_blocking_for};
use crate::test_globals::{init_global_engine, serial_global_state};

#[test]
fn test_blocking_engine_without_tokio_context() {
    let _guard = serial_global_state();
    let _tmp = init_global_engine("blocking-engine.db");

    let stored = futures::executor::block_on(with_persistent_engine_blocking(|engine| {
        engine.set_setting("units", "miles").unwrap();
        engine.get_setting("units").unwrap()
    }));

    assert_eq!(stored.flatten().as_deref(), Some("miles"));
}

#[test]
fn test_install_bound_blocking_engine_without_tokio_context() {
    let _guard = serial_global_state();
    let _tmp = init_global_engine("blocking-engine-install.db");
    let install = ENGINE_INSTALL.load(Ordering::Acquire);

    let stored =
        futures::executor::block_on(with_persistent_engine_blocking_for(install, |engine| {
            engine.set_setting("units", "kilometres").unwrap();
            engine.get_setting("units").unwrap()
        }));

    assert_eq!(stored.flatten().as_deref(), Some("kilometres"));
}

/// A 20-page pass that yields between pages, with `caller` queued on the
/// engine lock during page 1. Returns the page after which the caller got in.
fn page_the_caller_gets_in(caller: impl FnOnce() + Send + 'static) -> usize {
    use std::sync::Arc;
    use std::sync::atomic::AtomicUsize;

    let install = ENGINE_INSTALL.load(Ordering::Acquire);
    let got_in = Arc::new(AtomicUsize::new(usize::MAX));
    let page = Arc::new(AtomicUsize::new(0));
    let mut handle = Some(std::thread::spawn({
        let (got_in, page) = (got_in.clone(), page.clone());
        move || {
            caller();
            got_in.store(page.load(Ordering::Acquire), Ordering::Release);
        }
    }));
    let mut first = true;
    for n in 1..=20 {
        super::with_persistent_engine_for(install, |_| {
            page.store(n, Ordering::Release);
            if first {
                first = false;
                while super::ENGINE_WAITERS.load(Ordering::Acquire) == 0 {
                    std::thread::yield_now();
                }
            }
        });
        super::yield_to_waiters();
        if n == 1 {
            assert_eq!(
                super::ENGINE_WAITERS.load(Ordering::Acquire),
                0,
                "the pass returned from its yield with a caller still queued"
            );
        }
        // A caller past the lock but not yet returned is waiting on the scheduler, not the pass,
        // so the next page waits for it to finish or queue again, never for a clock.
        while got_in.load(Ordering::Acquire) == usize::MAX
            && super::ENGINE_WAITERS.load(Ordering::Acquire) == 0
            && !handle.as_ref().is_some_and(|h| h.is_finished())
        {
            std::thread::yield_now();
        }
        if got_in.load(Ordering::Acquire) != usize::MAX {
            handle.take().unwrap().join().unwrap();
            break;
        }
    }
    if let Some(handle) = handle {
        handle.join().unwrap();
    }
    got_in.load(Ordering::Acquire)
}

#[test]
fn a_background_pass_lets_a_queued_blocking_caller_in_within_two_pages() {
    let _guard = serial_global_state();
    let _tmp = init_global_engine("yield-blocking.db");

    let page = page_the_caller_gets_in(|| {
        super::with_persistent_engine(|_| ());
    });

    assert!(page <= 2, "the caller waited until page {page}");
}

#[test]
fn a_background_pass_lets_open_if_closed_in_within_two_pages() {
    let _guard = serial_global_state();
    let tmp = init_global_engine("yield-open.db");
    let path = tmp
        .path()
        .join("yield-open.db")
        .to_string_lossy()
        .into_owned();

    let page = page_the_caller_gets_in(move || {
        crate::persistence::persistent_engine_ffi::open_if_closed(path, false);
    });

    assert!(page <= 2, "the caller waited until page {page}");
}
