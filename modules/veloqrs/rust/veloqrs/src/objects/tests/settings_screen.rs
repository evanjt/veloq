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
fn test_cache_screen_data_tracks_retention_write() {
    let _guard = serial_global_state();
    let _tmp = init_global_engine("settings.db");
    let settings = SettingsManager::new();

    let empty = settings.cache_screen_data().unwrap();
    assert_eq!(
        (empty.stream_retention_days, empty.stream_store_bytes),
        (0.0, 0.0)
    );
    settings.set_stream_retention_days(30.0).unwrap();
    let updated = settings.cache_screen_data().unwrap();
    assert_eq!(updated.stream_retention_days, 30.0);
    assert_eq!(updated.stream_store_bytes, 0.0);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn test_background_jobs_data_reads_a_recorded_run() {
    use crate::persistence::job_runs::{BackgroundJob, JobRun, RunOutcome, record_job_run};

    let _guard = serial_global_state();
    let _tmp = init_global_engine("settings.db");
    let settings = SettingsManager::new();

    let empty = settings.background_jobs_data().unwrap();
    assert!(empty.runs.is_empty());
    assert_eq!(empty.detection_awaiting, Some(0));
    assert!(!empty.cutover_owed);

    crate::objects::error::with_engine(|engine| {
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
        )
    })
    .unwrap();
    let data = settings.background_jobs_data().unwrap();
    assert_eq!(
        data.runs,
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

    crate::objects::error::with_engine(|engine| {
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
fn test_background_jobs_data_carries_the_garmin_pull_only_while_a_key_is_held() {
    let _guard = serial_global_state();
    let _tmp = init_global_engine("settings.db");
    let settings = SettingsManager::new();
    crate::objects::garmin_key::clear_garmin_key();

    assert!(
        settings
            .background_jobs_data()
            .unwrap()
            .garmin_pull
            .is_none()
    );

    crate::objects::garmin_key::hold_garmin_key("held-key");
    settings
        .set_setting("veloq-garmin-pulled".into(), "7".into())
        .unwrap();
    settings
        .set_setting("veloq-garmin-backfill-cursor".into(), "2025-03-01".into())
        .unwrap();
    let pull = settings.background_jobs_data().unwrap().garmin_pull;
    crate::objects::garmin_key::clear_garmin_key();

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
        .set_threshold_override("Ride".into(), crate::FfiThresholdField::Ftp, Some(250.0))
        .unwrap();
    assert_eq!(
        ftp(&settings.thresholds_screen_data().unwrap()),
        (Some(250.0), Some(crate::FfiThresholdSource::Athlete))
    );
    assert!(
        settings
            .set_threshold_override("Ride".into(), crate::FfiThresholdField::Ftp, Some(0.0))
            .is_err()
    );
    settings
        .set_threshold_override("Ride".into(), crate::FfiThresholdField::Ftp, None)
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
