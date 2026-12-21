//! Scenario: the Unified detector's evidence cache is written beside the
//! catalogue it produced, and the next process picks it up.
//!
//! Expected behaviour: a restart resumes warm under the same config, and
//! goes cold, without complaint, under any other config or on a row it
//! cannot read. Being cold is only ever slow; adopting a cache that does not
//! match the catalogue would be wrong.

#![cfg(feature = "synthetic")]

use std::collections::BTreeSet;

use rusqlite::Connection;
use tempfile::TempDir;
use tracematch::SectionConfig;
use tracematch::scenarios::{LifecycleActivity, LifecycleConfig, LifecycleCorpus};
use veloqrs::PersistentEngine;

fn corpus() -> Vec<LifecycleActivity> {
    LifecycleCorpus::generate(&LifecycleConfig {
        bucket_a_count: 24,
        bucket_b_delta_count: 0,
        bucket_d_delta_count: 3,
        bucket_e_delta_count: 0,
        parallel_street_count: 0,
        ..LifecycleConfig::default()
    })
    .through_a()
    .into_iter()
    .cloned()
    .collect()
}

fn unified_config() -> SectionConfig {
    SectionConfig {
        ..SectionConfig::default()
    }
}

fn open(dir: &TempDir) -> PersistentEngine {
    let path = dir.path().join("evidence.db");
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("engine");
    engine.load().expect("load");
    engine
        .set_section_config(unified_config())
        .expect("config accepted");
    engine
}

fn ingest(engine: &mut PersistentEngine, activities: &[LifecycleActivity]) {
    for a in activities {
        engine
            .add_activity(a.id.clone(), a.gps_points.clone(), a.sport_type.clone())
            .expect("add_activity");
        engine
            .update_activity_metadata(&a.id, Some(a.start_date_unix), None, None, None)
            .expect("update_activity_metadata");
    }
}

fn detect(engine: &mut PersistentEngine) {
    let handle = engine.detect_sections_background();
    let (main, cache_update) = handle.recv_with_cache();
    let (sections, processed) = main.unwrap_or_default();
    engine
        .apply_sections_with_cache(sections, cache_update)
        .expect("apply_sections_with_cache");
    engine
        .save_processed_activity_ids(&processed)
        .expect("save_processed_activity_ids");
}

/// The catalogue including its ids, for the paths where nothing is re-cut and
/// the ids must therefore be the ones already stored.
fn catalogue_with_ids(engine: &mut PersistentEngine) -> BTreeSet<(String, BTreeSet<String>)> {
    engine
        .get_sections()
        .iter()
        .map(|s| (s.id.clone(), s.activity_ids.iter().cloned().collect()))
        .collect()
}

fn cache_row(dir: &TempDir) -> Option<(String, usize)> {
    let conn = Connection::open(dir.path().join("evidence.db")).expect("open");
    conn.query_row(
        "SELECT config_digest, length(cache) FROM evidence_cache WHERE id = 1",
        [],
        |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)? as usize)),
    )
    .ok()
}

/// Rewrite the stored evidence row as a build from before compression wrote
/// it: the same version byte over the plain named encoding. Returns the
/// length of the row it left.
fn rewrite_plain(dir: &TempDir) -> usize {
    let conn = Connection::open(dir.path().join("evidence.db")).expect("open");
    let blob: Vec<u8> = conn
        .query_row("SELECT cache FROM evidence_cache WHERE id = 1", [], |r| {
            r.get(0)
        })
        .expect("the detect wrote an evidence row");
    let (&version, body) = blob.split_first().expect("a tagged row");
    let cache: tracematch::SectionEvidenceCache =
        veloqrs::persistence::codec::deserialize_gps_composite(body).expect("decode");
    let mut plain = vec![version];
    plain.extend(rmp_serde::to_vec_named(&cache).expect("encode"));
    conn.execute(
        "UPDATE evidence_cache SET cache = ?1 WHERE id = 1",
        [&plain],
    )
    .expect("rewrite the row");
    plain.len()
}

/// Scenario: every installed device holds an evidence row written plain, and
/// the build that compresses the cache opens it.
///
/// Expected behaviour: the plain row restores warm, so the upgrade costs no
/// cold rebatch, and the next persist writes the row compressed.
#[test]
fn a_cache_written_plain_by_an_earlier_build_restores_warm_and_is_rewritten_smaller() {
    let dir = TempDir::new().unwrap();
    let pool = corpus();
    let (held, seed) = pool.split_last().expect("a corpus");
    let mut first = open(&dir);
    ingest(&mut first, seed);
    detect(&mut first);
    let folded = first.evidence_cache_folded_count();
    assert!(folded > 0, "the detect folded nothing");
    let before = catalogue_with_ids(&mut first);
    drop(first);

    let plain = rewrite_plain(&dir);

    let mut second = open(&dir);
    assert_eq!(
        second.evidence_cache_folded_count(),
        folded,
        "the plain row was not adopted, so the upgrade rebatches cold"
    );
    assert_eq!(second.evidence_cache_decode_count(), 1);
    assert_eq!(catalogue_with_ids(&mut second), before);

    ingest(&mut second, std::slice::from_ref(held));
    detect(&mut second);
    assert_eq!(second.evidence_cache_folded_count(), folded + 1);
    let (_digest, rewritten) = cache_row(&dir).expect("the apply wrote an evidence row");
    assert!(
        rewritten * 2 < plain,
        "the next persist wrote {rewritten} B over a {plain} B plain row"
    );
}

/// Rewrite the stored evidence row as a build that also persisted the memos a
/// restart rebuilds cheaply wrote it, under the same version byte. Returns
/// the length of the row it left.
fn rewrite_with_rebuildable_memos(
    dir: &TempDir,
    cache: &tracematch::SectionEvidenceCache,
) -> usize {
    let conn = Connection::open(dir.path().join("evidence.db")).expect("open");
    let blob: Vec<u8> = conn
        .query_row("SELECT cache FROM evidence_cache WHERE id = 1", [], |r| {
            r.get(0)
        })
        .expect("the detect wrote an evidence row");
    let version = *blob.first().expect("a tagged row");
    let body = veloqrs::persistence::codec::serialize_named(&cache.with_rebuildable_memos())
        .expect("encode");
    let mut old = vec![version];
    old.extend(body);
    conn.execute("UPDATE evidence_cache SET cache = ?1 WHERE id = 1", [&old])
        .expect("rewrite the row");
    old.len()
}

/// Scenario: every installed device holds an evidence row that carries the
/// per-track cuts, their intern table and the support cells, and the build
/// that stops persisting them opens it.
///
/// Expected behaviour: the row restores warm on the same catalogue, so the
/// upgrade costs no cold rebatch, and the next persist leaves those memos out.
#[test]
fn a_cache_carrying_the_rebuildable_memos_restores_warm_and_is_rewritten_without_them() {
    let dir = TempDir::new().unwrap();
    let pool = corpus();
    let (held, seed) = pool.split_last().expect("a corpus");
    let mut first = open(&dir);
    ingest(&mut first, seed);
    detect(&mut first);
    let folded = first.evidence_cache_folded_count();
    assert!(folded > 0, "the detect folded nothing");
    let before = catalogue_with_ids(&mut first);
    let (live, _folded) = first.shared_evidence_cache();
    drop(first);

    let old = rewrite_with_rebuildable_memos(&dir, &live);
    let (_digest, current) = cache_row(&dir).expect("the row");
    assert_eq!(current, old);

    let mut second = open(&dir);
    assert_eq!(
        second.evidence_cache_folded_count(),
        folded,
        "the old row was not adopted, so the upgrade rebatches cold"
    );
    assert_eq!(catalogue_with_ids(&mut second), before);

    ingest(&mut second, std::slice::from_ref(held));
    detect(&mut second);
    assert_eq!(second.evidence_cache_folded_count(), folded + 1);
    let (_digest, rewritten) = cache_row(&dir).expect("the apply wrote an evidence row");
    assert!(
        rewritten < old,
        "the next persist wrote {rewritten} B over a {old} B row carrying every memo"
    );
}
