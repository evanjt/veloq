//! Scenario: an athlete exports their library encrypted on one phone and opens
//! the file on another, signed in to the same account. Both platforms run this
//! engine against one container format, so one engine-level run stands for an
//! export from either platform opened on the other.
//!
//! Expected behaviour: with the recovery key and the same athlete signed in, the
//! check names the account and its counts, and the import restores the record
//! and stores every ride. A different athlete, nobody signed in and a mistyped
//! key are each refused with nothing written.

use super::*;
use crate::objects::engine::FfiRecordSource;
use crate::objects::engine::FfiSeal;
use crate::persistence::archive_import::ArchiveForm;
use crate::persistence::library_export_tests::{RECOVERY_KEY, export_sealed, sampled, sealing};
use crate::persistence::record_backup::RecordScope;
use crate::persistence::seal::{OsRandom, Sealing};
use crate::persistence::with_persistent_engine;
use crate::test_globals::{init_global_engine, serial_global_state};

fn export_of(athlete: &str, dir: &std::path::Path) -> String {
    let source = sampled();
    source.set_setting("units", "miles").unwrap();
    source.sign_in_for_test(athlete).unwrap();
    export_sealed(&source, dir, "library.sealed.zip", None, &sealing())
        .to_str()
        .unwrap()
        .to_string()
}

fn rides_held() -> i64 {
    with_persistent_engine(|e| {
        e.db.query_row("SELECT COUNT(*) FROM activity_bodies", [], |r| r.get(0))
            .unwrap()
    })
    .unwrap()
}

fn units() -> Option<String> {
    with_persistent_engine(|e| e.get_setting("units").unwrap()).unwrap()
}

fn check(path: &str, key: &str) -> Result<FfiRecordCheck, VeloqError> {
    crate::runtime::block_on(VeloqEngine.check_record(
        FfiRecordSource::Zip { path: path.into() },
        Some(key.as_bytes().to_vec()),
    ))
}

fn import(path: &str, key: &str) -> Result<FfiArchiveImport, VeloqError> {
    crate::runtime::block_on(VeloqEngine.import_archive(path.into(), Some(key.as_bytes().to_vec())))
}

#[test]
fn the_same_athlete_opens_an_encrypted_export_with_the_recovery_key() {
    let _guard = serial_global_state();
    let tmp = init_global_engine("cross-import-same.db");
    let path = export_of("athlete-1", tmp.path());
    crate::net::sync::set_credentials_from_native("api_key", "test-secret", "athlete-1").unwrap();

    let checked = check(&path, RECOVERY_KEY);
    let written_by_check = (rides_held(), units());
    let imported = import(&path, RECOVERY_KEY);
    crate::net::sync::clear_test_credentials();

    let checked = checked.expect("the check refused the athlete's own export");
    assert!(checked.names_account);
    assert!(checked.sealed);
    assert_eq!(checked.settings, 1, "the units setting");
    assert_eq!(written_by_check, (0, None), "the check wrote");
    let imported = imported.expect("the import refused the athlete's own export");
    assert_eq!(imported.form, ArchiveForm::Encrypted);
    let record = imported.record.expect("the record was restored");
    assert_eq!((record.placed, record.unplaced), (2, 0));
    assert_eq!(
        (
            imported.rides_stored,
            imported.rides_skipped,
            imported.rides_refused
        ),
        (2, 0, 0)
    );
    assert_eq!(rides_held(), 2);
    assert_eq!(units().as_deref(), Some("miles"));
}

#[test]
fn another_athletes_export_is_refused_and_writes_nothing() {
    let _guard = serial_global_state();
    let tmp = init_global_engine("cross-import-other.db");
    let path = export_of("athlete-2", tmp.path());
    crate::net::sync::set_credentials_from_native("api_key", "test-secret", "athlete-1").unwrap();

    let checked = check(&path, RECOVERY_KEY);
    let imported = import(&path, RECOVERY_KEY);
    crate::net::sync::clear_test_credentials();

    assert!(checked.is_err(), "the check accepted another athlete");
    assert!(imported.is_err(), "the import accepted another athlete");
    assert_eq!((rides_held(), units()), (0, None));
}

#[test]
fn an_export_is_refused_with_nobody_signed_in_and_writes_nothing() {
    let _guard = serial_global_state();
    let tmp = init_global_engine("cross-import-anonymous.db");
    let path = export_of("athlete-1", tmp.path());
    crate::net::sync::clear_test_credentials();

    let checked = check(&path, RECOVERY_KEY);
    let imported = import(&path, RECOVERY_KEY);

    assert!(checked.is_err(), "the check accepted with nobody signed in");
    assert!(
        imported.is_err(),
        "the import accepted with nobody signed in"
    );
    assert_eq!((rides_held(), units()), (0, None));
}

#[test]
fn a_mistyped_recovery_key_is_refused_and_writes_nothing() {
    let _guard = serial_global_state();
    let tmp = init_global_engine("cross-import-mistyped.db");
    let path = export_of("athlete-1", tmp.path());
    crate::net::sync::set_credentials_from_native("api_key", "test-secret", "athlete-1").unwrap();
    let mistyped = RECOVERY_KEY.replace("ABCD", "ABCE");

    let checked = check(&path, &mistyped);
    let imported = import(&path, &mistyped);
    crate::net::sync::clear_test_credentials();

    assert!(checked.is_err(), "the check accepted a mistyped key");
    assert!(imported.is_err(), "the import accepted a mistyped key");
    assert_eq!((rides_held(), units()), (0, None));
}

const RIDE_START: i64 = 1_699_950_000;
const DAY: i64 = 86_400;

/// A library with no account, filled by the phone's health store alone: rides
/// with a route and a heart rate, and wellness days.
fn health_library() {
    use crate::persistence::health_session::{
        HealthReading, HealthRoutePoint, HealthSession, store_session,
    };
    use crate::persistence::library_sources::{self, FfiSourceKind};
    use crate::persistence::wellness::HealthPlatformDay;

    with_persistent_engine(|engine| {
        library_sources::add(
            &engine.db,
            FfiSourceKind::HealthConnect,
            None,
            None,
            RIDE_START,
        )
        .unwrap();
        for ride in 0..3_i64 {
            let start = RIDE_START + ride * 40 * DAY;
            let session = HealthSession {
                record_id: format!("ride-{ride}"),
                kind: "biking".to_string(),
                start_unix: start,
                end_unix: Some(start + 600),
                utc_offset_secs: Some(3_600),
                route: (0..60)
                    .map(|i| HealthRoutePoint {
                        time_ms: (start + i * 10) * 1000,
                        lat: 47.0 + i as f64 * 0.000_1,
                        lon: 8.0 + ride as f64 * 0.1,
                        ..Default::default()
                    })
                    .collect(),
                heart_rate: (0..60)
                    .map(|i| HealthReading {
                        start_ms: (start + i * 10) * 1000,
                        value: 120.0,
                        ..Default::default()
                    })
                    .collect(),
                laps: Vec::new(),
                ..Default::default()
            };
            store_session(
                engine,
                crate::persistence::SourceKind::HealthConnect,
                &session,
            )
            .unwrap();
        }
        let days: Vec<HealthPlatformDay> = ["2023-11-14", "2023-11-15"]
            .iter()
            .map(|date| HealthPlatformDay {
                date: (*date).to_string(),
                hrv: Some(50.0),
                hrv_method: Some("rmssd".to_string()),
                resting_hr: Some(48.0),
                weight: Some(70.0),
                sleep_secs: None,
                steps: None,
            })
            .collect();
        engine
            .upsert_health_platform_wellness(FfiSourceKind::HealthConnect, &days)
            .unwrap();
    })
    .unwrap();
}

fn held() -> (Vec<String>, Vec<(String, Option<f64>)>) {
    with_persistent_engine(|engine| {
        let rides = engine
            .db
            .prepare("SELECT activity_id FROM activity_bodies ORDER BY activity_id")
            .unwrap()
            .query_map([], |row| row.get(0))
            .unwrap()
            .collect::<Result<Vec<String>, _>>()
            .unwrap();
        let days = engine
            .db
            .prepare(
                "SELECT date, resting_hr FROM wellness WHERE resting_hr IS NOT NULL ORDER BY date",
            )
            .unwrap()
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
            .unwrap()
            .collect::<Result<Vec<(String, Option<f64>)>, _>>()
            .unwrap();
        let originals: i64 = engine
            .db
            .query_row("SELECT COUNT(*) FROM ride_originals", [], |row| row.get(0))
            .unwrap();
        assert_eq!(originals, rides.len() as i64, "a ride lost its original");
        (rides, days)
    })
    .unwrap()
}

#[test]
fn a_library_with_no_account_gets_every_ride_and_day_back_from_its_backup() {
    let _guard = serial_global_state();
    let secret = b"recovery words".to_vec();
    let seal = FfiSeal::from(Sealing::new(&secret, &mut OsRandom).unwrap());
    let carrier = tempfile::tempdir().unwrap();
    let dir = carrier.path().to_string_lossy().into_owned();
    let at = |name: &str| format!("{dir}/{name}");
    let engine = VeloqEngine;

    let source_dir = init_global_engine("no-account-source.db");
    health_library();
    let held_before = held();
    assert_eq!((held_before.0.len(), held_before.1.len()), (3, 2));
    crate::runtime::block_on(engine.run_record_backup(
        at("record.zip"),
        RecordScope::Automatic,
        Some(seal.clone()),
    ))
    .unwrap();
    crate::runtime::block_on(engine.run_pack_backup(dir.clone(), seal.clone())).unwrap();
    crate::runtime::block_on(engine.run_wellness_backup(dir.clone(), seal.clone(), true)).unwrap();
    drop(source_dir);

    let _target_dir = init_global_engine("no-account-target.db");
    crate::net::sync::give_credentials("none", String::new(), String::new()).unwrap();

    let record = import(&at("record.sealed"), "recovery words").expect("the record was refused");
    assert!(record.record.is_some());
    let manifest = at(&crate::objects::engine::pack_manifest_name(seal.clone()).unwrap());
    let offer = crate::runtime::block_on(engine.read_pack_offer(manifest, seal.clone())).unwrap();
    for pack in &offer.packs {
        crate::runtime::block_on(engine.import_pack(at(&pack.name), seal.clone())).unwrap();
    }
    let wellness = crate::objects::engine::wellness_object_name(seal.clone()).unwrap();
    crate::runtime::block_on(engine.import_wellness(at(&wellness), seal.clone())).unwrap();

    let held_after = held();
    assert_eq!(held_after, held_before);
    // Signing out ends the session with no account, and the refusal returns.
    crate::net::sync::clear_test_credentials();
    assert!(import(&at("record.sealed"), "recovery words").is_err());
}

/// Scenario: the athlete changed their intervals.icu account and kept their
/// Garmin account, and is signed in to the new one.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_shared_garmin_account_passes_the_signed_in_check() {
    use crate::persistence::library_sources::{self, FfiSourceKind};

    let _guard = serial_global_state();
    let _tmp = init_global_engine("cross-import-changed-account.db");
    with_persistent_engine(|e| {
        library_sources::add(&e.db, FfiSourceKind::Garmin, None, Some("g1"), 1).unwrap();
    })
    .unwrap();
    crate::net::sync::set_credentials_from_native("api_key", "test-secret", "athlete-2").unwrap();
    let json = serde_json::json!({"version": 1, "athlete_id": "athlete-1", "entries": [
        {"table": "library_sources",
         "values": {"kind": "garmin", "account_ref": "g1", "enabled": 1, "added_at": 1}}
    ]})
    .to_string();

    let checked =
        crate::runtime::block_on(VeloqEngine.check_record(FfiRecordSource::Json { json }, None));
    crate::net::sync::clear_test_credentials();

    checked.expect("the check refused the athlete's own backup");
}
