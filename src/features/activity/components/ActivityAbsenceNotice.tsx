/**
 * What the detail screen says for an activity it cannot open and will not download: one the
 * library removed, or one whose stored details are damaged with no copy left. Neither offers
 * a retry, because nothing a retry asks for exists.
 */

import React from 'react';
import { StyleSheet, View, type StyleProp, type TextStyle } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';

import type { ActivityAbsence } from 'veloqrs';
import { formatDistance, formatFullDate } from '@/shared/format/format';
import { spacing, typography } from '@/theme';

interface ActivityAbsenceNoticeProps {
  absence: ActivityAbsence;
  isMetric: boolean;
  textStyle?: StyleProp<TextStyle>;
}

const REMOVED_REASONS = {
  gone_at_intervals: 'activitySummary.removedGoneAtIntervals',
  deleted_in_health_store: 'activitySummary.removedDeletedInHealthStore',
  removed_in_veloq: 'activitySummary.removedInVeloq',
} as const;

export function ActivityAbsenceNotice({
  absence,
  isMetric,
  textStyle,
}: ActivityAbsenceNoticeProps) {
  const { t } = useTranslation();
  const { gone } = absence;
  const removed = absence.kind === 'removed';
  const date = gone.at == null ? null : formatFullDate(new Date(Number(gone.at) * 1000)); // true-instant: the moment it was removed or found lost
  const meta = [
    gone.sportType ? t(`activityTypes.${gone.sportType}`, { defaultValue: gone.sportType }) : null,
    gone.startDay ? formatFullDate(gone.startDay) : null,
    gone.distance ? formatDistance(gone.distance, isMetric) : null,
  ].filter(Boolean);
  const reasonKey =
    gone.cause && gone.cause in REMOVED_REASONS
      ? REMOVED_REASONS[gone.cause as keyof typeof REMOVED_REASONS]
      : undefined;

  return (
    <View
      testID={removed ? 'activity-detail-removed' : 'activity-detail-details-lost'}
      style={styles.block}
    >
      {gone.name ? <Text style={[styles.title, textStyle]}>{gone.name}</Text> : null}
      {meta.length > 0 ? <Text style={textStyle}>{meta.join(' · ')}</Text> : null}
      <Text style={textStyle}>
        {removed
          ? [
              date ? t('activitySummary.removedOn', { date }) : null,
              reasonKey ? t(reasonKey) : null,
            ]
              .filter(Boolean)
              .join(' ')
          : [
              t('activitySummary.detailsLost'),
              date ? t('activitySummary.detailsLostFound', { date }) : null,
            ]
              .filter(Boolean)
              .join(' ')}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  block: {
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
  },
  title: typography.bodyBold,
});
