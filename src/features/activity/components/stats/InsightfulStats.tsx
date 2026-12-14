/**
 * InsightfulStats - Activity stats display with a detail sheet.
 *
 * Refactored to use extracted components:
 * - useActivityStats: Stats computation hook
 * - StatCard: Individual stat card display
 * - StatDetailSheet: the detail of one stat, shown in the stat sheet route
 */

import React, { useCallback, useMemo } from 'react';
import { View, StyleSheet } from 'react-native';
import { useTheme, useMetricSystem } from '@/shared/app';
import { useSheetOpener } from '@/shared/app/sheetRequest';
import { spacing } from '@/theme';
import { useTextScaleColumns } from '@/shared/ui';
import { statListLayout } from '../../lib/statListLayout';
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
import type { StatDetail, StatStream } from './types';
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
  /** The intervals.icu page the ride has, from the detail screen read; null for none. */
  intervalsId?: string | null | undefined;
  /** The FTP Veloq estimated when that judged the ride's load, from the detail screen read */
  estimatedFtp?: number | undefined;
  /** The streams whose lanes are drawn on the chart, whose titles already print their figure. */
  shownLanes?: readonly StatStream[] | undefined;
}

/** Columns of label and value rows at the default text size. */
const LIST_COLUMNS = 2;

const NO_LANES: readonly StatStream[] = [];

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
  intervalsId,
  estimatedFtp,
  shownLanes = NO_LANES,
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
    intervalsId,
    estimatedFtp,
  });

  const handleStatPress = useCallback(
    (stat: StatDetail) => {
      void openSheet('sheets/stat-detail', stat);
    },
    [openSheet]
  );

  const columns = useTextScaleColumns(LIST_COLUMNS);
  // The disclosure for the low-use figures is not drawn yet, so they follow the rows open.
  const listed = useMemo(() => {
    const { rows, more } = statListLayout(stats, shownLanes);
    return [...rows, ...more];
  }, [stats, shownLanes]);

  if (listed.length === 0) return null;

  return (
    <View style={[styles.frame, styles.statsGrid]} testID="activity-stats-grid">
      {listed.map((stat, index) => (
        <StatCard
          key={index}
          stat={stat}
          isDark={isDark}
          onPress={handleStatPress}
          width={columns === 1 ? '100%' : '50%'}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    marginHorizontal: spacing.md,
  },
  statsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
});
