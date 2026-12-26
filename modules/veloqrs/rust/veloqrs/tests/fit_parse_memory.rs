//! What reading a strength or swim FIT file costs in live memory.
//!
//! Scenario: a session message of 255 one-byte fields, repeated twenty thousand
//! times, so almost every field is one the profile does not name.
//! Expected behaviour: each reader keeps only the messages it reads and drops
//! the unnamed fields, so the peak stays a small multiple of the file.

use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::Cell;

use veloqrs::fit::parse::{
    parse_fit_pool_swim, parse_fit_recording, parse_fit_set_sides, parse_fit_strength_sets,
    parse_fit_watch_lift, strength_weight_unit,
};
use veloqrs::fit::read_workout_steps;

thread_local! {
    static LIVE_BYTES: Cell<isize> = const { Cell::new(0) };
    static PEAK_BYTES: Cell<isize> = const { Cell::new(0) };
}

fn add_bytes(delta: isize) {
    let _ = LIVE_BYTES.try_with(|live| {
        let now = live.get() + delta;
        live.set(now);
        let _ = PEAK_BYTES.try_with(|peak| peak.set(peak.get().max(now)));
    });
}

struct Counting;

#[allow(
    unsafe_code,
    reason = "the counting allocator is an unsafe impl of GlobalAlloc"
)]
unsafe impl GlobalAlloc for Counting {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        add_bytes(layout.size() as isize);
        unsafe { System.alloc(layout) }
    }
    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        add_bytes(-(layout.size() as isize));
        unsafe { System.dealloc(ptr, layout) }
    }
    unsafe fn realloc(&self, ptr: *mut u8, layout: Layout, new_size: usize) -> *mut u8 {
        add_bytes(new_size as isize - layout.size() as isize);
        unsafe { System.realloc(ptr, layout, new_size) }
    }
}

#[global_allocator]
static ALLOCATOR: Counting = Counting;

/// The most memory live above the starting point while `work` runs.
fn peak_during(work: impl FnOnce()) -> isize {
    let start = LIVE_BYTES.with(Cell::get);
    PEAK_BYTES.with(|peak| peak.set(start));
    work();
    PEAK_BYTES.with(Cell::get) - start
}

#[test]
fn every_fit_reader_keeps_memory_near_the_file_size() {
    // Message 18 is the session message.
    let file = veloq_import::testkit::wide_fit(18, 255, 20_000);
    // Message 27 is the workout step message.
    let steps = veloq_import::testkit::wide_fit(27, 255, 20_000);
    let readers: [(&str, &[u8], Box<dyn Fn(&[u8])>); 7] = [
        (
            "watch lift",
            &file,
            Box::new(|f| drop(parse_fit_watch_lift(f))),
        ),
        (
            "sets",
            &file,
            Box::new(|f| drop(parse_fit_strength_sets(f))),
        ),
        ("sides", &file, Box::new(|f| drop(parse_fit_set_sides(f)))),
        ("unit", &file, Box::new(|f| drop(strength_weight_unit(f)))),
        (
            "recording",
            &file,
            Box::new(|f| drop(parse_fit_recording(f))),
        ),
        (
            "pool swim",
            &file,
            Box::new(|f| drop(parse_fit_pool_swim(f))),
        ),
        ("workout", &steps, Box::new(|f| drop(read_workout_steps(f)))),
    ];
    for (name, data, read) in readers {
        let size = data.len() as isize;
        let peak = peak_during(|| read(data));
        assert!(
            peak < 4 * size,
            "{name}: {peak} bytes live for a {size}-byte file"
        );
    }
}
