/**
 * Plain record zips an older build left on a destination.
 *
 * Once a sealed copy is verified on a carrier, a plain zip beside it is a
 * readable copy of the library. Only a file named as a record zip is removed,
 * since a folder may also hold copies the athlete made by hand.
 */

import { errorMessage } from '@/shared/format/errorMessage';
import { debug } from '@/shared/debug/debug';
import { backupNameTimestamp } from './backupName';
import type { BackupBackend } from './types';

const log = debug.create('PlainBackups');

/**
 * Delete every app-named plain record zip the carrier holds. A failure is
 * logged and nothing more: the sealed copy is already confirmed, and the next
 * run removes what is left.
 */
export async function removePlainBackups(carrier: BackupBackend): Promise<void> {
  const remove = carrier.deleteBackup?.bind(carrier);
  if (!remove) return;
  try {
    const entries = await carrier.listBackups();
    for (const entry of entries) {
      if (entry.sealed || !entry.id.endsWith('.zip') || !backupNameTimestamp(entry.id)) continue;
      try {
        await remove(entry.id);
      } catch (error) {
        log.warn(`Deleting plain backup ${entry.id} on ${carrier.id} failed:`, errorMessage(error));
      }
    }
  } catch (error) {
    log.warn(`Removing plain backups on ${carrier.id} failed:`, errorMessage(error));
  }
}
