use super::*;
use crate::fit_synthetic::{Activity, indoor_ride, outdoor_ride};
use std::io::Write;
use std::path::Path;
use std::sync::atomic::AtomicBool;
use tempfile::TempDir;

fn ride_at(offset_secs: i64) -> Vec<u8> {
    let mut ride: Activity = outdoor_ride();
    ride.start_unix += offset_secs;
    ride.to_fit()
}

fn zip_of(entries: &[(&str, Vec<u8>)]) -> Vec<u8> {
    let mut out = std::io::Cursor::new(Vec::new());
    let mut writer = zip::ZipWriter::new(&mut out);
    let options = zip::write::SimpleFileOptions::default();
    for (name, bytes) in entries {
        writer.start_file(*name, options).unwrap();
        writer.write_all(bytes).unwrap();
    }
    writer.finish().unwrap();
    out.into_inner()
}

fn gzip(bytes: &[u8]) -> Vec<u8> {
    let mut encoder = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
    encoder.write_all(bytes).unwrap();
    encoder.finish().unwrap()
}

fn noise(len: usize) -> Vec<u8> {
    let mut state = 0x9E37_79B9_7F4A_7C15_u64;
    (0..len)
        .map(|_| {
            state ^= state << 13;
            state ^= state >> 7;
            state ^= state << 17;
            (state >> 24) as u8
        })
        .collect()
}

fn write(dir: &Path, name: &str, bytes: &[u8]) {
    std::fs::write(dir.join(name), bytes).unwrap();
}

/// A directory of rides, one repeated under another name, a zip holding a
/// ride, a nested zip and a gzipped ride, a truncated file and noise.
fn collection(dir: &Path) {
    write(dir, "a-outdoor.fit", &outdoor_ride().to_fit());
    let mut indoor = indoor_ride();
    indoor.start_unix += 1_800;
    write(dir, "b-indoor.fit", &indoor.to_fit());
    write(dir, "c-outdoor-again.fit", &outdoor_ride().to_fit());
    let nested = zip_of(&[("deep/ride.fit", ride_at(7_200))]);
    let archive = zip_of(&[
        ("one.fit", ride_at(3_600)),
        ("inner.zip", nested),
        ("gz.fit.gz", gzip(&ride_at(10_800))),
    ]);
    write(dir, "d-archive.zip", &archive);
    write(dir, "e-truncated.fit", &outdoor_ride().to_fit()[..600]);
    write(dir, "f-noise.fit", &noise(50_000));
}

fn keys(install: u64) -> Vec<String> {
    let mut keys = test_engine(install, |e| {
        e.db.prepare("SELECT activity_id FROM activity_bodies WHERE activity_id LIKE 'src-file-%'")
            .unwrap()
            .query_map([], |row| row.get::<_, String>(0))
            .unwrap()
            .map(Result::unwrap)
            .collect::<Vec<_>>()
    })
    .unwrap();
    keys.sort();
    keys
}

fn run(install: u64, path: &Path) -> Progress {
    import_with(install, path, &AtomicBool::new(false), |_| {}).expect("the walk finished")
}

/// Scenario: the athlete hands over a directory of rides, an archive of
/// archives and some files that are not rides.
///
/// Expected behaviour: every distinct ride is stored once under a key made from
/// its bytes, the repeat is already in the library, the damaged files are
/// failed against their keys, the curves are refreshed once for the batch, and
/// no sync census can remove what was stored.
#[test]
fn a_collection_stores_each_distinct_ride_once_and_refreshes_once() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_collection.db");
    let install = crate::persistence::engine_install();
    let files = TempDir::new().unwrap();
    collection(files.path());
    crate::net::garmin::ingest::reset_finished_batches();

    let progress = run(install, files.path());

    assert_eq!(progress.stored, 5, "{progress:#?}");
    assert_eq!(progress.already_stored, 1);
    assert_eq!(progress.failed, 2);
    assert_eq!(progress.other_format, 0);
    assert_eq!(keys(install).len(), 5);
    assert_eq!(
        crate::net::garmin::ingest::finished_batches(),
        1,
        "one refresh for the whole collection"
    );
    assert_eq!(progress.failures.len(), 2);
    for failure in &progress.failures {
        let key = failure.key.as_deref().expect("a key");
        assert!(key.starts_with("src-file-"), "{failure:?}");
        assert!(!failure.reason.is_empty());
    }
    let stored_keys = keys(install);
    let (noted, kept) = test_engine(install, |e| {
        let noted = progress
            .failures
            .iter()
            .filter(|f| {
                crate::persistence::activity_sync_failures::of(&e.db, f.key.as_deref().unwrap())
                    .unwrap()
                    .is_some()
            })
            .count();
        let kept = stored_keys
            .iter()
            .filter(|k| {
                crate::persistence::originals::original_of(&e.db, k)
                    .unwrap()
                    .is_some()
            })
            .count();
        (noted, kept)
    })
    .unwrap();
    assert_eq!(noted, 2, "each failure is recorded against its key");
    assert_eq!(kept, 5, "each stored file is kept as the ride's original");

    let removed = test_engine(install, |e| {
        e.reconcile_against_census(&["i1".to_string()], "9999-12-31")
    })
    .unwrap();
    assert!(removed.is_empty(), "a census never names a file row");
    assert_eq!(keys(install).len(), 5);
}

/// Scenario: the same collection is imported again.
///
/// Expected behaviour: nothing new is stored, every ride that was stored is
/// already in the library, and the same files fail again.
#[test]
fn importing_a_collection_again_stores_nothing() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_again.db");
    let install = crate::persistence::engine_install();
    let files = TempDir::new().unwrap();
    collection(files.path());
    run(install, files.path());

    let again = run(install, files.path());

    assert_eq!(again.stored, 0);
    assert_eq!(again.already_stored, 6);
    assert_eq!(again.failed, 2);
    assert_eq!(keys(install).len(), 5);
}

/// Scenario: a job is cancelled after two files and started again on the same
/// collection, and then a different collection is imported.
///
/// Expected behaviour: a cancel keeps what is stored, the second start goes on
/// at the third entry and stores the rest, and a different collection starts at
/// its first entry.
#[test]
fn a_cancelled_import_resumes_at_the_next_entry_of_the_same_collection() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_resume.db");
    let install = crate::persistence::engine_install();
    let files = TempDir::new().unwrap();
    for i in 0..5 {
        write(files.path(), &format!("ride-{i}.fit"), &ride_at(i * 3_600));
    }
    let cancel = AtomicBool::new(false);

    let first = import_with(install, files.path(), &cancel, |progress| {
        if progress.seen == 2 {
            cancel.store(true, std::sync::atomic::Ordering::SeqCst);
        }
    });

    assert!(matches!(first, Err((Halt::Cancelled, _))));
    assert_eq!(keys(install).len(), 2, "what was stored stays");

    let second = run(install, files.path());

    assert_eq!(second.seen, 3, "the third entry is the first one read");
    assert_eq!(second.stored, 3);
    assert_eq!(keys(install).len(), 5);

    let other = TempDir::new().unwrap();
    for i in 0..3 {
        write(
            other.path(),
            &format!("x-{i}.fit"),
            &ride_at(100_000 + i * 3_600),
        );
    }
    let cancel = AtomicBool::new(false);
    let _ = import_with(install, other.path(), &cancel, |progress| {
        if progress.seen == 1 {
            cancel.store(true, std::sync::atomic::Ordering::SeqCst);
        }
    });
    let third = run(install, other.path());
    assert_eq!(
        third.seen, 2,
        "a cancelled collection resumes after its one file"
    );
    let unrelated = TempDir::new().unwrap();
    write(unrelated.path(), "only.fit", &ride_at(900_000));
    assert_eq!(
        run(install, unrelated.path()).seen,
        1,
        "a new collection starts clean"
    );
}

const RUN_START: i64 = 1_600_000_000;

fn iso(unix: i64) -> String {
    chrono::DateTime::from_timestamp(unix, 0)
        .unwrap()
        .format("%Y-%m-%dT%H:%M:%SZ")
        .to_string()
}

/// A GPX of `points` fixes a second apart, a run by its type, with heart rate
/// in a prefixed extension when `timed` and no `time` elements when not.
fn gpx_of(points: i64, timed: bool) -> String {
    let mut out = String::from(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<gpx version=\"1.1\" creator=\"test\" \
         xmlns=\"http://www.topografix.com/GPX/1/1\" \
         xmlns:gpxtpx=\"http://www.garmin.com/xmlschemas/TrackPointExtension/v1\">\n\
         <trk><name>Morning</name><type>running</type><trkseg>\n",
    );
    for i in 0..points {
        let time = if timed {
            format!("<time>{}</time>", iso(RUN_START + i))
        } else {
            String::new()
        };
        out.push_str(&format!(
            "<trkpt lat=\"{:.6}\" lon=\"7.000000\"><ele>{}</ele>{time}\
             <extensions><gpxtpx:TrackPointExtension><gpxtpx:hr>{}</gpxtpx:hr>\
             </gpxtpx:TrackPointExtension></extensions></trkpt>\n",
            46.0 + i as f64 * 0.0001,
            500 + i,
            140 + i
        ));
    }
    out.push_str("</trkseg></trk></gpx>\n");
    out
}

/// A TCX of `points` trackpoints a second apart, a ride by its sport.
fn tcx_of(points: i64) -> String {
    let mut out = String::from(
        "<?xml version=\"1.0\"?>\n<TrainingCenterDatabase \
         xmlns=\"http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2\">\n\
         <Activities><Activity Sport=\"Biking\"><Id>x</Id><Lap StartTime=\"2020-09-13T12:26:40Z\">\
         <Track>\n",
    );
    for i in 0..points {
        out.push_str(&format!(
            "<Trackpoint><Time>{}</Time><Position><LatitudeDegrees>{:.6}</LatitudeDegrees>\
             <LongitudeDegrees>8.000000</LongitudeDegrees></Position>\
             <AltitudeMeters>{}</AltitudeMeters><DistanceMeters>{}</DistanceMeters>\
             <HeartRateBpm><Value>{}</Value></HeartRateBpm><Cadence>85</Cadence>\
             <Extensions><TPX xmlns=\"http://www.garmin.com/xmlschemas/ActivityExtension/v2\">\
             <Watts>{}</Watts></TPX></Extensions></Trackpoint>\n",
            iso(RUN_START + 3_600 + i),
            47.0 + i as f64 * 0.0001,
            400 + i,
            i * 10,
            130 + i,
            200 + i
        ));
    }
    out.push_str("</Track></Lap></Activity></Activities></TrainingCenterDatabase>\n");
    out
}

/// Scenario: entries are named wrongly or are not rides.
///
/// Expected behaviour: a FIT with no `.fit` name is found by its header, a GPX
/// and a TCX are read by their root element whatever the file is named, an
/// unknown file is skipped and not failed, and a resource-fork entry is
/// ignored. A GPX or TCX with no points is failed with a reason.
#[test]
fn entries_are_classified_by_name_then_by_header() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_classify.db");
    let install = crate::persistence::engine_install();
    let files = TempDir::new().unwrap();
    write(files.path(), "renamed.bin", &ride_at(0));
    write(files.path(), "track.gpx", b"<?xml version=\"1.0\"?><gpx/>");
    write(files.path(), "renamed.dat", gpx_of(5, true).as_bytes());
    write(
        files.path(),
        "session.TCX",
        b"<?xml version=\"1.0\"?><TrainingCenterDatabase/>",
    );
    write(files.path(), "notes.txt", b"a note");
    write(files.path(), "._renamed.fit", &noise(100));
    write(files.path(), "ride.FIT.GZ", &gzip(&ride_at(7_200)));

    let progress = run(install, files.path());

    assert_eq!(progress.stored, 3, "{progress:?}");
    assert_eq!(progress.other_format, 0);
    assert_eq!(progress.skipped, 1);
    assert_eq!(progress.failed, 2);
}

const EMPTY_GPX: &[u8] = b"<?xml version=\"1.0\"?><gpx/>";

/// Scenario: a folder holds a bad GPX in a subfolder and an archive, which holds
/// a bad GPX and a nested archive with another.
///
/// Expected behaviour: each failure is named relative to the folder the
/// collection was picked from, and the running line names the last entry the
/// same way. No part of the root path appears in either.
#[test]
fn failures_name_each_entry_relative_to_the_collection_root() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_entry_names.db");
    let install = crate::persistence::engine_install();
    let files = TempDir::new().unwrap();
    std::fs::create_dir(files.path().join("sub")).unwrap();
    write(&files.path().join("sub"), "broken.gpx", EMPTY_GPX);
    let nested = zip_of(&[("worse.gpx", EMPTY_GPX.to_vec())]);
    let pack = zip_of(&[("bad.gpx", EMPTY_GPX.to_vec()), ("inner.zip", nested)]);
    write(files.path(), "pack.zip", &pack);

    let progress = run(install, files.path());

    let names: Vec<&str> = progress.failures.iter().map(|f| f.name.as_str()).collect();
    assert_eq!(
        names,
        [
            "pack.zip/bad.gpx",
            "pack.zip/inner.zip/worse.gpx",
            "sub/broken.gpx"
        ],
        "{progress:#?}"
    );
    assert_eq!(progress.current.as_deref(), Some("sub/broken.gpx"));
}

/// Scenario: the collection is an archive, and its entries include a nested
/// archive and the `__MACOSX` folder a platform leaves in an archive.
///
/// Expected behaviour: entries are named from the archive itself, so the
/// archive's own name is not repeated in front of them, and the platform folder
/// is not part of the collection, so it is neither failed nor named.
#[test]
fn an_archive_collection_names_its_entries_from_the_archive() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_archive_names.db");
    let install = crate::persistence::engine_install();
    let files = TempDir::new().unwrap();
    let nested = zip_of(&[("worse.gpx", EMPTY_GPX.to_vec())]);
    let pack = zip_of(&[
        ("__MACOSX/bad.gpx", EMPTY_GPX.to_vec()),
        ("bad.gpx", EMPTY_GPX.to_vec()),
        ("inner.zip", nested),
    ]);
    let archive = files.path().join("pack.zip");
    std::fs::write(&archive, pack).unwrap();

    let progress = run(install, &archive);

    let names: Vec<&str> = progress.failures.iter().map(|f| f.name.as_str()).collect();
    assert_eq!(names, ["bad.gpx", "inner.zip/worse.gpx"], "{progress:#?}");
    assert_eq!(progress.current.as_deref(), Some("inner.zip/worse.gpx"));
}

/// Scenario: an archive is a bomb: an entry inflates past the largest file the
/// import reads.
///
/// Expected behaviour: the entry is failed with a reason and the job goes on.
#[test]
fn an_entry_that_inflates_past_the_limit_is_failed_not_read() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_bomb.db");
    let install = crate::persistence::engine_install();
    let files = TempDir::new().unwrap();
    let huge = gzip(&vec![0u8; walk::MAX_ENTRY_BYTES as usize + 1]);
    write(files.path(), "bomb.fit.gz", &huge);
    write(files.path(), "ride.fit", &ride_at(0));

    let progress = run(install, files.path());

    assert_eq!(progress.failed, 1);
    assert_eq!(progress.stored, 1);
}

/// Scenario: zips nested three deep, each under the per-level size and
/// together over the budget a walk may hold.
///
/// Expected behaviour: the innermost archive is failed with a reason, and the
/// nested archives never hold more than the budget at once.
#[test]
fn nested_archives_share_one_memory_budget() {
    let files = TempDir::new().unwrap();
    let c_inner = zip_of(&[("ride.fit", ride_at(0))]);
    let b_mid = zip_of(&[("c.zip", c_inner.clone())]);
    let a_outer = zip_of(&[("b.zip", b_mid.clone())]);
    let top = zip_of(&[("a.zip", a_outer.clone())]);
    write(files.path(), "top.zip", &top);
    let budget = (a_outer.len() + b_mid.len()) as u64;

    let mut entries = Vec::new();
    let (walked, peak) = walk::walk_within(files.path(), 0, budget, &mut |_, entry| {
        entries.push(entry);
        std::ops::ControlFlow::Continue(())
    });

    assert!(walked.is_ok());
    assert!(peak <= budget, "peak {peak} over budget {budget}");
    assert_eq!(entries.len(), 1, "{entries:?}");
    assert!(
        matches!(&entries[0], walk::Entry::Fit { bytes: Err(_), .. }),
        "{entries:?}"
    );
}

/// Scenario: the Garmin pass and an import run at once.
///
/// Expected behaviour: one importer at a time, so the second is refused.
#[test]
fn only_one_import_runs_at_a_time() {
    let _serial = crate::test_globals::serial_global_state();
    let first = claim().expect("free");
    assert!(claim().is_none());
    drop(first);
    assert!(claim().is_some());
}

/// Scenario: the screen polls an import that is running, then one that ended,
/// and asks for a second import and a cancel in between.
///
/// Expected behaviour: a poll while the job runs reports running with the
/// counts so far, a second start is refused, a cancel ends the job at its next
/// file with the cancelled halt, and a poll after a finished job reports done
/// with the final counts and the failures by name.
#[test]
fn the_screen_reads_a_running_cancelled_and_finished_import() {
    use crate::ffi_types::{FfiImportHalt, FfiImportPhase, FfiImportProgress};
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_progress.db");
    let install = crate::persistence::engine_install();

    assert_eq!(
        FfiImportProgress::from(Snapshot::default()).phase,
        FfiImportPhase::Idle
    );

    let files = TempDir::new().unwrap();
    for i in 0..40 {
        write(
            files.path(),
            &format!("ride-{i:02}.fit"),
            &ride_at(i * 3_600),
        );
    }
    assert!(start(install, files.path().to_path_buf()));
    assert!(
        !start(install, files.path().to_path_buf()),
        "a second job is refused while one runs"
    );
    let running = FfiImportProgress::from(progress_now());
    assert_eq!(running.phase, FfiImportPhase::Running);
    cancel();
    let cancelled = wait_until_ended();
    assert_eq!(cancelled.phase, FfiImportPhase::Cancelled);
    assert_eq!(cancelled.halt, Some(FfiImportHalt::Cancelled));
    assert!(cancelled.seen < 40, "the job ended before the last file");
    assert_eq!(cancelled.seen, cancelled.stored);

    let rest = TempDir::new().unwrap();
    write(rest.path(), "ride.fit", &ride_at(500_000));
    write(rest.path(), "broken.fit", &noise(50_000));
    assert!(start(install, rest.path().to_path_buf()));
    let done = wait_until_ended();
    assert_eq!(done.phase, FfiImportPhase::Done);
    assert_eq!(done.halt, None);
    assert_eq!((done.seen, done.stored, done.failed), (2, 1, 1));
    assert_eq!(done.failures.len(), 1);
    assert!(done.failures[0].name.ends_with("broken.fit"));
    assert!(!done.failures[0].reason.is_empty());
}

fn wait_until_ended() -> crate::ffi_types::FfiImportProgress {
    use crate::ffi_types::{FfiImportPhase, FfiImportProgress};
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(60);
    loop {
        let read = FfiImportProgress::from(progress_now());
        if read.phase != FfiImportPhase::Running {
            return read;
        }
        assert!(std::time::Instant::now() < deadline, "the job never ended");
        std::thread::sleep(std::time::Duration::from_millis(10));
    }
}

fn device_ride(start_offset: i64, serial: u32, created: i64) -> Vec<u8> {
    let mut ride: Activity = outdoor_ride();
    ride.start_unix += start_offset;
    ride.device = Some((1, 3_990));
    ride.serial = Some(serial);
    ride.time_created = Some(created);
    ride.to_fit()
}

fn originals_held(install: u64) -> Vec<(String, usize)> {
    let mut held = test_engine(install, |e| {
        e.db.prepare("SELECT activity_id, raw_len FROM ride_originals")
            .unwrap()
            .query_map([], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)? as usize))
            })
            .unwrap()
            .map(Result::unwrap)
            .collect::<Vec<_>>()
    })
    .unwrap();
    held.sort();
    held
}

/// Scenario: a platform exports a ride again, written by another program with
/// its own serial number and creation time and the session's start unchanged,
/// and the athlete imports both files. A different ride starts 61 s later.
///
/// Expected behaviour: the second file is counted as already in the library
/// and stores no row; the ride 61 s later is a row of its own.
#[test]
fn a_ride_written_again_with_the_same_start_is_one_row() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_same_ride.db");
    let install = crate::persistence::engine_install();
    let files = TempDir::new().unwrap();
    write(
        files.path(),
        "a-device.fit",
        &device_ride(0, 3_912_345_678, 1_773_470_000),
    );
    write(
        files.path(),
        "b-exported.fit",
        &device_ride(0, 17, 1_773_479_999),
    );
    write(
        files.path(),
        "c-next.fit",
        &device_ride(61, 3_912_345_678, 1_773_480_500),
    );

    let progress = run(install, files.path());

    assert_eq!(progress.stored, 2, "{progress:#?}");
    assert_eq!(progress.already_stored, 1);
    assert_eq!(progress.ambiguous, 0);
    assert_eq!(keys(install).len(), 2);
}

/// Scenario: a head unit's own file and a copy of it that was started
/// differently (a trimmed start) share the device's serial number and creation
/// time.
///
/// Expected behaviour: the device pair decides before the start does, so the
/// copy is already in the library.
#[test]
fn the_same_device_pair_is_one_ride_whatever_the_start() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_same_device.db");
    let install = crate::persistence::engine_install();
    let files = TempDir::new().unwrap();
    write(
        files.path(),
        "a.fit",
        &device_ride(0, 3_912_345_678, 1_773_470_000),
    );
    write(
        files.path(),
        "b.fit",
        &device_ride(600, 3_912_345_678, 1_773_470_000),
    );

    let progress = run(install, files.path());

    assert_eq!(progress.stored, 1, "{progress:#?}");
    assert_eq!(progress.already_stored, 1);
}

/// Scenario: the library already holds two rows that start within a minute of
/// each other, and a file is imported that starts between them.
///
/// Expected behaviour: neither row is chosen, so the file is stored as a row of
/// its own and counted as ambiguous.
#[test]
fn a_file_two_rows_could_be_stores_a_row_and_counts_the_ambiguity() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_ambiguous.db");
    let install = crate::persistence::engine_install();
    let held = TempDir::new().unwrap();
    write(held.path(), "a.fit", &ride_at(-50));
    write(held.path(), "b.fit", &ride_at(50));
    assert_eq!(run(install, held.path()).stored, 2);

    let more = TempDir::new().unwrap();
    write(more.path(), "c.fit", &ride_at(0));
    let progress = run(install, more.path());

    assert_eq!(progress.stored, 1, "{progress:#?}");
    assert_eq!(progress.ambiguous, 1);
    assert_eq!(keys(install).len(), 3);
}

/// Scenario: a ride that intervals.icu already synced is imported as a file,
/// once as a copy that holds nothing more and once as a file with a message
/// the stored original lacks.
///
/// Expected behaviour: neither stores a row; the first is kept as the synced
/// row's original because it keeps none, the second replaces the kept one
/// because it holds more, and a third file that holds less changes nothing.
#[test]
fn a_synced_ride_keeps_the_fuller_file_as_its_original() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_synced_ride.db");
    let install = crate::persistence::engine_install();
    let start = outdoor_ride().start_unix + 7_200;
    test_engine(install, |e| {
        e.db.execute(
            "INSERT INTO activity_bodies (activity_id, date, raw) VALUES ('i77', ?1, '{\"type\":\"Ride\"}')",
            [start],
        )
        .unwrap();
    })
    .unwrap();
    let plain = outdoor_ride().to_fit();
    let mut fuller = outdoor_ride();
    fuller.laps = vec![crate::fit_synthetic::Lap {
        start: 0,
        elapsed_secs: 30.0,
        ..Default::default()
    }];
    let fuller = fuller.to_fit();

    for (name, bytes, expected_len) in [
        ("1-plain.fit", &plain, plain.len()),
        ("2-fuller.fit", &fuller, fuller.len()),
        ("3-plain-again.fit", &ride_at(1), fuller.len()),
    ] {
        let files = TempDir::new().unwrap();
        write(files.path(), name, bytes);
        let progress = run(install, files.path());
        assert_eq!(progress.stored, 0, "{name}: {progress:#?}");
        assert_eq!(progress.already_stored, 1, "{name}");
        assert_eq!(
            originals_held(install),
            vec![("i77".to_string(), expected_len)],
            "{name}"
        );
    }
    assert!(keys(install).is_empty());
}

/// Store a page of synced activities, each `(id, start offset from the
/// synthetic ride in seconds, type)`, as the sync stores it.
fn store_page(install: u64, page: &[(&str, i64, &str)]) {
    let base = outdoor_ride().start_unix + 7_200;
    test_engine(install, |e| {
        let rows: Vec<(String, i64, String)> = page
            .iter()
            .map(|(id, offset, sport)| {
                (
                    id.to_string(),
                    base + offset,
                    format!("{{\"id\":\"{id}\",\"type\":\"{sport}\",\"name\":\"Server {id}\"}}"),
                )
            })
            .collect();
        let ids: Vec<String> = page.iter().map(|(id, _, _)| id.to_string()).collect();
        let metrics = rows
            .iter()
            .map(|(id, date, _)| crate::ActivityMetrics {
                activity_id: id.clone(),
                date: *date,
                sport_type: "Ride".to_string(),
                ..Default::default()
            })
            .collect();
        e.store_synced_activity_bodies("i1", &rows, &ids, metrics)
            .unwrap();
    })
    .unwrap();
}

fn body_keys(install: u64) -> Vec<(String, Option<String>)> {
    test_engine(install, |e| {
        let mut stmt =
            e.db.prepare(
                "SELECT b.activity_id, COALESCE(a.intervals_id, b.intervals_id)
                 FROM activity_bodies b LEFT JOIN activities a ON a.id = b.activity_id
                 ORDER BY b.activity_id",
            )
            .unwrap();
        stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
            .unwrap()
            .map(Result::unwrap)
            .collect()
    })
    .unwrap()
}

/// Scenario: a ride is imported from a file, then the sync brings the same
/// ride from intervals.icu.
///
/// Expected behaviour: the library holds one ride, the file's row, which takes
/// the server id and the server's body and keeps the file's track. A page entry
/// 61 s away is a ride of its own, a second page changes nothing, and two file
/// rows within a minute of one start link neither.
#[test]
fn a_synced_page_links_to_the_file_row_of_the_same_ride() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_then_sync.db");
    let install = crate::persistence::engine_install();
    let files = TempDir::new().unwrap();
    write(files.path(), "a.fit", &outdoor_ride().to_fit());
    assert_eq!(run(install, files.path()).stored, 1);
    let file_key = keys(install).remove(0);
    let points = track_points(install, &file_key);
    assert!(points.is_some());

    store_page(install, &[("i501", 0, "Ride"), ("i502", 61, "Ride")]);

    assert_eq!(
        body_keys(install),
        vec![
            ("i502".to_string(), None),
            (file_key.clone(), Some("i501".to_string())),
        ]
    );
    assert_eq!(track_points(install, &file_key), points);
    let name: String = test_engine(install, |e| {
        e.db.query_row(
            "SELECT json_extract(raw, '$.name') FROM activity_bodies WHERE activity_id = ?1",
            [&file_key],
            |row| row.get(0),
        )
        .unwrap()
    })
    .unwrap();
    assert_eq!(name, "Server i501");
    let owed = test_engine(install, |e| {
        e.db.query_row(
            "SELECT COUNT(*) FROM activities WHERE id LIKE 'src-%' AND intervals_id IS NULL",
            [],
            |row| row.get::<_, i64>(0),
        )
        .unwrap()
    })
    .unwrap();
    assert_eq!(owed, 0);

    let before = body_keys(install);
    store_page(install, &[("i501", 0, "Ride"), ("i502", 61, "Ride")]);
    assert_eq!(body_keys(install), before);
}

/// Scenario: the page's ride has another sport, or two file rows both match it.
///
/// Expected behaviour: the page entry is stored on its own and no file row is
/// linked.
#[test]
fn a_synced_page_links_to_no_file_row_it_may_not_be() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_then_sync_ambiguous.db");
    let install = crate::persistence::engine_install();
    let held = TempDir::new().unwrap();
    write(held.path(), "a.fit", &ride_at(-50));
    write(held.path(), "b.fit", &ride_at(50));
    assert_eq!(run(install, held.path()).stored, 2);

    store_page(install, &[("i601", 0, "Ride"), ("i602", 0, "Run")]);

    let rows = body_keys(install);
    assert_eq!(rows.len(), 4, "{rows:?}");
    assert_eq!(
        rows.iter().filter(|(_, id)| id.is_some()).count(),
        0,
        "{rows:?}"
    );
}

/// A ride synced from intervals.icu: its body and metrics stored under `id`,
/// the census saying a track exists upstream, and no track or series held.
/// The start is the synthetic ride's, on the wall clock.
fn synced_ride_without_track(install: u64, id: &str, interval_body: Option<&str>) {
    let start = outdoor_ride().start_unix + 7_200;
    test_engine(install, |e| {
        e.record_activity_census(
            "i1",
            &[crate::net::types::ActivityCensusEntry {
                id: id.to_string(),
                start_date_local: Some("2026-03-14T09:00:00".to_string()),
                created: Some("2026-03-14T08:00:00Z".to_string()),
                icu_sync_date: Some("2026-03-14T08:10:00Z".to_string()),
                has_latlng: true,
                has_series: true,
            }],
        )
        .unwrap();
        e.store_synced_activity_bodies(
            "i1",
            &[(
                id.to_string(),
                start,
                format!("{{\"id\":\"{id}\",\"type\":\"Ride\"}}"),
            )],
            &[id.to_string()],
            vec![crate::ActivityMetrics {
                activity_id: id.to_string(),
                date: start,
                sport_type: "Ride".to_string(),
                ..Default::default()
            }],
        )
        .unwrap();
        if let Some(body) = interval_body {
            e.set_interval_body(id, body).unwrap();
        }
    })
    .unwrap();
}

fn track_points(install: u64, id: &str) -> Option<i64> {
    test_engine(install, |e| {
        e.db.query_row(
            "SELECT point_count FROM gps_tracks WHERE activity_id = ?1",
            [id],
            |row| row.get(0),
        )
        .ok()
    })
    .unwrap()
}

fn series_rows(install: u64, id: &str) -> Vec<String> {
    test_engine(install, |e| {
        let mut stmt =
            e.db.prepare("SELECT kind FROM activity_streams WHERE activity_id = ?1 ORDER BY kind")
                .unwrap();
        stmt.query_map([id], |row| row.get::<_, String>(0))
            .unwrap()
            .map(Result::unwrap)
            .collect()
    })
    .unwrap()
}

fn owed_tracks(install: u64) -> Vec<String> {
    test_engine(install, |e| {
        e.gps_fetch_candidates("i1", "2026-01-01", "2026-12-31")
            .into_iter()
            .map(|c| c.activity_id)
            .collect()
    })
    .unwrap()
}

/// Scenario: a ride synced from intervals.icu holds its body and metrics and no
/// track, and the athlete imports a file of the same start and sport.
///
/// Expected behaviour: the file's track, series, time stream and elevation
/// state are stored under the synced row, so the ride is no longer owed a
/// track or a series download. The file is also the row's original.
#[test]
fn a_file_of_a_synced_ride_supplies_its_track_and_series() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_supplies_track.db");
    let install = crate::persistence::engine_install();
    synced_ride_without_track(install, "i77", None);
    assert_eq!(owed_tracks(install), vec!["i77".to_string()]);
    let files = TempDir::new().unwrap();
    write(files.path(), "ride.fit", &outdoor_ride().to_fit());

    let progress = run(install, files.path());

    assert_eq!(progress.stored, 0, "{progress:#?}");
    assert_eq!(progress.already_stored, 1);
    assert_eq!(track_points(install, "i77"), Some(30));
    let kinds = series_rows(install, "i77");
    assert!(kinds.contains(&"heartrate".to_string()), "{kinds:?}");
    assert!(kinds.contains(&"watts".to_string()), "{kinds:?}");
    let (time, elevation, missing) = test_engine(install, |e| {
        (
            e.db.query_row(
                "SELECT point_count FROM time_streams WHERE activity_id = 'i77'",
                [],
                |row| row.get::<_, i64>(0),
            )
            .ok(),
            e.elevation_state_of_track("i77"),
            e.activities_missing_streams(3).unwrap(),
        )
    })
    .unwrap();
    assert_eq!(time, Some(30));
    assert!(elevation.is_some());
    assert!(missing.is_empty(), "{missing:?}");
    assert!(owed_tracks(install).is_empty(), "no download is owed");
    assert_eq!(keys(install).len(), 0, "no second row");
    assert_eq!(originals_held(install).len(), 1);
}

/// Scenario: the synced ride already holds a track, from a download, and a file
/// of the same ride with fewer samples is imported.
///
/// Expected behaviour: the stored track and series stay as they were.
#[test]
fn a_file_does_not_replace_the_track_a_synced_ride_holds() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_keeps_track.db");
    let install = crate::persistence::engine_install();
    synced_ride_without_track(install, "i77", None);
    let files = TempDir::new().unwrap();
    write(files.path(), "ride.fit", &outdoor_ride().to_fit());
    run(install, files.path());
    assert_eq!(track_points(install, "i77"), Some(30));
    let before = series_rows(install, "i77");

    let mut shorter = outdoor_ride();
    shorter.samples.truncate(20);
    write(files.path(), "ride.fit", &shorter.to_fit());
    run(install, files.path());

    assert_eq!(track_points(install, "i77"), Some(30));
    assert_eq!(series_rows(install, "i77"), before);
}

/// Scenario: the synced ride holds an interval body whose laps reach past the
/// samples of the file, which is then not the recording those laps address.
///
/// Expected behaviour: nothing is stored from the file and the track stays
/// owed, so the laps keep addressing the server's own samples. A last lap that
/// ends at the file's sample count, the position the server's own last lap ends at, does
/// not hold the file back.
#[test]
fn a_file_the_laps_cannot_address_is_not_stored() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_laps_address.db");
    let install = crate::persistence::engine_install();
    let laps = |end: u32| {
        format!(
            "{{\"icu_intervals\":[{{\"id\":1,\"type\":\"WORK\",\"start_index\":0,\"end_index\":{end}}}]}}"
        )
    };
    synced_ride_without_track(install, "i77", Some(&laps(100)));
    let files = TempDir::new().unwrap();
    write(files.path(), "ride.fit", &outdoor_ride().to_fit());

    run(install, files.path());

    assert_eq!(track_points(install, "i77"), None);
    assert!(series_rows(install, "i77").is_empty());
    assert_eq!(owed_tracks(install), vec!["i77".to_string()]);

    test_engine(install, |e| e.set_interval_body("i77", &laps(30)).unwrap()).unwrap();
    let again = TempDir::new().unwrap();
    write(again.path(), "ride-again.fit", &outdoor_ride().to_fit());
    run(install, again.path());

    assert_eq!(track_points(install, "i77"), Some(30));
    assert!(owed_tracks(install).is_empty());
}

fn laps_to(end: u32) -> String {
    format!(
        "{{\"icu_intervals\":[{{\"id\":1,\"type\":\"WORK\",\"start_index\":0,\"end_index\":{end}}}]}}"
    )
}

fn check_of(install: u64, id: &str) -> Option<crate::persistence::FileTrackCheck> {
    test_engine(install, |e| e.file_track_check(id)).unwrap()
}

/// Scenario: a file of a synced ride is imported before the ride's interval
/// body arrives, so nothing contradicts it, and the body that arrives then
/// ends at a record count the file does not hold.
///
/// Expected behaviour: the track and series the file supplied are withdrawn,
/// the ride is owed its download again, the ride keeps its body, and the row
/// records the file's count against the server's. A body that ends at the
/// file's count leaves the track in place.
#[test]
fn an_interval_body_that_arrives_after_the_file_withdraws_a_track_it_contradicts() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_late_laps.db");
    let install = crate::persistence::engine_install();
    synced_ride_without_track(install, "i77", None);
    let files = TempDir::new().unwrap();
    write(files.path(), "ride.fit", &outdoor_ride().to_fit());
    run(install, files.path());
    assert_eq!(track_points(install, "i77"), Some(30));
    assert_eq!(
        check_of(install, "i77"),
        Some(crate::persistence::FileTrackCheck {
            file_records: 30,
            server_records: None,
            supplied: true,
        })
    );

    test_engine(install, |e| {
        e.set_interval_body("i77", &laps_to(30)).unwrap()
    })
    .unwrap();
    assert_eq!(track_points(install, "i77"), Some(30));
    assert_eq!(check_of(install, "i77").unwrap().server_records, Some(30));

    test_engine(install, |e| {
        e.set_interval_body("i77", &laps_to(31)).unwrap()
    })
    .unwrap();

    assert_eq!(track_points(install, "i77"), None);
    assert!(series_rows(install, "i77").is_empty());
    assert!(owed_tracks(install).contains(&"i77".to_string()));
    assert_eq!(
        check_of(install, "i77"),
        Some(crate::persistence::FileTrackCheck {
            file_records: 30,
            server_records: Some(31),
            supplied: false,
        })
    );
    let body_kept = test_engine(install, |e| e.get_activity_body("i77").is_some()).unwrap();
    assert!(body_kept);
}

fn assert_file_of_other_count_is_refused(db: &str, server_records: u32) {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine(db);
    let install = crate::persistence::engine_install();
    synced_ride_without_track(install, "i77", Some(&laps_to(server_records)));
    let files = TempDir::new().unwrap();
    write(files.path(), "ride.fit", &outdoor_ride().to_fit());

    run(install, files.path());

    assert_eq!(track_points(install, "i77"), None);
    assert!(series_rows(install, "i77").is_empty());
    assert_eq!(
        check_of(install, "i77"),
        Some(crate::persistence::FileTrackCheck {
            file_records: 30,
            server_records: Some(server_records),
            supplied: false,
        })
    );
}

/// Scenario: the synced ride's interval body ends one record after the file's
/// count of 30, or one record before it.
///
/// Expected behaviour: the file is not used and the row records the mismatch.
#[test]
fn a_file_with_fewer_records_than_the_server_is_not_used_and_is_recorded() {
    assert_file_of_other_count_is_refused("import_fewer_records.db", 31);
}

#[test]
fn a_file_with_more_records_than_the_server_is_not_used_and_is_recorded() {
    assert_file_of_other_count_is_refused("import_more_records.db", 29);
}

/// Scenario: a collection holds one GPX with heart rate in an extension and
/// one TCX with heart rate, cadence and power, ten points each, and a GPX
/// whose points carry no times.
///
/// Expected behaviour: the first two are stored as rows under file keys with a
/// track, a start from the first point, the sport the file names and the
/// original kept in its own format; the third is failed with a reason.
#[test]
fn gpx_and_tcx_files_are_stored_as_rides() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_gpx_tcx.db");
    let install = crate::persistence::engine_install();
    let files = TempDir::new().unwrap();
    write(files.path(), "a-run.gpx", gpx_of(10, true).as_bytes());
    write(files.path(), "b-ride.tcx", tcx_of(10).as_bytes());
    write(files.path(), "c-untimed.gpx", gpx_of(10, false).as_bytes());

    let progress = run(install, files.path());

    assert_eq!(progress.stored, 2, "{progress:#?}");
    assert_eq!(progress.failed, 1);
    let failure = &progress.failures[0];
    assert!(failure.name.ends_with("c-untimed.gpx"));
    assert!(failure.reason.contains("timestamps"), "{failure:?}");
    let stored = keys(install);
    assert_eq!(stored.len(), 2);
    let rows = test_engine(install, |e| {
        stored
            .iter()
            .map(|key| {
                let (raw, format): (String, String) =
                    e.db.query_row(
                        "SELECT b.raw, o.format FROM activity_bodies b
                         JOIN ride_originals o ON o.activity_id = b.activity_id
                         WHERE b.activity_id = ?1",
                        [key],
                        |r| Ok((r.get(0)?, r.get(1)?)),
                    )
                    .unwrap();
                (
                    serde_json::from_str::<serde_json::Value>(&raw).unwrap(),
                    format,
                )
            })
            .collect::<Vec<_>>()
    })
    .unwrap();
    let find = |sport: &str| rows.iter().find(|(raw, _)| raw["type"] == sport).unwrap();
    let (run_raw, run_format) = find("Run");
    assert_eq!(run_format, "gpx");
    assert_eq!(
        run_raw["start_date_local"],
        iso(RUN_START).trim_end_matches('Z')
    );
    assert_eq!(run_raw["moving_time"], 9);
    assert!(run_raw["average_heartrate"].as_f64().unwrap() > 140.0);
    let (ride_raw, ride_format) = find("Ride");
    assert_eq!(ride_format, "tcx");
    assert_eq!(ride_raw["distance"], 90.0);
    assert!(ride_raw["icu_average_watts"].as_f64().unwrap() > 200.0);
    assert!(ride_raw["average_cadence"].as_f64().unwrap() > 80.0);
    let tracked = test_engine(install, |e| {
        stored
            .iter()
            .filter(|k| {
                e.db.query_row(
                    "SELECT count(*) FROM gps_tracks WHERE activity_id = ?1",
                    [k],
                    |r| r.get::<_, i64>(0),
                )
                .unwrap_or(0)
                    > 0
            })
            .count()
    })
    .unwrap();
    assert_eq!(tracked, 2, "each row has its track");

    let again = run(install, files.path());
    assert_eq!(again.stored, 0);
    assert_eq!(again.already_stored, 2, "the same bytes are one row");
}

/// Scenario: a library export arrives from the linked browser, which hands
/// every archive to the one job.
///
/// Expected behaviour: a decrypted export restores its record and stores its
/// rides rather than walking its entries as recordings, and an encrypted one,
/// which the job holds no key for, ends with the message that asks for one and
/// writes nothing.
#[test]
fn a_library_export_handed_to_the_job_is_restored_not_walked() {
    use crate::ffi_types::{FfiImportHalt, FfiImportPhase};
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_library_job.db");
    let install = crate::persistence::engine_install();
    crate::objects::sync::set_credentials_from_native("api_key", "test-secret", "athlete-1")
        .unwrap();
    let record = serde_json::json!({
        "version": 1,
        "athlete_id": "athlete-1",
        "entries": [{"table": "settings", "values": {"key": "units", "value": "miles"}}]
    });
    let index = serde_json::json!({
        "format": 1,
        "rides": [{ "key": "lone", "source": "unknown", "start": 1, "kinds": ["original.fit"] }]
    });
    let export = zip_of(&[
        ("record.json", serde_json::to_vec(&record).unwrap()),
        ("rides/lone/original.fit", ride_at(0)),
        ("library.json", serde_json::to_vec(&index).unwrap()),
    ]);
    let files = TempDir::new().unwrap();
    write(files.path(), "export.zip", &export);

    assert!(start(install, files.path().join("export.zip")));
    let done = wait_until_ended();

    assert_eq!(done.phase, FfiImportPhase::Done, "{done:#?}");
    assert_eq!((done.seen, done.stored, done.failed), (1, 1, 0));
    let units = test_engine(install, |e| e.get_setting("units").unwrap()).unwrap();
    assert_eq!(units.as_deref(), Some("miles"));

    let sealing =
        crate::persistence::seal::Sealing::new(b"1234", &mut crate::persistence::seal::OsRandom)
            .unwrap();
    let sealed = crate::persistence::seal::seal(
        &zip_of(&[("record.json", serde_json::to_vec(&record).unwrap())]),
        crate::persistence::seal::Kind::Record,
        &sealing,
        &mut crate::persistence::seal::OsRandom,
    )
    .unwrap();
    write(
        files.path(),
        "export.sealed.zip",
        &zip_of(&[("veloq-record.sealed", sealed)]),
    );
    assert!(start(install, files.path().join("export.sealed.zip")));
    let refused = wait_until_ended();
    crate::objects::sync::clear_test_credentials();

    assert_eq!(refused.phase, FfiImportPhase::Stopped, "{refused:#?}");
    assert_eq!(
        refused.halt,
        Some(FfiImportHalt::Unreadable {
            reason: crate::persistence::record_backup::SEALED_NEEDS_SECRET.to_string()
        })
    );
    assert_eq!(refused.stored, 0);
}

#[test]
fn reads_name_follows_the_walk_naming_rule() {
    for name in ["a.fit", "A.FIT", "ride.gpx", "x.TCX", "x.zip", "ride.fit.gz"] {
        assert!(reads_name(name), "{name} is read");
    }
    for name in ["GarminDevice.xml", ".DS_Store", "song.mp3", "._a.fit", "noext"] {
        assert!(!reads_name(name), "{name} is left out");
    }
}
