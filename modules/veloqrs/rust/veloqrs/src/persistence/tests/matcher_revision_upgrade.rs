//! A library carried over from an earlier matcher revision.
//!
//! Its signatures were built by the earlier code and its routes paired by it,
//! and no route grouping setting moved, so only the revision says they are
//! stale. The first regroup after the upgrade rebuilds every stored signature
//! from its stored track and groups the whole library again. A library already
//! at the revision keeps both and stays on the incremental path.

use rusqlite::params;
use tempfile::TempDir;
use tracematch::{GpsPoint, RouteSignature};

use super::{GROUPS_MATCH_RULE_KEY, SIGNATURES_MATCHER_REVISION_KEY, match_rule_digest_at};
use crate::persistence::PersistentEngine;
use crate::persistence::regroup::{GroupSave, recompute_and_save_groups};

/// A ride of about 10 km due north from `latitude`.
fn ride(latitude: f64, longitude: f64) -> Vec<GpsPoint> {
    (0..400)
        .map(|i| GpsPoint::new(latitude + f64::from(i) * 0.000225, longitude))
        .collect()
}

const ORCHARD: (f64, f64) = (45.0, 6.0);
const QUARRY: (f64, f64) = (45.5, 6.5);

fn open_loaded(path: &str) -> PersistentEngine {
    let mut engine = PersistentEngine::new(path).unwrap();
    engine.load().unwrap();
    engine
}

fn stored_end_point(engine: &PersistentEngine, id: &str) -> GpsPoint {
    engine
        .db
        .query_row(
            "SELECT end_point_lat, end_point_lng FROM signatures WHERE activity_id = ?",
            params![id],
            |row| Ok(GpsPoint::new(row.get(0)?, row.get(1)?)),
        )
        .unwrap()
}

fn same_place(a: GpsPoint, b: GpsPoint) -> bool {
    (a.latitude - b.latitude).abs() < 1e-9 && (a.longitude - b.longitude).abs() < 1e-9
}

fn route_of(groups: &[tracematch::RouteGroup], id: &str) -> Option<String> {
    groups
        .iter()
        .find(|group| group.activity_ids.iter().any(|member| member == id))
        .map(|group| group.group_id.clone())
}

/// Two recordings of one ride stored as two routes, the first one's signature
/// stopping 3 km short of its finish as an earlier build would have left it.
fn split_library(path: &str) {
    let track = ride(ORCHARD.0, ORCHARD.1);
    let mut engine = open_loaded(path);
    engine
        .add_activity("orchard-first".into(), track.clone(), "Ride".into())
        .unwrap();
    assert_eq!(engine.get_groups().len(), 1);

    let short =
        RouteSignature::from_points("orchard-first", &track[..280], &engine.match_config).unwrap();
    engine.store_signature("orchard-first", &short).unwrap();
    engine.signature_cache.clear();

    engine
        .add_activity("orchard-again".into(), track, "Ride".into())
        .unwrap();
    let groups = engine.get_groups().to_vec();
    assert_ne!(
        route_of(&groups, "orchard-first"),
        route_of(&groups, "orchard-again"),
        "the short signature keeps the two recordings apart"
    );
}

/// Mark the library as written by a build from before the revision existed,
/// with its groups stamped under the rule of that time or, older still, with
/// no stamp at all.
fn stamp_as_earlier_build(path: &str, groups_stamped: bool) {
    let engine = PersistentEngine::new(path).unwrap();
    engine
        .db
        .execute(
            "DELETE FROM schema_info WHERE key = ?",
            params![GROUPS_MATCH_RULE_KEY],
        )
        .unwrap();
    if groups_stamped {
        engine
            .db
            .execute(
                "INSERT INTO schema_info (key, value) VALUES (?, ?)",
                params![
                    GROUPS_MATCH_RULE_KEY,
                    match_rule_digest_at(&engine.match_config, 0)
                ],
            )
            .unwrap();
    }
    engine
        .db
        .execute(
            "DELETE FROM schema_info WHERE key = ?",
            params![SIGNATURES_MATCHER_REVISION_KEY],
        )
        .unwrap();
}

fn signatures_revision(engine: &PersistentEngine) -> Option<String> {
    engine
        .db
        .query_row(
            "SELECT value FROM schema_info WHERE key = ?",
            params![SIGNATURES_MATCHER_REVISION_KEY],
            |row| row.get(0),
        )
        .ok()
}

#[test]
fn an_upgraded_library_rebuilds_its_signatures_and_regroups_in_full() {
    upgraded_library_regroups_in_full(true);
}

#[test]
fn a_library_from_before_the_rule_stamp_rebuilds_and_regroups_in_full() {
    upgraded_library_regroups_in_full(false);
}

fn upgraded_library_regroups_in_full(groups_stamped: bool) {
    let _serial = crate::test_globals::serial_global_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("routes.db");
    let path = path.to_str().unwrap();
    split_library(path);
    stamp_as_earlier_build(path, groups_stamped);

    let mut engine = open_loaded(path);
    engine
        .add_activity("quarry".into(), ride(QUARRY.0, QUARRY.1), "Ride".into())
        .unwrap();
    let groups = engine.get_groups().to_vec();

    let finish = *ride(ORCHARD.0, ORCHARD.1).last().unwrap();
    assert!(
        same_place(stored_end_point(&engine, "orchard-first"), finish),
        "the stored signature is rebuilt to end at the track's finish"
    );
    assert!(route_of(&groups, "orchard-first").is_some());
    assert_eq!(
        route_of(&groups, "orchard-first"),
        route_of(&groups, "orchard-again"),
        "the two recordings are one route once the library is grouped again"
    );
    assert_ne!(
        route_of(&groups, "quarry"),
        route_of(&groups, "orchard-first")
    );
    assert_eq!(
        signatures_revision(&engine).as_deref(),
        Some(super::ROUTE_MATCHER_REVISION.to_string().as_str())
    );
}

#[test]
fn an_upgraded_library_regrouped_in_the_background_is_rebuilt_first() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("routes.db");
    let path = path.to_str().unwrap();
    split_library(path);
    stamp_as_earlier_build(path, true);

    let mut engine = open_loaded(path);
    engine
        .add_activity("quarry".into(), ride(QUARRY.0, QUARRY.1), "Ride".into())
        .unwrap();
    let (groups, save) = recompute_and_save_groups(
        &engine.db,
        crate::persistence::engine_install(),
        &engine.match_config.clone(),
        &crate::persistence::regroup::HeldCatalogue {
            groups: &engine.groups,
            generation: engine.group_generation,
            moved_tracks: &engine.moved_tracks.keys().cloned().collect(),
            reach: &engine.spatial_index,
        },
    );

    assert_eq!(save, GroupSave::Committed);
    let finish = *ride(ORCHARD.0, ORCHARD.1).last().unwrap();
    assert!(same_place(
        stored_end_point(&engine, "orchard-first"),
        finish
    ));
    assert!(route_of(&groups, "orchard-first").is_some());
    assert_eq!(
        route_of(&groups, "orchard-first"),
        route_of(&groups, "orchard-again")
    );
}

#[test]
fn a_library_at_the_revision_keeps_its_signatures_and_regroups_incrementally() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("routes.db");
    let path = path.to_str().unwrap();
    split_library(path);
    let short_end = {
        let engine = PersistentEngine::new(path).unwrap();
        stored_end_point(&engine, "orchard-first")
    };

    let mut engine = open_loaded(path);
    engine
        .add_activity("quarry".into(), ride(QUARRY.0, QUARRY.1), "Ride".into())
        .unwrap();
    let groups = engine.get_groups().to_vec();

    assert!(
        same_place(stored_end_point(&engine, "orchard-first"), short_end),
        "a signature made at the current revision is not rewritten"
    );
    assert!(route_of(&groups, "quarry").is_some());
    assert_ne!(
        route_of(&groups, "orchard-first"),
        route_of(&groups, "orchard-again"),
        "the regroup stays incremental, so the stored pair is not compared again"
    );
}

/// Every column of one table's row for `id`, as text, leaving out the key and the
/// `created_at` wall-clock stamp.
fn row_of(engine: &PersistentEngine, table: &str, key: &str, id: &str) -> Vec<String> {
    let mut stmt = engine
        .db
        .prepare(&format!("SELECT * FROM {table} WHERE {key} = ?"))
        .unwrap();
    let names: Vec<String> = stmt.column_names().map(|n| n.to_string()).collect();
    stmt.query_row(params![id], |row| {
        Ok(names
            .iter()
            .enumerate()
            .filter(|(_, name)| {
                name.as_str() != key && !matches!(name.as_str(), "id" | "created_at")
            })
            .map(|(i, name)| format!("{name}={:?}", row.get_ref(i).unwrap()))
            .collect())
    })
    .unwrap()
}

fn off_grid_ride() -> Vec<GpsPoint> {
    (0..300)
        .map(|i| {
            let step = f64::from(i);
            GpsPoint::new(
                45.0000003 + step * 0.00022471,
                6.0000004 + (step * 0.37).sin() * 0.0000717,
            )
        })
        .collect()
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn what_is_derived_from_a_track_is_derived_from_the_track_as_stored() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("arrived.db");
    let mut arrived = open_loaded(path.to_str().unwrap());
    arrived
        .add_activity("ride".into(), off_grid_ride(), "Ride".into())
        .unwrap();

    let stored = crate::persistence::codec::TrackRead::of_row(
        &arrived.db,
        "ride",
        &crate::persistence::codec::track_blob(&arrived.db, "ride")
            .unwrap()
            .unwrap(),
    );
    let crate::persistence::codec::TrackRead::Present(stored) = stored else {
        panic!("the track is stored");
    };

    // The two databases are written across a second boundary, as a slow run would.
    std::thread::sleep(std::time::Duration::from_millis(1100));
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("restored.db");
    let mut restored = open_loaded(path.to_str().unwrap());
    restored
        .add_activity("ride".into(), stored, "Ride".into())
        .unwrap();

    for (table, key) in [
        ("signatures", "activity_id"),
        ("activities", "id"),
        ("activity_lines", "activity_id"),
    ] {
        assert_eq!(
            row_of(&arrived, table, key, "ride"),
            row_of(&restored, table, key, "ride"),
            "{table} differs between the points as they arrived and as stored"
        );
    }

    let before = row_of(&arrived, "signatures", "activity_id", "ride");
    crate::persistence::routes::rebuild_signatures(&arrived.db, &arrived.match_config).unwrap();
    assert_eq!(
        before,
        row_of(&arrived, "signatures", "activity_id", "ride"),
        "rebuilding from the stored track moves nothing"
    );
}
