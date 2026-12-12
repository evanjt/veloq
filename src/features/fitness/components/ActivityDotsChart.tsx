import React, { useMemo, useCallback, useState } from 'react';
import { View, StyleSheet } from 'react-native';
import { useTheme } from '@/shared/app';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import { Group } from '@shopify/react-native-skia';
import { Canvas } from '@/shared/ui/SkiaCanvas';
import { GestureDetector } from 'react-native-gesture-handler';
import type { SharedValue } from 'react-native-reanimated';
import {
  ChartBar,
  ChartCrosshair,
  ChartSurface,
  type ChartReadingSource,
  daysTable,
  stripSummary,
  useChartGestures,
  withPeriod,
  type SummaryDay,
} from '@/shared/charts';
import { chartHeight, colors, darkColors, spacing, iconSize, typography } from '@/theme';
import { sortByDateId } from '@/shared/activity/activityUtils';
import { sportFamilyIcon, sportFamilyLabel } from '@/shared/activity/sportCategories';
import type { DayLoad } from 'veloqrs';
import type { WellnessData } from '@/types';
import { stripMarks, stripKey, markFills, portionGap, noLoadMarkColour } from '../lib/stripMarks';
import { dayLoadReadout } from '../lib/dayLoadReadout';
import { groupColor } from '../lib/dayPillTone';
import { formatShortDate } from '@/shared/format/format';
import { Icon, TextLink } from '@/shared/ui';

import { useOpenDayActivities, type DayActivity } from '@/features/activity/light';
import { useLinkedDateSelection } from '../hooks/useLinkedDateSelection';

interface ActivityDotsChartProps {
  /** Wellness data for date alignment */
  data: WellnessData[];
  /** Activities to display as dots, as the engine lists them. */
  activities?: DayActivity[];
  /** Recorded activity load per local day, from the engine. */
  dailyLoads?: DayLoad[];
  height?: number;
  selectedDate?: string | null;
  sharedSelectedIdx?: SharedValue<number>;
  onDateSelect?: (date: string | null) => void;
  onInteractionChange?: (isInteracting: boolean) => void;
  /** The period the plot covers, named in the Show data sheet above the table. */
  periodLabel?: string | undefined;
}

interface DotData {
  x: number;
  date: string;
  activities: DayActivity[];
}

export const ActivityDotsChart = React.memo(function ActivityDotsChart({
  data,
  activities = [],
  dailyLoads,
  height = chartHeight.strip,
  selectedDate,
  sharedSelectedIdx,
  onDateSelect,
  onInteractionChange,
  periodLabel,
}: ActivityDotsChartProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const [chartWidth, setChartWidth] = useState(0);
  const openDay = useOpenDayActivities();
  // Build a map of activities by date
  const activitiesByDate = useMemo(() => {
    const map = new Map<string, DayActivity[]>();
    for (const activity of activities) {
      const date = activity.startDateLocal.split('T')[0];
      if (!date) continue;

      let onDay = map.get(date);
      if (!onDay) {
        onDay = [];
        map.set(date, onDay);
      }
      onDay.push(activity);
    }
    return map;
  }, [activities]);

  // Process wellness data and match with activities
  const dotData = useMemo(() => {
    if (!data || data.length === 0) return [];

    const sorted = sortByDateId(data);

    return sorted.map((day, idx) => {
      const dayActivities = activitiesByDate.get(day.id) || [];

      return {
        x: idx,
        date: day.id,
        activities: dayActivities,
      };
    });
  }, [data, activitiesByDate]);

  const { externalSelectedIdx, handleSelect, handleInteractionChange } =
    useLinkedDateSelection<DotData>({
      data: dotData,
      selectedDate,
      onDateSelect,
      onInteractionChange,
    });

  // What a screen reader hears and the Show data sheet lists: the days marked, and what fell on each.
  const reading = useMemo<ChartReadingSource>(() => {
    const build = () => {
      const title = t('fitness.daysTrained');
      const days: SummaryDay[] = dotData.map((day) => ({
        label: formatShortDate(day.date),
        key: day.date,
        count: day.activities.length,
        cells: [day.activities.map((activity) => activity.name).join(', ')],
      }));
      return {
        summary: stripSummary(title, days, t),
        table: withPeriod(
          daysTable(title, [t('charts.column.date'), t('charts.column.activities')], days),
          periodLabel
        ),
      };
    };
    return { hasRows: dotData.some((day) => day.activities.length > 0), read: build };
  }, [dotData, periodLabel, t]);

  const loadByDate = useMemo(
    () => new Map((dailyLoads ?? []).map((d) => [d.date, d])),
    [dailyLoads]
  );

  const describePoint = useCallback(
    (point: DotData) => {
      const [first, ...rest] = point.activities;
      const trained = !first
        ? t('fitness.restDay')
        : rest.length === 0
          ? first.name
          : t('fitness.activitiesCount', { count: point.activities.length });
      const readout = dayLoadReadout(loadByDate.get(point.date));
      const load =
        readout === null
          ? []
          : [
              `${t('metrics.trainingLoad')} ${
                readout.total === null ? t('fitness.loadUnavailable') : readout.total
              }`,
            ];
      return [formatShortDate(point.date), trained, ...load].join(', ');
    },
    [t, loadByDate]
  );

  // A tap on the strip opens the activities of the day under the finger; a drag scrubs.
  const handleTap = useCallback(
    (x: number) => {
      if (dotData.length === 0 || chartWidth <= 0) return;
      const idx = Math.round((x / chartWidth) * (dotData.length - 1));
      const day = dotData[Math.min(Math.max(idx, 0), dotData.length - 1)];
      if (day) void openDay(day.activities);
    },
    [dotData, chartWidth, openDay]
  );

  const { gesture, crosshairStyle, syncBounds, syncXCoords, accessibilityProps } =
    useChartGestures<DotData>({
      data: dotData,
      accessibilityLabel: t('fitness.daysTrained'),
      onSelect: handleSelect,
      onInteractionChange: handleInteractionChange,
      sharedSelectedIdx,
      externalSelectedIdx,
      crosshairMode: 'finger',
      describePoint,
      onTap: handleTap,
    });

  // Letting go of a scrub clears the shared selection, so the chip keeps the last day the
  // scrub pinned while it has activities, and a tap can still open them. A rest day lets go.
  const [heldDate, setHeldDate] = useState<string | null>(null);
  React.useEffect(() => {
    if (!selectedDate) return;
    const day = dotData.find((d) => d.date === selectedDate);
    setHeldDate(day && day.activities.length > 0 ? selectedDate : null);
  }, [selectedDate, dotData]);

  // One mark per active date, constant height, one equal portion per activity.
  const marks = useMemo(() => stripMarks(dotData, chartWidth), [dotData, chartWidth]);

  // Days sit on an even split of the width, so the crosshair can land on one
  // even when the selection came from another chart.
  const dotXCoords = useMemo(
    () => dotData.map((_, idx) => (idx / (dotData.length - 1 || 1)) * chartWidth),
    [dotData, chartWidth]
  );

  React.useEffect(() => {
    syncBounds({ left: 0, right: chartWidth, top: 0, bottom: height });
    syncXCoords(dotXCoords, (x) => x);
  }, [syncBounds, syncXCoords, dotXCoords, chartWidth, height]);

  // Below every hook, so the hook count stays fixed across renders.
  if (dotData.length === 0) {
    return null;
  }

  const mutedColor = noLoadMarkColour(isDark);
  const colorOf = (group: string) => groupColor(group, isDark);
  const mutedTextColor = isDark ? darkColors.textSecondary : colors.textSecondary;
  // The chip stands for the day the scrub or a sibling chart pinned, else the whole range.
  const pinnedDate = selectedDate ?? heldDate;
  const pinned = pinnedDate ? dotData.find((d) => d.date === pinnedDate) : undefined;
  const shown = pinned ? [pinned] : dotData;
  const shownActivities = shown.flatMap((d) => d.activities);
  const shownKey = stripKey(shown);
  const [onlyActivity] = shownActivities;
  const chipText =
    pinned && shownActivities.length === 0
      ? t('fitness.restDay')
      : pinned && shownActivities.length === 1 && onlyActivity
        ? onlyActivity.name
        : t('fitness.activitiesCount', { count: shownActivities.length });
  // A day with activities opens them from a text link; the range total and a rest day only read.
  const openable = pinned && pinned.activities.length > 0 ? pinned : undefined;

  return (
    <View style={styles.container}>
      <View testID="fitness-strip-chip-row" style={styles.chipRow}>
        {openable ? (
          <TextLink
            testID="fitness-strip-chip"
            size="caption"
            label={chipText}
            truncate
            onPress={async () => {
              if (await openDay(openable.activities)) setHeldDate(null);
            }}
          />
        ) : (
          <Text
            testID="fitness-strip-chip"
            numberOfLines={1}
            ellipsizeMode="tail"
            style={[styles.chipText, { color: mutedTextColor }]}
          >
            {chipText}
          </Text>
        )}
        {shownKey.groups.map((group) => (
          <Icon
            key={group}
            testID={`fitness-strip-key-${group}`}
            name={sportFamilyIcon(group)}
            size={iconSize.sm}
            color={colorOf(group)}
            accessibilityLabel={t(sportFamilyLabel(group))}
          />
        ))}
        {shownKey.noLoad ? (
          <Icon
            testID="fitness-strip-key-noLoad"
            name="checkbox-blank-outline"
            size={iconSize.sm}
            color={mutedColor}
            accessibilityLabel={t('fitness.loadUnavailable')}
          />
        ) : null}
      </View>
      <ChartSurface reading={reading} testID="activity-dots-plot" showDataButton={false}>
        <View style={styles.plotRow}>
          <GestureDetector gesture={gesture}>
            <View
              style={[styles.chartWrapper, { height }]}
              testID="activity-dots-surface"
              {...accessibilityProps}
              onLayout={(e) => {
                setChartWidth(e.nativeEvent.layout.width);
              }}
            >
              {chartWidth > 0 && (
                <Canvas style={styles.canvas}>
                  <Group>
                    {marks.map((mark) => {
                      const total = mark.height * height;
                      // The first portion sits on the floor and each next one stacks above it.
                      let bottom = height;
                      const fills = markFills(mark, mutedColor, colorOf);
                      // Stacked portions are parted by the bar gap of surface, not a divider.
                      const gap = portionGap(total, fills.length);
                      const drawn = total - (fills.length - 1) * gap;
                      return fills.map((fill, n) => {
                        const y = bottom;
                        const fillHeight = fill.fraction * drawn;
                        bottom -= fillHeight + gap;
                        return (
                          <ChartBar
                            key={`${mark.dates[0]}-${n}`}
                            x={mark.x + mark.width / 2}
                            from={y}
                            to={y - fillHeight}
                            width={mark.width}
                            color={fill.color}
                            outline={fill.outline}
                          />
                        );
                      });
                    })}
                  </Group>
                </Canvas>
              )}

              {/* Crosshair */}
              <ChartCrosshair style={crosshairStyle} topOffset={0} bottomOffset={0} />
            </View>
          </GestureDetector>
        </View>
      </ChartSurface>
    </View>
  );
});

const styles = StyleSheet.create({
  container: {},
  chipRow: {
    flexDirection: 'row',
    alignItems: 'center',
    // The chip is a link on a day with activities and plain text otherwise, both one caption line, so the plots below stay still while scrubbing.
    minHeight: typography.caption.lineHeight,
    columnGap: spacing.sm,
  },
  chipText: {
    ...typography.caption,
    flexShrink: 1,
    minWidth: 0,
  },
  plotRow: {
    flexDirection: 'row',
  },
  chartWrapper: {
    position: 'relative',
    flex: 1,
  },
  canvas: {
    flex: 1,
  },
});
