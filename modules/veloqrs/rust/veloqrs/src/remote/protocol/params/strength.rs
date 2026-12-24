//! What the strength methods are asked and answer.

use super::*;

/// What `strength.screen` is asked: the phone's wall clock in seconds and the span
/// of days the period reads, as the strength tab picks it, and the instant its last
/// day falls on when the period closed before today.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkStrengthAsk {
    /// Unit: epoch_second.
    pub now_wall_seconds: f64,
    /// Unit: day.
    pub period_days: u32,
    /// Any wall-clock second on the period's last day, in the space activities are dated
    /// in; absent is today. The weekly rows keep reading the weeks up to today.
    /// Unit: epoch_second.
    #[serde(default)]
    pub end_ts: Option<f64>,
}

/// What `strength.exercise` is asked: the exercise, a category and a name.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkExerciseAsk {
    /// Unit: identifier.
    pub exercise_category: u16,
    /// The exercise's name within its category; absent asks for the sets recorded with none.
    /// Unit: identifier.
    #[serde(default)]
    pub exercise_name_id: Option<u16>,
}

/// What `strength.muscle` is asked: one activity and the muscle the diagram
/// was tapped on.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkMuscleAsk {
    pub activity_id: String,
    pub muscle_slug: String,
}

/// What `recordings.list` is asked: nothing, the library is the signed-in
/// athlete's.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkRecordingsAsk {}

/// What `recordings.get` is asked: the recording's id.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkRecordingAsk {
    pub id: String,
}

/// What `recordings.list` answers: every recording in the library, newest first.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkRecordingsAnswer {
    pub recordings: Vec<crate::persistence::recordings::FfiRecordingEntry>,
}

/// What `recordings.get` answers: the row, or `None` when it is absent or held by
/// another athlete, as the phone's own read answers `null`.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkRecordingAnswer {
    pub recording: Option<crate::persistence::recordings::FfiRecordingEntry>,
}

/// What `strength.picker` is asked: the picker's filters and typed query, the
/// exercise just done whose usual followers lead, and the phone's wall clock in
/// seconds, as the phone's exercise picker asks.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkPickerAsk {
    #[serde(default)]
    pub equipment: Vec<String>,
    #[serde(default)]
    pub region: Option<String>,
    #[serde(default)]
    pub muscle: Option<String>,
    #[serde(default)]
    pub query: String,
    /// Unit: identifier.
    #[serde(default)]
    pub after_category: Option<u16>,
    /// Unit: identifier.
    #[serde(default)]
    pub after_name: Option<u16>,
    /// Unit: epoch_second.
    pub now_wall_seconds: f64,
}

/// What `strength.lastTime` is asked: one exercise and the phone's wall clock
/// in seconds.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkLastTimeAsk {
    /// Unit: identifier.
    pub category: u16,
    /// Unit: identifier.
    #[serde(default)]
    pub name: Option<u16>,
    /// Unit: epoch_second.
    pub now_wall_seconds: f64,
}

/// What `strength.groups` is asked: the phone's wall clock in seconds.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkGroupsAsk {
    /// Unit: epoch_second.
    pub now_wall_seconds: f64,
}

/// What `strength.workout` and the workout writes that name one are asked.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkWorkoutAsk {
    pub id: String,
}

/// What `strength.live` answers: the session being recorded and what the focus
/// view shows of it, both `None` when no session is live.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkLiveAnswer {
    pub session: Option<crate::FfiLiveStrengthSession>,
    pub focus: Option<crate::FfiFocusState>,
    /// The athlete's weight unit as a symbol, `kg` or `lb`.
    pub weight_symbol: String,
    /// Each session exercise's volume over its done sets (weight times repetitions), in the
    /// athlete's unit and in the session's order. Empty when no session is live.
    /// Unit: varies.
    pub exercise_volumes: Vec<f64>,
}

/// What `strength.liveEdit` is asked: the one change the phone's own recorder
/// makes, in the athlete's unit.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkLiveEditAsk {
    pub edit: crate::FfiLiveEdit,
}

/// What `strength.correctSets` is asked: the sets of one watch-recorded session
/// to take one exercise, the name absent for an exercise with none.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkCorrectSetsAsk {
    pub activity_id: String,
    /// The `set_order` of each set to change.
    /// Unit: identifier.
    pub set_orders: Vec<u32>,
    /// Unit: identifier.
    pub category: u16,
    /// Unit: identifier.
    #[serde(default)]
    pub name: Option<u16>,
}

/// What `strength.revertSets` is asked: the sets of one watch-recorded session
/// to put back to the exercise the watch wrote.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkRevertSetsAsk {
    pub activity_id: String,
    /// The `set_order` of each set to put back.
    /// Unit: identifier.
    pub set_orders: Vec<u32>,
}

/// What `strength.renameWorkout` is asked: the workout and its new name.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkWorkoutRenameAsk {
    pub id: String,
    pub name: String,
}

/// One set of a workout as the builder holds it: what the athlete means to
/// do, with the optional side and warm-up behind the set's "more".
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkDraftSet {
    /// Unit: count.
    #[serde(default)]
    pub reps: Option<u32>,
    /// In the athlete's weight unit, which the answer that carries the set names.
    /// Unit: varies.
    #[serde(default)]
    pub weight: Option<f64>,
    /// Unit: second.
    #[serde(default)]
    pub duration_secs: Option<f64>,
    #[serde(default)]
    pub side: Option<String>,
    #[serde(default)]
    pub warm_up: bool,
}

/// One exercise of a workout: the FIT category and name pair, the group it is
/// done with, the rest after it and its sets.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkDraftExercise {
    /// Unit: identifier.
    pub category: u16,
    /// Unit: identifier.
    #[serde(default)]
    pub name: Option<u16>,
    /// Unit: identifier.
    #[serde(default)]
    pub group_no: Option<u32>,
    /// Unit: second.
    #[serde(default)]
    pub rest_secs: Option<u32>,
    #[serde(default)]
    pub sets: Vec<FfiLinkDraftSet>,
}

/// The rest planned after a group of exercises.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkDraftGroup {
    /// Unit: identifier.
    pub group_no: u32,
    /// Unit: second.
    #[serde(default)]
    pub rest_secs: Option<u32>,
}

/// What `strength.saveWorkout` is asked: the workout the builder holds. With an
/// `id` it replaces that saved workout.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkSaveWorkoutAsk {
    #[serde(default)]
    pub id: Option<String>,
    pub name: String,
    #[serde(default)]
    pub exercises: Vec<FfiLinkDraftExercise>,
    #[serde(default)]
    pub groups: Vec<FfiLinkDraftGroup>,
}

/// A bar the athlete owns, `count` of them.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkBar {
    pub kind: crate::strength::loading::BarKind,
    /// In the athlete's weight unit, which the answer that carries the bar names.
    /// Unit: varies.
    pub weight: f64,
    /// Unit: count.
    pub count: u32,
}

/// Plates of one size, `count` in total across every side.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkPlate {
    /// In the athlete's weight unit.
    /// Unit: varies.
    pub weight: f64,
    /// Unit: count.
    pub count: u32,
}

/// Fixed-weight dumbbells or kettlebells, `count` single pieces.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkFixedPiece {
    pub kind: crate::strength::loading::FixedKind,
    /// In the athlete's weight unit.
    /// Unit: varies.
    pub weight: f64,
    /// Unit: count.
    pub count: u32,
}

/// The bars, plates and fixed-weight pieces the athlete owns.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkEquipment {
    pub bars: Vec<FfiLinkBar>,
    pub plates: Vec<FfiLinkPlate>,
    pub fixed: Vec<FfiLinkFixedPiece>,
}

/// What `strength.equipment` answers: `None` when no setup is stored.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkEquipmentAnswer {
    /// The athlete's weight unit as a symbol, `kg` or `lb`, which the setup's weights are in.
    pub weight_symbol: String,
    pub setup: Option<FfiLinkEquipment>,
}

/// What `strength.setEquipment` is asked: the whole setup, weights in the athlete's unit, or the
/// shared setup document, which holds kilograms. A document replaces the lists.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkSetEquipmentAsk {
    #[serde(default)]
    pub bars: Vec<FfiLinkBar>,
    #[serde(default)]
    pub plates: Vec<FfiLinkPlate>,
    #[serde(default)]
    pub fixed: Vec<FfiLinkFixedPiece>,
    #[serde(default)]
    pub document: Option<String>,
}

/// What `strength.restoreWorkout` is asked: a deleted workout as it was read
/// before the delete, to be put back under its id with its times.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkRestoreWorkoutAsk {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub exercises: Vec<FfiLinkDraftExercise>,
    #[serde(default)]
    pub groups: Vec<FfiLinkDraftGroup>,
    /// Unit: epoch_second.
    pub created_at: f64,
    /// Unit: epoch_second.
    #[serde(default)]
    pub last_used_at: Option<f64>,
}

/// What `strength.saveWorkout` answers: the workout's id.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkWorkoutSaved {
    pub id: String,
}

/// An exercise as the latest session that did it left it.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkLastTime {
    /// Whole days from that session to now.
    /// Unit: day.
    pub days_ago: u32,
    pub sets: Vec<FfiLinkDraftSet>,
}

/// What `strength.lastTime` answers: `None` for an exercise never done.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkLastTimeAnswer {
    /// The athlete's weight unit as a symbol, `kg` or `lb`, which the sets' weights are in.
    pub weight_symbol: String,
    pub last_time: Option<FfiLinkLastTime>,
}

/// Sessions that did the same exercises, with the sets a new session of them
/// starts from.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkStrengthGroup {
    pub signature: String,
    /// Unit: count.
    pub times: u32,
    /// The day of the latest session of the group, in wall-clock seconds.
    /// Unit: epoch_second.
    pub last_done: f64,
    pub latest_activity_id: String,
    pub muscles: Vec<crate::FfiMuscleGroup>,
    pub equipment: Vec<String>,
    pub exercises: Vec<FfiLinkDraftExercise>,
}

/// What `strength.groups` answers: the recent groups, newest first.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkStrengthGroups {
    /// The athlete's weight unit as a symbol, `kg` or `lb`, which the sets' weights are in.
    pub weight_symbol: String,
    pub groups: Vec<FfiLinkStrengthGroup>,
}

/// A saved workout as the list shows it.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkWorkoutRow {
    pub id: String,
    pub name: String,
    /// Unit: count.
    pub exercise_count: u32,
    /// Unit: count.
    pub set_count: u32,
    /// Unit: epoch_second.
    pub last_used_at: Option<f64>,
    /// Unit: epoch_second.
    pub created_at: f64,
}

/// What `strength.workouts` answers: the saved workouts, last started first.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkWorkouts {
    pub workouts: Vec<FfiLinkWorkoutRow>,
}

/// A saved workout in full.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkWorkout {
    pub id: String,
    pub name: String,
    pub exercises: Vec<FfiLinkDraftExercise>,
    pub groups: Vec<FfiLinkDraftGroup>,
}

/// What `strength.workout` answers: `None` when no saved workout has the id.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkWorkoutAnswer {
    /// The athlete's weight unit as a symbol, `kg` or `lb`, which the sets' weights are in.
    pub weight_symbol: String,
    pub workout: Option<FfiLinkWorkout>,
}

/// The best set of one session of an exercise, its weight in the athlete's unit.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkBestSet {
    /// Unit: count.
    pub repetitions: Option<u16>,
    /// Unit: varies.
    pub weight: Option<f64>,
}

/// One session of an exercise, with its heaviest set and one-rep estimate in the athlete's unit.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkExerciseSession {
    pub activity_id: String,
    pub activity_name: String,
    /// Unit: epoch_second.
    pub date: f64,
    pub best_set: FfiLinkBestSet,
    /// Unit: varies.
    pub estimated_one_rep_max: Option<f64>,
    /// Every working set of the session, in set order, weights in the athlete's unit.
    pub sets: Vec<FfiLinkSessionSet>,
    /// Weight times repetitions over the session's sets, in the athlete's unit.
    /// Unit: varies.
    pub volume: f64,
    /// Unit: count.
    pub set_count: u32,
    pub set_best_set_record: bool,
    pub set_one_rep_record: bool,
    pub set_volume_record: bool,
}

/// One working set of an exercise session, its weights in the athlete's unit.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkSessionSet {
    /// Unit: identifier.
    pub set_order: u32,
    /// Unit: count.
    pub repetitions: Option<u16>,
    /// Unit: varies.
    pub weight: Option<f64>,
    /// Unit: second.
    pub duration_secs: Option<f64>,
    /// Unit: varies.
    pub estimated_one_rep_max: Option<f64>,
}

/// A best value of one exercise, in the athlete's unit, and the session it came from.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkExerciseRecord {
    pub activity_id: String,
    /// Unit: epoch_second.
    pub date: f64,
    /// Unit: varies.
    pub value: f64,
}

/// The records of one exercise: the heaviest set, the highest one-rep estimate and the session
/// with the most volume.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkExerciseRecords {
    pub best_set: Option<FfiLinkExerciseSession>,
    pub one_rep_max: Option<FfiLinkExerciseRecord>,
    pub best_volume: Option<FfiLinkExerciseRecord>,
}

/// What `strength.exercise` answers: the exercise's sessions and records, every weight in the
/// athlete's unit.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkExerciseDetail {
    /// The athlete's weight unit as a symbol, `kg` or `lb`.
    pub weight_symbol: String,
    /// Unit: identifier.
    pub exercise_category: u16,
    /// Unit: identifier.
    pub exercise_name_id: Option<u16>,
    pub exercise_name: String,
    pub sessions: Vec<FfiLinkExerciseSession>,
    pub records: FfiLinkExerciseRecords,
}

/// One exercise of the index, every weight in the athlete's unit. The row is the exercise the
/// detail opens, and its records are the detail's.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkExerciseIndexRow {
    /// Unit: identifier.
    pub exercise_category: u16,
    /// Unit: identifier.
    pub exercise_name_id: Option<u16>,
    pub exercise_name: String,
    /// Muscle slugs the exercise works hardest.
    pub primary_muscles: Vec<String>,
    /// Muscle slugs the exercise works less.
    pub secondary_muscles: Vec<String>,
    /// Unit: count.
    pub sessions: u32,
    /// Unit: epoch_second.
    pub first_done: f64,
    /// Unit: epoch_second.
    pub last_done: f64,
    pub best_set: Option<FfiLinkExerciseSession>,
    pub one_rep_max: Option<FfiLinkExerciseRecord>,
    pub best_volume: Option<FfiLinkExerciseRecord>,
    /// The one-rep estimates of the latest sessions that have one, at most eight, oldest first.
    pub recent_one_rep_max: Vec<FfiLinkExerciseRecord>,
}

/// What `strength.exercises` answers: every exercise ever done, latest first, with every weight
/// in the athlete's unit.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkExerciseIndex {
    /// The athlete's weight unit as a symbol, `kg` or `lb`.
    pub weight_symbol: String,
    pub exercises: Vec<FfiLinkExerciseIndexRow>,
}

/// One exercise under a muscle on the strength screen, its volume in the athlete's unit.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkExerciseSummary {
    pub exercise_name: String,
    /// Unit: identifier.
    pub exercise_category: u16,
    /// Unit: identifier.
    pub exercise_name_id: Option<u16>,
    /// Unit: count.
    pub total_sets: f64,
    /// Unit: count.
    pub total_reps: f64,
    /// Weight times repetitions, summed.
    /// Unit: varies.
    pub volume: f64,
    /// Unit: count.
    pub activity_count: u32,
    pub is_primary: bool,
}

/// One muscle's exercises over the period.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkMuscleExercises {
    pub muscle_slug: String,
    pub exercises: Vec<FfiLinkExerciseSummary>,
}

/// What `strength.picker` answers: the picker's list and filter vocabulary, with the athlete's
/// weight unit the builder's weight field is in.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkExercisePicker {
    /// The athlete's weight unit as a symbol, `kg` or `lb`.
    pub weight_symbol: String,
    pub rows: Vec<crate::FfiExercisePickerRow>,
    pub equipment: Vec<String>,
    pub muscles: Vec<crate::FfiPickerMuscle>,
}

/// One muscle's volume over a period, in the athlete's unit.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkMuscleVolume {
    pub slug: String,
    /// Unit: count.
    pub primary_sets: u32,
    /// Unit: count.
    pub secondary_sets: u32,
    /// Unit: count.
    pub weighted_sets: f64,
    /// Unit: count.
    pub total_reps: f64,
    /// Weight times repetitions with secondary work at half.
    /// Unit: varies.
    pub volume: f64,
    pub exercise_names: Vec<String>,
    /// Unit: code.
    pub shade: u8,
}

/// The strength summary of one period, muscle volumes in the athlete's unit.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkStrengthSummary {
    /// Unit: epoch_second.
    pub start_ts: f64,
    pub muscle_volumes: Vec<FfiLinkMuscleVolume>,
    /// Unit: count.
    pub activity_count: u32,
    /// Unit: count.
    pub total_sets: u32,
    pub balance: Vec<crate::FfiStrengthBalancePair>,
    /// Unit: count.
    pub max_weighted_sets: f64,
    /// Unit: count.
    pub shade_ceilings: Vec<f64>,
}

/// What `strength.screen` answers: the strength read, with each exercise's volume in the
/// athlete's unit.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkStrengthScreen {
    /// The athlete's weight unit as a symbol, `kg` or `lb`.
    pub weight_symbol: String,
    pub summary: FfiLinkStrengthSummary,
    pub weekly: Vec<FfiLinkStrengthSummary>,
    pub progressions: Vec<crate::FfiStrengthProgression>,
    pub exercises: Vec<FfiLinkMuscleExercises>,
    /// Unit: count.
    pub owed_count: u32,
}

/// The trailing weeks the strength tab draws, which the page asks for.
pub const STRENGTH_WEEKS: u32 = 4;

/// One activity's strength session as a document.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkStrengthFile {
    /// `ready`, or `noSets` when the activity holds no strength set.
    pub outcome: String,
    /// The file to save, set when the outcome is `ready`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub file: Option<crate::persistence::export::strength::StrengthFile>,
}

/// The most bytes of a strength session document the link takes. One request
/// travels as one message, so the text has to fit it with its escaping.
pub const STRENGTH_DOCUMENT_MAX_BYTES: usize = 128 * 1024;

/// What `strength.readSession` is asked: a session or workout document. JSON and
/// CSV go as `text`, a FIT workout file as `bytes` beside an empty `text`.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkStrengthDocumentAsk {
    pub text: String,
    pub file_name: String,
    #[serde(default, with = "crate::remote::bytes::option")]
    pub bytes: Option<Vec<u8>>,
}

/// What `strength.importSession` is asked. `as` is `workout`, a saved workout
/// to start from, or `finished`, training already done; any other value, or
/// none, is refused. `start` and `lengthSecs` are read only for a document that
/// holds none.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkStrengthImportAsk {
    pub text: String,
    pub file_name: String,
    #[serde(default, with = "crate::remote::bytes::option")]
    pub bytes: Option<Vec<u8>>,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub r#as: Option<String>,
    /// Unit: epoch_second.
    #[serde(default)]
    pub start: Option<f64>,
    /// Unit: second.
    #[serde(default)]
    pub length_secs: Option<u32>,
}

/// Why a document was not read.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkStrengthRefusal {
    /// The reason, such as `unreadable`, `missingColumn` or `unmatchedExercise`.
    pub kind: String,
    /// The column at fault, where the reason names one.
    pub column: Option<String>,
    /// The row at fault, where the reason names one.
    /// Unit: index.
    pub row: Option<u32>,
    /// The exercise name that matched none.
    pub name: Option<String>,
}

/// What `strength.readSession` answers. Nothing is stored.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkStrengthRead {
    /// `read`, or `refused` with `refusal` set.
    pub outcome: String,
    pub preview: Option<crate::persistence::export::strength::StrengthDocumentPreview>,
    pub refusal: Option<FfiLinkStrengthRefusal>,
    /// A finished import needs a start to be given.
    pub needs_start: bool,
    /// A finished import needs a length to be given.
    pub needs_length: bool,
    /// Why a finished session would stay on the phone, `sourceCannotUpload`,
    /// `noUploadScope` or `autoUploadOff`; none when it would be uploaded.
    pub kept_reason: Option<String>,
}

/// What `strength.importSession` answers. Only `saved` and `imported` store anything.
#[derive(Debug, Clone, Default, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkStrengthImported {
    /// `saved`, `imported`, `refused`, `noSets`, `alreadyHeld`, `missingStart`,
    /// `missingLength` or `futureStart`.
    pub outcome: String,
    /// The saved workout made, when the outcome is `saved`.
    pub workout_id: Option<String>,
    /// The activity made when `imported`, or the one that holds the session
    /// when `alreadyHeld`.
    pub activity_id: Option<String>,
    /// Why an imported session stays on the phone; none when it is queued for upload.
    pub kept_reason: Option<String>,
    pub refusal: Option<FfiLinkStrengthRefusal>,
}

/// The saved workout to write and the form to write it in.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkWorkoutFileAsk {
    pub id: String,
    /// `json` or `fit`.
    pub form: String,
}

/// A saved workout as a file.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkWorkoutFile {
    pub filename: String,
    #[serde(with = "crate::remote::bytes")]
    pub content: Vec<u8>,
}
