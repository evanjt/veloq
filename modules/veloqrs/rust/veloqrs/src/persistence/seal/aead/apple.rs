//! AES-256-GCM from CryptoKit, through the Swift bridge in `veloq-link`, which
//! is the public interface Apple offers for it.

use super::super::layout::{KEY_LEN, NONCE_LEN};
use super::Failed;

pub(super) fn encrypt(
    key: &[u8; KEY_LEN],
    nonce: &[u8; NONCE_LEN],
    aad: &[u8],
    message: &[u8],
) -> Result<Vec<u8>, Failed> {
    veloq_link::aes_gcm::encrypt(key, nonce, aad, message).map_err(|_| Failed)
}

pub(super) fn decrypt(
    key: &[u8; KEY_LEN],
    nonce: &[u8; NONCE_LEN],
    aad: &[u8],
    sealed: &[u8],
) -> Result<Vec<u8>, Failed> {
    veloq_link::aes_gcm::decrypt(key, nonce, aad, sealed).map_err(|_| Failed)
}
