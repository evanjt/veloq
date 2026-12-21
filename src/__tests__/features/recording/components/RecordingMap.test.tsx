import React from 'react';
import { render, fireEvent, screen, act } from '@testing-library/react-native';
import {
  RecordingMap,
  __resetRecordingMapStyle,
} from '@/features/recording/components/RecordingMap';
import { FfiFollowDirection, FfiFollowStatus } from 'veloqrs';
import { useRecordingLiveStore } from '@/features/recording/stores/RecordingLiveStore';
import { createSurfacePatcher } from '@/features/maps/lib/mapSurfacePatch';
import type { MapSurfaceProps } from '@/features/maps/components/MapSurface';
import type { MapSourceSpec } from '@/features/maps';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('@/features/settings/stores/MapPreferencesContext', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/stores/MapPreferencesContext',
    [
      () => ({
        useMapPreferences: () => ({ preferences: { defaultStyle: 'light' } }),
      }),
      () => ({
        useMapPreferences: () => ({ preferences: mockPreferences }),
      }),
    ]
  )
);

jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysOnly());

jest.mock('@/shared/app', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app', [
    () => ({
      useTheme: () => ({ isDark: false }),
      useMetricSystem: () => true,
    }),
    () => ({
      useTheme: () => mockTheme,
      useMetricSystem: () => true,
    }),
  ])
);

jest.mock('@/shared/app/NetworkContext', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/NetworkContext', [
    () => jest.requireActual('@/shared/app/NetworkContext'),
    () => ({
      useIsOnline: () => mockNetwork.isOnline,
    }),
  ])
);

jest.mock('@/features/maps/components/MapSurface', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/maps/components/MapSurface',
    [
      () => jest.requireActual('@/features/maps/components/MapSurface'),
      () => {
        const ReactLocal = require('react');
        const { View } = require('react-native');
        return {
          MapSurface: ReactLocal.forwardRef((props: MapSurfaceProps, _ref: unknown) => {
            mockSurfaceProps.push(props);
            mockPatches.push(mockPatcher.next({ sources: props.sources, layers: props.layers }));
            return ReactLocal.createElement(View, { testID: 'maplibre-map' });
          }),
        };
      },
    ]
  )
);

const MAP_PAGE = { includeHiddenElements: true };

const TRACK: [number, number][] = [
  [46.948, 7.447],
  [46.949, 7.448],
  [46.95, 7.449],
];

const HERE = { latitude: 46.948, longitude: 7.447 };

const FOLLOWED = {
  id: 'lake',
  name: 'Lake loop',
  distanceMeters: 12_400,
  bestTimeSeconds: 2_482,
  points: [{ lat: 46.948, lng: 7.447 }],
};

async function panTheMap() {
  await fireEvent(screen.getByTestId('maplibre-map', MAP_PAGE), 'message', {
    nativeEvent: {
      data: JSON.stringify({
        type: 'regionDidChange',
        isUserInteraction: true,
        center: [7.447, 46.948],
        zoom: 15,
        bearing: 0,
        pitch: 0,
        bounds: {
          sw: [7.44, 46.94],
          ne: [7.46, 46.96],
        },
      }),
    },
  });
}

const mockPreferences = { defaultStyle: 'light' };

const mockTheme = { isDark: false };

const mockNetwork = { isOnline: true };

const mockSurfaceProps: MapSurfaceProps[] = [];

const mockPatches: ReturnType<ReturnType<typeof createSurfacePatcher>['next']>[] = [];

let mockPatcher: ReturnType<typeof createSurfacePatcher>;

const TRACKRecordingMapSurfaceMock: [number, number][] = [
  [46.948, 7.447],
  [46.949, 7.448],
];

function last(): MapSurfaceProps {
  return mockSurfaceProps[mockSurfaceProps.length - 1];
}

function lastSources(): Record<string, MapSourceSpec> {
  return last()?.sources ?? {};
}

afterAll(settleVariants);

describe('RecordingMap', () => {
  beforeAll(() => {
    useVariant('@/features/settings/stores/MapPreferencesContext', 0);
    useVariant('@/shared/app', 0);
    useVariant('@/shared/app/NetworkContext', 0);
    useVariant('@/features/maps/components/MapSurface', 0);
  });

  /**
   * Scenario: the recording map is rendered with live GPS input that may be
   * empty, single-point or malformed.
   *
   * Expected behaviour: it always mounts, never throws, and its controls appear
   * on the documented testIDs. These assertions describe the contract every map
   * implementation has to keep, so they avoid MapLibre-specific prop shapes.
   */

  // The map page is hidden from screen readers, so a query reaching it includes hidden elements.

  // A pan reaches React Native as a bridge message from the map surface, so the
  // test posts the same message the page would.

  describe('RecordingMap', () => {
    it('offers recentring only once the user has panned away', async () => {
      await render(<RecordingMap coordinates={TRACK} currentLocation={HERE} />);

      expect(screen.queryByTestId('recording-map-recenter')).toBeNull();

      await panTheMap();

      expect(screen.getByTestId('recording-map-recenter')).toBeTruthy();
      await fireEvent.press(screen.getByTestId('recording-map-recenter'));
      expect(screen.queryByTestId('recording-map-recenter')).toBeNull();
    });

    it('shows the route picker control only when a handler is supplied', async () => {
      const onOpenRoutePicker = jest.fn();
      const { rerender } = await render(
        <RecordingMap coordinates={TRACK} currentLocation={HERE} />
      );

      expect(screen.queryByTestId('recording-map-route-overlay')).toBeNull();

      await rerender(
        <RecordingMap
          coordinates={TRACK}
          currentLocation={HERE}
          onOpenRoutePicker={onOpenRoutePicker}
        />
      );

      await fireEvent.press(screen.getByTestId('recording-map-route-overlay'));
      expect(onOpenRoutePicker).toHaveBeenCalledTimes(1);
    });

    it('names the followed route on a chip and stops following in one press', async () => {
      const onStopFollowing = jest.fn();
      await render(
        <RecordingMap
          coordinates={TRACK}
          currentLocation={HERE}
          followedRoute={FOLLOWED}
          onStopFollowing={onStopFollowing}
        />
      );

      expect(screen.getByTestId('followed-route-title')).toBeTruthy();
      await fireEvent.press(screen.getByTestId('followed-route-dismiss'));
      expect(onStopFollowing).toHaveBeenCalledTimes(1);
    });

    describe('degenerate input', () => {
      const cases: [string, React.ComponentProps<typeof RecordingMap>][] = [
        ['an empty coordinate array', { coordinates: [], currentLocation: null }],
        ['a single coordinate', { coordinates: [TRACK[0]], currentLocation: null }],
        [
          'non-finite coordinates',
          {
            coordinates: [
              [NaN, 7.447],
              [46.949, Infinity],
            ],
            currentLocation: null,
          },
        ],
        [
          'a non-finite current location',
          { coordinates: TRACK, currentLocation: { latitude: NaN, longitude: 7.447 } },
        ],
        [
          'a trim range wider than the track',
          { coordinates: TRACK, currentLocation: HERE, fitBounds: true, trimStart: 0, trimEnd: 99 },
        ],
        ['an empty nearby set', { coordinates: TRACK, currentLocation: HERE, nearbyRoutes: [] }],
        [
          'malformed route lines',
          {
            coordinates: TRACK,
            currentLocation: HERE,
            nearbyRoutes: [{ ...FOLLOWED, points: [{ lat: NaN, lng: 7.447 }] }],
            followedRoute: { ...FOLLOWED, points: [{ lat: NaN, lng: 7.447 }] },
          },
        ],
      ];

      it.each(cases)('survives %s', async (_label, props) => {
        await expect((async () => render(<RecordingMap {...props} />))()).resolves.not.toThrow();
        expect(screen.getByTestId('maplibre-map', MAP_PAGE)).toBeTruthy();
      });
    });
  });
});

describe('RecordingMapSurfaceMock', () => {
  beforeAll(() => {
    useVariant('@/features/settings/stores/MapPreferencesContext', 1);
    useVariant('@/shared/app', 1);
    useVariant('@/shared/app/NetworkContext', 1);
    useVariant('@/features/maps/components/MapSurface', 1);
  });

  // Mock split: MapSurface is a stub that records props, where the main file renders the real MapSurface
  /**
   * Scenario: the recording map is rendered over a stand-in map surface that records what it was
   * asked to draw: its style, gestures, sources and layers.
   *
   * Expected behaviour: the basemap follows the theme and the athlete's choice, a non-interactive
   * map leaves the drag to its scroll view, the live line grows by the points a fix adds, and the
   * accuracy ring and followed route turns keep their sources mounted, empty when there is nothing
   * to draw.
   */

  beforeEach(() => {
    mockSurfaceProps.length = 0;
    mockPatches.length = 0;
    mockPatcher = createSurfacePatcher();
    mockPreferences.defaultStyle = 'light';
    mockTheme.isDark = false;
    mockNetwork.isOnline = true;
  });

  describe('the recording map picks its own basemap', () => {
    beforeEach(() => {
      mockPreferences.defaultStyle = 'satellite';
      __resetRecordingMapStyle();
    });

    function lastDrawn(): string | undefined {
      return last()?.mapStyle;
    }

    it('opens on the theme style, not the browsing preference', async () => {
      await render(
        <RecordingMap coordinates={TRACKRecordingMapSurfaceMock} currentLocation={HERE} />
      );

      expect(lastDrawn()).toBe('light');
    });

    it('keeps the athlete choice across a remount, because a ride is long', async () => {
      const first = await render(
        <RecordingMap coordinates={TRACKRecordingMapSurfaceMock} currentLocation={HERE} />
      );
      await fireEvent.press(screen.getByTestId('recording-map-style'));
      const chosen = lastDrawn();
      await first.unmount();

      await render(
        <RecordingMap coordinates={TRACKRecordingMapSurfaceMock} currentLocation={HERE} />
      );

      expect(lastDrawn()).toBe(chosen);
    });

    it('draws the vector basemap when satellite is chosen with no connection', async () => {
      const view = await render(
        <RecordingMap coordinates={TRACKRecordingMapSurfaceMock} currentLocation={HERE} />
      );
      // Cycle until satellite is the choice, then take the radio away.
      for (let i = 0; i < 4 && lastDrawn() !== 'satellite'; i += 1) {
        await fireEvent.press(screen.getByTestId('recording-map-style'));
      }
      expect(lastDrawn()).toBe('satellite');

      // The component is memoised and `useIsOnline` is a plain stub here, so the
      // redraw is forced with a new point rather than by the context that does it
      // in the app.
      mockNetwork.isOnline = false;
      await view.rerender(
        <RecordingMap
          coordinates={[...TRACKRecordingMapSurfaceMock, [46.95, 7.449]]}
          currentLocation={HERE}
        />
      );

      expect(lastDrawn()).not.toBe('satellite');
    });
  });

  describe('the live line on the recording map', () => {
    function routeLine(): number[][] {
      const data = (lastSources()['recording-route'] as { data: GeoJSON.FeatureCollection }).data;
      const feature = data.features[0] as GeoJSON.Feature<GeoJSON.LineString>;
      return feature.geometry.coordinates;
    }

    it('draws no line to the origin for samples with no position', async () => {
      const track: [number, number][] = [
        [0, 0],
        [0, 0],
        [46.948, 7.447],
        [46.949, 7.448],
      ];
      await render(<RecordingMap coordinates={track} currentLocation={null} />);
      expect(routeLine()).toEqual([
        [7.447, 46.948],
        [7.448, 46.949],
      ]);
    });

    it('applies a trim in track indices when placeholders precede the trimmed range', async () => {
      const track: [number, number][] = [
        [0, 0],
        [46.948, 7.447],
        [46.949, 7.448],
        [46.95, 7.449],
        [46.951, 7.45],
      ];
      await render(
        <RecordingMap
          coordinates={track}
          currentLocation={null}
          fitBounds
          trimStart={2}
          trimEnd={3}
        />
      );
      expect(routeLine()).toEqual([
        [7.448, 46.949],
        [7.449, 46.95],
      ]);
    });
  });

  describe('the followed route turns on the map', () => {
    const FOLLOWED = {
      id: 'lake',
      name: 'Lake loop',
      distanceMeters: 12_400,
      bestTimeSeconds: null,
      points: [{ lat: 46.948, lng: 7.447 }],
    };
    const TURNS = [
      { alongM: 200, angleDeg: -90, lat: 46.9, lng: 7.4 },
      { alongM: 700, angleDeg: 90, lat: 46.91, lng: 7.41 },
    ];
    const ON_ROUTE = {
      alongM: 500,
      remainingM: 11_900,
      crossTrackM: 3,
      routeBearingDeg: 0,
      bearingToRouteDeg: 0,
      status: FfiFollowStatus.OnRoute,
      direction: FfiFollowDirection.Forward,
      nextTurn: { alongM: 700, distanceM: 200, angleDeg: 90 },
    };

    function turnSource(): GeoJSON.FeatureCollection {
      return (lastSources()['route-turns'] as { data: GeoJSON.FeatureCollection }).data;
    }

    beforeEach(() => {
      useRecordingLiveStore.getState().reset();
    });

    it('marks each turn on the followed line, the one ahead of the ride as next', async () => {
      act(() => useRecordingLiveStore.setState({ routeTurns: TURNS, guidance: ON_ROUTE as never }));
      await render(
        <RecordingMap
          coordinates={[]}
          currentLocation={HERE}
          followedRoute={FOLLOWED}
          onStopFollowing={jest.fn()}
        />
      );

      expect(turnSource().features.map((f) => (f.geometry as GeoJSON.Point).coordinates)).toEqual([
        [7.4, 46.9],
        [7.41, 46.91],
      ]);
      expect(turnSource().features.map((f) => f.properties?.next)).toEqual([false, true]);
    });

    it('holds the source empty while nothing is followed, even with turns left in the store', async () => {
      act(() => useRecordingLiveStore.setState({ routeTurns: TURNS }));
      await render(<RecordingMap coordinates={[]} currentLocation={HERE} />);

      expect(lastSources()['route-turns']).toBeDefined();
      expect(turnSource().features).toEqual([]);
    });

    it('holds the source empty on the review map', async () => {
      act(() => useRecordingLiveStore.setState({ routeTurns: TURNS }));
      await render(
        <RecordingMap
          coordinates={[]}
          currentLocation={null}
          followedRoute={FOLLOWED}
          fitBounds
          trimStart={0}
          trimEnd={0}
        />
      );

      expect(turnSource().features).toEqual([]);
    });
  });
});
