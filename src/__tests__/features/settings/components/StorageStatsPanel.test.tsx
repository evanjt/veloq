import React from 'react';
import { fireEvent, render, act, waitFor } from '@testing-library/react-native';
import { StorageStatsPanel } from '@/features/settings/components/StorageStatsPanel';
import { mapCacheTotal } from '@/features/settings/lib/mapCacheTotal';
import { formatFileSize } from '@/shared/format/format';
import { formatPercent } from '@/shared/format/number';
import { StyleSheet } from 'react-native';
import type { ReactTestInstance } from 'react-test-renderer';
import { themePalette } from '@/theme';
import { ROUTES_LIST_ROUTE, SECTIONS_LIST_ROUTE } from '@/features/settings/lib/insightsListRoutes';
import { navigateTab } from '@/shared/app/navigation';
import { answerSheet } from '@/__tests__/__shared__/answerSheet';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { getEnrolledLevelAsync } from 'expo-local-authentication';

jest.mock('veloqrs', () => require('@/__tests__/__shared__/veloqrsStub'));

jest.mock('expo-local-authentication', () => ({
  ...jest.requireActual('expo-local-authentication'),
  getEnrolledLevelAsync: jest.fn(),
}));

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-i18next', [
    () => ({
      ...jest.requireActual('react-i18next'),
      useTranslation: () => ({
        t: (key: string, vars?: Record<string, unknown>) =>
          vars
            ? `${key}|${Object.entries(vars)
                .map(([k, v]) => `${k}=${v}`)
                .join('|')}`
            : key,
      }),
    }),
    () => ({
      ...jest.requireActual('react-i18next'),
      useTranslation: () => ({ t: (key: string) => key }),
    }),
    () => ({
      ...jest.requireActual('react-i18next'),
      useTranslation: () => ({
        t: (key: string, vars?: Record<string, string>) =>
          vars
            ? `${key}|${Object.entries(vars)
                .map(([k, v]) => `${k}=${v}`)
                .join('|')}`
            : key,
      }),
    }),
    () => ({
      ...jest.requireActual('react-i18next'),
      useTranslation: () => ({
        t: (key: string, vars?: Record<string, unknown>) =>
          vars && typeof vars.size === 'string' ? `${key}:${vars.size}` : key,
      }),
    }),
    () => ({
      ...jest.requireActual('react-i18next'),
      useTranslation: () => ({ t: (key: string) => `t(${key})` }),
    }),
    () => require('@/__tests__/__shared__/i18nMock').keysOnly(),
  ])
);

jest.mock('@/shared/app/navigation', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/navigation', [
    () => ({ navigateTo: jest.fn(), navigateTab: jest.fn() }),
    () => ({
      navigateTo: jest.fn(),
      navigateTab: jest.fn(),
      goBack: jest.requireActual('@/shared/app/navigation').goBack,
    }),
    () => jest.requireActual('@/shared/app/navigation'),
  ])
);

jest.mock('@/features/maps/lib/storage/tileCacheSettings', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/maps/lib/storage/tileCacheSettings',
    [
      () => ({
        useTileCacheSettings: (
          pick: (s: { budgetMb: number; setBudgetMb: () => void }) => unknown
        ) => pick({ budgetMb: 200, setBudgetMb: jest.fn() }),
      }),
      () => ({
        useTileCacheSettings: (
          pick: (s: { budgetMb: number; setBudgetMb: () => void }) => unknown
        ) => pick({ budgetMb: mockBudget.mb, setBudgetMb: mockSetBudgetMb }),
      }),
      () => ({
        useTileCacheSettings: (
          pick: (s: { budgetMb: number; setBudgetMb: () => void }) => unknown
        ) => pick({ budgetMb: 50, setBudgetMb: jest.fn() }),
      }),
    ]
  )
);

jest.mock('expo-router', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('expo-router', [
    () => jest.requireActual('expo-router'),
    () => ({
      ...jest.requireActual('expo-router'),
      useIsFocused: () => true,
      router: {
        push: (...a: unknown[]) => mockPush(...a),
        canGoBack: () => true,
        back: () => mockBack(),
      },
      useLocalSearchParams: () => mockParams,
    }),
    () => ({
      ...jest.requireActual('expo-router'),
      useIsFocused: () => true,
      router: { push: jest.fn(), canGoBack: () => true, back: jest.fn() },
      useLocalSearchParams: () => ({}),
    }),
  ])
);

jest.mock('@/shared/app', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app', [
    () => jest.requireActual('@/shared/app'),
    () => ({
      ...jest.requireActual('@/shared/app'),
      useTheme: () => {
        const theme = require('@/theme');
        return { isDark: true, colors: theme.darkColors, palette: theme.darkColors };
      },
    }),
  ])
);

jest.mock('@/shared/app/useCacheDays', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/useCacheDays', [
    () => jest.requireActual('@/shared/app/useCacheDays'),
    () => ({ useCacheDays: () => 30 }),
  ])
);

jest.mock('@/features/maps', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/features/maps', [
    () => jest.requireActual('@/features/maps'),
    () => ({
      ...jest.requireActual('@/features/maps'),
      TimelineSlider: () => null,
    }),
  ])
);

jest.mock('@/features/activity/hooks', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/features/activity/hooks', [
    () => jest.requireActual('@/features/activity/hooks'),
    () => ({
      useActivityBoundsCache: () => ({
        progress: { status: 'idle' },
        cacheStats: { totalActivities: 120, oldestDate: null, newestDate: null },
        syncDateRange: jest.fn(),
      }),
    }),
  ])
);

jest.mock('@/shared/app/useOldestActivityDate', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/useOldestActivityDate', [
    () => jest.requireActual('@/shared/app/useOldestActivityDate'),
    () => ({
      useOldestActivityDate: () => ({ data: new Date('2015-01-01T00:00:00') }),
    }),
  ])
);

jest.mock('@/features/settings/hooks/useHistoryRangeEstimate', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/hooks/useHistoryRangeEstimate',
    [
      () => jest.requireActual('@/features/settings/hooks/useHistoryRangeEstimate'),
      () => ({
        useHistoryRangeEstimate: () => undefined,
      }),
    ]
  )
);

jest.mock('@/shared/app/SyncDateRangeStore', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/SyncDateRangeStore', [
    () => jest.requireActual('@/shared/app/SyncDateRangeStore'),
    () => ({
      useSyncDateRange: (selector: (s: unknown) => unknown) =>
        selector({
          oldest: '2026-06-03',
          extendedFetch: { phase: 'idle', since: 0 },
          isExpansionLocked: false,
        }),
    }),
  ])
);

jest.mock('@/shared/native/useSyncStatus', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/useSyncStatus', [
    () => jest.requireActual('@/shared/native/useSyncStatus'),
    () => ({
      ...jest.requireActual('@/shared/native/useSyncStatus'),
      useTrackStage: () => ({
        step: require('@/__tests__/__shared__/veloqrsStub').FfiTrackStep.Downloading,
        completed: 4,
        total: 10,
        percent: 40,
      }),
    }),
  ])
);

const PHONE_CAPACITY = 128_000_000_000;

function panel(
  isDark: boolean,
  freeStorage: number | null = 50_000_000,
  workingDataBytes = 1_000_000,
  deviceCapacity: number | null = PHONE_CAPACITY
) {
  return render(
    <StorageStatsPanel
      isDark={isDark}
      totalActivities={10}
      routeGroupCount={2}
      totalSections={3}
      routeMatchingEnabled
      dateRangeText="range"
      lastSync={null}
      onClearMapCache={jest.fn()}
      originalFilesBytes={0}
      workingDataBytes={workingDataBytes}
      terrainCacheSize={2_000_000}
      heatmapCacheSize={6_000_000}
      basemapTiles={{ totalBytes: 8_000_000, vectorBytes: 3_000_000 }}
      athleteFilesSize={4_000_000}
      freeStorage={freeStorage}
      deviceCapacity={deviceCapacity}
    />
  );
}

function fill(node: ReactTestInstance): string {
  return String(StyleSheet.flatten(node.props.style).backgroundColor).toUpperCase();
}

function panelStorageUsedAndFree(
  freeStorage: number | null,
  athleteFilesSize = 0,
  routeMatchingEnabled = true
) {
  return render(
    <StorageStatsPanel
      isDark={false}
      totalActivities={10}
      routeGroupCount={2}
      totalSections={3}
      routeMatchingEnabled={routeMatchingEnabled}
      dateRangeText="range"
      lastSync={null}
      onClearMapCache={jest.fn()}
      originalFilesBytes={0}
      workingDataBytes={300_000_000}
      terrainCacheSize={0}
      heatmapCacheSize={0}
      basemapTiles={null}
      freeStorage={freeStorage}
      athleteFilesSize={athleteFilesSize}
    />
  );
}

const mockSetBudgetMb = jest.fn();

const mockBudget = { mb: 50 };

const mockPush = jest.fn();

const mockBack = jest.fn();

const mockParams: { request?: string } = {};

const baseProps = {
  isDark: false,
  totalActivities: 10,
  routeGroupCount: 2,
  totalSections: 3,
  routeMatchingEnabled: true,
  dateRangeText: 'range',
  lastSync: null,
  onClearMapCache: jest.fn(),
  originalFilesBytes: 0,
  workingDataBytes: 100,
  athleteFilesSize: 0,
  freeStorage: 4_000_000_000,
  terrainCacheSize: 4_000_000,
  heatmapCacheSize: 2_000_000,
  basemapTiles: { totalBytes: 6_000_000, vectorBytes: 4_000_000 },
};

function renderPanel() {
  return render(<StorageStatsPanel {...baseProps} />);
}

afterAll(settleVariants);

describe('StorageStatsPanel', () => {
  beforeAll(() => {
    useVariant('react-i18next', 0);
    useVariant('@/shared/app/navigation', 0);
    useVariant('@/features/maps/lib/storage/tileCacheSettings', 0);
    useVariant('expo-router', 0);
    useVariant('@/shared/app', 0);
    useVariant('@/shared/app/useCacheDays', 0);
    useVariant('@/features/maps', 0);
    useVariant('@/features/activity/hooks', 0);
    useVariant('@/shared/app/useOldestActivityDate', 0);
    useVariant('@/features/settings/hooks/useHistoryRangeEstimate', 0);
    useVariant('@/shared/app/SyncDateRangeStore', 0);
    useVariant('@/shared/native/useSyncStatus', 0);
  });

  describe('mapCacheRow', () => {
    beforeAll(() => {
      useVariant('react-i18next', 0);
      useVariant('@/shared/app/navigation', 0);
      useVariant('@/features/maps/lib/storage/tileCacheSettings', 0);
      useVariant('expo-router', 0);
    });

    /**
     * Scenario: the cache screen printed the map cache as a total row and again as
     * legend segments, so one figure read under two names. The row is gone, and the
     * legend owns each store's size.
     *
     * Expected behaviour: the clear is a row under the device bar, sized to what it
     * frees, while a store holds something, and the used figure is a floor while a
     * store has not answered.
     */

    // The maps barrel reaches the engine binding, which registers a TurboModule at
    // import time, so the graph this renders cannot load without the stub.

    describe('the map cache total', () => {
      it('sums every store when all three have answered', () => {
        const total = mapCacheTotal({
          terrainBytes: 3,
          heatmapBytes: 5,
          tiles: { totalBytes: 7 },
        });
        expect(total).toEqual({ bytes: 15, complete: true });
      });

      it('reports a store that never answered as incomplete, not as zero', () => {
        const total = mapCacheTotal({ terrainBytes: 3, heatmapBytes: 5, tiles: null });
        expect(total).toEqual({ bytes: 8, complete: false });
      });

      it('reports a heatmap walk that failed as incomplete, not as zero', () => {
        const total = mapCacheTotal({
          terrainBytes: 14,
          heatmapBytes: null,
          tiles: { totalBytes: 7 },
        });
        expect(total).toEqual({ bytes: 21, complete: false });
      });

      it('treats a real zero from a store that answered as a zero', () => {
        const total = mapCacheTotal({
          terrainBytes: 14,
          heatmapBytes: 0,
          tiles: { totalBytes: 0 },
        });
        expect(total).toEqual({ bytes: 14, complete: true });
      });
    });

    describe('the map cache in the breakdown', () => {
      const baseProps = {
        isDark: false,
        totalActivities: 10,
        routeGroupCount: 2,
        totalSections: 3,
        routeMatchingEnabled: true,
        dateRangeText: 'range',
        lastSync: null,
        originalFilesBytes: 0,
        workingDataBytes: 100,
        athleteFilesSize: 0,
        freeStorage: 1000,
      };

      type PanelProps = React.ComponentProps<typeof StorageStatsPanel>;

      function renderPanel(over: Omit<PanelProps, keyof typeof baseProps | 'onClearMapCache'>) {
        const onClearMapCache = jest.fn();
        const view = render(
          <StorageStatsPanel {...baseProps} onClearMapCache={onClearMapCache} {...over} />
        );
        return { ...view, onClearMapCache };
      }

      it('marks the used figure as at least the sum while a store has not answered', () => {
        const { getByText } = renderPanel({
          terrainCacheSize: 15_400_000,
          heatmapCacheSize: 0,
          basemapTiles: null,
        });
        expect(
          getByText(/^settings\.storageUsedAndFree\|used=settings\.sizeAtLeast\|/)
        ).toBeTruthy();
      });

      it('prints a plain used figure once every store has answered', () => {
        const { getByText } = renderPanel({
          terrainCacheSize: 15_400_000,
          heatmapCacheSize: 0,
          basemapTiles: { totalBytes: 0, vectorBytes: 0 },
        });
        const used = formatFileSize(baseProps.workingDataBytes + 15_400_000);
        expect(
          getByText(`settings.storageUsedAndFree|used=${used}|free=${formatFileSize(1000)}`)
        ).toBeTruthy();
      });

      it('draws the map cache clear as a row titled for the caches and sized to what it frees', () => {
        const { getByTestId, getByText } = renderPanel({
          terrainCacheSize: 4_000_000,
          heatmapCacheSize: 8_000_000,
          basemapTiles: { totalBytes: 0, vectorBytes: 0 },
        });
        const row = getByTestId('storage-clear-map-cache');
        expect(row).toBeTruthy();
        expect(getByText('settings.clearMapCaches')).toBeTruthy();
        const size = getByText(formatFileSize(12_000_000)).props.children;
        expect(size).toBe(formatFileSize(12_000_000).replace(' ', '\u00a0'));
      });

      it('marks the size on the clear row as at least while a store has not answered', () => {
        const { getByText } = renderPanel({
          terrainCacheSize: 4_000_000,
          heatmapCacheSize: 8_000_000,
          basemapTiles: null,
        });
        expect(getByText(`settings.sizeAtLeast|size=${formatFileSize(12_000_000)}`)).toBeTruthy();
      });

      it('calls the map cache clear when the row is pressed', () => {
        const { getByText, onClearMapCache } = renderPanel({
          terrainCacheSize: 4_000_000,
          heatmapCacheSize: 8_000_000,
          basemapTiles: { totalBytes: 0, vectorBytes: 0 },
        });
        fireEvent.press(getByText('settings.clearMapCaches'));
        expect(onClearMapCache).toHaveBeenCalledTimes(1);
      });

      it('offers no clear row while the map cache is empty', () => {
        const { queryByTestId, queryByText } = renderPanel({
          terrainCacheSize: 0,
          heatmapCacheSize: 0,
          basemapTiles: { totalBytes: 0, vectorBytes: 0 },
        });
        expect(queryByTestId('storage-clear-map-cache')).toBeNull();
        expect(queryByText('settings.clearMapCaches')).toBeNull();
      });
    });
  });

  describe('storageBreakdownBar', () => {
    beforeAll(() => {
      useVariant('react-i18next', 1);
      useVariant('@/shared/app/navigation', 0);
      useVariant('@/features/maps/lib/storage/tileCacheSettings', 0);
      useVariant('expo-router', 0);
    });

    /**
     * Scenario: the storage bar coloured each store by its own hue, teal and
     * orange among them, flush against each other, and drew the device's share
     * as a hand-built bar of its own.
     *
     * Expected behaviour: each segment and its key dot read the category's own
     * hue, largest first, one key row each with its size, and the device's share is a progress bar
     * whose unfilled track is the free space.
     */

    describe('the storage breakdown bar', () => {
      it('prints one key row per segment, largest first, each with its size', async () => {
        const { getAllByTestId } = await panel(false);
        const rows = getAllByTestId('storage-legend-label').map((n) =>
          (n.props.children as unknown[]).join('')
        );
        expect(rows).toEqual([
          `settings.storageBackups ${formatFileSize(4_000_000)}`,
          `settings.storageWorkingData ${formatFileSize(1_000_000)}`,
          `settings.storageHeatmap ${formatFileSize(6_000_000)}`,
          `settings.storageGround ${formatFileSize(5_000_000)}`,
          `settings.storageVector ${formatFileSize(3_000_000)}`,
          `settings.storagePreviews ${formatFileSize(2_000_000)}`,
        ]);
        const dots = getAllByTestId('storage-legend-dot').map(fill);
        expect([...dots].sort()).toEqual(
          [...getAllByTestId('storage-bar-segment').map(fill)].sort()
        );
      });

      it('shows original files and working data as two rows, never the whole library', async () => {
        const { getAllByTestId, queryByText } = await render(
          <StorageStatsPanel
            {...baseProps}
            originalFilesBytes={40_000_000}
            workingDataBytes={25_000_000}
          />
        );
        const rows = getAllByTestId('storage-legend-label').map((n) =>
          (n.props.children as unknown[]).join('')
        );
        expect(rows).toContain(`settings.storageOriginals ${formatFileSize(40_000_000)}`);
        expect(rows).toContain(`settings.storageWorkingData ${formatFileSize(25_000_000)}`);
        expect(rows.some((row) => row.includes('storageDatabase'))).toBe(false);
        expect(queryByText('settings.storageMapCache')).not.toBeNull();
      });

      it('draws the phone as a progress bar of Veloq, other use and free space', async () => {
        const { getByTestId } = await panel(false);
        const bar = getByTestId('storage-device-usage');
        expect(bar.props.accessibilityRole).toBe('progressbar');
        expect(bar.props.accessibilityValue).toEqual({
          min: 0,
          max: PHONE_CAPACITY,
          now: 21_000_000,
        });
      });

      it('draws Veloq in the control hue, other use in the neutral fill, free space as track', async () => {
        const { getAllByTestId, getByTestId } = await panel(false);
        const palette = themePalette(false);
        expect(getAllByTestId('storage-device-segment').map(fill)).toEqual([
          palette.controlOn.toUpperCase(),
          palette.fillNeutral.toUpperCase(),
        ]);
        expect(fill(getByTestId('storage-device-usage'))).toBe(palette.track.toUpperCase());
      });

      it('states the database size once, as its legend segment', async () => {
        const view = await panel(false, null, 300_000_000);
        const printed = JSON.stringify(view.toJSON()).split(`"${formatFileSize(300_000_000)}"`);
        expect(printed).toHaveLength(2);
      });
    });
  });

  describe('storageUsedAndFree', () => {
    beforeAll(() => {
      useVariant('react-i18next', 2);
      useVariant('@/shared/app/navigation', 0);
      useVariant('@/features/maps/lib/storage/tileCacheSettings', 0);
      useVariant('expo-router', 0);
    });

    /**
     * Scenario: the bar beside the cache legend shows Veloq's data next to the
     * device's free space. Its line used to add the two and print `X of Y used`,
     * which reads as the device's capacity.
     *
     * Expected behaviour: the line passes Veloq's bytes and the free bytes as
     * separate figures and never a sum.
     */

    describe('the storage bar line', () => {
      it('states Veloq data and free space as two figures', async () => {
        const { getByText } = await panelStorageUsedAndFree(20_000_000_000);
        expect(getByText(/^settings\.storageUsedAndFree\|/)).toBeTruthy();
        const line = getByText(/^settings\.storageUsedAndFree\|/).props.children;
        expect(String(line)).toContain('used=');
        expect(String(line)).toContain('free=');
        expect(String(line)).not.toContain('total=');
      });

      it('counts the backups and set-aside copies in the figure and the legend', async () => {
        const { getByText, getAllByTestId } = await panelStorageUsedAndFree(
          20_000_000_000,
          700_000_000
        );
        const line = String(getByText(/^settings\.storageUsedAndFree\|/).props.children);
        // 300 MB library plus 700 MB of copies, the figure the settings hub reads,
        // as a floor because no tile store has answered.
        expect(line).toContain('used=settings.sizeAtLeast|size=1.0 GB');
        const labels = getAllByTestId('storage-legend-label').map((n) => String(n.props.children));
        expect(labels.some((l) => l.includes('settings.storageBackups'))).toBe(true);
      });

      it('prints the app total the settings hub reads, with the rest of it in Other', async () => {
        const { getByText, getAllByTestId } = render(
          <StorageStatsPanel {...baseProps} appStorageBytes={43_100_000} />
        );
        const line = String(getByText(/^settings\.storageUsedAndFree\|/).props.children);
        expect(line).toContain(`used=${formatFileSize(43_100_000)}|`);
        const labels = getAllByTestId('storage-legend-label').map((n) =>
          (n.props.children as unknown[]).join('')
        );
        expect(labels).toContain(`settings.storageOther ${formatFileSize(31_100_000)}`);
      });
    });

    /**
     * Scenario: the library counts were three tiles above the storage answer,
     * the route and section ones printing '-' with matching off, and a date
     * range and a sync row beneath them.
     *
     * Expected behaviour: one caption under the storage total names the
     * activities, then the routes and sections while matching is on, then the
     * range when there is one. Matching off leaves the routes and sections out.
     */

    describe('the phone caption', () => {
      /**
       * Scenario: the device bar sits under a caption that once printed Veloq's
       * data beside the free space and named no total, so the bar read as Veloq
       * filling the device.
       *
       * Expected behaviour: with the phone's capacity read, one line names
       * Veloq's share of it, the capacity and the free space. Without a capacity
       * the line is the used-and-free one and no device bar is drawn.
       */
      it('names Veloq, the phone capacity and the free space in one line', async () => {
        const capacity = 16_000_000_000;
        const { getByText } = render(
          <StorageStatsPanel {...baseProps} deviceCapacity={capacity} />
        );
        const line = String(getByText(/^settings\.storageDeviceShare\|/).props.children);
        // The stores the bar sums: routes, heatmap, vector, ground and previews.
        const app = 100 + 2_000_000 + 4_000_000 + 2_000_000 + 4_000_000;
        expect(line).toContain(`app=${formatFileSize(app)}|`);
        expect(line).toContain(`capacity=${formatFileSize(capacity)}|`);
        expect(line).toContain(`share=${formatPercent((app / capacity) * 100, 2)}|`);
        expect(line).toContain(`free=${formatFileSize(4_000_000_000)}`);
      });
    });

    describe('the screen lock line', () => {
      beforeAll(() => {
        useVariant('react-i18next', 1);
      });

      it('says the phone has no screen lock when its enrolled level is none', async () => {
        const { SecurityLevel } = jest.requireActual('expo-local-authentication');
        jest.mocked(getEnrolledLevelAsync).mockResolvedValue(SecurityLevel.NONE);
        const { findByText } = render(<StorageStatsPanel {...baseProps} />);
        expect(await findByText('settings.storageDeviceNoLock')).toBeTruthy();
      });

      it('says the screen lock protects the library when one is set', async () => {
        const { SecurityLevel } = jest.requireActual('expo-local-authentication');
        jest.mocked(getEnrolledLevelAsync).mockResolvedValue(SecurityLevel.SECRET);
        const { findByText, queryByText } = render(<StorageStatsPanel {...baseProps} />);
        expect(await findByText('settings.storageDeviceLock')).toBeTruthy();
        expect(queryByText('settings.storageDeviceNoLock')).toBeNull();
      });

      it('shows neither line when the lock cannot be read', async () => {
        jest.mocked(getEnrolledLevelAsync).mockClear();
        jest.mocked(getEnrolledLevelAsync).mockRejectedValue(new Error('probe failed'));
        const { queryByText } = render(<StorageStatsPanel {...baseProps} />);
        await act(async () => {});
        expect(getEnrolledLevelAsync).toHaveBeenCalledTimes(1);
        expect(queryByText('settings.storageDeviceLock')).toBeNull();
        expect(queryByText('settings.storageDeviceNoLock')).toBeNull();
      });
    });

    /**
     * Scenario: the counts moved into a caption, which is text, so Storage no
     * longer opened the Routes and Sections lists.
     *
     * Expected behaviour: each count is a row that opens its list and says its
     * count. With matching off it is disabled and says why.
     */
    describe('the route and section count rows', () => {
      beforeAll(() => {
        useVariant('react-i18next', 1);
      });

      it.each([
        ['settings.routesCount', ROUTES_LIST_ROUTE, 2],
        ['settings.sectionsCount', SECTIONS_LIST_ROUTE, 3],
      ])('%s opens its list when pressed', async (key, route, count) => {
        jest.mocked(navigateTab).mockClear();
        const { getByTestId } = await panelStorageUsedAndFree(null);
        const row = getByTestId(`storage-count-${key}`);

        expect(row.props.accessibilityLabel).toBe(`${key}, ${count}`);
        fireEvent.press(row);

        expect(navigateTab).toHaveBeenCalledWith(route);
      });
    });
  });
  describe('tileCacheBudgetRow', () => {
    beforeAll(() => {
      useVariant('react-i18next', 3);
      useVariant('@/shared/app/navigation', 1);
      useVariant('@/features/maps/lib/storage/tileCacheSettings', 1);
      useVariant('expo-router', 1);
    });

    /**
     * Scenario: the tile budget is the one storage control the athlete has, and it
     * was a tap that cycled four values in a fixed order. Four rungs on a tap is a
     * guessing game: to reach 400 MB from 50 you tap three times past two values
     * you did not want, and nothing on screen says what the rungs are.
     *
     * Expected behaviour: the row opens a picker showing every choice with the
     * current one marked, says what raising it buys, and draws what the store holds
     * against the budget with the device's free space beside it, so the athlete
     * sees both what Veloq keeps and what raising the limit would cost.
     */

    // The maps barrel reaches the engine binding, which registers a TurboModule at
    // import time, so the graph this renders cannot load without the stub.

    describe('the tile budget row', () => {
      beforeEach(() => {
        mockSetBudgetMb.mockClear();
        mockPush.mockClear();
        mockBack.mockClear();
        delete mockParams.request;
        mockBudget.mb = 50;
      });

      it('opens the budget sheet with the current value rather than cycling it', async () => {
        const view = await renderPanel();
        void fireEvent.press(view.getByTestId('settings-tile-cache-limit'));
        expect(mockPush.mock.calls.at(-1)[0].pathname).toBe('sheets/tile-cache-budget');
        expect(mockSetBudgetMb).not.toHaveBeenCalled();
      });

      it('applies the value returned through the sheet channel', async () => {
        const view = await renderPanel();
        void fireEvent.press(view.getByTestId('settings-tile-cache-limit'));
        await answerSheet(mockPush, mockParams, 400);
        await waitFor(() => expect(mockSetBudgetMb).toHaveBeenCalledWith(400));
      });

      it('leaves the budget alone when the sheet is dismissed', async () => {
        const view = await renderPanel();
        void fireEvent.press(view.getByTestId('settings-tile-cache-limit'));
        await answerSheet(mockPush, mockParams, null);
        await act(async () => {});
        expect(mockSetBudgetMb).not.toHaveBeenCalled();
      });

      it('reports the new limit as applied only once the store has taken it', async () => {
        let takeLimit: () => void = () => {};
        mockSetBudgetMb.mockReturnValueOnce(new Promise<void>((resolve) => (takeLimit = resolve)));
        const onBudgetApplied = jest.fn();
        const view = await render(
          <StorageStatsPanel {...baseProps} onBudgetApplied={onBudgetApplied} />
        );
        void fireEvent.press(view.getByTestId('settings-tile-cache-limit'));

        await answerSheet(mockPush, mockParams, 50);
        expect(onBudgetApplied).not.toHaveBeenCalled();

        takeLimit();
        await waitFor(() => expect(onBudgetApplied).toHaveBeenCalledTimes(1));
      });

      it('draws the limit as a row at least the platform tap target tall', () => {
        const view = renderPanel();
        const style = StyleSheet.flatten(view.getByTestId('settings-tile-cache-limit').props.style);

        expect(style.minHeight).toBeGreaterThanOrEqual(44);
      });
    });
  });
});
