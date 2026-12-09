/**
 * Scenario: an iPhone holds archives an earlier build wrote to Veloq's own folder in iCloud Drive.
 * The iOS build no longer writes there, and the archives stay listed for a restore.
 *
 * Expected behaviour: a run makes no upload, folder or delete call on the container and reports no
 * iCloud outcome. The folder still lists newest first, waiting for iCloud to answer, and a backup
 * not yet on the phone is fetched before it is copied. An owed list from an older build that names
 * iCloud leaves nothing owed. Forgetting the carriers never touches a file. On Android there is
 * nothing to list.
 */

import { Platform } from 'react-native';

import { forgetBackupCarrier, performBackup } from '@/features/settings/lib/autobackup';
import { icloudBackend } from '@/features/settings/lib/autobackup/backends/icloudBackend';

const MOCK_ZIP_BYTES = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 7, 7, 7, 7]);

const mockSettings = new Map<string, string>();
/** Every file on the device by uri, the record zip among them. */
const mockFiles = new Map<string, Uint8Array>();

/**
 * Veloq's iCloud container as the cloud-storage module shows it. A file the container holds is
 * on the phone only once it was written here or fetched, as after a reinstall.
 */
const mockCloud = {
  available: true,
  /** Answers `isCloudAvailable` gives, in order, before it settles on `available`. */
  availability: [] as boolean[],
  scope: null as string | null,
  dirs: new Set<string>(),
  files: new Map<string, Uint8Array>(),
  onDevice: new Set<string>(),
  /** Whether a write keeps only part of the bytes. */
  truncates: false,
  unlinks: [] as string[],
  writes: [] as string[],
  calls: [] as string[],
};

function mockCloudError(message: string, code: string): Error {
  return Object.assign(new Error(message), { code });
}

function mockParent(path: string): string {
  return path.slice(0, path.lastIndexOf('/')) || '/';
}

jest.mock('veloqrs', () =>
  require('../__shared__/veloqrsStub').withOverrides(
    require('../__shared__/veloqrsStub').namespacesOver(() =>
      require('@/shared/native/engine').getEngine()
    )
  )
);
jest.mock('react-native-cloud-storage', () => ({
  ...jest.requireActual('react-native-cloud-storage'),
  CloudStorageScope: { Documents: 'documents', AppData: 'app_data' },
  CloudStorage: {
    setProviderOptions: (options: { scope?: string }) => {
      mockCloud.scope = options.scope ?? null;
    },
    isCloudAvailable: async () => {
      mockCloud.calls.push('isCloudAvailable');
      const next = mockCloud.availability.shift();
      return next ?? mockCloud.available;
    },
    exists: async (path: string) => mockCloud.dirs.has(path) || mockCloud.files.has(path),
    mkdir: async (path: string) => {
      mockCloud.writes.push(`mkdir ${path}`);
      mockCloud.dirs.add(path);
    },
    readdir: async (path: string) => {
      mockCloud.calls.push(`readdir ${path}`);
      if (!mockCloud.dirs.has(path)) {
        throw mockCloudError(`no directory ${path}`, 'ERR_DIRECTORY_NOT_FOUND');
      }
      return [...mockCloud.files.keys()]
        .filter((file) => mockParent(file) === path)
        .map((file) => file.slice(path.length + 1));
    },
    stat: async (path: string) => {
      const bytes = mockCloud.files.get(path);
      if (!bytes) throw mockCloudError(`no file ${path}`, 'ERR_FILE_NOT_FOUND');
      return { size: bytes.length, isFile: () => true, isDirectory: () => false };
    },
    uploadFile: async (remote: string, local: string, options: { mimeType: string }) => {
      mockCloud.writes.push(`uploadFile ${remote} ${options.mimeType}`);
      const bytes = mockFiles.get(`file://${local}`);
      if (!bytes) throw mockCloudError(`missing ${local}`, 'ERR_FILE_NOT_FOUND');
      mockCloud.dirs.add(mockParent(remote));
      mockCloud.files.set(remote, mockCloud.truncates ? bytes.slice(0, bytes.length - 2) : bytes);
      mockCloud.onDevice.add(remote);
    },
    triggerSync: async (path: string) => {
      mockCloud.calls.push(`triggerSync ${path}`);
      if (!mockCloud.files.has(path)) throw mockCloudError(path, 'ERR_FILE_NOT_FOUND');
      mockCloud.onDevice.add(path);
    },
    downloadFile: async (remote: string, local: string, scope: string) => {
      expect(scope).toBe('documents');
      const bytes = mockCloud.files.get(remote);
      if (!bytes) throw mockCloudError(remote, 'ERR_FILE_NOT_FOUND');
      if (!mockCloud.onDevice.has(remote))
        throw mockCloudError(remote, 'ERR_FILE_NOT_DOWNLOADABLE');
      if (mockFiles.has(`file://${local}`)) throw mockCloudError(local, 'ERR_FILE_EXISTS');
      mockFiles.set(`file://${local}`, bytes);
    },
    unlink: async (path: string) => {
      mockCloud.writes.push(`unlink ${path}`);
      mockCloud.unlinks.push(path);
      mockCloud.files.delete(path);
    },
  },
}));

jest.mock('@/shared/native/engine', () => ({
  isEngineReady: () => true,
  getEngine: () => ({
    getSetting: (key: string) => mockSettings.get(key),
    setSetting: (key: string, value: string) => mockSettings.set(key, value),
    deleteSetting: (key: string) => mockSettings.delete(key),
    engineInstall: () => 1,
    runRecordBackup: async (path: string) => {
      mockFiles.set(`file://${path}`, MOCK_ZIP_BYTES);
    },
  }),
}));

/** A carrier the athlete has not set up, standing in for the others. */
function mockUnsetCarrier(id: string) {
  return {
    id,
    name: id,
    isRemote: false,
    isAvailable: async () => false,
    listBackups: async () => [],
    upload: async () => '',
    download: async () => {},
    delete: async () => {},
  };
}

jest.mock('@/features/settings/lib/autobackup/backends/folderBackend', () => ({
  folderBackend: mockUnsetCarrier('folder'),
  forgetBackupFolder: () => {},
  pickBackupFolder: async () => null,
  getBackupFolderName: () => null,
}));

jest.mock('@/features/settings/lib/autobackup/backends/webdavBackend', () => ({
  webdavBackend: mockUnsetCarrier('webdav'),
  testWebdavConnection: async () => ({ kind: 'ok' }),
}));

jest.mock('@/features/settings/lib/autobackup/backends/googleDriveBackend', () => ({
  googleDriveBackend: mockUnsetCarrier('googleDrive'),
  forgetGoogleDrive: async () => {},
  signInToGoogleDrive: async () => null,
  getGoogleDriveAccount: () => null,
  loadGoogleDriveAccount: async () => null,
  isGoogleDriveSupported: () => false,
}));

jest.mock('expo-network', () => ({
  ...jest.requireActual('expo-network'),
  getNetworkStateAsync: async () => ({ isConnected: true, isInternetReachable: true }),
}));

jest.mock('expo-file-system/legacy', () => ({
  ...jest.requireActual('expo-file-system/legacy'),
  documentDirectory: 'file:///docs/',
  cacheDirectory: 'file:///cache/',
  makeDirectoryAsync: async () => undefined,
  deleteAsync: async (uri: string) => {
    mockFiles.delete(uri);
  },
  getInfoAsync: async (uri: string) => {
    const bytes = mockFiles.get(uri);
    return bytes ? { exists: true, size: bytes.length } : { exists: false };
  },
}));

// expo-crypto needs a native module at import, so the copy a run reads back is
// hashed here from the files above.
jest.mock('@/features/settings/lib/autobackup/zipFingerprint', () => ({
  zipFingerprint: async (uri: string) => {
    const bytes = mockFiles.get(uri);
    if (!bytes) throw new Error(`missing ${uri}`);
    const sha256 = jest
      .requireActual<typeof import('crypto')>('crypto')
      .createHash('sha256')
      .update(bytes)
      .digest('hex');
    return { sha256, size: bytes.length };
  },
}));

const os = Platform.OS;

function onPlatform(platform: 'ios' | 'android'): void {
  Object.defineProperty(Platform, 'OS', { value: platform, configurable: true });
}

function containerFiles(): string[] {
  return [...mockCloud.files.keys()];
}

beforeEach(() => {
  mockSettings.clear();
  mockFiles.clear();
  mockCloud.available = true;
  mockCloud.availability = [];
  mockCloud.dirs.clear();
  mockCloud.files.clear();
  mockCloud.onDevice.clear();
  mockCloud.truncates = false;
  mockCloud.unlinks = [];
  mockCloud.writes = [];
  mockCloud.calls = [];
  mockSettings.set('__auto_backup_enabled', '1');
});

afterEach(() => {
  Object.defineProperty(Platform, 'OS', { value: os, configurable: true });
});

const ARCHIVE = 'veloq-2026-06-10T08-00-00-000Z.zip';
const OLDER = 'veloq-2026-06-03T08-00-00-000Z.zip';

function seedEarlierArchives(): void {
  mockCloud.dirs.add('/Veloq');
  mockCloud.files.set(`/Veloq/${ARCHIVE}`, MOCK_ZIP_BYTES);
  mockCloud.files.set(`/Veloq/${OLDER}`, MOCK_ZIP_BYTES);
}

describe('on iPhone', () => {
  beforeEach(() => onPlatform('ios'));

  it('writes nothing to the container from a run and reports no iCloud outcome', async () => {
    seedEarlierArchives();

    const result = await performBackup(true);

    expect(result.carriers.icloud).toBeUndefined();
    expect(mockCloud.writes).toEqual([]);
    expect(containerFiles()).toHaveLength(2);
  });

  it('stays out of the container on a first run with no folder yet', async () => {
    await performBackup(true);

    expect(mockCloud.writes).toEqual([]);
    expect(mockCloud.dirs.size).toBe(0);
  });

  it('lists the earlier archives newest first and restores one by its listed id', async () => {
    seedEarlierArchives();
    mockCloud.files.set('/Veloq/notes.txt', new Uint8Array([1]));
    mockCloud.availability = [false, false];

    const entries = await icloudBackend.listBackups();

    expect(entries.map((entry) => entry.id)).toEqual([ARCHIVE, OLDER]);
    expect(entries[0].timestamp).toBe('2026-06-10T08:00:00.000Z');
    expect(entries[0].sizeBytes).toBe(MOCK_ZIP_BYTES.length);
    expect(mockCloud.calls.indexOf('readdir /Veloq')).toBeGreaterThan(
      mockCloud.calls.lastIndexOf('isCloudAvailable')
    );

    await icloudBackend.download(OLDER, 'file:///cache/restore.zip');
    expect(mockCloud.calls).toContain(`triggerSync /Veloq/${OLDER}`);
    expect(mockFiles.get('file:///cache/restore.zip')).toEqual(MOCK_ZIP_BYTES);
    expect(mockCloud.writes).toEqual([]);
  });

  it('keeps waiting for iCloud when the clock jumps past the wait in one tick, as a suspension does', async () => {
    jest.useFakeTimers();
    try {
      seedEarlierArchives();
      mockCloud.availability = [false, false];

      const listed = icloudBackend.listBackups();
      await jest.advanceTimersByTimeAsync(0);
      jest.setSystemTime(Date.now() + 60 * 60 * 1_000);
      await jest.advanceTimersByTimeAsync(1_000);

      await expect(listed).resolves.toHaveLength(2);
    } finally {
      jest.useRealTimers();
    }
  });

  it('is a read-only source: no upload, delete or object write is offered', () => {
    const offered = icloudBackend as unknown as Record<string, unknown>;
    expect(offered.upload).toBeUndefined();
    expect(offered.deleteBackup).toBeUndefined();
    expect(offered.putObject).toBeUndefined();
  });

  it('lists and fetches the sealed pack objects an earlier build left beside the record', async () => {
    const pack = 'veloq-pack-abcd-2024-05.sealed';
    const bytes = new Uint8Array([9, 8, 7, 6, 5]);
    seedEarlierArchives();
    mockCloud.files.set(`/Veloq/${pack}`, bytes);

    await expect(icloudBackend.listObjects('veloq-pack-abcd-')).resolves.toEqual([
      { name: pack, sizeBytes: bytes.length },
    ]);
    await expect(icloudBackend.listObjects('veloq-pack-zzzz-')).resolves.toEqual([]);
    await icloudBackend.fetchObject(pack, 'file:///cache/out');
    expect(mockFiles.get('file:///cache/out')).toEqual(bytes);
    expect((await icloudBackend.listBackups()).map((entry) => entry.id)).toEqual([ARCHIVE, OLDER]);
  });

  it('lists nothing from a container with no folder', async () => {
    await expect(icloudBackend.listBackups()).resolves.toEqual([]);
    await expect(icloudBackend.listObjects('veloq-pack-')).resolves.toEqual([]);
  });

  it('replaces a copy a failed restore left behind rather than refusing it', async () => {
    seedEarlierArchives();
    mockFiles.set('file:///cache/restore.zip', new Uint8Array([9]));

    await icloudBackend.download(ARCHIVE, 'file:///cache/restore.zip');

    expect(mockFiles.get('file:///cache/restore.zip')).toEqual(MOCK_ZIP_BYTES);
  });

  it('refuses a listing when the iPhone is signed out of iCloud', async () => {
    mockCloud.available = false;

    await expect(icloudBackend.listBackups()).rejects.toThrow();
    expect(mockCloud.writes).toEqual([]);
  });

  it('owes nothing to iCloud when an older build left it in the owed list', async () => {
    seedEarlierArchives();
    mockSettings.set('__backup_owed_carriers', JSON.stringify(['icloud']));

    const result = await performBackup(true);

    expect(result.carriers.icloud).toBeUndefined();
    expect(mockSettings.get('__backup_owed_carriers') ?? '').toBe('');
    expect(mockCloud.writes).toEqual([]);
  });

  it('forgets the carriers and leaves every file in iCloud', async () => {
    seedEarlierArchives();

    forgetBackupCarrier();

    expect(containerFiles()).toHaveLength(2);
    expect(mockCloud.writes).toEqual([]);
  });
});

describe('on Android', () => {
  beforeEach(() => onPlatform('android'));

  it('lists nothing and writes nothing', async () => {
    expect(await icloudBackend.isAvailable()).toBe(false);
    await expect(icloudBackend.listBackups()).resolves.toEqual([]);

    const result = await performBackup(true);

    expect(result.carriers.icloud).toBeUndefined();
    expect(containerFiles()).toEqual([]);
    expect(mockCloud.calls).toEqual([]);
  });
});
