//! Scenario: the library's backup key carries a recovery wrap always and a
//! platform wrap when the device can keep one, and changing the recovery key
//! rewraps the same data key.
//!
//! Expected behaviour: an archive opens with the recovery key as typed in
//! groups or lower case, and with the platform key; a wrong key is refused; an
//! archive sealed before a change still opens with the old recovery key.

use super::super::tests::{Counter, cheap_kdf};
use super::super::{Kind, PlatformKey, SealError, WrapBy, open_with_platform_key, seal};
use super::*;

const RECOVERY: &str = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

#[test]
fn the_recovery_key_is_twenty_six_base32_characters() {
    let text = make_recovery_key(&mut Counter(0)).unwrap();
    assert_eq!(text.len(), 26);
    assert!(text.chars().all(|c| matches!(c, 'A'..='Z' | '2'..='7')));
}

#[test]
fn a_key_with_no_platform_wrap_carries_the_recovery_wrap_alone() {
    let sealing = make_backup_key_with(cheap_kdf(), RECOVERY, None, &mut Counter(0)).unwrap();
    let roles: Vec<_> = sealing.wraps.iter().map(|w| w.by).collect();
    assert_eq!(roles, vec![WrapBy::Recovery]);
}

#[test]
fn an_archive_opens_with_the_recovery_key_in_any_spelling_and_the_platform_key() {
    let platform = PlatformKey::from_bytes([7; 32]);
    let text = RECOVERY.to_string();
    let sealing =
        make_backup_key_with(cheap_kdf(), &text, Some(&platform), &mut Counter(0)).unwrap();
    let archive = seal(b"payload", Kind::Record, &sealing, &mut Counter(90)).unwrap();

    let grouped: Vec<String> = text
        .as_bytes()
        .chunks(4)
        .map(|c| String::from_utf8(c.to_vec()).unwrap())
        .collect();
    let typed = grouped.join(" ").to_lowercase();
    assert_eq!(
        open_with_recovery_key(&archive, &text).unwrap().plaintext,
        b"payload"
    );
    assert_eq!(
        open_with_recovery_key(&archive, &typed).unwrap().plaintext,
        b"payload"
    );
    assert_eq!(
        open_with_platform_key(&archive, &platform)
            .unwrap()
            .plaintext,
        b"payload"
    );
}

#[test]
fn a_wrong_recovery_key_is_refused() {
    let sealing = make_backup_key_with(cheap_kdf(), RECOVERY, None, &mut Counter(0)).unwrap();
    let archive = seal(b"payload", Kind::Record, &sealing, &mut Counter(90)).unwrap();
    let wrong = "BBBBBBBBBBBBBBBBBBBBBBBBBB";
    assert_eq!(
        open_with_recovery_key(&archive, wrong).unwrap_err(),
        SealError::WrongSecret
    );
}

#[test]
fn changing_the_recovery_key_keeps_the_data_key_and_the_old_archive_opens() {
    let platform = PlatformKey::from_bytes([7; 32]);
    let old = RECOVERY.to_string();
    let sealing =
        make_backup_key_with(cheap_kdf(), &old, Some(&platform), &mut Counter(0)).unwrap();
    let before = seal(b"before", Kind::Record, &sealing, &mut Counter(90)).unwrap();

    let new = make_recovery_key(&mut Counter(200)).unwrap();
    let changed = rewrap_recovery_key(&sealing, &new, &mut Counter(201)).unwrap();
    assert_ne!(old, new);
    assert_eq!(changed.dek.as_bytes(), sealing.dek.as_bytes());
    assert_eq!(changed.key_id, sealing.key_id);
    let after = seal(b"after", Kind::Record, &changed, &mut Counter(91)).unwrap();

    assert_eq!(
        open_with_recovery_key(&after, &new).unwrap().plaintext,
        b"after"
    );
    assert_eq!(
        open_with_recovery_key(&after, &old).unwrap_err(),
        SealError::WrongSecret
    );
    assert_eq!(
        open_with_recovery_key(&before, &old).unwrap().plaintext,
        b"before"
    );
    assert_eq!(
        open_with_platform_key(&before, &platform)
            .unwrap()
            .plaintext,
        b"before"
    );
    assert_eq!(
        open_with_platform_key(&after, &platform).unwrap().plaintext,
        b"after"
    );
}
