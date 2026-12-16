//! Fetch and store the activities restored records name.
//!
//! A restore persists the ids it still needs, and every sync works that list
//! as its own step, so an import made offline, or killed part way, carries on
//! at the next sync. A 404 and a record with no start date this app can read
//! are final and leave the list; any other failure keeps the id owed for the
//! next pass.

use crate::net::Source;
use crate::net::record_dependency_fetch::{FetchedRecordActivity, fetch_one_record_activity};
use crate::net::transport::NetError;
use crate::persistence::PersistentEngine;

use crate::net::intervals::activity_metrics_row;
use crate::net::sync::{start_date_to_timestamp, still_signed_in};
use crate::observer::{self, Announcement};

/// The sync step: fetch every owed activity, then retry the records waiting
/// on them. Any failure but a rejected credential keeps its id owed for the
/// next sync and is not the sync's failure: one old activity the server keeps
/// failing on must not mark every sync after it failed, nor hold back the ids
/// after it in the list. A failed store is a failed fetch for this purpose,
/// since the store is the same kind of per-activity work. A 401 is returned,
/// so the sync's credential latch sees it.
pub(crate) async fn fetch_owed_record_activities(
    install: u64,
    source: &impl Source,
    cancelled: &(dyn Fn() -> bool + Sync),
    progress: &(dyn Fn(u32, u32) + Sync),
) -> Result<(), NetError> {
    let athlete_id = source.account();
    let owner = athlete_id.to_string();
    let owed = crate::persistence::with_persistent_engine_blocking_for(install, move |engine| {
        let library_owner = crate::persistence::library::identity::account_of(
            &engine.db,
            crate::persistence::library::sources::FfiSourceKind::Intervals,
        );
        // Another athlete's records never spend this athlete's requests, and a
        // library with no intervals.icu account holds none of this athlete's.
        if library_owner.is_none_or(|library_owner| library_owner != owner) {
            return Ok(Vec::new());
        }
        engine.owed_record_activities()
    })
    .await
    .ok_or(NetError::EngineClosed)?
    .map_err(NetError::Storage)?;
    if owed.is_empty() {
        // Nothing to fetch, but rows an earlier pass kept may since have
        // become rows that never place, and this is the pass that drops them.
        let restored = crate::persistence::with_persistent_engine_blocking_for(install, |engine| {
            engine.retry_record_restore()
        })
        .await
        .ok_or(NetError::EngineClosed)?
        .map_err(NetError::Storage)?;
        if restored.placed > 0 || restored.not_restored > 0 {
            observer::notify(Announcement::DetectionApplied);
        }
        return Ok(());
    }
    let mut fetched = 0u32;
    let count = u32::try_from(owed.len()).unwrap_or(u32::MAX);
    progress(0, count);
    // A sign-out ends the walk before the next request and before the next
    // store, as it ends every other walk on this athlete's credential. What
    // is still owed stays owed for the next signed-in sync.
    let signed_out = |fetched: u32| {
        if fetched > 0 {
            observer::notify(Announcement::ActivitiesStored);
        }
        Ok(())
    };
    for (index, activity_id) in owed.into_iter().enumerate() {
        if cancelled() {
            break;
        }
        if !still_signed_in(athlete_id) {
            return signed_out(fetched);
        }
        match fetch_one_record_activity(source, &activity_id).await {
            Ok(FetchedRecordActivity::Missing) => {
                let marked_id = activity_id.clone();
                let marked = crate::persistence::with_persistent_engine_blocking_for(
                    install,
                    move |engine| engine.mark_record_activity_unavailable(&marked_id),
                )
                .await
                .ok_or(NetError::EngineClosed)?;
                if let Err(error) = marked {
                    log::warn!(
                        "[Record restore] activity {activity_id} not marked unavailable, kept owed: {error}"
                    );
                }
            }
            Ok(found) => {
                if !still_signed_in(athlete_id) {
                    return signed_out(fetched);
                }
                let stored = crate::persistence::with_persistent_engine_blocking_for(
                    install,
                    move |engine| store_record_dependency(engine, found),
                )
                .await
                .ok_or(NetError::EngineClosed)?;
                match stored {
                    Ok(true) => fetched += 1,
                    Ok(false) => {}
                    Err(error) => {
                        log::warn!(
                            "[Record restore] activity {activity_id} not stored, kept owed: {error}"
                        );
                    }
                }
            }
            // Not an activity upstream has lost: the credential was refused,
            // and every id after this one would be refused the same way. The
            // sync's step loop confirms it against the profile and parks.
            Err(NetError::Unauthorized) => {
                if fetched > 0 {
                    observer::notify(Announcement::ActivitiesStored);
                }
                return Err(NetError::Unauthorized);
            }
            // A refusal speaks for every id after this one too. What is
            // still owed stays owed, and the sync resumes when it lifts.
            Err(error) if error.is_refusal() => {
                if fetched > 0 {
                    observer::notify(Announcement::ActivitiesStored);
                }
                return Err(error);
            }
            Err(error) => {
                log::warn!("[Record restore] activity {activity_id} fetch deferred: {error}");
            }
        }
        progress(u32::try_from(index + 1).unwrap_or(u32::MAX), count);
    }
    let restored = crate::persistence::with_persistent_engine_blocking_for(install, |engine| {
        engine.retry_record_restore()
    })
    .await
    .ok_or(NetError::EngineClosed)?
    .map_err(NetError::Storage)?;
    if fetched > 0 {
        observer::notify(Announcement::ActivitiesStored);
    }
    if restored.placed > 0 || restored.not_restored > 0 {
        observer::notify(Announcement::DetectionApplied);
    }
    Ok(())
}

/// Store a fetched dependency as an ordinary library activity. Returns whether
/// it was stored. A record with no start date this app can read is never
/// stored, and its id is marked unavailable: the same fetch would read the
/// same record, so keeping it owed would ask for it on every sync.
pub(crate) fn store_record_dependency(
    engine: &mut PersistentEngine,
    fetched: FetchedRecordActivity,
) -> Result<bool, String> {
    let FetchedRecordActivity::Found {
        record,
        body,
        points,
        series,
    } = fetched
    else {
        return Ok(false);
    };
    let Some(date) = start_date_to_timestamp(record.start_date_local.as_deref()) else {
        engine.mark_record_activity_unavailable(&record.id)?;
        log::warn!(
            "[Record restore] activity {} has no usable start date, marked unavailable",
            record.id
        );
        return Ok(false);
    };
    let sport = crate::sport::sport_or_unknown(record.activity_type.as_deref()).to_string();
    let source = crate::persistence::elevation_source_of(&points, series);
    engine
        .add_activity(record.id.clone(), points, sport)
        .map_err(|e| e.to_string())?;
    // The store resets the series to unknown, so it is recorded after.
    engine
        .record_elevation_source(&[(record.id.clone(), source)])
        .map_err(|e| e.to_string())?;
    engine
        .update_activity_metadata(
            &record.id,
            Some(date),
            record.name.as_deref(),
            record.distance,
            record.moving_time,
        )
        .map_err(|e| e.to_string())?;
    engine
        .upsert_activity_bodies(&[(record.id.clone(), date, body)])
        .map_err(|e| e.to_string())?;
    // Fetched from intervals.icu by this id, so the ride is linked by it.
    crate::persistence::ride_sources::link_intervals(
        &engine.db,
        &record.id,
        &record.id,
        crate::clock::Clock::now().now_seconds,
    )
    .map_err(|e| e.to_string())?;
    engine
        .set_activity_metrics(vec![activity_metrics_row(*record, date)])
        .map_err(|e| e.to_string())?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use httpmock::prelude::*;
    use serde_json::json;

    use crate::GpsPoint;
    use crate::net::Transport;
    use crate::net::governor::{AuthMethod, Governor, NoopPolicy};
    use crate::net::record_dependency_fetch::fetch_one_record_activity;
    use crate::persistence::PersistentEngine;

    use super::store_record_dependency;

    #[test]
    fn test_store_record_dependency_retries_dormant_pin_from_exact_track() {
        let dir = tempfile::tempdir().unwrap();
        let mut engine =
            PersistentEngine::new(dir.path().join("record.db").to_str().unwrap()).unwrap();
        engine.sign_in_for_test("i1").unwrap();
        let points: Vec<GpsPoint> = (0..80)
            .map(|i| GpsPoint::new(46.2 + f64::from(i) * 0.00009, 7.36 + f64::from(i) * 0.00011))
            .collect();
        let payload = json!({"version": 1, "entries": [{
            "table": "section_pins",
            "values": {"section_id": "foreign-id", "version": 7},
            "ground": {"rep_activity_id": "old-ride", "rep_start_index": 10,
                "rep_end_index": 40, "point_count": 80,
                "polyline_json": serde_json::to_string(&points[10..40]).unwrap()}
        }]});
        let pending = engine.restore_record_json(&payload.to_string()).unwrap();
        assert_eq!(pending.missing_activity_ids, ["old-ride"]);
        engine.db.execute("INSERT INTO sections (id, section_type, sport_type, polyline_json, distance_meters) VALUES ('local-id', 'auto', 'Ride', ?1, 1000)", [serde_json::to_string(&points[10..40]).unwrap()]).unwrap();

        let server = MockServer::start();
        server.mock(|when, then| {
            when.method(GET).path("/activity/old-ride");
            then.status(200).json_body(json!({"id": "old-ride", "type": "Ride", "start_date_local": "2024-01-01T10:00:00"}));
        });
        server.mock(|when, then| {
            when.method(GET).path("/activity/old-ride/streams.json");
            then.status(200).json_body(json!([{
                "type": "latlng",
                "data": points.iter().map(|p| p.latitude).collect::<Vec<_>>(),
                "data2": points.iter().map(|p| p.longitude).collect::<Vec<_>>()
            }]));
        });
        let governor = Arc::new(Governor::new(1000, Box::new(NoopPolicy)));
        let transport =
            Transport::with_governor(server.base_url(), AuthMethod::ApiKey("test"), governor)
                .unwrap();
        let fetched = crate::runtime::block_on(fetch_one_record_activity(
            &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
            "old-ride",
        ))
        .unwrap();
        store_record_dependency(&mut engine, fetched).unwrap();
        let placed = engine.retry_record_restore().unwrap();
        assert_eq!(placed.placed, 1);
        // An exact version is stored as its range of the fetched ride, so the
        // line reads back as that range of the stored track.
        let line = engine.section_geometry_polyline("local-id", 7).unwrap();
        let track = engine.get_gps_track("old-ride").unwrap();
        assert_eq!(line, track[10..40]);
    }

    fn owed_pin(activity_id: &str) -> serde_json::Value {
        json!({"table": "section_pins",
            "values": {"section_id": format!("pin-{activity_id}"), "version": 1},
            "ground": {"rep_activity_id": activity_id, "rep_start_index": 0,
                "rep_end_index": 10, "point_count": 80, "polyline_json": null}})
    }

    #[test]
    fn test_ride_stored_without_its_metrics_stays_owed() {
        let dir = tempfile::tempdir().unwrap();
        let mut engine =
            PersistentEngine::new(dir.path().join("half.db").to_str().unwrap()).unwrap();
        engine.sign_in_for_test("i1").unwrap();
        let points: Vec<GpsPoint> = (0..80)
            .map(|i| GpsPoint::new(46.2 + f64::from(i) * 0.00009, 7.36 + f64::from(i) * 0.00011))
            .collect();
        engine
            .restore_record_json(
                &json!({"version": 1, "entries": [owed_pin("half-ride")]}).to_string(),
            )
            .unwrap();
        assert_eq!(engine.owed_record_activities().unwrap(), ["half-ride"]);

        // The store was interrupted after the track write, before the metrics.
        engine
            .add_activity("half-ride".to_string(), points, "Ride".to_string())
            .unwrap();
        assert_eq!(engine.owed_record_activities().unwrap(), ["half-ride"]);

        let row = crate::ActivityMetrics {
            activity_id: "half-ride".to_string(),
            ..Default::default()
        };
        engine.set_activity_metrics(vec![row]).unwrap();
        assert!(engine.owed_record_activities().unwrap().is_empty());
    }

    fn mock_found<'a>(server: &'a MockServer, id: &str, points: &[GpsPoint]) -> httpmock::Mock<'a> {
        server.mock(|when, then| {
            when.method(GET)
                .path(format!("/activity/{id}/streams.json"));
            then.status(200).json_body(json!([{
                "type": "latlng",
                "data": points.iter().map(|p| p.latitude).collect::<Vec<_>>(),
                "data2": points.iter().map(|p| p.longitude).collect::<Vec<_>>()
            }]));
        });
        server.mock(|when, then| {
            when.method(GET).path(format!("/activity/{id}"));
            then.status(200).json_body(
                json!({"id": id, "type": "Ride", "start_date_local": "2024-01-01T10:00:00"}),
            );
        })
    }

    #[test]
    fn test_owed_fetch_retries_a_transient_failure_and_never_a_404() {
        let _serial = crate::test_globals::serial_global_state();
        let _dir = crate::test_globals::init_global_engine("owed.db");
        crate::net::sync::set_credentials_from_native("api_key", "test", "i1").expect("credential");
        crate::persistence::with_persistent_engine(|e| e.sign_in_for_test("i1").unwrap()).unwrap();
        let points: Vec<GpsPoint> = (0..80)
            .map(|i| GpsPoint::new(46.2 + f64::from(i) * 0.00009, 7.36 + f64::from(i) * 0.00011))
            .collect();
        let payload = json!({"version": 1, "entries":
            [owed_pin("found-ride"), owed_pin("gone-ride"), owed_pin("flaky-ride")]});
        crate::persistence::with_persistent_engine(|engine| {
            engine.restore_record_json(&payload.to_string()).unwrap();
            assert_eq!(
                engine.owed_record_activities().unwrap(),
                ["flaky-ride", "found-ride", "gone-ride"]
            );
        })
        .unwrap();
        let install = crate::persistence::engine_install();
        let governor = Arc::new(Governor::new(1000, Box::new(NoopPolicy)));

        let server = MockServer::start();
        mock_found(&server, "found-ride", &points);
        let gone = server.mock(|when, then| {
            when.method(GET).path("/activity/gone-ride");
            then.status(404);
        });
        let mut flaky = server.mock(|when, then| {
            when.method(GET).path("/activity/flaky-ride");
            then.status(500);
        });
        let transport =
            Transport::with_governor(server.base_url(), AuthMethod::ApiKey("test"), governor)
                .unwrap();
        let first = crate::runtime::block_on(super::fetch_owed_record_activities(
            install,
            &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
            &|| false,
            &|_, _| {},
        ));
        assert!(
            first.is_ok(),
            "one failing activity is not the sync's failure"
        );
        crate::persistence::with_persistent_engine(|engine| {
            assert_eq!(engine.owed_record_activities().unwrap(), ["flaky-ride"]);
            let reasons: Vec<String> = engine
                .unplaced_records()
                .unwrap()
                .into_iter()
                .map(|record| record.reason)
                .collect();
            assert!(reasons.contains(&"activity_unavailable".to_string()));
            assert!(reasons.contains(&"activity_pending".to_string()));
        })
        .unwrap();

        flaky.delete();
        mock_found(&server, "flaky-ride", &points);
        let second = crate::runtime::block_on(super::fetch_owed_record_activities(
            install,
            &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
            &|| false,
            &|_, _| {},
        ));
        assert!(second.is_ok());
        gone.assert_calls(1);
        crate::persistence::with_persistent_engine(|engine| {
            assert!(engine.owed_record_activities().unwrap().is_empty());
            assert!(engine.has_activity("flaky-ride"));
            assert!(!engine.has_activity("gone-ride"));
        })
        .unwrap();
        crate::net::sync::clear_test_credentials();
        // Delivered on the announce thread: drained under the serial lock so
        // the next test's observer does not hear this one's notices.
        crate::observer::flush();
    }

    /// Scenario: a restored record needs two old activities. Upstream returns
    /// the first with no start date this app can read, and the second is an
    /// ordinary activity.
    ///
    /// Expected behaviour: the undated activity is marked unavailable, the
    /// step succeeds, and the activity after it in the owed list is stored.
    #[test]
    fn test_owed_fetch_moves_past_an_undated_activity() {
        let _serial = crate::test_globals::serial_global_state();
        let _dir = crate::test_globals::init_global_engine("owed-undated.db");
        crate::net::sync::set_credentials_from_native("api_key", "test", "i1").expect("credential");
        crate::persistence::with_persistent_engine(|e| e.sign_in_for_test("i1").unwrap()).unwrap();
        let points: Vec<GpsPoint> = (0..80)
            .map(|i| GpsPoint::new(46.2 + f64::from(i) * 0.00009, 7.36 + f64::from(i) * 0.00011))
            .collect();
        let payload = json!({"version": 1, "entries":
            [owed_pin("a-undated-ride"), owed_pin("b-valid-ride")]});
        crate::persistence::with_persistent_engine(|engine| {
            engine.restore_record_json(&payload.to_string()).unwrap();
        })
        .unwrap();
        let install = crate::persistence::engine_install();
        let governor = Arc::new(Governor::new(1000, Box::new(NoopPolicy)));

        let server = MockServer::start();
        server.mock(|when, then| {
            when.method(GET).path("/activity/a-undated-ride");
            then.status(200)
                .json_body(json!({"id": "a-undated-ride", "type": "Ride"}));
        });
        server.mock(|when, then| {
            when.method(GET)
                .path("/activity/a-undated-ride/streams.json");
            then.status(200).json_body(json!([{
                "type": "latlng",
                "data": points.iter().map(|p| p.latitude).collect::<Vec<_>>(),
                "data2": points.iter().map(|p| p.longitude).collect::<Vec<_>>()
            }]));
        });
        mock_found(&server, "b-valid-ride", &points);
        let transport =
            Transport::with_governor(server.base_url(), AuthMethod::ApiKey("test"), governor)
                .unwrap();
        let outcome = crate::runtime::block_on(super::fetch_owed_record_activities(
            install,
            &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
            &|| false,
            &|_, _| {},
        ));
        assert!(
            outcome.is_ok(),
            "one undated activity is not the sync's failure: {outcome:?}"
        );
        crate::persistence::with_persistent_engine(|engine| {
            assert!(engine.owed_record_activities().unwrap().is_empty());
            assert!(engine.has_activity("b-valid-ride"));
            assert!(!engine.has_activity("a-undated-ride"));
        })
        .unwrap();
        crate::net::sync::clear_test_credentials();
        crate::observer::flush();
    }

    /// Scenario: the store refuses one fetched activity, because a write
    /// fails, and the activity after it stores.
    ///
    /// Expected behaviour: the refused id stays owed for the next sync, the
    /// step succeeds, and the id after it is stored.
    #[test]
    fn test_owed_fetch_keeps_a_refused_store_owed_and_moves_on() {
        let _serial = crate::test_globals::serial_global_state();
        let _dir = crate::test_globals::init_global_engine("owed-refused.db");
        crate::net::sync::set_credentials_from_native("api_key", "test", "i1").expect("credential");
        crate::persistence::with_persistent_engine(|e| e.sign_in_for_test("i1").unwrap()).unwrap();
        let points: Vec<GpsPoint> = (0..80)
            .map(|i| GpsPoint::new(46.2 + f64::from(i) * 0.00009, 7.36 + f64::from(i) * 0.00011))
            .collect();
        let payload = json!({"version": 1, "entries":
            [owed_pin("a-refused-ride"), owed_pin("b-valid-ride")]});
        crate::persistence::with_persistent_engine(|engine| {
            engine.restore_record_json(&payload.to_string()).unwrap();
            engine
                .db
                .execute_batch(
                    "CREATE TRIGGER refuse_a_store BEFORE INSERT ON activities
                     WHEN NEW.id = 'a-refused-ride'
                     BEGIN SELECT RAISE(ABORT, 'injected write failure'); END;",
                )
                .unwrap();
        })
        .unwrap();
        let install = crate::persistence::engine_install();
        let governor = Arc::new(Governor::new(1000, Box::new(NoopPolicy)));

        let server = MockServer::start();
        mock_found(&server, "a-refused-ride", &points);
        mock_found(&server, "b-valid-ride", &points);
        let transport =
            Transport::with_governor(server.base_url(), AuthMethod::ApiKey("test"), governor)
                .unwrap();
        let outcome = crate::runtime::block_on(super::fetch_owed_record_activities(
            install,
            &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
            &|| false,
            &|_, _| {},
        ));
        assert!(
            outcome.is_ok(),
            "one refused store is not the sync's failure: {outcome:?}"
        );
        crate::persistence::with_persistent_engine(|engine| {
            assert_eq!(engine.owed_record_activities().unwrap(), ["a-refused-ride"]);
            assert!(engine.has_activity("b-valid-ride"));
            assert!(!engine.has_activity("a-refused-ride"));
            engine
                .db
                .execute_batch("DROP TRIGGER refuse_a_store")
                .unwrap();
        })
        .unwrap();
        crate::net::sync::clear_test_credentials();
        crate::observer::flush();
    }

    /// Scenario: a fetched activity names no start date this app can read.
    ///
    /// Expected behaviour: nothing is stored and the call reports that, rather
    /// than failing the walk.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_store_record_dependency_declines_an_undated_activity() {
        let dir = tempfile::tempdir().unwrap();
        let mut engine =
            PersistentEngine::new(dir.path().join("undated.db").to_str().unwrap()).unwrap();
        let record: crate::net::intervals::wire::ActivityRecord = serde_json::from_value(json!({
            "id": "undated-ride", "type": "Ride"
        }))
        .unwrap();
        let points: Vec<GpsPoint> = (0..20)
            .map(|i| GpsPoint::new(46.2 + f64::from(i) * 0.0001, 7.36))
            .collect();
        let fetched = crate::net::record_dependency_fetch::FetchedRecordActivity::Found {
            record: Box::new(record),
            body: "{}".to_string(),
            points,
            series: crate::persistence::ElevationSeries::Device,
        };

        assert!(!store_record_dependency(&mut engine, fetched).unwrap());
        assert!(!engine.has_activity("undated-ride"));
    }

    /// Scenario: an earlier build left history waiting that no section can
    /// take, and nothing is owed, so no fetch runs.
    ///
    /// Expected behaviour: the sync's step still reconsiders the waiting rows
    /// and gives up the ones that can never place.
    #[test]
    fn test_owed_step_with_nothing_owed_clears_rows_that_never_place() {
        let _serial = crate::test_globals::serial_global_state();
        let _dir = crate::test_globals::init_global_engine("owed-none.db");
        let held = json!([{
            "table": "section_history",
            "values": {"section_id": "gone-id", "at": "2025-01-01 00:00:00",
                "kind": "dissolved", "details": "{}"}
        }]);
        crate::persistence::with_persistent_engine(|engine| {
            engine
                .set_setting(
                    crate::persistence::record_restore::PENDING_KEY,
                    &held.to_string(),
                )
                .unwrap();
            assert_eq!(engine.unplaced_records().unwrap().len(), 1);
        })
        .unwrap();
        let server = MockServer::start();
        let governor = Arc::new(Governor::new(1000, Box::new(NoopPolicy)));
        let transport =
            Transport::with_governor(server.base_url(), AuthMethod::ApiKey("test"), governor)
                .unwrap();
        let outcome = crate::runtime::block_on(super::fetch_owed_record_activities(
            crate::persistence::engine_install(),
            &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
            &|| false,
            &|_, _| {},
        ));
        assert!(outcome.is_ok());
        crate::persistence::with_persistent_engine(|engine| {
            assert!(engine.unplaced_records().unwrap().is_empty());
            assert_eq!(engine.not_restored_history_count().unwrap(), 1);
        })
        .unwrap();
        crate::observer::flush();
    }

    #[test]
    fn test_owed_fetch_hands_a_rejected_credential_to_the_sync() {
        let _serial = crate::test_globals::serial_global_state();
        let _dir = crate::test_globals::init_global_engine("owed-401.db");
        crate::net::sync::set_credentials_from_native("api_key", "test", "i1").expect("credential");
        crate::persistence::with_persistent_engine(|e| e.sign_in_for_test("i1").unwrap()).unwrap();
        let payload = json!({"version": 1, "entries": [owed_pin("old-ride")]});
        crate::persistence::with_persistent_engine(|engine| {
            engine.restore_record_json(&payload.to_string()).unwrap();
        })
        .unwrap();
        let server = MockServer::start();
        server.mock(|when, then| {
            when.method(GET).path("/activity/old-ride");
            then.status(401);
        });
        let governor = Arc::new(Governor::new(1000, Box::new(NoopPolicy)));
        let transport =
            Transport::with_governor(server.base_url(), AuthMethod::ApiKey("test"), governor)
                .unwrap();
        let outcome = crate::runtime::block_on(super::fetch_owed_record_activities(
            crate::persistence::engine_install(),
            &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
            &|| false,
            &|_, _| {},
        ));
        assert!(matches!(
            outcome,
            Err(crate::net::transport::NetError::Unauthorized)
        ));
        crate::persistence::with_persistent_engine(|engine| {
            assert_eq!(engine.owed_record_activities().unwrap(), ["old-ride"]);
        })
        .unwrap();
        crate::net::sync::clear_test_credentials();
        crate::observer::flush();
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_missing_record_dependency_leaves_pin_pending() {
        let dir = tempfile::tempdir().unwrap();
        let mut engine =
            PersistentEngine::new(dir.path().join("missing.db").to_str().unwrap()).unwrap();
        engine.sign_in_for_test("i1").unwrap();
        let payload = json!({"version": 1, "entries": [{
            "table": "section_pins",
            "values": {"section_id": "foreign-id", "version": 7},
            "ground": {"rep_activity_id": "missing-ride", "rep_start_index": 0,
                "rep_end_index": 10, "point_count": 20, "polyline_json": null}
        }]});
        assert_eq!(
            engine
                .restore_record_json(&payload.to_string())
                .unwrap()
                .unplaced,
            1
        );
        let server = MockServer::start();
        server.mock(|when, then| {
            when.method(GET).path("/activity/missing-ride");
            then.status(404);
        });
        let governor = Arc::new(Governor::new(1000, Box::new(NoopPolicy)));
        let transport =
            Transport::with_governor(server.base_url(), AuthMethod::ApiKey("test"), governor)
                .unwrap();
        let fetched = crate::runtime::block_on(fetch_one_record_activity(
            &crate::net::intervals::IntervalsSession::new(transport.clone(), "i1"),
            "missing-ride",
        ))
        .unwrap();
        assert!(!store_record_dependency(&mut engine, fetched).unwrap());
        let result = engine.retry_record_restore().unwrap();
        assert_eq!(result.unplaced, 1);
        assert_eq!(result.missing_activity_ids, ["missing-ride"]);
    }

    /// Scenario: a restored record needs an activity the library lacks, and
    /// the fetch for it asks for the device altitude series alone.
    ///
    /// Expected behaviour: the stored track says its elevation is the device
    /// series, so a climb ranking does not read it as corrected.
    #[test]
    fn a_stored_dependency_records_the_series_of_its_elevation() {
        let dir = tempfile::tempdir().unwrap();
        let mut engine =
            PersistentEngine::new(dir.path().join("record.db").to_str().unwrap()).unwrap();
        let record: crate::net::intervals::wire::ActivityRecord = serde_json::from_value(json!({
            "id": "hill-ride", "type": "Ride", "start_date_local": "2024-01-01T10:00:00"
        }))
        .unwrap();
        let points: Vec<GpsPoint> = (0..20)
            .map(|i| GpsPoint::with_elevation(46.2 + f64::from(i) * 0.0001, 7.36, 600.0))
            .collect();
        let fetched = crate::net::record_dependency_fetch::FetchedRecordActivity::Found {
            record: Box::new(record),
            body: "{}".to_string(),
            points,
            series: crate::persistence::ElevationSeries::Device,
        };

        assert!(store_record_dependency(&mut engine, fetched).unwrap());

        assert_eq!(
            engine.elevation_source_of_track("hill-ride"),
            Some(crate::persistence::ELEVATION_SOURCE_DEVICE)
        );
    }
}

#[cfg(test)]
mod uploaded_recording_tests {
    use std::sync::Arc;

    use httpmock::prelude::*;
    use serde_json::json;

    use crate::GpsPoint;
    use crate::net::Transport;
    use crate::net::governor::{AuthMethod, Governor, NoopPolicy};
    use crate::persistence::PersistentEngine;
    use crate::persistence::record_backup::collect_record_payload;

    fn ride() -> Vec<GpsPoint> {
        (0..80)
            .map(|i| GpsPoint::new(46.2 + f64::from(i) * 0.00009, 7.36 + f64::from(i) * 0.00011))
            .collect()
    }

    fn pin_on(activity_id: &str, line: &[GpsPoint]) -> serde_json::Value {
        json!({"table": "section_pins",
            "values": {"section_id": format!("pin-{activity_id}"), "version": 3},
            "ground": {"rep_activity_id": activity_id, "rep_start_index": 10,
                "rep_end_index": 40, "point_count": 80,
                "polyline_json": serde_json::to_string(&line[10..40]).unwrap()}})
    }

    /// A record backup taken on the phone that recorded `local-recording-a`
    /// and uploaded it as `i9`, with a section pinned on that ride.
    fn backup_from_recording_phone(uploaded: bool) -> String {
        let dir = tempfile::tempdir().unwrap();
        let mut engine =
            PersistentEngine::new(dir.path().join("recorder.db").to_str().unwrap()).unwrap();
        engine
            .add_activity("local-recording-a".to_string(), ride(), "Ride".to_string())
            .unwrap();
        if uploaded {
            assert!(engine.record_upload("local-recording-a", "i9").unwrap());
        }
        let line = engine.get_gps_track("local-recording-a").unwrap();
        let placed = engine
            .restore_record_json(
                &json!({"version": 1, "entries": [pin_on("local-recording-a", &line)]}).to_string(),
            )
            .unwrap();
        assert_eq!(placed.placed, 1);
        serde_json::to_string(&collect_record_payload(&engine.db).unwrap()).unwrap()
    }

    fn transport(server: &MockServer) -> Transport {
        let governor = Arc::new(Governor::new(1000, Box::new(NoopPolicy)));
        Transport::with_governor(server.base_url(), AuthMethod::ApiKey("test"), governor).unwrap()
    }

    fn run_owed_step(server: &MockServer) {
        let outcome = crate::runtime::block_on(super::fetch_owed_record_activities(
            crate::persistence::engine_install(),
            &crate::net::intervals::IntervalsSession::new(transport(server), "i1"),
            &|| false,
            &|_, _| {},
        ));
        assert!(outcome.is_ok());
    }

    fn pinned_ride(engine: &PersistentEngine) -> Option<String> {
        engine
            .db
            .query_row(
                "SELECT g.rep_activity_id FROM section_pins p
                 JOIN section_geometry g ON g.section_id = p.section_id AND g.version = p.version",
                [],
                |row| row.get(0),
            )
            .ok()
    }

    fn mock_ride<'a>(server: &'a MockServer, id: &str) -> httpmock::Mock<'a> {
        let points = ride();
        server.mock(|when, then| {
            when.method(GET)
                .path(format!("/activity/{id}/streams.json"));
            then.status(200).json_body(json!([{
                "type": "latlng",
                "data": points.iter().map(|p| p.latitude).collect::<Vec<_>>(),
                "data2": points.iter().map(|p| p.longitude).collect::<Vec<_>>()
            }]));
        });
        server.mock(|when, then| {
            when.method(GET).path(format!("/activity/{id}"));
            then.status(200).json_body(
                json!({"id": id, "type": "Ride", "start_date_local": "2024-01-01T10:00:00"}),
            );
        })
    }

    /// Scenario: a ride recorded on the phone and uploaded carries a pinned
    /// section, the library is wiped, and the sync stores the ride under the
    /// server's id before the record backup is restored.
    ///
    /// Expected behaviour: the pin places on the ride the sync stored, and no
    /// request names the device key.
    #[test]
    fn a_restored_pin_on_an_uploaded_recording_places_on_the_synced_ride() {
        let _serial = crate::test_globals::serial_global_state();
        let _dir = crate::test_globals::init_global_engine("uploaded-synced.db");
        crate::net::sync::set_credentials_from_native("api_key", "test", "i1").expect("credential");
        crate::persistence::with_persistent_engine(|e| e.sign_in_for_test("i1").unwrap()).unwrap();
        let backup = backup_from_recording_phone(true);
        let server = MockServer::start();
        let any = server.mock(|when, then| {
            when.any_request();
            then.status(404);
        });
        crate::persistence::with_persistent_engine(|engine| {
            engine
                .add_activity("i9".to_string(), ride(), "Ride".to_string())
                .unwrap();
            engine.restore_record_json(&backup).unwrap();
        })
        .unwrap();

        run_owed_step(&server);

        any.assert_calls(0);
        crate::persistence::with_persistent_engine(|engine| {
            assert_eq!(pinned_ride(engine).as_deref(), Some("i9"));
            assert!(engine.owed_record_activities().unwrap().is_empty());
            assert!(engine.unplaced_records().unwrap().is_empty());
        })
        .unwrap();
        crate::net::sync::clear_test_credentials();
        crate::observer::flush();
    }

    /// Scenario: the same backup restored before the sync has stored the ride.
    ///
    /// Expected behaviour: the step fetches the ride by the server's id and the
    /// pin places on it.
    #[test]
    fn a_restored_pin_on_an_uploaded_recording_fetches_the_ride_by_its_server_id() {
        let _serial = crate::test_globals::serial_global_state();
        let _dir = crate::test_globals::init_global_engine("uploaded-owed.db");
        crate::net::sync::set_credentials_from_native("api_key", "test", "i1").expect("credential");
        crate::persistence::with_persistent_engine(|e| e.sign_in_for_test("i1").unwrap()).unwrap();
        let backup = backup_from_recording_phone(true);
        let server = MockServer::start();
        let detail = mock_ride(&server, "i9");
        let local = server.mock(|when, then| {
            when.method(GET).path_includes("local-recording-a");
            then.status(404);
        });
        crate::persistence::with_persistent_engine(|engine| {
            engine.restore_record_json(&backup).unwrap();
            assert_eq!(engine.owed_record_activities().unwrap(), ["i9"]);
        })
        .unwrap();

        run_owed_step(&server);

        detail.assert_calls(1);
        local.assert_calls(0);
        crate::persistence::with_persistent_engine(|engine| {
            assert_eq!(pinned_ride(engine).as_deref(), Some("i9"));
            assert_eq!(
                crate::persistence::ride_sources::intervals_ref_of(&engine.db, "i9").as_deref(),
                Some("i9")
            );
        })
        .unwrap();
        crate::net::sync::clear_test_credentials();
        crate::observer::flush();
    }

    /// Scenario: the recording was never uploaded, or the record names a
    /// seeded demo ride, so the server has no id for it.
    ///
    /// Expected behaviour: the record waits as unavailable and no request is
    /// spent learning that.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_restored_record_on_a_ride_the_server_cannot_name_spends_no_request() {
        let _serial = crate::test_globals::serial_global_state();
        let _dir = crate::test_globals::init_global_engine("never-uploaded.db");
        crate::net::sync::set_credentials_from_native("api_key", "test", "i1").expect("credential");
        crate::persistence::with_persistent_engine(|e| e.sign_in_for_test("i1").unwrap()).unwrap();
        let backup = backup_from_recording_phone(false);
        let line = ride();
        let demo = json!({"version": 1, "entries": [pin_on("demo-test-0", &line)]});
        let server = MockServer::start();
        let any = server.mock(|when, then| {
            when.any_request();
            then.status(404);
        });
        crate::persistence::with_persistent_engine(|engine| {
            engine.restore_record_json(&backup).unwrap();
            engine.restore_record_json(&demo.to_string()).unwrap();
            assert!(engine.owed_record_activities().unwrap().is_empty());
        })
        .unwrap();

        run_owed_step(&server);

        any.assert_calls(0);
        crate::persistence::with_persistent_engine(|engine| {
            // A recorded ride may still arrive with the files after the record,
            // so it is given up once a detect has settled.
            engine.settle_record_restore().unwrap();
            let waiting: Vec<(String, String)> = engine
                .unplaced_records()
                .unwrap()
                .into_iter()
                .map(|record| (record.kind, record.reason))
                .collect();
            // The recording's pinned section travels with its pin.
            assert_eq!(
                waiting,
                ["sections", "section_pins", "section_pins"]
                    .map(|kind| (kind.to_string(), "activity_unavailable".to_string()))
            );
        })
        .unwrap();
        crate::net::sync::clear_test_credentials();
        crate::observer::flush();
    }
}
