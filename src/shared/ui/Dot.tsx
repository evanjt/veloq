/**
 * A filled round mark: a series key, a status light, a marker on a strip.
 *
 * It is drawn at half the icon rung it stands beside, the size a bullet glyph takes in that icon's
 * cell, so a dot next to `caption` text matches a `sm` icon there. It is drawn only, and the text
 * beside it is what a screen reader hears.
 */

import React from 'react';
import { View, type ColorValue, type StyleProp, type ViewStyle } from 'react-native';

import { iconSize, layout } from '@/theme';

export type DotSize = keyof typeof iconSize;

/** The diameter of a dot at an icon rung. */
export function dotDiameter(size: DotSize): number {
  return iconSize[size] / 2;
}

interface DotProps {
  /** Unset while a colour is still to be read, as a view's own ground would be. */
  color: ColorValue | undefined;
  size?: DotSize;
  style?: StyleProp<ViewStyle>;
  testID?: string | undefined;
}

/**
 * With no size it draws at the small rung, the series key beside caption text. The series colour
 * rides on the dot alone, and the value beside it is what a screen reader hears.
 */
export function Dot({ color, size = 'sm', style, testID }: DotProps) {
  const diameter = dotDiameter(size);
  return (
    <View
      testID={testID}
      accessible={false}
      importantForAccessibility="no"
      style={[
        {
          width: diameter,
          height: diameter,
          borderRadius: layout.borderRadiusFull,
          backgroundColor: color,
        },
        style,
      ]}
    />
  );
}
