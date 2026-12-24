//! A GeoJSON export feature is written straight to its writer, without a JSON
//! tree per coordinate, and its bytes stay what the export has always written.
//!
//! Run: `cargo test --test geojson_feature -p veloqrs`

use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::Cell;
use tracematch::GpsPoint;
use veloqrs::persistence::{GeoJsonFeature, write_geojson_feature};

// ------------------------------------------------------------ allocator

// Counted per thread, so the other tests of this file running in parallel do
// not reach the measurement. Const-initialised and Drop-free, so the counter
// itself never allocates.
thread_local! {
    static LIVE_BYTES: Cell<isize> = const { Cell::new(0) };
    static PEAK_BYTES: Cell<isize> = const { Cell::new(0) };
    static ALLOCATIONS: Cell<usize> = const { Cell::new(0) };
}

fn add_bytes(delta: isize) {
    let _ = LIVE_BYTES.try_with(|live| {
        live.set(live.get() + delta);
        let _ = PEAK_BYTES.try_with(|peak| peak.set(peak.get().max(live.get())));
    });
}

fn count_allocation() {
    let _ = ALLOCATIONS.try_with(|n| n.set(n.get() + 1));
}

struct Counting;

#[allow(
    unsafe_code,
    reason = "the counting allocator is an unsafe impl of GlobalAlloc"
)]
unsafe impl GlobalAlloc for Counting {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        count_allocation();
        add_bytes(layout.size() as isize);
        unsafe { System.alloc(layout) }
    }
    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        add_bytes(-(layout.size() as isize));
        unsafe { System.dealloc(ptr, layout) }
    }
    unsafe fn realloc(&self, ptr: *mut u8, layout: Layout, new_size: usize) -> *mut u8 {
        count_allocation();
        add_bytes(new_size as isize - layout.size() as isize);
        unsafe { System.realloc(ptr, layout, new_size) }
    }
}

#[global_allocator]
static ALLOCATOR: Counting = Counting;

// ------------------------------------------------------------ fixtures

fn pt(lat: f64, lng: f64) -> GpsPoint {
    GpsPoint {
        latitude: lat,
        longitude: lng,
        elevation: None,
    }
}

fn feature(points: &[GpsPoint]) -> GeoJsonFeature<'_> {
    GeoJsonFeature {
        id: "lantern-7",
        name: "Harbour \"loop\"",
        sport: "Ride",
        date: Some("2026-03-14T07:30:00"),
        distance: Some(12_345.5),
        moving_time: Some(2_400),
        trimmed: false,
        points,
    }
}

fn written(feature: &GeoJsonFeature) -> String {
    let mut out = Vec::new();
    let n = write_geojson_feature(&mut out, feature).expect("write");
    assert_eq!(
        n,
        out.len() as u64,
        "the returned count is the bytes written"
    );
    String::from_utf8(out).expect("utf-8")
}

// ------------------------------------------------------------ tests

/// The keys come out sorted, as the export has always written them, and a
/// point with a non-finite coordinate is left out of the line.
#[test]
fn a_feature_keeps_the_bytes_the_export_has_always_written() {
    let points = vec![
        pt(-33.5, 151.25),
        pt(f64::NAN, 151.0),
        pt(-33.000001, 151.123456),
        pt(-34.0, f64::INFINITY),
    ];
    assert_eq!(
        written(&feature(&points)),
        concat!(
            r#"{"geometry":{"coordinates":[[151.25,-33.5],[151.123456,-33.000001]],"type":"LineString"},"#,
            r#""properties":{"date":"2026-03-14T07:30:00","distance":12345.5,"id":"lantern-7","#,
            r#""movingTime":2400,"name":"Harbour \"loop\"","sport":"Ride","trimmed":false},"#,
            r#""type":"Feature"}"#,
        )
    );
}

/// Zero is a measurement and an unknown is not, so the two read apart.
#[test]
fn an_unknown_date_and_figures_are_null_and_a_zero_stays_zero() {
    let points = vec![pt(1.0, 2.0)];
    let mut f = feature(&points);
    f.date = None;
    f.distance = None;
    f.moving_time = None;
    assert_eq!(
        written(&f),
        concat!(
            r#"{"geometry":{"coordinates":[[2.0,1.0]],"type":"LineString"},"#,
            r#""properties":{"date":null,"distance":null,"id":"lantern-7","movingTime":null,"#,
            r#""name":"Harbour \"loop\"","sport":"Ride","trimmed":false},"type":"Feature"}"#,
        )
    );
    f.distance = Some(0.0);
    f.moving_time = Some(0);
    f.trimmed = true;
    let zero = written(&f);
    assert!(zero.contains(r#""distance":0.0"#), "{zero}");
    assert!(zero.contains(r#""movingTime":0,"#), "{zero}");
    assert!(zero.contains(r#""trimmed":true"#), "{zero}");
}
