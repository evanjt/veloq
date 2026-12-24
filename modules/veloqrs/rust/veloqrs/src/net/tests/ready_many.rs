//! Scenario: an athlete's library holds activities whose downloads failed,
//! and the link asks for them to be fetched again as one job.
//!
//! Expected behaviour: each activity is readied in turn; one that fails keeps
//! its recorded fault and the rest lose theirs; a second start while one runs
//! is refused; a stop leaves the activities after it untouched.

use super::*;
use crate::net::governor::{AuthMethod, Governor, NoopPolicy};
use crate::net::transport::Transport;
use crate::persistence::{activity_sync_failures, with_persistent_engine};
use crate::test_globals::serial_global_state;
use crate::types::ActivityMetrics;
use httpmock::prelude::*;
use serde_json::json;
use std::sync::Arc;

const IDS: [&str; 3] = ["r0", "r1", "r2"];

fn source_for(server: &MockServer) -> crate::net::LiveSource {
    let governor = Arc::new(Governor::new(1000, Box::new(NoopPolicy)));
    let transport = Transport::with_governor(server.base_url(), AuthMethod::ApiKey("k"), governor)
        .expect("transport");
    crate::net::live_source(transport, "i1".to_string())
}

fn ids() -> Vec<String> {
    IDS.iter().map(|id| (*id).to_string()).collect()
}

/// A library holding `IDS`, each carrying a recorded fault.
fn faulted_library() {
    let metrics = IDS
        .iter()
        .enumerate()
        .map(|(index, id)| ActivityMetrics {
            activity_id: (*id).to_string(),
            name: (*id).to_string(),
            date: 1_700_000_000 - index as i64 * 86_400,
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
        })
        .collect::<Vec<_>>();
    with_persistent_engine(move |engine| {
        engine.set_activity_metrics(metrics).expect("store metrics");
        crate::persistence::ride_sources::hold_stored_rides(&engine.db);
        for id in IDS {
            activity_sync_failures::record(&engine.db, id, "streams: earlier fault", 1);
        }
    })
    .expect("engine");
}

fn fault_of(id: &str) -> Option<activity_sync_failures::ActivitySyncFailure> {
    with_persistent_engine(|engine| activity_sync_failures::of(&engine.db, id).expect("read"))
        .expect("engine")
}

/// Every activity serves its bodies, except `r1`, whose streams will not decode.
fn serve_with_one_bad_streams_body(server: &MockServer) {
    server.mock(|when, then| {
        when.method(GET).path("/activity/r1/streams.json");
        then.status(200).body("{not streams");
    });
    server.mock(|when, then| {
        when.method(GET)
            .path_matches(r"^/activity/r\d/streams\.json$");
        then.status(200).json_body(json!([]));
    });
    server.mock(|when, then| {
        when.method(GET).path_matches(r"^/activity/r\d/intervals$");
        then.status(200).json_body(json!({"icu_intervals": []}));
    });
    server.mock(|when, then| {
        when.method(GET).path_matches(r"^/activity/r\d$");
        then.status(200).json_body(json!({
            "id": "r", "icu_athlete_id": "i1",
            "start_date_local": "2026-09-01T08:30:00", "type": "Ride"
        }));
    });
}

fn run(job: &ReadyMany, server: &MockServer, ids: &[String], settled: &(dyn Fn() + Sync)) {
    crate::runtime::block_on(job.run(
        crate::persistence::engine_install(),
        &source_for(server),
        ids,
        settled,
    ));
}

#[test]
fn test_ready_many_ends_with_the_failed_activity_keeping_its_fault() {
    let _guard = serial_global_state();
    let _dir = crate::test_globals::init_global_engine("ready-many.db");
    faulted_library();
    let server = MockServer::start();
    serve_with_one_bad_streams_body(&server);
    let job = ReadyMany::default();
    job.begin(3).expect("starts");

    run(&job, &server, &ids(), &|| {});

    assert_eq!(
        job.progress(),
        FfiReadyManyProgress {
            running: false,
            done: 2,
            failed: 1,
            left: 0
        }
    );
    assert!(fault_of("r0").is_none(), "r0 readied and lost its fault");
    assert!(fault_of("r2").is_none(), "r2 readied and lost its fault");
    let kept = fault_of("r1").expect("r1 keeps a fault");
    assert_ne!(
        kept.message, "streams: earlier fault",
        "the fault is the new attempt's"
    );
}

#[test]
fn test_ready_many_refuses_a_second_start_while_one_runs() {
    let job = ReadyMany::default();
    job.begin(3).expect("starts");
    assert_eq!(job.begin(2), Err(Refused::AlreadyRunning));
    assert_eq!(job.progress().left, 3, "the refused start changed nothing");
}

#[test]
fn test_ready_many_refuses_an_empty_list() {
    assert_eq!(ReadyMany::default().begin(0), Err(Refused::NothingAsked));
}

#[test]
fn test_ready_many_starts_again_once_the_job_ended() {
    let _guard = serial_global_state();
    let job = ReadyMany::default();
    job.begin(1).expect("starts");
    job.end(
        crate::persistence::engine_install(),
        crate::persistence::job_runs::FfiRunEnd::Stopped,
        &[],
    );
    assert!(job.begin(1).is_ok());
}

#[test]
fn test_ready_many_stopped_after_the_first_leaves_the_rest_untouched() {
    let _guard = serial_global_state();
    let _dir = crate::test_globals::init_global_engine("ready-many.db");
    faulted_library();
    let server = MockServer::start();
    serve_with_one_bad_streams_body(&server);
    let job = ReadyMany::default();
    job.begin(3).expect("starts");

    run(&job, &server, &ids(), &|| job.stop());

    assert_eq!(
        job.progress(),
        FfiReadyManyProgress {
            running: false,
            done: 1,
            failed: 0,
            left: 2
        }
    );
    assert!(fault_of("r0").is_none());
    assert!(fault_of("r1").is_some_and(|f| f.message == "streams: earlier fault"));
    assert!(fault_of("r2").is_some_and(|f| f.message == "streams: earlier fault"));
}

#[test]
fn test_ready_many_stop_with_nothing_running_does_not_poison_the_next_job() {
    let job = ReadyMany::default();
    job.stop();
    job.begin(1).expect("starts");
    assert!(!job.stop_requested());
}

/// The run the pass last recorded for the fetch-again job.
fn recorded_run() -> Option<crate::persistence::job_runs::JobRun> {
    use crate::persistence::job_runs::{BackgroundJob, job_runs};
    with_persistent_engine(|engine| {
        job_runs(&engine.db)
            .expect("read runs")
            .into_iter()
            .find(|run| run.job == BackgroundJob::ActivityRefetch)
    })
    .expect("engine")
}

/// The activity ids the last recorded fetch-again run names in `role`.
fn recorded_items(role: crate::persistence::job_runs::RunItemRole) -> Vec<String> {
    use crate::persistence::job_runs::{BackgroundJob, job_run_history_of, job_run_items};
    with_persistent_engine(|engine| {
        let newest = job_run_history_of(&engine.db, BackgroundJob::ActivityRefetch, 1)
            .expect("read history")
            .remove(0);
        job_run_items(&engine.db, newest.id.0)
            .expect("read items")
            .expect("the run kept its items")
            .items
            .into_iter()
            .filter(|item| item.role == role)
            .map(|item| item.id)
            .collect()
    })
    .expect("engine")
}

#[test]
fn test_ready_many_records_a_run_with_its_failures_when_stopped_with_some_left() {
    use crate::persistence::job_runs::RunOutcome;
    let _guard = serial_global_state();
    let _dir = crate::test_globals::init_global_engine("ready-many.db");
    faulted_library();
    let server = MockServer::start();
    serve_with_one_bad_streams_body(&server);
    let job = ReadyMany::default();
    job.begin(3).expect("starts");
    let order = vec!["r1".to_string(), "r0".to_string(), "r2".to_string()];

    run(&job, &server, &order, &|| job.stop());

    assert_eq!(
        job.progress(),
        FfiReadyManyProgress {
            running: false,
            done: 0,
            failed: 1,
            left: 2
        }
    );
    let recorded = recorded_run().expect("the run is recorded");
    assert_eq!(recorded.outcome, RunOutcome::Stopped);
    assert_eq!((recorded.handled, recorded.failed), (1, 1));
    use crate::persistence::job_runs::RunItemRole;
    assert_eq!(recorded_items(RunItemRole::Trigger), ["r0", "r1", "r2"]);
    assert_eq!(recorded_items(RunItemRole::Failed), ["r1"]);
    assert!(recorded_items(RunItemRole::Changed).is_empty());
}

#[test]
fn test_ready_many_records_a_complete_run_when_every_activity_is_readied() {
    use crate::persistence::job_runs::RunOutcome;
    let _guard = serial_global_state();
    let _dir = crate::test_globals::init_global_engine("ready-many.db");
    faulted_library();
    let server = MockServer::start();
    serve_with_one_bad_streams_body(&server);
    let job = ReadyMany::default();
    job.begin(2).expect("starts");
    let order = vec!["r0".to_string(), "r2".to_string()];

    run(&job, &server, &order, &|| {});

    let recorded = recorded_run().expect("the run is recorded");
    assert_eq!(recorded.outcome, RunOutcome::Complete);
    assert_eq!((recorded.handled, recorded.failed), (2, 0));
    let changed = recorded_items(crate::persistence::job_runs::RunItemRole::Changed);
    assert_eq!(changed, ["r0", "r2"]);
}

#[test]
fn test_ready_many_stops_at_the_first_refusal_and_leaves_the_rest() {
    use crate::persistence::job_runs::RunOutcome;
    let _guard = serial_global_state();
    let _dir = crate::test_globals::init_global_engine("ready-many.db");
    faulted_library();
    let server = MockServer::start();
    server.mock(|when, then| {
        when.method(GET).path_matches(r"^/activity/r0");
        then.status(429).header("retry-after", "0").body("{}");
    });
    let later = server.mock(|when, then| {
        when.method(GET).path_matches(r"^/activity/r[12]");
        then.status(200).json_body(json!([]));
    });
    let job = ReadyMany::default();
    job.begin(3).expect("starts");

    run(&job, &server, &ids(), &|| {});

    assert_eq!(
        job.progress(),
        FfiReadyManyProgress {
            running: false,
            done: 0,
            failed: 0,
            left: 3
        }
    );
    let recorded = recorded_run().expect("the run is recorded");
    assert_eq!(recorded.outcome, RunOutcome::Stopped);
    assert_eq!(
        recorded.ended_because,
        Some(crate::persistence::job_runs::FfiRunEnd::ServerWait)
    );
    assert!(
        fault_of("r2").is_some_and(|f| f.message == "streams: earlier fault"),
        "an activity never asked for keeps its fault"
    );
    assert_eq!(later.calls(), 0, "the walk went no further");
}
