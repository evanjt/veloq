import React from 'react';
import { AppState, View, Platform } from 'react-native';
import {
  act,
  render,
  fireEvent,
  screen,
  isHiddenFromAccessibility,
} from '@testing-library/react-native';
import type { ReactTestInstance } from 'react-test-renderer';
import {
  MapSurface,
  MAP_SURFACE_UNAVAILABLE_TEST_ID,
  MAP_SURFACE_TEST_ID,
  type MapSurfaceProps,
  type MapSurfaceRef,
} from '@/features/maps/components/MapSurface';
import {
  releaseMountedSurfaces,
  rebuildReleasedSurfaces,
} from '@/features/maps/lib/mapSurfaceRegistry';
import type { MapTerrainSpec } from '@/features/maps/lib/htmlBuilders';
import {
  TerrainSnapshotWebView,
  type TerrainSnapshotWebViewRef,
} from '@/features/maps/components/TerrainSnapshotWebView';
import {
  RENDERER_CRASH_LIMIT,
  RENDERER_CRASH_WINDOW_MS,
  RENDERER_RESTART_STAGGER_MS,
} from '@/features/maps/lib/rendererRecovery';
import { recordCrash } from '@/shared/debug/crashLog';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { WebView } from 'react-native-webview';
import { KeyboardFocusBlock } from '@/shared/ui/KeyboardFocusBlock';

jest.mock('react-native-webview', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-native-webview', [
    () => ({
      get WebView() {
        return mockWebView;
      },
    }),
    () => ({
      get WebView() {
        return mockWebViewMapReduceMotionInjection;
      },
    }),
    () => ({
      get WebView() {
        return mockWebViewMapStyleSurvivesReload;
      },
    }),
    () => ({
      get WebView() {
        return mockWebViewRendererCrashRecovery;
      },
    }),
    () => require('@/__tests__/__shared__/setupStandIns').webViewStandIn(),
  ])
);

jest.mock('veloqrs', () => require('@/__tests__/__shared__/veloqrsStub'));

jest.mock('@/shared/app', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app', [
    () => ({ useTheme: () => mockTheme }),
    () => ({ useTheme: () => ({ isDark: true }) }),
    () => ({
      useTheme: () => ({ isDark: true }),
    }),
    () => ({
      useTheme: () => ({ isDark: true, colors: { background: '#000' } }),
    }),
    () => ({
      useTheme: () => ({ isDark: true, colors: require('@/theme').darkColors }),
    }),
  ])
);

jest.mock('@/shared/ui/reduceMotion', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/ui/reduceMotion',
    [
      () => jest.requireActual('@/shared/ui/reduceMotion'),
      () => {
        const actual = jest.requireActual('@/shared/ui/reduceMotion');
        const { useSyncExternalStore } = jest.requireActual('react');
        const subscribe = (listener: () => void) => {
          mockSetting.listeners.add(listener);
          return () => mockSetting.listeners.delete(listener);
        };
        return {
          ...actual,
          useReduceMotion: () => useSyncExternalStore(subscribe, () => mockSetting.value),
        };
      },
    ],
    1
  )
);

jest.mock('@/shared/debug/crashLog', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/debug/crashLog',
    [
      () => jest.requireActual('@/shared/debug/crashLog'),
      () => ({
        ...jest.requireActual('@/shared/debug/crashLog'),
        recordCrash: jest.fn(),
      }),
    ],
    1
  )
);

jest.mock('@/features/maps/lib/storage/terrainPreviewCache', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/maps/lib/storage/terrainPreviewCache',
    [
      () => jest.requireActual('@/features/maps/lib/storage/terrainPreviewCache'),
      () => ({
        hasTerrainPreview: () => false,
        isTerrainPreviewDowngraded: () => false,
        saveTerrainPreview: jest.fn(async () => 'file:///snap.jpg'),
      }),
    ],
    1
  )
);

type WebViewMessage = (event: { nativeEvent: { data: string } }) => void;

const mockInjected: string[] = [];

const mockReload = jest.fn();

const mockTheme = { isDark: true };

let mockOnMessage: WebViewMessage | null = null;

let mockAndroidLayerType: string | undefined;

const mockWebView = React.forwardRef(function MockWebView(
  props: { onMessage: WebViewMessage; androidLayerType?: string },
  ref: React.Ref<{
    injectJavaScript: (script: string) => void;
    reload: () => void;
    stopLoading: () => void;
  }>
) {
  mockOnMessage = props.onMessage;
  mockAndroidLayerType = props.androidLayerType;
  React.useImperativeHandle(ref, () => ({
    injectJavaScript: (script: string) => mockInjected.push(script),
    reload: mockReload,
    stopLoading: () => {},
  }));
  return <View />;
});

const CAMERA = { center: [7.448, 46.949] as [number, number], zoom: 12 };

async function post(message: object): Promise<void> {
  await act(() => mockOnMessage?.({ nativeEvent: { data: JSON.stringify(message) } }));
}

const injected: string[] = [];

const pages: string[] = [];

let onMessage: ((event: { nativeEvent: { data: string } }) => void) | null = null;

const mockWebViewMapReduceMotionInjection = React.forwardRef(function MockWebView(
  props: {
    onMessage: (event: { nativeEvent: { data: string } }) => void;
    source?: { html?: string };
  },
  ref: React.Ref<unknown>
) {
  onMessage = props.onMessage;
  const html = props.source?.html;
  if (html && pages[pages.length - 1] !== html) pages.push(html);
  React.useImperativeHandle(ref, () => ({
    injectJavaScript: (script: string) => injected.push(script),
    reload: () => {},
    stopLoading: () => {},
  }));
  return <View />;
});

const mockSetting = {
  value: false,
  listeners: new Set<() => void>(),
};

async function changeSetting(enabled: boolean): Promise<void> {
  await act(() => {
    mockSetting.value = enabled;
    mockSetting.listeners.forEach((listener) => listener());
  });
}

async function ready(): Promise<void> {
  await act(() => onMessage?.({ nativeEvent: { data: JSON.stringify({ type: 'mapReady' }) } }));
}

const told = (enabled: boolean) =>
  injected.filter((script) => script.includes(`window._veloqReduceMotion = ${enabled};`));

const SURFACES: [string, () => React.ReactElement][] = [
  [
    '2D surface',
    () => (
      <MapSurface
        mapStyle="light"
        initialCamera={{ center: [7.448, 46.949], zoom: 12 }}
        sources={{}}
        layers={[]}
      />
    ),
  ],
];

const mockWebViewMapStyleSurvivesReload = React.forwardRef(function MockWebView(
  props: { onMessage: (event: { nativeEvent: { data: string } }) => void },
  ref: React.Ref<unknown>
) {
  onMessage = props.onMessage;
  React.useImperativeHandle(ref, () => ({
    injectJavaScript: (script: string) => injected.push(script),
    reload: () => {},
    stopLoading: () => {},
  }));
  return <View />;
});

type Style = 'light' | 'satellite';

const surfaces = {
  '2D': {
    element: (mapStyle: Style) => (
      <MapSurface
        mapStyle={mapStyle}
        initialCamera={{ center: [7.448, 46.949], zoom: 12 }}
        sources={{}}
        layers={[]}
      />
    ),
    swapsTo: (script: string, style: Style) =>
      script.includes('setStyle') && script.includes(style === 'satellite' ? 'satellite' : 'light'),
  },
} as const;

interface MockProps {
  onMessage: (event: { nativeEvent: { data: string } }) => void;
  onRenderProcessGone?: () => void;
  onContentProcessDidTerminate?: () => void;
  source: { html: string };
}

const live: { props: MockProps }[] = [];

let mountedEver = 0;

const reload = jest.fn();

const mockWebViewRendererCrashRecovery = React.forwardRef(function MockWebView(
  props: MockProps,
  ref: React.Ref<{
    injectJavaScript: (script: string) => void;
    reload: () => void;
    stopLoading: () => void;
  }>
) {
  const entry = React.useRef({ props });
  entry.current.props = props;
  React.useEffect(() => {
    const mine = entry.current;
    live.push(mine);
    mountedEver++;
    return () => {
      live.splice(live.indexOf(mine), 1);
    };
  }, []);
  React.useImperativeHandle(ref, () => ({
    injectJavaScript: () => {},
    reload,
    stopLoading: () => {},
  }));
  return <View />;
});

const originalOs = Platform.OS;

let clock = Date.now();

async function die(view: { props: MockProps }) {
  await act(() => {
    if (Platform.OS === 'android') view.props.onRenderProcessGone?.();
    else view.props.onContentProcessDidTerminate?.();
  });
}

async function settle() {
  await act(() => jest.advanceTimersByTime(RENDERER_RESTART_STAGGER_MS * 8));
}

async function dieUntilSpent(current: () => { props: MockProps }) {
  for (let i = 0; i < RENDERER_CRASH_LIMIT; i++) {
    await die(current());
    await settle();
  }
  await die(current());
  await settle();
}

const surface2D = () => (
  <MapSurface
    mapStyle="light"
    initialCamera={{ center: [7.448, 46.949], zoom: 12 }}
    sources={{}}
    layers={[]}
  />
);

const MAP_PAGE = { includeHiddenElements: true };

function renderSurface(props: Partial<React.ComponentProps<typeof MapSurface>> = {}) {
  return render(
    <MapSurface
      mapStyle="light"
      initialCamera={{ center: [7.448, 46.949], zoom: 12 }}
      sources={{}}
      layers={[]}
      {...props}
    />
  );
}

const postMapSurfaceRealWebView = (message: object) =>
  fireEvent(screen.getByTestId(MAP_SURFACE_TEST_ID, MAP_PAGE), 'message', {
    nativeEvent: { data: JSON.stringify(message) },
  });

function webViewsBlocked(): boolean[] {
  return screen.UNSAFE_getAllByType(WebView).map((webView) => {
    for (let node = webView.parent; node; node = node.parent) {
      if (node.type === KeyboardFocusBlock) return true;
    }
    return false;
  });
}

function webViewsHidden(): boolean[] {
  return screen.UNSAFE_getAllByType(WebView).map((webView) => {
    for (let node = webView.parent; node; node = node.parent) {
      if (
        node.props.importantForAccessibility === 'no-hide-descendants' &&
        node.props.accessibilityElementsHidden === true
      ) {
        return true;
      }
    }
    return false;
  });
}

function accessibleElements(): ReactTestInstance[] {
  return screen.root
    .findAll((node) => typeof node.type === 'string')
    .filter(
      (node) =>
        (node.props.accessible === true ||
          node.props.accessibilityLabel != null ||
          node.props.accessibilityRole != null ||
          node.props.role != null) &&
        !isHiddenFromAccessibility(node)
    );
}

const SURFACE_PROPS: MapSurfaceProps = {
  mapStyle: 'light',
  initialCamera: { center: [7.448, 46.949], zoom: 12 },
  sources: {},
  layers: [],
};

afterAll(settleVariants);

describe('MapSurface', () => {
  beforeAll(() => {
    useVariant('react-native-webview', 0);
    useVariant('@/shared/app', 0);
    useVariant('@/shared/ui/reduceMotion', 1);
    useVariant('@/shared/debug/crashLog', 1);
    useVariant('@/features/maps/lib/storage/terrainPreviewCache', 1);
  });

  describe('MapSurface', () => {
    beforeAll(() => {
      useVariant('react-native-webview', 0);
      useVariant('@/shared/app', 0);
      useVariant('@/shared/ui/reduceMotion', 0);
      useVariant('@/shared/debug/crashLog', 0);
      useVariant('@/features/maps/lib/storage/terrainPreviewCache', 0);
    });

    beforeEach(() => {
      mockInjected.length = 0;
      mockReload.mockClear();
      mockOnMessage = null;
      mockTheme.isDark = true;
    });

    // Scenario: iOS Smart Invert is on, which inverts every view that does not opt out, so a map
    // page drawn in a WebView would show its imagery and route hues as a negative.
    // Expected behaviour: the WebView of the map surface sits inside a view that opts out, so the
    // map is drawn as it is.

    describe('a map surface under iOS Smart Invert', () => {
      function optsOutOfInvert(node: ReactTestInstance): boolean {
        for (let at: ReactTestInstance | null = node; at; at = at.parent) {
          if (at.props.accessibilityIgnoresInvertColors === true) return true;
        }
        return false;
      }

      beforeEach(() => {
        mockTheme.isDark = false;
      });

      vaultIt('keeps the map page out of the inversion', async () => {
        const { UNSAFE_root } = await render(
          <MapSurface mapStyle="satellite" initialCamera={CAMERA} sources={{}} layers={[]} />
        );

        expect(optsOutOfInvert(UNSAFE_root.findByType(mockWebView))).toBe(true);
      });
    });

    // Scenario: the process is a kill candidate in the background, and a 2D surface holds a MapLibre
    // instance and every texture in it.
    // Expected behaviour: the release reaches the page as a `map.remove()`, the surface then sends
    // nothing to a page with no map, and the rebuild on the next foreground reloads the page, whose
    // `mapReady` resends the whole spec.

    describe('MapSurface under memory pressure', () => {
      const SOURCE = {
        track: {
          kind: 'geojson' as const,
          data: { type: 'FeatureCollection' as const, features: [] },
        },
      };

      function renderSurface(sources: typeof SOURCE | Record<string, never> = SOURCE) {
        return render(
          <MapSurface mapStyle="light" initialCamera={CAMERA} sources={sources} layers={[]} />
        );
      }

      it('tears the map down on release and sends nothing more until the rebuild', async () => {
        const view = await renderSurface();
        await post({ type: 'mapReady' });
        const sentBefore = mockInjected.length;
        expect(sentBefore).toBeGreaterThan(0);

        expect(releaseMountedSurfaces()).toBe(1);
        expect(mockInjected[mockInjected.length - 1]).toContain('map.remove()');

        mockInjected.length = 0;
        await view.rerender(
          <MapSurface mapStyle="light" initialCamera={CAMERA} sources={{}} layers={[]} />
        );
        expect(mockInjected).toEqual([]);

        expect(rebuildReleasedSurfaces()).toBe(1);
        expect(mockReload).toHaveBeenCalledTimes(1);

        await post({ type: 'mapReady' });
        expect(mockInjected.length).toBeGreaterThan(0);
        await view.unmount();
      });

      vaultIt(
        'holds no offscreen hardware layer, which redraws whole on every pan frame',
        async () => {
          const view = await renderSurface();
          expect(mockAndroidLayerType).not.toBe('hardware');
          await view.unmount();
        }
      );

      it('is forgotten by the registry once unmounted', async () => {
        const view = await renderSurface();
        await view.unmount();
        expect(releaseMountedSurfaces()).toBe(0);
      });

      it('reloads a page after it reports a native release on return', async () => {
        Object.defineProperty(AppState, 'currentState', { configurable: true, value: 'active' });
        const view = await renderSurface();
        await post({ type: 'mapReady' });
        mockInjected.length = 0;

        await post({ type: 'nativeMapReleased' });

        expect(mockInjected).toEqual([]);
        expect(mockReload).toHaveBeenCalledTimes(1);
        expect(rebuildReleasedSurfaces()).toBe(0);
        await view.unmount();
      });
    });

    // Scenario: a cluster tap asks the map surface for the cluster's leaves while the page is not
    // ready, or while a live page never replies.
    // Expected behaviour: the caller is handed the empty answer, at once when there is no page to ask
    // and within the deadline when the page stays silent, so the tap handler behind the await goes on
    // to its fallback.

    describe('map surface requests always settle', () => {
      async function mount() {
        const surface = React.createRef<MapSurfaceRef>();
        const view = await render(
          <MapSurface
            ref={surface}
            mapStyle="light"
            initialCamera={CAMERA}
            sources={{}}
            layers={[]}
          />
        );
        return { surface, view };
      }

      const ready = () => post({ type: 'mapReady' });

      const clusterRequests = () => mockInjected.filter((script) => script.includes('cluster'));

      beforeEach(() => {
        jest.useFakeTimers();
      });

      afterEach(() => jest.useRealTimers());

      it('answers empty at once, without asking, before the page is ready', async () => {
        const { surface, view } = await mount();

        await expect(surface.current!.getClusterLeaves('clusters', 7)).resolves.toEqual([]);
        await expect(surface.current!.getClusterExpansionZoom('clusters', 7)).resolves.toBeNull();
        await expect(surface.current!.queryFeatures([10, 10], ['clusters'])).resolves.toEqual([]);
        expect(clusterRequests()).toEqual([]);
        await view.unmount();
      });

      it('answers empty when a ready page never replies', async () => {
        const { surface, view } = await mount();
        await ready();

        const leaves = surface.current!.getClusterLeaves('clusters', 7);
        const zoom = surface.current!.getClusterExpansionZoom('clusters', 7);
        expect(clusterRequests()).toHaveLength(2);

        await act(() => jest.advanceTimersByTime(5000));

        await expect(leaves).resolves.toEqual([]);
        await expect(zoom).resolves.toBeNull();
        await view.unmount();
      });

      it('passes the page answer through when it replies in time', async () => {
        const { surface, view } = await mount();
        await ready();

        const zoom = surface.current!.getClusterExpansionZoom('clusters', 7);
        const requestId = /req_\d+/.exec(clusterRequests()[0])![0];
        await post({ type: 'clusterExpansionZoom', requestId, zoom: 13 });

        await expect(zoom).resolves.toBe(13);
        await view.unmount();
      });
    });

    // Scenario: a screen tilts its 2D map over the terrain by setting the surface's terrain, and the
    // device has no elevation tiles.
    // Expected behaviour: turning terrain on or off ships the terrain alone, with no source or layer
    // re-sent, and the page's report that it has no elevation tiles reaches the caller with its
    // reason.

    describe('MapSurface terrain', () => {
      const SOURCES = {
        ride: {
          kind: 'geojson' as const,
          data: { type: 'FeatureCollection' as const, features: [] },
        },
      };
      const LAYERS = [{ id: 'ride-line', type: 'line' as const, source: 'ride' }];
      const TILTED: MapTerrainSpec = { exaggeration: 1.5, pitch: 60 };

      function surface(props: Partial<React.ComponentProps<typeof MapSurface>> = {}) {
        return (
          <MapSurface
            mapStyle="light"
            initialCamera={CAMERA}
            sources={SOURCES}
            layers={LAYERS}
            {...props}
          />
        );
      }

      const applied = () => mockInjected.filter((script) => script.includes('_veloq.apply('));

      vaultIt('ships terrain on and off alone, with no source or layer', async () => {
        const view = render(surface());
        await post({ type: 'mapReady' });
        mockInjected.length = 0;

        await act(() => view.rerender(surface({ terrain: TILTED })));

        expect(applied()).toHaveLength(1);
        expect(applied()[0]).toContain('"terrain":{"exaggeration":1.5,"pitch":60}');
        expect(applied()[0]).not.toContain('"sources"');
        expect(applied()[0]).not.toContain('"layers"');

        mockInjected.length = 0;
        await act(() => view.rerender(surface({ terrain: null })));

        expect(applied()).toHaveLength(1);
        expect(applied()[0]).toContain('"terrain":null');
      });

      vaultIt('sends the terrain with the whole spec when the page comes up', async () => {
        render(surface({ terrain: TILTED }));

        await post({ type: 'mapReady' });

        expect(applied()).toHaveLength(1);
        expect(applied()[0]).toContain('"terrain":{"exaggeration":1.5,"pitch":60}');
        expect(applied()[0]).toContain('"sources"');
      });

      vaultIt('hands the caller the page report of no elevation tiles', async () => {
        const onTerrainUnavailable = jest.fn();
        render(surface({ terrain: TILTED, onTerrainUnavailable }));
        await post({ type: 'mapReady' });

        await post({
          type: 'terrainUnavailable',
          reason: 'no terrain tiles: 4 failed, none delivered',
        });

        expect(onTerrainUnavailable).toHaveBeenCalledWith(
          'no terrain tiles: 4 failed, none delivered'
        );
      });
    });
  });

  describe('mapReduceMotionInjection', () => {
    beforeAll(() => {
      useVariant('react-native-webview', 1);
      useVariant('@/shared/app', 1);
      useVariant('@/shared/ui/reduceMotion', 1);
      useVariant('@/shared/debug/crashLog', 0);
      useVariant('@/features/maps/lib/storage/terrainPreviewCache', 0);
    });

    /**
     * Scenario: reduce motion is turned on while a map is on screen, or
     * while its page is still loading.
     *
     * Expected behaviour: the page is told the new setting by injection, without
     * being rebuilt, and a page that loaded through the change is told once it is
     * ready, so every later camera move reads the setting the athlete has now.
     */

    beforeEach(() => {
      injected.length = 0;
      pages.length = 0;
      onMessage = null;
      mockSetting.value = false;
      jest.useFakeTimers();
    });

    afterEach(() => jest.useRealTimers());

    describe.each(SURFACES)('%s follows the live reduce-motion setting', (_name, element) => {
      vaultIt('builds the page with the setting it has at mount', async () => {
        mockSetting.value = true;
        const view = await render(element());
        expect(pages).toHaveLength(1);
        expect(pages[0]).toMatch(/window\._veloqReduceMotion = true;/);
        await ready();
        expect(told(true)).toEqual([]);
        await view.unmount();
      });

      it('tells a ready page about a change, and does not rebuild it', async () => {
        const view = await render(element());
        await ready();

        await changeSetting(true);
        expect(told(true)).toHaveLength(1);

        await changeSetting(false);
        expect(told(false)).toHaveLength(1);
        expect(pages).toHaveLength(1);
        await view.unmount();
      });

      it('tells a page that was loading through the change once it is ready', async () => {
        const view = await render(element());
        await changeSetting(true);
        expect(told(true)).toEqual([]);

        await ready();
        expect(told(true)).toHaveLength(1);
        expect(pages).toHaveLength(1);
        await view.unmount();
      });
    });
  });

  describe('mapStyleSurvivesReload', () => {
    beforeAll(() => {
      useVariant('react-native-webview', 2);
      useVariant('@/shared/app', 2);
      useVariant('@/shared/ui/reduceMotion', 0);
      useVariant('@/shared/debug/crashLog', 0);
      useVariant('@/features/maps/lib/storage/terrainPreviewCache', 0);
    });

    /**
     * Scenario: the basemap is switched, then the page is rebuilt (reclaimer
     * rebuild) or the switch lands before the page first reports ready.
     * Expected behaviour: once the page reports ready it is moved to the style the
     * toggle shows.
     */

    beforeEach(() => {
      injected.length = 0;
      jest.useFakeTimers();
    });

    afterEach(() => jest.useRealTimers());

    describe.each(Object.entries(surfaces))(
      '%s style after the page is rebuilt',
      (_name, surface) => {
        it('re-applies the shown style when a released page is rebuilt', async () => {
          const view = await render(surface.element('light'));
          await ready();
          await view.rerender(surface.element('satellite'));
          expect(injected.some((s) => surface.swapsTo(s, 'satellite'))).toBe(true);

          releaseMountedSurfaces();
          rebuildReleasedSurfaces();
          injected.length = 0;
          await ready();

          expect(injected.some((s) => surface.swapsTo(s, 'satellite'))).toBe(true);
          await view.unmount();
        });

        it('applies a style chosen before the page first reports ready', async () => {
          const view = await render(surface.element('light'));
          await view.rerender(surface.element('satellite'));
          injected.length = 0;

          await ready();

          expect(injected.some((s) => surface.swapsTo(s, 'satellite'))).toBe(true);
          await view.unmount();
        });

        it('leaves the page alone when the shown style is the one it was built with', async () => {
          const view = await render(surface.element('light'));
          injected.length = 0;

          await ready();

          expect(injected.some((s) => s.includes('setStyle'))).toBe(false);
          await view.unmount();
        });
      }
    );
  });

  describe('rendererCrashRecovery', () => {
    beforeAll(() => {
      useVariant('react-native-webview', 3);
      useVariant('@/shared/app', 3);
      useVariant('@/shared/ui/reduceMotion', 0);
      useVariant('@/shared/debug/crashLog', 1);
      useVariant('@/features/maps/lib/storage/terrainPreviewCache', 1);
    });

    /**
     * Scenario: the renderer behind a map WebView dies. On Android the platform
     * says the view it belonged to can never be used again and must leave the
     * hierarchy, and one renderer can carry every map page at once, so every
     * surface hears of the same death together. A page that kills its renderer as
     * it loads dies again on every attempt.
     *
     * Expected behaviour: on Android each surface comes back as a new view and
     * never reloads the dead one, the surfaces that die together come back one
     * after another, and a surface that keeps dying stops trying: the 2D surface
     * shows its unavailable state, and a
     * snapshot worker stays down. iOS keeps reloading the view in place, which is
     * its own contract. Every death goes into the crash log.
     */

    /** Every view mounted and not yet unmounted, oldest first. */

    /** The test clock, which only moves forward from one test to the next. */

    /** The renderer death as the platform under test reports it, to one view. */

    /** Long enough for any restart already scheduled to have run. */

    /** One renderer death past the budget, inside one window, settling between. */

    beforeEach(() => {
      jest.useFakeTimers();
      live.length = 0;
      mountedEver = 0;
      reload.mockClear();
      (recordCrash as jest.Mock).mockClear();
      // The stagger is shared by every surface in the process, so a test starts
      // well clear of the last one's restarts.
      clock += RENDERER_CRASH_WINDOW_MS * 10;
      jest.setSystemTime(clock);
    });

    afterEach(() => {
      Platform.OS = originalOs;
      jest.useRealTimers();
    });

    describe('a map renderer dying on Android', () => {
      beforeEach(() => {
        Platform.OS = 'android';
      });

      it('brings the 2D surface back as a new view and never reloads the dead one', async () => {
        const view = await render(surface2D());
        const dead = live[0];
        expect(mountedEver).toBe(1);

        await die(dead);
        await settle();

        expect(reload).not.toHaveBeenCalled();
        expect(mountedEver).toBe(2);
        expect(live).toHaveLength(1);
        expect(live[0]).not.toBe(dead);
        expect(recordCrash).toHaveBeenCalledWith(
          expect.objectContaining({ source: 'webview-renderer', fatal: false })
        );
        await view.unmount();
      });

      it('shows the 2D surface unavailable and mounts nothing once it keeps dying', async () => {
        const view = await render(surface2D());

        await dieUntilSpent(() => live[0]);

        expect(mountedEver).toBe(RENDERER_CRASH_LIMIT + 1);
        expect(live).toHaveLength(0);
        expect(view.getByTestId(MAP_SURFACE_UNAVAILABLE_TEST_ID)).toBeTruthy();
        expect(reload).not.toHaveBeenCalled();
        expect(recordCrash).toHaveBeenCalledTimes(RENDERER_CRASH_LIMIT + 1);
        await view.unmount();
      });

      it('keeps recovering a surface whose deaths are a window apart', async () => {
        const view = await render(surface2D());

        for (let i = 0; i < RENDERER_CRASH_LIMIT + 2; i++) {
          await die(live[0]);
          await settle();
          await act(() => jest.advanceTimersByTime(RENDERER_CRASH_WINDOW_MS));
        }

        expect(live).toHaveLength(1);
        expect(view.queryByTestId(MAP_SURFACE_UNAVAILABLE_TEST_ID)).toBeNull();
        await view.unmount();
      });

      it('brings a snapshot worker back as a new view, and leaves it down once it keeps dying', async () => {
        const ref = React.createRef<TerrainSnapshotWebViewRef>();
        const view = await render(<TerrainSnapshotWebView ref={ref} />);
        expect(live).toHaveLength(2);
        const [first, second] = live;

        await die(first);
        await settle();

        expect(reload).not.toHaveBeenCalled();
        expect(mountedEver).toBe(3);
        expect(live).toHaveLength(2);
        expect(live).toContain(second);
        expect(live).not.toContain(first);

        const replaced = () => live.find((entry) => entry !== second)!;
        for (let i = 1; i < RENDERER_CRASH_LIMIT; i++) {
          await die(replaced());
          await settle();
        }
        await die(replaced());
        await settle();

        expect(live).toEqual([second]);
        expect(mountedEver).toBe(RENDERER_CRASH_LIMIT + 2);
        await view.unmount();
      });

      it('brings surfaces that die together back one after another', async () => {
        const flat = await render(surface2D());
        const second = await render(surface2D());
        const [a, b] = live;

        await die(a);
        await die(b);

        expect(mountedEver).toBe(3);
        await act(() => jest.advanceTimersByTime(RENDERER_RESTART_STAGGER_MS - 1));
        expect(mountedEver).toBe(3);
        await act(() => jest.advanceTimersByTime(1));
        expect(mountedEver).toBe(4);
        expect(live).not.toContain(a);
        expect(live).not.toContain(b);

        await flat.unmount();
        await second.unmount();
      });

      it('mounts nothing for a surface that unmounts while its restart waits', async () => {
        const first = await render(surface2D());
        const second = await render(surface2D());
        const [a, b] = live;
        await die(a);
        await die(b);
        const before = mountedEver;

        await second.unmount();
        await settle();

        expect(mountedEver).toBe(before);
        await first.unmount();
      });
    });

    describe('a map renderer dying on iOS', () => {
      beforeEach(() => {
        Platform.OS = 'ios';
      });

      it('reloads the 2D surface in place', async () => {
        const view = await render(surface2D());

        await die(live[0]);
        await settle();

        expect(reload).toHaveBeenCalledTimes(1);
        expect(mountedEver).toBe(1);
        await view.unmount();
      });

      it('stops reloading the 2D surface once it keeps dying', async () => {
        const view = await render(surface2D());

        await dieUntilSpent(() => live[0]);

        expect(reload).toHaveBeenCalledTimes(RENDERER_CRASH_LIMIT);
        expect(view.getByTestId(MAP_SURFACE_UNAVAILABLE_TEST_ID)).toBeTruthy();
        await view.unmount();
      });
    });
  });
});

describe('MapSurfaceRealWebView', () => {
  beforeAll(() => {
    useVariant('react-native-webview', 4);
    useVariant('@/shared/app', 2);
    useVariant('@/shared/ui/reduceMotion', 0);
    useVariant('@/shared/debug/crashLog', 0);
    useVariant('@/features/maps/lib/storage/terrainPreviewCache', 0);
  });

  // Mock split: react-native-webview is the global stand-in, where the main file captures a mocked WebView
  /**
   * Scenario: the MapLibre renderer comes from a CDN. With the radio off and a
   * cold WebView cache the page never draws, and every 2D surface built on it is
   * a blank rectangle with no error and no retry.
   *
   * Expected behaviour: MapSurface hears the page's `mapFailed`, and the WebView's
   * own load and HTTP errors, and shows a basemap-unavailable state instead of
   * nothing. A surface that loads normally never shows it, and a load that
   * arrives late clears it.
   */

  // The map page is hidden from screen readers, so a query reaching it includes hidden elements.

  describe('MapSurface basemap availability', () => {
    vaultIt('shows nothing extra on a surface that has not failed', async () => {
      await renderSurface();

      expect(screen.queryByTestId(MAP_SURFACE_UNAVAILABLE_TEST_ID)).toBeNull();
    });

    it('shows the unavailable state when the page reports it cannot load', async () => {
      const onMapFailed = jest.fn();
      await renderSurface({ onMapFailed });

      await postMapSurfaceRealWebView({ type: 'mapFailed', reason: 'ready timeout' });

      expect(screen.getByTestId(MAP_SURFACE_UNAVAILABLE_TEST_ID)).toBeTruthy();
      expect(onMapFailed).toHaveBeenCalledWith('ready timeout');
    });

    it('treats a WebView load error as a failure', async () => {
      const onMapFailed = jest.fn();
      await renderSurface({ onMapFailed });

      await fireEvent(screen.getByTestId(MAP_SURFACE_TEST_ID, MAP_PAGE), 'error', {
        nativeEvent: { description: 'net::ERR_NAME_NOT_RESOLVED' },
      });

      expect(screen.getByTestId(MAP_SURFACE_UNAVAILABLE_TEST_ID)).toBeTruthy();
      expect(onMapFailed).toHaveBeenCalled();
    });

    it('treats a WebView HTTP error as a failure', async () => {
      const onMapFailed = jest.fn();
      await renderSurface({ onMapFailed });

      await fireEvent(screen.getByTestId(MAP_SURFACE_TEST_ID, MAP_PAGE), 'httpError', {
        nativeEvent: { statusCode: 503, url: 'https://veloq.fit/' },
      });

      expect(screen.getByTestId(MAP_SURFACE_UNAVAILABLE_TEST_ID)).toBeTruthy();
      expect(onMapFailed).toHaveBeenCalled();
    });

    it('clears the unavailable state when the page loads after all', async () => {
      const onMapReady = jest.fn();
      await renderSurface({ onMapReady });

      await postMapSurfaceRealWebView({ type: 'mapFailed', reason: 'ready timeout' });
      expect(screen.getByTestId(MAP_SURFACE_UNAVAILABLE_TEST_ID)).toBeTruthy();

      await postMapSurfaceRealWebView({ type: 'mapReady' });

      expect(screen.queryByTestId(MAP_SURFACE_UNAVAILABLE_TEST_ID)).toBeNull();
      expect(onMapReady).toHaveBeenCalled();
    });

    it('reports the failure once, however many errors arrive', async () => {
      const onMapFailed = jest.fn();
      await renderSurface({ onMapFailed });

      await postMapSurfaceRealWebView({ type: 'mapFailed', reason: 'ready timeout' });
      await postMapSurfaceRealWebView({ type: 'mapFailed', reason: 'page error' });
      await fireEvent(screen.getByTestId(MAP_SURFACE_TEST_ID, MAP_PAGE), 'error', {
        nativeEvent: {},
      });

      expect(onMapFailed).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId(MAP_SURFACE_UNAVAILABLE_TEST_ID)).toBeTruthy();
    });

    it('can fail again after a recovery', async () => {
      const onMapFailed = jest.fn();
      await renderSurface({ onMapFailed });

      await postMapSurfaceRealWebView({ type: 'mapFailed', reason: 'ready timeout' });
      await postMapSurfaceRealWebView({ type: 'mapReady' });
      await postMapSurfaceRealWebView({ type: 'mapFailed', reason: 'style gone' });

      expect(onMapFailed).toHaveBeenCalledTimes(2);
      expect(screen.getByTestId(MAP_SURFACE_UNAVAILABLE_TEST_ID)).toBeTruthy();
    });
  });
});

vaultDescribe('mapWebViewKeyboardFocus', () => {
  beforeAll(() => {
    useVariant('react-native-webview', 4);
    useVariant('@/shared/app', 4);
    useVariant('@/shared/ui/reduceMotion', 0);
    useVariant('@/shared/debug/crashLog', 0);
    useVariant('@/features/maps/lib/storage/terrainPreviewCache', 0);
  });

  /**
   * Scenario: on Android a map WebView is a keyboard focus stop, and so is the
   * page's own canvas inside it. Neither draws a focus indication and neither
   * answers a key, since the map page turns its keyboard handling off, so a
   * keyboard user meets two invisible stops that do nothing. A screen reader
   * meets the same two, unnamed, and on the Feed they belong to the hidden
   * snapshot pool behind it.
   *
   * Expected behaviour: every map WebView sits inside a `KeyboardFocusBlock`,
   * which takes it and everything in it out of keyboard focus while touch still
   * reaches the page, and is hidden from screen readers. A map given a label is
   * one image element carrying it; a map given none exposes nothing. The map's
   * actions are its native controls, which sit outside the WebView.
   */

  /** Every WebView rendered, each with whether a `KeyboardFocusBlock` holds it. */

  /** Every WebView rendered, each with whether an ancestor hides it from screen readers. */

  /** Host elements a screen reader can stop on: accessible, named or given a role, and not hidden. */

  describe('map WebViews are hidden from screen readers', () => {
    it('hides the 2D map surface and exposes nothing without a label', async () => {
      await render(<MapSurface {...SURFACE_PROPS} />);

      expect(webViewsHidden()).toEqual([true]);
      expect(accessibleElements()).toEqual([]);
    });

    it('exposes a labelled 2D map surface as one image', async () => {
      await render(
        <MapSurface {...SURFACE_PROPS} accessibilityLabel="12 activities · 9 on the map" />
      );

      expect(webViewsHidden()).toEqual([true]);
      const exposed = accessibleElements();
      expect(exposed).toHaveLength(1);
      expect(exposed[0]!.props.accessibilityRole).toBe('image');
      expect(exposed[0]!.props.accessibilityLabel).toBe('12 activities · 9 on the map');
    });

    it('hides every terrain snapshot worker and exposes nothing', async () => {
      await render(<TerrainSnapshotWebView />);

      const hidden = webViewsHidden();
      expect(hidden.length).toBeGreaterThan(0);
      expect(hidden.every(Boolean)).toBe(true);
      expect(accessibleElements()).toEqual([]);
    });
  });

  describe('map WebViews take no keyboard focus', () => {
    it('holds the 2D map surface in a focus block', async () => {
      await render(
        <MapSurface
          mapStyle="light"
          initialCamera={{ center: [7.448, 46.949], zoom: 12 }}
          sources={{}}
          layers={[]}
        />
      );

      expect(webViewsBlocked()).toEqual([true]);
    });

    it('holds every terrain snapshot worker in a focus block', async () => {
      await render(<TerrainSnapshotWebView />);

      const blocked = webViewsBlocked();
      expect(blocked.length).toBeGreaterThan(0);
      expect(blocked.every(Boolean)).toBe(true);
    });
  });

  describe('map WebViews are not focusable natively', () => {
    it('marks the map surface and every terrain worker unfocusable', async () => {
      await render(<MapSurface {...SURFACE_PROPS} />);
      expect(screen.UNSAFE_getAllByType(WebView).map((w) => w.props.focusable)).toEqual([false]);
      await screen.unmount();

      await render(<TerrainSnapshotWebView />);
      const focusable = screen.UNSAFE_getAllByType(WebView).map((w) => w.props.focusable);
      expect(focusable.length).toBeGreaterThan(0);
      expect(focusable.every((f) => f === false)).toBe(true);
    });
  });
});
