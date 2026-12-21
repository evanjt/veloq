//! Scenario: every foreground starts the default sync, and it fetched the
//! athlete, the sport settings and a whole year of wellness each time, though
//! the first two rarely change and a stored year only moves at its newest end.
//!
//! Expected behaviour: the athlete body, which carries the sport settings, is
//! asked for when the stored one is six hours old or the caller forces it, and
//! the sport settings come out of it rather than from a request of their own.
//! Wellness asks the trailing fortnight once the stored year has no gap, and
//! reaches back to the oldest day the census says still owes a download.

use super::*;
use crate::net::governor::{Governor, NoopPolicy};
use crate::poison::Recover;
use httpmock::prelude::*;
use serde_json::json;

/// The `oldest` of every wellness request, in the order they were answered.
/// A static because `httpmock`'s custom matcher is a bare `fn`; every test
/// here holds `serial_global_state`.
static WELLNESS_OLDEST: Mutex<Vec<String>> = Mutex::new(Vec::new());

/// Every request in the order it was answered, named by its endpoint.
static ORDER: Mutex<Vec<&'static str>> = Mutex::new(Vec::new());

fn note(name: &'static str) {
    ORDER.lock_recover().push(name);
}

fn note_wellness(req: &HttpMockRequest) -> bool {
    let oldest = req
        .query_params()
        .into_iter()
        .find(|(k, _)| k == "oldest")
        .map(|(_, v)| v)
        .unwrap_or_default();
    WELLNESS_OLDEST.lock_recover().push(oldest);
    note("wellness");
    true
}

fn note_census(_: &HttpMockRequest) -> bool {
    note("census");
    true
}

fn taken_wellness_oldest() -> Vec<String> {
    std::mem::take(&mut *WELLNESS_OLDEST.lock_recover())
}

fn taken_order() -> Vec<&'static str> {
    std::mem::take(&mut *ORDER.lock_recover())
}

fn transport_to(base: String) -> Transport {
    let gov = Arc::new(Governor::new(1000, Box::new(NoopPolicy)));
    Transport::with_governor(base, AuthMethod::ApiKey("k"), gov).expect("transport")
}

fn today() -> chrono::NaiveDate {
    chrono::Local::now().date_naive()
}

fn days_back(days: i64) -> String {
    (today() - chrono::Duration::days(days)).to_string()
}

fn sport_settings() -> serde_json::Value {
    json!([
        {"id": 1, "athlete_id": "i1", "types": ["Ride", "VirtualRide"], "ftp": 240,
         "lthr": 168, "max_hr": 190, "hr_zones": [140, 155, 168, 178, 190],
         "power_zones": [55, 75, 90, 105, 120, 150, 999]},
        {"id": 2, "athlete_id": "i1", "types": ["Run"], "lthr": 172, "max_hr": 195,
         "threshold_pace": 3.9, "hr_zones": [145, 160, 172, 182, 195]}
    ])
}

struct Upstream {
    server: MockServer,
    athlete: usize,
    _sport_settings: usize,
}

impl Upstream {
    fn athlete_hits(&self) -> usize {
        self.server_hits(self.athlete)
    }

    fn server_hits(&self, id: usize) -> usize {
        httpmock::Mock::new(id, &self.server).calls()
    }
}

/// The endpoints a default sync reaches, with the census answering `census`.
/// The athlete body carries `sportSettings` unless `athlete` says otherwise.
fn upstream_with(athlete: serde_json::Value, census: serde_json::Value) -> Upstream {
    let server = MockServer::start();
    let athlete = server
        .mock(|when, then| {
            when.method(GET).path("/athlete/i1");
            then.status(200).json_body(athlete);
        })
        .id;
    let sport_settings = server
        .mock(|when, then| {
            when.method(GET).path("/athlete/i1/sport-settings");
            then.status(200).json_body(sport_settings());
        })
        .id;
    server.mock(|when, then| {
        when.method(GET)
            .path("/athlete/i1/wellness")
            .is_true(note_wellness);
        then.status(200).json_body(json!([]));
    });
    // Created first, so it is the mock a census request meets first.
    server.mock(|when, then| {
        when.method(GET)
            .path("/athlete/i1/activities")
            .query_param("oldest", "2000-01-01")
            .is_true(note_census);
        then.status(200).json_body(census);
    });
    server.mock(|when, then| {
        when.method(GET).path("/athlete/i1/activities");
        then.status(200).json_body(json!([]));
    });
    taken_wellness_oldest();
    taken_order();
    Upstream {
        server,
        athlete,
        _sport_settings: sport_settings,
    }
}

fn upstream() -> Upstream {
    upstream_with(
        json!({"id": "i1", "name": "Ada", "sportSettings": sport_settings()}),
        json!([]),
    )
}

fn run(upstream: &Upstream, force: bool) {
    run_against(&upstream.server, force);
}

fn run_against(server: &MockServer, force: bool) {
    let svc = SyncService::new();
    svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
    assert!(svc.try_begin());
    crate::runtime::block_on(perform_sync(
        &svc,
        crate::persistence::engine_install(),
        transport_to(server.base_url()),
        "i1".into(),
        force,
    ));
}

/// A stored wellness row for every day from `oldest` days back to today,
/// except the `missing` ones.
fn store_wellness(oldest: i64, missing: &[i64]) {
    let rows: Vec<_> = (0..=oldest)
        .filter(|back| !missing.contains(back))
        .map(|back| crate::persistence::wellness::WellnessRow {
            date: days_back(back),
            ctl: Some(50.0),
            atl: Some(55.0),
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
        })
        .collect();
    crate::persistence::with_persistent_engine(move |engine| {
        engine.upsert_wellness(&rows).expect("wellness");
    })
    .expect("engine");
}

#[test]
fn a_profile_stored_for_another_athlete_is_not_current() {
    let _serial = crate::test_globals::serial_global_state();
    let _engine = crate::test_globals::init_global_engine("profile_gate_owner.db");
    crate::persistence::with_persistent_engine(|engine| {
        engine
            .set_sport_settings("[]")
            .expect("seed sport settings");
        engine
            .set_athlete_profile(r#"{"id": "i2", "name": "Bo"}"#)
            .expect("seed profile");
    })
    .expect("engine");
    let upstream = upstream();

    run(&upstream, false);

    assert_eq!(upstream.athlete_hits(), 1);
}

#[test]
fn a_gap_in_the_stored_year_asks_back_to_the_gap() {
    let _serial = crate::test_globals::serial_global_state();
    let _engine = crate::test_globals::init_global_engine("profile_gate_gap.db");
    store_wellness(WELLNESS_DAYS, &[40, 41]);
    let upstream = upstream();

    run(&upstream, false);

    assert_eq!(taken_wellness_oldest(), vec![days_back(41)]);
}

/// The endpoints a default sync reaches, with wellness answering a row for
/// every day of the trailing year from `oldest_row` days back except the
/// `holes`, whatever window is asked, and `failing` a 500 instead.
fn upstream_keeping_holes(oldest_row: i64, holes: &[i64], failing: bool) -> MockServer {
    let server = MockServer::start();
    server.mock(|when, then| {
        when.method(GET).path("/athlete/i1");
        then.status(200)
            .json_body(json!({"id": "i1", "sportSettings": sport_settings()}));
    });
    let rows: Vec<_> = (0..=oldest_row.min(WELLNESS_DAYS))
        .rev()
        .filter(|back| !holes.contains(back))
        .map(|back| wellness_day(back, 50.0))
        .collect();
    server.mock(|when, then| {
        when.method(GET)
            .path("/athlete/i1/wellness")
            .is_true(note_wellness);
        if failing {
            then.status(500);
        } else {
            then.status(200).json_body(json!(rows));
        }
    });
    server.mock(|when, then| {
        when.method(GET)
            .path("/athlete/i1/activities")
            .query_param("oldest", "2000-01-01")
            .is_true(note_census);
        then.status(200).json_body(json!([]));
    });
    server.mock(|when, then| {
        when.method(GET).path("/athlete/i1/activities");
        then.status(200).json_body(json!([]));
    });
    taken_wellness_oldest();
    taken_order();
    server
}

#[test]
fn a_failed_wellness_pull_leaves_the_year_owed() {
    let _serial = crate::test_globals::serial_global_state();
    let _engine = crate::test_globals::init_global_engine("profile_gate_failed_pull.db");

    run_against(&upstream_keeping_holes(WELLNESS_DAYS, &[], true), false);
    run_against(&upstream_keeping_holes(WELLNESS_DAYS, &[200], false), false);

    assert_eq!(
        taken_wellness_oldest(),
        vec![days_back(WELLNESS_DAYS)],
        "the second upstream records only its own requests"
    );
}

#[test]
fn a_cleared_library_asks_the_year_again() {
    let _serial = crate::test_globals::serial_global_state();
    let _engine = crate::test_globals::init_global_engine("profile_gate_cleared.db");
    let server = upstream_keeping_holes(100, &[], false);

    run_against(&server, false);
    crate::persistence::with_persistent_engine(|engine| engine.clear().expect("clear"))
        .expect("engine");
    run_against(&server, false);

    assert_eq!(
        taken_wellness_oldest(),
        vec![days_back(WELLNESS_DAYS), days_back(WELLNESS_DAYS)]
    );
}

#[test]
fn a_window_answered_for_another_athlete_is_not_held() {
    let _serial = crate::test_globals::serial_global_state();
    let _engine = crate::test_globals::init_global_engine("profile_gate_answered_owner.db");
    store_wellness(100, &[]);
    let answered = format!("i2|{}|{}", days_back(WELLNESS_DAYS), today());
    crate::persistence::with_persistent_engine(move |engine| {
        engine
            .set_setting(WELLNESS_ANSWERED_KEY, &answered)
            .expect("seed answered window");
    })
    .expect("engine");
    let upstream = upstream();

    run(&upstream, false);

    assert_eq!(taken_wellness_oldest(), vec![days_back(WELLNESS_DAYS)]);
}

fn census_entry(id: &str, day: &str, version: &str) -> serde_json::Value {
    json!({
        "id": id,
        "start_date_local": format!("{day}T08:30:00"),
        "created": format!("{day}T08:00:00Z"),
        "icu_sync_date": version,
    })
}

#[test]
fn an_edit_upstream_two_hundred_days_back_widens_wellness_to_its_day() {
    let _serial = crate::test_globals::serial_global_state();
    let _engine = crate::test_globals::init_global_engine("profile_gate_old_edit.db");
    store_wellness(WELLNESS_DAYS, &[]);
    let day = days_back(200);
    let stored = crate::net::types::ActivityCensusEntry {
        id: "old".into(),
        start_date_local: Some(format!("{day}T08:30:00")),
        created: Some(format!("{day}T08:00:00Z")),
        icu_sync_date: Some("2025-01-01T00:00:00Z".into()),
        has_latlng: false,
        has_series: false,
    };
    crate::persistence::with_persistent_engine(move |engine| {
        engine
            .record_activity_census("i1", &[stored])
            .expect("census");
        engine
            .db
            .execute(
                "UPDATE activity_census SET fetched_sync_date = icu_sync_date",
                [],
            )
            .expect("mark fetched");
    })
    .expect("engine");
    let upstream = upstream_with(
        json!({"id": "i1", "name": "Ada", "sportSettings": sport_settings()}),
        json!([census_entry("old", &day, "2026-02-02T00:00:00Z")]),
    );

    run(&upstream, false);

    assert_eq!(taken_wellness_oldest(), vec![day]);
}

fn wellness_day(back: i64, ctl: f64) -> serde_json::Value {
    json!({"id": days_back(back), "ctl": ctl, "atl": 40.0, "updated": "2026-01-01T00:00:00.000+00:00"})
}

fn fitness_model_events() -> serde_json::Value {
    json!([{"category": "FITNESS_DAYS", "start_date_local": "2026-01-01T00:00:00",
            "ctl_days": 28, "atl_days": 5}])
}

fn stored_fitness_model_events() -> Option<serde_json::Value> {
    crate::persistence::with_persistent_engine(|engine| {
        engine.get_setting(crate::persistence::settings_keys::FITNESS_MODEL_EVENTS)
    })
    .expect("engine")
    .expect("setting read")
    .map(|body| serde_json::from_str(&body).expect("json"))
}

#[test]
fn the_fitness_model_events_are_stored_with_the_profile() {
    let _serial = crate::test_globals::serial_global_state();
    let _engine = crate::test_globals::init_global_engine("profile_gate_fitness_days.db");
    let upstream = upstream();
    upstream.server.mock(|when, then| {
        when.method(GET).path("/athlete/i1/fitness-model-events");
        then.status(200).json_body(fitness_model_events());
    });

    run(&upstream, false);

    assert_eq!(stored_fitness_model_events(), Some(fitness_model_events()));
}

#[test]
fn a_failed_fitness_model_events_fetch_keeps_the_stored_body() {
    let _serial = crate::test_globals::serial_global_state();
    let _engine = crate::test_globals::init_global_engine("profile_gate_fitness_days_kept.db");
    let stored = fitness_model_events().to_string();
    crate::persistence::with_persistent_engine(move |engine| {
        engine
            .set_setting(
                crate::persistence::settings_keys::FITNESS_MODEL_EVENTS,
                &stored,
            )
            .expect("seed events");
    })
    .expect("engine");
    let upstream = upstream();
    upstream.server.mock(|when, then| {
        when.method(GET).path("/athlete/i1/fitness-model-events");
        then.status(500);
    });

    run(&upstream, true);

    assert_eq!(upstream.athlete_hits(), 1, "the profile itself still lands");
    assert_eq!(stored_fitness_model_events(), Some(fitness_model_events()));
}
