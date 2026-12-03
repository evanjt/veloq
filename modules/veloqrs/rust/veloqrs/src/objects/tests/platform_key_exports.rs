//! Scenario: the app makes a platform key, adds its wrap to the seal it
//! holds, and opens a sealed record with the key alone.
//!
//! Expected behaviour: the wrapped seal keeps its data key, id and other
//! wraps and carries one platform wrap, a second wrap replaces the first, and
//! a key of the wrong length is refused.

use super::*;
use crate::persistence::seal::{OsRandom, Sealing, open_with_platform_key, seal};

fn held_seal() -> FfiSeal {
    let mut rng = OsRandom;
    FfiSeal::from(Sealing::new(b"recovery words", &mut rng).unwrap())
}

#[test]
fn the_wrap_call_adds_one_platform_wrap_and_keeps_the_rest() {
    let engine = VeloqEngine;
    let held = held_seal();
    let key = engine.make_platform_key().unwrap();
    assert_eq!(key.len(), 32);

    let first = engine.wrap_platform_key(held.clone(), key.clone()).unwrap();
    assert_eq!(first.dek, held.dek);
    assert_eq!(first.key_id, held.key_id);
    assert_eq!(first.kdf_salt, held.kdf_salt);
    let roles: Vec<_> = first.wraps.iter().map(|w| w.by.as_str()).collect();
    assert_eq!(roles, ["secret", "platform"]);

    let other = engine.make_platform_key().unwrap();
    let second = engine.wrap_platform_key(first.clone(), other).unwrap();
    assert_eq!(
        second.wraps.iter().filter(|w| w.by == "platform").count(),
        1
    );
    let platform = |seal: &FfiSeal| seal.wraps.iter().find(|w| w.by == "platform").cloned();
    assert_ne!(
        platform(&first).unwrap().wrapped,
        platform(&second).unwrap().wrapped
    );
}

#[test]
fn a_record_sealed_with_the_wrapped_seal_opens_with_the_made_key() {
    let engine = VeloqEngine;
    let key = engine.make_platform_key().unwrap();
    let wrapped = engine.wrap_platform_key(held_seal(), key.clone()).unwrap();
    let sealing = Sealing::try_from(wrapped).unwrap();
    let bytes = seal(
        b"payload",
        crate::persistence::seal::Kind::Record,
        &sealing,
        &mut OsRandom,
    )
    .unwrap();
    let platform = crate::persistence::seal::PlatformKey::from_slice(&key).unwrap();
    assert_eq!(
        open_with_platform_key(&bytes, &platform).unwrap().plaintext,
        b"payload"
    );
}

#[test]
fn a_platform_key_of_the_wrong_length_is_refused() {
    let engine = VeloqEngine;
    assert!(engine.wrap_platform_key(held_seal(), vec![1; 31]).is_err());
    assert!(engine.wrap_platform_key(held_seal(), Vec::new()).is_err());
}
