/**
 * The backup ledger: what each run leaves on the device for the next one to
 * read. The settings keys, the stamp each destination took, the last failure per
 * carrier, the carriers still owed a copy and the pause for the recovery key.
 */

import { settings } from 'veloqrs';
import { backupFolderTarget } from '@/shared/native/backupFolder';
import { backupCarriers } from './backends/carriers';
import {
  isBackupTransferError,
  isPermanentFailureKind,
  OWED_NOTICE_AFTER_MS,
  type BackupFailureKind,
} from './backends/errors';
import { ICLOUD_CONTAINER, SETTING_ICLOUD_ENABLED } from './backends/icloudBackend';
import { getGoogleDriveAccount } from './googleDriveAccount';
import { carriersOwedObjects } from './ridePacks';
import { getWebdavConfig, isWebdavConfigUnread, webdavCandidates } from './webdavConfig';
import { writeSettingNow } from '@/shared/storage/settingsStorage';

export const SETTING_LAST_BACKUP = '__last_auto_backup';
/** Written with the stamp: whether that record was sealed. Absent on an older stamp. */
export const SETTING_LAST_RECORD_SEALED = '__last_auto_backup_sealed';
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
export { SETTING_ICLOUD_ENABLED };
/**
 * Written by an earlier build once the athlete answered the iCloud Drive notice.
 * Nothing reads it now; a wipe still clears it.
 */
export const SETTING_ICLOUD_NOTICE_ANSWERED = '__backup_icloud_notice_answered';

/** The carrier ids still owed the last zip, as a JSON array. */
export const SETTING_OWED_CARRIERS = '__backup_owed_carriers';
/**
 * Set while a run has waited on the recovery key and no sealed run has since
 * completed. A scheduled run has no caller to show it to, so the backup screen
 * and the settings row read it from here.
 */
export const SETTING_WAITING_ON_KEY = '__backup_waiting_on_key';
/**
 * The plain zip names this install uploaded, by carrier, as JSON. Only these
 * are deleted once a sealed copy is verified: another phone's or athlete's zip
 * at the same place is never this install's to remove.
 */
export const SETTING_UPLOADED_PLAIN = '__backup_uploaded_plain';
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
 * Whether a destination's target is not known yet, because its stored config has
 * not been read. Only the WebDAV server can be unread. Its stamp is kept and shown
 * as pending, so an unread server is never judged as one no longer set up.
 */
function targetUnsettled(id: string): boolean {
  return id === 'webdav' && isWebdavConfigUnread();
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
  writeSettingNow(SETTING_DESTINATION_STAMPS, JSON.stringify(stamps));
}

export function stampDestination(id: string, at: number): void {
  const to = destinationTarget(id);
  if (to === null) return;
  writeDestinationStamps({ ...readDestinationStamps(), [id]: { at, to } });
}

/**
 * Moves the WebDAV stamp when a stored server switches to its own https form, so
 * the page keeps the date of the backups already on it. Any other address is a
 * different server and keeps no stamp.
 */
export function carryWebdavStamp(from: string, to: string): void {
  if (webdavCandidates(from)[0] !== to) return;
  const stamps = readDestinationStamps();
  const stamp = stamps.webdav;
  if (!stamp || stamp.to !== from) return;
  writeDestinationStamps({ ...stamps, webdav: { at: stamp.at, to } });
}

/** Whether a run once wrote a backup to iCloud Drive, which stays readable for a restore. */
export function hasEarlierIcloudBackups(): boolean {
  return readDestinationStamps().icloud !== undefined;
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
    Object.entries(stamps).filter(
      ([id, stamp]) => targetUnsettled(id) || stampMatchesTarget(id, stamp)
    )
  );
  if (Object.keys(kept).length === Object.keys(stamps).length) return;
  writeDestinationStamps(kept);
}

/**
 * Whether a destination once took a backup and is now set up to a different
 * server, folder or account, so what it held cannot be reached as it was.
 */
export function destinationRetargeted(id: BackupDestination): boolean {
  if (targetUnsettled(id)) return false;
  const stamp = readDestinationStamps()[id];
  return stamp !== undefined && !stampMatchesTarget(id, stamp);
}

/** When this destination, as it is set up now, last took a backup, or null. */
export function getDestinationLastBackup(id: BackupDestination): number | null {
  if (targetUnsettled(id)) return null;
  const stamp = readDestinationStamps()[id];
  return stampMatchesTarget(id, stamp) ? stamp.at : null;
}

/** The places a run writes to that the athlete sets up, off the phone. */
const OFF_PHONE_PLACES = ['webdav', 'folder', 'googleDrive'] as const;

/**
 * The off-phone places set up now, each with when it last took a copy, or null
 * when it has none for the server, folder or account it is set up to.
 */
function setUpOffPhonePlaces(): { id: BackupDestination; at: number | null }[] {
  return OFF_PHONE_PLACES.filter((id) => destinationTarget(id) !== null).map((id) => ({
    id,
    at: getDestinationLastBackup(id),
  }));
}

/**
 * Whether a backup a run wrote is held somewhere off the phone that is still
 * set up: a folder, a WebDAV server, Google Drive, or the iCloud copies of an
 * earlier build. The device's own zip is left out, since the wipe deletes it.
 */
export function hasOffPhoneBackup(): boolean {
  return hasEarlierIcloudBackups() || setUpOffPhonePlaces().some((place) => place.at !== null);
}

/**
 * The date the settings row shows for a backup:
 * - `unknown`: the WebDAV config is still unread, so no place can be judged yet.
 * - `phoneOnly`: no off-phone place is set up, so the backup is on this phone alone.
 * - `never`: a place set up has not yet taken a copy.
 * - `date`: the oldest stamp among the places set up, so the row is no newer than
 *   the place that has gone longest without a copy.
 */
export type BackupRowDate =
  { kind: 'unknown' } | { kind: 'phoneOnly' } | { kind: 'never' } | { kind: 'date'; at: number };

export function backupRowDate(): BackupRowDate {
  if (targetUnsettled('webdav')) return { kind: 'unknown' };
  const places = setUpOffPhonePlaces();
  if (places.length === 0) return { kind: 'phoneOnly' };
  let oldest = Infinity;
  for (const place of places) {
    if (place.at === null) return { kind: 'never' };
    oldest = Math.min(oldest, place.at);
  }
  return { kind: 'date', at: oldest };
}

export interface BackupFailure {
  kind: BackupFailureKind;
  status: number | null;
  /** Epoch millis of the latest attempt */
  at: number;
  /** Epoch millis of the first attempt in the run of failures this one ends */
  since: number;
}

function readRecordedFailures(): Record<string, BackupFailure> {
  const raw = settings.getSetting(SETTING_LAST_FAILURE);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, Partial<BackupFailure>>;
    const failures: Record<string, BackupFailure> = {};
    for (const [id, failure] of Object.entries(parsed ?? {})) {
      if (typeof failure?.kind !== 'string') continue;
      const at = typeof failure.at === 'number' ? failure.at : 0;
      failures[id] = {
        kind: failure.kind,
        status: failure.status ?? null,
        at,
        since: typeof failure.since === 'number' ? failure.since : at,
      };
    }
    return failures;
  } catch {
    return {};
  }
}

/**
 * Every failure on record, the ones that pass on their own included, as the
 * last runs left them. Each carries `since`, the first attempt of the run of
 * failures it ends, so a destination that has been failing for a week says so.
 */
export function getRecordedFailures(): Record<string, BackupFailure> {
  return readRecordedFailures();
}

/**
 * The failures the athlete is told about, by carrier id. A permanent failure
 * is told at once, since the athlete has to act on it. A failure that passes
 * on its own is told only once it has lasted `OWED_NOTICE_AFTER_MS`, so a night
 * without a connection says nothing. The device's own failure is always told.
 */
export function getBackupFailures(): Record<string, BackupFailure> {
  const now = Date.now();
  return Object.fromEntries(
    Object.entries(readRecordedFailures()).filter(
      ([, failure]) =>
        failure.kind === DEVICE_FAILURE_ID ||
        isPermanentFailureKind(failure.kind) ||
        now - failure.since >= OWED_NOTICE_AFTER_MS
    )
  );
}

/** The most recent failure told to the athlete across carriers, or null. */
export function getLastBackupFailure(): BackupFailure | null {
  const all = Object.values(getBackupFailures());
  if (all.length === 0) return null;
  return all.reduce((latest, next) => (next.at > latest.at ? next : latest));
}

function writeBackupFailures(failures: Record<string, BackupFailure>): void {
  writeSettingNow(
    SETTING_LAST_FAILURE,
    Object.keys(failures).length === 0 ? '' : JSON.stringify(failures)
  );
}

export function clearBackupFailure(carrierId: string): void {
  const failures = readRecordedFailures();
  if (!(carrierId in failures)) return;
  delete failures[carrierId];
  writeBackupFailures(failures);
}

/** The id the run's own failure is kept under, beside the carriers' ids. */
export const DEVICE_FAILURE_ID = 'device';

/** The id a carrier's object failure is kept under, apart from its record failure. */
export function objectFailureId(carrierId: string): string {
  return `${carrierId}:objects`;
}

/** A run that could not write the record archive on this phone, whatever the cause. */
export function recordDeviceFailure(): void {
  const now = Date.now();
  writeBackupFailures({
    ...readRecordedFailures(),
    [DEVICE_FAILURE_ID]: { kind: 'device', status: null, at: now, since: now },
  });
}

/**
 * Records a transfer failure for a carrier. A run of failures keeps the first
 * attempt's date, so the record shows how long the carrier has been failing.
 */
export function recordBackupFailure(carrierId: string, error: unknown): void {
  if (!isBackupTransferError(error)) return;
  const failures = readRecordedFailures();
  const now = Date.now();
  writeBackupFailures({
    ...failures,
    [carrierId]: {
      kind: error.kind,
      status: error.status,
      at: now,
      since: failures[carrierId]?.since ?? now,
    },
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
  const failures = readRecordedFailures();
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
  writeSettingNow(SETTING_WAITING_ON_KEY, value);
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
  writeSettingNow(SETTING_OWED_CARRIERS, value);
}

function readUploadedPlain(): Record<string, string[]> {
  const raw = settings.getSetting(SETTING_UPLOADED_PLAIN);
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, string[]>)
      : {};
  } catch {
    return {};
  }
}

/** The plain zip names this install uploaded to a carrier and has not yet removed. */
export function uploadedPlainNames(carrierId: string): string[] {
  const names = readUploadedPlain()[carrierId];
  return Array.isArray(names) ? names : [];
}

function writeUploadedPlain(carrierId: string, names: string[]): void {
  const all = { ...readUploadedPlain() };
  if (names.length === 0) delete all[carrierId];
  else all[carrierId] = names;
  writeSettingNow(SETTING_UPLOADED_PLAIN, Object.keys(all).length === 0 ? '' : JSON.stringify(all));
}

/** Note that this install uploaded a file to a carrier, when it is a plain zip. */
export function recordUploadedName(carrierId: string, id: string): void {
  if (!id.endsWith('.zip')) return;
  const names = uploadedPlainNames(carrierId);
  if (!names.includes(id)) writeUploadedPlain(carrierId, [...names, id]);
}

/** Forget the names that are no longer on the carrier. */
export function forgetUploadedNames(carrierId: string, gone: readonly string[]): void {
  const names = uploadedPlainNames(carrierId);
  const kept = names.filter((name) => !gone.includes(name));
  if (kept.length !== names.length) writeUploadedPlain(carrierId, kept);
}
