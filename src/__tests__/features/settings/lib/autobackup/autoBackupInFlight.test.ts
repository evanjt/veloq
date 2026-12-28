// Mock split: expo-modules-core is replaced with a native-module override here, and a file that also holds the other auto-backup cases changes what their runs read from it.
import {
  performBackup,
  requestBackupRunStop,
  onSyncComplete,
  onAppBackground,
  type BackupBackend,
  forgetBackupCarrier,
  getBackupFailures,
  getDestinationLastBackup,
  onBackupCarrierSignedIn,
  onBackupReconnect,
} from '@/features/settings/lib/autobackup';
import { Platform } from 'react-native';
import {
  backupFileName,
  backupNameTimestamp,
} from '@/features/settings/lib/autobackup/backends/backupName';
import { failureMessageKey } from '@/features/settings/lib/autobackup/backends/errors';
import {
  folderBackend,
  forgetBackupFolder,
  getBackupFolderName,
  isSharedBackupFolder,
  pickBackupFolder,
  startBackupFolder,
  stopBackupFolder,
} from '@/features/settings/lib/autobackup/backends/folderBackend';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { SEALED_KEY_ID, sealedRecordSeal } from '@/__tests__/__shared__/sealedRecord';
import {
  setBackupSealSource,
  setHeldBackupKeyIdSource,
} from '@/features/settings/lib/backup/backupSeal';
import { thisInstallId } from '@/features/settings/lib/backup/backupEntryLabel';
import { NET_DEADLINE_MS } from '@/shared/net/fetchWithDeadline';
import {
  getGoogleDriveAccount,
  forgetGoogleDrive,
  googleDriveBackend,
  signInToGoogleDrive,
} from '@/features/settings/lib/autobackup/backends/googleDriveBackend';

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

jest.mock('@/features/settings/lib/autobackup/backupScopes', () => ({
  readBackupScopes: () => ({ activity: true, wellness: false }),
  forgetBackupScopes: () => {},
}));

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
        engineInstall: () => 1,
        setSetting: (key: string, value: string) => mockSettings.set(key, value),
        setSettings: (pairs: { key: string; value: string }[]) =>
          pairs.forEach((pair) => mockSettings.set(pair.key, pair.value)),
        // Rust holds one backup slot and refuses a second.
        ...mockSealedRecord,
        runRecordBackup: (path: string) => {
          mockStartBackup(path);
          if (mockStartBackup.mock.calls.length > 1 && !mockSettled) {
            return Promise.reject(new Error('A backup is already running'));
          }
          return Promise.resolve();
        },
      }),
    }),
    () => ({
      isEngineReady: () => true,
      getEngine: () => ({
        getSetting: (key: string) => mockSettings.get(key),
        ...require('@/__tests__/__shared__/destinationLedger').destinationLedgerOver(mockSettings),
        deleteSetting: (key: string) => mockSettings.delete(key),
        setSetting: (key: string, value: string) => mockSettings.set(key, value),
        setSettings: (pairs: { key: string; value: string }[]) =>
          pairs.forEach((pair) => mockSettings.set(pair.key, pair.value)),
      }),
    }),
    () => ({
      isEngineReady: () => true,
      getEngine: () => ({
        ...mockStagesNothing,
        getSetting: (key: string) => mockSettings.get(key),
        ...require('@/__tests__/__shared__/destinationLedger').destinationLedgerOver(mockSettings),
        setSetting: (key: string, value: string) => mockSettings.set(key, value),
        setSettings: (pairs: { key: string; value: string }[]) =>
          pairs.forEach((pair) => mockSettings.set(pair.key, pair.value)),
        deleteSetting: (key: string) => mockSettings.delete(key),
        engineInstall: () => 1,
        ...mockSealedRecord,
        runRecordBackup: async (path: string, scope: number) => {
          mockFiles.set(
            `file://${path.replace(/\.zip$/, '.sealed')}`,
            scope === mockRecordScope.Automatic ? MOCK_AUTOMATIC_ZIP_BYTES : MOCK_ZIP_BYTES
          );
        },
      }),
    }),
    () => ({
      isEngineReady: () => true,
      getEngine: () => ({
        ...mockStagesNothing,
        getSetting: (key: string) => mockSettings.get(key),
        ...require('@/__tests__/__shared__/destinationLedger').destinationLedgerOver(mockSettings),
        setSetting: (key: string, value: string) => mockSettings.set(key, value),
        setSettings: (pairs: { key: string; value: string }[]) =>
          pairs.forEach((pair) => mockSettings.set(pair.key, pair.value)),
        deleteSetting: (key: string) => mockSettings.delete(key),
        engineInstall: () => 1,
        sealedKeyId: async () => new Uint8Array([1, 2, 3, 4]).buffer,
        runRecordBackup: async (path: string) => {
          mockFiles.set(
            `file://${path.replace(/\.zip$/, '.sealed')}`,
            MOCK_ZIP_BYTESGoogleDriveBackupCarrier
          );
        },
      }),
    }),
  ])
);

jest.mock('expo-file-system/legacy', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('expo-file-system/legacy', [
    () => ({
      ...jest.requireActual('expo-file-system/legacy'),
      cacheDirectory: 'file:///cache/',
      documentDirectory: 'file:///docs/',
      getInfoAsync: jest.fn().mockResolvedValue({ exists: true, size: 4096 }),
      deleteAsync: jest.fn().mockResolvedValue(undefined),
    }),
    () => jest.requireActual('expo-file-system/legacy'),
    () => ({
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
    }),
    () => ({
      ...jest.requireActual('expo-file-system/legacy'),
      documentDirectory: 'file:///docs/',
      cacheDirectory: 'file:///cache/',
      FileSystemUploadType: { BINARY_CONTENT: 0, MULTIPART: 1 },
      makeDirectoryAsync: async () => undefined,
      deleteAsync: async (uri: string) => {
        mockFiles.delete(uri);
      },
      getInfoAsync: async (uri: string) => {
        const bytes = mockFiles.get(uri);
        return bytes ? { exists: true, size: bytes.length } : { exists: false };
      },
      uploadAsync: async (
        url: string,
        from: string,
        options: { httpMethod?: string; headers?: Record<string, string> }
      ) => {
        const bytes = mockFiles.get(from);
        if (!bytes) throw new Error(`missing ${from}`);
        const answer = mockDriveAnswer(
          options.httpMethod ?? 'POST',
          url,
          options.headers ?? {},
          bytes
        );
        return { status: answer.status, body: String(answer.body), headers: {} };
      },
      downloadAsync: async (
        url: string,
        to: string,
        options: { headers?: Record<string, string> }
      ) => {
        const answer = mockDriveAnswer('GET', url, options.headers ?? {});
        if (answer.status === 200) mockFiles.set(to, answer.body as Uint8Array);
        return { status: answer.status, uri: to, headers: {} };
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
          const bytes = mockFiles.get(uri);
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

jest.mock('@/features/settings/lib/autobackup/backends/webdavBackend', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/lib/autobackup/backends/webdavBackend',
    [
      () => jest.requireActual('@/features/settings/lib/autobackup/backends/webdavBackend'),
      () => ({
        webdavBackend: {
          id: 'webdav',
          name: 'WebDAV',
          isRemote: true,
          takes: () => true,
          isAvailable: async () => true,
          listBackups: async () => [],
          upload: async (path: string, entry: unknown) => {
            await mockWebdavUpload(path, entry);
            mockWebdavHeld.set('veloq-dav.zip', mockFiles.get(path)!);
            return 'veloq-dav.zip';
          },
          download: async (id: string, dest: string) => {
            mockFiles.set(dest, mockWebdavHeld.get(id)!);
          },
          delete: async () => {},
        },
        testWebdavConnection: jest.fn(),
      }),
      () => ({
        webdavBackend: mockUnsetCarrier('webdav'),
        testWebdavConnection: async () => ({ kind: 'ok' }),
      }),
    ],
    1
  )
);

jest.mock('expo-network', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'expo-network',
    [
      () => jest.requireActual('expo-network'),
      () => ({
        ...jest.requireActual('expo-network'),
        getNetworkStateAsync: async () => ({ isConnected: true, isInternetReachable: true }),
      }),
    ],
    1
  )
);

jest.mock('expo-modules-core', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'expo-modules-core',
    [
      () => jest.requireActual('expo-modules-core'),
      () => ({
        ...jest.requireActual('expo-modules-core'),
        requireOptionalNativeModule: (name: string) =>
          name === 'VeloqBackupFolder' || name === 'VeloqSharedDocuments' ? mockNative : null,
      }),
      () => ({
        ...jest.requireActual('expo-modules-core'),
        requireOptionalNativeModule: (name: string) =>
          name === 'VeloqGoogleDrive' ? mockNativeGoogleDriveBackupCarrier : null,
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
      () => {
        const TREE = 'content://com.example.documents/tree/primary%3ATraining';
        const unreachable = () => new Error('Permission Denial: no persisted grant');
        class MockFile {
          uri: string;
          constructor(uri: string) {
            this.uri = uri;
          }
          private get folderName(): string | null {
            return this.uri.startsWith(`${TREE}/`)
              ? decodeURIComponent(this.uri.slice(TREE.length + 1))
              : null;
          }
          get name(): string {
            return this.folderName ?? this.uri.split('/').pop()!;
          }
          get exists(): boolean {
            const name = this.folderName;
            return name !== null ? mockFolder.files.has(name) : mockFiles.has(this.uri);
          }
          get size(): number {
            const name = this.folderName;
            return (
              (name !== null ? mockFolder.files.get(name) : mockFiles.get(this.uri))?.length ?? 0
            );
          }
          async bytes(): Promise<Uint8Array> {
            const name = this.folderName;
            const bytes = name !== null ? mockFolder.files.get(name) : mockFiles.get(this.uri);
            if (!bytes) throw new Error(`missing ${this.uri}`);
            return bytes;
          }
          write(content: Uint8Array): void {
            const name = this.folderName;
            if (name === null) {
              mockFiles.set(this.uri, content);
              return;
            }
            if (!mockFolder.reachable) throw unreachable();
            mockFolder.files.set(name, mockFolder.truncates ? content.slice(0, 3) : content);
          }
          delete(): void {
            const name = this.folderName;
            if (name !== null) mockFolder.files.delete(name);
            else mockFiles.delete(this.uri);
          }
          rename(newName: string): void {
            const name = this.folderName;
            if (name === null || !mockFolder.files.has(name)) return;
            mockFolder.files.set(newName, mockFolder.files.get(name)!);
            mockFolder.files.delete(name);
            this.uri = `${TREE}/${encodeURIComponent(newName)}`;
          }
          async copy(destination: MockFile): Promise<void> {
            destination.write(await this.bytes());
          }
        }
        class MockDirectory {
          uri: string;
          constructor(uri: string) {
            this.uri = uri;
          }
          static pickDirectoryAsync = async () => {
            const picked = await mockPick();
            const dir = new MockDirectory(picked.uri);
            Object.defineProperty(dir, 'name', { value: picked.name });
            return dir;
          };
          get name(): string {
            return 'Training';
          }
          get exists(): boolean {
            if (this.uri !== TREE) return false;
            if (!mockFolder.reachable) throw unreachable();
            return true;
          }
          list(): MockFile[] {
            if (!mockFolder.reachable) throw unreachable();
            return [...mockFolder.files.keys()].map(
              (n) => new MockFile(`${TREE}/${encodeURIComponent(n)}`)
            );
          }
          createFile(name: string, _mimeType: string | null): MockFile {
            if (!mockFolder.reachable) throw unreachable();
            mockFolder.files.set(name, new Uint8Array());
            return new MockFile(`${TREE}/${encodeURIComponent(name)}`);
          }
        }
        return { File: MockFile, Directory: MockDirectory };
      },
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
        folderBackend: mockUnsetCarrier('folder'),
        forgetBackupFolder: () => {},
        pickBackupFolder: async () => null,
        getBackupFolderName: () => null,
      }),
    ],
    1
  )
);

jest.mock('expo-secure-store', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'expo-secure-store',
    [
      () => ({
        ...jest.requireActual('expo-secure-store'),
        getItemAsync: jest.fn().mockResolvedValue(null),
        setItemAsync: jest.fn().mockResolvedValue(undefined),
        deleteItemAsync: jest.fn().mockResolvedValue(undefined),
        // Keychain accessibility constants (must match expo-secure-store)
        WHEN_UNLOCKED: 0,
        AFTER_FIRST_UNLOCK: 1,
        ALWAYS: 2,
        WHEN_UNLOCKED_THIS_DEVICE_ONLY: 3,
        AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 4,
        ALWAYS_THIS_DEVICE_ONLY: 5,
      }),
      () => ({
        ...jest.requireActual('expo-secure-store'),
        WHEN_UNLOCKED_THIS_DEVICE_ONLY: 3,
        getItemAsync: async (key: string) => mockSecure.get(key) ?? null,
        setItemAsync: async (key: string, value: string) => {
          mockSecure.set(key, value);
        },
        deleteItemAsync: async (key: string) => {
          mockSecure.delete(key);
        },
      }),
    ],
    1
  )
);

const mockSettings = new Map<string, string>();

const mockStartBackup = jest.fn();

const mockSealedRecord = { sealedKeyId: async () => SEALED_KEY_ID };

let mockSettled = false;

const mockCarriers: BackupBackend[] = [];

let releaseUpload: (() => void) | null = null;

const upload = jest.fn(
  () =>
    new Promise<string>((resolve) => {
      releaseUpload = () => {
        mockSettled = true;
        resolve('veloq-backup.zip');
      };
    })
);

const testBackend: BackupBackend = {
  id: 'test-inflight',
  name: 'Test In Flight',
  isRemote: false,
  takes: () => true,
  isAvailable: async () => true,
  listBackups: async () => [],
  upload: () => upload(),
  download: async () => {},
  putObject: async () => {},
  listObjects: async () => [],
  fetchObject: async () => {},
};

async function untilUploading(nth = 1) {
  for (let i = 0; i < 300 && upload.mock.calls.length < nth; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  if (upload.mock.calls.length < nth) throw new Error(`upload ${nth} never started`);
}

const RECORD_URI = 'file:///docs/veloq-decisions.sealed';

const MOCK_ZIP_BYTES = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 7, 7, 7]);

const MOCK_AUTOMATIC_ZIP_BYTES = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 5, 5]);

const TREE_URI = 'content://com.example.documents/tree/primary%3ATraining';

const RUN_NAME = backupFileName('2026-03-14T06:30:00.000Z', true);

const IOS_FOLDER_URI = 'file:///private/var/mobile/Library/Mobile%20Documents/Training/';

const mockRecordScope = jest.requireActual<typeof import('@/__tests__/__shared__/veloqrsStub')>(
  '@/__tests__/__shared__/veloqrsStub'
).RecordScope;

const mockFiles = new Map<string, Uint8Array>();

const mockFolder = { files: new Map<string, Uint8Array>(), reachable: true, truncates: false };

const mockShared = { files: new Map<string, Uint8Array>(), refuses: false };

const mockPick = jest.fn<Promise<{ uri: string; name: string }>, []>();

const mockNative: Record<string, jest.Mock> = {};

const mockWebdavUpload = jest.fn(async (_path: string, _entry: unknown) => {});

const mockWebdavHeld = new Map<string, Uint8Array>();

const os = Platform.OS;

function onPlatform(platform: 'ios' | 'android'): void {
  Object.defineProperty(Platform, 'OS', { value: platform, configurable: true });
}

function stampOf(name: string): number | null {
  const timestamp = backupNameTimestamp(name);
  return timestamp ? Date.parse(timestamp) : null;
}

function installIosNative(): void {
  const unavailable = () =>
    Object.assign(new Error('The folder could not be resolved'), {
      code: 'ERR_FOLDER_UNAVAILABLE',
    });
  mockNative.bookmarkFolder = jest.fn((_uri: string) => 'Ym9va21hcmstMQ==');
  mockNative.writeToBookmarkedFolder = jest.fn(
    (_bookmark: string, from: string, name: string, replace: boolean) => {
      if (!mockFolder.reachable) throw unavailable();
      if (mockFolder.files.has(name) && !replace) {
        throw Object.assign(new Error('The file already exists'), {
          code: 'NSFileWriteFileExistsError',
        });
      }
      mockFolder.files.set(name, mockFiles.get(`file://${from}`)!);
      return { bookmark: 'Ym9va21hcmstMg==' };
    }
  );
  mockNative.isFolderUbiquitous = jest.fn((_bookmark: string) => ({
    ubiquitous: false,
    bookmark: null,
  }));
  mockNative.listBookmarkedFolder = jest.fn((_bookmark: string) => {
    if (!mockFolder.reachable) throw unavailable();
    return {
      files: [...mockFolder.files].map(([name, bytes]) => ({ name, size: bytes.length })),
      bookmark: null,
    };
  });
  mockNative.readFromBookmarkedFolder = jest.fn((_bookmark: string, name: string, to: string) => {
    if (!mockFolder.reachable) throw unavailable();
    mockFiles.set(`file://${to}`, mockFolder.files.get(name)!);
    return { bookmark: null };
  });
}

function installSharedDocumentsNative(supported = true): void {
  mockNative.sharedDocumentsSupported = jest.fn(() => supported);
  mockNative.writeSharedDocument = jest.fn(
    async (from: string, name: string, _mime: string, replace: boolean) => {
      if (mockShared.refuses) throw new Error('The media store refused the file');
      if (replace) mockShared.files.delete(name);
      // A taken name is kept under a numbered one, as the media store does.
      let stored = name;
      for (let n = 1; mockShared.files.has(stored); n += 1) stored = `${name} (${n})`;
      mockShared.files.set(stored, mockFiles.get(`file://${from}`)!);
      return stored;
    }
  );
  mockNative.listSharedDocuments = jest.fn(async () =>
    [...mockShared.files].map(([name, bytes]) => ({ name, size: bytes.length }))
  );
  mockNative.readSharedDocument = jest.fn(async (name: string, to: string) => {
    const bytes = mockShared.files.get(name);
    if (!bytes) throw new Error(`No ${name} in Documents/Veloq`);
    mockFiles.set(`file://${to}`, bytes);
  });
}

const MOCK_ZIP_BYTESGoogleDriveBackupCarrier = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 9, 9, 9, 9]);

const ACCOUNT = 'rider@example.org';

const mockSecure = new Map<string, string>();

interface DriveFile {
  name: string;
  parents: string[];
  createdTime: string;
  bytes: Uint8Array;
  appProperties?: Record<string, string>;
}

const mockDrive = {
  files: new Map<string, DriveFile>(),
  nextId: 1,
  token: 'token-1',
  /** A status the next create answers with instead of creating, when set. */
  refuseCreate: null as null | { status: number; body: string },
  /** Whether the content upload keeps only part of the bytes. */
  truncates: false,
  revoked: [] as string[],
  deletes: [] as string[],
  requests: [] as string[],
};

const mockNativeGoogleDriveBackupCarrier = {
  consented: true,
  authorizeGoogleDrive: jest.fn(async (interactive: boolean) => {
    if (!mockNativeGoogleDriveBackupCarrier.consented && !interactive) {
      throw Object.assign(new Error('consent needed'), { code: 'ERR_GOOGLE_SIGN_IN_NEEDED' });
    }
    mockNativeGoogleDriveBackupCarrier.consented = true;
    return mockDrive.token;
  }),
  clearGoogleDriveToken: jest.fn(async (_token: string) => {}),
};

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
  };
}

function mockDriveAnswer(
  method: string,
  url: string,
  headers: Record<string, string>,
  body?: Uint8Array | string
): { status: number; body: string | Uint8Array } {
  const at = new URL(url);
  mockDrive.requests.push(`${method} ${at.pathname}`);
  if (at.host === 'oauth2.googleapis.com' && at.pathname === '/revoke') {
    mockDrive.revoked.push(String(body).replace(/^token=/, ''));
    mockDrive.files.clear();
    return { status: 200, body: '' };
  }
  if (headers.Authorization !== `Bearer ${mockDrive.token}`) {
    return { status: 401, body: '{"error":{"code":401,"message":"Invalid Credentials"}}' };
  }
  const json = (status: number, value: unknown) => ({ status, body: JSON.stringify(value) });
  const path = at.pathname;
  if (method === 'GET' && path === '/drive/v3/about') {
    return json(200, { user: { emailAddress: ACCOUNT } });
  }
  if (method === 'GET' && path === '/drive/v3/files') {
    if (at.searchParams.get('spaces') !== 'appDataFolder') return json(200, { files: [] });
    const q = at.searchParams.get('q') ?? '';
    const nameQuery = /name\s*=\s*'([^']+)'/.exec(q)?.[1];
    const files = [...mockDrive.files.entries()]
      .filter(([, f]) => f.parents.includes('appDataFolder'))
      .filter(([, f]) => !nameQuery || f.name === nameQuery)
      .sort(([, a], [, b]) => b.createdTime.localeCompare(a.createdTime))
      .map(([id, f]) => ({
        id,
        name: f.name,
        createdTime: f.createdTime,
        size: String(f.bytes.length),
        ...(f.appProperties ? { appProperties: f.appProperties } : {}),
      }));
    return json(200, { files });
  }
  if (method === 'POST' && path === '/drive/v3/files') {
    if (mockDrive.refuseCreate) return mockDrive.refuseCreate;
    const meta = JSON.parse(String(body)) as {
      name: string;
      parents?: string[];
      appProperties?: Record<string, string>;
    };
    const id = `drive-${mockDrive.nextId++}`;
    mockDrive.files.set(id, {
      name: meta.name,
      parents: meta.parents ?? ['root'],
      createdTime: new Date(Date.now() + mockDrive.nextId).toISOString(),
      bytes: new Uint8Array(),
      ...(meta.appProperties ? { appProperties: meta.appProperties } : {}),
    });
    return json(200, { id, name: meta.name });
  }
  const content = /^\/upload\/drive\/v3\/files\/([^/]+)$/.exec(path);
  if (method === 'PATCH' && content && at.searchParams.get('uploadType') === 'media') {
    const file = mockDrive.files.get(content[1]);
    if (!file) return json(404, { error: { code: 404 } });
    const bytes = body as Uint8Array;
    file.bytes = mockDrive.truncates ? bytes.slice(0, bytes.length - 2) : bytes;
    return json(200, { id: content[1] });
  }
  const one = /^\/drive\/v3\/files\/([^/]+)$/.exec(path);
  if (one && method === 'GET' && at.searchParams.get('alt') === 'media') {
    const file = mockDrive.files.get(one[1]);
    return file ? { status: 200, body: file.bytes } : json(404, { error: { code: 404 } });
  }
  if (one && method === 'DELETE') {
    mockDrive.deletes.push(one[1]);
    mockDrive.files.delete(one[1]);
    return { status: 204, body: '' };
  }
  return json(400, { error: { code: 400, message: `unexpected ${method} ${path}` } });
}

const realFetch = global.fetch;

async function settle(): Promise<void> {
  for (let i = 0; i < 10; i++) await new Promise((resolve) => setTimeout(resolve, 0));
}

function driveFiles(): DriveFile[] {
  return [...mockDrive.files.values()];
}

afterAll(settleVariants);

describe('autoBackupInFlight', () => {
  beforeAll(() => {
    useVariant('@/features/settings/lib/autobackup/backends/carriers', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('expo-file-system/legacy', 0);
    useVariant('@/features/settings/lib/autobackup/zipFingerprint', 0);
    useVariant('@/features/settings/lib/autobackup/backends/webdavBackend', 1);
    useVariant('expo-network', 1);
    useVariant('expo-modules-core', 1);
    useVariant('expo-file-system', 1);
    useVariant('@/features/settings/lib/autobackup/backends/folderBackend', 0);
    useVariant('expo-secure-store', 0);
  });

  describe('autoBackupInFlight', () => {
    beforeAll(() => {
      useVariant('@/features/settings/lib/autobackup/backends/carriers', 0);
      useVariant('@/shared/native/engine', 0);
      useVariant('expo-file-system/legacy', 0);
      useVariant('@/features/settings/lib/autobackup/zipFingerprint', 0);
      useVariant('@/features/settings/lib/autobackup/backends/webdavBackend', 0);
      useVariant('expo-network', 0);
      useVariant('expo-modules-core', 0);
      useVariant('expo-file-system', 0);
      mockCarriers.push(testBackend);
    });

    /**
     * Scenario: two of the three auto-backup triggers arrive close together. A
     * sync settles and the app is backgrounded a second later, or a foreground
     * follows a background. Both reach `performBackup`, and the last-backup
     * timestamp is not written until the upload has finished, so both pass the
     * throttle.
     *
     * Expected behaviour: the second one joins the first rather than starting a
     * second archive. Rust refuses a concurrent `runRecordBackup` outright, rejecting
     * "A backup is already running", and all three triggers swallow their errors,
     * so without a guard the collision is a wasted archive write nobody sees.
     */

    // The stub carriers keep nothing, so every copy they hand back reads as the zip sent.

    /** The upload starts asynchronously, so "during the backup" is a wait. */

    beforeEach(() => {
      mockSettings.clear();
      mockSettings.set('__auto_backup_enabled', '1');
      mockStartBackup.mockClear();
      upload.mockClear();
      mockSettled = false;
      releaseUpload = null;
    });

    describe('the auto-backup in-flight guard', () => {
      it('writes one archive when two triggers arrive during the same backup', async () => {
        const first = performBackup();
        await untilUploading();
        const second = performBackup();

        releaseUpload?.();
        const [a, b] = await Promise.all([first, second]);

        expect(mockStartBackup).toHaveBeenCalledTimes(1);
        expect(upload).toHaveBeenCalledTimes(1);
        expect(a.wroteZip).toBe(true);
        expect(b).toBe(a);
      });

      it('runs no queued forced backup after a stop asked while the record uploads', async () => {
        const first = performBackup();
        await untilUploading();
        const queued = performBackup(true);

        expect(requestBackupRunStop()).toBe(true);
        releaseUpload?.();
        await Promise.all([first, queued]);

        expect(mockStartBackup).toHaveBeenCalledTimes(1);
        expect(upload).toHaveBeenCalledTimes(1);
      });

      it('answers that nothing is running to stop when no backup is going', () => {
        expect(requestBackupRunStop()).toBe(false);
      });

      it("hands the second caller the first one's answer, not a refusal", async () => {
        const first = performBackup();
        await untilUploading();
        const second = performBackup();

        releaseUpload?.();

        await expect(second).resolves.toBe(await first);
      });

      it('lets a later backup start once the first has finished', async () => {
        const first = performBackup();
        await untilUploading();
        releaseUpload?.();
        await first;

        mockSettings.delete('__last_auto_backup');
        const later = performBackup();
        await untilUploading(2);
        releaseUpload?.();
        await later;

        expect(mockStartBackup).toHaveBeenCalledTimes(2);
      });

      it('holds the two triggers that fire closest together to one run', async () => {
        onSyncComplete();
        await untilUploading();
        onAppBackground();

        releaseUpload?.();
        await new Promise((resolve) => setImmediate(resolve));

        expect(mockStartBackup).toHaveBeenCalledTimes(1);
      });

      it('queues a forced backup asked for after the recovery key changed during a forced run', async () => {
        let held = 'aa11';
        setHeldBackupKeyIdSource(() => held);
        try {
          const first = performBackup(true);
          await untilUploading();
          held = 'bb22';
          const second = performBackup(true);

          releaseUpload?.();
          await first;
          await untilUploading(2);
          releaseUpload?.();
          await second;

          expect(mockStartBackup).toHaveBeenCalledTimes(2);
        } finally {
          setHeldBackupKeyIdSource(null);
        }
      });

      it('releases the guard when the backup throws, so the next one is not stuck', async () => {
        mockStartBackup.mockImplementationOnce(() => {
          throw new Error('archive refused');
        });

        await expect(performBackup()).rejects.toThrow('archive refused');

        mockSettled = true;
        const next = performBackup();
        await untilUploading(1);
        releaseUpload?.();
        await next;

        expect(mockStartBackup).toHaveBeenCalledTimes(2);
      });
    });
  });

  describe('the iCloud Drive notice an earlier build answered', () => {
    beforeAll(() => {
      useVariant('@/features/settings/lib/autobackup/backends/carriers', 1);
      useVariant('@/shared/native/engine', 1);
      useVariant('expo-file-system/legacy', 1);
      useVariant('@/features/settings/lib/autobackup/zipFingerprint', 1);
      useVariant('@/features/settings/lib/autobackup/backends/webdavBackend', 0);
      useVariant('expo-network', 0);
      useVariant('expo-modules-core', 0);
      useVariant('expo-file-system', 0);
    });

    it('is cleared by a wipe, so a new athlete on the same phone starts without it', () => {
      mockSettings.set('__backup_icloud_notice_answered', '1');
      forgetBackupCarrier();
      expect(mockSettings.has('__backup_icloud_notice_answered')).toBe(false);
    });

    it("forgets the answer that let a key's carrier rides go", () => {
      mockSettings.set('__pack_rides_released', 'ab12');
      forgetBackupCarrier();
      expect(mockSettings.has('__pack_rides_released')).toBe(false);
    });
  });

  describe('folderBackupCarrier', () => {
    beforeAll(() => {
      useVariant('@/features/settings/lib/autobackup/backends/carriers', 1);
      useVariant('@/shared/native/engine', 2);
      useVariant('expo-file-system/legacy', 2);
      useVariant('@/features/settings/lib/autobackup/zipFingerprint', 2);
      useVariant('@/features/settings/lib/autobackup/backends/webdavBackend', 1);
      useVariant('expo-network', 1);
      useVariant('expo-modules-core', 1);
      useVariant('expo-file-system', 1);
    });

    /**
     * Scenario: the athlete picks a folder of their own, a Files folder on iOS or
     * a storage-access folder on Android, and automatic backup copies the record
     * zip into it beside any other carrier.
     *
     * Expected behaviour: every run adds one timestamped zip and deletes nothing.
     * A folder that has gone out of reach is a failure the athlete has to act on,
     * and the other carriers carry on. Forgetting the carriers forgets the folder.
     */

    /** The record the engine writes for an automatic backup, which leaves the export privacy home out. */

    /** The name the run at the faked clock's instant writes. */

    /** Every file on the device by uri, the record zip among them. */

    /**
     * The picked folder's contents by name, whether it can still be reached, and
     * whether it keeps only part of what is written to it.
     */

    /** What Veloq wrote to the shared `Documents/Veloq` through the media store, by name. */

    /** What the stub WebDAV server holds, by the id its upload returned. */

    // This suite answers no native module but its own, and expo-crypto needs one at
    // import, so the copy a run fetches back is hashed here from the files above.

    /** Whether `name` is a zip a run writes, and the instant it names. */

    /** The native side's iOS folder, by bookmark: a revoked one throws as the module does. */

    beforeEach(() => {
      jest.useFakeTimers({ now: new Date('2026-03-14T06:30:00.000Z'), doNotFake: ['nextTick'] });
      mockSettings.clear();
      mockFiles.clear();
      mockFolder.files.clear();
      mockFolder.reachable = true;
      mockFolder.truncates = false;
      mockShared.files.clear();
      mockShared.refuses = false;
      mockWebdavUpload.mockClear();
      mockWebdavHeld.clear();
      mockPick.mockReset();
      for (const key of Object.keys(mockNative)) delete mockNative[key];
      mockNative.releaseFolderGrant = jest.fn();
      mockSettings.set('__auto_backup_enabled', '1');
    });

    afterEach(() => {
      jest.useRealTimers();
      Object.defineProperty(Platform, 'OS', { value: os, configurable: true });
    });

    describe('on Android, a storage-access folder', () => {
      beforeEach(async () => {
        onPlatform('android');
        mockPick.mockResolvedValue({ uri: TREE_URI, name: 'Training' });
        expect(await pickBackupFolder()).toBe('Training');
      });

      it('holds the picked folder and its name', async () => {
        expect(getBackupFolderName()).toBe('Training');
        expect(await folderBackend.isAvailable()).toBe(true);
      });

      it('gets one timestamped zip holding the automatic record from a run', async () => {
        const result = await performBackup(true);

        expect(result.carriers.folder).toEqual({ status: 'written' });
        const names = [...mockFolder.files.keys()];
        expect(names).toHaveLength(1);
        expect(stampOf(names[0])).toBe(Date.parse('2026-03-14T06:30:00.000Z'));
        expect(mockFolder.files.get(names[0])).toEqual(MOCK_AUTOMATIC_ZIP_BYTES);
        expect([...mockFiles.keys()].filter((uri) => uri.startsWith('file:///cache/'))).toEqual([]);
      });

      it('gives WebDAV, the device copy and the folder the record without the export privacy home', async () => {
        const result = await performBackup(true);

        expect(result.carriers.webdav).toEqual({ status: 'written' });
        expect(mockWebdavUpload).toHaveBeenCalledWith(RECORD_URI, expect.anything());
        expect(mockWebdavHeld.get('veloq-dav.zip')).toEqual(MOCK_AUTOMATIC_ZIP_BYTES);
        expect(mockFiles.get(RECORD_URI)).toEqual(MOCK_AUTOMATIC_ZIP_BYTES);
        expect([...mockFolder.files.values()]).toEqual([MOCK_AUTOMATIC_ZIP_BYTES]);
      });

      it('reports a folder that kept only part of the zip as unverified and owes it the zip', async () => {
        mockFolder.truncates = true;

        const result = await performBackup(true);

        expect(result.carriers.folder).toEqual({ status: 'failed', kind: 'unverified' });
        expect(result.carriers.webdav).toEqual({ status: 'written' });
        expect(JSON.parse(mockSettings.get('__backup_owed_carriers') ?? '[]')).toEqual(['folder']);
        expect([...mockFiles.keys()].filter((uri) => uri.startsWith('file:///cache/'))).toEqual([]);
        expect([...mockFolder.files.keys()]).toEqual([]);
        expect(mockSettings.get('__backup_copy_in_hand') ?? '').toBe('');
      });

      it('removes the copy a killed run left under its name before the next run uploads', async () => {
        const stale = backupFileName('2026-03-13T06:30:00.000Z', true);
        mockFolder.files.set(stale, new Uint8Array());
        mockSettings.set('__backup_copy_in_hand', JSON.stringify({ folder: stale }));

        const result = await performBackup(true);

        expect(result.carriers.folder).toEqual({ status: 'written' });
        expect(mockFolder.files.has(stale)).toBe(false);
        expect([...mockFolder.files.keys()]).toHaveLength(1);
        expect(mockSettings.get('__backup_copy_in_hand') ?? '').toBe('');
      });

      it('keeps the first zip when a second run adds its own', async () => {
        await performBackup(true);
        jest.setSystemTime(new Date('2026-03-15T06:30:00.000Z'));
        await performBackup(true);

        const stamps = [...mockFolder.files.keys()].map(stampOf).sort();
        expect(stamps).toEqual([
          Date.parse('2026-03-14T06:30:00.000Z'),
          Date.parse('2026-03-15T06:30:00.000Z'),
        ]);
      });

      it('records the folder as out of reach when the grant is revoked, and WebDAV still uploads', async () => {
        mockFolder.reachable = false;

        const result = await performBackup(true);

        expect(result.carriers.folder).toEqual({ status: 'failed', kind: 'folder_unavailable' });
        expect(result.carriers.webdav).toEqual({ status: 'written' });
        expect(mockWebdavUpload).toHaveBeenCalledWith(RECORD_URI, expect.anything());
        expect(getBackupFailures().folder).toMatchObject({ kind: 'folder_unavailable' });
        expect(failureMessageKey('folder_unavailable')).toBe('backup.backupFailedFolder');
      });

      it('clears the failure once the folder takes a zip again', async () => {
        mockFolder.reachable = false;
        await performBackup(true);
        mockFolder.reachable = true;
        await performBackup(true);

        expect(getBackupFailures()).toEqual({});
      });

      it('forgets the folder and releases the grant with the carriers', async () => {
        forgetBackupCarrier();

        expect(mockSettings.has('__backup_folder')).toBe(false);
        expect(getBackupFolderName()).toBeNull();
        expect(await folderBackend.isAvailable()).toBe(false);
        expect(mockNative.releaseFolderGrant).toHaveBeenCalledWith(TREE_URI);
        expect((await performBackup(true)).carriers.folder).toEqual({
          status: 'skipped',
          reason: 'unavailable',
        });
      });

      it('lists the zips a run wrote, newest first, and nothing else', async () => {
        mockFolder.files.set('veloq-2026-01-02T08-00-00-000Z.zip', new Uint8Array(10));
        mockFolder.files.set('holiday.jpg', new Uint8Array(3));
        mockFolder.files.set('veloq-2026-02-03T09-15-00-250Z.zip', new Uint8Array(20));

        const entries = await folderBackend.listBackups();

        expect(entries.map((e) => [e.id, e.timestamp, e.sizeBytes])).toEqual([
          ['veloq-2026-02-03T09-15-00-250Z.zip', '2026-02-03T09:15:00.250Z', 20],
          ['veloq-2026-01-02T08-00-00-000Z.zip', '2026-01-02T08:00:00.000Z', 10],
        ]);
      });

      it('lists a zip the athlete saved there from the share sheet', async () => {
        mockFolder.files.set('veloq-backup-2026-10-10.zip', new Uint8Array(12));

        const entries = await folderBackend.listBackups();

        expect(entries.map((e) => [e.id, e.timestamp, e.sizeBytes])).toEqual([
          ['veloq-backup-2026-10-10.zip', new Date(2026, 9, 10).toISOString(), 12],
        ]);
      });

      describe('sealed pack objects beside the record', () => {
        const PACK = 'veloq-pack-abcd-2024-05.sealed';
        const PACK_BYTES = new Uint8Array([9, 8, 7, 6, 5]);

        beforeEach(() => {
          mockFiles.set('file:///cache/pack', PACK_BYTES);
        });

        it('puts an object by name, lists it by prefix with its size and fetches the same bytes', async () => {
          await folderBackend.putObject(PACK, 'file:///cache/pack');

          expect(mockFolder.files.get(PACK)).toEqual(PACK_BYTES);
          await expect(folderBackend.listObjects('veloq-pack-abcd-')).resolves.toEqual([
            { name: PACK, sizeBytes: PACK_BYTES.length },
          ]);
          await expect(folderBackend.listObjects('veloq-pack-zzzz-')).resolves.toEqual([]);
          await folderBackend.fetchObject(PACK, 'file:///cache/out');
          expect(mockFiles.get('file:///cache/out')).toEqual(PACK_BYTES);
        });

        it('keeps the object out of the record listing', async () => {
          await folderBackend.putObject(PACK, 'file:///cache/pack');
          await expect(folderBackend.listBackups()).resolves.toEqual([]);
        });

        it('fetches an object to a plain destination path as the file that path names', async () => {
          await folderBackend.putObject(PACK, 'file:///cache/pack');
          await folderBackend.fetchObject(PACK, '/cache/out');
          expect(mockFiles.get('file:///cache/out')).toEqual(PACK_BYTES);
          expect(mockFiles.has('/cache/out')).toBe(false);
        });

        it('replaces an object of the same name rather than keeping two', async () => {
          await folderBackend.putObject(PACK, 'file:///cache/pack');
          mockFiles.set('file:///cache/pack', new Uint8Array([1, 2]));
          await folderBackend.putObject(PACK, 'file:///cache/pack');

          expect([...mockFolder.files.keys()]).toEqual([PACK]);
          expect(mockFolder.files.get(PACK)).toEqual(new Uint8Array([1, 2]));
        });
      });

      it('copies a listed zip out for restore', async () => {
        mockFolder.files.set('veloq-2026-01-02T08-00-00-000Z.zip', MOCK_ZIP_BYTES);

        await folderBackend.download(
          'veloq-2026-01-02T08-00-00-000Z.zip',
          'file:///cache/restore.zip'
        );

        expect(mockFiles.get('file:///cache/restore.zip')).toEqual(MOCK_ZIP_BYTES);
      });

      it('keeps the held folder when the picker is dismissed', async () => {
        mockPick.mockRejectedValue(
          Object.assign(new Error('The file picker was cancelled by the user'), {
            code: 'ERR_PICKER_CANCELLED',
          })
        );

        expect(await pickBackupFolder()).toBeNull();
        expect(getBackupFolderName()).toBe('Training');
        expect(mockNative.releaseFolderGrant).not.toHaveBeenCalled();
      });

      it('names a picked folder whose picker gives no name by the end of its address', async () => {
        const root = 'content://com.example.documents/tree/primary%3AOutings%2FArchive';
        mockPick.mockResolvedValue({ uri: root, name: '' });

        expect(await pickBackupFolder()).toBe('Archive');
        expect(getBackupFolderName()).toBe('Archive');
      });

      it('releases the grant on the folder it replaces', async () => {
        const other = 'content://com.example.documents/tree/primary%3AOther';
        mockPick.mockResolvedValue({ uri: other, name: 'Other' });

        expect(await pickBackupFolder()).toBe('Other');
        expect(mockSettings.get('__backup_folder')).toBe(other);
        expect(mockNative.releaseFolderGrant).toHaveBeenCalledWith(TREE_URI);
      });
    });

    /** The native side's media store writes to `Documents/Veloq`, on Android 10 and later. */

    describe('on Android with the device copy chosen and no folder picked, the shared Documents/Veloq', () => {
      beforeEach(() => {
        onPlatform('android');
        installSharedDocumentsNative();
        startBackupFolder();
      });

      it('is the folder before anything is picked', async () => {
        expect(getBackupFolderName()).toBe('Documents/Veloq');
        expect(isSharedBackupFolder()).toBe(true);
        expect(await folderBackend.isAvailable()).toBe(true);
      });

      it('takes the automatic record from a run, read back the same as that zip', async () => {
        const result = await performBackup(true);

        expect(result.carriers.folder).toEqual({ status: 'written' });
        expect([...mockShared.files.keys()]).toEqual([RUN_NAME]);
        expect(mockShared.files.get(RUN_NAME)).toEqual(MOCK_AUTOMATIC_ZIP_BYTES);
        expect(mockNative.writeSharedDocument).toHaveBeenCalledWith(
          '/docs/veloq-decisions.sealed',
          RUN_NAME,
          'application/octet-stream',
          false
        );
        expect([...mockFiles.keys()].filter((uri) => uri.startsWith('file:///cache/'))).toEqual([]);
      });

      it('replaces a pack object of the same name rather than keeping a numbered second', async () => {
        const pack = 'veloq-pack-abcd-2024-05.sealed';
        mockFiles.set('file:///cache/pack', new Uint8Array([9, 8, 7]));
        await folderBackend.putObject(pack, 'file:///cache/pack');
        mockFiles.set('file:///cache/pack', new Uint8Array([1, 2]));
        await folderBackend.putObject(pack, 'file:///cache/pack');

        expect([...mockShared.files.keys()]).toEqual([pack]);
        expect(mockShared.files.get(pack)).toEqual(new Uint8Array([1, 2]));
      });

      it('owes the zip and shows the failure when the media store refuses it', async () => {
        mockShared.refuses = true;

        const result = await performBackup(true);

        expect(result.carriers.folder).toMatchObject({ status: 'failed' });
        expect(result.carriers.webdav).toEqual({ status: 'written' });
        expect(JSON.parse(mockSettings.get('__backup_owed_carriers') ?? '[]')).toEqual(['folder']);
      });

      it('lists what it wrote there for restore and copies one out', async () => {
        mockShared.files.set('veloq-2026-01-02T08-00-00-000Z.zip', MOCK_ZIP_BYTES);
        mockShared.files.set('veloq-2026-02-03T09-15-00-250Z.zip', new Uint8Array(20));
        mockShared.files.set('notes.txt', new Uint8Array(1));

        const entries = await folderBackend.listBackups();
        await folderBackend.download(
          'veloq-2026-01-02T08-00-00-000Z.zip',
          'file:///cache/restore.zip'
        );

        expect(entries.map((e) => e.id)).toEqual([
          'veloq-2026-02-03T09-15-00-250Z.zip',
          'veloq-2026-01-02T08-00-00-000Z.zip',
        ]);
        expect(mockFiles.get('file:///cache/restore.zip')).toEqual(MOCK_ZIP_BYTES);
      });

      it('gives way to a folder the athlete picks, which takes the next run alone', async () => {
        mockPick.mockResolvedValue({ uri: TREE_URI, name: 'Training' });
        await pickBackupFolder();

        await performBackup(true);

        expect(getBackupFolderName()).toBe('Training');
        expect(isSharedBackupFolder()).toBe(false);
        expect([...mockFolder.files.keys()]).toEqual([RUN_NAME]);
        expect(mockShared.files.size).toBe(0);
      });

      it('writes nothing once stopped, and a picked folder turns the copy back on', async () => {
        stopBackupFolder();

        expect(getBackupFolderName()).toBeNull();
        expect(isSharedBackupFolder()).toBe(false);
        expect((await performBackup(true)).carriers.folder).toEqual({
          status: 'skipped',
          reason: 'unavailable',
        });
        expect(mockShared.files.size).toBe(0);

        mockPick.mockResolvedValue({ uri: TREE_URI, name: 'Training' });
        await pickBackupFolder();
        expect(getBackupFolderName()).toBe('Training');
      });

      it('stops a picked folder too, releasing its grant, rather than falling back', async () => {
        mockPick.mockResolvedValue({ uri: TREE_URI, name: 'Training' });
        await pickBackupFolder();

        stopBackupFolder();

        expect(getBackupFolderName()).toBeNull();
        expect(mockNative.releaseFolderGrant).toHaveBeenCalledWith(TREE_URI);
      });

      it('is off for whoever signs in after the carriers are forgotten, until they choose it', async () => {
        forgetBackupCarrier();

        expect(getBackupFolderName()).toBeNull();
        expect((await performBackup(true)).carriers.folder).toEqual({
          status: 'skipped',
          reason: 'unavailable',
        });
        expect(mockShared.files.size).toBe(0);

        startBackupFolder();
        expect(getBackupFolderName()).toBe('Documents/Veloq');
      });

      it('is not offered below Android 10, where the media store has no relative path', async () => {
        installSharedDocumentsNative(false);

        expect(getBackupFolderName()).toBeNull();
        expect(await folderBackend.isAvailable()).toBe(false);
      });
    });

    describe('on iOS, a Files folder held by bookmark', () => {
      beforeEach(async () => {
        onPlatform('ios');
        installIosNative();
        mockPick.mockResolvedValue({ uri: IOS_FOLDER_URI, name: 'Training' });
        expect(await pickBackupFolder()).toBe('Training');
      });

      it('stores the bookmark made from the picked folder', () => {
        expect(mockNative.bookmarkFolder).toHaveBeenCalledWith(IOS_FOLDER_URI);
        expect(mockSettings.get('__backup_folder')).toBe('Ym9va21hcmstMQ==');
        expect(getBackupFolderName()).toBe('Training');
      });

      it('copies the automatic record in through the bookmark and keeps the one it refreshed', async () => {
        const result = await performBackup(true);

        expect(result.carriers.folder).toEqual({ status: 'written' });
        expect(mockNative.writeToBookmarkedFolder).toHaveBeenCalledWith(
          'Ym9va21hcmstMQ==',
          '/docs/veloq-decisions.sealed',
          RUN_NAME,
          false
        );
        expect(mockFolder.files.get(RUN_NAME)).toEqual(MOCK_AUTOMATIC_ZIP_BYTES);
        expect(mockNative.readFromBookmarkedFolder).toHaveBeenCalledWith(
          'Ym9va21hcmstMg==',
          RUN_NAME,
          `/cache/read-backs/folder-${RUN_NAME}`
        );
        expect(mockSettings.get('__backup_folder')).toBe('Ym9va21hcmstMg==');
      });

      it('replaces a pack object of the same name on a second put', async () => {
        const pack = 'veloq-pack-abcd-2024-05.sealed';
        mockFiles.set('file:///cache/pack', new Uint8Array([9, 8, 7]));
        await folderBackend.putObject(pack, 'file:///cache/pack');
        mockFiles.set('file:///cache/pack', new Uint8Array([1, 2]));
        await folderBackend.putObject(pack, 'file:///cache/pack');

        expect([...mockFolder.files.keys()]).toEqual([pack]);
        expect(mockFolder.files.get(pack)).toEqual(new Uint8Array([1, 2]));
      });

      it('records a stale bookmark that will not resolve as out of reach, and WebDAV still uploads', async () => {
        mockFolder.reachable = false;

        const result = await performBackup(true);

        expect(result.carriers.folder).toEqual({ status: 'failed', kind: 'folder_unavailable' });
        expect(result.carriers.webdav).toEqual({ status: 'written' });
        expect(getBackupFailures().folder).toMatchObject({ kind: 'folder_unavailable' });
      });

      it('lists through the bookmark, newest first', async () => {
        mockFolder.files.set('veloq-2026-01-02T08-00-00-000Z.zip', new Uint8Array(10));
        mockFolder.files.set('notes.txt', new Uint8Array(1));
        mockFolder.files.set('veloq-2026-02-03T09-15-00-250Z.zip', new Uint8Array(20));

        const entries = await folderBackend.listBackups();

        expect(entries.map((e) => e.id)).toEqual([
          'veloq-2026-02-03T09-15-00-250Z.zip',
          'veloq-2026-01-02T08-00-00-000Z.zip',
        ]);
      });

      it('waits for a copy out of the folder that is still downloading before restore goes on', async () => {
        let finish!: () => void;
        mockNative.readFromBookmarkedFolder = jest.fn(
          (_bookmark: string, name: string, to: string) =>
            new Promise<{ bookmark: string }>((resolve) => {
              finish = () => {
                mockFiles.set(`file://${to}`, mockFolder.files.get(name)!);
                resolve({ bookmark: 'Ym9va21hcmstMw==' });
              };
            })
        );
        mockFolder.files.set('veloq-2026-01-02T08-00-00-000Z.zip', MOCK_ZIP_BYTES);
        let settled = false;

        const download = folderBackend
          .download('veloq-2026-01-02T08-00-00-000Z.zip', 'file:///cache/restore.zip')
          .then(() => {
            settled = true;
          });
        await Promise.resolve();
        await Promise.resolve();

        expect(settled).toBe(false);
        expect(mockFiles.has('file:///cache/restore.zip')).toBe(false);
        finish();
        await download;
        expect(mockFiles.get('file:///cache/restore.zip')).toEqual(MOCK_ZIP_BYTES);
        expect(mockSettings.get('__backup_folder')).toBe('Ym9va21hcmstMw==');
      });

      it('reports a folder the native side rejects as out of reach as the folder-unavailable failure', async () => {
        const unavailable = Object.assign(new Error('The folder could not be resolved'), {
          code: 'ERR_FOLDER_UNAVAILABLE',
        });
        mockNative.readFromBookmarkedFolder = jest.fn(async () => {
          throw unavailable;
        });
        mockNative.listBookmarkedFolder = jest.fn(async () => {
          throw unavailable;
        });
        mockNative.writeToBookmarkedFolder = jest.fn(async () => {
          throw unavailable;
        });

        await expect(
          folderBackend.download('veloq-2026-01-02T08-00-00-000Z.zip', 'file:///cache/restore.zip')
        ).rejects.toMatchObject({ kind: 'folder_unavailable' });
        await expect(folderBackend.listBackups()).rejects.toMatchObject({
          kind: 'folder_unavailable',
        });
        await expect(
          folderBackend.upload('file:///docs/veloq-decisions.zip', {
            timestamp: '2026-03-14T06:30:00.000Z',
            sizeBytes: 7,
            appVersion: '',
          })
        ).rejects.toMatchObject({ kind: 'folder_unavailable' });
        expect(mockSettings.get('__backup_folder')).toBe('Ym9va21hcmstMQ==');
      });

      it('has no shared folder to fall back on', () => {
        installSharedDocumentsNative();
        forgetBackupFolder();

        expect(getBackupFolderName()).toBeNull();
        expect(isSharedBackupFolder()).toBe(false);
      });

      it('forgets the bookmark with the carriers and releases no Android grant', async () => {
        forgetBackupFolder();

        expect(mockSettings.has('__backup_folder')).toBe(false);
        expect(await folderBackend.isAvailable()).toBe(false);
        expect(mockNative.releaseFolderGrant).not.toHaveBeenCalled();
      });
    });
  });
});

describe('googleDriveBackupCarrier', () => {
  beforeAll(() => {
    useVariant('@/features/settings/lib/autobackup/backends/carriers', 1);
    useVariant('@/shared/native/engine', 3);
    useVariant('expo-file-system/legacy', 3);
    useVariant('@/features/settings/lib/autobackup/zipFingerprint', 2);
    useVariant('@/features/settings/lib/autobackup/backends/webdavBackend', 2);
    useVariant('expo-network', 1);
    useVariant('expo-modules-core', 2);
    useVariant('expo-file-system', 0);
    useVariant('@/features/settings/lib/autobackup/backends/folderBackend', 1);
    useVariant('expo-secure-store', 1);
  });

  /**
   * Scenario: on Android the athlete signs in to Google from the backup screen, and automatic
   * backup copies the record zip into Veloq's own hidden app data folder in their Google Drive.
   *
   * Expected behaviour: a run creates one file in that folder, reads it back and stamps the
   * destination. The restore lists find it. A sign-in that has lapsed is a failure the athlete is
   * shown, and the copy stays owed until they sign in again. Forgetting the carriers revokes the
   * grant and forgets the account, and never deletes a file. On iOS the carrier does not exist.
   */

  /** Every file on the device by uri, the record zip among them. */

  /**
   * A stub of Drive's REST surface for one account. Only a request carrying the token the native
   * side last handed out is let in, as Drive does once a token is revoked or has lapsed.
   */

  /** What the native module answers, by method. */

  /** A carrier the athlete has not set up, standing in for the other two. */

  /** Answer one request the way Drive would. */

  // This suite answers no native module but its own, and expo-crypto needs one at
  // import, so the copy a run fetches back is hashed here from the files above.

  /** Let work a call started without awaiting run to its end. */

  beforeEach(async () => {
    mockSettings.clear();
    mockSecure.clear();
    mockFiles.clear();
    mockDrive.files.clear();
    mockDrive.nextId = 1;
    mockDrive.token = 'token-1';
    mockDrive.refuseCreate = null;
    mockDrive.truncates = false;
    mockDrive.revoked = [];
    mockDrive.deletes = [];
    mockDrive.requests = [];
    mockNativeGoogleDriveBackupCarrier.consented = true;
    mockNativeGoogleDriveBackupCarrier.authorizeGoogleDrive.mockClear();
    mockNativeGoogleDriveBackupCarrier.clearGoogleDriveToken.mockClear();
    global.fetch = jest.fn(async (url: string, init: RequestInit = {}) => {
      const answer = mockDriveAnswer(
        (init.method ?? 'GET').toUpperCase(),
        url,
        (init.headers ?? {}) as Record<string, string>,
        init.body as string | undefined
      );
      const text = typeof answer.body === 'string' ? answer.body : '';
      return {
        ok: answer.status >= 200 && answer.status < 300,
        status: answer.status,
        text: async () => text,
        json: async () => JSON.parse(text),
      } as unknown as Response;
    }) as unknown as typeof fetch;
  });

  afterEach(async () => {
    global.fetch = realFetch;
    Object.defineProperty(Platform, 'OS', { value: os, configurable: true });
    // Leave no account cached for the next case.
    forgetBackupCarrier();
    await settle();
  });

  describe('on Android, signed in to Google Drive', () => {
    beforeEach(async () => {
      onPlatform('android');
      await expect(signInToGoogleDrive()).resolves.toBe(ACCOUNT);
    });

    it('lists the device that wrote each backup, so two phones on one account read apart', async () => {
      const Constants = jest.requireActual('expo-constants').default;
      Object.defineProperty(Constants, 'deviceName', { value: 'Pixel 8', configurable: true });
      await performBackup(true);
      mockDrive.files.set('tablet', {
        name: 'veloq-backup-2020-01-02-030405.sealed',
        parents: ['appDataFolder'],
        createdTime: new Date(2020, 0, 2).toISOString(),
        bytes: MOCK_ZIP_BYTESGoogleDriveBackupCarrier,
        appProperties: { deviceName: 'Pixel Tablet', installId: 'b2c3d4e5f6a7' },
      });
      mockDrive.files.set('bare', {
        name: 'veloq-backup-2020-01-01-030405.sealed',
        parents: ['appDataFolder'],
        createdTime: new Date(2020, 0, 1).toISOString(),
        bytes: MOCK_ZIP_BYTESGoogleDriveBackupCarrier,
      });

      const entries = await googleDriveBackend.listBackups();
      const byId = new Map(entries.map((e) => [e.id, e.deviceName]));
      expect(byId.get('veloq-backup-2020-01-02-030405.sealed')).toBe('Pixel Tablet');
      expect(byId.get('veloq-backup-2020-01-01-030405.sealed')).toBeUndefined();
      expect([...byId.values()]).toContain('Pixel 8');
      const ids = new Map(entries.map((e) => [e.id, e.installId]));
      expect(ids.get('veloq-backup-2020-01-02-030405.sealed')).toBe('b2c3d4e5f6a7');
      expect(ids.get('veloq-backup-2020-01-01-030405.sealed')).toBeUndefined();
      expect(entries.find((e) => e.deviceName === 'Pixel 8')?.installId).toBe(thisInstallId());
    });

    it('holds the account the sign-in chose, for the row label', () => {
      expect(getGoogleDriveAccount()).toBe(ACCOUNT);
      expect(mockNativeGoogleDriveBackupCarrier.authorizeGoogleDrive).toHaveBeenCalledWith(
        true,
        null
      );
    });

    it('creates one zip in the app data folder from a run, reads it back and stamps it', async () => {
      const result = await performBackup(true);

      expect(result.carriers.googleDrive).toEqual({ status: 'written' });
      const files = driveFiles();
      expect(files).toHaveLength(1);
      expect(files[0].parents).toEqual(['appDataFolder']);
      expect(files[0].name).toMatch(/^veloq-backup-\d{4}-\d{2}-\d{2}-\d{6}\.sealed$/);
      expect(files[0].bytes).toEqual(MOCK_ZIP_BYTESGoogleDriveBackupCarrier);
      expect(mockDrive.requests).toContain(`GET /drive/v3/files/${[...mockDrive.files.keys()][0]}`);
      expect(getDestinationLastBackup('googleDrive')).not.toBeNull();
      expect(getBackupFailures()).toEqual({});
    });

    /**
     * Scenario: a Drive listing answers its headers and then the body stops, on a train with
     * the link gone. The backup run reads that listing after it uploads, in the retention step.
     *
     * Expected behaviour: the run settles inside the transfer ceiling, the listing is reported
     * as a transport failure rather than left pending, and the next forced backup starts a run of
     * its own rather than joining the stalled one.
     */
    it('settles a run whose listing stalls after its headers, and lets the next forced backup run', async () => {
      const answer = global.fetch;
      let stalled = true;
      global.fetch = jest.fn(async (url: string, init: RequestInit = {}) => {
        const at = new URL(url);
        if (stalled && (init.method ?? 'GET') === 'GET' && at.pathname === '/drive/v3/files') {
          return {
            ok: true,
            status: 200,
            text: () => new Promise<string>(() => {}),
            json: () => new Promise<unknown>(() => {}),
          } as unknown as Response;
        }
        return answer(url, init);
      }) as unknown as typeof fetch;
      jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
      try {
        const first = performBackup(true);
        let settled = false;
        void first.finally(() => {
          settled = true;
        });
        // Each listing the run makes stalls, and each ends at its own deadline.
        for (let deadline = 0; deadline < 4 && !settled; deadline += 1) {
          await jest.advanceTimersByTimeAsync(NET_DEADLINE_MS.transfer);
        }
        await first;

        stalled = false;
        const second = performBackup(true);
        await jest.advanceTimersByTimeAsync(0);
        await second;

        expect(mockDrive.requests.filter((r) => r === 'POST /drive/v3/files')).toHaveLength(2);
      } finally {
        jest.useRealTimers();
        global.fetch = answer;
      }
    });

    describe('sealed pack objects beside the record', () => {
      const PACK_BYTES = new Uint8Array([9, 8, 7, 6, 5]);
      const PACK = 'veloq-pack-abcd-2024-05.sealed';

      beforeEach(() => {
        mockFiles.set('file:///cache/pack', PACK_BYTES);
      });

      it('puts an object by name, lists it by prefix with its size and fetches the same bytes', async () => {
        await googleDriveBackend.putObject(PACK, 'file:///cache/pack');

        expect(driveFiles()).toHaveLength(1);
        expect(driveFiles()[0].name).toBe(PACK);
        expect(driveFiles()[0].parents).toEqual(['appDataFolder']);
        await expect(googleDriveBackend.listObjects('veloq-pack-abcd-')).resolves.toEqual([
          { name: PACK, sizeBytes: PACK_BYTES.length },
        ]);
        await expect(googleDriveBackend.listObjects('veloq-pack-zzzz-')).resolves.toEqual([]);
        await googleDriveBackend.fetchObject(PACK, 'file:///cache/out');
        expect(mockFiles.get('file:///cache/out')).toEqual(PACK_BYTES);
      });

      it('fetches an object to a plain destination path as the file that path names', async () => {
        await googleDriveBackend.putObject(PACK, 'file:///cache/pack');
        await googleDriveBackend.fetchObject(PACK, '/cache/plain-out');
        expect(mockFiles.get('file:///cache/plain-out')).toEqual(PACK_BYTES);
        expect(mockFiles.has('/cache/plain-out')).toBe(false);
      });

      it('keeps the object out of the record listing and the record out of the object listing', async () => {
        await performBackup(true);
        await googleDriveBackend.putObject(PACK, 'file:///cache/pack');

        const listed = await googleDriveBackend.listBackups();
        expect(listed).toHaveLength(1);
        expect(listed[0].id).toMatch(/^veloq-backup-/);
        await expect(googleDriveBackend.listObjects('veloq-pack-')).resolves.toHaveLength(1);
      });

      it('replaces an object of the same name in place rather than duplicating it', async () => {
        await googleDriveBackend.putObject(PACK, 'file:///cache/pack');
        mockFiles.set('file:///cache/pack', new Uint8Array([1, 2]));
        await googleDriveBackend.putObject(PACK, 'file:///cache/pack');

        expect(driveFiles()).toHaveLength(1);
        expect(driveFiles()[0].bytes).toEqual(new Uint8Array([1, 2]));
      });

      it('replaces an object another process wrote, found by name rather than by memory', async () => {
        await googleDriveBackend.putObject(PACK, 'file:///cache/pack');
        forgetBackupCarrier();
        await settle();
        await signInToGoogleDrive();
        mockFiles.set('file:///cache/pack', new Uint8Array([3]));
        await googleDriveBackend.putObject(PACK, 'file:///cache/pack');

        expect(driveFiles()).toHaveLength(1);
        expect(driveFiles()[0].bytes).toEqual(new Uint8Array([3]));
      });

      it('fails a fetch of an object that is not there as a path failure', async () => {
        await expect(
          googleDriveBackend.fetchObject(PACK, 'file:///cache/out')
        ).rejects.toMatchObject({ kind: 'path' });
      });
    });

    it('reports a copy that did not read back the same as unverified and owes it', async () => {
      mockDrive.truncates = true;

      const result = await performBackup(true);

      expect(result.carriers.googleDrive).toEqual({ status: 'failed', kind: 'unverified' });
      expect(getDestinationLastBackup('googleDrive')).toBeNull();
      expect(JSON.parse(mockSettings.get('__backup_owed_carriers') ?? '[]')).toEqual([
        'googleDrive',
      ]);
    });

    it('lists the zips runs wrote, newest first, and restores one by its listed id', async () => {
      await performBackup(true);
      jest.setSystemTime(Date.now() + 1000);
      await performBackup(true);

      const entries = await googleDriveBackend.listBackups();

      expect(entries).toHaveLength(2);
      expect(new Date(entries[0].timestamp).getTime()).toBeGreaterThanOrEqual(
        new Date(entries[1].timestamp).getTime()
      );
      expect(entries[0].id).toMatch(/\.sealed$/);
      expect(entries[0].sizeBytes).toBe(MOCK_ZIP_BYTESGoogleDriveBackupCarrier.length);

      await googleDriveBackend.download(entries[1].id, 'file:///cache/restore.zip');
      expect(mockFiles.get('file:///cache/restore.zip')).toEqual(
        MOCK_ZIP_BYTESGoogleDriveBackupCarrier
      );
    });

    it('records a lapsed sign-in as the sign-in kind and keeps the copy owed', async () => {
      mockDrive.token = 'token-2';
      mockNativeGoogleDriveBackupCarrier.authorizeGoogleDrive.mockImplementationOnce(
        async () => 'token-1'
      );

      const result = await performBackup(true);

      expect(result.carriers.googleDrive).toEqual({ status: 'failed', kind: 'signin' });
      expect(getBackupFailures().googleDrive?.kind).toBe('signin');
      expect(failureMessageKey('signin')).toBe('backup.backupFailedSignIn');
      expect(JSON.parse(mockSettings.get('__backup_owed_carriers') ?? '[]')).toEqual([
        'googleDrive',
      ]);
      expect(driveFiles()).toHaveLength(0);
    });

    it('asks for no consent screen during a run, and fails it for a sign-in instead', async () => {
      mockNativeGoogleDriveBackupCarrier.consented = false;

      const result = await performBackup(true);

      expect(result.carriers.googleDrive).toEqual({ status: 'failed', kind: 'signin' });
      expect(mockNativeGoogleDriveBackupCarrier.authorizeGoogleDrive).toHaveBeenLastCalledWith(
        false,
        ACCOUNT
      );
    });

    it('still sends a copy owed for a passing reason when an older failure of another kind stands', async () => {
      mockSettings.set(
        '__last_backup_failure',
        JSON.stringify({ googleDrive: { kind: 'quota', status: 403, at: 1 } })
      );
      mockSettings.set('__backup_owed_carriers', JSON.stringify(['googleDrive']));

      onBackupReconnect();
      await settle();

      expect(driveFiles()).toHaveLength(1);
      expect(getBackupFailures().googleDrive).toBeUndefined();
    });

    it('waits for the athlete rather than retrying a lapsed sign-in on reconnect', async () => {
      mockNativeGoogleDriveBackupCarrier.consented = false;
      await performBackup(true);
      mockNativeGoogleDriveBackupCarrier.authorizeGoogleDrive.mockClear();

      onBackupReconnect();
      await settle();

      expect(mockNativeGoogleDriveBackupCarrier.authorizeGoogleDrive).not.toHaveBeenCalled();
      expect(driveFiles()).toHaveLength(0);
    });

    it('sends the owed copy once the athlete signs in again, and clears the failure', async () => {
      mockNativeGoogleDriveBackupCarrier.consented = false;
      await performBackup(true);

      await signInToGoogleDrive();
      await onBackupCarrierSignedIn('googleDrive');

      expect(driveFiles()).toHaveLength(1);
      expect(getBackupFailures().googleDrive).toBeUndefined();
      expect(mockSettings.get('__backup_owed_carriers') ?? '').toBe('');
    });

    it('maps a full Drive to the quota kind', async () => {
      mockDrive.refuseCreate = {
        status: 403,
        body: JSON.stringify({
          error: { code: 403, errors: [{ reason: 'storageQuotaExceeded' }] },
        }),
      };

      const result = await performBackup(true);

      expect(result.carriers.googleDrive).toEqual({ status: 'failed', kind: 'quota' });
      expect(getBackupFailures().googleDrive?.kind).toBe('quota');
    });

    it('forgets the account with the carriers and leaves the grant and every backup', async () => {
      await performBackup(true);

      forgetBackupCarrier();
      await settle();

      expect(getGoogleDriveAccount()).toBeNull();
      expect(await googleDriveBackend.isAvailable()).toBe(false);
      expect(mockDrive.revoked).toEqual([]);
      expect(mockNativeGoogleDriveBackupCarrier.clearGoogleDriveToken).toHaveBeenCalledWith(
        'token-1'
      );
      expect(mockDrive.deletes).toEqual([]);
      expect(driveFiles()).toHaveLength(1);

      await signInToGoogleDrive();
      expect(await googleDriveBackend.listBackups()).toHaveLength(1);
    });

    it('signing out alone leaves the grant and the backups, and a later sign-in lists them', async () => {
      await performBackup(true);

      await forgetGoogleDrive();

      expect(getGoogleDriveAccount()).toBeNull();
      expect(mockDrive.revoked).toEqual([]);
      await signInToGoogleDrive();
      expect(await googleDriveBackend.listBackups()).toHaveLength(1);
    });

    it('a sign-out that cannot reach Play services still forgets the account and never throws', async () => {
      await performBackup(true);
      mockNativeGoogleDriveBackupCarrier.authorizeGoogleDrive.mockRejectedValueOnce(
        new Error('offline')
      );

      await expect(forgetGoogleDrive()).resolves.toBeUndefined();

      expect(getGoogleDriveAccount()).toBeNull();
      expect(mockDrive.revoked).toEqual([]);
    });

    it('asks Play services for the held account on a silent request, and for none on a sign-in', async () => {
      await signInToGoogleDrive();
      expect(mockNativeGoogleDriveBackupCarrier.authorizeGoogleDrive).toHaveBeenLastCalledWith(
        true,
        null
      );

      await performBackup(true);

      expect(mockNativeGoogleDriveBackupCarrier.authorizeGoogleDrive).toHaveBeenLastCalledWith(
        false,
        ACCOUNT
      );
    });

    it('deletes the zips outside the retention rule after a confirmed write, and no pack', async () => {
      const day = 24 * 60 * 60 * 1000;
      for (let i = 0; i < 60; i++) {
        const at = new Date(Date.now() - (i + 1) * day);
        const pad = (n: number) => String(n).padStart(2, '0');
        mockDrive.files.set(`old-${i}`, {
          name: `veloq-backup-${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}-073000.sealed`,
          parents: ['appDataFolder'],
          createdTime: at.toISOString(),
          bytes: MOCK_ZIP_BYTESGoogleDriveBackupCarrier,
        });
      }
      mockDrive.files.set('pack', {
        name: 'veloq-pack-abcd-2020-01.sealed',
        parents: ['appDataFolder'],
        createdTime: new Date(Date.now() - 900 * day).toISOString(),
        bytes: MOCK_ZIP_BYTESGoogleDriveBackupCarrier,
      });

      const result = await performBackup(true);

      expect(result.carriers.googleDrive).toEqual({ status: 'written' });
      expect(mockDrive.deletes.length).toBeGreaterThan(20);
      expect(mockDrive.deletes).not.toContain('pack');
      expect(mockDrive.deletes).not.toContain('old-0');
      expect(driveFiles().some((f) => f.name.startsWith('veloq-backup-'))).toBe(true);
      expect(mockDrive.files.has('pack')).toBe(true);
    });

    it("deletes nothing when the run's write was refused", async () => {
      for (let i = 0; i < 20; i++) {
        mockDrive.files.set(`old-${i}`, {
          name: `veloq-backup-2025-01-${String(i + 1).padStart(2, '0')}-073000.zip`,
          parents: ['appDataFolder'],
          createdTime: new Date(2025, 0, i + 1).toISOString(),
          bytes: MOCK_ZIP_BYTESGoogleDriveBackupCarrier,
        });
      }
      mockDrive.refuseCreate = { status: 500, body: '' };

      await performBackup(true);

      expect(mockDrive.deletes).toEqual([]);
      expect(mockDrive.files.size).toBe(20);
    });

    it('keeps the account held when the picker is dismissed', async () => {
      mockNativeGoogleDriveBackupCarrier.authorizeGoogleDrive.mockImplementationOnce(async () => {
        throw Object.assign(new Error('cancelled'), { code: 'ERR_GOOGLE_SIGN_IN_CANCELLED' });
      });

      await expect(signInToGoogleDrive()).resolves.toBeNull();
      expect(getGoogleDriveAccount()).toBe(ACCOUNT);
    });
  });

  describe('on Android, never signed in', () => {
    beforeEach(() => onPlatform('android'));

    it('is off by default, and a run skips it', async () => {
      expect(await googleDriveBackend.isAvailable()).toBe(false);
      const result = await performBackup(true);
      expect(result.carriers.googleDrive).toEqual({ status: 'skipped', reason: 'unavailable' });
      expect(mockNativeGoogleDriveBackupCarrier.authorizeGoogleDrive).not.toHaveBeenCalled();
    });
  });

  describe('on iOS', () => {
    beforeEach(() => onPlatform('ios'));

    it('has no Google Drive carrier, even with an account held from elsewhere', async () => {
      mockSecure.set('veloq-google-drive-account', ACCOUNT);
      expect(await googleDriveBackend.isAvailable()).toBe(false);
      await expect(signInToGoogleDrive()).rejects.toThrow();
      expect(mockNativeGoogleDriveBackupCarrier.authorizeGoogleDrive).not.toHaveBeenCalled();
    });
  });
});
