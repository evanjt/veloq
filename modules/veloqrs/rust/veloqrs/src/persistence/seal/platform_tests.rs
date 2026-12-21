//! Scenario: a sealed record carries a wrap under a 32-byte key the platform
//! keeps for the athlete beside the recovery key's wrap, so a restore on a
//! new phone opens it without typing anything.
//!
//! Expected behaviour: either key opens the record, a wrong key and a key of
//! another role are refused before the payload is read, a role is wrapped once,
//! and the wrap's bytes are fixed by the format.

use super::super::layout::{KEY_ID_LEN, KEY_LEN, NONCE_LEN};
use super::super::tests::{Counter, Stream, cheap_sealing};
use super::super::{Dek, Kind, SealError, Sealing, WrapBy, open, seal, wrap_dek};
use super::*;

fn archive_with_both_wraps(platform: &PlatformKey) -> (Vec<u8>, Sealing) {
    let mut sealing = cheap_sealing(b"1234");
    sealing.wraps.clear();
    let mut rng = Counter(50);
    sealing.wraps.push(
        wrap_dek(
            &sealing.dek,
            &sealing.key_id,
            WrapBy::Recovery,
            b"recovery-words",
            &sealing.kdf,
            &mut rng,
        )
        .unwrap(),
    );
    sealing
        .wraps
        .push(wrap_platform(&sealing.dek, &sealing.key_id, platform, &mut rng).unwrap());
    let archive = seal(b"record payload", Kind::Record, &sealing, &mut Counter(100)).unwrap();
    (archive, sealing)
}

#[test]
fn the_platform_wrap_matches_the_format_vector() {
    let dek = Dek::from_bytes([0x11; KEY_LEN]);
    let key = PlatformKey::from_bytes([0x33; KEY_LEN]);
    let wrap = wrap_platform(
        &dek,
        &[0x22; KEY_ID_LEN],
        &key,
        &mut Stream::new(vec![0x44; NONCE_LEN]),
    )
    .unwrap();
    assert_eq!(wrap.by, WrapBy::Platform);
    assert_eq!(wrap.nonce, [0x44; NONCE_LEN]);
    // Computed outside this crate: HKDF-SHA256 with an empty salt and the info
    // `veloq-sealed-platform-wrap-v1 || key_id || "platform"`, then AES-256-GCM
    // with the associated data `key_id || "platform"`.
    assert_eq!(
        wrap.wrapped.to_vec(),
        super::super::tests::unhex(
            "c7eb9818c9d83bc99d01939b105b3de846c6fd76d2d778515512ce0bfdceaa12\
             afb5acefdf347b190178cca35bb9c2d9"
        )
    );
}

#[test]
fn a_record_with_platform_and_recovery_wraps_opens_with_either_key() {
    let platform = PlatformKey::from_bytes([9; KEY_LEN]);
    let (archive, sealing) = archive_with_both_wraps(&platform);

    let by_platform = open_with_platform_key(&archive, &platform).unwrap();
    assert_eq!(by_platform.plaintext, b"record payload");
    assert_eq!(by_platform.sealing.dek.as_bytes(), sealing.dek.as_bytes());

    let by_recovery = open(&archive, b"recovery-words").unwrap();
    assert_eq!(by_recovery.plaintext, b"record payload");
}

#[test]
fn a_wrong_platform_key_is_refused_before_the_payload_is_read() {
    let platform = PlatformKey::from_bytes([9; KEY_LEN]);
    let (mut archive, _) = archive_with_both_wraps(&platform);
    let last = archive.len() - 1;
    archive[last] ^= 1;
    let wrong = PlatformKey::from_bytes([10; KEY_LEN]);
    assert_eq!(
        open_with_platform_key(&archive, &wrong).unwrap_err(),
        SealError::WrongSecret
    );
    assert_eq!(
        open_with_platform_key(&archive, &platform).unwrap_err(),
        SealError::Damaged
    );
}

#[test]
fn a_record_wraps_the_platform_role_once() {
    let platform = PlatformKey::from_bytes([9; KEY_LEN]);
    let (_, mut sealing) = archive_with_both_wraps(&platform);
    let again = wrap_platform(&sealing.dek, &sealing.key_id, &platform, &mut Counter(70)).unwrap();
    sealing.wraps.push(again);
    assert!(matches!(
        seal(b"payload", Kind::Record, &sealing, &mut Counter(100)),
        Err(SealError::BadHeader(_))
    ));
}

#[test]
fn rewrapping_the_platform_role_keeps_the_recovery_wrap_and_the_data_key() {
    let old = PlatformKey::from_bytes([9; KEY_LEN]);
    let new = PlatformKey::from_bytes([10; KEY_LEN]);
    let (_, sealing) = archive_with_both_wraps(&old);
    let recovery_before = sealing
        .wraps
        .iter()
        .find(|wrap| wrap.by == WrapBy::Recovery)
        .unwrap()
        .clone();

    let next = rewrap_platform(&sealing, &new, &mut Counter(80)).unwrap();
    assert_eq!(next.dek.as_bytes(), sealing.dek.as_bytes());
    assert_eq!(next.wraps.len(), 2);
    assert!(next.wraps.contains(&recovery_before));

    let archive = seal(b"later", Kind::Record, &next, &mut Counter(100)).unwrap();
    assert_eq!(
        open_with_platform_key(&archive, &new).unwrap().plaintext,
        b"later"
    );
    assert_eq!(
        open_with_platform_key(&archive, &old).unwrap_err(),
        SealError::WrongSecret
    );
    assert_eq!(
        open(&archive, b"recovery-words").unwrap().plaintext,
        b"later"
    );
}

#[test]
fn every_wrap_set_and_presented_key_opens_only_what_the_model_allows() {
    let platform = PlatformKey::from_bytes([9; KEY_LEN]);
    let (with_both, _) = archive_with_both_wraps(&platform);
    let recovery_only = seal(
        b"record payload",
        Kind::Record,
        &cheap_sealing(b"1234"),
        &mut Counter(100),
    )
    .unwrap();
    let wrong = PlatformKey::from_bytes([10; KEY_LEN]);

    for (archive, has_platform_wrap) in [(&with_both, true), (&recovery_only, false)] {
        let right_key = open_with_platform_key(archive, &platform);
        let wrong_key = open_with_platform_key(archive, &wrong);
        let as_typed = open(archive, platform.as_bytes());
        if has_platform_wrap {
            assert_eq!(right_key.unwrap().plaintext, b"record payload");
        } else {
            assert_eq!(right_key.unwrap_err(), SealError::WrongSecret);
        }
        assert_eq!(wrong_key.unwrap_err(), SealError::WrongSecret);
        assert_eq!(as_typed.unwrap_err(), SealError::WrongSecret);
    }
}

#[test]
fn a_platform_key_is_accepted_at_exactly_32_bytes_and_each_draw_differs() {
    let bytes = [5u8; 64];
    for len in 0..=bytes.len() {
        let made = PlatformKey::from_slice(&bytes[..len]);
        if len == KEY_LEN {
            assert_eq!(made.unwrap().as_bytes(), &[5u8; KEY_LEN]);
        } else {
            assert_eq!(made.unwrap_err(), SealError::BadPlatformKey, "length {len}");
        }
    }

    let mut rng = Counter(0);
    let draws: Vec<_> = (0..8)
        .map(|_| *make_platform_key(&mut rng).unwrap().as_bytes())
        .collect();
    for (at, draw) in draws.iter().enumerate() {
        assert!(!draws[..at].contains(draw), "draw {at} repeated");
    }
}
