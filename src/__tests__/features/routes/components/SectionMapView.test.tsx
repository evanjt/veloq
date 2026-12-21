import React from 'react';
import { Animated, StatusBar, View } from 'react-native';
import { render, fireEvent, screen, act } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { SectionMapView } from '@/features/routes/components/SectionMapView';
import { MapSurface } from '@/features/maps/components/MapSurface';
import { CompassArrow } from '@/shared/ui';
import { TERRAIN_UNAVAILABLE_TEST_ID } from '@/features/maps/components/TerrainUnavailableNotice';
import type { FrequentSection, RoutePoint } from '@/types';
import { MAP_ATTRIBUTIONS } from '@/features/maps/components/mapStyles';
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

/** Layers rows are in a menu: open it, press the row, and the menu closes behind the press. */
async function pressLayerRow(testID: string) {
  if (!screen.queryByTestId('section-map-layers-menu')) {
    await fireEvent.press(screen.getByTestId('section-map-layers'));
  }
  await fireEvent.press(screen.getByTestId(testID));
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

          it('keeps the fullscreen status bar glyphs dark for the light map beneath', async () => {
            await renderSection({ enableFullscreen: true });

            await fireEvent.press(screen.getByTestId('section-map-fullscreen'));

            const bars = screen.UNSAFE_getAllByType(StatusBar).map((bar) => bar.props.barStyle);
            expect(bars).toEqual(['dark-content']);
          });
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

        describe('degenerate input', () => {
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
});
