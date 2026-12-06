/**
 * A file opened into the app from outside it: tapped in mail, Files or a file
 * manager, or shared from another app. A backup is restored; an activity file
 * (FIT, GPX or TCX), told by its first bytes, goes through the collection import.
 *
 * The system hands it over as a link. A file opened on iOS arrives as a
 * `file:` URL to the copy iOS made in the app's `Inbox`, one opened on Android
 * as a `content:` or `file:` URI, and a share on Android as the scheme's
 * `expo-sharing` link, which names nothing and leaves the file with
 * expo-sharing. Each is read through the import picker's own path.
 *
 * A launch hands the link over before the engine is open, so a signed-in
 * athlete's file waits here until the launch opens the engine and asks for it.
 * Signed out, the import path holds it for the first sign-in, as it does a
 * picked file.
 */

import type { TFunction } from 'i18next';
import * as FileSystem from 'expo-file-system/legacy';

import { getStoredCredentials } from '@/shared/app/AuthStore';
import { debug } from '@/shared/debug/debug';
import { FfiImportPhase } from 'veloqrs';
import { readImportProgress, startCollectionImport } from '@/shared/native/collectionImport';
import { IMPORT_STAGING_DIR, restoreCopyUri } from '@/shared/storage/cacheFiles';
import { inform } from '@/shared/ui/dialog';
import { markPlatformRecordAnswered } from './autobackup/autoBackup';
import { importWaitsForSignIn } from './backup';
import { importBackupFile } from './importBackupFile';
import { ACTIVITY_HEAD_BYTES, activityExtensionOfBytes } from './activityFileKind';
import { backupExtension, extensionOfBytes } from './backupFileKind';
import { takeSharedFile } from './shareFile';

const log = debug.create('OpenedBackup');

/** Where a file came in: opened at a URI, or shared and still held by expo-sharing. */
type Opened = { kind: 'file'; uri: string } | { kind: 'share' };

/** Whether a link the system handed the app is a file opened or shared into it. */
export function openedFrom(url: string): Opened | null {
  if (/^(file|content):\/\//i.test(url)) return { kind: 'file', uri: url };
  if (/^[a-z][\w+.-]*:\/\/expo-sharing\/?$/i.test(url)) return { kind: 'share' };
  return null;
}

/** The file name a URI ends in, or an empty string when it names none. */
export function fileNameOf(uri: string): string {
  const path = uri.split(/[?#]/)[0] ?? '';
  let last = path.slice(path.lastIndexOf('/') + 1);
  try {
    last = decodeURIComponent(last);
  } catch {
    // A malformed escape is kept as it came.
  }
  // A document provider's id carries the path after a colon, encoded into one segment.
  return last.slice(Math.max(last.lastIndexOf('/'), last.lastIndexOf(':')) + 1);
}

/** The name the import path reads a backup by: its own when it says the kind, else its first bytes'. */
function nameToImport(head: string, name: string): string {
  if (backupExtension(name)) return name;
  const extension = extensionOfBytes(head);
  return extension ? `${name || 'backup'}${extension}` : name;
}

/** How often a running collection import is read again, in milliseconds. */
const FOLLOW_MS = 1000;

/**
 * Import an opened activity file through the collection import, alone in a staging directory the
 * way a pick is, and wait for the job to settle so the next opened file starts after it.
 */
async function importActivityFile(
  copyUri: string,
  name: string,
  extension: string,
  t: TFunction
): Promise<void> {
  const cacheDir = FileSystem.cacheDirectory;
  if (!cacheDir) throw new Error('Device storage not available');
  const dir = `${cacheDir}${IMPORT_STAGING_DIR}opened-${Date.now().toString(36)}`;
  try {
    await FileSystem.makeDirectoryAsync(dir, { intermediates: true });
    const staged = name.toLowerCase().endsWith(extension)
      ? name
      : `${name || 'activity'}${extension}`;
    await FileSystem.copyAsync({ from: copyUri, to: `${dir}/${staged}` });
    if (!startCollectionImport(dir)) {
      inform({ title: t('backup.notRestoredTitle'), message: t('backup.importError') });
      return;
    }
    while (readImportProgress().phase === FfiImportPhase.Running) {
      await new Promise((resolve) => setTimeout(resolve, FOLLOW_MS));
    }
  } finally {
    await FileSystem.deleteAsync(dir, { idempotent: true }).catch(() => {});
  }
}

/** iOS copies an opened file into the documents `Inbox`, where only the app deletes it. */
function isInboxCopy(uri: string): boolean {
  const docs = FileSystem.documentDirectory;
  return docs !== null && uri.startsWith(`${docs}Inbox/`);
}

async function importOpened(opened: Opened, t: TFunction): Promise<void> {
  const source = opened.kind === 'file' ? { uri: opened.uri, name: null } : await takeSharedFile();
  if (!source) return;
  const name = source.name || fileNameOf(source.uri);
  const copyUri = await restoreCopyUri(`opened-${Date.now()}`);
  try {
    await FileSystem.copyAsync({ from: source.uri, to: copyUri });
    const head = await FileSystem.readAsStringAsync(copyUri, {
      encoding: FileSystem.EncodingType.Base64,
      position: 0,
      length: ACTIVITY_HEAD_BYTES,
    });
    const activity = activityExtensionOfBytes(head);
    if (activity) {
      await importActivityFile(copyUri, name, activity, t);
      return;
    }
    const result = await importBackupFile(copyUri, nameToImport(head, name), t);
    // The athlete chose this backup, which answers the one restore a first
    // signed-in launch offers.
    if (result?.success) markPlatformRecordAnswered();
  } finally {
    await FileSystem.deleteAsync(copyUri, { idempotent: true }).catch(() => {});
    if (isInboxCopy(source.uri)) {
      await FileSystem.deleteAsync(source.uri, { idempotent: true }).catch(() => {});
    }
  }
}

let pending: Opened | null = null;
let applying: Promise<boolean> | null = null;

/**
 * Take a link the system handed the app. Answers whether it was a file opened
 * or shared into the app, which is then the latest one waiting to restore.
 */
export function receiveOpenedFile(url: string): boolean {
  const opened = openedFrom(url);
  if (opened) pending = opened;
  return opened !== null;
}

/** Signed in, the engine opens later in the launch, which asks again. */
const waitsForEngine = () => importWaitsForSignIn() && Boolean(getStoredCredentials().athleteId);

async function applyPending(t: TFunction): Promise<boolean> {
  let took = false;
  // A file opened while another restores is taken after it.
  while (pending && !waitsForEngine()) {
    const opened = pending;
    pending = null;
    took = true;
    try {
      await importOpened(opened, t);
    } catch (error) {
      log.warn('Opened file not read:', error instanceof Error ? error.message : error);
      inform({ title: t('backup.notRestoredTitle'), message: t('backup.importError') });
    }
  }
  return took;
}

/**
 * Restore the file waiting from `receiveOpenedFile`, once the engine is open
 * or nobody is signed in. Resolves true when one was taken, whatever became of
 * it, and false when none waits or it waits for the engine.
 */
export function applyOpenedFile(t: TFunction): Promise<boolean> {
  applying ??= applyPending(t).finally(() => {
    applying = null;
  });
  return applying;
}
