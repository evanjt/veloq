//! Applying a parsed record payload to the library.

use super::*;

/// Apply a parsed record payload off the JS thread, for both the JSON and the
/// zip path, refusing a record or a paused import of another signed-in athlete.
///
/// The write is refused when the library is no longer the one open at
/// `install`, which the caller took when the call arrived.
pub(super) async fn restore_record_payload(
    install: u64,
    payload: crate::persistence::record_backup::RecordPayload,
) -> Result<FfiRecordRestoreResult, VeloqError> {
    let named = record_accounts(payload.athlete_id.as_deref(), &payload.entries);
    // A paused import this one carries is held to the same check.
    crate::runtime::ASYNC_RUNTIME
        .spawn_blocking(move || {
            refuse_another_signed_in_athlete(&named)?;
            let paused = with_reader_try(
                crate::persistence::record_restore::paused_import_accounts_from_conn,
            )?;
            refuse_another_signed_in_athlete(&paused)
        })
        .await
        .map_err(|e| VeloqError::database(e.to_string()))??;
    let (result, not_restored, names_not_restored) =
        crate::persistence::with_persistent_engine_blocking_for(install, move |engine| {
            let result = engine.restore_record_payload(payload)?;
            Ok::<_, String>((
                result,
                engine.not_restored_history_count()?,
                engine.not_restored_name_count()?,
            ))
        })
        .await
        .ok_or_else(|| library_gone(install))??;
    crate::observer::notify(crate::observer::Announcement::ActivitiesStored);
    crate::observer::notify(crate::observer::Announcement::GroupsChanged);
    crate::observer::notify(crate::observer::Announcement::DetectionApplied);
    crate::observer::notify(crate::observer::Announcement::SyncSettled);
    Ok(FfiRecordRestoreResult {
        placed: result.placed,
        unplaced: result.unplaced,
        missing_activity_ids: result.missing_activity_ids,
        not_restored,
        names_not_restored,
        unknown_rows: result.unknown_rows,
        export_home_left_out: result.export_home_left_out,
        wider_scopes: result.wider_scopes.into_iter().map(Into::into).collect(),
    })
}
