import { FfiHoldCause, FfiSourceKind } from 'veloqrs';
import {
  jobsMarkRing,
  summariseBackgroundJobs,
  type BackgroundJobsContext,
} from '@/features/settings/lib/backgroundJobsSummary';
import type { BackgroundJob } from '@/features/settings/hooks/useBackgroundJobs';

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

const QUIET: BackgroundJobsContext = { offline: false, paused: null, refreshing: false };

const failedRun = {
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
      summariseBackgroundJobs([job('detection'), job('streamBackfill', { state: 'complete' })])
    ).toEqual({ kind: 'idle', count: 0 });
  });

  vaultIt('counts the running jobs', () => {
    expect(
      summariseBackgroundJobs([
        job('detection', { state: 'running' }),
        job('cutover', { state: 'running' }),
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
    expect(summariseBackgroundJobs([job('detection', { state: 'failed' })])).toEqual({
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
        job('elevationBackfill', { state: 'waiting', resumesAt: 9000 }),
        job('streamBackfill', {
          state: 'waiting',
          held: { until: 5000, cause: FfiHoldCause.Budget },
        }),
      ])
    ).toEqual({ kind: 'waiting', count: 2, until: 5000 });
    expect(summariseBackgroundJobs([job('streamBackfill', { state: 'waiting' })])).toEqual({
      kind: 'waiting',
      count: 1,
      until: null,
    });
  });

  vaultIt('ranks running above failed above waiting above idle', () => {
    const failed = job('detection', { lastRun: failedRun });
    const waiting = job('streamBackfill', { state: 'waiting' });
    const running = job('cutover', { state: 'running' });
    expect(summariseBackgroundJobs([waiting, failed, running]).kind).toBe('running');
    expect(summariseBackgroundJobs([waiting, failed]).kind).toBe('failed');
    expect(summariseBackgroundJobs([waiting]).kind).toBe('waiting');
  });

  it('shows offline ahead of a running job, since the network is down whatever runs', () => {
    expect(
      summariseBackgroundJobs([job('detection', { state: 'running' })], { ...QUIET, offline: true })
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
    const running = job('cutover', { state: 'running' });
    const failed = job('detection', { lastRun: failedRun });
    const waiting = job('streamBackfill', { state: 'waiting' });
    const paused = { until: 7000, source: FfiSourceKind.Intervals };
    const kindOf = (jobs: BackgroundJob[], context: Partial<BackgroundJobsContext>) =>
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

describe('jobsMarkRing', () => {
  it('turns the ring for a sync past the grace, and for one past the notice threshold', () => {
    expect(jobsMarkRing('idle', 'ring')).toBe(true);
    expect(jobsMarkRing('waiting', 'notice')).toBe(true);
    expect(jobsMarkRing('failed', 'ring')).toBe(true);
  });

  it('draws no ring with no sync running past the grace', () => {
    expect(jobsMarkRing('idle', 'none')).toBe(false);
    expect(jobsMarkRing('failed', 'none')).toBe(false);
  });

  vaultIt('draws no ring while a job runs, since its spinner already turns', () => {
    expect(jobsMarkRing('running', 'ring')).toBe(false);
    expect(jobsMarkRing('running', 'notice')).toBe(false);
  });
});
