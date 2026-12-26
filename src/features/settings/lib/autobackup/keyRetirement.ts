/**
 * Removing a retired key's records and objects from the destinations.
 *
 * A change of key leaves the old key's sealed records and objects where they
 * were written. A destination is cleared of them only once the new key's set is
 * confirmed there: nothing is owed to it, it holds a record sealed under the
 * held key, every kind of object it holds of the retired key it also holds of
 * the held one, and the old manifest's activities are all covered: each is in
 * the new manifest or removed from this phone by this library's own record
 * of the removal, none is owing, has lost its original or was never recorded as
 * removed, and both manifests can be read. The old manifest opens under the
 * retired key's seal: the one the app kept when the change retired it, else the
 * seal a record of the retired key holds, read with the platform key still held
 * for it. The new one opens under the held key's seal. Only what carries the
 * retired key id is deleted. A record's key id is in its header, so each record
 * is fetched and read; an object's is in its name. A record of any other key id
 * is left, since it may be another library's. A failure leaves the destination
 * on the retired key's record and the next run carries on from what is left.
 */

import * as FileSystem from 'expo-file-system/legacy';
import type { FfiRideHolds, FfiSeal } from 'veloqrs';
import { debug } from '@/shared/debug/debug';
import { errorMessage } from '@/shared/format/errorMessage';
import { fromHex, toHex } from '@/shared/format/hex';
import { plainPath } from '@/shared/native/plainPath';
import { readBackCopyUri } from '@/shared/storage/cacheFiles';
import { isMissingObject } from './backends/errors';
import type { BackupCarrier } from './backends/types';
import {
  base32Lower,
  carrierOwesObjects,
  dropRetiredKey,
  holdsObjects,
  readRetiredKeys,
  recordSuperseded,
  strikeSuperseded,
  supersededOwed,
  type HoldReason,
  type RetirementHold,
  strikeRetiredDestination,
} from './ridePacks';

const log = debug.create('KeyRetirement');

/** The engine reads the removal makes, each given a plain path. */
export interface RetirementEngine {
  /** The key id in a sealed record file's header, or nothing when it has none. */
  sealedKeyId(path: string): Promise<ArrayBuffer | undefined>;
  /** The seal a sealed record file holds, opened here with a platform key. */
  readRecordSeal(path: string, secret?: ArrayBuffer, platformKey?: ArrayBuffer): Promise<FfiSeal>;
  /** The ride keys a sealed manifest file lists. Rejects when the seal does not open it. */
  readManifestRides(path: string, seal: FfiSeal): Promise<string[]>;
  /** Where each ride stands on this phone: gone from it, or held back. */
  rideHolds(keys: string[]): FfiRideHolds;
}

/** What the removal reads and acts through. */
export interface RetirementDeps extends RetirementOptions {
  heldKeyId: string | null;
  /** The held key's seal, which opens the new set; undefined holds every destination. */
  heldSeal: FfiSeal | undefined;
  carriers: readonly BackupCarrier[];
  engine: RetirementEngine;
  /** The platform key held for a key id, or undefined when none is. */
  readPlatformKey(keyId: string): Promise<Uint8Array | undefined>;
  /** Delete the platform key of a key id; false when the store could not. */
  removePlatformKey(keyId: string): Promise<boolean>;
  /** The seal the app kept when a change retired this key id, or undefined. Nothing seals under it. */
  readRetiredSeal(keyId: string): Promise<FfiSeal | undefined>;
  /** Forget every kept seal whose key id is no longer retired. */
  forgetRetiredSeals(stillRetired: (keyId: string) => boolean): Promise<void>;
  /** Whether the destination is now set up to a different place than it was. */
  retargeted(destination: string): boolean;
  scopes: { activity: boolean; wellness: boolean };
}

export type { HoldReason, RetirementHold };

/** What one removal pass left held. */
export interface RetirementReport {
  holds: RetirementHold[];
}

/** What the athlete chose, and what the new run supersedes. */
export interface RetirementOptions {
  /** Destinations whose comparison is struck: the old set goes once the new one is confirmed. */
  deleteAnyway?: { keyId: string; destination: string }[];
  /** Objects the new run's manifest no longer lists (`PackRun.removed`). */
  superseded?: string[];
}

/** The seals of the retired keys opened so far in one run, by key id hex. */
type RetiredSeals = Map<string, FfiSeal>;

/** The four kinds of object a key names, each by the prefix and suffix its name has. */
function objectPrefixes(keyIdHex: string) {
  const token = base32Lower(fromHex(keyIdHex));
  return {
    packs: `veloq-pack-${token}-`,
    manifest: `veloq-packs-${token}.`,
    wellness: `veloq-wellness-${token}.`,
    activity: `veloq-activity-${token}.`,
  };
}

type ObjectKind = keyof ReturnType<typeof objectPrefixes>;
const OBJECT_KINDS: ObjectKind[] = ['packs', 'manifest', 'wellness', 'activity'];

/**
 * What an earlier pass in this run of the app read, so a destination that stays
 * held is not fetched again on every sync. A record's name and size fix its
 * content, so its key id is read once. The seal a record of a retired key opens
 * is kept by key id, and the ride keys a manifest lists by its name and size.
 */
const knownKeyIds = new Map<string, string | null>();
const knownSeals = new Map<string, FfiSeal>();
const knownRides = new Map<string, string[]>();

/** Forget everything read so far, so the next pass reads the destinations afresh. */
export function resetRetirementReads(): void {
  knownKeyIds.clear();
  knownSeals.clear();
  knownRides.clear();
}

/**
 * A destination's records, by the key id each carries. A record that cannot be
 * read as sealed is not listed. A record is fetched once; the first record of
 * the retired key gives its seal, opened with the platform key still held for it.
 */
async function recordsByKey(
  carrier: BackupCarrier,
  keyIdHex: string,
  deps: RetirementDeps,
  seals: RetiredSeals
) {
  const byKey = new Map<string, string[]>();
  const sealKey = `${carrier.id}\0${keyIdHex}`;
  const known = knownSeals.get(sealKey);
  if (!seals.has(keyIdHex) && known !== undefined) seals.set(keyIdHex, known);
  for (const entry of await carrier.listBackups()) {
    if (!entry.sealed) continue;
    const readKey = `${carrier.id}\0${entry.id}\0${entry.sizeBytes}`;
    let keyId: string | null = null;
    let copy: string | null = null;
    try {
      if (knownKeyIds.has(readKey)) {
        keyId = knownKeyIds.get(readKey) ?? null;
      } else {
        copy = await readBackCopyUri(`retire-${carrier.id}-${entry.id}`);
        try {
          await carrier.download(entry.id, copy);
        } catch (error) {
          // A record the destination no longer holds is not one to clear.
          if (isMissingObject(error)) continue;
          throw error;
        }
        try {
          const bytes = await deps.engine.sealedKeyId(plainPath(copy));
          keyId = bytes ? toHex(bytes) : null;
        } catch {
          // An unreadable header is not a record of ours.
        }
        knownKeyIds.set(readKey, keyId);
      }
      if (keyId) byKey.set(keyId, [...(byKey.get(keyId) ?? []), entry.id]);
      if (keyId === keyIdHex && !seals.has(keyIdHex)) {
        if (copy === null) {
          copy = await readBackCopyUri(`retire-${carrier.id}-${entry.id}`);
          await carrier.download(entry.id, copy);
        }
        const seal = await openRetiredSeal(copy, keyIdHex, deps);
        if (seal) {
          seals.set(keyIdHex, seal);
          knownSeals.set(sealKey, seal);
        }
      }
    } finally {
      if (copy !== null) await FileSystem.deleteAsync(copy, { idempotent: true }).catch(() => {});
    }
  }
  return byKey;
}

/**
 * The retired key's seal: the one kept at the change, else the one a record of
 * the retired key holds, opened with the platform key. Null when neither is held.
 */
async function openRetiredSeal(
  copy: string,
  keyIdHex: string,
  deps: RetirementDeps
): Promise<FfiSeal | null> {
  const kept = await deps.readRetiredSeal(keyIdHex);
  if (kept && toHex(kept.keyId) === keyIdHex) return kept;
  const key = await deps.readPlatformKey(keyIdHex);
  if (!key) return null;
  try {
    return await deps.engine.readRecordSeal(
      plainPath(copy),
      undefined,
      Uint8Array.from(key).buffer
    );
  } catch (error) {
    log.warn('The platform key did not open a record of the retired key:', errorMessage(error));
    return null;
  }
}

/** The ride keys the manifests `names` list together, or null when one is not read. */
async function manifestRides(
  carrier: BackupCarrier,
  names: string[],
  seal: FfiSeal | undefined,
  engine: RetirementEngine
): Promise<Set<string> | null> {
  if (!seal) return null;
  const rides = new Set<string>();
  const sizes = new Map(
    (await carrier.listObjects('veloq-')).map((object) => [object.name, object.sizeBytes])
  );
  for (const name of names) {
    const readKey = `${carrier.id}\0${name}\0${sizes.get(name) ?? ''}\0${toHex(seal.keyId)}`;
    const known = sizes.has(name) ? knownRides.get(readKey) : undefined;
    if (known) {
      for (const ride of known) rides.add(ride);
      continue;
    }
    const copy = await readBackCopyUri(`retire-${carrier.id}-${name}`);
    try {
      await carrier.fetchObject(name, copy);
      const listed = await engine.readManifestRides(plainPath(copy), seal);
      if (sizes.has(name)) knownRides.set(readKey, listed);
      for (const ride of listed) rides.add(ride);
    } catch (error) {
      log.warn(`Reading ${name} at ${carrier.id} failed:`, errorMessage(error));
      return null;
    } finally {
      await FileSystem.deleteAsync(copy, { idempotent: true }).catch(() => {});
    }
  }
  return rides;
}

async function objectsOf(carrier: BackupCarrier, keyIdHex: string) {
  const prefixes = objectPrefixes(keyIdHex);
  const found = {} as Record<ObjectKind, string[]>;
  for (const kind of OBJECT_KINDS) {
    found[kind] = (await carrier.listObjects(prefixes[kind])).map((object) => object.name);
  }
  return found;
}

/**
 * Whether the new set is whole at the destination: a record under the held key
 * is there, nothing is owed it, and each kind of object it holds of the retired
 * key it holds of the held one as well. A scope that is off has no new object
 * to stand in for the old one, so that old object keeps the destination.
 */
function newSetConfirmed(
  carrier: BackupCarrier,
  records: Map<string, string[]>,
  heldObjects: Record<ObjectKind, string[]>,
  oldObjects: Record<ObjectKind, string[]>,
  heldKeyId: string
): boolean {
  if (carrierOwesObjects(carrier.id)) return false;
  if (!records.has(heldKeyId)) return false;
  return OBJECT_KINDS.every(
    (kind) => oldObjects[kind].length === 0 || kind === 'packs' || heldObjects[kind].length > 0
  );
}

/**
 * What holds a destination, or null when the old manifest's activities are
 * covered by the new one. An old manifest that is absent has nothing to
 * compare; one that cannot be read, or a new one that cannot, holds it.
 */
async function coverageHold(
  carrier: BackupCarrier,
  oldObjects: Record<ObjectKind, string[]>,
  heldObjects: Record<ObjectKind, string[]>,
  oldSeal: FfiSeal | undefined,
  deps: RetirementDeps
): Promise<{ reason: HoldReason; count: number } | null> {
  if (oldObjects.manifest.length === 0) return null;
  const [oldRides, newRides] = await Promise.all([
    manifestRides(carrier, oldObjects.manifest, oldSeal, deps.engine),
    manifestRides(carrier, heldObjects.manifest, deps.heldSeal, deps.engine),
  ]);
  if (!oldRides || !newRides) {
    log.warn(`Keeping the retired key at ${carrier.id}: a manifest there could not be read`);
    return { reason: 'unreadable', count: 0 };
  }
  const holds = deps.engine.rideHolds([...oldRides]);
  if (holds.heldBack.length > 0) {
    log.warn(`Keeping the retired key at ${carrier.id}: an activity is owing or lost its original`);
    return { reason: 'owing', count: holds.heldBack.length };
  }
  const gone = new Set(holds.gone);
  let missing = 0;
  for (const ride of oldRides) {
    if (!gone.has(ride) && !newRides.has(ride)) missing += 1;
  }
  if (missing === 0) return null;
  log.warn(
    `Keeping the retired key at ${carrier.id}: ${missing} activities are not in the new set`
  );
  return { reason: 'missing', count: missing };
}

/** The outcome at one destination: cleared, or held with what holds it, or kept for another reason. */
type Clearance = { cleared: boolean; hold?: Omit<RetirementHold, 'keyId' | 'destination'> };

/** Remove the retired key from one destination. `strikeComparison` skips the activity check. */
async function clearDestination(
  carrier: BackupCarrier,
  keyIdHex: string,
  deps: RetirementDeps,
  heldKeyId: string,
  seals: RetiredSeals,
  strikeComparison: boolean
): Promise<Clearance> {
  const records = await recordsByKey(carrier, keyIdHex, deps, seals);
  const [heldObjects, oldObjects] = await Promise.all([
    objectsOf(carrier, heldKeyId),
    objectsOf(carrier, keyIdHex),
  ]);
  if (!newSetConfirmed(carrier, records, heldObjects, oldObjects, heldKeyId)) {
    return { cleared: false };
  }
  const oldRecords = records.get(keyIdHex) ?? [];
  // With no record of the retired key left here nothing at this destination
  // opens its objects: a removal that passed this check took the records first.
  if (oldRecords.length > 0 && !strikeComparison) {
    const hold = await coverageHold(carrier, oldObjects, heldObjects, seals.get(keyIdHex), deps);
    if (hold) return { cleared: false, hold };
  }
  const names = OBJECT_KINDS.flatMap((kind) => oldObjects[kind]);
  if (
    (oldRecords.length > 0 && !carrier.deleteBackup) ||
    (names.length > 0 && !carrier.deleteObject)
  ) {
    return { cleared: false };
  }
  // Records first: each carries the wraps of its time, and the objects it opens are unreadable without it.
  for (const id of oldRecords) await carrier.deleteBackup?.(id);
  for (const name of names) await carrier.deleteObject?.(name);
  const after = await objectsOf(carrier, keyIdHex);
  return { cleared: OBJECT_KINDS.every((kind) => after[kind].length === 0) };
}

/**
 * Delete the objects the new run supersedes from a destination whose new set
 * is confirmed: nothing is owed it and it holds the held key's manifest.
 */
async function removeSuperseded(carrier: BackupCarrier, heldKeyId: string): Promise<void> {
  const names = supersededOwed(carrier.id);
  if (names.length === 0 || !carrier.deleteObject || carrierOwesObjects(carrier.id)) return;
  const prefixes = objectPrefixes(heldKeyId);
  // Only the held key's own objects leave here. A retired key's objects leave through
  // clearDestination alone, after its coverage check, so a name of one is struck unremoved.
  const own = names.filter((name) => OBJECT_KINDS.some((kind) => name.startsWith(prefixes[kind])));
  strikeSuperseded(
    carrier.id,
    names.filter((name) => !own.includes(name))
  );
  if (own.length === 0) return;
  const heldManifest = prefixes.manifest;
  if ((await carrier.listObjects(heldManifest)).length === 0) return;
  const there = new Set((await carrier.listObjects('veloq-')).map((object) => object.name));
  for (const name of own) {
    if (there.has(name)) await carrier.deleteObject(name);
    strikeSuperseded(carrier.id, [name]);
  }
}

/**
 * The seal of the retired key at one destination, or null when the destination
 * holds no record of it or neither the kept seal nor a platform key opens it.
 */
export async function retiredSealAt(
  deps: RetirementDeps,
  keyIdHex: string,
  destination: string
): Promise<FfiSeal | null> {
  const carrier = deps.carriers.find((c) => c.id === destination);
  if (!carrier || !(await carrier.isAvailable())) return null;
  const seals: RetiredSeals = new Map();
  await recordsByKey(carrier, keyIdHex, deps, seals);
  return seals.get(keyIdHex) ?? null;
}

/**
 * For each retired key id, remove its records and objects from every destination
 * still named under it whose new set is confirmed, then remove the platform key
 * and the kept seal once no destination is left. A destination that is off or
 * set up to another place is struck without a delete, but one whose setup is still unread is left on the
 * record. Returns what still holds each destination. Never throws: a failure leaves what remains
 * on the record for the next run.
 */
export async function removeRetiredKeySets(deps: RetirementDeps): Promise<RetirementReport> {
  const { heldKeyId } = deps;
  const report: RetirementReport = { holds: [] };
  if (heldKeyId === null) return report;
  const anyway = (keyId: string, id: string) =>
    (deps.deleteAnyway ?? []).some((c) => c.keyId === keyId && c.destination === id);
  const retired = readRetiredKeys(heldKeyId);
  const seals: RetiredSeals = new Map();
  for (const [keyIdHex, destinations] of Object.entries(retired)) {
    for (const id of destinations) {
      const carrier = deps.carriers.find((c) => c.id === id);
      try {
        // An unread destination is not an absent one: its setup is still to be read, so it
        // stays on the record and the platform key that opens its copies stays too.
        if (carrier?.unread?.()) continue;
        const reachable =
          carrier !== undefined &&
          holdsObjects(carrier) &&
          !deps.retargeted(id) &&
          (await carrier.isAvailable());
        if (!reachable) {
          strikeRetiredDestination(keyIdHex, id);
        } else {
          const outcome = await clearDestination(
            carrier,
            keyIdHex,
            deps,
            heldKeyId,
            seals,
            anyway(keyIdHex, id)
          );
          if (outcome.cleared) strikeRetiredDestination(keyIdHex, id);
          else if (outcome.hold)
            report.holds.push({ keyId: keyIdHex, destination: id, ...outcome.hold });
        }
      } catch (error) {
        log.warn(`Removing the retired key from ${id} failed:`, errorMessage(error));
      }
    }
    if ((readRetiredKeys(heldKeyId)[keyIdHex] ?? []).length > 0) continue;
    if (await deps.removePlatformKey(keyIdHex)) dropRetiredKey(keyIdHex);
  }
  try {
    // Also takes a seal whose record went another way, such as a restore of the settings.
    await deps.forgetRetiredSeals((keyId) => keyId in readRetiredKeys(heldKeyId));
  } catch (error) {
    log.warn('Forgetting the retired seals failed:', errorMessage(error));
  }
  recordSuperseded(
    deps.carriers.filter(holdsObjects).map((carrier) => carrier.id),
    deps.superseded ?? []
  );
  for (const carrier of deps.carriers) {
    try {
      if (report.holds.some((hold) => hold.destination === carrier.id)) continue;
      if (holdsObjects(carrier) && !deps.retargeted(carrier.id) && (await carrier.isAvailable())) {
        await removeSuperseded(carrier, heldKeyId);
      }
    } catch (error) {
      log.warn(`Removing superseded objects from ${carrier.id} failed:`, errorMessage(error));
    }
  }
  return report;
}
