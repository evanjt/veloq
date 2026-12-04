import React, { useCallback, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { settings } from 'veloqrs';

import { useTheme } from '@/shared/app';
import { SelectionRow } from '@/shared/ui';
import { colors, darkColors, spacing, typography } from '@/theme';
import { settingsStyles } from './settingsStyles';

/** The purposes the engine knows, in the order they are offered, with their label keys. */
const PURPOSES = [
  { name: 'lean', label: 'layout.purposeLean' },
  { name: 'racer', label: 'layout.purposeRacer' },
  { name: 'endurance', label: 'layout.purposeEndurance' },
  { name: 'commuter', label: 'layout.purposeCommuter' },
  { name: 'strength', label: 'layout.purposeStrength' },
  { name: 'pool_and_track', label: 'layout.purposePoolAndTrack' },
  { name: 'data', label: 'layout.purposeData' },
] as const;

/**
 * Chooses what the app is used for, which sets every screen's block layout. The engine holds the
 * choice and infers one from the library until the athlete picks, so this reads its state and
 * writes through its command and keeps no copy of the rule.
 */
export function PurposeChooser() {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const [state, setState] = useState(() => settings.getPurposeState());

  const choose = useCallback((name: string) => {
    settings.setPurpose(name);
    setState(settings.getPurposeState());
  }, []);

  if (!state) return null;
  const note = state.custom
    ? t('layout.purposeCustom')
    : state.inferred
      ? t('layout.purposeInferred')
      : null;
  const secondary = isDark ? darkColors.textSecondary : colors.textSecondary;

  return (
    <View
      testID="purpose-chooser"
      style={[settingsStyles.sectionCard, isDark && settingsStyles.sectionCardDark, styles.card]}
    >
      <Text style={[styles.title, { color: isDark ? darkColors.textPrimary : colors.textPrimary }]}>
        {t('layout.purposeTitle')}
      </Text>
      <Text style={[styles.hint, { color: secondary }]}>{t('layout.purposeHint')}</Text>
      {PURPOSES.map(({ name, label }) => (
        <SelectionRow
          key={name}
          testID={`purpose-${name}`}
          selected={state.purpose === name}
          accessibilityLabel={t(label)}
          onPress={() => choose(name)}
        >
          <Text
            style={[styles.label, { color: isDark ? darkColors.textPrimary : colors.textPrimary }]}
          >
            {t(label)}
          </Text>
        </SelectionRow>
      ))}
      {note ? <Text style={[styles.hint, { color: secondary }]}>{note}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { padding: spacing.md, gap: spacing.xs, marginTop: spacing.md },
  title: { ...typography.captionBold },
  hint: { ...typography.label, textTransform: 'none' },
  label: { ...typography.body },
});
