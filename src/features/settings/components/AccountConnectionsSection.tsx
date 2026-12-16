import React from 'react';
import { View, StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import { useTheme } from '@/shared/app';
import { useTranslation } from 'react-i18next';
import { FfiSourceKind } from 'veloqrs';
import { useAuthStore } from '@/shared/app/AuthStore';
import { colors, darkColors, spacing, typography } from '@/theme';
import { SwitchRow } from '@/shared/ui/SwitchRow';
import { SettingsCard } from './SettingsCard';
import { SourcesList } from './SourcesList';

/**
 * The providers feeding the library, and in a demo the switch that hides the demo
 * banner. A demo has no accounts of its own, so it lists the Garmin connector only,
 * behind the Garmin switch.
 */
export function AccountConnectionsSection() {
  const { isDark } = useTheme();
  const { t } = useTranslation();
  const isDemoMode = useAuthStore((s) => s.isDemoMode);
  const hideDemoBanner = useAuthStore((s) => s.hideDemoBanner);
  const setHideDemoBanner = useAuthStore((s) => s.setHideDemoBanner);
  if (!isDemoMode) return <SourcesList />;

  return (
    <>
      <SettingsCard>
        <SwitchRow
          title={t('settings.hideDemoBanner')}
          description={t('settings.hideDemoBannerHint')}
          value={hideDemoBanner}
          onValueChange={setHideDemoBanner}
          testID="hide-demo-banner-switch"
        />
        <View style={styles.demoContent}>
          <Text style={[styles.demoText, isDark ? styles.demoTextDark : null]}>
            {t('attribution.demoData')}
          </Text>
        </View>
      </SettingsCard>
      <SourcesList only={FfiSourceKind.Garmin} />
    </>
  );
}

const styles = StyleSheet.create({
  demoContent: {
    padding: spacing.md,
  },
  demoText: {
    ...typography.bodyCompact,
    color: colors.textSecondary,
    marginBottom: spacing.md,
  },
  demoTextDark: {
    color: darkColors.textSecondary,
  },
});
