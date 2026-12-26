/** Record ZIP backup and conversion of earlier backup formats. */

import { reconcilePushRegistrationAfterRestore } from '@/features/settings/lib/notifications/reconcilePushRegistration';
import { NotRecordError, RestoreRefusedError, type RestoreRefusal } from './restoreRefusal';
import type { RestoreReport } from './restoreNotice';
import * as FileSystem from 'expo-file-system/legacy';
import {
  sync,
  settings,
  type FfiArchiveImport,
  type FfiRecordAccount,
  type FfiSourceKind,
} from 'veloqrs';
import { getEngine, getNativeModule, isEngineReady } from '@/shared/native/engine';
import { exportFileUri, restoreCopyUri } from '@/shared/storage/cacheFiles';
import { shareExistingFile, type ShareAnchor } from '@/shared/native/shareFile';
import { inBackupSlot } from '@/features/settings/lib/backup/backupSlot';
import { withAwakeDeadline } from '@/shared/async/awakeDeadline';
import { sweepBackupFiles } from './backupCache';
import { requestRidePackStop } from '@/features/settings/lib/autobackup/ridePacks';
import { requestBackupRunStop } from '@/features/settings/lib/autobackup/autoBackup';
import {
  readBackupSeal,
  RecoveryKeyNotSavedError,
  SEAL_WITHHELD,
} from '@/features/settings/lib/backup/backupSeal';
import { toHex } from '@/shared/format/hex';
import { openSealedRecord, platformKey } from '@/features/settings/lib/platformKey';
import { backupKey, type AdoptOutcome } from '@/features/settings/lib/backup/backupKey';
import type { UnreadableOriginal } from '@/features/settings/lib/unreadableOriginals';
import { libraryExportFileName } from '@/features/settings/lib/autobackup/backends/backupName';
import { thisWriter } from './backupEntryLabel';
import { initialiseSportPreference } from '@/features/fitness';
import { initialiseDashboardPreferences } from '../../stores/summaryCardPreferences';
import { initialiseInsightsStore } from '@/features/insights';
import {
  initialiseHeatmapPreference,
  initialiseTileCacheSettings,
  reloadCameraOverrides,
  reloadMapCameraState,
} from '@/features/maps';
import {
  initialiseRecordingPreferences,
  initialiseUploadPermission,
} from '@/features/recording/light';
import { initialiseKnownSensors } from '@/features/sensors';
import { adoptStoredDetectionSwitch, initialiseRouteSettings } from '@/features/routes';
import { initialiseDebugStore } from '@/features/settings/stores/DebugStore';
import { initialiseNotificationPreferences } from '@/features/settings/stores/NotificationPreferencesStore';
import { reloadMapPreferences } from '@/features/settings/stores/MapPreferencesContext';
import { initialiseNotificationPrompt } from '@/features/settings/stores/NotificationPromptStore';
import { initialiseSupportStore } from '@/shared/app/SupportStore';
import { initialiseWhatsNewStore } from '@/features/settings/stores/WhatsNewStore';
import { initialiseLanguage } from '@/shared/app/LanguageStore';
import { initialiseTheme } from '@/shared/app/ThemeProvider';
import { initialiseUnitPreference } from '@/shared/app/UnitPreferenceStore';
import { z } from 'zod';
import { debug } from '@/shared/debug/debug';
import { queryClient } from '@/shared/query/QueryProvider';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { signalRestoreCompleted } from '@/shared/storage/restoreSignal';
import {
  LEGACY_PREFERENCE_KEYS,
  MIRRORED_PREFERENCE_KEYS,
} from '@/shared/storage/settingsRegistry';
import { plainPath } from '@/shared/native/plainPath';
import { clearLastChange } from '@/features/plan/lib/lastChange';
import { requestDeviceApproval } from '../deviceApproval';

const log = debug.create('Backup');

/**
 * What a caller staring at a disabled row waits for the record export.
 *
 * The write is over a second on a full library, so this is sixty times a
 * healthy run. Past it the athlete is told the export is still running rather
 * than told it failed.
 */
export const FOREGROUND_BACKUP_TIMEOUT_MS = 60_000;

/** What the athlete chooses to export: sealed under their backup key, or open files. */
export type ExportForm = 'encrypted' | 'decrypted';

/** A record export whose wait lapsed, kept until its write ends and its file is offered. */
interface PendingRecordExport {
  readonly form: ExportForm;
  readonly uri: string;
  readonly work: Promise<void>;
  settled(): boolean;
  failure(): Error | null;
}

let pendingExport: PendingRecordExport | null = null;

/** The rides the last library export left an original out for. */
let unreadableOfLastExport: readonly UnreadableOriginal[] = [];

/** The rides the last library export left an original out for, because it failed its check. */
export function unreadableOriginalsOfLastExport(): readonly UnreadableOriginal[] {
  return unreadableOfLastExport;
}

export type RecordExportOutcome =
  'complete' | 'still-running' | 'nothing-pending' | 'not-approved' | 'busy';

/**
 * Write the library archive in `form`, once the slot is free, and return the
 * file it wrote. It is whole: the athlete hands it to a destination they
 * choose in the share sheet. The encrypted form waits on the recovery key, as
 * a backup does; the decrypted form needs none.
 */
async function writeLibraryArchive(
  engine: NonNullable<ReturnType<typeof getEngine>>,
  form: ExportForm
): Promise<string> {
  await sweepBackupFiles();
  const encrypted = form === 'encrypted';
  const read = encrypted ? await readBackupSeal() : undefined;
  if (read === SEAL_WITHHELD) throw new RecoveryKeyNotSavedError();
  const uri = await exportFileUri(libraryExportFileName(new Date().toISOString(), encrypted));
  const path = plainPath(uri);
  unreadableOfLastExport = [];
  const written = await engine.runLibraryExport(path, form, read, thisWriter());
  unreadableOfLastExport = written?.unreadableOriginals ?? [];
  return uri;
}

/**
 * Write the library archive in `form` and offer that same file to the share
 * sheet.
 *
 * The wait, the queue behind another backup write included, has the
 * foreground ceiling. Past it this answers `still-running` and the file is
 * offered by `resumePendingRecordExport` once the write has ended.
 *
 * A lapsed export owes its file in the form it was asked for, so a request for
 * the other form answers `busy` and shares nothing.
 */
export async function exportRecordBackup(
  form: ExportForm,
  anchor?: ShareAnchor
): Promise<RecordExportOutcome> {
  const owed = pendingExport;
  if (owed) return owed.form === form ? resumePendingRecordExport(anchor) : 'busy';
  // The decrypted form is the whole library in the clear, so it asks the phone's lock first. The
  // encrypted form stays open, and a file already written is offered above without asking again.
  if (form === 'decrypted' && (await requestDeviceApproval('decryptedExport')) === null) {
    return 'not-approved';
  }
  const engine = getEngine();
  if (!engine) throw new Error('Engine not initialised');

  let uri = '';
  let lapsed = false;
  let sharing = false;
  let settled = false;
  let failure: Error | null = null;
  const work = inBackupSlot(async () => {
    uri = await writeLibraryArchive(engine, form);
    // The slot is held through the share so a sweep cannot delete the file
    // under the open sheet. A lapsed export is shared by its reader later.
    if (lapsed) return;
    sharing = true;
    await shareExistingFile(uri, 'zip', { anchor });
  }).then(
    () => {
      settled = true;
    },
    (err: unknown) => {
      settled = true;
      failure = err instanceof Error ? err : new Error(String(err));
      throw failure;
    }
  );
  work.catch(() => {});

  const outcome = await withAwakeDeadline(work, FOREGROUND_BACKUP_TIMEOUT_MS);
  // A sheet left open past the ceiling is the athlete's own wait, not a write owed.
  if (outcome.state === 'stillRunning' && !sharing) {
    lapsed = true;
    pendingExport = {
      form,
      get uri() {
        return uri;
      },
      work,
      settled: () => settled,
      failure: () => failure,
    };
    return 'still-running';
  }
  return 'complete';
}

/**
 * Ask the running record backup to stop, whichever of Export Backup or Back Up
 * Now started it. Rust leaves the destination as it was and rejects the run
 * with `Cancelled`. A month upload in hand ends after its current month, the rest staying owed.
 * Answers whether a backup was still running to stop.
 */
export function cancelRecordBackup(): boolean {
  // The month and wellness uploads are JavaScript's loop, which the engine has no run for. The
  // flag stops it after the object in hand and what is unsent stays owed.
  const stoppedUploads = requestRidePackStop();
  // The record's own upload and any run queued behind it are the run's, which the flag ends.
  const stoppedRun = requestBackupRunStop();
  const engine = getEngine();
  // One backup runs at a time, so the engine names it without a screen read.
  const run = settings.getRunningBackupRun();
  if (!engine || run === undefined) return stoppedUploads || stoppedRun;
  return engine.cancelRun(run) || stoppedUploads || stoppedRun;
}

/** Whether a lapsed export still owes its file. */
export function hasPendingRecordExport(): boolean {
  return pendingExport !== null;
}

/**
 * Release a lapsed record export when the library it was writing is wiped. Its
 * file belongs to the athlete who left, so nothing is offered to the next. A
 * write still running ends unshared, because its `lapsed` flag is already set.
 */
export function forgetPendingRecordExport(): void {
  pendingExport = null;
}

/**
 * Settles when the lapsed write ends, either way, or at once when none is
 * owed. It never rejects and claims nothing: the reader that is still there
 * afterwards takes the file with `resumePendingRecordExport`.
 */
export function pendingRecordExportSettled(): Promise<void> {
  const owed = pendingExport;
  if (!owed) return Promise.resolve();
  return owed.work.then(
    () => undefined,
    () => undefined
  );
}

/**
 * Offer the file a lapsed export left behind, once its write has finished.
 * A write still going stays owed. One that ended is taken before anything else,
 * so only the first reader shares it or reports its failure.
 */
export async function resumePendingRecordExport(
  anchor?: ShareAnchor
): Promise<RecordExportOutcome> {
  const owed = pendingExport;
  if (!owed) return 'nothing-pending';
  if (!owed.settled()) return 'still-running';
  pendingExport = null;
  const failure = owed.failure();
  if (failure) throw failure;
  await shareExistingFile(owed.uri, 'zip', { anchor });
  return 'complete';
}

let restoreCopySequence = 0;

/**
 * Whether the record restored is the newest at the destination it came from. Absent for a file
 * that names no destination.
 */
export interface RestoreAge {
  newest?: boolean | undefined;
  /** When the backup was written, as an ISO string, where its listing gives it. */
  writtenAt?: string | undefined;
}

/** What an import's rides left undone beside a record that is restored, for its notice. */
function recordLeftOver(
  imported: Pick<FfiArchiveImport, 'ridesRefused' | 'ridesError'>
): Pick<RestoreReport, 'ridesRefused' | 'activitiesStopped'> {
  return {
    ...(imported.ridesRefused > 0 && { ridesRefused: imported.ridesRefused }),
    ...(imported.ridesError !== undefined && { activitiesStopped: true }),
  };
}

interface RecordRestoreOutcome extends RestoreReport {
  placed: number;
  unplaced: number;
  missingActivityIds: string[];
}

/**
 * Hand the activities a restored record names to the sync.
 *
 * The engine keeps the ids it still owes and every sync fetches them as its
 * own step, with progress in the sync status. So the import does not wait on
 * the network, and an import made offline or killed part way resumes at the
 * next sync. A sync already running reaches that step on its own.
 */
function requestRecordActivities(restored: RecordRestoreOutcome): void {
  if (restored.missingActivityIds.length === 0) return;
  try {
    sync.syncNow(false);
  } catch (error) {
    log.warn('Record source fetch left for the next sync:', error);
  }
}

/** Keep preferences needed without an open engine in step with restored SQLite settings. */
async function mirrorRestoredPreferences(): Promise<void> {
  for (const key of MIRRORED_PREFERENCE_KEYS) {
    const value = settings.getSetting(key);
    if (value !== undefined && value !== null) {
      try {
        await AsyncStorage.setItem(key, value);
      } catch (error) {
        log.warn(`Could not mirror restored ${key}:`, error);
      }
    }
  }
}

/** The engine is closed, so an import has nowhere to go until the athlete signs in. */
export class SignInRequiredError extends RestoreRefusedError {
  constructor() {
    super('signInRequired');
    this.name = 'SignInRequiredError';
  }
}

function openEngineForImport(): NonNullable<ReturnType<typeof getEngine>> {
  const engine = getEngine();
  if (!engine || !isEngineReady()) throw new SignInRequiredError();
  return engine;
}

/** What the engine read from a backup that it found nothing to refuse in. */
export interface RestoreCheck {
  /** When the backup was written, as an ISO string, or null for one that names no time. */
  writtenAt: string | null;
  /**
   * Whether the backup names this library's account, names none, or names
   * accounts this library does not hold. One naming another athlete's account is refused.
   */
  account: FfiRecordAccount;
  /** The kinds of the accounts it names, intervals.icu first. */
  accountKinds: FfiSourceKind[];
  names: number;
  settings: number;
  decisions: number;
  /** Whether the file is the sealed container, which its secret opened. */
  sealed: boolean;
  /** The name the phone that wrote it gave itself, or null for one that names none. */
  deviceName: string | null;
  /** The id of the install that wrote it, or null for one that names none. */
  installId: string | null;
}

function restoreCheck(check: Awaited<ReturnType<RecordEngine['checkRecordZip']>>): RestoreCheck {
  return {
    ...check,
    writtenAt: check.writtenAt ?? null,
    deviceName: check.deviceName ?? null,
    installId: check.installId ?? null,
  };
}

type RecordEngine = ReturnType<typeof openEngineForImport>;

/**
 * Open a record file. A plain zip opens with no key. A sealed one is tried
 * with the platform key held for its key id first, and with the recovery key
 * when none is held or the held one opens nothing.
 */
async function openRecordFile<T>(
  engine: RecordEngine,
  path: string,
  openers: {
    withPlatformKey: (key: ArrayBuffer) => Promise<T>;
    withSecret: (secret: ArrayBuffer | undefined) => Promise<T>;
  },
  silent = false,
  writtenAt?: string
): Promise<T> {
  const keyId = await engine.sealedKeyId(path);
  return openSealedRecord(
    keyId,
    {
      platformKey: { open: (id, openers) => platformKey.openSealedBackup(id, openers) },
      recovery: silent ? { openWithRecoveryKey: backupKey.openWithHeldRecoveryKey } : backupKey,
    },
    {
      plain: () => openers.withSecret(undefined),
      withPlatformKey: openers.withPlatformKey,
      withSecret: openers.withSecret,
    },
    writtenAt
  );
}

/**
 * Run the checks `restoreRecordBackup` would run on a record zip, and restore
 * nothing. Rejects with the restore's own refusal.
 */
export async function checkRecordBackup(
  fileUri: string,
  { writtenAt }: Pick<RestoreAge, 'writtenAt'> = {}
): Promise<RestoreCheck> {
  const engine = openEngineForImport();
  const path = plainPath(fileUri);
  return restoreCheck(
    await openRecordFile(
      engine,
      path,
      {
        withPlatformKey: (key) => engine.checkRecordZipWithPlatformKey(path, key),
        withSecret: (secret) => engine.checkRecordZip(path, secret),
      },
      false,
      writtenAt
    )
  );
}

/**
 * Run the checks `restoreBackup` would run on a `.veloq` file's text, and
 * restore nothing. Rejects for a file that does not convert, or with the
 * restore's own refusal.
 */
export async function checkLegacyBackup(json: string): Promise<RestoreCheck> {
  const record = convertLegacyBackupToRecord(json);
  const engine = openEngineForImport();
  return restoreCheck(await engine.checkRecordJson(JSON.stringify(record)));
}

/**
 * Once a restore has landed, keep the recovery key the athlete typed to open it, so this phone
 * does not ask them to save a second one. A failure here is not the restore's.
 */
async function keepTypedRecoveryKey(
  engine: RecordEngine,
  path: string,
  newest: boolean | undefined
): Promise<AdoptOutcome | undefined> {
  try {
    const keyId = await engine.sealedKeyId(path);
    return keyId ? await backupKey.adoptTypedRecoveryKey(toHex(keyId), newest) : undefined;
  } catch (error) {
    log.warn('could not keep the typed recovery key:', error);
    return undefined;
  }
}

/**
 * Reload what a restored record changed: the activities it names, preferences, the detection
 * switch a restored route setting carries, and every store.
 */
async function settleRestoredRecord(result: RecordRestoreOutcome): Promise<void> {
  requestRecordActivities(result);
  await mirrorRestoredPreferences();
  await adoptStoredDetectionSwitch();
  await reinitialiseAllStores();
  await reconcilePushRegistrationAfterRestore().catch(() => {});
  await queryClient.invalidateQueries();
}

/**
 * Hand a picked zip to the engine's archive import, whatever it holds: a library export restores
 * its record and stores its rides, asking for the recovery key when it is sealed, and a zip of
 * recordings starts the file import, which the import's progress then follows. The file is the
 * caller's to delete.
 */
export async function importPickedArchive(fileUri: string): Promise<FfiArchiveImport> {
  const engine = openEngineForImport();
  const path = plainPath(fileUri);
  const imported = await openRecordFile(engine, path, {
    withPlatformKey: (key) => engine.importArchiveWithPlatformKey(path, key),
    withSecret: (secret) => engine.importArchive(path, secret),
  });
  if (imported.record) {
    await settleRestoredRecord(imported.record);
    // A picked file names no destination, so nothing shows its record is the newest.
    await keepTypedRecoveryKey(engine, path, undefined);
  }
  return imported;
}

/**
 * Import a picked backup through the engine's archive import: a record restores through the
 * versioned restore path, and an exported library brings its rides back with it. `silent` never
 * asks for a recovery key: a sealed record no held key opens is refused as `recoveryKeyNeeded`.
 */
export async function restoreRecordBackup(
  fileUri: string,
  { newest, silent = false, writtenAt }: RestoreAge & { silent?: boolean } = {}
): Promise<RecordRestoreOutcome> {
  const engine = openEngineForImport();
  const info = await FileSystem.getInfoAsync(fileUri);
  if (!info.exists || info.size === 0) throw new RestoreRefusedError('missing');

  const copyUri = await restoreCopyUri(`restore-record-${Date.now()}-${++restoreCopySequence}.zip`);
  try {
    await FileSystem.copyAsync({ from: fileUri, to: copyUri });
    const path = plainPath(copyUri);
    const imported = await openRecordFile(
      engine,
      path,
      {
        withPlatformKey: (key) => engine.importArchiveWithPlatformKey(path, key),
        withSecret: (secret) => engine.importArchive(path, secret),
      },
      silent,
      writtenAt
    );
    // A zip of recordings is the file import's, which the engine has started on it. This path
    // restores a record, so it answers that the file is not one.
    if (!imported.record) throw new NotRecordError();
    const result: RecordRestoreOutcome = {
      ...imported.record,
      ...recordLeftOver(imported),
    };
    await settleRestoredRecord(result);
    return { ...result, recoveryKey: await keepTypedRecoveryKey(engine, path, newest) };
  } finally {
    await FileSystem.deleteAsync(copyUri, { idempotent: true }).catch(() => {});
  }
}

const EMPTY_RECORD: RecordPayload = { version: 1, athlete_id: null, entries: [] };

/**
 * Place the import a storage failure or a killed process paused, then reload
 * the stores from the engine. Resolves null when the engine is closed or
 * nothing is paused, and rejects when the import stays paused.
 */
export async function resumeRecordImport(): Promise<RecordRestoreOutcome | null> {
  const engine = getEngine();
  if (!engine || !isEngineReady()) return null;
  const waiting = await engine.getUnplacedBackupRecords();
  if (!waiting.some((record) => record.reason === 'import_paused')) return null;
  // An import of no entries carries the paused one, under the same checks.
  const restored = await engine.restoreRecordJson(JSON.stringify(EMPTY_RECORD));
  await settleRestoredRecord(restored);
  return restored;
}

/**
 * Drop the paused import at the athlete's word. Nothing from it was applied,
 * so there is nothing to reload. Rejects when the engine is closed, since a
 * discard that did not happen must not read as done.
 */
export async function discardRecordImport(): Promise<void> {
  const engine = getEngine();
  if (!engine || !isEngineReady()) throw new Error('Engine not initialised');
  await engine.discardRecordImport();
}

/**
 * Drop what an import left waiting at the athlete's word, keeping what was
 * placed. Rejects when the engine is closed, as a discard that did not happen
 * must not read as done.
 */
export async function discardUnplacedRecords(): Promise<void> {
  const engine = getEngine();
  if (!engine || !isEngineReady()) throw new Error('Engine not initialised');
  await engine.discardUnplacedBackupRecords();
}

// ============================================================================
// Shared helpers
// ============================================================================

/**
 * Read when a reload runs, not when this module loads: the feature barrels this
 * table names import the settings barrel back, so a table built at load reads
 * their exports before they exist.
 */
export const storeInitialisers = (): readonly (readonly [string, () => Promise<unknown>])[] => [
  ['initialiseTheme', initialiseTheme],
  ['initialiseLanguage', initialiseLanguage],
  ['initialiseSportPreference', initialiseSportPreference],
  ['initialiseUnitPreference', initialiseUnitPreference],
  ['initialiseRouteSettings', initialiseRouteSettings],
  ['initialiseHeatmapPreference', initialiseHeatmapPreference],
  ['initialiseDashboardPreferences', initialiseDashboardPreferences],
  ['initialiseDebugStore', initialiseDebugStore],
  ['initialiseTileCacheSettings', initialiseTileCacheSettings],
  ['initialiseWhatsNewStore', initialiseWhatsNewStore],
  ['initialiseInsightsStore', initialiseInsightsStore],
  ['initialiseRecordingPreferences', initialiseRecordingPreferences],
  ['initialiseKnownSensors', initialiseKnownSensors],
  ['initialiseUploadPermission', initialiseUploadPermission],
  ['initialiseNotificationPreferences', initialiseNotificationPreferences],
  ['initialiseNotificationPrompt', initialiseNotificationPrompt],
  ['initialiseSupportStore', initialiseSupportStore],
  ['reloadMapPreferences', reloadMapPreferences],
  ['reloadCameraOverrides', reloadCameraOverrides],
  ['reloadMapCameraState', reloadMapCameraState],
];

/**
 * Reinitialise all Zustand stores from storage (SQLite + AsyncStorage).
 *
 * Settled, not all: one store failing to load must not leave the rest on
 * pre-restore state.
 */
export async function reinitialiseAllStores(): Promise<void> {
  const initialisers = storeInitialisers();
  const results = await Promise.allSettled(initialisers.map(([, init]) => init()));
  results.forEach((result, index) => {
    if (result.status === 'rejected') {
      log.error(`${initialisers[index]?.[0]} failed`, result.reason);
    }
  });
  signalRestoreCompleted();
}

export type DatabaseRestoreResult =
  | { success: true; unplacedCount: number; drops: RestoreReport }
  | {
      success: false;
      /** Why nothing went in, for the caller to word in the athlete's locale. */
      refusal?: RestoreRefusal;
    };

/**
 * Write the record zip an older SQLite file converts to at `recordUri`.
 *
 * The converter migrates its input, so it reads a copy beside `recordUri`, a
 * `.zip` name, and the picked file is left as it was. Rejects with the
 * converter's refusal for a file it cannot read.
 */
export async function convertLegacyDatabaseFile(fileUri: string, recordUri: string): Promise<void> {
  const nativeModule = getNativeModule();
  if (!nativeModule) throw new RestoreRefusedError('unavailable');
  const copyUri = recordUri.replace(/\.zip$/, '.veloqdb');
  try {
    await FileSystem.copyAsync({ from: fileUri, to: copyUri });
    const sourcePath = plainPath(copyUri);
    const recordPath = plainPath(recordUri);
    await nativeModule.convertLegacyDatabaseToRecordBackup(sourcePath, recordPath);
  } finally {
    await FileSystem.deleteAsync(copyUri, { idempotent: true }).catch(() => {});
  }
}

// ============================================================================
// Legacy JSON backup (.veloq) - kept for backward compatibility
// ============================================================================

const LEGACY_BACKUP_VERSION = 2;

interface RecordEntry {
  table: string;
  values: Record<string, unknown>;
  ground: {
    rep_activity_id: string | null;
    rep_start_index: number | null;
    rep_end_index: number | null;
    point_count: number | null;
    polyline_json: string | null;
    /** A route's member rides, which the restore finds the local route by. */
    activity_ids?: string[];
  } | null;
}

interface RecordPayload {
  version: number;
  athlete_id: string | null;
  entries: RecordEntry[];
}

const legacyCustomSectionSchema = z.object({
  name: z.string(),
  sportType: z.string(),
  sourceActivityId: z.string().min(1),
  startIndex: z.number().int().nonnegative(),
  endIndex: z.number().int().positive(),
});

const legacyBackupSchema = z.object({
  version: z.number().int().min(1),
  customSections: z.array(legacyCustomSectionSchema).optional(),
  sectionNames: z.record(z.string(), z.string()).optional(),
  routeNames: z.record(z.string(), z.string()).optional(),
  preferences: z.record(z.string(), z.unknown()).optional(),
});

/**
 * The old per-section lists. Auto section ids are positional, so an id names
 * unrelated ground in another library: each travels as its own unplaced record.
 */
const LEGACY_SECTION_STATE_TABLES = [
  ['veloq-disabled-sections', 'legacy_section_disabled'],
  ['veloq-superseded-sections', 'legacy_section_superseded'],
] as const;

/** The ids of one old list, held as a JSON string or an array. Unreadable lists carry none. */
function legacyIdList(value: unknown): string[] {
  let list = value;
  if (typeof value === 'string') {
    try {
      list = JSON.parse(value);
      // empty-on-error: an unreadable legacy list is a stored string, not an engine read, and carries no ids
    } catch {
      return [];
    }
  }
  if (!Array.isArray(list)) return [];
  return list.filter((id): id is string => typeof id === 'string' && id !== '');
}

/** The suffix the old grouping gave a route split off another route's ride. */
const LEGACY_SPLIT_ROUTE_SUFFIX = '_split';

/** Convert a readable `.veloq` file into the record restore's input. */
export function convertLegacyBackupToRecord(json: string): RecordPayload {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new Error('Invalid backup file format');
  }
  const envelope = z.object({ version: z.number() }).safeParse(parsed);
  if (!envelope.success) throw new Error('Corrupt backup: missing version field');
  if (envelope.data.version > LEGACY_BACKUP_VERSION) {
    throw new Error(
      `Unsupported backup version: ${envelope.data.version}. This app supports version ${LEGACY_BACKUP_VERSION}.`
    );
  }
  const checked = legacyBackupSchema.safeParse(parsed);
  if (!checked.success) throw new Error('Corrupt backup: invalid decisions');

  const backup = checked.data;
  const entries: RecordEntry[] = [];
  for (const section of backup.customSections ?? []) {
    if (section.startIndex >= section.endIndex) {
      throw new Error('Corrupt backup: invalid section range');
    }
    entries.push({
      table: 'sections',
      values: {
        name: section.name || null,
        sport_type: section.sportType,
        section_type: 'custom',
        source_activity_id: section.sourceActivityId,
        start_index: section.startIndex,
        end_index: section.endIndex,
      },
      // The old writer exported the last point's index; the ground's end is half-open.
      ground: {
        rep_activity_id: section.sourceActivityId,
        rep_start_index: section.startIndex,
        rep_end_index: section.endIndex + 1,
        point_count: null,
        polyline_json: null,
      },
    });
  }
  for (const [id, name] of Object.entries(backup.sectionNames ?? {})) {
    entries.push({ table: 'legacy_section_name', values: { section_id: id, name }, ground: null });
  }
  // An old route id is the id of a ride in that route, so the name is placed
  // by the local route holding that ride. A split's id names a ride of the
  // route it split from, so a split name carries no ground and stays unplaced.
  for (const [routeId, customName] of Object.entries(backup.routeNames ?? {})) {
    entries.push({
      table: 'route_names',
      values: { route_id: routeId, custom_name: customName },
      ground: routeId.endsWith(LEGACY_SPLIT_ROUTE_SUFFIX)
        ? null
        : {
            rep_activity_id: routeId,
            activity_ids: [routeId],
            rep_start_index: null,
            rep_end_index: null,
            point_count: null,
            polyline_json: null,
          },
    });
  }
  for (const [key, table] of LEGACY_SECTION_STATE_TABLES) {
    for (const id of legacyIdList(backup.preferences?.[key])) {
      entries.push({ table, values: { section_id: id }, ground: null });
    }
  }
  const allowed = new Set<string>(LEGACY_PREFERENCE_KEYS);
  for (const [key, value] of Object.entries(backup.preferences ?? {})) {
    if (!allowed.has(key)) continue;
    entries.push({
      table: 'settings',
      values: { key, value: typeof value === 'string' ? value : JSON.stringify(value) },
      ground: null,
    });
  }
  return { version: 1, athlete_id: null, entries };
}

export type RestoreResult =
  | { unplacedCount: number; drops: RestoreReport }
  | {
      /** Why nothing went in, for the caller to word in the athlete's locale. */
      refusal: RestoreRefusal;
    };

/** Whether an import has to wait for a sign-in: a closed engine places no record. */
export function importWaitsForSignIn(): boolean {
  return !getEngine() || !isEngineReady();
}

export async function restoreBackup(json: string): Promise<RestoreResult> {
  const record = convertLegacyBackupToRecord(json);
  const engine = getEngine();
  if (!engine || importWaitsForSignIn()) {
    return { refusal: 'signInRequired' };
  }
  const restored = await engine.restoreRecordJson(JSON.stringify(record));
  clearLastChange();
  await settleRestoredRecord(restored);
  return { unplacedCount: restored.unplaced, drops: restored };
}
