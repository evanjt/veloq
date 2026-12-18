import React, { useCallback, useMemo, useState } from 'react';
import { FlatList, StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import type { ExtendedBodyPart } from 'react-native-body-highlighter';
import { useTranslation } from 'react-i18next';
import type { ParseKeys } from 'i18next';
import type { FfiExercisePickerRow } from 'veloqrs';

import { useTheme } from '@/shared/app';
import { Button, ToggleButton } from '@/shared/ui/Button';
import { useKeyboardUp } from '@/shared/ui/KeyboardClearance';
import { Row } from '@/shared/ui/Row';
import { SearchBar } from '@/shared/ui/SearchBar';
import { useLargeText } from '@/shared/ui/useLargeText';
import { sheetScrollProps } from '@/shared/ui/SheetScrollView';
import { bodyDiagram, colors, darkColors, spacing, typography } from '@/theme';

import { useExercisePicker, type JustDone } from '../hooks/useExercisePicker';
import {
  EMPTY_PICKER_FILTER,
  clearBody,
  holdBody,
  tapBody,
  toggleEquipment,
  type PickerFilterState,
} from '../lib/pickerFilter';
import { muscleName } from '../lib/muscleNames';
import { BodyPairWithLoupe } from './BodyPairWithLoupe';

const BODY_MAX_SCALE = 0.45;

/** What the picker sheet route is opened with. */
export interface ExercisePickerSheetInput {
  gender: 'male' | 'female';
  after: JustDone | null;
}

interface ExercisePickerProps {
  gender: 'male' | 'female';
  /** The exercise just done in a session, whose usual followers lead the list. */
  after?: JustDone | null | undefined;
  /** One tap adds the exercise. */
  onPick: (row: FfiExercisePickerRow) => void;
}

/**
 * Chooses an exercise: equipment chips, the body pair (a first tap selects a region, a
 * second tap in it a muscle, a hold picks a muscle directly), a search field and the engine's
 * list, the athlete's exercises first with how long ago each was done.
 */
export function ExercisePicker({ gender, after = null, onPick }: ExercisePickerProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const palette = isDark ? darkColors : colors;
  const roles = bodyDiagram[isDark ? 'dark' : 'light'];
  const [filter, setFilter] = useState<PickerFilterState>(EMPTY_PICKER_FILTER);
  const data = useExercisePicker(filter, after);
  // The body pair is the tallest thing in the sheet, and with the keyboard up the results below
  // the search field have no room, so the body gives up its space while the keyboard is open.
  const keyboardUp = useKeyboardUp();
  // Past the dense text size the chips and the body fill the first screenful, so search leads.
  const largeText = useLargeText();

  const tappable = useMemo(() => new Set(data.muscles.map((m) => m.slug)), [data.muscles]);
  const bodyData = useMemo<ExtendedBodyPart[]>(
    () =>
      data.muscles
        .filter((m) => m.region === filter.region)
        .map((m) => ({ slug: m.slug as NonNullable<ExtendedBodyPart['slug']>, intensity: 1 })),
    [data.muscles, filter.region]
  );

  const onMuscleTap = useCallback(
    (slug: string) => setFilter((state) => tapBody(state, slug, data.muscles)),
    [data.muscles]
  );
  const onMuscleHold = useCallback(
    (slug: string) => setFilter((state) => holdBody(state, slug, data.muscles)),
    [data.muscles]
  );
  const regionName = filter.region
    ? t(`strength.picker.regions.${filter.region}` as ParseKeys)
    : '';
  const filterLine = filter.muscle ? `${regionName} · ${muscleName(filter.muscle, t)}` : regionName;

  const searchBar = (
    <SearchBar
      testID="picker-search"
      value={filter.query}
      onChangeText={(query) => setFilter((state) => ({ ...state, query }))}
      placeholder={t('strength.picker.searchPlaceholder')}
      style={styles.search}
    />
  );

  return (
    <View style={styles.container}>
      {largeText ? searchBar : null}
      <View style={styles.chips}>
        {data.equipment.map((slug) => {
          const on = filter.equipment.includes(slug);
          return (
            <ToggleButton
              key={slug}
              testID={`picker-equipment-${slug}`}
              label={t(`strength.picker.equipment.${slug}` as ParseKeys)}
              selected={on}
              outlined
              onPress={() => setFilter((state) => toggleEquipment(state, slug))}
            />
          );
        })}
      </View>

      {keyboardUp ? null : (
        <BodyPairWithLoupe
          data={bodyData}
          selectedSlug={filter.muscle}
          gender={gender}
          maxScale={BODY_MAX_SCALE}
          colors={roles.steps}
          onMuscleTap={onMuscleTap}
          onMuscleScrub={onMuscleHold}
          tappableSlugs={tappable}
          accessibilityLabel={t('strength.picker.bodyHint')}
        />
      )}

      {filter.region ? (
        <Button
          testID="picker-filter-line"
          variant="ghost"
          icon="close"
          label={filterLine}
          accessibilityLabel={t('strength.picker.clearFilter')}
          onPress={() => setFilter(clearBody)}
          style={styles.filterLine}
        />
      ) : (
        <Text style={[styles.hint, { color: palette.textSecondary }]}>
          {t('strength.picker.bodyHint')}
        </Text>
      )}

      {largeText ? null : searchBar}

      <FlatList
        data={data.rows}
        keyExtractor={(row) => `${row.category}-${row.name}`}
        keyboardShouldPersistTaps="handled"
        {...sheetScrollProps}
        ListEmptyComponent={
          <Text style={[styles.hint, { color: palette.textSecondary }]}>
            {t('strength.picker.empty')}
          </Text>
        }
        renderItem={({ item }) => (
          <Row
            testID={`picker-row-${item.labelKey}`}
            behaviour="act"
            accessibilityLabel={[
              item.displayName,
              item.usuallyNext ? t('strength.picker.usuallyNext') : null,
              item.lastDoneDays != null
                ? t('strength.picker.daysAgo', { count: item.lastDoneDays })
                : null,
            ]
              .filter(Boolean)
              .join(', ')}
            onPress={() => onPick(item)}
          >
            <View style={styles.rowName}>
              <Text style={[styles.rowTitle, { color: palette.textPrimary }]}>
                {item.displayName}
              </Text>
              {item.usuallyNext ? (
                <Text style={[styles.rowNote, { color: palette.textSecondary }]}>
                  {t('strength.picker.usuallyNext')}
                </Text>
              ) : null}
            </View>
            {item.lastDoneDays != null ? (
              <Text
                testID={`picker-last-done-${item.labelKey}`}
                style={[styles.rowNote, { color: palette.textSecondary }]}
              >
                {t('strength.picker.daysAgo', { count: item.lastDoneDays })}
              </Text>
            ) : null}
          </Row>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  filterLine: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'center',
  },
  hint: {
    ...typography.caption,
    textAlign: 'center',
    paddingVertical: spacing.sm,
  },
  search: { marginHorizontal: spacing.md, marginBottom: spacing.xs },
  rowName: { flex: 1, gap: spacing.xxs },
  rowTitle: { ...typography.bodyCompact },
  rowNote: { ...typography.caption },
});
