import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import InsightsScreen from '@/app/(tabs)/insights';
import { useFocusEffect } from 'expo-router';
import { settleVariants, useVariant } from '../__shared__/moduleVariants';

jest.mock('@/shared/app/NetworkContext', () => ({
  ...jest.requireActual('@/shared/app/NetworkContext'),
  useNetwork: () => ({ isOnline: true, offlineIndicator: 'none' }),
}));

jest.mock('veloqrs', () => require('../__shared__/veloqrsStub'));

jest.mock('react-i18next', () => require('../__shared__/i18nMock').keysOnly());

jest.mock('expo-router', () =>
  require('../__shared__/moduleVariants').variants('expo-router', [
    () => ({
      ...jest.requireActual('expo-router'),
      useIsFocused: () => true,
      Stack: require('../__shared__/nativeHeaderStandIn').Stack,
      useFocusEffect: jest.fn(),
      useLocalSearchParams: () => mockParams.current,
      router: {
        push: jest.fn(),
        setParams: (next: Record<string, string | undefined>) => {
          mockParams.current = { ...mockParams.current, ...next };
          for (const key of Object.keys(mockParams.current)) {
            if (mockParams.current[key] === undefined) delete mockParams.current[key];
          }
        },
      },
    }),
    () => ({
      ...jest.requireActual('expo-router'),
      useIsFocused: () => true,
      Stack: require('../__shared__/nativeHeaderStandIn').Stack,
      useFocusEffect: jest.fn(),
      useLocalSearchParams: () => ({ tab: 'routes' }),
      router: { push: jest.fn(), setParams: jest.fn() },
    }),
  ])
);

jest.mock('@/shared/ui', () =>
  require('../__shared__/moduleVariants').variants('@/shared/ui', [
    () => ({
      IconButton: jest.requireActual('@/shared/ui/IconButton').IconButton,
      InfoButton: jest.requireActual('@/shared/ui/InfoButton').InfoButton,
      InlineNotice: jest.requireActual('@/shared/ui/InlineNotice').InlineNotice,
      pressable: (style: unknown) => style,
      ScreenErrorBoundary: ({ children }: { children: React.ReactNode }) => children,
      ScreenSafeAreaView: ({ children }: { children: React.ReactNode }) => children,
      SwipeableTabs: ({
        tabs,
        children,
        activeTab,
        onTabChange,
      }: {
        tabs: { key: string }[];
        children: React.ReactNode;
        activeTab: string;
        onTabChange: (key: string) => void;
      }) => {
        const React = require('react');
        mockStrip.activeTab = activeTab;
        mockStrip.onTabChange = onTabChange;
        mockStrip.tabs = tabs;
        mockStrip.pages = React.Children.toArray(children);
        return null;
      },
    }),
    () => ({
      IconButton: jest.requireActual('@/shared/ui/IconButton').IconButton,
      InfoButton: jest.requireActual('@/shared/ui/InfoButton').InfoButton,
      ScreenErrorBoundary: ({ children }: { children: React.ReactNode }) => children,
      ScreenSafeAreaView: ({ children }: { children: React.ReactNode }) => children,
      SwipeableTabs: ({ children }: { children: React.ReactNode }) => children,
    }),
  ])
);

jest.mock('@/shared/app/explainer', () =>
  require('../__shared__/moduleVariants').variants('@/shared/app/explainer', [
    () => ({
      openExplainer: (...a: unknown[]) => mockOpenExplainer(...a),
    }),
    () => jest.requireActual('@/shared/app/explainer'),
  ])
);

jest.mock('@/features/insights', () =>
  require('../__shared__/moduleVariants').variants('@/features/insights', [
    () => ({
      aboutInsights: (_t: unknown, tab: string) => ({
        title: 'insights.aboutTitle',
        rows: [{ key: tab, text: `about:${tab}` }],
      }),
      InsightsPanel: ({ routesNotice }: { routesNotice?: React.ReactNode }) => routesNotice ?? null,
      StrengthTab: () => null,
      useInsights: () => ({ insights: [], markAsSeen: mockMarkAsSeen }),
      useReopenInsightOnFocus: () => undefined,
    }),
    () => ({
      aboutInsights: jest.fn(),
      InsightsPanel: () => null,
      StrengthTab: () => null,
      useInsights: () => ({ insights: [], markAsSeen: mockMarkAsSeen }),
      useReopenInsightOnFocus: () => undefined,
    }),
  ])
);

jest.mock('@/features/routes/components/RoutesList', () =>
  require('../__shared__/moduleVariants').variants('@/features/routes/components/RoutesList', [
    () => ({
      RoutesList: (props: Record<string, unknown>) => {
        mockListProps.push(props);
        return null;
      },
    }),
    () => ({
      RoutesList: (
        props: Record<string, unknown> & { onRefresh: () => void; isRefreshing: boolean }
      ) => {
        mockListProps.push(props);
        const { onRefresh, isRefreshing } = props;
        const React = require('react');
        const { Pressable, Text } = require('react-native');
        return React.createElement(
          Pressable,
          { testID: 'routes-refresh', onPress: onRefresh },
          React.createElement(Text, null, isRefreshing ? 'Refreshing routes' : 'Refresh routes')
        );
      },
    }),
  ])
);

jest.mock('@/features/routes/components/SectionsList', () => ({
  SectionsList: (props: Record<string, unknown>) => {
    mockSectionListProps.push(props);
    return null;
  },
}));

jest.mock('@/features/routes/hooks/useWellnessLinksShown', () => ({
  useWellnessLinksShown: () => false,
}));

jest.mock('@/features/routes/hooks/useCustomSections', () => ({
  useSectionCommands: () => ({ removeSection: jest.fn() }),
}));

jest.mock('@/features/routes/hooks/useRoutesScreenData', () =>
  require('../__shared__/moduleVariants').variants('@/features/routes/hooks/useRoutesScreenData', [
    () => ({
      useRoutesScreenData: () => ({ data: { groups: [], activityCount: 0 } }),
    }),
    () => ({
      useRoutesScreenData: () => ({ data: mockRoutesData }),
    }),
  ])
);

jest.mock('@/features/strength', () =>
  require('../__shared__/moduleVariants').variants('@/features/strength', [
    () => ({
      useStrengthTabState: () => mockFlags.strength,
      strengthPeriodOf: jest.requireActual('@/features/strength/periods').strengthPeriodOf,
    }),
    () => ({
      useStrengthTabState: () => 'hidden',
      strengthPeriodOf: () => null,
    }),
  ])
);

jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));

jest.mock('@/shared/app/useUserLocation', () => ({
  useUserLocation: () => ({
    location: mockHeldPosition.location,
    locationAt: mockHeldPosition.at,
    isLoading: false,
    requestPermission: mockRequestPosition,
  }),
}));

jest.mock('@/shared/native/engineStatus', () =>
  require('../__shared__/moduleVariants').variants('@/shared/native/engineStatus', [
    () => ({
      useEngineStatus: (select: (state: object) => unknown) => select({ ...mockEngine }),
    }),
    () => ({
      useEngineStatus: (select: (state: object) => unknown) =>
        select({
          initFailed: false,
        }),
    }),
  ])
);

jest.mock('@/features/routes/stores/RouteSettingsStore', () =>
  require('../__shared__/moduleVariants').variants('@/features/routes/stores/RouteSettingsStore', [
    () => ({
      useRouteSettings: Object.assign(
        (select: (state: object) => unknown) =>
          select({ settings: { enabled: mockFlags.routeMatching } }),
        { getState: () => ({ setEnabled: jest.fn() }) }
      ),
    }),
    () => ({
      useRouteSettings: (select: (state: object) => unknown) =>
        select({ settings: { enabled: true } }),
    }),
  ])
);

jest.mock('@/features/settings/stores/DebugStore', () =>
  require('../__shared__/moduleVariants').variants('@/features/settings/stores/DebugStore', [
    () => ({
      useDebugStore: (select: (state: object) => unknown) => select({ enabled: mockFlags.debug }),
    }),
    () => ({
      useDebugStore: (select: (state: object) => unknown) => select({ enabled: false }),
    }),
  ])
);

jest.mock('@/shared/app/SyncDateRangeStore', () => ({
  useSyncDateRange: (select: (state: object) => unknown) =>
    select({
      oldest: null,
      newest: null,
      extendedFetch: { phase: 'idle' },
    }),
}));

jest.mock('@/shared/native/syncRefresh', () => ({ requestSyncRefresh: jest.fn() }));

jest.mock('@/shared/debug/renderTimer', () => ({ logScreenRender: () => jest.fn() }));

jest.mock('@/features/activity', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/activity',
    [
      () => jest.requireActual('@/features/activity'),
      () => ({
        useActivityBoundsCache: () => ({ sync: jest.fn() }),
      }),
    ],
    1
  )
);

jest.mock('@/shared/native/useSyncStatus', () =>
  require('../__shared__/moduleVariants').variants(
    '@/shared/native/useSyncStatus',
    [
      () => jest.requireActual('@/shared/native/useSyncStatus'),
      () => ({
        useSyncStatus: () => null,
        useSyncState: () => null,
        useTrackStage: () => mockTrackStage,
      }),
    ],
    1
  )
);

const mockParams: { current: Record<string, string | undefined> } = { current: {} };

const mockStrip: {
  tabs: { key: string }[];
  pages: React.ReactElement[];
  activeTab?: string;
  onTabChange?: (key: string) => void;
} = { tabs: [], pages: [] };

const mockOpenExplainer = jest.fn();

const mockFlags = { strength: 'hidden', routeMatching: false, debug: true };

const mockEngine = { initFailed: false };

function pairs(): [string, string | undefined][] {
  return mockStrip.tabs.map((tab, i) => [
    tab.key,
    String(mockStrip.pages[i]?.key ?? '').replace(/^\.\$/, ''),
  ]);
}

let mockTrackStage: unknown = null;

const mockListProps: Record<string, unknown>[] = [];

const mockSectionListProps: Record<string, unknown>[] = [];

let mockRoutesData: Record<string, unknown> = { groups: [], activityCount: 0 };

const mockHeldPosition: {
  location: { lat: number; lng: number } | null;
  at: number | null;
} = { location: null, at: null };

const mockRequestPosition = jest.fn();

const mockMarkAsSeen = jest.fn();

afterAll(settleVariants);

describe('insightsTabsAndPages', () => {
  beforeAll(() => {
    useVariant('expo-router', 0);
    useVariant('@/shared/ui', 0);
    useVariant('@/shared/app/explainer', 0);
    useVariant('@/features/insights', 0);
    useVariant('@/features/routes/components/RoutesList', 0);
    useVariant('@/features/routes/hooks/useRoutesScreenData', 0);
    useVariant('@/features/strength', 0);
    useVariant('@/shared/native/engineStatus', 0);
    useVariant('@/features/routes/stores/RouteSettingsStore', 0);
    useVariant('@/features/settings/stores/DebugStore', 0);
    useVariant('@/features/activity', 0);
    useVariant('@/shared/native/useSyncStatus', 0);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  /**
   * Scenario: debug mode on, route matching off, no strength data. The tabs were
   * [Insights, Sync] and the pages [insights, routes, sections, debug], and the
   * tab strip renders page N for tab N, so tapping Sync showed the routes page's
   * disabled notice and the sync page could not be reached. Separately, the
   * screen shipped as beta on the 2026-04-11 decision and said so nowhere.
   *
   * Expected behaviour: each tab has the page of its own key at its own index,
   * whatever is switched off, and the header carries the beta marker.
   */

  /** The strip as it renders: one page per position, read by index. */

  /** Each tab's key beside the key of the page rendered at its index. */
  /** The page the strip holds for the Insights tab. */

  describe('the Insights screen', () => {
    it.each([
      { strength: 'hidden', routeMatching: false, debug: true },
      { strength: 'shown', routeMatching: false, debug: true },
      { strength: 'shown', routeMatching: true, debug: true },
      { strength: 'hidden', routeMatching: true, debug: false },
      { strength: 'hidden', routeMatching: false, debug: false },
    ])('renders the page of each tab at its own index: %o', async (flags) => {
      Object.assign(mockFlags, flags);

      await render(<InsightsScreen />);

      expect(pairs()).toEqual(mockStrip.tabs.map((tab) => [tab.key, tab.key]));
      expect(mockStrip.pages).toHaveLength(mockStrip.tabs.length);
    });

    it('carries the jobs mark at the far right of the title bar, after the beta marker and the about button', async () => {
      Object.assign(mockFlags, { strength: 'hidden', routeMatching: true, debug: false });
      mockParams.current = { tab: 'routes' };
      await render(<InsightsScreen />);

      const ids = screen.root
        .findAll((node) => typeof node.props.testID === 'string' && typeof node.type === 'string')
        .map((node) => node.props.testID as string);
      expect(ids).toContain('background-jobs-header-item');
      expect(ids.indexOf('background-jobs-header-item')).toBeGreaterThan(
        ids.indexOf('insights-beta-marker')
      );
      expect(ids.indexOf('background-jobs-header-item')).toBeGreaterThan(
        ids.indexOf('insights-about-button')
      );
    });

    it('opens the explanation of the active tab from the header button, and follows a tab switch', async () => {
      Object.assign(mockFlags, { strength: 'hidden', routeMatching: true, debug: false });
      mockParams.current = { tab: 'routes' };
      mockOpenExplainer.mockClear();
      await render(<InsightsScreen />);

      await fireEvent.press(screen.getByTestId('insights-about-button'));
      expect(mockOpenExplainer).toHaveBeenLastCalledWith(
        expect.objectContaining({
          explanation: expect.objectContaining({ rows: [{ key: 'routes', text: 'about:routes' }] }),
        })
      );

      await act(() => mockStrip.onTabChange?.('sections'));
      await fireEvent.press(screen.getByTestId('insights-about-button'));
      expect(mockOpenExplainer).toHaveBeenLastCalledWith(
        expect.objectContaining({
          explanation: expect.objectContaining({
            rows: [{ key: 'sections', text: 'about:sections' }],
          }),
        })
      );
    });

    it('lands on strength again when a second card pushes the same tab after a swipe away', async () => {
      Object.assign(mockFlags, { strength: 'shown', routeMatching: false, debug: false });
      mockParams.current = {};
      const { rerender } = await render(<InsightsScreen />);

      const push = async () => {
        mockParams.current = { ...mockParams.current, tab: 'strength' };
        await rerender(<InsightsScreen />);
      };

      await push();
      expect(mockStrip.activeTab).toBe('strength');

      await act(() => mockStrip.onTabChange?.('insights'));
      expect(mockStrip.activeTab).toBe('insights');

      await push();
      expect(mockStrip.activeTab).toBe('strength');
    });
  });

  describe('a link to the strength tab that names a period', () => {
    /** The period the strength page was handed, read off the page the strip holds. */
    function linkedPeriod(): string | undefined {
      const page = mockStrip.pages[mockStrip.tabs.findIndex((tab) => tab.key === 'strength')];
      return (page?.props as { linkedPeriod?: { period: string } } | undefined)?.linkedPeriod
        ?.period;
    }

    beforeEach(() => {
      Object.assign(mockFlags, { strength: 'shown', routeMatching: false, debug: false });
    });

    it('hands the named period to the strength tab on the first render and clears the param', async () => {
      mockParams.current = { tab: 'strength', period: '1m' };

      await render(<InsightsScreen />);

      expect(mockStrip.activeTab).toBe('strength');
      expect(linkedPeriod()).toBe('1m');
      expect(mockParams.current.period).toBeUndefined();
    });

    it('moves the mounted tab to the period a second link names', async () => {
      mockParams.current = { tab: 'strength', period: '1m' };
      const { rerender } = await render(<InsightsScreen />);
      await rerender(<InsightsScreen />);
      expect(linkedPeriod()).toBe('1m');

      mockParams.current = { ...mockParams.current, tab: 'strength', period: '7d' };
      await rerender(<InsightsScreen />);

      expect(linkedPeriod()).toBe('7d');
      expect(mockParams.current.period).toBeUndefined();
    });
  });

  describe('the seen mark on the Insights screen', () => {
    // A focus effect that really runs: its callback runs when the screen
    // mounts (focus) and its cleanup when the screen unmounts (blur).
    beforeEach(() => {
      mockMarkAsSeen.mockClear();
      (useFocusEffect as unknown as jest.Mock).mockImplementation(
        (effect: () => void | (() => void)) => React.useEffect(effect, [effect])
      );
    });

    afterEach(() => {
      (useFocusEffect as unknown as jest.Mock).mockReset();
    });

    /**
     * Scenario: the athlete opens Insights and a sync has just added a section
     * record card, so its row is drawn as new. Marking the list seen on focus
     * stored it before the dot was ever read, and the dot was gone in the next
     * render.
     * Expected behaviour: nothing is marked seen while the tab is focused, and the
     * list is marked seen when the tab loses focus.
     */
    it('marks the list seen when the tab loses focus, not while it is focused', async () => {
      const view = await render(<InsightsScreen />);
      expect(mockMarkAsSeen).not.toHaveBeenCalled();

      act(() => {
        view.unmount();
      });
      expect(mockMarkAsSeen).toHaveBeenCalledTimes(1);
    });
  });
});
