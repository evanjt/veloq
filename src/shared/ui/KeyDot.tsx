import React from 'react';
import { Dot } from './Dot';

interface KeyDotProps {
  /** The colour of the series the dot keys, unset while it is still to be read. */
  color: string | undefined;
  testID?: string | undefined;
}

/**
 * The dot that keys a value to the series drawn in its colour. Text beside it
 * stays in the theme's ink: the series colour is carried by the dot alone. It
 * is drawn only, and the value beside it is what a screen reader hears.
 */
export function KeyDot({ color, testID }: KeyDotProps) {
  return <Dot color={color} testID={testID} />;
}
