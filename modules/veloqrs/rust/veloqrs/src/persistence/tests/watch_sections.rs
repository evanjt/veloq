//! Scenario: a library of running and riding sections, and watches that name what they hold.
//!
//! Expected behaviour: the watch is offered at most forty running sections, the most recently
//! and often run first, with no ride-only section and none the athlete left out. A watch is sent
//! only the sections it does not hold at their revision, and told to drop the ones it should not
//! hold. An empty library drops everything a watch names, and demo sends nothing. Every area the
//! athlete has run in keeps a share of the pick, and the area the phone is in, else the one the
//! latest activity began in, goes first. Sections go in
//! batches each under the link's limit, and with no answer from the watch only the first is owed.

use std::collections::HashMap;

use rusqlite::params;
use tracematch::GpsPoint;

use crate::persistence::PersistentEngine;
use crate::persistence::nearby_routes::{GUIDE_MAX_POINTS, GuideDirection, SectionGuide};
use crate::persistence::watch_sections::{
    AREA_SHARE, AREA_SHARES_MOST, BATCH_LIMIT_BYTES, FfiWatchSectionCounts, Placed,
    WATCH_SECTION_CAP, WatchChoice, WatchOwed, answer_held, apply_held_message, compose_batch,
    counts, next_batch, owed, owed_watches, pick_by_area, serialised_size, wanted,
};
use crate::persistence::watch_settings;

const NOW: i64 = 1_800_000_000;
const DAY: i64 = 86_400;
const RUN_SECTIONS: usize = 50;
const RIDE_SECTIONS: usize = 5;

/// The first place that lies in Sydney rather than in the Alps.
const ABROAD: usize = 1_000;

/// A straight line of 37 points running north, its start set apart by `place`: in the Alps below
/// [`ABROAD`], in Sydney from it.
fn line(place: usize) -> Vec<GpsPoint> {
    let (lat, lng, k) = if place >= ABROAD {
        (-33.87, 151.2, place - ABROAD)
    } else {
        (46.0, 7.0, place)
    };
    (0..=36)
        .map(|i| GpsPoint::new(lat + i as f64 * 0.0005, lng + k as f64 * 0.01))
        .collect()
}

fn length(line: &[GpsPoint]) -> f64 {
    line.windows(2)
        .map(|w| {
            crate::persistence::haversine_distance_meters(
                w[0].latitude,
                w[0].longitude,
                w[1].latitude,
                w[1].longitude,
            )
        })
        .sum()
}

fn add_section(engine: &PersistentEngine, id: &str, sport: &str, place: usize) {
    let line = line(place);
    engine
        .db
        .execute(
            "INSERT INTO sections (id, section_type, name, sport_type, polyline_blob,
                                   distance_meters, elevation_gain_m, visit_count,
                                   bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng)
             VALUES (?1, 'auto', ?1, ?2, ?3, ?4, 0.0, 0, ?5, ?6, ?7, ?7)",
            params![
                id,
                sport,
                crate::persistence::codec::serialize_track_points(&line),
                length(&line),
                line[0].latitude,
                line[line.len() - 1].latitude,
                line[0].longitude,
            ],
        )
        .expect("insert section");
}

/// One timed pass of a section: the section, where it lies, the activity, its sport, its date
/// and the seconds between each two of its points.
struct Pass {
    section: String,
    place: usize,
    activity: String,
    sport: &'static str,
    date: i64,
    seconds_a_point: u32,
}

impl Pass {
    fn times(&self) -> Vec<u32> {
        (0..line(self.place).len() as u32)
            .map(|i| i * self.seconds_a_point)
            .collect()
    }
}

/// Stores the passes in one batch, as a sync does.
fn add_passes(engine: &mut PersistentEngine, passes: &[Pass]) {
    engine
        .add_activities_batch(
            passes
                .iter()
                .map(|p| (p.activity.clone(), line(p.place), p.sport.to_string()))
                .collect(),
        )
        .expect("add activities");
    engine
        .set_activity_metrics(
            passes
                .iter()
                .map(|p| crate::ActivityMetrics {
                    activity_id: p.activity.clone(),
                    name: p.activity.clone(),
                    date: p.date,
                    distance: 10_000.0,
                    moving_time: 3_000,
                    elapsed_time: 3_000,
                    elevation_gain: 0.0,
                    avg_hr: None,
                    avg_power: None,
                    sport_type: p.sport.to_string(),
                    training_load: None,
                    ftp: None,
                    power_zone_times: None,
                    hr_zone_times: None,
                })
                .collect(),
        )
        .expect("metrics");
    let ids: Vec<String> = passes.iter().map(|p| p.activity.clone()).collect();
    let mut all_times = Vec::new();
    let mut offsets = Vec::new();
    for pass in passes {
        offsets.push(all_times.len() as u32);
        all_times.extend(pass.times());
    }
    engine.set_time_streams_flat(&ids, &all_times, &offsets);
    let tx = engine.db.unchecked_transaction().expect("begin");
    for pass in passes {
        let line = line(pass.place);
        tx.execute(
            "INSERT INTO section_activities (section_id, activity_id, start_index, end_index,
                                             distance_meters, lap_time, direction)
             VALUES (?1, ?2, 0, ?3, ?4, ?5, 'same')",
            params![
                pass.section,
                pass.activity,
                line.len() as i64,
                length(&line),
                f64::from(*pass.times().last().unwrap()),
            ],
        )
        .expect("insert pass");
    }
    tx.commit().expect("commit");
}

fn run_id(k: usize) -> String {
    format!("run-{k:02}")
}

/// Fifty running sections, the lower the number the more recently and the more often run, and
/// five riding ones ridden more recently and more often than any of them.
fn library() -> PersistentEngine {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    let mut passes = Vec::new();
    for k in 0..RUN_SECTIONS {
        let id = run_id(k);
        add_section(&engine, &id, "Run", k);
        for p in 0..1 + (RUN_SECTIONS - 1 - k) / 10 {
            passes.push(Pass {
                section: id.clone(),
                place: k,
                activity: format!("{id}-{p}"),
                sport: "Run",
                date: NOW - (k as i64 + 1) * DAY - p as i64 * 7 * DAY,
                seconds_a_point: 7 + p as u32,
            });
        }
    }
    for k in 0..RIDE_SECTIONS {
        let id = format!("ride-{k}");
        let place = RUN_SECTIONS + k;
        add_section(&engine, &id, "Ride", place);
        for p in 0..6 {
            passes.push(Pass {
                section: id.clone(),
                place,
                activity: format!("{id}-{p}"),
                sport: "Ride",
                date: NOW - DAY / 2 - p as i64 * DAY,
                seconds_a_point: 3,
            });
        }
    }
    add_passes(&mut engine, &passes);
    engine
}

fn no_choices() -> HashMap<String, WatchChoice> {
    HashMap::new()
}

fn ids(owed: &[crate::persistence::nearby_routes::SectionGuide]) -> Vec<String> {
    owed.iter().map(|g| g.id.clone()).collect()
}

/// The watch named as holding every section it should, at its revision.
fn hold_everything(engine: &PersistentEngine, watch: &str) -> WatchOwed {
    let all = wanted(&engine.db, &no_choices(), NOW, None);
    let held: Vec<(String, i64)> = all.iter().map(|g| (g.id.clone(), g.revision)).collect();
    answer_held(&engine.db, watch, &held, &no_choices(), NOW, None).expect("answer")
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn forty_running_sections_go_most_recently_and_often_run_first() {
    let engine = library();

    let picked = ids(&wanted(&engine.db, &no_choices(), NOW, None));

    let expected: Vec<String> = (0..WATCH_SECTION_CAP).map(run_id).collect();
    assert_eq!(picked, expected);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_watch_holding_every_section_is_owed_nothing_until_a_new_best() {
    let mut engine = library();

    let answer = hold_everything(&engine, "watch-a");
    assert_eq!(answer.wanted.len(), WATCH_SECTION_CAP);
    assert!(answer.send.is_empty(), "{:?}", ids(&answer.send));
    assert!(answer.drop.is_empty(), "{:?}", answer.drop);

    add_passes(
        &mut engine,
        &[Pass {
            section: "run-05".to_string(),
            place: 5,
            activity: "run-05-best".to_string(),
            sport: "Run",
            date: NOW - DAY / 4,
            seconds_a_point: 5,
        }],
    );
    let after = owed(&engine.db, "watch-a", &no_choices(), NOW, None).expect("owed");

    assert_eq!(ids(&after.send), vec!["run-05".to_string()]);
    assert!(after.drop.is_empty(), "{:?}", after.drop);
}

/// Scenario: two watches hold every section, then a new best is run, with the background check
/// chosen and then not.
///
/// Expected behaviour: the background sync is owed only the watches that hold the old best, a
/// watch it never sent to nor heard from is never listed, and nothing is owed unless the athlete
/// chose the background check.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_new_best_owes_the_background_sync_each_watch_holding_the_old_one() {
    let mut engine = library();
    engine
        .set_setting(
            crate::persistence::settings::settings_keys::EXPERIMENTAL,
            r#"{"features":{"garminBackgroundCheck":true}}"#,
        )
        .expect("the switch");
    hold_everything(&engine, "watch-a");
    hold_everything(&engine, "watch-b");
    assert!(owed_watches(&engine.db, NOW).expect("owed").is_empty());

    add_passes(
        &mut engine,
        &[Pass {
            section: "run-05".to_string(),
            place: 5,
            activity: "run-05-best".to_string(),
            sport: "Run",
            date: NOW - DAY / 4,
            seconds_a_point: 5,
        }],
    );
    assert_eq!(
        owed_watches(&engine.db, NOW).expect("owed"),
        vec!["watch-a".to_string(), "watch-b".to_string()]
    );

    hold_everything(&engine, "watch-a");
    assert_eq!(
        owed_watches(&engine.db, NOW).expect("owed"),
        vec!["watch-b".to_string()]
    );

    engine
        .set_setting(
            crate::persistence::settings::settings_keys::EXPERIMENTAL,
            "{}",
        )
        .expect("the switch");
    assert!(owed_watches(&engine.db, NOW).expect("owed").is_empty());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_watch_naming_nothing_is_owed_everything_and_a_second_watch_is_its_own() {
    let engine = library();
    hold_everything(&engine, "watch-a");

    let empty = answer_held(&engine.db, "watch-a", &[], &no_choices(), NOW, None).expect("answer");
    let second = owed(&engine.db, "watch-b", &no_choices(), NOW, None).expect("owed");

    assert_eq!(empty.send.len(), WATCH_SECTION_CAP);
    assert!(empty.drop.is_empty());
    assert_eq!(ids(&second.send), ids(&empty.send));
}

#[test]
fn an_empty_library_drops_every_section_a_watch_names() {
    let engine = PersistentEngine::in_memory().expect("engine");
    let held: Vec<(String, i64)> = ["lake", "hill", "bridge"]
        .iter()
        .map(|id| (id.to_string(), 7))
        .collect();

    let answer =
        answer_held(&engine.db, "watch-a", &held, &no_choices(), NOW, None).expect("answer");

    assert!(answer.send.is_empty());
    assert!(answer.wanted.is_empty());
    let mut dropped = answer.drop.clone();
    dropped.sort();
    assert_eq!(dropped, vec!["bridge", "hill", "lake"]);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_hidden_section_is_dropped_and_the_next_takes_its_place() {
    let engine = library();
    hold_everything(&engine, "watch-a");
    engine
        .db
        .execute("UPDATE sections SET disabled = 1 WHERE id = 'run-03'", [])
        .expect("hide");

    let answer = owed(&engine.db, "watch-a", &no_choices(), NOW, None).expect("owed");

    assert_eq!(answer.drop, vec!["run-03".to_string()]);
    assert_eq!(ids(&answer.send), vec![run_id(WATCH_SECTION_CAP)]);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_section_always_included_comes_first_and_one_left_out_never_goes() {
    let engine = library();
    let choices: HashMap<String, WatchChoice> = [
        (run_id(45), WatchChoice::Always),
        (run_id(0), WatchChoice::Never),
    ]
    .into_iter()
    .collect();

    let picked = ids(&wanted(&engine.db, &choices, NOW, None));

    let mut expected = vec![run_id(45)];
    expected.extend((1..WATCH_SECTION_CAP).map(run_id));
    assert_eq!(picked, expected);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn demo_sends_nothing_and_drops_what_the_watch_holds() {
    let engine = library();
    engine
        .db
        .execute(
            "INSERT INTO settings (key, value) VALUES ('__demo_library', '1')",
            [],
        )
        .expect("demo");

    let fresh = answer_held(&engine.db, "watch-a", &[], &no_choices(), NOW, None).expect("answer");
    let holding = answer_held(
        &engine.db,
        "watch-a",
        &[("lake".to_string(), 7)],
        &no_choices(),
        NOW,
        None,
    )
    .expect("answer");

    assert_eq!(fresh, WatchOwed::default());
    assert!(holding.send.is_empty());
    assert_eq!(holding.drop, vec!["lake".to_string()]);
}

fn held_of(engine: &PersistentEngine, watch: &str) -> Vec<(String, i64)> {
    let mut rows: Vec<(String, i64)> = engine
        .db
        .prepare(
            "SELECT section_id, held_revision FROM watch_sections
             WHERE watch_id = ?1 AND held_revision IS NOT NULL ORDER BY section_id",
        )
        .unwrap()
        .query_map([watch], |r| Ok((r.get(0)?, r.get(1)?)))
        .unwrap()
        .map(Result::unwrap)
        .collect();
    rows.sort();
    rows
}

#[test]
fn a_held_message_marks_both_named_sections_acknowledged_for_that_watch() {
    let engine = PersistentEngine::in_memory().expect("engine");
    let text = r#"{"k":"held","w":"7","s":[{"i":"sec-a","r":11},{"i":"sec-b","r":22}]}"#;

    apply_held_message(&engine.db, text, NOW).expect("applied");

    assert_eq!(
        held_of(&engine, "7"),
        vec![("sec-a".to_string(), 11), ("sec-b".to_string(), 22)]
    );
    assert!(held_of(&engine, "8").is_empty());
}

#[test]
fn a_held_message_again_replaces_what_the_watch_held_and_a_bad_one_changes_nothing() {
    let engine = PersistentEngine::in_memory().expect("engine");
    apply_held_message(
        &engine.db,
        r#"{"k":"held","w":"7","s":[{"i":"sec-a","r":11},{"i":"sec-b","r":22}]}"#,
        NOW,
    )
    .expect("first");
    apply_held_message(
        &engine.db,
        r#"{"k":"held","w":"7","s":[{"i":"sec-b","r":23}]}"#,
        NOW,
    )
    .expect("second");
    assert_eq!(held_of(&engine, "7"), vec![("sec-b".to_string(), 23)]);

    for bad in [
        "not json",
        r#"{"k":"plan","w":"7","s":[]}"#,
        r#"{"k":"held","s":[]}"#,
        r#"{"k":"held","w":"7"}"#,
        r#"{"k":"held","w":"7","s":[{"i":"x"}]}"#,
    ] {
        assert!(apply_held_message(&engine.db, bad, NOW).is_err(), "{bad}");
    }
    assert_eq!(held_of(&engine, "7"), vec![("sec-b".to_string(), 23)]);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_size_of_a_message_is_what_the_watch_library_serialises() {
    // Each figure was read from Garmin's companion library serialising the same value.
    let cases: [(serde_json::Value, usize); 13] = [
        (serde_json::json!(1), 13),
        (serde_json::json!("a"), 25),
        (serde_json::json!("abcd"), 28),
        (serde_json::json!("\u{e9}"), 26),
        (serde_json::json!([1, 2]), 23),
        (serde_json::json!(["a", "a"]), 35),
        (serde_json::json!(["a", "b"]), 39),
        (serde_json::json!(5_000_000_000_i64), 17),
        (serde_json::json!({"k": "k"}), 35),
        (serde_json::json!({"a": {"b": 1}}), 49),
        (serde_json::json!(0.123), 13),
        (serde_json::json!(612.3), 17),
        (serde_json::json!([612.3, 598.1]), 31),
    ];
    for (value, bytes) in cases {
        assert_eq!(serialised_size(&value), bytes, "{value}");
    }
    assert_eq!(serialised_size(&serde_json::json!(1.5)), 13);
    assert_eq!(serialised_size(&serde_json::json!(true)), 10);
}

/// A section of the most points the guide carries, run both ways, with a name far past what the
/// watch shows and an id longer than the library makes.
fn widest_guide(k: usize) -> SectionGuide {
    let points: Vec<[f64; 2]> = (0..GUIDE_MAX_POINTS)
        .map(|i| [i as f64 * 31.7 - 1234.5, (i as f64 * 0.37).sin() * 987.6])
        .collect();
    let clock = |best: f64| -> Vec<f64> {
        (0..GUIDE_MAX_POINTS)
            .map(|i| best * i as f64 / (GUIDE_MAX_POINTS - 1) as f64 + 0.37)
            .collect()
    };
    SectionGuide {
        id: format!("s_1800000000123__{k:06}_long_tail_x"),
        revision: 2_000_000_000 + k as i64,
        name: format!("{k} {}", "Très longue montée du col ".repeat(8)),
        length_meters: 2_017.3,
        origin: [-33.856_789_1, 151.215_432_1],
        points,
        headings: [0.123_456, -0.992_345, 0.707_107, 0.707_106],
        directions: vec![
            GuideDirection {
                reverse: false,
                seconds: clock(612.3),
                best_seconds: 612.34,
                last_seconds: 655.55,
            },
            GuideDirection {
                reverse: true,
                seconds: clock(598.1),
                best_seconds: 598.14,
                last_seconds: 701.25,
            },
        ],
        within_tolerance: false,
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn forty_of_the_widest_sections_go_in_batches_each_under_the_limit_in_order() {
    let guides: Vec<SectionGuide> = (0..WATCH_SECTION_CAP).map(widest_guide).collect();
    let wanted: Vec<(String, i64)> = guides.iter().map(|g| (g.id.clone(), g.revision)).collect();

    let mut sent = Vec::new();
    let mut place = 0;
    while sent.len() < guides.len() {
        let (batch, taken) = compose_batch(7, place, &wanted, &guides[sent.len()..]);
        let bytes = serialised_size(&batch);
        assert!(bytes < BATCH_LIMIT_BYTES, "batch {place} is {bytes} bytes");
        assert!(taken >= 1, "batch {place} carries no section");
        assert_eq!(batch["n"], 7);
        assert_eq!(batch["i"], place);
        let list = batch["w"]
            .as_array()
            .expect("every batch names what is wanted");
        assert_eq!(list.len(), 2 * WATCH_SECTION_CAP);
        for section in batch["s"].as_array().expect("sections") {
            let name = section["name"].as_str().expect("name");
            assert!(name.chars().count() <= 32, "{name}");
            sent.push(section["id"].as_str().expect("id").to_string());
        }
        place += 1;
    }

    let expected: Vec<String> = guides.iter().map(|g| g.id.clone()).collect();
    assert_eq!(sent, expected);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_section_goes_as_the_watch_follower_reads_it() {
    let guide = widest_guide(3);

    let section = crate::persistence::watch_sections::wire_section(&guide);

    assert_eq!(section["at"], serde_json::json!([-33_856_789, 151_215_432]));
    let points = section["p"].as_array().expect("points");
    assert_eq!(points.len(), 2 * GUIDE_MAX_POINTS);
    assert_eq!(points[0], -1235);
    let directions = section["d"].as_array().expect("directions");
    assert_eq!(directions.len(), 2);
    let back = directions[1].as_array().expect("reverse");
    assert_eq!(back.len(), 3 + GUIDE_MAX_POINTS);
    assert_eq!(
        &back[..3],
        &[
            serde_json::json!(1.0),
            serde_json::json!(598.1),
            serde_json::json!(701.3)
        ]
    );
}

fn batch_ids(batch: &serde_json::Value) -> Vec<String> {
    batch["s"]
        .as_array()
        .expect("sections")
        .iter()
        .map(|s| s["id"].as_str().expect("id").to_string())
        .collect()
}

fn named(batch: &serde_json::Value) -> Vec<(String, i64)> {
    batch["s"]
        .as_array()
        .expect("sections")
        .iter()
        .map(|s| {
            (
                s["id"].as_str().expect("id").to_string(),
                s["r"].as_i64().expect("revision"),
            )
        })
        .collect()
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn with_no_answer_only_the_first_batch_is_owed_and_it_reads_sent_not_confirmed() {
    let engine = library();

    let first = next_batch(&engine.db, "watch-a", &no_choices(), NOW, None, 1, 0)
        .expect("batch")
        .expect("owed");
    let again = next_batch(&engine.db, "watch-a", &no_choices(), NOW, None, 1, 1)
        .expect("batch")
        .expect("owed");

    assert!(!batch_ids(&first).is_empty());
    assert_eq!(batch_ids(&again), batch_ids(&first));
    assert_eq!(batch_ids(&first)[0], run_id(0));
    let sent = batch_ids(&first).len() as u32;
    assert_eq!(
        counts(&engine.db, "watch-a", &no_choices(), NOW, None).expect("counts"),
        FfiWatchSectionCounts {
            wanted: WATCH_SECTION_CAP as u32,
            confirmed: 0,
            unconfirmed: sent,
        }
    );

    answer_held(
        &engine.db,
        "watch-a",
        &named(&first),
        &no_choices(),
        NOW,
        None,
    )
    .expect("answer");
    let second = next_batch(&engine.db, "watch-a", &no_choices(), NOW, None, 1, 1)
        .expect("batch")
        .expect("owed");

    assert!(
        batch_ids(&second)
            .iter()
            .all(|id| !batch_ids(&first).contains(id))
    );
    assert_eq!(
        counts(&engine.db, "watch-a", &no_choices(), NOW, None)
            .expect("counts")
            .confirmed,
        sent
    );
}

#[test]
fn a_watch_holding_only_what_it_should_not_is_sent_a_batch_that_drops_it_all() {
    let engine = PersistentEngine::in_memory().expect("engine");
    answer_held(
        &engine.db,
        "watch-a",
        &[("lake".to_string(), 7)],
        &no_choices(),
        NOW,
        None,
    )
    .expect("answer");

    let batch = next_batch(&engine.db, "watch-a", &no_choices(), NOW, None, 2, 0)
        .expect("batch")
        .expect("a drop is owed");
    answer_held(&engine.db, "watch-a", &[], &no_choices(), NOW, None).expect("answer");

    assert_eq!(batch["w"], serde_json::json!([]));
    assert_eq!(batch["s"], serde_json::json!([]));
    assert_eq!(
        next_batch(&engine.db, "watch-a", &no_choices(), NOW, None, 2, 1).expect("batch"),
        None
    );
}

const HOME_SECTIONS: usize = 60;
const SYDNEY_SECTIONS: usize = 12;

fn sydney_id(k: usize) -> String {
    format!("syd-{k:02}")
}

/// Sixty sections at home, each run this month, and twelve in Sydney last run fourteen months
/// ago, each run once.
fn home_and_abroad() -> PersistentEngine {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    let mut passes = Vec::new();
    for k in 0..HOME_SECTIONS {
        let id = run_id(k);
        add_section(&engine, &id, "Run", k);
        for p in 0..2 {
            passes.push(Pass {
                section: id.clone(),
                place: k,
                activity: format!("{id}-{p}"),
                sport: "Run",
                date: NOW - (k as i64 % 25 + 1) * DAY - p as i64 * DAY / 2,
                seconds_a_point: 7,
            });
        }
    }
    for k in 0..SYDNEY_SECTIONS {
        let id = sydney_id(k);
        let place = ABROAD + k;
        add_section(&engine, &id, "Run", place);
        passes.push(Pass {
            section: id.clone(),
            place,
            activity: format!("{id}-0"),
            sport: "Run",
            date: NOW - 425 * DAY - k as i64 * DAY,
            seconds_a_point: 7,
        });
    }
    add_passes(&mut engine, &passes);
    engine
}

/// Adds one run that started `place`'s line and crossed no section, on `date`.
fn add_run_off_every_section(
    engine: &mut PersistentEngine,
    id: &str,
    sport: &str,
    place: usize,
    date: i64,
) {
    engine
        .add_activities_batch(vec![(id.to_string(), line(place), sport.to_string())])
        .expect("add activity");
    engine
        .set_activity_metrics(vec![crate::ActivityMetrics {
            activity_id: id.to_string(),
            name: id.to_string(),
            date,
            distance: 10_000.0,
            moving_time: 3_000,
            elapsed_time: 3_000,
            elevation_gain: 0.0,
            avg_hr: None,
            avg_power: None,
            sport_type: sport.to_string(),
            training_load: None,
            ftp: None,
            power_zone_times: None,
            hr_zone_times: None,
        }])
        .expect("metrics");
}

const SYDNEY: (f64, f64) = (-33.86, 151.21);
const TOKYO: (f64, f64) = (35.68, 139.69);

fn sydney_ids(n: usize) -> Vec<String> {
    (0..n).map(sydney_id).collect()
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn sections_run_abroad_long_ago_keep_a_share_beside_a_busier_home() {
    let engine = home_and_abroad();

    let picked = ids(&wanted(&engine.db, &no_choices(), NOW, None));

    assert_eq!(picked.len(), WATCH_SECTION_CAP);
    let abroad: Vec<String> = picked
        .iter()
        .filter(|id| id.starts_with("syd-"))
        .cloned()
        .collect();
    assert_eq!(abroad, sydney_ids(AREA_SHARE));
    let home = WATCH_SECTION_CAP - AREA_SHARE;
    assert!(
        picked[..home].iter().all(|id| id.starts_with("run-")),
        "{picked:?}"
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_area_sent_first_is_where_the_phone_is_else_where_the_latest_activity_began() {
    struct Case {
        case: &'static str,
        here: Option<(f64, f64)>,
        /// The latest activity's sport and place, after every section's runs.
        latest: Option<(&'static str, usize)>,
        /// How many Sydney sections go first.
        first: usize,
    }
    let cases = [
        Case {
            case: "the phone in Sydney",
            here: Some(SYDNEY),
            latest: None,
            first: SYDNEY_SECTIONS,
        },
        Case {
            case: "the phone where nothing was run, home last",
            here: Some(TOKYO),
            latest: None,
            first: 0,
        },
        Case {
            case: "no position, a run in Sydney last",
            here: None,
            latest: Some(("Run", ABROAD + 40)),
            first: SYDNEY_SECTIONS,
        },
        Case {
            case: "no position, a ride in Sydney last",
            here: None,
            latest: Some(("Ride", ABROAD + 40)),
            first: SYDNEY_SECTIONS,
        },
        Case {
            case: "no position, a virtual run in Sydney last",
            here: None,
            latest: Some(("VirtualRun", ABROAD + 40)),
            first: 0,
        },
    ];
    for Case {
        case,
        here,
        latest,
        first,
    } in cases
    {
        let mut engine = home_and_abroad();
        if let Some((sport, place)) = latest {
            add_run_off_every_section(&mut engine, "latest", sport, place, NOW - DAY / 4);
        }

        let picked = ids(&wanted(&engine.db, &no_choices(), NOW, here));

        assert_eq!(picked.len(), WATCH_SECTION_CAP, "{case}");
        assert_eq!(picked[..first], sydney_ids(first)[..], "{case}: {picked:?}");
        let held = picked.iter().filter(|id| id.starts_with("syd-")).count();
        assert_eq!(held, first.max(AREA_SHARE), "{case}: {picked:?}");
    }
}

#[test]
fn each_later_area_keeps_its_share_up_to_half_the_cap_and_the_first_keeps_its_own() {
    // Eight areas of ten sections, ranked area by area, the first area first.
    let ranked: Vec<Placed> = (0..80)
        .map(|k| Placed {
            id: format!("a{}-{}", k / 10, k % 10),
            area: Some(k / 10),
            always: false,
        })
        .collect();
    let areas: Vec<usize> = (0..8).collect();

    // The best of the second area has no clock to follow, so its next takes its place.
    let picked = pick_by_area(&ranked, &areas, WATCH_SECTION_CAP, |id| {
        (id != "a1-0").then(|| id.to_string())
    });

    let held = |area: usize| {
        picked
            .iter()
            .filter(|id| id.starts_with(&format!("a{area}-")))
            .count()
    };
    assert_eq!(picked.len(), WATCH_SECTION_CAP);
    assert_eq!(held(0), 10, "the first area keeps every one of its own");
    for area in 1..=AREA_SHARES_MOST / AREA_SHARE {
        assert!(held(area) >= AREA_SHARE, "area {area}: {picked:?}");
    }
    assert_eq!(
        held(6) + held(7),
        0,
        "the shares stop at half the cap: {picked:?}"
    );
    assert!(!picked.contains(&"a1-0".to_string()));
    assert!(
        picked[..10].iter().all(|id| id.starts_with("a0-")),
        "{picked:?}"
    );
}

#[test]
fn stored_choices_steer_the_pick_and_clearing_one_returns_the_section_to_the_ranking() {
    use crate::persistence::watch_sections::{load_choices, set_choice};
    let engine = library();
    set_choice(&engine.db, &run_id(45), Some(WatchChoice::Always)).expect("always");
    set_choice(&engine.db, &run_id(0), Some(WatchChoice::Never)).expect("never");
    set_choice(&engine.db, &run_id(0), Some(WatchChoice::Never)).expect("again is one row");

    let stored = load_choices(&engine.db).expect("load");
    let picked = ids(&wanted(&engine.db, &stored, NOW, None));
    assert_eq!(picked.first(), Some(&run_id(45)));
    assert!(!picked.contains(&run_id(0)));

    set_choice(&engine.db, &run_id(0), None).expect("clear");
    set_choice(&engine.db, &run_id(45), None).expect("clear");
    let cleared = load_choices(&engine.db).expect("load");
    assert!(cleared.is_empty());
    assert_eq!(
        ids(&wanted(&engine.db, &cleared, NOW, None)),
        ids(&wanted(&engine.db, &no_choices(), NOW, None))
    );
}

/// Fifty running sections and twenty riding ones, `run-00` also ridden, each pass a day apart.
fn runs_and_rides(rides: usize) -> PersistentEngine {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    let mut passes = Vec::new();
    for k in 0..RUN_SECTIONS {
        let id = run_id(k);
        add_section(&engine, &id, "Run", k);
        passes.push(Pass {
            section: id.clone(),
            place: k,
            activity: format!("{id}-0"),
            sport: "Run",
            date: NOW - (k as i64 + 1) * DAY,
            seconds_a_point: 7,
        });
    }
    for k in 0..rides {
        let id = format!("ride-{k:02}");
        add_section(&engine, &id, "Ride", RUN_SECTIONS + k);
        passes.push(Pass {
            section: id.clone(),
            place: RUN_SECTIONS + k,
            activity: format!("{id}-0"),
            sport: "Ride",
            date: NOW - (k as i64 + 1) * DAY,
            seconds_a_point: 3,
        });
    }
    if rides > 0 {
        passes.push(Pass {
            section: run_id(0),
            place: 0,
            activity: "both-ride".to_string(),
            sport: "Ride",
            date: NOW - DAY,
            seconds_a_point: 3,
        });
    }
    add_passes(&mut engine, &passes);
    engine
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn rides_are_held_beside_runs_each_family_on_its_own_and_no_ride_changes_nothing() {
    let engine = runs_and_rides(20);

    let picked = wanted(&engine.db, &no_choices(), NOW, None);

    assert_eq!(picked.len(), WATCH_SECTION_CAP);
    let rides: Vec<&SectionGuide> = picked.iter().filter(|g| g.id.starts_with("ride:")).collect();
    let runs: Vec<&SectionGuide> = picked.iter().filter(|g| !g.id.starts_with("ride:")).collect();
    assert!(!rides.is_empty() && !runs.is_empty());
    let ride_ids: Vec<&str> = rides.iter().map(|g| g.id.as_str()).collect();
    assert_eq!(ride_ids[0], "ride:ride-00");
    assert!(ride_ids.contains(&"ride:run-00"));
    let run_ids: Vec<&str> = runs.iter().map(|g| g.id.as_str()).collect();
    assert_eq!(run_ids[0], "run-00");
    let both = |id: &str| picked.iter().find(|g| g.id == id).expect("guide").directions[0].best_seconds;
    assert!(both("ride:run-00") < both("run-00"));

    let none = runs_and_rides(0);
    let today: Vec<String> = ids(&wanted(&none.db, &no_choices(), NOW, None));
    let expected: Vec<String> = (0..WATCH_SECTION_CAP).map(run_id).collect();
    assert_eq!(today, expected);
}

fn watch_message(sections: serde_json::Value, settings: serde_json::Value) -> String {
    serde_json::json!({ "k": "held", "w": "watch-a", "s": sections, "c": settings }).to_string()
}

#[test]
fn a_changed_watch_setting_is_owed_in_the_first_batch_until_the_watch_confirms_it() {
    let engine = PersistentEngine::in_memory().expect("engine");
    watch_settings::set(&engine.db, "buzz_finish", false).expect("set");

    let first = next_batch(&engine.db, "watch-a", &no_choices(), NOW, None, 1, 0)
        .expect("batch")
        .expect("a setting is owed");
    let first_again = next_batch(&engine.db, "watch-a", &no_choices(), NOW, None, 2, 0)
        .expect("batch")
        .expect("still owed without an answer");

    assert_eq!(first["o"]["buzz_finish"], 0);
    assert_eq!(first["o"]["show_sections"], 1);
    assert_eq!(first_again["o"], first["o"]);
    assert_eq!(
        next_batch(&engine.db, "watch-a", &no_choices(), NOW, None, 1, 1).expect("batch"),
        None,
        "only a sync's first batch carries settings"
    );
    let waiting = watch_settings::read(&engine.db, "watch-a").expect("read");
    assert!(
        waiting.iter().all(|s| !s.confirmed),
        "a send is not a confirmation"
    );

    apply_held_message(
        &engine.db,
        &watch_message(
            serde_json::json!([]),
            serde_json::json!({"show_sections": 1, "buzz_finish": 0, "buzz_rest": 1}),
        ),
        NOW,
    )
    .expect("answer");

    let read = watch_settings::read(&engine.db, "watch-a").expect("read");
    assert!(read.iter().all(|s| s.confirmed));
    assert_eq!(
        read.iter().find(|s| s.key == "buzz_finish").map(|s| s.on),
        Some(false)
    );
    assert_eq!(
        next_batch(&engine.db, "watch-a", &no_choices(), NOW, None, 2, 0).expect("batch"),
        None
    );
}

#[test]
fn a_setting_changed_again_is_owed_again_and_each_watch_confirms_for_itself() {
    let engine = PersistentEngine::in_memory().expect("engine");
    let all_on = serde_json::json!({"show_sections": 1, "buzz_finish": 1, "buzz_rest": 1});
    apply_held_message(
        &engine.db,
        &watch_message(serde_json::json!([]), all_on),
        NOW,
    )
    .expect("answer");
    assert!(
        watch_settings::read(&engine.db, "watch-a")
            .expect("read")
            .iter()
            .all(|s| s.confirmed),
        "the watch holds what a fresh library says"
    );

    watch_settings::set(&engine.db, "buzz_rest", false).expect("set");

    let a = watch_settings::read(&engine.db, "watch-a").expect("read");
    let b = watch_settings::read(&engine.db, "watch-b").expect("read");
    assert_eq!(
        a.iter()
            .filter(|s| !s.confirmed)
            .map(|s| s.key.as_str())
            .collect::<Vec<_>>(),
        vec!["buzz_rest"]
    );
    assert!(
        b.iter().all(|s| !s.confirmed),
        "a second watch has confirmed nothing"
    );
    let batch = next_batch(&engine.db, "watch-a", &no_choices(), NOW, None, 3, 0)
        .expect("batch")
        .expect("owed");
    assert_eq!(batch["o"], serde_json::json!({"buzz_rest": 0}));
}

#[test]
fn a_watch_setting_is_refused_for_a_key_the_watch_does_not_read() {
    let engine = PersistentEngine::in_memory().expect("engine");
    assert!(watch_settings::set(&engine.db, "volume", true).is_err());
}
