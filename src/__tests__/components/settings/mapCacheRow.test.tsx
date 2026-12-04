/**
 * Scenario: the cache screen printed the map cache as a total row and again as
 * legend segments, so one figure read under two names. The row is gone, and the
 * legend owns each store's size.
 *
 * Expected behaviour: the clear sits beside the legend while a store holds
 * something, and the used figure is a floor while a store has not answered.
 */

import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import { StorageStatsPanel } from '@/features/settings/components/StorageStatsPanel';
import { mapCacheTotal } from '@/features/settings/lib/mapCacheTotal';
import { formatFileSize } from '@/shared/format/format';

// The maps barrel reaches the engine binding, which registers a TurboModule at
// import time, so the graph this renders cannot load without the stub.
jest.mock('veloqrs', () => require('../../__shared__/veloqrsStub'));
jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({
    t: (key: string, vars?: Record<string, unknown>) =>
      vars
        ? `${key}|${Object.entries(vars)
            .map(([k, v]) => `${k}=${v}`)
            .join('|')}`
        : key,
  }),
}));

jest.mock('@/shared/app/navigation', () => ({ navigateTo: jest.fn() }));

jest.mock('@/features/maps/lib/storage/tileCacheSettings', () => ({
  useTileCacheSettings: (pick: (s: { budgetMb: number; setBudgetMb: () => void }) => unknown) =>
    pick({ budgetMb: 200, setBudgetMb: jest.fn() }),
}));

jest.mock('@/features/settings/components/StreamHistoryRow', () => ({
  StreamHistoryRow: () => null,
}));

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
    routesSize: 100,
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
    expect(getByText(/^settings\.storageUsedAndFree\|used=settings\.sizeAtLeast\|/)).toBeTruthy();
  });

  it('prints a plain used figure once every store has answered', () => {
    const { getByText } = renderPanel({
      terrainCacheSize: 15_400_000,
      heatmapCacheSize: 0,
      basemapTiles: { totalBytes: 0, vectorBytes: 0 },
    });
    const used = formatFileSize(baseProps.routesSize + 15_400_000);
    expect(
      getByText(`settings.storageUsedAndFree|used=${used}|free=${formatFileSize(1000)}`)
    ).toBeTruthy();
  });

  it('offers the map cache clear beside the legend while a store holds something', () => {
    const { getByText, onClearMapCache } = renderPanel({
      terrainCacheSize: 15_400_000,
      heatmapCacheSize: 0,
      basemapTiles: { totalBytes: 0, vectorBytes: 0 },
    });
    fireEvent.press(getByText('settings.clearCache'));
    expect(onClearMapCache).toHaveBeenCalledTimes(1);
  });

  it('offers no clear while the map cache is empty', () => {
    const { queryByText } = renderPanel({
      terrainCacheSize: 0,
      heatmapCacheSize: 0,
      basemapTiles: { totalBytes: 0, vectorBytes: 0 },
    });
    expect(queryByText('settings.clearCache')).toBeNull();
  });
});
