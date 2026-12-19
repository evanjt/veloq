import type { RoutePath } from '@/shared/app/navigation';
import React, { act as actTabsLayoutThemeFlip } from 'react';
import { Text, StyleSheet, type ColorSchemeName } from 'react-native';
import { Stack, router, type Href } from 'expo-router';
import { AuthGate, unstable_settings } from '@/app/_layout';
import TabsLayout from '@/app/(tabs)/_layout';
import FeedLayout from '@/app/(tabs)/(feed)/_layout';
import { useAuthStore } from '@/shared/app/AuthStore';
import { act, renderRouter, screen, fireEvent } from 'expo-router/testing-library';
import FitnessLayout from '@/app/(tabs)/fitness/_layout';
import InsightsLayout from '@/app/(tabs)/insights/_layout';
import SettingsLayout from '@/app/(tabs)/settings/_layout';
import { goBack, navigateTab, navigateTo } from '@/shared/app/navigation';
import { followInsightLink } from '@/features/insights/lib/followLink';
import { useReopenInsightOnFocus } from '@/features/insights/lib/reopenInsight';
import { settleVariants, useVariant } from '../__shared__/moduleVariants';
import { SafeAreaInsetsContext, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useHeaderHeight } from 'expo-router/react-navigation';
import { BeneathTopSlot, TopSafeAreaProvider } from '@/shared/app/TopSafeAreaContext';
import { FullWindowModal } from '@/shared/ui/FullWindowModal';
import { SyncState, FfiSyncStep } from 'veloqrs';
import { useTopBannerHeights } from '@/shared/app/topBanner';
import { getEngine } from '@/shared/native/engine';
import { FloatingPillStack } from '@/shared/ui/FloatingPillStack';
import { spacing } from '@/theme';
import { render } from '@testing-library/react-native';
import { setThemePreference, useResolvedColorScheme } from '@/shared/app/ThemeProvider';

jest.mock('expo-router', () =>
  require('../__shared__/moduleVariants').variants('expo-router', [
    () => ({ ...jest.requireActual('expo-router') }),
    () => {
      const { useEffect: useMountEffect } = require('react');
      const { Text: MockText } = require('react-native');

      function ScreenProbe() {
        useMountEffect(() => {
          mockMounts.screen += 1;
        }, []);
        return <MockText testID="screen-probe">screen</MockText>;
      }

      function Tabs({ children }: { children?: unknown }) {
        useMountEffect(() => {
          mockMounts.navigator += 1;
        }, []);
        return (
          <>
            <ScreenProbe />
            {children as never}
          </>
        );
      }
      Tabs.Screen = function TabsScreen() {
        return null;
      };
      return { ...jest.requireActual('expo-router'), Tabs };
    },
    () => {
      function Tabs({
        screenListeners,
        children,
      }: {
        screenListeners?: Listeners;
        children?: React.ReactNode;
      }) {
        mockScreenListeners = screenListeners;
        return children ?? null;
      }
      Tabs.Screen = function TabsScreen({ name }: { name: string }) {
        mockScreenNames.push(name);
        return null;
      };
      return { ...jest.requireActual('expo-router'), Tabs };
    },
  ])
);

jest.mock('@/features/recording', () =>
  require('../__shared__/moduleVariants').variants('@/features/recording', [
    () =>
      require('../__shared__/recordingBarrelStub').withRecordingOverrides({
        adoptOwnerlessRecordings: jest.fn(async () => undefined),
        adoptOwnerlessRecordingBackup: jest.fn(async () => undefined),
        settleOwnerlessAdoptions: jest.fn(async () => undefined),
        RecordingTitle: () => null,
        resumeHeldRecordingForAthlete: (athleteId: string) => mockResumeHeldRide(athleteId),
        startUploadQueue: jest.fn(async () => undefined),
      }),
    () =>
      require('../__shared__/recordingBarrelStub').withRecordingOverrides({
        adoptOwnerlessRecordings: jest.fn(async () => undefined),
        adoptOwnerlessRecordingBackup: jest.fn(async () => undefined),
        settleOwnerlessAdoptions: jest.fn(async () => undefined),
        RecordingTitle: () => null,
        resumeHeldRecordingForAthlete: jest.fn(async () => null),
        startUploadQueue: jest.fn(async () => undefined),
      }),
    () => jest.requireActual('@/features/recording'),
  ])
);

jest.mock('@/shared/native/engine', () =>
  require('../__shared__/moduleVariants').variants('@/shared/native/engine', [
    () => ({
      getEngine: () => null,
      getRouteDbPath: () => null,
      isEngineReady: () => false,
    }),
    () => jest.requireActual('@/shared/native/engine'),
    () => {
      const getEngine = jest.fn();
      return { getEngine, isEngineReady: () => getEngine() != null };
    },
  ])
);

jest.mock('@/features/routes/hooks/useRouteReoptimisation', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/routes/hooks/useRouteReoptimisation',
    [
      () => ({
        useRouteReoptimisation: () => undefined,
      }),
      () => jest.requireActual('@/features/routes/hooks/useRouteReoptimisation'),
    ]
  )
);

jest.mock('@/shared/app/appBackground', () =>
  require('../__shared__/moduleVariants').variants('@/shared/app/appBackground', [
    () => ({ handleAppBackground: jest.fn() }),
    () => jest.requireActual('@/shared/app/appBackground'),
  ])
);

jest.mock('@/features/settings/lib/autobackup', () =>
  require('../__shared__/moduleVariants').variants('@/features/settings/lib/autobackup', [
    () => ({
      onAppForeground: jest.fn(),
      initWebdavConfig: jest.fn(async () => undefined),
    }),
    () => jest.requireActual('@/features/settings/lib/autobackup'),
  ])
);

jest.mock('react-i18next', () =>
  require('../__shared__/moduleVariants').variants(
    'react-i18next',
    [() => jest.requireActual('react-i18next'), () => require('../__shared__/i18nMock').keysOnly()],
    1
  )
);

jest.mock('@/shared/app/useTheme', () =>
  require('../__shared__/moduleVariants').variants(
    '@/shared/app/useTheme',
    [
      () => jest.requireActual('@/shared/app/useTheme'),
      () => ({ useTheme: () => ({ isDark: false }) }),
    ],
    1
  )
);

jest.mock('@/shared/app/NetworkContext', () =>
  require('../__shared__/moduleVariants').variants(
    '@/shared/app/NetworkContext',
    [
      () => jest.requireActual('@/shared/app/NetworkContext'),
      () => ({
        useNetwork: () => ({ isOnline: true, offlineIndicator: 'none' }),
        useIsOnline: () => true,
      }),
      () => ({
        useNetwork: () => ({ isOnline: false, offlineIndicator: 'pill' }),
        useIsOnline: () => false,
      }),
    ],
    1
  )
);

jest.mock('@/shared/native/useSyncHealth', () =>
  require('../__shared__/moduleVariants').variants(
    '@/shared/native/useSyncHealth',
    [
      () => jest.requireActual('@/shared/native/useSyncHealth'),
      () => ({
        useSyncHealth: () => ({
          failed: [],
          pausedUntilMs: null,
          pausedSource: null,
          lastSuccessAt: null,
        }),
      }),
    ],
    1
  )
);

jest.mock('veloqrs', () =>
  require('../__shared__/moduleVariants').variants('veloqrs', [
    () => require('../__shared__/veloqrsStub').withOverrides(),
  ])
);

jest.mock('@/shared/app', () =>
  require('../__shared__/moduleVariants').variants('@/shared/app', [
    () => jest.requireActual('@/shared/app'),
    () => ({
      ...jest.requireActual('@/shared/app'),
      useTheme: () => ({ isDark: false }),
    }),
  ])
);

jest.mock('react-native-safe-area-context', () =>
  require('../__shared__/moduleVariants').variants('react-native-safe-area-context', [
    () => jest.requireActual('react-native-safe-area-context'),
    () => ({
      ...jest.requireActual('react-native-safe-area-context'),
      useSafeAreaInsets: () => ({ top: 47, bottom: 0, left: 0, right: 0 }),
    }),
  ])
);

jest.mock('@/shared/storage', () =>
  require('../__shared__/moduleVariants').variants('@/shared/storage', [
    () => jest.requireActual('@/shared/storage'),
    () => ({
      getSetting: jest.fn().mockResolvedValue(null),
      setSetting: jest.fn().mockResolvedValue(undefined),
    }),
  ])
);

jest.mock('react-native/Libraries/Utilities/useColorScheme', () =>
  require('../__shared__/moduleVariants').variants(
    'react-native/Libraries/Utilities/useColorScheme',
    [
      () => jest.requireActual('react-native/Libraries/Utilities/useColorScheme'),
      () => ({
        ...jest.requireActual('react-native/Libraries/Utilities/useColorScheme'),
        __esModule: true,
        default: () => mockSystemScheme,
      }),
    ]
  )
);

const mockResumeHeldRide = jest.fn(async (_athleteId: string): Promise<string | null> => null);

function RootStub() {
  return (
    <AuthGate>
      <Stack />
    </AuthGate>
  );
}

function leaf(name: string) {
  return function Leaf() {
    return <Text>{name}</Text>;
  };
}

const APP = {
  _layout: { default: RootStub, unstable_settings },
  '(tabs)/_layout': TabsLayout,
  '(tabs)/(feed)/_layout': FeedLayout,
  '(tabs)/(feed)/index': leaf('feed'),
  '(tabs)/map': leaf('map'),
  'activity/[id]': leaf('activity'),
  'section/[id]': leaf('section'),
  'route/[id]': leaf('route'),
  record: leaf('record'),
  'recording/[type]': leaf('recording'),
  'recording/review': leaf('review'),
  login: leaf('login'),
};

type StackState = { index: number; routes: { name: string }[] };

let app: Awaited<ReturnType<typeof renderRouter>>;

async function open(options: { initialUrl: string }) {
  app = await renderRouter(APP, options);
  return app;
}

function rootStack(): StackState {
  const state = app.getRouterState() as unknown as {
    routes: { name: string; state?: StackState }[];
  };
  // The router wraps the app's root stack in its own `__root` route.
  const stack = state.routes[0]?.state;
  if (!stack) throw new Error('the root stack has not mounted');
  return stack;
}

function routeNames(): string[] {
  return rootStack().routes.map((route) => route.name);
}

async function settle() {
  do {
    await act(async () => {
      await jest.runAllTimersAsync();
    });
  } while (jest.getTimerCount() > 0);
}

function signedIn() {
  useAuthStore.setState({
    isLoading: false,
    isAuthenticated: true,
    authMethod: 'apiKey',
    apiKey: 'key',
    athleteId: 'i1',
    isDemoMode: false,
  });
}

function signedOut() {
  useAuthStore.setState({
    isLoading: false,
    isAuthenticated: false,
    authMethod: null,
    apiKey: null,
    athleteId: null,
    isDemoMode: false,
  });
}

/** Insights as the screen wires it: it reopens a remembered insight, here by opening the sheet. */
function InsightsLeaf() {
  useReopenInsightOnFocus(() => navigateTo('/sheets/insight'));
  return <Text>insights</Text>;
}

const APPInsightLinkBack = {
  _layout: { default: RootStub, unstable_settings },
  '(tabs)/_layout': TabsLayout,
  '(tabs)/(feed)/_layout': FeedLayout,
  '(tabs)/(feed)/index': leaf('feed'),
  '(tabs)/fitness/_layout': FitnessLayout,
  '(tabs)/fitness/index': leaf('fitness'),
  '(tabs)/insights/_layout': InsightsLayout,
  '(tabs)/insights/index': InsightsLeaf,
  '(tabs)/map': leaf('map'),
  '(tabs)/settings/_layout': SettingsLayout,
  '(tabs)/settings/index': leaf('settings'),
  'activity/[id]': leaf('activity'),
  'section/[id]/index': leaf('section'),
  'route/[id]/index': leaf('route'),
  'sheets/insight': leaf('insight sheet'),
  login: leaf('login'),
};

async function settleInsightLinkBack() {
  await act(async () => {
    await jest.runAllTimersAsync();
  });
}

async function openApp() {
  app = await renderRouter(APPInsightLinkBack, { initialUrl: '/' });
  await settleInsightLinkBack();
}

async function chooseTab(path: Href) {
  await act(async () => navigateTab(path));
  await settleInsightLinkBack();
}

/** Opens the sheet and follows a link from it, the way the sheet's own links do. */
async function followFromSheet(target: RoutePath) {
  await act(async () => navigateTo('/sheets/insight'));
  await settleInsightLinkBack();
  await act(async () => followInsightLink(target, goBack, 'insight-1'));
  await settleInsightLinkBack();
}

async function pressBack() {
  await act(async () => router.back());
  await settleInsightLinkBack();
}

const STATUS_BAR = 47;

const WINDOW = { top: STATUS_BAR, bottom: 34, left: 0, right: 0 };

let bannerShown = false;

function Root() {
  return (
    <SafeAreaInsetsContext.Provider value={WINDOW}>
      <TopSafeAreaProvider startupErrorShown={bannerShown}>
        <BeneathTopSlot>
          <Stack screenOptions={{ headerShown: false }} />
        </BeneathTopSlot>
      </TopSafeAreaProvider>
    </SafeAreaInsetsContext.Provider>
  );
}

function FeedRoot() {
  return <Text testID="feed-header-height">{useHeaderHeight()}</Text>;
}

function InsetReport({ testID }: { testID: string }) {
  return <Text testID={testID}>{useSafeAreaInsets().top}</Text>;
}

function MapRoot() {
  return (
    <>
      <InsetReport testID="map-top" />
      <FullWindowModal visible>
        <InsetReport testID="modal-top" />
      </FullWindowModal>
    </>
  );
}

const APPLayout = {
  _layout: Root,
  '(tabs)/_layout': TabsLayout,
  '(tabs)/(feed)/_layout': FeedLayout,
  '(tabs)/(feed)/index': FeedRoot,
  '(tabs)/map': MapRoot,
};

function reading(testID: string): number {
  return Number(screen.getByTestId(testID).props.children);
}

async function settleLayout() {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(200);
  });
}

async function feedHeaderHeight(): Promise<number> {
  await renderRouter(APPLayout, { initialUrl: '/' });
  await settleLayout();
  return reading('feed-header-height');
}

const TOP_INSET = 47;

const engine = {
  getSyncStatus: jest.fn(() => ({
    state: SyncState.Syncing,
    completed: 2,
    total: 10,
    step: FfiSyncStep.Activities,
    stepItemsDone: 2,
    stepItemsTotal: 10,
  })),
  subscribe: jest.fn(() => () => {}),
};

function feedHeaderHeightPillsOverTabHeader(): number {
  return Number(screen.getByTestId('feed-header-height').props.children);
}

function RootPillsOverTabHeader() {
  return (
    <>
      <Stack screenOptions={{ headerShown: false }} />
      <FloatingPillStack />
    </>
  );
}

const APPPillsOverTabHeader = {
  _layout: RootPillsOverTabHeader,
  '(tabs)/_layout': TabsLayout,
  '(tabs)/(feed)/_layout': FeedLayout,
  '(tabs)/(feed)/index': FeedRoot,
  '(tabs)/map': () => <Text>map</Text>,
};

const PILL_HEIGHT = 32;

function pillTop(testID: string): number {
  return StyleSheet.flatten(screen.getByTestId(testID).props.style).top;
}

async function layOutPills() {
  for (const testID of ['floating-pill-offline', 'floating-pill-sync']) {
    await fireEvent(screen.getByTestId(testID), 'layout', {
      nativeEvent: { layout: { x: 0, y: 0, width: 360, height: PILL_HEIGHT } },
    });
  }
}

function expectStackedFrom(first: number) {
  expect(pillTop('floating-pill-offline')).toBe(first);
  expect(pillTop('floating-pill-sync')).toBe(first + PILL_HEIGHT + spacing.xs);
}

const mockMounts = { navigator: 0, screen: 0 };

let mockSystemScheme: NonNullable<ColorSchemeName> = 'light';

async function setPreference(preference: 'system' | 'light' | 'dark'): Promise<void> {
  await actTabsLayoutThemeFlip(async () => {
    await setThemePreference(preference);
  });
}

function SchemeProbe() {
  const scheme = useResolvedColorScheme();
  return <Text testID="scheme">{scheme}</Text>;
}

function Harness() {
  return (
    <>
      <SchemeProbe />
      <TabsLayout />
    </>
  );
}

type Listeners = (props: {
  navigation: { getParent: () => { setOptions: (options: object) => void } };
  route: { name: string };
}) => Record<string, () => void>;

let mockScreenListeners: Listeners | undefined;

const mockScreenNames: string[] = [];

const mockSetOptions = jest.fn();

const tabNavigation = { getParent: () => ({ setOptions: mockSetOptions }) };

afterAll(settleVariants);

describe('_layout', () => {
  beforeAll(() => {
    useVariant('expo-router', 0);
    useVariant('@/features/recording', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('@/features/routes/hooks/useRouteReoptimisation', 0);
    useVariant('@/shared/app/appBackground', 0);
    useVariant('@/features/settings/lib/autobackup', 0);
    useVariant('react-i18next', 0);
    useVariant('@/shared/app/useTheme', 0);
    useVariant('@/shared/app/NetworkContext', 0);
    useVariant('@/shared/native/useSyncHealth', 0);
    useVariant('veloqrs', 0);
    useVariant('@/shared/app', 0);
    useVariant('react-native-safe-area-context', 0);
    useVariant('@/shared/storage', 0);
    useVariant('react-native/Libraries/Utilities/useColorScheme', 0);
  });

  describe('coldLinkStackRoot', () => {
    beforeAll(() => {
      useVariant('@/features/recording', 0);
    });

    /**
     * Scenario: the app is started cold by a system link (a notification, a widget,
     * a Live Activity), so the router builds its first stack from that link alone,
     * or a held ride is resumed at launch over whatever the launch route was.
     *
     * Expected behaviour: the tab group sits under every stack screen, so back on
     * Android goes to the Feed rather than out of the app, and iOS draws a back
     * control. Signing in from a cold link, or being sent to the login screen from
     * one, does not leave a second tab group in the stack.
     */

    // The shared setup stubs the router for render tests; this suite needs the real one.

    /** The app rendered at a link, kept so the state helpers read its router. */

    /**
     * Runs the app until no timer is left. The router queues each navigation for a later pass, so
     * a redirect the root layout makes as it renders lands one pass after the render that asked.
     */

    beforeEach(() => {
      mockResumeHeldRide.mockReset();
      mockResumeHeldRide.mockResolvedValue(null);
      signedIn();
    });

    it.each([
      ['/activity/i999', 'activity/[id]'],
      ['/section/s1', 'section/[id]'],
      ['/route/r1', 'route/[id]'],
      ['/record', 'record'],
    ])('a cold link to %s opens over the tab group', async (initialUrl, screen) => {
      const result = await open({ initialUrl });
      await settle();

      expect(routeNames()).toEqual(['(tabs)', screen]);
      expect(result.getPathname()).toBe(initialUrl);
    });

    it('a plain launch holds the tab group alone', async () => {
      await open({ initialUrl: '/' });
      await settle();

      expect(routeNames()).toEqual(['(tabs)']);
    });

    it('back from a cold-linked screen lands on the Feed', async () => {
      const result = await open({ initialUrl: '/activity/i999' });
      await settle();

      expect(router.canGoBack()).toBe(true);
      await act(() => router.back());
      await settle();
      expect(routeNames()).toEqual(['(tabs)']);
      expect(result.getPathname()).toBe('/');
    });

    it('a held ride resumed at a plain launch keeps the tab group under it', async () => {
      mockResumeHeldRide.mockResolvedValue('/recording/review');
      await open({ initialUrl: '/' });
      await settle();

      expect(mockResumeHeldRide).toHaveBeenCalledWith('i1');
      expect(routeNames()).toEqual(['(tabs)', 'recording/review']);
    });

    it('a held ride resumed over a cold link takes its place over the tab group', async () => {
      mockResumeHeldRide.mockResolvedValue('/recording/cycling');
      const result = await open({ initialUrl: '/record' });
      await settle();

      expect(routeNames()).toEqual(['(tabs)', 'recording/[type]']);
      expect(result.getPathname()).toBe('/recording/cycling');
    });

    it('the record screen swapping itself for the review keeps the tab group under it', async () => {
      await open({ initialUrl: '/record' });
      await settle();

      await act(() => router.replace('/recording/review'));
      await settle();
      expect(routeNames()).toEqual(['(tabs)', 'recording/review']);
    });

    it('a signed-out cold link sends the athlete to login without a tab group to go back to', async () => {
      signedOut();
      const result = await open({ initialUrl: '/activity/i999' });
      await settle();

      expect(result.getPathname()).toBe('/login');
      expect(routeNames()).toEqual(['login']);
    });

    it('signing in on a cold login screen lands on one tab group', async () => {
      signedOut();
      const result = await open({ initialUrl: '/login' });
      await settle();

      signedIn();
      await settle();

      expect(result.getPathname()).toBe('/');
      expect(routeNames()).toEqual(['(tabs)']);
    });

    it('signing in after a signed-out cold link lands on one tab group', async () => {
      signedOut();
      const result = await open({ initialUrl: '/section/s1' });
      await settle();

      signedIn();
      await settle();

      expect(result.getPathname()).toBe('/');
      expect(routeNames()).toEqual(['(tabs)']);
    });
  });

  describe('insightLinkBack', () => {
    beforeAll(() => {
      useVariant('@/features/recording', 1);
    });

    /**
     * Scenario: on Insights, an insight's sheet is opened and one of its links followed, to a stack
     * screen over the tabs (a section, a route, an activity) or to another tab's own screen (Fitness
     * on the window an insight compared). Then back is pressed, as Android's back button does.
     *
     * Expected behaviour: back from a stack screen an insight opened returns to the insight's sheet,
     * still open where it was, and back from that sheet returns to Insights. A tab's own screen
     * cannot sit over the sheet, so back from it returns to Insights with the insight's sheet reopened. The tab bar keeps its own
     * rule: back from a tab chosen there goes to the Feed.
     */

    // The shared setup stubs the router for render tests; this suite needs the real one.

    /** Android's back button: the container's go-back, bubbling from the screen in front. */

    beforeEach(() => {
      useAuthStore.setState({
        isLoading: false,
        isAuthenticated: true,
        authMethod: 'apiKey',
        apiKey: 'key',
        athleteId: 'i1',
        isDemoMode: false,
      });
    });

    it.each<[RoutePath, string]>([
      ['/section/s1', '/section/s1'],
      ['/route/r1', '/route/r1'],
      ['/activity/a1', '/activity/a1'],
    ])(
      'back from %s opened by an insight returns to the insight, then to Insights',
      async (target, opened) => {
        await openApp();
        await chooseTab('/insights');

        await followFromSheet(target);
        expect(app.getPathname()).toBe(opened);

        await pressBack();
        expect(app.getPathname()).toBe('/sheets/insight');

        await pressBack();
        expect(app.getPathname()).toBe('/insights');
      }
    );

    it.each<[RoutePath, string]>([
      ['/fitness?range=3m', '/fitness'],
      ['/fitness?date=2026-01-05', '/fitness'],
    ])('back from %s opened by an insight returns to the insight', async (target, opened) => {
      await openApp();
      await chooseTab('/insights');

      await followFromSheet(target);
      expect(app.getPathname()).toBe(opened);

      await pressBack();
      expect(app.getPathname()).toBe('/sheets/insight');

      await pressBack();
      expect(app.getPathname()).toBe('/insights');
    });

    it('back from a second insight link into Fitness still returns to the insight', async () => {
      await openApp();
      await chooseTab('/insights');

      await followFromSheet('/fitness?range=3m');
      await pressBack();
      await pressBack();
      await followFromSheet('/fitness?range=1y');
      expect(app.getPathname()).toBe('/fitness');

      await pressBack();
      expect(app.getPathname()).toBe('/sheets/insight');
      await pressBack();
      expect(app.getPathname()).toBe('/insights');
    });

    it('back from a tab chosen on the tab bar goes to the Feed', async () => {
      await openApp();
      await chooseTab('/insights');
      await chooseTab('/fitness');

      await pressBack();
      expect(app.getPathname()).toBe('/');
    });

    it('back from a tab chosen on the tab bar after an insight link goes to the Feed', async () => {
      await openApp();
      await chooseTab('/insights');
      await followFromSheet('/fitness?range=3m');
      await chooseTab('/map');
      await chooseTab('/fitness');

      await pressBack();
      expect(app.getPathname()).toBe('/');
    });
  });
});

vaultDescribe('_layout', () => {
  beforeAll(() => {
    useVariant('expo-router', 0);
    useVariant('@/features/recording', 2);
    useVariant('@/shared/native/engine', 1);
    useVariant('@/features/routes/hooks/useRouteReoptimisation', 1);
    useVariant('@/shared/app/appBackground', 1);
    useVariant('@/features/settings/lib/autobackup', 1);
    useVariant('react-i18next', 1);
    useVariant('@/shared/app/useTheme', 1);
    useVariant('@/shared/app/NetworkContext', 1);
    useVariant('@/shared/native/useSyncHealth', 1);
    useVariant('veloqrs', 0);
    useVariant('@/shared/app', 0);
    useVariant('react-native-safe-area-context', 0);
    useVariant('@/shared/storage', 0);
    useVariant('react-native/Libraries/Utilities/useColorScheme', 0);
  });

  describe('headerFlushBeneathBanner', () => {
    beforeAll(() => {
      useVariant('expo-router', 0);
      useVariant('@/shared/app/useTheme', 1);
      useVariant('@/shared/app/NetworkContext', 1);
      useVariant('@/shared/native/useSyncHealth', 1);
      useVariant('@/shared/native/engine', 1);
      useVariant('veloqrs', 0);
      useVariant('@/shared/app', 0);
      useVariant('react-native-safe-area-context', 0);
      useVariant('@/shared/storage', 0);
      useVariant('react-native/Libraries/Utilities/useColorScheme', 0);
    });

    /**
     * Scenario: a banner fills the top slot, which pads the status bar and pushes the stack down
     * beneath it. Every stack screen's native header and every screen reading the safe area used to
     * take the status-bar inset again, so a band the height of the status bar opened between the
     * banner and the header.
     *
     * Expected behaviour: beneath a filled slot the stack sees no top inset, so the header starts
     * flush under the banner, and a modal, which covers the whole window, still clears the status bar.
     */

    beforeEach(() => {
      bannerShown = false;
    });

    describe('the stack beneath the top slot', () => {
      it('draws a tab root header flush under a banner rather than padding the status bar again', async () => {
        const underStatusBar = await feedHeaderHeight();
        screen.unmount();
        bannerShown = true;
        const underBanner = await feedHeaderHeight();

        expect(underStatusBar).toBeGreaterThan(STATUS_BAR);
        expect(underBanner).toBe(underStatusBar - STATUS_BAR);
      });

      it('gives a headerless screen no top inset under a banner, and the window inset when the slot is empty', async () => {
        bannerShown = true;
        await renderRouter(APPLayout, { initialUrl: '/' });
        await settleLayout();
        await act(() => router.navigate('/map'));
        await settleLayout();
        expect(reading('map-top')).toBe(0);
        screen.unmount();

        bannerShown = false;
        await renderRouter(APPLayout, { initialUrl: '/' });
        await settleLayout();
        await act(() => router.navigate('/map'));
        await settleLayout();
        expect(reading('map-top')).toBe(STATUS_BAR);
      });

      it('gives a modal the whole window inset, since it covers the banner and the status bar', async () => {
        bannerShown = true;
        await renderRouter(APPLayout, { initialUrl: '/' });
        await settleLayout();
        await act(() => router.navigate('/map'));
        await settleLayout();

        expect(reading('modal-top')).toBe(STATUS_BAR);
      });
    });
  });

  describe('pillsOverTabHeader', () => {
    beforeAll(() => {
      useVariant('expo-router', 0);
      useVariant('@/shared/app/useTheme', 1);
      useVariant('@/shared/app/NetworkContext', 2);
      useVariant('@/shared/native/useSyncHealth', 0);
      useVariant('@/shared/native/engine', 2);
      useVariant('veloqrs', 0);
      useVariant('@/shared/app', 1);
      useVariant('react-native-safe-area-context', 1);
      useVariant('@/shared/storage', 0);
      useVariant('react-native/Libraries/Utilities/useColorScheme', 0);
    });

    /**
     * Scenario: a sync runs, or the device is offline, while a headered tab root is in
     * front. The pills mount at the root, above the stack, and float over the page.
     *
     * Expected behaviour: the stack starts `spacing.xs` below the status bar, over the
     * header the tab root draws rather than below its bottom edge, and below a banner
     * in the top slot when one is up, with the sync pill below the offline pill. The
     * map, which has no header, reads the same.
     */

    // The shared setup stubs the router for render tests; this suite needs the real one.

    /** The offline pill draws first and the sync pill below it, once both have laid out. */

    beforeEach(() => {
      (getEngine as jest.Mock).mockReturnValue(engine);
      useTopBannerHeights.setState({ heights: {} });
    });

    describe('the pills on the tab roots', () => {
      it('start under the status bar, over the native header of a headered tab root', async () => {
        await renderRouter(APPPillsOverTabHeader, { initialUrl: '/' });
        await settleLayout();

        await layOutPills();

        expect(feedHeaderHeightPillsOverTabHeader()).toBeGreaterThan(TOP_INSET + spacing.xs);
        expectStackedFrom(TOP_INSET + spacing.xs);
      });

      it('start below a banner in the slot, over the header beneath it', async () => {
        await renderRouter(APPPillsOverTabHeader, { initialUrl: '/' });
        await settleLayout();
        await layOutPills();
        await act(async () => useTopBannerHeights.getState().setHeight('syncError', 96));

        expectStackedFrom(96 + spacing.xs);
      });

      it('start at the same place on the map, which has no header', async () => {
        await renderRouter(APPPillsOverTabHeader, { initialUrl: '/' });
        await settleLayout();
        await act(() => router.navigate('/map'));
        await settleLayout();
        await layOutPills();

        expectStackedFrom(TOP_INSET + spacing.xs);
      });
    });
  });

  describe('tabsLayoutThemeFlip', () => {
    beforeAll(() => {
      useVariant('expo-router', 1);
      useVariant('@/shared/app/useTheme', 0);
      useVariant('@/shared/app/NetworkContext', 0);
      useVariant('@/shared/native/useSyncHealth', 0);
      useVariant('@/shared/native/engine', 1);
      useVariant('veloqrs', 0);
      useVariant('@/shared/app', 0);
      useVariant('react-native-safe-area-context', 0);
      useVariant('@/shared/storage', 1);
      useVariant('react-native/Libraries/Utilities/useColorScheme', 1);
    });

    /**
     * Scenario: the tab navigator holds five screens, two of which boot WebViews.
     * A colour-scheme flip must reach them through the theme hooks, not by
     * rebuilding the navigator.
     *
     * Expected behaviour: the navigator and a screen under it mount once across
     * any number of scheme flips, and a flip to a preference that resolves to the
     * scheme already in force changes nothing.
     */

    beforeEach(async () => {
      mockMounts.navigator = 0;
      mockMounts.screen = 0;
      mockSystemScheme = 'light';
      await setPreference('light');
    });

    describe('tab navigator across a colour-scheme flip', () => {
      it('mounts once and stays mounted on a re-render with the scheme unchanged (control)', async () => {
        const api = await render(<Harness />);
        await api.rerender(<Harness />);

        expect(mockMounts).toEqual({ navigator: 1, screen: 1 });
      });

      it('does not remount the navigator or a screen when the scheme flips', async () => {
        const api = await render(<Harness />);

        await setPreference('dark');

        expect(api.getByTestId('scheme').props.children).toBe('dark');
        expect(mockMounts).toEqual({ navigator: 1, screen: 1 });
      });

      it('does not remount across two flips in a row', async () => {
        const api = await render(<Harness />);

        await setPreference('dark');
        await setPreference('light');

        expect(api.getByTestId('scheme').props.children).toBe('light');
        expect(mockMounts).toEqual({ navigator: 1, screen: 1 });
      });

      it('does not remount on a switch to system when the system scheme equals the current one', async () => {
        await render(<Harness />);

        await setPreference('system');

        expect(mockMounts).toEqual({ navigator: 1, screen: 1 });
      });
    });
  });

  describe('tabsNavigationTitle', () => {
    beforeAll(() => {
      useVariant('expo-router', 2);
      useVariant('@/shared/app/useTheme', 0);
      useVariant('@/shared/app/NetworkContext', 0);
      useVariant('@/shared/native/useSyncHealth', 0);
      useVariant('@/shared/native/engine', 1);
      useVariant('veloqrs', 0);
      useVariant('@/shared/app', 0);
      useVariant('react-native-safe-area-context', 0);
      useVariant('@/shared/storage', 0);
      useVariant('react-native/Libraries/Utilities/useColorScheme', 0);
    });

    /**
     * Scenario: the tab group sat in the root stack with an empty title, so a detail screen pushed
     * from a tab had nothing to name its back control after, and iOS fell back to a generic label.
     *
     * Expected behaviour: whenever a tab takes focus, the tab group's entry in the root stack is
     * titled with that tab's name.
     */

    // A tab's navigation, whose parent is the tab group's entry in the root stack.

    describe('the tab group title', () => {
      beforeEach(() => {
        mockScreenListeners = undefined;
        mockScreenNames.length = 0;
        mockSetOptions.mockClear();
      });

      it.each([
        ['(feed)', 'navigation.feed'],
        ['fitness', 'navigation.fitness'],
        ['map', 'navigation.map'],
        ['insights', 'navigation.insights'],
        ['settings', 'navigation.settings'],
      ])('names the group after the %s tab when it takes focus', async (tab, title) => {
        await render(<TabsLayout />);
        mockScreenListeners?.({ navigation: tabNavigation, route: { name: tab } }).focus?.();
        expect(mockSetOptions).toHaveBeenLastCalledWith({ title });
      });

      it('registers Settings as a tab of the group', async () => {
        await render(<TabsLayout />);
        expect(mockScreenNames).toContain('settings');
      });

      it('follows a second tab focus rather than keeping the first', async () => {
        await render(<TabsLayout />);
        mockScreenListeners?.({ navigation: tabNavigation, route: { name: 'map' } }).focus?.();
        mockScreenListeners?.({ navigation: tabNavigation, route: { name: 'fitness' } }).focus?.();
        expect(mockSetOptions).toHaveBeenCalledTimes(2);
        expect(mockSetOptions).toHaveBeenLastCalledWith({ title: 'navigation.fitness' });
      });
    });
  });
});
