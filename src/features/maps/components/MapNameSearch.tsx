import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useMetricSystem, useTheme } from '@/shared/app';
import { composeAccessibilityLabel, Row, SearchBar } from '@/shared/ui';
import { Icon } from '@/shared/ui/Icon';
import { formatDistance, formatShortDateWithYear } from '@/shared/format/format';
import { spokenDistance } from '@/shared/format/spoken';
import { wallClockSecondsToLocalDate } from '@/shared/time/startDate';
import { getActivityIcon } from '@/shared/activity/activityUtils';
import {
  getActivityCategory,
  sportFamilyLabel,
  sportMarkColour,
} from '@/shared/activity/sportCategories';
import { colors, darkColors, iconSize, layout, spacing, typography } from '@/theme';
import type { ActivityBoundsItem } from '@/types';
import { NameText } from '@/shared/ui/NameText';

interface MapNameSearchProps {
  needle: string;
  onChangeNeedle: (text: string) => void;
  /** Matches to offer under the field. Empty hides the list. */
  results: ActivityBoundsItem[];
  onChoose: (activityId: string) => void;
  /** A control on the field's line, after it, such as a filter the matches answer to. */
  fieldAccessory?: React.ReactNode;
}

/**
 * The shared search field over the map and the matches it finds, one tap each.
 * Each row carries sport, distance and date so two rides of one name can be
 * told apart. The count and the filters are the sheet's own lines, so the
 * matches carry neither. The matches span the full width, over the field and
 * its accessory alike.
 */
export function MapNameSearch({
  needle,
  onChangeNeedle,
  results,
  onChoose,
  fieldAccessory,
}: MapNameSearchProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const isMetric = useMetricSystem();

  return (
    <View>
      {results.length > 0 && (
        <View style={[styles.results, isDark && styles.surfaceDark]} testID="map-search-results">
          {results.map((a) => {
            const date = formatShortDateWithYear(wallClockSecondsToLocalDate(a.date));
            const distance = formatDistance(a.distance, isMetric);
            const sport = t(sportFamilyLabel(getActivityCategory(a.type)));
            return (
              <Row
                key={a.id}
                testID={`map-search-result-${a.id}`}
                behaviour="act"
                accessibilityLabel={composeAccessibilityLabel(
                  a.name,
                  sport,
                  spokenDistance(a.distance, isMetric),
                  date
                )}
                onPress={() => onChoose(a.id)}
              >
                <Icon
                  testID={`map-search-result-${a.id}-icon`}
                  name={getActivityIcon(a.type)}
                  size={iconSize.md}
                  color={sportMarkColour(a.type, isDark)}
                />
                <NameText style={[styles.resultName, isDark && styles.textOnDark]}>
                  {a.name}
                </NameText>
                <Text style={[styles.resultDetail, isDark && styles.secondaryDark]}>
                  {distance}
                </Text>
                <Text style={[styles.resultDetail, isDark && styles.secondaryDark]}>{date}</Text>
              </Row>
            );
          })}
        </View>
      )}
      <View style={styles.fieldRow}>
        <View style={styles.field}>
          <SearchBar
            value={needle}
            onChangeText={onChangeNeedle}
            placeholder={t('feed.searchPlaceholder')}
            testID="map-search-input"
          />
        </View>
        {fieldAccessory}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  surfaceDark: {
    backgroundColor: darkColors.surface,
  },
  textOnDark: {
    color: colors.textOnFill,
  },
  fieldRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  // The field keeps its share whatever the accessory reads, so a choice there does not move it.
  field: {
    flex: 3,
  },
  results: {
    marginBottom: spacing.sm,
    borderRadius: layout.borderRadiusMd,
    backgroundColor: colors.fillNeutral,
  },
  resultName: {
    ...typography.bodySmall,
    flex: 1,
    color: colors.textPrimary,
  },
  resultDetail: {
    ...typography.bodyCompact,
    color: colors.textSecondary,
  },
  secondaryDark: {
    color: darkColors.textSecondary,
  },
});
