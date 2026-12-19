import {
  FfiJobState,
  FfiJobWait,
  FfiSourceKind,
  SyncState,
  type FfiJobRow,
  type FfiJobRun,
} from 'veloqrs';
import {
  jobsMarkRing,
  markProgress,
  summariseBackgroundJobs,
  type BackgroundJobsContext,
} from '@/features/settings/lib/backgroundJobsSummary';

function job(token: string, over: Partial<FfiJobRow> = {}): FfiJobRow {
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

const QUIET: BackgroundJobsContext = { offline: false, paused: null, refreshing: false };

const failedRun: FfiJobRun = {
  job: 'detection',
  finishedAt: 1,
  outcome: 'failed',
  handled: 3,
  added: 0,
  changed: 0,
  retired: 0,
  failed: 3,
};

describe('summariseBackgroundJobs', () => {
  vaultIt('is idle with no jobs and with only resting ones', () => {
    expect(summariseBackgroundJobs([])).toEqual({ kind: 'idle', count: 0 });
    expect(
      summariseBackgroundJobs([
        job('detection'),
        job('streamBackfill', { state: FfiJobState.Done }),
      ])
    ).toEqual({ kind: 'idle', count: 0 });
  });

  vaultIt('counts the running jobs', () => {
    expect(
      summariseBackgroundJobs([
        job('detection', { state: FfiJobState.Running }),
        job('cutover', { state: FfiJobState.Running }),
        job('streamBackfill'),
      ])
    ).toEqual({ kind: 'running', count: 2 });
  });

  it('reports a job whose last run stopped early, or that failed now', () => {
    expect(
      summariseBackgroundJobs([job('detection', { lastRun: failedRun }), job('cutover')])
    ).toEqual({ kind: 'failed', count: 1 });
    expect(
      summariseBackgroundJobs([job('detection', { lastRun: { ...failedRun, outcome: 'stopped' } })])
    ).toEqual({ kind: 'failed', count: 1 });
    expect(summariseBackgroundJobs([job('detection', { state: FfiJobState.Failed })])).toEqual({
      kind: 'failed',
      count: 1,
    });
  });

  it('does not call a finished run with some to retry a failure', () => {
    expect(
      summariseBackgroundJobs([
        job('elevationBackfill', { lastRun: { ...failedRun, outcome: 'partial' } }),
      ])
    ).toEqual({ kind: 'idle', count: 0 });
  });

  vaultIt('reports the earliest resume time of the waiting jobs', () => {
    expect(
      summariseBackgroundJobs([
        job('elevationBackfill', { state: FfiJobState.Waiting, untilMs: 9000 }),
        job('streamBackfill', {
          state: FfiJobState.Waiting,
          untilMs: 5000,
        }),
      ])
    ).toEqual({ kind: 'waiting', count: 2, until: 5000 });
    expect(
      summariseBackgroundJobs([job('streamBackfill', { state: FfiJobState.Waiting })])
    ).toEqual({
      kind: 'waiting',
      count: 1,
      until: null,
    });
  });

  vaultIt('ranks running above failed above waiting above idle', () => {
    const failed = job('detection', { lastRun: failedRun });
    const waiting = job('streamBackfill', { state: FfiJobState.Waiting });
    const running = job('cutover', { state: FfiJobState.Running });
    expect(summariseBackgroundJobs([waiting, failed, running]).kind).toBe('running');
    expect(summariseBackgroundJobs([waiting, failed]).kind).toBe('failed');
    expect(summariseBackgroundJobs([waiting]).kind).toBe('waiting');
  });

  it('shows offline ahead of a running job, since the network is down whatever runs', () => {
    expect(
      summariseBackgroundJobs([job('detection', { state: FfiJobState.Running })], {
        ...QUIET,
        offline: true,
      })
    ).toEqual({ kind: 'offline' });
  });

  it('shows refreshing for a sync that runs with no job behind it', () => {
    expect(summariseBackgroundJobs([], { ...QUIET, refreshing: true })).toEqual({
      kind: 'refreshing',
    });
  });

  it('carries the time and the source of a paused sync', () => {
    expect(
      summariseBackgroundJobs([], {
        ...QUIET,
        paused: { until: 7000, source: FfiSourceKind.Intervals },
      })
    ).toEqual({ kind: 'paused', until: 7000, source: FfiSourceKind.Intervals });
  });

  it('is idle only when nothing holds the mark', () => {
    expect(summariseBackgroundJobs([], QUIET)).toEqual({ kind: 'idle', count: 0 });
    expect(summariseBackgroundJobs([job('detection')], QUIET)).toEqual({ kind: 'idle', count: 0 });
    expect(summariseBackgroundJobs([], { ...QUIET, refreshing: true }).kind).not.toBe('idle');
  });

  vaultIt('ranks offline, running, failed, paused, waiting, refreshing, idle in that order', () => {
    const running = job('cutover', { state: FfiJobState.Running });
    const failed = job('detection', { lastRun: failedRun });
    const waiting = job('streamBackfill', { state: FfiJobState.Waiting });
    const paused = { until: 7000, source: FfiSourceKind.Intervals };
    const kindOf = (jobs: FfiJobRow[], context: Partial<BackgroundJobsContext>) =>
      summariseBackgroundJobs(jobs, { ...QUIET, ...context }).kind;

    expect(kindOf([running, failed, waiting], { offline: true, paused, refreshing: true })).toBe(
      'offline'
    );
    expect(kindOf([running, failed, waiting], { paused, refreshing: true })).toBe('running');
    expect(kindOf([failed, waiting], { paused, refreshing: true })).toBe('failed');
    expect(kindOf([waiting], { paused, refreshing: true })).toBe('paused');
    expect(kindOf([waiting], { refreshing: true })).toBe('waiting');
    expect(kindOf([], { refreshing: true })).toBe('refreshing');
    expect(kindOf([], QUIET)).toBe('idle');
  });
});

/**
 * Scenario: the jobs mark is the one place routine work shows, since nothing
 * folds out for it, and a state that needs the athlete rests on it after its
 * notice has folded.
 *
 * Expected behaviour: the ring fills by the share done when the work's length
 * is known, turns when it is not, and is absent when nothing runs. Offline
 * rests as a full warning ring, and a stopped job or a source refusing sign-in
 * as a full error ring.
 */
describe('jobsMarkRing', () => {
  const AT_REST = { indicator: 'none', progress: null, signInRefused: false } as const;

  it('fills by the share done when the running work knows its length', () => {
    expect(jobsMarkRing({ ...AT_REST, kind: 'running', progress: 0.25 })).toEqual({
      shape: 'fill',
      tone: 'progress',
      fraction: 0.25,
    });
    expect(
      jobsMarkRing({ ...AT_REST, kind: 'refreshing', indicator: 'ring', progress: 0.5 })
    ).toEqual({ shape: 'fill', tone: 'progress', fraction: 0.5 });
  });

  it('turns when the running work does not know its length', () => {
    expect(jobsMarkRing({ ...AT_REST, kind: 'running' })).toEqual({
      shape: 'spin',
      tone: 'progress',
    });
    expect(jobsMarkRing({ ...AT_REST, kind: 'idle', indicator: 'ring' })).toEqual({
      shape: 'spin',
      tone: 'progress',
    });
    expect(jobsMarkRing({ ...AT_REST, kind: 'waiting', indicator: 'notice' })).toEqual({
      shape: 'spin',
      tone: 'progress',
    });
  });

  it('draws no ring when nothing runs and nothing needs the athlete', () => {
    expect(jobsMarkRing({ ...AT_REST, kind: 'idle' })).toEqual({ shape: 'none' });
    expect(jobsMarkRing({ ...AT_REST, kind: 'waiting' })).toEqual({ shape: 'none' });
    expect(jobsMarkRing({ ...AT_REST, kind: 'paused', progress: 0.5 })).toEqual({
      shape: 'none',
    });
  });

  it('rests as a full warning ring offline, whatever runs', () => {
    expect(jobsMarkRing({ ...AT_REST, kind: 'offline', indicator: 'ring', progress: 0.3 })).toEqual(
      { shape: 'fill', tone: 'warning', fraction: 1 }
    );
  });

  it('rests as a full error ring for a stopped job or a source refusing sign-in', () => {
    const error = { shape: 'fill', tone: 'error', fraction: 1 };
    expect(jobsMarkRing({ ...AT_REST, kind: 'failed' })).toEqual(error);
    expect(jobsMarkRing({ ...AT_REST, kind: 'failed', indicator: 'ring' })).toEqual(error);
    expect(jobsMarkRing({ ...AT_REST, kind: 'idle', signInRefused: true })).toEqual(error);
    expect(
      jobsMarkRing({ ...AT_REST, kind: 'running', progress: 0.4, signInRefused: true })
    ).toEqual(error);
  });

  vaultIt('keeps offline ahead of a refused sign-in', () => {
    expect(jobsMarkRing({ ...AT_REST, kind: 'offline', signInRefused: true })).toEqual({
      shape: 'fill',
      tone: 'warning',
      fraction: 1,
    });
  });
});

describe('markProgress', () => {
  const SYNCING = { state: SyncState.Syncing, completed: 3, total: 12 };

  it('reads the running job by what it has done of what it set out to do', () => {
    expect(
      markProgress([job('detection', { state: FfiJobState.Running, done: 40, total: 200 })], null)
    ).toBe(0.2);
    expect(
      markProgress([job('cutover', { state: FfiJobState.Running, done: 3, total: 4 })], null)
    ).toBe(0.75);
  });

  it('averages the running jobs, and knows no length when one of them has none', () => {
    expect(
      markProgress(
        [
          job('detection', { state: FfiJobState.Running, done: 20, total: 100 }),
          job('cutover', { state: FfiJobState.Running, done: 3, total: 5 }),
        ],
        null
      )
    ).toBeCloseTo(0.4);
    expect(
      markProgress(
        [
          job('detection', { state: FfiJobState.Running, done: 20, total: 100 }),
          job('cutover', { state: FfiJobState.Running }),
        ],
        null
      )
    ).toBeNull();
  });

  it('reads a sync with no job running by its steps, and none before the first is counted', () => {
    expect(markProgress([job('detection')], SYNCING)).toBe(0.25);
    expect(markProgress([], { ...SYNCING, completed: 0, total: 0 })).toBeNull();
    expect(markProgress([], { ...SYNCING, state: SyncState.Idle })).toBeNull();
    expect(markProgress([], null)).toBeNull();
  });

  vaultIt('keeps the share between none and all', () => {
    expect(
      markProgress([job('detection', { state: FfiJobState.Running, done: 140, total: 100 })], null)
    ).toBe(1);
    expect(markProgress([], { ...SYNCING, completed: 14 })).toBe(1);
  });
});
