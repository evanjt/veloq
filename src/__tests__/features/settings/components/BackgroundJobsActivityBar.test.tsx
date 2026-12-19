import React from 'react';
import { StyleSheet, Text } from 'react-native';
import { fireEvent, render, act } from '@testing-library/react-native';
import { FfiHoldCause, FfiSourceKind, SyncState } from 'veloqrs';
import { BackgroundJobsActivityBar } from '@/features/settings/components/BackgroundJobsActivityBar';
import type { BackgroundJob } from '@/features/settings/hooks/useBackgroundJobs';
import { initialiseI18n, changeLanguage } from '@/i18n';
import { formatClockOrDate } from '@/shared/format/format';
import { routesStatus } from '@/__tests__/__shared__/routesStatusStub';
import { getEngine } from '@/shared/native/engine';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { BackgroundJobsHeaderItem } from '@/features/settings/components/BackgroundJobsHeaderItem';
import { SYNC_NOTICE_THRESHOLD_MS, SYNC_PILL_GRACE_MS } from '@/shared/ui/syncPillVisible';
import { useAuthStore } from '@/shared/app/AuthStore';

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
        useBackgroundJobs: () => mockUseBackgroundJobs(),
        useBackgroundJobsActivity: () => mockUseActivity(),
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

const mockUseBackgroundJobs = jest.fn();
const mockUseActivity = jest.fn();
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

function job(id: BackgroundJob['id'], over: Partial<BackgroundJob> = {}): BackgroundJob {
  return {
    id,
    state: 'idle',
    completed: 0,
    total: 0,
    percent: null,
    remaining: 0,
    phase: null,
    resumesAt: null,
    held: null,
    pacedDays: null,
    stagedHistory: null,
    lastRun: null,
    ...over,
  };
}

const finishedRun = {
  finishedAt: Date.now() - 60_000,
  outcome: 'complete',
  handled: 5,
  added: 0,
  changed: 0,
  retired: 0,
  failed: 0,
};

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

let runs: Run[];

interface HistoryEntry extends Run {
  id: number;
}

let history: HistoryEntry[];

let running: { job: string; done: number; total: number }[];

const DAY_MS = 86_400_000;

function entry(id: number, job: string, over: Partial<Run> = {}): HistoryEntry {
  return { id, ...run(job, over) };
}

let screenReads: number;

const listeners = new Map<string, Set<() => void>>();

function engine() {
  return {
    getRoutesStatusData: () => routesStatus({}),
    getBackgroundJobsData: () => {
      screenReads += 1;
      return { runs, running, history, detectionAwaiting: 0, cutoverOwed: false };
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
    });

    describe('BackgroundJobsActivityBar', () => {
      beforeAll(async () => {
        await initialiseI18n('en-GB');
      });

      beforeEach(async () => {
        await changeLanguage('en-GB');
        mockUseActivity.mockReturnValue({ running: [], history: [] });
        mockUseNetwork.mockReturnValue({ isOnline: true, offlineIndicator: 'none' });
        mockUseSyncHealth.mockReturnValue(IDLE_SYNC_HEALTH);
        useAuthStore.setState({ isAuthenticated: true, isDemoMode: false });
      });

      afterEach(() => {
        useAuthStore.setState({ isAuthenticated: false, isDemoMode: false });
      });

      vaultIt('says all jobs are done when none runs or owes work and none has run', async () => {
        mockUseBackgroundJobs.mockReturnValue([job('detection'), job('streamBackfill')]);
        const tree = await render(<BackgroundJobsActivityBar />);
        expect(tree.getByTestId('background-jobs-empty')).toHaveTextContent(
          'All background jobs done'
        );
      });

      vaultIt(
        'lists each running or owed job open, with its progress and a status colour',
        async () => {
          mockUseBackgroundJobs.mockReturnValue([
            job('detection', { state: 'running', completed: 4, total: 12 }),
            job('elevationBackfill', { state: 'complete', lastRun: finishedRun }),
            job('cutover', { remaining: 1 }),
            job('streamBackfill', { remaining: 8 }),
          ]);
          const tree = await render(<BackgroundJobsActivityBar />);

          expect(tree.getByTestId('background-job-detection-detail').props.children).toBe(
            '4 of 12'
          );
          expect(tree.getByTestId('background-job-cutover')).toBeTruthy();
          expect(tree.getByTestId('background-job-streamBackfill')).toBeTruthy();
          expect(tree.getByTestId('background-job-detection-status')).toHaveTextContent('Running');
          // The finished job is history, not a row of the Now group.
          expect(tree.queryByTestId('background-job-elevationBackfill')).toBeNull();
        }
      );

      vaultIt('draws running, waiting and stopped jobs in three different inks', async () => {
        mockUseBackgroundJobs.mockReturnValue([
          job('detection', { state: 'running' }),
          job('elevationBackfill', { state: 'waiting', remaining: 3 }),
          job('streamBackfill', { remaining: 2, lastRun: { ...finishedRun, outcome: 'failed' } }),
        ]);
        const tree = await render(<BackgroundJobsActivityBar />);

        const ink = (id: string) =>
          StyleSheet.flatten(
            tree.getByTestId(`background-job-${id}-status`).findByType(Text).props.style
          ).color;
        const inks = ['detection', 'elevationBackfill', 'streamBackfill'].map(ink);
        expect(new Set(inks).size).toBe(3);
        expect(tree.getByTestId('background-job-streamBackfill-status')).toHaveTextContent(
          'Stopped early'
        );
      });

      vaultIt('drops a finished job from the Now group', async () => {
        mockUseBackgroundJobs.mockReturnValue([job('detection', { state: 'running' })]);
        const tree = await render(<BackgroundJobsActivityBar />);
        expect(tree.getByTestId('background-job-detection')).toBeTruthy();

        mockUseBackgroundJobs.mockReturnValue([
          job('detection', { state: 'complete', lastRun: finishedRun }),
        ]);
        await tree.rerender(<BackgroundJobsActivityBar />);
        expect(tree.queryByTestId('background-job-detection')).toBeNull();
      });

      vaultIt('shows translated cutover and detection phases in the active locale', async () => {
        await changeLanguage('de-DE');
        mockUseBackgroundJobs.mockReturnValue([
          job('cutover', { state: 'running', phase: 'draining' }),
          job('detection', { state: 'running', phase: 'analyzing', percent: 40 }),
        ]);
        const tree = await render(<BackgroundJobsActivityBar />);

        expect(tree.getByTestId('background-job-cutover-detail').props.children).toBe(
          'Katalog vorbereiten'
        );
        expect(tree.getByTestId('background-job-detection-detail')).toHaveTextContent(
          'Aktivitäten analysieren · 40 %'
        );
      });

      vaultIt('shows an unknown engine phase without a translation', async () => {
        mockUseBackgroundJobs.mockReturnValue([
          job('cutover', { state: 'running', phase: 'new_phase' }),
        ]);
        const tree = await render(<BackgroundJobsActivityBar />);

        expect(tree.getByTestId('background-job-cutover-detail').props.children).toBe('new_phase');
      });

      /**
       * Scenario: the library owes more activities than the daily allowance draws in
       * one day, so the download is paced on intervals.icu's caps and takes days.
       *
       * Expected behaviour: the resting row names the pacing beside its count and
       * the days it takes, so the athlete is not left to read a slow count as a
       * stuck app.
       */
      vaultIt(
        'says a resting download is paced on intervals.icu caps, with the days it takes',
        async () => {
          mockUseBackgroundJobs.mockReturnValue([
            job('streamBackfill', { remaining: 1400, pacedDays: 3 }),
          ]);
          const tree = await render(<BackgroundJobsActivityBar />);

          expect(tree.getByTestId('background-job-streamBackfill-detail').props.children).toBe(
            "1400 activities · At least 3 days to finish, because of intervals.icu's daily limit"
          );
        }
      );

      /**
       * Scenario: the cut was promoted over the newest slice and older activities
       * are still joining. The rebuild's own row is complete and owes nothing.
       *
       * Expected behaviour: the cutover row is listed with the history progress, in
       * place of the waiting line, and the bar counts it as owed work.
       */
      vaultIt("shows a staged cut's history joining on the cutover row", async () => {
        mockUseBackgroundJobs.mockReturnValue([
          job('cutover', {
            state: 'complete',
            remaining: 0,
            stagedHistory: { done: 412, total: 1840 },
          }),
        ]);
        const tree = await render(<BackgroundJobsActivityBar />);

        expect(tree.getByTestId('background-job-cutover-detail').props.children).toBe(
          'Adding older activities: 412 of 1,840'
        );
      });

      vaultIt('names no pacing for a queue the engine did not price in days', async () => {
        mockUseBackgroundJobs.mockReturnValue([
          job('streamBackfill', { remaining: 40, pacedDays: null }),
        ]);
        const tree = await render(<BackgroundJobsActivityBar />);

        expect(tree.getByTestId('background-job-streamBackfill-detail').props.children).toBe(
          '40 activities'
        );
      });

      /**
       * Scenario: the request budget holds the stream download with 1,200
       * activities owed, and the engine says when it resumes. The pass that
       * stopped recorded its run as deferred.
       *
       * Expected behaviour: the row counts what is owed and says when it resumes,
       * and neither line reads as a finished run with some to retry.
       */
      it('shows what a waiting download owes and when it resumes', async () => {
        const resumesAt = Date.now() + 15 * 60_000;
        mockUseBackgroundJobs.mockReturnValue([
          job('streamBackfill', {
            state: 'waiting',
            remaining: 1200,
            resumesAt,
            lastRun: {
              finishedAt: Date.now() - 60_000,
              outcome: 'deferred',
              handled: 1240,
              added: 0,
              changed: 40,
              retired: 0,
              failed: 0,
            },
          }),
        ]);
        const tree = await render(<BackgroundJobsActivityBar />);

        const detail = tree.getByTestId('background-job-streamBackfill-detail');
        expect(detail).toHaveTextContent(
          `1200 activities · Resumes ${formatClockOrDate(resumesAt)}`
        );
        expect(tree.queryByText(/some to retry/)).toBeNull();
        expect(tree.getByTestId('background-job-streamBackfill-last-run')).toHaveTextContent(
          /Waiting to resume/
        );
      });

      vaultIt(
        'says a waiting download is waiting once when it has no count or time to show',
        async () => {
          mockUseBackgroundJobs.mockReturnValue([
            job('elevationBackfill', { state: 'waiting', remaining: null, resumesAt: null }),
          ]);
          const tree = await render(<BackgroundJobsActivityBar />);

          expect(tree.queryAllByText('Waiting to resume')).toHaveLength(1);
          expect(tree.queryByTestId('background-job-elevationBackfill-detail')).toBeNull();
        }
      );

      vaultIt("says a running job's state once when it has no count or phase to show", async () => {
        mockUseBackgroundJobs.mockReturnValue([job('detection', { state: 'running' })]);
        const tree = await render(<BackgroundJobsActivityBar />);

        expect(tree.queryAllByText('Running')).toHaveLength(1);
        expect(tree.queryByTestId('background-job-detection-detail')).toBeNull();
      });

      vaultIt(
        'says a paused download is paused, not finished, and still names what it owes',
        async () => {
          mockUseBackgroundJobs.mockReturnValue([
            job('elevationBackfill', { state: 'paused', remaining: 4 }),
          ]);
          const tree = await render(<BackgroundJobsActivityBar />);

          expect(tree.getByTestId('background-job-elevationBackfill-status')).toHaveTextContent(
            'Paused until the app is next opened.'
          );
          expect(tree.queryAllByText('Finished')).toHaveLength(0);
          expect(tree.queryAllByText('Paused until the app is next opened.')).toHaveLength(1);
          expect(tree.getByTestId('background-job-elevationBackfill-detail')).toHaveTextContent(
            '4 still to fetch'
          );
        }
      );

      vaultIt('says when a waiting download resumes in every locale', async () => {
        await changeLanguage('de-DE');
        const resumesAt = Date.now() + 15 * 60_000;
        mockUseBackgroundJobs.mockReturnValue([
          job('elevationBackfill', { state: 'waiting', remaining: 2500, resumesAt }),
        ]);
        const tree = await render(<BackgroundJobsActivityBar />);

        const detail = tree.getByTestId('background-job-elevationBackfill-detail');
        expect(detail).toHaveTextContent(new RegExp(formatClockOrDate(resumesAt)));
        expect(detail).not.toHaveTextContent(/Resumes/);
      });

      describe('Retry now', () => {
        beforeEach(() => mockRetryDownloadsNow.mockReset());

        it('is offered on a waiting or partial download and calls the one engine command', async () => {
          mockUseBackgroundJobs.mockReturnValue([
            job('elevationBackfill', { state: 'waiting', remaining: 12 }),
            job('streamBackfill', { state: 'partial', remaining: 3 }),
          ]);
          const tree = await render(<BackgroundJobsActivityBar />);

          await fireEvent.press(tree.getByTestId('background-job-elevationBackfill-retry'));
          expect(mockRetryDownloadsNow).toHaveBeenCalledTimes(1);
          await fireEvent.press(tree.getByTestId('background-job-streamBackfill-retry'));
          expect(mockRetryDownloadsNow).toHaveBeenCalledTimes(2);
        });

        vaultIt('is not offered on a running, finished or non-download row', async () => {
          mockUseBackgroundJobs.mockReturnValue([
            job('elevationBackfill', { state: 'running', remaining: 12 }),
            job('streamBackfill', { state: 'complete', remaining: 3 }),
            job('detection', { state: 'waiting', remaining: 4 }),
            job('cutover', { state: 'idle', remaining: 1 }),
          ]);
          const tree = await render(<BackgroundJobsActivityBar />);

          expect(tree.queryByTestId('background-job-elevationBackfill-retry')).toBeNull();
          expect(tree.queryByTestId('background-job-streamBackfill-retry')).toBeNull();
          expect(tree.queryByTestId('background-job-detection-retry')).toBeNull();
          expect(tree.queryByTestId('background-job-cutover-retry')).toBeNull();
        });

        it('is disabled under a Retry-After, and says until when and whose ask it is', async () => {
          const until = Date.now() + 20 * 60_000;
          mockUseBackgroundJobs.mockReturnValue([
            job('elevationBackfill', {
              state: 'waiting',
              remaining: 12,
              resumesAt: until,
              held: { until, cause: FfiHoldCause.Upstream },
            }),
          ]);
          const tree = await render(<BackgroundJobsActivityBar />);

          const retry = tree.getByTestId('background-job-elevationBackfill-retry');
          expect(retry).toBeDisabled();
          await fireEvent.press(retry);
          expect(mockRetryDownloadsNow).not.toHaveBeenCalled();
          const detail = tree.getByTestId('background-job-elevationBackfill-detail');
          expect(detail).toHaveTextContent(
            `12 still to fetch · intervals.icu asked for a wait until ${formatClockOrDate(until)}`
          );
        });

        vaultIt(
          'names the shared pool, not this install or intervals.icu, when the pool is holding back',
          async () => {
            const until = Date.now() + 5 * 60_000;
            mockUseBackgroundJobs.mockReturnValue([
              job('streamBackfill', {
                state: 'partial',
                remaining: 12,
                held: { until, cause: FfiHoldCause.Pool },
              }),
            ]);
            const tree = await render(<BackgroundJobsActivityBar />);

            expect(tree.getByTestId('background-job-streamBackfill-retry')).toBeDisabled();
            const detail = tree.getByTestId('background-job-streamBackfill-detail');
            expect(detail).toHaveTextContent(
              `12 activities · Catch-up paused so everyone's sync keeps going, back at ${formatClockOrDate(until)}`
            );
            expect(detail).not.toHaveTextContent(/Request limit/);
            expect(detail).not.toHaveTextContent(/intervals\.icu asked/);
          }
        );

        vaultIt(
          'names the request limit, not intervals.icu, when the install is the one holding back',
          async () => {
            const until = Date.now() + 5 * 60_000;
            mockUseBackgroundJobs.mockReturnValue([
              job('streamBackfill', {
                state: 'partial',
                remaining: 12,
                held: { until, cause: FfiHoldCause.Budget },
              }),
            ]);
            const tree = await render(<BackgroundJobsActivityBar />);

            expect(tree.getByTestId('background-job-streamBackfill-retry')).toBeDisabled();
            const detail = tree.getByTestId('background-job-streamBackfill-detail');
            expect(detail).toHaveTextContent(
              `12 activities · Request limit reached, waiting until ${formatClockOrDate(until)}`
            );
            expect(detail).not.toHaveTextContent(/intervals\.icu asked/);
          }
        );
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
        runs = [];
        history = [];
        running = [];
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

      it('draws a running sync under Now', async () => {
        running = [{ job: 'sync', done: 3, total: 12 }];
        const tree = await render(<BackgroundJobsActivityBar />);

        expect(tree.getByTestId('background-run-sync')).toHaveTextContent(/^SyncRunning/);
        expect(tree.getByTestId('background-run-sync-detail').props.children).toBe('3 of 12');
        expect(tree.queryByTestId('background-jobs-empty')).toBeNull();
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
      mockUseBackgroundJobs.mockReturnValue([job('detection')]);
      mockUseNetwork.mockReturnValue({ isOnline: true, offlineIndicator: 'none' });
      mockUseSyncHealth.mockReturnValue(IDLE_SYNC_HEALTH);
      mockUseSyncStatus.mockReturnValue(null);
      mockUseReduceMotion.mockReturnValue(false);
      useAuthStore.setState({ isAuthenticated: true, isDemoMode: false });
    });

    afterEach(() => {
      useAuthStore.setState({ isAuthenticated: false, isDemoMode: false });
    });

    it('shows a spinner and the running count, and opens the jobs screen', async () => {
      mockUseBackgroundJobs.mockReturnValue([
        job('detection', { state: 'running' }),
        job('cutover', { state: 'running' }),
      ]);
      const tree = await render(<BackgroundJobsHeaderItem />);

      expect(tree.getByTestId('background-jobs-header-spinner')).toBeTruthy();
      expect(tree.getByTestId('background-jobs-header-count')).toHaveTextContent('2');
      const item = tree.getByTestId('background-jobs-header-item');
      expect(item.props.accessibilityLabel).toBe('2 background jobs running');

      await fireEvent.press(item);
      expect(mockNavigateTo).toHaveBeenCalledWith('/background-jobs');
    });

    it('says one job in the singular', async () => {
      mockUseBackgroundJobs.mockReturnValue([job('detection', { state: 'running' })]);
      const tree = await render(<BackgroundJobsHeaderItem />);
      expect(tree.getByTestId('background-jobs-header-item').props.accessibilityLabel).toBe(
        '1 background job running'
      );
    });

    it('marks a job that stopped early with the error state', async () => {
      mockUseBackgroundJobs.mockReturnValue([
        job('detection', {
          lastRun: {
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
      expect(tree.getByTestId('background-jobs-header-failed')).toBeTruthy();
      expect(tree.queryByTestId('background-jobs-header-spinner')).toBeNull();
      expect(tree.getByTestId('background-jobs-header-item').props.accessibilityLabel).toBe(
        '1 background job stopped early'
      );
    });

    describe('while a sync runs', () => {
      beforeEach(() => {
        jest.useFakeTimers();
        mockUseBackgroundJobs.mockReturnValue([job('detection')]);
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

      it('leaves the ring to the spinner while a job runs', async () => {
        mockUseBackgroundJobs.mockReturnValue([job('detection', { state: 'running' })]);
        mockUseSyncStatus.mockReturnValue({ state: SyncState.Syncing });
        const tree = await render(<BackgroundJobsHeaderItem />);
        await act(() => {
          jest.advanceTimersByTime(SYNC_PILL_GRACE_MS);
        });
        expect(tree.queryByTestId('background-jobs-header-ring')).toBeNull();
        expect(tree.getByTestId('background-jobs-header-spinner')).toBeTruthy();
      });
    });

    it('marks waiting jobs, and shows the plain icon when all are done', async () => {
      mockUseBackgroundJobs.mockReturnValue([
        job('streamBackfill', { state: 'waiting', remaining: 4 }),
      ]);
      const tree = await render(<BackgroundJobsHeaderItem />);
      expect(tree.getByTestId('background-jobs-header-waiting')).toBeTruthy();

      mockUseBackgroundJobs.mockReturnValue([job('detection')]);
      await tree.rerender(<BackgroundJobsHeaderItem />);
      expect(tree.queryByTestId('background-jobs-header-waiting')).toBeNull();
      expect(tree.queryByTestId('background-jobs-header-count')).toBeNull();
      expect(tree.getByTestId('background-jobs-header-item').props.accessibilityLabel).toBe(
        'All background jobs done'
      );
    });

    it('shows offline over a running job, and names it', async () => {
      mockUseBackgroundJobs.mockReturnValue([job('detection', { state: 'running' })]);
      mockUseNetwork.mockReturnValue({ isOnline: false, offlineIndicator: 'badge' });
      const tree = await render(<BackgroundJobsHeaderItem />);
      expect(tree.getByTestId('background-jobs-header-offline')).toBeTruthy();
      expect(tree.queryByTestId('background-jobs-header-spinner')).toBeNull();
      expect(tree.queryByTestId('background-jobs-header-count')).toBeNull();
      expect(tree.getByTestId('background-jobs-header-item').props.accessibilityLabel).toBe(
        'Offline'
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
