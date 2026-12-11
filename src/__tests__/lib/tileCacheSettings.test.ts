import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  useTileCacheSettings,
  getTileCacheBudgetMb,
  initialiseTileCacheSettings,
} from '@/features/maps/lib/storage/tileCacheSettings';

jest.mock('veloqrs', () => require('../__shared__/veloqrsStub').withOverrides());

jest.mock('@/shared/debug/debug', () => ({
  debug: { create: () => ({ warn: noop, log: noop, error: noop }) },
}));

const TILE_CACHE_KEY = 'veloq-tile-cache';

const MB = 1_000_000;

function basemap() {
  return jest.requireMock('veloqrs').basemapStore();
}

const noop = () => {};

describe('basemapBudgetReachesEngine', () => {
  /**
   * Scenario: the athlete sets the map tile limit, and on both handsets every
   * kept tile lives in the Rust store. The setting reached only the page-side
   * buckets, which hold nothing there, so the store grew without bound whatever
   * the limit said.
   *
   * Expected behaviour: loading the setting and every change to it hand the
   * store the clamped ceiling in bytes.
   */

  beforeEach(async () => {
    await AsyncStorage.clear();
    jest.clearAllMocks();
  });

  describe('the tile limit reaches the Rust store', () => {
    it('hands over a changed limit, clamped onto the ladder, in bytes', async () => {
      await useTileCacheSettings.getState().setBudgetMb(120);

      expect(basemap().setBudget).toHaveBeenCalledTimes(1);
      expect(basemap().setBudget).toHaveBeenCalledWith(100 * MB);
    });

    it('hands over the stored limit when the setting loads', async () => {
      await AsyncStorage.setItem(TILE_CACHE_KEY, JSON.stringify({ budgetMb: 400 }));

      await useTileCacheSettings.getState().initialise();

      expect(basemap().setBudget).toHaveBeenLastCalledWith(400 * MB);
    });

    it('hands over the default when nothing is stored', async () => {
      await useTileCacheSettings.getState().initialise();

      expect(basemap().setBudget).toHaveBeenLastCalledWith(50 * MB);
    });

    it('keeps the setting when the store refuses it', async () => {
      basemap().setBudget.mockImplementationOnce(() => Promise.reject(new Error('store closed')));

      await expect(useTileCacheSettings.getState().setBudgetMb(200)).resolves.toBeUndefined();

      expect(useTileCacheSettings.getState().budgetMb).toBe(200);
      expect(JSON.parse((await AsyncStorage.getItem(TILE_CACHE_KEY))!).budgetMb).toBe(200);
    });
  });
});

describe('tileCacheSettings', () => {
  /**
   * Loading the tile cache key: the ceiling, and a one-off migration that
   * flattens an older proactive cache mode to ambient. Startup and a restore
   * both await it, so it must resolve on a corrupt value and on a storage that
   * throws.
   */

  beforeEach(async () => {
    await AsyncStorage.clear();
    jest.clearAllMocks();
  });

  describe('initialiseTileCacheSettings', () => {
    vaultIt('writes nothing when no value is stored', async () => {
      await initialiseTileCacheSettings();
      expect(await AsyncStorage.getItem(TILE_CACHE_KEY)).toBeNull();
    });

    it('flattens a proactive cache mode to ambient', async () => {
      await AsyncStorage.setItem(
        TILE_CACHE_KEY,
        JSON.stringify({ cacheMode: 'proactive', maxSize: 500 })
      );
      await initialiseTileCacheSettings();
      const stored = JSON.parse((await AsyncStorage.getItem(TILE_CACHE_KEY))!);
      expect(stored.cacheMode).toBe('ambient');
      expect(stored.maxSize).toBeUndefined();
    });

    vaultIt('leaves an already-ambient value untouched', async () => {
      await AsyncStorage.setItem(
        TILE_CACHE_KEY,
        JSON.stringify({ cacheMode: 'ambient', extra: 'field' })
      );
      await initialiseTileCacheSettings();
      const stored = JSON.parse((await AsyncStorage.getItem(TILE_CACHE_KEY))!);
      expect(stored.cacheMode).toBe('ambient');
      expect(stored.extra).toBe('field');
    });

    it('leaves a corrupt value alone rather than throwing, and takes the default', async () => {
      await AsyncStorage.setItem(TILE_CACHE_KEY, 'not valid json');
      await expect(initialiseTileCacheSettings()).resolves.toBeUndefined();
      expect(await AsyncStorage.getItem(TILE_CACHE_KEY)).toBe('not valid json');
      expect(getTileCacheBudgetMb()).toBe(50);
    });

    it('resolves when the read throws', async () => {
      (AsyncStorage.getItem as jest.Mock).mockRejectedValueOnce(new Error('fail'));
      await expect(initialiseTileCacheSettings()).resolves.toBeUndefined();
    });

    it('is safe to run twice', async () => {
      await AsyncStorage.setItem(TILE_CACHE_KEY, JSON.stringify({ cacheMode: 'proactive' }));
      await initialiseTileCacheSettings();
      await initialiseTileCacheSettings();
      const stored = JSON.parse((await AsyncStorage.getItem(TILE_CACHE_KEY))!);
      expect(stored.cacheMode).toBe('ambient');
    });

    vaultIt('loads a stored ceiling, snapped onto the ladder', async () => {
      await AsyncStorage.setItem(TILE_CACHE_KEY, JSON.stringify({ budgetMb: 250 }));
      await initialiseTileCacheSettings();
      expect(getTileCacheBudgetMb()).toBe(200);
    });
  });
});
