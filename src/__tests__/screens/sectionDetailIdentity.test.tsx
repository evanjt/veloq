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

import React from 'react';
import * as Notifications from 'expo-notifications';
import { act, fireEvent, render, renderHook } from '@testing-library/react-native';
import { Platform, ScrollView } from 'react-native';
import { FfiNearbyKind, routes as mockEngineRoutes } from 'veloqrs';

import { sectionCardInHost } from '../__shared__/sectionCardInHost';
import { sheetScrollHandsOff } from '../__shared__/sheetScrollPlacement';
import { mapSheetHostKey, topCard, useMapSheetHosts } from '@/shared/app/mapSheetHost';
import { useMapSheetStop, useMapSheetStops } from '@/shared/app/mapSheetStop';

jest.mock('veloqrs', () => require('../__shared__/veloqrsStub').withOverrides());

// The options the card hands its host's navigation item, merged in order.
let mockScreenOptions: Record<string, unknown> = {};
const SectionDetailScreen = sectionCardInHost((options) => {
  mockScreenOptions = { ...mockScreenOptions, ...options };
});
let mockSearchParams: Record<string, string> = { id: 'sec-1' };
jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  useIsFocused: () => true,
  useLocalSearchParams: () => mockSearchParams,
  useFocusEffect: () => {},
  useNavigation: () => ({ getParent: () => undefined }),
  router: { back: jest.fn(), push: jest.fn(), replace: jest.fn() },
}));
jest.mock('react-i18next', () => require('../__shared__/i18nMock').keysOnly());
jest.mock('@/shared/ui/withScreenBoundary', () => ({
  withScreenBoundary: (component: unknown) => component,
}));
jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));
jest.mock('@/shared/app/useCacheDays', () => ({ useCacheDays: () => 90 }));
jest.mock('@/shared/native/engine', () => ({ isEngineReady: () => true }));
jest.mock('@/shared/debug/renderTimer', () => ({ logScreenRender: () => () => {} }));
const mockCompleteFlowAfterFrame = jest.fn();
jest.mock('@/shared/debug/flowTiming', () => ({
  FLOW_SECTION_OPEN: 'section-open',
  completeFlowAfterFrame: (name: string) => mockCompleteFlowAfterFrame(name),
}));
jest.mock('@/shared/debug/useFFITimer', () => ({
  useFFITimer: () => ({ getPageMetrics: () => ({}) }),
}));
jest.mock('@/shared/async/useAfterNavigationTransition', () => ({
  useAfterNavigationTransition: () => {},
}));
jest.mock('@/shared/ui', () => {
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
});
const mockExportSectionGpx = jest.fn();
jest.mock('@/features/settings', () => ({
  useGpxExport: () => ({
    exportGpx: jest.fn(),
    exportSectionGpx: mockExportSectionGpx,
    exporting: false,
  }),
  useDebugStore: (select: (s: { enabled: boolean }) => unknown) => select({ enabled: false }),
}));

// The watch module the link reads and sends through, and the phone's notification permission.
const mockWatchModule = {
  state: jest.fn((): { enabled?: boolean } => ({ enabled: true })),
  sendSection: jest.fn(),
  setEnabled: jest.fn(),
};
jest.mock('expo-modules-core', () => {
  const actual = jest.requireActual('expo-modules-core');
  return {
    ...actual,
    requireOptionalNativeModule: (name: string) =>
      name === 'VeloqWatch' ? mockWatchModule : actual.requireOptionalNativeModule(name),
  };
});
jest.mock('expo-notifications', () => ({
  ...jest.requireActual('expo-notifications'),
  getPermissionsAsync: jest.fn(),
  requestPermissionsAsync: jest.fn(),
}));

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

// One bundle for the life of the test, as the engine read hands the same one
// back until the section changes.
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
};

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
let capturedOverflowMenu: { onSendToWatch?: () => void } | undefined;
let capturedActivitySelect: ((activityId: string | null) => void) | undefined;
let capturedEfficiencyTrend: unknown;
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
    useSectionDetailData: () => ({ data: mockDetail, status: 'ready', retirement: undefined }),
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
    SectionStatusLine: component,
    SectionOverflowMenu: (props: { onSendToWatch?: () => void }) => {
      capturedOverflowMenu = props;
      return null;
    },
    SectionContentArea: (props: {
      onActivitySelect: (activityId: string | null) => void;
      efficiencyTrend?: unknown;
      streams?: unknown;
      bestForwardIsRecord?: boolean;
      bestReverseIsRecord?: boolean;
    }) => {
      capturedActivitySelect = props.onActivitySelect;
      capturedEfficiencyTrend = props.efficiencyTrend;
      capturedContentArea = props;
      return null;
    },
    SectionDebugPanel: component,
    SectionDetailLinks: component,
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

// The card reads its hooks and parts from their own modules, so each is replaced from one set.
jest.mock('@/features/routes/components', () => mockRoutes());
jest.mock('@/features/routes/components/section', () => mockRoutes());
jest.mock('@/features/routes/stores/RouteSettingsStore', () => mockRoutes());
jest.mock('@/features/routes/hooks', () => mockRoutes());
jest.mock('@/features/routes/hooks/useSectionActions', () => mockRoutes());
jest.mock('@/features/routes/hooks/useSectionDetailData', () => mockRoutes());
jest.mock('@/features/routes/hooks/useSectionDataRefresh', () => mockRoutes());
jest.mock('@/features/routes/hooks/useSectionUIState', () => mockRoutes());
jest.mock('@/features/routes/hooks/useSectionMergeFlow', () => mockRoutes());
jest.mock('@/features/routes/hooks/useSectionLedger', () => mockRoutes());
jest.mock('@/features/routes/hooks/useSectionPerformances', () => mockRoutes());
jest.mock('@/features/routes/hooks/useSectionLaps', () => mockRoutes());
jest.mock('@/features/routes/lib/sectionSport', () => mockRoutes());
jest.mock('@/features/routes/lib/rescanRefusal', () => mockRoutes());
jest.mock('@/features/routes/constants', () => mockRoutes());

describe('section detail screen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    capturedSaveName = undefined;
    capturedActivitySelect = undefined;
    capturedEfficiencyTrend = undefined;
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
 * Scenario: a section ridden and run, with the Run chip picked.
 *
 * Expected behaviour: the efficiency card is handed the trend the performance
 * read carries for the sport it answered, not one the detail bundle took for
 * the sport with the most outings.
 */
describe('section detail efficiency trend', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    capturedEfficiencyTrend = undefined;
  });

  it('hands the content area the performance read trend for the picked sport', async () => {
    mockSelectedSport = 'Run';
    const runTrend = { sportType: 'Run', points: [], effortCount: 3 };
    mockUseSectionDetailPerformance.mockImplementation((...args: unknown[]) => ({
      data: {
        sportType: args[2],
        sportCounts: [
          { sportType: 'Ride', count: 4 },
          { sportType: 'Run', count: 3 },
        ],
        performances: {},
        chartData: { points: [] },
        excludedPoints: [],
        lapRecords: [],
        efficiencyTrend: args[2] === 'Run' ? runTrend : undefined,
      },
      error: undefined,
    }));

    await render(<SectionDetailScreen />);
    await act(async () => {});

    expect(mockUseSectionDetailPerformance.mock.calls.at(-1)?.[2]).toBe('Run');
    expect(capturedEfficiencyTrend).toBe(runTrend);
  });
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
 * Scenario: the athlete shares a section from its detail page.
 *
 * Expected behaviour: the export names the section by its id and passes the
 * engine no points, so the engine writes the stored line with each point's
 * elevation under the name the section is shown by.
 */
describe('section detail GPX export', () => {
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

  it('shares the section by its id', async () => {
    const screen = await render(<SectionDetailScreen />);
    await act(async () => {});

    await fireEvent.press(screen.getByTestId('section-export-gpx'));

    expect(mockExportSectionGpx).toHaveBeenCalledTimes(1);
    expect(mockExportSectionGpx.mock.calls[0]?.[0]).toBe('sec-1');
  });
});

/**
 * Scenario: the athlete sends a section to the Apple Watch guide from the section page's overflow
 * menu, with the watch link on, and the phone's notification permission is still askable.
 *
 * Expected behaviour: the menu carries the send action only while the link is on and the section
 * has a line. Each press hands the watch module the section, and the notification request is
 * raised once, on the first press, after which the system holds the answer.
 */
describe('section detail send to watch', () => {
  const line = [
    { lat: 46.5, lng: 6.6 },
    { lat: 46.501, lng: 6.6 },
  ];

  // The engine builds the watch payload, so the page forwards the string it returns as it is.
  const GUIDE_PAYLOAD = JSON.stringify({
    name: 'Ridge climb',
    line: [
      { latitude: 46.5, longitude: 6.6 },
      { latitude: 46.501, longitude: 6.6 },
    ],
  });

  async function renderOverflowMenu(): Promise<{ onSendToWatch?: () => void } | undefined> {
    capturedOverflowMenu = undefined;
    const headerRight = mockScreenOptions.headerRight as () => React.ReactElement;
    await render(headerRight());
    return capturedOverflowMenu;
  }

  async function pressSendToWatch() {
    await act(async () => {
      capturedOverflowMenu?.onSendToWatch?.();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  beforeEach(() => {
    jest.clearAllMocks();
    mockScreenOptions = {};
    mockSearchParams = { id: 'sec-1' };
    mockSelectedSport = undefined;
    mockSection.polyline = line;
    mockWatchModule.state.mockReturnValue({ enabled: true });
    jest.mocked(mockEngineRoutes.getGuidePayload).mockReturnValue(GUIDE_PAYLOAD);
    // The system asks once: undetermined until the request is raised, granted after it.
    jest
      .mocked(Notifications.getPermissionsAsync)
      .mockReset()
      .mockResolvedValueOnce({ status: 'undetermined', canAskAgain: true } as never)
      .mockResolvedValue({ status: 'granted', canAskAgain: true } as never);
    jest
      .mocked(Notifications.requestPermissionsAsync)
      .mockReset()
      .mockResolvedValue({
        status: 'granted',
        canAskAgain: true,
      } as never);
  });

  afterEach(() => {
    mockSection.polyline = [];
  });

  it('sends the section from the menu on each press and asks for notifications once', async () => {
    await render(<SectionDetailScreen />);
    await act(async () => {});
    await renderOverflowMenu();

    await pressSendToWatch();

    expect(mockEngineRoutes.getGuidePayload).toHaveBeenCalledWith(FfiNearbyKind.Section, 'sec-1');
    expect(mockWatchModule.sendSection).toHaveBeenCalledTimes(1);
    expect(JSON.parse(mockWatchModule.sendSection.mock.calls[0]?.[0])).toEqual({
      name: 'Ridge climb',
      line: [
        { latitude: 46.5, longitude: 6.6 },
        { latitude: 46.501, longitude: 6.6 },
      ],
    });
    expect(Notifications.requestPermissionsAsync).toHaveBeenCalledTimes(1);

    await pressSendToWatch();

    expect(mockWatchModule.sendSection).toHaveBeenCalledTimes(2);
    expect(Notifications.requestPermissionsAsync).toHaveBeenCalledTimes(1);
  });

  it('offers no send action while the watch link is switched off', async () => {
    mockWatchModule.state.mockReturnValue({ enabled: false });
    await render(<SectionDetailScreen />);
    await act(async () => {});

    const menu = await renderOverflowMenu();

    expect(menu).toBeDefined();
    expect(menu?.onSendToWatch).toBeUndefined();
  });

  it('offers no send action for a section with no line', async () => {
    mockSection.polyline = [];
    await render(<SectionDetailScreen />);
    await act(async () => {});

    const menu = await renderOverflowMenu();

    expect(menu).toBeDefined();
    expect(menu?.onSendToWatch).toBeUndefined();
    expect(mockWatchModule.sendSection).not.toHaveBeenCalled();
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
