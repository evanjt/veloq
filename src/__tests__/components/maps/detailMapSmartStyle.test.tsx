/**
 * Scenario: the athlete's default style is smart and the engine's route and
 * section reads say whether regional imagery is sharp over the ground.
 *
 * Expected behaviour: with `imagerySharp` true the route and section maps hand
 * satellite to their surface, with false or unknown the theme basemap.
 */

import React from 'react';
import { render } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { RouteMapView } from '@/features/routes/components/RouteMapView';
import { SectionMapView } from '@/features/routes/components/SectionMapView';
import type { FrequentSection, RoutePoint } from '@/types';

jest.mock('veloqrs', () => require('../../__shared__/veloqrsStub'));
jest.mock('react-i18next', () => require('../../__shared__/i18nMock').keysWithValues());

const mockSurfaceStyles: string[] = [];
jest.mock('@/shared/app/NetworkContext', () => ({ useIsOnline: () => true }));
jest.mock('@/features/maps/components/MapSurface', () => {
  const actual = jest.requireActual('@/features/maps/components/MapSurface');
  const { View } = require('react-native');
  return {
    ...actual,
    MapSurface: (props: { mapStyle: string }) => {
      mockSurfaceStyles.push(props.mapStyle);
      return <View testID="surface" />;
    },
  };
});

jest.mock('@/features/settings/stores/MapPreferencesContext', () => ({
  useMapPreferences: () => ({
    preferences: { defaultStyle: 'smart', smartFallback: 'theme' },
    getStyleForActivity: () => 'smart',
  }),
}));

jest.mock('@/shared/app', () => ({
  useTheme: () => ({ isDark: false }),
  useMetricSystem: () => true,
}));

jest.mock('expo-location', () => ({
  ...jest.requireActual('expo-location'),
  requestForegroundPermissionsAsync: jest.fn().mockResolvedValue({ status: 'denied' }),
  getCurrentPositionAsync: jest.fn(),
  Accuracy: { Balanced: 3 },
}));

const METRICS = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, left: 0, right: 0, bottom: 34 },
};

const POINTS: RoutePoint[] = [
  { lat: 46.948, lng: 7.447 },
  { lat: 46.949, lng: 7.448 },
  { lat: 46.95, lng: 7.449 },
  { lat: 46.951, lng: 7.45 },
];

const SECTION: FrequentSection = {
  id: 'section-1',
  sectionType: 'auto',
  name: 'Bern climb',
  sportTypes: ['Ride'],
  polyline: POINTS,
  distanceMeters: 1200,
  activityIds: ['a1', 'a2'],
  visitCount: 7,
  createdAt: '2026-01-15T10:00:00Z',
};

const ROUTE = {
  id: 'route-1',
  name: 'Morning loop',
  signature: { points: POINTS, distance: 4200 },
  activityIds: ['a1', 'a2'],
  activityCount: 2,
  type: 'Ride' as const,
};

const views: Record<string, (imagerySharp: boolean | undefined) => React.ReactElement> = {
  section: (imagerySharp) => (
    <SectionMapView section={{ ...SECTION }} imagerySharp={imagerySharp} />
  ),
  route: (imagerySharp) => (
    <RouteMapView routeGroup={ROUTE} selectedSportType="Ride" imagerySharp={imagerySharp} />
  ),
};

describe.each(Object.keys(views))('%s map under a smart style', (name) => {
  beforeEach(() => {
    mockSurfaceStyles.length = 0;
  });

  const drawn = async (imagerySharp: boolean | undefined) => {
    await render(
      <SafeAreaProvider initialMetrics={METRICS}>{views[name](imagerySharp)}</SafeAreaProvider>
    );
    return mockSurfaceStyles.at(-1);
  };

  it('draws satellite over ground the engine says imagery is sharp on', async () => {
    expect(await drawn(true)).toBe('satellite');
  });

  it('draws the theme basemap where imagery is not sharp', async () => {
    expect(await drawn(false)).toBe('light');
  });

  it('draws the theme basemap while the read has no answer', async () => {
    expect(await drawn(undefined)).toBe('light');
  });
});
