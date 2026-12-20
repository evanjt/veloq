import React from 'react';
import { Alert, StyleSheet, View, processColor } from 'react-native';
import { fireEvent, render, act, within } from '@testing-library/react-native';
import {
  FfiControlReason,
  FfiGarminPullPhase,
  FfiJobCommandOutcome,
  FfiJobControl,
  FfiJobState,
  FfiJobWait,
  settings,
  type FfiJobDetail,
  type FfiFailedActivity,
  FfiJobFailureReason,
  FfiSourceKind,
  FfiSyncErrorReason,
  SyncState,
  type FfiJobRow,
  type FfiJobsListData,
} from 'veloqrs';
import { BackgroundJobPage } from '@/features/settings/components/BackgroundJobPage';
import { JobErrorActivities } from '@/features/settings/components/JobErrorActivities';
import {
  BackgroundJobsActivityBar,
  JOB_PRESENTATION,
  jobIcon,
  jobPurposeKey,
} from '@/features/settings/components/BackgroundJobsActivityBar';
import { BACKGROUND_JOB_TOKENS } from '@/shared/native/backgroundJobTokens.generated';
import { loadableLocales } from '@/i18n/localeBundles';
import { resolvedLocale } from '@/__tests__/i18n/resolvedLocale';
import { initialiseI18n, changeLanguage } from '@/i18n';
import { formatClockOrDate, formatFileSize } from '@/shared/format/format';
import { routesStatus } from '@/__tests__/__shared__/routesStatusStub';
import { getEngine } from '@/shared/native/engine';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { BackgroundJobsHeaderItem } from '@/features/settings/components/BackgroundJobsHeaderItem';
import { SYNC_NOTICE_THRESHOLD_MS, SYNC_PILL_GRACE_MS } from '@/shared/ui/syncPillVisible';
import { useAuthStore } from '@/shared/app/AuthStore';
import { useDebugStore } from '@/features/settings/stores/DebugStore';
import { useNoticeAnchor } from '@/shared/app/noticeAnchor';
import { TabHeaderActions } from '@/shared/ui/TabHeaderActions';
import { colors, motionPresets } from '@/theme';

let mockFocused = true;
const mockStackScreen = jest.fn();
jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  Stack: {
    Screen: (props: unknown) => {
      mockStackScreen(props);
      return null;
    },
  },
  useIsFocused: () => mockFocused,
}));

jest.mock('@/shared/ui/ScreenSafeAreaView', () => ({
  ScreenSafeAreaView: ({ children }: { children: React.ReactNode }) => children,
}));

jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));

jest.mock('@/shared/app/NetworkContext', () => ({
  ...jest.requireActual('@/shared/app/NetworkContext'),
  useNetwork: () => mockUseNetwork(),
  useOfflineIndicator: () => mockUseNetwork().offlineIndicator,
}));

jest.mock('@/shared/native/useSyncHealth', () => ({
  ...jest.requireActual('@/shared/native/useSyncHealth'),
  useSyncHealth: () => mockUseSyncHealth(),
}));

jest.mock('@/shared/ui/reduceMotion', () => ({
  ...jest.requireActual('@/shared/ui/reduceMotion'),
  useReduceMotion: () => mockUseReduceMotion(),
}));

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides({
        elevation: { retryDownloadsNow: () => mockRetryDownloadsNow() },
      }),
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides({
        settings: require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
          require('@/shared/native/engine').getEngine()
        ).settings,
      }),
    () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
  ])
);

jest.mock('@/features/settings/hooks/useBackgroundJobs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/hooks/useBackgroundJobs',
    [
      () => ({
        useJobsList: () => mockUseJobsList(),
      }),
      () => jest.requireActual('@/features/settings/hooks/useBackgroundJobs'),
    ]
  )
);

jest.mock('@/shared/native/engine', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/native/engine',
    [
      () => jest.requireActual('@/shared/native/engine'),
      () => {
        const getEngine = jest.fn();
        return { getEngine, isEngineReady: () => getEngine() != null };
      },
    ],
    1
  )
);

jest.mock('@/features/routes', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/routes',
    [() => jest.requireActual('@/features/routes'), () => ({ getPhaseDisplayKey: () => null })],
    1
  )
);

jest.mock('@/shared/app/navigation', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/app/navigation',
    [
      () => jest.requireActual('@/shared/app/navigation'),
      () => ({
        navigateTo: (...args: unknown[]) => mockNavigateTo(...args),
      }),
    ],
    1
  )
);

const mockRetryDownloadsNow = jest.fn();

const mockUseSyncStatus = jest.fn();

jest.mock('@/shared/native/useSyncStatus', () => {
  const actual = jest.requireActual('@/shared/native/useSyncStatus');
  return {
    ...actual,
    useSyncStatus: () => mockUseSyncStatus() ?? actual.useSyncStatus(),
  };
});

const mockUseJobsList = jest.fn();
const mockUseNetwork = jest.fn();
const mockUseSyncHealth = jest.fn();
const mockUseReduceMotion = jest.fn();

const IDLE_SYNC_HEALTH = {
  running: false,
  failed: [],
  pausedUntilMs: null,
  pausedSource: null,
  lastSuccessAt: null,
  settled: true,
};

const SYNCING = { state: SyncState.Syncing } as unknown as ReturnType<typeof mockUseSyncStatus>;

type Rendered = Awaited<ReturnType<typeof render>>;

/** The colour of the mark's filled ring, as the platform reads it. */
function ringColour(tree: Rendered): ReturnType<typeof processColor> {
  return tree.getByTestId('background-jobs-header-ring-arc').props.stroke.payload;
}

/** The share of the mark's ring that is drawn, from the arc's dash against its circumference. */
function ringShare(tree: Rendered): number {
  const [drawn, circumference] = String(
    tree.getByTestId('background-jobs-header-ring-arc').props.strokeDasharray
  )
    .split(/[ ,]+/)
    .map(Number);
  return drawn / circumference;
}

type JsonNode = { props?: { testID?: string }; children?: (JsonNode | string)[] | null };

/** Every testID in the rendered tree, in the order it draws them. */
function testIDsInOrder(node: unknown): string[] {
  if (node === null || typeof node !== 'object') return [];
  if (Array.isArray(node)) return node.flatMap(testIDsInOrder);
  const { props, children } = node as JsonNode;
  return [...(props?.testID ? [props.testID] : []), ...(children ?? []).flatMap(testIDsInOrder)];
}

function jobRow(token: string, over: Partial<FfiJobRow> = {}): FfiJobRow {
  return {
    job: token,
    state: FfiJobState.Idle,
    done: 0,
    total: 0,
    owed: 0,
    waitsOn: new FfiJobWait.None(),
    controls: [],
    notStoppable: false,
    failedActivities: 0,
    ...over,
  };
}

const job = jobRow;

function mockRows(rows: FfiJobRow[]) {
  mockUseJobsList.mockReturnValue(listData(rows));
}

function listData(
  rows: FfiJobRow[],
  dailyLimit?: FfiJobsListData['dailyLimit'],
  entries: FfiJobsListData['history'] = []
): FfiJobsListData {
  return dailyLimit === undefined
    ? { rows, history: entries }
    : { rows, dailyLimit, history: entries };
}

const mockGetEngine = getEngine as jest.MockedFunction<typeof getEngine>;

interface Run {
  job: string;
  finishedAt: number;
  outcome: string;
  handled: number;
  added: number;
  changed: number;
  retired: number;
  failed: number;
}

function run(job: string, over: Partial<Run> = {}): Run {
  return {
    job,
    finishedAt: Date.now() - 60_000,
    outcome: 'complete',
    handled: 0,
    added: 0,
    changed: 0,
    retired: 0,
    failed: 0,
    ...over,
  };
}

interface HistoryEntry extends Run {
  id: number;
}

let history: HistoryEntry[];

const DAY_MS = 86_400_000;

function entry(id: number, job: string, over: Partial<Run> = {}): HistoryEntry {
  return { id, ...run(job, over) };
}

let screenReads: number;

const listeners = new Map<string, Set<() => void>>();

function engine() {
  return {
    getRoutesStatusData: () => routesStatus({}),
    getJobsListData: () => {
      screenReads += 1;
      return { rows: [], history };
    },
    subscribe: (event: string, callback: () => void) => {
      const forEvent = listeners.get(event) ?? new Set<() => void>();
      forEvent.add(callback);
      listeners.set(event, forEvent);
      return () => forEvent.delete(callback);
    },
  } as unknown as ReturnType<typeof getEngine>;
}

async function emit(event: string) {
  await act(() => {
    listeners.get(event)?.forEach((callback) => callback());
  });
}

const mockNavigateTo = jest.fn();

afterAll(settleVariants);

describe('BackgroundJobsActivityBar', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('@/features/settings/hooks/useBackgroundJobs', 0);
    useVariant('@/shared/native/engine', 1);
    useVariant('@/features/routes', 1);
    useVariant('@/shared/app/navigation', 0);
  });

  describe('BackgroundJobsActivityBar', () => {
    beforeAll(() => {
      useVariant('veloqrs', 0);
      useVariant('@/features/settings/hooks/useBackgroundJobs', 0);
      useVariant('@/shared/native/engine', 0);
      useVariant('@/features/routes', 0);
      useVariant('@/shared/app/navigation', 1);
    });

    describe('BackgroundJobsActivityBar', () => {
      beforeAll(async () => {
        await initialiseI18n('en-GB');
      });

      beforeEach(async () => {
        await changeLanguage('en-GB');
        mockNavigateTo.mockReset();
        mockUseJobsList.mockReturnValue(listData([]));
        mockUseNetwork.mockReturnValue({ isOnline: true, offlineIndicator: 'none' });
        mockUseSyncHealth.mockReturnValue(IDLE_SYNC_HEALTH);
        useAuthStore.setState({ isAuthenticated: true, isDemoMode: false });
      });

      afterEach(() => {
        useAuthStore.setState({ isAuthenticated: false, isDemoMode: false });
      });

      it('lists a finished job whose work is done, and opens its page from the row', async () => {
        mockUseJobsList.mockReturnValue(
          listData([
            jobRow('detection', { state: FfiJobState.Done }),
            jobRow('backup', { state: FfiJobState.Idle }),
          ])
        );
        const tree = await render(<BackgroundJobsActivityBar />);

        const row = tree.getByTestId('background-job-detection');
        expect(row.props.accessibilityRole).toBe('button');
        expect(row.props.accessibilityLabel).toBe('Finding sections, Done');
        expect(tree.getByTestId('background-job-backup')).toBeTruthy();
        await fireEvent.press(row);
        expect(mockNavigateTo).toHaveBeenCalledWith({
          pathname: '/background-jobs/[job]',
          params: { job: 'detection' },
        });
      });

      it('draws a bar at the share done for a running job, and none for a job that counts nothing', async () => {
        mockUseJobsList.mockReturnValue(
          listData([
            jobRow('streamBackfill', { state: FfiJobState.Running, done: 40, total: 200 }),
            jobRow('cutover', { state: FfiJobState.Running }),
          ])
        );
        const tree = await render(<BackgroundJobsActivityBar />);

        expect(tree.getByTestId('background-job-streamBackfill-bar')).toBeTruthy();
        expect(
          StyleSheet.flatten(tree.getByTestId('background-job-streamBackfill-bar-fill').props.style)
            .width
        ).toBe('20%');
        expect(tree.getByTestId('background-job-streamBackfill-detail')).toHaveTextContent(
          '40 of 200'
        );
        expect(tree.queryByTestId('background-job-cutover-bar')).toBeNull();
      });

      it('names the reset time of a row waiting on the days request share', async () => {
        const resetsAtMs = Date.now() + 3_600_000;
        mockUseJobsList.mockReturnValue(
          listData(
            [
              jobRow('streamBackfill', {
                state: FfiJobState.Waiting,
                owed: 12,
                waitsOn: new FfiJobWait.DailyShare(),
                untilMs: resetsAtMs,
              }),
            ],
            { used: 100, perDay: 100, resetsAtMs }
          )
        );
        const tree = await render(<BackgroundJobsActivityBar />);

        expect(tree.getByTestId('background-job-streamBackfill-status')).toHaveTextContent(
          'Waiting'
        );
        expect(tree.getByTestId('background-job-streamBackfill-wait')).toHaveTextContent(
          new RegExp(`resumes ${formatClockOrDate(resetsAtMs)}$`)
        );
      });

      it('names the job a row waits for by its title', async () => {
        mockUseJobsList.mockReturnValue(
          listData([
            jobRow('cutover', {
              state: FfiJobState.Waiting,
              waitsOn: new FfiJobWait.AnotherJob({ job: 'detection' }),
            }),
          ])
        );
        const tree = await render(<BackgroundJobsActivityBar />);

        expect(tree.getByTestId('background-job-cutover-wait')).toHaveTextContent(
          'Waiting for Finding sections'
        );
      });

      it('draws a job the app does not know as a background job, and still opens it', async () => {
        mockUseJobsList.mockReturnValue(
          listData([jobRow('futureJobKind', { state: FfiJobState.Running })])
        );
        const tree = await render(<BackgroundJobsActivityBar />);

        const row = tree.getByTestId('background-job-futureJobKind');
        expect(row).toHaveTextContent(/^Background job/);
        expect(row).not.toHaveTextContent('futureJobKind');
        await fireEvent.press(row);
        expect(mockNavigateTo).toHaveBeenCalledWith({
          pathname: '/background-jobs/[job]',
          params: { job: 'futureJobKind' },
        });
      });

      it('lists the jobs working now before the rest, the rest in the engine order', async () => {
        mockUseJobsList.mockReturnValue(
          listData([
            jobRow('detection', { state: FfiJobState.Done }),
            jobRow('elevationBackfill', { state: FfiJobState.Running, done: 1, total: 4 }),
            jobRow('backup', { state: FfiJobState.Idle }),
          ])
        );
        const tree = await render(<BackgroundJobsActivityBar />);

        const order = testIDsInOrder(tree.toJSON()).filter((id) => /^background-job-\w+$/.test(id));
        expect(order).toEqual([
          'background-job-elevationBackfill',
          'background-job-detection',
          'background-job-backup',
        ]);
      });

      it('names a failed job and a held job by their state word', async () => {
        mockUseJobsList.mockReturnValue(
          listData([
            jobRow('partRepair', { state: FfiJobState.Failed }),
            jobRow('garminPull', { state: FfiJobState.Held, waitsOn: new FfiJobWait.Athlete() }),
          ])
        );
        const tree = await render(<BackgroundJobsActivityBar />);

        expect(tree.getByTestId('background-job-partRepair-status')).toHaveTextContent('Failed');
        expect(tree.getByTestId('background-job-garminPull-status')).toHaveTextContent('Held');
        expect(tree.getByTestId('background-job-garminPull-wait')).toHaveTextContent(
          'Waiting for you'
        );
      });

      it('says how many activities have an error beside a failed state, and nothing for none', async () => {
        mockUseJobsList.mockReturnValue(
          listData([
            jobRow('partRepair', { state: FfiJobState.Failed, failedActivities: 3 }),
            jobRow('detection', { state: FfiJobState.Failed }),
            jobRow('backup', { state: FfiJobState.Done }),
          ])
        );
        const tree = await render(<BackgroundJobsActivityBar />);

        expect(tree.getByTestId('background-job-partRepair-errors')).toHaveTextContent(
          '3 with errors'
        );
        expect(tree.queryByTestId('background-job-detection-errors')).toBeNull();
        expect(tree.queryByTestId('background-job-backup-errors')).toBeNull();
      });

      it('draws the dated history under the list, and a history line opens its job', async () => {
        mockUseJobsList.mockReturnValue(
          listData([jobRow('detection', { state: FfiJobState.Done })], undefined, [
            entry(7, 'detection', { handled: 77, added: 3 }),
          ])
        );
        const tree = await render(<BackgroundJobsActivityBar />);

        expect(tree.getByTestId('background-history-7-line').props.children).toContain(
          '77 activities'
        );
        await fireEvent.press(tree.getByTestId('background-history-7'));
        expect(mockNavigateTo).toHaveBeenCalledWith({
          pathname: '/background-jobs/[job]',
          params: { job: 'detection' },
        });
      });

      it('draws the offline row above the jobs', async () => {
        mockUseNetwork.mockReturnValue({ isOnline: false, offlineIndicator: 'badge' });
        mockUseJobsList.mockReturnValue(listData([jobRow('detection')]));
        const tree = await render(<BackgroundJobsActivityBar />);

        expect(tree.getByTestId('background-jobs-offline')).toHaveTextContent(/^Offline/);
        expect(tree.getByTestId('background-job-detection')).toBeTruthy();
      });
    });
  });

  describe('BackgroundJobsLastRun', () => {
    beforeAll(() => {
      useVariant('veloqrs', 1);
      useVariant('@/features/settings/hooks/useBackgroundJobs', 1);
      useVariant('@/shared/native/engine', 1);
      useVariant('@/features/routes', 1);
    });

    /**
     * Scenario: the activity bar rests on the settings screens once any job has
     * run, and each job's row says when it last ran, how many it handled and what
     * changed. The figures come from the engine's background jobs screen read.
     *
     * Expected behaviour: the screen read is taken on the channels that move it and
     * never on the 500 ms progress tick.
     */

    describe('background jobs last run', () => {
      beforeAll(async () => {
        await initialiseI18n('en-GB');
      });

      beforeEach(async () => {
        await changeLanguage('en-GB');
        jest.useFakeTimers();
        history = [];
        screenReads = 0;
        mockUseNetwork.mockReturnValue({ isOnline: true, offlineIndicator: 'none' });
        mockUseSyncHealth.mockReturnValue(IDLE_SYNC_HEALTH);
        mockUseSyncStatus.mockReturnValue(null);
        useAuthStore.setState({ isAuthenticated: true, isDemoMode: false });
        listeners.clear();
        mockGetEngine.mockImplementation(() => engine());
      });

      afterEach(() => {
        jest.useRealTimers();
        useAuthStore.setState({ isAuthenticated: false, isDemoMode: false });
      });

      it('draws two runs of one job as two rows, newest first', async () => {
        history = [
          entry(7, 'detection', {
            handled: 77,
            added: 3,
            changed: 1,
            finishedAt: Date.now() - 1000,
          }),
          entry(6, 'detection', { handled: 4, finishedAt: Date.now() - 5000 }),
        ];
        const tree = await render(<BackgroundJobsActivityBar />);

        const rows = tree.getAllByTestId(/^background-history-\d+$/).map((row) => row.props.testID);
        expect(rows).toEqual(['background-history-7', 'background-history-6']);
        const line = tree.getByTestId('background-history-7-line').props.children as string;
        expect(line).toContain('77 activities');
        expect(line).toContain('3 new, 1 changed');
        expect(tree.getByTestId('background-history-6-line').props.children).toContain(
          '4 activities'
        );
      });

      it('draws the offline row with what resumes when the phone is back online', async () => {
        mockUseNetwork.mockReturnValue({ isOnline: false, offlineIndicator: 'badge' });
        const tree = await render(<BackgroundJobsActivityBar />);

        expect(tree.getByTestId('background-jobs-offline')).toHaveTextContent(/^Offline/);
        expect(tree.getByTestId('background-jobs-offline')).toHaveTextContent(
          /Sync and uploads resume when you're back online$/
        );
        expect(tree.queryByTestId('background-jobs-empty')).toBeNull();
      });

      it('draws the paused sync row with the time it resumes', async () => {
        mockUseSyncHealth.mockReturnValue({
          ...IDLE_SYNC_HEALTH,
          pausedUntilMs: Date.now() + 3_600_000,
          pausedSource: FfiSourceKind.Intervals,
        });
        const tree = await render(<BackgroundJobsActivityBar />);

        expect(tree.getByTestId('background-jobs-paused')).toHaveTextContent(/^Sync paused until/);
      });

      it('draws the empty state and no history group for an empty read', async () => {
        const tree = await render(<BackgroundJobsActivityBar />);

        expect(tree.getByTestId('background-jobs-empty')).toBeTruthy();
        expect(tree.queryByTestId('background-jobs-history')).toBeNull();
      });

      vaultIt('puts a day heading above each day of runs', async () => {
        history = [
          entry(3, 'detection', { finishedAt: Date.now() }),
          entry(2, 'sync', { finishedAt: Date.now() - DAY_MS }),
          entry(1, 'sync', { finishedAt: Date.now() - DAY_MS - 1000 }),
        ];
        const tree = await render(<BackgroundJobsActivityBar />);

        expect(tree.getByTestId('background-history-day-3')).toBeTruthy();
        expect(tree.getByTestId('background-history-day-2')).toBeTruthy();
        expect(tree.queryByTestId('background-history-day-1')).toBeNull();
      });

      vaultIt('says so when a run stopped early, and names its failures', async () => {
        history = [
          entry(9, 'elevationBackfill', { outcome: 'failed', handled: 9, added: 4, failed: 5 }),
        ];
        const tree = await render(<BackgroundJobsActivityBar />);

        const line = tree.getByTestId('background-history-9-line').props.children as string;
        expect(line).toContain('Stopped early');
        expect(line).toContain('4 new, 5 failed');
        expect(line).not.toContain('No change');
      });

      vaultIt('says no change when a complete run changed nothing', async () => {
        history = [entry(4, 'streamBackfill', { handled: 12 })];
        const tree = await render(<BackgroundJobsActivityBar />);

        const line = tree.getByTestId('background-history-4-line').props.children as string;
        expect(line).toContain('12 activities');
        expect(line).toContain('No change');
      });

      vaultIt('says all jobs are done when no job has run and nothing is owed', async () => {
        const tree = await render(<BackgroundJobsActivityBar />);
        expect(tree.getByTestId('background-jobs-empty')).toBeTruthy();
      });

      vaultIt(
        'reads the screen read again when detection applies, and never on the tick',
        async () => {
          const tree = await render(<BackgroundJobsActivityBar />);
          const afterMount = screenReads;

          await act(() => {
            jest.advanceTimersByTime(3000);
          });
          expect(screenReads).toBe(afterMount);

          history = [entry(5, 'detection', { handled: 5, added: 2 })];
          await emit('detectionApplied');

          expect(screenReads).toBeGreaterThan(afterMount);
          expect(tree.getByTestId('background-history-5-line').props.children).toContain('2 new');
        }
      );

      vaultIt.each(['activities', 'backfillPhase', 'streamBackfillPhase', 'cutoverSettled'])(
        'reads the screen read again on %s',
        async (channel) => {
          await render(<BackgroundJobsActivityBar />);
          const before = screenReads;
          await emit(channel);
          expect(screenReads).toBeGreaterThan(before);
        }
      );
    });
  });
});

vaultDescribe('BackgroundJobsHeaderItem', () => {
  beforeAll(() => {
    useVariant('veloqrs', 2);
    useVariant('@/features/settings/hooks/useBackgroundJobs', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('@/features/routes', 0);
    useVariant('@/shared/app/navigation', 1);
  });

  /**
   * Scenario: the athlete is on Settings while a background job runs, or after
   * one stopped early.
   *
   * Expected behaviour: the title bar's jobs icon shows the state without
   * opening anything, names it in full for a screen reader, and opens the jobs
   * screen.
   */

  describe('BackgroundJobsHeaderItem', () => {
    beforeAll(async () => {
      await initialiseI18n('en-GB');
    });

    beforeEach(async () => {
      await changeLanguage('en-GB');
      mockNavigateTo.mockReset();
      mockRows([job('detection')]);
      mockUseNetwork.mockReturnValue({ isOnline: true, offlineIndicator: 'none' });
      mockUseSyncHealth.mockReturnValue(IDLE_SYNC_HEALTH);
      mockUseSyncStatus.mockReturnValue(null);
      mockUseReduceMotion.mockReturnValue(false);
      useAuthStore.setState({ isAuthenticated: true, isDemoMode: false });
    });

    afterEach(() => {
      useAuthStore.setState({ isAuthenticated: false, isDemoMode: false });
    });

    it('turns a ring around the mark with the running count, and opens the jobs screen', async () => {
      mockRows([
        job('detection', { state: FfiJobState.Running }),
        job('cutover', { state: FfiJobState.Running }),
      ]);
      const tree = await render(<BackgroundJobsHeaderItem />);

      expect(tree.getByTestId('background-jobs-header-ring')).toBeTruthy();
      expect(tree.queryByTestId('background-jobs-header-ring-arc')).toBeNull();
      expect(tree.getByTestId('background-jobs-header-count')).toHaveTextContent('2');
      const item = tree.getByTestId('background-jobs-header-item');
      expect(item.props.accessibilityLabel).toBe('2 background jobs running');

      await fireEvent.press(item);
      expect(mockNavigateTo).not.toHaveBeenCalled();
      expect(tree.getByTestId('background-jobs-header-bar-line')).toHaveTextContent(
        '2 background jobs running'
      );
      expect(tree.getByTestId('background-jobs-header-bar-close')).toBeTruthy();

      await fireEvent.press(tree.getByTestId('background-jobs-header-bar-line'));
      expect(mockNavigateTo).toHaveBeenCalledWith('/background-jobs');
    });

    it('grows the bar out of the mark with the notice motion, and fades it under reduce motion', async () => {
      const tree = await render(<BackgroundJobsHeaderItem />);
      await fireEvent.press(tree.getByTestId('background-jobs-header-item'));
      const bar = tree.getByTestId('background-jobs-header-bar');
      expect(bar.props.entering).toBe(motionPresets.notice.entering);
      expect(bar.props.exiting).toBe(motionPresets.notice.exiting);
      await fireEvent.press(tree.getByTestId('background-jobs-header-bar-close'));

      mockUseReduceMotion.mockReturnValue(true);
      await fireEvent.press(tree.getByTestId('background-jobs-header-item'));
      const reduced = tree.getByTestId('background-jobs-header-bar');
      expect(reduced.props.entering).toBe(motionPresets.noticeReduced.entering);
      expect(reduced.props.exiting).toBe(motionPresets.noticeReduced.exiting);
    });

    it('closes the bar from the cross and from a tap outside', async () => {
      const tree = await render(<BackgroundJobsHeaderItem />);
      await fireEvent.press(tree.getByTestId('background-jobs-header-item'));
      await fireEvent.press(tree.getByTestId('background-jobs-header-bar-close'));
      expect(tree.queryByTestId('background-jobs-header-bar-line')).toBeNull();

      await fireEvent.press(tree.getByTestId('background-jobs-header-item'));
      await fireEvent.press(tree.getByTestId('background-jobs-header-bar-outside'));
      expect(tree.queryByTestId('background-jobs-header-bar-line')).toBeNull();
      expect(mockNavigateTo).not.toHaveBeenCalled();
    });

    it('says one job in the singular', async () => {
      mockRows([job('detection', { state: FfiJobState.Running })]);
      const tree = await render(<BackgroundJobsHeaderItem />);
      expect(tree.getByTestId('background-jobs-header-item').props.accessibilityLabel).toBe(
        '1 background job running'
      );
    });

    it('marks a job that stopped early with the error state', async () => {
      mockRows([
        job('detection', {
          lastRun: {
            job: 'detection',
            finishedAt: 1,
            outcome: 'failed',
            handled: 1,
            added: 0,
            changed: 0,
            retired: 0,
            failed: 1,
          },
        }),
      ]);
      const tree = await render(<BackgroundJobsHeaderItem />);
      expect(ringColour(tree)).toBe(processColor(colors.dangerFill));
      expect(tree.getByTestId('background-jobs-header-item').props.accessibilityLabel).toBe(
        '1 background job stopped early'
      );
    });

    describe('while a sync runs', () => {
      beforeEach(() => {
        jest.useFakeTimers();
        mockRows([job('detection')]);
      });

      afterEach(() => {
        mockUseSyncStatus.mockReset();
        jest.useRealTimers();
      });

      it('turns a ring around the mark once the sync passes the grace, and drops it when it ends', async () => {
        mockUseSyncStatus.mockReturnValue({ state: SyncState.Syncing });
        const tree = await render(<BackgroundJobsHeaderItem />);
        expect(tree.queryByTestId('background-jobs-header-ring')).toBeNull();

        await act(() => {
          jest.advanceTimersByTime(SYNC_PILL_GRACE_MS);
        });
        expect(tree.getByTestId('background-jobs-header-ring')).toBeTruthy();

        await act(() => {
          jest.advanceTimersByTime(SYNC_NOTICE_THRESHOLD_MS);
        });
        expect(tree.getByTestId('background-jobs-header-ring')).toBeTruthy();

        mockUseSyncStatus.mockReturnValue({ state: SyncState.Idle });
        await tree.rerender(<BackgroundJobsHeaderItem />);
        expect(tree.queryByTestId('background-jobs-header-ring')).toBeNull();
      });

      it('starts the grace again for the next sync', async () => {
        mockUseSyncStatus.mockReturnValue({ state: SyncState.Syncing });
        const tree = await render(<BackgroundJobsHeaderItem />);
        await act(() => {
          jest.advanceTimersByTime(SYNC_PILL_GRACE_MS);
        });
        mockUseSyncStatus.mockReturnValue({ state: SyncState.Idle });
        await tree.rerender(<BackgroundJobsHeaderItem />);

        mockUseSyncStatus.mockReturnValue({ state: SyncState.Syncing });
        await tree.rerender(<BackgroundJobsHeaderItem />);
        expect(tree.queryByTestId('background-jobs-header-ring')).toBeNull();
      });

      it('fills the ring by the share of the sync done once it passes the grace', async () => {
        mockUseSyncStatus.mockReturnValue({ state: SyncState.Syncing, completed: 3, total: 12 });
        const tree = await render(<BackgroundJobsHeaderItem />);
        await act(() => {
          jest.advanceTimersByTime(SYNC_PILL_GRACE_MS);
        });
        expect(ringColour(tree)).toBe(processColor(colors.controlOn));
        expect(ringShare(tree)).toBeCloseTo(0.25);
      });

      it('draws one ring for a running job, filled by its share', async () => {
        mockRows([job('detection', { state: FfiJobState.Running, done: 60, total: 100 })]);
        mockUseSyncStatus.mockReturnValue({ state: SyncState.Syncing });
        const tree = await render(<BackgroundJobsHeaderItem />);
        await act(() => {
          jest.advanceTimersByTime(SYNC_PILL_GRACE_MS);
        });
        expect(tree.getAllByTestId('background-jobs-header-ring')).toHaveLength(1);
        expect(ringShare(tree)).toBeCloseTo(0.6);
      });
    });

    it('marks waiting jobs, and shows the plain icon when all are done', async () => {
      mockRows([job('streamBackfill', { state: FfiJobState.Waiting, owed: 4 })]);
      const tree = await render(<BackgroundJobsHeaderItem />);
      expect(tree.getByTestId('background-jobs-header-waiting')).toBeTruthy();

      mockRows([job('detection')]);
      await tree.rerender(<BackgroundJobsHeaderItem />);
      expect(tree.queryByTestId('background-jobs-header-waiting')).toBeNull();
      expect(tree.queryByTestId('background-jobs-header-count')).toBeNull();
      expect(tree.getByTestId('background-jobs-header-item').props.accessibilityLabel).toBe(
        'All background jobs done'
      );
    });

    it('shows offline over a running job, and names it', async () => {
      mockRows([job('detection', { state: FfiJobState.Running })]);
      mockUseNetwork.mockReturnValue({ isOnline: false, offlineIndicator: 'badge' });
      const tree = await render(<BackgroundJobsHeaderItem />);
      expect(ringColour(tree)).toBe(processColor(colors.warningFill));
      expect(ringShare(tree)).toBeCloseTo(1);
      expect(tree.queryByTestId('background-jobs-header-count')).toBeNull();
      expect(tree.getByTestId('background-jobs-header-item').props.accessibilityLabel).toBe(
        'Offline'
      );
    });

    it('rests as a red ring while a source refuses sign-in, and names it', async () => {
      mockUseSyncHealth.mockReturnValue({
        ...IDLE_SYNC_HEALTH,
        failed: [{ kind: FfiSourceKind.Intervals, reason: FfiSyncErrorReason.Unauthorized }],
      });
      const tree = await render(<BackgroundJobsHeaderItem />);
      expect(ringColour(tree)).toBe(processColor(colors.dangerFill));
      expect(tree.getByTestId('background-jobs-header-item').props.accessibilityLabel).toBe(
        'intervals.icu refused your login'
      );
    });

    it('marks a paused sync with the time it resumes', async () => {
      const until = Date.UTC(2026, 11, 19, 9, 30);
      mockUseSyncHealth.mockReturnValue({
        ...IDLE_SYNC_HEALTH,
        pausedUntilMs: until,
        pausedSource: FfiSourceKind.Intervals,
      });
      const tree = await render(<BackgroundJobsHeaderItem />);
      expect(tree.getByTestId('background-jobs-header-paused')).toBeTruthy();
      expect(tree.getByTestId('background-jobs-header-item').props.accessibilityLabel).toBe(
        `Sync paused until ${formatClockOrDate(until)}`
      );
    });

    it('draws the ring with the resting glyph once a refresh passes its grace period', async () => {
      jest.useFakeTimers();
      try {
        mockUseSyncStatus.mockReturnValue(SYNCING);
        const tree = await render(<BackgroundJobsHeaderItem />);
        expect(tree.queryByTestId('background-jobs-header-ring')).toBeNull();

        await act(() => {
          jest.advanceTimersByTime(SYNC_PILL_GRACE_MS);
        });
        expect(tree.getByTestId('background-jobs-header-ring')).toBeTruthy();
        expect(tree.queryByTestId('background-jobs-header-count')).toBeNull();
        expect(tree.getByTestId('background-jobs-header-item').props.accessibilityLabel).toBe(
          'Updating'
        );
      } finally {
        jest.useRealTimers();
      }
    });

    vaultIt('keeps the refresh ring under reduce motion', async () => {
      jest.useFakeTimers();
      try {
        mockUseReduceMotion.mockReturnValue(true);
        mockUseSyncStatus.mockReturnValue(SYNCING);
        const tree = await render(<BackgroundJobsHeaderItem />);
        await act(() => {
          jest.advanceTimersByTime(SYNC_PILL_GRACE_MS);
        });
        expect(tree.getByTestId('background-jobs-header-ring')).toBeTruthy();
      } finally {
        jest.useRealTimers();
      }
    });
  });
});

/**
 * Scenario: a status notice has something to say while a tab is in front.
 *
 * Expected behaviour: the tab's jobs mark publishes its box in the window, so the
 * notice branches out of it, and takes the box back as it goes, so a screen with
 * no mark falls back to the header row.
 */
describe('BackgroundJobsHeaderItem as the notice anchor', () => {
  beforeAll(() => {
    useVariant('veloqrs', 2);
    useVariant('@/features/settings/hooks/useBackgroundJobs', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('@/features/routes', 0);
    useVariant('@/shared/app/navigation', 1);
  });

  beforeEach(() => {
    mockRows([job('detection')]);
    mockUseNetwork.mockReturnValue({ isOnline: true, offlineIndicator: 'none' });
    mockUseSyncHealth.mockReturnValue(IDLE_SYNC_HEALTH);
    mockUseSyncStatus.mockReturnValue(null);
    mockUseReduceMotion.mockReturnValue(false);
  });

  it("sits after the tab's own actions, at the far right of the title bar", async () => {
    const tree = await render(
      <TabHeaderActions>
        <View testID="tab-own-action" />
      </TabHeaderActions>
    );
    const order = testIDsInOrder(tree.toJSON());
    expect(order.indexOf('tab-own-action')).toBeGreaterThanOrEqual(0);
    expect(order.indexOf('background-jobs-header-item')).toBeGreaterThan(
      order.indexOf('tab-own-action')
    );
  });

  it('publishes its window box as the place notices come from, and clears it as it goes', async () => {
    const MARK_BOX = { x: 319, y: 52, width: 40, height: 40 };
    const measure = jest
      .spyOn(require('react-native').View.prototype as never, 'measureInWindow')
      .mockImplementation(((answer: (x: number, y: number, w: number, h: number) => void) =>
        answer(MARK_BOX.x, MARK_BOX.y, MARK_BOX.width, MARK_BOX.height)) as never);
    useNoticeAnchor.setState({ box: null, owner: null });

    const tree = await render(<BackgroundJobsHeaderItem />);
    expect(useNoticeAnchor.getState().box).toEqual(MARK_BOX);

    await tree.unmount();
    expect(useNoticeAnchor.getState().box).toBeNull();
    measure.mockRestore();
  });
});

const getJobDetailData = jest.mocked(settings.getJobDetailData);

function detail(over: Partial<FfiJobDetail> = {}): FfiJobDetail {
  return {
    row: {
      job: 'elevationBackfill',
      state: FfiJobState.Idle,
      done: 0,
      total: 0,
      owed: 0,
      waitsOn: new FfiJobWait.None(),
      controls: [],
      notStoppable: false,
      failedActivities: 0,
    },
    progress: { done: 0, total: 0 },
    limits: {},
    runs: [],
    failures: [],
    routeMatchingOff: false,
    ...over,
  };
}

function runningDownload(): FfiJobDetail {
  return detail({
    row: {
      job: 'elevationBackfill',
      state: FfiJobState.Running,
      done: 210,
      total: 500,
      owed: 290,
      waitsOn: new FfiJobWait.None(),
      controls: [],
      notStoppable: false,
      failedActivities: 0,
    },
    progress: {
      done: 210,
      total: 500,
      percent: 42,
      startedAt: 1_700_000_000_000,
      current: { id: 'i-private-1', name: 'Morning Ride', startDate: '2026-03-14' },
      ratePerMinute: 20,
      secondsLeft: 480,
    },
  });
}

describe('BackgroundJobPage', () => {
  beforeAll(async () => {
    useVariant('veloqrs', 2);
    useVariant('@/features/settings/hooks/useBackgroundJobs', 1);
    useVariant('@/shared/native/engine', 0);
    useVariant('@/features/routes', 0);
    useVariant('@/shared/app/navigation', 1);
    await initialiseI18n('en-GB');
    await changeLanguage('en-GB');
  });

  beforeEach(() => {
    mockNavigateTo.mockReset();
    mockFocused = true;
    getJobDetailData.mockReset();
  });

  it('shows a running download with its percentage, the activity in hand, the rate and the time left', async () => {
    getJobDetailData.mockReturnValue(runningDownload());
    const tree = await render(<BackgroundJobPage job="elevationBackfill" />);

    expect(tree.getByTestId('background-job-percent')).toHaveTextContent('42%');
    expect(tree.getByTestId('background-job-count')).toHaveTextContent(/210 of 500/);
    const current = tree.getByTestId('background-job-current');
    expect(current).toHaveTextContent(/Morning Ride/);
    expect(current).toHaveTextContent(/2026/);
    expect(tree.getByTestId('background-job-rate')).toHaveTextContent(/20 activities a minute/);
    expect(tree.getByTestId('background-job-time-left')).toHaveTextContent(/about 8 minutes/);
    expect(tree.queryByText(/i-private-1/)).toBeNull();
  });

  it('counts the time left in days when the engine says more than a day', async () => {
    const data = runningDownload();
    data.progress.secondsLeft = 3 * 86400;
    getJobDetailData.mockReturnValue(data);
    const tree = await render(<BackgroundJobPage job="elevationBackfill" />);

    expect(tree.getByTestId('background-job-time-left')).toHaveTextContent(/about 3 days/);
  });

  it('draws no time left when the engine gives no estimate', async () => {
    const data = runningDownload();
    delete data.progress.secondsLeft;
    delete data.progress.ratePerMinute;
    getJobDetailData.mockReturnValue(data);
    const tree = await render(<BackgroundJobPage job="elevationBackfill" />);

    expect(tree.queryByTestId('background-job-time-left')).toBeNull();
    expect(tree.queryByTestId('background-job-rate')).toBeNull();
  });

  it('says what a job is for and draws no empty sections when the read has nothing for it', async () => {
    getJobDetailData.mockReturnValue(detail({ row: { ...detail().row, job: 'cutover' } }));
    const tree = await render(<BackgroundJobPage job="cutover" />);

    expect(tree.getByTestId('background-job-purpose')).toHaveTextContent(
      'Rebuilds your sections after an update changed how they are found.'
    );
    expect(tree.queryByTestId('background-job-progress')).toBeNull();
    expect(tree.queryByTestId('background-job-limits')).toBeNull();
    expect(tree.queryByTestId('background-job-runs')).toBeNull();
  });

  it('says what the stored data update does, under the token the engine names it by', async () => {
    getJobDetailData.mockReturnValue(detail({ row: { ...detail().row, job: 'rederive' } }));
    const tree = await render(<BackgroundJobPage job="rederive" />);

    expect(tree.getByTestId('background-job-purpose')).toHaveTextContent(
      "Rebuilds each activity's stored data from its original file after an update. It uses no connection."
    );
  });

  it('draws the generic page for a token the app does not know', async () => {
    getJobDetailData.mockReturnValue(undefined);
    const tree = await render(<BackgroundJobPage job="somethingNew" />);

    expect(tree.getByTestId('background-job-empty')).toBeTruthy();
    expect(tree.queryByTestId('background-job-progress')).toBeNull();
  });

  it('shows the day share, the hold and the job it waits behind, which opens that job', async () => {
    const data = runningDownload();
    data.limits = {
      dailyShare: { used: 120, perDay: 300, resetsAtMs: 1_700_086_400_000 },
      holdUntilMs: 1_700_003_600_000,
      holdCause: 0,
      waitsBehind: 'detection',
    };
    getJobDetailData.mockReturnValue(data);
    const tree = await render(<BackgroundJobPage job="elevationBackfill" />);

    expect(tree.getByTestId('background-job-share')).toHaveTextContent(/120 of 300/);
    expect(tree.getByTestId('background-job-hold')).toBeTruthy();
    const behind = tree.getByTestId('background-job-behind');
    expect(behind).toHaveTextContent(/Finding sections/);
    await fireEvent.press(behind);
    expect(mockNavigateTo).toHaveBeenCalled();
  });

  it('states the bytes the stream download still owes on its own page', async () => {
    getJobDetailData.mockReturnValue(
      detail({
        row: { ...detail().row, job: 'streamBackfill', owed: 120, total: 120 },
        owedBytes: 2_500_000,
      })
    );
    const tree = await render(<BackgroundJobPage job="streamBackfill" />);

    expect(tree.getByTestId('background-job-owed')).toHaveTextContent(
      `120 activities, ${formatFileSize(2_500_000)}`
    );
  });

  it('states the Garmin pull stored rides, the month it reached and the rides given up on its page', async () => {
    getJobDetailData.mockReturnValue(
      detail({
        row: { ...detail().row, job: 'garminPull' },
        garminPull: {
          phase: FfiGarminPullPhase.Idle,
          stored: 812,
          reachedMonth: '2026-03',
          backfillDone: false,
          givenUp: 2,
        },
      })
    );
    const tree = await render(<BackgroundJobPage job="garminPull" />);

    const pull = tree.getByTestId('background-job-garmin-pull');
    expect(pull).toHaveTextContent(/812 stored · back to March 2026 · 2 given up/);
  });

  it("stays away from the Garmin pull's page in a demo while Garmin's experimental switch is off", async () => {
    useDebugStore.setState({ experimentalFeatures: {} });
    useAuthStore.setState({ authMethod: 'demo', isDemoMode: true });
    try {
      getJobDetailData.mockReturnValue(
        detail({
          row: { ...detail().row, job: 'garminPull' },
          garminPull: {
            phase: FfiGarminPullPhase.Idle,
            stored: 812,
            backfillDone: false,
            givenUp: 2,
          },
        })
      );
      const tree = await render(<BackgroundJobPage job="garminPull" />);

      expect(tree.queryByTestId('background-job-garmin-pull')).toBeNull();
    } finally {
      useDebugStore.setState({ experimentalFeatures: { garminUpdate: true } });
      useAuthStore.setState({ authMethod: null, isDemoMode: false });
    }
  });

  it('says Route matching is off on the elevation download page, and only then', async () => {
    getJobDetailData.mockReturnValue(detail({ routeMatchingOff: true }));
    const off = await render(<BackgroundJobPage job="elevationBackfill" />);
    expect(off.getByTestId('background-job-route-off')).toHaveTextContent(
      'Elevation download stopped because Route matching is off.'
    );

    getJobDetailData.mockReturnValue(detail({ routeMatchingOff: false }));
    const on = await render(<BackgroundJobPage job="elevationBackfill" />);
    expect(on.queryByTestId('background-job-route-off')).toBeNull();
  });

  it('lists runs newest first with their duration, and none for a run with no start', async () => {
    const entry = (id: number, finishedAt: number, startedAt?: number) => ({
      run: {
        id,
        job: 'cutover',
        ...(startedAt === undefined ? {} : { startedAt }),
        finishedAt,
        outcome: 'complete' as never,
        handled: 12,
        added: 0,
        changed: 3,
        retired: 0,
        failed: 0,
      },
      ...(startedAt === undefined ? {} : { durationMs: finishedAt - startedAt }),
    });
    getJobDetailData.mockReturnValue(
      detail({
        row: { ...detail().row, job: 'cutover' },
        runs: [entry(2, 1_700_000_200_000, 1_700_000_080_000), entry(1, 1_700_000_100_000)],
      })
    );
    const tree = await render(<BackgroundJobPage job="cutover" />);

    expect(tree.getByTestId('background-job-run-2-duration')).toHaveTextContent(/2:00/);
    expect(tree.queryByTestId('background-job-run-1-duration')).toBeNull();
    expect(tree.getByTestId('background-job-run-1')).toBeTruthy();
  });

  describe('page copy and layout', () => {
    const cutoverRun = (durationMs?: number) => ({
      run: {
        id: 1,
        job: 'cutover',
        startedAt: 1_700_000_000_000,
        finishedAt: 1_700_000_100_000,
        outcome: 'complete' as never,
        handled: 0,
        added: 0,
        changed: 0,
        retired: 0,
        failed: 0,
      },
      ...(durationMs === undefined ? {} : { durationMs }),
    });

    vaultIt.each([
      'detection',
      'elevationBackfill',
      'streamBackfill',
      'cutover',
      'passRecount',
      'libraryCheck',
      'partRepair',
      'temperatureBackfill',
      'partRederive',
      'sync',
      'originalFiles',
      'garminPull',
      'collectionImport',
      'backup',
    ])('keeps the word ride out of the purpose of %s', async (job) => {
      getJobDetailData.mockReturnValue(detail({ row: { ...detail().row, job } }));
      const tree = await render(<BackgroundJobPage job={job} />);

      expect(tree.getByTestId('background-job-purpose')).not.toHaveTextContent(/\bride/i);
    });

    vaultIt('draws the job title once, in the navigation bar', async () => {
      getJobDetailData.mockReturnValue(detail({ row: { ...detail().row, job: 'cutover' } }));
      const tree = await render(<BackgroundJobPage job="cutover" />);

      expect(mockStackScreen.mock.lastCall?.[0]).toMatchObject({
        options: { title: 'Rebuilding sections' },
      });
      expect(tree.queryByText('Rebuilding sections')).toBeNull();
    });

    vaultIt(
      'draws each run with a glyph, so its text does not start at an empty inset',
      async () => {
        getJobDetailData.mockReturnValue(
          detail({ row: { ...detail().row, job: 'cutover' }, runs: [cutoverRun()] })
        );
        const tree = await render(<BackgroundJobPage job="cutover" />);

        expect(
          within(tree.getByTestId('background-job-run-1')).getByTestId('row-leading', {
            includeHiddenElements: true,
          })
        ).toBeTruthy();
      }
    );

    it('says a run that took under a second was under a second, not 0:00', async () => {
      getJobDetailData.mockReturnValue(
        detail({
          row: { ...detail().row, job: 'cutover' },
          runs: [cutoverRun(400)],
        })
      );
      const tree = await render(<BackgroundJobPage job="cutover" />);

      expect(tree.getByTestId('background-job-run-1-duration')).toHaveTextContent('Under a second');
    });

    it('counts a run of exactly one second as 0:01', async () => {
      getJobDetailData.mockReturnValue(
        detail({
          row: { ...detail().row, job: 'cutover' },
          runs: [cutoverRun(1000)],
        })
      );
      const tree = await render(<BackgroundJobPage job="cutover" />);

      expect(tree.getByTestId('background-job-run-1-duration')).toHaveTextContent(/0:01/);
    });
  });

  describe('controls', () => {
    const jobCommand = jest.mocked(settings.jobCommand);
    const HOLD_MS = 1_700_003_600_000;

    function withControls(
      job: string,
      state: FfiJobState,
      controls: FfiJobDetail['row']['controls'],
      notStoppable = false
    ): FfiJobDetail {
      return detail({ row: { ...detail().row, job, state, controls, notStoppable } });
    }

    beforeEach(() => {
      jobCommand.mockReset();
    });

    it('sends pause for a running download, and draws Resume and no Pause once the read says paused', async () => {
      getJobDetailData.mockReturnValue(
        withControls('elevationBackfill', FfiJobState.Running, [
          { control: FfiJobControl.Pause, enabled: true },
          { control: FfiJobControl.CancelRun, enabled: true },
        ])
      );
      jobCommand.mockReturnValue(new FfiJobCommandOutcome.Done());
      const tree = await render(<BackgroundJobPage job="elevationBackfill" />);

      expect(tree.queryByTestId('background-job-control-resume')).toBeNull();
      getJobDetailData.mockReturnValue(
        withControls('elevationBackfill', FfiJobState.Paused, [
          { control: FfiJobControl.Resume, enabled: true },
        ])
      );
      await fireEvent.press(tree.getByTestId('background-job-control-pause'));

      expect(jobCommand).toHaveBeenCalledTimes(1);
      expect(jobCommand).toHaveBeenCalledWith('elevationBackfill', FfiJobControl.Pause);
      expect(tree.getByTestId('background-job-control-resume')).toBeTruthy();
      expect(tree.queryByTestId('background-job-control-pause')).toBeNull();
    });

    it('says what a control does to this job under it', async () => {
      getJobDetailData.mockReturnValue(
        withControls('elevationBackfill', FfiJobState.Running, [
          { control: FfiJobControl.Pause, enabled: true },
        ])
      );
      const tree = await render(<BackgroundJobPage job="elevationBackfill" />);

      expect(tree.getByTestId('background-job-control-pause-effect')).toHaveTextContent(
        /until the app is next opened/
      );
    });

    it('draws a held run now disabled, with the time it waits until', async () => {
      getJobDetailData.mockReturnValue(
        withControls('elevationBackfill', FfiJobState.Waiting, [
          {
            control: FfiJobControl.RunNow,
            enabled: false,
            reason: new FfiControlReason.HeldUntil({ untilMs: HOLD_MS }),
          },
        ])
      );
      const tree = await render(<BackgroundJobPage job="elevationBackfill" />);

      const button = tree.getByTestId('background-job-control-runNow');
      expect(button).toBeDisabled();
      expect(tree.getByTestId('background-job-control-runNow-reason')).toHaveTextContent(
        `Waiting until ${formatClockOrDate(HOLD_MS)}`
      );
      await fireEvent.press(button);
      expect(jobCommand).not.toHaveBeenCalled();
    });

    it('draws no Pause or Cancel for a job that cannot be stopped, and says why', async () => {
      getJobDetailData.mockReturnValue(withControls('passRecount', FfiJobState.Running, [], true));
      const tree = await render(<BackgroundJobPage job="passRecount" />);

      expect(tree.queryByTestId('background-job-control-pause')).toBeNull();
      expect(tree.queryByTestId('background-job-control-cancelRun')).toBeNull();
      expect(tree.getByTestId('background-job-not-stoppable')).toHaveTextContent(
        "This finishes on its own and can't be stopped part way, because every section is recounted under one rule."
      );
    });

    describe('cancelling a run that discards its work', () => {
      const alert = jest.spyOn(Alert, 'alert');

      beforeEach(() => {
        alert.mockReset();
        getJobDetailData.mockReturnValue(
          withControls('detection', FfiJobState.Running, [
            { control: FfiJobControl.CancelRun, enabled: true },
          ])
        );
        jobCommand.mockReturnValue(new FfiJobCommandOutcome.Done());
      });

      it('asks first and sends nothing when dismissed', async () => {
        const tree = await render(<BackgroundJobPage job="detection" />);
        await fireEvent.press(tree.getByTestId('background-job-control-cancelRun'));

        expect(alert).toHaveBeenCalledTimes(1);
        expect(jobCommand).not.toHaveBeenCalled();
        const buttons = alert.mock.calls[0][2] ?? [];
        await act(async () => buttons.find((b) => b.style === 'cancel')?.onPress?.());
        expect(jobCommand).not.toHaveBeenCalled();
      });

      it('sends the cancel once the athlete confirms', async () => {
        const tree = await render(<BackgroundJobPage job="detection" />);
        await fireEvent.press(tree.getByTestId('background-job-control-cancelRun'));
        const buttons = alert.mock.calls[0][2] ?? [];
        await act(async () => buttons.find((b) => b.style !== 'cancel')?.onPress?.());

        expect(jobCommand).toHaveBeenCalledWith('detection', FfiJobControl.CancelRun);
      });
    });

    it('cancels an import on the tap, with no question', async () => {
      const alert = jest.spyOn(Alert, 'alert').mockReset();
      getJobDetailData.mockReturnValue(
        withControls('collectionImport', FfiJobState.Running, [
          { control: FfiJobControl.CancelRun, enabled: true },
        ])
      );
      jobCommand.mockReturnValue(new FfiJobCommandOutcome.Done());
      const tree = await render(<BackgroundJobPage job="collectionImport" />);
      await fireEvent.press(tree.getByTestId('background-job-control-cancelRun'));

      expect(alert).not.toHaveBeenCalled();
      expect(jobCommand).toHaveBeenCalledWith('collectionImport', FfiJobControl.CancelRun);
    });

    it('draws a refused command in the inline notice and leaves the buttons as the read says', async () => {
      getJobDetailData.mockReturnValue(
        withControls('elevationBackfill', FfiJobState.Running, [
          { control: FfiJobControl.Pause, enabled: true },
        ])
      );
      jobCommand.mockReturnValue(
        new FfiJobCommandOutcome.Refused({ reason: new FfiControlReason.Offline() })
      );
      const tree = await render(<BackgroundJobPage job="elevationBackfill" />);
      await fireEvent.press(tree.getByTestId('background-job-control-pause'));

      expect(tree.getByTestId('background-job-notice')).toHaveTextContent(/You're offline/);
      expect(tree.getByTestId('background-job-control-pause')).toBeTruthy();
      expect(tree.queryByTestId('background-job-control-resume')).toBeNull();
    });
  });

  describe('tick', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it('reads again each second while focused and running, and stops on blur', async () => {
      getJobDetailData.mockReturnValue(runningDownload());
      const tree = await render(<BackgroundJobPage job="elevationBackfill" />);
      const initial = getJobDetailData.mock.calls.length;

      await act(async () => {
        jest.advanceTimersByTime(3000);
      });
      expect(getJobDetailData.mock.calls.length).toBeGreaterThan(initial);

      mockFocused = false;
      await tree.rerender(<BackgroundJobPage job="elevationBackfill" />);
      const atBlur = getJobDetailData.mock.calls.length;
      await act(async () => {
        jest.advanceTimersByTime(5000);
      });
      expect(getJobDetailData.mock.calls.length).toBe(atBlur);
    });

    it('does not tick while the job rests', async () => {
      getJobDetailData.mockReturnValue(detail());
      await render(<BackgroundJobPage job="elevationBackfill" />);
      const initial = getJobDetailData.mock.calls.length;
      await act(async () => {
        jest.advanceTimersByTime(5000);
      });
      expect(getJobDetailData.mock.calls.length).toBe(initial);
    });
  });

  describe('errors', () => {
    const failureActivities = jest.mocked(settings.getJobFailureActivities);
    const jobCommand = jest.mocked(settings.jobCommand);

    function withFailures(failures: FfiJobDetail['failures']): FfiJobDetail {
      return detail({ failures });
    }

    function page(count: number, from = 0): FfiFailedActivity[] {
      return Array.from({ length: count }, (_, i) => ({
        activityId: `i-${from + i}`,
        name: `Ride ${from + i}`,
        startDateLocal: '2026-03-14T08:00:00',
        sport: 'Ride',
      }));
    }

    beforeEach(() => {
      failureActivities.mockReset();
      failureActivities.mockReturnValue([]);
      jobCommand.mockReset();
    });

    it('draws a row a reason with its count, largest first, and none when no error stands', async () => {
      getJobDetailData.mockReturnValue(
        withFailures([
          { reason: FfiJobFailureReason.NoTrack, activities: 3 },
          { reason: FfiJobFailureReason.Offline, activities: 2 },
        ])
      );
      const tree = await render(<BackgroundJobPage job="elevationBackfill" />);

      const rows = tree.getAllByTestId(/^background-job-error-/);
      expect(rows.map((row) => row.props.testID)).toEqual([
        'background-job-error-noTrack',
        'background-job-error-offline',
      ]);
      expect(rows[0]).toHaveTextContent(/No GPS track in the activity/);
      expect(rows[0]).toHaveTextContent(/3/);
      expect(rows[1]).toHaveTextContent(/No connection/);
      expect(rows[1]).toHaveTextContent(/2/);

      getJobDetailData.mockReturnValue(withFailures([]));
      const empty = await render(<BackgroundJobPage job="elevationBackfill" />);
      expect(empty.queryByTestId('background-job-errors')).toBeNull();
      expect(empty.queryByText('Errors')).toBeNull();
    });

    it('opens the reason list on a press', async () => {
      getJobDetailData.mockReturnValue(
        withFailures([{ reason: FfiJobFailureReason.NoTrack, activities: 3 }])
      );
      const tree = await render(<BackgroundJobPage job="elevationBackfill" />);
      await fireEvent.press(tree.getByTestId('background-job-error-noTrack'));

      expect(mockNavigateTo).toHaveBeenCalledWith({
        pathname: '/background-jobs/[job]/errors/[reason]',
        params: { job: 'elevationBackfill', reason: 'noTrack' },
      });
    });

    it('lists the activities of a reason and opens one', async () => {
      failureActivities.mockReturnValue(page(3));
      getJobDetailData.mockReturnValue(detail());
      const tree = await render(<JobErrorActivities job="elevationBackfill" reason="noTrack" />);

      expect(failureActivities).toHaveBeenCalledWith(
        'elevationBackfill',
        FfiJobFailureReason.NoTrack,
        undefined,
        50
      );
      expect(tree.getByTestId('job-error-activity-i-1')).toHaveTextContent(/Ride 1/);
      await fireEvent.press(tree.getByTestId('job-error-activity-i-1'));
      expect(mockNavigateTo).toHaveBeenCalledWith('/activity/i-1');
    });

    it('asks for the next page after the last row once, and stops on a short page', async () => {
      failureActivities.mockReturnValueOnce(page(50)).mockReturnValueOnce(page(2, 50));
      getJobDetailData.mockReturnValue(detail());
      const tree = await render(<JobErrorActivities job="elevationBackfill" reason="noTrack" />);
      const list = tree.getByTestId('job-error-activities');

      await fireEvent(list, 'endReached');
      expect(failureActivities).toHaveBeenCalledTimes(2);
      expect(failureActivities).toHaveBeenLastCalledWith(
        'elevationBackfill',
        FfiJobFailureReason.NoTrack,
        { startDateLocal: '2026-03-14T08:00:00', activityId: 'i-49' },
        50
      );
      await fireEvent(list, 'endReached');
      expect(failureActivities).toHaveBeenCalledTimes(2);
    });

    it('draws the other-cause sentence for a token it does not know', async () => {
      failureActivities.mockReturnValue([]);
      getJobDetailData.mockReturnValue(detail());
      const tree = await render(
        <JobErrorActivities job="elevationBackfill" reason="somethingNew" />
      );

      expect(tree.getByTestId('job-error-title')).toHaveTextContent('Something else went wrong');
      expect(failureActivities).toHaveBeenCalledWith(
        'elevationBackfill',
        FfiJobFailureReason.Other,
        undefined,
        50
      );
    });

    it('carries the retry button where the engine lists it', async () => {
      failureActivities.mockReturnValue(page(1));
      jobCommand.mockReturnValue(new FfiJobCommandOutcome.Done());
      getJobDetailData.mockReturnValue(
        detail({
          row: {
            ...detail().row,
            job: 'garminPull',
            controls: [{ control: FfiJobControl.RetryFailed, enabled: true }],
          },
        })
      );
      const tree = await render(<JobErrorActivities job="garminPull" reason="offline" />);
      await fireEvent.press(tree.getByTestId('job-error-retry'));
      expect(jobCommand).toHaveBeenCalledWith('garminPull', FfiJobControl.RetryFailed);

      getJobDetailData.mockReturnValue(detail());
      const none = await render(<JobErrorActivities job="elevationBackfill" reason="offline" />);
      expect(none.queryByTestId('job-error-retry')).toBeNull();
    });
  });
});

describe('engine job presentation', () => {
  /**
   * Scenario: a job the engine runs has no title, glyph or purpose in the app, so its
   * row, its history line and its page read as a generic job.
   *
   * Expected behaviour: every token the engine declares has an entry, and each key
   * the entry names resolves to a string in every locale the app ships.
   */
  const resolved = loadableLocales().map((locale) => [locale, resolvedLocale(locale)] as const);

  function stringAt(resource: unknown, dotted: string): unknown {
    return dotted
      .split('.')
      .reduce<unknown>(
        (node, key) =>
          node !== null && typeof node === 'object'
            ? (node as Record<string, unknown>)[key]
            : undefined,
        resource
      );
  }

  it.each(BACKGROUND_JOB_TOKENS)('%s has a title, a glyph and a purpose', (token) => {
    const entry = JOB_PRESENTATION[token];
    expect(entry).toBeDefined();
    expect(entry?.title).not.toBe('backgroundJobs.jobTitle.unknown');
    expect(jobIcon(token)).toBe(entry?.icon);
    expect(jobIcon(token)).not.toBe('cog-outline');
    expect(jobPurposeKey(token)).toBe(entry?.purpose);
    for (const [locale, strings] of resolved) {
      expect({ locale, title: typeof stringAt(strings, entry?.title ?? '') }).toEqual({
        locale,
        title: 'string',
      });
      expect({ locale, purpose: typeof stringAt(strings, entry?.purpose ?? '') }).toEqual({
        locale,
        purpose: 'string',
      });
    }
  });
});
