import { SyncState, type FfiSourceKind } from 'veloqrs';

import type { SyncIndicator } from '@/shared/ui/syncPillVisible';

import type { BackgroundJob } from '../hooks/useBackgroundJobs';

export type BackgroundJobsSummary =
  | { kind: 'offline' }
  | { kind: 'running'; count: number }
  | { kind: 'failed'; count: number }
  | { kind: 'paused'; until: number; source: FfiSourceKind | null }
  | { kind: 'waiting'; count: number; until: number | null }
  | { kind: 'refreshing' }
  | { kind: 'idle'; count: 0 };

/** The state the mark reads beyond the job list. */
export interface BackgroundJobsContext {
  /** Whether the device is offline, as the offline indicator draws it. */
  offline: boolean;
  /** The sync the engine has paused and when it resumes, or null while none is paused. */
  paused: { until: number; source: FfiSourceKind | null } | null;
  /** Whether a sync runs past its grace period, so the mark's ring turns. */
  refreshing: boolean;
}

const NO_CONTEXT: BackgroundJobsContext = { offline: false, paused: null, refreshing: false };

/** Whether a job's last run ended early, or the job is stopped now. */
function stoppedEarly(job: BackgroundJob): boolean {
  return (
    job.state === 'failed' ||
    job.lastRun?.outcome === 'failed' ||
    job.lastRun?.outcome === 'stopped'
  );
}

/** A job the engine holds back and resumes by itself. */
function isWaiting(job: BackgroundJob): boolean {
  return job.state === 'waiting' || job.held !== null;
}

/**
 * The one state the jobs mark shows, so the athlete need not open the jobs
 * screen to learn whether anything is running. The order is offline, running,
 * failed, paused, waiting, refreshing, then idle. Offline comes first because
 * no job or sync reaches the engine without a network. A refresh with no job
 * behind it comes last of the held states, so its ring never hides a failure
 * or a wait.
 */
export function summariseBackgroundJobs(
  jobs: readonly BackgroundJob[],
  context: BackgroundJobsContext = NO_CONTEXT
): BackgroundJobsSummary {
  if (context.offline) return { kind: 'offline' };

  const running = jobs.filter((job) => job.state === 'running');
  if (running.length > 0) return { kind: 'running', count: running.length };

  const failed = jobs.filter(stoppedEarly);
  if (failed.length > 0) return { kind: 'failed', count: failed.length };

  if (context.paused !== null) {
    return { kind: 'paused', until: context.paused.until, source: context.paused.source };
  }

  const waiting = jobs.filter(isWaiting);
  if (waiting.length > 0) {
    const times = waiting
      .map((job) => job.held?.until ?? job.resumesAt)
      .filter((time): time is number => time !== null);
    return {
      kind: 'waiting',
      count: waiting.length,
      until: times.length > 0 ? Math.min(...times) : null,
    };
  }

  if (context.refreshing) return { kind: 'refreshing' };
  return { kind: 'idle', count: 0 };
}

/** What the ring on the jobs mark says: work going on, a warning, or an error. */
export type MarkRingTone = 'progress' | 'warning' | 'error';

/**
 * The ring around the jobs mark: absent, turning for work whose length is not
 * known, or filled to a share of the circle.
 */
export type JobsMarkRing =
  | { shape: 'none' }
  | { shape: 'spin'; tone: 'progress' }
  | { shape: 'fill'; tone: MarkRingTone; fraction: number };

export interface JobsMarkRingInput {
  kind: BackgroundJobsSummary['kind'];
  /** What the running sync earns by how long it has run. */
  indicator: SyncIndicator;
  /** The share of the running work done, 0 to 1, or null when its length is not known. */
  progress: number | null;
  /** Whether a connected source refused its sign-in on its last run. */
  signInRefused: boolean;
}

const NO_RING: JobsMarkRing = { shape: 'none' };

/**
 * The ring the jobs mark draws, the one place routine work shows, since
 * nothing folds out for it. A state that needs the athlete rests as a full
 * ring in its colour once its notice has folded: offline in the warning
 * colour, then a source refusing sign-in in the error colour, ahead of any
 * work, since no sync gets through until the athlete signs in again. Running
 * work fills the ring by its share done, or turns it when its length is not
 * known, and a stopped job takes the error ring once nothing runs. A sync
 * draws its ring only past its grace, so a quick refresh draws nothing.
 */
export function jobsMarkRing(input: JobsMarkRingInput): JobsMarkRing {
  const { kind, indicator, progress, signInRefused } = input;
  if (kind === 'offline') return { shape: 'fill', tone: 'warning', fraction: 1 };
  if (signInRefused) return { shape: 'fill', tone: 'error', fraction: 1 };
  if (kind === 'running' || (kind !== 'failed' && indicator !== 'none')) {
    return progress === null
      ? { shape: 'spin', tone: 'progress' }
      : { shape: 'fill', tone: 'progress', fraction: progress };
  }
  if (kind === 'failed') return { shape: 'fill', tone: 'error', fraction: 1 };
  return NO_RING;
}

/** The share a sync's status reports, as far as `markProgress` reads it. */
interface SyncShare {
  state: SyncState;
  completed: number;
  total: number;
}

function share(done: number, of: number): number {
  return Math.min(1, Math.max(0, done / of));
}

/** The share one running job reports, or null when it does not know its length. */
function jobShare(job: BackgroundJob): number | null {
  if (job.percent !== null) return share(job.percent, 100);
  if (job.total > 0) return share(job.completed, job.total);
  return null;
}

/**
 * The share of the running work done, for the mark's ring: the mean over the
 * running jobs when every one knows its length, or with none running, the
 * sync's steps done. Null when the work's length is not known.
 */
export function markProgress(
  jobs: readonly BackgroundJob[],
  sync: SyncShare | null
): number | null {
  const running = jobs.filter((job) => job.state === 'running');
  if (running.length > 0) {
    const shares = running.map(jobShare);
    if (shares.some((value) => value === null)) return null;
    return (shares as number[]).reduce((sum, value) => sum + value, 0) / shares.length;
  }
  if (sync?.state === SyncState.Syncing && sync.total > 0) {
    return share(sync.completed, sync.total);
  }
  return null;
}
