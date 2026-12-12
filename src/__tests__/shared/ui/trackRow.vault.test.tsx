/**
 * Scenario: a section and a route are listed on their tabs, once with the
 * athlete's position known and once without it.
 *
 * Expected behaviour: both rows draw through the one track row, print their
 * count once, in the count badge, and carry the distance-from-you tag only
 * when the distance is known.
 */
import React from 'react';
import { render, screen } from '@testing-library/react-native';

import { RouteRow } from '@/features/routes/components/RouteRow';
import { SectionRow } from '@/features/routes/components/SectionRow';
import { TrackRow } from '@/shared/ui/TrackRow';
import type { FrequentSection, RouteGroup } from '@/types';

jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysOnly());
jest.mock('@/shared/app', () => ({
  useTheme: () => ({ isDark: false }),
  useMetricSystem: () => true,
}));
jest.mock('@/features/routes/hooks/useEngine', () => ({}));

const ROUTE = {
  id: 'r_lantern',
  name: 'Lantern quay loop',
  type: 'Ride',
  activityCount: 17,
  activityIds: [],
  signature: null,
  sportTypes: ['Ride'],
  distance: 12000,
} as RouteGroup;

const SECTION: FrequentSection = {
  id: 's_kiln',
  sectionType: 'auto',
  sportTypes: ['Ride'],
  polyline: [],
  distanceMeters: 1200,
  activityIds: ['a1'],
  visitCount: 23,
  createdAt: '2026-01-01T00:00:00Z',
};

const rows = {
  section: {
    near: () => <SectionRow section={SECTION} distanceFromUser={3700} />,
    unknown: () => <SectionRow section={SECTION} />,
    count: '23',
    proximity: 'section-row-s_kiln-proximity',
  },
  route: {
    near: () => <RouteRow route={ROUTE} navigable distanceFromUser={3700} />,
    unknown: () => <RouteRow route={ROUTE} navigable />,
    count: '17',
    proximity: 'route-row-r_lantern-touch-proximity',
  },
};

describe.each(Object.entries(rows))('the %s row', (_kind, row) => {
  it('draws through the one track row and prints its count once', async () => {
    await render(row.near());

    expect(screen.UNSAFE_getAllByType(TrackRow)).toHaveLength(1);
    expect(screen.getAllByText(row.count)).toHaveLength(1);
  });

  it('carries the distance tag when the distance is known', async () => {
    await render(row.near());

    expect(screen.getByTestId(row.proximity)).toBeTruthy();
    expect(screen.getByText('sections.distanceAway')).toBeTruthy();
  });

  it('carries no distance tag when the distance is not known', async () => {
    await render(row.unknown());

    expect(screen.queryByTestId(row.proximity)).toBeNull();
    expect(screen.queryByText('sections.distanceAway')).toBeNull();
  });
});

describe('the track row at a large font', () => {
  it('keeps the count cell whole and lets the meta line wrap', () => {
    const { rowContainers } = require('@/shared/ui/trackRowLayout');
    expect(rowContainers.metaRow.flexWrap).toBe('wrap');
    expect(rowContainers.countCell.flexShrink).toBe(0);
    expect(rowContainers.infoContainer.minWidth).toBe(0);
  });
});
