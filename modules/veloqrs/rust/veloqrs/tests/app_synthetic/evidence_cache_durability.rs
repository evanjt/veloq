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
use veloqrs::sections::CreateSectionParams;
use veloqrs::{ClusterProjectionRead, PersistentEngine};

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

/// `count` rides along one two-kilometre north-south road starting at
/// `(lat, lng)`, each a few metres east of the last.
fn road(prefix: &str, lat: f64, lng: f64, count: usize) -> Vec<(String, Vec<veloqrs::GpsPoint>)> {
    (0..count)
        .map(|i| {
            let east = lng + 0.00003 * i as f64;
            let points = (0..200)
                .map(|step| veloqrs::GpsPoint::new(lat + 0.0001 * step as f64, east))
                .collect();
            (format!("{prefix}-{i}"), points)
        })
        .collect()
}

fn bounds(min_lat: f64, max_lat: f64, min_lng: f64, max_lng: f64) -> tracematch::Bounds {
    tracematch::Bounds {
        min_lat,
        max_lat,
        min_lng,
        max_lng,
    }
}

fn stored_clusters(dir: &TempDir) -> i64 {
    let conn = Connection::open(dir.path().join("evidence.db")).expect("open");
    conn.query_row("SELECT COUNT(*) FROM evidence_clusters", [], |r| r.get(0))
        .expect("the cluster table")
}

/// Scenario: a library rides two roads a degree of latitude apart, so each
/// road's cluster projects on its own band, and a light run asks where a new
/// activity's pool projects.
///
/// Expected behaviour: the answer comes from the stored clusters with the
/// evidence row never decoded. An activity on either road joins that road's
/// cluster at the latitude the fold projected it at; one far from both starts
/// its own; one spanning both bridges them and is refused, as is every
/// activity in a library no fold has written clusters for.
#[test]
fn a_new_activity_reads_its_cluster_latitude_without_decoding_the_cache() {
    let dir = TempDir::new().unwrap();
    let mut engine = open(&dir);
    let south = bounds(46.52, 46.54, 6.60, 6.61);
    let north = bounds(47.53, 47.55, 6.60, 6.61);
    assert_eq!(
        engine.cluster_projection_for("Ride", &south),
        ClusterProjectionRead::Refused,
        "a library with no fold stored routed a light run"
    );
    let rides: Vec<_> = road("south", 46.52, 6.60, 4)
        .into_iter()
        .chain(road("north", 47.53, 6.60, 4))
        .collect();
    for (at, (id, points)) in rides.iter().enumerate() {
        engine
            .add_activity(id.clone(), points.clone(), "Ride".to_string())
            .expect("add_activity");
        engine
            .update_activity_metadata(
                id,
                Some(1_700_000_000 + 86_400 * at as i64),
                None,
                None,
                None,
            )
            .expect("update_activity_metadata");
    }
    assert_eq!(
        engine.cluster_projection_for("Ride", &south),
        ClusterProjectionRead::Refused,
        "a library whose activities no fold has taken routed a light run"
    );
    detect(&mut engine);
    drop(engine);
    assert_eq!(
        stored_clusters(&dir),
        2,
        "the apply stored no clusters beside its row"
    );

    let mut engine = open(&dir);
    let joined_south = engine.cluster_projection_for("Ride", &south);
    let joined_north = engine.cluster_projection_for("Ride", &north);
    let far = engine.cluster_projection_for("Ride", &bounds(47.0, 47.01, 8.1, 8.11));
    let bridge = engine.cluster_projection_for("Ride", &bounds(46.53, 47.54, 6.60, 6.61));
    assert_eq!(
        engine.evidence_cache_decode_count(),
        0,
        "the read decoded the evidence row"
    );

    let (cache, _folded) = engine.shared_evidence_cache();
    let mut projected: Vec<f64> = cache.debug_summary().iter().map(|c| c.2).collect();
    projected.sort_by(f64::total_cmp);
    assert_eq!(projected.len(), 2, "the fold made {projected:?}");
    assert!(
        (projected[1] - projected[0]).abs() > 0.5,
        "the two roads projected on one band: {projected:?}"
    );
    assert_eq!(joined_south, ClusterProjectionRead::Joins(projected[0]));
    assert_eq!(joined_north, ClusterProjectionRead::Joins(projected[1]));
    assert_eq!(far, ClusterProjectionRead::Starts);
    assert_eq!(bridge, ClusterProjectionRead::Refused);
}

/// Scenario: the evidence cache is invalidated, as a new section config does.
///
/// Expected behaviour: the stored clusters go with the row, and a light run
/// is refused rather than routed against clusters no cache holds.
#[test]
fn clearing_the_evidence_cache_clears_its_clusters() {
    let dir = TempDir::new().unwrap();
    let mut engine = open(&dir);
    ingest(&mut engine, &corpus());
    detect(&mut engine);
    assert!(stored_clusters(&dir) > 0, "the apply stored no clusters");

    engine
        .set_section_config(SectionConfig {
            min_activities: unified_config().min_activities + 1,
            ..unified_config()
        })
        .expect("config accepted");
    assert_eq!(stored_clusters(&dir), 0, "the clusters outlived their row");
    assert!(cache_row(&dir).is_none());
}

/// Each row a section holds for a ride, keyed by ride and start, with the
/// rowid it was written under. A row deleted and written again takes a new
/// rowid, so an unchanged rowid is a row nothing rewrote.
fn rows_of_section(dir: &TempDir, section_id: &str) -> BTreeSet<(String, i64, i64)> {
    let conn = Connection::open(dir.path().join("evidence.db")).expect("open");
    let mut stmt = conn
        .prepare(
            "SELECT activity_id, start_index, rowid FROM section_activities
             WHERE section_id = ?1",
        )
        .expect("prepare");
    stmt.query_map([section_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .expect("query")
        .map(|row| row.expect("row"))
        .collect()
}

/// Scenario: four rides take one road and the athlete draws a section over
/// it. A detect folds them, which leaves the evidence row holding the cache,
/// and a fifth ride on the road is then stored and detected.
///
/// Expected behaviour: the second detect takes in the fifth ride alone, so it
/// joins the drawn section and the four rows already there stay as written.
/// The rides a run takes in are the ones no earlier run applied, whatever the
/// evidence cache reads while the run holds it.
#[test]
fn a_warm_detect_joins_only_the_ride_it_takes_in_to_a_drawn_section() {
    let dir = TempDir::new().unwrap();
    let mut engine = open(&dir);
    let rides = road("ride", 46.52, 6.60, 5);
    let add = |engine: &mut PersistentEngine, at: usize| {
        let (id, points) = &rides[at];
        engine
            .add_activity(id.clone(), points.clone(), "Ride".to_string())
            .expect("add_activity");
        engine
            .update_activity_metadata(
                id,
                Some(1_700_000_000 + 86_400 * at as i64),
                None,
                None,
                None,
            )
            .expect("update_activity_metadata");
    };
    for at in 0..4 {
        add(&mut engine, at);
    }
    let (source, line) = &rides[0];
    let polyline = line[20..180].to_vec();
    let distance_meters = tracematch::matching::calculate_route_distance(&polyline);
    let section_id = engine
        .create_section(CreateSectionParams {
            sport_type: "Ride".into(),
            polyline,
            distance_meters,
            name: None,
            source_activity_id: Some(source.clone()),
            start_index: Some(20),
            end_index: Some(179),
        })
        .expect("create_section");
    detect(&mut engine);
    assert!(
        cache_row(&dir).is_some(),
        "the first detect left no evidence row, so the second runs cold"
    );
    let before = rows_of_section(&dir, &section_id);
    let held: BTreeSet<&str> = before.iter().map(|(id, _, _)| id.as_str()).collect();
    assert_eq!(
        held,
        BTreeSet::from(["ride-0", "ride-1", "ride-2", "ride-3"]),
        "the drawn section does not hold the four rides it was drawn over"
    );

    add(&mut engine, 4);
    detect(&mut engine);

    let after = rows_of_section(&dir, &section_id);
    let rewritten: Vec<_> = before.difference(&after).collect();
    assert!(
        rewritten.is_empty(),
        "the detect that took in one ride rewrote the drawn section's rows of {rewritten:?}"
    );
    assert!(
        after.iter().any(|(id, _, _)| id == "ride-4"),
        "the ride the detect took in did not join the drawn section: {after:?}"
    );
}
