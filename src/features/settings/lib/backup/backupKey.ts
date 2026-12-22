/**
 * The one owner of the backup key's lifecycle in TypeScript.
 *
 * A library has one data key, a recovery key and, where the device can keep
 * one that reaches a new phone, a platform key. All three are made together
 * when backup first runs, held in one keychain entry beside the credentials,
 * and no question is asked. The engine does the cryptography; this module
 * decides when to make, keep, show, change and remove the key.
 *
 * Nothing leaves the phone unencrypted and nothing is sealed under a key the
 * athlete cannot recover on a new phone. The one wrap confirmed recoverable is
 * the recovery key once the athlete has saved it: either by typing part of it
 * back, or by saying so, which the entry records as the athlete's word. Until
 * one of those a run writes nothing. The key never passes through a log.
 */

import * as SecureStore from 'expo-secure-store';
import { engine, type FfiBackupKey, type FfiSeal } from 'veloqrs';

import { platformKey } from '@/features/settings/lib/platformKey';
import { SEAL_WITHHELD, setBackupSealSource } from '@/features/settings/lib/backup/backupSeal';
import { deviceAuthenticator } from '@/features/settings/lib/deviceAuthentication';
import { askRecoveryKey } from '@/features/settings/lib/backup/recoveryKeySheet';
import {
  isWrongSecretError,
  RestoreRefusedError,
} from '@/features/settings/lib/backup/restoreRefusal';
import { CREDENTIAL_KEYCHAIN_OPTIONS } from '@/shared/app/credentialKeychain';
import { formatLocalDate } from '@/shared/time/localDay';
import { fromHex, toHex } from '@/shared/format/hex';

/** The keychain item holding the backup key entry. */
export const BACKUP_KEY_STORAGE_KEY = 'backup_key';

const GROUP = 4;

export interface BackupKeyEngine {
  makeBackupKey(platformKey: ArrayBuffer | undefined): FfiBackupKey;
  makeRecoveryKey(): string;
  wrapBackupKey(seal: FfiSeal, platformKey: ArrayBuffer): FfiSeal;
  rewrapBackupKey(seal: FfiSeal, recoveryKey: string): FfiSeal;
}

/** Where the entry is kept: the keychain, with the credentials. */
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

/** How the athlete marked the recovery key saved: typed back, or declared. */
export type SavedBy = 'typed' | 'declared';

interface Entry {
  seal: SerialSeal;
  recoveryKey: string;
  /** Local date the athlete saved the key, or null. */
  savedOn: string | null;
  /**
   * How the key was marked saved. Absent on an entry written before Skip existed,
   * when every save was typed back.
   */
  savedBy?: SavedBy | undefined;
}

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
export type AskRecoveryKey = (attempt: (typed: string) => Promise<boolean>) => Promise<boolean>;

export type RecoveryStatus = { saved: false } | { saved: true; savedOn: string };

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
}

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
}) {
  const { engine, vault, platform, authenticate, askRecoveryKey, now, holdForLinkExport } = deps;
  /** Recovery keys that opened a backup in this session, by key id, never written anywhere. */
  const opened = new Map<string, string>();

  /**
   * A read that throws is not an empty keychain: it is let through, so a
   * locked or damaged entry never leads to a new key written over it.
   */
  async function readEntry(): Promise<Entry | null> {
    const text = await vault.read();
    if (!text) return null;
    try {
      return JSON.parse(text) as Entry;
    } catch {
      throw new Error('The backup key entry in the keychain could not be read');
    }
  }

  const listeners = new Set<() => void>();

  async function writeEntry(entry: Entry): Promise<void> {
    await vault.write(JSON.stringify(entry));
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
    return { seal: deserialise(entry.seal), recoveryRequired: entry.savedOn === null };
  }

  /**
   * The held key, or a new one: the data key and key id, the platform key where
   * the device keeps one, and the recovery key, written together. A second call
   * returns the same key.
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
    if (held) return stateOf(held);
    const made = engine.makeBackupKey(undefined);
    let seal = made.seal;
    const ensured = await platform.ensurePlatformKey(toHex(seal.keyId));
    if (ensured.status === 'stored') {
      seal = engine.wrapBackupKey(seal, ensured.key.buffer.slice(0) as ArrayBuffer);
    }
    const entry: Entry = {
      seal: serialise(seal),
      recoveryKey: made.recoveryKey,
      savedOn: null,
    };
    await writeEntry(entry);
    return stateOf(entry);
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

  async function recoveryStatus(): Promise<RecoveryStatus> {
    const held = await readEntry();
    return held?.savedOn ? { saved: true, savedOn: held.savedOn } : { saved: false };
  }

  /** Whether turning backup on shows the recovery key screen: until the key is saved. */
  async function recoverySetupDue(): Promise<boolean> {
    return !(await recoveryStatus()).saved;
  }

  /**
   * The recovery key in groups of four, once the device's authentication
   * agrees. A library with no key yet gets one here, as its first run would
   * make it, so the key can be saved before that run. Null when the
   * authentication refuses.
   */
  async function showRecoveryKey(): Promise<string | null> {
    if (!(await authenticate())) return null;
    if (!(await readEntry())) await ensureBackupKey();
    const held = await readEntry();
    return held ? groupsOf(held.recoveryKey).join(' ') : null;
  }

  /** Record the key saved, on the given evidence, and return the day it was saved. */
  async function writeSaved(held: Entry, savedBy: SavedBy): Promise<string> {
    const savedOn = formatLocalDate(now());
    await writeEntry({ ...held, savedOn, savedBy });
    return savedOn;
  }

  /** Mark the key saved when every group typed back matches. */
  async function confirmRecoverySaved(typed: ConfirmGroup[]): Promise<boolean> {
    const held = await readEntry();
    if (!held || typed.length === 0) return false;
    const groups = groupsOf(held.recoveryKey);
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
   * relabelled as declared. Resolves the saved state after the call.
   */
  async function markRecoverySaved(): Promise<RecoveryStatus> {
    const held = await readEntry();
    if (!held) return { saved: false };
    if (held.savedOn) return { saved: true, savedOn: held.savedOn };
    return { saved: true, savedOn: await writeSaved(held, 'declared') };
  }

  /**
   * A new recovery key over the same data key. The next backup and every later
   * export carry the new wrap, and an archive sealed before still opens with
   * the old key and the platform key. The new key is not saved yet.
   */
  async function changeRecoveryKey(): Promise<FfiSeal | null> {
    const held = await readEntry();
    if (!held) return null;
    const recoveryKey = engine.makeRecoveryKey();
    const seal = engine.rewrapBackupKey(deserialise(held.seal), recoveryKey);
    await writeEntry({
      ...held,
      seal: serialise(seal),
      recoveryKey,
      savedOn: null,
      savedBy: undefined,
    });
    return seal;
  }

  /** Remove the entry, as sign-out and a wipe do. Archives keep their wraps. */
  async function removeBackupKey(): Promise<void> {
    opened.clear();
    await vault.remove();
    holdForLinkExport?.(null);
    for (const listener of listeners) listener();
  }

  /**
   * Open a sealed backup with its recovery key. A key that opened the same key
   * id in this session, or this library's own, is tried first and asks
   * nothing. Otherwise the athlete is asked until a key opens it or they
   * cancel, which refuses the restore. A refusal other than a wrong key ends
   * the question and is thrown.
   */
  async function openWithRecoveryKey<T>(
    keyId: string,
    open: (secret: ArrayBuffer) => Promise<T>
  ): Promise<T> {
    const encode = (text: string) => new TextEncoder().encode(text).buffer as ArrayBuffer;
    // empty-on-error: an unreadable keychain only skips the silent try, and the athlete is asked.
    const held = await readEntry().catch(() => null);
    const known = [
      opened.get(keyId),
      held && held.seal.keyId === keyId ? held.recoveryKey : undefined,
    ].filter((key): key is string => key !== undefined);
    for (const key of new Set(known)) {
      try {
        return await open(encode(key));
      } catch (error) {
        if (!isWrongSecretError(error)) throw error;
      }
    }
    let outcome: { opened: T } | { failed: unknown } | null = null;
    const attempt = async (typed: string): Promise<boolean> => {
      try {
        outcome = { opened: await open(encode(typed)) };
        opened.set(keyId, typed);
      } catch (error) {
        if (isWrongSecretError(error)) return false;
        outcome = { failed: error };
      }
      return true;
    };
    if (askRecoveryKey) await askRecoveryKey(attempt);
    const settled = outcome as { opened: T } | { failed: unknown } | null;
    if (settled && 'failed' in settled) throw settled.failed;
    if (!settled) throw new RestoreRefusedError('recoveryKeyNeeded');
    return settled.opened;
  }

  return {
    ensureBackupKey,
    sealForRun,
    upgradeExistingBackup,
    recoveryStatus,
    recoverySetupDue,
    onRecoveryStatusChanged,
    showRecoveryKey,
    confirmRecoverySaved,
    markRecoverySaved,
    changeRecoveryKey,
    removeBackupKey,
    openWithRecoveryKey,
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
  vault: {
    read: () => SecureStore.getItemAsync(BACKUP_KEY_STORAGE_KEY, CREDENTIAL_KEYCHAIN_OPTIONS),
    write: (value) =>
      SecureStore.setItemAsync(BACKUP_KEY_STORAGE_KEY, value, CREDENTIAL_KEYCHAIN_OPTIONS),
    remove: () => SecureStore.deleteItemAsync(BACKUP_KEY_STORAGE_KEY, CREDENTIAL_KEYCHAIN_OPTIONS),
  },
  platform: platformKey,
  authenticate: () => authenticator(),
  askRecoveryKey,
  now: () => new Date(),
  holdForLinkExport: (seal) => engine.holdLinkExportSeal(seal),
});

/**
 * Make every record run write under the held key, or write nothing until the
 * recovery key is saved, and Show ask the device's lock. A run happens only
 * with a carrier on, so a run with no key held is the upgrade from a plain
 * backup.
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
  setBackupSealSource(async () => {
    await backupKey.upgradeExistingBackup({ carrierOn: true });
    return (await backupKey.sealForRun()) ?? SEAL_WITHHELD;
  });
}
