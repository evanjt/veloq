/**
 * A number, unit, date, time or control label: it stays on one line and
 * shrinks to fit its box rather than losing its end to an ellipsis.
 *
 * A value that is cut off reads as a different value, so this is the owner of
 * every single-line Text that carries one. It takes the system text size like
 * any other Text and shrinks only when the box is too narrow for it. A caller
 * on a dense surface passes `maxFontSizeMultiplier` itself.
 */

import React from 'react';
import { Text, type TextProps } from 'react-native-paper';

/** How far a value shrinks before it gives up and ellipsises. */
export const FIT_MIN_FONT_SCALE = 0.75;

/** What holds a value to one line and shrinks it, for a text that draws through another owner. */
export const FIT_PROPS = {
  numberOfLines: 1,
  adjustsFontSizeToFit: true,
  minimumFontScale: FIT_MIN_FONT_SCALE,
} as const;

export function FitText(props: Omit<TextProps<never>, 'ref'>) {
  return <Text {...FIT_PROPS} {...props} />;
}
