/**
 * Scenario: the engine orders the Routes list by distance from the athlete and
 * returns that distance on each row.
 *
 * Expected behaviour: a row prints the engine's figure, and a row the engine
 * measured nothing for prints no distance. The list measures nothing itself.
 */
import React from 'react';
import { render, screen } from '@testing-library/react-native';

import type { GroupWithPolyline } from 'veloqrs';

import { RoutesList } from '@/features/routes/components/RoutesList';

jest.mock('veloqrs', () => require('../__shared__/veloqrsStub').withOverrides());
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

describe('RoutesList nearby distance', () => {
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
