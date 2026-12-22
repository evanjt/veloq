use super::SettingsManager;
use crate::test_globals::{init_global_engine, serial_global_state};

#[test]
fn weight_and_resting_heart_rate_are_listed_once_for_the_athlete_not_under_each_sport() {
    let _guard = serial_global_state();
    let _tmp = init_global_engine("settings.db");
    let settings = SettingsManager::new();
    settings
        .set_threshold_override(
            "Ride".into(),
            crate::FfiThresholdField::WeightKg,
            Some(70.0),
            None,
        )
        .unwrap();

    let data = settings.thresholds_screen_data().unwrap();
    let weight = data
        .profile
        .iter()
        .find(|f| f.field == crate::FfiThresholdField::WeightKg)
        .unwrap();
    assert_eq!(weight.value, Some(70.0));
    assert_eq!(weight.source, Some(crate::FfiThresholdSource::Athlete));
    assert!(
        data.profile
            .iter()
            .any(|f| f.field == crate::FfiThresholdField::RestingHr)
    );
    for sport in &data.sports {
        assert!(sport.figures.iter().all(|f| !matches!(
            f.field,
            crate::FfiThresholdField::WeightKg | crate::FfiThresholdField::RestingHr
        )));
    }
}

/// Scenario: the athlete sets a figure from a day, through the settings object.
///
/// Expected behaviour: the screen names the day the figure holds from, a day
/// that is not a date is refused and changes nothing, clearing that day hands
/// the figure back, and the running thresholds offer a threshold pace.
#[test]
fn a_figure_set_from_a_day_names_that_day_and_running_offers_a_threshold_pace() {
    let _guard = serial_global_state();
    let _tmp = init_global_engine("settings.db");
    let settings = SettingsManager::new();
    let figure = |sport: &str, field: crate::FfiThresholdField| {
        settings
            .thresholds_screen_data()
            .unwrap()
            .sports
            .into_iter()
            .find(|s| s.sport == sport)
            .and_then(|s| s.figures.into_iter().find(|f| f.field == field))
    };
    let today = chrono::Utc::now().date_naive().to_string();

    settings
        .set_threshold_override(
            "Ride".into(),
            crate::FfiThresholdField::Ftp,
            Some(250.0),
            Some(today.clone()),
        )
        .unwrap();
    let ftp = figure("Ride", crate::FfiThresholdField::Ftp).unwrap();
    assert_eq!(ftp.value, Some(250.0));
    assert_eq!(ftp.effective_from.as_deref(), Some(today.as_str()));

    assert!(
        settings
            .set_threshold_override(
                "Ride".into(),
                crate::FfiThresholdField::Ftp,
                Some(260.0),
                Some("01/02/2026".into()),
            )
            .is_err()
    );
    assert_eq!(
        figure("Ride", crate::FfiThresholdField::Ftp).unwrap().value,
        Some(250.0)
    );

    settings
        .set_threshold_override(
            "Ride".into(),
            crate::FfiThresholdField::Ftp,
            None,
            Some(today),
        )
        .unwrap();
    assert_eq!(
        figure("Ride", crate::FfiThresholdField::Ftp).unwrap().value,
        None
    );

    assert!(figure("Ride", crate::FfiThresholdField::ThresholdPace).is_none());
    settings
        .set_threshold_override(
            "Run".into(),
            crate::FfiThresholdField::ThresholdPace,
            Some(3.5),
            None,
        )
        .unwrap();
    let pace = figure("Run", crate::FfiThresholdField::ThresholdPace).unwrap();
    assert_eq!(
        (pace.value, pace.source, pace.effective_from),
        (Some(3.5), Some(crate::FfiThresholdSource::Athlete), None)
    );
}

/// Scenario: the phone's settings screen sets cycling's heart rate zones, then
/// clears them, and sends a list out of order.
///
/// Expected behaviour: the screen read names the athlete's bpm edges as theirs,
/// a list out of order is refused and changes nothing, and clearing hands the
/// zones back to the defaults.
#[test]
fn zones_set_through_the_settings_object_reach_the_screen_until_cleared() {
    let _guard = serial_global_state();
    let _tmp = init_global_engine("settings.db");
    let settings = SettingsManager::new();
    let hr = || {
        settings
            .thresholds_screen_data()
            .unwrap()
            .sports
            .into_iter()
            .find(|s| s.sport == "Ride")
            .unwrap()
            .hr_zones
    };
    assert_eq!(hr().source, crate::FfiZoneSource::Default);

    settings
        .set_zones(
            "Ride".into(),
            crate::FfiZoneKind::HeartRate,
            Some(vec![110.0, 130.0, 150.0, 165.0, 180.0]),
        )
        .unwrap();
    let set = hr();
    assert_eq!(set.source, crate::FfiZoneSource::Athlete);
    assert_eq!(set.upper, vec![110.0, 130.0, 150.0, 165.0, 180.0]);

    assert!(
        settings
            .set_zones(
                "Ride".into(),
                crate::FfiZoneKind::HeartRate,
                Some(vec![150.0, 130.0]),
            )
            .is_err()
    );
    assert_eq!(hr(), set);

    settings
        .set_zones("Ride".into(), crate::FfiZoneKind::HeartRate, None)
        .unwrap();
    assert_eq!(hr().source, crate::FfiZoneSource::Default);
}

fn detection_run(finished_at: i64, added: u32) -> crate::persistence::job_runs::JobRun {
    use crate::persistence::job_runs::{BackgroundJob, JobRun, RunOutcome};
    JobRun {
        job: BackgroundJob::Detection,
        finished_at: crate::WholeNumber(finished_at),
        outcome: RunOutcome::Complete,
        handled: 10,
        added,
        changed: 0,
        retired: 0,
        failed: 0,
        ended_because: None,
        left: None,
    }
}

/// Scenario: section detection runs twice, a minute apart.
///
/// Expected behaviour: the job's page lists both runs, the second first, while
/// the last-run row holds only the second.
#[test]
fn test_job_detail_lists_each_run_newest_first() {
    use crate::persistence::job_runs::{BackgroundJob, record_job_run};

    let _guard = serial_global_state();
    let _tmp = init_global_engine("settings.db");
    let settings = SettingsManager::new();

    crate::error::with_engine(|engine| {
        record_job_run(&engine.db, &detection_run(1_791_000_000_000, 3), None);
        record_job_run(&engine.db, &detection_run(1_791_000_060_000, 1), None);
    })
    .unwrap();

    let page = settings.job_detail_data(BackgroundJob::Detection).unwrap();
    let history: Vec<_> = page
        .runs
        .iter()
        .map(|entry| {
            (
                entry.run.job.token(),
                entry.run.finished_at.0,
                entry.run.added,
            )
        })
        .collect();
    assert_eq!(
        history,
        vec![
            ("detection", 1_791_000_060_000, 1),
            ("detection", 1_791_000_000_000, 3),
        ]
    );
    let detection = settings
        .jobs_list_data()
        .unwrap()
        .rows
        .iter()
        .find(|row| row.job == BackgroundJob::Detection)
        .and_then(|row| row.last_run.clone());
    assert_eq!(detection, Some(detection_run(1_791_000_060_000, 1)));
}

/// Scenario: a default sync holds the slot, then ends on a failure the athlete
/// is shown, and a later one ends clean having stored nothing new.
///
/// Expected behaviour: the running sync is in the read while it holds the
/// slot, the failed one leaves a history row naming what started it, and the
/// quiet one moves the last-run time and adds no row.
#[test]
fn test_jobs_list_data_carries_the_sync_running_and_its_failure() {
    use crate::net::sync::{FfiSyncErrorReason, SYNC_SERVICE, SyncFailure, SyncState};
    use crate::persistence::job_registry::FfiJobState;
    use crate::persistence::job_runs::{BackgroundJob, RunOutcome, SyncCause};

    let _guard = serial_global_state();
    let _tmp = init_global_engine("settings.db");
    let settings = SettingsManager::new();
    let sync_run = |data: &crate::FfiJobsListData| {
        data.rows
            .iter()
            .find(|row| row.job == BackgroundJob::Sync)
            .and_then(|row| row.last_run.clone())
    };

    crate::net::sync::test_hold_sync_slot();
    let sync_state = |settings: &SettingsManager| {
        settings
            .jobs_list_data()
            .unwrap()
            .rows
            .iter()
            .find(|row| row.job == BackgroundJob::Sync)
            .map(|row| row.state)
    };
    assert_eq!(sync_state(&settings), Some(FfiJobState::Running));

    SYNC_SERVICE.finish(
        SyncState::Idle,
        Some(SyncFailure::new(FfiSyncErrorReason::Storage, "disk")),
        false,
    );
    let failed = settings.jobs_list_data().unwrap();
    assert_ne!(
        sync_state(&settings),
        Some(FfiJobState::Running),
        "the slot is free"
    );
    let history: Vec<_> = settings
        .job_detail_data(BackgroundJob::Sync)
        .unwrap()
        .runs
        .iter()
        .map(|entry| (entry.run.job, entry.run.outcome, entry.run.cause))
        .collect();
    assert_eq!(
        history,
        vec![(
            BackgroundJob::Sync,
            RunOutcome::Failed,
            Some(SyncCause::Schedule)
        )]
    );
    let first_end = sync_run(&failed).expect("the failed sync is the last run");
    assert_eq!(first_end.outcome, RunOutcome::Failed);

    std::thread::sleep(std::time::Duration::from_millis(5));
    crate::net::sync::test_hold_sync_slot();
    SYNC_SERVICE.finish(SyncState::Idle, None, true);
    let quiet = settings.jobs_list_data().unwrap();
    assert_eq!(
        settings
            .job_detail_data(BackgroundJob::Sync)
            .unwrap()
            .runs
            .len(),
        1,
        "a sync that stored nothing adds no row"
    );
    let last = sync_run(&quiet).expect("the quiet sync is the last run");
    assert_eq!(last.outcome, RunOutcome::Complete);
    assert!(last.finished_at > first_end.finished_at);
}

fn stored_ride_body(id: &str, name: &str) -> (String, i64, String) {
    let date = 1_773_478_800;
    let raw = serde_json::json!({
        "id": id,
        "name": name,
        "type": "Ride",
        "start_date_local": "2026-03-14T09:00:00",
        "start_date": "2026-03-14T07:00:00Z",
        "moving_time": 28,
        "elapsed_time": 30,
        "distance": 174.0,
    })
    .to_string();
    (id.to_string(), date, raw)
}

/// Stores one page the way a sync step does and adds what it rewrote to the
/// running sync's count.
fn store_page_during_sync(id: &str, name: &str) {
    let row = stored_ride_body(id, name);
    let metrics = crate::net::intervals::metrics_from_body(&row.2, row.1, id).unwrap();
    let stored = crate::persistence::with_persistent_engine(|engine| {
        engine
            .store_synced_activity_bodies_counted(
                "athlete",
                &[row],
                &[id.to_string()],
                vec![metrics],
            )
            .unwrap()
    })
    .unwrap();
    crate::net::sync::SYNC_SERVICE.note_bodies_changed(stored.changed);
}

/// Scenario: a sync rewrites a stored activity whose body moved upstream, and
/// a later one rewrites it with the body it already holds.
///
/// Expected behaviour: the first leaves a history row counting one activity
/// changed and none added; the second changes nothing and adds no row.
#[test]
fn test_a_sync_that_edits_a_stored_activity_leaves_a_history_row() {
    use crate::net::sync::{SYNC_SERVICE, SyncState};
    use crate::persistence::job_runs::BackgroundJob;

    let _guard = serial_global_state();
    let _tmp = init_global_engine("settings.db");
    let settings = SettingsManager::new();

    store_page_during_sync("i500", "Morning ride");

    crate::net::sync::test_hold_sync_slot();
    SYNC_SERVICE.note_bodies_at_start();
    store_page_during_sync("i500", "Morning ride, renamed");
    SYNC_SERVICE.finish(SyncState::Idle, None, true);
    let rows: Vec<_> = settings
        .job_detail_data(BackgroundJob::Sync)
        .unwrap()
        .runs
        .iter()
        .map(|entry| (entry.run.job, entry.run.added, entry.run.changed))
        .collect();
    assert_eq!(rows, vec![(BackgroundJob::Sync, 0, 1)]);

    crate::net::sync::test_hold_sync_slot();
    SYNC_SERVICE.note_bodies_at_start();
    store_page_during_sync("i500", "Morning ride, renamed");
    SYNC_SERVICE.finish(SyncState::Idle, None, true);
    assert_eq!(
        settings
            .job_detail_data(BackgroundJob::Sync)
            .unwrap()
            .runs
            .len(),
        1,
        "an unchanged rewrite adds no row"
    );
}
