import React from 'react';
import { View } from 'react-native';
import { render, fireEvent, screen, act } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { RouteMapView } from '@/features/routes/components/RouteMapView';
import type { RoutePoint } from '@/types';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { RecordingMap } from '@/features/recording/components/RecordingMap';
import { PreviewMapView } from '@/features/routes/components/preview/PreviewMapView';
import { GroupingPreviewMap } from '@/features/routes/components/preview/GroupingPreviewMap';
import { HomeRadiusMap } from '@/features/maps/components/HomeRadiusMap';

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
    () => require('@/__tests__/__shared__/veloqrsStub'),
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides({
        decodeCoords: () => [
          { longitude: 7.447, latitude: 46.948 },
          { longitude: 7.448, latitude: 46.949 },
        ],
      }),
  ])
);

jest.mock('@/features/settings/stores/MapPreferencesContext', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/stores/MapPreferencesContext',
    [
      () => ({
        useMapPreferences: () => ({
          preferences: { defaultStyle: 'light' },
          getStyleForActivity: () => 'light',
        }),
      }),
      () => ({
        useMapPreferences: () => ({
          preferences: { defaultStyle: 'smart', smartFallback: 'theme' },
          getStyleForActivity: () => 'smart',
        }),
      }),
      () => ({
        useMapPreferences: () => ({
          preferences: { defaultStyle: 'light' },
          getStyleForActivity: () => 'light',
          getTerrain3DMode: () => 'off',
        }),
      }),
    ]
  )
);

jest.mock('@/shared/app', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app', [
    () => ({
      useTheme: () => ({ isDark: false }),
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
      requestForegroundPermissionsAsync: jest.fn().mockResolvedValue({ status: 'denied' }),
      getCurrentPositionAsync: jest.fn(),
      Accuracy: { Balanced: 3 },
    }),
    () => jest.requireActual('expo-location'),
  ])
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
    () => ({ useIsOnline: () => true }),
  ])
);

jest.mock('@/features/maps/components/MapSurface', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/maps/components/MapSurface',
    [
      () => jest.requireActual('@/features/maps/components/MapSurface'),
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
    ]
  )
);

jest.mock('expo-router', () => {
  const { useSyncExternalStore } = jest.requireActual('react');
  return {
    ...jest.requireActual('expo-router'),
    useIsFocused: () =>
      useSyncExternalStore(
        (listener: () => void) => {
          mockFocus.listeners.add(listener);
          return () => mockFocus.listeners.delete(listener);
        },
        () => mockFocus.focused
      ),
  };
});

jest.mock('react-native-webview', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-native-webview', [
    () => ({
      get WebView() {
        return mockWebView;
      },
    }),
    () => ({
      get WebView() {
        return mockWebViewRouteMapScrub;
      },
    }),
  ])
);

jest.mock('@/features/maps/components/BaseMapView', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/maps/components/BaseMapView',
    [
      () => jest.requireActual('@/features/maps/components/BaseMapView'),
      () => {
        const { View: MockView } = jest.requireActual('react-native');
        return { BaseMapView: () => <MockView testID="fullscreen-map" /> };
      },
    ],
    1
  )
);

jest.mock('@/shared/app/useTheme', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/app/useTheme',
    [
      () => jest.requireActual('@/shared/app/useTheme'),
      () => ({
        useTheme: () => ({ isDark: false }),
      }),
    ],
    1
  )
);

jest.mock('@/features/maps/lib/mapSurfacePatch', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/maps/lib/mapSurfacePatch',
    [
      () => jest.requireActual('@/features/maps/lib/mapSurfacePatch'),
      () => {
        const actual = jest.requireActual('@/features/maps/lib/mapSurfacePatch');
        return {
          ...actual,
          createSurfacePatcher: () => {
            const patcher = actual.createSurfacePatcher();
            return {
              ...patcher,
              next: (specs: unknown) => {
                const result = patcher.next(specs);
                mockPatches.push(result);
                return result;
              },
            };
          },
        };
      },
    ],
    1
  )
);

const MAP_PAGE = { includeHiddenElements: true };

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

function routeGroup(signature: { points: RoutePoint[]; distance: number } | null | undefined) {
  return {
    id: 'route-1',
    name: 'Morning loop',
    signature,
    activityIds: ['a1', 'a2'],
    activityCount: 2,
    type: 'Ride' as const,
  };
}

function renderRoute(props: Partial<React.ComponentProps<typeof RouteMapView>> = {}) {
  return render(
    <SafeAreaProvider initialMetrics={METRICS}>
      <RouteMapView routeGroup={routeGroup({ points: POINTS, distance: 4200 })} {...props} />
    </SafeAreaProvider>
  );
}

const mockSurfaceStyles: string[] = [];

interface Page {
  html: string[];
  injected: string[];
  reloads: number;
  onMessage: (event: { nativeEvent: { data: string } }) => void;
}

const mockPages = new Map<string, Page>();

const mockFocus = { focused: true, listeners: new Set<() => void>() };

const mockWebView = React.forwardRef(function MockWebView(
  props: {
    testID?: string;
    onMessage: (event: { nativeEvent: { data: string } }) => void;
    source: { html: string };
  },
  ref: React.Ref<unknown>
) {
  const id = props.testID ?? 'webview';
  const page = mockPages.get(id) ?? {
    html: [],
    injected: [],
    reloads: 0,
    onMessage: props.onMessage,
  };
  mockPages.set(id, page);
  page.onMessage = props.onMessage;
  if (page.html[page.html.length - 1] !== props.source.html) page.html.push(props.source.html);
  React.useImperativeHandle(ref, () => ({
    injectJavaScript: (script: string) => page.injected.push(script),
    reload: () => {
      page.reloads++;
    },
    stopLoading: () => {},
  }));
  return <View testID={props.testID} />;
});

const POINTSCoveredScreenMapRelease: RoutePoint[] = Array.from({ length: 12 }, (_, i) => ({
  lat: 46.948 + i * 0.001,
  lng: 7.447 + i * 0.001,
}));

const TRACK: [number, number][] = POINTSCoveredScreenMapRelease.map((p) => [p.lat, p.lng]);

function page(id: string): Page {
  const found = mockPages.get(id);
  if (!found) throw new Error(`page ${id} did not mount`);
  return found;
}

async function post(id: string, message: Record<string, unknown>): Promise<void> {
  await act(() => page(id).onMessage({ nativeEvent: { data: JSON.stringify(message) } }));
}

async function setFocused(focused: boolean): Promise<void> {
  await act(() => {
    mockFocus.focused = focused;
    mockFocus.listeners.forEach((listener) => listener());
  });
}

function rebuilds(id: string): number {
  return page(id).reloads + page(id).html.length - 1;
}

function released(id: string): boolean {
  return page(id).injected.some((script) => script.includes('map.remove()'));
}

function routeMap(props: Partial<React.ComponentProps<typeof RouteMapView>> = {}) {
  return (
    <SafeAreaProvider initialMetrics={METRICS}>
      <RouteMapView
        routeGroup={{
          id: 'route-1',
          name: 'Harbour loop',
          signature: { points: POINTSCoveredScreenMapRelease, distance: 4200 },
          activityIds: ['a1', 'a2'],
          activityCount: 2,
          type: 'Ride',
        }}
        {...props}
      />
    </SafeAreaProvider>
  );
}

const SCREENS: { name: string; pageId: string; element: () => React.ReactElement }[] = [
  { name: 'route detail hero', pageId: 'maplibre-map', element: () => routeMap() },
  {
    name: 'recording map',
    pageId: 'maplibre-map',
    element: () => (
      <RecordingMap coordinates={TRACK} currentLocation={{ latitude: 46.95, longitude: 7.45 }} />
    ),
  },
  {
    name: 'section preview map',
    pageId: 'preview-map',
    element: () => (
      <PreviewMapView
        result={null}
        currentSections={[]}
        centre={null}
        selectedId={null}
        showCurrent
        showRemoved
        onToggleCurrent={jest.fn()}
        onToggleRemoved={jest.fn()}
        onSelect={jest.fn()}
      />
    ),
  },
  {
    name: 'grouping preview map',
    pageId: 'grouping-preview-map',
    element: () => (
      <GroupingPreviewMap
        routes={[{ groupId: 'g1', encodedPolyline: new ArrayBuffer(0) }]}
        centre={null}
        painted={[]}

        mapStyle="light"
      />
    ),
  },
  {
    name: 'home radius map',
    pageId: 'maplibre-map',
    element: () => <HomeRadiusMap home={[7.45, 46.95]} radiusM={200} onMove={jest.fn()} />,
  },
];

interface PageRouteMapScrub {
  onMessage: (event: { nativeEvent: { data: string } }) => void;
}

const mockPagesRouteMapScrub = new Map<string, PageRouteMapScrub>();

const mockPatches: { patch: Record<string, unknown> | null; serialised: number }[] = [];

const mockWebViewRouteMapScrub = React.forwardRef(function MockWebView(
  props: {
    testID?: string;
    onMessage: (event: { nativeEvent: { data: string } }) => void;
  },
  ref: React.Ref<unknown>
) {
  const id = props.testID ?? 'webview';
  mockPagesRouteMapScrub.set(id, { onMessage: props.onMessage });
  React.useImperativeHandle(ref, () => ({
    injectJavaScript: () => {},
    reload: () => {},
    stopLoading: () => {},
  }));
  return <View />;
});

const trace = (offset: number): RoutePoint[] =>
  Array.from({ length: 8 }, (_, i) => ({
    lat: 46.948 + i * 0.001 + offset,
    lng: 7.447 + i * 0.001,
  }));

const SIGNATURES = {
  a1: { points: trace(0) },
  a2: { points: trace(0.0001) },
  a3: { points: trace(0.0002) },
  a4: { points: trace(0.0003) },
};

const ROUTERouteMapScrub = {
  id: 'route-1',
  name: 'Morning loop',
  signature: { points: trace(0), distance: 4200 },
  activityIds: Object.keys(SIGNATURES),
  activityCount: 4,
  type: 'Ride' as const,
};

const map = (highlightedActivityId: string | null) => (
  <SafeAreaProvider initialMetrics={METRICS}>
    <RouteMapView
      routeGroup={ROUTERouteMapScrub}
      interactive
      activitySignatures={SIGNATURES}
      highlightedActivityId={highlightedActivityId}
    />
  </SafeAreaProvider>
);

afterAll(settleVariants);

describe('RouteMapView', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('@/features/settings/stores/MapPreferencesContext', 0);
    useVariant('@/shared/app', 0);
    useVariant('expo-location', 0);
    useVariant('react-i18next', 0);
    useVariant('@/shared/app/NetworkContext', 0);
    useVariant('@/features/maps/components/MapSurface', 0);
    useVariant('react-native-webview', 0);
    useVariant('@/features/maps/components/BaseMapView', 0);
    useVariant('@/shared/app/useTheme', 0);
    useVariant('@/features/maps/lib/mapSurfacePatch', 0);
  });

  describe('RouteMapView', () => {
    beforeAll(() => {
      useVariant('@/features/settings/stores/MapPreferencesContext', 0);
      useVariant('@/shared/app', 0);
      useVariant('react-i18next', 0);
      useVariant('@/shared/app/NetworkContext', 0);
      useVariant('@/features/maps/components/MapSurface', 0);
    });

    /**
     * Scenario: the route detail hero map is rendered for route groups whose
     * signature may be missing, empty or partly invalid.
     *
     * Expected behaviour: a usable route renders `route-map-container` and can open
     * fullscreen, and a route with nothing to draw falls back to the placeholder
     * instead of throwing.
     */

    // The map page is hidden from screen readers, so a query reaching it includes hidden elements.

    describe('RouteMapView', () => {
      it('opens fullscreen on tap when fullscreen is enabled', async () => {
        await renderRoute({ enableFullscreen: true });

        expect(screen.queryByTestId('map-fullscreen-close')).toBeNull();

        await fireEvent.press(screen.getByTestId('route-map-container'));

        expect(screen.getByTestId('map-fullscreen-close')).toBeTruthy();

        await fireEvent.press(screen.getByTestId('map-fullscreen-close'));
        expect(screen.queryByTestId('map-fullscreen-close')).toBeNull();
      });

      it('calls the press handler instead of opening fullscreen', async () => {
        const onPress = jest.fn();
        await renderRoute({ onPress });

        await fireEvent.press(screen.getByTestId('route-map-container'));

        expect(onPress).toHaveBeenCalledTimes(1);
        expect(screen.queryByTestId('map-fullscreen-close')).toBeNull();
      });

      it('draws only the layers button on an interactive map at rest, with style and 3D as its rows', async () => {
        await renderRoute({ interactive: true });

        expect(screen.getByTestId('route-map-controls')).toBeTruthy();
        expect(screen.getByTestId('route-map-layers')).toBeTruthy();
        expect(screen.queryByTestId('route-map-compass')).toBeNull();
        expect(screen.queryByTestId('route-map-fullscreen')).toBeNull();

        await fireEvent.press(screen.getByTestId('route-map-layers'));
        expect(screen.getByTestId('route-map-style-toggle')).toBeTruthy();
        expect(screen.getByTestId('route-map-3d-toggle')).toBeTruthy();
      });

      it('draws no control column on a preview map', async () => {
        await renderRoute();

        expect(screen.queryByTestId('route-map-controls')).toBeNull();
      });

      describe('degenerate input', () => {
        it('falls back to a placeholder when the signature is missing', async () => {
          await renderRoute({ routeGroup: routeGroup(null) });

          expect(screen.queryByTestId('route-map-container')).toBeNull();
          expect(screen.queryByTestId('maplibre-map', MAP_PAGE)).toBeNull();
        });

        it('falls back to a placeholder for an empty point list', async () => {
          await renderRoute({ routeGroup: routeGroup({ points: [], distance: 0 }) });

          expect(screen.queryByTestId('route-map-container')).toBeNull();
        });

        it('renders a single-point route without a line', async () => {
          await expect(
            (async () =>
              renderRoute({ routeGroup: routeGroup({ points: [POINTS[0]], distance: 0 }) }))()
          ).resolves.not.toThrow();
        });

        it('drops non-finite points rather than throwing', async () => {
          const dirty: RoutePoint[] = [
            { lat: NaN, lng: 7.447 },
            { lat: 46.949, lng: Infinity },
            ...POINTS,
          ];

          await expect(
            (async () => renderRoute({ routeGroup: routeGroup({ points: dirty, distance: 1 }) }))()
          ).resolves.not.toThrow();
          expect(screen.getByTestId('route-map-container')).toBeTruthy();
        });

        it('ignores activity signatures that are too short to draw', async () => {
          await expect(
            (async () =>
              renderRoute({
                activitySignatures: { a1: { points: [POINTS[0]] }, a2: { points: [] } },
                highlightedActivityId: 'a1',
              }))()
          ).resolves.not.toThrow();
          expect(screen.getByTestId('route-map-container')).toBeTruthy();
        });

        it('ignores a highlighted activity that has no trace', async () => {
          await expect(
            (async () => renderRoute({ highlightedActivityId: 'missing' }))()
          ).resolves.not.toThrow();
          expect(screen.getByTestId('route-map-container')).toBeTruthy();
        });
      });
    });
  });
});

describe('coveredScreenMapRelease', () => {
  beforeAll(() => {
    useVariant('veloqrs', 1);
    useVariant('@/features/settings/stores/MapPreferencesContext', 2);
    useVariant('@/shared/app', 1);
    useVariant('expo-location', 1);
    useVariant('react-i18next', 1);
    useVariant('@/shared/app/NetworkContext', 0);
    useVariant('@/features/maps/components/MapSurface', 0);
    useVariant('react-native-webview', 0);
    useVariant('@/features/maps/components/BaseMapView', 1);
    useVariant('@/shared/app/useTheme', 1);
    useVariant('@/features/maps/lib/mapSurfacePatch', 0);
  });

  /**
   * Scenario: the route detail hero, the recording map, the two preview maps and
   * the home radius map each sit on a stack screen, and the athlete opens another
   * screen over it. The route hero also sits under its own fullscreen map.
   * Expected behaviour: the covered page receives the release script and is
   * rebuilt once when its screen is shown again; the route hero is released while
   * its fullscreen map is open and rebuilt once when it closes.
   */

  // The fullscreen map is a page of its own; only the hero under it is watched.

  /** Reloads plus pages loaded after the first. */

  beforeEach(() => {
    mockPages.clear();
    mockFocus.focused = true;
  });

  describe.each(SCREENS)('the $name on a covered screen', ({ pageId, element }) => {
    it('releases the page on blur and rebuilds it once on focus', async () => {
      const view = await render(element());
      await post(pageId, { type: 'mapReady' });
      expect(released(pageId)).toBe(false);

      await setFocused(false);
      expect(released(pageId)).toBe(true);
      expect(rebuilds(pageId)).toBe(0);

      await setFocused(true);
      expect(rebuilds(pageId)).toBe(1);
      await view.unmount();
    });

    it('does nothing to the page while its screen stays shown', async () => {
      const view = await render(element());
      await post(pageId, { type: 'mapReady' });

      await setFocused(true);

      expect(released(pageId)).toBe(false);
      expect(rebuilds(pageId)).toBe(0);
      await view.unmount();
    });
  });

  describe('the route detail hero under its own fullscreen map', () => {
    it('is released while fullscreen is open and rebuilt once when it closes', async () => {
      const view = await render(routeMap({ enableFullscreen: true }));
      await post('maplibre-map', { type: 'mapReady' });

      await fireEvent.press(view.getByTestId('route-map-container'));
      expect(view.getByTestId('fullscreen-map')).toBeTruthy();
      expect(released('maplibre-map')).toBe(true);
      expect(rebuilds('maplibre-map')).toBe(0);

      await act(() => {
        view.UNSAFE_getByProps({ visible: true }).props.onRequestClose();
      });
      expect(view.queryByTestId('fullscreen-map')).toBeNull();
      expect(rebuilds('maplibre-map')).toBe(1);
      await view.unmount();
    });
  });
});

describe('routeMapScrub', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('@/features/settings/stores/MapPreferencesContext', 0);
    useVariant('@/shared/app', 0);
    useVariant('expo-location', 0);
    useVariant('react-i18next', 0);
    useVariant('@/shared/app/NetworkContext', 0);
    useVariant('@/features/maps/components/MapSurface', 0);
    useVariant('react-native-webview', 1);
    useVariant('@/features/maps/components/BaseMapView', 0);
    useVariant('@/shared/app/useTheme', 0);
    useVariant('@/features/maps/lib/mapSurfacePatch', 1);
  });

  /**
   * Scenario: the athlete scrubs the route chart, which moves the highlighted
   * attempt on every tick, while the route map is up.
   *
   * Expected behaviour: the traces of every attempt cross to the page once. A
   * tick sends the highlight and its endpoints, and the faded layer filters the
   * highlighted attempt out instead of the trace collection being rebuilt.
   */

  beforeEach(() => {
    jest.useFakeTimers();
    mockPagesRouteMapScrub.clear();
    mockPatches.length = 0;
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe('scrubbing the route chart', () => {
    const start = async () => {
      const view = await render(map('a1'));
      const page = mockPagesRouteMapScrub.get('maplibre-map');
      if (!page) throw new Error('the map did not mount');
      await act(() =>
        page.onMessage({ nativeEvent: { data: JSON.stringify({ type: 'mapReady' }) } })
      );
      mockPatches.length = 0;
      return view;
    };

    it('filters the highlighted attempt out of the faded layer', async () => {
      const view = await start();
      mockPatches.length = 0;
      await view.rerender(map('a3'));
      await act(() => {
        jest.advanceTimersByTime(20);
      });

      const layers = mockPatches.flatMap(
        (p) => (p.patch?.layers ?? []) as { id: string; filter?: unknown }[]
      );
      const faded = layers.find((l) => l.id === 'faded-traces-line');
      expect(faded?.filter).toEqual(['!=', ['get', 'id'], 'a3']);
    });
  });
});
