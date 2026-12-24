/**
 * The restore points each carrier lists, for the backup history: every carrier
 * a backup can be read from, its entries newest first, and the first failure a
 * carrier raised.
 *
 * This is the one owner of how a listing is read. The history screen lists
 * through it and the backup screen names a carrier through `carrierName`.
 */

import type { TFunction } from 'i18next';

import type { BackupEntry, RestoreSource } from '../autobackup/backends';
import { isSealedBackupName } from './backupFileKind';

/** One carrier's restore points, newest first. */
export interface RestorePointGroup {
  backend: RestoreSource;
  entries: BackupEntry[];
}

/** A carrier asked for its restore points, and whether it is listed while turned off. */
export interface RestorePointCandidate {
  backend: RestoreSource;
  /**
   * A read-only source the athlete did not ask for, such as the iCloud Drive
   * folder an earlier build wrote. It is listed whatever it answers, and its
   * failure is never reported.
   */
  quiet: boolean;
}

interface RestorePointListing {
  groups: RestorePointGroup[];
  /** Whether a destination the athlete set up was among those asked. */
  setUpDestination: boolean;
  /** The first failure a carrier raised, reported once. */
  firstError: unknown;
}

/**
 * How many plain copies each destination lists beside a sealed one, by
 * carrier id. A destination with no sealed copy listed, or with no plain copy,
 * has no key. The device's own older copies are not a destination and are
 * left out. This reads the listing the history already reads, so the count
 * and the rows it opens cannot differ.
 */
export function plainCopiesBesideSealed(groups: RestorePointGroup[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const { backend, entries } of groups) {
    if (backend.id === 'local' || !entries.some((entry) => isSealedBackupName(entry.id))) continue;
    const plain = entries.filter((entry) => !isSealedBackupName(entry.id)).length;
    if (plain > 0) counts[backend.id] = plain;
  }
  return counts;
}

/** The name a carrier is shown under. */
export function carrierName(t: TFunction, id: string): string {
  switch (id) {
    case 'webdav':
      return t('backupDestinations.webdav');
    case 'folder':
      return t('backupDestinations.folder');
    case 'googleDrive':
      return t('backupDestinations.googleDrive');
    case 'icloud':
      return t('backupDestinations.icloud');
    case 'local':
      return t('backup.carrierOlderOnDevice');
    default:
      return id;
  }
}

/** Newest first, with an entry that records no time last. */
function newestFirst(entries: BackupEntry[]): BackupEntry[] {
  const time = (entry: BackupEntry) => {
    const parsed = Date.parse(entry.timestamp);
    return Number.isNaN(parsed) ? -Infinity : parsed;
  };
  return [...entries].sort((a, b) => time(b) - time(a));
}

/**
 * Lists every candidate in the order given. A destination that is not
 * available is an error, except the device's own copies, which are simply not
 * there when there is nothing in them. The device's older copies are listed
 * only when they hold backups.
 */
export async function listRestorePoints(
  candidates: RestorePointCandidate[],
  { t }: { t: TFunction }
): Promise<RestorePointListing> {
  const groups: RestorePointGroup[] = [];
  let firstError: unknown = null;
  for (const { backend, quiet } of candidates) {
    try {
      if (!quiet && !(await backend.isAvailable())) {
        if (backend.id !== 'local') throw new Error(t('backup.destinationUnavailable'));
        continue;
      }
      const entries = await backend.listBackups();
      if (entries.length > 0 || backend.id !== 'local') {
        groups.push({ backend, entries: newestFirst(entries) });
      }
    } catch (error) {
      if (!quiet) firstError ??= error;
    }
  }
  return {
    groups,
    setUpDestination: candidates.some(({ backend }) => backend.id !== 'local'),
    firstError,
  };
}
