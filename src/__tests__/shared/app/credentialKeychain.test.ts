import {
  appKeychainVault,
  deleteCredential,
  KEYCHAIN_ACCESS_GROUP,
  readCredentialsWithMigration,
} from '@/shared/app/credentialKeychain';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { useAuthStore } from '@/shared/app/AuthStore';
import { savePendingApiKey } from '@/features/auth/lib/pendingSignIn';
import fs from 'fs';
import path from 'path';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('@/shared/native/engine', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/engine', [
    () => ({
      isEngineReady: () => true,
      getEngine: jest.fn(),
    }),
    () => jest.requireActual('@/shared/native/engine'),
  ])
);

jest.mock('@/features/settings/lib/notifications/pushTokenRegistration', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/lib/notifications/pushTokenRegistration',
    [
      () => ({
        registerPushToken: jest.fn(async () => true),
        unregisterPushToken: jest.fn(async () => true),
      }),
      () => jest.requireActual('@/features/settings/lib/notifications/pushTokenRegistration'),
    ]
  )
);

jest.mock('expo/config-plugins', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'expo/config-plugins',
    [
      () => jest.requireActual('expo/config-plugins'),
      () => ({
        ...jest.requireActual('expo/config-plugins'),
        withEntitlementsPlist: (config: Config, action: (mod: Mod) => Mod) => {
          config.entitlements = action({ modResults: config.entitlements ?? {} }).modResults;
          return config;
        },
        withXcodeProject: (config: Config) => config,
        withDangerousMod: (config: Config) => config,
        withInfoPlist: (config: Config) => config,
        withAppDelegate: (config: Config) => config,
        withPlugins: (config: Config) => config,
        IOSConfig: {},
      }),
    ],
    1
  )
);

const KEYS = ['intervals_api_key', 'intervals_athlete_id'] as const;

const APP_ID_GROUP = 'ABCDE12345.com.example.app';

function fakeKeychain(initial: {
  legacy?: Record<string, string>;
  shared?: Record<string, string>;
}) {
  const items = new Map<string, string>();
  const slot = (group: string, key: string) => `${group}\u0000${key}`;
  for (const [key, value] of Object.entries(initial.legacy ?? {})) {
    items.set(slot(APP_ID_GROUP, key), value);
  }
  for (const [key, value] of Object.entries(initial.shared ?? {})) {
    items.set(slot(KEYCHAIN_ACCESS_GROUP, key), value);
  }
  // A read with no access group matches every group the app holds, and the order is not
  // promised. The shared copy is offered first so nothing relies on the app group answering.
  const groupsFor = (options: { accessGroup?: string }) =>
    options.accessGroup ? [options.accessGroup] : [KEYCHAIN_ACCESS_GROUP, APP_ID_GROUP];
  const inGroup = (group: string) => {
    const out: Record<string, string> = {};
    for (const [id, value] of items) {
      const [g, key] = id.split('\u0000');
      if (g === group) out[key] = value;
    }
    return out;
  };

  return {
    get legacy() {
      return inGroup(APP_ID_GROUP);
    },
    get shared() {
      return inGroup(KEYCHAIN_ACCESS_GROUP);
    },
    io: {
      read: jest.fn(async (key: string, options: { accessGroup?: string }) => {
        for (const group of groupsFor(options)) {
          const value = items.get(slot(group, key));
          if (value !== undefined) return value;
        }
        return null;
      }),
      write: jest.fn(async (key: string, value: string, options: { accessGroup?: string }) => {
        items.set(slot(options.accessGroup ?? APP_ID_GROUP, key), value);
      }),
      remove: jest.fn(async (key: string, options: { accessGroup?: string }) => {
        for (const group of groupsFor(options)) items.delete(slot(group, key));
      }),
    },
  };
}

const mockSetItemAsync = SecureStore.setItemAsync as jest.MockedFunction<
  typeof SecureStore.setItemAsync
>;

function expectEveryWriteAppOnlyAndAfterFirstUnlock(expectedKeys: string[]) {
  const calls = mockSetItemAsync.mock.calls;
  expect(calls.map(([key]) => key).sort()).toEqual([...expectedKeys].sort());
  for (const [key, , options] of calls) {
    expect({ key, options }).toEqual({
      key,
      options: { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY },
    });
    expect(options).not.toHaveProperty('accessGroup');
  }
}

function expectEveryWriteSharedAndAfterFirstUnlock(expectedKeys: string[]) {
  const calls = mockSetItemAsync.mock.calls;
  expect(calls.map(([key]) => key).sort()).toEqual([...expectedKeys].sort());
  for (const [key, , options] of calls) {
    expect({ key, options }).toEqual({
      key,
      options: expect.objectContaining({
        keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
        accessGroup: KEYCHAIN_ACCESS_GROUP,
      }),
    });
  }
}

const ROOT = path.join(__dirname, '../../../..');

const KEYCHAIN_KEY = 'keychain-access-groups';

const APP_GROUPS_KEY = 'com.apple.security.application-groups';

type Config = { entitlements?: Record<string, unknown> };

type Mod = { modResults: Record<string, unknown> };

function appEntitlements(): Record<string, unknown> {
  const app = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.json'), 'utf8'));
  let config: Config = { entitlements: {} };
  for (const entry of app.expo.plugins) {
    const name = Array.isArray(entry) ? entry[0] : entry;
    if (typeof name !== 'string' || !name.startsWith('./src/plugins/')) continue;
    if (!/with-app-groups|with-keychain/.test(name)) continue;
    config = require(path.join(ROOT, name))(config);
  }
  return config.entitlements ?? {};
}

const teamPrefixed = (group: string) => /^\$\(AppIdentifierPrefix\)|^[A-Z0-9]{10}\./.test(group);

afterAll(settleVariants);

describe('credentialKeychain', () => {
  beforeAll(() => {
    useVariant('@/shared/native/engine', 0);
    useVariant('@/features/settings/lib/notifications/pushTokenRegistration', 0);
    useVariant('expo/config-plugins', 0);
  });

  describe('credentialKeychainAccessGroupMigration', () => {
    describe('reading credentials across the access group change', () => {
      it('moves an existing install’s items without signing it out', async () => {
        const keychain = fakeKeychain({
          legacy: { intervals_api_key: 'key', intervals_athlete_id: '42' },
        });

        const result = await readCredentialsWithMigration(keychain.io, KEYS);

        expect(result.values).toEqual(['key', '42']);
        expect(result.migratedKeys).toEqual([...KEYS]);
        expect(keychain.shared).toEqual({ intervals_api_key: 'key', intervals_athlete_id: '42' });
        expect(keychain.io.remove).not.toHaveBeenCalled();
      });

      it('still reads the credentials on the second launch after the move', async () => {
        const keychain = fakeKeychain({
          legacy: { intervals_api_key: 'key', intervals_athlete_id: '42' },
        });

        await readCredentialsWithMigration(keychain.io, KEYS);
        const second = await readCredentialsWithMigration(keychain.io, KEYS);

        expect(second.values).toEqual(['key', '42']);
        expect(second.migratedKeys).toEqual([]);
        expect(second.failedKeys).toEqual([]);
      });

      it('reads the shared group on every later launch and rewrites nothing', async () => {
        const keychain = fakeKeychain({
          shared: { intervals_api_key: 'key', intervals_athlete_id: '42' },
        });

        const result = await readCredentialsWithMigration(keychain.io, KEYS);

        expect(result.values).toEqual(['key', '42']);
        expect(result.migratedKeys).toEqual([]);
        expect(keychain.io.write).not.toHaveBeenCalled();
        expect(keychain.io.remove).not.toHaveBeenCalled();
      });

      it('migrates only the key that is still under the old attributes', async () => {
        const keychain = fakeKeychain({
          legacy: { intervals_athlete_id: '42' },
          shared: { intervals_api_key: 'key' },
        });

        const result = await readCredentialsWithMigration(keychain.io, KEYS);

        expect(result.values).toEqual(['key', '42']);
        expect(result.migratedKeys).toEqual(['intervals_athlete_id']);
      });

      it('reports a fresh install as signed out and touches nothing', async () => {
        const keychain = fakeKeychain({});

        const result = await readCredentialsWithMigration(keychain.io, KEYS);

        expect(result.values).toEqual([null, null]);
        expect(result.migratedKeys).toEqual([]);
        expect(result.failedKeys).toEqual([]);
        expect(keychain.io.write).not.toHaveBeenCalled();
      });

      it('keeps the old item and the athlete signed in when the write under the new attributes fails', async () => {
        const keychain = fakeKeychain({ legacy: { intervals_api_key: 'key' } });
        keychain.io.write.mockRejectedValueOnce(new Error('keychain busy'));

        const result = await readCredentialsWithMigration(keychain.io, ['intervals_api_key']);

        expect(result.values).toEqual(['key']);
        expect(result.migratedKeys).toEqual([]);
        expect(result.failedKeys).toEqual(['intervals_api_key']);
        expect(keychain.legacy).toEqual({ intervals_api_key: 'key' });
        expect(keychain.io.remove).not.toHaveBeenCalled();
      });

      it('retries the move on the next launch after a failed write', async () => {
        const keychain = fakeKeychain({ legacy: { intervals_api_key: 'key' } });
        keychain.io.write.mockRejectedValueOnce(new Error('keychain busy'));

        await readCredentialsWithMigration(keychain.io, ['intervals_api_key']);
        const second = await readCredentialsWithMigration(keychain.io, ['intervals_api_key']);

        expect(second.values).toEqual(['key']);
        expect(second.migratedKeys).toEqual(['intervals_api_key']);
        expect(second.failedKeys).toEqual([]);
        expect(keychain.shared).toEqual({ intervals_api_key: 'key' });
      });

      it('does not fall back to the old attributes when the shared read throws', async () => {
        const keychain = fakeKeychain({ legacy: { intervals_api_key: 'key' } });
        keychain.io.read.mockRejectedValue(new Error('keychain locked'));

        const result = await readCredentialsWithMigration(keychain.io, ['intervals_api_key']);

        expect(result.values).toEqual([null]);
        expect(result.failedKeys).toEqual(['intervals_api_key']);
        expect(keychain.io.write).not.toHaveBeenCalled();
        expect(keychain.io.remove).not.toHaveBeenCalled();
      });
    });

    describe('signing out across the access group change', () => {
      it('clears both copies, so the next launch does not migrate the athlete back in', async () => {
        const keychain = fakeKeychain({
          legacy: { intervals_api_key: 'key' },
          shared: { intervals_api_key: 'key' },
        });

        await deleteCredential(keychain.io, 'intervals_api_key');
        const result = await readCredentialsWithMigration(keychain.io, ['intervals_api_key']);

        expect(keychain.legacy).toEqual({});
        expect(keychain.shared).toEqual({});
        expect(result.values).toEqual([null]);
      });

      it('reads null for both keys after a migrated athlete signs out', async () => {
        const keychain = fakeKeychain({
          legacy: { intervals_api_key: 'key', intervals_athlete_id: '42' },
        });

        await readCredentialsWithMigration(keychain.io, KEYS);
        for (const key of KEYS) await deleteCredential(keychain.io, key);
        const result = await readCredentialsWithMigration(keychain.io, KEYS);

        expect(result.values).toEqual([null, null]);
      });
    });
  });

  /**
   * Scenario: the backup key entry and the key held offline are read only by the app, so they are
   * written with no access group. A value a build left in the shared group moves across on read,
   * and a value written again replaces the shared copy so a stale one cannot be read back.
   *
   * Expected behaviour: a write carries no access group, a value held only in the shared group is
   * returned and then lives in the app's own group, removal clears both, and a failed move keeps
   * the shared copy for the next launch.
   */
  describe('app-only secrets', () => {
    const KEY = 'backup_key';

    describe('on Android, where there are no access groups', () => {
      const original = Platform.OS;
      beforeEach(() => {
        Platform.OS = 'android';
      });
      afterEach(() => {
        Platform.OS = original;
      });

      // One slot per key: the options are ignored, and a delete removes whatever is there.
      function androidIo() {
        const items = new Map<string, string>();
        const io = {
          read: jest.fn(async (key: string) => items.get(key) ?? null),
          write: jest.fn(async (key: string, value: string) => {
            items.set(key, value);
          }),
          remove: jest.fn(async (key: string) => {
            items.delete(key);
          }),
        };
        return { io, items };
      }

      it('keeps a written value readable', async () => {
        const { io } = androidIo();
        const vault = appKeychainVault(io, KEY);

        await vault.write('entry-1');

        expect(await vault.read()).toBe('entry-1');
      });

      it('keeps the value across a second write and a read, and touches no shared copy', async () => {
        const { io } = androidIo();
        const vault = appKeychainVault(io, KEY);

        await vault.write('entry-1');
        await vault.write('entry-2');

        expect(await vault.read()).toBe('entry-2');
        expect(io.write).toHaveBeenCalledTimes(2);
        expect(io.remove).not.toHaveBeenCalled();
      });

      it('removes the one entry', async () => {
        const { io } = androidIo();
        const vault = appKeychainVault(io, KEY);
        await vault.write('entry-1');

        await vault.remove();

        expect(await vault.read()).toBeNull();
      });
    });

    it('writes the value with no access group and after first unlock', async () => {
      const keychain = fakeKeychain({});

      await appKeychainVault(keychain.io, KEY).write('entry-1');

      expect(keychain.io.write).toHaveBeenCalledTimes(1);
      const [, , options] = keychain.io.write.mock.calls[0];
      expect(options).toEqual({
        keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
      });
      expect(options).not.toHaveProperty('accessGroup');
    });

    it('reads a value held only in the shared group, moves it, and returns the same value', async () => {
      const keychain = fakeKeychain({ shared: { [KEY]: 'entry-1' } });

      const first = await appKeychainVault(keychain.io, KEY).read();
      const second = await appKeychainVault(keychain.io, KEY).read();

      expect(first).toBe('entry-1');
      expect(second).toBe('entry-1');
      expect(keychain.shared).toEqual({});
      expect(keychain.legacy).toEqual({ [KEY]: 'entry-1' });
    });

    it('deletes the shared copy only after the app copy is written', async () => {
      const keychain = fakeKeychain({ shared: { [KEY]: 'entry-1' } });

      await appKeychainVault(keychain.io, KEY).read();

      const writeOrder = keychain.io.write.mock.invocationCallOrder[0];
      const removeOrder = keychain.io.remove.mock.invocationCallOrder[0];
      expect(keychain.io.remove.mock.calls[0][1]).toMatchObject({
        accessGroup: KEYCHAIN_ACCESS_GROUP,
      });
      expect(writeOrder).toBeLessThan(removeOrder);
    });

    it('writes the value back from memory when the move leaves nothing in the app group', async () => {
      const keychain = fakeKeychain({ shared: { [KEY]: 'entry-1' } });
      const landInShared = keychain.io.write.getMockImplementation()!;
      keychain.io.write.mockImplementationOnce((key, value) =>
        landInShared(key, value, { accessGroup: KEYCHAIN_ACCESS_GROUP })
      );

      const value = await appKeychainVault(keychain.io, KEY).read();

      expect(value).toBe('entry-1');
      expect(keychain.legacy).toEqual({ [KEY]: 'entry-1' });
      expect(keychain.shared).toEqual({});
    });

    it('keeps the shared copy when the write into the app group fails', async () => {
      const keychain = fakeKeychain({ shared: { [KEY]: 'entry-1' } });
      keychain.io.write.mockRejectedValueOnce(new Error('keychain busy'));

      await expect(appKeychainVault(keychain.io, KEY).read()).rejects.toThrow('keychain busy');

      expect(keychain.shared).toEqual({ [KEY]: 'entry-1' });
      expect(keychain.legacy).toEqual({});
      expect(keychain.io.remove).not.toHaveBeenCalled();
    });

    it('moves the value on the next launch when the shared copy would not delete', async () => {
      const keychain = fakeKeychain({ shared: { [KEY]: 'entry-1' } });
      keychain.io.remove.mockRejectedValueOnce(new Error('keychain busy'));

      await expect(appKeychainVault(keychain.io, KEY).read()).rejects.toThrow('keychain busy');
      const value = await appKeychainVault(keychain.io, KEY).read();

      expect(value).toBe('entry-1');
      expect(keychain.shared).toEqual({});
    });

    it('does not return a stale shared copy after a newer value is written', async () => {
      const keychain = fakeKeychain({ shared: { [KEY]: 'old' } });

      await appKeychainVault(keychain.io, KEY).write('new');
      const value = await appKeychainVault(keychain.io, KEY).read();

      expect(value).toBe('new');
      expect(keychain.shared).toEqual({});
    });

    it('reads null when nothing is held in either group', async () => {
      const keychain = fakeKeychain({});

      expect(await appKeychainVault(keychain.io, KEY).read()).toBeNull();
      expect(keychain.io.write).not.toHaveBeenCalled();
    });

    it('removes the value from both groups with no access group, so sign-out clears both', async () => {
      const keychain = fakeKeychain({
        legacy: { [KEY]: 'app-copy' },
        shared: { [KEY]: 'shared-copy' },
      });

      await appKeychainVault(keychain.io, KEY).remove();

      expect(keychain.legacy).toEqual({});
      expect(keychain.shared).toEqual({});
      expect(await appKeychainVault(keychain.io, KEY).read()).toBeNull();
    });
  });

  /**
   * Scenario: a credential written without the shared access group and the
   * after-first-unlock attribute lands in the app's own group, where a
   * notification extension cannot read it on a locked phone.
   *
   * Expected behaviour: every keychain write the sign-in paths make carries both
   * options, and the key held offline is written the same way as the credential
   * it becomes.
   */

  describe('credential keychain writes', () => {
    beforeEach(() => {
      jest.clearAllMocks();
    });

    it('writes the API key, athlete id and key owner with the shared options', async () => {
      await useAuthStore.getState().setCredentials('key-1', 'i42');

      expectEveryWriteSharedAndAfterFirstUnlock([
        'intervals_api_key',
        'intervals_athlete_id',
        'intervals_api_key_athlete_id',
      ]);
    });

    it('writes the OAuth token and athlete id with the shared options', async () => {
      await useAuthStore.getState().setOAuthCredentials('token-1', 'i42');

      expectEveryWriteSharedAndAfterFirstUnlock(['intervals_access_token', 'intervals_athlete_id']);
    });

    it('writes the key held offline with no access group, so only the app reads it', async () => {
      await savePendingApiKey(' key-1 ');

      expectEveryWriteAppOnlyAndAfterFirstUnlock(['intervals_pending_api_key']);
    });
  });
});

describe('keychainEntitlements', () => {
  beforeAll(() => {
    useVariant('@/shared/native/engine', 1);
    useVariant('@/features/settings/lib/notifications/pushTokenRegistration', 1);
    useVariant('expo/config-plugins', 1);
  });

  /**
   * Scenario: an App Store provisioning profile grants `keychain-access-groups`
   * only under the team prefix, so a bare group id there fails signing. The
   * shared credential group is the App Group, which iOS already counts as an
   * access group for every target that declares it.
   *
   * Expected behaviour: no generated or tracked entitlement carries a bare
   * `keychain-access-groups` entry, and the group the credentials use is an App
   * Group each target declares.
   */

  describe('keychain entitlements', () => {
    it('the app declares no bare keychain access group', () => {
      const groups = (appEntitlements()[KEYCHAIN_KEY] as string[] | undefined) ?? [];
      expect(groups.filter((g) => !teamPrefixed(g))).toEqual([]);
    });

    it('the credential group is an App Group the app and the extension both declare', () => {
      expect(appEntitlements()[APP_GROUPS_KEY]).toContain(KEYCHAIN_ACCESS_GROUP);
      const ext = fs.readFileSync(
        path.join(ROOT, 'push/ios/VeloqPushExtension/VeloqPushExtension.entitlements'),
        'utf8'
      );
      const block = ext.match(
        /<key>com\.apple\.security\.application-groups<\/key>\s*<array>([\s\S]*?)<\/array>/
      );
      expect(block?.[1]).toContain(`<string>${KEYCHAIN_ACCESS_GROUP}</string>`);
    });
  });
});
