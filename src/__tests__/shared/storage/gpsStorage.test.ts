import '@/composition/lifecycleRegistrations';
import { getAppStorageSize } from '@/shared/storage/librarySize';
import { clearBoundsCache } from '@/shared/storage/libraryWipe';
import { Platform } from 'react-native';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('expo-file-system/legacy', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('expo-file-system/legacy', [
    () => ({
      ...jest.requireActual('expo-file-system/legacy'),
      documentDirectory: '/mock/docs/',
      getInfoAsync: jest.fn(async (path: string) => {
        if (mockDirStore.has(path) || mockFileStore.has(path)) {
          const size = mockFileStore.has(path) ? mockFileStore.get(path)!.length : 0;
          return { exists: true, isDirectory: mockDirStore.has(path), size };
        }
        return { exists: false, isDirectory: false };
      }),
      makeDirectoryAsync: jest.fn(async (path: string) => {
        mockDirStore.add(path);
      }),
      writeAsStringAsync: jest.fn(async (path: string, data: string) => {
        mockFileStore.set(path, data);
      }),
      readAsStringAsync: jest.fn(async (path: string) => {
        if (mockFileStore.has(path)) return mockFileStore.get(path)!;
        throw new Error('File not found');
      }),
      deleteAsync: jest.fn(async (path: string) => {
        for (const key of [...mockFileStore.keys()]) {
          if (key === path || key.startsWith(path)) mockFileStore.delete(key);
        }
        mockDirStore.delete(path);
      }),
      readDirectoryAsync: jest.fn(async (path: string) => {
        const files: string[] = [];
        for (const key of mockFileStore.keys()) {
          if (key.startsWith(path) && key !== path) {
            const rel = key.slice(path.length);
            if (!rel.includes('/')) files.push(rel);
          }
        }
        return files;
      }),
    }),
    () => ({
      ...jest.requireActual('expo-file-system/legacy'),
      documentDirectory: '/mock/docs/',
      cacheDirectory: '/mock/cache/',
      getInfoAsync: (path: string) => mockGetInfo(path),
      readDirectoryAsync: (path: string) => mockReadDirectory(path),
      deleteAsync: jest.fn(async () => {}),
      makeDirectoryAsync: jest.fn(async () => {}),
    }),
  ])
);

jest.mock('@/shared/native/engine', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/engine', [
    () => ({
      isEngineReady: () => true,
      getEngine: jest.fn(() => null),
    }),
    () => ({
      isEngineReady: () => true,
      getEngine: jest.fn(() => null),
      getRouteDbPath: jest.fn(() => '/mock/docs/routes.db'),
    }),
  ])
);

jest.mock('@/shared/native/appStorageStats', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/native/appStorageStats',
    [
      () => jest.requireActual('@/shared/native/appStorageStats'),
      () => ({
        getPlatformAppStorageStats: () => mockPlatformStats(),
      }),
    ],
    1
  )
);

jest.mock('@/features/maps/lib/heatmapTiles', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/maps/lib/heatmapTiles',
    [
      () => jest.requireActual('@/features/maps/lib/heatmapTiles'),
      () => ({
        HEATMAP_TILES_DIR: '/mock/cache/heatmap-tiles/',
        readHeatmapTilesCacheSize: () => mockHeatmapSize(),
      }),
    ],
    1
  )
);

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'veloqrs',
    [
      () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
      () =>
        require('@/__tests__/__shared__/veloqrsStub').withOverrides({
          basemapStore: () => ({ getCacheSize: () => mockBasemapSize() }),
        }),
    ],
    1
  )
);

jest.mock('@/features/maps/lib/storage/terrainPreviewCache', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/maps/lib/storage/terrainPreviewCache',
    [
      () => jest.requireActual('@/features/maps/lib/storage/terrainPreviewCache'),
      () => ({
        clearTerrainPreviews: jest.fn(async () => {}),
        getTerrainPreviewCacheSize: () => mockTerrainSize(),
      }),
    ],
    1
  )
);

const mockFileStore = new Map<string, string>();

const mockDirStore = new Set<string>();

const mockPlatformStats = jest.fn(
  async (): Promise<{ dataBytes: number; cacheBytes: number } | null> => null
);

interface MockInfo {
  exists: boolean;
  isDirectory: boolean;
  size?: number;
}

const mockReadDirectory = jest.fn(async (_path: string): Promise<string[]> => []);

const mockGetInfo = jest.fn(async (_path: string): Promise<MockInfo> => ({
  exists: false,
  isDirectory: false,
}));

const mockHeatmapSize = jest.fn(async () => 0);

const mockBasemapSize = jest.fn(async (): Promise<number> => 0);

const mockTerrainSize = jest.fn(async () => 0);

afterAll(settleVariants);

describe('gpsStorage', () => {
  beforeAll(() => {
    useVariant('expo-file-system/legacy', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('@/shared/native/appStorageStats', 0);
    useVariant('@/features/maps/lib/heatmapTiles', 0);
    useVariant('veloqrs', 0);
    useVariant('@/features/maps/lib/storage/terrainPreviewCache', 0);
  });

  /**
   * Tests for the FileSystem cleanup helpers. GPS data itself lives in Rust SQLite.
   */

  // In-memory file system for testing - prefixed with "mock" for jest.mock scope rules

  beforeEach(() => {
    mockFileStore.clear();
    mockDirStore.clear();
  });

  describe('clearBoundsCache', () => {
    it('removes the bounds file', async () => {
      mockDirStore.add('/mock/docs/bounds_cache/');
      mockFileStore.set('/mock/docs/bounds_cache/bounds.json', '{}');
      await clearBoundsCache();
      expect(mockFileStore.has('/mock/docs/bounds_cache/bounds.json')).toBe(false);
    });
  });
});

describe('appStorageSize', () => {
  beforeAll(() => {
    useVariant('expo-file-system/legacy', 1);
    useVariant('@/shared/native/engine', 1);
    useVariant('@/shared/native/appStorageStats', 1);
    useVariant('@/features/maps/lib/heatmapTiles', 1);
    useVariant('veloqrs', 1);
    useVariant('@/features/maps/lib/storage/terrainPreviewCache', 1);
  });

  /**
   * Scenario: the settings hub shows one cache figure on mount.
   *
   * Expected behaviour: it comes from the four buckets that already know their
   * own size, three of them natively, not from a recursive walk of every file
   * under the document and cache directories.
   */

  beforeEach(() => {
    jest.clearAllMocks();
    mockReadDirectory.mockResolvedValue([]);
    mockGetInfo.mockResolvedValue({ exists: false, isDirectory: false });
    mockHeatmapSize.mockResolvedValue(0);
    mockBasemapSize.mockResolvedValue(0);
    mockTerrainSize.mockResolvedValue(0);
    mockPlatformStats.mockResolvedValue(null);
  });

  describe('getAppStorageSize', () => {
    it('counts the backups, recordings, set-aside copies and cache snapshots', async () => {
      const dirs: Record<string, string[]> = {
        '/mock/docs/': [
          'backups',
          'recordings',
          'routes.db',
          'routes.db.corrupt-17',
          'routes.db.corrupt-17-wal',
        ],
        '/mock/docs/backups/': ['a.zip', 'b.zip'],
        '/mock/docs/recordings/': ['r1.json'],
        '/mock/cache/': [
          'veloq-autobackup-1.db',
          'veloq-backup-2.zip',
          'unrelated.bin',
          'exports',
          'restores',
        ],
        '/mock/cache/exports/': ['x.gpx'],
        '/mock/cache/restores/': [],
      };
      const sizes: Record<string, number> = {
        '/mock/docs/backups/a.zip': 1000,
        '/mock/docs/backups/b.zip': 2000,
        '/mock/docs/recordings/r1.json': 4000,
        '/mock/docs/routes.db.corrupt-17': 8000,
        '/mock/docs/routes.db.corrupt-17-wal': 16000,
        '/mock/cache/veloq-autobackup-1.db': 32000,
        '/mock/cache/veloq-backup-2.zip': 64000,
        '/mock/cache/unrelated.bin': 99999,
        '/mock/cache/exports/x.gpx': 128000,
      };
      mockReadDirectory.mockImplementation(async (path: string) => {
        const key = path.replace(/^file:\/\//, '');
        return dirs[key.endsWith('/') ? key : `${key}/`] ?? [];
      });
      mockGetInfo.mockImplementation(async (path: string) => {
        const key = path.replace(/^file:\/\//, '');
        if (dirs[key.endsWith('/') ? key : `${key}/`]) return { exists: true, isDirectory: true };
        const size = sizes[key];
        return size === undefined
          ? { exists: false, isDirectory: false }
          : { exists: true, isDirectory: false, size };
      });

      expect(await getAppStorageSize()).toBe(
        1000 + 2000 + 4000 + 8000 + 16000 + 32000 + 64000 + 128000
      );
    });

    it('keeps the buckets that answered when one throws', async () => {
      mockHeatmapSize.mockImplementation(() => {
        throw new Error('engine not open');
      });
      mockBasemapSize.mockResolvedValue(200);

      expect(await getAppStorageSize()).toBe(200);
    });
  });

  describe('getAppStorageSize against the platform figure', () => {
    const originalOS = Platform.OS;
    afterEach(() => {
      Platform.OS = originalOS;
    });

    it('falls back to the bucket sum when the platform call throws', async () => {
      Platform.OS = 'android';
      mockHeatmapSize.mockResolvedValue(100);
      mockBasemapSize.mockResolvedValue(200);
      mockPlatformStats.mockRejectedValue(new Error('no stats'));

      expect(await getAppStorageSize()).toBe(300);
    });
  });
});
