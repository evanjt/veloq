use super::SettingsManager;
use crate::test_globals::{init_global_engine, serial_global_state};

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn test_backup_screen_data_reads_stored_home_and_radius() {
    let _guard = serial_global_state();
    let _tmp = init_global_engine("settings.db");
    let settings = SettingsManager::new();

    let empty = settings.backup_screen_data().unwrap();
    assert_eq!(
        (empty.home_lat, empty.home_lng, empty.radius_m),
        (None, None, None)
    );
    assert!(empty.suggestion.is_none());

    settings
        .set_setting("__export_home_lat".into(), "46.2".into())
        .unwrap();
    settings
        .set_setting("__export_home_lng".into(), "7.35".into())
        .unwrap();
    settings
        .set_setting("__export_privacy_radius_m".into(), "250".into())
        .unwrap();
    let data = settings.backup_screen_data().unwrap();
    assert_eq!(data.home_lat.as_deref(), Some("46.2"));
    assert_eq!(data.home_lng.as_deref(), Some("7.35"));
    assert_eq!(data.radius_m.as_deref(), Some("250"));
    assert!(data.suggestion.is_none());
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn test_jobs_list_data_reads_a_recorded_run() {
    use crate::persistence::job_runs::{BackgroundJob, JobRun, RunOutcome, record_job_run};

    let _guard = serial_global_state();
    let _tmp = init_global_engine("settings.db");
    let settings = SettingsManager::new();

    let last_runs = |settings: &SettingsManager| -> Vec<JobRun> {
        settings
            .jobs_list_data()
            .unwrap()
            .rows
            .into_iter()
            .filter_map(|row| row.last_run)
            .collect()
    };
    assert!(last_runs(&settings).is_empty());
    let detection = settings
        .jobs_list_data()
        .unwrap()
        .rows
        .into_iter()
        .find(|row| row.job == BackgroundJob::Detection)
        .unwrap();
    assert_eq!(detection.owed, 0);

    crate::error::with_engine(|engine| {
        record_job_run(
            &engine.db,
            &JobRun {
                job: BackgroundJob::StreamBackfill,
                finished_at: crate::WholeNumber(1_791_000_000_000),
                outcome: RunOutcome::Partial,
                handled: 2,
                added: 0,
                changed: 1,
                retired: 0,
                failed: 1,
            },
            None,
        )
    })
    .unwrap();
    assert_eq!(
        last_runs(&settings),
        vec![JobRun {
            job: BackgroundJob::StreamBackfill,
            finished_at: crate::WholeNumber(1_791_000_000_000),
            outcome: RunOutcome::Partial,
            handled: 2,
            added: 0,
            changed: 1,
            retired: 0,
            failed: 1,
        }]
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn test_record_screen_data_orders_library_sports_by_activity_count() {
    let _guard = serial_global_state();
    let _tmp = init_global_engine("settings.db");
    let settings = SettingsManager::new();

    assert!(
        settings
            .record_screen_data()
            .unwrap()
            .library_sports
            .is_empty()
    );

    crate::error::with_engine(|engine| {
        let sports = [
            ("Swim", 2),
            ("Run", 4),
            ("Rowing", 2),
            ("Ride", 1),
        ];
        for (sport, count) in sports {
            for n in 0..count {
                engine
                    .db
                    .execute(
                        "INSERT INTO activity_metrics
                         (activity_id, name, date, distance, moving_time, elapsed_time, elevation_gain, sport_type)
                         VALUES (?1, 'x', ?2, 0, 0, 0, 0, ?3)",
                        rusqlite::params![format!("{sport}-{n}"), 1000 + n, sport],
                    )
                    .unwrap();
            }
        }
    })
    .unwrap();

    assert_eq!(
        settings.record_screen_data().unwrap().library_sports,
        vec!["Run", "Rowing", "Swim", "Ride"],
        "most activities first, equal counts in name order"
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn test_job_detail_carries_the_garmin_pull_only_while_a_key_is_held() {
    use crate::persistence::job_runs::BackgroundJob;

    let _guard = serial_global_state();
    let _tmp = init_global_engine("settings.db");
    let settings = SettingsManager::new();
    crate::net::garmin_key::clear_garmin_key();

    assert!(
        settings
            .job_detail_data(BackgroundJob::GarminPull)
            .unwrap()
            .garmin_pull
            .is_none()
    );

    crate::net::garmin_key::hold_garmin_key("held-key");
    {
        use crate::persistence::library_sources::{FfiSourceKind, cursor_set};
        crate::error::with_reader(|_| ()).unwrap();
        crate::persistence::settings_conn::with_settings_conn(|conn| {
            for (key, value) in [
                ("veloq-garmin-pulled", "7"),
                ("veloq-garmin-backfill-cursor", "2025-03-01"),
            ] {
                cursor_set(conn, FfiSourceKind::Garmin, key, value, 1).unwrap();
            }
        })
        .unwrap();
    }
    let pull = settings
        .job_detail_data(BackgroundJob::GarminPull)
        .unwrap()
        .garmin_pull;
    crate::net::garmin_key::clear_garmin_key();

    let pull = pull.expect("a held key shows the pull");
    assert_eq!(pull.stored, 7);
    assert_eq!(pull.reached_month.as_deref(), Some("2025-03"));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_threshold_set_by_hand_reaches_the_screen_and_a_non_positive_one_is_refused() {
    let _guard = serial_global_state();
    let _tmp = init_global_engine("settings.db");
    let settings = SettingsManager::new();
    let ftp = |data: &crate::FfiThresholdsScreenData| {
        data.sports
            .iter()
            .find(|s| s.sport == "Ride")
            .and_then(|s| {
                s.figures
                    .iter()
                    .find(|f| f.field == crate::FfiThresholdField::Ftp)
            })
            .map(|f| (f.value, f.source))
            .unwrap()
    };

    assert_eq!(
        ftp(&settings.thresholds_screen_data().unwrap()),
        (None, None)
    );
    settings
        .set_threshold_override(
            "Ride".into(),
            crate::FfiThresholdField::Ftp,
            Some(250.0),
            None,
        )
        .unwrap();
    assert_eq!(
        ftp(&settings.thresholds_screen_data().unwrap()),
        (Some(250.0), Some(crate::FfiThresholdSource::Athlete))
    );
    assert!(
        settings
            .set_threshold_override(
                "Ride".into(),
                crate::FfiThresholdField::Ftp,
                Some(0.0),
                None
            )
            .is_err()
    );
    settings
        .set_threshold_override("Ride".into(), crate::FfiThresholdField::Ftp, None, None)
        .unwrap();
    assert_eq!(
        ftp(&settings.thresholds_screen_data().unwrap()),
        (None, None)
    );
}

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

/// Scenario: a library holds an intervals.icu account, a Garmin key Garmin has
/// refused, and imported files, and the athlete opens the account page.
///
/// Expected behaviour: the read lists each of the three once, in the library's
/// order, with the state, the last read and the actions it stands in, and
/// offers Health Connect to add only when the build does.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_account_read_lists_each_provider_once_with_its_state_and_offers_the_rest() {
    use crate::net::sync::FfiSyncErrorReason;
    use crate::persistence::library_sources::{
        FfiSourceKind::{Files, Garmin, HealthConnect, Intervals},
        FfiSourceScheme, stamp_error, stamp_success,
    };
    use crate::{FfiProviderAction as Action, FfiProviderState as State};

    let _guard = serial_global_state();
    let _tmp = init_global_engine("settings.db");
    let _credentials = crate::net::sync::test_credentials();
    let settings = SettingsManager::new();
    settings
        .add_library_source(Files, None, None)
        .expect("files");
    settings
        .add_library_source(Garmin, Some(FfiSourceScheme::PersonalKey), None)
        .expect("garmin");
    settings
        .add_library_source(
            Intervals,
            Some(FfiSourceScheme::Oauth),
            Some("i4242".into()),
        )
        .expect("intervals");
    crate::net::garmin_key::hold_garmin_key("refused-key");
    crate::persistence::settings_conn::with_settings_conn(|conn| {
        stamp_success(conn, Intervals, 1_700_000_500).unwrap();
        stamp_error(conn, Garmin, FfiSyncErrorReason::Unauthorized).unwrap();
    })
    .unwrap();

    let data = settings
        .account_screen_data(vec![Intervals, Garmin, Files])
        .unwrap();
    let offered = settings
        .account_screen_data(vec![Intervals, Garmin, Files, HealthConnect])
        .unwrap();
    crate::net::garmin_key::clear_garmin_key();

    let listed: Vec<_> = data
        .providers
        .iter()
        .map(|p| (p.kind, p.label_key.as_str(), p.state, p.last_read_at))
        .collect();
    assert_eq!(
        listed,
        vec![
            (Files, "sources.kind.files", State::Connected, None),
            (Garmin, "sources.kind.garmin", State::KeyNeeded, None),
            (
                Intervals,
                "sources.kind.intervals",
                State::Connected,
                Some(1_700_000_500.0)
            ),
        ]
    );
    let actions: Vec<_> = data.providers.iter().map(|p| p.actions.clone()).collect();
    assert_eq!(
        actions,
        vec![
            vec![Action::Remove],
            vec![Action::Reconnect, Action::Remove],
            vec![Action::PullNow, Action::UseApiKey, Action::Remove],
        ]
    );
    assert!(data.removed.is_empty());
    assert!(data.addable.is_empty());
    assert_eq!(offered.providers.len(), 3);
    assert_eq!(
        offered.addable.iter().map(|a| a.kind).collect::<Vec<_>>(),
        vec![HealthConnect]
    );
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
    }
}

/// Scenario: section detection runs twice, a minute apart.
///
/// Expected behaviour: the history lists both runs, the second first, while
/// the last-run row holds only the second.
#[test]
fn test_jobs_list_data_lists_each_run_newest_first() {
    use crate::persistence::job_runs::record_job_run;

    let _guard = serial_global_state();
    let _tmp = init_global_engine("settings.db");
    let settings = SettingsManager::new();

    crate::error::with_engine(|engine| {
        record_job_run(&engine.db, &detection_run(1_791_000_000_000, 3), None);
        record_job_run(&engine.db, &detection_run(1_791_000_060_000, 1), None);
    })
    .unwrap();

    let list = settings.jobs_list_data().unwrap();
    let history: Vec<_> = list
        .history
        .iter()
        .map(|entry| (entry.job.token(), entry.finished_at.0, entry.added))
        .collect();
    assert_eq!(
        history,
        vec![
            ("detection", 1_791_000_060_000, 1),
            ("detection", 1_791_000_000_000, 3),
        ]
    );
    let detection = list
        .rows
        .iter()
        .find(|row| row.job == crate::persistence::job_runs::BackgroundJob::Detection)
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
        .jobs_list_data()
        .unwrap()
        .history
        .iter()
        .map(|entry| (entry.job, entry.outcome, entry.cause))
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
        settings.jobs_list_data().unwrap().history.len(),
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
        .jobs_list_data()
        .unwrap()
        .history
        .iter()
        .map(|entry| (entry.job, entry.added, entry.changed))
        .collect();
    assert_eq!(rows, vec![(BackgroundJob::Sync, 0, 1)]);

    crate::net::sync::test_hold_sync_slot();
    SYNC_SERVICE.note_bodies_at_start();
    store_page_during_sync("i500", "Morning ride, renamed");
    SYNC_SERVICE.finish(SyncState::Idle, None, true);
    assert_eq!(
        settings.jobs_list_data().unwrap().history.len(),
        1,
        "an unchanged rewrite adds no row"
    );
}
