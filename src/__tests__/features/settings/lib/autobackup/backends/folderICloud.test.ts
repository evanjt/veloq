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
};

jest.mock('@/shared/debug/debug', () => {
  const noop = () => {};
  const logger = { log: noop, warn: noop, error: noop };
  return { debug: { ...logger, create: () => logger } };
});

jest.mock('@/shared/format/format', () => ({ safeGetTime: () => 0 }));

jest.mock('expo-file-system', () => ({ Directory: class {}, File: class {} }));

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
  isSharedBackupFolder: () => false,
  isFolderUnavailableError: () => false,
  isHeldFolderInICloud: async () => mockNative.inICloud,
  isPickedFolderInICloud: async () => mockNative.inICloud,
  holdBackupFolder: (uri: string) => {
    mockNative.holds.push(uri);
  },
  forgetBackupFolder: () => {},
  stopBackupFolder: () => {},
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
    expect(refusal?.keepsCopyOwed).toBe(false);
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
