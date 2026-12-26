//! Strength Training Types.

use super::*;

/// A single exercise set from a FIT file, exposed to TypeScript.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiExerciseSet {
    pub activity_id: String,
    /// Unit: identifier.
    pub set_order: u32,
    /// Unit: identifier.
    pub exercise_category: u16,
    /// Unit: identifier.
    pub exercise_name: Option<u16>,
    /// Human-readable exercise name, pre-resolved in Rust.
    pub display_name: String,
    /// 0=active, 1=rest, 2=warmup, 3=cooldown
    /// Unit: code.
    pub set_type: u8,
    /// Unit: count.
    pub repetitions: Option<u16>,
    /// Unit: kilogram.
    pub weight_kg: Option<f64>,
    /// Unit: second.
    pub duration_secs: Option<f64>,
    /// Unit: epoch_second.
    pub start_time: Option<f64>,
    /// The label the watch wrote, when the athlete changed this set's exercise.
    pub recorded_display_name: Option<String>,
    /// Which side of a one-sided exercise, `left` or `right`, as the phone
    /// recorded it or the file's developer field `side` named it.
    pub side: Option<String>,
}

/// Consecutive active sets of one exercise within a session.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiExerciseGroup {
    pub name: String,
    /// Unit: identifier.
    pub exercise_category: u16,
    pub sets: Vec<FfiExerciseSet>,
    pub best_set: Option<FfiExerciseSet>,
    /// Rest after each preceding active set, when both timestamps are known.
    /// Unit: second.
    pub rest_seconds: Vec<f64>,
    /// Whether any set of the group has a repetition count.
    pub has_reps: bool,
    /// Whether any set of the group has a weight.
    pub has_weight: bool,
    /// Whether any set of the group has a duration.
    pub has_time: bool,
    /// Whether the best set differs in weight or repetitions from another set
    /// of the group. False for a group of one set and for a group with no best set.
    pub best_set_stands_out: bool,
}

/// One session of an exercise, with its heaviest active set.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiExerciseHistorySession {
    pub activity_id: String,
    pub activity_name: String,
    /// Unit: epoch_second.
    pub date: f64,
    pub best_set: FfiExerciseSet,
    /// Unit: kilogram.
    pub estimated_one_rep_max_kg: Option<f64>,
    /// Every working set of the session, in set order.
    pub sets: Vec<FfiExerciseSessionSet>,
    /// Weight times repetitions, summed over the sets that carry a weight.
    /// Unit: kilogram.
    pub volume_kg: f64,
    /// Unit: count.
    pub set_count: u32,
    /// The session's heaviest set beat every earlier session's.
    pub set_best_set_record: bool,
    /// The session's one-rep estimate beat every earlier session's.
    pub set_one_rep_record: bool,
    /// The session's volume beat every earlier session's.
    pub set_volume_record: bool,
}

/// One working set of an exercise session.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiExerciseSessionSet {
    /// Unit: identifier.
    pub set_order: u32,
    /// Unit: count.
    pub repetitions: Option<u16>,
    /// Unit: kilogram.
    pub weight_kg: Option<f64>,
    /// Unit: second.
    pub duration_secs: Option<f64>,
    /// Unit: kilogram.
    pub estimated_one_rep_max_kg: Option<f64>,
}

/// The sessions and estimated one-rep-max trend for one exercise: a category and a name.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiExerciseDetailData {
    /// Unit: identifier.
    pub exercise_category: u16,
    /// The exercise's name within its category; absent for sets recorded with none.
    /// Unit: identifier.
    pub exercise_name_id: Option<u16>,
    pub exercise_name: String,
    pub sessions: Vec<FfiExerciseHistorySession>,
    pub records: FfiExerciseRecords,
    /// The latest one-rep estimate less the first, over the sessions that have one. Absent
    /// with fewer than two.
    pub one_rep_max_change: Option<FfiOneRepMaxChange>,
}

/// The change in an exercise's estimated one-rep max across its history.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiOneRepMaxChange {
    /// The session the first estimate came from.
    /// Unit: epoch_second.
    pub since_date: f64,
    /// Unit: kilogram.
    pub change_kg: f64,
}

/// A best value of one exercise and the session it came from.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiExerciseRecord {
    pub activity_id: String,
    /// Unit: epoch_second.
    pub date: f64,
    /// Unit: kilogram.
    pub value: f64,
}

/// The records of one exercise: the heaviest set, the highest one-rep estimate and the
/// session with the most volume (weight times repetitions, summed over its sets).
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiExerciseRecords {
    /// The session whose best set is the heaviest, ties going to the latest.
    pub best_set: Option<FfiExerciseHistorySession>,
    pub one_rep_max: Option<FfiExerciseRecord>,
    pub best_volume: Option<FfiExerciseRecord>,
}

/// One exercise in the picker's list.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiExercisePickerRow {
    /// Unit: identifier.
    pub category: u16,
    /// Unit: identifier.
    pub name: u16,
    pub label_key: String,
    /// The English name; a translation is looked up by `label_key`.
    pub display_name: String,
    pub equipment: String,
    /// Whole days since the athlete last did it, `None` when never.
    /// Unit: day.
    pub last_done_days: Option<u32>,
    /// It has followed the exercise just done in the athlete's sessions.
    pub usually_next: bool,
}

/// A muscle the body pair can select and the region it belongs to.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiPickerMuscle {
    pub slug: String,
    pub region: String,
}

/// The exercise picker: the narrowed list and the vocabulary its filters use.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiExercisePickerData {
    pub rows: Vec<FfiExercisePickerRow>,
    pub equipment: Vec<String>,
    pub muscles: Vec<FfiPickerMuscle>,
}

/// One set of an exercise in the live strength session.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLiveStrengthSet {
    /// Unit: count.
    pub reps: Option<u32>,
    /// Unit: kilogram.
    pub weight_kg: Option<f64>,
    /// The weight as the athlete reads it, in the session's `weight_unit`, to one decimal.
    /// Unit: varies.
    pub display_weight: Option<f64>,
    /// Unit: second.
    pub duration_secs: Option<f64>,
    /// Which side of a one-sided exercise, when the athlete said.
    pub side: Option<String>,
    pub warm_up: bool,
    pub done: bool,
    /// The set has neither reps nor a duration, so there is nothing to tick until a value is
    /// entered for it.
    pub needs_value: bool,
    /// The set was done on the watch and the phone never heard it, so its time came from the
    /// watch's file and its reps and weight are the plan's. An edit clears it.
    pub from_watch_file: bool,
    /// The set's place among the exercise's working sets, from 1; none for a warm-up.
    /// Unit: count.
    pub working_no: Option<u32>,
    /// The repetitions of the working set at the same place the last time the exercise was
    /// done; none past the last time's count or with no last time.
    /// Unit: count.
    pub last_reps: Option<u32>,
    /// The weight of that set, in the session's `weight_unit`, to one decimal.
    /// Unit: varies.
    pub last_display_weight: Option<f64>,
    /// The duration of that set.
    /// Unit: second.
    pub last_duration_secs: Option<f64>,
}

/// One exercise of the live strength session, named and classed by the catalogue.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLiveStrengthExercise {
    /// Unit: identifier.
    pub category: u16,
    /// Unit: identifier.
    pub name: Option<u16>,
    /// The catalogue's key for the exercise; empty for a pair the catalogue does not name.
    pub label_key: String,
    pub display_name: String,
    pub equipment: String,
    pub one_sided: bool,
    /// The group the exercise is done with, by number.
    /// Unit: identifier.
    pub group_no: Option<u32>,
    /// The rest planned after the exercise on its own, in seconds.
    /// Unit: second.
    pub rest_secs: Option<u32>,
    pub sets: Vec<FfiLiveStrengthSet>,
    /// Whole days since the exercise was last done; none for a first time.
    /// Unit: day.
    pub last_days_ago: Option<u32>,
    /// Whether the sets take a weight: false for bodyweight equipment and for an exercise the
    /// catalogue does not name, until a set carries a weight above zero.
    pub weighted: bool,
    /// Whether the sets are holds measured in time rather than repetitions.
    pub timed: bool,
    /// The rest that applies after a set of the exercise: its group's when the group has one,
    /// else its own; none when the rest is off.
    /// Unit: second.
    pub rest_after_secs: Option<u32>,
    /// The volume of the done working sets, weight times repetitions, in the session's
    /// `weight_unit`.
    /// Unit: varies.
    pub volume: f64,
}

/// The rest planned after a group of exercises.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLiveStrengthGroup {
    /// Unit: identifier.
    pub group_no: u32,
    /// Unit: second.
    pub rest_secs: Option<u32>,
    /// The rest that applies after a set of the group's first exercise; none when the rest is off.
    /// Unit: second.
    pub rest_after_secs: Option<u32>,
}

/// The strength session being recorded: the one read the recorder draws.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLiveStrengthSession {
    pub id: String,
    /// The unit the athlete reads and enters weight in.
    pub weight_unit: crate::strength::weight::WeightUnit,
    /// The session has begun; before that it is being prepared.
    pub begun: bool,
    /// Unit: epoch_second.
    pub started_at: Option<f64>,
    /// When the workout was stopped; none while it runs.
    /// Unit: epoch_second.
    pub ended_at: Option<f64>,
    /// The watch's timer paused the lift at this time and has not resumed or
    /// stopped it; none otherwise. The lift is `ended_at` then, and not finished.
    /// Unit: epoch_second.
    pub watch_paused_at: Option<f64>,
    /// The watch has been silent long enough after its pause that the phone
    /// offers to finish the lift at `watch_paused_at`.
    pub watch_finish_offered: bool,
    /// After this time a running workout counts as forgotten; none before it
    /// has begun.
    /// Unit: epoch_second.
    pub stale_after: Option<f64>,
    /// When the latest done set was ticked; none while no set is done.
    /// Unit: epoch_second.
    pub last_tick_at: Option<f64>,
    pub exercises: Vec<FfiLiveStrengthExercise>,
    pub groups: Vec<FfiLiveStrengthGroup>,
    /// The set the session is at, by exercise and set index.
    /// Unit: index.
    pub current_exercise: Option<u32>,
    /// Unit: index.
    pub current_set: Option<u32>,
    /// When the rest in progress began, if one is.
    /// Unit: epoch_second.
    pub rest_started_at: Option<f64>,
    /// The lines of the plan this session was started from that are not
    /// exercises, as the plan wrote them.
    pub notes: Vec<String>,
    /// The planned workout's event the session was started from; none when it
    /// was not started from a plan.
    /// Unit: identifier.
    pub paired_event_id: Option<f64>,
    /// The week plan line the session was started from; none when it was not
    /// started from a line.
    pub line_id: Option<String>,
    /// The plan entry the review chose for the session, apart from the one it
    /// was started from; none until the athlete chooses, when it answers that one.
    pub plan_answer: Option<crate::strength::plan_answer::FfiPlanAnswer>,
    /// Sets done, warm-ups included.
    /// Unit: count.
    pub sets_done: u32,
    /// Every set on the list, done or not.
    /// Unit: count.
    pub set_count: u32,
    /// Working sets done, warm-ups left out.
    /// Unit: count.
    pub working_sets_done: u32,
    /// The volume of the done working sets, in the session's `weight_unit`.
    /// Unit: varies.
    pub volume: f64,
    /// The mean of the heart rate readings kept, to a whole beat; none with no reading.
    /// Unit: beat_per_minute.
    pub heart_rate_avg: Option<u32>,
    /// The newest heart rate reading, from a strap or a watch, while it is recent enough to be
    /// the live one; none once it is older or when none was kept.
    pub latest_heart_rate: Option<FfiLiveHeartRate>,
    /// The last few minutes of readings, oldest first, thinned to a short line for the header's
    /// trace; empty when none came in that time.
    /// Unit: beat_per_minute.
    pub heart_rate_trace: Vec<u32>,
    /// The exercise whose set was done last, by index; none before any set is done.
    /// Unit: index.
    pub last_done_exercise: Option<u32>,
}

/// A heart rate reading kept on the live session.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLiveHeartRate {
    /// Unit: beat_per_minute.
    pub bpm: u32,
    /// When it was taken.
    /// Unit: epoch_second.
    pub at: f64,
    /// After this time the reading is no longer the live one.
    /// Unit: epoch_second.
    pub fresh_until: f64,
}

/// What the focus view and the lock screen show of the live session.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiFocusState {
    pub phase: crate::strength::focus::FocusPhase,
    /// Epoch seconds the session began; none while it is being prepared.
    /// Unit: epoch_second.
    pub started_at: Option<f64>,
    pub current: Option<crate::strength::focus::FocusSet>,
    pub previous: Option<crate::strength::focus::FocusNeighbour>,
    pub next: Option<crate::strength::focus::FocusNeighbour>,
    /// Epoch seconds the running rest began.
    /// Unit: epoch_second.
    pub rest_started_at: Option<f64>,
    /// Unit: second.
    pub rest_secs: Option<u32>,
    /// Epoch seconds the running rest ends.
    /// Unit: epoch_second.
    pub rest_ends_at: Option<f64>,
    /// Epoch seconds the workout was stopped; none while it runs.
    /// Unit: epoch_second.
    pub ended_at: Option<f64>,
    /// Whether a set still to do lies elsewhere than the one in hand.
    pub can_next_set: bool,
    /// Whether a set lies before the one in hand.
    pub can_previous_set: bool,
    /// Whether another exercise has a set still to do.
    pub can_next_exercise: bool,
    /// The effort of the sets done so far on each muscle, by the rule a saved session's
    /// summary uses; empty before the first set is done. `shade` is against the session's
    /// most worked muscle.
    pub session_volumes: Vec<FfiMuscleVolume>,
}

/// The live session after an edit.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLiveStrengthOutcome {
    pub session: FfiLiveStrengthSession,
    /// What the focus view shows of the session after the edit.
    pub focus: FfiFocusState,
    /// For an exercise added with sets from an earlier session, the whole days since it.
    /// Unit: day.
    pub prefilled_days_ago: Option<u32>,
    /// For a change to a set's value, the index of each set below the edited one, in the same
    /// exercise, that the change carried to.
    /// Unit: index.
    pub carried_to: Vec<u32>,
}

/// What a message from the watch did to the live session.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiWatchAnswer {
    /// The JSON message to send back to the watch, an acknowledgement, or none.
    pub reply: Option<String>,
    /// The live session after the message, none when no session is live.
    pub outcome: Option<FfiLiveStrengthOutcome>,
    /// Whether the message changed the session.
    pub changed: bool,
    /// Whether the message left the watch owed a plan or a place, which
    /// `watch_owed` hands over.
    pub owed: bool,
}

/// What a change to the live session is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiLiveEditKind {
    Begin,
    /// Stop the workout now, or at its last tick when `flag` is true.
    Stop,
    /// Carry on with a stopped workout.
    Resume,
    AddExercise,
    RemoveExercise,
    MoveExercise,
    Group,
    Ungroup,
    ExerciseRest,
    GroupRest,
    AddSet,
    RemoveSet,
    StepReps,
    StepWeight,
    StepDuration,
    SetReps,
    SetWeight,
    /// Set the weight to `value` in the athlete's unit; the engine converts it to kilograms.
    SetWeightEntered,
    SetDuration,
    SetSide,
    SetWarmUp,
    SelectSet,
    /// Move the focus to any set, done or not.
    Focus,
    /// Move the focus to the next set still to do.
    NextSet,
    /// Move the focus to the next exercise with a set still to do.
    NextExercise,
    /// Mark a set done. `value` is the count really done on it, which the set keeps in place of
    /// its planned value; empty keeps the planned value.
    CompleteSet,
    ReopenSet,
    StartRest,
    EndRest,
    /// Move the end of the running timed rest; `value` is 1 or -1.
    AdjustRest,
    /// Put back what the last removal took out. Refused once another edit is made.
    Undo,
    /// Move the focus to the set before the one in hand, done or not.
    PreviousSet,
}

/// One correction to a lift recorded on the phone. A set is named by its
/// `set_order`, as the library rows carry it.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum FfiRecordedSetEdit {
    /// The reps, weight and side of one set. `weight_kg` is in kilograms and
    /// `side` is `left`, `right` or empty. `duration_secs` corrects a set's time
    /// and empty leaves it as it is.
    Values {
        set_order: u32,
        reps: Option<u32>,
        weight_kg: Option<f64>,
        duration_secs: Option<f64>,
        side: Option<String>,
    },
    /// The exercise of the given sets.
    Exercise {
        set_orders: Vec<u32>,
        category: u16,
        name: Option<u16>,
    },
    Remove {
        set_order: u32,
    },
    /// A copy of the set `after`, placed below it.
    Add {
        after: u32,
    },
}

impl From<FfiRecordedSetEdit> for crate::persistence::strength_sessions::RecordedSetEdit {
    fn from(edit: FfiRecordedSetEdit) -> Self {
        match edit {
            FfiRecordedSetEdit::Values {
                set_order,
                reps,
                weight_kg,
                duration_secs,
                side,
            } => Self::Values {
                set_order,
                reps,
                weight_kg,
                duration_secs,
                side,
            },
            FfiRecordedSetEdit::Exercise {
                set_orders,
                category,
                name,
            } => Self::Exercise {
                set_orders,
                category,
                name,
            },
            FfiRecordedSetEdit::Remove { set_order } => Self::Remove { set_order },
            FfiRecordedSetEdit::Add { after } => Self::Add { after },
        }
    }
}

/// One change to the live session: its kind and the fields that kind reads.
///
/// `exercise` and `set` index the exercise and its set. `to` is the place a
/// moved exercise goes to or the exercise a grouped one joins. `group_no`
/// names a group for its rest. `category` and `name` pick the exercise to add.
/// `value` is the new reps, weight or duration, the rest in seconds, or the
/// direction of a stepper tap (1 up, -1 down), or the count done on a set a tick
/// ends; empty clears a value that may be empty. `text` is a side and `flag` a
/// warm-up, or for a stop, that the workout ends at its last tick.
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLiveEdit {
    pub kind: FfiLiveEditKind,
    /// Unit: index.
    pub exercise: Option<u32>,
    /// Unit: index.
    pub set: Option<u32>,
    /// Unit: index.
    pub to: Option<u32>,
    /// Unit: identifier.
    pub group_no: Option<u32>,
    /// Unit: identifier.
    pub category: Option<u32>,
    /// Unit: identifier.
    pub name: Option<u32>,
    /// Unit: varies.
    pub value: Option<f64>,
    pub text: Option<String>,
    pub flag: Option<bool>,
}

/// Where a new live strength session takes its exercises from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiStrengthStartKind {
    Blank,
    /// A finished or saved session, by its id.
    Session,
    /// A strength activity in the library, by its id.
    Activity,
    /// A saved workout, by its id; the workout is marked used.
    Workout,
    /// A week plan entry's own workout, by the entry's id. The recording is
    /// joined to the entry.
    Entry,
}

/// A session the athlete has done the same way before, as the start screen offers it.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiStrengthStartGroup {
    pub signature: String,
    /// How many sessions did exactly these exercises.
    pub times: u32,
    /// Whole days since the latest of them.
    pub last_done_days: u32,
    /// The latest session's activity id, which a tap starts from.
    pub latest_activity_id: String,
    /// The muscles the latest session worked, shaded as its feed card shades them.
    pub muscles: Vec<FfiMuscleGroup>,
    /// The equipment of the exercises, each kind once.
    pub equipment: Vec<String>,
    /// The exercises by name, in catalogue order.
    pub exercise_names: Vec<String>,
}

/// A saved workout as the start screen lists it.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiStrengthSavedWorkout {
    pub id: String,
    pub name: String,
    pub exercise_count: u32,
    pub set_count: u32,
}

/// A lift that ended with no set ticked, which the start screen offers to log or discard.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiStrengthUntickedLift {
    pub id: String,
    /// When the lift began. Unit: epoch seconds.
    pub started_at: f64,
    /// When it ended. Unit: epoch seconds.
    pub ended_at: f64,
}

/// What the strength start screen shows.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiStrengthStartData {
    /// A session is already live, and the screen resumes it instead of offering a start.
    pub live: bool,
    pub groups: Vec<FfiStrengthStartGroup>,
    pub workouts: Vec<FfiStrengthSavedWorkout>,
    /// The workouts deleted from the phone or a linked client, which the screen
    /// lists with a restore.
    pub removed: Vec<FfiStrengthSavedWorkout>,
    /// The lifts that ended with no set ticked in the last 24 hours, newest first.
    pub unticked: Vec<FfiStrengthUntickedLift>,
}

/// One session's stored sets with the totals every surface shows for it.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiExerciseSession {
    /// Every stored set, rest and warmup included, in recorded order.
    pub sets: Vec<FfiExerciseSet>,
    /// Active sets grouped by consecutive exercise name, in recorded order.
    pub groups: Vec<FfiExerciseGroup>,
    /// Unit: count.
    pub active_set_count: u32,
    /// Distinct exercise names among the active sets.
    /// Unit: count.
    pub exercise_count: u32,
    /// Weight times repetitions over active sets. A set with no repetitions
    /// counts as one and a set with no weight as zero.
    /// Unit: kilogram.
    pub total_volume_kg: f64,
    /// Unit: second.
    pub total_duration_secs: f64,
    /// Whether a finished session recorded on the phone holds this activity.
    /// Its sets are edited through that session, and an exercise correction
    /// on the watch file is refused.
    pub phone_recorded: bool,
    /// Whether the phone-recorded session's file is held at intervals.icu, so
    /// a correction replaces that file there.
    pub uploaded: bool,
    /// Whether a correction's replacement file is still being sent to
    /// intervals.icu. False once it is parked.
    pub replacement_owed: bool,
    /// Why intervals.icu refused the replacement file for good, so it is no
    /// longer sent. `None` while it is sent or owes nothing.
    pub replacement_parked: Option<String>,
    /// What the watch's own file holds for finished sets of a phone-recorded
    /// session, offered beside the athlete's values and never applied.
    pub watch_offers: Vec<FfiWatchSetOffer>,
}

/// The reps and weight a watch's file holds for one finished set, where they
/// differ from the set's own.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiWatchSetOffer {
    /// The set's `set_order` in the session's sets.
    /// Unit: identifier.
    pub set_order: u32,
    /// Unit: count.
    pub reps: Option<u32>,
    /// Unit: kilogram.
    pub weight_kg: Option<f64>,
}

/// A muscle group activation, matching react-native-body-highlighter slug format.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiMuscleGroup {
    /// Slug matching react-native-body-highlighter (e.g., "biceps", "chest")
    pub slug: String,
    /// 1 = secondary, 2 = primary
    /// Unit: code.
    pub intensity: u8,
}

/// What one strength feed card paints, read for a batch of activities at once.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiStrengthCardSummary {
    pub activity_id: String,
    /// Stored sets exist, or the FIT file has a recorded outcome. False means a
    /// download is still owed, in flight or failed, so an empty card says nothing.
    pub settled: bool,
    /// Rest, warmup and cooldown sets are not counted.
    /// Unit: count.
    pub active_set_count: u32,
    /// Distinct exercise names among the active sets.
    /// Unit: count.
    pub exercise_count: u32,
    /// Weight times repetitions over active sets.
    /// Unit: kilogram.
    pub total_volume_kg: f64,
    /// Muscle groups the active sets work, primary over secondary.
    pub muscles: Vec<FfiMuscleGroup>,
}

/// Aggregated muscle group volume over a time period.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiMuscleVolume {
    /// Slug matching react-native-body-highlighter
    pub slug: String,
    /// Number of sets where this muscle is primary target
    /// Unit: count.
    pub primary_sets: u32,
    /// Number of sets where this muscle is secondary target
    /// Unit: count.
    pub secondary_sets: u32,
    /// Weighted set count: primary=1.0, secondary=0.5
    /// Unit: count.
    pub weighted_sets: f64,
    /// Reps targeting this muscle, with secondary work counted at half
    /// Unit: count.
    pub total_reps: f64,
    /// Weight × reps in kg, with secondary work counted at half
    /// Unit: kilogram.
    pub volume_kg: f64,
    /// Human-readable exercise names that targeted this muscle
    pub exercise_names: Vec<String>,
    /// Body-diagram shade, 1 (lightest) to `DIAGRAM_SHADES`, against the
    /// most trained muscle in the same summary
    /// Unit: code.
    pub shade: u8,
}

/// One opposing pair of muscle groups, and what their volumes say about it.
///
/// The verdict is a function of the volumes beside it, so it is computed where
/// they are rather than per screen mount. The pair's name and the muscles'
/// display names are copy and stay in TypeScript, which is where the seventeen
/// locales are.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiStrengthBalancePair {
    /// Stable id the front end keys its copy on, e.g. `biceps_triceps`
    pub id: String,
    pub left_slug: String,
    pub right_slug: String,
    /// Weighted sets on each side, rounded to one decimal, as the verdict saw them
    /// Unit: count.
    pub left_weighted_sets: f64,
    /// Unit: count.
    pub right_weighted_sets: f64,
    /// The heavier side, or `None` when the two are equal
    pub dominant_slug: Option<String>,
    /// Heavier over lighter. `None` when either side is untrained, where a
    /// ratio is not a number: `status` carries that case.
    /// Unit: ratio.
    pub ratio: Option<f64>,
    /// `balanced` | `watch` | `imbalanced` | `one-sided` | `insufficient`
    pub status: String,
}

/// Summary of strength training volume over a time period.
#[derive(Debug, Clone, Default, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiStrengthSummary {
    /// Start of the summary's range in Unix seconds, or zero for an undated aggregate.
    /// Unit: epoch_second.
    pub start_ts: f64,
    /// Per-muscle-group volume data
    pub muscle_volumes: Vec<FfiMuscleVolume>,
    /// Number of WeightTraining activities in the period
    /// Unit: count.
    pub activity_count: u32,
    /// Total active sets across all activities
    /// Unit: count.
    pub total_sets: u32,
    /// One entry per opposing pair, trained or not
    pub balance: Vec<FfiStrengthBalancePair>,
    /// The most trained muscle's weighted sets, the top of the diagram's
    /// scale, or zero when nothing was trained
    /// Unit: count.
    pub max_weighted_sets: f64,
    /// The most weighted sets each diagram shade covers, lightest first, to a
    /// tenth of a set, so the legend labels the shades the muscles are drawn in
    /// Unit: count.
    pub shade_ceilings: Vec<f64>,
    /// The weighted sets a pair must reach across both sides before its verdict
    /// is judged rather than `insufficient`. The balance copy quotes it.
    /// Unit: count.
    pub min_balance_weighted_sets: f64,
}

/// Inclusive Unix-second range used for batched summary requests.
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiTimestampRange {
    /// Unit: epoch_second.
    pub start_ts: f64,
    /// Unit: epoch_second.
    pub end_ts: f64,
}

/// Everything the strength tab paints with. All four are aggregates of the
/// same sets over the same windows, so they are one read rather than four: a
/// scrub across the diagram then costs no engine call at all.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiStrengthScreenData {
    /// The chosen period aggregated by muscle, with the balance verdicts.
    pub summary: FfiStrengthSummary,
    /// One aggregate per trailing week, in the order requested.
    pub weekly: Vec<FfiStrengthSummary>,
    /// One entry per muscle present in any of those weeks, most trained first.
    pub progressions: Vec<FfiStrengthProgression>,
    /// The exercises behind every muscle the period reached.
    pub exercises: Vec<FfiMuscleExercises>,
    /// Strength activities in the period with no FIT outcome yet, whose sets
    /// are owed rather than absent.
    /// Unit: count.
    pub owed_count: u32,
}

/// One muscle's exercises over the period, for the list under the diagram.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiMuscleExercises {
    pub muscle_slug: String,
    /// Sorted by activity count descending, then by sets.
    pub exercises: Vec<FfiExerciseSummary>,
}

/// Bundled strength aggregation for the insights hook: one monthly summary
/// plus N weekly summaries, each keyed to the corresponding input range.
/// Collapses 5+ separate `getStrengthSummary` FFI calls into one round-trip.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiStrengthInsightSeries {
    pub monthly: FfiStrengthSummary,
    pub weekly: Vec<FfiStrengthSummary>,
    /// One entry per muscle in `monthly`, in its order.
    pub progressions: Vec<FfiStrengthProgression>,
}

/// One muscle's trailing-weeks progression: the last two weekly averages
/// against the first two. Ranked here rather than in the reader, so the
/// weekly summaries are never walked again to re-find figures this call
/// already had.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiStrengthProgression {
    pub muscle_slug: String,
    /// Weighted sets for each week of `weekly`, oldest first, rounded to one
    /// decimal before the averages below are taken. The order matters: the
    /// reader rounded first and an average of unrounded weeks disagrees.
    /// Unit: count.
    pub weekly_weighted_sets: Vec<f64>,
    /// Unit: count.
    pub recent_average: f64,
    /// Unit: count.
    pub baseline_average: f64,
    /// Unit: count.
    pub peak_weighted_sets: f64,
    /// `None` when the baseline is zero, which has no percentage to report.
    /// Unit: percent.
    pub change_pct: Option<f64>,
    /// "up", "down" or "flat".
    pub trend: String,
    /// How far the recent average sits from the baseline, in standard
    /// deviations of the weekly series. `None` when the series is flat or
    /// shorter than two weeks.
    /// Unit: standard_deviation.
    pub signal_delta: Option<f64>,
}
