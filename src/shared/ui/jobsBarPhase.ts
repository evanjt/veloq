/**
 * The phase of the jobs bar: the rounded bar a tap on the jobs mark grows
 * leftward, holding one short line. It stays open for a hold untouched and
 * folds back by itself; a close, from the cross or from a tap outside, folds
 * it at once.
 */

import { motionPairs } from '@/theme';

/** How long the bar stays open once grown, untouched. */
export const JOBS_BAR_HOLD_MS = 5000;

export type JobsBarPhase = 'opening' | 'open' | 'closing' | 'closed';

export interface JobsBarRun {
  openedAt: number;
  /** When the athlete closed it, or null while it is open or folding by itself. */
  closedAt: number | null;
}

function durations(reduceMotion: boolean): { grow: number; fold: number } {
  const { enter, exit, reduced } = motionPairs.notice;
  return reduceMotion ? { grow: reduced, fold: reduced } : { grow: enter, fold: exit };
}

export function openJobsBar(nowMs: number): JobsBarRun {
  return { openedAt: nowMs, closedAt: null };
}

/** Folds the bar at once. A bar already closed by the athlete keeps its first close. */
export function closeJobsBar(run: JobsBarRun, nowMs: number): JobsBarRun {
  return run.closedAt === null ? { ...run, closedAt: nowMs } : run;
}

export function jobsBarPhase(run: JobsBarRun, nowMs: number, reduceMotion: boolean): JobsBarPhase {
  const { grow, fold } = durations(reduceMotion);
  if (run.closedAt !== null) return nowMs - run.closedAt < fold ? 'closing' : 'closed';
  const elapsed = nowMs - run.openedAt;
  if (elapsed < grow) return 'opening';
  if (elapsed < grow + JOBS_BAR_HOLD_MS) return 'open';
  return elapsed < grow + JOBS_BAR_HOLD_MS + fold ? 'closing' : 'closed';
}

/** The next moment after `nowMs` the phase changes, or null once closed. */
export function jobsBarNextChange(
  run: JobsBarRun,
  nowMs: number,
  reduceMotion: boolean
): number | null {
  const { grow, fold } = durations(reduceMotion);
  const changes =
    run.closedAt !== null
      ? [run.closedAt + fold]
      : [
          run.openedAt + grow,
          run.openedAt + grow + JOBS_BAR_HOLD_MS,
          run.openedAt + grow + JOBS_BAR_HOLD_MS + fold,
        ];
  return changes.find((at) => at > nowMs) ?? null;
}
