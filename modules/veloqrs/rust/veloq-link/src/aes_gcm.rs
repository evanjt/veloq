//! AES-256-GCM through CryptoKit's public interface, for Apple targets.
//!
//! The nonce is 12 bytes and the tag is 16, appended to the ciphertext. A Swift
//! bridge (`swift/AesGcm.swift`, compiled by the build script) does the work, so
//! no crate and no private system interface carries the cipher.

pub const KEY_LEN: usize = 32;
pub const NONCE_LEN: usize = 12;
pub const TAG_LEN: usize = 16;

/// The input did not authenticate, or could not be processed.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Failed;

unsafe extern "C" {
    fn veloq_aes_gcm_seal(
        key: *const u8,
        nonce: *const u8,
        aad: *const u8,
        aad_len: usize,
        input: *const u8,
        input_len: usize,
        output: *mut u8,
        tag: *mut u8,
    ) -> i32;
    fn veloq_aes_gcm_open(
        key: *const u8,
        nonce: *const u8,
        aad: *const u8,
        aad_len: usize,
        input: *const u8,
        input_len: usize,
        tag: *const u8,
        output: *mut u8,
    ) -> i32;
}

/// Ciphertext followed by the 16-byte tag, authenticating `aad` as well.
pub fn encrypt(
    key: &[u8; KEY_LEN],
    nonce: &[u8; NONCE_LEN],
    aad: &[u8],
    message: &[u8],
) -> Result<Vec<u8>, Failed> {
    let mut out = vec![0u8; message.len() + TAG_LEN];
    let (body, tag) = out.split_at_mut(message.len());
    // SAFETY: every pointer is to a live slice of the length passed beside it.
    // `body` holds `message.len()` bytes and `tag` holds `TAG_LEN`, which is what
    // the call writes. An empty slice's pointer is non-null and never read.
    let status = unsafe {
        veloq_aes_gcm_seal(
            key.as_ptr(),
            nonce.as_ptr(),
            aad.as_ptr(),
            aad.len(),
            message.as_ptr(),
            message.len(),
            body.as_mut_ptr(),
            tag.as_mut_ptr(),
        )
    };
    if status == 0 { Ok(out) } else { Err(Failed) }
}

/// The message from ciphertext followed by its tag. Nothing is returned unless
/// the tag authenticates the ciphertext and `aad`.
pub fn decrypt(
    key: &[u8; KEY_LEN],
    nonce: &[u8; NONCE_LEN],
    aad: &[u8],
    sealed: &[u8],
) -> Result<Vec<u8>, Failed> {
    if sealed.len() < TAG_LEN {
        return Err(Failed);
    }
    let (body, tag) = sealed.split_at(sealed.len() - TAG_LEN);
    let mut out = vec![0u8; body.len()];
    // SAFETY: every pointer is to a live slice of the length passed beside it.
    // `out` holds `body.len()` bytes, which is what the call writes, and `tag`
    // is `TAG_LEN` bytes, which is what it reads.
    let status = unsafe {
        veloq_aes_gcm_open(
            key.as_ptr(),
            nonce.as_ptr(),
            aad.as_ptr(),
            aad.len(),
            body.as_ptr(),
            body.len(),
            tag.as_ptr(),
            out.as_mut_ptr(),
        )
    };
    if status == 0 { Ok(out) } else { Err(Failed) }
}
