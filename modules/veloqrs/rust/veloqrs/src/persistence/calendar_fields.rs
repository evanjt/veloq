//! Every field of a received calendar event, and what the engine does with
//! each: the one table of them, and the answer of what the athlete may change
//! on the source.
//!
//! `measure/calendar-event-fields.mjs` compares [`EVENT_FIELDS`] with the
//! source's published document and names any field it lacks.

use serde_json::Value;

use super::calendar::{
    FfiEntryChanges, FfiLockReason, FfiMayChange, FfiPlannedCategory, FfiSourceFigure,
    FfiSourceFigureKind,
};

/// What the engine does with one received field.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum FieldUse {
    /// Names the event or its sender, for pairs, links and changes. Not shown.
    Names,
    /// Read into the planned entry the screens draw.
    Read,
    /// A figure read into the planned entry's figures, named as the source's.
    Figure(FfiSourceFigureKind),
    /// Decides what the athlete may change there.
    Locks,
    /// Kept in the stored body and on the source, never shown or changed.
    Kept,
    /// On the shape for sending alone, never sent.
    SendOnly,
}

/// One received field: its name in the body, and what is done with it.
#[derive(Debug, Clone, Copy)]
pub(crate) struct EventField {
    pub(crate) name: &'static str,
    pub(crate) used: FieldUse,
}

const fn field(name: &'static str, used: FieldUse) -> EventField {
    EventField { name, used }
}

use FfiSourceFigureKind as Fig;
use FieldUse::{Figure, Kept, Locks, Names, Read, SendOnly};

/// Every published field of an event and of its sending shape, then the
/// fields the source sends without publishing them. A field in no row is kept
/// in the stored body and not shown.
pub(crate) const EVENT_FIELDS: &[EventField] = &[
    field("id", Names),
    field("athlete_id", Locks),
    field("calendar_id", Names),
    field("external_id", Locks),
    field("uid", Names),
    field("updated", Names),
    field("oauth_client_id", Names),
    field("category", Read),
    field("start_date_local", Read),
    field("end_date_local", Read),
    field("for_week", Read),
    field("type", Read),
    field("name", Read),
    field("description", Read),
    field("workout_doc", Read),
    field("target", Read),
    field("moving_time", Read),
    field("distance", Read),
    field("icu_training_load", Read),
    field("icu_ctl", Read),
    field("icu_atl", Read),
    field("indoor", Read),
    field("tags", Read),
    field("attachments", Read),
    field("time_target", Read),
    field("distance_target", Read),
    field("load_target", Read),
    field("training_availability", Read),
    field("max_training_time", Read),
    field("can_train_sports", Read),
    field("hide_from_athlete", Read),
    field("icu_intensity", Figure(Fig::Intensity)),
    field("strain_score", Figure(Fig::StrainScore)),
    field("joules", Figure(Fig::Joules)),
    field("joules_above_ftp", Figure(Fig::JoulesAboveFtp)),
    field("icu_ftp", Figure(Fig::Ftp)),
    field("w_prime", Figure(Fig::WPrime)),
    field("p_max", Figure(Fig::PMax)),
    field("ctl_days", Figure(Fig::FitnessDays)),
    field("atl_days", Figure(Fig::FatigueDays)),
    field("created_by_id", Locks),
    field("athlete_cannot_edit", Locks),
    field("structure_read_only", Locks),
    field("shared_event_id", Locks),
    field("sub_type", Kept),
    field("ss_cp", Kept),
    field("ss_w_prime", Kept),
    field("ss_p_max", Kept),
    field("carbs_per_hour", Kept),
    field("carbs_used", Kept),
    field("color", Kept),
    field("show_as_note", Kept),
    field("show_on_ctl_line", Kept),
    field("not_on_fitness_chart", Kept),
    field("entered", Kept),
    field("push_errors", Kept),
    field("plan_applied", Kept),
    field("plan_athlete_id", Kept),
    field("plan_folder_id", Kept),
    field("plan_workout_id", Kept),
    field("file_contents", SendOnly),
    field("file_contents_base64", SendOnly),
    field("filename", SendOnly),
    field("workout", SendOnly),
    // Sent, and not in the published document.
    field("paired_activity_id", Read),
    field("plan_name", Read),
];

/// The source's own figures an event carries, in the table's order. A field
/// absent, null or not a finite number gives no figure.
pub(crate) fn figures(event: &Value) -> Vec<FfiSourceFigure> {
    EVENT_FIELDS
        .iter()
        .filter_map(|field| match field.used {
            Figure(kind) => event
                .get(field.name)
                .and_then(Value::as_f64)
                .filter(|v| v.is_finite())
                .map(|value| FfiSourceFigure { kind, value }),
            _ => None,
        })
        .collect()
}

fn flag(event: &Value, key: &str) -> bool {
    event.get(key).and_then(Value::as_bool).unwrap_or(false)
}

fn text<'a>(event: &'a Value, key: &str) -> Option<&'a str> {
    event
        .get(key)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
}

/// Whether someone other than the athlete made the event: its maker is named
/// and is not the athlete the event belongs to.
pub(crate) fn made_elsewhere(event: &Value) -> bool {
    match (text(event, "created_by_id"), text(event, "athlete_id")) {
        (Some(maker), Some(athlete)) => maker != athlete,
        _ => false,
    }
}

/// The prefix of the `external_id` this app writes on the events it makes.
pub(crate) const OWN_EXTERNAL_PREFIX: &str = "veloq:";

/// What the athlete may change of a received event on the source. A health
/// mark answers no to everything while words about health stay off every
/// record. A kind this app does not edit answers no. A lock the source sets
/// stops every change but pairing. Only a session or a race takes an activity.
pub(crate) fn changes(event: &Value, category: FfiPlannedCategory) -> FfiEntryChanges {
    use FfiMayChange::{AskFirst, No, Yes};
    let locked = |reason| FfiEntryChanges {
        move_days: No,
        name: No,
        words: No,
        delete: No,
        pair: No,
        locked: Some(reason),
    };
    match category {
        FfiPlannedCategory::Ill | FfiPlannedCategory::Injured => {
            return locked(FfiLockReason::HealthMark);
        }
        FfiPlannedCategory::Target
        | FfiPlannedCategory::Season
        | FfiPlannedCategory::Plan
        | FfiPlannedCategory::FitnessSetting
        | FfiPlannedCategory::Other => return locked(FfiLockReason::ReceivedOnly),
        FfiPlannedCategory::Workout
        | FfiPlannedCategory::Race
        | FfiPlannedCategory::Note
        | FfiPlannedCategory::Holiday => {}
    }
    let pair = if matches!(
        category,
        FfiPlannedCategory::Workout | FfiPlannedCategory::Race
    ) {
        Yes
    } else {
        No
    };
    let shared = event
        .get("shared_event_id")
        .and_then(Value::as_i64)
        .is_some_and(|id| id != 0);
    let lock = if flag(event, "athlete_cannot_edit") {
        Some(FfiLockReason::CoachLocked)
    } else if flag(event, "structure_read_only") {
        Some(FfiLockReason::ReadOnlySteps)
    } else if shared {
        Some(FfiLockReason::SharedRace)
    } else {
        None
    };
    if let Some(reason) = lock {
        return FfiEntryChanges {
            pair,
            ..locked(reason)
        };
    }
    let ours = text(event, "external_id").is_some_and(|id| id.starts_with(OWN_EXTERNAL_PREFIX));
    let (name, words, delete) = if ours {
        (Yes, Yes, Yes)
    } else if made_elsewhere(event) {
        (AskFirst, AskFirst, AskFirst)
    } else {
        (Yes, Yes, AskFirst)
    };
    FfiEntryChanges {
        move_days: Yes,
        name,
        words,
        delete,
        pair,
        locked: None,
    }
}

/// What the athlete may change of their own line: all of it.
pub(crate) fn own_line_changes() -> FfiEntryChanges {
    use FfiMayChange::Yes;
    FfiEntryChanges {
        move_days: Yes,
        name: Yes,
        words: Yes,
        delete: Yes,
        pair: Yes,
        locked: None,
    }
}
