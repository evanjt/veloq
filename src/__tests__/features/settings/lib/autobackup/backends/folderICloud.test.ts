/**
 * Scenario: on iOS the athlete's backup folder sits in iCloud Drive, which takes the metadata
 * record alone.
 * Expected behaviour: once the carrier has read where the folder is, it takes the metadata scope
 * and refuses activity data and wellness with a permanent `icloud_scope` failure. A folder
 * elsewhere, and any folder on Android, takes every scope. Choosing an iCloud folder with a wider
 * scope on is refused before the folder is held.
 */
import { Platform } from 'react-native';

import {
  folderBackend,
  pickBackupFolder,
} from '@/features/settings/lib/autobackup/backends/folderBackend';
import { failureMessageKey } from '@/features/settings/lib/autobackup/backends/errors';

const mockNative = {
  held: 'bookmark' as string | null,
  inICloud: false,
  holds: [] as string[],
  scopes: { activity: false, wellness: false },
  shared: false,
  sharedFiles: [] as string[],
  readError: null as Error | null,
  /** The iOS folder's files by name, and the scratch files the carrier writes locally. */
  folder: new Map<string, string>(),
  scratch: new Map<string, string>(),
  /** The local paths the carrier uploaded from. */
  uploadedFrom: [] as string[],
};

jest.mock('@/shared/debug/debug', () => {
  const noop = () => {};
  const logger = { log: noop, warn: noop, error: noop };
  return { debug: { ...logger, create: () => logger } };
});

jest.mock('@/shared/format/format', () => ({ safeGetTime: () => 0 }));

jest.mock('expo-file-system', () => ({ Directory: class {}, File: class {} }));

jest.mock('expo-file-system/legacy', () => ({
  ...jest.requireActual('expo-file-system/legacy'),
  cacheDirectory: 'file:///cache/',
  makeDirectoryAsync: async () => {},
  writeAsStringAsync: async (path: string, text: string) => {
    mockNative.scratch.set(path, text);
  },
  readAsStringAsync: async (path: string) => {
    const text = mockNative.scratch.get(path);
    if (text === undefined) throw new Error(`no file ${path}`);
    return text;
  },
  deleteAsync: async (path: string) => {
    mockNative.scratch.delete(path);
  },
}));

jest.mock('@/shared/native/pickDirectory', () => ({
  pickDirectory: async () => ({ uri: 'file:///picked', name: 'Picked' }),
}));

jest.mock('@/features/settings/lib/autobackup/backupScopes', () => ({
  readBackupScopes: () => mockNative.scopes,
}));

jest.mock('@/shared/native/backupFolder', () => ({
  backupFolderTarget: () => mockNative.held,
  heldBackupFolder: () => mockNative.held,
  heldBackupFolderName: () => 'Picked',
  isSharedBackupFolder: () => mockNative.shared,
  listSharedFolder: async () => mockNative.sharedFiles.map((name) => ({ name, size: 1 })),
  readFromSharedFolder: async () => {
    if (mockNative.readError) throw mockNative.readError;
  },
  listBookmarkedFolder: async () =>
    [...mockNative.folder].map(([name, text]) => ({ name, size: text.length })),
  readFromBookmarkedFolder: async (name: string, dest: string) => {
    const text = mockNative.folder.get(name);
    if (text === undefined) throw new Error(`no file ${name}`);
    mockNative.scratch.set(dest.startsWith('file://') ? dest : `file://${dest}`, text);
  },
  writeToBookmarkedFolder: async (local: string, name: string) => {
    mockNative.uploadedFrom.push(local);
    const text = mockNative.scratch.get(local.startsWith('file://') ? local : `file://${local}`);
    mockNative.folder.set(name, text ?? 'record');
  },
  deleteFromBookmarkedFolder: async (name: string) => {
    mockNative.folder.delete(name);
  },
  isFolderUnavailableError: () => false,
  isHeldFolderInICloud: async () => mockNative.inICloud,
  isPickedFolderInICloud: async () => mockNative.inICloud,
  judgeHeldFolderOnPhone: async () => null,
  isPickedFolderOnPhone: async () => undefined,
  holdBackupFolder: (uri: string) => {
    mockNative.holds.push(uri);
  },
  forgetBackupFolder: () => {},
  stopBackupFolder: () => {},
  startBackupFolder: () => {},
  isDeviceCopyStopped: () => false,
}));

function onPlatform(os: 'ios' | 'android') {
  Object.defineProperty(Platform, 'OS', { value: os, configurable: true });
}

const METADATA = { activity: false, wellness: false };
const ACTIVITY = { activity: true, wellness: false };
const WELLNESS = { activity: false, wellness: true };

beforeEach(() => {
  mockNative.held = 'bookmark';
  mockNative.inICloud = false;
  mockNative.holds = [];
  mockNative.folder.clear();
  mockNative.scratch.clear();
  mockNative.uploadedFrom = [];
  mockNative.scopes = METADATA;
  onPlatform('ios');
});

describe('the folder carrier on iOS', () => {
  it('takes only the metadata record while the folder is in iCloud Drive', async () => {
    mockNative.inICloud = true;
    await folderBackend.settle?.();

    expect(folderBackend.takes(METADATA)).toBe(true);
    expect(folderBackend.takes(ACTIVITY)).toBe(false);
    expect(folderBackend.takes(WELLNESS)).toBe(false);
  });

  it('refuses a wider scope in iCloud Drive with a permanent failure the athlete reads', async () => {
    mockNative.inICloud = true;
    await folderBackend.settle?.();

    const refusal = folderBackend.scopeRefusal?.(ACTIVITY);
    expect(refusal?.kind).toBe('icloud_scope');
    expect(refusal?.permanent).toBe(true);
    expect(failureMessageKey('icloud_scope')).toBe('backup.backupFailedIcloudScope');
    expect(folderBackend.scopeRefusal?.(METADATA)).toBeNull();
  });

  it('takes every scope for a folder outside iCloud Drive', async () => {
    await folderBackend.settle?.();

    expect(folderBackend.takes(ACTIVITY)).toBe(true);
    expect(folderBackend.takes(WELLNESS)).toBe(true);
    expect(folderBackend.scopeRefusal?.(ACTIVITY)).toBeNull();
  });

  it('reads the folder again on every settle, so a folder that left iCloud Drive is taken', async () => {
    mockNative.inICloud = true;
    await folderBackend.settle?.();
    expect(folderBackend.takes(ACTIVITY)).toBe(false);

    mockNative.inICloud = false;
    await folderBackend.settle?.();
    expect(folderBackend.takes(ACTIVITY)).toBe(true);
  });

  it('holds no folder picked in iCloud Drive while activity data is on', async () => {
    mockNative.inICloud = true;
    mockNative.scopes = ACTIVITY;

    await expect(pickBackupFolder()).rejects.toMatchObject({ kind: 'icloud_scope' });
    expect(mockNative.holds).toEqual([]);
  });

  it('holds a folder picked in iCloud Drive while only the metadata is on', async () => {
    mockNative.inICloud = true;

    await expect(pickBackupFolder()).resolves.toBe('Picked');
    expect(mockNative.holds).toEqual(['file:///picked']);
  });
});

describe('the folder carrier on Android', () => {
  it('takes every scope whatever the native side reports', async () => {
    onPlatform('android');
    mockNative.inICloud = true;
    await folderBackend.settle?.();

    expect(folderBackend.takes(ACTIVITY)).toBe(true);
    expect(folderBackend.scopeRefusal?.(ACTIVITY)).toBeNull();
  });
});

describe('the folder carrier fetching a file from a shared folder', () => {
  beforeEach(() => {
    onPlatform('android');
    mockNative.shared = true;
  });

  afterEach(() => {
    mockNative.shared = false;
    mockNative.sharedFiles = [];
    mockNative.readError = null;
  });

  it('names a file the folder no longer lists as missing, not as the carrier stopping', async () => {
    mockNative.sharedFiles = ['veloq-pack-key-2024-03.sealed'];
    mockNative.readError = new Error('ENOENT');

    await expect(
      folderBackend.fetchObject('veloq-pack-key-2024-02.sealed', 'file:///stage/pack')
    ).rejects.toMatchObject({ kind: 'path', status: 404 });
  });

  it('rethrows a read that fails for a file the folder still lists', async () => {
    mockNative.sharedFiles = ['veloq-pack-key-2024-02.sealed'];
    mockNative.readError = new Error('I/O error');

    await expect(
      folderBackend.fetchObject('veloq-pack-key-2024-02.sealed', 'file:///stage/pack')
    ).rejects.toThrow('I/O error');
  });
});

describe('the folder carrier naming the phone that wrote each backup', () => {
  const RECORD = 'veloq-backup-2026-03-14-073005.sealed';
  // The record is named by local time, so the instant is built in local time too:
  // a UTC literal names the record by another hour in any zone but UTC.
  const entry = (deviceName?: string) => ({
    timestamp: new Date(2026, 2, 14, 7, 30, 5).toISOString(),
    sizeBytes: 4,
    appVersion: '0.5.0',
    sealed: true,
    ...(deviceName ? { deviceName, installId: 'install-t' } : {}),
  });

  it('lists an uploaded record with the device its sidecar names', async () => {
    mockNative.scratch.set('file:///stage/record', 'record');

    await folderBackend.upload('/stage/record', entry('Tablet'));

    expect(mockNative.folder.has(`${RECORD}.meta.json`)).toBe(true);
    const listed = await folderBackend.listBackups();
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ id: RECORD, deviceName: 'Tablet', installId: 'install-t' });
    expect(
      mockNative.scratch.has('file:///cache/read-backs/folder-sidecar-' + RECORD + '.meta.json')
    ).toBe(false);
  });

  it('writes the sidecar among the read-back copies, which the wipe deletes whole', async () => {
    mockNative.scratch.set('file:///stage/record', 'record');

    await folderBackend.upload('/stage/record', entry('Tablet'));

    const sidecar = mockNative.uploadedFrom.filter((from) => from.includes('folder-sidecar-'));
    expect(sidecar).toHaveLength(1);
    expect(sidecar[0]).toContain('/cache/read-backs/folder-sidecar-');
  });

  it('lists a record with no sidecar, with no device, and not the sidecar as a record', async () => {
    mockNative.folder.set(RECORD, 'record');

    const listed = await folderBackend.listBackups();

    expect(listed.map((e) => e.id)).toEqual([RECORD]);
    expect(listed[0].deviceName).toBeUndefined();
  });

  it('lists a record whose sidecar is unreadable, with no device', async () => {
    mockNative.folder.set(RECORD, 'record');
    mockNative.folder.set(`${RECORD}.meta.json`, '{not json');

    const listed = await folderBackend.listBackups();

    expect(listed.map((e) => e.id)).toEqual([RECORD]);
    expect(listed[0].deviceName).toBeUndefined();
  });

  it('deletes the sidecar with its record, and a record that has none', async () => {
    mockNative.folder.set(RECORD, 'record');
    mockNative.folder.set(`${RECORD}.meta.json`, '{}');
    mockNative.folder.set('veloq-backup-2026-03-13-073005.sealed', 'record');

    await folderBackend.deleteBackup?.(RECORD);
    await folderBackend.deleteBackup?.('veloq-backup-2026-03-13-073005.sealed');

    expect([...mockNative.folder.keys()]).toEqual([]);
  });
});
