//! The cutover keeps each outgoing section as a state in the section ledger:
//! an `archived` history row naming a milestone geometry version, which holds
//! the activity and range its line was sliced from.

use crate::persistence::PersistentEngine;
use crate::persistence::codec;
use rusqlite::params;
use tempfile::TempDir;
use tracematch::GpsPoint;

fn ride(longitude: f64) -> Vec<GpsPoint> {
    (0..40)
        .map(|i| GpsPoint {
            latitude: 46.0 + f64::from(i) * 0.000_1,
            longitude,
            elevation: None,
        })
        .collect()
}

fn insert_auto_section(
    engine: &PersistentEngine,
    id: &str,
    line: &[GpsPoint],
    reference: (&str, u32, u32),
) {
    engine
        .db
        .execute(
            "INSERT INTO sections
                 (id, section_type, name, sport_type, polyline_json, polyline_blob,
                  distance_meters, representative_activity_id, rep_start_index,
                  rep_end_index, geometry_source, created_at, is_user_defined)
             VALUES (?, 'auto', ?, 'Ride', NULL, ?, 1200.0, ?, ?, ?, 'exact',
                     '2026-01-01T00:00:00Z', 0)",
            params![
                id,
                format!("Name of {id}"),
                codec::serialize_track_points(line),
                reference.0,
                reference.1,
                reference.2
            ],
        )
        .expect("insert the section");
}

/// One stored ride `a1` and an auto section sliced from it.
fn library(dir: &TempDir, name: &str) -> PersistentEngine {
    let path = dir.path().join(name);
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("engine");
    engine
        .add_activity("a1".into(), ride(7.0), "Ride".into())
        .expect("add_activity");
    // A ride with no altitude is decided as unavailable, as the store records it.
    engine
        .record_elevation_state(&[(
            "a1".to_string(),
            crate::persistence::ELEVATION_STATE_UNAVAILABLE,
        )])
        .expect("elevation state");
    insert_auto_section(&engine, "s_auto", &ride(7.0)[0..12], ("a1", 0, 12));
    engine
}

/// The archived row of `section_id`: its details and the version it names.
fn archived_state(engine: &PersistentEngine, section_id: &str) -> (serde_json::Value, i64) {
    let (details, version): (String, i64) = engine
        .db
        .query_row(
            "SELECT details, geometry_version FROM section_history
             WHERE section_id = ? AND kind = 'archived'",
            [section_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .expect("an archived ledger row");
    (serde_json::from_str(&details).expect("details"), version)
}

/// `(source, blob, milestone, triple)` of one stored version.
type VersionRow = (
    String,
    Vec<u8>,
    bool,
    (Option<String>, Option<u32>, Option<u32>),
);

fn version_row(engine: &PersistentEngine, section_id: &str, version: i64) -> VersionRow {
    engine
        .db
        .query_row(
            "SELECT source, blob, milestone, rep_activity_id, rep_start_index, rep_end_index
             FROM section_geometry WHERE section_id = ? AND version = ?",
            params![section_id, version],
            |row| {
                Ok((
                    row.get(0)?,
                    row.get(1)?,
                    row.get::<_, i64>(2)? != 0,
                    (row.get(3)?, row.get(4)?, row.get(5)?),
                ))
            },
        )
        .expect("the version")
}

fn drawn(engine: &PersistentEngine, section_id: &str, version: i64) -> Vec<GpsPoint> {
    engine
        .section_geometry_version(section_id, version)
        .map(|(points, _)| points)
        .unwrap_or_default()
}

fn canonical(line: &[GpsPoint]) -> Vec<GpsPoint> {
    codec::decode_polyline(&codec::encode_polyline(line)).expect("decode")
}

/// Scenario: the cutover keeps the section it is about to wipe.
/// Expected behaviour: one `archived` ledger row naming a milestone version
/// that holds the ride and range and no copy of the line, since the range
/// re-slices to it here.
#[test]
fn each_outgoing_section_becomes_an_archived_ledger_state() {
    let dir = TempDir::new().expect("tempdir");
    let engine = library(&dir, "archive.db");

    assert_eq!(engine.archive_current_catalogue().expect("archive"), 1);

    let (details, version) = archived_state(&engine, "s_auto");
    assert_eq!(details["name"], "Name of s_auto");
    assert_eq!(details["sport_type"], "Ride");
    let (source, blob, milestone, triple) = version_row(&engine, "s_auto", version);
    assert_eq!(source, "exact");
    assert!(
        blob.is_empty(),
        "the range rebuilds the line, so no copy is kept"
    );
    assert!(milestone, "an archived state must outlive pruning");
    assert_eq!(triple, (Some("a1".into()), Some(0), Some(12)));
    assert_eq!(drawn(&engine, "s_auto", version), ride(7.0)[0..12].to_vec());
}

/// Scenario: the section keeps its id across the cut and changes shape
/// several times afterwards, more than the recent versions retained.
/// Expected behaviour: the archived state survives the pruning, pins, and
/// rolls the section back to its line.
#[test]
fn an_archived_state_survives_later_states_and_rolls_back() {
    let dir = TempDir::new().expect("tempdir");
    let mut engine = library(&dir, "rollback.db");
    engine.archive_current_catalogue().expect("archive");
    let (_, archived) = archived_state(&engine, "s_auto");

    for end in 14u32..22 {
        engine
            .record_section_geometry(
                "s_auto",
                &ride(7.0)[2..end as usize],
                false,
                Some(("a1", 2, end, false)),
            )
            .expect("a later state");
    }
    assert_eq!(
        drawn(&engine, "s_auto", archived),
        ride(7.0)[0..12].to_vec()
    );

    assert!(
        engine
            .pin_section_geometry("s_auto", archived)
            .expect("pin")
    );
    engine
        .revert_section_to_version("s_auto", archived)
        .expect("roll back");
    let (start, end): (u32, u32) = engine
        .db
        .query_row(
            "SELECT rep_start_index, rep_end_index FROM sections WHERE id = 's_auto'",
            [],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .expect("the section");
    assert_eq!((start, end), (0, 12));
    assert_eq!(engine.pinned_section_version("s_auto"), Some(archived));
}

/// Retire `section_id` the way a fired retirement does: the row leaves the
/// catalogue and the ledger keeps the departure.
fn retire(engine: &PersistentEngine, section_id: &str) {
    engine
        .db
        .execute("DELETE FROM sections WHERE id = ?", [section_id])
        .expect("retire the section");
    engine
        .db
        .execute(
            "INSERT INTO section_history (section_id, at, kind, details)
             VALUES (?, '2026-02-01 00:00:00', 'dissolved', '{}')",
            [section_id],
        )
        .expect("the departure");
}

/// Scenario: the retired list offers a restore only where the engine can do one.
/// Expected behaviour: a retired section with an archived state reports that
/// state's version, one the detector dissolved afterwards with no archived
/// state reports none, and neither fails a roll back by the reported version.
#[test]
fn a_retired_section_reports_the_version_it_can_be_restored_from() {
    let dir = TempDir::new().expect("tempdir");
    let mut engine = library(&dir, "restorable.db");
    engine.archive_current_catalogue().expect("archive");
    let (_, version) = archived_state(&engine, "s_auto");
    insert_auto_section(&engine, "s_later", &ride(7.0)[0..12], ("a1", 0, 12));
    retire(&engine, "s_auto");
    retire(&engine, "s_later");

    let retired = engine.retired_sections();
    let restorable = |id: &str| {
        retired
            .iter()
            .find(|r| r.section_id == id)
            .expect("retired")
            .restorable_version
    };
    assert_eq!(restorable("s_auto"), Some(crate::WholeNumber(version)));
    assert_eq!(restorable("s_later"), None);
    assert!(engine.revert_section_to_version("s_auto", version).is_ok());
}

/// Scenario: a library that still holds an older build's archive tables fails
/// to open and is quarantined.
/// Expected behaviour: salvage carries both archived states, the trimmed one
/// without a line and the untrimmed one on its stored line, into the fresh
/// library's ledger, so the pre-cutover catalogue can still be pinned.
#[test]
fn salvaging_a_file_with_an_older_archive_keeps_its_archived_states() {
    let dir = TempDir::new().expect("tempdir");
    let corrupt = dir.path().join("corrupt.db");
    {
        let engine = PersistentEngine::new(corrupt.to_str().unwrap()).expect("engine");
        engine
            .db
            .execute_batch(
                "INSERT INTO section_history (section_id, at, kind, details)
                     VALUES ('s_trimmed', '2026-02-01 00:00:00', 'algorithm_changed', '{}');
                 CREATE TABLE section_catalogue_archive (
                     token TEXT NOT NULL, section_id TEXT NOT NULL, name TEXT,
                     sport_type TEXT NOT NULL, polyline_blob BLOB, polyline_json TEXT,
                     distance_meters REAL NOT NULL DEFAULT 0,
                     visit_count INTEGER NOT NULL DEFAULT 0, created_at TEXT,
                     PRIMARY KEY (token, section_id));
                 INSERT INTO section_catalogue_archive (token, section_id, name, sport_type)
                     VALUES ('unified-1', 's_trimmed', 'Trimmed', 'Ride');",
            )
            .expect("an older build's archive");
        engine
            .db
            .execute(
                "INSERT INTO section_catalogue_archive
                     (token, section_id, name, sport_type, polyline_blob, distance_meters)
                 VALUES ('unified-1', 's_whole', 'Whole', 'Ride', ?, 1200.0)",
                [codec::serialize_track_points(&ride(7.0)[0..12])],
            )
            .expect("an untrimmed row");
    }

    let fresh =
        PersistentEngine::new(dir.path().join("fresh.db").to_str().unwrap()).expect("fresh");
    fresh.salvage_ledger_from(corrupt.to_str().unwrap());

    let (trimmed, _) = fresh
        .db
        .query_row(
            "SELECT details, geometry_version FROM section_history
             WHERE section_id = 's_trimmed' AND kind = 'archived'",
            [],
            |row| Ok((row.get::<_, String>(0)?, row.get::<_, Option<i64>>(1)?)),
        )
        .expect("the trimmed state is carried");
    assert!(trimmed.contains("Trimmed"));
    let (whole, version) = archived_state(&fresh, "s_whole");
    assert_eq!(whole["name"], "Whole");
    assert_eq!(
        drawn(&fresh, "s_whole", version),
        canonical(&ride(7.0)[0..12])
    );
}

/// Archive `s_auto`, retire it, and return the version that draws its line.
fn retired_archived(engine: &PersistentEngine) -> i64 {
    engine.archive_current_catalogue().expect("archive");
    let (_, version) = archived_state(engine, "s_auto");
    retire(engine, "s_auto");
    version
}

fn track_rows(engine: &PersistentEngine, activity_id: &str) -> i64 {
    engine
        .db
        .query_row(
            "SELECT COUNT(*) FROM gps_tracks WHERE activity_id = ?",
            [activity_id],
            |row| row.get(0),
        )
        .expect("count tracks")
}

/// Scenario: the athlete clears derived data after the cutover retired a
/// section.
/// Expected behaviour: the reference ride survives the clear and the retired
/// section can still be rolled back to its archived line.
#[test]
fn clearing_derived_data_leaves_a_retired_section_restorable() {
    let dir = TempDir::new().expect("tempdir");
    let mut engine = library(&dir, "cleared.db");
    let version = retired_archived(&engine);

    engine.clear_derived().expect("clear derived");

    assert_eq!(track_rows(&engine, "a1"), 1, "the reference ride was swept");
    assert_eq!(drawn(&engine, "s_auto", version), ride(7.0)[0..12].to_vec());
    assert_eq!(engine.retired_sections().len(), 1);
    engine
        .revert_section_to_version("s_auto", version)
        .expect("roll back");
    assert_eq!(
        crate::persistence::sections::geometry::stored_line(&engine.db, "s_auto").expect("line"),
        canonical(&ride(7.0)[0..12])
    );
}

/// Scenario: the census no longer names the reference ride of a retired
/// section, so the sync removes it.
/// Expected behaviour: the archived version keeps a drawable line of its own,
/// and the section can still be restored from it.
#[test]
fn a_census_removal_of_a_retired_sections_reference_ride_leaves_it_restorable() {
    let dir = TempDir::new().expect("tempdir");
    let mut engine = library(&dir, "removed.db");
    let version = retired_archived(&engine);
    assert!(version_row(&engine, "s_auto", version).1.is_empty());

    crate::persistence::library_sources::add(
        &engine.db,
        crate::persistence::library_sources::FfiSourceKind::Intervals,
        None,
        None,
        1,
    )
    .unwrap();
    crate::persistence::ride_sources::link_intervals(&engine.db, "a1", "i1", 0)
        .expect("a synced ride");
    let removed = engine.reconcile_against_census(&["i2".to_string()], "2100-01-01");
    assert_eq!(removed, vec!["a1".to_string()]);

    assert_eq!(track_rows(&engine, "a1"), 0);
    assert!(!version_row(&engine, "s_auto", version).1.is_empty());
    assert_eq!(drawn(&engine, "s_auto", version), ride(7.0)[0..12].to_vec());
    engine
        .revert_section_to_version("s_auto", version)
        .expect("roll back");
    assert_eq!(
        crate::persistence::sections::geometry::stored_line(&engine.db, "s_auto").expect("line"),
        canonical(&ride(7.0)[0..12])
    );
}

/// Scenario: the census no longer names the reference ride of a retired
/// section, and storing the archived version's line fails.
/// Expected behaviour: the ride stays stored and the version stays rebuildable
/// from it; a later census, once the write works, removes the ride and keeps
/// the line.
#[test]
fn a_census_removal_keeps_a_ride_whose_versions_could_not_be_stored() {
    let dir = TempDir::new().expect("tempdir");
    let mut engine = library(&dir, "blocked.db");
    let version = retired_archived(&engine);
    crate::persistence::library_sources::add(
        &engine.db,
        crate::persistence::library_sources::FfiSourceKind::Intervals,
        None,
        None,
        1,
    )
    .unwrap();
    crate::persistence::ride_sources::link_intervals(&engine.db, "a1", "i1", 0)
        .expect("a synced ride");
    engine
        .db
        .execute_batch(
            "CREATE TRIGGER block_geometry_update BEFORE UPDATE ON section_geometry
             BEGIN SELECT RAISE(FAIL, 'blocked'); END",
        )
        .expect("trigger");

    let removed = engine.reconcile_against_census(&["i2".to_string()], "2100-01-01");

    assert!(removed.is_empty());
    assert_eq!(track_rows(&engine, "a1"), 1);
    assert_eq!(drawn(&engine, "s_auto", version), ride(7.0)[0..12].to_vec());

    engine
        .db
        .execute_batch("DROP TRIGGER block_geometry_update")
        .expect("drop trigger");
    let removed = engine.reconcile_against_census(&["i2".to_string()], "2100-01-01");
    assert_eq!(removed, vec!["a1".to_string()]);
    assert_eq!(drawn(&engine, "s_auto", version), ride(7.0)[0..12].to_vec());
}

fn superseded_by(engine: &PersistentEngine, section_id: &str) -> Option<String> {
    engine
        .db
        .query_row(
            "SELECT superseded_by FROM sections WHERE id = ?",
            [section_id],
            |row| row.get(0),
        )
        .expect("the section")
}

fn superseded_events(engine: &PersistentEngine, section_id: &str) -> Vec<serde_json::Value> {
    engine
        .section_history(section_id)
        .into_iter()
        .filter(|event| event.kind == "superseded")
        .map(|event| serde_json::from_str(&event.details.expect("details")).expect("json"))
        .collect()
}

/// Scenario: the cutover retired a section, the detector cut a new auto
/// section on the same ground, and the athlete restores the retired one.
/// Expected behaviour: the restored section is live and the auto section it
/// covers is hidden behind it, with the pair in the ledger on both ids, so a
/// ride on that ground matches one section.
#[test]
fn a_restore_supersedes_the_auto_section_on_its_ground() {
    let dir = TempDir::new().expect("tempdir");
    let mut engine = library(&dir, "restore-supersedes.db");
    engine.archive_current_catalogue().expect("archive");
    let (_, version) = archived_state(&engine, "s_auto");
    retire(&engine, "s_auto");
    insert_auto_section(&engine, "s_recut", &ride(7.0)[0..12], ("a1", 0, 12));

    engine
        .revert_section_to_version("s_auto", version)
        .expect("restore");

    assert_eq!(superseded_by(&engine, "s_recut").as_deref(), Some("s_auto"));
    assert_eq!(superseded_by(&engine, "s_auto"), None);
    let hidden = superseded_events(&engine, "s_recut");
    assert_eq!(hidden.len(), 1);
    assert_eq!(hidden[0]["superseded_by"], "s_auto");
    assert!(hidden[0]["overlap_fraction"].as_f64().unwrap() > 0.8);
    let restored = superseded_events(&engine, "s_auto");
    assert_eq!(restored.len(), 1);
    assert_eq!(restored[0]["supersedes"], "s_recut");
    let matches = crate::persistence::sections::queries::pooled::activity_section_matches(
        &engine.db,
        "a1",
        &tracematch::SectionConfig::default(),
    );
    assert_eq!(
        matches
            .iter()
            .map(|m| m.section_id.as_str())
            .collect::<Vec<_>>(),
        vec!["s_auto"],
        "the ride matches the restored section alone"
    );
}

/// The ground a restored section and the auto section cut after the
/// retirement both lie on: the cutover's archived state restored, the detector's
/// new auto section beside it, hidden behind the restored one.
fn restored_beside_a_recut(dir: &TempDir, name: &str) -> (PersistentEngine, i64) {
    let mut engine = library(dir, name);
    engine.archive_current_catalogue().expect("archive");
    let (_, version) = archived_state(&engine, "s_auto");
    retire(&engine, "s_auto");
    insert_auto_section(&engine, "s_recut", &ride(7.0)[0..12], ("a1", 0, 12));
    engine
        .revert_section_to_version("s_auto", version)
        .expect("restore");
    (engine, version)
}

fn is_live(engine: &PersistentEngine, section_id: &str) -> bool {
    engine
        .db
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM sections WHERE id = ?)",
            [section_id],
            |row| row.get(0),
        )
        .expect("the existence check")
}

fn retired_entry(
    engine: &PersistentEngine,
    section_id: &str,
) -> Option<crate::persistence::sections::RetiredSection> {
    engine
        .retired_sections()
        .into_iter()
        .find(|entry| entry.section_id == section_id)
}

/// Scenario: the athlete prefers the auto section over the restored one.
/// Expected behaviour: the restored section leaves the catalogue for the
/// retired list, linked to the auto section and still restorable, with its
/// archived states and its junction rows' owner gone; the auto section shows
/// and is no longer hidden. A second ask changes nothing.
#[test]
fn preferring_the_auto_section_retires_the_restored_one_into_it() {
    let dir = TempDir::new().expect("tempdir");
    let (mut engine, version) = restored_beside_a_recut(&dir, "prefer-auto.db");
    assert_eq!(superseded_by(&engine, "s_recut").as_deref(), Some("s_auto"));

    assert!(
        engine.prefer_section("s_recut", "s_auto").expect("prefer"),
        "the first ask changes the catalogue"
    );

    assert!(!is_live(&engine, "s_auto"), "the restored row leaves");
    assert!(is_live(&engine, "s_recut"));
    assert_eq!(superseded_by(&engine, "s_recut"), None);
    let entry = retired_entry(&engine, "s_auto").expect("on the retired list");
    assert_eq!(entry.kind, "superseded");
    assert_eq!(entry.into.as_deref(), Some("s_recut"));
    assert_eq!(
        entry.restorable_version.map(|v| v.0),
        Some(version),
        "its archived state is still the way back"
    );
    let junctions: i64 = engine
        .db
        .query_row(
            "SELECT COUNT(*) FROM section_activities WHERE section_id = 's_auto'",
            [],
            |row| row.get(0),
        )
        .expect("count");
    assert_eq!(junctions, 0);
    let events = engine.section_history("s_auto").len();

    assert!(
        !engine
            .prefer_section("s_recut", "s_auto")
            .expect("prefer again"),
        "asking again reports no change"
    );
    assert_eq!(engine.section_history("s_auto").len(), events);
    assert_eq!(engine.retired_sections().len(), 1);
}

/// Scenario: the athlete prefers the restored section that already hides the
/// auto one.
/// Expected behaviour: nothing is written and the engine reports no change, so
/// the caller has nothing to undo.
#[test]
fn preferring_the_section_that_already_hides_the_other_reports_no_change() {
    let dir = TempDir::new().expect("tempdir");
    let (mut engine, _version) = restored_beside_a_recut(&dir, "prefer-hidden.db");
    let events = engine.section_history("s_recut").len();

    assert!(
        !engine.prefer_section("s_auto", "s_recut").expect("prefer"),
        "the hide is already in place"
    );

    assert_eq!(superseded_by(&engine, "s_recut").as_deref(), Some("s_auto"));
    assert!(is_live(&engine, "s_auto"));
    assert_eq!(engine.section_history("s_recut").len(), events);
}

/// Scenario: the athlete prefers a retired section over the live auto section
/// that the retirement's recut left on the same ground.
/// Expected behaviour: the retired section comes back and hides the auto one,
/// and the answer is `true` so the notice offers Undo. Preferring the auto one
/// back returns the restored section to the retired list.
#[test]
fn preferring_a_retired_section_over_the_live_one_reports_the_change() {
    let dir = TempDir::new().expect("tempdir");
    let mut engine = library(&dir, "prefer-retired.db");
    engine.archive_current_catalogue().expect("archive");
    retire(&engine, "s_auto");
    insert_auto_section(&engine, "s_recut", &ride(7.0)[0..12], ("a1", 0, 12));

    assert!(
        engine.prefer_section("s_auto", "s_recut").expect("prefer"),
        "the restore changed the catalogue"
    );
    assert!(is_live(&engine, "s_auto"));
    assert_eq!(superseded_by(&engine, "s_recut").as_deref(), Some("s_auto"));

    assert!(
        engine
            .prefer_section("s_recut", "s_auto")
            .expect("prefer back")
    );
    assert!(!is_live(&engine, "s_auto"));
    assert!(retired_entry(&engine, "s_auto").is_some());
    assert_eq!(superseded_by(&engine, "s_recut"), None);
}

/// Scenario: the athlete deletes a restored section while the auto section it
/// replaced still lies on its ground.
/// Expected behaviour: the section is on the retired list, linked to that auto
/// section and restorable from its archived state, and restoring it hides the
/// auto section behind it again.
#[test]
fn deleting_a_restored_section_leaves_it_restorable_into_the_auto_section_it_replaced() {
    let dir = TempDir::new().expect("tempdir");
    let (mut engine, version) = restored_beside_a_recut(&dir, "delete-restored.db");

    engine.delete_section("s_auto").expect("delete");

    let entry = retired_entry(&engine, "s_auto").expect("on the retired list");
    assert_eq!(entry.kind, "superseded");
    assert_eq!(entry.into.as_deref(), Some("s_recut"));
    assert_eq!(entry.restorable_version.map(|v| v.0), Some(version));
    assert!(is_live(&engine, "s_recut"));
    assert_eq!(superseded_by(&engine, "s_recut"), None);

    engine
        .revert_section_to_version("s_auto", version)
        .expect("restore");

    assert!(is_live(&engine, "s_auto"));
    assert_eq!(superseded_by(&engine, "s_recut").as_deref(), Some("s_auto"));
    assert!(retired_entry(&engine, "s_auto").is_none());
}

/// Scenario: a rebuild finishes while elevation is still owed, so its diff
/// holds no counts, and the counts are written once the download is done.
/// Expected behaviour: the history holds one rebuild row throughout. After the
/// counts land it keeps the start and the finish the rebuild had, which are
/// not moved to the end of the download, and carries the real counts.
#[test]
fn a_rebuild_that_waited_on_elevation_is_one_row_with_its_first_finish() {
    use crate::persistence::job_runs::{BackgroundJob, RunKey, RunOutcome, job_run_history_of};
    let dir = TempDir::new().expect("tempdir");
    let mut engine = library(&dir, "elevation-owed.db");
    engine
        .add_activity("a2".into(), ride(7.1), "Ride".into())
        .expect("add_activity");
    crate::persistence::ride_sources::hold_for_test(&engine.db, "a2", "i2");
    assert!(
        super::elevation_owed(&engine.db).unwrap(),
        "elevation is owed"
    );
    let diff = format!(
        r#"{{"token":"{}","counts":null,"settings_reset":null}}"#,
        super::CUTOVER_ID
    );
    engine
        .set_setting(super::CUTOVER_DIFF_KEY, &diff)
        .expect("store the diff");
    engine.record_rebuild_run(RunOutcome::Complete, Some(&diff), 1_000, &RunKey::mint());
    let rows = |engine: &PersistentEngine| {
        job_run_history_of(&engine.db, BackgroundJob::Cutover, 10).expect("history")
    };
    let before = rows(&engine);
    let [first] = before.as_slice() else {
        panic!("one row at the rebuild's end");
    };
    assert!(
        first.counts_owed,
        "the row reads as counts owed while the download is"
    );

    engine
        .record_elevation_state(&[(
            "a2".to_string(),
            crate::persistence::ELEVATION_STATE_UNAVAILABLE,
        )])
        .expect("elevation state");
    std::thread::sleep(std::time::Duration::from_millis(5));
    engine.fill_cutover_counts();

    let stored: serde_json::Value = serde_json::from_str(
        &engine
            .get_setting(super::CUTOVER_DIFF_KEY)
            .unwrap()
            .expect("the diff"),
    )
    .unwrap();
    assert!(!stored["counts"].is_null(), "the counts were written");
    let counts = engine.cutover_counts().expect("counts");
    let after = rows(&engine);
    let [run] = after.as_slice() else {
        panic!("the rebuild reads once, not {} times", after.len());
    };
    assert!(
        !run.counts_owed,
        "the counts are known once the download is done"
    );
    assert_eq!(run.id, first.id);
    assert_eq!(run.started_at, first.started_at);
    assert_eq!(run.finished_at, first.finished_at);
    assert_eq!(
        (run.added, run.changed, run.retired),
        (counts.new, counts.changed, counts.gone)
    );
    assert_eq!(
        engine.get_setting(super::CUTOVER_RUN_KEY).unwrap(),
        None,
        "the key is spent once the counts are written"
    );
}
