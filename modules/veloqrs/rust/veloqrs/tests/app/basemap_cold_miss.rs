//! Scenario: a pan over new ground asks for two dozen tiles the store does not
//! hold. The WebView's interceptor runs on a small fixed pool, so a miss that
//! holds its thread for the whole upstream fetch puts the pan's misses on the
//! wire a few at a time.
//!
//! Expected behaviour: the store answers a miss at once and the fetch runs on
//! the engine's own runtime, completing later. A host that answers 429 or 503
//! fails that one tile, and every miss for its source in the next few seconds
//! is answered with the same status without asking it again, so the page's
//! throttle backoff still sees the refusal.

use httpmock::prelude::*;
use std::sync::mpsc;
use std::time::Duration;
use tempfile::TempDir;
use veloqrs::basemap::{TileLookup, lookup_tile, set_path, set_template};

fn store_at(tmp: &TempDir) {
    set_path(
        tmp.path()
            .join("basemap-tiles")
            .to_string_lossy()
            .into_owned(),
    );
}

fn spawn_and_wait(lookup: TileLookup) -> Result<Vec<u8>, u16> {
    let TileLookup::Miss(miss) = lookup else {
        panic!("expected a miss to fetch");
    };
    let (tx, rx) = mpsc::channel();
    miss.spawn(move |result| {
        let _ = tx.send(result);
    });
    rx.recv_timeout(Duration::from_secs(10))
        .expect("a spawned miss always completes")
}

/// Both platforms read tiles through the lookup, the fetched miss and the hit
/// after it alike, and a tile handed to the map still compressed renders
/// blank.
#[test]
fn a_tile_the_host_gzipped_reaches_the_page_decoded_on_the_miss_and_the_hit() {
    use std::io::Write;
    let _serial = super::serial_state();
    let tile = b"\x1avector-tile-layers-vector-tile-layers-vector-tile-layers".to_vec();
    let mut encoder = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
    encoder.write_all(&tile).expect("gzip");
    let sent = encoder.finish().expect("gzip");
    let host = MockServer::start();
    host.mock(|when, then| {
        when.method(GET).path("/14/8000/5000.pbf");
        then.status(200)
            .header("content-encoding", "gzip")
            .body(sent.clone());
    });
    let tmp = TempDir::new().expect("tempdir");
    store_at(&tmp);
    set_template("gzip-vector".to_string(), host.url("/{z}/{x}/{y}.pbf"));

    assert_eq!(
        spawn_and_wait(lookup_tile("gzip-vector", 14, 8000, 5000)),
        Ok(tile.clone())
    );
    match lookup_tile("gzip-vector", 14, 8000, 5000) {
        TileLookup::Ready(bytes) => assert_eq!(bytes, tile),
        _ => panic!("a fetched tile is kept and served from the store"),
    }
    assert_eq!(
        veloqrs::basemap::store()
            .expect("store")
            .size_of("gzip-vector"),
        sent.len() as u64
    );
}
