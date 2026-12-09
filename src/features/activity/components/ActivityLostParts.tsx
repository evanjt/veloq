import React from 'react';
import { StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import { InlineNotice } from '@/shared/ui';
import { spacing } from '@/theme';

interface Props {
  activityId: string;
  lostTrack: boolean;
  lostSeries: readonly string[];
  /** Whether the ride's kept original failed its check; its rows and the FIT built from them remain. */
  originalUnreadable?: boolean;
}

/**
 * The opened ride's notice for stored parts that failed their check and that no kept
 * original or source holds: the track, and each series by its name. It also says when the
 * kept original could not be read, and that the FIT export builds a file from the rows.
 * Nothing when the ride lost none.
 */
export function ActivityLostPartsNotice({
  activityId,
  lostTrack,
  lostSeries,
  originalUnreadable = false,
}: Props) {
  const { t } = useTranslation();
  if (!lostTrack && lostSeries.length === 0 && !originalUnreadable) return null;
  const detail = [
    lostTrack ? t('activity.lostParts.track') : '',
    lostSeries.length > 0 ? t('activity.lostParts.series', { names: lostSeries.join(', ') }) : '',
    originalUnreadable ? t('activity.lostParts.original') : '',
  ];
  return (
    <InlineNotice
      tone="warning"
      icon="alert-circle-outline"
      title={t('activity.lostParts.title')}
      detail={detail}
      style={styles.notice}
      testID={`activity-${activityId}-lost-parts`}
    />
  );
}

const styles = StyleSheet.create({
  notice: {
    marginHorizontal: spacing.md,
    marginTop: spacing.sm,
  },
});
