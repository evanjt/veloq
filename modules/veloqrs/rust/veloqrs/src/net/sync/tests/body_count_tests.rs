use super::*;
use crate::poison::Recover;
use crate::test_globals::serial_global_state;
use httpmock::prelude::*;
use serde_json::json;
use tempfile::TempDir;

fn init_global_engine() -> TempDir {
    crate::test_globals::init_global_engine("bodies.db")
}

fn restore_service() {
    SYNC_SERVICE.clear_credentials();
    *SYNC_SERVICE.base_url.lock_recover() = crate::net::LIVE_BASE_URL.to_string();
}

/// A restore lands while a page is in flight. The write finishes and
/// stores a body fetched against the old library into the restored one,
/// which is the detection apply's failing case with a sync in it.
#[test]
fn a_body_from_the_library_before_a_restore_is_not_stored() {
    let _guard = serial_global_state();
    let _first = init_global_engine();
    let started_against = crate::persistence::engine_install();

    let _second = init_global_engine();
    assert_ne!(crate::persistence::engine_install(), started_against);

    let before = bodies_stored();
    crate::runtime::block_on(store_body(
        started_against,
        "fixture",
        String::new(),
        |engine| engine.set_athlete_profile("{}"),
    ));

    assert_eq!(
        bodies_stored(),
        before,
        "a body fetched against the old library reached the restored one"
    );
}

/// The stamp must not refuse the run it belongs to.
#[test]
fn a_body_from_the_library_it_started_against_is_stored() {
    let _guard = serial_global_state();
    let _dir = init_global_engine();

    let before = bodies_stored();
    crate::runtime::block_on(store_body(
        crate::persistence::engine_install(),
        "fixture",
        String::new(),
        |engine| engine.set_athlete_profile("{}"),
    ));

    assert!(bodies_stored() > before, "the write did not land");
}

/// Scenario: interval bodies were fetched only by the detail screen, the
/// first time it was opened, so an activity never opened online showed no
/// lap table offline and nothing said the laps had simply never been
/// downloaded.
///
/// Expected behaviour: one sync step pulls the body of every activity that
/// has none, and an activity already carrying one is not asked for again.
mod interval_bodies {
    use super::*;
    use crate::net::governor::{Governor, NoopPolicy};
    use crate::persistence::with_persistent_engine;
    use crate::types::ActivityMetrics;

    fn transport_to(base: String) -> Transport {
        let gov = Arc::new(Governor::new(1000, Box::new(NoopPolicy)));
        Transport::with_governor(base, AuthMethod::ApiKey("k"), gov).expect("transport")
    }

    fn metric(id: &str) -> ActivityMetrics {
        ActivityMetrics {
            activity_id: id.to_string(),
            name: id.to_string(),
            date: 1_700_000_000,
            distance: 1000.0,
            moving_time: 600,
            elapsed_time: 600,
            elevation_gain: 0.0,
            avg_hr: None,
            avg_power: None,
            sport_type: "Ride".to_string(),
            training_load: None,
            ftp: None,
            power_zone_times: None,
            hr_zone_times: None,
        }
    }

    fn library_of(ids: &[&str]) {
        let metrics = ids.iter().map(|id| metric(id)).collect::<Vec<_>>();
        with_persistent_engine(move |engine| {
            engine.set_activity_metrics(metrics).expect("store metrics");
            crate::persistence::ride_sources::hold_stored_rides(&engine.db);
        })
        .expect("engine");
    }

    fn stored(id: &str) -> Option<String> {
        with_persistent_engine(|engine| engine.get_interval_body(id))
            .expect("engine")
            .expect("read")
    }

    /// The sweep is a step of the run, not a helper nothing calls: before
    /// this, `perform_sync` had no interval step at all and the body
    /// arrived only when the detail screen asked for it.
    #[test]
    fn a_sync_leaves_no_activity_without_its_interval_body() {
        let _guard = serial_global_state();
        let _dir = init_global_engine();
        library_of(&["a1"]);

        let server = MockServer::start();
        server.mock(|when, then| {
            when.method(GET)
                .path("/athlete/i1/activities/a1")
                .query_param("intervals", "true");
            then.status(200)
                .json_body(json!([{"id": "a1", "icu_intervals": [{"type": "WORK"}]}]));
        });
        server.mock(|when, then| {
            when.method(GET);
            then.status(200).json_body(json!([]));
        });

        let svc = SyncService::new();
        svc.set_credentials(AuthKind::ApiKey, "secret".into(), "i1".into());
        assert!(svc.try_begin());
        crate::runtime::block_on(perform_sync(
            &svc,
            crate::persistence::engine_install(),
            transport_to(server.base_url()),
            "i1".into(),
            false,
        ));

        assert!(
            stored("a1").is_some(),
            "the run finished with an activity whose laps were never downloaded"
        );
        restore_service();
    }
}

/// Scenario: the curve is cached verbatim under `(kind, sport, days, gap)`
/// and every screen fetched its own window the first time it was opened,
/// so a range the athlete never visited online read as "No power data"
/// offline. Best Efforts All-time is the clearest case: the all-time window
/// is one nothing else ever asks for.
///
/// Expected behaviour: one sync step fills the keys the screens read for
/// every sport family present, including the Run gap variant.
mod curves {
    use super::*;
    use crate::net::governor::{Governor, NoopPolicy};
    use crate::persistence::bodies::CurveKind;
    use crate::persistence::with_persistent_engine;
    use crate::types::ActivityMetrics;

    fn transport_to(base: String) -> Transport {
        let gov = Arc::new(Governor::new(1000, Box::new(NoopPolicy)));
        Transport::with_governor(base, AuthMethod::ApiKey("k"), gov).expect("transport")
    }

    fn metric(id: &str, sport: &str) -> ActivityMetrics {
        ActivityMetrics {
            activity_id: id.to_string(),
            name: format!("{} {}", sport, id),
            date: 1_700_000_000,
            distance: 1000.0,
            moving_time: 600,
            elapsed_time: 600,
            elevation_gain: 0.0,
            avg_hr: None,
            avg_power: None,
            sport_type: sport.to_string(),
            training_load: None,
            ftp: None,
            power_zone_times: None,
            hr_zone_times: None,
        }
    }

    fn library_of(sports: &[&str]) {
        let metrics = sports
            .iter()
            .enumerate()
            .map(|(i, sport)| metric(&format!("a{i}"), sport))
            .collect::<Vec<_>>();
        with_persistent_engine(move |engine| {
            engine.set_activity_metrics(metrics).expect("store metrics");
            crate::persistence::ride_sources::hold_stored_rides(&engine.db);
        })
        .expect("engine");
    }

    fn stored(kind: CurveKind, sport: &str, days: i64, gap: bool) -> Option<String> {
        with_persistent_engine(|engine| engine.get_stored_curve(kind, sport, days, gap))
            .expect("engine")
            .expect("read")
            .map(|curve| curve.raw)
    }

    fn never_cancelled() -> impl Fn() -> bool + Sync {
        || false
    }

    #[test]
    fn a_synced_run_curve_records_one_snapshot_on_its_end_date() {
        let _guard = serial_global_state();
        let _dir = init_global_engine();
        library_of(&["Run"]);

        let server = MockServer::start();
        server.mock(|when, then| {
            when.method(GET)
                .path("/athlete/i1/pace-curves.json")
                .query_param("curves", "7d,30d,42d,90d,180d,365d,all");
            then.status(200).json_body(json!({"list": [{
                "id": "42d",
                "end_date_local": "2026-08-20T18:30:00",
                "days": 42,
                "paceModels": [{"type": "CS", "criticalSpeed": 4.2,
                                "dPrime": 180, "r2": 0.97}]
            }]}));
        });
        server.mock(|when, then| {
            when.method(GET);
            then.status(200).json_body(json!({"list": []}));
        });

        let transport = transport_to(server.base_url());
        for _ in 0..2 {
            crate::runtime::block_on(sync_curves(
                crate::persistence::engine_install(),
                &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
                &never_cancelled(),
            ))
            .expect("the sweep");
        }

        with_persistent_engine(|engine| {
            let (count, date, speed, d_prime, r2): (i64, i64, f64, f64, f64) = engine
                .db
                .query_row(
                    "SELECT COUNT(*), date, critical_speed, d_prime, r2
                     FROM pace_history WHERE sport_type = 'Run' AND window_days = 42",
                    [],
                    |row| {
                        Ok((
                            row.get(0)?,
                            row.get(1)?,
                            row.get(2)?,
                            row.get(3)?,
                            row.get(4)?,
                        ))
                    },
                )
                .expect("snapshot");
            assert_eq!(count, 1);
            assert_eq!(date, 1_787_184_000);
            assert_eq!((speed, d_prime, r2), (4.2, 180.0, 0.97));
            assert_eq!(engine.get_pace_trend("Run").latest_pace, Some(4.2));
        })
        .expect("engine");
        restore_service();
    }

    #[test]
    fn variant_sports_sync_canonical_pace_snapshots() {
        let _guard = serial_global_state();
        let _dir = init_global_engine();
        library_of(&["TrailRun", "OpenWaterSwim"]);

        let server = MockServer::start();
        server.mock(|when, then| {
            when.method(GET)
                .path("/athlete/i1/pace-curves.json")
                .query_param("curves", "7d,30d,42d,90d,180d,365d,all");
            then.status(200).json_body(json!({"list": [{
                "id": "42d",
                "end_date_local": "2026-08-20T18:30:00",
                "days": 42,
                "paceModels": [{"type": "CS", "criticalSpeed": 4.2,
                                "dPrime": 180, "r2": 0.97}]
            }]}));
        });
        server.mock(|when, then| {
            when.method(GET);
            then.status(200).json_body(json!({"list": []}));
        });

        crate::runtime::block_on(sync_curves(
            crate::persistence::engine_install(),
            &crate::net::intervals::IntervalsSession::new(transport_to(server.base_url()), "i1"),
            &never_cancelled(),
        ))
        .expect("variant sweep");

        with_persistent_engine(|engine| {
            for sport in ["Run", "Swim"] {
                let count: i64 = engine
                    .db
                    .query_row(
                        "SELECT COUNT(*) FROM pace_history
                         WHERE sport_type = ?1 AND window_days = 42",
                        [sport],
                        |row| row.get(0),
                    )
                    .expect("snapshot count");
                assert_eq!(count, 1, "{sport} variant must leave one snapshot");
            }
        })
        .expect("engine");
        restore_service();
    }

    fn day(text: &str) -> chrono::NaiveDate {
        chrono::NaiveDate::parse_from_str(text, "%Y-%m-%d").expect("date")
    }

    /// An activity of `sport` starting at noon local on `date`.
    fn on_day(id: &str, sport: &str, date: &str) -> ActivityMetrics {
        let mut row = metric(id, sport);
        row.date = start_date_to_timestamp(Some(&format!("{date}T12:00:00"))).expect("date");
        row
    }

    fn due(engine: &PersistentEngine, today: &str) -> Vec<(&'static str, bool, i64)> {
        curve_requests_on(engine, day(today))
            .expect("plan")
            .iter()
            .map(|(key, days)| (key.sport, key.gap, *days))
            .collect()
    }

    #[test]
    fn a_curve_never_fetched_is_always_requested() {
        let mut engine = PersistentEngine::in_memory().expect("engine");
        engine
            .set_activity_metrics(vec![on_day("a", "Ride", "2026-09-30")])
            .expect("metrics");
        assert_eq!(
            due(&engine, "2026-10-01")
                .iter()
                .filter(|(sport, ..)| *sport == "Ride")
                .count(),
            CURVE_DAYS.len()
        );
    }

    #[test]
    fn test_sync_curves_refreshes_a_window_an_activity_left_and_then_settles() {
        let _guard = serial_global_state();
        let _dir = init_global_engine();
        let today = chrono::Local::now().date_naive();
        let edge = (today - chrono::Duration::days(8)).to_string();
        let stored_edge = edge.clone();
        with_persistent_engine(move |engine| {
            engine
                .set_activity_metrics(vec![on_day("edge", "Ride", &stored_edge)])
                .expect("store metrics");
        })
        .expect("engine");

        let server = MockServer::start();
        let mut power = server.mock(|when, then| {
            when.method(GET)
                .path("/athlete/i1/power-curves.json")
                .query_param("type", "Ride");
            then.status(200).json_body(json!({"list": []}));
        });
        let transport = transport_to(server.base_url());
        let sync = || {
            crate::runtime::block_on(sync_curves(
                crate::persistence::engine_install(),
                &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
                &never_cancelled(),
            ))
        };

        sync().expect("first sweep");
        power.assert_calls(1);
        power.delete();

        // Two days later the 8-day-old activity has left the 7-day window
        // it was in at the fetch, and no other window moved.
        stored_so_far_ago(2 * 86_400);
        let mut failing = server.mock(|when, then| {
            when.method(GET)
                .path("/athlete/i1/power-curves.json")
                .query_param("type", "Ride")
                .query_param("curves", "7d,30d,42d,90d,180d,365d,all");
            then.status(500);
        });
        sync().expect_err("the refresh fails");
        assert!(failing.calls() >= 1, "the 7-day refresh was attempted");
        failing.delete();

        let refreshed = server.mock(|when, then| {
            when.method(GET)
                .path("/athlete/i1/power-curves.json")
                .query_param("type", "Ride");
            then.status(200).json_body(json!({"list": []}));
        });
        sync().expect("the failed refresh is still owed");
        refreshed.assert_calls(1);
        sync().expect("settled");
        refreshed.assert_calls(1);
        restore_service();
    }

    #[test]
    fn every_window_the_screens_can_ask_for_is_fetched_for_every_sport() {
        let _guard = serial_global_state();
        let _dir = init_global_engine();
        library_of(&["Ride", "Swim"]);

        let server = MockServer::start();
        let power = server.mock(|when, then| {
            when.method(GET).path("/athlete/i1/power-curves.json");
            then.status(200).json_body(json!({"list": []}));
        });
        let pace = server.mock(|when, then| {
            when.method(GET).path("/athlete/i1/pace-curves.json");
            then.status(200).json_body(json!({"list": []}));
        });

        let transport = transport_to(server.base_url());
        crate::runtime::block_on(sync_curves(
            crate::persistence::engine_install(),
            &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
            &never_cancelled(),
        ))
        .expect("the sweep");

        power.assert_calls(1);
        pace.assert_calls(1);

        assert!(
            stored(CurveKind::Power, "Ride", ALL_TIME_CURVE_DAYS, false).is_some(),
            "Best Efforts All-time is the window nothing else fetches"
        );
        assert!(stored(CurveKind::Pace, "Swim", 42, false).is_some());
        restore_service();
    }

    #[test]
    fn running_takes_the_gradient_adjusted_pace_as_a_row_of_its_own() {
        let _guard = serial_global_state();
        let _dir = init_global_engine();
        library_of(&["Run"]);

        let server = MockServer::start();
        let power = server.mock(|when, then| {
            when.method(GET).path("/athlete/i1/power-curves.json");
            then.status(200).json_body(json!({"list": []}));
        });
        let gap = server.mock(|when, then| {
            when.method(GET)
                .path("/athlete/i1/pace-curves.json")
                .query_param("gap", "true");
            then.status(200)
                .json_body(json!({"list": [{"id": "42d", "distance": [400], "values": [90]}]}));
        });
        server.mock(|when, then| {
            when.method(GET).path("/athlete/i1/pace-curves.json");
            then.status(200).json_body(json!({"list": []}));
        });

        let transport = transport_to(server.base_url());
        crate::runtime::block_on(sync_curves(
            crate::persistence::engine_install(),
            &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
            &never_cancelled(),
        ))
        .expect("the sweep");

        gap.assert_calls(1);
        power.assert_calls(0);
        assert!(
            stored(CurveKind::Pace, "Run", 42, true).is_some(),
            "the gap row is separate, and a switch flipped offline reads it"
        );
        assert!(stored(CurveKind::Pace, "Run", 42, false).is_some());
        restore_service();
    }

    #[test]
    fn test_sync_curves_fetches_ride_power_for_virtual_ride() {
        let _guard = serial_global_state();
        let _dir = init_global_engine();
        library_of(&["VirtualRide", "GravelRide", "Walk", "WeightTraining"]);

        let server = MockServer::start();
        let power = server.mock(|when, then| {
            when.method(GET)
                .path("/athlete/i1/power-curves.json")
                .query_param("type", "Ride");
            then.status(200).json_body(json!({"list": []}));
        });
        let pace = server.mock(|when, then| {
            when.method(GET).path("/athlete/i1/pace-curves.json");
            then.status(200).json_body(json!({"list": []}));
        });

        let transport = transport_to(server.base_url());
        crate::runtime::block_on(sync_curves(
            crate::persistence::engine_install(),
            &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
            &never_cancelled(),
        ))
        .expect("the sweep");

        power.assert_calls(1);
        pace.assert_calls(0);
        assert!(stored(CurveKind::Power, "Ride", ALL_TIME_CURVE_DAYS, false).is_some());
        restore_service();
    }

    /// Store an activity the way a page write does, metrics and body
    /// together, so its body's `updated_at` is when it arrived here.
    fn arrive(id: &str, sport: &str, date: i64) {
        let mut row = metric(id, sport);
        row.date = date;
        let id = id.to_string();
        with_persistent_engine(move |engine| {
            engine
                .set_activity_metrics(vec![row])
                .expect("store metrics");
            engine
                .upsert_activity_bodies(&[(id, date, "{}".to_string())])
                .expect("store body");
        })
        .expect("engine");
    }

    /// Move every stored curve's fetch and every stored body's arrival
    /// back, as if all of it happened that long before now. Answers the
    /// 42-day Ride power curve's fetch after the move.
    fn stored_so_far_ago(secs: i64) -> i64 {
        with_persistent_engine(move |engine| {
            for table in ["curve_bodies", "activity_bodies"] {
                engine
                    .db
                    .execute(
                        &format!("UPDATE {table} SET updated_at = updated_at - ?1"),
                        [secs],
                    )
                    .expect("move back");
            }
            engine
                .get_stored_curve(CurveKind::Power, "Ride", 42, false)
                .expect("read curve")
                .expect("stored curve")
                .fetched_at as i64
        })
        .expect("engine")
    }

    #[test]
    fn a_reprocessed_activity_refetches_its_family() {
        let _guard = serial_global_state();
        let _dir = init_global_engine();
        arrive("ride", "Ride", 1_700_000_000);

        let server = MockServer::start();
        let power = server.mock(|when, then| {
            when.method(GET)
                .path("/athlete/i1/power-curves.json")
                .query_param("type", "Ride");
            then.status(200).json_body(json!({"list": []}));
        });
        let transport = transport_to(server.base_url());
        let sync = || {
            crate::runtime::block_on(sync_curves(
                crate::persistence::engine_install(),
                &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
                &never_cancelled(),
            ))
            .expect("the sweep");
        };

        sync();
        power.assert_calls(1);

        // Its `icu_sync_date` moved, so the page write stores the same
        // activity again under its old start time.
        stored_so_far_ago(60);
        sync();
        power.assert_calls(1);
        arrive("ride", "Ride", 1_700_000_000);
        sync();
        power.assert_calls(2);
        restore_service();
    }

    /// Store an activity the census can name, as the page write and the
    /// track write leave one: metrics, body and an `activities` row
    /// carrying its intervals.icu id.
    fn arrive_upstream(id: &str, sport: &str) {
        arrive(id, sport, 1_700_000_000);
        let (id, sport) = (id.to_string(), sport.to_string());
        with_persistent_engine(move |engine| {
            crate::persistence::library_sources::add(
                &engine.db,
                crate::persistence::library_sources::FfiSourceKind::Intervals,
                None,
                None,
                1,
            )
            .unwrap();
            engine
                .db
                .execute(
                    "INSERT INTO activities
                     (id, sport_type, min_lat, max_lat, min_lng, max_lng, start_date)
                     VALUES (?1, ?2, 0, 0, 0, 0, 1700000000)",
                    rusqlite::params![id, sport],
                )
                .expect("store track row");
            crate::persistence::ride_sources::link_intervals(&engine.db, &id, &id, 0)
                .expect("link");
        })
        .expect("engine");
    }

    fn reconcile(census: &[&str]) -> Vec<String> {
        let census = census.iter().map(|id| id.to_string()).collect::<Vec<_>>();
        with_persistent_engine(move |engine| engine.reconcile_against_census(&census, "2099-01-01"))
            .expect("engine")
    }

    /// Scenario: the athlete deletes a ride with a bogus power spike on
    /// intervals.icu. The census removes it here, but a removal only
    /// lowers the family's newest arrival, so the sweep kept the stored
    /// curve, spike and all, until another ride arrived.
    ///
    /// Expected behaviour: the removal refetches its own family's curves
    /// once, and leaves every other family's alone.
    #[test]
    fn an_activity_removed_upstream_refetches_its_family() {
        let _guard = serial_global_state();
        let _dir = init_global_engine();
        arrive_upstream("kept", "Ride");
        arrive_upstream("gone", "VirtualRide");
        arrive_upstream("run", "Run");

        let server = MockServer::start();
        let power = server.mock(|when, then| {
            when.method(GET)
                .path("/athlete/i1/power-curves.json")
                .query_param("type", "Ride");
            then.status(200).json_body(json!({"list": []}));
        });
        let pace = server.mock(|when, then| {
            when.method(GET).path("/athlete/i1/pace-curves.json");
            then.status(200).json_body(json!({"list": []}));
        });
        let transport = transport_to(server.base_url());
        let sync = || {
            crate::runtime::block_on(sync_curves(
                crate::persistence::engine_install(),
                &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
                &never_cancelled(),
            ))
            .expect("the sweep");
        };

        sync();
        power.assert_calls(1);
        pace.assert_calls(2);

        stored_so_far_ago(60);
        assert_eq!(reconcile(&["kept", "run"]), vec!["gone".to_string()]);
        sync();
        power.assert_calls(2);
        pace.assert_calls(2);
        sync();
        power.assert_calls(2);
        restore_service();
    }
}
