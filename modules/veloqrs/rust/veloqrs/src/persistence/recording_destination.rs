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

/// Whether the stored permission record holds write access to one category
/// (`ACTIVITY`, `CALENDAR`), read from the one record the app keeps.
///
/// `None` while the record is absent, unparsable or says nothing, which does
/// not refuse. A personal key holds everything. A record with no list, from an
/// older install, holds activity writing by its yes and no other write.
pub(crate) fn write_held(raw: Option<&str>, category: &str, personal_key: bool) -> Option<bool> {
    if personal_key {
        return Some(true);
    }
    let value: serde_json::Value = serde_json::from_str(raw?).ok()?;
    if let Some(list) = value.get("grantedScopes").and_then(|list| list.as_str()) {
        let wanted = format!("{category}:WRITE");
        return Some(
            list.split(',')
                .any(|entry| entry.trim().eq_ignore_ascii_case(&wanted)),
        );
    }
    let yes = value.get("hasWritePermission")?.as_bool()?;
    Some(category == "ACTIVITY" && yes)
}

/// Whether calendar writing is held, for a pass that must never try without it.
pub fn calendar_write_held_from(conn: &rusqlite::Connection) -> Option<bool> {
    let permission = setting_from(conn, PERMISSION_KEY).ok().flatten();
    let personal_key =
        crate::net::sync::held_auth_kind() == Some(crate::net::sync::AuthKind::ApiKey);
    write_held(permission.as_deref(), "CALENDAR", personal_key)
}

/// Whether activity writing is held, for the exchange's pairings: without it
/// they stay in Veloq.
pub fn activity_write_held_from(conn: &rusqlite::Connection) -> Option<bool> {
    let permission = setting_from(conn, PERMISSION_KEY).ok().flatten();
    let personal_key =
        crate::net::sync::held_auth_kind() == Some(crate::net::sync::AuthKind::ApiKey);
    write_held(permission.as_deref(), "ACTIVITY", personal_key)
}

/// Lower one category's writing to reading in the stored grant, after the
/// source refused a write of that category. Every other category stays as
/// held. A record with no list, and a personal key, are left alone.
pub(crate) fn lower_write_on(conn: &rusqlite::Connection, category: &str) -> rusqlite::Result<()> {
    let Some(raw) = setting_from(conn, PERMISSION_KEY)? else {
        return Ok(());
    };
    let Ok(mut value) = serde_json::from_str::<serde_json::Value>(&raw) else {
        return Ok(());
    };
    let Some(list) = value.get("grantedScopes").and_then(|list| list.as_str()) else {
        return Ok(());
    };
    let wanted = format!("{category}:WRITE");
    let lowered = list
        .split(',')
        .map(|entry| {
            if entry.trim().eq_ignore_ascii_case(&wanted) {
                format!("{category}:READ")
            } else {
                entry.trim().to_owned()
            }
        })
        .collect::<Vec<_>>()
        .join(",");
    if !list
        .split(',')
        .any(|entry| entry.trim().eq_ignore_ascii_case(&wanted))
    {
        return Ok(());
    }
    value["grantedScopes"] = serde_json::Value::from(lowered);
    conn.prepare_cached(
        "UPDATE settings SET value = ?2, updated_at = strftime('%s', 'now') WHERE key = ?1",
    )?
    .execute(rusqlite::params![PERMISSION_KEY, value.to_string()])?;
    Ok(())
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
        write_held(permission.as_deref(), "ACTIVITY", false),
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
    fn a_refused_write_permission_is_kept() {
        assert_eq!(
            recording_destination(true, Some(false), true),
            kept(NoUploadScope)
        );
    }

    #[test]
    fn auto_upload_off_is_kept() {
        assert_eq!(
            recording_destination(true, Some(true), false),
            kept(AutoUploadOff)
        );
    }

    #[test]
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
    fn one_record_answers_each_write_category() {
        let both = r#"{"hasWritePermission":true,"grantedScopes":"ACTIVITY:WRITE,CALENDAR:WRITE,WELLNESS:READ"}"#;
        assert_eq!(write_held(Some(both), "CALENDAR", false), Some(true));
        assert_eq!(write_held(Some(both), "ACTIVITY", false), Some(true));
        let calendar_refused =
            r#"{"hasWritePermission":true,"grantedScopes":"ACTIVITY:WRITE,CALENDAR:READ"}"#;
        assert_eq!(
            write_held(Some(calendar_refused), "CALENDAR", false),
            Some(false)
        );
        assert_eq!(
            write_held(Some(calendar_refused), "ACTIVITY", false),
            Some(true)
        );
    }

    #[test]
    fn a_record_without_a_list_holds_activity_writing_by_its_yes_and_no_calendar_writing() {
        let old = r#"{"hasWritePermission":true}"#;
        assert_eq!(write_held(Some(old), "ACTIVITY", false), Some(true));
        assert_eq!(write_held(Some(old), "CALENDAR", false), Some(false));
        let refused = r#"{"hasWritePermission":false}"#;
        assert_eq!(write_held(Some(refused), "ACTIVITY", false), Some(false));
    }

    #[test]
    fn an_unknown_record_does_not_refuse_and_a_personal_key_holds_everything() {
        assert_eq!(write_held(None, "CALENDAR", false), None);
        assert_eq!(write_held(Some("{}"), "ACTIVITY", false), None);
        assert_eq!(write_held(None, "CALENDAR", true), Some(true));
        assert_eq!(
            write_held(Some(r#"{"hasWritePermission":false}"#), "ACTIVITY", true),
            Some(true)
        );
    }
}
