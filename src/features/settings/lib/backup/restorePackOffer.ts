/**
 * The rides a carrier keeps in packs beside a sealed record, offered once the record is restored.
 *
 * The record's seal holds the key the packs open with, so it is read from the record the restore
 * came from, with the platform key held for its key id. The athlete sees the ride count and size
 * before anything is fetched. An offer the carrier could not answer, one whose key was not
 * given, or a run stopped part way, stays owed and is picked up again.
 */

import { settings, type FfiSeal } from 'veloqrs';

import { backupKey } from './backupKey';
import {
  openSealedRecord,
  platformKey as deviceKey,
  type PlatformKeyOpener,
  type RecoveryKeyOpener,
} from '../platformKey';
import {
  SETTING_RIDES_RELEASED,
  deviceOwedLedger,
  type OwedPackLedger,
  type OwedParts,
} from './owedPackLedger';
import {
  findPackOffer,
  runPackRestore,
  type PackOffer,
  type PackRestoreEngine,
  type PackRestoreProgress,
  type PackRestoreSummary,
  type StagedFiles,
} from './packRestore';
import { restoreRefusal } from './restoreRefusal';
import { isMissingObject } from '../autobackup/backends/errors';
import type { BackupBackend } from '../autobackup/backends/types';
import { toHex } from '@/shared/format/hex';
import { writeSettingNow } from '@/shared/storage/settingsStorage';
import { plainPath } from '@/shared/native/plainPath';
import { queryClient } from '@/shared/query/QueryProvider';

export interface PackOfferEngine extends PackRestoreEngine {
  sealedKeyId(path: string): Promise<ArrayBuffer | undefined>;
  readRecordSeal(path: string, secret?: ArrayBuffer, platformKey?: ArrayBuffer): Promise<FfiSeal>;
}

type PackCarrier = Pick<BackupBackend, 'id' | 'listObjects' | 'fetchObject'>;
type RecordCarrier = PackCarrier &
  Pick<BackupBackend, 'download'> &
  Partial<Pick<BackupBackend, 'listBackups'>>;

const deviceOpener: PlatformKeyOpener = {
  open: (keyId, openers) => deviceKey.openSealedBackup(keyId, openers),
};

/** The recovery keys already held, which never ask: an owed resume runs without a tap. */
const heldKeysOnly: RecoveryKeyOpener = {
  openWithRecoveryKey: (keyId, open) => backupKey.openWithHeldRecoveryKey(keyId, open),
};

/** Whether this phone's own key or a held recovery key opens the key id. */
async function holdsAnyKey(keyId: string): Promise<boolean> {
  return (
    (await deviceKey.readPlatformKey(keyId)) !== undefined ||
    (await backupKey.holdsRecoveryKey(keyId))
  );
}

/**
 * Whether a resume already found that no held key opens this entry's record, and the phone's key
 * has not changed since. The phone's own recovery key is offered for any key id, so holding one
 * does not say it opens this record: only a refusal does.
 */
async function keyRefused(
  waiting: NonNullable<ReturnType<OwedPackLedger['read']>>
): Promise<boolean> {
  if (waiting.keyRefusedUnder === undefined) return false;
  // Reading the entry brings the held key id up to date.
  await backupKey.holdsRecoveryKey(waiting.keyId ?? '');
  return waiting.keyRefusedUnder === (backupKey.heldKeyId() ?? '');
}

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
 * plain or the carrier holds no pack or manifest. A key that is not opened, or a carrier that
 * cannot be reached, leaves the offer owed.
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
    if (!offer) return null;
    // Owed from the moment it is made, so closing the app before the answer does not lose it.
    // A hold from a pack run is kept as it is, since declining that one lets rides go.
    if (!owed.read()?.held) {
      owed.write({ carrierId: carrier.id, entryId, consented: false, ...keyIdOf(seal) });
    }
    return { seal, offer };
  } catch {
    // A hold from a pack run is kept, as the success branch keeps it.
    if (!owed.read()?.held) owed.write({ carrierId: carrier.id, entryId, consented: false });
    // empty-on-error: the key or the carrier did not answer, and the offer is owed until both do.
    return null;
  }
}

/** The ledger's key id field for a seal. */
function keyIdOf(seal: FfiSeal): { keyId: string } | Record<string, never> {
  return seal.keyId ? { keyId: toHex(seal.keyId) } : {};
}

/**
 * Clear an offer made beside a restored record that holds no pack run and was not agreed to: no
 * rides are let go, but it is no longer owed, so pack backups go on. Returns whether it cleared.
 */
export function clearUnheldOffer(owed: OwedPackLedger = deviceOwedLedger): boolean {
  const waiting = owed.read();
  if (!waiting || waiting.held || waiting.consented) return false;
  owed.write(null);
  return true;
}

/**
 * Decline the restore offered for a pack run held for rides the library lacks: the athlete lets
 * those rides go, so the engine counts them deleted and the run is no longer held. Returns whether
 * the rides were let go. An offer that holds no run is cleared and lets none go. The offer stays owed when the engine refuses the write.
 */
export function declineHeldPacks(owed: OwedPackLedger = deviceOwedLedger): boolean {
  const waiting = owed.read();
  if (clearUnheldOffer(owed)) return false;
  if (!waiting?.held || !waiting.keyId) return false;
  if (!writeSettingNow(SETTING_RIDES_RELEASED, waiting.keyId)) return false;
  owed.write(null);
  return true;
}

/** The destination an owed restore waits on, once its record's key is not held. */
export interface OwedRestoreAwaitingKey {
  carrierId: string;
}

/**
 * The owed restore that cannot resume because no held key opens its record, or null. Only a
 * known key id can be known missing, and a destination no longer set up holds nothing.
 */
export async function owedRestoreAwaitingKey<
  C extends Pick<RecordCarrier, 'id'> = Pick<RecordCarrier, 'id'>,
>(args: {
  carriers: C[];
  /** Whether a destination is still set up; defaults to every listed one. */
  isSetUp?: (carrier: C) => Promise<boolean>;
  owed?: OwedPackLedger;
  holdsKey?: (keyId: string) => Promise<boolean>;
}): Promise<OwedRestoreAwaitingKey | null> {
  const waiting = (args.owed ?? deviceOwedLedger).read();
  if (!waiting?.keyId) return null;
  const named = args.carriers.find((c) => c.id === waiting.carrierId);
  if (!named || !(await (args.isSetUp?.(named) ?? true))) return null;
  if (!(await keyRefused(waiting)) && (await (args.holdsKey ?? holdsAnyKey)(waiting.keyId))) {
    return null;
  }
  return { carrierId: waiting.carrierId };
}

/**
 * End the debt to a destination the athlete has removed. A hold from a pack run stays, since
 * only declining it lets those rides go and removing a destination is not that choice.
 */
export function clearOwedRestoreFor(
  carrierId: string,
  owed: OwedPackLedger = deviceOwedLedger
): void {
  const waiting = owed.read();
  if (waiting && waiting.carrierId === carrierId && !waiting.held) owed.write(null);
}

/**
 * Give up the owed restore: the athlete will not enter its key. A hold from a pack run lets its
 * rides go as declining it does, any other entry is cleared.
 */
export function discardOwedRestore(owed: OwedPackLedger = deviceOwedLedger): void {
  if (owed.read()?.held) declineHeldPacks(owed);
  else owed.write(null);
}

type PackRestoreProgressListener = (progress: PackRestoreProgress) => void;

interface InFlightRun {
  run: Promise<PackRestoreSummary>;
  listeners: Set<PackRestoreProgressListener>;
}

/** The one pack restore on this device, shared by every caller that accepts while it runs. */
let inFlight: InFlightRun | null = null;

/**
 * Run the offer the athlete accepted. Months the carrier did not reach, and an
 * activity or wellness object it did not answer for, stay owed.
 *
 * The consented entry is written before the first fetch, so a run the app is killed in is taken
 * up by the owed resume. A caller that accepts while a run is going gets that run's summary and
 * progress, not a second run beside it.
 */
export function acceptPackOffer(args: {
  engine: PackOfferEngine;
  carrier: PackCarrier;
  entryId: string;
  pending: PendingPackOffer;
  files?: StagedFiles;
  owed?: OwedPackLedger;
  onProgress?: PackRestoreProgressListener;
}): Promise<PackRestoreSummary> {
  if (inFlight) {
    if (args.onProgress) inFlight.listeners.add(args.onProgress);
    return inFlight.run;
  }
  const listeners = new Set<PackRestoreProgressListener>();
  if (args.onProgress) listeners.add(args.onProgress);
  const run = runAcceptedOffer({
    ...args,
    owed: args.owed ?? deviceOwedLedger,
    onProgress: (progress) => listeners.forEach((listener) => listener(progress)),
  }).finally(() => {
    inFlight = null;
  });
  inFlight = { run, listeners };
  return run;
}

async function runAcceptedOffer(args: {
  engine: PackOfferEngine;
  carrier: PackCarrier;
  entryId: string;
  pending: PendingPackOffer;
  files?: StagedFiles;
  owed: OwedPackLedger;
  onProgress: PackRestoreProgressListener;
}): Promise<PackRestoreSummary> {
  const { engine, carrier, entryId, pending, files, onProgress, owed } = args;
  const previous = owed.read();
  // Read before the first await, so a wipe while the run starts already counts as a move.
  const install = settings.engineInstall();
  const libraryMoved = (): boolean => {
    try {
      return settings.engineInstall() !== install;
    } catch {
      // A read that fails cannot say this is still the library the offer was made for.
      return true;
    }
  };
  // A run taken up again keeps what the last one left owed until this one says otherwise. Another
  // carrier's or record's parts are not this offer's, and parts the offer is not narrowed by would
  // leave months out of it.
  const kept =
    previous?.consented &&
    previous.parts &&
    previous.carrierId === carrier.id &&
    previous.entryId === entryId &&
    offerWithin(pending.offer, previous.parts)
      ? { parts: previous.parts }
      : {};
  owed.write({
    carrierId: carrier.id,
    entryId,
    consented: true,
    ...kept,
    ...keyIdOf(pending.seal),
  });
  let summary: PackRestoreSummary;
  try {
    summary = await runPackRestore(engine, carrier, pending.seal, pending.offer, {
      ...(files ? { files } : {}),
      onProgress,
      isCancelled: libraryMoved,
    });
  } catch (error) {
    // A run that throws is not left owed as consented: the entry it wrote is taken back, so a
    // failure that will not pass does not repeat on every sync.
    if (!libraryMoved()) owed.write(previous);
    throw error;
  }
  const owes =
    summary.owedMonths.length > 0 || summary.activity === 'owed' || summary.wellness === 'owed';
  // The wipe forgot the destination and the owed offer with it, so a run that outlived its library
  // writes neither back.
  if (!libraryMoved()) {
    owed.write(
      owes
        ? {
            carrierId: carrier.id,
            entryId,
            consented: true,
            parts: { months: summary.owedMonths, activity: summary.activity === 'owed' },
            ...keyIdOf(pending.seal),
          }
        : null
    );
  }
  // The packs stored rides after the record settled, so every read taken before them is stale.
  await queryClient.invalidateQueries();
  return summary;
}

/** Whether an offer asks for nothing beyond what the parts name. */
function offerWithin(offer: PackOffer, parts: OwedParts): boolean {
  return (
    offer.packs.every((pack) => parts.months.includes(pack.month)) &&
    (!offer.activity || parts.activity)
  );
}

/** The offer cut down to the parts the ledger names. */
function narrowedTo(offer: PackOffer, parts: OwedParts | undefined): PackOffer {
  if (!parts) return offer;
  const packs = offer.packs.filter((pack) => parts.months.includes(pack.month));
  const { activity, ...rest } = offer;
  return {
    ...rest,
    packs,
    rides: packs.reduce((total, pack) => total + pack.rides, 0),
    bytes: packs.reduce((total, pack) => total + pack.bytes, 0),
    ...(activity && parts.activity ? { activity } : {}),
  };
}

/** The offer cut down to what a run left owed: the months not reached, and the activity object. */
function owedPart(offer: PackOffer, summary: PackRestoreSummary): PackOffer {
  const packs = offer.packs.filter((pack) => summary.owedMonths.includes(pack.month));
  const { activity, ...rest } = offer;
  return {
    ...rest,
    packs,
    rides: packs.reduce((total, pack) => total + pack.rides, 0),
    bytes: packs.reduce((total, pack) => total + pack.bytes, 0),
    ...(activity && summary.activity === 'owed' ? { activity } : {}),
  };
}

/**
 * The owed offer once its carrier answers: asked again, or run when the athlete had agreed. A run
 * that agreed and was cut short is asked again for what it left.
 */
export type ResumedPackOffer =
  | { kind: 'offer'; carrier: PackCarrier; entryId: string; pending: PendingPackOffer }
  | { kind: 'summary'; summary: PackRestoreSummary };

/**
 * Pick up the owed offer. Null when nothing is owed, the carrier is not known, it or the record's
 * key still does not answer (the offer stays owed), or there is nothing to offer any more (the
 * debt is cleared).
 */
export async function resumeOwedPackOffer<C extends RecordCarrier = RecordCarrier>(args: {
  engine: PackOfferEngine;
  carriers: C[];
  /** Whether a destination is still set up; defaults to every listed one. */
  isSetUp?: (carrier: C) => Promise<boolean>;
  files?: StagedFiles;
  platformKey?: PlatformKeyOpener;
  /** Defaults to the keys already held, never asking. */
  recoveryKey?: RecoveryKeyOpener;
  /** Whether a key that opens this key id is held, checked before the record is downloaded. */
  holdsKey?: (keyId: string) => Promise<boolean>;
  owed?: OwedPackLedger;
  /** The athlete asked for this resume, so a record already refused for want of a key is tried. */
  retryRefused?: boolean;
  /** A local uri the record is downloaded to. */
  restoreCopy: (name: string) => Promise<string>;
  remove?: (uri: string) => Promise<void>;
  /** Set once the entry was repointed to another record, so a second miss ends the resume. */
  repointed?: boolean;
}): Promise<ResumedPackOffer | null> {
  const { engine, carriers, files, owed = deviceOwedLedger } = args;
  const waiting = owed.read();
  const carrier = waiting && carriers.find((c) => c.id === waiting.carrierId);
  if (!waiting) return null;
  if (!carrier || !(await (args.isSetUp?.(carrier) ?? true))) {
    // A destination the athlete has dropped can never answer, so the debt to it ends.
    if (!waiting.held) owed.write(null);
    return null;
  }
  // A record whose key is known and not held would only be downloaded to be refused.
  if (waiting.keyId && !args.retryRefused) {
    if (await keyRefused(waiting)) return null;
    if (!(await (args.holdsKey ?? holdsAnyKey)(waiting.keyId))) return null;
  }
  const uri = await args.restoreCopy(`pack-owed-${Date.now()}`);
  try {
    await carrier.download(waiting.entryId, uri);
    const seal = await sealOfRecord(
      engine,
      plainPath(uri),
      args.platformKey ?? deviceOpener,
      args.recoveryKey ?? heldKeysOnly
    );
    // A key opened it, so the record no longer waits on one.
    if (waiting.keyRefusedUnder !== undefined) {
      const { keyRefusedUnder: _refused, ...open } = waiting;
      owed.write(open);
    }
    const offer = seal ? await findPackOffer(engine, carrier, seal, files) : null;
    if (!seal || !offer) {
      owed.write(null);
      return null;
    }
    const pending = { seal, offer: narrowedTo(offer, waiting.parts) };
    if (!waiting.consented) return { kind: 'offer', carrier, entryId: waiting.entryId, pending };
    const summary = await acceptPackOffer({
      engine,
      carrier,
      entryId: waiting.entryId,
      pending,
      ...(files ? { files } : {}),
      owed,
    });
    const stillOwed = summary.owedMonths.length > 0 || summary.activity === 'owed';
    if (stillOwed) {
      return {
        kind: 'offer',
        carrier,
        entryId: waiting.entryId,
        pending: { seal, offer: owedPart(pending.offer, summary) },
      };
    }
    return { kind: 'summary', summary };
  } catch (error) {
    if (isMissingObject(error) && !args.repointed) {
      const next = await newestRecordOfKey(args, carrier, waiting);
      // An unreadable listing says nothing about the carrier, so the debt stays.
      if (next === 'unknown') return null;
      if (next) {
        owed.write({ ...waiting, entryId: next });
        return resumeOwedPackOffer({ ...args, repointed: true });
      }
      // A held entry stays so Let them go is still offered. Any other has nothing left to wait on.
      if (!waiting.held) owed.write(null);
      return null;
    }
    // Marked, so the card and the row ask for the key and no sync downloads the record again.
    if (restoreRefusal(error) === 'recoveryKeyNeeded') {
      await backupKey.holdsRecoveryKey(waiting.keyId ?? '');
      owed.write({ ...waiting, keyRefusedUnder: backupKey.heldKeyId() ?? '' });
    }
    // empty-on-error: the key or the carrier did not answer, and the offer stays for the next try.
    return null;
  } finally {
    await args.remove?.(uri).catch(() => {});
  }
}

/**
 * The newest record at the carrier, other than the one gone, under the key id the entry waits on.
 * Null when the carrier lists none or holds no such record, 'unknown' when it cannot be read.
 */
async function newestRecordOfKey(
  args: {
    engine: PackOfferEngine;
    restoreCopy: (name: string) => Promise<string>;
    remove?: (uri: string) => Promise<void>;
  },
  carrier: RecordCarrier,
  waiting: { entryId: string; keyId?: string }
): Promise<string | 'unknown' | null> {
  let listed: Awaited<ReturnType<BackupBackend['listBackups']>>;
  try {
    listed = (await carrier.listBackups?.()) ?? [];
  } catch {
    // empty-on-error: an unreadable listing leaves the entry for the next try.
    return 'unknown';
  }
  for (const entry of listed) {
    if (entry.id === waiting.entryId) continue;
    const uri = await args.restoreCopy(`pack-owed-${Date.now()}`);
    try {
      await carrier.download(entry.id, uri);
      const keyId = await args.engine.sealedKeyId(plainPath(uri));
      if (!waiting.keyId || (keyId && toHex(keyId) === waiting.keyId)) return entry.id;
    } catch {
      // A record that cannot be read is not the one to work from.
    } finally {
      await args.remove?.(uri).catch(() => {});
    }
  }
  return null;
}
