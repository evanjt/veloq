// A table's selection as one zip of the chosen format. Each selected row is asked of the phone's
// own export method, the files it answers go into the archive, and a row with no file is named
// in the outcome rather than dropped silently. The page builds no GPX or FIT of its own.

import { fitToSave, gpxToSave, type ActivityFitAnswer, type ActivityGpxAnswer } from './activity';
import { saveBytes } from './download';
import { bytesOf } from './link';
import type { QueryClient } from './query';
import type { FfiLinkFitFile, FfiLinkGpxFile } from './schema';
import { zipOf, type ZipEntry } from './zip';

export type SelectionKind = 'activity' | 'route' | 'section';
export type SelectionFormat = 'gpx' | 'fit';

export type SelectionRow = { id: string; label: string };

/** How many files went into the zip, and the labels of the rows that had none. */
export type SelectionOutcome = { saved: number; skipped: string[] };

const METHODS = {
  activity: { gpx: 'export.activityGpx', fit: 'export.activityFit' },
  route: { gpx: 'export.routeGpx', fit: 'export.routeFit' },
  section: { gpx: 'export.sectionGpx', fit: 'export.sectionFit' },
} as const;

const ARCHIVE_NAMES = { activity: 'activities', route: 'routes', section: 'sections' } as const;

/** Whether the phone lists the method that writes this kind of row in this format. */
export function selectionListed(
  queries: QueryClient | undefined,
  kind: SelectionKind,
  format: SelectionFormat
): boolean {
  return queries?.lists(METHODS[kind][format]) ?? false;
}

/** The file the phone wrote for one row, or null when it wrote none. */
async function fileOf(
  queries: QueryClient,
  kind: SelectionKind,
  format: SelectionFormat,
  id: string
): Promise<ZipEntry | null> {
  const method = METHODS[kind][format];
  if (kind === 'activity') {
    const answer = await queries.fetch(method, { id });
    if (format === 'gpx') {
      const file = gpxToSave(answer as ActivityGpxAnswer);
      return file ? { name: file.filename, bytes: new TextEncoder().encode(file.content) } : null;
    }
    const file = fitToSave(answer as ActivityFitAnswer);
    return file ? { name: file.filename, bytes: file.bytes } : null;
  }
  const answer = await queries.fetch(method, { id, sport: null });
  const { file } = answer as FfiLinkGpxFile | FfiLinkFitFile;
  if (!file) return null;
  return {
    name: file.filename,
    bytes: format === 'gpx' ? new TextEncoder().encode(file.content) : bytesOf(file.content),
  };
}

/** `name` made unique among `taken`, by a counter before its extension. */
function uniqueName(name: string, taken: Set<string>): string {
  let candidate = name;
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const extension = dot > 0 ? name.slice(dot) : '';
  for (let n = 2; taken.has(candidate); n++) candidate = `${stem} (${n})${extension}`;
  taken.add(candidate);
  return candidate;
}

/**
 * Asks the phone for each row in this format and saves one zip of the files it answers. A row the
 * phone answers with no file, or whose request fails, is skipped and named; with no file at all,
 * nothing is saved.
 */
export async function exportSelection(
  queries: QueryClient,
  kind: SelectionKind,
  format: SelectionFormat,
  rows: readonly SelectionRow[]
): Promise<SelectionOutcome> {
  const entries: ZipEntry[] = [];
  const skipped: string[] = [];
  const taken = new Set<string>();
  for (const row of rows) {
    let file: ZipEntry | null = null;
    try {
      file = await fileOf(queries, kind, format, row.id);
    } catch {
      file = null;
    }
    if (file) entries.push({ name: uniqueName(file.name, taken), bytes: file.bytes });
    else skipped.push(row.label);
  }
  if (entries.length > 0) {
    saveBytes(`veloq-${ARCHIVE_NAMES[kind]}-${format}.zip`, 'application/zip', zipOf(entries));
  }
  return { saved: entries.length, skipped };
}
