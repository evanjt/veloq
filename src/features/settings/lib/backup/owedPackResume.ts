/**
 * Picks up the ride packs a restore left owed, on this device's engine and carriers.
 */

import * as FileSystem from 'expo-file-system/legacy';

import { getEngine, isEngineReady } from '@/shared/native/engine';
import { restoreCopyUri } from '@/shared/storage/cacheFiles';
import { backupCarriers } from '../autobackup/backends/carriers';
import { icloudBackend } from '../autobackup/backends/icloudBackend';
import {
  resumeOwedPackOffer,
  type PackOfferEngine,
  type ResumedPackOffer,
} from './restorePackOffer';

/** Resolves null while the engine is closed, nothing is owed, or the carrier does not answer. */
export async function resumeOwedPacksOnDevice(): Promise<ResumedPackOffer | null> {
  const engine = getEngine();
  if (!engine || !isEngineReady()) return null;
  return resumeOwedPackOffer({
    engine: engine as unknown as PackOfferEngine,
    // A month pack owed on iCloud before it stopped taking writes still finishes.
    carriers: [...backupCarriers, icloudBackend],
    restoreCopy: (name) => restoreCopyUri(name),
    remove: (uri) => FileSystem.deleteAsync(uri, { idempotent: true }),
  });
}
