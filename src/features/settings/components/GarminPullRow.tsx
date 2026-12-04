/**
 * The Garmin pull's progress, beside the stream download row: how many rides
 * are stored, the month the history has reached, and whether the pass is
 * running, paused until a time, done or stopped. A paused or stopped pass
 * offers Pull now. The row stays away until a Garmin key is held, and while
 * Garmin's experimental switch is off.
 */

import React from 'react';
import { View, StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';

import { colors, darkColors, spacing, typography } from '@/theme';
import { formatPullMonth } from '@/shared/net/garminPullKey';

import { garminPullLine, offersPullNow, offersRetryGivenUp } from '../lib/garminPullLine';
import { useGarminPull } from '../hooks/useGarminPull';
import { Button, Row } from '@/shared/ui';
import { ExperimentalOnly } from './ExperimentalOnly';

interface GarminPullRowProps {
  isDark: boolean;
}

export function GarminPullRow({ isDark }: GarminPullRowProps) {
  return (
    <ExperimentalOnly feature="garminUpdate">
      <GarminPullRowBody isDark={isDark} />
    </ExperimentalOnly>
  );
}

function GarminPullRowBody({ isDark }: GarminPullRowProps) {
  const { t, i18n } = useTranslation();
  const { pull, pullNow, retryGivenUp } = useGarminPull();
  if (!pull) return null;

  const line = garminPullLine(pull, i18n.language);
  const detail = [
    t('garmin.pullStored', { count: pull.stored }),
    pull.reachedMonth
      ? t('garmin.pullReached', { month: formatPullMonth(pull.reachedMonth, i18n.language) })
      : null,
    pull.givenUp > 0 ? t('garmin.pullGivenUp', { count: pull.givenUp }) : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <Row
      testID="settings-garmin-pull"
      value={t(line.key, { time: line.time })}
      valueTestID="settings-garmin-pull-status"
      accessory={
        offersPullNow(pull) ? (
          <Button
            testID="settings-garmin-pull-now"
            label={t('garmin.pullNow')}
            onPress={pullNow}
            variant="ghost"
            size="sm"
          />
        ) : null
      }
    >
      <View style={styles.block}>
        <Text style={[styles.name, isDark && styles.textSecondary]}>{t('garmin.pullTitle')}</Text>
        <Text
          testID="settings-garmin-pull-detail"
          style={[styles.detail, isDark && styles.textSecondary]}
        >
          {detail}
        </Text>
        {offersRetryGivenUp(pull) ? (
          <Button
            testID="settings-garmin-pull-retry"
            label={t('garmin.pullRetry')}
            onPress={retryGivenUp}
            variant="ghost"
            size="sm"
          />
        ) : null}
      </View>
    </Row>
  );
}

const styles = StyleSheet.create({
  block: {
    flex: 1,
  },
  detail: {
    ...typography.bodySmall,
    color: colors.textSecondary,
    marginTop: spacing.xs,
  },
  name: {
    ...typography.bodySmall,
    color: colors.textSecondary,
  },
  textSecondary: {
    color: darkColors.textSecondary,
  },
});
