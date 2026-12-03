/**
 * The line under the scatter chart: the direction's arrow and word, the record mark when the
 * engine judges the direction's best a record, and the note when that best is estimated. The
 * count, the average and the best are the card's Peek and `DirectionAverages`, stated once there.
 */

import React from 'react';
import { View, StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';

import { directionColour } from '@/features/routes/lib/directionColour';
import { DirectionArrow, directionWord } from './DirectionCue';
import { colors, darkColors, iconSize, spacing, typography } from '@/theme';
import type { DirectionSummaryStats } from '@/features/routes/lib/performanceTypes';
import { Icon } from '@/shared/ui/Icon';

interface StatsRowProps {
  direction: 'forward' | 'reverse';
  stats: DirectionSummaryStats | null;
  /** True when the direction's best is its record, as the engine judges it. */
  bestIsRecord: boolean;
  /** The engine timed the direction's best by projection to a gate. */
  bestEstimated?: boolean;
  pointCount: number;
  isDark: boolean;
}

export function StatsRow({
  direction,
  stats,
  bestIsRecord,
  bestEstimated = false,
  pointCount,
  isDark,
}: StatsRowProps) {
  const { t } = useTranslation();
  if (pointCount === 0) return null;
  const color = directionColour(direction, isDark);

  return (
    <View testID={`stats-row-${direction}`}>
      <View style={styles.statsRow}>
        <View style={styles.statsLeft}>
          <DirectionArrow direction={direction} color={color} />
          <Text style={[styles.statsDirection, isDark && styles.textLight]}>
            {directionWord(t, direction)}
          </Text>
        </View>
        {/* The mark sits beside the word it qualifies: with the best gone, a trophy at the far edge reads as nothing's. */}
        {bestIsRecord || bestEstimated ? (
          <View style={styles.prBadge}>
            {bestIsRecord ? (
              <View
                testID={`stats-row-trophy-${direction}`}
                accessible
                accessibilityLabel={t('sections.legendPr')}
              >
                <Icon
                  name="trophy"
                  size={iconSize.xs}
                  color={isDark ? darkColors.achievement : colors.achievement}
                />
              </View>
            ) : null}
            {bestEstimated ? (
              <Text
                testID={`stats-row-best-estimated-${direction}`}
                style={[styles.estimated, isDark && styles.textSecondary]}
              >
                {t('sections.estimated')}
              </Text>
            ) : null}
          </View>
        ) : null}
      </View>
      {(stats?.outsideBandCount ?? 0) > 0 && (
        <Text
          testID={`stats-row-outside-band-${direction}`}
          style={[styles.outsideBand, isDark && styles.textSecondary]}
        >
          {t('sections.histogramOutsideBand', { attempts: stats?.outsideBandCount })}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  statsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.smPlus,
    paddingVertical: spacing.sm,
  },
  statsLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  statsDirection: {
    ...typography.captionBold,
    color: colors.textPrimary,
  },
  outsideBand: {
    ...typography.micro,
    paddingHorizontal: spacing.smPlus,
    paddingBottom: spacing.xs,
    color: colors.textSecondary,
  },
  prBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  estimated: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  textLight: {
    color: darkColors.textPrimary,
  },
  textSecondary: {
    color: darkColors.textSecondary,
  },
});
