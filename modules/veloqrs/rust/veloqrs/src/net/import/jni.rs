//! The Java entry the import's foreground service calls.
//!
//! The service keeps the process alive while an import runs out of the
//! foreground, where no JavaScript timer fires, so it reads the job itself to
//! draw the progress and the outcome. One symbol, hand-written for the reason
//! `push/jni.rs` gives; the decision is [`super::notice_json`], tested on the
//! host.

use jni::JNIEnv;
use jni::objects::JClass;
use jni::sys::jstring;

/// `com.veloq.ImportBridge.nativeProgress`. The job's state and counts as
/// JSON, or null when the string could not be made.
#[unsafe(no_mangle)]
pub extern "system" fn Java_com_veloq_ImportBridge_nativeProgress<'local>(
    env: JNIEnv<'local>,
    _class: JClass<'local>,
) -> jstring {
    crate::ffi_refuse_on_panic("import progress", std::ptr::null_mut(), || {
        let json = super::notice_json(&super::progress_now());
        env.new_string(json)
            .map_or(std::ptr::null_mut(), |s| s.into_raw())
    })
}
