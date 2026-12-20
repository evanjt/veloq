/**
 * The feed's filter panel, pinned above the list.
 *
 * Open, it is the sport glyph row over buttons for the date, the distance, the duration and the
 * climb, one slider under them at a time, then the library's labels when it has any, and under a filter a footer stating how many activities it leaves. Collapsed, it is one row
 * naming what is set, each chip clearing its own filter and reopening its slider on a tap, with
 * the count on the right. Every filter is additive, and the panel is nothing while none is set
 * and it is shut. The panel has no close control of its own: the search field in the header
 * opens and closes it.
 */

import React, { useCallback, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';

import { useMetricSystem, useTheme } from '@/shared/app';
import {
  climbRateValue,
  formatClimbRate,
  formatDateSpan,
  formatDistance,
  formatDuration,
  formatElevation,
} from '@/shared/format/format';
import { Icon } from '@/shared/ui/Icon';
import { IconButton, ToggleButton } from '@/shared/ui';
import { Stack } from '@/shared/ui/Stack';
import { colors, controlHeight, darkColors, iconSize, layout, spacing, typography } from '@/theme';
import { useImportRunDay } from '../hooks/useImportRunDay';
import { FEED_GROUP_LABELS, type FeedGroup } from '../lib/feedActivityGroups';
import {
  feedFilterChips,
  type FeedFilter,
  type FeedFilterChip,
  type NumericRange,
} from '../lib/feedFilter';
import type { FeedRange } from '../lib/feedRange';
import { FeedFilterChips, FeedLabelChips } from './FeedFilterChips';
import { FilterSliders, type FilterSliderKind, type FilterSliderSpan } from './FilterSliders';
import type { FfiLibraryLabel } from 'veloqrs';

interface FeedFilterPanelProps {
  filter: FeedFilter;
  span: FilterSliderSpan | null | undefined;
  expanded: boolean;
  /** The count of activities the filters leave. */
  matchedCount: number;
  onExpand: () => void;
  onRange: (range: FeedRange | null) => void;
  onDistance: (range: NumericRange | null) => void;
  onDuration: (range: NumericRange | null) => void;
  onClimb: (range: NumericRange | null) => void;
  onClimbPerKm: (range: NumericRange | null) => void;
  onToggleGroup: (group: FeedGroup) => void;
  /** The library's labels with how many activities carry each, the most used first. */
  libraryLabels?: readonly FfiLibraryLabel[] | undefined;
  onToggleLabel: (label: string) => void;
  onClearName: () => void;
  onClearImport: () => void;
}

/** The chips naming what is set, worded for the app language and the athlete's units. */
export function useFeedFilterChips(filter: FeedFilter): FeedFilterChip[] {
  const { t } = useTranslation();
  const isMetric = useMetricSystem();
  const runDay = useImportRunDay(filter.importRun);
  return useMemo(
    () =>
      feedFilterChips(filter, {
        importRun: () =>
          runDay
            ? t('feed.filter.importRun', { date: formatDateSpan(runDay, null) })
            : t('feed.filter.importRunUnknown'),
        date: (range) => formatDateSpan(range.oldest, range.newest),
        distance: (range) =>
          `${formatDistance(range.low, isMetric)} – ${formatDistance(range.high, isMetric)}`,
        duration: (range) => `${formatDuration(range.low)} – ${formatDuration(range.high)}`,
        climb: (range) =>
          t('feed.filter.climbChip', {
            range: `${formatElevation(range.low, isMetric)} – ${formatElevation(range.high, isMetric)}`,
          }),
        climbPerKm: (range) =>
          `${climbRateValue(range.low, isMetric)} – ${formatClimbRate(range.high, isMetric)}`,
        sport: (group) => t(FEED_GROUP_LABELS[group]),
      }),
    [filter, isMetric, runDay, t]
  );
}

export function FeedFilterPanel({
  filter,
  span,
  expanded,
  matchedCount,
  onExpand,
  onRange,
  onDistance,
  onDuration,
  onClimb,
  onClimbPerKm,
  onToggleGroup,
  libraryLabels,
  onToggleLabel,
  onClearName,
  onClearImport,
}: FeedFilterPanelProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();

  const chips = useFeedFilterChips(filter);
  const [openSlider, setOpenSlider] = useState<FilterSliderKind | null>(null);
  const openChip = useCallback(
    (chip: FeedFilterChip) => {
      if (
        chip.kind === 'date' ||
        chip.kind === 'distance' ||
        chip.kind === 'duration' ||
        chip.kind === 'climb' ||
        chip.kind === 'climbPerKm'
      ) {
        setOpenSlider(chip.kind);
      }
      onExpand();
    },
    [onExpand]
  );

  const clearChip = useCallback(
    (chip: FeedFilterChip) => {
      if (chip.kind === 'date') onRange(null);
      else if (chip.kind === 'distance') onDistance(null);
      else if (chip.kind === 'duration') onDuration(null);
      else if (chip.kind === 'climb') onClimb(null);
      else if (chip.kind === 'climbPerKm') onClimbPerKm(null);
      else if (chip.kind === 'sport' && chip.group) onToggleGroup(chip.group);
      else if (chip.kind === 'label' && chip.value !== undefined) onToggleLabel(chip.value);
      else if (chip.kind === 'import') onClearImport();
      else onClearName();
    },
    [
      onRange,
      onDistance,
      onDuration,
      onClimb,
      onClimbPerKm,
      onToggleGroup,
      onToggleLabel,
      onClearName,
      onClearImport,
    ]
  );

  const surface = isDark ? darkColors.surface : colors.surface;
  const quiet = isDark ? darkColors.textSecondary : colors.textSecondary;

  if (!expanded && chips.length === 0) return null;

  if (!expanded) {
    return (
      <View
        testID="home-filter-panel"
        style={[styles.panel, styles.collapsed, { backgroundColor: surface }]}
      >
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          style={styles.chipScroller}
          contentContainerStyle={styles.chipRow}
        >
          {chips.map((chip) => (
            <RemovableChip
              key={`${chip.kind}-${chip.group ?? chip.value ?? ''}`}
              chip={chip}
              onOpen={() => openChip(chip)}
              onClear={clearChip}
              clearLabel={t('feed.filter.clear', { filter: chip.label })}
            />
          ))}
        </ScrollView>
        <Text testID="home-filter-count" style={[styles.count, { color: quiet }]}>
          {t('feed.activitiesCount', { count: matchedCount })}
        </Text>
      </View>
    );
  }

  return (
    <View testID="home-filter-panel" style={[styles.panel, { backgroundColor: surface }]}>
      <FeedFilterChips selected={filter.groups} onSelect={onToggleGroup} />
      <FilterSliders
        testIDPrefix="home-filter"
        span={span}
        range={filter.range}
        distance={filter.distance}
        duration={filter.duration}
        climb={filter.climb}
        climbPerKm={filter.climbPerKm}
        open={openSlider}
        onOpenChange={setOpenSlider}
        onRange={onRange}
        onDistance={onDistance}
        onDuration={onDuration}
        onClimb={onClimb}
        onClimbPerKm={onClimbPerKm}
      />
      {libraryLabels && libraryLabels.length > 0 ? (
        <FeedLabelChips labels={libraryLabels} selected={filter.labels} onToggle={onToggleLabel} />
      ) : null}
      {chips.length > 0 ? (
        <Text testID="home-filter-count" style={[styles.count, { color: quiet }]}>
          {t('feed.activitiesCount', { count: matchedCount })}
        </Text>
      ) : null}
    </View>
  );
}

interface RemovableChipProps {
  chip: FeedFilterChip;
  onOpen: () => void;
  onClear: (chip: FeedFilterChip) => void;
  clearLabel: string;
}

const chipTestID = (chip: FeedFilterChip) =>
  `home-filter-chip-${chip.kind}${chip.group ? `-${chip.group.toLowerCase()}` : ''}${
    chip.value !== undefined ? `-${chip.value.toLowerCase()}` : ''
  }`;

/** A chip naming one filter: a tap reopens its bar and the cross beside it clears it. */
function RemovableChip({ chip, onOpen, onClear, clearLabel }: RemovableChipProps) {
  const { isDark } = useTheme();
  const testID = chipTestID(chip);
  return (
    <Stack row>
      <ToggleButton testID={testID} label={chip.label} selected onPress={onOpen} />
      <IconButton
        testID={`${testID}-clear`}
        variant="ghost"
        compact
        accessibilityLabel={clearLabel}
        onPress={() => onClear(chip)}
      >
        <Icon
          name="close"
          size={iconSize.sm}
          color={isDark ? darkColors.textPrimary : colors.textPrimary}
        />
      </IconButton>
    </Stack>
  );
}

const styles = StyleSheet.create({
  panel: {
    paddingHorizontal: layout.screenPadding,
    paddingBottom: spacing.sm,
    gap: spacing.xs,
  },
  collapsed: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingBottom: 0,
  },
  chipScroller: { flex: 1, flexGrow: 1 },
  chipRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    minHeight: controlHeight.chip,
  },
  count: { ...typography.caption, fontVariant: ['tabular-nums'] },
});
