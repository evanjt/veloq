//! The Rust-owned basemap tile store: one `<source>/<z>/<x>/<y>.<ext>` tree
//! that Rust can enumerate, size, evict from and pre-seed.
//!
//! Scenario: the basemap bytes used to live in three per-origin Cache API
//! buckets inside the map page, so nothing outside the WebView could see them.
//! Expected behaviour: every one of those questions is answerable from Rust
//! with the radio off, the pre-seeded base is the last thing evicted, and a
//! killed write leaves neither a truncated tile nor an unreadable index.

use tempfile::TempDir;
use veloqrs::basemap::TileStore;

const GROUND: &str = "ground";
const VECTOR: &str = "vector";
const DEM: &str = "terrain-dem";

fn store() -> (TileStore, TempDir) {
    let tmp = TempDir::new().expect("tempdir");
    (TileStore::new(tmp.path().join("basemap-tiles")), tmp)
}

fn bytes(n: usize, fill: u8) -> Vec<u8> {
    vec![fill; n]
}

// ============================================================================
// The tree
// ============================================================================

#[test]
fn a_stored_tile_reads_back_byte_for_byte() {
    let (store, _tmp) = store();
    let tile = bytes(64, 7);

    store
        .put(GROUND, 12, 2048, 1362, "jpg", &tile, false)
        .expect("put");

    assert_eq!(store.get(GROUND, 12, 2048, 1362), Some(tile));
}

/// Scenario: a power loss left a stored tile's file empty.
///
/// Expected behaviour: the store answers a miss for it, from a read, a pin and
/// a rebuilt index alike, so the tile is fetched again rather than served blank.
#[test]
fn a_tile_whose_file_was_left_empty_is_a_miss_everywhere() {
    let (store, tmp) = store();
    store
        .put(GROUND, 12, 5, 6, "jpg", &bytes(64, 7), false)
        .expect("put");
    store
        .put(GROUND, 12, 5, 7, "jpg", &bytes(64, 7), false)
        .expect("put");
    let tree = tmp
        .path()
        .join("basemap-tiles")
        .join(GROUND)
        .join("12")
        .join("5");
    std::fs::write(tree.join("6.jpg"), []).expect("emptied");
    std::fs::write(tree.join("7.jpg"), []).expect("emptied");

    assert_eq!(store.pin(GROUND, 12, 5, 6), None);
    assert_eq!(store.get(GROUND, 12, 5, 7), None);
    store
        .put(GROUND, 12, 5, 7, "jpg", &bytes(8, 1), false)
        .expect("refetched");
    assert_eq!(store.get(GROUND, 12, 5, 7), Some(bytes(8, 1)));

    std::fs::write(tree.join("6.jpg"), []).expect("emptied");
    std::fs::remove_file(
        tmp.path()
            .join("basemap-tiles")
            .join(GROUND)
            .join("index.json"),
    )
    .ok();
    let reopened = TileStore::new(tmp.path().join("basemap-tiles"));
    assert_eq!(reopened.get(GROUND, 12, 5, 6), None);
    assert_eq!(reopened.get(GROUND, 12, 5, 7), Some(bytes(8, 1)));
}

// ============================================================================
// Size
// ============================================================================

// ============================================================================
// Satellite imagery is held in memory only
// ============================================================================

// ============================================================================
// Eviction
// ============================================================================

#[test]
fn eviction_scrubs_every_opportunistic_tile_before_it_touches_the_pre_seed() {
    let (store, _tmp) = store();
    store
        .put(VECTOR, 2, 0, 0, "pbf", &bytes(100, 1), true)
        .expect("pinned put");
    store
        .put(VECTOR, 5, 0, 1, "pbf", &bytes(100, 2), false)
        .expect("put b");
    store
        .put(VECTOR, 5, 0, 2, "pbf", &bytes(100, 3), false)
        .expect("put c");

    // The pinned tile is the oldest by read order, so only pinning can save it.
    let removed = store.evict_to(100).expect("evict");

    assert_eq!(removed, 2);
    assert!(
        store.get(VECTOR, 2, 0, 0).is_some(),
        "the pre-seed outlives both"
    );
    assert!(store.get(VECTOR, 5, 0, 1).is_none());
    assert!(store.get(VECTOR, 5, 0, 2).is_none());
}

#[test]
fn one_pool_evicts_the_oldest_bytes_wherever_they_sit_and_spares_the_pre_seed() {
    let (store, _tmp) = store();
    // 60 units across three sources, the oldest read in the source that is
    // otherwise quietest, so a per-source share would have spared it.
    store
        .put(VECTOR, 5, 0, 0, "pbf", &bytes(10, 1), true)
        .expect("put pinned");
    store
        .put(GROUND, 5, 0, 0, "jpg", &bytes(10, 2), false)
        .expect("put oldest");
    store
        .put(DEM, 5, 0, 0, "png", &bytes(25, 3), false)
        .expect("put");
    store
        .put(VECTOR, 5, 0, 1, "pbf", &bytes(15, 4), false)
        .expect("put");
    assert_eq!(store.size(), 60);

    // Everything but the lone ground tile is read again, so it is the oldest.
    assert!(store.get(DEM, 5, 0, 0).is_some());
    assert!(store.get(VECTOR, 5, 0, 1).is_some());

    let removed = store.evict_to(50).expect("evict");

    assert_eq!(removed, 1);
    assert_eq!(store.size(), 50);
    assert!(
        store.get(GROUND, 5, 0, 0).is_none(),
        "the least recently read tile goes, whichever source holds it"
    );
    assert!(
        store.get(VECTOR, 5, 0, 0).is_some(),
        "the pinned pre-seed is not touched while anything else is left"
    );
}

// ============================================================================
// Clear
// ============================================================================

#[test]
fn clear_empties_every_source_including_the_pinned_pre_seed() {
    let (store, _tmp) = store();
    store
        .put(VECTOR, 2, 0, 0, "pbf", &bytes(100, 1), true)
        .expect("put");
    store
        .put(GROUND, 5, 0, 0, "jpg", &bytes(100, 2), false)
        .expect("put");

    let removed = store.clear().expect("clear");

    assert_eq!(removed, 2);
    assert_eq!(store.size(), 0);
    assert!(store.get(VECTOR, 2, 0, 0).is_none());
    assert!(store.get(GROUND, 5, 0, 0).is_none());
}

#[test]
fn clearing_every_unpinned_tile_keeps_the_pre_seed_across_sources_and_a_reopen() {
    let (store, tmp) = store();
    store
        .put(VECTOR, 5, 0, 0, "pbf", &bytes(100, 1), false)
        .expect("put");
    store
        .put(VECTOR, 5, 0, 1, "pbf", &bytes(40, 2), true)
        .expect("put");
    store
        .put(GROUND, 5, 0, 0, "jpg", &bytes(200, 3), false)
        .expect("put");
    store
        .put(GROUND, 5, 0, 1, "jpg", &bytes(60, 4), true)
        .expect("put");
    store
        .put(DEM, 5, 0, 0, "png", &bytes(30, 5), false)
        .expect("put");

    assert_eq!(store.clear_all_opportunistic().expect("clear"), 3);

    assert_eq!(store.size(), 100);
    assert!(store.get(VECTOR, 5, 0, 0).is_none());
    assert!(store.get(VECTOR, 5, 0, 1).is_some());
    assert!(store.get(GROUND, 5, 0, 0).is_none());
    assert!(store.get(GROUND, 5, 0, 1).is_some());
    assert!(store.get(DEM, 5, 0, 0).is_none());

    store.flush().expect("flush");
    let reopened = TileStore::new(tmp.path().join("basemap-tiles"));
    assert_eq!(reopened.size(), 100);
    assert!(reopened.get(GROUND, 5, 0, 1).is_some());
    assert!(reopened.get(GROUND, 5, 0, 0).is_none());
}

// ============================================================================
// Surviving a partial write
// ============================================================================

#[test]
fn a_truncated_index_is_rebuilt_from_the_tree_rather_than_read_as_empty() {
    let tmp = TempDir::new().expect("tempdir");
    let root = tmp.path().join("basemap-tiles");
    {
        let store = TileStore::new(&root);
        store
            .put(VECTOR, 5, 0, 0, "pbf", &bytes(100, 1), false)
            .expect("put");
        store
            .put(VECTOR, 5, 0, 1, "pbf", &bytes(200, 2), false)
            .expect("put");
        store.flush().expect("flush");
    }

    let index = root.join(VECTOR).join("index.json");
    assert!(
        index.exists(),
        "the sidecar index is written beside the tree"
    );
    std::fs::write(&index, b"{\"version\":1,\"entr").expect("truncate the index");

    let reopened = TileStore::new(&root);

    assert_eq!(
        reopened.size_of(VECTOR),
        300,
        "the bytes on disk are still counted"
    );
    assert_eq!(reopened.get(VECTOR, 5, 0, 0), Some(bytes(100, 1)));
    assert_eq!(
        reopened.evict_to(0).expect("evict"),
        2,
        "and are still evictable"
    );
}

#[test]
fn a_pinned_tile_reaches_the_sidecar_before_the_put_returns() {
    let (store, _tmp) = store();
    store
        .put(VECTOR, 2, 0, 0, "pbf", &bytes(100, 1), true)
        .expect("put");

    // Read the sidecar off disk rather than through the store: nothing in a
    // plain tree records pinning, so a kill before the next flush would demote
    // the pre-seed and evict it ahead of everything it was meant to outlive.
    let sidecar = std::fs::read_to_string(store.root().join(VECTOR).join("index.json"))
        .expect("the sidecar is on disk already");

    assert!(
        sidecar.contains("\"2/0/0\""),
        "the pinned tile is missing: {}",
        sidecar
    );
    assert!(
        sidecar.contains("\"pinned\":true"),
        "the pin is missing: {}",
        sidecar
    );
}

// ============================================================================
// Fetching, on its own client and its own pace
// ============================================================================

// ============================================================================
// Encoding on the wire and on disk
// ============================================================================

// ============================================================================

// ============================================================================
// Concurrency
// ============================================================================

/// Scenario: a map pan asks for dozens of tiles at once and the native
/// transport answers each on its own WebView thread. `get` used to hold the
/// store's one mutex, which covers every source, across the file read, so
/// every one of those threads queued behind whichever read held it.
///
/// Expected behaviour: a read that cannot finish blocks nobody else. The
/// blocked read here is a FIFO that is open for writing and never written to,
/// which `std::fs::read` waits on, so this is deterministic rather than a
/// timing margin. The test knows the blocked read is under way because a
/// non-blocking open for writing is refused until a reader is waiting at the
/// other end.
#[cfg(unix)]
// ============================================================================
// The read clock across a restart
// ============================================================================

// ============================================================================
// The budget the athlete set
// ============================================================================

// ============================================================================
// Counters
// ============================================================================

// ============================================================================
// Writers fenced against a supersede
// ============================================================================
#[test]
fn a_put_at_the_ceiling_evicts_to_a_low_water_mark_and_the_next_puts_evict_nothing() {
    let (store, _tmp) = store();
    let budget = 10_000;
    store.set_budget(budget).expect("budget");
    let mut y = 0;
    while store.size() + 100 <= budget {
        store
            .put(GROUND, 12, 1, y, "jpg", &bytes(100, 1), false)
            .expect("put");
        y += 1;
    }
    assert_eq!(store.size(), budget);

    store
        .put(GROUND, 12, 1, y, "jpg", &bytes(100, 1), false)
        .expect("put over");
    let after = store.size();
    assert!(
        after < budget - budget / 20,
        "evicted to a low-water mark, not the ceiling: {after}"
    );

    let writes = store.sidecar_writes();
    for i in 1..=5 {
        store
            .put(GROUND, 12, 1, y + i, "jpg", &bytes(100, 1), false)
            .expect("put");
    }
    assert!(store.size() <= budget);
    assert!(
        store.sidecar_writes() <= writes + 1,
        "the next puts rewrote the sidecar {} times",
        store.sidecar_writes() - writes
    );
}

#[test]
fn a_hundred_batched_pins_write_at_most_five_sidecars_and_survive_a_reopen() {
    let (store, tmp) = store();
    for y in 0..100 {
        store
            .put(GROUND, 12, 1, y, "jpg", &bytes(10, 1), false)
            .expect("put");
    }
    store.flush().expect("flush");
    let before = store.sidecar_writes();
    for y in 0..100 {
        assert_eq!(store.pin(GROUND, 12, 1, y), Some(10));
    }
    store.flush().expect("flush");
    let writes = store.sidecar_writes() - before;
    assert!(writes <= 5, "100 pins wrote {writes} sidecars");
    drop(store);

    let reopened = TileStore::new(tmp.path().join("basemap-tiles"));
    for y in 100..200 {
        reopened
            .put(GROUND, 12, 1, y, "jpg", &bytes(10, 1), false)
            .expect("put");
    }
    reopened.set_budget(1_000).expect("budget");
    for y in 0..100 {
        assert!(reopened.get(GROUND, 12, 1, y).is_some(), "pin {y} survived");
    }
}
