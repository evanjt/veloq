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

/// A FIT file of one night's sleep: light from `fell` to `woke` (UTC), with
/// its score, which the public profile leaves unstamped.
fn night(fell: &str, woke: &str, score: u64) -> Vec<u8> {
    use veloq_import::testkit::{FitField as F, FitMessage as M, fit_of};
    let unix = |at: &str| {
        chrono::DateTime::parse_from_rfc3339(at)
            .unwrap()
            .timestamp()
    };
    fit_of(
        49,
        &[
            M::new(275, vec![F::timestamp(unix(fell)), F::u8(0, 2)]),
            M::new(275, vec![F::timestamp(unix(woke)), F::u8(0, 1)]),
            M::new(346, vec![F::u8(6, score)]),
        ],
    )
}

/// A FIT file of one night's HRV, the night's RMSSD stored as ms × 128.
fn hrv_night(at: &str, rmssd_x128: u64) -> Vec<u8> {
    use veloq_import::testkit::{FitField as F, FitMessage as M, fit_of};
    let unix = chrono::DateTime::parse_from_rfc3339(at)
        .unwrap()
        .timestamp();
    fit_of(
        68,
        &[M::new(370, vec![F::timestamp(unix), F::u16(1, rmssd_x128)])],
    )
}

/// An account export as it arrives: the daily summaries, sleep, health status
/// and weighings in their families' folders, VO2max among the metrics, and
/// the rides in a zip of uploaded files beside the watch's sleep and HRV
/// files. The FIT files hold a night the JSON holds too, a night it lacks,
/// and a day of HRV it lacks.
fn account_export(dir: &Path) -> std::path::PathBuf {
    let uploads = zip_of(&[
        ("ride-one.fit", ride_at(0)),
        (
            "sleep-one.fit",
            night("2026-03-31T23:00:00Z", "2026-04-01T04:00:00Z", 60),
        ),
        (
            "sleep-two.fit",
            night("2026-04-01T23:00:00Z", "2026-04-02T05:00:00Z", 80),
        ),
        ("hrv-three.fit", hrv_night("2026-04-03T07:00:00Z", 7_000)),
    ]);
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
/// Expected behaviour: the preview counts the three days and stores nothing,
/// confirming stores the ride and the days under files, the result reports
/// the days, and the wellness read shows the file's sleep, HRV, weight, steps
/// and VO2max, with intervals.icu leading where both hold a resting heart
/// rate. The FIT files fill the night and the HRV the JSON lacks, and the
/// JSON's night leads the FIT's.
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
    assert_eq!(summary.wellness_days, 3, "the preview counts the days");
    let before = test_engine(install, |e| e.get_wellness_days("2026-04-01", "2026-04-01"))
        .unwrap()
        .unwrap();
    assert!(before.is_empty(), "the scan stores no wellness");

    let progress = confirmed(install, run_id);

    assert_eq!(progress.stored, 1, "{progress:#?}");
    let result = test_engine(install, |e| FfiImportResult::read(&e.db, run_id))
        .unwrap()
        .expect("the run's result");
    assert_eq!(result.wellness_days, 3, "the result reports the days");
    assert_eq!(
        result.wellness_found, 3,
        "the result reports the days found"
    );
    assert!(!result.wellness_unread, "every wellness file was read");
    let days = test_engine(install, |e| e.get_wellness_days("2026-04-01", "2026-04-03"))
        .unwrap()
        .unwrap();
    assert_eq!(days.len(), 3, "{days:#?}");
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
    assert_eq!(second.sleep_secs, Some(21_600.0), "the FIT night fills");
    assert_eq!(second.sleep_score, Some(80.0));
    assert_eq!(second.sleep_source, Some(FfiSourceKind::Files));
    let third = &days[2];
    assert_eq!(third.hrv, Some(7_000.0 / 128.0), "FIT HRV is ms × 128");
    assert_eq!(third.hrv_source, Some(FfiSourceKind::Files));
}

/// Scenario: an athlete hands over an account export holding two days of
/// wellness and one ride, and the database refuses the days when the import
/// writes them.
///
/// Expected behaviour: the ride is stored, and the result reports no wellness
/// days stored beside the two the file held, so the screen can say the days
/// were not stored. Importing the file again once the database takes the
/// days stores them, and that result reports them stored.
#[test]
fn a_refused_wellness_write_is_not_reported_as_stored() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_wellness_refused.db");
    let install = crate::persistence::engine_install();
    let files = TempDir::new().unwrap();
    let archive = account_export(files.path());

    let scanned = scan_of(install, &archive, Origin::Picker);
    let run_id = scanned.scan.run_id;
    test_engine(install, |e| {
        e.db.execute_batch(
            "CREATE TRIGGER refuse_file_wellness BEFORE INSERT ON wellness_upstream
             BEGIN SELECT RAISE(ABORT, 'refused'); END;",
        )
    })
    .unwrap()
    .unwrap();

    let progress = confirmed(install, run_id);

    assert_eq!(progress.stored, 1, "{progress:#?}");
    let result = test_engine(install, |e| FfiImportResult::read(&e.db, run_id))
        .unwrap()
        .expect("the run's result");
    assert_eq!(
        result.wellness_days, 0,
        "no day was stored, so the result claims none"
    );
    assert_eq!(
        result.wellness_found, 3,
        "the result keeps the days the file held beside those stored"
    );

    test_engine(install, |e| {
        e.db.execute_batch("DROP TRIGGER refuse_file_wellness;")
    })
    .unwrap()
    .unwrap();
    let again = scan_of(install, &archive, Origin::Picker).scan.run_id;
    confirmed(install, again);

    let repaired = test_engine(install, |e| FfiImportResult::read(&e.db, again))
        .unwrap()
        .expect("the second run's result");
    assert_eq!(repaired.wellness_days, 3, "{repaired:#?}");
    assert_eq!(repaired.wellness_found, 3, "{repaired:#?}");
    let days = test_engine(install, |e| e.get_wellness_days("2026-04-01", "2026-04-03"))
        .unwrap()
        .unwrap();
    assert_eq!(days.len(), 3, "importing again stores the days: {days:#?}");
}

/// An account export holding only the wellness files: the daily summaries and
/// the sleep, with no ride.
fn wellness_only_export(dir: &Path) -> std::path::PathBuf {
    let summaries = r#"[
        {"calendarDate":"2026-04-01","totalSteps":12000,"restingHeartRate":47,"currentDayRestingHeartRate":51},
        {"calendarDate":"2026-04-02","totalSteps":8000,"restingHeartRate":47,"currentDayRestingHeartRate":49}
    ]"#;
    let sleep = r#"[
        {"calendarDate":"2026-04-01","deepSleepSeconds":6000,"lightSleepSeconds":15000,"remSleepSeconds":6000,"sleepWindowConfirmationType":"ENHANCED_CONFIRMED_FINAL","sleepScores":{"overallScore":84}}
    ]"#;
    let path = dir.join("wellness.zip");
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
        ]),
    )
    .unwrap();
    path
}

/// Scenario: an athlete hands over an account export holding only wellness
/// days, and the days are stored for the first time while a wellness read is
/// held from an earlier visit. A second export of the same days changes no
/// shown day.
///
/// Expected behaviour: the first import announces a `body_stored` of kind
/// wellness once, after its days are committed, so the held read is marked
/// and refetched. The second import, which changes no shown day, announces
/// none.
#[test]
fn stored_wellness_days_announce_the_wellness_read_once() {
    use crate::observer::{flush, recorder::Recorder, set_observer};
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_wellness_announces.db");
    let install = crate::persistence::engine_install();
    let files = TempDir::new().unwrap();
    let archive = wellness_only_export(files.path());
    let recorder = Recorder::new();
    set_observer(Some(recorder.clone()));
    flush();
    // The wellness announcement carries no activity, so its event is this one name.
    const WELLNESS_STORED: &str = "body_stored:wellness:";

    let run_id = scan_of(install, &archive, Origin::Picker).scan.run_id;
    assert_eq!(
        recorder.count(WELLNESS_STORED),
        0,
        "the scan stores nothing"
    );
    let first = confirmed(install, run_id);
    let stored = test_engine(install, |e| FfiImportResult::read(&e.db, run_id))
        .unwrap()
        .expect("the run's result");
    assert_eq!(stored.wellness_days, 2, "{first:#?}");
    assert_eq!(
        recorder.count(WELLNESS_STORED),
        1,
        "the first import announces the days it stored once"
    );

    let again = scan_of(install, &archive, Origin::Picker).scan.run_id;
    confirmed(install, again);
    let repeated = recorder.count(WELLNESS_STORED);
    set_observer(None);
    assert_eq!(
        repeated, 1,
        "a second import of the same days changes no shown day, so it announces none"
    );
}
