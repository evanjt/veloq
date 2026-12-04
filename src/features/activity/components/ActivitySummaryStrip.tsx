import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import type { ActivityRecord } from 'veloqrs';
import { formatDateTime } from '@/shared/format/format';
import { colors, darkColors, spacing, typography, stroke } from '@/theme';
import { HeroStatsRow } from '@/shared/ui/DetailHero';
import { activityHeroStats } from '../lib/activityHeroStats';

interface ActivitySummaryStripProps {
  activity: ActivityRecord;
  isMetric: boolean;
  isDark: boolean;
}

const STAT_TEST_IDS: string[] = [
  'activity-summary-distance',
  'activity-summary-duration',
  'activity-summary-elevation',
];

/**
 * The date and stat line for an activity with no map hero to carry them, an
 * indoor ride or a pool swim. The name is already the navigation title.
 */
export function ActivitySummaryStrip({ activity, isMetric, isDark }: ActivitySummaryStripProps) {
  const { t } = useTranslation();
  const stats = activityHeroStats(activity, isMetric, t);

  return (
    <View
      testID="activity-summary-strip"
      style={[styles.container, isDark && styles.containerDark]}
    >
      <Text style={[styles.date, isDark && styles.secondaryDark]}>
        {activity.startDateLocal ? formatDateTime(activity.startDateLocal) : null}
      </Text>
      <HeroStatsRow
        onSurface
        stats={stats}
        statTestIDs={STAT_TEST_IDS}
        testID="activity-summary-stats"
        style={styles.statsRow}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    backgroundColor: colors.surface,
    borderBottomWidth: stroke.hairline,
    borderBottomColor: colors.border,
  },
  containerDark: {
    backgroundColor: darkColors.surface,
    borderBottomColor: darkColors.border,
  },
  date: {
    ...typography.bodyCompact,
    color: colors.textSecondary,
  },
  secondaryDark: {
    color: darkColors.textSecondary,
  },
  statsRow: {
    marginTop: spacing.xs,
  },
});
