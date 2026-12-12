import { renderHook, act } from '@testing-library/react-native';
import { useMapHandlers } from '@/features/maps/hooks/useMapHandlers';
import { useUnderPoint } from '@/features/maps/hooks/useUnderPoint';
import { useMapSelection } from '@/features/maps/hooks/useMapSelection';
import type { MapSelection } from '@/features/maps/lib/mapSelection';
import {
  buildRegionalLayers,
  buildRegionalSources,
  CLUSTER_SOURCE_ID,
  CLUSTER_CIRCLE_LAYER_ID,
  SECTIONS_LINE_LAYER_ID,
  ROUTES_LINE_LAYER_ID,
  UNCLUSTERED_POINT_LAYER_ID,
} from '@/features/maps/lib/regionalMapLayerSpecs';
import type { UnderPointInput } from '@/features/maps';
import { mapPalette } from '@/theme';
import { FfiUnderPointKind, maps } from '@/__tests__/__shared__/veloqrsStub';
import type { SheetResult } from '@/shared/app/sheetRequest';
import React from 'react';
import { planClusterZoom } from '@/features/maps/lib/clusterZoom';
import type { MapSurfaceRef, MapFeatureHit } from '@/features/maps/components/MapSurface';
import type { ActivityBoundsItem } from '@/types';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { useSectionChooser } from '@/features/maps/hooks/useSectionChooser';
import type { MapSection } from '@/features/maps/hooks/useEngineMapActivities';
import { useSheetRequest } from '@/shared/app/sheetRequest';
import { answerSheet } from '@/__tests__/__shared__/answerSheet';

jest.mock('@/shared/native/engine', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/engine', [
    () => ({ isEngineReady: () => true, getEngine: () => null }),
    () => ({
      isEngineReady: () => true,
      getEngine: () => mockEngine,
    }),
    () => ({
      isEngineReady: () => true,
      getEngine: () => ({ getGpsTrack: (id: string) => mockGetGpsTrack(id) }),
    }),
  ])
);

jest.mock('expo-location', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('expo-location', [
    () => ({
      ...jest.requireActual('expo-location'),
      Accuracy: { Balanced: 3 },
    }),
    () => ({
      ...jest.requireActual('expo-location'),
      getForegroundPermissionsAsync: jest.fn(),
      requestForegroundPermissionsAsync: jest.fn(),
      getCurrentPositionAsync: jest.fn(),
      Accuracy: { Balanced: 3 },
    }),
  ])
);

jest.mock('@/shared/app/navigation', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/navigation', [
    () => ({
      navigateTo: (...a: unknown[]) => mockNavigate(...a),
      goBack: jest.fn(),
    }),
    () => jest.requireActual('@/shared/app/navigation'),
  ])
);

jest.mock('@/shared/app/sheetRequest', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/sheetRequest', [
    () => ({
      useSheetOpener: () => (route: string, input: UnderPointInput) =>
        new Promise((settle) => {
          opened.push({ route, input, settle: settle as OpenedSheet['settle'] });
        }),
    }),
    () => jest.requireActual('@/shared/app/sheetRequest'),
  ])
);

jest.mock('expo-router', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('expo-router', [
    () => jest.requireActual('expo-router'),
    () => ({
      ...jest.requireActual('expo-router'),
      router: { push: (...a: unknown[]) => mockPush(...a), canGoBack: () => true, back: jest.fn() },
      useLocalSearchParams: () => mockParams,
    }),
  ])
);

const mockNavigate = jest.fn();

interface OpenedSheet {
  route: string;
  input: UnderPointInput;
  settle: (result: SheetResult<string>) => void;
}

const opened: OpenedSheet[] = [];

const activity = (id: string) => ({
  id,
  name: `Ride ${id}`,
  sportType: 'Ride',
  date: 1_700_000_000,
  distance: 20_000,
  duration: 3600,
  nearestM: 4,
});

const ANSWER = {
  total: 3,
  truncated: false,
  traceCap: 20,
  groups: [
    {
      kind: FfiUnderPointKind.Route,
      id: 'loop-1',
      name: 'Lake loop',
      count: 2,
      sportTypes: [],
      distanceM: 0,
      passes: 0,
      activities: [activity('a'), activity('b')],
    },
    {
      kind: FfiUnderPointKind.Section,
      id: 'climb-1',
      name: 'Lake climb',
      count: 2,
      sportTypes: [],
      distanceM: 0,
      passes: 0,
      activities: [activity('a'), activity('c')],
    },
    {
      kind: FfiUnderPointKind.NoRoute,
      count: 1,
      sportTypes: [],
      distanceM: 0,
      passes: 0,
      activities: [activity('c')],
    },
  ],
};

const EMPTY_ANSWER = { total: 0, truncated: false, traceCap: 0, groups: [] };

const TAP: [number, number] = [6.6321, 46.5197];

async function mount({
  zoom = 14,
  heatmapShown = true,
  initial = null,
}: { zoom?: number; heatmapShown?: boolean; initial?: MapSelection | null } = {}) {
  const setSpider = jest.fn();
  const rendered = await renderHook(() => {
    const underPoint = useUnderPoint();
    const held = useMapSelection(initial);
    const handlers = useMapHandlers({
      activities: [],
      selected: held.selected,
      select: held.select,
      dropSelection: held.dropSelection,
      chooseSection: jest.fn(),
      setSpider,
      heatmapShown,
      lookUpUnderPoint: underPoint.lookUp,
      currentZoomRef: { current: zoom },
      currentCenterRef: { current: [6.6, 46.5] },
      surfaceRef: { current: null },
      currentZoomLevel: { current: zoom },
      bearingAnim: { setValue: jest.fn() },
    } as never);
    return { handlers, traceUrl: underPoint.traceUrl, selection: held.selection };
  });
  const press = (feature: unknown = null) =>
    act(async () => {
      rendered.result.current.handlers.handleSurfacePress({
        coordinate: TAP,
        point: [0, 0],
        feature,
        features: [],
      } as never);
    });
  return { rendered, press, setSpider };
}

function surface(overrides: Partial<MapSurfaceRef>): MapSurfaceRef {
  return {
    fitBounds: jest.fn(),
    setCamera: jest.fn(),
    resetOrientation: jest.fn(),
    queryFeatures: jest.fn(async () => []),
    queryViewportFeatures: jest.fn(async () => []),
    getClusterLeaves: jest.fn(async () => []),
    getClusterExpansionZoom: jest.fn(async () => null),
    projectPoints: jest.fn(async () => []),
    ...overrides,
  } as unknown as MapSurfaceRef;
}

const OVERVIEW = { top: 120, right: 40, bottom: 200, left: 40 };

async function mountHandlers(surfaceRef: MapSurfaceRef) {
  const setSpider = jest.fn();
  const rendered = await renderHook(() =>
    useMapHandlers({
      activities: [],
      selected: null,
      select: jest.fn(),
      dropSelection: jest.fn(),
      chooseSection: jest.fn(),
      showActivities: true,
      setShowActivities: jest.fn(),
      showSections: true,
      setShowSections: jest.fn(),
      showRoutes: true,
      setShowRoutes: jest.fn(),
      userLocation: null,
      setUserLocation: jest.fn(),
      setLocationLoading: jest.fn(),
      currentZoomRef: { current: 8 },
      currentCenterRef: { current: [7, 46] },
      surfaceRef: { current: surfaceRef } as React.RefObject<MapSurfaceRef | null>,
      bearingAnim: { setValue: jest.fn() } as never,
      currentZoomLevel: { current: 8 },
      markUserInteracted: jest.fn(),
      setSpider,
      overviewPadding: OVERVIEW,
    } as never)
  );
  return { rendered, setSpider };
}

const clusterTap = {
  coordinate: [7.1, 46.2] as [number, number],
  point: [100, 200] as [number, number],
  feature: {
    layerId: CLUSTER_CIRCLE_LAYER_ID,
    properties: { cluster_id: 42, point_count: 9 },
    geometry: { type: 'Point', coordinates: [7.1, 46.2] },
  },
};

async function mountUseMapHandlersEmptyTerrainTap(initial: MapSelection | null) {
  const chooseSection = jest.fn();
  const setSpider = jest.fn();
  const rendered = await renderHook(() => {
    const held = useMapSelection(initial);
    const handlers = useMapHandlers({
      activities: [],
      selected: held.selected,
      select: held.select,
      dropSelection: held.dropSelection,
      chooseSection,
      setSpider,
      currentZoomRef: { current: 14 },
      currentCenterRef: { current: [6.6, 46.5] },
      surfaceRef: { current: null },
      currentZoomLevel: { current: 14 },
      bearingAnim: { setValue: jest.fn() },
    } as never);
    return { ...handlers, selection: held.selection };
  });
  return { rendered, chooseSection, setSpider };
}

const ACTIVITY: MapSelection = {
  kind: 'activity',
  selected: {
    activity: { id: 'a1' } as never,
    mapData: null,
    isLoading: false,
  },
};

const ACTIVITYUseMapHandlersRouteLineTap: MapSelection = {
  kind: 'activity',
  selected: { activity: { id: 'a1' } as never, mapData: null, isLoading: false },
};

async function mountUseMapHandlersRouteLineTap() {
  const chooseSection = jest.fn();
  const setSpider = jest.fn();
  const rendered = await renderHook(() => {
    const held = useMapSelection(ACTIVITYUseMapHandlersRouteLineTap);
    const handlers = useMapHandlers({
      activities: [],
      selected: held.selected,
      select: held.select,
      dropSelection: held.dropSelection,
      chooseSection,
      setSpider,
      currentZoomRef: { current: 14 },
      currentCenterRef: { current: [6.6, 46.5] },
      surfaceRef: { current: null },
      currentZoomLevel: { current: 14 },
      bearingAnim: { setValue: jest.fn() },
    } as never);
    return { ...handlers, selection: held.selection };
  });
  return { rendered, chooseSection };
}

const hit = (layerId: string, id: string) => ({
  layerId,
  id: null,
  properties: { id },
  geometry: null,
});

async function press(
  rendered: Awaited<ReturnType<typeof mountUseMapHandlersRouteLineTap>>['rendered'],
  feature: ReturnType<typeof hit> | undefined
) {
  await act(async () => {
    await rendered.result.current.handleSurfacePress({
      coordinate: [6.6, 46.5],
      point: [0, 0],
      feature,
      features: feature ? [feature] : [],
    } as never);
  });
}

const mockUnexpectedCalls: string[] = [];

const mockEngine = new Proxy({ getActivityCount: jest.fn(() => 2000) } as Record<string, unknown>, {
  get: (target, name: string) =>
    name in target
      ? target[name]
      : () => {
          // Recording the camera is a settings write; anything else is a read.
          if (!name.startsWith('set')) mockUnexpectedCalls.push(name);
        },
});

function library(count: number): ActivityBoundsItem[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `a${i}`,
    bounds: [
      [46.5, 6.6],
      [46.51, 6.61],
    ],
    type: 'Ride' as ActivityBoundsItem['type'],
    name: `a${i}`,
    date: Date.UTC(2026, 8, 1, 6, 0, 0) / 1000,
    distance: 30_000,
    duration: 3_600,
    startPoint: [46.5, 6.6],
  }));
}

async function settle(count: number, zooms: number[]) {
  const rendered = await renderHook(() =>
    useMapHandlers({
      activities: library(count),
      selected: null,
      select: jest.fn(),
      dropSelection: jest.fn(),
      chooseSection: jest.fn(),
      showActivities: true,
      setShowActivities: jest.fn(),
      showSections: true,
      setShowSections: jest.fn(),
      showRoutes: true,
      setShowRoutes: jest.fn(),
      userLocation: null,
      setUserLocation: jest.fn(),
      setLocationLoading: jest.fn(),
      currentZoomRef: { current: zooms[0] },
      currentCenterRef: { current: [6.6, 46.5] },
      surfaceRef: { current: null } as React.RefObject<MapSurfaceRef | null>,
      bearingAnim: { setValue: jest.fn() } as never,
      currentZoomLevel: { current: zooms[0] },
      markUserInteracted: jest.fn(),
      setSpider: jest.fn(),
    } as never)
  );
  for (const zoom of zooms) {
    await act(() => {
      rendered.result.current.handleRegionDidChange({
        zoom,
        center: [6.6 + zoom / 100, 46.5],
        bounds: { sw: [6.5, 46.4], ne: [6.7, 46.6] },
      } as never);
      jest.runAllTimers();
    });
  }
}

const mockGetGpsTrack = jest.fn((_id: string) => '');

function ride(id: string, start: [number, number] = [46.5, 6.6]): ActivityBoundsItem {
  return {
    id,
    bounds: [
      [46.5, 6.6],
      [46.59, 6.73],
    ],
    type: 'Ride' as ActivityBoundsItem['type'],
    name: id,
    date: Date.UTC(2026, 8, 1, 6, 0, 0) / 1000,
    distance: 30_000,
    duration: 3_600,
    startPoint: start,
  };
}

function surfaceUseMapHandlersStartDotTap(): MapSurfaceRef {
  return {
    fitBounds: jest.fn(),
    setCamera: jest.fn(),
    resetOrientation: jest.fn(),
    queryFeatures: jest.fn(async () => []),
    queryViewportFeatures: jest.fn(async () => []),
    getClusterLeaves: jest.fn(async () => []),
    getClusterExpansionZoom: jest.fn(async () => null),
    projectPoints: jest.fn(async () => []),
  } as unknown as MapSurfaceRef;
}

async function mountHandlersUseMapHandlersStartDotTap(activities: ActivityBoundsItem[], zoom = 14) {
  const setSpider = jest.fn();
  const rendered = await renderHook(() => {
    // The selection comes back as the next render's prop, as the map screen holds it.
    const held = useMapSelection();
    const handlers = useMapHandlers({
      activities,
      selected: held.selected,
      select: held.select,
      dropSelection: held.dropSelection,
      chooseSection: jest.fn(),
      showActivities: true,
      setShowActivities: jest.fn(),
      showSections: true,
      setShowSections: jest.fn(),
      showRoutes: true,
      setShowRoutes: jest.fn(),
      userLocation: null,
      setUserLocation: jest.fn(),
      setLocationLoading: jest.fn(),
      currentZoomRef: { current: zoom },
      currentCenterRef: { current: [6.6, 46.5] },
      surfaceRef: {
        current: surfaceUseMapHandlersStartDotTap(),
      } as React.RefObject<MapSurfaceRef | null>,
      bearingAnim: { setValue: jest.fn() } as never,
      currentZoomLevel: { current: zoom },
      markUserInteracted: jest.fn(),
      setSpider,
    } as never);
    return { ...handlers, selection: held.selection };
  });
  mounted.push(rendered);
  return { rendered, setSpider };
}

function openedPopup(
  rendered: Awaited<ReturnType<typeof mountHandlersUseMapHandlersStartDotTap>>['rendered']
) {
  const { selection } = rendered.result.current;
  return selection?.kind === 'activity' ? selection.selected : null;
}

const mounted: { unmount: () => void }[] = [];

function startHit(id: string, lngLat: [number, number]): MapFeatureHit {
  return {
    layerId: UNCLUSTERED_POINT_LAYER_ID,
    id: null,
    properties: { id, color: '#3B82F6' },
    geometry: { type: 'Point', coordinates: lngLat },
  };
}

function pressUseMapHandlersStartDotTap(hits: MapFeatureHit[]) {
  return { coordinate: [6.6, 46.5], point: [100, 200], feature: hits[0], features: hits };
}

const ventoux: ActivityBoundsItem = {
  id: 'a-ventoux',
  bounds: [
    [44.1, 5.2],
    [44.2, 5.3],
  ],
  type: 'Ride',
  name: 'Mont Ventoux',
  date: Date.UTC(2026, 3, 10, 8, 0, 0) / 1000,
  distance: 60_000,
  duration: 12_000,
};

async function mountUseMapHandlers(surface: Partial<MapSurfaceRef>) {
  const ref = { fitBounds: jest.fn(), setCamera: jest.fn(), ...surface } as MapSurfaceRef;
  const rendered = await renderHook(() => {
    const held = useMapSelection();
    const handlers = useMapHandlers({
      activities: [ventoux],
      selected: held.selected,
      select: held.select,
      dropSelection: held.dropSelection,
      chooseSection: jest.fn(),
      showActivities: true,
      setShowActivities: jest.fn(),
      showSections: true,
      setShowSections: jest.fn(),
      showRoutes: true,
      setShowRoutes: jest.fn(),
      userLocation: null,
      setUserLocation: jest.fn(),
      setLocationLoading: jest.fn(),
      currentZoomRef: { current: 8 },
      currentCenterRef: { current: [7, 46] },
      surfaceRef: { current: ref } as React.RefObject<MapSurfaceRef | null>,
      bearingAnim: { setValue: jest.fn() } as never,
      currentZoomLevel: { current: 8 },
      markUserInteracted: jest.fn(),
      setSpider: jest.fn(),
      fitPadding: FIT_PADDING,
    } as never);
    return { ...handlers, selection: held.selection };
  });
  return { rendered, ref };
}

const FIT_PADDING = { top: 150, right: 48, bottom: 420, left: 48 };

const mockPush = jest.fn();

const mockParams: { request?: string } = {};

const SECTIONS: MapSection[] = [
  { id: 'ridge', name: 'Ridge Road', distanceMeters: 1200, visitCount: 2 },
  { id: 'canal', name: 'Canal Path', distanceMeters: 850, visitCount: 3 },
  { id: 'quay', name: 'Quay Loop', distanceMeters: 400, visitCount: 1 },
];

async function mountSectionOverlapChooser() {
  const select = jest.fn();
  const rendered = await renderHook(() => {
    const chooseSection = useSectionChooser(SECTIONS, (sectionId) =>
      select({ kind: 'section', sectionId })
    );
    return useMapHandlers({
      activities: [],
      selected: null,
      select,
      dropSelection: jest.fn(),
      chooseSection,
      setSpider: jest.fn(),
      currentZoomRef: { current: 14 },
      currentCenterRef: { current: [6.6, 46.5] },
      surfaceRef: { current: null },
      currentZoomLevel: { current: 14 },
      bearingAnim: { setValue: jest.fn() },
    } as never);
  });
  return { rendered, select };
}

const hitUseMapHandlers = (id: string) => ({
  layerId: SECTIONS_LINE_LAYER_ID,
  id: null,
  properties: { id },
  geometry: null,
});

async function tap(
  rendered: Awaited<ReturnType<typeof mountSectionOverlapChooser>>['rendered'],
  ids: string[]
) {
  await act(async () => {
    await rendered.result.current.handleSurfacePress({
      coordinate: [6.6, 46.5],
      point: [0, 0],
      feature: hitUseMapHandlers(ids[0]!),
      features: ids.map(hitUseMapHandlers),
    } as never);
  });
}

const pushed = () => mockPush.mock.calls.map(([target]) => target);

afterAll(settleVariants);

describe('useMapHandlers', () => {
  beforeAll(() => {
    useVariant('@/shared/native/engine', 0);
    useVariant('expo-location', 0);
    useVariant('@/shared/app/navigation', 0);
    useVariant('@/shared/app/sheetRequest', 0);
    useVariant('expo-router', 0);
  });

  describe('heatmapTapLists', () => {
    beforeAll(() => {
      useVariant('@/shared/native/engine', 0);
      useVariant('expo-location', 0);
      useVariant('@/shared/app/navigation', 0);
      useVariant('@/shared/app/sheetRequest', 0);
    });

    /**
     * Scenario: the athlete taps the heatmap on the global map. The raster has no
     * features, so the press carries only the tap's coordinate.
     *
     * Expected behaviour: with the heatmap shown and the map at zoom 11 or more, the
     * engine is asked which activities pass under the tap and a sheet lists them
     * grouped by route and section; the group chosen there is the line drawn from the engine's
     * URL, and closing the sheet empties it. Below zoom 11, with the heatmap off or
     * with nothing under the tap, the tap only dismisses, as a tap on bare ground
     * does. A second tap before the first answers supersedes it.
     */

    beforeEach(() => {
      opened.length = 0;
      mockNavigate.mockClear();
      maps.getActivitiesUnderPoint.mockReset();
    });

    describe('a tap on the heatmap', () => {
      it('asks the engine for the activities under the tap and opens the sheet with the answer', async () => {
        maps.getActivitiesUnderPoint.mockResolvedValue(ANSWER);
        const { press, setSpider } = await mount();
        await press();
        expect(maps.getActivitiesUnderPoint).toHaveBeenCalledWith(46.5197, 6.6321, 14);
        expect(opened).toHaveLength(1);
        expect(opened[0]?.route).toBe('sheets/under-point');
        expect(opened[0]?.input).toMatchObject({
          total: 3,
          traceCap: 20,
          groups: ANSWER.groups,
        });
        expect(setSpider).toHaveBeenCalledWith(null);
      });

      it('asks at the whole zoom the camera has passed', async () => {
        maps.getActivitiesUnderPoint.mockResolvedValue(ANSWER);
        const { press } = await mount({ zoom: 12.8 });
        await press();
        expect(maps.getActivitiesUnderPoint).toHaveBeenCalledWith(46.5197, 6.6321, 12);
      });

      it.each([
        ['below zoom 11', { zoom: 10.9 }],
        ['with the heatmap off', { heatmapShown: false }],
      ])('only dismisses %s', async (_name, options) => {
        const { rendered, press, setSpider } = await mount({
          ...options,
          initial: { kind: 'section', sectionId: 'ridge' },
        });
        await press();
        expect(maps.getActivitiesUnderPoint).not.toHaveBeenCalled();
        expect(opened).toHaveLength(0);
        expect(rendered.result.current.selection).toBeNull();
        expect(setSpider).toHaveBeenCalledWith(null);
      });

      it('opens nothing when no activity is under the tap', async () => {
        maps.getActivitiesUnderPoint.mockResolvedValue(EMPTY_ANSWER);
        const { press, setSpider } = await mount();
        await press();
        expect(maps.getActivitiesUnderPoint).toHaveBeenCalledTimes(1);
        expect(opened).toHaveLength(0);
        expect(setSpider).toHaveBeenCalledWith(null);
      });

      it('opens nothing when the engine fails', async () => {
        maps.getActivitiesUnderPoint.mockRejectedValue(new Error('engine busy'));
        const { press } = await mount();
        await press();
        expect(opened).toHaveLength(0);
      });

      it('leaves a tap on a feature to that feature', async () => {
        const { press } = await mount();
        await press({ layerId: 'routes-line', id: null, properties: { id: 'r' }, geometry: null });
        expect(maps.getActivitiesUnderPoint).not.toHaveBeenCalled();
      });

      it('opens the sheet once, with the later answer, when the earlier one resolves last', async () => {
        let resolveFirst: (answer: typeof ANSWER) => void = () => {};
        const later = { ...ANSWER, total: 1, groups: [ANSWER.groups[1]!] };
        maps.getActivitiesUnderPoint
          .mockImplementationOnce(
            () =>
              new Promise((resolve) => {
                resolveFirst = resolve;
              })
          )
          .mockResolvedValueOnce(later);
        const { press } = await mount();
        await press();
        await press();
        await act(async () => resolveFirst(ANSWER));
        expect(opened).toHaveLength(1);
        expect(opened[0]?.input.total).toBe(1);
      });
    });

    describe('the group chosen in the sheet', () => {
      async function openSheet() {
        maps.getActivitiesUnderPoint.mockResolvedValue(ANSWER);
        const mounted = await mount();
        await mounted.press();
        return { ...mounted, sheet: opened[0]! };
      }

      vaultIt('draws no line until a group is chosen', async () => {
        const { rendered } = await openSheet();
        expect(rendered.result.current.traceUrl).toBeNull();
      });

      it('names the engine URL for the tap and the chosen route', async () => {
        const { rendered, sheet } = await openSheet();
        await act(async () => sheet.input.onGroup(ANSWER.groups[0]!));
        expect(rendered.result.current.traceUrl).toMatch(
          /veloq-geo\/under-point\/46519700_6632100_14_route_loop-1\?v=\d+$/
        );
      });

      it('names the engine URL for the tap and the chosen section', async () => {
        const { rendered, sheet } = await openSheet();
        await act(async () => sheet.input.onGroup(ANSWER.groups[1]!));
        expect(rendered.result.current.traceUrl).toMatch(
          /veloq-geo\/under-point\/46519700_6632100_14_section_climb-1\?v=\d+$/
        );
      });

      it('names the group of activities in no route with the underscore', async () => {
        const { rendered, sheet } = await openSheet();
        await act(async () => sheet.input.onGroup(ANSWER.groups[2]!));
        expect(rendered.result.current.traceUrl).toMatch(
          /veloq-geo\/under-point\/46519700_6632100_14__\?v=\d+$/
        );
      });

      it('moves the URL when the same group is drawn for a new tap', async () => {
        const { rendered, press, sheet } = await openSheet();
        await act(async () => sheet.input.onGroup(ANSWER.groups[0]!));
        const first = rendered.result.current.traceUrl;
        await act(async () => sheet.settle({ kind: 'cancelled' }));
        await press();
        await act(async () => opened[1]!.input.onGroup(ANSWER.groups[0]!));
        expect(rendered.result.current.traceUrl).not.toBeNull();
        expect(rendered.result.current.traceUrl).not.toBe(first);
      });

      it('empties the line when the sheet is dismissed', async () => {
        const { rendered, sheet } = await openSheet();
        await act(async () => sheet.input.onGroup(ANSWER.groups[0]!));
        await act(async () => sheet.settle({ kind: 'cancelled' }));
        expect(rendered.result.current.traceUrl).toBeNull();
        expect(mockNavigate).not.toHaveBeenCalled();
      });

      it('empties the line and opens the activity when a row is chosen', async () => {
        const { rendered, sheet } = await openSheet();
        await act(async () => sheet.input.onGroup(ANSWER.groups[0]!));
        await act(async () => sheet.settle({ kind: 'selected', value: 'b' }));
        expect(rendered.result.current.traceUrl).toBeNull();
        expect(mockNavigate).toHaveBeenCalledWith('/activity/b');
      });

      it('empties the line when the sheet asks for no group', async () => {
        const { rendered, sheet } = await openSheet();
        await act(async () => sheet.input.onGroup(ANSWER.groups[0]!));
        await act(async () => sheet.input.onGroup(null));
        expect(rendered.result.current.traceUrl).toBeNull();
      });
    });

    describe('the under-point source', () => {
      const empty: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };
      const sources = (underPointGeoJSON?: string) =>
        buildRegionalSources({
          markersGeoJSON: empty,
          sectionsGeoJSON: empty,
          routesGeoJSON: empty,
          userLocationGeoJSON: empty,
          routeGeoJSON: empty,
          spiderPointsGeoJSON: empty,
          spiderLinesGeoJSON: empty,
          heatmapEnabled: true,
          heatmapBase: 'light',
          ...(underPointGeoJSON ? { underPointGeoJSON } : {}),
        });

      vaultIt('stays declared with the empty collection when nothing is drawn', () => {
        expect(sources()['under-point']).toEqual({ kind: 'geojson', data: empty });
      });

      vaultIt('names the engine URL when a group is drawn', () => {
        expect(sources('https://page/veloq-geo/under-point/k?v=1')['under-point']).toEqual({
          kind: 'geojson',
          data: 'https://page/veloq-geo/under-point/k?v=1',
        });
      });

      vaultIt('is drawn by layers under the activity markers', () => {
        const layers = buildRegionalLayers({
          palette: mapPalette('light'),
          showActivities: true,
          showSections: true,
          showRoutes: false,
          showHeatmap: true,
          heatmapEnabled: true,
          hasSpider: false,
          hasUserLocation: false,
          hasRouteData: false,
          selectedActivityId: null,
          selectedSectionId: null,
          routeColor: '#ff0000',
        });
        const ids = layers.map((layer) => layer.id);
        const drawn = layers.filter((layer) => 'source' in layer && layer.source === 'under-point');
        expect(drawn.length).toBeGreaterThan(0);
        const firstMarker = ids.indexOf('cluster-circles');
        for (const layer of drawn) expect(ids.indexOf(layer.id)).toBeLessThan(firstMarker);
      });
    });
  });

  describe('useMapHandlers.clusterTap', () => {
    beforeAll(() => {
      useVariant('@/shared/native/engine', 0);
      useVariant('expo-location', 1);
      useVariant('@/shared/app/navigation', 1);
      useVariant('@/shared/app/sheetRequest', 1);
    });

    /**
     * Scenario: tapping a cluster on the global map did nothing. Every step of the
     * path can answer emptily and none of them says so: `getClusterLeaves` returns
     * `[]` on any page error, and the plan that followed was `stacked` with no
     * leaves, which the handler dropped.
     *
     * Expected behaviour: a tap always moves the camera. With no leaves to fit, the
     * handler asks supercluster for the zoom the cluster splits at and eases to the
     * cluster's own coordinates.
     */

    describe('planClusterZoom with no leaves', () => {
      it('asks for an expansion rather than a spider it has no legs for', () => {
        expect(planClusterZoom([], [7.1, 46.2])).toEqual({
          kind: 'expand',
          center: [7.1, 46.2],
        });
      });

      it('still spiders leaves that are stacked on one another', () => {
        const at = (lng: number, lat: number): GeoJSON.Feature => ({
          type: 'Feature',
          properties: {},
          geometry: { type: 'Point', coordinates: [lng, lat] },
        });

        expect(planClusterZoom([at(7.1, 46.2), at(7.10001, 46.2)], [7.1, 46.2])).toMatchObject({
          kind: 'stacked',
          leafCount: 2,
        });
      });
    });

    describe('handleSurfacePress on a cluster whose leaves never arrive', () => {
      it('eases to the split zoom rather than leaving the camera where it was', async () => {
        const ref = surface({
          getClusterLeaves: jest.fn(async () => []),
          getClusterExpansionZoom: jest.fn(async () => 11),
        });
        const { rendered } = await mountHandlers(ref);

        await act(async () => {
          rendered.result.current.handleSurfacePress(clusterTap as never);
        });

        expect(ref.getClusterExpansionZoom).toHaveBeenCalledWith(CLUSTER_SOURCE_ID, 42);
        expect(ref.setCamera).toHaveBeenCalledWith(
          expect.objectContaining({ center: [7.1, 46.2], zoom: 11 }),
          expect.any(Number)
        );
      });

      it('still centres on the cluster when even the split zoom is unknown', async () => {
        const ref = surface({
          getClusterLeaves: jest.fn(async () => []),
          getClusterExpansionZoom: jest.fn(async () => null),
        });
        const { rendered } = await mountHandlers(ref);

        await act(async () => {
          rendered.result.current.handleSurfacePress(clusterTap as never);
        });

        expect(ref.setCamera).toHaveBeenCalledWith(
          expect.objectContaining({ center: [7.1, 46.2] }),
          expect.any(Number)
        );
        expect((ref.setCamera as jest.Mock).mock.calls[0][0].zoom).toBeUndefined();
      });

      it('fits the leaves when they do arrive, and asks for no expansion zoom', async () => {
        const leaf = (lng: number, lat: number): GeoJSON.Feature => ({
          type: 'Feature',
          properties: {},
          geometry: { type: 'Point', coordinates: [lng, lat] },
        });
        const ref = surface({
          getClusterLeaves: jest.fn(async () => [leaf(7.0, 46.0), leaf(7.4, 46.4)]),
        });
        const { rendered } = await mountHandlers(ref);

        const wholeCluster = {
          ...clusterTap,
          feature: { ...clusterTap.feature, properties: { cluster_id: 42, point_count: 2 } },
        };
        await act(async () => {
          rendered.result.current.handleSurfacePress(wholeCluster as never);
        });

        expect(ref.fitBounds).toHaveBeenCalled();
        expect(ref.getClusterExpansionZoom).not.toHaveBeenCalled();
      });

      vaultIt('fits the leaves with the overview padding, clear of the sheet', async () => {
        const leaf = (lng: number, lat: number): GeoJSON.Feature => ({
          type: 'Feature',
          properties: {},
          geometry: { type: 'Point', coordinates: [lng, lat] },
        });
        const ref = surface({
          getClusterLeaves: jest.fn(async () => [leaf(7.0, 46.0), leaf(7.4, 46.4)]),
        });
        const { rendered } = await mountHandlers(ref);

        const wholeCluster = {
          ...clusterTap,
          feature: { ...clusterTap.feature, properties: { cluster_id: 42, point_count: 2 } },
        };
        await act(async () => {
          rendered.result.current.handleSurfacePress(wholeCluster as never);
        });

        expect(ref.fitBounds).toHaveBeenCalledWith(
          expect.any(Object),
          OVERVIEW,
          expect.any(Number)
        );
      });

      // Scenario: 500 points, the first 100 returned all on one spot.
      // Expected behaviour: the camera moves to the split zoom and no spider opens.
      it('moves the camera and opens no spider when the leaves are only the first of many', async () => {
        const pile: GeoJSON.Feature[] = Array.from({ length: 100 }, (_, i) => ({
          type: 'Feature',
          properties: { id: `p${i}` },
          geometry: { type: 'Point', coordinates: [7.1, 46.2] },
        }));
        const ref = surface({
          getClusterLeaves: jest.fn(async () => pile),
          getClusterExpansionZoom: jest.fn(async () => 9),
        });
        const { rendered, setSpider } = await mountHandlers(ref);
        const bigCluster = {
          ...clusterTap,
          feature: { ...clusterTap.feature, properties: { cluster_id: 42, point_count: 500 } },
        };

        await act(async () => {
          rendered.result.current.handleSurfacePress(bigCluster as never);
        });

        expect(ref.setCamera).toHaveBeenCalledWith(
          expect.objectContaining({ zoom: 9 }),
          expect.any(Number)
        );
        expect(setSpider).not.toHaveBeenCalled();
      });
    });
  });

  describe('useMapHandlers.emptyTerrainTap', () => {
    beforeAll(() => {
      useVariant('@/shared/native/engine', 0);
      useVariant('expo-location', 0);
      useVariant('@/shared/app/navigation', 1);
      useVariant('@/shared/app/sheetRequest', 1);
    });

    /**
     * Scenario: an activity or section popup is open and the athlete taps bare
     * ground, flat or tilted over terrain.
     *
     * Expected behaviour: the popup closes and any spider clears.
     */

    describe('a tap on bare terrain', () => {
      it('closes the section popup too, from the shared empty-space callback', async () => {
        const { rendered, setSpider } = await mountUseMapHandlersEmptyTerrainTap({
          kind: 'section',
          sectionId: 'ridge',
        });
        await act(() => rendered.result.current.handleEmptyPress());
        expect(rendered.result.current.selection).toBeNull();
        expect(setSpider).toHaveBeenCalledWith(null);
      });

      vaultIt('is what a surface press with no feature runs', async () => {
        const { rendered } = await mountUseMapHandlersEmptyTerrainTap(ACTIVITY);
        await act(async () => {
          rendered.result.current.handleSurfacePress({
            coordinate: [0, 0],
            point: [0, 0],
            feature: undefined,
            features: [],
          } as never);
        });
        expect(rendered.result.current.selection).toBeNull();
      });
    });

    describe('section taps', () => {
      const hit = (id: string) => ({
        layerId: SECTIONS_LINE_LAYER_ID,
        id: null,
        properties: { id },
        geometry: null,
      });

      it('opens the chooser for two distinct sections', async () => {
        const { rendered, chooseSection } = await mountUseMapHandlersEmptyTerrainTap(ACTIVITY);
        await act(async () => {
          await rendered.result.current.handleSurfacePress({
            coordinate: [6.6, 46.5],
            feature: hit('ridge'),
            features: [hit('ridge'), hit('canal'), hit('ridge')],
          } as never);
        });
        expect(chooseSection).toHaveBeenCalledWith(['ridge', 'canal'], [6.6, 46.5]);
        expect(rendered.result.current.selection).toBeNull();
      });

      it('opens the section directly when duplicate hits have one id', async () => {
        const { rendered, chooseSection } = await mountUseMapHandlersEmptyTerrainTap(ACTIVITY);
        await act(async () => {
          await rendered.result.current.handleSurfacePress({
            feature: hit('ridge'),
            features: [hit('ridge'), hit('ridge')],
          } as never);
        });
        expect(chooseSection).not.toHaveBeenCalled();
        expect(rendered.result.current.selection).toEqual({ kind: 'section', sectionId: 'ridge' });
      });
    });
  });

  describe('useMapHandlers.routeLineTap', () => {
    beforeAll(() => {
      useVariant('@/shared/native/engine', 0);
      useVariant('expo-location', 0);
      useVariant('@/shared/app/navigation', 1);
      useVariant('@/shared/app/sheetRequest', 1);
    });

    /**
     * Scenario: the routes layer is on and the athlete taps a route line, with an
     * activity popup open.
     *
     * Expected behaviour: the route is selected and its popup opens in place of
     * the activity's, rather than the tap reading as bare terrain. A section drawn
     * over the route keeps the tap, and a tap on bare terrain closes the route.
     */

    describe('a tap on a route line', () => {
      it('selects that route and closes the activity popup', async () => {
        const { rendered } = await mountUseMapHandlersRouteLineTap();
        await press(rendered, hit(ROUTES_LINE_LAYER_ID, 'loop-7'));
        expect(rendered.result.current.selection).toEqual({ kind: 'route', routeId: 'loop-7' });
      });

      it('does nothing to the selection when the line carries no id', async () => {
        const { rendered } = await mountUseMapHandlersRouteLineTap();
        await press(rendered, { ...hit(ROUTES_LINE_LAYER_ID, ''), properties: {} as never });
        expect(rendered.result.current.selection).toBe(ACTIVITYUseMapHandlersRouteLineTap);
      });
    });

    describe('a tap that wins over the route', () => {
      it('opens the section drawn over the route and closes the route', async () => {
        const { rendered } = await mountUseMapHandlersRouteLineTap();
        await press(rendered, hit(ROUTES_LINE_LAYER_ID, 'loop-7'));
        await press(rendered, hit(SECTIONS_LINE_LAYER_ID, 'ridge'));
        expect(rendered.result.current.selection).toEqual({ kind: 'section', sectionId: 'ridge' });
      });

      it('closes the route on bare terrain', async () => {
        const { rendered } = await mountUseMapHandlersRouteLineTap();
        await press(rendered, hit(ROUTES_LINE_LAYER_ID, 'loop-7'));
        await press(rendered, undefined);
        expect(rendered.result.current.selection).toBeNull();
      });
    });
  });

  describe('useMapHandlers.settledPan', () => {
    beforeAll(() => {
      useVariant('@/shared/native/engine', 1);
      useVariant('expo-location', 0);
      useVariant('@/shared/app/navigation', 1);
      useVariant('@/shared/app/sheetRequest', 1);
    });

    /**
     * Scenario: a settled pan or zoom on the regional map only records the camera.
     *
     * Expected behaviour: no engine read runs, however large the library.
     */

    describe('a settled region change', () => {
      beforeEach(() => {
        jest.useFakeTimers();
        mockUnexpectedCalls.length = 0;
      });
      afterEach(() => jest.useRealTimers());

      it('makes no engine read on a library of 2,000 activities', async () => {
        await settle(2000, [10, 10.5]);
        expect(mockUnexpectedCalls).toEqual([]);
      });

      it('makes no engine read when crossing zoom 11 on five activities', async () => {
        await settle(5, [10, 12, 10]);
        expect(mockUnexpectedCalls).toEqual([]);
      });
    });
  });

  describe('useMapHandlers.startDotTap', () => {
    beforeAll(() => {
      useVariant('@/shared/native/engine', 2);
      useVariant('expo-location', 1);
      useVariant('@/shared/app/navigation', 1);
      useVariant('@/shared/app/sheetRequest', 1);
    });

    /**
     * Scenario: from zoom 11 up the global map draws one dot per activity, at its
     * start point, from the clustered source. A tap on it has to reach the activity
     * wherever its bounds centre is, and thirty rides starting at one garage have
     * to fan out.
     *
     * Expected behaviour: a tap on the start dot opens its activity, wherever the
     * activity's bounds centre is, and starts stacked on one another open a spider
     * of every activity under the finger.
     */

    /** A loop whose bounds centre sits about 5 km north-east of where it starts. */

    /** The popup the held selection opens, or null when it holds no activity. */

    beforeEach(() => {
      jest.useFakeTimers();
      mockGetGpsTrack.mockReset().mockReturnValue('encoded');
    });

    afterEach(async () => {
      await act(() => {
        jest.runOnlyPendingTimers();
      });
      mounted.splice(0).forEach((r) => r.unmount());
      jest.useRealTimers();
    });

    /** A start dot as the page reports it: longitude first, with its id and colour. */

    describe('a tap on the start dot at trace zoom', () => {
      it('opens that activity, though its bounds centre is kilometres away', async () => {
        const a1 = ride('a1');
        const { rendered, setSpider } = await mountHandlersUseMapHandlersStartDotTap([a1]);

        await act(async () => {
          rendered.result.current.handleSurfacePress(
            pressUseMapHandlersStartDotTap([startHit('a1', [6.6, 46.5])]) as never
          );
        });

        expect(openedPopup(rendered)).toEqual(
          expect.objectContaining({ activity: a1, isLoading: false })
        );
        expect(setSpider).not.toHaveBeenCalledWith(
          expect.objectContaining({ leaves: expect.anything() })
        );
      });

      it('fans three starts at one garage out into a spider of all three', async () => {
        const rides = ['a1', 'a2', 'a3'].map((id) => ride(id));
        const { rendered, setSpider } = await mountHandlersUseMapHandlersStartDotTap(rides);

        await act(async () => {
          rendered.result.current.handleSurfacePress(
            pressUseMapHandlersStartDotTap([
              startHit('a1', [6.6, 46.5]),
              startHit('a2', [6.60001, 46.5]),
              startHit('a3', [6.6, 46.50001]),
            ]) as never
          );
        });

        expect(openedPopup(rendered)).toBeNull();
        expect(setSpider).toHaveBeenCalledTimes(1);
        const spider = setSpider.mock.calls[0][0];
        expect(spider.center).toEqual([6.6, 46.5]);
        expect(spider.leaves.map((leaf: GeoJSON.Feature) => leaf.properties?.id).sort()).toEqual([
          'a1',
          'a2',
          'a3',
        ]);
        // The spider draws each leaf in its own colour.
        expect(spider.leaves[0].properties.color).toBe('#3B82F6');
      });

      it('opens the one under the finger when a neighbour in the box is not stacked on it', async () => {
        const a1 = ride('a1');
        const a2 = ride('a2', [46.5, 6.6005]);
        const { rendered, setSpider } = await mountHandlersUseMapHandlersStartDotTap([a1, a2]);

        await act(async () => {
          rendered.result.current.handleSurfacePress(
            pressUseMapHandlersStartDotTap([
              startHit('a1', [6.6, 46.5]),
              startHit('a2', [6.6005, 46.5]),
            ]) as never
          );
        });

        expect(openedPopup(rendered)).toEqual(expect.objectContaining({ activity: a1 }));
        expect(setSpider).not.toHaveBeenCalledWith(
          expect.objectContaining({ leaves: expect.anything() })
        );
      });

      it('counts one activity reported twice across a tile edge as one', async () => {
        const a1 = ride('a1');
        const { rendered, setSpider } = await mountHandlersUseMapHandlersStartDotTap([a1]);

        await act(async () => {
          rendered.result.current.handleSurfacePress(
            pressUseMapHandlersStartDotTap([
              startHit('a1', [6.6, 46.5]),
              startHit('a1', [6.6, 46.5]),
            ]) as never
          );
        });

        expect(openedPopup(rendered)).toEqual(expect.objectContaining({ activity: a1 }));
        expect(setSpider).not.toHaveBeenCalledWith(
          expect.objectContaining({ leaves: expect.anything() })
        );
      });

      it('still opens the activity from a page that reports only the winning feature', async () => {
        const a1 = ride('a1');
        const { rendered } = await mountHandlersUseMapHandlersStartDotTap([a1]);
        const hit = startHit('a1', [6.6, 46.5]);

        await act(async () => {
          rendered.result.current.handleSurfacePress({
            coordinate: [6.6, 46.5],
            point: [100, 200],
            feature: hit,
          } as never);
        });

        expect(openedPopup(rendered)).toEqual(expect.objectContaining({ activity: a1 }));
      });
    });

    describe('the popup after a tap on a start dot', () => {
      vaultIt('opens settled at once, without reading the track', async () => {
        const a1 = ride('a1');
        const { rendered } = await mountHandlersUseMapHandlersStartDotTap([a1]);

        await act(async () => {
          rendered.result.current.handleSurfacePress(
            pressUseMapHandlersStartDotTap([startHit('a1', [6.6, 46.5])]) as never
          );
        });
        await act(async () => {
          jest.runOnlyPendingTimers();
        });

        expect(openedPopup(rendered)).toEqual(
          expect.objectContaining({ activity: a1, isLoading: false })
        );
        expect(mockGetGpsTrack).not.toHaveBeenCalled();
      });
    });

    describe('a tap below the handover, on the centre layer', () => {
      it('still opens the activity it names', async () => {
        const a1 = ride('a1');
        const { rendered } = await mountHandlersUseMapHandlersStartDotTap([a1], 10.5);

        await act(async () => {
          rendered.result.current.handleSurfacePress({
            coordinate: [6.6, 46.5],
            point: [100, 200],
            feature: {
              layerId: UNCLUSTERED_POINT_LAYER_ID,
              id: null,
              properties: { id: 'a1' },
              geometry: { type: 'Point', coordinates: [6.6, 46.5] },
            },
          } as never);
        });

        expect(openedPopup(rendered)).toEqual(expect.objectContaining({ activity: a1 }));
      });
    });
  });
});

vaultDescribe('useMapHandlers', () => {
  beforeAll(() => {
    useVariant('@/shared/native/engine', 0);
    useVariant('expo-location', 1);
    useVariant('@/shared/app/navigation', 1);
    useVariant('@/shared/app/sheetRequest', 1);
    useVariant('expo-router', 0);
  });

  describe('mapFocusActivity', () => {
    beforeAll(() => {
      useVariant('expo-location', 1);
      useVariant('expo-router', 0);
    });

    /**
     * Scenario: the athlete picks an activity from the map's name search.
     *
     * Expected behaviour: the popup opens for it and the camera fits its bounds,
     * so a ride far from the current view is brought on screen.
     */

    describe('handleFocusActivity', () => {
      it('opens the popup and fits the camera to the activity bounds', async () => {
        const { rendered, ref } = await mountUseMapHandlers({});

        await act(() => {
          rendered.result.current.handleFocusActivity(ventoux);
        });

        expect(rendered.result.current.selection).toEqual({
          kind: 'activity',
          selected: expect.objectContaining({ activity: ventoux, isLoading: false }),
        });
        expect(ref.fitBounds).toHaveBeenCalledTimes(1);
        expect((ref.fitBounds as jest.Mock).mock.calls[0][0]).toEqual({
          sw: [5.2, 44.1],
          ne: [5.3, 44.2],
        });
        expect((ref.fitBounds as jest.Mock).mock.calls[0][1]).toEqual(FIT_PADDING);
      });
    });
  });

  describe('sectionOverlapChooser', () => {
    beforeAll(() => {
      useVariant('expo-location', 0);
      useVariant('expo-router', 1);
    });

    /**
     * Scenario: the athlete taps the regional map where two sections overlap.
     *
     * Expected behaviour: the section chooser sheet opens with both sections, in
     * the order the page hit them, and the section chosen there opens its popup. A
     * dismissed sheet opens nothing, and a tap on one section skips the sheet.
     */

    beforeEach(() => {
      mockPush.mockClear();
    });

    describe('a tap where sections overlap', () => {
      it('opens the chooser sheet with the sections under the finger', async () => {
        const { rendered } = await mountSectionOverlapChooser();
        await tap(rendered, ['canal', 'ridge', 'canal']);

        expect(pushed()).toHaveLength(1);
        expect(pushed()[0].pathname).toBe('sheets/section-chooser');
        mockParams.request = pushed()[0].params.request;
        const reader = await renderHook(() => useSheetRequest<'sheets/section-chooser'>());
        expect(reader.result.current.input?.sections).toEqual([
          { id: 'canal', name: 'Canal Path', distanceMeters: 850 },
          { id: 'ridge', name: 'Ridge Road', distanceMeters: 1200 },
        ]);
      });

      it('opens the popup of the section chosen in the sheet', async () => {
        const { rendered, select } = await mountSectionOverlapChooser();
        await tap(rendered, ['ridge', 'canal']);

        await answerSheet(mockPush, mockParams, 'canal');
        await act(async () => {});

        expect(select).toHaveBeenLastCalledWith({ kind: 'section', sectionId: 'canal' });
      });

      it('opens nothing when the sheet is dismissed', async () => {
        const { rendered, select } = await mountSectionOverlapChooser();
        await tap(rendered, ['ridge', 'canal']);

        await answerSheet(mockPush, mockParams, null);
        await act(async () => {});

        expect(select).not.toHaveBeenCalledWith({ kind: 'section', sectionId: 'ridge' });
        expect(select).not.toHaveBeenCalledWith({ kind: 'section', sectionId: 'canal' });
      });

      it('opens a lone section directly, with no sheet', async () => {
        const { rendered, select } = await mountSectionOverlapChooser();
        await tap(rendered, ['ridge', 'ridge']);

        expect(pushed()).toHaveLength(0);
        expect(select).toHaveBeenLastCalledWith({ kind: 'section', sectionId: 'ridge' });
      });
    });
  });
});
