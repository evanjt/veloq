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
import { thisWriter } from '@/features/settings/lib/backup/backupEntryLabel';
import { inBackupSlot } from '@/features/settings/lib/backup/backupSlot';
import {
  forgetRetiredSeals,
  readBackupSeal,
  readHeldBackupKeyId,
  readRetiredSeal,
  SEAL_WITHHELD,
} from '@/features/settings/lib/backup/backupSeal';
import { findPackOffer, runPackRestore } from '@/features/settings/lib/backup/packRestore';
import type { PackOfferEngine } from '@/features/settings/lib/backup/restorePackOffer';
import { platformKey } from '@/features/settings/lib/platformKey';
import { debug } from '@/shared/debug/debug';
import type { BackupCarrier, BackupEntry } from './backends/types';
import { backupCarriers } from './backends/carriers';
import { carrierIsSetUp } from './backends/carrierSetUp';
import { ensureWebdavConfigRead } from './webdavConfig';
import { resumeConsentedOwedPacks } from './owedPackTrigger';
import {
  deviceOwedLedger,
  forgetOwedPackOffer,
} from '@/features/settings/lib/backup/owedPackLedger';
import { useWhatsNewStore } from '@/features/settings/stores/WhatsNewStore';
import { forgetBackupFolder } from './backends/folderBackend';
import { removeRetiredKeySets, retiredSealAt, type RetirementDeps } from './keyRetirement';
import { forgetGoogleDrive } from './backends/googleDriveBackend';
import {
  addressFailure,
  BackupTransferError,
  isBackupTransferError,
  type BackupFailureKind,
} from './backends/errors';
import {
  carriersOwedObjects,
  carryOwedObjects,
  beginRidePackRun,
  carryStagedPacks,
  carryStagedWellness,
  chooseDeleteAnyway,
  clearUnownedStaged,
  forgetOwedObjects,
  forgetOwedObjectsOutside,
  holdsObjects,
  isPacksHeldRefusal,
  readCarrierListing,
  readDeleteAnyway,
  recordSuperseded,
  writeRetirementHolds,
  ridePackStagingUri,
  ridePackStopRequested,
} from './ridePacks';
import { repairFromCarrierPacks, type PackRepairEngine } from './packRepair';
import { forgetBackupScopes, readBackupScopes, type BackupScopes } from './backupScopes';
import { backupFileName } from './backends/backupName';
import { zipFingerprint, type ZipFingerprint } from './zipFingerprint';
import { toHex } from '@/shared/format/hex';
import { readBackCopyUri } from '@/shared/storage/cacheFiles';
import { TIME } from '@/shared/app/time';
import { errorMessage } from '@/shared/format/errorMessage';
import { plainPath } from '@/shared/native/plainPath';
import { isDeviceCopyStopped } from '@/shared/native/backupFolder';
import {
  DEVICE_FAILURE_ID,
  SETTING_AUTO_BACKUP_ENABLED,
  SETTING_DESTINATION_STAMPS,
  SETTING_ICLOUD_ENABLED,
  SETTING_ICLOUD_NOTICE_ANSWERED,
  SETTING_LAST_BACKUP,
  SETTING_LAST_FAILURE,
  SETTING_FAILURE_TARGETS,
  SETTING_LAST_ATTEMPT,
  SETTING_LAST_RECORD_SEALED,
  SETTING_OBJECT_CARRIERS,
  SETTING_OWED_CARRIERS,
  SETTING_OWED_ASKED,
  dropScheduledOwedCarriers,
  SETTING_FOREIGN_RECORD_ANSWERED,
  dropUnknownOwedCarriers,
  SETTING_PLATFORM_RECORD_ANSWERED,
  SETTING_RETIRED_BACKEND_ID,
  SETTING_WAITING_ON_KEY,
  anythingOwedDue,
  clearBackupFailure,
  objectFailureId,
  getDestinationLastBackup,
  getLastBackupTimestamp,
  getOwedCarriers,
  isAutoBackupEnabled,
  notifyPausedForKey,
  owedCarriersDue,
  recordBackupFailure,
  recordDeviceFailure,
  recordKeyReadFailure,
  clearKeyReadFailure,
  backupAttemptHolds,
  forgetBackupAttempt,
  writeBackupAttempt,
  getRecordedFailures,
  destinationRetargeted,
  destinationSent,
  endDestination,
  startDestination,
  type BackupDestination,
  copyInHand,
  setCopyInHand,
  SETTING_COPY_IN_HAND,
  carryWebdavStamp,
  skipDestination,
  writeObjectCarriers,
  writeWaitingOnKey,
} from './backupLedger';
import { writeSettingNow } from '@/shared/storage/settingsStorage';

export {
  backupRowDate,
  getBackupFailures,
  objectFailureId,
  getRecordedFailures,
  getDestinationLastBackup,
  getLastBackupFailure,
  getLastBackupTimestamp,
  hasEarlierIcloudBackups,
  isAutoBackupEnabled,
  isBackupPausedForRecoveryKey,
  pruneStaleDestinationStamps,
  subscribeBackupPausedForKey,
} from './backupLedger';
export type { BackupDestination, BackupFailure, BackupRowDate } from './backupLedger';

const log = debug.create('AutoBackup');

const APP_VERSION = Constants.expoConfig?.version ?? '0.0.0';

const MIN_INTERVAL_MS = TIME.DAY; // 24 hours
const STALE_INTERVAL_MS = 7 * TIME.DAY; // 7 days

/** Enable or disable auto-backup. */
export function setAutoBackupEnabled(enabled: boolean): boolean {
  const stored = writeSettingNow(SETTING_AUTO_BACKUP_ENABLED, enabled ? '1' : '0');
  // Off writes nothing more on the schedule's word, so what it still owed goes with it.
  if (stored && !enabled) dropScheduledOwedCarriers();
  notifyPausedForKey();
  return stored;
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
 * Settles a carrier's stored setup before a run reads it. A stored http WebDAV
 * address that answers over https moves to that form here, and its last-backup
 * stamp moves with it, so the password is not sent in the clear again.
 */
async function settleCarrier(carrier: BackupCarrier): Promise<void> {
  await carrier.settle?.();
  const holdsBackups = carrier.id === 'webdav' && getDestinationLastBackup('webdav') !== null;
  const moved = await carrier.upgradeAddress?.({ holdsBackups });
  if (moved) carryWebdavStamp(moved.from, moved.to);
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
    SETTING_LAST_RECORD_SEALED,
    SETTING_LAST_FAILURE,
    SETTING_FAILURE_TARGETS,
    SETTING_LAST_ATTEMPT,
    SETTING_OWED_CARRIERS,
    SETTING_OWED_ASKED,
    SETTING_OBJECT_CARRIERS,
    SETTING_WAITING_ON_KEY,
    SETTING_DESTINATION_STAMPS,
    SETTING_COPY_IN_HAND,
    SETTING_ICLOUD_ENABLED,
    SETTING_ICLOUD_NOTICE_ANSWERED,
  ]) {
    settings.deleteSetting(key);
  }
  notifyPausedForKey();
  forgetOwedObjects();
  forgetBackupScopes();
  forgetOwedPackOffer();
  useWhatsNewStore.getState().clearPackOffer();
  forgetBackupFolder();
  // The Google grant stays until the athlete removes Veloq in their Google account.
  void forgetGoogleDrive();
}

/** Whether the platform zip needs no offer on this library. */
export function isPlatformRecordAnswered(): boolean {
  return settings.getSetting(SETTING_PLATFORM_RECORD_ANSWERED) === '1';
}

/** Record that the zip in the documents directory needs no offer. */
export function markPlatformRecordAnswered(): void {
  writeSettingNow(SETTING_PLATFORM_RECORD_ANSWERED, '1');
}

/** Whether the athlete has answered for the sealed record another library left here. */
export function isForeignRecordAnswered(): boolean {
  return settings.getSetting(SETTING_FOREIGN_RECORD_ANSWERED) === '1';
}

/**
 * Let the next run write over the record another library left on the phone. Only the athlete's
 * own answer for that record sets it, never a card for another place.
 */
export function answerForeignRecord(): void {
  writeSettingNow(SETTING_FOREIGN_RECORD_ANSWERED, '1');
}

/** Read records awaiting a matching activity or ground for the backup screen. */
export async function getUnplacedBackupRecords(): Promise<FfiUnplacedRecord[]> {
  const engine = getEngine();
  return engine ? engine.getUnplacedBackupRecords() : [];
}

/** Whether the automatic schedule is due a run. */
function isScheduledBackupDue(): boolean {
  if (!isAutoBackupEnabled()) return false;
  // A run that every destination refused for good waits for the next daily slot.
  if (backupAttemptHolds(MIN_INTERVAL_MS)) return false;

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

async function anyCarrierAvailable(): Promise<boolean> {
  for (const carrier of backupCarriers) {
    await settleCarrier(carrier);
    if (carrier.unread?.() || (await carrier.isAvailable())) return true;
  }
  return false;
}

/** What one carrier did in a run. */
export type CarrierOutcome =
  | { status: 'written' }
  | { status: 'skipped'; reason: 'unavailable' | 'no-radio' | 'unread' }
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
 * owed carriers, or none, and a forced one started under another key or install
 * writes nothing, so a forced call that meets either waits for it and then runs
 * its own. Forced calls arriving meanwhile share that one follow-up,
 * and so does any trigger, since the follow-up reaches every carrier.
 */
let inFlight: {
  run: Promise<BackupRunResult>;
  forced: boolean;
  key: string | null;
  install: unknown;
} | null = null;
let forcedFollowUp: Promise<BackupRunResult> | null = null;
const runningListeners = new Set<(running: boolean) => void>();

/** Whether a backup is going, from any trigger, including a follow-up waiting its turn. */
export function isBackupRunning(): boolean {
  return inFlight !== null || forcedFollowUp !== null;
}

/**
 * Calls the listener with whether a backup is going each time one starts or ends, so a screen
 * that opens mid-run follows it to its end whichever trigger started it.
 */
export function subscribeBackupRunning(listener: (running: boolean) => void): () => void {
  runningListeners.add(listener);
  return () => {
    runningListeners.delete(listener);
  };
}

function publishRunning(): void {
  const running = isBackupRunning();
  for (const listener of runningListeners) listener(running);
}

// The athlete's stop for the whole run: checked between destinations and before a queued run.
let runStopRequested = false;

/**
 * Ask the backup run going, or the forced run queued behind it, to stop. The destination in hand
 * finishes its upload and the rest stay owed. Answers whether a run was there to stop.
 */
export function requestBackupRunStop(): boolean {
  if (!inFlight && !forcedFollowUp) return false;
  runStopRequested = true;
  return true;
}

/** The key and install a run starts under, read before it first awaits. */
function runScope(): { key: string | null; install: unknown } {
  let install: unknown = null;
  try {
    install = settings.engineInstall();
  } catch {
    // An install that cannot be read matches nothing, so a forced call queues.
    install = {};
  }
  return { key: readHeldBackupKeyId(), install };
}

function startRun(force: boolean): Promise<BackupRunResult> {
  runStopRequested = false;
  const scope = runScope();
  const run = runBackupOnce(force).finally(() => {
    inFlight = null;
    publishRunning();
  });
  inFlight = { run, forced: force, ...scope };
  publishRunning();
  return run;
}

/**
 * Write the record archive and hand it to every available carrier.
 * A run that is skipped resolves with nothing written.
 */
export async function performBackup(force = false): Promise<BackupRunResult> {
  if (forcedFollowUp) return forcedFollowUp;
  if (!inFlight) return startRun(force);
  if (!force) return inFlight.run;
  // A run that started under another key or install ends with nothing written, so a forced call
  // joins only one under the present key and install.
  const now = runScope();
  if (inFlight.forced && inFlight.key === now.key && inFlight.install === now.install) {
    return inFlight.run;
  }
  // The run in flight has cleared its slot by the time this continues, so the
  // follow-up never asks Rust for a second archive beside it.
  const follow = inFlight.run
    .catch(() => undefined)
    .then(() => {
      forcedFollowUp = null;
      if (runStopRequested) {
        runStopRequested = false;
        // No run follows, so a screen following this one hears that it ended.
        publishRunning();
        return NOTHING_WRITTEN;
      }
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
      return settings.engineInstall() !== install || readHeldBackupKeyId() !== startedUnder;
    } catch {
      return true;
    }
  };

  // With no place chosen, the device copy included, the schedule writes nothing and owes nothing,
  // and a failure the phone kept from runs nobody chose is forgotten. Checked before the key is
  // read, so a key that cannot be read shows no failure for a library that chose nothing.
  if (!force && isDeviceCopyStopped() && !(await anyCarrierAvailable())) {
    clearBackupFailure(DEVICE_FAILURE_ID);
    clearKeyReadFailure();
    return NOTHING_WRITTEN;
  }

  // Nothing leaves the phone unencrypted, and nothing is sealed under a key the
  // athlete cannot recover, so the run writes and sends nothing until then. A
  // plain record an earlier version left stays on the phone until a sealed run
  // replaces it; the launch keeps it out of the device backup.
  let read: Awaited<ReturnType<typeof readBackupSeal>>;
  try {
    read = await readBackupSeal();
  } catch (error) {
    // A key that cannot be read stops every trigger, so each one records it for the status line,
    // and the next good read clears it, due or not.
    recordKeyReadFailure();
    throw error;
  }
  clearKeyReadFailure();
  // The key the run starts under: a change of the recovery key makes a new one,
  // and nothing more is written or sent under the old.
  const startedUnder = readHeldBackupKeyId();
  if (read === SEAL_WITHHELD) {
    writeWaitingOnKey(true);
    return WAITING_ON_RECOVERY_KEY;
  }
  const seal = read;

  const scopes = readBackupScopes();
  const targets = await carriersToRun(force);
  if (!targets) {
    if (!libraryMoved()) {
      await sendOwedObjects(libraryMoved, scopes);
      await removeRetiredSets(seal, scopes, libraryMoved);
    }
    return NOTHING_WRITTEN;
  }
  if (libraryMoved()) return NOTHING_WRITTEN;
  const timestamp = new Date().toISOString();
  const carriers: Record<string, CarrierOutcome> = {};

  try {
    const recordPath = platformRecordUri();
    const writtenUri = platformRecordUri(true);
    if (!recordPath || !writtenUri) throw new Error('Device documents directory not available');
    // A sealed record from another library is the device's own, and a run would replace it before
    // the athlete has been asked. Nothing is written until the offer is answered.
    if (await holdsUnansweredForeignRecord(engine, toHex(seal.keyId))) {
      throw new Error(
        'The record on this phone belongs to another library and has not been answered, so nothing is written'
      );
    }
    const writer = thisWriter();
    // The engine seals the record, and the sealed file takes the `.sealed` name
    // and removes the plain zip, so every carrier is handed the sealed file.
    await inBackupSlot(() =>
      libraryMoved()
        ? Promise.resolve()
        : engine.runRecordBackup(plainPath(recordPath), RecordScope.Automatic, seal, writer)
    );
    if (libraryMoved()) return NOTHING_WRITTEN;
    // This library wrote the zip, so a later launch never offers it back.
    markPlatformRecordAnswered();

    const fileInfo = await FileSystem.getInfoAsync(writtenUri);
    if (!fileInfo.exists) {
      throw new Error('Record archive was not created');
    }
    // Carriers name the file they are handed from the caller's word, so the bytes are checked
    // here, before any carrier takes them.
    await requireSealedUnder(engine, writtenUri, seal);
    writeWaitingOnKey(false);
    // The record is on the phone and sealed, so the phone is stamped and its failure forgotten.
    destinationSent(DEVICE_FAILURE_ID);

    const { deviceName, installId } = writer;
    const entry: Omit<BackupEntry, 'id'> = {
      timestamp,
      sizeBytes: 'size' in fileInfo ? fileInfo.size || 0 : 0,
      appVersion: APP_VERSION,
      ...(deviceName ? { deviceName } : {}),
      ...(installId ? { installId } : {}),
      sealed: true,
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
    // stamp is not written when nothing at all took the zip. The engine keeps the owed list
    // from each destination's step, and a carrier the run does not reach stays as it was.
    dropUnknownOwedCarriers();
    // Whether a copy is owed for a reason that passes, which the next trigger
    // retries. One waiting on a sign-in does not hold the schedule back.
    let anyOwedPassing = false;
    let anyFailed = false;
    let anyWritten = false;
    // Set when the athlete stopped the backup while an upload was in flight.
    let stopped = false;
    for (const carrier of backupCarriers) {
      // An owed carrier this run does not reach is waiting on the athlete.
      if (targets !== 'all' && !targets.has(carrier.id)) continue;
      if (libraryMoved()) return { wroteZip: false, carriers: {} };
      if (runStopRequested) {
        stopped = true;
        // A destination the stop kept from its copy is owed it.
        if (carrier.takes(scopes)) {
          skipDestination(carrier.id, true, force);
          anyOwedPassing = true;
        }
        continue;
      }
      // A carrier that may not hold these scopes is left out, and nothing is owed to it.
      await settleCarrier(carrier);
      if (!carrier.takes(scopes)) {
        log.log(`${carrier.id} does not take these scopes, skipping`);
        const refusal = carrier.scopeRefusal?.(scopes);
        if (refusal) {
          recordBackupFailure(carrier.id, refusal, force);
          carriers[carrier.id] = { status: 'failed', kind: refusal.kind };
          anyFailed = true;
          continue;
        }
        skipDestination(carrier.id, false, force);
        carriers[carrier.id] = { status: 'skipped', reason: 'unavailable' };
        continue;
      }
      if (!(await carrier.isAvailable())) {
        if (carrier.addressProblem?.()) {
          recordBackupFailure(carrier.id, addressFailure('Back up', 'refused'), force);
          carriers[carrier.id] = { status: 'failed', kind: 'address' };
          anyFailed = true;
          continue;
        }
        if (carrier.unread?.()) {
          // Its setup could not be read, which is not the same as none: the copy is owed.
          log.log(`${carrier.id} setup could not be read, keeping the copy owed`);
          carriers[carrier.id] = { status: 'skipped', reason: 'unread' };
          skipDestination(carrier.id, true, force);
          anyOwedPassing = true;
          continue;
        }
        log.log(`${carrier.id} not set up, skipping`);
        skipDestination(carrier.id, false, force);
        carriers[carrier.id] = { status: 'skipped', reason: 'unavailable' };
        continue;
      }
      if (libraryMoved()) return NOTHING_WRITTEN;
      if (carrier.isRemote && !(await isRadioUp())) {
        log.log(`Radio is down, keeping platform archive for a later ${carrier.id} upload`);
        carriers[carrier.id] = { status: 'skipped', reason: 'no-radio' };
        skipDestination(carrier.id, true, force);
        anyOwedPassing = true;
        continue;
      }
      await removeCopyInHand(carrier);
      // A refused delete keeps the name noted, and this run's upload would write over it.
      if (copyInHand(carrier.id) !== null) {
        carriers[carrier.id] = { status: 'failed', kind: 'unknown' };
        anyFailed = true;
        anyOwedPassing = true;
        // A failure that passes keeps the destination on the engine's owed list.
        const kept = new BackupTransferError('Back up', 'unverified', 'Earlier copy not removed');
        if (!recordBackupFailure(carrier.id, kept, force)) {
          stopped = true;
          break;
        }
        continue;
      }
      // The engine is told each upload opens and how it ends, so the jobs row reads it running,
      // and a stop the athlete asks for meanwhile ends the loop once this destination ends.
      if (!startDestination(carrier.id)) {
        stopped = true;
        break;
      }
      let open = true;
      const end = (goOn: boolean): void => {
        open = false;
        if (!goOn) stopped = true;
      };
      try {
        let backupId = '';
        const intendedName = backupFileName(entry.timestamp, entry.sealed);
        try {
          if (libraryMoved()) return NOTHING_WRITTEN;
          if (carrier.deleteBackup) setCopyInHand(carrier.id, intendedName);
          backupId = await carrier.upload(writtenUri, entry);
          if (libraryMoved()) return NOTHING_WRITTEN;
          await verifyCarrierCopy(carrier, backupId, sentZip(writtenUri));
          setCopyInHand(carrier.id, null);
        } catch (error) {
          if (backupId && !libraryMoved()) await removeCopyInHand(carrier);
          const msg = errorMessage(error);
          log.warn(`Auto-backup to ${carrier.id} failed:`, msg);
          if (libraryMoved()) return NOTHING_WRITTEN;
          end(recordBackupFailure(carrier.id, error, force));
          const kind = isBackupTransferError(error) ? error.kind : 'unknown';
          carriers[carrier.id] = { status: 'failed', kind };
          anyFailed = true;
          if (!isBackupTransferError(error) || !error.permanent) anyOwedPassing = true;
          if (stopped) break;
          continue;
        }
        if (libraryMoved()) return NOTHING_WRITTEN;
        await pruneCarrier(carrier, backupId);
        // A wipe while pruning must not leave this date in the next library.
        if (libraryMoved()) return NOTHING_WRITTEN;
        end(destinationSent(carrier.id));
        carriers[carrier.id] = { status: 'written' };
        anyWritten = true;
        if (stopped) break;
      } finally {
        // A return for a moved library, or a throw, still ends the upload in the engine.
        if (open) endDestination(carrier.id);
      }
    }
    // A carrier that took the zip settles the schedule. The ones that failed
    // passingly stay in the owed list and are retried alone, so the zip is not
    // rewritten and re-sent to carriers that already hold it.
    // The stamp goes first, so a kill between the two writes leaves the older mark.
    if (anyWritten || (!anyOwedPassing && !anyFailed)) {
      writeSettingNow(SETTING_LAST_BACKUP, String(Date.now()));
      writeSettingNow(SETTING_LAST_RECORD_SEALED, '1');
      forgetBackupAttempt();
    } else if (!anyOwedPassing && anyFailed) {
      writeBackupAttempt();
    } else {
      forgetBackupAttempt();
    }
    if (libraryMoved()) return NOTHING_WRITTEN;
    log.log(`Record backup complete: ${entry.sizeBytes} bytes`);
    // A stop sends nothing more, so the ride packs wait for the next run.
    if (stopped) return { wroteZip: true, carriers };
    const superseded = await carryRidePacks(engine, seal, carriers, libraryMoved, scopes);
    await removeRetiredSets(seal, scopes, libraryMoved, superseded);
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
 * owed them. The wellness object follows the packs the same way, when the
 * athlete chose the wellness scope.
 */
async function carryRidePacks(
  engine: NonNullable<ReturnType<typeof getEngine>>,
  seal: FfiSeal,
  outcomes: Record<string, CarrierOutcome>,
  libraryMoved: () => boolean,
  scopes: BackupScopes
): Promise<string[]> {
  const superseded: string[] = [];
  beginRidePackRun();
  if (!ridePackStagingUri() || libraryMoved()) return superseded;
  if (await packRestoreOwed()) return superseded;
  // Objects owed for a scope the athlete has since turned off are not sent.
  await forgetOwedObjectsOutside(scopes, backupCarriers);
  const recipients = backupCarriers.filter((c) => outcomes[c.id]?.status === 'written');
  // Only a carrier that is set up is owed what it lacks. One that failed, is offline or could not
  // be read stays owed, so a destination added later is not owed the months from before.
  const absent: string[] = [];
  for (const c of backupCarriers) {
    const outcome = outcomes[c.id];
    if (!holdsObjects(c) || outcome?.status === 'written') continue;
    const setUp =
      outcome === undefined
        ? (await c.isAvailable()) || c.unread?.() === true
        : !(outcome.status === 'skipped' && outcome.reason === 'unavailable');
    if (setUp) absent.push(c.id);
  }
  // A run stages objects only when a carrier that holds them has the record or is set up. Staging
  // for none seals every month again for nobody and leaves the files behind.
  if (!recipients.some(holdsObjects) && absent.length === 0) {
    await clearUnownedStaged();
    return superseded;
  }
  // The engine owes a carrier every month it lacks only once it is named here.
  writeObjectCarriers([...recipients.filter(holdsObjects).map((c) => c.id), ...absent]);
  if (scopes.activity) {
    try {
      // Before the months are sealed again, so a month holding a damaged part is
      // restored from the copy the carriers hold rather than sealed over it.
      await repairFromCarrierPacks(engine, recipients, seal, {
        stillCurrent: () => !libraryMoved(),
      });
    } catch (error) {
      log.warn('Restoring from the ride packs failed:', errorMessage(error));
    }
    if (libraryMoved()) return superseded;
    let holders: string[] = [];
    try {
      const listing = await readCarrierListing(engine, recipients.filter(holdsObjects), seal);
      holders = listing.holders;
      // A carrier whose manifest was not read may hold rides this library lacks, so nothing is
      // sealed over its set this run.
      if (Object.keys(listing.failures).length > 0) {
        settleObjectFailures(listing.failures, recipients, 'packs');
      } else if (!libraryMoved()) {
        settleObjectFailures(
          await carryStagedPacks(
            async (dir, sealed) => {
              const run = await engine.runPackBackup(plainPath(dir), sealed, listing.rides);
              const gone = run.removed ?? [];
              superseded.push(...gone);
              // The engine names a superseded object once, so it goes on record before any delete.
              recordSuperseded(
                backupCarriers.filter(holdsObjects).map((c) => c.id),
                gone
              );
              return run;
            },
            seal,
            recipients,
            absent,
            () => !libraryMoved()
          ),
          recipients,
          'packs'
        );
      }
    } catch (error) {
      log.warn('Carrying the ride packs failed:', errorMessage(error));
      if (isPacksHeldRefusal(error)) await holdPacks(recipients, holders, seal);
      else recordObjectsDeviceFailure(error);
    }
  }
  if (libraryMoved() || !scopes.wellness || ridePackStopRequested()) return superseded;
  try {
    settleObjectFailures(
      await carryStagedWellness(
        (dir, sealed) => engine.runWellnessBackup(plainPath(dir), sealed, true),
        seal,
        recipients,
        absent,
        () => !libraryMoved()
      ),
      recipients,
      'other'
    );
  } catch (error) {
    log.warn('Carrying the wellness object failed:', errorMessage(error));
    recordObjectsDeviceFailure(error);
  }
  return superseded;
}

/**
 * Word a pack run the engine held for rides a carrier lists and this library lacks, and offer the
 * restore that ends the hold. The hold is the carriers' to settle, not the phone's, so it sits in
 * the objects slot of each carrier whose manifest lists rides. The offer is for the first of them,
 * through its newest record, which holds the key the packs open under. A hold already offered is
 * left as the athlete has it.
 */
async function holdPacks(
  recipients: readonly BackupCarrier[],
  holders: readonly string[],
  seal: FfiSeal
): Promise<void> {
  const held = recipients.filter((carrier) => holders.includes(carrier.id));
  for (const carrier of held) {
    recordBackupFailure(
      objectFailureId(carrier.id),
      new BackupTransferError(
        'Pack run',
        'packs_held',
        `The ride packs at ${carrier.id} hold activities this library does not`
      )
    );
  }
  if (deviceOwedLedger.read() !== null) return;
  for (const carrier of held) {
    try {
      const newest = (await carrier.listBackups())[0];
      if (!newest) continue;
      deviceOwedLedger.write({
        carrierId: carrier.id,
        entryId: newest.id,
        consented: false,
        held: true,
        keyId: toHex(seal.keyId),
      });
      return;
    } catch (error) {
      log.warn(`Listing the records at ${carrier.id} failed:`, errorMessage(error));
    }
  }
}

/**
 * Whether a restore still owes the athlete's ride packs. Until it has brought them back, the
 * packs and manifest a destination holds are the only copy, and a pack or manifest written from
 * this library would replace them with a thinner set.
 */
async function packRestoreOwed(): Promise<boolean> {
  const waiting = deviceOwedLedger.read();
  if (waiting === null) return false;
  // A debt to a destination that is no longer set up can never be paid, so it holds nothing.
  const carrier = backupCarriers.find((c) => c.id === waiting.carrierId);
  return carrier !== undefined && (await carrierIsSetUp(carrier));
}

/**
 * Keep what stopped each carrier's objects in its own slot, apart from the
 * carrier's record failure, which the next record clears. A failure that passes
 * on its own is kept out, as it is for the record. A carrier that owes nothing
 * is clear. Any step but the pack run leaves a pack hold alone.
 */
function settleObjectFailures(
  failures: Record<string, unknown>,
  carriers: readonly BackupCarrier[],
  step: 'packs' | 'other'
): void {
  const owedNow = new Set(carriersOwedObjects());
  const recorded = getRecordedFailures();
  for (const carrier of carriers) {
    const slot = objectFailureId(carrier.id);
    // A hold on the activity packs is the pack step's to word and to lift.
    if (step === 'other' && recorded[slot]?.kind === 'packs_held') continue;
    if (carrier.id in failures) recordBackupFailure(slot, failures[carrier.id]);
    else if (!owedNow.has(carrier.id)) clearBackupFailure(slot);
  }
}

/** A staging failure, a full phone included, is the phone's own failure. */
function recordObjectsDeviceFailure(error: unknown): void {
  if (engineErrorTag(error) !== 'Cancelled') recordDeviceFailure();
}

/**
 * Remove a retired key's records and objects from the destinations whose new
 * set is confirmed. A failure is logged and never fails the run.
 */
async function removeRetiredSets(
  seal: FfiSeal | undefined,
  scopes: BackupScopes,
  libraryMoved: () => boolean,
  superseded: string[] = []
): Promise<void> {
  const engine = getEngine();
  if (!engine || libraryMoved()) return;
  try {
    const report = await removeRetiredKeySets({
      ...retirementDeps(engine, seal, scopes),
      deleteAnyway: readDeleteAnyway(),
      superseded,
    });
    writeRetirementHolds(report.holds);
  } catch (error) {
    log.warn('Removing the retired key failed:', errorMessage(error));
  }
}

function retirementDeps(
  engine: NonNullable<ReturnType<typeof getEngine>>,
  seal: FfiSeal | undefined,
  scopes: BackupScopes
): RetirementDeps {
  return {
    heldKeyId: readHeldBackupKeyId(),
    heldSeal: seal,
    carriers: backupCarriers,
    engine,
    readPlatformKey: (keyId) => platformKey.readPlatformKey(keyId),
    removePlatformKey: (keyId) => platformKey.removePlatformKey(keyId),
    readRetiredSeal,
    forgetRetiredSeals,
    retargeted: (id) => destinationRetargeted(id as BackupDestination),
    scopes,
  };
}

/** The athlete chose Delete anyway: the old set at that destination goes once the new one is confirmed there. */
export async function deleteRetiredAnyway(keyId: string, destination: string): Promise<void> {
  chooseDeleteAnyway(keyId, destination);
  await removeHeldRetiredSets();
}

/**
 * Restore the activities a retired key's packs hold at a destination through the pack restore path,
 * then run the removal again, which clears the destination once the new set covers them.
 * Resolves to whether the old packs could be opened and read.
 */
export async function getRetiredRidesBack(keyId: string, destination: string): Promise<boolean> {
  const engine = getEngine();
  if (!engine) return false;
  const read = await readBackupSeal();
  const scopes = readBackupScopes();
  const deps = retirementDeps(engine, read === SEAL_WITHHELD ? undefined : read, scopes);
  const oldSeal = await retiredSealAt(deps, keyId, destination);
  const carrier = backupCarriers.find((c) => c.id === destination);
  if (!oldSeal || !carrier) return false;
  const restoreEngine = engine as unknown as PackOfferEngine;
  const offer = await findPackOffer(restoreEngine, carrier, oldSeal);
  if (!offer) return false;
  await runPackRestore(restoreEngine, carrier, oldSeal, offer);
  // The ride whose track or series is damaged is skipped by the import as held, so the old packs
  // repair it under the old seal too.
  await repairFromCarrierPacks(restoreEngine as unknown as PackRepairEngine, [carrier], oldSeal);
  await removeHeldRetiredSets();
  return true;
}

async function removeHeldRetiredSets(): Promise<void> {
  const read = await readBackupSeal();
  const install = settings.engineInstall();
  await removeRetiredSets(
    read === SEAL_WITHHELD ? undefined : read,
    readBackupScopes(),
    () => settings.engineInstall() !== install
  );
}

/** A trigger with no record owed sends the objects carriers are still owed. */
async function sendOwedObjects(libraryMoved: () => boolean, scopes: BackupScopes): Promise<void> {
  if (await packRestoreOwed()) return;
  await forgetOwedObjectsOutside(scopes, backupCarriers);
  const owedIds = new Set(carriersOwedObjects());
  const ready: BackupCarrier[] = [];
  for (const carrier of backupCarriers) {
    if (!owedIds.has(carrier.id)) continue;
    await settleCarrier(carrier);
    if (!(await carrier.isAvailable())) continue;
    if (carrier.isRemote && !(await isRadioUp())) continue;
    ready.push(carrier);
  }
  if (ready.length === 0 || libraryMoved()) return;
  try {
    settleObjectFailures(await carryOwedObjects(ready, () => !libraryMoved()), ready, 'other');
  } catch (error) {
    log.warn('Carrying the owed ride packs failed:', errorMessage(error));
  }
}

/**
 * Send what carriers were held back from, once nothing holds it. A run already
 * going may have passed the hold, so this waits for it and then starts its own.
 */
export async function sendHeldObjects(): Promise<void> {
  if (inFlight) await inFlight.run.catch(() => undefined);
  // A failure is recorded by the run, and the objects stay owed.
  await performBackup().catch(() => undefined);
}

/**
 * Whether the documents directory holds a sealed record whose key id is not `ownKeyId` (hex) while
 * the athlete has not answered for it. Reads only the header, so it needs no secret; a record that
 * cannot be read, or a plain one, is not foreign, and a key id not yet read (null) is unknown, and
 * unknown is not foreign.
 */
export async function holdsUnansweredForeignRecord(
  engine: NonNullable<ReturnType<typeof getEngine>>,
  ownKeyId: string | null
): Promise<boolean> {
  if (ownKeyId === null || isForeignRecordAnswered()) return false;
  const uri = platformRecordUri(true);
  if (!uri) return false;
  try {
    const keyId = await engine.sealedKeyId(plainPath(uri));
    return keyId !== undefined && toHex(keyId) !== ownKeyId;
  } catch {
    return false;
  }
}

/**
 * Refuse a record file that is not sealed under the key this run started with. A plain zip, or one
 * sealed under another key, is refused before any carrier is handed it.
 */
async function requireSealedUnder(
  engine: NonNullable<ReturnType<typeof getEngine>>,
  path: string,
  seal: FfiSeal
): Promise<void> {
  const keyId = await engine.sealedKeyId(plainPath(path));
  if (!keyId || toHex(keyId) !== toHex(seal.keyId)) {
    throw new Error("The record archive is not sealed under this run's key, so nothing is sent");
  }
}

/** The key id in a record's header, from a copy fetched and deleted again; null when unreadable. */
async function sealedRecordKeyId(carrier: BackupCarrier, backupId: string): Promise<string | null> {
  const engine = getEngine();
  if (!engine) return null;
  const copy = await readBackCopyUri(`prune-${carrier.id}-${backupId}`);
  try {
    await carrier.download(backupId, copy);
    const bytes = await engine.sealedKeyId(plainPath(copy));
    return bytes ? toHex(bytes) : null;
  } catch {
    return null;
  } finally {
    await FileSystem.deleteAsync(copy, { idempotent: true }).catch(() => {});
  }
}

/**
 * Delete the zips a carrier the athlete cannot browse no longer keeps. A failure
 * here is logged and nothing more: the run's own copy is already confirmed, and
 * the next run prunes again.
 */
async function pruneCarrier(carrier: BackupCarrier, writtenId: string): Promise<void> {
  if (!carrier.prune) return;
  try {
    const waiting = deviceOwedLedger.read();
    await carrier.prune(
      writtenId,
      (backupId) => sealedRecordKeyId(carrier, backupId),
      waiting?.carrierId === carrier.id ? waiting.entryId : undefined
    );
  } catch (error) {
    log.warn(`Pruning old backups on ${carrier.id} failed:`, errorMessage(error));
  }
}

/**
 * Delete the name a run began writing to a carrier and never read back, so a
 * short or empty file is not left listed as the newest backup. The name stays
 * noted when the carrier refuses the delete, and the next run tries again.
 */
async function removeCopyInHand(carrier: BackupCarrier): Promise<void> {
  const name = copyInHand(carrier.id);
  if (name === null) return;
  if (!carrier.deleteBackup) {
    setCopyInHand(carrier.id, null);
    return;
  }
  try {
    await carrier.deleteBackup(name);
    setCopyInHand(carrier.id, null);
  } catch (error) {
    log.warn(
      `Could not remove the unverified copy ${name} from ${carrier.id}:`,
      errorMessage(error)
    );
  }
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
  carrier: BackupCarrier,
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
  forgetBackupAttempt();
  if (!getOwedCarriers().includes(carrierId) && !carriersOwedObjects().includes(carrierId)) {
    return NOTHING_WRITTEN;
  }
  return performBackup();
}

/**
 * The athlete asked to send the copies owed again from the Backup job's page. Only the
 * destinations still owed are tried, so one that took its copy is not sent another.
 */
export async function sendOwedAgain(): Promise<BackupRunResult> {
  forgetBackupAttempt();
  return performBackup();
}

/**
 * Whether a destination the athlete has set up holds the objects: the ride packs and the wellness
 * object. That is a carrier which takes them and is available now. The backup screen words the
 * activity line and the months still to send from it. iCloud Drive takes the record alone, so it
 * never counts.
 */
export async function destinationHoldsObjects(): Promise<boolean> {
  for (const carrier of backupCarriers) {
    await carrier.settle?.();
    if (holdsObjects(carrier) && (await carrier.isAvailable())) return true;
  }
  return false;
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
  resumeConsentedOwedPacks().catch(() => {});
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
  // A server config the launch could not read is read again before deciding.
  ensureWebdavConfigRead().then(() => {
    if (!anythingOwedDue()) {
      if (!isAutoBackupEnabled()) return;

      const lastBackup = getLastBackupTimestamp();
      if (lastBackup && Date.now() - lastBackup < STALE_INTERVAL_MS) return;
    }

    performBackup().catch(() => {});
  });
}

/**
 * Trigger: call when the device comes back online.
 * Runs only while a copy is still owed.
 */
export function onBackupReconnect(): void {
  resumeConsentedOwedPacks().catch(() => {});
  if (!anythingOwedDue()) return;
  performBackup().catch(() => {});
}

// WebDAV config re-exported from webdavConfig.ts (avoids circular dep with webdavBackend)
export {
  getWebdavConfig,
  useWebdavConfigState,
  initWebdavConfig,
  setWebdavConfig,
  clearWebdavConfig,
  webdavUrlProblem,
} from './webdavConfig';
export type { WebdavConfig, WebdavUrlProblem } from './webdavConfig';
