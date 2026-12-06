/**
 * The activity file formats the engine reads, told by the first bytes of a file.
 *
 * A FIT file carries the ASCII tag `.FIT` at byte 8 of its header. A GPX or TCX file is XML whose
 * root element is `gpx` or `TrainingCenterDatabase`. A name may say nothing, so a file opened from
 * outside the app is told apart from a backup by this head and not by its extension.
 */

export type ActivityExtension = '.fit' | '.gpx' | '.tcx';

/** The leading bytes a head read takes: room for an XML declaration and a few comments. */
export const ACTIVITY_HEAD_BYTES = 512;

const FIT_TAG_OFFSET = 8;

const ROOTS: Record<string, ActivityExtension> = {
  gpx: '.gpx',
  trainingcenterdatabase: '.tcx',
};

/** The first element's name, past the declaration, comments, doctype and any namespace prefix. */
function xmlRoot(text: string): string | null {
  const body = text
    .replace(/^(?:\u00EF\u00BB\u00BF|\uFEFF)/, '')
    .replace(/<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!DOCTYPE[^>]*>/gi, '')
    .trimStart();
  const match = /^<(?:[\w.-]+:)?([\w.-]+)/.exec(body);
  return match?.[1]?.toLowerCase() ?? null;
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
  const root = xmlRoot(bytes);
  return root ? (ROOTS[root] ?? null) : null;
}
