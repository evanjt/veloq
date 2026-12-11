// A table's selection as one zip of the chosen format. A selection of activities goes to the
// export builder, which the phone writes as one archive, when the phone answers its estimate.
// Otherwise each selected row is asked of the phone's own export method, the files it answers go
// into the archive, and a row with no file is named in the outcome rather than dropped silently.
// The page builds no GPX or FIT of its own.

import { fitToSave, gpxToSave, type ActivityFitAnswer, type ActivityGpxAnswer } from './activity';
import { saveBytes } from './download';
import { exportBuilderHref } from './exportBuilder';
import { bytesOf } from './link';
import type { QueryClient } from './query';
import type { FfiLinkFitFile, FfiLinkGpxFile } from './schema';
import { zipOf, type ZipEntry } from './zip';

export type SelectionKind = 'activity' | 'route' | 'section';
export type SelectionFormat = 'gpx' | 'fit';

/** A row to export. A row with no id has no file the phone can answer, so it is skipped. */
export type SelectionRow = { id: string | null; label: string };

/**
 * How many files went into the zip, the labels of the rows the phone answered with no file, and
 * the rows whose read failed (kept whole so they can be asked again). A cancelled run saved nothing.
 */
export type SelectionOutcome = {
  saved: number;
  noFile: string[];
  failed: string[];
  failedRows: SelectionRow[];
  cancelled: boolean;
};

export type SelectionRun = {
  /** The day the archive is stamped with, as `YYYY-MM-DD`; the caller reads the clock. */
  day: string;
  /** Called after each row is settled, with the rows settled so far and the total. */
  onProgress?: (done: number, total: number) => void;
  /** Aborting stops before the next row and saves nothing. */
  signal?: AbortSignal;
};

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

/**
 * The export builder's address for a selection of more than one activity, on a phone that answers
 * the builder's estimate; null when the selection is exported row by row: one activity, routes,
 * sections, or a phone from before the builder.
 */
export function builderHrefOf(
  queries: QueryClient,
  kind: SelectionKind,
  format: SelectionFormat,
  rows: readonly SelectionRow[]
): string | null {
  if (kind !== 'activity' || !queries.lists('export.estimate')) return null;
  const keys = rows.flatMap((row) => (row.id === null ? [] : [row.id]));
  return keys.length > 1 ? exportBuilderHref(keys, format) : null;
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
 * phone answers with no file is named apart from a row whose request fails; with no file at all,
 * nothing is saved, and an aborted run saves nothing.
 */
export async function exportSelection(
  queries: QueryClient,
  kind: SelectionKind,
  format: SelectionFormat,
  rows: readonly SelectionRow[],
  run: SelectionRun
): Promise<SelectionOutcome> {
  const entries: ZipEntry[] = [];
  const noFile: string[] = [];
  const failedRows: SelectionRow[] = [];
  const taken = new Set<string>();
  const stopped = () => ({
    saved: 0,
    noFile,
    failed: failedRows.map((row) => row.label),
    failedRows,
    cancelled: true,
  });
  for (const [index, row] of rows.entries()) {
    if (run.signal?.aborted) return stopped();
    if (row.id === null) {
      noFile.push(row.label);
      run.onProgress?.(index + 1, rows.length);
      continue;
    }
    try {
      const file = await fileOf(queries, kind, format, row.id);
      if (file) entries.push({ name: uniqueName(file.name, taken), bytes: file.bytes });
      else noFile.push(row.label);
    } catch {
      failedRows.push(row);
    }
    run.onProgress?.(index + 1, rows.length);
  }
  if (run.signal?.aborted) return stopped();
  if (entries.length > 0) {
    saveBytes(
      `veloq-${ARCHIVE_NAMES[kind]}-${format}-${run.day}.zip`,
      'application/zip',
      zipOf(entries)
    );
  }
  return {
    saved: entries.length,
    noFile,
    failed: failedRows.map((row) => row.label),
    failedRows,
    cancelled: false,
  };
}
