import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import * as FileSystem from 'expo-file-system/legacy';
import { exportRecordBackup } from '@/features/settings/lib/backup/backup';
import { inBackupSlot } from '@/features/settings/lib/backup/backupSlot';
import { shareExistingFile } from '@/shared/native/shareFile';
import { PREFERENCE_KEYS } from '@/shared/storage/migrateSettingsToSqlite';
import { satelliteProviders } from '@/features/maps/components/mapStyles';
import { initialiseApp, retryStartupAreas, startLaunch } from '@/composition/launch';
import { useAuthStore } from '@/shared/app/AuthStore';
import { useLanguageStore } from '@/shared/app/LanguageStore';
import { i18n } from '@/i18n';
import { initialiseDebugStore } from '@/features/settings/stores/DebugStore';
import { useSupportStore } from '@/shared/app/SupportStore';
import { settleVariants, useVariant } from '../__shared__/moduleVariants';
import { EngineClient } from '../../../modules/veloqrs/src/EngineClient';
import { bindDelegates } from '../../../modules/veloqrs/src/delegates/bind';
import * as launchDelegates from '../../../modules/veloqrs/src/delegates/launch';

/** The fake-timer options of the `jest` global the test calls, so the type follows that Jest. */
type FakeTimersConfig = Extract<
  NonNullable<Parameters<typeof jest.useFakeTimers>[0]>,
  { legacyFakeTimers?: false }
>;

jest.mock('@/features/settings/stores/DebugStore', () =>
  require('../__shared__/moduleVariants').variants('@/features/settings/stores/DebugStore', [
    () => ({
      initialiseDebugStore: jest.fn().mockResolvedValue(undefined),
    }),
    () => jest.requireActual('@/features/settings/stores/DebugStore'),
  ])
);

jest.mock('@/shared/native/engine', () =>
  require('../__shared__/moduleVariants').variants('@/shared/native/engine', [
    () => ({
      getEngine: () => mockEngine,
      getRouteDbPath: () => mockRouteDbPath,
      isEngineReady: () => mockEngineOpen,
      resolveRouteDbPath: () => {
        calls.push({ name: 'resolveRouteDbPath' });
        return Promise.resolve(mockRouteDbPath);
      },
    }),
    () => ({
      getEngine: () => mockEngineSupportStateRestoredBeforeStoresRead,
      getRouteDbPath: () => mockRouteDbPath,
      isEngineReady: () => mockEngineOpen,
      resolveRouteDbPath: () => {
        calls.push({ name: 'resolveRouteDbPath' });
        return Promise.resolve(mockRouteDbPath);
      },
    }),
    () => jest.requireActual('@/shared/native/engine'),
  ])
);

jest.mock('expo-file-system/legacy', () =>
  require('../__shared__/moduleVariants').variants('expo-file-system/legacy', [
    () => ({
      ...jest.requireActual('expo-file-system/legacy'),
      documentDirectory: 'file:///data/documents/',
      cacheDirectory: 'file:///cache/',
      makeDirectoryAsync: jest.fn().mockResolvedValue(undefined),
      readDirectoryAsync: jest.fn(async (dir: string) => [
        ...new Set(
          [...mockFiles]
            .filter((uri) => uri.startsWith(dir))
            .map((uri) => uri.slice(dir.length).split('/')[0])
        ),
      ]),
      deleteAsync: jest.fn(async (uri: string) => {
        mockFiles.delete(uri);
      }),
    }),
    () => jest.requireActual('expo-file-system/legacy'),
  ])
);

jest.mock('@/shared/native/shareFile', () =>
  require('../__shared__/moduleVariants').variants('@/shared/native/shareFile', [
    () => ({
      shareExistingFile: jest.fn().mockResolvedValue(undefined),
      sweepSecretExports: jest.fn().mockResolvedValue(undefined),
      sweepStaleExports: jest.fn().mockResolvedValue(undefined),
    }),
    () => jest.requireActual('@/shared/native/shareFile'),
  ])
);

jest.mock('veloqrs', () =>
  require('../__shared__/moduleVariants').variants('veloqrs', [
    () =>
      require('../__shared__/veloqrsStub').withOverrides({
        settings: require('../__shared__/veloqrsStub').namespacesOver(() =>
          require('@/shared/native/engine').getEngine()
        ).settings,
      }),
    () => require('../__shared__/veloqrsStub').withOverrides(),
  ])
);

jest.mock('@/shared/native/backupExclusion', () =>
  require('../__shared__/moduleVariants').variants('@/shared/native/backupExclusion', [
    () => ({
      excludeFromBackup: jest.fn(() => true),
      excludeExistingFromBackup: jest.fn(() => true),
    }),
    () => jest.requireActual('@/shared/native/backupExclusion'),
  ])
);

jest.mock('../../../modules/veloqrs/src/generated/veloqrs', () =>
  require('../__shared__/moduleVariants').variants(
    '../../../modules/veloqrs/src/generated/veloqrs',
    [
      () => jest.requireActual('../../../modules/veloqrs/src/generated/veloqrs'),
      () => ({
        __esModule: true,
        default: { initialize: jest.fn() },
        FfiInitOutcome: { Opened: 1, NotAttempted: 5, Failed: 6 },
        VeloqEngine: {
          create: () => mockNativeEngine,
        },
      }),
    ],
    1
  )
);

type Call = { name: string; key?: string };

const calls: Call[] = [];

const stored = new Map<string, string>();

let mockEngineOpen = false;

let mockRouteDbPath = '/data/routes.db';

const mockFiles = new Set<string>();

const mockEngine = {
  get ready(): boolean {
    return mockEngineOpen;
  },
  initWithPath: jest.fn((path: string): boolean => {
    calls.push({ name: 'initWithPath', key: path });
    mockEngineOpen = true;
    return true;
  }),
  openWithPath: jest.fn(async (path: string): Promise<boolean> => mockEngine.initWithPath(path)),
  getSetting: jest.fn((key: string): string | undefined => {
    calls.push({ name: 'getSetting', key });
    return mockEngineOpen ? stored.get(key) : undefined;
  }),
  setSetting: jest.fn(),
  setSettings: jest.fn(),
  deleteSetting: jest.fn(),
  getActivityCount: jest.fn(() => {
    calls.push({ name: 'getActivityCount' });
    return 408;
  }),
  setSyncCredentials: jest.fn(),
  clearSyncCredentials: jest.fn(),
  getUnplacedBackupRecords: jest.fn(async () => {
    calls.push({ name: 'getUnplacedBackupRecords' });
    return [{ kind: 'import', name: null, reason: 'import_paused' }];
  }),
  restoreRecordJson: jest.fn(async () => {
    calls.push({ name: 'restoreRecordJson' });
    return { placed: 1, unplaced: 0, missingActivityIds: [] };
  }),
  syncNow: jest.fn(),
  setNameTranslations: jest.fn(),
  runLibraryExport: jest.fn(async (path: string) => {
    mockFiles.add(`file://${path}`);
  }),
};

const secureGet = SecureStore.getItemAsync as jest.Mock;

function keychain(values: Record<string, string>): void {
  secureGet.mockImplementation((key: string) => Promise.resolve(values[key] ?? null));
}

const MIGRATED_KEYS = [
  'veloq-language-preference',
  'veloq-theme-preference',
  'veloq-primary-sport',
  'veloq-primary-sport-default',
  'veloq-unit-preference',
  'veloq-route-settings',
  'veloq-heatmap-enabled',
  'veloq-map-routes-visible',
  'veloq-map-heatmap-visible',
  'veloq-map-activities-visible',
  'dashboard_summary_card',
  'veloq-debug-mode',
  'veloq-tile-cache',
  'veloq-whats-new-seen',
  'veloq-insights-fingerprint',
  'veloq-recording-preferences',
  'veloq-upload-permission',
  'veloq-notification-preferences',
  'veloq-notification-prompt-dismissed',
  'veloq-support-store',
  'veloq-track-fetch-dismissed',
  'veloq-usage',
  'veloq-tour-offer',
  'veloq-sections-changed-dismissed',
  '__settings_missing_preferences_migrated',
  'veloq-terrain-override-cleanup-done',
];

async function resumedImportSettled(): Promise<void> {
  for (let tick = 0; tick < 100; tick++) {
    if (jest.mocked(initialiseDebugStore).mock.calls.length >= 2) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
}

function migratedLibrary(): void {
  for (const key of [...MIGRATED_KEYS, ...PREFERENCE_KEYS]) stored.set(key, '{}');
  stored.set('veloq-language-preference', 'de-DE');
  stored.set('veloq-language-follows-system-checked', '1');
}

const staleBackups = [
  'file:///cache/exports/veloq-backup-2026-09-01.zip',
  'file:///cache/exports/veloq-record-abandoned.tmp',
  'file:///cache/veloq-backup-2026-09-01.veloqdb',
  'file:///cache/veloq-autobackup-123.veloqdb',
  'file:///data/documents/veloq-record-abandoned.tmp',
];

const retainedFiles = [
  'file:///data/documents/veloq-decisions.zip',
  'file:///data/documents/backups/veloq-backup-kept.zip',
  'file:///cache/restores/veloq-record-active.tmp',
  'file:///cache/DocumentPicker/veloq-backup-picked.zip',
  'file:///cache/exports/River_Ride.gpx',
  'file:///cache/exports/veloq-crash-log.txt',
  'file:///cache/veloq-backup-unrelated.txt',
  'file:///cache/veloq-autobackup-unrelated.zip',
];

const sharedBulkArchive = 'file:///cache/exports/veloq-activities-2026-09-01.zip';

function seedBackupFiles() {
  for (const uri of [...staleBackups, sharedBulkArchive, ...retainedFiles]) mockFiles.add(uri);
}

function deferred() {
  let resolve = () => {};
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

async function finishBackupWork() {
  await inBackupSlot(async () => {});
}

const CLOCK_ONLY: FakeTimersConfig['doNotFake'] = [
  'setTimeout',
  'clearTimeout',
  'setInterval',
  'clearInterval',
  'setImmediate',
  'clearImmediate',
  'nextTick',
  'queueMicrotask',
  'performance',
];

const mockEngineSupportStateRestoredBeforeStoresRead = {
  get ready(): boolean {
    return mockEngineOpen;
  },
  initWithPath: jest.fn((path: string): boolean => {
    calls.push({ name: 'initWithPath', key: path });
    mockEngineOpen = true;
    return true;
  }),
  openWithPath: jest.fn(async (path: string): Promise<boolean> =>
    mockEngineSupportStateRestoredBeforeStoresRead.initWithPath(path)
  ),
  getSetting: jest.fn((key: string): string | undefined => {
    calls.push({ name: 'getSetting', key });
    return mockEngineOpen ? stored.get(key) : undefined;
  }),
  setSetting: jest.fn(),
  setSettings: jest.fn(),
  deleteSetting: jest.fn(),
  getActivityCount: jest.fn(() => {
    calls.push({ name: 'getActivityCount' });
    return 408;
  }),
  setSyncCredentials: jest.fn(),
  clearSyncCredentials: jest.fn(),
  getUnplacedBackupRecords: jest.fn(async () => {
    calls.push({ name: 'getUnplacedBackupRecords' });
    return [{ kind: 'import', name: null, reason: 'import_paused' }];
  }),
  restoreRecordJson: jest.fn(async () => {
    calls.push({ name: 'restoreRecordJson' });
    return { placed: 1, unplaced: 0, missingActivityIds: [] };
  }),
  syncNow: jest.fn(),
  runRecordBackup: jest.fn(async (path: string) => {
    mockFiles.add(`file://${path}`);
  }),
};

const STATS = {
  activityCount: 490,
  signatureCacheSize: 0,
  groupCount: 0,
  sectionCount: 0,
  groupsDirty: false,
  sectionsDirty: false,
  gpsTrackCount: 0,
  oldestDate: BigInt(1700000000),
  newestDate: BigInt(1760000000),
  activityWindowOldest: '2026-07-08',
};

const mockSettings = { getSetting: jest.fn(), setSetting: jest.fn() };

const mockHeatmap = { setTilesPath: jest.fn(), clearTilesPath: jest.fn() };

const mockNativeEngine = {
  isInitialized: () => true,
  initOutcome: () => 1,
  setObserver: jest.fn(),
  destroy: jest.fn(),
  launchData: jest.fn(() => STATS),
  getStats: jest.fn(() => STATS),
  getActivityCount: jest.fn(() => 490),
  setNameTranslations: jest.fn(),
  settings: () => mockSettings,
  heatmap: () => mockHeatmap,
};

const DB = '/data/routes.db';

function openClient() {
  const client = EngineClient.getInstance();
  /* eslint-disable @typescript-eslint/no-explicit-any */
  (client as any).initialised = false;
  (client as any).dbPath = null;
  (client as any).engine = null;
  /* eslint-enable @typescript-eslint/no-explicit-any */
  client.heatmapTilesPath = null;
  expect(client.initWithPath(DB)).toBe(true);
  return client;
}

afterAll(settleVariants);

describe('launch', () => {
  beforeAll(() => {
    useVariant('@/features/settings/stores/DebugStore', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('expo-file-system/legacy', 0);
    useVariant('@/shared/native/shareFile', 0);
    useVariant('veloqrs', 0);
    useVariant('@/shared/native/backupExclusion', 0);
    useVariant('../../../modules/veloqrs/src/generated/veloqrs', 0);
  });

  describe('launch', () => {
    beforeAll(() => {
      useVariant('@/shared/native/engine', 0);
    });

    /**
     * Scenario: a cold start with credentials in the keychain and a library on
     * disk. Every store's first read should come out of SQLite, which means the
     * engine has to be open before the stores are restored.
     *
     * Expected behaviour: the engine opens once auth resolves and before any
     * setting is read, no read falls through to AsyncStorage, the tile cache key
     * is read once, i18n still starts on the saved language, the launch is
     * marked step by step, and nothing probes the engine for a legacy purchaser.
     */

    /** Every key the launch reads, as an install that has run 0.4.0 once holds them. */

    /** Waits until the launch's resumed import has reloaded the stores, or gives up after a while. */

    beforeEach(() => {
      calls.length = 0;
      stored.clear();
      mockFiles.clear();
      mockEngineOpen = false;
      mockRouteDbPath = '/data/routes.db';
      jest.clearAllMocks();
      useAuthStore.setState({ isAuthenticated: false, isLoading: true, athleteId: null });
      useLanguageStore.setState({ language: null, isInitialised: false });
    });

    describe('initialiseApp', () => {
      it('opens the engine after auth and before any setting is read', async () => {
        keychain({ intervals_api_key: 'key', intervals_athlete_id: 'i12345' });
        migratedLibrary();
        const getItem = jest.spyOn(AsyncStorage, 'getItem');

        await expect(initialiseApp()).resolves.toBeNull();

        const open = calls.findIndex((c) => c.name === 'initWithPath');
        const firstRead = calls.findIndex((c) => c.name === 'getSetting');
        expect(open).toBeGreaterThanOrEqual(0);
        expect(firstRead).toBeGreaterThan(open);
        expect(mockEngine.initWithPath).toHaveBeenCalledTimes(1);
        expect(getItem).not.toHaveBeenCalled();
        expect(useAuthStore.getState().isAuthenticated).toBe(true);
      });

      it('starts auth initialisation from startLaunch alone, once, with no render', async () => {
        keychain({ intervals_api_key: 'key', intervals_athlete_id: 'i12345' });
        migratedLibrary();

        const first = startLaunch();
        const second = startLaunch();

        expect(second).toBe(first);
        await expect(first).resolves.toBeNull();
        expect(useAuthStore.getState().isAuthenticated).toBe(true);
        expect(mockEngine.initWithPath).toHaveBeenCalledTimes(1);
      });

      it('reads no setting while an upgrading open is still running', async () => {
        keychain({ intervals_api_key: 'key', intervals_athlete_id: 'i12345' });
        migratedLibrary();
        let finishOpen: (opened: boolean) => void = () => {};
        mockEngine.openWithPath.mockImplementationOnce(
          () =>
            new Promise<boolean>((resolve) => {
              finishOpen = (opened) => {
                if (opened) mockEngine.initWithPath('/data/routes.db');
                resolve(opened);
              };
            })
        );

        const launched = initialiseApp();
        await new Promise((resolve) => setImmediate(resolve));
        await new Promise((resolve) => setImmediate(resolve));

        expect(calls.some((c) => c.name === 'getSetting')).toBe(false);

        finishOpen(true);
        await expect(launched).resolves.toBeNull();
        expect(calls.some((c) => c.name === 'getSetting')).toBe(true);
      });

      it('cleans stored terrain failures before any store or provider reads the overrides', async () => {
        keychain({ intervals_api_key: 'key', intervals_athlete_id: 'i12345' });
        migratedLibrary();
        stored.delete('veloq-terrain-override-cleanup-done');
        stored.set(
          'veloq-map-activity-overrides',
          JSON.stringify({ a: { terrain3D: false }, b: { style: 'satellite', terrain3D: false } })
        );
        mockEngine.setSetting.mockImplementation((key: string, value: string) => {
          stored.set(key, value);
        });

        await expect(initialiseApp()).resolves.toBeNull();

        expect(JSON.parse(stored.get('veloq-map-activity-overrides')!)).toEqual({
          b: { style: 'satellite' },
        });
        expect(stored.get('veloq-terrain-override-cleanup-done')).toBe('1');
      });

      it('removes the retired 0.3.x caches and the 0.4.x athlete id on a launch that opens the library', async () => {
        keychain({ intervals_api_key: 'key', intervals_athlete_id: 'i12345' });
        migratedLibrary();
        await AsyncStorage.setItem('veloq-query-cache', '{"clientState":{"queries":[]}}');
        await AsyncStorage.setItem('veloq_geocode_cache', '{"a":"Somewhere"}');
        await AsyncStorage.setItem('cached_athlete_id', 'i12345');

        await expect(initialiseApp()).resolves.toBeNull();

        await expect(AsyncStorage.getItem('veloq-query-cache')).resolves.toBeNull();
        await expect(AsyncStorage.getItem('veloq_geocode_cache')).resolves.toBeNull();
        await expect(AsyncStorage.getItem('cached_athlete_id')).resolves.toBeNull();
      });

      it('keeps the 0.4.x athlete id when the library stays closed, for the login screen to read', async () => {
        keychain({});
        await AsyncStorage.setItem('veloq-query-cache', '{"clientState":{"queries":[]}}');
        await AsyncStorage.setItem('cached_athlete_id', 'i12345');

        await expect(initialiseApp()).resolves.toBeNull();

        await expect(AsyncStorage.getItem('veloq-query-cache')).resolves.toBeNull();
        await expect(AsyncStorage.getItem('cached_athlete_id')).resolves.toBe('i12345');
      });

      it('settles where the database lives before opening it', async () => {
        keychain({ intervals_api_key: 'key', intervals_athlete_id: 'i12345' });
        migratedLibrary();

        await expect(initialiseApp()).resolves.toBeNull();

        // The move is only a consistent snapshot of the database and its journal
        // while no connection is open, so it cannot follow initWithPath.
        const resolve = calls.findIndex((c) => c.name === 'resolveRouteDbPath');
        const open = calls.findIndex((c) => c.name === 'initWithPath');
        expect(resolve).toBeGreaterThanOrEqual(0);
        expect(open).toBeGreaterThan(resolve);
      });

      it('falls back to storage only for a key the engine does not hold', async () => {
        keychain({ intervals_api_key: 'key', intervals_athlete_id: 'i12345' });
        migratedLibrary();
        stored.delete('veloq-unit-preference');
        const getItem = jest.spyOn(AsyncStorage, 'getItem');

        await initialiseApp();

        expect(new Set(getItem.mock.calls.map(([key]) => key))).toEqual(
          new Set(['veloq-unit-preference'])
        );
      });

      it('starts i18n on the saved language when the read comes from the engine', async () => {
        keychain({ intervals_api_key: 'key', intervals_athlete_id: 'i12345' });
        stored.set('veloq-language-preference', 'fr');

        await initialiseApp();

        expect(useLanguageStore.getState().language).toBe('fr');
        expect(i18n.language).toBe('fr');
      });

      it('leaves the engine closed and reads storage when there are no credentials', async () => {
        keychain({});
        const getItem = jest.spyOn(AsyncStorage, 'getItem');

        await expect(initialiseApp()).resolves.toBeNull();

        expect(mockEngine.initWithPath).not.toHaveBeenCalled();
        expect(getItem).toHaveBeenCalled();
        expect(useAuthStore.getState().isAuthenticated).toBe(false);
        expect(useAuthStore.getState().isLoading).toBe(false);
      });

      it('registers the satellite composites with their members at launch, before any map is opened', async () => {
        keychain({ intervals_api_key: 'key', intervals_athlete_id: 'i12345' });

        await initialiseApp();

        const basemap = jest.requireMock('veloqrs').basemapStore();
        const composites = new Map<string, { source: string }[]>(
          basemap.setCompositeSource.mock.calls.map(
            ([source, members]: [string, { source: string }[]]) => [source, members]
          )
        );
        expect([...composites.keys()]).toEqual(
          expect.arrayContaining(['satellite-global', 'satellite-regions'])
        );
        expect(composites.get('satellite-regions')?.map((member) => member.source)).toEqual(
          satelliteProviders('satellite-regions').map((provider) => provider.source)
        );
        expect(basemap.setCompositeSource.mock.invocationCallOrder[0]).toBeGreaterThan(
          basemap.setPath.mock.invocationCallOrder[0]
        );
      });

      it('keeps the tile tree out of the device backup, on the directory the store was handed', async () => {
        keychain({ intervals_api_key: 'key', intervals_athlete_id: 'i12345' });
        const { excludeFromBackup } = jest.requireMock('@/shared/native/backupExclusion');

        await initialiseApp();

        const basemap = jest.requireMock('veloqrs').basemapStore();
        const [path] = basemap.setPath.mock.calls[0] as [string];
        expect(excludeFromBackup).toHaveBeenCalledWith(path);
        expect(basemap.setPath.mock.invocationCallOrder[0]).toBeLessThan(
          excludeFromBackup.mock.invocationCallOrder[0]
        );
      });

      it('keeps the database and its sidecars out of the device backup, after the engine opened', async () => {
        keychain({ intervals_api_key: 'key', intervals_athlete_id: 'i12345' });
        mockRouteDbPath = '/group/app/routes.db';
        const { excludeExistingFromBackup } = jest.requireMock('@/shared/native/backupExclusion');

        await initialiseApp();

        const marked = excludeExistingFromBackup.mock.calls.map(([path]: [string]) => path);
        expect(marked).toEqual(
          expect.arrayContaining([
            '/group/app/routes.db',
            '/group/app/routes.db-wal',
            '/group/app/routes.db-shm',
          ])
        );
        expect(mockEngine.initWithPath.mock.invocationCallOrder[0]).toBeLessThan(
          excludeExistingFromBackup.mock.invocationCallOrder[0]
        );
      });

      it('marks the database under Documents when there is no App Group', async () => {
        keychain({});
        mockRouteDbPath = '/data/documents/routes.db';
        const { excludeExistingFromBackup } = jest.requireMock('@/shared/native/backupExclusion');

        await initialiseApp();

        const marked = excludeExistingFromBackup.mock.calls.map(([path]: [string]) => path);
        expect(marked).toEqual(
          expect.arrayContaining([
            '/data/documents/routes.db',
            '/data/documents/routes.db-wal',
            '/data/documents/routes.db-shm',
          ])
        );
      });

      it('keeps a plain record zip an earlier release left in Documents out of the device backup, with the recovery key saved', async () => {
        keychain({ intervals_api_key: 'key', intervals_athlete_id: 'i12345' });
        mockFiles.add('file:///data/documents/veloq-decisions.zip');
        const { excludeExistingFromBackup } = jest.requireMock('@/shared/native/backupExclusion');

        await initialiseApp();

        const marked = excludeExistingFromBackup.mock.calls.map(([path]: [string]) => path);
        expect(marked).toContain('file:///data/documents/veloq-decisions.zip');
        expect(marked).not.toContain('file:///data/documents/veloq-decisions.sealed');
      });

      it('makes no directory in place of a plain record zip that is not there', async () => {
        keychain({ intervals_api_key: 'key', intervals_athlete_id: 'i12345' });
        const { excludeFromBackup, excludeExistingFromBackup } = jest.requireMock(
          '@/shared/native/backupExclusion'
        );
        excludeExistingFromBackup.mockImplementation((path: string) =>
          mockFiles.has(path) ? true : null
        );
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);

        try {
          await expect(initialiseApp()).resolves.toBeNull();

          const made = excludeFromBackup.mock.calls.map(([path]: [string]) => path);
          expect(made.filter((path: string) => path.includes('veloq-decisions'))).toEqual([]);
          expect(warn.mock.calls.some(([m]) => String(m).includes('veloq-decisions'))).toBe(false);
        } finally {
          warn.mockRestore();
          excludeExistingFromBackup.mockImplementation(() => true);
        }
      });

      it('warns and carries on when the database mark does not take', async () => {
        keychain({ intervals_api_key: 'key', intervals_athlete_id: 'i12345' });
        const { excludeExistingFromBackup } = jest.requireMock('@/shared/native/backupExclusion');
        excludeExistingFromBackup.mockReturnValue(false);
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);

        await expect(initialiseApp()).resolves.toBeNull();

        expect(warn.mock.calls.some(([m]) => String(m).includes('routes.db'))).toBe(true);
        warn.mockRestore();
        excludeExistingFromBackup.mockReturnValue(true);
      });

      it('keeps the terrain previews out of the backup too, on every launch', async () => {
        keychain({ intervals_api_key: 'key', intervals_athlete_id: 'i12345' });
        const { excludeFromBackup } = jest.requireMock('@/shared/native/backupExclusion');

        await initialiseApp();

        const marked = excludeFromBackup.mock.calls.map(([path]: [string]) => path);
        expect(marked).toContain('/data/documents/terrain_previews/');
      });

      it('keeps the local backup directory out of the backup, on every launch', async () => {
        keychain({ intervals_api_key: 'key', intervals_athlete_id: 'i12345' });
        const { excludeFromBackup } = jest.requireMock('@/shared/native/backupExclusion');

        await initialiseApp();

        const marked = excludeFromBackup.mock.calls.map(([path]: [string]) => path);
        expect(marked).toContain('file:///data/documents/backups/');
      });

      it('marks the local backup directory with no credentials, since a backup outlives a sign-out', async () => {
        keychain({});
        const { excludeFromBackup } = jest.requireMock('@/shared/native/backupExclusion');

        await initialiseApp();

        const marked = excludeFromBackup.mock.calls.map(([path]: [string]) => path);
        expect(marked).toContain('file:///data/documents/backups/');
      });

      it('keeps every athlete data folder out of the device backup, signed in or not', async () => {
        keychain({});
        mockRouteDbPath = '/group/app/routes.db';
        const { excludeFromBackup } = jest.requireMock('@/shared/native/backupExclusion');

        await initialiseApp();

        const marked = excludeFromBackup.mock.calls.map(([path]: [string]) => path);
        expect(marked).toEqual(
          expect.arrayContaining([
            'file:///data/documents/recordings/',
            'file:///data/documents/recording-drafts/',
            'file:///data/documents/garmin-swap/',
            'file:///data/documents/opened-activities/',
            'file:///data/documents/opened-previews/',
            'file:///data/documents/held-import/',
            '/group/app/exports/',
            '/group/app/imports/',
            '/group/app/shared-into/',
          ])
        );
      });

      it('does not mark a directory the store refused', async () => {
        keychain({ intervals_api_key: 'key', intervals_athlete_id: 'i12345' });
        const basemap = jest.requireMock('veloqrs').basemapStore();
        basemap.setPath.mockImplementationOnce(() => {
          throw new Error('store closed');
        });
        const { excludeFromBackup } = jest.requireMock('@/shared/native/backupExclusion');

        await initialiseApp();

        // The terrain previews are excluded on every launch and have nothing to do
        // with the tile store, so the assertion is about the tile tree's path.
        const marked = excludeFromBackup.mock.calls.map(([path]: [string]) => path);
        expect(marked).not.toContain('/data/documents/basemap-tiles');
      });

      it('resolves to the failed area and never to the engine message', async () => {
        keychain({ intervals_api_key: 'key', intervals_athlete_id: 'i12345' });
        (initialiseDebugStore as jest.Mock).mockRejectedValueOnce(
          new Error('debug store unreadable')
        );

        await expect(initialiseApp()).resolves.toEqual(['other']);
      });

      it('re-runs only the failed area on a retry, and clears it once it settles', async () => {
        keychain({ intervals_api_key: 'key', intervals_athlete_id: 'i12345' });
        migratedLibrary();
        (initialiseDebugStore as jest.Mock).mockRejectedValueOnce(
          new Error('debug store unreadable')
        );
        const failed = await initialiseApp();
        expect(failed).toEqual(['other']);
        // The paused import the launch resumes reloads every store; let that land
        // first, so what the retry runs is counted alone.
        await resumedImportSettled();
        const unitReads = () =>
          calls.filter((c) => c.name === 'getSetting' && c.key === 'veloq-unit-preference').length;
        const unitsBefore = unitReads();
        const debugBefore = jest.mocked(initialiseDebugStore).mock.calls.length;

        await expect(retryStartupAreas(['other'])).resolves.toBeNull();

        expect(initialiseDebugStore).toHaveBeenCalledTimes(debugBefore + 1);
        expect(unitReads()).toBe(unitsBefore);
      });

      it('still restores the stores when a step before them throws, and re-runs that step on a retry', async () => {
        keychain({ intervals_api_key: 'key', intervals_athlete_id: 'i12345' });
        migratedLibrary();
        mockEngine.deleteSetting.mockImplementationOnce(() => {
          throw new Error('settings table locked');
        });

        const failed = await initialiseApp();

        expect(failed).toEqual(['other']);
        expect(useLanguageStore.getState().isInitialised).toBe(true);
        expect(initialiseDebugStore).toHaveBeenCalled();
        await resumedImportSettled();
        const deletesBefore = mockEngine.deleteSetting.mock.calls.length;

        await expect(retryStartupAreas(['other'])).resolves.toBeNull();

        expect(mockEngine.deleteSetting.mock.calls.length).toBe(deletesBefore + 1);
      });

      it('names the area again when the retry fails too', async () => {
        keychain({ intervals_api_key: 'key', intervals_athlete_id: 'i12345' });
        (initialiseDebugStore as jest.Mock)
          .mockRejectedValueOnce(new Error('debug store unreadable'))
          .mockRejectedValueOnce(new Error('debug store unreadable'));
        await initialiseApp();

        await expect(retryStartupAreas(['other'])).resolves.toEqual(['other']);
      });

      it('resumes a paused record import once the engine is open', async () => {
        keychain({ intervals_api_key: 'key', intervals_athlete_id: 'i12345' });
        migratedLibrary();

        await initialiseApp();
        await new Promise((resolve) => setImmediate(resolve));

        const open = calls.findIndex((c) => c.name === 'initWithPath');
        const resume = calls.findIndex((c) => c.name === 'restoreRecordJson');
        expect(mockEngine.restoreRecordJson).toHaveBeenCalledTimes(1);
        expect(resume).toBeGreaterThan(open);
      });

      it('starts no import resume while signed out', async () => {
        keychain({});

        await initialiseApp();
        await new Promise((resolve) => setImmediate(resolve));

        expect(mockEngine.restoreRecordJson).not.toHaveBeenCalled();
      });

      it('launches when the paused import cannot resume yet', async () => {
        keychain({ intervals_api_key: 'key', intervals_athlete_id: 'i12345' });
        migratedLibrary();
        mockEngine.restoreRecordJson.mockRejectedValueOnce(new Error('database or disk is full'));

        await expect(initialiseApp()).resolves.toBeNull();
        await new Promise((resolve) => setImmediate(resolve));
        expect(mockEngine.restoreRecordJson).toHaveBeenCalledTimes(1);
      });
    });

    /**
     * An earlier bulk export's archive, kept past its share for a target that reads
     * it late. Launch sweeps it, a record export leaves it to the next bulk export.
     */

    // Fake only the clock, so the export's own timers and promises stay real.

    describe('backup temporary files', () => {
      afterEach(() => jest.restoreAllMocks());

      it('sweeps only abandoned backup copies at launch, even when signed out', async () => {
        keychain({});
        seedBackupFiles();

        await initialiseApp();
        await finishBackupWork();

        expect([...mockFiles].sort()).toEqual([...retainedFiles].sort());
      });

      it('sweeps the cache-root copies an earlier build made of shared files, not a share in progress', async () => {
        keychain({});
        for (const uri of [
          'file:///cache/ride.fit',
          'file:///cache/history.zip',
          'file:///cache/shared-into/A1/morning.fit',
        ]) {
          mockFiles.add(uri);
        }

        await initialiseApp();
        await finishBackupWork();

        expect(mockFiles.has('file:///cache/ride.fit')).toBe(false);
        expect(mockFiles.has('file:///cache/history.zip')).toBe(false);
        expect(mockFiles.has('file:///cache/shared-into/A1/morning.fit')).toBe(true);
      });

      it('removes the recovery key file an older build left in the exports folder at launch', async () => {
        keychain({});
        const keyFile = 'file:///cache/exports/veloq-recovery-key.txt';
        mockFiles.add(keyFile);
        useVariant('@/shared/native/shareFile', 1);
        try {
          await initialiseApp();
          await finishBackupWork();
        } finally {
          useVariant('@/shared/native/shareFile', 0);
        }

        expect(mockFiles.has(keyFile)).toBe(false);
      });

      it('keeps only the second export across different dates, until another sweep', async () => {
        jest.useFakeTimers({ doNotFake: CLOCK_ONLY, now: new Date('2026-09-01T09:30:05') });
        try {
          await exportRecordBackup('encrypted');
          expect(
            mockFiles.has('file:///cache/exports/veloq-export-2026-09-01-0930.sealed.zip')
          ).toBe(true);

          jest.setSystemTime(new Date('2026-09-02T18:04:00'));
          await exportRecordBackup('encrypted');
        } finally {
          jest.useRealTimers();
        }

        expect([...mockFiles]).toEqual([
          'file:///cache/exports/veloq-export-2026-09-02-1804.sealed.zip',
        ]);
        expect(shareExistingFile).toHaveBeenLastCalledWith([...mockFiles][0], 'zip', {
          anchor: undefined,
        });
      });

      it('launches without waiting for a sweep queued behind an open share sheet', async () => {
        keychain({});
        const sharing = deferred();
        const opened = deferred();
        jest.mocked(shareExistingFile).mockImplementationOnce(() => {
          opened.resolve();
          return sharing.promise;
        });
        const exporting = exportRecordBackup('encrypted');
        await opened.promise;
        const sharedUri = jest.mocked(shareExistingFile).mock.calls[0][0];
        try {
          await expect(initialiseApp()).resolves.toBeNull();
          expect(mockFiles.has(sharedUri)).toBe(true);
        } finally {
          sharing.resolve();
          await exporting;
          await finishBackupWork();
        }
        expect(mockFiles.has(sharedUri)).toBe(false);
      });

      it('sweeps after a rejected share releases the slot', async () => {
        keychain({});
        jest.mocked(shareExistingFile).mockRejectedValueOnce(new Error('share unavailable'));
        await expect(exportRecordBackup('encrypted')).rejects.toThrow('share unavailable');
        expect(mockFiles.size).toBe(1);

        await initialiseApp();
        await finishBackupWork();

        expect(mockFiles.size).toBe(0);
      });

      it.each(['launch', 'export'])(
        'continues the %s sweep after one deletion rejects',
        async (trigger) => {
          keychain({});
          seedBackupFiles();
          const failure = new Error('file busy');
          jest.mocked(FileSystem.deleteAsync).mockImplementationOnce(async () => {
            throw failure;
          });
          const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});

          if (trigger === 'launch') await expect(initialiseApp()).resolves.toBeNull();
          else await expect(exportRecordBackup('encrypted')).resolves.toBe('complete');
          await finishBackupWork();

          const swept = trigger === 'launch' ? [...staleBackups, sharedBulkArchive] : staleBackups;
          expect(swept.filter((uri) => mockFiles.has(uri))).toHaveLength(1);
          expect(retainedFiles.every((uri) => mockFiles.has(uri))).toBe(true);
          if (trigger === 'export') expect(mockFiles.has(sharedBulkArchive)).toBe(true);
          expect(warn.mock.calls.some((args) => args.includes(failure))).toBe(true);
        }
      );

      it('continues other directories when listing one directory rejects', async () => {
        keychain({});
        seedBackupFiles();
        jest
          .mocked(FileSystem.readDirectoryAsync)
          .mockRejectedValueOnce(new Error('directory unreadable'));

        await expect(initialiseApp()).resolves.toBeNull();
        await finishBackupWork();

        expect(mockFiles.has('file:///data/documents/veloq-record-abandoned.tmp')).toBe(false);
        expect(retainedFiles.every((uri) => mockFiles.has(uri))).toBe(true);
      });
    });
  });

  describe('supportStateRestoredBeforeStoresRead', () => {
    beforeAll(() => {
      useVariant('@/shared/native/engine', 1);
    });

    /**
     * Scenario: an install that finished the original settings migration but never
     * copied the preferences it omitted (the support state) updates, and its
     * support state lives only in AsyncStorage.
     *
     * Expected behaviour: the repair copy runs before the stores read, so the
     * support store restores the old state and the engine row matches it.
     */

    beforeEach(() => {
      stored.clear();
      mockEngineOpen = false;
    });

    it('restores an omitted preference from storage before its store reads it', async () => {
      keychain({ intervals_api_key: 'key', intervals_athlete_id: 'i12345' });
      stored.set('__settings_migrated', '1');
      mockEngineSupportStateRestoredBeforeStoresRead.setSetting.mockImplementation(
        (key: string, value: string) => {
          stored.set(key, value);
        }
      );
      await AsyncStorage.setItem(
        'veloq-support-store',
        JSON.stringify({ permanentlyDismissed: true, isLegacyPurchaser: true, dismissCount: 2 })
      );

      await initialiseApp();

      expect(useSupportStore.getState().permanentlyDismissed).toBe(true);
      expect(useSupportStore.getState().isLegacyPurchaser).toBe(true);
      expect(JSON.parse(stored.get('veloq-support-store') ?? '{}')).toMatchObject({
        permanentlyDismissed: true,
        isLegacyPurchaser: true,
      });
    });
  });
});

describe('launchDataBundle', () => {
  beforeAll(() => {
    useVariant('@/features/settings/stores/DebugStore', 1);
    useVariant('@/shared/native/engine', 2);
    useVariant('expo-file-system/legacy', 1);
    useVariant('@/shared/native/shareFile', 1);
    useVariant('veloqrs', 1);
    useVariant('@/shared/native/backupExclusion', 1);
    useVariant('../../../modules/veloqrs/src/generated/veloqrs', 1);
  });

  /**
   * Scenario: launch opens the library and then does its engine work. It took
   * separate calls for the name translations, the heatmap toggle, the activity
   * count and the stats, and each one is a lock take between init and first
   * paint that a sync page write can stall.
   *
   * Expected behaviour: one `launchData` call carries all of it, and the tiles
   * path the client holds for a re-open follows the athlete's toggle.
   */

  describe('EngineClient.launchData', () => {
    beforeEach(() => {
      jest.clearAllMocks();
      mockNativeEngine.launchData.mockReturnValue(STATS);
    });

    it('hands down a null tiles path when the athlete has the heatmap off', () => {
      const client = openClient();

      bindDelegates(client, launchDelegates).launchData({
        routeWord: 'Route',
        sectionWord: 'Section',
        heatmapEnabled: false,
      });

      expect(mockNativeEngine.launchData).toHaveBeenCalledWith('Route', 'Section', undefined, []);
      expect(client.heatmapTilesPath).toBeNull();
    });

    it('hands a failed call to the caller rather than answering no stats', () => {
      const client = openClient();
      const failure = new Error('closed');
      mockNativeEngine.launchData.mockImplementation(() => {
        throw failure;
      });

      expect(() =>
        bindDelegates(client, launchDelegates).launchData({
          routeWord: 'Route',
          sectionWord: 'Section',
          heatmapEnabled: true,
        })
      ).toThrow(failure);
    });
  });
});
