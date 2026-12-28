/**
 * A folder the athlete picks on their own storage: an iOS Files folder, which
 * may sit in a cloud drive, or an Android storage-access folder. On Android,
 * once the athlete turns the device copy on and until a folder is picked, the
 * shared `Documents/Veloq`, written through the media store.
 *
 * Each run adds one record file and deletes only a plain zip an older build
 * left, once a sealed copy is verified: the folder is the athlete's, so what
 * else it keeps is theirs to manage. Which folder
 * is held, and how, is `shared/native/backupFolder.ts`. On Android the picker
 * takes a persistable grant on the tree and the files are reached through it
 * here. On iOS every call goes through the native module, which resolves the
 * bookmark and opens the folder for the length of the call.
 */

import { Directory, File } from 'expo-file-system';
import * as FileSystem from 'expo-file-system/legacy';
import { Platform } from 'react-native';
import { errorMessage } from '@/shared/format/errorMessage';

import { safeGetTime } from '@/shared/format/format';
import { fileUri } from '@/shared/native/plainPath';
import { readBackCopyUri } from '@/shared/storage/cacheFiles';
import {
  backupFolderTarget,
  deleteFromBookmarkedFolder,
  deleteFromSharedFolder,
  forgetBackupFolder,
  heldBackupFolder,
  heldBackupFolderName,
  holdBackupFolder,
  isFolderUnavailableError,
  isHeldFolderInICloud,
  isPickedFolderInICloud,
  isPickedFolderOnPhone,
  judgeHeldFolderOnPhone,
  isBackupFolderOnPhone,
  isSharedBackupFolder,
  listBookmarkedFolder,
  listSharedFolder,
  readFromBookmarkedFolder,
  readFromSharedFolder,
  startBackupFolder,
  stopBackupFolder,
  isDeviceCopyStopped,
  writeToBookmarkedFolder,
  writeToSharedFolder,
} from '@/shared/native/backupFolder';
import { pickDirectory } from '@/shared/native/pickDirectory';
import { backupFileName, backupMimeType, backupNameTimestamp } from './backupName';
import { BackupTransferError, missingObjectFailure } from './errors';
import { readBackupScopes, type BackupScopes } from '../backupScopes';
import {
  backupEntryFromSidecar,
  sidecarName,
  withSidecar,
  type BackupBackend,
  type BackupEntry,
  type BackupObject,
} from './types';
import { debug } from '@/shared/debug/debug';

const log = debug.create('FolderBackend');

export {
  forgetBackupFolder,
  isBackupFolderOnPhone,
  isDeviceCopyStopped,
  isSharedBackupFolder,
  startBackupFolder,
  stopBackupFolder,
};

function folderUnavailable(operation: string, cause: unknown): BackupTransferError {
  const detail = errorMessage(cause);
  return new BackupTransferError(
    operation,
    'folder_unavailable',
    `${operation} failed: the backup folder is out of reach (${detail})`
  );
}

/** Run an iOS bookmark call, reporting a folder out of reach as one. */
async function onIos<T>(operation: string, call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (e) {
    throw isFolderUnavailableError(e) ? folderUnavailable(operation, e) : e;
  }
}

/**
 * The Android tree, once it has answered. A folder that was deleted, sits on
 * storage that was removed, or whose grant was revoked either reads as missing
 * or throws, and both need the athlete to choose it again.
 */
function reachableTree(operation: string): Directory {
  const uri = heldBackupFolder();
  if (!uri) throw new Error('No backup folder chosen');
  const dir = new Directory(uri);
  let exists: boolean;
  try {
    exists = dir.exists;
  } catch (e) {
    throw folderUnavailable(operation, e);
  }
  if (!exists) throw folderUnavailable(operation, 'it no longer exists');
  return dir;
}

/** The Android tree's regular files. */
function treeFiles(operation: string): File[] {
  const dir = reachableTree(operation);
  let children: (Directory | File)[];
  try {
    children = dir.list();
  } catch (e) {
    throw folderUnavailable(operation, e);
  }
  return children.filter((child): child is File => child instanceof File);
}

const STAGING_SUFFIX = '.part';
const RETIRED_SUFFIX = '.old';

/** A name a swap leaves behind: the staged copy, or the old one set aside. Neither is a backup. */
function isSwapName(name: string): boolean {
  return name.endsWith(STAGING_SUFFIX) || name.endsWith(RETIRED_SUFFIX);
}

function deleteQuietly(file: File): void {
  try {
    file.delete();
  } catch {
    // A folder that refused the write may refuse the delete as well.
  }
}

/**
 * Replace the file `name` in a storage-access folder. A document uri cannot be
 * renamed through the file module, so the swap uses only create, write and
 * delete. The new bytes are written under a staging name and read back by
 * size, the held copy goes, the final name is written and read back, and only
 * then does the staged copy go. A stop between the steps leaves the whole new
 * copy under the staging name, and the next put of the object starts again
 * from the bytes it still owes.
 */
function swapIntoTree(dir: Directory, operation: string, name: string, bytes: Uint8Array): void {
  const staging = name + STAGING_SUFFIX;
  let files = treeFiles(operation);
  const find = (n: string) => files.find((file) => file.name === n);
  const leftover = find(staging);
  if (leftover) deleteQuietly(leftover);
  const writeVerified = (fileName: string): File => {
    const target = dir.createFile(fileName, OBJECT_MIME_TYPE);
    try {
      target.write(bytes);
      if (target.size !== bytes.length) throw new Error('The backup object was written short');
    } catch (e) {
      deleteQuietly(target);
      throw e;
    }
    return target;
  };
  const staged = writeVerified(staging);
  files = treeFiles(operation);
  const held = find(name);
  if (held) held.delete();
  // A failure here leaves the staged copy whole for the next run.
  writeVerified(name);
  deleteQuietly(staged);
}

/**
 * Open the platform's folder picker and hold the folder chosen. Returns its
 * display name, or null when the athlete dismissed the picker, in which case
 * the folder held before stays as it was.
 */
export async function pickBackupFolder(): Promise<string | null> {
  const picked = await pickDirectory();
  if (!picked) return null;
  // Refused before it is held, so the folder held until now stays.
  if (!metadataOnly(readBackupScopes()) && (await isPickedFolderInICloud(picked.uri))) {
    throw iCloudScopeFailure('Choose backup folder');
  }
  const onPhone = await isPickedFolderOnPhone(picked.uri);
  if (holdBackupFolder(picked.uri, picked.name, onPhone) === false) return null;
  return heldBackupFolderName();
}

/** The display name of the folder a run writes to, or null when there is none. */
export function getBackupFolderName(): string | null {
  return heldBackupFolderName();
}

/** The folder's regular files by name and size, on whichever platform holds it. */
async function folderFiles(operation: string): Promise<{ name: string; size: number }[]> {
  if (Platform.OS === 'ios') return await onIos(operation, listBookmarkedFolder);
  if (isSharedBackupFolder()) return await listSharedFolder();
  return treeFiles(operation).map((file) => ({ name: file.name, size: file.size ?? 0 }));
}

/**
 * Copy the file `name` out of the folder to `destPath`. A read that fails for a
 * name the folder no longer lists is a missing object; any other failure keeps
 * its own error, so the folder being out of reach still reads as out of reach.
 */
async function readFolderFile(operation: string, name: string, destPath: string): Promise<void> {
  try {
    await copyFolderFile(operation, name, destPath);
  } catch (error) {
    const held = await folderFiles(operation);
    if (!held.some((file) => file.name === name)) throw missingObjectFailure(operation, name);
    throw error;
  }
}

async function copyFolderFile(operation: string, name: string, destPath: string): Promise<void> {
  if (Platform.OS === 'ios') {
    await onIos(operation, () => readFromBookmarkedFolder(name, destPath));
    return;
  }
  if (isSharedBackupFolder()) {
    await readFromSharedFolder(name, destPath);
    return;
  }
  const source = treeFiles(operation).find((file) => file.name === name);
  if (!source) throw new Error(`Backup not found: ${name}`);
  await source.copy(new File(fileUri(destPath)), { overwrite: true });
}

const OBJECT_MIME_TYPE = 'application/octet-stream';

function metadataOnly(scopes: BackupScopes): boolean {
  return !scopes.activity && !scopes.wellness;
}

/** iCloud Drive keeps the record alone, so any wider scope needs another folder. */
function iCloudScopeFailure(operation: string): BackupTransferError {
  return new BackupTransferError(
    operation,
    'icloud_scope',
    `${operation} refused: a folder in iCloud Drive takes the metadata record alone`
  );
}

/**
 * A scratch file for one sidecar, named by its own name so two never meet. It sits among the
 * read-back copies, which the launch sweep ages out and the wipe deletes whole, so one a kill
 * leaves behind does not outlive them.
 */
function sidecarScratch(name: string): Promise<string> {
  return readBackCopyUri(`folder-sidecar-${name}`);
}

/** The sidecar beside a record, or null when unreadable: a label is not worth a failed listing. */
async function readSidecar(name: string): Promise<BackupEntry | null> {
  let scratch: string | null = null;
  try {
    scratch = await sidecarScratch(sidecarName(name));
    await copyFolderFile('Read backup details', sidecarName(name), scratch);
    return backupEntryFromSidecar(JSON.parse(await FileSystem.readAsStringAsync(fileUri(scratch))));
  } catch {
    return null;
  } finally {
    if (scratch)
      await FileSystem.deleteAsync(fileUri(scratch), { idempotent: true }).catch(() => {});
  }
}

/** Write the sidecar beside the record `name`, replacing one of that name. */
async function writeSidecar(name: string, entry: BackupEntry): Promise<void> {
  const scratch = await sidecarScratch(sidecarName(name));
  try {
    await FileSystem.writeAsStringAsync(fileUri(scratch), JSON.stringify(entry, null, 2));
    await folderBackend.putObject?.(sidecarName(name), scratch);
  } finally {
    await FileSystem.deleteAsync(fileUri(scratch), { idempotent: true }).catch(() => {});
  }
}

/** Delete the file `name` from the folder, whichever platform holds it. */
async function removeFile(operation: string, name: string): Promise<void> {
  if (Platform.OS === 'ios') {
    await onIos(operation, () => deleteFromBookmarkedFolder(name));
    return;
  }
  if (isSharedBackupFolder()) {
    await deleteFromSharedFolder(name);
    return;
  }
  for (const file of treeFiles(operation)) {
    if (file.name === name) file.delete();
  }
}

/** Whether the held folder was in iCloud Drive when the carrier last settled. */
let heldFolderInICloud = false;

/** Write the record file and return the name it took. */
async function writeRecord(
  operation: string,
  localPath: string,
  metadata: Omit<BackupEntry, 'id'>
): Promise<string> {
  const name = backupFileName(metadata.timestamp, metadata.sealed);
  if (Platform.OS === 'ios') {
    await onIos(operation, () => writeToBookmarkedFolder(localPath, name));
    return name;
  }
  if (isSharedBackupFolder())
    return await writeToSharedFolder(localPath, name, backupMimeType(metadata.sealed));
  const dir = reachableTree(operation);
  // Read first, so a zip that cannot be read leaves no empty file behind.
  const bytes = await new File(localPath).bytes();
  const target = dir.createFile(name, backupMimeType(metadata.sealed));
  try {
    target.write(bytes);
  } catch (e) {
    // The file is this run's own and holds a partial zip, so it goes.
    deleteQuietly(target);
    throw e;
  }
  return name;
}

export const folderBackend: BackupBackend = {
  id: 'folder',
  name: 'Folder',
  isRemote: false,
  takes: (scopes) => !heldFolderInICloud || metadataOnly(scopes),

  // A folder that cannot be opened is left for the run to report as out of reach.
  async settle(): Promise<void> {
    try {
      heldFolderInICloud = Platform.OS === 'ios' && (await isHeldFolderInICloud());
    } catch {
      heldFolderInICloud = false;
    }
    // A folder held before the answer was kept is judged here, on its next run.
    await judgeHeldFolderOnPhone();
  },

  scopeRefusal: (scopes) =>
    heldFolderInICloud && !metadataOnly(scopes) ? iCloudScopeFailure('Back up') : null,

  // Held, not resolved: a folder that has gone out of reach is a failure the
  // athlete is shown, not a carrier that quietly stops being tried.
  async isAvailable(): Promise<boolean> {
    return backupFolderTarget() !== null;
  },

  async listBackups(): Promise<BackupEntry[]> {
    const operation = 'List backups';
    const files = await folderFiles(operation);
    const entries: BackupEntry[] = [];
    const held = new Set(files.map((file) => file.name));
    for (const { name, size } of files) {
      const timestamp = backupNameTimestamp(name);
      if (!timestamp) continue;
      const listed: BackupEntry = {
        id: name,
        timestamp,
        sizeBytes: size,
        appVersion: '',
        sealed: name.endsWith('.sealed'),
      };
      const sidecar = held.has(sidecarName(name)) ? await readSidecar(name) : null;
      entries.push(withSidecar(listed, sidecar));
    }
    entries.sort((a, b) => safeGetTime(new Date(b.timestamp)) - safeGetTime(new Date(a.timestamp)));
    return entries;
  },

  async upload(localPath: string, metadata: Omit<BackupEntry, 'id'>): Promise<string> {
    const operation = 'Copy backup';
    const name = await writeRecord(operation, localPath, metadata);
    // The record is whole without it, so a sidecar the folder refuses leaves only the label out.
    try {
      await writeSidecar(name, { ...metadata, id: name });
    } catch (error) {
      log.warn(`Writing the sidecar of ${name} failed:`, errorMessage(error));
    }
    return name;
  },

  async deleteBackup(backupId: string): Promise<void> {
    const operation = 'Delete backup';
    // The sidecar goes first: a record with none still lists by its name, so a
    // failure between the two leaves one the next run removes.
    if ((await folderFiles(operation)).some((file) => file.name === sidecarName(backupId)))
      await removeFile(operation, sidecarName(backupId));
    await removeFile(operation, backupId);
  },

  async download(backupId: string, destPath: string): Promise<void> {
    await readFolderFile('Restore backup', backupId, destPath);
  },
  /**
   * An object of the same name is replaced: on a storage-access folder the new
   * bytes are written and read back under a staging name, then written under the
   * name once the held copy goes, so a kill leaves a whole copy under one of the
   * two. The iOS folder and the shared
   * Documents/Veloq take a replace option on their native write. A second file
   * under a taken name would otherwise be refused or kept under a numbered one.
   */
  async putObject(name: string, localPath: string): Promise<void> {
    const operation = 'Copy backup object';
    if (Platform.OS === 'ios') {
      await onIos(operation, () => writeToBookmarkedFolder(localPath, name, true));
      return;
    }
    if (isSharedBackupFolder()) {
      await writeToSharedFolder(localPath, name, OBJECT_MIME_TYPE, true);
      return;
    }
    const dir = reachableTree(operation);
    // Read first, so a file that cannot be read replaces nothing.
    const bytes = await new File(localPath).bytes();
    swapIntoTree(dir, operation, name, bytes);
  },

  /** An object has no sidecar, so removing it is removing the file of that name, which is a success when none is there. */
  async deleteObject(name: string): Promise<void> {
    await folderBackend.deleteBackup?.(name);
  },

  async listObjects(prefix: string): Promise<BackupObject[]> {
    const files = await folderFiles('List backup objects');
    return files
      .filter((file) => file.name.startsWith(prefix) && !isSwapName(file.name))
      .map((file) => ({ name: file.name, sizeBytes: file.size }));
  },

  async fetchObject(name: string, destPath: string): Promise<void> {
    await readFolderFile('Restore backup object', name, destPath);
  },
};
