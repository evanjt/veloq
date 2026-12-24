/** The engine's collection import calls, behind the shared engine layer. */

import {
  FfiImportOrigin,
  engine,
  sync,
  type FfiImportHistoryRun,
  type FfiImportEntriesPage,
  type FfiImportFilter,
  type FfiImportProgress,
  type FfiImportOutcomeFilter,
  type FfiImportReason,
  type FfiImportResult,
  type FfiImportResultEntry,
  type FfiImportSummary,
  type FfiImportScan,
} from 'veloqrs';

import { keepImportRunning } from './importService';

/** Whether a confirmed run started, and the writer that refused it when it did not. */
export type ImportStart = ReturnType<typeof sync.confirmImport>;

/** The engine reads a filesystem path, so a `file://` uri is turned into one. */
function enginePath(uri: string): string {
  return decodeURIComponent(uri.replace(/^file:\/\//, ''));
}

/**
 * Go on with an import a kill left running, from its next entry, held running out of the
 * foreground like a new one. Answers where its collection sits when a job started, else null.
 */
export function resumeCollectionImport(): string | null {
  const path = sync.resumeImport();
  if (path) keepImportRunning();
  return path;
}

/**
 * Scan the file, directory or zip at `uri` and store nothing: each entry is classed for the preview.
 * `displayName` is the name the athlete picked it under, which labels the run in place of the staged
 * path's file name.
 */
export const scanCollectionImport = (
  uri: string,
  origin: FfiImportOrigin,
  displayName?: string
): Promise<FfiImportScan> => sync.scanImport(enginePath(uri), origin, displayName);

/**
 * One page of the entries a scanned run holds under a filter, newest start first, with the
 * filter's count and, on the first page, its months. Absent when there is no such run.
 */
export const readImportEntriesPage = (
  runId: number,
  filter: FfiImportFilter,
  offset: number,
  limit: number
): FfiImportEntriesPage | undefined => sync.importEntriesPage(runId, filter, offset, limit);

/**
 * What importing a scanned run would do: its totals by class, the new rides' span, distance, time
 * and sports, a row per year and month, and the refused files by reason. Absent when there is no
 * such run.
 */
export const readImportSummary = (runId: number): FfiImportSummary | undefined =>
  sync.importSummary(runId);

/**
 * What an import did, in one read: its state and halt, the rides stored with their span, distance,
 * time and sports, the linked and held counts, the possible duplicates, and the failures by
 * reason. Absent when there is no such run.
 */
export const readImportResult = (runId: number): FfiImportResult | undefined =>
  sync.importResult(runId);

/**
 * One page of a run's result under an outcome filter, at most 500 entries. Stored rides and
 * possible duplicates come newest first. `reason` narrows a failed page to one reason.
 */
export const readImportResultPage = (
  runId: number,
  filter: FfiImportOutcomeFilter,
  offset: number,
  limit: number,
  reason?: FfiImportReason
): FfiImportResultEntry[] => sync.importResultPage(runId, filter, reason, offset, limit);

/**
 * Store what the scanned run classed new or enhances, held running out of the foreground like a
 * direct start. Not started when another import or a record restore holds the library, and
 * `heldBy` names which.
 */
export function confirmCollectionImport(runId: number): ImportStart {
  const start = sync.confirmImport(runId);
  if (start.started) keepImportRunning();
  return start;
}

/**
 * Scan the file or zip at `uri` and store nothing, for the preview to read. A single file that
 * scans as new is stored in the same call, which `imported` on the answer says.
 */
export const scanCollection = (uri: string, origin: 'opened' | 'share'): Promise<FfiImportScan> =>
  sync.scanImport(
    enginePath(uri),
    origin === 'share' ? FfiImportOrigin.Share : FfiImportOrigin.Opened,
    undefined
  );

/** Stop the running import at its next file. */
export const cancelCollectionImport = (): void => sync.cancelImport();

/** The import's state, counts and first failures. */
export const readImportProgress = (): FfiImportProgress => sync.importProgress();

/**
 * The name the file at `uri`, handed to the app as `name`, is kept under for the import: its own
 * when that says what its bytes are, else with the suffix of what they are. Null when the import
 * does not read it, a backup or a library export among them.
 */
export const stagedImportName = (uri: string, name: string): string | null =>
  engine.importStagedName(enginePath(uri), name);

/** Whether the import reads a file of this name, so a folder stages only those. */
export const importReadsName = (name: string): boolean => sync.importReadsName(name);

/** The past import runs, newest first, with their scan and outcome counts. */
export const readImportHistory = (limit: number): FfiImportHistoryRun[] =>
  sync.importHistory(limit);

/** Drop a scanned run the athlete dismissed. False when the run is confirmed or unknown. */
export const dropCollectionScan = (runId: number): boolean => sync.dropImportScan(runId);
