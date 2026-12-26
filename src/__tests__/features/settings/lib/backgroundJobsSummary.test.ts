import {
  FfiJobGroup,
  FfiJobPlace,
  FfiJobNeeds,
  FfiJobState,
  FfiJobWait,
  FfiSourceKind,
  type FfiJobRow,
  type FfiJobRun,
} from 'veloqrs';
import {
  jobsMarkRing,
  summariseBackgroundJobs,
  type BackgroundJobsContext,
} from '@/features/settings/lib/backgroundJobsSummary';

function placeOfState(state: FfiJobState): FfiJobPlace {
  if (state === FfiJobState.Failed) return FfiJobPlace.NeedsYou;
  if (state === FfiJobState.Running) return FfiJobPlace.Running;
  if (state === FfiJobState.Waiting) return FfiJobPlace.Waiting;
  return FfiJobPlace.Resting;
}

function job(token: string, over: Partial<FfiJobRow> = {}): FfiJobRow {
  return {
    job: token,
    units: {},
    group: FfiJobGroup.SyncAndDownloads,
    state: FfiJobState.Idle,
    place: placeOfState(over.state ?? FfiJobState.Idle),
    done: 0,
    total: 0,
    owed: 0,
    waitsOn: new FfiJobWait.None(),
    controls: [],
    notStoppable: false,
    quiet: false,
    failedActivities: 0,
    failedDestinations: [],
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
  it('reports a job that needs the athlete, and not a run they stopped', () => {
    expect(
      summariseBackgroundJobs([
        job('detection', { state: FfiJobState.Failed, needs: FfiJobNeeds.Failed }),
        job('cutover'),
      ])
    ).toEqual({ kind: 'failed', count: 1 });
    expect(
      summariseBackgroundJobs([
        job('garminPull', { state: FfiJobState.Held, needs: FfiJobNeeds.NewGarminKey }),
      ])
    ).toEqual({ kind: 'failed', count: 1 });
    expect(
      summariseBackgroundJobs([job('gpxExport', { lastRun: { ...failedRun, outcome: 'stopped' } })])
    ).toEqual({ kind: 'idle', waiting: 0 });
  });

  it('keeps a quiet job off the mark unless it needs the athlete', () => {
    expect(
      summariseBackgroundJobs([job('originalFiles', { quiet: true, state: FfiJobState.Running })])
    ).toEqual({ kind: 'idle', waiting: 0 });
    expect(
      summariseBackgroundJobs([
        job('originalFiles', { quiet: true, state: FfiJobState.Waiting, owed: 556 }),
      ])
    ).toEqual({ kind: 'idle', waiting: 0 });
    expect(
      summariseBackgroundJobs([
        job('originalFiles', {
          quiet: true,
          state: FfiJobState.Failed,
          needs: FfiJobNeeds.Failed,
          owed: 556,
        }),
      ])
    ).toEqual({ kind: 'failed', count: 1 });
  });

  it('counts the jobs that wait or owe work on an idle mark', () => {
    expect(
      summariseBackgroundJobs([
        job('trackDownload', { state: FfiJobState.Waiting }),
        job('elevationBackfill', { state: FfiJobState.Paused, owed: 4 }),
        job('cutover'),
      ])
    ).toEqual({ kind: 'idle', waiting: 2 });
    expect(summariseBackgroundJobs([job('detection', { owed: 3 })])).toEqual({
      kind: 'idle',
      waiting: 1,
    });
  });

  it('does not call a finished run with some to retry a failure', () => {
    expect(
      summariseBackgroundJobs([
        job('elevationBackfill', { lastRun: { ...failedRun, outcome: 'partial' } }),
      ])
    ).toEqual({ kind: 'idle', waiting: 0 });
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
    expect(summariseBackgroundJobs([], QUIET)).toEqual({ kind: 'idle', waiting: 0 });
    expect(summariseBackgroundJobs([job('detection')], QUIET)).toEqual({
      kind: 'idle',
      waiting: 0,
    });
    expect(summariseBackgroundJobs([], { ...QUIET, refreshing: true }).kind).not.toBe('idle');
  });

  it('holds no mark for a wait the athlete cannot act on, whatever it waits for', () => {
    const tomorrow = 86_400_000;
    const waits = [
      new FfiJobWait.DailyShare(),
      new FfiJobWait.Upstream(),
      new FfiJobWait.SharedPool(),
      new FfiJobWait.Network(),
      new FfiJobWait.AnotherJob({ job: 'detection' }),
      new FfiJobWait.NextLaunch(),
      new FfiJobWait.NextTrigger(),
    ];
    for (const waitsOn of waits) {
      expect(
        summariseBackgroundJobs([
          job('streamBackfill', { state: FfiJobState.Waiting, waitsOn, untilMs: tomorrow }),
        ])
      ).toEqual({ kind: 'idle', waiting: 1 });
    }
  });

  it('keeps a failure on the mark when a wait rests beside it', () => {
    expect(
      summariseBackgroundJobs([
        job('streamBackfill', {
          state: FfiJobState.Waiting,
          waitsOn: new FfiJobWait.DailyShare(),
          untilMs: 86_400_000,
        }),
        job('detection', { state: FfiJobState.Failed, needs: FfiJobNeeds.Failed }),
      ])
    ).toEqual({ kind: 'failed', count: 1 });
  });
});

/**
 * Scenario: the jobs mark is the one place routine work shows, since nothing
 * folds out for it, and a state that needs the athlete rests on it after its
 * notice has folded.
 *
 * Expected behaviour: the ring turns for as long as work runs, and is absent when nothing runs. Offline
 * rests as a full warning ring, and a stopped job or a source refusing sign-in
 * as a full error ring.
 */
describe('jobsMarkRing', () => {
  const AT_REST = {
    indicator: 'none',
    signInRefused: false,
  } as const;

  it('turns for running work, whether or not its length is known', () => {
    const spin = { shape: 'spin', tone: 'progress' };
    expect(jobsMarkRing({ ...AT_REST, kind: 'running' })).toEqual(spin);
    expect(jobsMarkRing({ ...AT_REST, kind: 'refreshing', indicator: 'ring' })).toEqual(spin);
    expect(jobsMarkRing({ ...AT_REST, kind: 'idle', indicator: 'ring' })).toEqual(spin);
    expect(jobsMarkRing({ ...AT_REST, kind: 'idle', indicator: 'notice' })).toEqual(spin);
  });

  it('draws no ring when nothing runs and nothing needs the athlete', () => {
    expect(jobsMarkRing({ ...AT_REST, kind: 'idle' })).toEqual({ shape: 'none' });
    expect(jobsMarkRing({ ...AT_REST, kind: 'paused' })).toEqual({ shape: 'none' });
  });

  it('rests as a full warning ring offline, whatever runs', () => {
    expect(jobsMarkRing({ ...AT_REST, kind: 'offline', indicator: 'ring' })).toEqual({
      shape: 'fill',
      tone: 'warning',
      fraction: 1,
    });
  });

  it('rests as a full error ring for a stopped job or a source refusing sign-in', () => {
    const error = { shape: 'fill', tone: 'error', fraction: 1 };
    expect(jobsMarkRing({ ...AT_REST, kind: 'failed' })).toEqual(error);
    expect(jobsMarkRing({ ...AT_REST, kind: 'failed', indicator: 'ring' })).toEqual(error);
    expect(jobsMarkRing({ ...AT_REST, kind: 'idle', signInRefused: true })).toEqual(error);
    expect(jobsMarkRing({ ...AT_REST, kind: 'running', signInRefused: true })).toEqual(error);
  });
});
