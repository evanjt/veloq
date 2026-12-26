use super::record;
use crate::persistence::PersistentEngine;
use crate::persistence::insights::rank::{self, Ranked};
use crate::{FfiDroppedInsight, FfiInsightCandidate, FfiInsightScore};
use tempfile::TempDir;

fn library(dir: &TempDir) -> PersistentEngine {
    PersistentEngine::new(dir.path().join("outcomes.db").to_str().unwrap()).unwrap()
}

fn card(category: &str, key: &str, section: &str) -> FfiInsightCandidate {
    FfiInsightCandidate {
        category: category.to_string(),
        key: key.to_string(),
        args: vec![crate::persistence::insights::number("best_time", 300.0)],
        source_date: 1_782_000_000.0,
        section_id: Some(section.to_string()),
        route_id: None,
        sport_type: Some("Ride".to_string()),
        priority: 2,
        confidence: None,
        repetition_count: None,
        signal_delta: None,
        direction: None,
        verdict: None,
        rows: Vec::new(),
        history: Vec::new(),
        changes: Vec::new(),
    }
}

fn score(total: f64) -> FfiInsightScore {
    FfiInsightScore {
        total,
        base: total,
        confidence: 0.0,
        category: 0.0,
        specificity: 0.0,
        temporal_self: 0.0,
        signal: 0.0,
        ranking: 0.0,
    }
}

fn shown() -> Ranked {
    Ranked {
        cards: vec![card("section_pr", "record", "canal")],
        scores: vec![score(80.0)],
        dropped: Vec::new(),
    }
}

fn shown_and_left_out() -> Ranked {
    let mut ranked = shown();
    ranked.dropped.push(FfiDroppedInsight {
        candidate: card("period_comparison", "week", "none"),
        reason: rank::CATEGORY_CAP.to_string(),
        score: Some(score(40.0)),
    });
    ranked
}

fn rows(engine: &PersistentEngine) -> Vec<(String, bool, Option<String>)> {
    engine
        .db
        .prepare("SELECT message_key, kept, reason FROM insight_outcomes ORDER BY id")
        .unwrap()
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))
        .unwrap()
        .map(Result::unwrap)
        .collect()
}

/// The same bundle asked twice stores one outcome, a changed one stores a
/// second with the dropped card's reason, and a sign-out leaves none.
#[test]
fn an_outcome_is_stored_once_until_it_changes() {
    let dir = TempDir::new().unwrap();
    let mut engine = library(&dir);

    assert!(record(&engine.db, None, &shown()).unwrap());
    assert!(!record(&engine.db, None, &shown()).unwrap());
    assert_eq!(rows(&engine).len(), 1);

    assert!(record(&engine.db, Some("run-1"), &shown_and_left_out()).unwrap());
    let stored = rows(&engine);
    assert_eq!(stored.len(), 3, "the changed bundle is a second outcome");
    assert_eq!(
        stored[2],
        (
            "week".to_string(),
            false,
            Some("category_cap".to_string())
        )
    );
    assert!(!record(&engine.db, None, &shown_and_left_out()).unwrap());

    engine.clear().unwrap();
    assert!(rows(&engine).is_empty());
}

/// Only the newest outcomes are kept.
#[test]
fn only_the_newest_outcomes_are_kept() {
    let dir = TempDir::new().unwrap();
    let engine = library(&dir);
    for n in 0..(super::KEPT_OUTCOMES + 20) {
        let mut ranked = shown();
        ranked.cards[0].section_id = Some(format!("section-{n}"));
        record(&engine.db, None, &ranked).unwrap();
    }
    assert_eq!(rows(&engine).len() as i64, super::KEPT_OUTCOMES);
    let last: String = engine
        .db
        .query_row(
            "SELECT section_id FROM insight_outcomes ORDER BY id DESC LIMIT 1",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(last, format!("section-{}", super::KEPT_OUTCOMES + 19));
}

/// A record backup carries the outcomes, a restore twice places them once, and
/// a restored outcome is not repeated by the next stored batch.
#[test]
fn outcomes_travel_in_a_record_backup() {
    let dir = TempDir::new().unwrap();
    let source = library(&dir);
    record(&source.db, None, &shown_and_left_out()).unwrap();
    let payload = serde_json::to_string(
        &crate::persistence::record_backup::collect_record_payload(&source.db).unwrap(),
    )
    .unwrap();

    let mut fresh = PersistentEngine::new(dir.path().join("fresh.db").to_str().unwrap()).unwrap();
    fresh.restore_record_json(&payload).unwrap();
    fresh.restore_record_json(&payload).unwrap();
    assert_eq!(rows(&fresh), rows(&source));
    assert!(!record(&fresh.db, None, &shown_and_left_out()).unwrap());
}
