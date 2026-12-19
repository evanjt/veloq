import React from 'react';
import { View, StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import { useLocalSearchParams } from 'expo-router';

import { useTheme } from '@/shared/app';
import { goBack } from '@/shared/app/navigation';
import { Divider, SheetHeader } from '@/shared/ui';
import { colors, darkColors, layout, spacing, stroke, typography } from '@/theme';

import { listBalancePairNames } from '../lib/analysis';
import { balanceStatusLabelKey } from '../lib/formatting';

/** The measured bands a ratio can fall in, lowest first. */
const BAND_STATUSES = ['balanced', 'watch', 'imbalanced'] as const;

/** The pairs the balance view compares, how sets are weighted and the bands that name a ratio's range, with the engine's pair minimum read from the `minSignal` route parameter, shown in the pairs info sheet route. */
export function StrengthPairsInfoSheet() {
  const { isDark } = useTheme();
  const { minSignal } = useLocalSearchParams<{ minSignal?: string }>();
  const parsed = minSignal === undefined ? NaN : Number(minSignal);
  const minBalanceWeightedSets = Number.isFinite(parsed) ? parsed : null;
  const onClose = () => goBack();
  const { t } = useTranslation();

  return (
    <View testID="strength-pairs-info-sheet" style={styles.sheet}>
      <SheetHeader title={t('strength.pairsInfoTitle')} onClose={onClose} />
      <View style={styles.body}>
        <Text style={[styles.intro, isDark && styles.introDark]}>
          {t('strength.pairsInfoIntro')}
        </Text>
        {listBalancePairNames(t).map(({ id, label }) => (
          <Text key={id} style={[styles.pair, isDark && styles.pairDark]}>
            • {label}
          </Text>
        ))}
        <Text style={[styles.note, isDark && styles.noteDark]}>
          {t('strength.balanceFootnote')}
        </Text>
        <View testID="strength-pairs-bands" style={[styles.bands, isDark && styles.bandsDark]}>
          {BAND_STATUSES.map((status) => (
            <React.Fragment key={status}>
              <Text
                testID="strength-pairs-band-row"
                style={[styles.bandRow, isDark && styles.bandRowDark]}
              >
                {t(balanceStatusLabelKey(status))}
              </Text>
              <Divider />
            </React.Fragment>
          ))}
        </View>
        {minBalanceWeightedSets === null ? null : (
          <Text style={[styles.note, isDark && styles.noteDark]}>
            {t('strength.pairsInfoMinSignal', { min: minBalanceWeightedSets })}
          </Text>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  sheet: {
    paddingBottom: layout.screenPadding,
  },
  body: {
    paddingHorizontal: layout.screenPadding,
    gap: spacing.xs,
  },
  intro: {
    ...typography.bodyCompact,
    color: colors.textSecondary,
    marginBottom: spacing.xs,
  },
  introDark: {
    color: darkColors.textSecondary,
  },
  pair: {
    ...typography.bodyCompact,
    color: colors.textPrimary,
    paddingVertical: spacing.xxs,
  },
  pairDark: {
    color: darkColors.textPrimary,
  },
  note: {
    ...typography.caption,
    color: colors.textSecondary,
    marginTop: spacing.xs,
  },
  noteDark: {
    color: darkColors.textSecondary,
  },
  bands: {
    marginTop: spacing.xs,
    borderTopWidth: stroke.hairline,
    borderTopColor: colors.border,
  },
  bandsDark: {
    borderTopColor: darkColors.border,
  },
  bandRow: {
    ...typography.bodyCompact,
    color: colors.textPrimary,
    paddingVertical: spacing.xxs,
  },
  bandRowDark: {
    color: darkColors.textPrimary,
  },
});
