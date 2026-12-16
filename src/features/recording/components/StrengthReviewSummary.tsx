import { StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import { FfiWeightUnit, type FfiLiveStrengthSession } from 'veloqrs';

import { useTheme } from '@/shared/app';
import { formatDuration } from '@/shared/format/format';
import { formatDecimal } from '@/shared/format/number';
import { colors, darkColors, spacing, typography } from '@/theme';

/** The workout in figures, all from the engine's read: length, sets, volume and heart rate. */
export function StrengthReviewSummary({
  session,
  finishedAt,
}: {
  session: FfiLiveStrengthSession;
  finishedAt: number;
}) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const palette = isDark ? darkColors : colors;
  const unitKey =
    session.weightUnit === FfiWeightUnit.Pound
      ? 'strength.recorder.weightLb'
      : 'strength.recorder.weightKg';
  const rows = [
    {
      key: 'duration',
      label: t('strength.durationLabel'),
      value: formatDuration(Math.max(0, finishedAt - (session.startedAt ?? finishedAt))),
    },
    { key: 'sets', label: t('strength.setsLabel'), value: String(session.setsDone) },
    session.volume > 0
      ? {
          key: 'volume',
          label: t('strength.totalVolume'),
          value: t(unitKey, { value: formatDecimal(session.volume, 0) }),
        }
      : null,
    session.heartRateAvg != null
      ? {
          key: 'heart-rate',
          label: t('activity.averageHeartRate'),
          value: t('strength.recorder.heartRateBpm', { bpm: session.heartRateAvg }),
        }
      : null,
  ].filter((row) => row != null);

  return (
    <View style={styles.rows}>
      {rows.map((row) => (
        <View key={row.key} style={styles.row} testID={`strength-review-${row.key}`} accessible>
          <Text style={[styles.label, { color: palette.textSecondary }]}>{row.label}</Text>
          <Text style={[styles.value, { color: palette.textPrimary }]}>{row.value}</Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  rows: { gap: spacing.xs, marginBottom: spacing.md },
  row: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: spacing.sm },
  label: { ...typography.body },
  value: { ...typography.body, fontVariant: ['tabular-nums'] },
});
