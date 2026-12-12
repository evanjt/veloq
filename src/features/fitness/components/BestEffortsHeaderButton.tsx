import React from 'react';
import { StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import { GoldShine, Icon, IconButton } from '@/shared/ui';
import { useTheme } from '@/shared/app';
import { navigateTo } from '@/shared/app/navigation';
import type { Period } from '@/shared/app/period';
import { bestEffortsHref } from '@/features/stats';
import { controlHeight, iconSize, verdictColor } from '@/theme';

/**
 * The Fitness tab's trailing header item, which opens Best Efforts on the range Fitness shows.
 * While a best effort is new it draws the trophy in gold inside the shine, and says so, since
 * the shine is not spoken.
 */
export function BestEffortsHeaderButton({
  period,
  isNew = false,
}: {
  period: Period;
  isNew?: boolean;
}) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  return (
    <IconButton
      testID="fitness-best-efforts-button"
      accessibilityLabel={t(isNew ? 'bestEffortsScreen.titleNew' : 'bestEffortsScreen.title')}
      onPress={() => navigateTo(bestEffortsHref(period))}
    >
      {isNew ? (
        <GoldShine testID="fitness-best-efforts-shine" style={styles.shine}>
          <Icon name="trophy" size={iconSize.md} color={verdictColor('record', isDark)} />
        </GoldShine>
      ) : (
        <IconButton.Glyph name="trophy-outline" size={iconSize.md} />
      )}
    </IconButton>
  );
}

const styles = StyleSheet.create({
  shine: { minWidth: controlHeight.button, minHeight: controlHeight.button },
});
