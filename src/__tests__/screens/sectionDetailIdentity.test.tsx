import React from 'react';
import { act, render, renderHook } from '@testing-library/react-native';
import { Platform, ScrollView } from 'react-native';
import { sectionCardInHost } from '../__shared__/sectionCardInHost';
import { sheetScrollHandsOff } from '../__shared__/sheetScrollPlacement';
import {
  mapSheetHostKey,
  topCard,
  useMapSheetHosts,
  closeHost,
  closeMapSheetHost,
  openHost,
  openMapSheetHost,
  patchCard,
  patchHostCard,
  patchHostTopCard,
  patchTopCard,
  hostTerrain3D,
  setHostTerrain3D,
  setTerrain3D,
  popCard,
  popHostCard,
  pushCard,
  pushHostCard,
} from '@/shared/app/mapSheetHost';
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
  history: [],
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
const mockLedgerBundle = { history: [], geometryVersions: [], pinnedVersion: null };

const mockUseSectionLedger = jest.fn((..._args: unknown[]) => ({
  pinnedVersion: null,
  history: [],
  versionPolyline: () => [],
}));

const mockUseSectionTimeStreamSync = jest.fn((..._args: unknown[]) => ({
  ready: true,
  error: undefined,
  outstanding: 0,
  refetch: () => {},
}));

const mockUseSectionActions = jest.fn((_options: Record<string, unknown>) => ({}));

let capturedSaveName: ((name: string) => void) | undefined;

let capturedActivitySelect: ((activityId: string | null) => void) | undefined;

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
    SectionContentArea: (props: {
      children?: unknown;
      performance: {
        onActivitySelect: (activityId: string | null) => void;
        streams?: unknown;
        bestForwardIsRecord?: boolean;
        bestReverseIsRecord?: boolean;
      };
    }) => {
      capturedActivitySelect = props.performance.onActivitySelect;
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
    SectionHeader: (props: { onSaveName: (name: string) => void }) => {
      capturedSaveName = props.onSaveName;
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
   * Scenario: the section's card hands its hooks values it builds from the
   * engine's bundle. Built inline, a fresh object per render defeated their
   * memoisation on every render, and a rename save renders the card through
   * the optimistic name the actions hook holds.
   *
   * Expected behaviour: a re-render with the same bundle passes the same section,
   * refresh callback and excluded-id list to `useSectionActions`, the same ledger
   * to `useSectionLedger` and the same id lists to `useSectionTimeStreamSync`, so
   * those hooks' memoisation holds across a rename. A pick in the chart is the
   * card's state in the host's entry, where the map reads it.
   */

  // The options the card hands its host's navigation item, merged in order.

  // One bundle for the life of the test, as the engine read hands the same one
  // back until the section changes.

  // The card reads its hooks and parts from their own modules, so each is replaced from one set.

  describe('section detail screen', () => {
    beforeEach(() => {
      jest.clearAllMocks();
      capturedSaveName = undefined;
      capturedActivitySelect = undefined;
      mockSelectedSport = undefined;
      mockScreenOptions = {};
      mockSearchParams = { id: 'sec-1' };
    });

    vaultIt("titles its navigation item with the section's name", async () => {
      await render(<SectionDetailScreen />);
      await act(async () => {});
      expect(mockScreenOptions.title).toBe('Ridge climb');
    });

    vaultIt('keeps what it hands its hooks stable across a rename', async () => {
      await render(<SectionDetailScreen />);
      await act(async () => {});

      const actionsBefore = mockUseSectionActions.mock.calls.at(-1)?.[0];
      const ledgerBefore = mockUseSectionLedger.mock.calls.at(-1);
      const streamsBefore = mockUseSectionTimeStreamSync.mock.calls.at(-1);
      expect(actionsBefore?.preComputedExcludedActivityIds).toEqual(['a2']);
      expect(ledgerBefore?.[1]).toEqual({ history: [], geometryVersions: [], pinnedVersion: null });
      expect(streamsBefore?.[0]).toEqual(['a1']);
      const renders = mockUseSectionActions.mock.calls.length;

      await act(async () => {
        capturedSaveName?.('Hill');
      });

      expect(mockUseSectionActions.mock.calls.length).toBeGreaterThan(renders);
      const actionsAfter = mockUseSectionActions.mock.calls.at(-1)?.[0];
      expect(actionsAfter?.section).toBe(actionsBefore?.section);
      expect(actionsAfter?.onSectionRefresh).toBe(actionsBefore?.onSectionRefresh);
      expect(actionsAfter?.preComputedExcludedActivityIds).toBe(
        actionsBefore?.preComputedExcludedActivityIds
      );
      expect(mockUseSectionLedger.mock.calls.at(-1)?.[1]).toBe(ledgerBefore?.[1]);
      expect(mockUseSectionTimeStreamSync.mock.calls.at(-1)?.[0]).toBe(streamsBefore?.[0]);
      expect(mockUseSectionTimeStreamSync.mock.calls.at(-1)?.[1]).toBe(streamsBefore?.[1]);
    });

    vaultIt('keeps the chart in place through a scrub and a dot tap', async () => {
      const scrollTo = jest.spyOn(ScrollView.prototype, 'scrollTo');
      try {
        await render(<SectionDetailScreen />);
        await act(async () => {});
        expect(capturedActivitySelect).toBeDefined();
        scrollTo.mockClear();

        await act(async () => {
          for (const id of ['attempt-a', 'attempt-b', 'attempt-c']) {
            capturedActivitySelect?.(id);
          }
        });
        expect(scrollTo).not.toHaveBeenCalled();

        await act(async () => capturedActivitySelect?.('attempt-d'));
        expect(scrollTo).not.toHaveBeenCalled();
      } finally {
        scrollTo.mockRestore();
      }
    });

    vaultIt(
      'hands a drag in its sheet on Android to the card, before the sheet takes it',
      async () => {
        const realOS = Platform.OS;
        Platform.OS = 'android';
        try {
          const SectionSheet = sectionCardInHost(undefined, { inSheet: true });
          const screen = await render(<SectionSheet />);
          await act(async () => {});
          const tree = screen.toJSON();
          expect(Array.isArray(tree) ? null : tree?.props.testID).toBe('map-sheet');
          expect(sheetScrollHandsOff(tree)).toBe(true);
        } finally {
          Platform.OS = realOS;
        }
      }
    );

    vaultIt(
      'writes a pick in the chart to the card it shows in the host, where the map reads it',
      async () => {
        await render(<SectionDetailScreen />);
        await act(async () => {});

        await act(async () => capturedActivitySelect?.('attempt-e'));

        const card = topCard(useMapSheetHosts.getState().hosts, 'section:sec-1');
        expect(card?.kind).toBe('section');
        expect(card?.state.attemptId).toBe('attempt-e');
      }
    );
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

    vaultIt('opens on the default window with no origin', async () => {
      await render(<SectionDetailScreen />);
      await act(async () => {});

      expect(mockUseSectionDetailPerformance.mock.calls.at(-1)?.[1]).toBe(180);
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
   * Scenario: a section opens while its time streams are still being checked, so
   * the first frame shows the header and no attempt yet.
   *
   * Expected behaviour: the open is timed to the frame after the performance
   * read answers, the one that draws the visits, and once only however often the
   * screen renders after that.
   */

  describe('section detail open timing', () => {
    const performanceRead = {
      data: {
        sportType: 'Ride',
        sportCounts: [{ sportType: 'Ride', count: 3 }],
        bestEfforts: { forward: [], reverse: [] },
        progress: {},
        performances: {},
        chartData: { points: [] },
        excludedPoints: [],
        lapRecords: [],
      },
      error: undefined,
    };

    beforeEach(() => {
      jest.clearAllMocks();
      mockSelectedSport = undefined;
      mockUseSectionTimeStreamSync.mockImplementation(() => ({
        ready: true,
        error: undefined,
        outstanding: 0,
        refetch: () => {},
      }));
    });

    vaultIt('completes at the frame the visits are drawn, not at mount', async () => {
      mockUseSectionDetailPerformance.mockImplementation(() => ({
        data: undefined,
        error: undefined,
      }));
      const screen = await render(<SectionDetailScreen />);
      await act(async () => {});
      expect(mockCompleteFlowAfterFrame).not.toHaveBeenCalled();

      mockUseSectionDetailPerformance.mockImplementation(() => performanceRead);
      await screen.rerender(<SectionDetailScreen />);
      await act(async () => {});
      expect(mockCompleteFlowAfterFrame).toHaveBeenCalledTimes(1);
      expect(mockCompleteFlowAfterFrame).toHaveBeenCalledWith('section-open');

      await act(async () => {
        capturedSaveName?.('Hill');
      });
      expect(mockCompleteFlowAfterFrame).toHaveBeenCalledTimes(1);
    });

    vaultIt('completes on the first frame when the read answers at mount', async () => {
      mockUseSectionDetailPerformance.mockImplementation(() => performanceRead);
      await render(<SectionDetailScreen />);
      await act(async () => {});
      expect(mockCompleteFlowAfterFrame).toHaveBeenCalledTimes(1);
    });

    vaultIt('does not complete while the read has failed', async () => {
      mockUseSectionDetailPerformance.mockImplementation(() => ({
        data: undefined,
        error: new Error('engine closed'),
      }));
      await render(<SectionDetailScreen />);
      await act(async () => {});
      expect(mockCompleteFlowAfterFrame).not.toHaveBeenCalled();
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

vaultDescribe('mapSheetHost', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('expo-router', 1);
    useVariant('react-i18next', 1);
    useVariant('@/shared/ui/withScreenBoundary', 1);
    useVariant('@/shared/app', 1);
    useVariant('@/shared/app/useCacheDays', 1);
    useVariant('@/shared/native/engine', 1);
    useVariant('@/shared/debug/renderTimer', 1);
    useVariant('@/shared/debug/flowTiming', 1);
    useVariant('@/shared/debug/useFFITimer', 1);
    useVariant('@/shared/async/useAfterNavigationTransition', 1);
    useVariant('@/shared/ui', 1);
    useVariant('@/shared/app/exportSheet', 1);
    useVariant('@/features/settings', 1);
    useVariant('@/features/routes/components', 1);
    useVariant('@/features/routes/components/section', 1);
    useVariant('@/features/routes/stores/RouteSettingsStore', 1);
    useVariant('@/features/routes/hooks', 1);
    useVariant('@/features/routes/hooks/useSectionActions', 1);
    useVariant('@/features/routes/hooks/useSectionDetailData', 1);
    useVariant('@/features/routes/hooks/useSectionDataRefresh', 1);
    useVariant('@/features/routes/hooks/useSectionUIState', 1);
    useVariant('@/features/routes/hooks/useSectionMergeFlow', 1);
    useVariant('@/features/routes/hooks/useSectionLedger', 1);
    useVariant('@/features/routes/hooks/useSectionPerformances', 1);
    useVariant('@/features/routes/hooks/useSectionLaps', 1);
    useVariant('@/features/routes/lib/sectionSport', 1);
    useVariant('@/features/routes/lib/rescanRefusal', 1);
    useVariant('@/features/routes/constants', 1);
  });

  /**
   * Scenario: a map detail screen's map and its sheet share the state of the card on show, through
   * one entry per host screen that the host opens on mount and drops on unmount.
   */

  beforeEach(() => useMapSheetHosts.setState({ hosts: {} }));

  describe('a map sheet host entry', () => {
    it('is keyed by the kind and the id', () => {
      expect(mapSheetHostKey('route', 'g_harbour')).toBe('route:g_harbour');
      expect(mapSheetHostKey('section', 'g_harbour')).toBe('section:g_harbour');
    });

    it('opens holding one root card of its own subject with no state', () => {
      const hosts = openMapSheetHost({}, 'route', 'g_harbour');

      expect(hosts['route:g_harbour']?.cards).toEqual([
        { kind: 'route', id: 'g_harbour', params: {}, state: {} },
      ]);
    });

    it('hands what one reader writes to another reading the same key', () => {
      const key = openHost('route', 'g_harbour');

      patchHostTopCard(key, { sport: 'Ride' });

      expect(topCard(useMapSheetHosts.getState().hosts, 'route:g_harbour')?.state).toEqual({
        sport: 'Ride',
      });
    });

    it('keeps one subject apart from another', () => {
      const harbour = openHost('route', 'g_harbour');
      openHost('route', 'g_ridge');

      patchHostTopCard(harbour, { sport: 'Run' });

      expect(topCard(useMapSheetHosts.getState().hosts, 'route:g_ridge')?.state).toEqual({});
    });

    it('is dropped when the host unmounts, so the next open starts with nothing picked', () => {
      const key = openHost('route', 'g_harbour');
      patchHostTopCard(key, { sport: 'Ride' });

      closeHost(key);

      expect(useMapSheetHosts.getState().hosts).toEqual({});
      openHost('route', 'g_harbour');
      expect(topCard(useMapSheetHosts.getState().hosts, key)?.state).toEqual({});
    });

    it('stays while a second screen of the same subject still holds it', () => {
      const opened = openMapSheetHost(
        openMapSheetHost({}, 'route', 'g_harbour'),
        'route',
        'g_harbour'
      );

      const one = closeMapSheetHost(opened, 'route:g_harbour');
      expect(one['route:g_harbour']?.holders).toBe(1);
      expect(closeMapSheetHost(one, 'route:g_harbour')).toEqual({});
    });

    it('closing a host that is not open changes nothing', () => {
      const hosts = openMapSheetHost({}, 'route', 'g_harbour');
      expect(closeMapSheetHost(hosts, 'route:g_ridge')).toBe(hosts);
    });

    it('returns the same hosts for a patch that changes no field, and for a host not open', () => {
      const hosts = patchTopCard(openMapSheetHost({}, 'route', 'g_harbour'), 'route:g_harbour', {
        sport: 'Ride',
      });

      expect(patchTopCard(hosts, 'route:g_harbour', { sport: 'Ride' })).toBe(hosts);
      expect(patchTopCard(hosts, 'route:g_ridge', { sport: 'Run' })).toBe(hosts);
    });
  });

  describe('a map sheet host card stack', () => {
    const KEY = 'route:g_harbour';

    it('pushes a card on top of the root with its params and no state', () => {
      const hosts = pushCard(openMapSheetHost({}, 'route', 'g_harbour'), KEY, {
        kind: 'section',
        id: 's_quay',
        params: { activityId: 'a_tide' },
      });

      expect(hosts[KEY]?.cards).toEqual([
        { kind: 'route', id: 'g_harbour', params: {}, state: {} },
        { kind: 'section', id: 's_quay', params: { activityId: 'a_tide' }, state: {} },
      ]);
      expect(topCard(hosts, KEY)?.id).toBe('s_quay');
    });

    it('writes to the card on top, leaving the card below as it was', () => {
      let hosts = patchTopCard(openMapSheetHost({}, 'route', 'g_harbour'), KEY, {
        attemptId: 'a_dawn',
      });
      hosts = pushCard(hosts, KEY, { kind: 'section', id: 's_quay' });

      hosts = patchTopCard(hosts, KEY, { attemptId: 'a_dusk' });

      expect(hosts[KEY]?.cards.map((card) => card.state)).toEqual([
        { attemptId: 'a_dawn' },
        { attemptId: 'a_dusk' },
      ]);
    });

    it('pops back to the card below with its own state as it was', () => {
      let hosts = patchTopCard(openMapSheetHost({}, 'route', 'g_harbour'), KEY, {
        attemptId: 'a_dawn',
        mapCamera: { zoom: 13 },
      });
      hosts = patchTopCard(pushCard(hosts, KEY, { kind: 'section', id: 's_quay' }), KEY, {
        attemptId: 'a_dusk',
      });

      hosts = popCard(hosts, KEY);

      expect(hosts[KEY]?.cards).toHaveLength(1);
      expect(topCard(hosts, KEY)).toEqual({
        kind: 'route',
        id: 'g_harbour',
        params: {},
        state: { attemptId: 'a_dawn', mapCamera: { zoom: 13 } },
      });
    });

    it('never pops the root card, and changes nothing for a host not open', () => {
      const hosts = openMapSheetHost({}, 'route', 'g_harbour');

      expect(popCard(hosts, KEY)).toBe(hosts);
      expect(popCard(hosts, 'route:g_ridge')).toBe(hosts);
      expect(pushCard(hosts, 'route:g_ridge', { kind: 'section', id: 's_quay' })).toBe(hosts);
    });

    it('pops one card at a time from a deeper stack', () => {
      let hosts = openMapSheetHost({}, 'route', 'g_harbour');
      hosts = pushCard(hosts, KEY, { kind: 'section', id: 's_quay' });
      hosts = pushCard(hosts, KEY, { kind: 'route', id: 'g_ridge' });

      hosts = popCard(hosts, KEY);
      expect(hosts[KEY]?.cards.map((card) => card.id)).toEqual(['g_harbour', 's_quay']);
      hosts = popCard(hosts, KEY);
      expect(hosts[KEY]?.cards.map((card) => card.id)).toEqual(['g_harbour']);
      expect(popCard(hosts, KEY)).toBe(hosts);
    });

    it('writes a card below the top by its place, so a card kept under another writes its own', () => {
      let hosts = openMapSheetHost({}, 'route', 'g_harbour');
      hosts = pushCard(hosts, KEY, { kind: 'section', id: 's_quay' });

      hosts = patchCard(hosts, KEY, 0, { deltaLine: 'forward' });

      expect(hosts[KEY]?.cards.map((card) => card.state)).toEqual([{ deltaLine: 'forward' }, {}]);
      expect(patchCard(hosts, KEY, 0, { deltaLine: 'forward' })).toBe(hosts);
      expect(patchCard(hosts, KEY, 2, { deltaLine: 'reverse' })).toBe(hosts);
    });

    it('drives the shared store through its push, pop and patch', () => {
      const key = openHost('route', 'g_harbour');

      pushHostCard(key, { kind: 'section', id: 's_quay' });
      patchHostCard(key, 0, { sport: 'Ride' });
      expect(useMapSheetHosts.getState().hosts[key]?.cards).toHaveLength(2);

      popHostCard(key);
      popHostCard(key);
      expect(topCard(useMapSheetHosts.getState().hosts, key)?.state).toEqual({ sport: 'Ride' });
    });
  });

  describe('a host 3D mode', () => {
    it('reads on a card pushed after it was set, and again after the pop', () => {
      const key = openHost('activity', 'a1');
      setHostTerrain3D(key, true);

      pushHostCard(key, { kind: 'section', id: 's1' });
      expect(hostTerrain3D(key)).toBe(true);

      popHostCard(key);
      expect(hostTerrain3D(key)).toBe(true);
    });

    it('is unset before any map sets it, and for a host not open', () => {
      const key = openHost('activity', 'a1');

      expect(hostTerrain3D(key)).toBeUndefined();
      expect(hostTerrain3D('activity:none')).toBeUndefined();
    });

    it('keeps one host apart from another and returns the same hosts for no change', () => {
      const one = openHost('activity', 'a1');
      openHost('activity', 'a2');
      setHostTerrain3D(one, true);

      expect(hostTerrain3D('activity:a2')).toBeUndefined();
      const hosts = useMapSheetHosts.getState().hosts;
      expect(setTerrain3D(hosts, one, true)).toBe(hosts);
      expect(setTerrain3D(hosts, 'activity:none', true)).toBe(hosts);
    });
  });
});
