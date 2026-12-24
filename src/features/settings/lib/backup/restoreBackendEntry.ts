/**
 * Restore one backup a destination lists: download it, check it, ask, restore
 * it and clean the copy up. Signed out, the engine places no record, so the
 * download is held for the first signed-in launch.
 */

import type { TFunction } from 'i18next';
import * as FileSystem from 'expo-file-system/legacy';

import { restoreCopyUri } from '@/shared/storage/cacheFiles';
import type { BackupEntry, RestoreSource } from '../autobackup';
import { isBackupTransferError } from '../autobackup/backends/errors';
import { confirmRestore, restoreCheckedFile } from './checkedRestore';
import { backupExtension, isSealedBackupName } from './backupFileKind';
import { discardHeldImport, holdImportWhileSignedOut } from '../heldImport';
import { RestoreRefusedError, restoreRefusal } from './restoreRefusal';
import type { RestoreOutcome } from './restoreNotice';
import { offerBesideRestoredRecord } from './offerBesideRecord';
import type { RestoredPackOffer } from '../../stores/WhatsNewStore';
import { plainPath } from '@/shared/native/plainPath';

export type { RestoredPackOffer };

/**
 * Whether no backup the destination lists is later than `entry`. A listing that cannot be read,
 * or an entry that records no time, proves nothing, so it is not the newest.
 */
async function isNewestAtDestination(backend: RestoreSource, entry: BackupEntry): Promise<boolean> {
  const time = (e: BackupEntry) => Date.parse(e.timestamp);
  const own = time(entry);
  if (Number.isNaN(own)) return false;
  try {
    const listed = await backend.listBackups();
    return listed.every((other) => !(time(other) > own));
  } catch {
    // empty-on-error: a listing that cannot be read cannot show this is the newest.
    return false;
  }
}

/**
 * Whether the backup is held for sign-in, what it gave up on once it went in,
 * or `declined` when the athlete said no. Rejects with the download's transfer
 * failure, or with a `RestoreRefusedError` naming why it did not go in.
 */
export async function restoreBackendEntry(
  backend: RestoreSource,
  entry: BackupEntry,
  t: TFunction,
  onPackOffer: (offer: RestoredPackOffer) => void
): Promise<RestoreOutcome | 'declined'> {
  const destPath = await restoreCopyUri(
    `restore-selected-${Date.now()}${backupExtension(entry.id) ?? '.veloqdb'}`
  ).catch(() => {
    throw new RestoreRefusedError('failed');
  });
  try {
    await backend.download(entry.id, destPath);
    // Worked out before the hold, since a held file is restored later with the engine open and
    // the destination is not asked again.
    const newest = await isNewestAtDestination(backend, entry);
    const origin = { carrierId: backend.id, entryId: entry.id, newest };
    if (await holdImportWhileSignedOut(destPath, entry.id, origin)) {
      // A held record has no engine check yet; its name decides, and a sealed name's magic was checked.
      const plainFromDestination = !isSealedBackupName(entry.id);
      if (await confirmRestore(null, t, plainFromDestination)) return 'held';
      await discardHeldImport();
      return 'declined';
    }
    // The copy's name carries the kind the entry's name gave it.
    const outcome = await restoreCheckedFile(
      destPath,
      destPath,
      t,
      { newest, writtenAt: entry.timestamp || undefined },
      true
    );
    if (outcome !== 'declined') {
      await offerBesideRestoredRecord({
        carrier: backend,
        entryId: entry.id,
        recordPath: plainPath(destPath),
        show: onPackOffer,
      });
    }
    return outcome;
  } catch (error) {
    throw isBackupTransferError(error) ? error : new RestoreRefusedError(restoreRefusal(error));
  } finally {
    await FileSystem.deleteAsync(destPath, { idempotent: true }).catch(() => {});
  }
}
