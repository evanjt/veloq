/**
 * The record zip every backup run writes on the device.
 *
 * Auto-backup writes it into the documents directory and sends that file to
 * each destination. A sealed run replaces the plain file with the sealed one.
 * A plain file an earlier release left stays on the phone until then, and the
 * launch keeps it out of the device backup, so no iCloud or computer backup
 * carries it. Android's own backup is off for the app and carries nothing.
 */

import * as FileSystem from 'expo-file-system/legacy';

export const PLATFORM_RECORD_FILE = 'veloq-decisions.zip';

/** The name a sealed run leaves in its place: the engine swaps `.zip` for `.sealed`. */
const PLATFORM_SEALED_RECORD_FILE = PLATFORM_RECORD_FILE.replace(/\.zip$/, '.sealed');

/** Its URI, or null where the platform gives no documents directory. */
export function platformRecordUri(sealed = false): string | null {
  const docDir = FileSystem.documentDirectory;
  if (!docDir) return null;
  return `${docDir}${sealed ? PLATFORM_SEALED_RECORD_FILE : PLATFORM_RECORD_FILE}`;
}

/**
 * What the engine names the temporary file a record zip is written into, and
 * the directory an older library is converted in, each beside its destination
 * (`RECORD_TEMP_PREFIX` in `record_backup.rs`). A kill before the rename leaves
 * one behind holding the athlete's record, or a whole older library.
 */
export const RECORD_TEMP_PREFIX = 'veloq-record-';

/**
 * Delete every record temporary a kill left in the documents directory.
 *
 * Every other destination the engine writes a record to is a directory the
 * wipe deletes whole (`exports/` and `restores/` in the cache), so the
 * documents directory, where the platform record sits, is the one left to
 * sweep. A directory that cannot be listed holds none.
 */
export async function deleteRecordTemporaries(): Promise<void> {
  const docDir = FileSystem.documentDirectory;
  if (!docDir) return;
  let names: string[];
  try {
    names = await FileSystem.readDirectoryAsync(docDir);
  } catch {
    return;
  }
  await Promise.all(
    names
      .filter((name) => name.startsWith(RECORD_TEMP_PREFIX))
      .map((name) => FileSystem.deleteAsync(`${docDir}${name}`, { idempotent: true }))
  );
}
