//! A catalogue apply rewrites every junction row, and the columns a measure
//! filled in (coverage, lap time, pace, projection and their empty marks) are
//! the expensive part to take again. An apply carries them over for a row
//! whose pass, section line and track are unchanged, and takes them again for
//! one whose ground moved.
//!
//! Scenario: a detected corpus measured once, then applied again.
//! Expected behaviour: a second apply over unchanged ground leaves nothing for
//! the coverage backfill to measure and keeps every measured column; a replaced
//! track or a changed section clears exactly its own rows.
//!
//! Run: `cargo test -p veloqrs --features synthetic --test app_synthetic -- apply_keeps_measures::`

use std::collections::BTreeMap;
use std::path::PathBuf;

use rusqlite::Connection;
use tempfile::TempDir;
use tracematch::FrequentSection;
use tracematch::scenarios::{LifecycleConfig, LifecycleCorpus};
use veloqrs::PersistentEngine;

use crate::lifecycle_support::*;

type Measured = (Option<f64>, i64, Option<f64>, Option<f64>, Option<f64>, i64);

const SENTINEL_COVERAGE: f64 = 0.987;
const SENTINEL_LAP_TIME: f64 = 111.0;
const SENTINEL_LAP_PACE: f64 = 2.5;
const SENTINEL_PROJECTED_M: f64 = 7.0;

struct Applied {
    engine: PersistentEngine,
    raw: Connection,
    sections: Vec<FrequentSection>,
    tracks: BTreeMap<String, Vec<tracematch::GpsPoint>>,
    sport: BTreeMap<String, String>,
    _dir: TempDir,
}

fn applied_corpus() -> Applied {
    let corpus = LifecycleCorpus::generate(&LifecycleConfig {
        bucket_a_count: 24,
        bucket_b_delta_count: 0,
        bucket_d_delta_count: 3,
        bucket_e_delta_count: 0,
        ..LifecycleConfig::default()
    });
    let (mut engine, dir) = fresh_engine();
    let path: PathBuf = dir.path().join("lifecycle.db");
    let mut tracks = BTreeMap::new();
    let mut sport = BTreeMap::new();
    for a in corpus.through_a() {
        engine
            .add_activity(a.id.clone(), a.gps_points.clone(), a.sport_type.clone())
            .expect("add_activity");
        engine
            .update_activity_metadata(&a.id, Some(a.start_date_unix), None, None, None)
            .expect("update_activity_metadata");
        tracks.insert(a.id.clone(), a.gps_points.clone());
        sport.insert(a.id.clone(), a.sport_type.clone());
    }
    let (sections, processed) = engine
        .detect_sections_background()
        .recv()
        .expect("the detect ran");
    assert!(!sections.is_empty(), "the corpus must form sections");
    engine
        .apply_sections(sections.clone())
        .expect("first apply");
    engine
        .save_processed_activity_ids(&processed)
        .expect("save processed");
    let raw = Connection::open(&path).expect("raw open");
    Applied {
        engine,
        raw,
        sections,
        tracks,
        sport,
        _dir: dir,
    }
}

impl Applied {
    /// The detected section whose pass count no other section shares, with the
    /// id the apply stored it under: the catalogue renames what it saves, so the
    /// row count is the only thing the two sides have in common.
    fn section_with_unique_row_count(&self) -> (usize, String) {
        let mut stmt = self
            .raw
            .prepare("SELECT section_id, COUNT(*) FROM section_activities GROUP BY section_id")
            .expect("prepare");
        let stored: Vec<(String, usize)> = stmt
            .query_map([], |r| Ok((r.get(0)?, r.get::<_, i64>(1)? as usize)))
            .expect("query")
            .map(|r| r.expect("row"))
            .collect();
        let unique = |n: usize, counts: Vec<usize>| counts.iter().filter(|c| **c == n).count() == 1;
        let detected: Vec<usize> = self
            .sections
            .iter()
            .map(|s| s.activity_portions.len())
            .collect();
        let stored_counts: Vec<usize> = stored.iter().map(|(_, n)| *n).collect();
        let (index, n) = detected
            .iter()
            .copied()
            .enumerate()
            .find(|(_, n)| unique(*n, detected.clone()) && unique(*n, stored_counts.clone()))
            .expect("a section with a pass count of its own");
        let id = stored.into_iter().find(|(_, c)| *c == n).expect("stored").0;
        (index, id)
    }
}

fn measured(raw: &Connection) -> BTreeMap<(String, String, i64), Measured> {
    let mut stmt = raw
        .prepare(
            "SELECT section_id, activity_id, start_index, coverage, coverage_empty,
                    lap_time, lap_pace, projected_m, time_empty
             FROM section_activities",
        )
        .expect("prepare");
    stmt.query_map([], |r| {
        Ok((
            (r.get(0)?, r.get(1)?, r.get(2)?),
            (
                r.get(3)?,
                r.get(4)?,
                r.get(5)?,
                r.get(6)?,
                r.get(7)?,
                r.get(8)?,
            ),
        ))
    })
    .expect("query")
    .map(|r| r.expect("row"))
    .collect()
}

/// Every row carries a measure no fresh measure would produce.
fn stamp_every_row(raw: &Connection) {
    raw.execute(
        "UPDATE section_activities
         SET coverage = ?, coverage_empty = 0, lap_time = ?, lap_pace = ?,
             projected_m = ?, time_empty = 0",
        rusqlite::params![
            SENTINEL_COVERAGE,
            SENTINEL_LAP_TIME,
            SENTINEL_LAP_PACE,
            SENTINEL_PROJECTED_M
        ],
    )
    .expect("stamp");
}

fn is_stamped(m: &Measured) -> bool {
    m.0 == Some(SENTINEL_COVERAGE)
        && m.2 == Some(SENTINEL_LAP_TIME)
        && m.3 == Some(SENTINEL_LAP_PACE)
        && m.4 == Some(SENTINEL_PROJECTED_M)
}

/// None of the stamped values stands: the row was measured again.
fn is_remeasured(m: &Measured) -> bool {
    m.0 != Some(SENTINEL_COVERAGE)
        && m.2 != Some(SENTINEL_LAP_TIME)
        && m.3 != Some(SENTINEL_LAP_PACE)
        && m.4 != Some(SENTINEL_PROJECTED_M)
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_second_apply_over_unchanged_ground_keeps_every_measure() {
    let mut a = applied_corpus();
    a.engine.backfill_section_coverage();
    stamp_every_row(&a.raw);
    let before = measured(&a.raw);
    assert!(!before.is_empty());

    a.engine
        .apply_sections(a.sections.clone())
        .expect("second apply");

    let after = measured(&a.raw);
    assert_eq!(after.len(), before.len());
    let lost = after.values().filter(|m| !is_stamped(m)).count();
    assert_eq!(
        lost,
        0,
        "an unchanged apply took a measure again on {lost} of {} rows",
        after.len()
    );
    assert_eq!(
        a.engine.backfill_section_coverage(),
        0,
        "the coverage backfill found rows to measure after an unchanged apply"
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_replaced_track_clears_only_its_own_rows() {
    let mut a = applied_corpus();
    a.engine.backfill_section_coverage();
    stamp_every_row(&a.raw);
    let victim = measured(&a.raw)
        .keys()
        .next()
        .map(|k| k.1.clone())
        .expect("a junction row");

    // The same points again is a re-sync and moves nothing.
    a.engine
        .add_activity(
            victim.clone(),
            a.tracks[&victim].clone(),
            a.sport[&victim].clone(),
        )
        .expect("verbatim re-add");
    assert!(
        measured(&a.raw).values().all(is_stamped),
        "a verbatim re-sync cleared measures"
    );

    let mut moved = a.tracks[&victim].clone();
    moved[0].latitude += 0.0005;
    a.engine
        .add_activity(victim.clone(), moved, a.sport[&victim].clone())
        .expect("replace track");
    a.engine
        .apply_sections(a.sections.clone())
        .expect("second apply");

    for ((_, activity, _), m) in measured(&a.raw) {
        if activity == victim {
            assert!(
                is_remeasured(&m),
                "{activity}: a replaced track kept its measure {m:?}"
            );
        } else {
            assert!(is_stamped(&m), "{activity}: an untouched row lost {m:?}");
        }
    }
}

#[test]
fn a_changed_section_clears_only_its_own_rows() {
    let mut a = applied_corpus();
    a.engine.backfill_section_coverage();
    stamp_every_row(&a.raw);
    let (index, changed_id) = a.section_with_unique_row_count();
    let mut sections = a.sections.clone();
    sections[index].distance_meters += 25.0;

    a.engine.apply_sections(sections).expect("second apply");

    let rows = measured(&a.raw);
    assert!(rows.keys().any(|k| k.0 == changed_id));
    for ((section, activity, _), m) in rows {
        if section == changed_id {
            assert!(
                is_remeasured(&m),
                "{section}/{activity}: a changed section kept its measure {m:?}"
            );
        } else {
            assert!(
                is_stamped(&m),
                "{section}/{activity}: an unchanged section lost {m:?}"
            );
        }
    }
}
