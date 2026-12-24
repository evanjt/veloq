import { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo } from 'react-native';
import { useSharedValue } from 'react-native-reanimated';

import { FITNESS_DEFAULT_PERIOD, periodStart } from '@/shared/app/period';
import { formatLocalDate } from '@/shared/time/localDay';
import type { FitnessEntry } from '@/shared/app/fitnessEntry';
import { useChartInteraction } from '@/shared/charts/useChartInteraction';
import { FLOW_FITNESS_RANGE, completeFlowAfterFrame, markFlow } from '@/shared/debug/flowTiming';
import type { TimeRange } from '@/features/wellness';

/** How long a day a chart scrub picked stays after the finger lifts, so its link can be pressed. */
export const DAY_HOLD_MS = 8000;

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
  const { handleDateSelect: pickDate, handleInteractionChange: setInteracting } = interaction;
  // Shared with the charts for the crosshair, so it moves with the selection.
  const sharedSelectedIdx = useSharedValue(-1);

  const scrubbed = useRef(false);
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const screenReader = useRef(false);
  useEffect(() => {
    let live = true;
    void AccessibilityInfo.isScreenReaderEnabled().then((on) => {
      if (live) screenReader.current = on;
    });
    const sub = AccessibilityInfo.addEventListener('screenReaderChanged', (on) => {
      screenReader.current = on;
    });
    return () => {
      live = false;
      sub.remove();
    };
  }, []);
  const stopHold = useCallback(() => {
    if (holdTimer.current) clearTimeout(holdTimer.current);
    holdTimer.current = null;
  }, []);
  useEffect(() => stopHold, [stopHold]);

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
    stopHold();
    scrubbed.current = false;
    clearEntry();
  }, [entryKey, clearEntry, sharedSelectedIdx, stopHold]);

  // A day a chart scrub picked goes after the hold. A day a link or the day bar pinned stays until
  // cleared, and nothing expires under a screen reader.

  const handleDateSelect = useCallback(
    (day: string | null) => {
      stopHold();
      if (day) {
        scrubbed.current = true;
        pickDate(day);
        return;
      }
      // The scrub let go: keep the day, and clear it later only if the scrub chose it.
      if (!scrubbed.current || screenReader.current) return;
      holdTimer.current = setTimeout(() => {
        holdTimer.current = null;
        scrubbed.current = false;
        sharedSelectedIdx.set(-1);
        pickDate(null);
      }, DAY_HOLD_MS);
    },
    [pickDate, stopHold, sharedSelectedIdx]
  );

  const handleInteractionChange = useCallback(
    (active: boolean) => {
      if (active) stopHold();
      setInteracting(active);
    },
    [setInteracting, stopHold]
  );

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
      stopHold();
      scrubbed.current = false;
      sharedSelectedIdx.set(-1);
      setSelectedDate(day);
    },
    [setSelectedDate, sharedSelectedIdx, stopHold]
  );

  // Runs after the commit that shows the range; with no mark pending it records nothing.
  useEffect(() => {
    completeFlowAfterFrame(FLOW_FITNESS_RANGE);
  }, [timeRange]);

  return {
    ...interaction,
    handleDateSelect,
    handleInteractionChange,
    timeRange,
    changeTimeRange,
    selectDay,
    sharedSelectedIdx,
  };
}
