import React from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { ActivityRecord, ReplacedClimb } from 'veloqrs';
import { formatDateTime } from '@/shared/format/format';
import { colors, darkColors, spacing, stroke } from '@/theme';
import { Txt } from '@/shared/ui/Txt';
import { HeroStatsRow } from '@/shared/ui/DetailHero';
import { activityHeroStats, type PaceTexts } from '../lib/activityHeroStats';

interface ActivitySummaryStripProps {
  activity: ActivityRecord;
  isMetric: boolean;
  isDark: boolean;
  /** Set when the climb shown is the one the device recorded. */
  replacedClimb?: ReplacedClimb | null | undefined;
  /** The engine's average pace, null for none, undefined while the summary is still coming. */
  pace?: PaceTexts | null | undefined;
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
export function ActivitySummaryStrip({
  activity,
  isMetric,
  isDark,
  replacedClimb,
  pace,
}: ActivitySummaryStripProps) {
  const { t } = useTranslation();
  const stats = activityHeroStats(activity, isMetric, t, replacedClimb, pace);

  return (
    <View
      testID="activity-summary-strip"
      style={[styles.container, isDark && styles.containerDark]}
    >
      <Txt role="bodyCompact" tone="secondary">
        {activity.startDateLocal ? formatDateTime(activity.startDateLocal) : null}
      </Txt>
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
  statsRow: {
    marginTop: spacing.xs,
  },
});
