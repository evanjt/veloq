/**
 * Tests for backup/restore functionality.
 *
 * Covers: restoreBackup, and the check and restore of an older database file
 * Bug fixes validated:
 * - version === undefined conflated with version > BACKUP_VERSION
 * - Missing startIndex < endIndex validation
 */

import { reconcilePushRegistrationAfterRestore } from '@/features/settings/lib/notifications/reconcilePushRegistration';
import {
  RecoveryKeyNotSavedError,
  SEAL_WITHHELD,
  setBackupSealSource,
} from '@/features/settings/lib/backup/backupSeal';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Alert } from 'react-native';

import { adoptStoredDetectionSwitch } from '@/features/routes';

import {
  FOREGROUND_BACKUP_TIMEOUT_MS,
  SignInRequiredError,
  checkRecordBackup,
  convertLegacyBackupToRecord,
  discardRecordImport,
  discardUnplacedRecords,
  exportRecordBackup,
  forgetPendingRecordExport,
  restoreRecordBackup,
  restoreBackup,
  resumeRecordImport,
} from '@/features/settings/lib/backup/backup';
import { checkBackupFile } from '@/features/settings/lib/backup/checkedRestore';
import { RestoreRefusedError, restoreRefusal } from '@/features/settings/lib/backup/restoreRefusal';
import * as FileSystem from 'expo-file-system/legacy';
import { getSetting, setSetting, removeSetting } from '@/shared/storage';
import { requestDeviceApproval } from '@/features/settings/lib/deviceApproval';
import { shareExistingFile } from '@/shared/native/shareFile';
import { initialiseUnitPreference } from '@/shared/app/UnitPreferenceStore';
import { queryClient } from '@/shared/query/QueryProvider';

// The maps barrel reaches the engine binding, which registers a TurboModule at
// import time, so the graph this renders cannot load without the stub.
jest.mock('@/features/settings/lib/deviceApproval', () => ({
  requestDeviceApproval: jest.fn(async () => ({})),
}));
jest.mock('veloqrs', () => require('@/__tests__/__shared__/veloqrsStub'));
/** What the engine's archive import answers for a record it restored and rides it stored. */
function imported(
  record: object,
  rides = { stored: 0, skipped: 0, refused: 0 },
  ridesError?: string
) {
  return {
    ridesError,
    form: 2,
    record,
    ridesStored: rides.stored,
    ridesSkipped: rides.skipped,
    ridesRefused: rides.refused,
    jobStarted: false,
  };
}

// Mock the route engine
const mockEngine = {
  getAllSectionNames: jest.fn().mockReturnValue({}),
  // Coordinate-encoded; the `decodeCoords` mock above reads the points back out.
  getGpsTrack: jest.fn().mockReturnValue({ points: [] }),
  createSectionFromIndices: jest.fn().mockReturnValue('section-1'),
  setSectionName: jest.fn(),
  setRouteName: jest.fn(),
  deleteSection: jest.fn(),
  destroyEngine: jest.fn(),
  getActivityCount: jest.fn().mockReturnValue(0),
  getStats: jest.fn().mockReturnValue({ activityCount: 0, libraryCount: 100 }),
  notifyAll: jest.fn(),
  getSetting: jest.fn().mockReturnValue(null),
  setSetting: jest.fn(),
  runRecordBackup: jest.fn().mockResolvedValue(undefined),
  runLibraryExport: jest.fn().mockResolvedValue({}),
  checkRecordZip: jest.fn().mockResolvedValue({}),
  checkRecordZipWithPlatformKey: jest.fn().mockResolvedValue({}),
  sealedKeyId: jest.fn().mockResolvedValue(undefined),
  importArchiveWithPlatformKey: jest.fn(),
  importArchive: jest.fn().mockResolvedValue(
    imported({
      placed: 2,
      unplaced: 1,
      missingActivityIds: [],
      notRestored: 0,
      namesNotRestored: 0,
    })
  ),
  restoreRecordJson: jest.fn().mockResolvedValue({
    placed: 2,
    unplaced: 1,
    missingActivityIds: [],
    notRestored: 0,
    namesNotRestored: 0,
  }),
  getUnplacedBackupRecords: jest.fn().mockResolvedValue([]),
  discardRecordImport: jest.fn().mockResolvedValue(undefined),
  discardUnplacedBackupRecords: jest.fn().mockResolvedValue(undefined),
  syncNow: jest.fn().mockReturnValue(0),
};
const mockEngineState = { ready: true, reader: true };

const mockNativeModule = {
  convertLegacyDatabaseToRecordBackup: jest.fn().mockResolvedValue(undefined),
  engine: { initWithPath: jest.fn() },
};

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/veloqrsStub').withOverrides({
    settings: require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
      require('@/shared/native/engine').getEngine()
    ).settings,
    sync: { syncNow: (force: boolean) => mockEngine.syncNow(force) },
    decodeCoords: (buf: ArrayBuffer) =>
      (buf as unknown as { points?: { latitude: number; longitude: number }[] }).points ?? [],
  })
);
jest.mock('@/shared/native/engine', () => ({
  getEngine: () => mockEngine,
  getRouteDbPath: () => '/data/veloq.db',
  getNativeModule: () => (mockEngineState.reader ? mockNativeModule : null),
  isEngineReady: () => mockEngineState.ready,
}));

jest.mock('expo-file-system/legacy', () => ({
  ...jest.requireActual('expo-file-system/legacy'),
  cacheDirectory: 'file:///cache/',
  documentDirectory: 'file:///documents/',
  getInfoAsync: jest.fn().mockResolvedValue({ exists: true, size: 1024 }),
  copyAsync: jest.fn().mockResolvedValue(undefined),
  deleteAsync: jest.fn().mockResolvedValue(undefined),
  readDirectoryAsync: jest.fn().mockResolvedValue([]),
}));

const mockPlatformKeys = new Map<string, string>();
jest.mock('@/features/settings/lib/platformKey', () => {
  const actual = jest.requireActual('@/features/settings/lib/platformKey');
  return {
    ...actual,
    platformKey: actual.createPlatformKeyOwner(
      {
        isAvailable: async () => true,
        read: async (id: string) => mockPlatformKeys.get(id) ?? null,
        write: async (id: string, hex: string) => {
          mockPlatformKeys.set(id, hex);
          return true;
        },
        remove: async (id: string) => {
          mockPlatformKeys.delete(id);
        },
      },
      (length: number) => new Uint8Array(length)
    ),
  };
});

const mockTypedKey = jest.fn<string | null, []>();
jest.mock('@/features/settings/lib/backup/recoveryKeySheet', () => ({
  askRecoveryKey: async (attempt: (typed: string) => Promise<boolean>) => {
    const typed = mockTypedKey();
    return typed === null ? false : attempt(typed);
  },
}));

jest.mock('@/shared/query/QueryProvider', () => ({
  queryClient: { invalidateQueries: jest.fn() },
}));

jest.mock('@/shared/app/AuthStore', () => ({
  useAuthStore: { getState: () => ({ athleteId: 'athlete-1' }) },
}));

jest.mock('@/shared/native/shareFile', () => ({
  shareFile: jest.fn().mockResolvedValue(undefined),
  shareExistingFile: jest.fn().mockResolvedValue(undefined),
  sweepStaleExports: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('@/shared/app/ThemeProvider', () => ({
  initialiseTheme: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('@/shared/app/LanguageStore', () => ({
  initialiseLanguage: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('@/shared/app/UnitPreferenceStore', () => ({
  initialiseUnitPreference: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('@/features/fitness/stores', () => ({
  initialiseSportPreference: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('@/features/settings/stores/summaryCardPreferences', () => ({
  initialiseDashboardPreferences: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('@/features/insights/store', () => ({
  initialiseInsightsStore: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('@/features/maps/lib/storage/tileCacheSettings', () => ({
  initialiseTileCacheSettings: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('@/features/recording/stores/RecordingPreferencesStore', () => ({
  initialiseRecordingPreferences: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('@/features/settings/stores/DebugStore', () => ({
  initialiseDebugStore: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('@/features/settings/stores/NotificationPreferencesStore', () => ({
  initialiseNotificationPreferences: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('@/features/settings/lib/notifications/reconcilePushRegistration', () => ({
  reconcilePushRegistrationAfterRestore: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('@/features/settings/stores/NotificationPromptStore', () => ({
  initialiseNotificationPrompt: jest.fn().mockResolvedValue(undefined),
  useNotificationPrompt: { getState: () => ({ reset: jest.fn() }) },
}));
jest.mock('@/features/routes', () => ({
  initialiseRouteSettings: jest.fn(() =>
    jest.requireActual('@/features/routes/stores/RouteSettingsStore').initialiseRouteSettings()
  ),
  adoptStoredDetectionSwitch: jest.fn(() =>
    jest.requireActual('@/features/routes/stores/RouteSettingsStore').adoptStoredDetectionSwitch()
  ),
}));
jest.mock('@/shared/app/SupportStore', () => ({
  initialiseSupportStore: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('@/features/settings/stores/WhatsNewStore', () => ({
  initialiseWhatsNewStore: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('@/features/maps/lib/storage/mapCameraState', () => ({
  reloadMapCameraState: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('@/shared/storage', () => ({
  getSetting: jest.fn().mockImplementation((key: string) => {
    const AsyncStorage = require('@react-native-async-storage/async-storage');
    return AsyncStorage.getItem(key);
  }),
  setSetting: jest.fn().mockImplementation(async (key: string, value: string) => {
    const AsyncStorage = require('@react-native-async-storage/async-storage');
    await AsyncStorage.setItem(key, value);
  }),
  removeSetting: jest.fn().mockResolvedValue(undefined),
  rememberStoredActivityCount: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('@/features/maps/lib/storage/terrainCameraOverrides', () => ({
  reloadCameraOverrides: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('expo-constants', () => ({
  ...jest.requireActual('expo-constants'),
  __esModule: true,
  default: { expoConfig: { version: '0.3.0' } },
}));

function makeValidBackup(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    version: 2,
    exportedAt: '2026-01-01T00:00:00.000Z',
    appVersion: '0.3.0',
    customSections: [],
    sectionNames: {},
    routeNames: {},
    preferences: {},
    ...overrides,
  });
}

const mockSettings = new Map<string, string>();

beforeEach(() => {
  jest.restoreAllMocks();
  jest.clearAllMocks();
  mockSettings.clear();
  mockPlatformKeys.clear();
  mockEngine.sealedKeyId.mockResolvedValue(undefined);
  mockEngineState.ready = true;
  mockEngineState.reader = true;
  mockEngine.getActivityCount.mockReturnValue(0);
  mockEngine.getStats.mockReturnValue({ activityCount: 0, libraryCount: 100 });
  jest.spyOn(Alert, 'alert').mockImplementation((_title, _body, buttons) => {
    buttons?.find((button) => button.style === 'destructive')?.onPress?.();
  });
  // Reset engine mocks to defaults
  mockEngine.getAllSectionNames.mockReturnValue({});
  mockEngine.getGpsTrack.mockReturnValue({ points: [] });
  mockEngine.getSetting.mockReturnValue(null);
  mockEngine.createSectionFromIndices.mockReturnValue('section-1');
  mockEngine.setSectionName.mockImplementation(() => {});
  mockEngine.setRouteName.mockImplementation(() => {});
  mockEngine.setSectionName.mockClear();
  mockEngine.setRouteName.mockClear();
  mockEngine.syncNow.mockReset().mockReturnValue(0);
  (AsyncStorage.getItem as jest.Mock).mockImplementation(
    async (key: string) => mockSettings.get(key) ?? null
  );
  (AsyncStorage.setItem as jest.Mock).mockImplementation(async (key: string, value: string) => {
    mockSettings.set(key, value);
  });
  (getSetting as jest.Mock).mockImplementation(
    async (key: string) => mockSettings.get(key) ?? null
  );
  (setSetting as jest.Mock).mockImplementation(async (key: string, value: string) => {
    await AsyncStorage.setItem(key, value);
  });
  (removeSetting as jest.Mock).mockResolvedValue(undefined);
  (FileSystem.getInfoAsync as jest.Mock)
    .mockReset()
    .mockResolvedValue({ exists: true, size: 1024 });
});

describe('record backup export', () => {
  const seal = { kind: 'platform' } as never;

  afterEach(() => setBackupSealSource(null));

  it('writes the encrypted form under the saved key and shares that file', async () => {
    setBackupSealSource(async () => seal);
    await exportRecordBackup('encrypted');

    const [path, options, sealed] = mockEngine.runLibraryExport.mock.calls[0];
    expect(path).toMatch(/^\/cache\/.*veloq-export-.*\.sealed\.zip$/);
    expect(options).toBe('encrypted');
    expect(sealed).toBe(seal);
    expect(shareExistingFile).toHaveBeenCalledWith(`file://${path}`, 'zip', { anchor: undefined });
  });

  it('writes the decrypted form with no seal, and needs no recovery key', async () => {
    setBackupSealSource(async () => SEAL_WITHHELD);
    await exportRecordBackup('decrypted');

    const [path, options, sealed] = mockEngine.runLibraryExport.mock.calls[0];
    expect(path).toMatch(/^\/cache\/.*veloq-export-[^/]*(?<!\.sealed)\.zip$/);
    expect(options).toBe('decrypted');
    expect(sealed).toBeUndefined();
    expect(shareExistingFile).toHaveBeenCalledWith(`file://${path}`, 'zip', { anchor: undefined });
  });

  it('asks the device lock before the decrypted form, and writes nothing when it refuses', async () => {
    jest.mocked(requestDeviceApproval).mockResolvedValueOnce(null);
    await expect(exportRecordBackup('decrypted')).resolves.toBe('not-approved');
    expect(requestDeviceApproval).toHaveBeenCalledWith('decryptedExport');
    expect(mockEngine.runLibraryExport).not.toHaveBeenCalled();
    expect(shareExistingFile).not.toHaveBeenCalled();
  });

  it('asks the device lock nothing for the encrypted form', async () => {
    setBackupSealSource(async () => seal);
    await exportRecordBackup('encrypted');
    expect(requestDeviceApproval).not.toHaveBeenCalled();
  });

  it('does not share a failed write, and a second tap can retry', async () => {
    setBackupSealSource(async () => seal);
    mockEngine.runLibraryExport.mockRejectedValueOnce(new Error('disk full'));
    await expect(exportRecordBackup('encrypted')).rejects.toThrow('disk full');
    expect(shareExistingFile).not.toHaveBeenCalled();

    await exportRecordBackup('encrypted');
    expect(mockEngine.runLibraryExport).toHaveBeenCalledTimes(2);
    expect(shareExistingFile).toHaveBeenCalledTimes(1);
  });

  it('writes and shares nothing encrypted while the recovery key is not saved', async () => {
    setBackupSealSource(async () => SEAL_WITHHELD);
    await expect(exportRecordBackup('encrypted')).rejects.toBeInstanceOf(RecoveryKeyNotSavedError);
    expect(mockEngine.runLibraryExport).not.toHaveBeenCalled();
    expect(shareExistingFile).not.toHaveBeenCalled();
  });

  describe('while a lapsed export still owes its file', () => {
    afterEach(() => forgetPendingRecordExport());

    it.each([
      { lapsed: 'decrypted', asked: 'encrypted' },
      { lapsed: 'encrypted', asked: 'decrypted' },
    ] as const)(
      'answers busy to a request for the $asked form, sharing nothing, then shares the $lapsed file',
      async ({ lapsed, asked }) => {
        setBackupSealSource(async () => seal);
        let finishWrite: () => void = () => {};
        mockEngine.runLibraryExport.mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              finishWrite = () => resolve({});
            })
        );

        jest.useFakeTimers();
        try {
          const lapsing = exportRecordBackup(lapsed);
          await jest.advanceTimersByTimeAsync(FOREGROUND_BACKUP_TIMEOUT_MS + 2_000);
          expect(await lapsing).toBe('still-running');

          finishWrite();
          await jest.advanceTimersByTimeAsync(1_000);

          await expect(exportRecordBackup(asked)).resolves.toBe('busy');
          expect(shareExistingFile).not.toHaveBeenCalled();

          await expect(exportRecordBackup(lapsed)).resolves.toBe('complete');
          expect(shareExistingFile).toHaveBeenCalledTimes(1);
        } finally {
          jest.useRealTimers();
        }
      }
    );
  });
});

describe('record backup import', () => {
  it('invalidates cached reads after an offline restore', async () => {
    await restoreRecordBackup('content://picked/backup.zip');

    expect(mockEngine.syncNow).not.toHaveBeenCalled();
    expect(queryClient.invalidateQueries).toHaveBeenCalledWith();
  });

  it.each([
    [true, false],
    [false, true],
  ])(
    'replaces stale notification preferences from %s to %s after restoring a record',
    async (before, after) => {
      const key = 'veloq-notification-preferences';
      const restored = JSON.stringify({ enabled: after, privacyAccepted: true });
      await AsyncStorage.setItem(key, JSON.stringify({ enabled: before, privacyAccepted: true }));
      mockEngine.getSetting.mockImplementation((setting: string) =>
        setting === key ? restored : null
      );

      await restoreRecordBackup('content://picked/backup.zip');

      expect(await AsyncStorage.getItem(key)).toBe(restored);
    }
  );

  it('adopts the restored detection switch after restoring a record zip', async () => {
    await restoreRecordBackup('content://picked/backup.zip');
    expect(adoptStoredDetectionSwitch).toHaveBeenCalledTimes(1);
  });

  it('reconciles the push registration with the restored notification switch', async () => {
    await restoreRecordBackup('content://picked/backup.zip');
    expect(reconcilePushRegistrationAfterRestore).toHaveBeenCalledTimes(1);
  });

  it('mirrors restored preferences for the next signed-out launch', async () => {
    mockEngine.getSetting.mockImplementation((key: string) =>
      key === 'veloq-theme-preference' ? 'dark' : undefined
    );
    await restoreRecordBackup('content://picked/backup.zip');
    expect(AsyncStorage.setItem).toHaveBeenCalledWith('veloq-theme-preference', 'dark');
  });

  describe('a sealed file', () => {
    const keyId = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]).buffer;
    const result = {
      placed: 2,
      unplaced: 0,
      missingActivityIds: [],
      notRestored: 0,
      namesNotRestored: 0,
    };

    it('restores with the held platform key and no typed secret', async () => {
      mockPlatformKeys.set('0102030405060708', '07'.repeat(32));
      mockEngine.sealedKeyId.mockResolvedValue(keyId);
      mockEngine.importArchiveWithPlatformKey.mockResolvedValue(imported(result));

      await expect(restoreRecordBackup('content://picked/backup.sealed')).resolves.toEqual({
        ...result,
        recoveryKey: 'platform',
      });

      const [, key] = mockEngine.importArchiveWithPlatformKey.mock.calls[0];
      expect(Array.from(new Uint8Array(key as ArrayBuffer))).toEqual(Array(32).fill(7));
      expect(mockEngine.importArchive).not.toHaveBeenCalled();
    });

    it('checks with the held platform key too', async () => {
      mockPlatformKeys.set('0102030405060708', '07'.repeat(32));
      mockEngine.sealedKeyId.mockResolvedValue(keyId);

      await checkRecordBackup('content://picked/backup.sealed');

      expect(mockEngine.checkRecordZipWithPlatformKey).toHaveBeenCalledTimes(1);
      expect(mockEngine.checkRecordZip).not.toHaveBeenCalled();
    });

    it('opens with the typed recovery key when no platform key is held or the held one opens nothing', async () => {
      mockTypedKey.mockReturnValue('abcd efgh');
      mockEngine.sealedKeyId.mockResolvedValue(keyId);
      await restoreRecordBackup('content://picked/backup.sealed');
      expect(mockEngine.importArchiveWithPlatformKey).not.toHaveBeenCalled();
      expect(mockEngine.importArchive).toHaveBeenCalledTimes(1);
      const [, secret] = mockEngine.importArchive.mock.calls[0];
      expect(new TextDecoder().decode(secret as ArrayBuffer)).toBe('abcd efgh');

      mockPlatformKeys.set('0102030405060708', '07'.repeat(32));
      mockEngine.importArchiveWithPlatformKey.mockRejectedValueOnce(
        Object.assign(new Error('VeloqError.Database'), {
          tag: 'Database',
          inner: { msg: 'The secret does not open this backup' },
        })
      );
      await restoreRecordBackup('content://picked/backup.sealed');
      expect(mockEngine.importArchive).toHaveBeenCalledTimes(2);
    });

    it('refuses the restore when the athlete cancels the recovery key', async () => {
      mockTypedKey.mockReturnValue(null);
      mockEngine.sealedKeyId.mockResolvedValue(new Uint8Array(8).fill(9).buffer);
      await expect(restoreRecordBackup('content://picked/backup.sealed')).rejects.toMatchObject({
        refusal: 'recoveryKeyNeeded',
      });
      expect(mockEngine.importArchive).not.toHaveBeenCalled();
    });

    it('does not look for a key for a plain zip', async () => {
      mockPlatformKeys.set('0102030405060708', '07'.repeat(32));
      await restoreRecordBackup('content://picked/backup.zip');
      expect(mockEngine.importArchiveWithPlatformKey).not.toHaveBeenCalled();
      expect(mockEngine.importArchive).toHaveBeenCalledTimes(1);
    });
  });

  it('hands owed source activities to a sync rather than holding the import on them', async () => {
    mockEngine.importArchive.mockResolvedValueOnce(
      imported({ placed: 2, unplaced: 1, missingActivityIds: ['old-ride'] })
    );

    const result = await restoreRecordBackup('content://picked/backup.zip');

    expect(mockEngine.syncNow).toHaveBeenCalledTimes(1);
    expect(mockEngine.syncNow).toHaveBeenCalledWith(false);
    expect(result).toEqual({ placed: 2, unplaced: 1, missingActivityIds: ['old-ride'] });
  });

  it('refuses a zip the engine took for recordings, which the file import reads', async () => {
    mockEngine.importArchive.mockResolvedValueOnce({
      form: 1,
      record: undefined,
      ridesStored: 0,
      ridesSkipped: 0,
      ridesRefused: 0,
      jobStarted: true,
    });

    await expect(restoreRecordBackup('content://picked/rides.zip')).rejects.toMatchObject({
      refusal: 'failed',
    });
  });

  it('carries the count of items the engine could not read into the outcome', async () => {
    mockEngine.importArchive.mockResolvedValueOnce(
      imported(
        { placed: 1, unplaced: 0, missingActivityIds: [] },
        { stored: 3, skipped: 0, refused: 2 }
      )
    );

    const result = await restoreRecordBackup('content://picked/export.zip');

    expect(result.ridesRefused).toBe(2);
    expect(result.activitiesStopped).toBeUndefined();
  });

  it('answers with the record and settles when storing activities fails after it committed', async () => {
    mockEngine.importArchive.mockResolvedValueOnce(
      imported(
        { placed: 4, unplaced: 0, missingActivityIds: [] },
        { stored: 1, skipped: 0, refused: 0 },
        'The phone storage is full'
      )
    );
    (queryClient.invalidateQueries as jest.Mock).mockClear();

    const result = await restoreRecordBackup('content://picked/export.zip');

    expect(result.placed).toBe(4);
    expect(result.activitiesStopped).toBe(true);
    expect(queryClient.invalidateQueries).toHaveBeenCalledWith();
  });

  it('asks the engine for the rides of an export as well as its record', async () => {
    mockEngine.importArchive.mockResolvedValueOnce(
      imported(
        { placed: 1, unplaced: 0, missingActivityIds: [] },
        { stored: 2, skipped: 0, refused: 0 }
      )
    );

    await restoreRecordBackup('content://picked/export.zip');

    expect(mockEngine.importArchive).toHaveBeenCalledTimes(1);
    expect(mockEngine.importArchive).toHaveBeenCalledWith(expect.any(String), undefined);
  });

  it('starts no sync when the record owes no activity', async () => {
    await restoreRecordBackup('content://picked/backup.zip');

    expect(mockEngine.syncNow).not.toHaveBeenCalled();
  });

  it('keeps the import when a sync cannot start, since the next sync resumes the fetch', async () => {
    mockEngine.importArchive.mockResolvedValueOnce(
      imported({ placed: 0, unplaced: 1, missingActivityIds: ['old-ride'] })
    );
    mockEngine.syncNow.mockImplementationOnce(() => {
      throw new Error('Credentials unavailable');
    });

    await expect(restoreRecordBackup('content://picked/backup.zip')).resolves.toEqual({
      placed: 0,
      unplaced: 1,
      missingActivityIds: ['old-ride'],
    });
  });

  it('copies a picked zip before restoring and removes the temporary copy', async () => {
    const result = await restoreRecordBackup('content://picked/backup.zip');

    const destination = (FileSystem.copyAsync as jest.Mock).mock.calls[0][0].to as string;
    expect(destination).toMatch(/^file:\/\/\/cache\/.*\.zip$/);
    expect(mockEngine.importArchive).toHaveBeenCalledWith(destination.slice(7), undefined);
    expect(FileSystem.deleteAsync).toHaveBeenCalledWith(destination, { idempotent: true });
    expect(result).toMatchObject({ placed: 2, unplaced: 1 });
  });

  it('refuses an empty file before the engine writes anything', async () => {
    (FileSystem.getInfoAsync as jest.Mock).mockResolvedValueOnce({ exists: true, size: 0 });

    await expect(restoreRecordBackup('content://picked/empty.zip')).rejects.toThrow('empty');
    expect(mockEngine.importArchive).not.toHaveBeenCalled();
  });

  it('cleans up after a failed validation and permits a second import', async () => {
    mockEngine.importArchive.mockRejectedValueOnce(new Error('newer version'));
    await expect(restoreRecordBackup('content://picked/new.zip')).rejects.toThrow('newer version');
    expect(FileSystem.deleteAsync).toHaveBeenCalledTimes(1);

    await expect(restoreRecordBackup('content://picked/good.zip')).resolves.toMatchObject({
      placed: 2,
    });
    expect(mockEngine.importArchive).toHaveBeenCalledTimes(2);
  });
});

describe('legacy database conversion', () => {
  /** What checking and then restoring an older database file refuses with, or null once it is in. */
  async function refusalOf(uri: string): Promise<string | null> {
    try {
      const checked = await checkBackupFile(uri, uri);
      await checked.restore();
      await checked.release();
      return null;
    } catch (error) {
      return restoreRefusal(error);
    }
  }

  it('invalidates cached reads after a converted record is placed', async () => {
    const checked = await checkBackupFile('content://picked/old.veloqdb', 'old.veloqdb');
    await checked.restore();

    expect(queryClient.invalidateQueries).toHaveBeenCalledWith();
  });

  it('checks the converted record, then restores it through the record path without replacing the live library', async () => {
    const checked = await checkBackupFile('content://picked/old.veloqdb', 'old.veloqdb');

    expect(mockNativeModule.convertLegacyDatabaseToRecordBackup).toHaveBeenCalledTimes(1);
    expect(mockEngine.checkRecordZip).toHaveBeenCalledTimes(1);
    expect(mockEngine.importArchive).not.toHaveBeenCalled();

    const restored = await checked.restore();
    await checked.release();

    const [, recordPath] = mockNativeModule.convertLegacyDatabaseToRecordBackup.mock.calls[0];
    expect(mockEngine.checkRecordZip).toHaveBeenCalledWith(recordPath, undefined);
    expect(mockEngine.importArchive).toHaveBeenCalledTimes(1);
    expect(mockEngine.destroyEngine).not.toHaveBeenCalled();
    expect(restored).toMatchObject({ unplaced: 1 });
    expect(FileSystem.deleteAsync).toHaveBeenCalledWith(`file://${recordPath}`, {
      idempotent: true,
    });
  });

  it('names an empty or missing file by reason, not by an English sentence', async () => {
    (FileSystem.getInfoAsync as jest.Mock).mockResolvedValueOnce({ exists: true, size: 0 });

    expect(await refusalOf('content://picked/empty.veloqdb')).toBe('missing');
    expect(mockNativeModule.convertLegacyDatabaseToRecordBackup).not.toHaveBeenCalled();
  });

  it('refuses a converted record for another account at the check, before anything is restored', async () => {
    mockEngine.checkRecordZip.mockRejectedValueOnce(new Error('Record belongs to another athlete'));

    expect(await refusalOf('content://picked/other.veloqdb')).toBe('differentAccount');
    expect(mockEngine.importArchive).not.toHaveBeenCalled();
    expect(mockEngine.destroyEngine).not.toHaveBeenCalled();
  });

  it('names a converter or engine failure by refusal, not by its English', async () => {
    mockEngine.importArchive.mockRejectedValueOnce(
      Object.assign(new Error('Database error: disk I/O error'), { tag: 'Database' })
    );

    expect(await refusalOf('content://picked/broken.veloqdb')).toBe('failed');
  });

  it('names a missing reader by refusal', async () => {
    mockEngineState.reader = false;

    expect(await refusalOf('content://picked/old.veloqdb')).toBe('unavailable');
  });
});

describe('record zip refusals', () => {
  it('refuses an empty zip as missing rather than with an English sentence', async () => {
    (FileSystem.getInfoAsync as jest.Mock).mockResolvedValueOnce({ exists: true, size: 0 });

    const refused = restoreRecordBackup('content://picked/empty.zip');

    await expect(refused).rejects.toBeInstanceOf(RestoreRefusedError);
    await expect(refused).rejects.toMatchObject({ refusal: 'missing' });
    expect(mockEngine.importArchive).not.toHaveBeenCalled();
  });
});

describe('legacy JSON record import', () => {
  it('mirrors restored notification preferences after converting a legacy record', async () => {
    const key = 'veloq-notification-preferences';
    const restored = JSON.stringify({ enabled: false, privacyAccepted: true });
    await AsyncStorage.setItem(key, JSON.stringify({ enabled: true, privacyAccepted: true }));
    mockEngine.getSetting.mockImplementation((setting: string) =>
      setting === key ? restored : null
    );

    await restoreBackup(makeValidBackup());

    expect(await AsyncStorage.getItem(key)).toBe(restored);
  });

  it('asks a sync for a custom section source outside the sync window', async () => {
    mockEngine.restoreRecordJson.mockResolvedValueOnce({
      placed: 0,
      unplaced: 1,
      missingActivityIds: ['old-ride'],
      notRestored: 0,
      namesNotRestored: 0,
    });

    const result = await restoreBackup(
      makeValidBackup({
        customSections: [
          {
            name: 'Hill',
            sportType: 'Ride',
            sourceActivityId: 'old-ride',
            startIndex: 2,
            endIndex: 8,
          },
        ],
      })
    );

    expect(mockEngine.syncNow).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ unplacedCount: 1 });
  });

  it.each([1, 2])('routes readable version %i through record restore', async (version) => {
    const json = makeValidBackup({
      version,
      customSections: [
        { name: 'Hill', sportType: 'Ride', sourceActivityId: 'ride-1', startIndex: 2, endIndex: 8 },
      ],
    });

    const result = await restoreBackup(json);

    expect(mockEngine.restoreRecordJson).toHaveBeenCalledWith(
      expect.stringContaining('"rep_activity_id":"ride-1"')
    );
    expect(mockEngine.createSectionFromIndices).not.toHaveBeenCalled();
    expect(result).toMatchObject({ unplacedCount: 1 });
  });

  it('carries what the restore gave up on to the notice', async () => {
    mockEngine.restoreRecordJson.mockResolvedValueOnce({
      placed: 26,
      unplaced: 0,
      missingActivityIds: [],
      notRestored: 3,
      namesNotRestored: 19,
    });

    const result = await restoreBackup(makeValidBackup());

    expect(result).toMatchObject({ drops: { notRestored: 3, namesNotRestored: 19 } });
  });

  it('does not write malformed or newer decisions', async () => {
    await expect(restoreBackup(makeValidBackup({ version: 3 }))).rejects.toThrow(
      'Unsupported backup version'
    );
    await expect(restoreBackup(makeValidBackup({ customSections: [{}] }))).rejects.toThrow(
      'Corrupt backup'
    );
    expect(mockEngine.restoreRecordJson).not.toHaveBeenCalled();
  });
});

describe('legacy JSON signed-out import', () => {
  it('validates first, then asks for sign-in without writing', async () => {
    mockEngineState.ready = false;
    const result = await restoreBackup(
      makeValidBackup({
        customSections: [
          {
            name: 'Hill',
            sportType: 'Ride',
            sourceActivityId: 'ride-1',
            startIndex: 2,
            endIndex: 8,
          },
        ],
      })
    );
    expect(result).toEqual({ refusal: 'signInRequired' });
    expect(mockEngine.restoreRecordJson).not.toHaveBeenCalled();
  });

  it('passes the same record to the engine on repeated import', async () => {
    const json = makeValidBackup({ routeNames: { route: 'Loop' } });
    await restoreBackup(json);
    await restoreBackup(json);
    expect(mockEngine.restoreRecordJson).toHaveBeenCalledTimes(2);
    expect(mockEngine.restoreRecordJson.mock.calls[1][0]).toBe(
      mockEngine.restoreRecordJson.mock.calls[0][0]
    );
  });
});

const PAUSED = [{ kind: 'import', name: null, reason: 'import_paused' }];

describe('record zip and .veloqdb signed-out import', () => {
  beforeEach(() => {
    mockEngineState.ready = false;
  });

  function expectNothingTouched() {
    expect(mockEngine.importArchive).not.toHaveBeenCalled();
    expect(mockEngine.restoreRecordJson).not.toHaveBeenCalled();
    expect(mockNativeModule.convertLegacyDatabaseToRecordBackup).not.toHaveBeenCalled();
    expect(FileSystem.copyAsync).not.toHaveBeenCalled();
  }

  it('refuses a record zip with the sign-in prompt', async () => {
    await expect(restoreRecordBackup('content://picked/backup.zip')).rejects.toMatchObject({
      refusal: 'signInRequired',
    });
    expectNothingTouched();
  });

  it('refuses a check of a record zip before the engine is asked', async () => {
    await expect(checkRecordBackup('content://picked/backup.zip')).rejects.toBeInstanceOf(
      SignInRequiredError
    );
    expect(mockEngine.checkRecordZip).not.toHaveBeenCalled();
  });

  it('refuses a .veloqdb as sign-in required, not as a raw engine error', async () => {
    await expect(
      checkBackupFile('content://picked/old.veloqdb', 'old.veloqdb')
    ).rejects.toMatchObject({ refusal: 'signInRequired' });
    expectNothingTouched();
  });
});

describe('paused record import', () => {
  it('invalidates cached reads after a paused import is placed', async () => {
    mockEngine.getUnplacedBackupRecords.mockResolvedValueOnce(PAUSED);
    await resumeRecordImport();

    expect(queryClient.invalidateQueries).toHaveBeenCalledWith();
  });

  it('adopts the restored detection switch when placing a paused import', async () => {
    mockEngine.getUnplacedBackupRecords.mockResolvedValueOnce(PAUSED);
    await resumeRecordImport();
    expect(adoptStoredDetectionSwitch).toHaveBeenCalledTimes(1);
  });

  it('mirrors notification preferences when placing a paused import', async () => {
    const key = 'veloq-notification-preferences';
    const restored = JSON.stringify({ enabled: false, privacyAccepted: true });
    await AsyncStorage.setItem(key, JSON.stringify({ enabled: true, privacyAccepted: true }));
    mockEngine.getSetting.mockImplementation((setting: string) =>
      setting === key ? restored : null
    );
    mockEngine.getUnplacedBackupRecords.mockResolvedValueOnce(PAUSED);

    await resumeRecordImport();

    expect(await AsyncStorage.getItem(key)).toBe(restored);
  });

  it('writes nothing when no import is paused', async () => {
    mockEngine.getUnplacedBackupRecords.mockResolvedValueOnce([
      { kind: 'section_pins', name: 'Hill', reason: 'activity_pending' },
    ]);
    await expect(resumeRecordImport()).resolves.toBeNull();
    expect(mockEngine.restoreRecordJson).not.toHaveBeenCalled();
    expect(mockEngine.syncNow).not.toHaveBeenCalled();
  });

  it('places the paused import and hands its missing activities to the sync', async () => {
    mockEngine.getUnplacedBackupRecords.mockResolvedValueOnce(PAUSED);
    mockEngine.restoreRecordJson.mockResolvedValueOnce({
      placed: 3,
      unplaced: 1,
      missingActivityIds: ['old-ride'],
    });

    await expect(resumeRecordImport()).resolves.toEqual({
      placed: 3,
      unplaced: 1,
      missingActivityIds: ['old-ride'],
    });
    expect(JSON.parse(mockEngine.restoreRecordJson.mock.calls[0][0])).toEqual({
      version: 1,
      athlete_id: null,
      entries: [],
    });
    expect(mockEngine.syncNow).toHaveBeenCalledTimes(1);
  });

  it('reloads the in-memory settings once the import is placed, and only then', async () => {
    await resumeRecordImport();
    expect(initialiseUnitPreference).not.toHaveBeenCalled();

    mockEngine.getUnplacedBackupRecords.mockResolvedValueOnce(PAUSED);
    await resumeRecordImport();
    expect(initialiseUnitPreference).toHaveBeenCalledTimes(1);
  });

  it('leaves a closed engine alone', async () => {
    mockEngineState.ready = false;
    await expect(resumeRecordImport()).resolves.toBeNull();
    expect(mockEngine.getUnplacedBackupRecords).not.toHaveBeenCalled();
    expect(mockEngine.restoreRecordJson).not.toHaveBeenCalled();
  });

  it('discards through the engine and reloads nothing, since nothing was applied', async () => {
    await discardRecordImport();
    expect(mockEngine.discardRecordImport).toHaveBeenCalledTimes(1);
    expect(mockEngine.restoreRecordJson).not.toHaveBeenCalled();
    expect(initialiseUnitPreference).not.toHaveBeenCalled();
  });

  it('rejects a discard on a closed engine rather than reporting it done', async () => {
    mockEngineState.ready = false;
    await expect(discardRecordImport()).rejects.toThrow('Engine not initialised');
    expect(mockEngine.discardRecordImport).not.toHaveBeenCalled();
  });

  it('discards the waiting records through the engine, apart from the paused import', async () => {
    await discardUnplacedRecords();
    expect(mockEngine.discardUnplacedBackupRecords).toHaveBeenCalledTimes(1);
    expect(mockEngine.discardRecordImport).not.toHaveBeenCalled();
  });

  it('rejects a discard of the waiting records on a closed engine', async () => {
    mockEngineState.ready = false;
    await expect(discardUnplacedRecords()).rejects.toThrow('Engine not initialised');
    expect(mockEngine.discardUnplacedBackupRecords).not.toHaveBeenCalled();
  });

  it('rejects with the engine refusal and keeps the stores as they were', async () => {
    mockEngine.getUnplacedBackupRecords.mockResolvedValueOnce(PAUSED);
    mockEngine.restoreRecordJson.mockRejectedValueOnce(new Error('database or disk is full'));
    await expect(resumeRecordImport()).rejects.toThrow('disk is full');
    expect(mockEngine.syncNow).not.toHaveBeenCalled();
    expect(initialiseUnitPreference).not.toHaveBeenCalled();
  });
});

it('reconciles the engine detection switch after a legacy restore with matching off', async () => {
  mockEngine.getSetting.mockReturnValue('1');
  mockEngine.restoreRecordJson.mockImplementationOnce(async (json: string) => {
    const record = JSON.parse(json);
    for (const entry of record.entries) {
      if (entry.table === 'settings') {
        await AsyncStorage.setItem(entry.values.key, entry.values.value);
      }
    }
    return { placed: 1, unplaced: 0, missingActivityIds: [] };
  });

  await restoreBackup(
    JSON.stringify({
      version: 1,
      preferences: { 'veloq-route-settings': { enabled: false } },
    })
  );

  expect(mockEngine.setSetting).toHaveBeenCalledWith('__detection_enabled', '0');
});

it('converts a legacy backup without the orphaned dashboard pills key', () => {
  const record = convertLegacyBackupToRecord(
    JSON.stringify({
      version: 1,
      preferences: {
        dashboard_preferences: { pills: [] },
        dashboard_summary_card: { hero: 'fitness' },
      },
    })
  );
  const keys = record.entries.filter((e) => e.table === 'settings').map((e) => e.values.key);
  expect(keys).toEqual(['dashboard_summary_card']);
});

describe('a backup before the key reader is installed', () => {
  it('writes and shares nothing, and reports the recovery key as not saved', async () => {
    setBackupSealSource(null);

    await expect(exportRecordBackup('encrypted')).rejects.toBeInstanceOf(RecoveryKeyNotSavedError);
    expect(mockEngine.runLibraryExport).not.toHaveBeenCalled();
    expect(shareExistingFile).not.toHaveBeenCalled();
  });
});

/**
 * Scenario: restore reads a file the user picked, so its shape is not
 * guaranteed and it may have been hand-edited.
 *
 * Expected behaviour: a malformed root is rejected with the normal error rather
 * than throwing a TypeError, and only keys the export writes are restored.
 */

describe('restoreBackup input validation', () => {
  it('rejects a file containing bare null without a TypeError', async () => {
    await expect(restoreBackup('null')).rejects.toThrow('Corrupt backup: missing version field');
  });

  it('rejects a JSON array', async () => {
    await expect(restoreBackup('[]')).rejects.toThrow('Corrupt backup: missing version field');
  });

  it('rejects a bare string', async () => {
    await expect(restoreBackup('"backup"')).rejects.toThrow(
      'Corrupt backup: missing version field'
    );
  });

  it('rejects a non-numeric version', async () => {
    await expect(restoreBackup(JSON.stringify({ version: 'one' }))).rejects.toThrow(
      'Corrupt backup: missing version field'
    );
  });

  it('still rejects malformed JSON with the format error', async () => {
    await expect(restoreBackup('not json')).rejects.toThrow('Invalid backup file format');
  });
});
