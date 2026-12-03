/**
 * The hairline between two blocks, in the border colour, kept soft by its thinness.
 *
 * `none` runs it the full width, `edge` starts it at the content's edge padding, and `icon`
 * where the words of an icon row start, so it divides the words and not the icon column.
 * `TextSeparator` is the mark between two items on one line.
 */

import React from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { useTheme } from '@/shared/app';
import { colors, darkColors, iconSize, spacing, stroke } from '@/theme';

import type { SpaceName } from './Stack';

/** Where a row's words start: its edge padding, a 24px icon and the gap after it. */
export const ROW_DIVIDER_INSET = spacing.md + iconSize.lg + spacing.sm;

export type DividerInset = 'icon' | 'edge' | 'none';

const INSET: Record<DividerInset, number | undefined> = {
  icon: ROW_DIVIDER_INSET,
  edge: spacing.md,
  none: undefined,
};

export interface DividerProps {
  inset?: DividerInset;
  /** The room kept above and below the line, a rung of the spacing ladder. */
  space?: SpaceName | undefined;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

export function Divider({ inset = 'none', space, style, testID }: DividerProps) {
  const { isDark } = useTheme();
  const start = INSET[inset];
  return (
    <View
      testID={testID}
      accessible={false}
      importantForAccessibility="no"
      style={[
        styles.divider,
        isDark && styles.dividerDark,
        start !== undefined && { marginLeft: start },
        space !== undefined && { marginVertical: spacing[space] },
        style,
      ]}
    />
  );
}

const styles = StyleSheet.create({
  divider: {
    height: stroke.hairline,
    backgroundColor: colors.border,
  },
  dividerDark: {
    backgroundColor: darkColors.border,
  },
});
