/**
 * The one owner of the backup key's lifecycle in TypeScript.
 *
 * A library has one data key, a recovery key and, where the device can keep
 * one that reaches a new phone, a platform key. All three are made together
 * when backup first runs, held in one keychain entry beside the credentials,
 * and no question is asked. The engine does the cryptography; this module
 * decides when to make, keep, show, change and remove the key.
 *
 * Where there is no platform key the recovery key is the only way in, so a run
 * keeps writing the plain backup until the athlete has typed part of it back.
 * The key never passes through a log.
 */

import * as SecureStore from 'expo-secure-store';
import { engine, type FfiBackupKey, type FfiSeal } from 'veloqrs';

import { platformKey } from '@/features/settings/lib/platformKey';
import { setBackupSealSource } from '@/features/settings/lib/backupSeal';
import { CREDENTIAL_KEYCHAIN_OPTIONS } from '@/shared/app/credentialKeychain';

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

interface Entry {
  seal: SerialSeal;
  recoveryKey: string;
  /** Local date the athlete typed part of the key back, or null. */
  savedOn: string | null;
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

export type RecoveryStatus = { saved: false } | { saved: true; savedOn: string };

export interface ConfirmGroup {
  /** Zero-based position of the group of four in the key. */
  index: number;
  text: string;
}

function hex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer), (b) => b.toString(16).padStart(2, '0')).join('');
}

function unhex(text: string): ArrayBuffer {
  const bytes = new Uint8Array(text.length / 2);
  for (let at = 0; at < bytes.length; at += 1) {
    bytes[at] = parseInt(text.slice(at * 2, at * 2 + 2), 16);
  }
  return bytes.buffer as ArrayBuffer;
}

function serialise(seal: FfiSeal): SerialSeal {
  return {
    dek: hex(seal.dek),
    keyId: hex(seal.keyId),
    kdfMKib: seal.kdfMKib,
    kdfT: seal.kdfT,
    kdfP: seal.kdfP,
    kdfSalt: hex(seal.kdfSalt),
    wraps: seal.wraps.map((w) => ({ by: w.by, nonce: hex(w.nonce), wrapped: hex(w.wrapped) })),
  };
}

function deserialise(seal: SerialSeal): FfiSeal {
  return {
    dek: unhex(seal.dek),
    keyId: unhex(seal.keyId),
    kdfMKib: seal.kdfMKib,
    kdfT: seal.kdfT,
    kdfP: seal.kdfP,
    kdfSalt: unhex(seal.kdfSalt),
    wraps: seal.wraps.map((w) => ({
      by: w.by,
      nonce: unhex(w.nonce),
      wrapped: unhex(w.wrapped),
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

function hasPlatformWrap(seal: SerialSeal): boolean {
  return seal.wraps.some((w) => w.by === 'platform');
}

export interface BackupKeyState {
  seal: FfiSeal | undefined;
  /** No platform wrap and the recovery key not yet typed back. */
  recoveryRequired: boolean;
}

export function createBackupKeyOwner(deps: {
  engine: BackupKeyEngine;
  vault: BackupKeyVault;
  platform: PlatformKeys;
  /** The device's local authentication. False refuses. */
  authenticate: () => Promise<boolean>;
  now: () => Date;
}) {
  const { engine, vault, platform, authenticate, now } = deps;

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

  async function writeEntry(entry: Entry): Promise<void> {
    await vault.write(JSON.stringify(entry));
  }

  function stateOf(entry: Entry): BackupKeyState {
    const required = !hasPlatformWrap(entry.seal) && entry.savedOn === null;
    return { seal: deserialise(entry.seal), recoveryRequired: required };
  }

  /**
   * The held key, or a new one: the data key and key id, the platform key where
   * the device keeps one, and the recovery key, written together. A second call
   * returns the same key.
   */
  async function ensureBackupKey(): Promise<BackupKeyState> {
    const held = await readEntry();
    if (held) return stateOf(held);
    const made = engine.makeBackupKey(undefined);
    let seal = made.seal;
    const ensured = await platform.ensurePlatformKey(hex(seal.keyId));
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
   * The seal a record run writes under. Undefined keeps the plain backup: no
   * key is held, or the device has no platform wrap and the recovery key is
   * not yet typed back.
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

  /**
   * The recovery key in groups of four, once the device's authentication
   * agrees. Null when it refuses or no key is held.
   */
  async function showRecoveryKey(): Promise<string | null> {
    const held = await readEntry();
    if (!held) return null;
    if (!(await authenticate())) return null;
    return groupsOf(held.recoveryKey).join(' ');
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
    await writeEntry({ ...held, savedOn: now().toISOString().slice(0, 10) });
    return true;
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
    await writeEntry({ seal: serialise(seal), recoveryKey, savedOn: null });
    return seal;
  }

  /** Remove the entry, as sign-out and a wipe do. Archives keep their wraps. */
  async function removeBackupKey(): Promise<void> {
    await vault.remove();
  }

  return {
    ensureBackupKey,
    sealForRun,
    upgradeExistingBackup,
    recoveryStatus,
    showRecoveryKey,
    confirmRecoverySaved,
    changeRecoveryKey,
    removeBackupKey,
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
  now: () => new Date(),
});

/**
 * Make every record run write under the held key. A run happens only with a
 * carrier on, so a run with no key held is the upgrade from a plain backup.
 */
export function installBackupKey(): void {
  setBackupSealSource(async () => {
    await backupKey.upgradeExistingBackup({ carrierOn: true });
    return backupKey.sealForRun();
  });
}
