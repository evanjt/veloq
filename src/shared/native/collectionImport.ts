/** The engine's collection import calls, behind the shared engine layer. */

import {
  FfiImportOrigin,
  sync,
  type FfiImportClass,
  type FfiImportHistoryRun,
  type FfiImportPreview,
  type FfiImportProgress,
  type FfiImportScan,
} from 'veloqrs';

import { keepImportRunning } from './importService';

/** The engine reads a filesystem path, so a `file://` uri is turned into one. */
function enginePath(uri: string): string {
  return decodeURIComponent(uri.replace(/^file:\/\//, ''));
}

/**
 * Start an import of the file, directory or zip at `uri`, held running out of the foreground
 * where the platform allows it. False when one cannot start now.
 */
export function startCollectionImport(uri: string): boolean {
  const started = sync.startImport(enginePath(uri));
  if (started) keepImportRunning();
  return started;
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

/** Scan the file, directory or zip at `uri` and store nothing: each entry is classed for the preview. */
export const scanCollectionImport = (
  uri: string,
  origin: FfiImportOrigin
): Promise<FfiImportScan> => sync.scanImport(enginePath(uri), origin);

/** A scanned run's totals by class and one page of one class. Absent when there is no such run. */
export const readImportPreview = (
  runId: number,
  kind: FfiImportClass,
  offset: number,
  limit: number
): FfiImportPreview | undefined => sync.importPreview(runId, kind, offset, limit);

/**
 * Store what the scanned run classed new or enhances, held running out of the foreground like a
 * direct start. False when another import is running.
 */
export function confirmCollectionImport(runId: number): boolean {
  const started = sync.confirmImport(runId);
  if (started) keepImportRunning();
  return started;
}

/**
 * Scan the file or zip at `uri` and store nothing, for the preview to read. A single file that
 * scans as new is stored in the same call, which `imported` on the answer says.
 */
export const scanCollection = (uri: string, origin: 'opened' | 'share'): Promise<FfiImportScan> =>
  sync.scanImport(
    enginePath(uri),
    origin === 'share' ? FfiImportOrigin.Share : FfiImportOrigin.Opened
  );

/** Stop the running import at its next file. */
export const cancelCollectionImport = (): void => sync.cancelImport();

/** The import's state, counts and first failures. */
export const readImportProgress = (): FfiImportProgress => sync.importProgress();

/** Whether the import reads a file of this name, so a folder stages only those. */
export const importReadsName = (name: string): boolean => sync.importReadsName(name);

/** The past import runs, newest first, with their scan and outcome counts. */
export const readImportHistory = (limit: number): FfiImportHistoryRun[] =>
  sync.importHistory(limit);

/** Drop a scanned run the athlete dismissed. False when the run is confirmed or unknown. */
export const dropCollectionScan = (runId: number): boolean => sync.dropImportScan(runId);
