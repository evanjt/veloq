//! The seed and the fixed keys behind the sealed archive of each release.
//!
//! One owner for both sides: `examples/sealed_release_fixture.rs` writes a
//! whole destination folder from a release tag with `write_release_folder`,
//! and the restore tests check a folder against the same `SEEDED_SETTINGS`,
//! `SEEDED_SECTION_NAME`, `SEEDED_SESSION` and `SEEDED_PROFILE`. The seed is
//! the same three settings rows, one section name, one recorded session, one
//! ride and one athlete profile every time, so a diff between two releases'
//! folders shows only the writer's change.

#![allow(dead_code)]

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::AtomicBool;
use veloqrs::persistence::persistent_engine_ffi::persistent_engine_init;
use veloqrs::persistence::seal::pack::{activity_name, manifest_name, wellness_name};
use veloqrs::persistence::seal::pack_run::run_pack_backup;
use veloqrs::persistence::seal::wellness::run_wellness_backup;
use veloqrs::persistence::seal::{
    Dek, Kind, Randomness, SealError, Sealing, WrapBy, seal, wrap_dek,
};
use veloqrs::persistence::{RecordScope, engine_install, with_persistent_engine};
use veloqrs::sections::CreateSectionParams;
use veloqrs::{GpsPoint, PersistentEngine};

/// The settings rows the seed writes, none of which a device keeps for itself.
pub const SEEDED_SETTINGS: [(&str, &str); 3] = [
    ("fixture_unit_system", "metric"),
    ("fixture_week_start", "monday"),
    ("fixture_map_style", "terrain"),
];

/// The name the seed gives its one custom section.
pub const SEEDED_SECTION_NAME: &str = "Fixture hill";

/// The ride the section is cut from, which a restore needs to place it.
pub const SEEDED_RIDE: &str = "fixture-ride-1";

/// The session recorded on the phone that the seed writes, which travels in
/// the activity object and not in the record.
pub const SEEDED_SESSION: &str = "fixture-session-1";

/// The athlete profile the seed writes, which travels in the wellness object.
pub const SEEDED_PROFILE: &str = r#"{"id":"fixture-athlete","name":"Fixture Rider","weight":61.5}"#;

/// The heart rate readings the seeded session holds.
pub const SEEDED_READINGS: i64 = 3;

/// The directory holding the fixed secret, recovery key and randomness every
/// release's archive is sealed with.
pub fn keys_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/sealed/v1")
}

/// A gently climbing line of `count` points, one every ~8 m.
fn line(count: usize) -> Vec<GpsPoint> {
    (0..count)
        .map(|i| {
            let mut point = GpsPoint::new(46.2 + i as f64 * 0.00002, 7.35 + i as f64 * 0.0001);
            point.elevation = Some(500.0 + i as f64 * 0.5);
            point
        })
        .collect()
}

/// The ride the seeded section is cut from, in a library that holds nothing
/// else. A restore target holds it too, since a section is placed on ground.
pub fn seed_ride(engine: &mut PersistentEngine) {
    engine
        .add_activity(SEEDED_RIDE.to_string(), line(120), "Ride".to_string())
        .expect("add the ride");
}

/// The athlete's own decisions the archive carries: three settings and a
/// named custom section.
pub fn seed_record(engine: &mut PersistentEngine) {
    seed_ride(engine);
    for (key, value) in SEEDED_SETTINGS {
        engine.set_setting(key, value).expect("write a setting");
    }
    engine
        .create_section(CreateSectionParams {
            sport_type: "Ride".to_string(),
            polyline: line(120)[20..80].to_vec(),
            distance_meters: 470.0,
            name: Some(SEEDED_SECTION_NAME.to_string()),
            source_activity_id: Some(SEEDED_RIDE.to_string()),
            start_index: Some(20),
            end_index: Some(80),
        })
        .expect("create the section");
}

/// The stored body of the seeded ride, which is what puts it in a month pack.
pub fn seed_ride_body(path: &Path) {
    let conn = rusqlite::Connection::open(path).expect("open the library");
    conn.execute(
        "INSERT INTO activity_bodies (activity_id, date, raw) VALUES (?1, 1700000000, '{\"type\":\"Ride\"}')",
        [SEEDED_RIDE],
    )
    .expect("write the ride body");
}

/// A session recorded on the phone with its strap heart rate, written to the
/// library at `path`.
pub fn seed_session(path: &Path) {
    let conn = rusqlite::Connection::open(path).expect("open the library");
    conn.execute(
        "INSERT INTO strength_sessions (id, kind, name, created_at)
         VALUES (?1, 'finished', 'Fixture lift', 1700000000)",
        [SEEDED_SESSION],
    )
    .expect("write the session");
    for at in 0..SEEDED_READINGS {
        conn.execute(
            "INSERT INTO strength_session_heart_rate (session_id, at, bpm) VALUES (?1, ?2, ?3)",
            rusqlite::params![SEEDED_SESSION, 1_700_000_000 + at, 100 + at],
        )
        .expect("write a reading");
    }
}

/// Randomness that reads a fixed byte string in order, so a seal repeats.
pub struct Stream {
    bytes: Vec<u8>,
    at: usize,
}

impl Stream {
    pub fn new(bytes: Vec<u8>) -> Self {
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

fn text(name: &str) -> String {
    let path = keys_dir().join(name);
    std::fs::read_to_string(&path)
        .unwrap_or_else(|e| panic!("{}: {e}", path.display()))
        .trim_end_matches('\n')
        .to_string()
}

fn unhex(name: &str) -> Vec<u8> {
    let text = text(name);
    (0..text.len())
        .step_by(2)
        .map(|at| u8::from_str_radix(&text[at..at + 2], 16).expect("hex"))
        .collect()
}

/// The secret every released archive opens with.
pub fn secret() -> String {
    text("secret.txt")
}

/// The recovery key every released archive also opens with, as the athlete types it.
pub fn recovery() -> String {
    text("recovery.txt")
}

/// Seal a record zip the way the current writer does, under the fixed data
/// key, salt and nonces, with a wrap for the secret and one for the recovery
/// key.
pub fn seal_with_fixed_keys(record_zip: &[u8]) -> Vec<u8> {
    let nonces = unhex("nonces.hex");
    let recovery = text("recovery.txt");
    let mut sealing = fixed_sealing();
    let dek: &Dek = &sealing.dek;
    let recovery_wrap = wrap_dek(
        dek,
        &sealing.key_id,
        WrapBy::Recovery,
        recovery.as_bytes(),
        &sealing.kdf,
        &mut Stream::new(nonces[12..24].to_vec()),
    )
    .expect("wrap the key for the recovery key");
    sealing.wraps.push(recovery_wrap);
    seal(
        record_zip,
        Kind::Record,
        &sealing,
        &mut Stream::new(nonces[24..36].to_vec()),
    )
    .expect("seal the record zip")
}

/// The sealing under the fixed data key, key id and salt, with the secret's
/// wrap, which the objects beside the record are sealed under.
pub fn fixed_sealing() -> Sealing {
    let nonces = unhex("nonces.hex");
    let secret = secret();
    Sealing::new(
        secret.as_bytes(),
        &mut Stream::new(
            [
                unhex("dek.hex"),
                unhex("key_id.hex"),
                unhex("salt.hex"),
                nonces[..12].to_vec(),
            ]
            .concat(),
        ),
    )
    .expect("a sealing under the fixed keys")
}

/// The name a record is written under in a destination folder.
pub const RECORD_FILE: &str = "veloq-record.sealed";

/// Every file a release writes into a destination folder, by name: the record,
/// one month pack, the manifest, the wellness object and the activity object.
pub struct ReleaseFolder {
    pub record: String,
    pub pack: String,
    pub manifest: String,
    pub wellness: String,
    pub activity: String,
}

/// Seed a library under `work`, run the release's own writers over it and
/// leave the five files in `dest`, sealed under the fixed keys and randomness
/// so two releases' folders differ only where the writers do.
///
/// Each writer draws its nonces from a stream of its own, apart from the
/// others', so one writer drawing more does not move another's bytes.
pub fn write_release_folder(work: &Path, dest: &Path) -> ReleaseFolder {
    std::fs::create_dir_all(work).expect("create the work directory");
    std::fs::create_dir_all(dest).expect("create the destination folder");
    let library = work.join("library.db");
    assert!(!library.exists(), "{} exists", library.display());

    let mut engine = PersistentEngine::new(library.to_str().expect("utf-8 path")).expect("open");
    seed_record(&mut engine);
    engine
        .set_athlete_profile(SEEDED_PROFILE)
        .expect("write the athlete profile");
    drop(engine);
    seed_session(&library);
    seed_ride_body(&library);

    assert!(persistent_engine_init(
        library.to_str().expect("utf-8 path").to_string()
    ));
    let zip_path = work.join("record.zip");
    let handle = with_persistent_engine(|engine| {
        engine.record_backup_background(
            zip_path.to_str().expect("utf-8 path"),
            RecordScope::Whole,
            engine_install(),
            Arc::new(AtomicBool::new(false)),
            fixed_sealing(),
        )
    })
    .expect("the engine is open");
    handle
        .recv_blocking()
        .expect("the backup worker answered")
        .expect("the record was written");

    let written = std::fs::read(zip_path.with_extension("sealed")).expect("read the sealed record");
    let record_zip = veloqrs::persistence::seal::open(&written, secret().as_bytes())
        .expect("open the record the writer sealed")
        .plaintext;
    std::fs::write(dest.join(RECORD_FILE), seal_with_fixed_keys(&record_zip))
        .expect("write the record");

    let staging = work.join("staging");
    std::fs::create_dir_all(&staging).expect("create the staging directory");
    let sealing = fixed_sealing();
    let conn = rusqlite::Connection::open(&library).expect("open the library");
    let run = run_pack_backup(
        &conn,
        &staging,
        &sealing,
        &mut Stream::new(stream_of(0xa5, 96)),
        &|| None,
        &[],
    )
    .expect("the pack run");
    assert_eq!(run.months, 1, "the seeded ride fills one month");
    run_wellness_backup(
        &conn,
        &staging,
        &sealing,
        true,
        &mut Stream::new(stream_of(0x5a, 48)),
        &|| None,
    )
    .expect("the wellness run");

    let pack = run
        .staged
        .iter()
        .map(|object| object.name.clone())
        .find(|name| {
            *name != manifest_name(&sealing.key_id) && *name != activity_name(&sealing.key_id)
        })
        .expect("the run staged a month pack");
    let folder = ReleaseFolder {
        record: RECORD_FILE.to_string(),
        pack,
        manifest: manifest_name(&sealing.key_id),
        wellness: wellness_name(&sealing.key_id),
        activity: activity_name(&sealing.key_id),
    };
    for name in [
        &folder.pack,
        &folder.manifest,
        &folder.wellness,
        &folder.activity,
    ] {
        std::fs::copy(staging.join(name), dest.join(name))
            .unwrap_or_else(|e| panic!("the run staged no {name}: {e}"));
    }
    folder
}

/// `len` fixed bytes of a stream, apart from the others by `mask`.
fn stream_of(mask: u8, len: u8) -> Vec<u8> {
    (0..len).map(|n| n ^ mask).collect()
}
