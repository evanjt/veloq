//! Bytes sealed under the 32-byte secret the platform keeps for this device
//! alone (the keychain on iOS, the Keystore on Android), for what the library
//! holds that must not be readable from a copy of the file.
//!
//! The secret is random and already has full strength, so the cipher key is
//! HMAC-SHA256 of a fixed label keyed by the secret, and the sealed bytes are a
//! fresh 12-byte nonce followed by AES-256-GCM of the message with the caller's
//! associated data. A secret that did not seal the bytes opens nothing.

use super::layout::{KEY_LEN, NONCE_LEN};
use super::{PlatformKey, Randomness, SealError, aead, random};
use crate::remote::digest::hmac_sha256;
use zeroize::Zeroizing;

const KEY_LABEL: &[u8] = b"veloq-device-secret-seal-v1";

fn cipher_key(secret: &PlatformKey) -> Zeroizing<[u8; KEY_LEN]> {
    Zeroizing::new(hmac_sha256(secret.as_bytes(), &[KEY_LABEL]))
}

/// `message` sealed under `secret`, bound to `aad`.
///
/// # Errors
///
/// Fails when the random source does.
pub fn seal_with_device_secret(
    secret: &PlatformKey,
    aad: &[u8],
    message: &[u8],
    rng: &mut dyn Randomness,
) -> Result<Vec<u8>, SealError> {
    let nonce = random::<NONCE_LEN>(rng)?;
    let sealed =
        aead::encrypt(&cipher_key(secret), &nonce, aad, message).map_err(|_| SealError::Damaged)?;
    let mut out = nonce.to_vec();
    out.extend_from_slice(&sealed);
    Ok(out)
}

/// The message `sealed` holds, when `secret` sealed it under `aad`.
///
/// # Errors
///
/// [`SealError::WrongSecret`] when the bytes do not authenticate under the
/// secret and `aad`, [`SealError::Truncated`] when they are too short.
pub fn open_with_device_secret(
    secret: &PlatformKey,
    aad: &[u8],
    sealed: &[u8],
) -> Result<Zeroizing<Vec<u8>>, SealError> {
    let (nonce, body) = sealed
        .split_first_chunk::<NONCE_LEN>()
        .ok_or(SealError::Truncated)?;
    aead::decrypt(&cipher_key(secret), nonce, aad, body)
        .map(Zeroizing::new)
        .map_err(|_| SealError::WrongSecret)
}

#[cfg(all(test, not(veloq_unseal)))]
mod tests {
    use super::*;
    use crate::persistence::seal::OsRandom;

    fn key(byte: u8) -> PlatformKey {
        PlatformKey::from_bytes([byte; 32])
    }

    #[test]
    fn sealed_bytes_open_only_under_their_secret_and_context() {
        let sealed = seal_with_device_secret(&key(1), b"ctx", b"private", &mut OsRandom).unwrap();
        assert!(!sealed.windows(7).any(|w| w == b"private"));
        let opened = open_with_device_secret(&key(1), b"ctx", &sealed).unwrap();
        assert_eq!(opened.as_slice(), b"private");
        assert_eq!(
            open_with_device_secret(&key(2), b"ctx", &sealed).unwrap_err(),
            SealError::WrongSecret
        );
        assert_eq!(
            open_with_device_secret(&key(1), b"other", &sealed).unwrap_err(),
            SealError::WrongSecret
        );
        assert_eq!(
            open_with_device_secret(&key(1), b"ctx", &sealed[..5]).unwrap_err(),
            SealError::Truncated
        );
    }
}
