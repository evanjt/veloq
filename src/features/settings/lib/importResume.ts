/**
 * An import a kill ended, taken up by the next launch once the library is open.
 *
 * The engine keeps each import as a run with where its collection sits, so it goes on from the
 * run's next entry with nothing picked. A copy the app made for the pick, gathered into the
 * staging directory or taken by the document picker, was the app's to delete when its import
 * ended, and the process that held that duty is gone, so the copy is deleted here once the
 * taken-up job ends. A scan a kill cut short goes on the same way, held out of the foreground until
 * it ends, and its copy is the import screen's: the scan's preview reads from it, so it is handed
 * to the next screen opened rather than deleted.
 */

import * as FileSystem from 'expo-file-system/legacy';
import { FfiImportPhase } from 'veloqrs';

import { debug } from '@/shared/debug/debug';
import { holdTakenUpScan, newestRunScanning } from '@/features/settings/lib/scanInHand';
import { readImportProgress, resumeCollectionImport } from '@/shared/native/collectionImport';
import { keepImportRunning } from '@/shared/native/importService';
import { isImportCopyPath } from '@/shared/storage/cacheFiles';

const log = debug.create('ImportResume');

/** How often the taken-up job is read until it ends, in milliseconds. */
const FOLLOW_MS = 1000;

function deleteWhenEnded(path: string): void {
  const timer = setInterval(() => {
    let running: boolean;
    try {
      running = readImportProgress().phase === FfiImportPhase.Running;
    } catch {
      running = false;
    }
    if (running) return;
    clearInterval(timer);
    FileSystem.deleteAsync(`file://${path}`, { idempotent: true }).catch(() => {});
  }, FOLLOW_MS);
}

/**
 * Take up the import a kill left running, if there is one. Answers where its collection sits
 * when a job started. A failed read leaves launch going: the run waits for the next launch.
 */
export function resumeImportAtLaunch(): string | null {
  let path: string | null;
  // The run a kill left is the newest: whether it was scanning is read before it goes on.
  const scan = newestRunScanning();
  try {
    path = resumeCollectionImport();
  } catch (error) {
    log.warn('An import left running was not taken up:', error);
    return null;
  }
  if (path && scan) {
    keepImportRunning(true);
    holdTakenUpScan(path);
  } else if (path && isImportCopyPath(path)) deleteWhenEnded(path);
  return path;
}
