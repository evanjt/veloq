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

/// Every section's member set, order-free. Ids are minted off the clock until
/// they come from the ground, so two engines cutting the same catalogue at
/// different moments agree on membership and not on ids.
fn catalogue(engine: &mut PersistentEngine) -> BTreeSet<BTreeSet<String>> {
    engine
        .get_sections()
        .iter()
        .map(|s| s.activity_ids.iter().cloned().collect())
        .collect()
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

fn seeded(dir: &TempDir) -> PersistentEngine {
    let pool = corpus();
    let mut engine = open(dir);
    ingest(&mut engine, &pool);
    detect(&mut engine);
    engine
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_detect_leaves_its_evidence_behind() {
    let dir = TempDir::new().unwrap();
    let mut engine = seeded(&dir);

    assert!(
        engine.evidence_cache_folded_count() > 0,
        "the detect folded nothing, so the rest proves nothing"
    );
    let (_digest, bytes) = cache_row(&dir).expect("the apply wrote an evidence row");
    assert!(bytes > 0, "the evidence blob is empty");
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_restart_resumes_warm_on_the_same_catalogue() {
    let dir = TempDir::new().unwrap();
    let mut first = seeded(&dir);
    let folded = first.evidence_cache_folded_count();
    let before = catalogue_with_ids(&mut first);
    drop(first);

    let mut second = open(&dir);
    assert_eq!(
        second.evidence_cache_folded_count(),
        folded,
        "the restart came up cold"
    );
    assert_eq!(
        catalogue_with_ids(&mut second),
        before,
        "the catalogue moved across a restart that re-cut nothing"
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_restart_decodes_evidence_on_first_read_once() {
    let dir = TempDir::new().unwrap();
    let mut first = seeded(&dir);
    let folded = first.evidence_cache_folded_count();
    drop(first);

    let mut second = open(&dir);
    assert_eq!(second.evidence_cache_decode_count(), 0);
    assert_eq!(second.evidence_cache_folded_count(), folded);
    assert_eq!(second.evidence_cache_decode_count(), 1);
    assert_eq!(second.evidence_cache_folded_count(), folded);
    assert_eq!(second.evidence_cache_decode_count(), 1);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_restart_under_another_config_starts_cold() {
    let dir = TempDir::new().unwrap();
    let mut first = seeded(&dir);
    assert!(first.evidence_cache_folded_count() > 0);
    drop(first);

    let path = dir.path().join("evidence.db");
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("engine");
    engine
        .set_section_config(SectionConfig {
            min_activities: unified_config().min_activities + 1,
            ..unified_config()
        })
        .expect("config accepted");
    engine.load().expect("load");

    assert_eq!(engine.evidence_cache_decode_count(), 0);

    assert_eq!(
        engine.evidence_cache_folded_count(),
        0,
        "evidence folded under one config was adopted under another"
    );
    assert!(
        cache_row(&dir).is_none(),
        "the mismatched row was left behind to be re-read next time"
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_unreadable_blob_starts_cold_without_failing_the_open() {
    let dir = TempDir::new().unwrap();
    let mut first = seeded(&dir);
    assert!(first.evidence_cache_folded_count() > 0);
    drop(first);

    {
        let conn = Connection::open(dir.path().join("evidence.db")).expect("open");
        conn.execute(
            "UPDATE evidence_cache SET cache = ?1 WHERE id = 1",
            [b"not a cache".to_vec()],
        )
        .expect("corrupt the blob");
    }

    let mut engine = open(&dir);
    assert_eq!(engine.evidence_cache_decode_count(), 0);
    assert!(cache_row(&dir).is_some());
    assert_eq!(
        engine.evidence_cache_folded_count(),
        0,
        "an unreadable blob was adopted"
    );
    assert!(cache_row(&dir).is_none(), "the bad row was left in place");
    assert!(
        !catalogue(&mut engine).is_empty(),
        "the catalogue itself must survive a bad cache row"
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_invalidation_takes_the_stored_row_with_it() {
    let dir = TempDir::new().unwrap();
    let mut engine = seeded(&dir);
    assert!(cache_row(&dir).is_some());

    let pool = corpus();
    engine
        .remove_activity(&pool[0].id)
        .expect("remove_activity");

    assert_eq!(engine.evidence_cache_folded_count(), 0);
    assert!(
        cache_row(&dir).is_none(),
        "the removal cleared the engine's cache but left the stored one"
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_warm_add_lands_on_the_same_catalogue_as_a_cold_one() {
    // The tail is two outings of the ride corridor, which join sections
    // their ground already holds, and one off every corridor. An outing that
    // redraws or mints a section is held to the stored catalogue by the
    // identity debounce for its first arrivals, which a cold batch has no
    // prior to hold, so such a tail would measure the debounce, not the cache.
    const TAIL: [&str; 3] = [
        "life_a_overlap_00003",
        "life_a_overlap_00014",
        "life_a_overlap_00022",
    ];
    let (tail, head): (Vec<LifecycleActivity>, Vec<LifecycleActivity>) = corpus()
        .into_iter()
        .partition(|a| TAIL.contains(&a.id.as_str()));
    assert_eq!(tail.len(), TAIL.len(), "the corpus lost a tail outing");
    let pool: Vec<LifecycleActivity> = head.iter().chain(&tail).cloned().collect();
    let (head, tail) = (head.as_slice(), tail.as_slice());

    let warm_dir = TempDir::new().unwrap();
    let mut warm = open(&warm_dir);
    ingest(&mut warm, head);
    detect(&mut warm);
    drop(warm);
    let mut warm = open(&warm_dir);
    assert!(
        warm.evidence_cache_folded_count() > 0,
        "the restarted engine is cold, so this is not a warm-add test"
    );
    ingest(&mut warm, tail);
    detect(&mut warm);

    let cold_dir = TempDir::new().unwrap();
    let mut cold = open(&cold_dir);
    ingest(&mut cold, &pool);
    detect(&mut cold);

    assert_eq!(
        catalogue(&mut warm),
        catalogue(&mut cold),
        "an add folded through a restored cache disagrees with a cold batch"
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_config_change_drops_the_evidence_it_invalidates() {
    let pool = corpus();

    let changed_dir = TempDir::new().unwrap();
    let mut changed = open(&changed_dir);
    ingest(&mut changed, &pool);
    detect(&mut changed);
    assert!(changed.evidence_cache_folded_count() > 0);

    changed
        .set_section_config(SectionConfig {
            min_activities: unified_config().min_activities + 3,
            ..unified_config()
        })
        .expect("config accepted");
    assert_eq!(
        changed.evidence_cache_folded_count(),
        0,
        "evidence folded under the old config survived the change"
    );
    assert!(
        cache_row(&changed_dir).is_none(),
        "the stored row survived a config change that invalidated it"
    );
    detect(&mut changed);

    let fresh_dir = TempDir::new().unwrap();
    let path = fresh_dir.path().join("evidence.db");
    let mut fresh = PersistentEngine::new(path.to_str().unwrap()).expect("engine");
    fresh.load().expect("load");
    fresh
        .set_section_config(SectionConfig {
            min_activities: unified_config().min_activities + 3,
            ..unified_config()
        })
        .expect("config accepted");
    ingest(&mut fresh, &pool);
    detect(&mut fresh);

    assert_eq!(
        catalogue(&mut changed),
        catalogue(&mut fresh),
        "a re-detect after a config change disagrees with an engine that \
         only ever knew the new config"
    );
}

/// A time stream reaches the engine after the points it belongs to: the ingest
/// fetches streams in a second pass over the activities that landed, and an
/// upgraded install backfills them later still. The cluster catalogues in the
/// cache were cut with no stream to read, and a stream landing marks no
/// cluster dirty, so a fold that kept them would reuse a cut the lift veto
/// made blind to the times.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_time_stream_landing_late_drops_the_evidence_cut_without_it() {
    let dir = TempDir::new().unwrap();
    let pool = corpus();
    let mut engine = seeded(&dir);
    assert!(
        engine.evidence_cache_folded_count() > 0,
        "the detect folded nothing, so the rest proves nothing"
    );
    assert!(cache_row(&dir).is_some(), "the apply wrote no evidence row");

    let times: Vec<u32> = (0..pool[0].gps_points.len() as u32).collect();
    engine.set_time_streams_flat(&[pool[0].id.clone()], &times, &[0]);

    assert_eq!(
        engine.evidence_cache_folded_count(),
        0,
        "the stream landed and the fold kept the evidence cut without it"
    );
    assert!(
        cache_row(&dir).is_none(),
        "the engine's cache went but the stored row stayed, so a restart \
         picks the stale cut back up"
    );
}

/// The other half of that rule. `set_time_streams` is an exported call and the
/// sync reaches for it whenever a screen wants lap times, so a repeat write of
/// a stream the engine already holds must cost nothing. Dropping the cache on
/// every write would cold-rebatch the whole pool on a routine sync.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn rewriting_a_stream_the_engine_already_holds_keeps_the_evidence() {
    let dir = TempDir::new().unwrap();
    let pool = corpus();
    let mut engine = seeded(&dir);

    let times: Vec<u32> = (0..pool[0].gps_points.len() as u32).collect();
    engine.set_time_streams_flat(&[pool[0].id.clone()], &times, &[0]);
    let folded = engine.evidence_cache_folded_count();
    detect(&mut engine);
    let refolded = engine.evidence_cache_folded_count();
    assert!(
        refolded > folded,
        "the re-detect did not refill the cache, so the next assertion is vacuous"
    );

    engine.set_time_streams_flat(&[pool[0].id.clone()], &times, &[0]);

    assert_eq!(
        engine.evidence_cache_folded_count(),
        refolded,
        "an identical stream dropped the cache and cold-rebatched the pool"
    );
    assert!(cache_row(&dir).is_some(), "the stored row went with it");
}

/// An empty batch is the shape a sync takes when every activity already has
/// its stream, and it must not be the shape that drops the cache.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_stream_batch_with_nothing_in_it_keeps_the_evidence() {
    let dir = TempDir::new().unwrap();
    let mut engine = seeded(&dir);
    let folded = engine.evidence_cache_folded_count();

    engine.set_time_streams_flat(&[], &[], &[]);

    assert_eq!(engine.evidence_cache_folded_count(), folded);
    assert!(cache_row(&dir).is_some());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn test_failed_removal_keeps_warm_evidence_cache() {
    let dir = TempDir::new().unwrap();
    let mut engine = seeded(&dir);
    let folded = engine.evidence_cache_folded_count();
    assert!(folded > 0);
    let row = cache_row(&dir);
    let activity_id = corpus()[0].id.clone();
    let conn = Connection::open(dir.path().join("evidence.db")).unwrap();
    conn.execute_batch(
        "CREATE TABLE removal_parent (id INTEGER PRIMARY KEY);
         CREATE TABLE removal_child (parent_id INTEGER REFERENCES removal_parent(id)
             DEFERRABLE INITIALLY DEFERRED);
         CREATE TRIGGER removal_fail AFTER DELETE ON activities
         BEGIN INSERT INTO removal_child VALUES (1); END;",
    )
    .unwrap();

    assert!(engine.remove_activity(&activity_id).is_err());
    assert!(engine.has_activity(&activity_id));
    assert_eq!(engine.evidence_cache_folded_count(), folded);
    assert_eq!(cache_row(&dir), row);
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
