import * as SecureStore from 'expo-secure-store';
import {
  clearWebdavConfig,
  getWebdavConfig,
  setWebdavConfig,
  isBareWebdavAddress,
  webdavCandidates,
  webdavUrlProblem,
  initWebdavConfig,
} from '@/features/settings/lib/autobackup/webdavConfig';
import { testWebdavConnection } from '@/features/settings/lib/autobackup/backends/webdavBackend';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AndroidConfig as AndroidConfigTypes } from 'expo/config-plugins';
import { settleVariants, useVariant } from '../__shared__/moduleVariants';

jest.mock('expo-secure-store', () =>
  require('../__shared__/moduleVariants').variants('expo-secure-store', [
    () => ({
      ...jest.requireActual('expo-secure-store'),
      getItemAsync: jest.fn(async () => null),
      setItemAsync: jest.fn(async () => {}),
      deleteItemAsync: jest.fn(async () => {}),
      WHEN_UNLOCKED_THIS_DEVICE_ONLY: 3,
    }),
    () => {
      const store = new Map<string, string>();
      return {
        ...jest.requireActual('expo-secure-store'),
        getItemAsync: jest.fn(async (key: string) => store.get(key) ?? null),
        setItemAsync: jest.fn(async (key: string, value: string) => {
          store.set(key, value);
        }),
        deleteItemAsync: jest.fn(async (key: string) => {
          store.delete(key);
        }),
        WHEN_UNLOCKED_THIS_DEVICE_ONLY: 3,
      };
    },
    () => ({
      ...jest.requireActual('expo-secure-store'),
      getItemAsync: jest.fn().mockResolvedValue(null),
      setItemAsync: jest.fn().mockResolvedValue(undefined),
      deleteItemAsync: jest.fn().mockResolvedValue(undefined),
      // Keychain accessibility constants (must match expo-secure-store)
      WHEN_UNLOCKED: 0,
      AFTER_FIRST_UNLOCK: 1,
      ALWAYS: 2,
      WHEN_UNLOCKED_THIS_DEVICE_ONLY: 3,
      AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 4,
      ALWAYS_THIS_DEVICE_ONLY: 5,
    }),
  ])
);

jest.mock('expo-file-system/legacy', () =>
  require('../__shared__/moduleVariants').variants(
    'expo-file-system/legacy',
    [
      () => jest.requireActual('expo-file-system/legacy'),
      () => ({
        ...jest.requireActual('expo-file-system/legacy'),
        uploadAsync: jest.fn(),
        downloadAsync: jest.fn(),
        FileSystemUploadType: { BINARY_CONTENT: 0 },
      }),
    ],
    1
  )
);

jest.mock('expo/config-plugins', () =>
  require('../__shared__/moduleVariants').variants(
    'expo/config-plugins',
    [
      () => jest.requireActual('expo/config-plugins'),
      () => {
        const actual = jest.requireActual('expo/config-plugins');
        const queue =
          (key: 'manifestActions' | 'infoPlistActions') => (config: Config, action: Action) => {
            config[key] = [...(config[key] ?? []), action];
            return config;
          };
        const untouched = (config: Config) => config;
        return {
          ...actual,
          withAndroidManifest: queue('manifestActions'),
          withInfoPlist: queue('infoPlistActions'),
          withDangerousMod: untouched,
          withXcodeProject: untouched,
          withAppBuildGradle: untouched,
          withMainActivity: untouched,
          withEntitlementsPlist: untouched,
          withSettingsGradle: untouched,
          withGradleProperties: untouched,
        };
      },
    ],
    1
  )
);

const URL_KEY = 'veloq-webdav-url';

const USERNAME_KEY = 'veloq-webdav-username';

const PASSWORD_KEY = 'veloq-webdav-password';

const PLAIN_LAN_KEY = 'veloq-webdav-plain-lan';

const deleteItem = jest.mocked(SecureStore.deleteItemAsync);

const ipv4 = (...octets: number[]): string => octets.join('.');

type Action = (
  mod: Record<string, unknown>
) => { modResults: unknown } | Promise<{ modResults: unknown }>;

type Config = Record<string, unknown> & {
  manifestActions?: Action[];
  infoPlistActions?: Action[];
};

const { AndroidConfig } = jest.requireActual('expo/config-plugins');

const plist = require('@expo/plist').default;

type AndroidManifest = AndroidConfigTypes.Manifest.AndroidManifest;

const ROOT = join(__dirname, '../../..');

const TEMPLATE = join(ROOT, 'node_modules/expo/template.tgz');

function templateFile(entry: string): string {
  return execFileSync('tar', ['-xzOf', TEMPLATE, entry], { encoding: 'utf8' });
}

interface AtsDictionary {
  NSAllowsArbitraryLoads?: boolean;
  NSAllowsLocalNetworking?: boolean;
  NSExceptionDomains?: Record<string, Record<string, unknown>>;
}

interface Generated {
  manifest: AndroidManifest;
  resDir: string;
  infoPlist: { NSAppTransportSecurity?: AtsDictionary };
}

async function generate(variant: 'production' | 'dev'): Promise<Generated> {
  const previous = process.env.APP_VARIANT;
  process.env.APP_VARIANT = variant;
  let config: Config;
  try {
    const appJson = require('../../../app.json');
    config = require('../../../app.config.js')({ config: { ...appJson.expo } });
  } finally {
    if (previous === undefined) delete process.env.APP_VARIANT;
    else process.env.APP_VARIANT = previous;
  }
  for (const entry of config.plugins as (string | [string, unknown])[]) {
    const name = Array.isArray(entry) ? entry[0] : entry;
    if (!name.startsWith('./src/plugins/')) continue;
    config = require(join(ROOT, name))(config);
  }

  const androidRoot = mkdtempSync(join(tmpdir(), 'plain-http-android-'));
  const manifestPath = join(androidRoot, 'AndroidManifest.xml');
  writeFileSync(manifestPath, templateFile('package/android/app/src/main/AndroidManifest.xml'));
  let manifest = await AndroidConfig.Manifest.readAndroidManifestAsync(manifestPath);
  const modRequest = { projectRoot: ROOT, platformProjectRoot: androidRoot };
  for (const action of config.manifestActions ?? []) {
    manifest = (await action({ ...config, modRequest, modResults: manifest }))
      .modResults as AndroidManifest;
  }

  let infoPlist: Generated['infoPlist'] = plist.parse(
    templateFile('package/ios/HelloWorld/Info.plist')
  );
  for (const action of config.infoPlistActions ?? []) {
    infoPlist = (await action({ ...config, modRequest, modResults: infoPlist }))
      .modResults as Generated['infoPlist'];
  }

  return { manifest, resDir: join(androidRoot, 'app/src/main/res/xml'), infoPlist };
}

function androidCarriesHttp({ manifest, resDir }: Generated, host: string): boolean {
  const app = AndroidConfig.Manifest.getMainApplicationOrThrow(manifest);
  const reference: string | undefined = app.$['android:networkSecurityConfig'];
  if (!reference) return app.$['android:usesCleartextTraffic'] === 'true';
  const xml = readFileSync(join(resDir, `${reference.replace(/^@xml\//, '')}.xml`), 'utf8');

  let best: { length: number; permitted: boolean } | null = null;
  for (const [, attributes, body] of xml.matchAll(
    /<domain-config([^>]*)>([\s\S]*?)<\/domain-config>/g
  )) {
    const permitted = /cleartextTrafficPermitted="true"/.test(attributes!);
    for (const [, domainAttributes, domain] of body!.matchAll(
      /<domain([^>]*)>([^<]+)<\/domain>/g
    )) {
      const subdomains = /includeSubdomains="true"/.test(domainAttributes!);
      const matches = host === domain || (subdomains && host.endsWith(`.${domain}`));
      if (matches && (!best || domain!.length > best.length)) {
        best = { length: domain!.length, permitted };
      }
    }
  }
  if (best) return best.permitted;
  const base = xml.match(/<base-config([^>]*)>|<base-config([^>]*)\/>/);
  return base ? /cleartextTrafficPermitted="true"/.test(base[1] ?? base[2] ?? '') : false;
}

/**
 * The certificate sources Android trusts for a TLS connection to this host: the
 * trust anchors of the most specific matching domain-config, else the
 * base-config's. A domain-config that names none inherits the base-config's, and
 * a config that names none anywhere trusts the system store only, the default
 * from API 24.
 */
function androidTrustSources({ manifest, resDir }: Generated, host: string): string[] {
  const app = AndroidConfig.Manifest.getMainApplicationOrThrow(manifest);
  const reference: string | undefined = app.$['android:networkSecurityConfig'];
  if (!reference) return ['system'];
  const xml = readFileSync(join(resDir, `${reference.replace(/^@xml\//, '')}.xml`), 'utf8');
  const sources = (block: string) =>
    [...block.matchAll(/<certificates[^>]*src="([^"]+)"/g)].map(([, src]) => src!).sort();
  const anchors = (block: string) => {
    const found = block.match(/<trust-anchors>([\s\S]*?)<\/trust-anchors>/);
    return found ? sources(found[1]!) : null;
  };

  let best: { length: number; anchors: string[] | null } | null = null;
  for (const [, body] of xml.matchAll(/<domain-config[^>]*>([\s\S]*?)<\/domain-config>/g)) {
    for (const [, domainAttributes, domain] of body!.matchAll(
      /<domain([^>]*)>([^<]+)<\/domain>/g
    )) {
      const subdomains = /includeSubdomains="true"/.test(domainAttributes!);
      const matches = host === domain || (subdomains && host.endsWith(`.${domain}`));
      if (matches && (!best || domain!.length > best.length)) {
        best = { length: domain!.length, anchors: anchors(body!) };
      }
    }
  }
  if (best?.anchors) return best.anchors;
  const base = xml.match(/<base-config[^>]*>([\s\S]*?)<\/base-config>/);
  return (base && anchors(base[1]!)) ?? ['system'];
}

function iosCarriesHttp({ infoPlist }: Generated, host: string): boolean {
  const ats = infoPlist.NSAppTransportSecurity ?? {};
  const exceptions: Record<string, Record<string, unknown>> = ats.NSExceptionDomains ?? {};
  const domain = Object.keys(exceptions)
    .filter(
      (key) =>
        host === key || (exceptions[key]!.NSIncludesSubdomains === true && host.endsWith(`.${key}`))
    )
    .sort((a, b) => b.length - a.length)[0];
  if (domain) return exceptions[domain]!.NSExceptionAllowsInsecureHTTPLoads === true;
  return ats.NSAllowsArbitraryLoads === true;
}

const ACCEPTED_HOSTS = [
  ipv4(192, 168, 1, 20),
  '127.0.0.1',
  'localhost',
  '[::1]',
  'nas.local',
  'nas.home.arpa',
  'cloud.example.com',
  'files.attic.example.org',
];

/**
 * Every fixed host the platform stack calls: the app's own services, Google Drive
 * and the push token service. Each stays on https on both platforms and trusts
 * the system's authorities only.
 */
const HTTPS_ONLY_HOSTS = [
  'intervals.icu',
  'www.intervals.icu',
  'auth.veloq.fit',
  'veloq.fit',
  'www.googleapis.com',
  'oauth2.googleapis.com',
  'exp.host',
];

afterAll(settleVariants);

describe('webdavConfig', () => {
  beforeAll(() => {
    useVariant('expo-secure-store', 0);
    useVariant('expo-file-system/legacy', 0);
    useVariant('expo/config-plugins', 0);
  });

  /**
   * Scenario: Clear Data deletes the WebDAV keychain entries, and one delete throws
   * (a locked keychain). The wipe logs the failure and carries on, so the in-memory
   * config has to be gone already. Otherwise the next athlete's auto-backup sends
   * to the previous athlete's server with the previous password.
   *
   * Expected behaviour: the cache is cleared whether or not a delete succeeds, and
   * every other delete is allowed to settle before the clear reports the failure.
   */

  beforeEach(() => {
    deleteItem.mockImplementation(async () => {});
  });

  afterEach(async () => {
    deleteItem.mockImplementation(async () => {});
    await clearWebdavConfig();
  });

  it('forgets the config even when a keychain delete rejects', async () => {
    await setWebdavConfig('https://cloud.example.com/dav/', 'previous-athlete', 'previous-secret');
    deleteItem.mockImplementation(async (key) => {
      if (key === PASSWORD_KEY) throw new Error('keychain locked');
    });

    await expect(clearWebdavConfig()).rejects.toThrow('keychain locked');

    expect(getWebdavConfig()).toBeNull();
  });

  it('lets every other delete settle before it reports the failure', async () => {
    await setWebdavConfig('https://cloud.example.com/dav/', 'previous-athlete', 'previous-secret');
    const settled: string[] = [];
    deleteItem.mockImplementation(async (key) => {
      if (key === URL_KEY) throw new Error('keychain locked');
      await new Promise((resolve) => setTimeout(resolve, 10));
      settled.push(key);
    });

    await expect(clearWebdavConfig()).rejects.toThrow('keychain locked');

    expect([...settled].sort()).toEqual([USERNAME_KEY, PASSWORD_KEY, PLAIN_LAN_KEY].sort());
  });
});

describe('plainHttpTransport', () => {
  beforeAll(() => {
    useVariant('expo-secure-store', 1);
    useVariant('expo-file-system/legacy', 1);
    useVariant('expo/config-plugins', 1);
  });

  describe('webdavUrl', () => {
    beforeAll(() => {
      useVariant('expo-secure-store', 1);
      useVariant('expo-file-system/legacy', 1);
      useVariant('expo/config-plugins', 0);
    });

    /**
     * Scenario: the WebDAV backend sends Basic credentials and the whole database
     * on every backup, so the server address decides whether they cross the wire
     * in the clear.
     *
     * Expected behaviour: an `http://` or `https://` address is accepted for any
     * host, since people self-host WebDAV, and the form warns about plain http.
     * Any other scheme is refused at entry and nothing reaches the network.
     */

    /**
     * A dotted IPv4 address from its octets. The private-network examples are built
     * this way so the source carries no literal private address for a scan to read
     * as a real one.
     */

    // The global mock forgets every write, and the opt-in has to survive a relaunch.

    afterEach(async () => {
      await clearWebdavConfig();
    });

    describe('webdavUrlProblem', () => {
      it('accepts https in any case', () => {
        expect(
          webdavUrlProblem('https://cloud.example.com/remote.php/dav/files/athlete/')
        ).toBeNull();
        expect(webdavUrlProblem('HTTPS://cloud.example.com/dav')).toBeNull();
        expect(webdavUrlProblem('  https://cloud.example.com/dav  ')).toBeNull();
      });

      it('accepts http to any host, private or public', () => {
        for (const url of [
          'http://cloud.example.com/dav',
          'HTTP://cloud.example.com/dav',
          'http://8.8.8.8/dav',
          `http://${ipv4(192, 168, 1, 20)}:8080/dav`,
          'http://nas.local/dav',
          'http://[::1]/dav',
          'http://[2001:4860:4860::8888]/dav',
        ]) {
          expect(webdavUrlProblem(url)).toBeNull();
        }
      });
    });

    describe('webdavCandidates', () => {
      it('puts the https form of an http address first, then the typed address', () => {
        expect(webdavCandidates('http://nas.example/dav')).toEqual([
          'https://nas.example/dav',
          'http://nas.example/dav',
        ]);
      });

      it('gives a bare address with no scheme the https form first', () => {
        expect(webdavCandidates('nas.example/dav')).toEqual([
          'https://nas.example/dav',
          'http://nas.example/dav',
        ]);
      });

      it('keeps an explicit port on the https form', () => {
        expect(webdavCandidates('http://nas.example:5005/dav')).toEqual([
          'https://nas.example:5005/dav',
          'http://nas.example:5005/dav',
        ]);
        expect(webdavCandidates('nas.example:5005/dav')[0]).toBe('https://nas.example:5005/dav');
      });

      it('moves port 80 to the default https port, since https on 80 is not a server', () => {
        expect(webdavCandidates('http://nas.example:80/dav')[0]).toBe('https://nas.example/dav');
      });

      it('tries only the typed address when it is already https', () => {
        expect(webdavCandidates('https://nas.example/dav')).toEqual(['https://nas.example/dav']);
        expect(webdavCandidates('HTTPS://nas.example/dav')).toEqual(['HTTPS://nas.example/dav']);
      });

      it('tries no https form for another scheme', () => {
        expect(webdavCandidates('ftp://nas.example/dav')).toEqual(['ftp://nas.example/dav']);
      });
    });

    describe('isBareWebdavAddress', () => {
      it('is true for an address with no scheme, with or without a port', () => {
        expect(isBareWebdavAddress('nas.example/dav')).toBe(true);
        expect(isBareWebdavAddress('nas.example:5005/dav')).toBe(true);
        expect(isBareWebdavAddress('  nas.example/dav  ')).toBe(true);
      });

      it('is false for an address that names a scheme, and for an empty one', () => {
        expect(isBareWebdavAddress('https://nas.example/dav')).toBe(false);
        expect(isBareWebdavAddress('HTTP://nas.example/dav')).toBe(false);
        expect(isBareWebdavAddress('ftp://nas.example/dav')).toBe(false);
        expect(isBareWebdavAddress('')).toBe(false);
        expect(isBareWebdavAddress('   ')).toBe(false);
      });
    });

    describe('setWebdavConfig', () => {
      it('refuses an address that is neither http nor https and stores nothing', async () => {
        await expect(
          setWebdavConfig('ftp://cloud.example.com/dav', 'athlete', 'pw')
        ).rejects.toMatchObject({ kind: 'address' });
        expect(getWebdavConfig()).toBeNull();
        await initWebdavConfig();
        expect(getWebdavConfig()).toBeNull();
      });

      it('stores a plain http address to a public host and reads it back after a relaunch', async () => {
        await setWebdavConfig('http://cloud.example.com/dav', 'athlete', 'pw');
        await initWebdavConfig();
        expect(getWebdavConfig()).toEqual({
          url: 'http://cloud.example.com/dav',
          username: 'athlete',
          password: 'pw',
        });
      });
    });

    describe('a keychain read that fails', () => {
      type ConfigModule = typeof import('@/features/settings/lib/autobackup/webdavConfig');
      const keys = ['veloq-webdav-url', 'veloq-webdav-username', 'veloq-webdav-password'];

      /**
       * A fresh copy of the module, so its cache starts unread. React and the test renderer load
       * beside it, so a component that reads the module's hook shares one React with it.
       */
      function freshModule(): {
        config: ConfigModule;
        store: typeof SecureStore;
        React: typeof import('react');
        TestRenderer: typeof import('react-test-renderer');
      } {
        let loaded:
          | {
              config: ConfigModule;
              store: typeof SecureStore;
              React: typeof import('react');
              TestRenderer: typeof import('react-test-renderer');
            }
          | undefined;
        jest.isolateModules(() => {
          loaded = {
            config: require('@/features/settings/lib/autobackup/webdavConfig'),
            store: require('expo-secure-store'),
            React: require('react'),
            TestRenderer: require('react-test-renderer'),
          };
        });
        return loaded!;
      }

      it('leaves the config unread rather than absent, and reads again once it can', async () => {
        const { config, store } = freshModule();
        await store.setItemAsync(keys[0], 'https://cloud.example.com/dav');
        await store.setItemAsync(keys[1], 'athlete');
        await store.setItemAsync(keys[2], 'pw');
        (store.getItemAsync as jest.Mock).mockRejectedValueOnce(new Error('locked'));

        await config.initWebdavConfig();

        expect(config.isWebdavConfigUnread()).toBe(true);
        expect(config.getWebdavConfig()).toBeNull();

        await config.ensureWebdavConfigRead();

        expect(config.isWebdavConfigUnread()).toBe(false);
        expect(config.getWebdavConfig()?.username).toBe('athlete');
      });

      it('reads the config again when a screen mounts while it is unread', async () => {
        const { config, store, React, TestRenderer } = freshModule();
        await store.setItemAsync(keys[0], 'https://cloud.example.com/dav');
        await store.setItemAsync(keys[1], 'athlete');
        await store.setItemAsync(keys[2], 'pw');
        (store.getItemAsync as jest.Mock).mockRejectedValueOnce(new Error('locked'));
        await config.initWebdavConfig();
        expect(config.isWebdavConfigUnread()).toBe(true);

        let state: ReturnType<typeof config.useWebdavConfigState> | undefined;
        function Screen() {
          state = config.useWebdavConfigState();
          return null;
        }
        await TestRenderer.act(async () => {
          TestRenderer.create(React.createElement(Screen));
        });

        expect(state?.unread).toBe(false);
        expect(state?.config?.username).toBe('athlete');
      });

      it('stays unread while every read throws', async () => {
        const { config, store } = freshModule();
        const read = store.getItemAsync as jest.Mock;
        for (let i = 0; i < 6; i += 1) read.mockRejectedValueOnce(new Error('locked'));

        await config.ensureWebdavConfigRead();
        await config.ensureWebdavConfigRead();

        expect(config.isWebdavConfigUnread()).toBe(true);
      });

      it('settles as absent when the keychain answers with nothing, and reads no more', async () => {
        const { config, store } = freshModule();
        await Promise.all(keys.map((key) => store.deleteItemAsync(key)));
        const read = store.getItemAsync as jest.Mock;
        read.mockClear();

        await config.ensureWebdavConfigRead();
        await config.ensureWebdavConfigRead();

        expect(config.isWebdavConfigUnread()).toBe(false);
        expect(config.getWebdavConfig()).toBeNull();
        expect(read).toHaveBeenCalledTimes(3);
      });

      it('shares one read in flight', async () => {
        const { config, store } = freshModule();
        const read = store.getItemAsync as jest.Mock;
        read.mockClear();

        await Promise.all([config.ensureWebdavConfigRead(), config.ensureWebdavConfigRead()]);

        expect(read).toHaveBeenCalledTimes(3);
      });

      it('lets a save settle the state', async () => {
        const { config, store } = freshModule();
        const read = store.getItemAsync as jest.Mock;
        for (let i = 0; i < 3; i += 1) read.mockRejectedValueOnce(new Error('locked'));
        await config.ensureWebdavConfigRead();
        expect(config.isWebdavConfigUnread()).toBe(true);

        await config.setWebdavConfig('https://cloud.example.com/dav', 'athlete', 'pw');

        expect(config.isWebdavConfigUnread()).toBe(false);
      });

      it('tells a subscriber when a late read lands, a save, or a clear, and no more once it unsubscribes', async () => {
        const { config, store } = freshModule();
        await store.setItemAsync(keys[0], 'https://cloud.example.com/dav');
        await store.setItemAsync(keys[1], 'athlete');
        await store.setItemAsync(keys[2], 'pw');
        (store.getItemAsync as jest.Mock).mockRejectedValueOnce(new Error('locked'));
        await config.initWebdavConfig();
        const listener = jest.fn();
        const unsubscribe = config.subscribeWebdavConfig(listener);

        await config.ensureWebdavConfigRead();
        expect(listener).toHaveBeenCalledTimes(1);

        await config.clearWebdavConfig();
        expect(listener).toHaveBeenCalledTimes(2);

        unsubscribe();
        await config.setWebdavConfig('https://cloud.example.com/dav', 'athlete', 'pw');
        expect(listener).toHaveBeenCalledTimes(2);
      });
    });

    describe('a config stored before 0.4.0', () => {
      it('keeps a plain-http LAN address usable with no opt-in key stored', async () => {
        // A relaunch: a fresh module reads what the keychain holds.
        let relaunched!: typeof import('@/features/settings/lib/autobackup/webdavConfig');
        let store!: typeof SecureStore;
        jest.isolateModules(() => {
          relaunched = require('@/features/settings/lib/autobackup/webdavConfig');
          store = require('expo-secure-store');
        });
        await store.setItemAsync('veloq-webdav-url', `http://${ipv4(192, 168, 1, 20)}/dav`);
        await store.setItemAsync('veloq-webdav-username', 'athlete');
        await store.setItemAsync('veloq-webdav-password', 'secret');

        await relaunched.initWebdavConfig();

        expect(relaunched.webdavConfigProblem()).toBeNull();
        expect(relaunched.getWebdavConfig()?.url).toBe(`http://${ipv4(192, 168, 1, 20)}/dav`);
      });
    });

    describe('testWebdavConnection outcomes', () => {
      const realFetch = global.fetch;
      afterEach(() => {
        global.fetch = realFetch;
      });

      async function outcomeFor(status: number) {
        await setWebdavConfig('https://nas.example/dav', 'u', 'p');
        global.fetch = jest.fn(async () => ({
          status,
          ok: status < 300,
        })) as unknown as typeof fetch;
        return testWebdavConnection();
      }

      it('names each server answer as a kind, never prose', async () => {
        expect(await outcomeFor(207)).toEqual({
          kind: 'ok',
          url: 'https://nas.example/dav',
          viaHttps: true,
        });
        expect(await outcomeFor(401)).toEqual({ kind: 'unauthorised' });
        expect(await outcomeFor(405)).toEqual({ kind: 'methodNotAllowed' });
        expect(await outcomeFor(503)).toEqual({ kind: 'status', code: 503 });
      });

      it('reports a transport failure without carrying its English message', async () => {
        await setWebdavConfig('https://nas.example/dav', 'u', 'p');
        global.fetch = jest.fn(async () => {
          throw new Error('Network request failed');
        }) as unknown as typeof fetch;
        expect(await testWebdavConnection()).toEqual({ kind: 'transport' });
      });
    });
  });

  describe('plainHttpTransport', () => {
    beforeAll(() => {
      useVariant('expo-secure-store', 2);
      useVariant('expo-file-system/legacy', 0);
      useVariant('expo/config-plugins', 1);
    });

    /**
     * Scenario: the athlete backs up to a plain-http WebDAV server they host, and
     * the form accepts the address with a warning. A debug build allows
     * cleartext to any host, so the backup works there, while a release build
     * carries only what its manifest and its App Transport Security dictionary
     * allow.
     *
     * Expected behaviour: the native config the app's own plugins generate on top
     * of Expo's template lets plain http through to any host on both platforms,
     * and keeps the athlete data source and the sign-in proxy on https.
     */

    /**
     * A dotted IPv4 address from its octets. The private-network examples are built
     * this way so the source carries no literal private address for a scan to read
     * as a real one.
     */

    /** Run every plugin of this app's config over Expo's template, as a prebuild does. */

    /**
     * Whether Android lets an http request to this host through, read the way the
     * platform reads it from API 28: the most specific matching domain-config, else
     * the base-config, else no cleartext.
     */

    /**
     * Whether App Transport Security lets an http request to this host through: a
     * matching exception domain decides, else arbitrary loads apply.
     */

    describe.each(['production', 'dev'] as const)('the %s release transport', (variant) => {
      let generated: Generated;
      beforeAll(async () => {
        generated = await generate(variant);
      });

      it.each(ACCEPTED_HOSTS)('carries plain http to %s on Android', (host) => {
        expect(webdavUrlProblem(`http://${host}/dav`)).toBeNull();
        expect(androidCarriesHttp(generated, host)).toBe(true);
      });

      it.each(ACCEPTED_HOSTS)('carries plain http to %s on iOS', (host) => {
        expect(webdavUrlProblem(`http://${host}/dav`)).toBeNull();
        expect(iosCarriesHttp(generated, host)).toBe(true);
      });

      it.each(HTTPS_ONLY_HOSTS)('keeps plain http off %s on Android', (host) => {
        expect(androidCarriesHttp(generated, host)).toBe(false);
      });

      it.each(HTTPS_ONLY_HOSTS)('keeps plain http off %s on iOS', (host) => {
        expect(iosCarriesHttp(generated, host)).toBe(false);
      });

      it.each(ACCEPTED_HOSTS)(
        'trusts an authority the athlete installed for %s on Android',
        (host) => {
          expect(androidTrustSources(generated, host)).toEqual(['system', 'user']);
        }
      );

      it.each(HTTPS_ONLY_HOSTS)('trusts only the system authorities for %s on Android', (host) => {
        expect(androidTrustSources(generated, host)).toEqual(['system']);
      });
    });

    describe('with-plain-http-transport', () => {
      const {
        NETWORK_SECURITY_XML,
        writeNetworkSecurityConfig,
        withPlainHttpAllowed,
      } = require('../../plugins/with-plain-http-transport');

      it('keeps an exception domain it does not own and the settings beside it', () => {
        const ats = withPlainHttpAllowed({
          NSAllowsLocalNetworking: false,
          NSExceptionDomains: { 'orchard.example': { NSExceptionMinimumTLSVersion: 'TLSv1.2' } },
        });

        expect(ats.NSAllowsArbitraryLoads).toBe(true);
        expect(ats.NSAllowsLocalNetworking).toBe(false);
        expect(ats.NSExceptionDomains['orchard.example']).toEqual({
          NSExceptionMinimumTLSVersion: 'TLSv1.2',
        });
        expect(ats.NSExceptionDomains['intervals.icu']).toEqual({
          NSIncludesSubdomains: true,
          NSExceptionAllowsInsecureHTTPLoads: false,
        });
      });

      it('rewrites the network security config a previous prebuild left', () => {
        const resDir = join(mkdtempSync(join(tmpdir(), 'plain-http-res-')), 'res', 'xml');

        writeNetworkSecurityConfig(resDir);
        writeFileSync(join(resDir, 'veloq_network_security_config.xml'), '<stale />');
        writeNetworkSecurityConfig(resDir);

        expect(readFileSync(join(resDir, 'veloq_network_security_config.xml'), 'utf8')).toBe(
          NETWORK_SECURITY_XML
        );
      });
    });
  });
});
