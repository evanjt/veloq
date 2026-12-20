import {
  clearTerrainPreviews,
  deleteTerrainPreview,
  hasTerrainPreview,
  initTerrainPreviewCache,
  saveTerrainPreview,
  getTerrainPreviewUri,
  isTerrainPreviewDowngraded,
  TERRAIN_CACHE_VERSION,
  TERRAIN_PREVIEW_VERSION_KEY,
  deleteSupersededTerrainPreviews,
  reconcileTerrainOrder,
  deleteTerrainPreviewsForActivity,
  getTerrainPreviewPose,
} from '@/features/maps/lib/storage/terrainPreviewCache';
import { excludeFromBackup } from '@/shared/native/backupExclusion';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FileSystem from 'expo-file-system/legacy';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('@/shared/native/backupExclusion', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/backupExclusion', [
    () => ({
      excludeFromBackup: jest.fn(() => true),
    }),
    () => jest.requireActual('@/shared/native/backupExclusion'),
  ])
);

jest.mock('expo-file-system/legacy', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('expo-file-system/legacy', [
    () => ({
      ...jest.requireActual('expo-file-system/legacy'),
      documentDirectory: '/mock/docs/',
      cacheDirectory: '/mock/cache/',
      EncodingType: { Base64: 'base64' },
      getInfoAsync: jest.fn(async (path: string) => {
        const p = path.replace('file://', '');
        return {
          exists: mockDirStore.has(p) || mockFileStore.has(p),
          isDirectory: mockDirStore.has(p),
        };
      }),
      makeDirectoryAsync: jest.fn(async (path: string) => {
        mockDirStore.add(path.replace('file://', ''));
      }),
      writeAsStringAsync: jest.fn(async (path: string, data: string) => {
        const p = path.replace('file://', '');
        if (mockCutWriteShort) {
          mockFileStore.set(p, data.slice(0, 2));
          throw new Error('disk full');
        }
        mockFileStore.set(p, data);
        if (mockHoldWrite) await mockHoldWrite;
      }),
      moveAsync: jest.fn(async ({ from, to }: { from: string; to: string }) => {
        const f = from.replace('file://', '');
        const data = mockFileStore.get(f);
        if (data === undefined) throw new Error(`no file at ${from}`);
        mockFileStore.delete(f);
        mockFileStore.set(to.replace('file://', ''), data);
      }),
      deleteAsync: jest.fn(async (path: string) => {
        const p = path.replace('file://', '');
        mockFileStore.delete(p);
        mockDirStore.delete(p);
        for (const k of [...mockFileStore.keys()]) if (k.startsWith(p)) mockFileStore.delete(k);
      }),
      readDirectoryAsync: jest.fn(async (path: string) => {
        const p = path.replace('file://', '');
        return [...mockFileStore.keys()]
          .filter((k) => k.startsWith(p))
          .map((k) => k.slice(p.length));
      }),
    }),
    () => ({
      ...jest.requireActual('expo-file-system/legacy'),
      cacheDirectory: '/mock/cache/',
      documentDirectory: '/mock/docs/',
      EncodingType: { Base64: 'base64' },
      getInfoAsync: jest.fn(async (path: string) => ({
        exists:
          mockDirStoreTerrainPreviewCacheDeleteBeforeInit.has(path) || mockFileStore.has(path),
        isDirectory: mockDirStoreTerrainPreviewCacheDeleteBeforeInit.has(path),
        size: mockFileStore.get(path)?.length ?? 0,
      })),
      makeDirectoryAsync: jest.fn(async (path: string) => {
        mockDirStoreTerrainPreviewCacheDeleteBeforeInit.add(path);
      }),
      deleteAsync: jest.fn(async (path: string) => {
        mockFileStore.delete(path);
        mockDirStoreTerrainPreviewCacheDeleteBeforeInit.delete(path);
      }),
      readDirectoryAsync: jest.fn(async (path: string) =>
        [...mockFileStore.keys()].filter((k) => k.startsWith(path)).map((k) => k.slice(path.length))
      ),
    }),
    () => ({
      ...jest.requireActual('expo-file-system/legacy'),
      cacheDirectory: '/mock/cache/',
      EncodingType: { Base64: 'base64' },
      getInfoAsync: jest.fn(async (path: string) => ({
        exists: mockDirStoreTerrainPreviewCacheDowngrade.has(path) || mockFileStore.has(path),
        isDirectory: mockDirStoreTerrainPreviewCacheDowngrade.has(path),
        size: mockFileStore.get(path)?.length ?? 0,
      })),
      makeDirectoryAsync: jest.fn(async (path: string) => {
        mockDirStoreTerrainPreviewCacheDowngrade.add(path);
      }),
      writeAsStringAsync: jest.fn(async (path: string, data: string) => {
        mockFileStore.set(path, data);
      }),
      moveAsync: jest.fn(async ({ from, to }: { from: string; to: string }) => {
        const data = mockFileStore.get(from);
        if (data === undefined) throw new Error(`no file at ${from}`);
        mockFileStore.delete(from);
        mockFileStore.set(to, data);
      }),
      deleteAsync: jest.fn(async (path: string) => {
        mockFileStore.delete(path);
        mockDirStoreTerrainPreviewCacheDowngrade.delete(path);
      }),
      readDirectoryAsync: jest.fn(async (path: string) =>
        [...mockFileStore.keys()].filter((k) => k.startsWith(path)).map((k) => k.slice(path.length))
      ),
    }),
    () => ({
      ...jest.requireActual('expo-file-system/legacy'),
      cacheDirectory: '/mock/cache/',
      EncodingType: { Base64: 'base64' },
      getInfoAsync: jest.fn(async (path: string) => ({
        exists: mockDirStoreTerrainPreviewCacheFailedSave.has(path) || mockFileStore.has(path),
        isDirectory: mockDirStoreTerrainPreviewCacheFailedSave.has(path),
        size: mockFileStore.get(path)?.length ?? 0,
      })),
      makeDirectoryAsync: jest.fn(async (path: string) => {
        mockDirStoreTerrainPreviewCacheFailedSave.add(path);
      }),
      writeAsStringAsync: jest.fn(async (path: string, data: string) => {
        mockFileStore.set(path, data);
      }),
      moveAsync: jest.fn(async ({ from, to }: { from: string; to: string }) => {
        const data = mockFileStore.get(from);
        if (data === undefined) throw new Error(`no file at ${from}`);
        mockFileStore.delete(from);
        mockFileStore.set(to, data);
      }),
      deleteAsync: jest.fn(async (path: string) => {
        mockFileStore.delete(path);
        mockDirStoreTerrainPreviewCacheFailedSave.delete(path);
      }),
      readDirectoryAsync: jest.fn(async (path: string) =>
        [...mockFileStore.keys()].filter((k) => k.startsWith(path)).map((k) => k.slice(path.length))
      ),
    }),
    () => ({
      ...jest.requireActual('expo-file-system/legacy'),
      cacheDirectory: '/mock/cache/',
      EncodingType: { Base64: 'base64' },
      getInfoAsync: jest.fn(async (path: string) => ({
        exists: mockDirStoreTerrainPreviewCacheServedOrder.has(path) || mockFileStore.has(path),
        isDirectory: mockDirStoreTerrainPreviewCacheServedOrder.has(path),
        size: 0,
        modificationTime: 1,
      })),
      makeDirectoryAsync: jest.fn(async (path: string) => {
        mockDirStoreTerrainPreviewCacheServedOrder.add(path);
      }),
      writeAsStringAsync: jest.fn(async (path: string, data: string) => {
        mockFileStore.set(path, data);
      }),
      moveAsync: jest.fn(async ({ from, to }: { from: string; to: string }) => {
        const data = mockFileStore.get(from);
        if (data === undefined) throw new Error(`no file at ${from}`);
        mockFileStore.delete(from);
        mockFileStore.set(to, data);
      }),
      deleteAsync: jest.fn(async (path: string) => {
        mockFileStore.delete(path);
        mockDirStoreTerrainPreviewCacheServedOrder.delete(path);
      }),
      readDirectoryAsync: jest.fn(async (path: string) =>
        [...mockFileStore.keys()].filter((k) => k.startsWith(path)).map((k) => k.slice(path.length))
      ),
    }),
    () => ({
      ...jest.requireActual('expo-file-system/legacy'),
      cacheDirectory: '/mock/cache/',
      documentDirectory: '/mock/docs/',
      EncodingType: { Base64: 'base64' },
      getInfoAsync: jest.fn(async (path: string) => ({
        exists:
          mockDirStoreTerrainPreviewCacheShippedVersionRedraw.has(path) || mockFileStore.has(path),
        isDirectory: mockDirStoreTerrainPreviewCacheShippedVersionRedraw.has(path),
        size: mockFileStore.get(path)?.length ?? 0,
      })),
      makeDirectoryAsync: jest.fn(async (path: string) => {
        mockDirStoreTerrainPreviewCacheShippedVersionRedraw.add(path);
      }),
      deleteAsync: jest.fn(async (path: string) => {
        mockFileStore.delete(path);
        for (const key of [...mockFileStore.keys()]) {
          if (key.startsWith(path)) mockFileStore.delete(key);
        }
        mockDirStoreTerrainPreviewCacheShippedVersionRedraw.delete(path);
      }),
      readDirectoryAsync: jest.fn(async (path: string) =>
        [...mockFileStore.keys()].filter((k) => k.startsWith(path)).map((k) => k.slice(path.length))
      ),
    }),
    () => ({
      ...jest.requireActual('expo-file-system/legacy'),
      cacheDirectory: '/mock/cache/',
      EncodingType: { Base64: 'base64' },
      getInfoAsync: jest.fn(async (path: string) => ({
        exists: mockDirStoreTerrainPreviewCacheSuperseded.has(path) || mockFileStore.has(path),
        isDirectory: mockDirStoreTerrainPreviewCacheSuperseded.has(path),
        size: mockFileStore.get(path)?.length ?? 0,
      })),
      makeDirectoryAsync: jest.fn(async (path: string) => {
        mockDirStoreTerrainPreviewCacheSuperseded.add(path);
      }),
      writeAsStringAsync: jest.fn(async (path: string, data: string) => {
        mockFileStore.set(path, data);
      }),
      moveAsync: jest.fn(async ({ from, to }: { from: string; to: string }) => {
        const data = mockFileStore.get(from);
        if (data === undefined) throw new Error(`no file at ${from}`);
        mockFileStore.delete(from);
        mockFileStore.set(to, data);
      }),
      deleteAsync: jest.fn(async (path: string) => {
        mockFileStore.delete(path);
        mockDirStoreTerrainPreviewCacheSuperseded.delete(path);
      }),
      readDirectoryAsync: jest.fn(async (path: string) =>
        [...mockFileStore.keys()].filter((k) => k.startsWith(path)).map((k) => k.slice(path.length))
      ),
    }),
    () => ({
      ...jest.requireActual('expo-file-system/legacy'),
      cacheDirectory: '/mock/cache/',
      documentDirectory: '/mock/docs/',
      EncodingType: { Base64: 'base64' },
      getInfoAsync: jest.fn(async (path: string) => ({
        exists: mockDirStoreTerrainPreviewCacheCap.has(path) || mockFileStore.has(path),
        isDirectory: mockDirStoreTerrainPreviewCacheCap.has(path),
        size: mockFileStore.get(path)?.length ?? 0,
        modificationTime: mockMtimes.get(path),
      })),
      makeDirectoryAsync: jest.fn(async (path: string) => {
        mockDirStoreTerrainPreviewCacheCap.add(path);
      }),
      writeAsStringAsync: jest.fn(async (path: string, data: string) => {
        mockFileStore.set(path, data);
      }),
      moveAsync: jest.fn(async ({ from, to }: { from: string; to: string }) => {
        const data = mockFileStore.get(from);
        if (data === undefined) throw new Error(`no file at ${from}`);
        mockFileStore.delete(from);
        mockFileStore.set(to, data);
      }),
      deleteAsync: jest.fn(async (path: string) => {
        mockFileStore.delete(path);
        mockDirStoreTerrainPreviewCacheCap.delete(path);
      }),
      readDirectoryAsync: jest.fn(async (path: string) => {
        if (mockDirListing) return mockDirListing;
        return [...mockFileStore.keys()]
          .filter((k) => k.startsWith(path))
          .map((k) => k.slice(path.length));
      }),
    }),
    () => ({
      ...jest.requireActual('expo-file-system/legacy'),
      cacheDirectory: '/mock/cache/',
      documentDirectory: '/mock/docs/',
      EncodingType: { Base64: 'base64' },
      getInfoAsync: jest.fn(async (path: string) => ({
        exists: mockDirStoreTerrainPreviewCacheEvictionOrder.has(path) || mockFileStore.has(path),
        isDirectory: mockDirStoreTerrainPreviewCacheEvictionOrder.has(path),
        size: mockFileStore.get(path)?.length ?? 0,
        modificationTime: mockMtimes.get(path),
      })),
      makeDirectoryAsync: jest.fn(async (path: string) => {
        mockDirStoreTerrainPreviewCacheEvictionOrder.add(path);
      }),
      writeAsStringAsync: jest.fn(async (path: string, data: string) => {
        mockFileStore.set(path, data);
      }),
      moveAsync: jest.fn(async ({ from, to }: { from: string; to: string }) => {
        const data = mockFileStore.get(from);
        if (data === undefined) throw new Error(`no file at ${from}`);
        mockFileStore.delete(from);
        mockFileStore.set(to, data);
      }),
      deleteAsync: jest.fn(async (path: string) => {
        mockFileStore.delete(path);
        mockDirStoreTerrainPreviewCacheEvictionOrder.delete(path);
      }),
      readDirectoryAsync: jest.fn(async (path: string) => {
        if (mockDirListing) return mockDirListing;
        return [...mockFileStore.keys()]
          .filter((k) => k.startsWith(path))
          .map((k) => k.slice(path.length));
      }),
    }),
    () => ({
      ...jest.requireActual('expo-file-system/legacy'),
      cacheDirectory: '/mock/cache/',
      documentDirectory: '/mock/docs/',
      EncodingType: { Base64: 'base64' },
      getInfoAsync: jest.fn(async (path: string) => {
        mockStatted.push(path);
        return {
          exists:
            mockDirStoreTerrainPreviewCacheOrderPersisted.has(path) || mockFileStore.has(path),
          isDirectory: mockDirStoreTerrainPreviewCacheOrderPersisted.has(path),
          size: 0,
          modificationTime: 1,
        };
      }),
      makeDirectoryAsync: jest.fn(async (path: string) => {
        mockDirStoreTerrainPreviewCacheOrderPersisted.add(path);
      }),
      writeAsStringAsync: jest.fn(async (path: string, data: string) => {
        mockFileStore.set(path, data);
      }),
      moveAsync: jest.fn(async ({ from, to }: { from: string; to: string }) => {
        const data = mockFileStore.get(from);
        if (data === undefined) throw new Error(`no file at ${from}`);
        mockFileStore.delete(from);
        mockFileStore.set(to, data);
      }),
      deleteAsync: jest.fn(async (path: string) => {
        mockFileStore.delete(path);
        mockDirStoreTerrainPreviewCacheOrderPersisted.delete(path);
      }),
      readDirectoryAsync: jest.fn(async (path: string) =>
        [...mockFileStore.keys()].filter((k) => k.startsWith(path)).map((k) => k.slice(path.length))
      ),
    }),
    () => ({
      ...jest.requireActual('expo-file-system/legacy'),
      cacheDirectory: '/mock/cache/',
      documentDirectory: '/mock/docs/',
      EncodingType: { Base64: 'base64' },
      getInfoAsync: jest.fn(async (path: string) => ({
        exists: mockDirStoreTerrainPreviewCacheRenderKey.has(path) || mockFileStore.has(path),
        isDirectory: mockDirStoreTerrainPreviewCacheRenderKey.has(path),
        size: mockFileStore.get(path)?.length ?? 0,
      })),
      makeDirectoryAsync: jest.fn(async (path: string) => {
        mockDirStoreTerrainPreviewCacheRenderKey.add(path);
      }),
      writeAsStringAsync: jest.fn(async (path: string, data: string) => {
        mockFileStore.set(path, data);
      }),
      moveAsync: jest.fn(async ({ from, to }: { from: string; to: string }) => {
        const data = mockFileStore.get(from);
        if (data === undefined) throw new Error(`no file at ${from}`);
        mockFileStore.delete(from);
        mockFileStore.set(to, data);
      }),
      deleteAsync: jest.fn(async (path: string) => {
        if (mockDeleteGate) await mockDeleteGate();
        mockFileStore.delete(path);
        mockDirStoreTerrainPreviewCacheRenderKey.delete(path);
      }),
      readDirectoryAsync: jest.fn(async (path: string) =>
        [...mockFileStore.keys()].filter((k) => k.startsWith(path)).map((k) => k.slice(path.length))
      ),
    }),
  ])
);

const DIR = '/mock/docs/terrain_previews/';

const mockFileStore = new Map<string, string>();

const mockDirStore = new Set<string>([DIR]);

let mockCutWriteShort = false;

let mockHoldWrite: Promise<void> | null = null;

const FLAT = false;

const DRAPED = true;

const DIRTerrainPreviewCacheDeleteBeforeInit = '/mock/docs/terrain_previews/';

const mockDirStoreTerrainPreviewCacheDeleteBeforeInit = new Set<string>([
  DIRTerrainPreviewCacheDeleteBeforeInit,
]);

type Cache = typeof import('@/features/maps/lib/storage/terrainPreviewCache');

function freshCache(): Cache {
  let cache!: Cache;
  jest.isolateModules(() => {
    cache = require('@/features/maps/lib/storage/terrainPreviewCache');
  });
  return cache;
}

const mockDirStoreTerrainPreviewCacheDowngrade = new Set<string>(['/mock/cache/terrain_previews/']);

const TERRAIN_DIR = `${FileSystem.documentDirectory}terrain_previews/`;

const mockDirStoreTerrainPreviewCacheFailedSave = new Set<string>([TERRAIN_DIR]);

const STAND_IN_FILE = `${TERRAIN_DIR}a1_light_3d_flat.jpg`;

const DRAPE_FILE = `${TERRAIN_DIR}a1_light_3d.jpg`;

const MAX_CACHED_PREVIEWS = 150;

const DIRTerrainPreviewCacheServedOrder = '/mock/cache/terrain_previews/';

const ORDER_KEY = 'terrain-preview-order';

const mockDirStoreTerrainPreviewCacheServedOrder = new Set<string>([
  DIRTerrainPreviewCacheServedOrder,
]);

async function fill(count: number, prefix = 'a') {
  for (let i = 0; i < count; i++) {
    await saveTerrainPreview(`${prefix}${i}`, 'light', FLAT, 'bytes');
  }
}

async function storedOrder(): Promise<string[]> {
  jest.advanceTimersByTime(2000);
  await Promise.resolve();
  const raw = await AsyncStorage.getItem(ORDER_KEY);
  return raw ? (JSON.parse(raw) as string[]) : [];
}

const DIRTerrainPreviewCacheShippedVersionRedraw = '/mock/docs/terrain_previews/';

const mockDirStoreTerrainPreviewCacheShippedVersionRedraw = new Set<string>([
  DIRTerrainPreviewCacheShippedVersionRedraw,
]);

const SHIPPED_VERSION = 12;

const mockDirStoreTerrainPreviewCacheSuperseded = new Set<string>([
  '/mock/cache/terrain_previews/',
]);

const DIRTerrainPreviewCacheCap = '/mock/docs/terrain_previews/';

const mockDirStoreTerrainPreviewCacheCap = new Set<string>([DIRTerrainPreviewCacheCap]);

const mockMtimes = new Map<string, number>();

let mockDirListing: string[] | null = null;

function seed(activityId: string, writtenAt: number): string {
  const name = `${activityId}_light.jpg`;
  mockFileStore.set(`${DIRTerrainPreviewCacheCap}${name}`, 'bytes');
  mockMtimes.set(`${DIRTerrainPreviewCacheCap}${name}`, writtenAt);
  return name;
}

const jpgCount = () => [...mockFileStore.keys()].filter((k) => k.endsWith('.jpg')).length;

const DIRTerrainPreviewCacheEvictionOrder = '/mock/docs/terrain_previews/';

const mockDirStoreTerrainPreviewCacheEvictionOrder = new Set<string>([
  DIRTerrainPreviewCacheEvictionOrder,
]);

function seedTerrainPreviewCacheEvictionOrder(activityId: string, writtenAt: number): string {
  const name = `${activityId}_light.jpg`;
  mockFileStore.set(`${DIRTerrainPreviewCacheEvictionOrder}${name}`, 'bytes');
  mockMtimes.set(`${DIRTerrainPreviewCacheEvictionOrder}${name}`, writtenAt);
  return name;
}

const DIRTerrainPreviewCacheOrderPersisted = '/mock/docs/terrain_previews/';

const mockDirStoreTerrainPreviewCacheOrderPersisted = new Set<string>([
  DIRTerrainPreviewCacheOrderPersisted,
]);

let mockStatted: string[] = [];

const stattedFiles = () =>
  mockStatted.filter(
    (p) => p.startsWith(DIRTerrainPreviewCacheOrderPersisted) && p.endsWith('.jpg')
  );

const mockDirStoreTerrainPreviewCacheRenderKey = new Set<string>(['/mock/docs/terrain_previews/']);

let mockDeleteGate: (() => Promise<void>) | null = null;

afterAll(settleVariants);

describe('terrainPreviewCache', () => {
  beforeAll(() => {
    useVariant('@/shared/native/backupExclusion', 0);
    useVariant('expo-file-system/legacy', 0);
  });

  describe('terrainPreviewCache.brokenFile', () => {
    beforeAll(() => {
      useVariant('@/shared/native/backupExclusion', 0);
      useVariant('expo-file-system/legacy', 0);
    });

    /**
     * Scenario: a cached preview on disk that the card cannot show, because a save
     * was cut off part way or the file went bad after it landed, and a directory
     * the cache has to make again after clearing it.
     *
     * Expected behaviour: a save that did not finish leaves nothing the next launch
     * indexes, a single broken render can be dropped without taking the activity's
     * other renders with it, and every directory the cache makes is kept out of the
     * device backup.
     */

    beforeEach(async () => {
      mockCutWriteShort = false;
      mockHoldWrite = null;
      await clearTerrainPreviews();
      mockFileStore.clear();
      mockDirStore.clear();
      mockDirStore.add(DIR);
      await initTerrainPreviewCache();
      jest.mocked(excludeFromBackup).mockClear();
    });

    describe('a save cut off part way', () => {
      it('leaves nothing the next launch indexes', async () => {
        mockCutWriteShort = true;

        await expect(saveTerrainPreview('a1', 'light', FLAT, 'AAAAAAAA')).rejects.toThrow();
        await initTerrainPreviewCache();

        expect(hasTerrainPreview('a1', 'light', FLAT)).toBe(false);
        expect(mockFileStore.has(`${DIR}a1_light.jpg`)).toBe(false);
      });

      it('clears the half-written file on the next launch', async () => {
        mockCutWriteShort = true;
        await expect(saveTerrainPreview('a1', 'light', FLAT, 'AAAAAAAA')).rejects.toThrow();

        await initTerrainPreviewCache();

        expect([...mockFileStore.keys()].filter((k) => k.startsWith(DIR))).toEqual([]);
      });

      it('lands the whole file under its key when the write completes', async () => {
        await saveTerrainPreview('a1', 'light', FLAT, 'AAAAAAAA');

        expect(mockFileStore.get(`${DIR}a1_light.jpg`)).toBe('AAAAAAAA');
        expect([...mockFileStore.keys()]).toEqual([`${DIR}a1_light.jpg`]);
      });

      it('keeps the file of a save still being written when the feed reloads the index', async () => {
        let release = () => {};
        mockHoldWrite = new Promise((resolve) => {
          release = resolve;
        });
        const saving = saveTerrainPreview('a1', 'light', FLAT, 'AAAAAAAA');
        await Promise.resolve();

        await initTerrainPreviewCache();
        release();
        await saving;

        expect(mockFileStore.get(`${DIR}a1_light.jpg`)).toBe('AAAAAAAA');
        expect(hasTerrainPreview('a1', 'light', FLAT)).toBe(true);
      });
    });

    describe('dropping one broken render', () => {
      it('drops that render and keeps the activity’s others', async () => {
        await saveTerrainPreview('a1', 'light', FLAT, 'AAAA');
        await saveTerrainPreview('a1', 'light', DRAPED, 'BBBB');
        await saveTerrainPreview('a1', 'satellite', DRAPED, 'CCCC');
        await saveTerrainPreview('a2', 'light', DRAPED, 'DDDD');

        await deleteTerrainPreview('a1', 'light', DRAPED);

        expect(hasTerrainPreview('a1', 'light', DRAPED)).toBe(false);
        expect(mockFileStore.has(`${DIR}a1_light_3d.jpg`)).toBe(false);
        expect(hasTerrainPreview('a1', 'light', FLAT)).toBe(true);
        expect(hasTerrainPreview('a1', 'satellite', DRAPED)).toBe(true);
        expect(hasTerrainPreview('a2', 'light', DRAPED)).toBe(true);
      });

      it('drops a flat stand-in served for the drape, since that is what the card showed', async () => {
        await saveTerrainPreview('a1', 'light', DRAPED, 'AAAA', { downgradedTo: 'flat' });

        await deleteTerrainPreview('a1', 'light', DRAPED);

        expect(hasTerrainPreview('a1', 'light', DRAPED)).toBe(false);
        expect(mockFileStore.has(`${DIR}a1_light_3d_flat.jpg`)).toBe(false);
      });

      it('stays dropped after the index is rebuilt from the directory', async () => {
        await saveTerrainPreview('a1', 'light', FLAT, 'AAAA');

        await deleteTerrainPreview('a1', 'light', FLAT);
        await initTerrainPreviewCache();

        expect(hasTerrainPreview('a1', 'light', FLAT)).toBe(false);
      });

      vaultIt('is a no-op for a render that is not cached', async () => {
        await saveTerrainPreview('a1', 'light', FLAT, 'AAAA');

        await deleteTerrainPreview('a1', 'dark', FLAT);

        expect(hasTerrainPreview('a1', 'light', FLAT)).toBe(true);
      });
    });

    describe('a directory the cache makes again', () => {
      vaultIt('is kept out of the backup when a save remakes it after a clear', async () => {
        await clearTerrainPreviews();
        expect(mockDirStore.has(DIR)).toBe(false);

        await saveTerrainPreview('a1', 'light', FLAT, 'AAAA');

        expect(excludeFromBackup).toHaveBeenCalledWith(DIR);
      });

      vaultIt('is kept out of the backup when the first launch clears and remakes it', async () => {
        await clearTerrainPreviews();

        await initTerrainPreviewCache();

        expect(mockDirStore.has(DIR)).toBe(true);
        expect(excludeFromBackup).toHaveBeenCalledWith(DIR);
      });
    });
  });

  describe('terrainPreviewCache.deleteBeforeInit', () => {
    beforeAll(() => {
      useVariant('@/shared/native/backupExclusion', 1);
      useVariant('expo-file-system/legacy', 1);
    });

    /**
     * Scenario: the app cold-launches straight into an activity, so the preview
     * index is never built, and the athlete saves a new 3D camera there.
     *
     * Expected behaviour: the activity's old previews are still deleted, so its
     * card renders the new angle rather than serving the superseded file. Other
     * activities' previews stay.
     */

    beforeEach(async () => {
      mockFileStore.clear();
      mockDirStoreTerrainPreviewCacheDeleteBeforeInit.clear();
      mockDirStoreTerrainPreviewCacheDeleteBeforeInit.add(DIRTerrainPreviewCacheDeleteBeforeInit);
      await AsyncStorage.clear();
      const { TERRAIN_CACHE_VERSION, TERRAIN_PREVIEW_VERSION_KEY } = freshCache();
      await AsyncStorage.setItem(TERRAIN_PREVIEW_VERSION_KEY, String(TERRAIN_CACHE_VERSION));
      for (const name of ['a1_light.jpg', 'a1_light_3d.jpg', 'a2_light_3d.jpg']) {
        mockFileStore.set(`${DIRTerrainPreviewCacheDeleteBeforeInit}${name}`, 'bytes');
      }
    });

    describe('deleting an activity previews before the index was built', () => {
      it('removes that activity files and keeps the others', async () => {
        const cache = freshCache();

        await cache.deleteTerrainPreviewsForActivity('a1');

        expect([...mockFileStore.keys()]).toEqual([
          `${DIRTerrainPreviewCacheDeleteBeforeInit}a2_light_3d.jpg`,
        ]);
        expect(cache.hasTerrainPreview('a1', 'light', true)).toBe(false);
        expect(cache.hasTerrainPreview('a1', 'light', false)).toBe(false);
        expect(cache.hasTerrainPreview('a2', 'light', true)).toBe(true);
      });

      it('a delete racing the feed own load leaves one consistent index', async () => {
        const cache = freshCache();

        await Promise.all([
          cache.initTerrainPreviewCache(),
          cache.deleteTerrainPreviewsForActivity('a1'),
        ]);

        expect([...mockFileStore.keys()]).toEqual([
          `${DIRTerrainPreviewCacheDeleteBeforeInit}a2_light_3d.jpg`,
        ]);
        expect(cache.hasTerrainPreview('a1', 'light', true)).toBe(false);
        expect(cache.hasTerrainPreview('a2', 'light', true)).toBe(true);
      });
    });
  });

  describe('terrainPreviewCache.downgrade', () => {
    beforeAll(() => {
      useVariant('@/shared/native/backupExclusion', 1);
      useVariant('expo-file-system/legacy', 2);
    });

    /**
     * Scenario: the 3D drape could not be rendered, so the pool drew the flat
     * basemap instead and the card has an image rather than a spinner.
     *
     * Expected behaviour: that image satisfies the card, so nothing re-requests it
     * on every scroll, and it is still recorded as a downgrade so a later pass can
     * draw the drape the athlete actually asked for. The index is rebuilt on launch
     * by listing the directory, so the only place the fact can live is the
     * filename.
     */

    describe('a preview that fell back to flat records what it was asked for', () => {
      beforeEach(async () => {
        await clearTerrainPreviews();
        mockFileStore.clear();
        mockDirStoreTerrainPreviewCacheDowngrade.clear();
        mockDirStoreTerrainPreviewCacheDowngrade.add('/mock/cache/terrain_previews/');
        await initTerrainPreviewCache();
      });

      it('answers a card asking for the drape, so it is not re-requested forever', async () => {
        await saveTerrainPreview('a1', 'light', DRAPED, 'AAAA', { downgradedTo: 'flat' });

        expect(hasTerrainPreview('a1', 'light', DRAPED)).toBe(true);
      });

      it('is still a downgrade after the index is rebuilt from the directory alone', async () => {
        await saveTerrainPreview('a1', 'light', DRAPED, 'AAAA', { downgradedTo: 'flat' });

        await initTerrainPreviewCache();

        expect(isTerrainPreviewDowngraded('a1', 'light', DRAPED)).toBe(true);
      });

      it('does not call a render the athlete chose flat a downgrade', async () => {
        await saveTerrainPreview('a2', 'light', FLAT, 'AAAA');

        await initTerrainPreviewCache();

        expect(hasTerrainPreview('a2', 'light', FLAT)).toBe(true);
        expect(isTerrainPreviewDowngraded('a2', 'light', FLAT)).toBe(false);
      });

      it('does not call a drape that rendered a downgrade', async () => {
        await saveTerrainPreview('a3', 'light', DRAPED, 'AAAA');

        await initTerrainPreviewCache();

        expect(isTerrainPreviewDowngraded('a3', 'light', DRAPED)).toBe(false);
      });

      it('serves the downgraded file to the card that asked for the drape', async () => {
        await saveTerrainPreview('a4', 'light', DRAPED, 'AAAA', { downgradedTo: 'flat' });

        const uri = getTerrainPreviewUri('a4', 'light', DRAPED);

        expect(mockFileStore.has(uri.split('?')[0])).toBe(true);
      });

      it('prefers the real drape once it has been drawn', async () => {
        await saveTerrainPreview('a5', 'light', DRAPED, 'AAAA', { downgradedTo: 'flat' });
        await saveTerrainPreview('a5', 'light', DRAPED, 'BBBB');

        expect(isTerrainPreviewDowngraded('a5', 'light', DRAPED)).toBe(false);
        expect(mockFileStore.get(getTerrainPreviewUri('a5', 'light', DRAPED).split('?')[0])).toBe(
          'BBBB'
        );
      });

      it('keeps a downgrade for one style clear of another style', async () => {
        await saveTerrainPreview('a6', 'light', DRAPED, 'AAAA', { downgradedTo: 'flat' });

        expect(isTerrainPreviewDowngraded('a6', 'dark', DRAPED)).toBe(false);
        expect(hasTerrainPreview('a6', 'dark', DRAPED)).toBe(false);
      });
    });
  });

  describe('terrainPreviewCache.failedSave', () => {
    beforeAll(() => {
      useVariant('@/shared/native/backupExclusion', 1);
      useVariant('expo-file-system/legacy', 3);
    });

    /**
     * Scenario: a 3D drape is saved over the flat stand-in the card was already
     * served, and the drape's write fails partway, for example on a full disk.
     *
     * Expected behaviour: the stand-in is still the preview the card holds, on the
     * index and on disk, so the card keeps its image and the next pass still knows
     * the drape is owed. The stand-in is removed only once the drape has landed.
     */

    describe('a drape saved over its flat stand-in', () => {
      beforeEach(async () => {
        await clearTerrainPreviews();
        mockFileStore.clear();
        mockDirStoreTerrainPreviewCacheFailedSave.clear();
        mockDirStoreTerrainPreviewCacheFailedSave.add(TERRAIN_DIR);
        await initTerrainPreviewCache();
        await saveTerrainPreview('a1', 'light', DRAPED, 'STANDIN', { downgradedTo: 'flat' });
      });

      it('keeps the stand-in when the drape write fails', async () => {
        (FileSystem.writeAsStringAsync as jest.Mock).mockRejectedValueOnce(new Error('disk full'));

        await expect(saveTerrainPreview('a1', 'light', DRAPED, 'DRAPE')).rejects.toThrow(
          'disk full'
        );

        expect(hasTerrainPreview('a1', 'light', DRAPED)).toBe(true);
        expect(isTerrainPreviewDowngraded('a1', 'light', DRAPED)).toBe(true);
        expect(mockFileStore.get(STAND_IN_FILE)).toBe('STANDIN');
        expect(mockFileStore.has(DRAPE_FILE)).toBe(false);
      });

      it('keeps the stand-in indexed and served while the drape is still being written', async () => {
        let finishWrite: () => void = () => {};
        (FileSystem.writeAsStringAsync as jest.Mock).mockImplementationOnce(
          (path: string, data: string) =>
            new Promise<void>((resolve) => {
              finishWrite = () => {
                mockFileStore.set(path, data);
                resolve();
              };
            })
        );

        const save = saveTerrainPreview('a1', 'light', DRAPED, 'DRAPE');
        await new Promise((resolve) => setTimeout(resolve, 0));

        expect(hasTerrainPreview('a1', 'light', DRAPED)).toBe(true);
        expect(isTerrainPreviewDowngraded('a1', 'light', DRAPED)).toBe(true);
        expect(mockFileStore.get(getTerrainPreviewUri('a1', 'light', DRAPED).split('?')[0])).toBe(
          'STANDIN'
        );

        finishWrite();
        await save;

        expect(mockFileStore.has(STAND_IN_FILE)).toBe(false);
        expect(isTerrainPreviewDowngraded('a1', 'light', DRAPED)).toBe(false);
      });

      it('serves the stand-in afterwards, so the card is not left without an image', async () => {
        (FileSystem.writeAsStringAsync as jest.Mock).mockRejectedValueOnce(new Error('disk full'));
        await expect(saveTerrainPreview('a1', 'light', DRAPED, 'DRAPE')).rejects.toThrow();

        expect(mockFileStore.get(getTerrainPreviewUri('a1', 'light', DRAPED).split('?')[0])).toBe(
          'STANDIN'
        );
      });

      it('removes the stand-in file once the drape has landed', async () => {
        await saveTerrainPreview('a1', 'light', DRAPED, 'DRAPE');

        expect(mockFileStore.get(DRAPE_FILE)).toBe('DRAPE');
        expect(mockFileStore.has(STAND_IN_FILE)).toBe(false);
        expect(isTerrainPreviewDowngraded('a1', 'light', DRAPED)).toBe(false);
      });
    });
  });

  describe('terrainPreviewCache.servedOrder', () => {
    beforeAll(() => {
      useVariant('@/shared/native/backupExclusion', 1);
      useVariant('expo-file-system/legacy', 4);
    });

    /**
     * Scenario: the preview cache evicts from the front of an index ordered by
     * when each image was written. An athlete sees the same recent activities
     * every day, and those previews were rendered first, so a single scroll into
     * last year's rides pushes the ones on screen out. Each one back costs a full
     * 3D re-render.
     *
     * Expected behaviour: serving a preview is what keeps it, so eviction takes
     * the least recently served rather than the oldest written. A predicate that
     * only asks whether a preview exists moves nothing, or the queue scan that
     * calls it would reorder the whole cache.
     */

    /**
     * A serve's write is coalesced, so the assertions run the timer out first. The
     * real cost this avoids is one AsyncStorage write per card in a scroll.
     */

    beforeEach(async () => {
      jest.useFakeTimers();
      await clearTerrainPreviews();
      mockFileStore.clear();
      mockDirStoreTerrainPreviewCacheServedOrder.clear();
      mockDirStoreTerrainPreviewCacheServedOrder.add(DIRTerrainPreviewCacheServedOrder);
      await AsyncStorage.clear();
      await AsyncStorage.setItem(TERRAIN_PREVIEW_VERSION_KEY, String(TERRAIN_CACHE_VERSION));
      await initTerrainPreviewCache();
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    describe('eviction takes the least recently served preview', () => {
      vaultIt('holds a scroll of serves back to one write rather than one per card', async () => {
        await fill(4, 'z');
        const before = await storedOrder();

        getTerrainPreviewUri('z0', 'light', FLAT);
        getTerrainPreviewUri('z1', 'light', FLAT);
        getTerrainPreviewUri('z2', 'light', FLAT);

        // Nothing has been written yet: three serves are still one pending write.
        expect(JSON.parse((await AsyncStorage.getItem(ORDER_KEY)) ?? '[]')).toEqual(before);

        jest.advanceTimersByTime(2000);
        await Promise.resolve();

        expect(JSON.parse((await AsyncStorage.getItem(ORDER_KEY)) ?? '[]')).toEqual([
          'z3_light',
          'z0_light',
          'z1_light',
          'z2_light',
        ]);
      });

      it('keeps a preview that was served after it was written', async () => {
        await fill(MAX_CACHED_PREVIEWS);

        getTerrainPreviewUri('a0', 'light', FLAT);
        await saveTerrainPreview('newcomer', 'light', FLAT, 'bytes');

        expect(hasTerrainPreview('a0', 'light', FLAT)).toBe(true);
        expect(hasTerrainPreview('a1', 'light', FLAT)).toBe(false);
      });

      vaultIt('serving moves one entry to the back, not every entry it passed', async () => {
        await fill(3, 'b');

        getTerrainPreviewUri('b0', 'light', FLAT);

        expect(await storedOrder()).toEqual(['b1_light', 'b2_light', 'b0_light']);
      });

      it('leaves the order alone when only asked whether a preview exists', async () => {
        await fill(3, 'c');
        const before = await storedOrder();

        hasTerrainPreview('c0', 'light', FLAT);

        expect(await storedOrder()).toEqual(before);
      });

      vaultIt('moves nothing for a preview that is not cached', async () => {
        await fill(2, 'd');
        const before = await storedOrder();

        getTerrainPreviewUri('never-rendered', 'light', FLAT);

        expect(await storedOrder()).toEqual(before);
      });

      it('keeps the served order across a restart', async () => {
        await fill(3, 'e');
        getTerrainPreviewUri('e0', 'light', FLAT);
        // The serve's write is coalesced, so a restart inside the window would
        // lose the reorder. This one is after it landed.
        jest.advanceTimersByTime(2000);
        await Promise.resolve();

        await initTerrainPreviewCache();
        await saveTerrainPreview('newcomer', 'light', FLAT, 'bytes');
        await fill(MAX_CACHED_PREVIEWS - 3, 'f');

        expect(hasTerrainPreview('e1', 'light', FLAT)).toBe(false);
        expect(hasTerrainPreview('e0', 'light', FLAT)).toBe(true);
      });

      vaultIt('moves the stand-in it actually serves, not the key that was asked for', async () => {
        await fill(3, 'g');
        await saveTerrainPreview('h0', 'light', true, 'bytes', { downgradedTo: 'flat' });

        getTerrainPreviewUri('h0', 'light', true);

        expect((await storedOrder()).at(-1)).toBe('h0_light_3d_flat');
      });
    });
  });

  describe('terrainPreviewCache.shippedVersionRedraw', () => {
    beforeAll(() => {
      useVariant('@/shared/native/backupExclusion', 1);
      useVariant('expo-file-system/legacy', 5);
    });

    /**
     * Scenario: a device holds previews stamped with version 12, the version a
     * released build drew them at, and the camera and imagery the previews are
     * drawn from have changed since.
     *
     * Expected behaviour: the first load clears those previews and stamps the
     * current version, so every card is redrawn rather than served the old image.
     */

    beforeEach(async () => {
      mockFileStore.clear();
      mockDirStoreTerrainPreviewCacheShippedVersionRedraw.clear();
      mockDirStoreTerrainPreviewCacheShippedVersionRedraw.add(
        DIRTerrainPreviewCacheShippedVersionRedraw
      );
      await AsyncStorage.clear();
    });

    describe('previews drawn at the last shipped cache version', () => {
      it('are cleared and restamped on first load', async () => {
        const cache = freshCache();
        await AsyncStorage.setItem(cache.TERRAIN_PREVIEW_VERSION_KEY, String(SHIPPED_VERSION));
        mockFileStore.set(`${DIRTerrainPreviewCacheShippedVersionRedraw}a1_light_3d.jpg`, 'bytes');

        await cache.initTerrainPreviewCache();

        expect(cache.TERRAIN_CACHE_VERSION).toBeGreaterThan(SHIPPED_VERSION);
        expect(cache.hasTerrainPreview('a1', 'light', true)).toBe(false);
        expect([...mockFileStore.keys()]).toEqual([]);
        expect(await AsyncStorage.getItem(cache.TERRAIN_PREVIEW_VERSION_KEY)).toBe(
          String(cache.TERRAIN_CACHE_VERSION)
        );
      });

      it('are kept when the stamp already matches the current version', async () => {
        const cache = freshCache();
        await AsyncStorage.setItem(
          cache.TERRAIN_PREVIEW_VERSION_KEY,
          String(cache.TERRAIN_CACHE_VERSION)
        );
        mockFileStore.set(`${DIRTerrainPreviewCacheShippedVersionRedraw}a1_light_3d.jpg`, 'bytes');

        await cache.initTerrainPreviewCache();

        expect(cache.hasTerrainPreview('a1', 'light', true)).toBe(true);
      });
    });
  });

  describe('terrainPreviewCache.superseded', () => {
    beforeAll(() => {
      useVariant('@/shared/native/backupExclusion', 1);
      useVariant('expo-file-system/legacy', 6);
    });

    /**
     * Scenario: an athlete who experiments with one card's map style and 3D mode.
     * Every render they have tried stays on disk under its own key.
     *
     * Expected behaviour: once the render they asked for has landed, the ones it
     * supersedes go. Landed first, deleted after, so a failed re-render never
     * leaves the card with nothing. Other activities are never touched.
     */

    describe('a superseded preview is deleted once its replacement has landed', () => {
      beforeEach(async () => {
        await clearTerrainPreviews();
        mockFileStore.clear();
        mockDirStoreTerrainPreviewCacheSuperseded.clear();
        mockDirStoreTerrainPreviewCacheSuperseded.add('/mock/cache/terrain_previews/');
        await initTerrainPreviewCache();
      });

      it('keeps the render that landed and drops the rest for that activity', async () => {
        await saveTerrainPreview('a1', 'light', FLAT, 'one');
        await saveTerrainPreview('a1', 'satellite', FLAT, 'two');
        await saveTerrainPreview('a1', 'satellite', DRAPED, 'three');

        await deleteSupersededTerrainPreviews('a1', 'satellite', DRAPED);

        expect(hasTerrainPreview('a1', 'satellite', DRAPED)).toBe(true);
        expect(hasTerrainPreview('a1', 'satellite', FLAT)).toBe(false);
        expect(hasTerrainPreview('a1', 'light', FLAT)).toBe(false);
      });

      it('never touches another activity', async () => {
        await saveTerrainPreview('a1', 'light', FLAT, 'one');
        await saveTerrainPreview('a2', 'light', FLAT, 'two');

        await deleteSupersededTerrainPreviews('a1', 'satellite', DRAPED);

        expect(hasTerrainPreview('a2', 'light', FLAT)).toBe(true);
      });

      vaultIt('does nothing when the activity has only the render that landed', async () => {
        await saveTerrainPreview('a1', 'light', FLAT, 'one');

        await deleteSupersededTerrainPreviews('a1', 'light', FLAT);

        expect(hasTerrainPreview('a1', 'light', FLAT)).toBe(true);
      });

      /**
       * A drape that cannot be rendered falls back to a flat stand-in saved under
       * the 3D key with a `flat` downgrade marker. The key the deletion keeps is
       * the undowngraded one, so the stand-in that had just landed was the file it
       * deleted, and the card was left holding a uri to nothing.
       */
      it('keeps a flat stand-in that landed under the 3D key', async () => {
        await saveTerrainPreview('a1', 'satellite', DRAPED, 'standin', { downgradedTo: 'flat' });

        await deleteSupersededTerrainPreviews('a1', 'satellite', DRAPED);

        expect(hasTerrainPreview('a1', 'satellite', DRAPED)).toBe(true);
        expect(isTerrainPreviewDowngraded('a1', 'satellite', DRAPED)).toBe(true);
      });

      /**
       * The stand-in is kept only while it is the render the card is showing. Once
       * the real drape lands the stand-in is not superseded, it is wrong: the save
       * drops it there and then, because leaving it indexed would report the
       * activity as downgraded forever and keep asking for an upgrade it already
       * has. Asserted here so the rule above is not read as the stronger one.
       */
      it('lets the real drape take the stand-in with it', async () => {
        await saveTerrainPreview('a1', 'satellite', DRAPED, 'standin', { downgradedTo: 'flat' });
        await saveTerrainPreview('a1', 'satellite', DRAPED, 'draped');

        await deleteSupersededTerrainPreviews('a1', 'satellite', DRAPED);

        expect(hasTerrainPreview('a1', 'satellite', DRAPED)).toBe(true);
        expect(isTerrainPreviewDowngraded('a1', 'satellite', DRAPED)).toBe(false);
      });

      /** Everything else for that activity still goes. */
      it('still drops the other styles while keeping both 3D keys', async () => {
        await saveTerrainPreview('a1', 'light', FLAT, 'one');
        await saveTerrainPreview('a1', 'satellite', FLAT, 'two');
        await saveTerrainPreview('a1', 'satellite', DRAPED, 'standin', { downgradedTo: 'flat' });
        await saveTerrainPreview('a1', 'satellite', DRAPED, 'draped');

        await deleteSupersededTerrainPreviews('a1', 'satellite', DRAPED);

        expect(hasTerrainPreview('a1', 'light', FLAT)).toBe(false);
        expect(hasTerrainPreview('a1', 'satellite', FLAT)).toBe(false);
        expect(hasTerrainPreview('a1', 'satellite', DRAPED)).toBe(true);
      });

      vaultIt('is safe when the render that landed is not cached at all', async () => {
        await saveTerrainPreview('a1', 'light', FLAT, 'one');

        await deleteSupersededTerrainPreviews('a1', 'satellite', DRAPED);

        expect(hasTerrainPreview('a1', 'light', FLAT)).toBe(false);
        expect(hasTerrainPreview('a1', 'satellite', DRAPED)).toBe(false);
      });
    });
  });
});

describe('terrainPreviewCache.cap', () => {
  beforeAll(() => {
    useVariant('@/shared/native/backupExclusion', 1);
    useVariant('expo-file-system/legacy', 7);
  });

  /**
   * Scenario: two saves finish close together while the cache holds its cap, or
   * a launch finds more files on disk than the cap.
   *
   * Expected behaviour: the index and the directory both settle at the cap.
   */

  /** What `readDirectoryAsync` hands back, filesystem order rather than write order. */

  describe('the preview cache never settles above its cap', () => {
    beforeEach(async () => {
      await clearTerrainPreviews();
      mockFileStore.clear();
      mockDirStoreTerrainPreviewCacheCap.clear();
      mockMtimes.clear();
      mockDirListing = null;
      mockDirStoreTerrainPreviewCacheCap.add(DIRTerrainPreviewCacheCap);
      await initTerrainPreviewCache();
    });

    it('keeps the cap when two saves start together at the cap', async () => {
      const names: string[] = [];
      for (let i = 0; i < MAX_CACHED_PREVIEWS; i++) names.push(seed(`a${i}`, 1000 + i));
      mockDirListing = names;
      await initTerrainPreviewCache();
      mockDirListing = null;

      await Promise.all([
        saveTerrainPreview('n1', 'light', FLAT, 'bytes'),
        saveTerrainPreview('n2', 'light', FLAT, 'bytes'),
      ]);

      expect(jpgCount()).toBe(MAX_CACHED_PREVIEWS);
      expect(hasTerrainPreview('a0', 'light', FLAT)).toBe(false);
      expect(hasTerrainPreview('a1', 'light', FLAT)).toBe(false);
      expect(hasTerrainPreview('n1', 'light', FLAT)).toBe(true);
      expect(hasTerrainPreview('n2', 'light', FLAT)).toBe(true);
    });

    it('trims an index found above the cap at launch, coldest first', async () => {
      const names: string[] = [];
      for (let i = 0; i < MAX_CACHED_PREVIEWS + 2; i++) names.push(seed(`b${i}`, 2000 + i));
      mockDirListing = names;
      await initTerrainPreviewCache();
      mockDirListing = null;

      expect(jpgCount()).toBe(MAX_CACHED_PREVIEWS);
      expect(hasTerrainPreview('b0', 'light', FLAT)).toBe(false);
      expect(hasTerrainPreview('b1', 'light', FLAT)).toBe(false);
      expect(hasTerrainPreview('b151', 'light', FLAT)).toBe(true);
    });
  });
});

describe('terrainPreviewCache.evictionOrder', () => {
  beforeAll(() => {
    useVariant('@/shared/native/backupExclusion', 1);
    useVariant('expo-file-system/legacy', 8);
  });

  beforeEach(async () => {
    await AsyncStorage.clear();
  });

  /**
   * Scenario: the app is restarted, and the preview cache rebuilds its index by
   * listing the directory. The filesystem returns those names in its own order,
   * which is not the order they were written in.
   *
   * Expected behaviour: eviction still takes the oldest preview. The index says
   * it is ordered by insertion and `saveTerrainPreview` evicts by shifting off
   * the front, so an index rebuilt in directory order evicts whatever the
   * filesystem happened to name first, which can be the card on screen.
   */

  /** What `readDirectoryAsync` hands back, filesystem order rather than write order. */

  /** One preview on disk, written at `writtenAt`, with no index entry for it. */

  describe('eviction takes the oldest preview even after the index is rebuilt from disk', () => {
    beforeEach(async () => {
      await clearTerrainPreviews();
      mockFileStore.clear();
      mockDirStoreTerrainPreviewCacheEvictionOrder.clear();
      mockMtimes.clear();
      mockDirListing = null;
      mockDirStoreTerrainPreviewCacheEvictionOrder.add(DIRTerrainPreviewCacheEvictionOrder);
      // Settles the stored render version. The first init of a suite finds none
      // and clears the directory, which would take the seeded files with it.
      await initTerrainPreviewCache();
    });

    it('evicts the oldest by write time, not whatever the directory listed first', async () => {
      const names: string[] = [];
      for (let i = 0; i < MAX_CACHED_PREVIEWS; i++) {
        names.push(seedTerrainPreviewCacheEvictionOrder(`a${i}`, 1000 + i));
      }
      // The oldest is a0 and the newest a149. A real directory read returns
      // neither order: this one returns the newest first.
      mockDirListing = [...names].reverse();
      await initTerrainPreviewCache();

      await saveTerrainPreview('newcomer', 'light', FLAT, 'bytes');

      expect(hasTerrainPreview('a0', 'light', FLAT)).toBe(false);
      expect(hasTerrainPreview('a149', 'light', FLAT)).toBe(true);
      expect(hasTerrainPreview('newcomer', 'light', FLAT)).toBe(true);
    });

    vaultIt('leaves the order alone when the listing is already oldest first', async () => {
      const names: string[] = [];
      for (let i = 0; i < MAX_CACHED_PREVIEWS; i++) {
        names.push(seedTerrainPreviewCacheEvictionOrder(`b${i}`, 2000 + i));
      }
      mockDirListing = names;
      await initTerrainPreviewCache();

      await saveTerrainPreview('newcomer', 'light', FLAT, 'bytes');

      expect(hasTerrainPreview('b0', 'light', FLAT)).toBe(false);
      expect(hasTerrainPreview('b149', 'light', FLAT)).toBe(true);
    });

    it('keeps every preview indexed when a file has no modification time', async () => {
      const names = [
        seedTerrainPreviewCacheEvictionOrder('c0', 3000),
        seedTerrainPreviewCacheEvictionOrder('c1', 3001),
        seedTerrainPreviewCacheEvictionOrder('c2', 3002),
      ];
      mockMtimes.delete(`${DIRTerrainPreviewCacheEvictionOrder}c1_light.jpg`);
      mockDirListing = names;
      await initTerrainPreviewCache();

      expect(hasTerrainPreview('c0', 'light', FLAT)).toBe(true);
      expect(hasTerrainPreview('c1', 'light', FLAT)).toBe(true);
      expect(hasTerrainPreview('c2', 'light', FLAT)).toBe(true);
    });
  });
});

describe('terrainPreviewCache.orderPersisted', () => {
  beforeAll(() => {
    useVariant('@/shared/native/backupExclusion', 1);
    useVariant('expo-file-system/legacy', 9);
  });

  /**
   * Scenario: the feed mounts and the preview cache rebuilds its index. Working
   * out the insertion order meant one `getInfoAsync` per cached file, up to 150 of
   * them, because a filename was the only thing the cache kept on disk.
   *
   * Expected behaviour: the order is recorded when the index changes and read
   * back on the next launch, so the stat pass runs only when that record is
   * missing. The files stay the truth about what exists.
   */

  /** Every path `getInfoAsync` was asked about, which is the cost being removed. */

  /** Paths under the preview directory, which is what the stat pass walks. */

  beforeEach(async () => {
    mockFileStore.clear();
    mockDirStoreTerrainPreviewCacheOrderPersisted.clear();
    mockDirStoreTerrainPreviewCacheOrderPersisted.add(DIRTerrainPreviewCacheOrderPersisted);
    mockStatted = [];
    await AsyncStorage.clear();
    await AsyncStorage.setItem(TERRAIN_PREVIEW_VERSION_KEY, String(TERRAIN_CACHE_VERSION));
  });

  describe('reconciling the stored order against the directory', () => {
    it('keeps the stored order for files that are still there', () => {
      expect(reconcileTerrainOrder(['a', 'b', 'c'], ['c', 'a', 'b'])).toEqual(['a', 'b', 'c']);
    });

    it('drops a key whose file has gone', () => {
      expect(reconcileTerrainOrder(['a', 'b', 'c'], ['a', 'c'])).toEqual(['a', 'c']);
    });

    it('puts a file of unknown age at the front, where eviction takes it first', () => {
      expect(reconcileTerrainOrder(['a', 'b'], ['a', 'b', 'stray'])).toEqual(['stray', 'a', 'b']);
    });

    it('is every file when there is no order to go on', () => {
      expect(reconcileTerrainOrder([], ['a', 'b'])).toEqual(['a', 'b']);
    });

    vaultIt('is nothing when the directory is empty, whatever the order said', () => {
      expect(reconcileTerrainOrder(['a', 'b'], [])).toEqual([]);
    });
  });

  describe('the cache index across a launch', () => {
    vaultIt('records the order when a preview is saved', async () => {
      await initTerrainPreviewCache();
      await saveTerrainPreview('a1', 'light', FLAT, 'one');
      await saveTerrainPreview('a2', 'light', FLAT, 'two');

      const stored = JSON.parse((await AsyncStorage.getItem(ORDER_KEY)) ?? 'null');
      expect(stored).toEqual(['a1_light', 'a2_light']);
    });

    it('reads the order back without statting a single file', async () => {
      await initTerrainPreviewCache();
      await saveTerrainPreview('a1', 'light', FLAT, 'one');
      await saveTerrainPreview('a2', 'light', FLAT, 'two');

      mockStatted = [];
      await initTerrainPreviewCache();

      expect(stattedFiles()).toEqual([]);
      expect(hasTerrainPreview('a1', 'light', FLAT)).toBe(true);
      expect(hasTerrainPreview('a2', 'light', FLAT)).toBe(true);
    });

    it('falls back to the write times when no order was recorded', async () => {
      await initTerrainPreviewCache();
      await saveTerrainPreview('a1', 'light', FLAT, 'one');
      await AsyncStorage.removeItem(ORDER_KEY);

      mockStatted = [];
      await initTerrainPreviewCache();

      expect(stattedFiles()).toEqual([`${DIRTerrainPreviewCacheOrderPersisted}a1_light.jpg`]);
      expect(hasTerrainPreview('a1', 'light', FLAT)).toBe(true);
    });

    vaultIt('forgets the order when the cache is cleared', async () => {
      await initTerrainPreviewCache();
      await saveTerrainPreview('a1', 'light', FLAT, 'one');

      await clearTerrainPreviews();
      await new Promise(process.nextTick);

      expect(await AsyncStorage.getItem(ORDER_KEY)).toBeNull();
    });

    it('ignores a stored order that is not a list of keys', async () => {
      await initTerrainPreviewCache();
      await saveTerrainPreview('a1', 'light', FLAT, 'one');
      await AsyncStorage.setItem(ORDER_KEY, '{"not":"a list"}');

      mockStatted = [];
      await initTerrainPreviewCache();

      // Back to the write times rather than trusting the shape.
      expect(stattedFiles()).toEqual([`${DIRTerrainPreviewCacheOrderPersisted}a1_light.jpg`]);
      expect(hasTerrainPreview('a1', 'light', FLAT)).toBe(true);
    });
  });
});

describe('terrainPreviewCache.renderKey', () => {
  beforeAll(() => {
    useVariant('@/shared/native/backupExclusion', 1);
    useVariant('expo-file-system/legacy', 10);
  });

  /**
   * Scenario: one activity rendered flat and rendered as a 3D terrain drape.
   * Expected behaviour: the two are two cache entries, so a toggle is a miss
   * under the new key rather than a flag that has to survive the process, and a
   * delete drops the index before it touches the disk, so a request racing it is
   * never dropped against an entry whose file is already gone.
   */

  describe('terrain preview cache keys the render, not just the style', () => {
    beforeEach(async () => {
      mockDeleteGate = null;
      await clearTerrainPreviews();
      mockFileStore.clear();
      mockDirStoreTerrainPreviewCacheRenderKey.clear();
      mockDirStoreTerrainPreviewCacheRenderKey.add('/mock/docs/terrain_previews/');
      await initTerrainPreviewCache();
    });

    it('does not serve a flat render to a card asking for the 3D drape', async () => {
      await saveTerrainPreview('a1', 'light', FLAT, 'flatbytes');

      expect(hasTerrainPreview('a1', 'light', FLAT)).toBe(true);
      expect(hasTerrainPreview('a1', 'light', DRAPED)).toBe(false);
    });

    vaultIt('holds the two renders of one activity as two files', async () => {
      await saveTerrainPreview('a1', 'light', FLAT, 'flatbytes');
      await saveTerrainPreview('a1', 'light', DRAPED, 'drapedbytes');

      expect(getTerrainPreviewUri('a1', 'light', FLAT)).not.toBe(
        getTerrainPreviewUri('a1', 'light', DRAPED)
      );
      expect(mockFileStore.get(getTerrainPreviewUri('a1', 'light', FLAT).split('?')[0])).toBe(
        'flatbytes'
      );
      expect(mockFileStore.get(getTerrainPreviewUri('a1', 'light', DRAPED).split('?')[0])).toBe(
        'drapedbytes'
      );
    });

    it('survives a restart: the toggle is a key, so nothing has to be remembered', async () => {
      await saveTerrainPreview('a1', 'light', FLAT, 'flatbytes');

      await initTerrainPreviewCache();

      expect(hasTerrainPreview('a1', 'light', FLAT)).toBe(true);
      expect(hasTerrainPreview('a1', 'light', DRAPED)).toBe(false);
    });

    it('keeps the angle a drape was drawn at across a re-init', async () => {
      await saveTerrainPreview('a1', 'light', DRAPED, 'drapedbytes', {
        pose: { bearing: 96, pitch: 35 },
      });

      await initTerrainPreviewCache();

      expect(getTerrainPreviewPose('a1', 'light', DRAPED)).toEqual({ bearing: 96, pitch: 35 });
    });

    it('has no angle for a render saved without one', async () => {
      await saveTerrainPreview('a1', 'light', DRAPED, 'drapedbytes');

      expect(getTerrainPreviewPose('a1', 'light', DRAPED)).toBeNull();
    });

    it('drops the angle with its key when the activity is cleared', async () => {
      await saveTerrainPreview('a1', 'light', DRAPED, 'drapedbytes', {
        pose: { bearing: 96, pitch: 35 },
      });
      await saveTerrainPreview('a2', 'light', DRAPED, 'other', {
        pose: { bearing: 10, pitch: 50 },
      });

      await deleteTerrainPreviewsForActivity('a1');
      await initTerrainPreviewCache();

      expect(getTerrainPreviewPose('a1', 'light', DRAPED)).toBeNull();
      expect(getTerrainPreviewPose('a2', 'light', DRAPED)).toEqual({ bearing: 10, pitch: 50 });
    });

    it('drops the angle with its key when the one render is deleted', async () => {
      await saveTerrainPreview('a1', 'light', DRAPED, 'drapedbytes', {
        pose: { bearing: 96, pitch: 35 },
      });

      await deleteTerrainPreview('a1', 'light', DRAPED);
      await saveTerrainPreview('a1', 'light', DRAPED, 'again');

      expect(getTerrainPreviewPose('a1', 'light', DRAPED)).toBeNull();
    });

    it('replaces the angle when the render is drawn again', async () => {
      await saveTerrainPreview('a1', 'light', DRAPED, 'one', { pose: { bearing: 96, pitch: 35 } });
      await saveTerrainPreview('a1', 'light', DRAPED, 'two', { pose: { bearing: 20, pitch: 60 } });

      expect(getTerrainPreviewPose('a1', 'light', DRAPED)).toEqual({ bearing: 20, pitch: 60 });
    });

    it('drops every angle with the cache', async () => {
      await saveTerrainPreview('a1', 'light', DRAPED, 'one', { pose: { bearing: 96, pitch: 35 } });

      await clearTerrainPreviews();
      await initTerrainPreviewCache();

      expect(getTerrainPreviewPose('a1', 'light', DRAPED)).toBeNull();
    });

    it('drops the index entry before it awaits the file removal', async () => {
      await saveTerrainPreview('a1', 'light', FLAT, 'flatbytes');

      let releaseDelete = () => {};
      mockDeleteGate = () => new Promise<void>((resolve) => (releaseDelete = () => resolve()));

      const pending = deleteTerrainPreviewsForActivity('a1');
      await Promise.resolve();

      expect(hasTerrainPreview('a1', 'light', FLAT)).toBe(false);

      releaseDelete();
      await pending;
      expect(mockFileStore.has(getTerrainPreviewUri('a1', 'light', FLAT).split('?')[0])).toBe(
        false
      );
    });

    it('clears every style and render of an activity and leaves its neighbours alone', async () => {
      await saveTerrainPreview('a1', 'light', FLAT, 'flatbytes');
      await saveTerrainPreview('a1', 'light', DRAPED, 'drapedbytes');
      await saveTerrainPreview('a1', 'satellite', FLAT, 'satelliteflat');
      await saveTerrainPreview('a1', 'satellite', DRAPED, 'satellitedraped');
      await saveTerrainPreview('a2', 'light', FLAT, 'other');

      await deleteTerrainPreviewsForActivity('a1');

      expect(hasTerrainPreview('a1', 'light', FLAT)).toBe(false);
      expect(hasTerrainPreview('a1', 'light', DRAPED)).toBe(false);
      expect(hasTerrainPreview('a1', 'satellite', FLAT)).toBe(false);
      expect(hasTerrainPreview('a1', 'satellite', DRAPED)).toBe(false);
      expect(hasTerrainPreview('a2', 'light', FLAT)).toBe(true);
    });

    it('keeps the file and the index in step when the same key is written twice', async () => {
      await saveTerrainPreview('a1', 'light', DRAPED, 'first');
      await saveTerrainPreview('a1', 'light', DRAPED, 'second');

      expect(mockFileStore.get(getTerrainPreviewUri('a1', 'light', DRAPED).split('?')[0])).toBe(
        'second'
      );
      expect(await FileSystem.readDirectoryAsync('/mock/docs/terrain_previews/')).toHaveLength(1);
    });
  });

  describe('a re-render of a key is a new uri', () => {
    beforeEach(async () => {
      await clearTerrainPreviews();
      mockFileStore.clear();
      mockDirStoreTerrainPreviewCacheRenderKey.clear();
      mockDirStoreTerrainPreviewCacheRenderKey.add('/mock/docs/terrain_previews/');
    });

    it('hands a mounted card a different uri after a delete and a second save', async () => {
      const first = await saveTerrainPreview('r1', 'light', DRAPED, 'old angle');
      await deleteTerrainPreviewsForActivity('r1');
      const second = await saveTerrainPreview('r1', 'light', DRAPED, 'new angle');

      expect(second).not.toBe(first);
      expect(getTerrainPreviewUri('r1', 'light', DRAPED)).toBe(second);
      expect(mockFileStore.get(second.split('?')[0])).toBe('new angle');
    });

    it('hands a different uri when the same key is saved twice with no delete', async () => {
      const first = await saveTerrainPreview('r2', 'light', FLAT, 'one');
      const second = await saveTerrainPreview('r2', 'light', FLAT, 'two');

      expect(second).not.toBe(first);
    });
  });
});
