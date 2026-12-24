//! Scenario: the insights cards rank every section by relevance, and the rank
//! reads each section's history. The history is kept as stored inputs per
//! section, refreshed as a write commits and recomputed by the read for any
//! section a write has changed since.
//!
//! Expected behaviour: the stored path ranks exactly as scoring every
//! traversal does, through every kind of change to a traversal, and the steps
//! a read takes stay level as the history of each section grows.

use std::collections::BTreeMap;

use tracematch::GpsPoint;

use super::pooled::{
    page_trends, ranked_sections_by_sports, refresh_rank_inputs,
    score_traversals_charting_the_record, traversals_by_sport,
};
use crate::PersistentEngine;

const DAY: i64 = 86_400;
const NOW: i64 = 1_757_000_000;

fn track() -> Vec<GpsPoint> {
    (0..3)
        .map(|i| GpsPoint {
            latitude: 46.0 + i as f64 * 0.0001,
            longitude: 7.0,
            elevation: None,
        })
        .collect()
}

/// `sections` sections each ridden `per_section` times, one lap a day, with
/// lap times that wander so improvement and anomaly are not all zero.
fn library(sections: usize, per_section: usize) -> PersistentEngine {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    seed(&mut engine, sections, per_section);
    engine
}

/// The same library in a file, so a second connection can commit beside it.
fn library_on_disk(
    path: &std::path::Path,
    sections: usize,
    per_section: usize,
) -> PersistentEngine {
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("engine");
    seed(&mut engine, sections, per_section);
    engine
}

fn seed(engine: &mut PersistentEngine, sections: usize, per_section: usize) {
    for s in 0..sections {
        engine
            .db
            .execute(
                "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                                       distance_meters, disabled, version)
                 VALUES (?1, 'auto', ?2, 'Ride', '[]', 800.0, 0, 1)",
                rusqlite::params![format!("s{s}"), format!("Section {s}")],
            )
            .expect("section");
        for i in 0..per_section {
            let id = format!("a{s}_{i}");
            engine
                .add_activity(id.clone(), track(), "Ride".into())
                .expect("activity");
            engine
                .db
                .execute(
                    "INSERT INTO activity_metrics (activity_id, name, date, distance, moving_time,
                         elapsed_time, elevation_gain, sport_type)
                     VALUES (?1, ?1, ?2, 800.0, 200, 200, 0, 'Ride')",
                    rusqlite::params![
                        id,
                        NOW - ((per_section - i) as i64) * DAY * (1 + s as i64 % 3)
                    ],
                )
                .expect("metrics");
            let lap = 200.0 + ((i * 37 + s * 11) % 29) as f64;
            engine
                .db
                .execute(
                    "INSERT INTO section_activities (section_id, activity_id, direction,
                         start_index, end_index, distance_meters, lap_time, lap_pace, excluded)
                     VALUES (?1, ?2, ?3, 0, 2, 800.0, ?4, ?5, 0)",
                    rusqlite::params![
                        format!("s{s}"),
                        id,
                        if i % 7 == 6 { "reverse" } else { "same" },
                        lap,
                        800.0 / lap
                    ],
                )
                .expect("traversal");
        }
    }
}

fn sports() -> Vec<String> {
    vec!["Ride".to_string()]
}

fn stored(engine: &PersistentEngine, limit: u32) -> String {
    let ranked = ranked_sections_by_sports(&engine.db, &sports(), limit, &BTreeMap::new());
    format!("{:?}", ranked[0].sections)
}

/// Every traversal scored, the way the read worked before the inputs were kept.
/// The chart tail is the record's direction, which is the one fact the stored
/// inputs do not carry.
fn scanned(engine: &PersistentEngine, limit: u32) -> String {
    let rows = traversals_by_sport(&engine.db)
        .remove("Ride")
        .unwrap_or_default();
    format!(
        "{:?}",
        score_traversals_charting_the_record(&engine.db, "Ride", rows, limit, &BTreeMap::new())
    )
}

fn dirty(engine: &PersistentEngine) -> i64 {
    engine
        .db
        .query_row(
            "SELECT (SELECT COUNT(*) FROM section_rank_dirty)
                  + (SELECT COUNT(*) FROM section_rank_dirty_activity)",
            [],
            |r| r.get(0),
        )
        .unwrap()
}

fn assert_exact(engine: &PersistentEngine, why: &str) {
    for limit in [3, 100] {
        assert_eq!(
            stored(engine, limit),
            scanned(engine, limit),
            "{why}, limit {limit}"
        );
    }
}

#[test]
fn test_page_trends_match_insights_ranker_and_omit_ineligible_sections() {
    let engine = library(4, 9);
    let shift = chrono::Utc::now().timestamp() - NOW;
    engine
        .db
        .execute("UPDATE activity_metrics SET date = date + ?1", [shift])
        .unwrap();
    for index in 0..9 {
        engine.db.execute(
            "UPDATE section_activities SET lap_time = ?1 WHERE section_id = 's0' AND activity_id = ?2",
            rusqlite::params![200.0 - 10.0 * f64::from(index), format!("a0_{index}")],
        ).unwrap();
        engine.db.execute(
            "UPDATE section_activities SET lap_time = ?1 WHERE section_id = 's1' AND activity_id = ?2",
            rusqlite::params![200.0 + 10.0 * f64::from(index), format!("a1_{index}")],
        ).unwrap();
    }
    engine
        .db
        .execute(
            "UPDATE activity_metrics SET date = date - 40 * 86400 WHERE activity_id LIKE 'a2_%'",
            [],
        )
        .unwrap();
    engine.db.execute("DELETE FROM section_activities WHERE section_id = 's3' AND activity_id IN ('a3_0', 'a3_1', 'a3_2', 'a3_3')", []).unwrap();
    let verdicts = page_trends(&engine.db, &["s0", "s1", "s2", "s3"], Some("Ride"));
    let ranked = ranked_sections_by_sports(&engine.db, &sports(), 100, &BTreeMap::new());
    for section in &ranked[0].sections {
        let expected = super::eligible_trend(
            section.trend,
            section.days_since_last,
            super::SECTION_TREND_MAX_AGE_DAYS,
        );
        assert_eq!(verdicts.get(&section.section_id).copied(), expected);
    }
    assert_eq!(verdicts.get("s0"), Some(&1));
    assert_eq!(verdicts.get("s1"), Some(&-1));
    assert!(!verdicts.contains_key("s2"));
    assert!(!verdicts.contains_key("s3"));
}

#[test]
fn a_section_with_no_sport_chosen_shows_the_trend_of_its_most_used_sport() {
    let engine = library(2, 9);
    refresh_rank_inputs(&engine.db).unwrap();
    let now = chrono::Utc::now().timestamp();
    let stored_row = |section: &str, sport: &str, count: u32, last_date: i64, trend: i8| {
        engine
            .db
            .execute(
                "INSERT OR REPLACE INTO section_rank_inputs (section_id, sport_type,
                     traversal_count, last_date, improvement_score, anomaly_score,
                     best_time_secs, median_recent_secs, trend)
                 VALUES (?1, ?2, ?3, ?4, 0.0, 0.0, 200.0, 200.0, ?5)",
                rusqlite::params![section, sport, count, last_date, trend],
            )
            .unwrap();
    };
    stored_row("s0", "Ride", 40, now, 0);
    stored_row("s0", "Run", 6, now, 1);
    stored_row("s1", "Ride", 40, now - 40 * DAY, 1);
    stored_row("s1", "Run", 6, now, 1);

    let none = page_trends(&engine.db, &["s0", "s1"], None);
    assert!(!none.contains_key("s0"), "{none:?}");
    assert!(!none.contains_key("s1"), "{none:?}");
    let run = page_trends(&engine.db, &["s0", "s1"], Some("Run"));
    assert_eq!(run.get("s0"), Some(&1));
    assert_eq!(run.get("s1"), Some(&1));
}

#[test]
fn every_change_to_a_traversal_is_ranked_exactly_before_and_after_its_refresh() {
    let engine = library(6, 9);
    refresh_rank_inputs(&engine.db).unwrap();
    let changes = [
        "UPDATE section_activities SET lap_time = 150.0 WHERE section_id = 's1' AND activity_id = 'a1_8'",
        "UPDATE section_activities SET excluded = 1 WHERE section_id = 's2' AND activity_id = 'a2_8'",
        "UPDATE section_activities SET direction = 'reverse' WHERE section_id = 's3' AND activity_id = 'a3_8'",
        "UPDATE section_activities SET lap_time = NULL WHERE section_id = 's4' AND activity_id = 'a4_0'",
        "UPDATE activity_metrics SET date = date + 400 * 86400 WHERE activity_id = 'a5_3'",
        "DELETE FROM section_activities WHERE section_id = 's0' AND activity_id = 'a0_8'",
        "DELETE FROM activities WHERE id = 'a1_7'",
        "UPDATE sections SET disabled = 1 WHERE id = 's2'",
        "UPDATE sections SET distance_meters = 100000.0 WHERE id = 's3'",
        "UPDATE sections SET superseded_by = 's0' WHERE id = 's4'",
        "UPDATE section_activities SET section_id = 's0' WHERE section_id = 's5' AND activity_id = 'a5_8'",
        "UPDATE activity_metrics SET sport_type = 'Run' WHERE activity_id = 'a0_2'",
    ];
    for change in changes {
        engine.db.execute(change, []).expect(change);
        assert!(dirty(&engine) > 0, "{change} marked nothing");
        assert_exact(&engine, &format!("after `{change}`, before the refresh"));
        refresh_rank_inputs(&engine.db).unwrap();
        assert_eq!(dirty(&engine), 0);
        assert_exact(&engine, &format!("after `{change}`, refreshed"));
        assert_eq!(
            unstored(&engine),
            0,
            "after `{change}`, a ranked pair has no row"
        );
    }
}

/// Sections with a complete traversal in a sport that hold no stored row for
/// that sport.
fn unstored(engine: &PersistentEngine) -> i64 {
    engine
        .db
        .query_row(
            &format!(
                "SELECT COUNT(*) FROM (
                     SELECT DISTINCT s.id, am.sport_type
                     FROM sections s
                     JOIN section_activities sa ON s.id = sa.section_id
                     JOIN activity_metrics am ON sa.activity_id = am.activity_id
                     WHERE sa.excluded = 0 AND sa.lap_time IS NOT NULL
                       AND s.disabled = 0 AND s.superseded_by IS NULL{}) t
                 WHERE NOT EXISTS (SELECT 1 FROM section_rank_inputs i
                                   WHERE i.section_id = t.id AND i.sport_type = t.sport_type)",
                crate::persistence::records::complete_traversal_clause("sa", "s")
            ),
            [],
            |r| r.get(0),
        )
        .unwrap()
}

/// Rank through a read-only connection while another connection commits
/// `write` part-way through the read's first statement.
fn rank_across_a_commit(path: &std::path::Path, write: fn(&rusqlite::Connection)) -> Vec<String> {
    let mut reader = rusqlite::Connection::open_with_flags(
        path,
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY | rusqlite::OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .expect("reader");
    // The schema loads on the first prepare and runs the handler too, so it
    // is loaded before the handler counts.
    reader
        .query_row("SELECT COUNT(*) FROM sections", [], |r| r.get::<_, i64>(0))
        .expect("schema");
    let writer_path = path.to_path_buf();
    let mut write = Some(write);
    let mut calls = 0;
    reader
        .progress_handler(
            1,
            Some(move || {
                calls += 1;
                if calls == 20
                    && let Some(write) = write.take()
                {
                    let writer = rusqlite::Connection::open(&writer_path).expect("writer");
                    write(&writer);
                }
                false
            }),
        )
        .unwrap();
    let ranked = ranked_sections_by_sports(&reader, &sports(), 100, &BTreeMap::new());
    reader.progress_handler(1, None::<fn() -> bool>).unwrap();
    ranked[0]
        .sections
        .iter()
        .map(|r| r.section_id.clone())
        .collect()
}

#[test]
fn a_refresh_that_clears_a_mark_mid_read_does_not_drop_the_section() {
    let dir = tempfile::tempdir().expect("dir");
    let path = dir.path().join("rank.db");
    let engine = library_on_disk(&path, 6, 9);
    refresh_rank_inputs(&engine.db).unwrap();
    engine
        .db
        .execute(
            "UPDATE section_activities SET lap_time = 150.0
             WHERE section_id = 's1' AND activity_id = 'a1_8'",
            [],
        )
        .expect("mark s1");
    assert!(dirty(&engine) > 0);

    let mut ids = rank_across_a_commit(&path, |writer| {
        refresh_rank_inputs(writer).expect("refresh");
    });
    assert_eq!(dirty(&engine), 0, "the refresh did not land");
    ids.sort();
    assert_eq!(ids, ["s0", "s1", "s2", "s3", "s4", "s5"]);
}

/// One section ridden once on each of `efforts`' dates, forward, at its time.
fn section_ridden(engine: &mut PersistentEngine, id: &str, efforts: &[(i64, f64)]) {
    engine
        .db
        .execute(
            "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                                   distance_meters, disabled, version)
             VALUES (?1, 'auto', ?1, 'Ride', '[]', 800.0, 0, 1)",
            [id],
        )
        .expect("section");
    for (n, &(date, lap)) in efforts.iter().enumerate() {
        let activity = format!("{id}_{n}");
        engine
            .add_activity(activity.clone(), track(), "Ride".into())
            .expect("activity");
        engine
            .db
            .execute(
                "INSERT INTO activity_metrics (activity_id, name, date, distance, moving_time,
                     elapsed_time, elevation_gain, sport_type)
                 VALUES (?1, ?1, ?2, 800.0, 200, 200, 0, 'Ride')",
                rusqlite::params![activity, date],
            )
            .expect("metrics");
        engine
            .db
            .execute(
                "INSERT INTO section_activities (section_id, activity_id, direction,
                     start_index, end_index, distance_meters, lap_time, lap_pace, excluded)
                 VALUES (?1, ?2, 'same', 0, 2, 800.0, ?3, ?4, 0)",
                rusqlite::params![id, activity, lap, 800.0 / lap],
            )
            .expect("traversal");
    }
}

/// Scenario: one section ridden five times five years ago and once today, and
/// one ridden three times last December and three times this December.
///
/// Expected behaviour: the stored inputs, like the scan, count back from the
/// newest effort and stop at the reach. The first section has no improvement
/// and no trend, the fallback of first against last included; the second reads
/// faster and names last December as how far it went back.
#[test]
fn the_ranking_counts_back_only_as_far_as_the_reach() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    let years_ago = NOW - 5 * 365 * DAY;
    let mut long_ago: Vec<(i64, f64)> = (0..5).map(|n| (years_ago + n * DAY, 600.0)).collect();
    long_ago.push((NOW, 500.0));
    section_ridden(&mut engine, "long_ago", &long_ago);
    let last_december = NOW - 369 * DAY;
    let yearly = [
        (last_december, 600.0),
        (NOW - 367 * DAY, 600.0),
        (NOW - 365 * DAY, 600.0),
        (NOW - 4 * DAY, 500.0),
        (NOW - 2 * DAY, 500.0),
        (NOW - DAY, 500.0),
    ];
    section_ridden(&mut engine, "yearly", &yearly);
    refresh_rank_inputs(&engine.db).expect("refresh");
    assert_exact(&engine, "dated efforts");

    let ranked = ranked_sections_by_sports(&engine.db, &sports(), 10, &BTreeMap::new());
    let row = |id: &str| {
        ranked[0]
            .sections
            .iter()
            .find(|s| s.section_id == id)
            .unwrap_or_else(|| panic!("{id} is ranked"))
            .clone()
    };
    let old = row("long_ago");
    assert_eq!(old.trend, 0);
    assert_eq!(old.improvement_change, None);
    assert_eq!(old.improvement_basis, None);
    assert_eq!(old.improvement_since, None);
    assert_eq!(old.improvement_score, 0.5);

    let yearly = row("yearly");
    assert_eq!(yearly.trend, 1);
    assert_eq!(
        yearly.improvement_basis,
        Some(crate::FfiImprovementBasis::MedianOfThree)
    );
    assert!((yearly.improvement_change.unwrap() - 100.0 / 600.0).abs() < 1e-9);
    assert_eq!(yearly.improvement_since, Some(last_december as f64));
}

/// More laps on the activity `section_ridden` made as `{id}_{n}`, each its own
/// traversal of the section after the first.
fn extra_laps(engine: &PersistentEngine, id: &str, n: usize, laps: &[f64]) {
    for (k, &lap) in laps.iter().enumerate() {
        engine
            .db
            .execute(
                "INSERT INTO section_activities (section_id, activity_id, direction,
                     start_index, end_index, distance_meters, lap_time, lap_pace, excluded)
                 VALUES (?1, ?2, 'same', ?3, ?4, 800.0, ?5, ?6, 0)",
                rusqlite::params![
                    id,
                    format!("{id}_{n}"),
                    10 + k as i64,
                    12 + k as i64,
                    lap,
                    800.0 / lap
                ],
            )
            .expect("extra lap");
    }
}

/// The stored trend of the one section `id`, after a refresh, checked against
/// the scan.
fn stored_trend(engine: &PersistentEngine, id: &str) -> i8 {
    refresh_rank_inputs(&engine.db).expect("refresh");
    assert_exact(engine, "trend over outings");
    ranked_sections_by_sports(&engine.db, &sports(), 10, &BTreeMap::new())[0]
        .sections
        .iter()
        .find(|s| s.section_id == id)
        .unwrap_or_else(|| panic!("{id} is ranked"))
        .trend
}

fn ridden_daily(id: &str, times: &[f64]) -> PersistentEngine {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    let efforts: Vec<(i64, f64)> = times
        .iter()
        .enumerate()
        .map(|(n, &t)| (NOW + n as i64 * DAY, t))
        .collect();
    section_ridden(&mut engine, id, &efforts);
    engine
}

/// Scenario: five single outings at 300 s, then one outing with six laps,
/// 300 three times and 240 three times.
///
/// Expected behaviour: the stored trend counts six outings, the last of them
/// 240 s, which is scatter and not a change. Read as eleven passes the last six
/// laps would show 300 against 240, a faster arrow.
#[test]
fn laps_of_one_outing_are_one_outing_in_the_stored_trend() {
    let engine = ridden_daily("laps", &[300.0; 6]);
    extra_laps(&engine, "laps", 5, &[300.0, 300.0, 240.0, 240.0, 240.0]);
    assert_eq!(stored_trend(&engine, "laps"), 0);
}

/// Scenario: twelve outings on one section, the times of one real run section
/// that scatter by ten per cent and went nowhere.
///
/// Expected behaviour: steady. The medians of three, 472 then 483, read it as
/// slower.
#[test]
fn a_noisy_series_with_no_change_has_no_stored_arrow() {
    let engine = ridden_daily(
        "noisy",
        &[
            481.0, 461.0, 494.0, 497.0, 455.0, 424.0, 472.0, 493.0, 444.0, 523.0, 483.0, 405.0,
        ],
    );
    assert_eq!(stored_trend(&engine, "noisy"), 0);
}

/// Scenario: nine outings near 300 s with three per cent scatter, then three at
/// 240 s; and the mirror, three at 360 s.
///
/// Expected behaviour: a change that clears the series' own scatter shows, the
/// quicker as faster and the slower as slower.
#[test]
fn a_change_past_the_scatter_has_a_stored_arrow() {
    let before = [
        300.0, 309.0, 291.0, 306.0, 294.0, 303.0, 297.0, 309.0, 291.0,
    ];
    let with = |last: f64| {
        let mut times = before.to_vec();
        times.extend([last; 3]);
        times
    };
    assert_eq!(
        stored_trend(&ridden_daily("quick", &with(240.0)), "quick"),
        1
    );
    assert_eq!(
        stored_trend(&ridden_daily("slow", &with(360.0)), "slow"),
        -1
    );
}

/// Scenario: five outings, the last two far quicker than the three before.
///
/// Expected behaviour: under six outings there are not two windows, so steady.
#[test]
fn five_outings_have_no_stored_arrow() {
    let engine = ridden_daily("few", &[600.0, 600.0, 600.0, 400.0, 400.0]);
    assert_eq!(stored_trend(&engine, "few"), 0);
}

/// The virtual machine steps one refresh takes after a single traversal of
/// section `s0` changes, in a library of `sections` sections.
fn refresh_steps_after_one_change(sections: usize) -> u64 {
    let mut engine = library(sections, 8);
    refresh_rank_inputs(&engine.db).unwrap();
    engine
        .db
        .execute(
            "UPDATE section_activities SET lap_time = 150.0
             WHERE section_id = 's0' AND activity_id = 'a0_7'",
            [],
        )
        .expect("mark s0");
    assert_eq!(dirty(&engine), 1);
    let steps = std::sync::Arc::new(std::sync::atomic::AtomicU64::new(0));
    let counter = steps.clone();
    engine
        .db
        .progress_handler(
            1,
            Some(move || {
                counter.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                false
            }),
        )
        .unwrap();
    refresh_rank_inputs(&engine.db).unwrap();
    engine.db.progress_handler(1, None::<fn() -> bool>).unwrap();
    steps.load(std::sync::atomic::Ordering::SeqCst)
}

/// Scenario: one section's traversal changes in a small library and in one
/// five times the size.
///
/// Expected behaviour: the refresh takes the same steps in both, because it
/// reads and writes the one marked section and nothing it did not mark.
#[test]
fn a_refresh_of_one_section_costs_the_same_in_a_larger_library() {
    let small = refresh_steps_after_one_change(6);
    let large = refresh_steps_after_one_change(30);
    assert!(
        large as f64 <= small as f64 * 1.5,
        "refreshing one section took {large} steps in a library of 30 sections and {small} in 6"
    );
}
