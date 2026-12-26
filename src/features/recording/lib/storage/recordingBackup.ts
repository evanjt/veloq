import { recordingOwnerId } from '@/features/recording/lib/recordingOwner';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FileSystem from 'expo-file-system/legacy';

import { debug } from '@/shared/debug/debug';
import { isActivityType } from '@/types';
import { readPlanAnswer } from '../planAnswer';
import type { ReviewDraft, RecordingBackup } from '../../types';
import { replaceFile } from '@/shared/native/replaceFile';
import { safeJsonParse } from '@/shared/validation/validation';
import { ensureExcludedFolder } from '@/shared/storage/athleteDataFolders';
import { DOCUMENTS_ROOT, documentFile } from './recordingFiles';

const log = debug.create('RecordingBackup');

/** The draft lives in a folder kept out of the device backup; a file replaced in place loses its own mark. */
const DRAFT_FOLDER = 'recording-drafts/';
const BACKUP_PATH = documentFile(`${DRAFT_FOLDER}recording_backup.json`);
/** Version 4 names the ride by a session id; earlier versions are named by their start time. */
const BACKUP_VERSION = 4;
/** Holds the library id the ownerless backup is being moved to, not an athlete. */
const OWNERLESS_PENDING_KEY = 'ownerless_recording_backup_pending_library';
const OWNERLESS_SETTLED_KEY = 'ownerless_recording_backup_settled';
const ATHLETE_KEYED_SETTLED_KEY = 'athlete_recording_backups_settled';
export const OWNERLESS_RECORDINGS_SETTLED_KEY = 'ownerless_recordings_settled';
const ATHLETE_KEYED_FILE = /^recording_backup_(.+)\.json$/;
const SET_ASIDE_SUFFIX = /\.interrupted(\.\d+)?$/;
const pendingWrites = new Map<string, Promise<void>>();

function queueBackupOperation<T>(path: string, operation: () => Promise<T>): Promise<T> {
  const previous = pendingWrites.get(path) ?? Promise.resolve();
  const result = previous.then(operation);
  const pending = result.then(
    () => undefined,
    () => undefined
  );
  pendingWrites.set(path, pending);
  void pending.then(() => {
    if (pendingWrites.get(path) === pending) pendingWrites.delete(path);
  });
  return result;
}

function backupPath(athleteId: string | null | undefined): string {
  return athleteId
    ? documentFile(`${DRAFT_FOLDER}recording_backup_${encodeURIComponent(athleteId)}.json`)
    : BACKUP_PATH;
}

/** Where an earlier build wrote the draft: loose in Documents, which the device backup carries. */
function legacyDraftPath(path: string): string {
  return documentFile(path.slice(path.lastIndexOf('/') + 1));
}

/** Make the draft folder and mark it, and bring a draft an earlier build left loose into it. */
async function prepareDraftFolder(path: string): Promise<void> {
  await ensureExcludedFolder(DRAFT_FOLDER);
  const legacy = legacyDraftPath(path);
  if (!(await FileSystem.getInfoAsync(legacy)).exists) return;
  if (!(await FileSystem.getInfoAsync(path)).exists) {
    await FileSystem.moveAsync({ from: legacy, to: path });
  } else {
    await FileSystem.deleteAsync(legacy, { idempotent: true });
  }
}

/**
 * Stored altitude back to one sample per fix, NaN where the fix had none. JSON
 * writes NaN as null, and a file from an older or interrupted writer may carry
 * no altitude at all, which is missing data rather than a reason to drop the
 * ride.
 */
export function decodeStoredAltitude(altitude: unknown, samples: number): number[] {
  if (!Array.isArray(altitude)) return Array.from({ length: samples }, () => NaN);
  return altitude.map((alt) => (typeof alt === 'number' ? alt : NaN));
}

/**
 * Stored speed back to one sample per fix, NaN where the sensor gave none. JSON
 * writes NaN as null, and a null left in the stream is written to the FIT as a
 * real 0 m/s, so a missing reading must come back as NaN.
 */
export function decodeStoredSpeed(speed: unknown, samples: number): number[] {
  if (!Array.isArray(speed)) return Array.from({ length: samples }, () => NaN);
  return speed.map((v) => (typeof v === 'number' ? v : NaN));
}

/**
 * Stored power back to one sample per fix. From version 3 a missing reading is
 * null and 0 is a 0 W reading. Earlier files recorded both as 0, so there a 0
 * is no reading. A file with no power stream reads as all missing.
 */
export function decodeStoredPower(
  power: unknown,
  samples: number,
  zeroIsReading: boolean
): (number | null)[] {
  if (!Array.isArray(power)) return Array.from({ length: samples }, () => null);
  return power.map((w) =>
    typeof w === 'number' && Number.isFinite(w) && (zeroIsReading ? w >= 0 : w > 0) ? w : null
  );
}

/** The fields every version of the backup carries. */
function hasCommonFields(obj: Record<string, unknown>): boolean {
  if (typeof obj.activityType !== 'string') return false;
  if (typeof obj.mode !== 'string') return false;
  if (typeof obj.startTime !== 'number' || !Number.isFinite(obj.startTime)) return false;
  if (typeof obj.pausedDuration !== 'number') return false;
  if (typeof obj.savedAt !== 'number') return false;
  if (typeof obj.streams !== 'object' || obj.streams === null) return false;
  const streams = obj.streams as Record<string, unknown>;
  if (!Array.isArray(streams.time) || !Array.isArray(streams.latlng)) return false;
  if (!Array.isArray(obj.laps)) return false;
  return true;
}

function isCurrentBackup(obj: Record<string, unknown>): boolean {
  if (!hasCommonFields(obj)) return false;
  if (obj.athleteId !== undefined && typeof obj.athleteId !== 'string') return false;
  if (obj.status !== 'recording' && obj.status !== 'paused' && obj.status !== 'stopped')
    return false;
  if (obj.stopTime !== null && typeof obj.stopTime !== 'number') return false;
  if (obj.pauseIntervals !== undefined && !Array.isArray(obj.pauseIntervals)) return false;
  return true;
}

/**
 * Version 1 laps carry moving seconds and no stream indices. The indices are
 * the samples up to the lap's end, which is how version 1 itself sliced them.
 */
function upgradeVersionOneLaps(laps: unknown[], time: number[]): RecordingBackup['laps'] {
  let next = 0;
  return laps.map((raw) => {
    const lap = raw as Omit<
      RecordingBackup['laps'][number],
      'startIndex' | 'endIndex' | 'movingEndTime'
    >;
    const startIndex = next;
    while (next < time.length && (time[next] ?? Infinity) <= lap.endTime) next++;
    return { ...lap, startIndex, endIndex: next - 1, movingEndTime: lap.endTime };
  });
}

/**
 * The one reader of the backup format. Version 1 had no status, stop time,
 * pauses or owner and was only ever resumed paused, so it reads as a paused
 * ride with no owner. Null for anything no build wrote.
 */
function parseBackup(value: unknown): RecordingBackup | null {
  if (typeof value !== 'object' || value === null) return null;
  const obj = value as Record<string, unknown>;
  let backup: RecordingBackup;
  const knownVersion = obj.version === BACKUP_VERSION || obj.version === 3 || obj.version === 2;
  if (knownVersion && isCurrentBackup(obj)) {
    backup = { ...(obj as unknown as RecordingBackup) };
  } else if (obj.version === 1 && hasCommonFields(obj)) {
    const v1 = obj as unknown as RecordingBackup;
    backup = {
      activityType: v1.activityType,
      mode: v1.mode,
      status: 'paused',
      sessionId: v1.startTime,
      startTime: v1.startTime,
      stopTime: null,
      pausedDuration: v1.pausedDuration,
      pauseIntervals: [],
      streams: v1.streams,
      laps: upgradeVersionOneLaps(v1.laps, v1.streams.time),
      pairedEventId: typeof v1.pairedEventId === 'number' ? v1.pairedEventId : null,
      savedAt: v1.savedAt,
    };
  } else {
    return null;
  }
  backup.sessionId = storedSessionId(obj, backup.startTime);
  backup.streams = {
    ...backup.streams,
    altitude: decodeStoredAltitude(backup.streams.altitude, backup.streams.time.length),
    speed: decodeStoredSpeed(backup.streams.speed, backup.streams.time.length),
    power: decodeStoredPower(
      backup.streams.power,
      backup.streams.time.length,
      obj.version === BACKUP_VERSION || obj.version === 3
    ),
  };
  const routeChoice = parseRouteChoice(obj.routeChoice);
  if (routeChoice) backup.routeChoice = routeChoice;
  else delete backup.routeChoice;
  const review = backup.status === 'stopped' ? parseReviewDraft(obj.review) : null;
  if (review) backup.review = review;
  else delete backup.review;
  return backup;
}

/**
 * The ride a stored backup names. A file written before the id carries none and is named by its
 * start time, which is the id the ride keeps from the restore on.
 */
function storedSessionId(obj: Record<string, unknown>, startTime: number): number {
  return typeof obj.sessionId === 'number' && Number.isFinite(obj.sessionId)
    ? obj.sessionId
    : startTime;
}

function parseRouteChoice(value: unknown): RecordingBackup['routeChoice'] | null {
  if (typeof value !== 'object' || value === null) return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.activityType !== 'string') return null;
  if (raw.routeId !== null && typeof raw.routeId !== 'string') return null;
  return { activityType: raw.activityType, routeId: raw.routeId };
}

function isIndex(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

/**
 * The review edits a backup carries, field by field: a field of the wrong
 * shape is dropped and the rest kept, because the ride matters more than any
 * one edit. The trim survives only as a pair.
 */
function parseReviewDraft(value: unknown): ReviewDraft | null {
  if (typeof value !== 'object' || value === null) return null;
  const raw = value as Record<string, unknown>;
  const draft: ReviewDraft = {};
  if (typeof raw.name === 'string') draft.name = raw.name;
  if (typeof raw.notes === 'string') draft.notes = raw.notes;
  if (typeof raw.reviewedType === 'string' && isActivityType(raw.reviewedType)) {
    draft.reviewedType = raw.reviewedType;
  }
  const planAnswer = readPlanAnswer(raw.planAnswer);
  if (planAnswer) draft.planAnswer = planAnswer;
  if (isIndex(raw.trimStart) && isIndex(raw.trimEnd) && raw.trimStart < raw.trimEnd) {
    draft.trimStart = raw.trimStart;
    draft.trimEnd = raw.trimEnd;
  }
  return Object.keys(draft).length > 0 ? draft : null;
}

/**
 * Build a backup from a live recording-store snapshot. Returns null when the
 * session has no restorable state (idle, or missing type/mode/startTime).
 * An in-progress pause is folded into pausedDuration so restore only needs to
 * credit the savedAt→restore gap.
 */
export function buildRecordingBackup(state: {
  status: string;
  athleteId?: string | null;
  activityType: string | null;
  mode: string | null;
  /** The ride's id; a snapshot without one is named by its start time. */
  sessionId?: number | null;
  startTime: number | null;
  fixClock?: { offset: number };
  stopTime: number | null;
  pausedDuration: number;
  pauseIntervals?: RecordingBackup['pauseIntervals'];
  streams: RecordingBackup['streams'];
  laps: RecordingBackup['laps'];
  pairedEventId: number | null;
  lineId?: string | null;
  workout?: RecordingBackup['workout'] | null;
  review?: ReviewDraft | null;
  /** The route choice, which lives beside the recording store rather than in it. */
  routeChoice?: RecordingBackup['routeChoice'] | null;
  _pauseStart: number | null;
  /** The pause reason, which lives beside the recording store rather than in it. */
  autoPaused?: boolean;
}): RecordingBackup | null {
  const { status, activityType, mode, startTime } = state;
  if (status !== 'recording' && status !== 'paused' && status !== 'stopped') return null;
  if (!activityType || !mode || !startTime) return null;

  const now = Date.now();
  const pauseStart = status === 'paused' ? state._pauseStart : null;
  const ongoingPause = pauseStart ? now - pauseStart : 0;

  return {
    ...(state.athleteId ? { athleteId: state.athleteId } : {}),
    activityType: activityType as RecordingBackup['activityType'],
    mode: mode as RecordingBackup['mode'],
    status,
    sessionId: state.sessionId ?? startTime,
    startTime,
    ...(state.fixClock && state.fixClock.offset !== 0
      ? { fixClockOffset: state.fixClock.offset }
      : {}),
    stopTime: state.stopTime,
    pausedDuration: state.pausedDuration + ongoingPause,
    pauseIntervals: pauseStart
      ? [
          ...(state.pauseIntervals ?? []),
          { start: (pauseStart - startTime) / 1000, end: (now - startTime) / 1000 },
        ]
      : (state.pauseIntervals ?? []),
    ...(status === 'paused' && state.autoPaused ? { autoPaused: true } : {}),
    streams: state.streams,
    laps: state.laps,
    pairedEventId: state.pairedEventId,
    ...(state.lineId ? { lineId: state.lineId } : {}),
    ...(state.workout ? { workout: state.workout } : {}),
    ...(state.routeChoice ? { routeChoice: state.routeChoice } : {}),
    ...(status === 'stopped' && state.review ? { review: state.review } : {}),
    savedAt: now,
  };
}

/** How many earlier unresolved rides are kept beside the one at the main path. */
const MAX_SET_ASIDE = 8;

/** Slot 0 is the oldest set-aside ride, and a higher slot is a newer one. */
function preservedPath(path: string, slot: number): string {
  return path.replace(/\.json$/, slot === 0 ? '.interrupted.json' : `.interrupted.${slot}.json`);
}

/**
 * Moves the file at `path` aside when it holds a readable ride other than
 * `incoming`, so the first write of a new ride does not replace the only copy
 * of an unresolved one. Rides are told apart by session id, since the start
 * time follows the phone clock being set. Every ride already set aside stays, in the next free
 * slot, up to a bound. Only with every slot taken is the file at `path`
 * replaced as before.
 */
async function preserveOtherRide(path: string, incoming: RecordingBackup): Promise<void> {
  if (!(await FileSystem.getInfoAsync(path)).exists) return;
  const onDisk = parseBackup(
    safeJsonParse<unknown>(await FileSystem.readAsStringAsync(path), null)
  );
  if (!onDisk || onDisk.sessionId === incoming.sessionId) return;
  for (let slot = 0; slot < MAX_SET_ASIDE; slot++) {
    const aside = preservedPath(path, slot);
    if ((await FileSystem.getInfoAsync(aside)).exists) continue;
    await replaceFile(path, aside);
    log.log('Set aside the unresolved recording backup of an earlier ride');
    return;
  }
  log.warn('Every set-aside slot is taken, replacing the unresolved recording backup');
}

/**
 * Puts the oldest ride set aside back at `path` once nothing else holds the
 * path, and closes the gap it leaves so the slots stay in order.
 */
async function restorePreserved(path: string): Promise<void> {
  if ((await FileSystem.getInfoAsync(path)).exists) return;
  if (!(await FileSystem.getInfoAsync(preservedPath(path, 0))).exists) return;
  await replaceFile(preservedPath(path, 0), path);
  for (let slot = 1; slot < MAX_SET_ASIDE; slot++) {
    const aside = preservedPath(path, slot);
    if (!(await FileSystem.getInfoAsync(aside)).exists) return;
    await replaceFile(aside, preservedPath(path, slot - 1));
  }
}

export async function saveRecordingBackup(backup: RecordingBackup): Promise<boolean> {
  const path = backupPath(backup.athleteId);
  return queueBackupOperation(path, async () => {
    try {
      await prepareDraftFolder(path);
      await FileSystem.writeAsStringAsync(
        `${path}.tmp`,
        JSON.stringify({ ...backup, version: BACKUP_VERSION })
      );
      await preserveOtherRide(path, backup);
      await replaceFile(`${path}.tmp`, path);
      log.log('Saved recording backup');
      return true;
    } catch (error) {
      log.error('Failed to save recording backup:', error);
      return false;
    }
  });
}

async function clearTemporaryBackup(path: string): Promise<void> {
  try {
    await FileSystem.deleteAsync(`${path}.tmp`, { idempotent: true });
  } catch {
    log.warn('Failed to remove temporary recording backup');
  }
}

export async function loadRecordingBackup(
  athleteId = recordingOwnerId()
): Promise<RecordingBackup | null> {
  const path = backupPath(athleteId);
  return queueBackupOperation(path, async () => {
    await clearTemporaryBackup(path);
    try {
      await prepareDraftFolder(path);
      await restorePreserved(path);
      const info = await FileSystem.getInfoAsync(path);
      if (!info.exists) return null;

      const data = await FileSystem.readAsStringAsync(path);
      const parsed = parseBackup(JSON.parse(data));
      if (!parsed) {
        log.warn('Invalid or incompatible recording backup, ignoring it');
        return null;
      }
      return parsed;
    } catch {
      log.warn('Failed to load recording backup');
      return null;
    }
  });
}

export async function clearRecordingBackup(
  athleteId = recordingOwnerId(),
  expected?: Pick<RecordingBackup, 'athleteId' | 'sessionId'> &
    Partial<Pick<RecordingBackup, 'savedAt'>>
): Promise<void> {
  const path = backupPath(athleteId);
  await queueBackupOperation(path, async () => {
    await clearTemporaryBackup(path);
    try {
      const info = await FileSystem.getInfoAsync(path);
      if (!info.exists) return;
      if (expected) {
        const current = parseBackup(
          safeJsonParse<unknown>(await FileSystem.readAsStringAsync(path), null)
        );
        if (
          !current ||
          current.athleteId !== expected.athleteId ||
          current.sessionId !== expected.sessionId ||
          (expected.savedAt !== undefined && current.savedAt !== expected.savedAt)
        )
          return;
      }
      await FileSystem.deleteAsync(path, { idempotent: true });
      await restorePreserved(path);
      log.log('Cleared recording backup');
    } catch {
      // Best effort cleanup
    }
  });
}

/**
 * Moves the crash backups an older build left beside the library this device
 * holds to that library's own key, before a sign-in can wipe or rename
 * anything. `libraryId` names the library, and null while it cannot be named
 * leaves everything where it is. Two kinds are adopted:
 *
 * - A backup a release before the library id keyed by the athlete. Files are
 *   found by name on disk, not from the athlete id, because a credential that
 *   has expired has already let that id go. Only the files naming the
 *   library's own intervals.icu account are adopted, and with no account
 *   recorded only when every file names one athlete. The rest stay on disk,
 *   not offered. Runs on every launch until it settles, whatever the
 *   ownerless adoption has done.
 * - A backup with no owner, from a build before the athlete stamp. The ride
 *   belongs to the library it was written beside. It settles once: a library
 *   named later is not the one the ride was recorded beside.
 *
 * A failed lookup, read or copy is not a settlement, and the next launch
 * retries. Nothing is deleted until its copy reads back.
 */
export async function adoptOwnerlessRecordingBackup(
  libraryId: () => Promise<string | null>,
  libraryAccount: () => string | null = () => null
): Promise<void> {
  await adoptAthleteKeyedBackups(libraryId, libraryAccount);
  await adoptOwnerlessBackup(libraryId);
}

function isAthleteKeyedBackup(name: string): boolean {
  const match = ATHLETE_KEYED_FILE.exec(name);
  return match !== null && !SET_ASIDE_SUFFIX.test(match[1] ?? '');
}

function athleteOfFile(name: string): string {
  const raw = ATHLETE_KEYED_FILE.exec(name)?.[1] ?? name;
  try {
    return decodeURIComponent(raw);
  } catch {
    // empty-on-error: a name that does not decode is its own athlete as written.
    return raw;
  }
}

async function adoptAthleteKeyedBackups(
  libraryId: () => Promise<string | null>,
  libraryAccount: () => string | null
): Promise<void> {
  try {
    if (await AsyncStorage.getItem(ATHLETE_KEYED_SETTLED_KEY)) return;
  } catch {
    return;
  }
  try {
    const names = await FileSystem.readDirectoryAsync(DOCUMENTS_ROOT);
    const athleteFiles = names.filter(isAthleteKeyedBackup);
    if (athleteFiles.length === 0) return;
    const owner = await libraryId();
    if (!owner) return;
    const target = backupPath(owner);
    await prepareDraftFolder(target);
    const ownLoose = legacyDraftPath(target);
    const candidates = athleteFiles.filter((name) => {
      const file = documentFile(name);
      return file !== target && file !== ownLoose;
    });
    const account = libraryAccount();
    const sole = new Set(candidates.map(athleteOfFile)).size === 1;
    for (const name of candidates) {
      if (account ? athleteOfFile(name) !== account : !sole) continue;
      await moveAthleteKeyedBackup(documentFile(name), owner);
    }
    await AsyncStorage.setItem(ATHLETE_KEYED_SETTLED_KEY, '1');
  } catch (error) {
    log.warn('Recording backups of an earlier release left where they were, retrying:', error);
  }
}

/**
 * Moves one athlete-keyed backup and its set-aside rides to the library's key.
 * The set-aside rides go first in slot order and the main ride last, so the
 * newest one takes the main path when the library holds none.
 */
async function moveAthleteKeyedBackup(source: string, libraryId: string): Promise<void> {
  const target = backupPath(libraryId);
  await queueBackupOperation(target, () =>
    queueBackupOperation(source, async () => {
      const rides: { path: string; main: boolean }[] = [];
      for (let slot = 0; slot < MAX_SET_ASIDE; slot++) {
        const aside = preservedPath(source, slot);
        if ((await FileSystem.getInfoAsync(aside)).exists) rides.push({ path: aside, main: false });
      }
      if ((await FileSystem.getInfoAsync(source)).exists) {
        rides.push({ path: source, main: true });
      }
      for (const ride of rides) {
        await moveAthleteKeyedRide(ride.path, ride.main, target, libraryId);
      }
    })
  );
}

async function readRideAt(path: string): Promise<RecordingBackup | null> {
  if (!(await FileSystem.getInfoAsync(path)).exists) return null;
  return parseBackup(safeJsonParse<unknown>(await FileSystem.readAsStringAsync(path), null));
}

async function moveAthleteKeyedRide(
  from: string,
  main: boolean,
  target: string,
  libraryId: string
): Promise<void> {
  const ride = await readRideAt(from);
  if (!ride) {
    log.warn('An unreadable recording backup of an earlier release is left where it is');
    return;
  }
  const held = [
    target,
    ...Array.from({ length: MAX_SET_ASIDE }, (_, slot) => preservedPath(target, slot)),
  ];
  for (const path of held) {
    if ((await readRideAt(path))?.sessionId === ride.sessionId) {
      await FileSystem.deleteAsync(from, { idempotent: true });
      return;
    }
  }
  const dest = await freeLibrarySlot(target, main);
  if (!dest) {
    log.warn('Every set-aside slot of the library is taken, keeping a ride of an earlier release');
    return;
  }
  const owned = { ...ride, athleteId: libraryId };
  await FileSystem.writeAsStringAsync(
    `${dest}.tmp`,
    JSON.stringify({ ...owned, version: BACKUP_VERSION })
  );
  await replaceFile(`${dest}.tmp`, dest);
  const copy = await readRideAt(dest);
  if (copy?.athleteId !== libraryId || copy.startTime !== ride.startTime) {
    throw new Error('Athlete-keyed recording backup copy did not read back');
  }
  await FileSystem.deleteAsync(from, { idempotent: true });
  log.log('Moved a recording backup of an earlier release to its library');
}

async function freeLibrarySlot(target: string, main: boolean): Promise<string | null> {
  if (main && !(await FileSystem.getInfoAsync(target)).exists) return target;
  for (let slot = 0; slot < MAX_SET_ASIDE; slot++) {
    const aside = preservedPath(target, slot);
    if (!(await FileSystem.getInfoAsync(aside)).exists) return aside;
  }
  return null;
}

async function adoptOwnerlessBackup(libraryId: () => Promise<string | null>): Promise<void> {
  try {
    if (await AsyncStorage.getItem(OWNERLESS_SETTLED_KEY)) return;
  } catch {
    return;
  }
  try {
    await prepareDraftFolder(BACKUP_PATH);
    if ((await FileSystem.getInfoAsync(BACKUP_PATH)).exists) {
      const pending = await AsyncStorage.getItem(OWNERLESS_PENDING_KEY);
      const owner = pending ?? (await libraryId());
      if (owner) {
        if (!pending) await AsyncStorage.setItem(OWNERLESS_PENDING_KEY, owner);
        await moveOwnerlessBackup(owner);
      }
    }
  } catch (error) {
    log.warn('Ownerless recording backup left where it was, retrying next launch:', error);
    return;
  }
  try {
    await AsyncStorage.setItem(OWNERLESS_SETTLED_KEY, '1');
    await AsyncStorage.removeItem(OWNERLESS_PENDING_KEY);
  } catch {
    // Unsettled, the next launch retries for the library recorded as pending
  }
}

/**
 * Ends every one-time adoption of an older build's ownerless data without
 * moving, stamping or deleting any of it. Called before anything names the
 * library for an athlete it was not already named for, so what an earlier
 * athlete left behind stays on disk under no account rather than passing to
 * the athlete the library is named for next.
 *
 * It rejects when any marker could not be written, after trying all of them: an
 * unwritten marker leaves the next launch free to adopt for whichever library
 * is open then, so the caller must not wipe or rename the library on that.
 */
export async function settleOwnerlessAdoptions(): Promise<void> {
  let failure: unknown;
  for (const key of [
    OWNERLESS_SETTLED_KEY,
    OWNERLESS_RECORDINGS_SETTLED_KEY,
    ATHLETE_KEYED_SETTLED_KEY,
  ]) {
    try {
      await AsyncStorage.setItem(key, '1');
    } catch (error) {
      failure ??= error;
    }
  }
  if (failure !== undefined) throw failure;
}

async function moveOwnerlessBackup(athleteId: string): Promise<void> {
  const target = backupPath(athleteId);
  await queueBackupOperation(target, () =>
    queueBackupOperation(BACKUP_PATH, async () => {
      if (!(await FileSystem.getInfoAsync(BACKUP_PATH)).exists) return;
      const ownerless = parseBackup(
        safeJsonParse<unknown>(await FileSystem.readAsStringAsync(BACKUP_PATH), null)
      );
      if (!ownerless || ownerless.athleteId !== undefined) return;
      if ((await FileSystem.getInfoAsync(target)).exists) {
        const current = parseBackup(
          safeJsonParse<unknown>(await FileSystem.readAsStringAsync(target), null)
        );
        // An unreadable file is a copy that was cut short, not a backup in the way.
        if (current) {
          // The same ride means a kill came between the copy and the delete.
          if (current.athleteId === athleteId && current.sessionId === ownerless.sessionId) {
            await FileSystem.deleteAsync(BACKUP_PATH, { idempotent: true });
          }
          return;
        }
      }
      await FileSystem.writeAsStringAsync(
        `${target}.tmp`,
        JSON.stringify({ ...ownerless, athleteId, version: BACKUP_VERSION })
      );
      await replaceFile(`${target}.tmp`, target);
      const copy = safeJsonParse<Partial<RecordingBackup>>(
        await FileSystem.readAsStringAsync(target),
        {}
      );
      if (copy.athleteId !== athleteId || copy.startTime !== ownerless.startTime) {
        throw new Error('Ownerless recording backup copy did not read back');
      }
      await FileSystem.deleteAsync(BACKUP_PATH, { idempotent: true });
      log.log('Moved an ownerless recording backup to its athlete');
    })
  );
}
