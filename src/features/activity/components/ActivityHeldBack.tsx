import React, { useState } from 'react';
import { StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import { FfiStubVerdict } from 'veloqrs';
import { Button, InlineNotice } from '@/shared/ui';
import { navigateTo } from '@/shared/app/navigation';
import { useExperimental, useGarminAccountShown } from '@/features/settings/light';
import { spacing } from '@/theme';

import { StubUpdateLine } from './ActivityStubAction';

interface Props {
  activityId: string;
  stub: FfiStubVerdict;
}

/**
 * The opened ride's one-row notice for an activity intervals.icu holds but does
 * not serve to apps. The explanation sits behind the row. The engine's verdict
 * chooses the action: Connect Garmin when no key is connected, and the update when
 * one is. Connect Garmin shows wherever the Garmin account shows. The update changes
 * intervals.icu's copy, so it waits on Garmin's experimental switch, as the feed
 * card's does. Another source offers nothing.
 */
export function ActivityHeldBackNotice({ activityId, stub }: Props) {
  const { t } = useTranslation();
  const garminAccountOn = useGarminAccountShown();
  const garminUpdateOn = useExperimental('garminUpdate');
  const connectable = garminAccountOn && stub === FfiStubVerdict.NoKey;
  const updatable = garminUpdateOn && stub === FfiStubVerdict.GarminUpdatable;
  const [expanded, setExpanded] = useState(false);
  return (
    <>
      <InlineNotice
        tone="neutral"
        icon="cloud-off-outline"
        title={t('activity.heldBack.title')}
        detail={
          expanded
            ? connectable
              ? t('activity.heldBack.detailGarmin')
              : t('activity.heldBack.detail')
            : undefined
        }
        action={
          connectable ? (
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
      {updatable ? <StubUpdateLine activityId={activityId} /> : null}
    </>
  );
}

const styles = StyleSheet.create({
  notice: {
    marginHorizontal: spacing.md,
    marginTop: spacing.sm,
  },
});
