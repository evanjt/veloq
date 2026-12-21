//! The tracks a GPS pass still owes, answered from the census and the stored
//! bodies without parsing a body's stream list.
//!
//! The pass used to filter a whole parsed library for `stream_types` carrying
//! `latlng`, minus the ids the device already held and the ones it had given
//! up on. The census now says which activities have a track upstream, so the
//! list is a read over it: marked, stored, not downloaded, not settled out,
//! inside the range the athlete selected.
//!
//! Run: `cargo test --test app -p veloqrs -- gps_fetch_candidates::`

use tempfile::TempDir;
use veloqrs::PersistentEngine;
use veloqrs::net::types::ActivityCensusEntry;
use veloqrs::persistence::{TRACK_FAILURE_LIMIT, TrackRefusalKind};

fn engine(dir: &TempDir) -> PersistentEngine {
    let path = dir.path().join("routes.db");
    PersistentEngine::new(path.to_str().expect("utf-8")).expect("open")
}

fn entry(id: &str, day: &str, has_latlng: bool) -> ActivityCensusEntry {
    ActivityCensusEntry {
        id: id.to_string(),
        start_date_local: Some(format!("{day}T06:30:00")),
        created: Some(format!("{day}T00:00:00Z")),
        icu_sync_date: Some(format!("{day}T00:10:00Z")),
        has_latlng,
        has_series: false,
    }
}

fn store_body(
    engine: &mut PersistentEngine,
    id: &str,
    raw_type: Option<&str>,
    metrics_sport: &str,
) {
    let raw = match raw_type {
        Some(kind) => format!("{{\"id\":\"{id}\",\"type\":\"{kind}\"}}"),
        None => format!("{{\"id\":\"{id}\"}}"),
    };
    engine
        .store_synced_activity_bodies(
            "i1",
            &[(id.to_string(), 1_770_000_000, raw)],
            &[id.to_string()],
            vec![veloqrs::ActivityMetrics {
                activity_id: id.to_string(),
                date: 1_770_000_000,
                sport_type: metrics_sport.to_string(),
                ..Default::default()
            }],
        )
        .expect("body");
}

fn library(dir: &TempDir, census: &[ActivityCensusEntry]) -> PersistentEngine {
    let mut engine = engine(dir);
    engine.record_activity_census("i1", census).expect("census");
    for e in census {
        store_body(&mut engine, &e.id, Some("Ride"), "Ride");
    }
    engine
}

fn ids(engine: &PersistentEngine, oldest: &str, newest: &str) -> Vec<String> {
    engine
        .gps_fetch_candidates("i1", oldest, newest)
        .into_iter()
        .map(|c| c.activity_id)
        .collect()
}

#[test]
fn a_track_given_up_on_is_not_a_candidate_until_the_activity_changes_upstream() {
    let dir = TempDir::new().expect("tempdir");
    let mut engine = library(
        &dir,
        &[
            entry("walk", "2026-03-02", true),
            entry("flaky", "2026-03-03", true),
            entry("ride", "2026-03-04", true),
        ],
    );
    engine
        .record_track_refusals("i1", &[("walk".to_string(), TrackRefusalKind::TooShort)])
        .expect("refusal");
    for _ in 0..TRACK_FAILURE_LIMIT {
        engine
            .record_track_fetch_outcomes("i1", &[], &["flaky".to_string()])
            .expect("failure");
    }
    assert_eq!(ids(&engine, "2026-01-01", "2026-12-31"), vec!["ride"]);

    // An edit upstream moves icu_sync_date, which retires both marks.
    let edited = ActivityCensusEntry {
        icu_sync_date: Some("2026-04-01T00:00:00Z".to_string()),
        ..entry("walk", "2026-03-02", true)
    };
    engine
        .record_activity_census(
            "i1",
            &[
                edited,
                ActivityCensusEntry {
                    icu_sync_date: Some("2026-04-01T00:00:00Z".to_string()),
                    ..entry("flaky", "2026-03-03", true)
                },
                entry("ride", "2026-03-04", true),
            ],
        )
        .expect("census");
    let mut again = ids(&engine, "2026-01-01", "2026-12-31");
    again.sort();
    assert_eq!(again, vec!["flaky", "ride", "walk"]);
}

#[test]
fn another_athletes_census_and_an_empty_athlete_answer_nothing() {
    let dir = TempDir::new().expect("tempdir");
    let engine = library(&dir, &[entry("ride", "2026-03-02", true)]);

    assert!(
        engine
            .gps_fetch_candidates("i2", "2026-01-01", "2026-12-31")
            .is_empty()
    );
    assert!(
        engine
            .gps_fetch_candidates("", "2026-01-01", "2026-12-31")
            .is_empty()
    );
}
