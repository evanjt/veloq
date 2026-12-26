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

fn gpx_of_ride() -> Vec<u8> {
    veloq_import::testkit::gpx_ride(outdoor_ride().start_unix, 5, None)
}

/// The outdoor ride with no positions, so a file of another place cannot disagree with it.
fn untracked_ride() -> Vec<u8> {
    let mut ride = outdoor_ride();
    for sample in &mut ride.samples {
        sample.position = None;
    }
    ride.to_fit()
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

/// The stored row of the ride starting at `start_unix`.
fn row_starting_at(install: u64, start_unix: i64) -> String {
    let start = chrono::DateTime::from_timestamp(start_unix, 0)
        .unwrap()
        .format("%Y-%m-%dT%H:%M:%SZ")
        .to_string();
    test_engine(install, |e| {
        e.db.query_row(
            "SELECT activity_id FROM activity_bodies WHERE json_extract(raw, '$.start_date') = ?1",
            [start],
            |row| row.get(0),
        )
        .unwrap()
    })
    .unwrap()
}

/// Scenario: a first export names none of its rides, so each is stored under
/// its sport. The athlete renames one ride. A second export of the same files
/// names all three.
///
/// Expected behaviour: the ride the first export left at its sport takes the
/// second export's name and description, the ride the first export named keeps
/// that name, and the athlete's name survives the second import.
#[test]
fn a_second_export_names_held_rides_that_carry_only_a_default_name() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_index_held_default.db");
    let install = crate::persistence::engine_install();
    let first = TempDir::new().unwrap();
    let second = TempDir::new().unwrap();
    let first_export = format!(
        "{HEADER}\n\
         1,x,,Ride,,activities/1.fit.gz\n\
         2,x,Dawn ride,Ride,,activities/2.fit.gz\n\
         3,x,,Ride,,activities/3.fit.gz\n"
    );
    let archive = archive_at(
        first.path(),
        &[
            ("activities.csv", first_export.into_bytes()),
            ("activities/1.fit.gz", gzip(&ride_at(0))),
            ("activities/2.fit.gz", gzip(&ride_at(3_600))),
            ("activities/3.fit.gz", gzip(&ride_at(7_200))),
        ],
    );
    run(install, &archive);
    let renamed = row_starting_at(install, outdoor_ride().start_unix + 7_200);
    test_engine(install, |e| {
        e.set_activity_edit(
            &renamed,
            &crate::persistence::activity_edits::ActivityEdit {
                name: Some("Mine".to_string()),
                ..Default::default()
            },
        )
    })
    .unwrap()
    .unwrap();

    let second_export = format!(
        "{HEADER}\n\
         1,x,Quarry circuit,Ride,\"Wet, windy\",activities/1.fit.gz\n\
         2,x,Other label,Ride,Ignored,activities/2.fit.gz\n\
         3,x,Ignored name,Ride,,activities/3.fit.gz\n"
    );
    let archive = archive_at(
        second.path(),
        &[
            ("activities.csv", second_export.into_bytes()),
            ("activities/1.fit.gz", gzip(&ride_at(0))),
            ("activities/2.fit.gz", gzip(&ride_at(3_600))),
            ("activities/3.fit.gz", gzip(&ride_at(7_200))),
        ],
    );
    // The athlete scans the export, sees what it would name, and confirms.
    let scanned = scan_of(install, &archive, Origin::Picker);
    assert_eq!(scanned.scan.counts.new, 0, "{:#?}", scanned.scan.counts);
    assert_eq!(
        scanned.scan.counts.enhances, 2,
        "the two rides the index can name are offered: {:#?}",
        scanned.scan.counts
    );
    assert_eq!(
        scanned.scan.counts.held, 1,
        "the edited ride has nothing to fill: {:#?}",
        scanned.scan.counts
    );
    let progress = confirmed(install, scanned.scan.run_id);

    assert_eq!(progress.failed, 0, "{progress:#?}");
    assert_eq!(
        stored_names(install),
        vec![
            ("Dawn ride".to_string(), Some("Ignored".to_string())),
            ("Mine".to_string(), None),
            ("Quarry circuit".to_string(), Some("Wet, windy".to_string())),
        ]
    );
}

/// Scenario: a first export stores two rides with no names, and a second
/// export lists them both. The athlete scans and confirms it, then scans it
/// again.
///
/// Expected behaviour: the second scan offers both rides to be named, so
/// Import is not disabled by held rides; once confirmed, the same export
/// offers nothing, since every name it lists is already held.
#[test]
fn a_named_export_offers_its_held_rides_once() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_index_held_offer.db");
    let install = crate::persistence::engine_install();
    let first = TempDir::new().unwrap();
    let second = TempDir::new().unwrap();
    let bare =
        format!("{HEADER}\n1,x,,Ride,,activities/1.fit.gz\n2,x,,Ride,,activities/2.fit.gz\n");
    let files = |csv: String| {
        vec![
            ("activities.csv", csv.into_bytes()),
            ("activities/1.fit.gz", gzip(&ride_at(0))),
            ("activities/2.fit.gz", gzip(&ride_at(3_600))),
        ]
    };
    run(install, &archive_at(first.path(), &files(bare)));
    let named = format!(
        "{HEADER}\n1,x,Quarry circuit,Ride,,activities/1.fit.gz\n2,x,Hill repeats,Ride,,activities/2.fit.gz\n"
    );
    let archive = archive_at(second.path(), &files(named));

    let scanned = scan_of(install, &archive, Origin::Picker);
    assert_eq!(
        scanned.scan.counts.enhances, 2,
        "{:#?}",
        scanned.scan.counts
    );
    assert_eq!(scanned.scan.counts.held, 0, "{:#?}", scanned.scan.counts);
    confirmed(install, scanned.scan.run_id);

    let again = scan_of(install, &archive, Origin::Picker);
    assert_eq!(again.scan.counts.enhances, 0, "{:#?}", again.scan.counts);
    assert_eq!(again.scan.counts.held, 2, "{:#?}", again.scan.counts);
    assert_eq!(
        stored_names(install),
        vec![
            ("Hill repeats".to_string(), None),
            ("Quarry circuit".to_string(), None),
        ]
    );
}

/// Scenario: a first export stores a ride from its FIT file with no name. A
/// second export holds the same ride as a GPX file, which the library links to
/// that row, and its index names the ride.
///
/// Expected behaviour: the ride is linked, not stored again, and the row takes
/// the second export's name and description.
#[test]
fn a_second_export_names_the_row_a_linked_ride_is_held_as() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_index_linked_default.db");
    let install = crate::persistence::engine_install();
    let first = TempDir::new().unwrap();
    let second = TempDir::new().unwrap();
    let first_export = format!("{HEADER}\n1,x,,Ride,,activities/1.fit.gz\n");
    let archive = archive_at(
        first.path(),
        &[
            ("activities.csv", first_export.into_bytes()),
            ("activities/1.fit.gz", gzip(&untracked_ride())),
        ],
    );
    run(install, &archive);

    let second_export =
        format!("{HEADER}\n2,x,Quarry circuit,Ride,\"Wet, windy\",activities/2.gpx\n");
    let archive = archive_at(
        second.path(),
        &[
            ("activities.csv", second_export.into_bytes()),
            ("activities/2.gpx", gpx_of_ride()),
        ],
    );
    let progress = run(install, &archive);

    assert_eq!(progress.linked, 1, "{progress:#?}");
    assert_eq!(
        stored_names(install),
        vec![("Quarry circuit".to_string(), Some("Wet, windy".to_string()))]
    );
}

mod whole_exports {
    use super::*;
    use crate::ffi_types::{FfiImportEntriesPage, FfiImportFilter, FfiImportFilterKind};
    use veloq_import::testkit::{
        ActivitiesCsvExport, DiConnectExport, ExportRide, RideFile, gpx_ride, tcx_ride,
    };

    /// Write each `(path, bytes)` under `dir`, making the folders they need.
    fn write_all(dir: &Path, entries: &[(String, Vec<u8>)]) {
        for (path, bytes) in entries {
            let at = dir.join(path);
            std::fs::create_dir_all(at.parent().unwrap()).unwrap();
            std::fs::write(at, bytes).unwrap();
        }
    }

    const DAY: i64 = 86_400;

    fn file_start(n: i64) -> i64 {
        outdoor_ride().start_unix + n * DAY
    }

    /// A FIT whose own sport is not the one its index names, a GPX naming no
    /// sport whose listed start is 20 s after its first point, a TCX whose
    /// sport is the format's Other, a second GPX whose sport each layout words
    /// its own way, and an activity entered by hand.
    fn rides() -> Vec<ExportRide> {
        let ride = |id, name: &str, sport: &str, start_unix, file| ExportRide {
            id,
            name: name.to_string(),
            sport: sport.to_string(),
            start_unix,
            utc_offset_secs: 3_600,
            elapsed_secs: 1_800.0,
            distance_m: 12_345.6,
            file,
        };
        vec![
            ride(
                1,
                "Harbour spin",
                "VirtualRide",
                file_start(0),
                RideFile::Fit(outdoor_ride().to_fit()),
            ),
            ride(
                2,
                "Tempo by the lake",
                "Run",
                file_start(1) + 20,
                RideFile::Gpx(gpx_ride(file_start(1), 20, None)),
            ),
            ride(
                3,
                "First chair",
                "Snowboard",
                file_start(2),
                RideFile::Tcx(tcx_ride(file_start(2), 20, "Other")),
            ),
            ride(
                5,
                "Crag afternoon",
                "RockClimbing",
                file_start(4),
                RideFile::Gpx(gpx_ride(file_start(4), 20, None)),
            ),
            ride(
                4,
                "Gym session",
                "WeightTraining",
                file_start(3),
                RideFile::Manual,
            ),
        ]
    }

    /// Each stored ride's name, sport and UTC start, by start.
    fn stored(install: u64) -> Vec<(String, String, String)> {
        let mut rows = test_engine(install, |e| {
            e.db.prepare(
                "SELECT json_extract(raw, '$.name'), json_extract(raw, '$.type'),
                        json_extract(raw, '$.start_date')
                 FROM activity_bodies WHERE activity_id LIKE 'src-file-%'",
            )
            .unwrap()
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))
            .unwrap()
            .map(Result::unwrap)
            .collect::<Vec<(String, String, String)>>()
        })
        .unwrap();
        rows.sort_by(|a, b| a.2.cmp(&b.2));
        rows
    }

    fn expected() -> Vec<(String, String, String)> {
        [
            ("Harbour spin", "Ride", 0),
            ("Tempo by the lake", "Run", 1),
            ("First chair", "Snowboard", 2),
            ("Crag afternoon", "RockClimbing", 4),
        ]
        .iter()
        .map(|(name, sport, day)| (name.to_string(), sport.to_string(), iso(file_start(*day))))
        .collect()
    }

    /// Scenario: an `activities.csv` export holds a gzipped FIT, a GPX naming
    /// no sport, a gzipped TCX naming Other, a row entered by hand, a row whose
    /// file failed to export, and the account's other CSV files.
    ///
    /// Expected behaviour: each ride takes its name from its row and its sport
    /// from the row when the file names none, a FIT keeps its own sport, and
    /// nothing fails.
    #[test]
    fn an_activities_csv_export_gives_each_ride_its_name_sport_and_start() {
        let _serial = crate::test_globals::serial_global_state();
        let _dir = crate::test_globals::init_global_engine("import_export_csv.db");
        let install = crate::persistence::engine_install();
        let files = TempDir::new().unwrap();
        let mut broken = rides()[0].clone();
        broken.start_unix += 10 * DAY;
        let export = ActivitiesCsvExport::new(rides()).broken(broken);
        let archive = files.path().join("export_1234.zip");
        std::fs::write(&archive, export.zip()).unwrap();

        let progress = run(install, &archive);

        assert_eq!((progress.stored, progress.failed), (4, 0), "{progress:#?}");
        assert_eq!(stored(install), expected());
    }

    /// Scenario: a `DI_CONNECT` export lists its rides in JSON summaries paged
    /// across files by start, and holds the files in numbered nested archives
    /// beside monitoring, sleep and heart rate variability files and a second
    /// upload of the FIT, the TCX saved as `.txt` with spaces before its
    /// declaration. Beside them sit heart recording, device and training
    /// backup archives holding no rides.
    ///
    /// Expected behaviour: each summary names one stored ride, which takes its
    /// name and sport from the summary that starts within a minute of it; the
    /// repeat upload is counted as a copy, the FIT files that are not
    /// rides are counted as such, and nothing fails.
    #[test]
    fn a_summaries_export_gives_each_ride_its_name_sport_and_start() {
        let _serial = crate::test_globals::serial_global_state();
        let _dir = crate::test_globals::init_global_engine("import_export_summaries.db");
        let install = crate::persistence::engine_install();
        let files = TempDir::new().unwrap();
        let (name, bytes) = DiConnectExport::new(rides())
            .typed_objects()
            .page_size(2)
            .zip();
        let archive = files.path().join(name);
        std::fs::write(&archive, bytes).unwrap();

        let progress = run(install, &archive);

        assert_eq!(
            (
                progress.stored,
                progress.already_stored,
                progress.not_activity,
                progress.failed
            ),
            (4, 0, 4, 0),
            "{progress:#?}"
        );
        assert_eq!(progress.copies, 1, "{progress:#?}");
        assert_eq!(stored(install), expected());
    }

    /// The summaries export with seventy daily wellness files that sort ahead
    /// of the summaries.
    fn export_with_wellness() -> DiConnectExport {
        let mut export = DiConnectExport::new(rides());
        for n in 0..70 {
            export = export.entry(
                &format!("DI_CONNECT/DI-Connect-Aggregator/UDSFile_{n:03}.json"),
                format!(
                    r#"[{{"calendarDate":"2026-01-{:02}","totalSteps":{n}}}]"#,
                    n % 28 + 1
                )
                .into_bytes(),
            );
        }
        export
    }

    /// Scenario: the export came as two archives picked together, the
    /// summaries in the first and the rides in the second.
    ///
    /// Expected behaviour: the summaries in one archive name the rides in the
    /// other.
    #[test]
    fn a_split_export_reads_its_summaries_across_its_archives() {
        let _serial = crate::test_globals::serial_global_state();
        let _dir = crate::test_globals::init_global_engine("import_export_split.db");
        let install = crate::persistence::engine_install();
        let picked = TempDir::new().unwrap();
        write_all(picked.path(), &export_with_wellness().split_zips());

        run(install, picked.path());

        assert_eq!(stored(install), expected());
    }

    /// Scenario: the export was unpacked into a folder, where seventy daily
    /// wellness files sort ahead of the summaries.
    ///
    /// Expected behaviour: the summaries still name the rides, however many
    /// other JSON files come first.
    #[test]
    fn an_unpacked_export_reads_its_summaries_past_other_json_files() {
        let _serial = crate::test_globals::serial_global_state();
        let _dir = crate::test_globals::init_global_engine("import_export_unpacked.db");
        let install = crate::persistence::engine_install();
        let unpacked = TempDir::new().unwrap();
        write_all(unpacked.path(), &export_with_wellness().entries());

        run(install, unpacked.path());

        assert_eq!(stored(install), expected());
    }

    /// Scenario: the athlete picks a `DI_CONNECT` export and looks at the
    /// preview before importing.
    ///
    /// Expected behaviour: each new ride is listed by the summary's name and
    /// with its sport, not by its file name.
    #[test]
    fn the_preview_lists_each_ride_by_its_listed_name_and_sport() {
        let _serial = crate::test_globals::serial_global_state();
        let _dir = crate::test_globals::init_global_engine("import_export_preview.db");
        let install = crate::persistence::engine_install();
        let files = TempDir::new().unwrap();
        let (name, bytes) = DiConnectExport::new(rides()).zip();
        let archive = files.path().join(name);
        std::fs::write(&archive, bytes).unwrap();

        let scanned = scan_of(install, &archive, Origin::Picker);

        let filter = FfiImportFilter {
            kind: FfiImportFilterKind::New,
            reason: None,
        };
        let page = test_engine(install, |e| {
            FfiImportEntriesPage::read(&e.db, scanned.scan.run_id, &filter, 0, 50)
        })
        .unwrap()
        .expect("the scanned run");
        let mut listed: Vec<(String, Option<String>)> = page
            .entries
            .iter()
            .map(|e| (e.name.clone(), e.sport.clone()))
            .collect();
        listed.sort();
        assert_eq!(
            listed,
            vec![
                (
                    "Crag afternoon".to_string(),
                    Some("RockClimbing".to_string())
                ),
                ("First chair".to_string(), Some("Snowboard".to_string())),
                ("Harbour spin".to_string(), Some("Ride".to_string())),
                ("Tempo by the lake".to_string(), Some("Run".to_string())),
            ]
        );
    }
}
