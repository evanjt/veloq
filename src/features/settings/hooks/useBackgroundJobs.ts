/**
 * The app's standing answer to what it is doing right now.
 *
 * Four long-running jobs report through different mechanisms, and each one had
 * only its own scattered surface. This composes them into one list so a screen
 * can render every job always, resting state included, rather than a row that
 * appears only while its job happens to hold the process.
 *
 * Sync is not one of them. A resting row is only honest if it says what is
 * waiting, and each of the four below counts something it owes: activities
 * never looked at, tracks yet to fetch, one rebuild outstanding, series yet to
 * download. Sync is
 * scheduled rather than owed, so it had no count to rest on and its row said
 * "Not running" whatever the state of the library.
 *
 * A job that has never run in this process reads as idle. That is honest: the
 * phases the engine keeps are process-global and start at idle on every launch,
 * so a resting row reports the work waiting rather than a run that is over.
 */

import { settings } from 'veloqrs';
import { useEffect, useMemo, useState } from 'react';

import { followRoutesStatus, readRoutesStatus } from '@/shared/native/routesStatusPoll';
import { useEngineRead } from '@/shared/native/useEngineSubscription';
import { useSyncState } from '@/shared/native/useSyncStatus';
import type { FfiHoldCause, FfiJobRunEntry, FfiRunningJob, RoutesStatus } from 'veloqrs';
import type { DailyLimit } from '../lib/dailyLimitLines';

export type BackgroundJobId =
  'detection' | 'elevationBackfill' | 'cutover' | 'streamBackfill' | 'passRecount';

/**
 * `partial` and `paused` are the elevation backfill's own terminal states: a
 * pass that finished but left activities a later run retries, and one the
 * athlete stopped until the app is next opened. No other job can reach them.
 * `waiting` is a backfill the request budget or intervals.icu holds, which the
 * engine resumes on its own.
 */
export type BackgroundJobState =
  'idle' | 'running' | 'complete' | 'partial' | 'failed' | 'paused' | 'waiting';

export interface BackgroundJob {
  id: BackgroundJobId;
  state: BackgroundJobState;
  /** Items the reported run has finished, 0 when the job counts nothing. */
  completed: number;
  /** Items the reported run started with, 0 when the length is unknown. */
  total: number;
  /** Overall percent 0-100, or null when the job does not report one. */
  percent: number | null;
  /** Work still waiting while idle, null when it cannot be counted. */
  remaining: number | null;
  /** The running job's phase token, null when it names no phases. */
  phase: string | null;
  /** When a waiting job resumes, epoch milliseconds, null otherwise. */
  resumesAt: number | null;
  /**
   * While intervals.icu's Retry-After or this install's request budget holds
   * the downloads, when they may be asked again (epoch milliseconds) and who
   * asked for the wait. Null when nothing holds them or the job is not a download.
   */
  held: { until: number; cause: FfiHoldCause } | null;
  /**
   * Whole days the stream download takes to draw what it owes at the daily
   * allowance, null when the queue fits in a day or the engine did not price it.
   * Only the stream download carries one.
   */
  pacedDays: number | null;
  /**
   * Tracks with a decided elevation out of the library at a staged cut, while
   * older activities are still joining. Only the cutover row carries one.
   */
  stagedHistory: { done: number; total: number } | null;
  /** The job's last finished run, null when it has never run on this install. */
  lastRun: BackgroundJobRun | null;
}

/** One finished run as the engine recorded it. */
export interface BackgroundJobRun {
  /** When the run finished, epoch milliseconds. */
  finishedAt: number;
  /** complete, partial, failed, paused, stopped or deferred. */
  outcome: string;
  handled: number;
  added: number;
  changed: number;
  retired: number;
  failed: number;
}

interface DetectionStatus {
  state: BackgroundJobState;
  completed: number;
  total: number;
  percent: number | null;
  /** What a run still owes while none is holding the slot. */
  awaiting: number | null;
  phase: string | null;
}

const DETECTION_IDLE: DetectionStatus = {
  state: 'idle',
  completed: 0,
  total: 0,
  percent: null,
  awaiting: null,
  phase: null,
};

/**
 * This screen watches detection, it does not settle it.
 *
 * `pollSectionDetection` can take a finished run's result off the worker's
 * channel. This row used to poll on a one second timer, which took the
 * completion out from under the follower waiting on the same run, and the
 * rescan behind it reported no change on a run that had really finished.
 *
 * So the state is read from two things that consume nothing: the progress says
 * whether a run holds the slot now, and the outcome says how the last finished
 * one ended.
 */
function readDetection(
  previous: DetectionStatus,
  status: RoutesStatus | null,
  awaiting: number | null
): DetectionStatus {
  if (!status) return DETECTION_IDLE;
  const progress = status.detection;
  if (!progress) {
    const outcome = status.detectionOutcome;
    if (outcome === 'error') return { ...DETECTION_IDLE, state: 'failed', awaiting };
    // A finished run keeps whatever the last read saw, so the row does not
    // snap back to zero the instant it settles.
    const settled: BackgroundJobState = outcome === 'complete' ? 'complete' : 'idle';
    return previous.state === settled && previous.phase === null && previous.awaiting === awaiting
      ? previous
      : { ...previous, state: settled, phase: null, awaiting };
  }
  return {
    state: 'running',
    completed: progress.completed,
    total: progress.total,
    percent: progress.percent,
    // A run in flight is not also waiting, and the row already says it is
    // running, so the count is what a resting row rests on and nothing else.
    awaiting: null,
    phase: progress.phase,
  };
}

/**
 * The library at a staged cut: tracks with a decided elevation out of all the
 * tracks the download can ask about, and the whole days the rest take on the
 * daily share (absent when they fit in one day).
 */
interface StagedHistory {
  done: number;
  total: number;
  daysToFinish?: number;
}

/** The parts of the engine's background jobs screen read this hook uses. */
interface BackgroundJobsData {
  runs: (BackgroundJobRun & { job: string })[];
  running?: FfiRunningJob[];
  history?: FfiJobRunEntry[];
  detectionAwaiting?: number;
  cutoverOwed: boolean;
  passRecountRunning?: boolean;
  stagedHistory?: StagedHistory;
  streamDaysToFinish?: number;
  downloadsHeldUntilMs?: number;
  downloadsHeldCause?: FfiHoldCause;
  dailyLimit?: { used: number; perDay: number; resetsAtMs: number };
}

/**
 * What the engine's background jobs screen read says: each job's last run, the
 * activities detection has never seen, and whether a cutover is owed.
 *
 * It is a `COUNT` and a table read under the engine's connection, so it is
 * taken on the channels that move it and never on the progress tick: a run
 * settling, activities landing and a cutover finishing are all announced, and
 * so is each move of the day's request count, which the governor spends without
 * storing anything. The cutover's phase is a process-global static that starts at idle, so the owed
 * rebuild comes from the durable token behind this read, and a relaunch with a
 * re-cut still owed is not reported as nothing to do. Undefined means the
 * engine could not answer, which a count must not read as nothing left to do.
 */
function useBackgroundJobsData(): BackgroundJobsData | undefined {
  // A sync starting or settling moves what is running and what the history holds, and it announces
  // on no channel this read listens to, so its state is a key.
  const syncState = useSyncState();
  const readEngine = useEngineRead(
    [
      'activities',
      'detectionApplied',
      'backfillPhase',
      'streamBackfillPhase',
      'cutoverSettled',
      'requestBudgetChanged',
    ],
    [syncState]
  );
  return useMemo(
    () =>
      readEngine(() => {
        try {
          return settings.getBackgroundJobsData();
        } catch {
          // empty-on-error: undefined is "could not answer", which the rows read as unknown and
          // never as nothing left to do.
          return undefined;
        }
      }),
    [readEngine]
  );
}

/**
 * A fetch pass's engine phase as a job state. The request budget or a refusal
 * holds a `waiting` pass, and the engine resumes it on its own. Only a pass
 * the athlete can pause reads `paused`, so for the rest that phase is idle.
 */
function phaseState(phase: string, pausable: boolean): BackgroundJobState {
  switch (phase) {
    case 'fetching':
      return 'running';
    case 'complete':
      return 'complete';
    case 'partial':
      return 'partial';
    case 'waiting':
      return 'waiting';
    case 'failed':
      return 'failed';
    case 'paused':
      return pausable ? 'paused' : 'idle';
    default:
      return 'idle';
  }
}

function cutoverState(phase: string, running: boolean): BackgroundJobState {
  if (running) return 'running';
  if (phase === 'complete') return 'complete';
  // A failure after the apply left the new sections in place, but the run
  // still did not finish and is still owed.
  if (phase === 'failed' || phase === 'failed_after_apply') return 'failed';
  return 'idle';
}

/**
 * What the backfill has drawn of today's allowance and when the count resets,
 * from the governor. Null while the engine cannot answer or reports no cap.
 */
export function useDailyLimit(): DailyLimit | null {
  return useBackgroundJobsData()?.dailyLimit ?? null;
}

const NO_RUNNING: FfiRunningJob[] = [];
const NO_HISTORY: FfiJobRunEntry[] = [];

/** Every run in flight now, sync included, and the newest past runs, newest first. */
export function useBackgroundJobsActivity(): {
  running: readonly FfiRunningJob[];
  history: readonly FfiJobRunEntry[];
} {
  const data = useBackgroundJobsData();
  const running = data?.running ?? NO_RUNNING;
  const history = data?.history ?? NO_HISTORY;
  return useMemo(() => ({ running, history }), [running, history]);
}

/** The staged cut's history still joining, or null once the counts are written. */
export function useStagedHistory(): StagedHistory | null {
  return useBackgroundJobsData()?.stagedHistory ?? null;
}

/** Every job from one shared routes status read. */
export function useBackgroundJobs(): BackgroundJob[] {
  const data = useBackgroundJobsData();
  const awaiting = data ? (data.detectionAwaiting ?? null) : null;
  const [status, setStatus] = useState(readRoutesStatus);
  const [detection, setDetection] = useState<DetectionStatus>(() =>
    readDetection(DETECTION_IDLE, status, awaiting)
  );

  useEffect(
    () =>
      followRoutesStatus((next) => {
        setStatus(next);
        setDetection((previous) => readDetection(previous, next, awaiting));
      }),
    [awaiting]
  );

  return jobsFromStatus(status, detection, data);
}

function jobsFromStatus(
  status: RoutesStatus | null,
  detection: DetectionStatus,
  data: BackgroundJobsData | undefined
): BackgroundJob[] {
  // One unit of work, so the count is one or zero.
  const cutoverPending = data ? (data.cutoverOwed ? 1 : 0) : null;
  const lastRun = (id: BackgroundJobId): BackgroundJobRun | null => {
    const found = data?.runs.find((candidate) => candidate.job === id);
    return found
      ? {
          finishedAt: found.finishedAt,
          outcome: found.outcome,
          handled: found.handled,
          added: found.added,
          changed: found.changed,
          retired: found.retired,
          failed: found.failed,
        }
      : null;
  };
  const held =
    data?.downloadsHeldUntilMs !== undefined && data.downloadsHeldCause !== undefined
      ? { until: data.downloadsHeldUntilMs, cause: data.downloadsHeldCause }
      : null;
  const elevation = status?.elevation;
  const cutover = status?.cutover;
  const stream = status?.stream;
  return [
    {
      id: 'detection',
      state: detection.state,
      completed: detection.completed,
      total: detection.total,
      percent: detection.percent,
      remaining: detection.awaiting,
      phase: detection.phase,
      resumesAt: null,
      held: null,
      pacedDays: null,
      stagedHistory: null,
      lastRun: lastRun('detection'),
    },
    {
      id: 'elevationBackfill',
      state: phaseState(elevation?.phase ?? 'idle', true),
      completed: elevation?.completed ?? 0,
      total: elevation?.total ?? 0,
      percent: null,
      remaining: status?.elevationRemaining ?? null,
      phase: null,
      resumesAt: elevation?.resumesAt ?? null,
      held,
      pacedDays: null,
      stagedHistory: null,
      lastRun: lastRun('elevationBackfill'),
    },
    {
      id: 'cutover',
      state: cutoverState(cutover?.phase ?? 'idle', cutover?.running ?? false),
      completed: 0,
      total: 0,
      percent: null,
      remaining: cutover?.running ? null : cutoverPending,
      phase: cutover?.running ? cutover.phase : null,
      resumesAt: null,
      held: null,
      pacedDays: null,
      stagedHistory: data?.stagedHistory ?? null,
      lastRun: lastRun('cutover'),
    },
    {
      id: 'streamBackfill',
      state: phaseState(stream?.phase ?? 'idle', false),
      completed: stream?.completed ?? 0,
      total: stream?.total ?? 0,
      percent: null,
      remaining: status?.streamRemaining ?? null,
      phase: null,
      resumesAt: stream?.resumesAt ?? null,
      held,
      pacedDays: data?.streamDaysToFinish ?? null,
      stagedHistory: null,
      lastRun: lastRun('streamBackfill'),
    },
    {
      // The recount runs once after an upgrade and owes nothing afterwards, so
      // it has no resting count: it shows while it runs and as its last run.
      id: 'passRecount',
      state: data?.passRecountRunning ? 'running' : 'idle',
      completed: 0,
      total: 0,
      percent: null,
      remaining: null,
      phase: null,
      resumesAt: null,
      held: null,
      pacedDays: null,
      stagedHistory: null,
      lastRun: lastRun('passRecount'),
    },
  ];
}
