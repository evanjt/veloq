import { useMemo } from 'react';
import { Gesture } from 'react-native-gesture-handler';
import {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  type SharedValue,
} from 'react-native-reanimated';

import { layers } from '@/theme';

import { useGestureCallback } from './useGestureCallback';

interface DragLiftInput {
  testID: string;
  /** The handle was touched, before the drag activates. */
  onDragStart: () => void;
  /** The touch on the handle ended for any reason, a cancel included. */
  onDragEnd: () => void;
  /** The handle is dragged: the finger's height on screen, in window points, as it moves. */
  onDragMove?: (absoluteY: number) => void;
  /** The handle was let go after being dragged this far down (negative: up), in points. */
  onDrop: (translationY: number) => void;
  /**
   * How far the list has scrolled under the drag; the lifted row follows it to stay under the finger.
   * A list that never scrolls during a drag leaves it out.
   */
  scrollShift?: SharedValue<number>;
}

const ignoreMove = () => {};

/**
 * The drag of a row by its handle: a pan that lifts the row with the finger and reports where it
 * was let go. The gesture goes on the handle, the style on the row. A cancelled pan is no drop.
 */
export function useDragLift({
  testID,
  onDragStart,
  onDragEnd,
  onDragMove,
  onDrop,
  scrollShift,
}: DragLiftInput) {
  const dragY = useSharedValue(0);
  // Set only while the pan is moving the row, so the other rows stay put while the list scrolls.
  const held = useSharedValue(false);
  // Hooks run unconditionally, so a list without edge scroll reads a shift that stays at zero.
  const noShift = useSharedValue(0);
  const shift = scrollShift ?? noShift;
  const startOnJS = useGestureCallback(onDragStart);
  const moveOnJS = useGestureCallback(onDragMove ?? ignoreMove);
  const dropOnJS = useGestureCallback(onDrop);
  const endOnJS = useGestureCallback(onDragEnd);

  const drag = useMemo(
    () =>
      Gesture.Pan()
        .withTestId(testID)
        // At touch down, so the list stops scrolling before its own gesture can claim the touch.
        .onBegin(() => {
          runOnJS(startOnJS)();
        })
        .onUpdate((event) => {
          held.set(true);
          dragY.set(event.translationY);
          runOnJS(moveOnJS)(event.absoluteY);
        })
        // A cancelled pan ends too, with success false, and its travel is not a drop.
        .onEnd((event, success) => {
          held.set(false);
          dragY.set(0);
          if (success) runOnJS(dropOnJS)(event.translationY);
        })
        .onFinalize(() => {
          held.set(false);
          dragY.set(0);
          runOnJS(endOnJS)();
        }),
    [testID, dragY, held, startOnJS, moveOnJS, dropOnJS, endOnJS]
  );
  const lift = useAnimatedStyle(() => ({
    transform: [{ translateY: dragY.get() + (held.get() ? shift.get() : 0) }],
    zIndex: dragY.get() === 0 ? layers.base : layers.raised,
  }));
  return { drag, lift };
}
