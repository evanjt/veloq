import { act, fireEvent, render } from '@testing-library/react-native';
import DebugScreen from '@/app/debug';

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

const mockDownloadEveryOriginalNow = jest.fn();

const mockSyncManager = {
  downloadEveryOriginalNow: mockDownloadEveryOriginalNow,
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
 * Scenario: the Download every original now button sits beside the lifted
 * switch and asks the engine to waive the originals' share for this run.
 *
 * Expected behaviour: absent while the cap is down, one engine call when
 * pressed with it lifted, and a refusal shown on screen.
 */
describe('the download every original button', () => {
  beforeEach(() => {
    mockRequestBudget.mockImplementation(requestBudget);
    mockEngine.backfillCapLifted = false;
    mockDownloadEveryOriginalNow.mockReset();
  });

  it('is absent while the cap is down', async () => {
    const screen = await openRequestBudget();
    expect(screen.queryByTestId('debug-download-every-original')).toBeNull();
  });

  it('asks the engine once when pressed with the cap lifted', async () => {
    mockEngine.backfillCapLifted = true;
    const screen = await openRequestBudget();

    await fireEvent.press(screen.getByTestId('debug-download-every-original'));

    expect(mockDownloadEveryOriginalNow).toHaveBeenCalledTimes(1);
  });

  it('shows the engine error when the call is refused', async () => {
    mockEngine.backfillCapLifted = true;
    mockDownloadEveryOriginalNow.mockImplementationOnce(() => {
      throw new Error('refused');
    });
    const screen = await openRequestBudget();

    await fireEvent.press(screen.getByTestId('debug-download-every-original'));

    expect(screen.getByTestId('debug-backfill-cap-error')).toBeTruthy();
  });
});

async function openBackgroundNotifications() {
  const screen = await render(<DebugScreen />);
  await act(async () => {});
  await fireEvent.press(screen.getByTestId('debug-section-background-notifications'));
  await act(async () => {});
  return screen;
}

const pushRun = (activityId: string, times: Record<string, number | undefined>) => ({
  ts: 1_758_000_002,
  activityId,
  outcome: 'posted',
  detail: undefined,
  postedTitle: undefined,
  postedBody: undefined,
  claim: undefined,
  started: undefined,
  fetchMs: undefined,
  indexMs: undefined,
  regroupMs: undefined,
  sectionsMs: undefined,
  ladderMs: undefined,
  ...times,
});

/**
 * Scenario: the native push worker recorded one run timed through every phase
 * but its section detection, and one from before runs were timed.
 *
 * Expected behaviour: the timed run shows each phase it reached in milliseconds,
 * in the order the push runs them, and the untimed run shows no phase line.
 */
describe('the push run phase times', () => {
  it('shows how long each phase took and leaves out the ones never reached', async () => {
    mockPushRuns.mockImplementation(() => [
      pushRun('i12347', {
        started: 1_758_000_000.25,
        fetchMs: 120.4,
        indexMs: 840,
        regroupMs: 62.25,
        ladderMs: 18.75,
      }),
      pushRun('i12348', {}),
    ]);

    const screen = await openBackgroundNotifications();

    expect(
      screen.getByText('fetch 120 ms · index 840 ms · regroup 62 ms · ladder 19 ms')
    ).toBeTruthy();
    expect(screen.queryAllByText(/^fetch |^index |^regroup |^ladder /)).toHaveLength(1);
  });
});
