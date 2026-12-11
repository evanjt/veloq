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

import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { FfiFollowDirection, FfiFollowStatus } from 'veloqrs';

import {
  RecordingMap,
  __resetRecordingMapStyle,
} from '@/features/recording/components/RecordingMap';
import { useRecordingLiveStore } from '@/features/recording/stores/RecordingLiveStore';
import { createSurfacePatcher } from '@/features/maps/lib/mapSurfacePatch';
import type { MapSurfaceProps } from '@/features/maps/components/MapSurface';
import type { MapLayerSpec, MapSourceSpec } from '@/features/maps';

const mockPreferences = { defaultStyle: 'light' };
const mockTheme = { isDark: false };
const mockNetwork = { isOnline: true };
const mockSurfaceProps: MapSurfaceProps[] = [];
const mockPatches: ReturnType<ReturnType<typeof createSurfacePatcher>['next']>[] = [];
let mockPatcher: ReturnType<typeof createSurfacePatcher>;

jest.mock('@/features/settings/stores/MapPreferencesContext', () => ({
  useMapPreferences: () => ({ preferences: mockPreferences }),
}));

jest.mock('@/shared/app', () => ({
  useTheme: () => mockTheme,
  useMetricSystem: () => true,
}));

jest.mock('@/shared/app/NetworkContext', () => ({
  useIsOnline: () => mockNetwork.isOnline,
}));

jest.mock('react-i18next', () => require('../../__shared__/i18nMock').keysOnly());

jest.mock('@/features/maps/components/MapSurface', () => {
  const ReactLocal = require('react');
  const { View } = require('react-native');
  return {
    MapSurface: ReactLocal.forwardRef((props: MapSurfaceProps, _ref: unknown) => {
      mockSurfaceProps.push(props);
      mockPatches.push(mockPatcher.next({ sources: props.sources, layers: props.layers }));
      return ReactLocal.createElement(View, { testID: 'maplibre-map' });
    }),
  };
});

const TRACK: [number, number][] = [
  [46.948, 7.447],
  [46.949, 7.448],
];
const HERE = { latitude: 46.948, longitude: 7.447 };
const METRES_PER_DEGREE_LAT = 111_195;

function last(): MapSurfaceProps {
  return mockSurfaceProps[mockSurfaceProps.length - 1];
}

function lastSources(): Record<string, MapSourceSpec> {
  return last()?.sources ?? {};
}

function lastLayers(): MapLayerSpec[] {
  return (last()?.layers ?? []) as MapLayerSpec[];
}

beforeEach(() => {
  mockSurfaceProps.length = 0;
  mockPatches.length = 0;
  mockPatcher = createSurfacePatcher();
  mockPreferences.defaultStyle = 'light';
  mockTheme.isDark = false;
  mockNetwork.isOnline = true;
});

describe('interactivity', () => {
  vaultIt('keeps a saved ride map from taking the drag when it is not interactive', async () => {
    await render(
      <RecordingMap coordinates={TRACK} currentLocation={null} fitBounds interactive={false} />
    );

    expect(last()).toEqual(
      expect.objectContaining({ scrollEnabled: false, zoomEnabled: false, rotateEnabled: false })
    );
  });

  vaultIt('leaves the live map interactive by default', async () => {
    await render(<RecordingMap coordinates={TRACK} currentLocation={null} />);

    expect(last()).toEqual(
      expect.objectContaining({ scrollEnabled: true, zoomEnabled: true, rotateEnabled: true })
    );
  });
});

describe('the accuracy ring', () => {
  function ring(): GeoJSON.FeatureCollection {
    return (lastSources()['current-accuracy'] as { data: GeoJSON.FeatureCollection }).data;
  }

  vaultIt('surrounds the position at the fix accuracy', async () => {
    await render(<RecordingMap coordinates={[]} currentLocation={HERE} accuracy={30} />);

    const polygon = ring().features[0] as GeoJSON.Feature<GeoJSON.Polygon>;
    const lats = polygon.geometry.coordinates[0].map(([, lat]) => lat);
    const northM = (Math.max(...lats) - HERE.latitude) * METRES_PER_DEGREE_LAT;
    expect(northM).toBeCloseTo(30, 0);
  });

  vaultIt('keeps the source mounted and empty with no accuracy or no position', async () => {
    const view = await render(<RecordingMap coordinates={[]} currentLocation={HERE} />);
    expect(ring().features).toEqual([]);

    await view.rerender(<RecordingMap coordinates={[]} currentLocation={null} accuracy={30} />);
    expect(ring().features).toEqual([]);
  });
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
    await render(<RecordingMap coordinates={TRACK} currentLocation={HERE} />);

    expect(lastDrawn()).toBe('light');
  });

  vaultIt('follows the theme rather than hard-coding light', async () => {
    mockTheme.isDark = true;
    await render(<RecordingMap coordinates={TRACK} currentLocation={HERE} />);

    expect(lastDrawn()).toBe('dark');
  });

  vaultIt('cycles to another style in place', async () => {
    await render(<RecordingMap coordinates={TRACK} currentLocation={HERE} />);
    const before = lastDrawn();

    await fireEvent.press(screen.getByTestId('recording-map-style'));

    expect(lastDrawn()).not.toBe(before);
  });

  it('keeps the athlete choice across a remount, because a ride is long', async () => {
    const first = await render(<RecordingMap coordinates={TRACK} currentLocation={HERE} />);
    await fireEvent.press(screen.getByTestId('recording-map-style'));
    const chosen = lastDrawn();
    await first.unmount();

    await render(<RecordingMap coordinates={TRACK} currentLocation={HERE} />);

    expect(lastDrawn()).toBe(chosen);
  });

  it('draws the vector basemap when satellite is chosen with no connection', async () => {
    const view = await render(<RecordingMap coordinates={TRACK} currentLocation={HERE} />);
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
      <RecordingMap coordinates={[...TRACK, [46.95, 7.449]]} currentLocation={HERE} />
    );

    expect(lastDrawn()).not.toBe('satellite');
  });

  vaultIt('shows no style control in review mode, where the ride is over', async () => {
    await render(<RecordingMap coordinates={TRACK} currentLocation={HERE} fitBounds />);

    expect(screen.queryByTestId('recording-map-style')).toBeNull();
  });
});

describe('the live line on the recording map', () => {
  function routeLine(): number[][] {
    const data = (lastSources()['recording-route'] as { data: GeoJSON.FeatureCollection }).data;
    const feature = data.features[0] as GeoJSON.Feature<GeoJSON.LineString>;
    return feature.geometry.coordinates;
  }

  vaultIt('ships one fix as one point from a track that grows in place', async () => {
    const track: [number, number][] = [
      [46.948, 7.447],
      [46.949, 7.448],
    ];
    const here = { latitude: 46.949, longitude: 7.448 };
    const view = await render(
      <RecordingMap coordinates={track} coordinateCount={2} currentLocation={here} />
    );

    track.push([46.95, 7.449]);
    await view.rerender(
      <RecordingMap coordinates={track} coordinateCount={3} currentLocation={here} />
    );
    expect(mockPatches[mockPatches.length - 1].patch?.appends).toEqual({
      'recording-route': [[7.449, 46.95]],
    });

    track.push([46.951, 7.45]);
    await view.rerender(
      <RecordingMap coordinates={track} coordinateCount={4} currentLocation={here} />
    );
    expect(mockPatches[mockPatches.length - 1].patch?.appends).toEqual({
      'recording-route': [[7.45, 46.951]],
    });
    expect(routeLine()).toEqual([
      [7.447, 46.948],
      [7.448, 46.949],
      [7.449, 46.95],
      [7.45, 46.951],
    ]);
  });

  vaultIt('draws only the length the render saw, not points added after it', async () => {
    const track: [number, number][] = [
      [46.948, 7.447],
      [46.949, 7.448],
      [46.95, 7.449],
    ];
    await render(<RecordingMap coordinates={track} coordinateCount={2} currentLocation={null} />);
    expect(routeLine()).toHaveLength(2);
  });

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

  vaultIt(
    'draws the turns as circles from the followed line tone, with the next turn in the accent',
    async () => {
      await render(<RecordingMap coordinates={[]} currentLocation={HERE} />);

      const layer = lastLayers().find((l) => l.source === 'route-turns');
      expect(layer?.type).toBe('circle');
      expect(JSON.stringify(layer?.paint)).toContain('"next"');
    }
  );
});
