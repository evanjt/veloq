//! A bulk export's index files name the rides it holds.

use super::*;

fn stored_names(install: u64) -> Vec<(String, Option<String>)> {
    let mut names = test_engine(install, |e| {
        e.db.prepare(
            "SELECT json_extract(raw, '$.name'), json_extract(raw, '$.description')
             FROM activity_bodies WHERE activity_id LIKE 'src-file-%'",
        )
        .unwrap()
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
        .unwrap()
        .map(Result::unwrap)
        .collect::<Vec<(String, Option<String>)>>()
    })
    .unwrap();
    names.sort();
    names
}

fn archive_at(dir: &Path, entries: &[(&str, Vec<u8>)]) -> std::path::PathBuf {
    let path = dir.join("export.zip");
    std::fs::write(&path, zip_of(entries)).unwrap();
    path
}

const HEADER: &str =
    "Activity ID,Activity Date,Activity Name,Activity Type,Activity Description,Filename";

/// Scenario: a zip holds `activities.csv` and one gzipped ride whose row
/// names it.
///
/// Expected behaviour: the ride is stored under the row's name and
/// description, not its sport.
#[test]
fn a_ride_is_named_by_the_row_of_the_csv_that_lists_its_file() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_index_csv.db");
    let install = crate::persistence::engine_install();
    let files = TempDir::new().unwrap();
    let csv = format!(
        "{HEADER}\n9001,\"Mar 14, 2026, 9:00:00 AM\",Quarry circuit,Ride,\"Wet, windy\",activities/123.fit.gz\n"
    );
    let archive = archive_at(
        files.path(),
        &[
            ("activities.csv", csv.into_bytes()),
            ("activities/123.fit.gz", gzip(&ride_at(0))),
        ],
    );

    let progress = run(install, &archive);

    assert_eq!(progress.stored, 1, "{progress:#?}");
    assert_eq!(
        stored_names(install),
        vec![("Quarry circuit".to_string(), Some("Wet, windy".to_string()))]
    );
}

/// Scenario: the export is read in German, one row has no file, one file
/// failed to export, and a second CSV is no index at all.
///
/// Expected behaviour: the columns are found by their names in the account's
/// language, rows without a file are passed, and a CSV of another shape is
/// ignored without an error.
#[test]
fn localised_headers_are_read_and_unknown_csv_files_are_ignored() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_index_localised.db");
    let install = crate::persistence::engine_install();
    let files = TempDir::new().unwrap();
    let csv = "Aktivitäts-ID,Datum der Aktivität,Name der Aktivität,Aktivitätsart,Beschreibung der Aktivität,Dateiname\n\
               1,x,Handbike,Fahrt,,\n\
               2,x,Broken,Fahrt,,#error#\n\
               3,x,Kiesweg,Fahrt,Nebel,aktivitäten/7.fit.gz\n";
    let archive = archive_at(
        files.path(),
        &[
            ("activities.csv", csv.as_bytes().to_vec()),
            ("shoes.csv", b"Brand,Model\nA,B\n".to_vec()),
            ("aktivitäten/7.fit.gz", gzip(&ride_at(0))),
        ],
    );

    let progress = run(install, &archive);

    assert_eq!(progress.stored, 1, "{progress:#?}");
    assert_eq!(
        stored_names(install),
        vec![("Kiesweg".to_string(), Some("Nebel".to_string()))]
    );
}

/// Scenario: a folder holds a full-account JSON summary and a ride whose file
/// name carries no id.
///
/// Expected behaviour: the summary names the ride that starts when it says.
#[test]
fn a_json_summary_names_the_ride_that_starts_at_its_timestamp() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_index_json.db");
    let install = crate::persistence::engine_install();
    let files = TempDir::new().unwrap();
    let start_ms = outdoor_ride().start_unix * 1_000;
    let json = format!(
        r#"[{{"summarizedActivitiesExport":[
            {{"activityId":1,"name":"Other day","activityType":"running","beginTimestamp":{}}},
            {{"activityId":2,"name":"Ridge climb","activityType":"cycling","beginTimestamp":{start_ms}}}]}}]"#,
        start_ms + 86_400_000
    );
    write(files.path(), "summarized_activities.json", json.as_bytes());
    write(files.path(), "upload.fit", &outdoor_ride().to_fit());

    let progress = run(install, files.path());

    assert_eq!(progress.stored, 1, "{progress:#?}");
    assert_eq!(
        stored_names(install),
        vec![("Ridge climb".to_string(), None)]
    );
}

/// Scenario: an archive with an index is scanned and then confirmed.
///
/// Expected behaviour: the stored ride carries the index's name.
#[test]
fn a_confirmed_scan_names_rides_by_the_index_too() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_index_confirm.db");
    let install = crate::persistence::engine_install();
    let files = TempDir::new().unwrap();
    let csv = format!("{HEADER}\n1,x,Dusk loop,Ride,,activities/5.fit\n");
    let archive = archive_at(
        files.path(),
        &[
            ("activities.csv", csv.into_bytes()),
            ("activities/5.fit", ride_at(0)),
        ],
    );
    let scanned = scan_of(install, &archive, Origin::Picker);

    confirmed(install, scanned.scan.run_id);

    assert_eq!(stored_names(install), vec![("Dusk loop".to_string(), None)]);
}

/// Scenario: the same CSV lists a file that is not in the export.
///
/// Expected behaviour: nothing fails, and a ride no row lists keeps its
/// sport as its name.
#[test]
fn a_ride_no_row_lists_keeps_its_sport_for_a_name() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_index_unlisted.db");
    let install = crate::persistence::engine_install();
    let files = TempDir::new().unwrap();
    let csv = format!("{HEADER}\n1,x,Ghost,Ride,,activities/missing.fit\n");
    let archive = archive_at(
        files.path(),
        &[
            ("activities.csv", csv.into_bytes()),
            ("activities/5.fit", ride_at(0)),
        ],
    );

    let progress = run(install, &archive);

    assert_eq!(progress.stored, 1, "{progress:#?}");
    assert_eq!(progress.failed, 0);
    assert_ne!(stored_names(install)[0].0, "Ghost");
}
