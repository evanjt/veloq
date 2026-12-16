import { settings } from 'veloqrs';
import { Platform } from 'react-native';

import { bookmarkFolderUri } from '@/shared/native/backupFolder';
import { writeSettingNow } from '@/shared/storage/settingsStorage';

/**
 * The folder the last import read, as JSON: an Android tree URI or an iOS bookmark in base64, the
 * name to show and when it was imported. A grant on one phone means nothing on another, so the key
 * sits under the `__` prefix, which keeps it out of the record zip.
 */
const SETTING_KEPT_FOLDER = '__import_folder';

/** The folder kept for the next import. */
export interface KeptImportFolder {
  /** The Android tree URI, or the iOS bookmark. */
  reference: string;
  /** The Android tree URI, or on iOS the picked folder's URL when it was kept. */
  uri: string;
  name: string;
  /** Seconds since the epoch. */
  importedAt: number;
}

/** The name a tree URI or folder URL shows as: its last path segment, after any volume prefix. */
export function folderDisplayName(uri: string): string {
  const last = decodeURIComponent(
    uri
      .replace(/\/+$/, '')
      .split(/%2F|\//)
      .pop() ?? uri
  );
  return last.slice(last.lastIndexOf(':') + 1) || last;
}

/** The folder kept for the next import, or null when none is kept. */
export function keptImportFolder(): KeptImportFolder | null {
  const raw = settings.getSetting(SETTING_KEPT_FOLDER);
  if (!raw) return null;
  try {
    const held = JSON.parse(raw) as Partial<KeptImportFolder>;
    if (typeof held.reference !== 'string' || typeof held.uri !== 'string') return null;
    return {
      reference: held.reference,
      uri: held.uri,
      name: typeof held.name === 'string' ? held.name : folderDisplayName(held.uri),
      importedAt: typeof held.importedAt === 'number' ? held.importedAt : 0,
    };
  } catch {
    return null;
  }
}

/**
 * Keep the folder at `uri`, the last one imported from, in place of any kept before. On iOS the
 * bookmark is made now, while the picker's grant is held: that grant ends with the process.
 */
export function keepImportFolder(uri: string, name: string): void {
  const reference = Platform.OS === 'ios' ? bookmarkFolderUri(uri) : uri;
  writeSettingNow(
    SETTING_KEPT_FOLDER,
    JSON.stringify({ reference, uri, name, importedAt: Math.floor(Date.now() / 1000) })
  );
}

/** Replace the reference of the kept folder, which the system refreshed. */
export function refreshKeptReference(reference: string): void {
  const held = keptImportFolder();
  if (held) writeSettingNow(SETTING_KEPT_FOLDER, JSON.stringify({ ...held, reference }));
}

/** Let go of the kept folder. */
export function forgetImportFolder(): void {
  settings.deleteSetting(SETTING_KEPT_FOLDER);
}
