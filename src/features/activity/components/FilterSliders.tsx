/**
 * The date, distance, duration and climb filters as buttons, one slider under them at a time.
 *
 * Pressing a button shows its slider and hides any other, pressing it again hides it. Climb
 * shows a choice between the total and the climb per kilometre over one bar; both can be set.
 * The buttons stand two by two at phone width and four across on a wide screen. A button
 * whose filter is set draws selected and speaks its value, and reports whether its slider is
 * expanded. The date slider carries the date presets, which belong to no other slider. Every
 * test id starts with the prefix the caller gives, so two screens can hold one each.
 */

import React, { useCallback, useMemo, useState } from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';

import { useMetricSystem, useTheme } from '@/shared/app';
import {
  formatDateSpan,
  formatDistance,
  formatDuration,
  formatElevation,
  formatClimbRate,
  epochDayKeyUtc,
} from '@/shared/format/format';
import { formatLocalDate } from '@/shared/time/localDay';
import { ToggleButton } from '@/shared/ui';
import { Stack } from '@/shared/ui/Stack';
import { RangeBar } from '@/shared/ui/RangeBar';
import type { RangeScale } from '@/shared/math/trimRange';
import { addDaysToDay } from '@/shared/time/startDate';
import { colors, darkColors, spacing, typography } from '@/theme';
import type { FfiFeedFigure } from 'veloqrs';
import {
  climbBoundsOf,
  measureBounds,
  numericRangeFor,
  type MeasureBounds,
  type NumericRange,
} from '../lib/feedFilter';
import {
  FEED_RANGE_PRESETS,
  feedRangeForPreset,
  sameFeedRange,
  type FeedRange,
  type FeedRangePreset,
} from '../lib/feedRange';
import { FeedRangePresets } from './FeedFilterChips';

/** What the engine reports of the library, any part of which an empty library lacks. */
export interface FilterSliderSpan {
  oldestTs?: number | undefined;
  newestTs?: number | undefined;
  minDistance?: number | undefined;
  maxDistance?: number | undefined;
  minMovingTime?: number | undefined;
  maxMovingTime?: number | undefined;
  /** The lowest and highest of each stored figure, which holds the climb bounds. */
  figures?: readonly { figure: FfiFeedFigure; min: number; max: number }[] | undefined;
}

export type FilterSliderKind = 'date' | 'distance' | 'duration' | 'climb' | 'climbPerKm';

/** The width from which all four buttons fit on one row. */
const FOUR_ACROSS_WIDTH = 600;

interface FilterSlidersProps {
  /** Every test id starts with this: `${prefix}-date-button`, `${prefix}-date`, and so on. */
  testIDPrefix: string;
  span: FilterSliderSpan | null | undefined;
  range: FeedRange | null;
  distance: NumericRange | null;
  duration: NumericRange | null;
  /** Omitted by a screen with no climb filter, which then draws no Climb button. */
  climb?: NumericRange | null;
  climbPerKm?: NumericRange | null;
  /** The slider drawn, or null for none. */
  open: FilterSliderKind | null;
  onOpenChange: (open: FilterSliderKind | null) => void;
  onRange: (range: FeedRange | null) => void;
  onDistance: (range: NumericRange | null) => void;
  onDuration: (range: NumericRange | null) => void;
  onClimb?: (range: NumericRange | null) => void;
  onClimbPerKm?: (range: NumericRange | null) => void;
}

const dayOf = epochDayKeyUtc;

const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/** The width every value cell holds, so the bar between them does not move as a handle does. */
const VALUE_CELL_WIDTH = 76;

interface SliderLineProps {
  testID: string;
  bounds: MeasureBounds;
  value: NumericRange | null;
  format: (value: number) => string;
  lowLabel: string;
  highLabel: string;
  onCommit: (range: NumericRange | null) => void;
  scale?: RangeScale;
}

/** One line: the low value, the bar, the high value. The values follow a handle as it moves. */
function SliderLine({
  testID,
  bounds,
  value,
  format,
  lowLabel,
  highLabel,
  onCommit,
  scale,
}: SliderLineProps) {
  const { isDark } = useTheme();
  const [live, setLive] = useState<NumericRange | null>(null);
  const shown = live ?? value ?? { low: bounds.min, high: bounds.max };
  const commit = useCallback(
    (low: number, high: number) => {
      setLive(null);
      onCommit(numericRangeFor(low, high, bounds));
    },
    [bounds, onCommit]
  );
  const onChange = useCallback((low: number, high: number) => setLive({ low, high }), []);
  const ink = isDark ? darkColors.textPrimary : colors.textPrimary;
  return (
    <Stack row gap="xs" testID={testID}>
      <Text
        testID={`${testID}-low`}
        numberOfLines={1}
        style={[styles.value, styles.lowValue, { color: ink }]}
      >
        {format(shown.low)}
      </Text>
      <View style={styles.bar}>
        <RangeBar
          testID={`${testID}-bar`}
          min={bounds.min}
          max={bounds.max}
          low={shown.low}
          high={shown.high}
          onChange={onChange}
          onCommit={commit}
          formatValue={format}
          lowLabel={lowLabel}
          highLabel={highLabel}
          {...(scale ? { scale } : {})}
        />
      </View>
      <Text
        testID={`${testID}-high`}
        numberOfLines={1}
        style={[styles.value, styles.highValue, { color: ink }]}
      >
        {format(shown.high)}
      </Text>
    </Stack>
  );
}

export function FilterSliders({
  testIDPrefix,
  span,
  range,
  distance,
  duration,
  climb = null,
  climbPerKm = null,
  open,
  onOpenChange,
  onRange,
  onDistance,
  onDuration,
  onClimb,
  onClimbPerKm,
}: FilterSlidersProps) {
  const { t } = useTranslation();
  const isMetric = useMetricSystem();
  const { width } = useWindowDimensions();
  const fourAcross = width >= FOUR_ACROSS_WIDTH;

  const formatDistanceValue = useCallback((m: number) => formatDistance(m, isMetric), [isMetric]);

  const today = formatLocalDate(new Date());
  const selectedPreset = useMemo<FeedRangePreset | null>(
    () =>
      FEED_RANGE_PRESETS.find((preset) =>
        sameFeedRange(range, feedRangeForPreset(preset, today))
      ) ?? null,
    [range, today]
  );
  const selectPreset = useCallback(
    (preset: FeedRangePreset) =>
      onRange(preset === selectedPreset ? null : feedRangeForPreset(preset, today)),
    [onRange, selectedPreset, today]
  );

  const oldestDay = span?.oldestTs !== undefined ? dayOf(span.oldestTs) : null;
  const newestDay = span?.newestTs !== undefined ? dayOf(span.newestTs) : null;
  const dateBounds = useMemo(
    () => (oldestDay && newestDay ? measureBounds(0, daysBetween(oldestDay, newestDay)) : null),
    [oldestDay, newestDay]
  );
  const dateValue = useMemo<NumericRange | null>(
    () =>
      range && oldestDay
        ? {
            low: Math.max(0, daysBetween(oldestDay, range.oldest)),
            high: Math.max(0, daysBetween(oldestDay, range.newest)),
          }
        : null,
    [range, oldestDay]
  );
  const dayLabel = useCallback(
    (index: number) =>
      oldestDay ? formatDateSpan(addDaysToDay(oldestDay, Math.round(index)), null) : '',
    [oldestDay]
  );
  const commitDate = useCallback(
    (next: NumericRange | null) => {
      if (!next || !oldestDay || !newestDay) {
        onRange(null);
        return;
      }
      // The open end follows the calendar, so an activity synced after this read is inside it.
      const newest = next.high >= (dateBounds?.max ?? 0) && newestDay < today ? today : null;
      onRange({
        oldest: addDaysToDay(oldestDay, Math.round(next.low)),
        newest: newest ?? addDaysToDay(oldestDay, Math.round(next.high)),
      });
    },
    [oldestDay, newestDay, dateBounds, today, onRange]
  );

  const distanceBounds = measureBounds(span?.minDistance, span?.maxDistance);
  const durationBounds = measureBounds(span?.minMovingTime, span?.maxMovingTime);

  const climbBounds = climbBoundsOf(span?.figures);
  const formatClimbValue = useCallback((m: number) => formatElevation(m, isMetric), [isMetric]);
  const formatRateValue = useCallback((m: number) => formatClimbRate(m, isMetric), [isMetric]);
  const climbValue = [
    climb ? `${formatClimbValue(climb.low)} – ${formatClimbValue(climb.high)}` : null,
    climbPerKm ? `${formatRateValue(climbPerKm.low)} – ${formatRateValue(climbPerKm.high)}` : null,
  ]
    .filter(Boolean)
    .join(', ');

  const spoken = (title: string, value: string | null) => (value ? `${title}, ${value}` : title);
  const buttons: {
    kind: 'date' | 'distance' | 'duration' | 'climb';
    title: string;
    value: string | null;
    available: boolean;
  }[] = [
    {
      kind: 'date',
      title: t('feed.filter.date'),
      value: range ? formatDateSpan(range.oldest, range.newest) : null,
      // The presets need no span, so the date button is there for a library with none.
      available: true,
    },
    {
      kind: 'distance',
      title: t('feed.filter.distance'),
      value: distance
        ? `${formatDistanceValue(distance.low)} – ${formatDistanceValue(distance.high)}`
        : null,
      available: distanceBounds !== null,
    },
    {
      kind: 'duration',
      title: t('feed.filter.duration'),
      value: duration ? `${formatDuration(duration.low)} – ${formatDuration(duration.high)}` : null,
      available: durationBounds !== null,
    },
    {
      kind: 'climb',
      title: t('feed.filter.climb'),
      value: climbValue || null,
      available:
        onClimb !== undefined &&
        onClimbPerKm !== undefined &&
        (climbBounds.climb !== null || climbBounds.climbPerKm !== null),
    },
  ];

  const climbOpen = open === 'climb' || open === 'climbPerKm';
  const shown =
    buttons.find(
      (button) => button.available && (button.kind === 'climb' ? climbOpen : button.kind === open)
    )?.kind ?? null;
  const pressButton = (kind: 'date' | 'distance' | 'duration' | 'climb') => {
    if (shown === kind) onOpenChange(null);
    else if (kind === 'climb') {
      const perKmFirst = climbBounds.climb === null || (climb === null && climbPerKm !== null);
      onOpenChange(perKmFirst ? 'climbPerKm' : 'climb');
    } else onOpenChange(kind);
  };

  return (
    <View style={styles.sliders}>
      <Stack row gap="xs" style={[styles.buttons, !fourAcross && styles.wrap]}>
        {buttons.map(({ kind, title, value, available }) =>
          available ? (
            <ToggleButton
              key={kind}
              testID={`${testIDPrefix}-${kind}-button`}
              label={title}
              accessibilityLabel={spoken(title, value)}
              selected={value !== null}
              expanded={shown === kind}
              style={fourAcross ? styles.button : styles.halfButton}
              onPress={() => pressButton(kind)}
            />
          ) : null
        )}
      </Stack>
      {shown === 'date' ? (
        <>
          <FeedRangePresets selectedRange={selectedPreset} onSelectRange={selectPreset} />
          {dateBounds ? (
            <SliderLine
              testID={`${testIDPrefix}-date`}
              bounds={dateBounds}
              value={dateValue}
              format={dayLabel}
              lowLabel={t('feed.filter.dateFrom')}
              highLabel={t('feed.filter.dateTo')}
              onCommit={commitDate}
            />
          ) : null}
        </>
      ) : null}
      {shown === 'distance' && distanceBounds ? (
        <SliderLine
          testID={`${testIDPrefix}-distance`}
          bounds={distanceBounds}
          value={distance}
          format={formatDistanceValue}
          lowLabel={t('feed.filter.distanceFrom')}
          highLabel={t('feed.filter.distanceTo')}
          onCommit={onDistance}
          scale="log"
        />
      ) : null}
      {shown === 'duration' && durationBounds ? (
        <SliderLine
          testID={`${testIDPrefix}-duration`}
          bounds={durationBounds}
          value={duration}
          format={formatDuration}
          lowLabel={t('feed.filter.durationFrom')}
          highLabel={t('feed.filter.durationTo')}
          onCommit={onDuration}
          scale="log"
        />
      ) : null}
      {shown === 'climb' ? (
        <>
          <ClimbChoice
            testIDPrefix={testIDPrefix}
            open={open}
            perLabel={t(isMetric ? 'feed.filter.climbPerKm' : 'feed.filter.climbPerMile')}
            totalLabel={t('feed.filter.climbTotal')}
            perAvailable={climbBounds.climbPerKm !== null}
            totalAvailable={climbBounds.climb !== null}
            onOpenChange={onOpenChange}
          />
          {open === 'climb' && climbBounds.climb && onClimb ? (
            <SliderLine
              testID={`${testIDPrefix}-climb`}
              bounds={climbBounds.climb}
              value={climb}
              format={formatClimbValue}
              lowLabel={t('feed.filter.climbFrom')}
              highLabel={t('feed.filter.climbTo')}
              onCommit={onClimb}
              scale="log"
            />
          ) : null}
          {open === 'climbPerKm' && climbBounds.climbPerKm && onClimbPerKm ? (
            <SliderLine
              testID={`${testIDPrefix}-climbPerKm`}
              bounds={climbBounds.climbPerKm}
              value={climbPerKm}
              format={formatRateValue}
              lowLabel={t('feed.filter.climbRateFrom')}
              highLabel={t('feed.filter.climbRateTo')}
              onCommit={onClimbPerKm}
              scale="log"
            />
          ) : null}
        </>
      ) : null}
    </View>
  );
}

interface ClimbChoiceProps {
  testIDPrefix: string;
  open: FilterSliderKind | null;
  totalLabel: string;
  perLabel: string;
  totalAvailable: boolean;
  perAvailable: boolean;
  onOpenChange: (open: FilterSliderKind | null) => void;
}

/** The two figures Climb filters by, one bar showing at a time. */
function ClimbChoice({
  testIDPrefix,
  open,
  totalLabel,
  perLabel,
  totalAvailable,
  perAvailable,
  onOpenChange,
}: ClimbChoiceProps) {
  return (
    <Stack row gap="xs">
      {totalAvailable ? (
        <ToggleButton
          testID={`${testIDPrefix}-climb-choice-total`}
          label={totalLabel}
          selected={open === 'climb'}
          style={styles.button}
          onPress={() => onOpenChange('climb')}
        />
      ) : null}
      {perAvailable ? (
        <ToggleButton
          testID={`${testIDPrefix}-climb-choice-perKm`}
          label={perLabel}
          selected={open === 'climbPerKm'}
          style={styles.button}
          onPress={() => onOpenChange('climbPerKm')}
        />
      ) : null}
    </Stack>
  );
}

const styles = StyleSheet.create({
  sliders: { gap: spacing.xs },
  buttons: { alignItems: 'stretch' },
  button: { flex: 1 },
  wrap: { flexWrap: 'wrap' },
  halfButton: { flexBasis: '48%', flexGrow: 1 },
  // The bar keeps a margin the width of half a handle, so a handle at either end stays inside.
  bar: { flex: 1, paddingHorizontal: spacing.md },
  value: { ...typography.caption, width: VALUE_CELL_WIDTH, fontVariant: ['tabular-nums'] },
  lowValue: { textAlign: 'left' },
  highValue: { textAlign: 'right' },
});
