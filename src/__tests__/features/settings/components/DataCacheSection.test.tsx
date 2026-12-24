import { render, waitFor } from '@testing-library/react-native';
import { DataCacheSection } from '@/features/settings/components/DataCacheSection';
import { Alert, Text, type AlertButton } from 'react-native';
import * as Notice from '@/shared/ui/Notice';
import { getEngine } from '@/shared/native/engine';
import { getAppStorageSize } from '@/shared/storage/librarySize';
import { useAppStorageBytes } from '@/features/settings/hooks/useAppStorageBytes';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { formatDateOrDash } from '@/shared/format/format';
import { addLocalDays, formatLocalDate } from '@/shared/time/localDay';
import { DEFAULT_ACTIVITY_DAYS } from '@/shared/native/activityWindow.generated';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides(
        require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
          require('@/shared/native/engine').getEngine()
        )
      ),
  ])
);

jest.mock('@/shared/native/engine', () => {
  const getEngine = jest.fn();
  return { getEngine, isEngineReady: () => getEngine() != null };
});

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-i18next', [
    () => ({
      ...jest.requireActual('react-i18next'),
      useTranslation: () => ({
        t: (key: string, vars?: Record<string, unknown>) =>
          vars ? `${key}:${Object.values(vars).join('|')}` : key,
      }),
    }),
    () => ({
      ...jest.requireActual('react-i18next'),
      useTranslation: () => ({ t: (key: string) => key }),
    }),
  ])
);

jest.mock('@tanstack/react-query', () => ({
  ...jest.requireActual('@tanstack/react-query'),
  useQueryClient: () => ({
    cancelQueries: async () => {},
    refetchQueries: async () => {},
  }),
}));

jest.mock('@/shared/app', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app', [
    () => ({
      useTheme: () => ({ isDark: false }),
      useIsOnline: () => true,
    }),
    () => ({
      useTheme: () => ({ isDark: false }),
      useIsOnline: () => mockIsOnline,
    }),
  ])
);

jest.mock('@/shared/app/AuthStore', () => ({
  useAuthStore: (select: (s: unknown) => unknown) => select({ isDemoMode: false }),
}));

jest.mock('@/shared/app/SyncDateRangeStore', () => ({
  useSyncDateRange: (select: (s: unknown) => unknown) => select({ reset: () => {} }),
}));

jest.mock('@/features/routes/stores/RouteSettingsStore', () => ({
  useRouteSettings: () => ({ settings: { enabled: true } }),
}));

jest.mock('@/features/routes/hooks/useRouteGroups', () => ({
  useRouteGroups: () => ({ groups: [], processedCount: 0 }),
}));

jest.mock('@/features/routes/hooks/useEngine', () => ({
  useSectionSummaries: () => ({ totalCount: 0 }),
}));

jest.mock('@/shared/storage/librarySize', () => ({
  estimateRoutesDatabaseSize: async () => 0,
  getAppStorageSize: jest.fn(async () => 0),
  getAthleteFilesSize: async () => 0,
}));

jest.mock('@/features/activity', () => ({
  useActivityBoundsCache: () => ({
    cacheStats: { totalActivities: 0, oldestDate: null, newestDate: null, lastSync: null },
    clearCache: async () => true,
  }),
}));

jest.mock('@/features/maps', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/features/maps', [
    () => ({
      ...jest.requireActual('@/features/maps/lib/heatmapTiles'),
      ...jest.requireActual('@/features/maps/lib/basemapCache'),
      ...jest.requireActual('@/features/maps/lib/storage/tileCacheSettings'),
      ...jest.requireActual('@/features/maps/lib/tileCacheBudget'),
      mapDataLicenceEntries: jest.requireActual('@/features/maps/lib/mapSourceCredits')
        .mapDataLicenceEntries,
      HEATMAP_TILES_DIR: '/cache/heatmap-tiles/',
      readHeatmapTilesCacheSize: async () => 0,
      clearTerrainPreviews: async () => {},
      getTerrainPreviewCacheSize: async () => 0,
    }),
    () => ({
      ...jest.requireActual('@/features/maps/lib/heatmapTiles'),
      ...jest.requireActual('@/features/maps/lib/basemapCache'),
      mapDataLicenceEntries: jest.requireActual('@/features/maps/lib/mapSourceCredits')
        .mapDataLicenceEntries,
      HEATMAP_TILES_DIR: '/cache/heatmap-tiles/',
      readHeatmapTilesCacheSize: async () => 0,
      clearTerrainPreviews: async () => {},
      recycleDrawnSurfaces: () => 0,
      getTerrainPreviewCacheSize: async () => 0,
    }),
  ])
);

jest.mock('@/features/settings/components/CacheManagementPanel', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/components/CacheManagementPanel',
    [
      () => ({
        CacheManagementPanel: () => null,
      }),
      () => ({
        CacheManagementPanel: (props: { onClearCache: () => void }) => {
          mockPanels.onClearCache = props.onClearCache;
          return null;
        },
      }),
      () => jest.requireActual('@/features/settings/components/CacheManagementPanel'),
    ]
  )
);

jest.mock('@/shared/app/navigation', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/navigation', [
    () => ({ navigateTo: jest.fn() }),
    () => jest.requireActual('@/shared/app/navigation'),
  ])
);

jest.mock('@/shared/ui/haptics', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/ui/haptics', [
    () => jest.requireActual('@/shared/ui/haptics'),
    () => ({
      selection: jest.fn(),
      light: jest.fn(),
      medium: jest.fn(),
      success: jest.fn(),
    }),
  ])
);

jest.mock('@/features/settings/components/StorageStatsPanel', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/components/StorageStatsPanel',
    [
      () => jest.requireActual('@/features/settings/components/StorageStatsPanel'),
      () => ({
        StorageStatsPanel: (props: {
          onClearMapCache: () => Promise<void>;
          onBudgetApplied: () => void;
          basemapTiles: { totalBytes: number } | null;
          appStorageBytes: number | null;
        }) => {
          mockPanels.onClearMapCache = props.onClearMapCache;
          mockPanels.onBudgetApplied = props.onBudgetApplied;
          mockPanels.basemapTiles = props.basemapTiles;
          mockPanels.appStorageBytes = props.appStorageBytes;
          return null;
        },
      }),
    ]
  )
);

const MB = 1024 * 1024;

function storeHolding(totalBytes: number, vectorBytes: number) {
  const basemap = jest.requireMock('veloqrs').basemapStore();
  basemap.getCacheSize.mockImplementation(() => Promise.resolve(totalBytes));
  basemap.getSourceSize.mockImplementation((source: string) =>
    Promise.resolve(source === 'openmaptiles' ? vectorBytes : 0)
  );
}

let mockIsOnline = true;

const mockPanels: {
  onClearCache?: () => void;
  onClearMapCache?: () => Promise<void>;
  onBudgetApplied?: () => void;
  basemapTiles?: { totalBytes: number } | null;
  appStorageBytes?: number | null | undefined;
} = {};

function HubStorageRow() {
  const bytes = useAppStorageBytes();
  return <Text testID="hub-storage-row">{bytes}</Text>;
}

const mockedGetEngine = getEngine as jest.MockedFunction<typeof getEngine>;

function engineWhoseTileClear(outcome: 'goes' | 'fails') {
  return {
    getCacheScreenData: jest.fn(() => ({
      streamStoreBytes: 0,
      originalStoreBytes: 0,
      workingDataBytes: 0,
      activityYearCounts: [],
    })),
    cancelHeatmapWork: jest.fn(() => false),
    clearHeatmapTiles: jest.fn(() =>
      outcome === 'goes'
        ? Promise.resolve()
        : Promise.reject(new Error('Could not remove heatmap tiles'))
    ),
  };
}

function confirmClearCache(alert: jest.SpyInstance) {
  mockPanels.onClearCache?.();
  const buttons = alert.mock.calls[0][2] as AlertButton[];
  const destructive = buttons.find((button) => button.style === 'destructive');
  alert.mockClear();
  return destructive?.onPress?.();
}

function basemap() {
  return jest.requireMock('veloqrs').basemapStore();
}

afterAll(settleVariants);

describe('DataCacheSection', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('react-i18next', 0);
    useVariant('@/shared/app', 0);
    useVariant('@/features/maps', 0);
    useVariant('@/features/settings/components/CacheManagementPanel', 0);
    useVariant('@/shared/app/navigation', 0);
    useVariant('@/shared/ui/haptics', 0);
    useVariant('@/features/settings/components/StorageStatsPanel', 0);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  describe('basemapTileFigure', () => {
    beforeAll(() => {
      useVariant('veloqrs', 0);
      useVariant('react-i18next', 0);
      useVariant('@/shared/app', 0);
      useVariant('@/features/maps', 0);
      useVariant('@/features/settings/components/CacheManagementPanel', 0);
      useVariant('@/shared/app/navigation', 0);
      useVariant('@/shared/ui/haptics', 0);
      useVariant('@/features/settings/components/StorageStatsPanel', 0);
    });

    /**
     * Scenario: a handset that has browsed the map for a week holds 40 MB of tiles
     * in the Rust store. The cache screen measured the page-side buckets instead,
     * which the native transport no longer fills, so the limit bar read near zero,
     * or an "at least" floor when no map page was up to answer.
     *
     * Expected behaviour: with no map page mounted, the used figure, the bar and
     * the breakdown are the store's own.
     */

    describe('the cache screen measures the Rust tile store', () => {
      beforeEach(() => {
        jest.clearAllMocks();
        jest.requireMock('@/shared/native/engine').getEngine.mockReturnValue(null);
      });

      it('reads the used figure from the store with no map page to answer', async () => {
        storeHolding(40 * MB, 30 * MB);
        const view = await render(<DataCacheSection />);

        await waitFor(() =>
          expect(view.getByTestId('settings-tile-cache-used').props.children).toBe(
            'settings.tileCacheUsedOfBudget:41.9 MB|50.0 MB'
          )
        );
      });

      it('counts the store in the used figure as a complete figure', async () => {
        storeHolding(40 * MB, 30 * MB);
        const view = await render(<DataCacheSection />);

        await waitFor(() => {
          const used = String(view.getByText(/^settings\.storageUsedAndFree:/).props.children);
          expect(used).toContain('41.9 MB');
          expect(used).not.toContain('sizeAtLeast');
        });
      });

      it('says a store that holds nothing holds nothing, not at least nothing', async () => {
        storeHolding(0, 0);
        const view = await render(<DataCacheSection />);

        await waitFor(() =>
          expect(view.getByTestId('settings-tile-cache-used').props.children).toBe(
            'settings.tileCacheUsedOfBudget:0 B|50.0 MB'
          )
        );
      });
    });
  });

  describe('dataCacheTileClear', () => {
    beforeAll(() => {
      useVariant('veloqrs', 1);
      useVariant('react-i18next', 1);
      useVariant('@/shared/app', 1);
      useVariant('@/features/maps', 1);
      useVariant('@/features/settings/components/CacheManagementPanel', 1);
      useVariant('@/shared/app/navigation', 1);
      useVariant('@/shared/ui/haptics', 1);
      useVariant('@/features/settings/components/StorageStatsPanel', 1);
    });

    /**
     * Scenario: a zoom directory of heatmap tiles could not be removed when the
     * athlete tapped Clear cache or cleared the map cache. The engine logged it and
     * answered as though the set was empty, so the screen said the cache was
     * cleared with the heat still on disk.
     *
     * Expected behaviour: both buttons report the failure, and a clear that went
     * says so as before.
     */

    /** Tap Clear cache and accept the confirmation, as the athlete does. */

    describe('clearing the cache with the heatmap tiles', () => {
      afterAll(() => {
        jest.restoreAllMocks();
      });

      let alert: jest.SpyInstance;

      beforeEach(() => {
        jest.clearAllMocks();
        alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
      });

      afterEach(() => {
        alert.mockRestore();
      });

      it('reports a Clear cache that left heatmap tiles on disk', async () => {
        const engine = engineWhoseTileClear('fails');
        mockedGetEngine.mockReturnValue(engine as never);
        await render(<DataCacheSection />);

        await confirmClearCache(alert);

        await waitFor(() => expect(alert).toHaveBeenCalled());
        expect(engine.clearHeatmapTiles).toHaveBeenCalledWith('/cache/heatmap-tiles/');
        expect(alert).toHaveBeenLastCalledWith(
          'alerts.clearFailedTitle',
          'alerts.failedToClear',
          undefined,
          expect.objectContaining({ cancelable: true })
        );
      });

      it('leaves the pinned offline tiles in the Rust store on both clears', async () => {
        mockedGetEngine.mockReturnValue(engineWhoseTileClear('goes') as never);
        await render(<DataCacheSection />);

        const notice = jest.spyOn(Notice, 'showNotice');
        await mockPanels.onClearMapCache?.();
        await confirmClearCache(alert);
        await waitFor(() => expect(notice).toHaveBeenCalled());

        expect(basemap().clearTiles).not.toHaveBeenCalled();
      });

      it('clears the unpinned Rust tiles on both clears', async () => {
        mockedGetEngine.mockReturnValue(engineWhoseTileClear('goes') as never);
        await render(<DataCacheSection />);

        await mockPanels.onClearMapCache?.();
        expect(basemap().clearUnpinnedTiles).toHaveBeenCalledTimes(1);

        const notice = jest.spyOn(Notice, 'showNotice');
        await confirmClearCache(alert);
        await waitFor(() => expect(notice).toHaveBeenCalled());
        expect(basemap().clearUnpinnedTiles).toHaveBeenCalledTimes(2);
      });

      it('still finishes the clear where the tile store is absent or refuses', async () => {
        mockedGetEngine.mockReturnValue(engineWhoseTileClear('goes') as never);
        basemap().clearUnpinnedTiles.mockRejectedValueOnce(new Error('no path set'));
        await render(<DataCacheSection />);

        await mockPanels.onClearMapCache?.();

        expect(alert).not.toHaveBeenCalled();
      });
    });

    describe('the clear cache confirm', () => {
      afterAll(() => {
        jest.restoreAllMocks();
      });

      let alert: jest.SpyInstance;

      beforeEach(() => {
        alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
      });

      afterEach(() => {
        alert.mockRestore();
        mockIsOnline = true;
      });

      it('warns while offline that the library stays empty until the network returns', async () => {
        mockIsOnline = false;
        await render(<DataCacheSection />);

        mockPanels.onClearCache?.();

        expect(alert.mock.calls[0][1]).toBe('alerts.clearCacheMessage\n\nalerts.clearCacheOffline');
        const buttons = alert.mock.calls[0][2] as AlertButton[];
        expect(buttons.some((button) => button.style === 'destructive')).toBe(true);
      });
    });

    describe('lowering the tile limit', () => {
      it('re-reads what the store holds once the limit has been applied', async () => {
        mockedGetEngine.mockReturnValue(engineWhoseTileClear('goes') as never);
        basemap().getCacheSize.mockResolvedValue(300 * 1024 * 1024);
        await render(<DataCacheSection />);
        await waitFor(() => expect(mockPanels.basemapTiles?.totalBytes).toBe(300 * 1024 * 1024));

        basemap().getCacheSize.mockResolvedValue(50 * 1024 * 1024);
        mockPanels.onBudgetApplied?.();

        await waitFor(() => expect(mockPanels.basemapTiles?.totalBytes).toBe(50 * 1024 * 1024));
      });
    });
  });

  describe('the clear cache confirm names the window the sync reloads', () => {
    beforeAll(() => {
      useVariant('veloqrs', 0);
      useVariant('react-i18next', 0);
      useVariant('@/shared/app', 0);
      useVariant('@/features/maps', 0);
      useVariant('@/features/settings/components/CacheManagementPanel', 1);
      useVariant('@/shared/app/navigation', 0);
      useVariant('@/shared/ui/haptics', 0);
      useVariant('@/features/settings/components/StorageStatsPanel', 0);
    });

    let alert: jest.SpyInstance;

    beforeEach(() => {
      alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    });

    afterEach(() => {
      alert.mockRestore();
    });

    /**
     * Scenario: an athlete widened the library to five years, then cleared the cache
     * to shrink it, having read that local data covers the last 90 days. The next full
     * sync reloads back to the held window, not to 90 days.
     *
     * Expected behaviour: the confirm names the date the engine's held window reaches
     * back to, and does not promise 90 days.
     */
    it('names the date the engine holds the window back to, not 90 days', async () => {
      const heldOldest = '2021-12-22';
      mockedGetEngine.mockReturnValue({
        getStats: jest.fn(() => ({ activityWindowOldest: heldOldest })),
      } as never);
      await render(<DataCacheSection />);

      mockPanels.onClearCache?.();

      expect(alert.mock.calls[0][1]).toBe(
        `alerts.clearCacheMessage:${formatDateOrDash(heldOldest)}`
      );
    });

    /**
     * Scenario: the engine cannot answer for its stats when the athlete taps Clear
     * cache. The window it holds is unknown, so the confirm falls back to the default
     * window's start, which the engine holds until the library is widened.
     *
     * Expected behaviour: the confirm still names a date, the default window's start,
     * and the failed read does not stop the confirm from opening.
     */
    it('falls back to the default window when the engine cannot read its stats', async () => {
      mockedGetEngine.mockReturnValue({
        getStats: jest.fn(() => {
          throw new Error('Engine not initialised');
        }),
      } as never);
      await render(<DataCacheSection />);

      mockPanels.onClearCache?.();

      expect(alert.mock.calls[0][1]).toBe(
        `alerts.clearCacheMessage:${formatDateOrDash(
          formatLocalDate(addLocalDays(new Date(), -DEFAULT_ACTIVITY_DAYS))
        )}`
      );
    });
  });

  describe('the app total the Storage headline prints', () => {
    beforeAll(() => {
      useVariant('veloqrs', 0);
      useVariant('react-i18next', 0);
      useVariant('@/shared/app', 0);
      useVariant('@/features/maps', 0);
      useVariant('@/features/settings/components/CacheManagementPanel', 0);
      useVariant('@/shared/app/navigation', 0);
      useVariant('@/shared/ui/haptics', 0);
      useVariant('@/features/settings/components/StorageStatsPanel', 1);
    });

    beforeEach(() => {
      jest.requireMock('@/shared/native/engine').getEngine.mockReturnValue(null);
    });

    /**
     * Scenario: the settings hub row and the Storage headline both print the app's
     * total, and each is read from its own call to the platform.
     *
     * Expected behaviour: one read feeds both, so the hub row prints the figure the
     * Storage headline received.
     */
    it('prints the same app total in the settings hub row and the Storage headline', async () => {
      jest.mocked(getAppStorageSize).mockResolvedValue(70_100_000);
      const view = await render(
        <>
          <HubStorageRow />
          <DataCacheSection />
        </>
      );

      await waitFor(() => expect(mockPanels.appStorageBytes).toBe(70_100_000));
      expect(Number(view.getByTestId('hub-storage-row').props.children)).toBe(
        mockPanels.appStorageBytes
      );
    });
  });
});
