/**
 * The directories in the cache that hold the athlete's own files.
 *
 * A file handed to the share sheet, a route picture for a notification, the
 * document picker's copy of a file chosen for import and a restore's copy of a
 * backup each sit in a directory of their own, so the wipe deletes the
 * directory rather than a list of names and a new copy cannot slip past it.
 */

import * as FileSystem from 'expo-file-system/legacy';

/** Every file the app writes for the share sheet: backups, activity exports, GPX, crash logs. */
export const EXPORTS_DIR = 'exports/';

/** The route line an enriched notification carries. */
export const ROUTE_LINE_DIR = 'notification_routes/';

/** The directory a pick of several files, or a folder, is gathered into before it is imported. */
export const IMPORT_STAGING_DIR = 'collection-imports/';

/** Where the document picker copies a file chosen for import, on both platforms. */
const PICKER_DIR = 'DocumentPicker/';

/** The copies a restore takes of a backup before reading it. */
export const RESTORES_DIR = 'restores/';

/** The copies a backup run fetches back from a carrier to compare with what it sent. */
export const READ_BACKS_DIR = 'read-backs/';

/**
 * The folder the Android share copies each file another app shares into, one
 * folder per file under a random name, so two shares of one name never meet.
 * The expo-sharing patch writes it (`scripts/patches/expo-sharing.js`).
 */
export const SHARED_INTO_DIR = 'shared-into/';

/**
 * Names older builds wrote straight into the cache root, before exports had a
 * directory: the activity exports, GPX files under the activity's name, and
 * the crash log.
 */
function isLegacyExport(name: string): boolean {
  return (
    name.startsWith('veloq-activities-') || name.endsWith('.gpx') || name === 'veloq-crash-log.txt'
  );
}

/**
 * The extensions of an athlete file an earlier build copied to the cache root
 * when another app shared it.
 */
const LEGACY_SHARE_EXTENSIONS = ['.fit', '.tcx', '.gz', '.zip', '.sealed', '.veloq'];

/**
 * Whether the cache-root name `name` is a copy of a shared file that an earlier build left under
 * the file's own name. No current code writes a file with these extensions to the cache root. A
 * name Veloq itself writes (`veloq-` prefix) is a backup or an export, and the backup sweep and the
 * wipe's backup deletion decide it, so it is left to them.
 */
export function isLegacyShareCopy(name: string): boolean {
  return (
    !name.startsWith('veloq-') &&
    LEGACY_SHARE_EXTENSIONS.some((extension) => name.endsWith(extension))
  );
}

function cacheRoot(): string {
  const cacheDir = FileSystem.cacheDirectory;
  if (!cacheDir) throw new Error('Device storage not available');
  return cacheDir;
}

/** The uri to write a file for the share sheet to, with its directory made. */
export async function exportFileUri(filename: string): Promise<string> {
  const dir = `${cacheRoot()}${EXPORTS_DIR}`;
  await FileSystem.makeDirectoryAsync(dir, { intermediates: true });
  return `${dir}${filename}`;
}

/**
 * The uri a restore copies a backup to before reading it, with its directory
 * made. Each copy is deleted when its restore settles, so only a kill part way
 * leaves one, and the wipe deletes the directory whole.
 */
export async function restoreCopyUri(filename: string): Promise<string> {
  const dir = `${cacheRoot()}${RESTORES_DIR}`;
  await FileSystem.makeDirectoryAsync(dir, { intermediates: true });
  return `${dir}${filename}`;
}

/**
 * The uri a backup run fetches a carrier's copy back into, with its directory
 * made. The run deletes it once compared, and the wipe deletes the directory
 * whole, which covers one a kill left behind.
 */
export async function readBackCopyUri(filename: string): Promise<string> {
  const dir = `${cacheRoot()}${READ_BACKS_DIR}`;
  await FileSystem.makeDirectoryAsync(dir, { intermediates: true });
  return `${dir}${filename}`;
}

/**
 * Whether the engine path `path` is a copy the app made for an import, a pick gathered into the
 * staging directory or the document picker's own copy, and so the app's to delete once its
 * import ends.
 */
export function isImportCopyPath(path: string): boolean {
  const cacheDir = FileSystem.cacheDirectory;
  if (!cacheDir) return false;
  const root = decodeURIComponent(cacheDir.replace(/^file:\/\//, ''));
  return [IMPORT_STAGING_DIR, PICKER_DIR].some((dir) => path.startsWith(`${root}${dir}`));
}

/** Whether `uri` is the document picker's own copy, and so the app's to delete. */
export function isPickerCopy(uri: string): boolean {
  const cacheDir = FileSystem.cacheDirectory;
  return !!cacheDir && uri.startsWith(`${cacheDir}${PICKER_DIR}`);
}

/**
 * Delete every athlete file in the cache: the share sheet's copies, the files
 * another app shared into the app, the route pictures, the picker's import
 * copies, the restore copies and the backup read-back copies, and the exports
 * and shared-file copies older builds left at the cache root.
 */
export async function deleteCachedAthleteFiles(): Promise<void> {
  const cacheDir = FileSystem.cacheDirectory;
  if (!cacheDir) return;
  const deletions = [
    EXPORTS_DIR,
    ROUTE_LINE_DIR,
    PICKER_DIR,
    RESTORES_DIR,
    READ_BACKS_DIR,
    IMPORT_STAGING_DIR,
    SHARED_INTO_DIR,
  ].map((dir) => FileSystem.deleteAsync(`${cacheDir}${dir}`, { idempotent: true }));
  const info = await FileSystem.getInfoAsync(cacheDir);
  const names = info.exists ? await FileSystem.readDirectoryAsync(cacheDir) : [];
  for (const name of names) {
    if (isLegacyExport(name) || isLegacyShareCopy(name)) {
      deletions.push(FileSystem.deleteAsync(`${cacheDir}${name}`, { idempotent: true }));
    }
  }
  await Promise.all(deletions);
}
