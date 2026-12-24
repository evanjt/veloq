/**
 * The stop an Android sheet route rests at, and the way to ask it for another. The stack reports
 * the stop it settles at through `sheetDetentChange`, and a request goes down as the native props
 * `sheetStopRequestNativeProps` builds. One hook owns both, so no sheet route wires its own.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigation } from 'expo-router';

import { sheetStopRequestNativeProps } from './sheetStopRequest';

type SheetStopStep = 'up' | 'down' | 'toggle';

/**
 * The stop a step asks for, or null where the sheet is already at that end. A toggle goes to the
 * other end of a two-stop sheet, and from a stop between them to the highest.
 */
function sheetStopTarget(stop: number, count: number, step: SheetStopStep): number | null {
  const last = count - 1;
  const target =
    step === 'up'
      ? stop + 1
      : step === 'down'
        ? stop - 1
        : stop >= last
          ? 0
          : Math.min(stop + 1, last);
  if (target < 0 || target > last || target === stop) return null;
  return target;
}

export function useRouteSheetStop(count: number): {
  stop: number;
  step: (step: SheetStopStep) => void;
} {
  const navigation = useNavigation();
  const [stop, setStop] = useState(0);
  const stopRef = useRef(0);
  const sequence = useRef(0);

  useEffect(
    () =>
      navigation.addListener(
        'sheetDetentChange' as never,
        ((event: { data?: { index: number; stable: boolean } }) => {
          if (!event.data?.stable) return;
          stopRef.current = event.data.index;
          setStop(event.data.index);
        }) as never
      ),
    [navigation]
  );

  const step = useCallback(
    (kind: SheetStopStep) => {
      const target = sheetStopTarget(stopRef.current, count, kind);
      if (target === null) return;
      sequence.current += 1;
      navigation.setOptions({
        unstable_nativeProps: sheetStopRequestNativeProps(target, sequence.current),
      } as never);
    },
    [navigation, count]
  );

  return { stop, step };
}
