//! The C entry points the iOS notification service extension calls.
//!
//! An extension is a second process with no JavaScript and no JSI, and iOS has
//! no JNI, so the shortest path from `didReceive` to the engine is a plain C
//! symbol in the static library: the twin of `jni.rs` and the same shape as
//! `basemap/c.rs`. Every entry blocks, which is what the extension wants, since
//! it does the work off its main thread and answers `contentHandler` once the
//! sentence is in hand.
//!
//! Not gated on the target, because a C symbol costs nothing elsewhere and the
//! tests that link them by name run on the host.
//!
//! Every decision is in the parent module, so the only thing here is the
//! marshalling.

use std::ffi::{CStr, CString, c_char};

/// A NUL-terminated string as a `&str`, or `None` for null or non-UTF-8.
///
/// # Safety
///
/// `value` is NUL-terminated or null.
unsafe fn read<'a>(value: *const c_char) -> Option<&'a str> {
    if value.is_null() {
        return None;
    }
    // SAFETY: the caller's contract above says `value` is NUL-terminated.
    unsafe { CStr::from_ptr(value) }.to_str().ok()
}

/// Hand a string to the extension, which gives it back to
/// [`veloq_push_string_free`]. Null when it will not fit in a C string, which
/// is a NUL byte in a route name and reads the same as nothing to post.
fn hand_over(text: String) -> *mut c_char {
    match CString::new(text) {
        Ok(owned) => owned.into_raw(),
        Err(e) => {
            log::warn!("[push] the answer could not cross the boundary: {e}");
            std::ptr::null_mut()
        }
    }
}

/// Open the engine at `db_path` and set the credential the extension read out
/// of the shared keychain, and say whether a fetch can now be attempted.
///
/// The three credential arguments are the keychain items as they were read,
/// null for anything absent: the choice between them is Rust's, the way
/// `AuthStore` makes it. False is a handler that should post the notification
/// it was given unchanged, which is what a phone rebooted and not yet unlocked
/// gets: nothing can read the token there, and a silent failure would be a
/// notification that never arrives.
///
/// On a refusal `refusal` is written with the sentence behind it, which the
/// caller hands to [`veloq_push_record_refusal`] and then to
/// [`veloq_push_string_free`]. It is left untouched on success, and may be
/// null when the caller wants no sentence.
///
/// # Safety
///
/// Every argument is a NUL-terminated string or null, and `refusal` is null or
/// points at a writable `char *`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn veloq_push_prepare(
    db_path: *const c_char,
    access_token: *const c_char,
    api_key: *const c_char,
    athlete_id: *const c_char,
    refusal: *mut *mut c_char,
) -> bool {
    crate::ffi_refuse_on_panic("push prepare", false, || {
        // SAFETY: the caller's contract above.
        let (db_path, access_token, api_key, athlete_id) = unsafe {
            (
                read(db_path),
                read(access_token),
                read(api_key),
                read(athlete_id),
            )
        };
        let refuse = |why: String| {
            log::warn!("[push] prepare refused: {why}");
            if !refusal.is_null() {
                // SAFETY: the caller's contract above says `refusal` is writable.
                unsafe { *refusal = hand_over(why) };
            }
            false
        };
        let Some(db_path) = db_path else {
            return refuse("prepare was handed no database path".to_string());
        };

        match super::prepare_native_session_from_keychain(
            db_path,
            access_token,
            api_key,
            athlete_id,
        ) {
            Ok(()) => true,
            Err(e) => refuse(e),
        }
    })
}

/// Open the engine at `db_path` with no credential, for the background task's
/// Garmin check, which needs none from intervals.icu. An engine already open
/// is left as it is. False when it will not open.
///
/// # Safety
///
/// `db_path` is a NUL-terminated string or null.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn veloq_engine_open(db_path: *const c_char) -> bool {
    crate::ffi_refuse_on_panic("engine open", false, || {
        // SAFETY: the caller's contract above.
        let Some(db_path) = (unsafe { read(db_path) }) else {
            log::warn!("[push] open was handed no database path");
            return false;
        };
        match super::open_native_engine(db_path) {
            Ok(()) => true,
            Err(e) => {
                log::warn!("[push] open refused: {e}");
                false
            }
        }
    })
}

/// Hold the Garmin key the extension read out of the shared keychain for the
/// push it is about to run, null when the item was absent.
///
/// Kept in process memory by the crate and nowhere else. A key the process
/// already holds is not replaced. Called after [`veloq_push_prepare`], and a
/// push that never calls it simply has no Garmin step.
///
/// # Safety
///
/// `garmin_key` is a NUL-terminated string or null.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn veloq_push_hold_garmin_key(garmin_key: *const c_char) {
    crate::ffi_refuse_on_panic("push hold garmin key", (), || {
        // SAFETY: the caller's contract above.
        super::hold_native_garmin_key(unsafe { read(garmin_key) });
    })
}

/// One activity push, end to end: the gate, the detail body, the track and its
/// index, then the title and body to post, as JSON.
///
/// The same entry the Android worker calls through `nativeActivityPush`, and
/// the reason the extension makes one call rather than three: the detail body
/// is what writes the `activity_metrics` row the ladder needs to date a lap,
/// and it also carries the ride's name, which the push itself does not.
///
/// [`super::SKIP_MARKER`] when the switch is off or the athlete differs, and
/// the extension delivers the server's notification as it is. A ride too old to
/// be news answers its own entry marked `"quiet":true`, which the extension
/// posts passively and grouped, in the athlete's language. Null is an
/// entry that could not answer, a missing id or an engine that is not open,
/// and the extension posts its own fallback over the server's line.
///
/// The string is the caller's until it hands it back to
/// [`veloq_push_string_free`]. Nothing else may free it.
///
/// # Safety
///
/// Every argument is a NUL-terminated string or null. A null `event_type` is a
/// push that carried none; a null id is refused.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn veloq_push_activity(
    activity_id: *const c_char,
    athlete_id: *const c_char,
    event_type: *const c_char,
) -> *mut c_char {
    crate::ffi_refuse_on_panic("push activity", std::ptr::null_mut(), || {
        // SAFETY: the caller's contract above.
        let (Some(activity_id), Some(athlete_id)) =
            (unsafe { (read(activity_id), read(athlete_id)) })
        else {
            log::warn!("[push] an activity push was asked for without an activity id");
            return std::ptr::null_mut();
        };

        // SAFETY: the caller's contract above.
        let event_type = unsafe { read(event_type) };
        match super::activity_push_json_delivering(activity_id, athlete_id, event_type) {
            Ok(Some(json)) => hand_over(json),
            Ok(None) => hand_over(super::SKIP_MARKER.to_string()),
            Err(e) => {
                log::warn!("[push] nothing to post for {activity_id}: {e}");
                std::ptr::null_mut()
            }
        }
    })
}

/// The widget snapshot, composed from the context the app last stored and the
/// device clock, as the JSON the widget extension decodes.
///
/// The twin of `nativeWidgetSnapshot` on Android. Null when the engine is not
/// open or the app has never stored a context, and then the widget keeps the
/// snapshot file it has. The caller hands the string back to
/// [`veloq_push_string_free`].
#[unsafe(no_mangle)]
pub extern "C" fn veloq_push_widget_snapshot() -> *mut c_char {
    crate::ffi_refuse_on_panic("push widget snapshot", std::ptr::null_mut(), || {
        match crate::widget_snapshot::native_snapshot_json() {
            Some(json) => hand_over(json),
            None => {
                log::warn!("[push] no widget snapshot: engine closed or no stored context");
                std::ptr::null_mut()
            }
        }
    })
}

/// The name of the linked browser whose wake id is `wake_id`, for the title of
/// a visible link wake.
///
/// The twin of `RemoteManager.wake_name`, which the app reads. Null for an id
/// no live link derives, a null or non-UTF-8 id, an engine that is not open
/// or a name that will not fit in a C string, and the extension then keeps its
/// general title. The caller hands the string back to
/// [`veloq_push_string_free`].
///
/// # Safety
///
/// `wake_id` is a NUL-terminated string or null.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn veloq_push_wake_name(wake_id: *const c_char) -> *mut c_char {
    crate::ffi_refuse_on_panic("push wake name", std::ptr::null_mut(), || {
        // SAFETY: the caller's contract above.
        let Some(wake_id) = (unsafe { read(wake_id) }) else {
            return std::ptr::null_mut();
        };
        match crate::remote::service::wake_name(wake_id) {
            Ok(Some(name)) if !name.trim().is_empty() => hand_over(name),
            Ok(_) => std::ptr::null_mut(),
            Err(e) => {
                log::warn!("[push] no link name for a wake: {e}");
                std::ptr::null_mut()
            }
        }
    })
}

/// Record a push that ended before the engine answered, as a `failed` run
/// with `reason`, in the database at `db_path`.
///
/// The extension calls it on every exit that has a database path and posts
/// nothing enriched: an unreadable payload, a keychain that answered nothing,
/// a refused prepare, an engine that did not answer, an answer that would not
/// parse, the time running out.
/// A null or empty `activity_id` is a payload that named none, and is kept as
/// an empty id. Best effort and silent, so a diagnostic never fails a push.
///
/// # Safety
///
/// Every argument is a NUL-terminated string or null.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn veloq_push_record_refusal(
    db_path: *const c_char,
    activity_id: *const c_char,
    reason: *const c_char,
) {
    crate::ffi_refuse_on_panic("push record refusal", (), || {
        // SAFETY: the caller's contract above.
        let (db_path, activity_id, reason) =
            unsafe { (read(db_path), read(activity_id), read(reason)) };
        let (Some(db_path), Some(reason)) = (db_path, reason) else {
            log::warn!("[push] a refusal was handed no database path or reason");
            return;
        };
        super::record_refusal(db_path, activity_id.unwrap_or(""), reason);
    })
}

/// The reason for a payload the extension could not read, from key names only.
///
/// Each argument is the key names joined by newlines; `body_keys` is null when
/// the payload has no `body` dictionary. Values never cross the boundary, so
/// none can reach the stored reason. Null when it will not fit in a C string.
/// The caller hands the string back to [`veloq_push_string_free`].
///
/// # Safety
///
/// Every argument is a NUL-terminated string or null. A null `event_type` is a
/// push that carried none; a null id is refused.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn veloq_push_payload_reason(
    top_level_keys: *const c_char,
    body_keys: *const c_char,
) -> *mut c_char {
    crate::ffi_refuse_on_panic("push payload reason", std::ptr::null_mut(), || {
        // SAFETY: the caller's contract above.
        let (top, body) = unsafe { (read(top_level_keys), read(body_keys)) };
        let top: Vec<&str> = top.map(|t| t.lines().collect()).unwrap_or_default();
        let body: Option<Vec<&str>> = body.map(|b| b.lines().collect());
        hand_over(super::payload_refusal_reason(&top, body.as_deref()))
    })
}

/// Open a sealed activity push under the install's push key, in hex, before
/// the engine is open: the event in the plain push's shape, as JSON, or null
/// when the payload is not sealed or does not open. The extension then delivers
/// the fixed words, fetches nothing and routes nowhere. The caller hands the
/// string back to [`veloq_push_string_free`].
///
/// # Safety
///
/// Every argument is a NUL-terminated string or null.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn veloq_push_open_sealed(
    key_hex: *const c_char,
    data_json: *const c_char,
) -> *mut c_char {
    crate::ffi_refuse_on_panic("push open sealed", std::ptr::null_mut(), || {
        // SAFETY: the caller's contract above.
        let (key_hex, data_json) = unsafe { (read(key_hex), read(data_json)) };
        let (Some(key_hex), Some(data_json)) = (key_hex, data_json) else {
            return std::ptr::null_mut();
        };
        super::sealed::open_sealed_json(key_hex, data_json).map_or(std::ptr::null_mut(), hand_over)
    })
}

/// Whether the push in hand is acted on, once the engine is open: a sealed one
/// always, and it is remembered; a plain one only while no sealed one has
/// opened since the app last registered for pushes.
#[unsafe(no_mangle)]
pub extern "C" fn veloq_push_admit(sealed: bool) -> bool {
    crate::ffi_refuse_on_panic("push admit", false, || super::sealed::admit(sealed))
}

/// The widget refresh: open the engine at `db_path`, pull the last fortnight of
/// wellness and compose the widget snapshot, as one JSON object holding the
/// pull's status and the snapshot.
///
/// The three credential arguments are the keychain items as they were read,
/// null for anything absent, the same as [`veloq_push_prepare`]. A refresh with
/// no usable credential still answers, from the stored rows, with the status
/// saying so. Null when the engine will not open or the app has never stored a
/// widget context, and then the caller keeps the file it has.
///
/// The string is the caller's until it hands it back to
/// [`veloq_push_string_free`].
///
/// # Safety
///
/// Every argument is a NUL-terminated string or null.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn veloq_widget_refresh(
    db_path: *const c_char,
    access_token: *const c_char,
    api_key: *const c_char,
    athlete_id: *const c_char,
) -> *mut c_char {
    crate::ffi_refuse_on_panic("widget refresh", std::ptr::null_mut(), || {
        // SAFETY: the caller's contract above.
        let (db_path, access_token, api_key, athlete_id) = unsafe {
            (
                read(db_path),
                read(access_token),
                read(api_key),
                read(athlete_id),
            )
        };
        let Some(db_path) = db_path else {
            log::warn!("[widget] a refresh was asked for without a database path");
            return std::ptr::null_mut();
        };

        let credential = crate::widget_refresh::NativeCredential::Keychain {
            access_token,
            api_key,
            athlete_id,
        };
        match crate::widget_refresh::refresh_snapshot(db_path, credential) {
            Some(refresh) => hand_over(refresh.to_json()),
            None => std::ptr::null_mut(),
        }
    })
}

/// The background Garmin check: the light check of what is new within
/// `deadline_ms`, then every entry still owed, as one JSON object (see
/// `garmin_check::check_json`). Called after [`veloq_push_prepare`] or an
/// engine open and [`veloq_push_hold_garmin_key`]. `kept_token` is the token
/// the keychain kept from an earlier check, null for none; the answer names
/// the token to keep when it differs.
///
/// Never null except when the answer will not fit in a C string. The caller
/// hands it back to [`veloq_push_string_free`].
///
/// # Safety
///
/// `kept_token` is a NUL-terminated string or null.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn veloq_garmin_check(
    kept_token: *const c_char,
    deadline_ms: u32,
) -> *mut c_char {
    crate::ffi_refuse_on_panic("garmin check", std::ptr::null_mut(), || {
        // SAFETY: the caller's contract above.
        let kept_token = unsafe { read(kept_token) };
        hand_over(super::garmin_check::check_json(
            kept_token,
            std::time::Duration::from_millis(u64::from(deadline_ms)),
        ))
    })
}

/// Record that the caller posted the owed entry for `key`, with the title and
/// body it showed, so it is not posted again.
///
/// # Safety
///
/// Every argument is a NUL-terminated string or null.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn veloq_garmin_confirm_posted(
    key: *const c_char,
    title: *const c_char,
    body: *const c_char,
) {
    crate::ffi_refuse_on_panic("garmin confirm posted", (), || {
        // SAFETY: the caller's contract above.
        let (key, title, body) = unsafe { (read(key), read(title), read(body)) };
        let (Some(key), Some(title)) = (key, title) else {
            log::warn!("[push] a posted entry was confirmed without its key or title");
            return;
        };
        super::garmin_check::confirm_posted(key, title, body.unwrap_or_default());
    })
}

/// Give back a string an entry above handed out. Null is a no-op, which
/// is the answer the extension sees most.
///
/// # Safety
///
/// `text` is exactly what one call above returned, and it is handed back once.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn veloq_push_string_free(text: *mut c_char) {
    if text.is_null() {
        return;
    }
    // SAFETY: the caller's contract above says this is the leaked string.
    drop(unsafe { CString::from_raw(text) });
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::persistence::linked_devices;
    use crate::remote::pairing;
    use crate::remote::service::{certificate, now};

    fn named(wake_id: &str) -> Option<String> {
        let id = CString::new(wake_id).unwrap();
        let answer = unsafe { veloq_push_wake_name(id.as_ptr()) };
        if answer.is_null() {
            return None;
        }
        let owned = unsafe { CStr::from_ptr(answer) }
            .to_str()
            .unwrap()
            .to_string();
        unsafe { veloq_push_string_free(answer) };
        Some(owned)
    }

    /// The vector `push::sealed` shares with the worker's tests.
    const SEALED_VECTOR: &str = "AAECAwQFBgcICQoLW3ljKCt5EQcwVinsW6AM4+a3PB2XISDM/xWH0SCDSOAAmS+s9Ggei5TVrlhKSJlUHI9PekCMSxzvvTrfC88STCGLVPicF23stisDewD7NqnfPN8ZdS86evjqE+DYSP1ThESB1r4oFv5MoZbEl484W1J4mJQxNFw4rQXplZbRaA==";

    fn opened(key_hex: &str, data_json: &str) -> Option<String> {
        let (key, data) = (
            CString::new(key_hex).unwrap(),
            CString::new(data_json).unwrap(),
        );
        let answer = unsafe { veloq_push_open_sealed(key.as_ptr(), data.as_ptr()) };
        if answer.is_null() {
            return None;
        }
        let owned = unsafe { CStr::from_ptr(answer) }
            .to_str()
            .unwrap()
            .to_string();
        unsafe { veloq_push_string_free(answer) };
        Some(owned)
    }

    #[test]
    fn the_shared_vector_opens_across_the_c_surface_and_nothing_else_does() {
        let key = "ab".repeat(32);
        let sealed = format!(r#"{{"v":1,"sealed":"{SEALED_VECTOR}"}}"#);
        let event: serde_json::Value =
            serde_json::from_str(&opened(&key, &sealed).expect("the vector opens")).unwrap();
        assert_eq!(event["event_type"], "ACTIVITY_UPLOADED");
        assert_eq!(event["athlete_id"], "i101");
        assert_eq!(event["activity_id"], "a-1");

        assert_eq!(opened(&"cd".repeat(32), &sealed), None);
        let plain = r#"{"event_type":"ACTIVITY_UPLOADED","athlete_id":"i101","activity_id":"a-1"}"#;
        assert_eq!(opened(&key, plain), None);
        assert_eq!(
            unsafe { veloq_push_open_sealed(std::ptr::null(), std::ptr::null()) },
            std::ptr::null_mut()
        );
    }

    #[test]
    fn a_wake_id_across_the_c_surface_names_its_own_link_among_several() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::TempDir::new().unwrap();
        let path = dir.path().join("push-wake-name.db");
        assert!(
            crate::persistence::persistent_engine_ffi::persistent_engine_init_without_owed_work(
                path.to_str().unwrap().to_string()
            )
        );
        let phone = pairing::fingerprint_of(&certificate().unwrap().certificate);
        crate::error::with_engine(|engine| {
            linked_devices::add(&engine.db, "Studio", "sha-256 AA:BB", Some(&[5; 32]), now())
                .unwrap();
            linked_devices::add(&engine.db, "Laptop", "sha-256 CC:DD", Some(&[6; 32]), now())
                .unwrap();
        })
        .unwrap();

        let second = pairing::wake_id(&[6; 32], "sha-256 CC:DD", &phone);
        assert_eq!(named(&second), Some("Laptop".to_string()));
        let stranger = pairing::wake_id(&[9; 32], "sha-256 AA:BB", &phone);
        assert_eq!(named(&stranger), None);
        assert_eq!(
            unsafe { veloq_push_wake_name(std::ptr::null()) },
            std::ptr::null_mut()
        );
    }
}
