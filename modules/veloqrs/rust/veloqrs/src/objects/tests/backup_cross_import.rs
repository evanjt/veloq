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
use crate::persistence::archive_import::ArchiveForm;
use crate::persistence::library_export_tests::{RECOVERY_KEY, export_sealed, sampled, sealing};
use crate::persistence::with_persistent_engine;
use crate::test_globals::{init_global_engine, serial_global_state};

fn export_of(athlete: &str, dir: &std::path::Path) -> String {
    let source = sampled();
    source.set_setting("units", "miles").unwrap();
    source.set_setting("__athlete_id", athlete).unwrap();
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
    crate::objects::sync::set_credentials_from_native("api_key", "test-secret", "athlete-1")
        .unwrap();

    let checked = check(&path, RECOVERY_KEY);
    let written_by_check = (rides_held(), units());
    let imported = import(&path, RECOVERY_KEY);
    crate::objects::sync::clear_test_credentials();

    let checked = checked.expect("the check refused the athlete's own export");
    assert!(checked.names_account);
    assert!(checked.sealed);
    assert_eq!(
        checked.settings, 2,
        "the units setting and the athlete stamp"
    );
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
    crate::objects::sync::set_credentials_from_native("api_key", "test-secret", "athlete-1")
        .unwrap();

    let checked = check(&path, RECOVERY_KEY);
    let imported = import(&path, RECOVERY_KEY);
    crate::objects::sync::clear_test_credentials();

    assert!(checked.is_err(), "the check accepted another athlete");
    assert!(imported.is_err(), "the import accepted another athlete");
    assert_eq!((rides_held(), units()), (0, None));
}

#[test]
fn an_export_is_refused_with_nobody_signed_in_and_writes_nothing() {
    let _guard = serial_global_state();
    let tmp = init_global_engine("cross-import-anonymous.db");
    let path = export_of("athlete-1", tmp.path());
    crate::objects::sync::clear_test_credentials();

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
    crate::objects::sync::set_credentials_from_native("api_key", "test-secret", "athlete-1")
        .unwrap();
    let mistyped = RECOVERY_KEY.replace("ABCD", "ABCE");

    let checked = check(&path, &mistyped);
    let imported = import(&path, &mistyped);
    crate::objects::sync::clear_test_credentials();

    assert!(checked.is_err(), "the check accepted a mistyped key");
    assert!(imported.is_err(), "the import accepted a mistyped key");
    assert_eq!((rides_held(), units()), (0, None));
}
