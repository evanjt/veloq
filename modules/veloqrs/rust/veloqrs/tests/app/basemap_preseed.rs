//! The pinned offline base: the ground an athlete's own regions need, fetched
//! once and evicted last.
//!
//! Scenario: a fresh install syncs a library and the radio goes off before any
//! map is opened, so nothing has ever browsed a tile into the store.
//! Expected behaviour: the world and every region the athlete rides in draw
//! from disk, the set never outgrows its budget, and a pan somewhere else
//! cannot cost the athlete the ground they downloaded.

use std::time::Duration;

use httpmock::prelude::*;
use tempfile::TempDir;
use veloqrs::Bounds;
use veloqrs::basemap::{
    GROUND_BUDGET_BYTES, GROUND_ZOOMS, PreseedSource, TileFetcher, TileStore, plan_preseed,
    seed_preseed, seed_preseed_until, seed_ranked_preseed,
};

const VECTOR: &str = "openmaptiles";
const GROUND: &str = "ne2_shaded";

fn store() -> (TileStore, TempDir) {
    let tmp = TempDir::new().expect("tempdir");
    (TileStore::new(tmp.path().join("basemap-tiles")), tmp)
}

fn bytes(n: usize, fill: u8) -> Vec<u8> {
    vec![fill; n]
}

/// A box over the Bernese Oberland, which is one tile at every zoom the ground
/// pre-seed covers.
fn home() -> Bounds {
    Bounds {
        min_lat: 46.55,
        max_lat: 46.75,
        min_lng: 7.55,
        max_lng: 7.85,
    }
}

fn sources(base: &str) -> Vec<PreseedSource> {
    vec![
        PreseedSource {
            name: VECTOR.to_string(),
            template: format!("{base}/planet/{{z}}/{{x}}/{{y}}.pbf"),
            ext: "pbf".to_string(),
            zooms: GROUND_ZOOMS,
        },
        PreseedSource {
            name: GROUND.to_string(),
            template: format!("{base}/ne2sr/{{z}}/{{x}}/{{y}}.png"),
            ext: "png".to_string(),
            zooms: GROUND_ZOOMS,
        },
    ]
}

fn fetcher() -> TileFetcher {
    TileFetcher::new(Duration::ZERO).expect("fetcher")
}

#[test]
fn a_failed_ranked_refresh_keeps_the_previous_offline_pins() {
    // A source of its own: the 503 holds it process-wide, and the suite runs
    // its tests on threads of one process.
    let server = MockServer::start();
    server.mock(|when, then| {
        when.method(GET);
        then.status(503);
    });
    let (store, _tmp) = store();
    store
        .put("terrain-offline", 8, 2, 3, "png", &bytes(100, 9), true)
        .unwrap();
    let plan = vec![veloqrs::basemap::PlannedTile {
        source: "terrain-offline".into(),
        z: 8,
        x: 4,
        y: 5,
        url: format!("{}/missing", server.base_url()),
        ext: "png".into(),
    }];

    let outcome = veloqrs::runtime::block_on(seed_ranked_preseed(
        &store,
        &fetcher(),
        &plan,
        200,
        "terrain-offline",
    ));

    assert_eq!(outcome.failed, 1);
    store
        .put("terrain-offline", 9, 6, 7, "png", &bytes(100, 1), false)
        .unwrap();
    store.evict_to(100).unwrap();
    assert_eq!(store.get("terrain-offline", 8, 2, 3), Some(bytes(100, 9)));
}

// ============================================================================
// The plan
// ============================================================================

// ============================================================================
// The seed
// ============================================================================

#[test]
fn a_seeded_tile_reads_back_from_disk_with_the_radio_off() {
    let server = MockServer::start();
    server.mock(|when, then| {
        when.method(GET);
        then.status(200).body(bytes(128, 9));
    });
    let (store, _tmp) = store();
    let planned = plan_preseed(&[home()], &sources(&server.base_url()));

    let outcome = veloqrs::runtime::block_on(seed_preseed(
        &store,
        &fetcher(),
        &planned,
        GROUND_BUDGET_BYTES,
    ));

    assert_eq!(outcome.fetched as usize, planned.len());
    assert_eq!(outcome.failed, 0);
    assert!(!outcome.stopped_at_budget);
    for tile in &planned {
        assert_eq!(
            store.get(&tile.source, tile.z, tile.x, tile.y),
            Some(bytes(128, 9)),
            "{} {}/{}/{} is not on disk",
            tile.source,
            tile.z,
            tile.x,
            tile.y
        );
    }
}

#[test]
fn a_cancel_after_the_first_tile_leaves_the_rest_unfetched() {
    let server = MockServer::start();
    let any = server.mock(|when, then| {
        when.method(GET);
        then.status(200).body(bytes(128, 9));
    });
    let (store, _tmp) = store();
    let planned = plan_preseed(&[home()], &sources(&server.base_url()));
    assert!(planned.len() > 1);
    // Set from the start, the stop is read before the first tile; clear it
    // after the first one lands by seeding the first tile alone, then the rest.
    let stop = std::sync::atomic::AtomicBool::new(false);
    let first = veloqrs::runtime::block_on(seed_preseed_until(
        &store,
        &fetcher(),
        &planned[..1],
        GROUND_BUDGET_BYTES,
        &stop,
    ));
    assert_eq!(first.fetched, 1);
    stop.store(true, std::sync::atomic::Ordering::SeqCst);
    let rest = veloqrs::runtime::block_on(seed_preseed_until(
        &store,
        &fetcher(),
        &planned,
        GROUND_BUDGET_BYTES,
        &stop,
    ));
    assert!(rest.cancelled);
    assert_eq!(rest.fetched, 0);
    assert_eq!(any.hits(), 1, "no tile was asked for after the cancel");
    assert_eq!(
        store.get(&planned[1].source, planned[1].z, planned[1].x, planned[1].y),
        None
    );
}

// ============================================================================
// A segment change
// ============================================================================

#[test]
fn a_superseded_tile_keeps_serving_when_the_fresh_fetch_fails() {
    let server = MockServer::start();
    server.mock(|when, then| {
        when.method(GET);
        then.status(500).body("no tile");
    });
    let (store, _tmp) = store();
    let planned = plan_preseed(&[home()], &sources(&server.base_url()));
    let held = &planned[0];
    store
        .put(
            &held.source,
            held.z,
            held.x,
            held.y,
            &held.ext,
            &bytes(64, 3),
            true,
        )
        .expect("put");
    store.supersede(&held.source).expect("supersede");

    let outcome = veloqrs::runtime::block_on(seed_preseed(
        &store,
        &fetcher(),
        &planned,
        GROUND_BUDGET_BYTES,
    ));

    assert_eq!(outcome.failed as usize, planned.len());
    assert_eq!(
        store.get(&held.source, held.z, held.x, held.y),
        Some(bytes(64, 3)),
        "a failed fetch cost the athlete the tile they had"
    );
}

#[test]
fn a_sidecar_written_before_supersession_loads_with_its_pins_intact() {
    let (store, tmp) = store();
    store
        .put(VECTOR, 2, 1, 1, "pbf", &bytes(64, 1), true)
        .unwrap();
    store.flush().unwrap();
    let sidecar = tmp
        .path()
        .join("basemap-tiles")
        .join(VECTOR)
        .join("index.json");
    let body = std::fs::read_to_string(&sidecar).unwrap();
    let mut json: serde_json::Value = serde_json::from_str(&body).unwrap();
    for entry in json["entries"].as_object_mut().unwrap().values_mut() {
        entry.as_object_mut().unwrap().remove("superseded");
    }
    std::fs::write(&sidecar, serde_json::to_vec(&json).unwrap()).unwrap();

    let reopened = TileStore::new(tmp.path().join("basemap-tiles"));
    assert_eq!(reopened.pin(VECTOR, 2, 1, 1), Some(64));
    assert_eq!(reopened.size_of(VECTOR), 64);
    reopened.supersede(VECTOR).unwrap();
    assert_eq!(reopened.pin(VECTOR, 2, 1, 1), None);
}

// ============================================================================
// What the pin is for
// ============================================================================

// ============================================================================
// A segment change with no sync behind it
// ============================================================================
