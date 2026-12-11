/**
 * Auto-backup writes the native record archive before uploading it. A failed
 * upload must leave that archive available to platform backup, and a remote
 * destination with no radio must still refresh the platform copy.
 */

import {
  isBackupPausedForRecoveryKey,
  performBackup,
  subscribeBackupPausedForKey,
  type BackupBackend,
} from '@/features/settings/lib/autobackup';
import * as FileSystem from 'expo-file-system/legacy';
import * as Network from 'expo-network';
import type { FfiSeal } from 'veloqrs';
import { SEAL_WITHHELD, setBackupSealSource } from '@/features/settings/lib/backupSeal';

const mockSettings = new Map<string, string>();
const mockRunRecordBackup = jest.fn(async (_path: string, _scope?: number, _seal?: unknown) => {});

jest.mock('veloqrs', () =>
  require('../__shared__/veloqrsStub').withOverrides(
    require('../__shared__/veloqrsStub').namespacesOver(() =>
      require('@/shared/native/engine').getEngine()
    )
  )
);
jest.mock('@/shared/native/engine', () => ({
  isEngineReady: () => true,
  getEngine: () => ({
    getSetting: (key: string) => mockSettings.get(key),
    engineInstall: () => 1,
    setSetting: (key: string, value: string) => mockSettings.set(key, value),
    runRecordBackup: (path: string, scope: number, seal?: unknown) =>
      mockRunRecordBackup(path, scope, seal),
    getBackupMetadata: () => ({ schema_version: '14', activity_count: '1', athlete_id: 'i1' }),
  }),
}));

jest.mock('expo-file-system/legacy', () => ({
  ...jest.requireActual('expo-file-system/legacy'),
  documentDirectory: 'file:///docs/',
  cacheDirectory: 'file:///cache/',
  getInfoAsync: jest.fn().mockResolvedValue({ exists: true, size: 4096 }),
  deleteAsync: jest.fn().mockResolvedValue(undefined),
}));

const mockExcludeExisting = jest.fn();
jest.mock('@/shared/native/backupExclusion', () => ({
  ...jest.requireActual('@/shared/native/backupExclusion'),
  excludeExistingFromBackup: (path: string) => mockExcludeExisting(path),
}));

jest.mock('expo-network', () => ({
  ...jest.requireActual('expo-network'),
  getNetworkStateAsync: jest.fn().mockResolvedValue({
    isConnected: true,
    isInternetReachable: true,
  }),
}));

const upload = jest.fn(async (_path: string, _entry: unknown) => 'veloq-backup.zip');

// The stub carriers keep nothing, so every copy they hand back reads as the zip sent.
jest.mock('@/features/settings/lib/autobackup/zipFingerprint', () => ({
  ...jest.requireActual('@/features/settings/lib/autobackup/zipFingerprint'),
  zipFingerprint: async () => ({ sha256: '00', size: 4096 }),
}));

const remoteBackend: BackupBackend = {
  id: 'test-remote',
  name: 'Test Remote',
  isRemote: true,
  isAvailable: async () => true,
  listBackups: async () => [],
  upload: (path, entry) => upload(path, entry),
  download: async () => {},
  putObject: async () => {},
  listObjects: async () => [],
  fetchObject: async () => {},
};

const localish: BackupBackend = {
  ...remoteBackend,
  id: 'test-localish',
  name: 'Test Localish',
  isRemote: false,
};

const mockCarriers: BackupBackend[] = [];
jest.mock('@/features/settings/lib/autobackup/backends/carriers', () => ({
  get backupCarriers() {
    return mockCarriers;
  },
}));

const deleteAsync = FileSystem.deleteAsync as jest.MockedFunction<typeof FileSystem.deleteAsync>;
const networkState = Network.getNetworkStateAsync as jest.MockedFunction<
  typeof Network.getNetworkStateAsync
>;

function useBackend(id: string) {
  mockSettings.clear();
  mockCarriers.length = 0;
  mockCarriers.push(id === 'test-localish' ? localish : remoteBackend);
  mockSettings.set('__auto_backup_enabled', '1');
}

beforeEach(() => {
  jest.clearAllMocks();
  networkState.mockResolvedValue({
    isConnected: true,
    isInternetReachable: true,
  } as never);
  upload.mockImplementation(async () => 'veloq-backup.zip');
  useBackend('test-remote');
});

describe('the record archive used by auto-backup', () => {
  it('hands the sealed file to every carrier once the run is sealed, under the sealed name', async () => {
    const seal = { dek: new ArrayBuffer(32) } as unknown as FfiSeal;
    setBackupSealSource(async () => seal);

    await performBackup();

    expect(mockRunRecordBackup).toHaveBeenCalledWith(
      '/docs/veloq-decisions.zip',
      expect.anything(),
      seal
    );
    expect(FileSystem.getInfoAsync).toHaveBeenCalledWith('file:///docs/veloq-decisions.sealed');
    expect(upload).toHaveBeenCalledWith(
      'file:///docs/veloq-decisions.sealed',
      expect.objectContaining({ sealed: true })
    );
  });

  it('deletes the plain zips a carrier holds once the sealed copy is verified, and none on a plain run', async () => {
    const deleteBackup = jest.fn(async (_id: string) => {});
    const holder: BackupBackend = {
      ...remoteBackend,
      listBackups: async () => [
        {
          id: 'veloq-backup-2026-03-13-073005.zip',
          timestamp: '2026-03-13T07:30:05.000Z',
          sizeBytes: 1,
          appVersion: '',
          sealed: false,
        },
        {
          id: 'my-own-copy.zip',
          timestamp: '2026-03-12T07:30:05.000Z',
          sizeBytes: 1,
          appVersion: '',
          sealed: false,
        },
      ],
      deleteBackup,
    };
    mockCarriers.length = 0;
    mockCarriers.push(holder);

    await performBackup();
    expect(deleteBackup).not.toHaveBeenCalled();

    setBackupSealSource(async () => ({ dek: new ArrayBuffer(32) }) as unknown as FfiSeal);
    await performBackup(true);

    expect(deleteBackup.mock.calls).toEqual([['veloq-backup-2026-03-13-073005.zip']]);
  });

  it('keeps the plain zips when the sealed upload fails', async () => {
    const deleteBackup = jest.fn(async (_id: string) => {});
    mockCarriers.length = 0;
    mockCarriers.push({ ...remoteBackend, deleteBackup });
    setBackupSealSource(async () => ({ dek: new ArrayBuffer(32) }) as unknown as FfiSeal);
    upload.mockRejectedValueOnce(new Error('upload refused'));

    await performBackup(true);

    expect(deleteBackup).not.toHaveBeenCalled();
  });

  it('writes and sends nothing while the recovery key is not saved, and keeps an older plain record out of the device backup', async () => {
    setBackupSealSource(async () => SEAL_WITHHELD);

    const result = await performBackup(true);

    expect(result).toEqual({ wroteZip: false, carriers: {}, waitingOnRecoveryKey: true });
    expect(mockRunRecordBackup).not.toHaveBeenCalled();
    expect(upload).not.toHaveBeenCalled();
    expect(mockExcludeExisting).toHaveBeenCalledWith('file:///docs/veloq-decisions.zip');
  });

  it('reports the backup as paused for the recovery key after a scheduled run waits on it, and clears once a sealed run completes', async () => {
    setBackupSealSource(async () => SEAL_WITHHELD);

    await performBackup();
    expect(isBackupPausedForRecoveryKey()).toBe(true);

    setBackupSealSource(async () => ({ dek: new ArrayBuffer(32) }) as unknown as FfiSeal);
    await performBackup(true);

    expect(isBackupPausedForRecoveryKey()).toBe(false);
  });

  it('tells subscribers when the pause begins and when a sealed run lifts it', async () => {
    const listener = jest.fn();
    const unsubscribe = subscribeBackupPausedForKey(listener);
    try {
      setBackupSealSource(async () => SEAL_WITHHELD);
      await performBackup();
      expect(listener).toHaveBeenCalledTimes(1);

      setBackupSealSource(async () => ({ dek: new ArrayBuffer(32) }) as unknown as FfiSeal);
      await performBackup(true);
      expect(listener).toHaveBeenCalledTimes(2);
    } finally {
      unsubscribe();
    }
  });

  it('does not report the pause while automatic backup is off', async () => {
    setBackupSealSource(async () => SEAL_WITHHELD);

    await performBackup(true);
    expect(isBackupPausedForRecoveryKey()).toBe(true);

    mockSettings.set('__auto_backup_enabled', '0');
    expect(isBackupPausedForRecoveryKey()).toBe(false);
  });

  it('uploads the record archive and refreshes the native backup copy', async () => {
    await performBackup();

    expect(mockRunRecordBackup).toHaveBeenCalledWith(
      '/docs/veloq-decisions.zip',
      expect.anything(),
      undefined
    );
    expect(upload).toHaveBeenCalledWith('file:///docs/veloq-decisions.zip', expect.anything());
    expect(upload.mock.calls[0][1]).toMatchObject({ sizeBytes: 4096 });
    expect(upload.mock.calls[0][1]).not.toHaveProperty('schemaVersion');
  });
  it('marks the platform archive as this library its own, so it is never offered back', async () => {
    networkState.mockResolvedValue({ isConnected: false, isInternetReachable: false } as never);

    await performBackup();

    expect(mockSettings.get('__platform_record_answered')).toBe('1');
  });

  it('keeps the native archive when the upload succeeds', async () => {
    await performBackup();

    expect(deleteAsync).not.toHaveBeenCalledWith(
      'file:///docs/veloq-decisions.zip',
      expect.anything()
    );
  });

  it('keeps the native archive when the upload throws', async () => {
    upload.mockRejectedValueOnce(new Error('upload refused'));

    await expect(performBackup()).resolves.toMatchObject({
      wroteZip: true,
      carriers: { 'test-remote': { status: 'failed', kind: 'unknown' } },
    });

    expect(deleteAsync).not.toHaveBeenCalled();
  });

  it('refreshes the platform archive while skipping remote upload without a radio', async () => {
    networkState.mockResolvedValue({ isConnected: false, isInternetReachable: false } as never);

    await expect(performBackup()).resolves.toMatchObject({
      wroteZip: true,
      carriers: { 'test-remote': { status: 'skipped', reason: 'no-radio' } },
    });

    expect(upload).not.toHaveBeenCalled();
    expect(mockRunRecordBackup).toHaveBeenCalledWith(
      '/docs/veloq-decisions.zip',
      expect.anything(),
      undefined
    );
    expect(deleteAsync).not.toHaveBeenCalled();
  });

  it('still backs up to a backend that writes locally while the radio is down', async () => {
    useBackend('test-localish');
    networkState.mockResolvedValue({ isConnected: false, isInternetReachable: false } as never);

    await expect(performBackup()).resolves.toMatchObject({ wroteZip: true });

    expect(upload).toHaveBeenCalled();
  });

  it('does not skip on a network read that throws, so a backup is never lost to it', async () => {
    networkState.mockRejectedValue(new Error('no permission'));

    await expect(performBackup()).resolves.toMatchObject({ wroteZip: true });

    expect(upload).toHaveBeenCalled();
  });
});
