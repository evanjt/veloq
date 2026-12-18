//! Scenario: a library that worked its ride figures, wellness series and
//! curves out on the phone meets an intervals.icu account, and the first sync
//! links some of its Garmin rides to intervals.icu's copies.
//!
//! Expected behaviour: a ride intervals.icu serves shows intervals.icu's
//! numbers; a ride it does not serve shows none until it does; no wellness day,
//! eFTP entry or curve marked as Veloq's remains; what intervals.icu served is
//! never touched; a library with no intervals.icu is left as it is.

use crate::fit::synthetic::{Activity, Sample, SessionTotals, Thresholds, outdoor_ride};
use crate::net::garmin::ingest::ingest_into;
use crate::net::garmin::wire::ListedActivity;
use crate::persistence::PersistentEngine;
use crate::persistence::origin::garmin_source_key;
use serde_json::{Value, json};
use tempfile::TempDir;

const DAY: i64 = 86_400;
const RIDES: [i64; 3] = [24_686_966_001, 24_686_966_002, 24_686_966_003];

fn engine() -> (TempDir, PersistentEngine) {
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("routes.db");
    let engine = PersistentEngine::new(path.to_str().unwrap()).unwrap();
    (dir, engine)
}

fn listed(id: i64) -> ListedActivity {
    serde_json::from_value(json!({
        "activityId": id,
        "activityName": "Long ride",
        "startTimeLocal": "2026-03-14 09:00:00",
        "startTimeGMT": "2026-03-14 07:00:00",
        "activityType": {"typeKey": "cycling"},
        "duration": 3600.0,
        "elapsedDuration": 3600.0,
        "distance": 1.0
    }))
    .unwrap()
}

/// An hour at the athlete's threshold power, `days` after the base ride.
fn hour_at_ftp(days: i64) -> Activity {
    let mut ride = outdoor_ride();
    ride.start_unix += days * DAY;
    ride.samples = (0..3600)
        .map(|at| Sample {
            at,
            position: Some((46.5 + f64::from(at) * 0.00001, 7.25)),
            power: Some(250),
            heart_rate: Some(150),
            ..Sample::default()
        })
        .collect();
    ride.totals = SessionTotals {
        elapsed_secs: Some(3600.0),
        timer_secs: Some(3600.0),
        ..SessionTotals::default()
    };
    ride.thresholds = Some(Thresholds {
        ftp: Some(250),
        threshold_hr: Some(170),
        max_hr: Some(190),
        resting_hr: Some(50),
        ..Thresholds::default()
    });
    ride
}

/// A library of three Garmin rides on three days, each scored by Veloq.
fn garmin_only_library() -> (TempDir, PersistentEngine) {
    let (dir, mut engine) = engine();
    for (day, id) in RIDES.iter().enumerate() {
        ingest_into(
            &mut engine,
            false,
            &listed(*id),
            &hour_at_ftp(day as i64).to_fit(),
        )
        .expect("stored");
    }
    (dir, engine)
}

fn start_of(engine: &PersistentEngine, id: i64) -> String {
    let body: Value =
        serde_json::from_str(&engine.get_activity_body(&garmin_source_key(id)).unwrap()).unwrap();
    body["start_date_local"].as_str().unwrap().to_owned()
}

/// What intervals.icu serves for a ride it imported from Garmin.
fn served(engine: &PersistentEngine, upstream: &str, garmin_id: i64) -> String {
    json!({
        "id": upstream,
        "start_date_local": start_of(engine, garmin_id),
        "type": "Ride",
        "name": "Long ride",
        "moving_time": 3600,
        "elapsed_time": 3600,
        "distance": 40_000.0,
        "icu_training_load": 61.0,
        "icu_ftp": 240,
        "source": "GARMIN_CONNECT",
        "external_id": garmin_id.to_string(),
    })
    .to_string()
}

fn sync_page(engine: &mut PersistentEngine, page: &[(String, String)]) {
    engine
        .db
        .execute(
            "INSERT OR IGNORE INTO library_sources (kind, enabled, added_at)
             VALUES ('intervals', 1, 0)",
            [],
        )
        .unwrap();
    let rows: Vec<(String, i64, String)> = page
        .iter()
        .map(|(id, raw)| {
            let record: crate::net::intervals::wire::ActivityRecord =
                serde_json::from_str(raw).unwrap();
            let date =
                crate::net::sync::start_date_to_timestamp(record.start_date_local.as_deref())
                    .unwrap();
            (id.clone(), date, raw.clone())
        })
        .collect();
    let ids: Vec<String> = page.iter().map(|(id, _)| id.clone()).collect();
    let metrics = rows
        .iter()
        .map(|(id, date, raw)| crate::net::intervals::metrics_from_body(raw, *date, id).unwrap())
        .collect();
    engine
        .store_synced_activity_bodies("athlete", &rows, &ids, metrics)
        .expect("page stores");
    crate::persistence::ride_sources::hold_stored_rides(&engine.db);
}

struct Figures {
    load: Option<f64>,
    mark: Option<String>,
    power_z4: f64,
}

fn figures(engine: &PersistentEngine, key: &str) -> Figures {
    engine
        .db
        .query_row(
            "SELECT training_load,
                    (SELECT origin FROM ride_parts p
                     WHERE p.activity_id = m.activity_id AND p.part = 'figures'),
                    power_z4
             FROM activity_metrics m WHERE activity_id = ?",
            [key],
            |r| {
                Ok(Figures {
                    load: r.get(0)?,
                    mark: r.get(1)?,
                    power_z4: r.get(2)?,
                })
            },
        )
        .unwrap()
}

fn body_of(engine: &PersistentEngine, key: &str) -> Value {
    serde_json::from_str(&engine.get_activity_body(key).expect("a body")).unwrap()
}

fn count(engine: &PersistentEngine, sql: &str) -> i64 {
    engine.db.query_row(sql, [], |r| r.get(0)).unwrap()
}

fn origin(engine: &PersistentEngine, key: &str, part: &str) -> Option<String> {
    use rusqlite::OptionalExtension;
    engine
        .db
        .query_row(
            "SELECT origin FROM ride_parts WHERE activity_id = ?1 AND part = ?2",
            [key, part],
            |r| r.get(0),
        )
        .optional()
        .unwrap()
}

/// Scenario: intervals.icu holds a ride it imported from Garmin, and the
/// athlete's own key then fills it from Garmin's original.
///
/// Expected behaviour: the track and the series are Garmin's, the body is
/// known as one intervals.icu served, and a later sync that writes the same
/// body again moves neither.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_ride_filled_from_its_original_names_the_source_of_each_part() {
    let (_dir, mut engine) = engine();
    let copy = json!({
        "id": "i501",
        "start_date_local": "2026-03-14T09:00:00",
        "type": "Ride",
        "name": "Long ride",
        "moving_time": 3600,
        "elapsed_time": 3600,
        "distance": 40_000.0,
        "icu_training_load": 61.0,
        "source": "GARMIN_CONNECT",
        "external_id": RIDES[0].to_string(),
    })
    .to_string();
    let page = [("i501".to_owned(), copy)];
    sync_page(&mut engine, &page);
    assert_eq!(
        origin(&engine, "i501", "server_figures").as_deref(),
        Some("intervals")
    );
    assert_eq!(
        origin(&engine, "i501", "series"),
        None,
        "no series is stored"
    );

    ingest_into(
        &mut engine,
        false,
        &listed(RIDES[0]),
        &hour_at_ftp(0).to_fit(),
    )
    .expect("stored");
    let key = garmin_source_key(RIDES[0]);
    assert_eq!(
        engine.intervals_id(&key).as_deref(),
        Some("i501"),
        "the original took the copy's place"
    );

    let named = |engine: &PersistentEngine, when: &str| {
        for (part, source) in [
            ("track", "garmin"),
            ("series", "garmin"),
            ("server_figures", "intervals"),
            ("figures", "intervals"),
            ("zones", "intervals"),
        ] {
            assert_eq!(
                origin(engine, &key, part).as_deref(),
                Some(source),
                "{part} {when}"
            );
        }
        assert_eq!(origin(engine, "i501", "server_figures"), None, "{when}");
    };
    named(&engine, "after the original is stored");
    sync_page(&mut engine, &page);
    named(&engine, "after the body is served again");
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_sync_that_links_two_rides_leaves_intervals_numbers_on_them_and_none_of_veloqs() {
    let (_dir, mut engine) = garmin_only_library();
    for id in RIDES {
        let key = garmin_source_key(id);
        assert_eq!(figures(&engine, &key).mark.as_deref(), Some("veloq"));
    }
    assert!(
        count(
            &engine,
            "SELECT COUNT(*) FROM wellness WHERE source = 'veloq'"
        ) > 0
    );
    let local_curves = count(
        &engine,
        "SELECT COUNT(*) FROM curve_bodies WHERE source = 'veloq'",
    );
    assert!(local_curves > 0);
    let curve_rows = count(&engine, "SELECT COUNT(*) FROM activity_curves");
    assert!(curve_rows > 0);

    let page = [
        ("i501".to_owned(), served(&engine, "i501", RIDES[0])),
        ("i502".to_owned(), served(&engine, "i502", RIDES[1])),
    ];
    sync_page(&mut engine, &page);

    for (id, upstream) in [(RIDES[0], "i501"), (RIDES[1], "i502")] {
        let key = garmin_source_key(id);
        assert_eq!(engine.intervals_id(&key).as_deref(), Some(upstream));
        let shown = figures(&engine, &key);
        assert_eq!(shown.load, Some(61.0), "{key}: intervals.icu's load");
        assert_ne!(shown.mark.as_deref(), Some("veloq"), "{key}");
        assert_eq!(body_of(&engine, &key)["icu_training_load"], 61.0, "{key}");
        assert_eq!(engine.activity_metrics[&key].training_load, Some(61.0));
    }

    let third = garmin_source_key(RIDES[2]);
    let unserved = figures(&engine, &third);
    assert!(
        unserved.load.is_some(),
        "an unserved ride keeps Veloq's load"
    );
    assert_eq!(unserved.mark.as_deref(), Some("veloq"));
    assert!(unserved.power_z4 > 0.0, "and its zone times");
    let body = body_of(&engine, &third);
    assert!(body.get("icu_training_load").is_some());
    assert_eq!(body["name"], "Long ride");
    assert!(engine.activity_metrics[&third].training_load.is_some());

    assert_eq!(
        count(
            &engine,
            "SELECT COUNT(*) FROM wellness WHERE source = 'veloq'"
        ),
        0
    );
    assert_eq!(
        count(
            &engine,
            "SELECT COUNT(*) FROM wellness WHERE ctl IS NOT NULL OR atl IS NOT NULL"
        ),
        0,
        "no fitness or fatigue is left from Veloq's series"
    );
    assert_eq!(
        count(
            &engine,
            "SELECT COUNT(*) FROM curve_bodies WHERE source = 'veloq'"
        ),
        local_curves,
        "a library curve stays until the server's body for its key replaces it"
    );
    assert_eq!(
        count(&engine, "SELECT COUNT(*) FROM activity_curves"),
        curve_rows,
        "no ride's curve row is deleted, served or not"
    );
}

#[test]
fn an_unserved_ride_keeps_veloqs_figures_after_a_sync_that_serves_another() {
    let (_dir, mut engine) = garmin_only_library();
    let third = garmin_source_key(RIDES[2]);
    let before = figures(&engine, &third);
    let page = [("i501".to_owned(), served(&engine, "i501", RIDES[0]))];
    sync_page(&mut engine, &page);

    let after = figures(&engine, &third);
    assert_eq!(after.load, before.load);
    assert_eq!(after.mark.as_deref(), Some("veloq"));
    assert_eq!(after.power_z4, before.power_z4);
}

#[test]
fn a_library_with_no_intervals_activity_keeps_every_figure() {
    let (_dir, engine) = garmin_only_library();
    let before = count(
        &engine,
        "SELECT COUNT(*) FROM wellness WHERE source = 'veloq'",
    );

    let dropped = engine.drop_veloq_figures().unwrap();

    assert!(dropped.is_empty());
    assert_eq!(
        count(
            &engine,
            "SELECT COUNT(*) FROM wellness WHERE source = 'veloq'"
        ),
        before
    );
    for id in RIDES {
        assert_eq!(
            figures(&engine, &garmin_source_key(id)).mark.as_deref(),
            Some("veloq")
        );
    }
}

#[test]
fn a_wellness_day_with_figures_of_its_own_loses_only_the_entry_veloq_wrote() {
    use crate::persistence::wellness_store::{Computed, write_computed_days, write_intervals_days};
    let (_dir, mut engine) = garmin_only_library();
    let served_day = |date: &str, ctl: Option<f64>, hrv: Option<f64>, raw: Option<Value>| {
        crate::persistence::wellness::WellnessRow {
            date: date.to_owned(),
            ctl,
            atl: ctl.map(|c| c - 10.0),
            ramp_rate: None,
            hrv,
            resting_hr: hrv.map(|_| 48.0),
            weight: None,
            sleep_secs: None,
            sleep_score: None,
            soreness: None,
            fatigue: None,
            stress: None,
            mood: None,
            motivation: None,
            raw: raw.map(|r| r.to_string()),
        }
    };
    write_intervals_days(
        &engine.db,
        &[
            served_day(
                "2026-02-01",
                None,
                Some(55.0),
                Some(json!({
                    "comments": "slept well",
                    "sportInfo": [{"type": "Run", "load": 30.0}]
                })),
            ),
            served_day("2026-02-03", Some(40.0), None, None),
        ],
    )
    .unwrap();
    write_computed_days(
        &engine.db,
        &[
            ("2026-02-01".to_owned(), Computed::Eftp(250.0)),
            ("2026-02-02".to_owned(), Computed::Eftp(240.0)),
        ],
    )
    .unwrap();
    let shown: String = engine
        .db
        .query_row(
            "SELECT raw FROM wellness WHERE date = '2026-02-01'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert!(
        shown.contains("\"source\":\"veloq\""),
        "Veloq's eFTP shows on the day before the page: {shown}"
    );
    let page = [("i501".to_owned(), served(&engine, "i501", RIDES[0]))];
    sync_page(&mut engine, &page);

    let (hrv, resting, raw): (Option<f64>, Option<f64>, String) = engine
        .db
        .query_row(
            "SELECT hrv, resting_hr, raw FROM wellness WHERE date = '2026-02-01'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .unwrap();
    assert_eq!((hrv, resting), (Some(55.0), Some(48.0)));
    let body: Value = serde_json::from_str(&raw).unwrap();
    assert_eq!(body["comments"], "slept well");
    assert_eq!(body["sportInfo"], json!([{"type": "Run", "load": 30.0}]));

    assert_eq!(
        count(
            &engine,
            "SELECT COUNT(*) FROM wellness WHERE date = '2026-02-02'"
        ),
        0,
        "a day holding nothing but Veloq's entry is gone"
    );
    assert_eq!(
        count(
            &engine,
            "SELECT COUNT(*) FROM wellness WHERE date = '2026-02-03' AND ctl = 40.0"
        ),
        1,
        "a day intervals.icu served keeps its figures"
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_wellness_day_intervals_serves_stops_being_marked_as_veloqs() {
    let (_dir, mut engine) = garmin_only_library();
    let day = engine
        .db
        .query_row(
            "SELECT MIN(date) FROM wellness WHERE source = 'veloq'",
            [],
            |r| r.get::<_, String>(0),
        )
        .unwrap();

    engine
        .upsert_wellness(&[crate::persistence::wellness::WellnessRow {
            date: day.clone(),
            ctl: Some(70.0),
            atl: Some(60.0),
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
            raw: None,
        }])
        .unwrap();

    let (ctl, source): (Option<f64>, Option<String>) = engine
        .db
        .query_row(
            "SELECT ctl, source FROM wellness WHERE date = ?1",
            [&day],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    assert_eq!(ctl, Some(70.0));
    assert_eq!(source, None);
}

#[test]
fn a_second_page_drops_nothing_more() {
    let (_dir, mut engine) = garmin_only_library();
    let page = [("i501".to_owned(), served(&engine, "i501", RIDES[0]))];
    sync_page(&mut engine, &page);
    let third = garmin_source_key(RIDES[2]);
    let before = body_of(&engine, &third);
    let curves = count(&engine, "SELECT COUNT(*) FROM activity_curves");

    sync_page(&mut engine, &page);

    assert_eq!(body_of(&engine, &third), before);
    assert!(engine.drop_veloq_figures().unwrap().is_empty());
    assert_eq!(
        count(&engine, "SELECT COUNT(*) FROM activity_curves"),
        curves
    );
}

#[test]
fn a_ride_intervals_holds_as_a_stub_loses_veloqs_figures_and_keeps_its_own_body() {
    let (_dir, mut engine) = garmin_only_library();
    let stub = json!({
        "id": "i501",
        "start_date_local": start_of(&engine, RIDES[0]),
        "type": "Ride",
        "source": "GARMIN_CONNECT",
        "external_id": RIDES[0].to_string(),
        "_note": "not available via the API"
    })
    .to_string();

    sync_page(&mut engine, &[("i501".to_owned(), stub)]);

    let key = garmin_source_key(RIDES[0]);
    assert_eq!(engine.intervals_id(&key).as_deref(), Some("i501"));
    let shown = figures(&engine, &key);
    assert_eq!((shown.load, shown.mark), (None, None));
    let body = body_of(&engine, &key);
    assert_eq!(body["name"], "Long ride", "the original's own body is kept");
    assert!(body.get("icu_training_load").is_none());
    assert!(body.get("metrics_source").is_none());
}

/// A Garmin library that intervals.icu adopted and served two of its rides.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_library_holding_intervals_rows_scores_nothing() {
    let (_dir, mut engine) = garmin_only_library();
    let page = [
        ("i501".to_owned(), served(&engine, "i501", RIDES[0])),
        ("i502".to_owned(), served(&engine, "i502", RIDES[1])),
    ];
    sync_page(&mut engine, &page);

    assert!(
        !crate::persistence::fitness::curves_local::holds_no_server_figures(&engine.db).unwrap()
    );
    let third = garmin_source_key(RIDES[2]);
    let kept_load = figures(&engine, &third).load;
    assert!(kept_load.is_some());
    assert_eq!(
        crate::persistence::fitness::ride_metrics::owed_count(&engine.db).unwrap(),
        0
    );
    let mut attempted = std::collections::HashSet::new();
    engine
        .backfill_ride_metrics_page(&mut attempted, 25)
        .unwrap();
    assert_eq!(figures(&engine, &third).load, kept_load);
    assert_eq!(
        crate::persistence::fitness::fitness_series::refresh(&engine.db, "2026-04-01").unwrap(),
        0
    );
    crate::persistence::fitness::curves_local::refresh(&engine.db, 1_775_000_000).unwrap();
    assert_eq!(
        count(
            &engine,
            "SELECT COUNT(*) FROM wellness_computed WHERE eftp IS NOT NULL"
        ),
        0,
        "no eFTP is fitted"
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_garmin_library_under_intervals_rows_keeps_unserved_rides_figures() {
    let (_dir, mut engine) = garmin_only_library();
    let page = [("i501".to_owned(), served(&engine, "i501", RIDES[0]))];

    sync_page(&mut engine, &page);

    let third = garmin_source_key(RIDES[2]);
    assert!(figures(&engine, &third).load.is_some());
    assert!(
        !crate::persistence::fitness::curves_local::holds_no_server_figures(&engine.db).unwrap()
    );
}

fn wellness_day(date: &str, hrv: f64) -> crate::persistence::wellness::WellnessRow {
    crate::persistence::wellness::WellnessRow {
        date: date.to_owned(),
        ctl: None,
        atl: None,
        ramp_rate: None,
        hrv: Some(hrv),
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
    }
}

#[test]
fn a_wellness_page_with_no_activity_ends_the_garmin_only_library_and_keeps_veloqs_series_where_it_serves_no_load()
 {
    let (_dir, mut engine) = garmin_only_library();
    assert!(
        count(
            &engine,
            "SELECT COUNT(*) FROM wellness WHERE source = 'veloq'"
        ) > 0
    );
    assert!(
        crate::persistence::fitness::curves_local::holds_no_server_figures(&engine.db).unwrap()
    );

    engine
        .upsert_wellness(&[wellness_day("2025-12-01", 55.0)])
        .unwrap();

    assert!(
        !crate::persistence::fitness::curves_local::holds_no_server_figures(&engine.db).unwrap()
    );
    assert!(
        count(
            &engine,
            "SELECT COUNT(*) FROM wellness WHERE source = 'veloq'"
        ) > 0,
        "the page serves no load, so the days stay Veloq's"
    );
    for id in RIDES {
        assert_eq!(
            figures(&engine, &garmin_source_key(id)).mark.as_deref(),
            Some("veloq"),
            "no ride is served, so none loses its figures"
        );
    }
    assert!(
        count(
            &engine,
            "SELECT COUNT(*) FROM wellness WHERE hrv IS NOT NULL"
        ) >= 1
    );
}

/// Scenario: a Garmin-only library folded its series, then a synced page
/// serves the load of one of those days.
///
/// Expected behaviour: the served day shows the server's figure and holds no
/// computed load, and the days after it are folded from it.
#[test]
fn a_wellness_page_serving_a_folded_day_replaces_it_and_refolds_the_days_after() {
    let (_dir, mut engine) = garmin_only_library();
    crate::persistence::fitness::fitness_series::refresh(&engine.db, "2099-01-01").ok();
    let date: String = engine
        .db
        .query_row(
            "SELECT date FROM wellness_computed ORDER BY date LIMIT 1 OFFSET 3",
            [],
            |r| r.get(0),
        )
        .unwrap();
    let mut row = wellness_day(&date, 55.0);
    row.ctl = Some(500.0);
    row.atl = Some(400.0);

    engine.upsert_wellness(&[row]).unwrap();

    let held = |sql: &str| count(&engine, &sql.replace("DATE", &date));
    assert_eq!(
        held("SELECT COUNT(*) FROM wellness_computed WHERE date = 'DATE' AND ctl IS NOT NULL"),
        0
    );
    assert_eq!(
        held(
            "SELECT COUNT(*) FROM wellness WHERE date = 'DATE' AND ctl = 500.0 AND source IS NULL"
        ),
        1
    );
    assert!(
        held(
            "SELECT COUNT(*) FROM wellness WHERE date > 'DATE' AND ctl > 400.0 AND source = 'veloq'"
        ) >= 1,
        "the next day continues from the served figure"
    );
}

#[test]
fn veloqs_own_wellness_days_do_not_end_the_garmin_only_library() {
    let (_dir, engine) = garmin_only_library();
    assert!(count(&engine, "SELECT COUNT(*) FROM wellness") > 0);
    assert!(
        crate::persistence::fitness::curves_local::holds_no_server_figures(&engine.db).unwrap()
    );
}

/// Scenario: a library with no account scored a ride four hundred days old,
/// so the day holds Veloq's fitness series and eFTP, older than any window a
/// wellness sync asks for. Then the first intervals.icu page serves one of its
/// rides.
/// Expected behaviour: the old day keeps neither Veloq's load nor its eFTP,
/// and the ride intervals.icu serves keeps none of the figures Veloq wrote.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_old_day_loses_veloqs_load_and_eftp_when_an_intervals_page_arrives() {
    let (_dir, mut engine) = garmin_only_library();
    let base = crate::fit::synthetic::outdoor_ride().start_unix;
    let old = (chrono::Utc::now().timestamp() - 400 * DAY - base).div_euclid(DAY);
    ingest_into(
        &mut engine,
        false,
        &listed(24_686_966_009),
        &hour_at_ftp(old).to_fit(),
    )
    .expect("stored");
    let day = chrono::DateTime::from_timestamp(base + old * DAY, 0)
        .unwrap()
        .date_naive()
        .to_string();
    let held = |engine: &PersistentEngine| -> (Option<f64>, Option<String>) {
        engine
            .db
            .query_row(
                "SELECT ctl, raw FROM wellness WHERE date = ?1",
                [&day],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap_or((None, None))
    };
    let (ctl, raw) = held(&engine);
    assert!(ctl.is_some(), "Veloq folded the old day");
    assert!(
        raw.is_some_and(|raw| raw.contains("\"source\":\"veloq\"")),
        "Veloq's eFTP sits in the old day"
    );

    let stub = json!({
        "id": "i501",
        "start_date_local": start_of(&engine, RIDES[0]),
        "type": "Ride",
        "source": "GARMIN_CONNECT",
        "external_id": RIDES[0].to_string(),
        "_note": "not available via the API"
    })
    .to_string();
    sync_page(&mut engine, &[("i501".to_owned(), stub)]);

    let (ctl, raw) = held(&engine);
    assert_eq!(ctl, None, "the old day keeps Veloq's load");
    assert!(
        raw.is_none_or(|raw| !raw.contains("\"source\":\"veloq\"")),
        "the old day keeps Veloq's eFTP"
    );
    assert_eq!(
        count(
            &engine,
            "SELECT COUNT(*) FROM wellness WHERE ctl IS NOT NULL OR atl IS NOT NULL"
        ),
        0
    );
    let body = body_of(&engine, &garmin_source_key(RIDES[0]));
    for key in crate::persistence::fitness::ride_metrics::BODY_KEYS {
        assert!(body.get(key).is_none(), "the served ride keeps {key}");
    }
}
