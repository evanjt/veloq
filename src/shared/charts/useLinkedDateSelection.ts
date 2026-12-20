import { useCallback, useEffect, useRef, useState } from 'react';
import { useSharedValue, type SharedValue } from 'react-native-reanimated';

interface LinkedDateSelectionOptions<T> {
  /** The chart's points, in chart order. */
  data: readonly T[];
  /** The day a point sits on. Absent, the point's `date`. */
  dateOf?: ((point: T) => string) | undefined;
  /** The day a sibling chart pinned, or null. */
  selectedDate?: string | null | undefined;
  /** Reports the day a scrub or tap selects, and null when the scrub lets go. */
  onDateSelect?: ((date: string | null) => void) | undefined;
  /** Reports a scrub starting and ending. */
  onInteractionChange?: ((isActive: boolean) => void) | undefined;
  /** The point this chart shows: the one a scrub selects, or the pinned day. Null when none. */
  onPointChange?: ((point: T | null) => void) | undefined;
}

interface LinkedDateSelection<T> {
  /** The index this chart shows, -1 for none. Pass it to `useChartGestures`. */
  externalSelectedIdx: SharedValue<number>;
  /** Pass to `useChartGestures` as `onSelect`. */
  handleSelect: (point: T) => void;
  /** Pass to `useChartGestures` as `onInteractionChange`. */
  handleInteractionChange: (active: boolean) => void;
}

const dateOfPoint = (point: unknown) => (point as { date: string }).date;

/**
 * The cross-chart date link: a scrub on one chart pins its day on the others,
 * and a day pinned elsewhere shows here. Returns the handlers the gesture
 * needs, so it is called before `useChartGestures`, and it tracks the scrub
 * itself for the same reason.
 */
export function useLinkedDateSelection<T>({
  data,
  dateOf = dateOfPoint,
  selectedDate,
  onDateSelect,
  onInteractionChange,
  onPointChange,
}: LinkedDateSelectionOptions<T>): LinkedDateSelection<T> {
  const [isActive, setIsActive] = useState(false);
  const externalSelectedIdx = useSharedValue(-1);

  const onDateSelectRef = useRef(onDateSelect);
  const onInteractionChangeRef = useRef(onInteractionChange);
  const onPointChangeRef = useRef(onPointChange);
  const dateOfRef = useRef(dateOf);
  useEffect(() => {
    onDateSelectRef.current = onDateSelect;
    onInteractionChangeRef.current = onInteractionChange;
    onPointChangeRef.current = onPointChange;
    dateOfRef.current = dateOf;
  }, [onDateSelect, onInteractionChange, onPointChange, dateOf]);

  const handleSelect = useCallback((point: T) => {
    onPointChangeRef.current?.(point);
    onDateSelectRef.current?.(dateOfRef.current(point));
  }, []);

  const handleInteractionChange = useCallback((active: boolean) => {
    setIsActive(active);
    onInteractionChangeRef.current?.(active);
    if (!active) {
      onPointChangeRef.current?.(null);
      onDateSelectRef.current?.(null);
    }
  }, []);

  // Show the pinned day while no scrub runs here. A day with no row here shows nothing.
  useEffect(() => {
    if (selectedDate && data.length > 0 && !isActive) {
      const idx = data.findIndex((d) => dateOf(d) === selectedDate);
      onPointChangeRef.current?.(idx >= 0 ? (data[idx] ?? null) : null);
      externalSelectedIdx.value = idx;
    } else if (!selectedDate && !isActive) {
      onPointChangeRef.current?.(null);
      externalSelectedIdx.value = -1;
    }
  }, [selectedDate, data, dateOf, isActive, externalSelectedIdx]);

  return { externalSelectedIdx, handleSelect, handleInteractionChange };
}
