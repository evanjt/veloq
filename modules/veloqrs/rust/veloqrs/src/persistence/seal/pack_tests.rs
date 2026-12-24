//! Scenario: an athlete's rides are sealed into one object per calendar month,
//! with a sealed manifest naming them, and a later release must read every
//! pack an earlier one wrote.
//!
//! Expected behaviour: each version's fixture pack and manifest open under the
//! fixed data key to the fixed rides and listing, the writer still produces the
//! fixture's bytes, and a wrong key, a changed byte, a pack of another kind or a
//! pack that contradicts the manifest naming it is refused with no rides.

use std::io::Cursor;
use std::path::Path;

use super::super::tests::{Counter, Stream, cheap_sealing, fixtures, read, text, unhex};
use super::*;
use crate::persistence::seal::{
    Encoding, KDF_M_KIB, KDF_P, KDF_T, KdfAlg, KdfParams, open_with_dek,
};

fn month(text: &str) -> Month {
    text.parse().unwrap()
}

/// The key a fixture writer holds: the data key, its id and the derivation the
/// key file's wraps share. A pack carries none of the wraps.
fn fixed_sealing(dir: &Path) -> Sealing {
    Sealing {
        dek: Dek::from_bytes(unhex(&text(dir, "dek.hex")).try_into().unwrap()),
        key_id: unhex(&text(dir, "key_id.hex")).try_into().unwrap(),
        kdf: KdfParams {
            alg: KdfAlg::Argon2id,
            version: 19,
            m_kib: KDF_M_KIB,
            t: KDF_T,
            p: KDF_P,
            salt: unhex(&text(dir, "salt.hex")).try_into().unwrap(),
        },
        wraps: Vec::new(),
    }
}

#[derive(Deserialize)]
struct FixtureRide {
    key: String,
    source: String,
    start: String,
    kinds: Vec<EntryKind>,
}

fn fixture_rides(dir: &Path) -> Vec<PackRide> {
    let listed: Vec<FixtureRide> = serde_json::from_slice(&read(dir, "rides.json")).unwrap();
    listed
        .into_iter()
        .map(|ride| PackRide {
            entries: ride
                .kinds
                .iter()
                .map(|kind| RideEntry {
                    kind: *kind,
                    bytes: unhex(&text(
                        &dir.join("entries").join(&ride.key),
                        &format!("{}.hex", kind.file_name()),
                    )),
                    source: None,
                })
                .collect(),
            key: ride.key,
            source: ride.source,
            start: ride.start,
            kept_at: None,
        })
        .collect()
}

/// Every version directory under `tests/fixtures/sealed` named `pack-v<N>`
/// holds the fixed key, the randomness a writer drew, two rides, the pack and
/// the manifest they produce. A release that adds a version adds its directory
/// and never edits an older one. Only the current writer is run again: the
/// reader of every version stays in the tree.
#[test]
fn sealed_pack_vectors_from_every_version_open() {
    let mut versions = Vec::new();
    for entry in std::fs::read_dir(fixtures()).unwrap() {
        let dir = entry.unwrap().path();
        let Some(version) = dir
            .file_name()
            .and_then(|n| n.to_str())
            .and_then(|n| n.strip_prefix("pack-v"))
            .and_then(|v| v.parse::<u16>().ok())
        else {
            continue;
        };
        versions.push(version);

        let sealing = fixed_sealing(&dir);
        let rides = fixture_rides(&dir);
        let when = month(&text(&dir, "month.txt"));
        let pack_bytes = read(&dir, "pack.sealed");
        let manifest_bytes = read(&dir, "manifest.sealed");
        let listing: Vec<ManifestPack> =
            serde_json::from_slice(&read(&dir, "manifest.json")).unwrap();

        let header = crate::persistence::seal::header(&pack_bytes).unwrap();
        assert_eq!(header.kind, Kind::Pack, "v{version}");
        assert_eq!(header.payload.encoding, Encoding::PackZip, "v{version}");
        assert!(header.wraps.is_empty(), "v{version} pack carries a wrap");
        let header = crate::persistence::seal::header(&manifest_bytes).unwrap();
        assert_eq!(header.kind, Kind::Manifest, "v{version}");
        assert_eq!(
            header.payload.encoding,
            Encoding::ManifestJson,
            "v{version}"
        );

        let pack = read_pack(&pack_bytes, &sealing.dek)
            .unwrap_or_else(|e| panic!("v{version} pack does not open: {e}"));
        assert_eq!(pack.month, when, "v{version}");
        assert_eq!(pack.key_id, sealing.key_id, "v{version}");
        assert_eq!(pack.rides, rides, "v{version}");

        let manifest = read_manifest(&manifest_bytes, &sealing.dek)
            .unwrap_or_else(|e| panic!("v{version} manifest does not open: {e}"));
        assert_eq!(manifest.packs, listing, "v{version}");
        manifest.packs[0]
            .verify_pack(&pack, pack_bytes.len() as u64)
            .unwrap_or_else(|e| panic!("v{version} manifest does not name its pack: {e}"));
        assert_eq!(
            manifest.packs[0].name,
            pack_name(&sealing.key_id, when),
            "v{version}"
        );

        if version == PACK_FORMAT_VERSION {
            let nonces = unhex(&text(&dir, "nonces.hex"));
            let written = write_pack(
                when,
                &rides,
                &sealing,
                &mut Stream::new(nonces[..12].to_vec()),
            )
            .unwrap();
            assert!(
                written == pack_bytes,
                "the writer no longer produces the v{version} pack's bytes"
            );
            let written = write_manifest(
                &listing,
                &sealing,
                &mut Stream::new(nonces[12..24].to_vec()),
            )
            .unwrap();
            assert!(
                written == manifest_bytes,
                "the writer no longer produces the v{version} manifest's bytes"
            );
        }
    }
    assert!(
        versions.contains(&PACK_FORMAT_VERSION),
        "the fixture for the current pack version is missing: {versions:?}"
    );
}

fn ride(key: &str, entries: &[(EntryKind, &[u8])]) -> PackRide {
    PackRide {
        key: key.to_string(),
        source: "device".to_string(),
        start: "2026-03-04T06:30:00Z".to_string(),
        kept_at: None,
        entries: entries
            .iter()
            .map(|(kind, bytes)| RideEntry {
                kind: *kind,
                bytes: bytes.to_vec(),
                source: None,
            })
            .collect(),
    }
}

fn two_rides() -> Vec<PackRide> {
    vec![
        ride(
            "ride-one",
            &[
                (EntryKind::OriginalFit, b"first original"),
                (EntryKind::StreamsBin, b"first streams"),
            ],
        ),
        ride("ride-two", &[(EntryKind::OriginalFit, b"second original")]),
    ]
}

fn keyfile() -> Sealing {
    cheap_sealing(b"1234")
}

fn sealed_pack(rides: &[PackRide], sealing: &Sealing) -> Vec<u8> {
    write_pack(month("2026-03"), rides, sealing, &mut Counter(100)).unwrap()
}

#[test]
fn a_pack_round_trips_with_the_rides_in_the_order_written() {
    let sealing = keyfile();
    let rides = two_rides();
    let pack = read_pack(&sealed_pack(&rides, &sealing), &sealing.dek).unwrap();
    assert_eq!(pack.rides, rides);
    assert_eq!(pack.month, month("2026-03"));
    assert_eq!(pack.key_id, sealing.key_id);
}

#[test]
fn a_pack_is_sealed_with_no_wrap_even_when_the_key_file_has_them() {
    let sealing = keyfile();
    assert!(!sealing.wraps.is_empty());
    let bytes = sealed_pack(&two_rides(), &sealing);
    assert!(
        crate::persistence::seal::header(&bytes)
            .unwrap()
            .wraps
            .is_empty()
    );
}

#[test]
fn the_writer_refuses_a_pack_of_no_rides() {
    assert!(matches!(
        write_pack(month("2026-03"), &[], &keyfile(), &mut Counter(1)),
        Err(PackError::Invalid(_))
    ));
}

#[test]
fn already_compressed_entries_are_stored_and_the_rest_deflated() {
    let sealing = keyfile();
    let bytes = sealed_pack(&two_rides(), &sealing);
    let plaintext = open_with_dek(&bytes, sealing.dek.clone())
        .unwrap()
        .plaintext;
    let mut zip = zip::ZipArchive::new(Cursor::new(plaintext)).unwrap();
    for (name, method) in [
        ("pack.json", zip::CompressionMethod::Deflated),
        ("ride-one/original.fit", zip::CompressionMethod::Deflated),
        ("ride-one/streams.bin", zip::CompressionMethod::Stored),
        ("ride-two/original.fit", zip::CompressionMethod::Deflated),
    ] {
        assert_eq!(zip.by_name(name).unwrap().compression(), method, "{name}");
    }
}

#[test]
fn a_wrong_data_key_opens_no_rides() {
    let sealing = keyfile();
    let bytes = sealed_pack(&two_rides(), &sealing);
    let wrong = Dek::from_bytes([9; 32]);
    assert_eq!(
        read_pack(&bytes, &wrong).unwrap_err(),
        PackError::Seal(SealError::Damaged)
    );
}

#[test]
fn a_manifest_round_trips_and_may_list_no_packs() {
    let sealing = keyfile();
    let empty = write_manifest(&[], &sealing, &mut Counter(3)).unwrap();
    assert_eq!(
        read_manifest(&empty, &sealing.dek).unwrap().packs,
        Vec::new()
    );

    let packs = vec![
        ManifestPack::new(
            &sealing.key_id,
            month("2026-02"),
            vec!["a".into(), "b".into()],
            900,
        ),
        ManifestPack::new(&sealing.key_id, month("2026-03"), vec!["c".into()], 400),
    ];
    let bytes = write_manifest(&packs, &sealing, &mut Counter(4)).unwrap();
    let manifest = read_manifest(&bytes, &sealing.dek).unwrap();
    assert_eq!(manifest.packs, packs);
    assert_eq!(manifest.key_id, sealing.key_id);
    assert_eq!(packs[0].rides, 2);
}

#[test]
fn a_wrong_data_key_opens_no_manifest() {
    let sealing = keyfile();
    let bytes = write_manifest(&[], &sealing, &mut Counter(4)).unwrap();
    assert_eq!(
        read_manifest(&bytes, &Dek::from_bytes([9; 32])).unwrap_err(),
        PackError::Seal(SealError::Damaged)
    );
}

#[test]
fn object_names_are_distinct_from_a_record_zips_and_follow_the_key_id() {
    let id = [0x10, 0x15, 0x1a, 0x1f, 0x24, 0x29, 0x2e, 0x33];
    assert_eq!(
        pack_name(&id, month("2026-03")),
        "veloq-pack-cakruhzefexdg-2026-03.sealed"
    );
    assert_eq!(
        manifest_name(&id),
        "veloq-packs-cakruhzefexdg.manifest.sealed"
    );
    let other = [0u8; 8];
    assert_eq!(
        manifest_name(&other),
        "veloq-packs-aaaaaaaaaaaaa.manifest.sealed"
    );
}

#[test]
fn a_month_is_four_digit_year_dash_two_digit_month() {
    assert_eq!(String::from(month("2026-03")), "2026-03");
    assert!(month("2026-03") < month("2026-12"));
    assert!(month("2025-12") < month("2026-01"));
    for bad in [
        "",
        "2026-3",
        "26-03",
        "2026-13",
        "2026-00",
        " 2026-03",
        "2026-03 ",
        "2026/03",
        "2026-03-01",
        "20260-3",
        "+026-03",
        "2026-+3",
        "abcd-ef",
    ] {
        assert!(bad.parse::<Month>().is_err(), "{bad:?}");
    }
}

#[test]
fn a_zip_entry_is_read_back_whole_whatever_its_size() {
    let sealing = keyfile();
    let big = vec![7u8; 300_000];
    let rides = [ride(
        "ride-one",
        &[(EntryKind::StreamsBin, &big), (EntryKind::OriginalFit, &[])],
    )];
    let pack = read_pack(&sealed_pack(&rides, &sealing), &sealing.dek).unwrap();
    assert_eq!(pack.rides[0].entries[0].bytes, big);
    assert!(pack.rides[0].entries[1].bytes.is_empty());
}

/// Expected behaviour: a ride listing no entry, or one kind twice, is refused
/// with the error that names the ride, and a ride with distinct kinds passes.
#[test]
fn a_ride_with_no_entry_or_a_repeated_kind_is_refused_by_name() {
    let refusal = |kinds: &[EntryKind]| match check_kinds("alpha", kinds) {
        Err(PackError::Invalid(message)) => message,
        other => panic!("not refused: {other:?}"),
    };
    assert_eq!(refusal(&[]), "ride alpha has no entry");
    assert!(
        refusal(&[EntryKind::OriginalFit, EntryKind::OriginalFit]).contains("twice"),
        "a repeated kind"
    );
    assert!(check_kinds("alpha", &[EntryKind::OriginalFit, EntryKind::StreamsBin]).is_ok());
}

/// Scenario: a manifest written with an activity object listed beside its packs
/// is read by a later release, which must find the object the fixture holds.
///
/// Expected behaviour: the manifest opens under the data key to the activity
/// object named for that key and of the fixture's length, and the writer seals
/// it to the same bytes.
#[test]
fn the_manifest_vector_lists_the_activity_object_it_names() {
    let dir = fixtures().join("manifest-activity-v1");
    let sealing = fixed_sealing(&dir);
    let manifest_bytes = read(&dir, "manifest.sealed");
    let activity = read(&fixtures().join("activity-v1"), "activity.sealed");
    let manifest = read_manifest(&manifest_bytes, &sealing.dek)
        .unwrap_or_else(|e| panic!("the manifest fixture does not open: {e}"));
    assert!(manifest.packs.is_empty());
    let object = ManifestObject {
        name: activity_name(&sealing.key_id),
        bytes: activity.len() as u64,
    };
    assert_eq!(manifest.activity, Some(object.clone()));
    let nonces = unhex(&text(&dir, "nonces.hex"));
    let written =
        write_manifest_with(&[], Some(&object), &sealing, &mut Stream::new(nonces)).unwrap();
    assert!(
        written == manifest_bytes,
        "the writer no longer produces the manifest fixture's bytes"
    );
}

/// Scenario: a listing names each file beside a ride's original, and a reader
/// turns the name back into the kind that wrote it.
///
/// Expected behaviour: every extra kind reads back from its own file name, at
/// every number, and a name that is not one of those files reads as none.
#[test]
fn every_extra_kind_reads_back_from_the_name_it_is_written_under() {
    for format in ["fit", "gpx", "tcx", "health"] {
        for n in [1, 2, 300] {
            let kind = EntryKind::extra_of_format(format, n).unwrap();
            assert_eq!(EntryKind::extra_named(&kind.file_name()), Some(kind));
        }
    }
    assert_eq!(EntryKind::extra_named("original.health.json"), None);
    assert_eq!(EntryKind::extra_named("original.health"), None);
    assert_eq!(EntryKind::extra_named("original-2.bin"), None);
    assert_eq!(EntryKind::extra_named("original-x.fit"), None);
    assert_eq!(EntryKind::extra_named("streams.bin"), None);
}
