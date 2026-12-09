//! The C entry the iOS background task calls.
//!
//! The twin of `jni.rs`: the task runs with no JavaScript, so it reads the job
//! itself to learn when it ends. The decision is [`super::notice_json`], tested
//! on the host. Not gated on the target, because a C symbol costs nothing
//! elsewhere and the test that links it by name runs on the host.

use std::ffi::{CString, c_char};

/// The job's state and counts as the JSON `notice_json` writes, or null when
/// the string could not be made. The caller hands it to
/// `veloq_push_string_free`.
#[unsafe(no_mangle)]
pub extern "C" fn veloq_import_progress() -> *mut c_char {
    crate::ffi_refuse_on_panic("import progress", std::ptr::null_mut(), || {
        let json = super::notice_json(&super::progress_now());
        CString::new(json).map_or(std::ptr::null_mut(), CString::into_raw)
    })
}
