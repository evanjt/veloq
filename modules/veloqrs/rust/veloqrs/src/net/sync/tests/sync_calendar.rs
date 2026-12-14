use super::*;

use crate::net::governor::{Governor, NoopPolicy};
use httpmock::prelude::*;
use serde_json::json;

fn mock_sync_endpoints(server: &MockServer, event_date: &str) {
    for path in [
        "/athlete/i1",
        "/athlete/i1/sport-settings",
        "/athlete/i1/wellness",
        "/athlete/i1/activities",
    ] {
        server.mock(|when, then| {
            when.method(GET).path(path);
            then.status(200).json_body(json!([]));
        });
    }
    server.mock(|when, then| {
        when.method(GET).path("/athlete/i1/events");
        then.status(200).json_body(json!([{
            "id": "new",
            "start_date_local": format!("{event_date}T07:00:00"),
            "category": "WORKOUT"
        }]));
    });
}

#[test]
fn test_full_sync_replaces_stale_calendar_window() {
    let _serial = crate::test_globals::serial_global_state();
    let _engine_dir = crate::test_globals::init_global_engine("calendar-sync.db");
    let (oldest, newest) = calendar_window();
    let oldest_ts = day_start_timestamp(&oldest).expect("day timestamp");
    let newest_ts = day_start_timestamp(&newest).expect("day timestamp") + 86_399;
    crate::persistence::with_persistent_engine(|engine| {
        engine
            .replace_calendar_events(
                oldest_ts,
                newest_ts,
                &[(
                    "cancelled".into(),
                    oldest_ts,
                    r#"{"id":"cancelled"}"#.into(),
                )],
            )
            .expect("seed calendar");
    })
    .expect("engine");

    let server = MockServer::start();
    mock_sync_endpoints(&server, &oldest);
    let svc = SyncService::new();
    svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
    assert!(svc.try_begin());
    let transport = Transport::with_governor(
        server.base_url(),
        AuthMethod::ApiKey("k"),
        Arc::new(Governor::new(1000, Box::new(NoopPolicy))),
    )
    .expect("transport");
    crate::runtime::block_on(perform_sync(
        &svc,
        crate::persistence::engine_install(),
        transport,
        "i1".into(),
        false,
    ));

    crate::persistence::with_persistent_engine(|engine| {
        let rows = engine
            .get_calendar_event_bodies(oldest_ts, newest_ts)
            .expect("read calendar");
        assert_eq!(rows.len(), 1);
        assert!(rows[0].contains("\"id\":\"new\""));
    })
    .expect("engine");
}

fn transport_for(server: &MockServer) -> Transport {
    Transport::with_governor(
        server.base_url(),
        AuthMethod::ApiKey("k"),
        Arc::new(Governor::new(1000, Box::new(NoopPolicy))),
    )
    .expect("transport")
}

fn mock_events(server: &MockServer, oldest: &str, newest: &str, events: serde_json::Value) {
    server.mock(|when, then| {
        when.method(GET)
            .path("/athlete/i1/events")
            .query_param("oldest", oldest)
            .query_param("newest", newest);
        then.status(200).json_body(events);
    });
}

fn stored_ids(oldest: &str, newest: &str) -> Vec<String> {
    let oldest_ts = day_start_timestamp(oldest).expect("day timestamp");
    let newest_ts = day_start_timestamp(newest).expect("day timestamp") + 86_399;
    crate::persistence::with_persistent_engine(|engine| {
        engine
            .get_calendar_event_bodies(oldest_ts, newest_ts)
            .expect("read calendar")
    })
    .expect("engine")
    .iter()
    .map(|body| {
        serde_json::from_str::<serde_json::Value>(body).expect("body")["id"]
            .as_str()
            .expect("id")
            .to_owned()
    })
    .collect()
}

fn seed_event(id: &str, day: &str) {
    let ts = day_start_timestamp(day).expect("day timestamp");
    crate::persistence::with_persistent_engine(|engine| {
        engine
            .replace_calendar_events(
                ts,
                ts + 86_399,
                &[(id.into(), ts, format!(r#"{{"id":"{id}"}}"#))],
            )
            .expect("seed calendar");
    })
    .expect("engine");
}

#[test]
fn test_routine_calendar_window_runs_a_fortnight_back_and_forward() {
    let today = chrono::Local::now().date_naive();
    let (oldest, newest) = calendar_window();
    assert_eq!(oldest, (today - chrono::Duration::days(14)).to_string());
    assert_eq!(newest, (today + chrono::Duration::days(14)).to_string());
}

#[test]
fn test_fetching_a_past_window_replaces_only_that_window() {
    let _serial = crate::test_globals::serial_global_state();
    let _engine_dir = crate::test_globals::init_global_engine("calendar-fetch-window.db");
    seed_event("outside", "2026-05-02");
    seed_event("cancelled", "2026-06-10");
    let server = MockServer::start();
    mock_events(
        &server,
        "2026-06-01",
        "2026-06-30",
        json!([{
            "id": "paired",
            "start_date_local": "2026-06-12T07:00:00",
            "category": "WORKOUT"
        }]),
    );
    let source = live_source(transport_for(&server), "i1");
    let stored = crate::runtime::block_on(fetch_calendar_window_from(
        crate::persistence::engine_install(),
        &source,
        "2026-06-01",
        "2026-06-30",
    ))
    .expect("window stored");
    assert_eq!(stored, ("2026-06-01".to_owned(), "2026-06-30".to_owned()));
    assert_eq!(stored_ids("2026-06-01", "2026-06-30"), vec!["paired"]);
    assert_eq!(stored_ids("2026-05-01", "2026-05-31"), vec!["outside"]);
}

#[test]
fn test_a_window_over_the_cap_is_refused_by_name() {
    let over = validate_calendar_window("2025-01-01", "2026-02-05").expect_err("401 days");
    assert!(over.contains("400 days"), "{over}");
    validate_calendar_window("2025-01-01", "2026-02-04").expect("400 days");
    validate_calendar_window("2026-06-30", "2026-06-01").expect_err("newest before oldest");
    validate_calendar_window("June", "2026-06-01").expect_err("not a day");
}

#[test]
fn test_a_failing_source_answers_the_failure_and_keeps_the_window() {
    let _serial = crate::test_globals::serial_global_state();
    let _engine_dir = crate::test_globals::init_global_engine("calendar-fetch-fails.db");
    seed_event("kept", "2026-06-10");
    let server = MockServer::start();
    server.mock(|when, then| {
        when.method(GET).path("/athlete/i1/events");
        then.status(500).body("boom");
    });
    let source = live_source(transport_for(&server), "i1");
    let failed = crate::runtime::block_on(fetch_calendar_window_from(
        crate::persistence::engine_install(),
        &source,
        "2026-06-01",
        "2026-06-30",
    ));
    assert!(failed.is_err());
    assert_eq!(stored_ids("2026-06-01", "2026-06-30"), vec!["kept"]);
}

#[test]
fn test_an_ask_for_a_window_in_flight_joins_that_fetch() {
    let key = ("2026-06-01".to_owned(), "2026-06-30".to_owned());
    let (first, leads) = CalendarFlights::join(&key);
    assert!(leads);
    let (second, leads_again) = CalendarFlights::join(&key);
    assert!(!leads_again);
    let waiter = std::thread::spawn(move || second.wait());
    CalendarFlights::finish(&key, &first, Err("source refused".into()));
    assert_eq!(waiter.join().expect("waiter"), Err("source refused".into()));
    let (_fresh, leads_after) = CalendarFlights::join(&key);
    assert!(leads_after);
    CalendarFlights::finish(&key, &_fresh, Ok(()));
}
