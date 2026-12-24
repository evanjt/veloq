/**
 * The one-time offer to restore on an empty signed-in library.
 *
 * A backup is never applied before the athlete has seen which one it is and
 * when it was written, the record zip a device backup brought back included.
 * The offer is a card on the feed, never a modal over the tour, and it is
 * answered once, by sharing the platform record's marker: a restore or a
 * dismissal both mean the athlete has been asked.
 */

import type { TFunction } from 'i18next';
import * as FileSystem from 'expo-file-system/legacy';

import { platformRecordUri } from '@/shared/storage/platformRecord';
import {
  holdsUnansweredForeignRecord,
  isPlatformRecordAnswered,
  markPlatformRecordAnswered,
} from '../autobackup/autoBackup';
import { readHeldBackupKeyId } from './backupSeal';
import { getEngine } from '@/shared/native/engine';
import {
  googleDriveBackend,
  icloudBackend,
  isIcloudSupported,
  webdavBackend,
  type RestoreSource,
  type BackupEntry,
} from '../autobackup/backends';
import { checkRecordBackup } from './backup';
import { restoreCheckedFile } from './checkedRestore';
import { restoreBackendEntry, type RestoredPackOffer } from './restoreBackendEntry';
import type { RestoreOutcome } from './restoreNotice';
import { getWebdavConfig, initWebdavConfig } from '../autobackup/webdavConfig';
import { useWhatsNewStore } from '../../stores/WhatsNewStore';

/** Where a found backup sits. `device` is the device backup's record zip. */
export type BackupSource = 'device' | 'webdav' | 'googleDrive' | 'icloud';

/**
 * The backup the offer names and restores. `backend` fetches it, and is null
 * for the record zip, which is already on the phone.
 */
export interface FoundBackup {
  source: BackupSource;
  entry: BackupEntry;
  backend: RestoreSource | null;
  /**
   * The time it ranks by when the entry carries none of its own, its
   * `timestamp` then empty. See `findNewestBackup`.
   */
  rankedAt?: number;
}

/**
 * Whether to offer a restore. `activityCount` is read before the launch sync.
 * A first launch with no backup found offers nothing: restoring from a file or
 * a server stays in Settings, Backup. A sealed record from another library is
 * offered whatever the activity count, since the run refuses to write over it
 * until the offer is answered.
 */
export function restorePromptDue(
  activityCount: number,
  backupFound: boolean,
  foreignRecord = false
): boolean {
  return (
    backupFound && (activityCount === 0 || foreignRecord) && !isPlatformRecordAnswered()
  );
}

/**
 * Before this, no record zip can have been written, so a file time earlier is
 * the platform's restore putting the original seconds back as milliseconds.
 */
const EARLIEST_RECORD_MS = Date.UTC(2024, 0, 1);

const DAY_MS = 86_400_000;

/**
 * The time a record zip with no time of its own ranks by: the start of the UTC
 * day its file time names, less a millisecond, so a dated backup from that day
 * ranks above it. A file time the restore scrambled is read back to its day,
 * and one that cannot be read back ranks below every dated backup.
 */
function undatedRecordRank(modifiedSeconds: number): number {
  const asWritten = modifiedSeconds * 1000;
  const fileMs = asWritten >= EARLIEST_RECORD_MS ? asWritten : asWritten * 1000;
  if (!Number.isFinite(fileMs) || fileMs < EARLIEST_RECORD_MS) return -Infinity;
  return Math.floor(fileMs / DAY_MS) * DAY_MS - 1;
}

/**
 * The record left in the documents directory, when one is there: the sealed
 * one a run writes now, then a plain zip from before sealing.
 */
async function deviceRecord(): Promise<FoundBackup | null> {
  return (await deviceRecordAt(true)) ?? (await deviceRecordAt(false));
}

/**
 * One record file on the phone, offered from its file time. A sealed one is
 * not opened to build the offer: its time is sealed inside it, so opening it
 * would ask for the recovery key before the athlete has chosen to restore.
 * The key is asked on Restore instead. A plain zip is read, since it opens
 * with no key and one the engine refuses would only be refused again.
 */
async function deviceRecordAt(sealed: boolean): Promise<FoundBackup | null> {
  const uri = platformRecordUri(sealed);
  if (!uri) return null;
  const info = await FileSystem.getInfoAsync(uri);
  if (!info.exists || ('size' in info && !(info.size ?? 0))) return null;
  const size = 'size' in info ? (info.size ?? 0) : 0;
  const modified = 'modificationTime' in info ? (info.modificationTime ?? 0) : 0;
  if (sealed) {
    const entry = { id: uri, timestamp: '', sizeBytes: size, appVersion: '' };
    return { source: 'device', backend: null, entry, rankedAt: undatedRecordRank(modified) };
  }
  const { writtenAt } = await checkRecordBackup(uri);
  const entry = { id: uri, timestamp: writtenAt ?? '', sizeBytes: size, appVersion: '' };
  if (writtenAt) return { source: 'device', backend: null, entry };
  // The platform's restore rewrites the file time, so a record that names no
  // time of its own is offered with no date.
  return { source: 'device', backend: null, entry, rankedAt: undatedRecordRank(modified) };
}

async function newestListed(
  source: BackupSource,
  backend: RestoreSource
): Promise<FoundBackup | null> {
  const entries = await backend.listBackups();
  const newest = entries.reduce<BackupEntry | null>(
    (best, entry) =>
      best === null || Date.parse(entry.timestamp) > Date.parse(best.timestamp) ? entry : best,
    null
  );
  return newest ? { source, backend, entry: newest } : null;
}

/**
 * The newest backup that can be seen without asking the athlete for anything,
 * with where it was found, or null: a record left in the documents
 * directory, a configured WebDAV server, a signed-in
 * Google Drive or, on iPhone, Veloq's own iCloud Drive folder. A place that
 * cannot be read holds none.
 *
 * A record zip that names no time of its own ranks by the day its file time
 * names, below any dated backup from that day and above one from an earlier
 * day. When that file time cannot be read back it ranks below every dated
 * backup, and is offered only when nothing dated is found.
 */
function rankOf(found: FoundBackup): number {
  return found.rankedAt ?? Date.parse(found.entry.timestamp);
}

export async function findNewestBackup(): Promise<FoundBackup | null> {
  const lookups: (() => Promise<FoundBackup | null>)[] = [
    deviceRecord,
    async () => {
      await initWebdavConfig();
      return getWebdavConfig() ? newestListed('webdav', webdavBackend) : null;
    },
    async () =>
      (await googleDriveBackend.isAvailable())
        ? newestListed('googleDrive', googleDriveBackend)
        : null,
    // Read only: the folder still holds what an earlier build wrote.
    async () => (isIcloudSupported() ? newestListed('icloud', icloudBackend) : null),
  ];
  let newest: FoundBackup | null = null;
  for (const lookup of lookups) {
    const found = await lookup().catch(() => null);
    if (found && (newest === null || rankOf(found) > rankOf(newest))) {
      newest = found;
    }
  }
  return newest;
}

/**
 * Restore the backup the offer named, fetching it first unless it is on the
 * phone, and checking and asking before it replaces anything.
 */
export async function restoreFoundBackup(
  found: FoundBackup,
  t: TFunction,
  onPackOffer: (offer: RestoredPackOffer) => void
): Promise<RestoreOutcome | 'declined'> {
  if (found.backend) return restoreBackendEntry(found.backend, found.entry, t, onPackOffer);
  return restoreCheckedFile(found.entry.id, found.entry.id, t);
}

/** Record that the athlete has been asked, so the offer never returns. */
export function answerRestorePrompt(): void {
  markPlatformRecordAnswered();
  useWhatsNewStore.getState().setRestoreOffer(null);
}

/**
 * Offers the restore once the library is known to be empty: when the launch
 * found no activities, a backup can be seen and nothing has answered the offer.
 * `isCurrent` is read before and after the backup lookup, so a launch that has
 * been superseded in the meantime offers nothing. The feed's card shows the
 * offer until it is answered.
 */
export async function offerRestorePrompt(
  launchCount: number,
  isCurrent: () => boolean
): Promise<void> {
  if (!isCurrent()) return;
  const engine = getEngine();
  const foreign =
    launchCount > 0 &&
    engine !== null &&
    (await holdsUnansweredForeignRecord(engine, readHeldBackupKeyId()));
  if (launchCount > 0 && !foreign) return;
  const found = await findNewestBackup();
  if (found && isCurrent() && restorePromptDue(launchCount, true, foreign)) {
    useWhatsNewStore.getState().setRestoreOffer(found);
  }
}
