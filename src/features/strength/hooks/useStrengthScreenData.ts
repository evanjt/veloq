import { useEffect, useMemo } from 'react';
import { PERIOD_DAYS } from '@/shared/app/period';
import { useQuery } from '@tanstack/react-query';

import { getNativeModule, isEngineReady } from '@/shared/native/engine';
import { useEngineReady } from '@/shared/native/useEngineReady';
import { useEngineChannel } from '@/shared/native/useEngineChannel';
import { useEngineRead } from '@/shared/native/useEngineSubscription';
import { useEngineBody, type EngineBodyWait } from '@/shared/native/engineBodies';
import { requestOwedFitFiles } from '@/features/routes/light';
import { useSyncState } from '@/shared/native/useSyncStatus';
import { SyncState, type FfiExerciseDetailData, strength } from 'veloqrs';
import { CACHE } from '@/shared/app/constants';
import { queryKeys } from '@/shared/query/queryKeys';
import { useAuthStore } from '@/shared/app/AuthStore';
import { addLocalDays } from '@/shared/time/localDay';
import { localWallClockToEpochSeconds } from '@/shared/time/startDate';
import { trailingWeekRanges } from '@/shared/time/trailingWeeks';

import { strengthTabState, type StrengthTabState } from '../lib/strengthTabState';
import { normaliseStrengthProgression, normaliseStrengthSummary } from '../lib/analysis';
import { demoStrengthActivityIds } from '../lib/demoStrength';
import { requestFitFile } from '@/shared/native/requestFitFile';
import type { StrengthPeriod, StrengthScreenData } from '../types';

/**
 * Settle the demo library's strength sessions the engine has not yet settled.
 * The Strength tab queries aggregate summaries directly (not per-activity), so
 * the demo-mode path in useExerciseSets doesn't cover this entry point. The
 * engine is the only record of whether a set exists, so this asks it for each
 * session on every call rather than latching: a library wipe clears the sets,
 * and the next demo session must put them back. The engine settles a demo
 * session from its corpus synchronously, and settling is idempotent.
 * Returns whether anything was written, so a caller knows if there is news to announce.
 */
function ensureDemoStrengthSeeded(): boolean {
  if (!useAuthStore.getState().isDemoMode) return false;
  if (!isEngineReady()) return false;
  let wrote = false;
  try {
    for (const activityId of demoStrengthActivityIds()) {
      if (strength.getExerciseSets(activityId).sets.length > 0) continue;
      requestFitFile(activityId);
      if (strength.getExerciseSets(activityId).sets.length > 0) wrote = true;
    }
  } catch (err) {
    console.warn('[StrengthVolume] demo seed failed:', err);
  }
  return wrote;
}

/**
 * Compute start/end timestamps for a period, rounded to start-of-day
 * so the values are stable within a day (prevents queryKey churn).
 */
export function getTimestampRange(period: StrengthPeriod): { startTs: number; endTs: number } {
  const now = new Date();
  // Round to end of today (23:59:59) so it's stable within the day
  now.setHours(23, 59, 59, 0);
  const endTs = localWallClockToEpochSeconds(now);

  // Today is one of the period's days, so `7d` is today and the six before
  // it: the same seven days as the trailing `This wk` bar.
  const start = addLocalDays(now, -(PERIOD_DAYS[period] - 1));
  start.setHours(0, 0, 0, 0);
  const startTs = localWallClockToEpochSeconds(start);

  return { startTs, endTs };
}

/** The trailing weeks, each with the label its bar carries. */
export function getTrailingWeekRanges(weekCount: number): {
  label: string;
  startTs: number;
  endTs: number;
}[] {
  return trailingWeekRanges(weekCount).map((range, position) => {
    const weeksBack = weekCount - 1 - position;
    return { label: weeksBack === 0 ? 'This wk' : `-${weeksBack}w`, ...range };
  });
}

/** How many trailing weeks a progression series covers. */
const PROGRESSION_WEEKS = 4;

/** Read the history surface through the existing strength engine boundary. */
export function readExerciseDetailData(category: number): FfiExerciseDetailData | null {
  return strength.getExerciseDetailData(category) ?? null;
}

/**
 * Everything the strength tab draws, read once.
 *
 * The period summary, the exercises behind every muscle and the trailing weeks
 * with their ranking are four aggregates of the same sets, so they come back
 * together. None of them depends on which muscle is selected, so a drag across
 * the body diagram issues no engine call: `selectProgression` and
 * `selectExercises` pick out of what is already in hand.
 */
export function useStrengthScreenData(period: StrengthPeriod) {
  // A parse commits sets the read could not see before, so it is stale at once.
  useEngineChannel('fitParsed', queryKeys.strength.all);
  const { startTs, endTs } = getTimestampRange(period);
  return useQuery<StrengthScreenData | null>({
    queryKey: queryKeys.strength.screenData(period, PROGRESSION_WEEKS, endTs),
    queryFn: () => {
      ensureDemoStrengthSeeded();
      const weeks = getTrailingWeekRanges(PROGRESSION_WEEKS);
      const data = strength.getStrengthScreenData(
        startTs,
        endTs,
        weeks.map((week) => ({ startTs: week.startTs, endTs: week.endTs }))
      );
      return {
        summary: normaliseStrengthSummary(data.summary),
        weeks,
        weekly: data.weekly.map((raw) => normaliseStrengthSummary(raw)),
        progressions: data.progressions.map((raw) => normaliseStrengthProgression(raw)),
        exercises: data.exercises.map((muscle) => ({
          muscleSlug: muscle.muscleSlug,
          exercises: muscle.exercises.map((exercise) => ({
            exerciseName: exercise.exerciseName,
            exerciseCategory: exercise.exerciseCategory,
            totalSets: exercise.totalSets,
            totalReps: exercise.totalReps,
            volumeKg: exercise.volumeKg,
            activityCount: exercise.activityCount,
            isPrimary: exercise.isPrimary,
          })),
        })),
        owedCount: data.owedCount,
      };
    },
    staleTime: Infinity,
    gcTime: CACHE.LONG, // 30 minutes
  });
}

/**
 * Whether the Strength tab is shown, and whether it has anything to draw yet.
 * Memoised to avoid redundant FFI calls on every render.
 */
export function useStrengthTabState(): StrengthTabState {
  // `fitParsed` as well as `activities`: a FIT landing is what turns an
  // awaiting tab into a ready one, and it is the only signal the demo seed
  // below sends.
  const readStrength = useEngineRead(['activities', 'fitParsed']);
  const ready = useEngineReady();
  const isSyncing = useSyncState() === SyncState.Syncing;

  // The demo seed is a write, and a write does not belong in a render. It still
  // has to land before the first `hasStrengthData` answer or the tab never
  // appears, so it runs here instead: the memo reads 'hidden' for one render,
  // the seed announces on `fitParsed`, and the subscription above brings the
  // real answer, so nothing has to be wired up by hand. Non-demo sessions do
  // nothing at all; a demo mount whose sets are already in the engine reads
  // them and writes nothing.
  useEffect(() => {
    if (!ready) return;
    ensureDemoStrengthSeeded();
  }, [ready]);

  return useMemo(
    () =>
      readStrength(() => {
        try {
          // The engine's own queue: every strength activity with no recorded
          // FIT outcome.
          const unfetchedCount = strength.getUnprocessedStrengthIds().length;
          return strengthTabState({
            hasSets: strength.hasStrengthData(),
            unfetchedCount,
            isSyncing,
          });
        } catch (err) {
          // A read that threw hides the tab, so the cause is the only trace
          // that the athlete's sets are there and unreadable.
          console.warn('[StrengthTab] state read failed:', err);
          return 'hidden' as StrengthTabState;
        }
      }) ?? 'hidden',
    [readStrength, isSyncing]
  );
}

/**
 * Ask for the FIT files the strength queue still owes, and wait for them.
 *
 * Without this the tab could only say the files were owed and that a connection would bring
 * them, which was false while online and offered nothing to press. The start verdict is what
 * the tab shows instead: downloading while the request runs, Retry once the wait is over,
 * and the fix when the engine refused it, offline or signed out. The sets announce on
 * `fitParsed`, which the screen read already follows.
 */
export function useOwedStrengthFiles(owed: boolean): EngineBodyWait {
  return useEngineBody(!owed, () => requestOwedFitFiles(getNativeModule()), queryKeys.strength.all);
}
