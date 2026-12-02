/**
 * The drag of a sheet laid inside a screen. It follows the finger on the UI thread between a
 * lowered and a raised stop and settles by `inScreenSheetSettleHeight`, the one rule for every
 * such sheet. A tap or a state change moves it to its state's stop. The height it last settled on
 * is React state, for the neighbours that move when the sheet does.
 */

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Gesture } from 'react-native-gesture-handler';
import { runOnJS, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { duration, easing } from '@/theme';
import { inScreenSheetDragHeight, inScreenSheetSettleHeight } from './inScreenSheetDrag';
import { useGestureCallback } from './useGestureCallback';

/** A vertical drag this far claims the gesture, and a horizontal one this far leaves it. */
const DRAG_ACTIVATION = 12;
const SETTLE = { duration: duration.standard, easing: easing.standard };

interface InScreenSheetOptions {
  /** False until the stops are measured: nothing is placed and no drag starts. */
  measured: boolean;
  lowered: number;
  raised: number;
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
}

export function useInScreenSheet({
  measured,
  lowered,
  raised,
  expanded,
  onExpandedChange,
}: InScreenSheetOptions) {
  const height = useSharedValue(0);
  const target = useSharedValue(0);
  const dragStart = useSharedValue(0);
  const dragging = useSharedValue(false);
  const dragMovesSheet = useSharedValue(true);
  // The worklets read the stops from shared values, which a layout effect keeps current, so a
  // drag in progress never works from a stale render.
  const loweredStop = useSharedValue(lowered);
  const raisedStop = useSharedValue(raised);
  const expandedNow = useSharedValue(expanded);
  const measuredNow = useSharedValue(measured);
  useLayoutEffect(() => {
    loweredStop.value = lowered;
    raisedStop.value = raised;
    expandedNow.value = expanded;
    measuredNow.value = measured;
  }, [lowered, raised, expanded, measured, loweredStop, raisedStop, expandedNow, measuredNow]);
  const [settledHeight, setSettledHeight] = useState(0);
  const settleOnJS = useGestureCallback(setSettledHeight);
  const expandOnJS = useGestureCallback(onExpandedChange);

  // A tap, or the stops changing while no finger holds the sheet, takes it to its state's stop.
  // A drag that has just settled is already on its way there.
  const stop = expanded ? raised : lowered;
  const placed = useRef(false);
  useEffect(() => {
    if (!measured || dragging.value || target.value === stop) return;
    target.value = stop;
    if (!placed.current) {
      placed.current = true;
      height.value = stop;
      setSettledHeight(stop);
      return;
    }
    height.value = withTiming(stop, SETTLE, (finished) => {
      if (finished) runOnJS(settleOnJS)(stop);
    });
  }, [measured, stop, height, target, dragging, settleOnJS]);

  const style = useAnimatedStyle(() => (height.value > 0 ? { height: height.value } : {}));

  /**
   * The pan for a handle or body. `claims` decides once, as the drag starts, whether it moves the
   * sheet or is left to a list under the finger.
   */
  const drag = (testID: string, claims?: (translationY: number) => boolean) =>
    Gesture.Pan()
      .withTestId(testID)
      .activeOffsetY([-DRAG_ACTIVATION, DRAG_ACTIVATION])
      .failOffsetX([-DRAG_ACTIVATION, DRAG_ACTIVATION])
      .onBegin(() => {
        dragStart.value = height.value;
      })
      .onStart((event) => {
        dragMovesSheet.value = measuredNow.value && (claims ? claims(event.translationY) : true);
        if (!dragMovesSheet.value) return;
        dragging.value = true;
      })
      .onUpdate((event) => {
        if (!dragMovesSheet.value) return;
        height.value = inScreenSheetDragHeight(
          dragStart.value,
          event.translationY,
          loweredStop.value,
          raisedStop.value
        );
      })
      .onEnd((event) => {
        if (!dragMovesSheet.value) return;
        const settled = inScreenSheetSettleHeight(
          expandedNow.value,
          event.translationY,
          event.velocityY,
          loweredStop.value,
          raisedStop.value
        );
        target.value = settled;
        height.value = withTiming(settled, SETTLE, (finished) => {
          if (finished) runOnJS(settleOnJS)(settled);
        });
        runOnJS(expandOnJS)(settled === raisedStop.value && settled !== loweredStop.value);
      })
      .onFinalize(() => {
        dragging.value = false;
      });

  return { style, settledHeight, drag };
}
