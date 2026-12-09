/**
 * The activity files the engine reads, told by the first bytes of a file.
 *
 * A FIT file carries the ASCII tag `.FIT` at byte 8 of its header. A GPX or TCX file is XML whose
 * root element is `gpx` or `TrainingCenterDatabase`. A gzipped file starts with the gzip magic, and
 * the engine's import reads it by the name its inner file carries. A zip is an activity archive
 * when its entries, in the head, name rides and name no Veloq manifest. A name may say nothing, so
 * a file opened from outside the app is told apart from a backup by this head and not by its
 * extension.
 */

type ActivityExtension = '.fit' | '.gpx' | '.tcx' | '.gz' | '.zip';

/** The leading bytes a head read takes: room for an XML declaration and a few comments. */
export const ACTIVITY_HEAD_BYTES = 512;

const FIT_TAG_OFFSET = 8;
const GZIP_MAGIC = '\x1f\x8b';
const ZIP_MAGIC = 'PK\x03\x04';

/** The fixed part of a zip local file header, and where its sizes and name length sit in it. */
const ZIP_HEADER_BYTES = 30;
const ZIP_FLAGS_OFFSET = 6;
const ZIP_COMPRESSED_SIZE_OFFSET = 18;
const ZIP_NAME_LENGTH_OFFSET = 26;
const ZIP_EXTRA_LENGTH_OFFSET = 28;
/** Set when the sizes follow the data rather than sit in the header, so the header cannot be skipped. */
const ZIP_DATA_DESCRIPTOR = 0x08;

/** The entries a Veloq backup or sealed carrier names at its root, whose presence makes a zip a backup. */
const BACKUP_ENTRIES = new Set(['record.json', 'library.json', 'pack.json']);

const ROOTS: Record<string, ActivityExtension> = {
  gpx: '.gpx',
  trainingcenterdatabase: '.tcx',
};

/** The first element's name, past the declaration, comments, doctype and any namespace prefix. */
function xmlRoot(text: string): string | null {
  const body = text
    .replace(/^(?:ï»¿|﻿)/, '')
    .replace(/<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!DOCTYPE[^>]*>/gi, '')
    .trimStart();
  const match = /^<(?:[\w.-]+:)?([\w.-]+)/.exec(body);
  return match?.[1]?.toLowerCase() ?? null;
}

/** A little-endian integer of `width` bytes at `offset` in a binary string. */
function uint(bytes: string, offset: number, width: number): number {
  let value = 0;
  for (let i = width - 1; i >= 0; i--) value = value * 256 + bytes.charCodeAt(offset + i);
  return value;
}

/**
 * The names of the zip entries whose local headers lie whole within the head, in order. The walk
 * stops at the first header it cannot skip past: a header that is cut off, or one whose sizes are
 * written after its data.
 */
function headEntryNames(bytes: string): string[] {
  const names: string[] = [];
  let offset = 0;
  while (offset + ZIP_HEADER_BYTES <= bytes.length && bytes.startsWith(ZIP_MAGIC, offset)) {
    const nameLength = uint(bytes, offset + ZIP_NAME_LENGTH_OFFSET, 2);
    const extraLength = uint(bytes, offset + ZIP_EXTRA_LENGTH_OFFSET, 2);
    const nameStart = offset + ZIP_HEADER_BYTES;
    if (nameStart + nameLength > bytes.length) break;
    names.push(bytes.slice(nameStart, nameStart + nameLength));
    if (uint(bytes, offset + ZIP_FLAGS_OFFSET, 2) & ZIP_DATA_DESCRIPTOR) break;
    const compressedSize = uint(bytes, offset + ZIP_COMPRESSED_SIZE_OFFSET, 4);
    offset = nameStart + nameLength + extraLength + compressedSize;
  }
  return names;
}

/** Whether an entry is a ride file the engine's import reads: FIT, GPX, TCX or a gzipped file. */
function isRideEntry(name: string): boolean {
  if (name.endsWith('/')) return false;
  const base = name.slice(name.lastIndexOf('/') + 1);
  // The metadata a platform's archiver leaves beside the files, which is not part of the collection.
  if (name.startsWith('__MACOSX/') || base.startsWith('._') || base === '.DS_Store') return false;
  return /\.(fit|gpx|tcx|gz)$/i.test(base);
}

/**
 * Whether a zip's head names rides and no Veloq manifest. A manifest anywhere in the head makes it
 * a backup, which the restore path reads; the writers put their manifest first, so a backup is
 * never taken for a ride archive.
 */
function zipHoldsRides(bytes: string): boolean {
  let rides = false;
  for (const name of headEntryNames(bytes)) {
    if (BACKUP_ENTRIES.has(name) || name.endsWith('.sealed')) return false;
    rides ||= isRideEntry(name);
  }
  return rides;
}

/** The activity format a head of base64 bytes starts as, or null for any other file. */
export function activityExtensionOfBytes(head: string): ActivityExtension | null {
  let bytes: string;
  try {
    bytes = atob(head.length % 4 === 0 ? head : head.slice(0, head.length - (head.length % 4)));
  } catch {
    return null;
  }
  if (bytes.slice(FIT_TAG_OFFSET, FIT_TAG_OFFSET + 4) === '.FIT') return '.fit';
  if (bytes.startsWith(GZIP_MAGIC)) return '.gz';
  if (bytes.startsWith(ZIP_MAGIC)) return zipHoldsRides(bytes) ? '.zip' : null;
  const root = xmlRoot(bytes);
  return root ? (ROOTS[root] ?? null) : null;
}
