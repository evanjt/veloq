/**
 * Restore one backup a destination lists: download it, check it, ask, restore
 * it and clean the copy up. Signed out, the engine places no record, so the
 * download is held for the first signed-in launch.
 */

import type { TFunction } from 'i18next';
import * as FileSystem from 'expo-file-system/legacy';

import { getEngine } from '@/shared/native/engine';
import { restoreCopyUri } from '@/shared/storage/cacheFiles';
import type { BackupEntry, RestoreSource } from '../autobackup';
import { isBackupTransferError } from '../autobackup/backends/errors';
import { confirmRestore, restoreCheckedFile } from './checkedRestore';
import { backupExtension } from './backupFileKind';
import { discardHeldImport, holdImportWhileSignedOut } from '../heldImport';
import { RestoreRefusedError, restoreRefusal } from './restoreRefusal';
import type { RestoreOutcome } from './restoreNotice';
import {
  offerRestoredPacks,
  type PackOfferEngine,
  type PendingPackOffer,
} from './restorePackOffer';
import { plainPath } from '@/shared/native/plainPath';

/** The ride packs the carrier holds beside a record that has just been restored. */
export interface RestoredPackOffer {
  carrier: RestoreSource;
  entryId: string;
  pending: PendingPackOffer;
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
  onPackOffer?: (offer: RestoredPackOffer) => void
): Promise<RestoreOutcome | 'declined'> {
  const destPath = await restoreCopyUri(
    `restore-selected-${Date.now()}${backupExtension(entry.id) ?? '.veloqdb'}`
  ).catch(() => {
    throw new RestoreRefusedError('failed');
  });
  try {
    await backend.download(entry.id, destPath);
    if (await holdImportWhileSignedOut(destPath, entry.id)) {
      if (await confirmRestore(null, t)) return 'held';
      await discardHeldImport();
      return 'declined';
    }
    // The copy's name carries the kind the entry's name gave it.
    const outcome = await restoreCheckedFile(destPath, destPath, t);
    if (outcome !== 'declined' && onPackOffer) {
      const engine = getEngine();
      let pending: PendingPackOffer | null = null;
      if (engine) {
        try {
          pending = await offerRestoredPacks({
            engine: engine as unknown as PackOfferEngine,
            carrier: backend,
            entryId: entry.id,
            recordPath: plainPath(destPath),
          });
        } catch {
          // empty-on-error: the record is restored already, and a pack offer that cannot be read is no offer.
        }
      }
      if (pending) onPackOffer({ carrier: backend, entryId: entry.id, pending });
    }
    return outcome;
  } catch (error) {
    throw isBackupTransferError(error) ? error : new RestoreRefusedError(restoreRefusal(error));
  } finally {
    await FileSystem.deleteAsync(destPath, { idempotent: true }).catch(() => {});
  }
}
