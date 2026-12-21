//! A saved catalogue records what produced it: the detection method and a
//! stable digest of the config it ran under. Without both, "two devices with
//! the same settings agree" cannot be checked on a device.

use tempfile::TempDir;
use tracematch::sections::SectionConfig;
use veloqrs::PersistentEngine;

fn mutated() -> SectionConfig {
    SectionConfig {
        min_activities: SectionConfig::default().min_activities + 1,
        ..Default::default()
    }
}

fn open(config: SectionConfig) -> (TempDir, PersistentEngine) {
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("provenance.db");
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("engine");
    engine
        .set_section_config(config)
        .expect("set the section config");
    (dir, engine)
}

/// A config change is visible in the stamp after the next save.
#[test]
fn digest_follows_a_config_change() {
    let (_dir, mut engine) = open(SectionConfig::default());
    engine.apply_sections_save(Vec::new()).expect("save");
    let before = engine.catalogue_config_digest().expect("digest");

    engine
        .set_section_config(mutated())
        .expect("set the section config");
    engine.apply_sections_save(Vec::new()).expect("resave");
    let after = engine.catalogue_config_digest().expect("digest");

    assert_ne!(before, after, "a changed field must change the digest");
}
