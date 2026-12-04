import React, { memo } from 'react';
import { View, StyleSheet, Text } from 'react-native';
import { useTheme } from '@/shared/app';
import { useTranslation } from 'react-i18next';
import { colors, darkColors, iconSize, spacing, typography } from '@/theme';
import { settingsStyles } from './settingsStyles';
import { type PrimarySport } from '@/features/fitness';
import { languageLabel } from '@/shared/app/LanguageStore';
import { navigateTo } from '@/shared/app/navigation';
import { type ThemePreference } from '@/shared/app/ThemeProvider';
import {
  type UnitPreference,
  type IntervalsUnitPreferences,
  getIntervalsUnitSystem,
} from '@/shared/app/UnitPreferenceStore';
import { NavRow, ToggleButtonRow } from '@/shared/ui';
import { Icon } from '@/shared/ui/Icon';
import { RowDivider } from '@/shared/ui/RowGroup';

// LanguageChoice from useLanguageStore: 'system' or an explicit locale
type LanguageChoice = string;

interface DisplaySettingsProps {
  themePreference: ThemePreference;
  onThemeChange: (value: string) => void;
  unitPreference: UnitPreference;
  onUnitChange: (value: string) => void;
  intervalsUnitPreference: IntervalsUnitPreferences | null;
  primarySport: PrimarySport;
  onSportChange: (value: string) => void;
  language: LanguageChoice;
}

function DisplaySettingsComponent({
  themePreference,
  onThemeChange,
  unitPreference,
  onUnitChange,
  intervalsUnitPreference,
  primarySport,
  onSportChange,
  language,
}: DisplaySettingsProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();

  return (
    <View style={[settingsStyles.sectionCard, isDark && settingsStyles.sectionCardDark]}>
      {/* Appearance */}
      <View style={styles.subsectionHeader}>
        <Icon
          name="theme-light-dark"
          size={iconSize.md}
          color={isDark ? darkColors.textSecondary : colors.textSecondary}
        />
        <Text style={[styles.subsectionLabel, isDark && settingsStyles.textSecondary]}>
          {t('settings.appearance')}
        </Text>
      </View>
      <View testID="settings-theme-toggle" style={styles.themePickerContainer}>
        <ToggleButtonRow
          value={themePreference}
          onValueChange={onThemeChange}
          options={[
            {
              value: 'system',
              label: t('settings.system'),
              testID: 'theme-button-system',
            },
            {
              value: 'light',
              label: t('settings.light'),
              testID: 'theme-button-light',
            },
            {
              value: 'dark',
              label: t('settings.dark'),
              testID: 'theme-button-dark',
            },
          ]}
        />
      </View>

      <RowDivider inset="edge" />

      {/* Units */}
      <View style={styles.subsectionHeader}>
        <Icon
          name="ruler"
          size={iconSize.md}
          color={isDark ? darkColors.textSecondary : colors.textSecondary}
        />
        <Text style={[styles.subsectionLabel, isDark && settingsStyles.textSecondary]}>
          {t('settings.units')}
        </Text>
      </View>
      <View testID="settings-unit-toggle" style={styles.themePickerContainer}>
        <ToggleButtonRow
          value={unitPreference}
          onValueChange={onUnitChange}
          options={[
            { value: 'auto', label: t('settings.unitsAuto') },
            { value: 'metric', label: t('settings.unitsMetric') },
            { value: 'imperial', label: t('settings.unitsImperial') },
          ]}
        />
      </View>
      {unitPreference === 'auto' ? (
        <Text style={[styles.subsectionHint, isDark && settingsStyles.textSecondary]}>
          {intervalsUnitPreference
            ? t('settings.unitsAutoHintWithIntervals', {
                setting:
                  getIntervalsUnitSystem(intervalsUnitPreference) === 'metric'
                    ? t('settings.unitsMetric')
                    : t('settings.unitsImperial'),
              })
            : t('settings.unitsAutoHint')}
        </Text>
      ) : null}

      <RowDivider inset="edge" />

      {/* Primary sport */}
      <View style={styles.subsectionHeader}>
        <Icon
          name="run"
          size={iconSize.md}
          color={isDark ? darkColors.textSecondary : colors.textSecondary}
        />
        <Text style={[styles.subsectionLabel, isDark && settingsStyles.textSecondary]}>
          {t('settings.primarySport')}
        </Text>
      </View>
      <View style={styles.themePickerContainer}>
        <ToggleButtonRow
          value={primarySport}
          onValueChange={onSportChange}
          options={[
            { value: 'Cycling', label: t('filters.cycling') },
            { value: 'Running', label: t('filters.running') },
            { value: 'Swimming', label: t('filters.swimming') },
          ]}
        />
      </View>

      <RowDivider inset="edge" />

      {/* Language: the list is its own sheet, so the row names the language in use. */}
      <NavRow
        icon="translate"
        title={t('settings.language')}
        subtitle={languageLabel(language).label}
        onPress={() => navigateTo('/sheets/language')}
        testID="settings-language-row"
      />
    </View>
  );
}

// Memoize to prevent re-renders when parent re-renders
export const DisplaySettings = memo(DisplaySettingsComponent);

const styles = StyleSheet.create({
  themePickerContainer: {
    paddingHorizontal: spacing.md,
    paddingTop: spacing.xs,
    paddingBottom: spacing.sm,
  },
  subsectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
    gap: spacing.xs,
  },
  subsectionLabel: {
    ...typography.captionBold,
    color: colors.textSecondary,
  },
  subsectionHint: {
    ...typography.label,
    color: colors.textSecondary,
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.xs,
    textTransform: 'none',
  },
});
