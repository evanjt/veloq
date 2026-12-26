import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import { FfiGarminUpdateState } from 'veloqrs';

import { useTheme } from '@/shared/app';
import { Button, StatusLine } from '@/shared/ui';
import { colors, darkColors, spacing, typography } from '@/theme';

import { useGarminUpdate } from '../hooks/useGarminUpdate';

interface Props {
  activityId: string;
}

/**
 * The lift page's entry to the Garmin copy on intervals.icu. The engine says
 * whether the phone's sets are owed there, so nothing renders for a lift that
 * owes nothing. Nothing is sent without the tap, and Undo shows once it has.
 */
export function ActivityGarminUpdate({ activityId }: Props) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const { state, busy, notice, update, undo } = useGarminUpdate(activityId);
  const palette = isDark ? darkColors : colors;

  if (state === FfiGarminUpdateState.Hidden && !notice) return null;

  return (
    <View style={styles.container} testID={`activity-${activityId}-garmin-update`}>
      {state === FfiGarminUpdateState.Owed ? (
        <>
          <Button
            testID={`activity-${activityId}-garmin-update-button`}
            variant="secondary"
            label={t('activity.garminUpdate.button')}
            onPress={update}
            loading={busy}
          />
          <Text style={[styles.detail, { color: palette.textSecondary }]}>
            {t('activity.garminUpdate.owed')}
          </Text>
        </>
      ) : null}
      {state === FfiGarminUpdateState.Current ? (
        <Text
          testID={`activity-${activityId}-garmin-update-current`}
          style={[styles.detail, { color: palette.textSecondary }]}
        >
          {t('activity.garminUpdate.current')}
        </Text>
      ) : null}
      {state === FfiGarminUpdateState.Undoable ? (
        <Button
          testID={`activity-${activityId}-garmin-update-undo`}
          variant="secondary"
          label={t('activity.garminSwap.undo')}
          onPress={undo}
          loading={busy}
        />
      ) : null}
      {notice ? (
        <StatusLine
          message={t(notice.key)}
          tone={notice.tone}
          style={styles.status}
          textStyle={[typography.caption, { color: palette.textSecondary }]}
          testID={`activity-${activityId}-garmin-update-status`}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    marginTop: spacing.lg,
    paddingHorizontal: spacing.md,
  },
  detail: {
    ...typography.caption,
    marginTop: spacing.xs,
    textAlign: 'center',
  },
  status: {
    marginTop: spacing.sm,
  },
});
