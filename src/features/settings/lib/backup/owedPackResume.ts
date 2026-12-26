/**
 * Picks up the ride packs a restore left owed, on this device's engine and carriers.
 */

import * as FileSystem from 'expo-file-system/legacy';

import { getEngine, isEngineReady } from '@/shared/native/engine';
import { restoreCopyUri } from '@/shared/storage/cacheFiles';
import { backupCarriers } from '../autobackup/backends/carriers';
import { carrierIsSetUp } from '../autobackup/backends/carrierSetUp';
import { icloudBackend } from '../autobackup/backends/icloudBackend';
import { useWhatsNewStore } from '../../stores/WhatsNewStore';
import { backupKey } from './backupKey';
import {
  owedRestoreAwaitingKey,
  resumeOwedPackOffer,
  type OwedRestoreAwaitingKey,
  type PackOfferEngine,
  type ResumedPackOffer,
} from './restorePackOffer';

let running: Promise<ResumedPackOffer | null> | null = null;

/**
 * Resolves null while the engine is closed, nothing is owed, or the carrier does not answer. An
 * offer still to be answered is put on show. Callers that overlap share one run.
 */
export function resumeOwedPacksOnDevice(): Promise<ResumedPackOffer | null> {
  running ??= resume().finally(() => {
    running = null;
  });
  return running;
}

/** The owed restore that waits for a record key this phone does not hold, or null. */
export function owedRestoreWaitingOnDevice(): Promise<OwedRestoreAwaitingKey | null> {
  return owedRestoreAwaitingKey({
    carriers: [...backupCarriers, icloudBackend],
    isSetUp: carrierIsSetUp,
  });
}

/**
 * Resume the owed restore asking for its record's key. Only the athlete's tap calls it: a key
 * that opens the record is held from then on, and a cancelled sheet leaves the restore owed.
 */
export function enterKeyForOwedRestore(): Promise<ResumedPackOffer | null> {
  return resume({ recoveryKey: backupKey, holdsKey: async () => true, retryRefused: true });
}

async function resume(
  asking: Pick<
    Parameters<typeof resumeOwedPackOffer>[0],
    'recoveryKey' | 'holdsKey' | 'retryRefused'
  > = {}
): Promise<ResumedPackOffer | null> {
  const engine = getEngine();
  if (!engine || !isEngineReady()) return null;
  const resumed = await resumeOwedPackOffer({
    engine: engine as unknown as PackOfferEngine,
    // A month pack owed on iCloud before it stopped taking writes still finishes.
    carriers: [...backupCarriers, icloudBackend],
    isSetUp: carrierIsSetUp,
    restoreCopy: (name) => restoreCopyUri(name),
    remove: (uri) => FileSystem.deleteAsync(uri, { idempotent: true }),
    ...asking,
  });
  if (resumed?.kind === 'offer') {
    useWhatsNewStore.getState().showPackOffer({
      carrier: resumed.carrier,
      entryId: resumed.entryId,
      pending: resumed.pending,
    });
  }
  return resumed;
}
