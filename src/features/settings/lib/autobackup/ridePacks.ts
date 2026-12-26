/**
 * Carrying the month packs, the manifest and the wellness object the engine
 * stages beside the record.
 *
 * The record decides whether a backup is safe, so a run writes, carries and
 * stamps it first. Only then does the engine stage one sealed pack per changed
 * month and the manifest, and each staged object goes to every carrier that
 * took the record, the manifest last. An object a carrier did not take is owed
 * to it and sent alone on a later trigger, from the staged file, which stays
 * until no carrier owes it. The engine reads that owed list: an object a
 * carrier owes is not staged again, and one no carrier owes that a reached
 * carrier never took is, so an app ended mid-carry loses nothing. Each pack a
 * carrier takes is reported with the carriers that took it and those that
 * missed it, because the backup status counts what each destination holds, and
 * counts a month for the library only once every carrier the run reached has it.
 * Before the months are sealed, the run reads which rides each carrier's
 * manifest lists, and the engine refuses a run that would replace them with a
 * set leaving one out that this library has no record of deleting.
 */

import * as FileSystem from 'expo-file-system/legacy';
import { File } from 'expo-file-system';
import { FfiDestinationStep, settings, type FfiSeal, type FfiSourceKind } from 'veloqrs';
import { debug } from '@/shared/debug/debug';
import { errorMessage } from '@/shared/format/errorMessage';
import { fromHex } from '@/shared/format/hex';
import { engineErrorMessage } from '@/shared/native/engineError';
import { getEngine } from '@/shared/native/engine';
import { excludeFromBackup } from '@/shared/native/backupExclusion';
import { HEAD_BYTES, hasMagic } from '@/features/settings/lib/backup/backupFileKind';
import { plainPath } from '@/shared/native/plainPath';
import { readBackCopyUri } from '@/shared/storage/cacheFiles';
import type { BackupCarrier } from './backends/types';
import { writeSettingNow } from '@/shared/storage/settingsStorage';

const log = debug.create('RidePacks');

/** The objects each carrier is owed, as JSON keyed by carrier id. */
const SETTING_OWED_OBJECTS = '__backup_owed_objects';

/**
 * The object names each destination must still lose, as JSON keyed by carrier id. The engine
 * reports a superseded name once, so the name is kept here until a delete is confirmed.
 */
const SETTING_SUPERSEDED_OBJECTS = '__backup_superseded_objects';

/** The retired key ids, as JSON: each id in hex with the destination ids set up then. */
const SETTING_RETIRED_KEYS = '__backup_retired_keys';

/** The destinations the athlete chose Delete anyway for, as JSON: `{ keyId, destination }` entries. */
const SETTING_DELETE_ANYWAY = '__backup_delete_anyway';

/** What the last removal pass left held, as JSON, so the screens read it without running one. */
const SETTING_RETIREMENT_HOLDS = '__backup_retirement_holds';

const STAGING_DIRECTORY = 'veloq-ride-packs';

/** The directory the engine stages packs in, with its trailing slash, or null. */
export function ridePackStagingUri(): string | null {
  const docDir = FileSystem.documentDirectory;
  return docDir ? `${docDir}${STAGING_DIRECTORY}/` : null;
}

/** The objects one carrier is owed: month packs, and the manifest that lists them. */
interface OwedObjects {
  packs: string[];
  manifest: string | null;
}

type OwedByCarrier = Record<string, OwedObjects>;

function readOwed(): OwedByCarrier {
  const raw = settings.getSetting(SETTING_OWED_OBJECTS);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, Partial<OwedObjects>>;
    const owed: OwedByCarrier = {};
    for (const [id, value] of Object.entries(parsed ?? {})) {
      const packs = Array.isArray(value?.packs)
        ? value.packs.filter((n): n is string => typeof n === 'string')
        : [];
      const manifest = typeof value?.manifest === 'string' ? value.manifest : null;
      if (packs.length > 0 || manifest) owed[id] = { packs, manifest };
    }
    return owed;
  } catch {
    return {};
  }
}

function writeOwed(owed: OwedByCarrier): void {
  const value = Object.keys(owed).length === 0 ? '' : JSON.stringify(owed);
  if ((settings.getSetting(SETTING_OWED_OBJECTS) ?? '') === value) return;
  writeSettingNow(SETTING_OWED_OBJECTS, value);
}

/**
 * Whether a carrier may hold ride packs and the wellness object: it has a
 * `putObject` and takes a backup with both scopes on. Veloq's iCloud container
 * takes the metadata record alone, so no object reaches it whatever list the
 * object is in.
 */
export function holdsObjects(carrier: BackupCarrier): boolean {
  return carrier.putObject !== undefined && carrier.takes({ activity: true, wellness: true });
}

/**
 * Whether the engine holds a health platform's backup notice as owed for
 * `outside` destinations. An engine that cannot answer holds objects back.
 */
function healthNoticeOwed(outside: number): boolean {
  if (outside === 0) return false;
  try {
    return settings.healthBackupNoticeOwed(outside, undefined).length > 0;
  } catch (error) {
    log.warn('Reading the health backup notice failed:', errorMessage(error));
    return true;
  }
}

/** Record that the athlete accepted the backup notice for a health platform, then the held objects may be carried. */
export function acceptHealthBackupNotice(kind: FfiSourceKind): void {
  settings.acceptHealthBackupNotice(kind);
}

/** The carrier ids that still owe objects, for the triggers that retry them. */
export function carriersOwedObjects(): string[] {
  return Object.keys(readOwed());
}

/** Whether a carrier is still owed any object. */
export function carrierOwesObjects(id: string): boolean {
  return id in readOwed();
}

function readSuperseded(): Record<string, string[]> {
  const raw = settings.getSetting(SETTING_SUPERSEDED_OBJECTS);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const kept: Record<string, string[]> = {};
    for (const [id, names] of Object.entries(parsed ?? {})) {
      const own = Array.isArray(names)
        ? names.filter((n): n is string => typeof n === 'string')
        : [];
      if (own.length > 0) kept[id] = own;
    }
    return kept;
  } catch {
    return {};
  }
}

function writeSuperseded(all: Record<string, string[]>): void {
  const value = Object.keys(all).length === 0 ? '' : JSON.stringify(all);
  if ((settings.getSetting(SETTING_SUPERSEDED_OBJECTS) ?? '') === value) return;
  writeSettingNow(SETTING_SUPERSEDED_OBJECTS, value);
}

/** The names a destination must still lose, which no run has yet confirmed deleted there. */
export function supersededOwed(carrierId: string): string[] {
  return readSuperseded()[carrierId] ?? [];
}

/** Put names on record for each destination, before any removal is tried. */
export function recordSuperseded(carrierIds: readonly string[], names: readonly string[]): void {
  if (names.length === 0 || carrierIds.length === 0) return;
  const all = readSuperseded();
  for (const id of carrierIds) all[id] = [...new Set([...(all[id] ?? []), ...names])];
  writeSuperseded(all);
}

/** Strike names from a destination's record once each is confirmed gone or never to be deleted. */
export function strikeSuperseded(carrierId: string, names: readonly string[]): void {
  if (names.length === 0) return;
  const all = readSuperseded();
  const kept = (all[carrierId] ?? []).filter((name) => !names.includes(name));
  if (kept.length > 0) all[carrierId] = kept;
  else delete all[carrierId];
  writeSuperseded(all);
}

/** Forget every owed object and retired key id, as the wipe forgets the carriers. */
export function forgetOwedObjects(): void {
  settings.deleteSetting(SETTING_SUPERSEDED_OBJECTS);
  settings.deleteSetting(SETTING_OWED_OBJECTS);
  settings.deleteSetting(SETTING_RETIRED_KEYS);
  settings.deleteSetting(SETTING_DELETE_ANYWAY);
  settings.deleteSetting(SETTING_RETIREMENT_HOLDS);
}

/** The prefix of the wellness object's name, which the engine names by key. */
const WELLNESS_OBJECT_PREFIX = 'veloq-wellness-';

/**
 * Forget what carriers are owed for a scope the athlete has turned off, and
 * delete the staged files nothing else is owed. Activity data owns every
 * object but the wellness one, the manifest included. A carrier that holds no
 * objects is owed none. What a destination already holds stays there, since
 * nothing is deleted on a carrier.
 */
export async function forgetOwedObjectsOutside(
  scopes: { activity: boolean; wellness: boolean },
  carriers: readonly BackupCarrier[]
): Promise<void> {
  const refusing = new Set(carriers.filter((c) => !holdsObjects(c)).map((c) => c.id));
  const owed = readOwed();
  // A destination the athlete removed is owed nothing, and its files would stay staged.
  const known = new Set(carriers.map((c) => c.id));
  for (const id of Object.keys(owed)) if (!known.has(id)) refusing.add(id);
  if (scopes.activity && scopes.wellness && refusing.size === 0) return;
  const next: OwedByCarrier = {};
  const dropped: string[] = [];
  for (const [id, entry] of Object.entries(owed)) {
    if (refusing.has(id)) {
      dropped.push(...entry.packs);
      if (entry.manifest) dropped.push(entry.manifest);
      continue;
    }
    const packs = entry.packs.filter((name) => {
      const keep = name.startsWith(WELLNESS_OBJECT_PREFIX) ? scopes.wellness : scopes.activity;
      if (!keep) dropped.push(name);
      return keep;
    });
    const manifest = scopes.activity ? entry.manifest : null;
    if (entry.manifest && !manifest) dropped.push(entry.manifest);
    if (packs.length > 0 || manifest) next[id] = { packs, manifest };
  }
  if (dropped.length === 0) return;
  writeOwed(next);
  const dir = ridePackStagingUri();
  if (dir) await deleteUnowed(dir, dropped, next);
}

const BASE32_LOWER = 'abcdefghijklmnopqrstuvwxyz234567';

/** Lowercase RFC 4648 base32 with no padding, the form an object name carries a key id in. */
export function base32Lower(bytes: Uint8Array): string {
  let out = '';
  let buffer = 0;
  let bits = 0;
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += BASE32_LOWER[(buffer >> bits) & 31];
    }
    buffer &= (1 << bits) - 1;
  }
  if (bits > 0) out += BASE32_LOWER[(buffer << (5 - bits)) & 31];
  return out;
}

/**
 * Forget every object owed whose name carries `keyIdHex`, and delete the staged
 * files nothing else is owed. A key that is retired sends nothing more, so what
 * was sealed under it is not carried after the change.
 */
export async function dropOwedUnderKey(keyIdHex: string): Promise<void> {
  const token = `-${base32Lower(fromHex(keyIdHex))}`;
  const named = (name: string) => name.includes(token);
  const owed = readOwed();
  const next: OwedByCarrier = {};
  const dropped: string[] = [];
  for (const [id, entry] of Object.entries(owed)) {
    const packs = entry.packs.filter((name) => {
      if (named(name)) dropped.push(name);
      return !named(name);
    });
    const manifest = entry.manifest && named(entry.manifest) ? null : entry.manifest;
    if (entry.manifest && !manifest) dropped.push(entry.manifest);
    if (packs.length > 0 || manifest) next[id] = { packs, manifest };
  }
  if (dropped.length === 0) return;
  writeOwed(next);
  const dir = ridePackStagingUri();
  if (dir) await deleteUnowed(dir, dropped, next);
}

type Retired = Record<string, string[]>;

function parseRetired(raw: string | null | undefined): Retired {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const retired: Retired = {};
    for (const [keyId, ids] of Object.entries(parsed ?? {})) {
      if (Array.isArray(ids)) {
        retired[keyId] = ids.filter((id): id is string => typeof id === 'string');
      }
    }
    return retired;
  } catch {
    return {};
  }
}

/**
 * The retired key ids with their destinations. An id equal to `heldKeyId` was
 * recorded by a change that never wrote its entry, so it is not retired and
 * is dropped here.
 */
export function readRetiredKeys(heldKeyId: string | null): Retired {
  const retired = parseRetired(settings.getSetting(SETTING_RETIRED_KEYS));
  if (heldKeyId !== null && heldKeyId in retired) {
    delete retired[heldKeyId];
    writeSettingNow(
      SETTING_RETIRED_KEYS,
      Object.keys(retired).length === 0 ? '' : JSON.stringify(retired)
    );
  }
  return retired;
}

/**
 * Retire the key a change replaces: on record with every destination in
 * `carriers` that holds objects and is set up now, and nothing sealed under it
 * left owed or staged.
 */
export async function retireBackupKey(
  keyIdHex: string,
  carriers: readonly BackupCarrier[]
): Promise<void> {
  const destinations: string[] = [];
  for (const carrier of carriers) {
    if (!holdsObjects(carrier)) continue;
    // A carrier whose setup is still unread may hold copies, so it goes on the record.
    if (carrier.unread?.()) {
      destinations.push(carrier.id);
      continue;
    }
    // empty-on-error: a carrier that cannot say it is set up is left off the record.
    if (await carrier.isAvailable().catch(() => false)) destinations.push(carrier.id);
  }
  const retired = parseRetired(settings.getSetting(SETTING_RETIRED_KEYS));
  retired[keyIdHex] = [...new Set([...(retired[keyIdHex] ?? []), ...destinations])];
  writeSettingNow(SETTING_RETIRED_KEYS, JSON.stringify(retired));
  await dropOwedUnderKey(keyIdHex);
}

function writeRetired(retired: Retired): void {
  writeSettingNow(
    SETTING_RETIRED_KEYS,
    Object.keys(retired).length === 0 ? '' : JSON.stringify(retired)
  );
}

/** Take a destination off a retired key's record: nothing of that key is left there. */
export function strikeRetiredDestination(keyIdHex: string, destination: string): void {
  const retired = parseRetired(settings.getSetting(SETTING_RETIRED_KEYS));
  if (!(keyIdHex in retired)) return;
  retired[keyIdHex] = (retired[keyIdHex] ?? []).filter((id) => id !== destination);
  writeRetired(retired);
}

/** A destination whose old set the athlete chose to delete without the comparison. */
interface DeleteAnywayChoice {
  keyId: string;
  destination: string;
}

/** Why a destination keeps a retired key's set. */
export type HoldReason = 'missing' | 'owing' | 'unreadable';

/** A destination held on a retired key, with how many activities hold it there. */
export interface RetirementHold {
  keyId: string;
  destination: string;
  reason: HoldReason;
  /** Activities missing from the new set or owing; 0 when a manifest could not be read. */
  count: number;
}

function parseList<T>(raw: string | null | undefined, keep: (entry: unknown) => entry is T): T[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(keep) : [];
  } catch {
    return [];
  }
}

const isChoice = (entry: unknown): entry is DeleteAnywayChoice =>
  typeof entry === 'object' &&
  entry !== null &&
  typeof (entry as DeleteAnywayChoice).keyId === 'string' &&
  typeof (entry as DeleteAnywayChoice).destination === 'string';

const isHold = (entry: unknown): entry is RetirementHold =>
  isChoice(entry) &&
  typeof (entry as RetirementHold).count === 'number' &&
  ['missing', 'owing', 'unreadable'].includes((entry as RetirementHold).reason);

/** The Delete anyway choices still standing: one whose destination left the retired record is gone. */
export function readDeleteAnyway(): DeleteAnywayChoice[] {
  const retired = parseRetired(settings.getSetting(SETTING_RETIRED_KEYS));
  return parseList(settings.getSetting(SETTING_DELETE_ANYWAY), isChoice).filter((choice) =>
    (retired[choice.keyId] ?? []).includes(choice.destination)
  );
}

/** Record that the athlete chose Delete anyway for a retired key at a destination. */
export function chooseDeleteAnyway(keyId: string, destination: string): void {
  const choices = readDeleteAnyway().filter(
    (choice) => choice.keyId !== keyId || choice.destination !== destination
  );
  choices.push({ keyId, destination });
  writeSettingNow(SETTING_DELETE_ANYWAY, JSON.stringify(choices));
}

/** What the last removal pass left held, without a destination that has since left the record. */
export function readRetirementHolds(): RetirementHold[] {
  const retired = parseRetired(settings.getSetting(SETTING_RETIRED_KEYS));
  return parseList(settings.getSetting(SETTING_RETIREMENT_HOLDS), isHold).filter((hold) =>
    (retired[hold.keyId] ?? []).includes(hold.destination)
  );
}

/** Keep what a removal pass left held. */
export function writeRetirementHolds(holds: readonly RetirementHold[]): void {
  writeSettingNow(SETTING_RETIREMENT_HOLDS, holds.length === 0 ? '' : JSON.stringify(holds));
}

/** Take a retired key id off the record, once no destination is left under it. */
export function dropRetiredKey(keyIdHex: string): void {
  const retired = parseRetired(settings.getSetting(SETTING_RETIRED_KEYS));
  if (!(keyIdHex in retired)) return;
  delete retired[keyIdHex];
  writeRetired(retired);
}

/** Delete the staged packs and the manifest, as the wipe takes the library. */
export async function deleteStagedRidePacks(): Promise<void> {
  const dir = ridePackStagingUri();
  if (dir) await FileSystem.deleteAsync(dir, { idempotent: true });
}

/** Months carried of months to carry, while a run is putting packs. */
interface RidePackProgress {
  done: number;
  total: number;
}

let progress: RidePackProgress | null = null;

/** The run's progress, or null when no pack is being carried. */
export function getRidePackProgress(): RidePackProgress | null {
  return progress;
}

const progressListeners = new Set<() => void>();

/** Call `listener` each time the run's progress moves or ends. Returns the way to stop. */
export function subscribeRidePackProgress(listener: () => void): () => void {
  progressListeners.add(listener);
  return () => {
    progressListeners.delete(listener);
  };
}

function setProgress(next: RidePackProgress | null): void {
  progress = next;
  for (const listener of [...progressListeners]) listener();
}

let carrying = 0;
let stopRequested = false;

/**
 * Ask the run that is staging or carrying objects to stop after the object in hand. What was not
 * sent stays owed and goes on a later trigger. Answers whether a run was there to stop.
 */
export function requestRidePackStop(): boolean {
  if (carrying === 0) return false;
  stopRequested = true;
  return true;
}

/** Whether the last pass ended on a stop request, so what follows it in the same run is skipped. */
export function ridePackStopRequested(): boolean {
  return stopRequested;
}

/**
 * Forget a stop that ended the last run, as a backup run begins. A stop that landed on the
 * last object of a pass leaves the flag set with nothing left to skip, and a later run that
 * never starts a pass of its own would otherwise read it as its own.
 */
export function beginRidePackRun(): void {
  stopRequested = false;
}

/**
 * Open a carrier's object upload in the engine, so the jobs row reads running and a stop the
 * athlete asked for lands before the next object. The upload is kept under the carrier's objects
 * slot, apart from its record. Answers false, and keeps the stop, when the engine says stop.
 */
function openObjectUpload(carrierId: string): boolean {
  try {
    if (settings.backupDestinationStep(`${carrierId}:objects`, new FfiDestinationStep.Started())) {
      return true;
    }
  } catch {
    // An engine closed under the run, as a wipe closes it, has no row to read the upload on.
    return true;
  }
  closeObjectUpload(carrierId);
  stopRequested = true;
  return false;
}

/** End the upload opened for a carrier, leaving its failure and what it is owed as they are. */
function closeObjectUpload(carrierId: string): void {
  try {
    const goOn = settings.backupDestinationStep(
      `${carrierId}:objects`,
      new FfiDestinationStep.Skipped({ asked: false })
    );
    if (!goOn) stopRequested = true;
  } catch {
    // As for opening.
  }
}

/** Run one staging-and-carrying pass, which a stop request reaches until it ends. */
async function whileCarrying<T>(work: () => Promise<T>): Promise<T> {
  stopRequested = false;
  carrying += 1;
  try {
    return await work();
  } finally {
    carrying -= 1;
  }
}

/** The engine reads that find which rides a carrier's manifest lists. */
interface ManifestReader {
  packManifestName(seal: FfiSeal): string;
  /** Rejects when the seal does not open the manifest. */
  readManifestRides(path: string, seal: FfiSeal): Promise<string[]>;
}

/** The rides the carriers' manifests list together, and the carriers whose manifest was not read. */
interface CarrierListing {
  rides: string[];
  /** The carriers whose manifest opened and lists at least one ride. */
  holders: string[];
  failures: ObjectFailures;
}

/** What the engine's refusal of a run that would leave the carriers' rides out says. */
const PACKS_HELD_WORDS = 'this library does not, so its packs are left as they are';

/** Whether an error is the engine holding a pack run for rides the carriers list. */
export function isPacksHeldRefusal(error: unknown): boolean {
  return engineErrorMessage(error).includes(PACKS_HELD_WORDS);
}

/**
 * The rides the manifests `carriers` hold under `seal` list together, which
 * the pack run must not leave out unless the library knows it deleted them. A
 * carrier holding no manifest lists nothing, and a manifest the seal does not
 * open lists nothing a restore could reach through it. A carrier whose
 * manifest cannot be listed or fetched is a failure, so the run is held rather
 * than judged without it.
 */
export async function readCarrierListing(
  reader: ManifestReader,
  carriers: readonly BackupCarrier[],
  seal: FfiSeal
): Promise<CarrierListing> {
  const name = reader.packManifestName(seal);
  const rides = new Set<string>();
  const holders: string[] = [];
  const failures: ObjectFailures = {};
  for (const carrier of carriers) {
    let copy: string | null = null;
    try {
      const held = await carrier.listObjects(name);
      if (!held.some((object) => object.name === name)) continue;
      copy = await readBackCopyUri(`listing-${carrier.id}-${name}`);
      await carrier.fetchObject(name, copy);
    } catch (error) {
      log.warn(`Reading ${name} at ${carrier.id} failed:`, errorMessage(error));
      failures[carrier.id] = error;
      if (copy) await FileSystem.deleteAsync(copy, { idempotent: true }).catch(() => {});
      continue;
    }
    try {
      const listed = await reader.readManifestRides(plainPath(copy), seal);
      for (const ride of listed) rides.add(ride);
      if (listed.length > 0) holders.push(carrier.id);
    } catch (error) {
      log.warn(`${name} at ${carrier.id} does not open under the held key:`, errorMessage(error));
    } finally {
      await FileSystem.deleteAsync(copy, { idempotent: true }).catch(() => {});
    }
  }
  return { rides: [...rides].sort(), holders, failures };
}

/** What the engine staged, by the one call the run makes. */
interface Staging {
  staged: { name: string; onlyFor?: string[] }[];
  /** Objects an earlier run listed that this run's manifest no longer lists. */
  removed?: string[];
}

/** The engine call that stages the packs, or the wellness object, off the JS thread. */
type StagePacks = (stagingDir: string, seal: FfiSeal) => Promise<Staging>;

/**
 * Stage into the staging directory, kept out of the device backup. Null when
 * there is no directory. An engine failure, a full phone included, is logged
 * and thrown, so the run records it as a failure on the device.
 */
async function stageObjects(
  stage: StagePacks,
  seal: FfiSeal,
  what: string
): Promise<{ dir: string; run: Staging } | null> {
  const dir = ridePackStagingUri();
  if (!dir) return null;
  try {
    await FileSystem.makeDirectoryAsync(dir, { intermediates: true }).catch(() => {});
    // Every run, not once: a wipe deletes the directory and its attribute with it.
    if (excludeFromBackup(dir) === false) {
      log.warn('the ride-pack staging directory is not excluded from the device backup');
    }
    return { dir, run: await stage(dir, seal) };
  } catch (error) {
    log.warn(`Staging ${what} failed:`, errorMessage(error));
    throw error;
  }
}

/** The error that last stopped each carrier's objects in a run, by carrier id. */
type ObjectFailures = Record<string, unknown>;

function mergeOwed(owed: OwedObjects | undefined, packs: string[], manifest: string | null) {
  const merged = [...(owed?.packs ?? [])];
  for (const name of packs) if (!merged.includes(name)) merged.push(name);
  return { packs: merged, manifest: manifest ?? owed?.manifest ?? null };
}

/**
 * Stage the packs for a run whose record has been carried, and carry them to
 * `recipients`, the carriers that took the record. `absent` names the other
 * carriers that are set up, which are owed the new objects and get them on the
 * run that next reaches them. A failure here never reaches the caller: the
 * record's outcome stands.
 */
export async function carryStagedPacks(
  stage: StagePacks,
  seal: FfiSeal,
  recipients: BackupCarrier[],
  absent: string[],
  stillCurrent: () => boolean
): Promise<ObjectFailures> {
  return whileCarrying(() => carryStaged(stage, seal, recipients, absent, stillCurrent));
}

async function carryStaged(
  stage: StagePacks,
  seal: FfiSeal,
  recipients: BackupCarrier[],
  absent: string[],
  stillCurrent: () => boolean
): Promise<ObjectFailures> {
  const staging = await stageObjects(stage, seal, 'the ride packs');
  if (!staging || !stillCurrent() || stopRequested) return {};
  // The engine stages the months in order and the manifest last.
  const names = staging.run.staged.map((object) => object.name);
  const manifest = names.at(-1) ?? null;
  // A month staged again only for destinations that lack it is owed to those.
  const onlyFor = new Map<string, string[]>();
  for (const object of staging.run.staged) {
    if (object.onlyFor && object.onlyFor.length > 0) onlyFor.set(object.name, object.onlyFor);
  }
  return carry(
    staging.dir,
    recipients,
    absent,
    names.slice(0, -1),
    manifest,
    stillCurrent,
    onlyFor
  );
}

/**
 * Stage the wellness object for a run whose record has been carried, and
 * carry it to `recipients` the way a pack is carried: a carrier that misses it
 * is owed it, and `absent` carriers are owed it too. The engine stages nothing
 * when the athlete has not chosen the wellness scope or its rows are unchanged.
 */
export async function carryStagedWellness(
  stage: StagePacks,
  seal: FfiSeal,
  recipients: BackupCarrier[],
  absent: string[],
  stillCurrent: () => boolean
): Promise<ObjectFailures> {
  return whileCarrying(async () => {
    const staging = await stageObjects(stage, seal, 'the wellness object');
    if (!staging || !stillCurrent()) return {};
    const names = staging.run.staged.map((object) => object.name);
    if (names.length === 0) return {};
    return carry(staging.dir, recipients, absent, names, null, stillCurrent);
  });
}

/**
 * Send what carriers in `recipients` are still owed, from the files already
 * staged. A run with no new record calls this alone.
 */
export async function carryOwedObjects(
  recipients: BackupCarrier[],
  stillCurrent: () => boolean
): Promise<ObjectFailures> {
  const dir = ridePackStagingUri();
  if (!dir) return {};
  return whileCarrying(() => carry(dir, recipients, [], [], null, stillCurrent));
}

/** A file's SHA-256 as lowercase hex, computed natively so a pack is never read into JavaScript. */
async function fileSha256(uri: string): Promise<string> {
  const file = new File(uri) as File & { digest(algorithm: 'SHA-256'): Promise<string> };
  return (await file.digest('SHA-256')).toLowerCase();
}

/**
 * Read an object back from a carrier and compare it with the staged file, by
 * size and SHA-256. A copy that differs, or cannot be read, throws, so the
 * object stays owed. The fetched copy is deleted either way.
 */
async function verifyCarried(carrier: BackupCarrier, name: string, stagedUri: string) {
  let copyUri: string | null = null;
  try {
    copyUri = await readBackCopyUri(`${carrier.id}-${name}`);
    await carrier.fetchObject(name, copyUri);
    const held = new File(copyUri);
    const sent = new File(stagedUri);
    if (held.size !== sent.size) {
      throw new Error(`the stored copy of ${name} holds ${held.size} of ${sent.size} bytes`);
    }
    const [heldHash, sentHash] = await Promise.all([fileSha256(copyUri), fileSha256(stagedUri)]);
    if (heldHash !== sentHash) {
      throw new Error(`the stored copy of ${name} differs from the one sent`);
    }
  } finally {
    if (copyUri) await FileSystem.deleteAsync(copyUri, { idempotent: true }).catch(() => {});
  }
}

/**
 * Refuse a staged object whose bytes are not a sealed container. A carrier names the object it is
 * handed from the caller's word, so the check is here, before any carrier takes it.
 */
async function requireSealedObject(uri: string, name: string): Promise<void> {
  const head = await FileSystem.readAsStringAsync(uri, {
    encoding: FileSystem.EncodingType.Base64,
    position: 0,
    length: HEAD_BYTES,
  });
  if (!hasMagic(head, '.sealed')) {
    throw new Error(`${name} is not a sealed container, so it is not sent`);
  }
}

/** Put one staged object on a carrier and confirm the carrier holds the same bytes. */
async function putVerified(carrier: BackupCarrier, dir: string, name: string) {
  if (!carrier.putObject) throw new Error(`${carrier.id} holds no objects`);
  await requireSealedObject(`${dir}${name}`, name);
  await carrier.putObject(name, `${dir}${name}`);
  await verifyCarried(carrier, name, `${dir}${name}`);
}

async function carry(
  dir: string,
  allRecipients: BackupCarrier[],
  absentIds: string[],
  newPacks: string[],
  newManifest: string | null,
  stillCurrent: () => boolean,
  onlyFor: Map<string, string[]> = new Map()
): Promise<ObjectFailures> {
  const failures: ObjectFailures = {};
  let absent = absentIds;
  const newFor = (id: string) => newPacks.filter((name) => onlyFor.get(name)?.includes(id) ?? true);
  const holding = allRecipients.filter(holdsObjects);
  // While a health platform's notice is owed, no outside carrier takes an
  // object: every one of them is owed it, and no ride is left out of a pack.
  const held = healthNoticeOwed(new Set([...holding.map((c) => c.id), ...absent]).size);
  const recipients = held ? [] : holding;
  if (held) absent = [...new Set([...holding.map((c) => c.id), ...absent])];
  const owed = withoutRetired(readOwed());
  // A carrier not reached keeps what it was owed, and a new object is owed to
  // every carrier a run staged it for, so an absent one is sent it later.
  const plans = new Map<string, OwedObjects>();
  for (const carrier of recipients) {
    plans.set(carrier.id, mergeOwed(owed[carrier.id], newFor(carrier.id), newManifest));
  }
  const allPacks: string[] = [];
  for (const plan of plans.values()) {
    for (const name of plan.packs) if (!allPacks.includes(name)) allPacks.push(name);
  }
  for (const id of absent) {
    if (!plans.has(id)) plans.set(id, mergeOwed(owed[id], newFor(id), newManifest));
  }
  if (plans.size === 0) return failures;

  const remaining = new Map<string, OwedObjects>();
  for (const [id, plan] of plans) {
    remaining.set(id, { packs: [...plan.packs], manifest: plan.manifest });
  }
  // Owed before the first upload, so a kill part way through leaves each object on the ledger.
  writeOwed(ledgerAfter(owed, remaining));
  // Each change goes against the ledger as stored now, not the one read at the
  // start, and not at all once the run is no longer current: a key change
  // that retired this run's names meanwhile has already dropped them.
  const persist = () => {
    if (!stillCurrent()) return;
    writeOwed(ledgerAfter(withoutRetired(readOwed()), withoutRetired(remaining)));
  };
  const dead = new Set<string>();
  let done = 0;
  setProgress({ done, total: allPacks.length });
  try {
    for (const name of allPacks) {
      for (const carrier of recipients) {
        const left = remaining.get(carrier.id);
        if (!left || !left.packs.includes(name) || dead.has(carrier.id)) continue;
        if (stopRequested || !stillCurrent() || !openObjectUpload(carrier.id)) return failures;
        try {
          await putVerified(carrier, dir, name);
          left.packs = left.packs.filter((n) => n !== name);
          persist();
        } catch (error) {
          log.warn(`Carrying ${name} to ${carrier.id} failed:`, errorMessage(error));
          failures[carrier.id] = error;
          dead.add(carrier.id);
        } finally {
          closeObjectUpload(carrier.id);
        }
      }
      markTakenPacks([name], recipients, plans, remaining);
      done += 1;
      setProgress({ done, total: allPacks.length });
    }
    for (const carrier of recipients) {
      const left = remaining.get(carrier.id);
      const manifest = left?.manifest ?? null;
      if (!left || !manifest) continue;
      if (left.packs.length > 0 || dead.has(carrier.id) || stopRequested || !stillCurrent()) {
        continue;
      }
      if (!openObjectUpload(carrier.id)) continue;
      try {
        await putVerified(carrier, dir, manifest);
        left.manifest = null;
        persist();
      } catch (error) {
        log.warn(`Carrying ${manifest} to ${carrier.id} failed:`, errorMessage(error));
        failures[carrier.id] = error;
      } finally {
        closeObjectUpload(carrier.id);
      }
    }
  } finally {
    setProgress(null);
  }

  const next = stillCurrent()
    ? ledgerAfter(withoutRetired(readOwed()), withoutRetired(remaining))
    : withoutRetired(readOwed());
  writeOwed(next);
  await deleteUnowed(dir, [...allPacks, ...[...plans.values()].map((p) => p.manifest)], next);
  return failures;
}

/** The tokens a retired key's object names carry, one per key on the retired record. */
function retiredTokens(): string[] {
  return Object.keys(readRetiredKeys(null)).map((keyId) => `-${base32Lower(fromHex(keyId))}`);
}

function withoutRetired(owed: OwedByCarrier): OwedByCarrier;
function withoutRetired(owed: Map<string, OwedObjects>): Map<string, OwedObjects>;
function withoutRetired(owed: OwedByCarrier | Map<string, OwedObjects>) {
  const tokens = retiredTokens();
  const live = (name: string) => !tokens.some((token) => name.includes(token));
  const clean = (entry: OwedObjects): OwedObjects => ({
    packs: entry.packs.filter(live),
    manifest: entry.manifest && live(entry.manifest) ? entry.manifest : null,
  });
  if (tokens.length === 0) return owed;
  if (owed instanceof Map) {
    return new Map([...owed].map(([id, entry]) => [id, clean(entry)] as const));
  }
  const next: OwedByCarrier = {};
  for (const [id, entry] of Object.entries(owed)) {
    const kept = clean(entry);
    if (kept.packs.length > 0 || kept.manifest) next[id] = kept;
  }
  return next;
}

/** The ledger with this run's carriers set to what each is still owed, and the others as they were. */
function ledgerAfter(owed: OwedByCarrier, remaining: Map<string, OwedObjects>): OwedByCarrier {
  const next: OwedByCarrier = { ...owed };
  for (const [id, left] of remaining) {
    if (left.packs.length > 0 || left.manifest) next[id] = left;
    else delete next[id];
  }
  return next;
}

/**
 * Tell the engine which carriers took each pack object and which of the others
 * this run reached still lack it. The engine keeps each carrier's own record of
 * the months it holds, and counts a month carried for the library only when no
 * reached carrier lacks it. A carrier the run did not owe an object is named in
 * neither list.
 */
function markTakenPacks(
  names: string[],
  recipients: BackupCarrier[],
  plans: Map<string, OwedObjects>,
  remaining: Map<string, OwedObjects>
): void {
  if (recipients.length === 0) return;
  const engine = getEngine();
  if (!engine) return;
  for (const name of names) {
    const owedThis = recipients.filter((c) => plans.get(c.id)?.packs.includes(name));
    const missed = owedThis
      .filter((c) => remaining.get(c.id)?.packs.includes(name))
      .map((c) => c.id);
    const took = owedThis.map((c) => c.id).filter((id) => !missed.includes(id));
    if (took.length === 0) continue;
    try {
      engine.markPackCarried(name, took, missed);
    } catch (error) {
      log.warn(`Marking ${name} carried failed:`, errorMessage(error));
    }
  }
}

/**
 * Delete every staged file no carrier is owed, for a run that stages nothing. The engine stages a
 * month again when no carrier holds it and none owes it, so nothing is lost by the deletion.
 */
export async function clearUnownedStaged(): Promise<void> {
  const dir = ridePackStagingUri();
  if (!dir) return;
  let names: string[];
  try {
    names = await FileSystem.readDirectoryAsync(dir);
  } catch {
    // No staging directory yet, so there is nothing staged to clear.
    return;
  }
  await deleteUnowed(dir, names, readOwed());
}

/** Delete each staged file that no carrier is owed any longer. */
async function deleteUnowed(dir: string, names: (string | null)[], owed: OwedByCarrier) {
  const stillOwed = new Set<string>();
  for (const entry of Object.values(owed)) {
    for (const name of entry.packs) stillOwed.add(name);
    if (entry.manifest) stillOwed.add(entry.manifest);
  }
  const unique = new Set(names.filter((n): n is string => n !== null));
  for (const name of unique) {
    if (stillOwed.has(name)) continue;
    await FileSystem.deleteAsync(`${dir}${name}`, { idempotent: true }).catch(() => {});
  }
}
