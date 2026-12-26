/**
 * Where a file the app wrote can go: the one owner of every export, backup and
 * recording that leaves the app, and of a file another app shares into it. On Android the athlete chooses between saving
 * it to the device, through the system's create-document screen, and the share
 * chooser, which has no save target of its own. On iOS the share sheet carries
 * Save to Files, so it opens straight away. Messages and links go through
 * `shareText` beside it, so every sheet takes the same anchor on iPad.
 *
 * expo-sharing is lazy-loaded to avoid crashing when the native module
 * isn't linked (e.g. iOS simulator without a full rebuild).
 */

import * as FileSystem from 'expo-file-system/legacy';
import type { RefObject } from 'react';
import {
  AppState,
  findNodeHandle,
  Platform,
  Share,
  type AppStateStatus,
  type ShareContent,
  type ShareOptions,
  type ViewInstance,
} from 'react-native';

import { i18n } from '@/i18n';
import { debug } from '@/shared/debug/debug';
import { saveToDevice } from '@/shared/native/backupFolder';
import { EXPORTS_DIR } from '@/shared/storage/cacheFiles';
import { chooseAction } from '@/shared/ui/dialog';
import { SharingUnavailableError } from '@/shared/ui/shareFailure';

const log = debug.create('ShareFile');

function getSharing(): typeof import('expo-sharing') {
  return require('expo-sharing');
}

/**
 * What a shared file is. iOS reads the type from the file name's extension and
 * Android filters the chooser by the MIME type, so both come from here.
 */
const SHARE_KINDS = {
  gpx: { mimeType: 'application/gpx+xml', extension: 'gpx' },
  zip: { mimeType: 'application/zip', extension: 'zip' },
  geojson: { mimeType: 'application/geo+json', extension: 'geojson' },
  fit: { mimeType: 'application/vnd.ant.fit', extension: 'fit' },
  json: { mimeType: 'application/json', extension: 'json' },
  csv: { mimeType: 'text/csv', extension: 'csv' },
  ics: { mimeType: 'text/calendar', extension: 'ics' },
  text: { mimeType: 'text/plain', extension: 'txt' },
} as const;

export type ShareKind = keyof typeof SHARE_KINDS;

/**
 * The control that opened the share. On iPad the sheet is a popover and points
 * at it. A phone and Android ignore it.
 */
export type ShareAnchor = RefObject<ViewInstance | null>;

interface AnchorRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** How long a share waits on its anchor's measurement before opening without one. */
const ANCHOR_MEASURE_MS = 100;

function measureAnchor(anchor: ShareAnchor | undefined): Promise<AnchorRect | null> {
  const view = anchor?.current;
  if (!view) return Promise.resolve(null);
  return new Promise((resolve) => {
    // A view torn down mid-measure never answers, and the share must still open.
    const timer = setTimeout(() => resolve(null), ANCHOR_MEASURE_MS);
    try {
      view.measureInWindow((x, y, width, height) => {
        clearTimeout(timer);
        resolve({ x, y, width, height });
      });
    } catch {
      clearTimeout(timer);
      resolve(null);
    }
  });
}

/** The file name for `name`, ending in the kind's extension. */
function fileNameFor(name: string, kind: ShareKind): string {
  const extension = `.${SHARE_KINDS[kind].extension}`;
  return name.toLowerCase().endsWith(extension) ? name : `${name}${extension}`;
}

/**
 * `name` with the characters a file system or share target refuses replaced. A share URI reads
 * `#` as the start of a fragment and `%` as an escape, so a name with either would reach the
 * target cut short or not at all.
 */
function readableFileName(name: string): string {
  return name.replace(/[\u0000-\u001f/\\:*?"<>|#%]/g, '_').trim() || 'veloq';
}

interface ShareFileParams {
  content: string;
  /** The file name, with or without the kind's extension. */
  name: string;
  kind: ShareKind;
  anchor?: ShareAnchor | undefined;
}

export async function shareFile({ content, name, kind, anchor }: ShareFileParams): Promise<void> {
  await writeAndShare(name, kind, anchor, (fileUri) =>
    FileSystem.writeAsStringAsync(fileUri, content, {
      encoding: FileSystem.EncodingType.UTF8,
    })
  );
}

interface ShareFileBytesParams {
  /** The file's bytes, written unchanged. */
  bytes: ArrayBuffer;
  /** The file name, with or without the kind's extension. */
  name: string;
  kind: ShareKind;
  anchor?: ShareAnchor | undefined;
}

/**
 * Share a binary file, such as a FIT course, under `name`. The bytes are written
 * as base64, since the file system takes text only.
 */
export async function shareFileBytes({
  bytes,
  name,
  kind,
  anchor,
}: ShareFileBytesParams): Promise<void> {
  await writeAndShare(name, kind, anchor, (fileUri) =>
    FileSystem.writeAsStringAsync(fileUri, bytesToBase64(bytes), {
      encoding: FileSystem.EncodingType.Base64,
    })
  );
}

/**
 * How long an export stays in the exports folder before a sweep may delete it. A share's target
 * can read the file well after the share returns, so the age is measured from the last change,
 * not from the share.
 */
const STALE_EXPORT_MS = 60 * 60 * 1000;

/** The prefix of each folder a shared export is written into, followed by a random name. */
const EXPORT_FOLDER_PREFIX = 'share-';

/** The prefix of each name Veloq gives a file it writes itself: backups, exports, temporaries. */
const VELOQ_NAME_PREFIX = 'veloq-';

/** Write the export under its name in its own folder in the export folder, then send it. */
async function writeAndShare(
  name: string,
  kind: ShareKind,
  anchor: ShareAnchor | undefined,
  write: (fileUri: string) => Promise<void>
): Promise<void> {
  await sweepStaleExports();
  const cacheDir = FileSystem.cacheDirectory;
  if (!cacheDir) throw new Error('Device storage not available');
  const folder = `${cacheDir}${EXPORTS_DIR}${randomFolderName(EXPORT_FOLDER_PREFIX)}/`;
  await FileSystem.makeDirectoryAsync(folder, { intermediates: true });
  const fileUri = `${folder}${fileNameFor(readableFileName(name), kind)}`;
  await write(fileUri);
  await shareExistingFile(fileUri, kind, { anchor });
}

/**
 * Delete what the exports folder holds that was last changed over `STALE_EXPORT_MS` ago. A name
 * Veloq writes at the root is a backup or an export, which the backup sweep deletes by name, so it
 * is left to that sweep. A folder a secret share is still holding is left alone. Runs before each
 * new export, and at each launch.
 */
export async function sweepStaleExports(): Promise<void> {
  const cacheDir = FileSystem.cacheDirectory;
  if (!cacheDir) return;
  const exportsDir = `${cacheDir}${EXPORTS_DIR}`;
  let names: string[];
  try {
    names = await FileSystem.readDirectoryAsync(exportsDir);
  } catch (error) {
    log.warn('Could not list exports:', error);
    return;
  }
  const cutoff = Date.now() / 1000 - STALE_EXPORT_MS / 1000;
  for (const name of names.filter((entry) => !entry.startsWith(VELOQ_NAME_PREFIX))) {
    try {
      const info = await FileSystem.getInfoAsync(`${exportsDir}${name}`);
      if (!info.exists) continue;
      const target = info.isDirectory ? `${exportsDir}${name}/` : `${exportsDir}${name}`;
      if (liveSecretFolders.has(target) || info.modificationTime > cutoff) continue;
      await FileSystem.deleteAsync(target, { idempotent: true });
    } catch (error) {
      log.warn('Could not delete a stale export:', error);
    }
  }
}

/**
 * Base64 of the bytes. The encoding runs a slice at a time, since a call that
 * spreads a whole course into `String.fromCharCode` passes one argument per byte
 * and a long file exceeds the limit on arguments.
 */
function bytesToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const SLICE = 0x8000;
  let binary = '';
  for (let start = 0; start < bytes.length; start += SLICE) {
    binary += String.fromCharCode(...bytes.subarray(start, start + SLICE));
  }
  return btoa(binary);
}

interface ShareExistingFileOptions {
  /** The name the file is offered under, when the one on disk is not readable. */
  name?: string | undefined;
  anchor?: ShareAnchor | undefined;
}

type Destination = 'save' | 'share' | null;

/** Ask where the file goes. A dismissal is a choice of neither. */
function askDestination(name: string): Promise<Destination> {
  return new Promise((resolve) => {
    chooseAction({
      title: name,
      actions: [
        { label: i18n.t('export.share'), onPress: () => resolve('share') },
        { label: i18n.t('export.saveToDevice'), onPress: () => resolve('save') },
      ],
      cancelLabel: i18n.t('common.cancel'),
      onCancel: () => resolve(null),
    });
  });
}

/**
 * Send a file already on disk where the athlete chooses. Settles once it has
 * gone, or when the athlete backed out, and rejects when a save failed. A
 * device with no share sheet throws `SharingUnavailableError` rather than
 * resolving as if the athlete cancelled.
 */
export async function shareExistingFile(
  fileUri: string,
  kind: ShareKind,
  options: ShareExistingFileOptions = {}
): Promise<void> {
  await sendExistingFile(fileUri, kind, options);
}

/**
 * The same as `shareExistingFile`, and says where the file went: `save` when it
 * was copied to the device, `share` when a share sheet took it, and `null` when
 * the athlete backed out of the choice.
 */
async function sendExistingFile(
  fileUri: string,
  kind: ShareKind,
  options: ShareExistingFileOptions
): Promise<Destination> {
  const { mimeType } = SHARE_KINDS[kind];
  const name = options.name ?? fileUri.slice(fileUri.lastIndexOf('/') + 1);
  if (Platform.OS === 'android') {
    const destination = await askDestination(name);
    if (destination === null) return null;
    if (destination === 'save') {
      await saveToDevice(fileUri, name, mimeType);
      return 'save';
    }
  }
  const Sharing = getSharing();
  if (!(await Sharing.isAvailableAsync())) throw new SharingUnavailableError();
  const anchor = await measureAnchor(options.anchor);
  await Sharing.shareAsync(fileUri, {
    mimeType,
    dialogTitle: name,
    ...(anchor && { anchor }),
  });
  return 'share';
}

/**
 * How long a secret file a share handed over is kept before the next time the
 * app is in front may delete it. The share returns before its target has read
 * the file, so deleting at once could cut a target off.
 */
export const SECRET_SHARE_GRACE_MS = 60 * 1000;

/** The prefix of each folder a secret file is written into, followed by a random name. */
const SECRET_FOLDER_PREFIX = 'secret-';

/**
 * Plain names a secret was written under before each one had a folder of its own.
 * The launch sweep removes them, since a phone that holds one still holds the secret.
 */
const LEGACY_SECRET_NAMES = ['veloq-recovery-key.txt'];

/**
 * The secret folders this process has written and not yet deleted, keyed by the
 * folder's uri. A value is the time the folder was handed to a share, or `null`
 * while it is still being written or sent. The launch sweep leaves these alone.
 */
const liveSecretFolders = new Map<string, number | null>();

let foregroundSubscription: { remove(): void } | null = null;

function randomFolderName(prefix: string): string {
  return `${prefix}${Math.random().toString(36).slice(2, 12)}`;
}

async function deleteSecretFolder(folder: string): Promise<void> {
  liveSecretFolders.delete(folder);
  try {
    await FileSystem.deleteAsync(folder, { idempotent: true });
  } catch (error) {
    log.warn('Could not delete a secret export:', error);
  }
}

/** Once the app is in front, delete each secret folder whose grace has passed. */
function onAppStateChange(state: AppStateStatus): void {
  if (state !== 'active') return;
  const now = Date.now();
  for (const [folder, sharedAt] of liveSecretFolders) {
    if (sharedAt === null || now - sharedAt < SECRET_SHARE_GRACE_MS) continue;
    void deleteSecretFolder(folder);
  }
  if (![...liveSecretFolders.values()].some((sharedAt) => sharedAt !== null)) {
    foregroundSubscription?.remove();
    foregroundSubscription = null;
  }
}

function keepUntilForeground(folder: string): void {
  liveSecretFolders.set(folder, Date.now());
  foregroundSubscription ??= AppState.addEventListener('change', onAppStateChange);
}

interface ShareSecretTextParams {
  content: string;
  /** The file name, with or without the `.txt` extension. */
  name: string;
  anchor?: ShareAnchor | undefined;
}

/**
 * Share a secret as a text file, such as the recovery key. The file goes in a
 * folder of its own under a random name, so a grant another app kept for one
 * file never matches the next. Saving to the device, or backing out of the
 * choice, deletes the folder at once. A share keeps it until the app is next in
 * front after `SECRET_SHARE_GRACE_MS`. A failed share deletes it at once.
 */
export async function shareSecretText({
  content,
  name,
  anchor,
}: ShareSecretTextParams): Promise<void> {
  const cacheDir = FileSystem.cacheDirectory;
  if (!cacheDir) throw new Error('Device storage not available');
  const folder = `${cacheDir}${EXPORTS_DIR}${randomFolderName(SECRET_FOLDER_PREFIX)}/`;
  const fileUri = `${folder}${fileNameFor(readableFileName(name), 'text')}`;
  liveSecretFolders.set(folder, null);
  let destination: Destination;
  try {
    await FileSystem.makeDirectoryAsync(folder, { intermediates: true });
    await FileSystem.writeAsStringAsync(fileUri, content, {
      encoding: FileSystem.EncodingType.UTF8,
    });
    destination = await sendExistingFile(fileUri, 'text', { anchor });
  } catch (error) {
    await deleteSecretFolder(folder);
    throw error;
  }
  if (destination === 'share') keepUntilForeground(folder);
  else await deleteSecretFolder(folder);
}

/**
 * The launch sweep for secret files. A folder this process is still holding is
 * left alone. Any other is from a run that ended before it was deleted, and goes,
 * with the plain-name file older builds wrote at the exports root.
 */
export async function sweepSecretExports(): Promise<void> {
  const cacheDir = FileSystem.cacheDirectory;
  if (!cacheDir) return;
  const exportsDir = `${cacheDir}${EXPORTS_DIR}`;
  let names: string[];
  try {
    names = await FileSystem.readDirectoryAsync(exportsDir);
  } catch (error) {
    log.warn('Could not list secret exports:', error);
    return;
  }
  for (const name of names) {
    if (name.startsWith(SECRET_FOLDER_PREFIX)) {
      const folder = `${exportsDir}${name}/`;
      if (!liveSecretFolders.has(folder)) await deleteSecretFolder(folder);
    } else if (LEGACY_SECRET_NAMES.includes(name)) {
      try {
        await FileSystem.deleteAsync(`${exportsDir}${name}`, { idempotent: true });
      } catch (error) {
        log.warn('Could not delete an older secret export:', error);
      }
    }
  }
}

const MAX_NAME_LENGTH = 128;

/**
 * A name another app sent, reduced to one file name that cannot leave the folder it is written
 * into: nothing up to the last slash or backslash, no control characters, no `%`, `#` or `?`
 * (which a file URI reads as an escape or the end of the path), and never `.` or `..`. Empty
 * when nothing usable is left, so the caller falls back to a name of its own.
 */
export function safeFileName(name: string | null | undefined): string {
  const last = (name ?? '').slice(
    Math.max((name ?? '').lastIndexOf('/'), (name ?? '').lastIndexOf('\\')) + 1
  );
  const clean = last
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[%#?]/g, '_')
    .trim()
    .slice(0, MAX_NAME_LENGTH);
  return /^\.+$/.test(clean) ? '' : clean;
}

/**
 * The value of the text payload the iOS share extension stores beside the files it copied when
 * some copies failed, ending in how many. It is no file: readers of the waiting files skip it.
 */
export const SHARE_FAILED_PREFIX = 'veloq-share-failed:';

/** How many files the share extension failed to copy, read from a payload value, or null. */
function failedCountOf(value: string | undefined): number | null {
  if (!value?.startsWith(SHARE_FAILED_PREFIX)) return null;
  const count = Number.parseInt(value.slice(SHARE_FAILED_PREFIX.length), 10);
  return Number.isFinite(count) && count > 0 ? count : 0;
}

/**
 * Every file another app last shared into this one, taken so they are handed
 * over once, with how many the share lost on the way. Empty when the share
 * carried no file.
 */
export async function takeSharedFiles(): Promise<{
  files: { uri: string; name: string | null }[];
  failed: number;
}> {
  const Sharing = getSharing();
  try {
    const payloads = await Sharing.getResolvedSharedPayloadsAsync();
    const failed = payloads.reduce((sum, payload) => sum + (failedCountOf(payload.value) ?? 0), 0);
    const files = payloads.flatMap((payload) =>
      payload.contentUri && payload.contentType === 'file'
        ? [{ uri: payload.contentUri, name: safeFileName(payload.originalName) || null }]
        : []
    );
    return { files, failed };
  } finally {
    Sharing.clearSharedPayloads();
  }
}

/**
 * The files a share left waiting, as the payload the share extension stored and
 * the folder each copy sits in. Null when they cannot be read, so a caller
 * that deletes what no payload names deletes nothing.
 */
export function waitingSharedFileUris(): string[] | null {
  try {
    return getSharing()
      .getSharedPayloads()
      .map((payload) => payload.value)
      .filter((value) => failedCountOf(value) === null);
  } catch (error) {
    log.warn('Could not read the waiting shares:', error);
    return null;
  }
}

/** Forget every share still waiting, whether or not its files were read. */
export function clearWaitingShares(): void {
  try {
    getSharing().clearSharedPayloads();
  } catch (error) {
    log.warn('Could not clear the waiting shares:', error);
  }
}

function anchorTag(anchor: ShareAnchor | undefined): number | null {
  if (!anchor?.current) return null;
  try {
    return findNodeHandle(anchor.current) ?? null;
  } catch {
    return null;
  }
}

interface ShareTextOptions {
  /** The email subject on iOS, which ignores the content's title. */
  subject?: string;
  anchor?: ShareAnchor | undefined;
}

/**
 * Share a message or a link through the system's text sheet. Closing the sheet
 * resolves, so a rejection is a sheet that did not open.
 */
export async function shareText(
  content: ShareContent,
  { subject, anchor }: ShareTextOptions = {}
): Promise<void> {
  const tag = anchorTag(anchor);
  const options: ShareOptions = {
    ...(subject !== undefined && { subject }),
    ...(tag != null && { anchor: tag }),
  };
  await Share.share(content, options);
}
