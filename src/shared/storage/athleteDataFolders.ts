/**
 * Every folder the app makes outside the database that holds athlete data on
 * iOS, and the one place that keeps them out of the device backup.
 *
 * iOS copies Documents and the App Group container into the iCloud or computer
 * backup unless a path carries the exclusion attribute, and the attribute
 * belongs to the file or folder, so a file replaced atomically loses a mark set
 * on it. Each of these is therefore a folder that is marked where it is made
 * and again at every launch, and a file that is rewritten lives inside one.
 * Only the sealed record leaves the device.
 *
 * Folders the app marks elsewhere (the database, its sidecars and the panic
 * log, the tile store, the terrain previews, the local backups) are not listed
 * here; they are not athlete data a plain copy would expose.
 */

import * as FileSystem from 'expo-file-system/legacy';

import { appGroupPath } from '@/shared/native/appGroup';
import { excludeExistingFromBackup, excludeFromBackup } from '@/shared/native/backupExclusion';
import { plainPath } from '@/shared/native/plainPath';

/** Folders under Documents, each with a trailing slash. */
export const DOCUMENT_ATHLETE_FOLDERS = [
  'recordings/',
  'recording-drafts/',
  'garmin-swap/',
  'opened-activities/',
  'opened-previews/',
  'held-import/',
] as const;

/**
 * Folders another party makes or an earlier build did: iOS puts an opened file
 * in Inbox, and the old upload queue kept pending_uploads. Marked only where
 * they exist, since making them would leave an empty folder nothing uses.
 */
export const FOREIGN_DOCUMENT_FOLDERS = ['Inbox/', 'pending_uploads/'] as const;

/**
 * Folders under the database's own folder, which is the App Group container on
 * iOS: the link export and import spools, and what the share extension left.
 */
export const GROUP_ATHLETE_FOLDERS = ['exports/', 'imports/', 'shared-into/'] as const;

export type DocumentAthleteFolder = (typeof DOCUMENT_ATHLETE_FOLDERS)[number];

/** The URI of a folder under Documents, or null where there is no documents directory. */
export function documentFolder(folder: DocumentAthleteFolder): string | null {
  const docs = FileSystem.documentDirectory;
  return docs ? `${docs}${folder}` : null;
}

/**
 * Make `folder` under Documents if it is missing and keep it out of the device
 * backup. Resolves the folder's URI. A mark that does not take is logged and
 * does not stop the write the caller is about to make.
 */
export async function ensureExcludedFolder(folder: DocumentAthleteFolder): Promise<string> {
  const uri = documentFolder(folder);
  if (!uri) throw new Error('Device storage not available');
  const info = await FileSystem.getInfoAsync(uri);
  if (!info.exists) await FileSystem.makeDirectoryAsync(uri, { intermediates: true });
  if (excludeFromBackup(uri) === false) {
    console.warn(`[backup] ${folder} is not excluded from the device backup`);
  }
  return uri;
}

/**
 * Mark every folder in the lists, the App Group ones beside `dbPath`. Every
 * launch, signed in or not, because a folder made by an earlier build never
 * asked and a wipe that deletes one takes its mark with it.
 */
export function excludeAthleteFoldersFromDeviceBackup(dbPath: string | null): void {
  for (const folder of DOCUMENT_ATHLETE_FOLDERS) {
    const uri = documentFolder(folder);
    if (uri && excludeFromBackup(uri) === false) {
      console.warn(`[launch] ${folder} is not excluded from the device backup`);
    }
  }
  const docs = FileSystem.documentDirectory;
  for (const folder of FOREIGN_DOCUMENT_FOLDERS) {
    if (docs && excludeExistingFromBackup(`${docs}${folder}`) === false) {
      console.warn(`[launch] ${folder} is not excluded from the device backup`);
    }
  }
  const group = dbPath ? dbPath.slice(0, dbPath.lastIndexOf('/') + 1) : appGroupPath();
  if (!group) return;
  const base = plainPath(group).replace(/\/?$/, '/');
  for (const folder of GROUP_ATHLETE_FOLDERS) {
    if (excludeFromBackup(`${base}${folder}`) === false) {
      console.warn(`[launch] ${folder} is not excluded from the device backup`);
    }
  }
}
