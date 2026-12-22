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
import { fileUri, plainPath } from '@/shared/native/plainPath';

/** Where a folder sits: Documents, beside the database (the App Group on iOS), or the cache. */
export type FolderRoot = 'documents' | 'group' | 'cache';

/**
 * How the iOS device backup treats a folder. `excluded` is marked at launch and
 * where it is made. `system cache` is the cache, which iOS never backs up.
 * `sealed` and `carried` are not marked: a sealed folder holds only what is
 * encrypted before it leaves, and a carried one is in the backup for a stated
 * reason.
 */
export type DeviceBackupAnswer = 'excluded' | 'system cache' | 'sealed' | 'carried';

/**
 * When a leftover goes. `sweepAfterDays` deletes a file by age at launch.
 * `replaced` is overwritten in place or swept by name by its owner, `engine` is
 * swept by the engine, and `library` lives and goes with the library, so a
 * recording, a held import or a share not yet taken is never aged out.
 */
export type Leftover = { sweepAfterDays: number } | 'replaced' | 'engine' | 'library';

export interface AthleteFolder {
  root: FolderRoot;
  /** The folder with a trailing slash. */
  folder: string;
  deviceBackup: DeviceBackupAnswer;
  leftover: Leftover;
  /** Another party or an earlier build makes it, so it is marked only where it exists. */
  foreign?: boolean;
}

const library = (folder: string): AthleteFolder => ({
  root: 'documents',
  folder,
  deviceBackup: 'excluded',
  leftover: 'library',
});

/**
 * Every folder that holds athlete data, with its two answers. The launch marks
 * and the sweep read these rows, and the wipe deletes what the cache rows name.
 */
export const ATHLETE_FOLDERS: readonly AthleteFolder[] = [
  library('recordings/'),
  library('recording-drafts/'),
  library('garmin-swap/'),
  library('opened-activities/'),
  library('opened-previews/'),
  library('held-import/'),
  // iOS puts an opened file in Inbox, and the old upload queue kept pending_uploads.
  { ...library('Inbox/'), foreign: true },
  { ...library('pending_uploads/'), foreign: true },
  // The engine sweeps the two spools itself, so this table must not run a second sweep.
  { root: 'group', folder: 'exports/', deviceBackup: 'excluded', leftover: 'engine' },
  { root: 'group', folder: 'imports/', deviceBackup: 'excluded', leftover: 'engine' },
  { root: 'group', folder: 'shared-into/', deviceBackup: 'excluded', leftover: 'library' },
  // Copies a kill part way leaves, which their owner deletes when it settles.
  {
    root: 'cache',
    folder: 'restores/',
    deviceBackup: 'system cache',
    leftover: { sweepAfterDays: 2 },
  },
  {
    root: 'cache',
    folder: 'read-backs/',
    deviceBackup: 'system cache',
    leftover: { sweepAfterDays: 2 },
  },
  {
    root: 'cache',
    folder: 'collection-imports/',
    deviceBackup: 'system cache',
    leftover: { sweepAfterDays: 2 },
  },
  {
    root: 'cache',
    folder: 'notification_routes/',
    deviceBackup: 'system cache',
    leftover: { sweepAfterDays: 7 },
  },
  // Named files here are swept by name in the backup cache sweep, and a lapsed export may be pending.
  { root: 'cache', folder: 'exports/', deviceBackup: 'system cache', leftover: 'replaced' },
  { root: 'cache', folder: 'shared-into/', deviceBackup: 'system cache', leftover: 'library' },
];

const rowsIn = (root: FolderRoot) => ATHLETE_FOLDERS.filter((row) => row.root === root);

/** Folders under Documents that are made here and marked where they are made. */
export const DOCUMENT_ATHLETE_FOLDERS = rowsIn('documents')
  .filter((row) => !row.foreign)
  .map((row) => row.folder) as readonly string[];

export type DocumentAthleteFolder =
  | 'recordings/'
  | 'recording-drafts/'
  | 'garmin-swap/'
  | 'opened-activities/'
  | 'opened-previews/'
  | 'held-import/';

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
 * The folder the App Group rows sit in, as a plain path with a trailing slash: the
 * database's own folder, or the App Group container when there is no database
 * path. Null when neither is known.
 */
function groupBase(dbPath: string | null): string | null {
  const group = dbPath ? dbPath.slice(0, dbPath.lastIndexOf('/') + 1) : appGroupPath();
  return group ? plainPath(group).replace(/\/?$/, '/') : null;
}

/**
 * Delete the App Group folders that go with the library, beside `dbPath`: every
 * group row whose leftover is `library`. The engine's two spools are not in that
 * set, because the engine's clear deletes them itself.
 */
export async function deleteGroupLibraryFolders(dbPath: string | null): Promise<void> {
  const base = groupBase(dbPath);
  if (!base) return;
  await Promise.all(
    ATHLETE_FOLDERS.filter((row) => row.root === 'group' && row.leftover === 'library').map(
      (row) => FileSystem.deleteAsync(fileUri(`${base}${row.folder}`), { idempotent: true })
    )
  );
}

/**
 * Mark every `excluded` folder, the App Group ones beside `dbPath`. Every
 * launch, signed in or not, because a folder made by an earlier build never
 * asked and a wipe that deletes one takes its mark with it.
 */
export function excludeAthleteFoldersFromDeviceBackup(dbPath: string | null): void {
  const docs = FileSystem.documentDirectory;
  const base = groupBase(dbPath);
  for (const row of ATHLETE_FOLDERS) {
    if (row.deviceBackup !== 'excluded') continue;
    const parent = row.root === 'documents' ? docs : base;
    if (!parent) continue;
    const path = `${parent}${row.folder}`;
    const result = row.foreign ? excludeExistingFromBackup(path) : excludeFromBackup(path);
    if (result === false) {
      console.warn(`[launch] ${row.folder} is not excluded from the device backup`);
    }
  }
}

const DAY_SECONDS = 24 * 60 * 60;

/**
 * Delete every file older than its folder's age, for the rows that carry one.
 * Swept by folder and age, never by name, and only the cache rows: a folder
 * that lives with the library is not in this set.
 */
export async function sweepAgedAthleteFolders(now: number = Date.now()): Promise<void> {
  const cache = FileSystem.cacheDirectory;
  if (!cache) return;
  for (const row of rowsIn('cache')) {
    if (typeof row.leftover !== 'object') continue;
    const dir = `${cache}${row.folder}`;
    let names: string[];
    try {
      names = await FileSystem.readDirectoryAsync(dir);
    } catch {
      continue;
    }
    const cutoff = now / 1000 - row.leftover.sweepAfterDays * DAY_SECONDS;
    for (const name of names) {
      try {
        const info = await FileSystem.getInfoAsync(`${dir}${name}`);
        const modified = info.exists ? info.modificationTime : undefined;
        if (modified !== undefined && modified < cutoff) {
          await FileSystem.deleteAsync(`${dir}${name}`, { idempotent: true });
        }
      } catch (error) {
        console.warn('[launch] could not sweep', `${row.folder}${name}`, error);
      }
    }
  }
}
