/**
 * Plain record zips an older build left on a destination.
 *
 * Once a sealed copy is verified on a carrier, a plain zip beside it is a
 * readable copy of the library. Only a file named as a record zip is removed,
 * since a folder may also hold copies the athlete made by hand.
 */

import { errorMessage } from '@/shared/format/errorMessage';
import { debug } from '@/shared/debug/debug';
import { backupNameTimestamp, isLegacyDatabaseName } from './backupName';
import type { BackupCarrier, BackupEntry } from './types';

const log = debug.create('PlainBackups');

/**
 * Delete the app-named plain record zips the carrier holds that this install
 * uploaded (`own`). A zip it did not upload may be another phone's or another
 * athlete's record at the same place, so it stays. A whole-database snapshot an
 * older build wrote is removed when its sidecar names `athleteId`, the athlete
 * signed in now; one that names no athlete or another stays. A failure is logged and
 * nothing more: the sealed copy is already confirmed, and the next run removes
 * what is left.
 */
export async function removePlainBackups(
  carrier: BackupCarrier,
  own: readonly string[],
  athleteId: string | null = null
): Promise<void> {
  const remove = carrier.deleteBackup?.bind(carrier);
  if (!remove || (own.length === 0 && !athleteId)) return;
  try {
    const entries = await carrier.listBackups();
    for (const entry of entries) {
      if (entry.sealed || !isOwnPlain(entry, own, athleteId)) continue;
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

function isOwnPlain(entry: BackupEntry, own: readonly string[], athleteId: string | null): boolean {
  if (isLegacyDatabaseName(entry.id)) {
    return athleteId !== null && entry.athleteId === athleteId && own.includes(entry.id);
  }
  return (
    entry.id.endsWith('.zip') && backupNameTimestamp(entry.id) !== null && own.includes(entry.id)
  );
}
