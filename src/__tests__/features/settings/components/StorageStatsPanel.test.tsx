import React from 'react';
import { fireEvent, render, act, waitFor, screen } from '@testing-library/react-native';
import { StorageStatsPanel } from '@/features/settings/components/StorageStatsPanel';
import { mapCacheTotal } from '@/features/settings/lib/mapCacheTotal';
import { libraryCaption } from '@/features/settings/lib/libraryCaption';
import { createInstance, type TFunction } from 'i18next';
import { formatFileSize } from '@/shared/format/format';
import { formatPercent } from '@/shared/format/number';
import { StyleSheet } from 'react-native';
import type { ReactTestInstance } from 'react-test-renderer';
import { storagePalette, darkColors, spacing, themePalette } from '@/theme';
import { ROUTES_LIST_ROUTE, SECTIONS_LIST_ROUTE } from '@/features/settings/lib/insightsListRoutes';
import { navigateTo } from '@/shared/app/navigation';
import { answerSheet } from '@/__tests__/__shared__/answerSheet';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import * as fs from 'fs';
import * as path from 'path';
import { resolvedLocale } from '@/__tests__/i18n/resolvedLocale';
import { SyncRangePanel } from '@/features/settings/components/SyncRangePanel';
import { contrastRatio } from '@/__tests__/__shared__/contrast';

jest.mock('veloqrs', () => require('@/__tests__/__shared__/veloqrsStub'));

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
    () => ({ navigateTo: jest.fn() }),
    () => ({
      navigateTo: jest.fn(),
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

const LOCALES_DIR = path.join(__dirname, '../../../../i18n/locales');

const SEGMENT_KEYS = [
  'storageOriginals',
  'storageWorkingData',
  'storageMapCache',
  'storageLayersNote',
  'storageHeatmap',
  'storageVector',
  'storageGround',
  'storagePreviews',
  'storageBackups',
  'storageOther',
] as const;

function fullPanel(athleteFilesSize = 4_000_000) {
  return render(
    <StorageStatsPanel
      isDark={false}
      totalActivities={10}
      routeGroupCount={2}
      totalSections={3}
      routeMatchingEnabled
      dateRangeText="range"
      lastSync={null}
      onClearMapCache={jest.fn()}
      originalFilesBytes={0}
      workingDataBytes={1_000_000}
      terrainCacheSize={2_000_000}
      heatmapCacheSize={3_000_000}
      basemapTiles={{ totalBytes: 5_000_000, vectorBytes: 3_000_000 }}
      athleteFilesSize={athleteFilesSize}
      freeStorage={5_000_000}
    />
  );
}

const AA_MARK = 3;

const DARK_GROUNDS = [darkColors.surfacePage, darkColors.surface, darkColors.surfaceRaised];

function expectDarkMark(colour: unknown) {
  expect(colour).toBe(darkColors.actionPrimary);
  for (const ground of DARK_GROUNDS) {
    expect(contrastRatio(colour as string, ground)).toBeGreaterThanOrEqual(AA_MARK);
  }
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
      vaultIt.each([false, true])(
        'draws each segment and its key dot in the category hue, dark %s',
        async (isDark) => {
          const { getAllByTestId } = await panel(isDark);
          const hues = storagePalette[isDark ? 'dark' : 'light'];
          const labelKeys = [
            'settings.storageHeatmap',
            'settings.storageGround',
            'settings.storageBackups',
            'settings.storageVector',
            'settings.storagePreviews',
            'settings.storageWorkingData',
          ] as const;
          const expected = labelKeys.map((key) => hues[key].toUpperCase());
          expect(getAllByTestId('storage-bar-segment').map(fill)).toEqual(expected);
          expect(getAllByTestId('storage-legend-dot').map(fill)).toEqual(expected);
        }
      );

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

      vaultIt('shows no original files row when the library keeps none', async () => {
        const { getAllByTestId } = await render(
          <StorageStatsPanel {...baseProps} originalFilesBytes={0} workingDataBytes={25_000_000} />
        );
        const rows = getAllByTestId('storage-legend-label').map((n) =>
          (n.props.children as unknown[]).join('')
        );
        expect(rows.some((row) => row.includes('storageOriginals'))).toBe(false);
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

      vaultIt('draws Veloq at least a spacing step wide', async () => {
        const { getAllByTestId } = await panel(false);
        const [veloq] = getAllByTestId('storage-device-segment');
        expect(StyleSheet.flatten(veloq.props.style).minWidth).toBe(spacing.xxs);
      });

      vaultIt('draws no other-use segment when the phone holds none', async () => {
        const { getAllByTestId } = await panel(false, 128_000_000_000 - 21_000_000);
        expect(getAllByTestId('storage-device-segment')).toHaveLength(1);
      });

      it('states the database size once, as its legend segment', async () => {
        const view = await panel(false, null, 300_000_000);
        const printed = JSON.stringify(view.toJSON()).split(`"${formatFileSize(300_000_000)}"`);
        expect(printed).toHaveLength(2);
      });

      vaultIt('draws no device bar while the free space is unknown', async () => {
        const { queryByTestId } = await panel(false, null);
        expect(queryByTestId('storage-device-usage')).toBeNull();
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

      vaultIt('draws no line without a free-space reading', async () => {
        const { queryByText } = await panelStorageUsedAndFree(null);
        expect(queryByText(/storageUsed/)).toBeNull();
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

      vaultIt('draws no backups segment when there are none', async () => {
        const { getAllByTestId } = await panelStorageUsedAndFree(20_000_000_000, 0);
        const labels = getAllByTestId('storage-legend-label').map((n) => String(n.props.children));
        expect(labels.some((l) => l.includes('settings.storageBackups'))).toBe(false);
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

      vaultIt('prints a share under a hundredth of a percent as a bound', () => {
        const { getByText } = render(
          <StorageStatsPanel {...baseProps} deviceCapacity={10_000_000_000_000} />
        );
        const line = String(getByText(/^settings\.storageDeviceShare\|/).props.children);
        const bound = formatPercent(0.01, 2);
        expect(line).toContain(`share=settings.storageShareBelow|percent=${bound}`);
      });

      vaultIt('keeps the used-and-free line and no device bar without a capacity', () => {
        const { getByText, queryByTestId } = render(
          <StorageStatsPanel {...baseProps} deviceCapacity={null} />
        );
        expect(getByText(/^settings\.storageUsedAndFree\|/)).toBeTruthy();
        expect(queryByTestId('storage-device-usage')).toBeNull();
      });
    });

    describe('the library caption', () => {
      vaultIt('leaves the route and section counts out while matching is off', async () => {
        const { getByTestId } = await panelStorageUsedAndFree(null, 0, false);
        const caption = String(getByTestId('settings-library-caption').props.children);

        expect(caption).toContain('stats.activitiesCount|count=10');
        expect(caption).not.toContain('trainingScreen.routesListCount');
        expect(caption).not.toContain('sections.summaryTotal');
      });

      vaultIt('keeps the route and section counts out of the caption', async () => {
        const { getByTestId } = await panelStorageUsedAndFree(null);
        const caption = String(getByTestId('settings-library-caption').props.children);

        expect(caption).not.toContain('trainingScreen.routesListCount');
        expect(caption).not.toContain('sections.summaryTotal');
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
        jest.mocked(navigateTo).mockClear();
        const { getByTestId } = await panelStorageUsedAndFree(null);
        const row = getByTestId(`storage-count-${key}`);

        expect(row.props.accessibilityLabel).toBe(`${key}, ${count}`);
        fireEvent.press(row);

        expect(navigateTo).toHaveBeenCalledWith(route);
      });

      vaultIt.each(['settings.routesCount', 'settings.sectionsCount'])(
        'disables %s and says why while matching is off',
        async (key) => {
          jest.mocked(navigateTo).mockClear();
          const { getByTestId } = await panelStorageUsedAndFree(null, 0, false);
          const row = getByTestId(`storage-count-${key}`);

          expect(row.props.accessibilityState).toMatchObject({ disabled: true });
          expect(row.props.accessibilityLabel).toBe(`${key}, settings.routeMatchingOff`);
          fireEvent.press(row);
          expect(navigateTo).not.toHaveBeenCalled();
        }
      );
    });

    describe('the rows that moved under the caption', () => {
      beforeAll(() => {
        useVariant('react-i18next', 1);
      });

      vaultIt('draws no Last synced row while no sync has a time', () => {
        const view = renderPanel();

        expect(view.queryByText('settings.lastSynced')).toBeNull();
      });

      vaultIt('draws the Last synced row once a sync has a time', () => {
        const view = render(<StorageStatsPanel {...baseProps} lastSync="2026-12-04T10:00:00Z" />);

        expect(view.getByText('settings.lastSynced')).toBeTruthy();
      });

      vaultIt('draws no date range row and no count tiles', () => {
        const view = renderPanel();

        expect(view.queryByText('settings.dateRange')).toBeNull();
        expect(view.queryByTestId('storage-stat-settings.routesCount')).toBeNull();
        expect(view.queryByTestId('storage-stat-settings.sectionsCount')).toBeNull();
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

      vaultIt('says what raising the limit buys', async () => {
        const view = await renderPanel();

        expect(view.getByTestId('settings-tile-cache-subtitle').props.children).toBe(
          'settings.tileCacheLimitHint'
        );
      });

      vaultIt('draws what the store holds against the budget', async () => {
        const view = await renderPanel();
        const used = view.getByTestId('settings-tile-cache-used');

        // 12 MB held against a 50 MB budget.
        expect(used.props.children).toBe('settings.tileCacheUsedOfBudget');
      });

      vaultIt('states the free space once, in the breakdown line', async () => {
        const view = await renderPanel();

        expect(view.getAllByText('settings.storageUsedAndFree')).toHaveLength(1);
        expect(view.queryByTestId('settings-tile-cache-free')).toBeNull();
      });

      vaultIt('does not claim a usage figure while a store has not answered', async () => {
        const view = await render(<StorageStatsPanel {...baseProps} basemapTiles={null} />);

        expect(view.getByTestId('settings-tile-cache-used').props.children).toBe(
          'settings.tileCacheUsedOfBudgetAtLeast'
        );
      });
    });

    describe('the limit bar in the category hues', () => {
      beforeEach(() => {
        mockBudget.mb = 80;
      });

      /**
       * Scenario: the limit bar drew every tile byte as one blue fill, while the
       * breakdown above draws the same bytes as Vector and Ground in their hues.
       *
       * Expected behaviour: the limit bar draws Vector then Ground in their category
       * hues at their share of the limit, the unfilled rest is the track, and a store
       * over the limit ends at the bar's full width.
       */

      vaultIt('draws the vector and ground tiles in their category hues', () => {
        const view = render(
          <StorageStatsPanel
            {...baseProps}
            basemapTiles={{ totalBytes: 40_000_000, vectorBytes: 30_000_000 }}
          />
        );

        const parts = view.getAllByTestId('settings-tile-cache-part');
        expect(parts.map(fill)).toEqual([
          storagePalette.light['settings.storageVector'].toUpperCase(),
          storagePalette.light['settings.storageGround'].toUpperCase(),
        ]);
        expect(parts.map((p) => StyleSheet.flatten(p.props.style).width)).toEqual([
          '37.5%',
          '12.5%',
        ]);
      });

      vaultIt('reads as a progress bar of the used tiles against the limit', () => {
        const view = render(
          <StorageStatsPanel
            {...baseProps}
            basemapTiles={{ totalBytes: 40_000_000, vectorBytes: 30_000_000 }}
          />
        );

        const bar = view.getByTestId('settings-tile-cache-bar');
        expect(bar.props.accessibilityRole).toBe('progressbar');
        expect(bar.props.accessibilityLabel).toBe('settings.tileCacheLimit');
        expect(bar.props.accessibilityValue).toEqual({ min: 0, max: 80_000_000, now: 40_000_000 });
      });

      vaultIt('draws the track alone while the store holds nothing', () => {
        const view = render(
          <StorageStatsPanel {...baseProps} basemapTiles={{ totalBytes: 0, vectorBytes: 0 }} />
        );

        expect(view.getByTestId('settings-tile-cache-bar')).toBeTruthy();
        expect(view.queryAllByTestId('settings-tile-cache-part')).toHaveLength(0);
      });

      vaultIt('ends the parts at the bar width when the store is over the limit', () => {
        const view = render(
          <StorageStatsPanel
            {...baseProps}
            basemapTiles={{ totalBytes: 100_000_000, vectorBytes: 60_000_000 }}
          />
        );

        const parts = view.getAllByTestId('settings-tile-cache-part');
        expect(parts.map((p) => StyleSheet.flatten(p.props.style).width)).toEqual(['75%', '25%']);
      });
    });

    describe('what a screen reader hears in the storage stats', () => {
      beforeEach(() => {
        mockBudget.mb = 50;
      });

      vaultIt('speaks the tile limit by name with the size it draws, and never the chevron', () => {
        const view = renderPanel();

        const label: string = view.getByTestId('settings-tile-cache-limit').props
          .accessibilityLabel;
        expect(label).toBe(`settings.tileCacheLimit, ${formatFileSize(50_000_000)}`);
        expect(label).not.toContain('›');
      });
    });
  });
});

vaultDescribe('StorageStatsPanel', () => {
  beforeAll(() => {
    useVariant('react-i18next', 4);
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

  describe('storageLegendStrings', () => {
    beforeAll(() => {
      useVariant('react-i18next', 4);
      useVariant('@/shared/app/navigation', 0);
      useVariant('@/features/maps/lib/storage/tileCacheSettings', 0);
      useVariant('@/shared/app', 0);
      useVariant('@/shared/app/useCacheDays', 0);
      useVariant('expo-router', 0);
      useVariant('@/features/maps', 0);
      useVariant('@/features/activity/hooks', 0);
      useVariant('@/shared/app/useOldestActivityDate', 0);
      useVariant('@/features/settings/hooks/useHistoryRangeEstimate', 0);
      useVariant('@/shared/app/SyncDateRangeStore', 0);
      useVariant('@/shared/native/useSyncStatus', 0);
    });

    /**
     * Scenario: the storage bar's legend named its segments with literals, so the
     * one chart on the cache screen read `3D previews` in every locale while every
     * label around it was translated.
     *
     * Expected behaviour: every segment name is a key, and a literal reaching the
     * legend fails here rather than on a device in Japanese.
     */

    // The maps barrel reaches the engine binding, which registers a TurboModule at
    // import time, so the graph this renders cannot load without the stub.

    describe('the storage legend', () => {
      it('names every segment through a key', async () => {
        const { getAllByTestId } = await fullPanel();
        const names = getAllByTestId('storage-legend-label').map((n) =>
          String(n.props.children[0])
        );
        expect(names).toHaveLength(6);
        for (const name of names) {
          expect(name).toMatch(/^t\(settings\./);
        }
      });

      it('draws a segment for every store that holds something, largest first', async () => {
        const { getAllByTestId } = await fullPanel(0);
        const names = getAllByTestId('storage-legend-label').map((n) =>
          String(n.props.children[0])
        );
        expect(names).toEqual(
          [
            'storageHeatmap',
            'storageVector',
            'storageGround',
            'storagePreviews',
            'storageWorkingData',
          ].map((key) => `t(settings.${key})`)
        );
      });

      // Every other locale is held to the reference one in translations.test.ts,
      // key for key and leaf for leaf.
      vaultIt('names every segment in the reference locale', () => {
        const settings = JSON.parse(
          fs.readFileSync(path.join(LOCALES_DIR, 'en-GB.json'), 'utf-8')
        ).settings;
        for (const name of SEGMENT_KEYS.map((key) => settings[key])) {
          expect(typeof name).toBe('string');
          expect(name.length).toBeGreaterThan(0);
        }
      });

      vaultIt('leaves no locale with the whole legend in English', () => {
        const locales = fs.readdirSync(LOCALES_DIR).filter((f) => f.endsWith('.json'));
        const english = resolvedLocale('en-AU').settings;
        for (const file of locales.filter((f) => !f.startsWith('en-'))) {
          const settings = resolvedLocale(file.replace('.json', '')).settings;
          // Individual names are compared as a set, not one by one: `Database` and
          // `Heatmap` are the real words in Danish, Dutch and Italian, so a
          // per-key comparison flags a correct translation. A locale whose whole
          // legend equals the English one has translated none of it, which is the
          // defect this file exists for.
          expect(SEGMENT_KEYS.map((key) => settings[key])).not.toEqual(
            SEGMENT_KEYS.map((key) => english[key])
          );
        }
      });
    });
  });

  describe('darkPrimaryReads', () => {
    beforeAll(() => {
      useVariant('react-i18next', 5);
      useVariant('@/shared/app/navigation', 2);
      useVariant('@/features/maps/lib/storage/tileCacheSettings', 2);
      useVariant('@/shared/app', 1);
      useVariant('@/shared/app/useCacheDays', 1);
      useVariant('expo-router', 2);
      useVariant('@/features/maps', 1);
      useVariant('@/features/activity/hooks', 1);
      useVariant('@/shared/app/useOldestActivityDate', 1);
      useVariant('@/features/settings/hooks/useHistoryRangeEstimate', 1);
      useVariant('@/shared/app/SyncDateRangeStore', 1);
      useVariant('@/shared/native/useSyncStatus', 1);
    });

    /**
     * Scenario: the history sync progress bar draws the primary as a mark on a dark
     * card. It read `colors.primary`, which is the light theme's primary, so the
     * dark theme drew the light value. The tile budget bar in storage settings
     * draws its parts in the storage category hues instead, checked here as marks.
     *
     * Expected behaviour: in the dark theme each mark is its dark value, and that
     * holds the 3:1 a mark owes against every dark card it sits on.
     */

    /** WCAG 2.2 AA for a graphical object the athlete needs to read the screen. */

    /** Every dark ground a settings card sits on. */

    describe('the primary drawn as a mark in the dark theme', () => {
      it('draws the tile budget parts in the dark category hues', async () => {
        await render(
          <StorageStatsPanel
            isDark
            totalActivities={10}
            routeGroupCount={2}
            totalSections={3}
            routeMatchingEnabled
            dateRangeText="range"
            lastSync={null}
            onClearMapCache={jest.fn()}
            originalFilesBytes={0}
            workingDataBytes={100}
            athleteFilesSize={0}
            freeStorage={4_000_000_000}
            terrainCacheSize={4_000_000}
            heatmapCacheSize={2_000_000}
            basemapTiles={{ totalBytes: 6_000_000, vectorBytes: 4_000_000 }}
          />
        );

        const hues = storagePalette.dark;
        const parts = screen.getAllByTestId('settings-tile-cache-part');
        expect(parts.map(fill)).toEqual([
          hues['settings.storageVector'].toUpperCase(),
          hues['settings.storageGround'].toUpperCase(),
        ]);
        for (const part of parts) {
          const colour = StyleSheet.flatten(part.props.style).backgroundColor as string;
          for (const ground of DARK_GROUNDS) {
            expect(contrastRatio(colour, ground)).toBeGreaterThanOrEqual(AA_MARK);
          }
        }
      });

      it('fills the history sync progress bar with the dark primary', async () => {
        await render(<SyncRangePanel />);

        const fill = screen.getByTestId('settings-sync-range-progress-fill');
        expectDarkMark(StyleSheet.flatten(fill.props.style).backgroundColor);
      });
    });
  });
});

vaultDescribe('libraryCaption', () => {
  async function englishT(): Promise<TFunction> {
    const instance = createInstance();
    await instance.init({
      lng: 'en-GB',
      resources: { 'en-GB': { translation: resolvedLocale('en-GB') } },
      interpolation: { escapeValue: false },
    });
    return instance.t.bind(instance);
  }

  /**
   * Scenario: the caption under the storage total reads the library's counts
   * and its range as one line, for a library of 80 activities, 9 routes and 52 sections.
   *
   * Expected behaviour: routes and sections join the activities while matching
   * is on, leave with it while off, and the range follows after a dot when
   * there is one. A count of one takes the singular.
   */

  it('reads the counts and the range as one line', async () => {
    const t = await englishT();

    expect(
      libraryCaption(t, { activities: 80, routes: 9, sections: 52 }, '6 Dec 2025 to 4 Dec 2026')
    ).toBe('80 activities, 9 routes, 52 sections · 6 Dec 2025 to 4 Dec 2026');
  });

  it('leaves the routes and sections out while route matching is off', async () => {
    const t = await englishT();

    expect(
      libraryCaption(
        t,
        { activities: 80, routes: null, sections: null },
        '6 Dec 2025 to 4 Dec 2026'
      )
    ).toBe('80 activities · 6 Dec 2025 to 4 Dec 2026');
  });

  it('leaves the range out when the library has none', async () => {
    const t = await englishT();

    expect(libraryCaption(t, { activities: 80, routes: 9, sections: 52 }, null)).toBe(
      '80 activities, 9 routes, 52 sections'
    );
  });

  it('takes the singular for a count of one', async () => {
    const t = await englishT();

    expect(libraryCaption(t, { activities: 1, routes: 1, sections: 1 }, null)).toBe(
      '1 activity, 1 route, 1 section'
    );
  });

  it('states a zero count as a reading', async () => {
    const t = await englishT();

    expect(libraryCaption(t, { activities: 0, routes: 0, sections: 0 }, null)).toBe(
      '0 activities, 0 routes, 0 sections'
    );
  });
});
