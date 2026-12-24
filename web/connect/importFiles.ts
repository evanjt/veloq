// What the import pane sends: the files an athlete drops or picks, folders included, read into
// entries with their paths, and bundled as one stored-mode zip so the phone sees one import. A
// single file goes as it is. Stored mode copies the bytes, so the bundle is a list of blob parts
// and nothing is held in memory beyond the headers.

import { READABLE } from '@/shared/native/readable';

/** One file to import and the path it was found under. */
export type DroppedEntry = { path: string; file: File };

/** The names the phone's import reads, from the walk's own table. */
const READABLE_SUFFIXES = READABLE.map((row) => row.suffix);

/**
 * An export's index files, which name the rides beside them. One inside a folder or bundle goes
 * with the rides; one alone is a strength document.
 */
const INDEX_SUFFIXES = ['.csv', '.json'];

/** A track file the phone reads inside an archive, and alone only when it lists the method below. */
const TRACK_SUFFIXES = ['.gpx', '.tcx'];

/**
 * The method a phone lists once its import reads a lone GPX or TCX file: the scan that answers
 * `import.summary` came after it, so every phone that lists the summary reads one.
 */
export const LONE_TRACKS_METHOD = 'import.summary';

/** The method a phone lists once it imports a strength session document. */
export const STRENGTH_METHOD = 'strength.importSession';

/** A strength session document: taken alone, never bundled with activity files. */
const STRENGTH_SUFFIXES = ['.json', '.csv'];

/** The most bytes of a strength document the phone takes; the engine refuses more. */
export const STRENGTH_DOCUMENT_MAX_BYTES = 128 * 1024;

const endsWithOne = (name: string, suffixes: readonly string[]) => {
  const lower = name.toLowerCase();
  return suffixes.some((suffix) => lower.endsWith(suffix));
};

/** Whether the phone's import reads a file of this name: an archive, a FIT, GPX or TCX file. */
export const isReadableName = (name: string) => endsWithOne(name, READABLE_SUFFIXES);

/** The `accept` list of the file picker. */
export const READABLE_ACCEPT = READABLE_SUFFIXES.join(',');

/** Whether a file of this name may be a strength session document. */
export const isStrengthName = (name: string) => endsWithOne(name, STRENGTH_SUFFIXES);

/** Whether a file of this name is a FIT file, a workout file or an activity by where it came in. */
export const isFitName = (name: string) => endsWithOne(name, ['.fit']);

/** The `accept` list of the workouts' picker. */
export const WORKOUT_ACCEPT = [...STRENGTH_SUFFIXES, '.fit'].join(',');

/** The `accept` list of a picker that also takes a strength document. */
export const READABLE_AND_STRENGTH_ACCEPT = [...READABLE_SUFFIXES, ...STRENGTH_SUFFIXES].join(',');

/** Whether `entries` are one GPX or TCX file, which goes to the phone as it is. */
export const isLoneTrack = (entries: readonly DroppedEntry[]) => {
  const [only] = entries;
  return entries.length === 1 && only !== undefined && endsWithOne(only.file.name, TRACK_SUFFIXES);
};

// The slice of the browser's file system entry API the walk uses.
type Entry = {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  file?: (done: (file: File) => void, fail?: (error: unknown) => void) => void;
  createReader?: () => {
    readEntries: (done: (entries: Entry[]) => void, fail?: (error: unknown) => void) => void;
  };
};

type Dropped = {
  files?: ArrayLike<File>;
  items?: ArrayLike<{ kind?: string; webkitGetAsEntry?: () => Entry | null }>;
};

const fileOf = (entry: Entry) =>
  new Promise<File>((resolve, reject) => entry.file?.(resolve, reject));

/** A directory reader hands entries over in batches and ends with an empty one. */
async function childrenOf(entry: Entry): Promise<Entry[]> {
  const reader = entry.createReader?.();
  if (!reader) return [];
  const all: Entry[] = [];
  for (;;) {
    const batch = await new Promise<Entry[]>((resolve, reject) =>
      reader.readEntries(resolve, reject)
    );
    if (batch.length === 0) return all;
    all.push(...batch);
  }
}

async function walk(entry: Entry, parent: string, into: DroppedEntry[]): Promise<void> {
  const path = parent === '' ? entry.name : `${parent}/${entry.name}`;
  if (entry.isFile) {
    into.push({ path, file: await fileOf(entry) });
    return;
  }
  if (!entry.isDirectory) return;
  for (const child of await childrenOf(entry)) await walk(child, path, into);
}

/**
 * Every file of a drop, folders read to the bottom. The entries are taken before anything is
 * awaited, since the browser empties a drop once its handler returns. A browser that lists no
 * entries gives the dropped file list as it is.
 */
export async function readDropped(dropped: Dropped): Promise<DroppedEntry[]> {
  const entries: Entry[] = [];
  for (const item of Array.from(dropped.items ?? [])) {
    const entry = item.kind === 'file' ? item.webkitGetAsEntry?.() : null;
    if (entry) entries.push(entry);
  }
  if (entries.length === 0) {
    return Array.from(dropped.files ?? [], (file) => ({ path: file.name, file }));
  }
  const found: DroppedEntry[] = [];
  for (const entry of entries) await walk(entry, '', found);
  return found;
}

/** The files a picker chose, each under its folder path where a folder was picked. */
export const pickedEntries = (files: ArrayLike<File>): DroppedEntry[] =>
  Array.from(files, (file) => ({ path: file.webkitRelativePath || file.name, file }));

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

const CRC_CHUNK = 1024 * 1024;

async function crc32(file: Blob): Promise<number> {
  let crc = 0xffffffff;
  for (let at = 0; at < file.size; at += CRC_CHUNK) {
    const bytes = new Uint8Array(await file.slice(at, at + CRC_CHUNK).arrayBuffer());
    for (const byte of bytes) crc = (CRC_TABLE[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

const LOCAL_HEADER = 30;
const CENTRAL_HEADER = 46;
const END_RECORD = 22;
const MAX_ENTRIES = 0xffff;
const MAX_ZIP32 = 0xffffffff;
const UTF8_NAME = 0x0800;

/** The name the bundle is sent under. */
const BUNDLE_NAME = 'import.zip';

/** Raised when a collection does not fit a zip's 32-bit sizes or its 65,535 entries. */
export class BundleTooLarge extends Error {}

function header(size: number, write: (view: DataView) => void): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(new ArrayBuffer(size));
  write(new DataView(bytes.buffer));
  return bytes;
}

/** `entries` as one stored-mode zip named [`BUNDLE_NAME`], each entry under its path. */
export async function bundleEntries(entries: readonly DroppedEntry[]): Promise<File> {
  if (entries.length > MAX_ENTRIES) throw new BundleTooLarge('too many entries');
  const encoder = new TextEncoder();
  const parts: BlobPart[] = [];
  const central: Uint8Array<ArrayBuffer>[] = [];
  let offset = 0;
  for (const { path, file } of entries) {
    const name = encoder.encode(path);
    const crc = await crc32(file);
    const local = header(LOCAL_HEADER + name.length, (view) => {
      view.setUint32(0, 0x04034b50, true);
      view.setUint16(4, 20, true);
      view.setUint16(6, UTF8_NAME, true);
      view.setUint32(14, crc, true);
      view.setUint32(18, file.size, true);
      view.setUint32(22, file.size, true);
      view.setUint16(26, name.length, true);
    });
    local.set(name, LOCAL_HEADER);
    const entry = header(CENTRAL_HEADER + name.length, (view) => {
      view.setUint32(0, 0x02014b50, true);
      view.setUint16(4, 20, true);
      view.setUint16(6, 20, true);
      view.setUint16(8, UTF8_NAME, true);
      view.setUint32(16, crc, true);
      view.setUint32(20, file.size, true);
      view.setUint32(24, file.size, true);
      view.setUint16(28, name.length, true);
      view.setUint32(42, offset, true);
    });
    entry.set(name, CENTRAL_HEADER);
    central.push(entry);
    parts.push(local, file);
    offset += local.length + file.size;
    if (offset > MAX_ZIP32) throw new BundleTooLarge('over 4 GiB');
  }
  const directorySize = central.reduce((sum, entry) => sum + entry.length, 0);
  const end = header(END_RECORD, (view) => {
    view.setUint32(0, 0x06054b50, true);
    view.setUint16(8, entries.length, true);
    view.setUint16(10, entries.length, true);
    view.setUint32(12, directorySize, true);
    view.setUint32(16, offset, true);
  });
  return new File([...parts, ...central, end], BUNDLE_NAME, { type: 'application/zip' });
}

/**
 * The bytes [`bundleEntries`] lays `entries` out in, known before any file is read: each entry's
 * local header, name and bytes, its central directory record and name, and the end record.
 */
export function bundleSize(entries: readonly DroppedEntry[]): number {
  const encoder = new TextEncoder();
  return entries.reduce(
    (sum, { path, file }) =>
      sum + LOCAL_HEADER + CENTRAL_HEADER + 2 * encoder.encode(path).length + file.size,
    END_RECORD
  );
}

/** The bytes the phone is sent for `entries`: a single file as it is, several as one bundle. */
export function sendSize(entries: readonly DroppedEntry[]): number {
  const [only] = entries;
  return entries.length === 1 && only ? only.file.size : bundleSize(entries);
}

/** Whether an entry is an index file found inside a folder, which goes with the rides beside it. */
export const isFolderIndex = (entry: DroppedEntry) =>
  entry.path.includes('/') && endsWithOne(entry.file.name, INDEX_SUFFIXES);

/**
 * What one drop or pick sends: its single readable file as it is, or the readable files bundled
 * with the index files of their folders. Null when nothing in it is readable.
 */
export async function importableFrom(entries: readonly DroppedEntry[]): Promise<File | null> {
  const readable = entries.filter((entry) => isReadableName(entry.file.name));
  if (readable.length === 0) return null;
  const sending = entries.filter(
    (entry) => isReadableName(entry.file.name) || isFolderIndex(entry)
  );
  const [only] = sending;
  return sending.length === 1 && only ? only.file : bundleEntries(sending);
}
