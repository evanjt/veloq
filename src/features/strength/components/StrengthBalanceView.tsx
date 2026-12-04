import React, { useCallback } from 'react';
import { View, StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';

import { useTheme } from '@/shared/app';
import { navigateTo } from '@/shared/app/navigation';
import { colors, darkColors, iconSize, spacing, typography, stroke } from '@/theme';
import type { StrengthBalancePair } from '@/types';

import {
  balanceStatusLabelKey,
  formatSetCount,
  formatBalanceRatio,
  type BalanceCopyKey,
} from '../lib/formatting';
import { Card, IconButton } from '@/shared/ui';
import { Icon } from '@/shared/ui/Icon';
import { StrengthBalanceScale } from './StrengthBalanceScale';

interface StrengthBalanceViewProps {
  visibleBalancePairs: StrengthBalancePair[];
}

/**
 * A split between two muscles has no better side, so the badges draw neutral
 * and name the band the ratio falls in rather than grading it.
 */
export const StrengthBalanceView = React.memo(function StrengthBalanceView({
  visibleBalancePairs,
}: StrengthBalanceViewProps) {
  const { isDark } = useTheme();
  const { t } = useTranslation();
  const balanceCopy = (key: BalanceCopyKey) => t(key);
  const openInfo = useCallback(() => navigateTo('/sheets/strength-pairs-info'), []);

  if (visibleBalancePairs.length === 0) return null;

  return (
    <View style={styles.frame}>
      <Card
        variant="flat"
        testID="strength-volume-split"
        title={t('insights.strengthBalance.volumeSplit')}
        titleAccessory={
          <IconButton accessibilityLabel={t('strength.pairsInfoTitle')} onPress={openInfo}>
            <Icon
              name="information-outline"
              size={iconSize.sm}
              color={isDark ? darkColors.textSecondary : colors.textSecondary}
            />
          </IconButton>
        }
      >
        {visibleBalancePairs.map((pair, index) => (
          <View
            key={pair.id}
            style={[
              styles.balanceRow,
              index > 0 && styles.balanceRowBorder,
              index > 0 && isDark && styles.balanceRowBorderDark,
            ]}
          >
            <View style={styles.balanceRowHeader}>
              <Text style={[styles.balanceRowTitle, isDark && styles.balanceRowTitleDark]}>
                {pair.label}
              </Text>
              <Text style={[styles.balanceBandText, isDark && styles.balanceBandTextDark]}>
                {t(balanceStatusLabelKey(pair.status))}
              </Text>
            </View>

            <View style={styles.balanceValueRow}>
              <Text style={[styles.balanceValueText, isDark && styles.balanceValueTextDark]}>
                {pair.leftLabel} {formatSetCount(pair.leftWeightedSets)}
              </Text>
              <Text style={[styles.balanceValueText, isDark && styles.balanceValueTextDark]}>
                {pair.rightLabel} {formatSetCount(pair.rightWeightedSets)}
              </Text>
            </View>

            <View style={styles.balanceScale}>
              <StrengthBalanceScale
                leftWeightedSets={pair.leftWeightedSets}
                rightWeightedSets={pair.rightWeightedSets}
              />
            </View>

            <Text style={[styles.balanceRatioText, isDark && styles.balanceRatioTextDark]}>
              {formatBalanceRatio(pair, balanceCopy)}
            </Text>
          </View>
        ))}
      </Card>
    </View>
  );
});

const styles = StyleSheet.create({
  frame: {
    marginBottom: spacing.sm,
  },
  balanceRow: {
    paddingVertical: spacing.sm,
  },
  balanceRowBorder: {
    borderTopWidth: stroke.hairline,
    borderTopColor: colors.border,
  },
  balanceRowBorderDark: {
    borderTopColor: darkColors.border,
  },
  balanceRowHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  balanceRowTitle: {
    ...typography.bodySmallBold,
    flex: 1,
    color: colors.textPrimary,
  },
  balanceRowTitleDark: {
    color: darkColors.textPrimary,
  },
  balanceBandText: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  balanceBandTextDark: {
    color: darkColors.textSecondary,
  },
  balanceValueRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: spacing.xs,
    gap: spacing.sm,
  },
  balanceValueText: {
    ...typography.caption,
    flex: 1,
    color: colors.textSecondary,
  },
  balanceValueTextDark: {
    color: darkColors.textSecondary,
  },
  balanceScale: {
    marginTop: spacing.xs,
  },
  balanceRatioText: {
    ...typography.captionBold,
    color: colors.textPrimary,
    marginTop: spacing.xsPlus,
  },
  balanceRatioTextDark: {
    color: darkColors.textPrimary,
  },
});
