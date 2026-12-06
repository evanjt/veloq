//! The platform wrap: the data key sealed under a 32-byte key the operating
//! system keeps for the athlete, in the synced keychain on iOS and in Block
//! Store on Android, so a restore on a new phone opens without a typed secret.
//!
//! The platform key is random and already has full strength, so the wrap's key
//! comes from HKDF-SHA256 over it (RFC 5869) with an empty salt, and no
//! Argon2id runs. The info is the label `veloq-sealed-platform-wrap-v1`, then
//! the key id, then the role tag `platform`, so a key made for one data key
//! never derives another's wrap key. The wrap is AES-256-GCM of the data key
//! with the key id and the role tag as associated data, as for every wrap.

use zeroize::Zeroizing;

use super::layout::{KEY_ID_LEN, KEY_LEN, NONCE_LEN, WRAPPED_LEN};
use super::{
    Dek, Opened, Randomness, SealError, Sealing, Wrap, WrapBy, aead, open_payload, open_wrap,
    parse, random, wrap_aad,
};
use crate::remote::digest::hmac_sha256;

const INFO_LABEL: &[u8] = b"veloq-sealed-platform-wrap-v1";

/// The key the platform keeps, cleared from memory when it drops.
pub struct PlatformKey(Zeroizing<[u8; KEY_LEN]>);

impl PlatformKey {
    #[must_use]
    pub fn from_bytes(bytes: [u8; KEY_LEN]) -> Self {
        Self(Zeroizing::new(bytes))
    }

    /// # Errors
    ///
    /// Fails unless `bytes` is exactly 32 bytes.
    pub fn from_slice(bytes: &[u8]) -> Result<Self, SealError> {
        <[u8; KEY_LEN]>::try_from(bytes)
            .map(Self::from_bytes)
            .map_err(|_| SealError::BadPlatformKey)
    }

    #[must_use]
    pub fn as_bytes(&self) -> &[u8; KEY_LEN] {
        &self.0
    }
}

impl Clone for PlatformKey {
    fn clone(&self) -> Self {
        Self::from_bytes(*self.0)
    }
}

impl std::fmt::Debug for PlatformKey {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("PlatformKey(..)")
    }
}

/// A new random platform key.
///
/// # Errors
///
/// Fails when the random source does.
pub fn make_platform_key(rng: &mut dyn Randomness) -> Result<PlatformKey, SealError> {
    random(rng).map(PlatformKey::from_bytes)
}

/// HKDF-SHA256 with an empty salt and one 32-byte output block.
fn derive_kek(key: &PlatformKey, key_id: [u8; KEY_ID_LEN]) -> Zeroizing<[u8; KEY_LEN]> {
    // An empty salt is a block of zeros as long as the hash output.
    let prk = Zeroizing::new(hmac_sha256(&[0u8; KEY_LEN], &[key.as_bytes()]));
    let okm = hmac_sha256(
        prk.as_slice(),
        &[INFO_LABEL, &key_id, WrapBy::Platform.tag(), &[1u8]],
    );
    Zeroizing::new(okm)
}

/// Seal `dek` under the platform key.
///
/// # Errors
///
/// Fails when the random source does.
pub fn wrap_platform(
    dek: &Dek,
    key_id: &[u8; KEY_ID_LEN],
    key: &PlatformKey,
    rng: &mut dyn Randomness,
) -> Result<Wrap, SealError> {
    let kek = derive_kek(key, *key_id);
    let nonce = random::<NONCE_LEN>(rng)?;
    let sealed = aead::encrypt(
        &kek,
        &nonce,
        &wrap_aad(*key_id, WrapBy::Platform),
        dek.as_bytes(),
    )
    .map_err(|_| SealError::Damaged)?;
    let wrapped =
        <[u8; WRAPPED_LEN]>::try_from(sealed.as_slice()).map_err(|_| SealError::Damaged)?;
    Ok(Wrap {
        by: WrapBy::Platform,
        nonce,
        wrapped,
    })
}

/// The same data key under a new platform key, which replaces the platform
/// wrap and leaves every other.
///
/// # Errors
///
/// Fails when the random source does.
pub fn rewrap_platform(
    sealing: &Sealing,
    key: &PlatformKey,
    rng: &mut dyn Randomness,
) -> Result<Sealing, SealError> {
    let wrap = wrap_platform(&sealing.dek, &sealing.key_id, key, rng)?;
    let mut next = sealing.clone();
    next.wraps
        .retain(|existing| existing.by != WrapBy::Platform);
    next.wraps.push(wrap);
    Ok(next)
}

/// Open a container with the platform key, which opens the platform wrap and
/// no other. A key no platform wrap opens is [`SealError::WrongSecret`] and the
/// payload is never read.
///
/// # Errors
///
/// Fails when the bytes are not a container this build can read, when the key
/// opens no platform wrap, or when the payload fails authentication.
pub fn open_with_platform_key(bytes: &[u8], key: &PlatformKey) -> Result<Opened, SealError> {
    let parsed = parse(bytes)?;
    let kek = derive_kek(key, parsed.header.key_id);
    let dek = open_wrap(&parsed.header, &kek, |by| by == WrapBy::Platform)?;
    open_payload(parsed, dek)
}

#[cfg(all(test, not(veloq_unseal)))]
#[path = "platform_tests.rs"]
mod tests;
