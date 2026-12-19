import { useCallback, useMemo, useRef, useState, useEffect } from 'react';
import {
  View,
  StyleSheet,
  ScrollView,
  useWindowDimensions,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type AccessibilityActionEvent,
  type ScrollViewInstance,
} from 'react-native';
import { useTheme } from '@/shared/app';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { runOnJS, useSharedValue } from 'react-native-reanimated';
import { PREVIEW_HOLD_MS } from '@/shared/ui/holdDurations';
import { useGestureCallback } from '@/shared/ui/useGestureCallback';
import { scrollerEdges, usePagerScrollerGesture } from '@/shared/ui/pagerScrollers';
import { isReduceMotionOn } from '@/shared/ui/reduceMotion';
import { Text } from 'react-native-paper';
import { Txt } from '@/shared/ui/Txt';
import { useTranslation } from 'react-i18next';
import { Picture, Skia } from '@shopify/react-native-skia';
import { Canvas } from '@/shared/ui/SkiaCanvas';
import { RangeCoverage } from 'veloqrs';
import {
  ChartKey,
  ChartShowDataButton,
  ChartSurface,
  daysTable,
  heatmapSummary,
  withPeriod,
  type SummaryDay,
} from '@/shared/charts';
import {
  chartStyles,
  colors,
  darkColors,
  typography,
  spacing,
  contributionRamp,
  layout,
  stroke,
  themePalette,
} from '@/theme';
import type { TrainingCardsRead } from '../hooks/useEngineStats';
import { useWindowCoverage } from '@/shared/native/useRangeCoverage';
import {
  formatDurationHuman,
  formatFullDate,
  formatMonth,
  getIntlLocale,
} from '@/shared/format/format';
import { composeAccessibilityLabel } from '@/shared/ui/accessibilityLabel';
import {
  cellPosition,
  columnYear,
  dateAt,
  positionsOf,
  HEATMAP_CELL_GAP,
  HEATMAP_CELL_SIZE,
  HEATMAP_PITCH,
} from '../lib/heatmapGrid';
import { CardHeader } from '@/shared/ui/CardHeader';
import { StatTile } from '@/shared/ui/StatTile';
import { useCalendarDayPanel, type CalendarPanelCell } from '@/features/fitness';
import { formatLocalDate } from '@/shared/time/localDay';
import { CHART_EMPTY_INLINE, EmptyState } from '@/shared/ui/EmptyState';
import { ErrorState } from '@/shared/ui/ErrorState';
import { DENSE_TEXT_SCALE, denseExtent } from '@/shared/ui/DenseText';
import { ABSENT } from '@/shared/format/absent';
import { PressTarget } from '@/shared/ui/PressTarget';

interface ActivityHeatmapProps {
  /** The card's part of the fitness screen read, which the screen makes once. */
  training: TrainingCardsRead;
  /**
   * False holds the grid's box empty, with no picture recorded and no canvas
   * mounted, so a screen can paint its first frame before the Skia work. The
   * box is the canvas's own size, so drawing it moves nothing. Default true.
   */
  drawn?: boolean;
  /**
   * The day the athlete selects, by a press or by a drag that follows a hold,
   * or null when the selection is cleared. The grid opens nothing: what the
   * day shows is the screen's to say.
   */
  onDaySelect?: ((date: string | null) => void) | undefined;
  /** True from the hold that starts a drag until the finger lifts. */
  onScrubbingChange?: ((scrubbing: boolean) => void) | undefined;
}

/**
 * The legend's bins, intensity 1 to 4, which the engine brackets on the day's
 * total moving time: up to 45 minutes, then 1.5 h, then 2.5 h, then beyond.
 */
const LEGEND_BINS = [
  'stats.dailyTimeUpTo45Minutes',
  'stats.dailyTime45MinutesToOneAndAHalfHours',
  'stats.dailyTimeOneAndAHalfToTwoAndAHalfHours',
  'stats.dailyTimeOverTwoAndAHalfHours',
] as const;

/**
 * What the calendar's one screen-reader element answers: a step to the next or previous active
 * day, and selecting the day it holds.
 */
const DAY_ACTIONS = [{ name: 'increment' }, { name: 'decrement' }, { name: 'activate' }];

/** The weekday rows that carry a name, Monday 0, every other one so they fit. */
const NAMED_ROWS = new Set([0, 2, 4]);

const CELL_SIZE = HEATMAP_CELL_SIZE;
const GRID_HEIGHT = 7 * HEATMAP_PITCH;
/** The fixed column left of the scroll view, wide enough for a four digit year at the cap. */
const GUTTER_WIDTH = denseExtent(typography.captionBold.fontSize, 2.6);
const GUTTER_MARGIN = spacing.xs;

/** A weekday's short name in the app language, Monday 0. */
function weekdayName(row: number): string {
  // 2 January 2023 was a Monday.
  return new Date(2023, 0, 2 + row).toLocaleDateString(getIntlLocale(), {
    weekday: 'short',
  });
}

/** The first column the viewport shows, from the scroll offset. */
/** Cells of the day panel per row at default text size, and at a larger one. */
const PANEL_COLUMNS = 4;
const PANEL_COLUMNS_LARGE_TEXT = 2;
const LARGE_TEXT_SCALE = 1.3;

/**
 * The panel's cells: the same set for every day, four to a row, two at large text, so a
 * value is always in the same place.
 */
function DayCells({ cells }: { cells: CalendarPanelCell[] }) {
  const { fontScale } = useWindowDimensions();
  const columns = fontScale >= LARGE_TEXT_SCALE ? PANEL_COLUMNS_LARGE_TEXT : PANEL_COLUMNS;
  return (
    <View style={styles.panelCells}>
      {cells.map((cell) => (
        <View key={cell.metric} style={{ width: `${100 / columns}%` }}>
          <StatTile
            size="sm"
            figures="tabular"
            label={cell.label}
            value={cell.value}
            testID={`activity-heatmap-day-cell-${cell.metric}`}
          />
        </View>
      ))}
    </View>
  );
}

function columnAt(offset: number): number {
  return Math.floor(Math.max(0, offset) / HEATMAP_PITCH);
}

export function ActivityHeatmap({
  training,
  drawn = true,
  onDaySelect,
  onScrubbingChange,
}: ActivityHeatmapProps) {
  const [highlightDate, setHighlightDate] = useState<string | null>(null);
  // The day the grid scrolls to, set only by what moves the selection away from the finger.
  const [revealDate, setRevealDate] = useState<string | null>(null);
  const [scrubbing, setScrubbing] = useState(false);
  // The selection as the last touch left it, so a tick of a drag over the same cell does nothing
  // and a press reads the current day without rebuilding the day controls.
  const selectedRef = useRef<string | null>(null);
  const select = useCallback(
    (date: string | null) => {
      selectedRef.current = date;
      setHighlightDate(date);
      onDaySelect?.(date);
    },
    [onDaySelect]
  );
  const pressDay = useCallback(
    (date: string) => select(selectedRef.current === date ? null : date),
    [select]
  );
  const setHighlight = useCallback(
    (date: string | null) => {
      select(date);
      setRevealDate(date);
    },
    [select]
  );
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const palette = themePalette(isDark);
  // Level 0 to 4, the engine's bracket of the day's total moving time.
  const intensityColors = contributionRamp[isDark ? 'dark' : 'light'];
  const scrollRef = useRef<ScrollViewInstance>(null);
  // The grid scrolls under a pan on it, and a pan at either end pages the tabs.
  const edges = useSharedValue({ atLeft: false, atRight: true });
  const scrollerGesture = usePagerScrollerGesture(edges);

  // The one interval every part of the card describes, and the days the
  // fitness screen read takes for it. It moves with the local date, so a
  // calendar left open past midnight moves with it. The grid is as wide as
  // the weeks the read draws, from the first day the device holds, at most
  // a year.
  const {
    windows: { heatmap: grid },
    data: { heatmap, calendarOlderOwed },
    isPending,
    error: readError,
    retry,
  } = training;
  const gridWidth = grid.weeks * HEATMAP_PITCH;
  const firstDay = grid.cells[0].date;
  const lastDay = grid.cells[grid.cells.length - 1].date;

  // The engine updates this cache from activity metrics writes and removals.
  // Migration rebuilds it from stored metrics on upgrade. A read that throws
  // leaves the grid empty, and the card says the read failed.
  const days = useMemo(() => {
    const map = new Map<
      string,
      { intensity: number; totalDuration: number; activityCount: number }
    >();
    for (const day of heatmap) map.set(day.date, day);
    return map;
  }, [heatmap]);

  const coverage = useWindowCoverage(firstDay, lastDay);
  // The panel under the grid states the held day, or the latest day while none is held. Its
  // cells are the same for every day, so only the values move while a finger drags.
  const panel = useCalendarDayPanel(
    highlightDate,
    formatLocalDate(grid.first),
    formatLocalDate(grid.last)
  );

  // Flat intensity array for the picture, `col * 7 + row`, and the count of
  // activities on the days drawn. A day whose activities have no moving time
  // has no intensity and still counts.
  const { intensities, totalActivities } = useMemo(() => {
    const intensities = new Uint8Array(grid.weeks * 7);
    let total = 0;
    for (const cell of grid.cells) {
      const day = days.get(cell.date);
      if (!day) continue;
      intensities[cell.col * 7 + cell.row] = day.intensity;
      total += day.activityCount;
    }
    return { intensities, totalActivities: total };
  }, [grid, days]);

  // Names follow the app language. `t` is rebound when the language
  // changes, which is what rebuilds them.
  const labels = useMemo(
    () => ({
      months: grid.monthLabels.map((m) => ({
        ...m,
        name: formatMonth(m.date),
      })),
      weekdays: Array.from({ length: 7 }, (_, row) =>
        NAMED_ROWS.has(row) ? weekdayName(row) : ''
      ),
      range: t('stats.calendarRange', {
        start: formatFullDate(grid.first),
        end: formatFullDate(grid.last),
      }),
    }),
    [grid, t]
  );

  // What a screen reader hears and the Show data sheet lists: every day of the window, and the
  // total moving time the colour stands for on each day that holds one.
  const reading = useMemo(() => {
    const title = t('stats.activityCalendar');
    const summaryDays: SummaryDay[] = grid.cells.map((cell) => {
      const day = days.get(cell.date);
      const total = day && day.totalDuration > 0 ? day.totalDuration : null;
      return {
        label: formatFullDate(cell.date),
        key: cell.date,
        count: day?.activityCount ?? 0,
        value: total,
        cells: [String(day?.activityCount ?? 0), total ? formatDurationHuman(total) : ABSENT],
      };
    });
    return {
      summary: heatmapSummary(title, summaryDays, formatDurationHuman, t),
      table: withPeriod(
        daysTable(
          title,
          [t('charts.column.date'), t('charts.column.activities'), t('stats.dailyTime')],
          summaryDays
        ),
        labels.range
      ),
    };
  }, [grid, days, labels.range, t]);

  const dividerColor = isDark ? darkColors.border : colors.border;

  // Pre-render entire heatmap grid as a single Skia Picture (zero React elements)
  const heatmapPicture = useMemo(() => {
    if (!drawn) return null;
    const recorder = Skia.PictureRecorder();
    const canvas = recorder.beginRecording(Skia.XYWHRect(0, 0, gridWidth, GRID_HEIGHT));
    const paint = Skia.Paint();

    for (const cell of grid.cells) {
      const { x, y } = cellPosition(cell.col, cell.row);
      paint.setColor(Skia.Color(intensityColors[intensities[cell.col * 7 + cell.row]]));
      canvas.drawRRect(Skia.RRectXY(Skia.XYWHRect(x, y, CELL_SIZE, CELL_SIZE), 1, 1), paint);
    }

    // Where January begins: down the gap left of 1 January's column from its
    // row, along the gap above it, and down the gap right of that column to
    // it, so December sits on one side of the line and January on the other.
    const boundary = grid.januaryBoundary;
    if (boundary) {
      const line = Skia.Paint();
      line.setColor(Skia.Color(dividerColor));
      line.setStrokeWidth(1);
      const left = boundary.col * HEATMAP_PITCH - 1;
      const right = left + HEATMAP_PITCH;
      const top = boundary.row * HEATMAP_PITCH - 1;
      if (boundary.row === 0) {
        canvas.drawLine(left, 0, left, GRID_HEIGHT, line);
      } else {
        canvas.drawLine(left, top, left, GRID_HEIGHT, line);
        canvas.drawLine(left, top, right, top, line);
        canvas.drawLine(right, 0, right, top, line);
      }
    }

    return recorder.finishRecordingAsPicture();
  }, [drawn, grid, gridWidth, intensities, intensityColors, dividerColor]);

  // The days with activities, oldest first: what a finger can press on the grid and what the
  // screen reader steps through.
  const activeCells = useMemo(
    () =>
      grid.cells
        .filter((cell) => (days.get(cell.date)?.activityCount ?? 0) > 0)
        .sort((a, b) => a.date.localeCompare(b.date)),
    [grid, days]
  );
  const activeDays = useMemo(() => activeCells.map((cell) => cell.date), [activeCells]);

  // What a day says: its date, its activity count and its total moving time.
  const dayReading = useCallback(
    (date: string) => {
      const day = days.get(date);
      if (!day) return null;
      return composeAccessibilityLabel(
        formatFullDate(date),
        t('stats.activitiesCount', { count: day.activityCount }),
        day.totalDuration > 0
          ? t('stats.dayTotal', {
              duration: formatDurationHuman(day.totalDuration),
            })
          : null
      );
    },
    [days, t]
  );

  // One press target over each active day, so the drawn grid can be pressed. They are hidden
  // from a screen reader, which would otherwise walk one under-sized stop per active day, up to
  // a year of them; it gets the stepped element below instead. Built with the grid, so a
  // scrub's re-render reuses the same elements.
  const dayControls = useMemo(() => {
    if (!drawn) return null;
    return activeCells.map((cell) => {
      const { x, y } = cellPosition(cell.col, cell.row);
      return (
        // press-area: a heatmap cell's hit layer
        <PressTarget
          key={cell.date}
          testID={`activity-heatmap-day-${cell.date}`}
          accessibilityRole="button"
          accessibilityLabel={dayReading(cell.date) ?? undefined}
          onPress={() => pressDay(cell.date)}
          style={[
            styles.dayControl,
            { left: x - HEATMAP_CELL_GAP / 2, top: y - HEATMAP_CELL_GAP / 2 },
          ]}
        />
      );
    });
  }, [drawn, activeCells, dayReading, pressDay]);

  // The active day the screen reader holds: the latest until it steps, and the latest again
  // when the day it stepped to leaves the window.
  const [steppedDay, setSteppedDay] = useState<string | null>(null);
  const heldDay =
    steppedDay !== null && activeDays.includes(steppedDay)
      ? steppedDay
      : (activeDays.at(-1) ?? null);
  const heldReading = heldDay ? dayReading(heldDay) : null;
  const onDayAction = useCallback(
    (event: AccessibilityActionEvent) => {
      if (!heldDay) return;
      const action = event.nativeEvent.actionName;
      if (action === 'activate') {
        select(heldDay);
        return;
      }
      if (action !== 'increment' && action !== 'decrement') return;
      const index = activeDays.indexOf(heldDay) + (action === 'increment' ? 1 : -1);
      const next = activeDays[Math.min(Math.max(index, 0), activeDays.length - 1)];
      if (next === undefined) return;
      setSteppedDay(next);
      // Marked on the grid and scrolled to, for a reader who also looks.
      setHighlight(next);
    },
    [heldDay, activeDays, select, setHighlight]
  );

  // Built once with the grid, off the same layout, so a scrub tick is one
  // lookup rather than a walk of the year.
  const positions = useMemo(() => positionsOf(grid), [grid]);

  const highlightPos = useMemo(
    () => (highlightDate ? (positions.get(highlightDate) ?? null) : null),
    [highlightDate, positions]
  );
  const revealPos = useMemo(
    () => (revealDate ? (positions.get(revealDate) ?? null) : null),
    [revealDate, positions]
  );

  // A hold, then a drag, moves the selection across the cells under the finger. The coordinates
  // are the plot's own, so a scroll under the finger needs no correction. The pager is held at
  // both ends while it runs, since a drag past the grid's edge is not a swipe.
  const beginScrub = useCallback(
    (x: number, y: number) => {
      setScrubbing(true);
      onScrubbingChange?.(true);
      edges.set({ atLeft: false, atRight: false });
      const date = dateAt(grid, x, y);
      if (date) select(date);
    },
    [grid, edges, onScrubbingChange, select]
  );
  const moveScrub = useCallback(
    (x: number, y: number) => {
      const date = dateAt(grid, x, y);
      if (date && date !== selectedRef.current) select(date);
    },
    [grid, select]
  );
  const endScrub = useCallback(() => {
    setScrubbing(false);
    onScrubbingChange?.(false);
  }, [onScrubbingChange]);
  const beginScrubOnJS = useGestureCallback(beginScrub);
  const moveScrubOnJS = useGestureCallback(moveScrub);
  const endScrubOnJS = useGestureCallback(endScrub);
  const scrubGesture = useMemo(
    () =>
      Gesture.Pan()
        .activateAfterLongPress(PREVIEW_HOLD_MS)
        .simultaneousWithExternalGesture(scrollerGesture)
        .onStart((e) => {
          'worklet';
          runOnJS(beginScrubOnJS)(e.x, e.y);
        })
        .onUpdate((e) => {
          'worklet';
          runOnJS(moveScrubOnJS)(e.x, e.y);
        })
        .onFinalize(() => {
          'worklet';
          runOnJS(endScrubOnJS)();
        }),
    [scrollerGesture, beginScrubOnJS, moveScrubOnJS, endScrubOnJS]
  );

  // The year of the leftmost column in view, pinned beside the grid. Before
  // the first scroll event the view sits at its right end, so the column is
  // worked out from the viewport's width. State holds the column, not the
  // offset, so a scroll re-renders only when the column changes.
  const [viewportWidth, setViewportWidth] = useState(0);
  const [scrolledColumn, setScrolledColumn] = useState<number | null>(null);
  const onViewportLayout = useCallback((event: LayoutChangeEvent) => {
    setViewportWidth(event.nativeEvent.layout.width);
  }, []);
  const onScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { contentOffset, layoutMeasurement, contentSize } = event.nativeEvent;
      setScrolledColumn(columnAt(contentOffset.x));
      edges.set(scrollerEdges(contentOffset.x, layoutMeasurement.width, contentSize.width));
    },
    [edges]
  );
  const leftColumn = scrolledColumn ?? columnAt(gridWidth - viewportWidth);
  const pinnedYear = columnYear(grid, leftColumn);

  // Scroll to a day chosen away from the finger.
  useEffect(() => {
    if (revealPos && scrollRef.current) {
      const scrollX = Math.max(0, revealPos.x - 100);
      scrollRef.current.scrollTo({ x: scrollX, animated: !isReduceMotionOn() });
    }
  }, [revealPos]);

  // Show empty state when the drawn range holds nothing. The cache is the
  // source, so an empty grid and no activities are the same thing, and the
  // census says whether that is the account or a range never downloaded.
  if (totalActivities === 0) {
    const notDownloaded = coverage === RangeCoverage.NotFetched;
    return (
      <View style={styles.container}>
        <CardHeader title={t('stats.activityCalendar')} />
        {readError != null ? (
          <ErrorState
            variant="inline"
            error={readError}
            onRetry={retry}
            testID="activity-heatmap-failed"
          />
        ) : isPending ? (
          // Until the first answer there is nothing to say about the range, so
          // the empty's room is held blank and nothing moves when it lands.
          <View style={styles.pending} />
        ) : (
          <EmptyState
            variant="chart"
            title={notDownloaded ? t('stats.rangeNotDownloaded') : t('stats.noActivityData')}
            description={notDownloaded ? undefined : t('stats.completeActivitiesHeatmap')}
          />
        )}
      </View>
    );
  }

  return (
    <View style={styles.container}>
      {/* Header */}
      <CardHeader
        testID="activity-heatmap-header"
        title={t('stats.activityCalendar')}
        subtitle={labels.range}
        accessory={
          <Txt role="caption" tone="secondary" dense testID="activity-heatmap-count">
            {t('stats.activitiesCount', { count: totalActivities })}
          </Txt>
        }
      />

      <View style={styles.body}>
        {/* Fixed gutter: the year in view and the weekday names */}
        <View testID="activity-heatmap-gutter" style={styles.gutter}>
          <View style={styles.monthLabels}>
            <Text
              maxFontSizeMultiplier={DENSE_TEXT_SCALE}
              testID="activity-heatmap-year"
              style={[styles.yearLabel, styles.monthLabelAbsolute, isDark && styles.textLight]}
            >
              {pinnedYear}
            </Text>
          </View>
          {labels.weekdays.map((day, idx) => (
            <Text
              key={idx}
              maxFontSizeMultiplier={DENSE_TEXT_SCALE}
              numberOfLines={1}
              style={[styles.dayLabel, isDark && styles.textDark, { height: HEATMAP_PITCH }]}
            >
              {day}
            </Text>
          ))}
        </View>

        {/* Horizontally scrollable heatmap grid */}
        <GestureDetector gesture={scrollerGesture}>
          <ScrollView
            ref={scrollRef}
            testID="activity-heatmap-scroll"
            focusable={false}
            horizontal
            scrollEnabled={!scrubbing}
            showsHorizontalScrollIndicator={false}
            onLayout={onViewportLayout}
            onScroll={onScroll}
            scrollEventThrottle={16}
            onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: false })}
          >
            {/* The month labels, the highlight and the day controls are placed in the canvas's
                own coordinates, so they share its left to right box. */}
            <View style={chartStyles.plotDirection}>
              {/* Month labels, January carrying its year */}
              <View
                testID="activity-heatmap-months"
                style={[styles.monthLabels, { width: gridWidth }]}
              >
                {labels.months.map((m) =>
                  m.year !== undefined ? (
                    <Text
                      key={m.col}
                      maxFontSizeMultiplier={DENSE_TEXT_SCALE}
                      style={[
                        styles.yearLabel,
                        styles.monthLabelAbsolute,
                        isDark && styles.textLight,
                        { left: m.col * HEATMAP_PITCH },
                      ]}
                    >
                      {m.year}
                    </Text>
                  ) : (
                    <Txt
                      key={m.col}
                      role="caption"
                      tone="secondary"
                      dense
                      style={[styles.monthLabelAbsolute, { left: m.col * HEATMAP_PITCH }]}
                    >
                      {m.name}
                    </Txt>
                  )
                )}
              </View>

              <GestureDetector gesture={scrubGesture}>
                <View>
                  {/* The day controls stay beside the plot rather than in it, so the plot keeps its
                    summary and the stepped days are a stop of their own, and Show data sits under
                    the scroll rather than at its far end. */}
                  <ChartSurface
                    summary={reading.summary}
                    table={reading.table}
                    style={[styles.grid, { width: gridWidth }]}
                    showDataButton={false}
                    testID="activity-heatmap-plot"
                  >
                    {heatmapPicture ? (
                      <Canvas style={[styles.grid, { width: gridWidth }]}>
                        <Picture picture={heatmapPicture} />
                      </Canvas>
                    ) : (
                      <View
                        testID="activity-heatmap-placeholder"
                        style={[styles.grid, { width: gridWidth }]}
                      />
                    )}
                  </ChartSurface>
                  {highlightPos ? (
                    <View
                      testID="activity-heatmap-highlight"
                      style={[
                        styles.highlightCell,
                        {
                          left: highlightPos.x - 2,
                          top: highlightPos.y - 2,
                          width: CELL_SIZE + 4,
                          height: CELL_SIZE + 4,
                          borderColor: palette.actionPrimary,
                        },
                      ]}
                    />
                  ) : null}
                  {dayControls ? (
                    <View
                      style={StyleSheet.absoluteFill}
                      pointerEvents="box-none"
                      importantForAccessibility="no-hide-descendants"
                      accessibilityElementsHidden
                    >
                      {dayControls}
                    </View>
                  ) : null}
                  {drawn && heldReading ? (
                    <View
                      testID="activity-heatmap-days"
                      style={StyleSheet.absoluteFill}
                      pointerEvents="none"
                      accessible
                      accessibilityRole="adjustable"
                      accessibilityLabel={t('stats.activityCalendar')}
                      accessibilityValue={{ text: heldReading }}
                      accessibilityActions={DAY_ACTIONS}
                      onAccessibilityAction={onDayAction}
                    />
                  ) : null}
                </View>
              </GestureDetector>
            </View>
          </ScrollView>
        </GestureDetector>
      </View>
      {
        <View testID="activity-heatmap-day-panel" style={styles.panel}>
          <Txt role="caption" tone="secondary" dense testID="activity-heatmap-day-line">
            {[
              formatFullDate(panel.date),
              t('stats.activitiesCount', { count: days.get(panel.date)?.activityCount ?? 0 }),
              days.get(panel.date)?.totalDuration
                ? formatDurationHuman(days.get(panel.date)?.totalDuration ?? 0)
                : ABSENT,
            ].join(' · ')}
          </Txt>
          <DayCells cells={panel.cells} />
        </View>
      }

      {/* The grid draws what the device holds, so a shorter one says the
            year before it is not all downloaded rather than untrained. */}
      {calendarOlderOwed > 0 && (
        <Text testID="activity-heatmap-older-owed" style={styles.partial}>
          {t('stats.calendarOlderOwed', { count: calendarOlderOwed })}
        </Text>
      )}

      {/* Legend: the measure the colour stands for, and its bins */}
      <View style={styles.legendRow}>
        <View testID="activity-heatmap-legend" style={styles.legend}>
          <Txt role="captionBold" tone="secondary" dense>
            {t('stats.dailyTime')}
          </Txt>
          <ChartKey
            isDark={isDark}
            maxFontSizeMultiplier={DENSE_TEXT_SCALE}
            testID="activity-heatmap-bins"
            entries={LEGEND_BINS.map((key, idx) => ({
              kind: 'cell' as const,
              color: intensityColors[idx + 1],
              size: CELL_SIZE,
              label: t(key),
            }))}
          />
        </View>
        <ChartShowDataButton table={reading.table} testID="activity-heatmap-plot" flush />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {},
  panel: {
    marginTop: spacing.xs,
    rowGap: spacing.xs,
  },
  panelCells: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  partial: {
    ...typography.caption,
    color: colors.textSecondary,
    marginTop: spacing.sm,
  },
  body: {
    flexDirection: 'row',
  },
  grid: {
    height: GRID_HEIGHT,
  },
  gutter: {
    width: GUTTER_WIDTH,
    marginRight: GUTTER_MARGIN,
  },
  textLight: {
    color: colors.textOnFill,
  },
  textDark: {
    color: darkColors.textSecondary,
  },
  // A month name, or its year at January.
  monthLabels: {
    height: typography.caption.lineHeight,
    position: 'relative',
    marginBottom: spacing.xs,
  },
  yearLabel: {
    ...typography.captionBold,
    fontVariant: ['tabular-nums'],
    color: colors.textPrimary,
  },
  monthLabelAbsolute: {
    position: 'absolute',
    bottom: 0,
  },
  dayLabel: {
    ...typography.caption,
    color: colors.textSecondary,
    textAlign: 'right',
    lineHeight: HEATMAP_PITCH,
  },
  legendRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: spacing.sm,
    columnGap: spacing.sm,
    rowGap: spacing.xs,
  },
  legend: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: spacing.sm,
    rowGap: spacing.xs,
  },
  dayControl: {
    position: 'absolute',
    width: HEATMAP_PITCH,
    height: HEATMAP_PITCH,
  },
  highlightCell: {
    position: 'absolute',
    borderRadius: layout.borderRadiusXs,
    borderWidth: stroke.two,
  },
  pending: {
    minHeight: CHART_EMPTY_INLINE,
  },
});
