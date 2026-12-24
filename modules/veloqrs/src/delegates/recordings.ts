/**
 * Recording index delegates.
 *
 * The index is a table, not a JSON blob under a lock: two writers racing is
 * what SQLite answers, and the retry policy lives beside the state it reads.
 * The FIT file stays the caller's to write and delete. A manual entry's values
 * are a row the engine writes with the recording.
 */

import {
  FfiKeptReason,
  FfiRecordingDestination_Tags,
  FfiStrengthFinish_Tags,
  FfiStrengthImport_Tags,
  FfiUploadOutcome,
} from '../generated/veloqrs';
import { strengthRefusal, type StrengthRefusal } from './strengthRefusal';
import type {
  FfiStrengthNameChoice,
  FfiLivePace,
  FfiManualEntry,
  FfiRecordingEntry,
  FfiRecordingFit,
  FfiRecordingStreams,
  FfiRecordingWindowSummary,
  FfiRideUpload,
  FfiUploadResult,
  RecordingWindowLike,
} from '../generated/veloqrs';
import type { DelegateHost } from './host';
import { present } from './optional';

/**
 * One recording, with its epoch milliseconds as numbers.
 *
 * The generated record carries these as numbers now, so nothing is converted
 * here: the fields cross as `f64`, which is exact to 2^53 and holds every
 * epoch millisecond, duration and id this record carries.
 */
export interface RecordingEntry {
  id: string;
  /** `fit` for a recorded ride, `manual` for an entry with no file behind it. */
  kind: string;
  fitPath: string;
  streamsPath?: string;
  activityType: string;
  name: string;
  startTime: number;
  durationSeconds: number;
  distanceMeters: number;
  elevationGain?: number;
  avgHeartrate?: number;
  pairedEventId?: number;
  createdAt: number;
  uploadStatus: string;
  retryCount: number;
  lastAttemptAt?: number;
  lastError?: string;
  engineActivityId?: string;
  /** The athlete this recording was saved under. */
  athleteId?: string;
  /** What the athlete wrote on the review screen. */
  notes?: string;
  /** The effort from 1 to 10, absent when the slider was never moved. */
  rpe?: number;
  /** Every upload of the ride, one per target and account. */
  uploads: FfiRideUpload[];
}

function toEntry(row: FfiRecordingEntry): RecordingEntry {
  return present({
    id: row.id,
    kind: row.kind,
    fitPath: row.fitPath,
    streamsPath: row.streamsPath ?? undefined,
    activityType: row.activityType,
    name: row.name,
    startTime: Number(row.startTime),
    durationSeconds: Number(row.durationSeconds),
    distanceMeters: row.distanceMeters,
    elevationGain: row.elevationGain ?? undefined,
    avgHeartrate: row.avgHeartrate ?? undefined,
    pairedEventId: row.pairedEventId === undefined ? undefined : Number(row.pairedEventId),
    createdAt: Number(row.createdAt),
    uploadStatus: row.uploadStatus,
    retryCount: row.retryCount,
    lastAttemptAt: row.lastAttemptAt === undefined ? undefined : Number(row.lastAttemptAt),
    lastError: row.lastError ?? undefined,
    engineActivityId: row.engineActivityId ?? undefined,
    athleteId: row.athleteId ?? undefined,
    notes: row.notes ?? undefined,
    rpe: row.rpe ?? undefined,
    uploads: row.uploads,
  });
}

function toRow(entry: RecordingEntry): FfiRecordingEntry {
  return present({
    id: entry.id,
    kind: entry.kind,
    fitPath: entry.fitPath,
    streamsPath: entry.streamsPath,
    activityType: entry.activityType,
    name: entry.name,
    startTime: Math.trunc(entry.startTime),
    durationSeconds: Math.trunc(entry.durationSeconds),
    distanceMeters: entry.distanceMeters,
    elevationGain: entry.elevationGain,
    avgHeartrate: entry.avgHeartrate,
    pairedEventId: entry.pairedEventId,
    createdAt: Math.trunc(entry.createdAt),
    uploadStatus: entry.uploadStatus,
    retryCount: entry.retryCount,
    lastAttemptAt: entry.lastAttemptAt === undefined ? undefined : Math.trunc(entry.lastAttemptAt),
    lastError: entry.lastError,
    engineActivityId: entry.engineActivityId,
    athleteId: entry.athleteId,
    notes: entry.notes,
    rpe: entry.rpe,
    uploads: entry.uploads,
  });
}

/** Add a recording. False means a row with that id was already there. */
export function addRecording(host: DelegateHost, entry: RecordingEntry): boolean {
  if (!host.ready) throw new Error('Engine not initialised');
  return host.timed('addRecording', () => host.engine.recordings().addRecording(toRow(entry)));
}

/**
 * Add a manual recording and what the athlete typed for it in one write. The
 * engine keeps the values under the ride after the recording is deleted. False
 * means a row with that id was already there.
 */
export function addManualRecording(
  host: DelegateHost,
  entry: RecordingEntry,
  manual: FfiManualEntry
): boolean {
  if (!host.ready) throw new Error('Engine not initialised');
  return host.timed('addManualRecording', () =>
    host.engine.recordings().addManualRecording(toRow(entry), manual)
  );
}

/** Every recording, newest first. */
export function listRecordings(host: DelegateHost): RecordingEntry[] {
  if (!host.ready) return [];
  return host.timed('listRecordings', () => host.engine.recordings().listRecordings()).map(toEntry);
}

export function getRecording(host: DelegateHost, id: string): RecordingEntry | null {
  if (!host.ready) return null;
  const row = host.timed('getRecording', () => host.engine.recordings().getRecording(id));
  return row ? toEntry(row) : null;
}

/** Recordings intervals.icu does not hold yet, every status but `uploaded`. */
export function unuploadedRecordingCount(host: DelegateHost): number {
  if (!host.ready) return 0;
  return host.timed('unuploadedRecordingCount', () => host.engine.recordings().unuploadedCount());
}

export function attachRecordingEngineActivity(
  host: DelegateHost,
  id: string,
  engineActivityId: string
): void {
  host.write('attachRecordingEngineActivity', () =>
    host.engine.recordings().attachEngineActivity(id, engineActivityId)
  );
}

/**
 * An athlete signed in: stop auto-uploading every ride that is not theirs, an
 * unstamped one included.
 *
 * It goes through `write` and not `timed`, so a sign-in that lands before the
 * engine opens is held and replayed rather than dropped. That is also why it
 * answers nothing: the count is not known until the write actually runs.
 */
export function holdRecordingsOfOtherAthletes(host: DelegateHost, athleteId: string): void {
  host.write('holdRecordingsOfOtherAthletes', () =>
    host.engine.recordings().holdOtherAthletes(athleteId)
  );
}

/** Requeue the permission-blocked rides of the athlete whose scope grew, and nobody else's. */
export function clearRecordingPermissionBlocked(host: DelegateHost, athleteId: string): void {
  host.write('clearRecordingPermissionBlocked', () =>
    host.engine.recordings().clearPermissionBlocked(athleteId)
  );
}

/**
 * Start the engine's upload schedule if it is not running, and wake it. The
 * schedule uploads each pending ride itself once it is due, finding its files
 * under `filesRoot`, the app's documents directory as it is now.
 */
export function wakeUploadSchedule(host: DelegateHost, filesRoot: string): void {
  host.write('wakeUploadSchedule', () => host.engine.recordings().wakeUploadSchedule(filesRoot));
}

/**
 * Upload one recording now, the whole sequence the schedule runs for a due
 * ride. `manual` is the athlete asking: a parked ride is requeued first.
 * `filesRoot` is the app's documents directory as it is now, which the row's
 * file names are relative to.
 *
 * Resolves to the outcome rather than rejecting, and skips `host.timed`
 * because that measures the dispatch, not the request the promise waits on.
 * Before the engine exists nothing was started.
 */
export function uploadRecording(
  host: DelegateHost,
  id: string,
  manual: boolean,
  filesRoot: string
): Promise<FfiUploadResult> {
  if (!host.ready) {
    return Promise.resolve({ outcome: FfiUploadOutcome.NotStarted, heldUpstream: false });
  }
  return host.engine.recordings().uploadRecording(id, manual, filesRoot);
}

/** Why a recording stays on the device instead of going to intervals.icu. */
export type KeptReason = 'sourceCannotUpload' | 'noUploadScope' | 'autoUploadOff';

const KEPT_REASONS: Record<FfiKeptReason, KeptReason> = {
  [FfiKeptReason.SourceCannotUpload]: 'sourceCannotUpload',
  [FfiKeptReason.NoUploadScope]: 'noUploadScope',
  [FfiKeptReason.AutoUploadOff]: 'autoUploadOff',
};

/**
 * Where a recording finished now goes, decided by the engine from the held
 * credential and the stored settings: null when it queues for upload, else the
 * reason it stays on the device. A permission record that is missing or
 * unreadable does not refuse.
 */
export function recordingDestination(host: DelegateHost): KeptReason | null {
  if (!host.ready) throw new Error('Engine not initialised');
  const answer = host.timed('recordingDestination', () =>
    host.engine.recordings().recordingDestination()
  );
  return answer.tag === FfiRecordingDestination_Tags.Kept
    ? KEPT_REASONS[answer.inner.reason]
    : null;
}

/** How finishing the live strength session ended. */
export type StrengthFinishResult = { kind: 'finished'; entry: RecordingEntry } | { kind: 'noSets' };

/**
 * Finish the live strength session as the recording `recordingId`. The engine
 * writes the FIT of the done sets in the athlete's own weight unit under
 * `filesRoot`, finishes the session under the recording's key and adds the
 * row, which the upload then sends and relinks. A session with no done set
 * answers `noSets` and stays live. `nowSeconds` is Unix seconds, `rpe` the
 * effort from 1 to 10. With `saveAsWorkout` a copy of the session is saved as a
 * workout called `name` in the same transaction.
 */
export function finishStrengthRecording(
  host: DelegateHost,
  input: {
    recordingId: string;
    name: string;
    athleteId: string | undefined;
    nowSeconds: number;
    rpe: number | undefined;
    /** The row waits on the device instead of joining the upload queue. */
    keepOnDevice: boolean;
    filesRoot: string;
    /** Keep the finished session as a saved workout called `name` as well. */
    saveAsWorkout: boolean;
  }
): StrengthFinishResult {
  if (!host.ready) throw new Error('Engine not initialised');
  const answer = host.timed('finishStrengthRecording', () =>
    host.engine
      .recordings()
      .finishStrengthRecording(
        input.recordingId,
        input.name,
        input.athleteId,
        input.nowSeconds,
        input.rpe,
        input.keepOnDevice,
        input.filesRoot,
        input.saveAsWorkout
      )
  );
  return answer.tag === FfiStrengthFinish_Tags.Finished
    ? { kind: 'finished', entry: toEntry(answer.inner.entry) }
    : { kind: 'noSets' };
}

/** How importing a strength session file ended. Only `imported` stores anything. */
export type StrengthImportResult =
  | { kind: 'imported'; entry: RecordingEntry }
  | { kind: 'noSets' | 'missingStart' | 'missingLength' | 'futureStart' }
  | { kind: 'refused'; refusal: StrengthRefusal }
  /** The library already holds the session, as this activity. */
  | { kind: 'alreadyHeld'; activityId: string };

/**
 * Import a strength file as finished training. The engine stores the session, its FIT under
 * `filesRoot`, the recording row and the activity row in one transaction. `start` is Unix
 * seconds and `lengthSecs` the duration, each needed only where the file has none.
 */
export function importStrengthRecording(
  host: DelegateHost,
  input: {
    data: ArrayBuffer;
    fileName: string;
    athleteId: string | undefined;
    nowSeconds: number;
    start: number | undefined;
    lengthSecs: number | undefined;
    /** The exercise for each name the read answered as unmatched. */
    choices: FfiStrengthNameChoice[];
    /** The row waits on the device instead of joining the upload queue. */
    keepOnDevice: boolean;
    filesRoot: string;
  }
): StrengthImportResult {
  if (!host.ready) throw new Error('Engine not initialised');
  const answer = host.timed('importStrengthRecording', () =>
    host.engine
      .recordings()
      .importStrengthRecording(
        input.data,
        input.fileName,
        undefined,
        input.choices,
        input.athleteId,
        input.nowSeconds,
        input.start,
        input.lengthSecs,
        input.keepOnDevice,
        input.filesRoot
      )
  );
  switch (answer.tag) {
    case FfiStrengthImport_Tags.Imported:
      return { kind: 'imported', entry: toEntry(answer.inner.entry) };
    case FfiStrengthImport_Tags.Refused:
      return { kind: 'refused', refusal: strengthRefusal(answer.inner.refusal) };
    case FfiStrengthImport_Tags.AlreadyHeld:
      return { kind: 'alreadyHeld', activityId: answer.inner.activityId };
    case FfiStrengthImport_Tags.NoSets:
      return { kind: 'noSets' };
    case FfiStrengthImport_Tags.MissingStart:
      return { kind: 'missingStart' };
    case FfiStrengthImport_Tags.MissingLength:
      return { kind: 'missingLength' };
    default:
      return { kind: 'futureStart' };
  }
}

/**
 * The FIT file of a recorded activity, written by the engine from the streams
 * and laps the recording store holds. Nothing is stored: the caller writes the
 * bytes under the recording's file name. The call blocks for the whole write,
 * so it belongs on the save tap, where a transition is already running.
 */
export function writeRecordingFit(host: DelegateHost, recording: FfiRecordingFit): ArrayBuffer {
  if (!host.ready) throw new Error('Engine not initialised');
  return host.timed('writeRecordingFit', () =>
    host.engine.recordings().writeRecordingFit(recording)
  );
}

/**
 * A handle on one recording's streams, for its figures over any window of its
 * samples. Built once per recording, then `recordingWindowSummary` reads each
 * window with a call that carries only its two ends.
 */
export type RecordingWindow = RecordingWindowLike;

/**
 * The handle for a recording's streams, or undefined while the engine is not
 * open. Building it copies the streams across once, so it belongs on the mount
 * of the screen that reads windows of them.
 */
export function recordingWindow(
  host: DelegateHost,
  streams: FfiRecordingStreams
): RecordingWindow | undefined {
  if (!host.ready) return undefined;
  return host.timed(
    'recordingWindow',
    () => host.engine.recordings().recordingWindow(streams),
    'mount'
  );
}

/**
 * The elevation gain and the mean heart rate, power and cadence over the
 * samples `start..=end`, by the rules the FIT writer summarises laps with.
 * Read once a frame while a trim handle moves.
 */
export function recordingWindowSummary(
  host: DelegateHost,
  window: RecordingWindow,
  start: number,
  end: number
): FfiRecordingWindowSummary {
  return host.timed('recordingWindowSummary', () => window.summary(start, end), 'gesture');
}

/**
 * The pace a live recording shows for a speed in metres per second, and the
 * seconds behind it. Pure arithmetic in the engine, read once a second for
 * each figure on screen, so it belongs inside a mount or tap budget. Before the
 * engine opens it answers the no-pace text.
 */
export function livePace(
  host: DelegateHost,
  metersPerSecond: number,
  activityType: string | undefined,
  isMetric: boolean
): FfiLivePace {
  if (!host.ready) return { text: '--:--' };
  return host.timed(
    'livePace',
    () => host.engine.recordings().livePace(metersPerSecond, activityType, isMetric),
    'tap'
  );
}

/** Remove a recording, answering the row so its files can be deleted too. */
export function deleteRecording(host: DelegateHost, id: string): RecordingEntry | null {
  if (!host.ready) return null;
  const row = host.timed('deleteRecording', () => host.engine.recordings().deleteRecording(id));
  return row ? toEntry(row) : null;
}
