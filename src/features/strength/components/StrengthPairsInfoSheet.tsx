import React from 'react';
import { View, StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';

import { SheetHeader } from '@/shared/ui';
import { colors, darkColors, layout, spacing, typography } from '@/theme';

import { listBalancePairNames } from '../lib/analysis';

interface StrengthPairsInfoSheetProps {
  isDark: boolean;
  onClose: () => void;
}

/** The pairs the balance view compares, how sets are weighted and the thresholds that flag one, shown in the pairs info sheet route. */
export function StrengthPairsInfoSheet({ isDark, onClose }: StrengthPairsInfoSheetProps) {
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
        <Text style={[styles.note, isDark && styles.noteDark]}>
          {t('strength.pairsInfoThresholds')}
        </Text>
        <Text style={[styles.note, isDark && styles.noteDark]}>
          {t('strength.pairsInfoMinSignal')}
        </Text>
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
    lineHeight: 17,
  },
  noteDark: {
    color: darkColors.textSecondary,
  },
});
