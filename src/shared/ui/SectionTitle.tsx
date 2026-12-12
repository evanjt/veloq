/**
 * The title of a screen, of a part of one, or of a group of rows, that stands
 * outside a card or a sheet.
 *
 * It carries the header role at every level, so the headings rotor and heading
 * navigation can skim a long screen by it. `screen` is the one title a screen
 * opens on, `section` a part of it, and `group` the header above a group of rows
 * in a grouped list, one look for every settings-family screen. A card's title
 * and a sheet's title each have their own component.
 *
 * At the `group` level case is presentation: the token uppercases, so the child
 * is the translation as written. A string uppercased in JavaScript can be spelt
 * out letter by letter by a screen reader, and some locales case differently.
 */

import React from 'react';
import { StyleSheet, type StyleProp, type TextStyle } from 'react-native';
import { Text } from 'react-native-paper';

import { useTheme } from '@/shared/app';
import { colors, darkColors, layout, spacing, typography } from '@/theme';

interface SectionTitleProps {
  children: string;
  /**
   * `screen` for the one title a screen opens on, `section` for a part of it,
   * `group` for the header above a group of rows.
   */
  level?: 'screen' | 'section' | 'group';
  /**
   * At the `group` level: on, the header sits at the screen padding above a
   * full-width card; off inside a section that already pads itself. Either way
   * it sits 24 dp below what precedes it and 8 dp above what follows.
   */
  inset?: boolean;
  align?: 'start' | 'center';
  /** Spacing around the title. Size, weight and colour come from the level. */
  style?: StyleProp<TextStyle>;
  testID?: string;
}

export function SectionTitle({
  children,
  level = 'section',
  align = 'start',
  inset = true,
  style,
  testID,
}: SectionTitleProps) {
  const { isDark } = useTheme();
  const palette = isDark ? darkColors : colors;
  return (
    <Text
      accessibilityRole="header"
      testID={testID}
      style={[
        styles[level],
        level === 'group' && inset && styles.groupInset,
        align === 'center' && styles.centred,
        { color: level === 'group' ? palette.textSecondary : palette.textPrimary },
        style,
      ]}
    >
      {children}
    </Text>
  );
}

const styles = StyleSheet.create({
  screen: {
    ...typography.screenTitle,
  },
  section: {
    ...typography.sectionTitle,
  },
  group: {
    ...typography.sectionHeader,
    marginTop: spacing.lg,
    marginBottom: spacing.sm,
  },
  groupInset: {
    marginHorizontal: layout.screenPadding,
  },
  centred: {
    textAlign: 'center',
  },
});
