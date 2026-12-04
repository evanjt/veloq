/**
 * A row that chooses one of its siblings, drawn with a radio at its leading edge.
 *
 * The radio and the content share one press target, so a tap anywhere on the row chooses it. The
 * ring is drawn at the icon size and its dot at half of it, both from the tokens, so a choice reads
 * the same size on every sheet that offers one.
 */

import React from 'react';
import { StyleSheet, View } from 'react-native';

import { useTheme } from '@/shared/app';
import {
  colors,
  colorWithOpacity,
  darkColors,
  iconSize,
  layout,
  opacity,
  spacing,
  stroke,
} from '@/theme';
import { PressTarget } from './PressTarget';

export interface SelectionRowProps {
  selected: boolean;
  onPress: () => void;
  /** The row's name for a screen reader, which replaces what the row draws. */
  accessibilityLabel: string;
  testID?: string | undefined;
  children: React.ReactNode;
}

export function SelectionRow({
  selected,
  onPress,
  accessibilityLabel,
  testID,
  children,
}: SelectionRowProps) {
  const { isDark } = useTheme();
  const palette = isDark ? darkColors : colors;
  const accent = palette.actionPrimary;

  return (
    <PressTarget
      testID={testID}
      accessibilityRole="radio"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ selected }}
      onPress={onPress}
      style={[
        styles.row,
        { borderColor: selected ? accent : palette.border },
        selected && { backgroundColor: colorWithOpacity(accent, opacity.tint1) },
      ]}
    >
      <View style={[styles.ring, { borderColor: selected ? accent : palette.textSecondary }]}>
        {selected ? <View style={[styles.dot, { backgroundColor: accent }]} /> : null}
      </View>
      {children}
    </PressTarget>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: spacing.sm,
    borderRadius: layout.borderRadiusSm,
    borderWidth: stroke.one,
    gap: spacing.sm,
    minHeight: layout.minTapTarget,
  },
  ring: {
    width: iconSize.md,
    height: iconSize.md,
    borderRadius: layout.borderRadiusFull,
    borderWidth: stroke.two,
    justifyContent: 'center',
    alignItems: 'center',
  },
  dot: {
    width: iconSize.md / 2,
    height: iconSize.md / 2,
    borderRadius: layout.borderRadiusFull,
  },
});
