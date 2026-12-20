import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Alert } from 'react-native';
import InsightsScreen from '@/app/(tabs)/insights';
import { requestSyncRefresh } from '@/shared/native/syncRefresh';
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
      useInsights: () => ({ insights: [], markAsSeen: jest.fn() }),
      useReopenInsightOnFocus: () => undefined,
    }),
    () => ({
      aboutInsights: jest.fn(),
      InsightsPanel: () => null,
      StrengthTab: () => null,
      useInsights: () => ({ insights: [], markAsSeen: jest.fn() }),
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

function insightsPage(): React.ReactElement {
  return mockStrip.pages[mockStrip.tabs.findIndex((tab) => tab.key === 'insights')];
}

function routesPage(): React.ReactElement {
  return mockStrip.pages[mockStrip.tabs.findIndex((tab) => tab.key === 'routes')];
}

function sectionsPage(): React.ReactElement {
  return mockStrip.pages[mockStrip.tabs.findIndex((tab) => tab.key === 'sections')];
}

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

    vaultIt('keeps developer tools out of the tab bar with debug mode on', async () => {
      Object.assign(mockFlags, { strength: 'shown', routeMatching: true, debug: true });

      await render(<InsightsScreen />);

      expect(mockStrip.tabs.map((tab) => tab.key)).toEqual([
        'insights',
        'strength',
        'routes',
        'sections',
      ]);
    });

    vaultIt(
      'offers no Routes or Sections tab and shows the disabled hint with route matching off',
      async () => {
        Object.assign(mockFlags, { strength: 'shown', routeMatching: false, debug: true });

        await render(<InsightsScreen />);

        const keys = mockStrip.tabs.map((tab) => tab.key);
        expect(keys).not.toContain('routes');
        expect(keys).not.toContain('sections');
        expect(
          render(<>{insightsPage()}</>).getByText('insights.routesDisabledLine1')
        ).toBeTruthy();
      }
    );

    vaultIt(
      'offers the Routes and Sections tabs and no disabled hint with route matching on',
      async () => {
        Object.assign(mockFlags, { strength: 'hidden', routeMatching: true, debug: false });

        await render(<InsightsScreen />);

        const keys = mockStrip.tabs.map((tab) => tab.key);
        expect(keys).toContain('routes');
        expect(keys).toContain('sections');
        expect(
          render(<>{insightsPage()}</>).queryByText('insights.routesDisabledLine1')
        ).toBeNull();
      }
    );

    vaultIt(
      'hands the synced span to the Routes list, with no band above the tab strip',
      async () => {
        Object.assign(mockFlags, { strength: 'hidden', routeMatching: true, debug: false });
        mockListProps.length = 0;

        await render(<InsightsScreen />);

        expect(screen.queryByTestId('routes-date-range-summary')).toBeNull();
        const pageOf = (key: string) =>
          mockStrip.pages[mockStrip.tabs.findIndex((tab) => tab.key === key)];
        render(<>{pageOf('routes')}</>);
        expect(mockListProps.at(-1)).toHaveProperty('span');
      }
    );

    vaultIt('says in its header that it is beta', async () => {
      Object.assign(mockFlags, { strength: 'hidden', routeMatching: true, debug: false });

      await render(<InsightsScreen />);

      expect(screen.getByTestId('insights-beta-marker')).toBeTruthy();
      expect(screen.getByText('insights.beta')).toBeTruthy();
    });

    vaultIt('names the control that explains the screen', async () => {
      Object.assign(mockFlags, { strength: 'hidden', routeMatching: true, debug: false });

      await render(<InsightsScreen />);

      expect(screen.getByRole('button', { name: 'common.aboutTopic' })).toBeTruthy();
    });

    vaultIt(
      'opens the explanation of the screen in the explainer sheet, not an alert',
      async () => {
        Object.assign(mockFlags, { strength: 'hidden', routeMatching: true, debug: false });
        const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
        mockOpenExplainer.mockClear();

        await render(<InsightsScreen />);
        await fireEvent.press(screen.getByRole('button', { name: 'common.aboutTopic' }));

        expect(alertSpy).not.toHaveBeenCalled();
        expect(mockOpenExplainer).toHaveBeenCalledWith({
          title: 'insights.aboutTitle',
          explanation: {
            title: 'insights.aboutTitle',
            rows: [{ key: 'insights', text: 'about:insights' }],
          },
        });
        alertSpy.mockRestore();
      }
    );

    vaultIt(
      'leaves a failed engine start to the global banner and shows none of its own',
      async () => {
        Object.assign(mockFlags, { strength: 'hidden', routeMatching: true, debug: false });
        mockEngine.initFailed = true;

        await render(<InsightsScreen />);
        mockEngine.initFailed = false;

        expect(screen.queryByText('engine.initFailed')).toBeNull();
      }
    );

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

    vaultIt('hands the age of a held position to both lists, and none without one', async () => {
      const twoHoursAgo = Date.now() - 2 * 60 * 60 * 1000;
      mockHeldPosition.location = { lat: 46.5, lng: 6.6 };
      mockHeldPosition.at = twoHoursAgo;
      Object.assign(mockFlags, { strength: 'hidden', routeMatching: true, debug: false });
      mockListProps.length = 0;
      mockSectionListProps.length = 0;
      const screenRender = await render(<InsightsScreen />);
      render(<>{routesPage()}</>);
      render(<>{sectionsPage()}</>);
      expect(mockListProps.at(-1)).toMatchObject({ positionAt: twoHoursAgo });
      expect(mockSectionListProps.at(-1)).toMatchObject({ positionAt: twoHoursAgo });

      mockHeldPosition.location = null;
      mockHeldPosition.at = null;
      mockListProps.length = 0;
      await act(async () => {
        screenRender.rerender(<InsightsScreen />);
      });
      render(<>{routesPage()}</>);
      render(<>{sectionsPage()}</>);
      expect(mockListProps.at(-1)?.positionAt ?? null).toBeNull();
      expect(mockSectionListProps.at(-1)?.positionAt ?? null).toBeNull();
    });

    vaultIt('asks for a position when Nearby is chosen, even with one already held', async () => {
      mockHeldPosition.location = { lat: 46.5, lng: 6.6 };
      Object.assign(mockFlags, { strength: 'hidden', routeMatching: true, debug: false });
      mockRequestPosition.mockReset();
      mockRequestPosition.mockResolvedValueOnce({ lat: 47.4, lng: 8.5 });
      mockListProps.length = 0;
      await render(<InsightsScreen />);
      render(<>{routesPage()}</>);

      const routesList = mockListProps.at(-1) as { onSortChange: (next: string) => Promise<void> };
      await act(async () => {
        await routesList.onSortChange('nearby');
      });

      expect(mockRequestPosition).toHaveBeenCalledTimes(1);
      mockHeldPosition.location = null;
    });

    vaultIt('keeps the order when Nearby is chosen and no position comes', async () => {
      mockHeldPosition.location = null;
      Object.assign(mockFlags, { strength: 'hidden', routeMatching: true, debug: false });
      mockRequestPosition.mockReset();
      mockRequestPosition.mockResolvedValueOnce(null);
      mockListProps.length = 0;
      await render(<InsightsScreen />);
      render(<>{routesPage()}</>);

      const routesList = mockListProps.at(-1) as { onSortChange: (next: string) => Promise<void> };
      await act(async () => {
        await routesList.onSortChange('nearby');
      });

      expect(mockListProps.at(-1)).toMatchObject({ sortOption: 'activities' });
    });

    vaultIt('falls back to the default order when the position is withdrawn', async () => {
      mockHeldPosition.location = { lat: 46.5, lng: 6.6 };
      Object.assign(mockFlags, { strength: 'hidden', routeMatching: true, debug: false });
      mockListProps.length = 0;
      const screenRender = await render(<InsightsScreen />);
      render(<>{routesPage()}</>);
      expect(mockListProps.at(-1)).toMatchObject({ sortOption: 'nearby' });

      mockHeldPosition.location = null;
      mockListProps.length = 0;
      await act(async () => {
        screenRender.rerender(<InsightsScreen />);
      });
      render(<>{routesPage()}</>);

      expect(mockListProps.at(-1)).toMatchObject({ sortOption: 'activities' });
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

    vaultIt.each(['bogus', '1y', 'all', ''])(
      'leaves the tab its own period for %p',
      async (period) => {
        mockParams.current = { tab: 'strength', period };

        await render(<InsightsScreen />);

        expect(mockStrip.activeTab).toBe('strength');
        expect(linkedPeriod()).toBeUndefined();
      }
    );

    vaultIt('leaves the tab its own period when the link names none', async () => {
      mockParams.current = { tab: 'strength' };

      await render(<InsightsScreen />);

      expect(linkedPeriod()).toBeUndefined();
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

    vaultIt('hands a fresh link when a second link names the same period again', async () => {
      mockParams.current = { tab: 'strength', period: '1m' };
      const { rerender } = await render(<InsightsScreen />);
      await rerender(<InsightsScreen />);
      const page = mockStrip.pages[mockStrip.tabs.findIndex((tab) => tab.key === 'strength')];
      const first = (page.props as { linkedPeriod?: object }).linkedPeriod;

      mockParams.current = { ...mockParams.current, period: '1m' };
      await rerender(<InsightsScreen />);

      const again = mockStrip.pages[mockStrip.tabs.findIndex((tab) => tab.key === 'strength')];
      const second = (again.props as { linkedPeriod?: object }).linkedPeriod;
      expect(second).toEqual({ period: '1m' });
      expect(second).not.toBe(first);
    });
  });
});

vaultDescribe('insightsRoutesRefresh', () => {
  beforeAll(() => {
    useVariant('expo-router', 1);
    useVariant('@/shared/ui', 1);
    useVariant('@/shared/app/explainer', 1);
    useVariant('@/features/insights', 1);
    useVariant('@/features/routes/components/RoutesList', 1);
    useVariant('@/features/routes/hooks/useRoutesScreenData', 1);
    useVariant('@/features/strength', 1);
    useVariant('@/shared/native/engineStatus', 1);
    useVariant('@/features/routes/stores/RouteSettingsStore', 1);
    useVariant('@/features/settings/stores/DebugStore', 1);
    useVariant('@/features/activity', 1);
    useVariant('@/shared/native/useSyncStatus', 1);
  });

  /**
   * Scenario: the routes tab of the insights screen, whose list refreshes on a
   * pull and spins while the track work runs.
   *
   * Expected behaviour: a pull asks the engine to sync, and the spinner follows
   * the track work the engine reports, including a pass it started by itself
   * after the sync settled. A regroup the engine reports held behind the section
   * rebuild is a still note above the old routes, not routes being computed.
   */

  it('asks the engine to sync when the routes list refreshes', async () => {
    await render(<InsightsScreen />);

    await fireEvent.press(screen.getByTestId('routes-refresh'));

    expect(requestSyncRefresh).toHaveBeenCalledTimes(1);
  });

  it('spins the list while the engine reports a GPS pass, and only then', async () => {
    const { FfiTrackStep } = require('../__shared__/veloqrsStub');
    mockTrackStage = { step: FfiTrackStep.Downloading, completed: 2, total: 9, percent: 22 };
    const during = await render(<InsightsScreen />);
    expect(screen.getByText('Refreshing routes')).toBeTruthy();
    await during.unmount();

    mockTrackStage = null;
    await render(<InsightsScreen />);
    expect(screen.getByText('Refresh routes')).toBeTruthy();
    expect(screen.queryByText('Refreshing routes')).toBeNull();
  });

  it('names a regroup held behind the section rebuild as a still note, not as computing', async () => {
    const { FfiDetectionHold_Tags } = require('../__shared__/veloqrsStub');
    mockTrackStage = null;
    mockRoutesData = {
      groups: [{ groupId: 'old-route' }],
      groupCount: 14,
      activityCount: 120,
      groupsDirty: true,
      groupsHold: { tag: FfiDetectionHold_Tags.Cutover },
    };
    mockListProps.length = 0;
    await render(<InsightsScreen />);

    const shown = mockListProps.at(-1);
    expect(shown).toMatchObject({
      workNotice: { text: 'sections.detectionPaused', busy: false },
    });
  });

  it('says routes are computing while a regroup is owed and nothing holds it', async () => {
    mockTrackStage = null;
    mockRoutesData = { groups: [], activityCount: 120, groupsDirty: true };
    mockListProps.length = 0;
    await render(<InsightsScreen />);

    expect(mockListProps.at(-1)).toMatchObject({
      workNotice: { text: 'routesScreen.computingRoutes', busy: true },
    });
  });
});
