import type { FfiSeal } from 'veloqrs';
import { createBackupKeyOwner, pickConfirmGroups } from '@/features/settings/lib/backup/backupKey';
import type { BackupKeyEngine, BackupKeyVault } from '@/features/settings/lib/backup/backupKey';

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
      makeRecoveryKey: () => 'ZZZZZZZZZZZZZZZZZZZZZZZZZZ',
      wrapBackupKey: (s: FfiSeal) => s,
      rewrapBackupKey: (s: FfiSeal) => s,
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
      await backup.confirmRecoverySaved([
        { index: 0, text: groups[0]! },
        { index: 1, text: groups[1]! },
      ])
    ).toBe(true);
    expect(held).toHaveLength(2);
    expect(held[1]).not.toBeNull();

    await backup.removeBackupKey();
    expect(held[2]).toBeNull();
  });

  it('is cleared when the recovery key is changed and not yet saved', async () => {
    const { backup, held } = owner();
    await backup.ensureBackupKey();
    await backup.confirmRecoverySaved([{ index: 0, text: 'ABCD' }]);
    await backup.changeRecoveryKey();
    expect(held[held.length - 1]).toBeNull();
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
    const engine = {
      made: 0,
      makeBackupKey: jest.fn(() => {
        engine.made += 1;
        return { seal: sealWith(['recovery']), recoveryKey: RECOVERY };
      }),
      makeRecoveryKey: jest.fn(() => 'ZYXWVUTSRQPONMLKJIHGFEDCBA'),
      wrapBackupKey: jest.fn((seal: FfiSeal) =>
        sealWith([...seal.wraps.map((w) => w.by), 'platform'])
      ),
      rewrapBackupKey: jest.fn((seal: FfiSeal, recovery: string) =>
        sealWith(
          seal.wraps.map((w) => w.by),
          recovery
        )
      ),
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
      ask?: (attempt: (typed: string) => Promise<boolean>) => Promise<boolean>;
      now?: Date;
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
    });
    return { instance, engine, vault, held, keys };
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

      expect(await instance.confirmRecoverySaved([{ index: 0, text: 'abcd' }])).toBe(true);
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

  describe('the recovery key row', () => {
    it('reads Not saved yet, then Saved on the date once two groups are typed back', async () => {
      const { instance } = owner();
      await instance.ensureBackupKey();
      expect(await instance.recoveryStatus()).toEqual({ saved: false });

      expect(
        await instance.confirmRecoverySaved([
          { index: 1, text: 'efgh' },
          { index: 3, text: 'MNOP' },
        ])
      ).toBe(true);
      expect(await instance.recoveryStatus()).toEqual({ saved: true, savedOn: '2026-12-03' });
    });

    it('stores the saved day as the local calendar day, not the UTC day, after local midnight', async () => {
      const { instance } = owner({ now: new Date(2026, 11, 3, 0, 30) });
      await instance.ensureBackupKey();
      await instance.confirmRecoverySaved([
        { index: 1, text: 'efgh' },
        { index: 3, text: 'MNOP' },
      ]);
      expect(await instance.recoveryStatus()).toEqual({ saved: true, savedOn: '2026-12-03' });
    });

    it('stores the saved day as the local calendar day, not the UTC day, late in the evening', async () => {
      const { instance } = owner({ now: new Date(2026, 11, 2, 23, 30) });
      await instance.ensureBackupKey();
      await instance.confirmRecoverySaved([
        { index: 1, text: 'efgh' },
        { index: 3, text: 'MNOP' },
      ]);
      expect(await instance.recoveryStatus()).toEqual({ saved: true, savedOn: '2026-12-02' });
    });

    it('does not mark it saved on a wrong group', async () => {
      const { instance } = owner();
      await instance.ensureBackupKey();
      expect(await instance.confirmRecoverySaved([{ index: 1, text: 'zzzz' }])).toBe(false);
      expect(await instance.recoveryStatus()).toEqual({ saved: false });
    });

    it('shows the key in groups of four only after the device authenticates', async () => {
      const refused = owner({ authenticated: false });
      await refused.instance.ensureBackupKey();
      await expect(refused.instance.showRecoveryKey()).resolves.toBeNull();

      const allowed = owner();
      await allowed.instance.ensureBackupKey();
      await expect(allowed.instance.showRecoveryKey()).resolves.toBe(
        'ABCD EFGH IJKL MNOP QRST UVWX YZ'
      );
    });

    it('makes the key on Show when no run has made one yet, so it can be saved first', async () => {
      const { instance, engine } = owner();
      await expect(instance.showRecoveryKey()).resolves.toBe('ABCD EFGH IJKL MNOP QRST UVWX YZ');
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

      await instance.confirmRecoverySaved([{ index: 0, text: 'ABCD' }]);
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

      await expect(instance.markRecoverySaved()).resolves.toEqual({
        saved: true,
        savedOn: '2026-12-03',
      });

      expect(await instance.recoveryStatus()).toEqual({ saved: true, savedOn: '2026-12-03' });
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
      await instance.confirmRecoverySaved([{ index: 0, text: 'ABCD' }]);

      await instance.markRecoverySaved();

      expect(JSON.parse(held.get('entry')!).savedBy).toBe('typed');
    });

    it('does nothing without a key', async () => {
      const { instance, held } = owner();
      await instance.markRecoverySaved();
      expect(held.size).toBe(0);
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
    it('rewraps the same data key under a new recovery key that is not saved yet', async () => {
      const { instance, engine } = owner();
      const before = await instance.ensureBackupKey();
      await instance.confirmRecoverySaved([{ index: 0, text: 'ABCD' }]);

      const changed = await instance.changeRecoveryKey();

      expect(engine.rewrapBackupKey).toHaveBeenCalledWith(
        expect.anything(),
        'ZYXWVUTSRQPONMLKJIHGFEDCBA'
      );
      expect(Array.from(new Uint8Array(changed!.dek))).toEqual(
        Array.from(new Uint8Array(before.seal!.dek))
      );
      expect(await instance.recoveryStatus()).toEqual({ saved: false });
      expect(await instance.showRecoveryKey()).toBe('ZYXW VUTS RQPO NMLK JIHG FEDC BA');
      expect(await instance.sealForRun()).toBeUndefined();
      await instance.confirmRecoverySaved([{ index: 0, text: 'ZYXW' }]);
      expect((await instance.sealForRun())?.wraps.map((w) => w.by)).toContain('recovery');
    });

    it('does nothing without a key', async () => {
      await expect(owner().instance.changeRecoveryKey()).resolves.toBeNull();
    });
  });

  describe('upgrade from a build that wrote plain backups', () => {
    it('makes one key when a carrier is on and none is held, and seals once the key is saved', async () => {
      const { instance, engine } = owner();

      await instance.upgradeExistingBackup({ carrierOn: true });
      expect(await instance.sealForRun()).toBeUndefined();
      await instance.upgradeExistingBackup({ carrierOn: true });
      await instance.confirmRecoverySaved([{ index: 0, text: 'ABCD' }]);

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
});
