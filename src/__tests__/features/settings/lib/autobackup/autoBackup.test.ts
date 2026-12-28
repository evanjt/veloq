import {
  performBackup,
  getLastBackupTimestamp,
  getLastBackupFailure,
  isPlatformRecordAnswered,
  type BackupBackend,
  getBackupFailures,
  getRecordedFailures,
  cleanUpRetiredBackupSettings,
  getDestinationLastBackup,
  forgetBackupCarrier,
  pruneStaleDestinationStamps,
  onBackupReconnect,
  onSyncComplete,
  onAppForeground,
  onAppBackground,
  type BackupEntry,
  isBackupPausedForRecoveryKey,
  subscribeBackupPausedForKey,
  getRidePackProgress,
  setAutoBackupEnabled,
} from '@/features/settings/lib/autobackup';
import {
  answerForeignRecord,
  markPlatformRecordAnswered,
} from '@/features/settings/lib/autobackup/autoBackup';
import { askHealthBackupNotice } from '@/features/settings/lib/autobackup/healthNotice';
import {
  DEVICE_FAILURE_ID,
  backupRowDate,
  forgetBackupAttempt,
  carryWebdavStamp,
  hasOffPhoneBackup,
  offPhonePlacesHoldingBackups,
  recordBackupFailure,
  recordDeviceFailure,
  writeBackupAttempt,
  backupAttemptHolds,
} from '@/features/settings/lib/autobackup/backupLedger';
import { declineShownPackOffer } from '@/features/settings/lib/backup/offerBesideRecord';
import { inBackupSlot } from '@/features/settings/lib/backup/backupSlot';
import {
  carriersOwedObjects,
  forgetOwedObjectsOutside,
  holdsObjects,
  readRetirementHolds,
  supersededOwed,
} from '@/features/settings/lib/autobackup/ridePacks';
import {
  transferFailure,
  BackupTransferError,
  transportFailure,
  isMissingObject,
  failureMessageKeyFor,
} from '@/features/settings/lib/autobackup/backends/errors';
import * as keyRetirement from '@/features/settings/lib/autobackup/keyRetirement';
import * as FileSystem from 'expo-file-system/legacy';
import * as Network from 'expo-network';
import * as webdavConfig from '@/features/settings/lib/autobackup/webdavConfig';
import { FfiBackupFailureKind, FfiDestinationStep_Tags, FfiSourceKind, settings } from 'veloqrs';
import {
  SEAL_WITHHELD,
  setBackupSealSource,
  setHeldBackupKeyIdSource,
} from '@/features/settings/lib/backup/backupSeal';
import { Alert, Platform } from 'react-native';
import {
  ICLOUD_CONTAINER,
  icloudBackend,
} from '@/features/settings/lib/autobackup/backends/icloudBackend';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { SEALED_KEY_ID, sealedRecordSeal } from '@/__tests__/__shared__/sealedRecord';

// Every run seals under the key the mocked record reads back as.
beforeEach(() => {
  setBackupSealSource(async () => sealedRecordSeal());
});

const mockStagesNothing = {
  runPackBackup: async () => ({ staged: [] }),
  packManifestName: () => 'veloq-packs-held.manifest.sealed',
  readManifestRides: async () => [],
  runWellnessBackup: async () => ({ staged: [] }),
};

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/veloqrsStub').withOverrides(
    require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
      require('@/shared/native/engine').getEngine()
    )
  )
);

jest.mock('@/features/settings/lib/autobackup/backends/carriers', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/lib/autobackup/backends/carriers',
    [
      () => ({
        get backupCarriers() {
          return mockCarriers;
        },
      }),
      () => ({
        get backupCarriers() {
          return mockCarriersAutoBackupFailure;
        },
      }),
      () => jest.requireActual('@/features/settings/lib/autobackup/backends/carriers'),
    ]
  )
);

jest.mock('@/shared/native/engine', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/engine', [
    () => ({
      isEngineReady: () => true,
      getEngine: () => ({
        ...mockStagesNothing,
        getSetting: (key: string) => mockSettings.get(key),
        ...require('@/__tests__/__shared__/destinationLedger').destinationLedgerOver(mockSettings),
        setSetting: (key: string, value: string) => mockSettings.set(key, value),
        engineInstall: () => mockInstall,
        ...mockSealedRecord,
        runRecordBackup: () => mockRunRecordBackup(),
      }),
    }),
    () => ({
      isEngineReady: () => true,
      getEngine: () => ({
        ...mockStagesNothing,
        getSetting: (key: string) => mockSettings.get(key),
        ...require('@/__tests__/__shared__/destinationLedger').destinationLedgerOver(mockSettings),
        deleteSetting: (key: string) => mockSettings.delete(key),
        engineInstall: () => 1,
        setSetting: (key: string, value: string) => mockSettings.set(key, value),
        ...mockSealedRecord,
        runRecordBackup: (path: string) => mockRunRecordBackupAutoBackupCarriers(path),
      }),
    }),
    () => ({
      isEngineReady: () => true,
      getEngine: () => ({
        ...mockStagesNothing,
        getSetting: (key: string) => mockSettings.get(key),
        ...require('@/__tests__/__shared__/destinationLedger').destinationLedgerOver(mockSettings),
        deleteSetting: (key: string) => mockSettings.delete(key),
        engineInstall: () => 1,
        setSetting: (key: string, value: string) => mockSettings.set(key, value),
        ...mockSealedRecord,
        runRecordBackup: async () => {},
      }),
    }),
    () => ({
      isEngineReady: () => true,
      getEngine: () => ({
        ...mockStagesNothing,
        getSetting: (key: string) => mockSettings.get(key),
        ...require('@/__tests__/__shared__/destinationLedger').destinationLedgerOver(mockSettings),
        engineInstall: () => 1,
        setSetting: (key: string, value: string) => mockSettings.set(key, value),
        ...mockSealedRecord,
        runRecordBackup: (...args: unknown[]) => mockRunRecordBackupAutoBackupFailure(...args),
      }),
    }),
    () => ({
      isEngineReady: () => true,
      getEngine: () => ({
        ...mockStagesNothing,
        getSetting: (key: string) => mockSettings.get(key),
        ...require('@/__tests__/__shared__/destinationLedger').destinationLedgerOver(mockSettings),
        deleteSetting: (key: string) => mockSettings.delete(key),
        engineInstall: () => 1,
        setSetting: (key: string, value: string) => mockSettings.set(key, value),
        ...mockSealedRecord,
        runRecordBackup: (path: string) => mockRunRecordBackupAutoBackupOwedCopy(path),
      }),
    }),
    () => ({
      isEngineReady: () => true,
      getEngine: () => ({
        ...mockStagesNothing,
        getSetting: (key: string) => mockSettings.get(key),
        ...require('@/__tests__/__shared__/destinationLedger').destinationLedgerOver(mockSettings),
        setSetting: (key: string, value: string) => mockSettings.set(key, value),
        deleteSetting: (key: string) => mockSettings.delete(key),
        engineInstall: () => 1,
        ...mockSealedRecord,
        runRecordBackup: async (path: string) => {
          mockFilesAutoBackupReadBack.set(`file://${path.replace(/\.zip$/, '.sealed')}`, MOCK_ZIP);
        },
      }),
    }),
    () => ({
      isEngineReady: () => true,
      getEngine: () => ({
        ...mockStagesNothing,
        getSetting: (key: string) => mockSettings.get(key),
        ...require('@/__tests__/__shared__/destinationLedger').destinationLedgerOver(mockSettings),
        engineInstall: () => 1,
        setSetting: (key: string, value: string) => mockSettings.set(key, value),
        ...mockSealedRecord,
        runRecordBackup: (path: string, scope: number, seal?: unknown) =>
          mockRunRecordBackupAutoBackupRecordArchive(path, scope, seal),
      }),
    }),
    () => ({
      isEngineReady: () => true,
      getEngine: () => ({
        getSetting: (key: string) => mockSettings.get(key),
        ...require('@/__tests__/__shared__/destinationLedger').destinationLedgerOver(mockSettings),
        deleteSetting: (key: string) => mockSettings.delete(key),
        engineInstall: () => 1,
        setSetting: (key: string, value: string) => mockSettings.set(key, value),
        ...mockSealedRecord,
        runRecordBackup: (path: string) => mockRunRecordBackupAutoBackupRidePacks(path),
        runPackBackup: (dir: string, seal: unknown, carrierRides: string[]) =>
          mockRunPackBackup(dir, seal, carrierRides),
        packManifestName: () => CARRIED_MANIFEST,
        readManifestRides: (path: string, seal: unknown) => mockReadManifestRides(path, seal),
        runWellnessBackup: (dir: string, seal: unknown, chosen: boolean) =>
          mockRunWellnessBackup(dir, seal, chosen),
        markPackCarried: (name: string, took: string[], missed: string[]) =>
          mockMarkPackCarried(name, took, missed),
        packsOwedRepair: () => mockPacksOwedRepair(),
        healthBackupNoticeOwed: () => mockNoticeOwed(),
        acceptHealthBackupNotice: (kind: unknown) => mockAcceptNotice(kind),
        repairFromPack: (path: string, seal: unknown) => mockRepairFromPack(path, seal),
      }),
    }),
    () => ({
      isEngineReady: () => true,
      getEngine: () => ({
        ...mockStagesNothing,
        getSetting: (key: string) => mockSettings.get(key),
        ...require('@/__tests__/__shared__/destinationLedger').destinationLedgerOver(mockSettings),
        setSetting: (key: string, value: string) => mockSettings.set(key, value),
        deleteSetting: (key: string) => mockSettings.delete(key),
        engineInstall: () => 1,
        ...mockSealedRecord,
        runRecordBackup: async (path: string) => {
          mockFilesIcloudBackupCarrier.set(
            `file://${path.replace(/\.zip$/, '.sealed')}`,
            MOCK_ZIP_BYTES
          );
        },
      }),
    }),
  ])
);

jest.mock('@/features/settings/lib/autobackup/backupScopes', () => ({
  readBackupScopes: () => ({
    activity: mockActivityChosen.value,
    wellness: mockWellnessChosen.value,
  }),
  forgetBackupScopes: () => {
    mockActivityChosen.value = true;
    mockWellnessChosen.value = false;
  },
}));

jest.mock('expo-file-system/legacy', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('expo-file-system/legacy', [
    () => ({
      ...jest.requireActual('expo-file-system/legacy'),
      cacheDirectory: 'file:///cache/',
      documentDirectory: 'file:///docs/',
      getInfoAsync: jest.fn(async () => ({ exists: true, size: 4096 })),
      readDirectoryAsync: jest.fn(async () => []),
      writeAsStringAsync: jest.fn(async (path: string, value: string) => {
        mockFiles.set(path, value);
      }),
      copyAsync: jest.fn(async () => {}),
      deleteAsync: jest.fn(async (path: string) => {
        for (const file of mockFiles.keys()) {
          if (file === path || file.startsWith(path.endsWith('/') ? path : `${path}/`))
            mockFiles.delete(file);
        }
      }),
    }),
    () => ({
      ...jest.requireActual('expo-file-system/legacy'),
      documentDirectory: 'file:///docs/',
      cacheDirectory: 'file:///cache/',
      deleteAsync: jest.fn().mockResolvedValue(undefined),
      getInfoAsync: jest.fn().mockResolvedValue({ exists: true, size: 4096 }),
      copyAsync: jest.fn().mockResolvedValue(undefined),
      makeDirectoryAsync: jest.fn().mockResolvedValue(undefined),
      writeAsStringAsync: jest.fn().mockResolvedValue(undefined),
    }),
    () => ({
      ...jest.requireActual('expo-file-system/legacy'),
      documentDirectory: 'file:///docs/',
      cacheDirectory: 'file:///cache/',
      makeDirectoryAsync: jest.fn().mockResolvedValue(undefined),
      readDirectoryAsync: jest.fn().mockResolvedValue([]),
      deleteAsync: jest.fn().mockResolvedValue(undefined),
      getInfoAsync: jest.fn().mockResolvedValue({ exists: true, size: 4096 }),
      // A staged object opens with the sealed magic, which the carry checks before it is sent.
      readAsStringAsync: jest.fn().mockResolvedValue(Buffer.from('VQSEALED').toString('base64')),
    }),
    () => ({
      ...jest.requireActual('expo-file-system/legacy'),
      cacheDirectory: 'file:///cache/',
      documentDirectory: 'file:///docs/',
      getInfoAsync: jest.fn().mockResolvedValue({ exists: true, size: 4096 }),
      deleteAsync: jest.fn().mockResolvedValue(undefined),
    }),
    () => ({
      ...jest.requireActual('expo-file-system/legacy'),
      documentDirectory: 'file:///docs/',
      cacheDirectory: 'file:///cache/',
      makeDirectoryAsync: async () => undefined,
      getInfoAsync: async (uri: string) => {
        const bytes = mockFilesAutoBackupReadBack.get(uri);
        return bytes ? { exists: true, size: bytes.length } : { exists: false };
      },
      deleteAsync: async (uri: string) => {
        mockFilesAutoBackupReadBack.delete(uri);
      },
    }),
    () => ({
      ...jest.requireActual('expo-file-system/legacy'),
      documentDirectory: 'file:///docs/',
      cacheDirectory: 'file:///cache/',
      getInfoAsync: jest.fn().mockResolvedValue({ exists: true, size: 4096 }),
      deleteAsync: jest.fn().mockResolvedValue(undefined),
    }),
    () => ({
      ...jest.requireActual('expo-file-system/legacy'),
      documentDirectory: 'file:///docs/',
      cacheDirectory: 'file:///cache/',
      makeDirectoryAsync: async () => undefined,
      deleteAsync: async (uri: string) => {
        mockFilesIcloudBackupCarrier.delete(uri);
      },
      getInfoAsync: async (uri: string) => {
        const bytes = mockFilesIcloudBackupCarrier.get(uri);
        return bytes ? { exists: true, size: bytes.length } : { exists: false };
      },
    }),
  ])
);

jest.mock('@/features/settings/lib/autobackup/zipFingerprint', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/lib/autobackup/zipFingerprint',
    [
      () => ({
        ...jest.requireActual('@/features/settings/lib/autobackup/zipFingerprint'),
        zipFingerprint: async () => ({ sha256: '00', size: 4096 }),
      }),
      () => jest.requireActual('@/features/settings/lib/autobackup/zipFingerprint'),
      () => ({
        zipFingerprint: async (uri: string) => {
          const bytes = mockFilesIcloudBackupCarrier.get(uri);
          if (!bytes) throw new Error(`missing ${uri}`);
          const sha256 = jest
            .requireActual<typeof import('crypto')>('crypto')
            .createHash('sha256')
            .update(bytes)
            .digest('hex');
          return { sha256, size: bytes.length };
        },
      }),
    ]
  )
);

jest.mock('expo-network', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'expo-network',
    [
      () => jest.requireActual('expo-network'),
      () => ({
        ...jest.requireActual('expo-network'),
        getNetworkStateAsync: jest
          .fn()
          .mockResolvedValue({ isConnected: true, isInternetReachable: true }),
      }),
      () => ({
        ...jest.requireActual('expo-network'),
        getNetworkStateAsync: jest.fn(),
      }),
      () => ({
        ...jest.requireActual('expo-network'),
        getNetworkStateAsync: async () => ({ isConnected: true, isInternetReachable: true }),
      }),
      () => ({
        ...jest.requireActual('expo-network'),
        getNetworkStateAsync: jest.fn().mockResolvedValue({
          isConnected: true,
          isInternetReachable: true,
        }),
      }),
    ],
    1
  )
);

let mockDriveUnread = false;
let mockDriveAccountHeld: string | null = null;

jest.mock('@/features/settings/lib/autobackup/googleDriveAccount', () => ({
  ...jest.requireActual('@/features/settings/lib/autobackup/googleDriveAccount'),
  getGoogleDriveAccount: () => mockDriveAccountHeld,
  isGoogleDriveAccountUnread: () => mockDriveUnread,
}));

jest.mock('@/features/settings/lib/autobackup/webdavConfig', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/lib/autobackup/webdavConfig',
    [
      () => jest.requireActual('@/features/settings/lib/autobackup/webdavConfig'),
      () => ({
        ...jest.requireActual('@/features/settings/lib/autobackup/webdavConfig'),
        getWebdavConfig: () =>
          mockWebdavUrl ? { url: mockWebdavUrl, username: 'rider', password: 'pw' } : null,
        isWebdavConfigUnread: () => mockWebdavUnread,
      }),
      () => ({
        ...jest.requireActual('@/features/settings/lib/autobackup/webdavConfig'),
        getWebdavConfig: () => ({
          url: 'https://dav.example.org/files/rower',
          username: 'r',
          password: 'p',
        }),
      }),
    ],
    1
  )
);

jest.mock('@/shared/native/backupFolder', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/native/backupFolder',
    [
      () => jest.requireActual('@/shared/native/backupFolder'),
      () => ({
        ...jest.requireActual('@/shared/native/backupFolder'),
        heldBackupFolder: () => mockFolderUri,
        backupFolderTarget: () =>
          mockFolderUri ??
          (mockSharedFolder
            ? jest.requireActual('@/shared/native/backupFolder').SHARED_BACKUP_FOLDER
            : null),
        forgetBackupFolder: () => {
          mockFolderUri = null;
        },
      }),
      () => ({
        ...jest.requireActual('@/shared/native/backupFolder'),
        heldBackupFolder: () => 'content://tree/primary%3ARegatta',
        backupFolderTarget: () => 'content://tree/primary%3ARegatta',
      }),
    ],
    1
  )
);

jest.mock('@/features/settings/lib/autobackup/backends/folderBackend', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/lib/autobackup/backends/folderBackend',
    [
      () => jest.requireActual('@/features/settings/lib/autobackup/backends/folderBackend'),
      () => ({
        ...jest.requireActual('@/features/settings/lib/autobackup/backends/folderBackend'),
        forgetBackupFolder: () => {},
      }),
      () => ({
        folderBackend: mockUnsetCarrier('folder'),
        forgetBackupFolder: () => {},
        pickBackupFolder: async () => null,
        getBackupFolderName: () => null,
      }),
    ],
    1
  )
);

jest.mock('expo-file-system', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'expo-file-system',
    [
      () => jest.requireActual('expo-file-system'),
      () => ({
        File: class {
          uri: string;
          constructor(uri: string) {
            this.uri = uri;
          }
          async bytes(): Promise<Uint8Array> {
            const bytes = mockFilesAutoBackupReadBack.get(this.uri);
            if (!bytes) throw new Error(`missing ${this.uri}`);
            return bytes;
          }
          get size(): number {
            return mockFilesAutoBackupReadBack.get(this.uri)?.length ?? 0;
          }
          async digest(): Promise<string> {
            return 'stub';
          }
        },
      }),
    ],
    1
  )
);

jest.mock('expo-crypto', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'expo-crypto',
    [
      () => jest.requireActual('expo-crypto'),
      () => ({
        ...jest.requireActual('expo-crypto'),
        digest: async (_algorithm: string, data: Uint8Array) => {
          const hash = jest
            .requireActual<typeof import('crypto')>('crypto')
            .createHash('sha256')
            .update(data)
            .digest();
          return hash.buffer.slice(hash.byteOffset, hash.byteOffset + hash.byteLength);
        },
      }),
    ],
    1
  )
);

jest.mock('@/shared/native/backupExclusion', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/native/backupExclusion',
    [
      () => ({
        ...jest.requireActual('@/shared/native/backupExclusion'),
        excludeFromBackup: (path: string) => mockExcludeFromBackup(path),
      }),
      () => ({
        ...jest.requireActual('@/shared/native/backupExclusion'),
        excludeExistingFromBackup: (path: string) => mockExcludeExisting(path),
      }),
    ],
    1
  )
);

jest.mock('react-native-cloud-storage', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'react-native-cloud-storage',
    [
      () => jest.requireActual('react-native-cloud-storage'),
      () => ({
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
            const bytes = mockFilesIcloudBackupCarrier.get(`file://${local}`);
            if (!bytes) throw mockCloudError(`missing ${local}`, 'ERR_FILE_NOT_FOUND');
            mockCloud.dirs.add(mockParent(remote));
            mockCloud.files.set(
              remote,
              mockCloud.truncates ? bytes.slice(0, bytes.length - 2) : bytes
            );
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
            if (mockFilesIcloudBackupCarrier.has(`file://${local}`))
              throw mockCloudError(local, 'ERR_FILE_EXISTS');
            mockFilesIcloudBackupCarrier.set(`file://${local}`, bytes);
          },
          readFile: async (path: string) => {
            const bytes = mockCloud.files.get(path);
            if (!bytes) throw mockCloudError(`no file ${path}`, 'ERR_FILE_NOT_FOUND');
            return new TextDecoder().decode(bytes);
          },
          writeFile: async (path: string, data: string) => {
            mockCloud.writes.push(`writeFile ${path}`);
            mockCloud.files.set(path, new TextEncoder().encode(data));
            mockCloud.onDevice.add(path);
          },
          unlink: async (path: string) => {
            mockCloud.writes.push(`unlink ${path}`);
            mockCloud.unlinks.push(path);
            mockCloud.files.delete(path);
          },
        },
      }),
    ],
    1
  )
);

jest.mock('@/features/settings/lib/autobackup/backends/webdavBackend', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/lib/autobackup/backends/webdavBackend',
    [
      () => jest.requireActual('@/features/settings/lib/autobackup/backends/webdavBackend'),
      () => ({
        webdavBackend: mockUnsetCarrier('webdav'),
        testWebdavConnection: async () => ({ kind: 'ok' }),
      }),
    ],
    1
  )
);

jest.mock('@/features/settings/lib/autobackup/backends/googleDriveBackend', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/lib/autobackup/backends/googleDriveBackend',
    [
      () => jest.requireActual('@/features/settings/lib/autobackup/backends/googleDriveBackend'),
      () => ({
        googleDriveBackend: mockUnsetCarrier('googleDrive'),
        forgetGoogleDrive: async () => {},
        signInToGoogleDrive: async () => null,
        getGoogleDriveAccount: () => null,
        loadGoogleDriveAccount: async () => null,
        isGoogleDriveSupported: () => false,
      }),
    ],
    1
  )
);

const mockSettings = new Map<string, string>();

const mockFiles = new Map<string, string>();

let mockInstall = 1;

const mockRunRecordBackup = jest.fn(async () => {});

const mockCarriers: BackupBackend[] = [];

function deferred() {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<void>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

const upload = jest.fn(async (): Promise<string> => 'veloq-backup.zip');

const listBackups = jest.fn(async () => []);

const backend: BackupBackend = {
  id: 'held-remote',
  name: 'Held remote',
  isRemote: true,
  takes: () => true,
  isAvailable: async () => true,
  listBackups,
  upload,
  download: async () => {},
  putObject: async () => {},
  listObjects: async () => [],
  fetchObject: async () => {},
};

function wipe() {
  mockInstall += 1;
  mockSettings.clear();
  mockFiles.clear();
}

function expectNoSettings() {
  expect(getLastBackupTimestamp()).toBeNull();
  expect(getLastBackupFailure()).toBeNull();
  expect(isPlatformRecordAnswered()).toBe(false);
  expect([...mockSettings.keys()]).toEqual([]);
}

const NOTHING = { wroteZip: false, carriers: {} };

const mockRunRecordBackupAutoBackupCarriers = jest.fn(async (_path: string) => {});

function carrier(id: string, upload: BackupBackend['upload'], available = true): BackupBackend {
  return {
    id,
    name: id,
    isRemote: false,
    takes: () => true,
    isAvailable: async () => available,
    listBackups: async () => [],
    upload,
    download: async () => {},
    putObject: async () => {},
    listObjects: async () => [],
    fetchObject: async () => {},
  };
}

const webdavUpload = jest.fn(async (_path: string, _entry: unknown) => 'veloq-backup.zip');

const folderUpload = jest.fn(async (_path: string, _entry: unknown) => 'veloq-backup.zip');

let mockWebdavUrl: string | null = 'https://dav.example.org/files/rider';
let mockWebdavUnread = false;

let mockFolderUri: string | null = 'content://tree/primary%3ALogbook';
/** With no folder picked, whether a run writes to the shared Documents/Veloq. */
let mockSharedFolder = false;

function carrierAutoBackupDestinationStamps(
  id: string,
  upload: BackupBackend['upload']
): BackupBackend {
  return {
    id,
    name: id,
    isRemote: false,
    takes: () => true,
    isAvailable: async () => true,
    listBackups: async () => [],
    upload,
    download: async () => {},
    putObject: async () => {},
    listObjects: async () => [],
    fetchObject: async () => {},
  };
}

const RUN_AT = Date.parse('2026-05-04T06:30:00Z');

const mockRunRecordBackupAutoBackupFailure = jest.fn();

const uploadAutoBackupFailure = jest.fn();

const testBackend: BackupBackend = {
  id: 'test-remote',
  name: 'Test Remote',
  isRemote: false,
  takes: () => true,
  isAvailable: async () => true,
  listBackups: async () => [],
  upload: (localPath, metadata) => uploadAutoBackupFailure(localPath, metadata),
  download: async () => {},
  putObject: async () => {},
  listObjects: async () => [],
  fetchObject: async () => {},
};

const mockCarriersAutoBackupFailure: BackupBackend[] = [testBackend];

const mockRunRecordBackupAutoBackupOwedCopy = jest.fn(async (_path: string) => {});

const networkState = () => Network.getNetworkStateAsync as jest.Mock;

function radio(up: boolean) {
  networkState().mockResolvedValue({ isConnected: up, isInternetReachable: up });
}

function carrierAutoBackupOwedCopy(
  id: string,
  isRemote: boolean,
  upload: BackupBackend['upload']
): BackupBackend {
  return {
    id,
    name: id,
    isRemote,
    takes: () => true,
    isAvailable: async () => true,
    listBackups: async () => [],
    upload,
    download: async () => {},
    putObject: async () => {},
    listObjects: async () => [],
    fetchObject: async () => {},
  };
}

const remoteUpload = jest.fn(async (_path: string, _entry: unknown) => 'veloq-backup.zip');

async function settle() {
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve));
}

async function backUpNowOffline() {
  radio(false);
  const result = await performBackup(true);
  expect(result.carriers.webdav).toEqual({ status: 'skipped', reason: 'no-radio' });
  expect(remoteUpload).not.toHaveBeenCalled();
  expect(folderUpload).toHaveBeenCalledTimes(1);
  radio(true);
}

const MOCK_ZIP = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3, 4, 5, 6, 7, 8]);

const mockFilesAutoBackupReadBack = new Map<string, Uint8Array>();

type ReadBack = 'faithful' | 'altered' | 'truncated' | 'throws' | 'refused';

interface StubCarrier extends BackupBackend {
  readBack: ReadBack;
  /** What the carrier holds, by the id `upload` returned. */
  held: Map<string, Uint8Array>;
  downloads: { id: string; dest: string }[];
}

function stubCarrier(id: 'webdav' | 'folder'): StubCarrier {
  const carrier: StubCarrier = {
    id,
    name: id,
    isRemote: false,
    takes: () => true,
    readBack: 'faithful',
    held: new Map(),
    downloads: [],
    isAvailable: async () => true,
    listBackups: async () => [],
    async upload(localPath: string, entry: Omit<BackupEntry, 'id'>) {
      const backupId = `veloq-${entry.timestamp}.zip`;
      carrier.held.set(backupId, mockFilesAutoBackupReadBack.get(localPath)!);
      return backupId;
    },
    async download(backupId: string, destPath: string) {
      carrier.downloads.push({ id: backupId, dest: destPath });
      const held = carrier.held.get(backupId);
      if (carrier.readBack === 'refused') {
        throw new BackupTransferError('Download', 'auth', 'Download failed: 403', 403);
      }
      if (!held || carrier.readBack === 'throws') throw new Error('read refused');
      if (carrier.readBack === 'altered') {
        const altered = held.slice();
        altered[altered.length - 1] ^= 0xff;
        mockFilesAutoBackupReadBack.set(destPath, altered);
      } else if (carrier.readBack === 'truncated') {
        mockFilesAutoBackupReadBack.set(destPath, held.slice(0, held.length - 3));
      } else {
        mockFilesAutoBackupReadBack.set(destPath, held);
      }
    },
    putObject: async () => {},
    listObjects: async () => [],
    fetchObject: async () => {},
  };
  return carrier;
}

function owedCarriers(): string[] {
  const raw = mockSettings.get('__backup_owed_carriers');
  return raw ? (JSON.parse(raw) as string[]) : [];
}

function cacheFiles(): string[] {
  return [...mockFilesAutoBackupReadBack.keys()].filter((uri) => uri.startsWith('file:///cache/'));
}

let webdav: StubCarrier;

let folder: StubCarrier;

const mockRunRecordBackupAutoBackupRecordArchive = jest.fn(
  async (_path: string, _scope?: number, _seal?: unknown) => {}
);

/** What a record reads back as. A plain zip reads back as none, which a test sets for one call. */
const mockSealedKeyId = jest.fn(async (path: string): Promise<ArrayBuffer | undefined> => {
  // The engine opens a plain path, so a file:// URI names no file.
  if (path.startsWith('file://')) throw new Error('No such file or directory');
  return SEALED_KEY_ID;
});

const mockSealedRecord = { sealedKeyId: (path: string) => mockSealedKeyId(path) };

const mockExcludeExisting = jest.fn();

const mockExcludeFromBackup = jest.fn((path: string) => {
  mockCalls.push(`exclude:${path}`);
  return null;
});

const uploadAutoBackupRecordArchive = jest.fn(
  async (_path: string, _entry: unknown) => 'veloq-backup.zip'
);

const remoteBackend: BackupBackend = {
  id: 'test-remote',
  name: 'Test Remote',
  isRemote: true,
  takes: () => true,
  isAvailable: async () => true,
  listBackups: async () => [],
  upload: (path, entry) => uploadAutoBackupRecordArchive(path, entry),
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

const deleteAsync = () =>
  FileSystem.deleteAsync as jest.MockedFunction<typeof FileSystem.deleteAsync>;

const networkStateAutoBackupRecordArchive = () =>
  Network.getNetworkStateAsync as jest.MockedFunction<typeof Network.getNetworkStateAsync>;

function useBackend(id: string) {
  mockSettings.clear();
  mockCarriers.length = 0;
  mockCarriers.push(id === 'test-localish' ? localish : remoteBackend);
  mockSettings.set('__auto_backup_enabled', '1');
}

const mockCalls: string[] = [];

const mockRunRecordBackupAutoBackupRidePacks = jest.fn(async (_path: string) => {
  mockCalls.push('record');
});

const mockRunPackBackup = jest.fn();

/** The records each carrier lists, newest first, by carrier id. */
const mockBackupEntries = new Map<string, BackupEntry[]>();

/** The manifest name the held key gives, which a carrier holding the set lists. */
const CARRIED_MANIFEST = 'veloq-packs-held.manifest.sealed';

/** The objects each carrier holds before the run, by carrier id. */
const mockHeldObjects = new Map<string, string[]>();

/** The rides each fetched manifest lists, by the carrier id in its copy's path. */
const mockManifestRides = new Map<string, string[]>();

const mockReadManifestRides = jest.fn(async (path: string, _seal: unknown) => {
  const carrier = [...mockManifestRides.keys()].find((id) => path.includes(`listing-${id}-`));
  return carrier ? (mockManifestRides.get(carrier) ?? []) : [];
});

const mockRunWellnessBackup = jest.fn();

const mockWellnessChosen = { value: false };
const mockActivityChosen = { value: true };

const WELLNESS = 'veloq-wellness-abc.sealed';

const mockMarkPackCarried = jest.fn();

const mockPacksOwedRepair = jest.fn((): string[] => []);

const mockRepairFromPack = jest.fn(async (_path: string, _seal: unknown) => {
  mockCalls.push('repair');
  return 1;
});

const STAGING = 'file:///docs/veloq-ride-packs/';

const SEAL = { key: [1, 2, 3], keyId: SEALED_KEY_ID };

function staged(...names: string[]) {
  return {
    staged: names.map((name) => ({ name, bytes: 10, onlyFor: [] })),
    removed: [],
    months: Math.max(names.length - 1, 0),
    rides: 3,
    bytes: 10 * names.length,
  };
}

function carrierAutoBackupRidePacks(
  id: string,
  putObject: (name: string, path: string) => Promise<void>
): BackupBackend {
  return {
    id,
    name: id,
    isRemote: true,
    takes: () => true,
    isAvailable: async () => true,
    listBackups: async () => mockBackupEntries.get(id) ?? [],
    upload: async () => {
      mockCalls.push(`${id}:record`);
      return 'veloq-backup.zip';
    },
    download: async () => {},
    putObject: async (name, path) => {
      mockCalls.push(`${id}:${name}`);
      return putObject(name, path);
    },
    listObjects: async (prefix) =>
      (mockHeldObjects.get(id) ?? [])
        .filter((name) => name.startsWith(prefix))
        .map((name) => ({ name, sizeBytes: 10 })),
    fetchObject: async (name) => {
      mockCalls.push(`${id}:fetch:${name}`);
      if (name === CARRIED_MANIFEST && mockManifestFetchFails.has(id)) {
        throw new BackupTransferError('Download', 'auth', 'Download failed: 403', 403);
      }
    },
  };
}

/** The carriers whose manifest fetch fails. */
const mockManifestFetchFails = new Set<string>();

const okPut = async () => {};

let alphaPut: jest.Mock;

let betaPut: jest.Mock;

const MOCK_ZIP_BYTES = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 7, 7, 7, 7]);

const mockFilesIcloudBackupCarrier = new Map<string, Uint8Array>();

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

function mockUnsetCarrier(id: string) {
  return {
    id,
    name: id,
    isRemote: false,
    takes: () => true,
    isAvailable: async () => false,
    listBackups: async () => [],
    upload: async () => '',
    download: async () => {},
    delete: async () => {},
  };
}

const os = Platform.OS;

function onPlatform(platform: 'ios' | 'android'): void {
  Object.defineProperty(Platform, 'OS', { value: platform, configurable: true });
}

/** The record files in the container, without the sidecar kept beside each. */
function containerFiles(): string[] {
  return [...mockCloud.files.keys()].filter((path) => !path.endsWith('.meta.json'));
}

const ARCHIVE = 'veloq-2026-06-10T08-00-00-000Z.zip';

const OLDER = 'veloq-2026-06-03T08-00-00-000Z.zip';

function seedEarlierArchives(): void {
  mockCloud.dirs.add('/Veloq');
  mockCloud.files.set(`/Veloq/${ARCHIVE}`, MOCK_ZIP_BYTES);
  mockCloud.files.set(`/Veloq/${OLDER}`, MOCK_ZIP_BYTES);
}

afterAll(settleVariants);

describe('autoBackupAcrossWipe', () => {
  beforeAll(() => {
    useVariant('@/features/settings/lib/autobackup/backends/carriers', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('expo-file-system/legacy', 0);
    useVariant('@/features/settings/lib/autobackup/zipFingerprint', 0);
    useVariant('expo-network', 0);
    useVariant('@/features/settings/lib/autobackup/webdavConfig', 0);
    useVariant('@/shared/native/backupFolder', 0);
    useVariant('@/features/settings/lib/autobackup/backends/folderBackend', 0);
    useVariant('expo-file-system', 0);
    useVariant('expo-crypto', 0);
    useVariant('@/shared/native/backupExclusion', 0);
    useVariant('react-native-cloud-storage', 0);
    useVariant('@/features/settings/lib/autobackup/backends/webdavBackend', 0);
    useVariant('@/features/settings/lib/autobackup/backends/googleDriveBackend', 0);
  });

  beforeEach(() => {
    jest.clearAllMocks();
    mockSettings.clear();
    mockFiles.clear();
    mockInstall = 1;
    mockRunRecordBackup.mockImplementation(async () => {});
    upload.mockImplementation(async () => 'veloq-backup.zip');
    mockCarriers.length = 0;
    mockCarriers.push(backend);
    mockSettings.set('__auto_backup_enabled', '1');
  });

  // The stub carriers keep nothing, so every copy they hand back reads as the zip sent.

  it.each([false, true])(
    'drops settings and keeps remote data when an upload crosses a wipe (failure: %s)',
    async (fails) => {
      const started = deferred();
      const held = deferred();
      upload.mockImplementation(async () => {
        started.resolve();
        await held.promise;
        return 'veloq-backup.zip';
      });
      const backup = performBackup(true);
      await started.promise;
      wipe();
      if (fails) held.reject(transferFailure('Upload backup', 401));
      else held.resolve();

      await expect(backup).resolves.toEqual(NOTHING);
      expectNoSettings();
    }
  );

  it.each([false, true])(
    'writes nothing when an archive finishes after the wipe (rejected: %s)',
    async (rejects) => {
      const started = deferred();
      const held = deferred();
      mockRunRecordBackup.mockImplementation(async () => {
        started.resolve();
        await held.promise;
      });
      const backup = performBackup(true);
      await started.promise;
      wipe();
      if (rejects) held.reject(new Error('The library changed while the backup was written'));
      else held.resolve();

      await expect(backup).resolves.toEqual(NOTHING);
      expectNoSettings();
      expect(upload).not.toHaveBeenCalled();
    }
  );

  it('does not upload after the library changes during the availability check', async () => {
    mockCarriers[0] = {
      ...backend,
      isAvailable: async () => {
        wipe();
        return true;
      },
    };
    await expect(performBackup(true)).resolves.toEqual(NOTHING);
    expectNoSettings();
    expect(upload).not.toHaveBeenCalled();
  });

  it('can back up the next library after dropping an old upload', async () => {
    upload.mockImplementationOnce(async () => {
      wipe();
      return 'veloq-backup.zip';
    });
    await expect(performBackup(true)).resolves.toEqual(NOTHING);
    expectNoSettings();
    mockSettings.set('__auto_backup_enabled', '1');
    await expect(performBackup(true)).resolves.toMatchObject({ wroteZip: true });
    expect(getLastBackupTimestamp()).not.toBeNull();
    expect(isPlatformRecordAnswered()).toBe(true);
    expect(mockRunRecordBackup).toHaveBeenCalledTimes(2);
  });

  it('tries no further carrier once the library has changed under an earlier one', async () => {
    const second = jest.fn(async () => 'veloq-backup.zip');
    mockCarriers.push({ ...backend, id: 'second', upload: second });
    upload.mockImplementationOnce(async () => {
      wipe();
      return 'veloq-backup.zip';
    });
    await expect(performBackup(true)).resolves.toEqual(NOTHING);
    expect(second).not.toHaveBeenCalled();
    expectNoSettings();
  });

  it('does not start a queued archive after its library is wiped', async () => {
    const started = deferred();
    const held = deferred();
    const first = inBackupSlot(async () => {
      started.resolve();
      await held.promise;
    });
    await started.promise;
    const backup = performBackup(true);
    wipe();
    held.resolve();
    await first;
    await expect(backup).resolves.toEqual(NOTHING);
    expect(mockRunRecordBackup).not.toHaveBeenCalled();
    expectNoSettings();
  });
});

describe('autoBackupCarriers', () => {
  beforeAll(() => {
    useVariant('@/features/settings/lib/autobackup/backends/carriers', 0);
    useVariant('@/shared/native/engine', 1);
    useVariant('expo-file-system/legacy', 1);
    useVariant('@/features/settings/lib/autobackup/zipFingerprint', 0);
    useVariant('expo-network', 1);
    useVariant('@/features/settings/lib/autobackup/webdavConfig', 0);
    useVariant('@/shared/native/backupFolder', 0);
    useVariant('@/features/settings/lib/autobackup/backends/folderBackend', 0);
    useVariant('expo-file-system', 0);
    useVariant('expo-crypto', 0);
    useVariant('@/shared/native/backupExclusion', 0);
    useVariant('react-native-cloud-storage', 0);
    useVariant('@/features/settings/lib/autobackup/backends/webdavBackend', 0);
    useVariant('@/features/settings/lib/autobackup/backends/googleDriveBackend', 0);
  });

  /**
   * Scenario: the athlete has more than one carrier set up.
   * Expected behaviour: one run writes the zip once and hands it to every
   * available carrier, each on its own, and reports what each one did.
   */

  // The stub carriers keep nothing, so every copy they hand back reads as the zip sent.

  beforeEach(() => {
    jest.clearAllMocks();
    mockSettings.clear();
    mockSettings.set('__auto_backup_enabled', '1');
    webdavUpload.mockImplementation(async () => 'veloq-backup.zip');
    folderUpload.mockImplementation(async () => 'veloq-backup.zip');
    mockCarriers.length = 0;
    mockCarriers.push(carrier('webdav', webdavUpload), carrier('folder', folderUpload));
  });

  describe('automatic backup on Android before the device copy is chosen', () => {
    beforeEach(() => onPlatform('android'));
    afterEach(() => onPlatform(os as 'ios' | 'android'));

    it('writes no archive on a due trigger when nothing else is set up', async () => {
      mockCarriers.length = 0;
      mockCarriers.push(
        carrier('webdav', webdavUpload, false),
        carrier('folder', folderUpload, false)
      );

      const result = await performBackup();

      expect(result.wroteZip).toBe(false);
      expect(mockRunRecordBackupAutoBackupCarriers).not.toHaveBeenCalled();
    });

    it('writes the archive once the athlete has chosen the device copy', async () => {
      mockSettings.set('__backup_folder_on', '1');
      mockCarriers.length = 0;
      mockCarriers.push(carrier('folder', folderUpload));

      const result = await performBackup();

      expect(result.wroteZip).toBe(true);
      expect(folderUpload).toHaveBeenCalledTimes(1);
    });

    it('still makes the sealed file for a destination that is set up', async () => {
      mockCarriers.length = 0;
      mockCarriers.push(carrier('webdav', webdavUpload), carrier('folder', folderUpload, false));

      const result = await performBackup();

      expect(result.wroteZip).toBe(true);
      expect(webdavUpload).toHaveBeenCalledTimes(1);
    });

    it('still writes when the athlete asks with Back up now', async () => {
      mockCarriers.length = 0;
      mockCarriers.push(carrier('folder', folderUpload, false));

      const result = await performBackup(true);

      expect(result.wroteZip).toBe(true);
    });
  });

  describe('automatic backup carriers', () => {
    it('uploads the same zip to every available carrier', async () => {
      const result = await performBackup();

      expect(webdavUpload.mock.calls[0][0]).toBe('file:///docs/veloq-decisions.sealed');
      expect(folderUpload.mock.calls[0][0]).toBe('file:///docs/veloq-decisions.sealed');
      expect(result).toEqual({
        wroteZip: true,
        carriers: { webdav: { status: 'written' }, folder: { status: 'written' } },
      });
      expect(mockSettings.get('__last_auto_backup')).toBeDefined();
      expect(mockSettings.get('__last_auto_backup_sealed')).toBe('1');
    });

    it('opens and closes each destination through the engine, a failure with its kind', async () => {
      webdavUpload.mockRejectedValue(transferFailure('Upload backup', 401));

      await performBackup(true);

      // A clear forgets a failure with nothing sent, so it opens and closes no upload.
      const steps = (settings.backupDestinationStep as jest.Mock).mock.calls
        .filter(
          ([, step]: [string, { tag: string }]) => step.tag !== FfiDestinationStep_Tags.Cleared
        )
        .map(([id, step]: [string, { tag: string; inner?: unknown }]) => [
          id,
          step.tag,
          step.inner,
        ]);
      expect(steps).toEqual([
        ['device', FfiDestinationStep_Tags.Sent, { target: 'device', objects: 0, bytes: 0 }],
        ['webdav', FfiDestinationStep_Tags.Started, undefined],
        [
          'webdav',
          FfiDestinationStep_Tags.Failed,
          { kind: FfiBackupFailureKind.Auth, status: 401, asked: true },
        ],
        ['folder', FfiDestinationStep_Tags.Started, undefined],
        ['folder', FfiDestinationStep_Tags.Sent, { objects: 0, bytes: 0 }],
      ]);
      expect(getBackupFailures().webdav).toMatchObject({ kind: 'auth', status: 401 });
    });

    it('sends nothing more once the athlete stops the backup during an upload', async () => {
      // The engine answers the end of the first upload with the stop.
      const step = settings.backupDestinationStep as jest.Mock;
      const throughEngine = step.getMockImplementation();
      step.mockImplementation(
        (_id: string, next: { tag: string }) => next.tag === FfiDestinationStep_Tags.Started
      );
      try {
        const result = await performBackup(true);

        expect(webdavUpload).toHaveBeenCalledTimes(1);
        expect(folderUpload).not.toHaveBeenCalled();
        expect(result.carriers).toEqual({ webdav: { status: 'written' } });
      } finally {
        step.mockImplementation(throughEngine);
      }
    });

    it('owes a carrier whose setup could not be read, and leaves the stamp unwritten', async () => {
      let unread = true;
      mockCarriers.length = 0;
      mockCarriers.push({ ...carrier('webdav', webdavUpload, false), unread: () => unread });

      const result = await performBackup(true);

      expect(result.carriers.webdav).toEqual({ status: 'skipped', reason: 'unread' });
      expect(webdavUpload).not.toHaveBeenCalled();
      expect(owedCarriers()).toEqual(['webdav']);
      expect(mockSettings.get('__last_auto_backup')).toBeUndefined();

      unread = false;
      mockCarriers[0] = carrier('webdav', webdavUpload);
      const later = await performBackup(true);

      expect(later.carriers.webdav).toEqual({ status: 'written' });
      expect(owedCarriers()).toEqual([]);
      expect(mockSettings.get('__last_auto_backup')).toBeDefined();
    });

    it('skips a carrier that is read and absent, owes nothing and stamps', async () => {
      mockCarriers.length = 0;
      mockCarriers.push({ ...carrier('webdav', webdavUpload, false), unread: () => false });

      const result = await performBackup(true);

      expect(result.carriers.webdav).toEqual({ status: 'skipped', reason: 'unavailable' });
      expect(owedCarriers()).toEqual([]);
      expect(mockSettings.get('__last_auto_backup')).toBeDefined();
    });

    it('settles a carrier before it asks whether the carrier is available', async () => {
      const calls: string[] = [];
      mockCarriers.length = 0;
      mockCarriers.push({
        ...carrier('webdav', webdavUpload),
        settle: async () => {
          calls.push('settle');
        },
        isAvailable: async () => {
          calls.push('isAvailable');
          return true;
        },
      });

      await performBackup(true);

      expect(calls.slice(0, 2)).toEqual(['settle', 'isAvailable']);
    });

    it('keeps writing to the other carrier when one is rejected permanently', async () => {
      webdavUpload.mockRejectedValue(new BackupTransferError('upload', 'auth', 'rejected', 401));

      const result = await performBackup();

      expect(folderUpload).toHaveBeenCalledTimes(1);
      expect(result.carriers.folder).toEqual({ status: 'written' });
      expect(result.carriers.webdav).toEqual({ status: 'failed', kind: 'auth' });
      expect(Object.keys(getBackupFailures())).toEqual(['webdav']);
      expect(getLastBackupFailure()).toMatchObject({ kind: 'auth', status: 401 });
    });

    it('stamps the schedule once one carrier took the zip, so a passing failure on another does not rewrite it on the next trigger', async () => {
      folderUpload.mockRejectedValue(new BackupTransferError('upload', 'server', 'timed out', 503));

      await performBackup();
      expect(mockSettings.get('__last_auto_backup')).toBeDefined();
      expect(webdavUpload).toHaveBeenCalledTimes(1);

      await performBackup();

      expect(webdavUpload).toHaveBeenCalledTimes(1);
      expect(folderUpload).toHaveBeenCalledTimes(2);
    });

    it('leaves the schedule due when no carrier took the zip', async () => {
      webdavUpload.mockRejectedValue(new BackupTransferError('upload', 'server', 'timed out', 503));
      folderUpload.mockRejectedValue(new BackupTransferError('upload', 'server', 'timed out', 503));

      await performBackup();

      expect(mockSettings.get('__last_auto_backup')).toBeUndefined();
    });

    /**
     * Scenario: the only destination refuses the copy for good, as a full server does.
     * Expected behaviour: the schedule waits for the next daily slot, so a second trigger writes no
     * archive and sends nothing; the last-backup date stays unset, a passing failure keeps its
     * retry, Back Up Now still goes, and the next day goes again.
     */
    describe('a destination that refuses the copy for good', () => {
      const day = 86_400_000;

      beforeEach(() => {
        mockCarriers.length = 0;
        mockCarriers.push(carrier('webdav', webdavUpload));
      });

      it('waits for the next daily slot and keeps the last-backup date unset', async () => {
        webdavUpload.mockRejectedValue(new BackupTransferError('upload', 'quota', 'full', 507));
        const now = jest.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000);

        await performBackup();
        await performBackup();

        expect(webdavUpload).toHaveBeenCalledTimes(1);
        expect(mockRunRecordBackupAutoBackupCarriers).toHaveBeenCalledTimes(1);
        expect(getLastBackupTimestamp()).toBeNull();

        await performBackup(true);
        expect(webdavUpload).toHaveBeenCalledTimes(2);

        now.mockReturnValue(1_800_000_000_000 + day + 1);
        await performBackup();
        expect(webdavUpload).toHaveBeenCalledTimes(3);
        now.mockRestore();
      });

      it('retries a failure that passes on every trigger', async () => {
        webdavUpload.mockRejectedValue(
          new BackupTransferError('upload', 'server', 'timed out', 503)
        );

        await performBackup();
        await performBackup();

        expect(webdavUpload).toHaveBeenCalledTimes(2);
      });

      it('runs again once the destination is set up again', async () => {
        webdavUpload.mockRejectedValue(new BackupTransferError('upload', 'quota', 'full', 507));

        await performBackup();
        forgetBackupAttempt();
        await performBackup();

        expect(webdavUpload).toHaveBeenCalledTimes(2);
      });
    });

    it('clears a carrier failure once that carrier writes again', async () => {
      webdavUpload.mockRejectedValueOnce(
        new BackupTransferError('upload', 'auth', 'rejected', 401)
      );
      await performBackup(true);
      await performBackup(true);

      expect(getBackupFailures()).toEqual({});
    });

    it('keeps a passing failure on record from its first day, shows it once it has lasted days, and clears it on success', async () => {
      const firstDay = 1_800_000_000_000;
      const day = 86_400_000;
      webdavUpload.mockRejectedValue(new BackupTransferError('upload', 'transport', 'dropped'));

      const now = jest.spyOn(Date, 'now').mockReturnValue(firstDay);
      await performBackup(true);
      expect(getBackupFailures()).toEqual({});

      now.mockReturnValue(firstDay + 7 * day);
      await performBackup(true);
      expect(getBackupFailures().webdav).toMatchObject({ kind: 'transport', since: firstDay });

      webdavUpload.mockImplementation(async () => 'veloq-backup.zip');
      await performBackup(true);
      expect(getBackupFailures()).toEqual({});
      expect(getRecordedFailures()).toEqual({});
      now.mockRestore();
    });

    it('skips a carrier that is not set up and reports it', async () => {
      mockCarriers[1] = carrier('folder', folderUpload, false);

      const result = await performBackup();

      expect(folderUpload).not.toHaveBeenCalled();
      expect(result.carriers.folder).toEqual({ status: 'skipped', reason: 'unavailable' });
      expect(result.carriers.webdav).toEqual({ status: 'written' });
    });

    it('writes nothing while the switch is off, and a forced run writes the zip and uploads', async () => {
      mockSettings.set('__auto_backup_enabled', '0');

      expect(await performBackup()).toEqual({ wroteZip: false, carriers: {} });
      expect(mockRunRecordBackupAutoBackupCarriers).not.toHaveBeenCalled();
      expect(webdavUpload).not.toHaveBeenCalled();
      expect(folderUpload).not.toHaveBeenCalled();

      const forced = await performBackup(true);
      expect(mockRunRecordBackupAutoBackupCarriers).toHaveBeenCalledTimes(1);
      expect(forced.wroteZip).toBe(true);
      expect(webdavUpload).toHaveBeenCalledTimes(1);
      expect(folderUpload).toHaveBeenCalledTimes(1);
    });

    it('never writes under the old backups directory, whatever the retired setting says', async () => {
      mockSettings.set('__backup_backend', 'local');
      mockCarriers.length = 0;

      await performBackup();

      expect(FileSystem.copyAsync).not.toHaveBeenCalled();
      expect(FileSystem.writeAsStringAsync).not.toHaveBeenCalled();
      expect(FileSystem.makeDirectoryAsync).not.toHaveBeenCalledWith(
        expect.stringMatching(/backups/),
        expect.anything()
      );
    });

    it('retires the carrier choice at launch and keeps the switch', () => {
      mockSettings.set('__backup_backend', 'webdav');

      cleanUpRetiredBackupSettings();

      expect(mockSettings.has('__backup_backend')).toBe(false);
      expect(mockSettings.get('__auto_backup_enabled')).toBe('1');
    });
  });
});

describe('autoBackupDestinationStamps', () => {
  beforeAll(() => {
    useVariant('@/features/settings/lib/autobackup/backends/carriers', 0);
    useVariant('@/shared/native/engine', 2);
    useVariant('expo-file-system/legacy', 2);
    useVariant('@/features/settings/lib/autobackup/zipFingerprint', 0);
    useVariant('expo-network', 1);
    useVariant('@/features/settings/lib/autobackup/webdavConfig', 1);
    useVariant('@/shared/native/backupFolder', 1);
    useVariant('@/features/settings/lib/autobackup/backends/folderBackend', 0);
    useVariant('expo-file-system', 0);
    useVariant('expo-crypto', 0);
    useVariant('@/shared/native/backupExclusion', 0);
    useVariant('react-native-cloud-storage', 0);
    useVariant('@/features/settings/lib/autobackup/backends/webdavBackend', 0);
    useVariant('@/features/settings/lib/autobackup/backends/googleDriveBackend', 0);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  /**
   * Scenario: the backup screen shows, on each destination, when it last
   * received a backup.
   * Expected behaviour: a run stamps the device backup when it writes the zip
   * and each carrier when that carrier takes it, and a stamp belongs to the
   * server or folder it was written to, so a new one starts with none.
   */

  // The stub carriers keep nothing, so every copy they hand back reads as the zip sent.

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(Date, 'now').mockReturnValue(RUN_AT);
    mockSettings.clear();
    mockSettings.set('__auto_backup_enabled', '1');
    mockWebdavUrl = 'https://dav.example.org/files/rider';
    mockWebdavUnread = false;
    mockDriveUnread = false;
    mockDriveAccountHeld = null;
    mockFolderUri = 'content://tree/primary%3ALogbook';
    mockSharedFolder = false;
    webdavUpload.mockImplementation(async () => 'veloq-backup.zip');
    folderUpload.mockImplementation(async () => 'veloq-backup.zip');
    mockCarriers.length = 0;
    mockCarriers.push(
      carrierAutoBackupDestinationStamps('webdav', webdavUpload),
      carrierAutoBackupDestinationStamps('folder', folderUpload)
    );
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('has no stamp on any destination before the first run', () => {
    expect(getDestinationLastBackup('device')).toBeNull();
    expect(getDestinationLastBackup('webdav')).toBeNull();
    expect(getDestinationLastBackup('folder')).toBeNull();
    expect(hasOffPhoneBackup()).toBe(false);
  });

  it('holds a copy off the phone once a carrier took the zip', async () => {
    await performBackup(true);

    expect(hasOffPhoneBackup()).toBe(true);
  });

  it('counts the copy on the phone itself as no copy off it', async () => {
    webdavUpload.mockRejectedValue(new BackupTransferError('upload', 'auth', 'rejected', 401));
    folderUpload.mockRejectedValue(new BackupTransferError('upload', 'auth', 'rejected', 401));

    await performBackup(true);

    expect(getDestinationLastBackup('device')).toBe(RUN_AT);
    expect(hasOffPhoneBackup()).toBe(false);
  });

  it('names the off-phone places holding a copy, for the confirm to read before a wipe', async () => {
    await performBackup(true);

    expect(offPhonePlacesHoldingBackups()).toEqual(['webdav', 'folder']);
  });

  it('names no off-phone place when every carrier refused the copy', async () => {
    webdavUpload.mockRejectedValue(new BackupTransferError('upload', 'auth', 'rejected', 401));
    folderUpload.mockRejectedValue(new BackupTransferError('upload', 'auth', 'rejected', 401));

    await performBackup(true);

    expect(offPhonePlacesHoldingBackups()).toEqual([]);
  });

  it('names iCloud Drive when an earlier build left copies there', () => {
    mockSettings.set(
      '__last_backup_by_destination',
      JSON.stringify({ icloud: { at: RUN_AT, to: ICLOUD_CONTAINER } })
    );

    expect(offPhonePlacesHoldingBackups()).toEqual(['icloud']);
  });

  it('stamps the device backup and every carrier that took the zip', async () => {
    await performBackup(true);

    expect(getDestinationLastBackup('device')).toBe(RUN_AT);
    expect(getDestinationLastBackup('webdav')).toBe(RUN_AT);
    expect(getDestinationLastBackup('folder')).toBe(RUN_AT);
  });

  it('leaves a carrier that failed on its previous stamp while the others move on', async () => {
    await performBackup(true);
    const later = RUN_AT + 86_400_000;
    (Date.now as jest.Mock).mockReturnValue(later);
    webdavUpload.mockRejectedValue(new BackupTransferError('upload', 'auth', 'rejected', 401));

    await performBackup(true);

    expect(getDestinationLastBackup('webdav')).toBe(RUN_AT);
    expect(getDestinationLastBackup('folder')).toBe(later);
    expect(getDestinationLastBackup('device')).toBe(later);
  });

  it('keeps the WebDAV stamp when a stored http server moves to its own https form', async () => {
    mockWebdavUrl = 'http://dav.example.org/files/rider';
    await performBackup(true);

    carryWebdavStamp('http://dav.example.org/files/rider', 'https://dav.example.org/files/rider');
    mockWebdavUrl = 'https://dav.example.org/files/rider';

    expect(getDestinationLastBackup('webdav')).toBe(RUN_AT);
  });

  it('starts an address that is not the https form of the stored server with no stamp', async () => {
    mockWebdavUrl = 'http://dav.example.org/files/rider';
    await performBackup(true);

    carryWebdavStamp('http://dav.example.org/files/rider', 'https://dav.example.net/files/other');
    mockWebdavUrl = 'https://dav.example.net/files/other';

    expect(getDestinationLastBackup('webdav')).toBeNull();
  });

  it('shows no stamp for a WebDAV server or folder other than the one written to', async () => {
    await performBackup(true);

    mockWebdavUrl = 'https://dav.example.net/files/other';
    mockFolderUri = 'content://tree/primary%3AArchive';

    expect(getDestinationLastBackup('webdav')).toBeNull();
    expect(getDestinationLastBackup('folder')).toBeNull();
    expect(getDestinationLastBackup('device')).toBe(RUN_AT);
  });

  it('keeps a WebDAV stamp through a prune while the server config is unread', async () => {
    await performBackup(true);

    mockWebdavUnread = true;
    mockWebdavUrl = null;
    pruneStaleDestinationStamps();
    expect(getDestinationLastBackup('webdav')).toBeNull();

    mockWebdavUnread = false;
    mockWebdavUrl = 'https://dav.example.org/files/rider';
    expect(getDestinationLastBackup('webdav')).toBe(RUN_AT);
  });

  it('shows no stamp on a carrier that is no longer set up', async () => {
    await performBackup(true);

    mockWebdavUrl = null;
    mockFolderUri = null;

    expect(getDestinationLastBackup('webdav')).toBeNull();
    expect(getDestinationLastBackup('folder')).toBeNull();
  });

  it('forgets every stamp with the carriers', async () => {
    await performBackup(true);

    forgetBackupCarrier();
    mockWebdavUrl = 'https://dav.example.org/files/rider';
    mockFolderUri = 'content://tree/primary%3ALogbook';

    expect(getDestinationLastBackup('device')).toBeNull();
    expect(getDestinationLastBackup('webdav')).toBeNull();
    expect(getDestinationLastBackup('folder')).toBeNull();
  });

  describe('a failure that belongs to a target', () => {
    const DAY_MS = 86_400_000;

    it('ends with its destination, and a replacement starts a run of its own', () => {
      recordBackupFailure(
        'folder',
        new BackupTransferError('Back up', 'folder_unavailable', 'gone')
      );
      mockFolderUri = null;
      expect(getBackupFailures()).toEqual({});

      mockFolderUri = 'content://tree/primary%3AArchive';
      expect(getBackupFailures()).toEqual({});
      recordBackupFailure(
        'folder',
        new BackupTransferError('Back up', 'folder_unavailable', 'gone')
      );
      expect(getBackupFailures().folder).toMatchObject({ since: RUN_AT });
    });

    it('ends when the server is removed or changed, and waits while it is unread', () => {
      recordBackupFailure('webdav', new BackupTransferError('Upload', 'quota', 'full', 507));
      mockWebdavUnread = true;
      mockWebdavUrl = null;
      expect(getBackupFailures().webdav).toBeDefined();

      mockWebdavUnread = false;
      expect(getBackupFailures()).toEqual({});
      mockWebdavUrl = 'https://dav.example.net/files/other';
      expect(getBackupFailures()).toEqual({});
    });

    it('ends an objects failure once no object scope is on', () => {
      recordBackupFailure('webdav:objects', new BackupTransferError('Packs', 'auth', 'no', 401));
      expect(getBackupFailures()['webdav:objects']).toBeDefined();

      mockActivityChosen.value = false;
      try {
        expect(getBackupFailures()).toEqual({});
      } finally {
        mockActivityChosen.value = true;
      }
    });

    it('records an untyped error as one that passes, told after days', () => {
      const now = jest.spyOn(Date, 'now').mockReturnValue(RUN_AT);
      recordBackupFailure('folder', new Error('write failed'));
      expect(getBackupFailures()).toEqual({});
      now.mockReturnValue(RUN_AT + 4 * DAY_MS);
      recordBackupFailure('folder', new Error('write failed'));
      expect(getBackupFailures().folder).toMatchObject({ since: RUN_AT });
    });

    it('records a full folder as out of room', () => {
      recordBackupFailure('folder', new Error('write failed: No space left on device'));
      expect(getRecordedFailures().folder?.kind).toBe('quota');
    });

    it('words a folder failure without a server', () => {
      expect(failureMessageKeyFor('folder', 'quota')).toBe('backup.backupFailedFolderWrite');
      expect(failureMessageKeyFor('folder', 'transport')).toBe('backup.backupFailedFolderWrite');
      expect(failureMessageKeyFor('webdav', 'transport')).toBe('backup.backupFailedTransport');
    });

    it('lifts the one-day hold when the folder changes', () => {
      writeBackupAttempt();
      expect(backupAttemptHolds(DAY_MS)).toBe(true);
      mockFolderUri = 'content://tree/primary%3AArchive';
      expect(backupAttemptHolds(DAY_MS)).toBe(false);
    });
  });

  describe('a recovery key that could not be read', () => {
    beforeEach(() => onPlatform('android'));
    afterEach(() => onPlatform(os as 'ios' | 'android'));

    it('is forgotten by the next good read, with automatic backup off and nothing due', async () => {
      mockSettings.set('__auto_backup_enabled', '0');
      setBackupSealSource(async () => {
        throw new Error('keystore locked');
      });
      await expect(performBackup()).rejects.toThrow('keystore locked');
      expect(getBackupFailures().key).toMatchObject({ kind: 'device' });
      expect(getBackupFailures().device).toBeUndefined();

      setBackupSealSource(async () => sealedRecordSeal());
      await performBackup();

      expect(getBackupFailures()).toEqual({});
    });

    it('records nothing when no destination is chosen, whether or not the key reads', async () => {
      mockCarriers.length = 0;
      mockCarriers.push(carrier('webdav', jest.fn(), false), carrier('folder', jest.fn(), false));
      setBackupSealSource(async () => {
        throw new Error('keystore locked');
      });

      const result = await performBackup();

      expect(result.wroteZip).toBe(false);
      expect(getBackupFailures()).toEqual({});
    });

    it('leaves a standing archive failure alone on a run that is skipped', async () => {
      mockSettings.set('__auto_backup_enabled', '0');
      recordDeviceFailure();

      await performBackup();

      expect(getBackupFailures().device).toBeDefined();
    });
  });

  describe('the date the settings row shows', () => {
    const DAY_MS = 86_400_000;

    it('shows the phone alone when no place off the phone is set up', async () => {
      mockWebdavUrl = null;
      mockFolderUri = null;

      await performBackup(true);

      expect(getDestinationLastBackup('device')).toBe(RUN_AT);
      expect(backupRowDate()).toEqual({ kind: 'phoneOnly' });
    });

    it('shows the phone alone when the only copy is in the shared Documents/Veloq folder, which the delete confirm still names', async () => {
      mockWebdavUrl = null;
      mockFolderUri = null;
      mockSharedFolder = true;

      await performBackup(true);

      expect(getDestinationLastBackup('folder')).toBe(RUN_AT);
      expect(backupRowDate()).toEqual({ kind: 'phoneOnly' });
      expect(offPhonePlacesHoldingBackups()).toEqual(['folder']);
    });

    it("shows the phone alone when the picked folder is Documents/Veloq on the phone's own storage", async () => {
      mockWebdavUrl = null;
      mockFolderUri =
        'content://com.android.externalstorage.documents/tree/primary%3ADocuments%2FVeloq';

      await performBackup(true);

      expect(getDestinationLastBackup('folder')).toBe(RUN_AT);
      expect(backupRowDate()).toEqual({ kind: 'phoneOnly' });
    });

    it('shows the phone alone for an iPhone folder the phone judged to be on its own storage', async () => {
      mockWebdavUrl = null;
      mockFolderUri = 'Ym9va21hcmstb24tbXktaXBob25l';
      mockSettings.set('__backup_folder_on_phone', '1');

      await performBackup(true);

      expect(getDestinationLastBackup('folder')).toBe(RUN_AT);
      expect(backupRowDate()).toEqual({ kind: 'phoneOnly' });
    });

    it('shows a date for an iPhone folder the phone judged to be in another provider', async () => {
      mockWebdavUrl = null;
      mockFolderUri = 'Ym9va21hcmstb3RoZXItcHJvdmlkZXI=';
      mockSettings.set('__backup_folder_on_phone', '0');

      await performBackup(true);

      expect(backupRowDate()).toEqual({ kind: 'date', at: RUN_AT });
    });

    it('treats an iPhone folder not yet judged as on the phone, never as safe', async () => {
      mockWebdavUrl = null;
      mockFolderUri = 'Ym9va21hcmstdW5qdWRnZWQ=';

      await performBackup(true);

      expect(backupRowDate()).toEqual({ kind: 'phoneOnly' });
    });

    it('shows a date for a picked folder on a removable card, which survives losing the phone', async () => {
      mockWebdavUrl = null;
      mockFolderUri = 'content://com.android.externalstorage.documents/tree/1A2B-3C4D%3AVeloq';

      await performBackup(true);

      expect(backupRowDate()).toEqual({ kind: 'date', at: RUN_AT });
    });

    it('shows the server date rather than an older copy in the shared folder on this phone', async () => {
      mockFolderUri = null;
      mockSharedFolder = true;
      (Date.now as jest.Mock).mockReturnValue(RUN_AT - 60 * DAY_MS);
      webdavUpload.mockRejectedValue(new BackupTransferError('upload', 'auth', 'rejected', 401));
      await performBackup(true);
      (Date.now as jest.Mock).mockReturnValue(RUN_AT);
      webdavUpload.mockImplementation(async () => 'veloq-backup.zip');
      folderUpload.mockRejectedValue(new BackupTransferError('upload', 'auth', 'rejected', 401));

      await performBackup(true);

      expect(getDestinationLastBackup('folder')).toBe(RUN_AT - 60 * DAY_MS);
      expect(backupRowDate()).toEqual({ kind: 'date', at: RUN_AT });
    });

    it('shows the date of an iCloud Drive copy when no other place is set up', () => {
      mockWebdavUrl = null;
      mockFolderUri = null;
      mockSettings.set(
        '__last_backup_by_destination',
        JSON.stringify({ icloud: { at: RUN_AT, to: ICLOUD_CONTAINER } })
      );

      expect(backupRowDate()).toEqual({ kind: 'date', at: RUN_AT });
    });

    it('shows the phone alone once iCloud Drive is switched off, though its old copies stay named for a wipe', () => {
      mockWebdavUrl = null;
      mockFolderUri = null;
      mockSettings.set(
        '__last_backup_by_destination',
        JSON.stringify({ icloud: { at: RUN_AT, to: ICLOUD_CONTAINER } })
      );
      mockSettings.set('__backup_icloud_enabled', '0');

      expect(backupRowDate()).toEqual({ kind: 'phoneOnly' });
      expect(offPhonePlacesHoldingBackups()).toEqual(['icloud']);
    });

    it('shows the oldest stamp among the places set up, so a WebDAV copy 60 days old is not hidden by a folder copy today', async () => {
      (Date.now as jest.Mock).mockReturnValue(RUN_AT - 60 * DAY_MS);
      await performBackup(true);
      (Date.now as jest.Mock).mockReturnValue(RUN_AT);
      webdavUpload.mockRejectedValue(new BackupTransferError('upload', 'auth', 'rejected', 401));

      await performBackup(true);

      expect(getDestinationLastBackup('folder')).toBe(RUN_AT);
      expect(backupRowDate()).toEqual({ kind: 'date', at: RUN_AT - 60 * DAY_MS });
    });

    it('shows never when a place set up has not yet taken a copy', async () => {
      folderUpload.mockRejectedValue(new BackupTransferError('upload', 'auth', 'rejected', 401));

      await performBackup(true);

      expect(backupRowDate()).toEqual({ kind: 'never' });
    });

    it('shows nothing yet while the WebDAV config is unread', () => {
      mockWebdavUnread = true;

      expect(backupRowDate()).toEqual({ kind: 'unknown' });
    });
  });

  describe('pruning the stamps of a target that changed', () => {
    const stored = () =>
      JSON.parse(mockSettings.get('__last_backup_by_destination') ?? '{}') as Record<
        string,
        unknown
      >;

    it('removes the stamp of a server or folder other than the one written to', async () => {
      await performBackup(true);
      mockWebdavUrl = 'https://dav.example.net/files/other';
      mockFolderUri = 'content://tree/primary%3AArchive';

      pruneStaleDestinationStamps();

      expect(Object.keys(stored())).toEqual(['device']);
    });

    it('removes the stamp of a carrier that is no longer set up', async () => {
      await performBackup(true);
      mockWebdavUrl = null;

      pruneStaleDestinationStamps();

      expect(Object.keys(stored()).sort()).toEqual(['device', 'folder']);
    });

    it('keeps every stamp whose target is unchanged, and a second prune changes nothing', async () => {
      await performBackup(true);
      const before = mockSettings.get('__last_backup_by_destination');

      pruneStaleDestinationStamps();
      pruneStaleDestinationStamps();

      expect(mockSettings.get('__last_backup_by_destination')).toBe(before);
    });

    it('keeps the Drive stamp while the Drive account is unread, and drops it once read as another account', () => {
      mockSettings.set(
        '__last_backup_by_destination',
        JSON.stringify({ googleDrive: { at: RUN_AT, to: 'rider@example.org' } })
      );
      mockDriveUnread = true;

      pruneStaleDestinationStamps();

      expect(Object.keys(stored())).toEqual(['googleDrive']);

      mockDriveUnread = false;
      mockDriveAccountHeld = 'rider@example.org';
      pruneStaleDestinationStamps();
      expect(Object.keys(stored())).toEqual(['googleDrive']);

      mockDriveAccountHeld = 'other@example.org';
      pruneStaleDestinationStamps();
      expect(Object.keys(stored())).toEqual([]);
    });

    it('shows nothing yet while the Drive account is unread', () => {
      mockWebdavUrl = null;
      mockFolderUri = null;
      mockDriveUnread = true;

      expect(backupRowDate()).toEqual({ kind: 'unknown' });
    });

    it('does nothing when no stamp was ever written', () => {
      pruneStaleDestinationStamps();

      expect(mockSettings.has('__last_backup_by_destination')).toBe(false);
    });
  });
});

describe('autoBackupFailure', () => {
  beforeAll(() => {
    useVariant('@/features/settings/lib/autobackup/backends/carriers', 1);
    useVariant('@/shared/native/engine', 3);
    useVariant('expo-file-system/legacy', 3);
    useVariant('@/features/settings/lib/autobackup/zipFingerprint', 0);
    useVariant('expo-network', 0);
    useVariant('@/features/settings/lib/autobackup/webdavConfig', 0);
    useVariant('@/shared/native/backupFolder', 0);
    useVariant('@/features/settings/lib/autobackup/backends/folderBackend', 0);
    useVariant('expo-file-system', 0);
    useVariant('expo-crypto', 0);
    useVariant('@/shared/native/backupExclusion', 0);
    useVariant('react-native-cloud-storage', 0);
    useVariant('@/features/settings/lib/autobackup/backends/webdavBackend', 0);
    useVariant('@/features/settings/lib/autobackup/backends/googleDriveBackend', 0);
  });

  /**
   * Scenario: a backup destination rejects the upload.
   * Expected behaviour: the last-backup timestamp stays where it was, so the 24h
   * throttle cannot hide a failure for a day, and a failure the user has to act
   * on is kept for the settings screen to read.
   */

  // The stub carriers keep nothing, so every copy they hand back reads as the zip sent.

  beforeEach(() => {
    mockSettings.clear();
    uploadAutoBackupFailure.mockReset();
    mockRunRecordBackupAutoBackupFailure.mockReset().mockResolvedValue(undefined);
  });

  describe('performBackup', () => {
    it('records an address failure for a switched-on carrier whose address is refused', async () => {
      const refused: BackupBackend = {
        ...testBackend,
        id: 'test-refused',
        isAvailable: async () => false,
        addressProblem: () => true,
      };
      mockCarriersAutoBackupFailure.push(refused);
      try {
        const result = await performBackup(true);

        expect(result).toMatchObject({
          carriers: { 'test-refused': { status: 'failed', kind: 'address' } },
        });
        expect(getLastBackupFailure()).toMatchObject({ kind: 'address' });
      } finally {
        mockCarriersAutoBackupFailure.pop();
      }
    });

    it('leaves the last-backup timestamp alone when the upload is rejected', async () => {
      uploadAutoBackupFailure.mockRejectedValue(transferFailure('Upload backup', 401));

      await expect(performBackup(true)).resolves.toMatchObject({ wroteZip: true });

      expect(getLastBackupTimestamp()).toBeNull();
      expect(getLastBackupFailure()).toMatchObject({ kind: 'auth', status: 401 });
    });

    it('does not overwrite an older timestamp on a later failure', async () => {
      mockSettings.set('__last_auto_backup', '1000');
      uploadAutoBackupFailure.mockRejectedValue(transferFailure('Upload backup', 507));

      await expect(performBackup(true)).resolves.toMatchObject({ wroteZip: true });

      expect(getLastBackupTimestamp()).toBe(1000);
      expect(getLastBackupFailure()?.kind).toBe('quota');
    });

    it('keeps quiet about a transient failure', async () => {
      uploadAutoBackupFailure.mockRejectedValue(
        transportFailure('Upload backup', new Error('socket hang up'))
      );

      await expect(performBackup(true)).resolves.toMatchObject({ wroteZip: true });

      expect(getLastBackupFailure()).toBeNull();
    });

    it('records the timestamp and clears a standing failure on success', async () => {
      mockSettings.set(
        '__last_backup_failure',
        JSON.stringify({ kind: 'auth', status: 401, at: 5 })
      );
      uploadAutoBackupFailure.mockResolvedValue('veloq-backup.zip');

      await expect(performBackup(true)).resolves.toMatchObject({ wroteZip: true });

      expect(getLastBackupTimestamp()).toBeGreaterThan(0);
      expect(getLastBackupFailure()).toBeNull();
    });

    it('records a device failure when the engine cannot write the record archive', async () => {
      mockRunRecordBackupAutoBackupFailure.mockRejectedValue(new Error('no space left on device'));

      await expect(performBackup(true)).rejects.toThrow('no space left on device');

      expect(getBackupFailures().device).toMatchObject({ kind: 'device' });
      expect(getLastBackupTimestamp()).toBeNull();
    });

    it('records a device failure when the archive is not there afterwards', async () => {
      (FileSystem.getInfoAsync as jest.Mock).mockResolvedValueOnce({ exists: false });

      await expect(performBackup(true)).rejects.toThrow('Record archive was not created');

      expect(getBackupFailures().device).toMatchObject({ kind: 'device' });
    });

    it('clears the device failure when a later run writes the archive', async () => {
      mockRunRecordBackupAutoBackupFailure.mockRejectedValueOnce(
        new Error('no space left on device')
      );
      await expect(performBackup(true)).rejects.toThrow();
      expect(getBackupFailures().device).toBeDefined();
      uploadAutoBackupFailure.mockResolvedValue('veloq-backup.zip');

      await expect(performBackup(true)).resolves.toMatchObject({ wroteZip: true });

      expect(getBackupFailures().device).toBeUndefined();
    });

    it('keeps a carrier failure when the device failure clears', async () => {
      mockSettings.set(
        '__last_backup_failure',
        JSON.stringify({
          device: { kind: 'device', status: null, at: 5 },
          'test-remote': { kind: 'auth', status: 401, at: 6 },
        })
      );
      uploadAutoBackupFailure.mockRejectedValue(transferFailure('Upload backup', 401));

      await performBackup(true);

      expect(Object.keys(getBackupFailures())).toEqual(['test-remote']);
    });

    it('keeps a standing device failure when the run is skipped', async () => {
      mockRunRecordBackupAutoBackupFailure.mockRejectedValueOnce(
        new Error('no space left on device')
      );
      await expect(performBackup(true)).rejects.toThrow();
      mockSettings.set('__auto_backup_enabled', '1');
      mockSettings.set('__last_auto_backup', String(Date.now()));

      await performBackup();

      expect(getBackupFailures().device).toBeDefined();
    });
  });
});

describe('autoBackupOwedCopy', () => {
  beforeAll(() => {
    useVariant('@/features/settings/lib/autobackup/backends/carriers', 0);
    useVariant('@/shared/native/engine', 4);
    useVariant('expo-file-system/legacy', 2);
    useVariant('@/features/settings/lib/autobackup/zipFingerprint', 0);
    useVariant('expo-network', 2);
    useVariant('@/features/settings/lib/autobackup/webdavConfig', 0);
    useVariant('@/shared/native/backupFolder', 0);
    useVariant('@/features/settings/lib/autobackup/backends/folderBackend', 1);
    useVariant('expo-file-system', 0);
    useVariant('expo-crypto', 0);
    useVariant('@/shared/native/backupExclusion', 0);
    useVariant('react-native-cloud-storage', 0);
    useVariant('@/features/settings/lib/autobackup/backends/webdavBackend', 0);
    useVariant('@/features/settings/lib/autobackup/backends/googleDriveBackend', 0);
  });

  /**
   * Scenario: Back Up Now runs with automatic backup off while a remote carrier
   * cannot take the zip, because the radio is down or the server did not answer.
   * Expected behaviour: the copy stays owed, the next reconnect, sync, foreground
   * or background sends it to that carrier alone, whatever the switch says, and
   * once it lands nothing more is retried.
   */

  // The stub carriers keep nothing, so every copy they hand back reads as the zip sent.

  /** Let a fire-and-forget trigger run its backup to the end. */

  beforeEach(() => {
    jest.clearAllMocks();
    mockSettings.clear();
    mockSettings.set('__auto_backup_enabled', '0');
    radio(true);
    remoteUpload.mockImplementation(async () => 'veloq-backup.zip');
    folderUpload.mockImplementation(async () => 'veloq-backup.zip');
    mockCarriers.length = 0;
    mockCarriers.push(
      carrierAutoBackupOwedCopy('webdav', true, remoteUpload),
      carrierAutoBackupOwedCopy('folder', false, folderUpload)
    );
  });

  describe('a remote copy Back Up Now could not send', () => {
    it.each([
      ['reconnect', onBackupReconnect],
      ['sync', onSyncComplete],
      ['foreground', onAppForeground],
      ['background', onAppBackground],
    ])('is sent on the next %s with the switch off, to that carrier alone', async (_, trigger) => {
      await backUpNowOffline();

      trigger();
      await settle();

      expect(remoteUpload).toHaveBeenCalledTimes(1);
      expect(remoteUpload.mock.calls[0][0]).toBe('file:///docs/veloq-decisions.sealed');
      expect(folderUpload).toHaveBeenCalledTimes(1);
    });

    it('drops a copy the schedule owed when automatic backup goes off, and keeps one Back up now owed', async () => {
      mockSettings.set('__auto_backup_enabled', '1');
      radio(false);
      await performBackup();
      expect(owedCarriers()).toEqual(['webdav']);
      setAutoBackupEnabled(false);
      expect(owedCarriers()).toEqual([]);

      await performBackup(true);
      expect(owedCarriers()).toEqual(['webdav']);
      setAutoBackupEnabled(false);
      expect(owedCarriers()).toEqual(['webdav']);
    });

    it('is sent once, and a later trigger retries nothing', async () => {
      await backUpNowOffline();

      onBackupReconnect();
      await settle();
      onBackupReconnect();
      onAppForeground();
      onSyncComplete();
      await settle();

      expect(remoteUpload).toHaveBeenCalledTimes(1);
      expect(mockRunRecordBackupAutoBackupOwedCopy).toHaveBeenCalledTimes(2);
    });

    it('waits while the radio is still down, writing no archive', async () => {
      await backUpNowOffline();
      radio(false);

      onAppForeground();
      onAppBackground();
      await settle();

      expect(remoteUpload).not.toHaveBeenCalled();
      expect(mockRunRecordBackupAutoBackupOwedCopy).toHaveBeenCalledTimes(1);

      radio(true);
      onBackupReconnect();
      await settle();
      expect(remoteUpload).toHaveBeenCalledTimes(1);
    });

    it('leaves the schedule due while the only copy owed waits on the radio', async () => {
      mockCarriers[1] = { ...mockCarriers[1]!, isAvailable: async () => false };
      radio(false);

      const result = await performBackup(true);

      expect(result.carriers.webdav).toEqual({ status: 'skipped', reason: 'no-radio' });
      expect(owedCarriers()).toEqual(['webdav']);
      expect(getLastBackupTimestamp()).toBeNull();
    });

    it('is retried after a transient failure, and dropped after a permanent one', async () => {
      remoteUpload.mockRejectedValueOnce(
        new BackupTransferError('upload', 'transport', 'unreachable')
      );
      await performBackup(true);
      expect(remoteUpload).toHaveBeenCalledTimes(1);

      remoteUpload.mockRejectedValueOnce(
        new BackupTransferError('upload', 'auth', 'rejected', 401)
      );
      onAppForeground();
      await settle();
      expect(remoteUpload).toHaveBeenCalledTimes(2);

      onAppForeground();
      onBackupReconnect();
      await settle();
      expect(remoteUpload).toHaveBeenCalledTimes(2);
    });

    it('reads the server config again on foreground, and again only while it is unread', async () => {
      const read = jest.spyOn(webdavConfig, 'ensureWebdavConfigRead');
      mockSettings.set('__last_auto_backup', String(Date.now()));

      onAppForeground();
      await settle();

      expect(read).toHaveBeenCalledTimes(1);
      read.mockRestore();
    });

    it('stays owed while the retry still cannot reach the server', async () => {
      remoteUpload.mockRejectedValue(new BackupTransferError('upload', 'transport', 'unreachable'));
      await performBackup(true);
      onBackupReconnect();
      await settle();
      expect(remoteUpload).toHaveBeenCalledTimes(2);

      remoteUpload.mockImplementation(async () => 'veloq-backup.zip');
      onAppForeground();
      await settle();
      expect(remoteUpload).toHaveBeenCalledTimes(3);
      expect(folderUpload).toHaveBeenCalledTimes(1);
    });

    it('is forgotten with the carriers, so the next athlete inherits no retry', async () => {
      await backUpNowOffline();

      forgetBackupCarrier();
      onBackupReconnect();
      onAppForeground();
      await settle();

      expect(remoteUpload).not.toHaveBeenCalled();
    });

    it('is dropped when the carrier is removed before the retry', async () => {
      await backUpNowOffline();
      mockCarriers[0] = { ...mockCarriers[0], isAvailable: async () => false };

      onBackupReconnect();
      await settle();
      mockCarriers[0] = carrierAutoBackupOwedCopy('webdav', true, remoteUpload);
      onBackupReconnect();
      await settle();

      expect(remoteUpload).not.toHaveBeenCalled();
    });

    it('owes nothing when every carrier took the zip', async () => {
      await performBackup(true);

      onBackupReconnect();
      onAppForeground();
      await settle();

      expect(remoteUpload).toHaveBeenCalledTimes(1);
      expect(mockRunRecordBackupAutoBackupOwedCopy).toHaveBeenCalledTimes(1);
    });
  });

  describe('Back Up Now during a run that pays only an owed copy', () => {
    /** Hold the next remote upload until the returned release is called. */
    function holdRemoteUpload(): () => void {
      let release: () => void = () => {};
      remoteUpload.mockImplementationOnce(
        () =>
          new Promise<string>((resolve) => {
            release = () => resolve('veloq-backup.zip');
          })
      );
      return () => release();
    }

    async function until(condition: () => boolean, what: string) {
      for (let i = 0; i < 300 && !condition(); i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      if (!condition()) throw new Error(`${what} never happened`);
    }

    it('reaches every carrier and reports each one, not the narrower run', async () => {
      await backUpNowOffline();
      const release = holdRemoteUpload();

      onBackupReconnect();
      await until(() => remoteUpload.mock.calls.length === 1, 'the owed upload');
      const forced = performBackup(true);
      release();
      const result = await forced;

      expect(remoteUpload).toHaveBeenCalledTimes(2);
      expect(folderUpload).toHaveBeenCalledTimes(2);
      expect(result.wroteZip).toBe(true);
      expect(result.carriers).toEqual({
        webdav: { status: 'written' },
        folder: { status: 'written' },
      });
    });

    it('never asks for a second archive while the first is still being written', async () => {
      await backUpNowOffline();
      const release = holdRemoteUpload();

      onBackupReconnect();
      await until(() => remoteUpload.mock.calls.length === 1, 'the owed upload');
      const forced = performBackup(true);
      await settle();

      expect(mockRunRecordBackupAutoBackupOwedCopy).toHaveBeenCalledTimes(2);
      release();
      await forced;
      expect(mockRunRecordBackupAutoBackupOwedCopy).toHaveBeenCalledTimes(3);
    });

    it('shares one forced run between two taps', async () => {
      await backUpNowOffline();
      const release = holdRemoteUpload();

      onBackupReconnect();
      await until(() => remoteUpload.mock.calls.length === 1, 'the owed upload');
      const first = performBackup(true);
      const second = performBackup(true);
      release();
      const [a, b] = await Promise.all([first, second]);

      expect(b).toBe(a);
      expect(mockRunRecordBackupAutoBackupOwedCopy).toHaveBeenCalledTimes(3);
      expect(folderUpload).toHaveBeenCalledTimes(2);
    });

    it('runs its own backup when the run it met turns out not to be due', async () => {
      await backUpNowOffline();
      let answerRadio: (up: boolean) => void = () => {};
      networkState().mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            answerRadio = (up) => resolve({ isConnected: up, isInternetReachable: up });
          })
      );
      radio(false);
      const checksBefore = networkState().mock.calls.length;

      onAppForeground();
      await until(() => networkState().mock.calls.length > checksBefore, 'the radio check');
      const forced = performBackup(true);
      answerRadio(false);
      const result = await forced;

      expect(result.wroteZip).toBe(true);
      expect(folderUpload).toHaveBeenCalledTimes(2);
      expect(result.carriers.folder).toEqual({ status: 'written' });
      expect(result.carriers.webdav).toEqual({ status: 'skipped', reason: 'no-radio' });
    });

    it('is joined by a later automatic trigger rather than run beside', async () => {
      await backUpNowOffline();
      const release = holdRemoteUpload();

      onBackupReconnect();
      await until(() => remoteUpload.mock.calls.length === 1, 'the owed upload');
      const forced = performBackup(true);
      const automatic = performBackup();
      release();

      await expect(automatic).resolves.toBe(await forced);
      expect(mockRunRecordBackupAutoBackupOwedCopy).toHaveBeenCalledTimes(3);
    });
  });
});

describe('autoBackupReadBack', () => {
  beforeAll(() => {
    useVariant('@/features/settings/lib/autobackup/backends/carriers', 0);
    useVariant('@/shared/native/engine', 5);
    useVariant('expo-file-system/legacy', 4);
    useVariant('@/features/settings/lib/autobackup/zipFingerprint', 1);
    useVariant('expo-network', 3);
    useVariant('@/features/settings/lib/autobackup/webdavConfig', 2);
    useVariant('@/shared/native/backupFolder', 2);
    useVariant('@/features/settings/lib/autobackup/backends/folderBackend', 0);
    useVariant('expo-file-system', 1);
    useVariant('expo-crypto', 1);
    useVariant('@/shared/native/backupExclusion', 0);
    useVariant('react-native-cloud-storage', 0);
    useVariant('@/features/settings/lib/autobackup/backends/webdavBackend', 0);
    useVariant('@/features/settings/lib/autobackup/backends/googleDriveBackend', 0);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  /**
   * Scenario: a carrier says it took the zip, but what it holds is truncated,
   * altered or cannot be fetched again.
   *
   * Expected behaviour: a run reads every carrier's copy back and compares it
   * with the zip it sent before stamping the destination. A copy that differs or
   * cannot be read back is a failed write of kind `unverified`: the destination
   * keeps its previous stamp, the carrier stays owed so the next trigger sends
   * the zip again, and the temporary copy is deleted either way.
   */

  /** Every file on the device by uri, the record zip among them. */

  /** How a carrier answers when the run asks for its copy back. */

  /** Files left in the cache, where the read-back copies are taken. */

  beforeEach(() => {
    jest.spyOn(Date, 'now').mockReturnValue(RUN_AT);
    mockSettings.clear();
    mockFilesAutoBackupReadBack.clear();
    mockSettings.set('__auto_backup_enabled', '1');
    webdav = stubCarrier('webdav');
    folder = stubCarrier('folder');
    mockCarriers.length = 0;
    mockCarriers.push(webdav, folder);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('stamps a carrier whose copy reads back the same, after fetching the id it wrote', async () => {
    const result = await performBackup(true);

    expect(result.carriers).toEqual({
      webdav: { status: 'written' },
      folder: { status: 'written' },
    });
    expect(webdav.downloads.map((d) => d.id)).toEqual([...webdav.held.keys()]);
    expect(folder.downloads.map((d) => d.id)).toEqual([...folder.held.keys()]);
    expect(getDestinationLastBackup('webdav')).toBe(RUN_AT);
    expect(getDestinationLastBackup('folder')).toBe(RUN_AT);
    expect(getLastBackupTimestamp()).toBe(RUN_AT);
    expect(owedCarriers()).toEqual([]);
    expect(cacheFiles()).toEqual([]);
  });

  it.each<ReadBack>(['altered', 'truncated', 'throws'])(
    'reports a copy that reads back %s as unverified, leaves it unstamped and owed, while the other carrier settles the schedule',
    async (readBack) => {
      webdav.readBack = readBack;

      const result = await performBackup(true);

      expect(result.carriers.webdav).toEqual({ status: 'failed', kind: 'unverified' });
      expect(result.carriers.folder).toEqual({ status: 'written' });
      expect(getDestinationLastBackup('webdav')).toBeNull();
      expect(getDestinationLastBackup('folder')).toBe(RUN_AT);
      expect(owedCarriers()).toEqual(['webdav']);
      // The folder took the zip, so the schedule is settled. The owed carrier is retried alone.
      expect(getLastBackupTimestamp()).toBe(RUN_AT);
      // It passes on its own, so nothing stands on the settings screen.
      expect(getBackupFailures()).toEqual({});
      expect(cacheFiles()).toEqual([]);
    }
  );

  it('sends an owed copy again on the next trigger and stamps it once it reads back the same', async () => {
    await performBackup(true);
    const failedAt = RUN_AT + 60_000;
    (Date.now as jest.Mock).mockReturnValue(failedAt);
    webdav.readBack = 'altered';
    await performBackup(true);
    expect(owedCarriers()).toEqual(['webdav']);

    const later = RUN_AT + 120_000;
    (Date.now as jest.Mock).mockReturnValue(later);
    webdav.readBack = 'faithful';
    const retry = await performBackup();

    expect(retry.carriers).toEqual({ webdav: { status: 'written' } });
    expect(getDestinationLastBackup('webdav')).toBe(later);
    expect(getDestinationLastBackup('folder')).toBe(failedAt);
    expect(owedCarriers()).toEqual([]);
    expect(getLastBackupTimestamp()).toBe(later);
  });

  it('keeps a carrier on its previous stamp when a later copy does not read back', async () => {
    await performBackup(true);
    const later = RUN_AT + 86_400_000;
    (Date.now as jest.Mock).mockReturnValue(later);
    folder.readBack = 'truncated';

    await performBackup(true);

    expect(getDestinationLastBackup('folder')).toBe(RUN_AT);
    expect(getDestinationLastBackup('webdav')).toBe(later);
  });

  it('keeps the kind of a transfer failure from the read-back, stores it and does not resend on the next trigger', async () => {
    webdav.readBack = 'refused';

    const result = await performBackup(true);

    expect(result.carriers.webdav).toEqual({ status: 'failed', kind: 'auth' });
    expect(getBackupFailures().webdav?.kind).toBe('auth');
    expect(getDestinationLastBackup('webdav')).toBeNull();
    expect(owedCarriers()).toEqual([]);
    expect(cacheFiles()).toEqual([]);

    const uploadsBefore = webdav.held.size;
    (Date.now as jest.Mock).mockReturnValue(RUN_AT + 60_000);
    await performBackup();
    expect(webdav.downloads.length).toBe(uploadsBefore);
  });
});

describe('autoBackupRecordArchive', () => {
  beforeAll(() => {
    useVariant('@/features/settings/lib/autobackup/backends/carriers', 0);
    useVariant('@/shared/native/engine', 6);
    useVariant('expo-file-system/legacy', 5);
    useVariant('@/features/settings/lib/autobackup/zipFingerprint', 0);
    useVariant('expo-network', 4);
    useVariant('@/features/settings/lib/autobackup/webdavConfig', 0);
    useVariant('@/shared/native/backupFolder', 0);
    useVariant('@/features/settings/lib/autobackup/backends/folderBackend', 0);
    useVariant('expo-file-system', 0);
    useVariant('expo-crypto', 0);
    useVariant('@/shared/native/backupExclusion', 1);
    useVariant('react-native-cloud-storage', 0);
    useVariant('@/features/settings/lib/autobackup/backends/webdavBackend', 0);
    useVariant('@/features/settings/lib/autobackup/backends/googleDriveBackend', 0);
  });

  /**
   * Auto-backup writes the native record archive before uploading it. A failed
   * upload must leave that archive available to platform backup, and a remote
   * destination with no radio must still refresh the platform copy.
   */

  // The stub carriers keep nothing, so every copy they hand back reads as the zip sent.

  beforeEach(() => {
    jest.clearAllMocks();
    networkStateAutoBackupRecordArchive().mockResolvedValue({
      isConnected: true,
      isInternetReachable: true,
    } as never);
    uploadAutoBackupRecordArchive.mockImplementation(async () => 'veloq-backup.zip');
    useBackend('test-remote');
  });

  describe('the record archive used by auto-backup', () => {
    beforeEach(() => {
      mockSealedKeyId.mockClear();
    });

    describe('a sealed record on the phone from another library', () => {
      const OTHER_KEY_ID = new Uint8Array([9, 9, 9, 9]).buffer;

      it('is not overwritten while the offer is unanswered, and the run records a device failure', async () => {
        mockSealedKeyId.mockImplementationOnce(async () => OTHER_KEY_ID);
        mockRunRecordBackupAutoBackupRecordArchive.mockClear();

        await expect(performBackup(true)).rejects.toThrow(/another library/);

        expect(mockRunRecordBackupAutoBackupRecordArchive).not.toHaveBeenCalled();
        expect(uploadAutoBackupRecordArchive).not.toHaveBeenCalled();
        expect(getRecordedFailures()[DEVICE_FAILURE_ID]).toBeDefined();
        expect(isPlatformRecordAnswered()).toBe(false);
      });

      it('stays refused when a card for another place is answered', async () => {
        mockSealedKeyId.mockImplementationOnce(async () => OTHER_KEY_ID);
        mockRunRecordBackupAutoBackupRecordArchive.mockClear();
        markPlatformRecordAnswered();

        await expect(performBackup(true)).rejects.toThrow(/another library/);

        expect(mockRunRecordBackupAutoBackupRecordArchive).not.toHaveBeenCalled();
      });

      it('is overwritten once the athlete replaces it, and the run reads no key id first', async () => {
        mockRunRecordBackupAutoBackupRecordArchive.mockClear();
        answerForeignRecord();

        await performBackup(true);

        expect(mockRunRecordBackupAutoBackupRecordArchive).toHaveBeenCalledTimes(1);
        expect(mockSealedKeyId).toHaveBeenCalledTimes(1);
      });

      it('is overwritten when it names this run’s key', async () => {
        mockRunRecordBackupAutoBackupRecordArchive.mockClear();

        await performBackup(true);

        expect(mockRunRecordBackupAutoBackupRecordArchive).toHaveBeenCalledTimes(1);
      });

      it('is overwritten when no record can be read', async () => {
        mockRunRecordBackupAutoBackupRecordArchive.mockClear();
        mockSealedKeyId.mockImplementationOnce(async () => {
          throw new Error('No such file or directory');
        });

        await performBackup(true);

        expect(mockRunRecordBackupAutoBackupRecordArchive).toHaveBeenCalledTimes(1);
      });
    });

    it('sends nothing to any carrier, and records a device failure, when the record is not sealed', async () => {
      answerForeignRecord();
      mockSealedKeyId.mockImplementationOnce(async () => undefined);

      await expect(performBackup(true)).rejects.toThrow(/not sealed under this run's key/);

      expect(uploadAutoBackupRecordArchive).not.toHaveBeenCalled();
      expect(getRecordedFailures()[DEVICE_FAILURE_ID]).toBeDefined();
    });

    it('sends nothing to any carrier when the record is sealed under another run key', async () => {
      answerForeignRecord();
      mockSealedKeyId.mockImplementationOnce(async () => new Uint8Array([9, 9, 9, 9]).buffer);

      await expect(performBackup(true)).rejects.toThrow(/not sealed under this run's key/);

      expect(uploadAutoBackupRecordArchive).not.toHaveBeenCalled();
    });

    it('hands the sealed file to every carrier once the run is sealed, under the sealed name', async () => {
      const seal = sealedRecordSeal();
      setBackupSealSource(async () => seal);

      await performBackup();

      expect(mockRunRecordBackupAutoBackupRecordArchive).toHaveBeenCalledWith(
        '/docs/veloq-decisions.zip',
        expect.anything(),
        seal
      );
      expect(FileSystem.getInfoAsync).toHaveBeenCalledWith('file:///docs/veloq-decisions.sealed');
      expect(uploadAutoBackupRecordArchive).toHaveBeenCalledWith(
        'file:///docs/veloq-decisions.sealed',
        expect.objectContaining({ sealed: true })
      );
    });

    it("reads an old record's key id through a plain path, so a carrier's prune can tell its records apart", async () => {
      const seen: (string | null)[] = [];
      const pruning: BackupBackend = {
        ...remoteBackend,
        prune: async (_written, keyIdOf) => {
          seen.push((await keyIdOf?.('veloq-old.sealed')) ?? null);
        },
      };
      mockCarriers.length = 0;
      mockCarriers.push(pruning);
      setBackupSealSource(async () => sealedRecordSeal());
      mockSealedKeyId.mockImplementation(async (path: string) => {
        if (path.includes('prune-') && path.startsWith('file://')) {
          throw new Error('a uri is not a path');
        }
        return SEALED_KEY_ID;
      });

      await performBackup(true);

      mockSealedKeyId.mockImplementation(async () => SEALED_KEY_ID);
      expect(seen).toEqual([expect.stringMatching(/^[0-9a-f]+$/)]);
    });

    it('leaves the plain zips a carrier holds alone once the sealed copy is verified', async () => {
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

      await performBackup(true);

      expect(deleteBackup).not.toHaveBeenCalled();
    });

    it('does not write over an unverified copy whose delete was refused', async () => {
      const deleteBackup = jest.fn(async (_id: string) => {
        throw new Error('delete refused');
      });
      mockCarriers.length = 0;
      mockCarriers.push({ ...remoteBackend, deleteBackup });
      uploadAutoBackupRecordArchive.mockRejectedValueOnce(new Error('cut short'));
      await performBackup(true);
      uploadAutoBackupRecordArchive.mockClear();

      const run = await performBackup(true);

      expect(uploadAutoBackupRecordArchive).not.toHaveBeenCalled();
      expect(run.carriers['test-remote']?.status).toBe('failed');
    });

    it('keeps the plain zips when the sealed upload fails', async () => {
      const deleteBackup = jest.fn(async (_id: string) => {});
      mockCarriers.length = 0;
      mockCarriers.push({ ...remoteBackend, deleteBackup });
      setBackupSealSource(async () => sealedRecordSeal());
      uploadAutoBackupRecordArchive.mockRejectedValueOnce(new Error('upload refused'));

      await performBackup(true);

      expect(deleteBackup).not.toHaveBeenCalled();
    });

    it('writes, sends and marks nothing while the recovery key is not saved', async () => {
      setBackupSealSource(async () => SEAL_WITHHELD);

      const result = await performBackup(true);

      expect(result).toEqual({ wroteZip: false, carriers: {}, waitingOnRecoveryKey: true });
      expect(mockRunRecordBackupAutoBackupRecordArchive).not.toHaveBeenCalled();
      expect(uploadAutoBackupRecordArchive).not.toHaveBeenCalled();
      expect(mockExcludeExisting).not.toHaveBeenCalled();
    });

    it('reports the backup as paused for the recovery key after a scheduled run waits on it, and clears once a sealed run completes', async () => {
      setBackupSealSource(async () => SEAL_WITHHELD);

      await performBackup();
      expect(isBackupPausedForRecoveryKey()).toBe(true);

      setBackupSealSource(async () => sealedRecordSeal());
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

        setBackupSealSource(async () => sealedRecordSeal());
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

      expect(mockRunRecordBackupAutoBackupRecordArchive).toHaveBeenCalledWith(
        '/docs/veloq-decisions.zip',
        expect.anything(),
        expect.anything()
      );
      expect(uploadAutoBackupRecordArchive).toHaveBeenCalledWith(
        'file:///docs/veloq-decisions.sealed',
        expect.anything()
      );
      expect(uploadAutoBackupRecordArchive.mock.calls[0][1]).toMatchObject({ sizeBytes: 4096 });
      expect(uploadAutoBackupRecordArchive.mock.calls[0][1]).not.toHaveProperty('schemaVersion');
    });
    it('marks the platform archive as this library its own, so it is never offered back', async () => {
      networkStateAutoBackupRecordArchive().mockResolvedValue({
        isConnected: false,
        isInternetReachable: false,
      } as never);

      await performBackup();

      expect(mockSettings.get('__platform_record_answered')).toBe('1');
    });

    it('keeps the native archive when the upload succeeds', async () => {
      await performBackup();

      expect(deleteAsync()).not.toHaveBeenCalledWith(
        'file:///docs/veloq-decisions.zip',
        expect.anything()
      );
    });

    it('keeps the native archive when the upload throws', async () => {
      uploadAutoBackupRecordArchive.mockRejectedValueOnce(new Error('upload refused'));

      await expect(performBackup()).resolves.toMatchObject({
        wroteZip: true,
        carriers: { 'test-remote': { status: 'failed', kind: 'unknown' } },
      });

      expect(deleteAsync()).not.toHaveBeenCalled();
    });

    it('refreshes the platform archive while skipping remote upload without a radio', async () => {
      networkStateAutoBackupRecordArchive().mockResolvedValue({
        isConnected: false,
        isInternetReachable: false,
      } as never);

      await expect(performBackup()).resolves.toMatchObject({
        wroteZip: true,
        carriers: { 'test-remote': { status: 'skipped', reason: 'no-radio' } },
      });

      expect(uploadAutoBackupRecordArchive).not.toHaveBeenCalled();
      expect(mockRunRecordBackupAutoBackupRecordArchive).toHaveBeenCalledWith(
        '/docs/veloq-decisions.zip',
        expect.anything(),
        expect.anything()
      );
      expect(deleteAsync()).not.toHaveBeenCalled();
    });

    it('still backs up to a backend that writes locally while the radio is down', async () => {
      useBackend('test-localish');
      networkStateAutoBackupRecordArchive().mockResolvedValue({
        isConnected: false,
        isInternetReachable: false,
      } as never);

      await expect(performBackup()).resolves.toMatchObject({ wroteZip: true });

      expect(uploadAutoBackupRecordArchive).toHaveBeenCalled();
    });

    it('does not skip on a network read that throws, so a backup is never lost to it', async () => {
      networkStateAutoBackupRecordArchive().mockRejectedValue(new Error('no permission'));

      await expect(performBackup()).resolves.toMatchObject({ wroteZip: true });

      expect(uploadAutoBackupRecordArchive).toHaveBeenCalled();
    });
  });
});

const mockNoticeOwed = jest.fn((): number[] => []);
const mockAcceptNotice = jest.fn((_kind: unknown) => {});

describe('autoBackupRidePacks', () => {
  beforeAll(() => {
    useVariant('@/features/settings/lib/autobackup/backends/carriers', 0);
    useVariant('@/shared/native/engine', 7);
    useVariant('expo-file-system/legacy', 2);
    useVariant('@/features/settings/lib/autobackup/zipFingerprint', 0);
    useVariant('expo-network', 2);
    useVariant('@/features/settings/lib/autobackup/webdavConfig', 0);
    useVariant('@/shared/native/backupFolder', 0);
    useVariant('@/features/settings/lib/autobackup/backends/folderBackend', 1);
    useVariant('expo-file-system', 1);
    useVariant('expo-crypto', 0);
    useVariant('@/shared/native/backupExclusion', 0);
    useVariant('react-native-cloud-storage', 0);
    useVariant('@/features/settings/lib/autobackup/backends/webdavBackend', 0);
    useVariant('@/features/settings/lib/autobackup/backends/googleDriveBackend', 0);
  });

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
    mockCarriers.push(
      carrierAutoBackupRidePacks('alpha', alphaPut),
      carrierAutoBackupRidePacks('beta', betaPut)
    );
    mockPacksOwedRepair.mockReturnValue([]);
    mockHeldObjects.clear();
    mockManifestRides.clear();
    mockBackupEntries.clear();
    mockManifestFetchFails.clear();
    mockRunPackBackup.mockImplementation(async () => {
      mockCalls.push('packs');
      return staged('2025-01.pack', '2025-02.pack', 'manifest.bin');
    });
    mockWellnessChosen.value = false;
    mockRunWellnessBackup.mockImplementation(
      async (_dir: string, _seal: unknown, chosen: boolean) => {
        mockCalls.push('wellness');
        return {
          staged: chosen ? [{ name: WELLNESS, bytes: 10, onlyFor: [] }] : [],
          removed: [],
          rows: 3,
        };
      }
    );
    mockActivityChosen.value = true;
    mockNoticeOwed.mockReturnValue([]);
  });

  afterEach(() => {
    setBackupSealSource(null);
    setHeldBackupKeyIdSource(null);
    forgetBackupCarrier();
  });

  describe('removing a retired key after the packs are carried', () => {
    const OLD = '0102030405060708';

    it('hands the objects the run supersedes, and the choices Delete anyway recorded, to the remover', async () => {
      setHeldBackupKeyIdSource(() => 'aabbccddeeff0011');
      mockSettings.set('__backup_retired_keys', JSON.stringify({ [OLD]: ['alpha'] }));
      mockSettings.set(
        '__backup_delete_anyway',
        JSON.stringify([{ keyId: OLD, destination: 'alpha' }])
      );
      mockRunPackBackup.mockImplementation(async () => ({
        ...staged('2025-02.pack', 'manifest.bin'),
        removed: ['2025-01.pack'],
      }));
      const remover = jest.spyOn(keyRetirement, 'removeRetiredKeySets').mockResolvedValue({
        holds: [{ keyId: OLD, destination: 'alpha', reason: 'missing', count: 2 }],
      });

      await performBackup(true);

      expect(remover).toHaveBeenCalledWith(
        expect.objectContaining({
          superseded: ['2025-01.pack'],
          deleteAnyway: [{ keyId: OLD, destination: 'alpha' }],
        })
      );
      expect(readRetirementHolds()).toEqual([
        { keyId: OLD, destination: 'alpha', reason: 'missing', count: 2 },
      ]);
      remover.mockRestore();
    });
  });

  describe('a name the engine supersedes', () => {
    /**
     * Scenario: a pack run reports a month it no longer holds, and the removal pass does not reach
     * the destination, as when it is offline.
     * Expected behaviour: the name stays on record for each destination that holds objects, so a
     * later run deletes it though the engine reports it only once.
     */
    it('is kept on record for each destination until a removal confirms it', async () => {
      mockRunPackBackup.mockImplementation(async () => ({
        ...staged('2025-02.pack', 'manifest.bin'),
        removed: ['2025-01.pack'],
      }));
      const remover = jest
        .spyOn(keyRetirement, 'removeRetiredKeySets')
        .mockResolvedValue({ holds: [] });

      await performBackup(true);

      expect(supersededOwed('alpha')).toEqual(['2025-01.pack']);
      expect(supersededOwed('beta')).toEqual(['2025-01.pack']);
      remover.mockRestore();
    });
  });

  describe('with no carrier that takes the objects', () => {
    /** A carrier that takes the record alone, as Veloq's iCloud container does: it has no `putObject`. */
    function recordOnlyCarrier(id: string): BackupBackend {
      const carrier = carrierAutoBackupRidePacks(id, okPut);
      return { ...carrier, putObject: undefined } as unknown as BackupBackend;
    }

    /**
     * Scenario: activity data is on, the folder and server are not set up, and iCloud Drive is the
     * only carrier that took the record.
     * Expected behaviour: no pack or wellness object is staged, since no carrier can hold one, and a
     * staged file no carrier is owed is deleted; the record is still written. Once a destination
     * that takes objects is set up, the next run stages every month.
     */
    beforeEach(() => {
      mockCarriers.length = 0;
      mockCarriers.push(
        { ...carrierAutoBackupRidePacks('alpha', alphaPut), isAvailable: async () => false },
        { ...carrierAutoBackupRidePacks('beta', betaPut), isAvailable: async () => false },
        recordOnlyCarrier('gamma')
      );
    });

    it('stages no pack and no wellness object, and still writes the record', async () => {
      mockWellnessChosen.value = true;

      const result = await performBackup(true);

      expect(result.wroteZip).toBe(true);
      expect(mockCalls).toContain('gamma:record');
      expect(mockRunPackBackup).not.toHaveBeenCalled();
      expect(mockRunWellnessBackup).not.toHaveBeenCalled();
    });

    it('deletes a staged file that no carrier is owed', async () => {
      (FileSystem.readDirectoryAsync as jest.Mock).mockResolvedValueOnce([
        '2025-01.pack',
        'manifest.bin',
      ]);

      await performBackup(true);

      expect(FileSystem.deleteAsync).toHaveBeenCalledWith(`${STAGING}2025-01.pack`, {
        idempotent: true,
      });
      expect(FileSystem.deleteAsync).toHaveBeenCalledWith(`${STAGING}manifest.bin`, {
        idempotent: true,
      });
    });

    it('stages every month once a destination that takes objects is set up', async () => {
      await performBackup(true);
      expect(mockRunPackBackup).not.toHaveBeenCalled();

      mockCarriers[0] = carrierAutoBackupRidePacks('alpha', alphaPut);
      await performBackup(true);

      expect(mockRunPackBackup).toHaveBeenCalledWith('/docs/veloq-ride-packs/', SEAL, []);
      expect(alphaPut).toHaveBeenCalled();
    });
  });

  describe('carrying the month packs', () => {
    it('stops putting objects once the held key id is not the one the run started under', async () => {
      let held = 'old-key';
      setHeldBackupKeyIdSource(() => held);
      alphaPut.mockImplementation(async () => {
        held = 'new-key';
      });

      await performBackup(true);

      expect(alphaPut).toHaveBeenCalledTimes(1);
      expect(betaPut).not.toHaveBeenCalled();
    });

    it('keeps the staging directory out of the device backup before the engine writes a pack into it', async () => {
      await performBackup(true);
      await performBackup(true);

      const marked = mockCalls.indexOf(`exclude:${STAGING}`);
      expect(marked).toBeGreaterThanOrEqual(0);
      expect(marked).toBeLessThan(mockCalls.indexOf('packs'));
      expect(mockCalls.filter((call) => call === `exclude:${STAGING}`)).toHaveLength(2);
    });

    it('puts the record and stamps it before the engine stages any pack', async () => {
      await performBackup(true);

      expect(mockCalls.indexOf('alpha:record')).toBeLessThan(mockCalls.indexOf('packs'));
      expect(mockCalls.indexOf('beta:record')).toBeLessThan(mockCalls.indexOf('packs'));
      expect(mockRunPackBackup).toHaveBeenCalledWith('/docs/veloq-ride-packs/', SEAL, []);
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
      // The engine stops owing the pack once the part is restored.
      mockRepairFromPack.mockImplementationOnce(async () => {
        mockCalls.push('repair');
        mockPacksOwedRepair.mockReturnValue([]);
        return 1;
      });

      await performBackup(true);

      expect(mockRepairFromPack).toHaveBeenCalledTimes(1);
      expect(mockRepairFromPack.mock.calls[0][1]).toBe(SEAL);
      const fetched = mockCalls.indexOf('alpha:fetch:2025-01.pack');
      expect(fetched).toBeGreaterThan(mockCalls.indexOf('alpha:record'));
      expect(fetched).toBeLessThan(mockCalls.indexOf('repair'));
      expect(mockCalls.indexOf('repair')).toBeLessThan(mockCalls.indexOf('packs'));
      const beforeRepair = mockCalls.slice(0, mockCalls.indexOf('repair'));
      expect(beforeRepair).not.toContain('beta:fetch:2025-01.pack');
    });

    it('stages and puts no pack or manifest while a pack restore is owed, and still puts the record', async () => {
      mockSettings.set(
        '__pack_restore_owed',
        JSON.stringify({ carrierId: 'alpha', entryId: 'e1', consented: false })
      );

      await performBackup(true);

      expect(mockRunPackBackup).not.toHaveBeenCalled();
      expect(mockRunWellnessBackup).not.toHaveBeenCalled();
      expect(alphaPut.mock.calls.map((c) => c[0])).not.toContain('manifest.bin');
      expect(mockCalls).toContain('alpha:record');
    });

    it('carries the packs again once Not now turns the owed offer down', async () => {
      mockSettings.set(
        '__pack_restore_owed',
        JSON.stringify({ carrierId: 'alpha', entryId: 'e1', consented: false })
      );

      declineShownPackOffer();
      await performBackup(true);

      expect(mockSettings.get('__pack_restore_owed') || null).toBeNull();
      expect(mockRunPackBackup).toHaveBeenCalled();
    });

    it('carries the packs to the carriers that are set up when the owed offer names one that is not', async () => {
      mockSettings.set(
        '__pack_restore_owed',
        JSON.stringify({ carrierId: 'dropped', entryId: 'e1', consented: false })
      );

      await performBackup(true);

      expect(mockRunPackBackup).toHaveBeenCalled();
      expect(alphaPut.mock.calls.map((c) => c[0])).toContain('manifest.bin');
    });

    it('carries the packs to the other destinations when the owed restore names one that answers not set up', async () => {
      mockSettings.set(
        '__pack_restore_owed',
        JSON.stringify({ carrierId: 'alpha', entryId: 'e1', consented: true })
      );
      mockCarriers[mockCarriers.findIndex((c) => c.id === 'alpha')] = {
        ...mockCarriers.find((c) => c.id === 'alpha')!,
        isAvailable: async () => false,
      };

      await performBackup(true);

      expect(mockRunPackBackup).toHaveBeenCalled();
      expect(betaPut.mock.calls.map((c) => c[0])).toContain('manifest.bin');
    });

    it('still holds the packs while the owed destination could not be read this launch', async () => {
      mockSettings.set(
        '__pack_restore_owed',
        JSON.stringify({ carrierId: 'alpha', entryId: 'e1', consented: true })
      );
      mockCarriers[mockCarriers.findIndex((c) => c.id === 'alpha')] = {
        ...mockCarriers.find((c) => c.id === 'alpha')!,
        isAvailable: async () => false,
        unread: () => true,
      };

      await performBackup(true);

      expect(mockRunPackBackup).not.toHaveBeenCalled();
    });

    it('sends no owed pack or manifest from a trigger while a pack restore is owed', async () => {
      alphaPut.mockImplementation(async (name: string) => {
        if (name === '2025-02.pack')
          throw new BackupTransferError('Upload', 'transport', 'dropped');
      });
      await performBackup(true);
      alphaPut.mockReset();
      alphaPut.mockImplementation(okPut);
      mockSettings.set(
        '__pack_restore_owed',
        JSON.stringify({ carrierId: 'alpha', entryId: 'e1', consented: false })
      );

      onBackupReconnect();
      for (let i = 0; i < 8; i++) await new Promise((resolve) => setImmediate(resolve));

      expect(alphaPut).not.toHaveBeenCalled();
    });

    it('marks each month carried once, naming every carrier that took its pack', async () => {
      await performBackup(true);

      expect(mockMarkPackCarried.mock.calls).toEqual([
        ['2025-01.pack', ['alpha', 'beta'], []],
        ['2025-02.pack', ['alpha', 'beta'], []],
      ]);
    });

    it('names the carrier that refused a month beside the one that took it', async () => {
      alphaPut.mockImplementation(async (name: string) => {
        if (name === '2025-02.pack') {
          throw new BackupTransferError('Upload', 'transport', 'dropped');
        }
      });

      await performBackup(true);

      expect(mockMarkPackCarried.mock.calls).toEqual([
        ['2025-01.pack', ['alpha', 'beta'], []],
        ['2025-02.pack', ['beta'], ['alpha']],
      ]);
    });

    /**
     * Scenario: a carrier that holds objects has no setup, beside one that took the record.
     * Expected behaviour: nothing is owed to it and its absence is not named for any month, so
     * the staged copy is removed once the carrier that is set up holds it.
     */
    it('owes no pack to a carrier that is not set up', async () => {
      mockCarriers.push({
        ...carrierAutoBackupRidePacks('gamma', jest.fn(okPut)),
        isAvailable: async () => false,
      });

      await performBackup(true);

      expect(carriersOwedObjects()).toEqual([]);
      expect(mockMarkPackCarried.mock.calls).toEqual([
        ['2025-01.pack', ['alpha', 'beta'], []],
        ['2025-02.pack', ['alpha', 'beta'], []],
      ]);
    });

    it('still owes the packs to a carrier whose setup could not be read', async () => {
      mockCarriers.push({
        ...carrierAutoBackupRidePacks('gamma', jest.fn(okPut)),
        isAvailable: async () => false,
        unread: () => true,
      });

      await performBackup(true);

      expect(carriersOwedObjects()).toContain('gamma');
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

    it('opens each pack upload in the engine and sends no further pack once a stop is answered', async () => {
      const step = settings.backupDestinationStep as jest.Mock;
      const throughEngine = step.getMockImplementation();
      let openAtPut: string[] = [];
      const open = new Set<string>();
      step.mockImplementation((id: string, next: { tag: string }) => {
        if (next.tag === FfiDestinationStep_Tags.Started) open.add(id);
        else open.delete(id);
        // The engine answers the stop at the end of the first pack upload to alpha.
        return !(
          id === 'alpha:objects' &&
          next.tag !== FfiDestinationStep_Tags.Started &&
          alphaPut.mock.calls.length === 1
        );
      });
      alphaPut.mockImplementation(async () => {
        openAtPut = [...open];
      });
      try {
        await performBackup(true);

        expect(openAtPut).toContain('alpha:objects');
        expect(alphaPut.mock.calls.map((c) => c[0])).toEqual(['2025-01.pack']);
        expect(betaPut.mock.calls.map((c) => c[0])).not.toContain('2025-02.pack');
      } finally {
        step.mockImplementation(throughEngine);
      }
    });

    it('keeps a full destination as its own failure after the record landed, and counts nothing as sent', async () => {
      alphaPut.mockImplementation(async (name: string) => {
        if (name === '2025-02.pack') throw new BackupTransferError('Upload', 'quota', 'full', 507);
      });

      await performBackup(true);

      expect(getBackupFailures()['alpha:objects']).toMatchObject({ kind: 'quota', status: 507 });
      expect(getBackupFailures().alpha).toBeUndefined();
      expect(getLastBackupFailure()).toMatchObject({ kind: 'quota' });

      // The next daily record clears the carrier's own failure, never the objects one.
      await performBackup(true);
      expect(getBackupFailures()['alpha:objects']).toMatchObject({ kind: 'quota' });
    });

    it('clears the object failure once nothing is owed', async () => {
      let full = true;
      alphaPut.mockImplementation(async (name: string) => {
        if (full && name === '2025-02.pack') {
          throw new BackupTransferError('Upload', 'quota', 'full', 507);
        }
      });
      await performBackup(true);
      full = false;

      await performBackup(true);

      expect(getBackupFailures()['alpha:objects']).toBeUndefined();
    });

    it('keeps quiet when a pack fails for a reason that passes', async () => {
      alphaPut.mockImplementation(async (name: string) => {
        if (name === '2025-02.pack')
          throw new BackupTransferError('Upload', 'transport', 'dropped');
      });

      await performBackup(true);

      expect(getBackupFailures()['alpha:objects']).toBeUndefined();
    });

    /**
     * Scenario: the carriers hold manifests under the held key, as a library
     * rebuilt with its key kept finds them.
     * Expected behaviour: the engine's run is given every ride those manifests
     * list, so it can refuse to seal over rides this library lacks.
     */
    it('gives the pack run every ride the carriers list in their manifests', async () => {
      mockHeldObjects.set('alpha', [CARRIED_MANIFEST]);
      mockHeldObjects.set('beta', [CARRIED_MANIFEST]);
      mockManifestRides.set('alpha', ['ride-b', 'ride-a']);
      mockManifestRides.set('beta', ['ride-c', 'ride-a']);

      await performBackup(true);

      expect(mockRunPackBackup).toHaveBeenCalledWith('/docs/veloq-ride-packs/', SEAL, [
        'ride-a',
        'ride-b',
        'ride-c',
      ]);
      expect(mockCalls.indexOf(`alpha:fetch:${CARRIED_MANIFEST}`)).toBeLessThan(
        mockCalls.indexOf('packs')
      );
    });

    /**
     * Scenario: a carrier lists a manifest under the held key and the fetch of
     * it fails.
     * Expected behaviour: no pack or manifest is staged or put, since the run
     * cannot tell what that carrier holds, and the record still went out.
     */
    it('stages and puts no pack while the manifest a carrier holds cannot be read', async () => {
      mockHeldObjects.set('alpha', [CARRIED_MANIFEST]);
      mockManifestFetchFails.add('alpha');

      await performBackup(true);

      expect(mockRunPackBackup).not.toHaveBeenCalled();
      expect(alphaPut).not.toHaveBeenCalled();
      expect(betaPut).not.toHaveBeenCalled();
      expect(mockCalls).toContain('alpha:record');
      expect(getBackupFailures()['alpha:objects']).toMatchObject({ kind: 'auth' });
    });

    /**
     * Scenario: the carrier's manifest lists rides this library lacks and the
     * engine refuses the run for them.
     * Expected behaviour: the backup row words the hold, not a device failure,
     * and an owed offer for the carrier's newest record is written, unanswered.
     */
    it('words a run held for the carrier rides as a hold and offers their restore', async () => {
      mockHeldObjects.set('alpha', [CARRIED_MANIFEST]);
      mockManifestRides.set('alpha', ['ride-a', 'ride-b']);
      mockBackupEntries.set(
        'alpha',
        ['record-new', 'record-old'].map((id) => ({
          id,
          timestamp: '',
          sizeBytes: 1,
          appVersion: '0.5.0',
        }))
      );
      mockRunPackBackup.mockRejectedValue(
        new Error(
          'The backup holds 2 activities this library does not, so its packs are left as they are until they are restored'
        )
      );

      await performBackup(true);

      expect(getBackupFailures().device).toBeUndefined();
      expect(getBackupFailures()['alpha:objects']).toMatchObject({ kind: 'packs_held' });
      expect(JSON.parse(mockSettings.get('__pack_restore_owed') as string)).toMatchObject({
        carrierId: 'alpha',
        entryId: 'record-new',
        consented: false,
      });
    });

    /**
     * Scenario: the engine holds the activity packs for rides a carrier lists, and the wellness
     * object is also in the backup and uploads cleanly.
     * Expected behaviour: the carrier's objects slot still words the hold, since the wellness step
     * records and clears only its own failures.
     */
    it('keeps the hold on the row when the wellness object uploads cleanly in the same run', async () => {
      mockWellnessChosen.value = true;
      mockHeldObjects.set('alpha', [CARRIED_MANIFEST]);
      mockManifestRides.set('alpha', ['ride-a', 'ride-b']);
      mockBackupEntries.set('alpha', [
        { id: 'record-new', timestamp: '', sizeBytes: 1, appVersion: '0.5.0' },
      ]);
      mockRunPackBackup.mockRejectedValue(
        new Error(
          'The backup holds 2 activities this library does not, so its packs are left as they are until they are restored'
        )
      );

      await performBackup(true);

      expect(mockRunWellnessBackup).toHaveBeenCalled();
      expect(getBackupFailures()['alpha:objects']).toMatchObject({ kind: 'packs_held' });
    });

    it('records a device failure when staging the packs fails', async () => {
      mockRunPackBackup.mockRejectedValue(new Error('no space left on device'));

      await performBackup(true);

      expect(getBackupFailures().device).toMatchObject({ kind: 'device' });
    });

    it('records a device failure when the backup key cannot be read on a run the athlete started', async () => {
      setBackupSealSource(async () => {
        throw new Error('keychain locked');
      });

      await expect(performBackup(true)).rejects.toThrow('keychain locked');

      expect(getBackupFailures().key).toMatchObject({ kind: 'device' });
    });

    it('records a device failure when the backup key cannot be read on an automatic trigger', async () => {
      setBackupSealSource(async () => {
        throw new Error('keystore cannot decrypt');
      });

      onSyncComplete();
      await settle();

      expect(getBackupFailures().key).toMatchObject({ kind: 'device' });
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
      mockRunRecordBackupAutoBackupRidePacks.mockClear();
      mockRunPackBackup.mockClear();
      mockMarkPackCarried.mockClear();

      onBackupReconnect();
      for (let i = 0; i < 8; i++) await new Promise((resolve) => setImmediate(resolve));

      expect(alphaPut.mock.calls.map((c) => c[0])).toEqual(['2025-02.pack', 'manifest.bin']);
      expect(mockMarkPackCarried.mock.calls).toEqual([['2025-02.pack', ['alpha'], []]]);
      expect(betaPut).not.toHaveBeenCalled();
      expect(mockRunRecordBackupAutoBackupRidePacks).not.toHaveBeenCalled();
      expect(mockRunPackBackup).not.toHaveBeenCalled();
    });

    it('puts the manifest alone when the engine staged nothing else', async () => {
      mockRunPackBackup.mockImplementation(async () => staged('manifest.bin'));

      await performBackup(true);

      expect(alphaPut.mock.calls.map((c) => c[0])).toEqual(['manifest.bin']);
      expect(betaPut.mock.calls.map((c) => c[0])).toEqual(['manifest.bin']);
    });

    it('leaves the record outcome alone when the engine fails to stage', async () => {
      mockRunPackBackup.mockRejectedValue(new Error('disk full'));

      const result = await performBackup(true);

      expect(result.wroteZip).toBe(true);
      expect(result.carriers.alpha).toEqual({ status: 'written' });
      expect(getLastBackupTimestamp()).not.toBeNull();
    });

    it('puts the wellness object on every carrier that took the record when wellness is chosen', async () => {
      mockWellnessChosen.value = true;
      mockCarriers[1].upload = async () => {
        throw new BackupTransferError('Upload', 'transport', 'dropped');
      };

      await performBackup(true);

      expect(mockRunWellnessBackup).toHaveBeenCalledWith('/docs/veloq-ride-packs/', SEAL, true);
      expect(mockCalls.indexOf('alpha:record')).toBeLessThan(mockCalls.indexOf('wellness'));
      expect(alphaPut.mock.calls.map((c) => c[0])).toContain(WELLNESS);
      expect(alphaPut.mock.calls.find((c) => c[0] === WELLNESS)?.[1]).toBe(`${STAGING}${WELLNESS}`);
      expect(betaPut.mock.calls.map((c) => c[0])).not.toContain(WELLNESS);
      expect(mockMarkPackCarried).toHaveBeenCalledWith(WELLNESS, ['alpha'], []);
    });

    it('puts the wellness object on no carrier when wellness is not chosen', async () => {
      await performBackup(true);

      expect(mockRunWellnessBackup).not.toHaveBeenCalled();
      for (const put of [alphaPut, betaPut]) {
        expect(put.mock.calls.map((c) => c[0])).not.toContain(WELLNESS);
      }
    });

    it('stages and carries no pack with activity data off, and sends the record alone', async () => {
      mockActivityChosen.value = false;

      const result = await performBackup(true);

      expect(result.wroteZip).toBe(true);
      expect(mockRunPackBackup).not.toHaveBeenCalled();
      for (const put of [alphaPut, betaPut]) expect(put).not.toHaveBeenCalled();
    });

    it('carries the wellness object with activity data off, and no pack', async () => {
      mockActivityChosen.value = false;
      mockWellnessChosen.value = true;

      await performBackup(true);

      expect(mockRunPackBackup).not.toHaveBeenCalled();
      expect(mockRunWellnessBackup).toHaveBeenCalledWith('/docs/veloq-ride-packs/', SEAL, true);
      const alphaNames = alphaPut.mock.calls.map((c) => c[0]);
      expect(alphaNames).toContain(WELLNESS);
      expect(alphaNames).not.toContain('2025-01.pack');
      expect(mockMarkPackCarried).toHaveBeenCalledWith(WELLNESS, ['alpha', 'beta'], []);
    });

    it('forgets the packs a carrier was owed once activity data is turned off', async () => {
      let refuse = true;
      alphaPut.mockImplementation(async () => {
        if (refuse) throw new BackupTransferError('Upload', 'transport', 'dropped');
      });
      await performBackup(true);
      expect(carriersOwedObjects()).toContain('alpha');

      refuse = false;
      mockActivityChosen.value = false;
      alphaPut.mockClear();
      await performBackup(true);

      expect(alphaPut).not.toHaveBeenCalled();
      expect(carriersOwedObjects()).toEqual([]);
    });

    it('sends the objects held for a health notice once the notice is accepted', async () => {
      mockNoticeOwed.mockReturnValue([FfiSourceKind.HealthConnect]);
      mockAcceptNotice.mockImplementation(() => mockNoticeOwed.mockReturnValue([]));
      const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});

      await performBackup(true);
      expect(alphaPut).not.toHaveBeenCalled();

      const asked = askHealthBackupNotice(((key: string) => key) as never);
      for (let i = 0; i < 8; i++) await new Promise((resolve) => setImmediate(resolve));
      const buttons = alert.mock.calls.at(-1)?.[2] ?? [];
      buttons.find((b) => b.text === 'sources.healthBackupAccept')?.onPress?.();
      await expect(asked).resolves.toBe(true);
      for (let i = 0; i < 16; i++) await new Promise((resolve) => setImmediate(resolve));

      expect(mockAcceptNotice).toHaveBeenCalledWith(FfiSourceKind.HealthConnect);
      for (const put of [alphaPut, betaPut]) {
        expect(put.mock.calls.map((c) => c[0])).toEqual([
          '2025-01.pack',
          '2025-02.pack',
          'manifest.bin',
        ]);
      }
      alert.mockRestore();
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
});

describe('icloudBackupCarrier', () => {
  beforeAll(() => {
    useVariant('@/features/settings/lib/autobackup/backends/carriers', 2);
    useVariant('@/shared/native/engine', 8);
    useVariant('expo-file-system/legacy', 6);
    useVariant('@/features/settings/lib/autobackup/zipFingerprint', 2);
    useVariant('expo-network', 3);
    useVariant('@/features/settings/lib/autobackup/webdavConfig', 0);
    useVariant('@/shared/native/backupFolder', 0);
    useVariant('@/features/settings/lib/autobackup/backends/folderBackend', 2);
    useVariant('expo-file-system', 0);
    useVariant('expo-crypto', 0);
    useVariant('@/shared/native/backupExclusion', 0);
    useVariant('react-native-cloud-storage', 1);
    useVariant('@/features/settings/lib/autobackup/backends/webdavBackend', 1);
    useVariant('@/features/settings/lib/autobackup/backends/googleDriveBackend', 1);
  });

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

  /** Every file on the device by uri, the record zip among them. */

  /**
   * Veloq's iCloud container as the cloud-storage module shows it. A file the container holds is
   * on the phone only once it was written here or fetched, as after a reinstall.
   */

  /** A carrier the athlete has not set up, standing in for the others. */

  // expo-crypto needs a native module at import, so the copy a run reads back is
  // hashed here from the files above.

  beforeEach(() => {
    mockSettings.clear();
    mockFilesIcloudBackupCarrier.clear();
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
    mockActivityChosen.value = false;
    mockWellnessChosen.value = false;
  });

  afterEach(() => {
    Object.defineProperty(Platform, 'OS', { value: os, configurable: true });
    mockActivityChosen.value = true;
    mockWellnessChosen.value = false;
  });

  describe('on iPhone', () => {
    beforeEach(() => onPlatform('ios'));

    it('uploads the record to the container, reads it back and stamps iCloud when only the metadata is chosen', async () => {
      const result = await performBackup(true);

      expect(result.carriers.icloud).toEqual({ status: 'written' });
      expect(containerFiles()).toHaveLength(1);
      expect(containerFiles()[0]).toMatch(/^\/Veloq\/veloq-.*\.sealed$/);
      expect(mockCloud.writes.filter((w) => w.startsWith('uploadFile'))).toHaveLength(1);
      expect(mockCloud.writes.filter((w) => w.startsWith('writeFile'))).toEqual([
        `writeFile ${containerFiles()[0]}.meta.json`,
      ]);
      expect(mockCloud.calls.some((c) => c.startsWith('triggerSync /Veloq/'))).toBe(true);
      expect(JSON.parse(mockSettings.get('__last_backup_by_destination') ?? '{}')).toHaveProperty(
        'icloud'
      );
    });

    it('writes a sidecar beside each record, so a listing names the phone that wrote it', async () => {
      mockFilesIcloudBackupCarrier.set('file:///cache/zip', MOCK_ZIP_BYTES);
      await icloudBackend.upload('/cache/zip', {
        timestamp: '2026-03-14T07:30:05.000Z',
        sizeBytes: 4,
        appVersion: '0.5.0',
        deviceName: 'Tablet',
        installId: 'install-t',
        sealed: true,
      } as never);

      const entries = await icloudBackend.listBackups();
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject({ deviceName: 'Tablet', installId: 'install-t' });
    });

    it('still lists a record with no sidecar, with no device', async () => {
      seedEarlierArchives();

      const entries = await icloudBackend.listBackups();

      expect(entries.map((entry) => entry.id)).toEqual([ARCHIVE, OLDER]);
      expect(entries.every((entry) => entry.deviceName === undefined)).toBe(true);
    });

    it('lists a record whose sidecar cannot be read, with no device', async () => {
      seedEarlierArchives();
      mockCloud.files.set(`/Veloq/${ARCHIVE}.meta.json`, new TextEncoder().encode('{not json'));

      const entries = await icloudBackend.listBackups();

      expect(entries.map((entry) => entry.id)).toEqual([ARCHIVE, OLDER]);
      expect(entries[0].deviceName).toBeUndefined();
    });

    it('deletes the sidecar with its record', async () => {
      seedEarlierArchives();
      mockCloud.files.set(`/Veloq/${OLDER}.meta.json`, new TextEncoder().encode('{}'));

      await icloudBackend.deleteBackup?.(OLDER);

      expect(mockCloud.unlinks.sort()).toEqual([`/Veloq/${OLDER}`, `/Veloq/${OLDER}.meta.json`]);
    });

    it('writes nothing to the container, and reports it skipped, when activity data is chosen', async () => {
      mockActivityChosen.value = true;
      seedEarlierArchives();

      const result = await performBackup(true);

      expect(result.carriers.icloud).toEqual({ status: 'skipped', reason: 'unavailable' });
      expect(mockCloud.writes).toEqual([]);
      expect(containerFiles()).toHaveLength(2);
    });

    it('writes nothing to the container when wellness is chosen', async () => {
      mockWellnessChosen.value = true;

      const result = await performBackup(true);

      expect(result.carriers.icloud).toEqual({ status: 'skipped', reason: 'unavailable' });
      expect(mockCloud.writes).toEqual([]);
    });

    it('writes nothing to the container once the athlete turned the switch off', async () => {
      mockSettings.set('__backup_icloud_enabled', '0');

      const result = await performBackup(true);

      expect(result.carriers.icloud).toEqual({ status: 'skipped', reason: 'unavailable' });
      expect(mockCloud.writes).toEqual([]);
    });

    it('reports iCloud unavailable when signed out, and the other carriers are not failed', async () => {
      mockCloud.available = false;

      const result = await performBackup(true);

      expect(result.carriers.icloud).toEqual({ status: 'skipped', reason: 'unavailable' });
      expect(Object.values(result.carriers).some((o) => o.status === 'failed')).toBe(false);
      expect(mockCloud.writes).toEqual([]);
    });

    it('keeps the newest copies by the retention rule and deletes the rest', async () => {
      mockCloud.dirs.add('/Veloq');
      const old: string[] = [];
      for (let day = 1; day <= 12; day += 1) {
        const name = `veloq-2026-04-${String(day).padStart(2, '0')}T08-00-00-000Z.zip`;
        old.push(name);
        mockCloud.files.set(`/Veloq/${name}`, MOCK_ZIP_BYTES);
      }

      await performBackup(true);

      const written = containerFiles().filter((f) => !f.includes('2026-04'));
      expect(written).toHaveLength(1);
      expect(mockCloud.unlinks.length).toBeGreaterThan(0);
      expect(mockCloud.unlinks).not.toContain(written[0]);
      expect(containerFiles()).toHaveLength(13 - mockCloud.unlinks.length);
    });

    it('is never sent a ride pack or the wellness object, even when it is listed as a recipient', async () => {
      mockActivityChosen.value = true;
      mockWellnessChosen.value = true;
      const putObject = icloudBackend.putObject;

      expect(putObject).toBeUndefined();
      expect(holdsObjects(icloudBackend)).toBe(false);
      expect(icloudBackend.takes({ activity: true, wellness: false })).toBe(false);
      expect(icloudBackend.takes({ activity: false, wellness: true })).toBe(false);
      expect(icloudBackend.takes({ activity: false, wellness: false })).toBe(true);
    });

    it('forgets the objects an earlier build owed iCloud, and sends it none', async () => {
      mockActivityChosen.value = true;
      mockSettings.set(
        '__backup_owed_objects',
        JSON.stringify({ icloud: { packs: ['veloq-pack-abcd-2024-05.sealed'], manifest: null } })
      );

      await forgetOwedObjectsOutside({ activity: true, wellness: false }, [icloudBackend]);

      expect(carriersOwedObjects()).toEqual([]);
      expect(mockCloud.writes).toEqual([]);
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
      expect(mockFilesIcloudBackupCarrier.get('file:///cache/restore.zip')).toEqual(MOCK_ZIP_BYTES);
      expect(mockCloud.writes).toEqual([]);
    });

    it('reads iCloud as available when the account answers after a first absent reply', async () => {
      mockCloud.availability = [false, true];

      expect(await icloudBackend.isAvailable()).toBe(true);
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

    it('holds no object write', () => {
      const offered = icloudBackend as unknown as Record<string, unknown>;
      expect(offered.putObject).toBeUndefined();
    });

    it('deletes one record file by name', async () => {
      seedEarlierArchives();

      await icloudBackend.deleteBackup?.(OLDER);

      expect(mockCloud.unlinks).toEqual([`/Veloq/${OLDER}`]);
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
      expect(mockFilesIcloudBackupCarrier.get('file:///cache/out')).toEqual(bytes);
      expect((await icloudBackend.listBackups()).map((entry) => entry.id)).toEqual([
        ARCHIVE,
        OLDER,
      ]);
    });

    it('reports an object the container does not list as missing', async () => {
      seedEarlierArchives();

      const error = await icloudBackend
        .fetchObject('veloq-pack-abcd-2024-05.sealed', 'file:///cache/out')
        .catch((e: unknown) => e);

      expect(isMissingObject(error)).toBe(true);
    });

    it('does not report an object the container lists as missing', async () => {
      const pack = 'veloq-pack-abcd-2024-05.sealed';
      seedEarlierArchives();
      mockCloud.files.set(`/Veloq/${pack}`, new Uint8Array([1]));

      await expect(icloudBackend.fetchObject(pack, 'file:///cache/out')).resolves.toBeUndefined();
    });

    it('lists nothing from a container with no folder', async () => {
      await expect(icloudBackend.listBackups()).resolves.toEqual([]);
      await expect(icloudBackend.listObjects('veloq-pack-')).resolves.toEqual([]);
    });

    it('replaces a copy a failed restore left behind rather than refusing it', async () => {
      seedEarlierArchives();
      mockFilesIcloudBackupCarrier.set('file:///cache/restore.zip', new Uint8Array([9]));

      await icloudBackend.download(ARCHIVE, 'file:///cache/restore.zip');

      expect(mockFilesIcloudBackupCarrier.get('file:///cache/restore.zip')).toEqual(MOCK_ZIP_BYTES);
    });

    it('refuses a listing when the iPhone is signed out of iCloud', async () => {
      mockCloud.available = false;

      await expect(icloudBackend.listBackups()).rejects.toThrow();
      expect(mockCloud.writes).toEqual([]);
    });

    it('clears an owed iCloud copy once a run writes it, and drops it when scopes stop it', async () => {
      mockSettings.set('__backup_owed_carriers', JSON.stringify(['icloud']));
      await performBackup(true);
      expect(mockSettings.get('__backup_owed_carriers') ?? '').toBe('');

      mockSettings.set('__backup_owed_carriers', JSON.stringify(['icloud']));
      mockActivityChosen.value = true;
      mockCloud.writes = [];
      await performBackup(true);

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

      expect(result.carriers.icloud).toEqual({ status: 'skipped', reason: 'unavailable' });
      expect(containerFiles()).toEqual([]);
      expect(mockCloud.calls).toEqual([]);
    });
  });
});
