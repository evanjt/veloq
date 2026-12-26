use super::*;
use crate::fit::synthetic::{Activity, indoor_ride, outdoor_ride};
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

/// A zip holding one entry flagged as encrypted. The importer refuses on the
/// flag, so the entry is stored plain and its flag bit is set in both headers.
fn encrypted_zip(name: &str) -> Vec<u8> {
    let mut out = std::io::Cursor::new(Vec::new());
    let mut writer = zip::ZipWriter::new(&mut out);
    writer
        .start_file(name, zip::write::SimpleFileOptions::default())
        .unwrap();
    writer.write_all(b"not read").unwrap();
    writer.finish().unwrap();
    let mut bytes = out.into_inner();
    let local = bytes.windows(4).position(|w| w == b"PK\x03\x04").unwrap();
    bytes[local + 6] |= 1;
    let central = bytes.windows(4).position(|w| w == b"PK\x01\x02").unwrap();
    bytes[central + 8] |= 1;
    bytes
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
    assert_eq!(progress.already_stored, 0);
    assert_eq!(
        progress.copies, 1,
        "the repeat is a copy within the collection"
    );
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
        assert_eq!(failure.reason.reason, FfiImportReason::DidNotDecode);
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

/// Scenario: a collection larger than one batch is imported with the feed
/// listening.
///
/// Expected behaviour: the feed is told the library changed while the job is
/// still walking, once per settled batch, and not only when it ends.
#[test]
fn each_settled_batch_tells_the_feed_before_the_job_ends() {
    use crate::observer::{flush, recorder::Recorder, set_observer};
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_announces.db");
    let install = crate::persistence::engine_install();
    let files = TempDir::new().unwrap();
    for i in 0..(FILES_PER_BATCH + 5) {
        let offset = i64::try_from(i).unwrap() * 7_200;
        write(files.path(), &format!("ride-{i:03}.fit"), &ride_at(offset));
    }
    let recorder = Recorder::new();
    set_observer(Some(recorder.clone()));
    flush();
    let mut heard_at_end_of_walk = 0;
    let total = FILES_PER_BATCH + 5;
    let progress = import_with(install, files.path(), &AtomicBool::new(false), |progress| {
        if usize::try_from(progress.seen).unwrap() == total {
            heard_at_end_of_walk = recorder
                .events()
                .iter()
                .filter(|e| *e == "activities_stored")
                .count();
        }
    })
    .expect("the walk finished");
    let heard = recorder
        .events()
        .iter()
        .filter(|e| *e == "activities_stored")
        .count();
    set_observer(None);

    assert_eq!(progress.stored as usize, total);
    assert!(
        heard_at_end_of_walk >= 1,
        "the first full batch announced nothing before the walk ended"
    );
    assert!(heard >= 2, "the closing batch announces too: {heard}");
}

/// Scenario: a collection of exactly one batch is imported.
///
/// Expected behaviour: the batch's rows, their identities, laps, failures and
/// the run's entry checkpoints commit together, so the engine's connection
/// commits a handful of times for the whole job and not several per file.
#[test]
fn a_batch_of_files_commits_once_with_its_checkpoints() {
    use std::sync::atomic::{AtomicUsize, Ordering};
    static COMMITS: AtomicUsize = AtomicUsize::new(0);
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_one_commit.db");
    let install = crate::persistence::engine_install();
    let files = TempDir::new().unwrap();
    for i in 0..FILES_PER_BATCH {
        let offset = i64::try_from(i).unwrap() * 7_200;
        write(files.path(), &format!("ride-{i:03}.fit"), &ride_at(offset));
    }
    COMMITS.store(0, Ordering::SeqCst);
    test_engine(install, |e| {
        e.db.commit_hook(Some(|| {
            COMMITS.fetch_add(1, Ordering::SeqCst);
            false
        }))
        .unwrap();
    })
    .unwrap();

    let progress = run(install, files.path());

    test_engine(install, |e| e.db.commit_hook(None::<fn() -> bool>).unwrap()).unwrap();
    assert_eq!(progress.stored as usize, FILES_PER_BATCH, "{progress:#?}");
    assert_eq!(keys(install).len(), FILES_PER_BATCH);
    let commits = COMMITS.load(Ordering::SeqCst);
    assert!(
        commits <= 6,
        "{commits} commits for {FILES_PER_BATCH} files, one batch"
    );
}

/// Scenario: the same collection is imported twice.
///
/// Expected behaviour: the second run's record counts the files the library
/// already held as skipped and none as changed, and names its import run.
#[test]
fn a_repeat_import_records_held_files_as_skipped_not_changed() {
    use crate::persistence::job_runs::{
        BackgroundJob, RunItemKind, job_run_history_of, job_run_items,
    };
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_skipped.db");
    let install = crate::persistence::engine_install();
    let files = TempDir::new().unwrap();
    collection(files.path());
    run(install, files.path());
    let again = run(install, files.path());

    let (entry, items) = test_engine(install, |e| {
        let entry = job_run_history_of(&e.db, BackgroundJob::CollectionImport, 1)
            .unwrap()
            .remove(0);
        let items = job_run_items(&e.db, entry.id.0 as i64).unwrap().unwrap();
        (entry, items)
    })
    .unwrap();

    assert_eq!(entry.changed, 0);
    assert_eq!(items.skipped, again.already_stored);
    assert!(items.skipped > 0);
    assert!(items.items.iter().any(|i| i.kind == RunItemKind::Import));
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
    assert_eq!(again.already_stored, 5);
    assert_eq!(again.copies, 1);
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

    assert!(matches!(first, Err(stopped) if stopped.0 == Halt::Cancelled));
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
    gpx_from(RUN_START, points, timed)
}

/// [`gpx_of`] with its first fix stamped `start` in UTC.
fn gpx_from(start: i64, points: i64, timed: bool) -> String {
    let mut out = String::from(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<gpx version=\"1.1\" creator=\"test\" \
         xmlns=\"http://www.topografix.com/GPX/1/1\" \
         xmlns:gpxtpx=\"http://www.garmin.com/xmlschemas/TrackPointExtension/v1\">\n\
         <trk><name>Morning</name><type>running</type><trkseg>\n",
    );
    for i in 0..points {
        let time = if timed {
            format!("<time>{}</time>", iso(start + i))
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

/// A GPX holding nothing, made distinct by `n` trailing line breaks so that no
/// two of them are copies of one file.
fn empty_gpx(n: usize) -> Vec<u8> {
    let mut bytes = EMPTY_GPX.to_vec();
    bytes.extend(std::iter::repeat_n(b'\n', n));
    bytes
}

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
    write(&files.path().join("sub"), "broken.gpx", &empty_gpx(0));
    let nested = zip_of(&[("worse.gpx", empty_gpx(1))]);
    let pack = zip_of(&[("bad.gpx", empty_gpx(2)), ("inner.zip", nested)]);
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
    let nested = zip_of(&[("worse.gpx", empty_gpx(1))]);
    let pack = zip_of(&[
        ("__MACOSX/bad.gpx", empty_gpx(0)),
        ("bad.gpx", empty_gpx(2)),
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
/// Expected behaviour: the archive that no longer fits in memory is walked from
/// disk, its ride is read, and the nested archives never hold more than the
/// budget at once.
#[test]
fn nested_archives_past_the_memory_budget_are_walked_from_disk() {
    let files = TempDir::new().unwrap();
    let c_inner = zip_of(&[("ride.fit", ride_at(0))]);
    let b_mid = zip_of(&[("c.zip", c_inner.clone())]);
    let a_outer = zip_of(&[("b.zip", b_mid.clone())]);
    let top = zip_of(&[("a.zip", a_outer.clone())]);
    write(files.path(), "top.zip", &top);
    let budget = (a_outer.len() + b_mid.len()) as u64;

    let (entries, peak) = walk_entries(files.path(), budget);

    assert!(peak <= budget, "peak {peak} over budget {budget}");
    assert_eq!(entries.len(), 1, "{entries:?}");
    assert!(
        matches!(&entries[0], walk::Entry::Fit { name, bytes: Ok(_) } if name == "top.zip/a.zip/b.zip/c.zip/ride.fit"),
        "{entries:?}"
    );
}

/// Scenario: an inner zip is larger than the whole budget, and holds two rides.
///
/// Expected behaviour: both rides are read, and the archive is never held in
/// memory.
#[test]
fn an_inner_archive_larger_than_the_budget_still_yields_its_rides() {
    let files = TempDir::new().unwrap();
    let inner = zip_of(&[("one.fit", ride_at(0)), ("two.fit", ride_at(3_600))]);
    write(
        files.path(),
        "top.zip",
        &zip_of(&[("inner.zip", inner.clone())]),
    );

    let (entries, peak) = walk_entries(files.path(), inner.len() as u64 / 2);

    assert_eq!(peak, 0);
    let names: Vec<&str> = entries.iter().map(entry_name).collect();
    assert_eq!(
        names,
        ["top.zip/inner.zip/one.fit", "top.zip/inner.zip/two.fit"]
    );
    assert!(
        entries
            .iter()
            .all(|e| matches!(e, walk::Entry::Fit { bytes: Ok(_), .. }))
    );
}

fn walk_entries(root: &Path, budget: u64) -> (Vec<walk::Entry>, u64) {
    let mut entries = Vec::new();
    let (walked, peak) = walk::walk_within(
        root,
        0,
        budget,
        walk::MAX_SPILL_BYTES,
        &std::env::temp_dir(),
        &mut |_, entry| {
            entries.push(entry);
            std::ops::ControlFlow::Continue(())
        },
    );
    assert!(walked.is_ok(), "{walked:?}");
    (entries, peak)
}

fn entry_name(entry: &walk::Entry) -> &str {
    match entry {
        walk::Entry::Fit { name, .. }
        | walk::Entry::OtherFormat { name, .. }
        | walk::Entry::Skipped { name } => name,
    }
}

fn tar_of(entries: &[(&str, Vec<u8>)]) -> Vec<u8> {
    let mut out = Vec::new();
    for (name, bytes) in entries {
        let mut header = [0u8; 512];
        header[..name.len()].copy_from_slice(name.as_bytes());
        header[100..108].copy_from_slice(b"0000644\0");
        header[124..136].copy_from_slice(format!("{:011o}\0", bytes.len()).as_bytes());
        header[148..156].copy_from_slice(b"        ");
        header[156] = b'0';
        header[257..263].copy_from_slice(b"ustar\0");
        let sum: u32 = header.iter().map(|b| u32::from(*b)).sum();
        header[148..156].copy_from_slice(format!("{sum:06o}\0 ").as_bytes());
        out.extend_from_slice(&header);
        out.extend_from_slice(bytes);
        out.resize(out.len().div_ceil(512) * 512, 0);
    }
    out.extend_from_slice(&[0u8; 1024]);
    out
}

/// Scenario: a gzipped tar holds two rides, a plain tar holds one, and a zip
/// holds a gzipped tar.
///
/// Expected behaviour: every ride is read, named under the archive that holds
/// it, and an entry the import skips does not shift the ones after it.
#[test]
fn tar_archives_are_walked_plain_gzipped_and_nested() {
    let files = TempDir::new().unwrap();
    let pair = tar_of(&[
        ("rides/one.fit", ride_at(0)),
        ("notes.txt", b"not a ride".to_vec()),
        ("rides/two.fit", ride_at(3_600)),
    ]);
    write(files.path(), "a-pair.tar.gz", &gzip(&pair));
    write(
        files.path(),
        "b-single.tar",
        &tar_of(&[("solo.fit", ride_at(7_200))]),
    );
    write(
        files.path(),
        "c-short.tgz",
        &gzip(&tar_of(&[("short.fit", ride_at(9_000))])),
    );
    let boxed = zip_of(&[(
        "box.tar.gz",
        gzip(&tar_of(&[("deep.fit", ride_at(10_800))])),
    )]);
    write(files.path(), "d-box.zip", &boxed);

    let (entries, _) = walk_entries(files.path(), 256 * 1024 * 1024);

    let rides: Vec<&str> = entries
        .iter()
        .filter(|e| matches!(e, walk::Entry::Fit { bytes: Ok(_), .. }))
        .map(entry_name)
        .collect();
    assert_eq!(
        rides,
        [
            "a-pair.tar/rides/one.fit",
            "a-pair.tar/rides/two.fit",
            "b-single.tar/solo.fit",
            "c-short.tar/short.fit",
            "d-box.zip/box.tar/deep.fit",
        ],
        "{entries:?}"
    );
    assert_eq!(entries.len(), 6, "the notes file is one skipped entry");
}

/// Scenario: a tar is cut off inside an entry.
///
/// Expected behaviour: the entries before the cut are read and the cut is
/// failed by name, rather than the walk erroring out.
#[test]
fn a_truncated_tar_fails_its_last_entry_and_keeps_the_rest() {
    let files = TempDir::new().unwrap();
    let mut bytes = tar_of(&[("a.fit", ride_at(0)), ("b.fit", ride_at(3_600))]);
    let first = 512 + ride_at(0).len().div_ceil(512) * 512;
    bytes.truncate(first + 512 + 100);
    write(files.path(), "cut.tar", &bytes);

    let (entries, _) = walk_entries(files.path(), 256 * 1024 * 1024);

    assert!(!entries.is_empty(), "{entries:?}");
    assert!(
        entries
            .iter()
            .any(|e| matches!(e, walk::Entry::Fit { bytes: Err(_), .. })),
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

/// Scenario: a record restore, then another import, holds the library when the
/// athlete starts or confirms an import.
///
/// Expected behaviour: the refusal names the holder, so the screen can word a
/// restore apart from another import.
#[test]
fn a_refused_start_or_confirm_names_the_holder() {
    use crate::net::writer::{FfiWriterHolder, claim};
    let _serial = crate::test_globals::serial_global_state();
    let path = PathBuf::from("/nonexistent/collection");

    let restore = claim(FfiWriterHolder::RecordRestore).expect("free");
    assert_eq!(
        start(1, path.clone(), Origin::Picker),
        Err(FfiWriterHolder::RecordRestore)
    );
    assert_eq!(confirm(1, 7), Err(FfiWriterHolder::RecordRestore));
    drop(restore);

    let other = claim(FfiWriterHolder::Import).expect("free");
    assert_eq!(start(1, path, Origin::Picker), Err(FfiWriterHolder::Import));
    assert_eq!(confirm(1, 7), Err(FfiWriterHolder::Import));
    drop(other);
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
    assert!(start(install, files.path().to_path_buf(), Origin::Picker).is_ok());
    assert!(
        start(install, files.path().to_path_buf(), Origin::Picker).is_err(),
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
    assert!(start(install, rest.path().to_path_buf(), Origin::Picker).is_ok());
    let done = wait_until_ended();
    assert_eq!(done.phase, FfiImportPhase::Done);
    assert_eq!(done.halt, None);
    assert_eq!((done.seen, done.stored, done.failed), (2, 1, 1));
    assert_eq!(done.failures.len(), 1);
    assert!(done.failures[0].name.ends_with("broken.fit"));
    assert_eq!(done.failures[0].reason, FfiImportReason::DidNotDecode);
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

fn device_ride_elsewhere(serial: u32, created: i64, degrees_north: f64) -> Vec<u8> {
    let mut ride: Activity = outdoor_ride();
    ride.device = Some((1, 3_990));
    ride.serial = Some(serial);
    ride.time_created = Some(created);
    for sample in &mut ride.samples {
        if let Some((lat, _)) = &mut sample.position {
            *lat += degrees_north;
        }
    }
    ride.to_fit()
}

/// Scenario: two people start together, and one sends the other a file with its own device
/// serial number and a track that is kilometres from the athlete's. The athlete's own watch, worn beside their
/// phone, has a file on the same track.
///
/// Expected behaviour: the stranger's file is a row of its own beside the athlete's, counted as
/// a possible duplicate, and the original of the athlete's row is untouched. The watch's file
/// joins the athlete's row.
#[test]
fn a_file_that_starts_together_on_another_track_is_not_the_athletes_ride() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_stranger_track.db");
    let install = crate::persistence::engine_install();
    let mine = TempDir::new().unwrap();
    write(
        mine.path(),
        "a.fit",
        &device_ride_elsewhere(11, 1_773_470_000, 0.0),
    );
    assert_eq!(run(install, mine.path()).stored, 1);
    let before = originals_held(install);

    let watch = TempDir::new().unwrap();
    write(
        watch.path(),
        "c.fit",
        &device_ride_elsewhere(33, 1_773_470_200, 0.00001),
    );
    let joined = run(install, watch.path());
    assert_eq!(joined.stored, 0, "{joined:#?}");
    assert_eq!(joined.already_stored, 1, "{joined:#?}");
    assert_eq!(keys(install).len(), 1);

    let friends = TempDir::new().unwrap();
    write(
        friends.path(),
        "b.fit",
        &device_ride_elsewhere(22, 1_773_470_100, 0.1),
    );
    let progress = run(install, friends.path());

    assert_eq!(progress.stored, 1, "{progress:#?}");
    assert_eq!(progress.ambiguous, 1);
    assert_eq!(keys(install).len(), 2);
    let after = originals_held(install);
    assert!(before.iter().all(|held| after.contains(held)));
}

/// A 120 s outdoor ride at 11 m/s whose first `cut` seconds were never recorded.
fn trimmed_ride(cut: u32, serial: u32, created: i64) -> Vec<u8> {
    let mut ride: Activity = outdoor_ride();
    ride.start_unix += i64::from(cut);
    ride.device = Some((1, 3_990));
    ride.serial = Some(serial);
    ride.time_created = Some(created);
    let template = ride.samples[0].clone();
    ride.samples = (cut..120u32)
        .map(|i| {
            let mut sample = template.clone();
            sample.at = i - cut;
            sample.position = Some((46.5 + f64::from(i) * 0.0001, 7.25 + f64::from(i) * 0.00005));
            sample
        })
        .collect();
    let secs = f64::from(120 - cut);
    ride.totals.elapsed_secs = Some(secs);
    ride.totals.timer_secs = Some(secs);
    ride.to_fit()
}

/// Scenario: the athlete's head unit file is held, and another device that recorded the same
/// ride (its own serial number) started 40 s later, over 400 m along the path.
///
/// Expected behaviour: the second file is the same ride, so no second row is stored.
#[test]
fn a_file_that_starts_late_on_the_same_path_is_the_athletes_ride() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_late_start.db");
    let install = crate::persistence::engine_install();
    let first = TempDir::new().unwrap();
    write(first.path(), "a.fit", &trimmed_ride(0, 11, 1_773_470_000));
    assert_eq!(run(install, first.path()).stored, 1);

    let second = TempDir::new().unwrap();
    write(second.path(), "b.fit", &trimmed_ride(40, 22, 1_773_470_500));
    let progress = run(install, second.path());

    assert_eq!(progress.stored, 0, "{progress:#?}");
    assert_eq!(progress.already_stored, 1, "{progress:#?}");
    assert_eq!(keys(install).len(), 1);
}

/// Scenario: a copy of a head unit's file with the same serial number and creation time but a
/// start trimmed 40 s, over 400 m along the path.
///
/// Expected behaviour: the device pair names the ride, so the copy joins without being tested
/// against the track.
#[test]
fn a_device_copy_with_a_trimmed_start_is_the_same_ride() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_device_trimmed.db");
    let install = crate::persistence::engine_install();
    let first = TempDir::new().unwrap();
    write(first.path(), "a.fit", &trimmed_ride(0, 11, 1_773_470_000));
    assert_eq!(run(install, first.path()).stored, 1);

    let second = TempDir::new().unwrap();
    write(second.path(), "b.fit", &trimmed_ride(40, 11, 1_773_470_000));
    let progress = run(install, second.path());

    assert_eq!(progress.stored, 0, "{progress:#?}");
    assert_eq!(progress.already_stored, 1, "{progress:#?}");
    assert_eq!(keys(install).len(), 1);
}

/// Scenario: a ride is shared as a FIT file, which has no serial number or creation time, and
/// the athlete imports it into the library that holds the original.
///
/// Expected behaviour: the shared file is already in the library and stores no second row.
#[test]
fn a_shared_fit_imported_again_is_the_ride_already_held() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_shared_fit.db");
    let install = crate::persistence::engine_install();
    let files = TempDir::new().unwrap();
    let original = device_ride(0, 3_912_345_678, 1_773_470_000);
    let shared = veloq_import::fit_raw::without_personal_data(&original).expect("a whole file");
    write(files.path(), "a-original.fit", &original);
    write(files.path(), "b-shared.fit", &shared);

    let progress = run(install, files.path());

    assert_eq!(progress.stored, 1, "{progress:#?}");
    assert_eq!(progress.already_stored, 1);
    assert_eq!(keys(install).len(), 1);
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

/// Scenario: a collection holds two new rides and a file two held rows could
/// be, and is imported twice.
///
/// Expected behaviour: the job names the keys of the three rows it stored and
/// the one it stored beside a candidate, and a second run names none.
#[test]
fn the_job_names_the_rows_it_stored_and_those_stored_beside_a_candidate() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_stored_keys.db");
    let install = crate::persistence::engine_install();
    let held = TempDir::new().unwrap();
    write(held.path(), "a.fit", &ride_at(-50));
    write(held.path(), "b.fit", &ride_at(50));
    run(install, held.path());

    let more = TempDir::new().unwrap();
    write(more.path(), "c.fit", &ride_at(0));
    write(more.path(), "d.fit", &ride_at(30_000));
    write(more.path(), "e.fit", &ride_at(60_000));
    let progress = run(install, more.path());

    assert_eq!(progress.stored, 3, "{progress:#?}");
    assert_eq!(progress.ambiguous, 1);
    let mut stored = progress.stored_keys.clone();
    stored.sort();
    let mut present = keys(install);
    present.retain(|key| stored.contains(key));
    assert_eq!(stored.len(), 3);
    assert_eq!(present, stored);
    assert_eq!(progress.ambiguous_keys.len(), 1);
    assert!(stored.contains(&progress.ambiguous_keys[0]));

    let again = run(install, more.path());
    assert!(again.stored_keys.is_empty(), "{again:#?}");
    assert!(again.ambiguous_keys.is_empty());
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
    fuller.laps = vec![crate::fit::synthetic::Lap {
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
                "SELECT b.activity_id, (SELECT upstream_ref FROM ride_sources
                                         WHERE activity_id = b.activity_id AND kind = 'intervals'
                                           AND upstream_ref <> b.activity_id
                                         ORDER BY first_seen, rowid LIMIT 1)
                 FROM activity_bodies b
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
            "SELECT COUNT(*) FROM activities a WHERE a.id LIKE 'src-%'
               AND NOT EXISTS (SELECT 1 FROM ride_sources s
                               WHERE s.activity_id = a.id AND s.kind = 'intervals')",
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

/// Scenario: the server names an indoor ride `VirtualRide`, and the file of the
/// same ride says cycling with no sub-sport, which reads as `Ride`.
///
/// Expected behaviour: the file is the synced row's ride, so one row holds the
/// server id.
#[test]
fn a_file_of_a_ride_the_server_names_another_sport_of_its_family_is_that_ride() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("sync_then_import_family.db");
    let install = crate::persistence::engine_install();
    store_page(install, &[("i701", 0, "VirtualRide")]);
    let files = TempDir::new().unwrap();
    write(files.path(), "a.fit", &outdoor_ride().to_fit());

    run(install, files.path());

    assert_eq!(body_keys(install).len(), 1, "{:?}", body_keys(install));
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
    synced_ride_without_track_after(install, id, interval_body, 0);
}

/// [`synced_ride_without_track`] starting `shift` seconds after the synthetic ride.
fn synced_ride_without_track_after(
    install: u64,
    id: &str,
    interval_body: Option<&str>,
    shift: i64,
) {
    let start = outdoor_ride().start_unix + 7_200 + shift;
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

/// Scenario: three synced rides hold no track and the athlete imports one file
/// of each in one batch.
///
/// Expected behaviour: each ride takes its track, and the library's curves are
/// refreshed once for the batch, not once per joined file.
#[test]
fn files_that_join_held_rides_refresh_the_library_once() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_join_refreshes_once.db");
    let install = crate::persistence::engine_install();
    let files = TempDir::new().unwrap();
    for (n, shift) in [0i64, 86_400, 172_800].into_iter().enumerate() {
        synced_ride_without_track_after(install, &format!("i7{n}"), None, shift);
        let mut ride = outdoor_ride();
        ride.start_unix += shift;
        write(files.path(), &format!("ride-{n}.fit"), &ride.to_fit());
    }
    crate::net::garmin::ingest::reset_finished_batches();

    let progress = run(install, files.path());

    assert_eq!(progress.stored, 0, "{progress:#?}");
    for n in 0..3 {
        assert_eq!(track_points(install, &format!("i7{n}")), Some(30));
    }
    assert_eq!(crate::net::garmin::ingest::finished_batches(), 1);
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

fn assert_file_of_other_count_is_refused(label: &str, db: &str, server_records: u32) {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine(db);
    let install = crate::persistence::engine_install();
    synced_ride_without_track(install, "i77", Some(&laps_to(server_records)));
    let files = TempDir::new().unwrap();
    write(files.path(), "ride.fit", &outdoor_ride().to_fit());

    run(install, files.path());

    assert_eq!(track_points(install, "i77"), None, "{label}");
    assert!(series_rows(install, "i77").is_empty(), "{label}");
    assert_eq!(
        check_of(install, "i77"),
        Some(crate::persistence::FileTrackCheck {
            file_records: 30,
            server_records: Some(server_records),
            supplied: false,
        }),
        "{label}"
    );
}

/// Scenario: the synced ride's interval body ends one record after the file's
/// count of 30, or one record before it.
///
/// Expected behaviour: the file is not used and the row records the mismatch.
#[test]
fn a_file_with_another_record_count_than_the_server_is_not_used_and_is_recorded() {
    // (label, database, records the server counts)
    let cases = [
        (
            "a_file_with_fewer_records_than_the_server_is_not_used_and_is_recorded",
            "import_fewer_records.db",
            31,
        ),
        (
            "a_file_with_more_records_than_the_server_is_not_used_and_is_recorded",
            "import_more_records.db",
            29,
        ),
    ];
    for (label, db, server_records) in cases {
        assert_file_of_other_count_is_refused(label, db, server_records);
    }
}

/// Scenario: a collection holds one GPX with heart rate in an extension and
/// one TCX with heart rate, cadence and power, ten points each, and a GPX
/// whose points carry no times.
///
/// Expected behaviour: the first two are stored as rows under file keys with a
/// track, a start from the first point, the sport the file names and the
/// original kept in its own format; the third holds no timed recording, so it
/// is counted as not an activity and fails nothing.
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
    assert_eq!(progress.not_activity, 1, "{progress:#?}");
    assert_eq!(progress.failed, 0, "{progress:#?}");
    assert_eq!(refused_text_rows(install), ["gpx"]);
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

/// Scenario: lone GPX files from other programs, each with timed points and a
/// track `type` the engine's sport table names by another spelling: spaced,
/// underscored, camel-cased and virtual.
///
/// Expected behaviour: each is stored as the sport its label names, none as
/// Other.
#[test]
fn a_lone_gpx_is_stored_as_the_sport_its_track_type_names() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_gpx_types.db");
    let install = crate::persistence::engine_install();
    let files = TempDir::new().unwrap();
    let cases = [
        ("a.gpx", "trail_running", "TrailRun"),
        ("b.gpx", "TrailRun", "TrailRun"),
        ("c.gpx", "mountain_biking", "MountainBikeRide"),
        ("d.gpx", "road_biking", "Ride"),
        ("e.gpx", "Road Biking", "Ride"),
        ("f.gpx", "virtual_ride", "VirtualRide"),
        ("g.gpx", "gravel_cycling", "GravelRide"),
        ("h.gpx", "Biking", "Ride"),
    ];
    for (n, (name, track_type, _)) in cases.iter().enumerate() {
        let gpx = gpx_from(RUN_START + 10_000 * n as i64, 10, true).replace(
            "<type>running</type>",
            &format!("<type>{track_type}</type>"),
        );
        write(files.path(), name, gpx.as_bytes());
    }

    let progress = run(install, files.path());

    assert_eq!(progress.stored, cases.len() as u32, "{progress:#?}");
    let held = keys(install);
    let mut stored: Vec<String> = test_engine(install, |e| {
        held.iter()
            .map(|key| {
                let raw: String =
                    e.db.query_row(
                        "SELECT raw FROM activity_bodies WHERE activity_id = ?1",
                        [key],
                        |r| r.get(0),
                    )
                    .unwrap();
                serde_json::from_str::<serde_json::Value>(&raw).unwrap()["type"]
                    .as_str()
                    .unwrap()
                    .to_string()
            })
            .collect()
    })
    .unwrap();
    stored.sort();
    let mut expected: Vec<String> = cases.iter().map(|c| c.2.to_string()).collect();
    expected.sort();
    assert_eq!(stored, expected);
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
    crate::net::sync::set_credentials_from_native("api_key", "test-secret", "athlete-1").unwrap();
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

    assert!(start(install, files.path().join("export.zip"), Origin::Opened).is_ok());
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
    assert!(
        start(
            install,
            files.path().join("export.sealed.zip"),
            Origin::Opened
        )
        .is_ok()
    );
    let refused = wait_until_ended();
    crate::net::sync::clear_test_credentials();

    assert_eq!(refused.phase, FfiImportPhase::Stopped, "{refused:#?}");
    assert_eq!(
        refused.halt,
        Some(FfiImportHalt::Unreadable {
            detail: crate::persistence::record_backup::SEALED_NEEDS_SECRET.to_string()
        })
    );
    assert_eq!(refused.stored, 0);
}

/// Scenario: a library export of recordings is imported on a phone whose
/// library cannot take another row.
///
/// Expected behaviour: the job stops naming the phone's storage, not the
/// file, and the stored count is the rows the library holds afterwards.
#[test]
fn a_library_export_on_a_full_phone_halts_on_storage_and_counts_only_stored_rows() {
    use crate::ffi_types::{FfiImportHalt, FfiImportPhase};
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_library_full.db");
    let install = crate::persistence::engine_install();
    crate::net::sync::set_credentials_from_native("api_key", "test-secret", "athlete-1").unwrap();
    let record = serde_json::json!({ "version": 1, "athlete_id": "athlete-1", "entries": [] });
    let rides: Vec<(String, Vec<u8>)> = (0..60)
        .map(|n| (format!("ride{n}"), ride_at(i64::from(n) * 7_200)))
        .collect();
    let index = serde_json::json!({
        "format": 1,
        "rides": rides.iter().enumerate().map(|(n, (key, _))| serde_json::json!(
            { "key": key, "source": "unknown", "start": n, "kinds": ["original.fit"] }
        )).collect::<Vec<_>>()
    });
    let record_bytes = serde_json::to_vec(&record).unwrap();
    let index_bytes = serde_json::to_vec(&index).unwrap();
    let names: Vec<String> = rides
        .iter()
        .map(|(key, _)| format!("rides/{key}/original.fit"))
        .collect();
    let mut entries: Vec<(&str, Vec<u8>)> = vec![("record.json", record_bytes)];
    entries.extend(
        names
            .iter()
            .map(String::as_str)
            .zip(rides.iter().map(|(_, bytes)| bytes.clone())),
    );
    entries.push(("library.json", index_bytes));
    let export = zip_of(&entries);
    let files = TempDir::new().unwrap();
    write(files.path(), "export.zip", &export);
    test_engine(install, |e| {
        let pages: i64 =
            e.db.query_row("PRAGMA page_count", [], |r| r.get(0))
                .unwrap();
        e.db.execute_batch(&format!("PRAGMA max_page_count = {}", pages + 2))
            .unwrap();
        e.db.execute_batch("CREATE TABLE filler (b BLOB)").unwrap();
        while e
            .db
            .execute("INSERT INTO filler VALUES (zeroblob(512))", [])
            .is_ok()
        {}
    })
    .unwrap();

    assert!(start(install, files.path().join("export.zip"), Origin::Opened).is_ok());
    let ended = wait_until_ended();
    crate::net::sync::clear_test_credentials();

    assert_eq!(ended.phase, FfiImportPhase::Stopped, "{ended:#?}");
    assert_eq!(ended.halt, Some(FfiImportHalt::Storage), "{ended:#?}");
    let held = test_engine(install, |e| {
        e.db.query_row("SELECT COUNT(*) FROM activity_bodies", [], |r| {
            r.get::<_, u32>(0)
        })
        .unwrap()
    })
    .unwrap();
    assert_eq!(ended.stored, held);
}

#[test]
fn reads_name_follows_the_walk_naming_rule() {
    for name in [
        "a.fit",
        "A.FIT",
        "ride.gpx",
        "x.TCX",
        "x.zip",
        "ride.fit.gz",
    ] {
        assert!(reads_name(name), "{name} is read");
    }
    for name in [
        "GarminDevice.xml",
        ".DS_Store",
        "song.mp3",
        "._a.fit",
        "noext",
    ] {
        assert!(!reads_name(name), "{name} is left out");
    }
}

/// The run row's state, next entry and stored count, its entry rows and its
/// seen digests, read with plain SQL so the test reads what is on disk.
fn run_on_disk(install: u64) -> (String, i64, i64, i64, i64) {
    test_engine(install, |e| {
        let (state, next, stored) =
            e.db.query_row(
                "SELECT state, next_entry, stored FROM import_runs ORDER BY id DESC LIMIT 1",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .unwrap();
        let entries =
            e.db.query_row("SELECT count(*) FROM import_entries", [], |row| row.get(0))
                .unwrap();
        let seen =
            e.db.query_row(
                "SELECT count(*) FROM import_seen WHERE outcome = 'stored'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        (state, next, stored, entries, seen)
    })
    .unwrap()
}

/// Scenario: an import of two batches of files is killed after the first
/// batch is written, the engine closing under it as a process death leaves it,
/// and the library is opened again by the next launch.
///
/// Expected behaviour: the run row still says running at the end of the first
/// batch with its rides stored, its entries and their digests survive, and the
/// next import of the same collection goes on from there and ends the same run
/// done at the whole collection.
#[test]
fn a_killed_import_leaves_its_run_at_the_entry_it_reached() {
    let _serial = crate::test_globals::serial_global_state();
    let dir = crate::test_globals::init_global_engine("import_killed.db");
    let db_path = dir.path().join("import_killed.db");
    let install = crate::persistence::engine_install();
    let files = TempDir::new().unwrap();
    let first = u32::try_from(FILES_PER_BATCH).unwrap();
    let total = usize::try_from(first * 2).unwrap();
    for i in 0..i64::from(first) * 2 {
        write(
            files.path(),
            &format!("ride-{i:03}.fit"),
            &ride_at(i * 3_600),
        );
    }

    let killed = import_with(install, files.path(), &AtomicBool::new(false), |progress| {
        if progress.seen == first {
            crate::persistence::clear_persistent_engine();
        }
    });
    assert!(matches!(killed, Err(stopped) if stopped.0 == Halt::Unstorable));

    assert!(
        crate::persistence::persistent_engine_ffi::persistent_engine_init(
            db_path.to_string_lossy().into_owned()
        )
    );
    let install = crate::persistence::engine_install();
    assert_eq!(
        run_on_disk(install),
        (
            "running".to_string(),
            i64::from(first),
            i64::from(first),
            i64::from(first),
            i64::from(first)
        ),
        "the run survives the kill where it stood"
    );
    let read = |install: u64| {
        test_engine(install, |e| {
            let run_id = crate::persistence::import_runs::latest(&e.db)
                .unwrap()
                .unwrap()
                .id;
            progress_of_run(&e.db, run_id).unwrap().unwrap()
        })
        .unwrap()
    };
    let killed = read(install);
    assert_eq!(
        (killed.seen, killed.stored, killed.total),
        (first, first, None)
    );
    assert_eq!(
        killed.current.as_deref(),
        Some(format!("ride-{:03}.fit", first - 1).as_str())
    );

    let resumed = run(install, files.path());
    assert_eq!(
        resumed.seen, first,
        "the entry after the first batch is the first one read"
    );
    assert_eq!(keys(install).len(), total);
    assert_eq!(
        run_on_disk(install),
        (
            "done".to_string(),
            i64::from(first) * 2,
            i64::from(first) * 2,
            i64::from(first) * 2,
            i64::from(first) * 2
        ),
        "the resumed job finishes the same run"
    );
    let finished = read(install);
    assert_eq!(
        (finished.seen, finished.stored, finished.total),
        (first * 2, first * 2, Some(first * 2)),
        "the screen reads the whole run, not the job that finished it"
    );
    assert_eq!(finished.stored_keys.len(), total);
}

/// Kill an import of `files` once its first batch is written, the engine closing
/// under it as a process death leaves it, and open the library again as the
/// next launch does. Returns the install the reopened library has.
fn kill_after_first_batch(files: &Path, db_path: &Path) -> u64 {
    let install = crate::persistence::engine_install();
    let killed = import_with(install, files, &AtomicBool::new(false), |progress| {
        if usize::try_from(progress.seen).unwrap() == FILES_PER_BATCH {
            crate::persistence::clear_persistent_engine();
        }
    });
    let halt = killed.map(|_| ()).map_err(|stopped| stopped.0);
    assert_eq!(halt, Err(Halt::Unstorable));
    assert!(
        crate::persistence::persistent_engine_ffi::persistent_engine_init(
            db_path.to_string_lossy().into_owned()
        )
    );
    crate::persistence::engine_install()
}

/// Scenario: an import of two batches of files is killed after the first, and
/// the next launch opens the library and asks for an import left running to
/// go on.
///
/// Expected behaviour: the job starts on its own from the run's next entry,
/// with no pick: the same run reads the second batch, finishes done with every
/// ride stored and none held, and a second ask finds nothing left running.
#[test]
fn an_import_left_running_resumes_at_launch_from_its_next_entry() {
    use crate::ffi_types::FfiImportPhase;
    let _serial = crate::test_globals::serial_global_state();
    let dir = crate::test_globals::init_global_engine("import_launch_resume.db");
    let db_path = dir.path().join("import_launch_resume.db");
    let files = TempDir::new().unwrap();
    let first = u32::try_from(FILES_PER_BATCH).unwrap();
    let total = usize::try_from(first * 2).unwrap();
    for i in 0..i64::from(first) * 2 {
        write(
            files.path(),
            &format!("ride-{i:03}.fit"),
            &ride_at(i * 3_600),
        );
    }
    let install = kill_after_first_batch(files.path(), &db_path);
    assert_eq!(run_on_disk(install).0, "running");

    let resumed = resume_left_running(install);

    assert_eq!(resumed.as_deref(), Some(files.path()));
    let ended = wait_until_ended();
    assert_eq!(ended.phase, FfiImportPhase::Done);
    assert_eq!(keys(install).len(), total);
    assert_eq!(
        run_on_disk(install),
        (
            "done".to_string(),
            i64::from(first) * 2,
            i64::from(first) * 2,
            i64::from(first) * 2,
            i64::from(first) * 2
        ),
        "the run the kill left is the one that finishes"
    );
    let held = test_engine(install, |e| {
        e.db.query_row("SELECT held, count(*) FROM import_runs", [], |row| {
            Ok((row.get::<_, i64>(0)?, row.get::<_, i64>(1)?))
        })
        .unwrap()
    })
    .unwrap();
    assert_eq!(held, (0, 1), "no entry of the first batch was read again");
    assert_eq!(
        resume_left_running(install),
        None,
        "a finished run is not resumed"
    );
}

/// Scenario: a scanned collection of two batches of new rides is confirmed,
/// the process dies after the first batch is written, and the next launch
/// opens the library and asks for an import left running to go on.
///
/// Expected behaviour: the confirm goes on by itself on the same run, stores
/// the second batch without reading the first again, and ends done with every
/// ride stored; a second ask finds nothing left running.
#[test]
fn a_confirm_left_running_resumes_at_launch_on_its_scanned_run() {
    use crate::ffi_types::FfiImportPhase;
    let _serial = crate::test_globals::serial_global_state();
    let dir = crate::test_globals::init_global_engine("import_launch_confirm.db");
    let db_path = dir.path().join("import_launch_confirm.db");
    let install = crate::persistence::engine_install();
    let files = TempDir::new().unwrap();
    let first = u32::try_from(FILES_PER_BATCH).unwrap();
    let total = usize::try_from(first * 2).unwrap();
    for i in 0..i64::from(first) * 2 {
        write(
            files.path(),
            &format!("ride-{i:03}.fit"),
            &ride_at(i * 3_600),
        );
    }
    let scanned = scan_of(install, files.path(), Origin::Picker);
    assert_eq!(scanned.scan.counts.new, first * 2);
    let killed = confirm_as(
        install,
        scanned.scan.run_id,
        &AtomicBool::new(false),
        |progress| {
            if progress.seen == first {
                crate::persistence::clear_persistent_engine();
            }
        },
    );
    assert!(matches!(killed, Err(stopped) if stopped.0 == Halt::Unstorable));
    assert!(
        crate::persistence::persistent_engine_ffi::persistent_engine_init(
            db_path.to_string_lossy().into_owned()
        )
    );
    let install = crate::persistence::engine_install();
    assert_eq!(run_on_disk(install).0, "running");
    assert_eq!(keys(install).len(), FILES_PER_BATCH);

    let resumed = resume_left_running(install);

    assert_eq!(resumed.as_deref(), Some(files.path()));
    let ended = wait_until_ended();
    assert_eq!(ended.phase, FfiImportPhase::Done);
    assert_eq!(keys(install).len(), total);
    let runs = test_engine(install, |e| {
        e.db.query_row(
            "SELECT count(*), max(id), max(state), max(stored) FROM import_runs",
            [],
            |row| {
                Ok((
                    row.get::<_, i64>(0)?,
                    row.get::<_, i64>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, i64>(3)?,
                ))
            },
        )
        .unwrap()
    })
    .unwrap();
    assert_eq!(
        runs,
        (
            1,
            scanned.scan.run_id,
            "done".to_string(),
            i64::from(first) * 2
        ),
        "the scanned run is the one that finishes, with no ride counted twice"
    );
    assert_eq!(resume_left_running(install), None);
}

/// Scenario: a full-account export holds a monitoring file and a course file
/// beside a ride.
///
/// Expected behaviour: only the ride is stored; the others are counted as not
/// an activity, and neither leaves a sync failure row. Each is kept in
/// `import_seen` by its digest with its FIT file type, once, and a second
/// import of the same folder refuses both again and keeps one row each.
#[test]
fn files_that_are_not_activities_are_counted_and_never_stored_or_failed() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_not_activity.db");
    let install = crate::persistence::engine_install();
    let files = TempDir::new().unwrap();
    write(files.path(), "ride.fit", &ride_at(0));
    write(
        files.path(),
        "monitor.fit",
        &crate::fit::tests::file_of_type(32, false),
    );
    write(
        files.path(),
        "course.fit",
        &crate::fit::tests::file_of_type(6, true),
    );

    let progress = run(install, files.path());

    assert_eq!(progress.stored, 1, "{progress:#?}");
    assert_eq!(progress.not_activity, 2, "{progress:#?}");
    assert_eq!(keys(install).len(), 1);
    let failure_rows = test_engine(install, |e| {
        e.db.query_row("SELECT COUNT(*) FROM activity_sync_failures", [], |r| {
            r.get::<_, i64>(0)
        })
        .unwrap()
    })
    .unwrap();
    assert_eq!(failure_rows, 0);

    let refused = [
        ("not_activity".to_string(), "course".to_string()),
        ("not_activity".to_string(), "monitoring_b".to_string()),
    ];
    assert_eq!(refused_rows(install), refused, "one row per refused file");

    let again = run(install, files.path());
    assert_eq!(again.not_activity, 2, "{again:#?}");
    assert_eq!(again.stored, 0, "{again:#?}");
    assert_eq!(
        refused_rows(install),
        refused,
        "a repeat keeps one row per refused file"
    );
}

const ROUTE_GPX: &str = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n\
    <gpx version=\"1.1\" creator=\"test\" xmlns=\"http://www.topografix.com/GPX/1/1\">\n\
    <rte><name>Lakeside</name>\
    <rtept lat=\"46.000000\" lon=\"7.000000\"/>\
    <rtept lat=\"46.010000\" lon=\"7.010000\"/>\
    </rte>\n</gpx>\n";

const COURSE_TCX: &str = "<?xml version=\"1.0\"?>\n<TrainingCenterDatabase \
    xmlns=\"http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2\">\n\
    <Courses><Course><Name>Loop</Name><Track>\
    <Trackpoint><Position><LatitudeDegrees>47.000000</LatitudeDegrees>\
    <LongitudeDegrees>8.000000</LongitudeDegrees></Position><AltitudeMeters>400</AltitudeMeters></Trackpoint>\
    <Trackpoint><Position><LatitudeDegrees>47.001000</LatitudeDegrees>\
    <LongitudeDegrees>8.001000</LongitudeDegrees></Position><AltitudeMeters>402</AltitudeMeters></Trackpoint>\
    </Track></Course></Courses>\n</TrainingCenterDatabase>\n";

/// Scenario: a folder holds a ride, a GPX of route points only and a TCX course
/// whose trackpoints carry no time, the shape a planned route takes beside a
/// recording in an account export.
///
/// Expected behaviour: the ride is stored; the route and the course are counted
/// as not an activity and fail nothing, each is kept in `import_seen` under its
/// format, and a second import refuses both again.
#[test]
fn planned_routes_and_courses_are_not_activities_and_never_failures() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_route_not_activity.db");
    let install = crate::persistence::engine_install();
    let files = TempDir::new().unwrap();
    write(files.path(), "ride.fit", &ride_at(0));
    write(files.path(), "lakeside.gpx", ROUTE_GPX.as_bytes());
    write(files.path(), "loop.tcx", COURSE_TCX.as_bytes());

    let progress = run(install, files.path());

    assert_eq!(progress.stored, 1, "{progress:#?}");
    assert_eq!(progress.not_activity, 2, "{progress:#?}");
    assert_eq!(progress.failed, 0, "{progress:#?}");
    assert_eq!(keys(install).len(), 1);
    assert_eq!(refused_text_rows(install), ["gpx", "tcx"]);

    let again = run(install, files.path());
    assert_eq!(again.not_activity, 2, "{again:#?}");
    assert_eq!(again.stored, 0, "{again:#?}");
    assert_eq!(again.failed, 0, "{again:#?}");
    assert_eq!(refused_text_rows(install), ["gpx", "tcx"]);
}

/// Scenario: a folder holds a ride, a GPX of route points only and a TCX course
/// whose trackpoints carry no time, and is scanned before anything is imported.
///
/// Expected behaviour: the scan classes the ride as new and the route and the
/// course as not an activity, with no failure, and stores nothing.
#[test]
fn a_scan_classes_a_route_and_a_course_as_not_activity() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_route_scan.db");
    let install = crate::persistence::engine_install();
    let files = TempDir::new().unwrap();
    write(files.path(), "ride.fit", &ride_at(0));
    write(files.path(), "lakeside.gpx", ROUTE_GPX.as_bytes());
    write(files.path(), "loop.tcx", COURSE_TCX.as_bytes());

    let scanned = scan_of(install, files.path(), Origin::Picker);

    let counts = scanned.scan.counts;
    assert_eq!(
        (counts.new, counts.not_activity, counts.unreadable),
        (1, 2, 0),
        "{counts:?}"
    );
    assert!(keys(install).is_empty());
}

/// Scenario: a GPX of route points is cut off inside a tag, so it does not
/// parse.
///
/// Expected behaviour: the file is a failure with its reason, not a route, and
/// nothing is stored.
#[test]
fn a_route_document_cut_off_mid_element_is_still_a_failure() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_route_cut_off.db");
    let install = crate::persistence::engine_install();
    let files = TempDir::new().unwrap();
    let cut = &ROUTE_GPX.as_bytes()[..ROUTE_GPX.find("<rtept lat=\"46.010000\"").unwrap() + 12];
    write(files.path(), "lakeside.gpx", cut);

    let progress = run(install, files.path());

    assert_eq!(progress.stored, 0, "{progress:#?}");
    assert_eq!(progress.not_activity, 0, "{progress:#?}");
    assert_eq!(progress.failed, 1, "{progress:#?}");
    assert!(refused_text_rows(install).is_empty());
}

/// The refused entries of run `run_id`, as (path, reason token, whether a
/// detail was kept) in path order.
fn refusal_rows(install: u64, run_id: i64) -> Vec<(String, String, bool)> {
    test_engine(install, |e| {
        let mut stmt =
            e.db.prepare(
                "SELECT path, reason_kind, reason IS NOT NULL FROM import_entries
                 WHERE run_id = ?1 AND reason_kind IS NOT NULL ORDER BY path",
            )
            .unwrap();
        stmt.query_map([run_id], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))
            .unwrap()
            .map(Result::unwrap)
            .collect()
    })
    .unwrap()
}

/// Scenario: a folder holds a ride, a course FIT, a route GPX, a GPX that does
/// not parse, a compressed entry that inflates past what the import reads and
/// a zip whose entry is under a password.
/// It is scanned, then imported without a scan.
///
/// Expected behaviour: each refused file is recorded under its own reason, the
/// same in the scan and the import, and only a failure that says more than its
/// reason keeps that as its detail.
#[test]
fn each_refused_file_is_recorded_under_its_reason() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_refusal_reasons.db");
    let install = crate::persistence::engine_install();
    let files = TempDir::new().unwrap();
    write(files.path(), "ride.fit", &ride_at(0));
    write(
        files.path(),
        "course.fit",
        &crate::fit::tests::file_of_type(6, true),
    );
    write(files.path(), "lakeside.gpx", ROUTE_GPX.as_bytes());
    write(files.path(), "broken.gpx", EMPTY_GPX);
    let huge = gzip(&vec![0u8; walk::MAX_ENTRY_BYTES as usize + 1]);
    write(files.path(), "bomb.fit.gz", &huge);
    write(files.path(), "locked.zip", &encrypted_zip("inside.fit"));
    let expected = [
        ("bomb.fit.gz".to_string(), "too_large".to_string(), false),
        ("broken.gpx".to_string(), "did_not_decode".to_string(), true),
        ("course.fit".to_string(), "not_activity".to_string(), false),
        ("lakeside.gpx".to_string(), "route".to_string(), false),
        (
            "locked.zip/inside.fit".to_string(),
            "encrypted".to_string(),
            false,
        ),
    ];

    let scanned = scan_of(install, files.path(), Origin::Picker);
    assert_eq!(refusal_rows(install, scanned.scan.run_id), expected);

    let progress = run(install, files.path());
    let run_id = progress.run_id.expect("the import ran");
    assert_eq!(refusal_rows(install, run_id), expected);
    let mut failed: Vec<(&str, FfiImportReason)> = progress
        .failures
        .iter()
        .map(|failure| (failure.name.as_str(), failure.reason.reason))
        .collect();
    failed.sort_by_key(|(name, _)| *name);
    assert_eq!(
        failed,
        [
            ("bomb.fit.gz", FfiImportReason::TooLarge),
            ("broken.gpx", FfiImportReason::DidNotDecode),
            ("locked.zip/inside.fit", FfiImportReason::Encrypted),
        ]
    );
}

/// The file types of the GPX and TCX files refused as not an activity, in
/// file type order.
fn refused_text_rows(install: u64) -> Vec<String> {
    test_engine(install, |e| {
        let mut stmt =
            e.db.prepare(
                "SELECT file_type FROM import_seen
                 WHERE outcome = 'not_activity' AND file_type IN ('gpx', 'tcx')
                 ORDER BY file_type",
            )
            .unwrap();
        stmt.query_map([], |row| row.get::<_, String>(0))
            .unwrap()
            .map(Result::unwrap)
            .collect()
    })
    .unwrap()
}

/// The refused files in `import_seen`, as (outcome, file_type) in file type
/// order.
fn refused_rows(install: u64) -> [(String, String); 2] {
    let rows = test_engine(install, |e| {
        let mut stmt =
            e.db.prepare(
                "SELECT outcome, file_type FROM import_seen
                 WHERE outcome = 'not_activity' ORDER BY file_type",
            )
            .unwrap();
        stmt.query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, Option<String>>(1)?.unwrap_or_default(),
            ))
        })
        .unwrap()
        .map(Result::unwrap)
        .collect::<Vec<_>>()
    })
    .unwrap();
    rows.try_into().expect("two refused files")
}

fn originals_count(install: u64) -> i64 {
    test_engine(install, |e| {
        e.db.query_row("SELECT count(*) FROM ride_originals", [], |row| row.get(0))
            .unwrap()
    })
    .unwrap()
}

fn lifting_session() -> Vec<u8> {
    use crate::fit::strength::{SetKind, StrengthSession, WrittenSet};
    let set = |kind, category, name, repetitions, weight_kg, start, duration_secs| WrittenSet {
        kind,
        category,
        name,
        repetitions,
        weight_kg,
        start_offset_secs: start,
        duration_secs,
        side: None,
    };
    StrengthSession {
        start_unix: 1_773_471_600,
        sets: vec![
            set(
                SetKind::Active,
                Some(7),
                Some(1),
                Some(8),
                Some(12.5),
                0,
                40.0,
            ),
            set(SetKind::Rest, None, None, None, None, 40, 45.0),
            set(
                SetKind::Active,
                Some(19),
                Some(0),
                Some(5),
                Some(30.0),
                85,
                50.0,
            ),
        ],
        heart_rate: Vec::new(),
        weight_unit: crate::strength::weight::WeightUnit::Kilogram,
    }
    .to_fit()
}

fn fit_verdict(install: u64, key: &str) -> Option<String> {
    test_engine(install, |e| {
        e.db.query_row(
            "SELECT outcome FROM fit_file_status WHERE activity_id = ?1",
            [key],
            |r| r.get::<_, String>(0),
        )
        .ok()
    })
    .unwrap()
}

fn scan_of(install: u64, path: &Path, origin: Origin) -> Scanned {
    scan_collection(install, path, origin).expect("the scan reached the end")
}

fn preview_of(install: u64, run_id: i64, class: Class) -> Preview {
    test_engine(install, |e| preview(&e.db, run_id, class, 0, 100))
        .unwrap()
        .unwrap()
        .expect("the run")
}

fn confirmed(install: u64, run_id: i64) -> Progress {
    confirm_as(install, run_id, &AtomicBool::new(false), |_| {}).expect("the confirm finished")
}

/// Scenario: the athlete hands over an archive of five files: two rides the
/// library does not hold, a ride it already stored from the same file, a
/// monitoring file and a damaged ride.
///
/// Expected behaviour: the scan stores nothing and classes them two new, one
/// held, one not an activity and one unreadable, with the new rides' dates and
/// sport; confirming stores exactly the two new rides, and a scan of the same
/// archive again reads every file by its digest and decodes none.
/// Scenario: an archive picked as `50% export.zip` is staged under a fixed name.
///
/// Expected behaviour: the run is labelled with the picked name, and with the file's own name when none
/// is given.
#[test]
fn a_scan_labels_its_run_with_the_picked_name() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_scan_label.db");
    let install = crate::persistence::engine_install();
    let files = TempDir::new().unwrap();
    let archive = files.path().join("archive.zip");
    std::fs::write(&archive, zip_of(&[("activities/a.fit", ride_at(3_600))])).unwrap();

    let named = scan_collection_labelled(
        install,
        &archive,
        Origin::Picker,
        Some("50% export.zip"),
        &mut |_| ControlFlow::Continue(()),
    )
    .expect("the scan reached the end");
    let plain = scan_of(install, &archive, Origin::Picker);

    let label_of = |run_id: i64| {
        test_engine(install, |e| import_runs::run(&e.db, run_id))
            .unwrap()
            .unwrap()
            .expect("the run")
            .label
    };
    assert_eq!(
        label_of(named.scan.run_id).as_deref(),
        Some("50% export.zip")
    );
    assert_eq!(label_of(plain.scan.run_id).as_deref(), Some("archive.zip"));
}

#[test]
fn a_scan_stores_nothing_and_confirming_stores_only_what_is_new() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_scan_confirm.db");
    let install = crate::persistence::engine_install();
    let held = TempDir::new().unwrap();
    write(held.path(), "held.fit", &ride_at(0));
    run(install, held.path());
    let held_keys = keys(install);
    assert_eq!(held_keys.len(), 1);
    let files = TempDir::new().unwrap();
    let archive = files.path().join("export.zip");
    std::fs::write(
        &archive,
        zip_of(&[
            ("activities/a.fit", ride_at(3_600)),
            ("activities/b.fit", ride_at(7_200)),
            ("activities/held.fit", ride_at(0)),
            ("monitor.fit", crate::fit::tests::file_of_type(32, false)),
            ("activities/broken.fit", ride_at(10_800)[..600].to_vec()),
        ]),
    )
    .unwrap();
    let originals_before = originals_count(install);

    let scanned = scan_of(install, &archive, Origin::Picker);

    assert!(!scanned.imported);
    let counts = scanned.scan.counts;
    assert_eq!(
        (
            counts.new,
            counts.enhances,
            counts.held,
            counts.not_activity,
            counts.unreadable
        ),
        (2, 0, 1, 1, 1),
        "{counts:?}"
    );
    assert_eq!(keys(install), held_keys, "the scan stores no ride");
    assert_eq!(originals_count(install), originals_before);
    let run_id = scanned.scan.run_id;
    let new = preview_of(install, run_id, Class::New);
    assert_eq!(new.counts, counts, "the preview reads the scan's totals");
    assert_eq!(new.run.state, RunState::Previewed);
    assert_eq!(new.run.total_entries, Some(5));
    let names: Vec<&str> = new.entries.iter().map(|e| e.path.as_str()).collect();
    assert_eq!(names, ["activities/a.fit", "activities/b.fit"]);
    let start = outdoor_ride().start_unix;
    assert_eq!(
        (new.span.first_start, new.span.last_start),
        (Some(start + 3_600), Some(start + 7_200))
    );
    assert_eq!(new.span.sports, vec![("Ride".to_string(), 2)]);
    let unreadable = preview_of(install, run_id, Class::Unreadable);
    assert_eq!(unreadable.entries.len(), 1);
    assert!(unreadable.entries[0].reason.is_some());
    let held_entry = &preview_of(install, run_id, Class::Held).entries[0];
    assert_eq!(held_entry.activity_id.as_ref(), held_keys.first());

    let progress = confirmed(install, run_id);

    assert_eq!(
        keys(install).len(),
        3,
        "exactly the two new rides are stored"
    );
    assert_eq!(
        (
            progress.stored,
            progress.already_stored,
            progress.not_activity,
            progress.failed
        ),
        (2, 1, 1, 1),
        "{progress:#?}"
    );
    assert_eq!((progress.seen, progress.total), (5, Some(5)));
    let run = test_engine(install, |e| import_runs::run(&e.db, run_id))
        .unwrap()
        .unwrap()
        .unwrap();
    assert_eq!(run.state, RunState::Done);

    let decodes_before = crate::fit::decodes();
    let again = scan_of(install, &archive, Origin::Picker);
    assert_eq!(
        crate::fit::decodes(),
        decodes_before,
        "every file of a scan of known files is read by its digest"
    );
    let counts = again.scan.counts;
    assert_eq!(
        (
            counts.new,
            counts.held,
            counts.not_activity,
            counts.unreadable
        ),
        (0, 3, 1, 1),
        "{counts:?}"
    );
}

/// A FIT holding one message of global `global` and no `file_id`, session or
/// record.
fn headless_fit(global: u16) -> Vec<u8> {
    use crate::fit::write::{BASE_ENUM, definition, wrap};
    let mut data = Vec::new();
    definition(&mut data, 0, global, &[(0, 1, BASE_ENUM)]);
    data.extend_from_slice(&[0, 7]);
    wrap(data)
}

/// Scenario: an account export holds monitoring and metrics files whose first
/// message is not their `file_id`, and one with no `file_id`, session or record.
///
/// Expected behaviour: the scan and the import both count all three as not an
/// activity, and none as unreadable or failed.
#[test]
fn monitoring_files_led_by_another_message_are_not_activities() {
    use veloq_import::testkit::led_fit;
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_led_fit.db");
    let install = crate::persistence::engine_install();
    let files = TempDir::new().unwrap();
    write(files.path(), "ride.fit", &ride_at(0));
    write(files.path(), "monitor.fit", &led_fit(105, 32));
    write(files.path(), "metrics.fit", &led_fit(324, 9));
    write(files.path(), "headless.fit", &headless_fit(105));

    let counts = scan_of(install, files.path(), Origin::Picker).scan.counts;
    assert_eq!(
        (counts.new, counts.not_activity, counts.unreadable),
        (1, 3, 0),
        "{counts:?}"
    );

    let progress = run(install, files.path());
    assert_eq!(
        (progress.stored, progress.not_activity, progress.failed),
        (1, 3, 0),
        "{progress:#?}"
    );
}

/// The class each copy within run `run_id` carries, by path.
fn copy_classes(install: u64, run_id: i64) -> Vec<(String, String)> {
    test_engine(install, |e| {
        e.db.prepare(
            "SELECT path, class FROM import_entries
             WHERE run_id = ?1 AND copy_of IS NOT NULL ORDER BY path",
        )
        .unwrap()
        .query_map([run_id], |row| Ok((row.get(0)?, row.get(1)?)))
        .unwrap()
        .map(Result::unwrap)
        .collect()
    })
    .unwrap()
}

/// Scenario: an export repeats its files, so the archive holds a new ride, a
/// held ride, a monitoring file and a damaged ride twice each.
///
/// Expected behaviour: the first of each is counted in its class and the
/// second as a copy within the collection, carrying the first's class and
/// never counted as held; the preview, the confirm's progress and the result
/// keep copies, not-activity and failures apart, and only the one new ride
/// is stored.
#[test]
fn a_copy_within_a_collection_is_counted_once_apart_from_held() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_scan_copies.db");
    let install = crate::persistence::engine_install();
    let held = TempDir::new().unwrap();
    write(held.path(), "held.fit", &ride_at(0));
    run(install, held.path());
    let files = TempDir::new().unwrap();
    let archive = files.path().join("export.zip");
    let monitor = crate::fit::tests::file_of_type(32, false);
    let broken = ride_at(10_800)[..600].to_vec();
    std::fs::write(
        &archive,
        zip_of(&[
            ("a/new.fit", ride_at(3_600)),
            ("a/held.fit", ride_at(0)),
            ("a/monitor.fit", monitor.clone()),
            ("a/broken.fit", broken.clone()),
            ("b/new.fit", ride_at(3_600)),
            ("b/held.fit", ride_at(0)),
            ("b/monitor.fit", monitor),
            ("b/broken.fit", broken),
        ]),
    )
    .unwrap();

    let scan = scan_of(install, &archive, Origin::Picker).scan;

    let counts = scan.counts;
    assert_eq!(
        (
            counts.new,
            counts.held,
            counts.not_activity,
            counts.unreadable,
            counts.copies
        ),
        (1, 1, 1, 1, 4),
        "{counts:?}"
    );
    assert_eq!(counts.total(), 8);
    assert_eq!(
        copy_classes(install, scan.run_id),
        [
            ("b/broken.fit".to_string(), "unreadable".to_string()),
            ("b/held.fit".to_string(), "held".to_string()),
            ("b/monitor.fit".to_string(), "not_activity".to_string()),
            ("b/new.fit".to_string(), "new".to_string()),
        ]
    );
    let new = preview_of(install, scan.run_id, Class::New);
    assert_eq!(new.counts, counts);
    let names: Vec<&str> = new.entries.iter().map(|e| e.path.as_str()).collect();
    assert_eq!(names, ["a/new.fit"]);
    let summary = test_engine(install, |e| {
        crate::ffi_types::FfiImportSummary::read(&e.db, scan.run_id)
    })
    .unwrap()
    .expect("the summary");
    assert_eq!(
        (summary.totals.held, summary.totals.copies),
        (1, 4),
        "{summary:#?}"
    );

    let progress = confirmed(install, scan.run_id);

    assert_eq!(
        (
            progress.stored,
            progress.already_stored,
            progress.not_activity,
            progress.failed,
            progress.copies,
            progress.seen
        ),
        (1, 1, 1, 1, 4, 8),
        "{progress:#?}"
    );
    assert_eq!(progress.failures.len(), 1, "{progress:#?}");
    let result = test_engine(install, |e| {
        crate::ffi_types::FfiImportResult::read(&e.db, scan.run_id)
    })
    .unwrap()
    .expect("the result");
    assert_eq!(
        (
            result.stored,
            result.held,
            result.not_activity,
            result.failed,
            result.copies
        ),
        (1, 1, 1, 1, 4),
        "{result:#?}"
    );
    assert_eq!(keys(install).len(), 2);
}

/// Scenario: the library holds two rides a third file could be, and a
/// collection holds that file beside a ride of a known length.
///
/// Expected behaviour: each entry keeps the ride's distance, elapsed time and
/// local start, the file that could be either held ride is classed new and
/// names both as its rivals, and after confirming the entry still names them.
#[test]
fn a_scan_keeps_each_rides_length_start_and_rivals() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_scan_facts.db");
    let install = crate::persistence::engine_install();
    let held = TempDir::new().unwrap();
    write(held.path(), "a.fit", &ride_at(-50));
    write(held.path(), "b.fit", &ride_at(50));
    assert_eq!(run(install, held.path()).stored, 2);
    let held_keys = keys(install);
    let files = TempDir::new().unwrap();
    write(files.path(), "c.fit", &ride_at(0));
    write(files.path(), "far.fit", &ride_at(36_000));

    let scanned = scan_of(install, files.path(), Origin::Picker);
    let run_id = scanned.scan.run_id;

    let entries = preview_of(install, run_id, Class::New).entries;
    assert_eq!(entries.len(), 2);
    let ride = outdoor_ride();
    for entry in &entries {
        assert_eq!(entry.facts.distance_m, Some(174.0), "{}", entry.path);
        assert_eq!(entry.facts.elapsed_s, Some(30), "{}", entry.path);
        let start = entry.facts.start_utc.expect("a start");
        assert_eq!(
            entry.facts.start_local,
            Some(start + ride.utc_offset_secs),
            "{}",
            entry.path
        );
    }
    let [near, far] = entries.as_slice() else {
        unreachable!()
    };
    assert_eq!(
        (near.path.as_str(), far.path.as_str()),
        ("c.fit", "far.fit")
    );
    let mut rivals = near.rivals.clone();
    rivals.sort();
    let mut expected = held_keys;
    expected.sort();
    assert_eq!(rivals, expected);
    assert!(far.rivals.is_empty());

    confirmed(install, run_id);

    let stored = preview_of(install, run_id, Class::New).entries;
    let mut rivals = stored[0].rivals.clone();
    rivals.sort();
    assert_eq!(rivals, expected, "the result names the rides it resembled");
    assert!(stored[1].rivals.is_empty());
    assert_eq!(stored[0].facts.distance_m, Some(174.0));
}

/// Scenario: the library holds a ride synced from intervals.icu with no track,
/// and the athlete scans the ride's own file.
///
/// Expected behaviour: the scan classes the file as enhancing that row and
/// says it adds the original, the track and the series; confirming stores no
/// second row and gives the synced row the track.
#[test]
fn a_file_of_a_ride_held_from_another_source_enhances_it() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_scan_enhances.db");
    let install = crate::persistence::engine_install();
    synced_ride_without_track(install, "i91", None);
    let files = TempDir::new().unwrap();
    write(files.path(), "ride.fit", &outdoor_ride().to_fit());

    let scanned = scan_of(install, files.path(), Origin::Picker);

    assert_eq!(scanned.scan.counts.enhances, 1, "{:?}", scanned.scan.counts);
    assert_eq!(scanned.scan.counts.new, 0);
    let preview = preview_of(install, scanned.scan.run_id, Class::Enhances);
    let entry = &preview.entries[0];
    assert_eq!(entry.activity_id.as_deref(), Some("i91"));
    assert_eq!(entry.adds, ["original", "track", "series"]);
    assert_eq!(
        track_points(install, "i91"),
        None,
        "the scan stores nothing"
    );

    let progress = confirmed(install, scanned.scan.run_id);

    assert_eq!((progress.stored, progress.linked), (0, 1), "{progress:#?}");
    assert_eq!(keys(install).len(), 0, "no second row");
    assert_eq!(track_points(install, "i91"), Some(30));
}

/// Scenario: the library holds a ride synced from intervals.icu with no track
/// and a kept original, and the athlete scans a file of the same start that
/// holds every message and field of that original and more.
///
/// Expected behaviour: the preview lists `original`, since confirming replaces
/// the kept file with this one; a file holding fewer fields lists no original.
#[test]
fn a_fuller_file_is_previewed_as_replacing_the_kept_original() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_scan_replaces.db");
    let install = crate::persistence::engine_install();
    synced_ride_without_track(install, "i92", None);
    let held = outdoor_ride().to_fit();
    test_engine(install, |e| {
        crate::persistence::originals::keep_original(
            &e.db,
            "i92",
            crate::persistence::SourceKind::Files,
            "fit",
            &held,
            0,
        )
        .unwrap();
    })
    .unwrap();
    let files = TempDir::new().unwrap();
    write(
        files.path(),
        "fuller.fit",
        &crate::fit::synthetic::outdoor_ride_with_laps(&[(0, 15.0), (15, 15.0)]),
    );

    let scanned = scan_of(install, files.path(), Origin::Picker);

    assert_eq!(scanned.scan.counts.enhances, 1, "{:?}", scanned.scan.counts);
    let preview = preview_of(install, scanned.scan.run_id, Class::Enhances);
    assert!(
        preview.entries[0].adds.contains(&"original".to_string()),
        "{:?}",
        preview.entries[0].adds
    );
}

/// Scenario: the library holds a ride a health store gave, with its route, and
/// the athlete scans a device's file of the same ride.
///
/// Expected behaviour: the preview lists the original, the track and the series,
/// since confirming replaces the health store's copy with the file's parts; a
/// health store's own copy of the ride, scanned the same way, lists nothing.
#[test]
fn a_device_file_is_previewed_as_replacing_a_health_stores_copy() {
    use crate::persistence::health_session::{HealthReading, HealthRoutePoint, HealthSession};
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_scan_replaces_health.db");
    let install = crate::persistence::engine_install();
    let ride = outdoor_ride();
    let session = HealthSession {
        record_id: "health-ride".into(),
        kind: "BIKING".into(),
        start_unix: ride.start_unix,
        end_unix: Some(ride.start_unix + 30),
        route: ride
            .samples
            .iter()
            .filter_map(|s| {
                s.position.map(|(lat, lon)| HealthRoutePoint {
                    time_ms: (ride.start_unix + i64::from(s.at)) * 1_000,
                    lat,
                    lon,
                    ..HealthRoutePoint::default()
                })
            })
            .collect(),
        heart_rate: (0..30)
            .map(|at| HealthReading {
                start_ms: (ride.start_unix + at) * 1_000,
                end_ms: None,
                value: 140.0,
            })
            .collect(),
        ..HealthSession::default()
    };
    let row = test_engine(
        install,
        |e| match crate::persistence::health_session::store_session(
            e,
            crate::persistence::SourceKind::HealthConnect,
            &session,
        ) {
            Ok(crate::persistence::health_session::Stored::Row { key, .. }) => key,
            other => panic!("the session was not stored as a row: {other:?}"),
        },
    )
    .unwrap();
    let files = TempDir::new().unwrap();
    write(files.path(), "device.fit", &ride.to_fit());

    let scanned = scan_of(install, files.path(), Origin::Picker);

    assert_eq!(scanned.scan.counts.enhances, 1, "{:?}", scanned.scan.counts);
    let preview = preview_of(install, scanned.scan.run_id, Class::Enhances);
    let entry = &preview.entries[0];
    assert_eq!(entry.activity_id.as_deref(), Some(row.as_str()));
    assert_eq!(entry.adds, ["original", "track", "series"]);
}

/// Scenario: another app opens one ride file with this one, first a ride the
/// library does not hold, then the same file again.
///
/// Expected behaviour: the new ride is stored by the scan itself, with no
/// preview to confirm; the file opened again is held and stores nothing.
#[test]
fn a_single_opened_new_file_is_stored_by_its_scan() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_scan_opened.db");
    let install = crate::persistence::engine_install();
    let files = TempDir::new().unwrap();
    let ride = files.path().join("ride.fit");
    std::fs::write(&ride, ride_at(0)).unwrap();

    let first = scan_of(install, &ride, Origin::Opened);
    let again = scan_of(install, &ride, Origin::Opened);

    assert!(first.imported);
    assert_eq!(keys(install).len(), 1);
    assert!(!again.imported);
    assert_eq!(again.scan.counts.held, 1);
    assert_eq!(keys(install).len(), 1);
}

/// Scenario: a folder of one ride picked in the app.
///
/// Expected behaviour: a pick always waits for the athlete to confirm, even
/// for one new ride.
#[test]
fn a_picked_single_file_waits_for_its_confirm() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_scan_picked.db");
    let install = crate::persistence::engine_install();
    let files = TempDir::new().unwrap();
    write(files.path(), "ride.fit", &ride_at(0));

    let scanned = scan_of(install, files.path(), Origin::Picker);

    assert!(!scanned.imported);
    assert_eq!(scanned.scan.counts.new, 1);
    assert!(keys(install).is_empty());
}

/// Scenario: a ride is scanned and confirmed, then removed from the library,
/// and the athlete imports the same file again.
///
/// Expected behaviour: the digest of a removed ride does not hold the file
/// back: the scan reads it again and classes it new.
#[test]
fn the_file_of_a_removed_ride_is_scanned_as_new() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_scan_removed.db");
    let install = crate::persistence::engine_install();
    let files = TempDir::new().unwrap();
    write(files.path(), "ride.fit", &ride_at(0));
    let first = scan_of(install, files.path(), Origin::Picker);
    confirmed(install, first.scan.run_id);
    let stored = keys(install);
    assert_eq!(stored.len(), 1);
    test_engine(install, |e| e.remove_activity(&stored[0]).unwrap()).unwrap();
    assert!(keys(install).is_empty());

    let again = scan_of(install, files.path(), Origin::Picker);

    assert_eq!(again.scan.counts.new, 1, "{:?}", again.scan.counts);
}

/// Scenario: an earlier build could not decode a file, or could not store what
/// it decoded, and recorded the file under its digest as unreadable. The
/// athlete then imports the same file with this build.
///
/// Expected behaviour: a decode failure this build recorded stands, so the file
/// is not decoded again. A decode failure an earlier build recorded does not
/// hold the file back, since this build may read it, and a store failure never
/// does: the scan reads those files again and classes them new, and confirming
/// stores the file.
#[test]
fn a_file_recorded_unreadable_by_an_earlier_build_is_read_again() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_scan_unreadable_again.db");
    let install = crate::persistence::engine_install();
    let files = TempDir::new().unwrap();
    let bytes = ride_at(0);
    write(files.path(), "ride.fit", &bytes);
    let digest = file_digest(&bytes);
    let this_build = env!("CARGO_PKG_VERSION");
    let earlier_build = "0.4.0";
    assert_ne!(earlier_build, this_build);

    // The reason and build each record is written with, and the new and
    // unreadable counts the scan must give for it.
    let cases = [
        (FfiImportReason::DidNotDecode, this_build, (0, 1)),
        (FfiImportReason::DidNotDecode, earlier_build, (1, 0)),
        (FfiImportReason::NotStored, this_build, (1, 0)),
    ];
    let mut last_run = None;
    for (reason, build, (new, unreadable)) in cases {
        test_engine(install, |e| {
            e.db.execute(
                "INSERT OR REPLACE INTO import_seen
                     (sha256, outcome, reason_kind, reason, meta_json, seen_at)
                 VALUES (?1, 'unreadable', ?2, 'an earlier decode', ?3, 0)",
                rusqlite::params![digest, reason.token(), format!(r#"{{"build":"{build}"}}"#)],
            )
            .unwrap();
        })
        .unwrap();

        let scanned = scan_of(install, files.path(), Origin::Picker);

        assert_eq!(
            (scanned.scan.counts.new, scanned.scan.counts.unreadable),
            (new, unreadable),
            "{reason:?} written by build {build}: {:?}",
            scanned.scan.counts
        );
        last_run = Some(scanned.scan.run_id);
    }
    confirmed(install, last_run.expect("the scans ran"));

    assert_eq!(keys(install).len(), 1);
}

/// Scenario: a scanned archive is confirmed, and its job is cancelled after
/// the first batch, then confirmed again.
///
/// Expected behaviour: the second confirm goes on from the ride after the
/// batch stored and stores each new ride once.
#[test]
fn a_cancelled_confirm_goes_on_where_it_stopped() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_scan_resume.db");
    let install = crate::persistence::engine_install();
    let files = TempDir::new().unwrap();
    let first = FILES_PER_BATCH;
    for i in 0..first + 3 {
        let offset = i64::try_from(i).unwrap() * 3_600;
        write(files.path(), &format!("ride-{i}.fit"), &ride_at(offset));
    }
    let scanned = scan_of(install, files.path(), Origin::Picker);
    let cancel = AtomicBool::new(false);
    let stopped = confirm_as(install, scanned.scan.run_id, &cancel, |progress| {
        if usize::try_from(progress.stored).unwrap() == first {
            cancel.store(true, Ordering::SeqCst);
        }
    });
    assert!(matches!(stopped, Err(halted) if halted.0 == Halt::Cancelled));
    assert_eq!(keys(install).len(), first);

    let mut seen = 0;
    let finished = confirm_as(
        install,
        scanned.scan.run_id,
        &AtomicBool::new(false),
        |_| {
            seen += 1;
        },
    )
    .expect("the confirm finished");

    assert_eq!(seen, 3, "the stored batch is not read again");
    assert_eq!(keys(install).len(), first + 3);
    assert_eq!(
        usize::try_from(finished.stored).unwrap(),
        first + 3,
        "{finished:#?}"
    );
}

/// Scenario: a strength session recorded elsewhere is imported as a file.
///
/// Expected behaviour: its sets are stored from the bytes in hand and the
/// activity's file is settled as read, so nothing is owed a download.
#[test]
fn an_imported_strength_file_stores_its_sets() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_strength_sets.db");
    let install = crate::persistence::engine_install();
    let files = TempDir::new().unwrap();
    write(files.path(), "lift.fit", &lifting_session());

    let progress = run(install, files.path());

    assert_eq!(progress.stored, 1, "{progress:#?}");
    let key = keys(install).pop().expect("a stored row");
    let sets = test_engine(install, |e| e.get_exercise_sets(&key).unwrap()).unwrap();
    assert_eq!(sets.iter().filter(|s| s.repetitions.is_some()).count(), 2);
    assert_eq!(fit_verdict(install, &key).as_deref(), Some("parsed"));
}

fn lift_start() -> i64 {
    crate::net::garmin::ingest::prepare_file("probe", &lifting_session())
        .expect("the lift decodes")
        .start_wall
}

/// A stored row of `sport` that starts at `start`, with no sets, lengths or
/// file verdict.
fn held_row_of_sport(install: u64, id: &str, sport: &str, start: i64) {
    test_engine(install, |e| {
        e.store_synced_activity_bodies(
            "i1",
            &[(
                id.to_string(),
                start,
                format!("{{\"id\":\"{id}\",\"type\":\"{sport}\"}}"),
            )],
            &[id.to_string()],
            vec![crate::ActivityMetrics {
                activity_id: id.to_string(),
                date: start,
                sport_type: sport.to_string(),
                ..Default::default()
            }],
        )
        .unwrap();
    })
    .unwrap();
}

/// Scenario: the library holds a strength workout with no sets, and a file of
/// the same workout is imported afterwards.
///
/// Expected behaviour: the file is linked to the held row, which gains the
/// file's sets and a file verdict. A row a finished phone session claims keeps
/// the phone's sets.
#[test]
fn a_linked_strength_file_gives_the_held_row_its_sets() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_linked_strength.db");
    let install = crate::persistence::engine_install();
    held_row_of_sport(install, "i77", "WeightTraining", lift_start());
    let files = TempDir::new().unwrap();
    write(files.path(), "lift.fit", &lifting_session());

    let progress = run(install, files.path());

    assert_eq!((progress.stored, progress.linked), (0, 1), "{progress:#?}");
    let sets = test_engine(install, |e| e.get_exercise_sets("i77").unwrap()).unwrap();
    assert_eq!(sets.iter().filter(|s| s.repetitions.is_some()).count(), 2);
    assert_eq!(fit_verdict(install, "i77").as_deref(), Some("parsed"));
}

/// Expected behaviour: a held row that already has a verdict is left as it is.
#[test]
fn a_linked_strength_file_leaves_a_settled_row_alone() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_linked_settled.db");
    let install = crate::persistence::engine_install();
    held_row_of_sport(install, "i78", "WeightTraining", lift_start());
    test_engine(install, |e| {
        e.mark_fit_outcome("i78", crate::persistence::FitOutcome::Empty)
            .unwrap();
    })
    .unwrap();
    let files = TempDir::new().unwrap();
    write(files.path(), "lift.fit", &lifting_session());

    run(install, files.path());

    let sets = test_engine(install, |e| e.get_exercise_sets("i78").unwrap()).unwrap();
    assert!(sets.is_empty());
    assert_eq!(fit_verdict(install, "i78").as_deref(), Some("empty"));
}

/// Expected behaviour: a held pool swim gains the file's lengths.
#[test]
fn a_linked_pool_swim_file_gives_the_held_row_its_lengths() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_linked_swim.db");
    let install = crate::persistence::engine_install();
    let bytes = crate::fit::pool_swim_fit();
    let start = crate::net::garmin::ingest::prepare_file("probe", &bytes)
        .expect("the swim decodes")
        .start_wall;
    held_row_of_sport(install, "i79", "Swim", start);
    let files = TempDir::new().unwrap();
    write(files.path(), "swim.fit", &bytes);

    let progress = run(install, files.path());

    assert_eq!((progress.stored, progress.linked), (0, 1), "{progress:#?}");
    let lengths = test_engine(install, |e| {
        e.db.query_row(
            "SELECT count(*) FROM swim_lengths WHERE activity_id = 'i79'",
            [],
            |r| r.get::<_, i64>(0),
        )
        .unwrap()
    })
    .unwrap();
    assert!(lengths > 0);
    assert_eq!(fit_verdict(install, "i79").as_deref(), Some("parsed"));
}

/// Scenario: a pool swim recorded elsewhere is imported as a file.
///
/// Expected behaviour: its lengths and pool length are stored and the verdict
/// is written, so the screen reads the swim rather than owing it.
#[test]
fn an_imported_pool_swim_stores_its_lengths() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_pool_swim.db");
    let install = crate::persistence::engine_install();
    let files = TempDir::new().unwrap();
    write(files.path(), "swim.fit", &crate::fit::pool_swim_fit());

    let progress = run(install, files.path());

    assert_eq!(progress.stored, 1, "{progress:#?}");
    let key = keys(install).pop().expect("a stored row");
    let lengths = test_engine(install, |e| {
        e.db.query_row(
            "SELECT count(*) FROM swim_lengths WHERE activity_id = ?1",
            [&key],
            |r| r.get::<_, i64>(0),
        )
        .unwrap()
    })
    .unwrap();
    assert!(lengths > 0, "the lengths were stored");
    assert_eq!(fit_verdict(install, &key).as_deref(), Some("parsed"));
}

/// Scenario: the scan reads a file's track from its positions alone, where a
/// placement once prepared the whole file for it.
///
/// Expected behaviour: for an outdoor ride, a trainer ride with no positions,
/// a ride with gaps in its positions, a ride with a single fix, a GPX and a TCX,
/// the positions-only read gives the points the prepare gives as `coords`, so the
/// scan and the confirm agree on which files are another activity. A file that
/// does not decode fails in both.
#[test]
fn the_positions_only_read_equals_the_prepared_coords() {
    let mut gapped = outdoor_ride();
    for (i, sample) in gapped.samples.iter_mut().enumerate() {
        if i % 4 == 1 || (10..13).contains(&i) {
            sample.position = None;
        }
    }
    let mut single_fix = indoor_ride();
    single_fix.samples[3].position = Some((46.5, 7.25));
    let cases: Vec<(&str, Vec<u8>)> = vec![
        ("outdoor", outdoor_ride().to_fit()),
        ("indoor", indoor_ride().to_fit()),
        ("gapped", gapped.to_fit()),
        ("single fix", single_fix.to_fit()),
        ("gpx", gpx_of(12, true).into_bytes()),
        ("tcx", tcx_of(12).into_bytes()),
    ];
    for (name, bytes) in cases {
        let prepared = prepare_any("src-file-row", "ride", &bytes, &sidecar::Index::default())
            .unwrap_or_else(|e| panic!("{name}: {e:?}"));
        let read =
            positions_any("src-file-row", &bytes).unwrap_or_else(|e| panic!("{name}: {e:?}"));
        let degrees = |points: &[crate::GpsPoint]| -> Vec<(f64, f64)> {
            points.iter().map(|p| (p.latitude, p.longitude)).collect()
        };
        assert_eq!(degrees(&read), degrees(&prepared.coords), "{name}");
    }
    assert!(
        !positions_any("src-file-row", &outdoor_ride().to_fit())
            .unwrap()
            .is_empty()
    );
    assert!(
        positions_any("src-file-row", &indoor_ride().to_fit())
            .unwrap()
            .is_empty()
    );
    let junk = b"not a ride at all".to_vec();
    assert!(prepare_any("src-file-row", "ride", &junk, &sidecar::Index::default()).is_err());
    assert!(positions_any("src-file-row", &junk).is_err());
}

/// Scenario: a GPX file of a ride the library holds from a FIT file is linked
/// to that row after the row's original was dropped.
///
/// Expected behaviour: the kept original is labelled with the file's own format.
#[test]
fn a_linked_gpx_is_kept_as_gpx() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_link_gpx_format.db");
    let install = crate::persistence::engine_install();
    let gpx = gpx_of(10, true);

    let format = test_engine(install, |e| {
        let row = "src-file-linked-row";
        let prepared = prepare_any(row, "ride.gpx", gpx.as_bytes(), &sidecar::Index::default());
        assert!(prepared.is_ok());
        let known_as = (crate::persistence::SourceKind::Files, "digest");
        link_to_row_owing(
            e,
            row,
            crate::persistence::SourceKind::Files,
            gpx.as_bytes(),
            &prepared,
            known_as,
            &mut Vec::new(),
        )
        .unwrap();
        e.db.query_row(
            "SELECT format FROM ride_originals WHERE activity_id = ?1",
            [row],
            |r| r.get::<_, String>(0),
        )
        .unwrap()
    })
    .unwrap();

    assert_eq!(format, "gpx");
}

fn four_lap_ride() -> Vec<u8> {
    let mut ride = outdoor_ride();
    ride.laps = [0u32, 8, 16, 24]
        .into_iter()
        .map(|start| crate::fit::synthetic::Lap {
            start,
            elapsed_secs: 6.0,
            ..Default::default()
        })
        .collect();
    ride.to_fit()
}

fn interval_count(install: u64, id: &str) -> Option<usize> {
    test_engine(install, |e| {
        let body = e.get_interval_body(id).unwrap()?;
        Some(
            crate::persistence::intervals::parse_activity_intervals(&body)
                .unwrap()
                .intervals
                .len(),
        )
    })
    .unwrap()
}

fn census_of(install: u64, id: &str, version: &str) {
    test_engine(install, |e| {
        e.record_activity_census(
            "i1",
            &[crate::net::types::ActivityCensusEntry {
                id: id.to_string(),
                start_date_local: Some("2026-03-14T09:00:00".to_string()),
                created: Some("2026-03-14T08:00:00Z".to_string()),
                icu_sync_date: Some(version.to_string()),
                has_latlng: true,
                has_series: true,
            }],
        )
        .unwrap();
    })
    .unwrap();
}

/// Scenario: a file with four laps is imported, the sync links the ride, and
/// the ride is then renamed on the server so its census version moves.
///
/// Expected behaviour: the row keeps the file's four laps, the interval sweep
/// is not owed the server's, and the name is the server's.
#[test]
fn a_later_server_edit_leaves_the_laps_of_the_file() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_laps_survive_edit.db");
    let install = crate::persistence::engine_install();
    let files = TempDir::new().unwrap();
    write(files.path(), "a.fit", &four_lap_ride());
    assert_eq!(run(install, files.path()).stored, 1);
    let file_key = keys(install).remove(0);
    assert_eq!(interval_count(install, &file_key), Some(4));

    census_of(install, "i501", "2026-03-14T08:10:00Z");
    store_page(install, &[("i501", 0, "Ride")]);
    census_of(install, "i501", "2026-03-15T08:10:00Z");
    store_page(install, &[("i501", 0, "Ride")]);

    assert_eq!(interval_count(install, &file_key), Some(4));
    let owed = test_engine(install, |e| e.activities_missing_interval_bodies().unwrap()).unwrap();
    assert!(!owed.contains(&file_key), "{owed:?}");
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
}

/// Scenario: a synced ride holds a server body of six intervals and no series,
/// then a four-lap file of the same record count is imported.
///
/// Expected behaviour: the row's series and its four laps are the file's.
#[test]
fn a_file_that_supplies_the_series_supplies_its_laps() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_laps_follow_series.db");
    let install = crate::persistence::engine_install();
    let six: Vec<String> = (0..6)
        .map(|n| {
            let end = if n == 5 { 30 } else { n * 5 + 4 };
            format!(
                "{{\"id\":{n},\"type\":\"WORK\",\"start_index\":{},\"end_index\":{end}}}",
                n * 5
            )
        })
        .collect();
    let body = format!("{{\"icu_intervals\":[{}]}}", six.join(","));
    synced_ride_without_track(install, "i77", Some(&body));
    assert_eq!(interval_count(install, "i77"), Some(6));
    let files = TempDir::new().unwrap();
    write(files.path(), "ride.fit", &four_lap_ride());

    run(install, files.path());

    assert_eq!(track_points(install, "i77"), Some(30));
    assert_eq!(interval_count(install, "i77"), Some(4));
}

/// Scenario: the iOS background task reads the job through the C entry, with
/// no JavaScript, while the job runs and once it is done.
///
/// Expected behaviour: the entry answers the same JSON as `notice_json`, and
/// the string it hands out is the caller's to give back.
#[test]
fn the_background_task_reads_the_job_through_the_c_entry() {
    let _serial = crate::test_globals::serial_global_state();
    let read = || {
        let raw = c::veloq_import_progress();
        assert!(!raw.is_null());
        // SAFETY: `raw` came from the entry above, which allocated it as a
        // `CString`, and it is taken back once.
        unsafe { std::ffi::CString::from_raw(raw) }
            .into_string()
            .unwrap()
    };
    let progress = Progress {
        seen: 5,
        stored: 3,
        already_stored: 1,
        failed: 1,
        ..Progress::default()
    };
    publish(Snapshot {
        state: State::Running,
        progress: progress.clone(),
    });
    assert_eq!(read(), notice_json(&progress_now()));
    assert_eq!(
        serde_json::from_str::<serde_json::Value>(&read()).unwrap()["phase"],
        "running"
    );
    publish(Snapshot {
        state: State::Done,
        progress,
    });
    assert_eq!(read(), notice_json(&progress_now()));
    publish(Snapshot::default());
}

/// A folder of `count` rides named `r000.fit` on, `r200.fit` holding the bytes of
/// `r010.fit` when there are more than 200.
fn scan_folder(count: i64) -> TempDir {
    let files = TempDir::new().unwrap();
    for i in 0..count {
        write(files.path(), &format!("r{i:03}.fit"), &ride_at(i * 86_400));
    }
    if count > 200 {
        write(files.path(), "r200.fit", &ride_at(10 * 86_400));
    }
    files
}

fn scan_run(install: u64, run_id: i64) -> Option<crate::persistence::import_runs::Run> {
    test_engine(install, |e| import_runs::run(&e.db, run_id))
        .unwrap()
        .unwrap()
}

/// Scenario: the process ends part way through the scan of a folder of 300
/// files, one of them the bytes of another, and the next launch finds it.
///
/// Expected behaviour: the run stays `scanning` with its next entry at the
/// last one recorded; the launch takes it up, reads from that entry on, and
/// ends it previewed with the class counts an uninterrupted scan gives, the
/// repeated file a copy of the first.
#[test]
fn a_scan_left_scanning_resumes_at_launch_from_its_next_entry() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_scan_kill.db");
    let install = crate::persistence::engine_install();
    let files = scan_folder(300);
    let whole = scan_of(install, files.path(), Origin::Picker).scan;

    let killed = scan_collection_observed(install, files.path(), Origin::Picker, &mut |r| {
        if r.read == 120 {
            ControlFlow::Break(())
        } else {
            ControlFlow::Continue(())
        }
    });

    assert_eq!(killed, Err(Halt::Unstorable));
    let latest = test_engine(install, |e| import_runs::latest(&e.db))
        .unwrap()
        .unwrap()
        .expect("the run stays");
    assert_ne!(latest.id, whole.run_id);
    assert_eq!(latest.state, import_runs::RunState::Scanning);
    assert_eq!(latest.next_entry, 120);

    let resumed = resume_left_running(install);
    assert_eq!(resumed.as_deref(), Some(files.path()));
    let ended = loop {
        let run = scan_run(install, latest.id).expect("the run");
        if run.state != import_runs::RunState::Scanning {
            break run;
        }
        std::thread::sleep(std::time::Duration::from_millis(20));
    };

    assert_eq!(ended.state, import_runs::RunState::Previewed);
    assert_eq!(ended.total_entries, Some(300));
    let counts = test_engine(install, |e| import_runs::class_counts(&e.db, latest.id))
        .unwrap()
        .unwrap();
    assert_eq!(counts, whole.counts);
    assert_eq!(
        (counts.held, counts.copies),
        (0, 1),
        "the repeated file is a copy: {counts:?}"
    );
    assert_eq!(counts.new, 299);
    assert_eq!(resume_left_running(install), None, "a run is taken up once");
}

/// Scenario: a scan killed after entry 120 is resumed.
///
/// Expected behaviour: the walk reads entries from 120 on, and the reading it
/// reports starts at the entries the run already holds.
#[test]
fn a_resumed_scan_reads_only_the_entries_after_its_next_entry() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_scan_resume_from.db");
    let install = crate::persistence::engine_install();
    let files = scan_folder(300);
    let _ = scan_collection_observed(install, files.path(), Origin::Picker, &mut |r| {
        if r.read == 120 {
            ControlFlow::Break(())
        } else {
            ControlFlow::Continue(())
        }
    });
    let run_id = test_engine(install, |e| import_runs::latest(&e.db))
        .unwrap()
        .unwrap()
        .unwrap()
        .id;

    let mut named = Vec::new();
    let resumed = resume_scan(install, run_id, files.path(), &mut |r| {
        named.extend(r.current.clone());
        ControlFlow::Continue(())
    })
    .expect("the scan reached its end");

    assert_eq!(named.first().map(String::as_str), Some("r120.fit"));
    assert_eq!(named.len(), 300 - 120);
    assert_eq!(resumed.run_id, run_id);
}

/// A zip of `count` small entries that are not activities.
fn notes_zip(count: usize) -> TempDir {
    let dir = TempDir::new().unwrap();
    let names: Vec<String> = (0..count).map(|i| format!("notes/n{i:04}.txt")).collect();
    let entries: Vec<(&str, Vec<u8>)> = names
        .iter()
        .enumerate()
        .map(|(i, n)| (n.as_str(), format!("note {i}").into_bytes()))
        .collect();
    write(dir.path(), "export.zip", &zip_of(&entries));
    dir
}

/// The commits the engine's connection makes while one archive of `count`
/// notes is scanned, and the scan's run id.
fn commits_of_scanning(install: u64, count: usize) -> (usize, i64) {
    use std::sync::atomic::{AtomicUsize, Ordering};
    static COMMITS: AtomicUsize = AtomicUsize::new(0);
    let files = notes_zip(count);
    COMMITS.store(0, Ordering::SeqCst);
    test_engine(install, |e| {
        e.db.commit_hook(Some(|| {
            COMMITS.fetch_add(1, Ordering::SeqCst);
            false
        }))
        .unwrap();
    })
    .unwrap();

    let scanned = scan_of(install, &files.path().join("export.zip"), Origin::Picker);

    test_engine(install, |e| e.db.commit_hook(None::<fn() -> bool>).unwrap()).unwrap();
    (COMMITS.load(Ordering::SeqCst), scanned.scan.run_id)
}

/// Scenario: an archive of 500 small entries that are not activities is
/// scanned, and so is one of a single entry.
///
/// Expected behaviour: the entries are written a batch at a time, so 500
/// entries cost exactly two commits more than one, and every entry is
/// recorded.
#[test]
fn a_scan_commits_its_entries_a_batch_at_a_time() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_scan_batches.db");
    let install = crate::persistence::engine_install();
    let (one, _) = commits_of_scanning(install, 1);
    let (commits, run_id) = commits_of_scanning(install, 500);
    assert_eq!(
        commits,
        one + 2,
        "{commits} commits for 500 entries, {one} for one"
    );
    let rows: i64 = test_engine(install, |e| {
        e.db.query_row(
            "SELECT count(*) FROM import_entries WHERE run_id = ?1",
            [run_id],
            |r| r.get(0),
        )
        .unwrap()
    })
    .unwrap();
    assert_eq!(rows, 500);
}

/// Scenario: a scan of 500 entries is stopped after 250 and resumed.
///
/// Expected behaviour: the stop writes what was waiting, the resume carries on
/// from there and the run ends with 500 entries, none twice.
#[test]
fn a_scan_stopped_part_way_in_batches_resumes_without_repeating_an_entry() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_scan_batch_resume.db");
    let install = crate::persistence::engine_install();
    let files = notes_zip(500);
    let path = files.path().join("export.zip");
    let _ = scan_collection_observed(install, &path, Origin::Picker, &mut |r| {
        if r.read == 250 {
            ControlFlow::Break(())
        } else {
            ControlFlow::Continue(())
        }
    });
    let run = test_engine(install, |e| import_runs::latest(&e.db))
        .unwrap()
        .unwrap()
        .expect("the run stays");
    assert_eq!(run.next_entry, 250);

    resume_scan(install, run.id, &path, &mut |_| ControlFlow::Continue(()))
        .expect("the scan reached its end");

    let (rows, distinct): (i64, i64) = test_engine(install, |e| {
        e.db.query_row(
            "SELECT count(*), count(DISTINCT idx) FROM import_entries WHERE run_id = ?1",
            [run.id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap()
    })
    .unwrap();
    assert_eq!((rows, distinct), (500, 500));
}

/// Scenario: the athlete cancels a scan part way.
///
/// Expected behaviour: no run and no entry is left, and the job reads idle.
#[test]
fn a_cancelled_scan_leaves_no_run() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_scan_cancel.db");
    let install = crate::persistence::engine_install();
    let files = scan_folder(30);

    let cancelled = scan_collection_observed(install, files.path(), Origin::Picker, &mut |r| {
        if r.read == 5 {
            cancel_scan();
        }
        ControlFlow::Continue(())
    });

    assert_eq!(cancelled, Err(Halt::Cancelled));
    let left = test_engine(install, |e| {
        let runs: i64 =
            e.db.query_row("SELECT count(*) FROM import_runs", [], |r| r.get(0))
                .unwrap();
        let entries: i64 =
            e.db.query_row("SELECT count(*) FROM import_entries", [], |r| r.get(0))
                .unwrap();
        (runs, entries)
    })
    .unwrap();
    assert_eq!(left, (0, 0));
    assert_eq!(progress_now().state, State::Idle);
}

/// Scenario: a folder is scanned and the job's progress is read between
/// entries.
///
/// Expected behaviour: the job answers `Scanning` with the entries read, rising
/// by one, and the folder's total, and reads idle once the scan ends.
#[test]
fn a_running_scan_reports_the_entries_it_has_read() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_scan_progress.db");
    let install = crate::persistence::engine_install();
    let files = scan_folder(12);
    let mut reads = Vec::new();

    scan_collection_observed(install, files.path(), Origin::Picker, &mut |_| {
        let now = progress_now();
        assert_eq!(now.state, State::Scanning);
        assert_eq!(now.progress.total, Some(12));
        reads.push(now.progress.seen);
        ControlFlow::Continue(())
    })
    .expect("the scan reached the end");

    assert_eq!(reads, (0..=12).collect::<Vec<_>>());
    assert_eq!(progress_now().state, State::Idle);
}

/// Scenario: a scan is killed, and the folder gains a file before the next
/// launch.
///
/// Expected behaviour: the resumed scan is dropped with its entries, not
/// previewed.
#[test]
fn a_resumed_scan_whose_folder_changed_is_dropped() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_scan_changed.db");
    let install = crate::persistence::engine_install();
    let files = scan_folder(30);
    let _ = scan_collection_observed(install, files.path(), Origin::Picker, &mut |r| {
        if r.read == 10 {
            ControlFlow::Break(())
        } else {
            ControlFlow::Continue(())
        }
    });
    let run_id = test_engine(install, |e| import_runs::latest(&e.db))
        .unwrap()
        .unwrap()
        .unwrap()
        .id;
    write(files.path(), "r999.fit", &ride_at(999 * 86_400));

    let resumed = resume_scan(install, run_id, files.path(), &mut |_| {
        ControlFlow::Continue(())
    });

    assert!(matches!(resumed, Err(Halt::Unreadable(_))), "{resumed:?}");
    assert_eq!(scan_run(install, run_id), None);
}

mod export_index;
mod export_wellness;
mod watch;

fn two_rides() -> TempDir {
    let files = TempDir::new().unwrap();
    write(files.path(), "ride-000.fit", &ride_at(0));
    write(files.path(), "ride-001.fit", &ride_at(3_600));
    files
}

/// Leave run `run_id` as a process killed inside entry `entry` leaves it, the
/// entry begun `attempts` times and never finished.
fn begun_and_never_finished(install: u64, run_id: i64, entry: i64, attempts: i64, starts: i64) {
    test_engine(install, |e| {
        e.db.execute(
            "UPDATE import_runs SET attempt_entry = ?2, attempts = ?3, walk_starts = ?4
             WHERE id = ?1",
            rusqlite::params![run_id, entry, attempts, starts],
        )
        .unwrap();
    })
    .unwrap();
}

fn entries_of(install: u64, run_id: i64) -> Vec<(i64, String, Option<String>)> {
    test_engine(install, |e| {
        e.db.prepare(
            "SELECT idx, coalesce(outcome, class), reason_kind FROM import_entries
             WHERE run_id = ?1 ORDER BY idx",
        )
        .unwrap()
        .query_map([run_id], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))
        .unwrap()
        .map(Result::unwrap)
        .collect()
    })
    .unwrap()
}

/// Scenario: a run is left running with its first entry begun twice and never
/// finished, which is what two kills inside that entry leave.
///
/// Expected behaviour: the launch records that entry unreadable with its own
/// reason without decoding it, stores the second entry and ends the run done.
#[test]
fn an_entry_begun_twice_and_never_finished_is_left_out_when_the_run_resumes() {
    use crate::ffi_types::FfiImportPhase;
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_left_out.db");
    let install = crate::persistence::engine_install();
    let files = two_rides();
    let digest = walk::identity(files.path()).unwrap();
    let (run_id, _) = test_engine(install, |e| {
        import_runs::open_run(
            &e.db,
            Origin::Picker,
            None,
            &digest,
            &files.path().to_string_lossy(),
            1_700_000_000,
        )
    })
    .unwrap()
    .unwrap();
    begun_and_never_finished(install, run_id, 0, 2, 2);

    assert_eq!(resume_left_running(install).as_deref(), Some(files.path()));

    assert_eq!(wait_until_ended().phase, FfiImportPhase::Done);
    let entries = entries_of(install, run_id);
    assert_eq!(entries.len(), 2);
    assert_eq!(entries[0].1, "unreadable");
    assert_eq!(entries[0].2.as_deref(), Some("left_out"));
    assert_eq!(entries[1].1, "stored");
    assert_eq!(keys(install).len(), 1);
    assert_eq!(run_on_disk(install).0, "done");
    assert_eq!(resume_left_running(install), None);
}

/// Scenario: a scanned run, confirmed, is left running with its first entry
/// begun twice and never finished.
///
/// Expected behaviour: the launch leaves that entry out as unreadable, stores
/// the other and ends the run done.
#[test]
fn a_confirmed_entry_begun_twice_and_never_finished_is_left_out_when_the_run_resumes() {
    use crate::ffi_types::FfiImportPhase;
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_left_out_confirm.db");
    let install = crate::persistence::engine_install();
    let files = two_rides();
    let run_id = scan_of(install, files.path(), Origin::Picker).scan.run_id;
    test_engine(install, |e| {
        import_runs::confirm_run(&e.db, run_id, 1_700_000_000)
    })
    .unwrap()
    .unwrap();
    begun_and_never_finished(install, run_id, 0, 2, 2);

    assert_eq!(resume_left_running(install).as_deref(), Some(files.path()));

    assert_eq!(wait_until_ended().phase, FfiImportPhase::Done);
    let entries = entries_of(install, run_id);
    assert_eq!(entries[0].1, "unreadable");
    assert_eq!(entries[0].2.as_deref(), Some("left_out"));
    assert_eq!(entries[1].1, "stored");
    assert_eq!(keys(install).len(), 1);
}

/// Scenario: a scan is left scanning with its first entry begun twice and
/// never finished.
///
/// Expected behaviour: the launch classes that entry unreadable without
/// decoding it, classes the other as new and ends the scan previewed.
#[test]
fn a_scanned_entry_begun_twice_and_never_finished_is_left_out_when_the_scan_resumes() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_left_out_scan.db");
    let install = crate::persistence::engine_install();
    let files = two_rides();
    let digest = walk::identity(files.path()).unwrap();
    let run_id = test_engine(install, |e| {
        import_runs::open_scan(
            &e.db,
            Origin::Picker,
            None,
            &files.path().to_string_lossy(),
            &digest,
            1_700_000_000,
        )
    })
    .unwrap()
    .unwrap();
    begun_and_never_finished(install, run_id, 0, 2, 2);

    assert_eq!(resume_left_running(install).as_deref(), Some(files.path()));
    let ended = loop {
        let run = scan_run(install, run_id).expect("the run");
        if run.state != import_runs::RunState::Scanning {
            break run;
        }
        std::thread::sleep(std::time::Duration::from_millis(20));
    };

    assert_eq!(ended.state, import_runs::RunState::Previewed);
    let entries = entries_of(install, run_id);
    assert_eq!(entries[0].1, "unreadable");
    assert_eq!(entries[0].2.as_deref(), Some("left_out"));
    assert_eq!(entries[1].1, "new");
}

/// Scenario: a run is left running after two walks that ended before any
/// entry was begun, in the walks of its index and wellness files.
///
/// Expected behaviour: the launch stops the run with the reason and reads no
/// entry, so the next launch does not take it up.
#[test]
fn a_run_whose_walks_ended_before_any_entry_is_stopped_at_launch() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_stopped_unmarked.db");
    let install = crate::persistence::engine_install();
    let files = two_rides();
    let digest = walk::identity(files.path()).unwrap();
    let (run_id, _) = test_engine(install, |e| {
        import_runs::open_run(
            &e.db,
            Origin::Picker,
            None,
            &digest,
            &files.path().to_string_lossy(),
            1_700_000_000,
        )
    })
    .unwrap()
    .unwrap();
    test_engine(install, |e| {
        e.db.execute(
            "UPDATE import_runs SET walk_starts = 2 WHERE id = ?1",
            [run_id],
        )
        .unwrap();
    })
    .unwrap();

    resume_left_running(install);
    let _ = wait_until_ended();

    let run = scan_run(install, run_id).expect("the run");
    assert_eq!(run.state, import_runs::RunState::Stopped);
    assert_eq!(
        run.halt_reason.as_deref(),
        Some(stopped_twice().run_reason().as_str())
    );
    assert_eq!(
        Halt::of_run_reason(run.halt_reason.as_deref().unwrap()),
        Some(stopped_twice())
    );
    assert!(keys(install).is_empty());
    assert_eq!(resume_left_running(install), None);
}

#[test]
fn a_job_that_panics_leaves_the_shown_state_stopped() {
    let _serial = crate::test_globals::serial_global_state();
    let progress = Progress {
        seen: 4,
        stored: 2,
        ..Progress::default()
    };
    publish(Snapshot {
        state: State::Running,
        progress: progress.clone(),
    });
    let ended = std::panic::catch_unwind(|| {
        let _shown = ShownState;
        panic!("a progress observer gave up");
    });
    assert!(ended.is_err());
    let after = published().unwrap();
    assert!(matches!(after.state, State::Stopped(Halt::Unreadable(_))));
    assert_eq!(after.progress, progress);
    publish(Snapshot::default());
}

#[test]
fn a_job_that_ends_normally_keeps_the_state_it_published() {
    let _serial = crate::test_globals::serial_global_state();
    publish(Snapshot {
        state: State::Running,
        progress: Progress::default(),
    });
    {
        let _shown = ShownState;
        publish(Snapshot {
            state: State::Done,
            progress: Progress::default(),
        });
    }
    assert_eq!(published().unwrap().state, State::Done);
    publish(Snapshot::default());
}

#[test]
fn each_halt_reads_back_from_the_reason_its_run_holds() {
    let halts = [
        Halt::Cancelled,
        Halt::Unstorable,
        Halt::unreadable("the folder is gone"),
        Halt::because(HaltReason::Changed, "the files changed"),
        Halt::because(HaltReason::EndedTwice, "ended twice"),
        Halt::because(HaltReason::EndedUnexpectedly, "ended"),
        Halt::because(HaltReason::NoScan, "no scan"),
        Halt::because(HaltReason::Changed, ""),
    ];
    for halt in halts {
        assert_eq!(Halt::of_run_reason(&halt.run_reason()), Some(halt));
    }
}

#[test]
fn a_run_written_before_halts_were_typed_reads_as_unreadable_with_its_sentence() {
    assert_eq!(
        Halt::of_run_reason("unreadable: the walk found no folder"),
        Some(Halt::unreadable("the walk found no folder"))
    );
    assert_eq!(
        Halt::of_run_reason("the app ended twice before a file was read"),
        Some(Halt::unreadable(
            "the app ended twice before a file was read"
        ))
    );
    assert_eq!(Halt::of_run_reason(""), None);
}

#[test]
fn an_unreadable_halt_reaches_the_screens_as_its_kind_with_the_detail_apart() {
    use crate::ffi_types::FfiImportHalt;
    let shown = FfiImportHalt::of_run_reason("changed: the files changed since the import began");
    assert_eq!(
        shown,
        Some(FfiImportHalt::Changed {
            detail: "the files changed since the import began".to_string(),
        })
    );
    assert_eq!(
        FfiImportHalt::of_run_reason("unreadable: no such folder"),
        Some(FfiImportHalt::Unreadable {
            detail: "no such folder".to_string(),
        })
    );
}

/// What the server returns for a run in a zone one hour ahead of UTC, cut to
/// the fields the sync asks for, as the stored body is.
fn zoned_server_body(id: &str) -> (i64, String) {
    let full = serde_json::json!({
        "id": id,
        "type": "Run",
        "name": "Server run",
        "start_date": iso(RUN_START),
        "start_date_local": iso(RUN_START + 3_600).trim_end_matches('Z'),
        "moving_time": 9,
        "elapsed_time": 9,
        "icu_athlete_id": "i1",
    });
    let asked: Vec<String> = crate::net::intervals::wire::stored_activity_fields()
        .split(',')
        .map(String::from)
        .collect();
    let body: serde_json::Map<String, serde_json::Value> = full
        .as_object()
        .unwrap()
        .iter()
        .filter(|(name, _)| asked.contains(name))
        .map(|(name, value)| (name.clone(), value.clone()))
        .collect();
    (
        RUN_START + 3_600,
        serde_json::Value::Object(body).to_string(),
    )
}

fn store_zoned_server_run(install: u64, id: &str) {
    let (date, raw) = zoned_server_body(id);
    test_engine(install, |e| {
        let metrics = vec![crate::ActivityMetrics {
            activity_id: id.to_string(),
            date,
            sport_type: "Run".to_string(),
            ..Default::default()
        }];
        e.store_synced_activity_bodies(
            "i1",
            &[(id.to_string(), date, raw)],
            &[id.to_string()],
            metrics,
        )
        .unwrap();
    })
    .unwrap();
}

fn body_count(install: u64) -> i64 {
    test_engine(install, |e| {
        e.db.query_row("SELECT COUNT(*) FROM activity_bodies", [], |r| r.get(0))
            .unwrap()
    })
    .unwrap()
}

/// Scenario: an athlete in a zone ahead of UTC syncs a run, then imports the
/// same run as a GPX stamped in UTC, or imports first and syncs after.
///
/// Expected behaviour: one row holds the run in either order, since the synced
/// body carries the UTC start the file is compared by.
#[test]
fn a_gpx_in_utc_and_a_synced_run_in_another_zone_are_one_row() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_zoned_sync_first.db");
    let install = crate::persistence::engine_install();
    store_zoned_server_run(install, "i801");
    let files = TempDir::new().unwrap();
    write(files.path(), "run.gpx", gpx_of(10, true).as_bytes());
    run(install, files.path());
    assert_eq!(body_count(install), 1, "{:?}", body_keys(install));

    let _dir = crate::test_globals::init_global_engine("import_zoned_import_first.db");
    let install = crate::persistence::engine_install();
    run(install, files.path());
    store_zoned_server_run(install, "i802");
    assert_eq!(body_count(install), 1, "{:?}", body_keys(install));
}

/// Scenario: a run synced before the server's UTC start was asked for sits
/// in a zone an hour ahead of UTC with no UTC start of its own, and the athlete
/// scans a GPX of the same run stamped in UTC.
///
/// Expected behaviour: the wall clocks differ by a whole hour, so the file is
/// not joined to the row, and the preview names the row as a rival.
#[test]
fn a_gpx_an_hour_off_a_row_with_no_utc_start_is_a_rival_and_not_joined() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_zoned_no_utc.db");
    let install = crate::persistence::engine_install();
    let (date, raw) = zoned_server_body("i803");
    let mut body: serde_json::Value = serde_json::from_str(&raw).unwrap();
    body.as_object_mut().unwrap().remove("start_date");
    test_engine(install, |e| {
        let metrics = vec![crate::ActivityMetrics {
            activity_id: "i803".to_string(),
            date,
            sport_type: "Run".to_string(),
            ..Default::default()
        }];
        e.store_synced_activity_bodies(
            "i1",
            &[("i803".to_string(), date, body.to_string())],
            &["i803".to_string()],
            metrics,
        )
        .unwrap();
    })
    .unwrap();
    let files = TempDir::new().unwrap();
    write(files.path(), "run.gpx", gpx_of(10, true).as_bytes());
    let scanned = scan_of(install, files.path(), Origin::Picker);
    let entries = preview_of(install, scanned.scan.run_id, Class::New).entries;
    assert_eq!(entries.len(), 1, "the file is new, not the row's ride");
    assert_eq!(entries[0].rivals, vec!["i803".to_string()]);
    confirmed(install, scanned.scan.run_id);
    assert_eq!(body_count(install), 2, "{:?}", body_keys(install));
}

const HOUR: i64 = 3_600;

/// The UTC instant of `hour` o'clock on the given day.
fn utc_hour(year: i32, month: u32, day: u32, hour: u32) -> i64 {
    chrono::NaiveDate::from_ymd_opt(year, month, day)
        .unwrap()
        .and_hms_opt(hour, 0, 0)
        .unwrap()
        .and_utc()
        .timestamp()
}

/// The stored wall-clock date and body of every file row, by UTC start.
fn file_rows(install: u64) -> Vec<(i64, serde_json::Value)> {
    let mut rows = test_engine(install, |e| {
        e.db.prepare(
            "SELECT CAST(date AS INTEGER), raw FROM activity_bodies
             WHERE activity_id LIKE 'src-file-%'",
        )
        .unwrap()
        .query_map([], |row| {
            Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?))
        })
        .unwrap()
        .map(|row| {
            let (date, raw) = row.unwrap();
            (
                date,
                serde_json::from_str::<serde_json::Value>(&raw).unwrap(),
            )
        })
        .collect::<Vec<_>>()
    })
    .unwrap();
    rows.sort_by_key(|(_, raw)| raw["start_date"].as_str().unwrap_or_default().to_string());
    rows
}

/// The calendar day a stored wall-clock date falls on.
fn day_of(date: i64) -> chrono::NaiveDate {
    chrono::DateTime::from_timestamp(date, 0)
        .unwrap()
        .date_naive()
}

/// A zone ten hours ahead of UTC from April to September and eleven otherwise,
/// a southern zone that keeps summer time.
fn southern_zone(unix: i64) -> i64 {
    use chrono::Datelike;
    let month = chrono::DateTime::from_timestamp(unix, 0).unwrap().month();
    if (4..=9).contains(&month) {
        10 * HOUR
    } else {
        11 * HOUR
    }
}

/// Scenario: an athlete whose phone is ten hours ahead of UTC imports a lone
/// GPX of a run that began on Monday 8 June at 07:00 on their clock, which the
/// file stamps 21:00 on the Sunday in UTC. The library holds no ride to take a
/// zone from.
///
/// Expected behaviour: the row starts at 07:00 on 8 June on the athlete's
/// clock, so it falls on that day and in that week, and its body says the wall
/// clock was inferred.
#[test]
fn a_gpx_stamped_in_utc_starts_on_the_phones_clock() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_zone_phone.db");
    let install = crate::persistence::engine_install();
    let _zone = crate::persistence::ride_zone::set_phone_zone(|_| 10 * HOUR);
    let files = TempDir::new().unwrap();
    let start = utc_hour(2026, 6, 7, 21);
    write(
        files.path(),
        "run.gpx",
        gpx_from(start, 10, true).as_bytes(),
    );
    let progress = run(install, files.path());
    assert_eq!(progress.stored, 1, "{progress:#?}");
    let rows = file_rows(install);
    let (date, raw) = &rows[0];
    assert_eq!(raw["start_date"], "2026-06-07T21:00:00Z");
    assert_eq!(raw["start_date_local"], "2026-06-08T07:00:00");
    assert_eq!(*date, start + 10 * HOUR);
    assert_eq!(
        day_of(*date),
        chrono::NaiveDate::from_ymd_opt(2026, 6, 8).unwrap()
    );
    assert_eq!(
        raw[crate::persistence::ride_zone::INFERRED_KEY],
        true,
        "a guessed wall clock is marked"
    );
}

/// Scenario: the same athlete imports a GPX from January and one from June,
/// both stamped in UTC, from a phone whose zone keeps summer time.
///
/// Expected behaviour: each takes the zone's offset at its own start, eleven
/// hours in January and ten in June, not the offset of the day it is imported.
#[test]
fn a_gpx_stamped_in_utc_takes_the_zone_at_its_own_start() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_zone_summer.db");
    let install = crate::persistence::engine_install();
    let _zone = crate::persistence::ride_zone::set_phone_zone(southern_zone);
    let files = TempDir::new().unwrap();
    write(
        files.path(),
        "summer.gpx",
        gpx_from(utc_hour(2026, 1, 11, 20), 10, true).as_bytes(),
    );
    write(
        files.path(),
        "winter.gpx",
        gpx_from(utc_hour(2026, 6, 7, 21), 10, true).as_bytes(),
    );
    run(install, files.path());
    let rows = file_rows(install);
    assert_eq!(rows.len(), 2);
    assert_eq!(rows[0].1["start_date_local"], "2026-01-12T07:00:00");
    assert_eq!(rows[1].1["start_date_local"], "2026-06-08T07:00:00");
}

/// Scenario: the library holds a run synced from a zone one hour ahead of UTC,
/// and the athlete, whose phone now reads ten hours ahead, imports a GPX of
/// another run the next day stamped in UTC.
///
/// Expected behaviour: the file takes the synced run's zone, the ride nearest
/// in time whose source gave both clocks, over the phone's, and is marked as
/// inferred. A FIT that carries its own wall clock keeps it.
#[test]
fn a_gpx_stamped_in_utc_takes_the_zone_of_the_ride_nearest_in_time() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_zone_library.db");
    let install = crate::persistence::engine_install();
    store_zoned_server_run(install, "i804");
    let _zone = crate::persistence::ride_zone::set_phone_zone(|_| 10 * HOUR);
    let files = TempDir::new().unwrap();
    let next_day = RUN_START + 86_400;
    write(
        files.path(),
        "run.gpx",
        gpx_from(next_day, 10, true).as_bytes(),
    );
    let mut fit = outdoor_ride();
    fit.start_unix = next_day + 2 * 86_400;
    write(files.path(), "ride.fit", &fit.to_fit());
    let progress = run(install, files.path());
    assert_eq!(progress.stored, 2, "{progress:#?}");
    let rows = file_rows(install);
    let (gpx_date, gpx) = rows
        .iter()
        .find(|(_, raw)| raw["start_date"] == iso(next_day))
        .unwrap();
    assert_eq!(
        gpx["start_date_local"],
        iso(next_day + HOUR).trim_end_matches('Z')
    );
    assert_eq!(*gpx_date, next_day + HOUR);
    assert_eq!(gpx[crate::persistence::ride_zone::INFERRED_KEY], true);
    let (fit_date, fit_raw) = rows
        .iter()
        .find(|(_, raw)| raw["start_date"] == iso(fit.start_unix))
        .unwrap();
    assert_eq!(*fit_date, fit.start_unix + fit.utc_offset_secs);
    assert!(
        fit_raw
            .get(crate::persistence::ride_zone::INFERRED_KEY)
            .is_none(),
        "a file's own wall clock is not marked"
    );
}

/// Scenario: a run with no UTC start sits an hour ahead of UTC, and the
/// athlete, whose phone reads ten hours ahead, scans a GPX of the same run
/// stamped in UTC.
///
/// Expected behaviour: the file's wall clock is the phone's guess, nine hours
/// from the row's, so it is not joined; the guess leaves the zone open, so the
/// preview still names the row as a rival, and the stored file keeps the guess.
#[test]
fn a_gpx_whose_zone_was_guessed_still_names_a_row_with_no_utc_start() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_zone_guess_rival.db");
    let install = crate::persistence::engine_install();
    let (date, raw) = zoned_server_body("i805");
    let mut body: serde_json::Value = serde_json::from_str(&raw).unwrap();
    body.as_object_mut().unwrap().remove("start_date");
    test_engine(install, |e| {
        let metrics = vec![crate::ActivityMetrics {
            activity_id: "i805".to_string(),
            date,
            sport_type: "Run".to_string(),
            ..Default::default()
        }];
        e.store_synced_activity_bodies(
            "i1",
            &[("i805".to_string(), date, body.to_string())],
            &["i805".to_string()],
            metrics,
        )
        .unwrap();
    })
    .unwrap();
    let _zone = crate::persistence::ride_zone::set_phone_zone(|_| 10 * HOUR);
    let files = TempDir::new().unwrap();
    write(files.path(), "run.gpx", gpx_of(10, true).as_bytes());
    let scanned = scan_of(install, files.path(), Origin::Picker);
    let entries = preview_of(install, scanned.scan.run_id, Class::New).entries;
    assert_eq!(entries.len(), 1, "the file is new, not the row's ride");
    assert_eq!(entries[0].facts.start_local, Some(RUN_START + 10 * HOUR));
    assert_eq!(entries[0].rivals, vec!["i805".to_string()]);
    confirmed(install, scanned.scan.run_id);
    assert_eq!(body_count(install), 2, "{:?}", body_keys(install));
    let rows = file_rows(install);
    assert_eq!(
        rows[0].1["start_date_local"],
        iso(RUN_START + 10 * HOUR).trim_end_matches('Z')
    );
}

/// A watch's strength file that names `session_id`, started `start_unix`.
fn watch_lift_file(session_id: &str, start_unix: i64) -> Vec<u8> {
    use crate::fit::strength::{SetKind, StrengthSession as WatchFile, WrittenSet};
    use crate::strength::weight::WeightUnit;
    WatchFile {
        start_unix,
        sets: vec![WrittenSet {
            kind: SetKind::Active,
            category: Some(28),
            name: Some(1),
            repetitions: Some(12),
            weight_kg: Some(20.0),
            start_offset_secs: 0,
            duration_secs: 40.0,
            side: None,
        }],
        heart_rate: Vec::new(),
        weight_unit: WeightUnit::Kilogram,
    }
    .to_fit_naming(session_id)
}

/// Scenario: the library holds a finished strength session saved as a ride, and
/// the athlete scans a watch's strength file that names that session and starts
/// while it ran.
///
/// Expected behaviour: the preview classes the file as enhancing the session's
/// row, as the import would store it. A file naming a session the library does
/// not hold, and one naming it a day later, are classed by their start alone.
#[test]
fn a_scanned_strength_file_naming_a_held_session_enhances_its_row() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_scan_named_session.db");
    let install = crate::persistence::engine_install();
    let held = TempDir::new().unwrap();
    write(held.path(), "held.fit", &ride_at(0));
    run(install, held.path());
    let row = keys(install).remove(0);
    test_engine(install, |e| {
        e.db.execute(
            "INSERT INTO strength_sessions (id, kind, activity_key, started_at, ended_at, created_at)
             VALUES ('lift-1', 'finished', ?1, ?2, ?3, 3)",
            rusqlite::params![
                &row,
                outdoor_ride().start_unix,
                outdoor_ride().start_unix + 3_600
            ],
        )
        .unwrap();
    })
    .unwrap();
    let near = outdoor_ride().start_unix + 1_800;
    let far = outdoor_ride().start_unix + 86_400;
    let files = TempDir::new().unwrap();
    write(files.path(), "named.fit", &watch_lift_file("lift-1", near));
    write(files.path(), "late.fit", &watch_lift_file("lift-1", far));
    write(
        files.path(),
        "stranger.fit",
        &watch_lift_file("lift-gone", far + 7_200),
    );

    let scanned = scan_of(install, files.path(), Origin::Picker);

    let enhances = preview_of(install, scanned.scan.run_id, Class::Enhances);
    assert_eq!(enhances.entries.len(), 1, "{:?}", scanned.scan.counts);
    assert_eq!(enhances.entries[0].path, "named.fit");
    assert_eq!(
        enhances.entries[0].activity_id.as_deref(),
        Some(row.as_str())
    );
    let new = preview_of(install, scanned.scan.run_id, Class::New);
    let mut paths: Vec<_> = new.entries.iter().map(|e| e.path.as_str()).collect();
    paths.sort();
    assert_eq!(paths, vec!["late.fit", "stranger.fit"]);
}

/// Store one page of stubs, each an empty body carrying the note intervals.icu
/// answers for an activity it holds and may not serve.
fn store_stub_page(install: u64, page: &[(&str, i64)]) {
    let base = outdoor_ride().start_unix + 7_200;
    test_engine(install, |e| {
        let rows: Vec<(String, i64, String)> = page
            .iter()
            .map(|(id, offset)| {
                (
                    id.to_string(),
                    base + offset,
                    format!("{{\"id\":\"{id}\",\"type\":\"Ride\",\"_note\":\"held back\"}}"),
                )
            })
            .collect();
        let ids: Vec<String> = page.iter().map(|(id, _)| id.to_string()).collect();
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

/// The distance, elapsed time and heart rate a row's stored body carries, and
/// whether the row is marked held back.
fn figures_of(install: u64, id: &str) -> (Option<f64>, Option<f64>, Option<f64>, bool) {
    test_engine(install, |e| {
        let (distance, elapsed, heart_rate) =
            e.db.query_row(
                "SELECT json_extract(raw, '$.distance'), json_extract(raw, '$.elapsed_time'),
                        json_extract(raw, '$.average_heartrate')
                 FROM activity_bodies WHERE activity_id = ?1",
                [id],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .unwrap();
        let held = crate::persistence::activity_held_back::of(&e.db, id)
            .unwrap()
            .is_some();
        (distance, elapsed, heart_rate, held)
    })
    .unwrap()
}

/// Scenario: intervals.icu serves a stub for an activity, and the athlete
/// imports the file of that ride, in either order with the sync; the sync then
/// brings the stub again.
///
/// Expected behaviour: one row holds the file's track, distance, elapsed time
/// and heart rate, keeps the held-back mark, and a later stub does not blank
/// the figures.
#[test]
fn a_file_joining_a_stub_gives_the_row_its_figures() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_joins_stub.db");
    let install = crate::persistence::engine_install();
    store_stub_page(install, &[("i88", 0)]);
    let files = TempDir::new().unwrap();
    write(files.path(), "ride.fit", &outdoor_ride().to_fit());

    let progress = run(install, files.path());

    assert_eq!(progress.stored, 0, "{progress:#?}");
    assert_eq!(keys(install).len(), 0, "no second row");
    assert_eq!(track_points(install, "i88"), Some(30));
    let (distance, elapsed, heart_rate, held) = figures_of(install, "i88");
    assert!(distance.is_some_and(|d| d > 0.0), "{distance:?}");
    assert!(elapsed.is_some_and(|d| d > 0.0), "{elapsed:?}");
    assert!(heart_rate.is_some_and(|d| d > 0.0), "{heart_rate:?}");
    assert!(held, "the mark stays");

    store_stub_page(install, &[("i88", 0)]);
    let after = figures_of(install, "i88");
    assert_eq!(after, (distance, elapsed, heart_rate, true));
}

/// Scenario: the file is imported first and the sync then brings a stub for
/// the same ride.
///
/// Expected behaviour: the file's row keeps its figures and takes the mark.
#[test]
fn a_stub_synced_after_its_file_leaves_the_files_figures() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("stub_after_file.db");
    let install = crate::persistence::engine_install();
    let files = TempDir::new().unwrap();
    write(files.path(), "ride.fit", &outdoor_ride().to_fit());
    assert_eq!(run(install, files.path()).stored, 1);
    let file_key = keys(install).remove(0);
    let before = figures_of(install, &file_key);
    assert!(before.0.is_some_and(|d| d > 0.0), "{before:?}");

    store_stub_page(install, &[("i88", 0)]);

    let (distance, elapsed, heart_rate, held) = figures_of(install, &file_key);
    assert_eq!(
        (distance, elapsed, heart_rate),
        (before.0, before.1, before.2)
    );
    assert!(held);
}
