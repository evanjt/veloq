/**
 * The app's standing answer to what it is doing right now: every job the
 * engine runs as one row, read from the engine's jobs list. The header mark,
 * its bar and the jobs page all read the rows from here, and none derives a
 * job's state in TypeScript.
 */

import { FfiJobState, settings, type FfiJobDetail, type FfiJobsListData } from 'veloqrs';
import { useIsFocused } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { useEngineRead } from '@/shared/native/useEngineSubscription';
import { useSyncState } from '@/shared/native/useSyncStatus';

import type { DailyLimit } from '../lib/dailyLimitLines';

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

/**
 * What the backfill has drawn of today's allowance and when the count resets,
 * from the governor. Null while the engine cannot answer or reports no cap.
 */
export function useDailyLimit(): DailyLimit | null {
  return useJobsList().dailyLimit ?? null;
}

const NO_LIST: FfiJobsListData = { rows: [], history: [] };

/**
 * Every job the engine runs as one row, the day's request share and the newest
 * past runs, from the one screen read. It is taken on the channels that move a
 * job's state, and on a one-second tick only while the screen is in front and
 * a job is running, so a count and a wait's time stay current without the read
 * running on every frame.
 */
export function useJobsList(): FfiJobsListData {
  const syncState = useSyncState();
  const focused = useIsFocused();
  const [tick, setTick] = useState(0);
  const readEngine = useEngineRead(
    [
      'activities',
      'detectionApplied',
      'backfillPhase',
      'streamBackfillPhase',
      'cutoverSettled',
      'requestBudgetChanged',
    ],
    [syncState, tick]
  );
  const data = useMemo(
    () =>
      readEngine(() => {
        try {
          return settings.getJobsListData() ?? NO_LIST;
        } catch {
          // empty-on-error: an unanswered read draws no rows rather than a wrong state.
          return NO_LIST;
        }
      }),
    [readEngine]
  );
  const anyRunning = data.rows.some((row) => row.state === FfiJobState.Running);
  useEffect(() => {
    if (!focused || !anyRunning) return undefined;
    const timer = setInterval(() => setTick((value) => value + 1), 1000);
    return () => clearInterval(timer);
  }, [focused, anyRunning]);
  return data;
}

/**
 * One job's page from the one screen read, on the channels the list reads and
 * on a one-second tick only while the page is in front and the job runs.
 * Undefined while the engine cannot answer or does not know the job. `reread`
 * takes the read again at once, as a command does after it has acted.
 */
export function useJobDetail(job: string): {
  detail: FfiJobDetail | undefined;
  reread: () => void;
} {
  const syncState = useSyncState();
  const focused = useIsFocused();
  const [tick, setTick] = useState(0);
  const readEngine = useEngineRead(
    [
      'activities',
      'detectionApplied',
      'backfillPhase',
      'streamBackfillPhase',
      'cutoverSettled',
      'requestBudgetChanged',
    ],
    [syncState, tick, job]
  );
  const data = useMemo(
    () =>
      readEngine(() => {
        try {
          return settings.getJobDetailData(job) ?? undefined;
        } catch {
          // empty-on-error: an unknown token or an unanswered read draws the generic page.
          return undefined;
        }
      }),
    [readEngine, job]
  );
  const running = data?.row.state === FfiJobState.Running;
  useEffect(() => {
    if (!focused || !running) return undefined;
    const timer = setInterval(() => setTick((value) => value + 1), 1000);
    return () => clearInterval(timer);
  }, [focused, running]);
  const reread = useCallback(() => setTick((value) => value + 1), []);
  return { detail: data, reread };
}

/** The staged cut's history still joining, or null once the counts are written. */
export function useStagedHistory(): StagedHistory | null {
  return useJobsList().stagedHistory ?? null;
}
