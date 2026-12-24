/**
 * Scenario: the platform keeps a 32-byte key for a sealed backup so a restore
 * on a new phone opens without a typed secret.
 *
 * Expected behaviour: a second run reads the same key, a restore tries it
 * before it prompts, a store that cannot keep it end-to-end encrypted makes the
 * recovery key required, and turning sealing off deletes it.
 */
import { createPlatformKeyOwner, type PlatformKeyStore } from '@/features/settings/lib/platformKey';

function memoryStore(overrides: Partial<PlatformKeyStore> = {}) {
  const held = new Map<string, string>();
  const store: PlatformKeyStore = {
    isAvailable: jest.fn(async () => true),
    read: jest.fn(async (id: string) => held.get(id) ?? null),
    write: jest.fn(async (id: string, valueHex: string) => {
      held.set(id, valueHex);
      return true;
    }),
    remove: jest.fn(async (id: string) => {
      held.delete(id);
    }),
    ...overrides,
  };
  return { store, held };
}

let draw = 0;
const randomBytes = (length: number) => new Uint8Array(length).fill(++draw);

const KEY_ID = '0102030405060708';

describe('ensurePlatformKey', () => {
  it('stores a new 32-byte key and returns the same one on a second run', async () => {
    const { store, held } = memoryStore();
    const owner = createPlatformKeyOwner(store, randomBytes);

    const first = await owner.ensurePlatformKey(KEY_ID);
    expect(first.status).toBe('stored');
    if (first.status !== 'stored') return;
    expect(first.key).toHaveLength(32);
    expect(held.get(KEY_ID)).toHaveLength(64);

    const second = await owner.ensurePlatformKey(KEY_ID);
    expect(second).toEqual({ status: 'stored', key: first.key });
    expect(store.write).toHaveBeenCalledTimes(1);
  });

  it('requires the recovery key when the store is not end-to-end encrypted', async () => {
    const { store } = memoryStore({ isAvailable: jest.fn(async () => false) });
    const owner = createPlatformKeyOwner(store, randomBytes);

    expect(await owner.ensurePlatformKey(KEY_ID)).toEqual({ status: 'recovery-required' });
    expect(store.write).not.toHaveBeenCalled();
  });

  it('requires the recovery key when the write is refused or the read-back differs', async () => {
    const refused = memoryStore({ write: jest.fn(async () => false) });
    expect(
      await createPlatformKeyOwner(refused.store, randomBytes).ensurePlatformKey(KEY_ID)
    ).toEqual({ status: 'recovery-required' });

    const lost = memoryStore({ read: jest.fn(async () => null) });
    expect(await createPlatformKeyOwner(lost.store, randomBytes).ensurePlatformKey(KEY_ID)).toEqual(
      { status: 'recovery-required' }
    );
  });

  it('requires the recovery key when the store throws', async () => {
    const { store } = memoryStore({
      isAvailable: jest.fn(async () => {
        throw new Error('Play services missing');
      }),
    });
    expect(await createPlatformKeyOwner(store, randomBytes).ensurePlatformKey(KEY_ID)).toEqual({
      status: 'recovery-required',
    });
  });

  it('never writes over a key it could not read', async () => {
    const { store } = memoryStore({
      read: jest.fn(async () => {
        throw new Error('keychain locked');
      }),
    });
    expect(await createPlatformKeyOwner(store, randomBytes).ensurePlatformKey(KEY_ID)).toEqual({
      status: 'recovery-required',
    });
    expect(store.write).not.toHaveBeenCalled();
  });

  it('discards a stored value that is not 32 bytes of hex and makes a new key', async () => {
    const { store, held } = memoryStore();
    held.set(KEY_ID, 'not a key');
    const result = await createPlatformKeyOwner(store, randomBytes).ensurePlatformKey(KEY_ID);
    expect(result.status).toBe('stored');
    expect(held.get(KEY_ID)).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('openSealedBackup', () => {
  it('tries the platform key before asking for the recovery key', async () => {
    const { store } = memoryStore();
    const owner = createPlatformKeyOwner(store, randomBytes);
    const ensured = await owner.ensurePlatformKey(KEY_ID);
    if (ensured.status !== 'stored') throw new Error('expected a stored key');

    const order: string[] = [];
    const result = await owner.openSealedBackup(KEY_ID, {
      withPlatformKey: async (key) => {
        order.push('platform');
        expect(key).toEqual(ensured.key);
        return 'opened';
      },
      withRecoveryKey: async () => {
        order.push('recovery');
        return 'prompted';
      },
    });
    expect(result).toBe('opened');
    expect(order).toEqual(['platform']);
  });

  it('asks for the recovery key when no platform key is held', async () => {
    const { store } = memoryStore();
    const owner = createPlatformKeyOwner(store, randomBytes);
    const withPlatformKey = jest.fn(async () => 'opened');
    const result = await owner.openSealedBackup(KEY_ID, {
      withPlatformKey,
      withRecoveryKey: async () => 'prompted',
    });
    expect(result).toBe('prompted');
    expect(withPlatformKey).not.toHaveBeenCalled();
  });

  it('asks for the recovery key when the held key opens nothing', async () => {
    const { store } = memoryStore();
    const owner = createPlatformKeyOwner(store, randomBytes);
    await owner.ensurePlatformKey(KEY_ID);
    const result = await owner.openSealedBackup(KEY_ID, {
      withPlatformKey: async () => {
        throw Object.assign(new Error('VeloqError.Database'), {
          tag: 'Database',
          inner: { msg: 'The secret does not open this backup' },
        });
      },
      withRecoveryKey: async () => 'prompted',
    });
    expect(result).toBe('prompted');
  });

  it.each([
    ['a record of another athlete', 'Record belongs to another athlete'],
    ['a library another writer holds', 'not restored: the import is running'],
    ['a storage failure part way through', 'could not write the library'],
  ])('rethrows %s without asking for the recovery key', async (_case, message) => {
    const { store } = memoryStore();
    const owner = createPlatformKeyOwner(store, randomBytes);
    await owner.ensurePlatformKey(KEY_ID);
    const refusal = Object.assign(new Error('VeloqError.Database'), {
      tag: 'Database',
      inner: { msg: message },
    });
    const withRecoveryKey = jest.fn(async () => 'prompted');
    await expect(
      owner.openSealedBackup(KEY_ID, {
        withPlatformKey: async () => {
          throw refusal;
        },
        withRecoveryKey,
      })
    ).rejects.toBe(refusal);
    expect(withRecoveryKey).not.toHaveBeenCalled();
  });

  it('asks for the recovery key when the store cannot be read', async () => {
    const { store } = memoryStore({
      read: jest.fn(async () => {
        throw new Error('keychain locked');
      }),
    });
    const result = await createPlatformKeyOwner(store, randomBytes).openSealedBackup(KEY_ID, {
      withPlatformKey: async () => 'opened',
      withRecoveryKey: async () => 'prompted',
    });
    expect(result).toBe('prompted');
  });
});

describe('removePlatformKey', () => {
  it('deletes the entry so the next restore asks for the recovery key', async () => {
    const { store, held } = memoryStore();
    const owner = createPlatformKeyOwner(store, randomBytes);
    await owner.ensurePlatformKey(KEY_ID);
    expect(held.has(KEY_ID)).toBe(true);

    expect(await owner.removePlatformKey(KEY_ID)).toBe(true);
    expect(held.has(KEY_ID)).toBe(false);
    expect(await owner.readPlatformKey(KEY_ID)).toBeUndefined();
  });

  it('reports a store that cannot delete instead of throwing', async () => {
    const { store } = memoryStore({
      remove: jest.fn(async () => {
        throw new Error('gone');
      }),
    });
    await expect(
      createPlatformKeyOwner(store, randomBytes).removePlatformKey(KEY_ID)
    ).resolves.toBe(false);
  });
});
