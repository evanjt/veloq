//! The storage readout counts the originals the engine keeps.

use super::cache_screen_data;
use crate::persistence::PersistentEngine;
use crate::persistence::originals::{drop_original, keep_original, originals_bytes};

fn engine() -> (tempfile::TempDir, PersistentEngine) {
    let dir = tempfile::TempDir::new().unwrap();
    let path = dir.path().join("routes.db");
    let engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
    (dir, engine)
}

/// Scenario: two originals are kept, then one is dropped.
///
/// Expected behaviour: the readout carries the bytes the originals owner
/// reports, none for an empty library, and follows a drop.
#[test]
fn the_storage_read_carries_the_bytes_the_originals_take() {
    let (_dir, engine) = engine();
    assert_eq!(
        cache_screen_data(&engine.db).unwrap().original_store_bytes,
        0.0
    );

    let body: Vec<u8> = (0..4096u32)
        .map(|n| (n.wrapping_mul(2_654_435_761) >> 24) as u8)
        .collect();
    keep_original(
        &engine.db,
        "src-a",
        crate::persistence::SourceKind::Files,
        "fit",
        &body,
        1,
    )
    .unwrap();
    keep_original(
        &engine.db,
        "src-b",
        crate::persistence::SourceKind::Files,
        "fit",
        &body,
        2,
    )
    .unwrap();

    let both = originals_bytes(&engine.db).unwrap();
    assert!(both > 0);
    assert_eq!(
        cache_screen_data(&engine.db).unwrap().original_store_bytes,
        both as f64
    );

    drop_original(&engine.db, "src-a").unwrap();
    let one = originals_bytes(&engine.db).unwrap();
    assert!(one < both);
    assert_eq!(
        cache_screen_data(&engine.db).unwrap().original_store_bytes,
        one as f64
    );
}

/// Scenario: a library keeps one original of known stored size.
///
/// Expected behaviour: the original files figure is that stored size, and
/// original files plus working data is the size of the library file.
#[test]
fn original_files_and_working_data_sum_to_the_library_size() {
    let (_dir, engine) = engine();
    let empty = cache_screen_data(&engine.db).unwrap();
    assert_eq!(empty.original_store_bytes, 0.0);
    assert!(empty.working_data_bytes > 0.0);

    let body: Vec<u8> = (0..65_536u32)
        .map(|n| (n.wrapping_mul(2_654_435_761) >> 24) as u8)
        .collect();
    keep_original(
        &engine.db,
        "src-a",
        crate::persistence::SourceKind::Files,
        "fit",
        &body,
        1,
    )
    .unwrap();
    let stored = originals_bytes(&engine.db).unwrap() as f64;
    let cache = cache_screen_data(&engine.db).unwrap();
    assert_eq!(cache.original_store_bytes, stored);

    let pages: i64 = engine
        .db
        .query_row("PRAGMA page_count", [], |r| r.get(0))
        .unwrap();
    let page_size: i64 = engine
        .db
        .query_row("PRAGMA page_size", [], |r| r.get(0))
        .unwrap();
    assert_eq!(
        cache.original_store_bytes + cache.working_data_bytes,
        (pages * page_size) as f64
    );
}
