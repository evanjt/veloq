import React, { useState } from 'react';
import { StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { FfiActivityHeldBack } from 'veloqrs';
import { Button, InlineNotice } from '@/shared/ui';
import { navigateTo } from '@/shared/app/navigation';
import { useExperimental } from '@/features/settings/light';
import { spacing } from '@/theme';

interface Props {
  activityId: string;
  heldBack: FfiActivityHeldBack;
}

/**
 * The opened ride's one-row notice for an activity intervals.icu holds but does not
 * serve to apps. The explanation sits behind the row. A Garmin import also offers the
 * Garmin connector on the row, which fills the ride from the original, while Garmin's
 * experimental switch is on.
 */
export function ActivityHeldBackNotice({ activityId, heldBack }: Props) {
  const { t } = useTranslation();
  const garminOn = useExperimental('garminUpdate');
  const fromGarmin = garminOn && (heldBack.source?.toUpperCase().startsWith('GARMIN') ?? false);
  const [expanded, setExpanded] = useState(false);
  return (
    <InlineNotice
      tone="neutral"
      icon="cloud-off-outline"
      title={t('activity.heldBack.title')}
      detail={
        expanded
          ? fromGarmin
            ? t('activity.heldBack.detailGarmin')
            : t('activity.heldBack.detail')
          : undefined
      }
      action={
        fromGarmin ? (
          <Button
            label={t('activity.heldBack.connectGarmin')}
            variant="secondary"
            size="sm"
            onPress={() => navigateTo('/garmin-connector')}
            testID={`activity-${activityId}-held-back-connect-garmin`}
          />
        ) : undefined
      }
      onPress={() => setExpanded((open) => !open)}
      style={styles.notice}
      testID={`activity-${activityId}-held-back`}
    />
  );
}

const styles = StyleSheet.create({
  notice: {
    marginHorizontal: spacing.md,
    marginTop: spacing.sm,
  },
});
