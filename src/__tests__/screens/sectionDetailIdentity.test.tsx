import { act, render, renderHook } from '@testing-library/react-native';
import { sectionCardInHost } from '../__shared__/sectionCardInHost';
import { mapSheetHostKey } from '@/shared/app/mapSheetHost';
import { useMapSheetStop, useMapSheetStops } from '@/shared/app/mapSheetStop';
import { settleVariants, useVariant } from '../__shared__/moduleVariants';

jest.mock('veloqrs', () =>
  require('../__shared__/moduleVariants').variants('veloqrs', [
    () => require('../__shared__/veloqrsStub').withOverrides(),
  ])
);

jest.mock('expo-router', () =>
  require('../__shared__/moduleVariants').variants('expo-router', [
    () => ({
      ...jest.requireActual('expo-router'),
      useIsFocused: () => true,
      useLocalSearchParams: () => mockSearchParams,
      useFocusEffect: () => {},
      useNavigation: () => ({ getParent: () => undefined }),
      router: { back: jest.fn(), push: jest.fn(), replace: jest.fn() },
    }),
    () => jest.requireActual('expo-router'),
  ])
);

jest.mock('react-i18next', () =>
  require('../__shared__/moduleVariants').variants('react-i18next', [
    () => require('../__shared__/i18nMock').keysOnly(),
    () => jest.requireActual('react-i18next'),
  ])
);

jest.mock('@/shared/ui/withScreenBoundary', () =>
  require('../__shared__/moduleVariants').variants('@/shared/ui/withScreenBoundary', [
    () => ({
      withScreenBoundary: (component: unknown) => component,
    }),
    () => jest.requireActual('@/shared/ui/withScreenBoundary'),
  ])
);

jest.mock('@/shared/app', () =>
  require('../__shared__/moduleVariants').variants('@/shared/app', [
    () => ({ useTheme: () => ({ isDark: false }) }),
    () => jest.requireActual('@/shared/app'),
  ])
);

jest.mock('@/shared/app/useCacheDays', () =>
  require('../__shared__/moduleVariants').variants('@/shared/app/useCacheDays', [
    () => ({ useCacheDays: () => 90 }),
    () => jest.requireActual('@/shared/app/useCacheDays'),
  ])
);

jest.mock('@/shared/native/engine', () =>
  require('../__shared__/moduleVariants').variants('@/shared/native/engine', [
    () => ({ isEngineReady: () => true }),
    () => jest.requireActual('@/shared/native/engine'),
  ])
);

jest.mock('@/shared/debug/renderTimer', () =>
  require('../__shared__/moduleVariants').variants('@/shared/debug/renderTimer', [
    () => ({ logScreenRender: () => () => {} }),
    () => jest.requireActual('@/shared/debug/renderTimer'),
  ])
);

jest.mock('@/shared/debug/flowTiming', () =>
  require('../__shared__/moduleVariants').variants('@/shared/debug/flowTiming', [
    () => ({
      FLOW_SECTION_OPEN: 'section-open',
      completeFlowAfterFrame: (name: string) => mockCompleteFlowAfterFrame(name),
    }),
    () => jest.requireActual('@/shared/debug/flowTiming'),
  ])
);

jest.mock('@/shared/debug/useFFITimer', () =>
  require('../__shared__/moduleVariants').variants('@/shared/debug/useFFITimer', [
    () => ({
      useFFITimer: () => ({ getPageMetrics: () => ({}) }),
    }),
    () => jest.requireActual('@/shared/debug/useFFITimer'),
  ])
);

jest.mock('@/shared/async/useAfterNavigationTransition', () =>
  require('../__shared__/moduleVariants').variants('@/shared/async/useAfterNavigationTransition', [
    () => ({
      useAfterNavigationTransition: () => {},
    }),
    () => jest.requireActual('@/shared/async/useAfterNavigationTransition'),
  ])
);

jest.mock('@/shared/ui', () =>
  require('../__shared__/moduleVariants').variants('@/shared/ui', [
    () => {
      const { createElement } = jest.requireActual('react');
      const { Pressable } = jest.requireActual('react-native');
      return {
        Button: ({
          testID,
          onPress,
          disabled,
        }: {
          testID?: string;
          onPress?: () => void;
          disabled?: boolean;
        }) => createElement(Pressable, { testID, onPress, disabled }),
        ErrorState: () => null,
        EmptyState: () => null,
        useBottomClearance: () => 0,
        useScrollEndInset: () => 0,
      };
    },
    () => jest.requireActual('@/shared/ui'),
  ])
);

jest.mock('@/shared/app/exportSheet', () =>
  require('../__shared__/moduleVariants').variants('@/shared/app/exportSheet', [
    () => ({
      openExportSheet: (input: unknown) => mockOpenExportSheet(input),
    }),
    () => jest.requireActual('@/shared/app/exportSheet'),
  ])
);

jest.mock('@/features/settings', () =>
  require('../__shared__/moduleVariants').variants('@/features/settings', [
    () => ({
      useDebugStore: (select: (s: { enabled: boolean }) => unknown) => select({ enabled: false }),
    }),
    () => jest.requireActual('@/features/settings'),
  ])
);

jest.mock('@/features/routes/components', () =>
  require('../__shared__/moduleVariants').variants('@/features/routes/components', [
    () => mockRoutes(),
    () => jest.requireActual('@/features/routes/components'),
  ])
);

jest.mock('@/features/routes/components/section', () =>
  require('../__shared__/moduleVariants').variants('@/features/routes/components/section', [
    () => mockRoutes(),
    () => jest.requireActual('@/features/routes/components/section'),
  ])
);

jest.mock('@/features/routes/stores/RouteSettingsStore', () =>
  require('../__shared__/moduleVariants').variants('@/features/routes/stores/RouteSettingsStore', [
    () => mockRoutes(),
    () => jest.requireActual('@/features/routes/stores/RouteSettingsStore'),
  ])
);

jest.mock('@/features/routes/hooks', () =>
  require('../__shared__/moduleVariants').variants('@/features/routes/hooks', [
    () => mockRoutes(),
    () => jest.requireActual('@/features/routes/hooks'),
  ])
);

jest.mock('@/features/routes/hooks/useSectionActions', () =>
  require('../__shared__/moduleVariants').variants('@/features/routes/hooks/useSectionActions', [
    () => mockRoutes(),
    () => jest.requireActual('@/features/routes/hooks/useSectionActions'),
  ])
);

jest.mock('@/features/routes/hooks/useSectionDetailData', () =>
  require('../__shared__/moduleVariants').variants('@/features/routes/hooks/useSectionDetailData', [
    () => mockRoutes(),
    () => jest.requireActual('@/features/routes/hooks/useSectionDetailData'),
  ])
);

jest.mock('@/features/routes/hooks/useSectionDataRefresh', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/routes/hooks/useSectionDataRefresh',
    [() => mockRoutes(), () => jest.requireActual('@/features/routes/hooks/useSectionDataRefresh')]
  )
);

jest.mock('@/features/routes/hooks/useSectionUIState', () =>
  require('../__shared__/moduleVariants').variants('@/features/routes/hooks/useSectionUIState', [
    () => mockRoutes(),
    () => jest.requireActual('@/features/routes/hooks/useSectionUIState'),
  ])
);

jest.mock('@/features/routes/hooks/useSectionMergeFlow', () =>
  require('../__shared__/moduleVariants').variants('@/features/routes/hooks/useSectionMergeFlow', [
    () => mockRoutes(),
    () => jest.requireActual('@/features/routes/hooks/useSectionMergeFlow'),
  ])
);

jest.mock('@/features/routes/hooks/useSectionLedger', () =>
  require('../__shared__/moduleVariants').variants('@/features/routes/hooks/useSectionLedger', [
    () => mockRoutes(),
    () => jest.requireActual('@/features/routes/hooks/useSectionLedger'),
  ])
);

jest.mock('@/features/routes/hooks/useSectionPerformances', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/routes/hooks/useSectionPerformances',
    [() => mockRoutes(), () => jest.requireActual('@/features/routes/hooks/useSectionPerformances')]
  )
);

jest.mock('@/features/routes/hooks/useSectionLaps', () =>
  require('../__shared__/moduleVariants').variants('@/features/routes/hooks/useSectionLaps', [
    () => mockRoutes(),
    () => jest.requireActual('@/features/routes/hooks/useSectionLaps'),
  ])
);

jest.mock('@/features/routes/lib/sectionSport', () =>
  require('../__shared__/moduleVariants').variants('@/features/routes/lib/sectionSport', [
    () => mockRoutes(),
    () => jest.requireActual('@/features/routes/lib/sectionSport'),
  ])
);

jest.mock('@/features/routes/lib/rescanRefusal', () =>
  require('../__shared__/moduleVariants').variants('@/features/routes/lib/rescanRefusal', [
    () => mockRoutes(),
    () => jest.requireActual('@/features/routes/lib/rescanRefusal'),
  ])
);

jest.mock('@/features/routes/constants', () =>
  require('../__shared__/moduleVariants').variants('@/features/routes/constants', [
    () => mockRoutes(),
    () => jest.requireActual('@/features/routes/constants'),
  ])
);

let mockScreenOptions: Record<string, unknown> = {};

const SectionDetailScreen = sectionCardInHost((options) => {
  mockScreenOptions = { ...mockScreenOptions, ...options };
});

let mockSearchParams: Record<string, string> = { id: 'sec-1' };

const mockCompleteFlowAfterFrame = jest.fn();

const mockOpenExportSheet = jest.fn();

const mockSection = {
  id: 'sec-1',
  name: 'Ridge climb',
  sectionType: 'auto',
  sportTypes: ['Ride'],
  polyline: [] as { lat: number; lng: number }[],
  distanceMeters: 1200,
  activityIds: ['a1'],
  activityPortions: [{ activityId: 'a1' }],
  visitCount: 3,
};

const mockDetail = {
  section: mockSection,
  activityMetrics: [],
  mapSignatures: [],
  excludedActivityIds: ['a2'],
  historyCount: 0,
  geometryVersions: [],
  pinnedVersion: null,
  mergeCandidates: [],
  hasOriginalBounds: false,
  missingTimeStreamIds: [],
  activityCount: 1,
  blocks: [
    { id: 'performance', shown: true, anchor: true },
    { id: 'efforts', shown: true, anchor: false },
  ],
};

// One ledger slice for the life of the test, as the engine read hands the same one back.
const mockLedgerBundle = { geometryVersions: [], pinnedVersion: null };

const mockUseSectionLedger = jest.fn((..._args: unknown[]) => ({
  pinnedVersion: null,
  versionPolyline: () => [],
}));

const mockUseSectionTimeStreamSync = jest.fn((..._args: unknown[]) => ({
  ready: true,
  error: undefined,
  outstanding: 0,
  refetch: () => {},
}));

const mockUseSectionActions = jest.fn((_options: Record<string, unknown>) => ({}));

let capturedContentArea:
  { streams?: unknown; bestForwardIsRecord?: boolean; bestReverseIsRecord?: boolean } | undefined;

let mockSelectedSport: string | undefined;

const mockUseSectionDetailPerformance = jest.fn(
  (..._args: unknown[]): { data: unknown; error: unknown } => ({
    data: undefined,
    error: undefined,
  })
);

function mockRoutes() {
  const React = require('react');
  const noop = () => {};
  const component = () => null;
  const useRouteSettings = (select: (s: unknown) => unknown) =>
    select({ settings: { enabled: true } });
  useRouteSettings.getState = () => ({ setEnabled: noop });
  return {
    useRouteSettings,
    sectionDetailStyles: new Proxy({}, { get: () => ({}) }),
    RANGE_DAYS: jest.requireActual('@/features/routes/constants').RANGE_DAYS,
    EMPTY_PERFORMANCE_VIEW: {
      records: [],
      bestForwardRecord: undefined,
      bestReverseRecord: undefined,
      forwardStats: undefined,
      reverseStats: undefined,
    },
    toPerformanceRecord: (record: unknown) => record,
    toPerformanceView: () => mockRoutes().EMPTY_PERFORMANCE_VIEW,
    hasPartialExclusion: () => false,
    isSportOffered: () => true,
    rescanRefusalKey: () => null,
    sportMenuOptions: () => [],
    sportCountFor: () => undefined,
    sectionStreamsState: jest.requireActual(
      '@/features/routes/components/section/SectionPerformanceSection'
    ).sectionStreamsState,
    useSectionDetailData: () => ({
      data: mockDetail,
      status: 'ready',
      retirement: undefined,
      ledger: mockLedgerBundle,
    }),
    useSectionDetailPerformance: (...args: unknown[]) => mockUseSectionDetailPerformance(...args),
    useSectionTimeStreamSync: (...args: unknown[]) => mockUseSectionTimeStreamSync(...args),
    useSectionChartData: () => ({ chartData: [] }),
    useSectionChartDataEnriched: () => ({ calendarSummary: null, combinedChartData: [] }),
    useSectionLedger: (...args: unknown[]) => mockUseSectionLedger(...args),
    useSectionDataRefresh: mockUseSectionDataRefresh,
    // The real range state, so the initial range the card passes is the one it opens on.
    useSectionUIState: (...args: unknown[]) => ({
      ...jest.requireActual('@/features/routes/hooks/useSectionUIState').useSectionUIState(...args),
      selectedSportType: mockSelectedSport,
      setSelectedSportType: noop,
    }),
    // The optimistic name lives inside this hook, as in the real one, so a
    // save re-renders the card through it.
    useSectionActions: (options: Record<string, unknown>) => {
      mockUseSectionActions(options);
      const [customName, setCustomName] = React.useState(null as string | null);
      return { customName, handleSaveName: setCustomName };
    },
    DataRangeFooter: component,
    DetailFallback: component,
    SectionOverflowMenu: () => null,
    SectionWaitingNotice: () => null,
    SectionContentArea: (props: {
      children?: unknown;
      performance: {
        onActivitySelect: (activityId: string | null) => void;
        streams?: unknown;
        bestForwardIsRecord?: boolean;
        bestReverseIsRecord?: boolean;
      };
    }) => {
      capturedContentArea = props.performance;
      return props.children;
    },
    SectionDebugPanel: component,
    DetailCardLinks: jest.requireActual('@/features/routes/components/section/DetailCardLinks')
      .DetailCardLinks,
    DirectionLines: () => null,
    useSectionMergeFlow: () => noop,
    sectionHeroName: jest.requireActual('@/features/routes/components/section/SectionHeader')
      .sectionHeroName,
    SectionHeader: (_props: { onSaveName: (name: string) => void }) => {
      return null;
    },
  };
}

const mockHandleTrimRefresh = () => {};

function mockUseSectionDataRefresh() {
  return { section: mockSection, sectionRefreshKey: 0, handleTrimRefresh: mockHandleTrimRefresh };
}

afterAll(settleVariants);

describe('sectionDetailIdentity', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('expo-router', 0);
    useVariant('react-i18next', 0);
    useVariant('@/shared/ui/withScreenBoundary', 0);
    useVariant('@/shared/app', 0);
    useVariant('@/shared/app/useCacheDays', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('@/shared/debug/renderTimer', 0);
    useVariant('@/shared/debug/flowTiming', 0);
    useVariant('@/shared/debug/useFFITimer', 0);
    useVariant('@/shared/async/useAfterNavigationTransition', 0);
    useVariant('@/shared/ui', 0);
    useVariant('@/shared/app/exportSheet', 0);
    useVariant('@/features/settings', 0);
    useVariant('@/features/routes/components', 0);
    useVariant('@/features/routes/components/section', 0);
    useVariant('@/features/routes/stores/RouteSettingsStore', 0);
    useVariant('@/features/routes/hooks', 0);
    useVariant('@/features/routes/hooks/useSectionActions', 0);
    useVariant('@/features/routes/hooks/useSectionDetailData', 0);
    useVariant('@/features/routes/hooks/useSectionDataRefresh', 0);
    useVariant('@/features/routes/hooks/useSectionUIState', 0);
    useVariant('@/features/routes/hooks/useSectionMergeFlow', 0);
    useVariant('@/features/routes/hooks/useSectionLedger', 0);
    useVariant('@/features/routes/hooks/useSectionPerformances', 0);
    useVariant('@/features/routes/hooks/useSectionLaps', 0);
    useVariant('@/features/routes/lib/sectionSport', 0);
    useVariant('@/features/routes/lib/rescanRefusal', 0);
    useVariant('@/features/routes/constants', 0);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  /**
   * Scenario: an insight opens the section, and the page is opened with the insights origin.
   *
   * Expected behaviour: the page opens on All time, so the performance read is asked for no day
   * limit. Opened with no origin, it opens on the default window.
   */

  describe('section detail opening range', () => {
    beforeEach(() => {
      jest.clearAllMocks();
      mockSelectedSport = undefined;
      mockSearchParams = { id: 'sec-1' };
    });

    it('opens on All time from the insights origin', async () => {
      mockSearchParams = { id: 'sec-1', origin: 'insights' };
      await render(<SectionDetailScreen />);
      await act(async () => {});

      expect(mockUseSectionDetailPerformance.mock.calls.at(-1)?.[1]).toBe(0);
    });
  });

  /**
   * Scenario: offline, the wait for the section's time streams ended with two
   * activities still missing, and the performance read named its best the
   * record from the activities it had.
   *
   * Expected behaviour: the content area is told the streams are partial, with
   * the count and a retry, and is handed no record flag in either direction.
   */

  describe('section detail with time streams missing', () => {
    beforeEach(() => {
      jest.clearAllMocks();
      capturedContentArea = undefined;
      mockSelectedSport = undefined;
    });

    function readNamingRecords() {
      mockUseSectionDetailPerformance.mockImplementation(() => ({
        data: {
          sportType: 'Ride',
          sportCounts: [{ sportType: 'Ride', count: 3 }],
          bestEfforts: { forward: [], reverse: [] },
          progress: {},
          performances: {},
          chartData: { points: [] },
          excludedPoints: [],
          lapRecords: [],
          bestForwardIsRecord: true,
          bestReverseIsRecord: true,
        },
        error: undefined,
      }));
    }

    it('hands the partial state and holds back the record flags', async () => {
      readNamingRecords();
      const refetch = jest.fn();
      mockUseSectionTimeStreamSync.mockImplementation(() => ({
        ready: true,
        error: undefined,
        outstanding: 2,
        refetch,
      }));

      await render(<SectionDetailScreen />);
      await act(async () => {});

      expect(capturedContentArea?.streams).toEqual({
        status: 'partial',
        outstanding: 2,
        onRetry: refetch,
      });
      expect(capturedContentArea?.bestForwardIsRecord).toBe(false);
      expect(capturedContentArea?.bestReverseIsRecord).toBe(false);
    });

    it('passes the record flags through once every stream is stored', async () => {
      readNamingRecords();
      mockUseSectionTimeStreamSync.mockImplementation(() => ({
        ready: true,
        error: undefined,
        outstanding: 0,
        refetch: () => {},
      }));

      await render(<SectionDetailScreen />);
      await act(async () => {});

      expect((capturedContentArea?.streams as { status: string }).status).toBe('ready');
      expect(capturedContentArea?.bestForwardIsRecord).toBe(true);
    });
  });

  /**
   * Scenario: the athlete exports a section from its detail page.
   *
   * Expected behaviour: the overflow menu's Export entry opens the export sheet for the section by
   * its id, so the engine writes the stored line under the name the section is shown by, and the
   * entry is absent for a section with no line.
   */

  describe('section detail export', () => {
    beforeEach(() => {
      jest.clearAllMocks();
      mockSearchParams = { id: 'sec-1' };
      mockSelectedSport = undefined;
      mockSection.polyline = [
        { lat: 46.5, lng: 6.6 },
        { lat: 46.501, lng: 6.6 },
      ];
    });

    afterEach(() => {
      mockSection.polyline = [];
    });

    /** The header's overflow menu element, whose handlers the card hands it. */
    async function overflowMenuProps() {
      await render(<SectionDetailScreen />);
      await act(async () => {});
      const header = (
        mockScreenOptions.headerRight as () => { props: { onOpenExport?: () => void } }
      )();
      return header.props;
    }

    it('hands the overflow menu an export that opens the sheet for the section by its id', async () => {
      const { onOpenExport } = await overflowMenuProps();

      onOpenExport?.();

      expect(mockOpenExportSheet).toHaveBeenCalledTimes(1);
      expect(mockOpenExportSheet.mock.calls[0]?.[0]).toMatchObject({
        subject: 'section',
        id: 'sec-1',
      });
    });

    it('hands the overflow menu no export when the section has no line', async () => {
      mockSection.polyline = [];

      expect((await overflowMenuProps()).onOpenExport).toBeUndefined();
    });
  });

  /**
   * Scenario: Edit bounds runs on the map with the sheet put away, and the header above the map
   * still named the section and offered its overflow menu, Delete included.
   *
   * Expected behaviour: while the tool runs the header is titled for the tool and has no overflow
   * menu, and the section's own header returns when the tool ends.
   */

  describe('section detail header while a tool runs', () => {
    beforeEach(() => {
      jest.clearAllMocks();
      mockScreenOptions = {};
      mockSearchParams = { id: 'sec-1' };
      mockSection.polyline = [
        { lat: 46.5, lng: 6.6 },
        { lat: 46.501, lng: 6.6 },
      ];
    });

    afterEach(() => {
      mockSection.polyline = [];
      act(() => useMapSheetStops.setState({ sheets: {}, presenters: {} }));
    });

    it('titles the header for the tool and drops the overflow menu, then restores both', async () => {
      await render(<SectionDetailScreen />);
      await act(async () => {});
      const stop = renderHook(() => useMapSheetStop(mapSheetHostKey('section', 'sec-1')));
      const menuBefore = (mockScreenOptions.headerRight as () => unknown)();
      expect(mockScreenOptions.title).toBe('Ridge climb');
      expect(menuBefore).not.toBeNull();

      await act(async () => stop.result.current.enterTool());

      expect(mockScreenOptions.title).toBe('sections.editBounds');
      expect((mockScreenOptions.headerRight as () => unknown)()).toBeNull();

      await act(async () => stop.result.current.leaveTool());

      expect(mockScreenOptions.title).toBe('Ridge climb');
      expect((mockScreenOptions.headerRight as () => unknown)()).not.toBeNull();
    });
  });
});
