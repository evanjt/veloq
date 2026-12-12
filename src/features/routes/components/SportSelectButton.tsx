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
import type { StyleProp, ViewStyle } from 'react-native';
import { useTranslation } from 'react-i18next';

import { SelectButton, type SelectButtonProps } from '@/shared/ui';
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
  size?: SelectButtonProps<string>['size'];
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
  size,
  testID = 'section-sport',
}: SportSelectButtonProps) {
  const { t } = useTranslation();
  const nameOf = (type: string) => t(`activityTypes.${type}`, type);
  const countKey = attemptCountKeys(subject).count;
  // The page's Peek states the count for the sport on show, so the trigger says the sport only.
  // The menu rows keep each sport's count, which is how one is picked.
  const labelOf = ({ type, count }: SportTypeOption) =>
    count === undefined
      ? nameOf(type)
      : `${t(`activityTypes.${type}`, type)} · ${t(countKey, { count })}`;

  if (options.length === 0) return null;
  // One sport with no All entry leaves nothing to choose, and the Peek states the sport.
  if (options.length === 1 && all === undefined) return null;
  return (
    <SelectButton
      testID={testID}
      {...(size !== undefined && { size })}
      {...(style !== undefined && { style })}
      accessibilityLabel={t('sections.sportFilter')}
      options={[
        ...(all === undefined ? [] : [{ value: ALL_SPORTS, label: all.label }]),
        ...options.map((option) => ({
          value: option.type,
          label: labelOf(option),
          buttonLabel: nameOf(option.type),
          icon: { sport: option.type },
        })),
      ]}
      value={selectedType ?? (all === undefined ? null : ALL_SPORTS)}
      onChange={(value) => (value === ALL_SPORTS && all ? all.onSelect() : onSelect(value))}
    />
  );
}
