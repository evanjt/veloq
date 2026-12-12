import { ffiActivityDetailData } from '@/__tests__/__shared__/ffiActivityDetailData';
import React, { useMemo, useCallback, useEffect, useState } from 'react';
import { act, render, fireEvent, screen } from '@testing-library/react-native';
import { DetailCardStack } from '@/features/routes/screens/DetailCardStack';
import { DetailMapHost } from '@/features/routes/components/DetailMapHost';
import {
  MapSheetHostContext,
  useMapSheetHostEntry,
  type MapSheetHostValue,
} from '@/shared/app/MapSheetHost';
import {
  useMapSheetHosts,
  mapSheetHostKey,
  pushHostCard,
  type MapSheetKind,
} from '@/shared/app/mapSheetHost';
import { useMapSheetStops, useMapSheetStop } from '@/shared/app/mapSheetStop';
import type { SectionOverlay } from '@/features/maps/components/ActivityMapView';
import { activityDetailBundle } from '@/__tests__/__shared__/activityDetailBundle';
import { hostSelection } from '@/shared/app/mapSelection';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides({
        activities: { getActivityDetailData: () => mockRead() },
      }),
    () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
  ])
);

jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysOnly());

jest.mock('@/features/activity/hooks/useMapPreviewCoordinates', () => ({
  useMapPreviewCoordinates: () => ({ coordinates: [], altitude: undefined, isLoading: false }),
}));

jest.mock('expo-haptics', () => ({
  ...jest.requireActual('expo-haptics'),
  impactAsync: jest.fn(),
  selectionAsync: jest.fn(),
  ImpactFeedbackStyle: { Light: 'light' },
}));

jest.mock('@/shared/app', () => ({
  ...jest.requireActual('@/shared/app'),
  useMetricSystem: () => true,
}));

jest.mock('@/features/routes/screens/RouteDetailCard', () => ({ RouteDetailCard: () => null }));

jest.mock('@/features/routes/components/RouteDetailMap', () => ({ RouteDetailMap: () => null }));

jest.mock('@/shared/app/useCacheDays', () => ({ useCacheDays: () => 90 }));

jest.mock('@/shared/app/useAthlete', () => ({ useAthlete: () => ({ data: undefined }) }));

jest.mock('@/shared/debug/renderTimer', () => ({ logScreenRender: () => () => {} }));

jest.mock('@/features/activity/hooks', () => ({
  useActivity: () => ({ data: mockActivity, isLoading: false, error: null, refetch: jest.fn() }),
  useActivityDetailStreams: () => ({
    data: undefined,
    isLoading: false,
    isDownloaded: true,
    coordinates: mockCoordinates,
  }),
  useActivityIntervals: () => ({ data: undefined }),
  useActivitySectionHighlights: () => ({ routes: new Map(), newGround: new Map() }),
  useSectionOverlays: () => ({ sectionOverlays: mockOverlays }),
}));

jest.mock('@/features/routes/hooks/useCustomSections', () => ({
  useCustomSections: () => ({ createSection: jest.fn(), removeSection: jest.fn(), sections: [] }),
}));

jest.mock('@/features/routes/hooks/useRouteMatch', () => ({
  useRouteMatch: () => ({ routeGroup: null, representativeActivityId: null }),
}));

jest.mock('@/features/routes/hooks/useSectionMatches', () => ({
  useSectionMatches: () => ({ sections: [], count: 0 }),
}));

jest.mock('@/features/routes/stores/RouteSettingsStore', () => ({
  useRouteSettings: (sel: (s: { settings: { enabled: boolean } }) => unknown) =>
    sel({ settings: { enabled: true } }),
}));

jest.mock('@/features/settings/stores/DebugStore', () => ({
  useDebugStore: (sel: (s: { enabled: boolean }) => unknown) => sel({ enabled: false }),
}));

jest.mock('@/features/settings/hooks/exportIndex', () => ({
  useGpxExport: () => ({ exportGpx: jest.fn(), exporting: false }),
}));

jest.mock('@/features/wellness', () => ({ useWellnessForDate: () => ({ data: undefined }) }));

jest.mock('@/features/strength', () => ({
  useExerciseSets: () => ({ data: undefined }),
  ExerciseTable: () => null,
  MuscleGroupView: () => null,
}));

jest.mock('@/features/settings/stores/MapPreferencesContext', () => ({
  useMapPreferences: () => ({
    getTerrain3DMode: () => 'off',
    getActivityCamera: () => undefined,
    setActivityOverride: jest.fn(),
    getActivityOverride: () => undefined,
    captureActivityCamera: jest.fn(),
    restoreActivityCamera: jest.fn(),
  }),
}));

jest.mock('@/features/activity/components/ActivityChartsSection', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/activity/components/ActivityChartsSection',
    [
      () => ({
        ActivityChartsSection: () => {
          const { Text } = require('react-native');
          return <Text testID="charts-page">charts</Text>;
        },
      }),
      () => ({
        ActivityChartsSection: (props: { onPointSelect: (index: number | null) => void }) => {
          const { Text } = require('react-native');
          mockChartsRenders += 1;
          mockOnPointSelect = props.onPointSelect;
          return <Text testID="charts-page">charts</Text>;
        },
      }),
    ]
  )
);

jest.mock('@/features/activity/components/ActivityRoutesSection', () => ({
  ActivityRoutesSection: () => null,
}));

jest.mock('@/features/activity/components/ActivitySectionsSection', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/activity/components/ActivitySectionsSection',
    [
      () => ({
        ActivitySectionsSection: () => null,
      }),
      () => ({
        ActivitySectionsSection: (props: typeof mockSectionsProps) => {
          mockSectionsProps = props;
          return null;
        },
      }),
    ]
  )
);

jest.mock('@/features/maps/components/ActivityMapView', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/maps/components/ActivityMapView',
    [
      () => ({
        ...jest.requireActual('@/features/maps/components/ActivityMapView'),
        ActivityMapView: () => null,
      }),
      () => ({
        ...jest.requireActual('@/features/maps/components/ActivityMapView'),
        ActivityMapView: (props: typeof mockMapProps) => {
          mockMapProps = props;
          return null;
        },
      }),
    ]
  )
);

jest.mock('@/shared/native/engine', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/engine', [
    () => ({
      isEngineReady: () => true,
      getEngine: () => ({
        subscribe: (event: string, fn: (payload: unknown) => void) => {
          (mockListeners[event] ??= []).push(fn);
          return () => {
            mockListeners[event] = (mockListeners[event] ?? []).filter((f) => f !== fn);
          };
        },
      }),
    }),
    () => jest.requireActual('@/shared/native/engine'),
  ])
);

jest.mock('@/features/activity/hooks/useActivityDetailData', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/activity/hooks/useActivityDetailData',
    [
      () => jest.requireActual('@/features/activity/hooks/useActivityDetailData'),
      () => ({
        useActivityDetailData: () => ({ data: mockDetail }),
      }),
    ]
  )
);

const mockActivity = {
  id: 'act-7',
  name: 'Lighthouse loop',
  sportType: 'Ride',
  startDateLocal: '2026-09-01T08:00:00',
  isDetail: true,
  movingTime: 3753,
  distance: 12300,
  elevationGain: 245,
  hasWeather: false,
  streamTypes: ['latlng', 'altitude'],
};

const mockCoordinates = [
  { latitude: 46.5, longitude: 6.6 },
  { latitude: 46.51, longitude: 6.61 },
];

const point = { latitude: 46.5, longitude: 6.6 };

const mockOverlays: SectionOverlay[] = [
  { id: 'sec-1', sectionPolyline: [point, point], activityPortion: [point, point] },
];

const mockBundle = ffiActivityDetailData({ hasGpsTrack: true });

const mockListeners: Record<string, ((payload: unknown) => void)[]> = {};

const mockRead = jest.fn(() => mockBundle);

function InHost({ id }: { id: string }) {
  const key = useMapSheetHostEntry('activity', id);
  const host = useMemo<MapSheetHostValue>(
    () => ({ kind: 'activity', id, key, focused: true, setHeaderOptions: () => {} }),
    [id, key]
  );
  return (
    <MapSheetHostContext.Provider value={host}>
      <DetailCardStack rootParams={{}} />
      <DetailMapHost rootParams={{}} />
    </MapSheetHostContext.Provider>
  );
}

const mockDetail = activityDetailBundle({ hasGpsTrack: true });

let mockChartsRenders = 0;

let mockOnPointSelect: ((index: number | null) => void) | null = null;

let mockSectionsProps: { focusSectionId?: string | null } = {};

let mockHeaderOptions: {
  headerRight?: () => React.ReactElement<{ onCreateSection?: () => void }>;
} = {};

let mockMapProps: {
  highlightIndex?: number | null;
  sectionOverlays?: SectionOverlay[] | null;
  creationMode?: boolean;
  onMapTap?: (target: { kind: 'section' | 'route'; id: string }) => void;
  onContextPress?: (event: {
    coordinate: [number, number];
    point: [number, number];
    feature: null;
  }) => boolean;
} = {};

function InHostActivityMapSheetCard({ kind, id }: { kind: MapSheetKind; id: string }) {
  const key = useMapSheetHostEntry(kind, id);
  const host = useMemo<MapSheetHostValue>(
    () => ({
      kind,
      id,
      key,
      focused: true,
      setHeaderOptions: (options) => {
        mockHeaderOptions = options as typeof mockHeaderOptions;
      },
    }),
    [kind, id, key]
  );
  return (
    <MapSheetHostContext.Provider value={host}>
      <DetailCardStack rootParams={{}} />
      <DetailMapHost rootParams={{}} />
    </MapSheetHostContext.Provider>
  );
}

let mockTapHandle: (() => void) | null = null;

function InRepresentingHost({ kind, id }: { kind: MapSheetKind; id: string }) {
  const key = useMapSheetHostEntry(kind, id);
  const host = useMemo<MapSheetHostValue>(
    () => ({ kind, id, key, focused: true, setHeaderOptions: () => {} }),
    [kind, id, key]
  );
  const [presented, setPresented] = useState(0);
  const present = useCallback((stop: number | null) => {
    if (stop !== null) setPresented((count) => count + 1);
  }, []);
  const { tapHandle } = useMapSheetStop(key, present);
  useEffect(() => {
    mockTapHandle = tapHandle;
  }, [tapHandle]);
  return (
    <MapSheetHostContext.Provider value={host}>
      <DetailCardStack key={presented} rootParams={{}} />
      <DetailMapHost rootParams={{}} />
    </MapSheetHostContext.Provider>
  );
}

const ACTIVITY_HOST = mapSheetHostKey('activity', 'act-7');

afterAll(settleVariants);

describe('activityDetailBundleOwner', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('@/features/activity/components/ActivityChartsSection', 0);
    useVariant('@/features/activity/components/ActivitySectionsSection', 0);
    useVariant('@/features/maps/components/ActivityMapView', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('@/features/activity/hooks/useActivityDetailData', 0);
  });

  /**
   * Scenario: an activity card and the map under it are open for one activity.
   *
   * Expected behaviour: one engine bundle read serves both, at open and again on each body landing.
   */

  // The route's own card and map stand aside for the activity card pushed over them.

  beforeEach(() => {
    useMapSheetHosts.setState({ hosts: {} });
    useMapSheetStops.setState({ sheets: {}, presenters: {} });
    mockRead.mockClear();
  });

  describe('the activity detail bundle read', () => {
    it('runs once for the card and the map together, and once per body landing', async () => {
      await render(<InHost id="act-7" />);
      expect(mockRead).toHaveBeenCalledTimes(1);

      await act(async () => {
        for (const fn of mockListeners.bodyStored ?? []) {
          fn({ kind: 'activity_detail', activityId: 'act-7' });
        }
      });
      expect(mockRead).toHaveBeenCalledTimes(2);
    });
  });
});

describe('activityMapSheetCard', () => {
  beforeAll(() => {
    useVariant('veloqrs', 1);
    useVariant('@/features/activity/components/ActivityChartsSection', 1);
    useVariant('@/features/activity/components/ActivitySectionsSection', 1);
    useVariant('@/features/maps/components/ActivityMapView', 1);
    useVariant('@/shared/native/engine', 1);
    useVariant('@/features/activity/hooks/useActivityDetailData', 1);
  });

  /**
   * Scenario: an activity with a track opens as a full map under the shared map sheet, its card in
   * the sheet and its map under it, and the two share the tab on show, the chart's scrub point, the
   * section a marker asks for and the section-drawing tool through the host's entry.
   *
   * Expected behaviour: the sheet holds the activity's card, with the name, the distance, the moving
   * time and the climb at Peek, then the tab strip and the first page. A scrub reaches the map and
   * not the card, the Routes tab takes the section lines off the map, a marker tap opens the
   * Sections tab on its section, and starting a section puts the sheet away for the tool. An
   * activity opened from a row in another subject's sheet arrives as a card in that sheet. A stop
   * move presents the sheet again, which mounts its card afresh, and the card keeps the tab it was on.
   */

  // The route's own card and map stand aside for the activity card pushed over them.

  /**
   * A host whose sheet is presented again on every stop move, as the map screen's presenter pops the
   * sheet screen and pushes it at the new stop, so the card stack mounts afresh each time.
   */

  beforeEach(() => {
    useMapSheetHosts.setState({ hosts: {} });
    useMapSheetStops.setState({ sheets: {}, presenters: {} });
    mockChartsRenders = 0;
    mockOnPointSelect = null;
    mockSectionsProps = {};
    mockHeaderOptions = {};
    mockMapProps = {};
    mockTapHandle = null;
  });

  describe("an activity's map sheet", () => {
    it('holds the card with the name, distance, moving time and climb at Peek, then the tabs', async () => {
      await render(<InHostActivityMapSheetCard kind="activity" id="act-7" />);

      const peek = screen.getByTestId('activity-card-peek');
      expect(screen.getByText('Lighthouse loop')).toBeTruthy();
      expect(screen.getByTestId('activity-detail-stats').props.accessibilityLabel).toBe(
        'activity.distance: 12.3 km, activity.duration: 1:02:33, sections.elevationGain: 245 m'
      );
      expect(peek).toBeTruthy();
      expect(screen.getByTestId('tab-charts')).toBeTruthy();
      expect(screen.getByTestId('tab-sections')).toBeTruthy();
      expect(screen.getByTestId('charts-page')).toBeTruthy();
    });

    it('passes touches on the map beneath the sheet through its root', async () => {
      await render(<InHostActivityMapSheetCard kind="activity" id="act-7" />);

      expect(screen.getByTestId('activity-detail-map').props.pointerEvents).toBe('box-none');
    });

    it('hands a chart scrub to the map without rendering the card', async () => {
      await render(<InHostActivityMapSheetCard kind="activity" id="act-7" />);
      const chartsBefore = mockChartsRenders;

      await act(async () => mockOnPointSelect?.(12));

      expect(mockMapProps.highlightIndex).toBe(12);
      expect(mockChartsRenders).toBe(chartsBefore);
    });

    it('takes the section lines off the map on the Routes tab', async () => {
      await render(<InHostActivityMapSheetCard kind="activity" id="act-7" />);
      expect(mockMapProps.sectionOverlays).toBe(mockOverlays);

      await fireEvent.press(screen.getByTestId('tab-routes'));

      expect(mockMapProps.sectionOverlays).toBeNull();
    });

    it("opens the Sections tab on a marker's section", async () => {
      await render(<InHostActivityMapSheetCard kind="activity" id="act-7" />);

      await act(async () => mockMapProps.onMapTap?.({ kind: 'section', id: 'sec-1' }));

      expect(mockSectionsProps.focusSectionId).toBe('sec-1');
      expect(screen.getByTestId('tab-sections').props.accessibilityState).toEqual({
        selected: true,
      });
      expect(hostSelection(ACTIVITY_HOST, 0)).toEqual({ kind: 'section', id: 'sec-1' });
    });

    it("opens the Routes tab on the matched route's line and holds it", async () => {
      await render(<InHostActivityMapSheetCard kind="activity" id="act-7" />);

      await act(async () => mockMapProps.onMapTap?.({ kind: 'route', id: 'route-3' }));

      expect(screen.getByTestId('tab-routes').props.accessibilityState).toEqual({ selected: true });
      expect(hostSelection(ACTIVITY_HOST, 0)).toEqual({ kind: 'route', id: 'route-3' });
    });

    it('drops the held selection on a tap of bare map', async () => {
      await render(<InHostActivityMapSheetCard kind="activity" id="act-7" />);
      await act(async () => mockMapProps.onMapTap?.({ kind: 'section', id: 'sec-1' }));

      await act(async () =>
        mockMapProps.onContextPress?.({ coordinate: [0, 0], point: [0, 0], feature: null })
      );

      expect(hostSelection(ACTIVITY_HOST, 0)).toBeNull();
    });

    it('puts the sheet away while a section is drawn on the map', async () => {
      await render(<InHostActivityMapSheetCard kind="activity" id="act-7" />);

      await act(async () => mockHeaderOptions.headerRight?.().props.onCreateSection?.());
      expect(mockMapProps.creationMode).toBe(true);
      expect(useMapSheetStops.getState().sheets[ACTIVITY_HOST]?.toolReturn).not.toBeNull();
      expect(mockHeaderOptions.headerRight?.()).toBeNull();
    });

    it("arrives as a card in another subject's sheet", async () => {
      await render(<InHostActivityMapSheetCard kind="route" id="route-3" />);

      await act(async () =>
        pushHostCard(mapSheetHostKey('route', 'route-3'), { kind: 'activity', id: 'act-7' })
      );

      expect(screen.getByTestId('activity-card-peek')).toBeTruthy();
      expect(mockMapProps.highlightIndex).toBeNull();
    });

    it('keeps the tab on show when a handle tap presents the sheet again', async () => {
      await render(<InRepresentingHost kind="activity" id="act-7" />);
      await fireEvent.press(screen.getByTestId('tab-routes'));

      await act(async () => mockTapHandle?.());
      expect(useMapSheetStops.getState().sheets[ACTIVITY_HOST]?.stop).toBe(2);

      expect(screen.getByTestId('tab-routes').props.accessibilityState).toEqual({ selected: true });
      expect(screen.getByTestId('tab-charts').props.accessibilityState).toEqual({
        selected: false,
      });
      expect(mockMapProps.sectionOverlays).toBeNull();
    });

    it('opens a card pushed afresh on the tab its link names, not on a tab another card kept', async () => {
      await render(<InRepresentingHost kind="route" id="route-3" />);
      const routeHost = mapSheetHostKey('route', 'route-3');
      await act(async () =>
        pushHostCard(routeHost, { kind: 'activity', id: 'act-7', params: { tab: 'sections' } })
      );
      expect(screen.getByTestId('tab-sections').props.accessibilityState).toEqual({
        selected: true,
      });

      await fireEvent.press(screen.getByTestId('tab-charts'));
      await act(async () => mockTapHandle?.());

      expect(screen.getByTestId('tab-charts').props.accessibilityState).toEqual({ selected: true });
    });
  });
});
