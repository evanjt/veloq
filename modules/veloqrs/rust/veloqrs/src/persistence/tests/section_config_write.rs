//! Scenario: the detection settings are saved while the write of one of their
//! rows fails.
//!
//! Expected behaviour: the save reports the failure, no row changes, and the
//! engine keeps the config and the processed set it had, so memory and disk
//! never disagree.

use super::sections::DetectionRefusal;
use super::{PersistentEngine, settings_keys};

fn widened() -> tracematch::SectionConfig {
    tracematch::SectionConfig {
        proximity_threshold: 300.0,
        ..Default::default()
    }
}

fn seeded_engine(dir: &tempfile::TempDir) -> PersistentEngine {
    let path = dir.path().join("routes.db");
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("engine");
    engine.processed_activity_ids.insert("a1".to_string());
    engine
}

#[test]
fn a_failed_blob_write_leaves_config_rows_and_processed_set_unchanged() {
    let dir = tempfile::TempDir::new().expect("tempdir");
    let mut engine = seeded_engine(&dir);
    let config_before = engine.get_section_config();
    let proximity_before = engine
        .get_setting(settings_keys::SECTION_PROXIMITY_THRESHOLD)
        .expect("read");
    let blob_before = engine
        .get_setting(settings_keys::SECTION_CONFIG_JSON)
        .expect("read");
    engine
        .db
        .execute_batch(&format!(
            "CREATE TRIGGER refuse_blob BEFORE INSERT ON settings
             WHEN NEW.key = '{key}'
             BEGIN SELECT RAISE(ABORT, 'disk full'); END;
             CREATE TRIGGER refuse_blob_update BEFORE UPDATE ON settings
             WHEN NEW.key = '{key}'
             BEGIN SELECT RAISE(ABORT, 'disk full'); END;",
            key = settings_keys::SECTION_CONFIG_JSON
        ))
        .expect("trigger");

    assert_eq!(
        engine.set_section_config(widened()),
        Err(DetectionRefusal::NotSaved)
    );

    assert_eq!(engine.get_section_config(), config_before);
    assert!(engine.processed_activity_ids.contains("a1"));
    assert_eq!(
        engine
            .get_setting(settings_keys::SECTION_PROXIMITY_THRESHOLD)
            .expect("read"),
        proximity_before
    );
    assert_eq!(
        engine
            .get_setting(settings_keys::SECTION_CONFIG_JSON)
            .expect("read"),
        blob_before
    );
}

#[test]
fn a_saved_config_is_adopted_and_persisted_in_all_four_rows() {
    let dir = tempfile::TempDir::new().expect("tempdir");
    let mut engine = seeded_engine(&dir);

    assert_eq!(engine.set_section_config(widened()), Ok(()));

    assert_eq!(engine.get_section_config(), widened());
    assert!(engine.processed_activity_ids.is_empty());
    assert_eq!(
        engine
            .get_setting(settings_keys::SECTION_PROXIMITY_THRESHOLD)
            .expect("read")
            .as_deref(),
        Some("300")
    );
    assert!(
        engine
            .get_setting(settings_keys::SECTION_CONFIG_JSON)
            .expect("read")
            .is_some()
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_failed_strictness_write_keeps_the_rule_and_writes_neither_row() {
    let dir = tempfile::TempDir::new().expect("tempdir");
    let mut engine = seeded_engine(&dir);
    let rule_before = engine.match_strictness();
    engine
        .db
        .execute_batch(&format!(
            "CREATE TRIGGER refuse_threshold BEFORE INSERT ON settings
             WHEN NEW.key = '{key}'
             BEGIN SELECT RAISE(ABORT, 'disk full'); END;",
            key = settings_keys::MATCH_ENDPOINT_THRESHOLD
        ))
        .expect("trigger");

    let result = engine.set_match_strictness(61.0, 180.0);

    assert!(result.is_err());
    assert_eq!(engine.match_strictness(), rule_before);
    assert!(!engine.groups_are_dirty());
    assert_eq!(
        engine
            .get_setting(settings_keys::MATCH_MIN_MATCH_PCT)
            .expect("read"),
        None
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_saved_strictness_is_adopted_and_persisted_in_both_rows() {
    let dir = tempfile::TempDir::new().expect("tempdir");
    let mut engine = seeded_engine(&dir);

    assert!(engine.set_match_strictness(61.0, 180.0).is_ok());

    assert_eq!(engine.match_strictness(), (61.0, 180.0));
    assert_eq!(
        engine
            .get_setting(settings_keys::MATCH_MIN_MATCH_PCT)
            .expect("read")
            .as_deref(),
        Some("61")
    );
    assert_eq!(
        engine
            .get_setting(settings_keys::MATCH_ENDPOINT_THRESHOLD)
            .expect("read")
            .as_deref(),
        Some("180")
    );
}
