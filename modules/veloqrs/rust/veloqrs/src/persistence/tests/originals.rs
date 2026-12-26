//! Scenario: a ride with no connector behind it keeps its original file.
//!
//! Expected behaviour: the bytes come back exactly, the stored body is smaller
//! than the file, a second keep under the same key stores one row, a drop
//! leaves nothing to read, a damaged body reads as absent, and `clear` empties
//! the table.

use super::{
    OriginalState, drop_original, extra_originals_of, hrv_beat_intervals_of, keep_fuller,
    keep_original, lost_originals, original_lost_since, original_of, reencode_deflate_originals,
    reencode_walk, settle_lost_originals, settle_original, stored_original_of,
};
use crate::persistence::PersistentEngine;

fn engine() -> PersistentEngine {
    PersistentEngine::in_memory().expect("in-memory engine")
}

fn rows(engine: &PersistentEngine) -> i64 {
    engine
        .db
        .query_row("SELECT count(*) FROM ride_originals", [], |r| r.get(0))
        .expect("count")
}

/// The fixture ride repeated, so the file is long enough to compress.
fn long_fit() -> Vec<u8> {
    crate::fit::recorded_ride_fit().repeat(40)
}

fn ride_with_ftp(mut ride: crate::fit::synthetic::Activity) -> Vec<u8> {
    ride.thresholds = Some(crate::fit::synthetic::Thresholds {
        ftp: Some(250),
        ..Default::default()
    });
    ride.to_fit()
}

/// Scenario: a ride keeps a file with a threshold message, then a fuller file
/// arrives that carries positions but no threshold message.
///
/// Expected behaviour: the fuller file is the original and the first file is
/// still held byte for byte, because replacing it would lose the thresholds.
#[test]
fn a_fuller_file_that_lacks_a_field_of_the_kept_one_leaves_that_file_kept() {
    let engine = engine();
    let first = ride_with_ftp(crate::fit::synthetic::indoor_ride());
    let second = crate::fit::synthetic::outdoor_ride().to_fit();

    keep_fuller(
        &engine.db,
        "r",
        crate::persistence::SourceKind::Files,
        "fit",
        &first,
        1,
    )
    .unwrap();
    keep_fuller(
        &engine.db,
        "r",
        crate::persistence::SourceKind::Garmin,
        "fit",
        &second,
        2,
    )
    .unwrap();

    assert_eq!(original_of(&engine.db, "r").unwrap(), Some(second));
    assert_eq!(extra_originals_of(&engine.db, "r").unwrap(), vec![first]);
}

/// Scenario: the same two files arrive in the other order, and the same file
/// arrives twice.
///
/// Expected behaviour: a file the kept one already covers is not stored, and
/// bytes already held are never stored again.
#[test]
fn a_file_the_kept_one_covers_or_a_repeat_stores_nothing_more() {
    let engine = engine();
    let first = ride_with_ftp(crate::fit::synthetic::indoor_ride());
    let second = crate::fit::synthetic::outdoor_ride().to_fit();
    keep_fuller(
        &engine.db,
        "r",
        crate::persistence::SourceKind::Garmin,
        "fit",
        &second,
        1,
    )
    .unwrap();
    keep_fuller(
        &engine.db,
        "r",
        crate::persistence::SourceKind::Files,
        "fit",
        &first,
        2,
    )
    .unwrap();
    keep_fuller(
        &engine.db,
        "r",
        crate::persistence::SourceKind::Files,
        "fit",
        &first,
        3,
    )
    .unwrap();
    keep_fuller(
        &engine.db,
        "r",
        crate::persistence::SourceKind::Garmin,
        "fit",
        &second,
        4,
    )
    .unwrap();

    assert_eq!(original_of(&engine.db, "r").unwrap(), Some(second.clone()));
    assert_eq!(extra_originals_of(&engine.db, "r").unwrap(), vec![first]);
    assert_eq!(rows(&engine), 1);
}

/// Expected behaviour: dropping a ride's original takes its held extras too.
#[test]
fn dropping_an_original_drops_its_extras() {
    let engine = engine();
    keep_fuller(
        &engine.db,
        "r",
        crate::persistence::SourceKind::Files,
        "fit",
        &ride_with_ftp(crate::fit::synthetic::indoor_ride()),
        1,
    )
    .unwrap();
    keep_fuller(
        &engine.db,
        "r",
        crate::persistence::SourceKind::Files,
        "fit",
        &crate::fit::synthetic::outdoor_ride().to_fit(),
        2,
    )
    .unwrap();
    drop_original(&engine.db, "r").unwrap();
    assert!(extra_originals_of(&engine.db, "r").unwrap().is_empty());
}

fn damage(engine: &PersistentEngine, key: &str) {
    let other = super::deflate(&[7u8; 64]).unwrap();
    engine
        .db
        .execute(
            "UPDATE ride_originals SET body = ?1 WHERE activity_id = ?2",
            rusqlite::params![other, key],
        )
        .unwrap();
}

/// Scenario: a ride's kept original fails its digest and nothing restores it.
///
/// Expected behaviour: settling marks the ride as having lost its original, a
/// second settle keeps the time it was first found, the damaged row is kept
/// rather than dropped, and an intact or absent original is never marked.
#[test]
fn a_damaged_original_is_marked_lost_from_the_first_read_that_finds_it() {
    let engine = engine();
    let fit = long_fit();
    keep_original(
        &engine.db,
        "lost",
        crate::persistence::SourceKind::Files,
        "fit",
        &fit,
        1,
    )
    .unwrap();
    keep_original(
        &engine.db,
        "whole",
        crate::persistence::SourceKind::Files,
        "fit",
        &fit,
        1,
    )
    .unwrap();
    damage(&engine, "lost");

    assert_eq!(
        settle_original(&engine.db, "lost", 10).unwrap(),
        OriginalState::Lost { since: 10 }
    );
    assert_eq!(
        settle_original(&engine.db, "lost", 20).unwrap(),
        OriginalState::Lost { since: 10 }
    );
    assert_eq!(original_lost_since(&engine.db, "lost").unwrap(), Some(10));
    assert_eq!(rows(&engine), 2, "the damaged row is kept");

    assert_eq!(
        settle_original(&engine.db, "whole", 10).unwrap(),
        OriginalState::Intact
    );
    assert_eq!(
        settle_original(&engine.db, "never-kept", 10).unwrap(),
        OriginalState::Absent
    );
    assert_eq!(original_lost_since(&engine.db, "whole").unwrap(), None);
    assert_eq!(
        lost_originals(&engine.db).unwrap(),
        vec![("lost".to_string(), 10)]
    );
}

/// Scenario: a ride marked as having lost its original gets the file back,
/// either kept again from a source or restored in place.
///
/// Expected behaviour: keeping the file clears the mark at once, and a body
/// put back by any other writer clears it on the next settle, which looks at
/// every marked ride and not only the ones a read just found.
#[test]
fn a_restored_original_clears_the_lost_mark() {
    let engine = engine();
    let fit = long_fit();
    keep_original(
        &engine.db,
        "kept-again",
        crate::persistence::SourceKind::Files,
        "fit",
        &fit,
        1,
    )
    .unwrap();
    keep_original(
        &engine.db,
        "put-back",
        crate::persistence::SourceKind::Files,
        "fit",
        &fit,
        1,
    )
    .unwrap();
    let whole_body: Vec<u8> = engine
        .db
        .query_row(
            "SELECT body FROM ride_originals WHERE activity_id = 'put-back'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    damage(&engine, "kept-again");
    damage(&engine, "put-back");
    assert_eq!(
        settle_lost_originals(&engine.db, &["kept-again", "put-back"], 10).unwrap(),
        vec!["kept-again".to_string(), "put-back".to_string()]
    );

    keep_original(
        &engine.db,
        "kept-again",
        crate::persistence::SourceKind::Garmin,
        "fit",
        &fit,
        30,
    )
    .unwrap();
    assert_eq!(original_lost_since(&engine.db, "kept-again").unwrap(), None);

    engine
        .db
        .execute(
            "UPDATE ride_originals SET body = ?1 WHERE activity_id = 'put-back'",
            [whole_body],
        )
        .unwrap();
    assert_eq!(
        original_lost_since(&engine.db, "put-back").unwrap(),
        Some(10)
    );
    assert!(
        settle_lost_originals(&engine.db, &[], 40)
            .unwrap()
            .is_empty()
    );
    assert_eq!(original_lost_since(&engine.db, "put-back").unwrap(), None);
    assert!(lost_originals(&engine.db).unwrap().is_empty());
}

fn codec_of(engine: &PersistentEngine, table: &str, key: &str) -> String {
    engine
        .db
        .query_row(
            &format!("SELECT body_codec FROM {table} WHERE activity_id = ?1"),
            [key],
            |r| r.get(0),
        )
        .expect("codec")
}

/// Scenario: a FIT original is kept.
///
/// Expected behaviour: it is stored as columns, reads back byte for byte, and
/// hands a writer a deflate stream of the same file.
#[test]
fn a_fit_original_is_stored_as_columns_and_reads_back_exactly() {
    let engine = engine();
    let fit = long_fit();
    keep_original(
        &engine.db,
        "k",
        crate::persistence::SourceKind::Files,
        "fit",
        &fit,
        1,
    )
    .unwrap();

    assert_eq!(codec_of(&engine, "ride_originals", "k"), "fit-columns");
    assert_eq!(original_of(&engine.db, "k").unwrap(), Some(fit.clone()));
    let stored = stored_original_of(&engine.db, "k").unwrap().unwrap();
    assert_eq!(stored.raw_len, fit.len() as u64);
    assert_eq!(stored.crc32, crc32fast::hash(&fit));
    let mut inflated = Vec::new();
    std::io::Read::read_to_end(
        &mut flate2::read::DeflateDecoder::new(stored.body.as_slice()),
        &mut inflated,
    )
    .unwrap();
    assert_eq!(inflated, fit);
}

fn keep_as_deflate(engine: &PersistentEngine, key: &str, bytes: &[u8]) {
    engine
        .db
        .execute(
            "INSERT INTO ride_originals
                (activity_id, source, format, raw_len, sha256, body, kept_at, body_codec, lost_at)
             VALUES (?1, 'import', 'fit', ?2, ?3, ?4, 1, 'deflate', NULL)",
            rusqlite::params![
                key,
                bytes.len() as i64,
                crate::remote::digest::sha256(&[bytes]).as_slice(),
                super::deflate(bytes).unwrap()
            ],
        )
        .expect("insert deflate row");
}

fn digest_of(engine: &PersistentEngine, key: &str) -> Vec<u8> {
    engine
        .db
        .query_row(
            "SELECT sha256 FROM ride_originals WHERE activity_id = ?1",
            [key],
            |r| r.get(0),
        )
        .expect("digest")
}

/// Scenario: a deflate row kept before the columnar codec.
///
/// Expected behaviour: one pass stores it as columns with the same bytes and
/// digest, a second pass changes nothing, and a row failing its digest is left
/// as it was.
#[test]
fn a_deflate_original_is_re_encoded_as_columns_once() {
    let engine = engine();
    let fit = long_fit();
    keep_as_deflate(&engine, "old", &fit);
    let digest = digest_of(&engine, "old");

    let first = reencode_deflate_originals(&engine.db, "", 10).unwrap();
    assert_eq!(first.converted, 1);
    assert_eq!(codec_of(&engine, "ride_originals", "old"), "fit-columns");
    assert_eq!(original_of(&engine.db, "old").unwrap(), Some(fit));
    assert_eq!(digest_of(&engine, "old"), digest);

    let second = reencode_deflate_originals(&engine.db, "", 10).unwrap();
    assert_eq!(second.converted, 0);
    assert_eq!(codec_of(&engine, "ride_originals", "old"), "fit-columns");
}

/// Scenario: a deflate FIT original whose columns do not shrink, so the walk
/// tries it and keeps it as deflate.
///
/// Expected behaviour: the first full walk compresses it once, and a second full
/// walk compresses and verifies nothing, because the first stamped the codec
/// version it finished at.
#[test]
fn a_fit_that_does_not_shrink_is_encoded_once_over_two_full_walks() {
    let engine = engine();
    let fit = fit_of_messages(&[(0, &[(0, 1, 0x02)], &[&[7]])]);
    keep_as_deflate(&engine, "flat", &fit);
    let mut hold = |f: &mut dyn FnMut(&rusqlite::Connection)| {
        f(&engine.db);
        true
    };

    reset_work();
    assert!(reencode_walk(&mut hold, 10, &|| false));
    assert!(work().0 > 0, "the first walk tries the file");
    assert_eq!(codec_of(&engine, "ride_originals", "flat"), "deflate");

    reset_work();
    assert!(reencode_walk(&mut hold, 10, &|| false));
    assert_eq!(work(), (0, 0), "the second walk finds nothing to do");
    assert_eq!(original_of(&engine.db, "flat").unwrap(), Some(fit));
}

#[test]
fn a_damaged_deflate_original_is_left_unchanged() {
    let engine = engine();
    keep_as_deflate(&engine, "bad", &long_fit());
    engine
        .db
        .execute(
            "UPDATE ride_originals SET sha256 = zeroblob(32) WHERE activity_id = 'bad'",
            [],
        )
        .unwrap();
    let before: Vec<u8> = engine
        .db
        .query_row("SELECT body FROM ride_originals", [], |r| r.get(0))
        .unwrap();

    let pass = reencode_deflate_originals(&engine.db, "", 10).unwrap();

    assert_eq!(pass.converted, 0);
    assert_eq!(codec_of(&engine, "ride_originals", "bad"), "deflate");
    let after: Vec<u8> = engine
        .db
        .query_row("SELECT body FROM ride_originals", [], |r| r.get(0))
        .unwrap();
    assert_eq!(before, after);
}

/// A session with a long heart-rate and speed series, as the text the engine
/// keeps for it.
fn health_text() -> String {
    use crate::persistence::health_session::{HealthReading, HealthSession, canonical_text};
    let readings = |scale: f64| -> Vec<HealthReading> {
        (0..600)
            .map(|i| HealthReading {
                start_ms: 1_700_000_000_000 + i * 1000,
                end_ms: Some(1_700_000_001_000 + i * 1000),
                value: 100.0 + ((i * 7) % 41) as f64 * scale,
            })
            .collect()
    };
    canonical_text(&HealthSession {
        record_id: "rec".into(),
        kind: "BIKING".into(),
        start_unix: 1_700_000_000,
        heart_rate: readings(1.0),
        speed: readings(0.25),
        ..HealthSession::default()
    })
    .expect("canonical text")
}

/// Scenario: a health session's canonical text is kept as the original.
///
/// Expected behaviour: it is stored as columns, reads back byte for byte, and
/// hands a writer a deflate stream of the same text.
#[test]
fn a_health_original_is_stored_as_columns_and_reads_back_exactly() {
    let engine = engine();
    let text = health_text();
    keep_original(
        &engine.db,
        "k",
        crate::persistence::SourceKind::HealthConnect,
        "health",
        text.as_bytes(),
        1,
    )
    .unwrap();

    assert_eq!(codec_of(&engine, "ride_originals", "k"), "health-columns");
    assert_eq!(
        original_of(&engine.db, "k").unwrap(),
        Some(text.clone().into_bytes())
    );
    let stored = stored_original_of(&engine.db, "k").unwrap().unwrap();
    assert_eq!(stored.format, "health");
    assert_eq!(stored.raw_len, text.len() as u64);
    let mut inflated = Vec::new();
    std::io::Read::read_to_end(
        &mut flate2::read::DeflateDecoder::new(stored.body.as_slice()),
        &mut inflated,
    )
    .unwrap();
    assert_eq!(inflated, text.as_bytes());
    let columns: i64 = engine
        .db
        .query_row("SELECT length(body) FROM ride_originals", [], |r| r.get(0))
        .unwrap();
    assert!(columns < super::deflate(text.as_bytes()).unwrap().len() as i64);
}

/// A FIT file of messages, each a global number, its field definitions as
/// (number, size, base type) and its data rows.
fn fit_of_messages(messages: &[(u16, &[(u8, u8, u8)], &[&[u8]])]) -> Vec<u8> {
    let mut data = Vec::new();
    for (local, (global, fields, rows)) in messages.iter().enumerate() {
        data.extend([0x40 | local as u8, 0, 0]);
        data.extend(global.to_le_bytes());
        data.push(fields.len() as u8);
        for (number, size, base) in *fields {
            data.extend([*number, *size, *base]);
        }
        for row in *rows {
            data.push(local as u8);
            data.extend(*row);
        }
    }
    veloq_import::testkit::fit_wrap(&data)
}

/// Scenario: two FIT files for one ride are compared by the messages and
/// fields each holds.
///
/// Expected behaviour: the offered file replaces the held one when it holds
/// every message and field of it, or more of them; never when it holds fewer,
/// when the bytes are the same, or when either is not FIT. A field a device
/// wrote as invalid is not held.
#[test]
fn replaces_compares_the_messages_and_fields_of_two_files() {
    const U8: u8 = 0x02;
    let three: &[(u8, u8, u8)] = &[(0, 1, U8), (1, 1, U8), (2, 1, U8)];
    let two = &three[..2];
    let record = |fields: &[(u8, u8, u8)], row: &[u8]| fit_of_messages(&[(20, fields, &[row])]);
    let base = record(three, &[1, 2, 3]);
    let one_more_field = record(
        &[(0, 1, U8), (1, 1, U8), (2, 1, U8), (3, 1, U8)],
        &[1, 2, 3, 4],
    );
    let fewer_fields = record(two, &[1, 2]);
    let invalid_field = record(three, &[1, 2, 0xFF]);
    let one_more_message = fit_of_messages(&[(20, three, &[&[1, 2, 3]]), (21, two, &[&[1, 2]])]);
    let other_values = record(three, &[9, 9, 9]);
    let junk = vec![0u8; 64];

    use super::replaces;
    assert!(replaces(&base, &one_more_field), "one more field");
    assert!(replaces(&base, &one_more_message), "one more message");
    assert!(replaces(&base, &fewer_fields) == false, "a subset");
    assert!(replaces(&one_more_field, &base) == false, "fewer fields");
    assert!(
        replaces(&invalid_field, &base),
        "a value where it was invalid"
    );
    assert!(
        replaces(&base, &invalid_field) == false,
        "invalid where it was a value"
    );
    assert!(
        replaces(&base, &other_values),
        "same fields, other values, is a subset"
    );
    assert!(replaces(&base, &base.clone()) == false, "the same bytes");
    assert!(replaces(&base, &junk) == false, "offered is not FIT");
    assert!(replaces(&junk, &base) == false, "held is not FIT");
}

/// Zero the deflate passes and verified bodies this thread has run.
fn reset_work() {
    super::DEFLATE_CALLS.with(|calls| calls.set(0));
    super::VERIFIED_BODIES.with(|calls| calls.set(0));
}

/// The deflate passes and verified bodies this thread has run since the reset.
fn work() -> (u64, u64) {
    (
        super::DEFLATE_CALLS.with(|calls| calls.get()),
        super::VERIFIED_BODIES.with(|calls| calls.get()),
    )
}

/// Store `fit` under `key` as columns, the body the writer keeps for it.
fn keep_as_columns(engine: &PersistentEngine, key: &str, fit: &[u8]) {
    let body =
        crate::persistence::fit_columns::encode(&veloq_import::fit_raw::RawFit::tokenise(fit));
    engine
        .db
        .execute(
            "INSERT INTO ride_originals
                (activity_id, source, format, raw_len, sha256, body, kept_at, body_codec, lost_at)
             VALUES (?1, 'import', 'fit', ?2, ?3, ?4, 1, 'fit-columns', NULL)",
            rusqlite::params![
                key,
                fit.len() as i64,
                crate::remote::digest::sha256(&[fit]).as_slice(),
                body
            ],
        )
        .expect("insert columns row");
}

/// A FIT file with one `hrv` message of three beat intervals: 0.5 s, a slot the
/// device left unset, and 1.25 s.
fn fit_with_beat_intervals() -> Vec<u8> {
    fit_of_messages(&[(
        78,
        &[(0, 2, 0x84)],
        &[&[0xF4, 0x01], &[0xFF, 0xFF], &[0xE2, 0x04]],
    )])
}

/// Scenario: the athlete opens a ride whose FIT original is kept as columns.
///
/// Expected behaviour: the screen read compresses nothing and holds the body to
/// its digest once, and the ride is not reported as having an unreadable original.
#[test]
fn opening_a_ride_compresses_nothing_and_checks_its_original_once() {
    use crate::persistence::screens::pooled::activity_detail_data;

    let engine = engine();
    keep_original(
        &engine.db,
        "ride",
        crate::persistence::SourceKind::Files,
        "fit",
        &long_fit(),
        1,
    )
    .unwrap();
    assert_eq!(codec_of(&engine, "ride_originals", "ride"), "fit-columns");

    reset_work();
    let detail = activity_detail_data(&engine.db, "ride", 1);

    assert!(!detail.original_unreadable);
    assert_eq!(work(), (0, 1), "(deflate passes, verified bodies)");
}

/// Scenario: a FIT original with `hrv` beat intervals is kept as columns, and
/// another copy of it as deflate.
///
/// Expected behaviour: both bodies give the same intervals in file order, with
/// the unset slot as a gap, and reading them compresses nothing.
#[test]
fn the_beat_intervals_are_read_from_either_codec_without_compressing() {
    let engine = engine();
    let fit = fit_with_beat_intervals();
    keep_as_columns(&engine, "columns", &fit);
    keep_as_deflate(&engine, "deflate", &fit);
    assert_eq!(
        codec_of(&engine, "ride_originals", "columns"),
        "fit-columns"
    );
    assert_eq!(codec_of(&engine, "ride_originals", "deflate"), "deflate");

    reset_work();
    let columns = hrv_beat_intervals_of(&engine.db, "columns").unwrap();
    let deflate = hrv_beat_intervals_of(&engine.db, "deflate").unwrap();

    assert_eq!(columns, vec![Some(0.5), None, Some(1.25)]);
    assert_eq!(deflate, columns);
    assert_eq!(work().0, 0, "no file is compressed to read its intervals");
}

/// Scenario: a ride with no original, a ride whose original is not FIT, and two
/// rides whose kept FIT original is damaged, one as columns and one as deflate.
///
/// Expected behaviour: each reads as no intervals, so nothing is served as a
/// wrong file.
#[test]
fn the_beat_intervals_are_empty_without_an_intact_fit_original() {
    let engine = engine();
    keep_original(
        &engine.db,
        "gpx",
        crate::persistence::SourceKind::Files,
        "gpx",
        b"<gpx/>",
        1,
    )
    .unwrap();
    let fit = fit_with_beat_intervals();
    keep_as_columns(&engine, "damaged-columns", &fit);
    engine
        .db
        .execute(
            "UPDATE ride_originals SET body = ?1 WHERE activity_id = 'damaged-columns'",
            [vec![7u8; 64]],
        )
        .unwrap();
    keep_as_deflate(&engine, "damaged-deflate", &fit);
    engine
        .db
        .execute(
            "UPDATE ride_originals SET sha256 = zeroblob(32) WHERE activity_id = 'damaged-deflate'",
            [],
        )
        .unwrap();

    for key in ["absent", "gpx", "damaged-columns", "damaged-deflate"] {
        assert_eq!(
            hrv_beat_intervals_of(&engine.db, key).unwrap(),
            Vec::<Option<f64>>::new(),
            "{key}"
        );
    }
}

/// Scenario: the re-encode pass looks for deflate FIT bodies among originals
/// whose bodies are large.
///
/// Expected behaviour: it finds them from an index in each table, never by
/// scanning the rows, so the pages read do not grow with the size of the bodies.
#[test]
fn the_reencode_key_read_does_not_scan_original_bodies() {
    let engine = engine();
    for table in ["ride_originals", "ride_original_extras"] {
        let plan: Vec<String> = engine
            .db
            .prepare(&format!(
                "EXPLAIN QUERY PLAN SELECT activity_id FROM {table}
                  WHERE body_codec = 'deflate' AND format = 'fit' AND activity_id > ?1"
            ))
            .unwrap()
            .query_map(["a"], |r| r.get::<_, String>(3))
            .unwrap()
            .map(Result::unwrap)
            .collect();
        assert!(
            plan.iter().any(|s| s.contains("COVERING INDEX")),
            "{table} is read in full: {plan:?}"
        );
    }
}
