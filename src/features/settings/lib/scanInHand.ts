/**
 * The copy and scan of a pick, held outside the import screen so the screen can leave and come
 * back to it.
 *
 * A pick is copied into the staging directory and then scanned, and either can outlast the screen
 * that started it: the athlete goes back, or leaves the app while the service holds the process.
 * The screen that opens next joins the one in hand: it draws the copy's or the scan's progress
 * while it runs, and opens its preview once it has ended. A scan a launch took up from a kill is
 * handed over the same way, with no call of its own: it is over when the engine no longer reports
 * a scan and its run has left the scanning state.
 */

import {
  FfiImportPhase,
  FfiImportRunState,
  type FfiImportOrigin,
  type FfiImportScan,
} from 'veloqrs';

import { readImportHistory, readImportProgress } from '@/shared/native/collectionImport';
import { releaseImportPreparing } from '@/shared/native/importService';

/** How often a taken-up scan's run is read until it ends, in milliseconds. */
const SCAN_FOLLOW_MS = 1000;

/** How a copy and scan ended. */
export type ScanOutcome =
  /** The scan ran, and answered this; undefined when the engine threw. */
  | { kind: 'scanned'; scanned: FfiImportScan | undefined }
  /**
   * A scan this process did not start ended. Its run, when known, says whether it left a preview;
   * unknown, the newest run does.
   */
  | { kind: 'taken-up'; runId: number | undefined }
  /** The athlete cancelled the copy or the scan. */
  | { kind: 'cancelled' }
  /** The copy failed. */
  | { kind: 'failed'; error: unknown };

export interface ScanInHand {
  /** The staging directory as a `file://` uri, which is the app's to delete; absent when unknown. */
  dir?: string | undefined;
  /** What the scan reads: the staging directory, or the archive inside it. */
  scanUri?: string | undefined;
  origin?: FfiImportOrigin | undefined;
  /** Whether the pick is one archive, which the archive import takes when the scan reads nothing. */
  archive: boolean;
  /** The folder the pick came from, kept once its import has seen a file. */
  folder: { uri: string; name: string } | null;
  /** Set by Cancel, which the copy and the scan both read once they return. */
  cancel: { requested: boolean };
  outcome: Promise<ScanOutcome>;
}

let held: ScanInHand | null = null;

/** The copy or scan in hand, or null. */
export function scanInHand(): ScanInHand | null {
  return held;
}

/** Hold `hand` for whichever screen settles it. */
export function holdScan(hand: ScanInHand): void {
  held = hand;
}

/** Let `hand` go once a screen has settled it; a newer one in hand stays. */
export function releaseScan(hand: ScanInHand): void {
  if (held === hand) held = null;
}

/** The newest import run's id while it is a scan that has not ended, else undefined. */
function scanningRun(): number | undefined {
  try {
    const newest = readImportHistory(1)[0];
    return newest?.state === FfiImportRunState.Scanning ? newest.runId : undefined;
  } catch {
    // A failed read is not a scan running: the screen stops waiting on it.
    return undefined;
  }
}

/** Whether the newest import run is a scan that has not ended: the run a kill left, at launch. */
export function newestRunScanning(): boolean {
  return scanningRun() !== undefined;
}

function engineScanning(): boolean {
  try {
    return readImportProgress()?.phase === FfiImportPhase.Scanning;
  } catch {
    // A failed read is not a scan running: the screen stops waiting on it.
    return false;
  }
}

/**
 * Resolves once the engine no longer reports a scan and the run that was scanning has left that
 * state, then ends the hold its service took. A taken-up scan publishes its counts only from its
 * first entry, so until then its run is what says it runs.
 */
export function scanEnded(): Promise<ScanOutcome> {
  return new Promise((resolve) => {
    const runId = scanningRun();
    const running = () => engineScanning() || (runId !== undefined && scanningRun() === runId);
    const end = () => {
      releaseImportPreparing();
      resolve({ kind: 'taken-up', runId });
    };
    if (!running()) {
      end();
      return;
    }
    const timer = setInterval(() => {
      if (running()) return;
      clearInterval(timer);
      end();
    }, SCAN_FOLLOW_MS);
  });
}

/** Hand a scan a launch took up from a kill to the next import screen, with the copy it reads. */
export function holdTakenUpScan(path: string): void {
  holdScan({
    dir: `file://${path}`,
    archive: false,
    folder: null,
    cancel: { requested: false },
    outcome: scanEnded(),
  });
}
