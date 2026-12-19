/**
 * Whether the floating sync pill shows for a sync that is running.
 *
 * The pill is for work an athlete waits on, not for a routine check. A sync
 * stays quiet until it has run past the notice threshold. Every sync follows
 * this rule, whether it began at launch, on foreground or from a pull.
 */

import { SyncState } from 'veloqrs';

import { duration, motionPairs } from '@/theme';

/** How long a sync runs before the ring on the jobs mark turns. */
export const SYNC_PILL_GRACE_MS = duration.grace;

/**
 * How long a sync runs before it earns a line of its own. A routine refresh,
 * such as the one a move between tabs starts, ends well inside it. Either way
 * the sync folds nothing out: the ring on the jobs mark carries it.
 */
export const SYNC_NOTICE_THRESHOLD_MS = 8000;

interface PillStatus {
  state: SyncState;
  stepItemsDone?: number | undefined;
  stepItemsTotal?: number | undefined;
}

/** What a sync earns: nothing, the ring on the jobs mark, or a line as well. */
export type SyncIndicator = 'none' | 'ring' | 'notice';

/**
 * The indicator for a sync, by how long it has run. A step's item count does
 * not raise a notice sooner, since a short refresh reports counts too. Work
 * that needs the athlete raises one at once.
 */
export function syncIndicator(
  status: PillStatus | null,
  runningMs: number,
  needsAthlete = false
): SyncIndicator {
  if (needsAthlete) return 'notice';
  if (status?.state !== SyncState.Syncing) return 'none';
  if (runningMs >= SYNC_NOTICE_THRESHOLD_MS) return 'notice';
  return runningMs >= SYNC_PILL_GRACE_MS ? 'ring' : 'none';
}

export function syncPillVisible(status: PillStatus | null, runningMs: number): boolean {
  return syncIndicator(status, runningMs) === 'notice';
}

/**
 * The phase of a status notice: how far it has branched out of the jobs mark,
 * how long it stays open, and how it folds back into it.
 *
 * A notice folds out by itself only for a state that needs the athlete: the
 * device being offline, or a source refusing sign-in. Routine work, a long
 * sync and a paused one included, never folds out; the ring on the jobs mark
 * carries it. When each state began is passed in as `held`. Only one notice is
 * out at a time. A state that arrives while another is open waits for it to
 * fold, and a state that ends while its notice is open folds at once.
 */

export type NoticeKey = 'offline' | 'signIn' | 'job';

/** The order notices take their turn in when more than one state holds. */
export const NOTICE_ORDER: readonly NoticeKey[] = ['offline', 'signIn', 'job'];

/** How long a notice stays open once it has branched out: long enough to read one short line. */
export const NOTICE_HOLD_MS = 3000;

export type NoticePhase = 'branching' | 'open' | 'folding' | 'folded';

/** The moment each held state began, keyed by the state. Absent when not held. */
export type HeldNotices = Partial<Record<NoticeKey, number>>;

export interface NoticeRun {
  key: NoticeKey;
  /** When the held state began. A new episode of the same state has a new value. */
  since: number;
  /** When the notice starts branching: `since`, or the fold of the notice before it. */
  startedAt: number;
  /** When the state ended while the notice was out, or null while it holds. */
  endedAt: number | null;
}

export interface NoticeState {
  run: NoticeRun | null;
  /** The `since` of the last episode each state was shown for. */
  announced: Partial<Record<NoticeKey, number>>;
}

export const NO_NOTICE: NoticeState = { run: null, announced: {} };

function noticeDurations(reduceMotion: boolean): { branch: number; fold: number } {
  const { enter, exit, reduced } = motionPairs.notice;
  return reduceMotion ? { branch: reduced, fold: reduced } : { branch: enter, fold: exit };
}

/** The phase of a notice at a moment, by the time since it began branching or ended. */
export function noticePhase(run: NoticeRun, nowMs: number, reduceMotion: boolean): NoticePhase {
  const { branch, fold } = noticeDurations(reduceMotion);
  if (run.endedAt !== null) {
    return nowMs - run.endedAt < fold ? 'folding' : 'folded';
  }
  const elapsed = nowMs - run.startedAt;
  if (elapsed < branch) return 'branching';
  if (elapsed < branch + NOTICE_HOLD_MS) return 'open';
  if (elapsed < branch + NOTICE_HOLD_MS + fold) return 'folding';
  return 'folded';
}

/** The moment a notice finishes folding, from its branch or from the state ending. */
function noticeFoldedAt(run: NoticeRun, reduceMotion: boolean): number {
  const { branch, fold } = noticeDurations(reduceMotion);
  if (run.endedAt !== null) return run.endedAt + fold;
  return run.startedAt + branch + NOTICE_HOLD_MS + fold;
}

/**
 * The next moment after `nowMs` at which the notice's phase changes, or null
 * once it has folded, so a caller wakes only when there is something to draw.
 */
export function noticeNextChange(
  run: NoticeRun,
  nowMs: number,
  reduceMotion: boolean
): number | null {
  const { branch } = noticeDurations(reduceMotion);
  const foldedAt = noticeFoldedAt(run, reduceMotion);
  const changes =
    run.endedAt !== null
      ? [foldedAt]
      : [run.startedAt + branch, run.startedAt + branch + NOTICE_HOLD_MS, foldedAt];
  return changes.find((at) => at > nowMs) ?? null;
}

/**
 * Moves the notice state on to `nowMs`, given which states hold. A notice that
 * is still out is returned unchanged, except that it folds when its state has
 * ended. Once the notice out has folded, the first held state in `NOTICE_ORDER`
 * that has not been shown branches, from the moment the fold finished or from
 * its own start, whichever is later.
 */
export function advanceNotice(
  state: NoticeState,
  held: HeldNotices,
  nowMs: number,
  reduceMotion: boolean
): NoticeState {
  let { run } = state;
  const { announced } = state;

  if (
    run !== null &&
    run.endedAt === null &&
    held[run.key] !== run.since &&
    noticePhase(run, nowMs, reduceMotion) !== 'folded'
  ) {
    run = { ...run, endedAt: nowMs };
  }

  if (run !== null && noticePhase(run, nowMs, reduceMotion) !== 'folded') {
    return { run, announced };
  }

  const foldedAt = run === null ? 0 : noticeFoldedAt(run, reduceMotion);
  for (const key of NOTICE_ORDER) {
    const since = held[key];
    if (since === undefined || announced[key] === since) continue;
    return {
      run: { key, since, startedAt: Math.max(since, foldedAt), endedAt: null },
      announced: { ...announced, [key]: since },
    };
  }
  return { run, announced };
}
