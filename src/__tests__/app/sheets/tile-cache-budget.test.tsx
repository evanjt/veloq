import {
  DEFAULT_TILE_CACHE_BUDGET_MB,
  LEGACY_SATELLITE_CACHE,
  LEGACY_TERRAIN_CACHE,
  TILE_CACHE_BUDGET_CHOICES_MB,
  TILE_CACHE_NAMES,
  clampTileCacheBudgetMb,
  dropRetiredTileCachesScript,
} from '@/features/maps/lib/tileCacheBudget';
import { useTileCacheSettings } from '@/features/maps/lib/storage/tileCacheSettings';
import { tileProtocolsScript } from '@/features/maps/lib/htmlBuilders/shared';
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import TileCacheBudgetSheet from '@/app/sheets/tile-cache-budget';
import { openSheet } from '@/shared/app/sheetRequest';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('@/shared/storage', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/storage', [
    () => ({
      getSetting: jest.fn(async (key: string) => store[key] ?? null),
      setSetting: jest.fn(async (key: string, value: string) => {
        store[key] = value;
      }),
    }),
    () => jest.requireActual('@/shared/storage'),
  ])
);

jest.mock('expo-router', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('expo-router', [
    () => require('@/__tests__/__shared__/setupStandIns').routerStandIn(),
    () => ({
      ...jest.requireActual('expo-router'),
      router: {
        push: (...a: unknown[]) => mockPush(...a),
        canGoBack: () => true,
        back: () => mockBack(),
      },
      useLocalSearchParams: () => mockParams,
    }),
  ])
);

jest.mock('@expo/vector-icons', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@expo/vector-icons', [
    () => require('@/__tests__/__shared__/setupStandIns').vectorIconsStandIn(),
    () => ({ MaterialCommunityIcons: () => null }),
  ])
);

jest.mock('@/shared/app', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app', [
    () => jest.requireActual('@/shared/app'),
    () => ({ useTheme: () => ({ isDark: false }) }),
  ])
);

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
    () => require('@/__tests__/__shared__/veloqrsStub'),
  ])
);

const store: Record<string, string> = {};

const mockPush = jest.fn();

const mockBack = jest.fn();

let mockParams: { request?: string } = {};

async function open(budgetMb: number) {
  const result = openSheet('sheets/tile-cache-budget', {
    budgetMb,
  });
  mockParams = { request: mockPush.mock.calls.at(-1)[0].params.request };
  await render(<TileCacheBudgetSheet />);
  return { result };
}

afterAll(settleVariants);

describe('tile-cache-budget', () => {
  beforeAll(() => {
    useVariant('@/shared/storage', 0);
    useVariant('expo-router', 0);
    useVariant('@expo/vector-icons', 0);
    useVariant('@/shared/app', 0);
    useVariant('veloqrs', 0);
  });

  /**
   * Scenario: the athlete wants a bigger tile cache so a region survives a trip,
   * and later a smaller one to get the storage back.
   *
   * Expected behaviour: the ceiling snaps onto a ladder and persists across
   * restarts, and the pages drop the Cache API buckets earlier builds filled
   * rather than keep a second copy of the tiles beside the Rust store.
   */

  describe('the budget', () => {
    it('falls back to the default rather than trusting stored junk', () => {
      for (const junk of [undefined, null, 'lots', -50, 0, NaN]) {
        expect(clampTileCacheBudgetMb(junk)).toBe(DEFAULT_TILE_CACHE_BUDGET_MB);
      }
    });

    // One pool for every source, and the athlete can raise it.
    vaultIt('starts at the 50 MB the athlete was promised, and climbs from there', () => {
      expect(DEFAULT_TILE_CACHE_BUDGET_MB).toBe(50);
      expect(TILE_CACHE_BUDGET_CHOICES_MB).toEqual([50, 100, 200, 400]);
      expect(clampTileCacheBudgetMb(undefined)).toBe(50);
    });

    // An install carrying the old 200 MB ceiling asked for 200 MB, so it keeps
    // it. One carrying 800, which the ladder no longer offers, comes down to the
    // nearest rung rather than all the way back to the default.
    it('brings a stored ceiling down to the nearest rung, not back to the default', () => {
      expect(clampTileCacheBudgetMb(200)).toBe(200);
      expect(clampTileCacheBudgetMb(800)).toBe(400);
      expect(clampTileCacheBudgetMb(150)).toBe(100);
      expect(clampTileCacheBudgetMb(20)).toBe(50);
    });
  });

  describe('the buckets earlier builds filled', () => {
    vaultIt('are deleted by name when a page loads', () => {
      const deleted: string[] = [];
      const caches = { delete: jest.fn(async (name: string) => deleted.push(name)) };
      new Function('caches', dropRetiredTileCachesScript())(caches);

      expect(deleted.sort()).toEqual(
        [...TILE_CACHE_NAMES, LEGACY_SATELLITE_CACHE, LEGACY_TERRAIN_CACHE].sort()
      );
    });

    vaultIt('are left alone by a page with no Cache API, without throwing', () => {
      expect(() => new Function(dropRetiredTileCachesScript())()).not.toThrow();
    });
  });

  /**
   * The setting is persisted under the key the backup format already carries, so
   * a raised ceiling survives a restart and a restore.
   */

  describe('the stored setting', () => {
    beforeEach(() => {
      for (const key of Object.keys(store)) delete store[key];
      useTileCacheSettings.setState({ budgetMb: DEFAULT_TILE_CACHE_BUDGET_MB, isLoaded: false });
    });

    vaultIt('defaults when nothing is stored', async () => {
      await useTileCacheSettings.getState().initialise();
      expect(useTileCacheSettings.getState().budgetMb).toBe(DEFAULT_TILE_CACHE_BUDGET_MB);
    });

    it('survives a restart and keeps the cache mode beside it', async () => {
      store['veloq-tile-cache'] = JSON.stringify({ cacheMode: 'ambient' });
      await useTileCacheSettings.getState().initialise();
      await useTileCacheSettings.getState().setBudgetMb(400);

      const written = JSON.parse(store['veloq-tile-cache']);
      expect(written).toEqual({ cacheMode: 'ambient', budgetMb: 400 });

      useTileCacheSettings.setState({ budgetMb: DEFAULT_TILE_CACHE_BUDGET_MB });
      await useTileCacheSettings.getState().initialise();
      expect(useTileCacheSettings.getState().budgetMb).toBe(400);
    });

    // An install that had raised its ceiling asked for room, so it keeps as much
    // of it as the ladder still offers rather than being scrubbed back to 50 MB.
    it('brings a stored ceiling the ladder no longer offers down one rung', async () => {
      store['veloq-tile-cache'] = JSON.stringify({ budgetMb: 800 });
      await useTileCacheSettings.getState().initialise();
      expect(useTileCacheSettings.getState().budgetMb).toBe(400);
    });

    it('takes the default for a stored value that was never a ceiling', async () => {
      store['veloq-tile-cache'] = JSON.stringify({ budgetMb: 'lots' });
      await useTileCacheSettings.getState().initialise();
      expect(useTileCacheSettings.getState().budgetMb).toBe(DEFAULT_TILE_CACHE_BUDGET_MB);
    });
  });
});

vaultDescribe('tileCacheBudget', () => {
  beforeAll(() => {
    useVariant('@/shared/storage', 1);
    useVariant('expo-router', 0);
    useVariant('@expo/vector-icons', 0);
    useVariant('@/shared/app', 0);
    useVariant('veloqrs', 0);
  });

  describe('satellite-not-kept-offline', () => {
    beforeAll(() => {
      useVariant('expo-router', 0);
      useVariant('@expo/vector-icons', 0);
      useVariant('@/shared/app', 0);
      useVariant('veloqrs', 0);
    });

    /**
     * Scenario: the athlete browses the satellite style, then loses signal.
     *
     * Expected behaviour: no page keeps a satellite raster, so it spends none of
     * the pool the vector basemap needs, and the map falls back to the vector
     * basemap rather than drawing a grey grid.
     */

    describe('the satellite cache', () => {
      it('is not one of the caches the pages keep', () => {
        expect(TILE_CACHE_NAMES).not.toContain(LEGACY_SATELLITE_CACHE);
        expect(TILE_CACHE_NAMES.some((name) => name.includes('satellite'))).toBe(false);
      });

      it('is dropped on any install that still holds one', () => {
        expect(dropRetiredTileCachesScript()).toContain(
          `caches.delete('${LEGACY_SATELLITE_CACHE}')`
        );
        expect(tileProtocolsScript()).toContain(`caches.delete('${LEGACY_SATELLITE_CACHE}')`);
      });
    });
  });

  describe('tileCacheBudgetSheet', () => {
    beforeAll(() => {
      useVariant('expo-router', 1);
      useVariant('@expo/vector-icons', 1);
      useVariant('@/shared/app', 1);
      useVariant('veloqrs', 1);
    });

    beforeEach(() => {
      mockPush.mockClear();
      mockBack.mockClear();
    });

    describe('tile cache budget sheet', () => {
      it('shows every budget and marks the current one', async () => {
        const { result } = await open(100);
        expect(screen.getByTestId('settings-tile-cache-picker')).toBeTruthy();
        for (const mb of TILE_CACHE_BUDGET_CHOICES_MB) {
          expect(screen.getByTestId(`settings-tile-cache-choice-${mb}`)).toBeTruthy();
        }
        expect(
          screen.getByTestId('settings-tile-cache-choice-100').props.accessibilityState
        ).toMatchObject({
          selected: true,
        });
        await fireEvent.press(screen.getByTestId('settings-tile-cache-choice-400'));
        await expect(result).resolves.toEqual({ kind: 'selected', value: 400 });
        expect(mockBack).toHaveBeenCalledTimes(1);
      });

      it('cancels when dismissed without a selection', async () => {
        const { result } = await open(50);
        await screen.unmount();
        await expect(result).resolves.toEqual({ kind: 'cancelled' });
      });
    });
  });
});
