import { useMemo } from 'react';

import { useEngineRead } from '@/shared/native/useEngineSubscription';
import { readImportHistory } from '@/shared/native/collectionImport';
import { formatLocalDate } from '@/shared/time/localDay';

/** The most runs the engine's history read answers, so every run it keeps can be found. */
const RUN_LOOKUP_LIMIT = 200;

/**
 * The local day an import run began, read from the engine's history, or null when no run is
 * chosen or the history does not hold it. A run's rides are announced on the activities channel as
 * they are stored, so the read runs again after each batch.
 */
export function useImportRunDay(runId: number | null): string | null {
  const readHistory = useEngineRead(['activities']);
  return useMemo(() => {
    if (runId === null) return null;
    const run = readHistory(() => readImportHistory(RUN_LOOKUP_LIMIT)).find(
      (past) => past.runId === runId
    );
    if (!run) return null;
    const startedAt = new Date(run.startedAt * 1000); // true-instant: a run's start is a moment in time, and its local day is the day the athlete was on
    return formatLocalDate(startedAt);
  }, [readHistory, runId]);
}
