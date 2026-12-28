//! A cipher provider over the pure Rust `aes`, `cbc`, `hmac`, `sha1` and `sha2`
//! crates. The cipher calls it through `SQLCIPHER_CRYPTO_CUSTOM=study_provider_setup`.
//! It does what the cipher's OpenSSL reference provider does: AES-256-CBC with
//! no padding, HMAC over one or two inputs, PBKDF2 and system randomness.

use crate::provider_abi::Provider;
use aes::{Aes256Dec, Aes256Enc};
use cbc::cipher::{array::Array, BlockModeDecrypt, BlockModeEncrypt, KeyIvInit};
use hmac::{Hmac, KeyInit, Mac};
use std::ffi::{c_char, c_int, c_uchar, c_void};

const OK: c_int = 0;
const ERROR: c_int = 1;

// The cipher's argument values, from its sqlcipher.h.
const HMAC_SHA1: c_int = 0;
const HMAC_SHA256: c_int = 1;
const HMAC_SHA512: c_int = 2;
const ENCRYPT: c_int = 1;

unsafe fn bytes<'a>(ptr: *const c_uchar, len: c_int) -> &'a [u8] {
    if ptr.is_null() || len <= 0 {
        &[]
    } else {
        std::slice::from_raw_parts(ptr, len as usize)
    }
}

/// One HMAC over `a` then `b`, written to `out`; the digest length, or None for
/// an algorithm the cipher does not define.
fn mac_into(algorithm: c_int, key: &[u8], a: &[u8], b: &[u8], out: &mut [u8]) -> Option<usize> {
    fn run<M: Mac + KeyInit>(key: &[u8], a: &[u8], b: &[u8], out: &mut [u8]) -> usize {
        let mut m = <M as KeyInit>::new_from_slice(key).expect("HMAC takes any key length");
        m.update(a);
        m.update(b);
        let tag = m.finalize().into_bytes();
        out[..tag.len()].copy_from_slice(&tag);
        tag.len()
    }
    Some(match algorithm {
        HMAC_SHA1 => run::<Hmac<sha1::Sha1>>(key, a, b, out),
        HMAC_SHA256 => run::<Hmac<sha2::Sha256>>(key, a, b, out),
        HMAC_SHA512 => run::<Hmac<sha2::Sha512>>(key, a, b, out),
        _ => return None,
    })
}

fn mac_len(algorithm: c_int) -> c_int {
    match algorithm {
        HMAC_SHA1 => 20,
        HMAC_SHA256 => 32,
        HMAC_SHA512 => 64,
        _ => 0,
    }
}

unsafe extern "C" fn name(_: *mut c_void) -> *const c_char {
    c"rustcrypto".as_ptr()
}

unsafe extern "C" fn version(_: *mut c_void) -> *const c_char {
    c"aes 0.9.4, cbc 0.2.1, hmac 0.13.0, sha1 0.11.0, sha2 0.11.1".as_ptr()
}

// The system generator needs no extra entropy.
unsafe extern "C" fn add_random(_: *mut c_void, _: *const c_void, _: c_int) -> c_int {
    OK
}

unsafe extern "C" fn random(_: *mut c_void, buffer: *mut c_void, length: c_int) -> c_int {
    if buffer.is_null() || length < 0 {
        return ERROR;
    }
    let out = std::slice::from_raw_parts_mut(buffer as *mut u8, length as usize);
    if getrandom::fill(out).is_ok() {
        OK
    } else {
        ERROR
    }
}

unsafe extern "C" fn hmac(
    _: *mut c_void,
    algorithm: c_int,
    key: *const c_uchar,
    key_sz: c_int,
    input: *const c_uchar,
    in_sz: c_int,
    input2: *const c_uchar,
    in2_sz: c_int,
    out: *mut c_uchar,
) -> c_int {
    let len = mac_len(algorithm);
    if input.is_null() || out.is_null() || len == 0 {
        return ERROR;
    }
    let out = std::slice::from_raw_parts_mut(out, len as usize);
    match mac_into(
        algorithm,
        bytes(key, key_sz),
        bytes(input, in_sz),
        bytes(input2, in2_sz),
        out,
    ) {
        Some(_) => OK,
        None => ERROR,
    }
}

/// PBKDF2 (RFC 8018) over the HMAC above.
unsafe extern "C" fn kdf(
    _: *mut c_void,
    algorithm: c_int,
    pass: *const c_uchar,
    pass_sz: c_int,
    salt: *const c_uchar,
    salt_sz: c_int,
    workfactor: c_int,
    key_sz: c_int,
    key: *mut c_uchar,
) -> c_int {
    let h = mac_len(algorithm) as usize;
    if h == 0 || key.is_null() || key_sz < 0 || workfactor < 1 {
        return ERROR;
    }
    let pass = bytes(pass, pass_sz);
    let salt = bytes(salt, salt_sz);
    let out = std::slice::from_raw_parts_mut(key, key_sz as usize);
    let (mut u, mut t) = ([0u8; 64], [0u8; 64]);
    for (i, chunk) in out.chunks_mut(h).enumerate() {
        let index = (i as u32 + 1).to_be_bytes();
        let mut salted = Vec::with_capacity(salt.len() + 4);
        salted.extend_from_slice(salt);
        salted.extend_from_slice(&index);
        mac_into(algorithm, pass, &salted, &[], &mut u);
        t[..h].copy_from_slice(&u[..h]);
        for _ in 1..workfactor {
            let prev = u;
            mac_into(algorithm, pass, &prev[..h], &[], &mut u);
            t[..h].iter_mut().zip(&u[..h]).for_each(|(a, b)| *a ^= b);
        }
        chunk.copy_from_slice(&t[..chunk.len()]);
    }
    OK
}

unsafe extern "C" fn cipher(
    _: *mut c_void,
    mode: c_int,
    key: *const c_uchar,
    key_sz: c_int,
    iv: *const c_uchar,
    input: *const c_uchar,
    in_sz: c_int,
    out: *mut c_uchar,
) -> c_int {
    if key.is_null() || iv.is_null() || input.is_null() || out.is_null() || in_sz < 0 {
        return ERROR;
    }
    let len = in_sz as usize;
    if len % 16 != 0 {
        return ERROR;
    }
    // The cipher passes separate buffers; a copy first makes overlap safe anyway.
    // Nothing is kept between calls: the cipher masks its keys in memory between
    // them, and a cached key schedule would undo that.
    std::ptr::copy(input, out, len);
    let buf = std::slice::from_raw_parts_mut(out, len);
    let (blocks, _) = Array::slice_as_chunks_mut(buf);
    let (key, iv) = (bytes(key, key_sz), bytes(iv, 16));
    if mode == ENCRYPT {
        match cbc::Encryptor::<Aes256Enc>::new_from_slices(key, iv) {
            Ok(mut e) => e.encrypt_blocks(blocks),
            Err(_) => return ERROR,
        }
    } else {
        match cbc::Decryptor::<Aes256Dec>::new_from_slices(key, iv) {
            Ok(mut d) => d.decrypt_blocks(blocks),
            Err(_) => return ERROR,
        }
    }
    OK
}

unsafe extern "C" fn get_cipher(_: *mut c_void) -> *const c_char {
    // The name OpenSSL gives the same cipher, so the cipher's pragmas read alike.
    c"AES-256-CBC".as_ptr()
}

unsafe extern "C" fn get_key_sz(_: *mut c_void) -> c_int {
    32
}

unsafe extern "C" fn get_iv_sz(_: *mut c_void) -> c_int {
    16
}

unsafe extern "C" fn get_block_sz(_: *mut c_void) -> c_int {
    16
}

unsafe extern "C" fn get_hmac_sz(_: *mut c_void, algorithm: c_int) -> c_int {
    mac_len(algorithm)
}

unsafe extern "C" fn ctx_init(_: *mut *mut c_void) -> c_int {
    OK
}

unsafe extern "C" fn ctx_free(_: *mut *mut c_void) -> c_int {
    OK
}

unsafe extern "C" fn fips_status(_: *mut c_void) -> c_int {
    0
}

/// The cipher calls this once, from its first initialisation, to fill in the provider.
///
/// # Safety
/// `p` points at a provider the cipher allocated.
#[no_mangle]
pub unsafe extern "C" fn study_provider_setup(p: *mut Provider) -> c_int {
    if p.is_null() {
        return ERROR;
    }
    p.write(Provider {
        init: None,
        shutdown: None,
        get_provider_name: name,
        add_random,
        random,
        hmac,
        kdf,
        cipher,
        get_cipher,
        get_key_sz,
        get_iv_sz,
        get_block_sz,
        get_hmac_sz,
        ctx_init,
        ctx_free,
        fips_status,
        get_provider_version: version,
        next: std::ptr::null_mut(),
    });
    OK
}
