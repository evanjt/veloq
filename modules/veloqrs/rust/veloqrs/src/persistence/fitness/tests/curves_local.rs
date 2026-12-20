//! Curves worked out on the phone, on synthetic streams.
//!
//! Expected behaviour: a constant hour holds its watts at every duration to
//! the hour and none beyond; a short hard effort shows at its own length and
//! dilutes at a longer one; the library curve is the best of the rides in it;
//! the fit recovers the critical power and W' of a ride built from them; a
//! window the server filled is never rewritten here; and a stored server body
//! read later gives each point whose ride left its window to a ride still in
//! it.

use super::*;
use crate::persistence::PersistentEngine;
use crate::persistence::bodies::CurveKind;
use tempfile::TempDir;

fn ride(id: &str, at: i64, points: Vec<f32>) -> RideCurve {
    RideCurve {
        id: id.into(),
        name: format!("Ride {id}"),
        distance: 0.0,
        moving_time: 0.0,
        at,
        points,
    }
}

fn at_duration(curve: &[f32], secs: u32) -> f32 {
    curve[POWER_DURATIONS.iter().position(|&d| d == secs).unwrap()]
}

#[test]
fn a_constant_hour_holds_its_watts_to_the_hour_and_nothing_beyond() {
    let curve = mean_max(&vec![250.0; 3600], &POWER_DURATIONS);

    for (&secs, &watts) in POWER_DURATIONS.iter().zip(&curve) {
        if secs <= 3600 {
            assert_eq!(watts, 250.0, "{secs} s");
        } else {
            assert_eq!(watts, 0.0, "{secs} s is longer than the ride");
        }
    }
}

#[test]
fn one_hard_minute_shows_at_a_minute_and_dilutes_at_two() {
    let mut watts = vec![100.0; 600];
    watts[200..260].fill(300.0);

    let curve = mean_max(&watts, &POWER_DURATIONS);

    assert_eq!(at_duration(&curve, 60), 300.0);
    assert_eq!(at_duration(&curve, 120), 200.0);
    assert!(at_duration(&curve, 30) == 300.0);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_gap_in_the_clock_reads_as_nought_watts() {
    let time = [0.0, 1.0, 2.0, 5.0, 6.0];
    let watts = [Some(200.0), Some(200.0), Some(200.0), Some(200.0), None];

    let per_second = resample_1hz(Some(&time), &watts);

    assert_eq!(per_second, vec![200.0, 200.0, 200.0, 0.0, 0.0, 200.0, 0.0]);
}

#[test]
fn the_library_curve_takes_the_best_of_the_rides_at_each_duration() {
    let steady = ride("a", 10, mean_max(&vec![200.0; 1800], &POWER_DURATIONS));
    let mut surge = vec![100.0; 600];
    surge[0..60].fill(400.0);
    let surge = ride("b", 20, mean_max(&surge, &POWER_DURATIONS));

    let best = best_of(&[&steady, &surge], POWER_DURATIONS.len(), Sense::Highest);

    let slot = |secs: u32| POWER_DURATIONS.iter().position(|&d| d == secs).unwrap();
    assert_eq!(best.values[slot(60)], 400.0);
    assert_eq!(best.owner[slot(60)], Some(1));
    assert_eq!(best.values[slot(1200)], 200.0);
    assert_eq!(best.owner[slot(1200)], Some(0));
    assert_eq!(best.values[slot(3600)], 0.0);
    assert_eq!(best.owner[slot(3600)], None);
}

#[test]
fn the_fit_recovers_the_critical_power_and_w_prime_of_a_ride_built_from_them() {
    let (cp, w_prime) = (250.0, 20_000.0);
    let points: Vec<(f64, f64)> = [180.0, 300.0, 480.0, 720.0, 1200.0]
        .iter()
        .map(|t| (*t, cp * t + w_prime))
        .collect();

    let fit = critical_fit(&points).expect("supported");

    assert!((fit.critical - cp).abs() < 1e-6);
    assert!((fit.prime - w_prime).abs() < 1e-4);
    assert!((fit.r2 - 1.0).abs() < 1e-9);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_fit_with_too_few_points_or_a_negative_w_prime_is_not_supported() {
    assert!(critical_fit(&[(180.0, 45_000.0), (300.0, 75_000.0)]).is_none());
    // Work growing faster than a line through the origin gives a negative W'.
    let below = [(180.0, 10_000.0), (600.0, 150_000.0), (1200.0, 330_000.0)];
    assert!(critical_fit(&below).is_none());
}

#[test]
fn the_eftp_is_the_critical_power_when_the_fit_holds_and_95_percent_of_twenty_minutes_when_not() {
    let mut fitted = best_of(&[], POWER_DURATIONS.len(), Sense::Highest);
    for (slot, secs) in POWER_DURATIONS.iter().enumerate() {
        let t = f64::from(*secs);
        fitted.values[slot] = (250.0 * t + 20_000.0) / t;
    }
    assert!((eftp_of(&fitted).unwrap() - 250.0).abs() < 1e-6);

    let mut only_twenty = best_of(&[], POWER_DURATIONS.len(), Sense::Highest);
    let slot = POWER_DURATIONS.iter().position(|&d| d == 1200).unwrap();
    only_twenty.values[slot] = 300.0;
    assert_eq!(eftp_of(&only_twenty), Some(285.0));

    let nothing = best_of(&[], POWER_DURATIONS.len(), Sense::Highest);
    assert_eq!(eftp_of(&nothing), None);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_steady_run_takes_the_same_time_to_cover_each_distance_and_none_beyond_its_length() {
    let time: Vec<f64> = (0..=1000).map(f64::from).collect();
    let distance: Vec<f64> = time.iter().map(|t| t * 4.0).collect();

    let times = best_times(&time, &distance, &PACE_DISTANCES);

    let at = |metres: u32| times[PACE_DISTANCES.iter().position(|&d| d == metres).unwrap()];
    assert_eq!(at(400), 100.0);
    assert_eq!(at(1000), 250.0);
    assert_eq!(at(4000), 1000.0);
    assert_eq!(at(5000), 0.0, "the run is 4,000 m long");
}

#[test]
fn the_fastest_stretch_of_a_run_sets_its_best_time() {
    // 2 m/s, then 200 s at 5 m/s, then 2 m/s again.
    let mut time = Vec::new();
    let mut distance = Vec::new();
    let mut covered = 0.0;
    for second in 0..600 {
        let speed = if (200..400).contains(&second) {
            5.0
        } else {
            2.0
        };
        time.push(f64::from(second));
        distance.push(covered);
        covered += speed;
    }

    let times = best_times(&time, &distance, &[1000]);

    assert_eq!(times, vec![200.0]);
}

#[test]
fn the_pace_fit_recovers_the_critical_speed_and_d_prime() {
    let (cs, d_prime) = (4.0, 150.0);
    let points: Vec<(f64, f64)> = [200.0, 400.0, 800.0, 1200.0]
        .iter()
        .map(|t| (*t, cs * t + d_prime))
        .collect();

    let fit = critical_fit(&points).expect("supported");

    assert!((fit.critical - cs).abs() < 1e-9);
    assert!((fit.prime - d_prime).abs() < 1e-6);
}

fn window(days: i64) -> Window {
    Window {
        days,
        now: 1_700_100_000,
        earliest: 1_700_000_000,
    }
}

#[test]
fn the_power_body_reads_back_through_the_server_parser_with_the_fit_as_its_model() {
    let a = ride("a", 10, mean_max(&vec![220.0; 1500], &POWER_DURATIONS));
    let mut surge = vec![120.0; 900];
    surge[0..5].fill(900.0);
    let b = ride("b", 20, mean_max(&surge, &POWER_DURATIONS));

    let body = power_body(&[&a, &b], window(0), Some(70.0)).expect("reaches durations");
    let curve = crate::persistence::curves::parse_power_curve(&body, "Ride", 7).expect("parses");

    let slot = |secs: f64| curve.secs.iter().position(|s| *s == secs).unwrap();
    assert_eq!(curve.watts[slot(5.0)], 900.0);
    assert_eq!(curve.activity_ids.as_ref().unwrap()[slot(5.0)], "b");
    assert_eq!(curve.watts[slot(1200.0)], 220.0);
    assert_eq!(curve.weight, Some(70.0));
    assert!((curve.watts_per_kg.as_ref().unwrap()[slot(1200.0)] - 220.0 / 70.0).abs() < 1e-9);
    assert_eq!(curve.activities["b"].name, "Ride b");
    assert_eq!(curve.models.len(), 1);
    assert_eq!(curve.models[0].kind, MODEL_KIND);
    assert_eq!(curve.models[0].p_max, Some(900.0));
    assert_eq!(curve.source, "veloq");
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_window_no_ride_reaches_writes_no_body() {
    let short = ride("a", 10, vec![0.0; POWER_DURATIONS.len()]);
    assert!(power_body(&[&short], window(42), None).is_none());
    assert!(power_body(&[], window(42), None).is_none());
    assert!(pace_body(&[], window(42)).is_none());
}

// ----------------------------------------------------------------------------
// Storage
// ----------------------------------------------------------------------------

const RIDE_AT: i64 = 1_700_000_000;
const NOW: i64 = 1_700_100_000;

fn engine() -> (TempDir, PersistentEngine) {
    let dir = TempDir::new().unwrap();
    let engine =
        PersistentEngine::new(dir.path().join("curves_local.db").to_str().unwrap()).unwrap();
    (dir, engine)
}

fn stream(kind: &str, data: Vec<f64>) -> StreamDto {
    StreamDto {
        kind: kind.into(),
        data: data.into_iter().map(Some).collect(),
        data2: None,
        lists: None,
    }
}

fn add_activity(engine: &PersistentEngine, id: &str, sport: &str, at: i64, streams: &[StreamDto]) {
    engine
        .db
        .execute(
            "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng, max_lng,
                                     start_date, name, distance_meters, duration_secs)
             VALUES (?1, ?2, 0, 0, 0, 0, ?3, ?1, 0, 0)",
            params![id, sport, at],
        )
        .unwrap();
    engine
        .db
        .execute(
            "INSERT INTO activity_metrics (activity_id, name, date, distance, moving_time,
                                           elapsed_time, elevation_gain, sport_type)
             VALUES (?1, ?1, ?2, 0, 0, 0, 0, ?3)",
            params![id, at, sport],
        )
        .unwrap();
    crate::persistence::ride_sources::hold_stored_rides(&engine.db);
    engine.store_trackless_streams(id, streams).unwrap();
}

fn power_streams(watts: Vec<f64>) -> Vec<StreamDto> {
    let time: Vec<f64> = (0..watts.len()).map(|i| i as f64).collect();
    vec![stream("time", time), stream("watts", watts)]
}

fn body_of(
    engine: &PersistentEngine,
    kind: &str,
    sport: &str,
    days: i64,
) -> Option<(String, String)> {
    engine
        .db
        .query_row(
            "SELECT raw, source FROM curve_bodies
              WHERE kind = ?1 AND sport = ?2 AND days = ?3 AND gap = 0",
            params![kind, sport, days],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()
        .unwrap()
}

#[test]
fn a_garmin_only_library_gets_a_curve_from_its_rides_streams() {
    let (_dir, engine) = engine();
    add_activity(
        &engine,
        "src-garmin-1",
        "Ride",
        RIDE_AT,
        &power_streams(vec![250.0; 3600]),
    );

    refresh(&engine.db, NOW).unwrap();

    let (raw, source) = body_of(&engine, "power", "Ride", 0).expect("all-time curve");
    assert_eq!(source, SOURCE_LOCAL);
    let curve = crate::persistence::curves::parse_power_curve(&raw, "Ride", NOW).unwrap();
    let hour = curve.secs.iter().position(|s| *s == 3600.0).unwrap();
    assert_eq!(curve.watts[hour], 250.0);
    assert_eq!(
        *curve.secs.last().unwrap(),
        3600.0,
        "nothing past the ride's length"
    );
    assert_eq!(curve.activity_ids.unwrap()[hour], "src-garmin-1");
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_window_that_holds_no_ride_has_no_curve() {
    let (_dir, engine) = engine();
    add_activity(
        &engine,
        "src-garmin-1",
        "Ride",
        RIDE_AT,
        &power_streams(vec![250.0; 600]),
    );

    refresh(&engine.db, RIDE_AT + 30 * DAY_S).unwrap();

    assert!(body_of(&engine, "power", "Ride", 0).is_some());
    assert!(body_of(&engine, "power", "Ride", 365).is_some());
    assert!(
        body_of(&engine, "power", "Ride", 7).is_none(),
        "the ride is more than seven days old"
    );
}

#[test]
fn a_curve_the_server_sent_for_the_same_window_is_left_untouched() {
    let (_dir, engine) = engine();
    engine
        .set_curve_body(CurveKind::Power, "Ride", 0, false, r#"{"list":[]}"#)
        .unwrap();
    add_activity(
        &engine,
        "src-garmin-1",
        "Ride",
        RIDE_AT,
        &power_streams(vec![250.0; 600]),
    );

    refresh(&engine.db, NOW).unwrap();

    let (raw, source) = body_of(&engine, "power", "Ride", 0).unwrap();
    assert_eq!(raw, r#"{"list":[]}"#);
    assert_eq!(source, "intervals");
    assert_eq!(
        body_of(&engine, "power", "Ride", 365).unwrap().1,
        SOURCE_LOCAL
    );
}

#[test]
fn a_server_sync_of_a_window_takes_it_back_from_the_phone() {
    let (_dir, engine) = engine();
    add_activity(
        &engine,
        "src-garmin-1",
        "Ride",
        RIDE_AT,
        &power_streams(vec![250.0; 600]),
    );
    refresh(&engine.db, NOW).unwrap();
    assert_eq!(
        body_of(&engine, "power", "Ride", 0).unwrap().1,
        SOURCE_LOCAL
    );

    engine
        .set_curve_body(CurveKind::Power, "Ride", 0, false, r#"{"list":[]}"#)
        .unwrap();

    assert_eq!(body_of(&engine, "power", "Ride", 0).unwrap().1, "intervals");
}

#[test]
fn a_library_holding_an_intervals_activity_writes_a_curve_only_where_the_server_stored_none() {
    let (_dir, engine) = engine();
    add_activity(
        &engine,
        "i123",
        "Ride",
        RIDE_AT,
        &power_streams(vec![250.0; 600]),
    );
    add_activity(
        &engine,
        "src-garmin-1",
        "Ride",
        RIDE_AT + 100,
        &power_streams(vec![300.0; 600]),
    );
    engine
        .set_curve_body(CurveKind::Power, "Ride", 42, false, SERVER_POWER)
        .unwrap();

    refresh(&engine.db, NOW).unwrap();

    let (raw, source) = body_of(&engine, "power", "Ride", 0).expect("no server body for it");
    assert_eq!(source, SOURCE_LOCAL);
    let curve = crate::persistence::curves::parse_power_curve(&raw, "Ride", NOW).unwrap();
    assert_eq!(curve.watts[0], 300.0, "the best of every stored ride");
    assert_eq!(
        body_of(&engine, "power", "Ride", 42),
        Some((SERVER_POWER.to_string(), "intervals".to_string()))
    );
    let efforts: i64 = engine
        .db
        .query_row("SELECT COUNT(*) FROM wellness", [], |r| r.get(0))
        .unwrap();
    assert_eq!(efforts, 1, "the day no server serves is fitted");
}

/// A session with power and heart rate and no route, stored the way a phone's
/// health store hands it over. Answers the ride's key.
fn routeless_session(engine: &mut PersistentEngine) -> String {
    use crate::persistence::health_session::{HealthReading, HealthSession, Stored, store_session};
    let readings = |value: f64| {
        (0..1500)
            .map(|i| HealthReading {
                start_ms: (RIDE_AT + i) * 1000,
                end_ms: None,
                value,
            })
            .collect::<Vec<_>>()
    };
    let session = HealthSession {
        record_id: "indoor".into(),
        kind: "BIKING".into(),
        start_unix: RIDE_AT,
        end_unix: Some(RIDE_AT + 1500),
        heart_rate: readings(140.0),
        power: readings(210.0),
        ..HealthSession::default()
    };
    match store_session(
        engine,
        crate::persistence::SourceKind::HealthConnect,
        &session,
    )
    .unwrap()
    {
        Stored::Row { key, .. } => key,
        other => panic!("not stored: {other:?}"),
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_ride_with_no_track_is_in_the_power_curve_of_a_library_with_no_account() {
    let (_dir, mut engine) = engine();
    routeless_session(&mut engine);
    let curve = power_curve_ending(&engine.db, "Ride", 0, NOW, NOW)
        .unwrap()
        .expect("a power curve");

    assert_eq!(curve.watts.first(), Some(&210.0));
}

/// Scenario: a library intervals.icu serves holds a ride with no route that it
/// does not serve, stored with its figures and then as a release without them
/// left it.
///
/// Expected behaviour: the figures are kept as the streams are written, and a
/// ride without them is owed, counted and summarised by the backfill.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_ride_with_no_track_is_summarised_in_a_served_library() {
    use crate::persistence::fitness::curve_backfill::owed_ids;
    use crate::persistence::fitness::hr_curve::heart_rate_curve_ending;

    let (_dir, mut engine) = engine();
    engine
        .db
        .execute(
            "INSERT INTO wellness_intervals (date) VALUES ('2025-03-04')",
            [],
        )
        .unwrap();
    let key = routeless_session(&mut engine);
    let watts = |engine: &PersistentEngine| {
        power_curve_ending(&engine.db, "Ride", 0, NOW, NOW)
            .unwrap()
            .map(|curve| curve.watts[0])
    };
    assert_eq!(watts(&engine), Some(210.0));

    engine
        .db
        .execute("DELETE FROM activity_curves", [])
        .unwrap();
    let owed = heart_rate_curve_ending(&engine.db, "Ride", 0, NOW, NOW).unwrap();
    assert_eq!(owed.owed, 1);
    assert_eq!(owed_ids(&engine.db).unwrap(), [key]);

    engine
        .backfill_curve_figures_page_counted(&mut Default::default(), 25)
        .unwrap();
    assert_eq!(watts(&engine), Some(210.0));
}

#[test]
fn the_daily_eftp_is_written_in_the_wellness_sport_info_shape() {
    let (_dir, engine) = engine();
    add_activity(
        &engine,
        "src-garmin-1",
        "Ride",
        RIDE_AT,
        &power_streams(vec![200.0; 1500]),
    );

    refresh(&engine.db, NOW).unwrap();

    let raw: String = engine
        .db
        .query_row(
            "SELECT raw FROM wellness WHERE date = '2023-11-14'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    let body: Value = serde_json::from_str(&raw).unwrap();
    assert_eq!(body["sportInfo"][0]["type"], "Ride");
    assert_eq!(body["sportInfo"][0]["eftp"], 200.0);
    assert_eq!(body["sportInfo"][0]["source"], "veloq");
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_restored_garmin_only_library_gets_its_eftp_and_fitness_from_one_fold() {
    let (_dir, engine) = engine();
    add_activity(
        &engine,
        "src-garmin-1",
        "Ride",
        RIDE_AT,
        &power_streams(vec![200.0; 1500]),
    );
    set_training_load(&engine, "src-garmin-1", 100.0);

    fold_restored(&engine.db, NOW).unwrap();

    let raw: String = engine
        .db
        .query_row(
            "SELECT raw FROM wellness WHERE date = '2023-11-14'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    let body: Value = serde_json::from_str(&raw).unwrap();
    assert_eq!(body["sportInfo"][0]["eftp"], 200.0);
    assert!(
        veloq_fitness(&engine, RIDE_AT).is_some_and(|ctl| ctl > 0.0),
        "the ride's load builds fitness on its day"
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_daily_eftp_reads_only_the_ninety_days_before_the_day() {
    let (_dir, engine) = engine();
    let old = RIDE_AT - 100 * DAY_S;
    add_activity(
        &engine,
        "src-garmin-1",
        "Ride",
        old,
        &power_streams(vec![300.0; 1500]),
    );
    add_activity(
        &engine,
        "src-garmin-2",
        "Ride",
        RIDE_AT,
        &power_streams(vec![200.0; 1500]),
    );

    refresh(&engine.db, NOW).unwrap();

    let eftp = |date: &str| -> f64 {
        let raw: String = engine
            .db
            .query_row("SELECT raw FROM wellness WHERE date = ?1", [date], |r| {
                r.get(0)
            })
            .unwrap();
        serde_json::from_str::<Value>(&raw).unwrap()["sportInfo"][0]["eftp"]
            .as_f64()
            .unwrap()
    };
    assert_eq!(eftp("2023-11-14"), 200.0, "the 300 W ride is 100 days back");
    assert_eq!(eftp("2023-08-06"), 300.0);
}

#[test]
fn a_run_with_distance_and_clock_writes_a_pace_curve() {
    let (_dir, engine) = engine();
    let time: Vec<f64> = (0..=1300).map(f64::from).collect();
    let distance: Vec<f64> = time.iter().map(|t| t * 4.0).collect();
    add_activity(
        &engine,
        "src-garmin-2",
        "Run",
        RIDE_AT,
        &[stream("time", time), stream("distance", distance)],
    );

    refresh(&engine.db, NOW).unwrap();

    let (raw, source) = body_of(&engine, "pace", "Run", 0).expect("pace curve");
    assert_eq!(source, SOURCE_LOCAL);
    let curve = crate::persistence::curves::parse_pace_curve(&raw, "Run", NOW).unwrap();
    let at = |metres: f64| curve.distances.iter().position(|d| *d == metres).unwrap();
    assert_eq!(curve.times[at(400.0)], 100.0);
    assert_eq!(curve.times[at(5000.0)], 1250.0);
    assert!((curve.critical_speed.unwrap() - 4.0).abs() < 1e-6);
    assert_eq!(curve.source, "veloq");
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_second_refresh_with_nothing_new_changes_nothing() {
    let (_dir, engine) = engine();
    add_activity(
        &engine,
        "src-garmin-1",
        "Ride",
        RIDE_AT,
        &power_streams(vec![250.0; 600]),
    );
    refresh(&engine.db, NOW).unwrap();
    let first = body_of(&engine, "power", "Ride", 0);

    refresh(&engine.db, NOW + 5).unwrap();

    assert_eq!(body_of(&engine, "power", "Ride", 0), first);
}

#[test]
fn signing_out_takes_the_ride_curves_with_it() {
    let (_dir, mut engine) = engine();
    add_activity(
        &engine,
        "src-garmin-1",
        "Ride",
        RIDE_AT,
        &power_streams(vec![250.0; 600]),
    );
    refresh(&engine.db, NOW).unwrap();

    engine.clear().unwrap();

    let held: i64 = engine
        .db
        .query_row("SELECT COUNT(*) FROM activity_curves", [], |r| r.get(0))
        .unwrap();
    assert_eq!(held, 0);
}

// ----------------------------------------------------------------------------
// A window that closed before today
// ----------------------------------------------------------------------------

fn figures_of(engine: &PersistentEngine, id: &str) -> Option<Vec<f32>> {
    engine
        .db
        .query_row(
            "SELECT points FROM activity_curves WHERE activity_id = ?1",
            params![id],
            |row| row.get::<_, Vec<u8>>(0),
        )
        .optional()
        .unwrap()
        .map(|blob| codec::deserialize(&blob).unwrap())
}

const WINDOW_END: i64 = RIDE_AT - 100 * DAY_S;

/// Three Garmin rides around a window of 30 days ending at `WINDOW_END`: one
/// inside it, one before it and one after it.
fn rides_around_a_window() -> (TempDir, PersistentEngine) {
    let (dir, engine) = engine();
    for (id, at, watts) in [
        ("src-before", WINDOW_END - 40 * DAY_S, 500.0),
        ("src-inside", WINDOW_END - 10 * DAY_S, 300.0),
        ("src-after", WINDOW_END + DAY_S, 600.0),
    ] {
        add_activity(&engine, id, "Ride", at, &power_streams(vec![watts; 1300]));
    }
    refresh(&engine.db, NOW).unwrap();
    (dir, engine)
}

fn watts_at(curve: &crate::persistence::curves::FfiPowerCurve, secs: f64) -> f64 {
    curve.watts[curve.secs.iter().position(|s| *s == secs).unwrap()]
}

#[test]
fn a_window_that_closed_earlier_holds_only_the_rides_inside_it() {
    let (_dir, engine) = rides_around_a_window();

    let curve = power_curve_ending(&engine.db, "Ride", 30, WINDOW_END, NOW)
        .unwrap()
        .expect("a ride is inside");

    assert_eq!(watts_at(&curve, 1200.0), 300.0);
    assert_eq!(
        curve.activities.keys().collect::<Vec<_>>(),
        vec!["src-inside"]
    );
    assert_eq!(curve.source, SOURCE_LOCAL);
    assert_eq!(curve.days, Some(30.0));
    assert_eq!(
        curve.end_date.as_deref(),
        Some(local_stamp(WINDOW_END).as_str())
    );
    assert_eq!(curve.fetched_at, NOW as f64);
}

#[test]
fn an_all_time_window_that_closed_earlier_holds_every_ride_up_to_its_end() {
    let (_dir, engine) = rides_around_a_window();

    let curve = power_curve_ending(&engine.db, "Ride", 0, WINDOW_END, NOW)
        .unwrap()
        .expect("a ride precedes it");

    assert_eq!(watts_at(&curve, 1200.0), 500.0);
    let mut held: Vec<_> = curve.activities.keys().cloned().collect();
    held.sort();
    assert_eq!(held, vec!["src-before"]);
}

#[test]
fn a_window_that_closed_earlier_with_no_ride_in_it_has_no_curve() {
    let (_dir, engine) = rides_around_a_window();

    let before_everything = WINDOW_END - 400 * DAY_S;
    assert!(
        power_curve_ending(&engine.db, "Ride", 30, before_everything, NOW)
            .unwrap()
            .is_none()
    );
    assert!(
        power_curve_ending(&engine.db, "Run", 30, WINDOW_END, NOW)
            .unwrap()
            .is_none(),
        "a sport with no ride reads as no curve, not as the cyclist's"
    );
}

#[test]
fn a_past_pace_window_holds_only_the_runs_inside_it() {
    let (_dir, engine) = engine();
    let time: Vec<f64> = (0..=1300).map(f64::from).collect();
    let run = |pace: f64| {
        vec![
            stream("time", time.clone()),
            stream("distance", time.iter().map(|t| t * pace).collect()),
        ]
    };
    add_activity(
        &engine,
        "src-fast-later",
        "Run",
        WINDOW_END + DAY_S,
        &run(5.0),
    );
    add_activity(
        &engine,
        "src-inside",
        "Run",
        WINDOW_END - 5 * DAY_S,
        &run(4.0),
    );
    refresh(&engine.db, NOW).unwrap();

    let curve = pace_curve_ending(&engine.db, "Run", 30, WINDOW_END, NOW)
        .unwrap()
        .expect("a run is inside");

    let at = |metres: f64| curve.distances.iter().position(|d| *d == metres).unwrap();
    assert_eq!(curve.times[at(400.0)], 100.0);
    assert_eq!(curve.source, SOURCE_LOCAL);
}

#[test]
fn a_window_closes_before_today_when_its_last_second_is_on_an_earlier_day() {
    let today = 20_000 * DAY_S;
    assert!(!ends_before_today(today + DAY_S - 1, today + 3600));
    assert!(!ends_before_today(today, today + 3600));
    assert!(ends_before_today(today - 1, today + 3600));
    assert!(ends_before_today(today - 400 * DAY_S, today + 3600));
}

#[test]
fn storing_an_intervals_activitys_streams_keeps_its_figures() {
    let (_dir, engine) = engine();
    add_activity(
        &engine,
        "i-ride",
        "Ride",
        RIDE_AT,
        &power_streams(vec![250.0; 1300]),
    );

    let points = figures_of(&engine, "i-ride").expect("a row after the streams were stored");

    assert_eq!(at_duration(&points, 1200), 250.0);
}

#[test]
fn streams_with_nothing_to_summarise_leave_the_activity_unsummarised() {
    let (_dir, engine) = engine();
    add_activity(
        &engine,
        "i-ride",
        "Ride",
        RIDE_AT,
        &[stream("time", (0..600).map(f64::from).collect())],
    );

    assert!(
        figures_of(&engine, "i-ride").is_none(),
        "no row, so a later write of power is the one that makes it"
    );
}

#[test]
fn a_later_write_of_power_replaces_the_figures_of_an_earlier_one() {
    let (_dir, engine) = engine();
    add_activity(
        &engine,
        "i-ride",
        "Ride",
        RIDE_AT,
        &power_streams(vec![200.0; 1300]),
    );

    engine
        .store_trackless_streams("i-ride", &power_streams(vec![260.0; 1300]))
        .unwrap();

    let points = figures_of(&engine, "i-ride").unwrap();
    assert_eq!(at_duration(&points, 1200), 260.0);
}

#[test]
fn a_garmin_only_librarys_ride_is_summarised_as_its_streams_are_stored() {
    let (_dir, engine) = engine();
    add_activity(
        &engine,
        "src-garmin-1",
        "Ride",
        RIDE_AT,
        &power_streams(vec![250.0; 1300]),
    );

    let points = figures_of(&engine, "src-garmin-1").expect("one writer in every library");
    assert_eq!(at_duration(&points, 1200), 250.0);
    refresh(&engine.db, NOW).unwrap();
    assert!(body_of(&engine, "power", "Ride", 0).is_some());
}

const SERVER_POWER: &str = r#"{
    "list": [{
        "start_date_local": "2023-11-01T00:00:00",
        "end_date_local": "2023-12-13T00:00:00",
        "days": 42,
        "weight": 70.0,
        "secs": [60, 300, 1200],
        "values": [400.0, 300.0, 250.0],
        "activity_id": ["i-ride", "i-ride", "i-ride"],
        "watts_per_kg": [5.0, 4.0, 3.0],
        "wkg_activity_id": ["i-ride", "i-ride", "i-ride"],
        "powerModels": [{"type": "ECP", "criticalPower": 240.0, "wPrime": 20000.0, "ftp": 245.0}]
    }],
    "activities": {
        "i-ride": {"id": "i-ride", "name": "Served", "start_date_local": "2023-12-01T08:00:00"}
    }
}"#;

const SERVER_PACE: &str = r#"{
    "list": [{
        "start_date_local": "2023-11-01T00:00:00",
        "end_date_local": "2023-12-13T00:00:00",
        "days": 42,
        "distance": [1000, 5000],
        "values": [200.0, 1100.0],
        "activity_id": ["i-run", "i-run"]
    }],
    "activities": {
        "i-run": {"id": "i-run", "name": "Served run", "start_date_local": "2023-12-01T08:00:00"}
    }
}"#;

const READ_AT: Clock = Clock {
    now_seconds: NOW,
    now_wall_seconds: NOW,
};

/// A library that holds one intervals.icu ride and one file ride 3 days
/// before `NOW`, the file ride holding `watts` for 1300 s.
fn mixed_library(file_ride_at: i64, watts: f64) -> (TempDir, PersistentEngine) {
    let (dir, engine) = engine();
    add_activity(
        &engine,
        "i-ride",
        "Ride",
        NOW - 5 * DAY_S,
        &power_streams(vec![250.0; 1300]),
    );
    crate::persistence::ride_sources::hold_for_test(&engine.db, "i-ride", "i-ride");
    add_activity(
        &engine,
        "src-file",
        "Ride",
        file_ride_at,
        &power_streams(vec![watts; 1300]),
    );
    engine
        .set_curve_body(CurveKind::Power, "Ride", 42, false, SERVER_POWER)
        .unwrap();
    (dir, engine)
}

#[test]
fn an_unserved_rides_better_best_joins_the_server_curve_and_is_marked() {
    let (_dir, engine) = mixed_library(NOW - 3 * DAY_S, 320.0);

    let (_, curve) = pooled_power(&engine, 42);
    let curve = curve.expect("a stored body");

    assert_eq!(watts_at(&curve, 300.0), 320.0);
    assert_eq!(
        watts_at(&curve, 60.0),
        400.0,
        "the server's higher figure stays"
    );
    assert_eq!(owner_at(&curve, 300.0), "src-file");
    assert_eq!(owner_at(&curve, 60.0), "i-ride");
    assert_eq!(curve.activities["src-file"].source, SOURCE_LOCAL);
    assert_eq!(curve.activities["i-ride"].source, "intervals");
    assert_eq!(
        curve.local_points as usize,
        curve.secs.len() - 1,
        "every point but the 60 s one is the file ride's"
    );
    assert_eq!(watts_at(&curve, 1200.0), 320.0);
    let per_kg = curve.watts_per_kg.as_ref().unwrap();
    let slot = curve.secs.iter().position(|s| *s == 300.0).unwrap();
    assert!((per_kg[slot] - 320.0 / 70.0).abs() < 1e-9);
    assert_eq!(curve.models.len(), 1);
    assert_eq!(
        curve.models[0].critical_power, 240.0,
        "the server's fit is not recomputed"
    );
}

#[test]
fn an_unserved_ride_outside_the_window_leaves_the_server_curve_as_it_is() {
    let (_dir, engine) = mixed_library(NOW - 60 * DAY_S, 320.0);

    let (_, curve) = pooled_power(&engine, 42);
    let curve = curve.expect("a stored body");
    let server = parse_power_curve(SERVER_POWER, "Ride", curve.fetched_at as i64).unwrap();

    assert_eq!(format!("{curve:?}").len(), format!("{server:?}").len());
    assert_eq!(curve.watts, server.watts);
    assert_eq!(curve.local_points, 0);
    assert_eq!(curve.source, "intervals");
}

#[test]
fn an_unserved_rides_lower_figures_and_a_served_ride_leave_the_server_points() {
    let (_dir, engine) = mixed_library(NOW - 3 * DAY_S, 200.0);

    let (_, curve) = pooled_power(&engine, 42);
    let curve = curve.expect("a stored body");

    assert_eq!(
        [60.0, 300.0, 1200.0].map(|secs| watts_at(&curve, secs)),
        [400.0, 300.0, 250.0]
    );
    assert_eq!(owner_at(&curve, 300.0), "i-ride");
}

#[test]
fn a_duration_the_server_curve_lacks_is_added_from_the_unserved_ride() {
    let (_dir, engine) = engine();
    add_activity(
        &engine,
        "i-ride",
        "Ride",
        NOW - 5 * DAY_S,
        &power_streams(vec![250.0; 1300]),
    );
    crate::persistence::ride_sources::hold_for_test(&engine.db, "i-ride", "i-ride");
    add_activity(
        &engine,
        "src-file",
        "Ride",
        NOW - DAY_S,
        &power_streams(vec![180.0; 1300]),
    );
    engine
        .set_curve_body(CurveKind::Power, "Ride", 42, false, SERVER_POWER)
        .unwrap();

    let (_, curve) = pooled_power(&engine, 42);
    let curve = curve.unwrap();

    assert_eq!(curve.secs.len(), curve.watts.len());
    assert_eq!(curve.activity_ids.as_ref().unwrap().len(), curve.secs.len());
    assert!(
        curve.secs.windows(2).all(|pair| pair[0] < pair[1]),
        "sorted"
    );
    assert_eq!(watts_at(&curve, 600.0), 180.0);
    assert_eq!(owner_at(&curve, 600.0), "src-file");
}

#[test]
fn an_unserved_run_beats_the_server_pace_time_and_is_marked() {
    let (_dir, engine) = engine();
    for (id, at) in [("i-run", NOW - 5 * DAY_S), ("src-run", NOW - DAY_S)] {
        add_activity(&engine, id, "Run", at, &[]);
    }
    crate::persistence::ride_sources::hold_for_test(&engine.db, "i-run", "i-run");
    // 5 m/s for 1300 s: 1000 m in 200 s ties the server, 5000 m in 1000 s beats it.
    let time: Vec<f64> = (0..1300).map(f64::from).collect();
    let distance: Vec<f64> = time.iter().map(|t| t * 5.0).collect();
    engine
        .store_trackless_streams(
            "src-run",
            &[stream("time", time), stream("distance", distance)],
        )
        .unwrap();
    engine
        .set_curve_body(CurveKind::Pace, "Run", 42, false, SERVER_PACE)
        .unwrap();

    let (_, curve) = crate::persistence::curves::pooled::pace_curve_with_unserved(
        &engine.db, "Run", 42, false, READ_AT,
    )
    .unwrap();
    let curve = curve.unwrap();

    let at = |metres: f64| curve.distances.iter().position(|d| *d == metres).unwrap();
    assert_eq!(curve.times[at(5000.0)], 1000.0);
    assert_eq!(curve.activity_ids.as_ref().unwrap()[at(5000.0)], "src-run");
    assert_eq!(
        curve.times[at(1000.0)],
        200.0,
        "a tie keeps the server's point"
    );
    assert_eq!(curve.activity_ids.as_ref().unwrap()[at(1000.0)], "i-run");
    assert!(curve.local_points >= 1);
    assert_eq!(curve.activities["src-run"].source, SOURCE_LOCAL);
}

fn pooled_power(
    engine: &PersistentEngine,
    days: i64,
) -> (bool, Option<crate::persistence::curves::FfiPowerCurve>) {
    crate::persistence::curves::pooled::power_curve_with_unserved(&engine.db, "Ride", days, READ_AT)
        .unwrap()
}

fn owner_at(curve: &crate::persistence::curves::FfiPowerCurve, secs: f64) -> &str {
    let slot = curve.secs.iter().position(|s| *s == secs).unwrap();
    &curve.activity_ids.as_ref().unwrap()[slot]
}

fn set_training_load(engine: &PersistentEngine, id: &str, load: f64) {
    engine
        .db
        .execute(
            "UPDATE activity_metrics SET training_load = ?2 WHERE activity_id = ?1",
            params![id, load],
        )
        .unwrap();
}

fn veloq_fitness(engine: &PersistentEngine, at: i64) -> Option<f64> {
    engine
        .db
        .query_row(
            "SELECT ctl FROM wellness WHERE date = ?1 AND source = 'veloq'",
            params![local_stamp(at)[..10].to_string()],
            |row| row.get(0),
        )
        .optional()
        .unwrap()
        .flatten()
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_new_day_with_no_import_decays_fitness_and_ages_a_best_out_of_its_window() {
    let (_dir, engine) = engine();
    let ride_at = RIDE_AT - DAY_S;
    add_activity(
        &engine,
        "src-garmin-1",
        "Ride",
        ride_at,
        &power_streams(vec![250.0; 600]),
    );
    set_training_load(&engine, "src-garmin-1", 100.0);
    refresh(&engine.db, RIDE_AT).unwrap();
    super::super::fitness_series::refresh(&engine.db, &local_stamp(RIDE_AT)[..10]).unwrap();
    assert!(body_of(&engine, "power", "Ride", 7).is_some());
    let before = veloq_fitness(&engine, RIDE_AT).unwrap();
    assert!(!settle_day(&engine.db, RIDE_AT).unwrap(), "same day");

    let later = RIDE_AT + 7 * DAY_S;
    assert!(settle_day(&engine.db, later).unwrap());

    assert!(veloq_fitness(&engine, later).unwrap() < before);
    assert!(
        body_of(&engine, "power", "Ride", 7).is_none(),
        "the ride is more than seven days old"
    );
    assert!(
        !settle_day(&engine.db, later).unwrap(),
        "second call folds nothing"
    );
}

fn connect_intervals(engine: &PersistentEngine) {
    crate::persistence::library_sources::add(
        &engine.db,
        crate::persistence::library_sources::FfiSourceKind::Intervals,
        None,
        Some("a1"),
        10,
    )
    .unwrap();
}

fn unserved_ids(engine: &PersistentEngine) -> Vec<String> {
    let mut ids: Vec<String> = load_unserved_rides(&engine.db, "power", "Ride")
        .unwrap()
        .into_iter()
        .map(|r| r.id)
        .collect();
    ids.sort();
    ids
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_ride_kept_after_its_intervals_holder_departs_is_owed_a_score_and_unserved() {
    let (_dir, engine) = engine();
    connect_intervals(&engine);
    add_activity(
        &engine,
        "i5",
        "Ride",
        RIDE_AT,
        &power_streams(vec![250.0; 600]),
    );
    let db = &engine.db;
    store_ride_curve(db, "i5", "power", &[250.0; 4]).unwrap();
    add_activity(
        &engine,
        "i8",
        "Ride",
        RIDE_AT,
        &power_streams(vec![250.0; 600]),
    );
    crate::persistence::ride_sources::record(
        db,
        "i5",
        crate::persistence::SourceKind::Intervals,
        "",
        "i5",
        1,
    )
    .unwrap();
    crate::persistence::ride_sources::record(
        db,
        "i5",
        crate::persistence::SourceKind::Files,
        "",
        "digest-5",
        1,
    )
    .unwrap();
    assert_eq!(
        crate::persistence::fitness::ride_metrics::owed_count(db).unwrap(),
        0
    );
    assert!(unserved_ids(&engine).is_empty());

    crate::persistence::ride_sources::depart(
        db,
        crate::persistence::SourceKind::Intervals,
        "",
        "i5",
        5,
    )
    .unwrap();

    assert_eq!(
        crate::persistence::fitness::ride_metrics::owed_count(db).unwrap(),
        1
    );
    assert_eq!(unserved_ids(&engine), vec!["i5".to_string()]);
    assert_eq!(imports_outside_server_figures(db).unwrap(), 1);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_library_whose_intervals_source_was_removed_is_scored_locally_throughout() {
    let (_dir, engine) = engine();
    connect_intervals(&engine);
    add_activity(
        &engine,
        "i6",
        "Ride",
        RIDE_AT,
        &power_streams(vec![250.0; 600]),
    );
    add_activity(
        &engine,
        "src-garmin-7",
        "Ride",
        RIDE_AT,
        &power_streams(vec![250.0; 600]),
    );
    let db = &engine.db;
    crate::persistence::ride_sources::record(
        db,
        "i6",
        crate::persistence::SourceKind::Intervals,
        "a1",
        "i6",
        1,
    )
    .unwrap();
    assert!(intervals_connected(db).unwrap());

    crate::persistence::library_sources::remove(
        db,
        crate::persistence::library_sources::FfiSourceKind::Intervals,
        20,
    )
    .unwrap();

    assert!(!intervals_connected(db).unwrap());
    assert_eq!(
        crate::persistence::fitness::ride_metrics::owed_count(db).unwrap(),
        2
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_file_import_with_an_intervals_holder_is_served() {
    let (_dir, engine) = engine();
    connect_intervals(&engine);
    add_activity(
        &engine,
        "src-file-1",
        "Ride",
        RIDE_AT,
        &power_streams(vec![250.0; 600]),
    );
    let db = &engine.db;
    crate::persistence::ride_sources::record(
        db,
        "src-file-1",
        crate::persistence::SourceKind::Intervals,
        "a1",
        "i9",
        1,
    )
    .unwrap();

    assert_eq!(
        crate::persistence::fitness::ride_metrics::owed_count(db).unwrap(),
        0
    );
    assert!(unserved_ids(&engine).is_empty());
    assert_eq!(imports_outside_server_figures(db).unwrap(), 0);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_served_ride_with_no_track_is_a_server_figure() {
    let (_dir, engine) = engine();
    connect_intervals(&engine);
    let db = &engine.db;
    db.execute(
        "INSERT INTO activity_bodies (activity_id, date, raw)
         VALUES ('i8', 1761000000, '{\"type\":\"VirtualRide\"}')",
        [],
    )
    .unwrap();
    crate::persistence::ride_sources::record(
        db,
        "i8",
        crate::persistence::SourceKind::Intervals,
        "a1",
        "i8",
        1,
    )
    .unwrap();
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_withdrawn_track_takes_the_rides_curves_with_it() {
    let (_dir, mut engine) = engine();
    add_activity(
        &engine,
        "src-garmin-1",
        "Ride",
        RIDE_AT,
        &power_streams(vec![200.0; 1500]),
    );
    refresh(&engine.db, NOW).unwrap();
    assert!(figures_of(&engine, "src-garmin-1").is_some());

    engine.withdraw_track("src-garmin-1").unwrap();

    assert_eq!(figures_of(&engine, "src-garmin-1"), None);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_fit_reads_efforts_from_three_minutes() {
    let best = |held: &[(u32, f64)]| {
        let mut values = vec![0.0; POWER_DURATIONS.len()];
        for &(secs, watts) in held {
            values[POWER_DURATIONS.iter().position(|&d| d == secs).unwrap()] = watts;
        }
        Best {
            owner: vec![None; values.len()],
            values,
        }
    };
    let on_line = |secs: u32| (secs, 250.0 + 20_000.0 / f64::from(secs));

    // Three points only with the 180 s one, so the fit answers.
    let eftp = eftp_of(&best(&[on_line(180), on_line(600), on_line(1200)])).unwrap();
    assert!((eftp - 250.0).abs() < 1e-6, "{eftp}");

    // A 120 s effort is not a point of the fit: two points remain, so the
    // answer is 95 % of the 20 minute best.
    let short = eftp_of(&best(&[on_line(120), on_line(600), on_line(1200)])).unwrap();
    assert!((short - 0.95 * on_line(1200).1).abs() < 1e-6, "{short}");
}

fn serve_load(engine: &PersistentEngine, at: i64, ctl: f64, atl: f64) {
    crate::persistence::wellness_store::write_intervals_days(
        &engine.db,
        &[crate::persistence::wellness::WellnessRow {
            date: local_stamp(at)[..10].to_string(),
            ctl: Some(ctl),
            atl: Some(atl),
            ramp_rate: Some(0.0),
            hrv: None,
            resting_hr: None,
            weight: None,
            sleep_secs: None,
            sleep_score: None,
            soreness: None,
            fatigue: None,
            stress: None,
            mood: None,
            motivation: None,
            raw: None,
        }],
    )
    .unwrap();
}

fn shown_fitness(engine: &PersistentEngine, at: i64) -> Option<f64> {
    engine
        .db
        .query_row(
            "SELECT ctl FROM wellness WHERE date = ?1",
            params![local_stamp(at)[..10].to_string()],
            |row| row.get(0),
        )
        .optional()
        .unwrap()
        .flatten()
}

/// A library intervals.icu serves through the day of `RIDE_AT`, with one
/// ride of its own the day before that the server never saw.
fn served_through_ride_day() -> (TempDir, PersistentEngine) {
    let (dir, engine) = engine();
    connect_intervals(&engine);
    add_activity(
        &engine,
        "src-watch-1",
        "Ride",
        RIDE_AT - DAY_S,
        &power_streams(vec![200.0; 600]),
    );
    set_training_load(&engine, "src-watch-1", 80.0);
    serve_load(&engine, RIDE_AT, 50.0, 40.0);
    super::super::fitness_series::refresh(&engine.db, &local_stamp(RIDE_AT)[..10]).unwrap();
    (dir, engine)
}

#[test]
fn days_after_the_last_served_day_decay_in_a_library_intervals_serves() {
    let (_dir, engine) = served_through_ride_day();
    assert!(shown_fitness(&engine, RIDE_AT + DAY_S).is_none());

    assert!(settle_day(&engine.db, RIDE_AT + 3 * DAY_S).unwrap());

    let figures: Vec<f64> = (1..=3)
        .map(|n| shown_fitness(&engine, RIDE_AT + n * DAY_S).expect("a day was rolled"))
        .collect();
    assert!(
        figures[0] > figures[1] && figures[1] > figures[2],
        "{figures:?}"
    );
    let changes = engine.db.total_changes();
    assert!(!settle_day(&engine.db, RIDE_AT + 3 * DAY_S).unwrap());
    assert_eq!(
        engine.db.total_changes(),
        changes,
        "the second call writes nothing"
    );
}

#[test]
fn a_month_after_intervals_is_removed_the_roll_fills_thirty_days() {
    let (_dir, engine) = served_through_ride_day();
    crate::persistence::library_sources::remove_source(
        &engine.db,
        crate::persistence::library_sources::FfiSourceKind::Intervals,
        20,
    )
    .unwrap();

    assert!(settle_day(&engine.db, RIDE_AT + 30 * DAY_S).unwrap());

    for n in 1..=30 {
        assert!(
            shown_fitness(&engine, RIDE_AT + n * DAY_S).is_some(),
            "day {n}"
        );
    }
    assert!(!settle_day(&engine.db, RIDE_AT + 30 * DAY_S).unwrap());
}

#[test]
fn a_library_synced_today_is_not_rolled_and_costs_one_statement() {
    use rusqlite::trace::{TraceEvent, TraceEventCodes};
    use std::sync::Arc;
    use std::sync::atomic::{AtomicUsize, Ordering};

    let (_dir, mut engine) = served_through_ride_day();
    let seen = Arc::new(AtomicUsize::new(0));
    let counter = Arc::clone(&seen);
    engine
        .db
        .trace_v2(
            TraceEventCodes::SQLITE_TRACE_STMT,
            Some(move |event: TraceEvent<'_>| {
                if matches!(event, TraceEvent::Stmt(..)) {
                    counter.fetch_add(1, Ordering::SeqCst);
                }
            }),
        )
        .unwrap();

    assert!(!settle_day(&engine.db, RIDE_AT).unwrap());

    assert_eq!(seen.load(Ordering::SeqCst), 1);
}

#[test]
fn days_a_later_sync_serves_hold_no_computed_load() {
    let (_dir, mut engine) = served_through_ride_day();
    assert!(settle_day(&engine.db, RIDE_AT + 3 * DAY_S).unwrap());

    let rows: Vec<_> = (1..=3)
        .map(|n| crate::persistence::wellness::WellnessRow {
            date: local_stamp(RIDE_AT + n * DAY_S)[..10].to_string(),
            ctl: Some(60.0),
            atl: Some(45.0),
            ramp_rate: Some(0.0),
            hrv: None,
            resting_hr: None,
            weight: None,
            sleep_secs: None,
            sleep_score: None,
            soreness: None,
            fatigue: None,
            stress: None,
            mood: None,
            motivation: None,
            raw: None,
        })
        .collect();
    engine.upsert_wellness(&rows).unwrap();

    let computed: i64 = engine
        .db
        .query_row(
            "SELECT COUNT(*) FROM wellness_computed
              WHERE date BETWEEN ?1 AND ?2 AND ctl IS NOT NULL",
            params![
                local_stamp(RIDE_AT + DAY_S)[..10].to_string(),
                local_stamp(RIDE_AT + 3 * DAY_S)[..10].to_string()
            ],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(computed, 0);
}

// ----------------------------------------------------------------------------
// A stored server body read against the clock
// ----------------------------------------------------------------------------

/// The day the server body was synced on, and the read a week later.
const SYNCED: i64 = NOW;
const WEEK_LATER: Clock = Clock {
    now_seconds: SYNCED + 7 * DAY_S,
    now_wall_seconds: SYNCED + 7 * DAY_S,
};
const SYNC_DAY: Clock = Clock {
    now_seconds: SYNCED,
    now_wall_seconds: SYNCED,
};

/// A server power body over `days` whose every point is `owner`'s 300 W.
fn served_power(days: i64, owner: &str) -> String {
    json!({
        "list": [{
            "start_date_local": "2023-10-05T00:00:00",
            "end_date_local": "2023-11-16T00:00:00",
            "days": days,
            "weight": 75.0,
            "secs": [60, 300, 1200],
            "values": [300.0, 300.0, 300.0],
            "activity_id": [owner, owner, owner],
            "watts_per_kg": [4.0, 4.0, 4.0],
            "wkg_activity_id": [owner, owner, owner],
            "powerModels": [{"type": "ECP", "criticalPower": 240.0, "wPrime": 20000.0, "ftp": 245.0}]
        }],
        "activities": {
            owner: {"id": owner, "name": "Served", "start_date_local": "2023-10-07T08:00:00"}
        }
    })
    .to_string()
}

/// Ride `i1` 40 days before the sync at 300 W, ride `i2` 3 days before it at
/// 200 W for `i2_secs`, and the server's 42-day and all-time bodies naming
/// `i1` at every point.
fn aged_library(i2_secs: usize) -> (TempDir, PersistentEngine) {
    let (dir, engine) = engine();
    add_activity(
        &engine,
        "i1",
        "Ride",
        SYNCED - 40 * DAY_S,
        &power_streams(vec![300.0; 1300]),
    );
    add_activity(
        &engine,
        "i2",
        "Ride",
        SYNCED - 3 * DAY_S,
        &power_streams(vec![200.0; i2_secs]),
    );
    for days in [42, ALL_TIME_CURVE_DAYS] {
        engine
            .set_curve_body(
                CurveKind::Power,
                "Ride",
                days,
                false,
                &served_power(days, "i1"),
            )
            .unwrap();
    }
    (dir, engine)
}

fn remove_intervals(engine: &PersistentEngine) {
    crate::persistence::library_sources::remove(
        &engine.db,
        crate::persistence::library_sources::FfiSourceKind::Intervals,
        SYNCED,
    )
    .unwrap();
}

fn power_read(
    engine: &PersistentEngine,
    days: i64,
    clock: Clock,
) -> crate::persistence::curves::FfiPowerCurve {
    crate::persistence::curves::pooled::power_curve_with_unserved(&engine.db, "Ride", days, clock)
        .unwrap()
        .1
        .expect("a stored body")
}

/// Scenario: intervals.icu was removed, so its 42-day body is never synced
/// again, and a week later the ride that held its 300 s best has left the
/// window.
///
/// Expected behaviour: the point reads the best stored ride still inside the
/// window, and the model is fitted on the phone and marked as Veloq's.
#[test]
fn a_best_that_left_its_window_gives_way_to_a_ride_inside_it_and_the_phone_refits_the_model() {
    let (_dir, engine) = aged_library(1300);
    remove_intervals(&engine);

    let curve = power_read(&engine, 42, WEEK_LATER);

    assert_eq!(owner_at(&curve, 300.0), "i2");
    assert_eq!(watts_at(&curve, 300.0), 200.0);
    assert!(
        curve
            .activity_ids
            .as_ref()
            .unwrap()
            .iter()
            .all(|id| id == "i2"),
        "no point keeps the ride that left"
    );
    assert_eq!(curve.models.len(), 1);
    assert_eq!(curve.models[0].kind, MODEL_KIND);
    assert!((curve.models[0].critical_power - 200.0).abs() < 1e-6);
    assert!(!curve.activities.contains_key("i1"));
}

#[test]
fn a_connected_library_moves_the_aged_point_and_keeps_the_served_model() {
    let (_dir, engine) = aged_library(1300);

    let curve = power_read(&engine, 42, WEEK_LATER);

    assert_eq!(owner_at(&curve, 300.0), "i2");
    assert_eq!(watts_at(&curve, 300.0), 200.0);
    assert_eq!(curve.models.len(), 1);
    assert_eq!(
        curve.models[0].kind, "ECP",
        "the next sync replaces the body"
    );
    assert_eq!(curve.models[0].critical_power, 240.0);
}

#[test]
fn the_all_time_body_keeps_a_best_whose_ride_is_still_stored() {
    let (_dir, engine) = aged_library(1300);
    remove_intervals(&engine);

    let curve = power_read(&engine, ALL_TIME_CURVE_DAYS, WEEK_LATER);

    assert_eq!(owner_at(&curve, 300.0), "i1");
    assert_eq!(watts_at(&curve, 300.0), 300.0);
}

/// Record that intervals.icu holds each of `rides`, begun at the local stamp.
fn census(engine: &PersistentEngine, rides: &[(&str, &str)]) {
    for (id, start) in rides {
        engine
            .db
            .execute(
                "INSERT INTO activity_census (athlete_id, intervals_id, start_date_local)
                 VALUES ('a1', ?1, ?2)",
                params![id, start],
            )
            .unwrap();
    }
}

#[test]
fn the_all_time_body_drops_a_best_whose_ride_is_no_longer_stored() {
    let (_dir, engine) = aged_library(1300);
    census(
        &engine,
        &[("i1", "2023-10-07T02:13:20"), ("i2", "2023-11-13T02:13:20")],
    );
    engine
        .set_curve_body(
            CurveKind::Power,
            "Ride",
            ALL_TIME_CURVE_DAYS,
            false,
            &served_power(ALL_TIME_CURVE_DAYS, "i-gone"),
        )
        .unwrap();

    let curve = power_read(&engine, ALL_TIME_CURVE_DAYS, WEEK_LATER);

    assert_eq!(owner_at(&curve, 300.0), "i1");
    assert!(
        !curve
            .activity_ids
            .as_ref()
            .unwrap()
            .iter()
            .any(|id| id == "i-gone")
    );
}

#[test]
fn a_body_whose_every_ride_is_inside_its_window_comes_back_byte_for_byte() {
    let (_dir, engine) = engine();
    add_activity(
        &engine,
        "i1",
        "Ride",
        SYNCED - 3 * DAY_S,
        &power_streams(vec![300.0; 1300]),
    );
    let raw = served_power(42, "i1");

    let read = read_served_body(
        &engine.db,
        CurveKind::Power,
        "Ride",
        42,
        false,
        &raw,
        WEEK_LATER,
    )
    .unwrap();

    assert_eq!(read, raw);
}

/// Scenario: a library intervals.icu serves in full, read on the day it synced.
///
/// Expected behaviour: every curve body reads as it was stored.
#[test]
fn an_intervals_only_library_read_on_the_day_of_its_sync_reads_every_body_as_stored() {
    let (_dir, engine) = aged_library(1300);
    add_activity(&engine, "i-run", "Run", SYNCED - 5 * DAY_S, &[]);
    for (kind, sport, days, gap, raw) in [
        (CurveKind::Power, "Ride", 42, false, served_power(42, "i1")),
        (
            CurveKind::Power,
            "Ride",
            ALL_TIME_CURVE_DAYS,
            false,
            served_power(ALL_TIME_CURVE_DAYS, "i1"),
        ),
        (CurveKind::Pace, "Run", 42, false, SERVER_PACE.to_string()),
        (CurveKind::Pace, "Run", 42, true, SERVER_PACE.to_string()),
    ] {
        let read = read_served_body(&engine.db, kind, sport, days, gap, &raw, SYNC_DAY).unwrap();
        assert_eq!(read, raw, "{kind:?} {sport} {days} gap {gap}");
    }
}

#[test]
fn a_dropped_point_no_stored_ride_reaches_is_absent_not_nought() {
    let (_dir, engine) = aged_library(600);
    remove_intervals(&engine);

    let curve = power_read(&engine, 42, WEEK_LATER);

    assert!(
        !curve.secs.contains(&1200.0),
        "the 600 s ride reaches no 20 minutes"
    );
    assert!(curve.watts.iter().all(|w| *w > 0.0));
    assert_eq!(curve.secs.len(), curve.watts.len());
    assert_eq!(watts_at(&curve, 300.0), 200.0);
}

/// Scenario: the library holds only the rides it fetched, and the server's
/// body names a ride intervals.icu holds that was never fetched.
///
/// Expected behaviour: the point stands on the body's figure until the ride's
/// own date leaves the window.
#[test]
fn a_best_from_a_ride_never_fetched_stands_until_it_leaves_its_window() {
    let (_dir, engine) = aged_library(1300);
    census(
        &engine,
        &[
            ("i1", "2023-10-07T02:13:20"),
            ("i2", "2023-11-13T02:13:20"),
            ("i-old", "2023-10-07T08:00:00"),
        ],
    );
    let raw = served_power(42, "i-old");

    let read = |clock| {
        read_served_body(&engine.db, CurveKind::Power, "Ride", 42, false, &raw, clock).unwrap()
    };

    assert_eq!(read(SYNC_DAY), raw);
    let aged = crate::persistence::curves::parse_power_curve(&read(WEEK_LATER), "Ride", 0).unwrap();
    assert_eq!(owner_at(&aged, 300.0), "i2");
    assert!(!aged.activities.contains_key("i-old"));
}

fn serve_eftp(engine: &PersistentEngine, at: i64, eftp: f64) {
    crate::persistence::wellness_store::write_intervals_days(
        &engine.db,
        &[crate::persistence::wellness::WellnessRow {
            date: local_stamp(at)[..10].to_string(),
            ctl: None,
            atl: None,
            ramp_rate: None,
            hrv: None,
            resting_hr: None,
            weight: None,
            sleep_secs: None,
            sleep_score: None,
            soreness: None,
            fatigue: None,
            stress: None,
            mood: None,
            motivation: None,
            raw: Some(format!(
                r#"{{"sportInfo":[{{"type":"Ride","eftp":{eftp}}}]}}"#
            )),
        }],
    )
    .unwrap();
}

fn computed_eftp(engine: &PersistentEngine, at: i64) -> Option<f64> {
    engine
        .db
        .query_row(
            "SELECT eftp FROM wellness_computed WHERE date = ?1",
            params![local_stamp(at)[..10].to_string()],
            |row| row.get(0),
        )
        .optional()
        .unwrap()
        .flatten()
}

fn shown_eftp(engine: &PersistentEngine, at: i64) -> Option<f64> {
    let raw: String = engine
        .db
        .query_row(
            "SELECT raw FROM wellness WHERE date = ?1",
            params![local_stamp(at)[..10].to_string()],
            |row| row.get(0),
        )
        .optional()
        .unwrap()?;
    serde_json::from_str::<Value>(&raw).unwrap()["sportInfo"][0]["eftp"].as_f64()
}

fn marks(engine: &PersistentEngine) -> Vec<(String, f64, f64)> {
    engine
        .db
        .prepare("SELECT activity_id, eftp, delta FROM eftp_changes ORDER BY date")
        .unwrap()
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap()
}

fn pace_readings(engine: &PersistentEngine, sport: &str) -> Vec<(i64, f64)> {
    engine
        .db
        .prepare(
            "SELECT date, critical_speed FROM pace_history
              WHERE sport_type = ?1 AND window_days = 42 ORDER BY date",
        )
        .unwrap()
        .query_map([sport], |row| Ok((row.get(0)?, row.get(1)?)))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap()
}

#[test]
fn a_ride_after_the_last_served_eftp_day_gets_a_fitted_eftp_and_a_change_mark() {
    let (_dir, engine) = engine();
    serve_eftp(&engine, RIDE_AT - 5 * DAY_S, 250.0);
    add_activity(
        &engine,
        "src-garmin-1",
        "Ride",
        RIDE_AT,
        &power_streams(vec![400.0; 1500]),
    );

    refresh(&engine.db, NOW).unwrap();

    let fitted = computed_eftp(&engine, RIDE_AT).expect("the ride's day is fitted");
    assert!(fitted > 250.0, "{fitted}");
    assert_eq!(shown_eftp(&engine, RIDE_AT), Some(fitted.round()));
    assert_eq!(
        marks(&engine),
        vec![(
            "src-garmin-1".into(),
            fitted.round(),
            fitted.round() - 250.0
        )]
    );
}

#[test]
fn a_page_that_serves_the_day_afterwards_takes_the_figure_and_the_mark() {
    let (_dir, engine) = engine();
    serve_eftp(&engine, RIDE_AT - 5 * DAY_S, 250.0);
    add_activity(
        &engine,
        "src-garmin-1",
        "Ride",
        RIDE_AT,
        &power_streams(vec![400.0; 1500]),
    );
    refresh(&engine.db, NOW).unwrap();

    serve_eftp(&engine, RIDE_AT, 260.0);
    engine
        .db
        .execute(
            "INSERT INTO activity_bodies (activity_id, date, raw)
             VALUES ('src-garmin-1', ?1, '{\"icu_rolling_ftp\":260,\"icu_rolling_ftp_delta\":10}')",
            params![RIDE_AT],
        )
        .unwrap();
    engine
        .set_eftp_change("src-garmin-1", RIDE_AT, 260.0, 10.0, "Ride")
        .unwrap();
    engine.drop_veloq_figures().unwrap();
    refresh(&engine.db, NOW).unwrap();

    assert_eq!(shown_eftp(&engine, RIDE_AT), Some(260.0));
    assert_eq!(computed_eftp(&engine, RIDE_AT), None);
    assert_eq!(marks(&engine), vec![("src-garmin-1".into(), 260.0, 10.0)]);
}

#[test]
fn a_day_whose_fit_equals_the_day_before_writes_no_mark() {
    let (_dir, engine) = engine();
    for (id, at) in [("src-garmin-1", RIDE_AT), ("src-garmin-2", RIDE_AT + DAY_S)] {
        add_activity(&engine, id, "Ride", at, &power_streams(vec![300.0; 1500]));
    }

    refresh(&engine.db, NOW).unwrap();

    assert_eq!(
        computed_eftp(&engine, RIDE_AT),
        computed_eftp(&engine, RIDE_AT + DAY_S)
    );
    assert!(computed_eftp(&engine, RIDE_AT).is_some());
    assert!(marks(&engine).is_empty());
}

#[test]
fn a_refit_rewrites_the_phone_mark_instead_of_adding_another() {
    let (_dir, engine) = engine();
    serve_eftp(&engine, RIDE_AT - 5 * DAY_S, 250.0);
    add_activity(
        &engine,
        "src-garmin-1",
        "Ride",
        RIDE_AT,
        &power_streams(vec![400.0; 1500]),
    );
    refresh(&engine.db, NOW).unwrap();
    add_activity(
        &engine,
        "src-garmin-2",
        "Ride",
        RIDE_AT + 600,
        &power_streams(vec![500.0; 1500]),
    );

    refresh(&engine.db, NOW).unwrap();

    let marked = marks(&engine);
    assert_eq!(marked.len(), 1, "{marked:?}");
    assert_eq!(marked[0].0, "src-garmin-2");
}

fn run_streams(speed: f64) -> Vec<StreamDto> {
    let time: Vec<f64> = (0..=1300).map(f64::from).collect();
    let distance: Vec<f64> = time.iter().map(|t| t * speed).collect();
    vec![stream("time", time), stream("distance", distance)]
}

#[test]
fn a_library_with_no_intervals_icu_gets_a_pace_reading_for_each_run_day() {
    let (_dir, engine) = engine();
    let days = [RIDE_AT - 30 * DAY_S, RIDE_AT - 15 * DAY_S, RIDE_AT];
    for (n, at) in days.into_iter().enumerate() {
        add_activity(
            &engine,
            &format!("src-garmin-{n}"),
            "Run",
            at,
            &run_streams(4.0),
        );
    }

    refresh(&engine.db, NOW).unwrap();

    let readings = pace_readings(&engine, "Run");
    assert_eq!(readings.len(), 3, "{readings:?}");
    assert!(readings.iter().all(|(_, speed)| *speed > 0.0));
    assert!(engine.get_pace_trend("Run").sample_count >= 2);
    let before = readings.clone();
    refresh(&engine.db, NOW).unwrap();
    assert_eq!(pace_readings(&engine, "Run"), before);
}

#[test]
fn a_library_intervals_icu_serves_in_full_gets_no_phone_figures() {
    let (_dir, engine) = engine();
    connect_intervals(&engine);
    add_activity(
        &engine,
        "i1",
        "Ride",
        RIDE_AT,
        &power_streams(vec![400.0; 1500]),
    );
    add_activity(&engine, "i2", "Run", RIDE_AT, &run_streams(4.0));
    for id in ["i1", "i2"] {
        crate::persistence::ride_sources::record(
            &engine.db,
            id,
            crate::persistence::SourceKind::Intervals,
            "a1",
            id,
            1,
        )
        .unwrap();
    }
    serve_eftp(&engine, RIDE_AT, 380.0);

    refresh(&engine.db, NOW).unwrap();

    assert_eq!(computed_eftp(&engine, RIDE_AT), None);
    assert!(marks(&engine).is_empty());
    assert!(pace_readings(&engine, "Run").is_empty());
}

// ----------------------------------------------------------------------------
// Daily figures worked out again only where a ride changed them
// ----------------------------------------------------------------------------

/// A library of weekly Garmin rides over three years, fitted once.
fn three_year_library() -> (TempDir, PersistentEngine) {
    let (dir, engine) = engine();
    for week in 0..156_i64 {
        let watts = 180.0 + (week % 7) as f64 * 10.0;
        add_activity(
            &engine,
            &format!("src-w{week}"),
            "Ride",
            RIDE_AT - (week + 1) * 7 * DAY_S,
            &power_streams(vec![watts; 1300]),
        );
    }
    refresh(&engine.db, NOW).unwrap();
    (dir, engine)
}

type EftpFigures = (Vec<(String, f64)>, Vec<(String, f64, f64)>);

fn stored_eftp_figures(engine: &PersistentEngine) -> EftpFigures {
    let days = engine
        .db
        .prepare("SELECT date, eftp FROM wellness_computed WHERE eftp IS NOT NULL ORDER BY date")
        .unwrap()
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    (days, marks(engine))
}

/// Forget what the last fit was made from, so the next one is the whole.
fn forget_last_fit(engine: &PersistentEngine) {
    engine
        .db
        .execute(
            "DELETE FROM settings WHERE key LIKE 'curves_local.fit.%'",
            [],
        )
        .unwrap();
}

fn remove_ride(engine: &PersistentEngine, id: &str) {
    for table in ["activity_curves", "activity_metrics"] {
        engine
            .db
            .execute(&format!("DELETE FROM {table} WHERE activity_id = ?1"), [id])
            .unwrap();
    }
}

#[test]
fn a_new_ride_fits_only_the_days_it_can_move_and_a_second_pass_fits_none() {
    let (_dir, engine) = three_year_library();
    assert_eq!(rebuild_daily_eftp(&engine.db).unwrap(), 0);
    add_activity(
        &engine,
        "src-new",
        "Ride",
        RIDE_AT + 3 * DAY_S,
        &power_streams(vec![320.0; 1300]),
    );

    let fitted = rebuild_daily_eftp(&engine.db).unwrap();

    assert!((1..=91).contains(&fitted), "{fitted} days fitted");
    assert_eq!(rebuild_daily_eftp(&engine.db).unwrap(), 0);
}

#[test]
fn a_late_arriving_old_ride_leaves_every_stored_figure_as_a_whole_fit_would() {
    let (_dir, engine) = three_year_library();
    add_activity(
        &engine,
        "src-late",
        "Ride",
        RIDE_AT - 40 * DAY_S,
        &power_streams(vec![400.0; 1300]),
    );
    let fitted = rebuild_daily_eftp(&engine.db).unwrap();
    assert!(fitted <= 91, "{fitted} days fitted");
    let incremental = stored_eftp_figures(&engine);

    forget_last_fit(&engine);
    rebuild_daily_eftp(&engine.db).unwrap();

    assert_eq!(stored_eftp_figures(&engine), incremental);
}

#[test]
fn a_removed_ride_leaves_every_stored_figure_as_a_whole_fit_would() {
    let (_dir, engine) = three_year_library();
    remove_ride(&engine, "src-w3");
    remove_ride(&engine, "src-w70");
    let fitted = rebuild_daily_eftp(&engine.db).unwrap();
    assert!(fitted <= 2 * 91, "{fitted} days fitted");
    let incremental = stored_eftp_figures(&engine);

    forget_last_fit(&engine);
    rebuild_daily_eftp(&engine.db).unwrap();

    assert_eq!(stored_eftp_figures(&engine), incremental);
}

#[test]
fn figures_wiped_since_the_last_fit_are_fitted_again_in_whole() {
    let (_dir, engine) = three_year_library();
    let before = stored_eftp_figures(&engine);
    assert!(!before.0.is_empty());
    engine
        .db
        .execute("UPDATE wellness_computed SET eftp = NULL", [])
        .unwrap();

    rebuild_daily_eftp(&engine.db).unwrap();

    assert_eq!(stored_eftp_figures(&engine), before);
}

#[test]
fn a_new_run_fits_only_the_days_it_can_move_and_a_second_pass_fits_none() {
    let (_dir, engine) = engine();
    for week in 0..60_i64 {
        add_activity(
            &engine,
            &format!("src-run{week}"),
            "Run",
            RIDE_AT - (week + 1) * 7 * DAY_S,
            &run_streams(4.0),
        );
    }
    refresh(&engine.db, NOW).unwrap();
    assert_eq!(rebuild_pace_history(&engine.db).unwrap(), 0);
    add_activity(&engine, "src-run-new", "Run", RIDE_AT, &run_streams(4.0));

    let fitted = rebuild_pace_history(&engine.db).unwrap();

    assert!((1..=43).contains(&fitted), "{fitted} days fitted");
    assert_eq!(rebuild_pace_history(&engine.db).unwrap(), 0);
}
