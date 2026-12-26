import { FfiJobState, type FfiJobRow, type FfiSourceKind } from 'veloqrs';

import type { SyncIndicator } from '@/shared/ui/syncPillVisible';

export type BackgroundJobsSummary =
  | { kind: 'offline' }
  | { kind: 'running'; count: number }
  | { kind: 'failed'; count: number }
  | { kind: 'paused'; until: number; source: FfiSourceKind | null }
  | { kind: 'refreshing' }
  | { kind: 'idle'; waiting: number };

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

/**
 * Whether a job rests with work still to do: waiting, held or paused, or work
 * owed. The athlete's own stop is not a failure, so it is counted here and not
 * in the failed count.
 */
function leavesWork(row: FfiJobRow): boolean {
  return (
    row.state === FfiJobState.Waiting ||
    row.state === FfiJobState.Held ||
    row.state === FfiJobState.Paused ||
    row.owed > 0
  );
}

/**
 * The one state the jobs mark shows, so the athlete need not open the jobs
 * screen to learn whether anything is running. The order is offline, running,
 * failed (a job that needs the athlete), paused, refreshing, then idle. Offline comes first because no job or
 * sync reaches the engine without a network. A refresh with no job behind it
 * comes last of the held states, so its ring never hides a failure.
 *
 * A job waiting on its own resume (a day's share, a server's request, the
 * shared pool, another job, the next launch) is not on the mark: the athlete
 * cannot act on it, and it shows in the list under its group.
 */
export function summariseBackgroundJobs(
  rows: readonly FfiJobRow[],
  context: BackgroundJobsContext = NO_CONTEXT
): BackgroundJobsSummary {
  if (context.offline) return { kind: 'offline' };

  const failed = rows.filter((row) => row.needs !== undefined);
  // A quiet job stays off the mark unless it needs the athlete.
  const loud = rows.filter((row) => !row.quiet);
  const running = loud.filter((row) => row.state === FfiJobState.Running);
  if (running.length > 0) return { kind: 'running', count: running.length };

  if (failed.length > 0) return { kind: 'failed', count: failed.length };

  if (context.paused !== null) {
    return { kind: 'paused', until: context.paused.until, source: context.paused.source };
  }

  if (context.refreshing) return { kind: 'refreshing' };
  return { kind: 'idle', waiting: loud.filter(leavesWork).length };
}

/** What the ring on the jobs mark says: work going on, a warning, or an error. */
export type MarkRingTone = 'progress' | 'warning' | 'error';

/**
 * The ring around the jobs mark: absent, turning for work in progress, or a
 * whole circle in a state's colour.
 */
export type JobsMarkRing =
  | { shape: 'none' }
  | { shape: 'spin'; tone: 'progress' }
  | { shape: 'fill'; tone: MarkRingTone; fraction: number };

interface JobsMarkRingInput {
  kind: BackgroundJobsSummary['kind'];
  /** What the running sync earns by how long it has run. */
  indicator: SyncIndicator;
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
 * work turns the ring for as long as it runs, whether or not its length is
 * known, and a stopped job takes the error ring once nothing runs. A sync
 * draws its ring only past its grace, so a quick refresh draws nothing.
 */
export function jobsMarkRing(input: JobsMarkRingInput): JobsMarkRing {
  const { kind, indicator, signInRefused } = input;
  if (kind === 'offline') return { shape: 'fill', tone: 'warning', fraction: 1 };
  if (signInRefused) return { shape: 'fill', tone: 'error', fraction: 1 };
  if (kind === 'running' || (kind !== 'failed' && indicator !== 'none')) {
    return { shape: 'spin', tone: 'progress' };
  }
  if (kind === 'failed') return { shape: 'fill', tone: 'error', fraction: 1 };
  return NO_RING;
}
