//! Scenario: an athlete holds a sealed backup written by an earlier release, on
//! a server or a drive, and expects every later release to open it.
//!
//! Expected behaviour: each version's fixture opens with its secret and its
//! recovery key, the writer still produces the fixture's bytes, and a changed
//! byte, a wrong secret or a header from another archive is refused without a
//! panic and without a byte of plaintext.

use std::path::{Path, PathBuf};

use super::*;
use crate::persistence::record_backup::read_record_zip;

/// Randomness that reads a fixed byte string in order, so a seal is repeatable.
pub(super) struct Stream {
    bytes: Vec<u8>,
    at: usize,
}

impl Stream {
    pub(super) fn new(bytes: Vec<u8>) -> Self {
        Self { bytes, at: 0 }
    }
}

impl Randomness for Stream {
    fn fill(&mut self, out: &mut [u8]) -> Result<(), SealError> {
        let end = self.at + out.len();
        assert!(end <= self.bytes.len(), "the fixed randomness ran out");
        out.copy_from_slice(&self.bytes[self.at..end]);
        self.at = end;
        Ok(())
    }
}

/// An endless run of distinct bytes, for tests that need no particular ones.
pub(crate) struct Counter(pub(crate) u8);

impl Randomness for Counter {
    fn fill(&mut self, out: &mut [u8]) -> Result<(), SealError> {
        for byte in out {
            self.0 = self.0.wrapping_add(1);
            *byte = self.0;
        }
        Ok(())
    }
}

pub(super) fn unhex(text: &str) -> Vec<u8> {
    let text = text.trim_end_matches('\n');
    (0..text.len())
        .step_by(2)
        .map(|at| u8::from_str_radix(&text[at..at + 2], 16).unwrap())
        .collect()
}

pub(super) fn fixtures() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/sealed")
}

pub(super) fn read(dir: &Path, name: &str) -> Vec<u8> {
    std::fs::read(dir.join(name)).unwrap_or_else(|e| panic!("{}: {e}", dir.join(name).display()))
}

pub(super) fn text(dir: &Path, name: &str) -> String {
    String::from_utf8(read(dir, name))
        .unwrap()
        .trim_end_matches('\n')
        .to_string()
}

/// A derivation at the format's floor, so a test that seals or opens many
/// archives does not pay the production cost for each.
pub(crate) fn cheap_kdf() -> KdfParams {
    KdfParams {
        alg: KdfAlg::Argon2id,
        version: 19,
        m_kib: 8,
        t: 1,
        p: 1,
        salt: [7; SALT_LEN],
    }
}

pub(crate) fn cheap_sealing(secret: &[u8]) -> Sealing {
    let mut rng = Counter(0);
    let dek = Dek::generate(&mut rng).unwrap();
    let key_id = random::<KEY_ID_LEN>(&mut rng).unwrap();
    let kdf = cheap_kdf();
    let wrap = wrap_dek(&dek, &key_id, WrapBy::Secret, secret, &kdf, &mut rng).unwrap();
    Sealing {
        dek,
        key_id,
        kdf,
        wraps: vec![wrap],
    }
}

/// Every version directory under `tests/fixtures/sealed` holds a fixed secret,
/// a recovery key, the randomness a writer drew, the plaintext and the archive.
/// A release that adds a version adds its directory and never edits an older
/// one. Only the current writer is run again: the reader of every version stays
/// in the tree, so every directory is opened.
#[test]
fn sealed_vectors_from_every_version_open() {
    let mut versions = Vec::new();
    for entry in std::fs::read_dir(fixtures()).unwrap() {
        let dir = entry.unwrap().path();
        let Some(name) = dir.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        let Some(version) = name.strip_prefix('v').and_then(|v| v.parse::<u16>().ok()) else {
            continue;
        };
        versions.push(version);

        let archive = read(&dir, "archive.sealed");
        let plaintext = read(&dir, "plaintext.bin");
        let secret = text(&dir, "secret.txt");
        let recovery = text(&dir, "recovery.txt");
        assert_eq!(
            u16::from_le_bytes([archive[8], archive[9]]),
            version,
            "v{version} holds an archive of another version"
        );

        for (role, by) in [("secret", secret.as_str()), ("recovery", recovery.as_str())] {
            let opened = open(&archive, by.as_bytes())
                .unwrap_or_else(|e| panic!("v{version} does not open with its {role}: {e}"));
            assert_eq!(opened.plaintext, plaintext, "v{version} {role}");
            assert_eq!(opened.kind, Kind::Record, "v{version} {role}");
            assert_eq!(
                opened.sealing.dek.as_bytes(),
                &unhex(&text(&dir, "dek.hex"))[..]
            );
        }

        // The restore path reads the record zip the seal carried, unchanged.
        let scratch = tempfile::tempdir().unwrap();
        let path = scratch.path().join("record.zip");
        std::fs::write(&path, &open(&archive, secret.as_bytes()).unwrap().plaintext).unwrap();
        let record = read_record_zip(path.to_str().unwrap()).unwrap();
        assert_eq!(record.entries.len(), 1, "v{version}");

        if version == FORMAT_VERSION {
            let dek = unhex(&text(&dir, "dek.hex"));
            let key_id = unhex(&text(&dir, "key_id.hex"));
            let salt = unhex(&text(&dir, "salt.hex"));
            let nonces = unhex(&text(&dir, "nonces.hex"));
            let mut sealing = Sealing::new(
                secret.as_bytes(),
                &mut Stream::new([dek, key_id, salt, nonces[..12].to_vec()].concat()),
            )
            .unwrap();
            sealing.wraps.push(
                wrap_dek(
                    &sealing.dek,
                    &sealing.key_id,
                    WrapBy::Recovery,
                    recovery.as_bytes(),
                    &sealing.kdf,
                    &mut Stream::new(nonces[12..24].to_vec()),
                )
                .unwrap(),
            );
            let sealed = seal(
                &plaintext,
                Kind::Record,
                &sealing,
                &mut Stream::new(nonces[24..36].to_vec()),
            )
            .unwrap();
            assert!(
                sealed == archive,
                "the writer no longer produces the v{version} fixture's bytes"
            );
        }
    }
    versions.sort_unstable();
    assert!(
        versions.contains(&FORMAT_VERSION),
        "the fixture for the current format version is missing: {versions:?}"
    );
}

#[test]
fn a_wrong_secret_is_refused_at_the_wrap_and_returns_no_plaintext() {
    let dir = fixtures().join("v1");
    let archive = read(&dir, "archive.sealed");
    assert_eq!(
        open(&archive, b"wrong").unwrap_err(),
        SealError::WrongSecret
    );
}

/// Scenario: a secret typed on one keyboard is composed (`é` as one scalar) and
/// the same secret typed on another is decomposed (`e` and a combining acute).
///
/// Expected behaviour: both derive the same key, so either opens a backup
/// sealed under the other.
#[test]
fn secrets_that_differ_only_in_unicode_normal_form_open_the_same_backup() {
    let composed = "caf\u{e9}-m\u{e9}lange".as_bytes();
    let decomposed = "cafe\u{301}-me\u{301}lange".as_bytes();
    assert_ne!(composed, decomposed);

    let archive = seal(
        b"payload",
        Kind::Record,
        &cheap_sealing(composed),
        &mut Counter(40),
    )
    .unwrap();
    assert_eq!(open(&archive, decomposed).unwrap().plaintext, b"payload");
    assert_eq!(
        open(&archive, "cafe-melange".as_bytes()).unwrap_err(),
        SealError::WrongSecret
    );
}

/// Whitespace is part of the secret: it is never trimmed.
#[test]
fn a_secret_keeps_its_surrounding_whitespace() {
    let archive = seal(
        b"payload",
        Kind::Record,
        &cheap_sealing(b" 1234 "),
        &mut Counter(41),
    )
    .unwrap();
    assert_eq!(open(&archive, b" 1234 ").unwrap().plaintext, b"payload");
    assert_eq!(open(&archive, b"1234").unwrap_err(), SealError::WrongSecret);
}

/// The frozen object each kind is read from. The match is exhaustive, so a kind
/// added to `Kind` does not compile until it names the object that freezes it.
fn frozen_object(kind: Kind) -> &'static str {
    match kind {
        Kind::Record => "v1/archive.sealed",
        Kind::Pack => "pack-v1/pack.sealed",
        Kind::Manifest => "pack-v1/manifest.sealed",
        Kind::Wellness => "wellness-v1/wellness.sealed",
        Kind::Activity => "activity-v1/activity.sealed",
        Kind::LibraryKey => "library-key-v1/library-key.sealed",
    }
}

#[test]
fn every_kind_has_a_frozen_object_of_that_kind() {
    for kind in [
        Kind::Record,
        Kind::Pack,
        Kind::Manifest,
        Kind::Wellness,
        Kind::Activity,
        Kind::LibraryKey,
    ] {
        let path = fixtures().join(frozen_object(kind));
        let bytes = std::fs::read(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
        assert_eq!(header(&bytes).unwrap().kind, kind, "{}", path.display());
    }
}

/// The key a fixture under a version 1 directory of the bare kinds is sealed
/// under: the data key, its id and the derivation, and no wrap.
fn bare_sealing(dir: &Path) -> Sealing {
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

/// Scenario: a wellness object and an activity object sealed in version 1 are
/// read by a later release, which must still open them to the same rows.
///
/// Expected behaviour: each fixture opens under its data key to its fixed
/// plaintext, and the current writer seals that plaintext to the same bytes.
#[test]
fn wellness_and_activity_vectors_open_and_the_writer_reproduces_them() {
    for (dir, file, plain, kind) in [
        (
            "wellness-v1",
            "wellness.sealed",
            "plaintext.json",
            Kind::Wellness,
        ),
        (
            "activity-v1",
            "activity.sealed",
            "plaintext.zip",
            Kind::Activity,
        ),
    ] {
        let dir = fixtures().join(dir);
        let sealing = bare_sealing(&dir);
        let archive = read(&dir, file);
        let plaintext = read(&dir, plain);
        let opened = open_with_dek(&archive, sealing.dek.clone())
            .unwrap_or_else(|e| panic!("{file} does not open: {e}"));
        assert_eq!(opened.kind, kind, "{file}");
        assert_eq!(opened.plaintext, plaintext, "{file}");
        let nonces = unhex(&text(&dir, "nonces.hex"));
        let written = seal(&plaintext, kind, &sealing, &mut Stream::new(nonces)).unwrap();
        assert!(
            written == archive,
            "the writer no longer produces {file}'s bytes"
        );
    }
}

/// Scenario: a record sealed with only the platform's key wrapped in it is
/// restored on a phone that still holds that key.
///
/// Expected behaviour: the fixture opens under the fixed platform key to the
/// fixed record, carries no wrap but the platform one, and the writer seals it
/// to the same bytes.
#[test]
fn a_record_under_the_platform_key_opens_and_the_writer_reproduces_it() {
    let dir = fixtures().join("platform-v1");
    let key = PlatformKey::from_slice(&unhex(&text(&dir, "platform.key.hex"))).unwrap();
    let archive = read(&dir, "archive.sealed");
    let plaintext = read(&dir, "plaintext.bin");
    let opened = open_with_platform_key(&archive, &key)
        .unwrap_or_else(|e| panic!("the platform fixture does not open: {e}"));
    assert_eq!(opened.kind, Kind::Record);
    assert_eq!(opened.plaintext, plaintext);
    let wraps: Vec<WrapBy> = header(&archive)
        .unwrap()
        .wraps
        .iter()
        .map(|wrap| wrap.by)
        .collect();
    assert_eq!(wraps, [WrapBy::Platform]);

    let mut sealing = bare_sealing(&dir);
    let nonces = unhex(&text(&dir, "nonces.hex"));
    sealing.wraps.push(
        wrap_platform(
            &sealing.dek,
            &sealing.key_id,
            &key,
            &mut Stream::new(nonces[..12].to_vec()),
        )
        .unwrap(),
    );
    let written = seal(
        &plaintext,
        Kind::Record,
        &sealing,
        &mut Stream::new(nonces[12..].to_vec()),
    )
    .unwrap();
    assert!(
        written == archive,
        "the writer no longer produces the platform fixture's bytes"
    );
}
