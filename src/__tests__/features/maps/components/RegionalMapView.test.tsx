/**
 * Scenario: the regional map is rendered over a list of activity bounds that
 * may be empty or partly invalid.
 *
 * Expected behaviour: it mounts, exposes its overlay toggles and the fit-all
 * control, and the toggles stay pressable without a GL context.
 */

import React, { useLayoutEffect } from 'react';
import { act, render, fireEvent, screen } from '@testing-library/react-native';
import { AccessibilityInfo, StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { RegionalMapView } from '@/features/maps/components/RegionalMapView';
import type { MapFeatureHit } from '@/features/maps/components/MapSurface';
import { MAP_SOURCE_CREDITS } from '@/features/maps/lib/mapSourceCredits';
import { REGION_SETTLE_DEBOUNCE_MS } from '@/features/maps/lib/mapBudgets';
import { TERRAIN_UNAVAILABLE_TEST_ID } from '@/features/maps/components/TerrainUnavailableNotice';
import { decodeCoords, maps } from 'veloqrs';
import { initialiseI18n } from '@/i18n';
import { mapTabFitInset } from '@/features/maps/lib/cameraPadding';
import { popupMaxHeight } from '@/features/maps/lib/filterSheet';
import type { ActivityBoundsItem } from '@/types';
import { stubHardwareBack } from '@/__tests__/__shared__/hardwareBack';
import { mapPalette, spacing } from '@/theme';
import { MAP_CONTROL_SIZE } from '@/features/maps/components/MapControlButton';
import { sportMarkColour } from '@/features/maps/lib/activityCategories';
import { useHeatmapPreference } from '@/features/maps/stores/HeatmapPreferenceStore';
import type { SurfacePatch } from '@/features/maps/lib/mapSurfacePatch';
import type { MapLayerSpec } from '@/features/maps/lib/htmlBuilders';
import {
  CLUSTER_CIRCLE_LAYER_ID,
  CLUSTER_SOURCE_ID,
} from '@/features/maps/lib/regionalMapLayerSpecs';
import type { OpeningFrame } from '@/features/maps/lib/openingFrame';

// The map page is hidden from screen readers, so a query reaching it includes hidden elements.
const MAP_PAGE = { includeHiddenElements: true };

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

/** Every patch the map page was sent, in order. */
const mockPatches: SurfacePatch[] = [];

jest.mock('@/features/maps/lib/mapSurfacePatch', () => {
  const actual = jest.requireActual('@/features/maps/lib/mapSurfacePatch');
  return {
    ...actual,
    createSurfacePatcher: () => {
      const patcher = actual.createSurfacePatcher();
      return {
        ...patcher,
        next: (specs: unknown) => {
          const result = patcher.next(specs);
          if (result.patch) mockPatches.push(result.patch);
          return result;
        },
      };
    },
  };
});

/** Every camera fit the map surface was asked for, with its padding. */
const mockFitBounds = jest.fn();

/** The callbacks and the style the map surface was last rendered with, so a test can read them. */
const mockSurface: { onMapReady?: (() => void) | undefined; mapStyle?: string | undefined } = {};

/** What the page answers a viewport query with, set by a test to the page's state then. */
let mockViewportFeatures: MapFeatureHit[] = [];
const mockQueryViewportFeatures = jest.fn(async (_layers: string[]) => mockViewportFeatures);

jest.mock('@/features/maps/components/MapSurface', () => {
  const ReactLocal = require('react');
  const actual = jest.requireActual('@/features/maps/components/MapSurface');
  return {
    ...actual,
    MapSurface: ReactLocal.forwardRef((props: Record<string, unknown>, ref: unknown) => {
      mockSurface.onMapReady = props.onMapReady as (() => void) | undefined;
      mockSurface.mapStyle = props.mapStyle as string | undefined;
      const inner = ReactLocal.useRef(null);
      ReactLocal.useImperativeHandle(ref, () => ({
        fitBounds: (...args: unknown[]) => mockFitBounds(...args),
        getClusterLeaves: (...args: unknown[]) => inner.current?.getClusterLeaves?.(...args),
        setCamera: (...args: unknown[]) => inner.current?.setCamera?.(...args),
        queryViewportFeatures: (layers: string[]) => mockQueryViewportFeatures(layers),
      }));
      return ReactLocal.createElement(actual.MapSurface, { ...props, ref: inner });
    }),
  };
});

const mockSetOwnParams = jest.fn();

jest.mock('@/shared/app/useSetOwnParams', () => ({
  useSetOwnParams: () => mockSetOwnParams,
}));

const mockClearHeatmapView = jest.fn();
const mockReportHeatmapView = jest.fn();

jest.mock('@/features/maps/lib/heatmapGeneration', () => ({
  ...jest.requireActual('@/features/maps/lib/heatmapGeneration'),
  clearHeatmapView: () => mockClearHeatmapView(),
  reportHeatmapView: (...args: unknown[]) => mockReportHeatmapView(...args),
}));

/** The camera saved on the last session, or null for a first launch. */
let mockStoredCamera: { center: [number, number]; zoom: number } | null = null;

jest.mock('@/features/maps/lib/storage/mapCameraState', () => ({
  ...jest.requireActual('@/features/maps/lib/storage/mapCameraState'),
  getMapCameraState: () => mockStoredCamera,
}));

let mockPathname = '/map';
let mockGlobalStyle = 'light';
const mockGlobalStyleListeners = new Set<() => void>();

function mockSubscribeGlobalStyle(listener: () => void) {
  mockGlobalStyleListeners.add(listener);
  return () => {
    mockGlobalStyleListeners.delete(listener);
  };
}

/** Writes the Explore Map style the way the preferences context does, re-rendering each reader. */
function mockSetGlobalStyle(style: string) {
  mockGlobalStyle = style;
  for (const listener of mockGlobalStyleListeners) listener();
}

jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  useRouter: () => ({ push: jest.fn(), navigate: jest.fn(), back: jest.fn() }),
  usePathname: () => mockPathname,
  useSegments: () => ['(tabs)', 'map'],
}));

jest.mock('@/features/settings/stores/MapPreferencesContext', () => ({
  useMapPreferences: () => {
    const { useSyncExternalStore } = require('react');
    // Subscribed as the context is, so a change re-renders every reader of the preference.
    useSyncExternalStore(mockSubscribeGlobalStyle, () => mockGlobalStyle);
    return {
      preferences: { defaultStyle: 'light' },
      getGlobalMapStyle: () => mockGlobalStyle,
      setGlobalMapStyle: async (style: string | null) => mockSetGlobalStyle(style ?? 'light'),
      getStyleForActivity: () => 'light',
    };
  },
}));

const mockStatusBarStyles: string[] = [];

jest.mock('expo-status-bar', () => ({
  ...jest.requireActual('expo-status-bar'),
  StatusBar: ({ style }: { style: string }) => {
    mockStatusBarStyles.push(style);
    return null;
  },
}));

const SECTION = {
  id: 'sec-1',
  sectionType: 'auto',
  name: 'Hill Climb',
  sportTypes: ['Ride'],
  polyline: [
    { lat: 46.95, lng: 7.45 },
    { lat: 46.96, lng: 7.46 },
  ],
  distanceMeters: 1200,
  activityIds: ['a1'],
  visitCount: 3,
};

const mockSectionDetail = jest.fn((id: string | null) => ({
  section: id ? SECTION : null,
}));

jest.mock('@/shared/native/useSectionDetail', () => ({
  useSectionDetail: (id: string | null) => mockSectionDetail(id),
}));

jest.mock('@/features/routes/stores/RouteSettingsStore', () => ({
  isHeatmapEnabled: () => true,
}));

jest.mock('@/shared/app', () => ({
  useTheme: () => ({ isDark: false }),
  useMetricSystem: () => true,
}));

jest.mock('@/shared/native/engine', () => ({
  isEngineReady: () => true,
  getEngine: () => ({ getGpsTrack: () => 'encoded', subscribe: () => () => {} }),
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

function activity(id: string, overrides: Partial<ActivityBoundsItem> = {}): ActivityBoundsItem {
  return {
    id,
    bounds: { minLat: 46.94, minLng: 7.44, maxLat: 46.96, maxLng: 7.46 },
    type: 'Ride',
    name: `Ride ${id}`,
    date: Date.UTC(2026, 0, 15, 10, 0, 0) / 1000,
    distance: 42_000,
    duration: 5400,
    ...overrides,
  };
}

/** What the engine answers for one activity by id, from the list a test holds. */
const library: { items: ActivityBoundsItem[] } = { items: [] };

beforeEach(() => {
  (maps.getMapActivity as jest.Mock).mockImplementation((id: string) => {
    const a = library.items.find((item) => item.id === id);
    return a && { activityId: a.id, sportType: a.type, isVirtual: false, ...a };
  });
});

/** The map as the screen gives it: the kept count and bounds, with the list behind the engine's by-id read. */
function RegionalOver({
  activities = [],
  ...rest
}: Omit<React.ComponentProps<typeof RegionalMapView>, 'activityCount' | 'keptBounds'> & {
  activities?: ActivityBoundsItem[];
}) {
  useLayoutEffect(() => {
    library.items = activities;
  }, [activities]);
  const keptBounds =
    activities.length === 0
      ? null
      : {
          minLat: Math.min(...activities.map((a) => a.bounds.minLat)),
          maxLat: Math.max(...activities.map((a) => a.bounds.maxLat)),
          minLng: Math.min(...activities.map((a) => a.bounds.minLng)),
          maxLng: Math.max(...activities.map((a) => a.bounds.maxLng)),
        };
  return <RegionalMapView activityCount={activities.length} keptBounds={keptBounds} {...rest} />;
}

/** The 3D toggle is a row of the layers menu, which a press of it closes. */
async function press3D() {
  if (!screen.queryByTestId('map-layers-menu')) {
    await fireEvent.press(screen.getByTestId('map-layers'));
  }
  await fireEvent.press(screen.getByTestId('map-toggle-3d'));
}

/** Lets a real timer run out, for a debounce or a delayed query the map schedules. */
function pause(ms: number) {
  return act(() => new Promise((resolve) => setTimeout(resolve, ms)));
}

/** A press of a style closes the layers menu, so each step opens it again. */
async function chooseMapStyle(style: 'light' | 'dark' | 'satellite') {
  if (!screen.queryByTestId('map-layers-menu')) {
    await act(async () => fireEvent.press(screen.getByTestId('map-layers')));
  }
  await act(async () => fireEvent.press(screen.getByTestId(`map-toggle-style-${style}`)));
}

function renderRegional(props: Partial<React.ComponentProps<typeof RegionalOver>> = {}) {
  return render(
    <SafeAreaProvider initialMetrics={METRICS}>
      <RegionalOver activities={[activity('a1'), activity('a2')]} {...props} />
    </SafeAreaProvider>
  );
}

/** Opens over the Swiss activities, whose densest cluster is the credit's first reading. */
const SWISS_OPENING_FRAME: OpeningFrame = {
  targetBounds: { sw: [7.44, 46.94], ne: [7.46, 46.96] },
  center: [7.45, 46.95],
  worldSpanning: false,
  clusterZoom: 12,
};
const VIENNA_CENTER: [number, number] = [16.37, 48.21];
const VIENNA_BOUNDS = {
  sw: [16.3, 48.15] as [number, number],
  ne: [16.45, 48.28] as [number, number],
};

describe('RegionalMapView', () => {
  beforeEach(() => {
    mockSetGlobalStyle('light');
  });

  /**
   * Scenario: a link names a section, so the popup opens without a tap on the
   * overlay.
   *
   * Expected behaviour: the popup shows for the named id, and nothing opens
   * when the link names none.
   */
  it('opens the popup for the section a link names', async () => {
    await renderRegional({ selectSectionId: 'sec-1' });

    expect(mockSectionDetail).toHaveBeenCalledWith('sec-1');
    expect(screen.getByTestId('section-popup')).toBeTruthy();
  });

  /**
   * Scenario: the map tab stays mounted, so a second link names another section.
   *
   * Expected behaviour: the popup follows the new id.
   */
  it('opens the popup for a section a later link names', async () => {
    const view = await renderRegional({ selectSectionId: 'sec-1' });
    mockSectionDetail.mockClear();

    await view.rerender(
      <SafeAreaProvider initialMetrics={METRICS}>
        <RegionalOver activities={[activity('a1'), activity('a2')]} selectSectionId="sec-2" />
      </SafeAreaProvider>
    );

    expect(mockSectionDetail).toHaveBeenLastCalledWith('sec-2');
  });

  /**
   * Scenario: the athlete hid the sections overlay earlier, then follows a section link.
   *
   * Expected behaviour: the link turns the overlay on and the popup shows.
   */
  it('opens the popup for a linked section while the overlay preference is off', async () => {
    useHeatmapPreference.setState({ sectionsVisible: false });
    try {
      await renderRegional({ selectSectionId: 'sec-1' });

      expect(screen.getByTestId('section-popup')).toBeTruthy();
    } finally {
      useHeatmapPreference.setState({ sectionsVisible: true });
    }
  });

  /**
   * Scenario: the athlete closes a linked section's popup, then taps Show on map
   * for the same section again.
   *
   * Expected behaviour: closing the popup clears the link, and the same section
   * opens again once the link names it anew.
   */
  it('opens a linked section again after its popup is closed and the link is taken anew', async () => {
    const view = await renderRegional({ selectSectionId: 'sec-1' });

    await fireEvent.press(screen.getByTestId('section-popup-close'));

    expect(screen.queryByTestId('section-popup')).toBeNull();
    expect(mockSetOwnParams).toHaveBeenCalledWith({ section: undefined });

    await view.rerender(
      <SafeAreaProvider initialMetrics={METRICS}>
        <RegionalOver activities={[activity('a1'), activity('a2')]} />
      </SafeAreaProvider>
    );
    await view.rerender(
      <SafeAreaProvider initialMetrics={METRICS}>
        <RegionalOver activities={[activity('a1'), activity('a2')]} selectSectionId="sec-1" />
      </SafeAreaProvider>
    );

    expect(screen.getByTestId('section-popup')).toBeTruthy();
  });

  /**
   * Scenario: a link names a section while the sheet is raised over the foot of the map.
   *
   * Expected behaviour: the camera fits the section with the padding the map tab uses for its
   * sheet and popup, so the section is not centred under them.
   */
  it('fits the camera to a linked section with the map tab padding', async () => {
    const view = await renderRegional({ bottomClearance: 140 });
    await fireEvent(screen.getByTestId('maplibre-map', MAP_PAGE), 'layout', {
      nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 844 } },
    });

    await view.rerender(
      <SafeAreaProvider initialMetrics={METRICS}>
        <RegionalOver
          activities={[activity('a1'), activity('a2')]}
          selectSectionId="sec-1"
          bottomClearance={140}
        />
      </SafeAreaProvider>
    );

    expect(mockFitBounds).toHaveBeenCalledTimes(1);
    const [, padding] = mockFitBounds.mock.calls[0] as [unknown, unknown];
    expect(padding).toEqual(
      mapTabFitInset({
        width: 390,
        height: 844,
        sheetHeight: 140,
        popupHeight: popupMaxHeight(844, 148, METRICS.insets.top) ?? 0,
        insetTop: METRICS.insets.top,
        insetBottom: METRICS.insets.bottom,
        coveredRight: spacing.md + MAP_CONTROL_SIZE,
      })
    );
  });

  /**
   * Scenario: a cold link names an activity before the map has been measured, so the fit
   * has no padding to clear the sheet with when the activity first loads.
   *
   * Expected behaviour: the fit is held and runs over that activity's bounds once the map
   * reports its size, rather than being marked done and dropped.
   */
  it('fits a focused activity once the map is measured after the link arrived', async () => {
    mockFitBounds.mockClear();
    await renderRegional({
      activities: [
        activity('a1'),
        activity('a2', {
          bounds: { minLat: -23.0, minLng: -43.2, maxLat: -22.9, maxLng: -43.1 },
        }),
      ],
      focusActivityId: 'a2',
      bottomClearance: 140,
    });
    expect(mockFitBounds).not.toHaveBeenCalled();

    await fireEvent(screen.getByTestId('maplibre-map', MAP_PAGE), 'layout', {
      nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 844 } },
    });

    const focusFits = mockFitBounds.mock.calls.filter(
      ([bounds]) => (bounds as { sw: [number, number] }).sw[1] === -23.0
    );
    expect(focusFits.length).toBeGreaterThan(0);
  });

  beforeEach(() => {
    (decodeCoords as jest.Mock).mockReturnValue([{ latitude: 46.95, longitude: 7.45 }]);
    mockPathname = '/map';
  });

  /**
   * Scenario: the markers are drawn into the map canvas, so no automation can
   * tap one. A deep link names the activity to open instead.
   *
   * Expected behaviour: the named activity's popup shows with its actions, the
   * close button dismisses it, and an unknown id opens nothing.
   */
  it('opens the popup for the activity a deep link names, and closes it', async () => {
    await renderRegional({ selectActivityId: 'a2' });

    expect(screen.getByTestId('activity-popup')).toBeTruthy();
    expect(screen.getByText('Ride a2')).toBeTruthy();
    expect(screen.getByTestId('activity-popup-view-details')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('activity-popup-close'));
    expect(screen.queryByTestId('activity-popup')).toBeNull();
  });

  /**
   * Scenario: a popup is open over the Map tab and the athlete presses back.
   *
   * Expected behaviour: back closes the popup and stays on the map, and the
   * next back is left to the navigator.
   */
  it.each([
    ['activity', { selectActivityId: 'a2' }],
    ['section', { selectSectionId: 'sec-1' }],
  ])('closes the %s popup on back', async (kind, props) => {
    const back = stubHardwareBack();
    try {
      await renderRegional(props);
      expect(screen.getByTestId(`${kind}-popup`)).toBeTruthy();

      await act(() => {
        expect(back.press()).toBe(true);
      });

      expect(screen.queryByTestId(`${kind}-popup`)).toBeNull();
      expect(back.press()).toBe(false);
    } finally {
      back.restore();
    }
  });

  /**
   * Scenario: the host's filter sheet is raised, so it and its credit cover the
   * foot of the map far past where a fixed offset would put a popup.
   *
   * Expected behaviour: each popup sits above the clearance the host reports.
   */
  it.each([
    ['activity', { selectActivityId: 'a2' }],
    ['section', { selectSectionId: 'sec-1' }],
  ])('sets the %s popup above the raised sheet', async (kind, props) => {
    await renderRegional({ ...props, bottomClearance: 460 });

    const style = StyleSheet.flatten(screen.getByTestId(`${kind}-popup`).props.style);
    expect(style.bottom).toBeGreaterThanOrEqual(460);
  });

  /**
   * Scenario: a link names an activity and the map is given only how many the filters keep, no
   * list of them.
   *
   * Expected behaviour: the popup opens from the engine's read of that one activity by id.
   */
  it('opens the popup for a linked activity from the engine by-id read, with no list given', async () => {
    (maps.getMapActivity as jest.Mock).mockImplementation((id: string) => ({
      activityId: id,
      sportType: 'Ride',
      isVirtual: false,
      bounds: { minLat: 46.94, minLng: 7.44, maxLat: 46.96, maxLng: 7.46 },
      name: `Ride ${id}`,
      date: Date.UTC(2026, 0, 15, 10, 0, 0) / 1000,
      distance: 42_000,
      duration: 5400,
    }));
    await render(
      <SafeAreaProvider initialMetrics={METRICS}>
        <RegionalMapView activityCount={2} keptBounds={null} selectActivityId="a2" />
      </SafeAreaProvider>
    );

    expect(maps.getMapActivity).toHaveBeenCalledWith('a2');
    expect(screen.getByText('Ride a2')).toBeTruthy();
  });

  it('opens no popup for an activity that is not on the map', async () => {
    await renderRegional({ selectActivityId: 'missing' });

    expect(screen.queryByTestId('activity-popup')).toBeNull();
  });

  it('opens the popup once the named activity arrives', async () => {
    const view = await renderRegional({ activities: [], selectActivityId: 'a1' });
    expect(screen.queryByTestId('activity-popup')).toBeNull();

    await view.rerender(
      <SafeAreaProvider initialMetrics={METRICS}>
        <RegionalOver activities={[activity('a1')]} selectActivityId="a1" />
      </SafeAreaProvider>
    );
    expect(screen.getByTestId('activity-popup')).toBeTruthy();
  });

  /** Tells the map page's host what the page posted. */
  async function postFromPage(message: Record<string, unknown>) {
    await fireEvent(screen.getByTestId('maplibre-map', MAP_PAGE), 'message', {
      nativeEvent: { data: JSON.stringify(message) },
    });
  }

  function lastTerrain(): SurfacePatch['terrain'] {
    const withTerrain = mockPatches.filter((patch) => patch.terrain !== undefined);
    return withTerrain.at(-1)?.terrain;
  }

  function lastLayer(id: string): MapLayerSpec | undefined {
    const withLayers = mockPatches.filter((patch) => patch.layers);
    return withLayers.at(-1)?.layers?.find((layer) => layer.id === id);
  }

  function tapOn(layerId: string, id: string) {
    const feature = { layerId, id: null, properties: { id }, geometry: null };
    return postFromPage({
      type: 'mapClick',
      coordinate: [7.45, 46.95],
      point: [100, 100],
      feature,
      features: [feature],
    });
  }

  /**
   * Scenario: the athlete presses 3D on the map tab, then presses it again.
   *
   * Expected behaviour: the one map page stays mounted and is told to tilt over
   * terrain, then to lie flat again. No second page is mounted, and the page is
   * sent no source again, which a new page would need.
   */
  it('tilts the one map page over terrain when 3D is enabled', async () => {
    mockPatches.length = 0;
    await renderRegional();
    await postFromPage({ type: 'mapReady' });
    const sentBefore = mockPatches.length;
    expect(lastTerrain()).toBeUndefined();

    await press3D();
    expect(screen.queryByTestId('webview', MAP_PAGE)).toBeNull();
    expect(screen.getByTestId('maplibre-map', MAP_PAGE)).toBeTruthy();
    expect(lastTerrain()).toEqual({ exaggeration: expect.any(Number), pitch: expect.any(Number) });
    expect(lastTerrain()?.pitch).toBeGreaterThan(0);
    expect(mockPatches.slice(sentBefore).some((patch) => patch.sources)).toBe(false);

    await press3D();
    expect(screen.queryByTestId('webview', MAP_PAGE)).toBeNull();
    expect(lastTerrain()).toBeNull();
  });

  /**
   * Scenario: in 3D the athlete taps a section line.
   *
   * Expected behaviour: as in 2D, the section's popup opens and the page is
   * sent a section line widened for the chosen one, so its line is cased and
   * the rest dim.
   */
  it('cases a section tapped in 3D, as in 2D', async () => {
    mockPatches.length = 0;
    await renderRegional();
    await postFromPage({ type: 'mapReady' });
    await press3D();

    await tapOn('sections-line', 'sec-1');

    expect(screen.getByTestId('section-popup')).toBeTruthy();
    const width = lastLayer('sections-line')?.paint?.['line-width'] as unknown[];
    expect(width[0]).toBe('case');
    expect(JSON.stringify(width)).toContain('sec-1');
  });

  /**
   * Scenario: in 3D, with the routes layer on, the athlete taps a route line.
   *
   * Expected behaviour: as in 2D, the route's popup opens and its line is cased.
   */
  it('opens the popup for a route tapped in 3D', async () => {
    mockPatches.length = 0;
    useHeatmapPreference.setState({ routesVisible: true });
    try {
      await renderRegional({
        routeCount: 1,
        routeLines: {
          generation: 1,
          routes: [
            {
              routeId: 'route-1',
              name: 'Lakeside loop',
              activityCount: 4,
              distanceMeters: 21_000,
              polyline: new ArrayBuffer(0),
            },
          ],
        },
      });
      await postFromPage({ type: 'mapReady' });
      await press3D();

      await tapOn('routes-line', 'route-1');

      expect(screen.getByTestId('route-popup')).toBeTruthy();
      const width = lastLayer('routes-line')?.paint?.['line-width'] as unknown[];
      expect(width[0]).toBe('case');
      expect(JSON.stringify(width)).toContain('route-1');
    } finally {
      useHeatmapPreference.setState({ routesVisible: false });
    }
  });

  it('lays the same page flat and says why when it has no elevation tiles', async () => {
    mockPatches.length = 0;
    await renderRegional();
    await postFromPage({ type: 'mapReady' });

    await press3D();
    expect(screen.queryByTestId(TERRAIN_UNAVAILABLE_TEST_ID)).toBeNull();
    expect(lastTerrain()).not.toBeNull();

    await postFromPage({ type: 'terrainUnavailable', reason: 'no terrain tiles: 6 failed' });

    expect(screen.queryByTestId('webview', MAP_PAGE)).toBeNull();
    expect(screen.getByTestId('maplibre-map', MAP_PAGE)).toBeTruthy();
    expect(lastTerrain()).toBeNull();
    expect(screen.getByTestId(TERRAIN_UNAVAILABLE_TEST_ID)).toBeTruthy();
  });

  /**
   * Scenario: a filter change on the Map tab built a mark for every kept activity on the JS
   * thread, and the surface patcher serialised the whole set into the page script.
   *
   * Expected behaviour: the marks source is the engine's URL for the key the read answered, so
   * the page is sent the same bytes for three activities as for three thousand, and no mark
   * is built here at all.
   */
  it('sends the marks as the engine URL, the same bytes for three activities as three thousand', async () => {
    const sentMarks = async (count: number) => {
      mockPatches.length = 0;
      const view = await renderRegional({
        activities: Array.from({ length: count }, (_, i) => activity(`a${i}`)),
        marksKey: '9f0c3a71d2e4b685',
      });
      await postFromPage({ type: 'mapReady' });
      const sent = mockPatches.flatMap((patch) =>
        patch.sources?.[CLUSTER_SOURCE_ID] ? [JSON.stringify(patch.sources[CLUSTER_SOURCE_ID])] : []
      );
      await view.unmount();
      return sent;
    };

    const few = await sentMarks(3);
    const many = await sentMarks(3_000);

    expect(few.length).toBeGreaterThan(0);
    expect(many.map((json) => json.length)).toEqual(few.map((json) => json.length));
    const data = (JSON.parse(few[0] ?? '{}') as { data: unknown }).data;
    expect(typeof data).toBe('string');
    expect(data as string).toContain('veloq-geo/activity-marks/9f0c3a71d2e4b685');
  });

  describe('3D selected line colour', () => {
    /**
     * Scenario: an activity is selected on the global map with the heatmap enabled, then the
     * map switches to 3D.
     *
     * Expected behaviour: the tilted map draws the selected line in the colour the flat one
     * uses, the heatmap colour while the heatmap is shown and the sport colour once it is hidden.
     */
    it('follows the heatmap switch the 2D line follows', async () => {
      mockPatches.length = 0;
      await renderRegional({ activities: [activity('a1')], selectActivityId: 'a1' });
      await postFromPage({ type: 'mapReady' });
      await press3D();
      expect(lastTerrain()).not.toBeNull();
      expect(lastLayer('selected-route-line')?.paint?.['line-color']).toBe(mapPalette('light').ink);

      await fireEvent.press(screen.getByTestId('map-layers'));
      await fireEvent.press(screen.getByTestId('map-toggle-heatmap'));
      expect(lastLayer('selected-route-line')?.paint?.['line-color']).toBe(
        sportMarkColour('Ride', false)
      );
    });
  });

  it('tears the surface down when the tab loses focus and rebuilds it on return', async () => {
    const view = await renderRegional();
    expect(screen.getByTestId('maplibre-map', MAP_PAGE)).toBeTruthy();

    mockPathname = '/activity/a1';
    await view.rerender(
      <SafeAreaProvider initialMetrics={METRICS}>
        <RegionalOver activities={[activity('a1'), activity('a2')]} />
      </SafeAreaProvider>
    );
    expect(screen.queryByTestId('maplibre-map', MAP_PAGE)).toBeNull();

    mockPathname = '/map';
    await view.rerender(
      <SafeAreaProvider initialMetrics={METRICS}>
        <RegionalOver activities={[activity('a1'), activity('a2')]} />
      </SafeAreaProvider>
    );
    expect(screen.getByTestId('maplibre-map', MAP_PAGE)).toBeTruthy();
  });

  /**
   * Scenario: a tap where two sections overlap pushes the section chooser, a
   * sheet route, over the map tab, so the pathname is the sheet's.
   *
   * Expected behaviour: the map stays mounted under the sheet, keeps setting
   * the status bar and keeps its heatmap view, and leaving the tab from under
   * the sheet still tears it down.
   */
  it('keeps the surface mounted under a sheet opened over the tab', async () => {
    mockClearHeatmapView.mockClear();
    const view = await renderRegional();
    const rerender = () =>
      view.rerender(
        <SafeAreaProvider initialMetrics={METRICS}>
          <RegionalOver activities={[activity('a1'), activity('a2')]} />
        </SafeAreaProvider>
      );

    mockPathname = '/sheets/section-chooser';
    mockStatusBarStyles.length = 0;
    await rerender();
    expect(screen.getByTestId('maplibre-map', MAP_PAGE)).toBeTruthy();
    expect(mockStatusBarStyles.at(-1)).toBe('dark');
    expect(mockClearHeatmapView).not.toHaveBeenCalled();

    mockPathname = '/map';
    await rerender();
    expect(screen.getByTestId('maplibre-map', MAP_PAGE)).toBeTruthy();

    mockPathname = '/activity/a1';
    await rerender();
    mockPathname = '/sheets/stat-detail';
    await rerender();
    expect(screen.queryByTestId('maplibre-map', MAP_PAGE)).toBeNull();
    mockPathname = '/map';
  });

  /**
   * Scenario: in the light app theme the athlete cycles the map from the light
   * style through dark to satellite and back, all drawn under the status bar.
   *
   * Expected behaviour: the status bar takes light glyphs over the dark style
   * and the imagery, dark ones over the light style, and sets nothing once the
   * tab loses focus.
   */
  it('sets the status bar style from the map style while the tab is focused', async () => {
    mockStatusBarStyles.length = 0;
    const view = await renderRegional();
    expect(mockStatusBarStyles.at(-1)).toBe('dark');

    expect(screen.queryByTestId('map-style-toggle')).toBeNull();
    await chooseMapStyle('dark');
    expect(mockStatusBarStyles.at(-1)).toBe('light');
    await chooseMapStyle('satellite');
    expect(mockStatusBarStyles.at(-1)).toBe('light');
    await chooseMapStyle('light');
    expect(mockStatusBarStyles.at(-1)).toBe('dark');

    mockPathname = '/activity/a1';
    mockStatusBarStyles.length = 0;
    await view.rerender(
      <SafeAreaProvider initialMetrics={METRICS}>
        <RegionalOver activities={[activity('a1'), activity('a2')]} />
      </SafeAreaProvider>
    );
    expect(mockStatusBarStyles).toEqual([]);
    mockPathname = '/map';
  });

  /**
   * Scenario: the athlete opens the Map tab, then changes the Explore Map style in Settings. The
   * tab stays mounted, so the change arrives while it is open.
   *
   * Expected behaviour: the surface draws the style the preference holds at each change, the
   * default included, without a remount or a tap on the map's own style control.
   */
  it('draws the Explore Map style the preference holds under the open tab', async () => {
    await renderRegional();
    expect(mockSurface.mapStyle).toBe('light');

    await act(async () => mockSetGlobalStyle('satellite'));
    expect(mockSurface.mapStyle).toBe('satellite');

    await act(async () => mockSetGlobalStyle('light'));
    expect(mockSurface.mapStyle).toBe('light');
  });

  /**
   * Scenario: the athlete's activities are in Switzerland, so the map opens over them on the
   * light base. They pan over Vienna, which settles on the light base, and then switch to
   * satellite.
   *
   * Expected behaviour: the credit names the imagery drawn over Vienna, where the athlete
   * settled, not the cluster the map opened on.
   */
  it('credits the satellite imagery under the settled view, not the opening cluster', async () => {
    const onAttributionChange = jest.fn();
    await renderRegional({ onAttributionChange, openingFrame: SWISS_OPENING_FRAME });
    await postFromPage({ type: 'mapReady' });
    await postFromPage({
      type: 'regionDidChange',
      center: VIENNA_CENTER,
      zoom: 11,
      bearing: 0,
      pitch: 0,
      bounds: VIENNA_BOUNDS,
    });
    // The settle is debounced, so the view is read once the debounce has passed.
    await pause(REGION_SETTLE_DEBOUNCE_MS + 100);

    await chooseMapStyle('dark');
    await chooseMapStyle('satellite');

    const credit = onAttributionChange.mock.calls.at(-1)?.[0] as string;
    expect(credit).toContain(MAP_SOURCE_CREDITS.austria.shortCredit);
    expect(credit).not.toContain(MAP_SOURCE_CREDITS.swisstopo.shortCredit);
  });

  /**
   * Scenario: the athlete opens the map over one town and leaves the tab. The
   * next tile pass still put that town first, for a screen nobody has open.
   *
   * Expected behaviour: leaving the tab clears the priority view. Staying on
   * the tab, or entering 3D, which still shows the same ground, does not.
   */
  it('forgets the heatmap priority view when the tab loses focus', async () => {
    mockClearHeatmapView.mockClear();
    const view = await renderRegional();
    await press3D();
    await press3D();
    await view.rerender(
      <SafeAreaProvider initialMetrics={METRICS}>
        <RegionalOver activities={[activity('a1'), activity('a2')]} />
      </SafeAreaProvider>
    );
    expect(mockClearHeatmapView).not.toHaveBeenCalled();

    mockPathname = '/activity/a1';
    await view.rerender(
      <SafeAreaProvider initialMetrics={METRICS}>
        <RegionalOver activities={[activity('a1'), activity('a2')]} />
      </SafeAreaProvider>
    );

    expect(mockClearHeatmapView).toHaveBeenCalledTimes(1);
  });

  /**
   * Scenario: the map reopens on the camera the athlete left. A restored camera gets
   * no fit and no region event, so nothing else tells the heatmap tile pass where it is.
   *
   * Expected behaviour: once the surface is ready, the restored view is reported as a
   * settle reports it, and a first launch with nothing saved reports nothing.
   */
  describe('the camera the map reopens on', () => {
    afterEach(() => {
      mockStoredCamera = null;
      mockReportHeatmapView.mockClear();
    });

    it('reports the restored view to the heatmap once the surface is ready', async () => {
      mockStoredCamera = { center: [7.44, 46.94], zoom: 15 };
      await renderRegional();
      act(() => mockSurface.onMapReady?.());
      expect(mockReportHeatmapView).toHaveBeenLastCalledWith([7.44, 46.94], 15);
    });

    it('reports nothing on a first launch with no saved camera', async () => {
      mockStoredCamera = null;
      await renderRegional();
      act(() => mockSurface.onMapReady?.());
      expect(mockReportHeatmapView).not.toHaveBeenCalled();
    });

    /**
     * Scenario: the map reopens on the Vienna view the athlete left, over activities that lie in
     * Switzerland. A restored camera gets no region event, so nothing else reports where it is.
     *
     * Expected behaviour: a switch to satellite after the surface is ready credits the imagery
     * under the restored view, not the cluster the map would have opened on.
     */
    it('credits the restored view for satellite, not the opening cluster', async () => {
      mockStoredCamera = { center: VIENNA_CENTER, zoom: 11 };
      const onAttributionChange = jest.fn();
      await renderRegional({ onAttributionChange, openingFrame: SWISS_OPENING_FRAME });
      await postFromPage({ type: 'mapReady' });

      await chooseMapStyle('dark');
      await chooseMapStyle('satellite');

      const credit = onAttributionChange.mock.calls.at(-1)?.[0] as string;
      expect(credit).toContain(MAP_SOURCE_CREDITS.austria.shortCredit);
      expect(credit).not.toContain(MAP_SOURCE_CREDITS.swisstopo.shortCredit);
    });
  });

  describe('the cluster counts a screen reader hears', () => {
    let screenReader: jest.SpyInstance;
    beforeEach(async () => {
      // The spoken label is translated, so the count only reaches it once the locale is loaded.
      await initialiseI18n();
      screenReader = jest.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockResolvedValue(true);
    });
    afterEach(() => {
      screenReader.mockResolvedValue(false);
      mockViewportFeatures = [];
    });

    /** A cluster as the page answers a viewport query: its id, its count and where it sits. */
    const cluster = (id: number, count: number): MapFeatureHit => ({
      layerId: CLUSTER_CIRCLE_LAYER_ID,
      id,
      properties: { cluster_id: id, point_count: count },
      geometry: null,
      screen: { x: 120, y: 240 },
    });

    /**
     * Scenario: a screen reader is on and the athlete opens the Map tab. The first query, 250 ms
     * after the mount, finds the page not yet drawing clusters, and the page reports ready after
     * it. Then the athlete chooses one sport, which changes the marks.
     *
     * Expected behaviour: the cluster is announced once the page is ready, and its count follows
     * the filter rather than the unfiltered map.
     */
    it('announces the clusters once the page is ready, and their counts after a filter change', async () => {
      const view = await renderRegional({ marksKey: 'all' });
      await pause(400);
      expect(screen.queryByTestId('map-cluster-count-1')).toBeNull();

      mockViewportFeatures = [cluster(1, 3)];
      await postFromPage({ type: 'mapReady' });
      const announced = await screen.findByTestId('map-cluster-count-1');
      expect(announced.props.accessibilityLabel).toMatch(/3/);

      mockViewportFeatures = [cluster(1, 2)];
      await view.rerender(
        <SafeAreaProvider initialMetrics={METRICS}>
          <RegionalOver activities={[activity('a1'), activity('a2')]} marksKey="ride" />
        </SafeAreaProvider>
      );
      await pause(400);
      const filtered = screen.getByTestId('map-cluster-count-1').props.accessibilityLabel;
      expect(filtered).toMatch(/2/);
      expect(filtered).not.toMatch(/3/);
    });
  });

  describe('degenerate input', () => {
    const cases: [string, Partial<React.ComponentProps<typeof RegionalOver>>][] = [
      ['an empty activity list', { activities: [] }],
      [
        'collapsed bounds',
        {
          activities: [
            activity('a1', {
              bounds: { minLat: 46.948, minLng: 7.447, maxLat: 46.948, maxLng: 7.447 },
            }),
          ],
        },
      ],
    ];

    it.each(cases)('survives %s', async (_label, props) => {
      await expect((async () => renderRegional(props))()).resolves.not.toThrow();
      expect(screen.getByTestId('maplibre-map', MAP_PAGE)).toBeTruthy();
    });
  });
});
