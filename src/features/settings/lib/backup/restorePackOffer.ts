/**
 * The rides a carrier keeps in packs beside a sealed record, offered once the record is restored.
 *
 * The record's seal holds the key the packs open with, so it is read from the record the restore
 * came from, with the platform key held for its key id. The athlete sees the ride count and size
 * before anything is fetched. An offer the carrier could not answer, one whose key was not
 * given, or a run stopped part way, stays owed and is picked up again.
 */

import type { FfiSeal } from 'veloqrs';

import { backupKey } from './backupKey';
import {
  openSealedRecord,
  platformKey as deviceKey,
  type PlatformKeyOpener,
  type RecoveryKeyOpener,
} from '../platformKey';
import { deviceOwedLedger, type OwedPackLedger } from './owedPackLedger';
import {
  findPackOffer,
  runPackRestore,
  type PackOffer,
  type PackRestoreEngine,
  type PackRestoreProgress,
  type PackRestoreSummary,
  type StagedFiles,
} from './packRestore';
import type { BackupBackend } from '../autobackup/backends/types';
import { plainPath } from '@/shared/native/plainPath';
import { queryClient } from '@/shared/query/QueryProvider';

export interface PackOfferEngine extends PackRestoreEngine {
  sealedKeyId(path: string): Promise<ArrayBuffer | undefined>;
  readRecordSeal(path: string, secret?: ArrayBuffer, platformKey?: ArrayBuffer): Promise<FfiSeal>;
}

type PackCarrier = Pick<BackupBackend, 'id' | 'listObjects' | 'fetchObject'>;
type RecordCarrier = PackCarrier & Pick<BackupBackend, 'download'>;

const deviceOpener: PlatformKeyOpener = {
  open: (keyId, openers) => deviceKey.openSealedBackup(keyId, openers),
};

/** An offer the athlete has yet to answer, with the key it opens under. */
export interface PendingPackOffer {
  seal: FfiSeal;
  offer: PackOffer;
}

/**
 * The seal of a sealed record at `path`, or undefined for a plain one. Rejects when the key is
 * not opened, which says nothing about the packs, so a caller must not take it for none.
 */
async function sealOfRecord(
  engine: PackOfferEngine,
  path: string,
  opener: PlatformKeyOpener,
  recovery: RecoveryKeyOpener
): Promise<FfiSeal | undefined> {
  const keyId = await engine.sealedKeyId(path);
  return openSealedRecord(
    keyId,
    { platformKey: opener, recovery },
    {
      plain: async () => undefined,
      withPlatformKey: (key) => engine.readRecordSeal(path, undefined, key),
      withSecret: (secret) => engine.readRecordSeal(path, secret),
    }
  );
}

/**
 * The offer the carrier makes for the sealed record at `recordPath`, or null when the record is
 * plain or the carrier holds no manifest. A key that is not opened, or a carrier that cannot be
 * reached, leaves the offer owed.
 */
export async function offerRestoredPacks(args: {
  engine: PackOfferEngine;
  carrier: PackCarrier;
  entryId: string;
  recordPath: string;
  files?: StagedFiles;
  platformKey?: PlatformKeyOpener;
  recoveryKey?: RecoveryKeyOpener;
  owed?: OwedPackLedger;
}): Promise<PendingPackOffer | null> {
  const { engine, carrier, entryId, recordPath, files, owed = deviceOwedLedger } = args;
  try {
    const seal = await sealOfRecord(
      engine,
      recordPath,
      args.platformKey ?? deviceOpener,
      args.recoveryKey ?? backupKey
    );
    if (!seal) return null;
    const offer = await findPackOffer(engine, carrier, seal, files);
    return offer ? { seal, offer } : null;
  } catch {
    owed.write({ carrierId: carrier.id, entryId, consented: false });
    // empty-on-error: the key or the carrier did not answer, and the offer is owed until both do.
    return null;
  }
}

/**
 * Run the offer the athlete accepted. Months the carrier did not reach, and an
 * activity object it did not answer for, stay owed.
 */
export async function acceptPackOffer(args: {
  engine: PackOfferEngine;
  carrier: PackCarrier;
  entryId: string;
  pending: PendingPackOffer;
  files?: StagedFiles;
  owed?: OwedPackLedger;
  onProgress?: (progress: PackRestoreProgress) => void;
}): Promise<PackRestoreSummary> {
  const { engine, carrier, entryId, pending, files, onProgress, owed = deviceOwedLedger } = args;
  const summary = await runPackRestore(engine, carrier, pending.seal, pending.offer, {
    ...(files ? { files } : {}),
    ...(onProgress ? { onProgress } : {}),
  });
  // The packs stored rides after the record settled, so every read taken before them is stale.
  await queryClient.invalidateQueries();
  const owes = summary.owedMonths.length > 0 || summary.activity === 'owed';
  owed.write(owes ? { carrierId: carrier.id, entryId, consented: true } : null);
  return summary;
}

/** The owed offer once its carrier answers: asked again, or run when the athlete had agreed. */
export type ResumedPackOffer =
  | { kind: 'offer'; carrier: PackCarrier; entryId: string; pending: PendingPackOffer }
  | { kind: 'summary'; summary: PackRestoreSummary };

/**
 * Pick up the owed offer. Null when nothing is owed, the carrier is not known, it or the record's
 * key still does not answer (the offer stays owed), or there is nothing to offer any more (the
 * debt is cleared).
 */
export async function resumeOwedPackOffer(args: {
  engine: PackOfferEngine;
  carriers: RecordCarrier[];
  files?: StagedFiles;
  platformKey?: PlatformKeyOpener;
  recoveryKey?: RecoveryKeyOpener;
  owed?: OwedPackLedger;
  /** A local uri the record is downloaded to. */
  restoreCopy: (name: string) => Promise<string>;
  remove?: (uri: string) => Promise<void>;
}): Promise<ResumedPackOffer | null> {
  const { engine, carriers, files, owed = deviceOwedLedger } = args;
  const waiting = owed.read();
  const carrier = waiting && carriers.find((c) => c.id === waiting.carrierId);
  if (!waiting || !carrier) return null;
  const uri = await args.restoreCopy(`pack-owed-${Date.now()}`);
  try {
    await carrier.download(waiting.entryId, uri);
    const seal = await sealOfRecord(
      engine,
      plainPath(uri),
      args.platformKey ?? deviceOpener,
      args.recoveryKey ?? backupKey
    );
    const offer = seal ? await findPackOffer(engine, carrier, seal, files) : null;
    if (!seal || !offer) {
      owed.write(null);
      return null;
    }
    const pending = { seal, offer };
    if (!waiting.consented) return { kind: 'offer', carrier, entryId: waiting.entryId, pending };
    const summary = await acceptPackOffer({
      engine,
      carrier,
      entryId: waiting.entryId,
      pending,
      ...(files ? { files } : {}),
      owed,
    });
    return { kind: 'summary', summary };
  } catch {
    // empty-on-error: the key or the carrier did not answer, and the offer stays for the next try.
    return null;
  } finally {
    await args.remove?.(uri).catch(() => {});
  }
}
