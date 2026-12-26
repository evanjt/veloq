/**
 * The header of the routes and the sections list: one row holding the count,
 * the search control, one filter button and whatever the list adds, so
 * the first row of the list sits close to the top of the screen. The filter
 * button opens the sport menu, the sort and the list's kind filters together. The search
 * field opens above the row when the control is tapped, and stays while a query
 * is set. Anything the
 * list needs under the row, a notice or an open filter panel, comes as
 * children.
 */

import { composeAccessibilityLabel } from '@/shared/ui/accessibilityLabel';
import React, { useCallback, useState, type ReactNode } from 'react';
import {
  StyleSheet,
  View,
  useWindowDimensions,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import { i18n } from '@/i18n';

import { useMetricSystem, useTheme } from '@/shared/app';
import { openHistoryRange, useHistoryRangeOffered } from '@/shared/app/historyRange';
import { formatDateOrDash } from '@/shared/format/format';
import {
  Button,
  FitText,
  IconButton,
  InlineNotice,
  SearchBar,
  SelectButton,
  Txt,
  type SelectOption,
  PressTarget,
} from '@/shared/ui';
import { Icon } from '@/shared/ui/Icon';
import { textStyle } from '@/shared/ui/Txt';
import { DENSE_TEXT_SCALE } from '@/shared/ui/DenseText';
import {
  colors,
  darkColors,
  iconSize,
  MIN_TAP_TARGET,
  slopToMinTapTarget,
  spacing,
  stroke,
  typography,
} from '@/theme';
import { SportSelectButton } from './SportSelectButton';
import { NarrowingPanel, type NarrowingBounds } from './NarrowingPanel';
import {
  narrowingChips,
  removeNarrowing,
  NO_NARROWING,
  type Narrowing,
} from '@/features/routes/lib/routesScreenQuery';
import { narrowingLabel } from '@/features/routes/lib/narrowingLabels';

/** The testIDs each list's row and controls carry, written out so a flow's id can be found. */
const TEST_IDS = {
  sections: {
    controlsTestID: 'sections-controls',
    countTestID: 'sections-count',
    searchTestID: 'sections-search',
    sportTestID: 'sections-sport',
    sortTestID: 'sections-sort',
    spanTestID: 'sections-span',
    headerTestID: 'sections-header',
    filtersTestID: 'sections-filters',
  },
  routes: {
    controlsTestID: 'routes-controls',
    countTestID: 'routes-count',
    searchTestID: 'routes-search',
    sportTestID: 'routes-sport',
    sortTestID: 'routes-sort',
    spanTestID: 'routes-span',
    headerTestID: 'routes-header',
    filtersTestID: 'routes-filters',
  },
} as const;

/** The narrowing controls a list offers, and what they hold. */
export interface NarrowingControl {
  value: Narrowing;
  onChange: (next: Narrowing) => void;
  /** Whether a position is held, which Within needs. */
  hasPosition: boolean;
  /** Asks for the position when Within is chosen without one, then applies that many kilometres. */
  onNeedPosition: (km: number) => void;
  bounds: NarrowingBounds;
}

/** The span of activities the engine holds, as the first and last day synced. */
export interface SyncedSpan {
  oldestDate: string | null;
  newestDate: string | null;
}

/** Work the catalogue is doing, or has been told to hold, shown as the header's one notice. */
export interface CatalogueWorkNotice {
  text: string;
  /** True while the work is moving, false while it is owed and held. */
  busy: boolean;
}

/**
 * Tracks whether a list has scrolled off its top, so its header draws the rule
 * under itself only while rows pass beneath it.
 */
export function useListScrolled(): {
  scrolled: boolean;
  onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
} {
  const [scrolled, setScrolled] = useState(false);
  const onScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const next = event.nativeEvent.contentOffset.y > 0;
    setScrolled((prev) => (prev === next ? prev : next));
  }, []);
  return { scrolled, onScroll };
}

interface CatalogueListHeaderProps<S extends string> {
  kind: keyof typeof TEST_IDS;
  searchQuery: string;
  onSearchChange: (text: string) => void;
  searchPlaceholder: string;
  /** Names the control that opens the search field. */
  searchLabel: string;
  countLabel: string;
  /** The synced span, drawn under the count as the control that widens it. */
  span?: SyncedSpan | null | undefined;
  /** The sync or held line, shown only while it holds. */
  workNotice?: CatalogueWorkNotice | null | undefined;
  /** Draws the rule under the header: rows are scrolled beneath it. */
  scrolled?: boolean;
  /** The sports the athlete has activities in, in the order the engine gives. */
  sportOptions: readonly string[];
  sportType: string | undefined;
  /** Called with the sport chosen, or undefined for all sports. Without it there is no menu. */
  onSportChange?: ((next: string | undefined) => void) | undefined;
  /** The sort, offered only when the list has more than one row to order. */
  sort?: { value: S; options: readonly SelectOption<S>[]; onChange: (next: S) => void } | null;
  /** The kind filters the list adds to the panel, under the sport and the sort. */
  filterPanel?: ReactNode;
  /** How many of those kind filters are set, counted on the filter button. */
  kindsSet?: number;
  /** Clears the kind filters; offered beside the sport while the panel is shut. */
  onClearKinds?: (() => void) | undefined;
  /** Nearness, progress, length, time and months, as a panel and removable chips. */
  narrow?: NarrowingControl | undefined;
  /** One plain line under the sort, for an order the list never explains. */
  sortNote?: string | undefined;
  /** Controls that close the row, after the filter button. */
  trailing?: ReactNode;
  children?: ReactNode;
}

export function CatalogueListHeader<S extends string>({
  kind,
  searchQuery,
  onSearchChange,
  searchPlaceholder,
  searchLabel,
  countLabel,
  span,
  workNotice,
  scrolled = false,
  sportOptions,
  sportType,
  onSportChange,
  sort,
  filterPanel,
  kindsSet = 0,
  onClearKinds,
  narrow,
  sortNote,
  trailing,
  children,
}: CatalogueListHeaderProps<S>) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const palette = isDark ? darkColors : colors;
  const ids = TEST_IDS[kind];
  const rangeOffered = useHistoryRangeOffered();
  // Chosen by text size alone, so data never changes the number of lines.
  const stacked = useWindowDimensions().fontScale > DENSE_TEXT_SCALE;
  const [searchOpen, setSearchOpen] = useState(false);
  // A query that is set keeps the field open, so the filter in force is never hidden.
  const searchShown = searchOpen || searchQuery.length > 0;

  // A selected sport the options no longer carry stays in the menu, so it can be cleared.
  const sports =
    sportType === undefined || sportOptions.includes(sportType)
      ? sportOptions
      : [sportType, ...sportOptions];
  // A sport set stays offered even when it is the only one, so it can be cleared.
  const offersSport = onSportChange !== undefined && (sports.length > 1 || sportType !== undefined);

  const offersPanel = offersSport || Boolean(sort) || filterPanel != null || narrow !== undefined;
  const [panelOpen, setPanelOpen] = useState(false);
  const isMetric = useMetricSystem();
  const narrowSet = narrow ? narrowingChips(narrow.value, kind) : [];
  const filtersSet = (sportType !== undefined ? 1 : 0) + kindsSet + narrowSet.length;
  const clearEverything = () => {
    onSportChange?.(undefined);
    onClearKinds?.();
    narrow?.onChange(NO_NARROWING);
  };
  const sportName = sportType === undefined ? null : t(`activityTypes.${sportType}`, sportType);

  const spanText =
    span?.oldestDate && span.newestDate
      ? `${formatDateOrDash(span.oldestDate)} - ${formatDateOrDash(span.newestDate)}`
      : null;
  const countText = (
    <Txt role="bodyCompactBold" testID={ids.countTestID} style={styles.count}>
      {countLabel}
    </Txt>
  );

  return (
    <View
      style={scrolled ? [styles.rule, { borderBottomColor: palette.border }] : undefined}
      testID={ids.headerTestID}
    >
      {searchShown ? (
        <SearchBar
          testID={ids.searchTestID}
          value={searchQuery}
          onChangeText={onSearchChange}
          placeholder={searchPlaceholder}
          autoFocus={searchOpen}
          onBlur={() => setSearchOpen(false)}
          style={styles.searchBar}
        />
      ) : null}
      <View style={stacked ? styles.rowStacked : styles.row} testID={ids.controlsTestID}>
        {spanText === null ? (
          countText
        ) : rangeOffered ? (
          // press-area: the count and its date range, which open the range sheet
          <PressTarget
            testID={ids.spanTestID}
            accessibilityRole="button"
            accessibilityLabel={composeAccessibilityLabel(
              t('routesScreen.expandDateRange'),
              countLabel,
              spanText
            )}
            onPress={openHistoryRange}
            hitSlop={COUNT_CELL_SLOP}
            style={styles.countCell}
          >
            <View style={styles.countColumn}>
              {countText}
              <FitText style={textStyle('caption', 'secondary', isDark)}>{spanText}</FitText>
            </View>
            <Icon name="calendar-expand-horizontal" size={iconSize.sm} color={palette.actionLink} />
          </PressTarget>
        ) : (
          <View testID={ids.spanTestID} style={styles.countCell}>
            <View style={styles.countColumn}>
              {countText}
              <FitText style={textStyle('caption', 'secondary', isDark)}>{spanText}</FitText>
            </View>
          </View>
        )}
        <View style={stacked ? styles.menusStacked : styles.menus}>
          {searchShown ? null : (
            <IconButton
              testID={ids.searchTestID}
              accessibilityLabel={searchLabel}
              variant="ghost"
              onPress={() => setSearchOpen(true)}
            >
              <Icon name="magnify" size={iconSize.md} color={palette.textSecondary} />
            </IconButton>
          )}
          {offersPanel ? (
            <Button
              testID={ids.filtersTestID}
              variant="secondary"
              size="compact"
              icon="filter-variant"
              expanded={panelOpen}
              accessibilityLabel={t(panelOpen ? 'feed.filter.hide' : 'feed.filter.show')}
              label={
                filtersSet > 0
                  ? t('routes.filtersCount', { number: filtersSet })
                  : t('routes.filters')
              }
              onPress={() => setPanelOpen((open) => !open)}
            />
          ) : null}
          {trailing}
        </View>
      </View>
      {offersPanel && panelOpen ? (
        <View style={styles.panel} testID={`${kind}-filter-sheet`}>
          {offersSport ? (
            <SportSelectButton
              testID={ids.sportTestID}
              options={sports.map((type) => ({ type }))}
              selectedType={sportType}
              onSelect={onSportChange}
              size="compact"
              all={{ label: t('routes.allSports'), onSelect: () => onSportChange(undefined) }}
            />
          ) : null}
          {sort ? (
            <SelectButton
              testID={ids.sortTestID}
              size="compact"
              accessibilityLabel={t('routes.sortBy')}
              value={sort.value}
              options={sort.options}
              onChange={sort.onChange}
            />
          ) : null}
        </View>
      ) : null}
      {offersPanel && panelOpen && sort && sortNote ? (
        <Txt role="caption" tone="secondary" testID={`${kind}-sort-note`} style={styles.sortNote}>
          {sortNote}
        </Txt>
      ) : null}
      {offersPanel && panelOpen && narrow ? (
        <NarrowingPanel
          list={kind}
          narrowing={narrow.value}
          onChange={narrow.onChange}
          hasPosition={narrow.hasPosition}
          onNeedPosition={narrow.onNeedPosition}
          bounds={narrow.bounds}
        />
      ) : null}
      {offersPanel && panelOpen ? filterPanel : null}
      {offersPanel &&
      !panelOpen &&
      (sportName !== null || (kindsSet > 0 && onClearKinds) || narrowSet.length > 0) ? (
        <View style={styles.setFilters}>
          {sportName !== null ? (
            <Button
              testID={`${kind}-clear-sport`}
              variant="secondary"
              size="compact"
              icon="close"
              label={sportName}
              accessibilityLabel={t('common.clearFilters')}
              onPress={() => onSportChange?.(undefined)}
            />
          ) : null}
          {kindsSet > 0 && onClearKinds ? (
            <Button
              testID={`${kind}-clear-kinds`}
              variant="secondary"
              size="compact"
              icon="close"
              label={t('routes.filtersCount', { number: kindsSet })}
              accessibilityLabel={t('common.clearFilters')}
              onPress={onClearKinds}
            />
          ) : null}
          {narrow
            ? narrowSet.map((key) => (
                <Button
                  key={key}
                  testID={`${kind}-clear-${key}`}
                  variant="secondary"
                  size="compact"
                  icon="close"
                  label={narrowingLabel(t, key, narrow.value, isMetric, i18n.language)}
                  accessibilityLabel={t('narrow.removeFilter', {
                    filter: narrowingLabel(t, key, narrow.value, isMetric, i18n.language),
                  })}
                  onPress={() => narrow.onChange(removeNarrowing(narrow.value, key))}
                />
              ))
            : null}
          {filtersSet > 1 ? (
            <Button
              testID={`${kind}-clear-all`}
              variant="ghost"
              size="compact"
              label={t('narrow.clearAll')}
              onPress={clearEverything}
            />
          ) : null}
        </View>
      ) : null}
      {workNotice ? (
        <InlineNotice
          testID={workNotice.busy ? 'routes-sync-banner' : 'routes-held-banner'}
          tone="neutral"
          icon={workNotice.busy ? 'sync' : 'pause-circle-outline'}
          title={workNotice.text}
          style={styles.notice}
        />
      ) : null}
      {children}
    </View>
  );
}

/** The count line over the span line, which is what the cell draws. */
const COUNT_CELL_SLOP = slopToMinTapTarget(
  (typography.bodyCompactBold.lineHeight ?? 0) + (typography.caption.lineHeight ?? 0)
);

const styles = StyleSheet.create({
  searchBar: {
    marginHorizontal: spacing.md,
    marginTop: spacing.sm,
  },
  // One line at one height until the controls no longer fit beside the count.
  row: {
    flexDirection: 'row',
    flexWrap: 'nowrap',
    alignItems: 'center',
    gap: spacing.xs,
    minHeight: MIN_TAP_TARGET.android,
    paddingHorizontal: spacing.md,
    marginTop: spacing.xs,
    marginBottom: spacing.xs,
  },
  // Past the dense text size the count sits over the menus, whatever the data.
  rowStacked: {
    flexDirection: 'column',
    alignItems: 'stretch',
    gap: spacing.xs,
    paddingHorizontal: spacing.md,
    marginTop: spacing.xs,
    marginBottom: spacing.xs,
  },
  // The menus never wrap or shrink: the span line under the count truncates first.
  menus: {
    flexDirection: 'row',
    flexWrap: 'nowrap',
    flexShrink: 0,
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: spacing.xs,
  },
  // The count holds its longest text on one line; the span line under it truncates first.
  count: {
    flexShrink: 0,
  },
  panel: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.md,
    marginBottom: spacing.xs,
  },
  sortNote: {
    paddingHorizontal: spacing.md,
    marginBottom: spacing.xs,
  },
  setFilters: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
    paddingHorizontal: spacing.md,
    marginBottom: spacing.xs,
  },
  menusStacked: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.xs,
  },
  rule: {
    borderBottomWidth: stroke.one,
  },
  notice: {
    marginHorizontal: spacing.md,
    marginBottom: spacing.xs,
  },
  countCell: {
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    minHeight: MIN_TAP_TARGET.android,
  },
  countColumn: {
    flexShrink: 1,
  },
});
