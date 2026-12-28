import { FfiRecordAccount, FfiSourceKind } from 'veloqrs';
import '@/composition/lifecycleRegistrations';
import { destinationLedgerOver } from '@/__tests__/__shared__/destinationLedger';
// Mock split: veloqrs runs as a set of stub variants switched per case here, where backup.test.ts mocks it once with the plain stub.
import React from 'react';
import { act, render, waitFor, renderHook } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  reinitialiseAllStores,
  FOREGROUND_BACKUP_TIMEOUT_MS,
  exportRecordBackup,
  hasPendingRecordExport,
  resumePendingRecordExport,
  restoreRecordBackup,
  convertLegacyBackupToRecord,
} from '@/features/settings/lib/backup/backup';
import {
  MapPreferencesProvider,
  useMapPreferences,
} from '@/features/settings/stores/MapPreferencesContext';
import { useTileCacheSettings } from '@/features/maps/lib/storage/tileCacheSettings';
import * as SecureStore from 'expo-secure-store';
import * as Notifications from 'expo-notifications';
import * as FileSystem from 'expo-file-system/legacy';
import { wipeLibrary, type WipeLine } from '@/shared/storage';
import { getWebdavConfig, setWebdavConfig } from '@/features/settings/lib/autobackup/webdavConfig';
import {
  getLastBackupFailure,
  getLastBackupTimestamp,
  isAutoBackupEnabled,
} from '@/features/settings/lib/autobackup/autoBackup';
import { localBackend } from '@/features/settings/lib/autobackup/backends/localBackend';
import { readPendingApiKey, savePendingApiKey } from '@/features/auth/lib/pendingSignIn';
import {
  resolvePendingUnregisterAthleteId,
  useNotificationPreferences,
} from '@/features/settings/stores/NotificationPreferencesStore';
import { unregisterPushToken } from '@/features/settings/lib/notifications/pushTokenRegistration';
import { shareFile } from '@/shared/native/shareFile';
import { inBackupSlot } from '@/features/settings/lib/backup/backupSlot';
import { checkBackupFile } from '@/features/settings/lib/backup/checkedRestore';
import { useAuthStore } from '@/shared/app/AuthStore';
import { writeWidgetSnapshot } from '@/features/home/lib/widgetBridge';
import {
  getCameraOverride,
  setCameraOverride,
} from '@/features/maps/lib/storage/terrainCameraOverrides';
import { useTrackFetchNotice } from '@/features/routes/lib/trackFetchNotice';
import { getCrashLog, recordCrash } from '@/shared/debug/crashLog';
import { getMapCameraState, saveMapCameraState } from '@/features/maps/lib/storage/mapCameraState';
import { useSensorStore } from '@/features/sensors/store';
import { useUploadPermissionStore } from '@/features/recording/stores/UploadPermissionStore';
import { resolveIsMetric, useUnitPreference } from '@/shared/app/UnitPreferenceStore';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides({
        settings: require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
          require('@/shared/native/engine').getEngine()
        ).settings,
        basemapStore: () => ({ clearTiles: () => mockClearTiles() }),
      }),
  ])
);

jest.mock('@/shared/native/engine', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/engine', [
    () => ({
      getEngine: () => null,
      getRouteDbPath: () => '/data/veloq.db',
      getNativeModule: () => null,
      isEngineReady: () => false,
    }),
    () => ({
      getEngine: () => mockEngine,
      getRouteDbPath: () => mockRouteDbPath(),
      getNativeModule: () => mockNativeModule,
      isEngineReady: () => true,
    }),
    () => jest.requireActual('@/shared/native/engine'),
  ])
);

jest.mock('@/shared/storage', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/storage', [
    () => ({
      getSetting: jest.fn().mockImplementation((key: string) => {
        const AsyncStorage = require('@react-native-async-storage/async-storage');
        return AsyncStorage.getItem(key);
      }),
      setSetting: jest.fn().mockImplementation(async (key: string, value: string) => {
        const AsyncStorage = require('@react-native-async-storage/async-storage');
        await AsyncStorage.setItem(key, value);
      }),
      setSettingThroughEngine: jest.fn().mockImplementation(async (key: string, value: string) => {
        const AsyncStorage = require('@react-native-async-storage/async-storage');
        await AsyncStorage.setItem(key, value);
        return true;
      }),
      removeSetting: jest.fn().mockImplementation(async (key: string) => {
        const AsyncStorage = require('@react-native-async-storage/async-storage');
        await AsyncStorage.removeItem(key);
      }),
      rememberStoredActivityCount: jest.fn().mockResolvedValue(undefined),
    }),
    () => ({
      getSetting: jest.fn().mockImplementation((key: string) => {
        const AsyncStorage = require('@react-native-async-storage/async-storage');
        return AsyncStorage.getItem(key);
      }),
      setSetting: jest.fn().mockImplementation(async (key: string, value: string) => {
        const AsyncStorage = require('@react-native-async-storage/async-storage');
        await AsyncStorage.setItem(key, value);
      }),
      setSettingThroughEngine: jest.fn().mockImplementation(async (key: string, value: string) => {
        const AsyncStorage = require('@react-native-async-storage/async-storage');
        await AsyncStorage.setItem(key, value);
        return true;
      }),
      removeSetting: jest.fn().mockResolvedValue(undefined),
      rememberStoredActivityCount: jest.fn().mockResolvedValue(undefined),
    }),
    () => jest.requireActual('@/shared/storage'),
  ])
);

jest.mock('@/shared/app/ThemeProvider', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/ThemeProvider', [
    () => ({
      initialiseTheme: jest.fn().mockResolvedValue(undefined),
    }),
    () => jest.requireActual('@/shared/app/ThemeProvider'),
  ])
);

jest.mock('@/shared/app/LanguageStore', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/LanguageStore', [
    () => ({
      initialiseLanguage: jest.fn().mockResolvedValue(undefined),
    }),
    () => jest.requireActual('@/shared/app/LanguageStore'),
  ])
);

jest.mock('@/shared/app/UnitPreferenceStore', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/UnitPreferenceStore', [
    () => ({
      initialiseUnitPreference: jest.fn().mockResolvedValue(undefined),
    }),
    () => jest.requireActual('@/shared/app/UnitPreferenceStore'),
  ])
);

jest.mock('@/features/fitness/stores', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/features/fitness/stores', [
    () => ({
      initialiseSportPreference: jest.fn().mockResolvedValue(undefined),
    }),
    () => jest.requireActual('@/features/fitness/stores'),
  ])
);

jest.mock('@/features/settings/stores/summaryCardPreferences', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/stores/summaryCardPreferences',
    [
      () => ({
        initialiseDashboardPreferences: jest.fn().mockResolvedValue(undefined),
      }),
      () => jest.requireActual('@/features/settings/stores/summaryCardPreferences'),
    ]
  )
);

jest.mock('@/features/insights/store', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/features/insights/store', [
    () => ({
      initialiseInsightsStore: jest.fn().mockResolvedValue(undefined),
    }),
    () => jest.requireActual('@/features/insights/store'),
  ])
);

jest.mock('@/features/recording/stores/RecordingPreferencesStore', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/recording/stores/RecordingPreferencesStore',
    [
      () => ({
        initialiseRecordingPreferences: jest.fn().mockResolvedValue(undefined),
      }),
      () => jest.requireActual('@/features/recording/stores/RecordingPreferencesStore'),
    ]
  )
);

jest.mock('@/features/routes/stores/RouteSettingsStore', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/routes/stores/RouteSettingsStore',
    [
      () => ({
        initialiseRouteSettings: jest.fn().mockResolvedValue(undefined),
      }),
      () => jest.requireActual('@/features/routes/stores/RouteSettingsStore'),
    ]
  )
);

jest.mock('@/features/settings/stores/DebugStore', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/stores/DebugStore',
    [
      () => ({
        initialiseDebugStore: jest.fn().mockResolvedValue(undefined),
      }),
      () => jest.requireActual('@/features/settings/stores/DebugStore'),
    ]
  )
);

jest.mock('@/features/settings/stores/NotificationPreferencesStore', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/stores/NotificationPreferencesStore',
    [
      () => ({
        initialiseNotificationPreferences: jest.fn().mockResolvedValue(undefined),
      }),
      () => jest.requireActual('@/features/settings/stores/NotificationPreferencesStore'),
    ]
  )
);

jest.mock('@/features/settings/stores/NotificationPromptStore', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/stores/NotificationPromptStore',
    [
      () => ({
        initialiseNotificationPrompt: jest.fn().mockResolvedValue(undefined),
        useNotificationPrompt: { getState: () => ({ reset: jest.fn() }) },
      }),
      () => jest.requireActual('@/features/settings/stores/NotificationPromptStore'),
    ]
  )
);

jest.mock('@/shared/app/SupportStore', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/SupportStore', [
    () => ({
      initialiseSupportStore: jest.fn().mockResolvedValue(undefined),
    }),
    () => jest.requireActual('@/shared/app/SupportStore'),
  ])
);

jest.mock('@/features/settings/stores/WhatsNewStore', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/stores/WhatsNewStore',
    [
      () => ({
        initialiseWhatsNewStore: jest.fn().mockResolvedValue(undefined),
      }),
      () => jest.requireActual('@/features/settings/stores/WhatsNewStore'),
    ]
  )
);

jest.mock('@/features/maps/lib/storage/mapCameraState', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/maps/lib/storage/mapCameraState',
    [
      () => ({
        reloadMapCameraState: jest.fn().mockResolvedValue(undefined),
      }),
      () => jest.requireActual('@/features/maps/lib/storage/mapCameraState'),
    ]
  )
);

jest.mock('@/features/maps/lib/storage/terrainCameraOverrides', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/maps/lib/storage/terrainCameraOverrides',
    [
      () => ({
        ...jest.requireActual('@/features/maps/lib/storage/terrainCameraOverrides'),
        reloadCameraOverrides: jest.fn().mockResolvedValue(undefined),
      }),
      () => ({
        reloadCameraOverrides: jest.fn().mockResolvedValue(undefined),
      }),
      () => jest.requireActual('@/features/maps/lib/storage/terrainCameraOverrides'),
    ]
  )
);

jest.mock('expo-file-system/legacy', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'expo-file-system/legacy',
    [
      () => jest.requireActual('expo-file-system/legacy'),
      () => {
        const under = (dir: string) => [...mockFiles.keys()].filter((uri) => uri.startsWith(dir));
        return {
          ...jest.requireActual('expo-file-system/legacy'),
          documentDirectory: 'file:///docs/',
          cacheDirectory: 'file:///cache/',
          getInfoAsync: jest.fn(async (uri: string) => {
            const isDirectory = uri.endsWith('/') && under(uri).length > 0;
            return { exists: mockFiles.has(uri) || isDirectory, isDirectory };
          }),
          makeDirectoryAsync: jest.fn(async () => undefined),
          copyAsync: jest.fn(async ({ from, to }: { from: string; to: string }) => {
            const content = mockFiles.get(from);
            if (content === undefined) throw new Error(`No such file: ${from}`);
            mockFiles.set(to, content);
          }),
          moveAsync: jest.fn(async ({ from, to }: { from: string; to: string }) => {
            const content = mockFiles.get(from);
            if (content === undefined) throw new Error('ENOENT');
            mockFiles.set(to, content);
            mockFiles.delete(from);
          }),
          writeAsStringAsync: jest.fn(async (uri: string, content: string) => {
            mockFiles.set(uri, content);
          }),
          readAsStringAsync: jest.fn(async (uri: string) => {
            const content = mockFiles.get(uri);
            if (content === undefined) throw new Error(`No such file: ${uri}`);
            return content;
          }),
          readDirectoryAsync: jest.fn(async (dir: string) => [
            ...new Set(under(dir).map((uri) => uri.slice(dir.length).split('/')[0])),
          ]),
          // A directory goes whole, named with its trailing slash or without.
          deleteAsync: jest.fn(async (uri: string) => {
            mockFiles.delete(uri);
            for (const child of under(uri.endsWith('/') ? uri : `${uri}/`)) mockFiles.delete(child);
          }),
        };
      },
    ],
    1
  )
);

jest.mock('expo-notifications', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'expo-notifications',
    [
      () => jest.requireActual('expo-notifications'),
      () => ({
        ...jest.requireActual('expo-notifications'),
        dismissAllNotificationsAsync: jest.fn(async () => mockTray.clear()),
        cancelAllScheduledNotificationsAsync: jest.fn(async () => mockScheduled.clear()),
      }),
    ],
    1
  )
);

jest.mock('expo-sharing', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'expo-sharing',
    [
      () => jest.requireActual('expo-sharing'),
      () => ({
        ...jest.requireActual('expo-sharing'),
        shareAsync: jest.fn(async () => undefined),
      }),
    ],
    1
  )
);

jest.mock('@/features/settings/lib/notifications/pushTokenRegistration', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/lib/notifications/pushTokenRegistration',
    [
      () => jest.requireActual('@/features/settings/lib/notifications/pushTokenRegistration'),
      () => ({
        unregisterPushToken: jest.fn(async () => true),
        registerPushToken: jest.fn(async () => true),
      }),
    ],
    1
  )
);

jest.mock('@/shared/storage/settingsStorage', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/storage/settingsStorage',
    [
      () => jest.requireActual('@/shared/storage/settingsStorage'),
      () => ({
        getSetting: jest.fn(async (key: string) => mockSettings.get(key) ?? null),
        setSetting: jest.fn(async (key: string, value: string) => {
          mockSettings.set(key, value);
        }),
        setSettingThroughEngine: jest.fn(async (key: string, value: string) => {
          mockSettings.set(key, value);
          return true;
        }),
        removeSetting: jest.fn(async (key: string) => {
          mockSettings.delete(key);
          mockAsyncStorage.delete(key);
        }),
      }),
    ],
    1
  )
);

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@react-native-async-storage/async-storage',
    [
      () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
      () => ({
        __esModule: true,
        default: {
          getItem: jest.fn(async (key: string) => mockAsyncStorage.get(key) ?? null),
          setItem: jest.fn(async (key: string, value: string) => {
            mockAsyncStorage.set(key, value);
          }),
          removeItem: jest.fn(async (key: string) => {
            mockAsyncStorage.delete(key);
          }),
        },
      }),
    ],
    1
  )
);

// The native session deletes its staging folder on wipe; the set stands in for that folder.
jest.mock('@/shared/native/usbWatch', () => ({
  ...jest.requireActual('@/shared/native/usbWatch'),
  wipeUsbWatch: () => mockUsbWatchStaged.clear(),
}));

jest.mock('@/features/home/lib/widgetBridge', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/home/lib/widgetBridge',
    [
      () => jest.requireActual('@/features/home/lib/widgetBridge'),
      () => {
        const widget = {
          snapshot: null as string | null,
          shortcuts: [] as unknown[],
          writeSnapshot: (json: string) => {
            widget.snapshot = json;
          },
          clearSnapshot: () => {
            widget.snapshot = null;
          },
          reloadWidgets: () => undefined,
          publishRecordShortcuts: (shortcuts: unknown[]) => {
            widget.shortcuts = shortcuts;
          },
        };
        const expo = (globalThis as unknown as { expo: { modules: Record<string, unknown> } }).expo;
        expo.modules = { ...expo.modules, VeloqWidget: widget };
        return { ...jest.requireActual('@/features/home/lib/widgetBridge'), mockWidget: widget };
      },
    ],
    1
  )
);

const PREFERENCES_KEY = 'veloq-map-preferences';

const OVERRIDES_KEY = 'veloq-map-activity-overrides';

type MapPreferencesValue = ReturnType<typeof useMapPreferences>;

function mountProvider(): { current: () => MapPreferencesValue } {
  let latest: MapPreferencesValue | undefined;
  function Probe() {
    latest = useMapPreferences();
    return null;
  }
  render(
    <MapPreferencesProvider>
      <Probe />
    </MapPreferencesProvider>
  );
  return { current: () => latest as MapPreferencesValue };
}

const TILE_CACHE_KEY = 'veloq-tile-cache';

const MB = 1_000_000;

function basemap() {
  return jest.requireMock('veloqrs').basemapStore();
}

const mockFiles = new Map<string, string>();

const mockKeychain = new Map<string, string>();

const mockEngineSettings = new Map<string, string>();

const mockAsyncStorage = new Map<string, string>();

const mockSettings = new Map<string, string>();

const mockTray = new Set<string>();

const mockScheduled = new Set<string>();

const mockPushJobs = new Set<string>();

const mockUsbWatchStaged = new Set<string>();

const mockClearTiles = jest.fn(async (): Promise<number> => {
  for (const uri of [...mockFiles.keys()]) {
    if (uri.startsWith('file:///docs/basemap-tiles/')) mockFiles.delete(uri);
  }
  return 1;
});

const mockRouteDbPath = jest.fn(() => '/docs/routes.db');

const mockNativeModule = {
  convertLegacyDatabaseToRecordBackup: jest.fn(async (_source: string, record: string) => {
    mockFiles.set(`file://${record}`, 'zip');
  }),
};

const mockWidget = (
  jest.requireMock('@/features/home/lib/widgetBridge') as {
    mockWidget: { snapshot: string | null; shortcuts: unknown[] };
  }
).mockWidget;

const mockEngine = {
  clear: jest.fn(async () => {}),
  getSetting: (key: string) => mockEngineSettings.get(key) ?? null,
  ...destinationLedgerOver(mockEngineSettings),
  setSetting: (key: string, value: string) => mockEngineSettings.set(key, value),
  deleteSetting: (key: string) => mockEngineSettings.delete(key),
  clearSyncCredentials: jest.fn(),
  runLibraryExport: jest.fn(async (path: string) => {
    mockFiles.set(`file://${path}`, 'zip');
  }),
  getActivityCount: () => 0,
  sealedKeyId: jest.fn(async () => undefined),
  importArchive: jest.fn(async () => ({
    form: 2,
    record: { unplaced: 0, missingActivityIds: [] as string[] },
  })),
  checkRecordZip: jest.fn(async () => ({
    account: FfiRecordAccount.Matched,
    accountKinds: [FfiSourceKind.Intervals],
    names: 0,
    settings: 0,
    decisions: 0,
  })),
};

let mockImageDiskCache: string[] = [];

const ATHLETE_A = 'i12345';

const BACKUP_FILES = [
  'file:///docs/backups/veloq-2026-09-30T08-00-00-000Z.zip',
  'file:///docs/backups/veloq-2026-09-30T08-00-00-000Z.zip.meta.json',
  'file:///docs/backups/veloq-2026-03-01T08-00-00-000Z.veloqdb',
  'file:///docs/backups/veloq-2026-03-01T08-00-00-000Z.veloqdb.meta.json',
  'file:///cache/veloq-backup-2026-09-30.zip',
  'file:///cache/veloq-autobackup-1759219200000.veloqdb',
  'file:///cache/restore-temp.veloqdb',
  'file:///cache/restore-selected-1759219200000.zip',
  'file:///cache/restore-record-1759219200000-1.zip',
  'file:///cache/restore-legacy-1759219200000-2.veloqdb',
  'file:///cache/restore-legacy-1759219200000-2.zip',
  'file:///cache/restores/restore-temp.zip',
  'file:///cache/restores/restore-selected-1759219200000.veloqdb',
  'file:///cache/restores/restore-record-1759219200000-1.zip',
  'file:///cache/restores/restore-legacy-1759219200000-2.veloqdb',
];

const CLEAR_SNAPSHOT_FILES = [
  'file:///docs/routes.db.clear-bak',
  'file:///docs/routes.db.clear-bak-wal',
  'file:///docs/routes.db.clear-bak-shm',
];

const QUARANTINE_FILES = [
  'file:///docs/routes.db.corrupt-1759219200',
  'file:///docs/routes.db.corrupt-1759219200-wal',
  'file:///docs/routes.db.corrupt-1759219200-shm',
];

const CACHE_FILES = [
  'file:///cache/exports/veloq-activities-2026-10-01.zip',
  'file:///cache/exports/veloq-activities-2026-10-01.geojson',
  'file:///cache/veloq-activities-2026-09-30.zip',
  'file:///cache/veloq-activities-2026-09-30.geojson',
  'file:///cache/Morning_Ride.gpx',
  'file:///cache/veloq-crash-log.txt',
  'file:///cache/notification_routes/a1.png',
  'file:///cache/DocumentPicker/0f6c2a1e-1b7d-4c55-9a43-2f0d8e1c9b10.veloqdb',
  'file:///cache/DocumentPicker/7a1d9b2c-55e0-4f3e-8d21-9c4b0e6a1f22.zip',
];

async function seedAthleteA() {
  await setWebdavConfig('https://dav.example.com/veloq', 'athlete-a', 'secret-a');
  await savePendingApiKey('queued-key-a');
  mockEngineSettings.set('__backup_backend', 'webdav');
  mockEngineSettings.set('__auto_backup_enabled', '1');
  mockEngineSettings.set('__last_auto_backup', String(Date.parse('2026-09-30T08:00:00Z')));
  mockEngineSettings.set(
    '__last_backup_failure',
    JSON.stringify({ kind: 'auth', status: 401, at: Date.parse('2026-09-29T08:00:00Z') })
  );
  useAuthStore.setState({
    athleteId: ATHLETE_A,
    accessToken: 'oauth-token-a',
    authMethod: 'oauth',
    isAuthenticated: true,
    isDemoMode: false,
  });
  useNotificationPreferences.setState({
    enabled: true,
    privacyAccepted: true,
    pendingUnregister: false,
    pendingUnregisterAthleteId: null,
  });
  for (const uri of [
    ...BACKUP_FILES,
    ...CACHE_FILES,
    ...CLEAR_SNAPSHOT_FILES,
    ...QUARANTINE_FILES,
  ]) {
    mockFiles.set(uri, '{}');
  }
  mockTray.add('activity-i999');
  mockTray.add('server-push-i999');
  mockScheduled.add('activity-i1000');
  await shareFile({ content: '<gpx/>', name: 'Evening_Ride.gpx', kind: 'gpx' });
  await shareFile({ content: 'crash', name: 'veloq-crash-log', kind: 'text' });
  await exportRecordBackup('encrypted');
  for (const uri of BACKUP_FILES.filter((u) => u.endsWith('.meta.json'))) {
    mockFiles.set(uri, JSON.stringify({ id: uri.split('/').pop(), timestamp: '2026-09-30' }));
  }
}

interface Seeds {
  /** File uris, under `file:///docs/` and `file:///cache/`. */
  files?: string[];
  /** SecureStore keys. */
  keychain?: string[];
  /** AsyncStorage keys written directly. */
  storage?: string[];
  /** Keys written through `setSetting`, to AsyncStorage and the settings table at once. */
  settings?: string[];
  /** Settings-table keys JavaScript writes on the engine directly. */
  engineSettings?: string[];
  /** The widget's snapshot file and the launcher shortcuts. */
  widget?: true;
  /** The tray and the schedule. */
  tray?: true;
  /** Activity pushes queued in WorkManager. */
  pushJobs?: true;
  /** The image loader's disk cache, cleared through the native module. */
  imageCache?: true;
  /** The cable watch's staged files, deleted through the native module's wipe. */
  usbWatch?: true;
  /** Taken through the Rust tile store's `clearTiles`, which has to be called. */
  basemap?: true;
  /**
   * The database sits in the App Group, so the App Group folders beside it are
   * the ones the seed is in. Without it the database is in Documents.
   */
  appGroup?: true;
  /**
   * Taken by the engine's own clear, which this suite mocks, so the seed is
   * the call and the Rust test named here holds what it deletes.
   */
  engine?: string;
}

interface DeviceWrite {
  /** Where it is written. */
  where: string;
  /**
   * The lines of the Delete library confirm it falls under, or none
   * for a copy, cache, log or id the athlete would not know by name.
   */
  confirm: WipeLine[];
  /**
   * How the iOS device backup treats it: `excluded` (the folder or file carries the exclusion
   * mark), `system cache` (iOS never backs up the cache), `sealed` (encrypted before it is
   * written) or `carried` with the reason it is in the backup.
   */
  deviceBackup: 'excluded' | 'system cache' | 'sealed' | { carried: string };
  /**
   * When a leftover goes: swept after an age at launch, replaced in place or swept by name by its
   * owner, swept by the engine, or lives with the library and goes with the wipe.
   */
  leftover: { sweepAfterDays: number } | 'replaced' | 'engine' | 'library';
  /** Every file `scripts/lint-device-writes.mjs` counts a write to it in. */
  writers: string[];
  /** What it holds. */
  holds: string;
  /** How the wipe takes it. */
  wiped?: Seeds;
  /** Why the wipe leaves it on purpose. */
  kept?: string;
  /**
   * Something of the athlete's the wipe does not take yet, and why. Each is
   * filed as work of its own, and moves to `wiped` when that lands.
   */
  owed?: string;
}

const RUST = 'modules/veloqrs/rust/veloqrs/src';

const DEVICE_WRITES: DeviceWrite[] = [
  // The library and what sits beside it.
  {
    confirm: [
      'activities',
      'importedActivities',
      'wellness',
      'detectedSections',
      'names',
      'sectionEdits',
      'strengthSessions',
      'linkedDevices',
    ],
    where: 'routes.db and its -wal and -shm, in the App Group on iOS and filesDir on Android',
    deviceBackup: 'excluded',
    leftover: 'library',
    writers: [
      'src/shared/native/engine.ts',
      'modules/veloq-app-group/ios/VeloqAppGroupModule.swift',
      'modules/veloq-widget/ios/WidgetSnapshotFile.swift',
      'modules/veloqrs/android/src/main/java/com/veloq/ActivityPushWorker.kt',
      'modules/veloqrs/android/src/main/java/com/veloq/VeloqrsPrewarmPackage.kt',
      'modules/veloq-watch/android/src/main/java/com/veloq/watch/VeloqWatchSectionsPackage.kt',
      'modules/veloq-watch/android/src/main/java/com/veloq/watch/BackgroundWatchSync.kt',
      `${RUST}/persistence/library/check.rs`,
      `${RUST}/persistence/mod.rs`,
      `${RUST}/persistence/regroup.rs`,
      `${RUST}/persistence/sections/detection/background.rs`,
      `${RUST}/persistence/sections/retired_map.rs`,
      `${RUST}/persistence/tiles/markers.rs`,
      `${RUST}/persistence/tiles/mod.rs`,
      `${RUST}/persistence/tiles/pass.rs`,
      'modules/veloqrs/src/EngineClient.ts',
    ],
    holds: 'the whole library: activities, tracks, sections, routes, wellness, the athlete profile',
    wiped: { engine: 'clear_forgets_the_record_restore_state and the persistence clear_ tests' },
  },
  {
    confirm: [],
    where:
      "settings-table keys Rust's clear deletes: owner, detector, cutover, record restore, curve stamps",
    deviceBackup: {
      carried: 'a setting or credential the platform store keeps, holding no activity files',
    },
    leftover: 'replaced',
    writers: ['src/shared/storage/libraryMirror.ts', 'modules/veloqrs/src/delegates/settings.ts'],
    holds: 'the demo marker, the detector configuration, activity ids owed to a restore',
    wiped: {
      engine: 'clear_forgets_the_record_restore_state and clear_forgets_that_the_library_was_demo',
    },
  },
  {
    confirm: [],
    where: 'imports/ beside the database, the spool of a collection a linked browser is sending',
    deviceBackup: 'excluded',
    leftover: 'engine',
    writers: [`${RUST}/remote/import.rs`, `${RUST}/remote/spool_seal.rs`],
    holds:
      'the bytes of one archive of rides so far received, named by its sha256, until it is committed, cancelled, refused, a day old, or the library is wiped',
    wiped: { engine: 'clear_deletes_every_spool_of_a_collection_on_its_way_in' },
  },
  {
    confirm: [],
    where: 'exports/ beside the database, the archive a linked browser asked for',
    deviceBackup: 'excluded',
    leftover: 'engine',
    writers: [`${RUST}/remote/export.rs`, `${RUST}/remote/spool_seal.rs`],
    holds:
      'one plain library export per linked browser, being built or ready to read, until it is read and done, the browser is removed, a day old, or the library is wiped',
    wiped: { engine: 'clear_deletes_every_spool_of_a_library_export' },
  },
  {
    confirm: [],
    where:
      'shared-into/ in the App Group, the copy the iOS share extension makes of each shared file',
    deviceBackup: 'excluded',
    leftover: 'library',
    writers: ['share/ios/ShareIntoViewController.swift'],
    holds: 'one shared activity file per folder, until the app takes it',
    wiped: { files: ['file:///group/shared-into/A1/morning.fit'], appGroup: true },
  },
  {
    confirm: [],
    where: 'Documents/Inbox/, the copy iOS makes of a file opened into the app',
    deviceBackup: 'excluded',
    leftover: 'library',
    writers: [],
    holds: 'one opened file, until the app reads it or the launch sweep finds no link naming it',
    wiped: { files: ['file:///docs/Inbox/backup.zip'] },
  },
  {
    confirm: [],
    where: 'routes.db.init.lock beside the database',
    deviceBackup: 'excluded',
    leftover: 'library',
    writers: [`${RUST}/persistence/persistent_engine_ffi.rs`, `${RUST}/persistence/file_lock.rs`],
    holds: 'nothing: an empty file the init takes a lock on',
    kept: 'it holds no data, and the next open takes it again',
  },
  {
    confirm: [],
    where: 'routes.db.session beside the database, on Android',
    deviceBackup: 'excluded',
    leftover: 'library',
    writers: [`${RUST}/persistence/session_mark.rs`],
    holds: 'nothing: an empty file saying the last session opened this library',
    wiped: {
      engine: 'the clear-all wipe, which takes the mark (session_mark::library_wiped)',
    },
  },
  {
    confirm: [],
    where: 'veloq-test-template-*.db in the cargo build profile directory, a migrated database',
    deviceBackup: 'system cache',
    leftover: 'replaced',
    writers: [`${RUST}/persistence/schema/template.rs`],
    holds: 'nothing of an athlete: an empty migrated schema a test run copies into its engines',
    kept: 'it is written by the engine test binaries under target/, never by the app on a device',
  },
  {
    confirm: [],
    where: 'the periodic widget redraw, a WorkManager schedule on Android',
    deviceBackup: {
      carried: 'a preference, schedule or cache the platform keeps, holding no activity files',
    },
    leftover: 'replaced',
    writers: ['modules/veloqrs/android/src/main/java/com/veloq/WidgetAgeRefreshWorker.kt'],
    holds: 'nothing: a schedule that redraws the widgets from the snapshot file every 15 minutes',
    kept: 'it holds no athlete data, and it cancels itself when the last widget is removed',
  },
  {
    confirm: [],
    where: 'the periodic widget data refresh, a WorkManager schedule on Android',
    deviceBackup: {
      carried: 'a preference, schedule or cache the platform keeps, holding no activity files',
    },
    leftover: 'replaced',
    writers: ['modules/veloqrs/android/src/main/java/com/veloq/WidgetDataRefreshWorker.kt'],
    holds: 'nothing: a six-hour schedule that runs the native widget refresh',
    kept: 'it holds no athlete data, and it cancels itself once signed out or no widget is placed',
  },
  {
    confirm: [],
    where: 'veloq_panic.log beside the database',
    deviceBackup: 'excluded',
    leftover: 'library',
    writers: [
      `${RUST}/persistence/persistent_engine_ffi.rs`,
      'src/features/settings/lib/backup/databaseSidecars.ts',
    ],
    holds: "every engine panic's message, which can name an activity or a section",
    wiped: { files: ['file:///docs/veloq_panic.log'] },
  },
  {
    confirm: [],
    where: 'routes.db.corrupt-<seconds> and its pair, beside the database and in Documents',
    deviceBackup: 'excluded',
    leftover: 'library',
    writers: [
      `${RUST}/persistence/persistent_engine_ffi.rs`,
      `${RUST}/persistence/sections/history.rs`,
    ],
    holds: 'a whole copy of a library that would not open',
    wiped: {
      files: [
        'file:///docs/routes.db.corrupt-1759219200',
        'file:///docs/routes.db.corrupt-1759219200-wal',
      ],
    },
  },
  {
    confirm: [],
    where: 'routes.db.pre-upgrade-<version> and its pair, the library as it was before a migration',
    deviceBackup: 'excluded',
    leftover: 'library',
    writers: [`${RUST}/persistence/pre_upgrade_copy.rs`],
    holds: 'a whole copy of the library',
    wiped: {
      files: [
        'file:///docs/routes.db.pre-upgrade-12',
        'file:///docs/routes.db.pre-upgrade-12-wal',
        'file:///docs/routes.db.pre-upgrade-12.partial',
      ],
    },
  },
  {
    confirm: [],
    where: 'routes.db.displaced-<stamp> and its pair, a library the App Group move found there',
    deviceBackup: 'excluded',
    leftover: 'library',
    writers: ['src/shared/native/engine.ts'],
    holds: 'a whole copy of a library',
    wiped: {
      files: [
        'file:///docs/routes.db.displaced-20261001T080000000Z',
        'file:///docs/routes.db.displaced-20261001T080000000Z-wal',
      ],
    },
  },
  {
    confirm: [],
    where: 'routes.db.clear-bak and its pair, the derived-data clear rollback',
    deviceBackup: 'excluded',
    leftover: 'library',
    writers: [
      'src/features/settings/lib/clearSnapshot.ts',
      'modules/veloqrs/src/EngineClient.ts',
      `${RUST}/persistence/export.rs`,
    ],
    holds: 'a whole copy of the library',
    wiped: { files: ['file:///docs/routes.db.clear-bak', 'file:///docs/routes.db.clear-bak-wal'] },
  },

  // Backups and the record zip.
  {
    confirm: ['localBackups'],
    where:
      'Documents/veloq-decisions.zip, or veloq-decisions.sealed once sealed, the record the device backup carries',
    deviceBackup: 'sealed',
    leftover: 'replaced',
    writers: [
      'src/shared/storage/platformRecord.ts',
      'src/features/settings/lib/autobackup/autoBackup.ts',
      'modules/veloqrs/src/EngineClient.ts',
      `${RUST}/persistence/record_backup.rs`,
      `${RUST}/persistence/record_backup/file.rs`,
    ],
    holds: 'the athlete id and every decision; a stale worker cannot publish after the wipe',
    wiped: { files: ['file:///docs/veloq-decisions.zip', 'file:///docs/veloq-decisions.sealed'] },
  },
  {
    confirm: [],
    where:
      'veloq-record-* beside a record destination: the zip before its rename, a conversion copy',
    deviceBackup: 'system cache',
    leftover: 'replaced',
    writers: [
      `${RUST}/persistence/record_backup.rs`,
      `${RUST}/persistence/record_backup/file.rs`,
      `${RUST}/persistence/library/export.rs`,
      'src/shared/storage/platformRecord.ts',
    ],
    holds:
      'a record named for the athlete, a whole older library mid-conversion, or the scratch an encrypted export seals its record in, after a kill',
    wiped: {
      files: [
        'file:///docs/veloq-record-a1B2c3',
        'file:///docs/veloq-record-d4E5f6/import.db',
        'file:///docs/veloq-record-d4E5f6/import.db-wal',
        'file:///cache/restores/veloq-record-g7H8i9/import.db',
        'file:///cache/exports/veloq-record-j0K1l2',
      ],
    },
  },
  {
    confirm: ['localBackups'],
    where: 'Documents/backups/, the local backups and old database copies',
    deviceBackup: {
      carried: 'a backup the athlete chose to keep, sealed or in a folder they hold',
    },
    leftover: 'library',
    writers: [
      'src/features/settings/lib/autobackup/backends/localBackend.ts',
      'src/features/settings/components/backup/useBackupSectionState.ts',
    ],
    holds: 'record zips and whole-library .veloqdb copies',
    wiped: {
      files: [
        'file:///docs/backups/veloq-2026-09-30T08-00-00-000Z.zip',
        'file:///docs/backups/veloq-2026-03-01T08-00-00-000Z.veloqdb',
      ],
    },
  },
  {
    confirm: [],
    where: 'cache/restores/, every restore copy, a file opened into the app and a WebDAV download',
    deviceBackup: 'system cache',
    leftover: { sweepAfterDays: 2 },
    writers: [
      'src/features/settings/lib/backup/backup.ts',
      'src/features/settings/lib/backup/openedBackup.ts',
      'src/features/settings/lib/autobackup/backends/webdavBackend.ts',
      'src/features/settings/lib/autobackup/backends/googleDriveBackend.ts',
    ],
    holds: 'a backup being restored',
    wiped: { files: ['file:///cache/restores/restore-temp.zip'] },
  },
  {
    confirm: [],
    where: 'cache/read-backs/, the copy a backup run fetches back from a carrier to compare',
    deviceBackup: 'system cache',
    leftover: { sweepAfterDays: 2 },
    writers: [
      'src/shared/storage/cacheFiles.ts',
      'src/features/settings/lib/autobackup/backends/folderBackend.ts',
    ],
    holds:
      'a record zip, or the sidecar beside one in a backup folder, which a kill part way through leaves behind',
    wiped: { files: ['file:///cache/read-backs/webdav-veloq-2026-09-30T08-00-00-000Z.zip'] },
  },
  {
    confirm: [],
    where:
      'Documents/veloq-held-import.veloq, .zip or .sealed, a backup picked or downloaded while signed out, and .from.json naming where it came from',
    deviceBackup: 'sealed',
    leftover: 'library',
    writers: ['src/features/settings/lib/heldImport.ts'],
    holds: "a backup's record or an older backup's names and settings, waiting for a sign-in",
    wiped: {
      files: [
        'file:///docs/held-import/veloq-held-import.veloq',
        'file:///docs/held-import/veloq-held-import.zip',
        'file:///docs/held-import/veloq-held-import.from.json',
      ],
    },
  },
  {
    confirm: [],
    where: 'cache/exports/, every file the share sheet is handed',
    deviceBackup: 'system cache',
    leftover: 'replaced',
    writers: [
      'src/shared/storage/cacheFiles.ts',
      'src/shared/native/shareFile.ts',
      // The phone export the share sheet is handed is written here through runLibraryExport.
      'src/features/settings/lib/backup/backup.ts',
      'modules/veloqrs/src/EngineClient.ts',
      `${RUST}/persistence/library/export.rs`,
      `${RUST}/persistence/seal/pack_run.rs`,
      'src/features/settings/lib/autobackup/autoBackup.ts',
    ],
    holds:
      'backups, activity exports, library exports, GPX and FIT courses, the crash log, a shared copy of a recording',
    wiped: {
      files: [
        'file:///cache/exports/veloq-activities-2026-10-01.zip',
        'file:///cache/exports/shared-storage-record.zip',
      ],
    },
  },
  {
    confirm: [],
    where: 'cache/notification_routes/, the pictures older builds attached to notifications',
    deviceBackup: 'system cache',
    leftover: { sweepAfterDays: 7 },
    writers: [],
    holds: "a ride's route line",
    wiped: { files: ['file:///cache/notification_routes/a1.png'] },
  },
  {
    confirm: [],
    where: 'cache/collection-imports/, files or a folder gathered for one collection import',
    deviceBackup: 'system cache',
    leftover: { sweepAfterDays: 2 },
    writers: [
      'src/features/settings/hooks/useImportCollection.ts',
      'modules/veloq-widget/ios/VeloqImportStage.swift',
    ],
    holds: "activity files the athlete chose, deleted when the import's job settles",
    wiped: { files: ['file:///cache/collection-imports/k3x9a1/ride.fit'] },
  },
  {
    confirm: [],
    where:
      'Documents/opened-activities/, an activity file or zip opened or shared into the app, until the engine can scan it',
    deviceBackup: 'excluded',
    leftover: 'library',
    writers: ['src/features/settings/lib/backup/openedBackup.ts'],
    holds:
      'an activity file the athlete opened, alone in its own folder, deleted once it is scanned',
    wiped: { files: ['file:///docs/opened-activities/opened-k3x9a1-0/ride.fit'] },
  },
  {
    confirm: [],
    where:
      'Documents/opened-previews/, an opened or shared activity file after its scan, until its run is confirmed or cancelled',
    deviceBackup: 'excluded',
    leftover: 'library',
    writers: ['src/features/settings/lib/backup/openedBackup.ts'],
    holds: 'an activity file the athlete opened, which the run reads again to store it',
    wiped: { files: ['file:///docs/opened-previews/opened-k3x9a1-0/ride.fit'] },
  },
  {
    confirm: [],
    where: 'Documents/gallery/, the screenshots and a manifest a design capture run writes',
    deviceBackup: 'excluded',
    leftover: 'library',
    writers: ['src/shared/gallery/CaptureRun.tsx'],
    holds: "rendered component cells drawn from fixture data, never the athlete's library",
    kept: "a developer tool's output from fixtures, no athlete data, reachable only from the dev gallery",
  },
  {
    confirm: [],
    where: "cache/DocumentPicker/, the picker's copy of a file chosen for import",
    deviceBackup: 'system cache',
    leftover: 'replaced',
    writers: [],
    holds: 'a backup the athlete picked',
    wiped: { files: ['file:///cache/DocumentPicker/0f6c2a1e.zip'] },
  },
  {
    confirm: [],
    where: 'exports and restore copies older builds wrote at the cache root',
    deviceBackup: 'system cache',
    leftover: 'replaced',
    writers: [],
    holds: 'activity exports, GPX, backups, restore copies',
    wiped: {
      files: [
        'file:///cache/veloq-activities-2026-09-30.zip',
        'file:///cache/Morning_Ride.gpx',
        'file:///cache/veloq-backup-2026-09-30.zip',
        'file:///cache/veloq-autobackup-1759219200000.veloqdb',
        'file:///cache/restore-temp.veloqdb',
      ],
    },
  },
  {
    confirm: ['activities', 'names'],
    where: 'Documents/bounds_cache/, from builds before the engine',
    deviceBackup: 'excluded',
    leftover: 'library',
    writers: ['src/shared/storage/libraryWipe.ts'],
    holds: 'bounds and route names',
    wiped: {
      files: [
        'file:///docs/bounds_cache/bounds.json',
        'file:///docs/bounds_cache/route_names.json',
      ],
    },
  },

  // Maps.
  {
    confirm: [],
    where:
      'Documents/terrain_previews/ and the terrain-preview-order and terrain-preview-poses keys',
    deviceBackup: 'excluded',
    leftover: 'library',
    writers: [
      'src/features/maps/lib/storage/terrainPreviewCache.ts',
      'src/shared/storage/terrainPreviewRoot.ts',
    ],
    holds: "pictures of the athlete's activities, keyed by activity id",
    wiped: {
      files: ['file:///docs/terrain_previews/i1.jpg'],
      storage: ['terrain-preview-order', 'terrain-preview-poses'],
    },
  },
  {
    confirm: [],
    where: 'veloq-pending-terrain-snapshots in AsyncStorage, written by an earlier install',
    deviceBackup: {
      carried: 'a setting or credential the platform store keeps, holding no activity files',
    },
    leftover: 'replaced',
    writers: [],
    holds: 'activity ids waiting for a preview',
    wiped: { storage: ['veloq-pending-terrain-snapshots'] },
  },
  {
    confirm: [],
    where: 'terrain-preview-cache-version in AsyncStorage',
    deviceBackup: {
      carried: 'a setting or credential the platform store keeps, holding no activity files',
    },
    leftover: 'replaced',
    writers: ['src/features/maps/lib/storage/terrainPreviewCache.ts'],
    holds: 'the preview format version',
    kept: 'a format stamp, no athlete data',
  },
  {
    confirm: [],
    where:
      'cache/heatmap-tiles/: tiles, version.txt, .dirty, corrupt-activities.json, and the .retired- folders a format change moves old zooms into',
    deviceBackup: 'system cache',
    leftover: 'replaced',
    writers: [
      'src/features/maps/lib/heatmapTiles.ts',
      'modules/veloqrs/src/delegates/heatmap.ts',
      `${RUST}/heatmap/raster.rs`,
      `${RUST}/atomic_file.rs`,
      `${RUST}/persistence/tiles/markers.rs`,
      `${RUST}/persistence/tiles/mod.rs`,
      `${RUST}/persistence/tiles/pass.rs`,
    ],
    holds: "a heatmap of the athlete's rides",
    wiped: { engine: 'the clear-all wipe of the tile sets, wipe_tile_sets' },
  },
  {
    confirm: [],
    where:
      'Documents/basemap-tiles/, the map tile store, its pinned ground and tile-templates.json beside them',
    deviceBackup: 'excluded',
    leftover: 'library',
    writers: ['src/composition/launch.ts', `${RUST}/basemap/store.rs`, `${RUST}/atomic_file.rs`],
    holds: "map tiles browsed, and low zooms pinned around the athlete's activity bounds",
    wiped: {
      files: [
        'file:///docs/basemap-tiles/openfreemap/3/4/2.pbf',
        'file:///docs/basemap-tiles/openfreemap/index.json',
      ],
      basemap: true,
    },
  },

  // Recording.
  {
    confirm: ['recordings'],
    where:
      'Documents/recordings/, the legacy pending_uploads/, and the AsyncStorage <legacy key>-unadoptable archives of legacy entries no retry can adopt',
    deviceBackup: 'excluded',
    leftover: 'library',
    writers: [
      'src/features/recording/lib/storage/recordingLibrary.ts',
      'src/features/recording/lib/storage/recordingFiles.ts',
      `${RUST}/net/upload_recording/files.rs`,
      `${RUST}/net/upload_recording/owed.rs`,
      `${RUST}/strength/recording.rs`,
      `${RUST}/persistence/strength/sessions.rs`,
    ],
    holds:
      'rides recorded on this device, and the FIT of a Garmin original staged for the length of its upload, named by its src-garmin key',
    kept: "recordings stay through a wipe by decision, and the next sign-in holds every ride that is not that athlete's; a Garmin original is kept in the same directory by the same decision",
  },
  {
    confirm: ['recordings'],
    where: 'Documents/garmin-swap/',
    deviceBackup: 'excluded',
    leftover: 'library',
    writers: [`${RUST}/net/garmin_swap.rs`, `${RUST}/atomic_file.rs`],
    holds:
      "the file intervals.icu held for an activity before the athlete swapped Garmin's file in, named by the activity's id, which Undo posts back, and the file a swap or an undo is sending until the request ends",
    wiped: { engine: 'forgetting_every_earlier_file_removes_the_folder_with_its_contents' },
  },
  {
    confirm: ['recordings'],
    where:
      'Documents/recording-drafts/recording_backup.json and recording_backup_<library>.json (the folder is kept out of the device backup), the .interrupted copies of earlier rides set aside beside them, their .tmp siblings, and the AsyncStorage ownerless_recording_backup_settled, athlete_recording_backups_settled markers and ownerless_recording_backup_pending_library key; a recording_backup_<athlete>.json an earlier release wrote loose in Documents or in the folder is moved to its library the same way',
    deviceBackup: 'excluded',
    leftover: 'library',
    writers: [
      'src/features/recording/lib/storage/recordingBackup.ts',
      'src/shared/storage/athleteDataFolders.ts',
      'src/shared/native/replaceFile.ts',
    ],
    holds:
      'the ride in progress, an unowned backup from an older build and a backup an earlier release keyed by athlete, both moved to their library, and which library a failed adoption retries for',
    kept: 'a ride in progress, cleared with its temporary file when saved or discarded; stale temporary files are removed on load; the markers and the pending library stay so a later library is never handed a ride it did not record; the adoption copies a ride an earlier release keyed by athlete to the library key and deletes its source only once the copy reads back, and the wipe keeps both, since it settles the adoptions before it empties the library',
  },
  {
    confirm: [],
    where: 'recording-notification-actions.txt in filesDir',
    deviceBackup: {
      carried: 'a preference, schedule or cache the platform keeps, holding no activity files',
    },
    leftover: 'replaced',
    writers: [
      'modules/veloq-recording-notification/android/src/main/java/com/veloq/recording/RecordingActionReceiver.kt',
    ],
    holds: 'notification button presses queued while JavaScript was not running',
    kept: 'session times and action names, no athlete data, drained at the next launch',
  },
  {
    confirm: [],
    where:
      'watch-staging/ in filesDir on Android: the files copied from a watch on a cable, and their part files',
    // Android only, and the app turns Android's own backup off.
    deviceBackup: 'excluded',
    leftover: 'replaced',
    writers: [
      'modules/veloq-usb-watch/android/src/main/java/com/veloq/usbwatch/WatchHub.kt',
      'modules/veloq-usb-watch/android/src/main/java/com/veloq/usbwatch/WatchReader.kt',
    ],
    holds:
      "the athlete's activity files copied from a watch on a cable, until each is taken into the library",
    wiped: { usbWatch: true },
  },
  {
    confirm: [],
    where:
      'the veloq_usb_watch preferences on Android: the watch import switch, whether a read may still be talking to the watch, and the fault count',
    deviceBackup: {
      carried: 'a setting or credential the platform store keeps, holding no activity files',
    },
    leftover: 'replaced',
    writers: ['modules/veloq-usb-watch/android/src/main/java/com/veloq/usbwatch/WatchHub.kt'],
    holds: 'a switch, a flag and a count, no athlete data',
    kept: 'the switch is a preference of the device, and the wipe resets the flag and the count',
  },
  {
    confirm: [],
    where:
      'the watch read progress notification on Android and the veloq_usb_watch channel it posts on',
    deviceBackup: {
      carried: 'a preference, schedule or cache the platform keeps, holding no activity files',
    },
    leftover: 'replaced',
    writers: [
      'modules/veloq-usb-watch/android/src/main/java/com/veloq/usbwatch/WatchReadService.kt',
    ],
    holds: 'how many files of a read are done, with no name or date',
    kept: 'it shows only while a read runs and ends with it, the wipe stops the read first, and a channel holds no athlete data',
  },
  {
    confirm: [],
    where: 'an unnamed temporary file the import spills a large archive member into',
    deviceBackup: 'system cache',
    leftover: 'replaced',
    writers: ['modules/veloqrs/rust/veloq-import/src/walk.rs'],
    holds: 'the bytes of one archive member while the import reads it',
    kept: 'nothing outlives the read: the file has no name on disk and the system removes it when the import closes it',
  },
  {
    confirm: [],
    where: 'the archive of new rides a computer packs to send to the phone',
    deviceBackup: 'system cache',
    leftover: 'replaced',
    writers: ['modules/veloqrs/rust/veloq-import/src/scan.rs'],
    holds: "the ride files the phone does not hold yet, from the athlete's own collection",
    kept: 'written on the computer by the Python client to a path it names; the phone never calls it',
  },
  {
    confirm: [],
    where:
      'the veloq-recording-interrupted preferences and the notice posted from them when a process dies mid-ride',
    deviceBackup: {
      carried: 'a setting or credential the platform store keeps, holding no activity files',
    },
    leftover: 'replaced',
    writers: [
      'modules/veloq-recording-notification/android/src/main/java/com/veloq/recording/InterruptedRideNotifier.kt',
    ],
    holds: "the ride's start time and the translated words of the notice",
    kept: 'it belongs to a ride in progress, whose backup the wipe keeps, and ends when the ride ends or the notice is posted',
  },
  {
    confirm: [],
    where:
      'the recording and workout notifications, the Android channels they post on, and the iOS Live Activity',
    deviceBackup: {
      carried: 'a preference, schedule or cache the platform keeps, holding no activity files',
    },
    leftover: 'replaced',
    writers: [
      'modules/veloq-recording-notification/android/src/main/java/com/veloq/recording/VeloqRecordingNotificationModule.kt',
      'modules/veloq-recording-notification/android/src/main/java/com/veloq/recording/IndoorRecordingService.kt',
      'modules/veloq-watch/android/src/main/java/com/veloq/watch/WatchLinkService.kt',
      'modules/veloq-live-activity/ios/VeloqLiveActivityModule.swift',
    ],
    holds:
      "the ride in progress, its time, distance and trace, the workout's set in hand and rest, and the channels' translated names",
    kept: 'a notification belongs to a recording or workout in progress and ends with it or at sign-out, and a channel holds no athlete data',
  },
  {
    confirm: [],
    where: 'the recording preferences',
    deviceBackup: {
      carried: 'a setting or credential the platform store keeps, holding no activity files',
    },
    leftover: 'replaced',
    writers: ['src/features/recording/stores/RecordingPreferencesStore.ts'],
    holds: 'display and behaviour choices for recording',
    kept: 'a preference of the device, no athlete data',
  },
  {
    confirm: [],
    where: 'the switch for linking a device on the same network without the relay',
    deviceBackup: {
      carried: 'a setting or credential the platform store keeps, holding no activity files',
    },
    leftover: 'replaced',
    writers: ['src/features/settings/lib/deviceLink/linkDirect.ts'],
    holds:
      'whether the phone also listens for a linked device directly, a switch and no athlete data',
    kept: 'a preference of the device, no athlete data; the linked devices it would answer are wiped',
  },
  {
    confirm: [],
    where: 'the strength summary switch',
    deviceBackup: {
      carried: 'a setting or credential the platform store keeps, holding no activity files',
    },
    leftover: 'replaced',
    writers: ['src/features/recording/screens/RecordingSettingsScreen.tsx'],
    holds: "whether a strength upload's description lists its sets",
    kept: 'a preference of the device, no athlete data',
  },
  {
    confirm: [],
    where: 'the default rest between sets',
    deviceBackup: {
      carried: 'a setting or credential the platform store keeps, holding no activity files',
    },
    leftover: 'replaced',
    writers: ['src/features/recording/screens/RecordingSettingsScreen.tsx'],
    holds: 'the seconds of rest a new workout takes between sets',
    kept: 'a preference of the device, no athlete data',
  },
  {
    confirm: [],
    where: '__plan_reminder, __plan_step_vibrate and __plan_on_watch in the engine settings',
    deviceBackup: {
      carried: 'a setting or credential the platform store keeps, holding no activity files',
    },
    leftover: 'replaced',
    writers: [
      'src/features/settings/lib/planReminder/planReminder.ts',
      'src/features/recording/lib/stepCue.ts',
      'src/features/settings/components/WatchPlanCard.tsx',
    ],
    holds:
      "whether the daily plan reminder is on and its time, whether a followed step's change vibrates, and whether the plan goes to the watch",
    wiped: {
      engine:
        'clear_leaves_only_the_preferences, which takes every key the setting classes call Athlete',
    },
  },
  {
    confirm: [],
    where: 'watch_cable_offered, through setSetting',
    deviceBackup: {
      carried: 'a setting or credential the platform store keeps, holding no activity files',
    },
    leftover: 'replaced',
    writers: ['src/features/settings/lib/notifications/watchCableNotice.ts'],
    holds: 'that the watch import offer was posted once on this phone',
    kept: 'a mark of the phone and the watch on its cable, no athlete data; the offer is posted once for good, so a dismissed entry never returns',
  },
  {
    confirm: [],
    where: 'apple_health.anchor and apple_health.oldest_workout',
    deviceBackup: {
      carried: 'a setting or credential the platform store keeps, holding no activity files',
    },
    leftover: 'replaced',
    writers: ['src/features/health/lib/appleHealthAnchor.ts'],
    holds: 'the anchor of the last stored Apple Health page, and the oldest workout read',
    wiped: { settings: ['apple_health.anchor', 'apple_health.oldest_workout'] },
  },
  {
    confirm: [],
    where:
      'apple_health.wellness_nights_from, apple_health.wellness_oldest and apple_health.wellness_enabled',
    deviceBackup: {
      carried: 'a setting or credential the platform store keeps, holding no activity files',
    },
    leftover: 'replaced',
    writers: ['src/features/health/lib/appleHealthWellnessState.ts'],
    holds:
      'whether the Apple Health wellness read is on, the first day not yet read, and the oldest reading of each field',
    wiped: {
      settings: [
        'apple_health.wellness_nights_from',
        'apple_health.wellness_oldest',
        'apple_health.wellness_enabled',
      ],
    },
  },
  {
    confirm: [],
    where: 'health_connect_sync_state and health_connect.wellness_read_from',
    deviceBackup: {
      carried: 'a setting or credential the platform store keeps, holding no activity files',
    },
    leftover: 'replaced',
    writers: ['src/features/health/lib/healthConnectSyncState.ts'],
    holds:
      'the changes token, the last stored session start and the first wellness day not yet read',
    wiped: { settings: ['health_connect_sync_state', 'health_connect.wellness_read_from'] },
  },
  {
    confirm: [],
    where: 'veloq-upload-permission',
    deviceBackup: {
      carried: 'a setting or credential the platform store keeps, holding no activity files',
    },
    leftover: 'replaced',
    writers: ['src/features/recording/stores/UploadPermissionStore.ts'],
    holds: 'the scopes the previous account granted',
    wiped: { settings: ['veloq-upload-permission'] },
  },

  {
    confirm: ['garminKey'],
    where: 'the Garmin Personal key and the connector choices',
    deviceBackup: {
      carried: 'a setting or credential the platform store keeps, holding no activity files',
    },
    leftover: 'replaced',
    writers: ['src/features/settings/lib/garmin/garminConnector.ts', 'src/shared/app/AuthStore.ts'],
    holds:
      "the athlete's Garmin key, the feed, upload and automatic swap switches, why the swap switched itself off, the rides it has dealt with, the held-back count the feed offer was declined at, and whether a key was connected",
    wiped: {
      keychain: ['garmin_personal_key'],
      settings: [
        'veloq-garmin-feed',
        'veloq-garmin-upload',
        'veloq-garmin-auto-swap',
        'veloq-garmin-auto-swap-stopped',
        'veloq-garmin-auto-swap-handled',
        'veloq-garmin-offer-declined-at',
      ],
      engine: 'a_cleared_library_has_no_sources',
    },
  },

  // The image loader.
  {
    confirm: [],
    where: "the image loader's disk cache: Fresco's on Android, the shared URL cache on iOS",
    deviceBackup: {
      carried: 'a preference, schedule or cache the platform keeps, holding no activity files',
    },
    leftover: 'replaced',
    writers: [],
    holds: "the athlete's profile photo, fetched by the core Image component",
    wiped: { imageCache: true },
  },
  // The widget and the launcher.
  {
    confirm: [],
    where: 'widget-snapshot.json, in the App Group on iOS and filesDir on Android, and its .tmp',
    deviceBackup: {
      carried: 'a preference, schedule or cache the platform keeps, holding no activity files',
    },
    leftover: 'replaced',
    writers: [
      'modules/veloq-widget/ios/WidgetSnapshotFile.swift',
      'modules/veloq-widget/android/src/main/java/com/veloq/widget/VeloqWidgetModule.kt',
      'modules/veloqrs/android/src/main/java/com/veloq/WidgetSnapshotFile.kt',
      'modules/veloqrs/android/src/main/java/com/veloq/NativeWidgetSnapshot.kt',
      'widget/ios/VeloqWidget/WidgetSnapshotModel.swift',
      'widget/ios/shared/RecordSportEntity.swift',
      'widget/android/java/WidgetSnapshot.kt',
    ],
    holds:
      'the latest ride with its route outline, form, fitness, HRV, resting heart rate, weekly totals',
    wiped: { widget: true },
  },
  {
    confirm: [],
    where: 'native-widget-refresh preferences and its one-shot WorkManager job on Android',
    deviceBackup: {
      carried: 'a preference, schedule or cache the platform keeps, holding no activity files',
    },
    leftover: 'replaced',
    writers: [
      'modules/veloqrs/android/src/main/java/com/veloq/NativeWidgetSnapshot.kt',
      'modules/veloqrs/android/src/main/java/com/veloq/NativeWidgetRefreshWorker.kt',
    ],
    holds: 'the elapsed start time and a generic pending refresh, with no credential or athlete id',
    kept: 'it holds no athlete data; the worker checks the secure store again before running',
  },
  {
    confirm: [],
    where: "the Android launcher's dynamic record shortcuts",
    deviceBackup: {
      carried: 'a preference, schedule or cache the platform keeps, holding no activity files',
    },
    leftover: 'replaced',
    writers: ['modules/veloq-widget/android/src/main/java/com/veloq/widget/VeloqWidgetModule.kt'],
    holds: 'the sports most recently recorded',
    wiped: { widget: true },
  },
  {
    confirm: [],
    where: 'the veloq_summary_widget and veloq_insights_widget preference files',
    deviceBackup: {
      carried: 'a preference, schedule or cache the platform keeps, holding no activity files',
    },
    leftover: 'replaced',
    writers: [
      'widget/android/java/SummaryWidgetChoice.kt',
      'widget/android/java/InsightsWidgetChoice.kt',
    ],
    holds: "each placed widget's hero metric or insight kinds",
    kept: 'the configuration of a placed widget, no athlete data, removed with the widget',
  },

  // Notifications.
  {
    confirm: [],
    where: 'the tray and the schedule',
    deviceBackup: {
      carried: 'a preference, schedule or cache the platform keeps, holding no activity files',
    },
    leftover: 'replaced',
    writers: [
      'src/features/settings/lib/notifications/notificationService.ts',
      'src/features/settings/lib/notifications/panelNotice.ts',
      'src/features/settings/lib/autobackup/backupKeyReminder.ts',
      'src/features/recording/lib/liveActivity/restAlert.ts',
      'src/features/settings/lib/planReminder/planReminder.ts',
      'modules/veloqrs/android/src/main/java/com/veloq/ActivityNotificationPoster.kt',
      'modules/veloqrs/android/src/main/java/com/veloq/ImportService.kt',
      'modules/veloq-widget/ios/VeloqImportTask.swift',
    ],
    holds:
      "the recovery key reminder, ride names, PRs, route pictures, the next set of a strength rest, the athlete id a tap checks, a linked browser asking this phone to open, an import's progress and outcome counts, and the names of the planned sessions each daily plan reminder holds",
    wiped: { tray: true },
  },
  {
    confirm: [],
    where:
      'the per-kind activity, link wake, veloq-import and veloq-plan-reminder channels and the background insight task registration',
    deviceBackup: {
      carried: 'a preference, schedule or cache the platform keeps, holding no activity files',
    },
    leftover: 'replaced',
    writers: [
      'src/features/insights/backgroundInsightTask.ts',
      'src/features/settings/lib/notifications/notificationService.ts',
      'src/features/settings/lib/notifications/panelNotice.ts',
      'src/features/settings/lib/planReminder/planReminder.ts',
      'modules/veloqrs/android/src/main/java/com/veloq/ActivityChannels.kt',
      'modules/veloqrs/android/src/main/java/com/veloq/ActivityNotificationPoster.kt',
      'modules/veloqrs/android/src/main/java/com/veloq/ImportService.kt',
    ],
    holds: 'a channel definition and a task name',
    kept: 'no athlete data',
  },
  {
    confirm: [],
    where: 'the import notification wording in UserDefaults, veloq.import.noticeTexts',
    deviceBackup: {
      carried: 'a preference, schedule or cache the platform keeps, holding no activity files',
    },
    leftover: 'replaced',
    writers: ['modules/veloq-widget/ios/VeloqImportTask.swift'],
    holds: "the notification texts in the athlete's language, with the counts left as markers",
    kept: 'no athlete data, and the task removes it once the import ends',
  },
  {
    confirm: [],
    where: 'veloq-insight-task-runs in AsyncStorage',
    deviceBackup: {
      carried: 'a setting or credential the platform store keeps, holding no activity files',
    },
    leftover: 'replaced',
    writers: ['src/features/insights/lib/taskRunLog.ts'],
    holds: 'activity ids and events the background task handled',
    wiped: { storage: ['veloq-insight-task-runs'] },
  },
  {
    confirm: [],
    where: "WorkManager's database: activity-push-<athlete>-<activity> jobs and finished records",
    deviceBackup: {
      carried: 'a preference, schedule or cache the platform keeps, holding no activity files',
    },
    leftover: 'replaced',
    writers: ['modules/veloqrs/android/src/main/java/com/veloq/ActivityPushWorker.kt'],
    holds: 'the athlete id and an activity id',
    wiped: { pushJobs: true },
  },
  {
    confirm: [],
    where:
      'the background Garmin check on Android: its WorkManager schedule and the veloq-garmin-check preferences',
    deviceBackup: {
      carried: 'a preference, schedule or cache the platform keeps, holding no activity files',
    },
    leftover: 'replaced',
    writers: [
      'modules/veloqrs/android/src/main/java/com/veloq/GarminCheckWorker.kt',
      'modules/veloqrs/android/src/main/java/com/veloq/GarminTokenStore.kt',
    ],
    holds:
      'a Garmin token good for a day, encrypted under a keystore key, with a digest of the key it was exchanged for',
    wiped: { pushJobs: true },
  },
  {
    confirm: [],
    where: "WorkManager's database: the watch-section-sync job and its finished records",
    deviceBackup: {
      carried: 'a preference, schedule or cache the platform keeps, holding no activity files',
    },
    leftover: 'replaced',
    writers: ['modules/veloq-watch/android/src/main/java/com/veloq/watch/BackgroundWatchSync.kt'],
    holds: 'the job and how often it has run, with no athlete id',
    kept: 'it names no athlete, and after a wipe it finds no watch owed anything and ends without opening the link',
  },
  {
    confirm: [],
    where: 'the Garmin token the background check keeps in the keychain on iOS',
    deviceBackup: {
      carried: 'a setting or credential the platform store keeps, holding no activity files',
    },
    leftover: 'replaced',
    writers: ['modules/veloq-widget/ios/VeloqGarminCheck.swift'],
    holds: 'a Garmin token good for a day, with a digest of the key it was exchanged for',
    kept: 'it is handed back only for the key it came from, which the wipe deletes, and the next background task deletes it when it finds no key',
  },
  {
    confirm: [],
    where: 'veloq-insights-fingerprint',
    deviceBackup: {
      carried: 'a setting or credential the platform store keeps, holding no activity files',
    },
    leftover: 'replaced',
    writers: [
      'src/features/insights/lib/insightFingerprint.ts',
      'src/shared/storage/migrateSettingsToSqlite.ts',
    ],
    holds: 'the insight ids the athlete has already been shown',
    wiped: { settings: ['veloq-insights-fingerprint'] },
  },
  {
    confirm: ['notificationChoices'],
    where: 'veloq-notification-preferences',
    deviceBackup: {
      carried: 'a preference, schedule or cache the platform keeps, holding no activity files',
    },
    leftover: 'replaced',
    writers: ['src/features/settings/stores/NotificationPreferencesStore.ts'],
    holds: 'consent, categories, and the athlete a failed unregister is owed for',
    wiped: { settings: ['veloq-notification-preferences'] },
  },
  {
    confirm: [],
    where: 'veloq-push-token-registered and veloq-push-token-refreshed-at',
    deviceBackup: {
      carried: 'a setting or credential the platform store keeps, holding no activity files',
    },
    leftover: 'replaced',
    writers: ['src/features/settings/lib/notifications/pushTokenRegistration.ts'],
    holds: "the device's push token and when it was refreshed",
    kept: "the device's token, not the athlete's, and the wipe releases its registration on the server",
  },
  {
    confirm: ['notificationChoices'],
    where: 'veloq-notification-prompt-dismissed',
    deviceBackup: {
      carried: 'a preference, schedule or cache the platform keeps, holding no activity files',
    },
    leftover: 'replaced',
    writers: [
      'src/features/settings/stores/NotificationPromptStore.ts',
      'src/shared/storage/migrateSettingsToSqlite.ts',
    ],
    holds: 'whether the athlete dismissed the opt-in card',
    wiped: { settings: ['veloq-notification-prompt-dismissed'] },
  },

  // Credentials and the backup carrier.
  {
    confirm: [],
    where: 'the sign-in credential in SecureStore: key, token, athlete id, key owner',
    deviceBackup: {
      carried: 'a setting or credential the platform store keeps, holding no activity files',
    },
    leftover: 'replaced',
    writers: [
      'src/shared/app/AuthStore.ts',
      'src/shared/app/credentialKeychain.ts',
      'modules/veloqrs/android/src/main/java/com/veloq/SecureStoreReader.kt',
    ],
    holds: 'the credential of the athlete signed in',
    kept: 'the wipe runs for the athlete signing in, and every sign-out clears it through clearCredentials',
  },
  {
    confirm: [],
    where: 'oauth_pending_flow in SecureStore',
    deviceBackup: {
      carried: 'a setting or credential the platform store keeps, holding no activity files',
    },
    leftover: 'replaced',
    writers: ['src/features/auth/lib/oauth.ts'],
    holds: 'the state and PKCE verifier of a sign-in waiting on the browser',
    kept: 'it holds no athlete data, the callback spends it before the sign-in wipes anything, and it is refused ten minutes after the start',
  },
  {
    confirm: [],
    where: 'install_marker in AsyncStorage, written on every launch',
    deviceBackup: {
      carried: 'a setting or credential the platform store keeps, holding no activity files',
    },
    leftover: 'replaced',
    writers: ['src/shared/app/freshInstall.ts'],
    holds:
      'one flag: this sandbox has run before, which tells a launch whose keychain outlived a reinstall from a first one. The same file deletes the session and connector keychain items on a fresh install',
    kept: 'it holds no athlete data, and deleting it would make the next launch read an in-use install as fresh and sign the athlete out',
  },
  {
    confirm: [],
    where: 'veloq_push_key in SecureStore',
    deviceBackup: {
      carried: 'a setting or credential the platform store keeps, holding no activity files',
    },
    leftover: 'replaced',
    writers: ['src/shared/app/pushKey.ts'],
    holds:
      'a random 32-byte key and no athlete data, which activity pushes to this install are sealed under',
    kept: 'it is not a credential and names no athlete, the notification extension opens pushes with it while the phone is locked, and the next registration sends it for whoever signs in',
  },
  {
    confirm: [],
    where: 'veloq_device_secret in SecureStore',
    deviceBackup: {
      carried: 'a setting or credential the platform store keeps, holding no activity files',
    },
    leftover: 'replaced',
    writers: ['src/shared/native/deviceSecret.ts'],
    holds:
      "a random 32-byte secret that seals this phone's private key for linked computers, never synced off the device",
    kept: 'it holds no athlete data, and the engine wipe takes the sealed key and the links with the library, so the secret opens nothing afterwards',
  },
  {
    confirm: [],
    where:
      'the app lock: veloq_app_lock preferences on Android, the app lock keys in UserDefaults on iOS',
    deviceBackup: {
      carried: 'a setting or credential the platform store keeps, holding no activity files',
    },
    leftover: 'replaced',
    writers: [
      'modules/veloq-app-lock/android/src/main/java/com/veloq/applock/AppLockCover.kt',
      'modules/veloq-app-lock/android/src/main/java/com/veloq/applock/VeloqAppLockModule.kt',
      'modules/veloq-app-lock/ios/AppLockCover.swift',
      'modules/veloq-app-lock/ios/VeloqAppLockModule.swift',
    ],
    holds:
      'whether the lock is on, how long to stay away before it asks, and whether Veloq is locked now',
    kept: "it is the phone owner's choice, holds no athlete data, and a wipe or sign-out that dropped it would unlock the phone's app for whoever holds it; removing the app clears it",
  },
  {
    confirm: [],
    where: 'veloq_push_release_key in SecureStore',
    deviceBackup: {
      carried: 'a setting or credential the platform store keeps, holding no activity files',
    },
    leftover: 'replaced',
    writers: ['src/features/settings/lib/notifications/pushReleaseKey.ts'],
    holds:
      "a random 32-byte key and no athlete data, which proves this device's own push registration to the worker",
    kept: 'it can only remove this device token from the server, a pending unregister for the athlete before the wipe needs it, and the next registration stores it for whoever signs in',
  },
  {
    confirm: [],
    where: 'pending_garmin_setup in AsyncStorage',
    deviceBackup: {
      carried: 'a setting or credential the platform store keeps, holding no activity files',
    },
    leftover: 'replaced',
    writers: ['src/shared/app/pendingGarminSetup.ts'],
    holds: 'one flag: the athlete chose to set up intervals.icu and a Garmin key together',
    kept: 'it holds no athlete data, the key sheet clears it when it is connected or skipped, and it opens only for an intervals.icu sign-in',
  },
  {
    confirm: [],
    where: 'veloq_sensor_install in SecureStore',
    deviceBackup: {
      carried: 'a keychain item kept to this device only, which no backup or phone transfer takes',
    },
    leftover: 'replaced',
    writers: ['src/features/sensors/lib/sensorHome.ts'],
    holds: 'a random mark naming this install, which a paired sensor carries to tell its phone',
    kept: 'it names the install and holds no athlete data, and a wipe that dropped it would make every sensor paired here read as paired on another phone',
  },
  {
    confirm: [],
    where: 'intervals_pending_api_key in SecureStore',
    deviceBackup: {
      carried: 'a setting or credential the platform store keeps, holding no activity files',
    },
    leftover: 'replaced',
    writers: ['src/features/auth/lib/pendingSignIn.ts'],
    holds: 'a key typed offline',
    wiped: { keychain: ['intervals_pending_api_key'] },
  },
  {
    confirm: ['backupSetup'],
    where: 'the WebDAV server, user and password in SecureStore',
    deviceBackup: {
      carried: 'a setting or credential the platform store keeps, holding no activity files',
    },
    leftover: 'replaced',
    writers: ['src/features/settings/lib/autobackup/webdavConfig.ts'],
    holds: "the athlete's backup server login",
    wiped: {
      keychain: ['veloq-webdav-url', 'veloq-webdav-username', 'veloq-webdav-password'],
    },
  },
  {
    confirm: ['backupSetup'],
    where: 'the backup key entry in SecureStore: data key, wraps and recovery key',
    deviceBackup: {
      carried: 'a setting or credential the platform store keeps, holding no activity files',
    },
    leftover: 'replaced',
    writers: ['src/features/settings/lib/backup/backupKey.ts'],
    holds: "the key every backup of the athlete's library is sealed under",
    wiped: { keychain: ['backup_key'] },
  },
  {
    confirm: [],
    where: 'the backup key id in the engine settings, beside the backup key entry',
    deviceBackup: {
      carried: 'a setting or credential the platform store keeps, holding no activity files',
    },
    leftover: 'replaced',
    writers: [],
    holds: 'the id of the key the keychain holds, so a lost keychain entry is told from none made',
    wiped: { engineSettings: ['__backup_key_id'] },
  },
  {
    confirm: [],
    where: 'the install id in the engine settings, written when a backup names its device',
    deviceBackup: {
      carried: 'a setting or credential the platform store keeps, holding no activity files',
    },
    leftover: 'replaced',
    writers: ['src/features/settings/lib/backup/backupEntryLabel.ts'],
    holds: 'a random id of this install, telling its backups from those of another phone',
    kept: 'it names the install, not the athlete, and no record carries it',
  },
  {
    confirm: ['backupSetup'],
    where: 'the Google account the Drive carrier writes to, in SecureStore',
    deviceBackup: {
      carried: 'a setting or credential the platform store keeps, holding no activity files',
    },
    leftover: 'replaced',
    writers: ['src/features/settings/lib/autobackup/googleDriveAccount.ts'],
    holds: "the address of the athlete's Google account",
    wiped: { keychain: ['veloq-google-drive-account'] },
  },
  {
    confirm: ['backupSetup'],
    where:
      "the backup backend, toggle, last run, last failure, the carriers still owed, each destination's last backup and the iCloud Drive switch",
    deviceBackup: {
      carried: 'a setting or credential the platform store keeps, holding no activity files',
    },
    leftover: 'replaced',
    writers: [
      'src/features/settings/lib/autobackup/autoBackup.ts',
      'src/features/settings/lib/autobackup/backupLedger.ts',
      'src/features/settings/lib/autobackup/backends/icloudBackend.ts',
      'src/features/settings/lib/backup/owedPackLedger.ts',
      'src/features/settings/lib/backup/restorePackOffer.ts',
    ],
    holds: "where and when the athlete's records were sent",
    wiped: {
      engineSettings: [
        '__backup_backend',
        '__auto_backup_enabled',
        '__last_auto_backup',
        '__last_backup_failure',
        '__last_backup_failure_target',
        '__backup_owed_carriers',
        '__backup_waiting_on_key',
        '__pack_restore_owed',
        '__pack_rides_released',
        '__last_backup_by_destination',
        '__backup_icloud_enabled',
        // Written by an earlier build, not by any write in this entry's files, and cleared by a wipe.
        '__backup_icloud_notice_answered',
      ],
    },
  },
  {
    confirm: ['backupSetup'],
    where:
      'the backup folder the athlete picked: its tree grant or bookmark, the bookmark it was first held under, its name, and whether the Android device copy is chosen',
    deviceBackup: {
      carried: 'a setting or credential the platform store keeps, holding no activity files',
    },
    leftover: 'replaced',
    writers: ['src/shared/native/backupFolder.ts'],
    holds: "where on the athlete's own storage their records are copied",
    wiped: {
      engineSettings: [
        '__backup_folder',
        '__backup_folder_identity',
        '__backup_folder_name',
        '__backup_folder_on_phone',
        '__backup_folder_on',
      ],
    },
  },
  {
    confirm: [],
    where: 'the folder the last collection import read, under __import_folder',
    deviceBackup: {
      carried: 'a setting or credential the platform store keeps, holding no activity files',
    },
    leftover: 'replaced',
    writers: ['src/shared/native/importFolder.ts'],
    holds:
      "where on the athlete's own storage the last import read its files: a grant that means nothing on another phone",
    wiped: { engineSettings: ['__import_folder'] },
  },
  {
    confirm: ['backupSetup'],
    where:
      'Documents/veloq-ride-packs/, the sealed month packs and manifest staged for the carriers, and the objects each carrier is still owed',
    deviceBackup: {
      carried: 'a backup the athlete chose to keep, sealed or in a folder they hold',
    },
    leftover: 'library',
    writers: [
      'src/features/settings/lib/autobackup/ridePacks.ts',
      `${RUST}/persistence/seal/pack_run.rs`,
    ],
    holds: "every ride of the athlete's, sealed, until each carrier has taken it",
    wiped: {
      files: [
        'file:///docs/veloq-ride-packs/2026-03.pack',
        'file:///docs/veloq-ride-packs/manifest.bin',
      ],
      engineSettings: ['__backup_owed_objects', '__backup_retired_keys'],
    },
  },
  {
    confirm: [],
    where: 'Documents/Veloq in Android shared storage, the device copy of each backup',
    deviceBackup: {
      carried: 'a backup the athlete chose to keep, sealed or in a folder they hold',
    },
    leftover: 'library',
    writers: ['src/shared/native/backupFolder.ts'],
    holds: 'record zips, one a run',
    kept: "shared storage is the athlete's own, like a folder they pick, and outlives the app on purpose",
  },
  {
    confirm: [],
    where: 'Documents/Veloq in Android shared storage, written through MediaStore',
    deviceBackup: {
      carried: 'a backup the athlete chose to keep, sealed or in a folder they hold',
    },
    leftover: 'library',
    writers: [
      'modules/veloq-device-storage/android/src/main/java/com/veloq/devicestorage/SharedDocuments.kt',
    ],
    holds: 'the file the athlete exports or backs up, as the device copy of it',
    kept: "shared storage is the athlete's own, like a folder they pick, and outlives the app on purpose",
  },
  {
    confirm: [],
    where: 'the folder the athlete picked on iOS, written with a copy into the bookmarked location',
    deviceBackup: {
      carried: 'a backup the athlete chose to keep, sealed or in a folder they hold',
    },
    leftover: 'library',
    writers: ['modules/veloq-device-storage/ios/FolderBookmark.swift'],
    holds: 'the file the athlete exports or backs up into a folder they hold',
    kept: "the folder is the athlete's own, and outlives the app on purpose",
  },
  {
    confirm: [],
    where: "the staging directory an import copies a pick into, in the app's cache",
    deviceBackup: 'system cache',
    leftover: 'replaced',
    writers: ['modules/veloqrs/android/src/main/java/com/veloq/ImportStage.kt'],
    holds: 'the files of one import, until the import ends',
    kept: 'no athlete data, and the task removes it once the import ends',
  },
  {
    confirm: [],
    where:
      'stored_activity_count, stored_holds_athlete_data, cached_library_id, intervals_library and demo_library in AsyncStorage',
    deviceBackup: {
      carried: 'a setting or credential the platform store keeps, holding no activity files',
    },
    leftover: 'replaced',
    writers: ['src/shared/storage/libraryMirror.ts'],
    holds:
      "the size of the library, whether it holds any athlete data, the library's own id, whether it has an intervals.icu source and whether it holds the demo fixtures",
    wiped: {
      storage: [
        'stored_activity_count',
        'stored_holds_athlete_data',
        'cached_library_id',
        'intervals_library',
        'demo_library',
      ],
    },
  },

  {
    confirm: [],
    where: 'files_source_session in AsyncStorage',
    deviceBackup: {
      carried: 'a setting or credential the platform store keeps, holding no activity files',
    },
    leftover: 'replaced',
    writers: ['src/shared/storage/filesSession.ts'],
    holds: 'one flag: the athlete chose a library filled from files, with no account',
    kept: 'it is a choice and holds no athlete data; credential removal ends it, which the sign-out that deletes data runs after the wipe',
  },

  // Settings that survive Rust's clear.
  {
    confirm: ['exportPrivacy'],
    where:
      '__export_home_lat, __export_home_lng, __export_home_chosen, __export_privacy_radius_m and __export_privacy_last_radius_m',
    deviceBackup: {
      carried: 'a setting or credential the platform store keeps, holding no activity files',
    },
    leftover: 'replaced',
    writers: [
      'src/features/settings/components/ExportPrivacyRow.tsx',
      'src/features/settings/lib/exportPrivacyAnswer.ts',
    ],
    holds: "the athlete's home coordinates",
    wiped: { engine: 'clear_forgets_the_athletes_home_and_sync_history' },
  },
  {
    confirm: [],
    where: 'oldest_activity_date, activity_year_counts and sync.last_success_at',
    deviceBackup: {
      carried: 'a setting or credential the platform store keeps, holding no activity files',
    },
    leftover: 'replaced',
    writers: ['src/shared/app/seedDemoEngine.ts'],
    holds: "the span and yearly counts of the athlete's history, and the last sync",
    wiped: { engine: 'clear_forgets_the_athletes_home_and_sync_history' },
  },
  {
    confirm: ['mapChoices'],
    where: '@terrain_camera_overrides, veloq-map-activity-overrides, veloq-track-fetch-dismissed',
    deviceBackup: {
      carried: 'a setting or credential the platform store keeps, holding no activity files',
    },
    leftover: 'replaced',
    writers: [
      'src/features/maps/lib/storage/terrainCameraOverrides.ts',
      'src/features/settings/hooks/useActivityMapOverrides.ts',
      'src/features/settings/stores/MapPreferencesContext.tsx',
      'src/features/routes/lib/trackFetchNotice.ts',
      'src/shared/storage/migrateSettingsToSqlite.ts',
    ],
    holds: 'choices keyed by activity id',
    wiped: {
      settings: [
        '@terrain_camera_overrides',
        'veloq-map-activity-overrides',
        'veloq-track-fetch-dismissed',
      ],
    },
  },
  {
    confirm: [],
    where: '@map_camera_state',
    deviceBackup: {
      carried: 'a setting or credential the platform store keeps, holding no activity files',
    },
    leftover: 'replaced',
    writers: ['src/features/maps/lib/storage/mapCameraState.ts'],
    holds: 'where the map was last centred',
    wiped: { settings: ['@map_camera_state'] },
  },
  {
    confirm: ['sensors'],
    where: 'veloq-known-sensors',
    deviceBackup: {
      carried: 'a setting or credential the platform store keeps, holding no activity files',
    },
    leftover: 'replaced',
    writers: ['src/features/sensors/store.ts', 'src/shared/storage/migrateSettingsToSqlite.ts'],
    holds: 'paired sensor ids and the names they advertise',
    wiped: { settings: ['veloq-known-sensors'] },
  },
  {
    confirm: ['sectionEdits'],
    where: 'the legacy section and route id keys an old build left, and their engine copies',
    deviceBackup: {
      carried: 'a setting or credential the platform store keeps, holding no activity files',
    },
    leftover: 'replaced',
    writers: ['src/shared/storage/migrateSettingsToSqlite.ts'],
    holds: 'disabled, superseded, dismissed and geocoded section and route ids',
    wiped: {
      settings: [
        'veloq-disabled-sections',
        'veloq-superseded-sections',
        'veloq-section-dismissals',
        'veloq-geocoded-route-ids',
        'veloq-geocoded-section-ids',
      ],
    },
  },
  {
    confirm: [],
    where: 'veloq-insight-push-history in AsyncStorage, written by an earlier install',
    deviceBackup: {
      carried: 'a setting or credential the platform store keeps, holding no activity files',
    },
    leftover: 'replaced',
    writers: [],
    holds: 'the times of the most recent insight pushes',
    wiped: { storage: ['veloq-insight-push-history'] },
  },
  {
    confirm: [],
    where: 'veloq-crash-log in AsyncStorage, and the fatal crash file beside it',
    deviceBackup: {
      carried: 'a setting or credential the platform store keeps, holding no activity files',
    },
    leftover: 'replaced',
    writers: ['src/shared/debug/crashLog.ts'],
    holds: 'error messages and stacks, which can carry a name or an id',
    wiped: { storage: ['veloq-crash-log'], files: ['file:///docs/veloq-fatal-crash.json'] },
  },
  {
    confirm: [],
    where: 'version stamps: section health check, settings store',
    deviceBackup: {
      carried: 'a setting or credential the platform store keeps, holding no activity files',
    },
    leftover: 'replaced',
    writers: [
      'src/features/routes/hooks/useSectionHealthCheck.ts',
      'src/shared/storage/migrateSettingsToSqlite.ts',
    ],
    holds: 'which one-time passes have run',
    kept: 'stamps, no athlete data',
  },
  {
    confirm: [],
    where:
      'device preferences: units, language, theme, sport, wellness smoothing, form display, computed fitness figures, dashboard, map, routes, heatmap and its filter switch, tiles, debug, the developer section row style, experimental, support, what is new, the tour offer and the sections-changed answer, days of use',
    deviceBackup: {
      carried: 'a setting or credential the platform store keeps, holding no activity files',
    },
    leftover: 'replaced',
    writers: [
      'src/shared/app/UnitPreferenceStore.ts',
      'src/shared/app/LanguageStore.ts',
      'src/shared/app/ThemeProvider.ts',
      'src/features/fitness/stores/SportPreferenceStore.ts',
      'src/features/fitness/lib/wellnessSmoothingPreference.ts',
      'src/features/settings/hooks/useFormDisplay.ts',
      'src/features/maps/stores/HeatmapPreferenceStore.ts',
      'src/features/maps/lib/storage/tileCacheSettings.ts',
      'src/features/routes/stores/RouteSettingsStore.ts',
      'src/features/settings/stores/DebugStore.ts',
      'src/features/settings/hooks/useLinkedSettingsFollowEngine.ts',
      'src/features/settings/stores/WhatsNewStore.ts',
      'src/features/settings/lib/usageDays.ts',
      'src/shared/app/SupportStore.ts',
      'src/shared/storage/migrateSettingsToSqlite.ts',
      'src/shared/storage/settingsStorage.ts',
    ],
    holds:
      'display and behaviour choices, including the resolved pace unit and detection switch reconciled at launch and restore',
    kept: 'a preference of the device, no athlete data',
  },
  {
    confirm: [],
    where:
      'the excluded-from-backup attribute on the tile, preview and local backup directories and the set-aside library copies',
    deviceBackup: 'excluded',
    leftover: 'library',
    writers: [
      'modules/veloq-device-storage/ios/VeloqBackupExclusionModule.swift',
      'src/features/settings/lib/backup/quarantineReport.ts',
    ],
    holds: 'a file attribute',
    kept: 'no data',
  },
  {
    confirm: [],
    where: 'the platform key for a sealed backup, in the synced keychain',
    deviceBackup: {
      carried: 'a setting or credential the platform store keeps, holding no activity files',
    },
    leftover: 'replaced',
    writers: ['modules/veloq-device-storage/ios/PlatformKeychain.swift'],
    holds: 'a random 32-byte key and no athlete data, which opens a sealed backup',
    kept: 'the wipe leaves the sealed backups it opens in place, and a restore after a wipe opens them without a typed secret',
  },
  {
    confirm: [],
    where: 'the wipe and backup sweep, which name the roots they delete from',
    deviceBackup: {
      carried: 'a preference, schedule or cache the platform keeps, holding no activity files',
    },
    leftover: 'replaced',
    writers: [
      'src/shared/storage/libraryWipe.ts',
      'src/features/settings/lib/backup/backupCache.ts',
    ],
    holds: 'nothing of its own',
    kept: 'it writes nothing',
  },
  {
    confirm: [],
    where: 'the storage sizes, which name the roots they measure',
    deviceBackup: {
      carried: 'a preference, schedule or cache the platform keeps, holding no activity files',
    },
    leftover: 'replaced',
    writers: ['src/shared/storage/librarySize.ts'],
    holds: 'nothing of its own',
    kept: 'it writes nothing',
  },
];

function seed(entry: DeviceWrite) {
  const seeds = entry.wiped ?? {};
  for (const uri of seeds.files ?? []) mockFiles.set(uri, 'athlete-a');
  for (const key of seeds.keychain ?? []) mockKeychain.set(key, 'athlete-a');
  for (const key of seeds.storage ?? []) mockAsyncStorage.set(key, 'athlete-a');
  for (const key of seeds.settings ?? []) mockSettings.set(key, 'athlete-a');
  for (const key of seeds.engineSettings ?? []) mockEngineSettings.set(key, 'athlete-a');
  if (seeds.widget) {
    writeWidgetSnapshot({
      json: JSON.stringify({ latest: { activityId: 'i999', name: 'Morning Ride' } }),
      launcherShortcuts: [
        { type: 'Ride', label: 'Ride', url: 'veloq://record?type=Ride', glyph: 'ride' },
      ],
    });
  }
  if (seeds.tray) mockTray.add('activity-i999');
  if (seeds.pushJobs) mockPushJobs.add('activity-push-i12345-i999');
  if (seeds.imageCache) mockImageDiskCache = ['https://example.com/photos/athlete-a.jpg'];
  if (seeds.usbWatch) mockUsbWatchStaged.add('watch-staging/GARMIN/Activity/2026-03-01.fit');
}

function survivors(entry: DeviceWrite): string[] {
  const seeds = entry.wiped ?? {};
  const kept = (keys: string[] | undefined, store: Map<string, string>) =>
    (keys ?? []).filter((key) => store.get(key) === 'athlete-a');
  return [
    ...(seeds.files ?? []).filter((uri) => mockFiles.has(uri)),
    ...kept(seeds.keychain, mockKeychain),
    ...kept(seeds.storage, mockAsyncStorage),
    ...kept(seeds.settings, mockSettings),
    ...kept(seeds.engineSettings, mockEngineSettings),
    ...(seeds.widget && mockWidget.snapshot !== null ? ['widget snapshot'] : []),
    ...(seeds.widget && mockWidget.shortcuts.length > 0 ? ['launcher shortcuts'] : []),
    ...(seeds.tray ? [...mockTray] : []),
    ...(seeds.pushJobs ? [...mockPushJobs] : []),
    ...(seeds.imageCache ? mockImageDiskCache : []),
    ...(seeds.usbWatch ? [...mockUsbWatchStaged] : []),
  ];
}

const legacy = {
  version: 2,
  exportedAt: '2026-01-01',
  appVersion: '0.3.0',
  customSections: [
    {
      name: 'Hill',
      sportType: 'Ride',
      sourceActivityId: 'old-ride',
      startIndex: 12,
      endIndex: 48,
    },
  ],
  sectionNames: { oldSection: 'Climb' },
  routeNames: { oldRoute: 'Loop' },
  preferences: { 'veloq-theme-preference': 'dark', 'veloq-push-token-refreshed-at': 'stale' },
};

afterAll(settleVariants);

describe('backup.restoreReloadsMapPreferences', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('@/shared/storage', 0);
    useVariant('@/shared/app/ThemeProvider', 0);
    useVariant('@/shared/app/LanguageStore', 0);
    useVariant('@/shared/app/UnitPreferenceStore', 0);
    useVariant('@/features/fitness/stores', 0);
    useVariant('@/features/settings/stores/summaryCardPreferences', 0);
    useVariant('@/features/insights/store', 0);
    useVariant('@/features/recording/stores/RecordingPreferencesStore', 0);
    useVariant('@/features/routes/stores/RouteSettingsStore', 0);
    useVariant('@/features/settings/stores/DebugStore', 0);
    useVariant('@/features/settings/stores/NotificationPreferencesStore', 0);
    useVariant('@/features/settings/stores/NotificationPromptStore', 0);
    useVariant('@/shared/app/SupportStore', 0);
    useVariant('@/features/settings/stores/WhatsNewStore', 0);
    useVariant('@/features/maps/lib/storage/mapCameraState', 0);
    useVariant('@/features/maps/lib/storage/terrainCameraOverrides', 0);
    useVariant('expo-file-system/legacy', 0);
    useVariant('expo-notifications', 0);
    useVariant('expo-sharing', 0);
    useVariant('@/features/settings/lib/notifications/pushTokenRegistration', 0);
    useVariant('@/shared/storage/settingsStorage', 0);
    useVariant('@react-native-async-storage/async-storage', 0);
    useVariant('@/features/home/lib/widgetBridge', 0);
  });

  /**
   * Scenario: the athlete restores a backup whose map preferences and per-activity
   * overrides differ from what the mounted provider holds, then changes one map
   * option.
   *
   * Expected behaviour: the restore reloads the provider, and the next change
   * writes the restored values rather than the pre-restore ones.
   */

  beforeEach(async () => {
    await AsyncStorage.clear();
    jest.clearAllMocks();
  });

  describe('a restore reloads the map preferences provider', () => {
    it('shows the restored style and overrides, and keeps them through the next change', async () => {
      await AsyncStorage.setItem(
        PREFERENCES_KEY,
        JSON.stringify({ defaultStyle: 'light', activityTypeStyles: {}, terrain3DMode: 'off' })
      );
      const probe = mountProvider();
      await waitFor(() => expect(probe.current().isLoaded).toBe(true));
      expect(probe.current().preferences.defaultStyle).toBe('light');

      await AsyncStorage.setItem(
        PREFERENCES_KEY,
        JSON.stringify({ defaultStyle: 'satellite', activityTypeStyles: {}, terrain3DMode: 'off' })
      );
      await AsyncStorage.setItem(OVERRIDES_KEY, JSON.stringify({ a1: { style: 'dark' } }));
      await act(async () => {
        await reinitialiseAllStores();
      });

      expect(probe.current().preferences.defaultStyle).toBe('satellite');
      expect(probe.current().getActivityOverride('a1')).toEqual({ style: 'dark' });

      await act(async () => {
        await probe.current().setTerrain3DMode(null, 'always');
      });

      const stored = JSON.parse((await AsyncStorage.getItem(PREFERENCES_KEY)) as string);
      expect(stored.defaultStyle).toBe('satellite');
      expect(stored.terrain3DMode).toBe('always');
      expect(JSON.parse((await AsyncStorage.getItem(OVERRIDES_KEY)) as string)).toEqual({
        a1: { style: 'dark' },
      });
    });

    it('clears overrides the restored backup does not carry', async () => {
      await AsyncStorage.setItem(OVERRIDES_KEY, JSON.stringify({ a1: { style: 'dark' } }));
      const probe = mountProvider();
      await waitFor(() => expect(probe.current().getActivityOverride('a1')).toBeDefined());

      await AsyncStorage.removeItem(OVERRIDES_KEY);
      await act(async () => {
        await reinitialiseAllStores();
      });

      expect(probe.current().getActivityOverride('a1')).toBeUndefined();
    });
  });

  describe('the smart style and its fallback basemap are stored preferences', () => {
    async function loaded(stored: unknown): Promise<MapPreferencesValue> {
      await AsyncStorage.setItem(PREFERENCES_KEY, JSON.stringify(stored));
      const probe = mountProvider();
      await waitFor(() => expect(probe.current().isLoaded).toBe(true));
      return probe.current();
    }

    it('reads smart and its fallback back', async () => {
      const value = await loaded({ defaultStyle: 'smart', smartFallback: 'dark' });
      expect(value.preferences.defaultStyle).toBe('smart');
      expect(value.preferences.smartFallback).toBe('dark');
    });

    it('leaves a stored satellite as satellite and the fallback at theme', async () => {
      const value = await loaded({ defaultStyle: 'satellite' });
      expect(value.preferences.defaultStyle).toBe('satellite');
      expect(value.preferences.smartFallback).toBe('theme');
    });

    it('reads a junk fallback as theme', async () => {
      const value = await loaded({ defaultStyle: 'smart', smartFallback: 'satellite' });
      expect(value.preferences.smartFallback).toBe('theme');
    });

    it('reads smart for per-sport styles, the Explore Map and an activity override', async () => {
      await AsyncStorage.setItem(OVERRIDES_KEY, JSON.stringify({ a1: { style: 'smart' } }));
      const value = await loaded({
        defaultStyle: 'light',
        activityTypeStyles: { Ride: 'smart' },
        globalMapStyle: 'smart',
      });
      expect(value.getStyleForActivity('Ride')).toBe('smart');
      expect(value.getStyleForActivity('Run', 'a1')).toBe('smart');
      expect(value.getGlobalMapStyle()).toBe('smart');
    });

    it('writes a chosen fallback and keeps it through the next change', async () => {
      const value = await loaded({ defaultStyle: 'smart' });
      await act(async () => {
        await value.setSmartFallback('light');
      });
      const stored = JSON.parse((await AsyncStorage.getItem(PREFERENCES_KEY)) as string);
      expect(stored.smartFallback).toBe('light');
      expect(stored.defaultStyle).toBe('smart');
    });
  });
});

describe('backup.restoreTileCacheBudget', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('@/shared/storage', 1);
    useVariant('@/shared/app/ThemeProvider', 0);
    useVariant('@/shared/app/LanguageStore', 0);
    useVariant('@/shared/app/UnitPreferenceStore', 0);
    useVariant('@/features/fitness/stores', 0);
    useVariant('@/features/settings/stores/summaryCardPreferences', 0);
    useVariant('@/features/insights/store', 0);
    useVariant('@/features/recording/stores/RecordingPreferencesStore', 0);
    useVariant('@/features/routes/stores/RouteSettingsStore', 0);
    useVariant('@/features/settings/stores/DebugStore', 0);
    useVariant('@/features/settings/stores/NotificationPreferencesStore', 0);
    useVariant('@/features/settings/stores/NotificationPromptStore', 0);
    useVariant('@/shared/app/SupportStore', 0);
    useVariant('@/features/settings/stores/WhatsNewStore', 0);
    useVariant('@/features/maps/lib/storage/mapCameraState', 0);
    useVariant('@/features/maps/lib/storage/terrainCameraOverrides', 1);
    useVariant('expo-file-system/legacy', 0);
    useVariant('expo-notifications', 0);
    useVariant('expo-sharing', 0);
    useVariant('@/features/settings/lib/notifications/pushTokenRegistration', 0);
    useVariant('@/shared/storage/settingsStorage', 0);
    useVariant('@react-native-async-storage/async-storage', 0);
    useVariant('@/features/home/lib/widgetBridge', 0);
  });

  /**
   * Scenario: the device is set to a 400 MB tile ceiling and the athlete restores
   * a backup made at 100 MB. The restore replaced the key and re-armed every
   * store, but the tile settings were only migrated, never reloaded, so settings
   * and every map page built that session kept 400 MB until the next launch
   * quietly took 100.
   *
   * Expected behaviour: the restore reloads the ceiling and the Rust store is
   * handed the new byte count.
   */

  beforeEach(async () => {
    await AsyncStorage.clear();
    jest.clearAllMocks();
  });

  describe('a restore reloads the tile cache budget', () => {
    it('takes the restored ceiling and hands Rust the bytes', async () => {
      await useTileCacheSettings.getState().setBudgetMb(400);
      expect(useTileCacheSettings.getState().budgetMb).toBe(400);
      basemap().setBudget.mockClear();

      await AsyncStorage.setItem(TILE_CACHE_KEY, JSON.stringify({ budgetMb: 100 }));
      await reinitialiseAllStores();

      expect(useTileCacheSettings.getState().budgetMb).toBe(100);
      expect(basemap().setBudget).toHaveBeenCalledWith(100 * MB);
    });
  });
});

describe('backup.wipeLibraryForgetsTheBackupCarrier', () => {
  beforeAll(() => {
    useVariant('veloqrs', 1);
    useVariant('@/shared/native/engine', 1);
    useVariant('@/shared/storage', 2);
    useVariant('@/shared/app/ThemeProvider', 1);
    useVariant('@/shared/app/LanguageStore', 1);
    useVariant('@/shared/app/UnitPreferenceStore', 1);
    useVariant('@/features/fitness/stores', 1);
    useVariant('@/features/settings/stores/summaryCardPreferences', 1);
    useVariant('@/features/insights/store', 1);
    useVariant('@/features/recording/stores/RecordingPreferencesStore', 1);
    useVariant('@/features/routes/stores/RouteSettingsStore', 1);
    useVariant('@/features/settings/stores/DebugStore', 1);
    useVariant('@/features/settings/stores/NotificationPreferencesStore', 1);
    useVariant('@/features/settings/stores/NotificationPromptStore', 1);
    useVariant('@/shared/app/SupportStore', 1);
    useVariant('@/features/settings/stores/WhatsNewStore', 1);
    useVariant('@/features/maps/lib/storage/mapCameraState', 1);
    useVariant('@/features/maps/lib/storage/terrainCameraOverrides', 2);
    useVariant('expo-file-system/legacy', 1);
    useVariant('expo-notifications', 1);
    useVariant('expo-sharing', 1);
    useVariant('@/features/settings/lib/notifications/pushTokenRegistration', 1);
    useVariant('@/shared/storage/settingsStorage', 1);
    useVariant('@react-native-async-storage/async-storage', 1);
    useVariant('@/features/home/lib/widgetBridge', 1);
    (
      globalThis as unknown as { expo: { modules: Record<string, unknown> } }
    ).expo.modules.VeloqPush = {
      cancelQueuedActivityPushes: async () => mockPushJobs.clear(),
    };
    (
      globalThis as unknown as { expo: { modules: Record<string, unknown> } }
    ).expo.modules.VeloqImageCache = {
      clearImageDiskCache: () => {
        mockImageDiskCache = [];
      },
    };
  });

  /**
   * Scenario: athlete A, signed in with OAuth and notifications on, set up WebDAV
   * with auto-backup on, kept local backups (record zips and the whole-database
   * `.veloqdb` copies older builds wrote), shared a backup, exported activities,
   * GPX and a crash log through the share sheet, imported a backup through the
   * document picker, was sent a notification with a route picture, and left a
   * key queued offline. A derived-data clear was killed part way, leaving its
   * rollback copy of the library beside the database, and a restore was killed
   * part way, leaving its copy in the cache, and a launch moved a corrupt database
   * aside as a quarantined copy, and a record export was still writing when its
   * foreground wait ran out. The library then goes to athlete B through any of the
   * three wipes, Delete library, Clear & Sync, or the launch wipe, and
   * all three run `wipeLibrary`.
   *
   * Expected behaviour: nothing of A's survives it. B's first sync would
   * otherwise upload B's records to A's server under A's password, the login
   * screen would offer A's newest local backup to B, A's tracks would sit in the
   * cache, A's rides would keep pushing to this phone, and A's ride names, PRs
   * and route pictures would stay in the tray.
   *
   * `DEVICE_WRITES` below is every place the app or the engine writes on the
   * device, each wiped, kept for a stated reason, or owed. Every file
   * `scripts/lint-device-writes.mjs` counts a write in has to be named by an
   * entry, so a new write fails here until someone says what the wipe does
   * with it, and every wiped entry is seeded and has to be gone after the wipe.
   */

  /** Every file on the device, by uri. A directory is every uri under its prefix. */

  /** What `setSetting` writes, which is AsyncStorage and the settings table at once. */

  /** The tray and the schedule, by notification identifier. */

  /** WorkManager's activity push records, by unique work name. */

  /** The Rust tile store's clear, which empties the tree the way the real one does. */

  /** Documents until a launch moves the database into the App Group container. */

  /** The legacy reader, which writes the converted record zip where it is asked. */

  /**
   * The home-screen widget's native module: the snapshot file it writes into the
   * App Group or `filesDir`, and the launcher shortcuts. The bridge asks for the
   * module as it loads, so it is installed where expo looks for native modules
   * just before the bridge is first required.
   */

  /** The engine's own wipe, which keeps the settings table's carrier keys as Rust's `clear` does. */

  /** The Android module that cancels and prunes activity pushes. */

  /** The image loader's disk cache, which holds the profile photo it fetched. */

  /** The native module that clears the image loader's disk cache, looked up when the wipe runs. */

  /** The rollback copy a killed derived-data clear leaves beside the database, with its pair. */

  /**
   * The quarantined generation a corrupt database leaves beside itself at
   * launch, with its pair. It is a whole copy of the library the salvage can
   * still read.
   */

  /**
   * What the share sheet, the activity export, the notification pictures and the
   * document picker leave in the cache, at the names this build writes and at
   * the cache-root names older builds wrote.
   */

  beforeEach(() => {
    mockFiles.clear();
    mockKeychain.clear();
    mockEngineSettings.clear();
    mockAsyncStorage.clear();
    mockSettings.clear();
    mockWidget.snapshot = null;
    mockWidget.shortcuts = [];
    mockTray.clear();
    mockScheduled.clear();
    mockPushJobs.clear();
    mockUsbWatchStaged.clear();
    mockImageDiskCache = [];
    jest.mocked(SecureStore.setItemAsync).mockImplementation(async (key, value) => {
      mockKeychain.set(key, value);
    });
    jest
      .mocked(SecureStore.getItemAsync)
      .mockImplementation(async (key) => mockKeychain.get(key) ?? null);
    jest.mocked(SecureStore.deleteItemAsync).mockImplementation(async (key) => {
      mockKeychain.delete(key);
    });
  });

  afterAll(() => {
    jest.mocked(SecureStore.setItemAsync).mockResolvedValue(undefined);
    jest.mocked(SecureStore.getItemAsync).mockResolvedValue(null);
    jest.mocked(SecureStore.deleteItemAsync).mockResolvedValue(undefined);
  });

  describe('the wipe every hand-off takes', () => {
    it("leaves nothing of the previous athlete's backup carrier", async () => {
      await seedAthleteA();
      expect(await localBackend.listBackups()).toHaveLength(2);

      await wipeLibrary();

      expect(getWebdavConfig()).toBeNull();
      expect([...mockKeychain.keys()]).toEqual([]);
      expect(await readPendingApiKey()).toBeNull();

      expect(isAutoBackupEnabled()).toBe(false);
      expect(getLastBackupTimestamp()).toBeNull();
      expect(getLastBackupFailure()).toBeNull();
      expect([...mockEngineSettings.keys()]).toEqual([]);

      const preferences = useNotificationPreferences.getState();
      expect(preferences.enabled).toBe(false);
      expect(preferences.privacyAccepted).toBe(false);

      expect(BACKUP_FILES.filter((uri) => mockFiles.has(uri))).toEqual([]);
      expect(await localBackend.listBackups()).toEqual([]);
    });

    it('forgets a record export still writing at the foreground ceiling, so the next athlete is offered none of it', async () => {
      await seedAthleteA();
      let finishWrite: () => void = () => {};
      const heldSlot = inBackupSlot(
        () =>
          new Promise<void>((resolve) => {
            finishWrite = resolve;
          })
      );

      jest.useFakeTimers();
      try {
        const lapsing = exportRecordBackup('encrypted');
        await jest.advanceTimersByTimeAsync(FOREGROUND_BACKUP_TIMEOUT_MS + 2_000);
        expect(await lapsing).toBe('still-running');
        expect(hasPendingRecordExport()).toBe(true);

        await wipeLibrary();
        expect(hasPendingRecordExport()).toBe(false);

        finishWrite();
        await heldSlot;
        await jest.advanceTimersByTimeAsync(1_000);

        await expect(resumePendingRecordExport()).resolves.toBe('nothing-pending');
      } finally {
        jest.useRealTimers();
      }
    });

    it('leaves nothing of the previous athlete in the cache', async () => {
      await seedAthleteA();
      const cached = () => [...mockFiles.keys()].filter((uri) => uri.startsWith('file:///cache/'));
      expect(cached().length).toBeGreaterThan(CACHE_FILES.length);

      await wipeLibrary();

      expect(cached()).toEqual([]);
    });

    it("leaves no rollback copy of the previous athlete's library beside the database", async () => {
      await seedAthleteA();

      await wipeLibrary();

      expect(CLEAR_SNAPSHOT_FILES.filter((uri) => mockFiles.has(uri))).toEqual([]);
    });

    it('takes the rollback copy an older build left in Documents before the database moved', async () => {
      await seedAthleteA();
      mockRouteDbPath.mockReturnValue('/group/routes.db');
      mockFiles.set('file:///group/routes.db.clear-bak', '{}');

      try {
        await wipeLibrary();
      } finally {
        mockRouteDbPath.mockReturnValue('/docs/routes.db');
      }

      expect(
        [...CLEAR_SNAPSHOT_FILES, 'file:///group/routes.db.clear-bak'].filter((uri) =>
          mockFiles.has(uri)
        )
      ).toEqual([]);
    });

    it("leaves no quarantined copy of the previous athlete's library beside the database", async () => {
      await seedAthleteA();
      mockFiles.set('file:///docs/routes.db', 'live');
      mockFiles.set('file:///docs/routes.db-wal', 'live');
      mockFiles.set('file:///docs/notroutes.db.corrupt-1', 'other');

      await wipeLibrary();

      expect(QUARANTINE_FILES.filter((uri) => mockFiles.has(uri))).toEqual([]);
      expect(mockFiles.has('file:///docs/routes.db')).toBe(true);
      expect(mockFiles.has('file:///docs/routes.db-wal')).toBe(true);
      expect(mockFiles.has('file:///docs/notroutes.db.corrupt-1')).toBe(true);
    });

    it('takes the quarantined copy an older build left in Documents before the database moved', async () => {
      await seedAthleteA();
      mockRouteDbPath.mockReturnValue('/group/routes.db');
      mockFiles.set('file:///group/routes.db.corrupt-1759305600', '{}');
      mockFiles.set('file:///group/routes.db.corrupt-1759305600-wal', '{}');

      try {
        await wipeLibrary();
      } finally {
        mockRouteDbPath.mockReturnValue('/docs/routes.db');
      }

      expect(
        [
          ...QUARANTINE_FILES,
          'file:///group/routes.db.corrupt-1759305600',
          'file:///group/routes.db.corrupt-1759305600-wal',
        ].filter((uri) => mockFiles.has(uri))
      ).toEqual([]);
    });

    it('takes a library the move into the App Group set aside beside the database', async () => {
      await seedAthleteA();
      mockRouteDbPath.mockReturnValue('/group/routes.db');
      mockFiles.set('file:///group/routes.db', 'live');
      mockFiles.set('file:///group/routes.db.displaced-20261001T080000000Z', '{}');
      mockFiles.set('file:///group/routes.db.displaced-20261001T080000000Z-wal', '{}');
      mockFiles.set('file:///group/notroutes.db.displaced-1', 'other');

      try {
        await wipeLibrary();
      } finally {
        mockRouteDbPath.mockReturnValue('/docs/routes.db');
      }

      expect(
        [
          'file:///group/routes.db.displaced-20261001T080000000Z',
          'file:///group/routes.db.displaced-20261001T080000000Z-wal',
        ].filter((uri) => mockFiles.has(uri))
      ).toEqual([]);
      expect(mockFiles.has('file:///group/routes.db')).toBe(true);
      expect(mockFiles.has('file:///group/notroutes.db.displaced-1')).toBe(true);
    });

    it('takes the copy an upgrade took of the library before migrating it', async () => {
      await seedAthleteA();
      mockFiles.set('file:///docs/routes.db', 'live');
      mockFiles.set('file:///docs/routes.db.pre-upgrade-12', '{}');
      mockFiles.set('file:///docs/routes.db.pre-upgrade-12-wal', '{}');
      mockFiles.set('file:///docs/notroutes.db.pre-upgrade-12', 'other');

      await wipeLibrary();

      expect(
        [
          'file:///docs/routes.db.pre-upgrade-12',
          'file:///docs/routes.db.pre-upgrade-12-wal',
        ].filter((uri) => mockFiles.has(uri))
      ).toEqual([]);
      expect(mockFiles.has('file:///docs/routes.db')).toBe(true);
      expect(mockFiles.has('file:///docs/notroutes.db.pre-upgrade-12')).toBe(true);
    });

    it('still wipes the library when an older build left no Documents directory to list', async () => {
      await seedAthleteA();
      const list = jest.mocked(FileSystem.readDirectoryAsync);
      const real = list.getMockImplementation()!;
      list.mockImplementation(async (dir: string) => {
        if (dir === 'file:///docs/') throw new Error('No such directory');
        return real(dir);
      });

      try {
        await wipeLibrary();
      } finally {
        list.mockImplementation(real);
      }

      expect(BACKUP_FILES.filter((uri) => mockFiles.has(uri))).toEqual([]);
    });

    it('takes the panic log beside the moved database and the one an older build left in Documents', async () => {
      await seedAthleteA();
      mockRouteDbPath.mockReturnValue('/group/routes.db');
      mockFiles.set('file:///group/veloq_panic.log', 'panic at i999');
      mockFiles.set('file:///docs/veloq_panic.log', 'panic at i998');
      mockFiles.set('file:///group/other_panic.log', 'not ours');

      try {
        await wipeLibrary();
      } finally {
        mockRouteDbPath.mockReturnValue('/docs/routes.db');
      }

      expect(mockFiles.has('file:///group/veloq_panic.log')).toBe(false);
      expect(mockFiles.has('file:///docs/veloq_panic.log')).toBe(false);
      expect(mockFiles.has('file:///group/other_panic.log')).toBe(true);
    });

    it('still wipes the library where no native module can cancel the queued pushes', async () => {
      await seedAthleteA();
      const modules = (globalThis as unknown as { expo: { modules: Record<string, unknown> } }).expo
        .modules;
      const pushModule = modules.VeloqPush;
      delete modules.VeloqPush;

      try {
        await wipeLibrary();
      } finally {
        modules.VeloqPush = pushModule;
      }

      expect(BACKUP_FILES.filter((uri) => mockFiles.has(uri))).toEqual([]);
    });

    it("leaves none of the previous athlete's notifications in the tray or the schedule", async () => {
      await seedAthleteA();

      await wipeLibrary();

      expect([...mockTray]).toEqual([]);
      expect([...mockScheduled]).toEqual([]);
    });

    it('clears the tray once the push token is gone, so no push lands after it', async () => {
      await seedAthleteA();
      const order: string[] = [];
      jest.mocked(unregisterPushToken).mockImplementationOnce(async () => {
        await Promise.resolve();
        order.push('unregistered');
        return true;
      });
      jest.mocked(Notifications.dismissAllNotificationsAsync).mockImplementationOnce(async () => {
        order.push('tray cleared');
        mockTray.clear();
      });

      await wipeLibrary();

      expect(order).toEqual(['unregistered', 'tray cleared']);
    });

    it('still wipes the library when the tray cannot be cleared', async () => {
      await seedAthleteA();
      jest
        .mocked(Notifications.dismissAllNotificationsAsync)
        .mockRejectedValueOnce(new Error('no'));
      jest
        .mocked(Notifications.cancelAllScheduledNotificationsAsync)
        .mockRejectedValueOnce(new Error('no'));

      await wipeLibrary();

      expect(BACKUP_FILES.filter((uri) => mockFiles.has(uri))).toEqual([]);
    });

    it('takes every restore copy inside the directory the wipe deletes', async () => {
      const restoreCopies: string[] = [];
      mockEngine.importArchive.mockImplementation(async () => {
        restoreCopies.push(
          ...[...mockFiles.keys()].filter((uri) => uri.startsWith('file:///cache/'))
        );
        return { form: 2, record: { unplaced: 0, missingActivityIds: [] } };
      });
      mockFiles.set('file:///picked/athlete-a.zip', 'zip');
      mockFiles.set('file:///picked/athlete-a.veloqdb', 'db');

      await restoreRecordBackup('file:///picked/athlete-a.zip');
      const legacy = await checkBackupFile('file:///picked/athlete-a.veloqdb', 'athlete-a.veloqdb');
      await legacy.restore();
      await legacy.release();

      expect(restoreCopies.length).toBeGreaterThanOrEqual(3);
      expect(restoreCopies.filter((uri) => !uri.startsWith('file:///cache/restores/'))).toEqual([]);
    });

    it("unregisters the previous athlete's push token before turning notifications off", async () => {
      await seedAthleteA();

      await wipeLibrary();

      expect(unregisterPushToken).toHaveBeenCalledWith(ATHLETE_A);
      expect(useNotificationPreferences.getState().pendingUnregister).toBe(false);
    });

    it('records the unregister for the launch retry when it cannot reach the server', async () => {
      await seedAthleteA();
      jest.mocked(unregisterPushToken).mockResolvedValueOnce(false);

      await wipeLibrary();

      expect(useNotificationPreferences.getState().enabled).toBe(false);
      expect(resolvePendingUnregisterAthleteId()).toBe(ATHLETE_A);
    });

    it('unregisters once when the sign-out clears the credential after the wipe', async () => {
      await seedAthleteA();
      jest.mocked(unregisterPushToken).mockClear();

      await wipeLibrary();
      await useAuthStore.getState().clearCredentials();

      expect(unregisterPushToken).toHaveBeenCalledTimes(1);
      expect(unregisterPushToken).toHaveBeenCalledWith(ATHLETE_A);
    });
  });

  /** What a wiped entry is seeded with, and has to be gone after the wipe. */

  /**
   * Every place the app or the engine writes on the device, built from the code:
   * the documents, cache and temporary directories, the App Group and the
   * widget's files, Android preferences, AsyncStorage, the settings table,
   * SecureStore, the tray, and every path the engine opens for writing.
   */

  /** Whatever of `entry`'s seed is still there. */

  describe('every place the app writes on the device', () => {
    it.each(DEVICE_WRITES.filter((entry) => entry.wiped).map((entry) => [entry.where, entry]))(
      'takes %s',
      async (_where, entry) => {
        await seedAthleteA();
        mockEngine.clear.mockClear();
        mockClearTiles.mockClear();
        seed(entry);

        if (entry.wiped?.appGroup) mockRouteDbPath.mockReturnValue('/group/routes.db');
        try {
          await wipeLibrary();
        } finally {
          mockRouteDbPath.mockReturnValue('/docs/routes.db');
        }

        expect(survivors(entry)).toEqual([]);
        if (entry.wiped?.engine) expect(mockEngine.clear).toHaveBeenCalledWith('/docs/routes.db');
        if (entry.wiped?.basemap) expect(mockClearTiles).toHaveBeenCalled();
      }
    );
  });

  /**
   * Scenario: the engine wipe succeeds and then a best-effort cleanup step
   * fails, such as a keychain delete on a locked device.
   *
   * Expected behaviour: the library is already gone, so every later step still
   * runs and the wipe resolves. Only a failed engine wipe rejects, since only
   * then is the library still there.
   */

  describe('a wipe whose cleanup step fails after the engine wipe', () => {
    afterEach(() => {
      mockEngine.clear.mockReset();
      mockEngine.clear.mockImplementation(async () => undefined);
    });

    it('resolves and still clears the widget, the tray, the pushes, the carrier and the stores', async () => {
      const { useInsightsStore } = require('@/features/insights/store');
      await seedAthleteA();
      mockWidget.snapshot = JSON.stringify({ athleteId: ATHLETE_A });
      mockPushJobs.add('activity-push-i999');
      useInsightsStore.setState({ lastSeenFingerprint: 'fp-a', hasNewInsights: true });
      jest.mocked(SecureStore.deleteItemAsync).mockRejectedValue(new Error('keychain locked'));

      await expect(wipeLibrary()).resolves.toBeUndefined();

      expect(mockEngine.clear).toHaveBeenCalled();
      expect(mockWidget.snapshot).toBeNull();
      expect([...mockTray]).toEqual([]);
      expect([...mockPushJobs]).toEqual([]);
      expect(isAutoBackupEnabled()).toBe(false);
      expect(getLastBackupTimestamp()).toBeNull();
      expect(useNotificationPreferences.getState().enabled).toBe(false);
      expect(useInsightsStore.getState().hasNewInsights).toBe(false);
      expect(useInsightsStore.getState().lastSeenFingerprint).toBe('');
    });

    it('rejects when the engine wipe fails, so no caller reports a library gone that is still there', async () => {
      await seedAthleteA();
      mockEngine.clear.mockRejectedValueOnce(new Error('database is locked'));

      await expect(wipeLibrary()).rejects.toThrow('database is locked');
    });
  });

  describe('the basemap tile store at a wipe', () => {
    const tile = 'file:///docs/basemap-tiles/openfreemap/3/4/2.pbf';

    afterEach(() => {
      mockClearTiles.mockClear();
    });

    it('deletes the tile directory itself when the store was never opened', async () => {
      mockClearTiles.mockRejectedValueOnce(new Error('basemap store has no path'));
      mockFiles.set(tile, 'athlete-a');

      await wipeLibrary();

      expect(mockFiles.has(tile)).toBe(false);
    });

    it('still finishes the rest of the wipe when the store cannot be cleared', async () => {
      mockClearTiles.mockRejectedValueOnce(new Error('basemap store has no path'));
      mockFiles.set('file:///docs/veloq_panic.log', 'panic at i998');
      mockRouteDbPath.mockReturnValue('/docs/routes.db');

      await wipeLibrary();

      expect(mockFiles.has('file:///docs/veloq_panic.log')).toBe(false);
    });
  });

  /**
   * Scenario: the stores that hold a wiped key in memory as well, still mounted
   * when the wipe runs.
   *
   * Expected behaviour: each forgets what it held, so its next write cannot put
   * the previous athlete's activity ids, crash messages or scopes back.
   */

  describe("an older build's ownerless crash backup at a wipe", () => {
    it('is left on disk and never adopted by the athlete the library is named for next', async () => {
      const backupPath = `${FileSystem.documentDirectory}recording_backup.json`;
      const ownerless = JSON.stringify({
        version: 2,
        activityType: 'Ride',
        mode: 'gps',
        status: 'stopped',
        startTime: 1_000_000,
        stopTime: 1_900_000,
        pausedDuration: 0,
        savedAt: 1_900_000,
        streams: { time: [], latlng: [] },
        laps: [],
      });
      mockFiles.set(backupPath, ownerless);
      await wipeLibrary();
      const { adoptOwnerlessRecordingBackup } = require('@/features/recording');
      await adoptOwnerlessRecordingBackup(async () => 'athlete-b');

      expect(mockFiles.get(backupPath)).toBe(ownerless);
      expect([...mockFiles.keys()].some((k) => k.includes('recording_backup_athlete-b'))).toBe(
        false
      );
    });
  });

  describe('the stores the wipe empties', () => {
    const camera = { center: [7.5, 46.9], zoom: 13, pitch: 60, bearing: 0 } as never;

    it('forgets the camera overrides, so the next one saved carries none of them', async () => {
      await setCameraOverride('i999', camera);

      await wipeLibrary();
      await setCameraOverride('b1', camera);

      expect(getCameraOverride('i999')).toBeUndefined();
      expect(JSON.parse(mockSettings.get('@terrain_camera_overrides') ?? '{}')).toEqual({
        b1: camera,
      });
    });

    it('forgets the last map position', async () => {
      saveMapCameraState([7.5, 46.9], 14);

      await wipeLibrary();

      expect(getMapCameraState()).toBeNull();
    });

    it('forgets the paired sensors and what was discovered', async () => {
      useSensorStore.getState().addKnownSensor({
        id: 'aa:bb',
        name: 'Strap',
        kind: 'heartRate',
      } as never);
      useSensorStore.getState().upsertDiscovered({ id: 'cc:dd', name: 'Strap 2' } as never);

      await wipeLibrary();

      expect(useSensorStore.getState().knownSensors).toEqual([]);
      expect(useSensorStore.getState().discovered).toEqual([]);
      expect(useSensorStore.getState().connections).toEqual({});
      expect(mockSettings.has('veloq-known-sensors')).toBe(false);
    });

    it('forgets the dismissed track notice', async () => {
      useTrackFetchNotice.getState().setGivenUp(['i999']);
      useTrackFetchNotice.getState().dismiss();

      await wipeLibrary();
      useTrackFetchNotice.getState().setGivenUp(['i999']);

      expect(useTrackFetchNotice.getState().dismissedKey).toBeNull();
      expect(useTrackFetchNotice.getState().failedIds).toEqual(['i999']);
      expect(useTrackFetchNotice.getState().dismissed).toBe(false);
    });

    it('forgets the crash log, so the next crash is the only one in it', async () => {
      recordCrash({ source: 'js-global', message: 'Morning Ride i999' });
      await new Promise((resolve) => setTimeout(resolve, 0));

      await wipeLibrary();
      recordCrash({ source: 'js-global', message: 'athlete b' });
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect((await getCrashLog()).map((entry) => entry.message)).toEqual(['athlete b']);
    });

    it('forgets the scopes the previous account granted', async () => {
      useUploadPermissionStore.getState().setFromOAuthScope('ACTIVITY:READ,ACTIVITY:WRITE');

      await wipeLibrary();

      expect(useUploadPermissionStore.getState().grantedScopes).toBeNull();
      expect(useUploadPermissionStore.getState().hasWritePermission).toBeNull();
    });

    it('leaves the scope unanswered rather than checking for an athlete already signed in', async () => {
      useAuthStore.setState({ athleteId: 'i67890', authMethod: 'oauth', isAuthenticated: true });
      useUploadPermissionStore.getState().setFromOAuthScope('ACTIVITY:READ,ACTIVITY:WRITE');

      await wipeLibrary();

      expect(useUploadPermissionStore.getState().grantedScopes).toBeNull();
      expect(useUploadPermissionStore.getState().isLoaded).toBe(true);
    });

    it('leaves the scope unknown for the sign-in to answer when nobody is signed in', async () => {
      useAuthStore.setState({ athleteId: null, authMethod: null, isAuthenticated: false });
      useUploadPermissionStore.getState().setFromOAuthScope('ACTIVITY:READ,ACTIVITY:WRITE');

      await wipeLibrary();

      expect(useUploadPermissionStore.getState().isLoaded).toBe(false);
    });

    it('forgets the per-activity map overrides a mounted provider holds', async () => {
      const { result } = await renderHook(() => useMapPreferences(), {
        wrapper: ({ children }: { children: React.ReactNode }) =>
          React.createElement(MapPreferencesProvider, null, children),
      });
      await waitFor(() => expect(result.current.isLoaded).toBe(true));
      await act(async () => {
        await result.current.setActivityOverride('i999', { terrain3D: true });
      });

      await act(async () => {
        await wipeLibrary();
      });
      await act(async () => {
        await result.current.setActivityOverride('b1', { style: 'dark' });
      });

      expect(result.current.hasActivityOverride('i999')).toBe(false);
      expect(
        Object.keys(JSON.parse(mockSettings.get('veloq-map-activity-overrides') ?? '{}'))
      ).toEqual(['b1']);
    });

    it("forgets the units resolved from the previous athlete's profile", async () => {
      // The device locale is the mocked en-US, so the locale's answer is imperial
      // and the profile's is metric.
      useUnitPreference.setState({
        unitPreference: 'auto',
        resolvedUnitSystem: { system: 'metric', decidedBy: 'intervals.icu' },
      });
      expect(resolveIsMetric()).toBe(true);

      await wipeLibrary();

      expect(useUnitPreference.getState().resolvedUnitSystem).toBeNull();
      expect(resolveIsMetric()).toBe(false);
      expect(mockSettings.get('veloq-device-unit-system')).toBe('imperial');
    });

    it('keeps the units the athlete chose on this device', async () => {
      useUnitPreference.setState({ unitPreference: 'metric' });

      await wipeLibrary();

      expect(useUnitPreference.getState().unitPreference).toBe('metric');
      expect(resolveIsMetric()).toBe(true);
      useUnitPreference.setState({ unitPreference: 'auto' });
    });
  });
});

describe('legacyRecordConversion', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('@/shared/native/engine', 2);
    useVariant('@/shared/storage', 2);
    useVariant('@/shared/app/ThemeProvider', 1);
    useVariant('@/shared/app/LanguageStore', 1);
    useVariant('@/shared/app/UnitPreferenceStore', 1);
    useVariant('@/features/fitness/stores', 1);
    useVariant('@/features/settings/stores/summaryCardPreferences', 1);
    useVariant('@/features/insights/store', 1);
    useVariant('@/features/recording/stores/RecordingPreferencesStore', 1);
    useVariant('@/features/routes/stores/RouteSettingsStore', 1);
    useVariant('@/features/settings/stores/DebugStore', 1);
    useVariant('@/features/settings/stores/NotificationPreferencesStore', 1);
    useVariant('@/features/settings/stores/NotificationPromptStore', 1);
    useVariant('@/shared/app/SupportStore', 1);
    useVariant('@/features/settings/stores/WhatsNewStore', 1);
    useVariant('@/features/maps/lib/storage/mapCameraState', 1);
    useVariant('@/features/maps/lib/storage/terrainCameraOverrides', 2);
    useVariant('expo-file-system/legacy', 0);
    useVariant('expo-notifications', 0);
    useVariant('expo-sharing', 0);
    useVariant('@/features/settings/lib/notifications/pushTokenRegistration', 0);
    useVariant('@/shared/storage/settingsStorage', 0);
    useVariant('@react-native-async-storage/async-storage', 0);
    useVariant('@/features/home/lib/widgetBridge', 0);
  });

  describe('legacy record conversion', () => {
    it.each([1, 2])('preserves version %i decisions for record restore', (version) => {
      const record = convertLegacyBackupToRecord(JSON.stringify({ ...legacy, version }));

      expect(record.version).toBe(1);
      expect(record.entries).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            table: 'sections',
            ground: expect.objectContaining({
              rep_activity_id: 'old-ride',
              rep_start_index: 12,
              rep_end_index: 49,
            }),
          }),
          expect.objectContaining({
            table: 'legacy_section_name',
            values: expect.objectContaining({ section_id: 'oldSection', name: 'Climb' }),
          }),
          expect.objectContaining({
            table: 'route_names',
            values: expect.objectContaining({ route_id: 'oldRoute', custom_name: 'Loop' }),
          }),
          expect.objectContaining({
            table: 'settings',
            values: expect.objectContaining({ key: 'veloq-theme-preference', value: 'dark' }),
          }),
        ])
      );
      expect(record.entries).not.toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            values: expect.objectContaining({ key: 'veloq-push-token-refreshed-at' }),
          }),
        ])
      );
    });

    it('turns the inclusive end the old writer exported into a half-open ground', () => {
      // The old restore refused an endIndex at the track length, so the end was the last point.
      const [section] = convertLegacyBackupToRecord(
        JSON.stringify({
          version: 2,
          customSections: [{ ...legacy.customSections[0], endIndex: 13 }],
        })
      ).entries;
      expect(section.ground).toMatchObject({ rep_start_index: 12, rep_end_index: 14 });
    });

    it('refuses malformed decisions and newer versions before producing a record', () => {
      expect(() => convertLegacyBackupToRecord('null')).toThrow('Corrupt backup');
      expect(() => convertLegacyBackupToRecord(JSON.stringify({ ...legacy, version: 3 }))).toThrow(
        'Unsupported backup version'
      );
      expect(() =>
        convertLegacyBackupToRecord(
          JSON.stringify({
            ...legacy,
            customSections: [{ ...legacy.customSections[0], endIndex: 4 }],
          })
        )
      ).toThrow('Corrupt backup');
    });

    it('accepts an empty version 1 record without inventing decisions', () => {
      const record = convertLegacyBackupToRecord(JSON.stringify({ version: 1 }));
      expect(record.entries).toEqual([]);
    });

    it('records an unnamed custom section with no name, not an empty one', () => {
      const unnamed = { ...legacy, customSections: [{ ...legacy.customSections[0], name: '' }] };
      const record = convertLegacyBackupToRecord(JSON.stringify(unnamed));
      const section = record.entries.find((e) => e.table === 'sections');

      expect(section?.values.name).toBeNull();
    });

    it('does not carry preference keys whose readers no longer exist', () => {
      const record = convertLegacyBackupToRecord(
        JSON.stringify({
          ...legacy,
          preferences: {
            'veloq-theme-preference': 'dark',
            'veloq-section-dismissals': '["a"]',
            'veloq-disabled-sections': '["d"]',
            'veloq-superseded-sections': '["s"]',
            'veloq-geocoded-route-ids': '["r"]',
            'veloq-geocoded-section-ids': '["s"]',
          },
        })
      );
      const keys = record.entries
        .filter((entry) => entry.table === 'settings')
        .map((entry) => entry.values.key);

      expect(keys).toEqual(['veloq-theme-preference']);
    });

    it("leaves this install's upload grant out of a converted backup", () => {
      const record = convertLegacyBackupToRecord(
        JSON.stringify({
          ...legacy,
          preferences: {
            'veloq-theme-preference': 'dark',
            'veloq-upload-permission': '{"hasWritePermission":true}',
          },
        })
      );
      const keys = record.entries
        .filter((entry) => entry.table === 'settings')
        .map((entry) => entry.values.key);

      expect(keys).toEqual(['veloq-theme-preference']);
    });

    vaultIt('does not carry the developer switch from a legacy file', () => {
      const record = convertLegacyBackupToRecord(
        JSON.stringify({
          ...legacy,
          preferences: { 'veloq-debug-mode': { enabled: true } },
        })
      );

      expect(record.entries).not.toContainEqual(
        expect.objectContaining({
          table: 'settings',
          values: expect.objectContaining({ key: 'veloq-debug-mode' }),
        })
      );
    });

    it('carries each disabled and superseded id as its own unplaced record', () => {
      const record = convertLegacyBackupToRecord(
        JSON.stringify({
          ...legacy,
          preferences: {
            'veloq-disabled-sections': '["d1","d2"]',
            'veloq-superseded-sections': ['s1'],
          },
        })
      );
      const carried = record.entries
        .filter((entry) => entry.table.startsWith('legacy_section_'))
        .filter((entry) => entry.table !== 'legacy_section_name')
        .map((entry) => [entry.table, entry.values, entry.ground]);

      expect(carried).toEqual([
        ['legacy_section_disabled', { section_id: 'd1' }, null],
        ['legacy_section_disabled', { section_id: 'd2' }, null],
        ['legacy_section_superseded', { section_id: 's1' }, null],
      ]);
      expect(record.entries.some((entry) => entry.table === 'settings')).toBe(false);
    });

    it('grounds an old route name on the ride its id names, and leaves a split unplaced', () => {
      const record = convertLegacyBackupToRecord(
        JSON.stringify({
          version: 2,
          routeNames: { 'ride-17': 'Harbour loop', 'ride-17_split': 'Back way' },
        })
      );
      const names = record.entries
        .filter((entry) => entry.table === 'route_names')
        .map((entry) => [entry.values.route_id, entry.ground]);

      expect(names).toEqual([
        [
          'ride-17',
          {
            rep_activity_id: 'ride-17',
            activity_ids: ['ride-17'],
            rep_start_index: null,
            rep_end_index: null,
            point_count: null,
            polyline_json: null,
          },
        ],
        ['ride-17_split', null],
      ]);
    });

    it.each(['not json', '{"a":1}', '[1,""]', 'null'])(
      'ignores an unreadable disabled list %p without failing the import',
      (raw) => {
        const record = convertLegacyBackupToRecord(
          JSON.stringify({ ...legacy, preferences: { 'veloq-disabled-sections': raw } })
        );
        expect(record.entries.some((entry) => entry.table === 'legacy_section_disabled')).toBe(
          false
        );
      }
    );
  });
});

describe('settings registry', () => {
  const { SETTINGS_REGISTRY } = require('@/shared/storage/settingsRegistry');
  const { PREFERENCE_KEYS } = require('@/shared/storage/migrateSettingsToSqlite');
  const { storeInitialisers } = require('@/features/settings/lib/backup/backup');

  it('names a reload the restore table holds for every key that has a store', () => {
    const names = new Set<string>(storeInitialisers().map(([name]: [string]) => name));
    const missing = SETTINGS_REGISTRY.filter(
      (e: { reload: string }) =>
        e.reload !== 'signal' && e.reload !== 'onDemand' && !names.has(e.reload)
    ).map((e: { key: string }) => e.key);
    expect(missing).toEqual([]);
  });

  it('lists exactly the keys the settings migration copies', () => {
    const registry = SETTINGS_REGISTRY.map((e: { key: string }) => e.key).sort();
    expect(registry).toEqual([...PREFERENCE_KEYS].sort());
  });
});
