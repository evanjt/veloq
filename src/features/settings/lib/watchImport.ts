/**
 * What the watch holds that the library lacks, and the import of it. The engine answers which
 * listed files are new, so nothing here compares a listing with the library.
 */
import { FfiWatchStanding, sync, type FfiImportScan, type FfiWatchFile } from 'veloqrs';

import { confirmCollectionImport, type ImportStart } from '@/shared/native/collectionImport';
import {
  listUsbWatchFiles,
  onUsbWatchState,
  readUsbWatchFiles,
  usbWatchInfo,
  type UsbWatchInfo,
  type UsbWatchListedFile,
} from '@/shared/native/usbWatch';

/** The watch's files split as the screen shows them. Both lists keep the engine's newest-first order. */
export interface WatchListing {
  info: UsbWatchInfo;
  /** Not in the library: what Import all takes and what a pick chooses from. */
  fresh: FfiWatchFile[];
  /** Counted on a line of their own and never in Import all's number. */
  probablyHeld: number;
}

/** The files Import all takes: exactly the ones the engine called new. */
function newWatchFiles(answers: readonly FfiWatchFile[]): FfiWatchFile[] {
  return answers.filter((answer) => answer.standing === FfiWatchStanding.New);
}

/** Split an engine answer into the new files and the count of probably held ones. */
function splitWatchAnswers(info: UsbWatchInfo, answers: readonly FfiWatchFile[]): WatchListing {
  return {
    info,
    fresh: newWatchFiles(answers),
    probablyHeld: answers.filter((a) => a.standing === FfiWatchStanding.ProbablyHeld).length,
  };
}

/** Read the watch's listing and ask the engine which files it lacks. Null when the session is not ready. */
export async function readWatchListing(): Promise<WatchListing | null> {
  const info = usbWatchInfo();
  if (!info?.serial) return null;
  const listed = await listUsbWatchFiles();
  if (!listed) return null;
  const answers = await sync.watchFiles(info.serial, listed);
  return splitWatchAnswers(info, answers);
}

const toListed = (answer: FfiWatchFile): UsbWatchListedFile => ({
  folder: answer.file.folder,
  name: answer.file.name,
  size: answer.file.size,
  ...(answer.file.modified !== undefined && { modified: answer.file.modified }),
});

/** Resolves with the session state that ends a copy, or rejects when it did not finish. */
function copyEnded(): Promise<void> {
  return new Promise((resolve, reject) => {
    const stop = onUsbWatchState((state) => {
      if (state === 'finished') {
        stop();
        resolve();
      } else if (state === 'ready' || state === 'stalled' || state === 'off') {
        stop();
        reject(new Error(state));
      }
    });
  });
}

/**
 * Copy `files` from the watch and scan the copies as an import from it, storing nothing. Pass the
 * engine's new files for Import all, or the ones the athlete picked. `confirmWatchImport` stores them.
 */
export async function scanWatchFiles(
  info: UsbWatchInfo,
  files: readonly FfiWatchFile[]
): Promise<FfiImportScan> {
  if (!info.serial) throw new Error('the watch has no id');
  const ended = copyEnded();
  readUsbWatchFiles(files.map((file) => file.file.name));
  await ended;
  return sync.scanWatchImport(
    info.staging,
    info.serial,
    info.name ?? undefined,
    files.map(toListed)
  );
}

/** Store what the scan classed new, through the same import as any collection. */
export const confirmWatchImport = (runId: number): ImportStart => confirmCollectionImport(runId);
