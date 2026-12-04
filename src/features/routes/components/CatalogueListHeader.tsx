/**
 * The header of the routes and the sections list: the search, then one row
 * holding the count, the sport menu, the sort and whatever the list adds, so
 * the first row of the list sits close to the top of the screen. Anything the
 * list needs under the row, a notice or an open filter panel, comes as
 * children.
 */

import React, { type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';

import { useTheme } from '@/shared/app';
import { SearchBar, SelectButton, type SelectOption } from '@/shared/ui';
import { colors, darkColors, spacing, typography } from '@/theme';
import { SportSelectButton } from './SportSelectButton';

/** The testIDs each list's row and controls carry, written out so a flow's id can be found. */
const TEST_IDS = {
  sections: {
    controlsTestID: 'sections-controls',
    countTestID: 'sections-count',
    sportTestID: 'sections-sport',
    sortTestID: 'sections-sort',
  },
  routes: {
    controlsTestID: 'routes-controls',
    countTestID: 'routes-count',
    sportTestID: 'routes-sport',
    sortTestID: 'routes-sort',
  },
} as const;

interface CatalogueListHeaderProps<S extends string> {
  kind: keyof typeof TEST_IDS;
  searchQuery: string;
  onSearchChange: (text: string) => void;
  searchPlaceholder: string;
  countLabel: string;
  /** The sports the athlete has activities in, in the order the engine gives. */
  sportOptions: readonly string[];
  sportType: string | undefined;
  /** Called with the sport chosen, or undefined for all sports. Without it there is no menu. */
  onSportChange?: ((next: string | undefined) => void) | undefined;
  /** The sort, offered only when the list has more than one row to order. */
  sort?: { value: S; options: readonly SelectOption<S>[]; onChange: (next: S) => void } | null;
  /** Controls that close the row, after the sort. */
  trailing?: ReactNode;
  children?: ReactNode;
}

export function CatalogueListHeader<S extends string>({
  kind,
  searchQuery,
  onSearchChange,
  searchPlaceholder,
  countLabel,
  sportOptions,
  sportType,
  onSportChange,
  sort,
  trailing,
  children,
}: CatalogueListHeaderProps<S>) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const ids = TEST_IDS[kind];

  // A selected sport the options no longer carry stays in the menu, so it can be cleared.
  const sports =
    sportType === undefined || sportOptions.includes(sportType)
      ? sportOptions
      : [sportType, ...sportOptions];
  // A sport set stays offered even when it is the only one, so it can be cleared.
  const offersSport = onSportChange !== undefined && (sports.length > 1 || sportType !== undefined);

  return (
    <>
      <SearchBar
        value={searchQuery}
        onChangeText={onSearchChange}
        placeholder={searchPlaceholder}
        style={styles.searchBar}
      />
      <View style={styles.row} testID={ids.controlsTestID}>
        <Text testID={ids.countTestID} style={[styles.count, isDark && styles.countDark]}>
          {countLabel}
        </Text>
        {offersSport ? (
          <SportSelectButton
            testID={ids.sportTestID}
            options={sports.map((type) => ({ type }))}
            selectedType={sportType}
            onSelect={onSportChange}
            all={{ label: t('routes.allSports'), onSelect: () => onSportChange(undefined) }}
          />
        ) : null}
        {sort ? (
          <SelectButton
            testID={ids.sortTestID}
            accessibilityLabel={t('routes.sortBy')}
            value={sort.value}
            options={sort.options}
            onChange={sort.onChange}
          />
        ) : null}
        {trailing}
      </View>
      {children}
    </>
  );
}

const styles = StyleSheet.create({
  searchBar: {
    marginHorizontal: spacing.md,
    marginTop: spacing.sm,
  },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.md,
    marginTop: spacing.xs,
    marginBottom: spacing.xs,
  },
  count: {
    ...typography.bodyCompactBold,
    color: colors.textPrimary,
    // The count keeps its width and the controls wrap under it, so a long
    // count never breaks inside a word.
    flexGrow: 1,
    flexShrink: 0,
  },
  countDark: {
    color: darkColors.textPrimary,
  },
});
