import {
  CREDENTIAL_KEYCHAIN_OPTIONS,
  deleteCredential,
  LEGACY_CREDENTIAL_KEYCHAIN_OPTIONS,
  KEYCHAIN_ACCESS_GROUP,
  readCredentialsWithMigration,
} from '@/shared/app/credentialKeychain';
import * as SecureStore from 'expo-secure-store';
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
  const groupsFor = (options: { accessGroup?: string }) =>
    options.accessGroup ? [options.accessGroup] : [APP_ID_GROUP, KEYCHAIN_ACCESS_GROUP];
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

function trackedEntitlementFiles(): string[] {
  const found: string[] = [];
  for (const dir of ['push', 'widget']) {
    const walk = (d: string) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p);
        else if (e.name.endsWith('.entitlements')) found.push(p);
      }
    };
    walk(path.join(ROOT, dir));
  }
  return found;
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
    /**
     * Scenario: the credential moves into the shared keychain access group, so a
     * notification service extension can read it, and to accessibility after first
     * unlock, so it can be read while the phone is locked. Every existing install
     * holds an item written under the old attributes.
     *
     * Expected behaviour: the upgrade reads under the old attributes and writes
     * under the new ones, once, and signs nobody out. A keychain that will not
     * answer is not taken as an absent credential and nothing is deleted on that
     * path.
     */

    /**
     * A keychain by iOS's rules: an item has one access group, a write with no
     * group lands in the app id group, and a read or delete with no group matches
     * every group the app holds.
     */

    describe('the credential keychain attributes', () => {
      vaultIt('writes into the shared group and after first unlock', () => {
        expect(CREDENTIAL_KEYCHAIN_OPTIONS.accessGroup).toBe(KEYCHAIN_ACCESS_GROUP);
        expect(CREDENTIAL_KEYCHAIN_OPTIONS.keychainAccessible).not.toBe(
          LEGACY_CREDENTIAL_KEYCHAIN_OPTIONS.keychainAccessible
        );
        expect(LEGACY_CREDENTIAL_KEYCHAIN_OPTIONS.accessGroup).toBeUndefined();
      });
    });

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

    it('writes the key held offline with the shared options', async () => {
      await savePendingApiKey(' key-1 ');

      expectEveryWriteSharedAndAfterFirstUnlock(['intervals_pending_api_key']);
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

    vaultIt.each(trackedEntitlementFiles())('%s declares no bare keychain access group', (file) => {
      const xml = fs.readFileSync(file, 'utf8');
      const block = xml.match(/<key>keychain-access-groups<\/key>\s*<array>([\s\S]*?)<\/array>/);
      const groups = block
        ? [...block[1].matchAll(/<string>(.*?)<\/string>/g)].map((m) => m[1])
        : [];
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
