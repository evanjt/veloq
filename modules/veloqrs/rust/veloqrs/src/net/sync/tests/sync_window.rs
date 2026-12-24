use super::*;
use httpmock::prelude::*;

fn stored_metrics(ids: &[String]) -> Vec<crate::ActivityMetrics> {
    ids.iter()
        .map(|id| crate::ActivityMetrics {
            activity_id: id.clone(),
            ..Default::default()
        })
        .collect()
}

#[test]
fn test_failed_body_write_keeps_changed_day_owed() {
    let _guard = crate::test_globals::serial_global_state();
    let _tmp = crate::test_globals::init_global_engine("failed-body-owed.db");
    let day = "2025-06-03";
    let entry = crate::net::types::ActivityCensusEntry {
        id: "a1".into(),
        start_date_local: Some(format!("{day}T08:00:00")),
        created: None,
        icu_sync_date: Some(format!("{day}T09:00:00Z")),
        has_latlng: false,
        has_series: false,
    };
    crate::persistence::with_persistent_engine(|engine| {
        engine.record_activity_census("i1", std::slice::from_ref(&entry)).expect("census");
        engine
            .store_synced_activity_bodies(
                "i1",
                &[("a1".into(), 0, "old".into())],
                &["a1".into()],
                stored_metrics(&["a1".into()]),
            )
            .unwrap();
        let mut moved = entry;
        moved.icu_sync_date = Some(format!("{day}T10:00:00Z"));
        engine.record_activity_census("i1", &[moved]).expect("census");
        engine.db.execute_batch("CREATE TRIGGER reject_body BEFORE UPDATE ON activity_bodies BEGIN SELECT RAISE(ABORT, 'body full'); END;").unwrap();
    }).unwrap();
    let server = MockServer::start();
    server.mock(|when, then| {
        when.method(GET).path("/athlete/i1/activities");
        then.status(200).json_body(serde_json::json!([{
            "id": "a1", "type": "Ride", "name": "New name",
            "start_date_local": "2025-06-03T08:00:00"
        }]));
    });
    let governor = std::sync::Arc::new(crate::net::governor::Governor::new(
        1000,
        Box::new(crate::net::governor::NoopPolicy),
    ));
    let transport =
        Transport::with_governor(server.base_url(), AuthMethod::ApiKey("k"), governor).unwrap();
    let result = crate::runtime::block_on(sync_activity_window(
        crate::persistence::engine_install(),
        &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
        day,
        day,
        None,
        &|| false,
    ));
    assert!(matches!(result, Err(NetError::Storage(_))));
    let svc = SyncService::new();
    svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
    assert!(svc.try_begin());
    crate::runtime::block_on(perform_window_sync(
        &svc,
        crate::persistence::engine_install(),
        transport,
        "i1".into(),
        day,
        day,
    ));
    let status = svc.snapshot();
    assert_eq!(status.completed, 0);
    assert!(status.last_error.is_some());
    crate::persistence::with_persistent_engine(|engine| {
        assert_eq!(
            engine.owed_dates_in_window("i1", day, day),
            Some(vec![day.into()])
        );
    })
    .unwrap();
}

#[test]
fn test_failed_metrics_write_rolls_back_body_and_leaves_summary_owed() {
    let _guard = crate::test_globals::serial_global_state();
    let _tmp = crate::test_globals::init_global_engine("failed-metrics-owed.db");
    let day = "2025-06-04";
    let entry = crate::net::types::ActivityCensusEntry {
        id: "a1".into(),
        start_date_local: Some(format!("{day}T08:00:00")),
        created: None,
        icu_sync_date: Some(format!("{day}T09:00:00Z")),
        has_latlng: false,
        has_series: false,
    };
    crate::persistence::with_persistent_engine(|engine| {
        engine.record_activity_census("i1", &[entry]).expect("census");
        engine.db.execute_batch("CREATE TRIGGER reject_metrics BEFORE INSERT ON activity_metrics BEGIN SELECT RAISE(ABORT, 'metrics full'); END;").unwrap();
    }).unwrap();
    let server = MockServer::start();
    server.mock(|when, then| {
        when.method(GET).path("/athlete/i1/activities");
        then.status(200).json_body(serde_json::json!([{
            "id": "a1", "type": "Ride", "name": "Ride",
            "start_date_local": "2025-06-04T08:00:00"
        }]));
    });
    let governor = std::sync::Arc::new(crate::net::governor::Governor::new(
        1000,
        Box::new(crate::net::governor::NoopPolicy),
    ));
    let transport =
        Transport::with_governor(server.base_url(), AuthMethod::ApiKey("k"), governor).unwrap();
    crate::runtime::block_on(sync_activity_window(
        crate::persistence::engine_install(),
        &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
        day,
        day,
        None,
        &|| false,
    ))
    .expect_err("metrics failure must fail the page");
    crate::persistence::with_persistent_engine(|engine| {
        assert!(engine.get_activity_body("a1").is_none());
        assert_eq!(
            engine.owed_dates_in_window("i1", day, day),
            Some(vec![day.into()])
        );
    })
    .unwrap();
}

#[test]
fn test_changed_summary_invalidates_stored_interval_body() {
    let _guard = crate::test_globals::serial_global_state();
    let _tmp = crate::test_globals::init_global_engine("changed-interval-body.db");
    crate::persistence::with_persistent_engine(|e| e.sign_in_for_test("i1").unwrap()).unwrap();
    let day = "2025-06-03";
    let mut entry = crate::net::types::ActivityCensusEntry {
        id: "a1".into(),
        start_date_local: Some(format!("{day}T08:00:00")),
        created: None,
        icu_sync_date: Some(format!("{day}T09:00:00Z")),
        has_latlng: false,
        has_series: false,
    };
    crate::persistence::with_persistent_engine(|engine| {
        engine
            .record_activity_census("i1", std::slice::from_ref(&entry))
            .expect("census");
        engine
            .store_synced_activity_bodies(
                "i1",
                &[("a1".into(), 0, "old".into())],
                &["a1".into()],
                stored_metrics(&["a1".into()]),
            )
            .unwrap();
        engine.set_interval_body("a1", "old intervals").unwrap();
        entry.icu_sync_date = Some(format!("{day}T10:00:00Z"));
        engine
            .record_activity_census("i1", &[entry])
            .expect("census");
    })
    .unwrap();
    let server = MockServer::start();
    server.mock(|when, then| {
        when.method(GET).path("/athlete/i1/activities");
        then.status(200).json_body(serde_json::json!([{
            "id": "a1", "type": "Ride", "name": "New name",
            "start_date_local": "2025-06-03T08:00:00"
        }]));
    });
    let intervals = server.mock(|when, then| {
        when.method(GET)
            .path("/athlete/i1/activities/a1")
            .query_param("intervals", "true");
        then.status(200)
            .json_body(serde_json::json!([{"id": "a1", "icu_intervals": []}]));
    });
    let governor = std::sync::Arc::new(crate::net::governor::Governor::new(
        1000,
        Box::new(crate::net::governor::NoopPolicy),
    ));
    let transport =
        Transport::with_governor(server.base_url(), AuthMethod::ApiKey("k"), governor).unwrap();
    crate::runtime::block_on(sync_activity_window(
        crate::persistence::engine_install(),
        &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
        day,
        day,
        None,
        &|| false,
    ))
    .unwrap();
    crate::persistence::with_persistent_engine(|engine| {
        assert_eq!(engine.get_interval_body("a1").unwrap(), None);
    })
    .unwrap();
    crate::runtime::block_on(sync_interval_bodies(
        crate::persistence::engine_install(),
        &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
        &|| false,
        &|_, _| {},
    ))
    .unwrap();
    intervals.assert_calls(1);
    crate::persistence::with_persistent_engine(|engine| {
        assert!(engine.get_interval_body("a1").unwrap().is_some());
    })
    .unwrap();
}

#[test]
fn test_old_changed_head_prefetch_keeps_never_fetched_body_outside_library() {
    let _guard = crate::test_globals::serial_global_state();
    let _tmp = crate::test_globals::init_global_engine("old-changed-head.db");
    crate::persistence::with_persistent_engine(|e| e.sign_in_for_test("i1").unwrap()).unwrap();
    let today = chrono::Local::now().date_naive();
    let oldest = (today - chrono::Duration::days(366)).to_string();
    let newest = (today - chrono::Duration::days(365)).to_string();
    let mut entries: Vec<_> = [
        ("old-changed", &oldest),
        ("new-changed", &newest),
        ("never", &newest),
    ]
    .into_iter()
    .map(|(id, day)| crate::net::types::ActivityCensusEntry {
        id: id.into(),
        start_date_local: Some(format!("{day}T08:00:00")),
        created: None,
        icu_sync_date: Some("old".into()),
        has_latlng: false,
        has_series: false,
    })
    .collect();
    crate::persistence::with_persistent_engine(|engine| {
        // The athlete holds the default window, so the stored rides before it
        // do not widen the span the census owes.
        let held = today - chrono::Duration::days(ACTIVITY_DAYS);
        engine
            .record_activity_window("i1", &held.to_string())
            .unwrap();
        engine.record_activity_census("i1", &entries).unwrap();
        engine
            .store_synced_activity_bodies(
                "i1",
                &[
                    ("old-changed".into(), 0, "old".into()),
                    ("new-changed".into(), 0, "old".into()),
                ],
                &["old-changed".into(), "new-changed".into()],
                stored_metrics(&["old-changed".into(), "new-changed".into()]),
            )
            .unwrap();
        for entry in &mut entries[..2] {
            entry.icu_sync_date = Some("new".into());
        }
        engine.record_activity_census("i1", &entries).unwrap();
    })
    .unwrap();

    let windows = crate::runtime::block_on(owed_activity_windows("i1", true)).windows;
    assert_eq!(windows.len(), 1);
    assert_eq!(windows[0].range, (oldest.clone(), newest.clone()));
    let server = MockServer::start();
    let head = server.mock(|when, then| {
        when.method(GET)
            .path("/athlete/i1/activities")
            .query_param("oldest", oldest.clone())
            .query_param("newest", newest.clone());
        then.status(200).json_body(serde_json::json!([
            {"id": "old-changed", "type": "Ride", "name": "Old edited",
             "start_date_local": format!("{oldest}T08:00:00")},
            {"id": "new-changed", "type": "Ride", "name": "New edited",
             "start_date_local": format!("{newest}T08:00:00")},
            {"id": "never", "type": "Ride", "name": "Outside library",
             "start_date_local": format!("{newest}T09:00:00")}
        ]));
    });
    // The bulk body endpoint answers ids it does not know with an empty list.
    server.mock(|when, then| {
        when.method(GET)
            .path_matches(r"^/athlete/i1/activities/.+")
            .query_param("intervals", "true");
        then.status(200).json_body(serde_json::json!([]));
    });
    let governor = std::sync::Arc::new(crate::net::governor::Governor::new(
        1000,
        Box::new(crate::net::governor::NoopPolicy),
    ));
    let transport =
        Transport::with_governor(server.base_url(), AuthMethod::ApiKey("k"), governor).unwrap();
    crate::runtime::block_on(sync_newest_activities(
        crate::persistence::engine_install(),
        &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
        &windows,
        &|| false,
    ))
    .unwrap();
    head.assert_calls(1);
    crate::persistence::with_persistent_engine(|engine| {
        assert!(
            engine
                .get_activity_body("old-changed")
                .unwrap()
                .contains("Old edited")
        );
        assert!(
            engine
                .get_activity_body("new-changed")
                .unwrap()
                .contains("New edited")
        );
        assert!(engine.get_activity_body("never").is_none());
        assert!(!engine.activity_metrics.contains_key("never"));
    })
    .unwrap();
}

/// What intervals.icu does with `fields`: a name it was not asked for is not
/// in the answer.
pub(super) fn asks_for_decoupling(req: &HttpMockRequest) -> bool {
    req.query_params()
        .iter()
        .any(|(k, v)| k == "fields" && v.split(',').any(|field| field == "decoupling"))
}

/// A new database holds no body at all, so none was fetched with another field
/// set, and the first sync must not refetch what it is about to store.
#[test]
fn test_a_fresh_database_is_at_the_current_field_set() {
    let _guard = crate::test_globals::serial_global_state();
    let _tmp = crate::test_globals::init_global_engine("fields-fresh.db");
    let stamp = crate::persistence::with_persistent_engine(|engine| {
        engine
            .get_setting(crate::persistence::settings_keys::ACTIVITY_BODY_FIELDS)
            .unwrap()
    })
    .unwrap();
    assert_eq!(
        stamp,
        Some(crate::net::intervals::wire::stored_activity_fields())
    );
    assert!(
        crate::runtime::block_on(owed_activity_windows("i1", true))
            .fields
            .is_none()
    );
}

/// Two fetched activities, one inside the launch window and one a year back,
/// stored with a body that predates `decoupling` in the field set, and the
/// census agreeing with both. The stamp is gone, as on a database an older
/// build wrote.
pub(super) fn upgraded_library(recent: &str, old: &str) {
    let entries: Vec<_> = [("recent", recent), ("old", old)]
        .into_iter()
        .map(|(id, day)| crate::net::types::ActivityCensusEntry {
            id: id.into(),
            start_date_local: Some(format!("{day}T08:00:00")),
            created: None,
            icu_sync_date: Some("v1".into()),
            has_latlng: false,
            has_series: false,
        })
        .collect();
    crate::persistence::with_persistent_engine(|engine| {
        engine.record_activity_census("i1", &entries).unwrap();
        let rows: Vec<(String, i64, String)> = [("recent", recent), ("old", old)]
            .into_iter()
            .map(|(id, day)| {
                let start = format!("{day}T08:00:00");
                let date = start_date_to_timestamp(Some(&start)).unwrap();
                let body = serde_json::json!({"id": id, "type": "Ride", "start_date_local": start});
                (id.to_string(), date, body.to_string())
            })
            .collect();
        let ids: Vec<String> = rows.iter().map(|row| row.0.clone()).collect();
        engine
            .store_synced_activity_bodies("i1", &rows, &ids, stored_metrics(&ids))
            .unwrap();
        engine
            .delete_setting(crate::persistence::settings_keys::ACTIVITY_BODY_FIELDS)
            .unwrap();
    })
    .unwrap();
}

/// Scenario: a build adds a field to the list request. The census owes nothing
/// for a library it agrees with, so the launch sync asked for no window and
/// every stored body kept the old field set for good.
///
/// Expected behaviour: the plan refetches every stored activity, limited to the
/// ids already fetched, outside the census marks, and names the field set to
/// record once it lands. Days the census owes are not asked for twice.
#[test]
fn test_an_older_field_set_plans_one_refetch_of_every_stored_activity() {
    let _guard = crate::test_globals::serial_global_state();
    let _tmp = crate::test_globals::init_global_engine("fields-plan.db");
    let today = chrono::Local::now().date_naive();
    let recent = (today - chrono::Duration::days(3)).to_string();
    let old = (today - chrono::Duration::days(365)).to_string();
    upgraded_library(&recent, &old);

    let plan = crate::runtime::block_on(owed_activity_windows("i1", true));
    assert_eq!(
        plan.fields,
        Some(crate::net::intervals::wire::stored_activity_fields())
    );
    let ranges: Vec<_> = plan.windows.iter().map(|w| w.range.clone()).collect();
    assert_eq!(
        ranges,
        vec![(recent.clone(), recent.clone()), (old.clone(), old.clone())]
    );
    let eligible: Vec<_> = plan
        .windows
        .iter()
        .map(|w| w.eligible_ids.clone().expect("limited to what is stored"))
        .collect();
    assert_eq!(
        eligible,
        vec![
            HashSet::from(["recent".to_string()]),
            HashSet::from(["old".to_string()])
        ]
    );

    // A census that failed plans the fixed window and nothing to record.
    assert!(
        crate::runtime::block_on(owed_activity_windows("i1", false))
            .fields
            .is_none()
    );
}

fn census_entry(id: &str, day: &str) -> crate::net::types::ActivityCensusEntry {
    crate::net::types::ActivityCensusEntry {
        id: id.into(),
        start_date_local: Some(format!("{day}T08:00:00")),
        created: None,
        icu_sync_date: Some(format!("{day}T09:00:00Z")),
        has_latlng: false,
        has_series: false,
    }
}

fn listed(id: &str, day: &str) -> serde_json::Value {
    serde_json::json!({
        "id": id, "type": "Ride", "name": id,
        "start_date_local": format!("{day}T08:00:00")
    })
}

/// Scenario: a year-long window whose single request cannot finish on a slow
/// link, while a request for half of it can.
///
/// Expected behaviour: the window is asked as its two halves, newer first,
/// every row of both halves is stored and no day of either stays owed.
#[test]
fn test_a_window_that_times_out_is_asked_as_halves() {
    let _guard = crate::test_globals::serial_global_state();
    let _tmp = crate::test_globals::init_global_engine("window-split.db");
    crate::persistence::with_persistent_engine(|engine| {
        engine
            .record_activity_census(
                "i1",
                &[
                    census_entry("new", "2023-09-10"),
                    census_entry("old", "2023-03-05"),
                ],
            )
            .expect("census");
    })
    .unwrap();
    let server = MockServer::start();
    server.mock(|when, then| {
        when.method(GET)
            .path("/athlete/i1/activities")
            .query_param("oldest", "2023-01-01")
            .query_param("newest", "2023-12-31");
        then.status(200)
            .delay(std::time::Duration::from_millis(900))
            .json_body(serde_json::json!([]));
    });
    let newer = server.mock(|when, then| {
        when.method(GET)
            .path("/athlete/i1/activities")
            .query_param("oldest", "2023-07-02")
            .query_param("newest", "2023-12-31");
        then.status(200)
            .json_body(serde_json::json!([listed("new", "2023-09-10")]));
    });
    let older = server.mock(|when, then| {
        when.method(GET)
            .path("/athlete/i1/activities")
            .query_param("oldest", "2023-01-01")
            .query_param("newest", "2023-07-02");
        then.status(200)
            .json_body(serde_json::json!([listed("old", "2023-03-05")]));
    });
    let governor = std::sync::Arc::new(
        crate::net::governor::Governor::new(1000, Box::new(crate::net::governor::NoopPolicy))
            .without_backoff_waits(),
    );
    let brisk = crate::net::transport::LaneTimeouts {
        connect: std::time::Duration::from_millis(200),
        interactive: std::time::Duration::from_millis(300),
        backfill: std::time::Duration::from_millis(300),
        interactive_budget: std::time::Duration::from_millis(400),
    };
    let transport =
        Transport::with_timeouts(server.base_url(), AuthMethod::ApiKey("k"), governor, brisk)
            .unwrap();
    let windows = [ActivityWindow {
        range: ("2023-01-01".into(), "2023-12-31".into()),
        eligible_ids: None,
    }];

    let result = crate::runtime::block_on(sync_activity_windows(
        crate::persistence::engine_install(),
        &crate::net::intervals::IntervalsSession::new(transport, "i1"),
        &windows,
        LIBRARY_HISTORY,
        &|| false,
    ));

    assert!(result.is_ok(), "{result:?}");
    newer.assert_hits(1);
    older.assert_hits(1);
    crate::persistence::with_persistent_engine(|engine| {
        assert!(engine.get_activity_body("new").is_some());
        assert!(engine.get_activity_body("old").is_some());
        assert_eq!(
            engine.owed_dates_in_window("i1", "2023-01-01", "2023-12-31"),
            Some(Vec::new())
        );
    })
    .unwrap();
}
