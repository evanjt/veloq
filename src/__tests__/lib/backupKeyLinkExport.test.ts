/**
 * Scenario: a linked browser's sealed export seals under the key the phone
 * holds in the keychain.
 * Expected behaviour: the engine is handed the key only once the recovery key
 * is saved, and is cleared when the key is removed.
 */
import type { FfiSeal } from 'veloqrs';

import { createBackupKeyOwner } from '@/features/settings/lib/backupKey';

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
