/**
 * Scenario: turning backup on makes one data key, a platform key and a
 * recovery key per library and keeps them in one keychain entry, and an
 * athlete upgrading with backup already on is turned to sealing with no step
 * of their own.
 *
 * Expected behaviour: a second run reads the same key, a device that cannot
 * keep a platform key reports the recovery key required until it is
 * confirmed, Change keeps the data key under a new recovery key, and sign-out
 * removes the entry.
 */
import type { FfiSeal } from 'veloqrs';

import {
  createBackupKeyOwner,
  type BackupKeyEngine,
  type BackupKeyVault,
} from '@/features/settings/lib/backupKey';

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

const NOW = new Date('2026-12-03T10:00:00Z');

function owner(opts: { available?: boolean; authenticated?: boolean } = {}) {
  const engine = fakeEngine();
  const { vault, held } = memoryVault();
  const keys = platform(opts.available ?? true);
  const instance = createBackupKeyOwner({
    engine,
    vault,
    platform: keys,
    authenticate: async () => opts.authenticated ?? true,
    now: () => NOW,
  });
  return { instance, engine, vault, held, keys };
}

describe('ensureBackupKey', () => {
  it('makes one key and hands the same data key to a second run', async () => {
    const { instance, engine, vault } = owner();

    const first = await instance.ensureBackupKey();
    const second = await instance.ensureBackupKey();

    expect(engine.made).toBe(1);
    expect(vault.write).toHaveBeenCalledTimes(1);
    expect(first.recoveryRequired).toBe(false);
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

  it('shows nothing when there is no key', async () => {
    await expect(owner().instance.showRecoveryKey()).resolves.toBeNull();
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
    expect((await instance.sealForRun())?.wraps.map((w) => w.by)).toContain('recovery');
  });

  it('does nothing without a key', async () => {
    await expect(owner().instance.changeRecoveryKey()).resolves.toBeNull();
  });
});

describe('upgrade from a build that wrote plain backups', () => {
  it('seals the next run when a carrier is on and no key is held, and makes no second key', async () => {
    const { instance, engine } = owner();

    await instance.upgradeExistingBackup({ carrierOn: true });
    const seal = await instance.sealForRun();
    await instance.upgradeExistingBackup({ carrierOn: true });

    expect(seal).toBeDefined();
    expect(engine.made).toBe(1);
  });

  it('keeps the plain backup on a device with no platform wrap until the recovery key is saved', async () => {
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
