//! Scenario: a health platform's exercise session reaches the library beside
//! rides from files.
//!
//! Expected behaviour: a session and a file of the same ride, a few seconds
//! apart, are one ride in either arrival order; two sessions ten minutes apart
//! are two; a session with no route and no heart rate stores; a deletion takes
//! out the row the session made and nothing a file also holds.

use super::*;
use crate::fit::synthetic::outdoor_ride;
use crate::net::garmin::ingest::{Ingested, link_to_row, place_file, prepare_file, settle};
use crate::persistence::SourceKind;
use crate::persistence::origin::file_source_key;

const SOURCE: SourceKind = SourceKind::HealthConnect;
/// The synthetic ride's start, 07:00:00 UTC.
const START: i64 = 1_773_471_600;

fn engine() -> PersistentEngine {
    PersistentEngine::in_memory().expect("in-memory engine")
}

fn session(record_id: &str, start_unix: i64) -> HealthSession {
    HealthSession {
        record_id: record_id.into(),
        kind: "BIKING".into(),
        start_unix,
        end_unix: Some(start_unix + 30),
        utc_offset_secs: Some(7_200),
        samples: (0..30)
            .map(|i| HealthSample {
                unix: start_unix + i,
                lat: Some(46.5 + i as f64 * 0.0001),
                lon: Some(7.25 + i as f64 * 0.00005),
                altitude: Some(500.0 + i as f64 * 0.5),
                heart_rate: Some(120.0 + i as f64),
                power: Some(200.0),
                speed: Some(6.0),
                cadence: Some(80.0),
                distance: Some(i as f64 * 6.0),
            })
            .collect(),
        laps: Vec::new(),
        ..HealthSession::default()
    }
}

#[test]
fn altitude_jitter_on_a_steady_climb_is_not_summed_step_by_step() {
    let mut noisy = session("noisy", START);
    noisy.samples = (0..226)
        .map(|i| HealthSample {
            unix: START + i,
            lat: Some(46.5 + i as f64 * 0.00001),
            lon: Some(7.25),
            altitude: Some(500.0 + i as f64 * (10.0 / 225.0) + if i % 2 == 0 { 1.5 } else { -1.5 }),
            ..HealthSample::default()
        })
        .collect();
    noisy.end_unix = Some(START + 226);
    let ascent = activity_of(&noisy).totals.ascent.expect("altitude present");
    assert!((ascent - 10.0).abs() <= 1.0, "{ascent}");
}

#[test]
fn a_distance_every_ten_seconds_beside_a_heart_rate_every_second_measures_the_whole_walk() {
    let mut walk = session("sparse-distance", START);
    walk.kind = "walking".into();
    walk.samples = (0..=600)
        .map(|i| HealthSample {
            unix: START + i,
            heart_rate: Some(110.0),
            distance: (i % 10 == 0).then_some(i as f64 * 1.1),
            ..HealthSample::default()
        })
        .collect();
    walk.end_unix = Some(START + 600);
    let moving = activity_of(&walk).totals.moving_secs.expect("measured");
    assert!((moving - 600.0).abs() <= 1.0, "{moving}");
}

fn bare(record_id: &str, start_unix: i64) -> HealthSession {
    HealthSession {
        samples: Vec::new(),
        ..session(record_id, start_unix)
    }
}

/// What the import does with a file: link it to the row that holds its ride,
/// else store it.
fn import_file(engine: &mut PersistentEngine, fit: &[u8]) -> Ingested {
    let key = file_source_key(fit);
    let prepared = prepare_file(&key, fit);
    let digest = crate::persistence::ride_sources::file_ref(fit);
    let file = crate::persistence::SourceKind::Files;
    if let Placed::Held(row) | Placed::Same(row) = place_file(engine, &prepared, file, &digest, &[])
    {
        return link_to_row(engine, &row, file, fit, &prepared, (file, digest.as_str())).unwrap();
    }
    settle(
        engine,
        &key,
        Kept::Table {
            source: crate::persistence::SourceKind::Files,
        },
        fit,
        prepared,
    )
    .unwrap()
}

fn rows(engine: &PersistentEngine) -> i64 {
    engine
        .db
        .query_row("SELECT COUNT(*) FROM activity_bodies", [], |r| r.get(0))
        .unwrap()
}

#[test]
fn a_session_after_a_file_of_the_same_ride_is_one_ride() {
    let mut engine = engine();
    let fit = outdoor_ride().to_fit();
    import_file(&mut engine, &fit);
    let file_key = file_source_key(&fit);

    let stored = store_session(&mut engine, SOURCE, &session("rec-1", START + 10)).unwrap();

    assert_eq!(
        stored,
        Stored::Linked {
            to: file_key.clone()
        }
    );
    assert_eq!(rows(&engine), 1);
    assert!(crate::persistence::ride_sources::holds(&engine.db, SOURCE, "", "rec-1").unwrap());
}

#[test]
fn a_file_after_a_session_of_the_same_ride_is_one_ride() {
    let mut engine = engine();
    let stored = store_session(&mut engine, SOURCE, &session("rec-1", START + 10)).unwrap();
    let Stored::Row { key, .. } = stored else {
        panic!("a session held nothing before it arrives: {stored:?}");
    };

    let imported = import_file(&mut engine, &outdoor_ride().to_fit());

    assert_eq!(imported, Ingested::Linked { to: key });
    assert_eq!(rows(&engine), 1);
}

#[test]
fn two_sessions_ten_minutes_apart_are_two_rides() {
    let mut engine = engine();
    store_session(&mut engine, SOURCE, &session("rec-1", START)).unwrap();
    let second = store_session(&mut engine, SOURCE, &session("rec-2", START + 600)).unwrap();

    assert!(
        matches!(
            second,
            Stored::Row {
                ambiguous: false,
                ..
            }
        ),
        "{second:?}"
    );
    assert_eq!(rows(&engine), 2);
}

#[test]
fn a_session_with_no_route_and_no_heart_rate_stores() {
    let mut engine = engine();
    let stored = store_session(&mut engine, SOURCE, &bare("rec-1", START)).unwrap();

    assert_eq!(
        stored,
        Stored::Row {
            key: "src-health-connect-rec-1".into(),
            tracked: false,
            ambiguous: false,
        }
    );
    assert!(engine.has_stored_activity("src-health-connect-rec-1"));
}

#[test]
fn a_session_read_twice_is_stored_once() {
    let mut engine = engine();
    let first = session("rec-1", START);
    store_session(&mut engine, SOURCE, &first).unwrap();

    assert_eq!(
        store_session(&mut engine, SOURCE, &first).unwrap(),
        Stored::AlreadyHeld
    );
    assert_eq!(rows(&engine), 1);
}

#[test]
fn a_session_with_two_candidate_rows_is_stored_and_counted_as_ambiguous() {
    let mut engine = engine();
    store_session(&mut engine, SOURCE, &session("rec-1", START)).unwrap();
    store_session(&mut engine, SOURCE, &session("rec-2", START + 100)).unwrap();
    let third = store_session(&mut engine, SOURCE, &session("rec-3", START + 50)).unwrap();

    assert!(
        matches!(
            third,
            Stored::Row {
                ambiguous: true,
                ..
            }
        ),
        "{third:?}"
    );
}

#[test]
fn an_unmapped_type_is_stored_as_a_generic_activity() {
    let mut engine = engine();
    let mut odd = session("rec-1", START);
    odd.kind = "BADMINTON_ON_STILTS".into();
    store_session(&mut engine, SOURCE, &odd).unwrap();

    let raw: String = engine
        .db
        .query_row(
            "SELECT raw FROM activity_bodies WHERE activity_id = 'src-health-connect-rec-1'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert!(raw.contains(r#""type":"Other""#), "{raw}");
}

#[test]
fn the_type_start_and_series_are_the_rides() {
    let mut engine = engine();
    store_session(&mut engine, SOURCE, &session("rec-1", START)).unwrap();

    let raw: serde_json::Value = engine
        .db
        .query_row(
            "SELECT raw FROM activity_bodies WHERE activity_id = 'src-health-connect-rec-1'",
            [],
            |r| r.get::<_, String>(0),
        )
        .map(|text| serde_json::from_str(&text).unwrap())
        .unwrap();
    assert_eq!(raw["type"], "Ride");
    assert_eq!(raw["start_date"], "2026-03-14T07:00:00Z");
    assert_eq!(raw["start_date_local"], "2026-03-14T09:00:00");
    assert_eq!(raw["elapsed_time"], 30);
    assert!(raw["average_heartrate"].as_f64().unwrap() > 120.0);
}

#[test]
fn deleting_a_session_removes_its_row() {
    let mut engine = engine();
    store_session(&mut engine, SOURCE, &session("rec-1", START)).unwrap();

    assert_eq!(
        remove_session(&mut engine, SOURCE, "rec-1").unwrap(),
        Removed::Row
    );
    assert_eq!(rows(&engine), 0);
    assert_eq!(
        remove_session(&mut engine, SOURCE, "rec-1").unwrap(),
        Removed::Nothing
    );
}

/// Scenario: an activity read from the health store is also on intervals.icu,
/// which then deletes it, so the census stamps that holder gone. The athlete
/// then deletes the workout in the health app.
///
/// Expected behaviour: the departed holder no longer holds the activity, so
/// the deletion removes it. A holder stamped gone because another account
/// replaced its own still holds it upstream, so that deletion only unlinks.
#[test]
fn deleting_a_session_whose_other_holder_has_departed_removes_the_ride() {
    let mut engine = engine();
    let key = stored_key(store_session(&mut engine, SOURCE, &session("rec-1", START)).unwrap());
    crate::persistence::ride_sources::record(&engine.db, &key, SourceKind::Intervals, "", "i77", 1)
        .unwrap();
    crate::persistence::ride_sources::depart_intervals_claim(&engine.db, &key, 2).unwrap();

    assert_eq!(
        remove_session(&mut engine, SOURCE, "rec-1").unwrap(),
        Removed::Row
    );
    assert_eq!(rows(&engine), 0);
}

#[test]
fn deleting_a_session_whose_other_holder_was_replaced_with_its_account_keeps_the_ride() {
    let mut engine = engine();
    let key = stored_key(store_session(&mut engine, SOURCE, &session("rec-1", START)).unwrap());
    engine
        .db
        .execute(
            "INSERT OR REPLACE INTO library_sources (kind, account_ref, enabled, added_at)
             VALUES ('intervals', 'acct-b', 1, 0)",
            [],
        )
        .unwrap();
    crate::persistence::ride_sources::record(
        &engine.db,
        &key,
        SourceKind::Intervals,
        "acct-a",
        "i77",
        1,
    )
    .unwrap();
    crate::persistence::ride_sources::depart(&engine.db, SourceKind::Intervals, "acct-a", "i77", 2)
        .unwrap();

    assert_eq!(
        remove_session(&mut engine, SOURCE, "rec-1").unwrap(),
        Removed::Unlinked
    );
    assert_eq!(rows(&engine), 1);
}

/// Scenario: an activity read from the health store is also held by
/// intervals.icu, and the athlete deletes the workout in the health app first.
///
/// Expected behaviour: the health text the workout kept stops counting as
/// another source, so intervals.icu's later departure is not held elsewhere.
#[test]
fn deleting_a_session_drops_the_text_it_kept_from_the_other_holders_count() {
    let mut engine = engine();
    let key =
        stored_key(store_session(&mut engine, SOURCE, &read_session("rec-1", true, true)).unwrap());
    crate::persistence::ride_sources::record(&engine.db, &key, SourceKind::Intervals, "", "i77", 1)
        .unwrap();
    assert!(
        crate::persistence::originals::original_from(&engine.db, &key, SOURCE)
            .unwrap()
            .is_some(),
        "the session text is kept"
    );

    assert_eq!(
        remove_session(&mut engine, SOURCE, "rec-1").unwrap(),
        Removed::Unlinked
    );

    assert!(
        !crate::persistence::ride_sources::held_by_another(&engine.db, &key, SourceKind::Intervals)
            .unwrap()
    );
}

#[test]
fn deleting_a_session_a_file_also_holds_keeps_the_ride() {
    let mut engine = engine();
    store_session(&mut engine, SOURCE, &session("rec-1", START + 10)).unwrap();
    import_file(&mut engine, &outdoor_ride().to_fit());

    assert_eq!(
        remove_session(&mut engine, SOURCE, "rec-1").unwrap(),
        Removed::Unlinked
    );
    assert_eq!(rows(&engine), 1);
    assert!(!crate::persistence::ride_sources::holds(&engine.db, SOURCE, "", "rec-1").unwrap());
}

#[test]
fn deleting_a_session_linked_into_a_file_ride_keeps_the_ride() {
    let mut engine = engine();
    import_file(&mut engine, &outdoor_ride().to_fit());
    store_session(&mut engine, SOURCE, &session("rec-1", START + 10)).unwrap();

    assert_eq!(
        remove_session(&mut engine, SOURCE, "rec-1").unwrap(),
        Removed::Unlinked
    );
    assert_eq!(rows(&engine), 1);
}

/// Cut a section from the stored row `anchor`, with `members` as its visits.
fn seed_section(engine: &PersistentEngine, anchor: &str, members: &[&str]) {
    let track = engine.get_gps_track(anchor).expect("track");
    let blob = crate::persistence::codec::serialize_track_points(&track[5..=25]);
    engine
        .db
        .execute(
            "INSERT INTO sections
                 (id, name, sport_type, section_type, polyline_blob, distance_meters,
                  visit_count, created_at, source_activity_id, start_index, end_index,
                  bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng)
             VALUES ('s1', 'Section 1', 'Ride', 'auto', ?1, 100.0, ?2, datetime('now'),
                     ?3, 5, 25, 0, 0, 0, 0)",
            rusqlite::params![blob, members.len() as u32, anchor],
        )
        .expect("seed section");
    for id in members {
        engine
            .db
            .execute(
                "INSERT INTO section_activities
                     (section_id, activity_id, start_index, end_index, distance_meters, excluded)
                 VALUES ('s1', ?1, 5, 25, 100.0, 0)",
                rusqlite::params![id],
            )
            .expect("seed member");
    }
}

fn stored_key(stored: Stored) -> String {
    let Stored::Row { key, .. } = stored else {
        panic!("a session held nothing before it arrives: {stored:?}");
    };
    key
}

#[test]
fn deleting_a_session_a_section_is_cut_from_moves_the_section_and_removes_the_row() {
    let mut engine = engine();
    let first = stored_key(store_session(&mut engine, SOURCE, &session("rec-1", START)).unwrap());
    let second =
        stored_key(store_session(&mut engine, SOURCE, &session("rec-2", START + 3_600)).unwrap());
    seed_section(&engine, &first, &[&first, &second]);

    assert_eq!(
        remove_session(&mut engine, SOURCE, "rec-1").unwrap(),
        Removed::Row
    );
    assert_eq!(rows(&engine), 1);
    let anchor: String = engine
        .db
        .query_row(
            "SELECT source_activity_id FROM sections WHERE id = 's1'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(anchor, second);
}

#[test]
fn deleting_the_only_session_a_section_is_cut_from_keeps_the_row_and_lets_go() {
    let mut engine = engine();
    let key = stored_key(store_session(&mut engine, SOURCE, &session("rec-1", START)).unwrap());
    seed_section(&engine, &key, &[&key]);

    assert_eq!(
        remove_session(&mut engine, SOURCE, "rec-1").unwrap(),
        Removed::Kept
    );
    assert_eq!(rows(&engine), 1);
    assert!(!crate::persistence::ride_sources::holds(&engine.db, SOURCE, "", "rec-1").unwrap());
    assert_eq!(
        remove_session(&mut engine, SOURCE, "rec-1").unwrap(),
        Removed::Nothing
    );
}

/// One row of the athlete's own, of each kind that follows an activity.
const ATHLETE_ROWS: [(&str, &str); 4] = [
    (
        "edit",
        "INSERT INTO activity_edits (activity_id, name, edited_at) VALUES (?1, 'Morning spin', 1)",
    ),
    (
        "label",
        "INSERT INTO activity_labels (activity_id, label, label_key, added_at)
         VALUES (?1, 'Commute', 'commute', 1)",
    ),
    (
        "set correction",
        "INSERT INTO exercise_set_corrections
             (activity_id, set_order, from_category, exercise_category, corrected_at)
         VALUES (?1, 0, 1, 2, 1)",
    ),
    (
        "plan link",
        "INSERT INTO week_plan_lines (id, week_start, sport, position, recorded_activity_id)
         VALUES ('line-1', '2026-03-09', 'Ride', 0, ?1)",
    ),
];

fn health_holder(engine: &PersistentEngine, key: &str) -> crate::persistence::ride_sources::Holder {
    crate::persistence::ride_sources::holders_of(&engine.db, key)
        .unwrap()
        .into_iter()
        .find(|holder| holder.kind == SOURCE)
        .expect("the health store's holder stays")
}

#[test]
fn deleting_a_session_the_athlete_added_to_keeps_the_ride_named_by_the_store() {
    for (kind, insert) in ATHLETE_ROWS {
        let mut engine = engine();
        let key = stored_key(store_session(&mut engine, SOURCE, &session("rec-1", START)).unwrap());
        engine.db.execute(insert, [&key]).unwrap();

        assert_eq!(
            remove_session(&mut engine, SOURCE, "rec-1").unwrap(),
            Removed::Kept,
            "{kind}"
        );
        assert_eq!(rows(&engine), 1, "{kind}");
        let holder = health_holder(&engine, &key);
        assert!(holder.gone_at.is_some(), "{kind}");
        let holders = crate::persistence::ride_sources::holders_of(&engine.db, &key).unwrap();
        assert_eq!(
            crate::persistence::ride_sources::label_of(&holders),
            SOURCE,
            "{kind}"
        );
        assert_eq!(
            remove_session(&mut engine, SOURCE, "rec-1").unwrap(),
            Removed::Nothing,
            "{kind}: the deletion is not seen twice"
        );
        assert_eq!(rows(&engine), 1, "{kind}");
    }
}

#[test]
fn deleting_a_session_the_athlete_added_to_and_a_section_is_cut_from_keeps_the_store_name() {
    for (kind, insert) in ATHLETE_ROWS {
        let mut engine = engine();
        let first =
            stored_key(store_session(&mut engine, SOURCE, &session("rec-1", START)).unwrap());
        let second = stored_key(
            store_session(&mut engine, SOURCE, &session("rec-2", START + 3_600)).unwrap(),
        );
        seed_section(&engine, &first, &[&first, &second]);
        engine.db.execute(insert, [&first]).unwrap();

        assert_eq!(
            remove_session(&mut engine, SOURCE, "rec-1").unwrap(),
            Removed::Kept,
            "{kind}"
        );
        assert_eq!(rows(&engine), 2, "{kind}");
        assert!(health_holder(&engine, &first).gone_at.is_some(), "{kind}");
    }
}

#[test]
fn a_type_maps_whatever_its_case_or_separators() {
    assert_eq!(sport_of("BIKING"), "Ride");
    assert_eq!(sport_of("Strength_Training"), "WeightTraining");
    assert_eq!(sport_of("running"), "Run");
    assert_eq!(sport_of(""), "Other");
}

/// Expected behaviour: every exercise type the phone's health stores send
/// reads as the sport Veloq files it under. Apple Health's words are the ones
/// its reader sends, and Health Connect's are its exercise session and segment
/// constants. A type with no sport here is `Other`, and the activity is named
/// from the platform's word instead.
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
#[test]
fn a_platform_exercise_type_maps_to_the_sport_it_names() {
    let cases = [
        ("cycling", "Ride"),
        ("bikingStationary", "Ride"),
        ("running", "Run"),
        ("runningTreadmill", "Treadmill"),
        ("walking", "Walk"),
        ("hiking", "Hike"),
        ("swimming", "Swim"),
        ("rowing", "Rowing"),
        ("elliptical", "Elliptical"),
        ("stairClimbing", "StairStepper"),
        ("strengthTraining", "WeightTraining"),
        ("yoga", "Yoga"),
        ("pilates", "Pilates"),
        (
            "highIntensityIntervalTraining",
            "HighIntensityIntervalTraining",
        ),
        ("crossCountrySkiing", "NordicSki"),
        ("downhillSkiing", "AlpineSki"),
        ("snowboarding", "Snowboard"),
        ("paddling", "Kayaking"),
        ("surfing", "Surfing"),
        ("sailing", "Sail"),
        ("tennis", "Tennis"),
        ("golf", "Golf"),
        ("climbing", "RockClimbing"),
        ("other", "Other"),
        ("BIKING", "Ride"),
        ("BIKING_STATIONARY", "Ride"),
        ("RUNNING", "Run"),
        ("RUNNING_TREADMILL", "Treadmill"),
        ("WALKING", "Walk"),
        ("HIKING", "Hike"),
        ("SWIMMING_POOL", "Swim"),
        ("SWIMMING_OPEN_WATER", "OpenWaterSwim"),
        ("ROWING", "Rowing"),
        ("ROWING_MACHINE", "Rowing"),
        ("ELLIPTICAL", "Elliptical"),
        ("STAIR_CLIMBING", "StairStepper"),
        ("STAIR_CLIMBING_MACHINE", "StairStepper"),
        ("STRENGTH_TRAINING", "WeightTraining"),
        ("WEIGHTLIFTING", "WeightTraining"),
        ("CALISTHENICS", "Workout"),
        ("YOGA", "Yoga"),
        ("PILATES", "Pilates"),
        (
            "HIGH_INTENSITY_INTERVAL_TRAINING",
            "HighIntensityIntervalTraining",
        ),
        ("ICE_SKATING", "IceSkate"),
        ("SNOWBOARDING", "Snowboard"),
        ("SNOWSHOEING", "Snowshoe"),
        ("PADDLING", "Kayaking"),
        ("SURFING", "Surfing"),
        ("SAILING", "Sail"),
        ("WHEELCHAIR", "Wheelchair"),
        ("ROCK_CLIMBING", "RockClimbing"),
        ("BADMINTON", "Badminton"),
        ("SQUASH", "Squash"),
        ("SOCCER", "Soccer"),
        ("TENNIS", "Tennis"),
        ("TABLE_TENNIS", "TableTennis"),
        ("RACQUETBALL", "Racquetball"),
        ("GOLF", "Golf"),
        ("DEADLIFT", "WeightTraining"),
        ("BENCH_PRESS", "WeightTraining"),
        ("SQUAT", "WeightTraining"),
        ("BOXING", "Other"),
        ("SKATING", "Other"),
        ("VOLLEYBALL", "Other"),
        ("MARTIAL_ARTS", "Other"),
        ("OTHER_WORKOUT", "Other"),
        ("wheelchairRunPace", "Wheelchair"),
        ("wheelchairWalkPace", "Wheelchair"),
        ("handCycling", "Handcycle"),
    ];
    for (kind, sport) in cases {
        assert_eq!(sport_of(kind), sport, "{kind}");
    }
}

/// A route of `fixes` points, `along` maps each fraction of its length to the
/// metres north of the start and `altitude` to the metres above sea level.
fn route_along(
    fixes: usize,
    along: impl Fn(f64) -> f64,
    altitude: impl Fn(f64) -> f64,
) -> Vec<HealthRoutePoint> {
    (0..fixes)
        .map(|i| {
            let f = i as f64 / (fixes - 1) as f64;
            HealthRoutePoint {
                time_ms: i as i64 * 10_000,
                lat: 46.0 + along(f) / 111_190.0,
                lon: 7.0,
                altitude: Some(altitude(f)),
                ..HealthRoutePoint::default()
            }
        })
        .collect()
}

/// Expected behaviour: a skiing session names no kind, so its route decides it.
/// A route that falls about 150 metres a kilometre is an alpine day. A route
/// that climbs as much as it falls is cross-country, and a route with too
/// little altitude or under a kilometre has nothing to read, so it is `Other`.
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
#[test]
fn skiing_is_alpine_when_its_route_descends_and_cross_country_when_it_does_not() {
    let skiing = |route| HealthSession {
        kind: "SKIING".into(),
        route,
        ..HealthSession::default()
    };
    let fall = route_along(21, |f| 2.0 * f * 1_000.0, |f| 1_000.0 - 300.0 * f);
    let flat = route_along(21, |f| 2.0 * f * 1_000.0, |f| 1_000.0 - 20.0 * f);
    let loop_out = route_along(
        21,
        |f| (1.0 - (2.0 * f - 1.0).abs()) * 1_000.0,
        |f| 1_000.0 + 100.0 * (1.0 - (2.0 * f - 1.0).abs()),
    );
    let short = route_along(21, |f| 0.8 * f * 1_000.0, |f| 1_000.0 - 300.0 * f);
    let no_altitude: Vec<HealthRoutePoint> = route_along(21, |f| 2.0 * f * 1_000.0, |_| 0.0)
        .into_iter()
        .map(|p| HealthRoutePoint {
            altitude: None,
            ..p
        })
        .collect();

    assert_eq!(sport_for(&skiing(fall)), "AlpineSki");
    assert_eq!(sport_for(&skiing(flat)), "NordicSki");
    assert_eq!(sport_for(&skiing(loop_out)), "NordicSki");
    assert_eq!(sport_for(&skiing(short)), "Other");
    assert_eq!(sport_for(&skiing(no_altitude)), "Other");
    assert_eq!(sport_for(&skiing(Vec::new())), "Other");
}

/// Expected behaviour: an activity no sport fits is named from the platform's
/// word, and the stored type is the sport the table gives. A sport the profile
/// has no number for, such as squash, is stored as itself rather than `Other`.
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
#[test]
fn a_session_is_stored_under_its_sport_and_named_from_its_platform_word() {
    let stored = |kind: &str| {
        let held = HealthSession {
            kind: kind.into(),
            ..session("rec-1", START)
        };
        let prepared = prepare_session("src-health-connect-rec-1".into(), &held).unwrap();
        serde_json::from_str::<serde_json::Value>(&prepared.body.raw).unwrap()
    };

    let boxing = stored("BOXING");
    assert_eq!(boxing["type"], "Other");
    assert_eq!(boxing["name"], "Boxing");

    let squash = stored("SQUASH");
    assert_eq!(squash["type"], "Squash");
    assert_eq!(squash["name"], "Squash");

    let martial = stored("martialArts");
    assert_eq!(martial["name"], "Martial arts");

    let generic = stored("OTHER_WORKOUT");
    assert_eq!(generic["type"], "Other");
    assert_eq!(generic["name"], "Other");
}

/// A session as a reader sends it, each series apart: a route, power and, when
/// `heart_rate` is set, heart rate.
fn read_session(record_id: &str, route: bool, heart_rate: bool) -> HealthSession {
    let at = |i: i64| (START + i) * 1_000;
    HealthSession {
        record_id: record_id.into(),
        kind: "BIKING".into(),
        start_unix: START,
        end_unix: Some(START + 30),
        utc_offset_secs: Some(7_200),
        route: if route {
            (0..30)
                .map(|i| HealthRoutePoint {
                    time_ms: at(i),
                    lat: 46.5 + i as f64 * 0.0001,
                    lon: 7.25 + i as f64 * 0.00005,
                    altitude: Some(500.0),
                    ..HealthRoutePoint::default()
                })
                .collect()
        } else {
            Vec::new()
        },
        power: (0..30)
            .map(|i| HealthReading {
                start_ms: at(i),
                end_ms: None,
                value: 200.0,
            })
            .collect(),
        heart_rate: if heart_rate {
            (0..30)
                .map(|i| HealthReading {
                    start_ms: at(i),
                    end_ms: None,
                    value: 140.0,
                })
                .collect()
        } else {
            Vec::new()
        },
        ..HealthSession::default()
    }
}

fn stream_kinds(engine: &PersistentEngine, key: &str) -> BTreeSet<String> {
    let mut query = engine
        .db
        .prepare("SELECT kind FROM activity_streams WHERE activity_id = ?1")
        .unwrap();
    query
        .query_map([key], |r| r.get(0))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap()
}

fn average_heart_rate(engine: &PersistentEngine, key: &str) -> Option<f64> {
    body_average(engine, key, "average_heartrate")
}

fn body_average(engine: &PersistentEngine, key: &str, field: &str) -> Option<f64> {
    let raw: String = engine
        .db
        .query_row(
            "SELECT raw FROM activity_bodies WHERE activity_id = ?1",
            [key],
            |r| r.get(0),
        )
        .unwrap();
    serde_json::from_str::<serde_json::Value>(&raw).unwrap()[field].as_f64()
}

/// Scenario: a session was stored while its heart rate could not be read, and a
/// later read hands the same session over with it.
///
/// Expected behaviour: the held row gains the heart rate series and the body
/// its average, keeping the power it held, and nothing else is stored.
#[test]
fn a_session_read_again_with_heart_rate_fills_the_held_row() {
    let mut engine = engine();
    let key = key_of(SOURCE, "rec-1");
    store_session(&mut engine, SOURCE, &read_session("rec-1", true, false)).unwrap();
    assert!(!stream_kinds(&engine, &key).contains("heartrate"));
    assert_eq!(average_heart_rate(&engine, &key), None);

    let again = store_session(&mut engine, SOURCE, &read_session("rec-1", true, true)).unwrap();

    assert_eq!(
        again,
        Stored::Row {
            key: key.clone(),
            tracked: true,
            ambiguous: false,
        }
    );
    let kinds = stream_kinds(&engine, &key);
    assert!(kinds.contains("heartrate"), "{kinds:?}");
    assert!(kinds.contains("watts"), "{kinds:?}");
    assert_eq!(average_heart_rate(&engine, &key), Some(140.0));
    assert_eq!(engine.get_gps_track(&key).map(|t| t.len()), Some(30));
    assert_eq!(rows(&engine), 1);
}

/// Scenario: an indoor session, with no route, stored without heart rate and
/// read again with it.
///
/// Expected behaviour: the row, indexed on its own samples, gains the series.
#[test]
fn a_session_with_no_route_read_again_with_heart_rate_fills_the_held_row() {
    let mut engine = engine();
    let key = key_of(SOURCE, "rec-1");
    store_session(&mut engine, SOURCE, &read_session("rec-1", false, false)).unwrap();

    let again = store_session(&mut engine, SOURCE, &read_session("rec-1", false, true)).unwrap();

    assert!(
        matches!(again, Stored::Row { tracked: false, .. }),
        "{again:?}"
    );
    assert!(stream_kinds(&engine, &key).contains("heartrate"));
    assert_eq!(average_heart_rate(&engine, &key), Some(140.0));
}

/// Scenario: a session stored with heart rate is read again after the heart rate
/// read was taken away.
///
/// Expected behaviour: the held row keeps the series it has; a read that holds
/// less never takes a series away.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_session_read_again_with_less_keeps_what_the_row_holds() {
    let mut engine = engine();
    let key = key_of(SOURCE, "rec-1");
    store_session(&mut engine, SOURCE, &read_session("rec-1", true, true)).unwrap();

    assert_eq!(
        store_session(&mut engine, SOURCE, &read_session("rec-1", true, false)).unwrap(),
        Stored::AlreadyHeld
    );
    assert!(stream_kinds(&engine, &key).contains("heartrate"));
    assert_eq!(average_heart_rate(&engine, &key), Some(140.0));
}

/// Scenario: a ride stored with its route is read again with heart rate but
/// without the route, whose read was taken away.
///
/// Expected behaviour: series indexed on no track cannot stand beside the held
/// track, so the row is left as it is.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_session_read_again_without_its_route_leaves_the_tracked_row() {
    let mut engine = engine();
    let key = key_of(SOURCE, "rec-1");
    store_session(&mut engine, SOURCE, &read_session("rec-1", true, false)).unwrap();
    let before = stream_kinds(&engine, &key);

    assert_eq!(
        store_session(&mut engine, SOURCE, &read_session("rec-1", false, true)).unwrap(),
        Stored::AlreadyHeld
    );
    assert_eq!(stream_kinds(&engine, &key), before);
    assert_eq!(engine.get_gps_track(&key).map(|t| t.len()), Some(30));
}

/// A session read with one location a second for `points` seconds and heart
/// rate, rising by one beat a second, for its first `beats` seconds.
fn routed_session(record_id: &str, points: i64, beats: i64) -> HealthSession {
    let at = |i: i64| (START + i) * 1_000;
    HealthSession {
        record_id: record_id.into(),
        kind: "BIKING".into(),
        start_unix: START,
        end_unix: Some(START + points),
        utc_offset_secs: Some(7_200),
        route: (0..points)
            .map(|i| HealthRoutePoint {
                time_ms: at(i),
                lat: 46.5 + i as f64 * 0.0001,
                lon: 7.25 + i as f64 * 0.00005,
                altitude: Some(500.0),
                ..HealthRoutePoint::default()
            })
            .collect(),
        heart_rate: (0..beats)
            .map(|i| HealthReading {
                start_ms: at(i),
                end_ms: None,
                value: 130.0 + i as f64,
            })
            .collect(),
        ..HealthSession::default()
    }
}

fn heart_rate_readings(engine: &PersistentEngine, key: &str) -> usize {
    engine
        .load_activity_streams(key)
        .unwrap()
        .into_iter()
        .find(|s| s.kind == "heartrate")
        .map_or(0, |s| s.data.iter().flatten().count())
}

fn body_raw(engine: &PersistentEngine, key: &str) -> String {
    engine
        .db
        .query_row(
            "SELECT raw FROM activity_bodies WHERE activity_id = ?1",
            [key],
            |r| r.get(0),
        )
        .unwrap()
}

/// Scenario: a session stored while the store held heart rate for the first
/// half of it is read again once the rest has been written.
///
/// Expected behaviour: the ride's heart rate covers the whole ride and its
/// average is the full series'.
#[test]
fn a_session_read_again_with_more_heart_rate_refills_the_held_series() {
    let mut engine = engine();
    let key = key_of(SOURCE, "rec-1");
    store_session(&mut engine, SOURCE, &routed_session("rec-1", 30, 15)).unwrap();
    assert_eq!(heart_rate_readings(&engine, &key), 15);
    assert_eq!(average_heart_rate(&engine, &key), Some(137.0));

    let again = store_session(&mut engine, SOURCE, &routed_session("rec-1", 30, 30)).unwrap();

    assert_eq!(
        again,
        Stored::Row {
            key: key.clone(),
            tracked: true,
            ambiguous: false,
        }
    );
    assert_eq!(heart_rate_readings(&engine, &key), 30);
    assert_eq!(average_heart_rate(&engine, &key), Some(144.5));
    assert_eq!(engine.get_gps_track(&key).map(|t| t.len()), Some(30));
    assert_eq!(rows(&engine), 1);
}

/// Scenario: a session stored while its route was still being written is read
/// again with the whole route.
///
/// Expected behaviour: the ride's track is the longer route, and the track it
/// replaced owes its routes and sections again.
#[test]
fn a_session_read_again_with_a_longer_route_replaces_the_track() {
    let mut engine = engine();
    let key = key_of(SOURCE, "rec-1");
    store_session(&mut engine, SOURCE, &routed_session("rec-1", 300, 300)).unwrap();
    engine.moved_tracks.clear();

    let again = store_session(&mut engine, SOURCE, &routed_session("rec-1", 600, 600)).unwrap();

    assert!(
        matches!(again, Stored::Row { tracked: true, .. }),
        "{again:?}"
    );
    assert_eq!(engine.get_gps_track(&key).map(|t| t.len()), Some(600));
    assert_eq!(heart_rate_readings(&engine, &key), 600);
    let elapsed = serde_json::from_str::<serde_json::Value>(&body_raw(&engine, &key)).unwrap()
        ["elapsed_time"]
        .as_i64();
    assert_eq!(elapsed, Some(600));
    assert!(engine.moved_tracks.contains_key(&key));
}

/// Scenario: a session stored with nothing but its type and times is read
/// again with heart rate.
///
/// Expected behaviour: the ride gains the stream and its average.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_session_stored_with_no_series_read_again_with_heart_rate_gains_it() {
    let mut engine = engine();
    let key = key_of(SOURCE, "rec-1");
    store_session(&mut engine, SOURCE, &bare("rec-1", START)).unwrap();
    let with_heart_rate = HealthSession {
        heart_rate: (0..30)
            .map(|i| HealthReading {
                start_ms: (START + i) * 1_000,
                end_ms: None,
                value: 140.0,
            })
            .collect(),
        ..bare("rec-1", START)
    };

    let again = store_session(&mut engine, SOURCE, &with_heart_rate).unwrap();

    assert!(
        matches!(again, Stored::Row { tracked: false, .. }),
        "{again:?}"
    );
    assert_eq!(heart_rate_readings(&engine, &key), 30);
    assert_eq!(average_heart_rate(&engine, &key), Some(140.0));
}

/// Scenario: an indoor read of a session, with no route, is read again once
/// the route is written.
///
/// Expected behaviour: the ride takes the track and keeps its heart rate.
#[test]
fn a_session_read_again_with_its_route_takes_the_track() {
    let mut engine = engine();
    let key = key_of(SOURCE, "rec-1");
    store_session(&mut engine, SOURCE, &read_session("rec-1", false, true)).unwrap();

    let again = store_session(&mut engine, SOURCE, &read_session("rec-1", true, true)).unwrap();

    assert!(
        matches!(again, Stored::Row { tracked: true, .. }),
        "{again:?}"
    );
    assert_eq!(engine.get_gps_track(&key).map(|t| t.len()), Some(30));
    assert!(stream_kinds(&engine, &key).contains("heartrate"));
    assert_eq!(average_heart_rate(&engine, &key), Some(140.0));
}

/// Scenario: a session is read again exactly as it was stored, and again with
/// a shorter route and less heart rate.
///
/// Expected behaviour: neither read writes the ride.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_session_read_again_the_same_or_poorer_rewrites_nothing() {
    let mut engine = engine();
    let key = key_of(SOURCE, "rec-1");
    store_session(&mut engine, SOURCE, &routed_session("rec-1", 60, 60)).unwrap();
    let before = body_raw(&engine, &key);

    for read in [
        routed_session("rec-1", 60, 60),
        routed_session("rec-1", 40, 60),
        routed_session("rec-1", 60, 30),
        routed_session("rec-1", 90, 30),
    ] {
        assert_eq!(
            store_session(&mut engine, SOURCE, &read).unwrap(),
            Stored::AlreadyHeld
        );
    }
    assert_eq!(body_raw(&engine, &key), before);
    assert_eq!(heart_rate_readings(&engine, &key), 60);
    assert_eq!(engine.get_gps_track(&key).map(|t| t.len()), Some(60));
}

/// `session` as read for a change the platform reported, with `gone` the ids
/// it reported deleted in the same read.
fn changed(mut session: HealthSession, gone: &[&str]) -> HealthSession {
    session.changed = Some(gone.iter().map(|id| (*id).to_string()).collect());
    session
}

fn set_aside_texts(engine: &PersistentEngine, key: &str) -> i64 {
    engine
        .db
        .query_row(
            "SELECT COUNT(*) FROM ride_original_extras WHERE activity_id = ?1",
            [key],
            |r| r.get(0),
        )
        .unwrap()
}

fn athlete_name(engine: &PersistentEngine, key: &str) -> Option<String> {
    engine
        .db
        .query_row(
            "SELECT name FROM activity_edits WHERE activity_id = ?1",
            [key],
            |r| r.get(0),
        )
        .ok()
}

/// Scenario: the athlete trims, retypes or moves a workout in the health app,
/// after naming the ride in Veloq, and the platform reports the change under
/// the same id.
///
/// Expected behaviour: the ride takes the new session, keeps the athlete's
/// name for it and holds the old text beside the new one.
#[test]
fn a_changed_session_under_one_id_replaces_the_ride_and_keeps_the_athlete_work() {
    let trimmed = routed_session("rec-1", 30, 30);
    let mut retyped = routed_session("rec-1", 60, 60);
    retyped.kind = "RUNNING".into();
    let mut moved = routed_session("rec-1", 60, 60);
    moved.start_unix += 600;
    for (what, read) in [("trimmed", trimmed), ("retyped", retyped), ("moved", moved)] {
        let mut engine = engine();
        let key = key_of(SOURCE, "rec-1");
        store_session(&mut engine, SOURCE, &routed_session("rec-1", 60, 60)).unwrap();
        engine.db.execute(ATHLETE_ROWS[0].1, [&key]).unwrap();
        let before = body_raw(&engine, &key);

        let stored = store_session(&mut engine, SOURCE, &changed(read, &[])).unwrap();

        assert!(matches!(stored, Stored::Row { .. }), "{what}: {stored:?}");
        assert_ne!(body_raw(&engine, &key), before, "{what}");
        if what == "trimmed" {
            assert_eq!(engine.get_gps_track(&key).map(|t| t.len()), Some(30));
        }
        assert_eq!(rows(&engine), 1, "{what}");
        assert_eq!(athlete_name(&engine, &key).as_deref(), Some("Morning spin"));
        assert_eq!(set_aside_texts(&engine, &key), 1, "{what}");
    }
}

fn parked_rows(engine: &PersistentEngine) -> i64 {
    engine
        .db
        .query_row(
            "SELECT (SELECT COUNT(*) FROM activity_edits WHERE activity_id LIKE '%#changed')
                  + (SELECT COUNT(*) FROM activity_labels WHERE activity_id LIKE '%#changed')",
            [],
            |r| r.get(0),
        )
        .unwrap()
}

/// Scenario: the athlete named and labelled a health workout, it is changed
/// in the health app, and the library cannot store the new session.
///
/// Expected behaviour: the old ride, its name and its label are all still
/// there and none of the athlete's rows is left under a parking key.
#[test]
fn a_changed_session_that_fails_to_store_leaves_the_ride_and_the_athlete_work() {
    let mut engine = engine();
    let key = key_of(SOURCE, "rec-1");
    store_session(&mut engine, SOURCE, &routed_session("rec-1", 60, 60)).unwrap();
    engine.db.execute(ATHLETE_ROWS[0].1, [&key]).unwrap();
    engine.db.execute(ATHLETE_ROWS[1].1, [&key]).unwrap();
    let before = body_raw(&engine, &key);
    engine
        .db
        .execute_batch(
            "CREATE TRIGGER refuse_body BEFORE INSERT ON activity_bodies
             BEGIN SELECT RAISE(ABORT, 'refused'); END",
        )
        .unwrap();

    let result = store_session(
        &mut engine,
        SOURCE,
        &changed(routed_session("rec-1", 30, 30), &[]),
    );

    assert!(result.is_err(), "{result:?}");
    assert!(engine.has_stored_activity(&key));
    assert_eq!(body_raw(&engine, &key), before);
    assert_eq!(athlete_name(&engine, &key).as_deref(), Some("Morning spin"));
    let labels: i64 = engine
        .db
        .query_row(
            "SELECT COUNT(*) FROM activity_labels WHERE activity_id = ?1",
            [&key],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(labels, 1);
    assert_eq!(parked_rows(&engine), 0);
    assert_eq!(rows(&engine), 1);
    assert!(engine.get_gps_track(&key).is_some());
}

/// Scenario: the athlete excluded one lap of a section on a health workout and
/// named it, then the workout is trimmed in the health app, with foreign keys
/// on as the engine runs.
///
/// Expected behaviour: the change is stored, the lap stays excluded on the new
/// ride, the name stays and nothing is left under a parking key.
#[test]
fn a_changed_session_with_an_excluded_section_lap_is_stored_with_the_lap_kept() {
    let mut engine = engine();
    let key = key_of(SOURCE, "rec-1");
    let other = key_of(SOURCE, "rec-2");
    store_session(&mut engine, SOURCE, &routed_session("rec-1", 60, 60)).unwrap();
    let mut later = routed_session("rec-2", 60, 60);
    later.start_unix += 7_200;
    later.end_unix = later.end_unix.map(|e| e + 7_200);
    store_session(&mut engine, SOURCE, &later).unwrap();
    seed_section(&engine, &other, &[&key, &other]);
    engine
        .db
        .execute(
            "UPDATE section_activities SET excluded = 1 WHERE activity_id = ?1",
            [&key],
        )
        .unwrap();
    engine.db.execute(ATHLETE_ROWS[0].1, [&key]).unwrap();
    let foreign_keys: i64 = engine
        .db
        .query_row("PRAGMA foreign_keys", [], |r| r.get(0))
        .unwrap();
    assert_eq!(foreign_keys, 1);

    let stored = store_session(
        &mut engine,
        SOURCE,
        &changed(routed_session("rec-1", 30, 30), &[]),
    );

    assert!(matches!(stored, Ok(Stored::Row { .. })), "{stored:?}");
    assert_eq!(engine.get_gps_track(&key).map(|t| t.len()), Some(30));
    assert_eq!(athlete_name(&engine, &key).as_deref(), Some("Morning spin"));
    let excluded: i64 = engine
        .db
        .query_row(
            "SELECT COUNT(*) FROM section_activities WHERE activity_id = ?1 AND excluded = 1",
            [&key],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(excluded, 1);
    let parked: i64 = engine
        .db
        .query_row(
            "SELECT COUNT(*) FROM section_activities WHERE activity_id LIKE '%#changed'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(parked, 0);
    assert_eq!(parked_rows(&engine), 0);
}

/// Scenario: an earlier build parked the athlete's rows under a `#changed` key
/// and lost the ride's replacement.
///
/// Expected behaviour: the next read of the workout moves the rows back to the
/// ride that holds the record.
#[test]
fn rows_parked_by_an_earlier_failed_change_return_to_the_ride_holding_the_record() {
    let mut engine = engine();
    let key = key_of(SOURCE, "rec-1");
    store_session(&mut engine, SOURCE, &routed_session("rec-1", 60, 60)).unwrap();
    let parked = format!("{key}#changed");
    engine.db.execute(ATHLETE_ROWS[0].1, [&parked]).unwrap();
    engine.db.execute(ATHLETE_ROWS[1].1, [&parked]).unwrap();
    assert_eq!(parked_rows(&engine), 2);

    store_session(&mut engine, SOURCE, &routed_session("rec-1", 60, 60)).unwrap();

    assert_eq!(parked_rows(&engine), 0);
    assert_eq!(athlete_name(&engine, &key).as_deref(), Some("Morning spin"));
}

/// Scenario: a workout is first read through the change feed, which sets
/// `changed` on everything it hands over, and the athlete then trims or
/// retypes it before it is read again.
///
/// Expected behaviour: the first read keeps its original text, and the later
/// change replaces the ride; a session with no series apart is followed too.
#[test]
fn a_workout_first_read_through_the_change_feed_is_followed_when_changed() {
    let mut engine = engine();
    let key = key_of(SOURCE, "rec-1");
    store_session(
        &mut engine,
        SOURCE,
        &changed(routed_session("rec-1", 60, 60), &[]),
    )
    .unwrap();
    assert!(
        crate::persistence::originals::original_with_format_of(&engine.db, &key)
            .unwrap()
            .is_some(),
        "the first read kept no original"
    );

    let stored = store_session(
        &mut engine,
        SOURCE,
        &changed(routed_session("rec-1", 30, 30), &[]),
    )
    .unwrap();

    assert!(matches!(stored, Stored::Row { .. }), "{stored:?}");
    assert_eq!(engine.get_gps_track(&key).map(|t| t.len()), Some(30));
    assert_eq!(rows(&engine), 1);
}

#[test]
fn a_session_with_no_series_first_read_through_the_change_feed_is_followed_when_retyped() {
    let mut engine = engine();
    let key = key_of(SOURCE, "rec-1");
    store_session(&mut engine, SOURCE, &changed(session("rec-1", START), &[])).unwrap();
    let before = body_raw(&engine, &key);
    let mut retyped = session("rec-1", START);
    retyped.kind = "RUNNING".into();

    let stored = store_session(&mut engine, SOURCE, &changed(retyped.clone(), &[])).unwrap();

    assert!(matches!(stored, Stored::Row { .. }), "{stored:?}");
    assert_ne!(body_raw(&engine, &key), before);
    assert_eq!(rows(&engine), 1);
    let mut shorter = retyped;
    shorter.end_unix = Some(START + 20);
    shorter.samples.truncate(20);
    let before = body_raw(&engine, &key);
    store_session(&mut engine, SOURCE, &changed(shorter, &[])).unwrap();
    assert_ne!(body_raw(&engine, &key), before);
}

/// Scenario: the platform reports a trimmed workout as a new id and deletes
/// the old one in the same read.
///
/// Expected behaviour: one ride remains, under the new id, with the athlete's
/// work and the old text set aside; an unrelated new id leaves the old ride
/// to its own deletion.
#[test]
fn a_new_id_with_the_old_one_deleted_is_the_same_change() {
    let mut engine = engine();
    let old = key_of(SOURCE, "rec-1");
    let new = key_of(SOURCE, "rec-2");
    store_session(&mut engine, SOURCE, &routed_session("rec-1", 60, 60)).unwrap();
    engine.db.execute(ATHLETE_ROWS[0].1, [&old]).unwrap();

    let stored = store_session(
        &mut engine,
        SOURCE,
        &changed(routed_session("rec-2", 30, 30), &["rec-1"]),
    )
    .unwrap();

    assert!(
        matches!(stored, Stored::Row { ref key, .. } if *key == new),
        "{stored:?}"
    );
    assert_eq!(rows(&engine), 1);
    assert!(!engine.has_stored_activity(&old));
    assert_eq!(
        crate::persistence::ride_sources::stored_key(&engine.db, &old).unwrap(),
        new,
        "an alert that names the old key opens the new ride"
    );
    assert_eq!(engine.get_gps_track(&new).map(|t| t.len()), Some(30));
    assert_eq!(athlete_name(&engine, &new).as_deref(), Some("Morning spin"));
    assert_eq!(set_aside_texts(&engine, &new), 1);
}

#[test]
fn a_new_id_beside_a_deletion_of_another_workout_takes_nothing_from_it() {
    let mut engine = engine();
    store_session(&mut engine, SOURCE, &routed_session("rec-1", 60, 60)).unwrap();
    let mut later = routed_session("rec-2", 60, 60);
    later.start_unix += 7_200;

    store_session(&mut engine, SOURCE, &changed(later, &["rec-1"])).unwrap();

    assert!(engine.has_stored_activity(&key_of(SOURCE, "rec-1")));
    assert_eq!(rows(&engine), 2);
}

/// Scenario: a changed read of a session whose start, end and type are as
/// held, with a series missing because a permission is not held.
///
/// Expected behaviour: nothing is written.
#[test]
fn a_changed_read_with_the_same_span_and_a_series_missing_changes_nothing() {
    let mut engine = engine();
    let key = key_of(SOURCE, "rec-1");
    store_session(&mut engine, SOURCE, &routed_session("rec-1", 60, 60)).unwrap();
    let before = body_raw(&engine, &key);

    let stored = store_session(
        &mut engine,
        SOURCE,
        &changed(routed_session("rec-1", 60, 0), &[]),
    )
    .unwrap();

    assert_eq!(stored, Stored::AlreadyHeld);
    assert_eq!(body_raw(&engine, &key), before);
    assert_eq!(heart_rate_readings(&engine, &key), 60);
    assert_eq!(engine.get_gps_track(&key).map(|t| t.len()), Some(60));
}

/// Scenario: a health store's first read hands over a page of sessions.
///
/// Expected behaviour: the page's curves and fitness are worked out once, not
/// once per session, and the rows stored match those stored one at a time.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_page_of_sessions_finishes_one_batch_and_stores_what_one_at_a_time_stores() {
    let page: Vec<HealthSession> = (0..25)
        .map(|i| session(&format!("page-{i}"), START + i * 3_600))
        .collect();
    let mut singly = engine();
    for s in &page {
        store_session(&mut singly, SOURCE, s).unwrap();
    }

    let mut paged = engine();
    crate::net::garmin::ingest::reset_finished_batches();
    let stored = store_page(&mut paged, SOURCE, &page);

    assert_eq!(crate::net::garmin::ingest::finished_batches(), 1);
    assert_eq!(stored.len(), 25);
    assert!(stored.iter().all(|s| matches!(s, Ok(Stored::Row { .. }))));
    assert_eq!(rows(&paged), rows(&singly));
    for s in &page {
        let key = key_of(SOURCE, &s.record_id);
        assert_eq!(body_raw(&paged, &key), body_raw(&singly, &key));
    }
}

/// Scenario: a page holds a session the store refuses and one it accepts.
///
/// Expected behaviour: the refusal is answered at its place and the other is
/// stored; a page that stores nothing finishes no batch.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_refused_session_in_a_page_does_not_stop_the_rest() {
    let mut engine = engine();
    let page = vec![session("", START), session("ok", START + 3_600)];
    crate::net::garmin::ingest::reset_finished_batches();

    let stored = store_page(&mut engine, SOURCE, &page);

    assert!(stored[0].is_err());
    assert!(matches!(stored[1], Ok(Stored::Row { .. })));
    assert_eq!(crate::net::garmin::ingest::finished_batches(), 1);

    crate::net::garmin::ingest::reset_finished_batches();
    store_page(&mut engine, SOURCE, &page[..1]);
    assert_eq!(crate::net::garmin::ingest::finished_batches(), 0);
}

/// Scenario: a full read of a range delivered some ids, and the library holds
/// more of the store's sessions than that.
///
/// Expected behaviour: a held session inside the range that the read did not
/// deliver is settled as deleted. One the read delivered stays, and so does one
/// whose start lies outside the range the read covered.
#[test]
fn an_unseen_session_inside_the_range_is_settled_and_one_outside_is_left() {
    let mut engine = engine();
    store_session(&mut engine, SOURCE, &session("kept", START)).unwrap();
    store_session(&mut engine, SOURCE, &session("deleted", START + 1_000)).unwrap();
    store_session(&mut engine, SOURCE, &session("before", START - 400_000)).unwrap();
    store_session(&mut engine, SOURCE, &session("after", START + 400_000)).unwrap();

    let seen = vec!["kept".to_string()];
    let settled =
        settle_unseen_sessions(&mut engine, SOURCE, &seen, START - 86_400, START + 86_400).unwrap();

    assert_eq!(settled, 1);
    assert_eq!(rows(&engine), 3);
    assert_eq!(
        remove_session(&mut engine, SOURCE, "deleted").unwrap(),
        Removed::Nothing
    );
    assert_ne!(
        remove_session(&mut engine, SOURCE, "before").unwrap(),
        Removed::Nothing
    );
}

fn set_first_seen(engine: &PersistentEngine, record_id: &str, first_seen: i64) {
    engine
        .db
        .execute(
            "UPDATE ride_sources SET first_seen = ?2 WHERE upstream_ref = ?1",
            rusqlite::params![record_id, first_seen],
        )
        .unwrap();
}

/// Scenario: a read asks which sessions were stored recently enough that their
/// series may have been written after the session was read.
///
/// Expected behaviour: a session stored now is listed, one first stored more
/// than two days ago is not, one that linked to another source's ride is not,
/// and one stamped gone is not.
#[test]
fn recent_sessions_name_only_the_rows_stored_within_two_days() {
    let mut engine = engine();
    let now = chrono::Utc::now().timestamp();
    store_session(&mut engine, SOURCE, &session("fresh", START + 86_400)).unwrap();
    store_session(&mut engine, SOURCE, &session("old", START + 90_000)).unwrap();
    store_session(&mut engine, SOURCE, &session("removed", START + 180_000)).unwrap();
    set_first_seen(&engine, "old", now - 49 * 3_600);
    ride_sources::depart(&engine.db, SOURCE, "", "removed", now).unwrap();

    import_file(&mut engine, &outdoor_ride().to_fit());
    let linked = session("linked", START + 10);
    assert!(matches!(
        store_session(&mut engine, SOURCE, &linked).unwrap(),
        Stored::Linked { .. }
    ));

    assert_eq!(
        recent_sessions(&engine.db, SOURCE, now).unwrap(),
        vec!["fresh".to_string()]
    );
}

/// Scenario: thirty sessions were stored within two days.
///
/// Expected behaviour: the twenty-five stored last come back, newest first.
#[test]
fn recent_sessions_are_one_page_newest_first() {
    let mut engine = engine();
    let now = chrono::Utc::now().timestamp();
    for i in 0..30 {
        let id = format!("rec-{i:02}");
        store_session(&mut engine, SOURCE, &session(&id, START + i * 3_600)).unwrap();
        set_first_seen(&engine, &id, now - 1_000 + i);
    }

    let listed = recent_sessions(&engine.db, SOURCE, now).unwrap();

    let expected: Vec<String> = (5..30).rev().map(|i| format!("rec-{i:02}")).collect();
    assert_eq!(listed, expected);
}

/// The Garmin id of the watch ride the health store also holds.
const WATCH_ID: i64 = 24_686_966_035;

/// The watch's original of the synthetic ride, as Garmin lists it: named,
/// described, with its calories, two laps and the thresholds the ride is
/// scored by.
fn watch_original() -> (crate::net::garmin::wire::ListedActivity, Vec<u8>) {
    use crate::fit::synthetic::{Lap, Thresholds};
    let mut ride = outdoor_ride();
    ride.thresholds = Some(Thresholds {
        ftp: Some(250),
        threshold_hr: Some(170),
        max_hr: Some(190),
        resting_hr: Some(50),
        ..Thresholds::default()
    });
    ride.laps = [(0, 15.0), (15, 15.0)]
        .into_iter()
        .map(|(start, elapsed_secs)| Lap {
            start,
            elapsed_secs,
            timer_secs: Some(elapsed_secs),
            distance: Some(elapsed_secs * 6.0),
            ..Lap::default()
        })
        .collect();
    let listed = serde_json::from_value(serde_json::json!({
        "activityId": WATCH_ID,
        "activityName": "Lake loop",
        "description": "Tailwind home",
        "startTimeLocal": "2026-03-14 09:00:00",
        "startTimeGMT": "2026-03-14 07:00:00",
        "activityType": {"typeKey": "cycling"},
        "duration": 28.0,
        "elapsedDuration": 30.0,
        "distance": 174.0
    }))
    .unwrap();
    (listed, ride.to_fit())
}

/// The same ride as the health store holds it, five seconds later: its route,
/// a lower power and a shorter distance, with no calories and no laps.
fn health_copy() -> HealthSession {
    let at = |i: i64| (START + 5 + i) * 1_000;
    HealthSession {
        record_id: "watch-copy".into(),
        kind: "BIKING".into(),
        start_unix: START + 5,
        end_unix: Some(START + 35),
        utc_offset_secs: Some(7_200),
        route: (0..30)
            .map(|i| HealthRoutePoint {
                time_ms: at(i),
                lat: 46.5 + i as f64 * 0.0001,
                lon: 7.25 + i as f64 * 0.00005,
                altitude: Some(500.0),
                ..HealthRoutePoint::default()
            })
            .collect(),
        heart_rate: (0..30)
            .map(|i| HealthReading {
                start_ms: at(i),
                end_ms: None,
                value: 110.0,
            })
            .collect(),
        power: (0..30)
            .map(|i| HealthReading {
                start_ms: at(i),
                end_ms: None,
                value: 150.0,
            })
            .collect(),
        distance: vec![HealthDistance {
            start_ms: at(0),
            end_ms: at(29),
            metres: 120.0,
        }],
        ..HealthSession::default()
    }
}

/// What the athlete reads of the one row a joined ride is stored as.
#[derive(Debug, PartialEq)]
struct Joined {
    rows: i64,
    name: Option<String>,
    description: Option<String>,
    device: Option<String>,
    distance: Option<f64>,
    calories: Option<f64>,
    laps: usize,
    /// The load, in hundredths.
    load: Option<i64>,
    label: SourceKind,
}

/// The one row the library holds.
fn only_row(engine: &PersistentEngine) -> String {
    engine
        .db
        .query_row("SELECT activity_id FROM activity_bodies", [], |r| r.get(0))
        .unwrap()
}

/// The format of the original a repair would rebuild the row's series from.
fn repaired_from(engine: &PersistentEngine) -> Option<String> {
    let row = only_row(engine);
    crate::net::import::repair::parts_from_original(&engine.db, &row)
        .unwrap()
        .then(|| crate::persistence::originals::original_format_of(&engine.db, &row).unwrap())
        .flatten()
}

fn joined(engine: &PersistentEngine) -> Joined {
    let row = only_row(engine);
    let body: serde_json::Value = serde_json::from_str(&body_raw(engine, &row)).unwrap();
    let text = |field: &str| body[field].as_str().map(str::to_owned);
    let laps = engine
        .get_interval_body(&row)
        .unwrap()
        .and_then(|raw| serde_json::from_str::<serde_json::Value>(&raw).ok())
        .and_then(|raw| raw["icu_intervals"].as_array().map(Vec::len))
        .unwrap_or(0);
    let load: Option<f64> = engine
        .db
        .query_row(
            "SELECT training_load FROM activity_metrics WHERE activity_id = ?1",
            [&row],
            |r| r.get(0),
        )
        .unwrap();
    let holders = crate::persistence::ride_sources::holders_of(&engine.db, &row).unwrap();
    Joined {
        rows: rows(engine),
        name: text("name"),
        description: text("description"),
        device: text("device_name"),
        distance: body["distance"].as_f64(),
        calories: body["calories"].as_f64(),
        laps,
        load: load.map(|l| (l * 100.0).round() as i64),
        label: crate::persistence::ride_sources::label_of(&holders),
    }
}

/// Scenario: a watch ride reaches the library twice, as its Garmin original
/// and as the health store's copy, in either order.
///
/// Expected behaviour: one row, read the same whichever came first: the
/// watch's name, notes, device, distance, calories, laps and load, named as
/// Garmin's, and the health copy is never what a repair rebuilds the series
/// from.
#[test]
fn a_health_copy_and_a_garmin_original_of_one_ride_read_the_same_in_either_order() {
    let (listed, fit) = watch_original();
    let arrive = |engine: &mut PersistentEngine, garmin_first: bool| {
        let garmin = |engine: &mut PersistentEngine| {
            crate::net::garmin::ingest::ingest_into(engine, &listed, &fit).unwrap();
        };
        let health = |engine: &mut PersistentEngine| {
            store_session(engine, SOURCE, &health_copy()).unwrap();
        };
        if garmin_first {
            garmin(engine);
            health(engine);
        } else {
            health(engine);
            garmin(engine);
        }
    };
    {
        let mut reads = Vec::new();
        for garmin_first in [true, false] {
            let mut engine = engine();
            arrive(&mut engine, garmin_first);
            let read = joined(&engine);
            assert_eq!(read.rows, 1, "Garmin first {garmin_first}");
            assert_eq!(read.name.as_deref(), Some("Lake loop"), "{read:?}");
            assert_eq!(
                read.description.as_deref(),
                Some("Tailwind home"),
                "{read:?}"
            );
            assert_eq!(read.calories, Some(11.0), "{read:?}");
            assert_eq!(read.distance, Some(174.0), "{read:?}");
            assert_eq!(read.laps, 2, "{read:?}");
            assert_eq!(read.load, None, "no load is worked out: {read:?}");
            assert_eq!(read.label, SourceKind::Garmin, "{read:?}");
            assert_ne!(
                repaired_from(&engine).as_deref(),
                Some("health"),
                "Garmin first {garmin_first}"
            );
            reads.push(read);
        }
        assert_eq!(reads[0], reads[1], "the order changed the ride");
    }
}

/// An hour of heart rate alone, as a strength or yoga session arrives.
fn heart_rate_only(record_id: &str, kind: &str, start_unix: i64) -> HealthSession {
    HealthSession {
        record_id: record_id.into(),
        kind: kind.into(),
        start_unix,
        end_unix: Some(start_unix + 3_600),
        heart_rate: (0..60)
            .map(|i| HealthReading {
                start_ms: (start_unix + i * 60) * 1_000,
                end_ms: None,
                value: 110.0,
            })
            .collect(),
        ..HealthSession::default()
    }
}

#[test]
fn a_session_with_heart_rate_only_counts_its_whole_duration_in_the_totals() {
    let mut engine = engine();
    let lift = heart_rate_only("lift", "strengthTraining", START);
    let stored = store_session(&mut engine, SOURCE, &lift).unwrap();
    let key = stored_key(stored);

    let moving: i64 = engine
        .db
        .query_row(
            "SELECT moving_time FROM activity_metrics WHERE activity_id = ?1",
            [&key],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(moving, 3_600);
    let totals = crate::persistence::fitness::derivations::pooled::try_period_stats(
        &engine.db,
        START - 1,
        START + 86_400,
    )
    .unwrap();
    assert_eq!(totals.total_duration, 3_600.0);
}

/// Scenario: a health platform's ride carries cadence readings, and the device
/// reported 0 for the second it spent coasting.
///
/// Expected behaviour: the stored average cadence is the mean of the readings
/// above zero, 90 here, not the 67.5 the zero pulls it down to.
#[test]
fn a_coasting_zero_is_not_averaged_into_the_stored_cadence() {
    let mut engine = engine();
    let mut ride = read_session("coast", false, false);
    ride.cadence = [90.0, 90.0, 0.0, 90.0]
        .into_iter()
        .enumerate()
        .map(|(i, value)| HealthCadenceReading {
            start_ms: (START + i as i64) * 1_000,
            end_ms: None,
            value,
            record_type: None,
        })
        .collect();
    let key = stored_key(store_session(&mut engine, SOURCE, &ride).unwrap());
    assert_eq!(body_average(&engine, &key, "average_cadence"), Some(90.0));
}

#[test]
fn a_session_with_a_route_it_cannot_measure_keeps_no_moving_time() {
    let mut engine = engine();
    let mut routed = read_session("walk", true, false);
    routed.power = Vec::new();
    routed.end_unix = Some(START + 3_600);
    let key = stored_key(store_session(&mut engine, SOURCE, &routed).unwrap());
    let moving: i64 = engine
        .db
        .query_row(
            "SELECT moving_time FROM activity_metrics WHERE activity_id = ?1",
            [&key],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(moving, 0);
}

/// The health copy of the watch ride read again with every series denser than
/// the file's.
fn denser_health_copy() -> HealthSession {
    let mut copy = health_copy();
    let at = |i: i64| (START + 5 + i) * 1_000;
    let readings = |value: f64| -> Vec<HealthReading> {
        (0..300)
            .map(|i| HealthReading {
                start_ms: at(i),
                end_ms: None,
                value,
            })
            .collect()
    };
    copy.heart_rate = readings(111.0);
    copy.power = readings(151.0);
    copy.speed = readings(5.0);
    copy.cadence = (0..300)
        .map(|i| HealthCadenceReading {
            start_ms: at(i),
            end_ms: None,
            value: 70.0,
            record_type: None,
        })
        .collect();
    copy.route = (0..300)
        .map(|i| HealthRoutePoint {
            time_ms: at(i),
            lat: 46.5 + i as f64 * 0.0001,
            lon: 7.25 + i as f64 * 0.00005,
            altitude: Some(500.0),
            ..HealthRoutePoint::default()
        })
        .collect();
    copy.distance = (0..300)
        .map(|i| HealthDistance {
            start_ms: at(i),
            end_ms: at(i),
            metres: i as f64 * 6.0,
        })
        .collect();
    copy
}

/// What a row's track, series stamps and original read as.
fn parts_read(
    engine: &PersistentEngine,
    row: &str,
) -> (usize, Vec<Option<String>>, Option<String>) {
    use crate::persistence::ride_parts::{Part, origin_of};
    let stamp = |part| {
        origin_of(&engine.db, row, part)
            .unwrap()
            .map(|o| format!("{o:?}"))
    };
    (
        engine.get_gps_track(row).map_or(0, |t| t.len()),
        vec![stamp(Part::Track), stamp(Part::Series), stamp(Part::Body)],
        crate::persistence::originals::original_format_of(&engine.db, row).unwrap(),
    )
}

/// Scenario: the health store's copy of a ride is stored, a device file of the
/// same ride joins its row and gives the track and series, and the store is
/// read again holding more of every series than the file.
///
/// Expected behaviour: the row's track, the stamps of what gave its parts and
/// its kept original stay the device file's.
#[test]
fn a_health_session_read_again_leaves_the_track_and_series_a_device_file_gave() {
    let (listed, fit) = watch_original();
    let mut engine = engine();
    store_session(&mut engine, SOURCE, &health_copy()).unwrap();
    crate::net::garmin::ingest::ingest_into(&mut engine, &listed, &fit).unwrap();
    let row = only_row(&engine);
    let before = parts_read(&engine, &row);
    assert_eq!(
        before.1[0].as_deref(),
        Some("Source(Garmin)"),
        "the file gave the track: {before:?}"
    );
    store_session(&mut engine, SOURCE, &denser_health_copy()).unwrap();
    assert_eq!(parts_read(&engine, &row), before);
    assert_eq!(rows(&engine), 1);
}

/// Scenario: a page of three sessions holds one whose start carries a fraction
/// of a second, which the engine's whole-second field refuses.
///
/// Expected behaviour: the two sessions that parse are parsed, and the page
/// keeps three answers in order, the refused one at its own place, so the
/// refusal cannot take the sessions beside it.
#[test]
fn a_session_that_does_not_parse_is_refused_at_its_place_in_the_page() {
    let good = |id: &str, start: i64| serde_json::to_string(&session(id, start)).unwrap();
    let fractional = r#"{"recordId":"b","kind":"BIKING","startUnix":1772352000.123}"#.to_string();
    let page = vec![good("a", START), fractional, good("c", START + 3_600)];

    let parsed = parse_page(&page);

    assert_eq!(parsed.len(), 3);
    assert_eq!(parsed[0].as_ref().unwrap().record_id, "a");
    assert!(
        parsed[1]
            .as_ref()
            .unwrap_err()
            .contains("the session did not parse"),
        "the middle session is refused by itself: {:?}",
        parsed[1]
    );
    assert_eq!(parsed[2].as_ref().unwrap().record_id, "c");
}

fn hr_json(app: &str, times: &[&str]) -> String {
    let readings: Vec<String> = times
        .iter()
        .enumerate()
        .map(|(i, t)| format!(r#"{{"start":"{t}","value":{}}}"#, 100 + i))
        .collect();
    format!(r#"{{"app":"{app}","heartRate":[{}]}}"#, readings.join(","))
}

fn parsed(writing_app: Option<&str>, apps: &[String]) -> HealthSession {
    let writer = writing_app.map_or(String::new(), |a| format!(r#""writingApp":"{a}","#));
    let json = format!(
        r#"{{"recordId":"r","kind":"BIKING","startUnix":0,{writer}"byApp":[{}]}}"#,
        apps.join(",")
    );
    parse_session(&json).expect("parses")
}

fn starts(session: &HealthSession) -> Vec<i64> {
    session.heart_rate.iter().map(|r| r.start_ms).collect()
}

#[test]
fn a_series_by_two_apps_keeps_the_app_that_wrote_most_in_time_order_at_the_right_milliseconds() {
    let few = hr_json("com.b.few", &["2026-01-01T00:00:05.250Z"]);
    let many = hr_json(
        "com.a.many",
        &[
            "2026-01-01T00:00:02.500Z",
            "2026-01-01T00:00:01Z",
            "2026-01-01T02:00:03+02:00",
        ],
    );
    let s = parsed(None, &[few, many]);
    let base = 1_767_225_600_000;
    assert_eq!(starts(&s), vec![base + 1_000, base + 2_500, base + 3_000]);
    assert!(s.by_app.is_empty());
}

#[test]
fn a_tie_between_apps_keeps_the_name_that_sorts_first() {
    let b = hr_json("com.b", &["2026-01-01T00:00:01Z"]);
    let a = hr_json("com.a", &["2026-01-01T00:00:02Z"]);
    assert_eq!(starts(&parsed(None, &[b, a])), vec![1_767_225_602_000]);
}

#[test]
fn the_workouts_own_app_wins_where_it_wrote_any_even_with_fewer() {
    let own = hr_json("com.own", &["2026-01-01T00:00:09Z"]);
    let big = hr_json("com.big", &["2026-01-01T00:00:01Z", "2026-01-01T00:00:02Z"]);
    let s = parsed(Some("com.own"), &[big.clone(), own.clone()]);
    assert_eq!(starts(&s), vec![1_767_225_609_000]);
    let none = parsed(Some("com.silent"), &[big, own]);
    assert_eq!(none.heart_rate.len(), 2);
}

#[test]
fn a_session_sent_with_milliseconds_still_parses_and_keeps_its_order() {
    let json = r#"{"recordId":"r","kind":"BIKING","startUnix":0,
        "heartRate":[{"startMs":9,"value":1},{"startMs":3,"endMs":4,"value":2}],
        "distance":[{"startMs":1,"endMs":2,"metres":5},{"start":"1970-01-01T00:00:00.003Z","end":"1970-01-01T00:00:00.004Z","metres":6}]}"#;
    let s = parse_session(json).expect("parses");
    assert_eq!(starts(&s), vec![9, 3]);
    assert_eq!(s.distance[1].start_ms, 3);
    assert_eq!(s.distance[1].end_ms, 4);
}
