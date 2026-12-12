/**
 * One stat as a row of InsightfulStats: the label at the start, the value at the end.
 */

import React from 'react';
import { StyleSheet, View } from 'react-native';
import { chartStreamColour, minTapTarget, spacing } from '@/theme';
import {
  composeAccessibilityLabel,
  Divider,
  PressTarget,
  printedStatValue,
  StatTile,
} from '@/shared/ui';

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
  return (
    <View style={{ width }}>
      {/* press-area: a stat card that opens its chart */}
      <PressTarget
        testID="stat-row"
        accessibilityRole="button"
        accessibilityLabel={composeAccessibilityLabel(
          stat.title,
          printedStatValue(stat.value, stat.unit),
          stat.context
        )}
        onPress={() => onPress(stat)}
        style={styles.row}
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
      <Divider />
    </View>
  );
});

const styles = StyleSheet.create({
  row: {
    minHeight: minTapTarget,
    justifyContent: 'center',
    paddingHorizontal: spacing.xs,
  },
});
