/**
 * The backup ledger: what each run leaves on the device for the next one to
 * read. The settings keys, the stamp each destination took, the notice about
 * iCloud Drive, the last failure per carrier, the carriers still owed a copy and
 * the pause for the recovery key.
 */

import { settings } from 'veloqrs';
import { backupFolderTarget } from '@/shared/native/backupFolder';
import { backupCarriers } from './backends/carriers';
import { isBackupTransferError, type BackupFailureKind } from './backends/errors';
import { ICLOUD_CONTAINER } from './backends/icloudBackend';
import { getGoogleDriveAccount } from './googleDriveAccount';
import { carriersOwedObjects } from './ridePacks';
import { getWebdavConfig } from './webdavConfig';

export const SETTING_LAST_BACKUP = '__last_auto_backup';
/** Retired: the carrier set replaced the single chosen backend. */
export const SETTING_RETIRED_BACKEND_ID = '__backup_backend';
export const SETTING_AUTO_BACKUP_ENABLED = '__auto_backup_enabled';
// Diagnostic state rather than a preference, so deliberately not in PREFERENCE_KEYS
export const SETTING_LAST_FAILURE = '__last_backup_failure';
/**
 * When each destination last took a backup, and which server or folder that
 * was. A carrier's stamp is the time its copy read back the same as the zip.
 */
export const SETTING_DESTINATION_STAMPS = '__last_backup_by_destination';
/** Set once the platform zip is this library's own, or its offer was answered. */
export const SETTING_PLATFORM_RECORD_ANSWERED = '__platform_record_answered';
/**
 * Held by an older build for the iCloud Drive switch. Nothing reads it now, and a wipe
 * still forgets it with the other backup settings.
 */
export const SETTING_ICLOUD_ENABLED = '__backup_icloud_enabled';
/** Set once the athlete has answered the notice that backups no longer go to iCloud Drive. */
export const SETTING_ICLOUD_NOTICE_ANSWERED = '__backup_icloud_notice_answered';

/** The carrier ids still owed the last zip, as a JSON array. */
export const SETTING_OWED_CARRIERS = '__backup_owed_carriers';
/**
 * Set while a run has waited on the recovery key and no sealed run has since
 * completed. A scheduled run has no caller to show it to, so the backup screen
 * and the settings row read it from here.
 */
export const SETTING_WAITING_ON_KEY = '__backup_waiting_on_key';
/** Told whenever the pause for the recovery key may have started or lifted. */
const pausedForKeyListeners = new Set<() => void>();

/** Check if auto-backup is enabled (defaults to false). */
export function isAutoBackupEnabled(): boolean {
  return settings.getSetting(SETTING_AUTO_BACKUP_ENABLED) === '1';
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

export function stampDestination(id: string, at: number): void {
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

export const backupMovedListeners = new Set<() => void>();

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

export function clearBackupFailure(carrierId: string): void {
  const failures = getBackupFailures();
  if (!(carrierId in failures)) return;
  delete failures[carrierId];
  writeBackupFailures(failures);
}

/** The id the run's own failure is kept under, beside the carriers' ids. */
export const DEVICE_FAILURE_ID = 'device';

/** A run that could not write the record archive on this phone, whatever the cause. */
export function recordDeviceFailure(): void {
  writeBackupFailures({
    ...getBackupFailures(),
    [DEVICE_FAILURE_ID]: { kind: 'device', status: null, at: Date.now() },
  });
}

export function recordBackupFailure(carrierId: string, error: unknown): void {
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
export function getOwedCarriers(): string[] {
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
export function owedCarriersDue(): string[] {
  const failures = getBackupFailures();
  return getOwedCarriers().filter((id) => failures[id]?.kind !== 'signin');
}

/** Whether a carrier is owed the record or a ride pack a trigger can send. */
export function anythingOwedDue(): boolean {
  const known = new Set(backupCarriers.map((carrier) => carrier.id));
  return owedCarriersDue().length > 0 || carriersOwedObjects().some((id) => known.has(id));
}

export function notifyPausedForKey(): void {
  pausedForKeyListeners.forEach((listener) => listener());
}

export function writeWaitingOnKey(waiting: boolean): void {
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

export function writeOwedCarriers(ids: string[]): void {
  const value = ids.length === 0 ? '' : JSON.stringify(ids);
  if ((settings.getSetting(SETTING_OWED_CARRIERS) ?? '') === value) return;
  settings.setSetting(SETTING_OWED_CARRIERS, value);
}
