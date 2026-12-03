import React from 'react';
import { View, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useLanguageStore, languageLabel } from '@/shared/app/LanguageStore';
import { colors, darkColors, layout, spacing, stroke } from '@/theme';
import { useTheme } from '@/shared/app';
import { Button, LanguageList } from '@/shared/ui';

/**
 * The trigger is the shared select button, so it reads like every other choice
 * that opens a list. The list stays `LanguageList`: it holds every language with
 * its regional chips and an iOS settings link, which a menu of six entries cannot.
 */
export const LanguagePicker = React.memo(function LanguagePicker() {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const palette = isDark ? darkColors : colors;

  const language = useLanguageStore((s) => s.language);
  const setLanguage = useLanguageStore((s) => s.setLanguage);
  const [showLanguages, setShowLanguages] = React.useState(false);

  const { label: currentLanguageLabel, isDialect: isDialectSelected } = languageLabel(language);

  const handleLanguageChange = async (value: string) => {
    await setLanguage(value);
    setShowLanguages(false);
  };

  return (
    <>
      {/* Language Selector - top right */}
      <View style={styles.languagePickerContainer}>
        <Button
          testID="login-language-button"
          variant="secondary"
          size="sm"
          icon="translate"
          label={currentLanguageLabel}
          opensMenu
          expanded={showLanguages}
          accessibilityLabel={`${t('settings.language')}: ${currentLanguageLabel}`}
          // A chosen dialect keeps the control outline, and every other language the faint divider.
          style={isDialectSelected ? undefined : { borderColor: palette.border }}
          onPress={() => setShowLanguages(!showLanguages)}
        />
      </View>

      {/* Language Dropdown */}
      {showLanguages ? (
        <View
          style={[
            styles.languageDropdown,
            { backgroundColor: palette.surface, borderColor: palette.border },
          ]}
        >
          <LanguageList language={language} onSelect={handleLanguageChange} />
        </View>
      ) : null}
    </>
  );
});

const styles = StyleSheet.create({
  languagePickerContainer: {
    alignItems: 'flex-end',
    marginBottom: spacing.md,
  },
  languageDropdown: {
    borderRadius: layout.borderRadiusMd,
    marginBottom: spacing.md,
    overflow: 'hidden',
    borderWidth: stroke.one,
  },
});
