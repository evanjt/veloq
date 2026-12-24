/**
 * A file opened into the app from outside it: tapped in mail, Files or a file
 * manager, or shared from another app. A backup is restored; anything the
 * engine's import reads, an activity file or an archive or compressed file of
 * them, told by the engine from its first bytes, is scanned before anything is
 * stored: one new file is stored at once, and any
 * other result waits at the import screen's preview for the athlete to confirm.
 *
 * The system hands it over as a link. A file opened on iOS arrives as a
 * `file:` URL to the copy iOS made in the app's `Inbox`, one opened on Android
 * as a `content:` or `file:` URI, and a share as the scheme's `expo-sharing`
 * link, which names nothing and leaves the file with expo-sharing: on iOS the
 * share extension's copy in the App Group, on Android the copy expo-sharing
 * made in the cache's share folder.
 * Each is read through the import picker's own path, and a copy made for the
 * app is deleted once it is read.
 *
 * A launch hands the link over before the engine is open, so a signed-in
 * athlete's file waits here until the launch opens the engine and asks for it.
 * Signed out, a backup is held by the import path for the first sign-in, as a
 * picked one is, and an activity file waits in a folder of the documents
 * directory until a library opens, whatever the session.
 *
 * While Veloq is locked a backup is copied in at once and its restore question waits for the
 * unlock, so nobody holding the phone is asked to replace the library. An activity file is not a
 * question: it is stored or queued for the preview as it would be unlocked.
 */

import type { TFunction } from 'i18next';
import { ensureExcludedFolder } from '@/shared/storage/athleteDataFolders';
import { router } from 'expo-router';
import * as FileSystem from 'expo-file-system/legacy';

import { getStoredCredentials } from '@/shared/app/AuthStore';
import { whenUnlocked } from '@/shared/app/appLock';
import { appGroupPath } from '@/shared/native/appGroup';
import { debug } from '@/shared/debug/debug';
import { FfiImportHalt_Tags, FfiImportPhase } from 'veloqrs';
import {
  readImportProgress,
  scanCollection,
  stagedImportName,
} from '@/shared/native/collectionImport';
import { restoreCopyUri, SHARED_INTO_DIR } from '@/shared/storage/cacheFiles';
import { inform } from '@/shared/ui/dialog';
import { markPlatformRecordAnswered } from '../autobackup/autoBackup';
import { importWaitsForSignIn } from './backup';
import { importBackupFile } from './importBackupFile';
import { backupExtension, extensionOfBytes, HEAD_BYTES } from './backupFileKind';
import {
  clearWaitingShares,
  safeFileName,
  takeSharedFiles,
  waitingSharedFileUris,
} from '@/shared/native/shareFile';

const log = debug.create('OpenedBackup');

/** Where a file came in: opened at a URI, or shared and still held by expo-sharing. */
type Opened = { kind: 'file'; uri: string } | { kind: 'share' };

/** Whether a link the system handed the app is a file opened or shared into it. */
export function openedFrom(url: string): Opened | null {
  if (/^(file|content):\/\//i.test(url)) return { kind: 'file', uri: url };
  if (/^[a-z][\w+.-]*:\/\/expo-sharing\/?$/i.test(url)) return { kind: 'share' };
  return null;
}

/**
 * Whether a link the system handed the app is a file that fills a library from files. The one
 * owner of that answer: a backup waits for the sign-in that restores it, a share with nothing
 * waiting starts nothing, and a device that keeps an intervals.icu library waits for that
 * athlete's sign-in whatever was shared.
 *
 * A share is read by the names of the files waiting: true when one is an activity file, or an
 * archive that is no named backup. A name that says nothing counts as an activity file, since the
 * engine's scan tells the kinds apart from the first bytes later. An empty or unreadable list
 * answers false.
 */
export function startsFilesLibrary(
  url: string,
  waiting: readonly string[] | null,
  intervalsLibraryKept: boolean
): boolean {
  if (intervalsLibraryKept) return false;
  const opened = openedFrom(url);
  if (!opened) return false;
  if (opened.kind === 'share') {
    return (waiting ?? []).some((uri) => isNotBackupName(fileNameOf(uri)));
  }
  return isNotBackupName(fileNameOf(opened.uri));
}

/** A zip is as likely an export as a record, and the scan tells them apart. */
function isNotBackupName(name: string): boolean {
  const kind = backupExtension(name);
  return kind === null || kind === '.zip';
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
  return safeFileName(last.slice(Math.max(last.lastIndexOf('/'), last.lastIndexOf(':')) + 1));
}

/** The name the import path reads a backup by: its own when it says the kind, else its first bytes'. */
function nameToImport(head: string, name: string): string {
  if (backupExtension(name)) return name;
  const extension = extensionOfBytes(head);
  return extension ? `${name || 'backup'}${extension}` : name;
}

/** How often a running collection import is read again, in milliseconds. */
const FOLLOW_MS = 1000;

/** Where an opened activity file waits for the engine, in the documents directory so no cache purge reaches it. */
const ACTIVITY_QUEUE_DIR = 'opened-activities/';

/** Where a scanned file stays until its run is confirmed or cancelled: the run reads it again to store it. */
const ACTIVITY_PREVIEW_DIR = 'opened-previews/';

function documentsRoot(dir: string): string {
  const docs = FileSystem.documentDirectory;
  if (!docs) throw new Error('Device storage not available');
  return `${docs}${dir}`;
}

const activityQueueRoot = () => documentsRoot(ACTIVITY_QUEUE_DIR);
const activityPreviewRoot = () => documentsRoot(ACTIVITY_PREVIEW_DIR);

/** The folder each run left for the preview holds, by run id, for as long as this process runs. */
const previewFolders = new Map<number, string>();

/** Delete the folder a run left for the preview, once the engine no longer needs it. */
export async function deleteOpenedPreview(runId: number): Promise<void> {
  const folder = previewFolders.get(runId);
  if (folder === undefined) return;
  previewFolders.delete(runId);
  await FileSystem.deleteAsync(folder, { idempotent: true }).catch(() => {});
}

/**
 * Delete the preview folders no run holds: a scanned run lives in the engine's memory only, so
 * after a launch none is left to confirm. A running import may still read its folder, so
 * those stay.
 */
export async function sweepOpenedPreviews(): Promise<void> {
  if (readImportProgress().phase === FfiImportPhase.Running) return;
  const root = activityPreviewRoot();
  const entries = await FileSystem.readDirectoryAsync(root).catch(() => [] as string[]);
  await Promise.all(
    entries
      .filter((entry) => !new Set(previewFolders.values()).has(`${root}${entry}`))
      .map((entry) =>
        FileSystem.deleteAsync(`${root}${entry}`, { idempotent: true }).catch(() => {})
      )
  );
}

let swept = false;

/**
 * Delete every opened or shared file the app holds, waiting or scanned, and forget the links
 * to them: the library wipe's share of them. The share extension's folders sit in the App Group
 * with the library, which the wipe deletes beside the database.
 */
export async function deleteOpenedActivityFiles(): Promise<void> {
  pending = null;
  clearWaitingShares();
  const docs = FileSystem.documentDirectory;
  await Promise.all(
    [activityQueueRoot(), activityPreviewRoot(), ...(docs ? [`${docs}${INBOX_DIR}`] : [])].map(
      (root) => FileSystem.deleteAsync(root, { idempotent: true })
    )
  );
}

/** A URI with its escapes read, or as it came when one is malformed. */
function decodeUriLoosely(uri: string): string {
  try {
    return decodeURI(uri);
  } catch {
    return uri;
  }
}

/** Where iOS puts a file opened into the app. */
const INBOX_DIR = 'Inbox/';

/**
 * Delete the copies no link or payload owns. A second share replaces the payload the extension
 * stored and a link waiting only in memory ends with the process, so a copy can outlive what
 * names it. A folder a waiting payload names, and the Inbox file the waiting link names, stay.
 * Where the waiting payloads cannot be read, the group's folders stay.
 */
export async function sweepSharedCopies(): Promise<void> {
  const owned = new Set<string>();
  const waiting = waitingSharedFileUris();
  const group = appGroupPath();
  if (group && waiting) {
    const root = `file://${encodeURI(group)}${SHARED_INTO_FOLDER}/`;
    const folders = await FileSystem.readDirectoryAsync(root).catch(() => [] as string[]);
    await Promise.all(
      folders
        .filter((folder) => !waiting.some((uri) => uri.startsWith(`${root}${folder}/`)))
        .map((folder) =>
          FileSystem.deleteAsync(`${root}${folder}/`, { idempotent: true }).catch(() => {})
        )
    );
  }
  const docs = FileSystem.documentDirectory;
  if (!docs) return;
  if (pending?.kind === 'file') owned.add(decodeUriLoosely(pending.uri));
  const inbox = `${docs}${INBOX_DIR}`;
  const files = await FileSystem.readDirectoryAsync(inbox).catch(() => [] as string[]);
  await Promise.all(
    files
      .filter((file) => !owned.has(decodeUriLoosely(`${inbox}${file}`)))
      .map((file) =>
        FileSystem.deleteAsync(`${inbox}${file}`, { idempotent: true }).catch(() => {})
      )
  );
}

let queueCounter = 0;

/** How an entry's folder name says the file came in, so a relaunch scans it under the same origin. */
type Origin = 'opened' | 'share';
const originOf = (entry: string): Origin => (entry.startsWith('share-') ? 'share' : 'opened');

/** Keep an opened activity file, alone in its own folder, under the name the engine gave it. */
async function queueActivityFile(copyUri: string, staged: string, origin: Origin): Promise<void> {
  await ensureExcludedFolder('opened-activities/');
  const dir = `${activityQueueRoot()}${origin}-${Date.now().toString(36)}-${queueCounter++}`;
  await FileSystem.makeDirectoryAsync(dir, { intermediates: true });
  await FileSystem.copyAsync({ from: copyUri, to: `${dir}/${staged}` });
}

/** Wait for a running collection import to settle. */
async function settleImport(): Promise<void> {
  while (readImportProgress().phase === FfiImportPhase.Running) {
    await new Promise((resolve) => setTimeout(resolve, FOLLOW_MS));
  }
}

/**
 * Scan the queued activity files one at a time, each behind any import already running. A new
 * file the engine stores at once is deleted; a run left for the preview keeps its folder and
 * opens the import screen on it. A file the engine will not scan now goes back to the queue for
 * the next ask, and stops the drain.
 */
async function drainActivityQueue(t: TFunction): Promise<boolean> {
  const root = activityQueueRoot();
  const entries = (await FileSystem.readDirectoryAsync(root).catch(() => [] as string[])).sort();
  let took = false;
  for (const entry of entries) {
    await settleImport();
    const waiting = `${root}${entry}`;
    const scanned = `${activityPreviewRoot()}${entry}`;
    // The run reads its files again at confirm, so they sit at one path from the scan on.
    await ensureExcludedFolder('opened-previews/');
    await FileSystem.moveAsync({ from: waiting, to: scanned });
    let result;
    try {
      result = await scanCollection(scanned, originOf(entry));
    } catch (error) {
      log.warn('Queued activity file kept: the scan failed:', error);
      await FileSystem.moveAsync({ from: scanned, to: waiting });
      break;
    }
    if (result.halt?.tag === FfiImportHalt_Tags.Unstorable) {
      log.warn('Queued activity file kept: the engine would not scan it');
      await FileSystem.moveAsync({ from: scanned, to: waiting });
      break;
    }
    took = true;
    if (result.runId !== undefined && !result.imported) {
      previewFolders.set(result.runId, scanned);
      router.push({ pathname: '/import-collection', params: { runId: String(result.runId) } });
      continue;
    }
    await FileSystem.deleteAsync(scanned, { idempotent: true }).catch(() => {});
    if (result.halt?.tag === FfiImportHalt_Tags.Unreadable) {
      inform({ title: t('backup.notRestoredTitle'), message: t('backup.importError') });
    }
  }
  return took;
}

/**
 * The folder of the App Group the iOS share extension copies each shared file
 * into, one folder per file, so no shared name meets a file the app keeps at
 * the group's root.
 */
const SHARED_INTO_FOLDER = 'shared-into';

/**
 * A file URI as the path it names, so `file:/x`, which the Android share copy
 * comes back as, and `file:///x`, which the directories are, compare alike.
 */
const pathOf = (uri: string): string => uri.replace(/^file:\/+/, '/');

/**
 * What to delete once a handed-over file is read: iOS's `Inbox` copy of an
 * opened file, the share extension's folder holding its copy, or the folder
 * the Android share made for its copy. Null for a file the app was only lent,
 * a content URI or a file of the athlete's.
 */
function handedOverCopy(uri: string): string | null {
  const docs = FileSystem.documentDirectory;
  if (docs !== null && uri.startsWith(`${docs}Inbox/`)) return uri;
  const group = appGroupPath();
  if (group) {
    const shared = `file://${encodeURI(group)}${SHARED_INTO_FOLDER}/`;
    const folder = /^([^/]+)\/[^/]+$/.exec(uri.startsWith(shared) ? uri.slice(shared.length) : '');
    if (folder) return `${shared}${folder[1]}/`;
  }
  const cache = FileSystem.cacheDirectory;
  if (!cache) return null;
  const sharedCache = `${pathOf(cache)}${SHARED_INTO_DIR}`;
  const path = pathOf(uri);
  if (!path.startsWith(sharedCache)) return null;
  // A folder name of one word, so a `..` or a nested name never reaches the cache root.
  const folder = /^([0-9A-Za-z-]+)\/[^/]+$/.exec(path.slice(sharedCache.length));
  return folder ? `${cache}${SHARED_INTO_DIR}${folder[1]}/` : null;
}

type Source = { uri: string; name: string | null };

async function importOpened(opened: Opened, t: TFunction): Promise<void> {
  let sources: Source[] = [];
  if (opened.kind === 'file') {
    sources = [{ uri: opened.uri, name: null }];
  } else {
    const taken = await takeSharedFiles();
    sources = taken.files;
    // Files the share could not copy are named, so a part-copied batch does not read as whole.
    if (taken.failed > 0) {
      inform({
        title: t('backup.sharedFilesLostTitle'),
        message: t('backup.sharedFilesLost', { count: taken.failed }),
      });
    }
  }
  for (const source of sources) {
    try {
      await importSource(source, opened.kind === 'share' ? 'share' : 'opened', t);
    } catch (error) {
      // One unreadable file of several does not stop the rest.
      log.warn('Opened file not read:', error instanceof Error ? error.message : error);
      inform({ title: t('backup.notRestoredTitle'), message: t('backup.importError') });
    }
  }
}

async function importSource(source: Source, origin: Origin, t: TFunction): Promise<void> {
  const name = safeFileName(source.name) || fileNameOf(source.uri);
  const copyUri = await restoreCopyUri(`opened-${Date.now()}`);
  try {
    await FileSystem.copyAsync({ from: source.uri, to: copyUri });
    const staged = stagedImportName(copyUri, name);
    if (staged) {
      await queueActivityFile(copyUri, staged, origin);
      return;
    }
    const head = await FileSystem.readAsStringAsync(copyUri, {
      encoding: FileSystem.EncodingType.Base64,
      position: 0,
      length: HEAD_BYTES,
    });
    await whenUnlocked();
    const result = await importBackupFile(copyUri, nameToImport(head, name), t);
    // The athlete chose this backup, which answers the one restore a first
    // signed-in launch offers.
    if (result?.success) markPlatformRecordAnswered();
  } finally {
    await FileSystem.deleteAsync(copyUri, { idempotent: true }).catch(() => {});
    const handedOver = handedOverCopy(source.uri);
    if (handedOver) {
      await FileSystem.deleteAsync(handedOver, { idempotent: true }).catch(() => {});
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

/** Signed in, the engine opens later in the launch, which asks again. A backup picked with no session is held by the import path. */
const waitsForEngine = () => importWaitsForSignIn() && Boolean(getStoredCredentials().athleteId);

async function applyPending(t: TFunction): Promise<boolean> {
  let took = false;
  if (!swept && !waitsForEngine()) {
    swept = true;
    await sweepOpenedPreviews();
    await sweepSharedCopies();
  }
  do {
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
    // Activity files wait in the queue for whatever session opens the engine.
    if (!importWaitsForSignIn() && (await drainActivityQueue(t))) took = true;
  } while (pending && !waitsForEngine());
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
