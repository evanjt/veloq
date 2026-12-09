//! The phone's end of a watch link: a watch's request is a link request, and
//! the engine answers it, so the native side decides nothing about versions.

use super::protocol::{hello_answer, negotiate, refusal};
use crate::persistence::read_pool;
use serde_json::{Value, json};

/// The id a hello made from a version range alone carries.
const HELLO_ID: u64 = 0;

/// The answer to a watch that speaks versions `min` through `max`: the
/// highest version both hold, or the refusal naming both ranges.
#[must_use]
pub fn hello_reply(min: u32, max: u32) -> String {
    hello_reply_from(min, max, None)
}

/// [`hello_reply`] from a watch that names its `platform` (`ios` or
/// `android`), which is then listed in Settings as having read the library.
#[must_use]
pub fn hello_reply_from(min: u32, max: u32, platform: Option<&str>) -> String {
    let request = json!({
        "id": HELLO_ID,
        "method": "link.hello",
        "params": { "protocol": max, "minProtocol": min, "page": "watch", "platform": platform },
    })
    .to_string();
    answer(&request)
}

/// Answer one link request from a watch. A request outside the version window
/// is refused, a hello is answered from the window, and any other method is
/// answered from a read: a write is unknown here.
#[must_use]
pub fn answer(request: &str) -> String {
    if let Some(refused) = refusal(request) {
        return refused;
    }
    let parsed: Value = serde_json::from_str(request).unwrap_or_default();
    if parsed["method"] == "link.hello" {
        let params = &parsed["params"];
        let max = params["protocol"]
            .as_u64()
            .and_then(|v| u32::try_from(v).ok());
        let min = params["minProtocol"]
            .as_u64()
            .and_then(|v| u32::try_from(v).ok())
            .or(max);
        if let (Some(min), Some(max)) = (min, max)
            && let Some(protocol) = negotiate(min, max)
        {
            if let Some(platform) = params["platform"].as_str() {
                record_hello(platform);
            }
            let answer = hello_answer("", protocol, None);
            return json!({ "id": parsed["id"], "result": answer }).to_string();
        }
    }
    let caller = super::protocol::Caller {
        reach: super::protocol::Reach::Watch,
        ..super::protocol::Caller::default()
    };
    read_pool::with_read_conn(|conn| super::protocol::answer_from(conn, &caller, request))
        .unwrap_or_else(|| {
            json!({ "id": parsed["id"], "error": "engine not initialised" }).to_string()
        })
}

/// Answer one link request from a watch that woke the app, opening the engine at `db_path` when
/// it is closed. The reply is the link's own, so it carries the watch's request id. None when no
/// database file is there, which would otherwise be created empty, or when the engine will not
/// open; the watch then keeps the last answer it holds.
#[must_use]
pub fn answer_at(db_path: &str, request: &str) -> Option<String> {
    if !std::path::Path::new(db_path).is_file() {
        log::warn!("[watch] a request found no database");
        return None;
    }
    if let Err(e) = crate::push::open_native_engine(db_path) {
        log::warn!("[watch] a request could not open the engine: {e}");
        return None;
    }
    Some(answer(request))
}

/// Keep that a watch on `platform` said hello. A platform other than `ios` or
/// `android` is not recorded, and a hello is answered whether or not the
/// record is written.
fn record_hello(platform: &str) {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |elapsed| i64::try_from(elapsed.as_secs()).unwrap_or(0));
    crate::persistence::settings_conn::with_settings_conn(|conn| {
        crate::persistence::linked_devices::record_watch(conn, platform, now)
    });
}

mod c {
    use std::ffi::{CStr, CString, c_char};

    /// Answer one link request, a NUL-terminated UTF-8 string, with a string
    /// the caller frees through `veloq_watch_free`. Null for a null request.
    #[unsafe(no_mangle)]
    pub extern "C" fn veloq_watch_answer(request: *const c_char) -> *mut c_char {
        crate::ffi_refuse_on_panic("watch answer", std::ptr::null_mut(), || {
            if request.is_null() {
                return std::ptr::null_mut();
            }
            // SAFETY: the caller passes a NUL-terminated string that outlives the call.
            let request = unsafe { CStr::from_ptr(request) }.to_string_lossy();
            CString::new(super::answer(&request)).map_or(std::ptr::null_mut(), CString::into_raw)
        })
    }

    /// Answer one link request, opening the engine at `db_path` when it is closed. Blocks, so the
    /// caller runs it off its main thread. Null for a null argument, a missing database or an
    /// engine that will not open; freed through `veloq_watch_free` otherwise.
    #[unsafe(no_mangle)]
    pub extern "C" fn veloq_watch_answer_at(
        db_path: *const c_char,
        request: *const c_char,
    ) -> *mut c_char {
        crate::ffi_refuse_on_panic("watch answer at", std::ptr::null_mut(), || {
            if db_path.is_null() || request.is_null() {
                return std::ptr::null_mut();
            }
            // SAFETY: the caller passes NUL-terminated strings that outlive the call.
            let (db_path, request) = unsafe { (CStr::from_ptr(db_path), CStr::from_ptr(request)) };
            super::answer_at(&db_path.to_string_lossy(), &request.to_string_lossy())
                .and_then(|reply| CString::new(reply).ok())
                .map_or(std::ptr::null_mut(), CString::into_raw)
        })
    }

    /// The platform this build pairs a watch through, when it is one.
    const PLATFORM: Option<&str> = if cfg!(target_os = "ios") {
        Some("ios")
    } else {
        None
    };

    /// The reply to a watch that speaks versions `min` through `max`, freed
    /// through `veloq_watch_free`.
    #[unsafe(no_mangle)]
    pub extern "C" fn veloq_watch_hello(min: u32, max: u32) -> *mut c_char {
        crate::ffi_refuse_on_panic("watch hello", std::ptr::null_mut(), || {
            CString::new(super::hello_reply_from(min, max, PLATFORM))
                .map_or(std::ptr::null_mut(), CString::into_raw)
        })
    }

    /// Free a string `veloq_watch_answer`, `veloq_watch_answer_at` or `veloq_watch_hello` returned.
    #[unsafe(no_mangle)]
    pub extern "C" fn veloq_watch_free(reply: *mut c_char) {
        if reply.is_null() {
            return;
        }
        // SAFETY: the pointer came from `CString::into_raw` above and is freed once.
        drop(unsafe { CString::from_raw(reply) });
    }
}

#[cfg(test)]
#[path = "tests/watch.rs"]
mod tests;
