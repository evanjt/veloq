//! Scenario: an athlete's library is sealed into one pack per calendar month and
//! a manifest listing them, run after run, and a run rewrites only the months
//! whose rides or bytes changed.
//!
//! Expected behaviour: a first run stages every month and the manifest, a run
//! on an unchanged library whose months were carried stages the manifest alone,
//! a month no destination took and no carrier owes is staged again, a new ride
//! restages its month alone, a key change restages every month and names the objects it
//! leaves behind, a month that empties is dropped from the manifest, every
//! staged pack reads back to the bytes `packed_entries` gives, and a stopped
//! run leaves the state as it was.

use std::path::Path;

use rusqlite::{Connection, params};

use super::super::tests::{Counter, cheap_sealing};
use super::*;
use crate::persistence::PersistentEngine;
use crate::persistence::originals::{keep_original, set_aside};
use crate::persistence::seal::activity::mark_activity_carried;
use crate::persistence::seal::layout::KEY_ID_LEN;
use crate::persistence::seal::pack::{
    EntryKind, Month, activity_name, manifest_name, pack_name, read_manifest, read_pack,
};
use crate::persistence::seal::ride_bytes::packed_entries;

/// 2023-11-14 08:20 on the athlete's wall clock.
const NOVEMBER_EARLY: i64 = 1_699_950_000;
/// 2023-11-14 11:06.
const NOVEMBER_LATE: i64 = 1_699_960_000;
/// 2023-12-05 12:00.
const DECEMBER: i64 = 1_701_777_600;

fn never() -> Option<String> {
    None
}

fn seed_ride(db: &Connection, key: &str, date: i64) {
    db.execute(
        "INSERT INTO activities
            (id, sport_type, min_lat, max_lat, min_lng, max_lng, start_date, name)
         VALUES (?1, 'Ride', 0, 0, 0, 0, ?2, 'Spin')",
        params![key, date],
    )
    .unwrap();
    db.execute(
        "INSERT INTO activity_bodies (activity_id, date, raw) VALUES (?1, ?2, '{\"type\":\"Ride\"}')",
        params![key, date],
    )
    .unwrap();
    db.execute(
        "INSERT INTO time_streams (activity_id, times, point_count) VALUES (?1, ?2, 3)",
        params![key, vec![1u8, 2, 3, date as u8]],
    )
    .unwrap();
}

fn seeded() -> PersistentEngine {
    let engine = PersistentEngine::in_memory().expect("in-memory engine");
    seed_ride(&engine.db, "a", NOVEMBER_EARLY);
    seed_ride(&engine.db, "b", NOVEMBER_LATE);
    seed_ride(&engine.db, "c", DECEMBER);
    engine
}

fn run(engine: &PersistentEngine, dir: &Path, sealing: &Sealing) -> PackRun {
    run_pack_backup(&engine.db, dir, sealing, &mut Counter(40), &never, &[]).expect("the run")
}

/// A run whose staged months every destination then took, as a carry that
/// completes marks them.
fn run_carried(engine: &PersistentEngine, dir: &Path, sealing: &Sealing) -> PackRun {
    let staged = run(engine, dir, sealing);
    engine
        .db
        .execute("UPDATE pack_state SET carried = 1", [])
        .unwrap();
    staged
}

fn names(run: &PackRun) -> Vec<&str> {
    run.staged
        .iter()
        .map(|object| object.name.as_str())
        .collect()
}

fn month(text: &str) -> Month {
    text.parse().unwrap()
}

#[test]
fn a_first_run_stages_each_month_and_a_manifest_naming_the_rides() {
    let engine = seeded();
    let dir = tempfile::tempdir().unwrap();
    let sealing = cheap_sealing(b"1234");

    let first = run(&engine, dir.path(), &sealing);

    let november = pack_name(&sealing.key_id, month("2023-11"));
    let december = pack_name(&sealing.key_id, month("2023-12"));
    let manifest = manifest_name(&sealing.key_id);
    assert_eq!(
        names(&first),
        [november.as_str(), december.as_str(), manifest.as_str()]
    );
    assert_eq!((first.months, first.rides), (2, 3));
    let on_disk: u64 = first
        .staged
        .iter()
        .map(|object| {
            std::fs::metadata(dir.path().join(&object.name))
                .unwrap()
                .len()
        })
        .sum();
    assert_eq!(first.bytes, on_disk as f64);

    let listing = read_manifest(
        &std::fs::read(dir.path().join(&manifest)).unwrap(),
        &sealing.dek,
    )
    .unwrap();
    let listed: Vec<(String, Vec<String>)> = listing
        .packs
        .iter()
        .map(|pack| (pack.month.to_string(), pack.keys.clone()))
        .collect();
    assert_eq!(
        listed,
        [
            (
                "2023-11".to_string(),
                vec!["a".to_string(), "b".to_string()]
            ),
            ("2023-12".to_string(), vec!["c".to_string()]),
        ]
    );
    for pack in &listing.packs {
        let bytes = std::fs::read(dir.path().join(&pack.name)).unwrap();
        pack.verify_pack(
            &read_pack(&bytes, &sealing.dek).unwrap(),
            bytes.len() as u64,
        )
        .expect("the manifest describes the pack");
    }
}

#[test]
fn every_staged_ride_reads_back_to_the_bytes_the_library_packs() {
    let engine = seeded();
    let fit = crate::fit::recorded_ride_fit();
    keep_original(
        &engine.db,
        "b",
        crate::persistence::SourceKind::Files,
        "fit",
        &fit,
        10,
    )
    .unwrap();
    let dir = tempfile::tempdir().unwrap();
    let sealing = cheap_sealing(b"1234");
    run(&engine, dir.path(), &sealing);

    for (month_text, keys) in [("2023-11", vec!["a", "b"]), ("2023-12", vec!["c"])] {
        let name = pack_name(&sealing.key_id, month(month_text));
        let pack = read_pack(&std::fs::read(dir.path().join(name)).unwrap(), &sealing.dek).unwrap();
        assert_eq!(
            pack.rides
                .iter()
                .map(|r| r.key.as_str())
                .collect::<Vec<_>>(),
            keys
        );
        for ride in &pack.rides {
            let packed = packed_entries(&engine.db, &ride.key).unwrap();
            let staged: Vec<(EntryKind, Vec<u8>)> = ride
                .entries
                .iter()
                .map(|entry| (entry.kind, entry.bytes.clone()))
                .collect();
            assert_eq!(staged, packed, "ride {}", ride.key);
        }
    }
    let pack = read_pack(
        &std::fs::read(
            dir.path()
                .join(pack_name(&sealing.key_id, month("2023-11"))),
        )
        .unwrap(),
        &sealing.dek,
    )
    .unwrap();
    let kept = pack.rides.iter().find(|ride| ride.key == "b").unwrap();
    assert_eq!(kept.source, "files");
    let original = kept
        .entries
        .iter()
        .find(|e| e.kind == EntryKind::OriginalFit)
        .unwrap();
    assert_eq!(original.bytes, fit);
}

#[test]
fn a_run_on_an_unchanged_library_stages_the_manifest_alone() {
    let engine = seeded();
    let dir = tempfile::tempdir().unwrap();
    let sealing = cheap_sealing(b"1234");
    run_carried(&engine, dir.path(), &sealing);

    let second = run(&engine, dir.path(), &sealing);

    assert_eq!(names(&second), [manifest_name(&sealing.key_id)]);
    assert!(second.removed.is_empty());
    assert_eq!((second.months, second.rides), (2, 3));
}

#[test]
fn a_new_ride_restages_its_month_and_the_manifest_only() {
    let engine = seeded();
    let dir = tempfile::tempdir().unwrap();
    let sealing = cheap_sealing(b"1234");
    run_carried(&engine, dir.path(), &sealing);

    seed_ride(&engine.db, "d", NOVEMBER_LATE + 60);
    let next = run(&engine, dir.path(), &sealing);

    assert_eq!(
        names(&next),
        [
            pack_name(&sealing.key_id, month("2023-11")).as_str(),
            manifest_name(&sealing.key_id).as_str()
        ]
    );
    let listing = read_manifest(
        &std::fs::read(dir.path().join(manifest_name(&sealing.key_id))).unwrap(),
        &sealing.dek,
    )
    .unwrap();
    assert_eq!(listing.packs[0].keys, ["a", "b", "d"]);
    assert_eq!(listing.packs[1].keys, ["c"]);
}

#[test]
fn a_changed_byte_of_a_ride_restages_its_month() {
    let engine = seeded();
    let dir = tempfile::tempdir().unwrap();
    let sealing = cheap_sealing(b"1234");
    run_carried(&engine, dir.path(), &sealing);

    engine
        .db
        .execute(
            "UPDATE time_streams SET times = x'090909' WHERE activity_id = 'c'",
            [],
        )
        .unwrap();
    let next = run(&engine, dir.path(), &sealing);

    assert_eq!(
        names(&next),
        [
            pack_name(&sealing.key_id, month("2023-12")).as_str(),
            manifest_name(&sealing.key_id).as_str()
        ]
    );
}

fn gathered_by(work: impl FnOnce()) -> usize {
    let before = GATHERED.with(std::cell::Cell::get);
    work();
    GATHERED.with(std::cell::Cell::get) - before
}

/// Seals the seeded library, then applies `change` and runs again, answering
/// the months the second run gathered.
fn months_gathered_after(change: impl FnOnce(&Connection)) -> usize {
    let engine = seeded();
    let dir = tempfile::tempdir().unwrap();
    let sealing = cheap_sealing(b"1234");
    run_carried(&engine, dir.path(), &sealing);
    change(&engine.db);
    gathered_by(|| {
        run(&engine, dir.path(), &sealing);
    })
}

#[test]
fn a_run_on_an_unchanged_library_gathers_no_month() {
    assert_eq!(months_gathered_after(|_| {}), 0);
}

#[test]
fn a_new_ride_gathers_its_month_alone() {
    assert_eq!(
        months_gathered_after(|db| seed_ride(db, "d", NOVEMBER_LATE + 60)),
        1
    );
}

#[test]
fn a_changed_stream_gathers_its_month_even_at_the_same_length() {
    let gathered = months_gathered_after(|db| {
        db.execute(
            "UPDATE time_streams SET times = x'090909ff' WHERE activity_id = 'c'",
            [],
        )
        .unwrap();
    });
    assert_eq!(gathered, 1);
}

#[test]
fn a_changed_part_stamp_gathers_its_month() {
    let gathered = months_gathered_after(|db| {
        db.execute(
            "INSERT INTO ride_parts (activity_id, part, origin, stamped_at)
             VALUES ('a', 'server_figures', 'intervals', 5)",
            [],
        )
        .unwrap();
    });
    assert_eq!(gathered, 1);
}

#[test]
fn a_new_kept_original_gathers_its_month() {
    let gathered = months_gathered_after(|db| {
        let fit = crate::fit::recorded_ride_fit();
        keep_original(
            db,
            "c",
            crate::persistence::SourceKind::Files,
            "fit",
            &fit,
            10,
        )
        .unwrap();
    });
    assert_eq!(gathered, 1);
}

#[test]
fn a_file_set_aside_beside_a_kept_original_gathers_its_month() {
    let engine = seeded();
    let dir = tempfile::tempdir().unwrap();
    let sealing = cheap_sealing(b"1234");
    keep_original(
        &engine.db,
        "c",
        crate::persistence::SourceKind::Files,
        "fit",
        &crate::fit::recorded_ride_fit(),
        10,
    )
    .unwrap();
    run_carried(&engine, dir.path(), &sealing);
    set_aside(
        &engine.db,
        "c",
        crate::persistence::SourceKind::Phone,
        "fit",
        &crate::fit::pool_swim_fit(),
        11,
    )
    .unwrap();
    let gathered = gathered_by(|| {
        run(&engine, dir.path(), &sealing);
    });
    assert_eq!(gathered, 1);
}

#[test]
fn a_census_row_the_pack_carries_that_moves_gathers_its_month() {
    let engine = seeded();
    let dir = tempfile::tempdir().unwrap();
    let sealing = cheap_sealing(b"1234");
    engine
        .db
        .execute(
            "INSERT INTO activity_census (athlete_id, intervals_id, start_date_local, icu_sync_date)
             VALUES ('ath', 'c', '2023-12-05T12:00:00', '2023-12-05T13:00:00')",
            [],
        )
        .unwrap();
    run_carried(&engine, dir.path(), &sealing);
    engine
        .db
        .execute(
            "UPDATE activity_census SET has_series = 1 WHERE intervals_id = 'c'",
            [],
        )
        .unwrap();
    let gathered = gathered_by(|| {
        run(&engine, dir.path(), &sealing);
    });
    assert_eq!(gathered, 1);
}

#[test]
fn a_stamp_moved_under_the_same_bytes_reads_its_month_and_sends_it_not_again() {
    let engine = seeded();
    let dir = tempfile::tempdir().unwrap();
    let sealing = cheap_sealing(b"1234");
    run_carried(&engine, dir.path(), &sealing);
    engine
        .db
        .execute("UPDATE pack_state SET stamp = x'00'", [])
        .unwrap();

    let mut second = None;
    let gathered = gathered_by(|| second = Some(run(&engine, dir.path(), &sealing)));
    let second = second.unwrap();

    assert_eq!(gathered, 2);
    assert_eq!(names(&second), [manifest_name(&sealing.key_id)]);
}

#[test]
fn a_removed_ride_gathers_its_month() {
    let gathered = months_gathered_after(|db| {
        db.execute("DELETE FROM activity_bodies WHERE activity_id = 'b'", [])
            .unwrap();
    });
    assert_eq!(gathered, 1);
}

#[test]
fn a_new_key_gathers_every_month() {
    let engine = seeded();
    let dir = tempfile::tempdir().unwrap();
    run(&engine, dir.path(), &cheap_sealing(b"1234"));
    let mut other = cheap_sealing(b"1234");
    other.key_id = [9; KEY_ID_LEN];
    let gathered = gathered_by(|| {
        run(&engine, dir.path(), &other);
    });
    assert_eq!(gathered, 2);
}

#[test]
fn a_stamp_made_under_another_pack_format_differs() {
    let engine = seeded();
    let listed = list_months(&engine.db, None, None, &RideNarrowing::default()).unwrap();
    let rides = &listed[&month("2023-11")];
    let now = month_stamp(&engine.db, rides, PACK_FORMAT_VERSION, ROWS_FORMAT_VERSION).unwrap();
    let again = month_stamp(&engine.db, rides, PACK_FORMAT_VERSION, ROWS_FORMAT_VERSION).unwrap();
    let packed = month_stamp(
        &engine.db,
        rides,
        PACK_FORMAT_VERSION + 1,
        ROWS_FORMAT_VERSION,
    )
    .unwrap();
    let rows = month_stamp(
        &engine.db,
        rides,
        PACK_FORMAT_VERSION,
        ROWS_FORMAT_VERSION + 1,
    )
    .unwrap();
    assert_eq!(now, again);
    assert_ne!(now, packed);
    assert_ne!(now, rows);
}

#[test]
fn a_month_holding_a_part_owed_a_repair_is_left_as_its_pack_holds_it() {
    let engine = seeded();
    let dir = tempfile::tempdir().unwrap();
    let sealing = cheap_sealing(b"1234");
    run_carried(&engine, dir.path(), &sealing);
    let before = read_state(&engine.db).unwrap();

    engine
        .db
        .execute(
            "UPDATE time_streams SET times = x'090909' WHERE activity_id = 'c'",
            [],
        )
        .unwrap();
    engine
        .db
        .execute(
            "INSERT INTO stored_part_repairs (activity_id, part, noted_at) VALUES ('c', 'track', 1)",
            [],
        )
        .unwrap();
    let held = run(&engine, dir.path(), &sealing);

    assert_eq!(names(&held), [manifest_name(&sealing.key_id)]);
    assert_eq!((held.months, held.rides), (2, 3));
    let after = read_state(&engine.db).unwrap();
    let december = month("2023-12");
    assert_eq!(after[&december].digest, before[&december].digest);

    engine
        .db
        .execute("DELETE FROM stored_part_repairs", [])
        .unwrap();
    let sealed = run(&engine, dir.path(), &sealing);
    assert_eq!(
        names(&sealed),
        [
            pack_name(&sealing.key_id, december).as_str(),
            manifest_name(&sealing.key_id).as_str()
        ]
    );
}

/// Scenario: a folder holds a whole pack for December, a ride of the month then
/// owes a repair, and a server is declared that holds nothing.
///
/// Expected behaviour: December is not staged for the server, since sealing it
/// would send the server the damaged stored part. Once the repair is cleared the
/// server is sent the month.
#[test]
fn a_month_owing_a_repair_is_not_staged_for_a_destination_that_lacks_it() {
    let engine = seeded();
    let dir = tempfile::tempdir().unwrap();
    let sealing = cheap_sealing(b"1234");
    stamp_targets(&engine, "folder-a", "https://dav.example");
    declare_object_carriers(&engine, &["folder"]);
    run(&engine, dir.path(), &sealing);
    for text in ["2023-11", "2023-12"] {
        carry_to(&engine, &sealing, text, &["folder"]);
    }
    engine
        .db
        .execute(
            "UPDATE time_streams SET times = x'090909' WHERE activity_id = 'c'",
            [],
        )
        .unwrap();
    engine
        .db
        .execute(
            "INSERT INTO stored_part_repairs (activity_id, part, noted_at) VALUES ('c', 'track', 1)",
            [],
        )
        .unwrap();

    declare_object_carriers(&engine, &["folder", "webdav"]);
    let held = run(&engine, dir.path(), &sealing);
    let december = pack_name(&sealing.key_id, month("2023-12"));
    assert!(
        !names(&held).contains(&december.as_str()),
        "{:?}",
        names(&held)
    );

    engine
        .db
        .execute("DELETE FROM stored_part_repairs", [])
        .unwrap();
    let sealed = run(&engine, dir.path(), &sealing);
    assert!(names(&sealed).contains(&december.as_str()));
}

#[test]
fn a_month_whose_ride_owes_a_repair_with_no_pack_yet_is_sealed() {
    let engine = seeded();
    let dir = tempfile::tempdir().unwrap();
    let sealing = cheap_sealing(b"1234");
    engine
        .db
        .execute(
            "INSERT INTO stored_part_repairs (activity_id, part, noted_at) VALUES ('c', 'track', 1)",
            [],
        )
        .unwrap();

    let first = run(&engine, dir.path(), &sealing);

    assert_eq!(first.staged.len(), 3);
}

#[test]
fn a_new_data_key_restages_every_month_and_names_what_it_leaves_behind() {
    let engine = seeded();
    let dir = tempfile::tempdir().unwrap();
    let sealing = cheap_sealing(b"1234");
    run(&engine, dir.path(), &sealing);

    let mut other = cheap_sealing(b"1234");
    other.key_id = [9; KEY_ID_LEN];
    let next = run(&engine, dir.path(), &other);

    assert_eq!(next.staged.len(), 3);
    assert_eq!(
        next.removed,
        [
            pack_name(&sealing.key_id, month("2023-11")),
            pack_name(&sealing.key_id, month("2023-12")),
        ]
    );
}

fn library_id(engine: &PersistentEngine) -> String {
    engine
        .get_setting(crate::persistence::settings::settings_keys::LIBRARY_ID)
        .unwrap()
        .expect("every open library carries an id")
}

/// Scenario: a keychain entry outlives the library it sealed, and a fresh
/// library holding one of the month's two rides runs under the key the entry
/// makes for a library it did not seal: a new data key and key id under the
/// same recovery key.
///
/// Expected behaviour: the fresh library is another library, and its run
/// neither stages nor removes any object of the first set, so the fuller pack
/// and manifest stay as they were.
#[test]
fn a_fresh_library_under_its_own_key_leaves_the_fuller_set_untouched() {
    let sealed_library = PersistentEngine::in_memory().expect("in-memory engine");
    seed_ride(&sealed_library.db, "a", NOVEMBER_EARLY);
    seed_ride(&sealed_library.db, "b", NOVEMBER_LATE);
    let recovery = crate::persistence::seal::make_recovery_key(&mut Counter(1)).unwrap();
    let make_key = |seed: u8| {
        crate::persistence::seal::make_backup_key_with(
            super::super::tests::cheap_kdf(),
            &recovery,
            None,
            &mut Counter(seed),
        )
        .unwrap()
    };
    let dir = tempfile::tempdir().unwrap();
    let first_key = make_key(10);
    let first = run(&sealed_library, dir.path(), &first_key);
    let first_names: Vec<String> = names(&first).into_iter().map(str::to_string).collect();
    assert_eq!(
        first_names,
        [
            pack_name(&first_key.key_id, month("2023-11")),
            manifest_name(&first_key.key_id),
        ]
    );
    let held: Vec<Vec<u8>> = first_names
        .iter()
        .map(|name| std::fs::read(dir.path().join(name)).unwrap())
        .collect();

    let rebuilt = PersistentEngine::in_memory().expect("in-memory engine");
    seed_ride(&rebuilt.db, "a", NOVEMBER_EARLY);
    assert_ne!(library_id(&rebuilt), library_id(&sealed_library));
    let own_key = make_key(90);
    assert_ne!(own_key.key_id, first_key.key_id);
    let second = run(&rebuilt, dir.path(), &own_key);

    for name in &first_names {
        assert!(
            !names(&second).contains(&name.as_str()),
            "{name} staged again"
        );
        assert!(!second.removed.contains(name), "{name} named removed");
    }
    let after: Vec<Vec<u8>> = first_names
        .iter()
        .map(|name| std::fs::read(dir.path().join(name)).unwrap())
        .collect();
    assert_eq!(after, held);
    assert_eq!((second.months, second.rides), (1, 1));
}

/// The rides the manifest a run staged in `dir` lists, as a carrier holding it
/// hands them to the next run.
fn listed_by_manifest(dir: &Path, sealing: &Sealing) -> Vec<String> {
    let bytes = std::fs::read(dir.join(manifest_name(&sealing.key_id))).unwrap();
    crate::persistence::seal::pack_restore::read_manifest_rides(&bytes, &sealing.dek).unwrap()
}

/// Scenario: a library sealed November with two rides and December with a
/// third, and a carrier holds that set. A fresh library holding only the first
/// ride, with nothing saying the other two were deleted, runs under the same
/// key, as a rebuilt library that kept its key does.
///
/// Expected behaviour: the run is refused before anything is staged, so no
/// thinner November pack replaces the carrier's and no manifest leaves
/// December out, and no state is saved, so the next run is judged the same.
#[test]
fn a_library_new_to_the_key_refuses_to_replace_rides_it_does_not_hold() {
    let sealed_library = seeded();
    let sealing = cheap_sealing(b"1234");
    let carried = tempfile::tempdir().unwrap();
    run(&sealed_library, carried.path(), &sealing);
    let listed = listed_by_manifest(carried.path(), &sealing);
    assert_eq!(listed, ["a", "b", "c"]);

    let rebuilt = PersistentEngine::in_memory().expect("in-memory engine");
    seed_ride(&rebuilt.db, "a", NOVEMBER_EARLY);
    let dir = tempfile::tempdir().unwrap();
    let outcome = run_pack_backup(
        &rebuilt.db,
        dir.path(),
        &sealing,
        &mut Counter(40),
        &never,
        &listed,
    );

    let refusal = outcome.expect_err("a run leaving out rides the carrier holds");
    assert!(refusal.contains('2'), "{refusal}");
    assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 0);
    assert!(read_state(&rebuilt.db).unwrap().is_empty());
}

/// Scenario: the same refused run, after the athlete let the rides the
/// carrier holds go, which is recorded under the key the run seals with.
///
/// Expected behaviour: the run seals what the library holds, and a release
/// recorded under another key leaves the refusal in place.
#[test]
fn rides_the_athlete_let_go_are_counted_deleted_under_that_key_only() {
    let sealed_library = seeded();
    let sealing = cheap_sealing(b"1234");
    let carried = tempfile::tempdir().unwrap();
    run(&sealed_library, carried.path(), &sealing);
    let listed = listed_by_manifest(carried.path(), &sealing);

    let rebuilt = PersistentEngine::in_memory().expect("in-memory engine");
    seed_ride(&rebuilt.db, "a", NOVEMBER_EARLY);
    let attempt = |engine: &PersistentEngine| {
        let dir = tempfile::tempdir().unwrap();
        run_pack_backup(
            &engine.db,
            dir.path(),
            &sealing,
            &mut Counter(40),
            &never,
            &listed,
        )
    };

    let release = |key_id: &str| {
        rebuilt
            .db
            .execute(
                "INSERT INTO settings (key, value) VALUES (?1, ?2)
                 ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                params![RIDES_RELEASED_SETTING, key_id],
            )
            .unwrap();
    };
    release("00ff");
    assert!(attempt(&rebuilt).is_err());

    release(
        &sealing
            .key_id
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect::<String>(),
    );
    let staged = attempt(&rebuilt).expect("the run once the rides are let go");
    assert_eq!((staged.months, staged.rides), (1, 1));
}

/// Scenario: a fresh library under the carrier's key holds every ride the
/// carrier's manifest lists, as one restored from those packs does.
///
/// Expected behaviour: nothing is left out, so the run seals every month.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_library_new_to_the_key_holding_every_listed_ride_runs() {
    let sealed_library = seeded();
    let sealing = cheap_sealing(b"1234");
    let carried = tempfile::tempdir().unwrap();
    run(&sealed_library, carried.path(), &sealing);
    let listed = listed_by_manifest(carried.path(), &sealing);

    let restored = seeded();
    seed_ride(&restored.db, "d", DECEMBER + 60);
    let dir = tempfile::tempdir().unwrap();
    let staged = run_pack_backup(
        &restored.db,
        dir.path(),
        &sealing,
        &mut Counter(40),
        &never,
        &listed,
    )
    .expect("the run");

    assert_eq!((staged.months, staged.rides), (2, 4));
}

/// Scenario: a library that sealed under the key deletes a ride, and the
/// carrier still lists it, as it does until the next manifest is carried.
///
/// Expected behaviour: the library's own state records that it sealed the
/// ride, so the ride is known deleted, and the run drops it.
#[test]
fn a_ride_deleted_after_its_library_sealed_it_is_dropped_from_the_set() {
    let engine = seeded();
    let sealing = cheap_sealing(b"1234");
    let dir = tempfile::tempdir().unwrap();
    run_carried(&engine, dir.path(), &sealing);
    let listed = listed_by_manifest(dir.path(), &sealing);
    engine
        .db
        .execute_batch(
            "DELETE FROM activity_bodies WHERE activity_id = 'b';
             DELETE FROM activities WHERE id = 'b';",
        )
        .unwrap();

    let second = run_pack_backup(
        &engine.db,
        dir.path(),
        &sealing,
        &mut Counter(40),
        &never,
        &listed,
    )
    .expect("the run");

    assert_eq!((second.months, second.rides), (2, 2));
    assert_eq!(
        listed_by_manifest(dir.path(), &sealing),
        ["a".to_string(), "c".to_string()]
    );
}

#[test]
fn a_month_that_empties_leaves_the_manifest_and_is_named_removed() {
    let engine = seeded();
    let dir = tempfile::tempdir().unwrap();
    let sealing = cheap_sealing(b"1234");
    run_carried(&engine, dir.path(), &sealing);

    engine
        .db
        .execute("DELETE FROM activity_bodies WHERE activity_id = 'c'", [])
        .unwrap();
    let next = run(&engine, dir.path(), &sealing);

    assert_eq!(names(&next), [manifest_name(&sealing.key_id)]);
    assert_eq!(next.removed, [pack_name(&sealing.key_id, month("2023-12"))]);
    let listing = read_manifest(
        &std::fs::read(dir.path().join(manifest_name(&sealing.key_id))).unwrap(),
        &sealing.dek,
    )
    .unwrap();
    assert_eq!(listing.packs.len(), 1);
    let rows: i64 = engine
        .db
        .query_row("SELECT COUNT(*) FROM pack_state", [], |row| row.get(0))
        .unwrap();
    assert_eq!(rows, 1);
}

#[test]
fn an_empty_library_stages_an_empty_manifest() {
    let engine = PersistentEngine::in_memory().unwrap();
    let dir = tempfile::tempdir().unwrap();
    let sealing = cheap_sealing(b"1234");

    let first = run(&engine, dir.path(), &sealing);

    assert_eq!(names(&first), [manifest_name(&sealing.key_id)]);
    assert_eq!((first.months, first.rides), (0, 0));
}

#[test]
fn a_stopped_run_stages_no_manifest_and_leaves_the_state_as_it_was() {
    let engine = seeded();
    let dir = tempfile::tempdir().unwrap();
    let sealing = cheap_sealing(b"1234");
    let stopped = || Some("stopped".to_string());

    let outcome = run_pack_backup(
        &engine.db,
        dir.path(),
        &sealing,
        &mut Counter(40),
        &stopped,
        &[],
    );

    assert_eq!(outcome.unwrap_err(), "stopped");
    assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 0);
    let rows: i64 = engine
        .db
        .query_row("SELECT COUNT(*) FROM pack_state", [], |row| row.get(0))
        .unwrap();
    assert_eq!(rows, 0);

    let first = run(&engine, dir.path(), &sealing);
    assert_eq!(first.staged.len(), 3);
}

#[test]
fn a_ride_belongs_to_the_month_its_wall_clock_start_falls_in() {
    assert_eq!(month_of(1_701_388_799).unwrap().to_string(), "2023-11");
    assert_eq!(month_of(1_701_388_800).unwrap().to_string(), "2023-12");
    assert_eq!(month_of(0).unwrap().to_string(), "1970-01");
}

#[test]
fn the_state_row_of_a_month_carries_its_ride_count_and_object_length() {
    let engine = seeded();
    let dir = tempfile::tempdir().unwrap();
    let sealing = cheap_sealing(b"1234");
    run(&engine, dir.path(), &sealing);

    let (rides, bytes): (i64, i64) = engine
        .db
        .query_row(
            "SELECT rides, object_bytes FROM pack_state WHERE month = '2023-11'",
            [],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .unwrap();
    let object = dir
        .path()
        .join(pack_name(&sealing.key_id, month("2023-11")));
    assert_eq!(
        (rides, bytes as u64),
        (2, std::fs::metadata(object).unwrap().len())
    );
}

fn mark_carried(engine: &PersistentEngine, month: &str) {
    engine
        .db
        .execute(
            "UPDATE pack_state SET carried = 1 WHERE month = ?1",
            params![month],
        )
        .unwrap();
}

fn carried_months(engine: &PersistentEngine) -> Vec<String> {
    let mut statement = engine
        .db
        .prepare("SELECT month FROM pack_state WHERE carried = 1 ORDER BY month")
        .unwrap();
    statement
        .query_map([], |row| row.get(0))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap()
}

/// Scenario: a run on an unchanged library, and one after a ride joins a month,
/// follow a run whose November pack the destination took.
///
/// Expected behaviour: a month the run left alone stays carried, and a month it
/// sealed again is owed to the destination until it is carried again.
#[test]
fn a_carried_month_stays_carried_until_a_run_seals_it_again() {
    let engine = seeded();
    let dir = tempfile::tempdir().unwrap();
    let sealing = cheap_sealing(b"1234");
    run(&engine, dir.path(), &sealing);
    mark_carried(&engine, "2023-11");
    mark_carried(&engine, "2023-12");

    run(&engine, dir.path(), &sealing);
    assert_eq!(carried_months(&engine), ["2023-11", "2023-12"]);

    seed_ride(&engine.db, "d", NOVEMBER_EARLY + 60);
    run(&engine, dir.path(), &sealing);
    assert_eq!(carried_months(&engine), ["2023-12"]);
}

/// Owes `names` to `carrier`, as the carry writes it before its first upload.
fn owe(engine: &PersistentEngine, carrier: &str, names: &[String]) {
    let owed = serde_json::json!({ carrier: { "packs": names, "manifest": null } });
    crate::persistence::settings::set_settings_on(
        &engine.db,
        &[(OWED_OBJECTS_KEY.to_string(), owed.to_string())],
    )
    .unwrap();
}

/// Scenario: a run stages November and December, December is carried, and the
/// app is ended at some point of carrying November: before any destination
/// took it or any carrier was told it owes it, after one destination took it
/// and another missed it, or once a carrier owes it.
///
/// Expected behaviour: the next run stages November again, and names it, when
/// a destination the run reached lacks it and no carrier owes it. A month every
/// reached destination took, or one a carrier owes, is left as it was.
#[test]
fn a_month_no_destination_holds_and_no_carrier_owes_is_staged_again() {
    // (took, missed, owed to the server, staged again)
    let cases: [(&[&str], &[&str], bool, bool); 6] = [
        (&[], &[], false, true),
        (&["folder"], &["webdav"], false, true),
        (&["folder"], &[], false, false),
        (&[], &[], true, false),
        (&["folder"], &["webdav"], true, false),
        (&["folder", "webdav"], &[], false, false),
    ];
    for (took, missed, owed, staged_again) in cases {
        let engine = seeded();
        let dir = tempfile::tempdir().unwrap();
        let sealing = cheap_sealing(b"1234");
        run(&engine, dir.path(), &sealing);
        carry_to(&engine, &sealing, "2023-12", &["folder", "webdav"]);
        let november = pack_name(&sealing.key_id, month("2023-11"));
        let strings = |ids: &[&str]| ids.iter().map(ToString::to_string).collect::<Vec<_>>();
        if !took.is_empty() {
            mark_pack_carried(&engine.db, &november, &strings(took), &strings(missed)).unwrap();
        }
        if owed {
            owe(&engine, "webdav", std::slice::from_ref(&november));
        }

        let next = run(&engine, dir.path(), &sealing);

        let manifest = manifest_name(&sealing.key_id);
        let expected: Vec<&str> = if staged_again {
            vec![november.as_str(), manifest.as_str()]
        } else {
            vec![manifest.as_str()]
        };
        assert_eq!(
            names(&next),
            expected,
            "took {took:?}, missed {missed:?}, owed {owed}"
        );
        assert_eq!((next.months, next.rides), (2, 3));
    }
}

/// A library whose activity object holds one curve and no ride.
fn with_activity_rows() -> PersistentEngine {
    let engine = PersistentEngine::in_memory().expect("in-memory engine");
    engine
        .db
        .execute(
            "INSERT INTO curve_bodies (kind, sport, days, gap, raw, updated_at)
             VALUES ('power', 'Ride', 42, 0, '{}', 1700000456.75)",
            [],
        )
        .unwrap();
    engine
}

/// Scenario: a run stages the activity object and the app is ended before any
/// destination took it, after one took it, or once a carrier owes it.
///
/// Expected behaviour: the next run stages the object again only when no
/// destination took it and no carrier owes it.
#[test]
fn an_activity_object_no_destination_took_and_no_carrier_owes_is_staged_again() {
    // (taken, owed, staged again)
    for (taken, owed, staged_again) in [
        (false, false, true),
        (true, false, false),
        (false, true, false),
    ] {
        let engine = with_activity_rows();
        let dir = tempfile::tempdir().unwrap();
        let sealing = cheap_sealing(b"1234");
        let first = run(&engine, dir.path(), &sealing);
        let activity = activity_name(&sealing.key_id);
        assert!(names(&first).contains(&activity.as_str()));
        if taken {
            mark_activity_carried(&engine.db, &activity, &["folder".to_string()], &[]).unwrap();
        }
        if owed {
            owe(&engine, "webdav", std::slice::from_ref(&activity));
        }

        let next = run(&engine, dir.path(), &sealing);

        assert_eq!(
            names(&next).contains(&activity.as_str()),
            staged_again,
            "taken {taken}, owed {owed}"
        );
    }
}

/// Scenario: a library of three rides in two months, a record stamp, two
/// destination stamps and one month carried.
///
/// Expected behaviour: the backup screen read gives the stamp, both
/// destinations, the library's rides, the carried month's rides and the month
/// still owed; with no pack run it is not sealed and every month is owed.
#[test]
fn the_backup_screen_read_gives_the_status_line() {
    use crate::persistence::settings::set_settings_on;
    let engine = seeded();
    let before = crate::persistence::screens::backup_screen_data(&engine.db).unwrap();
    assert_eq!(
        (
            before.sealed,
            before.rides_total,
            before.rides_backed_up,
            before.months_pending
        ),
        (false, 3, 0, 2)
    );
    assert_eq!(before.last_backup_at, None);
    assert!(before.destinations.is_empty());

    set_settings_on(
        &engine.db,
        &[
            ("__last_auto_backup".to_string(), "1700000000000".to_string()),
            (
                "__last_backup_by_destination".to_string(),
                r#"{"folder":{"at":1699999000000,"to":"x"},"webdav":{"at":1700000000000,"to":"y"}}"#
                    .to_string(),
            ),
        ],
    )
    .unwrap();
    let dir = tempfile::tempdir().unwrap();
    run(&engine, dir.path(), &cheap_sealing(b"1234"));
    mark_carried(&engine, "2023-11");

    let screen = crate::persistence::screens::backup_screen_data(&engine.db).unwrap();
    assert_eq!(screen.last_backup_at, Some(1_700_000_000_000.0));
    let destinations: Vec<(String, f64)> = screen
        .destinations
        .iter()
        .map(|d| (d.id.clone(), d.last_at))
        .collect();
    assert_eq!(
        destinations,
        [
            ("folder".to_string(), 1_699_999_000_000.0),
            ("webdav".to_string(), 1_700_000_000_000.0)
        ]
    );
    assert_eq!(
        (
            screen.sealed,
            screen.rides_total,
            screen.rides_backed_up,
            screen.months_pending
        ),
        (true, 3, 2, 1)
    );
}

/// Scenario: a sealed record run stamps the backup with no pack run behind it,
/// which is what an athlete with activity data off gets. An upgrade leaves a
/// stamp with no mark, from a plain run.
///
/// Expected behaviour: the screen says the last record was sealed from the
/// mark the stamp wrote, though no pack is sealed. A stamp with no mark is not
/// sealed.
#[test]
fn a_sealed_record_run_with_no_packs_reads_as_sealed() {
    use crate::persistence::settings::set_settings_on;
    let engine = seeded();
    set_settings_on(
        &engine.db,
        &[(
            "__last_auto_backup".to_string(),
            "1700000000000".to_string(),
        )],
    )
    .unwrap();
    let plain = crate::persistence::screens::backup_screen_data(&engine.db).unwrap();
    assert!(!plain.record_sealed);

    set_settings_on(
        &engine.db,
        &[("__last_auto_backup_sealed".to_string(), "1".to_string())],
    )
    .unwrap();
    let sealed = crate::persistence::screens::backup_screen_data(&engine.db).unwrap();
    assert_eq!((sealed.record_sealed, sealed.sealed), (true, false));
}

fn behind_flags(engine: &PersistentEngine, stamps: &str) -> Vec<(String, bool)> {
    crate::persistence::settings::set_settings_on(
        &engine.db,
        &[(
            "__last_backup_by_destination".to_string(),
            stamps.to_string(),
        )],
    )
    .unwrap();
    crate::persistence::screens::backup_screen_data(&engine.db)
        .unwrap()
        .destinations
        .iter()
        .map(|d| (d.id.clone(), d.behind))
        .collect()
}

/// Scenario: the folder took today's backup and the server took its last one
/// sixty days earlier.
///
/// Expected behaviour: the engine marks the server behind and the folder not,
/// and a destination one night older than the newest is not marked.
#[test]
fn a_destination_far_older_than_the_newest_copy_is_marked_behind() {
    const DAY_MS: i64 = 86_400_000;
    let engine = seeded();
    let today = 1_700_000_000_000_i64;

    let stale = format!(
        r#"{{"folder":{{"at":{today},"to":"x"}},"webdav":{{"at":{},"to":"y"}}}}"#,
        today - 60 * DAY_MS
    );
    assert_eq!(
        behind_flags(&engine, &stale),
        [("folder".to_string(), false), ("webdav".to_string(), true)]
    );

    let overnight = format!(
        r#"{{"folder":{{"at":{today},"to":"x"}},"webdav":{{"at":{},"to":"y"}}}}"#,
        today - DAY_MS
    );
    assert_eq!(
        behind_flags(&engine, &overnight),
        [("folder".to_string(), false), ("webdav".to_string(), false)]
    );

    let alone = format!(r#"{{"webdav":{{"at":{},"to":"y"}}}}"#, today - 60 * DAY_MS);
    assert_eq!(
        behind_flags(&engine, &alone),
        [("webdav".to_string(), false)]
    );
}

/// Scenario: a library of three rides in two months is sealed, and the
/// destination takes November's pack and nothing else.
///
/// Expected behaviour: once November's pack is marked carried the backup screen
/// counts its two rides as backed up and December as pending. A name sealed
/// under another key, or for a month with no row, marks nothing.
#[test]
fn a_carried_pack_marks_its_month_backed_up_under_its_key() {
    let engine = seeded();
    let dir = tempfile::tempdir().unwrap();
    let sealing = cheap_sealing(b"1234");
    run(&engine, dir.path(), &sealing);

    let took = ["folder".to_string()];
    let other_key = [9u8; KEY_ID_LEN];
    mark_pack_carried(
        &engine.db,
        &pack_name(&other_key, month("2023-11")),
        &took,
        &[],
    )
    .unwrap();
    mark_pack_carried(
        &engine.db,
        &pack_name(&sealing.key_id, month("2023-10")),
        &took,
        &[],
    )
    .unwrap();
    let screen = crate::persistence::screens::backup_screen_data(&engine.db).unwrap();
    assert_eq!((screen.rides_backed_up, screen.months_pending), (0, 2));

    mark_pack_carried(
        &engine.db,
        &pack_name(&sealing.key_id, month("2023-11")),
        &took,
        &[],
    )
    .unwrap();
    let screen = crate::persistence::screens::backup_screen_data(&engine.db).unwrap();
    assert_eq!((screen.rides_backed_up, screen.months_pending), (2, 1));
}

fn destination_rides(engine: &PersistentEngine) -> Vec<(String, u32)> {
    crate::persistence::screens::backup_screen_data(&engine.db)
        .unwrap()
        .destinations
        .iter()
        .map(|d| (d.id.clone(), d.rides_backed_up))
        .collect()
}

fn carry_to(engine: &PersistentEngine, sealing: &Sealing, month_text: &str, took: &[&str]) {
    let took: Vec<String> = took.iter().map(ToString::to_string).collect();
    mark_pack_carried(
        &engine.db,
        &pack_name(&sealing.key_id, month(month_text)),
        &took,
        &[],
    )
    .unwrap();
}

fn stamp_targets(engine: &PersistentEngine, folder_to: &str, webdav_to: &str) {
    crate::persistence::settings::set_settings_on(
        &engine.db,
        &[(
            DESTINATION_STAMPS_KEY.to_string(),
            format!(
                r#"{{"folder":{{"at":2,"to":"{folder_to}"}},"webdav":{{"at":3,"to":"{webdav_to}"}}}}"#
            ),
        )],
    )
    .unwrap();
}

/// Scenario: a folder and a server have taken both months. The folder is then
/// pointed at another place, and the library has not changed.
///
/// Expected behaviour: the next run stages both month packs again, because the
/// new place holds none of them. A run after the new place took them stages
/// the manifest alone.
#[test]
fn a_destination_pointed_elsewhere_is_owed_every_month_again() {
    let engine = seeded();
    let dir = tempfile::tempdir().unwrap();
    let sealing = cheap_sealing(b"1234");
    stamp_targets(&engine, "folder-a", "https://dav.example");
    run(&engine, dir.path(), &sealing);
    for text in ["2023-11", "2023-12"] {
        carry_to(&engine, &sealing, text, &["folder", "webdav"]);
    }
    let manifest = manifest_name(&sealing.key_id);
    assert_eq!(
        names(&run(&engine, dir.path(), &sealing)),
        [manifest.as_str()]
    );

    stamp_targets(&engine, "folder-b", "https://dav.example");
    let moved = run(&engine, dir.path(), &sealing);
    let november = pack_name(&sealing.key_id, month("2023-11"));
    let december = pack_name(&sealing.key_id, month("2023-12"));
    assert_eq!(
        names(&moved),
        [november.as_str(), december.as_str(), manifest.as_str()]
    );
    let only_for: Vec<&[String]> = moved
        .staged
        .iter()
        .map(|object| object.only_for.as_slice())
        .collect();
    let folder = ["folder".to_string()];
    assert_eq!(only_for, [&folder[..], &folder[..], &[][..]]);

    for text in ["2023-11", "2023-12"] {
        carry_to(&engine, &sealing, text, &["folder"]);
    }
    assert_eq!(
        names(&run(&engine, dir.path(), &sealing)),
        [manifest.as_str()]
    );
}

fn declare_object_carriers(engine: &PersistentEngine, ids: &[&str]) {
    crate::persistence::settings::set_settings_on(
        &engine.db,
        &[(
            OBJECT_CARRIERS_KEY.to_string(),
            serde_json::to_string(ids).unwrap(),
        )],
    )
    .unwrap();
}

/// Scenario: a folder has taken both months. A server is then set up and
/// stamped, with the library unchanged and no month carried to it.
///
/// Expected behaviour: both month packs are staged for the server alone, ahead
/// of the manifest, since it holds none of them. A destination that is stamped
/// but takes no objects is owed nothing, and once the server has taken both
/// months the run stages the manifest alone.
#[test]
fn a_destination_set_up_later_is_owed_every_month() {
    let engine = seeded();
    let dir = tempfile::tempdir().unwrap();
    let sealing = cheap_sealing(b"1234");
    stamp_targets(&engine, "folder-a", "https://dav.example");
    run(&engine, dir.path(), &sealing);
    for text in ["2023-11", "2023-12"] {
        carry_to(&engine, &sealing, text, &["folder"]);
    }
    let manifest = manifest_name(&sealing.key_id);
    let november = pack_name(&sealing.key_id, month("2023-11"));
    let december = pack_name(&sealing.key_id, month("2023-12"));

    declare_object_carriers(&engine, &["folder"]);
    assert_eq!(
        names(&run(&engine, dir.path(), &sealing)),
        [manifest.as_str()]
    );

    declare_object_carriers(&engine, &["folder", "webdav"]);
    let later = run(&engine, dir.path(), &sealing);
    assert_eq!(
        names(&later),
        [november.as_str(), december.as_str(), manifest.as_str()]
    );
    let only_for: Vec<&[String]> = later
        .staged
        .iter()
        .map(|object| object.only_for.as_slice())
        .collect();
    let webdav = ["webdav".to_string()];
    assert_eq!(only_for, [&webdav[..], &webdav[..], &[][..]]);

    for text in ["2023-11", "2023-12"] {
        carry_to(&engine, &sealing, text, &["webdav"]);
    }
    assert_eq!(
        names(&run(&engine, dir.path(), &sealing)),
        [manifest.as_str()]
    );
}

fn seeded_with_activity() -> PersistentEngine {
    let engine = seeded();
    engine
        .db
        .execute(
            "INSERT INTO curve_bodies (kind, sport, days, gap, raw, updated_at)
             VALUES ('power', 'Ride', 42, 0, '{}', 1700000456.75)",
            [],
        )
        .unwrap();
    engine
}

/// Scenario: a folder and a server have taken both months and the activity
/// object. The folder is then pointed at another place, and the library has
/// not changed.
///
/// Expected behaviour: the next run stages the activity object again, because
/// the new place holds none of it, and a run after the new place took it
/// stages the manifest alone. The backup screen counts the rides the new place
/// holds, none, until it takes the months.
#[test]
fn a_destination_pointed_elsewhere_is_owed_the_activity_object_again() {
    let engine = seeded_with_activity();
    let dir = tempfile::tempdir().unwrap();
    let sealing = cheap_sealing(b"1234");
    stamp_targets(&engine, "folder-a", "https://dav.example");
    run(&engine, dir.path(), &sealing);
    let activity = activity_name(&sealing.key_id);
    let both = ["folder".to_string(), "webdav".to_string()];
    for text in ["2023-11", "2023-12"] {
        carry_to(&engine, &sealing, text, &["folder", "webdav"]);
    }
    mark_activity_carried(&engine.db, &activity, &both, &[]).unwrap();
    let manifest = manifest_name(&sealing.key_id);
    assert_eq!(
        names(&run(&engine, dir.path(), &sealing)),
        [manifest.as_str()]
    );

    stamp_targets(&engine, "folder-b", "https://dav.example");
    assert!(names(&run(&engine, dir.path(), &sealing)).contains(&activity.as_str()));

    mark_activity_carried(&engine.db, &activity, &["folder".to_string()], &[]).unwrap();
    for text in ["2023-11", "2023-12"] {
        carry_to(&engine, &sealing, text, &["folder"]);
    }
    assert_eq!(
        names(&run(&engine, dir.path(), &sealing)),
        [manifest.as_str()]
    );
}

/// Scenario: a folder and a server have taken both months, then the folder is
/// pointed at another place that holds nothing.
///
/// Expected behaviour: the library-wide figure counts what every current
/// destination holds, so it falls to none and both months are pending until the
/// new place takes them.
#[test]
fn the_backup_figure_counts_what_every_current_destination_holds() {
    let engine = seeded();
    let dir = tempfile::tempdir().unwrap();
    let sealing = cheap_sealing(b"1234");
    stamp_targets(&engine, "folder-a", "https://dav.example");
    run(&engine, dir.path(), &sealing);
    for text in ["2023-11", "2023-12"] {
        carry_to(&engine, &sealing, text, &["folder", "webdav"]);
    }
    let screen = crate::persistence::screens::backup_screen_data(&engine.db).unwrap();
    assert_eq!((screen.rides_backed_up, screen.months_pending), (3, 0));

    stamp_targets(&engine, "folder-b", "https://dav.example");
    let screen = crate::persistence::screens::backup_screen_data(&engine.db).unwrap();
    assert_eq!((screen.rides_backed_up, screen.months_pending), (0, 2));

    carry_to(&engine, &sealing, "2023-11", &["folder"]);
    let screen = crate::persistence::screens::backup_screen_data(&engine.db).unwrap();
    assert_eq!((screen.rides_backed_up, screen.months_pending), (2, 1));
}

/// The month progress the backup screen reads: months in the library, months
/// still owed, and whether a destination holds months under a retired key.
fn month_progress(engine: &PersistentEngine) -> (u32, u32, bool) {
    let screen = crate::persistence::screens::backup_screen_data(&engine.db).unwrap();
    (screen.months_total, screen.months_pending, screen.resealing)
}

/// Scenario: a library of sixty months, one ride each, sits whole at a folder
/// and a server. The athlete then changes the key, so the next run seals every
/// month again under a new key id, and the destinations take the new months a
/// few at a time.
///
/// Expected behaviour: before the change the screen reads sixty months with
/// none owed and nothing sealed again. After it, sixty owed and sealed again
/// under the new key. Twelve taken by both leave forty-eight owed. Twelve more
/// taken by the folder alone leave forty-eight, since the server still lacks
/// them. Once both hold every month, none is owed and the flag clears.
#[test]
fn a_key_change_reads_as_months_sealed_again_until_every_destination_holds_them() {
    use chrono::{Datelike, NaiveDate};
    let engine = PersistentEngine::in_memory().expect("in-memory engine");
    let first = NaiveDate::from_ymd_opt(2019, 1, 15).unwrap();
    let months: Vec<String> = (0..60u32)
        .map(|offset| {
            let day = first
                .checked_add_months(chrono::Months::new(offset))
                .unwrap();
            let start = day.and_hms_opt(12, 0, 0).unwrap().and_utc().timestamp();
            seed_ride(&engine.db, &format!("ride-{offset}"), start);
            format!("{:04}-{:02}", day.year(), day.month())
        })
        .collect();
    let dir = tempfile::tempdir().unwrap();
    stamp_targets(&engine, "folder-a", "https://dav.example");
    let old = cheap_sealing(b"1234");
    run(&engine, dir.path(), &old);
    for text in &months {
        carry_to(&engine, &old, text, &["folder", "webdav"]);
    }
    assert_eq!(month_progress(&engine), (60, 0, false));

    let mut new = cheap_sealing(b"1234");
    new.key_id = [9; KEY_ID_LEN];
    run(&engine, dir.path(), &new);
    assert_eq!(month_progress(&engine), (60, 60, true));

    for text in &months[..12] {
        carry_to(&engine, &new, text, &["folder", "webdav"]);
    }
    assert_eq!(month_progress(&engine), (60, 48, true));

    for text in &months[12..24] {
        carry_to(&engine, &new, text, &["folder"]);
    }
    assert_eq!(month_progress(&engine), (60, 48, true));

    for text in &months[12..] {
        carry_to(&engine, &new, text, &["folder", "webdav"]);
    }
    assert_eq!(month_progress(&engine), (60, 0, false));
}

/// Scenario: a destination holds both months under the key the library seals
/// them under, and is then pointed at a new place.
///
/// Expected behaviour: the months it held are owed again at the new place, but
/// nothing reads as sealed again, since no key changed.
#[test]
fn a_destination_pointed_elsewhere_does_not_read_as_sealed_again() {
    let engine = seeded();
    let dir = tempfile::tempdir().unwrap();
    let sealing = cheap_sealing(b"1234");
    stamp_targets(&engine, "folder-a", "https://dav.example");
    run(&engine, dir.path(), &sealing);
    for text in ["2023-11", "2023-12"] {
        carry_to(&engine, &sealing, text, &["folder", "webdav"]);
    }
    stamp_targets(&engine, "folder-b", "https://dav.example");
    assert_eq!(month_progress(&engine), (2, 2, false));
}

/// Scenario: a folder and a server both take the first backup of November and
/// December. A ride then joins December, and only the folder takes the month
/// sealed again; the server misses it. The server is then pointed at another
/// address, and the device's own copy holds no packs at all.
///
/// Expected behaviour: each destination answers the rides of the months it
/// holds: the folder all four, the server the three of its older December and
/// November, a new address none, and the device none. The library-wide count
/// leaves December out while a destination the run reached misses it.
#[test]
fn each_destination_answers_the_rides_it_holds_from_the_runs_it_took() {
    use crate::persistence::settings::set_settings_on;
    let stamps = |webdav_to: &str| {
        vec![(
            "__last_backup_by_destination".to_string(),
            format!(
                r#"{{"device":{{"at":1,"to":"device"}},"folder":{{"at":2,"to":"f"}},"webdav":{{"at":3,"to":"{webdav_to}"}}}}"#
            ),
        )]
    };
    let engine = seeded();
    set_settings_on(&engine.db, &stamps("https://dav.example")).unwrap();
    let dir = tempfile::tempdir().unwrap();
    let sealing = cheap_sealing(b"1234");
    assert_eq!(
        destination_rides(&engine),
        [
            ("device".to_string(), 0),
            ("folder".to_string(), 0),
            ("webdav".to_string(), 0)
        ]
    );

    run(&engine, dir.path(), &sealing);
    carry_to(&engine, &sealing, "2023-11", &["folder", "webdav"]);
    carry_to(&engine, &sealing, "2023-12", &["folder", "webdav"]);
    assert_eq!(
        destination_rides(&engine),
        [
            ("device".to_string(), 0),
            ("folder".to_string(), 3),
            ("webdav".to_string(), 3)
        ]
    );

    seed_ride(&engine.db, "d", DECEMBER + 60);
    run(&engine, dir.path(), &sealing);
    mark_pack_carried(
        &engine.db,
        &pack_name(&sealing.key_id, month("2023-12")),
        &["folder".to_string()],
        &["webdav".to_string()],
    )
    .unwrap();
    assert_eq!(
        destination_rides(&engine),
        [
            ("device".to_string(), 0),
            ("folder".to_string(), 4),
            ("webdav".to_string(), 3)
        ]
    );
    assert_eq!(carried_months(&engine), ["2023-11"]);

    set_settings_on(&engine.db, &stamps("https://other.example")).unwrap();
    assert_eq!(
        destination_rides(&engine),
        [
            ("device".to_string(), 0),
            ("folder".to_string(), 4),
            ("webdav".to_string(), 0)
        ]
    );
}

#[test]
fn saving_the_state_waits_out_a_writer_that_commits_between_its_read_and_its_write() {
    let dir = tempfile::TempDir::new().unwrap();
    let path = dir.path().join("routes.db");
    let path = path.to_str().unwrap();
    let engine = PersistentEngine::new(path).expect("engine");
    engine
        .db
        .execute("CREATE TABLE pack_state_probe (n INTEGER)", [])
        .unwrap();
    let sealing = cheap_sealing(b"1234");

    // Another connection commits while the run's own statements are executing,
    // as the engine's workers do; it never waits, so a lock held by the run
    // only makes its write fail.
    let mut conn = open_run_connection(path).expect("run connection");
    let other = Connection::open(path).expect("writer connection");
    other.busy_timeout(std::time::Duration::ZERO).unwrap();
    let _ = conn.progress_handler(
        1,
        Some(move || {
            other
                .execute("INSERT INTO pack_state_probe VALUES (1)", [])
                .ok();
            false
        }),
    );

    let failures: Vec<String> = (0..20)
        .filter_map(|_| save_state(&conn, &sealing, &[]).err())
        .collect();
    assert_eq!(failures, Vec::<String>::new());
}

/// Scenario: a backup run gathers a ride whose kept original fails its digest,
/// beside one whose original reads whole.
///
/// Expected behaviour: the run marks the damaged ride as having lost its
/// original and leaves the other unmarked, and a run after the file is kept
/// again unmarks it.
#[test]
fn a_run_that_gathers_a_damaged_original_marks_the_ride_lost() {
    use crate::persistence::originals::original_lost_since;

    let engine = seeded();
    let fit = crate::fit::recorded_ride_fit();
    keep_original(
        &engine.db,
        "a",
        crate::persistence::SourceKind::Files,
        "fit",
        &fit,
        10,
    )
    .unwrap();
    keep_original(
        &engine.db,
        "b",
        crate::persistence::SourceKind::Files,
        "fit",
        &fit,
        10,
    )
    .unwrap();
    let damaged = crate::persistence::originals::deflate(&[7u8; 64]).unwrap();
    engine
        .db
        .execute(
            "UPDATE ride_originals SET body = ?1 WHERE activity_id = 'a'",
            [damaged],
        )
        .unwrap();
    let dir = tempfile::tempdir().unwrap();
    let sealing = cheap_sealing(b"1234");

    run(&engine, dir.path(), &sealing);
    assert!(original_lost_since(&engine.db, "a").unwrap().is_some());
    assert_eq!(original_lost_since(&engine.db, "b").unwrap(), None);

    keep_original(
        &engine.db,
        "a",
        crate::persistence::SourceKind::Files,
        "fit",
        &fit,
        20,
    )
    .unwrap();
    run(&engine, dir.path(), &sealing);
    assert_eq!(original_lost_since(&engine.db, "a").unwrap(), None);
}

#[test]
fn an_object_that_does_not_open_is_not_given_its_name() {
    let dir = tempfile::tempdir().unwrap();
    let sealing = cheap_sealing(b"secret");
    let mut damaged = crate::persistence::seal::pack::seal_bare(
        b"rows",
        crate::persistence::seal::Kind::Wellness,
        &sealing,
        &mut Counter(7),
    )
    .unwrap();
    let last = damaged.len() - 1;
    damaged[last] ^= 0x01;

    let refused = stage(dir.path(), "object", &damaged, &sealing).unwrap_err();

    assert_eq!(
        refused,
        crate::persistence::record_backup::SEALED_DID_NOT_OPEN
    );
    assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 0);
}
