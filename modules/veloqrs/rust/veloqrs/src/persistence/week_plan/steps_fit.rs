//! A week plan line's steps as a FIT workout file to share, with what the file could not hold.

use super::*;
use crate::fit::workout_steps::{LostKind, steps_to_fit};
use crate::persistence::export::gpx_file_stem;

/// One thing the file could not hold of the workout.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiStepsFitLost")]
pub struct StepsFitLost {
    /// The step it was lost from, counted from 1 as the file numbers its steps.
    pub step: u32,
    /// `ramp`, `no_threshold`, `target`, `zone_range` or `words`.
    pub kind: String,
    /// The measure's units for `no_threshold` and `target`.
    pub detail: Option<String>,
}

/// A line's workout as a FIT workout file: the name to save it under, its bytes and what is lost.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiStepsFitFile")]
pub struct StepsFitFile {
    pub filename: String,
    #[serde(with = "crate::remote::bytes")]
    pub bytes: Vec<u8>,
    pub lost: Vec<StepsFitLost>,
}

fn lost_of(lost: crate::fit::workout_steps::Lost) -> StepsFitLost {
    let (kind, detail) = match lost.kind {
        LostKind::Ramp => ("ramp", None),
        LostKind::NoThreshold(units) => ("no_threshold", Some(units)),
        LostKind::Target(units) => ("target", Some(units)),
        LostKind::ZoneRange => ("zone_range", None),
        LostKind::Words => ("words", None),
    };
    StepsFitLost {
        step: (lost.step + 1) as u32,
        kind: kind.to_owned(),
        detail,
    }
}

/// The line `id` as a FIT workout file, its relative targets converted by the sport's stored
/// thresholds on the line's day. A line with no steps, or of a sport the file has no code for,
/// is refused.
pub(crate) fn steps_fit_of(conn: &Connection, id: &str) -> Result<StepsFitFile, String> {
    let line = find(conn, id)?.ok_or_else(|| "no such line".to_owned())?;
    let sport = endurance_sport(&line.sport).ok_or_else(|| "the sport has no steps".to_owned())?;
    let items = match &line.workout {
        Some(workout) if workout.shape == plan_steps::STEPS => plan_steps::read_body(&workout.body)
            .map(|body| body.items)
            .unwrap_or_default(),
        Some(_) => Vec::new(),
        None => plan_steps::typed_items(&line.sport, &line.text, distance_units(conn)),
    };
    if items.is_empty() {
        return Err("the line has no steps".to_owned());
    }
    let settings = SportSettings::read(conn);
    let max_hr = super::super::screens::threshold_max_hr(conn, &line.sport, day_start(&line));
    let basis = plan_steps::Basis::own(&settings, &line.sport, max_hr);
    let name = line
        .saved_workout_name
        .as_deref()
        .filter(|name| !name.is_empty())
        .or_else(|| Some(line.text.as_str()).filter(|text| !text.is_empty()));
    let file = steps_to_fit(
        name,
        sport,
        &items,
        basis.thresholds(),
        line.updated_at as i64,
    )
    .map_err(|e| match e {
        crate::fit::workout_steps::StepsFitError::Invalid(why) => why,
    })?;
    Ok(StepsFitFile {
        filename: format!("{}.fit", gpx_file_stem(name.unwrap_or("workout"))),
        bytes: file.bytes,
        lost: file.lost.into_iter().map(lost_of).collect(),
    })
}

/// One thing in a workout file that the steps do not hold.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiWorkoutFileNotCarried")]
pub struct WorkoutFileNotCarried {
    /// `message` for text shown on screen, `field` for an element or field not known.
    pub kind: String,
    pub detail: String,
}

/// A workout file read for a preview. Nothing is written by reading it.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiWorkoutFileRead")]
pub struct WorkoutFileRead {
    /// `fit`, `zwo`, `mrc` or `erg`, empty when the file is refused.
    pub format: String,
    pub name: Option<String>,
    /// `Run`, `Ride` or `Swim` when the file states a sport, otherwise the athlete picks.
    pub sport: Option<String>,
    /// The `steps` body to store, empty when the file is refused.
    pub steps: String,
    pub not_carried: Vec<WorkoutFileNotCarried>,
    /// `too_big`, `too_many_steps`, `activity`, `not_endurance`, `bad_repeat` or `unreadable`.
    /// An `activity` goes to the activity import, a `not_endurance` one to the strength import.
    pub refusal: Option<String>,
    pub reason: Option<String>,
}

/// A workout file as a preview: its steps and what was not carried, or why it is refused.
pub(crate) fn read_workout_file(filename: &str, bytes: &[u8]) -> WorkoutFileRead {
    use crate::fit::workout_file;
    use crate::strength::endurance_line::EnduranceSport;
    match workout_file::read_workout_file(filename, bytes).and_then(|file| {
        file.body()
            .map(|body| (file, body))
            .map_err(workout_file::Refusal::Unreadable)
    }) {
        Ok((file, steps)) => WorkoutFileRead {
            format: file.format.to_owned(),
            name: file.name,
            sport: file.sport.map(|sport| {
                match sport {
                    EnduranceSport::Run => "Run",
                    EnduranceSport::Bike => "Ride",
                    EnduranceSport::Swim => "Swim",
                }
                .to_owned()
            }),
            steps,
            not_carried: file
                .not_carried
                .into_iter()
                .map(|n| WorkoutFileNotCarried {
                    kind: n.kind.to_owned(),
                    detail: n.detail,
                })
                .collect(),
            refusal: None,
            reason: None,
        },
        Err(refusal) => WorkoutFileRead {
            format: String::new(),
            name: None,
            sport: None,
            steps: String::new(),
            not_carried: Vec::new(),
            refusal: Some(refusal.code().to_owned()),
            reason: Some(refusal.reason()),
        },
    }
}
