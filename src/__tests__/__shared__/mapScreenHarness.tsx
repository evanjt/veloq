/**
 * The Map tab's collaborators, stood in for per describe block. Each describe of the screen's
 * suite drives the screen through a different surface: one reads the credit the map reports, one
 * stacks the bottom pills over the terrain notice, one types into the name search, one mounts the
 * real map page, one reads the engine call and one reads the route matching switch. Jest hoists one
 * factory per module per file, so every factory here answers a module whose members are looked up
 * on each access, from the stand-in chosen by `mapScreenState.screen`, or from the real module
 * where that block uses it.
 *
 *   jest.mock('@/shared/ui', () => require('../__shared__/mapScreenHarness').mapScreenModule('@/shared/ui'));
 *
 * A package's stand-in is the real package with the members a block changes read per call:
 * `i18nMock`, `expoRouterMock`, `safeAreaMock` and `expoLocationMock`.
 *
 * `chooseMapScreen` picks the stand-ins in a describe's `beforeEach`, and puts the mutable state
 * back to its defaults.
 */
import React from 'react';
import type { getPeriodStart } from '@/features/maps/lib/mapPeriod';

export type MapScreenCase =
  | 'attribution'
  | 'bottomPills'
  | 'filterSheetReach'
  | 'firstVisit'
  | 'librarySummary'
  | 'routeMatching';

type Module = Record<string | symbol, unknown>;

export const mapScreenState = {
  screen: 'librarySummary' as MapScreenCase,
  /** Whether the tab is in front. A change is announced with `setTabFocused`. */
  focused: true,
  /** The theme the app draws in, and the theme of the basemap under it. */
  appDark: false,
  basemapDark: false,
  /** The bottom clearance the screen last handed the map. */
  mapClearance: undefined as number | undefined,
  params: {} as { activity?: string; section?: string },
  routeMatchingEnabled: true,
  /** The heatmap switch in the Map tab's filters, and the settings and layers checks that gate it. */
  applyFilterToHeatmap: true,
  heatmapEnabled: true,
  heatmapShown: true,
  /** The html of each page the map's web view was handed, and how many times one mounted. */
  pageHtml: [] as string[],
  pageMounts: 0,
};

const focusListeners = new Set<() => void>();

function subscribeFocus(listener: () => void) {
  focusListeners.add(listener);
  return () => {
    focusListeners.delete(listener);
  };
}

/** Moves the tab in or out of front and tells every hook reading it. Call inside `act`. */
export function setTabFocused(focused: boolean): void {
  mapScreenState.focused = focused;
  focusListeners.forEach((listener) => listener());
}

/** Chooses the stand-ins for one describe block and puts the mutable state back. */
export function chooseMapScreen(screen: MapScreenCase): void {
  mapScreenState.screen = screen;
  mapScreenState.focused = true;
  mapScreenState.appDark = false;
  mapScreenState.basemapDark = false;
  mapScreenState.mapClearance = undefined;
  mapScreenState.params = {};
  mapScreenState.routeMatchingEnabled = true;
  mapScreenState.applyFilterToHeatmap = true;
  mapScreenState.heatmapEnabled = true;
  mapScreenState.heatmapShown = true;
  mapScreenState.pageHtml.length = 0;
  mapScreenState.pageMounts = 0;
}

/** The engine's map read, as the screen calls it. */
export const mockUseMap = jest.fn();
/** Every set of props the map surface is drawn with. */
export const mockMapView = jest.fn((_props: unknown) => null);
export const mockLogScreenRender = jest.fn((_name: string) => () => {});
export const mockNavigateTo = jest.fn();
export const mockSetApplyFilterToHeatmap = jest.fn();
export const mockOpenHistoryRange = jest.fn();

// The period's start is read against one clock, so a choice is compared to the instant it names.
export const mockPinnedNow = new Date('2026-03-15T09:30:00');

export const MOCK_CREDIT = '© Invented Tiles © Example Contributors';

export const mockTranslate = jest.fn(
  (
    key: string,
    options?: {
      count?: number;
      mapped?: number;
      filters?: string;
      distance?: string;
      from?: string;
      to?: string;
    }
  ) => {
    if (key === 'mapScreen.activitySummary') return `${options?.count}:${options?.mapped}`;
    if (key === 'mapScreen.unmappedWithoutGps') return `${options?.count} without GPS`;
    if (key === 'mapScreen.unmappedDownloading') return `${options?.count} downloading`;
    if (key === 'mapScreen.searchFilteredBy') return `filtered by ${options?.filters}`;
    if (key === 'mapScreen.distanceBetween') return `${options?.from}–${options?.to}`;
    if (key === 'mapScreen.distanceUnder') return `under ${options?.distance}`;
    if (key === 'mapScreen.distanceOver') return `${options?.distance}+`;
    if (key.startsWith('sportFamilies.') || key.startsWith('maps.activityTypes.')) {
      const category = key.split('.').at(-1) ?? '';
      return category[0].toUpperCase() + category.slice(1);
    }
    return key;
  }
);

const actual = (path: string): Module => jest.requireActual(path);

type Stand = Partial<Record<MapScreenCase, () => Module>>;

/**
 * A module whose members are read from the current block's stand-in, built once per block kind
 * so a component stand-in keeps its identity across renders. A block with no stand-in reads the
 * module every other suite sees: the real one, or `fallback` where the shared setup mocks it.
 */
function switched(path: string, stands: Stand, fallback?: () => Module): Module {
  const built = new Map<MapScreenCase, Module>();
  let unswitched: Module | undefined;
  const current = (): Module => {
    const build = stands[mapScreenState.screen];
    if (!build) return (unswitched ??= fallback ? fallback() : actual(path));
    let module = built.get(mapScreenState.screen);
    if (!module) {
      module = { __esModule: true, ...build() };
      built.set(mapScreenState.screen, module);
    }
    return module;
  };
  return new Proxy({} as Module, {
    get: (_target, key) => (key === '__esModule' ? true : current()[key]),
    has: (_target, key) => key in current(),
    ownKeys: () => Reflect.ownKeys(current()),
    getOwnPropertyDescriptor: (_target, key) => {
      const descriptor = Object.getOwnPropertyDescriptor(current(), key);
      return descriptor && { ...descriptor, configurable: true };
    },
  });
}

function each(cases: MapScreenCase[], build: () => Module): Stand {
  return Object.fromEntries(cases.map((screen) => [screen, build]));
}

const emptyRead = () => ({
  keptCount: 0,
  keptBounds: null,
  results: [],
  availableTypes: [],
  categoryCounts: [],
  totalCount: 0,
  unmapped: { withoutGps: 0, downloading: 0 },
});

/** The heatmap preference the screen reads, from the state the tests set on `mapScreenState`. */
const heatmapPreference = (select: (s: unknown) => unknown) =>
  select({
    routesVisible: false,
    enabled: mapScreenState.heatmapEnabled,
    heatmapVisible: mapScreenState.heatmapShown,
    applyFilterToHeatmap: mapScreenState.applyFilterToHeatmap,
    setApplyFilterToHeatmap: mockSetApplyFilterToHeatmap,
  });

const twoCategories = (types: string[]) =>
  new Map<string, string[]>([
    ['Ride', types.filter((type) => type === 'Ride')],
    ['Run', types.filter((type) => type === 'Run')],
  ]);

const engineRead = (options: unknown) => ({
  unmapped: { withoutGps: 0, downloading: 0 },
  ...mockUseMap(options),
});

/** The map surface that reports its credit and records the clearance it is handed. */
function CreditingMap({
  onAttributionChange,
  bottomClearance,
}: {
  onAttributionChange?: (attribution: string, isDark: boolean) => void;
  bottomClearance?: number;
}) {
  const { View } = require('react-native');
  React.useEffect(() => {
    mapScreenState.mapClearance = bottomClearance;
  });
  React.useEffect(() => {
    onAttributionChange?.(MOCK_CREDIT, mapScreenState.basemapDark);
  }, [onAttributionChange]);
  return <View testID="regional-map" />;
}

/** The regional map's terrain fallback, fired as the page reports no elevation tiles. */
function TerrainlessMap() {
  const { useTerrainFallback } = jest.requireActual('@/features/maps/hooks/useTerrainFallback') as {
    useTerrainFallback: (
      onUnavailable: () => void,
      host: string
    ) => { onTerrainUnavailable: () => void; terrainNotice: React.ReactElement | null };
  };
  const { onTerrainUnavailable, terrainNotice } = useTerrainFallback(() => {}, 'pillStack');
  React.useEffect(() => onTerrainUnavailable(), [onTerrainUnavailable]);
  return terrainNotice;
}

/** The name search as a plain field with one pressable row per result. */
function SearchWithResults({
  results,
  onChangeNeedle,
  onChoose,
}: {
  results: { id: string }[];
  onChangeNeedle: (text: string) => void;
  onChoose: (id: string) => void;
}) {
  const { Pressable, Text, TextInput } = require('react-native');
  return (
    <>
      <TextInput testID="map-name-search-field" onChangeText={onChangeNeedle} />
      {results.map(({ id }) => (
        <Pressable key={id} testID={`map-search-result-${id}`} onPress={() => onChoose(id)}>
          <Text>{id}</Text>
        </Pressable>
      ))}
    </>
  );
}

/** The name search as a plain field that keeps the accessory the screen hands it. */
function SearchWithAccessory({
  onChangeNeedle,
  fieldAccessory,
}: {
  onChangeNeedle: (text: string) => void;
  fieldAccessory?: React.ReactNode;
}) {
  const { TextInput } = require('react-native');
  return (
    <>
      <TextInput testID="map-search-input" onChangeText={onChangeNeedle} />
      {fieldAccessory}
    </>
  );
}

function maps(): Module {
  const focus = () => ({
    resolveFocusActivityId: jest.requireActual('@/features/maps/lib/linkedFocus')
      .resolveFocusActivityId,
    ...jest.requireActual('@/features/maps/lib/mapStatusLine'),
    mapDataLicenceEntries: jest.requireActual('@/features/maps/lib/mapSourceCredits')
      .mapDataLicenceEntries,
  });
  const period = () => ({
    DEFAULT_MAP_PERIOD: 'all',
    getPeriodStart: () => new Date('2026-01-01'),
    PERIOD_OPTIONS: [{ id: 'all', labelKey: 'all' }],
    mapRangeDates: jest.requireActual('@/features/maps/lib/mapPeriod').mapRangeDates,
  });
  const realChips = () => ({
    periodSelectLabelKey: jest.requireActual('@/features/maps/lib/mapPeriod').periodSelectLabelKey,
    sportFamilyRowOrder: jest.requireActual('@/features/maps/lib/sportFamilyRowOrder')
      .sportFamilyRowOrder,
  });
  return switched('@/features/maps', {
    attribution: () => ({
      ...focus(),
      ...period(),
      ...jest.requireActual('@/features/maps/lib/filterSheet'),
      ...realChips(),
      MapNameSearch: () => null,
      RegionalMapView: CreditingMap,
      SyncProgressBanner: () => null,
      useEngineMapActivities: emptyRead,
      useHeatmapPreference: heatmapPreference,
    }),
    bottomPills: () => ({
      ...focus(),
      ATTRIBUTION_CLEARANCE: jest.requireActual('@/features/maps/components/AttributionOverlay')
        .ATTRIBUTION_CLEARANCE,
      AttributionOverlay: jest.requireActual('@/features/maps/components/AttributionOverlay')
        .AttributionOverlay,
      ...period(),
      ...jest.requireActual('@/features/maps/lib/filterSheet'),
      ...realChips(),
      MapNameSearch: () => null,
      RegionalMapView: TerrainlessMap,
      SyncProgressBanner: () => null,
      useEngineMapActivities: emptyRead,
      useHeatmapPreference: heatmapPreference,
    }),
    filterSheetReach: () => ({
      ...focus(),
      ATTRIBUTION_CLEARANCE: 0,
      AttributionOverlay: () => null,
      ...period(),
      ...jest.requireActual('@/features/maps/lib/filterSheet'),
      MapEmptyState: () => null,
      MapNameSearch: SearchWithResults,
      periodSelectLabelKey: () => 'all',
      RegionalMapView: () => null,
      sportFamilyRowOrder: (chips: unknown[]) => chips,
      SyncProgressBanner: () => null,
      useEngineMapActivities: () => ({
        keptCount: 2,
        keptBounds: null,
        results: [{ id: 'a1' }, { id: 'a2' }],
        availableTypes: [],
        categoryCounts: [],
        totalCount: 2,
        unmapped: { withoutGps: 0, downloading: 0 },
      }),
      useHeatmapPreference: heatmapPreference,
    }),
    librarySummary: () => ({
      resolveFocusActivityId: jest.requireActual('@/features/maps/lib/linkedFocus')
        .resolveFocusActivityId,
      ...jest.requireActual('@/features/maps/lib/filterSheet'),
      ...jest.requireActual('@/features/maps/lib/mapPeriod'),
      ...jest.requireActual('@/features/maps/lib/sportFamilyRowOrder'),
      ...jest.requireActual('@/features/maps/lib/mapStatusLine'),
      ATTRIBUTION_CLEARANCE: 26,
      AttributionOverlay: () => null,
      getPeriodStart: (chosen: 'all') =>
        (
          jest.requireActual('@/features/maps/lib/mapPeriod')
            .getPeriodStart as typeof getPeriodStart
        )(chosen, mockPinnedNow),
      groupTypesByCategory: twoCategories,
      MapEmptyState: jest.requireActual('@/features/maps/components/MapEmptyState').MapEmptyState,
      MapNameSearch: SearchWithAccessory,
      RegionalMapView: (props: unknown) => {
        const { View } = require('react-native');
        mockMapView(props);
        return <View testID="regional-map" />;
      },
      SyncProgressBanner: () => null,
      useEngineMapActivities: engineRead,
      useHeatmapPreference: heatmapPreference,
    }),
    routeMatching: () => ({
      ...focus(),
      ...jest.requireActual('@/features/maps/lib/filterSheet'),
      ATTRIBUTION_CLEARANCE: 26,
      AttributionOverlay: () => null,
      DEFAULT_MAP_PERIOD: 'all',
      getPeriodStart: () => new Date('2026-01-01'),
      groupTypesByCategory: twoCategories,
      MapNameSearch: () => null,
      PERIOD_OPTIONS: [{ id: 'all', labelKey: 'all' }],
      ...realChips(),
      RegionalMapView: (props: unknown) => mockMapView(props),
      SyncProgressBanner: () => null,
      useEngineMapActivities: engineRead,
      useHeatmapPreference: heatmapPreference,
    }),
  });
}

function sharedApp(): Module {
  const metricAndTheme = () => ({
    useMetricSystem: () => true,
    useTheme: () => ({ isDark: mapScreenState.appDark, colors: {} }),
  });
  return switched('@/shared/app', {
    ...each(['attribution', 'bottomPills', 'filterSheetReach', 'librarySummary'], metricAndTheme),
    firstVisit: () => ({
      ...jest.requireActual('@/shared/app'),
      useTheme: () => ({ isDark: false, colors: {} }),
      useMetricSystem: () => true,
    }),
    routeMatching: () => ({ useMetricSystem: () => true, useTheme: () => ({ isDark: false }) }),
  });
}

function sharedUi(): Module {
  const boundary = ({ children }: { children: React.ReactNode }) => children;
  const labelled = () =>
    function LabelledButton({ label }: { label: string }) {
      const { Text } = require('react-native');
      return <Text>{label}</Text>;
    };
  const common = () => ({
    SelectButton: () => null,
    Button: labelled(),
    ComponentErrorBoundary: boundary,
    ScreenErrorBoundary: boundary,
    ErrorState: jest.requireActual('@/shared/ui/ErrorState').ErrorState,
    useBottomClearance: jest.requireActual('@/shared/ui/tabBarClearance').useBottomClearance,
    Shimmer: () => null,
    PressTarget: require('react-native').Pressable,
    TextLink: jest.requireActual('@/shared/ui/TextLink').TextLink,
  });
  return switched('@/shared/ui', {
    ...each(['attribution', 'bottomPills'], common),
    filterSheetReach: () => ({
      SelectButton: () => null,
      Button: labelled(),
      ComponentErrorBoundary: boundary,
      ErrorState: () => null,
      useBottomClearance: jest.requireActual('@/shared/ui/tabBarClearance').useBottomClearance,
      Shimmer: () => null,
      PressTarget: require('react-native').Pressable,
      TextLink: () => null,
    }),
    librarySummary: () => {
      const { Text } = require('react-native');
      return {
        ...common(),
        Button: ({ label, onPress }: { label: string; onPress?: () => void }) => (
          <Text onPress={onPress}>{label}</Text>
        ),
        SelectButton: jest.requireActual('@/shared/ui/SelectButton').SelectButton,
      };
    },
    routeMatching: () => ({
      ...common(),
      ErrorState: () => null,
      useBottomClearance: () => 0,
      useScrollEndInset: () => 0,
    }),
  });
}

/** The map page's web view, counting its mounts and recording each page it is handed. */
const FirstVisitWebView = React.forwardRef(function FirstVisitWebView(
  props: { source: { html: string } },
  ref: React.Ref<unknown>
) {
  const { View } = require('react-native');
  React.useEffect(() => {
    mapScreenState.pageMounts++;
  }, []);
  const pages = mapScreenState.pageHtml;
  if (pages[pages.length - 1] !== props.source.html) pages.push(props.source.html);
  React.useImperativeHandle(ref, () => ({
    injectJavaScript: () => {},
    reload: () => {},
    stopLoading: () => {},
  }));
  return <View testID="map-page" />;
});

const STAND_INS: Record<string, () => Module> = {
  '@/features/maps': maps,
  '@/shared/app': sharedApp,
  '@/shared/ui': sharedUi,
  '@/shared/app/useTheme': () =>
    switched('@/shared/app/useTheme', {
      // The credit line reads the theme from its own module, not the shared barrel.
      attribution: () => ({
        ...jest.requireActual('@/shared/app/useTheme'),
        useTheme: () => ({ isDark: mapScreenState.appDark, colors: {} }),
      }),
    }),
  '@/shared/debug/renderTimer': () =>
    switched('@/shared/debug/renderTimer', {
      ...each(
        ['attribution', 'bottomPills', 'filterSheetReach', 'librarySummary', 'routeMatching'],
        () => ({ logScreenRender: (name: string) => mockLogScreenRender(name) })
      ),
    }),
  '@/shared/app/navigation': () =>
    switched('@/shared/app/navigation', {
      bottomPills: () => ({ tapTo: jest.fn() }),
      librarySummary: () => ({
        navigateTo: (path: string) => mockNavigateTo(path),
        navigateTab: (path: string) => mockNavigateTo(path),
      }),
    }),
  '@/shared/app/historyRange': () =>
    switched('@/shared/app/historyRange', {
      librarySummary: () => ({
        ...jest.requireActual('@/shared/app/historyRange'),
        openHistoryRange: () => mockOpenHistoryRange(),
      }),
    }),
  '@/features/routes': () =>
    switched('@/features/routes', {
      routeMatching: () => ({
        useRouteSettings: (select: (s: { settings: { enabled: boolean } }) => unknown) =>
          select({ settings: { enabled: mapScreenState.routeMatchingEnabled } }),
      }),
    }),
  '@/shared/app/AuthStore': () =>
    switched('@/shared/app/AuthStore', {
      routeMatching: () => ({
        useAuthStore: (select: (state: { isAuthenticated: boolean }) => boolean) =>
          select({ isAuthenticated: true }),
      }),
    }),
  '@/shared/app/SyncDateRangeStore': () =>
    switched('@/shared/app/SyncDateRangeStore', {
      routeMatching: () => ({ useSyncDateRange: () => null }),
    }),
  // Only the real map page draws a web view, so the counting one stands in for every block.
  'react-native-webview': () => ({ WebView: FirstVisitWebView }),
  '@/features/settings/stores/MapPreferencesContext': () =>
    switched('@/features/settings/stores/MapPreferencesContext', {
      firstVisit: () => ({
        useMapPreferences: () => ({
          preferences: { defaultStyle: 'light' },
          getStyleForActivity: () => 'light',
          getTerrain3DMode: () => 'off',
          getGlobalMapStyle: () => 'light',
          setGlobalMapStyle: () => {},
        }),
      }),
    }),
  '@/features/maps/hooks/useEngineMapActivities': () =>
    switched('@/features/maps/hooks/useEngineMapActivities', {
      firstVisit: () => ({
        useEngineMapActivities: () => ({
          ...emptyRead(),
          routeCount: 0,
          routeLines: null,
          sectionCount: 0,
          sections: [],
          sectionsGeoJSON: null,
          emptyReason: null,
          isError: false,
          error: null,
          refetch: () => {},
        }),
      }),
    }),
};

/** The factory for one module the Map tab's suite stands in for. */
export function mapScreenModule(path: string): Module {
  const build = STAND_INS[path];
  if (!build) throw new Error(`no Map tab stand-in for ${path}`);
  return build();
}

/** The real `react-i18next`, its `t` answering as the current block's suite did. */
export function i18nMock(): Module {
  const withValues = require('./i18nMock').keysWithValues().useTranslation;
  return {
    ...jest.requireActual('react-i18next'),
    useTranslation: () => {
      switch (mapScreenState.screen) {
        case 'firstVisit':
          return withValues();
        case 'librarySummary':
        case 'routeMatching':
          return { t: mockTranslate };
        default:
          return { t: (key: string) => key };
      }
    },
  };
}

/**
 * The real `expo-router` with a tab that answers focus from `mapScreenState`. Every block but
 * route matching is on the map's own segments; the pathname and params follow the block.
 */
export function expoRouterMock(): Module {
  const realRouter = jest.requireActual('expo-router');
  const { useSyncExternalStore } = jest.requireActual('react');
  return {
    ...jest.requireActual('expo-router'),
    useRouter: () => ({ push: jest.fn() }),
    useIsFocused: () => useSyncExternalStore(subscribeFocus, () => mapScreenState.focused),
    useSegments: () =>
      mapScreenState.screen === 'routeMatching' ? realRouter.useSegments() : ['(tabs)', 'map'],
    usePathname: () => {
      const focusedPath = useSyncExternalStore(subscribeFocus, () =>
        mapScreenState.focused ? '/map' : '/fitness'
      );
      switch (mapScreenState.screen) {
        case 'bottomPills':
        case 'filterSheetReach':
          return '/map';
        case 'firstVisit':
          return focusedPath;
        default:
          return realRouter.usePathname();
      }
    },
    useLocalSearchParams: () => {
      switch (mapScreenState.screen) {
        case 'filterSheetReach':
        case 'firstVisit':
          return {};
        case 'routeMatching':
          return mapScreenState.params;
        default:
          return realRouter.useLocalSearchParams();
      }
    },
  };
}

/**
 * The real package. The pill and filter-sheet blocks sit above a 34 point home indicator; every
 * other block reads the shared setup's default, the package's own Jest mock.
 */
export function safeAreaMock(): Module {
  const realSafeArea = jest.requireActual('react-native-safe-area-context');
  const setupDefault = require('react-native-safe-area-context/jest/mock').default as Module;
  const overHomeIndicator = () =>
    mapScreenState.screen === 'bottomPills' || mapScreenState.screen === 'filterSheetReach';
  const safeArea = { ...jest.requireActual('react-native-safe-area-context') };
  for (const key of Reflect.ownKeys(setupDefault)) {
    Object.defineProperty(safeArea, key, {
      enumerable: true,
      configurable: true,
      get: () => (overHomeIndicator() ? realSafeArea[key] : setupDefault[key]),
    });
  }
  Object.defineProperty(safeArea, 'useSafeAreaInsets', {
    enumerable: true,
    configurable: true,
    get: () =>
      overHomeIndicator()
        ? () => ({ top: 0, bottom: 34, left: 0, right: 0 })
        : setupDefault.useSafeAreaInsets,
  });
  return safeArea;
}

/** The real package, with location refused on the first visit. */
export function expoLocationMock(): Module {
  const realLocation = jest.requireActual('expo-location');
  const denied = { status: 'denied' };
  const firstVisit = () => mapScreenState.screen === 'firstVisit';
  return {
    ...jest.requireActual('expo-location'),
    requestForegroundPermissionsAsync: (...args: unknown[]) =>
      firstVisit()
        ? Promise.resolve(denied)
        : realLocation.requestForegroundPermissionsAsync(...args),
    getForegroundPermissionsAsync: (...args: unknown[]) =>
      firstVisit() ? Promise.resolve(denied) : realLocation.getForegroundPermissionsAsync(...args),
    getCurrentPositionAsync: (...args: unknown[]) =>
      firstVisit() ? undefined : realLocation.getCurrentPositionAsync(...args),
    get Accuracy() {
      return firstVisit() ? { Balanced: 3 } : realLocation.Accuracy;
    },
  };
}
