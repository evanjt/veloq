//! Scenario: a demo start stores its first sync in two arrivals, the second
//! the Rio loop runs that stop short of its far point, and detects after each.
//! The tracks are the staging's own on one reference day.
//!
//! Expected behaviour: the section with the most visits, the one the sections
//! list opens on, lists a change with a line before and after, and every
//! replay of the same arrivals lands the same change on the same section.

use std::collections::HashMap;
use std::io::Read;

use tracematch::GpsPoint;

use crate::persistence::PersistentEngine;

type Batch = Vec<(String, Vec<GpsPoint>, String)>;

/// The two arrivals and each track's start, from the fixture the contract
/// suite keeps equal to what the demo staging lands.
fn arrivals() -> ([Batch; 2], HashMap<String, i64>) {
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/tests/fixtures/demo_arrivals.json.gz"
    );
    let mut text = String::new();
    flate2::read::GzDecoder::new(std::fs::File::open(path).expect("fixture"))
        .read_to_string(&mut text)
        .expect("gzip");
    let rows: Vec<serde_json::Value> = serde_json::from_str(&text).expect("json");
    let mut batches: [Batch; 2] = [Vec::new(), Vec::new()];
    let mut starts = HashMap::new();
    for row in rows {
        let id = row["id"].as_str().expect("id").to_string();
        let heights = row["heights"].as_array().expect("heights");
        let track = row["coords"]
            .as_array()
            .expect("coords")
            .iter()
            .enumerate()
            .map(|(i, c)| {
                let (lat, lng) = (c[0].as_f64().expect("lat"), c[1].as_f64().expect("lng"));
                match heights.get(i).and_then(serde_json::Value::as_f64) {
                    Some(h) => GpsPoint::with_elevation(lat, lng, h),
                    None => GpsPoint::new(lat, lng),
                }
            })
            .collect();
        starts.insert(id.clone(), row["start"].as_i64().expect("start"));
        let late = usize::from(row["late"].as_bool().expect("late"));
        batches[late].push((id, track, row["sport"].as_str().expect("sport").to_string()));
    }
    (batches, starts)
}

/// One sync's detect and apply, the cache adopted as the poll path does.
fn detect_and_apply(engine: &mut PersistentEngine) {
    let handle = engine.detect_sections_background();
    let (main, cache) = handle.recv_state_with_cache();
    let (sections, processed) = match main {
        crate::persistence::WorkerPoll::Ready(v) => v,
        _ => panic!("the detection worker did not answer"),
    };
    engine
        .apply_sections_with_cache(sections, cache)
        .expect("apply");
    engine
        .save_processed_activity_ids(&processed)
        .expect("save processed");
}

/// The first row of the sections list in its default order, most visits first.
fn first_row(db: &std::path::Path) -> String {
    rusqlite::Connection::open(db)
        .expect("read")
        .query_row(
            "SELECT id FROM sections WHERE disabled = 0 AND superseded_by IS NULL \
             ORDER BY visit_count DESC, id LIMIT 1",
            [],
            |row| row.get(0),
        )
        .expect("a section")
}

/// Store both arrivals with a detect after each, and answer the first row and
/// the kinds of its changes that carry a line before and after.
fn demo_start() -> (String, Vec<String>) {
    let (batches, starts) = arrivals();
    let dir = tempfile::tempdir().expect("tempdir");
    let db = dir.path().join("demo.db");
    let mut engine = PersistentEngine::new(db.to_str().expect("path")).expect("engine");
    for batch in batches {
        let ids: Vec<String> = batch.iter().map(|(id, ..)| id.clone()).collect();
        engine.add_activities_batch(batch).expect("store");
        for id in &ids {
            engine
                .update_activity_metadata(id, Some(starts[id]), None, None, None)
                .expect("start");
        }
        detect_and_apply(&mut engine);
    }
    let row = first_row(&db);
    let paired = engine
        .linked_section_history(&row)
        .into_iter()
        .filter(|event| {
            event
                .details
                .as_ref()
                .and_then(|d| d.summary.as_ref())
                .is_some_and(|s| s.version_before.is_some() && s.version_after.is_some())
        })
        .map(|event| event.kind)
        .collect();
    (row, paired)
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_demo_start_recuts_the_section_the_list_opens_on_every_time() {
    let (row, paired) = demo_start();
    assert!(
        paired.iter().any(|kind| kind == "recut" || kind == "split"),
        "{row} lists no change with a line before and after: {paired:?}"
    );
    for _ in 0..2 {
        assert_eq!(
            demo_start(),
            (row.clone(), paired.clone()),
            "a replay landed elsewhere"
        );
    }
}
