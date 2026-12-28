import { settings } from 'veloqrs';
import { Platform } from 'react-native';

import { debug } from '@/shared/debug/debug';

import { veloqBackupFolder, veloqSaveDocument, veloqSharedDocuments } from './modules';
import type { BookmarkedResult } from './modules';
import { plainPath } from './plainPath';
import { writeSettingNow, writeSettingsNow } from '@/shared/storage/settingsStorage';

const log = debug.create('BackupFolder');

/**
 * The backup folder the athlete picked: an Android tree URI, or an iOS bookmark
 * in base64. A grant on one phone means nothing on another, so it is held under
 * the `__` prefix, which keeps it out of the record zip.
 */
const SETTING_FOLDER = '__backup_folder';
const SETTING_FOLDER_NAME = '__backup_folder_name';
/**
 * The bookmark the folder was first held under. The system refreshes a bookmark without the
 * folder changing, so the date kept for the folder follows this one, not the current bookmark.
 */
const SETTING_FOLDER_IDENTITY = '__backup_folder_identity';
/**
 * Whether the held iOS folder is on the phone's own storage: '1' when the system said so
 * when it was picked, '0' when it said another provider holds it. Absent for a folder held
 * before the answer was kept, which is judged on its next run.
 */
const SETTING_FOLDER_ON_PHONE = '__backup_folder_on_phone';
/**
 * Set to '1' once the athlete has chosen the device copy; absent, an Android
 * run writes nothing to the phone's storage. With no folder picked, a chosen
 * copy goes to the shared `Documents/Veloq`.
 */
const SETTING_FOLDER_ON = '__backup_folder_on';

/**
 * Where an Android run with no folder picked writes, through the media store:
 * a public folder that shows in the Files app and outlives an uninstall.
 */
export const SHARED_BACKUP_FOLDER = 'Documents/Veloq';

/** The code the native side throws when a bookmark no longer resolves to a folder it can open. */
const FOLDER_UNAVAILABLE_CODE = 'ERR_FOLDER_UNAVAILABLE';

function inBuild<T>(mod: T | null, what: string): T {
  if (!mod) throw new Error(`The ${what} module is not in this build`);
  return mod;
}

const folderModule = () => inBuild(veloqBackupFolder(), 'backup folder');
const sharedDocumentsModule = () => inBuild(veloqSharedDocuments(), 'shared documents');
const saveDocumentModule = () => inBuild(veloqSaveDocument(), 'save document');

/** A bookmark of the iOS folder at `uri`, made while the picker's grant on it is held. */
export function bookmarkFolderUri(uri: string): string {
  return folderModule().bookmarkFolder(uri);
}

/**
 * Open an iOS folder from its bookmark for the rest of the process. Answers the folder's URL and
 * the bookmark to keep when the system refreshed it; throws the error `isFolderUnavailableError`
 * reads when the folder is gone.
 */
export function openBookmarkedFolder(bookmark: string): { uri: string; bookmark?: string | null } {
  return folderModule().openBookmarkedFolder(bookmark);
}

/** Whether the native side refused because the folder is gone or out of reach. */
export function isFolderUnavailableError(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === FOLDER_UNAVAILABLE_CODE;
}

/** The held folder's reference, or null when none is held. */
export function heldBackupFolder(): string | null {
  return settings.getSetting(SETTING_FOLDER) || null;
}

/**
 * Whether the device copy may go to the shared `Documents/Veloq`: on Android
 * 10 and later, once the athlete has chosen it. Below Android 10 the media store
 * takes no relative path without a storage permission, so there the folder is
 * only ever one the athlete picks.
 */
export function canWriteSharedFolder(): boolean {
  if (Platform.OS !== 'android') return false;
  if (isDeviceCopyStopped()) return false;
  try {
    return veloqSharedDocuments()?.sharedDocumentsSupported() === true;
  } catch {
    return false;
  }
}

/**
 * Whether the Android device copy is off, as it is until the athlete chooses it, so a scheduled
 * run with nowhere else to send writes nothing. An iPhone's copy stays inside the app for the
 * iPhone's own backup, which has no switch.
 */
export function isDeviceCopyStopped(): boolean {
  if (Platform.OS !== 'android') return false;
  return settings.getSetting(SETTING_FOLDER_ON) !== '1';
}

/** Whether a run writes to the shared `Documents/Veloq`, which it does while no folder is picked. */
export function isSharedBackupFolder(): boolean {
  return heldBackupFolder() === null && canWriteSharedFolder();
}

/**
 * Whether a folder reference is on this phone's own storage. A picked tree on the
 * external storage provider under the primary volume is the phone's internal
 * storage, so a copy there goes with the phone. A removable card or another
 * provider is not. A null reference is the shared Documents/Veloq, which is on the phone.
 * An iOS bookmark says nothing in itself: the answer the system gave when the folder was
 * picked is kept beside it, and a folder with no answer yet is counted as on the phone,
 * since claiming a copy is safe elsewhere is the mistake to avoid.
 */
export function isFolderReferenceOnPhone(reference: string | null): boolean {
  if (reference === null) return true;
  if (!/^content:\/\//i.test(reference)) {
    return settings.getSetting(SETTING_FOLDER_ON_PHONE) !== '0';
  }
  return /^content:\/\/com\.android\.externalstorage\.documents\/tree\/primary(%3A|:|$)/i.test(
    reference
  );
}

/** Whether the folder a run writes to is on this phone, the shared folder or a picked one on its storage. */
export function isBackupFolderOnPhone(): boolean {
  const held = heldBackupFolder();
  return held === null ? isSharedBackupFolder() : isFolderReferenceOnPhone(held);
}

/**
 * What a run writes to: the held folder's reference, the shared folder's path,
 * or null when there is neither.
 */
export function backupFolderTarget(): string | null {
  const held = heldBackupFolder();
  if (held) return settings.getSetting(SETTING_FOLDER_IDENTITY) || held;
  return isSharedBackupFolder() ? SHARED_BACKUP_FOLDER : null;
}

/** The display name of the folder a run writes to, or null when there is none. */
export function heldBackupFolderName(): string | null {
  if (!heldBackupFolder()) return isSharedBackupFolder() ? SHARED_BACKUP_FOLDER : null;
  return settings.getSetting(SETTING_FOLDER_NAME) || null;
}

/** The last part of a folder's address, which names a folder the picker gave no name. */
function endOfAddress(uri: string): string {
  const parts = decodeURIComponent(uri).split(/[/:]/).filter(Boolean);
  return parts[parts.length - 1] ?? uri;
}

/**
 * Hold a picked folder. On iOS `uri` is the picker's URL and a bookmark of it is
 * made now, while the picker's grant is held: that grant ends with the process,
 * so a run on a later launch reaches the folder only through the bookmark. A
 * folder held before gives back its Android grant.
 */
export function holdBackupFolder(uri: string, name: string, onPhone?: boolean): boolean {
  const reference = Platform.OS === 'ios' ? folderModule().bookmarkFolder(uri) : uri;
  const previous = heldBackupFolder();
  const shown = name || endOfAddress(uri);
  const written =
    onPhone === undefined
      ? writeSettingsNow({
          [SETTING_FOLDER]: reference,
          [SETTING_FOLDER_NAME]: shown,
          [SETTING_FOLDER_ON]: '1',
        })
      : writeSettingsNow({
          [SETTING_FOLDER]: reference,
          [SETTING_FOLDER_NAME]: shown,
          [SETTING_FOLDER_ON_PHONE]: onPhone ? '1' : '0',
          [SETTING_FOLDER_ON]: '1',
        });
  if (!written) return false;
  settings.deleteSetting(SETTING_FOLDER_IDENTITY);
  if (onPhone === undefined) settings.deleteSetting(SETTING_FOLDER_ON_PHONE);
  if (previous && previous !== reference) releaseFolderGrant(previous);
  return true;
}

/**
 * Let go of the held folder: its reference, its name and, on Android, the
 * grant. The device copy is off again, so the next athlete starts with no
 * destination chosen.
 */
export function forgetBackupFolder(): void {
  const folder = heldBackupFolder();
  settings.deleteSetting(SETTING_FOLDER);
  settings.deleteSetting(SETTING_FOLDER_IDENTITY);
  settings.deleteSetting(SETTING_FOLDER_NAME);
  settings.deleteSetting(SETTING_FOLDER_ON_PHONE);
  settings.deleteSetting(SETTING_FOLDER_ON);
  if (folder) releaseFolderGrant(folder);
}

/**
 * Stop the device copy on Android: let go of a picked folder and write nothing
 * to the shared one either. The zips already written stay, as they are the
 * athlete's. Picking a folder turns the copy on again.
 */
export function stopBackupFolder(): boolean {
  // Refused, the held folder stays: with the mark still set, runs would go to the shared one.
  if (!writeSettingNow(SETTING_FOLDER_ON, '')) return false;
  settings.deleteSetting(SETTING_FOLDER_ON);
  const folder = heldBackupFolder();
  settings.deleteSetting(SETTING_FOLDER);
  settings.deleteSetting(SETTING_FOLDER_IDENTITY);
  settings.deleteSetting(SETTING_FOLDER_NAME);
  settings.deleteSetting(SETTING_FOLDER_ON_PHONE);
  if (folder) releaseFolderGrant(folder);
  return true;
}

/** Turn the device copy on: the shared `Documents/Veloq` on Android, until a folder is picked. */
export function startBackupFolder(): boolean {
  return writeSettingNow(SETTING_FOLDER_ON, '1');
}

/**
 * Copy a file into the shared `Documents/Veloq`, answering the name it was given.
 * A taken name gets a numbered second file, unless `replace` is set, which first
 * removes this install's own file of that name.
 */
export async function writeToSharedFolder(
  from: string,
  name: string,
  mimeType: string,
  replace = false
): Promise<string> {
  return await sharedDocumentsModule().writeSharedDocument(
    plainPath(from),
    name,
    mimeType,
    replace
  );
}

/**
 * The files this install wrote to the shared `Documents/Veloq`, by name and
 * size. The media store lists only an install's own files, so after a
 * reinstall the earlier zips are there but not listed.
 */
export async function listSharedFolder(): Promise<{ name: string; size: number }[]> {
  return await sharedDocumentsModule().listSharedDocuments();
}

/** Copy the file `name` out of the shared `Documents/Veloq` to `to`. */
export async function readFromSharedFolder(name: string, to: string): Promise<void> {
  await sharedDocumentsModule().readSharedDocument(name, plainPath(to));
}

/** Delete the file `name` this install wrote to the shared `Documents/Veloq`. */
export async function deleteFromSharedFolder(name: string): Promise<void> {
  await sharedDocumentsModule().deleteSharedDocument(name);
}

/**
 * Run a native call through the held iOS bookmark, keeping the bookmark it
 * refreshed. The call runs off the JavaScript thread, since a folder in a cloud
 * drive holds it until the files download.
 */
async function throughBookmark<T extends BookmarkedResult>(
  call: (bookmark: string) => Promise<T>
): Promise<T> {
  const bookmark = heldBackupFolder();
  if (!bookmark) throw new Error('No backup folder chosen');
  const result = await call(bookmark);
  if (result.bookmark && result.bookmark !== bookmark) {
    const identity = settings.getSetting(SETTING_FOLDER_IDENTITY) || bookmark;
    writeSettingsNow({ [SETTING_FOLDER]: result.bookmark, [SETTING_FOLDER_IDENTITY]: identity });
  }
  return result;
}

/**
 * Copy a file into the held iOS folder under `name`. A taken name fails the
 * copy, unless `replace` is set, which swaps the file under it for this one.
 */
export async function writeToBookmarkedFolder(
  from: string,
  name: string,
  replace = false
): Promise<void> {
  await throughBookmark(
    async (bookmark) =>
      await folderModule().writeToBookmarkedFolder(bookmark, plainPath(from), name, replace)
  );
}

/** The held iOS folder's regular files, by name and size. */
export async function listBookmarkedFolder(): Promise<{ name: string; size: number }[]> {
  const result = await throughBookmark(
    async (bookmark) => await folderModule().listBookmarkedFolder(bookmark)
  );
  return result.files;
}

/** Copy the file `name` out of the held iOS folder to `to`. */
export async function readFromBookmarkedFolder(name: string, to: string): Promise<void> {
  await throughBookmark(
    async (bookmark) => await folderModule().readFromBookmarkedFolder(bookmark, name, plainPath(to))
  );
}

/** Delete the file `name` from the held iOS folder. */
export async function deleteFromBookmarkedFolder(name: string): Promise<void> {
  await throughBookmark(
    async (bookmark) => await folderModule().deleteFromBookmarkedFolder(bookmark, name)
  );
}

/**
 * Whether the held iOS folder is in iCloud Drive. False on Android, and for a
 * folder the system cannot open: that failure is the run's to report.
 */
export async function isHeldFolderInICloud(): Promise<boolean> {
  if (Platform.OS !== 'ios' || !heldBackupFolder()) return false;
  const result = await throughBookmark(
    async (bookmark) => await folderModule().isFolderUbiquitous(bookmark)
  );
  return result.ubiquitous;
}

/**
 * Whether the held iOS folder is on the phone's own storage, judged by the system and kept
 * beside the folder. Answers null on Android, with no folder held, or when the folder cannot
 * be opened: that failure is the run's to report, and the folder stays counted as on the phone.
 */
export async function judgeHeldFolderOnPhone(): Promise<boolean | null> {
  if (Platform.OS !== 'ios' || !heldBackupFolder()) return null;
  try {
    const result = await throughBookmark(
      async (bookmark) => await folderModule().isFolderOnPhone(bookmark)
    );
    writeSettingNow(SETTING_FOLDER_ON_PHONE, result.onPhone ? '1' : '0');
    return result.onPhone;
  } catch {
    return null;
  }
}

/** Whether the iOS folder the picker just returned is on the phone's own storage, read before it is held. */
export async function isPickedFolderOnPhone(uri: string): Promise<boolean | undefined> {
  if (Platform.OS !== 'ios') return undefined;
  try {
    const module = folderModule();
    return (await module.isFolderOnPhone(module.bookmarkFolder(uri))).onPhone;
  } catch {
    return undefined;
  }
}

/** Whether the iOS folder the picker just returned is in iCloud Drive, read before it is held. */
export async function isPickedFolderInICloud(uri: string): Promise<boolean> {
  if (Platform.OS !== 'ios') return false;
  const module = folderModule();
  return (await module.isFolderUbiquitous(module.bookmarkFolder(uri))).ubiquitous;
}

/**
 * Save a file to a place the athlete picks on Android's create-document screen,
 * suggesting `name` and starting in the held backup folder when there is one.
 * Answers false when the screen was backed out of.
 */
export async function saveToDevice(from: string, name: string, mimeType: string): Promise<boolean> {
  return await saveDocumentModule().saveDocument(
    plainPath(from),
    name,
    mimeType,
    heldBackupFolder()
  );
}

/**
 * Give back the persisted storage-access grant on an Android folder, so the
 * folder leaves the grants the system holds for the app. Nothing to do on iOS,
 * where the bookmark is the whole grant and deleting it is enough.
 */
function releaseFolderGrant(uri: string): void {
  if (Platform.OS !== 'android') return;
  try {
    veloqBackupFolder()?.releaseFolderGrant(uri);
  } catch (e) {
    log.warn('could not release the grant on', uri, e);
  }
}
