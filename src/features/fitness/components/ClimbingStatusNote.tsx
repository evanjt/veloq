import React from 'react';
import { View, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Txt } from '@/shared/ui';
import { spacing } from '@/theme';
import type { ClimbStatus } from '@/features/stats';

interface ClimbingStatusNoteProps {
  status: ClimbStatus | undefined;
}

/** Why the climbing windows may be empty: rows still being computed, tracks left out for their elevation source. */
export function ClimbingStatusNote({ status }: ClimbingStatusNoteProps) {
  const { t } = useTranslation();
  if (!status || (status.owed === 0 && status.sourceExcluded === 0)) return null;

  return (
    <View style={styles.container}>
      {status.owed > 0 ? (
        <Txt role="caption" tone="secondary" testID="climbing-owed">
          {t('bestEffortsScreen.climbingOwed')}
        </Txt>
      ) : null}
      {status.sourceExcluded > 0 ? (
        <Txt role="caption" tone="secondary" testID="climbing-source-excluded">
          {t('bestEffortsScreen.climbingSourceExcluded', { excluded: status.sourceExcluded })}
        </Txt>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingTop: spacing.xs,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.sm,
  },
});
