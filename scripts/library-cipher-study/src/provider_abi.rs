//! The cipher's provider table, which a custom provider fills in and the
//! primitive timings read back.

use std::ffi::{c_char, c_int, c_uchar, c_void};

/// The cipher's `sqlcipher_provider` as of 4.19.0; the field order is its ABI.
#[repr(C)]
pub struct Provider {
    pub init: Option<unsafe extern "C" fn() -> c_int>,
    pub shutdown: Option<unsafe extern "C" fn()>,
    pub get_provider_name: unsafe extern "C" fn(*mut c_void) -> *const c_char,
    pub add_random: unsafe extern "C" fn(*mut c_void, *const c_void, c_int) -> c_int,
    pub random: unsafe extern "C" fn(*mut c_void, *mut c_void, c_int) -> c_int,
    pub hmac: unsafe extern "C" fn(
        *mut c_void,
        c_int,
        *const c_uchar,
        c_int,
        *const c_uchar,
        c_int,
        *const c_uchar,
        c_int,
        *mut c_uchar,
    ) -> c_int,
    pub kdf: unsafe extern "C" fn(
        *mut c_void,
        c_int,
        *const c_uchar,
        c_int,
        *const c_uchar,
        c_int,
        c_int,
        c_int,
        *mut c_uchar,
    ) -> c_int,
    pub cipher: unsafe extern "C" fn(
        *mut c_void,
        c_int,
        *const c_uchar,
        c_int,
        *const c_uchar,
        *const c_uchar,
        c_int,
        *mut c_uchar,
    ) -> c_int,
    pub get_cipher: unsafe extern "C" fn(*mut c_void) -> *const c_char,
    pub get_key_sz: unsafe extern "C" fn(*mut c_void) -> c_int,
    pub get_iv_sz: unsafe extern "C" fn(*mut c_void) -> c_int,
    pub get_block_sz: unsafe extern "C" fn(*mut c_void) -> c_int,
    pub get_hmac_sz: unsafe extern "C" fn(*mut c_void, c_int) -> c_int,
    pub ctx_init: unsafe extern "C" fn(*mut *mut c_void) -> c_int,
    pub ctx_free: unsafe extern "C" fn(*mut *mut c_void) -> c_int,
    pub fips_status: unsafe extern "C" fn(*mut c_void) -> c_int,
    pub get_provider_version: unsafe extern "C" fn(*mut c_void) -> *const c_char,
    pub next: *mut Provider,
}

extern "C" {
    /// The provider the cipher registered at its first initialisation.
    pub fn sqlcipher_get_provider() -> *mut Provider;
}
