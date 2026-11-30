/**
 * Legacy reader for the app's old backup directory.
 *
 * Nothing writes there any more. On iOS the backups an older build made stay
 * listed for restore, and go only with a wipe. On Android they move to the
 * shared `Documents/Veloq` and the directory goes once they have, since Android
 * deletes it with the app.
 */

import * as FileSystem from 'expo-file-system/legacy';
import { backupEntryFromSidecar, type BackupBackend, type BackupEntry } from './types';
import { safeGetTime } from '@/shared/format/format';
import { excludeFromBackup } from '@/shared/native/backupExclusion';
import {
  canWriteSharedFolder,
  listSharedFolder,
  writeToSharedFolder,
} from '@/shared/native/backupFolder';
import { BACKUP_NAME_PREFIX } from './backupName';
import { backupExtension, type BackupExtension } from '../../backupFileKind';

/** Resolve the backup directory at call time (not module load time). */
function getBackupDir(): string {
  const docDir = FileSystem.documentDirectory;
  if (!docDir) throw new Error('Device storage not available');
  return `${docDir}backups/`;
}

/**
 * The share sheet's copy of a record zip, named by `backupFileName`. It is
 * written under the cache's exports directory, which the wipe deletes whole,
 * and older builds wrote it at the cache root, which is matched here.
 */
export const SHARE_COPY_PREFIX = BACKUP_NAME_PREFIX;

/**
 * The restore copies older builds wrote at the cache root, before restores had
 * a directory of their own in `cacheFiles.ts`. Matched so the wipe still finds
 * one a kill left behind.
 */
const RESTORE_COPY_PREFIX = 'restore-';

/** The whole-database snapshot an older auto-backup staged in the cache root before uploading. */
export const AUTOBACKUP_SNAPSHOT_PREFIX = 'veloq-autobackup-';

/**
 * Delete every backup file on the device: the local backups, the old
 * whole-database copies beside them, and the copies older builds left at the
 * cache root.
 *
 * A record zip names its athlete and carries their decisions, an old database
 * copy carries their whole library, and the login screen offers the newest
 * local backup to whoever opens an empty library.
 */
export async function deleteBackupFiles(): Promise<void> {
  const deletions: Promise<void>[] = [FileSystem.deleteAsync(getBackupDir(), { idempotent: true })];
  const cacheDir = FileSystem.cacheDirectory;
  if (cacheDir) {
    const info = await FileSystem.getInfoAsync(cacheDir);
    const names = info.exists ? await FileSystem.readDirectoryAsync(cacheDir) : [];
    for (const name of names) {
      if (
        name.startsWith(SHARE_COPY_PREFIX) ||
        name.startsWith(RESTORE_COPY_PREFIX) ||
        name.startsWith(AUTOBACKUP_SNAPSHOT_PREFIX)
      ) {
        deletions.push(FileSystem.deleteAsync(`${cacheDir}${name}`, { idempotent: true }));
      }
    }
  }
  await Promise.all(deletions);
}

/**
 * Keep the backup directory out of the device backup.
 *
 * The platform backup already carries the latest record zip from the documents
 * root, so the generations here are copies of it, and an older build left whole
 * database copies beside them. The attribute lives on the directory, so a wipe
 * that deletes it takes the attribute too, so launch asks every time.
 */
export function excludeLocalBackupsFromDeviceBackup(): void {
  const docDir = FileSystem.documentDirectory;
  if (!docDir) return;
  if (excludeFromBackup(`${docDir}backups/`) === false) {
    console.warn('[backup] local backups are not excluded from the device backup');
  }
}

/** A file the move accounts for: a backup, or the sidecar that describes one. */
/** The kinds the device copy keeps: a record zip, a sealed record and a database copy. */
const STORED_EXTENSIONS: readonly BackupExtension[] = ['.zip', '.sealed', '.veloqdb'];

function isStoredBackup(name: string): boolean {
  const extension = backupExtension(name);
  return extension !== null && STORED_EXTENSIONS.includes(extension);
}

function isMovableBackupFile(name: string): boolean {
  return isStoredBackup(name) || name.endsWith('.meta.json');
}

function sharedMimeType(name: string): string {
  const extension = backupExtension(name);
  if (extension === '.zip') return 'application/zip';
  // A sealed record is opaque bytes to the media store, as a database copy is.
  if (extension === '.veloqdb' || extension === '.sealed') return 'application/octet-stream';
  return 'application/json';
}

/**
 * Copy one file to the shared folder and check the copy by size against the
 * folder's own listing, so a copy the media store wrote short fails here. A
 * file the folder already holds at the same name and size is an earlier copy
 * whose private delete failed, so it is not written again: the media store
 * would keep the second one under a numbered name.
 */
async function copyChecked(source: string, name: string): Promise<void> {
  const info = await FileSystem.getInfoAsync(source);
  if (!info.exists) throw new Error(`Backup file not found: ${name}`);
  const held = await listSharedFolder();
  if (held.some((file) => file.name === name && file.size === info.size)) return;
  const written = await writeToSharedFolder(source, name, sharedMimeType(name));
  const listed = await listSharedFolder();
  if (!listed.some((file) => file.name === written && file.size === info.size)) {
    throw new Error(`The copy of ${name} does not match its source`);
  }
}

/**
 * Move the old backup directory to the shared `Documents/Veloq` on Android.
 * Every backup and sidecar in it is copied there and checked by size, and its
 * private file is deleted only once that copy has checked. A copy that fails
 * throws, so the files not yet moved stay for the next launch. The directory
 * goes only when nothing in it is left: a file that is neither a backup nor a
 * sidecar is not accounted for, so it stays with the directory. While the
 * athlete has stopped the device copy the directory is left alone.
 */
export async function moveOlderBackupsToSharedFolder(): Promise<void> {
  if (!canWriteSharedFolder()) return;
  const dir = getBackupDir();
  if (!(await FileSystem.getInfoAsync(dir)).exists) return;
  let leftBehind = false;
  for (const name of await FileSystem.readDirectoryAsync(dir)) {
    if (!isMovableBackupFile(name)) {
      leftBehind = true;
      continue;
    }
    await copyChecked(`${dir}${name}`, name);
    await FileSystem.deleteAsync(`${dir}${name}`, { idempotent: true });
  }
  if (!leftBehind) await FileSystem.deleteAsync(dir, { idempotent: true });
}

export const localBackend: BackupBackend = {
  id: 'local',
  name: 'This device (older backups)',
  isRemote: false,

  async isAvailable(): Promise<boolean> {
    return true; // Always available
  },

  async listBackups(): Promise<BackupEntry[]> {
    const dir = getBackupDir();
    if (!(await FileSystem.getInfoAsync(dir)).exists) return [];
    const files = await FileSystem.readDirectoryAsync(dir);
    const entries: BackupEntry[] = [];

    for (const file of files) {
      if (!isStoredBackup(file)) continue;

      const metaPath = `${dir}${file}.meta.json`;
      const metaInfo = await FileSystem.getInfoAsync(metaPath);
      if (!metaInfo.exists) continue;

      try {
        const metaJson = await FileSystem.readAsStringAsync(metaPath);
        const meta = backupEntryFromSidecar(JSON.parse(metaJson));
        if (meta) entries.push(meta);
      } catch {
        // Skip entries with corrupt metadata
      }
    }

    // Sort newest first
    entries.sort((a, b) => safeGetTime(new Date(b.timestamp)) - safeGetTime(new Date(a.timestamp)));
    return entries;
  },

  async upload(): Promise<string> {
    throw new Error('The old backup directory is read-only');
  },

  async download(backupId: string, destPath: string): Promise<void> {
    const dir = getBackupDir();
    const sourcePath = `${dir}${backupId}`;
    const info = await FileSystem.getInfoAsync(sourcePath);
    if (!info.exists) {
      throw new Error(`Backup not found: ${backupId}`);
    }
    await FileSystem.copyAsync({ from: sourcePath, to: destPath });
  },

  async putObject(): Promise<void> {
    throw new Error('The old backup directory is read-only');
  },

  async listObjects(): Promise<[]> {
    return [];
  },

  async fetchObject(): Promise<void> {
    throw new Error('The old backup directory holds no objects');
  },
};
