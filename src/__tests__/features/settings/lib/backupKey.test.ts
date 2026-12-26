import * as SecureStore from 'expo-secure-store';
import type { FfiSeal } from 'veloqrs';
import {
  backupKeyVault,
  createBackupKeyOwner,
  isBackupKeyLost,
  pickConfirmGroups,
  type BackupKeyEngine,
  type BackupKeyMarker,
  type BackupKeyVault,
} from '@/features/settings/lib/backup/backupKey';
import { SEAL_WITHHELD } from '@/features/settings/lib/backup/backupSeal';
import { KEYCHAIN_ACCESS_GROUP } from '@/shared/app/credentialKeychain';
import { toHex } from '@/shared/format/hex';

const seal = (): FfiSeal => ({
  dek: new Uint8Array(32).fill(1).buffer as ArrayBuffer,
  keyId: new Uint8Array(8).fill(2).buffer as ArrayBuffer,
  kdfMKib: 1,
  kdfT: 1,
  kdfP: 1,
  kdfSalt: new Uint8Array(16).fill(3).buffer as ArrayBuffer,
  wraps: [],
});

function owner() {
  let stored: string | null = null;
  const held: (FfiSeal | null)[] = [];
  const keys = {
    engine: {
      makeBackupKey: () => ({ seal: seal(), recoveryKey: 'ABCDEFGHJKLMNPQRSTUVWXYZ23' }),
      makeBackupKeyFor: () => seal(),
      wrapBackupKey: (s: FfiSeal) => s,
    },
    vault: {
      read: async () => stored,
      write: async (value: string) => {
        stored = value;
      },
      remove: async () => {
        stored = null;
      },
    },
    platform: { ensurePlatformKey: async () => ({ status: 'recovery-required' as const }) },
    authenticate: async () => true,
    now: () => new Date('2026-12-04T00:00:00Z'),
    holdForLinkExport: (next: FfiSeal | null) => {
      held.push(next);
    },
  };
  return { backup: createBackupKeyOwner(keys), held };
}

/**
 * Scenario: a linked browser's sealed export seals under the key the phone
 * holds in the keychain.
 * Expected behaviour: the engine is handed the key only once the recovery key
 * is saved, and is cleared when the key is removed.
 */
describe('the key a linked browser export seals under', () => {
  it('is held only after the recovery key is typed back, and cleared on removal', async () => {
    const { backup, held } = owner();

    await backup.ensureBackupKey();
    expect(held).toEqual([null]);

    const groups = 'ABCDEFGHJKLMNPQRSTUVWXYZ23'.match(/.{1,4}/g) ?? [];
    expect(
      await backup.confirmRecoverySaved(
        [
          { index: 0, text: groups[0]! },
          { index: 1, text: groups[1]! },
        ],
        backup.heldKeyId()!
      )
    ).toBe(true);
    expect(held).toHaveLength(2);
    expect(held[1]).not.toBeNull();

    await backup.removeBackupKey();
    expect(held[2]).toBeNull();
  });

  it('keeps the saved key while a changed key is not yet saved', async () => {
    const { backup, held } = owner();
    await backup.ensureBackupKey();
    await backup.confirmRecoverySaved([{ index: 0, text: 'ABCD' }], backup.heldKeyId()!);
    const writes = held.length;
    await backup.changeRecoveryKey();
    expect(held[held.length - 1]).not.toBeNull();
    expect(held.slice(writes).every((seal) => seal !== null)).toBe(true);
  });
});

/**
 * Scenario: the backup key entry is read only by the app, and the device's extensions cannot
 * reach it, so it is kept in the app's own keychain group.
 *
 * Expected behaviour: the entry is written with no access group, and a save deletes any copy the
 * shared group still holds.
 */
describe('the keychain the backup key entry is kept in', () => {
  it('writes the entry with no access group and clears the shared copy', async () => {
    await backupKeyVault.write('entry');

    expect(SecureStore.setItemAsync).toHaveBeenLastCalledWith('backup_key', 'entry', {
      keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
    });
    expect(SecureStore.deleteItemAsync).toHaveBeenLastCalledWith(
      'backup_key',
      expect.objectContaining({ accessGroup: KEYCHAIN_ACCESS_GROUP })
    );
  });
});

/**
 * Scenario: turning backup on makes one data key, a platform key and a
 * recovery key per library and keeps them in one keychain entry, and an
 * athlete upgrading with backup already on gets a key with no step of their
 * own.
 *
 * Expected behaviour: a second run reads the same key, no run is sealed until
 * the recovery key is typed back on any device, Change keeps the data key
 * under a new recovery key that must be saved again, and sign-out removes the
 * entry.
 */
describe('backupKey', () => {
  const KEY_ID = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);

  const DEK = new Uint8Array(32).fill(9);

  const RECOVERY = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

  function sealWith(by: string[], recovery = RECOVERY): FfiSeal {
    return {
      dek: DEK.buffer.slice(0) as ArrayBuffer,
      keyId: KEY_ID.buffer.slice(0) as ArrayBuffer,
      kdfMKib: 8,
      kdfT: 1,
      kdfP: 1,
      kdfSalt: new Uint8Array(16).buffer as ArrayBuffer,
      wraps: by.map((role) => ({
        by: role,
        nonce: new Uint8Array(12).buffer as ArrayBuffer,
        wrapped: new TextEncoder().encode(`${role}:${recovery}`).buffer as ArrayBuffer,
      })),
    } as FfiSeal;
  }

  function fakeEngine(): BackupKeyEngine & { made: number } {
    const engine: BackupKeyEngine & { made: number } = {
      made: 0,
      makeBackupKey: jest.fn((): { seal: FfiSeal; recoveryKey: string } => {
        engine.made += 1;
        const seal = sealWith(['recovery']);
        if (engine.made > 1) {
          new Uint8Array(seal.dek).fill(10 + engine.made);
          new Uint8Array(seal.keyId).fill(20 + engine.made);
        }
        return { seal, recoveryKey: engine.made > 1 ? 'MADEANEWKEYMADEANEWKEYAB' : RECOVERY };
      }),
      makeBackupKeyFor: jest.fn((recoveryKey: string): FfiSeal => {
        engine.made += 1;
        const seal = sealWith(['recovery'], recoveryKey.replace(/[\s-]/g, '').toUpperCase());
        new Uint8Array(seal.dek).fill(10 + engine.made);
        new Uint8Array(seal.keyId).fill(20 + engine.made);
        return seal;
      }),
      wrapBackupKey: jest.fn((seal: FfiSeal) => ({
        ...seal,
        wraps: sealWith([...seal.wraps.map((w) => w.by), 'platform']).wraps,
      })),
    };
    return engine;
  }

  function memoryVault() {
    const held = new Map<string, string>();
    const vault: BackupKeyVault = {
      read: jest.fn(async () => held.get('entry') ?? null),
      write: jest.fn(async (value: string) => {
        held.set('entry', value);
      }),
      remove: jest.fn(async () => {
        held.delete('entry');
      }),
    };
    return { vault, held };
  }

  function platform(available: boolean) {
    const keys = new Map<string, Uint8Array>();
    return {
      ensurePlatformKey: jest.fn(async (id: string) => {
        if (!available) return { status: 'recovery-required' as const };
        if (!keys.has(id)) keys.set(id, new Uint8Array(32).fill(5));
        return { status: 'stored' as const, key: keys.get(id)! };
      }),
    };
  }

  const NOW = new Date(2026, 11, 3, 12, 0);

  function owner(
    opts: {
      available?: boolean;
      authenticated?: boolean;
      ask?: (attempt: (typed: string) => Promise<boolean>, writtenAt?: string) => Promise<boolean>;
      now?: Date;
      retireKey?: (keyId: string) => Promise<void>;
      inSlot?: <T>(write: () => Promise<T>) => Promise<T>;
      library?: () => string | null;
      marker?: BackupKeyMarker;
      retiredVault?: BackupKeyVault;
    } = {}
  ) {
    const engine = fakeEngine();
    const { vault, held } = memoryVault();
    const keys = platform(opts.available ?? true);
    const instance = createBackupKeyOwner({
      engine,
      vault,
      platform: keys,
      authenticate: async () => opts.authenticated ?? true,
      askRecoveryKey: opts.ask,
      now: () => opts.now ?? NOW,
      retireKey: opts.retireKey,
      inSlot: opts.inSlot,
      libraryId: opts.library,
      marker: opts.marker,
      retiredVault: opts.retiredVault,
    });
    return { instance, engine, vault, held, keys };
  }

  /** The engine setting the marker is kept in, held in memory. */
  function memoryMarker() {
    const box: { value: string | null } = { value: null };
    const marker: BackupKeyMarker = {
      read: jest.fn(() => box.value),
      write: jest.fn((keyId: string) => {
        box.value = keyId;
      }),
      clear: jest.fn(() => {
        box.value = null;
      }),
    };
    return { marker, box };
  }

  /** The shape the engine throws for a key that opens nothing: `message` is the class name. */
  const WRONG = Object.assign(new Error('VeloqError.Database'), {
    tag: 'Database',
    inner: { msg: 'The secret does not open this backup' },
  });

  function opener(opensWith: string) {
    return jest.fn(async (secret: ArrayBuffer) => {
      const typed = new TextDecoder().decode(secret).replace(/[\s-]/g, '').toUpperCase();
      if (typed !== opensWith) throw WRONG;
      return 'restored';
    });
  }

  /** The athlete types each key in turn until one is taken, then cancels if none was. */
  function typing(...keys: string[]) {
    const answers: boolean[] = [];
    const ask = jest.fn(async (attempt: (typed: string) => Promise<boolean>) => {
      for (const key of keys) {
        const taken = await attempt(key);
        answers.push(taken);
        if (taken) return true;
      }
      return false;
    });
    return { ask, answers };
  }

  describe('ensureBackupKey', () => {
    it('makes one key and hands the same data key to a second run', async () => {
      const { instance, engine, vault } = owner();

      const first = await instance.ensureBackupKey();
      const second = await instance.ensureBackupKey();

      expect(engine.made).toBe(1);
      expect(vault.write).toHaveBeenCalledTimes(1);
      expect(first.recoveryRequired).toBe(true);
      expect(second.seal && Array.from(new Uint8Array(second.seal.dek))).toEqual(Array.from(DEK));
      expect(first.seal?.wraps.map((w) => w.by)).toEqual(['recovery', 'platform']);
    });

    it('keeps the entry readable by a fresh owner over the same keychain', async () => {
      const a = owner();
      await a.instance.ensureBackupKey();
      const again = createBackupKeyOwner({
        engine: a.engine,
        vault: a.vault,
        platform: a.keys,
        authenticate: async () => true,
        now: () => NOW,
      });
      await again.ensureBackupKey();
      expect(a.engine.made).toBe(1);
    });

    it('reports the recovery key required with no platform wrap, and runs plain until it is confirmed', async () => {
      const { instance, keys } = owner({ available: false });

      const made = await instance.ensureBackupKey();

      expect(keys.ensurePlatformKey).toHaveBeenCalled();
      expect(made.recoveryRequired).toBe(true);
      expect(await instance.sealForRun()).toBeUndefined();

      expect(
        await instance.confirmRecoverySaved([{ index: 0, text: 'abcd' }], instance.heldKeyId()!)
      ).toBe(true);
      expect((await instance.sealForRun())?.wraps.map((w) => w.by)).toEqual(['recovery']);
      expect((await instance.ensureBackupKey()).recoveryRequired).toBe(false);
    });
  });

  describe('a run and the recovery key screen at once', () => {
    it('makes one key, so the backup is sealed under the key the athlete is shown', async () => {
      const { instance, engine, vault } = owner();

      const [run, screen] = await Promise.all([
        instance.ensureBackupKey(),
        instance.ensureBackupKey(),
      ]);

      expect(engine.made).toBe(1);
      expect(vault.write).toHaveBeenCalledTimes(1);
      expect(run.seal && Array.from(new Uint8Array(run.seal.keyId))).toEqual(
        screen.seal && Array.from(new Uint8Array(screen.seal.keyId))
      );
    });
  });

  describe('an unreadable keychain', () => {
    it('makes no new key over the one it cannot read', async () => {
      const { instance, engine, vault } = owner();
      await instance.ensureBackupKey();
      (vault.read as jest.Mock).mockRejectedValueOnce(new Error('keychain locked'));

      await expect(instance.ensureBackupKey()).rejects.toThrow('keychain locked');

      expect(engine.made).toBe(1);
      expect(vault.write).toHaveBeenCalledTimes(1);
    });
  });

  /**
   * Scenario: the athlete saved their recovery key, then the phone's keystore lost the key that
   * decrypts the keychain entry, so the vault answers null as if no key had ever been made.
   *
   * Expected behaviour: the marker kept outside the keychain says a key was held, so no second key
   * is made without the athlete's tap, runs write nothing, and the screen is told the key is lost.
   */
  describe('a key the keystore lost', () => {
    async function savedThenLost() {
      const { marker, box } = memoryMarker();
      const made = owner({ marker });
      await made.instance.ensureBackupKey();
      await made.instance.markRecoverySaved(made.instance.heldKeyId()!);
      made.held.delete('entry');
      return { ...made, marker, box };
    }

    it('makes no second key and answers lost, at a run and at the seal source', async () => {
      const { instance, engine, vault } = await savedThenLost();
      const writes = (vault.write as jest.Mock).mock.calls.length;

      const state = await instance.ensureBackupKey();

      expect(state.lost).toBe(true);
      expect(state.seal).toBeUndefined();
      expect(await instance.runSeal()).toBe(SEAL_WITHHELD);
      expect(await instance.sealForRun()).toBeUndefined();
      expect(engine.made).toBe(1);
      expect(vault.write).toHaveBeenCalledTimes(writes);
    });

    it('tells the recovery key screen the key is lost rather than showing a new one', async () => {
      const { instance, engine } = await savedThenLost();

      const refusal: unknown = await instance.showRecoveryKey().then(
        () => null,
        (error: unknown) => error
      );

      expect(isBackupKeyLost(refusal)).toBe(true);
      expect(engine.made).toBe(1);
    });

    it("makes a new key only on the athlete's tap, which ends the lost state", async () => {
      const { instance, engine, box } = await savedThenLost();

      const shown = await instance.makeNewKeyForUnreadable();

      expect(engine.made).toBe(2);
      expect(box.value).toBe(shown?.keyId);
      const state = await instance.ensureBackupKey();
      expect(state.lost).toBe(false);
      expect(state.recoveryRequired).toBe(true);
      expect(engine.made).toBe(2);
    });

    it('holds the key id only, written after the entry', async () => {
      const { marker, box } = memoryMarker();
      const { instance, vault } = owner({ marker });

      await instance.ensureBackupKey();

      expect(box.value).toBe(instance.heldKeyId());
      expect((vault.write as jest.Mock).mock.invocationCallOrder[0]).toBeLessThan(
        (marker.write as jest.Mock).mock.invocationCallOrder[0]!
      );
    });

    it('writes no marker when the entry could not be written', async () => {
      const { marker, box } = memoryMarker();
      const { instance, vault } = owner({ marker });
      (vault.write as jest.Mock).mockRejectedValueOnce(new Error('keychain full'));

      await expect(instance.ensureBackupKey()).rejects.toThrow('keychain full');

      expect(box.value).toBeNull();
    });

    it('repairs a missing marker when an entry is read, so a later loss is seen', async () => {
      const { marker, box } = memoryMarker();
      const before = owner();
      await before.instance.ensureBackupKey();
      const after = createBackupKeyOwner({
        engine: before.engine,
        vault: before.vault,
        platform: before.keys,
        authenticate: async () => true,
        now: () => NOW,
        marker,
      });

      await after.recoveryStatus();
      expect(box.value).toBe(after.heldKeyId());

      before.held.delete('entry');
      expect((await after.ensureBackupKey()).lost).toBe(true);
      expect(before.engine.made).toBe(1);
    });

    it('clears the marker on removal, so the next first run makes a key', async () => {
      const { instance, engine, box } = await savedThenLost();

      await instance.removeBackupKey();

      expect(box.value).toBeNull();
      const state = await instance.ensureBackupKey();
      expect(state.lost).toBe(false);
      expect(engine.made).toBe(2);
    });

    it('still removes the entry when the marker cannot be cleared', async () => {
      const { marker } = memoryMarker();
      const { instance, held } = owner({ marker });
      await instance.ensureBackupKey();
      (marker.clear as jest.Mock).mockImplementationOnce(() => {
        throw new Error('library closed');
      });

      await instance.removeBackupKey();

      expect(held.size).toBe(0);
    });

    it('makes no key when the vault is empty and the marker cannot be read', async () => {
      const { marker } = memoryMarker();
      (marker.read as jest.Mock).mockImplementation(() => {
        throw new Error('library closed');
      });
      const { instance, engine } = owner({ marker });

      await expect(instance.ensureBackupKey()).rejects.toThrow('library closed');

      expect(engine.made).toBe(0);
    });

    it('makes the first key on a phone that never held one', async () => {
      const { marker, box } = memoryMarker();
      const { instance, engine } = owner({ marker });

      const state = await instance.ensureBackupKey();

      expect(state.lost).toBe(false);
      expect(engine.made).toBe(1);
      expect(box.value).toBe(instance.heldKeyId());
    });
  });

  describe('the day a backup was written, told to the recovery key prompt', () => {
    it('hands the written time to the prompt, and nothing when the backup names none', async () => {
      const ask = jest.fn(async () => false);
      const { instance } = owner({ ask });

      await instance
        .openWithRecoveryKey('0102030405060708', async () => 1, '2026-11-20T08:00:00Z')
        .catch(() => {});
      await instance.openWithRecoveryKey('0102030405060708', async () => 1).catch(() => {});

      expect(ask).toHaveBeenNthCalledWith(1, expect.any(Function), '2026-11-20T08:00:00Z');
      expect(ask).toHaveBeenNthCalledWith(2, expect.any(Function), undefined);
    });
  });

  describe('the recovery key row', () => {
    it('reads Not saved yet, then Saved on the date once two groups are typed back', async () => {
      const { instance } = owner();
      await instance.ensureBackupKey();
      expect(await instance.recoveryStatus()).toEqual({ saved: false });

      expect(
        await instance.confirmRecoverySaved(
          [
            { index: 1, text: 'efgh' },
            { index: 3, text: 'MNOP' },
          ],
          instance.heldKeyId()!
        )
      ).toBe(true);
      expect(await instance.recoveryStatus()).toEqual({
        saved: true,
        savedOn: '2026-12-03',
        madeOn: '2026-12-03',
      });
    });

    it('stores the saved day as the local calendar day, not the UTC day, after local midnight', async () => {
      const { instance } = owner({ now: new Date(2026, 11, 3, 0, 30) });
      await instance.ensureBackupKey();
      await instance.confirmRecoverySaved(
        [
          { index: 1, text: 'efgh' },
          { index: 3, text: 'MNOP' },
        ],
        instance.heldKeyId()!
      );
      expect(await instance.recoveryStatus()).toEqual({
        saved: true,
        savedOn: '2026-12-03',
        madeOn: '2026-12-03',
      });
    });

    it('stores the saved day as the local calendar day, not the UTC day, late in the evening', async () => {
      const { instance } = owner({ now: new Date(2026, 11, 2, 23, 30) });
      await instance.ensureBackupKey();
      await instance.confirmRecoverySaved(
        [
          { index: 1, text: 'efgh' },
          { index: 3, text: 'MNOP' },
        ],
        instance.heldKeyId()!
      );
      expect(await instance.recoveryStatus()).toEqual({
        saved: true,
        savedOn: '2026-12-02',
        madeOn: '2026-12-02',
      });
    });

    it('does not mark it saved on a wrong group', async () => {
      const { instance } = owner();
      await instance.ensureBackupKey();
      expect(
        await instance.confirmRecoverySaved([{ index: 1, text: 'zzzz' }], instance.heldKeyId()!)
      ).toBe(false);
      expect(await instance.recoveryStatus()).toEqual({ saved: false });
    });

    it('does not mark it saved under a key id that is not the one held', async () => {
      const { instance } = owner();
      await instance.ensureBackupKey();
      expect(
        await instance.confirmRecoverySaved([{ index: 0, text: 'ABCD' }], 'ffffffffffffffff')
      ).toBe(false);
      expect(await instance.recoveryStatus()).toEqual({ saved: false });
    });

    it('shows the key in groups of four only after the device authenticates', async () => {
      const refused = owner({ authenticated: false });
      await refused.instance.ensureBackupKey();
      await expect(refused.instance.showRecoveryKey()).resolves.toBeNull();

      const allowed = owner();
      await allowed.instance.ensureBackupKey();
      await expect(allowed.instance.showRecoveryKey()).resolves.toEqual({
        keyId: '0102030405060708',
        groups: ['ABCD', 'EFGH', 'IJKL', 'MNOP', 'QRST', 'UVWX', 'YZ'],
        madeOn: '2026-12-03',
      });
    });

    it('makes the key on Show when no run has made one yet, so it can be saved first', async () => {
      const { instance, engine } = owner();
      await expect(instance.showRecoveryKey()).resolves.toEqual({
        keyId: '0102030405060708',
        groups: ['ABCD', 'EFGH', 'IJKL', 'MNOP', 'QRST', 'UVWX', 'YZ'],
        madeOn: '2026-12-03',
      });
      expect(engine.made).toBe(1);
    });

    it('makes no key when the device refuses Show', async () => {
      const { instance, engine } = owner({ authenticated: false });
      await expect(instance.showRecoveryKey()).resolves.toBeNull();
      expect(engine.made).toBe(0);
    });
  });

  describe('nothing leaves the phone until the recovery key is saved', () => {
    it('writes nothing under a platform wrap alone, and seals once two groups are typed back', async () => {
      const { instance } = owner();
      const made = await instance.ensureBackupKey();

      expect(made.seal?.wraps.map((w) => w.by)).toEqual(['recovery', 'platform']);
      expect(made.recoveryRequired).toBe(true);
      expect(await instance.sealForRun()).toBeUndefined();
      expect(await instance.recoverySetupDue()).toBe(true);

      await instance.confirmRecoverySaved([{ index: 0, text: 'ABCD' }], instance.heldKeyId()!);
      expect((await instance.sealForRun())?.wraps.map((w) => w.by)).toEqual([
        'recovery',
        'platform',
      ]);
      expect(await instance.recoverySetupDue()).toBe(false);
    });

    it('asks for the key on a device with no platform wrap too, and before any key is made', async () => {
      const { instance, engine } = owner({ available: false });
      expect(await instance.recoverySetupDue()).toBe(true);
      expect(engine.made).toBe(0);
      await instance.ensureBackupKey();
      expect(await instance.recoverySetupDue()).toBe(true);
    });
  });

  describe('markRecoverySaved', () => {
    it("marks an unsaved key saved on the athlete's word, which releases the backups it held", async () => {
      const { instance, held } = owner();
      await instance.ensureBackupKey();
      expect(await instance.sealForRun()).toBeUndefined();

      await expect(instance.markRecoverySaved(instance.heldKeyId()!)).resolves.toEqual({
        saved: true,
        savedOn: '2026-12-03',
      });

      expect(await instance.recoveryStatus()).toEqual({
        saved: true,
        savedOn: '2026-12-03',
        madeOn: '2026-12-03',
      });
      expect(await instance.recoverySetupDue()).toBe(false);
      expect((await instance.sealForRun())?.wraps.map((w) => w.by)).toEqual([
        'recovery',
        'platform',
      ]);
      expect(JSON.parse(held.get('entry')!).savedBy).toBe('declared');
    });

    it('keeps the typed-back confirmation when the key is already saved', async () => {
      const { instance, held } = owner();
      await instance.ensureBackupKey();
      await instance.confirmRecoverySaved([{ index: 0, text: 'ABCD' }], instance.heldKeyId()!);

      await instance.markRecoverySaved(instance.heldKeyId()!);

      expect(JSON.parse(held.get('entry')!).savedBy).toBe('typed');
    });

    it('does nothing without a key', async () => {
      const { instance, held } = owner();
      await expect(instance.markRecoverySaved('0102030405060708')).resolves.toBeNull();
      expect(held.size).toBe(0);
    });

    it('refuses a key id that is not the one held, and marks nothing', async () => {
      const { instance, held } = owner();
      await instance.ensureBackupKey();
      const entry = held.get('entry');

      await expect(instance.markRecoverySaved('ffffffffffffffff')).resolves.toBeNull();

      expect(held.get('entry')).toBe(entry);
      expect(await instance.recoveryStatus()).toEqual({ saved: false });
    });

    it('refuses the key a change replaced, so a screen still showing it marks nothing', async () => {
      const { instance } = owner();
      await instance.ensureBackupKey();
      const replaced = instance.heldKeyId()!;
      const changed = await instance.changeRecoveryKey();
      await instance.markRecoverySaved(changed!.keyId);

      await expect(instance.markRecoverySaved(replaced)).resolves.toBeNull();
      expect(await instance.recoveryStatus()).toMatchObject({ saved: true });
    });
  });

  describe('recoveryTypedBack', () => {
    it("is false while the key is unsaved, and after it is marked saved on the athlete's word", async () => {
      const { instance: backup } = owner();
      await backup.ensureBackupKey();
      expect(await backup.recoveryTypedBack()).toBe(false);

      await backup.markRecoverySaved(backup.heldKeyId()!);
      expect(await backup.recoveryTypedBack()).toBe(false);
    });

    it('is true once two groups are typed back', async () => {
      const { instance: backup } = owner();
      await backup.ensureBackupKey();
      const groups = 'ABCDEFGHJKLMNPQRSTUVWXYZ23'.match(/.{1,4}/g) ?? [];

      await backup.confirmRecoverySaved(
        [
          { index: 0, text: groups[0]! },
          { index: 1, text: groups[1]! },
        ],
        backup.heldKeyId()!
      );
      expect(await backup.recoveryTypedBack()).toBe(true);
    });

    it('stays true while a changed key is not yet saved, and is false once it is saved on their word', async () => {
      const { instance: backup } = owner();
      await backup.ensureBackupKey();
      const groups = 'ABCDEFGHJKLMNPQRSTUVWXYZ23'.match(/.{1,4}/g) ?? [];
      await backup.confirmRecoverySaved(
        [
          { index: 0, text: groups[0]! },
          { index: 1, text: groups[1]! },
        ],
        backup.heldKeyId()!
      );

      const changed = await backup.changeRecoveryKey();
      expect(await backup.recoveryTypedBack()).toBe(true);

      await backup.markRecoverySaved(changed!.keyId);
      expect(await backup.recoveryTypedBack()).toBe(false);
    });
  });

  describe('pickConfirmGroups', () => {
    it('picks two distinct groups in key order', () => {
      const draws = [0.9, 0.9, 0.1];
      expect(pickConfirmGroups(7, () => draws.shift()!)).toEqual([0, 6]);
    });

    it('picks the one group of a one-group key', () => {
      expect(pickConfirmGroups(1, () => 0.5)).toEqual([0]);
    });
  });

  describe('changeRecoveryKey', () => {
    it('makes a new data key, key id and recovery key, unsaved, with no wrap from before', async () => {
      const { instance, engine } = owner();
      const before = await instance.ensureBackupKey();
      await instance.confirmRecoverySaved([{ index: 0, text: 'ABCD' }], instance.heldKeyId()!);

      const changed = await instance.changeRecoveryKey();

      expect(engine.made).toBe(2);
      expect(changed).toEqual({
        keyId: '1616161616161616',
        groups: ['MADE', 'ANEW', 'KEYM', 'ADEA', 'NEWK', 'EYAB'],
        madeOn: '2026-12-03',
      });
      expect(await instance.recoveryStatus()).toMatchObject({ saved: true });
      expect(await instance.showRecoveryKey()).toEqual(changed);
      expect(toHex((await instance.sealForRun())!.keyId)).toBe('0102030405060708');
      expect(instance.heldKeyId()).toBe('0102030405060708');

      await instance.confirmRecoverySaved([{ index: 0, text: 'MADE' }], changed!.keyId);
      const sealed = (await instance.sealForRun())!;
      expect(Array.from(new Uint8Array(sealed.dek))).not.toEqual(
        Array.from(new Uint8Array(before.seal!.dek))
      );
      expect(sealed.wraps.map((w) => w.by)).toEqual(['recovery', 'platform']);
      expect(instance.heldKeyId()).toBe(changed!.keyId);
    });

    it('changes nothing when the device authentication refuses', async () => {
      const { instance, engine, held } = owner({ authenticated: false });
      await instance.ensureBackupKey();
      const entry = held.get('entry');

      await expect(instance.changeRecoveryKey()).resolves.toBeNull();

      expect(engine.made).toBe(1);
      expect(held.get('entry')).toBe(entry);
    });

    it('retires nothing until the new key is saved, then retires the old key id before the swap', async () => {
      const order: string[] = [];
      const retireKey = jest.fn(async (keyId: string) => {
        order.push(`retire:${keyId}`);
      });
      const { instance, vault } = owner({ retireKey });
      await instance.ensureBackupKey();
      const write = vault.write as jest.Mock;
      const store = write.getMockImplementation()!;
      write.mockImplementation(async (value: string) => {
        order.push('write');
        await store(value);
      });

      const changed = await instance.changeRecoveryKey();
      expect(order).toEqual(['write']);

      order.length = 0;
      await instance.markRecoverySaved(changed!.keyId);
      expect(order).toEqual(['retire:0102030405060708', 'write']);
    });

    it('writes the pending key to the keychain before it is shown', async () => {
      const { instance, vault } = owner();
      await instance.ensureBackupKey();
      const changed = await instance.changeRecoveryKey();
      const stored = JSON.parse((await vault.read())!);
      expect(stored.pending.seal.keyId).toBe(changed!.keyId);
      expect(stored.seal.keyId).toBe('0102030405060708');
    });

    it('keeps sealing under the held key through a change left half way, across a restart', async () => {
      const { instance, vault, engine } = owner();
      await instance.ensureBackupKey();
      await instance.markRecoverySaved(instance.heldKeyId()!);
      await instance.changeRecoveryKey();

      const restarted = createBackupKeyOwner({
        engine,
        vault,
        platform: { ensurePlatformKey: async () => ({ status: 'recovery-required' as const }) },
        authenticate: async () => true,
        now: () => new Date('2026-12-04T00:00:00Z'),
      });
      expect(toHex((await restarted.sealForRun())!.keyId)).toBe('0102030405060708');
    });

    it('leaves the held key in use when the pending key is discarded', async () => {
      const retireKey = jest.fn(async () => undefined);
      const { instance } = owner({ retireKey });
      await instance.ensureBackupKey();
      await instance.markRecoverySaved(instance.heldKeyId()!);
      const changed = await instance.changeRecoveryKey();

      await instance.discardPendingKey();

      expect(await instance.pendingKeyId()).toBeNull();
      expect(retireKey).not.toHaveBeenCalled();
      expect(toHex((await instance.sealForRun())!.keyId)).toBe('0102030405060708');
      await expect(instance.markRecoverySaved(changed!.keyId)).resolves.toBeNull();
    });

    it('does not accept a save of the held key id while a pending key is shown', async () => {
      const { instance } = owner();
      await instance.ensureBackupKey();
      await instance.markRecoverySaved(instance.heldKeyId()!);
      await instance.changeRecoveryKey();

      await expect(instance.markRecoverySaved('0102030405060708')).resolves.toBeNull();
      expect(
        await instance.confirmRecoverySaved([{ index: 0, text: 'ABCD' }], '0102030405060708')
      ).toBe(false);
    });

    it('takes the backup slot for the change', async () => {
      const turns: string[] = [];
      const inSlot = async <T>(write: () => Promise<T>): Promise<T> => {
        turns.push('in');
        const result = await write();
        turns.push('out');
        return result;
      };
      const { instance, vault } = owner({ inSlot });
      await instance.ensureBackupKey();
      (vault.write as jest.Mock).mockImplementation(async () => {
        turns.push('write');
      });

      await instance.changeRecoveryKey();

      expect(turns).toEqual(['in', 'write', 'out']);
    });

    it('names the held key id, which a run compares with the one it started under', async () => {
      const { instance } = owner();
      await instance.ensureBackupKey();
      expect(instance.heldKeyId()).toBe('0102030405060708');
      const changed = await instance.changeRecoveryKey();
      expect(instance.heldKeyId()).toBe('0102030405060708');
      await instance.markRecoverySaved(changed!.keyId);
      expect(instance.heldKeyId()).toBe('1616161616161616');
      await instance.removeBackupKey();
      expect(instance.heldKeyId()).toBeNull();
    });

    it('does nothing without a key', async () => {
      await expect(owner().instance.changeRecoveryKey()).resolves.toBeNull();
    });

    it('keeps the retired seal, never its recovery key, until it is no longer retired or the key is removed', async () => {
      const retired = memoryVault();
      const { instance } = owner({ available: false, retiredVault: retired.vault });
      const before = (await instance.ensureBackupKey()).seal!;
      await instance.markRecoverySaved(instance.heldKeyId()!);
      const changed = await instance.changeRecoveryKey();
      expect(await instance.retiredSeal('0102030405060708')).toBeUndefined();

      await instance.markRecoverySaved(changed!.keyId);

      const kept = (await instance.retiredSeal('0102030405060708'))!;
      expect(toHex(kept.dek)).toBe(toHex(before.dek));
      expect(retired.held.get('entry')).not.toContain(RECOVERY);
      expect(toHex((await instance.sealForRun())!.keyId)).toBe(changed!.keyId);

      await instance.forgetRetiredSeals((keyId) => keyId === '0102030405060708');
      expect(await instance.retiredSeal('0102030405060708')).toBeDefined();
      await instance.forgetRetiredSeals(() => false);
      expect(await instance.retiredSeal('0102030405060708')).toBeUndefined();

      const again = await instance.changeRecoveryKey();
      await instance.markRecoverySaved(again!.keyId);
      expect(await instance.retiredSeal(changed!.keyId)).toBeDefined();
      await instance.removeBackupKey();
      expect(retired.held.size).toBe(0);
    });
  });

  describe('upgrade from a build that wrote plain backups', () => {
    it('makes one key when a carrier is on and none is held, and seals once the key is saved', async () => {
      const { instance, engine } = owner();

      await instance.upgradeExistingBackup({ carrierOn: true });
      expect(await instance.sealForRun()).toBeUndefined();
      await instance.upgradeExistingBackup({ carrierOn: true });
      await instance.confirmRecoverySaved([{ index: 0, text: 'ABCD' }], instance.heldKeyId()!);

      expect(await instance.sealForRun()).toBeDefined();
      expect(engine.made).toBe(1);
    });

    it('writes nothing on a device with no platform wrap until the recovery key is saved', async () => {
      const { instance } = owner({ available: false });
      await instance.upgradeExistingBackup({ carrierOn: true });
      expect(await instance.sealForRun()).toBeUndefined();
      expect((await instance.recoveryStatus()).saved).toBe(false);
    });

    it('makes no key when no carrier is on', async () => {
      const { instance, engine } = owner();
      await instance.upgradeExistingBackup({ carrierOn: false });
      expect(engine.made).toBe(0);
      expect(await instance.sealForRun()).toBeUndefined();
    });
  });

  describe('removeBackupKey', () => {
    it('removes the entry, as sign-out does', async () => {
      const { instance, held } = owner();
      await instance.ensureBackupKey();
      await instance.removeBackupKey();
      expect(held.size).toBe(0);
      expect(await instance.sealForRun()).toBeUndefined();
    });
  });

  describe('openWithRecoveryKey', () => {
    const OTHER_KEY_ID = '1111111111111111';

    it('says a wrong recovery key is wrong and asks again', async () => {
      const { ask, answers } = typing('abcd abcd abcd', 'abcd efgh ijkl mnop qrst uvwx yz');
      const { instance } = owner({ ask });
      const open = opener(RECOVERY);

      await expect(instance.openWithRecoveryKey(OTHER_KEY_ID, open)).resolves.toBe('restored');

      expect(answers).toEqual([false, true]);
      expect(ask).toHaveBeenCalledTimes(1);
      expect(open).toHaveBeenCalledTimes(2);
    });

    it('refuses as needing the recovery key when the athlete cancels', async () => {
      const { ask } = typing();
      const { instance } = owner({ ask });
      const open = opener(RECOVERY);

      await expect(instance.openWithRecoveryKey(OTHER_KEY_ID, open)).rejects.toMatchObject({
        refusal: 'recoveryKeyNeeded',
      });
      expect(open).not.toHaveBeenCalled();
    });

    it('asks once for the check and the restore of one backup', async () => {
      const { ask } = typing(RECOVERY.toLowerCase());
      const { instance } = owner({ ask });

      await instance.openWithRecoveryKey(OTHER_KEY_ID, opener(RECOVERY));
      await instance.openWithRecoveryKey(OTHER_KEY_ID, opener(RECOVERY));

      expect(ask).toHaveBeenCalledTimes(1);
    });

    it('opens a backup of this library with the key it holds, asking nothing', async () => {
      const { ask } = typing();
      const { instance } = owner({ ask });
      await instance.ensureBackupKey();

      await expect(
        instance.openWithRecoveryKey('0102030405060708', opener(RECOVERY))
      ).resolves.toBe('restored');
      expect(ask).not.toHaveBeenCalled();
    });

    it('ends the question when the file is refused for another reason', async () => {
      const { ask, answers } = typing(RECOVERY, RECOVERY);
      const { instance } = owner({ ask });
      const damaged = jest.fn(async () => {
        throw new Error('The container is damaged');
      });

      await expect(instance.openWithRecoveryKey(OTHER_KEY_ID, damaged)).rejects.toThrow('damaged');
      expect(answers).toEqual([true]);
      expect(damaged).toHaveBeenCalledTimes(1);
    });
  });

  /**
   * Scenario: an athlete restores on a new phone with the recovery key they typed, then turns
   * backup on.
   * Expected behaviour: the phone makes its own data key and key id under the typed recovery
   * key, already saved, so one recovery key opens both phones' backups. A key not typed, a
   * saved key and a failed read are left as they are.
   */
  describe('adopting the recovery key typed for a restore', () => {
    const TYPED = 'abcd efgh ijkl mnop qrst uvwx yz';

    async function restoredWith(typed: string, ctx = owner({ ask: typing(typed).ask })) {
      await ctx.instance.openWithRecoveryKey(KEY_ID_HEX, opener(RECOVERY));
      return ctx;
    }
    const KEY_ID_HEX = '0102030405060708';

    it('keeps the typed recovery key, saved, under a new key id', async () => {
      const ctx = await restoredWith(TYPED);

      expect(await ctx.instance.adoptTypedRecoveryKey(KEY_ID_HEX, true)).toBe('adopted');

      expect(ctx.engine.makeBackupKeyFor).toHaveBeenCalledWith(RECOVERY, undefined);
      expect(ctx.engine.made).toBe(1);
      expect(await ctx.instance.recoveryStatus()).toEqual({ saved: true, savedOn: '2026-12-03' });
      expect(await ctx.instance.recoveryTypedBack()).toBe(true);
      expect(ctx.instance.heldKeyId()).not.toBe(KEY_ID_HEX);
      const state = await ctx.instance.ensureBackupKey();
      expect(state.recoveryRequired).toBe(false);
      expect(ctx.engine.makeBackupKey).not.toHaveBeenCalled();
      expect(ctx.engine.wrapBackupKey).toHaveBeenCalledTimes(1);
    });

    it('makes a new key, and keeps nothing typed, when the record opened is not the newest', async () => {
      const ctx = await restoredWith(TYPED);

      expect(await ctx.instance.adoptTypedRecoveryKey(KEY_ID_HEX, false)).toBe('older');
      expect(await ctx.instance.adoptTypedRecoveryKey(KEY_ID_HEX, undefined)).toBe('unlisted');

      expect(ctx.engine.makeBackupKeyFor).not.toHaveBeenCalled();
      expect(ctx.vault.write).not.toHaveBeenCalled();
      expect(await ctx.instance.recoveryStatus()).toEqual({ saved: false });
      const state = await ctx.instance.ensureBackupKey();
      expect(state.recoveryRequired).toBe(true);
      expect(ctx.engine.makeBackupKey).toHaveBeenCalledTimes(1);
    });

    it('leaves a saved key alone whatever the age of the record opened', async () => {
      const ctx = owner({ ask: typing(TYPED).ask });
      await ctx.instance.ensureBackupKey();
      await ctx.instance.markRecoverySaved(ctx.instance.heldKeyId()!);
      await ctx.instance.openWithRecoveryKey(KEY_ID_HEX, opener(RECOVERY));

      expect(await ctx.instance.adoptTypedRecoveryKey(KEY_ID_HEX, false)).toBe('unchanged');
    });

    it('stores the key normalised, so the screen shows it in groups of four', async () => {
      const ctx = await restoredWith(TYPED);
      await ctx.instance.adoptTypedRecoveryKey(KEY_ID_HEX, true);

      const shown = await ctx.instance.showRecoveryKey();
      expect(shown?.groups.join('')).toBe(RECOVERY);
    });

    it('makes nothing for a backup no key was typed for, and says the key is new', async () => {
      const ctx = owner();
      expect(await ctx.instance.adoptTypedRecoveryKey(KEY_ID_HEX, true)).toBe('platform');
      expect(ctx.vault.write).not.toHaveBeenCalled();
    });

    it('leaves a saved key alone', async () => {
      const ctx = owner({ ask: typing(TYPED).ask });
      await ctx.instance.ensureBackupKey();
      await ctx.instance.markRecoverySaved(ctx.instance.heldKeyId()!);
      const before = ctx.held.get('entry');
      await ctx.instance.openWithRecoveryKey(KEY_ID_HEX, opener(RECOVERY));

      expect(await ctx.instance.adoptTypedRecoveryKey(KEY_ID_HEX, true)).toBe('unchanged');
      expect(ctx.held.get('entry')).toBe(before);
    });

    it('replaces a key that is not saved, which sealed nothing', async () => {
      const ctx = owner({ ask: typing('QRSTUVWXYZABCDEFGHIJKLMNOP').ask });
      await ctx.instance.ensureBackupKey();
      await ctx.instance.openWithRecoveryKey(
        '0a0b0c0d0e0f1011',
        opener('QRSTUVWXYZABCDEFGHIJKLMNOP')
      );

      expect(await ctx.instance.adoptTypedRecoveryKey('0a0b0c0d0e0f1011', true)).toBe('adopted');
      expect(await ctx.instance.recoveryTypedBack()).toBe(true);
    });

    it('still holds the typed key, under the ledger key id, after a restart', async () => {
      const ctx = await restoredWith(TYPED);
      await ctx.instance.adoptTypedRecoveryKey(KEY_ID_HEX, true);
      const restarted = createBackupKeyOwner({
        engine: ctx.engine,
        vault: ctx.vault,
        platform: ctx.keys,
        authenticate: async () => true,
        now: () => NOW,
      });

      expect(restarted.heldKeyId()).not.toBe(KEY_ID_HEX);
      expect(await restarted.holdsRecoveryKey(KEY_ID_HEX)).toBe(true);
      const used = jest.fn(async () => 'ok');
      expect(await restarted.openWithHeldRecoveryKey(KEY_ID_HEX, used)).toBe('ok');
    });

    it('changes nothing when the keychain cannot be read', async () => {
      const ctx = await restoredWith(TYPED);
      (ctx.vault.read as jest.Mock).mockRejectedValueOnce(new Error('locked'));

      expect(await ctx.instance.adoptTypedRecoveryKey(KEY_ID_HEX, true)).toBe('unchanged');
      expect(ctx.vault.write).not.toHaveBeenCalled();
    });
  });

  /**
   * Scenario: the keychain entry outlives the library it was made for, as it does when a damaged
   * library is rebuilt or the app is reinstalled over a kept keychain, and the emptier library
   * would seal its months under the names that hold the fuller set.
   * Expected behaviour: the entry names the library it seals for. A library other than the one
   * named gets its own data key and key id under the same recovery key, so its objects take new
   * names and the old set stays whole, to be offered for restore. An entry from before it named a
   * library adopts the open one, and a library that cannot be read changes nothing.
   */
  describe('the library a key entry seals for', () => {
    function setOf(held: Map<string, string>): string | undefined {
      return (JSON.parse(held.get('entry')!) as { setId?: string }).setId;
    }

    function entryWithout(held: Map<string, string>, field: string): void {
      const entry = JSON.parse(held.get('entry')!) as Record<string, unknown>;
      delete entry[field];
      held.set('entry', JSON.stringify(entry));
    }

    async function savedUnder(library: { id: string | null }) {
      const retired: string[] = [];
      const ctx = owner({
        library: () => library.id,
        retireKey: async (keyId) => {
          retired.push(keyId);
        },
      });
      await ctx.instance.ensureBackupKey();
      await ctx.instance.markRecoverySaved(ctx.instance.heldKeyId()!);
      return { ...ctx, retired };
    }

    it('names the open library when the key is made', async () => {
      const ctx = await savedUnder({ id: 'library-north' });
      expect(setOf(ctx.held)).toBe('library-north');
    });

    it('gives another library a new key id under the same recovery key, still saved', async () => {
      const library = { id: 'library-north' as string | null };
      const ctx = await savedUnder(library);
      const before = ctx.instance.heldKeyId();

      library.id = 'library-south';
      const state = await ctx.instance.ensureBackupKey();

      expect(ctx.engine.makeBackupKeyFor).toHaveBeenCalledWith(RECOVERY, undefined);
      expect(ctx.instance.heldKeyId()).not.toBe(before);
      expect(state.seal && toHex(state.seal.keyId)).toBe(ctx.instance.heldKeyId());
      expect(state.seal?.wraps.map((w) => w.by)).toEqual(['recovery', 'platform']);
      expect(setOf(ctx.held)).toBe('library-south');
      expect(state.recoveryRequired).toBe(false);
      expect(await ctx.instance.recoveryStatus()).toEqual({
        saved: true,
        savedOn: '2026-12-03',
        madeOn: '2026-12-03',
      });
      expect((await ctx.instance.showRecoveryKey())?.groups.join('')).toBe(RECOVERY);
      expect(ctx.retired).toEqual([]);
    });

    it('gives a library that holds no id a new key id too', async () => {
      const library = { id: 'library-north' as string | null };
      const ctx = await savedUnder(library);
      const before = ctx.instance.heldKeyId();

      library.id = null;
      await ctx.instance.ensureBackupKey();

      expect(ctx.instance.heldKeyId()).not.toBe(before);
      expect(ctx.engine.makeBackupKeyFor).toHaveBeenCalledTimes(1);
    });

    it('keeps the key on a second run in the same library', async () => {
      const ctx = await savedUnder({ id: 'library-north' });
      const before = ctx.instance.heldKeyId();
      const writes = (ctx.vault.write as jest.Mock).mock.calls.length;

      await ctx.instance.ensureBackupKey();
      await ctx.instance.ensureBackupKey();

      expect(ctx.instance.heldKeyId()).toBe(before);
      expect(ctx.engine.makeBackupKeyFor).not.toHaveBeenCalled();
      expect(ctx.vault.write).toHaveBeenCalledTimes(writes);
    });

    it('lets an entry that names no library adopt the open one and keep its key', async () => {
      const library = { id: 'library-north' as string | null };
      const ctx = await savedUnder(library);
      entryWithout(ctx.held, 'setId');
      const before = ctx.instance.heldKeyId();

      library.id = 'library-east';
      await ctx.instance.ensureBackupKey();

      expect(ctx.instance.heldKeyId()).toBe(before);
      expect(ctx.engine.makeBackupKeyFor).not.toHaveBeenCalled();
      expect(setOf(ctx.held)).toBe('library-east');
      expect(await ctx.instance.recoveryStatus()).toEqual({
        saved: true,
        savedOn: '2026-12-03',
        madeOn: '2026-12-03',
      });
    });

    it('changes nothing when the library cannot be read', async () => {
      const library = { id: 'library-north' as string | null, fails: false };
      const ctx = owner({
        library: () => {
          if (library.fails) throw new Error('library closed');
          return library.id;
        },
      });
      await ctx.instance.ensureBackupKey();
      const entry = ctx.held.get('entry');
      const writes = (ctx.vault.write as jest.Mock).mock.calls.length;

      library.fails = true;
      await ctx.instance.ensureBackupKey();
      entryWithout(ctx.held, 'setId');
      const unnamed = ctx.held.get('entry');
      await ctx.instance.ensureBackupKey();

      expect(ctx.engine.makeBackupKeyFor).not.toHaveBeenCalled();
      expect(ctx.vault.write).toHaveBeenCalledTimes(writes);
      expect(ctx.held.get('entry')).toBe(unnamed);
      expect(unnamed).not.toBe(entry);
    });

    it('keeps the library a changed key seals for', async () => {
      const ctx = await savedUnder({ id: 'library-north' });
      await ctx.instance.changeRecoveryKey();
      expect(setOf(ctx.held)).toBe('library-north');
    });

    it('names the library a restore adopted the typed key into', async () => {
      const ctx = owner({ ask: typing(RECOVERY).ask, library: () => 'library-west' });
      await ctx.instance.openWithRecoveryKey('0102030405060708', opener(RECOVERY));
      await ctx.instance.adoptTypedRecoveryKey('0102030405060708', true);

      expect(setOf(ctx.held)).toBe('library-west');
      await ctx.instance.ensureBackupKey();
      expect(ctx.engine.makeBackupKeyFor).toHaveBeenCalledTimes(1);
    });
  });
});
