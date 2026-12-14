//! Scenario: the elevation backfill's batch, driven over a source that records
//! what it was asked, once for each of its three asks.
//!
//! Expected behaviour: each track costs one call, naming the activity by the id
//! a connected holder gives it, on the sweep lane, and the answer stays filed
//! under the local key. A track no connected holder names costs no call.

use super::*;
use crate::net::recording_source::{RecordingSource, asked};
use std::collections::HashMap;

fn upstream() -> HashMap<String, String> {
    HashMap::from([("k1".to_string(), "u1".to_string())])
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn each_ask_is_one_call_by_the_upstream_id_on_the_sweep_lane() {
    for (ask, expected) in [
        (Ask::Elevation, asked("altitude", &["u1"], Lane::Backfill)),
        (
            Ask::Track,
            asked("streams", &["u1", TRACK_STREAM_TYPES], Lane::Backfill),
        ),
        (
            Ask::Wide,
            asked(
                "stream_series",
                &["u1", DEFAULT_STREAM_TYPES],
                Lane::Backfill,
            ),
        ),
    ] {
        let source = RecordingSource::new();

        let fetched =
            crate::runtime::block_on(fetch_batch(&source, &["k1".to_string()], ask, &upstream()));

        assert_eq!(source.calls(), vec![expected], "{ask:?}");
        let keys: Vec<&str> = fetched.iter().map(|(id, _)| id.as_str()).collect();
        assert_eq!(keys, vec!["k1"], "{ask:?}");
    }
}

/// Scenario: a track whose connected holder has departed, so no connected
/// holder names it and the map has no entry for its key.
///
/// Expected behaviour: no call is made for it, under its key or any other, and
/// the batch has no answer for it.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_track_no_connected_holder_names_is_not_asked() {
    let source = RecordingSource::new();

    let fetched = crate::runtime::block_on(fetch_batch(
        &source,
        &["k2".to_string()],
        Ask::Elevation,
        &upstream(),
    ));

    assert!(source.calls().is_empty());
    assert!(fetched.is_empty());
}
