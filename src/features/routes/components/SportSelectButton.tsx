/**
 * The sport on a section or route page: a dropdown beside the date range that
 * names the sport on screen and lists every sport the page
 * offers. A page with one sport has nothing to choose, so it states the sport
 * as plain text instead.
 *
 * A list narrowed by sport offers every sport as well, so its menu leads with
 * an entry that clears the sport.
 */

import React from 'react';
import { StyleSheet } from 'react-native';
import type { StyleProp, ViewStyle } from 'react-native';
import { useTranslation } from 'react-i18next';

import { useTheme } from '@/shared/app';
import { getActivityIcon } from '@/shared/activity/activityUtils';
import { FitText, SelectButton } from '@/shared/ui';
import { colors, darkColors, typography } from '@/theme';
import { attemptCountKeys } from '@/features/routes/lib/detailPeek';

export interface SportTypeOption {
  type: string;
  count?: number;
}

interface SportSelectButtonProps {
  /** Every sport offered, in the order the menu lists them. */
  options: readonly SportTypeOption[];
  selectedType: string | undefined;
  onSelect: (type: string) => void;
  /** The entry that clears the sport, first in the menu and on the button while no sport is set. */
  all?: { label: string; onSelect: () => void } | undefined;
  /** Whose page it is: a route's menu counts activities, a section's counts traversals. */
  subject?: 'route' | 'section' | undefined;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

/** The menu value of the entry that clears the sport, which no sport type can take. */
const ALL_SPORTS = '';

export function SportSelectButton({
  options,
  selectedType,
  onSelect,
  all,
  style,
  subject = 'section',
  testID = 'section-sport',
}: SportSelectButtonProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const nameOf = (type: string) => t(`activityTypes.${type}`, type);
  const countKey = attemptCountKeys(subject).count;
  // The page's Peek states the count for the sport on show, so the trigger says the sport only.
  // The menu rows keep each sport's count, which is how one is picked.
  const labelOf = ({ type, count }: SportTypeOption) =>
    count === undefined
      ? nameOf(type)
      : `${t(`activityTypes.${type}`, type)} · ${t(countKey, { count })}`;

  const [only] = options;
  if (only === undefined) return null;
  if (options.length === 1 && all === undefined) {
    return (
      <FitText testID={testID} style={[styles.single, isDark && styles.singleDark, style as never]}>
        {nameOf(only.type)}
      </FitText>
    );
  }
  return (
    <SelectButton
      testID={testID}
      {...(style !== undefined && { style })}
      accessibilityLabel={t('sections.sportFilter')}
      options={[
        ...(all === undefined ? [] : [{ value: ALL_SPORTS, label: all.label }]),
        ...options.map((option) => ({
          value: option.type,
          label: labelOf(option),
          buttonLabel: nameOf(option.type),
          icon: getActivityIcon(option.type),
        })),
      ]}
      value={selectedType ?? (all === undefined ? null : ALL_SPORTS)}
      onChange={(value) => (value === ALL_SPORTS && all ? all.onSelect() : onSelect(value))}
    />
  );
}

const styles = StyleSheet.create({
  single: { ...typography.body, color: colors.textPrimary },
  singleDark: { color: darkColors.textPrimary },
});
