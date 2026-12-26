import React, { useMemo } from 'react';
import { View, StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import { useTheme } from '@/shared/app';
import { formatDuration, formatShortDate, safeGetTime } from '@/shared/format/format';
import { colors, darkColors, spacing, typography } from '@/theme';
import type { SectionPerformanceRecord } from '@/features/routes';
import { Badge } from '@/shared/ui';
import { ValueRow } from '@/shared/ui/ValueRow';
import { directionEfforts, type DirectionBests } from '@/features/insights/lib/directionBests';

const MAX_EFFORTS = 5;

interface RecentEffortsListProps {
  records: SectionPerformanceRecord[];
  bests: DirectionBests;
}

/**
 * Shows the most recent efforts on a section with date, time, and
 * delta from the best of its own direction. An out-and-back shows one row per direction.
 * Each is the shared navigating row, so a tap anywhere on it opens the activity.
 */
export const RecentEffortsList = React.memo(function RecentEffortsList({
  records,
  bests,
}: RecentEffortsListProps) {
  const { isDark } = useTheme();
  const { t } = useTranslation();

  // Sort by date descending (most recent first) and take up to MAX_EFFORTS
  const recentEfforts = useMemo(() => {
    return directionEfforts(records, bests)
      .sort((a, b) => safeGetTime(b.record.activityDate) - safeGetTime(a.record.activityDate))
      .slice(0, MAX_EFFORTS);
  }, [records, bests]);

  if (recentEfforts.length === 0) return null;

  return (
    <View style={styles.container}>
      <Text style={[styles.heading, isDark && styles.headingDark]}>
        {t('insights.data.recentEfforts')}
      </Text>
      {recentEfforts.map(({ record, direction, time, isPr: isPR, isRecent, delta }, index) => (
        <ValueRow
          key={`${record.activityId}-${direction}`}
          label={formatShortDate(record.activityDate)}
          value={formatDuration(time)}
          valueColor={isDark ? darkColors.textPrimary : colors.textPrimary}
          secondary={!isPR && delta != null ? `+${formatDuration(delta)}` : null}
          accessory={
            isPR ? (
              <Badge
                tone="record"
                icon="trophy"
                text={t('sections.legendPr')}
                shine={isRecent}
                isDark={isDark}
              />
            ) : null
          }
          activity={{ id: record.activityId, name: record.activityName }}
          isLast={index === recentEfforts.length - 1}
        />
      ))}
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    gap: spacing.xxs,
  },
  heading: {
    ...typography.captionBold,
    color: colors.textSecondary,
    marginBottom: spacing.xxs,
  },
  headingDark: {
    color: darkColors.textSecondary,
  },
});
