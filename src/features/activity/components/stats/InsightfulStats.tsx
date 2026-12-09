/**
 * InsightfulStats - Activity stats display with a detail sheet.
 *
 * Refactored to use extracted components:
 * - useActivityStats: Stats computation hook
 * - StatCard: Individual stat card display
 * - StatDetailSheet: the detail of one stat, shown in the stat sheet route
 */

import React, { useCallback } from 'react';
import { View, StyleSheet } from 'react-native';
import { useTheme, useMetricSystem } from '@/shared/app';
import { useSheetOpener } from '@/shared/app/sheetRequest';
import { spacing } from '@/theme';
import { useHasWellnessSource } from '@/features/wellness';
import type { WellnessData } from '@/types';
import type {
  ActivityFitnessImpact,
  FfiActivityHeldBack,
  FfiActivityProvenance,
  ActivityRecord,
  ActivitySummary,
  FfiMaxHrSource,
} from 'veloqrs';
import { useActivityStats } from './useActivityStats';
import { StatCard } from './StatCard';
import type { StatDetail } from './types';
import type { ActivityNewGround } from '../../hooks/useActivitySectionHighlights';

interface InsightfulStatsProps {
  activity: ActivityRecord;
  /** Wellness data for the activity date (for context) */
  wellness?: WellnessData | null | undefined;
  /** The max HR from the detail screen read, the one the zones chart divides by. */
  maxHR?: number | undefined;
  /** Where `maxHR` came from, from the same read. */
  maxHrSource?: FfiMaxHrSource | undefined;
  fitnessImpact?: ActivityFitnessImpact | null | undefined;
  newGround?: ActivityNewGround | undefined;
  /** The stored summary from the detail screen read. */
  summary?: ActivitySummary | undefined;
  /** The hold on the ride, from the detail screen read. */
  heldBack?: FfiActivityHeldBack | null | undefined;
  /** Where the ride's data was filled from, from the same read. */
  provenance?: FfiActivityProvenance | null | undefined;
}

export function InsightfulStats({
  activity,
  wellness,
  maxHR,
  maxHrSource,
  fitnessImpact,
  newGround,
  summary,
  heldBack,
  provenance,
}: InsightfulStatsProps) {
  const { isDark } = useTheme();
  const openSheet = useSheetOpener();

  // Use extracted hook for stats computation
  const isMetric = useMetricSystem();
  const hasWellnessSource = useHasWellnessSource();
  const { stats } = useActivityStats({
    activity,
    wellness: hasWellnessSource ? wellness : null,
    isMetric,
    maxHR,
    maxHrSource,
    fitnessImpact,
    newGround,
    summary,
    heldBack,
    provenance,
  });

  const handleStatPress = useCallback(
    (stat: StatDetail) => {
      void openSheet<StatDetail, never>('sheets/stat-detail', stat);
    },
    [openSheet]
  );

  if (stats.length === 0) return null;

  return (
    <View style={[styles.frame, styles.statsGrid]} testID="activity-stats-grid">
      {stats.map((stat, index) => (
        <StatCard key={index} stat={stat} isDark={isDark} onPress={handleStatPress} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    marginHorizontal: spacing.md,
    marginTop: spacing.sm,
  },
  statsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
});
