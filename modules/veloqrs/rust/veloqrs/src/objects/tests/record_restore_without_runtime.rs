use super::VeloqEngine;
use crate::persistence::with_persistent_engine;
use crate::test_globals::{init_global_engine, serial_global_state};

#[test]
fn test_record_zip_restore_without_tokio_context() {
    let _guard = serial_global_state();
    let tmp = init_global_engine("record-zip-restore.db");
    crate::net::sync::set_credentials_from_native("api_key", "test-secret", "athlete-1").unwrap();
    let path = tmp.path().join("record.sealed");
    with_persistent_engine(|engine| engine.set_setting("units", "miles").unwrap());
    futures::executor::block_on(
        VeloqEngine.run_record_backup(
            path.to_string_lossy().into_owned(),
            crate::persistence::record_backup::RecordScope::Whole,
            crate::objects::engine::FfiSeal::from(
                crate::persistence::seal::Sealing::new(
                    b"recovery words",
                    &mut crate::persistence::seal::OsRandom,
                )
                .unwrap(),
            ),
        ),
    )
    .expect("back up record ZIP");
    with_persistent_engine(|engine| engine.set_setting("units", "kilometres").unwrap());

    let restored = futures::executor::block_on(VeloqEngine.import_archive(
        path.to_string_lossy().into_owned(),
        Some(b"recovery words".to_vec()),
    ));
    crate::net::sync::clear_test_credentials();

    let result = restored
        .expect("restore record ZIP")
        .record
        .expect("a record is restored");
    assert_eq!((result.placed, result.unplaced), (1, 0));
    let stored = with_persistent_engine(|engine| engine.get_setting("units").unwrap()).unwrap();
    assert_eq!(stored.as_deref(), Some("miles"));
}

/// Scenario: the athlete deletes the library while a record restore waits for
/// the engine lock, so the install it started against has moved.
///
/// Expected behaviour: the restore is refused and writes nothing into the
/// library that replaced it.
#[test]
fn test_record_restore_started_against_a_replaced_library_writes_nothing() {
    let _guard = serial_global_state();
    let tmp = init_global_engine("record-restore-moved.db");
    crate::net::sync::set_credentials_from_native("api_key", "test-secret", "athlete-1").unwrap();
    let path = tmp.path().join("record.sealed");
    with_persistent_engine(|engine| engine.set_setting("units", "miles").unwrap());
    futures::executor::block_on(
        VeloqEngine.run_record_backup(
            path.to_string_lossy().into_owned(),
            crate::persistence::record_backup::RecordScope::Whole,
            crate::objects::engine::FfiSeal::from(
                crate::persistence::seal::Sealing::new(
                    b"recovery words",
                    &mut crate::persistence::seal::OsRandom,
                )
                .unwrap(),
            ),
        ),
    )
    .expect("back up record ZIP");
    let prepared = crate::persistence::archive_import::prepare(
        &path,
        crate::persistence::archive_import::ArchiveKey::Secret(b"recovery words"),
    )
    .unwrap();
    let payload = prepared.record.expect("a record").payload;
    with_persistent_engine(|engine| engine.set_setting("units", "kilometres").unwrap());
    let started_against = crate::persistence::engine_install().wrapping_sub(1);

    let refused =
        futures::executor::block_on(super::restore_record_payload(started_against, payload));
    crate::net::sync::clear_test_credentials();

    assert!(refused.is_err());
    let stored = with_persistent_engine(|engine| engine.get_setting("units").unwrap()).unwrap();
    assert_eq!(stored.as_deref(), Some("kilometres"));
}
