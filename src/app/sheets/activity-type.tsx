import React, { useMemo } from 'react';
import { View, SectionList, StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';

import { useTheme } from '@/shared/app';
import { useSheetRequest } from '@/shared/app/sheetRequest';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';
import {
  colors,
  colorWithOpacity,
  darkColors,
  iconSize,
  ink,
  spacing,
  typography,
  stroke,
  opacity,
  sizes,
} from '@/theme';
import { SportIcon } from '@/shared/activity/SportIcon';
import { useRecordingPreferences } from '@/features/recording';
import {
  SPORT_FAMILY_LABELS,
  SPORT_FAMILY_MEMBERS,
  type SportFamily,
  sportMarkColour,
} from '@/shared/activity/sportCategories';
import type { ActivityType } from '@/types';
import type { ActivityTypeSheetInput } from '@/features/recording';
import { toActivityType } from '@/types';
import { Row, SheetHeader, sheetScrollProps } from '@/shared/ui';
import { goBack } from '@/shared/app/navigation';

/**
 * The activity type picker, a sheet route opened with `openSheet` and answered
 * with the chosen `ActivityType`.
 *
 * Every caller gets the same list: the athlete's recent sports first, then every
 * type under its sport family, as the engine files it. The current type is always
 * listed, under Other when no family holds it, so an activity can always see
 * its own sport. `mode` only chooses the title: `recording` before or during a
 * recording, `review` (default) for a completed or manual activity.
 */

export type { ActivityTypeSheetInput };

type SectionKey = 'recent' | SportFamily;

interface TypeSection {
  key: SectionKey;
  data: ActivityType[];
}

/** The picker's sections, recent first when there are any, each type once per section. */
export function activityTypeSections(
  selectedType: ActivityType | undefined,
  recent: readonly ActivityType[]
): TypeSection[] {
  const sections: TypeSection[] = [];
  const otherRecent = recent.filter((type) => type !== selectedType);
  if (otherRecent.length > 0) sections.push({ key: 'recent', data: otherRecent });
  const listed = new Set<string>();
  for (const [key, types] of Object.entries(SPORT_FAMILY_MEMBERS)) {
    types.forEach((type) => listed.add(type));
    sections.push({ key: key as SportFamily, data: types.map(toActivityType) });
  }
  if (selectedType && !listed.has(selectedType)) {
    sections.find((section) => section.key === 'Other')?.data.push(selectedType);
  }
  return sections;
}

function ActivityTypeSheetContent() {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const { input, resolve } = useSheetRequest<'sheets/activity-type'>();
  const recent = useRecordingPreferences((state) => state.recentActivityTypes);
  const selectedType = input?.selectedType;
  const isRecording = input?.mode === 'recording';
  const sections = useMemo(
    () => activityTypeSections(selectedType, recent),
    [selectedType, recent]
  );
  // The list is bounded at about sixty rows, so it draws them all at once rather than letting
  // a row past the first screen, the selected one included, wait for a scroll to exist. A
  // section list counts a header and a footer per section beside its rows.
  const rowCount = sections.reduce((count, section) => count + section.data.length + 2, 0);

  const textPrimary = isDark ? darkColors.textPrimary : colors.textPrimary;
  const textSecondary = isDark ? darkColors.textSecondary : colors.textSecondary;

  const titleKey = isRecording ? 'recording.changeType' : 'recording.activityType';
  const titleFallback = isRecording ? 'Change activity type' : 'Activity type';

  return (
    <View style={styles.sheet}>
      <SheetHeader
        title={t(titleKey, titleFallback)}
        onCancel={() => goBack()}
        testID="activity-type-sheet"
        cancelTestID="activity-type-cancel"
        style={!isRecording && [styles.headerBordered, isDark && styles.headerBorderedDark]}
      />
      <SectionList
        sections={sections}
        keyExtractor={(item, index) => `${item}-${index}`}
        style={styles.list}
        stickySectionHeadersEnabled={false}
        {...sheetScrollProps}
        initialNumToRender={rowCount}
        renderSectionHeader={({ section }) => (
          <Text
            testID={`activity-type-section-${section.key}`}
            style={[styles.sectionHeader, { color: textSecondary }]}
          >
            {section.key === 'recent'
              ? t('recording.recentTypes')
              : t(SPORT_FAMILY_LABELS[section.key])}
          </Text>
        )}
        renderItem={({ item, section }) => {
          const isSelected = item === selectedType;
          const rowKind = section.key === 'recent' ? 'recent' : 'option';
          return (
            <Row
              testID={`activity-type-${rowKind}-${item}`}
              behaviour="select"
              selected={isSelected}
              accessibilityLabel={t(`activityTypes.${item}`, item)}
              onPress={() => resolve(item)}
            >
              <SportIcon
                type={item}
                size={iconSize.lg}
                color={sportMarkColour(item, isDark)}
                style={styles.icon}
              />
              <Text style={[styles.label, { color: textPrimary }]}>
                {t(`activityTypes.${item}`, item)}
              </Text>
            </Row>
          );
        }}
      />
    </View>
  );
}

export default withScreenBoundary(ActivityTypeSheetContent, 'Activity Type');

const styles = StyleSheet.create({
  sheet: {
    flex: 1,
    paddingBottom: spacing.xl,
  },
  headerBordered: {
    borderBottomWidth: stroke.hairline,
    borderBottomColor: colorWithOpacity(ink.black, opacity.tint3),
  },
  headerBorderedDark: {
    borderBottomColor: darkColors.border,
  },
  list: {
    paddingHorizontal: spacing.sm,
  },
  sectionHeader: {
    ...typography.sectionHeader,
    paddingHorizontal: spacing.sm,
    paddingTop: spacing.md,
    paddingBottom: spacing.xs,
  },
  icon: {
    width: sizes.iconTile,
    textAlign: 'center',
  },
  label: {
    ...typography.body,
    flex: 1,
  },
});
