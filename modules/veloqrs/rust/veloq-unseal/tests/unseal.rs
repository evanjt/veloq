//! Scenario: an athlete holds a carrier folder, or the encrypted export zip, and
//! a recovery key, and no copy of the app.
//!
//! Expected behaviour: every ride comes out as the file the pack holds for it, byte
//! for byte, the record comes out as readable JSON, and a wrong key, a damaged
//! pack or a pack the manifest does not describe writes nothing it cannot vouch
//! for and says so.

use std::collections::BTreeMap;
use std::io::Write;
use std::path::{Path, PathBuf};

use veloq_unseal::seal::pack::{
    EntryKind, ManifestPack, Month, PackRide, RideEntry, manifest_name, pack_name, write_manifest,
    write_pack,
};
use veloq_unseal::seal::{
    KDF_M_KIB, KDF_P, KDF_T, KdfAlg, KdfParams, Kind, Randomness, SealError, Sealing,
    make_backup_key_with, seal,
};
use veloq_unseal::unseal;

const RECOVERY: &str = "ABCD-EFGH-JKLM-NPQR-STUV-WX";

fn fixtures() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../veloqrs/tests/fixtures/sealed/pack-v1")
}

fn hex(name: &str) -> Vec<u8> {
    let text = std::fs::read_to_string(fixtures().join(name)).unwrap();
    let text = text.trim();
    (0..text.len())
        .step_by(2)
        .map(|at| u8::from_str_radix(&text[at..at + 2], 16).unwrap())
        .collect()
}

/// The data key bytes first, then the key id, then a counter for whatever else
/// a writer draws.
struct Drawn {
    queued: Vec<u8>,
    counter: u8,
}

impl Randomness for Drawn {
    fn fill(&mut self, out: &mut [u8]) -> Result<(), SealError> {
        for byte in out {
            *byte = if self.queued.is_empty() {
                self.counter = self.counter.wrapping_add(1);
                self.counter
            } else {
                self.queued.remove(0)
            };
        }
        Ok(())
    }
}

/// The key the fixture pack was sealed under, with a recovery wrap on it.
fn fixture_sealing() -> Sealing {
    let mut queued = hex("dek.hex");
    queued.extend(hex("key_id.hex"));
    let kdf = KdfParams {
        alg: KdfAlg::Argon2id,
        version: 19,
        m_kib: KDF_M_KIB,
        t: KDF_T,
        p: KDF_P,
        salt: hex("salt.hex").try_into().unwrap(),
    };
    let mut rng = Drawn { queued, counter: 0 };
    make_backup_key_with(kdf, RECOVERY, None, &mut rng).unwrap()
}

fn record(sealing: &Sealing) -> Vec<u8> {
    let mut zip = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    zip.start_file("record.json", zip::write::SimpleFileOptions::default())
        .unwrap();
    zip.write_all(br#"{"settings":{"units":"metric"}}"#)
        .unwrap();
    let plain = zip.finish().unwrap().into_inner();
    seal(
        &plain,
        Kind::Record,
        sealing,
        &mut Drawn {
            queued: vec![],
            counter: 100,
        },
    )
    .unwrap()
}

fn entry(name: &str) -> Vec<u8> {
    hex(&format!("entries/{name}.hex"))
}

/// A carrier folder: the fixture's pack and manifest and a record sealed under
/// the same key.
fn carrier(dir: &Path) {
    let sealing = fixture_sealing();
    let key_id = sealing.key_id;
    let month: Month = "2026-03".parse().unwrap();
    std::fs::write(dir.join("veloq-record.sealed"), record(&sealing)).unwrap();
    std::fs::write(
        dir.join(pack_name(&key_id, month)),
        std::fs::read(fixtures().join("pack.sealed")).unwrap(),
    )
    .unwrap();
    std::fs::write(
        dir.join(manifest_name(&key_id)),
        std::fs::read(fixtures().join("manifest.sealed")).unwrap(),
    )
    .unwrap();
}

fn written(out: &Path) -> BTreeMap<String, Vec<u8>> {
    std::fs::read_dir(out)
        .unwrap()
        .map(|e| e.unwrap())
        .map(|e| {
            (
                e.file_name().to_string_lossy().into_owned(),
                std::fs::read(e.path()).unwrap(),
            )
        })
        .collect()
}

#[test]
fn a_carrier_folder_gives_every_ride_back_byte_for_byte() {
    let carrier_dir = tempfile::tempdir().unwrap();
    let out = tempfile::tempdir().unwrap();
    carrier(carrier_dir.path());

    let report = unseal(carrier_dir.path(), RECOVERY, out.path()).unwrap();

    let files = written(out.path());
    assert_eq!(
        files.keys().map(String::as_str).collect::<Vec<_>>(),
        ["record.json", "ride-alpha.fit", "ride-beta.fit"]
    );
    assert_eq!(files["ride-alpha.fit"], entry("ride-alpha/original.fit"));
    assert_eq!(files["ride-beta.fit"], entry("ride-beta/original.fit"));
    assert_eq!(files["record.json"], br#"{"settings":{"units":"metric"}}"#);
    assert_eq!(report.rides_written, 2);
    assert!(report.problems.is_empty(), "{:?}", report.problems);
}

#[test]
fn the_typed_key_is_read_as_the_app_reads_it() {
    let carrier_dir = tempfile::tempdir().unwrap();
    let out = tempfile::tempdir().unwrap();
    carrier(carrier_dir.path());

    unseal(carrier_dir.path(), "abcdefghjklmnpqrstuvwx", out.path()).unwrap();
    std::fs::remove_dir_all(out.path()).unwrap();
    unseal(
        carrier_dir.path(),
        "abcd efgh jklm npqr stuv wx",
        out.path(),
    )
    .unwrap();
    assert_eq!(written(out.path()).len(), 3);
}

#[test]
fn a_wrong_key_writes_nothing() {
    let carrier_dir = tempfile::tempdir().unwrap();
    let out = tempfile::tempdir().unwrap();
    carrier(carrier_dir.path());

    unseal(
        carrier_dir.path(),
        "AAAA-AAAA-AAAA-AAAA-AAAA-AA",
        out.path(),
    )
    .unwrap_err();
    assert!(written(out.path()).is_empty());
}

#[test]
fn a_folder_with_no_record_is_refused_because_the_key_wrap_lives_there() {
    let carrier_dir = tempfile::tempdir().unwrap();
    let out = tempfile::tempdir().unwrap();
    carrier(carrier_dir.path());
    std::fs::remove_file(carrier_dir.path().join("veloq-record.sealed")).unwrap();

    let error = unseal(carrier_dir.path(), RECOVERY, out.path()).unwrap_err();
    assert!(error.to_string().contains("record"), "{error}");
    assert!(written(out.path()).is_empty());
}

#[test]
fn a_ride_with_no_original_comes_out_as_the_fit_file_built_from_its_rows() {
    let sealing = fixture_sealing();
    let carrier_dir = tempfile::tempdir().unwrap();
    let out = tempfile::tempdir().unwrap();
    let month: Month = "2026-04".parse().unwrap();
    let rides = vec![
        PackRide {
            key: "ride-gamma".into(),
            source: "device".into(),
            start: "2026-04-02T06:00:00Z".into(),
            kept_at: None,
            entries: vec![
                RideEntry {
                    kind: EntryKind::StreamsBin,
                    bytes: b"rows".to_vec(),
                    source: None,
                },
                RideEntry {
                    kind: EntryKind::ActivityFit,
                    bytes: b"built fit".to_vec(),
                    source: None,
                },
            ],
        },
        PackRide {
            key: "ride-delta".into(),
            source: "device".into(),
            start: "2026-04-03T06:00:00Z".into(),
            kept_at: None,
            entries: vec![RideEntry {
                kind: EntryKind::StreamsBin,
                bytes: b"rows only".to_vec(),
                source: None,
            }],
        },
    ];
    let mut rng = Drawn {
        queued: vec![],
        counter: 40,
    };
    let pack = write_pack(month, &rides, &sealing, &mut rng).unwrap();
    let listing = vec![ManifestPack::new(
        &sealing.key_id,
        month,
        vec!["ride-gamma".into(), "ride-delta".into()],
        pack.len() as u64,
    )];
    std::fs::write(
        carrier_dir.path().join("veloq-record.sealed"),
        record(&sealing),
    )
    .unwrap();
    std::fs::write(
        carrier_dir.path().join(pack_name(&sealing.key_id, month)),
        &pack,
    )
    .unwrap();
    std::fs::write(
        carrier_dir.path().join(manifest_name(&sealing.key_id)),
        write_manifest(&listing, &sealing, &mut rng).unwrap(),
    )
    .unwrap();

    let report = unseal(carrier_dir.path(), RECOVERY, out.path()).unwrap();

    let files = written(out.path());
    assert_eq!(files["ride-gamma.fit"], b"built fit");
    assert!(!files.contains_key("ride-delta.fit"));
    assert_eq!(report.rides_written, 1);
    assert_eq!(report.rides_without_fit, ["ride-delta"]);
}

/// A carrier folder holding one pack of `rides` for `month`, with the record and
/// a manifest that lists the pack, all sealed under the fixture key.
fn carrier_of_rides(dir: &Path, month: Month, rides: &[PackRide]) {
    let sealing = fixture_sealing();
    let mut rng = Drawn {
        queued: vec![],
        counter: 40,
    };
    let pack = write_pack(month, rides, &sealing, &mut rng).unwrap();
    let names: Vec<String> = rides.iter().map(|ride| ride.key.clone()).collect();
    let listing = vec![ManifestPack::new(
        &sealing.key_id,
        month,
        names,
        pack.len() as u64,
    )];
    std::fs::write(dir.join("veloq-record.sealed"), record(&sealing)).unwrap();
    std::fs::write(dir.join(pack_name(&sealing.key_id, month)), &pack).unwrap();
    std::fs::write(
        dir.join(manifest_name(&sealing.key_id)),
        write_manifest(&listing, &sealing, &mut rng).unwrap(),
    )
    .unwrap();
}

#[test]
fn a_gpx_original_comes_out_as_a_gpx_file_beside_its_fit_extra() {
    let carrier_dir = tempfile::tempdir().unwrap();
    let out = tempfile::tempdir().unwrap();
    let month: Month = "2026-05".parse().unwrap();
    let rides = vec![PackRide {
        key: "ride-epsilon".into(),
        source: "import".into(),
        start: "2026-05-01T06:00:00Z".into(),
        kept_at: None,
        entries: vec![
            RideEntry {
                kind: EntryKind::StreamsBin,
                bytes: b"rows".to_vec(),
                source: None,
            },
            RideEntry {
                kind: EntryKind::OriginalGpx,
                bytes: b"<gpx>recording</gpx>".to_vec(),
                source: None,
            },
            RideEntry {
                kind: EntryKind::ExtraOriginalFit(1),
                bytes: b"extra fit".to_vec(),
                source: Some("device".into()),
            },
        ],
    }];
    carrier_of_rides(carrier_dir.path(), month, &rides);

    let report = unseal(carrier_dir.path(), RECOVERY, out.path()).unwrap();

    let files = written(out.path());
    assert_eq!(files["ride-epsilon.gpx"], b"<gpx>recording</gpx>");
    assert_eq!(files["ride-epsilon-1.fit"], b"extra fit");
    assert!(!files.contains_key("ride-epsilon.fit"));
    assert_eq!(report.rides_written, 1);
    assert!(
        report.rides_without_fit.is_empty(),
        "{:?}",
        report.rides_without_fit
    );
    assert!(report.problems.is_empty(), "{:?}", report.problems);
}

#[test]
fn each_original_keeps_its_extension_and_a_built_fit_is_only_for_a_ride_with_no_original() {
    let carrier_dir = tempfile::tempdir().unwrap();
    let out = tempfile::tempdir().unwrap();
    let month: Month = "2026-06".parse().unwrap();
    let ride = |key: &str, entries: Vec<RideEntry>| PackRide {
        key: key.into(),
        source: "device".into(),
        start: "2026-06-01T06:00:00Z".into(),
        kept_at: None,
        entries,
    };
    let part = |kind: EntryKind, bytes: &[u8]| RideEntry {
        kind,
        bytes: bytes.to_vec(),
        source: None,
    };
    let rides = vec![
        ride(
            "ride-zeta",
            vec![
                part(EntryKind::StreamsBin, b"rows"),
                part(EntryKind::OriginalTcx, b"<TrainingCenterDatabase/>"),
                part(EntryKind::ExtraOriginalTcx(2), b"second tcx"),
                part(EntryKind::ActivityFit, b"built fit"),
            ],
        ),
        ride(
            "ride-eta",
            vec![
                part(EntryKind::StreamsBin, b"rows"),
                part(EntryKind::OriginalHealth, br#"{"sessions":[]}"#),
            ],
        ),
        ride(
            "ride-theta",
            vec![
                part(EntryKind::StreamsBin, b"rows"),
                part(EntryKind::ActivityFit, b"built fit"),
            ],
        ),
    ];
    carrier_of_rides(carrier_dir.path(), month, &rides);

    let report = unseal(carrier_dir.path(), RECOVERY, out.path()).unwrap();

    let files = written(out.path());
    assert_eq!(files["ride-zeta.tcx"], b"<TrainingCenterDatabase/>");
    assert_eq!(files["ride-zeta-2.tcx"], b"second tcx");
    assert!(!files.contains_key("ride-zeta.fit"));
    assert_eq!(files["ride-eta.health.json"], br#"{"sessions":[]}"#);
    assert_eq!(files["ride-theta.fit"], b"built fit");
    assert_eq!(report.rides_written, 3);
    assert!(
        report.rides_without_fit.is_empty(),
        "{:?}",
        report.rides_without_fit
    );
    assert!(report.problems.is_empty(), "{:?}", report.problems);
}

#[test]
fn a_changed_byte_in_a_pack_is_reported_and_the_other_packs_still_come_out() {
    let carrier_dir = tempfile::tempdir().unwrap();
    let out = tempfile::tempdir().unwrap();
    carrier(carrier_dir.path());
    let sealing = fixture_sealing();
    let month: Month = "2026-03".parse().unwrap();
    let path = carrier_dir.path().join(pack_name(&sealing.key_id, month));
    let mut bytes = std::fs::read(&path).unwrap();
    let last = bytes.len() - 1;
    bytes[last] ^= 1;
    std::fs::write(&path, bytes).unwrap();

    let report = unseal(carrier_dir.path(), RECOVERY, out.path()).unwrap();

    assert_eq!(report.rides_written, 0);
    assert!(
        report.problems.iter().any(|p| p.contains("damaged")),
        "{:?}",
        report.problems
    );
    assert!(!written(out.path()).contains_key("ride-alpha.fit"));
    assert!(written(out.path()).contains_key("record.json"));
}

#[test]
fn a_pack_the_manifest_lists_but_the_folder_lacks_is_named() {
    let carrier_dir = tempfile::tempdir().unwrap();
    let out = tempfile::tempdir().unwrap();
    carrier(carrier_dir.path());
    let sealing = fixture_sealing();
    let month: Month = "2026-03".parse().unwrap();
    std::fs::remove_file(carrier_dir.path().join(pack_name(&sealing.key_id, month))).unwrap();

    let report = unseal(carrier_dir.path(), RECOVERY, out.path()).unwrap();

    assert_eq!(report.rides_written, 0);
    assert!(
        report
            .problems
            .iter()
            .any(|p| p.contains(&pack_name(&sealing.key_id, month))),
        "{:?}",
        report.problems
    );
}

#[test]
fn the_encrypted_export_zip_opens_the_same_as_the_folder() {
    let carrier_dir = tempfile::tempdir().unwrap();
    let scratch = tempfile::tempdir().unwrap();
    let out = tempfile::tempdir().unwrap();
    carrier(carrier_dir.path());
    let archive = scratch.path().join("veloq-export.sealed.zip");
    let mut zip = zip::ZipWriter::new(std::fs::File::create(&archive).unwrap());
    let stored =
        zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    for item in std::fs::read_dir(carrier_dir.path()).unwrap() {
        let item = item.unwrap();
        zip.start_file(item.file_name().to_string_lossy(), stored)
            .unwrap();
        zip.write_all(&std::fs::read(item.path()).unwrap()).unwrap();
    }
    zip.finish().unwrap();

    let report = unseal(&archive, RECOVERY, out.path()).unwrap();

    assert_eq!(report.rides_written, 2);
    assert_eq!(
        written(out.path())["ride-beta.fit"],
        entry("ride-beta/original.fit")
    );
}

#[test]
fn the_binary_reads_the_key_from_the_environment_and_exits_zero() {
    let carrier_dir = tempfile::tempdir().unwrap();
    let out = tempfile::tempdir().unwrap();
    carrier(carrier_dir.path());

    let status = std::process::Command::new(env!("CARGO_BIN_EXE_veloq-unseal"))
        .arg(carrier_dir.path())
        .arg(out.path())
        .env("VELOQ_RECOVERY_KEY", RECOVERY)
        .status()
        .unwrap();

    assert!(status.success());
    assert_eq!(written(out.path()).len(), 3);
}

#[test]
fn the_binary_exits_nonzero_on_a_wrong_key() {
    let carrier_dir = tempfile::tempdir().unwrap();
    let out = tempfile::tempdir().unwrap();
    carrier(carrier_dir.path());

    let status = std::process::Command::new(env!("CARGO_BIN_EXE_veloq-unseal"))
        .arg(carrier_dir.path())
        .arg(out.path())
        .env("VELOQ_RECOVERY_KEY", "AAAA-AAAA-AAAA-AAAA-AAAA-AA")
        .status()
        .unwrap();

    assert!(!status.success());
}

/// A record zip holding `json` as `record.json`.
fn record_zip(json: &[u8]) -> Vec<u8> {
    let mut zip = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    zip.start_file("record.json", zip::write::SimpleFileOptions::default())
        .unwrap();
    zip.write_all(json).unwrap();
    zip.finish().unwrap().into_inner()
}

#[test]
fn the_activity_object_the_manifest_lists_comes_out_beside_the_record() {
    use veloq_unseal::seal::pack::{
        ManifestObject, activity_name, read_manifest, write_manifest_with,
    };
    let sealing = fixture_sealing();
    let carrier_dir = tempfile::tempdir().unwrap();
    let out = tempfile::tempdir().unwrap();
    carrier(carrier_dir.path());
    let rows = br#"{"entries":[{"table":"strength_sessions","values":{"id":"lift"}}]}"#;
    let bare = Sealing {
        wraps: Vec::new(),
        ..sealing.clone()
    };
    let mut rng = Drawn {
        queued: vec![],
        counter: 160,
    };
    let activity = seal(&record_zip(rows), Kind::Activity, &bare, &mut rng).unwrap();
    let name = activity_name(&sealing.key_id);
    std::fs::write(carrier_dir.path().join(&name), &activity).unwrap();
    let manifest_path = carrier_dir.path().join(manifest_name(&sealing.key_id));
    let listed = read_manifest(&std::fs::read(&manifest_path).unwrap(), &sealing.dek).unwrap();
    let object = ManifestObject {
        name,
        bytes: activity.len() as u64,
    };
    let manifest = write_manifest_with(&listed.packs, Some(&object), &sealing, &mut rng).unwrap();
    std::fs::write(&manifest_path, manifest).unwrap();

    let report = unseal(carrier_dir.path(), RECOVERY, out.path()).unwrap();

    assert!(report.activity_written);
    assert_eq!(written(out.path())["activity.json"], rows);
    assert!(report.problems.is_empty(), "{:?}", report.problems);

    std::fs::remove_file(carrier_dir.path().join(&object.name)).unwrap();
    std::fs::remove_dir_all(out.path()).unwrap();
    let report = unseal(carrier_dir.path(), RECOVERY, out.path()).unwrap();
    assert!(!report.activity_written);
    assert!(
        report.problems.iter().any(|p| p.contains(&object.name)),
        "{:?}",
        report.problems
    );
}

#[test]
fn the_wellness_object_in_the_folder_comes_out_beside_the_record() {
    use veloq_unseal::seal::pack::wellness_name;
    let sealing = fixture_sealing();
    let carrier_dir = tempfile::tempdir().unwrap();
    let out = tempfile::tempdir().unwrap();
    carrier(carrier_dir.path());
    let rows = br#"{"format":1,"tables":[{"name":"athlete_profile","columns":["id"],"rows":[[{"text":"a"}]]}]}"#;
    let bare = Sealing {
        wraps: Vec::new(),
        ..sealing.clone()
    };
    let mut rng = Drawn {
        queued: vec![],
        counter: 200,
    };
    let wellness = seal(rows, Kind::Wellness, &bare, &mut rng).unwrap();
    let name = wellness_name(&sealing.key_id);
    std::fs::write(carrier_dir.path().join(&name), &wellness).unwrap();

    let report = unseal(carrier_dir.path(), RECOVERY, out.path()).unwrap();

    assert!(report.wellness_written);
    assert_eq!(written(out.path())["wellness.json"], rows);
    assert!(report.problems.is_empty(), "{:?}", report.problems);

    let mut damaged = wellness;
    let last = damaged.len() - 1;
    damaged[last] ^= 1;
    std::fs::write(carrier_dir.path().join(&name), damaged).unwrap();
    std::fs::remove_dir_all(out.path()).unwrap();
    let report = unseal(carrier_dir.path(), RECOVERY, out.path()).unwrap();
    assert!(!report.wellness_written);
    assert!(
        report.problems.iter().any(|p| p.contains(&name)),
        "{:?}",
        report.problems
    );
}

/// A record zip sealed under `sealing`, holding `json` as `record.json`.
fn record_with(sealing: &Sealing, json: &[u8], counter: u8) -> Vec<u8> {
    seal(
        &record_zip(json),
        Kind::Record,
        sealing,
        &mut Drawn {
            queued: vec![],
            counter,
        },
    )
    .unwrap()
}

#[test]
fn the_newest_record_of_a_folder_is_the_one_read() {
    let sealing = fixture_sealing();
    let carrier_dir = tempfile::tempdir().unwrap();
    let out = tempfile::tempdir().unwrap();
    carrier(carrier_dir.path());
    std::fs::remove_file(carrier_dir.path().join("veloq-record.sealed")).unwrap();
    for (name, json) in [
        ("veloq-backup-2026-03-01-080000.sealed", "march"),
        ("veloq-backup-2026-12-01-080000.sealed", "december"),
        ("veloq-backup-2026-06-01-080000.sealed", "june"),
    ] {
        let body = format!(r#"{{"settings":"{json}"}}"#);
        std::fs::write(
            carrier_dir.path().join(name),
            record_with(&sealing, body.as_bytes(), 100),
        )
        .unwrap();
    }

    let report = unseal(carrier_dir.path(), RECOVERY, out.path()).unwrap();

    assert_eq!(
        written(out.path())["record.json"],
        br#"{"settings":"december"}"#
    );
    assert_eq!(report.record_used, "veloq-backup-2026-12-01-080000.sealed");
    assert_eq!(report.records_passed_over, 2);
    assert_eq!(report.rides_written, 2);
    assert!(report.problems.is_empty(), "{:?}", report.problems);
}

#[test]
fn an_older_record_of_another_key_id_does_not_hide_the_newer_library() {
    let sealing = fixture_sealing();
    let carrier_dir = tempfile::tempdir().unwrap();
    let out = tempfile::tempdir().unwrap();
    carrier(carrier_dir.path());
    std::fs::remove_file(carrier_dir.path().join("veloq-record.sealed")).unwrap();
    std::fs::write(
        carrier_dir
            .path()
            .join("veloq-backup-2026-06-01-080000.sealed"),
        record_with(&sealing, br#"{"settings":"new phone"}"#, 100),
    )
    .unwrap();
    let kdf = fixture_sealing().kdf;
    let mut rng = Drawn {
        queued: vec![7; 64],
        counter: 0,
    };
    let other = make_backup_key_with(kdf, RECOVERY, None, &mut rng).unwrap();
    assert_ne!(other.key_id, sealing.key_id);
    std::fs::write(
        carrier_dir
            .path()
            .join("veloq-backup-2026-01-01-080000.sealed"),
        record_with(&other, br#"{"settings":"old phone"}"#, 120),
    )
    .unwrap();

    let report = unseal(carrier_dir.path(), RECOVERY, out.path()).unwrap();

    let files = written(out.path());
    assert_eq!(files["record.json"], br#"{"settings":"new phone"}"#);
    assert_eq!(report.rides_written, 2);
    assert_eq!(report.records_passed_over, 0);
    assert_eq!(report.other_libraries.len(), 1);
    let folder = out.path().join(&report.other_libraries[0]);
    assert_eq!(
        std::fs::read(folder.join("record.json")).unwrap(),
        br#"{"settings":"old phone"}"#
    );
    assert!(report.problems.is_empty(), "{:?}", report.problems);
}
