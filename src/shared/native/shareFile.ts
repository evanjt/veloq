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
  findNodeHandle,
  Platform,
  Share,
  type ShareContent,
  type ShareOptions,
  type ViewInstance,
} from 'react-native';

import { i18n } from '@/i18n';
import { saveToDevice } from '@/shared/native/backupFolder';
import { exportFileUri } from '@/shared/storage/cacheFiles';
import { chooseAction } from '@/shared/ui/dialog';
import { SharingUnavailableError } from '@/shared/ui/shareFailure';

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

/** `name` with the characters a file system or share target refuses replaced. */
function readableFileName(name: string): string {
  return name.replace(/[\u0000-\u001f/\\:*?"<>|]/g, '_').trim() || 'veloq';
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

/** Write the export under its name in the export folder, then send it. */
async function writeAndShare(
  name: string,
  kind: ShareKind,
  anchor: ShareAnchor | undefined,
  write: (fileUri: string) => Promise<void>
): Promise<void> {
  const fileUri = await exportFileUri(fileNameFor(name, kind));
  await write(fileUri);
  await shareExistingFile(fileUri, kind, { anchor });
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

/**
 * Share a copy of a file whose name on disk is not readable, under `name`, and
 * delete the copy once the share has settled either way.
 */
export async function shareCopyAs(
  fileUri: string,
  kind: ShareKind,
  name: string,
  anchor?: ShareAnchor
): Promise<void> {
  const copyUri = await exportFileUri(fileNameFor(readableFileName(name), kind));
  await FileSystem.copyAsync({ from: fileUri, to: copyUri });
  try {
    await shareExistingFile(copyUri, kind, { anchor });
  } finally {
    await FileSystem.deleteAsync(copyUri, { idempotent: true });
  }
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
  const { mimeType } = SHARE_KINDS[kind];
  const name = options.name ?? fileUri.slice(fileUri.lastIndexOf('/') + 1);
  if (Platform.OS === 'android') {
    const destination = await askDestination(name);
    if (destination === null) return;
    if (destination === 'save') {
      await saveToDevice(fileUri, name, mimeType);
      return;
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
 * Every file another app last shared into this one, taken so they are handed
 * over once. Empty when the share carried no file.
 */
export async function takeSharedFiles(): Promise<{ uri: string; name: string | null }[]> {
  const Sharing = getSharing();
  try {
    const payloads = await Sharing.getResolvedSharedPayloadsAsync();
    return payloads.flatMap((payload) =>
      payload.contentUri && payload.contentType === 'file'
        ? [{ uri: payload.contentUri, name: safeFileName(payload.originalName) || null }]
        : []
    );
  } finally {
    Sharing.clearSharedPayloads();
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
