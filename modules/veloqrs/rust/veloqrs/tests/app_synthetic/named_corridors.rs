//! Contract suite for named corridors (D1): a section name is permanent user
//! data attached to ground, not to a catalogue row. Naming an auto section
//! must survive every event that legitimately rebuilds the catalogue (resync,
//! restart, cache clear, re-cut), must never suppress or freeze the corridor
//! it names, and must lose display precedence to a user-defined row name.
//! On a split, the piece covering the largest share of the named ground keeps
//! the name.
//!
//! The no-freeze gate was written here as D1's forward contract and stayed
//! red until D2 landed geometry adoption in the registry; it is live now.

use rusqlite::params;
use tracematch::scenarios::LifecycleCorpus;
use veloqrs::PersistentEngine;

use crate::fixture_support::default_corpus;
use crate::lifecycle_support::*;

/// Distinctive name that can never collide with the generated
/// "<section_word> N" pattern.
const NAME: &str = "Col des Planches";

fn corpus() -> LifecycleCorpus {
    default_corpus()
}

/// The one name read used everywhere: today the DB row, after D1 the
/// resolution overlay behind the same call.
fn section_name(engine: &PersistentEngine, id: &str) -> Option<String> {
    engine.get_section(id).and_then(|s| s.name)
}

/// Name as the list UI reads it, via the summaries path.
fn summary_name(engine: &PersistentEngine, id: &str) -> Option<String> {
    engine
        .get_section_summaries()
        .into_iter()
        .find(|s| s.id == id)
        .and_then(|s| s.name)
}

/// Ids of visible sections currently carrying `name`.
fn sections_named(engine: &PersistentEngine, snap: &SectionSnapshot, name: &str) -> Vec<String> {
    snap.sections
        .keys()
        .filter(|id| section_name(engine, id).as_deref() == Some(name))
        .cloned()
        .collect()
}

/// Exactly one visible section carries `NAME`, and it sits on `fp`'s ground.
fn assert_single_carrier(
    engine: &PersistentEngine,
    snap: &SectionSnapshot,
    fp: &SectionFingerprint,
    ctx: &str,
) {
    let named = sections_named(engine, snap, NAME);
    assert_eq!(
        named.len(),
        1,
        "{ctx}: expected exactly one section named {NAME:?}, found {named:?}"
    );
    let carrier = snap.sections.get(&named[0]).expect("named id in snapshot");
    assert!(
        ground_matches(fp, carrier),
        "{ctx}: the section named {NAME:?} ({}) does not sit on the named ground",
        named[0]
    );
    assert_eq!(
        summary_name(engine, &named[0]).as_deref(),
        Some(NAME),
        "{ctx}: summaries read path disagrees with get_section on the name"
    );
}

// ============================================================================
// Hand-built junction geometry for the split rule. A 2 km trunk ridden end to
// end, then later traffic that peels east at 45% and 60% of its length. The
// batch cut gives trunk pieces with 45/15/40 shares of the named ground, so
// the largest-share rule and an arc-length-midpoint rule disagree here on
// purpose: the midpoint (50%) falls inside the SMALLEST piece.
// ============================================================================

// ============================================================================
// GUARDS, green before D1, load-bearing after it. Never ignored.
// ============================================================================

#[test]
fn naming_roundtrip_and_unname() {
    let corpus = corpus();
    let (mut engine, _dir) = fresh_engine();
    let cold = ingest_step(&mut engine, "cold", &corpus.through_a());
    let (id, _) = busiest_section(&cold.snapshot).expect("cold detect produced a section");

    engine.set_section_name(&id, Some(NAME)).expect("set name");
    assert_eq!(section_name(&engine, &id).as_deref(), Some(NAME));
    assert_eq!(summary_name(&engine, &id).as_deref(), Some(NAME));
    assert_eq!(
        engine.get_all_section_names().get(&id).map(String::as_str),
        Some(NAME)
    );

    // Unname must clear the user's name. Not asserted against None: after D1
    // an unnamed auto row legitimately reads back its generated name.
    engine.set_section_name(&id, None).expect("clear name");
    assert_ne!(section_name(&engine, &id).as_deref(), Some(NAME));
    assert_ne!(summary_name(&engine, &id).as_deref(), Some(NAME));
}

// ============================================================================
// Durability contracts, the reason names are intents, not row data.
// ============================================================================

/// A full cache clear plus re-detect loses every auto row and its name today.
/// After D1 the name is an intent row that resolves onto the re-detected
/// corridor.
#[test]
fn name_survives_cache_clear_and_redetect() {
    let corpus = corpus();
    let (mut engine, _dir) = fresh_engine();
    let cold = ingest_step(&mut engine, "cold", &corpus.through_a());
    let (id, fp) = busiest_section(&cold.snapshot).expect("cold detect produced a section");
    engine.set_section_name(&id, Some(NAME)).expect("set name");

    engine
        .clear_routes_and_sections()
        .expect("clear_routes_and_sections");
    let after = ingest_step(&mut engine, "resync", &refs(&corpus.bucket_b_delta)).snapshot;
    assert_single_carrier(&engine, &after, &fp, "after cache clear + re-detect");
}

/// An ordinary incremental resync wipes non-durable auto rows before names
/// are re-read, so the name dies today. After D1 it follows the ground.
#[test]
fn name_survives_resync() {
    let corpus = corpus();
    let (mut engine, _dir) = fresh_engine();
    let cold = ingest_step(&mut engine, "cold", &corpus.through_a());
    let (id, fp) = busiest_section(&cold.snapshot).expect("cold detect produced a section");
    engine.set_section_name(&id, Some(NAME)).expect("set name");

    let after = ingest_step(&mut engine, "resync", &refs(&corpus.bucket_b_delta)).snapshot;
    assert_single_carrier(&engine, &after, &fp, "after one resync");
}

/// Restart drops all in-memory state; the following resync rebuilds the
/// catalogue from the DB plus a cold evidence cache. The name must ride
/// through both.
#[test]
fn name_survives_restart_and_resync() {
    let corpus = corpus();
    let (mut engine, dir) = fresh_engine();
    let cold = ingest_step(&mut engine, "cold", &corpus.through_a());
    let (id, fp) = busiest_section(&cold.snapshot).expect("cold detect produced a section");
    engine.set_section_name(&id, Some(NAME)).expect("set name");
    drop(engine);

    let path = dir.path().join("lifecycle.db");
    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("reopen");
    engine.load().expect("load after reopen");
    let after = ingest_step(&mut engine, "resync", &refs(&corpus.bucket_b_delta)).snapshot;
    assert_single_carrier(&engine, &after, &fp, "after restart + resync");
}

// ============================================================================
// Corridor listing, dormancy, migration, and raw-row contracts.
// ============================================================================

/// A legacy row name is promoted once, without disturbing existing intents.
#[test]
fn legacy_named_row_promotes_once_with_current_intent_schema() {
    let corpus = corpus();
    let (mut engine, dir) = fresh_engine();
    ingest_step(&mut engine, "cold", &corpus.through_a());
    let (id, _) = busiest_section(&snapshot(&mut engine)).expect("cold detect produced a section");
    drop(engine);

    let path = dir.path().join("lifecycle.db");
    {
        let db = rusqlite::Connection::open(&path).expect("raw open");
        db.execute_batch(
            "INSERT INTO section_intents (id, kind, polyline_json)
                 VALUES ('legacy_disabled', 'disabled', '[]');
             DELETE FROM schema_info WHERE key = 'named_backfill_done';",
        )
        .expect("reset the backfill marker");
        db.execute(
            "UPDATE sections SET name = 'Morning Berg', is_user_defined = 0 WHERE id = ?",
            params![id],
        )
        .expect("seed a legacy user name");
    }

    let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("reopen");
    engine.load().expect("load after reopen");
    let listed = engine.get_named_corridors();
    assert_eq!(
        listed.iter().filter(|c| c.name == "Morning Berg").count(),
        1,
        "the legacy name must be promoted to a named intent"
    );
    assert_eq!(section_name(&engine, &id).as_deref(), Some("Morning Berg"));
    engine
        .set_section_name(&id, Some(NAME))
        .expect("rename promoted intent");
    drop(engine);

    let engine = {
        let mut e = PersistentEngine::new(path.to_str().unwrap()).expect("second reopen");
        e.load().expect("load again");
        e
    };
    let db = rusqlite::Connection::open(&path).expect("raw verify open");
    let disabled: i64 = db
        .query_row(
            "SELECT COUNT(*) FROM section_intents WHERE id = 'legacy_disabled' AND kind = 'disabled'",
            [],
            |r| r.get(0),
        )
        .expect("count");
    assert_eq!(
        disabled, 1,
        "disabled rows must survive the backfill and reopens"
    );
    let named: i64 = db
        .query_row(
            "SELECT COUNT(*) FROM section_intents WHERE kind = 'named'",
            [],
            |r| r.get(0),
        )
        .expect("count");
    assert_eq!(named, 1, "the backfill must not duplicate on later reopens");
    drop(engine);
}
