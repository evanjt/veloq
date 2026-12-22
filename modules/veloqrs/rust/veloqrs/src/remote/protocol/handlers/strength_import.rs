//! A strength session document a browser sends: what it holds, and its import as a saved workout
//! or a finished session.

use super::*;

/// The document's bytes: the file's own where it was sent as bytes, else its text.
fn document<'a>(text: &'a str, bytes: Option<&'a [u8]>) -> Result<&'a [u8], String> {
    let data = bytes.unwrap_or(text.as_bytes());
    if data.len() > STRENGTH_DOCUMENT_MAX_BYTES {
        return Err(format!(
            "the document is over {STRENGTH_DOCUMENT_MAX_BYTES} bytes"
        ));
    }
    Ok(data)
}

fn link_refusal(
    refusal: crate::persistence::export::strength::StrengthDocumentRefusal,
) -> FfiLinkStrengthRefusal {
    use crate::persistence::export::strength::StrengthDocumentRefusal as Refusal;
    let (kind, column, row, name) = match refusal {
        Refusal::Unreadable => ("unreadable", None, None, None),
        Refusal::UnknownFormat => ("unknownFormat", None, None, None),
        Refusal::NewerVersion { .. } => ("newerVersion", None, None, None),
        Refusal::MissingColumn { column, row } => ("missingColumn", Some(column), row, None),
        Refusal::OutOfRange { column, row } => ("outOfRange", Some(column), row, None),
        Refusal::UnknownExercise { row, .. } => ("unknownExercise", None, Some(row), None),
        Refusal::NoSets => ("noSets", None, None, None),
        Refusal::UnmatchedExercise { name } => ("unmatchedExercise", None, None, Some(name)),
        Refusal::MultiWeekProgram => ("multiWeekProgram", None, None, None),
        Refusal::PlanNotDone => ("planNotDone", None, None, None),
        Refusal::BadRepeat { row } => ("badRepeat", None, Some(row), None),
        Refusal::TooManySteps { .. } => ("tooManySteps", None, None, None),
        Refusal::NotStrength => ("notStrength", None, None, None),
        Refusal::ActivityFile => ("activityFile", None, None, None),
    };
    FfiLinkStrengthRefusal {
        kind: kind.to_string(),
        column,
        row,
        name,
    }
}

fn kept_reason(
    destination: crate::persistence::recording_destination::FfiRecordingDestination,
) -> Option<String> {
    use crate::persistence::recording_destination::{
        FfiKeptReason, FfiRecordingDestination as Destination,
    };
    match destination {
        Destination::Upload => None,
        Destination::Kept { reason } => Some(
            match reason {
                FfiKeptReason::SourceCannotUpload => "sourceCannotUpload",
                FfiKeptReason::NoUploadScope => "noUploadScope",
                FfiKeptReason::AutoUploadOff => "autoUploadOff",
            }
            .to_string(),
        ),
    }
}

/// What a session document holds and where a finished session made from it
/// would go. Nothing is stored.
pub(in crate::remote::protocol) fn strength_read_session(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    use crate::persistence::export::strength::{StrengthDocumentRead, preview_strength_document};
    let ask: FfiLinkStrengthDocumentAsk = params(ask)?;
    let data = document(&ask.text, ask.bytes.as_deref())?;
    let kept =
        kept_reason(crate::persistence::recording_destination::recording_destination_from(conn));
    let (preview, refusal) = match preview_strength_document(data, &ask.file_name) {
        StrengthDocumentRead::Read { preview } => (Some(preview), None),
        StrengthDocumentRead::Refused { refusal } => (None, Some(link_refusal(refusal))),
    };
    let needs_start = preview.as_ref().is_some_and(|held| held.start.is_none());
    let needs_length = preview.as_ref().is_some_and(|held| held.needs_length);
    to_result(&FfiLinkStrengthRead {
        outcome: if refusal.is_some() { "refused" } else { "read" }.to_string(),
        preview,
        refusal,
        needs_start,
        needs_length,
        kept_reason: kept,
    })
}

/// Import a session document as `as` says: the phone's workout import, or its
/// recording import with the engine's own answer on whether it uploads.
pub(in crate::remote::protocol) fn strength_import_session(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkStrengthImportAsk = params(ask)?;
    let finished = match ask.r#as.as_deref() {
        Some("workout") => false,
        Some("finished") => true,
        _ => return Err("as is not workout or finished".into()),
    };
    document(&ask.text, ask.bytes.as_deref())?;
    if finished {
        import_finished_session(engine, ask)
    } else {
        import_workout_session(engine, ask)
    }
}

/// A write's answer. `moved` is [`NOTHING_MOVED`] for one that stored nothing.
fn imported_answer(
    answer: FfiLinkStrengthImported,
    moved: &'static str,
    summary: String,
) -> Result<Written, String> {
    Ok(Written {
        result: to_result(&answer)?,
        moved,
        target_id: answer.workout_id.or(answer.activity_id).unwrap_or_default(),
        summary,
        starts_backfill: false,
        ranks: false,
        undo: Undo::not_kept(),
    })
}

fn not_imported(
    outcome: &str,
    activity_id: Option<String>,
    refusal: Option<FfiLinkStrengthRefusal>,
) -> Result<Written, String> {
    imported_answer(
        FfiLinkStrengthImported {
            outcome: outcome.to_string(),
            activity_id,
            refusal,
            ..Default::default()
        },
        NOTHING_MOVED,
        String::new(),
    )
}

fn import_workout_session(
    engine: &mut crate::persistence::PersistentEngine,
    ask: FfiLinkStrengthImportAsk,
) -> Result<Written, String> {
    let now = crate::clock::Clock::now().now_seconds;
    let name = ask.name.as_deref().filter(|name| !name.trim().is_empty());
    let saved = engine
        .import_strength_workout(
            document(&ask.text, ask.bytes.as_deref())?,
            &ask.file_name,
            name,
            &[],
            now,
        )
        .map_err(|error| error.to_string())?;
    match saved {
        Ok(workout) => imported_answer(
            FfiLinkStrengthImported {
                outcome: "saved".to_string(),
                workout_id: Some(workout.id),
                ..Default::default()
            },
            // The channel the phone re-reads; it has none of its own for strength.
            "activities",
            format!(
                "Imported a saved workout called {}",
                workout.name.unwrap_or_default()
            ),
        ),
        Err(refusal) => not_imported("refused", None, Some(link_refusal(refusal))),
    }
}

fn import_finished_session(
    engine: &mut crate::persistence::PersistentEngine,
    ask: FfiLinkStrengthImportAsk,
) -> Result<Written, String> {
    use crate::strength::recording::{ImportRecording, StrengthImport};
    let files_root = std::path::Path::new(engine.db.path().unwrap_or_default())
        .parent()
        .filter(|dir| !dir.as_os_str().is_empty())
        .ok_or("the library has no directory")?
        .to_path_buf();
    let destination =
        crate::persistence::recording_destination::recording_destination_from(&engine.db);
    let kept = kept_reason(destination);
    let athlete = crate::net::sync::signed_in_athlete_id();
    let outcome = engine
        .import_strength_recording(&ImportRecording {
            data: document(&ask.text, ask.bytes.as_deref())?,
            file_name: &ask.file_name,
            choices: &[],
            name: ask.name.as_deref(),
            athlete_id: athlete.as_deref(),
            now: crate::clock::Clock::now().now_seconds,
            keep_on_device: kept.is_some(),
            files_root: &files_root,
            start: ask.start.map(|at| at as i64),
            length_secs: ask.length_secs,
        })
        .map_err(|error| error.to_string())?;
    match outcome {
        StrengthImport::Imported(entry) => {
            let summary = format!("Imported a finished strength session called {}", entry.name);
            imported_answer(
                FfiLinkStrengthImported {
                    outcome: "imported".to_string(),
                    activity_id: entry.engine_activity_id,
                    kept_reason: kept,
                    ..Default::default()
                },
                RECORDING_STORED,
                summary,
            )
        }
        StrengthImport::NoSets => not_imported("noSets", None, None),
        StrengthImport::Refused(refusal) => {
            not_imported("refused", None, Some(link_refusal(refusal)))
        }
        StrengthImport::AlreadyHeld { activity_id } => {
            not_imported("alreadyHeld", Some(activity_id), None)
        }
        StrengthImport::MissingStart => not_imported("missingStart", None, None),
        StrengthImport::MissingLength => not_imported("missingLength", None, None),
        StrengthImport::FutureStart => not_imported("futureStart", None, None),
    }
}
