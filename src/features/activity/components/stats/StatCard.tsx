/**
 * Individual stat card component for InsightfulStats.
 */

import React from 'react';
import { View, StyleSheet } from 'react-native';
import {
  chartStreamColour,
  iconSize,
  layout,
  type Palette,
  spacing,
  themedStyles,
  sizes,
} from '@/theme';
import {
  composeAccessibilityLabel,
  Dot,
  printedStatValue,
  StatTile,
  useTextScaleColumns,
  Card,
} from '@/shared/ui';
import { Icon } from '@/shared/ui/Icon';

import type { StatDetail } from './types';

interface StatCardProps {
  stat: StatDetail;
  isDark: boolean;
  onPress: (stat: StatDetail) => void;
}

/** Columns the grid lays out at the default text size. */
const GRID_COLUMNS = 3;

/** A card's share of its row, leaving room for the grid's gaps between columns. */
function cardWidth(columns: number): `${number}%` {
  return columns === 1 ? '100%' : `${Math.floor(100 / columns) - 2}%`;
}

export const StatCard = React.memo(function StatCard({ stat, isDark, onPress }: StatCardProps) {
  const styles = themedStyles(makeStyles, isDark);
  const width = cardWidth(useTextScaleColumns(GRID_COLUMNS));
  return (
    <Card
      variant="tinted"
      padding="sm"
      accessibilityRole="button"
      accessibilityLabel={composeAccessibilityLabel(
        stat.title,
        printedStatValue(stat.value, stat.unit),
        stat.context
      )}
      onPress={() => onPress(stat)}
      style={{ width }}
    >
      {/* The icon names the measure in the secondary ink; only a stream measure
          carries a colour, as the dot that keys it to its chart line. */}
      <View style={styles.markRow}>
        <View testID="stat-icon-disc" style={styles.iconContainer}>
          <Icon name={stat.icon} size={iconSize.sm} color={styles.icon.color} />
        </View>
        {stat.stream ? (
          <Dot testID="stat-key-dot" color={chartStreamColour(stat.stream, isDark)} />
        ) : null}
      </View>

      <StatTile
        label={stat.title}
        value={stat.value}
        unit={stat.unit}
        caption={stat.context}
        accessible={false}
      />
    </Card>
  );
});

const makeStyles = (palette: Palette) =>
  StyleSheet.create({
    markRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: spacing.xsPlus,
    },
    iconContainer: {
      width: sizes.iconTile,
      height: sizes.iconTile,
      borderRadius: layout.borderRadiusSm,
      backgroundColor: palette.fillNeutral,
      justifyContent: 'center',
      alignItems: 'center',
    },
    icon: {
      color: palette.textSecondary,
    },
  });
