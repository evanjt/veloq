import { useCallback, useEffect, useState } from 'react';
import { useSharedValue } from 'react-native-reanimated';

import { FITNESS_DEFAULT_PERIOD, periodStart } from '@/shared/app/period';
import { formatLocalDate } from '@/shared/time/localDay';
import type { FitnessEntry } from '@/shared/app/fitnessEntry';
import { useChartInteraction } from '@/shared/charts/useChartInteraction';
import { FLOW_FITNESS_RANGE, completeFlowAfterFrame, markFlow } from '@/shared/debug/flowTiming';
import type { TimeRange } from '@/features/wellness';

/**
 * The range the Fitness tab shows and the day pinned in it.
 *
 * A card that summarised a window links here with it. The tab stays mounted
 * once opened, so the entry is taken whenever it arrives rather than only
 * seeding the first render, and it is cleared once taken so going back does
 * not apply it again. Clearing it changes nothing on screen: a range the
 * athlete picks drops the pinned day only when it lies outside the new window.
 */
export function useFitnessWindow(entry: FitnessEntry, clearEntry: () => void) {
  const { range: entryRange, date: entryDate } = entry;
  const [timeRange, setTimeRange] = useState<TimeRange>(entryRange ?? FITNESS_DEFAULT_PERIOD);
  const interaction = useChartInteraction(entryDate);
  const { setSelectedDate } = interaction;
  // Shared with the charts for the crosshair, so it moves with the selection.
  const sharedSelectedIdx = useSharedValue(-1);

  // Taken while rendering, so the screen never commits a frame on the old
  // window. The first entry already seeded the state above.
  const entryKey = entryRange || entryDate ? `${entryRange ?? ''}|${entryDate ?? ''}` : null;
  const [takenEntry, setTakenEntry] = useState(entryKey);
  if (entryKey !== takenEntry) {
    setTakenEntry(entryKey);
    if (entryKey) {
      if (entryRange) setTimeRange(entryRange);
      setSelectedDate(entryDate);
    }
  }

  // The crosshair and the route params live outside React, so they follow in
  // an effect once the entry is on screen.
  useEffect(() => {
    if (!entryKey) return;
    sharedSelectedIdx.set(-1);
    clearEntry();
  }, [entryKey, clearEntry, sharedSelectedIdx]);

  const changeTimeRange = useCallback(
    (next: TimeRange) => {
      markFlow(FLOW_FITNESS_RANGE);
      setTimeRange(next);
      sharedSelectedIdx.set(-1);
      // A day inside the new period stays pinned, so the charts keep reading it.
      const first = formatLocalDate(periodStart(next));
      setSelectedDate((day) => (day && day >= first ? day : null));
    },
    [setSelectedDate, sharedSelectedIdx]
  );

  // A chart's last scrub leaves its index in the shared crosshair, which reads before the day, so
  // a day set away from the charts clears it and they place themselves from the day.
  const selectDay = useCallback(
    (day: string | null) => {
      sharedSelectedIdx.set(-1);
      setSelectedDate(day);
    },
    [setSelectedDate, sharedSelectedIdx]
  );

  // Runs after the commit that shows the range; with no mark pending it records nothing.
  useEffect(() => {
    completeFlowAfterFrame(FLOW_FITNESS_RANGE);
  }, [timeRange]);

  return { ...interaction, timeRange, changeTimeRange, selectDay, sharedSelectedIdx };
}
