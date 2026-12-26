//! The Java entry points the push worker calls.
//!
//! Twenty symbols, and none installs a callback vtable: that is the whole
//! reason this is hand-written rather than a generated Kotlin binding. All
//! block, which is what an expedited worker wants, since it is already off the
//! main thread and has a budget measured in seconds.
//!
//! Every decision is in the parent module, so the only thing here is the
//! marshalling, which cannot be tested off a device.

use jni::JNIEnv;
use jni::objects::{JClass, JString};
use jni::sys::{jboolean, jint, jlong, jstring};

/// Read a Java string, or `None` when it is null or not UTF-8.
fn read<'local>(env: &mut JNIEnv<'local>, value: &JString<'local>) -> Option<String> {
    env.get_string(value).ok().map(Into::into)
}

/// `com.veloq.PushBridge.nativePrepare`. False when the engine could not be
/// opened or the credential was not one Rust knows, in which case the worker
/// has nothing to try and should give up rather than retry.
#[unsafe(no_mangle)]
pub extern "system" fn Java_com_veloq_PushBridge_nativePrepare<'local>(
    mut env: JNIEnv<'local>,
    _class: JClass<'local>,
    db_path: JString<'local>,
    auth_method: JString<'local>,
    secret: JString<'local>,
    athlete_id: JString<'local>,
) -> jboolean {
    crate::ffi_refuse_on_panic("push prepare", u8::from(false), || {
        let (Some(db_path), Some(auth_method), Some(secret), Some(athlete_id)) = (
            read(&mut env, &db_path),
            read(&mut env, &auth_method),
            read(&mut env, &secret),
            read(&mut env, &athlete_id),
        ) else {
            log::warn!("[push] prepare was handed a string it could not read");
            return u8::from(false);
        };

        match super::prepare_native_session(&db_path, &auth_method, &secret, &athlete_id) {
            Ok(()) => u8::from(true),
            Err(e) => {
                log::warn!("[push] prepare refused: {e}");
                u8::from(false)
            }
        }
    })
}

/// `com.veloq.PushBridge.nativeHoldGarminKey`. Holds the Garmin key the worker
/// read from the secure store for the push it is about to run, in process
/// memory only. Null is no key, and a key the process already holds is kept.
#[unsafe(no_mangle)]
pub extern "system" fn Java_com_veloq_PushBridge_nativeHoldGarminKey<'local>(
    mut env: JNIEnv<'local>,
    _class: JClass<'local>,
    garmin_key: JString<'local>,
) {
    crate::ffi_refuse_on_panic("push hold garmin key", (), || {
        let key = if garmin_key.is_null() {
            None
        } else {
            read(&mut env, &garmin_key)
        };
        super::hold_native_garmin_key(key.as_deref());
    })
}

/// `com.veloq.PushBridge.nativeOpen`. Opens the engine with no credential, for
/// a worker whose stored credential is missing or unreadable: the failed run
/// can then be recorded and the plain entry can read the stored title.
#[unsafe(no_mangle)]
pub extern "system" fn Java_com_veloq_PushBridge_nativeOpen<'local>(
    mut env: JNIEnv<'local>,
    _class: JClass<'local>,
    db_path: JString<'local>,
) -> jboolean {
    crate::ffi_refuse_on_panic("push open", u8::from(false), || {
        let Some(db_path) = read(&mut env, &db_path) else {
            log::warn!("[push] open was handed a string it could not read");
            return u8::from(false);
        };
        match super::open_native_engine(&db_path) {
            Ok(()) => u8::from(true),
            Err(e) => {
                log::warn!("[push] open refused: {e}");
                u8::from(false)
            }
        }
    })
}

/// What `nativePrewarm` answers when it could not open the library.
const PREWARM_REFUSED: jint = crate::persistence::session_mark::Prewarm::Refused as jint;

/// `com.veloq.PushBridge.nativePrewarm`. Opens the library for the foreground
/// when the last session opened it and it owes no upgrade, and answers what it
/// did as the position of `Prewarm`. Called once, on a thread of its own, when
/// the main activity is created.
#[unsafe(no_mangle)]
pub extern "system" fn Java_com_veloq_PushBridge_nativePrewarm<'local>(
    mut env: JNIEnv<'local>,
    _class: JClass<'local>,
    db_path: JString<'local>,
) -> jint {
    crate::ffi_refuse_on_panic("prewarm", PREWARM_REFUSED, || {
        let Some(db_path) = read(&mut env, &db_path) else {
            log::warn!("[prewarm] handed a string it could not read");
            return PREWARM_REFUSED;
        };
        crate::persistence::session_mark::prewarm(db_path) as jint
    })
}

/// `com.veloq.PushBridge.nativeActivityPush`, which also takes the webhook
/// event type, or null. The notification to post as
/// JSON, or a skip marker when the switch is off or the athlete differs.
/// Null is a failed call. Every other outcome answers with an entry, because
/// this is now the only thing that posts to an Android tray. Which outcome
/// it was is in `push_runs`, which the Developer Dashboard reads: a device
/// build logs at `Warn` and keeps no logcat an athlete can hand over.
#[unsafe(no_mangle)]
pub extern "system" fn Java_com_veloq_PushBridge_nativeActivityPush<'local>(
    mut env: JNIEnv<'local>,
    _class: JClass<'local>,
    activity_id: JString<'local>,
    athlete_id: JString<'local>,
    event_type: JString<'local>,
) -> jstring {
    crate::ffi_refuse_on_panic("push activity", std::ptr::null_mut(), || {
        let null = std::ptr::null_mut();
        let (Some(activity_id), Some(athlete_id)) =
            (read(&mut env, &activity_id), read(&mut env, &athlete_id))
        else {
            log::warn!("[push] activity push was handed a string it could not read");
            return null;
        };

        // A null event is a push that carried none, and an unreadable one is
        // read the same way: the claim keeps no event rather than the run failing.
        let event_type = if event_type.is_null() {
            None
        } else {
            read(&mut env, &event_type)
        };
        match super::activity_push_json(&activity_id, &athlete_id, event_type.as_deref()) {
            Ok(Some(json)) => match env.new_string(&json) {
                Ok(s) => s.into_raw(),
                Err(e) => {
                    log::warn!(
                        "[push] could not hand the notification for {activity_id} to Java: {e}"
                    );
                    null
                }
            },
            Ok(None) => {
                log::warn!("[push] nothing to post for {activity_id}, see the recorded run");
                env.new_string(super::SKIP_MARKER)
                    .map_or(null, |s| s.into_raw())
            }
            Err(e) => {
                log::warn!("[push] {activity_id} was not handled: {e}");
                null
            }
        }
    })
}

/// `com.veloq.PushBridge.nativeOpenSealed`. Opens a sealed activity push under
/// the install's push key, in hex, before the engine is open: the event in the
/// plain push's shape, as JSON, or null when the payload is not sealed or does
/// not open, and then the service drops the push.
#[unsafe(no_mangle)]
pub extern "system" fn Java_com_veloq_PushBridge_nativeOpenSealed<'local>(
    mut env: JNIEnv<'local>,
    _class: JClass<'local>,
    key_hex: JString<'local>,
    data_json: JString<'local>,
) -> jstring {
    crate::ffi_refuse_on_panic("push open sealed", std::ptr::null_mut(), || {
        let (Some(key_hex), Some(data_json)) =
            (read(&mut env, &key_hex), read(&mut env, &data_json))
        else {
            return std::ptr::null_mut();
        };
        super::sealed::open_sealed_json(&key_hex, &data_json)
            .and_then(|event| env.new_string(event).ok())
            .map_or(std::ptr::null_mut(), |s| s.into_raw())
    })
}

/// `com.veloq.PushBridge.nativeAdmitPush`. Whether the push in hand is acted
/// on, once the engine is open: a sealed one always, and it is remembered; a
/// plain one only while no sealed one has opened since the last registration.
#[unsafe(no_mangle)]
pub extern "system" fn Java_com_veloq_PushBridge_nativeAdmitPush<'local>(
    _env: JNIEnv<'local>,
    _class: JClass<'local>,
    sealed: jboolean,
) -> jboolean {
    crate::ffi_refuse_on_panic("push admit", u8::from(false), || {
        u8::from(super::sealed::admit(sealed != 0))
    })
}

/// `com.veloq.PushBridge.nativeNotificationsOff`. 1 when the stored switch
/// reads off, 0 when on, -1 when it could not be read, and then the worker
/// keeps its fallback entry.
#[unsafe(no_mangle)]
pub extern "system" fn Java_com_veloq_PushBridge_nativeNotificationsOff<'local>(
    _env: JNIEnv<'local>,
    _class: JClass<'local>,
) -> jint {
    crate::ffi_refuse_on_panic("push notifications off", -1, || {
        match super::notifications_switch_off() {
            Some(true) => 1,
            Some(false) => 0,
            None => -1,
        }
    })
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_com_veloq_PushBridge_nativeFallbackNotification<'local>(
    env: JNIEnv<'local>,
    _class: JClass<'local>,
) -> jstring {
    crate::ffi_refuse_on_panic("push fallback notification", std::ptr::null_mut(), || {
        env.new_string(super::fallback_notification_json(None))
            .map_or(std::ptr::null_mut(), |s| s.into_raw())
    })
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_com_veloq_PushBridge_nativeRecordFailure<'local>(
    mut env: JNIEnv<'local>,
    _class: JClass<'local>,
    activity_id: JString<'local>,
    reason: JString<'local>,
) {
    crate::ffi_refuse_on_panic("push record failure", (), || {
        if let (Some(activity_id), Some(reason)) =
            (read(&mut env, &activity_id), read(&mut env, &reason))
        {
            super::runs::record(&activity_id, super::PushRunOutcome::Failed, Some(&reason));
        }
    })
}

/// `com.veloq.PushBridge.nativeWidgetSnapshot`. The widget snapshot as the
/// file holds it, from the context the app last stored, or null when the
/// engine is not open or no context has been stored, and then the worker
/// leaves the file it has.
#[unsafe(no_mangle)]
pub extern "system" fn Java_com_veloq_PushBridge_nativeWidgetSnapshot<'local>(
    env: JNIEnv<'local>,
    _class: JClass<'local>,
) -> jstring {
    crate::ffi_refuse_on_panic("push widget snapshot", std::ptr::null_mut(), || {
        match crate::widget_snapshot::native_snapshot_json() {
            Some(json) => env
                .new_string(json)
                .map_or(std::ptr::null_mut(), |s| s.into_raw()),
            None => {
                log::warn!("[push] no widget snapshot: engine closed or no stored context");
                std::ptr::null_mut()
            }
        }
    })
}

/// `com.veloq.PushBridge.nativeWidgetSnapshotAsOfLastSync`. The widget snapshot
/// from the stored rows, marked as being from the last sync, or null when the
/// engine is not open or no context has been stored.
#[unsafe(no_mangle)]
pub extern "system" fn Java_com_veloq_PushBridge_nativeWidgetSnapshotAsOfLastSync<'local>(
    env: JNIEnv<'local>,
    _class: JClass<'local>,
) -> jstring {
    crate::ffi_refuse_on_panic(
        "push widget snapshot as of last sync",
        std::ptr::null_mut(),
        || match crate::widget_snapshot::native_snapshot_json_as_of_last_sync() {
            Some(json) => env
                .new_string(json)
                .map_or(std::ptr::null_mut(), |s| s.into_raw()),
            None => {
                log::warn!("[push] no widget snapshot: engine closed or no stored context");
                std::ptr::null_mut()
            }
        },
    )
}

/// `com.veloq.PushBridge.nativeWidgetRefresh`. Opens the engine at `db_path`,
/// pulls the last fortnight of wellness and composes the widget snapshot, as
/// one object holding the pull's status and the snapshot. Null when the engine
/// will not open or no context has been stored, and then the caller keeps the
/// file it has.
#[unsafe(no_mangle)]
pub extern "system" fn Java_com_veloq_PushBridge_nativeWidgetRefresh<'local>(
    mut env: JNIEnv<'local>,
    _class: JClass<'local>,
    db_path: JString<'local>,
    auth_method: JString<'local>,
    secret: JString<'local>,
    athlete_id: JString<'local>,
) -> jstring {
    crate::ffi_refuse_on_panic("push widget refresh", std::ptr::null_mut(), || {
        let (Some(db_path), Some(auth_method), Some(secret), Some(athlete_id)) = (
            read(&mut env, &db_path),
            read(&mut env, &auth_method),
            read(&mut env, &secret),
            read(&mut env, &athlete_id),
        ) else {
            log::warn!("[push] widget refresh was handed a string it could not read");
            return std::ptr::null_mut();
        };

        let credential = crate::widget_refresh::NativeCredential::Method {
            method: &auth_method,
            secret: &secret,
            athlete_id: &athlete_id,
        };
        match crate::widget_refresh::refresh_snapshot(&db_path, credential) {
            Some(refresh) => env
                .new_string(refresh.to_json())
                .map_or(std::ptr::null_mut(), |s| s.into_raw()),
            None => {
                log::warn!("[push] no widget refresh: engine closed or no stored context");
                std::ptr::null_mut()
            }
        }
    })
}

/// `com.veloq.PushBridge.nativeGarminCheck`. The background Garmin check: the
/// light check of what is new within `deadline_ms`, then every entry still
/// owed, as one JSON object. `kept_token` is the token the keystore kept from
/// an earlier check, null for none. Null is a failed call.
#[unsafe(no_mangle)]
pub extern "system" fn Java_com_veloq_PushBridge_nativeGarminCheck<'local>(
    mut env: JNIEnv<'local>,
    _class: JClass<'local>,
    kept_token: JString<'local>,
    deadline_ms: jlong,
) -> jstring {
    crate::ffi_refuse_on_panic("garmin check", std::ptr::null_mut(), || {
        let kept_token = if kept_token.is_null() {
            None
        } else {
            read(&mut env, &kept_token)
        };
        let deadline = std::time::Duration::from_millis(u64::try_from(deadline_ms).unwrap_or(0));
        let answer = super::garmin_check::check_json(kept_token.as_deref(), deadline);
        env.new_string(answer)
            .map_or(std::ptr::null_mut(), |s| s.into_raw())
    })
}

/// `com.veloq.PushBridge.nativeGarminCheckWanted`. Whether the library open
/// now wants the background Garmin check (`garmin_check::wanted`), which the
/// worker's schedule follows. False with no engine open.
#[unsafe(no_mangle)]
pub extern "system" fn Java_com_veloq_PushBridge_nativeGarminCheckWanted<'local>(
    _env: JNIEnv<'local>,
    _class: JClass<'local>,
) -> jboolean {
    crate::ffi_refuse_on_panic("garmin check wanted", u8::from(false), || {
        u8::from(super::garmin_check::wanted())
    })
}

/// `com.veloq.PushBridge.nativeConfirmPulledRide`. Records that the worker
/// posted the owed entry for `key` with this title and body.
#[unsafe(no_mangle)]
pub extern "system" fn Java_com_veloq_PushBridge_nativeConfirmPulledRide<'local>(
    mut env: JNIEnv<'local>,
    _class: JClass<'local>,
    key: JString<'local>,
    title: JString<'local>,
    body: JString<'local>,
) {
    crate::ffi_refuse_on_panic("garmin confirm posted", (), || {
        let (Some(key), Some(title)) = (read(&mut env, &key), read(&mut env, &title)) else {
            log::warn!("[push] a posted entry was confirmed without its key or title");
            return;
        };
        let body = if body.is_null() {
            String::new()
        } else {
            read(&mut env, &body).unwrap_or_default()
        };
        super::garmin_check::confirm_posted(&key, &title, &body);
    })
}

/// `com.veloq.PushBridge.nativeConfirmPushPosted`. Records that the worker put
/// this title and body in the tray for `key`, which makes it the ride's
/// announcement.
#[unsafe(no_mangle)]
pub extern "system" fn Java_com_veloq_PushBridge_nativeConfirmPushPosted<'local>(
    mut env: JNIEnv<'local>,
    _class: JClass<'local>,
    key: JString<'local>,
    title: JString<'local>,
    body: JString<'local>,
) {
    crate::ffi_refuse_on_panic("push confirm posted", (), || {
        let (Some(key), Some(title)) = (read(&mut env, &key), read(&mut env, &title)) else {
            log::warn!("[push] a posted entry was confirmed without its key or title");
            return;
        };
        let body = if body.is_null() {
            String::new()
        } else {
            read(&mut env, &body).unwrap_or_default()
        };
        super::runs::confirm_push_posted(crate::persistence::engine_install(), &key, &title, &body);
    })
}

/// `com.veloq.WatchSectionsBridge.nativeHeld`. Records one `held` message from a watch. False when
/// the engine would not open or the message was not a whole one.
#[unsafe(no_mangle)]
pub extern "system" fn Java_com_veloq_WatchSectionsBridge_nativeHeld<'local>(
    mut env: JNIEnv<'local>,
    _class: JClass<'local>,
    db_path: JString<'local>,
    message: JString<'local>,
) -> jboolean {
    crate::ffi_refuse_on_panic("watch held", u8::from(false), || {
        let (Some(db_path), Some(message)) = (read(&mut env, &db_path), read(&mut env, &message))
        else {
            log::warn!("[push] a watch acknowledgement was handed a string it could not read");
            return u8::from(false);
        };
        match super::record_watch_held(&db_path, &message) {
            Ok(_) => u8::from(true),
            Err(e) => {
                log::warn!("[push] watch acknowledgement refused: {e}");
                u8::from(false)
            }
        }
    })
}

/// `com.veloq.WatchSectionsBridge.nativeOwed`. The watches the background sync owes a batch, as a
/// JSON list of ids, or null when the engine would not open.
#[unsafe(no_mangle)]
pub extern "system" fn Java_com_veloq_WatchSectionsBridge_nativeOwed<'local>(
    mut env: JNIEnv<'local>,
    _class: JClass<'local>,
    db_path: JString<'local>,
) -> jstring {
    crate::ffi_refuse_on_panic("watch owed", std::ptr::null_mut(), || {
        let Some(db_path) = read(&mut env, &db_path) else {
            return std::ptr::null_mut();
        };
        match super::watch_sync_owed(&db_path) {
            Ok(json) => env
                .new_string(json)
                .map_or(std::ptr::null_mut(), |s| s.into_raw()),
            Err(e) => {
                log::warn!("[push] the watch sync could not read what is owed: {e}");
                std::ptr::null_mut()
            }
        }
    })
}

/// `com.veloq.WatchSectionsBridge.nativeBatch`. The next batch the background sync sends a watch,
/// as JSON, an empty string when nothing is owed, or null when the engine would not compose it.
#[unsafe(no_mangle)]
pub extern "system" fn Java_com_veloq_WatchSectionsBridge_nativeBatch<'local>(
    mut env: JNIEnv<'local>,
    _class: JClass<'local>,
    db_path: JString<'local>,
    watch_id: JString<'local>,
    sync: jlong,
    place: jint,
) -> jstring {
    crate::ffi_refuse_on_panic("watch batch", std::ptr::null_mut(), || {
        let (Some(db_path), Some(watch_id)) = (read(&mut env, &db_path), read(&mut env, &watch_id))
        else {
            return std::ptr::null_mut();
        };
        let Ok(place) = u32::try_from(place) else {
            return std::ptr::null_mut();
        };
        match super::watch_sync_batch(&db_path, &watch_id, sync, place) {
            Ok(Some(json)) => env
                .new_string(json)
                .map_or(std::ptr::null_mut(), |s| s.into_raw()),
            Ok(None) => env
                .new_string("")
                .map_or(std::ptr::null_mut(), |s| s.into_raw()),
            Err(e) => {
                log::warn!("[push] the watch sync batch was not composed: {e}");
                std::ptr::null_mut()
            }
        }
    })
}
