import React from 'react';
import { View, StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import { useTheme } from '@/shared/app';
import { useTranslation } from 'react-i18next';
import { navigateTo } from '@/shared/app/navigation';
import { useWhatsNewStore } from '@/features/settings/stores/WhatsNewStore';
import { colors, darkColors, spacing, typography } from '@/theme';
import { settingsStyles } from './settingsStyles';
import { Row } from '@/shared/ui';

export function FooterSection() {
  const { isDark } = useTheme();
  const { t } = useTranslation();

  return (
    <>
      <Row
        testID="settings-app-tour"
        behaviour="navigate"
        accessibilityLabel={t('settings.appTour')}
        onPress={() => useWhatsNewStore.getState().startTour('tutorial')}
      >
        <View style={styles.toggleInfo}>
          <Text style={[styles.toggleLabel, isDark && settingsStyles.textLight]}>
            {t('settings.appTour')}
          </Text>
          <Text style={[styles.toggleDescription, isDark && styles.toggleDescriptionDark]}>
            {t('settings.appTourDescription')}
          </Text>
        </View>
      </Row>

      <Row
        testID="settings-release-notes"
        behaviour="navigate"
        accessibilityLabel={t('settings.releaseNotes')}
        onPress={() => useWhatsNewStore.getState().startTour('whatsNew')}
      >
        <View style={styles.toggleInfo}>
          <Text style={[styles.toggleLabel, isDark && settingsStyles.textLight]}>
            {t('settings.releaseNotes')}
          </Text>
          <Text style={[styles.toggleDescription, isDark && styles.toggleDescriptionDark]}>
            {t('settings.releaseNotesDescription')}
          </Text>
        </View>
      </Row>

      <Row
        behaviour="navigate"
        accessibilityLabel={t('about.title')}
        onPress={() => navigateTo('/about')}
      >
        <View style={styles.toggleInfo}>
          <Text style={[styles.toggleLabel, isDark && settingsStyles.textLight]}>
            {t('about.title')}
          </Text>
        </View>
      </Row>
    </>
  );
}

const styles = StyleSheet.create({
  toggleInfo: {
    flex: 1,
    marginRight: spacing.md,
  },
  toggleLabel: {
    ...typography.bodyBold,
    color: colors.textPrimary,
  },
  toggleDescription: {
    ...typography.bodyCompact,
    color: colors.textSecondary,
    marginTop: spacing.xxs,
  },
  toggleDescriptionDark: {
    color: darkColors.textSecondary,
  },
});
