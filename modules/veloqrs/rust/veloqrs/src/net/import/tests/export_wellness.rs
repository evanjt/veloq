//! An account export's wellness days are stored under files and shown.

use super::*;
use crate::persistence::library_sources::FfiSourceKind;
use crate::{FfiImportResult, FfiImportSummary};

fn intervals_day(date: &str, resting_hr: f64) -> crate::persistence::wellness::WellnessRow {
    crate::persistence::wellness::WellnessRow {
        date: date.to_string(),
        ctl: None,
        atl: None,
        ramp_rate: None,
        hrv: None,
        resting_hr: Some(resting_hr),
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

/// An account export as it arrives: the daily summaries, sleep, health status
/// and weighings in their families' folders, VO2max among the metrics, and
/// the rides in a zip of uploaded files.
fn account_export(dir: &Path) -> std::path::PathBuf {
    let uploads = zip_of(&[("ride-one.fit", ride_at(0))]);
    let summaries = r#"[
        {"calendarDate":"2026-04-01","totalSteps":12000,"restingHeartRate":47,"currentDayRestingHeartRate":51},
        {"calendarDate":"2026-04-02","totalSteps":8000,"restingHeartRate":47,"currentDayRestingHeartRate":49}
    ]"#;
    let sleep = r#"[
        {"calendarDate":"2026-04-01","deepSleepSeconds":6000,"lightSleepSeconds":15000,"remSleepSeconds":6000,"sleepWindowConfirmationType":"ENHANCED_CONFIRMED_FINAL","sleepScores":{"overallScore":84}}
    ]"#;
    let health = r#"[{"calendarDate":"2026-04-01","metrics":[{"type":"HRV","value":61}]}]"#;
    let weighings = r#"[{"metaData":{"calendarDate":"2026-04-01T06:30:00.0"},"weight":{"weight":68400.0,"bodyFat":15.0,"sourceType":"INDEX_SCALE"}}]"#;
    let vo2max = r#"[{"calendarDate":"2026-04-02","vo2MaxValue":53,"sport":"RUNNING"}]"#;
    let path = dir.join("account.zip");
    std::fs::write(
        &path,
        zip_of(&[
            (
                "DI_CONNECT/DI-Connect-Aggregator/UDSFile_2026-04-01_2026-06-30.json",
                summaries.as_bytes().to_vec(),
            ),
            (
                "DI_CONNECT/DI-Connect-Wellness/2026-04-01_2026-06-30_100_sleepData.json",
                sleep.as_bytes().to_vec(),
            ),
            (
                "DI_CONNECT/DI-Connect-Wellness/2026-04-01_2026-06-30_100_healthStatusData.json",
                health.as_bytes().to_vec(),
            ),
            (
                "DI_CONNECT/DI-Connect-Wellness/100_userBioMetrics.json",
                weighings.as_bytes().to_vec(),
            ),
            (
                "DI_CONNECT/DI-Connect-Metrics/MetricsMaxMetData_20260401_20260630_100.json",
                vo2max.as_bytes().to_vec(),
            ),
            (
                "DI_CONNECT/DI-Connect-Uploaded-Files/UploadedFiles_0-_Part1.zip",
                uploads,
            ),
        ]),
    )
    .unwrap();
    path
}

/// Scenario: an athlete whose intervals.icu account holds a resting heart
/// rate for one day hands over an account export holding two days of
/// wellness and one ride.
///
/// Expected behaviour: the preview counts the two days and stores nothing,
/// confirming stores the ride and the days under files, the result reports
/// the days, and the wellness read shows the file's sleep, HRV, weight, steps
/// and VO2max, with intervals.icu leading where both hold a resting heart
/// rate.
#[test]
fn an_account_exports_wellness_is_stored_under_files_and_shown() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_export_wellness.db");
    let install = crate::persistence::engine_install();
    test_engine(install, |e| {
        e.upsert_wellness(&[intervals_day("2026-04-02", 45.0)])
    })
    .unwrap()
    .unwrap();
    let files = TempDir::new().unwrap();
    let archive = account_export(files.path());

    let scanned = scan_of(install, &archive, Origin::Picker);
    let run_id = scanned.scan.run_id;
    let summary = test_engine(install, |e| FfiImportSummary::read(&e.db, run_id))
        .unwrap()
        .expect("the scan's summary");
    assert_eq!(summary.wellness_days, 2, "the preview counts the days");
    let before = test_engine(install, |e| e.get_wellness_days("2026-04-01", "2026-04-01"))
        .unwrap()
        .unwrap();
    assert!(before.is_empty(), "the scan stores no wellness");

    let progress = confirmed(install, run_id);

    assert_eq!(progress.stored, 1, "{progress:#?}");
    let result = test_engine(install, |e| FfiImportResult::read(&e.db, run_id))
        .unwrap()
        .expect("the run's result");
    assert_eq!(result.wellness_days, 2, "the result reports the days");
    let days = test_engine(install, |e| e.get_wellness_days("2026-04-01", "2026-04-02"))
        .unwrap()
        .unwrap();
    assert_eq!(days.len(), 2, "{days:#?}");
    let first = &days[0];
    assert_eq!(first.resting_hr, Some(51.0), "the day's own resting HR");
    assert_eq!(first.resting_hr_source, Some(FfiSourceKind::Files));
    assert_eq!(first.sleep_secs, Some(27_000.0));
    assert_eq!(first.sleep_score, Some(84.0));
    assert_eq!(first.sleep_source, Some(FfiSourceKind::Files));
    assert_eq!(first.hrv, Some(61.0));
    assert_eq!(first.hrv_source, Some(FfiSourceKind::Files));
    assert_eq!(first.weight, Some(68.4));
    assert_eq!(first.weight_source, Some(FfiSourceKind::Files));
    assert_eq!(first.steps, Some(12_000.0));
    assert_eq!(first.steps_source, Some(FfiSourceKind::Files));
    let second = &days[1];
    assert_eq!(second.resting_hr, Some(45.0), "intervals.icu leads");
    assert_eq!(second.resting_hr_source, Some(FfiSourceKind::Intervals));
    assert_eq!(second.vo2max, Some(53.0));
    assert_eq!(second.vo2max_source, Some(FfiSourceKind::Files));
}
