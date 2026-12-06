/**
 * One text size multiplier for everything beneath it, read by `Txt`.
 *
 * The app follows the system text size and draws nothing else by default. A surface that has to
 * draw at a stated size regardless of the system, such as the gallery capture stage photographing
 * an entry at 1.3, wraps it here. Under an override `Txt` multiplies its role's size and line
 * height by the scale and stops following the system size, so the two do not compound.
 */

import React, { createContext, useContext } from 'react';
import { StyleSheet, type StyleProp, type TextStyle } from 'react-native';

const TextScaleContext = createContext<number | null>(null);

export function TextScaleOverride({
  scale,
  children,
}: {
  scale: number;
  children: React.ReactNode;
}) {
  return <TextScaleContext.Provider value={scale}>{children}</TextScaleContext.Provider>;
}

/** The override in force, or null when the text follows the system size. */
export function useTextScaleOverride(): number | null {
  return useContext(TextScaleContext);
}

/** A text style with its size and line height multiplied by `scale`. */
export function scaleTextStyle(style: StyleProp<TextStyle>, scale: number): TextStyle {
  const scaled: { -readonly [K in keyof TextStyle]: TextStyle[K] } = {
    ...StyleSheet.flatten(style),
  };
  if (scaled.fontSize !== undefined) scaled.fontSize *= scale;
  if (scaled.lineHeight !== undefined) scaled.lineHeight *= scale;
  return scaled;
}
