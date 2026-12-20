import React from 'react';
import { View, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import { spacing } from '@/theme';
import { ToggleButton } from '@/shared/ui';

type HiddenFilters = {
  custom: boolean;
  auto: boolean;
  disabled: boolean;
  unaccepted: boolean;
  wellnessLinks: boolean;
  recentRecords: boolean;
};

interface SectionsListFiltersBarProps {
  customCount: number;
  hiddenFilters: HiddenFilters;
  onFilterPress: (filterType: keyof HiddenFilters) => void;
  trueDisabledCount: number;
  unacceptedAutoCount: number;
  acceptedAutoCount: number;
  /** Whether the wellness link chip shows: only while the correlation card does. */
  wellnessLinksOffered?: boolean | undefined;
  /** The days a record counts as recent over, which the chip names. Absent draws no chip. */
  recentRecordDays?: number | undefined;
}

/**
 * The kind filters, opened from the header's filter button. Each is on or off
 * on its own, so it is a selector chip.
 */
export function SectionsListFiltersBar({
  customCount,
  hiddenFilters,
  onFilterPress,
  trueDisabledCount,
  unacceptedAutoCount,
  acceptedAutoCount,
  wellnessLinksOffered = false,
  recentRecordDays,
}: SectionsListFiltersBarProps) {
  const { t } = useTranslation();

  return (
    <View style={styles.row} testID="sections-filter-panel">
      {recentRecordDays ? (
        <ToggleButton
          testID="sections-filter-recent-records"
          icon="trophy-outline"
          label={t('sections.recentRecords', { days: recentRecordDays })}
          selected={hiddenFilters.recentRecords}
          onPress={() => onFilterPress('recentRecords')}
        />
      ) : null}
      {customCount > 0 && (
        <ToggleButton
          icon="account"
          label={t('routes.customCount', { count: customCount })}
          selected={!hiddenFilters.custom}
          onPress={() => onFilterPress('custom')}
        />
      )}
      {trueDisabledCount > 0 && (
        <ToggleButton
          icon={hiddenFilters.disabled ? 'eye-off' : 'eye'}
          label={t('sections.removedCount', { count: trueDisabledCount })}
          selected={!hiddenFilters.disabled}
          onPress={() => onFilterPress('disabled')}
        />
      )}
      {unacceptedAutoCount > 0 && acceptedAutoCount > 0 && (
        <ToggleButton
          icon="pin"
          label={t('sections.acceptedOnly')}
          selected={hiddenFilters.unaccepted}
          onPress={() => onFilterPress('unaccepted')}
        />
      )}
      {wellnessLinksOffered ? (
        <ToggleButton
          testID="sections-filter-wellness-links"
          icon="heart-pulse"
          label={t('sections.wellnessLinks')}
          selected={hiddenFilters.wellnessLinks}
          onPress={() => onFilterPress('wellnessLinks')}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.md,
    marginTop: spacing.xxs,
    marginBottom: spacing.xs,
  },
});
