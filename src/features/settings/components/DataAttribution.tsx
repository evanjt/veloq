import React from 'react';
import { View, StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import { useTheme } from '@/shared/app';
import { colors, darkColors, spacing, typography } from '@/theme';

/** Where synced data comes from, and the trademark line. */
export function DataAttribution() {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const palette = isDark ? darkColors : colors;
  const secondary = { color: palette.textSecondary };

  return (
    <View style={styles.content}>
      <Text style={[styles.description, secondary]}>{t('settings.dataSourcesDescription')}</Text>
      <Text style={[styles.trademark, secondary]}>{t('attribution.garminTrademark')}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  content: {
    padding: spacing.md,
  },
  description: {
    ...typography.bodyCompact,
    marginBottom: spacing.md,
  },
  trademark: {
    ...typography.caption,
  },
});
