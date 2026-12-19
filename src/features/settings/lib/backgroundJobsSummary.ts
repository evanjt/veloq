import type { FfiSourceKind } from 'veloqrs';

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

/**
 * Whether the jobs mark turns its ring for the running sync. The ring is the
 * whole answer to a refresh that has passed the grace, and it keeps turning
 * while a longer sync also shows its notice. A running job already turns the
 * mark's spinner, so it draws no second ring.
 */
export function jobsMarkRing(
  kind: BackgroundJobsSummary['kind'],
  indicator: SyncIndicator
): boolean {
  return kind !== 'running' && indicator !== 'none';
}
