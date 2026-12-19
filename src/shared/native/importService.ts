/**
 * The native side of an import: the copy of a pick into the app's staging directory, and the
 * Android foreground service an import holds from that copy to the end of its job.
 *
 * Android freezes a backgrounded app that holds no foreground service, and the import's thread
 * with it, so the service keeps the process running with a progress notification for as long as
 * the pick is copied, scanned or stored. No JavaScript timer fires out of the foreground, so the
 * service reads the copy and the engine's job itself, draws their counts, and when the job ends
 * with the app not in front, posts the outcome and stops. It starts only while the app is in
 * front, which is where every import starts. iOS has no service: its `VeloqImport` module keeps
 * these texts and, when the app leaves the front with the copy, the scan or the job running,
 * requests a background processing task that carries it on and posts the outcome. Where neither
 * module exists `requireOptionalNativeModule` answers null.
 */

import { requireOptionalNativeModule } from 'expo';

import { i18n } from '@/i18n';

/**
 * The notification's text, in the athlete's language. `{stored}`, `{seen}` and `{total}` are the
 * job's or the scan's counts, `{copied}` and `{size}` the copy's bytes, filled in natively.
 */
interface ImportNoticeTexts {
  channel: string;
  running: string;
  done: string;
  stopped: string;
  counts: string;
  copying: string;
  scanning: string;
  scanCounts: string;
  scanSeen: string;
}

/** One file of a pick: where it is, its path under the staging directory and its size, 0 if unknown. */
export interface StageSource {
  uri: string;
  name: string;
  size: number;
}

/** How far the copy of a pick has gone: bytes against the pick's size, and files against those found. */
export interface StageProgress {
  bytes: number;
  totalBytes: number;
  files: number;
  totalFiles: number;
}

interface VeloqImportModule {
  keepRunning(texts: ImportNoticeTexts, preparing: boolean): boolean;
  releasePreparing(): void;
  stage(sources: StageSource[], dir: string): Promise<void>;
  stageProgress(): StageProgress | null;
  cancelStage(): void;
}

/** The code the module rejects a cancelled copy with. */
const STAGE_CANCELLED = 'ERR_IMPORT_STAGE_CANCELLED';

function importModule(): VeloqImportModule | null {
  return requireOptionalNativeModule<VeloqImportModule>('VeloqImport');
}

/** The texts the service draws, with the counts left as markers it fills in. */
function importNoticeTexts(): ImportNoticeTexts {
  return {
    channel: i18n.t('importCollection.channelName'),
    running: i18n.t('importCollection.runningTitle'),
    done: i18n.t('importCollection.doneTitle'),
    stopped: i18n.t('importCollection.stoppedTitle'),
    counts: i18n.t('importCollection.storedOfSeen', { stored: '{stored}', seen: '{seen}' }),
    copying: i18n.t('importCollection.copying'),
    scanning: i18n.t('importCollection.scanning'),
    scanCounts: i18n.t('importCollection.scanningOf', { seen: '{seen}', total: '{total}' }),
    scanSeen: i18n.t('importCollection.scanningSeen', { seen: '{seen}' }),
  };
}

/**
 * Hold the service for the import. With `preparing`, the hold lasts through the copy and the scan
 * that come before any job, until `releaseImportPreparing`; without it, for as long as the
 * engine's job or scan runs. False when there is no service on this platform or Android refused
 * it; the import runs either way, only not out of the foreground.
 */
export function keepImportRunning(preparing = false): boolean {
  try {
    return importModule()?.keepRunning(importNoticeTexts(), preparing) ?? false;
  } catch {
    return false;
  }
}

/** End the hold a pick took before its copy: the preview is open, or the pick ended without one. */
export function releaseImportPreparing(): void {
  try {
    importModule()?.releasePreparing();
  } catch {
    // A service that cannot be told stops at its next read once no job or scan runs.
  }
}

/**
 * Copy each source into `dir`, a `file://` directory the module makes, under its name. The copy
 * reports its bytes and files through `readStageProgress` and stops at `cancelStageImport`, which
 * rejects it with a cancellation `isStageCancelled` recognises.
 */
export async function stageImport(sources: StageSource[], dir: string): Promise<void> {
  const module = importModule();
  if (!module) throw new Error('The import module is not available on this platform');
  await module.stage(sources, dir);
}

/** The copy in hand, or null when none runs. */
export function readStageProgress(): StageProgress | null {
  try {
    return importModule()?.stageProgress() ?? null;
  } catch {
    return null;
  }
}

/** Stop the copy at its next block. */
export function cancelStageImport(): void {
  importModule()?.cancelStage();
}

/** Whether `error` is a copy stopped by `cancelStageImport`. */
export function isStageCancelled(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === STAGE_CANCELLED;
}
