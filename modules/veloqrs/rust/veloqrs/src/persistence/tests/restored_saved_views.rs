//! A record backup carries the athlete's saved views in their order, and a
//! restore places them at the end of the library's own list: a view the
//! library already holds, by id or by name, stays as the athlete last left it.

use crate::persistence::PersistentEngine;
use crate::persistence::record_backup::collect_record_payload;
use crate::persistence::saved_views::{list, save};

fn names(engine: &PersistentEngine) -> Vec<String> {
    list(&engine.db)
        .unwrap()
        .into_iter()
        .map(|view| view.name)
        .collect()
}

fn backup_with_two_views() -> String {
    let engine = PersistentEngine::in_memory().unwrap();
    save(&engine.db, "Season", "#/fitness?period=season", 10).unwrap();
    save(&engine.db, "Rides", "#/activities", 11).unwrap();
    let payload = collect_record_payload(&engine.db).unwrap();
    assert_eq!(
        payload
            .entries
            .iter()
            .filter(|row| row.table == "saved_views")
            .count(),
        2
    );
    serde_json::to_string(&payload).unwrap()
}

#[test]
fn a_backup_of_two_views_restores_them_in_order() {
    let json = backup_with_two_views();
    let mut fresh = PersistentEngine::in_memory().unwrap();
    let result = fresh.restore_record_json(&json).unwrap();
    assert_eq!(result.unplaced, 0);
    assert_eq!(names(&fresh), ["Season", "Rides"]);
    let held = list(&fresh.db).unwrap();
    assert_eq!(held[0].address, "#/fitness?period=season");
    assert_eq!(
        held.iter().map(|view| view.position).collect::<Vec<_>>(),
        [0, 1]
    );
}

#[test]
fn a_restore_keeps_the_view_the_library_holds_under_the_same_name() {
    let json = backup_with_two_views();
    let mut engine = PersistentEngine::in_memory().unwrap();
    save(&engine.db, "Other", "#/routes", 1).unwrap();
    save(&engine.db, "season", "#/compare", 2).unwrap();

    engine.restore_record_json(&json).unwrap();
    engine.restore_record_json(&json).unwrap();

    assert_eq!(names(&engine), ["Other", "season", "Rides"]);
    assert_eq!(list(&engine.db).unwrap()[1].address, "#/compare");
}

/// A saved view names a route or a section by its id, so a restore keeps
/// every id the backed-up library showed. Two roads cross at their middles, so
/// both sections have their hearts in one cell and the id each takes depends
/// on which was cut first, and the route each forms is numbered in the order
/// the rides arrived. The backed-up library took the north road first; the
/// restoring library takes the east road first, so its own ids differ.
mod kept_ids {
    use std::collections::{BTreeMap, BTreeSet};
    use std::path::Path;

    use tracematch::GpsPoint;

    use crate::persistence::PersistentEngine;
    use crate::persistence::record_backup::collect_record_payload;
    use crate::persistence::routes::load_groups_from_db;
    use crate::persistence::saved_views::{list, save};

    const NORTH: [&str; 4] = ["i901", "i902", "i903", "i904"];
    const EAST: [&str; 4] = ["i101", "i102", "i103", "i104"];

    /// A road running north through the crossing, ridden a metre or two over
    /// each time.
    fn north_road(n: usize) -> Vec<GpsPoint> {
        (0..200)
            .map(|p| GpsPoint::new(46.0 + f64::from(p) * 0.000_1, 7.014 + n as f64 * 0.000_02))
            .collect()
    }

    /// A road running east through the same crossing.
    fn east_road(n: usize) -> Vec<GpsPoint> {
        (0..200)
            .map(|p| GpsPoint::new(46.01 + n as f64 * 0.000_02, 7.0 + f64::from(p) * 0.000_14))
            .collect()
    }

    fn open(path: &Path) -> PersistentEngine {
        let mut engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
        engine
            .db
            .execute(
                "INSERT OR REPLACE INTO library_sources (kind, enabled, added_at)
                 VALUES ('intervals', 1, 0)",
                [],
            )
            .unwrap();
        let mut config = engine.get_section_config();
        config.min_activities = 3;
        engine.set_section_config(config).unwrap();
        engine
    }

    /// A detect the caller blocks on and applies, then the restored rows that
    /// wait for ground placed on it.
    fn detect(engine: &mut PersistentEngine) {
        crate::test_globals::wait_for_regroup_workers();
        let (main, update) = engine.detect_sections_background().recv_with_cache();
        let (sections, processed) = main.expect("the detect ran");
        engine
            .apply_sections_with_cache(sections, update)
            .expect("apply");
        engine
            .save_processed_activity_ids(&processed)
            .expect("processed ids");
        engine.retry_record_restore().expect("placing waiting rows");
    }

    /// Store one road's rides and detect over them.
    fn arrive(engine: &mut PersistentEngine, rides: &[&str]) {
        for (n, id) in rides.iter().enumerate() {
            let track = if NORTH.contains(id) {
                north_road(n)
            } else {
                east_road(n)
            };
            engine
                .add_activity((*id).to_string(), track, "Ride".to_string())
                .unwrap();
        }
        crate::persistence::ride_sources::hold_stored_rides(&engine.db);
        detect(engine);
    }

    fn arrive_east_first(engine: &mut PersistentEngine) {
        arrive(engine, &EAST);
        arrive(engine, &NORTH);
    }

    /// Each section and route by its id, as the rides it holds.
    fn grounds(engine: &PersistentEngine) -> BTreeMap<String, BTreeSet<String>> {
        let mut out: BTreeMap<String, BTreeSet<String>> = BTreeMap::new();
        let mut statement = engine
            .db
            .prepare(
                "SELECT sa.section_id, sa.activity_id FROM section_activities sa
                 JOIN sections s ON s.id = sa.section_id
                 WHERE sa.excluded = 0 AND s.superseded_by IS NULL",
            )
            .unwrap();
        let pairs: Vec<(String, String)> = statement
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        for (section, ride) in pairs {
            out.entry(format!("#/sections/{section}"))
                .or_default()
                .insert(ride);
        }
        for group in load_groups_from_db(&engine.db) {
            out.insert(
                format!("#/routes/{}", group.group_id),
                group.activity_ids.into_iter().collect(),
            );
        }
        out
    }

    fn numbers(engine: &PersistentEngine) -> BTreeMap<String, i64> {
        let mut out = BTreeMap::new();
        for (table, column) in [
            ("section_numbers", "section_id"),
            ("route_numbers", "route_id"),
        ] {
            let mut statement = engine
                .db
                .prepare(&format!("SELECT {column}, number FROM {table}"))
                .unwrap();
            let pairs: Vec<(String, i64)> = statement
                .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
                .unwrap()
                .collect::<Result<_, _>>()
                .unwrap();
            out.extend(pairs);
        }
        out
    }

    /// The backed-up library: the north road's rides in one batch, the east
    /// road's a week later, and a saved view at every route and section.
    fn backed_up(path: &Path) -> (PersistentEngine, String) {
        let mut engine = open(path);
        arrive(&mut engine, &NORTH);
        arrive(&mut engine, &EAST);
        let addresses: Vec<String> = grounds(&engine).into_keys().collect();
        let routes = addresses
            .iter()
            .filter(|a| a.starts_with("#/routes/"))
            .count();
        assert!(
            routes == 2 && addresses.len() > 3,
            "the two roads form two routes and cut sections: {addresses:?}"
        );
        for (n, address) in addresses.iter().enumerate() {
            save(&engine.db, &format!("Kept {n}"), address, 10 + n as i64).unwrap();
        }
        let payload = collect_record_payload(&engine.db).unwrap();
        (engine, serde_json::to_string(&payload).unwrap())
    }

    /// Every route and section holds the id it was backed up under, and every
    /// saved view opens the ground it opened before.
    fn assert_kept(source: &PersistentEngine, restored: &PersistentEngine) {
        let before = grounds(source);
        assert_eq!(
            grounds(restored),
            before,
            "a route or section came back under another id"
        );
        assert_eq!(numbers(restored), numbers(source));
        let views = list(&restored.db).unwrap();
        assert_eq!(views.len(), before.len());
        for view in views {
            assert_eq!(
                grounds(restored).get(&view.address),
                before.get(&view.address),
                "{} opens other ground",
                view.name
            );
        }
    }

    /// The restoring library's own build gives the ids out the other way
    /// round, so a restore that kept nothing would show.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_other_arrival_order_mints_other_ids() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::tempdir().unwrap();
        let (source, _) = backed_up(&dir.path().join("source.db"));
        let mut other = open(&dir.path().join("other.db"));
        arrive_east_first(&mut other);
        let mine: BTreeSet<BTreeSet<String>> = grounds(&other).into_values().collect();
        let theirs: BTreeSet<BTreeSet<String>> = grounds(&source).into_values().collect();
        assert_eq!(mine, theirs, "both libraries cut the same ground");
        let theirs = grounds(&source);
        let moved = |kind: &str| {
            grounds(&other)
                .iter()
                .filter(|(address, rides)| {
                    address.starts_with(kind) && theirs.get(*address) != Some(*rides)
                })
                .count()
        };
        assert!(
            moved("#/routes/") > 0 && moved("#/sections/") > 0,
            "a route and a section take another id: {theirs:?} {:?}",
            grounds(&other)
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_restore_before_the_rides_sync_again_keeps_every_id() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::tempdir().unwrap();
        let (source, json) = backed_up(&dir.path().join("source.db"));
        let mut restored = open(&dir.path().join("restored.db"));
        restored.restore_record_json(&json).unwrap();
        arrive_east_first(&mut restored);
        restored.settle_record_restore().unwrap();
        assert_kept(&source, &restored);
    }

    /// A sync downloads the rides as one ingest, and each run while it is
    /// open replays every ride from the registry the download began on,
    /// which predates every kept id.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_restore_before_the_rides_download_keeps_every_id() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::tempdir().unwrap();
        let (source, json) = backed_up(&dir.path().join("source.db"));
        let mut restored = open(&dir.path().join("restored.db"));
        restored.restore_record_json(&json).unwrap();
        restored.ingest_download_started();
        arrive(&mut restored, &EAST);
        assert!(restored.section_identity_ingest_base_held());
        arrive(&mut restored, &NORTH);
        restored.ingest_download_ended();
        detect(&mut restored);
        restored.settle_record_restore().unwrap();
        assert_kept(&source, &restored);
    }

    #[test]
    fn a_restore_onto_a_library_that_holds_the_rides_keeps_every_id() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::tempdir().unwrap();
        let (source, json) = backed_up(&dir.path().join("source.db"));
        let mut restored = open(&dir.path().join("restored.db"));
        arrive_east_first(&mut restored);
        restored.restore_record_json(&json).unwrap();
        assert_kept(&source, &restored);

        // The next ride on the north road joins the kept route and section.
        restored
            .add_activity("i905".to_string(), north_road(4), "Ride".to_string())
            .unwrap();
        detect(&mut restored);
        let after = grounds(&restored);
        let before = grounds(&source);
        assert_eq!(
            after.keys().collect::<Vec<_>>(),
            before.keys().collect::<Vec<_>>(),
            "a detect after the restore moved an id"
        );
        assert!(
            after.values().any(|rides| rides.contains("i905")),
            "the new ride joined no kept route or section"
        );
    }
}
