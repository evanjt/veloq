use crate::persistence::PersistentEngine;

fn seed(engine: &PersistentEngine, id: &str, date: i64, eftp: f64, delta: f64) {
    engine
        .db
        .execute(
            "INSERT OR IGNORE INTO activity_metrics
             (activity_id, name, date, distance, moving_time, elapsed_time,
              elevation_gain, sport_type) VALUES (?, ?, ?, 0, 0, 0, 0, 'Ride')",
            rusqlite::params![id, id, date],
        )
        .expect("write activity metrics");
    engine
        .set_eftp_change(id, date, eftp, delta, &format!("{id} ride"))
        .expect("write marker");
}

/// Scenario: the activities that moved the accepted eFTP were derived in
/// TypeScript from a parsed body per activity, beside an engine that
/// stores everything else the fitness plot draws.
///
/// Expected behaviour: the engine answers with the markers, oldest first.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_markers_come_back_oldest_first() {
    let engine = PersistentEngine::in_memory().unwrap();
    seed(&engine, "b", 1_700_100_000, 372.0, 5.0);
    seed(&engine, "a", 1_700_000_000, 367.0, 20.0);

    let markers = engine.eftp_changes();

    assert_eq!(
        markers
            .iter()
            .map(|m| m.activity_id.as_str())
            .collect::<Vec<_>>(),
        vec!["a", "b"]
    );
    assert_eq!(markers[0].eftp, 367.0);
    assert_eq!(markers[0].delta, 20.0);
    assert_eq!(markers[0].activity_name, "a ride");
}

/// The fitness plot draws the markers beside the trend it reads, so the
/// trend carries them in every window, estimates or none.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_ftp_trend_carries_the_markers_in_any_window() {
    let engine = PersistentEngine::in_memory().unwrap();
    seed(&engine, "b", 1_700_100_000, 372.0, 5.0);
    seed(&engine, "a", 1_700_000_000, 367.0, 20.0);

    for lookback in [30, 90] {
        let trend = engine.get_ftp_trend_over_to("2026-09-05", lookback);
        assert_eq!(
            trend
                .changes
                .iter()
                .map(|m| m.activity_id.as_str())
                .collect::<Vec<_>>(),
            vec!["a", "b"],
            "lookback {lookback}"
        );
    }
}

/// A resync reports the same activity again, and the marker is one row.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn re_reporting_an_activity_leaves_one_marker() {
    let engine = PersistentEngine::in_memory().unwrap();
    seed(&engine, "a", 1_700_000_000, 367.0, 20.0);
    seed(&engine, "a", 1_700_000_000, 368.0, 21.0);

    let markers = engine.eftp_changes();

    assert_eq!(markers.len(), 1);
    assert_eq!(markers[0].eftp, 368.0);
}

/// A library that has never moved its eFTP has no markers, not an error.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_library_with_no_changes_answers_with_nothing() {
    let engine = PersistentEngine::in_memory().unwrap();

    assert!(engine.eftp_changes().is_empty());
}
