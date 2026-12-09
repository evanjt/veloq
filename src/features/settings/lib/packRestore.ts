/**
 * Bringing the rides back from the sealed packs a carrier holds, after a record
 * restore.
 *
 * `findPackOffer` reads the carrier's manifest and says how many rides and
 * bytes a restore would fetch, before anything moves. `runPackRestore` then
 * fetches each pack, newest month first, and has the engine store its rides.
 * The engine skips a ride the library already holds, so a restore that stopped
 * and runs again finishes rather than duplicating. A pack that fails
 * authentication is reported by month and skipped, and a carrier that stops
 * answering ends the run with the months still owed.
 */

import * as FileSystem from 'expo-file-system/legacy';
import type { FfiPackImport, FfiPackOffer, FfiSeal } from 'veloqrs';

import { restoreCopyUri } from '@/shared/storage/cacheFiles';
import type { BackupBackend } from './autobackup/backends/types';

/** The engine calls a pack restore makes. */
export interface PackRestoreEngine {
  packManifestName(seal: FfiSeal): string;
  readPackOffer(path: string, seal: FfiSeal): Promise<FfiPackOffer>;
  importPack(path: string, seal: FfiSeal): Promise<FfiPackImport>;
}

type Carrier = Pick<BackupBackend, 'listObjects' | 'fetchObject'>;

/** Where a fetched object is kept while the engine reads it, and its removal. */
export interface StagedFiles {
  uri(name: string): Promise<string>;
  remove(uri: string): Promise<void>;
}

/** Fetched objects kept in the cache directory, removed once read. */
export const deviceStagedFiles: StagedFiles = {
  uri: (name) => restoreCopyUri(`pack-${Date.now()}-${name}`),
  remove: (uri) => FileSystem.deleteAsync(uri, { idempotent: true }),
};

/** The plain path of a staged file's uri, as the engine reads it. */
export function pathOf(uri: string): string {
  return uri.startsWith('file://') ? uri.slice(7) : uri;
}

/** What a pack restore would fetch. */
export type PackOffer = FfiPackOffer;

/**
 * The offer a carrier's manifest makes, or null when the carrier holds none.
 * Rejects when the manifest is unreadable or the key does not open it.
 */
export async function findPackOffer(
  engine: PackRestoreEngine,
  carrier: Carrier,
  seal: FfiSeal,
  files: StagedFiles = deviceStagedFiles
): Promise<PackOffer | null> {
  const name = engine.packManifestName(seal);
  const listed = await carrier.listObjects(name);
  if (!listed.some((object) => object.name === name)) return null;
  const uri = await files.uri(name);
  try {
    await carrier.fetchObject(name, pathOf(uri));
    return await engine.readPackOffer(pathOf(uri), seal);
  } finally {
    await files.remove(uri);
  }
}

/** What a pack restore did, for the summary the screen shows. */
export interface PackRestoreSummary {
  stored: number;
  skipped: number;
  /** Rides in a pack that opened but that this build could not store. */
  refused: number;
  /** Months whose pack failed authentication or could not be read, and were skipped. */
  refusedMonths: string[];
  /** Months not reached because the carrier stopped answering, owed to the next run. */
  owedMonths: string[];
}

export interface PackRestoreProgress {
  /** Packs finished, counting a refused one. */
  packsDone: number;
  packsTotal: number;
  stored: number;
}

export async function runPackRestore(
  engine: PackRestoreEngine,
  carrier: Carrier,
  seal: FfiSeal,
  offer: PackOffer,
  options: {
    files?: StagedFiles;
    onProgress?: (progress: PackRestoreProgress) => void;
    isCancelled?: () => boolean;
  } = {}
): Promise<PackRestoreSummary> {
  const { files = deviceStagedFiles, onProgress, isCancelled } = options;
  const summary: PackRestoreSummary = {
    stored: 0,
    skipped: 0,
    refused: 0,
    refusedMonths: [],
    owedMonths: [],
  };
  const total = offer.packs.length;
  for (const [at, pack] of offer.packs.entries()) {
    if (isCancelled?.()) {
      summary.owedMonths.push(...offer.packs.slice(at).map((p) => p.month));
      break;
    }
    const uri = await files.uri(pack.name);
    try {
      try {
        await carrier.fetchObject(pack.name, pathOf(uri));
      } catch {
        summary.owedMonths.push(...offer.packs.slice(at).map((p) => p.month));
        break;
      }
      try {
        const done = await engine.importPack(pathOf(uri), seal);
        summary.stored += done.stored;
        summary.skipped += done.skipped;
        summary.refused += done.refused;
      } catch {
        summary.refusedMonths.push(pack.month);
      }
    } finally {
      await files.remove(uri);
    }
    onProgress?.({ packsDone: at + 1, packsTotal: total, stored: summary.stored });
  }
  return summary;
}
