/**
 * The period picker over the year's days: one block per day, 52 weeks across
 * whatever the library holds, so the control is one size. The chosen period is
 * tinted behind its blocks. A press or a drag selects the day under the finger,
 * and the track names that day in place of the segments until it is cleared.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  I18nManager,
  StyleSheet,
  useWindowDimensions,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import { Picture, Skia } from '@shopify/react-native-skia';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { runOnJS, useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { useTranslation } from 'react-i18next';
import type { HeatmapDay } from 'veloqrs';

import { useOpenDayActivities, type DayActivity } from '@/features/activity/light';
import { useTheme } from '@/shared/app';
import { PERIOD_DAYS } from '@/shared/app/period';
import type { TimeRange } from '@/shared/app/timeRange';
import { useScrubActivation } from '@/shared/charts/useScrubPan';
import { formatDurationHuman, formatShortDateWithWeekday } from '@/shared/format/format';
import { addDaysToDay } from '@/shared/time/startDate';
import { trailingDays } from '@/shared/time/trailingWeeks';
import { useMotion } from '@/shared/ui/reduceMotion';
import { IconButton, PeriodPicker, TextLink, type PeriodPickerOption } from '@/shared/ui';
import { accessibleActions } from '@/shared/ui/accessibleActions';
import { composeAccessibilityLabel } from '@/shared/ui/accessibilityLabel';
import { startsInBackSwipeEdge } from '@/shared/ui/backSwipeEdge';
import { DENSE_TEXT_SCALE } from '@/shared/ui/DenseText';
import { FitText } from '@/shared/ui/FitText';
import { light as lightHaptic } from '@/shared/ui/haptics';
import { PREVIEW_HOLD_MS } from '@/shared/ui/holdDurations';
import { SEGMENT_REACH, SegmentTrackLine } from '@/shared/ui/SegmentedSwitch';
import { Canvas } from '@/shared/ui/SkiaCanvas';
import { useGestureCallback } from '@/shared/ui/useGestureCallback';
import {
  chartStyles,
  contributionRamp,
  contributionTint,
  controlHeight,
  iconSize,
  layout,
  spacing,
  stroke,
  themePalette,
  typography,
} from '@/theme';

import type { TrainingCardsRead } from '../hooks/useEngineStats';
import {
  cellPosition,
  HEATMAP_CELL_GAP,
  HEATMAP_WEEKS,
  nearestCell,
  runRects,
} from '../lib/heatmapGrid';

interface PeriodDayBarProps {
  value: TimeRange;
  options: readonly PeriodPickerOption<TimeRange>[];
  onChange: (value: TimeRange) => void;
  /** The calendar's part of the fitness screen read, which the screen makes once. */
  training: TrainingCardsRead;
  /** Every activity of the longest period, which the day line opens its own from. */
  activities: readonly DayActivity[];
  /** The screen's selected day, whether the grid or a chart set it. */
  selectedDate: string | null;
  onDaySelect: (date: string | null) => void;
  /** True while a drag runs, which holds the page and the pager still. */
  onInteractionChange: (interacting: boolean) => void;
  /** The Monday of a week a chart below chose, whose column the grid outlines. */
  outlinedWeek?: string | null | undefined;
}

/** What a day states: its date, and its activities and moving time when the grid draws it. */
type DayParts = (date: string) => string[];

/** The gap between the track and the grid. */
const GRID_GAP = spacing.xs;
/** The top of the grid's touch area, below what a segment still takes a press on. */
const TOUCH_TOP = Math.max(0, SEGMENT_REACH - GRID_GAP);
/** How far the selected block reaches past its cell on each side: the gap and an edge. */
const MARK_GROWTH = HEATMAP_CELL_GAP + stroke.one;

export function PeriodDayBar({
  value,
  options,
  onChange,
  training,
  activities,
  selectedDate,
  onDaySelect,
  onInteractionChange,
  outlinedWeek = null,
}: PeriodDayBarProps) {
  const { t } = useTranslation();
  const overlayMotion = useMotion('overlay');
  const grid = training.windows.heatmap;
  const { heatmap } = training.data;

  const days = useMemo(() => new Map(heatmap.map((day) => [day.date, day])), [heatmap]);
  const dayParts = useCallback<DayParts>(
    (date) => {
      const drawn = grid.cells.some((cell) => cell.date === date);
      const day = days.get(date);
      return [
        formatShortDateWithWeekday(date),
        ...(drawn ? [t('stats.activitiesCount', { count: day?.activityCount ?? 0 })] : []),
        ...(day && day.totalDuration > 0 ? [formatDurationHuman(day.totalDuration)] : []),
      ];
    },
    [grid, days, t]
  );
  const onDay = useMemo(
    () => (selectedDate ? activities.filter((a) => a.startDateLocal.startsWith(selectedDate)) : []),
    [activities, selectedDate]
  );

  return (
    <View>
      {/* The segments always hold the bar's height, and the day line lies over them. */}
      <View>
        <View
          pointerEvents={selectedDate ? 'none' : 'auto'}
          importantForAccessibility={selectedDate ? 'no-hide-descendants' : 'auto'}
          accessibilityElementsHidden={selectedDate !== null}
          style={selectedDate ? styles.covered : undefined}
        >
          <PeriodPicker
            testID="fitness-range"
            value={value}
            options={options}
            onChange={onChange}
          />
        </View>
        {selectedDate ? (
          <Animated.View
            testID="fitness-range-day-overlay"
            {...overlayMotion}
            style={styles.overlay}
          >
            <DayLine
              text={dayParts(selectedDate).join(' · ')}
              activities={onDay}
              onClear={onDaySelect}
            />
          </Animated.View>
        ) : null}
      </View>
      <DayGrid
        training={training}
        days={days}
        dayParts={dayParts}
        period={value}
        selectedDate={selectedDate}
        onDaySelect={onDaySelect}
        onInteractionChange={onInteractionChange}
        outlinedWeek={outlinedWeek}
      />
    </View>
  );
}

/** The selected day on the segments' own track: a link to its activities, and the way back. */
function DayLine({
  text,
  activities,
  onClear,
}: {
  text: string;
  activities: DayActivity[];
  onClear: (date: null) => void;
}) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const openDay = useOpenDayActivities();
  return (
    <SegmentTrackLine testID="fitness-range-day">
      <View style={styles.dayText}>
        {activities.length > 0 ? (
          <TextLink
            testID="fitness-range-day-line"
            size="caption"
            label={text}
            fit
            onPress={() => void openDay(activities)}
          />
        ) : (
          <FitText
            testID="fitness-range-day-line"
            maxFontSizeMultiplier={DENSE_TEXT_SCALE}
            style={[styles.dayLabel, { color: themePalette(isDark).textPrimary }]}
          >
            {text}
          </FitText>
        )}
      </View>
      <IconButton
        testID="fitness-range-day-clear"
        accessibilityLabel={t('fitnessScreen.clearDay')}
        round={controlHeight.chip}
        style={styles.clear}
        onPress={() => onClear(null)}
      >
        <IconButton.Glyph name="close" size={iconSize.sm} />
      </IconButton>
    </SegmentTrackLine>
  );
}

const DayGrid = React.memo(function DayGrid({
  training,
  days,
  dayParts,
  period,
  selectedDate,
  onDaySelect,
  onInteractionChange,
  outlinedWeek,
}: {
  training: TrainingCardsRead;
  days: ReadonlyMap<string, HeatmapDay>;
  dayParts: DayParts;
  period: TimeRange;
  selectedDate: string | null;
  onDaySelect: (date: string | null) => void;
  onInteractionChange: (interacting: boolean) => void;
  outlinedWeek: string | null;
}) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const theme = isDark ? 'dark' : 'light';
  const ramp = contributionRamp[theme];
  const isRTL = I18nManager.isRTL;
  const grid = training.windows.heatmap;
  const { cells } = grid;
  // A read that has not answered, or failed, knows no day, so it draws none.
  const ready = !training.isPending && training.error == null;

  // The bar fills the page's column, so the window says its size until it is measured.
  const { width: windowWidth } = useWindowDimensions();
  const [measured, setMeasured] = useState<number | null>(null);
  const onLayout = useCallback((event: LayoutChangeEvent) => {
    setMeasured(event.nativeEvent.layout.width);
  }, []);
  const width =
    measured ?? Math.min(windowWidth, layout.maxContentWidth) - 2 * layout.screenPadding;
  const pitch = (width + HEATMAP_CELL_GAP) / HEATMAP_WEEKS;
  const cellSize = pitch - HEATMAP_CELL_GAP;
  const height = 7 * pitch - HEATMAP_CELL_GAP;
  // The newest week sits at the end edge, whatever the library holds before it.
  const start = (HEATMAP_WEEKS - grid.weeks) * pitch;

  const shades = useMemo(
    () => cells.map((cell) => ramp[days.get(cell.date)?.intensity ?? 0]),
    [cells, days, ramp]
  );
  const picture = useMemo(() => {
    if (!ready || measured === null) return null;
    const recorder = Skia.PictureRecorder();
    const canvas = recorder.beginRecording(Skia.XYWHRect(0, 0, width, height));
    const paint = Skia.Paint();
    cells.forEach((cell, index) => {
      const shade = shades[index];
      if (shade === undefined) return;
      const { x, y } = cellPosition(cell.col, cell.row, cellSize);
      paint.setColor(Skia.Color(shade));
      const block = Skia.XYWHRect(start + x, y, cellSize, cellSize);
      canvas.drawRRect(Skia.RRectXY(block, 1, 1), paint);
    });
    return recorder.finishRecordingAsPicture();
  }, [ready, measured, cells, shades, start, cellSize, width, height]);

  const tint = useMemo(() => {
    if (!ready) return [];
    const { oldest } = trailingDays(PERIOD_DAYS[period], grid.last);
    const from = cells.findIndex((cell) => cell.date >= oldest);
    return runRects(from, cells.length - 1, cellSize);
  }, [ready, period, grid, cells, cellSize]);

  // The marked day by its index, moved on the UI thread by a drag and from the screen's day
  // otherwise.
  const selectedIndex = useMemo(
    () => (selectedDate ? cells.findIndex((cell) => cell.date === selectedDate) : -1),
    [cells, selectedDate]
  );
  const marked = useSharedValue(selectedIndex);
  const dragging = useSharedValue(false);
  useEffect(() => {
    if (!dragging.get()) marked.set(selectedIndex);
  }, [selectedIndex, marked, dragging]);

  const markStyle = useAnimatedStyle(() => {
    'worklet';
    const index = marked.get();
    const shade = shades[index];
    if (shade === undefined) return { opacity: 0 };
    return {
      opacity: 1,
      backgroundColor: shade,
      transform: [
        { translateX: start + Math.floor(index / 7) * pitch - MARK_GROWTH },
        { translateY: (index % 7) * pitch - MARK_GROWTH },
      ],
    };
  }, [shades, start, pitch]);

  const selectOnJS = useGestureCallback((index: number) => {
    const cell = cells[index];
    if (cell) onDaySelect(cell.date);
  });
  const dragOnJS = useGestureCallback((active: boolean) => {
    if (active) lightHaptic();
    onInteractionChange(active);
  });
  const scrubPan = useScrubActivation();
  const dayCount = cells.length;
  const gesture = useMemo(() => {
    // The touch area starts below the segments' reach, and runs the other way under a
    // right-to-left layout.
    const mark = (x: number, y: number) => {
      'worklet';
      const index = nearestCell(dayCount, (isRTL ? width - x : x) - start, y + TOUCH_TOP, pitch);
      if (index === marked.get()) return;
      marked.set(index);
      runOnJS(selectOnJS)(index);
    };
    const follow = (pan: ReturnType<typeof scrubPan>) =>
      pan
        .enabled(ready)
        .onStart((e) => {
          'worklet';
          dragging.set(true);
          runOnJS(dragOnJS)(true);
          mark(e.x, e.y);
        })
        .onUpdate((e) => {
          'worklet';
          mark(e.x, e.y);
        })
        // Only a drag that ran ends here: the pan that lost the touch never started.
        .onEnd(() => {
          'worklet';
          dragging.set(false);
          runOnJS(dragOnJS)(false);
        });
    const hold = follow(Gesture.Pan().activateAfterLongPress(PREVIEW_HOLD_MS)).onTouchesDown(
      (e, manager) => {
        'worklet';
        const touch = e.allTouches[0];
        if (touch && startsInBackSwipeEdge(touch.absoluteX, windowWidth, isRTL)) manager.fail();
      }
    );
    const press = Gesture.Tap()
      .enabled(ready)
      .maxDuration(PREVIEW_HOLD_MS)
      .onTouchesDown((e, manager) => {
        'worklet';
        const touch = e.allTouches[0];
        if (touch && startsInBackSwipeEdge(touch.absoluteX, windowWidth, isRTL)) manager.fail();
      })
      .onEnd((e, success) => {
        'worklet';
        if (success) mark(e.x, e.y);
      });
    return Gesture.Race(follow(scrubPan()), hold, press);
  }, [
    scrubPan,
    ready,
    dayCount,
    isRTL,
    width,
    windowWidth,
    start,
    pitch,
    marked,
    dragging,
    selectOnJS,
    dragOnJS,
  ]);

  // The day a screen reader stands on: the selected one, or the newest until one is.
  const heldIndex = selectedIndex >= 0 ? selectedIndex : dayCount - 1;
  const heldDate = cells[heldIndex]?.date;
  // A screen reader's step moves the held day; its default action selects the held day itself.
  const stepDay = (step: number) => {
    const next = cells[Math.min(Math.max(heldIndex + step, 0), cells.length - 1)];
    if (next) onDaySelect(next.date);
  };

  const markSize = cellSize + 2 * MARK_GROWTH;
  // The column of the chosen week: the first drawn day from its Monday to its Sunday.
  const weekColumn = useMemo(() => {
    if (!ready || !outlinedWeek) return -1;
    const sunday = addDaysToDay(outlinedWeek, 6);
    return cells.find((cell) => cell.date >= outlinedWeek && cell.date <= sunday)?.col ?? -1;
  }, [ready, outlinedWeek, cells]);
  return (
    <View testID="fitness-range-grid" onLayout={onLayout} style={[styles.grid, { height }]}>
      <View
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, chartStyles.plotDirection, isRTL && styles.mirrored]}
      >
        {tint.map((rect) => (
          <View
            key={rect.left}
            testID="fitness-range-tint"
            style={[
              styles.placed,
              { ...rect, left: start + rect.left, backgroundColor: contributionTint[theme] },
            ]}
          />
        ))}
        {picture ? (
          <Canvas style={[styles.placed, { width, height }]}>
            <Picture picture={picture} />
          </Canvas>
        ) : null}
        {weekColumn >= 0 ? (
          <View
            testID="fitness-range-week"
            style={[
              styles.week,
              {
                left: start + weekColumn * pitch - MARK_GROWTH,
                width: markSize,
                height: height + 2 * MARK_GROWTH,
                borderColor: themePalette(isDark).textPrimary,
              },
            ]}
          />
        ) : null}
        <Animated.View
          testID="fitness-range-mark"
          style={[
            styles.mark,
            { width: markSize, height: markSize, borderColor: themePalette(isDark).textPrimary },
            markStyle,
          ]}
        />
      </View>
      <GestureDetector gesture={gesture}>
        <View
          testID="fitness-range-days"
          style={styles.touch}
          accessible={ready}
          accessibilityRole="adjustable"
          accessibilityLabel={t('stats.activityCalendar')}
          accessibilityValue={{
            text: heldDate ? composeAccessibilityLabel(...dayParts(heldDate)) : undefined,
          }}
          {...accessibleActions(
            [
              { name: 'increment', run: () => stepDay(1) },
              { name: 'decrement', run: () => stepDay(-1) },
            ],
            () => stepDay(0)
          )}
        />
      </GestureDetector>
    </View>
  );
});

const styles = StyleSheet.create({
  covered: {
    opacity: 0,
  },
  // The line takes the segments' own place and height.
  overlay: {
    ...StyleSheet.absoluteFill,
    justifyContent: 'center',
  },
  grid: {
    marginTop: GRID_GAP,
  },
  mirrored: {
    transform: [{ scaleX: -1 }],
  },
  placed: {
    position: 'absolute',
  },
  week: {
    position: 'absolute',
    top: -MARK_GROWTH,
    borderWidth: stroke.two,
    borderRadius: layout.borderRadiusXs,
  },
  mark: {
    position: 'absolute',
    left: 0,
    top: 0,
    borderWidth: stroke.two,
    borderRadius: layout.borderRadiusXs,
  },
  touch: {
    position: 'absolute',
    top: TOUCH_TOP,
    left: 0,
    right: 0,
    bottom: 0,
  },
  dayText: {
    flex: 1,
    flexDirection: 'row',
    minWidth: 0,
  },
  dayLabel: {
    ...typography.caption,
    flexShrink: 1,
  },
  // The button's square would stand taller than the track's line.
  clear: {
    minWidth: 0,
    minHeight: 0,
  },
});
