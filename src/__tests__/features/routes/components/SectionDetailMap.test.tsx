import React from 'react';
import { render, act, fireEvent, renderHook, screen, within } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SectionDetailMap } from '@/features/routes/components/SectionDetailMap';
import { detailCardWriter } from '@/features/routes/lib/detailCardState';
import { closeHost, openHost } from '@/shared/app/mapSheetHost';
import type { FrequentSection, RoutePoint } from '@/types';
import {
  MAP_SHEET_HALF_STOP,
  MAP_SHEET_PEEK_STOP,
  useMapSheetStop,
  useMapSheetStops,
} from '@/shared/app/mapSheetStop';
import { stubHardwareBack, type HardwareBack } from '@/__tests__/__shared__/hardwareBack';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { ActivityIndicator, StyleSheet } from 'react-native';
import { WeeklySummary } from '@/features/stats/components/WeeklySummary';
import { Shimmer } from '@/shared/ui';
import { spacing, typography } from '@/theme';
import { StrengthTab } from '@/features/insights/components/StrengthTab';
import BestEffortsScreen from '@/app/best-efforts';
import { useDebugStore } from '@/features/settings/stores/DebugStore';
import { WithScreenRead } from '@/__tests__/__shared__/withScreenRead';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { HeaderHeightContext } from 'expo-router/react-navigation';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides({
        sections: require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
          require('@/shared/native/engine').getEngine()
        ).sections,
      }),
    () => require('@/__tests__/__shared__/veloqrsStub'),
  ])
);

jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysOnly());

jest.mock('@/features/routes/components/SectionMapView', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/routes/components/SectionMapView',
    [
      () => ({
        SectionMapView: (props: unknown) => {
          mockMapProps(props);
          return null;
        },
      }),
      () => ({
        SectionMapView: () => null,
      }),
      () => jest.requireActual('@/features/routes/components/SectionMapView'),
    ]
  )
);

jest.mock('@/shared/async/useAfterNavigationTransition', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/async/useAfterNavigationTransition',
    [
      () => ({
        useAfterNavigationTransition: (task: () => void) =>
          jest.requireActual('react').useEffect(task, [task]),
      }),
      () => ({
        useAfterNavigationTransition: () => undefined,
      }),
    ]
  )
);

jest.mock('@/features/routes/hooks/useSectionDetailData', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/routes/hooks/useSectionDetailData',
    [
      () => ({
        useSectionDetailData: () => ({ data: null, allActivityTraces: undefined }),
      }),
      () => jest.requireActual('@/features/routes/hooks/useSectionDetailData'),
    ]
  )
);

jest.mock('@/features/routes/hooks/useSectionDataRefresh', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/routes/hooks/useSectionDataRefresh',
    [
      () => ({
        useSectionDataRefresh: () => ({ section: mockSection }),
      }),
      () => ({
        useSectionDataRefresh: () => ({ section: mockSectionSectionTrimTool }),
      }),
      () => jest.requireActual('@/features/routes/hooks/useSectionDataRefresh'),
      () => ({
        useSectionDataRefresh: () => ({ section: mockSectionSectionDetailMap }),
      }),
    ]
  )
);

jest.mock('@/shared/native/engine', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/engine', [
    () => jest.requireActual('@/shared/native/engine'),
    () => ({
      isEngineReady: () => true,
      getEngine: () => ({ runSectionBoundsEdit: mockBoundsEdit }),
    }),
    () => ({
      isEngineReady: () => true,
      getEngine: jest.fn(() => null),
    }),
  ])
);

jest.mock('react-native-iap', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-native-iap', [
    () => ({ useIAP: () => ({}), ErrorCode: {} }),
  ])
);

jest.mock('@/features/strength/hooks/useStrengthScreenData', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/strength/hooks/useStrengthScreenData',
    [
      () => jest.requireActual('@/features/strength/hooks/useStrengthScreenData'),
      () => ({
        ...jest.requireActual('@/features/strength/hooks/useStrengthScreenData'),
        useStrengthScreenData: () => ({
          data: undefined,
          isLoading: true,
          isError: false,
          error: null,
          refetch: jest.fn(),
        }),
        useOwedStrengthFiles: () => ({ status: 'idle', retry: jest.fn() }),
      }),
    ],
    1
  )
);

jest.mock('@/shared/app/TopSafeAreaContext', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/app/TopSafeAreaContext',
    [
      () => jest.requireActual('@/shared/app/TopSafeAreaContext'),
      () => ({
        ...jest.requireActual('@/shared/app/TopSafeAreaContext'),
        useScreenSafeAreaEdges: () => [],
      }),
    ],
    1
  )
);

jest.mock('@/features/stats/hooks/useBestEfforts', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/stats/hooks/useBestEfforts',
    [
      () => jest.requireActual('@/features/stats/hooks/useBestEfforts'),
      () => ({
        useBestEfforts: () => ({
          data: undefined,
          isLoading: true,
          error: null,
          refetch: jest.fn(),
          curves: {
            Ride: { fetched: true, status: 'idle', retry: jest.fn() },
            Run: { fetched: true, status: 'idle', retry: jest.fn() },
            Swim: { fetched: true, status: 'idle', retry: jest.fn() },
          },
        }),
      }),
    ],
    1
  )
);

jest.mock('@/shared/app/useAthlete', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/app/useAthlete',
    [
      () => jest.requireActual('@/shared/app/useAthlete'),
      () => ({ useAthlete: () => ({ data: undefined }) }),
    ],
    1
  )
);

jest.mock('@/features/settings/stores/MapPreferencesContext', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/stores/MapPreferencesContext',
    [
      () => jest.requireActual('@/features/settings/stores/MapPreferencesContext'),
      () => ({
        useMapPreferences: () => ({
          preferences: { defaultStyle: 'light' },
          getStyleForActivity: () => 'light',
        }),
      }),
    ]
  )
);

jest.mock('@/shared/app', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app', [
    () => jest.requireActual('@/shared/app'),
    () => ({
      useTheme: () => ({ isDark: false }),
      useMetricSystem: () => true,
    }),
  ])
);

jest.mock('expo-location', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('expo-location', [
    () => jest.requireActual('expo-location'),
    () => ({
      ...jest.requireActual('expo-location'),
      requestForegroundPermissionsAsync: jest.fn().mockResolvedValue({ status: 'denied' }),
      getCurrentPositionAsync: jest.fn(),
      Accuracy: { Balanced: 3 },
    }),
  ])
);

const mockMapProps = jest.fn();

const mockSection: FrequentSection = {
  id: 's1',
  sectionType: 'auto',
  sportTypes: ['Ride'],
  polyline: [],
  distanceMeters: 1200,
  activityIds: ['a1'],
  visitCount: 8,
  createdAt: '2026-01-01T00:00:00Z',
};

const LAP = [{ lat: 1, lng: 2 }];

const KEY = 'section:s1';

async function setup() {
  openHost('section', 's1');
  const rootRenders = jest.fn();

  function Root() {
    rootRenders();
    return (
      <QueryClientProvider client={client}>
        <SectionDetailMap sectionId="s1" />
      </QueryClientProvider>
    );
  }

  const client = new QueryClient();
  const tree = await render(<Root />);
  const { selectAttempt, setDeltaLine, setShownDirection } = detailCardWriter(KEY, 0);
  const store = { set: selectAttempt };
  return { store, setDeltaLine, setShownDirection, rootRenders, tree };
}

const lastMapProps = () => mockMapProps.mock.calls[mockMapProps.mock.calls.length - 1][0];

const mockBoundsEdit = jest.fn();

const LINE: RoutePoint[] = Array.from({ length: 12 }, (_, i) => ({
  lat: 46.9 + i * 0.001,
  lng: 7.4 + i * 0.001,
}));

let mockSectionSectionTrimTool: FrequentSection;

const PLAIN: FrequentSection = {
  id: 'orchard-climb',
  sectionType: 'auto',
  sportTypes: ['Ride'],
  polyline: LINE,
  distanceMeters: 1200,
  activityIds: ['a1'],
  visitCount: 4,
  createdAt: '2026-01-01T00:00:00Z',
};

const KEYSectionTrimTool = 'section:orchard-climb';

let present: jest.Mock;

let back: HardwareBack;

async function openMap() {
  openHost('section', mockSectionSectionTrimTool.id);
  present = jest.fn();
  // The map screen's presenter and the card's hook, as the host registers them.
  renderHook(() => useMapSheetStop(KEYSectionTrimTool, present));
  const card = renderHook(() => useMapSheetStop(KEYSectionTrimTool));
  await render(
    <QueryClientProvider client={new QueryClient()}>
      <SectionDetailMap sectionId={mockSectionSectionTrimTool.id} />
    </QueryClientProvider>
  );
  return card;
}

const SECTION: FrequentSection = {
  id: 's1',
  sectionType: 'auto',
  sportTypes: ['Ride'],
  polyline: [],
  distanceMeters: 1200,
  activityIds: ['a1'],
  visitCount: 8,
  createdAt: '2026-01-01T00:00:00Z',
};

function withQueries(node: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{node}</QueryClientProvider>;
}

function expectNoSpinner() {
  expect(screen.UNSAFE_queryAllByType(ActivityIndicator)).toHaveLength(0);
}

const INSET_TOP = 47;

const ANDROID_TOOLBAR_HEIGHT = 56;

const METRICS = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: INSET_TOP, left: 0, right: 0, bottom: 34 },
};

const POLYLINE: RoutePoint[] = [
  { lat: 46.948, lng: 7.447 },
  { lat: 46.949, lng: 7.448 },
  { lat: 46.95, lng: 7.449 },
];

const mockSectionSectionDetailMap: FrequentSection = {
  id: 'section-1',
  sectionType: 'auto',
  name: 'Bern climb',
  sportTypes: ['Ride'],
  polyline: POLYLINE,
  distanceMeters: 1200,
  activityIds: ['a1'],
  visitCount: 7,
  createdAt: '2026-01-15T10:00:00Z',
};

function renderHeader(headerBottom: number) {
  const client = new QueryClient();
  return render(
    <QueryClientProvider client={client}>
      <SafeAreaProvider initialMetrics={METRICS}>
        <HeaderHeightContext.Provider value={headerBottom}>
          <SectionDetailMap sectionId={mockSectionSectionDetailMap.id} />
        </HeaderHeightContext.Provider>
      </SafeAreaProvider>
    </QueryClientProvider>
  );
}

function topOf(testID: string): number {
  return StyleSheet.flatten(screen.getByTestId(testID).props.style).top;
}

afterAll(settleVariants);

describe('SectionDetailMap', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('@/features/routes/components/SectionMapView', 0);
    useVariant('@/shared/async/useAfterNavigationTransition', 0);
    useVariant('@/features/routes/hooks/useSectionDetailData', 0);
    useVariant('@/features/routes/hooks/useSectionDataRefresh', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('react-native-iap', 0);
    useVariant('@/features/strength/hooks/useStrengthScreenData', 0);
    useVariant('@/shared/app/TopSafeAreaContext', 0);
    useVariant('@/features/stats/hooks/useBestEfforts', 0);
    useVariant('@/shared/app/useAthlete', 0);
    useVariant('@/features/settings/stores/MapPreferencesContext', 0);
    useVariant('@/shared/app', 0);
    useVariant('expo-location', 0);
  });

  describe('sectionScrubRerenders', () => {
    beforeAll(() => {
      useVariant('veloqrs', 0);
      useVariant('@/features/routes/hooks/useSectionDataRefresh', 0);
      useVariant('@/shared/native/engine', 0);
    });

    /**
     * Scenario: a chart scrub on the section card writes the scrubbed attempt for the map under the
     * sheet to draw, and every new index committed the whole screen while the state sat in its root.
     *
     * Expected behaviour: the scrub is the card's state in the host's entry. A new index renders the
     * map that draws it and nothing above it, and a clear hands the map nothing again. The line the
     * delta plot colours and the direction the chart is on reach the map the same way.
     */

    beforeEach(() => mockMapProps.mockClear());

    afterEach(() => closeHost(KEY));

    describe('a chart scrub on the section card', () => {
      vaultIt('renders the map per index and never the root above it', async () => {
        const { store, rootRenders } = await setup();
        expect(rootRenders).toHaveBeenCalledTimes(1);
        mockMapProps.mockClear();

        for (const id of ['a', 'b', 'c', 'd', 'e']) {
          await act(() => store.set(id, LAP));
          expect(lastMapProps()).toMatchObject({
            highlightedActivityId: id,
            highlightedLapPoints: LAP,
          });
        }

        expect(mockMapProps).toHaveBeenCalledTimes(5);
        expect(rootRenders).toHaveBeenCalledTimes(1);
      });

      it('hands the map nothing before a scrub and after a clear', async () => {
        const { store } = await setup();
        expect(lastMapProps()).toMatchObject({
          highlightedActivityId: null,
          highlightedLapPoints: undefined,
        });

        await act(() => store.set('a', LAP));
        await act(() => store.set(null));

        expect(lastMapProps()).toMatchObject({
          highlightedActivityId: null,
          highlightedLapPoints: undefined,
        });
      });

      it('keeps a lap trace that arrives with the same attempt', async () => {
        const { store } = await setup();
        await act(() => store.set('a'));
        await act(() => store.set('a', LAP));
        expect(lastMapProps().highlightedLapPoints).toBe(LAP);
      });

      vaultIt('does not render the map again for the value it already holds', async () => {
        const { store } = await setup();
        await act(() => store.set('a', LAP));
        mockMapProps.mockClear();

        await act(() => store.set('a', LAP));

        expect(mockMapProps).not.toHaveBeenCalled();
      });

      it("hands the map the scrubbed attempt's date, which its key names the attempt by", async () => {
        const { store } = await setup();
        const ridden = new Date(2023, 2, 12);
        await act(() => store.set('a', LAP, ridden));
        expect(lastMapProps().highlightedActivityDate).toEqual(ridden);

        await act(() => store.set(null));
        expect(lastMapProps().highlightedActivityDate).toBeUndefined();
      });

      vaultIt(
        'does not render the map again for the same date read into a new object',
        async () => {
          const { store } = await setup();
          await act(() => store.set('a', LAP, new Date(2023, 2, 12)));
          mockMapProps.mockClear();

          await act(() => store.set('a', LAP, new Date(2023, 2, 12)));

          expect(mockMapProps).not.toHaveBeenCalled();
        }
      );

      it('hands the map the direction the chart is on and the line the delta plot colours', async () => {
        const { setDeltaLine, setShownDirection } = await setup();
        const deltaLine = { activityId: 'a', bands: [] } as never;

        await act(() => setShownDirection('reverse'));
        await act(() => setDeltaLine(deltaLine));

        expect(lastMapProps()).toMatchObject({ shownDirection: 'reverse', deltaLine });
      });

      it('hands the map the scrubbed distance and clears it', async () => {
        await setup();
        const card = detailCardWriter(KEY, 0);
        await act(async () => card.setScrubDistance(120));
        expect(lastMapProps().scrubDistanceM).toBe(120);
        await act(async () => card.setScrubDistance(null));
        expect(lastMapProps().scrubDistanceM).toBeNull();
      });
    });
  });

  describe('sectionTrimTool', () => {
    beforeAll(() => {
      useVariant('veloqrs', 1);
      useVariant('@/features/routes/hooks/useSectionDataRefresh', 1);
      useVariant('@/shared/native/engine', 1);
    });

    /**
     * Scenario: editing a section's bounds needs the whole map, and the map sits under the section's
     * sheet. The edit grew the map to a fixed fraction of a scrolling page, so the handles and the
     * section shared the screen with the page under them.
     *
     * Expected behaviour: entering the tool puts the sheet away and draws the tool's bar with the
     * handles over the full map, which draws the kept range. Cancel, Save and back each end the tool
     * and present the sheet again at the stop it rested at, a drag to Peek included. A section with
     * no line to edit ends the tool at once rather than leaving the map bare.
     */

    beforeEach(() => {
      mockSectionSectionTrimTool = PLAIN;
      mockMapProps.mockClear();
      mockBoundsEdit.mockReset();
      back = stubHardwareBack();
    });

    afterEach(() => {
      back.restore();
      closeHost(KEYSectionTrimTool);
      act(() => useMapSheetStops.setState({ sheets: {}, presenters: {} }));
    });

    describe('the edit bounds tool on the section map', () => {
      it('puts the sheet away and draws the bar with the handles over the full map', async () => {
        const card = await openMap();
        expect(screen.queryByTestId('map-tool-bar')).toBeNull();

        await act(async () => card.result.current.enterTool());

        expect(present.mock.calls).toEqual([[null]]);
        expect(screen.getByTestId('map-tool-bar')).toBeTruthy();
        expect(screen.getByTestId('section-trim-overlay')).toBeTruthy();
        expect(lastMapProps().trimRange).toEqual({ start: 0, end: LINE.length - 1 });
      });

      it('presents the sheet at Half again on Cancel and takes the bar away', async () => {
        const card = await openMap();
        await act(async () => card.result.current.enterTool());

        await act(async () => fireEvent.press(screen.getByTestId('section-trim-cancel')));

        expect(present.mock.calls).toEqual([[null], [MAP_SHEET_HALF_STOP]]);
        expect(screen.queryByTestId('map-tool-bar')).toBeNull();
        expect(lastMapProps().trimRange).toBeNull();
      });

      it('presents the sheet at the stop it had once Save has written the bounds', async () => {
        mockBoundsEdit.mockResolvedValue([]);
        const card = await openMap();
        await act(async () =>
          card.result.current.onDetentChanged({ index: MAP_SHEET_PEEK_STOP, isStable: true })
        );
        await act(async () => card.result.current.enterTool());

        // A narrower range than the stored one is a trim worth saving.
        await act(async () => fireEvent.press(screen.getByLabelText('sections.trimStartLater')));
        await act(async () => fireEvent.press(screen.getByTestId('section-trim-confirm')));

        expect(mockBoundsEdit).toHaveBeenCalledWith(
          expect.objectContaining({ kind: 'trim', sectionId: 'orchard-climb', startIndex: 1 })
        );
        expect(present).toHaveBeenLastCalledWith(MAP_SHEET_PEEK_STOP);
        expect(screen.queryByTestId('map-tool-bar')).toBeNull();
      });

      it('ends the tool on back as Cancel does', async () => {
        const card = await openMap();
        await act(async () => card.result.current.enterTool());

        await act(async () => {
          expect(back.press()).toBe(true);
        });

        expect(present).toHaveBeenLastCalledWith(MAP_SHEET_HALF_STOP);
        expect(screen.queryByTestId('map-tool-bar')).toBeNull();
      });

      it('presents the sheet again at once for a section with no line to edit', async () => {
        mockSectionSectionTrimTool = { ...PLAIN, polyline: [] };
        const card = await openMap();

        await act(async () => card.result.current.enterTool());

        expect(present.mock.calls).toEqual([[null], [MAP_SHEET_HALF_STOP]]);
        expect(screen.queryByTestId('map-tool-bar')).toBeNull();
      });
    });
  });
});

vaultDescribe('SectionDetailMap', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('@/features/routes/components/SectionMapView', 1);
    useVariant('@/shared/async/useAfterNavigationTransition', 1);
    useVariant('@/features/routes/hooks/useSectionDetailData', 1);
    useVariant('@/features/routes/hooks/useSectionDataRefresh', 2);
    useVariant('@/shared/native/engine', 2);
    useVariant('react-native-iap', 0);
    useVariant('@/features/strength/hooks/useStrengthScreenData', 1);
    useVariant('@/shared/app/TopSafeAreaContext', 1);
    useVariant('@/features/stats/hooks/useBestEfforts', 1);
    useVariant('@/shared/app/useAthlete', 1);
    useVariant('@/features/settings/stores/MapPreferencesContext', 0);
    useVariant('@/shared/app', 0);
    useVariant('expo-location', 0);
  });

  describe('SectionDetailMap.knownShapeWaitsHoldTheirGeometry', () => {
    beforeAll(() => {
      useVariant('veloqrs', 0);
      useVariant('react-native-iap', 0);
      useVariant('@/features/routes/components/SectionMapView', 1);
      useVariant('@/shared/native/engine', 2);
      useVariant('@/shared/async/useAfterNavigationTransition', 1);
      useVariant('@/features/strength/hooks/useStrengthScreenData', 1);
      useVariant('@/shared/app/TopSafeAreaContext', 1);
      useVariant('@/features/stats/hooks/useBestEfforts', 1);
      useVariant('@/shared/app/useAthlete', 1);
      useVariant('@/features/settings/stores/MapPreferencesContext', 0);
      useVariant('@/shared/app', 0);
      useVariant('expo-location', 0);
      useVariant('@/features/routes/hooks/useSectionDetailData', 1);
      useVariant('@/features/routes/hooks/useSectionDataRefresh', 2);
    });

    /**
     * Scenario: a first load of content whose shape is known (the section's
     * map, a list of bests, the weekly stats grid, the strength body diagram) drew
     * a spinner in a box sized by its padding, so the content pushed everything
     * below it down when it arrived.
     *
     * Expected behaviour: each wait draws a placeholder in the shape of what
     * replaces it, and no spinner.
     */

    // The map waits on the host route's push, which this suite has no navigator to make.

    describe('the section map before it mounts', () => {
      it('shimmers over the whole window rather than spinning', async () => {
        await render(withQueries(<SectionDetailMap sectionId={SECTION.id} />));

        const skeleton = screen.getByTestId('section-map-skeleton');
        expect(skeleton).toHaveStyle({ flex: 1 });
        expectNoSpinner();
      });
    });

    describe('the weekly summary while its totals load', () => {
      it('draws the four-cell stats grid as placeholders', async () => {
        await render(
          withQueries(
            <WithScreenRead>{(training) => <WeeklySummary training={training} />}</WithScreenRead>
          )
        );

        expect(screen.getByTestId('weekly-summary-skeleton')).toBeTruthy();
        expect(
          screen.getAllByTestId('weekly-summary-skeleton-cell', { includeHiddenElements: true })
        ).toHaveLength(4);
        expectNoSpinner();
      });

      it('sizes each cell to the tile it becomes and leaves nothing under the last row', async () => {
        await render(
          withQueries(
            <WithScreenRead>{(training) => <WeeklySummary training={training} />}</WithScreenRead>
          )
        );

        const cells = screen.getAllByTestId('weekly-summary-skeleton-cell', {
          includeHiddenElements: true,
        });
        const [value, label] = within(cells[0]!).UNSAFE_getAllByType(Shimmer);
        expect(value!.props.height).toBe(typography.statsValue.lineHeight);
        expect(label!.props.height).toBe(typography.label.lineHeight);
        const cellStyle = StyleSheet.flatten(cells[3]!.props.style);
        expect(cellStyle.marginBottom).toBeUndefined();
        expect(StyleSheet.flatten(cells[0]!.parent!.parent!.props.style)).toMatchObject({
          rowGap: spacing.sm,
        });
      });
    });

    describe('the strength tab on its first read', () => {
      it('draws the body diagram card as a placeholder', async () => {
        await render(<StrengthTab />);

        expect(screen.getByTestId('strength-body-skeleton')).toBeTruthy();
        expectNoSpinner();
      });
    });

    describe('the Best Efforts screen on its first read', () => {
      it('draws placeholder rows in every sport card and the climbing cards', async () => {
        useDebugStore.setState({ experimentalFeatures: { climbingBests: true } });
        await render(<BestEffortsScreen />);

        for (const sport of ['Cycling', 'Running', 'Swimming']) {
          const card = screen.getByTestId(`best-efforts-section-${sport}`);
          expect(within(card).getByTestId('best-effort-rows-skeleton')).toBeTruthy();
        }
        expect(
          within(screen.getByTestId('best-efforts-climbing-Cycling')).getByTestId(
            'best-effort-rows-skeleton'
          )
        ).toBeTruthy();
        expectNoSpinner();
      });
    });
  });

  describe('SectionDetailMap.sectionMapLegendInset', () => {
    beforeAll(() => {
      useVariant('veloqrs', 2);
      useVariant('react-native-iap', 0);
      useVariant('@/features/routes/components/SectionMapView', 2);
      useVariant('@/shared/native/engine', 0);
      useVariant('@/shared/async/useAfterNavigationTransition', 0);
      useVariant('@/features/strength/hooks/useStrengthScreenData', 0);
      useVariant('@/shared/app/TopSafeAreaContext', 0);
      useVariant('@/features/stats/hooks/useBestEfforts', 0);
      useVariant('@/shared/app/useAthlete', 0);
      useVariant('@/features/settings/stores/MapPreferencesContext', 1);
      useVariant('@/shared/app', 1);
      useVariant('expo-location', 1);
      useVariant('@/features/routes/hooks/useSectionDetailData', 0);
      useVariant('@/features/routes/hooks/useSectionDataRefresh', 3);
    });

    /**
     * Scenario: the app draws edge to edge, so the section's map starts at
     * y = 0 and runs under the status bar and the transparent native header. The
     * legend and the map controls are positioned inside the map, so placed from a
     * guessed header row they sit partly under the bar, which takes the touches
     * there: 56 dp below the inset on Android.
     *
     * Expected behaviour: everything the map floats over its own top clears the
     * header's measured bottom edge.
     */

    // The map mounts once the screen has settled, which these cases take as done.

    beforeEach(() => {
      const key = openHost('section', mockSectionSectionDetailMap.id);
      detailCardWriter(key, 0).selectAttempt(null, POLYLINE);
    });

    afterEach(() => closeHost(`section:${mockSectionSectionDetailMap.id}`));

    describe('the section map keeps its overlays out from under the header', () => {
      const headerBottom = INSET_TOP + ANDROID_TOOLBAR_HEIGHT;

      it('drops the legend below the measured header', async () => {
        await renderHeader(headerBottom);

        expect(topOf('section-map-legend')).toBeGreaterThanOrEqual(headerBottom);
      });

      it('drops the map controls below the same edge, rather than a fixed guess', async () => {
        await renderHeader(headerBottom);

        expect(topOf('section-map-controls')).toBeGreaterThanOrEqual(headerBottom);
      });

      it('follows the header when it grows, as it does in a larger font', async () => {
        const tallHeader = headerBottom + 32;
        await renderHeader(tallHeader);

        expect(topOf('section-map-legend')).toBeGreaterThanOrEqual(tallHeader);
        expect(topOf('section-map-controls')).toBeGreaterThanOrEqual(tallHeader);
      });
    });
  });
});
