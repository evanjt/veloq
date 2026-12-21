//! How much of the athlete's library is on the device, counted off the census.
//!
//! Every progress figure before this one was the current run's own queue, so a
//! library of 1,598 rides with 400 tracks stored reported "12/12" and then
//! nothing. The census says what the account holds; `activity_bodies` and
//! `gps_tracks` say what the device has, and the difference is what the sync
//! row reports.
//!
//! Two pairs, because they converge at different times: the activity pages
//! arrive with the window syncs and the tracks with the GPS pass.
//!
//! Run: `cargo test --test app -p veloqrs -- library_coverage::`

use tempfile::TempDir;
use veloqrs::PersistentEngine;
use veloqrs::net::types::ActivityCensusEntry;
use veloqrs::{GpsPoint, LibraryCoverage};

fn engine(dir: &TempDir) -> PersistentEngine {
    let path = dir.path().join("routes.db");
    PersistentEngine::new(path.to_str().expect("utf-8")).expect("open")
}

fn entry(id: &str, day: &str, has_latlng: bool) -> ActivityCensusEntry {
    ActivityCensusEntry {
        id: id.to_string(),
        start_date_local: Some(format!("{day}T06:00:00")),
        created: Some(format!("{day}T00:00:00Z")),
        icu_sync_date: Some(format!("{day}T00:10:00Z")),
        has_latlng,
        has_series: false,
    }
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

fn store_track(engine: &mut PersistentEngine, id: &str) {
    let coords = vec![
        GpsPoint {
            latitude: 47.5,
            longitude: 8.7,
            elevation: None,
        },
        GpsPoint {
            latitude: 47.51,
            longitude: 8.71,
            elevation: None,
        },
    ];
    engine
        .add_activities_batch(vec![(id.to_string(), coords, "Ride".to_string())])
        .expect("track");
}

/// Two rides with a track upstream and one indoor session, all three stored and
/// marked, and one of the two tracks on the device.
fn partly_downloaded(dir: &TempDir) -> PersistentEngine {
    let mut engine = engine(dir);
    let census = [
        entry("a1", "2026-03-02", true),
        entry("a2", "2026-03-09", true),
        entry("a3", "2026-03-16", false),
    ];
    engine
        .record_activity_census("i1", &census)
        .expect("census");
    for (i, e) in census.iter().enumerate() {
        store_body(&mut engine, &e.id, 1_770_000_000 + i as i64);
    }
    store_track(&mut engine, "a1");
    engine
}

/// The census is keyed on the athlete, so a second sign-in never reads the
/// first one's library as its own.
#[test]
fn a_second_athlete_reads_none_of_the_first_ones_library() {
    let dir = TempDir::new().expect("tempdir");
    let engine = partly_downloaded(&dir);

    assert_eq!(engine.library_coverage("i2"), LibraryCoverage::default());
}

fn days_ago(days: i64) -> String {
    (chrono::Local::now().date_naive() - chrono::Duration::days(days)).to_string()
}

/// Ten rides inside the default window, all fetched, and fifty dated two
/// years back that no download has reached.
fn recent_and_old(dir: &TempDir) -> PersistentEngine {
    let mut engine = engine(dir);
    let recent: Vec<_> = (0..10)
        .map(|i| entry(&format!("r{i}"), &days_ago(5 + i), true))
        .collect();
    let old: Vec<_> = (0..50)
        .map(|i| entry(&format!("o{i}"), &days_ago(730 + i), true))
        .collect();
    engine
        .record_activity_census("i1", &[recent.clone(), old].concat())
        .expect("census");
    for (i, e) in recent.iter().enumerate() {
        store_body(&mut engine, &e.id, 1_770_000_000 + i as i64);
    }
    engine
}

fn pair(coverage: LibraryCoverage) -> (i64, i64) {
    (coverage.upstream as i64, coverage.fetched as i64)
}

#[test]
fn another_athletes_window_does_not_move_this_ones_count() {
    let dir = TempDir::new().expect("tempdir");
    let engine = recent_and_old(&dir);
    engine
        .record_activity_window("i2", &days_ago(3 * 365))
        .expect("record");

    assert_eq!(pair(engine.library_coverage("i1")), (10, 10));
}

/// An install upgrading with no stored window keeps a library it had already
/// widened: the oldest stored activity says how far back the athlete went.
#[test]
fn an_upgraded_library_seeds_its_window_from_its_oldest_stored_activity() {
    let dir = TempDir::new().expect("tempdir");
    let mut engine = recent_and_old(&dir);
    let two_years = chrono::Local::now().timestamp() - 730 * 86_400;
    for i in 0..50 {
        store_body(&mut engine, &format!("o{i}"), two_years - i * 86_400);
    }

    assert_eq!(pair(engine.library_coverage("i1")), (60, 60));
}
