/**
 * The one owner of the backup key's lifecycle in TypeScript.
 *
 * A library has one data key, a recovery key and, where the device can keep
 * one that reaches a new phone, a platform key. All three are made together
 * when backup first runs, held in one keychain entry the app alone reads,
 * and no question is asked. The engine does the cryptography; this module
 * decides when to make, keep, show, change and remove the key.
 *
 * Nothing leaves the phone unencrypted and nothing is sealed under a key the
 * athlete cannot recover on a new phone. The one wrap confirmed recoverable is
 * the recovery key once the athlete has saved it: either by typing part of it
 * back, or by saying so, which the entry records as the athlete's word. Until
 * one of those a run writes nothing. The key never passes through a log.
 */

import { engine, settings, type FfiBackupKey, type FfiSeal } from 'veloqrs';

import { platformKey } from '@/features/settings/lib/platformKey';
import {
  SEAL_WITHHELD,
  setBackupSealSource,
  setHeldBackupKeyIdSource,
  setRetiredSealSource,
} from '@/features/settings/lib/backup/backupSeal';
import { deviceAuthenticator } from '@/shared/app/deviceAuthentication';
import { inBackupSlot } from '@/features/settings/lib/backup/backupSlot';
import { backupCarriers } from '@/features/settings/lib/autobackup/backends/carriers';
import { retireBackupKey } from '@/features/settings/lib/autobackup/ridePacks';
import { askRecoveryKey } from '@/features/settings/lib/backup/recoveryKeySheet';
import {
  isWrongSecretError,
  RestoreRefusedError,
} from '@/features/settings/lib/backup/restoreRefusal';
import { appKeychainVault, secureStoreIo } from '@/shared/app/credentialKeychain';
import { isEngineReady } from '@/shared/native/engine';
import { readLibraryId } from '@/shared/native/libraryId';
import { formatLocalDate } from '@/shared/time/localDay';
import { fromHex, toHex } from '@/shared/format/hex';

/** The keychain item holding the backup key entry. */
export const BACKUP_KEY_STORAGE_KEY = 'backup_key';

/**
 * Where the entry is kept. Only the app reads it, so it is in the app's own
 * keychain group, which the widget, share and push extensions cannot search.
 */
export const backupKeyVault: BackupKeyVault = appKeychainVault(
  secureStoreIo,
  BACKUP_KEY_STORAGE_KEY
);

/**
 * The keychain item holding the seals of keys a change retired: data key, key
 * id and wraps, never a recovery key. They open the old sets so those can be
 * cleared from the destinations on a phone that holds no platform key, and
 * nothing seals under them. Apart from the entry, so forgetting one never
 * rewrites the held key.
 */
export const RETIRED_SEALS_STORAGE_KEY = 'backup_key_retired';

/** Where the retired seals are kept: beside the entry, in the app's own keychain group. */
export const retiredSealsVault: BackupKeyVault = appKeychainVault(
  secureStoreIo,
  RETIRED_SEALS_STORAGE_KEY
);

/**
 * The engine setting naming the key id of the entry the keychain last held. It is
 * kept outside the keychain so that a keystore that loses its key, and with it
 * the entry, leaves a word that a key was held. Under `__`, so no record backup
 * carries it and a restore never places it.
 */
export const BACKUP_KEY_ID_SETTING = '__backup_key_id';

/**
 * Where the marker is kept: the key id of the held entry and nothing else, so it
 * opens nothing. Each call throws when the library cannot be read.
 */
export interface BackupKeyMarker {
  read(): string | null;
  write(keyId: string): void;
  clear(): void;
}

function requireEngine(): void {
  if (!isEngineReady()) throw new Error('The library is not open');
}

/** The marker in the open library's settings. */
export const backupKeyMarker: BackupKeyMarker = {
  read: () => {
    requireEngine();
    return settings.getSetting(BACKUP_KEY_ID_SETTING) || null;
  },
  write: (keyId) => {
    requireEngine();
    settings.setSetting(BACKUP_KEY_ID_SETTING, keyId);
  },
  clear: () => {
    requireEngine();
    settings.deleteSetting(BACKUP_KEY_ID_SETTING);
  },
};

/**
 * The keychain answers no entry while the marker names a key it held: the
 * keystore lost the key, and no new key is made until the athlete asks for one.
 */
export class BackupKeyLostError extends Error {
  constructor() {
    super('The backup key this phone held is gone from its keychain');
    this.name = 'BackupKeyLostError';
  }
}

/** Whether a refusal is the keychain having lost the key it held. */
export function isBackupKeyLost(error: unknown): boolean {
  return error instanceof BackupKeyLostError;
}

const GROUP = 4;

export interface BackupKeyEngine {
  makeBackupKey(platformKey: ArrayBuffer | undefined): FfiBackupKey;
  /** A new data key and key id wrapped under a recovery key the athlete already holds. */
  makeBackupKeyFor(recoveryKey: string, platformKey: ArrayBuffer | undefined): FfiSeal;
  wrapBackupKey(seal: FfiSeal, platformKey: ArrayBuffer): FfiSeal;
}

/** Where the entry is kept: the keychain, in the app's own group. */
export interface BackupKeyVault {
  read(): Promise<string | null>;
  write(value: string): Promise<void>;
  remove(): Promise<void>;
}

interface PlatformKeys {
  ensurePlatformKey(
    keyId: string
  ): Promise<{ status: 'stored'; key: Uint8Array } | { status: 'recovery-required' }>;
}

/**
 * What a restore did about this phone's recovery key: `adopted` kept the one the athlete typed,
 * `older` made a new one because the record opened was not the newest, `unlisted` made a new one
 * because the file names no destination to be the newest at, `platform` made a new one
 * because the platform key opened the restore, `unchanged` left a saved key alone.
 */
export type AdoptOutcome = 'adopted' | 'older' | 'unlisted' | 'platform' | 'unchanged';

/** How the athlete marked the recovery key saved: typed back, or declared. */
export type SavedBy = 'typed' | 'declared';

interface Entry {
  seal: SerialSeal;
  recoveryKey: string;
  /** Local date the athlete saved the key, or null. */
  savedOn: string | null;
  /**
   * Local date the key was made, which names each saved copy. Absent on an entry
   * written before it was kept, and on a key typed in from an earlier restore,
   * whose day is not known.
   */
  madeOn?: string | undefined;
  /**
   * How the key was marked saved. Absent on an entry written before Skip existed,
   * when every save was typed back.
   */
  savedBy?: SavedBy | undefined;
  /**
   * The engine's own id of the library this key seals for. A library under
   * another id gets a key id of its own, so an emptier library never seals
   * its months under the names that hold a fuller one. Absent on an entry
   * written before it was kept, which adopts the open library's.
   */
  setId?: string | undefined;
  /**
   * A key made by Change and not yet saved. Runs and the linked export keep
   * using `seal` until it is saved, when it takes the entry's place. Absent on
   * an entry that has none.
   */
  pending?: PendingKey | undefined;
}

interface PendingKey {
  seal: SerialSeal;
  recoveryKey: string;
  /** Local date the key was made. */
  madeOn?: string | undefined;
}

/** The open library's id as read, or unread when the read throws or no reader is given. */
type LibraryRead = { read: true; id: string | null } | { read: false };

interface SerialSeal {
  dek: string;
  keyId: string;
  kdfMKib: number;
  kdfT: number;
  kdfP: number;
  kdfSalt: string;
  wraps: { by: string; nonce: string; wrapped: string }[];
}

/**
 * Ask the athlete for the recovery key. Each key typed goes to `attempt`, which
 * answers false for a key that does not open the backup, so the question stays
 * open and says so. Resolves false when the athlete cancels.
 */
export type AskRecoveryKey = (
  attempt: (typed: string) => Promise<boolean>,
  writtenAt?: string
) => Promise<boolean>;

export type RecoveryStatus =
  { saved: false } | { saved: true; savedOn: string; madeOn?: string | undefined };

/** How many groups the athlete types back to mark the key saved. */
export const CONFIRM_GROUP_COUNT = 2;

/**
 * The positions of the groups the athlete types back: distinct, in key order,
 * and drawn afresh each time so a key copied in part does not pass.
 */
export function pickConfirmGroups(groupCount: number, random: () => number): number[] {
  const wanted = Math.min(CONFIRM_GROUP_COUNT, groupCount);
  const picked = new Set<number>();
  while (picked.size < wanted) picked.add(Math.floor(random() * groupCount) % groupCount);
  return [...picked].sort((a, b) => a - b);
}

export interface ConfirmGroup {
  /** Zero-based position of the group of four in the key. */
  index: number;
  text: string;
}

/**
 * The recovery key as the screen shows it: the groups, and the key id the owner
 * checks a save against. A key that is changed gets a new id, so a save of the
 * old one is refused.
 */
export interface ShownRecoveryKey {
  keyId: string;
  groups: string[];
  /** Local date the key was made, or null when it is not known. */
  madeOn: string | null;
}

function serialise(seal: FfiSeal): SerialSeal {
  return {
    dek: toHex(seal.dek),
    keyId: toHex(seal.keyId),
    kdfMKib: seal.kdfMKib,
    kdfT: seal.kdfT,
    kdfP: seal.kdfP,
    kdfSalt: toHex(seal.kdfSalt),
    wraps: seal.wraps.map((w) => ({ by: w.by, nonce: toHex(w.nonce), wrapped: toHex(w.wrapped) })),
  };
}

function deserialise(seal: SerialSeal): FfiSeal {
  return {
    dek: fromHex(seal.dek).buffer as ArrayBuffer,
    keyId: fromHex(seal.keyId).buffer as ArrayBuffer,
    kdfMKib: seal.kdfMKib,
    kdfT: seal.kdfT,
    kdfP: seal.kdfP,
    kdfSalt: fromHex(seal.kdfSalt).buffer as ArrayBuffer,
    wraps: seal.wraps.map((w) => ({
      by: w.by,
      nonce: fromHex(w.nonce).buffer as ArrayBuffer,
      wrapped: fromHex(w.wrapped).buffer as ArrayBuffer,
    })),
  };
}

function normalise(text: string): string {
  return text.replace(/[\s-]/g, '').toUpperCase();
}

function groupsOf(text: string): string[] {
  const groups: string[] = [];
  for (let at = 0; at < text.length; at += GROUP) groups.push(text.slice(at, at + GROUP));
  return groups;
}

export interface BackupKeyState {
  seal: FfiSeal | undefined;
  /** The recovery key is not yet saved, so no wrap is confirmed recoverable. */
  recoveryRequired: boolean;
  /**
   * The keychain lost the key it held, so none is sealed under until the
   * athlete makes a new one.
   */
  lost: boolean;
}

/** The answer while the keychain has lost the key it held. */
const LOST_STATE: BackupKeyState = { seal: undefined, recoveryRequired: true, lost: true };

export function createBackupKeyOwner(deps: {
  engine: BackupKeyEngine;
  vault: BackupKeyVault;
  platform: PlatformKeys;
  /** The device's local authentication. False refuses. */
  authenticate: () => Promise<boolean>;
  /** Asks for the recovery key at a restore. Absent, a restore that needs one is refused. */
  askRecoveryKey?: AskRecoveryKey | undefined;
  now: () => Date;
  /**
   * Told the key a linked browser's sealed export seals under after every
   * change of the entry: the held key once its recovery key is saved, null
   * until then and after removal, so that export is refused rather than
   * written open.
   */
  holdForLinkExport?: ((seal: FfiSeal | null) => void) | undefined;
  /**
   * Told the key id a change retires, before the new entry is written: the
   * place that records it for removal at each destination and drops what is
   * owed under it.
   */
  retireKey?: ((keyId: string) => Promise<void>) | undefined;
  /**
   * Keeps the seal of each key a change retires until no destination holds its
   * set. Absent, none is kept and only a platform key opens a retired set.
   */
  retiredVault?: BackupKeyVault | undefined;
  /** Runs a write once the engine's backup slot is free. Absent, it runs at once. */
  inSlot?: (<T>(write: () => Promise<T>) => Promise<T>) | undefined;
  /**
   * The open library's own id, which a rebuild, a clear and a fresh install
   * each mint anew, or null when it holds none. Throws when it cannot be read.
   * Absent, the entry names no library and no key is changed for one.
   */
  libraryId?: (() => string | null) | undefined;
  /**
   * Names the key id the keychain holds, outside the keychain. Absent, an
   * empty keychain is read as one that never held a key.
   */
  marker?: BackupKeyMarker | undefined;
}) {
  const {
    engine,
    vault,
    platform,
    authenticate,
    askRecoveryKey,
    now,
    holdForLinkExport,
    retireKey,
    retiredVault,
    inSlot,
    libraryId,
    marker,
  } = deps;
  /** The key id of the entry last read or written, hex, or null while none is held. */
  let currentKeyId: string | null = null;
  /** Recovery keys that opened a backup in this session, by key id, never written anywhere. */
  const opened = new Map<string, string>();

  /**
   * A read that throws is not an empty keychain: it is let through, so a
   * locked or damaged entry never leads to a new key written over it. Nor is
   * every null one: an Android keystore that loses its key answers null for the
   * entry it can no longer decrypt, so null means no entry is readable, and the
   * marker says whether one was held. An entry that is read names itself in the
   * marker, which repairs one an earlier build never wrote.
   */
  async function readEntry(): Promise<Entry | null> {
    const text = await vault.read();
    if (!text) {
      currentKeyId = null;
      return null;
    }
    let entry: Entry;
    try {
      entry = JSON.parse(text) as Entry;
    } catch {
      throw new Error('The backup key entry in the keychain could not be read');
    }
    currentKeyId = entry.seal.keyId;
    keepMarker(entry.seal.keyId);
    return entry;
  }

  /**
   * Name `keyId` in the marker unless it already does. A marker that cannot be
   * written leaves the entry as it is: the next read tries again.
   */
  function keepMarker(keyId: string): void {
    if (!marker) return;
    try {
      if (marker.read() !== keyId) marker.write(keyId);
    } catch {
      // empty-on-error: the entry is held either way, and the next read writes the marker.
    }
  }

  /**
   * Whether the keychain lost a key it held: the marker names one while no
   * entry is readable. A marker that cannot be read throws, so no key is made
   * over one that may be lost.
   */
  function heldKeyLost(): boolean {
    return marker ? marker.read() !== null : false;
  }

  const listeners = new Set<() => void>();

  async function writeEntry(entry: Entry): Promise<void> {
    await vault.write(JSON.stringify(entry));
    currentKeyId = entry.seal.keyId;
    keepMarker(entry.seal.keyId);
    holdForLinkExport?.(entry.savedOn === null ? null : deserialise(entry.seal));
    for (const listener of listeners) listener();
  }

  /** Called after every write of the entry, so a row showing its state reads it again. */
  function onRecoveryStatusChanged(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }

  function stateOf(entry: Entry): BackupKeyState {
    return { seal: deserialise(entry.seal), recoveryRequired: entry.savedOn === null, lost: false };
  }

  /**
   * The held key, or a new one: the data key and key id, the platform key where
   * the device keeps one, and the recovery key, written together. A second call
   * returns the same key. When the keychain lost the key it held, the answer is
   * lost and nothing is made: a key made then would seal backups under a
   * recovery key the athlete never saw, while they believe theirs is saved.
   */
  let making: Promise<BackupKeyState> | null = null;

  /**
   * One key at a time: a run and the recovery key screen opened together would
   * otherwise each make a key, and the run's backup would be sealed under one
   * whose recovery key the other overwrote.
   */
  function ensureBackupKey(): Promise<BackupKeyState> {
    if (!making) {
      making = ensureBackupKeyOnce().finally(() => {
        making = null;
      });
    }
    return making;
  }

  async function ensureBackupKeyOnce(): Promise<BackupKeyState> {
    const held = await readEntry();
    const library = readLibrary();
    if (held) return stateOf(await keyForLibrary(held, library));
    if (heldKeyLost()) return LOST_STATE;
    const made = await makeSealedKey();
    const entry: Entry = {
      seal: serialise(made.seal),
      recoveryKey: made.recoveryKey,
      savedOn: null,
      madeOn: formatLocalDate(now()),
      setId: setIdOf(library),
    };
    await writeEntry(entry);
    return stateOf(entry);
  }

  function readLibrary(): LibraryRead {
    if (!libraryId) return { read: false };
    try {
      return { read: true, id: libraryId() };
    } catch {
      return { read: false };
    }
  }

  function setIdOf(library: LibraryRead): string | undefined {
    return library.read ? (library.id ?? undefined) : undefined;
  }

  /**
   * The held entry, settled against the open library. An entry that names no
   * library adopts the open one's id and keeps its key. One that names another
   * library, or a library that holds no id, belongs to a set this library did
   * not seal: it gets a new data key and key id under the same recovery key,
   * saved as before, and the old key id is not retired, so the old set stays
   * whole to be offered for restore. An unread library changes nothing.
   */
  async function keyForLibrary(held: Entry, library: LibraryRead): Promise<Entry> {
    if (!library.read) return held;
    if (held.setId === undefined) {
      if (library.id === null) return held;
      const named: Entry = { ...held, setId: library.id };
      await writeEntry(named);
      return named;
    }
    if (held.setId === library.id) return held;
    const own: Entry = {
      ...held,
      seal: serialise(await sealUnder(held.recoveryKey)),
      setId: library.id ?? undefined,
    };
    await writeEntry(own);
    return own;
  }

  /**
   * The seal a record run writes under. Undefined while no key is held or the
   * recovery key is not yet typed back, and the run then writes nothing.
   */
  async function sealForRun(): Promise<FfiSeal | undefined> {
    const held = await readEntry();
    if (!held) return undefined;
    const state = stateOf(held);
    return state.recoveryRequired ? undefined : state.seal;
  }

  /**
   * Turn an athlete who upgraded with a carrier already on to sealing, with no
   * step of their own. A second call, or one with a key held, makes nothing.
   */
  async function upgradeExistingBackup(options: { carrierOn: boolean }): Promise<void> {
    if (!options.carrierOn) return;
    await ensureBackupKey();
  }

  /**
   * The seal a record run writes under, for the run's seal source: the held key
   * once its recovery key is saved, `withheld` until then and while the key is
   * lost. A run happens only with a carrier on, so a run with no key held is
   * the upgrade from a plain backup.
   */
  async function runSeal(): Promise<FfiSeal | typeof SEAL_WITHHELD> {
    await upgradeExistingBackup({ carrierOn: true });
    return (await sealForRun()) ?? SEAL_WITHHELD;
  }

  async function recoveryStatus(): Promise<RecoveryStatus> {
    const held = await readEntry();
    if (!held?.savedOn) return { saved: false };
    return held.madeOn
      ? { saved: true, savedOn: held.savedOn, madeOn: held.madeOn }
      : { saved: true, savedOn: held.savedOn };
  }

  /**
   * Whether the held key was saved by typing groups back, which is the only
   * proof the athlete holds a copy. A key saved on their word, or not saved
   * since it was changed, is false. An entry from before `savedBy` was written
   * was typed back by definition.
   */
  async function recoveryTypedBack(): Promise<boolean> {
    const held = await readEntry();
    return held?.savedOn != null && (held.savedBy ?? 'typed') === 'typed';
  }

  /** Whether turning backup on shows the recovery key screen: until the key is saved. */
  async function recoverySetupDue(): Promise<boolean> {
    return !(await recoveryStatus()).saved;
  }

  /**
   * The recovery key as the screen shows it, once the device's authentication
   * agrees. A library with no key yet gets one here, as its first run would
   * make it, so the key can be saved before that run. Null when the
   * authentication refuses. Refuses with `BackupKeyLostError` when the
   * keychain lost the key it held, so the screen says so rather than showing
   * a new key as if it were the one saved.
   */
  async function showRecoveryKey(): Promise<ShownRecoveryKey | null> {
    if (!(await authenticate())) return null;
    if (!(await readEntry()) && (await ensureBackupKey()).lost) throw new BackupKeyLostError();
    const held = await readEntry();
    if (!held) return null;
    const shown = held.pending ?? held;
    return {
      keyId: shown.seal.keyId,
      groups: groupsOf(shown.recoveryKey),
      madeOn: shown.madeOn ?? null,
    };
  }

  /**
   * A new key for a phone whose entry cannot be read, or whose keychain lost
   * it, asked behind the device's authentication and only on the athlete's
   * tap. The unreadable entry is kept until the new one is written. Nothing is
   * retired: an unreadable entry's key id is unknown, and a lost key's backups
   * still open with the recovery key the athlete wrote down. Null when the
   * device refuses. The new key is not saved yet.
   */
  async function makeNewKeyForUnreadable(): Promise<ShownRecoveryKey | null> {
    if (!(await authenticate())) return null;
    const run = inSlot ?? (<T>(write: () => Promise<T>) => write());
    return run(async () => {
      const made = await makeSealedKey();
      const madeOn = formatLocalDate(now());
      await writeEntry({
        seal: serialise(made.seal),
        recoveryKey: made.recoveryKey,
        savedOn: null,
        madeOn,
        setId: setIdOf(readLibrary()),
      });
      return { keyId: toHex(made.seal.keyId), groups: groupsOf(made.recoveryKey), madeOn };
    });
  }

  /**
   * Record the key saved, on the given evidence, and return the day it was saved.
   * A pending key takes the entry's place here: the key it replaces is retired
   * first, so its data is no longer owed and nothing seals under it again. Its
   * seal is kept apart, to open its old sets until they are cleared.
   */
  async function writeSaved(held: Entry, savedBy: SavedBy): Promise<string> {
    const savedOn = formatLocalDate(now());
    if (!held.pending) {
      await writeEntry({ ...held, savedOn, savedBy });
      return savedOn;
    }
    if (retireKey) await retireKey(held.seal.keyId);
    await keepRetiredSeal(held.seal);
    await writeEntry({
      seal: held.pending.seal,
      recoveryKey: held.pending.recoveryKey,
      madeOn: held.pending.madeOn,
      savedOn,
      savedBy,
      setId: held.setId,
    });
    return savedOn;
  }

  /**
   * The key a save on `keyId` is for: the pending key when one is held, which
   * the screen shows, otherwise the held one. Null for any other id, so a
   * screen still showing a key that was replaced marks nothing.
   */
  function saveTarget(
    held: Entry | null,
    keyId: string
  ): { recoveryKey: string; pending: boolean } | null {
    if (!held) return null;
    if (held.pending) {
      return held.pending.seal.keyId === keyId
        ? { recoveryKey: held.pending.recoveryKey, pending: true }
        : null;
    }
    return held.seal.keyId === keyId ? { recoveryKey: held.recoveryKey, pending: false } : null;
  }

  /**
   * Mark the key saved when every group typed back matches. The key id is the
   * one the screen shows: a key other than the one shown is refused, so typed
   * groups are never checked against a key the athlete was not shown.
   */
  async function confirmRecoverySaved(typed: ConfirmGroup[], keyId: string): Promise<boolean> {
    const held = await readEntry();
    const target = saveTarget(held, keyId);
    if (!held || !target || typed.length === 0) return false;
    const groups = groupsOf(target.recoveryKey);
    const matches = typed.every(
      (g) => groups[g.index] !== undefined && normalise(g.text) === groups[g.index]
    );
    if (!matches) return false;
    await writeSaved(held, 'typed');
    return true;
  }

  /**
   * Mark the key saved on the athlete's word, without typing it back. A key
   * already saved keeps its first record, so a typed-back confirmation is not
   * relabelled as declared. The key id is the one the screen shows: when it is
   * not that key, nothing is marked and null is resolved. Otherwise resolves
   * the saved state after the call.
   */
  async function markRecoverySaved(keyId: string): Promise<RecoveryStatus | null> {
    const held = await readEntry();
    const target = saveTarget(held, keyId);
    if (!held || !target) return null;
    if (held.savedOn && !target.pending) return { saved: true, savedOn: held.savedOn };
    return { saved: true, savedOn: await writeSaved(held, 'declared') };
  }

  /** One edit of the retired seals at a time, so an add and a forget never write over each other. */
  let retiredTail: Promise<unknown> = Promise.resolve();
  function editRetired<T>(edit: () => Promise<T>): Promise<T> {
    const turn = retiredTail.then(edit);
    retiredTail = turn.catch(() => undefined);
    return turn;
  }

  /** The kept seals. Unreadable text holds no seal anyone can use, so it reads as none. */
  async function readRetired(): Promise<SerialSeal[]> {
    const text = retiredVault ? await retiredVault.read() : null;
    if (!text) return [];
    try {
      const parsed: unknown = JSON.parse(text);
      return Array.isArray(parsed) ? (parsed as SerialSeal[]) : [];
    } catch {
      return [];
    }
  }

  /**
   * Keep the seal of a key the change retires. A failure keeps nothing and the
   * save goes on: the platform key, where one is held, still opens the old set.
   */
  async function keepRetiredSeal(seal: SerialSeal): Promise<void> {
    if (!retiredVault) return;
    try {
      await editRetired(async () => {
        const kept = (await readRetired()).filter((s) => s.keyId !== seal.keyId);
        await retiredVault.write(JSON.stringify([...kept, seal]));
      });
    } catch {
      // empty-on-error: the new key is saved either way, and a platform key may open the old set.
    }
  }

  /** The seal kept for a retired key id, or undefined when none is kept or it cannot be read. */
  async function retiredSeal(keyId: string): Promise<FfiSeal | undefined> {
    try {
      const seal = (await readRetired()).find((s) => s.keyId === keyId);
      return seal ? deserialise(seal) : undefined;
    } catch {
      // empty-on-error: an unreadable item falls back to the platform key.
      return undefined;
    }
  }

  /** Forget every kept seal whose key id is no longer retired, the old data key with it. */
  async function forgetRetiredSeals(stillRetired: (keyId: string) => boolean): Promise<void> {
    if (!retiredVault) return;
    await editRetired(async () => {
      const kept = await readRetired();
      const left = kept.filter((s) => stillRetired(s.keyId));
      if (left.length === kept.length) return;
      if (left.length === 0) await retiredVault.remove();
      else await retiredVault.write(JSON.stringify(left));
    });
  }

  /**
   * Keep the held key and let go of the pending one, which never sealed
   * anything. Nothing else changes.
   */
  async function discardPendingKey(): Promise<void> {
    const run = inSlot ?? (<T>(write: () => Promise<T>) => write());
    await run(async () => {
      const held = await readEntry();
      if (!held?.pending) return;
      const { pending: _discarded, ...kept } = held;
      await writeEntry(kept);
    });
  }

  /** The key id of the pending key Change made, hex, or null when none waits to be saved. */
  async function pendingKeyId(): Promise<string | null> {
    const held = await readEntry();
    return held?.pending?.seal.keyId ?? null;
  }

  /**
   * A whole new key: data key, key id, derivation salt and recovery key, made
   * together, so the old recovery key opens nothing sealed once the new one is
   * saved. It is asked behind the device's authentication and changes nothing
   * on a refusal. The new key is written beside the held one as pending, before
   * it is shown, and the held key goes on sealing runs and the linked export
   * until the new one is saved, so a change left half way never stops backups.
   * Returns the new key as it is shown, so the screen can show it without a
   * second authentication, or null when there was no key or the device refused.
   */
  async function changeRecoveryKey(): Promise<ShownRecoveryKey | null> {
    if (!(await authenticate())) return null;
    const run = inSlot ?? (<T>(write: () => Promise<T>) => write());
    return run(async () => {
      const held = await readEntry();
      if (!held) return null;
      const made = await makeSealedKey();
      const madeOn = formatLocalDate(now());
      await writeEntry({
        ...held,
        pending: { seal: serialise(made.seal), recoveryKey: made.recoveryKey, madeOn },
      });
      return { keyId: toHex(made.seal.keyId), groups: groupsOf(made.recoveryKey), madeOn };
    });
  }

  /** A new key with the platform wrap where the device keeps one. */
  async function makeSealedKey(): Promise<{ seal: FfiSeal; recoveryKey: string }> {
    const made = engine.makeBackupKey(undefined);
    return { seal: await withPlatformWrap(made.seal), recoveryKey: made.recoveryKey };
  }

  /** A new data key and key id under `recoveryKey`, with the platform wrap where the device keeps one. */
  async function sealUnder(recoveryKey: string): Promise<FfiSeal> {
    return withPlatformWrap(engine.makeBackupKeyFor(recoveryKey, undefined));
  }

  async function withPlatformWrap(seal: FfiSeal): Promise<FfiSeal> {
    const ensured = await platform.ensurePlatformKey(toHex(seal.keyId));
    return ensured.status === 'stored'
      ? engine.wrapBackupKey(seal, ensured.key.buffer.slice(0) as ArrayBuffer)
      : seal;
  }

  /**
   * After a restore that a typed recovery key opened, keep that recovery key for
   * this phone: a new data key and key id wrapped under it, saved today and typed
   * back, because the athlete has just proved they hold it. The old data key is
   * never adopted, so two phones never write the same key id's months.
   *
   * The key is kept only when the record it opened is the newest at its
   * destination (`newest`, undefined for a file that names no destination, which is never adopted): a key typed from an older restore point may belong to
   * a retired or leaked record, and making it this phone's key would carry it
   * forward. Then, and when no key was typed (a restore the platform key opened),
   * this phone makes a new key at its first run, which the athlete saves. A held
   * key that is not saved sealed nothing and is replaced when one is adopted.
   * Nothing changes when the held key is already saved or the keychain cannot be
   * read.
   */
  async function adoptTypedRecoveryKey(
    keyId: string,
    newest: boolean | undefined
  ): Promise<AdoptOutcome> {
    const typed = opened.get(keyId);
    const run = inSlot ?? (<T>(write: () => Promise<T>) => write());
    return run(async () => {
      let held: Entry | null;
      try {
        held = await readEntry();
      } catch {
        return 'unchanged';
      }
      if (held?.savedOn) return 'unchanged';
      if (typed === undefined) return 'platform';
      if (newest === undefined) return 'unlisted';
      if (!newest) return 'older';
      const recoveryKey = normalise(typed);
      await writeEntry({
        seal: serialise(await sealUnder(recoveryKey)),
        recoveryKey,
        savedOn: formatLocalDate(now()),
        savedBy: 'typed',
        setId: setIdOf(readLibrary()),
      });
      return 'adopted';
    });
  }

  /**
   * The key id of the entry as last read or written, hex, or null. A run reads
   * it again before each upload and stops when it differs from the one it
   * started under.
   */
  function heldKeyId(): string | null {
    return currentKeyId;
  }

  /**
   * Remove the entry and the retired seals, as sign-out and a wipe do. Archives
   * keep their wraps. The marker goes first, so a removal that stops half way
   * leaves an entry the next read names again. A marker that cannot be cleared
   * is a closed library's, and the wipe that closed it takes its settings with it.
   */
  async function removeBackupKey(): Promise<void> {
    opened.clear();
    currentKeyId = null;
    try {
      marker?.clear();
    } catch {
      // empty-on-error: a wipe removes the library's settings with it, and the entry still goes.
    }
    // The retired seals go before the entry, so a removal that fails leaves the entry to retry it.
    await editRetired(async () => retiredVault?.remove());
    await vault.remove();
    holdForLinkExport?.(null);
    for (const listener of listeners) listener();
  }

  /**
   * The recovery keys held for a key id: one that opened it this session, or this library's own.
   * The library's key is offered for any id, since adopting a typed key gives the phone a new key
   * id under the same recovery key, so a ledger still naming the old id has to find it. The
   * engine refuses a key that does not open the record.
   */
  async function heldRecoveryKeys(keyId: string): Promise<string[]> {
    // empty-on-error: an unreadable keychain only skips the silent try.
    const held = await readEntry().catch(() => null);
    const known = [opened.get(keyId), held?.recoveryKey].filter(
      (key): key is string => key !== undefined
    );
    return [...new Set(known)];
  }

  /** Whether a recovery key is held for this key id, so a restore under it asks nothing. */
  async function holdsRecoveryKey(keyId: string): Promise<boolean> {
    return (await heldRecoveryKeys(keyId)).length > 0;
  }

  const encodeKey = (text: string) => new TextEncoder().encode(text).buffer as ArrayBuffer;

  /** Try the held keys in turn. Undefined when none was held or none opened it. */
  async function openWithHeldKeys<T>(
    keyId: string,
    open: (secret: ArrayBuffer) => Promise<T>
  ): Promise<{ opened: T } | undefined> {
    for (const key of await heldRecoveryKeys(keyId)) {
      try {
        return { opened: await open(encodeKey(key)) };
      } catch (error) {
        if (!isWrongSecretError(error)) throw error;
      }
    }
    return undefined;
  }

  /**
   * Open a sealed backup with a recovery key already held, and never ask. Refuses with
   * `recoveryKeyNeeded` when none opens it, for the paths that run without the athlete's tap.
   */
  async function openWithHeldRecoveryKey<T>(
    keyId: string,
    open: (secret: ArrayBuffer) => Promise<T>
  ): Promise<T> {
    const result = await openWithHeldKeys(keyId, open);
    if (!result) throw new RestoreRefusedError('recoveryKeyNeeded');
    return result.opened;
  }

  /**
   * Open a sealed backup with its recovery key. A key that opened the same key
   * id in this session, or this library's own, is tried first and asks
   * nothing. Otherwise the athlete is asked until a key opens it or they
   * cancel, which refuses the restore. A refusal other than a wrong key ends
   * the question and is thrown. `writtenAt` is when the backup was written,
   * where the caller knows it, and the prompt names its day.
   */
  async function openWithRecoveryKey<T>(
    keyId: string,
    open: (secret: ArrayBuffer) => Promise<T>,
    writtenAt?: string
  ): Promise<T> {
    const silent = await openWithHeldKeys(keyId, open);
    if (silent) return silent.opened;
    let outcome: { opened: T } | { failed: unknown } | null = null;
    const attempt = async (typed: string): Promise<boolean> => {
      try {
        outcome = { opened: await open(encodeKey(typed)) };
        opened.set(keyId, typed);
      } catch (error) {
        if (isWrongSecretError(error)) return false;
        outcome = { failed: error };
      }
      return true;
    };
    if (askRecoveryKey) await askRecoveryKey(attempt, writtenAt);
    const settled = outcome as { opened: T } | { failed: unknown } | null;
    if (settled && 'failed' in settled) throw settled.failed;
    if (!settled) throw new RestoreRefusedError('recoveryKeyNeeded');
    return settled.opened;
  }

  return {
    ensureBackupKey,
    sealForRun,
    upgradeExistingBackup,
    runSeal,
    recoveryStatus,
    recoveryTypedBack,
    recoverySetupDue,
    onRecoveryStatusChanged,
    showRecoveryKey,
    confirmRecoverySaved,
    markRecoverySaved,
    changeRecoveryKey,
    discardPendingKey,
    pendingKeyId,
    makeNewKeyForUnreadable,
    adoptTypedRecoveryKey,
    heldKeyId,
    removeBackupKey,
    retiredSeal,
    forgetRetiredSeals,
    openWithRecoveryKey,
    openWithHeldRecoveryKey,
    holdsRecoveryKey,
  };
}

let authenticator: () => Promise<boolean> = async () => false;

/**
 * Install the device's local authentication, which the Show action asks. Until
 * one is installed Show is refused.
 */
export function setRecoveryKeyAuthenticator(next: () => Promise<boolean>): void {
  authenticator = next;
}

export const backupKey = createBackupKeyOwner({
  engine,
  vault: backupKeyVault,
  platform: platformKey,
  authenticate: () => authenticator(),
  askRecoveryKey,
  inSlot: inBackupSlot,
  retireKey: (keyId) => retireBackupKey(keyId, backupCarriers),
  retiredVault: retiredSealsVault,
  libraryId: readLibraryId,
  marker: backupKeyMarker,
  now: () => new Date(),
  holdForLinkExport: (seal) => engine.holdLinkExportSeal(seal),
});

/**
 * Make every record run write under the held key, or write nothing until the
 * recovery key is saved or while the key is lost, and Show ask the device's lock.
 */
export function installBackupKey(): void {
  setRecoveryKeyAuthenticator(deviceAuthenticator);
  // The entry may already be saved from an earlier session, which no write announces.
  // Nothing is held until this lands, so a read that fails leaves that export refused.
  void backupKey
    .sealForRun()
    .then((seal) => engine.holdLinkExportSeal(seal ?? null))
    // empty-on-error: a failed read holds no key, which refuses the sealed export.
    .catch(() => undefined);
  setHeldBackupKeyIdSource(() => backupKey.heldKeyId());
  setBackupSealSource(() => backupKey.runSeal());
  setRetiredSealSource({
    read: (keyId) => backupKey.retiredSeal(keyId),
    forget: (stillRetired) => backupKey.forgetRetiredSeals(stillRetired),
  });
}
