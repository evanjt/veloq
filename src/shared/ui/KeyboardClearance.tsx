/**
 * How a view meets the keyboard on Android, where an edge-to-edge window resizes for nothing.
 * A screen's scroll view and a sheet's frame both clear it through this one wrapper.
 */

import React, { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Keyboard,
  Platform,
  StyleSheet,
  View,
  type KeyboardEvent,
  type StyleProp,
  type ViewStyle,
  type ViewInstance,
} from 'react-native';
import { useWindowInsets } from '@/shared/app/TopSafeAreaContext';

/** Whether the keyboard has to be cleared by padding, read once. */
export const padsForKeyboard = Platform.OS === 'android';

/** How long after the keyboard opens a native sheet has finished moving to where it rests. */
const KEYBOARD_SETTLE_MS = 500;

/** How far a view whose top and height are given reaches below the keyboard's top edge. */
function keyboardOverlap(viewTop: number, viewHeight: number, keyboardTop: number): number {
  return Math.max(0, viewTop + viewHeight - keyboardTop);
}

/**
 * On Android, pads its children by the part of it the keyboard covers, and is a plain wrapper on
 * iOS, where a scroll view insets itself and a sheet rises above the keyboard. The overlap is
 * measured in window coordinates rather than from the parent's layout, so it holds under a
 * native header and anywhere down the tree.
 * Android measures a view from the visible frame, which starts under the status bar, while the
 * keyboard's top is reported from the top of the screen, so the top inset is added back.
 */
export function KeyboardClearance({ children }: { children: ReactNode }) {
  return padsForKeyboard ? <KeyboardPadding>{children}</KeyboardPadding> : <>{children}</>;
}

/** Whether the keyboard is up, for a screen that gives up a fixed region to keep its form in view. */
export function useKeyboardUp(): boolean {
  const [up, setUp] = useState(false);
  useEffect(() => {
    const shown = Keyboard.addListener('keyboardDidShow', () => setUp(true));
    const hidden = Keyboard.addListener('keyboardDidHide', () => setUp(false));
    return () => {
      shown.remove();
      hidden.remove();
    };
  }, []);
  return up;
}

/** The height of the keyboard while it is up, on either platform, and 0 otherwise. */
export function useKeyboardHeight(): number {
  const [height, setHeight] = useState(0);
  useEffect(() => {
    const shown = Keyboard.addListener('keyboardDidShow', (event) =>
      setHeight(event.endCoordinates.height)
    );
    const hidden = Keyboard.addListener('keyboardDidHide', () => setHeight(0));
    return () => {
      shown.remove();
      hidden.remove();
    };
  }, []);
  return height;
}

/**
 * Lifts a bottom sheet by the keyboard's height on both platforms. A sheet drawn in a transparent
 * modal is no navigator sheet, so nothing else moves it clear of the keyboard.
 */
export function KeyboardLift({
  children,
  testID,
  style,
}: {
  children: ReactNode;
  testID?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const height = useKeyboardHeight();
  return (
    <View testID={testID} style={[style, { paddingBottom: height }]}>
      {children}
    </View>
  );
}

function KeyboardPadding({ children }: { children: ReactNode }) {
  const ref = useRef<ViewInstance>(null);
  const keyboard = useRef<KeyboardEvent | null>(null);
  const { top } = useWindowInsets();
  const [bottom, setBottom] = useState(0);

  const measure = useCallback(() => {
    const event = keyboard.current;
    if (!event) {
      setBottom(0);
      return;
    }
    ref.current?.measureInWindow((_x, y, _width, height) => {
      if (keyboard.current !== event) return;
      setBottom(keyboardOverlap(y + top, height, event.endCoordinates.screenY));
    });
  }, [top]);

  useEffect(() => {
    let settle: ReturnType<typeof setTimeout> | undefined;
    const shown = Keyboard.addListener('keyboardDidShow', (event) => {
      keyboard.current = event;
      measure();
      // A sheet moves to its highest detent as the keyboard opens, which is no layout change.
      clearTimeout(settle);
      settle = setTimeout(measure, KEYBOARD_SETTLE_MS);
    });
    const hidden = Keyboard.addListener('keyboardDidHide', () => {
      keyboard.current = null;
      clearTimeout(settle);
      measure();
    });
    return () => {
      clearTimeout(settle);
      shown.remove();
      hidden.remove();
    };
  }, [measure]);

  return (
    <View ref={ref} style={[styles.fill, { paddingBottom: bottom }]} onLayout={measure}>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  // Grows and shrinks the way a scroll view does, so wrapping one changes no layout.
  fill: {
    flexGrow: 1,
    flexShrink: 1,
  },
});
