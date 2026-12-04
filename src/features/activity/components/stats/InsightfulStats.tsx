/**
 * InsightfulStats - Activity stats display with a detail sheet.
 *
 * Refactored to use extracted components:
 * - useActivityStats: Stats computation hook
 * - StatCard: Individual stat card display
 * - StatDetailSheet: the detail of one stat, shown in the stat sheet route
 */

import React, { useCallback, useState } from 'react';
import { View, StyleSheet } from 'react-native';
import { useTheme, useMetricSystem } from '@/shared/app';
import { useSheetOpener } from '@/shared/app/sheetRequest';
import { useTranslation } from 'react-i18next';
import { spacing } from '@/theme';
import type { WellnessData } from '@/types';
import type {
  ActivityFitnessImpact,
  FfiActivityHeldBack,
  ActivityRecord,
  ActivitySummary,
  FfiMaxHrSource,
} from 'veloqrs';
import { useActivityStats } from './useActivityStats';
import { StatCard } from './StatCard';
import { Card } from '@/shared/ui/Card';
import { CollapsibleSection } from '@/shared/ui/CollapsibleSection';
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
}: InsightfulStatsProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const openSheet = useSheetOpener();
  const [allFiguresOpen, setAllFiguresOpen] = useState(false);

  // Use extracted hook for stats computation
  const isMetric = useMetricSystem();
  const { stats } = useActivityStats({
    activity,
    wellness,
    isMetric,
    maxHR,
    maxHrSource,
    fitnessImpact,
    newGround,
    summary,
    heldBack,
  });

  const handleStatPress = useCallback(
    (stat: StatDetail) => {
      void openSheet<StatDetail, never>('sheets/stat-detail', stat);
    },
    [openSheet]
  );

  if (stats.length === 0) return null;

  return (
    <View style={styles.frame}>
      <Card variant="raised" padding="none">
        <CollapsibleSection
          testID="activity-all-figures"
          title={t('activity.allFigures')}
          expanded={allFiguresOpen}
          onToggle={setAllFiguresOpen}
        >
          <View style={styles.statsGrid} testID="activity-stats-grid">
            {stats.map((stat, index) => (
              <StatCard key={index} stat={stat} isDark={isDark} onPress={handleStatPress} />
            ))}
          </View>
        </CollapsibleSection>
      </Card>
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
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.md,
  },
});
