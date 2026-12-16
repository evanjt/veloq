//! Whether a date range holds nothing, owes a download, or is fully local.
//!
//! `window_is_covered` answers a sync's question, "do I still owe this
//! download", and a bool is enough for that. A chart asks a different one: an
//! empty axis is either an athlete who rode nothing that month or a month the
//! device never pulled, and those read identically when the answer collapses
//! to "no data".
//!
//! The census separates them. No row inside the range means the account holds
//! nothing there, and that is `Empty`. A row whose `fetched_sync_date` is NULL,
//! or no longer matches the `icu_sync_date` the census names, means the
//! download is still owed, and that is `NotFetched`. Everything else is
//! `Loaded`.
//!
//! An athlete whose census has never been pulled knows nothing, so the range is
//! `NotFetched` rather than `Empty`: an empty table is ignorance, not an empty
//! account, and calling it empty is what would tell a fresh sign-in they had
//! never trained.
//!
//! Run: `cargo test --test persistence -p veloqrs -- activity_range_coverage::`

use tempfile::TempDir;
use veloqrs::PersistentEngine;
use veloqrs::RangeCoverage;

use crate::fixture_support::census_entry;

fn engine(dir: &TempDir) -> PersistentEngine {
    let path = dir.path().join("routes.db");
    PersistentEngine::new(path.to_str().expect("utf-8")).expect("open")
}

fn store_body(engine: &mut PersistentEngine, id: &str, date: i64) {
    engine
        .store_synced_activity_bodies(
            "i1",
            &[(id.to_string(), date, format!("{{\"id\":\"{id}\"}}"))],
            &[id.to_string()],
            vec![veloqrs::ActivityMetrics {
                activity_id: id.to_string(),
                date,
                ..Default::default()
            }],
        )
        .expect("body");
}

/// A census spanning March, all of it stored and marked at the version the
/// census names: what a completed window sync leaves behind.
fn fetched_march(dir: &TempDir) -> PersistentEngine {
    let mut engine = engine(dir);
    let census = [
        census_entry("a1", "2026-03-02", "2026-03-02T00:10:00Z"),
        census_entry("a2", "2026-03-09", "2026-03-09T00:10:00Z"),
    ];
    engine
        .record_activity_census("i1", &census)
        .expect("census");
    for (i, e) in census.iter().enumerate() {
        store_body(&mut engine, &e.id, 1_770_000_000 + i as i64);
    }
    engine
}

#[test]
fn a_range_the_device_has_in_full_is_loaded() {
    let dir = TempDir::new().expect("tempdir");
    let engine = fetched_march(&dir);

    assert_eq!(
        engine.range_coverage("i1", "2026-03-01", "2026-03-31"),
        RangeCoverage::Loaded
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_range_the_census_names_nothing_in_is_empty() {
    let dir = TempDir::new().expect("tempdir");
    let engine = fetched_march(&dir);

    assert_eq!(
        engine.range_coverage("i1", "2026-04-01", "2026-04-30"),
        RangeCoverage::Empty
    );
}

#[test]
fn a_census_row_never_fetched_owes_the_range() {
    let dir = TempDir::new().expect("tempdir");
    let mut engine = engine(&dir);
    engine
        .record_activity_census(
            "i1",
            &[census_entry("a1", "2026-03-02", "2026-03-02T00:10:00Z")],
        )
        .expect("census");

    assert_eq!(
        engine.range_coverage("i1", "2026-03-01", "2026-03-31"),
        RangeCoverage::NotFetched
    );
}

/// The mark carries the version, so an activity edited upstream since the
/// download owes it again rather than reading as local.
#[test]
fn a_row_that_moved_upstream_since_the_fetch_owes_the_range() {
    let dir = TempDir::new().expect("tempdir");
    let mut engine = fetched_march(&dir);
    engine
        .record_activity_census(
            "i1",
            &[
                census_entry("a1", "2026-03-02", "2026-03-02T00:10:00Z"),
                census_entry("a2", "2026-03-09", "2026-03-11T08:00:00Z"),
            ],
        )
        .expect("census");

    assert_eq!(
        engine.range_coverage("i1", "2026-03-01", "2026-03-31"),
        RangeCoverage::NotFetched
    );
}

/// The whole point of the three-way: a range nobody has pulled must not read as
/// an account with nothing in it. The census is keyed on the athlete, so a
/// second sign-in reads its own coverage and never the first one's.
#[test]
fn an_athlete_the_census_does_not_hold_owes_every_range() {
    // (label, athlete read, whether the first athlete's census was fetched)
    let cases = [
        (
            "an_athlete_with_no_census_at_all_owes_every_range",
            "i1",
            false,
        ),
        (
            "a_second_athlete_reads_none_of_the_first_ones_coverage",
            "i2",
            true,
        ),
    ];
    for (label, athlete, fetched) in cases {
        let dir = TempDir::new().expect("tempdir");
        let engine = if fetched {
            fetched_march(&dir)
        } else {
            engine(&dir)
        };

        assert_eq!(
            engine.range_coverage(athlete, "2026-03-01", "2026-03-31"),
            RangeCoverage::NotFetched,
            "{label}"
        );
    }
}

/// The range is inclusive of both ends, and `start_date_local` carries a time
/// the caller's day boundary does not.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn both_ends_of_the_range_are_inside_it() {
    let dir = TempDir::new().expect("tempdir");
    let engine = fetched_march(&dir);

    assert_eq!(
        engine.range_coverage("i1", "2026-03-02", "2026-03-09"),
        RangeCoverage::Loaded
    );
    assert_eq!(
        engine.range_coverage("i1", "2026-03-03", "2026-03-08"),
        RangeCoverage::Empty
    );
}

/// An empty athlete id is no athlete, and answering `Empty` over a library that
/// holds nothing would tell a signed-out screen the account holds nothing.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn no_athlete_id_owes_the_range_of_a_library_holding_nothing() {
    let dir = TempDir::new().expect("tempdir");
    let engine = engine(&dir);

    assert_eq!(
        engine.range_coverage("", "2026-03-01", "2026-03-31"),
        RangeCoverage::NotFetched
    );
}

/// With no athlete nothing is owed a download, so the rides held answer for
/// themselves. The fixture's bodies start on 2 February.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn no_athlete_id_answers_from_the_rides_the_library_holds() {
    let dir = TempDir::new().expect("tempdir");
    let engine = fetched_march(&dir);

    assert_eq!(
        engine.range_coverage("", "2026-02-01", "2026-02-28"),
        RangeCoverage::Loaded
    );
    assert_eq!(
        engine.range_coverage("", "2026-03-01", "2026-03-31"),
        RangeCoverage::Empty
    );
}
