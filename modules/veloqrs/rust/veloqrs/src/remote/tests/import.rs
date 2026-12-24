//! The spool a linked browser's collection is written to, frame by frame.

use super::*;
use crate::remote::digest::sha256;
use tempfile::TempDir;

const FIRST: &str = "sha-256 AA:AA";
const SECOND: &str = "sha-256 BB:BB";

fn bytes(len: usize) -> Vec<u8> {
    (0..len as u32).map(|n| (n * 7 % 251) as u8).collect()
}

fn hex_of(data: &[u8]) -> String {
    sha256(&[data])
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

fn frame(id: u32, seq: u32, payload: &[u8]) -> Vec<u8> {
    veloq_link::frames::import_frame(id, seq, payload)
}

fn ask(name: &str, data: &[u8]) -> Begin {
    Begin {
        name: name.into(),
        size: data.len() as u64,
        sha256: hex_of(data),
    }
}

fn send(spools: &mut Spools, browser: &str, id: u32, data: &[u8]) {
    for (seq, piece) in data.chunks(MAX_PAYLOAD).enumerate() {
        let outcome = spools.frame(browser, &frame(id, seq as u32, piece));
        assert_eq!(outcome, Frame::Appended, "frame {seq}");
    }
}

fn spool_of(root: &Path, data: &[u8]) -> PathBuf {
    root.join(IMPORTS).join(format!("{}.part", hex_of(data)))
}

#[test]
fn three_frames_then_a_commit_with_the_right_digest_hand_over_the_whole_file() {
    let root = TempDir::new().unwrap();
    let data = bytes(3 * MAX_PAYLOAD);
    let mut spools = Spools::default();
    let begun = spools
        .begin(root.path(), FIRST, &ask("rides.zip", &data))
        .unwrap();
    assert_eq!(begun.offset, 0);
    send(&mut spools, FIRST, begun.import_id, &data);
    assert_eq!(
        std::fs::metadata(spool_of(root.path(), &data))
            .unwrap()
            .len(),
        (3 * MAX_PAYLOAD) as u64
    );

    let mut handed = None;
    let id = begun.import_id;
    spools
        .commit(FIRST, id, |path| {
            handed = Some((path.to_path_buf(), std::fs::read(path).unwrap()));
            Ok(())
        })
        .unwrap();

    let (path, seen) = handed.expect("the job was handed the file");
    assert_eq!(seen, data);
    assert!(path.to_string_lossy().ends_with(".zip"), "{path:?}");
    assert!(!spool_of(root.path(), &data).exists());
}

#[test]
fn a_commit_with_the_wrong_digest_stores_nothing_and_leaves_no_spool() {
    let root = TempDir::new().unwrap();
    let data = bytes(3 * MAX_PAYLOAD);
    let mut spools = Spools::default();
    let begun = spools
        .begin(root.path(), FIRST, &ask("rides.zip", &data))
        .unwrap();
    let mut damaged = data.clone();
    damaged[100] ^= 0xff;
    send(&mut spools, FIRST, begun.import_id, &damaged);

    let mut started = false;
    let refused = spools.commit(FIRST, begun.import_id, |_| {
        started = true;
        Ok(())
    });

    assert!(refused.is_err());
    assert!(!started);
    assert_eq!(
        std::fs::read_dir(root.path().join(IMPORTS))
            .unwrap()
            .count(),
        0
    );
    assert!(spools.commit(FIRST, begun.import_id, |_| Ok(())).is_err());
}

#[test]
fn a_commit_before_every_byte_arrived_keeps_the_spool() {
    let root = TempDir::new().unwrap();
    let data = bytes(3 * MAX_PAYLOAD);
    let mut spools = Spools::default();
    let begun = spools
        .begin(root.path(), FIRST, &ask("rides.zip", &data))
        .unwrap();
    send(&mut spools, FIRST, begun.import_id, &data[..MAX_PAYLOAD]);

    assert!(spools.commit(FIRST, begun.import_id, |_| Ok(())).is_err());
    assert_eq!(
        std::fs::metadata(spool_of(root.path(), &data))
            .unwrap()
            .len(),
        MAX_PAYLOAD as u64
    );
}

#[test]
fn a_frame_for_an_unknown_id_or_out_of_order_changes_nothing() {
    let root = TempDir::new().unwrap();
    let data = bytes(3 * MAX_PAYLOAD);
    let mut spools = Spools::default();
    let begun = spools
        .begin(root.path(), FIRST, &ask("rides.zip", &data))
        .unwrap();
    let id = begun.import_id;
    send(&mut spools, FIRST, id, &data[..MAX_PAYLOAD]);
    let before = std::fs::read(spool_of(root.path(), &data)).unwrap();

    let piece = &data[MAX_PAYLOAD..2 * MAX_PAYLOAD];
    assert!(matches!(
        spools.frame(FIRST, &frame(id + 1, 1, piece)),
        Frame::Dropped(_)
    ));
    assert!(matches!(
        spools.frame(FIRST, &frame(id, 2, piece)),
        Frame::Dropped(_)
    ));
    assert!(matches!(
        spools.frame(FIRST, &frame(id, 0, piece)),
        Frame::Dropped(_)
    ));
    assert_eq!(std::fs::read(spool_of(root.path(), &data)).unwrap(), before);
    assert_eq!(spools.dropped(), 3);

    assert_eq!(spools.frame(FIRST, &frame(id, 1, piece)), Frame::Appended);
}

#[test]
fn a_frame_that_is_not_one_is_dropped() {
    let root = TempDir::new().unwrap();
    let data = bytes(2 * MAX_PAYLOAD);
    let mut spools = Spools::default();
    let id = spools
        .begin(root.path(), FIRST, &ask("rides.zip", &data))
        .unwrap()
        .import_id;
    let too_long = bytes(MAX_PAYLOAD + 1);
    let mut wrong_version = frame(id, 0, &data[..10]);
    wrong_version[0] = 2;
    for refused in [
        frame(id, 0, &too_long),
        frame(id, 0, &[]),
        wrong_version,
        vec![1, 0, 0],
    ] {
        assert!(matches!(spools.frame(FIRST, &refused), Frame::Dropped(_)));
    }
    let past_the_end = bytes(MAX_PAYLOAD);
    spools.frame(FIRST, &frame(id, 0, &past_the_end));
    spools.frame(FIRST, &frame(id, 1, &past_the_end));
    assert!(matches!(
        spools.frame(FIRST, &frame(id, 2, &[1])),
        Frame::Dropped(_)
    ));
}

#[test]
fn a_begin_again_after_three_frames_answers_the_bytes_already_there() {
    let root = TempDir::new().unwrap();
    let data = bytes(5 * MAX_PAYLOAD + 123);
    let mut spools = Spools::default();
    let first = spools
        .begin(root.path(), FIRST, &ask("rides.zip", &data))
        .unwrap();
    send(
        &mut spools,
        FIRST,
        first.import_id,
        &data[..3 * MAX_PAYLOAD],
    );

    let again = spools
        .begin(root.path(), FIRST, &ask("rides.zip", &data))
        .unwrap();
    assert_eq!(again.offset, 3 * MAX_PAYLOAD as u64);
    assert_eq!(again.offset, 49_152);
    assert_ne!(again.import_id, first.import_id);

    let late = &data[3 * MAX_PAYLOAD..4 * MAX_PAYLOAD];
    assert!(matches!(
        spools.frame(FIRST, &frame(first.import_id, 0, late)),
        Frame::Dropped(_)
    ));
    for (seq, piece) in data[again.offset as usize..]
        .chunks(MAX_PAYLOAD)
        .enumerate()
    {
        assert_eq!(
            spools.frame(FIRST, &frame(again.import_id, seq as u32, piece)),
            Frame::Appended
        );
    }
    let committed = spools.commit(FIRST, again.import_id, |path| {
        assert_eq!(std::fs::read(path).unwrap(), data);
        Ok(())
    });
    assert!(committed.is_ok());
}

#[test]
fn a_spool_survives_a_restart_of_the_registry() {
    let root = TempDir::new().unwrap();
    let data = bytes(4 * MAX_PAYLOAD);
    let mut spools = Spools::default();
    let first = spools
        .begin(root.path(), FIRST, &ask("rides.zip", &data))
        .unwrap();
    send(
        &mut spools,
        FIRST,
        first.import_id,
        &data[..2 * MAX_PAYLOAD],
    );

    let mut after_restart = Spools::default();
    let again = after_restart
        .begin(root.path(), FIRST, &ask("rides.zip", &data))
        .unwrap();
    assert_eq!(again.offset, 2 * MAX_PAYLOAD as u64);
}

#[test]
fn a_frame_from_another_browser_for_the_first_ones_import_is_dropped() {
    let root = TempDir::new().unwrap();
    let data = bytes(2 * MAX_PAYLOAD);
    let mut spools = Spools::default();
    let begun = spools
        .begin(root.path(), FIRST, &ask("rides.zip", &data))
        .unwrap();
    let id = begun.import_id;

    assert!(matches!(
        spools.frame(SECOND, &frame(id, 0, &data[..MAX_PAYLOAD])),
        Frame::Dropped(_)
    ));
    assert_eq!(
        std::fs::metadata(spool_of(root.path(), &data))
            .unwrap()
            .len(),
        0
    );
    assert!(spools.commit(SECOND, id, |_| Ok(())).is_err());
    assert!(spools.cancel(SECOND, id).is_err());
    assert!(spool_of(root.path(), &data).exists());
}

#[test]
fn a_forgotten_browser_loses_its_imports_and_their_spools_and_no_other_browsers() {
    let root = TempDir::new().unwrap();
    let removed = bytes(2 * MAX_PAYLOAD);
    let kept = bytes(MAX_PAYLOAD + 5);
    let mut spools = Spools::default();
    let gone = spools
        .begin(root.path(), FIRST, &ask("rides.zip", &removed))
        .unwrap()
        .import_id;
    send(&mut spools, FIRST, gone, &removed[..MAX_PAYLOAD]);
    let still = spools
        .begin(root.path(), SECOND, &ask("rides.zip", &kept))
        .unwrap()
        .import_id;
    send(&mut spools, SECOND, still, &kept[..MAX_PAYLOAD]);

    spools.forget(FIRST);

    assert!(!spool_of(root.path(), &removed).exists());
    assert!(matches!(
        spools.frame(FIRST, &frame(gone, 1, &removed[MAX_PAYLOAD..])),
        Frame::Dropped(_)
    ));
    assert!(spools.commit(FIRST, gone, |_| Ok(())).is_err());
    assert_eq!(
        spools.frame(SECOND, &frame(still, 1, &kept[MAX_PAYLOAD..])),
        Frame::Appended
    );
    assert!(spool_of(root.path(), &kept).exists());
}

#[test]
fn a_cancel_deletes_the_spool() {
    let root = TempDir::new().unwrap();
    let data = bytes(2 * MAX_PAYLOAD);
    let mut spools = Spools::default();
    let begun = spools
        .begin(root.path(), FIRST, &ask("rides.zip", &data))
        .unwrap();
    send(&mut spools, FIRST, begun.import_id, &data[..MAX_PAYLOAD]);

    spools.cancel(FIRST, begun.import_id).unwrap();

    assert!(!spool_of(root.path(), &data).exists());
    assert_eq!(
        spools
            .begin(root.path(), FIRST, &ask("rides.zip", &data))
            .unwrap()
            .offset,
        0
    );
}

/// Scenario: a lone GPX or TCX is sent, not inside a zip.
///
/// Expected behaviour: the begin is accepted, and the committed spool is handed
/// to the job under its own extension, so the walk reads it as that format.
#[test]
fn a_lone_gpx_or_tcx_is_handed_to_the_job_under_its_extension() {
    for (name, extension) in [("Ride.GPX", "gpx"), ("lap.tcx", "tcx")] {
        let root = TempDir::new().unwrap();
        let data = bytes(100);
        let mut spools = Spools::default();
        let begun = spools
            .begin(root.path(), FIRST, &ask(name, &data))
            .unwrap_or_else(|error| panic!("{name}: {error}"));
        send(&mut spools, FIRST, begun.import_id, &data);
        let mut handed = None;
        spools
            .commit(FIRST, begun.import_id, |path| {
                handed = Some(path.to_path_buf());
                Ok(())
            })
            .unwrap();
        let path = handed.expect("the job was handed the file");
        assert_eq!(path.extension().and_then(|e| e.to_str()), Some(extension));
    }
}

/// Scenario: an archive of 5 GiB is offered to a phone with 6 GiB free, and
/// another to one with 4 GiB free.
///
/// Expected behaviour: the free space less its margin is the only size limit,
/// so the first is accepted and the second refused for space.
#[test]
fn only_free_space_limits_the_size_of_an_archive() {
    let root = TempDir::new().unwrap();
    let data = bytes(100);
    let big = Begin {
        size: 5 * 1024 * 1024 * 1024,
        ..ask("Rides.TAR.GZ", &data)
    };
    let gib = 1024 * 1024 * 1024;
    let mut spools = Spools::default();
    assert!(
        spools
            .begin_with_free(root.path(), FIRST, &big, Some(6 * gib))
            .is_ok()
    );
    let mut spools = Spools::default();
    let refused = spools
        .begin_with_free(root.path(), FIRST, &big, Some(4 * gib))
        .unwrap_err();
    assert_eq!(refused, format!("{NO_ROOM}{} bytes free", 4 * gib));
}

/// Scenario: a page offers a file under every name the walk reads, in upper
/// case.
///
/// Expected behaviour: each is begun, and its committed spool is handed over
/// under that name's suffix, so the walk reads it as that format.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn every_name_the_walk_reads_is_begun_and_handed_over_under_its_suffix() {
    let root = TempDir::new().unwrap();
    let data = bytes(100);
    for row in veloq_import::READABLE {
        let name = format!("rides{}", row.suffix.to_ascii_uppercase());
        let mut spools = Spools::default();
        let begun = spools
            .begin(root.path(), FIRST, &ask(&name, &data))
            .unwrap_or_else(|error| panic!("{name}: {error}"));
        send(&mut spools, FIRST, begun.import_id, &data);
        let handed = spools
            .commit(FIRST, begun.import_id, |_| Ok(()))
            .unwrap_or_else(|error| panic!("{name}: {error}"));
        let handed_name = handed.file_name().unwrap().to_string_lossy().into_owned();
        assert!(
            handed_name.ends_with(row.suffix),
            "{name} was handed over as {handed_name}"
        );
        std::fs::remove_file(handed).unwrap();
    }
}

#[test]
fn a_begin_names_what_it_will_send() {
    let root = TempDir::new().unwrap();
    let data = bytes(100);
    let mut spools = Spools::default();
    let good = ask("Rides.ZIP", &data);
    assert!(spools.begin(root.path(), FIRST, &good).is_ok());
    for refused in [
        Begin {
            sha256: "abc".into(),
            ..ask("a.zip", &data)
        },
        Begin {
            sha256: "G".repeat(64),
            ..ask("a.zip", &data)
        },
        Begin {
            sha256: hex_of(&data).to_uppercase(),
            ..ask("a.zip", &data)
        },
        Begin {
            size: 0,
            ..ask("a.zip", &data)
        },
        Begin {
            size: MAX_BEGIN_BYTES + 1,
            ..ask("a.zip", &data)
        },
        ask("notes.txt", &data),
        ask("", &data),
    ] {
        assert!(
            spools.begin(root.path(), FIRST, &refused).is_err(),
            "{refused:?}"
        );
    }
}

#[test]
fn a_spool_longer_than_its_begin_says_starts_again() {
    let root = TempDir::new().unwrap();
    let data = bytes(100);
    std::fs::create_dir_all(root.path().join(IMPORTS)).unwrap();
    std::fs::write(spool_of(root.path(), &data), bytes(500)).unwrap();
    let mut spools = Spools::default();
    let begun = spools
        .begin(root.path(), FIRST, &ask("a.zip", &data))
        .unwrap();
    assert_eq!(begun.offset, 0);
}

#[test]
fn a_spool_nobody_committed_is_swept_after_a_day_and_a_young_one_is_not() {
    let root = TempDir::new().unwrap();
    let dir = root.path().join(IMPORTS);
    std::fs::create_dir_all(&dir).unwrap();
    let old = dir.join("old.part");
    let young = dir.join("young.part");
    std::fs::write(&old, b"x").unwrap();
    std::fs::write(&young, b"y").unwrap();
    let now = std::time::SystemTime::now();
    std::fs::File::options()
        .write(true)
        .open(&old)
        .unwrap()
        .set_modified(now - STALE_AFTER - std::time::Duration::from_secs(60))
        .unwrap();

    assert_eq!(sweep(root.path(), now), 1);

    assert!(!old.exists());
    assert!(young.exists());
    assert_eq!(sweep(root.path().join("absent").as_path(), now), 0);
}

#[test]
fn a_frame_for_another_import_is_appended_while_a_commit_hashes() {
    use std::sync::mpsc::channel;
    use std::sync::{Arc, Mutex};

    let root = TempDir::new().unwrap();
    let first = bytes(2 * MAX_PAYLOAD);
    let second = bytes(3 * MAX_PAYLOAD + 5);
    let registry = Arc::new(Mutex::new(Spools::default()));
    let (first_id, second_id) = {
        let mut spools = registry.lock().unwrap();
        let first_id = spools
            .begin(root.path(), FIRST, &ask("a.zip", &first))
            .unwrap()
            .import_id;
        send(&mut spools, FIRST, first_id, &first);
        let second_id = spools
            .begin(root.path(), SECOND, &ask("b.zip", &second))
            .unwrap()
            .import_id;
        (first_id, second_id)
    };

    let (hashing_tx, hashing_rx) = channel();
    let (release_tx, release_rx) = channel::<()>();
    let committer = {
        let registry = Arc::clone(&registry);
        std::thread::spawn(move || {
            commit_shared(
                &registry,
                FIRST,
                first_id,
                |path| {
                    hashing_tx.send(()).unwrap();
                    release_rx.recv().unwrap();
                    digest_of(path)
                },
                |_| Ok(()),
            )
        })
    };
    hashing_rx.recv().unwrap();

    let outcome = {
        let mut spools = registry.lock().unwrap();
        spools.frame(SECOND, &frame(second_id, 0, &second[..MAX_PAYLOAD]))
    };
    assert_eq!(outcome, Frame::Appended);

    release_tx.send(()).unwrap();
    committer.join().unwrap().unwrap();
}

#[test]
fn a_commit_that_the_job_refuses_puts_the_import_back_for_a_later_commit() {
    use std::sync::Mutex;

    let root = TempDir::new().unwrap();
    let data = bytes(2 * MAX_PAYLOAD);
    let registry = Mutex::new(Spools::default());
    let id = {
        let mut spools = registry.lock().unwrap();
        let id = spools
            .begin(root.path(), FIRST, &ask("a.zip", &data))
            .unwrap()
            .import_id;
        send(&mut spools, FIRST, id, &data);
        id
    };

    let refused = commit_shared(&registry, FIRST, id, digest_of, |_| Err("busy".into()));
    assert_eq!(refused, Err("busy".to_owned()));
    assert!(spool_of(root.path(), &data).exists());

    let handed = commit_shared(&registry, FIRST, id, digest_of, |_| Ok(()));
    assert!(handed.is_ok());
}

#[test]
fn a_second_begin_from_one_browser_for_another_archive_is_refused() {
    let root = TempDir::new().unwrap();
    let first = bytes(2 * MAX_PAYLOAD);
    let second = bytes(3 * MAX_PAYLOAD);
    let mut spools = Spools::default();
    spools
        .begin(root.path(), FIRST, &ask("rides.zip", &first))
        .unwrap();

    assert!(
        spools
            .begin(root.path(), FIRST, &ask("more.zip", &second))
            .is_err()
    );
    assert!(!spool_of(root.path(), &second).exists());
    assert_eq!(spools.imports.len(), 1);
}

#[test]
fn another_browser_may_begin_its_own_import() {
    let root = TempDir::new().unwrap();
    let first = bytes(2 * MAX_PAYLOAD);
    let second = bytes(3 * MAX_PAYLOAD);
    let mut spools = Spools::default();
    spools
        .begin(root.path(), FIRST, &ask("rides.zip", &first))
        .unwrap();
    assert!(
        spools
            .begin(root.path(), SECOND, &ask("more.zip", &second))
            .is_ok()
    );
}

#[test]
fn a_begin_that_ends_and_another_may_follow() {
    let root = TempDir::new().unwrap();
    let first = bytes(2 * MAX_PAYLOAD);
    let second = bytes(3 * MAX_PAYLOAD);
    let mut spools = Spools::default();
    let begun = spools
        .begin(root.path(), FIRST, &ask("rides.zip", &first))
        .unwrap();
    spools.cancel(FIRST, begun.import_id).unwrap();
    assert!(
        spools
            .begin(root.path(), FIRST, &ask("more.zip", &second))
            .is_ok()
    );
}

#[test]
fn a_begin_larger_than_free_space_less_the_margin_is_refused() {
    let root = TempDir::new().unwrap();
    let data = bytes(3 * MAX_PAYLOAD);
    let ask = ask("rides.zip", &data);
    let mut spools = Spools::default();

    let tight = data.len() as u64 + FREE_SPACE_MARGIN - 1;
    let refused = spools
        .begin_with_free(root.path(), FIRST, &ask, Some(tight))
        .unwrap_err();
    assert_eq!(refused, format!("no room on the phone: {tight} bytes free"));
    assert!(!spool_of(root.path(), &data).exists());
    assert!(spools.imports.is_empty());

    let enough = data.len() as u64 + FREE_SPACE_MARGIN;
    assert!(
        spools
            .begin_with_free(root.path(), FIRST, &ask, Some(enough))
            .is_ok()
    );
}

#[test]
fn a_resumed_begin_needs_room_only_for_the_bytes_still_to_come() {
    let root = TempDir::new().unwrap();
    let data = bytes(4 * MAX_PAYLOAD);
    let mut spools = Spools::default();
    let begun = spools
        .begin_with_free(root.path(), FIRST, &ask("rides.zip", &data), None)
        .unwrap();
    send(
        &mut spools,
        FIRST,
        begun.import_id,
        &data[..2 * MAX_PAYLOAD],
    );

    let room = 2 * MAX_PAYLOAD as u64 + FREE_SPACE_MARGIN;
    assert!(
        spools
            .begin_with_free(root.path(), FIRST, &ask("rides.zip", &data), Some(room))
            .is_ok()
    );
}

mod linked {
    //! An import a linked page sends, asked over the link as the page asks it.

    use super::{frame, hex_of};
    use crate::fit::synthetic::outdoor_ride;
    use crate::remote::protocol::{Caller, answer_from, answer_spool};
    use serde_json::{Value, json};
    use std::io::Write;
    use std::time::{Duration, Instant};

    const PAGE: &str = "sha-256 CC:CC";

    fn ride_at(offset_secs: i64) -> Vec<u8> {
        let mut ride = outdoor_ride();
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

    fn write(method: &str, params: Value) -> Value {
        let request = json!({"id": 1, "method": method, "params": params}).to_string();
        serde_json::from_str(&answer_spool(PAGE, &request)).expect("json")
    }

    fn read(method: &str, params: Value) -> Value {
        let request = json!({"id": 1, "method": method, "params": params}).to_string();
        let caller = Caller {
            browser: PAGE,
            ..Caller::default()
        };
        let answered = crate::persistence::read_pool::with_read_conn(|conn| {
            answer_from(conn, &caller, &request)
        })
        .expect("the engine is open");
        serde_json::from_str(&answered).expect("json")
    }

    fn status(import_id: u64) -> Value {
        read("import.status", json!({"importId": import_id}))
    }

    /// Ask the status of `import_id` until it leaves `passing`.
    fn status_past(import_id: u64, passing: &[&str]) -> Value {
        let deadline = Instant::now() + Duration::from_secs(60);
        loop {
            let got = status(import_id);
            let state = got["result"]["state"]
                .as_str()
                .unwrap_or_default()
                .to_owned();
            if !passing.contains(&state.as_str()) {
                return got;
            }
            assert!(
                Instant::now() < deadline,
                "the import stayed {state}: {got}"
            );
            std::thread::sleep(Duration::from_millis(20));
        }
    }

    fn rows() -> i64 {
        crate::persistence::read_pool::with_read_conn(|conn| {
            conn.query_row(
                "SELECT count(*) FROM activity_bodies WHERE activity_id LIKE 'src-file-%'",
                [],
                |row| row.get(0),
            )
        })
        .expect("the engine is open")
        .expect("count")
    }

    /// Link the page with the rights in `scope`, as the athlete would at pairing.
    fn link_page(scope: &[&str]) {
        crate::persistence::settings_conn::with_settings_conn(|conn| {
            crate::persistence::linked_devices::add_with_scope(
                conn,
                "Laptop",
                PAGE,
                None,
                crate::remote::service::now(),
                "computer",
                crate::remote::scope::Scopes::parse(scope.iter().copied()).expect("scope words"),
            )
        })
        .expect("the engine is open")
        .expect("link the page");
    }

    /// The lines the linked page's changes list holds.
    fn changes_listed() -> Vec<crate::persistence::linked_devices::RemoteWrite> {
        crate::persistence::settings_conn::with_settings_conn(|conn| {
            let device = crate::persistence::linked_devices::id_of(conn, PAGE)
                .expect("read the link")
                .expect("the page is linked");
            crate::persistence::linked_devices::recent_writes(conn, &device, 100)
        })
        .expect("the engine is open")
        .expect("the writes")
    }

    /// Send `archive` under `name` and commit it, returning its import id.
    fn send_and_commit(name: &str, archive: &[u8]) -> u64 {
        let begun = write(
            "import.begin",
            json!({"name": name, "size": archive.len(), "sha256": hex_of(archive)}),
        );
        let id = begun["result"]["importId"].as_u64().expect("an import id");
        for (seq, piece) in archive
            .chunks(crate::remote::import::MAX_PAYLOAD)
            .enumerate()
        {
            let outcome = crate::remote::import::frame(PAGE, &frame(id as u32, seq as u32, piece));
            assert_eq!(outcome, crate::remote::import::Frame::Appended);
        }
        let committed = write("import.commit", json!({"importId": id}));
        assert!(committed["error"].is_null(), "{committed}");
        id
    }

    /// Scenario: a linked page sends two rides in a zip and commits it.
    ///
    /// Expected behaviour: the commit stores nothing. The import scans, its
    /// status says scanned and its preview counts both rides new, and the
    /// library holds no row until the athlete confirms. After the confirm the
    /// status of that import id answers done with both stored, and an id the
    /// phone never gave answers idle.
    #[test]
    fn a_linked_import_is_previewed_and_stored_only_on_confirm() {
        let _serial = crate::test_globals::serial_global_state();
        let _dir = crate::test_globals::init_global_engine("link_import_preview.db");
        let archive = zip_of(&[("one.fit", ride_at(0)), ("two.fit", ride_at(7_200))]);

        let id = send_and_commit("rides.zip", &archive);

        let scanned = status_past(id, &["receiving", "scanning"]);
        assert_eq!(scanned["result"]["state"], "scanned", "{scanned}");
        assert_eq!(rows(), 0, "a scan stores nothing");
        let summary = read("import.summary", json!({"importId": id}));
        let totals = &summary["result"]["summary"]["totals"];
        assert_eq!(totals["new"], 2, "{summary}");
        assert_eq!(totals["held"], 0, "{summary}");
        assert_eq!(
            summary["result"]["summary"]["confirmed"], false,
            "{summary}"
        );

        let entries = read(
            "import.entries",
            json!({
                "importId": id,
                "filter": {"kind": "new"},
                "offset": 0,
                "limit": 10,
            }),
        );
        let page = &entries["result"]["page"];
        assert_eq!(page["count"], 2, "{entries}");
        let starts: Vec<f64> = page["entries"]
            .as_array()
            .unwrap()
            .iter()
            .map(|e| e["startLocal"].as_f64().unwrap())
            .collect();
        assert!(starts[0] > starts[1], "newest first: {entries}");
        let unscanned = read(
            "import.entries",
            json!({
                "importId": id + 1_000,
                "filter": {"kind": "possibleDuplicates"},
                "offset": 0,
                "limit": 10,
            }),
        );
        assert!(unscanned["result"]["page"].is_null(), "{unscanned}");

        let summary = read("import.summary", json!({"importId": id}));
        let summary = &summary["result"]["summary"];
        assert_eq!(summary["totals"]["new"], 2, "{summary}");
        assert_eq!(summary["possibleDuplicates"], 0, "{summary}");
        assert_eq!(summary["confirmed"], false, "{summary}");
        assert_eq!(summary["years"].as_array().map(Vec::len), Some(1));
        let unscanned = read("import.summary", json!({"importId": id + 1_000}));
        assert!(unscanned["result"]["summary"].is_null(), "{unscanned}");

        let confirmed = write("import.confirm", json!({"importId": id}));
        assert!(confirmed["error"].is_null(), "{confirmed}");
        let done = status_past(id, &["scanned", "running"]);
        assert_eq!(done["result"]["state"], "done", "{done}");
        assert_eq!(done["result"]["stored"], 2, "{done}");
        assert_eq!(rows(), 2);

        let result = read("import.result", json!({"importId": id}));
        let result = &result["result"]["result"];
        assert_eq!(result["state"], "done", "{result}");
        assert_eq!(result["stored"], 2, "{result}");
        assert_eq!(result["runId"], status(id)["result"]["runId"], "{result}");
        let by_run = read("import.result", json!({"runId": result["runId"]}));
        assert_eq!(by_run["result"]["result"], *result, "{by_run}");
        let unscanned = read("import.result", json!({"importId": id + 1_000}));
        assert!(unscanned["result"]["result"].is_null(), "{unscanned}");
        let page = read(
            "import.resultPage",
            json!({"importId": id, "filter": "stored", "offset": 0, "limit": 10}),
        );
        assert_eq!(
            page["result"]["entries"].as_array().map(Vec::len),
            Some(2),
            "{page}"
        );

        let unknown = status(id + 1_000);
        assert_eq!(unknown["result"]["state"], "idle", "{unknown}");
        assert_eq!(unknown["result"]["stored"], 0, "{unknown}");
    }

    fn stored_names() -> Vec<String> {
        crate::persistence::read_pool::with_read_conn(|conn| {
            let mut names: Vec<String> = conn
                .prepare(
                    "SELECT json_extract(raw, '$.name') FROM activity_bodies
                     WHERE activity_id LIKE 'src-file-%'",
                )
                .unwrap()
                .query_map([], |row| row.get(0))
                .unwrap()
                .map(Result::unwrap)
                .collect();
            names.sort();
            names
        })
        .expect("the engine is open")
    }

    /// Scenario: a page sends a dropped export folder bundled as one zip: an
    /// `activities.csv` naming two rides beside the folder of rides it lists.
    ///
    /// Expected behaviour: the scan reads the index inside the folder, and
    /// after the confirm both rides are stored under the names it gives them.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_dropped_export_folder_is_stored_under_the_names_its_index_gives() {
        let _serial = crate::test_globals::serial_global_state();
        let _dir = crate::test_globals::init_global_engine("link_import_index.db");
        let csv = "Activity ID,Activity Date,Activity Name,Activity Type,Activity Description,Filename\n\
                   1,x,Quarry circuit,Ride,,activities/1.fit\n\
                   2,x,Harbour loop,Run,,activities/2.fit\n";
        let archive = zip_of(&[
            ("export/activities.csv", csv.as_bytes().to_vec()),
            ("export/activities/1.fit", ride_at(0)),
            ("export/activities/2.fit", ride_at(7_200)),
        ]);

        let id = send_and_commit("import.zip", &archive);
        let scanned = status_past(id, &["receiving", "scanning"]);
        assert_eq!(scanned["result"]["state"], "scanned", "{scanned}");
        let confirmed = write("import.confirm", json!({"importId": id}));
        assert!(confirmed["error"].is_null(), "{confirmed}");
        let done = status_past(id, &["scanned", "running"]);
        assert_eq!(done["result"]["stored"], 2, "{done}");

        assert_eq!(stored_names(), vec!["Harbour loop", "Quarry circuit"]);
    }

    /// Scenario: a page sends a library export, the zip the phone writes of
    /// its whole library, under a name that says nothing of it.
    ///
    /// Expected behaviour: the commit restores it as a library export, as an
    /// export picked on the phone is, rather than scanning its rides as loose
    /// files: the status reads done with both of its rides stored, and the
    /// archive is deleted.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_library_export_sent_over_the_link_is_restored_as_one() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = crate::test_globals::init_global_engine("link_import_library.db");
        let made = tempfile::TempDir::new().unwrap();
        let export = crate::persistence::library_export_tests::export(
            &crate::persistence::library_export_tests::seeded(),
            made.path(),
            "library.zip",
            crate::persistence::library_export_tests::all(),
        );
        let archive = std::fs::read(export).unwrap();
        crate::net::sync::give_credentials("none", String::new(), String::new()).unwrap();

        link_page(&["read", "import", "edit"]);

        let id = send_and_commit("import.zip", &archive);
        let done = status_past(id, &["receiving", "scanning", "running"]);
        crate::net::sync::clear_test_credentials();

        assert_eq!(done["result"]["state"], "done", "{done}");
        assert_eq!(done["result"]["stored"], 2, "{done}");
        let listed = changes_listed();
        assert_eq!(listed.len(), 1, "the restore is listed once: {listed:?}");
        assert_eq!(listed[0].method, "import.commit");
        let left = std::fs::read_dir(dir.path().join(crate::remote::import::IMPORTS))
            .map(|entries| entries.count())
            .unwrap_or(0);
        assert_eq!(left, 0, "the archive is deleted");
    }

    /// Scenario: a page holding import without edit sends a library export, whose record
    /// changes the athlete's units.
    ///
    /// Expected behaviour: the commit is refused naming the edit right, the setting is
    /// unchanged and nothing is listed under the page.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_library_export_needs_the_edit_right_beside_import() {
        let _serial = crate::test_globals::serial_global_state();
        let _dir = crate::test_globals::init_global_engine("link_import_library_scope.db");
        let made = tempfile::TempDir::new().unwrap();
        let export = crate::persistence::library_export_tests::export(
            &crate::persistence::library_export_tests::seeded(),
            made.path(),
            "library.zip",
            crate::persistence::library_export_tests::all(),
        );
        let archive = std::fs::read(export).unwrap();
        link_page(&["read", "import"]);
        let before = crate::persistence::settings_conn::with_settings_conn(|conn| {
            crate::persistence::settings::setting_from(conn, "veloq-unit-preference")
        })
        .expect("the engine is open")
        .expect("the setting");

        let begun = write(
            "import.begin",
            json!({"name": "import.zip", "size": archive.len(), "sha256": hex_of(&archive)}),
        );
        let id = begun["result"]["importId"].as_u64().expect("an import id");
        for (seq, piece) in archive
            .chunks(crate::remote::import::MAX_PAYLOAD)
            .enumerate()
        {
            crate::remote::import::frame(PAGE, &frame(id as u32, seq as u32, piece));
        }
        let committed = write("import.commit", json!({"importId": id}));

        let error = committed["error"].as_str().unwrap_or_default();
        assert!(error.contains("edit"), "{committed}");
        assert!(changes_listed().is_empty());
        let after = crate::persistence::settings_conn::with_settings_conn(|conn| {
            crate::persistence::settings::setting_from(conn, "veloq-unit-preference")
        })
        .expect("the engine is open")
        .expect("the setting");
        assert_eq!(after, before);
    }

    /// Scenario: the athlete cancels an import the phone has scanned and not
    /// stored, then the page asks to confirm it anyway.
    ///
    /// Expected behaviour: the cancel leaves the library as it was and deletes
    /// the archive, the status of that id answers idle, and the confirm is
    /// refused.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_cancelled_scan_is_never_stored() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = crate::test_globals::init_global_engine("link_import_cancel.db");
        let archive = zip_of(&[("one.fit", ride_at(0))]);

        let id = send_and_commit("rides.zip", &archive);
        let scanned = status_past(id, &["receiving", "scanning"]);
        assert_eq!(scanned["result"]["state"], "scanned", "{scanned}");

        let cancelled = write("import.cancel", json!({"importId": id}));
        assert!(cancelled["error"].is_null(), "{cancelled}");
        assert_eq!(status(id)["result"]["state"], "idle");
        let refused = write("import.confirm", json!({"importId": id}));
        assert!(refused["error"].is_string(), "{refused}");
        assert_eq!(rows(), 0);
        let left = std::fs::read_dir(dir.path().join(crate::remote::import::IMPORTS))
            .map(|entries| entries.count())
            .unwrap_or(0);
        assert_eq!(left, 0, "the archive is deleted");
    }
}
