import React from 'react';
import { StyleSheet, View } from 'react-native';
import { fireEvent, screen, within, render, act, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { mapPalette } from '@/theme';
import {
  ActivityMapView,
  ACTIVITY_MAP_2D_LAYER_TEST_ID,
  ACTIVITY_MAP_POSTER_TEST_ID,
  ACTIVITY_MAP_LOADING_CUE_TEST_ID,
} from '@/features/maps/components/ActivityMapView';
import type { LatLng } from '@/shared/geo/polyline';
import { streamsFromArrays } from '@/features/activity/lib/streams';
import { initialiseI18n } from '@/i18n';
import { DIVERGING_BANDS } from '@/features/maps/lib/divergingStep';
import { gradeStepTokenColour } from '@/features/maps/lib/gradientLineColor';
import { renderStaged } from '@/__tests__/__shared__/stagedRender';
import { TERRAIN_3D_CONFIG } from '@/features/maps/components/mapStyles';
import type { SurfacePatch } from '@/features/maps/lib/mapSurfacePatch';
import {
  MAP_SURFACE_TEST_ID,
  MAP_SURFACE_UNAVAILABLE_TEST_ID,
  MapSurface,
} from '@/features/maps/components/MapSurface';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import {
  focusFitInset,
  selectionCameraSpec,
  type MapSideCover,
} from '@/features/maps/lib/selectionFrame';
import type { LngLat } from '@/features/maps/lib/coordinates';
import { MAP_SHEET_PEEK_STOP, mapSheetCoveredHeight } from '@/shared/app/mapSheetStop';
import { RouteMapView } from '@/features/routes/components/RouteMapView';
import { SectionMapView } from '@/features/routes/components/SectionMapView';
import { useHeatmapPreference } from '@/features/maps/stores/HeatmapPreferenceStore';
import { heatmapRasterSource } from '@/features/maps/lib/heatmapTiles';
import { routeLinesSourceData } from '@/features/maps/lib/routeLineCollection';
import { maps } from 'veloqrs';
import { encodeTrack } from '@/__tests__/__shared__/trackBytes';
import { MapSheetHostContext, type MapSheetHostValue } from '@/shared/app/MapSheetHost';
import { hostTerrain3D, openHost, useMapSheetHosts } from '@/shared/app/mapSheetHost';
import { resolveTerrain3D } from '@/features/maps/lib/cameraAngle';
import {
  forgetCameraOverrides,
  getCameraOverride,
  setCameraOverride,
} from '@/features/maps/lib/storage/terrainCameraOverrides';
import { MapPreferencesProvider, useMapPreferences } from '@/features/settings';
import { useActivityMapChoices } from '@/features/activity/hooks/useActivityMapChoices';
import { TRACK_FIT_PADDING } from '@/features/maps/lib/activityCamera';
import { rebuildReleasedSurfaces } from '@/features/maps/lib/mapSurfaceRegistry';
import type { FrequentSection, RoutePoint } from '@/types';
import { MapSurfaceSlot } from '@/features/maps/components/MapSurfaceSlot';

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

jest.mock('@/features/maps/lib/mapSurfacePatch', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/features/maps/lib/mapSurfacePatch', [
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
              if (result.patch) mockPatches.push(result.patch);
              return result;
            },
          };
        },
      };
    },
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
              mockPatchesActivityMap3DCameraCapture.push(result);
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
          const patcher = actual.createSurfacePatcher();
          return {
            ...patcher,
            next: (specs: unknown) => {
              const result = patcher.next(specs);
              mockPatchesActivityMapLocate.push(result);
              return result;
            },
          };
        },
      };
    },
  ])
);

jest.mock('@/features/settings/stores/MapPreferencesContext', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/stores/MapPreferencesContext',
    [
      () => ({
        useMapPreferences: () => ({
          preferences: { defaultStyle: 'light', smartFallback: 'theme' },
          getStyleForActivity: () => mockChosenStyle,
          getTerrain3DMode: () => 'off',
        }),
      }),
      () => ({
        useMapPreferences: () => ({
          preferences: { defaultStyle: 'light' },
          getStyleForActivity: () => 'light',
          getTerrain3DMode: () => 'off',
        }),
      }),
      () => jest.requireActual('@/features/settings/stores/MapPreferencesContext'),
    ]
  )
);

jest.mock('@/shared/app', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app', [
    () => ({
      ...jest.requireActual('@/shared/app'),
      useTheme: () => ({ isDark: false }),
    }),
    () => ({
      useTheme: () => ({ isDark: false }),
    }),
    () => ({
      useTheme: () => ({ isDark: false }),
      useMetricSystem: () => true,
    }),
  ])
);

jest.mock('@/features/maps/lib/storage/terrainPreviewCache', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/maps/lib/storage/terrainPreviewCache',
    [
      () => ({
        ...jest.requireActual('@/features/maps/lib/storage/terrainPreviewCache'),
        hasTerrainPreview: (id: string, style: string, is3D: boolean) =>
          mockCached.has(`${id}-${style}-${is3D}`),
        getTerrainPreviewUri: (id: string, style: string, is3D: boolean) =>
          `file:///previews/${id}-${style}-${is3D}.jpg`,
      }),
      () => jest.requireActual('@/features/maps/lib/storage/terrainPreviewCache'),
      () => ({
        hasTerrainPreview: (id: string, style: string, is3D: boolean) =>
          mockCached.has(`${id}-${style}-${is3D}`),
        getTerrainPreviewUri: (id: string, style: string, is3D: boolean) =>
          `file:///previews/${id}-${style}-${is3D}.jpg`,
        isTerrainPreviewDowngraded: () => false,
        onTerrainCacheReady: () => () => {},
        isTerrainCacheInitialised: () => true,
      }),
      () => ({
        hasTerrainPreview: () => true,
        getTerrainPreviewUri: (id: string) => `file:///previews/${id}.jpg`,
        isTerrainPreviewDowngraded: () => false,
        onTerrainCacheReady: () => () => {},
        isTerrainCacheInitialised: () => true,
      }),
      () => ({
        ...jest.requireActual('@/features/maps/lib/storage/terrainPreviewCache'),
        deleteTerrainPreviewsForActivity: jest.fn(async () => {}),
      }),
    ]
  )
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
    () => ({
      ...jest.requireActual('expo-location'),
      getForegroundPermissionsAsync: jest.fn(),
      requestForegroundPermissionsAsync: jest.fn(),
      getCurrentPositionAsync: jest.fn(),
      Accuracy: { Balanced: 3 },
    }),
  ])
);

jest.mock('react-native-webview', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'react-native-webview',
    [
      () => require('@/__tests__/__shared__/setupStandIns').webViewStandIn(),
      () => ({
        get WebView() {
          return mockWebView;
        },
      }),
      () => ({
        get WebView() {
          return mockWebViewActivityMapFocus;
        },
      }),
      () => ({
        get WebView() {
          return mockWebViewActivityMap3DCameraCapture;
        },
      }),
      () => ({
        get WebView() {
          return mockWebViewActivityMap3DCameraKeeps3D;
        },
      }),
      () => ({
        get WebView() {
          return mockWebViewActivityMapLocate;
        },
      }),
      () => ({
        get WebView() {
          return mockWebViewMapScreenBlurRelease;
        },
      }),
    ],
    1
  )
);

jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'react-native/Libraries/Utilities/useWindowDimensions',
    [
      () => jest.requireActual('react-native/Libraries/Utilities/useWindowDimensions'),
      () => ({
        ...jest.requireActual('react-native/Libraries/Utilities/useWindowDimensions'),
        __esModule: true,
        default: () => ({ width: 390, height: 844, scale: 3, fontScale: 1 }),
      }),
    ],
    1
  )
);

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'react-i18next',
    [
      () => jest.requireActual('react-i18next'),
      () => require('@/__tests__/__shared__/i18nMock').keysOnly(),
      () => require('@/__tests__/__shared__/i18nMock').keysWithValues(),
    ],
    1
  )
);

jest.mock('@/features/maps/lib/heatmapGeneration', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/maps/lib/heatmapGeneration',
    [
      () => jest.requireActual('@/features/maps/lib/heatmapGeneration'),
      () => ({
        ...jest.requireActual('@/features/maps/lib/heatmapGeneration'),
        useHeatmapGeneration: () =>
          require('react').useSyncExternalStore(
            (listener: () => void) => {
              mockGenerationListeners.add(listener);
              return () => mockGenerationListeners.delete(listener);
            },
            () => mockGeneration
          ),
      }),
    ],
    1
  )
);

jest.mock('@/features/maps/components/MapSurfaceSlot', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/maps/components/MapSurfaceSlot',
    [
      () => jest.requireActual('@/features/maps/components/MapSurfaceSlot'),
      () => ({
        ...jest.requireActual('@/features/maps/components/MapSurfaceSlot'),
        SlottedMapSurface: (props: SurfaceProps) => {
          mockSurface = props;
          return null;
        },
      }),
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

jest.mock('@/shared/storage', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/storage',
    [
      () => jest.requireActual('@/shared/storage'),
      () => ({
        getSetting: jest.fn(async () => null),
        setSetting: jest.fn(async () => {}),
        removeSetting: jest.fn(async () => {}),
      }),
    ],
    1
  )
);

jest.mock('expo-router', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'expo-router',
    [
      () => require('@/__tests__/__shared__/setupStandIns').routerStandIn(),
      () => {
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
      },
    ],
    1
  )
);

const MAP_PAGE = { includeHiddenElements: true };

const mockPatches: SurfacePatch[] = [];

let mockChosenStyle = 'light';

const mockCached = new Set<string>();

const METRICS = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, left: 0, right: 0, bottom: 34 },
};

const COORDINATES: LatLng[] = [
  { latitude: 46.948, longitude: 7.447 },
  { latitude: 46.949, longitude: 7.448 },
  { latitude: 46.95, longitude: 7.449 },
  { latitude: 46.951, longitude: 7.45 },
];

function renderActivityMap(props: Partial<React.ComponentProps<typeof ActivityMapView>> = {}) {
  return renderStaged(
    <SafeAreaProvider initialMetrics={METRICS}>
      <ActivityMapView activityType="Ride" coordinates={COORDINATES} showStyleToggle {...props} />
    </SafeAreaProvider>
  );
}

const COORDINATESActivityMapUnavailable: LatLng[] = [
  { latitude: 46.948, longitude: 7.447 },
  { latitude: 46.949, longitude: 7.448 },
  { latitude: 46.95, longitude: 7.449 },
];

function renderActivityMapActivityMapUnavailable() {
  return renderStaged(
    <SafeAreaProvider initialMetrics={METRICS}>
      <ActivityMapView activityType="Ride" coordinates={COORDINATESActivityMapUnavailable} />
    </SafeAreaProvider>
  );
}

const post = (message: object) =>
  fireEvent(screen.getByTestId(MAP_SURFACE_TEST_ID, MAP_PAGE), 'message', {
    nativeEvent: { data: JSON.stringify(message) },
  });

const layerOpacity = () => {
  const style = screen.getByTestId(ACTIVITY_MAP_2D_LAYER_TEST_ID).props.style;
  const flat = Array.isArray(style) ? Object.assign({}, ...style.filter(Boolean)) : style;
  return flat.opacity;
};

function renderHero(props: Partial<React.ComponentProps<typeof ActivityMapView>> = {}) {
  return render(
    <SafeAreaProvider initialMetrics={METRICS}>
      <ActivityMapView activityType="Ride" activityId="a1" coordinates={COORDINATES} {...props} />
    </SafeAreaProvider>
  );
}

interface PageProps {
  onMessage: (event: { nativeEvent: { data: string } }) => void;
  onError?: (event: { nativeEvent: { description: string } }) => void;
}

const mockMountedPage = new Map<'latest', PageProps>();

const mockWebView = React.forwardRef(function MockWebView(
  props: PageProps,
  ref: React.Ref<unknown>
) {
  mockMountedPage.set('latest', props);
  React.useImperativeHandle(ref, () => ({
    injectJavaScript: () => {},
    reload: () => {},
    stopLoading: () => {},
  }));
  return <View />;
});

async function openIn3D() {
  await render(
    <SafeAreaProvider initialMetrics={METRICS}>
      <ActivityMapView
        activityType="Ride"
        activityId="a1"
        coordinates={COORDINATES}
        initial3DCamera={{ center: [7.448, 46.95], zoom: 13, bearing: 0, pitch: 60 }}
      />
    </SafeAreaProvider>
  );
  await waitFor(() => expect(mockMountedPage.has('latest')).toBe(true));
}

interface Page {
  html: string;
  injected: string[];
  onMessage: (event: { nativeEvent: { data: string } }) => void;
}

const mockPages = new Map<string, Page>();

const mockWebViewActivityMapFocus = React.forwardRef(function MockWebView(
  props: {
    testID?: string;
    source?: { html?: string };
    onMessage: (event: { nativeEvent: { data: string } }) => void;
  },
  ref: React.Ref<unknown>
) {
  const id = props.testID ?? 'webview';
  const page = mockPages.get(id) ?? { html: '', injected: [], onMessage: props.onMessage };
  mockPages.set(id, page);
  page.onMessage = props.onMessage;
  page.html = props.source?.html ?? page.html;
  React.useImperativeHandle(ref, () => ({
    injectJavaScript: (script: string) => page.injected.push(script),
    reload: () => {},
    stopLoading: () => {},
  }));
  return <View />;
});

const COORDINATESActivityMapFocus: LatLng[] = Array.from({ length: 6 }, (_, i) => ({
  latitude: 46.948 + i * 0.001,
  longitude: 7.447 + i * 0.001,
}));

const SUBJECT: LngLat[] = [
  [7.448, 46.949],
  [7.45, 46.951],
];

interface Padding {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

const paddingAfter = (text: string, marker: string): Padding => {
  const at = text.indexOf(marker);
  if (at < 0) throw new Error(`no ${marker} in the page`);
  const match = /\{"top":[^}]*\}/.exec(text.slice(at));
  if (!match) throw new Error(`no padding after ${marker}`);
  return JSON.parse(match[0]) as Padding;
};

let mockGeneration = 0;

const mockGenerationListeners = new Set<() => void>();

function finishTilePass() {
  mockGeneration += 1;
  mockGenerationListeners.forEach((listener) => listener());
}

interface SurfaceProps {
  sources: Record<string, { tiles?: string[]; minzoom?: number }>;
  layers: { id: string; filter?: unknown[] }[];
}

let mockSurface: SurfaceProps | null = null;

const POINTS = COORDINATES.map((c) => ({ lat: c.latitude, lng: c.longitude }));

const SECTION = {
  id: 'section-1',
  sectionType: 'auto',
  name: 'Harbour climb',
  sportTypes: ['Ride'],
  polyline: POINTS,
  distanceMeters: 1200,
  activityIds: ['a1'],
  visitCount: 7,
  createdAt: '2026-01-15T10:00:00Z',
};

const ROUTE_GROUP = {
  id: 'route-1',
  name: 'Harbour loop',
  signature: { points: POINTS, distance: 4200 },
  activityIds: ['a1'],
  activityCount: 1,
  type: 'Ride' as const,
};

const libraryLine = (id: string) => ({
  id,
  name: id,
  sportTypes: ['Ride'],
  visitCount: 3,
  distanceMeters: 1500,
  encodedPolyline: encodeTrack(COORDINATES),
});

const KINDS = [
  {
    kind: 'activity' as const,
    ui: () => <ActivityMapView activityType="Ride" coordinates={COORDINATES} showStyleToggle />,
  },
  {
    kind: 'section' as const,
    ui: () => <SectionMapView section={SECTION as never} interactive />,
  },
  {
    kind: 'route' as const,
    ui: () => <RouteMapView routeGroup={ROUTE_GROUP} interactive />,
  },
];

async function renderMap(ui: () => React.ReactElement) {
  await renderStaged(<SafeAreaProvider initialMetrics={METRICS}>{ui()}</SafeAreaProvider>);
}

interface PageActivityMap3DCameraCapture {
  html: string[];
  injected: string[];
  onMessage: (event: { nativeEvent: { data: string } }) => void;
}

const mockPagesActivityMap3DCameraCapture = new Map<string, PageActivityMap3DCameraCapture>();

const mockPatchesActivityMap3DCameraCapture: {
  patch: Record<string, unknown> | null;
  serialised: number;
}[] = [];

const mockWebViewActivityMap3DCameraCapture = React.forwardRef(function MockWebView(
  props: {
    testID?: string;
    onMessage: (event: { nativeEvent: { data: string } }) => void;
    source: { html: string };
  },
  ref: React.Ref<unknown>
) {
  const id = props.testID ?? 'webview';
  const page = mockPagesActivityMap3DCameraCapture.get(id) ?? {
    html: [],
    injected: [],
    onMessage: props.onMessage,
  };
  mockPagesActivityMap3DCameraCapture.set(id, page);
  page.onMessage = props.onMessage;
  if (page.html[page.html.length - 1] !== props.source.html) page.html.push(props.source.html);
  React.useImperativeHandle(ref, () => ({
    injectJavaScript: (script: string) => page.injected.push(script),
    reload: () => {},
    stopLoading: () => {},
  }));
  return <View />;
});

const COORDINATESActivityMap3DCameraCapture: LatLng[] = Array.from({ length: 12 }, (_, i) => ({
  latitude: 46.948 + i * 0.001,
  longitude: 7.447 + i * 0.001,
}));

const CAMERA = { center: [7.45, 46.95] as [number, number], zoom: 13, bearing: 0, pitch: 60 };

const postActivityMap3DCameraCapture = async (message: Record<string, unknown>) => {
  const page = mockPagesActivityMap3DCameraCapture.get('maplibre-map');
  if (!page) throw new Error('the map page did not mount');
  await act(() => page.onMessage({ nativeEvent: { data: JSON.stringify(message) } }));
};

const settleAt = (camera: typeof CAMERA, isUserInteraction: boolean) =>
  postActivityMap3DCameraCapture({
    type: 'regionDidChange',
    ...camera,
    bounds: { sw: [7.4, 46.9], ne: [7.5, 47] },
    isUserInteraction,
  });

const open3D = async (onCameraCapture: jest.Mock) => {
  const view = await renderStaged(
    <SafeAreaProvider initialMetrics={METRICS}>
      <ActivityMapView
        activityType="Ride"
        coordinates={COORDINATESActivityMap3DCameraCapture}
        height={800}
        initial3DCamera={CAMERA}
        showStyleToggle
        onCameraCapture={onCameraCapture}
      />
    </SafeAreaProvider>
  );
  await postActivityMap3DCameraCapture({ type: 'mapReady' });
  return view;
};

interface PageActivityMap3DCameraKeeps3D {
  onMessage: (event: { nativeEvent: { data: string } }) => void;
}

const mockPagesActivityMap3DCameraKeeps3D = new Map<string, PageActivityMap3DCameraKeeps3D>();

const mockWebViewActivityMap3DCameraKeeps3D = React.forwardRef(function MockWebView(
  props: { testID?: string; onMessage: (event: { nativeEvent: { data: string } }) => void },
  ref: React.Ref<unknown>
) {
  mockPagesActivityMap3DCameraKeeps3D.set(props.testID ?? 'webview', {
    onMessage: props.onMessage,
  });
  React.useImperativeHandle(ref, () => ({
    injectJavaScript: () => {},
    reload: () => {},
    stopLoading: () => {},
  }));
  return <View />;
});

const ACTIVITY_ID = 'ride-42';

const LNG_LAT = COORDINATESActivityMap3DCameraCapture.map(
  (c) => [c.longitude, c.latitude] as [number, number]
);

const OPENING_CAMERA = {
  center: [7.45, 46.95] as [number, number],
  zoom: 13,
  bearing: 0,
  pitch: 60,
};

const ATHLETE_CAMERA = {
  center: [7.452, 46.953] as [number, number],
  zoom: 14.2,
  bearing: 135,
  pitch: 72,
};

const EARLIER_CAMERA = {
  center: [7.449, 46.951] as [number, number],
  zoom: 12.5,
  bearing: 300,
  pitch: 55,
};

let prefs: ReturnType<typeof useMapPreferences>;

let undo: () => void = () => {};

function Screen({
  report,
}: {
  report: (current: ReturnType<typeof useMapPreferences>, undoCapture: () => void) => void;
}) {
  const current = useMapPreferences();
  const choices = useActivityMapChoices(ACTIVITY_ID);
  report(current, choices.undoCameraCapture);
  if (!current.isLoaded) return null;
  return (
    <ActivityMapView
      activityId={ACTIVITY_ID}
      activityType="Ride"
      coordinates={COORDINATESActivityMap3DCameraCapture}
      initial3DCamera={OPENING_CAMERA}
      showStyleToggle
      on3DModeChange={choices.on3DModeChange}
      onStyleChange={choices.onStyleChange}
      onCameraCapture={choices.onCameraCapture}
    />
  );
}

const postActivityMap3DCameraKeeps3D = async (message: Record<string, unknown>) => {
  await waitFor(() => expect(mockPagesActivityMap3DCameraKeeps3D.has('maplibre-map')).toBe(true), {
    timeout: 10000,
  });
  const page = mockPagesActivityMap3DCameraKeeps3D.get('maplibre-map')!;
  await act(() => page.onMessage({ nativeEvent: { data: JSON.stringify(message) } }));
};

const settleAtActivityMap3DCameraKeeps3D = (
  camera: typeof OPENING_CAMERA,
  isUserInteraction: boolean
) =>
  postActivityMap3DCameraKeeps3D({
    type: 'regionDidChange',
    ...camera,
    bounds: { sw: [7.4, 46.9], ne: [7.5, 47] },
    isUserInteraction,
  });

async function open3DActivityMap3DCameraKeeps3D() {
  const view = await render(
    <SafeAreaProvider initialMetrics={METRICS}>
      <MapPreferencesProvider>
        <Screen
          report={(current, undoCapture) => {
            prefs = current;
            undo = undoCapture;
          }}
        />
      </MapPreferencesProvider>
    </SafeAreaProvider>
  );
  await waitFor(() => expect(prefs.isLoaded).toBe(true));
  await postActivityMap3DCameraKeeps3D({ type: 'mapReady' });
  return view;
}

/** Presses a row of the activity map's layers menu, opening the menu first when it is closed. */
async function pressLayerRow(
  queries: Pick<typeof screen, 'getByTestId' | 'queryByTestId'>,
  testID: string
) {
  if (!queries.queryByTestId('activity-map-layers-menu')) {
    await fireEvent.press(queries.getByTestId('activity-map-layers'));
  }
  await act(async () => {
    await fireEvent.press(queries.getByTestId(testID));
  });
}

async function leave3D(view: Awaited<ReturnType<typeof open3DActivityMap3DCameraKeeps3D>>) {
  await pressLayerRow(view, 'activity-map-3d-toggle');
}

const verdict = () =>
  resolveTerrain3D({
    mode: prefs.getTerrain3DMode('Ride', ACTIVITY_ID),
    coordinates: LNG_LAT,
    altitude: undefined,
    gain: 0,
    distance: 12000,
    override: getCameraOverride(ACTIVITY_ID) ?? null,
  });

interface PageActivityMapLocate {
  injected: string[];
  onMessage: (event: { nativeEvent: { data: string } }) => void;
}

const mockPagesActivityMapLocate = new Map<string, PageActivityMapLocate>();

const mockPatchesActivityMapLocate: { patch: Record<string, unknown> | null }[] = [];

const mockWebViewActivityMapLocate = React.forwardRef(function MockWebView(
  props: {
    testID?: string;
    onMessage: (event: { nativeEvent: { data: string } }) => void;
  },
  ref: React.Ref<unknown>
) {
  const id = props.testID ?? 'webview';
  const page = mockPagesActivityMapLocate.get(id) ?? { injected: [], onMessage: props.onMessage };
  mockPagesActivityMapLocate.set(id, page);
  page.onMessage = props.onMessage;
  React.useImperativeHandle(ref, () => ({
    injectJavaScript: (script: string) => page.injected.push(script),
    reload: () => {},
    stopLoading: () => {},
  }));
  return <View />;
});

const SECTION_OVERLAYS = [
  {
    id: 's1',
    sectionPolyline: COORDINATESActivityMap3DCameraCapture.slice(2, 8),
    activityPortion: COORDINATESActivityMap3DCameraCapture.slice(2, 8),
    isPR: true,
  },
  {
    id: 's2',
    sectionPolyline: COORDINATESActivityMap3DCameraCapture.slice(6, 11),
    activityPortion: COORDINATESActivityMap3DCameraCapture.slice(6, 11),
  },
];

const TICKS = [1, 2, 3, 4, 5, 6];

const ready = (page: PageActivityMap3DCameraCapture) =>
  act(() => page.onMessage({ nativeEvent: { data: JSON.stringify({ type: 'mapReady' }) } }));

interface PageMapScreenBlurRelease {
  html: string[];
  injected: string[];
  reloads: number;
  onMessage: (event: { nativeEvent: { data: string } }) => void;
}

const mockPagesMapScreenBlurRelease = new Map<string, PageMapScreenBlurRelease>();

const mockFocus = { focused: true, listeners: new Set<() => void>() };

const mockWebViewMapScreenBlurRelease = React.forwardRef(function MockWebView(
  props: {
    testID?: string;
    onMessage: (event: { nativeEvent: { data: string } }) => void;
    source: { html: string };
  },
  ref: React.Ref<unknown>
) {
  const id = props.testID ?? 'webview';
  const page = mockPagesMapScreenBlurRelease.get(id) ?? {
    html: [],
    injected: [],
    reloads: 0,
    onMessage: props.onMessage,
  };
  mockPagesMapScreenBlurRelease.set(id, page);
  page.onMessage = props.onMessage;
  if (page.html[page.html.length - 1] !== props.source.html) page.html.push(props.source.html);
  React.useImperativeHandle(ref, () => ({
    injectJavaScript: (script: string) => page.injected.push(script),
    reload: () => {
      page.reloads++;
    },
    stopLoading: () => {},
  }));
  return <View />;
});

const PAGE_2D = 'maplibre-map';

const COORDINATESMapScreenBlurRelease: LatLng[] = Array.from({ length: 12 }, (_, i) => ({
  latitude: 46.948 + i * 0.001,
  longitude: 7.447 + i * 0.001,
}));

const POLYLINE: RoutePoint[] = COORDINATESMapScreenBlurRelease.map((c) => ({
  lat: c.latitude,
  lng: c.longitude,
}));

const OPENING_3D = { center: [7.45, 46.95] as [number, number], zoom: 13, bearing: 0, pitch: 60 };

const SETTLED_3D = {
  center: [7.4523, 46.9561] as [number, number],
  zoom: 14.25,
  bearing: 31,
  pitch: 55,
  bounds: { sw: [7.44, 46.94] as [number, number], ne: [7.46, 46.96] as [number, number] },
};

const SETTLED_2D = {
  center: [7.4487, 46.9512] as [number, number],
  zoom: 15.5,
  bearing: 0,
  pitch: 0,
  bounds: { sw: [7.44, 46.94] as [number, number], ne: [7.46, 46.96] as [number, number] },
};

function pageMapScreenBlurRelease(id: string): PageMapScreenBlurRelease {
  const found = mockPagesMapScreenBlurRelease.get(id);
  if (!found) throw new Error(`page ${id} did not mount`);
  return found;
}

async function postMapScreenBlurRelease(
  id: string,
  message: Record<string, unknown>
): Promise<void> {
  await act(() =>
    pageMapScreenBlurRelease(id).onMessage({ nativeEvent: { data: JSON.stringify(message) } })
  );
}

async function setFocused(focused: boolean): Promise<void> {
  await act(() => {
    mockFocus.focused = focused;
    mockFocus.listeners.forEach((listener) => listener());
  });
}

function rebuilds(id: string): number {
  return pageMapScreenBlurRelease(id).reloads + pageMapScreenBlurRelease(id).html.length - 1;
}

function lastScript(id: string): string | undefined {
  return pageMapScreenBlurRelease(id).injected[pageMapScreenBlurRelease(id).injected.length - 1];
}

function activityMap(props: Partial<React.ComponentProps<typeof ActivityMapView>> = {}) {
  return (
    <SafeAreaProvider initialMetrics={METRICS}>
      <ActivityMapView
        activityType="Ride"
        coordinates={COORDINATESMapScreenBlurRelease}
        showStyleToggle
        {...props}
      />
    </SafeAreaProvider>
  );
}

function hosted(map: React.ReactElement, focused: boolean) {
  const host: MapSheetHostValue = {
    kind: 'activity',
    id: 'orchard-ride',
    key: 'activity:orchard-ride',
    focused,
    setHeaderOptions: () => {},
  };
  return <MapSheetHostContext.Provider value={host}>{map}</MapSheetHostContext.Provider>;
}

function section(): FrequentSection {
  return {
    id: 'section-1',
    sectionType: 'auto',
    name: 'Harbour climb',
    sportTypes: ['Ride'],
    polyline: POLYLINE,
    distanceMeters: 1200,
    activityIds: ['a1', 'a2'],
    visitCount: 7,
    createdAt: '2026-01-15T10:00:00Z',
  };
}

function sectionMap(props: Partial<React.ComponentProps<typeof SectionMapView>> = {}) {
  return (
    <SafeAreaProvider initialMetrics={METRICS}>
      <SectionMapView section={section()} interactive {...props} />
    </SafeAreaProvider>
  );
}

const HIDDEN = { includeHiddenElements: true };

const CAMERA_3D = { center: [7.448, 46.949], zoom: 13, bearing: 0, pitch: 60 } as never;

type HeroProps = Partial<React.ComponentProps<typeof ActivityMapView>>;

function hero(props: HeroProps = {}) {
  return (
    <ActivityMapView activityType="Ride" activityId="a1" coordinates={COORDINATES} {...props} />
  );
}

function withMetrics(children: React.ReactNode) {
  return <SafeAreaProvider initialMetrics={METRICS}>{children}</SafeAreaProvider>;
}

function pages() {
  return screen.queryAllByTestId(MAP_SURFACE_TEST_ID, HIDDEN).length;
}

function nextFrame() {
  act(() => {
    jest.advanceTimersToNextTimer();
  });
}

function settleFrames() {
  nextFrame();
  nextFrame();
}

afterAll(settleVariants);

describe('ActivityMapView', () => {
  beforeAll(() => {
    useVariant('@/features/maps/lib/mapSurfacePatch', 0);
    useVariant('@/features/settings/stores/MapPreferencesContext', 0);
    useVariant('@/shared/app', 0);
    useVariant('@/features/maps/lib/storage/terrainPreviewCache', 0);
    useVariant('expo-location', 0);
    useVariant('react-native-webview', 0);
    useVariant('react-native/Libraries/Utilities/useWindowDimensions', 0);
    useVariant('react-i18next', 0);
    useVariant('@/features/maps/lib/heatmapGeneration', 0);
    useVariant('@/features/maps/components/MapSurfaceSlot', 0);
    useVariant('react-native-iap', 0);
    useVariant('@/shared/storage', 0);
    useVariant('expo-router', 0);
  });

  describe('ActivityMapView', () => {
    beforeAll(() => {
      useVariant('@/features/maps/lib/mapSurfacePatch', 0);
      useVariant('@/features/settings/stores/MapPreferencesContext', 0);
      useVariant('@/shared/app', 0);
      useVariant('@/features/maps/lib/storage/terrainPreviewCache', 0);
    });

    /**
     * Scenario: the activity detail map is rendered from either an encoded
     * polyline or a coordinate array, with optional section and route overlays.
     *
     * Expected behaviour: it mounts, exposes its control testIDs, opens fullscreen,
     * and tolerates a missing or malformed polyline rather than throwing.
     */

    // The map page is hidden from screen readers, so a query reaching it includes hidden elements.

    /** Every patch the map page was sent, in order. */

    // A real encoded track through Bern, so the polyline path is exercised for
    // real rather than through a hand-built coordinate array.

    beforeEach(() => {
      mockCached.clear();
      mockChosenStyle = 'light';
    });

    describe('ActivityMapView', () => {
      vaultIt('mounts a map from a coordinate array', async () => {
        await renderActivityMap();

        expect(screen.getByTestId('maplibre-map', MAP_PAGE)).toBeTruthy();
        expect(screen.getByTestId('activity-map-layers')).toBeTruthy();
      });

      vaultIt("sits the credit above the sheet covering the map's foot", async () => {
        await renderActivityMap({ coveredBottom: 240 });

        expect(StyleSheet.flatten(screen.getByTestId('map-attribution').props.style).bottom).toBe(
          240
        );
      });

      vaultIt(
        "stands the credit clear of the rounded corners of the sheet on the map's foot",
        async () => {
          await renderActivityMap({ coveredBottom: 240, coveredBottomRadius: 28 });

          const credit = StyleSheet.flatten(screen.getByTestId('map-attribution').props.style);
          expect(credit.bottom).toBe(240);
          expect(credit.left).toBe(28);
          expect(credit.right).toBe(28);
        }
      );

      vaultIt("keeps the credit on the map's foot when nothing covers it", async () => {
        await renderActivityMap();

        expect(StyleSheet.flatten(screen.getByTestId('map-attribution').props.style).bottom).toBe(
          0
        );
      });

      vaultIt('hides the control stack when the caller turns it off', async () => {
        await renderActivityMap({ showStyleToggle: false });

        expect(screen.getByTestId('maplibre-map', MAP_PAGE)).toBeTruthy();
        expect(screen.queryByTestId('activity-map-layers')).toBeNull();
      });

      it('opens and closes fullscreen', async () => {
        await renderActivityMap({ enableFullscreen: true });

        expect(screen.queryByTestId('map-fullscreen-close')).toBeNull();

        await fireEvent.press(screen.getByTestId('activity-map-fullscreen'));
        expect(screen.getByTestId('map-fullscreen-close')).toBeTruthy();

        await fireEvent.press(screen.getByTestId('map-fullscreen-close'));
        expect(screen.queryByTestId('map-fullscreen-close')).toBeNull();
      });

      vaultIt('unmounts the inline surface while fullscreen holds its own', async () => {
        await renderActivityMap({ enableFullscreen: true });
        expect(screen.getAllByTestId('maplibre-map', MAP_PAGE)).toHaveLength(1);

        await fireEvent.press(screen.getByTestId('activity-map-fullscreen'));
        expect(screen.getAllByTestId('maplibre-map', MAP_PAGE)).toHaveLength(1);

        await fireEvent.press(screen.getByTestId('map-fullscreen-close'));
        expect(screen.getAllByTestId('maplibre-map', MAP_PAGE)).toHaveLength(1);
      });

      it('reports style changes to the caller', async () => {
        const onStyleChange = jest.fn();
        await renderActivityMap({ onStyleChange });

        await pressLayerRow(screen, 'activity-map-style-toggle');

        expect(onStyleChange).toHaveBeenCalled();
      });

      vaultIt('renders section overlays for the sections tab', async () => {
        await renderActivityMap({
          activeTab: 'sections',
          sectionOverlays: [
            {
              id: 's1',
              sectionPolyline: COORDINATES,
              activityPortion: COORDINATES.slice(0, 3),
              isPR: true,
            },
            { id: 's2', sectionPolyline: COORDINATES.slice(1) },
          ],
          highlightedSectionId: 's1',
        });

        expect(screen.getByTestId('maplibre-map', MAP_PAGE)).toBeTruthy();
      });

      vaultIt('renders a route overlay alongside the activity trace', async () => {
        await renderActivityMap({ routeOverlay: COORDINATES });

        expect(screen.getByTestId('maplibre-map', MAP_PAGE)).toBeTruthy();
      });

      vaultIt('accepts a scrub highlight index', async () => {
        const { rerender } = await renderActivityMap({ highlightIndex: 0 });

        await expect(
          (async () =>
            rerender(
              <SafeAreaProvider initialMetrics={METRICS}>
                <ActivityMapView
                  activityType="Ride"
                  coordinates={COORDINATES}
                  showStyleToggle
                  highlightIndex={2}
                />
              </SafeAreaProvider>
            ))()
        ).resolves.not.toThrow();
        expect(screen.getByTestId('maplibre-map', MAP_PAGE)).toBeTruthy();
      });

      describe('degenerate input', () => {
        vaultIt('falls back to a placeholder with no geometry at all', async () => {
          await renderActivityMap({ coordinates: [] });

          expect(screen.queryByTestId('maplibre-map', MAP_PAGE)).toBeNull();
        });

        vaultIt('falls back to a placeholder with no coordinates at all', async () => {
          await renderActivityMap({ coordinates: undefined });

          expect(screen.queryByTestId('maplibre-map', MAP_PAGE)).toBeNull();
        });

        const cases: [string, Partial<React.ComponentProps<typeof ActivityMapView>>][] = [
          ['a single coordinate', { coordinates: [COORDINATES[0]] }],
          [
            'non-finite coordinates',
            {
              coordinates: [
                { latitude: NaN, longitude: 7.447 },
                { latitude: 46.949, longitude: Infinity },
                ...COORDINATES,
              ],
            },
          ],
          ['a highlight index past the end', { highlightIndex: 999 }],
          ['a negative highlight index', { highlightIndex: -1 }],
          ['an empty section overlay list', { activeTab: 'sections', sectionOverlays: [] }],
          [
            'a section overlay with an empty polyline',
            { activeTab: 'sections', sectionOverlays: [{ id: 's1', sectionPolyline: [] }] },
          ],
          ['a null route overlay', { routeOverlay: null }],
          ['an empty route overlay', { routeOverlay: [] }],
          ['no streams', { streams: null }],
        ];

        it.each(cases)('survives %s', async (_label, props) => {
          await expect((async () => renderActivityMap(props))()).resolves.not.toThrow();
          expect(screen.getByTestId('maplibre-map', MAP_PAGE)).toBeTruthy();
        });
      });
      describe('colour by gradient', () => {
        beforeAll(async () => {
          await initialiseI18n('en-GB');
        });

        const GRADED = streamsFromArrays({
          grade_smooth: [-12, -3, 4, 14],
          distance: [0, 100, 200, 300],
        });
        async function toggleGradient() {
          await fireEvent.press(screen.getByTestId('activity-map-layers'));
          await fireEvent.press(screen.getByTestId('activity-map-layer-gradient'));
        }
        const TICKS = ['-10', '-5', '-2', '+2', '+5', '+10', 'Downhill', 'Uphill', 'Grade (%)'];

        vaultIt('shows no gradient key while the line is in the sport colour', async () => {
          await renderActivityMap({ streams: GRADED });

          expect(screen.getByTestId('activity-map-layers')).toBeTruthy();
          expect(screen.queryByTestId('activity-map-key')).toBeNull();
        });

        vaultIt(
          'labels the scale with its gradient ticks while the line is coloured by gradient',
          async () => {
            await renderActivityMap({ streams: GRADED });

            await toggleGradient();

            const key = screen.getByTestId('activity-map-key');
            for (const tick of TICKS) {
              expect(within(key).getByText(tick)).toBeTruthy();
            }
            const steps = within(key).getAllByTestId('map-key-ramp-step');
            expect(
              steps.map((step) => StyleSheet.flatten(step.props.style).backgroundColor)
            ).toEqual(
              DIVERGING_BANDS.grade.map((band) => gradeStepTokenColour(band.step, 'light'))
            );

            await toggleGradient();
            expect(screen.queryByTestId('activity-map-key')).toBeNull();
          }
        );

        it('keeps the key on the 3D map, which draws the gradient too', async () => {
          await renderActivityMap({
            streams: GRADED,
            initial3DCamera: { center: [7.448, 46.949], zoom: 13, bearing: 20, pitch: 60 },
          });

          await toggleGradient();

          expect(screen.queryByTestId('webview', MAP_PAGE)).toBeNull();
          expect(screen.getByTestId('maplibre-map', MAP_PAGE)).toBeTruthy();
          expect(screen.getByTestId('activity-map-key')).toBeTruthy();
        });
      });

      describe('3D terrain hero', () => {
        const CAMERA_3D = {
          center: [7.448, 46.949] as [number, number],
          zoom: 13,
          bearing: 20,
          pitch: 60,
        };

        async function toggleState() {
          if (!screen.queryByTestId('activity-map-layers-menu')) {
            await fireEvent.press(screen.getByTestId('activity-map-layers'));
          }
          return screen.getByTestId('activity-map-3d-toggle').props.accessibilityState;
        }

        async function post(message: Record<string, unknown>) {
          await fireEvent(screen.getByTestId('maplibre-map', MAP_PAGE), 'message', {
            nativeEvent: { data: JSON.stringify(message) },
          });
        }

        function lastTerrain(): SurfacePatch['terrain'] {
          const withTerrain = mockPatches.filter((patch) => patch.terrain !== undefined);
          return withTerrain.at(-1)?.terrain;
        }

        function lastSource(id: string): { data: GeoJSON.FeatureCollection } | undefined {
          const withSource = mockPatches.filter((patch) => patch.sources?.[id]);
          return withSource.at(-1)?.sources?.[id] as
            { data: GeoJSON.FeatureCollection } | undefined;
        }

        function tapOnSection(sectionId: string) {
          const feature = {
            layerId: 'section-marker-circle',
            id: null,
            properties: { sectionId },
            geometry: null,
          };
          return post({
            type: 'mapClick',
            coordinate: [7.449, 46.95],
            point: [100, 100],
            feature,
            features: [feature],
          });
        }

        const SECTION = { id: 's1', sectionPolyline: COORDINATES, activityPortion: COORDINATES };

        beforeEach(() => {
          mockPatches.length = 0;
        });

        it('tilts the one surface over terrain, with no second page', async () => {
          await renderActivityMap({ initial3DCamera: CAMERA_3D });
          await post({ type: 'mapReady' });

          expect(screen.queryByTestId('webview', MAP_PAGE)).toBeNull();
          expect(screen.getAllByTestId('maplibre-map', MAP_PAGE)).toHaveLength(1);
          // The route stays the subject of the refit, and the page holds the stored angle.
          expect(lastTerrain()).toEqual({
            exaggeration: TERRAIN_3D_CONFIG.defaultExaggeration,
            pitch: CAMERA_3D.pitch,
            subjectSource: 'route',
            subjectPoints: expect.any(Array),
            cameraPinned: false,
            holdAngle: true,
          });
        });

        it('pins a camera the athlete chose, so the page never refits it', async () => {
          await renderActivityMap({ initial3DCamera: CAMERA_3D, initial3DCameraPinned: true });
          await post({ type: 'mapReady' });

          expect(lastTerrain()).toEqual(expect.objectContaining({ cameraPinned: true }));
        });

        it('tilts and flattens the same page on the toggle, sending no source again', async () => {
          await renderActivityMap();
          await post({ type: 'mapReady' });
          expect(lastTerrain()).toBeUndefined();
          const sentBefore = mockPatches.length;

          await pressLayerRow(screen, 'activity-map-3d-toggle');
          expect(screen.queryByTestId('webview', MAP_PAGE)).toBeNull();
          expect(lastTerrain()).toEqual({
            exaggeration: TERRAIN_3D_CONFIG.defaultExaggeration,
            pitch: TERRAIN_3D_CONFIG.defaultPitch,
            subjectSource: 'route',
            subjectPoints: expect.any(Array),
            cameraPinned: false,
            holdAngle: true,
          });
          expect(mockPatches.slice(sentBefore).some((patch) => patch.sources)).toBe(false);

          await pressLayerRow(screen, 'activity-map-3d-toggle');
          expect(lastTerrain()).toBeNull();
        });

        vaultIt(
          'marks the 3D control busy, not the map, while the surface is still loading',
          async () => {
            await renderActivityMap({ initial3DCamera: CAMERA_3D });

            expect(screen.queryByTestId('activity-map-3d-loading')).toBeNull();
            expect(await toggleState()).toEqual(expect.objectContaining({ busy: true }));
          }
        );

        it('ignores a press on the 3D control while the surface is still loading', async () => {
          const on3DModeChange = jest.fn();
          await renderActivityMap({ initial3DCamera: CAMERA_3D, on3DModeChange });

          await pressLayerRow(screen, 'activity-map-3d-toggle');

          expect(on3DModeChange).not.toHaveBeenCalled();
        });

        it('frees the 3D control once the surface reports ready', async () => {
          await renderActivityMap({ initial3DCamera: CAMERA_3D });

          await post({ type: 'mapReady' });

          expect(await toggleState()).toEqual(expect.objectContaining({ busy: false }));
          expect(screen.queryByTestId('activity-map-3d-busy')).toBeNull();
        });

        it('keeps the 2D layer mounted through a crashed page reloading', async () => {
          await renderActivityMap({ initial3DCamera: CAMERA_3D });
          await post({ type: 'mapReady' });

          await fireEvent(screen.getByTestId('maplibre-map', MAP_PAGE), 'renderProcessGone');

          expect(screen.getByTestId('activity-map-2d-layer')).toBeTruthy();
          expect(screen.getAllByTestId('maplibre-map', MAP_PAGE)).toHaveLength(1);
        });

        it('lies flat again when the page has no elevation tiles', async () => {
          await renderActivityMap({ initial3DCamera: CAMERA_3D });
          await post({ type: 'mapReady' });
          expect(lastTerrain()).toBeTruthy();

          await post({ type: 'terrainUnavailable', reason: 'no terrain tiles: 6 failed' });

          expect(lastTerrain()).toBeNull();
          expect(screen.getAllByTestId('maplibre-map', MAP_PAGE)).toHaveLength(1);
        });

        /**
         * The caller persists what it is told, ahead of every other preference and
         * with nothing to clear it, so a page that failed once turned 3D off for
         * that activity for ever on a device where nobody touched the toggle.
         */
        it('does not report a page with nothing to drape as a choice', async () => {
          const on3DModeChange = jest.fn();
          await renderActivityMap({ initial3DCamera: CAMERA_3D, on3DModeChange });
          await post({ type: 'mapReady' });

          await post({ type: 'terrainUnavailable', reason: 'no terrain tiles: 6 failed' });

          expect(on3DModeChange).not.toHaveBeenCalled();
        });

        it('does not report a surface that cannot draw as a choice, and frees the control', async () => {
          const on3DModeChange = jest.fn();
          await renderActivityMap({ initial3DCamera: CAMERA_3D, on3DModeChange });

          await post({ type: 'mapFailed', reason: 'load timeout' });

          expect(on3DModeChange).not.toHaveBeenCalled();
          expect(screen.queryByTestId('activity-map-3d-busy')).toBeNull();
        });

        it('does not report a WebView that could not load as a choice either', async () => {
          const on3DModeChange = jest.fn();
          await renderActivityMap({ initial3DCamera: CAMERA_3D, on3DModeChange });

          await fireEvent(screen.getByTestId('maplibre-map', MAP_PAGE), 'error', {
            nativeEvent: { description: 'net::ERR_NAME_NOT_RESOLVED' },
          });

          expect(on3DModeChange).not.toHaveBeenCalled();
          expect(screen.queryByTestId('activity-map-3d-busy')).toBeNull();
        });

        it('reports the toggle, which is the athlete choosing', async () => {
          const on3DModeChange = jest.fn();
          await renderActivityMap({ on3DModeChange });
          await post({ type: 'mapReady' });

          await pressLayerRow(screen, 'activity-map-3d-toggle');
          expect(on3DModeChange).toHaveBeenLastCalledWith(true);

          await pressLayerRow(screen, 'activity-map-3d-toggle');
          expect(on3DModeChange).toHaveBeenLastCalledWith(false);
        });

        it('reports the next 3D toggle when a terrain report lands after 3D is already off', async () => {
          const on3DModeChange = jest.fn();
          await renderActivityMap({ on3DModeChange });
          await post({ type: 'mapReady' });

          await post({ type: 'terrainUnavailable', reason: 'no terrain tiles: 6 failed' });
          await pressLayerRow(screen, 'activity-map-3d-toggle');

          expect(on3DModeChange).toHaveBeenCalledWith(true);
        });

        it('reports a toggle that follows a missing elevation model, so a retry is a choice', async () => {
          const on3DModeChange = jest.fn();
          await renderActivityMap({ initial3DCamera: CAMERA_3D, on3DModeChange });
          await post({ type: 'mapReady' });

          await post({ type: 'terrainUnavailable', reason: 'no terrain tiles: 6 failed' });
          await pressLayerRow(screen, 'activity-map-3d-toggle');

          expect(on3DModeChange).toHaveBeenCalledWith(true);
          expect(lastTerrain()).toBeTruthy();
        });

        describe('a camera that arrives after mount', () => {
          async function rerenderWith(
            view: Awaited<ReturnType<typeof renderActivityMap>>,
            camera: typeof CAMERA_3D,
            on3DModeChange?: () => void
          ) {
            await view.rerender(
              <SafeAreaProvider initialMetrics={METRICS}>
                <ActivityMapView
                  activityType="Ride"
                  coordinates={COORDINATES}
                  showStyleToggle
                  initial3DCamera={camera}
                  on3DModeChange={on3DModeChange}
                />
              </SafeAreaProvider>
            );
          }

          it('tilts the page once, without reporting it as a choice', async () => {
            const on3DModeChange = jest.fn();
            const view = await renderActivityMap({ on3DModeChange });
            await post({ type: 'mapReady' });
            expect(lastTerrain()).toBeUndefined();

            await rerenderWith(view, CAMERA_3D, on3DModeChange);

            expect(lastTerrain()).toBeTruthy();
            expect(on3DModeChange).not.toHaveBeenCalled();
          });

          it('stays flat when the athlete has already used the toggle', async () => {
            const view = await renderActivityMap();
            await post({ type: 'mapReady' });
            await pressLayerRow(screen, 'activity-map-3d-toggle');
            await pressLayerRow(screen, 'activity-map-3d-toggle');

            await rerenderWith(view, CAMERA_3D);

            expect(lastTerrain()).toBeNull();
          });

          it('stays flat after the page had nothing to drape', async () => {
            const view = await renderActivityMap({ initial3DCamera: CAMERA_3D });
            await post({ type: 'mapReady' });
            await post({ type: 'terrainUnavailable', reason: 'no terrain tiles: 6 failed' });

            await rerenderWith(view, { ...CAMERA_3D, bearing: 90 });

            expect(lastTerrain()).toBeNull();
          });
        });

        describe('taps', () => {
          it('open the section whose marker is under the finger, in 3D as in 2D', async () => {
            const onMapTap = jest.fn();
            await renderActivityMap({
              initial3DCamera: CAMERA_3D,
              activeTab: 'sections',
              sectionOverlays: [SECTION],
              onMapTap,
            });
            await post({ type: 'mapReady' });
            expect(lastTerrain()).toBeTruthy();

            await tapOnSection('s1');

            expect(onMapTap).toHaveBeenCalledWith({ kind: 'section', id: 's1' });
          });

          it('place a section creation point in 3D', async () => {
            await renderActivityMap({ initial3DCamera: CAMERA_3D, creationMode: true });
            await post({ type: 'mapReady' });
            expect(lastSource('section-creation-markers')?.data.features).toHaveLength(0);

            await post({
              type: 'mapClick',
              coordinate: [COORDINATES[1]!.longitude, COORDINATES[1]!.latitude],
              point: [100, 100],
              feature: null,
              features: [],
            });

            expect(lastSource('section-creation-markers')?.data.features).toHaveLength(1);
          });
        });

        describe('under the smart style', () => {
          const ACTIVITY_ID = 'ride-smart';

          beforeEach(() => {
            mockChosenStyle = 'smart';
            mockCached.add(`${ACTIVITY_ID}-satellite-true`);
            mockCached.add(`${ACTIVITY_ID}-light-true`);
          });

          const posterUri = () => screen.getByTestId('activity-map-poster').props.source?.uri;

          it('draws satellite where the engine says imagery is sharp', async () => {
            await renderActivityMap({
              activityId: ACTIVITY_ID,
              initial3DCamera: CAMERA_3D,
              imagerySharp: true,
            });

            expect(posterUri()).toContain('satellite');
          });

          it.each([false, undefined])(
            'draws the basemap when the flag is %s',
            async (imagerySharp) => {
              await renderActivityMap({
                activityId: ACTIVITY_ID,
                initial3DCamera: CAMERA_3D,
                imagerySharp,
              });

              expect(posterUri()).toContain('light');
            }
          );
        });

        describe('with the feed poster cached', () => {
          const ACTIVITY_ID = 'ride-poster';

          beforeEach(() => {
            mockCached.add(`${ACTIVITY_ID}-light-true`);
          });

          it('boots the one page under the poster and drops the poster when it is ready', async () => {
            await renderActivityMap({ activityId: ACTIVITY_ID, initial3DCamera: CAMERA_3D });

            expect(screen.getByTestId('activity-map-poster')).toBeTruthy();
            expect(screen.getAllByTestId('maplibre-map', MAP_PAGE)).toHaveLength(1);
            expect(screen.queryByTestId('webview', MAP_PAGE)).toBeNull();

            await post({ type: 'mapReady' });

            expect(screen.queryByTestId('activity-map-poster')).toBeNull();
          });
        });

        vaultIt('tolerates unmounting while the page is still loading', async () => {
          const view = await renderActivityMap({ initial3DCamera: CAMERA_3D });

          expect(await toggleState()).toEqual(expect.objectContaining({ busy: true }));
          await expect((async () => view.unmount())()).resolves.not.toThrow();
        });
      });
    });
  });

  describe('ActivityMapUnavailable', () => {
    beforeAll(() => {
      useVariant('@/features/maps/lib/mapSurfacePatch', 1);
      useVariant('@/features/settings/stores/MapPreferencesContext', 1);
      useVariant('@/shared/app', 1);
      useVariant('@/features/maps/lib/storage/terrainPreviewCache', 1);
    });

    /**
     * Scenario: the activity map holds its 2D layer at `opacity: 0` until the
     * surface reports itself ready. A surface that can never load leaves that gate
     * shut, so the athlete's track is invisible with nothing to explain it.
     *
     * Expected behaviour: a failed surface opens the gate and shows the
     * basemap-unavailable state. A surface that loads late opens it and clears the
     * state, and a healthy load never shows it.
     */

    // The map page is hidden from screen readers, so a query reaching it includes hidden elements.

    describe('activity map with an unavailable basemap', () => {
      vaultIt('keeps the 2D layer hidden until the surface says something', async () => {
        await renderActivityMapActivityMapUnavailable();

        expect(layerOpacity()).toBe(0);
        expect(screen.queryByTestId(MAP_SURFACE_UNAVAILABLE_TEST_ID)).toBeNull();
      });

      it('reveals the layer and the unavailable state when the surface fails', async () => {
        await renderActivityMapActivityMapUnavailable();

        await post({ type: 'mapFailed', reason: 'ready timeout' });

        expect(layerOpacity()).toBe(1);
        expect(screen.getByTestId(MAP_SURFACE_UNAVAILABLE_TEST_ID)).toBeTruthy();
      });

      it('reveals the layer with no unavailable state on a healthy load', async () => {
        await renderActivityMapActivityMapUnavailable();

        await post({ type: 'mapReady' });

        expect(layerOpacity()).toBe(1);
        expect(screen.queryByTestId(MAP_SURFACE_UNAVAILABLE_TEST_ID)).toBeNull();
      });

      it('clears the unavailable state when the load arrives after the failure', async () => {
        await renderActivityMapActivityMapUnavailable();

        await post({ type: 'mapFailed', reason: 'ready timeout' });
        await post({ type: 'mapReady' });

        expect(layerOpacity()).toBe(1);
        expect(screen.queryByTestId(MAP_SURFACE_UNAVAILABLE_TEST_ID)).toBeNull();
      });
    });
  });
});

vaultDescribe('ActivityMapView', () => {
  beforeAll(() => {
    useVariant('@/features/maps/lib/mapSurfacePatch', 1);
    useVariant('@/features/settings/stores/MapPreferencesContext', 1);
    useVariant('@/shared/app', 1);
    useVariant('@/features/maps/lib/storage/terrainPreviewCache', 2);
    useVariant('expo-location', 0);
    useVariant('react-native-webview', 1);
    useVariant('react-native/Libraries/Utilities/useWindowDimensions', 1);
    useVariant('react-i18next', 1);
    useVariant('@/features/maps/lib/heatmapGeneration', 1);
    useVariant('@/features/maps/components/MapSurfaceSlot', 1);
    useVariant('react-native-iap', 0);
    useVariant('@/shared/storage', 0);
    useVariant('expo-router', 0);
  });

  describe('activityHeroCachedPreview', () => {
    beforeAll(() => {
      useVariant('@/shared/app', 1);
      useVariant('expo-location', 0);
      useVariant('@/features/maps/lib/storage/terrainPreviewCache', 2);
      useVariant('react-native-webview', 0);
      useVariant('react-native/Libraries/Utilities/useWindowDimensions', 0);
      useVariant('react-i18next', 0);
      useVariant('@/features/maps/lib/heatmapGeneration', 0);
      useVariant('@/features/maps/components/MapSurfaceSlot', 0);
    });

    /**
     * Scenario: the feed card just tapped was painted from a PNG of that activity,
     * in the same style and the same 3D camera, already on disk. The hero opened
     * on a dark rectangle with a spinner for the 1.4 s to 4.3 s the page takes to
     * boot, then showed the same picture.
     *
     * Expected behaviour: the hero paints the cached preview immediately and the
     * surface fades in over it when it reports ready. The spinner is for a hero
     * with no snapshot.
     */

    beforeEach(() => {
      mockCached.clear();
    });

    describe('the hero paints the snapshot the feed already drew', () => {
      it('shows the cached preview before the surface reports ready', async () => {
        mockCached.add('a1-light-false');

        await renderHero();

        expect(screen.getByTestId(ACTIVITY_MAP_POSTER_TEST_ID).props.source).toEqual({
          uri: 'file:///previews/a1-light-false.jpg',
        });
        expect(screen.getByTestId(ACTIVITY_MAP_POSTER_TEST_ID).props.fadeDuration).toBe(0);
      });

      it('shows nothing of the sort when no snapshot was ever written', async () => {
        await renderHero();

        expect(screen.queryByTestId(ACTIVITY_MAP_POSTER_TEST_ID)).toBeNull();
      });

      it('paints the flat entry when the card drew flat and the hero opens in 3D', async () => {
        mockCached.add('a1-light-false');

        await renderHero({ initial3DCamera: { bearing: 0, pitch: 60 } as never });

        expect(screen.getByTestId(ACTIVITY_MAP_POSTER_TEST_ID).props.source).toEqual({
          uri: 'file:///previews/a1-light-false.jpg',
        });
      });

      it('paints the 3D entry when the card drew 3D and the hero opens flat', async () => {
        mockCached.add('a1-light-true');

        await renderHero();

        expect(screen.getByTestId(ACTIVITY_MAP_POSTER_TEST_ID).props.source).toEqual({
          uri: 'file:///previews/a1-light-true.jpg',
        });
      });

      it('prefers the entry for its own mode when both exist', async () => {
        mockCached.add('a1-light-false');
        mockCached.add('a1-light-true');

        await renderHero({ initial3DCamera: { bearing: 0, pitch: 60 } as never });

        expect(screen.getByTestId(ACTIVITY_MAP_POSTER_TEST_ID).props.source).toEqual({
          uri: 'file:///previews/a1-light-true.jpg',
        });
      });

      it('needs an activity id to find one, and does not guess', async () => {
        mockCached.add('a1-light-false');

        await renderHero({ activityId: undefined });

        expect(screen.queryByTestId(ACTIVITY_MAP_POSTER_TEST_ID)).toBeNull();
      });
    });
  });

  describe('activityHeroTerrainLoading', () => {
    beforeAll(() => {
      useVariant('@/shared/app', 0);
      useVariant('expo-location', 0);
      useVariant('@/features/maps/lib/storage/terrainPreviewCache', 3);
      useVariant('react-native-webview', 1);
      useVariant('react-native/Libraries/Utilities/useWindowDimensions', 0);
      useVariant('react-i18next', 0);
      useVariant('@/features/maps/lib/heatmapGeneration', 0);
      useVariant('@/features/maps/components/MapSurfaceSlot', 0);
    });

    /**
     * Scenario: the hero opens in 3D over the feed's cached snapshot. The terrain page takes
     * seconds to boot, and the still picture reads as a live map that ignores touch.
     *
     * Expected behaviour: a loading cue stands over the snapshot while the 3D page boots, and it
     * goes the moment the page is ready or fails.
     */

    beforeEach(() => {
      mockMountedPage.clear();
    });

    describe('the hero says the terrain is loading', () => {
      it('shows a cue over the snapshot while the 3D page boots', async () => {
        await openIn3D();

        expect(screen.getByTestId(ACTIVITY_MAP_POSTER_TEST_ID)).toBeTruthy();
        expect(screen.getByTestId(ACTIVITY_MAP_LOADING_CUE_TEST_ID)).toBeTruthy();
      });

      it('removes the cue with the snapshot when the page is ready', async () => {
        await openIn3D();

        await act(() =>
          mockMountedPage.get('latest')!.onMessage({
            nativeEvent: { data: JSON.stringify({ type: 'mapReady' }) },
          })
        );

        expect(screen.queryByTestId(ACTIVITY_MAP_LOADING_CUE_TEST_ID)).toBeNull();
        expect(screen.queryByTestId(ACTIVITY_MAP_POSTER_TEST_ID)).toBeNull();
      });

      it('removes the cue when the page fails to load', async () => {
        await openIn3D();

        await act(() =>
          mockMountedPage
            .get('latest')!
            .onError?.({ nativeEvent: { description: 'net::ERR_FAILED' } })
        );

        expect(screen.queryByTestId(ACTIVITY_MAP_LOADING_CUE_TEST_ID)).toBeNull();
      });
    });
  });

  describe('activityMapFocus', () => {
    beforeAll(() => {
      useVariant('@/shared/app', 1);
      useVariant('expo-location', 1);
      useVariant('@/features/maps/lib/storage/terrainPreviewCache', 1);
      useVariant('react-native-webview', 2);
      useVariant('react-native/Libraries/Utilities/useWindowDimensions', 1);
      useVariant('react-i18next', 0);
      useVariant('@/features/maps/lib/heatmapGeneration', 0);
      useVariant('@/features/maps/components/MapSurfaceSlot', 0);
    });

    /**
     * Scenario: the activity map opens with the sheet at Peek and its control column drawn, and a row
     * asks the map to show its subject.
     *
     * Expected behaviour: the flown fit keeps the subject clear of the key at the top and the control
     * column at the side, by the same edges the track's own fit uses.
     */

    describe('a row focus on the activity map', () => {
      const sheetWindow = { width: 390, height: 844, topInset: 47, bottomInset: 34 };
      const covers: MapSideCover[] = [];
      const focusCameraFor = (cover: MapSideCover) => {
        covers.push(cover);
        return selectionCameraSpec(
          { kind: 'section', id: 'a' },
          SUBJECT,
          focusFitInset('android', 35, sheetWindow, cover)
        );
      };
      const atPeek = mapSheetCoveredHeight('android', 35, sheetWindow, MAP_SHEET_PEEK_STOP);

      const map = (focusSeq: number) => (
        <SafeAreaProvider initialMetrics={METRICS}>
          <ActivityMapView
            activityType="Ride"
            coordinates={COORDINATESActivityMapFocus}
            height={sheetWindow.height}
            coveredBottom={atPeek}
            showStyleToggle
            focusSeq={focusSeq}
            focusCameraFor={focusCameraFor}
          />
        </SafeAreaProvider>
      );

      it('fits the subject clear of the key and the control column', async () => {
        const { rerender } = await renderStaged(map(0));
        const page = mockPages.get('maplibre-map');
        if (!page) throw new Error('the 2D surface did not mount');
        await act(() =>
          page.onMessage({ nativeEvent: { data: JSON.stringify({ type: 'mapReady' }) } })
        );
        await act(async () => rerender(map(1)));

        const flown = page.injected
          .filter((s) => s.includes('_veloqFitInset(window._routeBounds'))
          .at(-1);
        if (!flown) throw new Error('the focus was not flown');
        const focus = paddingAfter(flown, '_veloqFitInset(');
        const track = paddingAfter(page.html, 'var _fitPadding');

        expect(covers.at(-1)?.right).toBeGreaterThan(0);
        expect(covers.at(-1)?.top).toBeGreaterThan(0);
        expect(focus).toEqual(track);
      });
    });
  });

  describe('detailMapHeatmapRow', () => {
    beforeAll(() => {
      useVariant('@/shared/app', 0);
      useVariant('expo-location', 0);
      useVariant('@/features/maps/lib/storage/terrainPreviewCache', 1);
      useVariant('react-native-webview', 0);
      useVariant('react-native/Libraries/Utilities/useWindowDimensions', 0);
      useVariant('react-i18next', 1);
      useVariant('@/features/maps/lib/heatmapGeneration', 1);
      useVariant('@/features/maps/components/MapSurfaceSlot', 1);
    });

    /**
     * Scenario: the activity, section and route maps drew no heatmap, and the Map tab's toggle did not
     * reach them.
     *
     * Expected behaviour: each map's layers menu has a Heatmap row. Off, the surface declares no
     * heatmap source. On, it declares the Map tab's source and draws it under the subject, a finished
     * tile pass versions its URL, and the choice is kept per kind of map.
     */

    const heatmapPreferenceAtLoad = useHeatmapPreference.getState();

    beforeAll(async () => {
      await initialiseI18n('en-AU');
    });

    afterAll(() => {
      useHeatmapPreference.setState(heatmapPreferenceAtLoad, true);
    });

    beforeEach(() => {
      mockSurface = null;
      mockGeneration = 0;
      useHeatmapPreference.setState({
        enabled: true,
        detailHeatmap: { activity: false, section: false, route: false },
        detailContext: {
          sections: { activity: false, section: false, route: false },
          routes: { activity: false, section: false, route: false },
        },
      });
      (maps.getMapContextLayers as jest.Mock).mockReset().mockReturnValue({
        sections: { stamp: 1, sections: [libraryLine('sec-1'), libraryLine('section-1')] },
        routes: { stamp: 1, generation: 4, routes: [] },
      });
    });

    describe.each(KINDS)('the $kind map heatmap row', ({ kind, ui }) => {
      async function openMenu() {
        await renderMap(ui);
        await fireEvent.press(screen.getByTestId(`${kind}-map-layers`));
      }

      it('is in the layers menu and draws nothing while off', async () => {
        await openMenu();

        expect(screen.getByTestId(`${kind}-map-layer-heatmap`)).toBeTruthy();
        expect(mockSurface?.sources['heatmap-tiles']).toBeUndefined();
        expect(mockSurface?.layers.map((layer) => layer.id)).not.toContain('heatmap-layer');
      });

      it('declares the Map tab source and draws it under the subject once turned on', async () => {
        await openMenu();
        await fireEvent.press(screen.getByTestId(`${kind}-map-layer-heatmap`));

        expect(mockSurface?.sources['heatmap-tiles']).toEqual(heatmapRasterSource('light', 0));
        expect(mockSurface?.layers[0]?.id).toBe('heatmap-layer');
        expect(screen.getByTestId(`${kind}-map-key-heat`)).toBeTruthy();
        expect(useHeatmapPreference.getState().detailHeatmap[kind]).toBe(true);
      });

      it('versions the source once a tile pass finishes', async () => {
        useHeatmapPreference.setState({
          detailHeatmap: { activity: false, section: false, route: false, [kind]: true },
        });
        await renderMap(ui);
        const before = mockSurface?.sources['heatmap-tiles']?.tiles?.[0];

        await act(async () => finishTilePass());

        expect(before).toBe(heatmapRasterSource('light', 0).tiles[0]);
        expect(mockSurface?.sources['heatmap-tiles']?.tiles?.[0]).toBe(
          heatmapRasterSource('light', 1).tiles[0]
        );
      });

      it('offers no heatmap row while settings has the heatmap off, and the library rows still', async () => {
        useHeatmapPreference.setState({ enabled: false });
        await openMenu();

        expect(screen.queryByTestId(`${kind}-map-layer-heatmap`)).toBeNull();
        expect(screen.getByTestId(`${kind}-map-layer-sections`)).toBeTruthy();
        expect(screen.getByTestId(`${kind}-map-layer-routes`)).toBeTruthy();
      });
    });

    describe.each(KINDS)('the $kind map library rows', ({ kind, ui }) => {
      async function openMenu() {
        await renderMap(ui);
        await fireEvent.press(screen.getByTestId(`${kind}-map-layers`));
      }

      const layerIds = () => mockSurface?.layers.map((layer) => layer.id) ?? [];

      it('draw neither the sections nor the routes while off, and read nothing', async () => {
        await openMenu();

        expect(layerIds().filter((id) => id.startsWith('context-'))).toEqual([]);
        expect(maps.getMapContextLayers).not.toHaveBeenCalled();
      });

      it('draw the library’s sections under the subject once turned on, remembered for this kind only', async () => {
        await openMenu();
        await fireEvent.press(screen.getByTestId(`${kind}-map-layer-sections`));

        expect(layerIds().slice(0, 2)).toEqual([
          'context-sections-outline',
          'context-sections-line',
        ]);
        const sections = mockSurface?.sources['context-sections'] as unknown as {
          data: GeoJSON.FeatureCollection;
        };
        expect(sections.data.features.map((feature) => feature.id)).toEqual(['sec-1', 'section-1']);
        expect(screen.getByTestId(`${kind}-map-key-sections`)).toBeTruthy();
        const checks = useHeatmapPreference.getState().detailContext;
        expect(checks.sections[kind]).toBe(true);
        expect(Object.values(checks.sections).filter(Boolean)).toHaveLength(1);
        expect(checks.routes[kind]).toBe(false);
      });

      it('draw the routes at the engine’s generation once turned on', async () => {
        await openMenu();
        await fireEvent.press(screen.getByTestId(`${kind}-map-layer-routes`));

        expect(layerIds().slice(0, 2)).toEqual(['context-routes-outline', 'context-routes-line']);
        expect(mockSurface?.sources['context-routes']).toEqual({
          kind: 'geojson',
          data: routeLinesSourceData({ generation: 4 }),
        });
        if (kind === 'activity') {
          const row = screen.getByTestId('activity-map-layer-routes');
          const activityLine = StyleSheet.flatten(
            within(row).getByTestId('route-key-activity').props.style
          );
          const matchedLine = StyleSheet.flatten(
            within(row).getByTestId('route-key-route').props.style
          );
          expect(activityLine.backgroundColor).toBe(mapPalette('light').route);
          expect(matchedLine.backgroundColor).toBe(mapPalette('light').muted);
        } else {
          expect(screen.getByTestId(`${kind}-map-key-routes`)).toBeTruthy();
        }
      });
    });

    describe('the subject’s own line among the library layers', () => {
      const filterOf = (id: string) => mockSurface?.layers.find((layer) => layer.id === id)?.filter;

      it('is left out of the section map’s sections, and not out of its routes', async () => {
        useHeatmapPreference.setState({
          detailContext: {
            sections: { activity: false, section: true, route: false },
            routes: { activity: false, section: true, route: false },
          },
        });
        await renderMap(KINDS[1]!.ui);

        expect(filterOf('context-sections-line')).toEqual(['!=', ['get', 'id'], 'section-1']);
        expect(filterOf('context-routes-line')).toBeUndefined();
      });

      it('is left out of the route map’s routes, and not out of its sections', async () => {
        useHeatmapPreference.setState({
          detailContext: {
            sections: { activity: false, section: false, route: true },
            routes: { activity: false, section: false, route: true },
          },
        });
        await renderMap(KINDS[2]!.ui);

        expect(filterOf('context-routes-line')).toEqual(['!=', ['get', 'id'], 'route-1']);
        expect(filterOf('context-sections-line')).toBeUndefined();
      });

      it('is not filtered on the activity map, which has neither', async () => {
        useHeatmapPreference.setState({
          detailContext: {
            sections: { activity: true, section: false, route: false },
            routes: { activity: true, section: false, route: false },
          },
        });
        await renderMap(KINDS[0]!.ui);

        expect(filterOf('context-sections-line')).toBeUndefined();
        expect(filterOf('context-routes-line')).toBeUndefined();
      });
    });
  });
});

describe('activityMap3DCameraCapture', () => {
  beforeAll(() => {
    useVariant('@/features/maps/lib/mapSurfacePatch', 2);
    useVariant('@/features/settings/stores/MapPreferencesContext', 1);
    useVariant('@/shared/app', 1);
    useVariant('@/features/maps/lib/storage/terrainPreviewCache', 4);
    useVariant('expo-location', 0);
    useVariant('react-native-webview', 3);
    useVariant('react-native/Libraries/Utilities/useWindowDimensions', 0);
    useVariant('react-i18next', 0);
    useVariant('@/features/maps/lib/heatmapGeneration', 0);
    useVariant('@/features/maps/components/MapSurfaceSlot', 0);
    useVariant('react-native-iap', 1);
    useVariant('@/shared/storage', 1);
    useVariant('expo-router', 0);
  });

  describe('activityMap3DCameraCapture', () => {
    beforeAll(() => {
      useVariant('react-native-webview', 3);
      useVariant('@/features/maps/lib/mapSurfacePatch', 2);
      useVariant('react-native-iap', 1);
      useVariant('@/features/settings/stores/MapPreferencesContext', 1);
      useVariant('@/shared/app', 1);
      useVariant('expo-location', 0);
      useVariant('@/shared/storage', 0);
      useVariant('@/features/maps/lib/storage/terrainPreviewCache', 1);
    });

    /**
     * Scenario: the athlete leaves 3D, by the toggle or because the terrain failed.
     *
     * Expected behaviour: a camera is handed to the caller only when a gesture
     * moved it. The page's own resize, fit and tilt report a camera too, and a page
     * with no elevation tiles never carries an athlete's angle. Turning 3D on again
     * flies to the angle that was kept.
     */

    /** The page settling at `camera`, by a gesture or by its own move. */

    describe('leaving the 3D view', () => {
      it('captures nothing when the camera only moved by itself', async () => {
        const capture = jest.fn();
        const view = await open3D(capture);
        await settleAt(CAMERA, false);

        await pressLayerRow(view, 'activity-map-3d-toggle');

        expect(capture).not.toHaveBeenCalled();
      });

      it('captures the camera a gesture left', async () => {
        const capture = jest.fn();
        const view = await open3D(capture);
        await settleAt(CAMERA, true);

        await pressLayerRow(view, 'activity-map-3d-toggle');

        expect(capture).toHaveBeenCalledWith(CAMERA);
      });

      it('captures nothing when the terrain failed after a gesture', async () => {
        const capture = jest.fn();
        await open3D(capture);
        await settleAt(CAMERA, true);
        await postActivityMap3DCameraCapture({ type: 'terrainUnavailable', reason: 'no-tiles' });

        expect(capture).not.toHaveBeenCalled();
      });

      it('captures the last gesture, not a move the page made after it', async () => {
        const capture = jest.fn();
        const view = await open3D(capture);
        await settleAt(CAMERA, true);
        await settleAt({ ...CAMERA, bearing: 90 }, false);

        await pressLayerRow(view, 'activity-map-3d-toggle');

        expect(capture).toHaveBeenCalledWith(CAMERA);
      });

      it('flies to the kept angle when 3D is turned on again', async () => {
        const capture = jest.fn();
        const view = await open3D(capture);
        const kept = { ...CAMERA, center: [7.4567, 46.9876] as [number, number], bearing: 135 };
        await settleAt(kept, true);
        await pressLayerRow(view, 'activity-map-3d-toggle');
        const page = mockPagesActivityMap3DCameraCapture.get('maplibre-map')!;
        page.injected.length = 0;

        await view.rerender(
          <SafeAreaProvider initialMetrics={METRICS}>
            <ActivityMapView
              activityType="Ride"
              coordinates={COORDINATESActivityMap3DCameraCapture}
              height={800}
              initial3DCamera={kept}
              initial3DCameraPinned
              showStyleToggle
              onCameraCapture={capture}
            />
          </SafeAreaProvider>
        );
        await pressLayerRow(view, 'activity-map-3d-toggle');

        const moves = page.injected.filter((script) => script.includes('7.4567'));
        expect(moves).toHaveLength(1);
        expect(moves[0]).toContain('135');
      });
    });

    describe('losing terrain in the fullscreen map', () => {
      beforeEach(() => useMapSheetHosts.setState({ hosts: {} }));

      it('leaves the activity preference and the saved camera alone', async () => {
        const key = openHost('activity', 'a1');
        const value = { key } as unknown as MapSheetHostValue;
        const capture = jest.fn();
        const onChange = jest.fn();
        const view = await renderStaged(
          <SafeAreaProvider initialMetrics={METRICS}>
            <MapSheetHostContext.Provider value={value}>
              <ActivityMapView
                activityType="Ride"
                coordinates={COORDINATESActivityMap3DCameraCapture}
                height={800}
                initial3DCamera={CAMERA}
                enableFullscreen
                showStyleToggle
                onCameraCapture={capture}
                on3DModeChange={onChange}
              />
            </MapSheetHostContext.Provider>
          </SafeAreaProvider>
        );
        await postActivityMap3DCameraCapture({ type: 'mapReady' });
        await settleAt(CAMERA, true);
        await fireEvent.press(view.getByTestId('activity-map-fullscreen'));
        await postActivityMap3DCameraCapture({ type: 'mapReady' });

        await postActivityMap3DCameraCapture({ type: 'terrainUnavailable', reason: 'no-tiles' });

        expect(hostTerrain3D(key)).toBe(false);
        expect(onChange).not.toHaveBeenCalled();
        expect(capture).not.toHaveBeenCalled();
      });
    });
  });

  describe('activityMap3DCameraKeeps3D', () => {
    beforeAll(() => {
      useVariant('react-native-webview', 4);
      useVariant('@/features/maps/lib/mapSurfacePatch', 1);
      useVariant('react-native-iap', 1);
      useVariant('@/features/settings/stores/MapPreferencesContext', 2);
      useVariant('@/shared/app', 0);
      useVariant('expo-location', 0);
      useVariant('@/shared/storage', 1);
      useVariant('@/features/maps/lib/storage/terrainPreviewCache', 4);
    });

    /**
     * Scenario: the athlete moves the 3D camera on an activity and leaves 3D, which
     * saves that angle for the activity's card.
     *
     * Expected behaviour: the activity stays a 3D render, drawn from the saved
     * angle, so the card the save announces shows it. Undo puts back both the mode
     * and the angle it had. Leaving 3D without moving the camera still turns 3D off.
     */

    /** The page settling at `camera`, by a gesture or by its own move. */

    describe('saving a 3D camera angle', () => {
      beforeEach(async () => {
        mockPagesActivityMap3DCameraKeeps3D.clear();
        await forgetCameraOverrides();
      });

      it('keeps the activity a 3D render drawn from the saved angle', async () => {
        const view = await open3DActivityMap3DCameraKeeps3D();
        await settleAtActivityMap3DCameraKeeps3D(ATHLETE_CAMERA, true);

        await leave3D(view);

        expect(prefs.getTerrain3DMode('Ride', ACTIVITY_ID)).not.toBe('off');
        expect(verdict()).toEqual({ show3D: true, camera: ATHLETE_CAMERA, pinned: true });
        expect(prefs.getActivityCamera(ACTIVITY_ID)).toEqual(ATHLETE_CAMERA);
      });

      it('turns 3D off when the camera was never moved', async () => {
        const view = await open3DActivityMap3DCameraKeeps3D();
        await settleAtActivityMap3DCameraKeeps3D(ATHLETE_CAMERA, false);

        await leave3D(view);

        expect(prefs.getTerrain3DMode('Ride', ACTIVITY_ID)).toBe('off');
        expect(getCameraOverride(ACTIVITY_ID)).toBeUndefined();
      });

      it('undo puts back the mode and the angle the activity had', async () => {
        await setCameraOverride(ACTIVITY_ID, EARLIER_CAMERA);
        const view = await open3DActivityMap3DCameraKeeps3D();
        await settleAtActivityMap3DCameraKeeps3D(ATHLETE_CAMERA, true);
        await leave3D(view);

        await act(async () => undo());

        expect(prefs.getActivityOverride(ACTIVITY_ID)?.terrain3D).toBeUndefined();
        expect(prefs.getTerrain3DMode('Ride', ACTIVITY_ID)).toBe('smart');
        expect(getCameraOverride(ACTIVITY_ID)).toEqual(EARLIER_CAMERA);
      });

      it('undo puts back a 3D mode the athlete had chosen before', async () => {
        const view = await open3DActivityMap3DCameraKeeps3D();
        await act(async () => {
          await prefs.setActivityOverride(ACTIVITY_ID, { terrain3D: true });
        });
        await settleAtActivityMap3DCameraKeeps3D(ATHLETE_CAMERA, true);
        await leave3D(view);

        await act(async () => undo());

        expect(prefs.getActivityOverride(ACTIVITY_ID)?.terrain3D).toBe(true);
        expect(getCameraOverride(ACTIVITY_ID)).toBeUndefined();
      });

      it('resetting the activity map forgets the saved angle with the mode', async () => {
        const view = await open3DActivityMap3DCameraKeeps3D();
        await settleAtActivityMap3DCameraKeeps3D(ATHLETE_CAMERA, true);
        await leave3D(view);

        await act(async () => {
          await prefs.clearActivityOverride(ACTIVITY_ID);
        });

        expect(prefs.hasActivityOverride(ACTIVITY_ID)).toBe(false);
        expect(getCameraOverride(ACTIVITY_ID)).toBeUndefined();
        expect(prefs.getActivityCamera(ACTIVITY_ID)).toBeUndefined();
      });
    });
  });

  describe('activityMapScrub', () => {
    beforeAll(() => {
      useVariant('react-native-webview', 3);
      useVariant('@/features/maps/lib/mapSurfacePatch', 2);
      useVariant('react-native-iap', 1);
      useVariant('@/features/settings/stores/MapPreferencesContext', 1);
      useVariant('@/shared/app', 1);
      useVariant('expo-location', 0);
      useVariant('@/shared/storage', 0);
      useVariant('@/features/maps/lib/storage/terrainPreviewCache', 1);
    });

    /**
     * Scenario: the athlete scrubs the elevation chart, which moves the highlight
     * index on every frame, while the activity map is up in 2D or over terrain.
     *
     * Expected behaviour: the one thing that crosses to the page is the highlight.
     * The track is fitted once when the map is built and never again, the page is
     * never rebuilt, and no other source or the layer list is re-serialised.
     */

    // Held stable, as the detail screen holds its overlays across a scrub.

    // One highlight move per tick, each held for longer than the throttle.

    beforeEach(() => {
      jest.useFakeTimers();
      mockPagesActivityMap3DCameraCapture.clear();
      mockPatchesActivityMap3DCameraCapture.length = 0;
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    describe.each(['sections', 'charts'])('scrubbing the 2D activity map on %s', (tab) => {
      const map = (highlightIndex: number | null) => (
        <SafeAreaProvider initialMetrics={METRICS}>
          <ActivityMapView
            activityType="Ride"
            coordinates={COORDINATESActivityMap3DCameraCapture}
            highlightIndex={highlightIndex}
            activeTab={tab}
            sectionOverlays={SECTION_OVERLAYS}
            routeOverlay={COORDINATESActivityMap3DCameraCapture}
          />
        </SafeAreaProvider>
      );

      const scrub = async (view: Awaited<ReturnType<typeof renderStaged>>) => {
        for (const index of TICKS) {
          await view.rerender(map(index));
          await act(() => {
            jest.advanceTimersByTime(20);
          });
        }
      };

      const surface = () => {
        const page = mockPagesActivityMap3DCameraCapture.get('maplibre-map');
        if (!page) throw new Error('the 2D surface did not mount');
        return page;
      };

      vaultIt('builds the map fitted to the track below the header', async () => {
        await renderStaged(map(null));

        expect(surface().html).toHaveLength(1);
        const literal = /_fitPadding = (\{[^}]*\})/.exec(surface().html[0])?.[1];
        expect(literal).toBeDefined();
        const padding = JSON.parse(literal!) as Record<'top' | 'right' | 'bottom' | 'left', number>;
        expect(padding.left).toBe(TRACK_FIT_PADDING);
        expect(padding.top).toBeGreaterThan(TRACK_FIT_PADDING);
        expect(padding.right).toBe(TRACK_FIT_PADDING);
      });

      vaultIt(
        'builds the map fitted beside a side panel that covers its leading edge',
        async () => {
          await renderStaged(
            <SafeAreaProvider initialMetrics={METRICS}>
              <ActivityMapView
                activityType="Ride"
                coordinates={COORDINATESActivityMap3DCameraCapture}
                highlightIndex={null}
                activeTab={tab}
                coveredLeft={320}
              />
            </SafeAreaProvider>
          );

          const literal = /_fitPadding = (\{[^}]*\})/.exec(surface().html[0])?.[1];
          const padding = JSON.parse(literal!) as Record<
            'top' | 'right' | 'bottom' | 'left',
            number
          >;
          expect(padding.left).toBeGreaterThanOrEqual(320);
        }
      );

      it('never fits the track a second time, on ready or on scrub', async () => {
        const view = await renderStaged(map(0));
        await ready(surface());
        await scrub(view);

        expect(surface().injected.filter((s) => s.includes('fitBounds'))).toEqual([]);
        expect(surface().injected.filter((s) => /jumpTo|easeTo/.test(s))).toEqual([]);
      });

      it('keeps the page it was built with', async () => {
        const view = await renderStaged(map(0));
        await ready(surface());
        await scrub(view);

        expect(surface().html).toHaveLength(1);
      });

      it('re-serialises only the highlight on each tick', async () => {
        const view = await renderStaged(map(0));
        await ready(surface());
        mockPatchesActivityMap3DCameraCapture.length = 0;

        await scrub(view);

        const sent = mockPatchesActivityMap3DCameraCapture.filter((p) => p.patch !== null);
        expect(sent.length).toBeGreaterThan(0);
        for (const { patch, serialised } of mockPatchesActivityMap3DCameraCapture) {
          expect(serialised).toBe(1);
          if (!patch) continue;
          expect(Object.keys(patch.sources as object)).toEqual(['highlight']);
          expect(patch.layers).toBeUndefined();
        }
      });

      it('serialises once per tick across the whole scrub', async () => {
        const view = await renderStaged(map(0));
        await ready(surface());
        mockPatchesActivityMap3DCameraCapture.length = 0;

        await scrub(view);

        expect(mockPatchesActivityMap3DCameraCapture.filter((p) => p.patch === null)).toEqual([]);
        expect(
          mockPatchesActivityMap3DCameraCapture.reduce((sum, p) => sum + p.serialised, 0)
        ).toBe(TICKS.length);
      });

      it('sends the layer list again only when the highlight appears or goes', async () => {
        const view = await renderStaged(map(null));
        await ready(surface());
        mockPatchesActivityMap3DCameraCapture.length = 0;

        await view.rerender(map(3));
        await act(() => {
          jest.advanceTimersByTime(20);
        });

        expect(
          mockPatchesActivityMap3DCameraCapture.some((p) => p.patch?.layers !== undefined)
        ).toBe(true);
      });
    });

    describe('scrubbing the activity map in 3D', () => {
      const CAMERA = { center: [7.45, 46.95] as [number, number], zoom: 13, bearing: 0, pitch: 60 };

      const map = (highlightIndex: number | null, highlightedSectionId: string | null) => (
        <SafeAreaProvider initialMetrics={METRICS}>
          <ActivityMapView
            activityType="Ride"
            coordinates={COORDINATESActivityMap3DCameraCapture}
            highlightIndex={highlightIndex}
            activeTab="sections"
            sectionOverlays={SECTION_OVERLAYS}
            highlightedSectionId={highlightedSectionId}
            initial3DCamera={CAMERA}
          />
        </SafeAreaProvider>
      );

      const surface = () => {
        const page = mockPagesActivityMap3DCameraCapture.get('maplibre-map');
        if (!page) throw new Error('the surface did not mount');
        return page;
      };

      it('builds one page', async () => {
        await renderStaged(map(3, null));

        expect(surface().html).toHaveLength(1);
      });

      it('re-serialises only the highlight on each tick, as the flat map does', async () => {
        const view = await renderStaged(map(0, null));
        await ready(surface());
        mockPatchesActivityMap3DCameraCapture.length = 0;

        for (const index of TICKS) {
          await view.rerender(map(index, null));
          await act(() => {
            jest.advanceTimersByTime(20);
          });
        }

        const sent = mockPatchesActivityMap3DCameraCapture.filter((p) => p.patch !== null);
        expect(sent.length).toBeGreaterThan(0);
        for (const { patch, serialised } of mockPatchesActivityMap3DCameraCapture) {
          expect(serialised).toBe(1);
          if (!patch) continue;
          expect(Object.keys(patch.sources as object)).toEqual(['highlight']);
          expect(patch.layers).toBeUndefined();
        }
        expect(surface().html).toHaveLength(1);
      });

      it('moves no camera when a section is highlighted', async () => {
        const view = await renderStaged(map(3, null));
        await ready(surface());
        await act(() => {
          jest.advanceTimersByTime(100);
        });
        surface().injected.length = 0;

        for (const selected of ['s1', null, 's1']) {
          await view.rerender(map(3, selected));
          await act(() => {
            jest.advanceTimersByTime(100);
          });
        }

        expect(surface().injected.filter((s) => /fitBounds|jumpTo|easeTo/.test(s))).toEqual([]);
      });
    });

    describe('the activity line on the 2D map', () => {
      const map = (hasStoredTrack: boolean, highlightIndex: number | null = null) => (
        <SafeAreaProvider initialMetrics={METRICS}>
          <ActivityMapView
            activityType="Ride"
            activityId="i9001"
            hasStoredTrack={hasStoredTrack}
            coordinates={COORDINATESActivityMap3DCameraCapture}
            highlightIndex={highlightIndex}
          />
        </SafeAreaProvider>
      );

      const routeData = () => {
        const sent = mockPatchesActivityMap3DCameraCapture.find((p) => p.patch?.sources);
        const sources = sent?.patch?.sources as Record<string, { data: unknown }> | undefined;
        return sources?.route?.data;
      };

      const surface = () => {
        const page = mockPagesActivityMap3DCameraCapture.get('maplibre-map');
        if (!page) throw new Error('the 2D surface did not mount');
        return page;
      };

      it('names the engine URL when the engine holds the track', async () => {
        await renderStaged(map(true));
        await ready(surface());

        expect(routeData()).toEqual(expect.stringMatching(/veloq-geo\/track\/i9001\?v=0$/));
      });

      it('sends the line inline when the engine holds no track', async () => {
        await renderStaged(map(false));
        await ready(surface());

        const data = routeData() as GeoJSON.Feature<GeoJSON.LineString>;
        expect(data.geometry.coordinates).toHaveLength(
          COORDINATESActivityMap3DCameraCapture.length
        );
      });

      it('keeps the URL through a scrub, sending the highlight alone', async () => {
        const view = await renderStaged(map(true, 0));
        await ready(surface());
        mockPatchesActivityMap3DCameraCapture.length = 0;

        for (const index of TICKS) {
          await view.rerender(map(true, index));
          await act(() => {
            jest.advanceTimersByTime(20);
          });
        }

        for (const { patch } of mockPatchesActivityMap3DCameraCapture) {
          if (patch?.sources) expect(Object.keys(patch.sources as object)).toEqual(['highlight']);
        }
      });
    });
  });
});

describe('mapScreenBlurRelease', () => {
  beforeAll(() => {
    useVariant('@/features/maps/lib/mapSurfacePatch', 1);
    useVariant('@/features/settings/stores/MapPreferencesContext', 1);
    useVariant('@/shared/app', 2);
    useVariant('@/features/maps/lib/storage/terrainPreviewCache', 1);
    useVariant('expo-location', 0);
    useVariant('react-native-webview', 6);
    useVariant('react-native/Libraries/Utilities/useWindowDimensions', 0);
    useVariant('react-i18next', 2);
    useVariant('@/features/maps/lib/heatmapGeneration', 0);
    useVariant('@/features/maps/components/MapSurfaceSlot', 0);
    useVariant('react-native-iap', 1);
    useVariant('@/shared/storage', 0);
    useVariant('expo-router', 1);
  });

  /**
   * Scenario: an activity or section map is on a stack screen, and the athlete
   * opens another screen over it.
   * Expected behaviour: each of the covered screen's pages receives the release
   * script, nothing more reaches a released page, and when the screen is shown
   * again each page is rebuilt once, at the camera it had settled on. Inside a detail host the map's
   * own screen is covered by the host's sheet, which is not the map being covered: the map follows
   * the host's focus there and is released only under a screen pushed over the host.
   */

  /** Reloads plus pages loaded after the first. */

  beforeEach(() => {
    mockPagesMapScreenBlurRelease.clear();
    mockFocus.focused = true;
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe('an activity map on a covered screen', () => {
    it('releases the tilted page on blur and rebuilds it once, at its camera, on focus', async () => {
      jest.useFakeTimers();
      const view = await renderStaged(activityMap({ initial3DCamera: OPENING_3D }));
      await postMapScreenBlurRelease(PAGE_2D, { type: 'mapReady' });
      await postMapScreenBlurRelease(PAGE_2D, {
        type: 'regionDidChange',
        ...SETTLED_3D,
        isUserInteraction: true,
      });

      await setFocused(false);
      expect(lastScript(PAGE_2D)).toContain('map.remove()');

      pageMapScreenBlurRelease(PAGE_2D).injected.length = 0;
      await view.rerender(
        activityMap({
          initial3DCamera: OPENING_3D,
          highlightIndex: 3,
          sectionOverlays: [
            { id: 's1', sectionPolyline: COORDINATESMapScreenBlurRelease.slice(2, 8) },
          ],
        })
      );
      expect(pageMapScreenBlurRelease(PAGE_2D).injected).toEqual([]);
      expect(rebuilds(PAGE_2D)).toBe(0);

      await setFocused(true);
      expect(rebuilds(PAGE_2D)).toBe(1);
      const rebuilt =
        pageMapScreenBlurRelease(PAGE_2D).html[pageMapScreenBlurRelease(PAGE_2D).html.length - 1];
      expect(rebuilt).toContain(String(SETTLED_3D.center[0]));
      expect(rebuilt).toContain(String(SETTLED_3D.zoom));
      expect(pageMapScreenBlurRelease(PAGE_2D).injected).toEqual([]);

      await postMapScreenBlurRelease(PAGE_2D, { type: 'mapReady' });
      await act(() => {
        jest.advanceTimersByTime(150);
      });
      expect(pageMapScreenBlurRelease(PAGE_2D).injected.length).toBeGreaterThan(0);
      await view.unmount();
    });

    it('reloads the tilted page when its camera never moved', async () => {
      const view = await renderStaged(activityMap({ initial3DCamera: OPENING_3D }));
      await postMapScreenBlurRelease(PAGE_2D, { type: 'mapReady' });

      await setFocused(false);
      await setFocused(true);

      expect(pageMapScreenBlurRelease(PAGE_2D).reloads).toBe(1);
      expect(rebuilds(PAGE_2D)).toBe(1);
      await view.unmount();
    });

    it('releases the 2D page on blur and rebuilds it once, at its settled camera, on focus', async () => {
      const view = await renderStaged(activityMap());
      await postMapScreenBlurRelease(PAGE_2D, { type: 'mapReady' });
      await postMapScreenBlurRelease(PAGE_2D, {
        type: 'regionDidChange',
        ...SETTLED_2D,
        isUserInteraction: true,
      });

      await setFocused(false);
      expect(lastScript(PAGE_2D)).toContain('map.remove()');

      pageMapScreenBlurRelease(PAGE_2D).injected.length = 0;
      await view.rerender(
        activityMap({
          sectionOverlays: [
            { id: 's1', sectionPolyline: COORDINATESMapScreenBlurRelease.slice(2, 8) },
          ],
        })
      );
      expect(pageMapScreenBlurRelease(PAGE_2D).injected).toEqual([]);

      await setFocused(true);
      expect(rebuilds(PAGE_2D)).toBe(1);
      const rebuilt =
        pageMapScreenBlurRelease(PAGE_2D).html[pageMapScreenBlurRelease(PAGE_2D).html.length - 1];
      expect(rebuilt).toContain(String(SETTLED_2D.center[0]));
      expect(rebuilt).toContain(String(SETTLED_2D.zoom));
      await view.unmount();
    });

    it('stays released through a foreground until its screen is shown again', async () => {
      const view = await renderStaged(activityMap({ initial3DCamera: OPENING_3D }));
      await postMapScreenBlurRelease(PAGE_2D, { type: 'mapReady' });

      await setFocused(false);
      await act(() => {
        rebuildReleasedSurfaces();
      });
      expect(rebuilds(PAGE_2D)).toBe(0);

      await setFocused(true);
      expect(rebuilds(PAGE_2D)).toBe(1);
      await act(() => {
        rebuildReleasedSurfaces();
      });
      expect(rebuilds(PAGE_2D)).toBe(1);
      await view.unmount();
    });

    it('releases a page that finished loading after its screen was covered', async () => {
      jest.useFakeTimers();
      const view = await renderStaged(activityMap({ initial3DCamera: OPENING_3D }));

      await setFocused(false);
      pageMapScreenBlurRelease(PAGE_2D).injected.length = 0;
      await postMapScreenBlurRelease(PAGE_2D, { type: 'mapReady' });
      await act(() => {
        jest.advanceTimersByTime(150);
      });
      expect(pageMapScreenBlurRelease(PAGE_2D).injected).toHaveLength(1);
      expect(lastScript(PAGE_2D)).toContain('map.remove()');

      await setFocused(true);
      expect(rebuilds(PAGE_2D)).toBe(1);
      await view.unmount();
    });

    it('does nothing to a page on a screen that stays shown', async () => {
      const view = await renderStaged(activityMap({ initial3DCamera: OPENING_3D }));
      await postMapScreenBlurRelease(PAGE_2D, { type: 'mapReady' });

      await setFocused(true);

      expect(
        pageMapScreenBlurRelease(PAGE_2D).injected.some((script) => script.includes('map.remove()'))
      ).toBe(false);
      expect(rebuilds(PAGE_2D)).toBe(0);
      await view.unmount();
    });
  });

  describe('a section map on a covered screen', () => {
    it('releases the 2D page on blur and rebuilds it once, at its settled camera, on focus', async () => {
      const view = await renderStaged(sectionMap());
      await postMapScreenBlurRelease(PAGE_2D, { type: 'mapReady' });
      await postMapScreenBlurRelease(PAGE_2D, {
        type: 'regionDidChange',
        ...SETTLED_2D,
        isUserInteraction: true,
      });

      await setFocused(false);
      expect(lastScript(PAGE_2D)).toContain('map.remove()');

      pageMapScreenBlurRelease(PAGE_2D).injected.length = 0;
      await view.rerender(sectionMap({ trimRange: { start: 1, end: 3 } }));
      expect(pageMapScreenBlurRelease(PAGE_2D).injected).toEqual([]);

      await setFocused(true);
      expect(rebuilds(PAGE_2D)).toBe(1);
      expect(
        pageMapScreenBlurRelease(PAGE_2D).html[pageMapScreenBlurRelease(PAGE_2D).html.length - 1]
      ).toContain(String(SETTLED_2D.center[0]));
      await view.unmount();
    });
  });

  describe.each([
    ['an activity map', () => activityMap()],
    ['a section map', () => sectionMap()],
  ])('%s in a detail host', (_name, map) => {
    function released(): boolean {
      return pageMapScreenBlurRelease(PAGE_2D).injected.some((script) =>
        script.includes('map.remove()')
      );
    }

    it('stays held while only its own sheet covers its screen', async () => {
      const view = await renderStaged(hosted(map(), true));
      await postMapScreenBlurRelease(PAGE_2D, { type: 'mapReady' });

      await setFocused(false);

      expect(released()).toBe(false);
      expect(rebuilds(PAGE_2D)).toBe(0);
      await view.unmount();
    });

    it('is released under a screen pushed over the host and rebuilt once when it is shown again', async () => {
      const view = await renderStaged(hosted(map(), true));
      await postMapScreenBlurRelease(PAGE_2D, { type: 'mapReady' });
      await setFocused(false);

      await view.rerender(hosted(map(), false));
      expect(released()).toBe(true);

      await view.rerender(hosted(map(), true));
      expect(rebuilds(PAGE_2D)).toBe(1);
      await view.unmount();
    });
  });
});

vaultDescribe('activityOpenDefersMapPage', () => {
  beforeAll(() => {
    useVariant('@/features/maps/lib/mapSurfacePatch', 1);
    useVariant('@/features/settings/stores/MapPreferencesContext', 1);
    useVariant('@/shared/app', 1);
    useVariant('@/features/maps/lib/storage/terrainPreviewCache', 2);
    useVariant('expo-location', 0);
    useVariant('react-native-webview', 0);
    useVariant('react-native/Libraries/Utilities/useWindowDimensions', 0);
    useVariant('react-i18next', 0);
    useVariant('@/features/maps/lib/heatmapGeneration', 0);
    useVariant('@/features/maps/components/MapSurfaceSlot', 0);
    useVariant('react-native-iap', 0);
    useVariant('@/shared/storage', 0);
    useVariant('expo-router', 0);
  });

  /**
   * Scenario: opening an activity mounts the detail and creates the map's WebView in the same
   * commit, so on the handset both land in one frame of the tap, and that frame runs past the
   * 100 ms a tap may hold.
   *
   * Expected behaviour: the commit that mounts the map view creates no map page, flat or tilted, inside a
   * slot or outside one; the page is created two frames on, once the detail's own views have mounted, under the poster where there is
   * one. A view arriving on a slot whose surface is already up creates no page at all, so it draws
   * at once.
   */

  beforeEach(() => {
    mockCached.clear();
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe('the activity open creates its map page two frames after the mount', () => {
    it('creates no page in the mount commit under a cached poster, and one two frames on', () => {
      mockCached.add('a1-light-false');
      render(withMetrics(hero()));

      expect(screen.getByTestId(ACTIVITY_MAP_POSTER_TEST_ID)).toBeTruthy();
      expect(pages()).toBe(0);

      settleFrames();

      expect(pages()).toBe(1);
      expect(screen.getByTestId(ACTIVITY_MAP_POSTER_TEST_ID)).toBeTruthy();
    });

    it('defers the page the same way with no poster, since the page stays transparent until ready', () => {
      render(withMetrics(hero()));

      expect(pages()).toBe(0);

      settleFrames();

      expect(pages()).toBe(1);
    });

    it("defers the slot's page too, which the view publishes to rather than mounting", () => {
      mockCached.add('a1-light-false');
      render(withMetrics(<MapSurfaceSlot subject="a1">{hero()}</MapSurfaceSlot>));

      expect(pages()).toBe(0);

      settleFrames();

      expect(pages()).toBe(1);
    });

    it('creates no page in the mount commit in 3D, and the one page two frames on', () => {
      mockCached.add('a1-light-true');
      render(withMetrics(hero({ initial3DCamera: CAMERA_3D })));

      expect(screen.getByTestId(ACTIVITY_MAP_POSTER_TEST_ID)).toBeTruthy();
      expect(pages()).toBe(0);

      nextFrame();

      // The detail's own views mount in this frame, so the page waits one more.
      expect(pages()).toBe(0);

      nextFrame();

      expect(pages()).toBe(1);
      expect(screen.getByTestId(ACTIVITY_MAP_POSTER_TEST_ID)).toBeTruthy();
    });

    it('creates nothing further on a later render of the same view', () => {
      mockCached.add('a1-light-false');
      const { rerender } = render(withMetrics(hero()));
      settleFrames();

      rerender(withMetrics(hero({ highlightIndex: 2 })));
      settleFrames();

      expect(pages()).toBe(1);
    });

    it('keeps the page if the view goes before its frame comes, and creates none after', () => {
      const { rerender } = render(withMetrics(hero()));

      rerender(withMetrics(null));
      settleFrames();

      expect(pages()).toBe(0);
    });

    it('publishes at once onto a slot whose surface is already up', () => {
      const slotted = (id: string) => (
        <MapSurfaceSlot subject={id}>
          <ActivityMapView key={id} activityType="Ride" activityId={id} coordinates={COORDINATES} />
        </MapSurfaceSlot>
      );
      const { rerender } = render(withMetrics(slotted('a1')));
      settleFrames();
      expect(pages()).toBe(1);

      rerender(withMetrics(slotted('a2')));

      // The second subject draws on the surface the first left up, in its own mount commit.
      expect(pages()).toBe(1);
      expect(screen.UNSAFE_getByType(MapSurface).props.layers.length).toBeGreaterThan(0);
    });
  });
});
