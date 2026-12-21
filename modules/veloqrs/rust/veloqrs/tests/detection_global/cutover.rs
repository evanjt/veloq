//! Cutover: archive, commit, cold detect, diff, promote.
//!
//! Synthetic coordinates only. Run: `cargo test --test detection_global -p veloqrs -- cutover::`

use crate::fixture_support::line_track;
use std::sync::atomic::{AtomicUsize, Ordering};
use tempfile::TempDir;
use tracematch::GpsPoint;
use veloqrs::ffi::FfiCutoverPhase;
use veloqrs::persistence::cutover::CutoverOutcome;
use veloqrs::persistence::persistent_engine_ffi::{
    persistent_engine_init, persistent_engine_init_without_owed_work,
};
use veloqrs::persistence::sections::DETECTOR_METHOD;
use veloqrs::persistence::with_persistent_engine;
use veloqrs::sections::CreateSectionParams;

/// A library whose catalogue was cut by a build that did not record its
/// detector, the shape every install upgrading from 0.3.x arrives in.
fn seed_older_build_engine(path: &std::path::Path) {
    seed_older_build_engine_with(path, Some(3));
}

/// The seed with every ride's elevation decided, as a finished library has it.
/// The counts wait on the elevation queue, so only a decided library gets them.
fn seed_decided_older_build_engine(path: &std::path::Path) {
    seed_older_build_engine(path);
    rusqlite::Connection::open(path)
        .expect("open")
        .execute(
            "UPDATE gps_tracks SET elevation_state = ?1",
            rusqlite::params![i64::from(veloqrs::persistence::ELEVATION_STATE_UNAVAILABLE)],
        )
        .expect("decide the elevation");
}

/// `min_activities` of `None` leaves the config at the validated defaults.
fn seed_older_build_engine_with(path: &std::path::Path, min_activities: Option<u32>) {
    seed_older_build_engine_over(path, min_activities, &[0.0]);
}

/// One corridor per longitude shift, four rides on each. The first corridor's
/// rides are `ride_0` to `ride_3`, the others' `ride_<shift index>_<n>`.
fn seed_older_build_engine_over(
    path: &std::path::Path,
    min_activities: Option<u32>,
    shifts: &[f64],
) {
    assert!(persistent_engine_init(path.to_str().unwrap().to_string()));
    with_persistent_engine(|engine| {
        let mut cfg = engine.get_section_config();
        if let Some(min_activities) = min_activities {
            cfg.min_activities = min_activities;
        }
        engine
            .set_section_config(cfg)
            .expect("set the section config");
        for (c, shift) in shifts.iter().enumerate() {
            for i in 0..4 {
                let id = if c == 0 {
                    format!("ride_{i}")
                } else {
                    format!("ride_{c}_{i}")
                };
                engine
                    .add_activity(
                        id.clone(),
                        line_track(shift + i as f64 * 0.00002),
                        "Ride".into(),
                    )
                    .expect("add activity");
                engine
                    .update_activity_metadata(
                        &id,
                        Some(1_700_000_000 - i as i64 * 14 * 86_400),
                        None,
                        None,
                        None,
                    )
                    .expect("metadata");
            }
        }
    })
    .unwrap();

    // Run one detect so we have a catalogue to archive, then strip the
    // detector marker the way an older build would have left it.
    with_persistent_engine(|engine| {
        let handle = engine.detect_sections_background();
        let (main, cache_update) = handle.recv_with_cache();
        let (sections, processed_ids) = main.expect("detect");
        engine
            .apply_sections_with_cache(sections, cache_update)
            .expect("apply");
        engine
            .save_processed_activity_ids(&processed_ids)
            .expect("save");
    })
    .unwrap();
    let db = rusqlite::Connection::open(path).expect("open");
    db.execute(
        "DELETE FROM schema_info WHERE key = 'catalogue_detection_method'",
        [],
    )
    .expect("strip the detector marker");
}

#[test]
fn cutover_archives_switches_and_detects() {
    let _serial_state = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("routes.db");
    seed_older_build_engine(&path);

    let pre_count = with_persistent_engine(|e| e.get_sections().len()).unwrap();
    assert!(pre_count > 0, "the seed detect produced no sections");

    let pre_method = with_persistent_engine(|e| e.catalogue_detection_method()).unwrap();
    assert_eq!(pre_method, None);

    // The cutover should be owed: the catalogue names no detector and no token exists.
    assert!(veloqrs::ffi::is_cutover_pending());

    let result = veloqrs::persistence::cutover::run_cutover();
    assert!(result.is_ok(), "cutover failed: {:?}", result.err());

    let CutoverOutcome::Completed(diff_json) = result.unwrap() else {
        panic!("the first run should complete, not report not-owed");
    };
    assert!(!diff_json.is_empty(), "diff payload is empty");

    // The re-cut catalogue names this build's detector.
    let post_method = with_persistent_engine(|e| e.catalogue_detection_method()).unwrap();
    assert_eq!(post_method.as_deref(), Some(DETECTOR_METHOD));

    // Should no longer be pending.
    assert!(!veloqrs::ffi::is_cutover_pending());

    // A second run is a no-op.
    let second = veloqrs::persistence::cutover::run_cutover().unwrap();
    assert_eq!(second, CutoverOutcome::NotOwed);
}

#[test]
fn cutover_is_idempotent_on_rerun() {
    let _serial_state = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("routes.db");
    seed_older_build_engine(&path);

    let r1 = veloqrs::persistence::cutover::run_cutover();
    assert!(r1.is_ok());

    let r2 = veloqrs::persistence::cutover::run_cutover().unwrap();
    assert_eq!(r2, CutoverOutcome::NotOwed, "second run should be a no-op");
}

/// A run that dies after the switch leaves the token in flight. The config
/// already reads Unified, so only the token can say the migration is unfinished.
#[test]
fn an_interrupted_run_is_still_owed() {
    let _serial_state = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("routes.db");
    seed_older_build_engine(&path);

    // Stand in for a process that died between the switch and the diff.
    with_persistent_engine(|e| {
        e.set_setting("__detector_cutover", "unified-1-inflight")
            .expect("write in-flight token");
        e.set_section_config(e.get_section_config())
            .expect("set the section config");
    })
    .unwrap();

    let owed = with_persistent_engine(|e| e.cutover_is_owed()).unwrap();
    assert!(
        owed,
        "an in-flight token is owed even though the config already says Unified"
    );

    veloqrs::persistence::cutover::run_cutover().expect("resumed cutover");
    assert!(!veloqrs::ffi::is_cutover_pending());
}

#[test]
fn diff_payload_is_retrievable_after_restart() {
    let _serial_state = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("routes.db");
    seed_decided_older_build_engine(&path);

    veloqrs::persistence::cutover::run_cutover().unwrap();

    let diff = veloqrs::ffi::get_cutover_diff().expect("diff should be stored");

    assert_eq!(diff.token, "unified-1");
    assert!(
        diff.counts.expect("counts").current > 0,
        "diff should report non-zero current sections"
    );
}

/// An install that migrated on an older build keeps the fat row for ever: the
/// key is written once at promotion and deleted only by the sign-out wipe. So
/// the trim has to happen on the way out, once.
#[test]
fn a_payload_an_older_build_wrote_is_trimmed_when_it_is_read() {
    let _serial_state = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("routes.db");
    seed_older_build_engine(&path);

    veloqrs::persistence::cutover::run_cutover().unwrap();

    let fat = serde_json::json!({
        "token": "unified-1",
        "counts": { "current": 3, "proposed": 4, "unchanged": 2,
                    "changed": 1, "new": 1, "gone": 0 },
        "sections": [{ "id": "s1", "status": "gone", "polyline": "yyyy}}}}" }],
        "settings_reset": serde_json::Value::Null,
    })
    .to_string();
    with_persistent_engine(|e| {
        e.set_setting("__detector_cutover_diff", &fat)
            .expect("seed the older build's payload")
    })
    .expect("engine");

    let read = veloqrs::ffi::get_cutover_diff().expect("diff is stored");
    assert_eq!(read.counts.expect("counts").current, 3);
    assert_eq!(read.token, "unified-1");

    let stored = with_persistent_engine(|e| e.get_setting("__detector_cutover_diff"))
        .expect("engine")
        .expect("setting readable")
        .expect("still stored");
    assert!(
        !stored.contains("\"sections\""),
        "the row itself is rewritten, not only the copy handed back: {stored}"
    );
}

/// A fresh install has nothing to migrate, so the one-shot token must not be
/// spent on an empty archive.
#[test]
fn a_fresh_install_is_not_owed_a_cutover() {
    let _serial_state = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("routes.db");
    assert!(persistent_engine_init(path.to_str().unwrap().to_string()));

    let owed = with_persistent_engine(|e| e.cutover_is_owed()).unwrap();
    assert!(
        !owed,
        "an empty catalogue on the compiled default is not a migration"
    );
    assert_eq!(
        veloqrs::persistence::cutover::start_cutover(),
        veloqrs::persistence::start::FfiStartOutcome::NotOwed
    );
}

#[test]
fn net_zero_activity_swap_during_cutover_leaves_detection_dirty() {
    let _serial_state = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("routes.db");
    seed_older_build_engine(&path);
    let detecting_checks = AtomicUsize::new(0);
    let outcome = veloqrs::persistence::cutover::run_cutover_with(&|phase| {
        if phase == "detecting" && detecting_checks.fetch_add(1, Ordering::SeqCst) == 1 {
            with_persistent_engine(|e| {
                let before = e.get_activity_ids().len();
                e.remove_departed_activity("ride_0").expect("remove");
                e.add_activity("ride_new".into(), line_track(0.002), "Ride".into())
                    .expect("arrival");
                assert_eq!(e.get_activity_ids().len(), before);
            })
            .expect("engine");
        }
        false
    })
    .expect("cutover");

    assert!(matches!(outcome, CutoverOutcome::Completed(_)));
    assert_eq!(detecting_checks.load(Ordering::SeqCst), 2);
    assert!(with_persistent_engine(|e| e.stats().unwrap().sections_dirty).unwrap());
}

/// A run that died after the switch retries against a catalogue that already
/// says Unified. Re-archiving then would bury the snapshot the diff needs.
#[test]
fn a_resumed_run_reuses_its_archive_snapshot() {
    let _serial_state = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("routes.db");
    seed_older_build_engine(&path);

    veloqrs::persistence::cutover::run_cutover().expect("first run");

    let snapshot = |p: &std::path::Path| -> Vec<(String, String)> {
        let db = rusqlite::Connection::open(p).expect("open");
        let mut stmt = db
            .prepare(
                "SELECT section_id, json_extract(details, '$.sport_type') FROM section_history
                 WHERE kind = 'archived' ORDER BY section_id",
            )
            .expect("prepare");
        stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
            .expect("query")
            .collect::<Result<Vec<_>, _>>()
            .expect("rows")
    };

    let before = snapshot(&path);
    assert!(!before.is_empty(), "nothing was archived");

    // Put the token back in flight, as a run that died after the switch does.
    {
        let db = rusqlite::Connection::open(&path).expect("open");
        db.execute(
            "UPDATE settings SET value = 'unified-1-inflight' WHERE key = '__detector_cutover'",
            [],
        )
        .expect("force in-flight");
    }
    assert!(persistent_engine_init_without_owed_work(
        path.to_str().unwrap().to_string()
    ));
    veloqrs::persistence::cutover::run_cutover().expect("resumed run");

    assert_eq!(
        before,
        snapshot(&path),
        "the resumed run overwrote the pre-cutover snapshot"
    );
}

#[test]
fn diff_write_failure_keeps_cutover_in_flight_for_retry() {
    let _serial_state = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("routes.db");
    seed_older_build_engine(&path);
    let db = rusqlite::Connection::open(&path).expect("open");
    db.execute_batch(
        "CREATE TRIGGER reject_cutover_diff BEFORE INSERT ON settings
         WHEN NEW.key = '__detector_cutover_diff'
         BEGIN SELECT RAISE(ABORT, 'diff write blocked'); END;",
    )
    .expect("trigger");

    assert!(veloqrs::persistence::cutover::run_cutover().is_err());
    // The new catalogue was applied before the diff write failed, so the run
    // must not settle on the phase that says the sections are unchanged.
    assert_eq!(
        veloqrs::persistence::cutover::cutover_phase(),
        FfiCutoverPhase::FailedAfterApply
    );
    let token: String = db
        .query_row(
            "SELECT value FROM settings WHERE key = '__detector_cutover'",
            [],
            |row| row.get(0),
        )
        .expect("token");
    assert_eq!(token, "unified-1-inflight");
    let archived_lines: i64 = db
        .query_row(
            "SELECT COUNT(*) FROM section_history
             WHERE kind = 'archived' AND geometry_version IS NOT NULL",
            [],
            |row| row.get(0),
        )
        .expect("archive");
    assert!(archived_lines > 0);

    db.execute_batch("DROP TRIGGER reject_cutover_diff")
        .expect("drop trigger");
    assert!(matches!(
        veloqrs::persistence::cutover::run_cutover().expect("retry"),
        CutoverOutcome::Completed(_)
    ));
    let persisted: i64 = db
        .query_row(
            "SELECT COUNT(*) FROM settings WHERE key = '__detector_cutover_diff'",
            [],
            |row| row.get(0),
        )
        .expect("diff");
    assert_eq!(persisted, 1);
}

#[test]
fn accepted_custom_trimmed_named_and_pinned_sections_survive_cutover() {
    let _serial_state = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("routes.db");
    seed_older_build_engine(&path);
    let auto_id = with_persistent_engine(|e| e.get_sections()[0].id.clone()).unwrap();
    let db = rusqlite::Connection::open(&path).expect("open");
    for id in ["accepted_copy", "trimmed_copy"] {
        db.execute(
            "INSERT INTO sections
             (id, section_type, name, sport_type, polyline_json, polyline_blob,
              distance_meters)
             SELECT ?1, 'auto', ?1, sport_type, polyline_json, polyline_blob,
                    distance_meters
             FROM sections WHERE id = ?2",
            rusqlite::params![id, auto_id],
        )
        .expect("copy section for user edit");
    }
    with_persistent_engine(|e| {
        e.accept_section("accepted_copy").expect("accept");
        e.trim_section("trimmed_copy", 1, 8).expect("trim");
    })
    .unwrap();
    let custom = with_persistent_engine(|e| {
        e.create_section(CreateSectionParams {
            sport_type: "Ride".into(),
            polyline: line_track(0.001)[0..40].to_vec(),
            distance_meters: 500.0,
            name: Some("Hand cut".into()),
            source_activity_id: Some("ride_0".into()),
            start_index: Some(0),
            end_index: Some(39),
        })
        .expect("custom")
    })
    .unwrap();
    with_persistent_engine(|e| e.set_section_name(&auto_id, Some("Named corridor")))
        .unwrap()
        .expect("name");
    db.execute(
        "INSERT INTO section_geometry (section_id, version, blob, source)
         SELECT 'accepted_copy', 1, polyline_blob, 'consensus'
         FROM sections WHERE id = 'accepted_copy'",
        [],
    )
    .expect("version");
    with_persistent_engine(|e| e.pin_section_geometry("accepted_copy", 1))
        .unwrap()
        .expect("pin");

    let before: Vec<(String, Vec<u8>, String)> = ["accepted_copy", "trimmed_copy", &custom]
        .iter()
        .map(|id| {
            db.query_row(
                "SELECT id, polyline_blob, name FROM sections WHERE id = ?",
                [id],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .expect("section before")
        })
        .collect();
    assert!(matches!(
        veloqrs::persistence::cutover::run_cutover().expect("cutover"),
        CutoverOutcome::Completed(_)
    ));
    for (id, blob, name) in before {
        let after: (Vec<u8>, String) = db
            .query_row(
                "SELECT polyline_blob, name FROM sections WHERE id = ?",
                [&id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .expect("section survived");
        assert_eq!(after, (blob, name));
        let archived: i64 = db
            .query_row(
                "SELECT COUNT(*) FROM section_history WHERE section_id = ? AND kind = 'archived'",
                [&id],
                |row| row.get(0),
            )
            .expect("archive count");
        assert_eq!(archived, 0);
    }
    let pin: i64 = db
        .query_row(
            "SELECT version FROM section_pins WHERE section_id = 'accepted_copy'",
            [],
            |row| row.get(0),
        )
        .expect("pin survived");
    assert_eq!(pin, 1);
    let named: i64 = db
        .query_row(
            "SELECT COUNT(*) FROM section_intents WHERE kind = 'named' AND name = 'Named corridor'",
            [],
            |row| row.get(0),
        )
        .expect("name intent");
    assert_eq!(named, 1);
}

/// Scenario: the athlete named an auto section, which the cutover archives
/// and re-cuts like any other.
/// Expected behaviour: the intent surviving is not the name surviving, so the
/// name has to resolve onto a live section of the new catalogue. The survival
/// test above cannot show this: its accepted and trimmed copies hold the named
/// ground, so the cold cut emits no auto section there and the name is
/// dormant by design.
#[test]
fn a_named_corridor_keeps_its_name_across_the_cutover() {
    let _serial_state = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("routes.db");
    seed_older_build_engine(&path);
    let auto_id = with_persistent_engine(|e| e.get_sections()[0].id.clone()).unwrap();
    with_persistent_engine(|e| e.set_section_name(&auto_id, Some("Named corridor")))
        .unwrap()
        .expect("name");

    assert!(matches!(
        veloqrs::persistence::cutover::run_cutover().expect("cutover"),
        CutoverOutcome::Completed(_)
    ));

    let names = with_persistent_engine(|e| e.get_all_section_names()).unwrap();
    let live: std::collections::HashSet<String> =
        with_persistent_engine(|e| e.get_sections().iter().map(|s| s.id.clone()).collect())
            .unwrap();
    assert!(
        names
            .iter()
            .any(|(id, name)| name == "Named corridor" && live.contains(id)),
        "no live section carries the name after the cut: {names:?}"
    );
}

/// A migrated section's line is a verbatim slice of one real track, so it owes
/// a range that re-slices to it. The opposite claim sat in a comment for months
/// while the field was hardcoded to None, because nothing asserted it. This is
/// what lets the pre-cutover catalogue be stored as a reference.
#[test]
fn a_migrated_section_records_the_range_it_was_sliced_from() {
    let _serial_state = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("routes.db");
    seed_older_build_engine(&path);

    // id, representative activity, start, end, geometry source
    type ReferenceRow = (
        String,
        Option<String>,
        Option<u32>,
        Option<u32>,
        Option<String>,
    );
    let rows: Vec<ReferenceRow> = {
        let db = rusqlite::Connection::open(&path).expect("open");
        let mut stmt = db
            .prepare(
                "SELECT id, representative_activity_id, rep_start_index, rep_end_index,
                        geometry_source
                 FROM sections WHERE section_type = 'auto' ORDER BY id",
            )
            .expect("prepare");
        stmt.query_map([], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))
        })
        .expect("query")
        .collect::<Result<Vec<_>, _>>()
        .expect("rows")
    };
    assert!(!rows.is_empty(), "the seed detect produced no sections");

    let mut checked = 0;
    for (id, rep, start, end, source) in &rows {
        assert_eq!(
            source.as_deref(),
            Some("exact"),
            "section {id} was stored without a usable reference"
        );
        let rep = rep.as_deref().expect("an exact row names its activity");
        let (start, end) = (start.expect("start") as usize, end.expect("end") as usize);

        let (track, polyline) = with_persistent_engine(|e| {
            let track = e.get_gps_track(rep).expect("the stream is stored");
            let polyline = e.get_section_by_id(id).expect("readable").polyline;
            (track, polyline)
        })
        .unwrap();

        assert_eq!(
            &track[start..end],
            polyline.as_slice(),
            "section {id} does not re-slice to the line it drew"
        );
        checked += 1;
    }
    assert!(checked > 0, "nothing was checked");
}

/// Scenario: the detector generation changes under a catalogue the old one cut.
/// Expected behaviour: no section keeps the old detector's geometry.
///
/// The debounce exists to absorb detector noise over `k` detects. A cutover is
/// not noise, so `commit_switch` arms the registry decisive: a section whose
/// new extents disagree with its old ones adopts the new line in one step
/// instead of carrying frozen. A frozen carry keeps the older averaged
/// polyline and its NULL reference alive under a Unified label, which is the
/// one thing the migration exists to prevent.
///
/// This asserts the invariant, not the fix: the synthetic seed's two cuts agree
/// on extents, so it adopts either way and passes with the arm removed. The
/// measurement that made the arm necessary is in `corpus_migration.rs`, where a
/// real 1,201-activity library carried seven frozen. Only a corpus reproduces
/// the disagreement, so only a corpus can guard it.
#[test]
fn no_section_keeps_an_older_build_geometry_across_the_cutover() {
    let _serial_state = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("routes.db");
    seed_older_build_engine(&path);

    veloqrs::persistence::cutover::run_cutover().expect("cutover");

    let db = rusqlite::Connection::open(&path).expect("open");
    let stranded: Vec<String> = db
        .prepare(
            "SELECT id FROM sections
             WHERE section_type = 'auto'
               AND (geometry_source IS NULL OR geometry_source != 'exact'
                    OR rep_start_index IS NULL OR rep_end_index IS NULL
                    OR COALESCE(representative_activity_id, '') = '')",
        )
        .expect("prepare")
        .query_map([], |r| r.get(0))
        .expect("query")
        .collect::<Result<_, _>>()
        .expect("rows");

    let total: u32 = db
        .query_row(
            "SELECT COUNT(*) FROM sections WHERE section_type = 'auto'",
            [],
            |r| r.get(0),
        )
        .expect("count");
    assert!(
        total > 0,
        "the migrated catalogue is empty, so this is vacuous"
    );
    assert!(
        stranded.is_empty(),
        "{} of {total} migrated sections carry a line no activity can re-slice",
        stranded.len()
    );
}

// ───────────────────────────────────────────────────────────────────
// The settle announcement
// ───────────────────────────────────────────────────────────────────

/// The blob 0.3.8's settings screen wrote: four sliders away from the
/// validated values and four fields today's `SectionConfig` no longer has.
const STRICT_038_BLOB: &str = r#"{"proximityThreshold":100.0,"minSectionLength":50.0,"maxSectionLength":200000.0,"minActivities":3,"divergenceThreshold":0.1,"minCorridorTracks":3,"minRoutes":2,"jaccardThreshold":0.5,"minCellVisits":2}"#;

fn stored_section_config(path: &std::path::Path) -> tracematch::SectionConfig {
    let db = rusqlite::Connection::open(path).expect("open");
    let json: String = db
        .query_row(
            "SELECT value FROM settings WHERE key = '__section_config_json'",
            [],
            |row| row.get(0),
        )
        .expect("config blob");
    serde_json::from_str(&json).expect("config parses")
}

fn seed_strict_038_engine(path: &std::path::Path) {
    seed_older_build_engine(path);
    with_persistent_engine(|e| {
        e.set_setting("__section_config_json", STRICT_038_BLOB)
            .expect("write the 0.3.8 blob");
    })
    .unwrap();
    assert!(persistent_engine_init_without_owed_work(
        path.to_str().unwrap().to_string()
    ));
}

/// Scenario: an install upgrading from 0.3.8 carries the sliders that screen
/// let the athlete move, and the detector is validated at one configuration.
/// Expected behaviour: the flip leaves the stored config at the validated
/// values and the diff names what it moved, so the card can say so.
#[test]
fn the_cutover_resets_a_strict_config_to_the_validated_defaults() {
    let _serial_state = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("routes.db");
    seed_strict_038_engine(&path);

    let loaded = with_persistent_engine(|e| e.get_section_config()).unwrap();
    assert_eq!(
        loaded.proximity_threshold, 100.0,
        "the 0.3.8 blob did not load"
    );
    assert_eq!(loaded.min_activities, 3);

    let CutoverOutcome::Completed(diff_json) =
        veloqrs::persistence::cutover::run_cutover().expect("cutover")
    else {
        panic!("the first run should complete");
    };

    let defaults = tracematch::SectionConfig::default();
    assert_eq!(stored_section_config(&path), defaults);
    assert_eq!(
        with_persistent_engine(|e| e.get_section_config()).unwrap(),
        defaults
    );

    let payload: serde_json::Value = serde_json::from_str(&diff_json).expect("diff parses");
    let previous = &payload["settings_reset"]["previous"];
    assert_eq!(previous["proximityThreshold"].as_f64(), Some(100.0));
    assert_eq!(previous["minSectionLength"].as_f64(), Some(50.0));
    assert_eq!(previous["minActivities"].as_u64(), Some(3));
    assert_eq!(previous["divergenceThreshold"].as_f64(), Some(0.1));
    let current = &payload["settings_reset"]["current"];
    assert_eq!(current["proximityThreshold"].as_f64(), Some(200.0));
    assert_eq!(current["minActivities"].as_u64(), Some(2));
}

/// The four fields 0.3.8 wrote and today's config lacks are dropped on load,
/// never a parse failure that would silently fall back to the defaults.
#[test]
fn a_038_blob_with_retired_fields_still_loads() {
    let _serial_state = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("routes.db");
    seed_strict_038_engine(&path);

    let loaded = with_persistent_engine(|e| e.get_section_config()).unwrap();
    assert_eq!(loaded.proximity_threshold, 100.0);
    assert_eq!(loaded.min_section_length, 50.0);
    assert_eq!(loaded.max_section_length, 200_000.0);
    assert_eq!(loaded.min_activities, 3);
    assert_eq!(loaded.divergence_threshold, 0.1);
    assert!(
        loaded.pool_sports,
        "a blob without pool_sports must default it on"
    );
}

/// Scenario: the cut fires unattended at launch, rebuilds the whole catalogue,
/// and the only lever the athlete had was force-quit, which the in-flight
/// token undid on the next launch.
///
/// Expected behaviour: a cancel ends the run at the next step boundary and
/// leaves the library in a state the crash path already handles, so the next
/// launch resumes it. Cancelling is "not this session", never "not ever": the
/// token is what says the migration is still owed and a cancel must not
/// promote it.
///
/// The stop signal is handed in rather than raced. A real cancel against this
/// fixture would have to arrive inside a run that finishes in milliseconds,
/// which tests the clock rather than the boundary.
mod a_cancelled_cutover {
    use super::*;
    use veloqrs::persistence::cutover::run_cutover_with;

    fn seeded() -> (TempDir, usize) {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("routes.db");
        seed_older_build_engine(&path);
        let sections = with_persistent_engine(|e| e.get_sections().len()).unwrap();
        assert!(sections > 0, "the seed detect produced no sections");
        (dir, sections)
    }

    fn stop_in(phase: &'static str) -> impl Fn(&str) -> bool + Sync {
        move |at: &str| at == phase
    }

    /// After the archive and before the switch. The archive is additive and
    /// idempotent per token, which is what makes this the same state a crash
    /// here already leaves.
    #[test]
    fn stopped_after_the_archive_leaves_the_athlete_on_the_old_detector() {
        let _serial_state = crate::serial_state();
        let (_dir, before) = seeded();

        let outcome = run_cutover_with(&stop_in("archiving")).expect("cancelled");

        assert_eq!(outcome, CutoverOutcome::Cancelled);
        assert!(veloqrs::ffi::is_cutover_pending(), "still owed");
        assert_eq!(
            with_persistent_engine(|e| e.get_sections().len()).unwrap(),
            before
        );
    }

    /// Past the switch the token is in flight, and an in-flight token is
    /// always owed. That is what makes the next launch run this again from the
    /// top rather than waving a half-migrated install through.
    #[test]
    fn stopped_after_the_switch_leaves_the_token_in_flight() {
        let _serial_state = crate::serial_state();
        let (_dir, _before) = seeded();

        let outcome = run_cutover_with(&stop_in("detecting")).expect("cancelled");

        assert_eq!(outcome, CutoverOutcome::Cancelled);
        assert!(
            veloqrs::ffi::is_cutover_pending(),
            "an in-flight token is owed, so the next launch resumes"
        );
    }
}

/// Scenario: a section the athlete named in an older build, whose row name the
/// open-time upgrade moved onto a named intent and cleared.
/// Expected behaviour: the archive keeps the athlete's name, read from the
/// intent, rather than recording a null.
#[test]
fn the_archive_keeps_a_name_that_lives_on_its_intent() {
    let _serial_state = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("routes.db");
    seed_older_build_engine(&path);
    let auto_id = with_persistent_engine(|e| e.get_sections()[0].id.clone()).unwrap();
    let db = rusqlite::Connection::open(&path).expect("open");
    db.execute(
        "INSERT INTO section_intents (id, kind, polyline_json, created_at, name, sport_type)
         SELECT 'ni_bf_' || id, 'named', '[]', datetime('now'), 'Ridge climb', sport_type
         FROM sections WHERE id = ?",
        [&auto_id],
    )
    .expect("named intent");
    db.execute("UPDATE sections SET name = NULL WHERE id = ?", [&auto_id])
        .expect("clear the row name");

    assert!(matches!(
        veloqrs::persistence::cutover::run_cutover().expect("cutover"),
        CutoverOutcome::Completed(_)
    ));

    let details: String = db
        .query_row(
            "SELECT details FROM section_history
             WHERE section_id = ? AND kind = 'archived'",
            [&auto_id],
            |row| row.get(0),
        )
        .expect("archived row");
    let details: serde_json::Value = serde_json::from_str(&details).expect("details json");
    assert_eq!(details["name"], "Ridge climb");
}

/// Metres east of a line drawn at longitude 7.0, near latitude 46.
const METRES_PER_DEGREE_LNG: f64 = 77_300.0;

/// An older build drew the same corridor differently, so a stored intent line
/// is a perturbed copy of the corridor and never the detector's own line.
fn old_line(offset_m: f64, from: usize, to: usize) -> Vec<GpsPoint> {
    let mut line = line_track(offset_m / METRES_PER_DEGREE_LNG);
    line.truncate(to);
    line.drain(..from);
    line
}

/// Scenario: the athlete deleted the only corridor in the older build, whose
/// stored line sits apart from where the new detector draws it.
/// Expected behaviour: the cutover re-detects without bringing the corridor
/// back under a new id.
fn deleted_corridor_stays_deleted_with_old_line(line: Vec<GpsPoint>) {
    let _serial_state = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("routes.db");
    seed_older_build_engine_over(&path, Some(3), &[0.0, 0.2]);
    let id = with_persistent_engine(|e| {
        e.get_sections()
            .iter()
            .find(|s| s.activity_ids.iter().any(|a| a == "ride_0"))
            .expect("the first corridor")
            .id
            .clone()
    })
    .unwrap();
    with_persistent_engine(|e| e.delete_section(&id))
        .unwrap()
        .expect("delete");
    let db = rusqlite::Connection::open(&path).expect("open");
    let changed = db
        .execute(
            "UPDATE section_intents SET polyline_blob = ?, polyline_json = NULL
             WHERE kind = 'deleted'",
            [veloqrs::persistence::codec::serialize_track_points(&line)],
        )
        .expect("perturb the old line");
    assert_eq!(changed, 1, "the delete wrote one intent");

    let outcome = veloqrs::persistence::cutover::run_cutover().expect("cutover");
    assert!(
        matches!(outcome, CutoverOutcome::Completed(_)),
        "{outcome:?}"
    );

    let live = with_persistent_engine(|e| {
        e.get_sections()
            .iter()
            .map(|s| s.activity_ids.clone())
            .collect::<Vec<_>>()
    })
    .unwrap();
    assert!(
        live.iter().any(|ids| ids.iter().any(|a| a == "ride_1_0")),
        "the kept corridor is gone: {live:?}"
    );
    assert!(
        !live.iter().any(|ids| ids.iter().any(|a| a == "ride_0")),
        "the deleted corridor came back: {live:?}"
    );
    let intents: i64 = db
        .query_row(
            "SELECT COUNT(*) FROM section_intents WHERE kind = 'deleted'",
            [],
            |row| row.get(0),
        )
        .expect("intent count");
    assert_eq!(intents, 1, "the deleted intent was lost");
}

#[test]
fn deleted_corridor_stays_deleted_when_the_old_line_is_offset_40_m() {
    deleted_corridor_stays_deleted_with_old_line(old_line(40.0, 0, 200));
}

#[test]
fn deleted_corridor_stays_deleted_when_the_old_line_is_shorter() {
    deleted_corridor_stays_deleted_with_old_line(old_line(0.0, 40, 160));
}

#[test]
fn deleted_corridor_stays_deleted_when_the_old_line_is_offset_and_shorter() {
    deleted_corridor_stays_deleted_with_old_line(old_line(40.0, 50, 150));
}

/// Scenario: the athlete excluded one ride from the corridor in the older build.
/// Expected behaviour: the live corridor after the cut still excludes that ride
/// and no other.
#[test]
fn an_excluded_activity_stays_excluded_through_the_cutover() {
    let _serial_state = super::serial_state();
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("routes.db");
    seed_older_build_engine(&path);
    let id = with_persistent_engine(|e| e.get_sections()[0].id.clone()).unwrap();
    with_persistent_engine(|e| e.exclude_activity_from_section(&id, "ride_1"))
        .unwrap()
        .expect("exclude");

    assert!(matches!(
        veloqrs::persistence::cutover::run_cutover().expect("cutover"),
        CutoverOutcome::Completed(_)
    ));

    let excluded = with_persistent_engine(|e| {
        let live = e.get_sections();
        assert!(!live.is_empty(), "the cut produced no corridor");
        live.iter()
            .flat_map(|s| e.get_excluded_activity_ids(&s.id))
            .collect::<Vec<_>>()
    })
    .unwrap();
    assert_eq!(excluded, vec!["ride_1".to_string()]);
}
