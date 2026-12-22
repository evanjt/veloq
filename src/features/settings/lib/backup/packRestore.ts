/**
 * Bringing the rides back from the sealed packs a carrier holds, after a record
 * restore.
 *
 * `findPackOffer` reads the carrier's manifest and says how many rides and
 * bytes a restore would fetch, before anything moves. `runPackRestore` then
 * fetches the activity object the manifest lists, the recorded strength
 * sessions the record no longer carries, and has the engine place its rows
 * after the record's. It then fetches each pack, newest month first, and has
 * the engine store its rides.
 * The engine skips a ride the library already holds, so a restore that stopped
 * and runs again finishes rather than duplicating. A pack that fails
 * authentication is reported by month and skipped. A pack the carrier does not
 * hold is named as missing and passed over, because the carrier answered. A
 * carrier that stops answering ends the run with the months still owed. Once
 * the packs are in, the wellness object the carrier holds is fetched and its
 * rows written back.
 */

import * as FileSystem from 'expo-file-system/legacy';
import type { FfiPackImport, FfiPackOffer, FfiSeal } from 'veloqrs';

import { restoreCopyUri } from '@/shared/storage/cacheFiles';
import { isMissingObject } from '../autobackup/backends/errors';
import type { BackupBackend } from '../autobackup/backends/types';
import { plainPath } from '@/shared/native/plainPath';

/** The engine calls a pack restore makes. */
export interface PackRestoreEngine {
  packManifestName(seal: FfiSeal): string;
  readPackOffer(path: string, seal: FfiSeal): Promise<FfiPackOffer>;
  importPack(path: string, seal: FfiSeal): Promise<FfiPackImport>;
  wellnessObjectName(seal: FfiSeal): string;
  importWellness(path: string, seal: FfiSeal): Promise<number>;
  importActivityObject(path: string, seal: FfiSeal): Promise<number>;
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

/** What a pack restore would fetch. */
export type PackOffer = FfiPackOffer;

/**
 * The offer a carrier's manifest makes, or null when the carrier holds neither a manifest nor a
 * wellness object.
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
  if (!listed.some((object) => object.name === name))
    return wellnessOnlyOffer(engine, carrier, seal);
  const uri = await files.uri(name);
  try {
    await carrier.fetchObject(name, plainPath(uri));
    return await engine.readPackOffer(plainPath(uri), seal);
  } finally {
    await files.remove(uri);
  }
}

/**
 * The offer for a carrier that holds the wellness object and no manifest, which a backup with the
 * wellness scope on and the activity scope off leaves: no months, and the object's length. Null
 * when the carrier holds neither.
 */
async function wellnessOnlyOffer(
  engine: PackRestoreEngine,
  carrier: Carrier,
  seal: FfiSeal
): Promise<PackOffer | null> {
  const name = engine.wellnessObjectName(seal);
  const held = (await carrier.listObjects(name)).find((object) => object.name === name);
  return held ? { rides: 0, bytes: held.sizeBytes, packs: [] } : null;
}

/** What a pack restore did, for the summary the screen shows. */
export interface PackRestoreSummary {
  stored: number;
  skipped: number;
  /** Rides in a pack that opened but that this build could not store. */
  refused: number;
  /** Months whose pack failed authentication or could not be read, and were skipped. */
  refusedMonths: string[];
  /**
   * Months whose pack the carrier does not hold, such as one deleted from the
   * athlete's folder. They are passed over and not owed: the carrier answered.
   */
  missingMonths: string[];
  /** Months not reached because the carrier stopped answering, owed to the next run. */
  owedMonths: string[];
  /**
   * What became of the activity object the manifest lists: its rows placed,
   * none listed or held by the carrier, refused by the engine, or not fetched because the carrier did
   * not answer, which owes the offer to the next run.
   */
  activity: 'restored' | 'absent' | 'refused' | 'owed';
  /**
   * What became of the wellness object: its rows written back, none held by
   * the carrier, refused by the engine, or not reached because the run stopped
   * or the carrier did not answer.
   */
  wellness: 'restored' | 'absent' | 'refused' | 'owed';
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
    missingMonths: [],
    owedMonths: [],
    activity: 'absent',
    wellness: 'owed',
  };
  if (offer.activity) {
    summary.activity = isCancelled?.()
      ? 'owed'
      : await restoreActivity(engine, carrier, seal, offer.activity.name, files);
  }
  const total = offer.packs.length;
  for (const [at, pack] of offer.packs.entries()) {
    if (isCancelled?.()) {
      summary.owedMonths.push(...offer.packs.slice(at).map((p) => p.month));
      break;
    }
    const uri = await files.uri(pack.name);
    try {
      let fetched: boolean;
      try {
        await carrier.fetchObject(pack.name, plainPath(uri));
        fetched = true;
      } catch (error) {
        if (!isMissingObject(error)) {
          summary.owedMonths.push(...offer.packs.slice(at).map((p) => p.month));
          break;
        }
        summary.missingMonths.push(pack.month);
        fetched = false;
      }
      if (fetched) {
        try {
          const done = await engine.importPack(plainPath(uri), seal);
          summary.stored += done.stored;
          summary.skipped += done.skipped;
          summary.refused += done.refused;
        } catch {
          summary.refusedMonths.push(pack.month);
        }
      }
    } finally {
      await files.remove(uri);
    }
    onProgress?.({ packsDone: at + 1, packsTotal: total, stored: summary.stored });
  }
  if (summary.owedMonths.length > 0 || isCancelled?.()) return summary;
  summary.wellness = await restoreWellness(engine, carrier, seal, files);
  return summary;
}

/** Fetch the activity object the manifest names and have the engine place its rows. */
async function restoreActivity(
  engine: PackRestoreEngine,
  carrier: Carrier,
  seal: FfiSeal,
  name: string,
  files: StagedFiles
): Promise<PackRestoreSummary['activity']> {
  const uri = await files.uri(name);
  try {
    try {
      await carrier.fetchObject(name, plainPath(uri));
    } catch (error) {
      return isMissingObject(error) ? 'absent' : 'owed';
    }
    try {
      await engine.importActivityObject(plainPath(uri), seal);
      return 'restored';
    } catch {
      return 'refused';
    }
  } finally {
    await files.remove(uri);
  }
}

/** Fetch the wellness object the carrier holds and have the engine write its rows back. */
async function restoreWellness(
  engine: PackRestoreEngine,
  carrier: Carrier,
  seal: FfiSeal,
  files: StagedFiles
): Promise<PackRestoreSummary['wellness']> {
  const name = engine.wellnessObjectName(seal);
  try {
    const listed = await carrier.listObjects(name);
    if (!listed.some((object) => object.name === name)) return 'absent';
  } catch {
    return 'owed';
  }
  const uri = await files.uri(name);
  try {
    try {
      await carrier.fetchObject(name, plainPath(uri));
    } catch {
      return 'owed';
    }
    try {
      await engine.importWellness(plainPath(uri), seal);
      return 'restored';
    } catch {
      return 'refused';
    }
  } finally {
    await files.remove(uri);
  }
}
