import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';

import type { FfiCatalogueEmptyReason, GroupWithPolyline } from 'veloqrs';

import { RoutesList } from '@/features/routes/components/RoutesList';

jest.mock('react-i18next', () => require('../__shared__/i18nMock').keysWithValues());
jest.mock('@/shared/app', () => ({
  useTheme: () => ({ isDark: false, colors: require('@/theme').colors }),
  useMetricSystem: () => true,
}));
jest.mock('@/shared/app/useCacheDays', () => ({ useCacheDays: () => 30 }));
jest.mock('@/features/routes/components/DataRangeFooter', () => ({
  DataRangeFooter: () => null,
}));
jest.mock('@/features/routes/hooks/useEngine', () => ({}));

describe('RoutesList with an empty page', () => {
  const noneFound = {
    tag: 'NoneFound',
    inner: { minActivities: 2 },
  } as unknown as FfiCatalogueEmptyReason;

  function renderList(props: {
    searchQuery: string;
    totalGroupCount: number;
    emptyReason?: FfiCatalogueEmptyReason;
    sportType?: string;
    onClearFilters?: () => void;
  }) {
    return render(
      <RoutesList
        onRefresh={jest.fn()}
        batchGroups={[]}
        sortOption="activities"
        onSortChange={jest.fn()}
        onSearchChange={jest.fn()}
        onSportChange={jest.fn()}
        onClearFilters={jest.fn()}
        shownGroupCount={0}
        {...props}
      />
    );
  }

  vaultIt(
    'keeps the search box and says nothing matched when a search finds no routes',
    async () => {
      await renderList({ searchQuery: 'zzz', totalGroupCount: 42 });
      expect(screen.getByPlaceholderText('routes.searchRoutes')).toBeTruthy();
      expect(screen.getByTestId('empty-state-title').props.children).toMatch(
        /^routes\.noRoutesFor:.*common\.quoted.*zzz/
      );
      expect(screen.queryByText('routes.routesWithTwoPlus')).toBeNull();
      expect(screen.queryByText('routes.noRoutesYet')).toBeNull();
    }
  );

  it('names the sport that emptied the list and clears every filter in one tap', async () => {
    const onClearFilters = jest.fn();
    await renderList({ searchQuery: '', sportType: 'Swim', totalGroupCount: 42, onClearFilters });
    expect(screen.getByText(/^routes\.noRoutesFor:.*activityTypes\.Swim/)).toBeTruthy();

    await fireEvent.press(screen.getByTestId('routes-clear-filters'));
    expect(onClearFilters).toHaveBeenCalledTimes(1);
  });

  vaultIt('clears the search from the empty result', async () => {
    const onSearchChange = jest.fn();
    await render(
      <RoutesList
        onRefresh={jest.fn()}
        batchGroups={[]}
        sortOption="activities"
        onSortChange={jest.fn()}
        onSearchChange={onSearchChange}
        searchQuery="zzz"
        totalGroupCount={42}
        shownGroupCount={0}
      />
    );
    await fireEvent.press(screen.getByLabelText('common.clearSearch'));
    expect(onSearchChange).toHaveBeenCalledWith('');
  });

  vaultIt('reads No routes yet and shows no search box when the library has none', async () => {
    await renderList({ searchQuery: '', totalGroupCount: 0, emptyReason: noneFound });
    expect(screen.getByText('routes.noRoutesYet')).toBeTruthy();
    expect(screen.getByTestId('empty-state-title')).toBeTruthy();
    expect(screen.queryByPlaceholderText('routes.searchRoutes')).toBeNull();
    expect(screen.queryByTestId('routes-clear-filters')).toBeNull();
  });

  it('names the engine refusal and retries in place when the page read failed', async () => {
    const onRetry = jest.fn();
    await render(
      <RoutesList
        onRefresh={jest.fn()}
        batchGroups={[]}
        sortOption="activities"
        onSortChange={jest.fn()}
        onSearchChange={jest.fn()}
        searchQuery=""
        totalGroupCount={0}
        shownGroupCount={0}
        loadError={{ tag: 'Busy', message: 'a job is running' }}
        onRetry={onRetry}
      />
    );
    expect(screen.getByText('engine.failure.busy')).toBeTruthy();
    expect(screen.queryByText('emptyState.error.description')).toBeNull();
    await fireEvent.press(screen.getByText('common.retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});

describe('RoutesList nearby distance', () => {
  /**
   * Scenario: the engine orders the Routes list by distance from the athlete and
   * returns that distance on each row.
   *
   * Expected behaviour: a row prints the engine's figure, and a row the engine
   * measured nothing for prints no distance. The list measures nothing itself.
   */
  function group(id: string, nearbyDistanceMeters: number | undefined): GroupWithPolyline {
    return {
      groupId: id,
      representativeId: `${id}-rep`,
      activityCount: 3,
      customName: `Quarry ${id}`,
      bounds: { minLat: 10, maxLat: 12, minLng: 10, maxLng: 12 },
      distanceMeters: 8000,
      encodedPolyline: new Uint8Array(),
      sportTypes: ['Ride'],
      bestTime: undefined,
      nearbyDistanceMeters,
    } as unknown as GroupWithPolyline;
  }

  it('prints the distance the engine returned with the row', async () => {
    await render(
      <RoutesList
        onRefresh={jest.fn()}
        batchGroups={[group('a', 4200), group('b', undefined)]}
        sortOption="nearby"
        onSortChange={jest.fn()}
        onSearchChange={jest.fn()}
        onSportChange={jest.fn()}
        onClearFilters={jest.fn()}
        searchQuery=""
        totalGroupCount={2}
        shownGroupCount={2}
      />
    );
    const label = (id: string) =>
      screen.getByTestId(`route-row-${id}-touch`).props.accessibilityLabel as string;
    expect(label('a')).toContain('4.2');
    expect(label('b')).not.toContain('4.2');
  });
});
