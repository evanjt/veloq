// A route's or section's course as a file: whether the phone can write it, and the export that asks
// for it and saves the answer. The header actions of both pages read this, so each course format is
// asked the same way wherever it is offered.

import { failedOutcome, type ExportOutcome } from './exportOutcome';
import { saveBytes, saveText } from './download';
import { bytesOf } from './link';
import type { QueryClient } from './query';
import type { FfiLinkFitFile, FfiLinkGpxFile } from './schema';

export type CourseKind = 'route' | 'section';
export type CourseFormat = 'gpx' | 'fit';

/** The phone's export method for each course kind and format. */
const METHODS = {
  route: { gpx: 'export.routeGpx', fit: 'export.routeFit' },
  section: { gpx: 'export.sectionGpx', fit: 'export.sectionFit' },
} as const;

const MIME = { gpx: 'application/gpx+xml', fit: 'application/vnd.ant.fit' } as const;

/**
 * Whether the phone lists the method that writes the course in this format. A phone that has not
 * had the method offers no action for it, and the page says the phone needs updating.
 */
export function courseListed(
  queries: QueryClient | undefined,
  kind: CourseKind,
  format: CourseFormat
): boolean {
  return queries?.lists(METHODS[kind][format]) ?? false;
}

/**
 * Asks the phone for the course in this format and saves the file it answers. A course with no
 * file, such as a line too short to be a track after the export privacy trim, saves nothing and
 * reports `noFile`; a read that fails is an outcome too, never a throw.
 * A GPX is saved as the text the phone wrote; a FIT is saved as the bytes its base64 text holds.
 */
export async function exportCourse(
  queries: QueryClient,
  kind: CourseKind,
  format: CourseFormat,
  id: string,
  sport: string | null
): Promise<ExportOutcome> {
  const method = METHODS[kind][format];
  const args = { id, sport };
  try {
    if (format === 'gpx') {
      const { file } = (await queries.fetch(method, args)) as FfiLinkGpxFile;
      if (!file) return { outcome: 'noFile' };
      saveText(file.filename, MIME.gpx, file.content);
      return { outcome: 'saved', filename: file.filename };
    }
    const { file } = (await queries.fetch(method, args)) as FfiLinkFitFile;
    if (!file) return { outcome: 'noFile' };
    saveBytes(file.filename, MIME.fit, bytesOf(file.content));
    return { outcome: 'saved', filename: file.filename };
  } catch (error) {
    return failedOutcome(error);
  }
}
