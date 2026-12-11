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
 * three wipes, Sign out and delete data, Clear & Sync, or the launch wipe, and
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

import React from 'react';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import * as SecureStore from 'expo-secure-store';
import * as Notifications from 'expo-notifications';
import * as FileSystem from 'expo-file-system/legacy';

import { WIPE_INVENTORY, wipeLibrary, wipeLines, type WipeLine } from '@/shared/storage';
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
import { unregisterPushToken } from '@/features/settings/lib/pushTokenRegistration';
import { shareFile } from '@/features/settings/lib/shareFile';
import {
  FOREGROUND_BACKUP_TIMEOUT_MS,
  exportRecordBackup,
  hasPendingRecordExport,
  resumePendingRecordExport,
  restoreRecordBackup,
} from '@/features/settings/lib/backup';
import { inBackupSlot } from '@/features/settings/lib/backupSlot';
import { checkBackupFile } from '@/features/settings/lib/checkedRestore';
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
import { formAsPercent, useFormPreference } from '@/shared/app/FormPreferenceStore';
import {
  MapPreferencesProvider,
  useMapPreferences,
} from '@/features/settings/stores/MapPreferencesContext';

import deviceWriteSites from '../__shared__/deviceWriteSites.json';

/** Every file on the device, by uri. A directory is every uri under its prefix. */
const mockFiles = new Map<string, string>();
const mockKeychain = new Map<string, string>();
const mockEngineSettings = new Map<string, string>();
const mockAsyncStorage = new Map<string, string>();
/** What `setSetting` writes, which is AsyncStorage and the settings table at once. */
const mockSettings = new Map<string, string>();
/** The tray and the schedule, by notification identifier. */
const mockTray = new Set<string>();
const mockScheduled = new Set<string>();
/** WorkManager's activity push records, by unique work name. */
const mockPushJobs = new Set<string>();

jest.mock('expo-file-system/legacy', () => {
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
});

jest.mock('expo-notifications', () => ({
  ...jest.requireActual('expo-notifications'),
  dismissAllNotificationsAsync: jest.fn(async () => mockTray.clear()),
  cancelAllScheduledNotificationsAsync: jest.fn(async () => mockScheduled.clear()),
}));

jest.mock('expo-sharing', () => ({
  ...jest.requireActual('expo-sharing'),
  shareAsync: jest.fn(async () => undefined),
}));

jest.mock('@/features/settings/lib/pushTokenRegistration', () => ({
  unregisterPushToken: jest.fn(async () => true),
  registerPushToken: jest.fn(async () => true),
}));

/** The Rust tile store's clear, which empties the tree the way the real one does. */
const mockClearTiles = jest.fn(async (): Promise<number> => {
  for (const uri of [...mockFiles.keys()]) {
    if (uri.startsWith('file:///docs/basemap-tiles/')) mockFiles.delete(uri);
  }
  return 1;
});
jest.mock('veloqrs', () =>
  require('../__shared__/veloqrsStub').withOverrides({
    settings: require('../__shared__/veloqrsStub').namespacesOver(() =>
      require('@/shared/native/engine').getEngine()
    ).settings,
    basemapStore: () => ({ clearTiles: () => mockClearTiles() }),
  })
);

jest.mock('@/shared/native/engine', () => ({
  getEngine: () => mockEngine,
  getRouteDbPath: () => mockRouteDbPath(),
  getNativeModule: () => mockNativeModule,
  isEngineReady: () => true,
}));

/** Documents until a launch moves the database into the App Group container. */
const mockRouteDbPath = jest.fn(() => '/docs/routes.db');

/** The legacy reader, which writes the converted record zip where it is asked. */
const mockNativeModule = {
  convertLegacyDatabaseToRecordBackup: jest.fn(async (_source: string, record: string) => {
    mockFiles.set(`file://${record}`, 'zip');
  }),
};

jest.mock('@/shared/storage/settingsStorage', () => ({
  getSetting: jest.fn(async (key: string) => mockSettings.get(key) ?? null),
  setSetting: jest.fn(async (key: string, value: string) => {
    mockSettings.set(key, value);
  }),
  removeSetting: jest.fn(async (key: string) => {
    mockSettings.delete(key);
    mockAsyncStorage.delete(key);
  }),
}));

jest.mock('@react-native-async-storage/async-storage', () => ({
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
}));

/**
 * The home-screen widget's native module: the snapshot file it writes into the
 * App Group or `filesDir`, and the launcher shortcuts. The bridge asks for the
 * module as it loads, so it is installed where expo looks for native modules
 * just before the bridge is first required.
 */
jest.mock('@/features/home/lib/widgetBridge', () => {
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
});

const mockWidget = (
  jest.requireMock('@/features/home/lib/widgetBridge') as {
    mockWidget: { snapshot: string | null; shortcuts: unknown[] };
  }
).mockWidget;

/** The engine's own wipe, which keeps the settings table's carrier keys as Rust's `clear` does. */
const mockEngine = {
  clear: jest.fn(async () => {}),
  getSetting: (key: string) => mockEngineSettings.get(key) ?? null,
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
    namesAccount: true,
    names: 0,
    settings: 0,
    decisions: 0,
  })),
};

/** The Android module that cancels and prunes activity pushes. */
(globalThis as unknown as { expo: { modules: Record<string, unknown> } }).expo.modules.VeloqPush = {
  cancelQueuedActivityPushes: async () => mockPushJobs.clear(),
};

/** The image loader's disk cache, which holds the profile photo it fetched. */
let mockImageDiskCache: string[] = [];

/** The native module that clears the image loader's disk cache, looked up when the wipe runs. */
(globalThis as unknown as { expo: { modules: Record<string, unknown> } }).expo.modules.VeloqMemory =
  {
    clearImageDiskCache: () => {
      mockImageDiskCache = [];
    },
  };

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

/** The rollback copy a killed derived-data clear leaves beside the database, with its pair. */
const CLEAR_SNAPSHOT_FILES = [
  'file:///docs/routes.db.clear-bak',
  'file:///docs/routes.db.clear-bak-wal',
  'file:///docs/routes.db.clear-bak-shm',
];

/**
 * The quarantined generation a corrupt database leaves beside itself at
 * launch, with its pair. It is a whole copy of the library the salvage can
 * still read.
 */
const QUARANTINE_FILES = [
  'file:///docs/routes.db.corrupt-1759219200',
  'file:///docs/routes.db.corrupt-1759219200-wal',
  'file:///docs/routes.db.corrupt-1759219200-shm',
];

/**
 * What the share sheet, the activity export, the notification pictures and the
 * document picker leave in the cache, at the names this build writes and at
 * the cache-root names older builds wrote.
 */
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
      ['file:///docs/routes.db.pre-upgrade-12', 'file:///docs/routes.db.pre-upgrade-12-wal'].filter(
        (uri) => mockFiles.has(uri)
      )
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
    jest.mocked(Notifications.dismissAllNotificationsAsync).mockRejectedValueOnce(new Error('no'));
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
  /** Taken through the Rust tile store's `clearTiles`, which has to be called. */
  basemap?: true;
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
   * The lines of the Sign out and delete data confirm it falls under, or none
   * for a copy, cache, log or id the athlete would not know by name.
   */
  confirm: WipeLine[];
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

/**
 * Every place the app or the engine writes on the device, built from the code:
 * the documents, cache and temporary directories, the App Group and the
 * widget's files, Android preferences, AsyncStorage, the settings table,
 * SecureStore, the tray, and every path the engine opens for writing.
 */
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
    writers: [
      'src/shared/native/engine.ts',
      'modules/veloq-app-group/ios/VeloqAppGroupModule.swift',
      // A watch request opens this same database in the App Group and notes the watch in it.
      'modules/veloq-watch/ios/VeloqWatchSession.swift',
      'modules/veloq-widget/ios/WidgetSnapshotFile.swift',
      'modules/veloqrs/android/src/main/java/com/veloq/ActivityPushWorker.kt',
      `${RUST}/persistence/library_check.rs`,
      `${RUST}/persistence/mod.rs`,
      `${RUST}/persistence/regroup.rs`,
      `${RUST}/persistence/sections/detection.rs`,
      `${RUST}/persistence/sections/retired_map.rs`,
      `${RUST}/persistence/tiles.rs`,
      'modules/veloqrs/src/EngineClient.ts',
    ],
    holds: 'the whole library: activities, tracks, sections, routes, wellness, the athlete profile',
    wiped: { engine: 'clear_forgets_the_record_restore_state and the persistence clear_ tests' },
  },
  {
    confirm: [],
    where:
      "settings-table keys Rust's clear deletes: owner, detector, cutover, record restore, curve stamps",
    writers: [
      'src/features/auth/lib/accountChange.ts',
      'modules/veloqrs/src/delegates/settings.ts',
    ],
    holds:
      'the athlete id, the Garmin account it was adopted from, the detector configuration, activity ids owed to a restore',
    wiped: { engine: 'clear_forgets_the_record_restore_state' },
  },
  {
    confirm: [],
    where: 'imports/ beside the database, the spool of a collection a linked browser is sending',
    writers: [`${RUST}/remote/import.rs`],
    holds:
      'the bytes of one archive of rides so far received, named by its sha256, until it is committed, cancelled, refused, a day old, or the library is wiped',
    wiped: { engine: 'clear_deletes_every_spool_of_a_collection_on_its_way_in' },
  },
  {
    confirm: [],
    where: 'exports/ beside the database, the archive a linked browser asked for',
    writers: [`${RUST}/remote/export.rs`],
    holds:
      'one plain library export per linked browser, being built or ready to read, until it is read and done, the browser is removed, a day old, or the library is wiped',
    wiped: { engine: 'clear_deletes_every_spool_of_a_library_export' },
  },
  {
    confirm: [],
    where: 'routes.db.init.lock beside the database',
    writers: [`${RUST}/persistence/mod.rs`, `${RUST}/persistence/file_lock.rs`],
    holds: 'nothing: an empty file the init takes a lock on',
    kept: 'it holds no data, and the next open takes it again',
  },
  {
    confirm: [],
    where: 'veloq-test-template-*.db in the cargo build profile directory, a migrated database',
    writers: [`${RUST}/persistence/schema/template.rs`],
    holds: 'nothing of an athlete: an empty migrated schema a test run copies into its engines',
    kept: 'it is written by the engine test binaries under target/, never by the app on a device',
  },
  {
    confirm: [],
    where: 'the periodic widget redraw, a WorkManager schedule on Android',
    writers: ['modules/veloqrs/android/src/main/java/com/veloq/WidgetAgeRefreshWorker.kt'],
    holds: 'nothing: a schedule that redraws the widgets from the snapshot file every 15 minutes',
    kept: 'it holds no athlete data, and it cancels itself when the last widget is removed',
  },
  {
    confirm: [],
    where: 'the periodic widget data refresh, a WorkManager schedule on Android',
    writers: ['modules/veloqrs/android/src/main/java/com/veloq/WidgetDataRefreshWorker.kt'],
    holds: 'nothing: a six-hour schedule that runs the native widget refresh',
    kept: 'it holds no athlete data, and it cancels itself once signed out or no widget is placed',
  },
  {
    confirm: [],
    where: 'veloq_panic.log beside the database',
    writers: [`${RUST}/persistence/mod.rs`, 'src/features/settings/lib/databaseSidecars.ts'],
    holds: "every engine panic's message, which can name an activity or a section",
    wiped: { files: ['file:///docs/veloq_panic.log'] },
  },
  {
    confirm: [],
    where: 'routes.db.corrupt-<seconds> and its pair, beside the database and in Documents',
    writers: [`${RUST}/persistence/mod.rs`, `${RUST}/persistence/sections/history.rs`],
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
    writers: [
      'src/shared/storage/platformRecord.ts',
      'src/features/settings/lib/autobackup/autoBackup.ts',
      'modules/veloqrs/src/EngineClient.ts',
      `${RUST}/persistence/record_backup.rs`,
    ],
    holds: 'the athlete id and every decision; a stale worker cannot publish after the wipe',
    wiped: { files: ['file:///docs/veloq-decisions.zip', 'file:///docs/veloq-decisions.sealed'] },
  },
  {
    confirm: [],
    where:
      'veloq-record-* beside a record destination: the zip before its rename, a conversion copy',
    writers: [
      `${RUST}/persistence/record_backup.rs`,
      `${RUST}/persistence/library_export.rs`,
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
    writers: [
      'src/features/settings/lib/autobackup/backends/localBackend.ts',
      'src/features/settings/components/BackupSection.tsx',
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
    writers: [
      'src/features/settings/lib/backup.ts',
      'src/features/settings/lib/openedBackup.ts',
      'src/features/settings/lib/autobackup/backends/webdavBackend.ts',
      'src/features/settings/lib/autobackup/backends/googleDriveBackend.ts',
    ],
    holds: 'a backup being restored',
    wiped: { files: ['file:///cache/restores/restore-temp.zip'] },
  },
  {
    confirm: [],
    where: 'cache/read-backs/, the copy a backup run fetches back from a carrier to compare',
    writers: ['src/shared/storage/cacheFiles.ts'],
    holds: 'a record zip, which a kill part way through the comparison leaves behind',
    wiped: { files: ['file:///cache/read-backs/webdav-veloq-2026-09-30T08-00-00-000Z.zip'] },
  },
  {
    confirm: [],
    where:
      'Documents/veloq-held-import.veloq or .zip, a backup picked or downloaded while signed out',
    writers: ['src/features/settings/lib/heldImport.ts'],
    holds: "a backup's record or an older backup's names and settings, waiting for a sign-in",
    wiped: {
      files: ['file:///docs/veloq-held-import.veloq', 'file:///docs/veloq-held-import.zip'],
    },
  },
  {
    confirm: [],
    where: 'cache/exports/, every file the share sheet is handed',
    writers: [
      'src/shared/storage/cacheFiles.ts',
      'src/features/settings/lib/shareFile.ts',
      // The phone export the share sheet is handed is written here through runLibraryExport.
      'src/features/settings/lib/backup.ts',
      'modules/veloqrs/src/EngineClient.ts',
      `${RUST}/persistence/library_export.rs`,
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
    writers: [],
    holds: "a ride's route line",
    wiped: { files: ['file:///cache/notification_routes/a1.png'] },
  },
  {
    confirm: [],
    where: 'cache/collection-imports/, files or a folder gathered for one collection import',
    writers: ['src/features/settings/hooks/useImportCollection.ts'],
    holds: "activity files the athlete chose, deleted when the import's job settles",
    wiped: { files: ['file:///cache/collection-imports/k3x9a1/ride.fit'] },
  },
  {
    confirm: [],
    where:
      'Documents/opened-activities/, an activity file or zip opened or shared into the app, until the engine can scan it',
    writers: ['src/features/settings/lib/openedBackup.ts'],
    holds:
      'an activity file the athlete opened, alone in its own folder, deleted once it is scanned',
    wiped: { files: ['file:///docs/opened-activities/opened-k3x9a1-0/ride.fit'] },
  },
  {
    confirm: [],
    where:
      'Documents/opened-previews/, an opened or shared activity file after its scan, until its run is confirmed or cancelled',
    writers: ['src/features/settings/lib/openedBackup.ts'],
    holds: 'an activity file the athlete opened, which the run reads again to store it',
    wiped: { files: ['file:///docs/opened-previews/opened-k3x9a1-0/ride.fit'] },
  },
  {
    confirm: [],
    where: 'Documents/gallery/, the screenshots and a manifest a design capture run writes',
    writers: ['src/shared/gallery/CaptureRun.tsx'],
    holds: "rendered component cells drawn from fixture data, never the athlete's library",
    kept: "a developer tool's output from fixtures, no athlete data, reachable only from the dev gallery",
  },
  {
    confirm: [],
    where: "cache/DocumentPicker/, the picker's copy of a file chosen for import",
    writers: [],
    holds: 'a backup the athlete picked',
    wiped: { files: ['file:///cache/DocumentPicker/0f6c2a1e.zip'] },
  },
  {
    confirm: [],
    where: 'exports and restore copies older builds wrote at the cache root',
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
    writers: ['src/shared/storage/gpsStorage.ts'],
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
    where: 'Documents/terrain_previews/ and the terrain-preview-order key',
    writers: [
      'src/features/maps/lib/storage/terrainPreviewCache.ts',
      'src/shared/storage/terrainPreviewRoot.ts',
    ],
    holds: "pictures of the athlete's activities, keyed by activity id",
    wiped: {
      files: ['file:///docs/terrain_previews/i1.jpg'],
      storage: ['terrain-preview-order'],
    },
  },
  {
    confirm: [],
    where: 'veloq-pending-terrain-snapshots in AsyncStorage, written by an earlier install',
    writers: [],
    holds: 'activity ids waiting for a preview',
    wiped: { storage: ['veloq-pending-terrain-snapshots'] },
  },
  {
    confirm: [],
    where: 'terrain-preview-cache-version in AsyncStorage',
    writers: ['src/features/maps/lib/storage/terrainPreviewCache.ts'],
    holds: 'the preview format version',
    kept: 'a format stamp, no athlete data',
  },
  {
    confirm: [],
    where: 'cache/heatmap-tiles/: tiles, version.txt, .dirty, corrupt-activities.json',
    writers: [
      'src/features/maps/lib/heatmapTiles.ts',
      'modules/veloqrs/src/delegates/heatmap.ts',
      `${RUST}/tiles.rs`,
      `${RUST}/atomic_file.rs`,
      `${RUST}/persistence/tiles.rs`,
    ],
    holds: "a heatmap of the athlete's rides",
    wiped: { engine: 'the clear-all wipe of the tile sets, wipe_tile_sets' },
  },
  {
    confirm: [],
    where:
      'Documents/basemap-tiles/, the map tile store, its pinned ground and tile-templates.json beside them',
    writers: ['src/shared/app/launch.ts', `${RUST}/basemap/store.rs`, `${RUST}/atomic_file.rs`],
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
    writers: [
      'src/features/recording/lib/storage/recordingLibrary.ts',
      'src/features/recording/lib/storage/recordingFiles.ts',
      `${RUST}/net/upload_recording.rs`,
      `${RUST}/strength/recording.rs`,
    ],
    holds:
      'rides recorded on this device, and the FIT of a Garmin original staged for the length of its upload, named by its src-garmin key',
    kept: "recordings stay through a wipe by decision, and the next sign-in holds every ride that is not that athlete's; a Garmin original is kept in the same directory by the same decision",
  },
  {
    confirm: ['recordings'],
    where: 'Documents/garmin-swap/',
    writers: [`${RUST}/net/garmin_swap.rs`],
    holds:
      "the file intervals.icu held for an activity before the athlete swapped Garmin's file in, named by the activity's id, which Undo posts back, and the file a swap or an undo is sending until the request ends",
    kept: "a copy of an athlete's own activity file that exists only to restore it, kept beside the recordings by the same decision, and an activity id belongs to one athlete",
  },
  {
    confirm: ['recordings'],
    where:
      'Documents/recording_backup.json and recording_backup_<athlete>.json, their .tmp siblings, and the AsyncStorage ownerless_recording_backup_settled marker and ownerless_recording_backup_pending_athlete key',
    writers: [
      'src/features/recording/lib/storage/recordingBackup.ts',
      'src/shared/native/replaceFile.ts',
    ],
    holds:
      'the ride in progress, whether an unowned backup from an older build went to its athlete, and which athlete a failed adoption retries for',
    kept: 'a ride in progress, cleared with its temporary file when saved or discarded; stale temporary files are removed on load; the marker and the pending athlete stay so a later library is never handed a ride it did not record',
  },
  {
    confirm: [],
    where: 'recording-notification-actions.txt in filesDir',
    writers: [
      'modules/veloq-recording-notification/android/src/main/java/com/veloq/recording/RecordingActionReceiver.kt',
    ],
    holds: 'notification button presses queued while JavaScript was not running',
    kept: 'session times and action names, no athlete data, drained at the next launch',
  },
  {
    confirm: [],
    where: 'an unnamed temporary file the import spills a large archive member into',
    writers: ['modules/veloqrs/rust/veloq-import/src/walk.rs'],
    holds: 'the bytes of one archive member while the import reads it',
    kept: 'nothing outlives the read: the file has no name on disk and the system removes it when the import closes it',
  },
  {
    confirm: [],
    where: 'the archive of new rides a computer packs to send to the phone',
    writers: ['modules/veloqrs/rust/veloq-import/src/scan.rs'],
    holds: "the ride files the phone does not hold yet, from the athlete's own collection",
    kept: 'written on the computer by the Python client to a path it names; the phone never calls it',
  },
  {
    confirm: [],
    where:
      'the veloq-recording-interrupted preferences and the notice posted from them when a process dies mid-ride',
    writers: [
      'modules/veloq-recording-notification/android/src/main/java/com/veloq/recording/InterruptedRideNotifier.kt',
    ],
    holds: "the ride's start time and the translated words of the notice",
    kept: 'it belongs to a ride in progress, whose backup the wipe keeps, and ends when the ride ends or the notice is posted',
  },
  {
    confirm: [],
    where:
      'the recording foreground notification, the Android channel it posts on, and the iOS Live Activity',
    writers: [
      'modules/veloq-recording-notification/android/src/main/java/com/veloq/recording/VeloqRecordingNotificationModule.kt',
      'modules/veloq-recording-notification/android/src/main/java/com/veloq/recording/IndoorRecordingService.kt',
      'modules/veloq-live-activity/ios/VeloqLiveActivityModule.swift',
    ],
    holds:
      "the ride in progress, its time, distance and trace, and the channel's translated name and description",
    kept: 'the notification belongs to a recording in progress and ends with it, and the channel holds no athlete data',
  },
  {
    confirm: [],
    where: 'the recording preferences',
    writers: ['src/features/recording/stores/RecordingPreferencesStore.ts'],
    holds: 'display and behaviour choices for recording',
    kept: 'a preference of the device, no athlete data',
  },
  {
    confirm: [],
    where: 'the Apple Watch link switch',
    writers: ['modules/veloq-watch/ios/VeloqWatchSession.swift'],
    holds: 'whether the watch link answers, a switch and no athlete data',
    kept: 'a preference of the device, no athlete data',
  },
  {
    confirm: [],
    where: 'the switch for linking a device on the same network without the relay',
    writers: ['src/features/settings/lib/linkDirect.ts'],
    holds:
      'whether the phone also listens for a linked device directly, a switch and no athlete data',
    kept: 'a preference of the device, no athlete data; the linked devices it would answer are wiped',
  },
  {
    confirm: [],
    where: 'the strength summary switch',
    writers: ['src/app/recording-settings.tsx'],
    holds: "whether a strength upload's description lists its sets",
    kept: 'a preference of the device, no athlete data',
  },
  {
    confirm: [],
    where: 'apple_health.anchor',
    writers: ['src/features/health/lib/appleHealthAnchor.ts'],
    holds: 'the anchor of the last stored Apple Health page',
    wiped: { settings: ['apple_health.anchor'] },
  },
  {
    confirm: [],
    where: 'apple_health.wellness_read_from and apple_health.wellness_enabled',
    writers: ['src/features/health/lib/appleHealthWellnessState.ts'],
    holds: 'whether the Apple Health wellness read is on, and the first day not yet read',
    wiped: { settings: ['apple_health.wellness_read_from', 'apple_health.wellness_enabled'] },
  },
  {
    confirm: [],
    where: 'health_connect_sync_state',
    writers: ['src/features/health/lib/healthConnectSyncState.ts'],
    holds: 'the changes token and the last stored session start of the Health Connect read',
    wiped: { settings: ['health_connect_sync_state'] },
  },
  {
    confirm: [],
    where: 'veloq-upload-permission',
    writers: ['src/features/recording/stores/UploadPermissionStore.ts'],
    holds: 'the scopes the previous account granted',
    wiped: { settings: ['veloq-upload-permission'] },
  },

  {
    confirm: ['garminKey'],
    where: 'the Garmin Personal key and the connector choices',
    writers: ['src/features/settings/lib/garminConnector.ts', 'src/shared/app/AuthStore.ts'],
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
    writers: [],
    holds: "the athlete's profile photo, fetched by the core Image component",
    wiped: { imageCache: true },
  },
  // The widget and the launcher.
  {
    confirm: [],
    where: 'widget-snapshot.json, in the App Group on iOS and filesDir on Android, and its .tmp',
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
    writers: ['modules/veloq-widget/android/src/main/java/com/veloq/widget/VeloqWidgetModule.kt'],
    holds: 'the sports most recently recorded',
    wiped: { widget: true },
  },
  {
    confirm: [],
    where: 'the veloq_summary_widget and veloq_insights_widget preference files',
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
    writers: [
      'src/features/settings/lib/notificationService.ts',
      'src/features/recording/lib/liveActivity/restAlert.ts',
      'modules/veloqrs/android/src/main/java/com/veloq/ActivityNotificationPoster.kt',
      'modules/veloqrs/android/src/main/java/com/veloq/ImportService.kt',
      'modules/veloq-widget/ios/VeloqImportTask.swift',
    ],
    holds:
      "ride names, PRs, route pictures, the next set of a strength rest, the athlete id a tap checks, a linked browser asking this phone to open, and an import's progress and outcome counts",
    wiped: { tray: true },
  },
  {
    confirm: [],
    where:
      'the veloq-activity, link wake and veloq-import channels and the background insight task registration',
    writers: [
      'src/features/insights/backgroundInsightTask.ts',
      'src/features/settings/lib/notificationService.ts',
      'modules/veloqrs/android/src/main/java/com/veloq/ActivityNotificationPoster.kt',
      'modules/veloqrs/android/src/main/java/com/veloq/ImportService.kt',
    ],
    holds: 'a channel definition and a task name',
    kept: 'no athlete data',
  },
  {
    confirm: [],
    where: 'the import notification wording in UserDefaults, veloq.import.noticeTexts',
    writers: ['modules/veloq-widget/ios/VeloqImportTask.swift'],
    holds: "the notification texts in the athlete's language, with the counts left as markers",
    kept: 'no athlete data, and the task removes it once the import ends',
  },
  {
    confirm: [],
    where: 'veloq-insight-task-runs in AsyncStorage',
    writers: ['src/features/insights/lib/taskRunLog.ts'],
    holds: 'activity ids and events the background task handled',
    wiped: { storage: ['veloq-insight-task-runs'] },
  },
  {
    confirm: [],
    where: "WorkManager's database: activity-push-<athlete>-<activity> jobs and finished records",
    writers: ['modules/veloqrs/android/src/main/java/com/veloq/ActivityPushWorker.kt'],
    holds: 'the athlete id and an activity id',
    wiped: { pushJobs: true },
  },
  {
    confirm: [],
    where: 'veloq-insights-fingerprint',
    writers: [
      'src/features/insights/lib/fingerprintStore.ts',
      'src/shared/storage/migrateSettingsToSqlite.ts',
    ],
    holds: 'the insight ids the athlete has already been shown',
    wiped: { settings: ['veloq-insights-fingerprint'] },
  },
  {
    confirm: ['notificationChoices'],
    where: 'veloq-notification-preferences',
    writers: ['src/features/settings/stores/NotificationPreferencesStore.ts'],
    holds: 'consent, categories, and the athlete a failed unregister is owed for',
    wiped: { settings: ['veloq-notification-preferences'] },
  },
  {
    confirm: [],
    where: 'veloq-push-token-registered and veloq-push-token-refreshed-at',
    writers: ['src/features/settings/lib/pushTokenRegistration.ts'],
    holds: "the device's push token and when it was refreshed",
    kept: "the device's token, not the athlete's, and the wipe releases its registration on the server",
  },
  {
    confirm: ['notificationChoices'],
    where: 'veloq-notification-prompt-dismissed',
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
    writers: ['src/features/auth/lib/oauth.ts'],
    holds: 'the state and PKCE verifier of a sign-in waiting on the browser',
    kept: 'it holds no athlete data, the callback spends it before the sign-in wipes anything, and it is refused ten minutes after the start',
  },
  {
    confirm: [],
    where: 'intervals_pending_api_key in SecureStore',
    writers: ['src/features/auth/lib/pendingSignIn.ts'],
    holds: 'a key typed offline',
    wiped: { keychain: ['intervals_pending_api_key'] },
  },
  {
    confirm: ['backupSetup'],
    where: 'the WebDAV server, user and password in SecureStore',
    writers: ['src/features/settings/lib/autobackup/webdavConfig.ts'],
    holds: "the athlete's backup server login",
    wiped: {
      keychain: ['veloq-webdav-url', 'veloq-webdav-username', 'veloq-webdav-password'],
    },
  },
  {
    confirm: ['backupSetup'],
    where: 'the backup key entry in SecureStore: data key, wraps and recovery key',
    writers: ['src/features/settings/lib/backupKey.ts'],
    holds: "the key every backup of the athlete's library is sealed under",
    wiped: { keychain: ['backup_key'] },
  },
  {
    confirm: ['backupSetup'],
    where: 'the Google account the Drive carrier writes to, in SecureStore',
    writers: ['src/features/settings/lib/autobackup/googleDriveAccount.ts'],
    holds: "the address of the athlete's Google account",
    wiped: { keychain: ['veloq-google-drive-account'] },
  },
  {
    confirm: ['backupSetup'],
    where:
      "the backup backend, toggle, last run, last failure, the carriers still owed, each destination's last backup, the iCloud Drive switch and the answered notice that backups left iCloud Drive",
    writers: [
      'src/features/settings/lib/autobackup/autoBackup.ts',
      'src/features/settings/lib/owedPackLedger.ts',
    ],
    holds: "where and when the athlete's records were sent",
    wiped: {
      engineSettings: [
        '__backup_backend',
        '__auto_backup_enabled',
        '__last_auto_backup',
        '__last_backup_failure',
        '__backup_owed_carriers',
        '__backup_waiting_on_key',
        '__pack_restore_owed',
        '__last_backup_by_destination',
        '__backup_icloud_enabled',
        '__backup_icloud_notice_answered',
      ],
    },
  },
  {
    confirm: ['backupSetup'],
    where:
      'the backup folder the athlete picked: its tree grant or bookmark, its name, and whether the Android device copy is stopped',
    writers: ['src/shared/native/backupFolder.ts'],
    holds: "where on the athlete's own storage their records are copied",
    wiped: { engineSettings: ['__backup_folder', '__backup_folder_name', '__backup_folder_off'] },
  },
  {
    confirm: ['backupSetup'],
    where:
      'Documents/veloq-ride-packs/, the sealed month packs and manifest staged for the carriers, and the objects each carrier is still owed',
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
      engineSettings: ['__backup_owed_objects'],
    },
  },
  {
    confirm: [],
    where: 'Documents/Veloq in Android shared storage, the device copy of each backup',
    writers: ['src/shared/native/backupFolder.ts'],
    holds: 'record zips, one a run',
    kept: "shared storage is the athlete's own, like a folder they pick, and outlives the app on purpose",
  },
  {
    confirm: [],
    where: 'cached_athlete_id, stored_activity_count and cached_library_id in AsyncStorage',
    writers: ['src/shared/storage/cachedAthleteId.ts'],
    holds: "the athlete id, the size of the library and the library's own id",
    wiped: { storage: ['cached_athlete_id', 'stored_activity_count', 'cached_library_id'] },
  },

  {
    confirm: [],
    where: 'files_source_session in AsyncStorage',
    writers: ['src/shared/storage/filesSession.ts'],
    holds: 'one flag: the athlete chose a library filled from files, with no account',
    kept: 'it is a choice and holds no athlete data; credential removal ends it, which the sign-out that deletes data runs after the wipe',
  },

  // Settings that survive Rust's clear.
  {
    confirm: ['exportPrivacy'],
    where: '__export_home_lat, __export_home_lng and __export_privacy_radius_m',
    writers: ['src/features/settings/components/ExportPrivacyRow.tsx'],
    holds: "the athlete's home coordinates",
    wiped: { engine: 'clear_forgets_the_athletes_home_and_sync_history' },
  },
  {
    confirm: [],
    where: 'oldest_activity_date, activity_year_counts and sync.last_success_at',
    writers: ['src/shared/app/seedDemoEngine.ts'],
    holds: "the span and yearly counts of the athlete's history, and the last sync",
    wiped: { engine: 'clear_forgets_the_athletes_home_and_sync_history' },
  },
  {
    confirm: ['mapChoices'],
    where: '@terrain_camera_overrides, veloq-map-activity-overrides, veloq-track-fetch-dismissed',
    writers: [
      'src/features/maps/lib/storage/terrainCameraOverrides.ts',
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
    writers: ['src/features/maps/lib/storage/mapCameraState.ts'],
    holds: 'where the map was last centred',
    wiped: { settings: ['@map_camera_state'] },
  },
  {
    confirm: ['sensors'],
    where: 'veloq-known-sensors',
    writers: ['src/features/sensors/store.ts', 'src/shared/storage/migrateSettingsToSqlite.ts'],
    holds: 'paired sensor ids and the names they advertise',
    wiped: { settings: ['veloq-known-sensors'] },
  },
  {
    confirm: ['sectionEdits'],
    where: 'the legacy section and route id keys an old build left, and their engine copies',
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
    writers: [],
    holds: 'the times of the most recent insight pushes',
    wiped: { storage: ['veloq-insight-push-history'] },
  },
  {
    confirm: [],
    where: 'veloq-crash-log in AsyncStorage, and the fatal crash file beside it',
    writers: ['src/shared/debug/crashLog.ts'],
    holds: 'error messages and stacks, which can carry a name or an id',
    wiped: { storage: ['veloq-crash-log'], files: ['file:///docs/veloq-fatal-crash.json'] },
  },
  {
    confirm: [],
    where: 'version stamps: section health check, settings store',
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
      'device preferences: units, language, theme, sport, wellness smoothing, dashboard, map, routes, heatmap, tiles, debug, experimental, support, what is new, the tour offer and the sections-changed answer, days of use',
    writers: [
      'src/shared/app/UnitPreferenceStore.ts',
      'src/shared/app/LanguageStore.ts',
      'src/shared/app/ThemeProvider.ts',
      'src/features/fitness/stores/SportPreferenceStore.ts',
      'src/features/fitness/lib/wellnessSmoothingPreference.ts',
      'src/features/maps/stores/HeatmapPreferenceStore.ts',
      'src/features/maps/lib/storage/tileCacheSettings.ts',
      'src/features/routes/stores/RouteSettingsStore.ts',
      'src/features/settings/stores/DebugStore.ts',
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
    writers: [
      'modules/veloq-backup-exclusion/ios/VeloqBackupExclusionModule.swift',
      'src/features/settings/lib/quarantineReport.ts',
    ],
    holds: 'a file attribute',
    kept: 'no data',
  },
  {
    confirm: [],
    where: 'the platform key for a sealed backup, in the synced keychain',
    writers: ['modules/veloq-backup-exclusion/ios/PlatformKeychain.swift'],
    holds: 'a random 32-byte key and no athlete data, which opens a sealed backup',
    kept: 'the wipe leaves the sealed backups it opens in place, and a restore after a wipe opens them without a typed secret',
  },
  {
    confirm: [],
    where: 'the wipe and backup sweep, which name the roots they delete from',
    writers: ['src/shared/storage/gpsStorage.ts', 'src/features/settings/lib/backupCache.ts'],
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
}

/** Whatever of `entry`'s seed is still there. */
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
  ];
}

describe('every place the app writes on the device', () => {
  vaultIt('names every file the write guard counts, and no other', () => {
    const named = new Set(DEVICE_WRITES.flatMap((entry) => entry.writers));
    const counted = Object.keys(deviceWriteSites);

    expect(counted.filter((file) => !named.has(file))).toEqual([]);
    expect([...named].filter((file) => !counted.includes(file))).toEqual([]);
  });

  vaultIt('says of each place whether the wipe takes it, keeps it, or owes it', () => {
    const undecided = DEVICE_WRITES.filter(
      (entry) => [entry.wiped, entry.kept, entry.owed].filter(Boolean).length !== 1
    );
    expect(undecided.map((entry) => entry.where)).toEqual([]);
  });

  vaultIt('puts every line of the confirm on a place the wipe takes or keeps as it says', () => {
    const takenBy = (line: WipeLine) =>
      DEVICE_WRITES.filter((entry) => entry.wiped && entry.confirm.includes(line));
    const keptBy = (line: WipeLine) =>
      DEVICE_WRITES.filter((entry) => entry.kept && entry.confirm.includes(line));

    for (const line of [...wipeLines('returns'), ...wipeLines('deleted')]) {
      expect([line, takenBy(line).length > 0]).toEqual([line, true]);
    }
    for (const line of wipeLines('kept')) {
      expect([line, keptBy(line).length > 0, takenBy(line).length]).toEqual([line, true, 0]);
    }
  });

  vaultIt('says of each place it takes or keeps which line of the confirm names it', () => {
    const misplaced = DEVICE_WRITES.flatMap((entry) =>
      entry.confirm
        .filter((line) =>
          entry.kept ? WIPE_INVENTORY[line] !== 'kept' : WIPE_INVENTORY[line] === 'kept'
        )
        .map((line) => `${entry.where}: ${line}`)
    );
    expect(misplaced).toEqual([]);
  });

  it.each(DEVICE_WRITES.filter((entry) => entry.wiped).map((entry) => [entry.where, entry]))(
    'takes %s',
    async (_where, entry) => {
      await seedAthleteA();
      mockEngine.clear.mockClear();
      mockClearTiles.mockClear();
      seed(entry);

      await wipeLibrary();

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
    expect([...mockFiles.keys()].some((k) => k.includes('recording_backup_athlete-b'))).toBe(false);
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

  it("forgets the units and form denominator lifted off the previous athlete's profile", async () => {
    // The device locale is the mocked en-US, so the locale's answer is imperial
    // and the profile's is metric.
    useUnitPreference.setState({ unitPreference: 'auto' });
    useUnitPreference.getState().setIntervalsPreferences({
      measurementPreference: 'meters',
    });
    useFormPreference.getState().setFormAsPercent(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(resolveIsMetric()).toBe(true);
    expect(mockSettings.get('veloq-resolved-unit-system')).toBe('metric');

    await wipeLibrary();

    expect(useUnitPreference.getState().intervalsPreferences).toBeNull();
    expect(resolveIsMetric()).toBe(false);
    expect(mockSettings.get('veloq-resolved-unit-system')).toBe('imperial');
    expect(useFormPreference.getState().formAsPercent).toBeNull();
    expect(formAsPercent()).toBe(false);
  });

  it('keeps the units the athlete chose on this device', async () => {
    useUnitPreference.setState({ unitPreference: 'metric' });
    useUnitPreference.getState().setIntervalsPreferences({
      measurementPreference: 'feet',
    });

    await wipeLibrary();

    expect(useUnitPreference.getState().unitPreference).toBe('metric');
    expect(resolveIsMetric()).toBe(true);
    useUnitPreference.setState({ unitPreference: 'auto' });
  });
});
