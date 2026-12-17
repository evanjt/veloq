//! Where a new recording goes: queued for upload, or kept on the device with
//! the reason. One pure function over three facts, and one reader that
//! gathers them from the signed-in credential and the stored settings.

use crate::persistence::settings::setting_from;

/// The settings key holding the athlete's recording preferences.
const PREFERENCES_KEY: &str = "veloq-recording-preferences";
/// The settings key holding the athlete's upload permission record.
const PERMISSION_KEY: &str = "veloq-upload-permission";

/// Why a recording stays on the device instead of going to intervals.icu.
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum FfiKeptReason {
    /// No credential that can upload is held: nobody is signed in, or the source has nowhere to
    /// send a recording.
    SourceCannotUpload,
    /// The grant has no write permission.
    NoUploadScope,
    /// The athlete turned automatic upload off.
    AutoUploadOff,
}

/// Where a new recording goes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum FfiRecordingDestination {
    /// The recording is queued for upload.
    Upload,
    /// The recording waits on the device for the athlete to send it.
    Kept { reason: FfiKeptReason },
}

/// The destination for the three facts, the first reason that holds winning.
/// `write_permission` is `None` while unknown, which does not refuse.
#[must_use]
pub fn recording_destination(
    can_upload: bool,
    write_permission: Option<bool>,
    auto_upload: bool,
) -> FfiRecordingDestination {
    let reason = if !can_upload {
        FfiKeptReason::SourceCannotUpload
    } else if write_permission == Some(false) {
        FfiKeptReason::NoUploadScope
    } else if !auto_upload {
        FfiKeptReason::AutoUploadOff
    } else {
        return FfiRecordingDestination::Upload;
    };
    FfiRecordingDestination::Kept { reason }
}

/// The stored write permission: `None` when the record is absent, unparsable
/// or holds no boolean.
fn stored_write_permission(raw: Option<&str>) -> Option<bool> {
    let value: serde_json::Value = serde_json::from_str(raw?).ok()?;
    value.get("hasWritePermission")?.as_bool()
}

/// The stored auto-upload switch: on when the record is absent, unparsable or
/// holds no boolean.
fn stored_auto_upload(raw: Option<&str>) -> bool {
    raw.and_then(|raw| serde_json::from_str::<serde_json::Value>(raw).ok())
        .and_then(|value| value.get("autoUploadEnabled")?.as_bool())
        .unwrap_or(true)
}

/// Where a recording finished now goes, read from the held credential and
/// the stored settings. An unreadable setting counts as absent.
pub fn recording_destination_from(conn: &rusqlite::Connection) -> FfiRecordingDestination {
    let can_upload = crate::net::sync::signed_in_athlete_id().is_some();
    let permission = setting_from(conn, PERMISSION_KEY).ok().flatten();
    let preferences = setting_from(conn, PREFERENCES_KEY).ok().flatten();
    recording_destination(
        can_upload,
        stored_write_permission(permission.as_deref()),
        stored_auto_upload(preferences.as_deref()),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use FfiKeptReason::*;

    fn kept(reason: FfiKeptReason) -> FfiRecordingDestination {
        FfiRecordingDestination::Kept { reason }
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_signed_in_athlete_with_nothing_against_it_uploads() {
        assert_eq!(
            recording_destination(true, Some(true), true),
            FfiRecordingDestination::Upload
        );
        assert_eq!(
            recording_destination(true, None, true),
            FfiRecordingDestination::Upload
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn nobody_signed_in_is_a_source_that_cannot_upload() {
        assert_eq!(
            recording_destination(false, Some(true), true),
            kept(SourceCannotUpload)
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_refused_write_permission_is_kept() {
        assert_eq!(
            recording_destination(true, Some(false), true),
            kept(NoUploadScope)
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn auto_upload_off_is_kept() {
        assert_eq!(
            recording_destination(true, Some(true), false),
            kept(AutoUploadOff)
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_first_reason_wins_when_two_hold() {
        assert_eq!(
            recording_destination(false, Some(false), false),
            kept(SourceCannotUpload)
        );
        assert_eq!(
            recording_destination(true, Some(false), false),
            kept(NoUploadScope)
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_permission_record_reads_false_only_when_it_says_so() {
        assert_eq!(
            stored_write_permission(Some(r#"{"hasWritePermission":false}"#)),
            Some(false)
        );
        assert_eq!(
            stored_write_permission(Some(r#"{"hasWritePermission":true}"#)),
            Some(true)
        );
        assert_eq!(
            stored_write_permission(Some(r#"{"hasWritePermission":null}"#)),
            None
        );
        assert_eq!(stored_write_permission(Some("{}")), None);
        assert_eq!(stored_write_permission(Some("not json")), None);
        assert_eq!(stored_write_permission(None), None);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn preferences_read_off_only_when_they_say_so() {
        assert!(!stored_auto_upload(Some(r#"{"autoUploadEnabled":false}"#)));
        assert!(stored_auto_upload(Some(r#"{"autoUploadEnabled":true}"#)));
        assert!(stored_auto_upload(Some(r#"{"other":1}"#)));
        assert!(stored_auto_upload(Some("not json")));
        assert!(stored_auto_upload(Some(r#"{"autoUploadEnabled":"no"}"#)));
        assert!(stored_auto_upload(None));
    }
}
