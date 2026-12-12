/**
 * One stat as a row of InsightfulStats: the label at the start, the value at the end.
 */

import React from 'react';
import { StyleSheet } from 'react-native';
import {
  chartStreamColour,
  minTapTarget,
  spacing,
  stroke,
  themedStyles,
  type Palette,
} from '@/theme';
import { composeAccessibilityLabel, PressTarget, printedStatValue, StatTile } from '@/shared/ui';

import type { StatDetail } from './types';

interface StatCardProps {
  stat: StatDetail;
  isDark: boolean;
  onPress: (stat: StatDetail) => void;
  /** The row's width as a share of the list, one of its columns. */
  width?: `${number}%` | undefined;
}

export const StatCard = React.memo(function StatCard({
  stat,
  isDark,
  onPress,
  width = '100%',
}: StatCardProps) {
  const styles = themedStyles(makeStyles, isDark);
  return (
    <PressTarget
      testID="stat-row"
      accessibilityRole="button"
      accessibilityLabel={composeAccessibilityLabel(
        stat.title,
        printedStatValue(stat.value, stat.unit),
        stat.context
      )}
      onPress={() => onPress(stat)}
      style={[styles.row, { width }]}
    >
      {/* A stream measure carries the dot that keys it to its chart line. */}
      <StatTile
        label={stat.title}
        value={stat.value}
        unit={stat.unit}
        layout="row"
        size="sm"
        figures="tabular"
        keyColor={stat.stream ? chartStreamColour(stat.stream, isDark) : undefined}
        keyTestID={stat.stream ? 'stat-key-dot' : undefined}
        caption={stat.context}
        accessible={false}
      />
    </PressTarget>
  );
});

const makeStyles = (palette: Palette) =>
  StyleSheet.create({
    row: {
      minHeight: minTapTarget,
      justifyContent: 'center',
      paddingHorizontal: spacing.xs,
      borderBottomWidth: stroke.hairline,
      borderBottomColor: palette.border,
    },
  });
