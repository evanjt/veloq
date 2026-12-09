/**
 * Scenario: a run with a backup key writes the record, then carries the month
 * packs the engine staged to every carrier that took the record.
 * Expected behaviour: the record is put and stamped before any pack call; a
 * carrier that refuses a pack keeps the record's stamp and owes that object
 * and the manifest; the next trigger sends only what is owed; an unchanged
 * library puts the manifest alone; with no key the engine's pack call is never
 * made; a pack holding a damaged part is fetched and handed to the engine
 * before the months are sealed again.
 */

import * as FileSystem from 'expo-file-system/legacy';
import * as Network from 'expo-network';
import {
  performBackup,
  onBackupReconnect,
  forgetBackupCarrier,
  getLastBackupTimestamp,
  getRidePackProgress,
  type BackupBackend,
} from '@/features/settings/lib/autobackup';
import { setBackupSealSource } from '@/features/settings/lib/backupSeal';
import { BackupTransferError } from '@/features/settings/lib/autobackup/backends/errors';

const mockSettings = new Map<string, string>();
const mockCalls: string[] = [];
const mockRunRecordBackup = jest.fn(async (_path: string) => {
  mockCalls.push('record');
});
const mockRunPackBackup = jest.fn();
const mockMarkPackCarried = jest.fn();
const mockPacksOwedRepair = jest.fn((): string[] => []);
const mockRepairFromPack = jest.fn(async (_path: string, _seal: unknown) => {
  mockCalls.push('repair');
  return 1;
});
const mockCarriers: BackupBackend[] = [];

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
    deleteSetting: (key: string) => mockSettings.delete(key),
    engineInstall: () => 1,
    setSetting: (key: string, value: string) => mockSettings.set(key, value),
    runRecordBackup: (path: string) => mockRunRecordBackup(path),
    runPackBackup: (dir: string, seal: unknown) => mockRunPackBackup(dir, seal),
    markPackCarried: (name: string) => mockMarkPackCarried(name),
    packsOwedRepair: () => mockPacksOwedRepair(),
    repairFromPack: (path: string, seal: unknown) => mockRepairFromPack(path, seal),
  }),
}));

jest.mock('@/features/settings/lib/autobackup/backends/carriers', () => ({
  get backupCarriers() {
    return mockCarriers;
  },
}));

jest.mock('@/features/settings/lib/autobackup/backends/folderBackend', () => ({
  ...jest.requireActual('@/features/settings/lib/autobackup/backends/folderBackend'),
  forgetBackupFolder: () => {},
}));

jest.mock('expo-file-system/legacy', () => ({
  ...jest.requireActual('expo-file-system/legacy'),
  documentDirectory: 'file:///docs/',
  cacheDirectory: 'file:///cache/',
  makeDirectoryAsync: jest.fn().mockResolvedValue(undefined),
  deleteAsync: jest.fn().mockResolvedValue(undefined),
  getInfoAsync: jest.fn().mockResolvedValue({ exists: true, size: 4096 }),
}));

jest.mock('expo-network', () => ({
  ...jest.requireActual('expo-network'),
  getNetworkStateAsync: jest.fn(),
}));

jest.mock('@/features/settings/lib/autobackup/zipFingerprint', () => ({
  ...jest.requireActual('@/features/settings/lib/autobackup/zipFingerprint'),
  zipFingerprint: async () => ({ sha256: '00', size: 4096 }),
}));

const STAGING = 'file:///docs/veloq-ride-packs/';
const SEAL = { key: [1, 2, 3] };

function staged(...names: string[]) {
  return {
    staged: names.map((name) => ({ name, bytes: 10 })),
    removed: [],
    months: Math.max(names.length - 1, 0),
    rides: 3,
    bytes: 10 * names.length,
  };
}

function carrier(
  id: string,
  putObject: (name: string, path: string) => Promise<void>
): BackupBackend {
  return {
    id,
    name: id,
    isRemote: true,
    isAvailable: async () => true,
    listBackups: async () => [],
    upload: async () => {
      mockCalls.push(`${id}:record`);
      return 'veloq-backup.zip';
    },
    download: async () => {},
    putObject: async (name, path) => {
      mockCalls.push(`${id}:${name}`);
      return putObject(name, path);
    },
    listObjects: async () => [],
    fetchObject: async (name) => {
      mockCalls.push(`${id}:fetch:${name}`);
    },
  };
}

const okPut = async () => {};
let alphaPut: jest.Mock;
let betaPut: jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
  mockSettings.clear();
  mockCalls.length = 0;
  (Network.getNetworkStateAsync as jest.Mock).mockResolvedValue({
    isConnected: true,
    isInternetReachable: true,
  });
  setBackupSealSource(async () => SEAL as never);
  alphaPut = jest.fn(okPut);
  betaPut = jest.fn(okPut);
  mockCarriers.length = 0;
  mockCarriers.push(carrier('alpha', alphaPut), carrier('beta', betaPut));
  mockPacksOwedRepair.mockReturnValue([]);
  mockRunPackBackup.mockImplementation(async () => {
    mockCalls.push('packs');
    return staged('2025-01.pack', '2025-02.pack', 'manifest.bin');
  });
});

afterEach(() => {
  setBackupSealSource(null);
  forgetBackupCarrier();
});

describe('carrying the month packs', () => {
  it('puts the record and stamps it before the engine stages any pack', async () => {
    await performBackup(true);

    expect(mockCalls.indexOf('alpha:record')).toBeLessThan(mockCalls.indexOf('packs'));
    expect(mockCalls.indexOf('beta:record')).toBeLessThan(mockCalls.indexOf('packs'));
    expect(mockRunPackBackup).toHaveBeenCalledWith('/docs/veloq-ride-packs/', SEAL);
    expect(getLastBackupTimestamp()).not.toBeNull();
    for (const put of [alphaPut, betaPut]) {
      expect(put.mock.calls.map((c) => c[0])).toEqual([
        '2025-01.pack',
        '2025-02.pack',
        'manifest.bin',
      ]);
      expect(put.mock.calls[0][1]).toBe(`${STAGING}2025-01.pack`);
    }
  });

  it('restores a damaged part from the carried pack before the months are sealed again', async () => {
    mockPacksOwedRepair.mockReturnValue(['2025-01.pack']);

    await performBackup(true);

    expect(mockRepairFromPack).toHaveBeenCalledTimes(1);
    expect(mockRepairFromPack.mock.calls[0][1]).toBe(SEAL);
    const fetched = mockCalls.indexOf('alpha:fetch:2025-01.pack');
    expect(fetched).toBeGreaterThan(mockCalls.indexOf('alpha:record'));
    expect(fetched).toBeLessThan(mockCalls.indexOf('repair'));
    expect(mockCalls.indexOf('repair')).toBeLessThan(mockCalls.indexOf('packs'));
    expect(mockCalls).not.toContain('beta:fetch:2025-01.pack');
  });

  it('marks each month carried once, when every carrier took its pack', async () => {
    await performBackup(true);

    expect(mockMarkPackCarried.mock.calls).toEqual([['2025-01.pack'], ['2025-02.pack']]);
  });

  it('does not mark a month a carrier refused, while the other carrier took it', async () => {
    alphaPut.mockImplementation(async (name: string) => {
      if (name === '2025-02.pack') {
        throw new BackupTransferError('Upload', 'transport', 'dropped');
      }
    });

    await performBackup(true);

    expect(mockMarkPackCarried.mock.calls).toEqual([['2025-01.pack']]);
  });

  it('removes a staged object once every carrier holds it', async () => {
    await performBackup(true);

    const deleted = (FileSystem.deleteAsync as jest.Mock).mock.calls.map((c) => c[0]);
    expect(deleted).toEqual(
      expect.arrayContaining([`${STAGING}2025-01.pack`, `${STAGING}manifest.bin`])
    );
  });

  it('keeps the record stamped, owes the refused pack and the manifest, and leaves the other carrier whole', async () => {
    alphaPut.mockImplementation(async (name: string) => {
      if (name === '2025-02.pack') {
        throw new BackupTransferError('Upload', 'transport', 'dropped');
      }
    });

    const result = await performBackup(true);

    expect(result.carriers.alpha).toEqual({ status: 'written' });
    expect(getLastBackupTimestamp()).not.toBeNull();
    expect(betaPut.mock.calls.map((c) => c[0])).toEqual([
      '2025-01.pack',
      '2025-02.pack',
      'manifest.bin',
    ]);
    expect(alphaPut.mock.calls.map((c) => c[0])).toEqual(['2025-01.pack', '2025-02.pack']);
    const deleted = (FileSystem.deleteAsync as jest.Mock).mock.calls.map((c) => c[0]);
    expect(deleted).not.toContain(`${STAGING}2025-02.pack`);
    expect(deleted).not.toContain(`${STAGING}manifest.bin`);
  });

  it('sends only the owed objects on the next trigger, without writing a record', async () => {
    let refuse = true;
    alphaPut.mockImplementation(async (name: string) => {
      if (refuse && name === '2025-02.pack') {
        throw new BackupTransferError('Upload', 'transport', 'dropped');
      }
    });
    await performBackup(true);
    refuse = false;
    alphaPut.mockClear();
    betaPut.mockClear();
    mockRunRecordBackup.mockClear();
    mockRunPackBackup.mockClear();

    onBackupReconnect();
    for (let i = 0; i < 8; i++) await new Promise((resolve) => setImmediate(resolve));

    expect(alphaPut.mock.calls.map((c) => c[0])).toEqual(['2025-02.pack', 'manifest.bin']);
    expect(betaPut).not.toHaveBeenCalled();
    expect(mockRunRecordBackup).not.toHaveBeenCalled();
    expect(mockRunPackBackup).not.toHaveBeenCalled();
  });

  it('puts the manifest alone when the engine staged nothing else', async () => {
    mockRunPackBackup.mockImplementation(async () => staged('manifest.bin'));

    await performBackup(true);

    expect(alphaPut.mock.calls.map((c) => c[0])).toEqual(['manifest.bin']);
    expect(betaPut.mock.calls.map((c) => c[0])).toEqual(['manifest.bin']);
  });

  it('never calls the engine for packs when there is no backup key', async () => {
    setBackupSealSource(async () => undefined as never);

    await performBackup(true);

    expect(mockRunPackBackup).not.toHaveBeenCalled();
    expect(alphaPut).not.toHaveBeenCalled();
    expect(getLastBackupTimestamp()).not.toBeNull();
  });

  it('leaves the record outcome alone when the engine fails to stage', async () => {
    mockRunPackBackup.mockRejectedValue(new Error('disk full'));

    const result = await performBackup(true);

    expect(result.wroteZip).toBe(true);
    expect(result.carriers.alpha).toEqual({ status: 'written' });
    expect(getLastBackupTimestamp()).not.toBeNull();
  });

  it('reports months done of months total while it goes, and clears at the end', async () => {
    const seen: ({ done: number; total: number } | null)[] = [];
    alphaPut.mockImplementation(async () => {
      seen.push(getRidePackProgress());
    });

    await performBackup(true);

    expect(seen[0]).toEqual({ done: 0, total: 2 });
    expect(seen[1]).toEqual({ done: 1, total: 2 });
    expect(getRidePackProgress()).toBeNull();
  });
});
