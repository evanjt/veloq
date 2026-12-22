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
import type { BackupCarrier } from './types';

const log = debug.create('PlainBackups');

/**
 * Delete the app-named plain record zips the carrier holds that this install
 * uploaded (`own`). A zip it did not upload may be another phone's or another
 * athlete's record at the same place, so it stays. A failure is logged and
 * nothing more: the sealed copy is already confirmed, and the next run removes
 * what is left.
 */
export async function removePlainBackups(
  carrier: BackupCarrier,
  own: readonly string[]
): Promise<void> {
  const remove = carrier.deleteBackup?.bind(carrier);
  if (!remove || own.length === 0) return;
  try {
    const entries = await carrier.listBackups();
    for (const entry of entries) {
      if (entry.sealed || !entry.id.endsWith('.zip') || !backupNameTimestamp(entry.id)) continue;
      if (!own.includes(entry.id)) continue;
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
