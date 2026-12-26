/**
 * Strength training delegates.
 *
 * Wraps weight-training FFI: exercise sets, muscle groups, volume summaries,
 * and FIT file parsing.
 */

import {
  FfiLiveEditKind,
  FfiRecordedSetEdit,
  FfiStartOutcome,
  FfiStrengthDocumentImport_Tags,
  FfiStrengthDocumentRead_Tags,
  FfiStrengthStartKind,
} from '../generated/veloqrs';
import { strengthRefusal, type StrengthRefusal } from './strengthRefusal';
import type { DelegateHost } from './host';
import { startResult } from './start';
import type {
  FfiStartResult,
  FfiExerciseDetailData,
  FfiExercisePickerData,
  FfiExerciseSession,
  FfiFocusState,
  FfiLiveEdit,
  FfiLiveStrengthOutcome,
  FfiLiveStrengthSession,
  FfiMuscleGroup,
  FfiPlanAnswer,
  FfiPlanStep,
  FfiMuscleGroupDetail,
  FfiStrengthInsightSeries,
  FfiStrengthDocumentPreview,
  FfiStrengthNameChoice,
  FfiStrengthScreenData,
  FfiStrengthBuild,
  FfiLinkDraftExercise,
  FfiLinkDraftGroup,
  FfiStrengthStartData,
  FfiStrengthSummary,
  FfiWatchAnswer,
  FfiWatchLinkFacts,
  FfiWatchStatus,
  StrengthFile,
  StrengthFitFile,
} from '../generated/veloqrs';

const EMPTY_SESSION: FfiExerciseSession = {
  sets: [],
  groups: [],
  activeSetCount: 0,
  exerciseCount: 0,
  totalVolumeKg: 0,
  totalDurationSecs: 0,
  phoneRecorded: false,
  uploaded: false,
  replacementOwed: false,
  watchOffers: [],
};

export function getExerciseSets(host: DelegateHost, activityId: string): FfiExerciseSession {
  if (!host.ready) return EMPTY_SESSION;
  return host.timed('getExerciseSets', () => host.engine.strength().getExerciseSets(activityId));
}

/**
 * An activity's strength session as the JSON file the engine writes, null when it holds no set or
 * the engine is not open.
 */
export function sessionJson(host: DelegateHost, activityId: string): StrengthFile | null {
  if (!host.ready) return null;
  return (
    host.timed('strengthSessionJson', () =>
      host.engine.strength().strengthSessionJson(activityId)
    ) ?? null
  );
}

/** The same session as CSV, one row a set. */
export function sessionCsv(host: DelegateHost, activityId: string): StrengthFile | null {
  if (!host.ready) return null;
  return (
    host.timed('strengthSessionCsv', () => host.engine.strength().strengthSessionCsv(activityId)) ??
    null
  );
}

/**
 * Set the exercise of the given sets of a watch session and return the session
 * as `getExerciseSets` reads it. The engine refuses a session recorded on the
 * phone, which `editRecordedStrengthSet` corrects, or a set the session lacks,
 * and the refusal throws.
 */
export function correctExerciseSets(
  host: DelegateHost,
  activityId: string,
  setOrders: number[],
  category: number,
  name: number | undefined
): FfiExerciseSession | null {
  if (!host.ready) return null;
  return host.timed('correctExerciseSets', () =>
    host.engine.strength().correctExerciseSets(activityId, setOrders, category, name)
  );
}

/**
 * One correction to a lift recorded on the phone, its sets named by their `setOrder`: a set's
 * reps, weight in kilograms, time in seconds and side, the exercise of some sets, a set removed, or a copy of a set
 * added below it.
 */
export type RecordedSetEdit =
  | {
      kind: 'Values';
      setOrder: number;
      reps?: number | undefined;
      weightKg?: number | undefined;
      durationSecs?: number | undefined;
      side?: string | undefined;
    }
  | { kind: 'Exercise'; setOrders: number[]; category: number; name?: number | undefined }
  | { kind: 'Remove'; setOrder: number }
  | { kind: 'Add'; after: number };

/** A field the record takes only when it holds a value: an absent one is left out, not undefined. */
function present<K extends string, V>(key: K, value: V | undefined): { [P in K]?: V } {
  return value === undefined ? {} : ({ [key]: value } as { [P in K]?: V });
}

function recordedSetEdit(edit: RecordedSetEdit): FfiRecordedSetEdit {
  switch (edit.kind) {
    case 'Values':
      return new FfiRecordedSetEdit.Values({
        setOrder: edit.setOrder,
        ...present('reps', edit.reps),
        ...present('weightKg', edit.weightKg),
        ...present('durationSecs', edit.durationSecs),
        ...present('side', edit.side),
      });
    case 'Exercise':
      return new FfiRecordedSetEdit.Exercise({
        setOrders: edit.setOrders,
        category: edit.category,
        ...present('name', edit.name),
      });
    case 'Remove':
      return new FfiRecordedSetEdit.Remove({ setOrder: edit.setOrder });
  }
  return new FfiRecordedSetEdit.Add({ after: edit.after });
}

/**
 * Correct a lift recorded on the phone and return the session as `getExerciseSets` reads it. The
 * session, its sets and its file under `filesRoot` take the change together, and a lift whose
 * upload landed owes intervals.icu the new file. A refusal throws and changes nothing.
 */
export function editRecordedStrengthSet(
  host: DelegateHost,
  activityId: string,
  edit: RecordedSetEdit,
  filesRoot: string
): FfiExerciseSession | null {
  if (!host.ready) return null;
  return host.timed('editRecordedStrengthSet', () =>
    host.engine.strength().editRecordedStrengthSet(activityId, recordedSetEdit(edit), filesRoot)
  );
}

/**
 * Answer the question a watch's file raised about a lift this phone recorded: `add` puts the
 * sets only the watch has in, with their reps blank, otherwise the phone's sets are kept. Either
 * closes the question for that file. Answers whether a set was added.
 */
export function answerWatchQuestion(
  host: DelegateHost,
  activityId: string,
  add: boolean,
  filesRoot: string
): boolean {
  if (!host.ready) return false;
  return host.timed('answerWatchQuestion', () =>
    host.engine.strength().answerWatchQuestion(activityId, add, filesRoot)
  );
}

/** Put the given sets back to the exercise the watch wrote, and return the session. */
export function revertExerciseCorrections(
  host: DelegateHost,
  activityId: string,
  setOrders: number[]
): FfiExerciseSession | null {
  if (!host.ready) return null;
  return host.timed('revertExerciseCorrections', () =>
    host.engine.strength().revertExerciseCorrections(activityId, setOrders)
  );
}

/** Hand the engine the athlete's exercise labels, a catalogue label key to its text. */
export function setExerciseLabels(host: DelegateHost, labels: Map<string, string>): void {
  host.write('setExerciseLabels', () => host.engine.strength().setExerciseLabels(labels));
}

export function getExerciseDetailData(
  host: DelegateHost,
  exerciseCategory: number,
  exerciseName: number | undefined
): FfiExerciseDetailData | null {
  if (!host.ready) return null;
  return host.timed('getExerciseDetailData', () =>
    host.engine.strength().getExerciseDetailData(exerciseCategory, exerciseName)
  );
}

const EMPTY_PICKER: FfiExercisePickerData = { rows: [], equipment: [], muscles: [] };

/** The exercise picker's list narrowed by the filters, ordered by what the athlete does. */
export function getExercisePickerData(
  host: DelegateHost,
  equipment: string[],
  region: string | undefined,
  muscle: string | undefined,
  query: string,
  afterCategory: number | undefined,
  afterName: number | undefined,
  now: number
): FfiExercisePickerData {
  if (!host.ready) return EMPTY_PICKER;
  return host.timed('getExercisePickerData', () =>
    host.engine
      .strength()
      .getExercisePickerData(equipment, region, muscle, query, afterCategory, afterName, now)
  );
}

export function isFitProcessed(host: DelegateHost, activityId: string): boolean {
  if (!host.ready) return false;
  return host.timed('isFitProcessed', () => host.engine.strength().isFitProcessed(activityId));
}

export function fetchAndParseExerciseSets(host: DelegateHost, activityId: string): FfiStartResult {
  if (!host.ready) return startResult(FfiStartOutcome.NotReady);
  return host.timed('fetchAndParseExerciseSets', () =>
    host.engine.strength().fetchAndParseExerciseSets(activityId)
  );
}

export function getMuscleGroups(host: DelegateHost, activityId: string): FfiMuscleGroup[] {
  if (!host.ready) return [];
  return host.timed('getMuscleGroups', () => host.engine.strength().getMuscleGroups(activityId));
}

export function getUnprocessedStrengthIds(host: DelegateHost): string[] {
  if (!host.ready) return [];
  return host.timed('getUnprocessedStrengthIds', () =>
    host.engine.strength().getUnprocessedStrengthIds()
  );
}

export function batchFetchOwedFitFiles(host: DelegateHost): FfiStartResult {
  if (!host.ready) return startResult(FfiStartOutcome.NotReady);
  return host.timed('batchFetchOwedFitFiles', () =>
    host.engine.strength().batchFetchOwedFitFiles()
  );
}

const EMPTY_SUMMARY: FfiStrengthSummary = {
  startTs: 0,
  muscleVolumes: [],
  activityCount: 0,
  totalSets: 0,
  balance: [],
  maxWeightedSets: 0,
  shadeCeilings: [0, 0, 0, 0, 0],
  // No pairs are in an empty summary, so no verdict reads this figure.
  minBalanceWeightedSets: 0,
};

const EMPTY_SCREEN_DATA: FfiStrengthScreenData = {
  summary: EMPTY_SUMMARY,
  weekly: [],
  progressions: [],
  exercises: [],
  owedCount: 0,
};

export type StrengthInsightSeries = FfiStrengthInsightSeries;
export type StrengthScreenData = FfiStrengthScreenData;

/**
 * Everything the strength tab draws: the chosen period by muscle, the exercises
 * behind each one, and the trailing weeks with the ranking across them. One
 * read, because all four are aggregates of the same sets.
 */
export function getStrengthScreenData(
  host: DelegateHost,
  startTs: number,
  endTs: number,
  weekRanges: { startTs: number; endTs: number }[]
): FfiStrengthScreenData {
  if (!host.ready) return EMPTY_SCREEN_DATA;
  return host.timed('getStrengthScreenData', () =>
    host.engine.strength().getScreenData(
      startTs,
      endTs,
      weekRanges.map((r) => ({ startTs: r.startTs, endTs: r.endTs }))
    )
  );
}

export type MuscleGroupDetailFfi = FfiMuscleGroupDetail;

/**
 * Per-activity muscle breakdown aggregated in Rust: exercises sorted (primary
 * first, then by volume descending), with totals. Consumed by
 * `useMuscleDetail`, which becomes a thin pass-through.
 */
export function getMuscleDetail(
  host: DelegateHost,
  activityId: string,
  muscleSlug: string
): MuscleGroupDetailFfi | null {
  if (!host.ready || !activityId || !muscleSlug) return null;
  return host.timed('getMuscleDetail', () =>
    host.engine.strength().getMuscleDetail(activityId, muscleSlug)
  );
}

export function hasStrengthData(host: DelegateHost): boolean {
  if (!host.ready) return false;
  return host.timed('hasStrengthData', () => host.engine.strength().hasStrengthData());
}

const EMPTY_START_DATA: FfiStrengthStartData = {
  live: false,
  groups: [],
  workouts: [],
  removed: [],
  unticked: [],
};

/**
 * What the strength start screen shows: whether a session is live, the sessions the
 * athlete has done the same way before and the saved workouts. `now` is epoch seconds.
 */
export function getStrengthStartData(host: DelegateHost, now: number): FfiStrengthStartData {
  if (!host.ready) return EMPTY_START_DATA;
  return host.timed('getStrengthStartData', () => host.engine.strength().getStrengthStartData(now));
}

const EMPTY_BUILD: FfiStrengthBuild = {
  weightSymbol: 'kg',
  name: '',
  exercises: [],
  groups: [],
  labels: [],
};

/**
 * The builder's read of an entry's own strength workout, or an empty build for no id. Nothing is
 * stored.
 */
export function readPlanStrengthBuild(
  host: DelegateHost,
  workoutId: string | null
): FfiStrengthBuild {
  if (!host.ready) return EMPTY_BUILD;
  return host.timed('readPlanStrengthBuild', () =>
    host.engine.strength().readPlanStrengthBuild(workoutId ?? undefined)
  );
}

/**
 * Write the strength workout a plan entry will own and answer its id. The engine refuses an
 * unknown exercise and a workout with no set, and the refusal throws. `nowSeconds` is Unix seconds.
 */
export function writePlanStrengthWorkout(
  host: DelegateHost,
  name: string,
  exercises: FfiLinkDraftExercise[],
  groups: FfiLinkDraftGroup[],
  nowSeconds: number
): string {
  if (!host.ready) throw new Error('Engine not initialised');
  return host.timed('writePlanStrengthWorkout', () =>
    host.engine.strength().writePlanStrengthWorkout(name, exercises, groups, nowSeconds)
  );
}

/** Drop a workout built for an entry that did not take it. One an entry holds is kept. */
export function discardUnusedPlanWorkout(host: DelegateHost, workoutId: string): void {
  if (!host.ready) return;
  host.timed('discardUnusedPlanWorkout', () =>
    host.engine.strength().discardUnusedPlanWorkout(workoutId)
  );
}

/**
 * Save a built workout as a saved lift and answer its id; with `id` it replaces that one. The
 * engine refuses an empty name and an unknown exercise, and the refusal throws. No live session
 * is touched. `nowSeconds` is Unix seconds.
 */
export function saveStrengthWorkoutDraft(
  host: DelegateHost,
  id: string | null,
  name: string,
  exercises: FfiLinkDraftExercise[],
  groups: FfiLinkDraftGroup[],
  nowSeconds: number
): string {
  if (!host.ready) throw new Error('Engine not initialised');
  return host.timed('saveStrengthWorkoutDraft', () =>
    host.engine
      .strength()
      .saveStrengthWorkoutDraft(id ?? undefined, name, exercises, groups, nowSeconds)
  );
}

/**
 * Put a removed workout back in the saved list. Does nothing while the engine is closed; the
 * engine refuses an id that is not a removed workout, and the refusal throws.
 */
export function recoverStrengthWorkout(host: DelegateHost, id: string): void {
  if (!host.ready) return;
  host.timed('recoverStrengthWorkout', () => host.engine.strength().recoverStrengthWorkout(id));
}

/**
 * A saved workout as a JSON workout template to share, or null while the engine is closed. The
 * engine refuses a workout it cannot write, and the refusal throws.
 */
export function strengthWorkoutJson(host: DelegateHost, id: string): StrengthFile | null {
  if (!host.ready) return null;
  return host.timed('strengthWorkoutJson', () => host.engine.strength().strengthWorkoutJson(id));
}

/** A saved workout as a FIT workout file to share, read as `strengthWorkoutJson` is. */
export function strengthWorkoutFit(host: DelegateHost, id: string): StrengthFitFile | null {
  if (!host.ready) return null;
  return host.timed('strengthWorkoutFit', () => host.engine.strength().strengthWorkoutFit(id));
}

/** The strength session being recorded, or null when none is or the engine is closed. */
export function getLiveStrengthSession(host: DelegateHost): FfiLiveStrengthSession | null {
  if (!host.ready) return null;
  return (
    host.timed('getLiveStrengthSession', () => host.engine.strength().getLiveStrengthSession()) ??
    null
  );
}

/**
 * What the focus view and the lock screen show of the live session: the set to do with its
 * weight in the athlete's unit and the stored kilograms one stepper tap up or down lands on, the
 * neighbouring exercises and the rest. Null when no session is live or the engine is closed.
 */
export function getLiveFocusState(host: DelegateHost): FfiFocusState | null {
  if (!host.ready) return null;
  return host.timed('getLiveFocusState', () => host.engine.strength().getLiveFocusState()) ?? null;
}

/** Where a new live session takes its exercises from; the id names the source it needs. */
export type StrengthStart =
  { kind: 'Blank' } | { kind: 'Session' | 'Activity' | 'Workout' | 'Entry'; id: string };

/**
 * Start the live session, prepared with nothing done. Null while the engine is closed.
 * The engine refuses a start while a session is live, and the refusal throws.
 */
export function startLiveStrengthSession(
  host: DelegateHost,
  from: StrengthStart,
  now: number
): FfiLiveStrengthSession | null {
  if (!host.ready) return null;
  return host.timed('startLiveStrengthSession', () =>
    host.engine
      .strength()
      .startLiveStrengthSession(
        FfiStrengthStartKind[from.kind],
        from.kind === 'Blank' ? undefined : from.id,
        now
      )
  );
}

/**
 * Start the live session from the lines of a planned workout: the engine reads each line into
 * an exercise with its sets, a rest or a session note. The session is paired to `pairedEventId`
 * when given, and the finish carries that pairing into the recording. `lineId` is the week plan
 * line it was started from, which the engine keeps with the session. Null while the engine is
 * closed; the engine refuses a start while a session is live, and the refusal throws.
 */
export function startLiveStrengthSessionFromPlan(
  host: DelegateHost,
  lines: FfiPlanStep[],
  pairedEventId: number | undefined,
  lineId: string | undefined,
  now: number
): FfiLiveStrengthSession | null {
  if (!host.ready) return null;
  return host.timed('startLiveStrengthSessionFromPlan', () =>
    host.engine.strength().startLiveStrengthSessionFromPlan(lines, pairedEventId, lineId, now)
  );
}

/** One change to the live session: its kind and the fields that kind reads. */
export type LiveStrengthEdit = Omit<FfiLiveEdit, 'kind'> & {
  kind: keyof typeof FfiLiveEditKind;
};

/**
 * Make one change to the live session and answer it as it now stands. Null while the engine
 * is closed; a change the engine refuses throws and leaves the session as it was.
 */
export function editLiveStrengthSession(
  host: DelegateHost,
  edit: LiveStrengthEdit,
  now: number
): FfiLiveStrengthOutcome | null {
  if (!host.ready) return null;
  return host.timed('editLiveStrengthSession', () =>
    host.engine
      .strength()
      .editLiveStrengthSession({ ...edit, kind: FfiLiveEditKind[edit.kind] }, now)
  );
}

/**
 * Say that the review of the lift `sessionId` is open, or with null that none is. While it is
 * open the engine saves the lift only when the athlete does or a new lift starts.
 */
export function setLiftReviewOpen(host: DelegateHost, sessionId: string | null): void {
  if (!host.ready) return;
  host.timed('setLiftReviewOpen', () =>
    host.engine.strength().setLiftReviewOpen(sessionId ?? undefined)
  );
}

/**
 * Keep the name typed in the review of the live lift `sessionId`, which the lift is saved under
 * when a start or its own time saves it. An empty name forgets it. False when that lift is no
 * longer the live one or the engine is closed.
 */
export function keepLiftDraftName(host: DelegateHost, sessionId: string, name: string): boolean {
  if (!host.ready) return false;
  return host.timed('keepLiftDraftName', () =>
    host.engine.strength().keepLiftDraftName(sessionId, name)
  );
}

/**
 * Keep the plan entry chosen in the review of the live lift `sessionId`, which the lift answers
 * however it is saved. Undefined forgets the choice, so it answers the entry it was started from.
 * False when that lift is no longer the live one or the engine is closed.
 */
export function keepLiftPlanAnswer(
  host: DelegateHost,
  sessionId: string,
  answer: FfiPlanAnswer | undefined
): boolean {
  if (!host.ready) return false;
  return host.timed('keepLiftPlanAnswer', () =>
    host.engine.strength().keepLiftPlanAnswer(sessionId, answer)
  );
}

/** Drop the live session and everything in it. Held in order until the engine opens. */
export function discardLiveStrengthSession(host: DelegateHost): void {
  host.write('discardLiveStrengthSession', () =>
    host.engine.strength().discardLiveStrengthSession()
  );
}

/**
 * Keep one heart rate reading, taken at `now` epoch seconds, on the live session. False when the
 * engine dropped it: no begun session, or not a heart rate.
 */
export function recordLiveHeartRate(host: DelegateHost, bpm: number, now: number): boolean {
  if (!host.ready) return false;
  return host.timed('recordLiveHeartRate', () =>
    host.engine.strength().recordLiveHeartRate(bpm, now)
  );
}

/**
 * A watch joins the live session, or joins it again: the JSON messages to send it, the plan in
 * its parts and then the place. With no session live, the one start list message. Empty while the
 * engine is closed.
 */
export function watchJoin(host: DelegateHost, now: number): string[] {
  if (!host.ready) return [];
  return host.timed('watchJoin', () => host.engine.strength().watchJoin(now));
}

/**
 * The JSON messages the phone owes the watch after a change to the live session, in order. Empty
 * when no watch follows it or the engine is closed.
 */
export function watchOwed(host: DelegateHost, now: number): string[] {
  if (!host.ready) return [];
  return host.timed('watchOwed', () => host.engine.strength().watchOwed(now));
}

/**
 * The JSON message that tells a watch the lift it followed was finished or discarded on the
 * phone: one, handed over once, or none. Empty while the engine is closed.
 */
export function watchOver(host: DelegateHost, now: number): string[] {
  if (!host.ready) return [];
  return host.timed('watchOver', () => host.engine.strength().watchOver(now));
}

/**
 * Apply one JSON message from the watch, as it came, and answer the message to send back with
 * the session after it. Null while the engine is closed, so the watch sends it again.
 */
export function watchMessage(host: DelegateHost, message: string): FfiWatchAnswer | null {
  if (!host.ready) return null;
  return host.timed('watchMessage', () => host.engine.strength().watchMessage(message));
}

/**
 * The watch link's status: its stage, the one action that fits it, when the watch was last heard,
 * whether the lift screen is open and whether the plan on the watch is the live one. `facts` are
 * what only the phone's link knows. Null while the engine is closed.
 */
export function watchStatus(host: DelegateHost, facts: FfiWatchLinkFacts): FfiWatchStatus | null {
  if (!host.ready) return null;
  return host.timed('watchStatus', () => host.engine.strength().watchStatus(facts));
}

/** Whether the last press from the watch can be undone. False while the engine is closed. */
export function watchCanUndo(host: DelegateHost): boolean {
  if (!host.ready) return false;
  return host.timed('watchCanUndo', () => host.engine.strength().watchCanUndo());
}

/** Undo the last watch press and answer the session after it. Null while closed, throws with none. */
export function watchUndo(host: DelegateHost): FfiLiveStrengthOutcome | null {
  if (!host.ready) return null;
  return host.timed('watchUndo', () => host.engine.strength().watchUndo());
}

/** What a strength session or workout file holds, or why it cannot be read. */
export type StrengthDocument =
  | { kind: 'read'; preview: FfiStrengthDocumentPreview }
  | { kind: 'refused'; refusal: StrengthRefusal };

/** Read a strength file's contents. Nothing is stored. */
export function readStrengthDocument(
  host: DelegateHost,
  data: ArrayBuffer,
  fileName: string
): StrengthDocument {
  if (!host.ready) throw new Error('Engine not initialised');
  const answer = host.timed('readStrengthDocument', () =>
    host.engine.strength().readStrengthDocument(data, fileName)
  );
  return answer.tag === FfiStrengthDocumentRead_Tags.Read
    ? { kind: 'read', preview: answer.inner.preview }
    : { kind: 'refused', refusal: strengthRefusal(answer.inner.refusal) };
}

/**
 * Store a strength file's sets as a new saved workout named after the file. No activity is
 * created and nothing is uploaded. `nowSeconds` is Unix seconds.
 */
export function importStrengthWorkout(
  host: DelegateHost,
  data: ArrayBuffer,
  fileName: string,
  nowSeconds: number,
  choices: FfiStrengthNameChoice[]
): { kind: 'saved'; workoutId: string } | { kind: 'refused'; refusal: StrengthRefusal } {
  if (!host.ready) throw new Error('Engine not initialised');
  const answer = host.timed('importStrengthWorkout', () =>
    host.engine.strength().importStrengthWorkout(data, fileName, undefined, choices, nowSeconds)
  );
  return answer.tag === FfiStrengthDocumentImport_Tags.Saved
    ? { kind: 'saved', workoutId: answer.inner.workoutId }
    : { kind: 'refused', refusal: strengthRefusal(answer.inner.refusal) };
}

/** Drop an unticked lift the engine holds. False while the engine is closed or nothing was held. */
export function discardUntickedStrengthLift(host: DelegateHost, id: string): boolean {
  if (!host.ready) return false;
  return host.timed('discardUntickedStrengthLift', () =>
    host.engine.strength().discardUntickedStrengthLift(id)
  );
}
