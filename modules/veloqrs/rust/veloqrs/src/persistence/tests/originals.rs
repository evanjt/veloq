//! Scenario: a ride with no connector behind it keeps its original file.
//!
//! Expected behaviour: the bytes come back exactly, the stored body is smaller
//! than the file, a second keep under the same key stores one row, a drop
//! leaves nothing to read, a damaged body reads as absent, and `clear` empties
//! the table.

use super::{
    OriginalState, drop_original, extra_files_of, extra_originals_of, extra_stored_originals_of,
    keep_fuller, keep_original, lost_originals, original_lost_since, original_of,
    original_unreadable, originals_bytes, reencode_deflate_originals, restore_original, set_aside,
    settle_lost_originals, settle_original, stored_original_of,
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

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_original_comes_back_byte_for_byte_and_is_stored_smaller() {
    let engine = engine();
    let fit = long_fit();
    assert_eq!(original_of(&engine.db, "src-1").unwrap(), None);

    keep_original(
        &engine.db,
        "src-1",
        crate::persistence::SourceKind::Files,
        "fit",
        &fit,
        10,
    )
    .unwrap();

    assert_eq!(original_of(&engine.db, "src-1").unwrap(), Some(fit.clone()));
    let stored = originals_bytes(&engine.db).unwrap();
    assert!(
        stored > 0 && stored < fit.len() as i64,
        "{stored} of {}",
        fit.len()
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn keeping_twice_under_one_key_stores_one_row_with_the_later_bytes() {
    let engine = engine();
    keep_original(
        &engine.db,
        "src-1",
        crate::persistence::SourceKind::Files,
        "fit",
        b"first",
        1,
    )
    .unwrap();
    keep_original(
        &engine.db,
        "src-1",
        crate::persistence::SourceKind::Files,
        "fit",
        b"second",
        2,
    )
    .unwrap();
    keep_original(
        &engine.db,
        "src-2",
        crate::persistence::SourceKind::Files,
        "fit",
        b"other",
        2,
    )
    .unwrap();

    assert_eq!(rows(&engine), 2);
    assert_eq!(
        original_of(&engine.db, "src-1").unwrap(),
        Some(b"second".to_vec())
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn an_empty_file_is_kept_and_read_back_empty() {
    let engine = engine();
    keep_original(
        &engine.db,
        "src-1",
        crate::persistence::SourceKind::Files,
        "fit",
        b"",
        1,
    )
    .unwrap();
    assert_eq!(original_of(&engine.db, "src-1").unwrap(), Some(Vec::new()));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_dropped_original_reads_as_none_and_dropping_none_is_fine() {
    let engine = engine();
    keep_original(
        &engine.db,
        "src-1",
        crate::persistence::SourceKind::Files,
        "fit",
        b"bytes",
        1,
    )
    .unwrap();
    drop_original(&engine.db, "src-1").unwrap();
    drop_original(&engine.db, "src-1").unwrap();

    assert_eq!(original_of(&engine.db, "src-1").unwrap(), None);
    assert_eq!(originals_bytes(&engine.db).unwrap(), 0);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_body_that_no_longer_matches_its_digest_reads_as_absent() {
    let engine = engine();
    let fit = long_fit();
    keep_original(
        &engine.db,
        "src-1",
        crate::persistence::SourceKind::Files,
        "fit",
        &fit,
        1,
    )
    .unwrap();
    let other = super::deflate(&[7u8; 64]).unwrap();
    engine
        .db
        .execute("UPDATE ride_originals SET body = ?1", [other])
        .unwrap();

    assert_eq!(original_of(&engine.db, "src-1").unwrap(), None);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn clear_empties_the_table() {
    let mut engine = engine();
    keep_original(
        &engine.db,
        "src-1",
        crate::persistence::SourceKind::Files,
        "fit",
        b"bytes",
        1,
    )
    .unwrap();
    engine.clear().expect("clear");
    assert_eq!(rows(&engine), 0);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn removing_an_activity_takes_its_original_with_it() {
    let mut engine = engine();
    keep_original(
        &engine.db,
        "src-1",
        crate::persistence::SourceKind::Files,
        "fit",
        b"bytes",
        1,
    )
    .unwrap();
    engine.remove_activity("src-1").ok();
    assert_eq!(original_of(&engine.db, "src-1").unwrap(), None);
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

/// Scenario: a fuller file carries everything the kept one did.
///
/// Expected behaviour: it becomes the original and the earlier file is still
/// held byte for byte beside it, since its values may differ.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_fuller_file_that_covers_the_kept_one_replaces_it_and_keeps_it_beside() {
    let engine = engine();
    let first = ride_with_ftp(crate::fit::synthetic::indoor_ride());
    let second = ride_with_ftp(crate::fit::synthetic::outdoor_ride());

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

/// Scenario: two files carry the same messages and fields with different values.
///
/// Expected behaviour: the second is held beside the first, not dropped.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_file_with_the_same_fields_and_other_values_is_held_beside_the_original() {
    let engine = engine();
    let mut other = crate::fit::synthetic::indoor_ride();
    other.thresholds = Some(crate::fit::synthetic::Thresholds {
        ftp: Some(300),
        ..Default::default()
    });
    let first = ride_with_ftp(crate::fit::synthetic::indoor_ride());
    let second = other.to_fit();
    assert_ne!(first, second);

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

    let held = extra_originals_of(&engine.db, "r").unwrap();
    assert_eq!(held.len(), 1);
    let mut both = vec![
        original_of(&engine.db, "r").unwrap().unwrap(),
        held[0].clone(),
    ];
    both.sort();
    let mut wanted = vec![first, second];
    wanted.sort();
    assert_eq!(both, wanted);
}

/// Scenario: a GPX file is offered for a ride whose original is a FIT file.
///
/// Expected behaviour: the GPX is held beside the original with format `gpx`.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_gpx_file_offered_onto_a_fit_original_is_held_as_gpx() {
    let engine = engine();
    let fit = crate::fit::synthetic::outdoor_ride().to_fit();
    let gpx = b"<gpx><trk/></gpx>".to_vec();

    keep_fuller(
        &engine.db,
        "r",
        crate::persistence::SourceKind::Files,
        "fit",
        &fit,
        1,
    )
    .unwrap();
    keep_fuller(
        &engine.db,
        "r",
        crate::persistence::SourceKind::Files,
        "gpx",
        &gpx,
        2,
    )
    .unwrap();
    keep_fuller(
        &engine.db,
        "r",
        crate::persistence::SourceKind::Files,
        "gpx",
        &gpx,
        3,
    )
    .unwrap();

    assert_eq!(original_of(&engine.db, "r").unwrap(), Some(fit));
    assert_eq!(
        extra_files_of(&engine.db, "r").unwrap(),
        vec![("gpx".to_string(), gpx)]
    );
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

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_body_that_is_not_fit_is_stored_as_deflate_whatever_its_label() {
    let engine = engine();
    let text = b"not a fit file at all, just text ".repeat(50);
    keep_original(
        &engine.db,
        "k",
        crate::persistence::SourceKind::Files,
        "fit",
        &text,
        1,
    )
    .unwrap();
    keep_original(
        &engine.db,
        "g",
        crate::persistence::SourceKind::Files,
        "gpx",
        &text,
        1,
    )
    .unwrap();

    assert_eq!(codec_of(&engine, "ride_originals", "k"), "deflate");
    assert_eq!(codec_of(&engine, "ride_originals", "g"), "deflate");
    assert_eq!(original_of(&engine.db, "k").unwrap(), Some(text));
}

/// Scenario: a FIT original is kept as columns and a text original as deflate,
/// and each is handed to a writer as a stored stream.
///
/// Expected behaviour: each stream inflates to the file that was kept, with its
/// length and CRC-32.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_stored_original_inflates_to_its_file_under_either_codec() {
    let engine = engine();
    let fit = long_fit();
    let text = b"not a fit file at all, just text ".repeat(50);
    keep_original(
        &engine.db,
        "columns",
        crate::persistence::SourceKind::Files,
        "fit",
        &fit,
        1,
    )
    .unwrap();
    keep_original(
        &engine.db,
        "plain",
        crate::persistence::SourceKind::Files,
        "gpx",
        &text,
        1,
    )
    .unwrap();
    assert_eq!(
        codec_of(&engine, "ride_originals", "columns"),
        "fit-columns"
    );
    assert_eq!(codec_of(&engine, "ride_originals", "plain"), "deflate");

    for (key, file) in [("columns", &fit), ("plain", &text)] {
        let stored = stored_original_of(&engine.db, key).unwrap().unwrap();
        assert_eq!(stored.raw_len, file.len() as u64);
        assert_eq!(stored.crc32, crc32fast::hash(file));
        let mut inflated = Vec::new();
        std::io::Read::read_to_end(
            &mut flate2::read::DeflateDecoder::new(stored.body.as_slice()),
            &mut inflated,
        )
        .unwrap();
        assert_eq!(&inflated, file);
    }
}

/// Scenario: a deflate original and a columnar original are each handed to a
/// writer as a stored stream.
///
/// Expected behaviour: the deflate row's body is handed over as it is kept,
/// with no compression, and the columnar row is deflated once.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn handing_over_a_deflate_original_compresses_nothing_and_a_columnar_one_once() {
    let engine = engine();
    let text = b"not a fit file at all, just text ".repeat(50);
    keep_original(
        &engine.db,
        "plain",
        crate::persistence::SourceKind::Files,
        "gpx",
        &text,
        1,
    )
    .unwrap();
    keep_original(
        &engine.db,
        "columns",
        crate::persistence::SourceKind::Files,
        "fit",
        &long_fit(),
        1,
    )
    .unwrap();
    let kept_body: Vec<u8> = engine
        .db
        .query_row(
            "SELECT body FROM ride_originals WHERE activity_id = 'plain'",
            [],
            |r| r.get(0),
        )
        .unwrap();

    let before = super::deflate_calls();
    let plain = stored_original_of(&engine.db, "plain").unwrap().unwrap();
    assert_eq!(plain.body, kept_body);
    assert_eq!(super::deflate_calls() - before, 0);

    let before = super::deflate_calls();
    stored_original_of(&engine.db, "columns").unwrap().unwrap();
    assert_eq!(super::deflate_calls() - before, 1);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_columnar_original_moved_to_extras_keeps_its_codec_and_reads_back() {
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
    super::move_original_to_extras(&engine.db, "k").unwrap();

    assert_eq!(
        codec_of(&engine, "ride_original_extras", "k"),
        "fit-columns"
    );
    assert_eq!(
        extra_originals_of(&engine.db, "k").unwrap(),
        vec![fit.clone()]
    );
    let stored = extra_stored_originals_of(&engine.db, "k").unwrap();
    assert_eq!(stored.len(), 1);
    assert_eq!(stored[0].crc32, crc32fast::hash(&fit));
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_set_aside_fit_is_stored_as_columns_and_reads_back() {
    let engine = engine();
    let fit = long_fit();
    set_aside(
        &engine.db,
        "k",
        crate::persistence::SourceKind::Files,
        "fit",
        &fit,
        1,
    )
    .unwrap();

    assert_eq!(
        codec_of(&engine, "ride_original_extras", "k"),
        "fit-columns"
    );
    assert_eq!(extra_originals_of(&engine.db, "k").unwrap(), vec![fit]);
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_damaged_columnar_original_reads_as_none_and_is_restored_as_columns() {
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
    engine
        .db
        .execute(
            "UPDATE ride_originals SET body = zeroblob(8) WHERE activity_id = 'k'",
            [],
        )
        .unwrap();
    assert_eq!(original_of(&engine.db, "k").unwrap(), None);
    assert!(stored_original_of(&engine.db, "k").unwrap().is_none());

    assert!(restore_original(&engine.db, "k", [fit.as_slice()]).unwrap());
    assert_eq!(codec_of(&engine, "ride_originals", "k"), "fit-columns");
    assert_eq!(original_of(&engine.db, "k").unwrap(), Some(fit));
}

/// Flip one bit in the middle of the kept body of `key`.
fn flip_a_body_bit(engine: &PersistentEngine, key: &str) {
    let mut body: Vec<u8> = engine
        .db
        .query_row(
            "SELECT body FROM ride_originals WHERE activity_id = ?1",
            [key],
            |r| r.get(0),
        )
        .expect("body");
    let middle = body.len() / 2;
    body[middle] ^= 0x01;
    engine
        .db
        .execute(
            "UPDATE ride_originals SET body = ?1 WHERE activity_id = ?2",
            rusqlite::params![body, key],
        )
        .unwrap();
}

/// Scenario: the activity detail read asks whether a ride's kept original is
/// unreadable, under each codec.
///
/// Expected behaviour: the answer inflates or decodes the body and checks its
/// digest, and compresses nothing. An intact original reads as readable, and a
/// body with one flipped bit reads as unreadable.
#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn the_unreadable_flag_checks_the_body_without_compressing_the_file_again() {
    let engine = engine();
    keep_original(
        &engine.db,
        "columns",
        crate::persistence::SourceKind::Files,
        "fit",
        &long_fit(),
        1,
    )
    .unwrap();
    let text = b"not a fit file at all, just text ".repeat(50);
    keep_original(
        &engine.db,
        "plain",
        crate::persistence::SourceKind::Files,
        "gpx",
        &text,
        1,
    )
    .unwrap();
    assert_eq!(
        codec_of(&engine, "ride_originals", "columns"),
        "fit-columns"
    );
    assert_eq!(codec_of(&engine, "ride_originals", "plain"), "deflate");

    let before = super::deflate_calls();
    assert!(!original_unreadable(&engine.db, "columns"));
    assert!(!original_unreadable(&engine.db, "plain"));
    assert_eq!(super::deflate_calls() - before, 0);

    flip_a_body_bit(&engine, "columns");
    flip_a_body_bit(&engine, "plain");
    assert!(original_unreadable(&engine.db, "columns"));
    assert!(original_unreadable(&engine.db, "plain"));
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

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_pass_stops_at_its_limit_and_resumes_from_where_it_ended() {
    let engine = engine();
    for key in ["a", "b", "c"] {
        keep_as_deflate(&engine, key, &long_fit());
    }
    let first = reencode_deflate_originals(&engine.db, "", 2).unwrap();
    assert_eq!(first.converted, 2);
    let next = first.next.expect("more remain");
    let second = reencode_deflate_originals(&engine.db, &next, 2).unwrap();
    assert_eq!(second.converted, 1);
    assert_eq!(second.next, None);
    for key in ["a", "b", "c"] {
        assert_eq!(codec_of(&engine, "ride_originals", key), "fit-columns");
    }
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_deflate_original_in_extras_is_re_encoded_too() {
    let engine = engine();
    let fit = long_fit();
    let digest = crate::remote::digest::sha256(&[fit.as_slice()]);
    engine
        .db
        .execute(
            "INSERT INTO ride_original_extras
                (activity_id, sha256, source, format, raw_len, body, kept_at, body_codec)
             VALUES ('k', ?1, 'import', 'fit', ?2, ?3, 1, 'deflate')",
            rusqlite::params![
                digest.as_slice(),
                fit.len() as i64,
                super::deflate(&fit).unwrap()
            ],
        )
        .unwrap();

    let pass = reencode_deflate_originals(&engine.db, "", 10).unwrap();

    assert_eq!(pass.converted, 1);
    assert_eq!(
        codec_of(&engine, "ride_original_extras", "k"),
        "fit-columns"
    );
    assert_eq!(extra_originals_of(&engine.db, "k").unwrap(), vec![fit]);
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

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_health_text_not_in_canonical_form_is_stored_as_deflate_and_reads_back() {
    let engine = engine();
    let text = health_text();
    let spaced = text.replacen(',', ", ", 1);
    keep_original(
        &engine.db,
        "k",
        crate::persistence::SourceKind::HealthConnect,
        "health",
        spaced.as_bytes(),
        1,
    )
    .unwrap();

    assert_eq!(codec_of(&engine, "ride_originals", "k"), "deflate");
    assert_eq!(
        original_of(&engine.db, "k").unwrap(),
        Some(spaced.into_bytes())
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_damaged_health_body_reads_as_none_and_is_restored_as_columns() {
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
    engine
        .db
        .execute(
            "UPDATE ride_originals SET body = zeroblob(8) WHERE activity_id = 'k'",
            [],
        )
        .unwrap();
    assert_eq!(original_of(&engine.db, "k").unwrap(), None);

    assert!(restore_original(&engine.db, "k", [text.as_bytes()]).unwrap());
    assert_eq!(codec_of(&engine, "ride_originals", "k"), "health-columns");
    assert_eq!(
        original_of(&engine.db, "k").unwrap(),
        Some(text.into_bytes())
    );
}

#[test]
#[cfg_attr(not(feature = "vault"), ignore = "vault")]
fn a_health_original_set_aside_keeps_its_codec_and_reads_back() {
    let engine = engine();
    let text = health_text();
    set_aside(
        &engine.db,
        "k",
        crate::persistence::SourceKind::HealthConnect,
        "health",
        text.as_bytes(),
        1,
    )
    .unwrap();

    assert_eq!(
        codec_of(&engine, "ride_original_extras", "k"),
        "health-columns"
    );
    assert_eq!(
        extra_originals_of(&engine.db, "k").unwrap(),
        vec![text.into_bytes()]
    );
}
