//! One answer to "have I already asked for this", and what it costs to forget.
//!
//! Three mechanisms answered it before this: `spawn_once`'s process-local
//! `HashSet`, the exclusive sync slot's bare boolean, and a TypeScript `Set`
//! of accepted windows. Only the first is a real key, so the store adopts its
//! vocabulary and nothing else's.
//!
//! What is held here is attempt bookkeeping, never a work row. Every pending
//! set in the engine is derived by negation from a completion marker, and
//! migration `020`'s own comment records what a stored failure row cost the
//! last time one existed.

use rusqlite::Connection;
use tempfile::TempDir;
use veloqrs::PersistentEngine;
use veloqrs::persistence::attempts::{Claim, JobKey, Release};
use veloqrs::persistence::start::FfiStartOutcome;

use crate::migration_support::*;

fn engine(dir: &TempDir) -> PersistentEngine {
    let path = dir.path().join("attempts.db");
    PersistentEngine::new(path.to_str().expect("path")).expect("engine opens")
}

// ---------------------------------------------------------------------------
// Identity
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// The lease
// ---------------------------------------------------------------------------

/// The lease is a generation a restart invalidates, not a timeout. A process
/// that was killed mid-fetch leaves a claimed row behind, and the next launch
/// has to free it whether that process exited cleanly, was killed or panicked.
/// Proved by minting the generation, never by waiting.
#[test]
fn a_restart_frees_every_lease_without_waiting() {
    let dir = TempDir::new().expect("tempdir");
    let engine = engine(&dir);
    let key = JobKey::new("streams", &["a1", "watts"]);

    engine.claim_job(&key, 1_000).expect("claim");
    assert!(matches!(
        engine.claim_job(&key, 1_001).expect("held"),
        Claim::InFlight
    ));

    let before = engine.lease_generation().expect("generation");
    let after = engine.mint_lease_generation().expect("mint");
    assert_eq!(after, before + 1, "a launch mints exactly one generation");

    assert!(
        matches!(
            engine.claim_job(&key, 1_002).expect("claim after restart"),
            Claim::Taken
        ),
        "a lease from a process that is gone stranded the key"
    );
}

// ---------------------------------------------------------------------------
// The backoff
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// What it is, and what it is not
// ---------------------------------------------------------------------------

/// The store is `Derived`: losing it costs at most one extra attempt at the
/// base delay, which is time and not information. Salvaging it would carry a
/// backed-off row into a fresh database whose underlying data did not survive,
/// which is migration `020`'s bug rebuilt in a new table.
#[test]
fn a_quarantine_salvage_leaves_the_attempt_store_empty() {
    let dir = TempDir::new().expect("tempdir");
    let corrupt = dir.path().join("corrupt.db");
    {
        let engine = PersistentEngine::new(corrupt.to_str().expect("path")).expect("engine");
        let key = JobKey::new("detail", &["a1"]);
        engine.claim_job(&key, 1_000).expect("claim");
        engine
            .release_job(&key, Release::failed(FfiStartOutcome::Failed, None), 1_000)
            .expect("release");
        assert!(engine.job_attempt(&key).expect("read").is_some());
    }

    let fresh_path = dir.path().join("fresh.db");
    let fresh = PersistentEngine::new(fresh_path.to_str().expect("path")).expect("engine");
    fresh.salvage_ledger_from(corrupt.to_str().expect("path"));

    let conn = Connection::open(&fresh_path).expect("open");
    let rows: i64 = conn
        .query_row("SELECT count(*) FROM job_attempts", [], |r| r.get(0))
        .expect("count");
    assert_eq!(
        rows, 0,
        "the salvage carried attempt bookkeeping into a database whose data \
         did not survive"
    );
}

/// Every 0.3.x build shipped schema 12, so this is the upgrade a real device takes.
#[test]
fn test_schema_twelve_upgrade_keeps_every_live_table() {
    let dir = TempDir::new().expect("tempdir");
    let path = dir.path().join("v12.db");
    let seeded = seed_at_version(&path, 12);
    let before = tables_at(&seeded);
    seeded
        .execute(
            "INSERT INTO settings (key, value) VALUES ('attempt-store-probe', 'a1')",
            [],
        )
        .expect("seed a row the upgrade must not touch");
    drop(seeded);

    let engine = PersistentEngine::new(path.to_str().expect("path")).expect("upgrade opens");
    drop(engine);

    let conn = Connection::open(&path).expect("open");
    let after = tables_at(&conn);
    for table in &before {
        if table == "ftp_history" {
            assert!(
                !after.contains(table),
                "the unused FTP copy was not dropped"
            );
            continue;
        }
        assert!(
            after.contains(table),
            "the upgrade dropped {table}, which held one athlete's data"
        );
    }
    assert!(
        after.iter().any(|t| t == "job_attempts"),
        "the upgrade did not create the attempt store"
    );
    let probe: String = conn
        .query_row(
            "SELECT value FROM settings WHERE key = 'attempt-store-probe'",
            [],
            |r| r.get(0),
        )
        .expect("the seeded row survived");
    assert_eq!(probe, "a1");
}
