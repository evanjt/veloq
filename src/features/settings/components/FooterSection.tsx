import React from 'react';
import { View, StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import { useTheme } from '@/shared/app';
import { useTranslation } from 'react-i18next';
import { navigateTo } from '@/shared/app/navigation';
import { useWhatsNewStore } from '@/features/settings/stores/WhatsNewStore';
import { colors, darkColors, spacing, typography } from '@/theme';
import { Row, Txt } from '@/shared/ui';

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
          <Txt role="bodyBold">{t('settings.appTour')}</Txt>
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
          <Txt role="bodyBold">{t('settings.releaseNotes')}</Txt>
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
          <Txt role="bodyBold">{t('about.title')}</Txt>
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
  toggleDescription: {
    ...typography.bodyCompact,
    color: colors.textSecondary,
    marginTop: spacing.xxs,
  },
  toggleDescriptionDark: {
    color: darkColors.textSecondary,
  },
});
