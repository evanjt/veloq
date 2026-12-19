import React from 'react';
import { Animated, StatusBar, StyleSheet, View } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { render, fireEvent, screen, act, within } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { SectionMapView } from '@/features/routes/components/SectionMapView';
import { MapSurface } from '@/features/maps/components/MapSurface';
import { CompassArrow } from '@/shared/ui';
import { darkColors, mapPalette } from '@/theme';
import { TERRAIN_UNAVAILABLE_TEST_ID } from '@/features/maps/components/TerrainUnavailableNotice';
import type { FrequentSection, RoutePoint } from '@/types';
import { MAP_ATTRIBUTIONS } from '@/features/maps/components/mapStyles';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import type { ReactTestInstance } from 'react-test-renderer';
import { initialiseI18n, changeLanguage } from '@/i18n';
import { DetailMapLegend } from '@/features/routes/components/DetailMapLegend';
import { buildDirectionLayer } from '@/features/maps';
import { formatFullDate } from '@/shared/format/format';
import { MAP_CONTROL_GAP, MAP_CONTROL_SIZE } from '@/features/maps/components/MapControlButton';
import { RouteMapView } from '@/features/routes/components/RouteMapView';
import { ActivityMapView } from '@/features/maps/components/ActivityMapView';
import type { LatLng } from '@/shared/geo/polyline';
import { renderStaged } from '@/__tests__/__shared__/stagedRender';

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

jest.mock('veloqrs', () => require('@/__tests__/__shared__/veloqrsStub'));

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-i18next', [
    () => require('@/__tests__/__shared__/i18nMock').keysWithValues(),
    () => jest.requireActual('react-i18next'),
  ])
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
          buildApplyScript: (patch: unknown) => {
            mockApply(patch);
            return actual.buildApplyScript(patch);
          },
          buildFitBoundsScript: (...args: unknown[]) => {
            mockFitBounds(...args);
            return actual.buildFitBoundsScript(...args);
          },
        };
      },
      () => jest.requireActual('@/features/maps/lib/htmlBuilders/mapSurface'),
    ]
  )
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
          preferences: { defaultStyle: 'light' },
          getStyleForActivity: (activityType: string) => {
            askedFor.push(activityType);
            return activityType === 'Run' ? 'satellite' : 'light';
          },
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
      useTheme: () => mockTheme,
      useMetricSystem: () => true,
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
      requestForegroundPermissionsAsync: jest.fn().mockResolvedValue({ status: 'denied' }),
      getCurrentPositionAsync: jest.fn(),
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

jest.mock('@/features/routes/components/sectionMapLayerSpecs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/routes/components/sectionMapLayerSpecs',
    [
      () => jest.requireActual('@/features/routes/components/sectionMapLayerSpecs'),
      () => {
        const actual = jest.requireActual('@/features/routes/components/sectionMapLayerSpecs');
        return {
          ...actual,
          buildSectionSources: (args: Record<string, unknown>) => {
            mockBuildSources(args);
            return actual.buildSectionSources(args);
          },
          buildSectionLayers: (args: Record<string, unknown>) => {
            mockBuildLayers(args);
            return actual.buildSectionLayers(args);
          },
        };
      },
    ],
    1
  )
);

jest.mock('react-native-webview', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-native-webview', [
    () => ({
      get WebView() {
        return mockWebView;
      },
    }),
    () => ({
      get WebView() {
        return mockWebViewDetailMapScrubPatch;
      },
    }),
  ])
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
      () => {
        const actual = jest.requireActual('@/features/maps/lib/mapSurfacePatch');
        return {
          ...actual,
          createSurfacePatcher: () => {
            const { buildApplyScript } = jest.requireActual('@/features/maps/lib/htmlBuilders');
            const patcher = actual.createSurfacePatcher();
            return {
              ...patcher,
              next: (specs: Parameters<typeof patcher.next>[0]) => {
                const result = patcher.next(specs);
                mockTicks.push({
                  serialised: result.serialised,
                  script: result.patch ? buildApplyScript(result.patch).length : 0,
                  changed: result.patch?.sources ? Object.keys(result.patch.sources) : [],
                });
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

jest.mock('react-native-iap', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'react-native-iap',
    [
      () => ({ useIAP: () => ({}), ErrorCode: {} }),
      () => ({
        useIAP: () => ({}),
        ErrorCode: {},
      }),
    ],
    1
  )
);

const MAP_PAGE = { includeHiddenElements: true };

const mockFitBounds = jest.fn();

const mockSetCamera = jest.fn();

const mockApply = jest.fn();

const mockResetOrientation = jest.fn();

const mockTheme = { isDark: false };

const METRICS = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, left: 0, right: 0, bottom: 34 },
};

const POLYLINE: RoutePoint[] = [
  { lat: 46.948, lng: 7.447 },
  { lat: 46.949, lng: 7.448 },
  { lat: 46.95, lng: 7.449 },
  { lat: 46.951, lng: 7.45 },
  { lat: 46.952, lng: 7.451 },
];

function readValue(value: Animated.Value): number {
  return (value as unknown as { __getValue: () => number }).__getValue();
}

function section(overrides: Partial<FrequentSection> = {}): FrequentSection {
  return {
    id: 'section-1',
    sectionType: 'auto',
    name: 'Bern climb',
    sportTypes: ['Ride'],
    polyline: POLYLINE,
    distanceMeters: 1200,
    activityIds: ['a1', 'a2'],
    visitCount: 7,
    createdAt: '2026-01-15T10:00:00Z',
    ...overrides,
  };
}

function renderSection(props: Partial<React.ComponentProps<typeof SectionMapView>> = {}) {
  return render(
    <SafeAreaProvider initialMetrics={METRICS}>
      <SectionMapView section={section()} interactive {...props} />
    </SafeAreaProvider>
  );
}

const askedFor: string[] = [];

const POLYLINESectionMapSportStyle: RoutePoint[] = [
  { lat: 46.948, lng: 7.447 },
  { lat: 46.949, lng: 7.448 },
  { lat: 46.95, lng: 7.449 },
];

function sectionOfSports(sportTypes: string[]): FrequentSection {
  return {
    id: 'section-1',
    sectionType: 'auto',
    name: 'A climb',
    sportTypes,
    polyline: POLYLINESectionMapSportStyle,
    activityIds: ['a1'],
    visitCount: 3,
    distanceMeters: 900,
    createdAt: '2026-01-01T00:00:00Z',
  };
}

async function styleAskedFor(sportTypes: string[], picked?: string): Promise<string | undefined> {
  askedFor.length = 0;
  await render(
    <SafeAreaProvider initialMetrics={METRICS}>
      <SectionMapView section={sectionOfSports(sportTypes)} sportType={picked} />
    </SafeAreaProvider>
  );
  return askedFor[0];
}

const mockBuildSources = jest.fn();

const mockBuildLayers = jest.fn();

function sectionSectionMapView(): FrequentSection {
  return {
    id: 'section-1',
    sectionType: 'auto',
    name: 'Bern climb',
    sportTypes: ['Ride'],
    polyline: POLYLINE,
    distanceMeters: 1200,
    activityIds: ['a1', 'a2', 'a3'],
    visitCount: 7,
    createdAt: '2026-01-15T10:00:00Z',
  };
}

function fullscreenCalls(spy: jest.Mock): Record<string, unknown>[] {
  return spy.mock.calls
    .map(([args]) => args as Record<string, unknown>)
    .filter((args) => args.showExtensionAndSection === false);
}

function renderSectionSectionMapView(highlightedActivityId: string | null) {
  return render(
    <SafeAreaProvider initialMetrics={METRICS}>
      <SectionMapView
        section={sectionSectionMapView()}
        interactive
        enableFullscreen
        highlightedActivityId={highlightedActivityId}
      />
    </SafeAreaProvider>
  );
}

const POLYLINESectionMapViewSectionMapLegend: RoutePoint[] = [
  { lat: 46.948, lng: 7.447 },
  { lat: 46.949, lng: 7.448 },
  { lat: 46.95, lng: 7.449 },
];

const SECTION: FrequentSection = {
  id: 'section-1',
  sectionType: 'auto',
  name: 'Bern climb',
  sportTypes: ['Ride'],
  polyline: POLYLINESectionMapViewSectionMapLegend,
  distanceMeters: 1200,
  activityIds: ['a1'],
  visitCount: 7,
  createdAt: '2026-01-15T10:00:00Z',
};

function nearby(id: string) {
  return {
    id,
    name: `Section ${id}`,
    distanceMeters: 300,
    centerDistanceMeters: 120,
    visitCount: 2,
    encodedPolyline: new ArrayBuffer(8),
  };
}

function renderMap(props: Partial<React.ComponentProps<typeof SectionMapView>> = {}) {
  return render(
    <SafeAreaProvider initialMetrics={METRICS}>
      <SectionMapView section={SECTION} interactive {...props} />
    </SafeAreaProvider>
  );
}

const INSET_TOP = 24;

const HEADER_BOTTOM = INSET_TOP + 56;

const METRICSSectionMapControlColumn = {
  frame: { x: 0, y: 0, width: 411, height: 701 },
  insets: { top: INSET_TOP, left: 0, right: 0, bottom: 0 },
};

const POLYLINESectionMapControlColumn: RoutePoint[] = [
  { lat: 46.948, lng: 7.447 },
  { lat: 46.949, lng: 7.448 },
  { lat: 46.95, lng: 7.449 },
];

const SECTIONSectionMapControlColumn: FrequentSection = {
  id: 'section-1',
  sectionType: 'auto',
  name: 'Harbour loop',
  sportTypes: ['Ride'],
  polyline: POLYLINESectionMapControlColumn,
  distanceMeters: 1200,
  activityIds: ['a1'],
  visitCount: 7,
  createdAt: '2026-01-15T10:00:00Z',
};

const STEP = MAP_CONTROL_SIZE + MAP_CONTROL_GAP;

function renderMapSectionMapControlColumn(
  props: Partial<React.ComponentProps<typeof SectionMapView>>
) {
  return render(
    <SafeAreaProvider initialMetrics={METRICSSectionMapControlColumn}>
      <SectionMapView
        section={SECTIONSectionMapControlColumn}
        interactive
        headerBottom={HEADER_BOTTOM}
        {...props}
      />
    </SafeAreaProvider>
  );
}

/** Layers rows are in a menu: open it, press the row, and the menu closes behind the press. */
async function pressLayerRow(testID: string) {
  if (!screen.queryByTestId('section-map-layers-menu')) {
    await fireEvent.press(screen.getByTestId('section-map-layers'));
  }
  await fireEvent.press(screen.getByTestId(testID));
}

function controlColumn() {
  const style = StyleSheet.flatten(screen.getByTestId('section-map-controls').props.style);
  const top = style.top as number;
  const maxHeight = style.maxHeight as number;
  const shown = screen.getByTestId('section-map-controls').props.children;
  const count = React.Children.toArray(shown).length;
  const perColumn = Math.floor((maxHeight + MAP_CONTROL_GAP) / STEP);
  return { style, top, maxHeight, count, perColumn };
}

type Patch = {
  patch: { sources?: Record<string, unknown>; layers?: unknown[] } | null;
  serialised: number;
};

const mockPatches: Patch[] = [];

const mockPages = new Map<string, (event: { nativeEvent: { data: string } }) => void>();

const mockWebView = React.forwardRef(function MockWebView(
  props: { testID?: string; onMessage: (event: { nativeEvent: { data: string } }) => void },
  ref: React.Ref<unknown>
) {
  mockPages.set(props.testID ?? 'webview', props.onMessage);
  React.useImperativeHandle(ref, () => ({
    injectJavaScript: () => {},
    reload: () => {},
    stopLoading: () => {},
  }));
  return <View testID={props.testID} />;
});

const trace = (offset: number): RoutePoint[] =>
  Array.from({ length: 8 }, (_, i) => ({
    lat: 46.948 + i * 0.001 + offset,
    lng: 7.447 + i * 0.001,
  }));

const traces = {
  a1: trace(0),
  a2: trace(0.0001),
  a3: trace(0.0002),
  a4: trace(0.0003),
};

const sectionSectionMapView2 = {
  id: 'section-1',
  sectionType: 'auto',
  name: 'Hill',
  sportTypes: ['Ride'],
  polyline: trace(0),
  distanceMeters: 2000,
  activityIds: Object.keys(traces),
  activityTraces: traces,
  visitCount: 4,
  createdAt: '2026-01-15T10:00:00Z',
} as FrequentSection;

const ids = ['a1', 'a2', 'a3', 'a4', 'a2'];

const map = (highlightedActivityId: string | null) => (
  <SafeAreaProvider initialMetrics={METRICS}>
    <SectionMapView
      section={sectionSectionMapView2}
      interactive
      allActivityTraces={traces}
      highlightedActivityId={highlightedActivityId}
    />
  </SafeAreaProvider>
);

type Tick = { serialised: number; script: number; changed: string[] };

const mockTicks: Tick[] = [];

const mockInjected: string[] = [];

const mockWebViewDetailMapScrubPatch = React.forwardRef(function MockWebView(
  props: { testID?: string; onMessage: (event: { nativeEvent: { data: string } }) => void },
  ref: React.Ref<unknown>
) {
  mockPages.set(props.testID ?? 'webview', props.onMessage);
  React.useImperativeHandle(ref, () => ({
    injectJavaScript: (script: string) => mockInjected.push(script),
    reload: () => {},
    stopLoading: () => {},
  }));
  return <View />;
});

const POINTS_PER_TRACE = 200;

const TRAVERSALS = [50, 200];

const SCRUB_TICKS = 20;

function traceDetailMapScrubPatch(seed: number): RoutePoint[] {
  return Array.from({ length: POINTS_PER_TRACE }, (_, i) => ({
    lat: 46.948 + i * 0.0001 + seed * 0.000001,
    lng: 7.447 + i * 0.0001 - seed * 0.000001,
  }));
}

function tracesDetailMapScrubPatch(count: number): Record<string, RoutePoint[]> {
  const out: Record<string, RoutePoint[]> = {};
  for (let i = 0; i < count; i++) out[`act-${i}`] = traceDetailMapScrubPatch(i);
  return out;
}

async function ready() {
  for (const onMessage of mockPages.values()) {
    await act(() => onMessage({ nativeEvent: { data: JSON.stringify({ type: 'mapReady' }) } }));
  }
}

type TickCeiling = {
  /** Specs the patcher may serialise in one tick. */
  serialised: number;
  /** Sources a tick may send. Everything else on the map stays where it was. */
  sources: string[];
  /** Characters of injected script per tick, icons and layers included. */
  script: number;
};

const SECTION_TICK: TickCeiling = { serialised: 1, sources: [], script: 3_950 };

const ROUTE_TICK: TickCeiling = {
  serialised: 3,
  sources: ['endpoints', 'highlighted-trace'],
  script: 9_200,
};

function expectScrubTicks(ticks: Tick[], ceiling: TickCeiling) {
  expect(ticks).toHaveLength(SCRUB_TICKS);
  for (const tick of ticks) {
    expect(tick.serialised).toBeLessThanOrEqual(ceiling.serialised);
    expect(tick.changed.filter((id) => !ceiling.sources.includes(id))).toEqual([]);
    expect(tick.script).toBeLessThanOrEqual(ceiling.script);
  }
}

afterAll(settleVariants);

describe('SectionMapView', () => {
  beforeAll(() => {
    useVariant('react-i18next', 0);
    useVariant('@/features/maps/lib/htmlBuilders/mapSurface', 0);
    useVariant('@/features/settings/stores/MapPreferencesContext', 0);
    useVariant('@/shared/app', 0);
    useVariant('expo-location', 0);
    useVariant('@/features/routes/components/sectionMapLayerSpecs', 1);
    useVariant('react-native-webview', 0);
    useVariant('@/features/maps/lib/mapSurfacePatch', 0);
    useVariant('react-native-iap', 0);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  describe('SectionMapView', () => {
    beforeAll(() => {
      useVariant('react-i18next', 0);
      useVariant('@/features/maps/lib/htmlBuilders/mapSurface', 0);
      useVariant('@/features/settings/stores/MapPreferencesContext', 0);
      useVariant('@/shared/app', 0);
      useVariant('expo-location', 0);
      useVariant('@/features/routes/components/sectionMapLayerSpecs', 0);
    });

    afterAll(() => {
      jest.restoreAllMocks();
    });

    describe('SectionMapView', () => {
      beforeAll(() => {
        useVariant('react-i18next', 0);
        useVariant('@/features/maps/lib/htmlBuilders/mapSurface', 0);
        useVariant('@/features/settings/stores/MapPreferencesContext', 0);
        useVariant('@/shared/app', 0);
        useVariant('expo-location', 0);
      });

      afterAll(() => {
        jest.restoreAllMocks();
      });

      /**
       * Scenario: the section detail hero map is rendered for sections whose
       * polyline, traces and trim range vary in quality.
       *
       * Expected behaviour: the interactive form exposes `section-map-container` and
       * its control testIDs, fullscreen opens and closes, and a section with no
       * usable geometry still mounts.
       */

      // The map page is hidden from screen readers, so a query reaching it includes hidden elements.

      describe('SectionMapView', () => {
        describe('in a dark theme over the light map', () => {
          beforeEach(() => {
            mockTheme.isDark = true;
          });
          afterEach(() => {
            mockTheme.isDark = false;
          });

          vaultIt('draws its controls on the dark chrome ground', async () => {
            await renderSection();

            const style = screen.getByTestId('section-map-layers').props.style;
            const resolved = typeof style === 'function' ? style({ pressed: false }) : style;
            expect(StyleSheet.flatten(resolved).backgroundColor).toBe(darkColors.surfaceRaised);
          });

          it('keeps the fullscreen status bar glyphs dark for the light map beneath', async () => {
            await renderSection({ enableFullscreen: true });

            await fireEvent.press(screen.getByTestId('section-map-fullscreen'));

            const bars = screen.UNSAFE_getAllByType(StatusBar).map((bar) => bar.props.barStyle);
            expect(bars).toEqual(['dark-content']);
          });
        });

        vaultIt('mounts the interactive container with a map', async () => {
          await renderSection();

          expect(screen.getByTestId('section-map-container')).toBeTruthy();
          expect(screen.getByTestId('maplibre-map', MAP_PAGE)).toBeTruthy();
          expect(screen.getByTestId('section-map-layers')).toBeTruthy();
          expect(screen.queryByTestId('section-map-style-toggle')).toBeNull();

          await fireEvent.press(screen.getByTestId('section-map-layers'));
          expect(screen.getByTestId('section-map-style-toggle')).toBeTruthy();
          expect(screen.getByTestId('section-map-3d-toggle')).toBeTruthy();
        });

        vaultIt('drops the control stack in preview mode', async () => {
          await renderSection({ interactive: false });

          expect(screen.queryByTestId('section-map-container')).toBeNull();
          expect(screen.queryByTestId('section-map-layers')).toBeNull();
          expect(screen.getByTestId('maplibre-map', MAP_PAGE)).toBeTruthy();
        });

        it('opens and closes fullscreen from the control stack', async () => {
          await renderSection({ enableFullscreen: true });

          expect(screen.queryByTestId('map-fullscreen-close')).toBeNull();

          await fireEvent(screen.getByTestId('section-map-fullscreen'), 'pressIn');
          expect(screen.queryByTestId('map-fullscreen-close')).toBeNull();

          await fireEvent.press(screen.getByTestId('section-map-fullscreen'));
          expect(screen.getByTestId('map-fullscreen-close')).toBeTruthy();

          await fireEvent.press(screen.getByTestId('map-fullscreen-close'));
          expect(screen.queryByTestId('map-fullscreen-close')).toBeNull();
        });

        vaultIt('hides the fullscreen control while trimming', async () => {
          await renderSection({ enableFullscreen: true, trimRange: { start: 1, end: 3 } });

          expect(screen.queryByTestId('section-map-fullscreen')).toBeNull();
          expect(screen.getByTestId('section-map-container')).toBeTruthy();
        });

        it('tilts the one map surface over terrain when 3D is enabled', async () => {
          await renderSection();
          const surfaceTerrain = () => screen.UNSAFE_getByType(MapSurface).props.terrain;

          expect(surfaceTerrain()).toBeFalsy();

          await pressLayerRow('section-map-3d-toggle');
          expect(surfaceTerrain()).toEqual(
            expect.objectContaining({
              exaggeration: expect.any(Number),
              pitch: expect.any(Number),
              subjectSource: 'section',
              cameraPinned: false,
            })
          );
          const { sources, terrain } = screen.UNSAFE_getByType(MapSurface).props;
          expect(sources).toHaveProperty(terrain.subjectSource);
          expect(screen.UNSAFE_getAllByType(MapSurface)).toHaveLength(1);

          await pressLayerRow('section-map-3d-toggle');
          expect(surfaceTerrain()).toBeFalsy();
        });

        it('feeds a trim change to the same trimmed source in 2D and in 3D', async () => {
          const withTrim = (end: number) => (
            <SafeAreaProvider initialMetrics={METRICS}>
              <SectionMapView section={section()} interactive trimRange={{ start: 1, end }} />
            </SafeAreaProvider>
          );
          const trimmedData = () => {
            const sources = screen.UNSAFE_getByType(MapSurface).props.sources;
            return JSON.stringify(sources.trimmed.data);
          };
          jest.useFakeTimers();
          const view = await render(withTrim(4));
          const flat = trimmedData();

          await view.rerender(withTrim(3));
          await act(() => jest.advanceTimersByTime(500));
          const flatTrimmed = trimmedData();
          expect(flatTrimmed).not.toBe(flat);

          await pressLayerRow('section-map-3d-toggle');
          expect(trimmedData()).toBe(flatTrimmed);
          await view.rerender(withTrim(2));
          await act(() => jest.advanceTimersByTime(500));
          expect(trimmedData()).not.toBe(flatTrimmed);
          jest.useRealTimers();
        });

        vaultIt('changes style from its layers row and closes the menu', async () => {
          await renderSection();
          await fireEvent.press(screen.getByTestId('section-map-layers'));
          const icon = screen
            .getByTestId('section-map-style-toggle')
            .findByType(MaterialCommunityIcons).props.name;

          await fireEvent.press(screen.getByTestId('section-map-style-toggle'));
          expect(screen.queryByTestId('section-map-layers-menu')).toBeNull();

          await fireEvent.press(screen.getByTestId('section-map-layers'));
          expect(
            screen.getByTestId('section-map-style-toggle').findByType(MaterialCommunityIcons).props
              .name
          ).not.toBe(icon);
        });

        it('resets orientation on release and leaves the compass to the bearing the map reports', async () => {
          const timing = jest.spyOn(Animated, 'timing');
          await renderSection();
          expect(screen.queryByTestId('section-map-compass')).toBeNull();
          const reportBearing = (bearing: number) =>
            act(() => {
              const props = screen.UNSAFE_getByType(MapSurface).props;
              (props.onBearingChange as (b: number) => void)(bearing);
              (props.onRegionIsChanging as (s: { bearing: number; pitch: number }) => void)({
                bearing: -bearing,
                pitch: 0,
              });
            });
          await reportBearing(-120);
          const compass = screen.getByTestId('section-map-compass').findByType(CompassArrow).props
            .rotation as Animated.Value;
          mockResetOrientation.mockClear();

          await fireEvent(screen.getByTestId('section-map-compass'), 'pressIn');
          expect(mockResetOrientation).not.toHaveBeenCalled();

          await fireEvent.press(screen.getByTestId('section-map-compass'));
          expect(mockResetOrientation).toHaveBeenCalledTimes(1);
          expect(timing.mock.calls.filter(([value]) => value === compass)).toEqual([]);
          expect(readValue(compass)).toBe(120);
          await reportBearing(0);
          expect(Math.abs(readValue(compass))).toBe(0);
          timing.mockRestore();
        });

        vaultIt('renders pre-loaded traces for every activity', async () => {
          await renderSection({
            allActivityTraces: { a1: POLYLINE, a2: POLYLINE.slice(0, 3) },
            highlightedActivityId: 'a1',
          });

          expect(screen.getByTestId('section-map-container')).toBeTruthy();
        });

        describe('degenerate input', () => {
          vaultIt('falls back to a placeholder for an empty polyline', async () => {
            await renderSection({ section: section({ polyline: [] }) });

            expect(screen.queryByTestId('section-map-container')).toBeNull();
            expect(screen.queryByTestId('maplibre-map', MAP_PAGE)).toBeNull();
          });

          const cases: [string, Partial<React.ComponentProps<typeof SectionMapView>>][] = [
            ['a single-point polyline', { section: section({ polyline: [POLYLINE[0]] }) }],
            [
              'non-finite polyline points',
              {
                section: section({
                  polyline: [{ lat: NaN, lng: 7.447 }, { lat: 46.949, lng: Infinity }, ...POLYLINE],
                }),
              },
            ],
            ['an unknown sport type', { section: section({ sportTypes: ['Paragliding'] }) }],
            ['a trim range beyond the polyline', { trimRange: { start: 0, end: 99 } }],
            ['an inverted trim range', { trimRange: { start: 4, end: 1 } }],
            ['an empty extension track', { extensionTrack: [] }],
            ['empty activity traces', { allActivityTraces: {}, highlightedActivityId: 'a1' }],
            ['a highlighted activity with no trace', { highlightedActivityId: 'missing' }],
            ['an empty shadow track', { shadowTrack: [] }],
          ];

          it.each(cases)('survives %s', async (_label, props) => {
            await expect((async () => renderSection(props))()).resolves.not.toThrow();
            expect(screen.getByTestId('section-map-container')).toBeTruthy();
          });
        });
        describe('camera framing', () => {
          beforeEach(() => mockFitBounds.mockClear());

          it('leaves the camera alone when the same section arrives again', async () => {
            const { rerender } = await renderSection();
            const framed = mockFitBounds.mock.calls.length;
            expect(framed).toBeGreaterThan(0);

            // A `sections` engine event rebuilds the detail bundle, so `polyline` is a
            // fresh array of the same points. The athlete's own pan and zoom survive it.
            await rerender(
              <SafeAreaProvider initialMetrics={METRICS}>
                <SectionMapView
                  section={section({ polyline: POLYLINE.map((p) => ({ ...p })) })}
                  interactive
                />
              </SafeAreaProvider>
            );

            expect(mockFitBounds).toHaveBeenCalledTimes(framed);
          });

          it('fits beside a side panel that covers the map, and refits when the panel changes', async () => {
            const { rerender } = await renderSection({ coveredLeft: 320 });
            await rerender(
              <SafeAreaProvider initialMetrics={METRICS}>
                <SectionMapView section={section()} interactive coveredLeft={0} />
              </SafeAreaProvider>
            );
            await rerender(
              <SafeAreaProvider initialMetrics={METRICS}>
                <SectionMapView section={section()} interactive coveredRight={320} />
              </SafeAreaProvider>
            );

            const lefts = mockFitBounds.mock.calls.map(([, padding]) => padding?.left ?? 0);
            expect(lefts.some((left) => left >= 320)).toBe(true);
          });

          it('reframes when the section itself changes', async () => {
            const { rerender } = await renderSection();
            const framed = mockFitBounds.mock.calls.length;

            await rerender(
              <SafeAreaProvider initialMetrics={METRICS}>
                <SectionMapView section={section({ id: 'section-2' })} interactive />
              </SafeAreaProvider>
            );

            expect(mockFitBounds.mock.calls.length).toBeGreaterThan(framed);
          });

          it('reframes on entering and leaving expand mode', async () => {
            const { rerender } = await renderSection();
            const framed = mockFitBounds.mock.calls.length;

            const withTrack = (track: RoutePoint[] | undefined) =>
              rerender(
                <SafeAreaProvider initialMetrics={METRICS}>
                  <SectionMapView section={section()} interactive extensionTrack={track} />
                </SafeAreaProvider>
              );

            await withTrack(POLYLINE);
            const entered = mockFitBounds.mock.calls.length;
            expect(entered).toBeGreaterThan(framed);

            // Extending further inside expand mode is the athlete moving the handle,
            // not a mode change, so it does not snatch the viewport back.
            await withTrack([...POLYLINE, { lat: 46.953, lng: 7.452 }]);
            expect(mockFitBounds.mock.calls.length).toBe(entered);

            await withTrack(undefined);
            expect(mockFitBounds.mock.calls.length).toBeGreaterThan(entered);
          });
        });

        it('falls back to the flat map and says why when the surface has no elevation tiles', async () => {
          await renderSection();

          await pressLayerRow('section-map-3d-toggle');
          expect(screen.queryByTestId(TERRAIN_UNAVAILABLE_TEST_ID)).toBeNull();

          await act(() =>
            screen
              .UNSAFE_getByType(MapSurface)
              .props.onTerrainUnavailable('no terrain tiles: 6 failed')
          );

          expect(screen.UNSAFE_getByType(MapSurface).props.terrain).toBeFalsy();
          await fireEvent.press(screen.getByTestId('section-map-layers'));
          expect(screen.getByTestId('section-map-3d-toggle').props.accessibilityState).toEqual(
            expect.objectContaining({ checked: false })
          );
          expect(screen.getByTestId(TERRAIN_UNAVAILABLE_TEST_ID)).toBeTruthy();
        });

        vaultIt.each([
          ['the interactive hero', true],
          ['the static preview', false],
        ])(
          'credits the basemap inline on %s, outside the fullscreen view',
          async (_label, interactive) => {
            await renderSection({ interactive, enableFullscreen: true });

            expect(screen.getByTestId('map-attribution-text').props.children).toBe(
              MAP_ATTRIBUTIONS.light
            );
          }
        );

        vaultIt(
          'stands the credit clear of the rounded corners of the sheet under it',
          async () => {
            await renderSection({ coveredBottom: 240, coveredBottomRadius: 28 });

            const credit = StyleSheet.flatten(screen.getByTestId('map-attribution').props.style);
            expect(credit.bottom).toBe(240);
            expect(credit.left).toBe(28);
            expect(credit.right).toBe(28);
          }
        );
      });
    });

    describe('sectionMapSportStyle', () => {
      beforeAll(() => {
        useVariant('react-i18next', 1);
        useVariant('@/features/maps/lib/htmlBuilders/mapSurface', 1);
        useVariant('@/features/settings/stores/MapPreferencesContext', 1);
        useVariant('@/shared/app', 1);
        useVariant('expo-location', 1);
      });

      /**
       * Scenario: the sport a section is read in decides which basemap style the
       * athlete's own map preferences hand back, and which colour the line is drawn
       * in. That is the sport the screen picked, or the section's only sport; ground
       * several sports have taken has none until one is picked.
       *
       * Expected behaviour: the sport is read against the one activity vocabulary
       * the app keeps. A hand-written set of nineteen strings beside it had no
       * gravel, mountain bike, e-bike, treadmill, handcycle, velomobile, track or
       * cyclocross, and every one of them fell through to `Ride`, so a gravel
       * section opened on the style the athlete chose for road.
       */

      /** Which sport the map asked the athlete's preferences about, if any. */

      describe('the sport a section map draws', () => {
        it.each([
          'GravelRide',
          'MountainBikeRide',
          'EBikeRide',
          'Handcycle',
          'Velomobile',
          'Treadmill',
          'TrackRide',
          'Cyclocross',
        ])('is the section its own, not road cycling: %s', async (sportType) => {
          expect(await styleAskedFor([sportType])).toBe(sportType);
        });

        vaultIt('is unchanged for the sports that always worked', async () => {
          expect(await styleAskedFor(['Ride'])).toBe('Ride');
          expect(await styleAskedFor(['Hike'])).toBe('Hike');
          expect(await styleAskedFor(['OpenWaterSwim'])).toBe('OpenWaterSwim');
        });

        it('falls through to Other for a sport the app does not know', async () => {
          expect(await styleAskedFor(['Quidditch'])).toBe('Other');
        });

        it('is the picked sport on ground ridden and run', async () => {
          expect(await styleAskedFor(['Ride', 'Run'], 'Run')).toBe('Run');
        });

        it('is none on ground ridden and run with nothing picked, so the default style holds', async () => {
          expect(await styleAskedFor(['Ride', 'Run'])).toBeUndefined();
        });

        it('follows a sport that arrives after the first render', async () => {
          const view = (picked?: string) => (
            <SafeAreaProvider initialMetrics={METRICS}>
              <SectionMapView section={sectionOfSports(['Ride', 'Run'])} sportType={picked} />
            </SafeAreaProvider>
          );
          const { rerender } = await render(view());
          expect(screen.getByTestId('map-attribution-text').props.children).toBe(
            MAP_ATTRIBUTIONS.light
          );

          await rerender(view('Run'));

          expect(screen.getByTestId('map-attribution-text').props.children).toBe(
            MAP_ATTRIBUTIONS.satellite
          );
        });
      });
    });
  });

  vaultDescribe('SectionMapView', () => {
    beforeAll(() => {
      useVariant('react-i18next', 1);
      useVariant('@/features/maps/lib/htmlBuilders/mapSurface', 1);
      useVariant('@/features/settings/stores/MapPreferencesContext', 0);
      useVariant('@/shared/app', 1);
      useVariant('expo-location', 1);
      useVariant('@/features/routes/components/sectionMapLayerSpecs', 1);
    });

    describe('SectionMapView.sectionMapClosedFullscreenSpecs', () => {
      beforeAll(() => {
        useVariant('@/features/routes/components/sectionMapLayerSpecs', 1);
      });

      /**
       * Scenario: the athlete scrubs the section detail chart with the fullscreen
       * modal shut, so every new index sends a fresh `highlightedActivityId` through
       * `SectionMapView`.
       *
       * Expected behaviour: the fullscreen source and layer specs are built only
       * while the modal is open. A scrub with it shut rebuilds the inline pair and
       * nothing else, and opening builds the fullscreen pair with the highlight the
       * scrub left in place.
       */

      /** The fullscreen pair is the only one built with the section line suppressed. */

      describe('SectionMapView fullscreen specs while the modal is shut', () => {
        beforeEach(() => {
          mockBuildSources.mockClear();
          mockBuildLayers.mockClear();
        });

        it('builds no fullscreen spec on mount', async () => {
          await renderSectionSectionMapView(null);

          expect(fullscreenCalls(mockBuildSources)).toHaveLength(0);
          expect(fullscreenCalls(mockBuildLayers)).toHaveLength(0);
        });

        it('builds no fullscreen spec across a scrub', async () => {
          const { rerender } = await renderSectionSectionMapView(null);

          for (const id of ['a1', 'a2', 'a3']) {
            await rerender(
              <SafeAreaProvider initialMetrics={METRICS}>
                <SectionMapView
                  section={sectionSectionMapView()}
                  interactive
                  enableFullscreen
                  highlightedActivityId={id}
                />
              </SafeAreaProvider>
            );
          }

          expect(fullscreenCalls(mockBuildSources)).toHaveLength(0);
          expect(fullscreenCalls(mockBuildLayers)).toHaveLength(0);
        });

        it('builds the fullscreen pair on open, carrying the highlight the scrub left', async () => {
          await renderSectionSectionMapView('a2');
          expect(fullscreenCalls(mockBuildSources)).toHaveLength(0);

          await fireEvent.press(screen.getByTestId('section-map-fullscreen'));

          const sources = fullscreenCalls(mockBuildSources);
          const layers = fullscreenCalls(mockBuildLayers);
          expect(sources.length).toBeGreaterThan(0);
          expect(layers.length).toBeGreaterThan(0);
          expect(sources[sources.length - 1].sectionContext).toBe(true);
        });

        it('stops building fullscreen specs again once it is closed', async () => {
          await renderSectionSectionMapView('a1');
          await fireEvent.press(screen.getByTestId('section-map-fullscreen'));
          await fireEvent.press(screen.getByTestId('map-fullscreen-close'));

          mockBuildSources.mockClear();
          mockBuildLayers.mockClear();

          const { rerender } = await renderSectionSectionMapView('a3');
          await rerender(
            <SafeAreaProvider initialMetrics={METRICS}>
              <SectionMapView
                section={sectionSectionMapView()}
                interactive
                enableFullscreen
                highlightedActivityId="a2"
              />
            </SafeAreaProvider>
          );

          expect(fullscreenCalls(mockBuildSources)).toHaveLength(0);
          expect(fullscreenCalls(mockBuildLayers)).toHaveLength(0);
        });
      });
    });

    describe('SectionMapView.sectionMapLegend', () => {
      beforeAll(() => {
        useVariant('@/features/routes/components/sectionMapLayerSpecs', 0);
      });

      /**
       * Scenario: the section detail map names only the layers drawn over the
       * section's own line, which needs no label.
       *
       * Expected behaviour: nothing draws or is named for neighbouring sections, and
       * the legend appears only when the highlighted activity, a ledger version or
       * the delta colouring is on the map, or the chevrons naming the chart's direction. A picked attempt is keyed "This activity"
       * only when it is the activity the page was opened from, and otherwise by its
       * date, or as the selected attempt when no date is to hand.
       */

      describe('the section detail map legend', () => {
        beforeAll(async () => {
          await initialiseI18n('en-AU');
        });

        beforeEach(async () => {
          await changeLanguage('en-AU');
        });

        it('draws no legend for the section alone', async () => {
          await renderMap();
          expect(screen.queryByTestId('section-map-legend')).toBeNull();
        });

        it('draws no nearby layer and no legend when neighbouring sections are passed', async () => {
          await renderMap({ nearbyPolylines: [nearby('a'), nearby('b')] } as never);

          expect(screen.queryByTestId('section-map-legend')).toBeNull();
          expect(screen.queryByText('Other sections nearby')).toBeNull();
          expect(screen.queryByText('This section')).toBeNull();
        });

        it('names only the highlighted lap when one is drawn', async () => {
          await renderMap({ highlightedLapPoints: POLYLINESectionMapViewSectionMapLegend });

          expect(screen.getByText('Selected attempt')).toBeTruthy();
          expect(screen.queryByText('This activity')).toBeNull();
          expect(screen.queryByText('This section')).toBeNull();
          expect(screen.queryByText('Other sections nearby')).toBeNull();
        });

        it('keys an earlier attempt picked on the chart by its date, not as this activity', async () => {
          const attemptDate = new Date(2023, 2, 12, 8, 30);
          await renderMap({
            pageActivityId: 'opened-from',
            highlightedActivityId: 'three-years-ago',
            highlightedActivityDate: attemptDate,
            highlightedLapPoints: POLYLINESectionMapViewSectionMapLegend,
          });

          expect(screen.getByText(formatFullDate(attemptDate))).toBeTruthy();
          expect(screen.queryByText('This activity')).toBeNull();
        });

        it('keys a picked attempt with no date as the selected attempt', async () => {
          await renderMap({
            pageActivityId: 'opened-from',
            highlightedActivityId: 'undated',
            highlightedLapPoints: POLYLINESectionMapViewSectionMapLegend,
          });

          expect(screen.getByText('Selected attempt')).toBeTruthy();
          expect(screen.queryByText('This activity')).toBeNull();
        });

        it('keys the attempt the page was opened from as this activity', async () => {
          await renderMap({
            pageActivityId: 'opened-from',
            highlightedActivityId: 'opened-from',
            highlightedActivityDate: new Date(2026, 5, 1),
            highlightedLapPoints: POLYLINESectionMapViewSectionMapLegend,
          });

          expect(screen.getByText('This activity')).toBeTruthy();
        });

        it('names the shown ledger version, which draws as a grey line', async () => {
          await renderMap({
            shadowTrack: [
              [7.447, 46.948],
              [7.449, 46.95],
            ],
          });

          expect(screen.getByText('Earlier version')).toBeTruthy();
          expect(screen.queryByText('This activity')).toBeNull();
        });

        it('keys the chevrons with the direction the chart is on', async () => {
          await renderMap({ shownDirection: 'reverse' });

          expect(screen.getByTestId('section-map-legend-direction')).toBeTruthy();
          expect(screen.getByText('Reverse')).toBeTruthy();
          expect(screen.queryByText('Forward')).toBeNull();
        });

        it.each(['light', 'dark', 'satellite'] as const)(
          'keys the chevrons in the colours the %s chevron layer paints',
          async (base) => {
            const palette = mapPalette(base);
            const paint = buildDirectionLayer({
              id: 'chevrons',
              source: 'line',
              palette,
              direction: 'forward',
            }).paint as Record<string, unknown>;
            await render(
              <DetailMapLegend
                isDark={palette.isDark}
                palette={palette}
                top={0}
                testID="key"
                showActivity={false}
                showDelta={false}
                direction="forward"
              />
            );

            const row = screen.getByTestId('key-direction');
            const [glyph] = row.findAllByType(MaterialCommunityIcons);
            const line = within(row).getByTestId('map-key-swatch').children[0] as ReactTestInstance;
            expect(glyph?.props.color).toBe(paint['icon-color']);
            expect(StyleSheet.flatten(line.props.style)).toMatchObject({
              backgroundColor: paint['icon-halo-color'],
            });
          }
        );

        it('keys no direction while the bounds are trimmed', async () => {
          await renderMap({ shownDirection: 'forward', trimRange: { start: 0, end: 2 } });

          expect(screen.queryByTestId('section-map-legend-direction')).toBeNull();
        });

        it('stays out of the preview form, which carries no controls', async () => {
          await renderMap({
            interactive: false,
            highlightedLapPoints: POLYLINESectionMapViewSectionMapLegend,
          });

          expect(screen.queryByTestId('section-map-legend')).toBeNull();
        });
      });
    });

    describe('sectionMapControlColumn', () => {
      beforeAll(() => {
        useVariant('@/features/routes/components/sectionMapLayerSpecs', 0);
      });

      /**
       * Scenario: the section detail hero is a fraction of the window height, so on a short window it
       * is shorter than the round buttons stacked from below the status bar and the header.
       *
       * Expected behaviour: the control column is bounded by the hero and wraps into further columns to
       * its left, drawn wide enough to hold them, so no button hangs past the map's bottom or right edge.
       */

      describe('the section hero map control column', () => {
        beforeAll(async () => {
          await initialiseI18n('en-AU');
        });

        it('wraps layers and full screen into a second column on a hero too short for both', async () => {
          const HEIGHT = 150;
          await renderMapSectionMapControlColumn({ height: HEIGHT, enableFullscreen: true });
          const { style, top, maxHeight, count, perColumn } = controlColumn();

          expect(count).toBe(2);
          // Further columns wrap to the left, and the column is drawn as wide as all of them, since
          // layout sizes a wrapping column to its first and the rest would land past the map's edge.
          expect(style.flexWrap).toBe('wrap-reverse');
          expect(perColumn).toBeLessThan(count);
          const columns = Math.ceil(count / perColumn);
          expect(style.width).toBe(columns * STEP - MAP_CONTROL_GAP);
          expect(top + maxHeight).toBeLessThanOrEqual(Math.max(HEIGHT, top + STEP));
        });

        it('stays one column on a hero tall enough for every button', async () => {
          await renderMapSectionMapControlColumn({ height: 600, enableFullscreen: true });
          const { top, maxHeight, count, perColumn } = controlColumn();

          expect(perColumn).toBeGreaterThanOrEqual(count);
          expect(top + maxHeight).toBeLessThanOrEqual(600);
        });

        it('counts only the buttons it shows, so trimming frees the full-screen slot', async () => {
          await renderMapSectionMapControlColumn({
            height: 294,
            enableFullscreen: true,
            trimRange: { start: 0, end: 2 },
          });
          expect(screen.queryByTestId('section-map-fullscreen')).toBeNull();
          const { top, maxHeight } = controlColumn();
          expect(top + maxHeight).toBeLessThanOrEqual(294);
        });
      });
    });
  });
});

vaultDescribe('SectionMapView', () => {
  beforeAll(() => {
    useVariant('react-i18next', 1);
    useVariant('@/features/maps/lib/htmlBuilders/mapSurface', 1);
    useVariant('@/features/settings/stores/MapPreferencesContext', 2);
    useVariant('@/shared/app', 1);
    useVariant('expo-location', 1);
    useVariant('@/features/routes/components/sectionMapLayerSpecs', 0);
    useVariant('react-native-webview', 0);
    useVariant('@/features/maps/lib/mapSurfacePatch', 1);
    useVariant('react-native-iap', 1);
  });

  describe('sectionMapScrub', () => {
    beforeAll(() => {
      useVariant('react-native-webview', 0);
      useVariant('@/features/maps/lib/mapSurfacePatch', 1);
      useVariant('react-native-iap', 0);
    });

    beforeEach(() => {
      jest.useFakeTimers();
      mockPages.clear();
      mockPatches.length = 0;
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('serialises only the layer list while scrubbing section activity highlights', async () => {
      const view = await render(map(null));
      const onMessage = mockPages.get('maplibre-map');
      if (!onMessage) throw new Error('the section map did not mount');
      await act(() => onMessage({ nativeEvent: { data: JSON.stringify({ type: 'mapReady' }) } }));
      mockPatches.length = 0;

      for (const id of ids) {
        await view.rerender(map(id));
        await act(() => jest.advanceTimersByTime(20));
      }

      expect(mockPatches).toHaveLength(ids.length);
      for (const { patch, serialised } of mockPatches) {
        expect(serialised).toBe(1);
        expect(patch?.sources).toBeUndefined();
        expect(patch?.layers).toBeDefined();
      }
    });
  });

  describe('detailMapScrubPatch', () => {
    beforeAll(() => {
      useVariant('react-native-webview', 1);
      useVariant('@/features/maps/lib/mapSurfacePatch', 2);
      useVariant('react-native-iap', 1);
    });

    /**
     * Scenario: the athlete scrubs the performance chart on section detail and on
     * route detail, so each new index hands the hero map a new highlighted
     * activity while every other trace stays where it was.
     *
     * Expected behaviour: a scrub tick costs the same with 50 traversals as with
     * 200. Section detail moves the highlight by layer filter alone and sends no
     * source; route detail sends only the one highlighted attempt and its two
     * endpoint dots. Every number here is a count or a length, so a busy machine
     * cannot move it.
     *
     * An activity detail map mounting a six-hour ride sends the track once, not
     * once per layer drawing it.
     */

    // Section detail moves the highlight by the faded layer's filter, so a tick is
    // the layer list and nothing else: measured 3,869 characters with the
    // direction chevron's outline and the scrub marker's two circles. The list
    // goes whole because the page takes its order from it.

    // Route detail draws the highlighted attempt from its own source so the faded
    // collection never changes, which costs one attempt and its endpoints per
    // tick: measured 7,685 characters at 200 points.

    beforeEach(() => {
      mockTicks.length = 0;
      mockInjected.length = 0;
      mockPages.clear();
    });

    describe('activity detail map mount', () => {
      // A six-hour ride recorded at one point a second.
      const SIX_HOURS = 21_600;
      const coordinates: LatLng[] = Array.from({ length: SIX_HOURS }, (_, i) => ({
        latitude: 46.948 + Math.sin(i / 500) * 0.05,
        longitude: 7.447 + (i / SIX_HOURS) * 0.4,
      }));

      it('sends the track once', async () => {
        await renderStaged(
          <SafeAreaProvider initialMetrics={METRICS}>
            <ActivityMapView activityType="Ride" coordinates={coordinates} activeTab="charts" />
          </SafeAreaProvider>
        );
        await ready();

        const applies = mockInjected.filter((s) => s.includes('window._veloq.apply('));
        expect(applies).toHaveLength(1);
        const mount = applies[0];
        const patch = JSON.parse(mount.slice(mount.indexOf('(') + 1, mount.lastIndexOf(')')));
        const trackChars = JSON.stringify(patch.sources.route.data).length;
        expect(trackChars).toBeGreaterThan(SIX_HOURS * 10);
        expect(mount.length).toBeLessThan(trackChars * 1.1);
      });
    });

    describe.each(TRAVERSALS)('scrub cost with %i traversals', (count) => {
      const all = tracesDetailMapScrubPatch(count);
      const ids = Object.keys(all);

      it('section detail map', async () => {
        const section: FrequentSection = {
          id: 'section-1',
          sectionType: 'auto',
          name: 'Hill',
          sportTypes: ['Ride'],
          polyline: traceDetailMapScrubPatch(0),
          distanceMeters: 2000,
          activityIds: ids,
          activityTraces: all,
          visitCount: count,
          createdAt: '2026-01-15T10:00:00Z',
        } as FrequentSection;
        const map = (highlightedActivityId: string | null) => (
          <SafeAreaProvider initialMetrics={METRICS}>
            <SectionMapView
              section={section}
              interactive
              enableFullscreen
              allActivityTraces={all}
              highlightedActivityId={highlightedActivityId}
            />
          </SafeAreaProvider>
        );
        const view = await renderStaged(map(null));
        await ready();
        mockTicks.length = 0;
        for (let i = 0; i < SCRUB_TICKS; i++) await view.rerender(map(ids[i % ids.length]));
        expectScrubTicks(mockTicks, SECTION_TICK);
      });

      it('route detail map', async () => {
        const signatures: Record<string, { points: RoutePoint[] }> = {};
        for (const id of ids) signatures[id] = { points: all[id] };
        const routeGroup = {
          id: 'route-1',
          name: 'Loop',
          activityIds: ids,
          activityCount: count,
          sportType: 'Ride',
          signature: { points: traceDetailMapScrubPatch(0), distance: 2000 },
        } as unknown as React.ComponentProps<typeof RouteMapView>['routeGroup'];
        const map = (highlightedActivityId: string | null) => (
          <SafeAreaProvider initialMetrics={METRICS}>
            <RouteMapView
              routeGroup={routeGroup}
              interactive
              enableFullscreen
              activitySignatures={signatures}
              highlightedActivityId={highlightedActivityId}
            />
          </SafeAreaProvider>
        );
        const view = await renderStaged(map(null));
        await ready();
        mockTicks.length = 0;
        for (let i = 0; i < SCRUB_TICKS; i++) await view.rerender(map(ids[i % ids.length]));
        expectScrubTicks(mockTicks, ROUTE_TICK);
      });
    });
  });
});
