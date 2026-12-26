/**
 * The backup ledger: what each run leaves on the device for the next one to
 * read. The settings keys, the stamp each destination took, the carriers still
 * owed a copy and the pause for the recovery key. Each destination's failure is
 * the engine's: the upload loop opens and closes every destination through it,
 * and it decides which failures the athlete is told of.
 */

import {
  type FfiBackupFailureKind,
  FfiDestinationStep,
  settings,
  type FfiDestinationFailure,
} from 'veloqrs';
import {
  backupFolderTarget,
  heldBackupFolder,
  isFolderReferenceOnPhone,
} from '@/shared/native/backupFolder';
import { backupCarriers } from './backends/carriers';
import {
  ENGINE_KINDS,
  isBackupTransferError,
  KEY_FAILURE_ID,
  untypedFailureKind,
  type BackupFailureKind,
} from './backends/errors';
import { readBackupScopes } from './backupScopes';
import {
  ICLOUD_CONTAINER,
  isIcloudSwitchOn,
  SETTING_ICLOUD_ENABLED,
} from './backends/icloudBackend';
import { getGoogleDriveAccount, isGoogleDriveAccountUnread } from './googleDriveAccount';
import { carriersOwedObjects } from './ridePacks';
import { getWebdavConfig, isWebdavConfigUnread, webdavCandidates } from './webdavConfig';
import { writeSettingNow } from '@/shared/storage/settingsStorage';
import type { SavedPlace } from '@/shared/storage/wipeInventory';

export const SETTING_LAST_BACKUP = '__last_auto_backup';
/**
 * When a scheduled run last ended with every failure permanent and nothing taken, and the
 * destinations it was set up to then, as JSON. Kept apart from the last-backup stamp so the date
 * the athlete sees stays the last real copy.
 */
export const SETTING_LAST_ATTEMPT = '__last_auto_backup_attempt';
/** Written with the stamp: whether that record was sealed. Absent on an older stamp. */
export const SETTING_LAST_RECORD_SEALED = '__last_auto_backup_sealed';
/** Retired: the carrier set replaced the single chosen backend. */
export const SETTING_RETIRED_BACKEND_ID = '__backup_backend';
export const SETTING_AUTO_BACKUP_ENABLED = '__auto_backup_enabled';
/**
 * Each destination's last failure, as JSON. The engine writes and reads it; it is named here
 * for the wipe and the tests. Diagnostic state rather than a preference, so not in
 * PREFERENCE_KEYS.
 */
export const SETTING_LAST_FAILURE = '__last_backup_failure';
/**
 * The server, folder or account each failure was recorded against, by slot, as JSON. The engine
 * cannot compare targets, which live in the keychain and settings, so a failure is told only
 * while its slot's target is still the one it was recorded against.
 */
export const SETTING_FAILURE_TARGETS = '__last_backup_failure_target';
/**
 * When each destination last took a backup, and which server or folder that
 * was. A carrier's stamp is the time its copy read back the same as the zip.
 */
export const SETTING_DESTINATION_STAMPS = '__last_backup_by_destination';
/** Set once the platform zip is this library's own, or its offer was answered. */
export const SETTING_PLATFORM_RECORD_ANSWERED = '__platform_record_answered';
/** Set once the athlete answered for the sealed record another library left on the phone. */
export const SETTING_FOREIGN_RECORD_ANSWERED = '__foreign_record_answered';
export { SETTING_ICLOUD_ENABLED };
/**
 * Written by an earlier build once the athlete answered the iCloud Drive notice.
 * Nothing reads it now; a wipe still clears it.
 */
export const SETTING_ICLOUD_NOTICE_ANSWERED = '__backup_icloud_notice_answered';

/**
 * The carrier ids a run sends ride packs and the wellness object to, as a JSON array. The engine
 * counts a stamped destination as lacking every month only when it is named here, since a carrier
 * that takes only the record is stamped too.
 */
export const SETTING_OBJECT_CARRIERS = '__backup_object_carriers';

/** The carrier ids still owed the last zip, as a JSON array. */
export const SETTING_OWED_CARRIERS = '__backup_owed_carriers';
/** The owed carriers whose copy an athlete's Back up now asked for, which turning the schedule off keeps. */
export const SETTING_OWED_ASKED = '__backup_owed_asked';
/**
 * Set while a run has waited on the recovery key and no sealed run has since
 * completed. A scheduled run has no caller to show it to, so the backup screen
 * and the settings row read it from here.
 */
export const SETTING_WAITING_ON_KEY = '__backup_waiting_on_key';
/**
 * The name a run is writing to each carrier and has not yet read back, by
 * carrier, as JSON. A name still here at the start of a later run was cut short
 * by a kill, and the run deletes it: only a name this install wrote and never
 * verified is ever removed.
 */
export const SETTING_COPY_IN_HAND = '__backup_copy_in_hand';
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

function setupSignature(): string {
  return JSON.stringify(
    (['webdav', 'folder', 'googleDrive'] as const).map((id) => destinationTarget(id))
  );
}

/** Note that a run just failed on every destination for a reason that does not pass. */
export function writeBackupAttempt(): void {
  writeSettingNow(
    SETTING_LAST_ATTEMPT,
    JSON.stringify({ at: Date.now(), setup: setupSignature() })
  );
}

/** Forget the attempt, as a new sign-in or Back Up Now does, so the schedule reads the stamp alone. */
export function forgetBackupAttempt(): void {
  if (!settings.getSetting(SETTING_LAST_ATTEMPT)) return;
  writeSettingNow(SETTING_LAST_ATTEMPT, '');
}

/**
 * Whether the last attempt failed for good, is under `within` ms old, and the destinations are
 * still set up as they were, so a scheduled run would only be refused again.
 */
export function backupAttemptHolds(within: number): boolean {
  const raw = settings.getSetting(SETTING_LAST_ATTEMPT);
  if (!raw) return false;
  try {
    const attempt = JSON.parse(raw) as { at?: unknown; setup?: unknown };
    return (
      typeof attempt.at === 'number' &&
      Date.now() - attempt.at < within &&
      attempt.setup === setupSignature()
    );
  } catch {
    return false;
  }
}

/** A place a run writes to: the device backup's zip, or one of the carriers. */
export type BackupDestination = 'device' | 'webdav' | 'folder' | 'googleDrive';

interface DestinationStamp {
  at: number;
  to: string;
}

/**
 * Whether a destination's target is not known yet, because its stored config has
 * not been read. The WebDAV server and the Drive account can be unread. Their stamp
 * is kept and shown as pending, so an unread server or account is never judged as one
 * no longer set up.
 */
function targetUnsettled(id: string): boolean {
  return (
    (id === 'webdav' && isWebdavConfigUnread()) ||
    (id === 'googleDrive' && isGoogleDriveAccountUnread())
  );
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
  pruneEndedFailures();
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

/**
 * What a place's copy survives. Losing the phone takes everything on it, so a
 * copy survives that only off the phone. Deleting the library takes the device's
 * own zip and not a copy in the shared Documents/Veloq, which an uninstall leaves.
 */
interface Survival {
  phoneLoss: boolean;
  libraryDelete: boolean;
}

/** The places a run writes to that the athlete sets up: a server, a folder or an account. */
const OFF_PHONE_PLACES = ['webdav', 'folder', 'googleDrive'] as const;

/**
 * A place a run writes to: its id, when it last took a copy (null when it has
 * none for the server, folder or account it is set up to) and what that copy survives.
 */
interface PlaceCopy {
  id: (typeof OFF_PHONE_PLACES)[number] | 'icloud';
  at: number | null;
  survives: Survival;
}

/** The places set up now, each with its last copy. */
function setUpPlaces(): PlaceCopy[] {
  return OFF_PHONE_PLACES.filter((id) => destinationTarget(id) !== null).map((id) => ({
    id,
    at: getDestinationLastBackup(id),
    survives: survivalOf(id),
  }));
}

/**
 * The shared Documents/Veloq sits on this phone, so it goes with the phone, and so
 * does a picked folder on the phone's own storage. A folder on a card or another
 * provider is treated as off the phone.
 */
function survivalOf(id: (typeof OFF_PHONE_PLACES)[number]): Survival {
  if (id === 'folder' && isFolderReferenceOnPhone(heldBackupFolder())) {
    return { phoneLoss: false, libraryDelete: true };
  }
  return { phoneLoss: true, libraryDelete: true };
}

/**
 * iCloud Drive as a place: set up only while its switch is on and it holds a
 * copy. It has no server or folder for the athlete to set up, and an iPhone with
 * no iCloud account takes no copy, so an unset place would read as never backed up.
 */
function icloudPlace(): PlaceCopy[] {
  const stamp = readDestinationStamps().icloud;
  if (!stampMatchesTarget('icloud', stamp) || !isIcloudSwitchOn()) return [];
  return [{ id: 'icloud', at: stamp.at, survives: { phoneLoss: true, libraryDelete: true } }];
}

/**
 * The off-phone places that hold a backup a run wrote, read before a wipe
 * forgets their stamps: each place set up now whose stamp matches its target,
 * and iCloud Drive wherever an earlier build wrote a copy. The device's own zip
 * is left out, since the wipe deletes it.
 */
export function offPhonePlacesHoldingBackups(): SavedPlace[] {
  const held = setUpPlaces().flatMap((place) =>
    place.at !== null && place.survives.libraryDelete ? [place.id] : []
  );
  return hasEarlierIcloudBackups() ? [...held, 'icloud'] : held;
}

/** Whether an off-phone place holds a backup a run wrote. */
export function hasOffPhoneBackup(): boolean {
  return offPhonePlacesHoldingBackups().length > 0;
}

/**
 * The date the settings row shows for a backup:
 * - `unknown`: the WebDAV config or the Drive account is still unread, so no place can be judged yet.
 * - `phoneOnly`: no off-phone place is set up, so the backup is on this phone alone.
 * - `never`: a place set up has not yet taken a copy.
 * - `date`: the oldest stamp among the places set up, so the row is no newer than
 *   the place that has gone longest without a copy.
 */
export type BackupRowDate =
  { kind: 'unknown' } | { kind: 'phoneOnly' } | { kind: 'never' } | { kind: 'date'; at: number };

export function backupRowDate(): BackupRowDate {
  if (targetUnsettled('webdav') || targetUnsettled('googleDrive')) return { kind: 'unknown' };
  const places = [...setUpPlaces(), ...icloudPlace()].filter((place) => place.survives.phoneLoss);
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

const KINDS_BY_ENGINE = new Map(
  (Object.entries(ENGINE_KINDS) as [BackupFailureKind, FfiBackupFailureKind][]).map(
    ([kind, engine]) => [engine, kind]
  )
);

function asBackupFailure(failure: FfiDestinationFailure): BackupFailure | null {
  const kind = KINDS_BY_ENGINE.get(failure.kind);
  if (kind === undefined) return null;
  return { kind, status: failure.status ?? null, at: failure.atMs, since: failure.sinceMs };
}

function readFailureTargets(): Record<string, string> {
  try {
    const parsed: unknown = JSON.parse(settings.getSetting(SETTING_FAILURE_TARGETS) || '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, string>)
      : {};
  } catch {
    return {};
  }
}

/** The destinations whose target the app can read, and so judge a failure against. */
const JUDGED_DESTINATIONS = ['webdav', 'folder', 'googleDrive', 'icloud'];

/** The destination a failure slot belongs to, or null for the phone's own slots. */
function slotDestination(slot: string): string | null {
  if (slot === DEVICE_FAILURE_ID || slot === KEY_FAILURE_ID) return null;
  const destination = slot.replace(/:objects$/, '');
  return JUDGED_DESTINATIONS.includes(destination) ? destination : null;
}

/**
 * Whether a failure no longer stands: its destination is not set up, is set up to another
 * target than the one it failed against, or it is an objects failure with no object scope on.
 * A target that could not be read yet keeps it, and so does a failure recorded before targets
 * were kept.
 */
function failureEnded(
  slot: string,
  targets: Record<string, string>,
  scopes: { activity: boolean; wellness: boolean }
): boolean {
  const destination = slotDestination(slot);
  if (destination === null || targetUnsettled(destination)) return false;
  const target = destinationTarget(destination);
  if (target === null) return true;
  if (slot.endsWith(':objects') && !scopes.activity && !scopes.wellness) return true;
  return slot in targets && targets[slot] !== target;
}

/**
 * Forget the failures that no longer stand, so a replacement starts a run of its own rather than
 * inheriting the first day of the old one. Not told is already decided by the read.
 */
function pruneEndedFailures(): void {
  const targets = readFailureTargets();
  const scopes = readBackupScopes();
  for (const failure of settings.getBackupDestinationFailures()) {
    if (failureEnded(failure.id, targets, scopes)) clearBackupFailure(failure.id);
  }
}

/** The failures on record, by slot, or only the ones the athlete is told of. */
function readFailures(toldOnly: boolean): Record<string, BackupFailure> {
  const failures: Record<string, BackupFailure> = {};
  const targets = readFailureTargets();
  const scopes = readBackupScopes();
  for (const failure of settings.getBackupDestinationFailures()) {
    if (toldOnly && !failure.told) continue;
    if (failureEnded(failure.id, targets, scopes)) continue;
    const read = asBackupFailure(failure);
    if (read) failures[failure.id] = read;
  }
  return failures;
}

/**
 * Every failure on record, the ones that pass on their own included, as the
 * last runs left them. Each carries `since`, the first attempt of the run of
 * failures it ends, so a destination that has been failing for a week says so.
 */
export function getRecordedFailures(): Record<string, BackupFailure> {
  return readFailures(false);
}

/**
 * The failures the athlete is told about, by carrier id, as the engine decides
 * for the backup page and the jobs row alike: a permanent failure at once, one
 * that passes on its own only once it has lasted three days, and the device's
 * own always.
 */
export function getBackupFailures(): Record<string, BackupFailure> {
  return readFailures(true);
}

/** The most recent failure told to the athlete across carriers, or null. */
export function getLastBackupFailure(): BackupFailure | null {
  const all = Object.values(getBackupFailures());
  if (all.length === 0) return null;
  return all.reduce((latest, next) => (next.at > latest.at ? next : latest));
}

/**
 * Tell the engine an upload to a destination begins. Answers whether to go on: false once the
 * athlete stopped the backup while an earlier upload was in flight.
 */
export function startDestination(carrierId: string): boolean {
  return settings.backupDestinationStep(carrierId, new FfiDestinationStep.Started());
}

/**
 * Tell the engine the destination took its copy, which forgets its failure, takes it out of the
 * owed list, stamps it with the server, folder or account it was sent to, and adds the objects and
 * bytes the step sent to the run's tally. Answers whether the upload goes on: false once, after the
 * athlete stopped the backup while this one was in flight.
 */
export function destinationSent(carrierId: string, objects = 0, bytes = 0): boolean {
  const target = destinationTarget(carrierId);
  return settings.backupDestinationStep(
    carrierId,
    new FfiDestinationStep.Sent(
      target === null
        ? { objects, bytes: BigInt(bytes) }
        : { target, objects, bytes: BigInt(bytes) }
    )
  );
}

/**
 * End an upload that settled nothing, a run that returned for a moved library or a throw, so the
 * engine no longer reads it in flight. The failure on record and the owed list are left as they
 * were. It runs from a
 * `finally`, so it never throws over the run's own answer.
 */
export function endDestination(carrierId: string): void {
  try {
    settings.backupDestinationStep(carrierId, new FfiDestinationStep.Skipped({ asked: false }));
  } catch {
    // An engine closed under the run, as a wipe closes it, reads no jobs row to end the upload on.
  }
}

/**
 * Forget a destination's failure with nothing sent, as a new sign-in does.
 */
export function clearBackupFailure(carrierId: string): void {
  settings.backupDestinationStep(carrierId, new FfiDestinationStep.Cleared());
}

/** The id the run's own failure is kept under, beside the carriers' ids. */
export const DEVICE_FAILURE_ID = 'device';

/** The id a carrier's object failure is kept under, apart from its record failure. */
export function objectFailureId(carrierId: string): string {
  return `${carrierId}:objects`;
}

/**
 * Bind the slot's failure to the target it fails against now. A failure left by another target
 * is forgotten first, so the new run of failures starts today.
 */
function noteFailureTarget(id: string): void {
  const destination = slotDestination(id);
  if (destination === null) return;
  const target = destinationTarget(destination);
  if (target === null) return;
  const targets = readFailureTargets();
  if (targets[id] === target) return;
  if (id in targets) clearBackupFailure(id);
  writeSettingNow(SETTING_FAILURE_TARGETS, JSON.stringify({ ...targets, [id]: target }));
}

function destinationFailed(
  id: string,
  kind: BackupFailureKind,
  status: number | null,
  asked: boolean
): boolean {
  noteFailureTarget(id);
  return settings.backupDestinationStep(
    id,
    new FfiDestinationStep.Failed(
      status === null
        ? { kind: ENGINE_KINDS[kind], asked }
        : { kind: ENGINE_KINDS[kind], status, asked }
    )
  );
}

/** A recovery key that could not be read, kept apart from the archive's failure. */
export function recordKeyReadFailure(): void {
  destinationFailed(KEY_FAILURE_ID, 'device', null, false);
}

/** A key that read well, which ends the failure of one that did not. */
export function clearKeyReadFailure(): void {
  clearBackupFailure(KEY_FAILURE_ID);
}

/** A run that could not write the record archive on this phone, whatever the cause. */
export function recordDeviceFailure(): void {
  destinationFailed(DEVICE_FAILURE_ID, 'device', null, false);
}

/**
 * Tell the engine a destination did not take its copy, with the failure's kind. A run of failures
 * keeps the first attempt's date, so the record shows how long the carrier has been failing. An
 * error that is not a transfer failure is recorded as one that passes, so a destination that fails
 * every day is told after a few. The engine keeps the copy owed for a failure that passes or a
 * lapsed sign-in. `asked` is whether the athlete's own Back up now sent it. Answers whether the
 * upload goes on, as `destinationSent` does.
 */
export function recordBackupFailure(carrierId: string, error: unknown, asked = false): boolean {
  if (!isBackupTransferError(error)) {
    return destinationFailed(carrierId, untypedFailureKind(carrierId, error), null, asked);
  }
  return destinationFailed(carrierId, error.kind, error.status, asked);
}

/**
 * Tell the engine a destination was not tried, and whether it still owes the copy: an unread
 * setup or a radio that is down owes it, a destination not set up does not.
 */
export function skipDestination(carrierId: string, owed: boolean, asked: boolean): void {
  settings.backupDestinationStep(carrierId, new FfiDestinationStep.Skipped({ owed, asked }));
}

/**
 * The carriers a run could not hand the zip to, for a reason that passes or
 * for a sign-in that lapsed.
 */
export function getOwedCarriers(): string[] {
  // An older build may have owed a carrier this one no longer has, such as iCloud Drive.
  const known = new Set(backupCarriers.map((carrier) => carrier.id));
  return readOwedIds().filter((id) => known.has(id));
}

function readOwedIds(): string[] {
  const raw = settings.getSetting(SETTING_OWED_CARRIERS);
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

/** Take a carrier this build no longer has out of the owed list, which nothing else could. */
export function dropUnknownOwedCarriers(): void {
  const known = new Set(backupCarriers.map((carrier) => carrier.id));
  for (const id of readOwedIds()) if (!known.has(id)) skipDestination(id, false, false);
}

/**
 * The owed carriers a trigger sends to. One whose sign-in lapsed is waiting on
 * the athlete and goes when they sign in again, rather than on every trigger.
 */
export function owedCarriersDue(): string[] {
  const failures = getRecordedFailures();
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

function readAskedCarriers(): string[] {
  try {
    const parsed: unknown = JSON.parse(settings.getSetting(SETTING_OWED_ASKED) || '[]');
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

/** Forget the copies only the schedule owed, once the athlete turns the schedule off. */
export function dropScheduledOwedCarriers(): void {
  const asked = readAskedCarriers();
  for (const id of readOwedIds()) {
    if (!asked.includes(id)) skipDestination(id, false, false);
  }
}

export function writeObjectCarriers(ids: string[]): void {
  const value = JSON.stringify([...ids].sort());
  if (settings.getSetting(SETTING_OBJECT_CARRIERS) === value) return;
  writeSettingNow(SETTING_OBJECT_CARRIERS, value);
}

function readCopiesInHand(): Record<string, string> {
  const raw = settings.getSetting(SETTING_COPY_IN_HAND);
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, string>)
      : {};
  } catch {
    return {};
  }
}

/** The name a run began writing to a carrier and has not read back, or null. */
export function copyInHand(carrierId: string): string | null {
  const name = readCopiesInHand()[carrierId];
  return typeof name === 'string' && name !== '' ? name : null;
}

/** Note the name about to be written to a carrier, or clear it with null. */
export function setCopyInHand(carrierId: string, name: string | null): void {
  const all = { ...readCopiesInHand() };
  if (name === null) delete all[carrierId];
  else all[carrierId] = name;
  writeSettingNow(SETTING_COPY_IN_HAND, Object.keys(all).length === 0 ? '' : JSON.stringify(all));
}
