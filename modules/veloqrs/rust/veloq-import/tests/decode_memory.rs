//! A FIT file is read in memory proportional to its size, whatever its
//! messages hold: a definition of many fields the profile does not know, then
//! thousands of messages of zeros, must not build a field per byte.

use std::alloc::{GlobalAlloc, Layout, System};
use std::sync::atomic::{AtomicUsize, Ordering};

use veloq_import::fit;
use veloq_import::testkit::wide_fit;

struct Counting;

static LIVE: AtomicUsize = AtomicUsize::new(0);
static PEAK: AtomicUsize = AtomicUsize::new(0);

unsafe impl GlobalAlloc for Counting {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        let now = LIVE.fetch_add(layout.size(), Ordering::Relaxed) + layout.size();
        PEAK.fetch_max(now, Ordering::Relaxed);
        unsafe { System.alloc(layout) }
    }
    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        LIVE.fetch_sub(layout.size(), Ordering::Relaxed);
        unsafe { System.dealloc(ptr, layout) }
    }
}

#[global_allocator]
static ALLOCATOR: Counting = Counting;

/// The most memory live above the starting point while `work` runs.
fn peak_during(work: impl FnOnce()) -> usize {
    let start = LIVE.load(Ordering::Relaxed);
    PEAK.store(start, Ordering::Relaxed);
    work();
    PEAK.load(Ordering::Relaxed) - start
}

/// Scenario: 255 one-byte fields in a message the profile does not name, and
/// again in `record`, where all but a few are unknown fields.
/// Expected behaviour: the peak stays within a small multiple of the file.
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
#[test]
fn a_file_of_unknown_fields_is_read_in_memory_near_its_size() {
    for message in [60_000u16, 20] {
        let file = wide_fit(message, 255, 8_000);
        let peak = peak_during(|| {
            let _ = fit::parse_fit_activity(&file);
        });
        assert!(
            peak < 4 * file.len(),
            "message {message}: {peak} bytes live for a {}-byte file",
            file.len()
        );
    }
}
