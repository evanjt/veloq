use super::PersistentEngine;
use crate::ActivityMetrics;
use crate::net::types::ActivityCensusEntry;

fn census(version: &str) -> ActivityCensusEntry {
    ActivityCensusEntry {
        id: "a1".into(),
        start_date_local: Some("2025-01-15T12:00:00".into()),
        created: None,
        icu_sync_date: Some(version.into()),
        has_latlng: false,
        has_series: false,
    }
}

fn store(engine: &mut PersistentEngine, raw: &str) {
    engine
        .store_synced_activity_bodies(
            "athlete",
            &[("a1".into(), 1_736_940_000, raw.into())],
            &["a1".into()],
            vec![ActivityMetrics {
                activity_id: "a1".into(),
                date: 1_736_940_000,
                ..Default::default()
            }],
        )
        .expect("synced body");
}

#[test]
fn test_store_synced_activity_bodies_keeps_detail_for_unchanged_census() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    engine
        .record_activity_census("athlete", &[census("v1")])
        .expect("census");
    let detail = r#"{"id":"a1","icu_athlete_id":"athlete"}"#;
    store(&mut engine, detail);

    store(&mut engine, r#"{"id":"a1"}"#);

    assert_eq!(engine.get_activity_body("a1").as_deref(), Some(detail));
    let owed = engine
        .newest_activities_owing_bodies(1, "watts")
        .expect("owed bodies");
    assert_eq!(owed.len(), 1);
    assert!(!owed[0].detail);
}

#[test]
fn test_store_synced_activity_bodies_replaces_detail_for_changed_census() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    engine
        .record_activity_census("athlete", &[census("v1")])
        .expect("census");
    store(&mut engine, r#"{"id":"a1","icu_athlete_id":"athlete"}"#);
    engine
        .record_activity_census("athlete", &[census("v2")])
        .expect("changed census");
    let list = r#"{"id":"a1"}"#;

    store(&mut engine, list);

    assert_eq!(engine.get_activity_body("a1").as_deref(), Some(list));
    let owed = engine
        .newest_activities_owing_bodies(1, "watts")
        .expect("owed bodies");
    assert_eq!(owed.len(), 1);
    assert!(owed[0].detail);
}

fn figure_rows(engine: &PersistentEngine) -> Vec<super::history::HistoryRow> {
    super::pooled::changes_of(&engine.db, "a1").expect("changes")
}

/// Scenario: a sync serves a ride's moving time, then a different one under a
/// moved census version, then the same again, then a key that is no figure.
///
/// Expected behaviour: the first value writes no row, the change writes one
/// with both values and the source as cause, a repeat and a key outside the
/// figures write none.
#[test]
fn test_a_synced_figure_that_moves_keeps_its_old_value_and_cause() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    engine
        .record_activity_census("athlete", &[census("v1")])
        .expect("census");
    store(
        &mut engine,
        r#"{"id":"a1","moving_time":2520,"name":"Lap"}"#,
    );
    assert!(figure_rows(&engine).is_empty());
    engine
        .record_activity_census("athlete", &[census("v2")])
        .expect("changed census");

    store(
        &mut engine,
        r#"{"id":"a1","moving_time":2280,"name":"Lap"}"#,
    );

    let rows = figure_rows(&engine);
    assert_eq!(rows.len(), 1);
    let change = &rows[0].change;
    assert_eq!(change.event, "figure_changed");
    assert_eq!(change.field.as_deref(), Some("moving_time"));
    assert_eq!(change.before_value.as_deref(), Some("2520"));
    assert_eq!(change.after_value.as_deref(), Some("2280"));
    assert_eq!(change.details.as_ref().unwrap()["cause"], "source_sent");

    store(
        &mut engine,
        r#"{"id":"a1","moving_time":2280,"name":"Lap"}"#,
    );
    store(
        &mut engine,
        r#"{"id":"a1","moving_time":2280,"name":"Renamed"}"#,
    );
    assert_eq!(figure_rows(&engine).len(), 1);

    store(&mut engine, r#"{"id":"a1","name":"Renamed"}"#);
    let rows = figure_rows(&engine);
    assert_eq!(rows.len(), 2);
    assert_eq!(rows[0].change.before_value.as_deref(), Some("2280"));
    assert_eq!(rows[0].change.after_value, None);
    assert_eq!(
        rows[0].change.details.as_ref().unwrap()["cause"],
        "source_withdrew"
    );
}

/// Scenario: a measured figure of a stored body is measured again.
///
/// Expected behaviour: one row with the measured again cause, and none when
/// the figure lands unchanged.
#[test]
fn test_a_remeasured_figure_is_noted_with_its_cause() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    store(
        &mut engine,
        r#"{"id":"a1","moving_time":2520,"distance":10040.0}"#,
    );
    let measured = serde_json::json!({"moving_time": 2400, "distance": 10040.0});

    let stored = engine
        .rewrite_measured_figures(
            "a1",
            measured.as_object().unwrap(),
            &["moving_time"],
            &crate::persistence::job_runs::RunKey::mint(),
        )
        .expect("rewrite");

    assert!(stored);
    let rows = figure_rows(&engine);
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].change.field.as_deref(), Some("moving_time"));
    assert_eq!(rows[0].change.before_value.as_deref(), Some("2520"));
    assert_eq!(rows[0].change.after_value.as_deref(), Some("2400"));
    assert_eq!(
        rows[0].change.details.as_ref().unwrap()["cause"],
        "measured_again"
    );
}

/// Scenario: a distance moves by less than the app shows.
///
/// Expected behaviour: no row, whichever units the athlete reads.
#[test]
fn test_a_figure_that_moves_below_what_the_app_shows_writes_no_row() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    store(&mut engine, r#"{"id":"a1","distance":10040.0}"#);
    store(&mut engine, r#"{"id":"a1","distance":10049.0}"#);
    assert!(figure_rows(&engine).is_empty());
}

/// Scenario: a ride recorded here is uploaded, and the next sync stores the
/// server's body for it, which names the server's id, under the device key.
///
/// Expected behaviour: the feed page answers the device key for that body,
/// so a card navigates to the row that holds the ride.
#[test]
fn test_feed_page_answers_the_row_key_for_a_synced_upload() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    engine
        .upsert_activity_bodies(&[(
            "local-ride-1".into(),
            1_736_940_000,
            r#"{"id":"local-ride-1"}"#.into(),
        )])
        .expect("provisional body");
    assert!(engine.record_upload("local-ride-1", "i900").unwrap());
    crate::persistence::ride_sources::hold_stored_rides(&engine.db);
    engine
        .store_synced_activity_bodies(
            "athlete",
            &[(
                "local-ride-1".into(),
                1_736_940_000,
                r#"{"id":"i900","type":"Ride"}"#.into(),
            )],
            &["i900".into()],
            vec![ActivityMetrics {
                activity_id: "local-ride-1".into(),
                date: 1_736_940_000,
                ..Default::default()
            }],
        )
        .expect("synced body");

    let page = super::pooled::feed_card_page(
        &engine.db,
        &crate::FfiActivityBodiesQuery {
            filters: Default::default(),
            oldest_ts: None,
            newest_ts: None,
            needle: String::new(),
            sport_families: Vec::new(),
            offset: 0,
            limit: None,
            min_distance: None,
            max_distance: None,
            min_moving_time: None,
            max_moving_time: None,
            sort: None,
        },
    )
    .expect("page");

    let ids: Vec<&str> = page.cards.iter().map(|card| card.id.as_str()).collect();
    assert_eq!(ids, vec!["local-ride-1"]);
    assert_eq!(page.cards[0].sport_type.as_deref(), Some("Ride"));
    assert_eq!(page.cards[0].intervals_web_id.as_deref(), Some("i900"));
}

fn feed_ids(engine: &PersistentEngine, query: &crate::FfiActivityBodiesQuery) -> Vec<String> {
    super::pooled::feed_card_page(&engine.db, query)
        .expect("page")
        .cards
        .into_iter()
        .map(|card| card.id)
        .collect()
}

/// Scenario: a library holds rides that differ in load, device and whether
/// they were indoors, one of them with no load at all.
///
/// Expected behaviour: asking for a load at or above a bound, on one device,
/// indoors, answers exactly the rides that pass all three, newest first, with
/// a match count and family counts that agree with the page; the ride with no
/// load fails the bound.
#[test]
fn test_feed_page_narrows_by_figure_device_and_flag() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    let rows = [
        (
            "low",
            1_000,
            r#"{"id":"low","type":"Ride","icu_training_load":80,"device_name":"Edge 530","trainer":true}"#,
        ),
        (
            "mid",
            2_000,
            r#"{"id":"mid","type":"Ride","icu_training_load":120,"device_name":"Edge 530","trainer":true}"#,
        ),
        (
            "other-device",
            3_000,
            r#"{"id":"other-device","type":"Ride","icu_training_load":150,"device_name":"Watch 9","trainer":true}"#,
        ),
        (
            "outdoors",
            4_000,
            r#"{"id":"outdoors","type":"Ride","icu_training_load":160,"device_name":"Edge 530"}"#,
        ),
        (
            "no-load",
            5_000,
            r#"{"id":"no-load","type":"Ride","device_name":"Edge 530","trainer":true}"#,
        ),
        (
            "high",
            6_000,
            r#"{"id":"high","type":"Ride","icu_training_load":200,"device_name":"Edge 530","trainer":true}"#,
        ),
    ];
    for (id, date, raw) in rows {
        engine
            .upsert_activity_bodies(&[(id.into(), date, raw.into())])
            .expect("body");
    }
    let mut query = crate::FfiActivityBodiesQuery {
        oldest_ts: None,
        newest_ts: None,
        needle: String::new(),
        sport_families: Vec::new(),
        offset: 0,
        limit: None,
        min_distance: None,
        max_distance: None,
        min_moving_time: None,
        max_moving_time: None,
        sort: None,
        filters: crate::FfiFeedFilters {
            figures: vec![crate::FfiFeedFigureRange {
                figure: crate::FfiFeedFigure::Load,
                min: Some(100.0),
                max: None,
            }],
            devices: vec!["Edge 530".into()],
            flags: vec![crate::FfiFeedFlagFilter {
                flag: crate::FfiFeedFlag::Indoor,
                wanted: true,
            }],
            sports: Vec::new(),
            labels: Vec::new(),
            import_run: None,
        },
    };

    assert_eq!(feed_ids(&engine, &query), ["high", "mid"]);
    let page = super::pooled::feed_card_page(&engine.db, &query).expect("page");
    assert_eq!(page.matched_count, 2);
    assert_eq!(
        super::pooled::family_counts(&engine.db, &query).expect("counts"),
        vec![(crate::FfiSportFamily::Ride, 2)]
    );

    query.filters.flags[0].wanted = false;
    assert_eq!(feed_ids(&engine, &query), ["outdoors"]);
}

/// Scenario: a search word names a device, a tag or the description.
///
/// Expected behaviour: the text matches each of them as well as the name and
/// the sport.
#[test]
fn test_feed_text_matches_device_tags_and_description() {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    for (id, raw) in [
        (
            "by-device",
            r#"{"id":"by-device","type":"Ride","name":"A","device_name":"Zephyr 9"}"#,
        ),
        (
            "by-tag",
            r#"{"id":"by-tag","type":"Ride","name":"B","tags":["Zephyr"]}"#,
        ),
        (
            "by-note",
            r#"{"id":"by-note","type":"Ride","name":"C","description":"windy zephyr day"}"#,
        ),
        ("none", r#"{"id":"none","type":"Ride","name":"D"}"#),
    ] {
        engine
            .upsert_activity_bodies(&[(id.into(), 1_000, raw.into())])
            .expect("body");
    }
    let query = crate::FfiActivityBodiesQuery {
        oldest_ts: None,
        newest_ts: None,
        needle: "zephyr".into(),
        sport_families: Vec::new(),
        offset: 0,
        limit: None,
        min_distance: None,
        max_distance: None,
        min_moving_time: None,
        max_moving_time: None,
        sort: None,
        filters: Default::default(),
    };

    let mut ids = feed_ids(&engine, &query);
    ids.sort();
    assert_eq!(ids, ["by-device", "by-note", "by-tag"]);
}

fn label_query(
    labels: &[&str],
    flags: Vec<crate::FfiFeedFlagFilter>,
) -> crate::FfiActivityBodiesQuery {
    crate::FfiActivityBodiesQuery {
        oldest_ts: None,
        newest_ts: None,
        needle: String::new(),
        sport_families: Vec::new(),
        offset: 0,
        limit: None,
        min_distance: None,
        max_distance: None,
        min_moving_time: None,
        max_moving_time: None,
        sort: None,
        filters: crate::FfiFeedFilters {
            labels: labels.iter().map(|l| (*l).to_owned()).collect(),
            flags,
            ..Default::default()
        },
    }
}

/// Five stored rides: `g1` and `g2` carry "gravel", `r1` "race", `both` the
/// two, and `bare` none.
fn labelled_library() -> PersistentEngine {
    let mut engine = PersistentEngine::in_memory().expect("engine");
    let rows = [
        ("g1", 1_000, 10_000.0),
        ("g2", 2_000, 20_000.0),
        ("r1", 3_000, 30_000.0),
        ("both", 4_000, 40_000.0),
        ("bare", 5_000, 50_000.0),
    ];
    for (id, date, distance) in rows {
        let raw =
            format!(r#"{{"id":"{id}","type":"Ride","distance":{distance},"moving_time":3600}}"#);
        engine
            .upsert_activity_bodies_with_metrics(&[(id.into(), date, raw)])
            .expect("body");
    }
    let ids = |names: &[&str]| names.iter().map(|n| (*n).to_owned()).collect::<Vec<_>>();
    engine
        .set_activity_labels(&ids(&["g1", "g2", "both"]), &ids(&["gravel"]), &[])
        .expect("gravel");
    engine
        .set_activity_labels(&ids(&["r1", "both"]), &ids(&["Race"]), &[])
        .expect("race");
    engine
}

/// Scenario: five rides, two labelled "gravel", one "race", one both, one
/// neither.
///
/// Expected behaviour: a label filter keeps the rides carrying any listed
/// label, the flag filter keeps the unlabelled ones, and each page's count
/// matches its rows.
#[test]
fn test_feed_page_narrows_by_label_and_the_labelled_flag() {
    let engine = labelled_library();
    let count = |query: &crate::FfiActivityBodiesQuery| {
        let page = super::pooled::feed_card_page(&engine.db, query).expect("page");
        assert_eq!(page.matched_count as usize, page.cards.len());
        page.matched_count
    };
    assert_eq!(count(&label_query(&["gravel"], Vec::new())), 3);
    assert_eq!(count(&label_query(&["gravel", "race"], Vec::new())), 4);
    let unlabelled = vec![crate::FfiFeedFlagFilter {
        flag: crate::FfiFeedFlag::Labelled,
        wanted: false,
    }];
    let query = label_query(&[], unlabelled);
    assert_eq!(count(&query), 1);
    assert_eq!(feed_ids(&engine, &query), ["bare"]);
}

/// Scenario: the same five rides.
///
/// Expected behaviour: one totals group per label, an activity with two
/// labels counted under both, the unlabelled rides apart, and the match's
/// own total counting each activity once.
#[test]
fn test_feed_label_totals_group_a_match_by_label() {
    let engine = labelled_library();
    let query = label_query(&[], Vec::new());
    let answer = super::pooled::feed_label_totals(&engine.db, &query).expect("totals");
    assert_eq!(answer.total.count, 5);
    let labels: Vec<(&str, u32, f64)> = answer
        .labels
        .iter()
        .map(|group| {
            (
                group.label.as_str(),
                group.totals.count,
                group.totals.distance.sum,
            )
        })
        .collect();
    assert_eq!(labels, [("gravel", 3, 70_000.0), ("Race", 2, 70_000.0)]);
    assert_eq!(answer.unlabelled.count, 1);
    assert_eq!(answer.unlabelled.distance.sum, 50_000.0);
    let ids: Vec<String> = ["g1", "g2", "both"].map(String::from).to_vec();
    let gravel =
        super::pooled::feed_totals(&engine.db, super::pooled::TotalsOf::Ids(&ids)).expect("by ids");
    assert_eq!(answer.labels[0].totals, gravel);
}

/// Scenario: a sync run's page serves a changed moving time, and the same
/// change arrives in a page no run holds.
///
/// Expected behaviour: the row of the run's page carries the run's key, the
/// other carries none, and the key is not left held.
#[test]
fn test_a_synced_figure_change_carries_the_run_that_stored_it() {
    use crate::persistence::job_runs::{RunKey, held_run_key};
    let mut engine = PersistentEngine::in_memory().expect("engine");
    engine
        .record_activity_census("athlete", &[census("v1")])
        .expect("census");
    store(&mut engine, r#"{"id":"a1","moving_time":2520}"#);
    engine
        .record_activity_census("athlete", &[census("v2")])
        .expect("changed census");
    let key = RunKey::mint();
    engine
        .store_synced_activity_bodies_in_run(
            "athlete",
            &[(
                "a1".into(),
                1_736_940_000,
                r#"{"id":"a1","moving_time":2280}"#.into(),
            )],
            &["a1".into()],
            vec![ActivityMetrics {
                activity_id: "a1".into(),
                date: 1_736_940_000,
                ..Default::default()
            }],
            Some(&key),
        )
        .expect("run page");
    engine
        .record_activity_census("athlete", &[census("v3")])
        .expect("changed census");
    store(&mut engine, r#"{"id":"a1","moving_time":2000}"#);

    let rows = figure_rows(&engine);
    assert_eq!(rows.len(), 2);
    assert_eq!(rows[1].run_key.as_deref(), Some(key.as_str()));
    assert_eq!(rows[0].run_key, None);
    assert_eq!(held_run_key(&engine.db).unwrap(), None);
}
