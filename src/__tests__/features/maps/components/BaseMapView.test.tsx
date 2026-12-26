import React from 'react';
import { render, fireEvent, screen, act, waitFor } from '@testing-library/react-native';
import * as Location from 'expo-location';
import { ActivityIndicator, Animated } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { BaseMapView, type BaseMapViewProps } from '@/features/maps/components/BaseMapView';
import { MapSurface, type MapCameraState } from '@/features/maps/components/MapSurface';
import { CompassArrow } from '@/shared/ui';
import { TERRAIN_3D_CONFIG, type MapStyleType } from '@/features/maps/components/mapStyles';
import { MapPreferencesProvider } from '@/features/settings/stores/MapPreferencesContext';
import { RouteMapView } from '@/features/routes/components/RouteMapView';
import { SectionMapView } from '@/features/routes/components/SectionMapView';
import type { FrequentSection, RoutePoint } from '@/types';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('@/shared/ui/ContextMenu', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/ui/ContextMenu', [
    () => require('@/__tests__/__shared__/inlineMenu').contextMenuOpenAtOnce(),
  ])
);

jest.mock('react-native-paper', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-native-paper', [
    () => require('@/__tests__/__shared__/inlineMenu').paperWithInlineMenu(),
  ])
);

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
    () => require('@/__tests__/__shared__/veloqrsStub'),
  ])
);

jest.mock('@/shared/app', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app', [
    () => ({
      useTheme: () => mockTheme,
    }),
    () => ({
      useTheme: () => ({ isDark: false }),
      useMetricSystem: () => true,
    }),
  ])
);

jest.mock('expo-location', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('expo-location', [
    () => ({
      ...jest.requireActual('expo-location'),
      getForegroundPermissionsAsync: jest
        .fn()
        .mockResolvedValue({ status: 'undetermined', canAskAgain: true }),
      requestForegroundPermissionsAsync: jest.fn().mockResolvedValue({ status: 'granted' }),
      getCurrentPositionAsync: jest
        .fn()
        .mockResolvedValue({ coords: { latitude: 46.948, longitude: 7.447 } }),
      Accuracy: { Balanced: 3 },
    }),
    () => ({
      ...jest.requireActual('expo-location'),
      requestForegroundPermissionsAsync: jest.fn().mockResolvedValue({ status: 'denied' }),
      getCurrentPositionAsync: jest.fn(),
      Accuracy: { Balanced: 3 },
    }),
  ])
);

jest.mock('@/features/maps/components/MapSurface', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/maps/components/MapSurface',
    [
      () => {
        const ReactLocal = require('react');
        const actual = jest.requireActual('@/features/maps/components/MapSurface');
        return {
          ...actual,
          MapSurface: ReactLocal.forwardRef(
            (
              props: {
                sources: (typeof mockSurfaceProbe)['sources'];
                layers: (typeof mockSurfaceProbe)['layers'];
                interactiveLayers: string[] | undefined;
                terrain: unknown;
                initialCamera: unknown;
              },
              ref: React.Ref<unknown>
            ) => {
              mockSurfaceProbe.sources = props.sources;
              mockSurfaceProbe.layers = props.layers;
              mockSurfaceProbe.interactiveLayers = props.interactiveLayers;
              mockSurfaceProbe.terrain = props.terrain;
              ReactLocal.useEffect(() => {
                mockSurfaceProbe.mounts += 1;
              }, []);
              // The surface builds its page from the camera it mounted with and
              // reads no later one, so that is the camera recorded.
              mockSurfaceProbe.initialCamera = ReactLocal.useRef(props.initialCamera).current;
              return ReactLocal.createElement(actual.MapSurface, {
                ...props,
                ref: (instance: { setCamera: (...args: unknown[]) => void } | null) => {
                  const wrapped = instance && {
                    ...instance,
                    setCamera: (...args: unknown[]) => {
                      mockSurfaceProbe.setCamera(...args);
                      instance.setCamera(...args);
                    },
                  };
                  if (typeof ref === 'function') ref(wrapped);
                  else if (ref) (ref as React.MutableRefObject<unknown>).current = wrapped;
                },
              });
            }
          ),
        };
      },
      () => {
        const actual = jest.requireActual('@/features/maps/components/MapSurface');
        const { View } = require('react-native');
        return {
          ...actual,
          MapSurface: (props: { mapStyle: string }) => {
            mockSurfaceStyles.push(props.mapStyle);
            return <View testID="surface" />;
          },
        };
      },
      () => jest.requireActual('@/features/maps/components/MapSurface'),
    ]
  )
);

jest.mock('@/features/maps/lib/htmlBuilders/mapSurface', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/maps/lib/htmlBuilders/mapSurface',
    [
      () => {
        const actual = jest.requireActual('@/features/maps/lib/htmlBuilders/mapSurface');
        return {
          ...actual,
          buildResetOrientationScript: (...args: unknown[]) => {
            mockResetOrientation(...args);
            return actual.buildResetOrientationScript(...args);
          },
          buildSetCameraScript: (...args: unknown[]) => {
            mockSetCamera(...args);
            return actual.buildSetCameraScript(...args);
          },
        };
      },
      () => jest.requireActual('@/features/maps/lib/htmlBuilders/mapSurface'),
    ]
  )
);

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-i18next', [
    () => jest.requireActual('react-i18next'),
    () => require('@/__tests__/__shared__/i18nMock').keysWithValues(),
  ])
);

jest.mock('@/shared/app/NetworkContext', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/NetworkContext', [
    () => jest.requireActual('@/shared/app/NetworkContext'),
    () => ({ useIsOnline: () => mockOnline }),
  ])
);

jest.mock('@/features/settings/stores/MapPreferencesContext', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/stores/MapPreferencesContext',
    [
      () => jest.requireActual('@/features/settings/stores/MapPreferencesContext'),
      () => ({
        useMapPreferences: () => ({
          preferences: { defaultStyle: 'satellite' },
          getStyleForActivity: () => 'satellite',
        }),
      }),
      () => ({
        useMapPreferences: () => ({
          preferences: { defaultStyle: 'light' },
          getStyleForActivity: () => 'light',
        }),
      }),
    ]
  )
);

const MAP_PAGE = { includeHiddenElements: true };

const mockTheme = { isDark: false };

const mockSurfaceProbe: {
  sources: Record<string, { data?: GeoJSON.FeatureCollection }>;
  layers: { id: string; paint?: Record<string, unknown> }[];
  interactiveLayers: string[] | undefined;
  terrain: unknown;
  mounts: number;
  initialCamera: unknown;
  setCamera: jest.Mock;
} = {
  sources: {},
  layers: [],
  interactiveLayers: undefined,
  terrain: null,
  mounts: 0,
  initialCamera: null,
  setCamera: jest.fn(),
};

const mockSetCamera = jest.fn();

const mockResetOrientation = jest.fn();

const METRICS = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, left: 0, right: 0, bottom: 34 },
};

const ROUTE: [number, number][] = [
  [7.447, 46.948],
  [7.448, 46.949],
  [7.449, 46.95],
];

const BOUNDS = { ne: [7.449, 46.95] as [number, number], sw: [7.447, 46.948] as [number, number] };

const OVERLAY_SOURCES: NonNullable<BaseMapViewProps['overlaySources']> = {
  marks: {
    kind: 'geojson',
    data: { type: 'FeatureCollection', features: [] },
  },
};

const OVERLAY_LAYERS: NonNullable<BaseMapViewProps['overlayLayers']> = () => [
  { id: 'marks-line', type: 'line', source: 'marks', paint: { 'line-width': 2 } },
];

function readValue(value: Animated.Value): number {
  return (value as unknown as { __getValue: () => number }).__getValue();
}

function renderMap(props: Partial<BaseMapViewProps> = {}) {
  return render(
    <SafeAreaProvider initialMetrics={METRICS}>
      <BaseMapView {...props} />
    </SafeAreaProvider>,
    { wrapper: MapPreferencesProvider }
  );
}

async function pressMapAt(coordinate: [number, number]) {
  await fireEvent(screen.getByTestId('maplibre-map', MAP_PAGE), 'message', {
    nativeEvent: {
      data: JSON.stringify({ type: 'mapClick', coordinate, point: [0, 0], feature: null }),
    },
  });
}

let mockOnline = true;

const mockSurfaceStyles: string[] = [];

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

const ROUTEDetailMapOfflineStyle = {
  id: 'route-1',
  name: 'Morning loop',
  signature: { points: POINTS, distance: 4200 },
  activityIds: ['a1', 'a2'],
  activityCount: 2,
  type: 'Ride' as const,
};

const views: Record<string, () => React.ReactElement> = {
  section: () => <SectionMapView section={{ ...SECTION }} />,
  route: () => <RouteMapView routeGroup={ROUTEDetailMapOfflineStyle} selectedSportType="Ride" />,
};

/**
 * A detail map's styles are named in its layers menu, one tap setting the one wanted and closing
 * the menu. The full-screen map's round button still steps to the next style, so `style` names the
 * one a press there reaches.
 */
async function pressStyle(testID: string, style: MapStyleType) {
  if (testID === 'map-style-toggle') {
    await fireEvent.press(screen.getByTestId(testID));
    return;
  }
  const prefix = testID.replace(/-style-toggle$/, '');
  if (!screen.queryByTestId(`${prefix}-layers-menu`)) {
    await fireEvent.press(screen.getByTestId(`${prefix}-layers`));
  }
  await fireEvent.press(screen.getByTestId(`${testID}-${style}`));
}

const toggles: Record<string, { view: () => React.ReactElement; toggle: string }> = {
  section: {
    view: () => <SectionMapView section={{ ...SECTION }} interactive />,
    toggle: 'section-map-style-toggle',
  },
  route: {
    view: () => (
      <RouteMapView routeGroup={ROUTEDetailMapOfflineStyle} selectedSportType="Ride" interactive />
    ),
    toggle: 'route-map-style-toggle',
  },
  fullscreen: {
    view: () => (
      <BaseMapView
        routeCoordinates={POINTS.map((p) => [p.lng, p.lat] as [number, number])}
        initialStyle="satellite"
        show3DToggle={false}
      />
    ),
    toggle: 'map-style-toggle',
  },
};

afterAll(settleVariants);

describe('BaseMapView', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('@/shared/app', 0);
    useVariant('expo-location', 0);
    useVariant('@/features/maps/components/MapSurface', 0);
    useVariant('@/features/maps/lib/htmlBuilders/mapSurface', 0);
    useVariant('react-i18next', 0);
    useVariant('@/shared/app/NetworkContext', 0);
    useVariant('@/features/settings/stores/MapPreferencesContext', 0);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  describe('BaseMapView', () => {
    beforeAll(() => {
      useVariant('veloqrs', 0);
      useVariant('@/shared/app', 0);
      useVariant('expo-location', 0);
      useVariant('@/features/maps/components/MapSurface', 0);
      useVariant('@/features/maps/lib/htmlBuilders/mapSurface', 0);
      useVariant('react-i18next', 0);
      useVariant('@/shared/app/NetworkContext', 0);
      useVariant('@/features/settings/stores/MapPreferencesContext', 0);
    });

    afterAll(() => {
      jest.restoreAllMocks();
    });

    /**
     * Scenario: the shared map shell is rendered with the route and bounds inputs
     * every caller passes, including the degenerate ones.
     *
     * Expected behaviour: the shell mounts, exposes its control testIDs, and wires
     * the close and 3D callbacks. Assertions stay on testIDs and callbacks so they
     * remain valid if the underlying map library changes.
     */

    // The map page is hidden from screen readers, so a query reaching it includes hidden elements.

    // The binding registers a TurboModule at import time. A hook on this screen's
    // import path compares against one of its generated enums, so the stub is the
    // module here.

    // The real surface is rendered, wrapped so the test can read the sources it was
    // handed and the camera moves sent through its ref.

    describe('BaseMapView', () => {
      afterEach(() => {
        mockTheme.isDark = false;
      });

      it('shows the close control only when a close handler is supplied', async () => {
        const onClose = jest.fn();
        const { rerender } = await renderMap({ routeCoordinates: ROUTE });

        expect(screen.queryByTestId('map-fullscreen-close')).toBeNull();

        await rerender(
          <SafeAreaProvider initialMetrics={METRICS}>
            <BaseMapView routeCoordinates={ROUTE} onClose={onClose} />
          </SafeAreaProvider>
        );

        const close = screen.getByRole('button', { name: 'maps.closeMap' });
        expect(close).toBe(screen.getByTestId('map-fullscreen-close'));
        await fireEvent.press(close);
        expect(onClose).toHaveBeenCalledTimes(1);
      });

      it('offers 3D only when there is a route to drape', async () => {
        await renderMap({ routeCoordinates: [] });
        expect(screen.queryByTestId('map-3d-toggle')).toBeNull();

        await screen.unmount();

        await renderMap({ routeCoordinates: ROUTE });
        expect(screen.getByTestId('map-3d-toggle')).toBeTruthy();
      });

      it('resets the map to north and leaves the compass to the bearing the map reports', async () => {
        const timing = jest.spyOn(Animated, 'timing');
        await renderMap({ routeCoordinates: ROUTE });
        const compass = screen.UNSAFE_getByType(CompassArrow).props.rotation as Animated.Value;
        const reportBearing = (bearing: number) =>
          act(() =>
            (
              screen.UNSAFE_getByType(MapSurface).props.onRegionIsChanging as (
                state: MapCameraState
              ) => void
            )({ bearing } as MapCameraState)
          );
        await reportBearing(30);
        mockResetOrientation.mockClear();

        await fireEvent.press(screen.getByRole('button', { name: 'maps.resetOrientation' }));

        expect(mockResetOrientation).toHaveBeenCalledTimes(1);
        expect(timing.mock.calls.filter(([value]) => value === compass)).toEqual([]);
        expect(readValue(compass)).toBe(-30);
        await reportBearing(0);
        expect(Math.abs(readValue(compass))).toBe(0);
        timing.mockRestore();
      });

      it('forwards map presses to the caller', async () => {
        const onPress = jest.fn();
        await renderMap({ routeCoordinates: ROUTE, onPress });

        await pressMapAt([7.447, 46.948]);

        expect(onPress).toHaveBeenCalledTimes(1);
        expect(onPress.mock.calls[0][0].coordinate).toEqual([7.447, 46.948]);
      });

      describe('in 3D', () => {
        beforeEach(() => {
          mockSurfaceProbe.mounts = 0;
        });

        it('tilts the one surface over terrain', async () => {
          await renderMap({ routeCoordinates: ROUTE });
          expect(mockSurfaceProbe.terrain).toBeNull();

          await fireEvent.press(screen.getByTestId('map-3d-toggle'));

          expect(mockSurfaceProbe.terrain).toEqual({
            exaggeration: TERRAIN_3D_CONFIG.defaultExaggeration,
            pitch: TERRAIN_3D_CONFIG.defaultPitch,
            subjectSource: 'route',
            cameraPinned: false,
          });
          expect(mockSurfaceProbe.sources).toHaveProperty('route');
          expect(screen.getAllByTestId('maplibre-map', MAP_PAGE)).toHaveLength(1);

          await fireEvent.press(screen.getByTestId('map-3d-toggle'));
          expect(mockSurfaceProbe.terrain).toBeNull();
        });

        it('keeps the surface, its camera and the caller overlays through the toggle', async () => {
          await renderMap({
            routeCoordinates: ROUTE,
            bounds: BOUNDS,
            overlaySources: OVERLAY_SOURCES,
            overlayLayers: OVERLAY_LAYERS,
            interactiveLayers: ['marks-line'],
          });
          const camera = mockSurfaceProbe.initialCamera;

          await fireEvent.press(screen.getByTestId('map-3d-toggle'));

          expect(mockSurfaceProbe.mounts).toBe(1);
          expect(mockSurfaceProbe.initialCamera).toBe(camera);
          expect(mockSurfaceProbe.layers.map((layer) => layer.id)).toContain('marks-line');
          expect(mockSurfaceProbe.interactiveLayers).toEqual(['marks-line']);
          expect(mockSurfaceProbe.sources.marks).toBe(OVERLAY_SOURCES.marks);
        });

        it('hands the overlay builders whether the surface is over terrain', async () => {
          const overlayLayers = jest.fn(() => []);
          await renderMap({ routeCoordinates: ROUTE, overlayLayers });
          expect(overlayLayers).toHaveBeenLastCalledWith(expect.anything(), false);

          await fireEvent.press(screen.getByTestId('map-3d-toggle'));

          expect(overlayLayers).toHaveBeenLastCalledWith(expect.anything(), true);
        });
      });

      describe('the locate button', () => {
        const getPosition = Location.getCurrentPositionAsync as jest.Mock;

        beforeEach(() => {
          getPosition.mockClear();
          mockSurfaceProbe.setCamera.mockClear();
          mockSetCamera.mockClear();
        });

        async function pressLocate() {
          await act(async () => {
            await fireEvent.press(screen.getByRole('button', { name: 'maps.goToLocation' }));
          });
        }

        it('draws the dot at the fix and eases the camera to zoom 13', async () => {
          await renderMap({ routeCoordinates: ROUTE });

          await pressLocate();

          expect(mockSurfaceProbe.setCamera).toHaveBeenCalledWith(
            { center: [7.447, 46.948], zoom: 13 },
            500
          );
          const [dot] = mockSurfaceProbe.sources['user-location'].data!.features;
          expect(dot.geometry).toEqual({ type: 'Point', coordinates: [7.447, 46.948] });
        });

        it('reuses a fix under thirty seconds old instead of asking the GPS again', async () => {
          await renderMap({ routeCoordinates: ROUTE });

          await pressLocate();
          await pressLocate();

          expect(getPosition).toHaveBeenCalledTimes(1);
          expect(mockSurfaceProbe.setCamera).toHaveBeenCalledTimes(2);
        });

        it('shows a spinner and refuses presses while the fix is pending', async () => {
          let resolveFix: (fix: unknown) => void = () => {};
          getPosition.mockImplementationOnce(
            () => new Promise((resolve) => (resolveFix = resolve))
          );
          await renderMap({ routeCoordinates: ROUTE });

          await pressLocate();

          const button = screen.getByRole('button', { name: 'maps.goToLocation' });
          expect(button.props.accessibilityState.disabled).toBe(true);
          expect(screen.UNSAFE_getByType(ActivityIndicator)).toBeTruthy();

          await act(async () => {
            resolveFix({ coords: { latitude: 46.948, longitude: 7.447 } });
          });

          await waitFor(() => expect(screen.UNSAFE_queryByType(ActivityIndicator)).toBeNull());
          expect(
            screen.getByRole('button', { name: 'maps.goToLocation' }).props.accessibilityState
              .disabled
          ).toBe(false);
        });
      });

      describe('degenerate input', () => {
        const cases: [string, Partial<BaseMapViewProps>][] = [
          ['no props at all', {}],
          ['an empty coordinate array', { routeCoordinates: [] }],
          ['a single coordinate', { routeCoordinates: [ROUTE[0]] }],
          [
            'non-finite coordinates',
            {
              routeCoordinates: [
                [NaN, 46.948],
                [7.448, Infinity],
              ],
            },
          ],
          ['missing bounds', { routeCoordinates: ROUTE, bounds: undefined }],
          ['collapsed bounds', { routeCoordinates: ROUTE, bounds: { ne: ROUTE[0], sw: ROUTE[0] } }],
          [
            'empty overlays',
            { routeCoordinates: ROUTE, overlaySources: {}, overlayLayers: () => [] },
          ],
        ];

        it.each(cases)('survives %s', async (_label, props) => {
          await expect((async () => renderMap(props))()).resolves.not.toThrow();
          expect(screen.getByTestId('maplibre-map', MAP_PAGE)).toBeTruthy();
        });
      });
    });

    // The surface reports a tap as a bridge message, so a press test drives the
    // same message the page would post rather than a renderer-specific event.
  });

  describe('detailMapOfflineStyle', () => {
    beforeAll(() => {
      useVariant('veloqrs', 1);
      useVariant('@/shared/app', 1);
      useVariant('expo-location', 1);
      useVariant('@/features/maps/components/MapSurface', 1);
      useVariant('@/features/maps/lib/htmlBuilders/mapSurface', 1);
      useVariant('react-i18next', 1);
      useVariant('@/shared/app/NetworkContext', 1);
      useVariant('@/features/settings/stores/MapPreferencesContext', 1);
    });

    /**
     * Scenario: satellite is chosen for a sport, then the radio goes off.
     *
     * Expected behaviour: the inline section and route detail maps hand the
     * theme's vector basemap to their surface, and satellite again once online.
     * A detail map's layers menu names the styles and one tap sets the one named, with
     * satellite shown disabled offline. The full-screen round button steps on from the basemap
     * drawn, so a tap offline changes what is on screen rather than re-choosing the base shown.
     */

    // The stubbed connection is not a context, so a fresh prop is what re-renders the memoised view.

    describe.each(Object.keys(views))('%s detail map offline style', (name) => {
      beforeEach(() => {
        mockOnline = true;
        mockSurfaceStyles.length = 0;
      });

      const tree = () => (
        <SafeAreaProvider initialMetrics={METRICS}>{views[name]()}</SafeAreaProvider>
      );

      it('draws the vector basemap offline and satellite on return', async () => {
        mockOnline = false;
        const { rerender } = await render(tree());
        expect(mockSurfaceStyles.at(-1)).toBe('light');

        mockOnline = true;
        await rerender(tree());
        expect(mockSurfaceStyles.at(-1)).toBe('satellite');
      });
    });

    describe.each(Object.keys(toggles))('%s map style toggle offline', (name) => {
      beforeEach(() => {
        mockOnline = false;
        mockSurfaceStyles.length = 0;
      });

      const tree = () => (
        <SafeAreaProvider initialMetrics={METRICS}>{toggles[name].view()}</SafeAreaProvider>
      );

      it('changes the drawn basemap with satellite chosen', async () => {
        await render(tree());
        expect(mockSurfaceStyles.at(-1)).toBe('light');

        await pressStyle(toggles[name].toggle, 'dark');
        expect(mockSurfaceStyles.at(-1)).toBe('dark');

        // The full-screen button chooses satellite again, drawn as the theme's basemap offline.
        await pressStyle(toggles[name].toggle, 'light');
        expect(mockSurfaceStyles.at(-1)).toBe('light');
      });

      it('draws the chosen style once back online', async () => {
        const { rerender } = await render(tree());
        await pressStyle(toggles[name].toggle, 'dark');
        mockOnline = true;
        await rerender(tree());
        expect(mockSurfaceStyles.at(-1)).toBe('dark');
      });
    });

    describe.each(['section', 'route'])('%s map layers menu offline', (name) => {
      beforeEach(() => {
        mockOnline = false;
        mockSurfaceStyles.length = 0;
      });

      it('marks the drawn basemap and shows satellite disabled', async () => {
        await render(
          <SafeAreaProvider initialMetrics={METRICS}>{toggles[name].view()}</SafeAreaProvider>
        );
        await fireEvent.press(screen.getByTestId(`${name}-map-layers`));

        const segment = (style: MapStyleType) =>
          screen.getByTestId(`${toggles[name].toggle}-${style}`).props.accessibilityState;
        expect(segment('light')).toMatchObject({ selected: true });
        expect(segment('satellite')).toMatchObject({ disabled: true });

        await fireEvent.press(screen.getByTestId(`${toggles[name].toggle}-satellite`));
        expect(mockSurfaceStyles.at(-1)).toBe('light');
      });
    });

    describe.each(Object.keys(toggles))('%s map style toggle online', (name) => {
      beforeEach(() => {
        mockOnline = true;
        mockSurfaceStyles.length = 0;
      });

      const tree = () => (
        <SafeAreaProvider initialMetrics={METRICS}>{toggles[name].view()}</SafeAreaProvider>
      );

      it('sets each basemap and satellite again', async () => {
        await render(tree());
        expect(mockSurfaceStyles.at(-1)).toBe('satellite');

        await pressStyle(toggles[name].toggle, 'light');
        expect(mockSurfaceStyles.at(-1)).toBe('light');

        await pressStyle(toggles[name].toggle, 'dark');
        expect(mockSurfaceStyles.at(-1)).toBe('dark');

        await pressStyle(toggles[name].toggle, 'satellite');
        expect(mockSurfaceStyles.at(-1)).toBe('satellite');
      });
    });
  });
});
