//! Scenario: a map-corrected activity shows the climb its device recorded.
//!
//! Expected behaviour: the detail read of that activity carries the shown
//! figure and the figure intervals.icu sent, so the screen can say which one
//! it draws. An activity with no correction, or no settled climb, carries none.

use super::PersistentEngine;
use crate::persistence::recorded_climbs::{self, ReplacedClimb};
use crate::{FfiActivityBody, GpsPoint};
use serde_json::{Value, json};

const ACTIVITY_BODY: &str = include_str!("../../../tests/fixtures/intervals/activity_body.json");

fn engine_with(id: &str, corrected: bool, sent: f64) -> PersistentEngine {
    let mut raw: Value = serde_json::from_str(ACTIVITY_BODY).unwrap();
    raw["total_elevation_gain"] = json!(sent);
    raw["use_elevation_correction"] = json!(corrected);
    let mut engine = PersistentEngine::in_memory().unwrap();
    engine
        .save_provisional_activity(
            id,
            vec![GpsPoint::new(46.0, 7.0), GpsPoint::new(46.001, 7.001)],
            &FfiActivityBody {
                activity_id: id.into(),
                date: 1_773_473_400.0,
                raw: raw.to_string(),
            },
        )
        .unwrap();
    engine
}

fn settle(engine: &PersistentEngine, id: &str, gain: Option<f64>) {
    engine
        .db
        .execute(
            "INSERT OR REPLACE INTO recorded_climbs (activity_id, gain, settled_at)
             VALUES (?1, ?2, 0)",
            rusqlite::params![id, gain],
        )
        .unwrap();
    engine
        .db
        .execute(
            "UPDATE activity_bodies SET raw = raw WHERE activity_id = ?1",
            [id],
        )
        .unwrap();
}

#[test]
fn a_replaced_climb_carries_the_shown_figure_and_the_one_sent() {
    let engine = engine_with("local-run", true, 160.9);
    settle(&engine, "local-run", Some(118.0));

    let replaced = recorded_climbs::replaced(&engine.db, "local-run").unwrap();

    assert_eq!(
        replaced,
        Some(ReplacedClimb {
            shown: Some(118.0),
            sent: Some(160.9)
        })
    );
    let detail = crate::persistence::screens::pooled::activity_detail_data_with_key(
        &engine.db,
        "local-run",
        2,
        false,
    );
    assert_eq!(detail.replaced_climb, replaced);
}

#[test]
fn a_replaced_climb_with_no_recorded_elevation_shows_none() {
    let engine = engine_with("local-flat", true, 42.0);
    settle(&engine, "local-flat", None);

    assert_eq!(
        recorded_climbs::replaced(&engine.db, "local-flat").unwrap(),
        Some(ReplacedClimb {
            shown: None,
            sent: Some(42.0)
        })
    );
}

#[test]
fn an_activity_with_no_correction_or_no_settled_climb_carries_no_mark() {
    let engine = engine_with("local-plain", false, 90.0);
    settle(&engine, "local-plain", Some(80.0));
    assert_eq!(
        recorded_climbs::replaced(&engine.db, "local-plain").unwrap(),
        None
    );

    let owed = engine_with("local-owed", true, 90.0);
    assert_eq!(
        recorded_climbs::replaced(&owed.db, "local-owed").unwrap(),
        None
    );
    assert_eq!(
        recorded_climbs::replaced(&owed.db, "missing").unwrap(),
        None
    );
}
