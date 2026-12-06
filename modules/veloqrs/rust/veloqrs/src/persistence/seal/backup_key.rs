//! The backup key a library seals under: one data key with a recovery wrap
//! always, and a platform wrap when the device keeps a key that reaches a new
//! phone.
//!
//! The recovery key is 16 random bytes written as 26 RFC 4648 base32
//! characters. It is typed back as text, so it is normalised before it is
//! hashed: spaces and hyphens removed and letters upper-cased. The wrap hashes
//! the normalised text like any other secret.

use super::{
    Dek, KEY_ID_LEN, KdfParams, Opened, PlatformKey, Randomness, SealError, Sealing, WrapBy, open,
    random, rewrap, wrap_dek, wrap_platform,
};

const RECOVERY_BYTES: usize = 16;
const BASE32: &[u8; 32] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/// A new recovery key, as 26 base32 characters.
///
/// # Errors
///
/// Fails when the random source does.
pub fn make_recovery_key(rng: &mut dyn Randomness) -> Result<String, SealError> {
    let bytes = random::<RECOVERY_BYTES>(rng)?;
    let mut text = String::with_capacity(26);
    let mut buffer = 0u32;
    let mut bits = 0u32;
    for byte in bytes {
        buffer = (buffer << 8) | u32::from(byte);
        bits += 8;
        while bits >= 5 {
            bits -= 5;
            text.push(char::from(BASE32[((buffer >> bits) & 31) as usize]));
        }
    }
    if bits > 0 {
        text.push(char::from(BASE32[((buffer << (5 - bits)) & 31) as usize]));
    }
    Ok(text)
}

/// The recovery key as it is hashed: whitespace and hyphens removed, letters
/// upper-cased.
#[must_use]
pub fn normalise_recovery_key(text: &str) -> String {
    text.chars()
        .filter(|c| !c.is_whitespace() && *c != '-')
        .flat_map(char::to_uppercase)
        .collect()
}

/// A new data key with a recovery wrap under `recovery_key`, and a platform
/// wrap when a platform key is given.
///
/// # Errors
///
/// Fails when the random source or the derivation does.
pub fn make_backup_key_with(
    kdf: KdfParams,
    recovery_key: &str,
    platform: Option<&PlatformKey>,
    rng: &mut dyn Randomness,
) -> Result<Sealing, SealError> {
    let dek = Dek::generate(rng)?;
    let key_id = random::<KEY_ID_LEN>(rng)?;
    let recovery = wrap_dek(
        &dek,
        &key_id,
        WrapBy::Recovery,
        normalise_recovery_key(recovery_key).as_bytes(),
        &kdf,
        rng,
    )?;
    let mut wraps = vec![recovery];
    if let Some(key) = platform {
        wraps.push(wrap_platform(&dek, &key_id, key, rng)?);
    }
    Ok(Sealing {
        dek,
        key_id,
        kdf,
        wraps,
    })
}

/// The same data key under a new recovery key, which replaces the recovery
/// wrap and leaves the platform wrap.
///
/// # Errors
///
/// Fails when the random source or the derivation does.
pub fn rewrap_recovery_key(
    sealing: &Sealing,
    recovery_key: &str,
    rng: &mut dyn Randomness,
) -> Result<Sealing, SealError> {
    rewrap(
        sealing,
        WrapBy::Recovery,
        normalise_recovery_key(recovery_key).as_bytes(),
        rng,
    )
}

/// Open a container with the recovery key as the athlete typed it.
///
/// # Errors
///
/// As [`open`].
pub fn open_with_recovery_key(bytes: &[u8], recovery_key: &str) -> Result<Opened, SealError> {
    open(bytes, normalise_recovery_key(recovery_key).as_bytes())
}

#[cfg(all(test, not(veloq_unseal)))]
#[path = "backup_key_tests.rs"]
mod tests;
