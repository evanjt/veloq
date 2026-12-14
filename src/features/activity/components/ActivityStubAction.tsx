import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import { FfiStubVerdict, FfiSwapState } from 'veloqrs';

import { useTheme } from '@/shared/app';
import { navigateTo } from '@/shared/app/navigation';
import { Badge } from '@/shared/ui/Badge';
import { TextLink } from '@/shared/ui/TextLink';
import { useExperimental } from '@/features/settings/light';
import { colors, darkColors, spacing, typography } from '@/theme';

import { useAskGarminSwap } from '../hooks/useAskGarminSwap';
import { useGarminSwap } from '../hooks/useGarminSwap';

interface Props {
  activityId: string;
  verdict: FfiStubVerdict;
}

/**
 * The one quiet line on the card of an activity intervals.icu holds but does
 * not serve. The engine's verdict chooses it: an update when a Garmin key can
 * fill the stub, a pointer to the connector when none is connected, plain text
 * when the stub is not from Garmin. A served activity carries nothing. An
 * experimental feature, absent unless its switch is on.
 */
export function ActivityStubAction({ activityId, verdict }: Props) {
  const on = useExperimental('garminUpdate');
  if (!on || verdict === FfiStubVerdict.NotStub) return null;
  if (verdict === FfiStubVerdict.GarminUpdatable) return <StubUpdateLine activityId={activityId} />;
  return <MutedLine activityId={activityId} linked={verdict === FfiStubVerdict.NoKey} />;
}

/** The update a Garmin stub offers once a key is connected. Asks before it runs. */
export function StubUpdateLine({ activityId }: { activityId: string }) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const { busy, notice, swap } = useGarminSwap(activityId, FfiSwapState.Fillable);
  const { askToSwap, isUpgrading, upgradeError } = useAskGarminSwap(swap, FfiSwapState.Fillable);
  const palette = isDark ? darkColors : colors;

  return (
    <View style={styles.row} testID={`activity-card-${activityId}-stub-update`}>
      <TextLink
        label={t('activity.stubCard.update')}
        size="caption"
        accessibilityRole="button"
        accessibilityState={{ busy: busy || isUpgrading }}
        onPress={askToSwap}
      />
      <Badge tone="neutral" size="sm" isDark={isDark} text={t('activity.garminSwap.badge')} />
      {notice ? (
        <Text style={[typography.caption, { color: palette.textSecondary }]}>{t(notice.key)}</Text>
      ) : null}
      {upgradeError ? (
        <Text style={[typography.caption, { color: palette.errorText }]}>{upgradeError}</Text>
      ) : null}
    </View>
  );
}

function MutedLine({ activityId, linked }: { activityId: string; linked: boolean }) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const palette = isDark ? darkColors : colors;

  if (linked) {
    return (
      <View style={styles.row}>
        <TextLink
          testID={`activity-card-${activityId}-stub-connect`}
          label={t('activity.stubCard.noKey')}
          size="caption"
          onPress={() => navigateTo('/garmin-connector')}
        />
      </View>
    );
  }
  return (
    <View style={styles.row}>
      <Text
        testID={`activity-card-${activityId}-stub-other`}
        style={[typography.caption, { color: palette.textSecondary }]}
      >
        {t('activity.stubCard.otherSource')}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.sm,
    marginTop: spacing.xs,
    paddingHorizontal: spacing.smPlus,
  },
});
