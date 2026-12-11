/**
 * Auto-backup orchestration.
 *
 * Creates the record archive, hands it to every carrier the athlete has set
 * up and reads each copy back before counting it as a backup. Handles
 * scheduling (throttled to once per 24h). Nothing is deleted on a carrier, so
 * storage there is the athlete's to manage.
 *
 * Triggers:
 * 1. After sync completion (new data arrived)
 * 2. App backgrounding (if last backup > 24h)
 * 3. App foregrounding (if last backup > 7d)
 * 4. Reconnecting, which only sends a copy a carrier is still owed
 *
 * A copy a carrier could not take for a reason that passes, a dead radio or a
 * server that did not answer, is owed. Every trigger sends it to that carrier
 * once the radio is up, whether or not automatic backup is on, because the
 * athlete asked for it with Back Up Now or the schedule did.
 */

import * as FileSystem from 'expo-file-system/legacy';
import * as Network from 'expo-network';
import Constants from 'expo-constants';
import { RecordScope, type FfiSeal, type FfiUnplacedRecord, settings } from 'veloqrs';
import { getEngine } from '@/shared/native/engine';
import { engineErrorTag } from '@/shared/native/engineError';
import { platformRecordUri } from '@/shared/storage/platformRecord';
import { excludeExistingFromBackup } from '@/shared/native/backupExclusion';
import { inBackupSlot } from '@/features/settings/lib/backupSlot';
import { readBackupSeal, SEAL_WITHHELD } from '@/features/settings/lib/backupSeal';
import { debug } from '@/shared/debug/debug';
import type { BackupBackend, BackupEntry } from './backends/types';
import { backupCarriers } from './backends/carriers';
import { removePlainBackups } from './backends/plainBackups';
import { forgetOwedPackOffer } from '@/features/settings/lib/owedPackLedger';
import { forgetBackupFolder } from './backends/folderBackend';
import { forgetGoogleDrive } from './backends/googleDriveBackend';
import {
  addressFailure,
  BackupTransferError,
  isBackupTransferError,
  type BackupFailureKind,
} from './backends/errors';
import { getWebdavConfig } from './webdavConfig';
import { getGoogleDriveAccount } from './googleDriveAccount';
import {
  carriersOwedObjects,
  carryOwedObjects,
  carryStagedPacks,
  forgetOwedObjects,
  ridePackStagingUri,
} from './ridePacks';
import { repairFromCarrierPacks } from './packRepair';
import { ICLOUD_CONTAINER } from './backends/icloudBackend';
import { zipFingerprint, type ZipFingerprint } from './zipFingerprint';
import { backupFolderTarget } from '@/shared/native/backupFolder';
import { readBackCopyUri } from '@/shared/storage/cacheFiles';
import { TIME } from '@/shared/app/time';
import { errorMessage } from '@/shared/format/errorMessage';

const log = debug.create('AutoBackup');

const APP_VERSION = Constants.expoConfig?.version ?? '0.0.0';

const SETTING_LAST_BACKUP = '__last_auto_backup';
/** Retired: the carrier set replaced the single chosen backend. */
const SETTING_RETIRED_BACKEND_ID = '__backup_backend';
const SETTING_AUTO_BACKUP_ENABLED = '__auto_backup_enabled';
// Diagnostic state rather than a preference, so deliberately not in PREFERENCE_KEYS
const SETTING_LAST_FAILURE = '__last_backup_failure';
/**
 * When each destination last took a backup, and which server or folder that
 * was. A carrier's stamp is the time its copy read back the same as the zip.
 */
const SETTING_DESTINATION_STAMPS = '__last_backup_by_destination';
/** Set once the platform zip is this library's own, or its offer was answered. */
const SETTING_PLATFORM_RECORD_ANSWERED = '__platform_record_answered';
/**
 * Held by an older build for the iCloud Drive switch. Nothing reads it now, and a wipe
 * still forgets it with the other backup settings.
 */
const SETTING_ICLOUD_ENABLED = '__backup_icloud_enabled';
/** Set once the athlete has answered the notice that backups no longer go to iCloud Drive. */
const SETTING_ICLOUD_NOTICE_ANSWERED = '__backup_icloud_notice_answered';

/** The carrier ids still owed the last zip, as a JSON array. */
const SETTING_OWED_CARRIERS = '__backup_owed_carriers';
/**
 * Set while a run has waited on the recovery key and no sealed run has since
 * completed. A scheduled run has no caller to show it to, so the backup screen
 * and the settings row read it from here.
 */
const SETTING_WAITING_ON_KEY = '__backup_waiting_on_key';
/** Told whenever the pause for the recovery key may have started or lifted. */
const pausedForKeyListeners = new Set<() => void>();

const MIN_INTERVAL_MS = TIME.DAY; // 24 hours
const STALE_INTERVAL_MS = 7 * TIME.DAY; // 7 days

/** Check if auto-backup is enabled (defaults to false). */
export function isAutoBackupEnabled(): boolean {
  return settings.getSetting(SETTING_AUTO_BACKUP_ENABLED) === '1';
}

/** Enable or disable auto-backup. */
export function setAutoBackupEnabled(enabled: boolean): void {
  settings.setSetting(SETTING_AUTO_BACKUP_ENABLED, enabled ? '1' : '0');
  notifyPausedForKey();
}

/**
 * Turn auto-backup on and write the first backup now, rather than on the
 * schedule's next trigger. Every place that turns it on comes through here.
 */
export function turnOnAutoBackup(): Promise<BackupRunResult> {
  setAutoBackupEnabled(true);
  return performBackup(true);
}

/**
 * Drop the setting the single chosen backend lived in. The switch, the stamp
 * and any WebDAV configuration stay as the athlete left them, and the files
 * the old local backend wrote are left alone.
 */
export function cleanUpRetiredBackupSettings(): void {
  settings.deleteSetting(SETTING_RETIRED_BACKEND_ID);
}

/**
 * Forget the carriers, the toggle, the last run and the last failure.
 *
 * The engine's wipe keeps its settings on purpose, so without this the next
 * athlete inherits the previous one's WebDAV choice or folder with auto-backup
 * on, and their first sync writes their record there. The zips already in the
 * folder, in Google Drive and in iCloud Drive stay: all three are the athlete's
 * own storage. The Google account is forgotten at once and its grant given back
 * after.
 */
export function forgetBackupCarrier(): void {
  for (const key of [
    SETTING_RETIRED_BACKEND_ID,
    SETTING_AUTO_BACKUP_ENABLED,
    SETTING_LAST_BACKUP,
    SETTING_LAST_FAILURE,
    SETTING_OWED_CARRIERS,
    SETTING_WAITING_ON_KEY,
    SETTING_DESTINATION_STAMPS,
    SETTING_ICLOUD_ENABLED,
    SETTING_ICLOUD_NOTICE_ANSWERED,
  ]) {
    settings.deleteSetting(key);
  }
  backupMovedListeners.forEach((listener) => listener());
  notifyPausedForKey();
  forgetOwedObjects();
  forgetOwedPackOffer();
  forgetBackupFolder();
  void forgetGoogleDrive();
}

/** Whether the platform zip needs no offer on this library. */
export function isPlatformRecordAnswered(): boolean {
  return settings.getSetting(SETTING_PLATFORM_RECORD_ANSWERED) === '1';
}

/** Record that the zip in the documents directory needs no offer. */
export function markPlatformRecordAnswered(): void {
  settings.setSetting(SETTING_PLATFORM_RECORD_ANSWERED, '1');
}

/** Get timestamp of the last auto-backup, or null if never. */
export function getLastBackupTimestamp(): number | null {
  const value = settings.getSetting(SETTING_LAST_BACKUP);
  return value != null ? Number(value) : null;
}

/** A place a run writes to: the device backup's zip, or one of the carriers. */
export type BackupDestination = 'device' | 'webdav' | 'folder' | 'googleDrive';

interface DestinationStamp {
  at: number;
  to: string;
}

/**
 * The server or folder a destination writes to now, or null when it is not set
 * up. A stamp is shown only while this still matches, so a new server or folder
 * starts with no date rather than the old one's.
 */
function destinationTarget(id: string): string | null {
  switch (id) {
    case 'device':
      return 'device';
    case 'webdav':
      return getWebdavConfig()?.url ?? null;
    case 'folder':
      return backupFolderTarget();
    case 'googleDrive':
      return getGoogleDriveAccount();
    case 'icloud':
      // No run writes there now. The stamp stays as the record of the earlier copies.
      return ICLOUD_CONTAINER;
    default:
      return null;
  }
}

function readDestinationStamps(): Record<string, DestinationStamp> {
  const raw = settings.getSetting(SETTING_DESTINATION_STAMPS);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, DestinationStamp>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeDestinationStamps(stamps: Record<string, DestinationStamp>): void {
  settings.setSetting(SETTING_DESTINATION_STAMPS, JSON.stringify(stamps));
}

function stampDestination(id: string, at: number): void {
  const to = destinationTarget(id);
  if (to === null) return;
  writeDestinationStamps({ ...readDestinationStamps(), [id]: { at, to } });
}

/** Whether a run once wrote a backup to iCloud Drive, which stays readable for a restore. */
export function hasEarlierIcloudBackups(): boolean {
  return readDestinationStamps().icloud !== undefined;
}

/**
 * Whether the athlete is still owed the one notice that automatic backups no
 * longer go to iCloud Drive: on iOS, auto-backup on, the iCloud switch not
 * turned off, an earlier run stamped there and the notice not yet answered.
 */
export function backupMovedNoticeDue(platform: string): boolean {
  return (
    platform === 'ios' &&
    isAutoBackupEnabled() &&
    settings.getSetting(SETTING_ICLOUD_ENABLED) !== '0' &&
    hasEarlierIcloudBackups() &&
    settings.getSetting(SETTING_ICLOUD_NOTICE_ANSWERED) !== '1'
  );
}

const backupMovedListeners = new Set<() => void>();

/** Calls `listener` whenever the notice is answered or the settings are forgotten. */
export function subscribeBackupMovedNotice(listener: () => void): () => void {
  backupMovedListeners.add(listener);
  return () => backupMovedListeners.delete(listener);
}

/** Record that the athlete answered the notice, by choosing a destination or dismissing it. */
export function answerBackupMovedNotice(): void {
  settings.setSetting(SETTING_ICLOUD_NOTICE_ANSWERED, '1');
  backupMovedListeners.forEach((listener) => listener());
}

function stampMatchesTarget(
  id: string,
  stamp: DestinationStamp | undefined
): stamp is DestinationStamp {
  const to = destinationTarget(id);
  return !!stamp && to !== null && stamp.to === to && typeof stamp.at === 'number';
}

/**
 * Removes the stamp of every destination whose server, folder or account is no
 * longer the one set up, so the engine's backup screen read lists only
 * destinations that still hold the date it shows. The targets live in the
 * keychain and settings, which the engine cannot compare.
 */
export function pruneStaleDestinationStamps(): void {
  const stamps = readDestinationStamps();
  const kept = Object.fromEntries(
    Object.entries(stamps).filter(([id, stamp]) => stampMatchesTarget(id, stamp))
  );
  if (Object.keys(kept).length === Object.keys(stamps).length) return;
  writeDestinationStamps(kept);
}

/** When this destination, as it is set up now, last took a backup, or null. */
export function getDestinationLastBackup(id: BackupDestination): number | null {
  const stamp = readDestinationStamps()[id];
  return stampMatchesTarget(id, stamp) ? stamp.at : null;
}

/** Read records awaiting a matching activity or ground for the backup screen. */
export async function getUnplacedBackupRecords(): Promise<FfiUnplacedRecord[]> {
  const engine = getEngine();
  return engine ? engine.getUnplacedBackupRecords() : [];
}

export interface BackupFailure {
  kind: BackupFailureKind;
  status: number | null;
  /** Epoch millis of the attempt */
  at: number;
}

/**
 * The failures that need the user to act, by carrier id.
 *
 * Only permanent failures are kept. A backup that lost the network will be
 * retried without anyone doing anything, so standing text about it would be
 * noise rather than information.
 */
export function getBackupFailures(): Record<string, BackupFailure> {
  const raw = settings.getSetting(SETTING_LAST_FAILURE);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, BackupFailure>;
    const failures: Record<string, BackupFailure> = {};
    for (const [id, failure] of Object.entries(parsed ?? {})) {
      if (typeof failure?.kind === 'string') failures[id] = failure;
    }
    return failures;
  } catch {
    return {};
  }
}

/** The most recent failure across carriers, or null. */
export function getLastBackupFailure(): BackupFailure | null {
  const all = Object.values(getBackupFailures());
  if (all.length === 0) return null;
  return all.reduce((latest, next) => (next.at > latest.at ? next : latest));
}

function writeBackupFailures(failures: Record<string, BackupFailure>): void {
  settings.setSetting(
    SETTING_LAST_FAILURE,
    Object.keys(failures).length === 0 ? '' : JSON.stringify(failures)
  );
}

function clearBackupFailure(carrierId: string): void {
  const failures = getBackupFailures();
  if (!(carrierId in failures)) return;
  delete failures[carrierId];
  writeBackupFailures(failures);
}

/** The id the run's own failure is kept under, beside the carriers' ids. */
const DEVICE_FAILURE_ID = 'device';

/** A run that could not write the record archive on this phone, whatever the cause. */
function recordDeviceFailure(): void {
  writeBackupFailures({
    ...getBackupFailures(),
    [DEVICE_FAILURE_ID]: { kind: 'device', status: null, at: Date.now() },
  });
}

function recordBackupFailure(carrierId: string, error: unknown): void {
  if (!isBackupTransferError(error) || !error.permanent) return;
  writeBackupFailures({
    ...getBackupFailures(),
    [carrierId]: { kind: error.kind, status: error.status, at: Date.now() },
  });
}

/**
 * The carriers a run could not hand the zip to, for a reason that passes or
 * for a sign-in that lapsed.
 */
function getOwedCarriers(): string[] {
  const raw = settings.getSetting(SETTING_OWED_CARRIERS);
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    // An older build may have owed a carrier this one no longer has, such as iCloud Drive.
    const known = new Set(backupCarriers.map((carrier) => carrier.id));
    return Array.isArray(parsed)
      ? parsed.filter((id): id is string => typeof id === 'string' && known.has(id))
      : [];
  } catch {
    return [];
  }
}

/**
 * The owed carriers a trigger sends to. One whose sign-in lapsed is waiting on
 * the athlete and goes when they sign in again, rather than on every trigger.
 */
function owedCarriersDue(): string[] {
  const failures = getBackupFailures();
  return getOwedCarriers().filter((id) => failures[id]?.kind !== 'signin');
}

/** Whether a carrier is owed the record or a ride pack a trigger can send. */
function anythingOwedDue(): boolean {
  const known = new Set(backupCarriers.map((carrier) => carrier.id));
  return owedCarriersDue().length > 0 || carriersOwedObjects().some((id) => known.has(id));
}

function notifyPausedForKey(): void {
  pausedForKeyListeners.forEach((listener) => listener());
}

function writeWaitingOnKey(waiting: boolean): void {
  const value = waiting ? '1' : '0';
  if (settings.getSetting(SETTING_WAITING_ON_KEY) === value) return;
  settings.setSetting(SETTING_WAITING_ON_KEY, value);
  notifyPausedForKey();
}

/**
 * Whether automatic backup is on but its runs are held until the recovery key
 * is saved. Turning automatic backup off ends the pause from the athlete's side,
 * so the flag alone does not decide it.
 */
export function isBackupPausedForRecoveryKey(): boolean {
  return isAutoBackupEnabled() && settings.getSetting(SETTING_WAITING_ON_KEY) === '1';
}

/**
 * Call `listener` whenever the pause for the recovery key may have started or
 * lifted, including when automatic backup is switched on or off, so a screen
 * reads it again without waiting for a focus. Returns the function that stops it.
 */
export function subscribeBackupPausedForKey(listener: () => void): () => void {
  pausedForKeyListeners.add(listener);
  return () => {
    pausedForKeyListeners.delete(listener);
  };
}

function writeOwedCarriers(ids: string[]): void {
  const value = ids.length === 0 ? '' : JSON.stringify(ids);
  if ((settings.getSetting(SETTING_OWED_CARRIERS) ?? '') === value) return;
  settings.setSetting(SETTING_OWED_CARRIERS, value);
}

/** Whether the automatic schedule is due a run. */
function isScheduledBackupDue(): boolean {
  if (!isAutoBackupEnabled()) return false;

  const lastBackup = getLastBackupTimestamp();
  if (!lastBackup) return true; // Never backed up

  return Date.now() - lastBackup >= MIN_INTERVAL_MS;
}

/**
 * Which carriers a run hands the zip to: every one, only the owed ones, or
 * none when the run is skipped.
 *
 * Back Up Now and a due schedule reach every carrier. Otherwise a run only
 * pays what is owed, and only once the radio is up, so a trigger while the
 * device is offline writes no archive.
 */
async function carriersToRun(force: boolean): Promise<'all' | Set<string> | null> {
  if (force || isScheduledBackupDue()) return 'all';
  const owed = owedCarriersDue();
  if (owed.length === 0 || !(await isRadioUp())) return null;
  return new Set(owed);
}

/** What one carrier did in a run. */
export type CarrierOutcome =
  | { status: 'written' }
  | { status: 'skipped'; reason: 'unavailable' | 'no-radio' }
  | { status: 'failed'; kind: BackupFailureKind | 'unknown' };

/** What a run did: whether the platform zip was written, and each carrier by id. */
export interface BackupRunResult {
  wroteZip: boolean;
  carriers: Record<string, CarrierOutcome>;
  /** Nothing ran because the recovery key is not saved yet. */
  waitingOnRecoveryKey?: true;
}

const NOTHING_WRITTEN: BackupRunResult = { wroteZip: false, carriers: {} };

const WAITING_ON_RECOVERY_KEY: BackupRunResult = {
  wroteZip: false,
  carriers: {},
  waitingOnRecoveryKey: true,
};

/**
 * The backup this process is already doing, if any.
 *
 * Four triggers reach here, a settled sync, a backgrounding, a foreground and
 * a reconnect, and two of them can arrive a second apart. The last-backup stamp
 * and the owed carriers are not written until the carriers have been tried, so
 * both would pass `carriersToRun` and both would ask Rust for an archive. Rust
 * holds one backup handle and refuses the second outright. The second caller
 * joins the first instead.
 *
 * Back Up Now is the exception. A run that was not forced may reach only the
 * owed carriers, or none, so a forced call that meets one waits for it and
 * then runs its own. Forced calls arriving meanwhile share that one follow-up,
 * and so does any trigger, since the follow-up reaches every carrier.
 */
let inFlight: { run: Promise<BackupRunResult>; forced: boolean } | null = null;
let forcedFollowUp: Promise<BackupRunResult> | null = null;

function startRun(force: boolean): Promise<BackupRunResult> {
  const run = runBackupOnce(force).finally(() => {
    inFlight = null;
  });
  inFlight = { run, forced: force };
  return run;
}

/**
 * Write the record archive and hand it to every available carrier.
 * A run that is skipped resolves with nothing written.
 */
export async function performBackup(force = false): Promise<BackupRunResult> {
  if (forcedFollowUp) return forcedFollowUp;
  if (!inFlight) return startRun(force);
  if (!force || inFlight.forced) return inFlight.run;
  // The run in flight has cleared its slot by the time this continues, so the
  // follow-up never asks Rust for a second archive beside it.
  const follow = inFlight.run
    .catch(() => undefined)
    .then(() => {
      forcedFollowUp = null;
      return startRun(true);
    });
  forcedFollowUp = follow;
  return follow;
}

async function runBackupOnce(force: boolean): Promise<BackupRunResult> {
  const engine = getEngine();
  if (!engine) return NOTHING_WRITTEN;

  // Read before the first await, so a wipe while the run is choosing its
  // carriers already counts as a move.
  const install = settings.engineInstall();
  // A read that fails cannot say this is still the library the backup started
  // on, so it counts as moved and nothing more is written or uploaded.
  const libraryMoved = (): boolean => {
    try {
      return settings.engineInstall() !== install;
    } catch {
      return true;
    }
  };

  // Nothing leaves the phone unencrypted, and nothing is sealed under a key the
  // athlete cannot recover, so the run writes and sends nothing until then. A
  // plain record an earlier version left stays on the phone, out of the device
  // backup, until a sealed run replaces it.
  const read = await readBackupSeal();
  if (read === SEAL_WITHHELD) {
    const plain = platformRecordUri();
    if (plain) excludeExistingFromBackup(plain);
    writeWaitingOnKey(true);
    return WAITING_ON_RECOVERY_KEY;
  }
  const seal = read;

  const targets = await carriersToRun(force);
  if (!targets) {
    if (!libraryMoved()) await sendOwedObjects(libraryMoved);
    return NOTHING_WRITTEN;
  }
  if (libraryMoved()) return NOTHING_WRITTEN;

  const timestamp = new Date().toISOString();
  const carriers: Record<string, CarrierOutcome> = {};

  try {
    const recordPath = platformRecordUri();
    if (!recordPath) throw new Error('Device documents directory not available');
    // The engine seals exactly when it is handed a seal, and the sealed file
    // takes the `.sealed` name and removes the plain zip, so every carrier is
    // handed whichever file the run wrote.
    const sealed = seal !== undefined;
    await inBackupSlot(() =>
      libraryMoved()
        ? Promise.resolve()
        : engine.runRecordBackup(plainUriPath(recordPath), RecordScope.Automatic, seal)
    );
    if (libraryMoved()) return NOTHING_WRITTEN;
    const writtenUri = platformRecordUri(sealed) ?? recordPath;
    // This library wrote the zip, so a later launch never offers it back.
    markPlatformRecordAnswered();
    stampDestination('device', Date.now());

    const fileInfo = await FileSystem.getInfoAsync(writtenUri);
    if (!fileInfo.exists) {
      throw new Error('Record archive was not created');
    }
    if (sealed) writeWaitingOnKey(false);
    clearBackupFailure(DEVICE_FAILURE_ID);

    const entry: Omit<BackupEntry, 'id'> = {
      timestamp,
      sizeBytes: 'size' in fileInfo ? fileInfo.size || 0 : 0,
      appVersion: APP_VERSION,
      sealed,
    };

    // Each read once, and only when a carrier has taken that zip to compare against.
    const fingerprints = new Map<string, Promise<ZipFingerprint>>();
    const sentZip = (path: string) => (): Promise<ZipFingerprint> => {
      let fingerprint = fingerprints.get(path);
      if (!fingerprint) {
        fingerprint = zipFingerprint(path);
        fingerprints.set(path, fingerprint);
      }
      return fingerprint;
    };
    // A carrier that cannot be tried now is owed the zip, and leaves the stamp
    // unwritten. A permanent failure is shown to the athlete instead, and the
    // stamp is not written when nothing at all took the zip.
    const owed: string[] = [];
    const wasOwed = new Set(getOwedCarriers());
    // Whether a copy is owed for a reason that passes, which the next trigger
    // retries. One waiting on a sign-in does not hold the schedule back.
    let anyOwedPassing = false;
    let anyFailed = false;
    let anyWritten = false;
    for (const carrier of backupCarriers) {
      if (targets !== 'all' && !targets.has(carrier.id)) {
        // An owed carrier this run did not reach is waiting on the athlete.
        if (wasOwed.has(carrier.id)) owed.push(carrier.id);
        continue;
      }
      if (libraryMoved()) return { wroteZip: false, carriers: {} };
      if (!(await carrier.isAvailable())) {
        if (carrier.addressProblem?.()) {
          recordBackupFailure(carrier.id, addressFailure('Back up', 'refused'));
          carriers[carrier.id] = { status: 'failed', kind: 'address' };
          anyFailed = true;
          continue;
        }
        log.log(`${carrier.id} not set up, skipping`);
        carriers[carrier.id] = { status: 'skipped', reason: 'unavailable' };
        continue;
      }
      if (libraryMoved()) return NOTHING_WRITTEN;
      if (carrier.isRemote && !(await isRadioUp())) {
        log.log(`Radio is down, keeping platform archive for a later ${carrier.id} upload`);
        carriers[carrier.id] = { status: 'skipped', reason: 'no-radio' };
        owed.push(carrier.id);
        anyOwedPassing = true;
        continue;
      }
      let backupId = '';
      try {
        if (libraryMoved()) return NOTHING_WRITTEN;
        backupId = await carrier.upload(writtenUri, entry);
        if (libraryMoved()) return NOTHING_WRITTEN;
        await verifyCarrierCopy(carrier, backupId, sentZip(writtenUri));
      } catch (error) {
        const msg = errorMessage(error);
        log.warn(`Auto-backup to ${carrier.id} failed:`, msg);
        if (libraryMoved()) return NOTHING_WRITTEN;
        recordBackupFailure(carrier.id, error);
        const kind = isBackupTransferError(error) ? error.kind : 'unknown';
        carriers[carrier.id] = { status: 'failed', kind };
        anyFailed = true;
        if (!isBackupTransferError(error) || error.keepsCopyOwed) owed.push(carrier.id);
        if (!isBackupTransferError(error) || !error.permanent) anyOwedPassing = true;
        continue;
      }
      if (libraryMoved()) return NOTHING_WRITTEN;
      await pruneCarrier(carrier, backupId);
      if (sealed) await removePlainBackups(carrier);
      clearBackupFailure(carrier.id);
      stampDestination(carrier.id, Date.now());
      carriers[carrier.id] = { status: 'written' };
      anyWritten = true;
    }

    writeOwedCarriers(owed);
    // A carrier that took the zip settles the schedule. The ones that failed
    // passingly stay in the owed list and are retried alone, so the zip is not
    // rewritten and re-sent to carriers that already hold it.
    if (anyWritten || (!anyOwedPassing && !anyFailed))
      settings.setSetting(SETTING_LAST_BACKUP, String(Date.now()));
    if (libraryMoved()) return NOTHING_WRITTEN;
    log.log(`Record backup complete: ${entry.sizeBytes} bytes`);
    await carryRidePacks(engine, seal, carriers, libraryMoved);
    return { wroteZip: true, carriers };
  } catch (error) {
    const msg = errorMessage(error);
    log.warn('Auto-backup failed:', msg);
    if (libraryMoved()) return NOTHING_WRITTEN;
    // A stop the athlete asked for wrote nothing and is not a failure.
    if (engineErrorTag(error) !== 'Cancelled') recordDeviceFailure();
    // Rethrow the original so the caller keeps the failure kind
    throw error instanceof Error ? error : new Error(msg);
  }
}

/**
 * Stage and carry the ride packs once the record is carried and stamped. Only
 * a library with a backup key has packs. A ride's damaged track or series is
 * first restored from the packs the carriers that took the record hold. Those
 * carriers then receive the new packs, and every other carrier that is on is
 * owed them.
 */
async function carryRidePacks(
  engine: NonNullable<ReturnType<typeof getEngine>>,
  seal: FfiSeal | undefined,
  outcomes: Record<string, CarrierOutcome>,
  libraryMoved: () => boolean
): Promise<void> {
  if (seal === undefined || !ridePackStagingUri() || libraryMoved()) return;
  const recipients = backupCarriers.filter((c) => outcomes[c.id]?.status === 'written');
  const absent = backupCarriers
    .filter((c) => outcomes[c.id]?.status !== 'written')
    .map((c) => c.id);
  try {
    // Before the months are sealed again, so a month holding a damaged part is
    // restored from the copy the carriers hold rather than sealed over it.
    await repairFromCarrierPacks(engine, recipients, seal, { stillCurrent: () => !libraryMoved() });
  } catch (error) {
    log.warn('Restoring from the ride packs failed:', errorMessage(error));
  }
  if (libraryMoved()) return;
  try {
    await carryStagedPacks(
      (dir, sealed) => engine.runPackBackup(plainUriPath(dir), sealed),
      seal,
      recipients,
      absent,
      () => !libraryMoved()
    );
  } catch (error) {
    log.warn('Carrying the ride packs failed:', errorMessage(error));
  }
}

/** A trigger with no record owed sends the objects carriers are still owed. */
async function sendOwedObjects(libraryMoved: () => boolean): Promise<void> {
  const owedIds = new Set(carriersOwedObjects());
  const ready: BackupBackend[] = [];
  for (const carrier of backupCarriers) {
    if (!owedIds.has(carrier.id)) continue;
    if (!(await carrier.isAvailable())) continue;
    if (carrier.isRemote && !(await isRadioUp())) continue;
    ready.push(carrier);
  }
  if (ready.length === 0 || libraryMoved()) return;
  try {
    await carryOwedObjects(ready, () => !libraryMoved());
  } catch (error) {
    log.warn('Carrying the owed ride packs failed:', errorMessage(error));
  }
}

/**
 * Delete the zips a carrier the athlete cannot browse no longer keeps. A failure
 * here is logged and nothing more: the run's own copy is already confirmed, and
 * the next run prunes again.
 */
async function pruneCarrier(carrier: BackupBackend, writtenId: string): Promise<void> {
  if (!carrier.prune) return;
  try {
    await carrier.prune(writtenId);
  } catch (error) {
    log.warn(`Pruning old backups on ${carrier.id} failed:`, errorMessage(error));
  }
}

function plainUriPath(uri: string): string {
  return uri.startsWith('file://') ? uri.slice(7) : uri;
}

/**
 * Fetch the copy a carrier now holds and compare it with the zip that was sent,
 * so a truncated or dropped write is never stamped as a backup. A copy that
 * differs, or that cannot be read, throws `unverified`, which passes on its own
 * and leaves the carrier owed. A fetch the carrier refuses keeps its own kind,
 * so a lapsed sign-in or refused read is shown rather than resent. The fetched
 * copy is deleted either way.
 */
async function verifyCarrierCopy(
  carrier: BackupBackend,
  backupId: string,
  sentZip: () => Promise<ZipFingerprint>
): Promise<void> {
  const operation = 'Read back backup';
  let copyUri: string | null = null;
  try {
    copyUri = await readBackCopyUri(`${carrier.id}-${backupId}`);
    await carrier.download(backupId, copyUri);
    const [held, sent] = await Promise.all([zipFingerprint(copyUri), sentZip()]);
    if (held.sha256 !== sent.sha256 || held.size !== sent.size) {
      throw new BackupTransferError(
        operation,
        'unverified',
        `${operation} failed: the copy does not match the zip sent (${held.size} of ${sent.size} bytes)`
      );
    }
  } catch (error) {
    if (isBackupTransferError(error)) throw error;
    const detail = errorMessage(error);
    throw new BackupTransferError(operation, 'unverified', `${operation} failed: ${detail}`);
  } finally {
    if (copyUri) await FileSystem.deleteAsync(copyUri, { idempotent: true }).catch(() => {});
  }
}

/**
 * The athlete has just signed in to a carrier again. Its standing failure
 * clears, and a copy it is still owed goes now rather than at the next run.
 */
export async function onBackupCarrierSignedIn(carrierId: string): Promise<BackupRunResult> {
  clearBackupFailure(carrierId);
  if (!getOwedCarriers().includes(carrierId)) return NOTHING_WRITTEN;
  return performBackup();
}

/**
 * Whether the device has a radio at all. A read that throws counts as up, so
 * a permission problem or an unimplemented platform never costs a backup.
 */
async function isRadioUp(): Promise<boolean> {
  try {
    const state = await Network.getNetworkStateAsync();
    return state.isConnected !== false && state.isInternetReachable !== false;
  } catch {
    return true;
  }
}

/**
 * Trigger: call after sync completion.
 * Only backs up if auto-backup is enabled and enough time has passed.
 */
export function onSyncComplete(): void {
  performBackup().catch(() => {});
}

/**
 * Trigger: call when app goes to background.
 * Uses the standard 24h throttle. Settles once the run has ended, whatever
 * its outcome, so the caller can give it time before the process is suspended.
 */
export function onAppBackground(): Promise<void> {
  return performBackup().then(
    () => undefined,
    () => undefined
  );
}

/**
 * Trigger: call when app comes to foreground.
 * Backs up if the last backup is > 7 days old, or sends a copy still owed.
 */
export function onAppForeground(): void {
  if (!anythingOwedDue()) {
    if (!isAutoBackupEnabled()) return;

    const lastBackup = getLastBackupTimestamp();
    if (lastBackup && Date.now() - lastBackup < STALE_INTERVAL_MS) return;
  }

  performBackup().catch(() => {});
}

/**
 * Trigger: call when the device comes back online.
 * Runs only while a copy is still owed.
 */
export function onBackupReconnect(): void {
  if (!anythingOwedDue()) return;
  performBackup().catch(() => {});
}

// WebDAV config re-exported from webdavConfig.ts (avoids circular dep with webdavBackend)
export {
  getWebdavConfig,
  initWebdavConfig,
  setWebdavConfig,
  clearWebdavConfig,
  webdavUrlProblem,
} from './webdavConfig';
export type { WebdavConfig, WebdavUrlProblem } from './webdavConfig';
