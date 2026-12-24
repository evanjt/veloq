import React from 'react';
import { Alert, StyleSheet, View } from 'react-native';
import { controlHeight, iconSize } from '@/theme';
import { fireEvent, render, act } from '@testing-library/react-native';
import type { ReactTestInstance } from 'react-test-renderer';
import {
  FfiControlReason,
  FfiGarminPullPhase,
  FfiJobCommandOutcome,
  FfiJobControl,
  FfiJobGroup,
  FfiJobState,
  FfiFailedKind,
  FfiJobWait,
  FfiRunEnd,
  settings,
  type FfiJobDetail,
  type FfiFailedActivity,
  FfiJobFailureReason,
  FfiSourceKind,
  type FfiJobRow,
  type FfiJobsListData,
} from 'veloqrs';
import { BackgroundJobPage } from '@/features/settings/components/BackgroundJobPage';
import { JobErrorActivities } from '@/features/settings/components/JobErrorActivities';
import { JobRunDetail } from '@/features/settings/components/JobRunDetail';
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
import { useAuthStore } from '@/shared/app/AuthStore';
import { useDebugStore } from '@/features/settings/stores/DebugStore';
import { useNoticeAnchor } from '@/shared/app/noticeAnchor';
import { TabHeaderActions } from '@/shared/ui/TabHeaderActions';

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
    group: FfiJobGroup.SyncAndDownloads,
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

function listData(rows: FfiJobRow[], dailyLimit?: FfiJobsListData['dailyLimit']): FfiJobsListData {
  return dailyLimit === undefined ? { rows } : { rows, dailyLimit };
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

function entry(id: number, job: string, over: Partial<Run> = {}): HistoryEntry {
  return { id, ...run(job, over) };
}

const listeners = new Map<string, Set<() => void>>();

function engine() {
  return {
    getRoutesStatusData: () => routesStatus({}),
    getJobsListData: () => {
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

      it('draws a row waiting on its own resume with no warning dot, and keeps the dot on a held row', async () => {
        mockUseJobsList.mockReturnValue(
          listData(
            [
              jobRow('streamBackfill', {
                state: FfiJobState.Waiting,
                owed: 12,
                waitsOn: new FfiJobWait.DailyShare(),
                untilMs: Date.now() + 3_600_000,
              }),
              jobRow('garminPull', { state: FfiJobState.Held, waitsOn: new FfiJobWait.Athlete() }),
            ],
            { used: 100, perDay: 100, resetsAtMs: Date.now() + 3_600_000 }
          )
        );
        const tree = await render(<BackgroundJobsActivityBar />);

        expect(tree.getByTestId('background-job-streamBackfill-wait')).toBeTruthy();
        expect(tree.queryByTestId('background-job-streamBackfill-dot')).toBeNull();
        expect(tree.getByTestId('background-job-garminPull-dot')).toBeTruthy();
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

      it('draws a heading per group in the read order, each job under its group, a running job in place', async () => {
        mockUseJobsList.mockReturnValue(
          listData([
            jobRow('elevationBackfill', {
              group: FfiJobGroup.SyncAndDownloads,
              state: FfiJobState.Running,
              done: 1,
              total: 4,
            }),
            jobRow('sync', { group: FfiJobGroup.SyncAndDownloads }),
            jobRow('detection', {
              group: FfiJobGroup.SectionsAndRoutes,
              state: FfiJobState.Done,
            }),
            jobRow('backup', { group: FfiJobGroup.BackupsAndExports }),
          ])
        );
        const tree = await render(<BackgroundJobsActivityBar />);

        const order = testIDsInOrder(tree.toJSON()).filter((id) =>
          /^(background-jobs-group-\w+|background-job-\w+)$/.test(id)
        );
        expect(order).toEqual([
          'background-jobs-group-syncAndDownloads',
          'background-job-elevationBackfill',
          'background-job-sync',
          'background-jobs-group-sectionsAndRoutes',
          'background-job-detection',
          'background-jobs-group-backupsAndExports',
          'background-job-backup',
        ]);
        expect(tree.getByTestId('background-jobs-group-syncAndDownloads')).toHaveTextContent(
          'Sync and downloads'
        );
        expect(tree.queryByText('Now')).toBeNull();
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

      it('draws the rows and no history section, whatever runs the read still carries', async () => {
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

        expect(tree.getByTestId('background-jobs-empty')).toBeTruthy();
        expect(tree.queryByTestId('background-jobs-history')).toBeNull();
        expect(tree.queryAllByTestId(/^background-history-/)).toHaveLength(0);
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

      it('draws the empty state for an empty read', async () => {
        const tree = await render(<BackgroundJobsActivityBar />);

        expect(tree.getByTestId('background-jobs-empty')).toBeTruthy();
      });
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
      <TabHeaderActions trailing={<BackgroundJobsHeaderItem />}>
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

/**
 * Scenario: the only job not at rest waits for the day's request share to reset.
 *
 * Expected behaviour: the mark reads as nothing to see, with no warning dot and no until time,
 * since the athlete cannot act on the wait. The job still shows in the list.
 */
describe('BackgroundJobsHeaderItem for a wait the athlete cannot act on', () => {
  beforeAll(() => {
    useVariant('veloqrs', 2);
    useVariant('@/features/settings/hooks/useBackgroundJobs', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('@/features/routes', 0);
    useVariant('@/shared/app/navigation', 1);
  });

  beforeEach(() => {
    mockUseNetwork.mockReturnValue({ isOnline: true, offlineIndicator: 'none' });
    mockUseSyncHealth.mockReturnValue(IDLE_SYNC_HEALTH);
    mockUseSyncStatus.mockReturnValue(null);
    mockUseReduceMotion.mockReturnValue(false);
  });

  it('draws no dot and names no time for a job waiting until tomorrow', async () => {
    mockRows([
      job('streamBackfill', {
        state: FfiJobState.Waiting,
        waitsOn: new FfiJobWait.DailyShare(),
        untilMs: Date.now() + 86_400_000,
      }),
    ]);
    const tree = await render(<BackgroundJobsHeaderItem />);

    expect(tree.getByTestId('background-jobs-header-item')).toHaveProp(
      'accessibilityLabel',
      'All background jobs done'
    );
    expect(tree.queryByTestId('background-jobs-header-waiting')).toBeNull();
  });
});

/**
 * Scenario: a job runs while the header mark is drawn, so the mark carries its count badge.
 *
 * Expected behaviour: the badge overhangs the glyph's corner, so no view above it clips its children.
 */
describe('BackgroundJobsHeaderItem count badge', () => {
  beforeAll(() => {
    useVariant('veloqrs', 2);
    useVariant('@/features/settings/hooks/useBackgroundJobs', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('@/features/routes', 0);
    useVariant('@/shared/app/navigation', 1);
  });

  beforeEach(() => {
    mockUseNetwork.mockReturnValue({ isOnline: true, offlineIndicator: 'none' });
    mockUseSyncHealth.mockReturnValue(IDLE_SYNC_HEALTH);
    mockUseSyncStatus.mockReturnValue(null);
    mockUseReduceMotion.mockReturnValue(false);
  });

  it('is not a descendant of any view that clips its children', async () => {
    mockRows([job('detection', { state: FfiJobState.Running, done: 3, total: 10 })]);
    const tree = await render(<BackgroundJobsHeaderItem />);

    const badge = tree.getByTestId('background-jobs-header-count');
    expect(badge).toHaveTextContent('1');
    const clipping: ReactTestInstance[] = [];
    for (let at: ReactTestInstance | null = badge.parent; at; at = at.parent) {
      if (
        typeof at.type === 'string' &&
        StyleSheet.flatten(at.props.style)?.overflow === 'hidden'
      ) {
        clipping.push(at);
      }
    }
    expect(clipping.map((host) => host.props.testID ?? host.type)).toEqual([]);
  });

  it('overhangs the glyph by no more than the room inside the button square', async () => {
    mockRows([job('detection', { state: FfiJobState.Running, done: 3, total: 10 })]);
    const tree = await render(<BackgroundJobsHeaderItem />);

    const style = StyleSheet.flatten(tree.getByTestId('background-jobs-header-count').props.style);
    const room = (controlHeight.button - iconSize.md) / 2;
    expect(-(style.right as number)).toBeLessThanOrEqual(room);
    expect(-(style.top as number)).toBeLessThanOrEqual(room);
  });
});

/**
 * Scenario: the jobs mark goes from idle to running and back.
 *
 * Expected behaviour: the circle is one size in both states, so the tick and the running arrows
 * read as one mark changing, and the count is drawn while the ring turns.
 */
describe('BackgroundJobsHeaderItem circle', () => {
  beforeAll(() => {
    useVariant('veloqrs', 2);
    useVariant('@/features/settings/hooks/useBackgroundJobs', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('@/features/routes', 0);
    useVariant('@/shared/app/navigation', 1);
  });

  beforeEach(() => {
    mockUseNetwork.mockReturnValue({ isOnline: true, offlineIndicator: 'none' });
    mockUseSyncHealth.mockReturnValue(IDLE_SYNC_HEALTH);
    mockUseSyncStatus.mockReturnValue(null);
    mockUseReduceMotion.mockReturnValue(false);
  });

  function ringSize(tree: Awaited<ReturnType<typeof render>>) {
    const style = StyleSheet.flatten(tree.getByTestId('background-jobs-header-ring').props.style);
    return { width: style.width, height: style.height };
  }

  it('is the same size idle and running, and draws the count while it turns', async () => {
    mockRows([job('detection')]);
    const idle = await render(<BackgroundJobsHeaderItem />);
    const idleSize = ringSize(idle);
    expect(idle.queryByTestId('background-jobs-header-count')).toBeNull();
    await idle.unmount();

    mockRows([job('detection', { state: FfiJobState.Running, done: 3, total: 10 })]);
    const running = await render(<BackgroundJobsHeaderItem />);
    expect(ringSize(running)).toEqual(idleSize);
    expect(running.getByTestId('background-jobs-header-count')).toHaveTextContent('1');
  });
});

const getJobDetailData = jest.mocked(settings.getJobDetailData);

function detail(over: Partial<FfiJobDetail> = {}): FfiJobDetail {
  return {
    row: {
      job: 'elevationBackfill',
      group: FfiJobGroup.SyncAndDownloads,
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
    rebuilds: [],
    routeMatchingOff: false,
    ...over,
  };
}

function runningDownload(): FfiJobDetail {
  return detail({
    row: {
      job: 'elevationBackfill',
      group: FfiJobGroup.SyncAndDownloads,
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

  it('draws each kept rebuild as a run line, naming what it could not read', async () => {
    const report = (over: object) => ({
      history: 0,
      geometry: 0,
      pins: 0,
      sections: 0,
      intents: 0,
      recordings: 0,
      routeNames: 0,
      ridesCarried: 0,
      ridesLost: 0,
      settings: 0,
      settingsUnread: false,
      anythingLost: false,
      ...over,
    });
    const rebuild = (at: number, salvaged: object) =>
      ({
        at,
        cause: 'damageFound',
        message: '',
        build: '0.5.0',
        quarantinedFile: 'library.db.quarantined',
        salvaged: report(salvaged),
      }) as never;
    getJobDetailData.mockReturnValue(
      detail({
        row: { ...detail().row, job: 'libraryCheck' },
        rebuilds: [
          rebuild(1_700_000_200_000, { anythingLost: true, sectionsUnread: 2 }),
          rebuild(1_700_000_100_000, {}),
        ],
      })
    );
    const tree = await render(<BackgroundJobPage job="libraryCheck" />);

    expect(tree.getByTestId('background-job-rebuild-1700000100000')).toHaveTextContent(
      /Library rebuilt, everything kept/
    );
    expect(tree.getByTestId('background-job-rebuild-1700000200000')).toHaveTextContent(
      /Library rebuilt, 2 of your own sections could not be read/
    );
  });

  it('says on each run why it ended and what it left, and opens the run when pressed', async () => {
    const run = (id: number, over: object) => ({
      run: {
        id,
        job: 'streamBackfill',
        startedAt: 1_700_000_000_000,
        finishedAt: 1_700_000_100_000,
        outcome: 'complete' as never,
        handled: 60,
        added: 0,
        changed: 20,
        retired: 0,
        failed: 0,
        ...over,
      },
      durationMs: 100_000,
    });
    getJobDetailData.mockReturnValue(
      detail({
        row: { ...detail().row, job: 'streamBackfill' },
        runs: [
          run(3, { endedBecause: new FfiRunEnd.DayShareSpent(), left: 40 }),
          run(2, {
            endedBecause: new FfiRunEnd.Error({ reason: FfiJobFailureReason.UnreadableFile }),
            left: 0,
          }),
          run(1, {}),
        ],
      })
    );
    const tree = await render(<BackgroundJobPage job="streamBackfill" />);

    expect(tree.getByTestId('background-job-run-3-end')).toHaveTextContent(
      "The day's share of requests was used up · 40 left for a later run"
    );
    expect(tree.getByTestId('background-job-run-2-end')).toHaveTextContent(
      "It failed: The file couldn't be read · Nothing left for a later run"
    );
    expect(tree.getByTestId('background-job-run-1-end')).toHaveTextContent(
      'Not recorded for this run'
    );

    await fireEvent.press(tree.getByTestId('background-job-run-3'));
    expect(mockNavigateTo).toHaveBeenCalledWith({
      pathname: '/background-jobs/[job]/runs/[id]',
      params: { job: 'streamBackfill', id: '3' },
    });
  });

  describe('a run opened to its detail', () => {
    const getJobRunData = jest.mocked(settings.getJobRunData);

    beforeEach(() => getJobRunData.mockReset());

    it('shows why it ended, what it left, its times, its counts and its errors', async () => {
      getJobRunData.mockReturnValue({
        run: {
          id: 7,
          job: 'streamBackfill',
          startedAt: 1_700_000_000_000,
          finishedAt: 1_700_000_090_000,
          outcome: 'partial' as never,
          handled: 60,
          added: 0,
          changed: 18,
          retired: 0,
          failed: 2,
          endedBecause: new FfiRunEnd.DayShareSpent(),
          left: 40,
        },
        durationMs: 90_000,
        failures: [{ reason: FfiJobFailureReason.Offline, activities: 2 }],
      });
      const tree = await render(<JobRunDetail job="streamBackfill" id="7" />);

      expect(getJobRunData).toHaveBeenCalledWith(7);
      expect(tree.getByTestId('job-run-end')).toHaveTextContent(
        "The day's share of requests was used up"
      );
      expect(tree.getByTestId('job-run-left')).toHaveTextContent('40 left for a later run');
      expect(tree.getByTestId('job-run-started')).toBeTruthy();
      expect(tree.getByTestId('job-run-duration')).toHaveTextContent(/1:30/);
      expect(tree.getByTestId('job-run-changed')).toHaveTextContent(/18/);
      expect(tree.getByTestId('job-run-failed')).toHaveTextContent(/2/);
      expect(tree.getByTestId('background-job-error-offline')).toHaveTextContent(/2/);
    });

    it('says the run is gone when the history no longer holds it', async () => {
      getJobRunData.mockReturnValue(undefined);
      const tree = await render(<JobRunDetail job="streamBackfill" id="7" />);

      expect(tree.getByTestId('job-run-gone')).toBeTruthy();
      expect(tree.queryByTestId('job-run-end')).toBeNull();
    });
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
        kind: FfiFailedKind.Activity,
      }));
    }

    beforeEach(() => {
      failureActivities.mockReset();
      failureActivities.mockReturnValue([]);
      jobCommand.mockReset();
      mockNavigateTo.mockReset();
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

    it('draws a file or a Garmin ride as a row that opens nothing', async () => {
      failureActivities.mockReturnValue([
        {
          activityId: 'rides/b.fit',
          name: 'b.fit',
          startDateLocal: '',
          sport: '',
          kind: FfiFailedKind.File,
        },
        {
          activityId: '4411',
          name: '',
          startDateLocal: '',
          sport: '',
          kind: FfiFailedKind.GarminRide,
        },
      ]);
      getJobDetailData.mockReturnValue(detail());
      const tree = await render(
        <JobErrorActivities job="collectionImport" reason="unreadableFile" />
      );

      expect(tree.getByTestId('job-error-activity-rides/b.fit')).toHaveTextContent('b.fit');
      await fireEvent.press(tree.getByTestId('job-error-activity-rides/b.fit'));
      expect(tree.getByTestId('job-error-activity-4411')).toHaveTextContent(
        'Garmin activity 4411'
      );
      expect(tree.getByTestId('job-error-activity-4411')).toHaveTextContent(
        'Never stored on this device'
      );
      await fireEvent.press(tree.getByTestId('job-error-activity-4411'));
      expect(mockNavigateTo).not.toHaveBeenCalled();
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
   * row and its page read as a generic job.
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
