import React, { memo } from 'react';
import { View, StyleSheet } from 'react-native';
import { useTheme } from '@/shared/app';
import { useTranslation } from 'react-i18next';
import { colors, darkColors, iconSize, spacing, typography } from '@/theme';
// Not the fitness barrel: it loads this file mid-cycle, before its stores, and the cells read at load.
import {
  PRIMARY_SPORT_FAMILY,
  PRIMARY_SPORT_OF_FAMILY,
  type PrimarySport,
  useHasFitnessSource,
} from '@/features/fitness/light';
import { languageLabel } from '@/shared/app/LanguageStore';
import { navigateTo } from '@/shared/app/navigation';
import { type ThemePreference } from '@/shared/app/ThemeProvider';
import { type UnitPreference, type ResolvedUnitSystem } from '@/shared/app/UnitPreferenceStore';
import { NavRow, ToggleButtonRow, Txt } from '@/shared/ui';
import { Icon } from '@/shared/ui/Icon';
import { RowDivider } from '@/shared/ui/RowGroup';
import { SportIconRow } from '@/shared/ui/SportIconRow';
import { SettingsCard } from './SettingsCard';
import type { FormDisplay } from '../hooks/useFormDisplay';

// LanguageChoice from useLanguageStore: 'system' or an explicit locale
type LanguageChoice = string;

const PRIMARY_SPORT_LABELS = {
  Cycling: 'filters.cycling',
  Running: 'filters.running',
  Swimming: 'filters.swimming',
} as const satisfies Record<PrimarySport, string>;

/** One icon cell per primary sport, in its family's glyph and colour. */
const PRIMARY_SPORT_CELLS = (Object.keys(PRIMARY_SPORT_FAMILY) as PrimarySport[]).map((sport) => ({
  family: PRIMARY_SPORT_FAMILY[sport],
  label: PRIMARY_SPORT_LABELS[sport],
  testID: `settings-primary-sport-${sport}`,
}));

interface DisplaySettingsProps {
  themePreference: ThemePreference;
  onThemeChange: (value: string) => void;
  unitPreference: UnitPreference;
  onUnitChange: (value: string) => void;
  formDisplay: FormDisplay;
  onFormDisplayChange: (value: string) => void;
  /** What `auto` reads form as: the stored profile's flag, null with no profile. */
  profileFormAsPercent: boolean | null;
  /** What `auto` resolved to, from the engine's profile record. */
  resolvedUnitSystem: ResolvedUnitSystem | null;
  primarySport: PrimarySport;
  onSportChange: (value: string) => void;
  language: LanguageChoice;
}

function DisplaySettingsComponent({
  themePreference,
  onThemeChange,
  unitPreference,
  onUnitChange,
  formDisplay,
  onFormDisplayChange,
  profileFormAsPercent,
  resolvedUnitSystem,
  primarySport,
  onSportChange,
  language,
}: DisplaySettingsProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const hasFitnessSource = useHasFitnessSource();

  return (
    <SettingsCard>
      {/* Appearance */}
      <View style={styles.subsectionHeader}>
        <Icon
          name="theme-light-dark"
          size={iconSize.md}
          color={isDark ? darkColors.textSecondary : colors.textSecondary}
        />
        <Txt role="captionBold" tone="secondary">
          {t('settings.appearance')}
        </Txt>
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
        <Txt role="captionBold" tone="secondary">
          {t('settings.units')}
        </Txt>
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
        <Txt tone="secondary" style={styles.subsectionHint}>
          {resolvedUnitSystem?.decidedBy === 'intervals.icu'
            ? t('settings.unitsAutoHintWithIntervals', {
                setting:
                  resolvedUnitSystem.system === 'metric'
                    ? t('settings.unitsMetric')
                    : t('settings.unitsImperial'),
              })
            : t('settings.unitsAutoHint')}
        </Txt>
      ) : null}

      <RowDivider inset="edge" />

      {/* Form: only a library a source brings fitness to has any to write. */}
      {hasFitnessSource ? (
        <>
          <View style={styles.subsectionHeader}>
            <Icon
              name="chart-line"
              size={iconSize.md}
              color={isDark ? darkColors.textSecondary : colors.textSecondary}
            />
            <Txt role="captionBold" tone="secondary">
              {t('settings.formDisplay')}
            </Txt>
          </View>
          <View testID="settings-form-display-toggle" style={styles.themePickerContainer}>
            <ToggleButtonRow
              value={formDisplay}
              onValueChange={onFormDisplayChange}
              options={[
                { value: 'auto', label: t('settings.formDisplayAuto') },
                { value: 'absolute', label: t('settings.formDisplayAbsolute') },
                { value: 'percent', label: t('settings.formDisplayPercent') },
              ]}
            />
          </View>
          {formDisplay === 'auto' ? (
            <Txt tone="secondary" style={styles.subsectionHint}>
              {t('settings.formDisplayAutoHint', {
                setting:
                  profileFormAsPercent === true
                    ? t('settings.formDisplayPercent')
                    : t('settings.formDisplayAbsolute'),
              })}
            </Txt>
          ) : null}
        </>
      ) : null}

      {/* Primary sport: the icon row, with the chosen sport's name beside the heading. */}
      <View style={styles.subsectionHeader}>
        <Icon
          name="run"
          size={iconSize.md}
          color={isDark ? darkColors.textSecondary : colors.textSecondary}
        />
        <Txt role="captionBold" tone="secondary">
          {t('settings.primarySport')}
        </Txt>
        <Txt role="captionBold" tone="secondary" testID="settings-primary-sport-name">
          {t(PRIMARY_SPORT_LABELS[primarySport])}
        </Txt>
      </View>
      <View style={styles.themePickerContainer}>
        <SportIconRow
          cells={PRIMARY_SPORT_CELLS}
          selected={new Set([PRIMARY_SPORT_FAMILY[primarySport]])}
          onToggle={(family) => onSportChange(PRIMARY_SPORT_OF_FAMILY[family] ?? primarySport)}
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
    </SettingsCard>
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
  subsectionHint: {
    ...typography.label,
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.xs,
    textTransform: 'none',
  },
});
