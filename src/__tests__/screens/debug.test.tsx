import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import DebugScreen from '@/app/debug';
import { Platform, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { headerLargeTitle } from '@/shared/app/screenHeaders';
import { ScreenRefreshControl } from '@/shared/ui/ScreenRefreshControl';
import { spacing } from '@/theme';
import { useAuthStore } from '@/shared/app/AuthStore';
import { SupportCard } from '@/features/home/components/SupportCard';
import { useWhatsNewStore } from '@/features/settings/stores/WhatsNewStore';
import { useSupportStore } from '@/shared/app/SupportStore';
import { openLaunchSession } from '../__shared__/launchSession';

jest.mock('expo-constants', () => ({
  ...jest.requireActual('expo-constants'),
  expoConfig: { version: '0.0.0' },
}));
jest.mock('@expo/vector-icons', () => ({ MaterialCommunityIcons: () => null }));
jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));
jest.mock('@/features/insights/lib/taskRunLog', () => ({
  readTaskRuns: jest.fn(async () => []),
  clearTaskRuns: jest.fn(async () => {}),
}));
jest.mock('@/features/routes/components/SyncDebugSection', () => ({
  SyncDebugSection: () => {
    const { Text } = require('react-native');
    return <Text testID="sync-tools">sync tools</Text>;
  },
}));
// The barrel's `sync` namespace over a host whose engine is the backfill-cap SyncManager, so the
// switch reaches the delegate that calls it, and nothing stands in for it. Each describe sets the
// dashboard reads it needs, and the first beforeEach below gives every other one its defaults.
jest.mock('veloqrs', () => {
  const { bindDelegates } = require('../../../modules/veloqrs/src/delegates/bind');
  const syncDelegates = require('../../../modules/veloqrs/src/delegates/sync');
  const host = {
    ready: true,
    engine: { sync: () => mockSyncManager },
    write: (_name: string, run: () => void) => run(),
    timed: (_name: string, run: () => unknown) => run(),
  };
  return require('../__shared__/veloqrsStub').withOverrides({
    EngineClient: {
      getInstance: () => ({
        getStats: mockGetStats,
        dashboardData: () => ({
          pushRuns: mockPushRuns(),
          garminChecks: mockGarminChecks(),
          requestBudget: mockRequestBudget(),
        }),
        engineEventDiagnostics: () => ({
          live: true,
          bindingInitError: null,
          observerError: null,
          received: {},
          delivered: {},
          listeners: {},
        }),
      }),
    },
    sync: bindDelegates(host, syncDelegates),
  });
});
jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  useSegments: () => ['debug'],
}));
jest.mock('@/shared/storage', () => ({
  getSetting: jest.fn().mockResolvedValue(null),
  setSetting: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('@/shared/app/useDonation', () => ({
  useDonation: () => ({
    products: [],
    isAvailable: false,
    isPurchasing: false,
    purchaseSuccess: false,
    purchase: jest.fn(),
  }),
}));

const mockGetStats = jest.fn(() => ({ activityCount: 1 }));

const mockPushRuns = jest.fn((): unknown[] => []);
const mockGarminChecks = jest.fn((): unknown[] => []);

const mockRequestBudget = jest.fn((): unknown => undefined);

beforeEach(() => {
  mockGetStats.mockReset();
  mockGetStats.mockImplementation(() => ({ activityCount: 1 }));
  mockPushRuns.mockReset();
  mockGarminChecks.mockReset();
  mockGarminChecks.mockImplementation(() => []);
  mockPushRuns.mockImplementation(() => []);
  mockRequestBudget.mockReset();
  mockRequestBudget.mockImplementation(() => undefined);
});

const mockEngine = { backfillCapLifted: false };

const mockSetBackfillCapLifted = jest.fn((lifted: boolean) => {
  mockEngine.backfillCapLifted = lifted;
});

const mockSyncManager = {
  setBackfillCapLifted: mockSetBackfillCapLifted,
  getSyncStatus: () => undefined,
};

const requestBudget = () => ({
  userToday: 41,
  syncToday: 12,
  backfillToday: 230,
  backfillPerDay: 600,
  backfillLastFifteenMinutes: 87,
  backfillPerFifteenMinutes: 100,
  syncLastFifteenMinutes: 3,
  syncPerFifteenMinutes: 50,
  cooldownUntil: undefined,
  poolRemainingFifteenMinutes: undefined,
  poolRemainingDaily: undefined,
  poolLimitFifteenMinutes: undefined,
  poolLimitDaily: undefined,
  poolSeenAt: undefined,
  poolHoldUntil: undefined,
  nextReset: 1_772_670_600,
  pairResponses: 0,
  lastRemainingFifteenMinutes: undefined,
  lastRemainingDaily: undefined,
  lastPairAt: undefined,
  backfillCapLifted: mockEngine.backfillCapLifted,
  signedInWith: 'apiKey',
});

const SWITCH = 'Lift the daily backfill cap';

async function openRequestBudget() {
  const screen = await render(<DebugScreen />);
  await act(async () => {});
  await fireEvent.press(screen.getByTestId('debug-section-request-budget'));
  await act(async () => {});
  return screen;
}

const switchOn = (screen: Awaited<ReturnType<typeof openRequestBudget>>, checked: boolean) =>
  screen.getByRole('switch', { name: SWITCH, checked });

const pushRuns = () => [
  {
    ts: 1_758_000_000,
    activityId: 'i12345',
    outcome: 'no-string-bundle',
    detail: undefined,
    postedTitle: undefined,
    postedBody: undefined,
    claim: undefined,
  },
  {
    ts: 1_757_999_000,
    activityId: 'i12344',
    outcome: 'failed',
    detail: 'the detail of i12344: offline',
    postedTitle: undefined,
    postedBody: undefined,
    claim: undefined,
  },
];

async function openBackgroundNotifications() {
  const screen = await render(<DebugScreen />);
  await act(async () => {});
  await fireEvent.press(screen.getByTestId('debug-section-background-notifications'));
  await act(async () => {});
  return screen;
}

const COOLDOWN_UNTIL = 1_772_619_000;

const NEXT_RESET = 1_772_670_600;

const budget = () => ({
  userToday: 41,
  syncToday: 12,
  backfillToday: 230,
  backfillPerDay: 600,
  backfillLastFifteenMinutes: 87,
  backfillPerFifteenMinutes: 100,
  syncLastFifteenMinutes: 3,
  syncPerFifteenMinutes: 50,
  cooldownUntil: COOLDOWN_UNTIL as number | undefined,
  poolRemainingFifteenMinutes: undefined as number | undefined,
  poolRemainingDaily: undefined as number | undefined,
  poolLimitFifteenMinutes: undefined as number | undefined,
  poolLimitDaily: undefined as number | undefined,
  poolSeenAt: undefined as number | undefined,
  poolHoldUntil: undefined as number | undefined,
  nextReset: NEXT_RESET,
  pairResponses: 0,
  lastRemainingFifteenMinutes: undefined as number | undefined,
  lastRemainingDaily: undefined as number | undefined,
  lastPairAt: undefined as number | undefined,
  backfillCapLifted: false,
  signedInWith: 'oauth' as string | undefined,
});

async function pressPreset(days: number) {
  const screen = await render(
    <View>
      <SupportCard holdsAsk />
      <DebugScreen />
    </View>
  );
  await act(async () => {});
  expect(screen.queryByTestId('support-card')).toBeNull();
  await fireEvent.press(screen.getByTestId('debug-section-support-card'));
  await fireEvent.press(screen.getByTestId(`debug-support-preset-${days}d`));
  await act(async () => {});
  return screen;
}

/**
 * Scenario: the lifted-cap switch on the Developer Dashboard writes the setting
 * through the sync namespace the barrel exports, and the SyncManager it reaches
 * holds the flag, so the switch reads what the engine kept after the refresh.
 *
 * Expected behaviour: one call to SyncManager.setBackfillCapLifted per toggle,
 * the switch stays where the engine left it, and a refusal is shown on screen.
 */
describe('the lifted backfill cap switch', () => {
  beforeEach(() => {
    mockRequestBudget.mockImplementation(requestBudget);
    mockEngine.backfillCapLifted = false;
    mockSetBackfillCapLifted.mockClear();
  });

  it('calls SyncManager once and keeps the switch on after the refresh', async () => {
    const screen = await openRequestBudget();

    await fireEvent.press(screen.getByLabelText(SWITCH));
    await act(async () => {});

    expect(mockSetBackfillCapLifted).toHaveBeenCalledTimes(1);
    expect(mockSetBackfillCapLifted).toHaveBeenCalledWith(true);
    expect(switchOn(screen, true)).toBeTruthy();
  });

  it('calls SyncManager once and keeps the switch off after the refresh', async () => {
    mockEngine.backfillCapLifted = true;
    const screen = await openRequestBudget();

    await fireEvent.press(screen.getByLabelText(SWITCH));
    await act(async () => {});

    expect(mockSetBackfillCapLifted).toHaveBeenCalledTimes(1);
    expect(mockSetBackfillCapLifted).toHaveBeenCalledWith(false);
    expect(switchOn(screen, false)).toBeTruthy();
  });

  it('shows the engine error when the write is refused', async () => {
    mockSetBackfillCapLifted.mockImplementationOnce(() => {
      throw new Error('refused');
    });
    const screen = await openRequestBudget();

    await fireEvent.press(screen.getByLabelText(SWITCH));

    expect(screen.getByTestId('debug-backfill-cap-error')).toBeTruthy();
    expect(switchOn(screen, false)).toBeTruthy();
  });
});

/**
 * Scenario: on iOS 26 the developer dashboard's refresh control stopped its large title tracking
 * the scroll view, so the list scrolled under a title that never collapsed.
 *
 * Expected behaviour: it keeps the small title, and rendered on iOS its scroll view keeps the
 * refresh control and its own bottom spacing, with nothing added for a tab bar that does not draw
 * on a stack screen.
 */
vaultDescribe('developer dashboard scroll view', () => {
  const originalOS = Platform.OS;

  afterEach(() => {
    Platform.OS = originalOS;
  });

  it('keeps the small title on every platform', () => {
    expect(headerLargeTitle('debug', 'ios')).toBe(false);
    expect(headerLargeTitle('debug', 'android')).toBe(false);
  });

  it('keeps the refresh control and pads nothing for a tab bar', async () => {
    Platform.OS = 'ios';
    const { UNSAFE_getAllByType, UNSAFE_getByType } = await render(<DebugScreen />);

    const scroll = UNSAFE_getAllByType(ScrollView)[0];
    expect(scroll.props.contentInsetAdjustmentBehavior).toBe('automatic');
    expect(scroll.props.refreshControl.type).toBe(ScreenRefreshControl);
    expect(UNSAFE_getByType(RefreshControl)).toBeTruthy();
    expect(StyleSheet.flatten(scroll.props.contentContainerStyle).paddingBottom).toBe(spacing.md);
  });
});

/**
 * Scenario: a push lands, the tray shows only the generic placeholder, and the
 * phone is in hand. The native worker runs in a process with no JavaScript, so
 * nothing it did reached the task-run ring, and a device build logs at `Warn`,
 * so logcat held none of its `info` lines either.
 *
 * Expected behaviour: the Developer Dashboard lists the worker's own runs,
 * with the outcome that ended each one, beside the JavaScript task's log.
 */
vaultDescribe('the dashboard on the native push worker', () => {
  beforeEach(() => {
    mockPushRuns.mockImplementation(pushRuns);
  });

  it('names the outcome that ended each run', async () => {
    const screen = await openBackgroundNotifications();

    expect(screen.getByText('no-string-bundle')).toBeTruthy();
    expect(screen.getByText('failed')).toBeTruthy();
  });

  it('carries the activity and the reason behind a failure', async () => {
    const screen = await openBackgroundNotifications();

    expect(screen.getByText('i12345')).toBeTruthy();
    expect(screen.getByText('i12344 · the detail of i12344: offline')).toBeTruthy();
  });

  it('expands a posted run to its entry and the claim behind it', async () => {
    mockPushRuns.mockReturnValueOnce([
      {
        ts: 1_758_000_000,
        activityId: 'i12346',
        outcome: 'posted',
        detail: undefined,
        postedTitle: 'New record',
        postedBody: 'A record on the Quarry Lap',
        claim: {
          ts: 1_758_000_000,
          title: 'New record',
          body: 'A record on the Quarry Lap',
          rung: 'section_pr',
          path: 'webhook',
          placement: 'post',
          sportType: 'Run',
          sentence: 'A record on the Quarry Lap',
          settled: true,
          facts: '{"sections":[]}',
        },
      },
    ]);
    const screen = await openBackgroundNotifications();
    expect(screen.queryByText('rung: section_pr')).toBeNull();

    await fireEvent.press(screen.getByTestId('debug-push-run-i12346'));

    expect(screen.getByText('posted: New record / A record on the Quarry Lap')).toBeTruthy();
    expect(screen.getByText('rung: section_pr')).toBeTruthy();
    expect(screen.getByText('route settled: yes')).toBeTruthy();
  });

  it('separates the worker from the JavaScript task, which writes its own log', async () => {
    const screen = await openBackgroundNotifications();

    expect(screen.getByText('Native push worker')).toBeTruthy();
    expect(screen.getByText('JavaScript task')).toBeTruthy();
    expect(screen.getByText('No background task runs recorded yet.')).toBeTruthy();
  });

  it('says so on an install that has had no push, rather than showing nothing', async () => {
    mockPushRuns.mockReturnValueOnce([]);

    const screen = await openBackgroundNotifications();

    expect(screen.getByText('No native push runs recorded yet.')).toBeTruthy();
  });
});

/**
 * Scenario: no Garmin alert came and the phone is in hand. The background
 * check runs with no JavaScript in its process, so the engine's own record is
 * the only answer.
 *
 * Expected behaviour: the Developer Dashboard lists each check beside the push
 * runs, with how it ended, what it sent and what Garmin answered.
 */
vaultDescribe('the dashboard on the background Garmin check', () => {
  it('names a refusal, the request it met and the retry the answer asked for', async () => {
    mockGarminChecks.mockImplementation(() => [
      {
        ts: 1_758_000_000,
        outcome: 'refused',
        detail: '429 on the list request, retry after 600s',
        trigger: 'background',
        tookMs: 120,
        requests: 1,
        token: 'reused',
        refusalStatus: 429,
        refusalRequest: 'list',
        retryAfterSecs: 600,
        holdUntil: 1_758_000_600,
        ridesListed: 0,
        ridesNew: 0,
        ridesPosted: 0,
        fastestPostSecs: undefined,
        slowestPostSecs: undefined,
      },
    ]);

    const screen = await openBackgroundNotifications();

    expect(screen.getByText('Garmin check')).toBeTruthy();
    expect(screen.getByText('refused')).toBeTruthy();
    expect(screen.getByText(/429 on the list request, retry after 600s/)).toBeTruthy();
    expect(screen.getByText(/0 listed, 0 new, 0 posted/)).toBeTruthy();
  });

  it('says so on an install that has run no check', async () => {
    const screen = await openBackgroundNotifications();

    expect(screen.getByText('No Garmin checks recorded yet.')).toBeTruthy();
  });
});

/**
 * Scenario: the backfill has stopped and the phone is in hand. Whether the
 * engine is holding it back for its share of the shared request limits, or
 * for a refusal's cooldown, is invisible from anything else on screen.
 *
 * Expected behaviour: the Developer Dashboard shows the request budget beside
 * the FFI table: each intent's requests against its allowance, any cooldown,
 * and when the daily count resets.
 */
vaultDescribe('the dashboard on the request budget', () => {
  beforeEach(() => {
    mockRequestBudget.mockReset();
    mockRequestBudget.mockImplementation(budget);
  });

  it('shows each intent against its allowance', async () => {
    const screen = await openRequestBudget();

    expect(screen.getByText('87 / 100')).toBeTruthy();
    expect(screen.getByText('230 / 600')).toBeTruthy();
    expect(screen.getByText('3 / 50')).toBeTruthy();
    expect(screen.getByText('12')).toBeTruthy();
    expect(screen.getByText('41')).toBeTruthy();
  });

  it('names the cooldown and the next reset', async () => {
    const screen = await openRequestBudget();

    expect(screen.getByText(new Date(COOLDOWN_UNTIL * 1000).toLocaleString())).toBeTruthy();
    expect(screen.getByText(new Date(NEXT_RESET * 1000).toLocaleString())).toBeTruthy();
  });

  it('says there is no cooldown rather than showing nothing', async () => {
    mockRequestBudget.mockReturnValueOnce({ ...budget(), cooldownUntil: undefined });

    const screen = await openRequestBudget();

    // The cooldown row and the pool hold row both read none.
    expect(screen.getAllByText('none')).toHaveLength(2);
  });

  it('shows the pool figure and its hold when a response carried the pair', async () => {
    mockRequestBudget.mockReturnValueOnce({
      ...budget(),
      poolRemainingFifteenMinutes: 300,
      poolRemainingDaily: 1_900,
      poolLimitFifteenMinutes: 2_500,
      poolLimitDaily: 8_000,
      poolSeenAt: COOLDOWN_UNTIL - 60,
      poolHoldUntil: NEXT_RESET,
    });

    const screen = await openRequestBudget();

    expect(screen.getByText('1900 / 8000')).toBeTruthy();
    expect(screen.getByText('300 / 2500')).toBeTruthy();
    expect(screen.getByText(new Date((COOLDOWN_UNTIL - 60) * 1000).toLocaleString())).toBeTruthy();
    expect(screen.getAllByText(new Date(NEXT_RESET * 1000).toLocaleString()).length).toBe(2);
  });

  it('says no pool figure was seen rather than showing nothing', async () => {
    const screen = await openRequestBudget();

    expect(screen.getByText('none seen this process')).toBeTruthy();
  });

  it('says so where the engine keeps no budget', async () => {
    mockRequestBudget.mockReturnValueOnce(undefined as never);

    const screen = await openRequestBudget();

    expect(screen.getByText('No request budget is kept in this build.')).toBeTruthy();
  });

  describe('the lifted backfill cap', () => {
    const keySession = (extra = {}) => ({
      ...budget(),
      signedInWith: 'apiKey',
      backfillCapLifted: false,
      ...extra,
    });
    const SWITCH = 'Lift the daily backfill cap';
    const WARNING = /may affect other users of Veloq using the API/;

    it('offers the switch with its warning on a personal-key session', async () => {
      mockRequestBudget.mockReturnValue(keySession() as never);

      const screen = await openRequestBudget();

      expect(screen.getByText('Signed in with')).toBeTruthy();
      expect(screen.getByText('personal key')).toBeTruthy();
      expect(screen.getByLabelText(SWITCH)).toBeTruthy();
      expect(screen.getByText(WARNING)).toBeTruthy();
    });

    it('shows the day row as lifted and keeps the warning on screen', async () => {
      mockRequestBudget.mockReturnValue(
        keySession({
          backfillCapLifted: true,
          backfillPerDay: undefined,
          backfillToday: 12,
        }) as never
      );

      const screen = await openRequestBudget();

      expect(screen.getByText('12 / no cap (lifted)')).toBeTruthy();
      expect(screen.getByText(WARNING)).toBeTruthy();
    });

    it('offers nothing on an OAuth session beyond naming it', async () => {
      mockRequestBudget.mockReturnValue(keySession({ signedInWith: 'oauth' }) as never);

      const screen = await openRequestBudget();

      expect(screen.getByText('OAuth')).toBeTruthy();
      expect(screen.queryByLabelText(SWITCH)).toBeNull();
      expect(screen.queryByText(WARNING)).toBeNull();
    });
  });

  describe('on the sign-in and the budget pair', () => {
    const signedInWith = (authMethod: 'oauth' | 'apiKey') =>
      useAuthStore.setState({ authMethod, isDemoMode: false, athleteId: 'i1' });

    it('names the key sign-in and says it sends no pair', async () => {
      signedInWith('apiKey');

      const screen = await openRequestBudget();

      expect(screen.getByText('settings.authApiKey')).toBeTruthy();
      expect(screen.getByText('never')).toBeTruthy();
      expect(
        screen.getByText(
          'The API key path sends no budget pair, so the budget hold does not apply.'
        )
      ).toBeTruthy();
    });

    it('names the OAuth sign-in and shows never while no pair has arrived', async () => {
      signedInWith('oauth');

      const screen = await openRequestBudget();

      expect(screen.getByText('settings.authOAuth')).toBeTruthy();
      expect(screen.getByText('never')).toBeTruthy();
      expect(screen.queryByText(/sends no budget pair/)).toBeNull();
    });

    it('counts the responses that carried the pair and shows the last one', async () => {
      signedInWith('oauth');
      mockRequestBudget.mockReturnValueOnce({
        ...budget(),
        pairResponses: 7,
        lastRemainingFifteenMinutes: 80,
        lastRemainingDaily: 900,
        lastPairAt: COOLDOWN_UNTIL,
      });

      const screen = await openRequestBudget();

      expect(
        screen.getByText(
          `7 responses, last 80 / 900 at ${new Date(COOLDOWN_UNTIL * 1000).toLocaleString()}`
        )
      ).toBeTruthy();
    });
  });
});

/**
 * Scenario: the debug screen reads engine stats to show them, and re-reads on
 * pull to refresh. The read was in the render body, so every re-render made
 * the call and the refresh key at the bottom of the screen keyed nothing.
 *
 * Expected behaviour: one read per mount, one more per refresh.
 */
vaultDescribe('debug screen engine stats', () => {
  it('reads stats once per mount and once more per refresh', async () => {
    const screen = await render(<DebugScreen />);
    await act(async () => {});

    expect(mockGetStats).toHaveBeenCalledTimes(1);

    await screen.rerender(<DebugScreen />);
    await act(async () => {});
    expect(mockGetStats).toHaveBeenCalledTimes(1);

    const refresh = screen.UNSAFE_getByType(RefreshControl);
    await act(async () => {
      refresh.props.onRefresh();
    });
    expect(mockGetStats).toHaveBeenCalledTimes(2);
  });
});

/**
 * Scenario: the developer dashboard's Support Card preset is used to put the
 * home feed's support card up, in a session whose one ask is not free for it:
 * a sync has never settled clean, as in demo mode, or another card already took
 * the ask.
 *
 * Expected behaviour: a preset that makes the card due hands it the session's
 * ask, so the card shows; one that leaves it not due shows nothing.
 */
vaultDescribe('support preset', () => {
  beforeEach(() => {
    useWhatsNewStore.setState({
      tourState: null,
      launchModal: null,
      restoreOffer: null,
      isLoaded: true,
      firstUseDate: null,
      useDays: 0,
    });
    useSupportStore.setState({
      isLoaded: true,
      lastActionDate: null,
      permanentlyDismissed: false,
      isLegacyPurchaser: false,
      dismissCount: 0,
    });
  });

  vaultDescribe('the Support Card preset on the developer dashboard', () => {
    it('shows the card where no sync has settled clean', async () => {
      openLaunchSession(true);
      const screen = await pressPreset(31);
      expect(screen.getByTestId('support-card')).toBeTruthy();
    });

    it('shows the card where another card took the session ask', async () => {
      openLaunchSession();
      useWhatsNewStore.setState({ sessionAsk: 'garmin', eligibleAsks: ['garmin'] });
      const screen = await pressPreset(31);
      expect(screen.getByTestId('support-card')).toBeTruthy();
    });

    it('shows nothing from a preset that leaves the card not due', async () => {
      openLaunchSession();
      const screen = await pressPreset(0);
      expect(screen.queryByTestId('support-card')).toBeNull();
    });
  });
});

/**
 * Scenario: the sync tools, which wipe and re-download the library, sat behind
 * a Sync tab in the athlete's Insights bar whenever debug mode was on.
 *
 * Expected behaviour: they live on the developer dashboard, the one place
 * developer tools are reached from.
 */
vaultDescribe('the developer dashboard', () => {
  it('carries the sync tools', async () => {
    const { getByTestId } = await render(<DebugScreen />);

    expect(getByTestId('sync-tools')).toBeTruthy();
  });
});
