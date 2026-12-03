import { useMemo } from 'react';
import { Gesture } from 'react-native-gesture-handler';
import { runOnJS } from 'react-native-reanimated';
import { DELIBERATE_HOLD_MS } from '@/shared/ui/holdDurations';
import { useGestureCallback } from '@/shared/ui/useGestureCallback';

/** Sideways travel, in points, before the hold is given up for a row swipe. */
const SECTION_SCRUB_SLOP = 10;

export interface SectionScrubHandlers {
  start: (pageY: number) => void;
  move: (pageY: number) => void;
  end: () => void;
}

/**
 * The hold-then-drag that scrubs the highlight through the section cards.
 *
 * It sits on a row's plot, not the list, so the rest of a card scrolls and
 * swipes as usual. The hold is the deliberate one, since a finger resting on
 * a scrolling sheet must not lock it. A sideways move before the hold ends
 * fails the scrub so the row's swipe keeps the touch. A gesture attaches to
 * one detector only, so each plot calls this for its own.
 */
export function useSectionScrubGesture({ start, move, end }: SectionScrubHandlers) {
  const startOnJS = useGestureCallback(start);
  const moveOnJS = useGestureCallback(move);
  const endOnJS = useGestureCallback(end);
  return useMemo(
    () =>
      Gesture.Pan()
        .activateAfterLongPress(DELIBERATE_HOLD_MS)
        .failOffsetX([-SECTION_SCRUB_SLOP, SECTION_SCRUB_SLOP])
        .onStart((e) => {
          'worklet';
          runOnJS(startOnJS)(e.absoluteY);
        })
        .onUpdate((e) => {
          'worklet';
          runOnJS(moveOnJS)(e.absoluteY);
        })
        .onEnd(() => {
          'worklet';
          runOnJS(endOnJS)();
        })
        .onFinalize(() => {
          'worklet';
          runOnJS(endOnJS)();
        }),
    [startOnJS, moveOnJS, endOnJS]
  );
}
