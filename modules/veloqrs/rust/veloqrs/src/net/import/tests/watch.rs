//! A watch's listing answered against the library, and its files imported.

use super::*;
use crate::net::import::watch::{self, Answer, ListedFile, Standing};

const DEVICE: &str = "3999000001";
const FOLDER: &str = "GARMIN/Activity";

/// The synthetic ride moved by `offset_secs`, named by its start on the wall
/// clock as the watch names it.
fn watch_ride(offset_secs: i64) -> (String, Vec<u8>) {
    let mut ride: Activity = outdoor_ride();
    ride.start_unix += offset_secs;
    let local = ride.start_unix + ride.utc_offset_secs;
    let name = chrono::DateTime::from_timestamp(local, 0)
        .unwrap()
        .naive_utc()
        .format("%Y-%m-%d-%H-%M-%S.fit")
        .to_string();
    (name, ride.to_fit())
}

fn listed(name: &str, bytes: &[u8]) -> ListedFile {
    ListedFile {
        folder: FOLDER.to_string(),
        name: name.to_string(),
        size: bytes.len() as u64,
        modified: Some(1_773_480_000),
    }
}

/// Copy `files` into a staging directory the way the watch module does, at
/// their folder and name, and scan it as an import from the watch.
fn scan_from_watch(install: u64, files: &[(&str, &[u8])]) -> (TempDir, Scanned) {
    let staged = TempDir::new().unwrap();
    let folder = staged.path().join(FOLDER);
    std::fs::create_dir_all(&folder).unwrap();
    for (name, bytes) in files {
        std::fs::write(folder.join(name), bytes).unwrap();
    }
    let listing: Vec<ListedFile> = files
        .iter()
        .map(|(name, bytes)| listed(name, bytes))
        .collect();
    let scanned = watch::scan(
        install,
        staged.path(),
        DEVICE,
        Some("Trail watch"),
        &listing,
        &mut |_| ControlFlow::Continue(()),
    )
    .expect("the scan reached the end");
    (staged, scanned)
}

fn answered(install: u64, listing: &[ListedFile]) -> Vec<(String, Standing, Option<String>)> {
    test_engine(install, |e| watch::answer(&e.db, DEVICE, listing))
        .unwrap()
        .unwrap()
        .into_iter()
        .map(
            |Answer {
                 file,
                 standing,
                 activity_id,
             }| (file.name, standing, activity_id),
        )
        .collect()
}

fn count(install: u64, sql: &str) -> i64 {
    test_engine(install, |e| {
        e.db.query_row(sql, [], |row| row.get(0)).unwrap()
    })
    .unwrap()
}

fn refusal(install: u64, run_id: i64) -> Option<String> {
    test_engine(install, |e| {
        e.db.query_row(
            "SELECT reason FROM import_entries WHERE run_id = ?1",
            [run_id],
            |row| row.get(0),
        )
        .unwrap()
    })
    .unwrap()
}

/// Scenario: a watch lists three rides. One was imported from this watch
/// before, one intervals.icu already holds at the same start, and one the
/// library has never seen. The athlete imports the second, the watch then
/// lists less, and two more files arrive: one copy that stopped at a message
/// boundary and one whole file whose checksum is wrong.
///
/// Expected behaviour: the listing answers held, probably held and new,
/// newest first. Importing the second adds the file as a holder of the synced
/// ride and no second activity, after which it is held. A shorter listing
/// removes nothing. The cut copy is refused from the watch and not marked on
/// it, though a folder import reads the same bytes. The bad checksum is set
/// aside as damaged on the watch.
#[test]
fn a_watch_listing_answers_held_probably_held_and_new_and_imports_without_a_duplicate() {
    let _serial = crate::test_globals::serial_global_state();
    let _dir = crate::test_globals::init_global_engine("import_watch.db");
    let install = crate::persistence::engine_install();

    let (earlier, earlier_bytes) = watch_ride(-86_400);
    let (_earlier_dir, first) = scan_from_watch(install, &[(&earlier, &earlier_bytes)]);
    assert_eq!(first.scan.counts.new, 1);
    assert_eq!(confirmed(install, first.scan.run_id).stored, 1);
    let earlier_row = keys(install).remove(0);

    store_page(install, &[("i501", 0, "Ride")]);
    let (synced, synced_bytes) = watch_ride(0);
    let (fresh, fresh_bytes) = watch_ride(86_400);
    let listing = vec![
        listed(&earlier, &earlier_bytes),
        listed(&synced, &synced_bytes),
        listed(&fresh, &fresh_bytes),
    ];

    assert_eq!(
        answered(install, &listing),
        vec![
            (fresh.clone(), Standing::New, None),
            (
                synced.clone(),
                Standing::ProbablyHeld,
                Some("i501".to_string())
            ),
            (earlier.clone(), Standing::Held, Some(earlier_row.clone())),
        ]
    );

    let activities = "SELECT COUNT(*) FROM activity_bodies";
    let rides_before = count(install, activities);
    let (_synced_dir, second) = scan_from_watch(install, &[(&synced, &synced_bytes)]);
    assert_eq!(second.scan.counts.enhances, 1, "{:?}", second.scan.counts);
    confirmed(install, second.scan.run_id);
    assert_eq!(
        count(install, activities),
        rides_before,
        "no second activity"
    );
    let digest = file_digest(&synced_bytes);
    let holders = test_engine(install, |e| {
        e.db.query_row(
            "SELECT COUNT(*) FROM ride_sources
             WHERE activity_id = 'i501' AND kind = ?1 AND upstream_ref = ?2",
            rusqlite::params![crate::persistence::SourceKind::Files, digest],
            |row| row.get::<_, i64>(0),
        )
        .unwrap()
    })
    .unwrap();
    assert_eq!(holders, 1, "the watch's file holds the synced ride");
    assert_eq!(
        answered(install, &listing[1..2]),
        vec![(synced.clone(), Standing::Held, Some("i501".to_string()))]
    );

    let remembered = "SELECT COUNT(*) FROM watch_files";
    let kept = count(install, remembered);
    assert_eq!(
        answered(install, &listing[2..]),
        vec![(fresh.clone(), Standing::New, None)]
    );
    assert_eq!(count(install, activities), rides_before);
    assert_eq!(
        count(install, remembered),
        kept,
        "a shorter listing removes nothing"
    );

    let (cut, whole) = watch_ride(2 * 86_400);
    let cut_bytes = whole[..whole.len() - 2].to_vec();
    let (_cut_dir, refused) = scan_from_watch(install, &[(&cut, &cut_bytes)]);
    assert_eq!(
        (refused.scan.counts.unreadable, refused.scan.counts.new),
        (1, 0)
    );
    assert_eq!(
        refusal(install, refused.scan.run_id).as_deref(),
        Some(watch::CUT)
    );
    let cut_listing = [listed(&cut, &cut_bytes)];
    assert_eq!(
        answered(install, &cut_listing)[0].1,
        Standing::New,
        "a cut copy does not mark the watch's file"
    );
    let folder = TempDir::new().unwrap();
    write(folder.path(), &cut, &cut_bytes);
    assert_eq!(
        scan_of(install, folder.path(), Origin::Picker)
            .scan
            .counts
            .new,
        1,
        "a folder import reads what it read before"
    );

    let (damaged, mut damaged_bytes) = watch_ride(3 * 86_400);
    let last = damaged_bytes.len() - 1;
    damaged_bytes[last] ^= 0xFF;
    let (_damaged_dir, set_aside) = scan_from_watch(install, &[(&damaged, &damaged_bytes)]);
    assert_eq!(set_aside.scan.counts.unreadable, 1);
    assert_eq!(
        refusal(install, set_aside.scan.run_id).as_deref(),
        Some(watch::DAMAGED)
    );
    assert_eq!(
        answered(install, &[listed(&damaged, &damaged_bytes)]),
        vec![(damaged, Standing::Damaged, None)]
    );
}
