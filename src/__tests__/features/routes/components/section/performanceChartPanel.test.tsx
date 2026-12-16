/**
 * Scenario: the section and route charts switch between the attempt scatter and
 * the histogram of the engine's bins, both drawing the same direction.
 * Expected behaviour: the scatter opens first, the histogram draws the bins of
 * the direction on show, and a plot whose data is gone is not offered.
 */

import React from 'react';
import { StyleSheet } from 'react-native';
import { ReduceMotion } from 'react-native-reanimated';
import { act, fireEvent, render, renderHook, within } from '@testing-library/react-native';
import { DashPathEffect, Line, RoundedRect } from '@shopify/react-native-skia';

import { PerformanceChartPanel } from '@/features/routes/components/section/PerformanceChartPanel';
import { AttemptHistogramChart } from '@/features/routes/components/section/AttemptHistogramChart';
import { SectionPerformanceSection } from '@/features/routes/components/section/SectionPerformanceSection';
import { SectionScatterChart } from '@/features/routes/components/section/SectionScatterChart';
import { SectionDeltaChart } from '@/features/routes/components/section/SectionDeltaChart';
import { MapSheetCardContext } from '@/shared/app/MapSheetHost';
import { hostFocusSeq, hostSelection, selectOnMap } from '@/shared/app/mapSelection';
import { openHost, useMapSheetHosts } from '@/shared/app/mapSheetHost';
import {
  MAP_SHEET_HALF_STOP,
  MAP_SHEET_PEEK_STOP,
  useMapSheetStop,
  useMapSheetStops,
} from '@/shared/app/mapSheetStop';
import { SelectButton } from '@/shared/ui';
import { useDebugStore } from '@/features/settings/light';
import type { PerformanceDataPoint } from '@/types';
import type {
  FfiAttemptHistogram,
  FfiAttemptHistograms,
  FfiDirectionDeltas,
  FfiSectionLapCurves,
  FfiSplitSummary,
  FfiGradeAdjusted,
} from 'veloqrs';
import { FfiGradeAdjustedWithheld, FfiOffScale } from 'veloqrs';
import { colourTokens, duration, PERFORMANCE_PLOT_HEIGHT } from '@/theme';
import { layoutViews } from '@/__tests__/__shared__/layoutViews';
import {
  chooseView,
  shownView,
  shownDirection,
  swapDirection,
  viewOffered,
} from '@/__tests__/__shared__/performanceViewMenu';

jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysWithValues());

const mockOpenDetail = jest.fn();
jest.mock('@/shared/app/MapSheetCards', () => ({
  ...jest.requireActual('@/shared/app/MapSheetCards'),
  useOpenDetail: () => mockOpenDetail,
}));

/** An idle scrub reading is hidden from the screen reader, which the queries skip by default. */
const HIDDEN = { includeHiddenElements: true };

const CHART_DATA = Array.from({ length: 6 }, (_, i) => ({
  id: `lap-${i}`,
  activityId: `act-${i}`,
  date: new Date(2026, 5, i + 1),
  speed: 5 + i * 0.1,
  sectionTime: 305 + i * 10,
  sectionDistance: 3000,
  direction: i % 2 === 0 ? 'forward' : 'reverse',
  x: i / 5,
})) as unknown as (PerformanceDataPoint & { x: number })[];

function bins(
  counts: number[],
  startSecs: number,
  binWidthSecs: number,
  extra: Partial<FfiAttemptHistogram> = {}
): FfiAttemptHistogram {
  return {
    startSecs,
    binWidthSecs,
    counts,
    binned: counts.reduce((a, b) => a + b, 0),
    unbinnedOutsideBand: 0,
    ...extra,
  };
}

const FORWARD = bins([3, 2], 300, 30);
const REVERSE = bins([1, 4], 600, 60);
const HISTOGRAMS: FfiAttemptHistograms = {
  forward: FORWARD,
  reverse: REVERSE,
};

// The engine's counts, deliberately not the number of points in the chart data,
// so a count drawn from the points would show.
const FORWARD_STATS = { avgTime: 320, lastActivity: null, count: 12 };
const REVERSE_STATS = { avgTime: 330, lastActivity: null, count: 4 };

function panel(props: Partial<React.ComponentProps<typeof PerformanceChartPanel>> = {}) {
  return (
    <PerformanceChartPanel
      chartData={CHART_DATA}
      activityType="Ride"
      isDark={false}
      bestForwardRecord={{ bestTime: 310, activityDate: new Date(2026, 5, 1) }}
      bestReverseRecord={null}
      bestForwardIsRecord={false}
      bestReverseIsRecord={false}
      forwardStats={FORWARD_STATS}
      reverseStats={REVERSE_STATS}
      trendCurves={{}}
      histograms={HISTOGRAMS}
      {...props}
    />
  );
}

/** The bar props drawn on each render, so a test reads what was placed. */
function captureRects() {
  const drawn: Record<string, unknown>[] = [];
  const rect = RoundedRect as unknown as {
    render: (props: Record<string, unknown>, ref: unknown) => React.ReactNode;
  };
  const original = rect.render;
  jest.spyOn(rect, 'render').mockImplementation((props, ref) => {
    drawn.push(props);
    return original(props, ref);
  });
  return drawn;
}

/** The Line props drawn on each render, so a test reads each mark's stroke. */
function captureLines() {
  const drawn: Record<string, unknown>[] = [];
  const line = Line as unknown as {
    render: (props: Record<string, unknown>, ref: unknown) => React.ReactNode;
  };
  const original = line.render;
  jest.spyOn(line, 'render').mockImplementation((props, ref) => {
    drawn.push(props);
    return original(props, ref);
  });
  return drawn;
}

/** The x a vertical mark is drawn at. */
const markX = (mark: Record<string, unknown>) => (mark.p1 as { x: number }).x;

const isDashed = (mark: Record<string, unknown>) =>
  React.Children.toArray(mark.children as React.ReactNode).some(
    (child) => React.isValidElement(child) && child.type === DashPathEffect
  );

const TOKENS = colourTokens.light;

const barsOf = (drawn: Record<string, unknown>[]) =>
  drawn.filter((r) => r.color === TOKENS['chart-series']);

/** The shortest line a mark across the plot draws, longer than a reticle's tick in a key. */
const MARK_MIN_LENGTH = 24;

/** A line across the plot's height: a mark rather than a key swatch, a reticle tick or a rule. */
const isUpright = (line: Record<string, unknown>) => {
  const p1 = line.p1 as { x: number; y: number };
  const p2 = line.p2 as { x: number; y: number };
  return p1.x === p2.x && Math.abs(p2.y - p1.y) >= MARK_MIN_LENGTH;
};

/** The x half way between the centres of the first two bars, where the first bin ends. */
const firstBinEnd = (bars: Record<string, unknown>[]) => {
  const centre = (bar: Record<string, unknown>) => Number(bar.x) + Number(bar.width) / 2;
  return (centre(bars[0]) + centre(bars[1])) / 2;
};

const thisActivityMarks = (lines: Record<string, unknown>[]) =>
  lines.filter((l) => isUpright(l) && l.color === TOKENS['text-primary']);
const recordMarks = (lines: Record<string, unknown>[]) =>
  lines.filter((l) => isUpright(l) && l.color === TOKENS['achievement-text']);

describe('PerformanceChartPanel', () => {
  afterEach(() => jest.restoreAllMocks());

  vaultIt('shows the trend key only for the direction with a drawn curve', async () => {
    const trend = [
      { time: 1, value: 5, upper: 5.2, lower: 4.8 },
      { time: 2, value: 5.1, upper: 5.3, lower: 4.9 },
    ];
    const tree = await render(panel({ trendCurves: { forwardSpeed: trend } }));

    expect(tree.getByText('sections.legendTrend')).toBeTruthy();

    await swapDirection(tree);
    expect(tree.queryByText('sections.legendTrend')).toBeNull();
  });

  vaultIt('names no direction in the legend, the direction switch does', async () => {
    const tree = await render(panel());
    await swapDirection(tree);
    const legend = within(tree.getByTestId('scatter-legend'));
    expect(legend.queryByText('sections.reverse')).toBeNull();
    expect(legend.queryByText('sections.forward')).toBeNull();
  });

  vaultIt('keys the record only when the plot rings one', async () => {
    const unringed = await render(panel());
    expect(
      within(unringed.getByTestId('scatter-legend')).queryByText('sections.legendRecord')
    ).toBeNull();

    const ringed = CHART_DATA.map((p, i) => (i === 0 ? { ...p, isBest: true } : p));
    const tree = await render(panel({ chartData: ringed }));
    expect(
      within(tree.getByTestId('scatter-legend')).getByText('sections.legendRecord')
    ).toBeTruthy();
  });

  vaultIt('opens on the scatter and switches to the histogram and back', async () => {
    const tree = await render(panel());

    expect(tree.queryByTestId('attempt-histogram')).toBeNull();
    expect(shownView(tree)).toBe('scatter');

    await chooseView(tree, 'histogram');
    expect(tree.getByTestId('attempt-histogram')).toBeTruthy();
    expect(shownView(tree)).toBe('histogram');

    await chooseView(tree, 'scatter');
    expect(tree.queryByTestId('attempt-histogram')).toBeNull();
  });

  it('draws every view and both directions as tabs, and Reverse draws the reverse attempts', async () => {
    const tree = await render(panel());

    const views = within(tree.getByTestId('chart-view'));
    expect(views.getByTestId('chart-view-scatter')).toBeTruthy();
    expect(views.getByTestId('chart-view-histogram')).toBeTruthy();
    expect(views.getByTestId('chart-view-delta')).toBeDisabled();

    const directions = within(tree.getByTestId('section-chart-direction'));
    expect(directions.getByTestId('section-chart-direction-forward')).toBeSelected();
    expect(directions.getByTestId('section-chart-direction-forward')).toHaveTextContent(/12/);
    expect(directions.getByTestId('section-chart-direction-reverse')).toHaveTextContent(/4/);

    await fireEvent.press(tree.getByTestId('section-chart-direction-reverse'));
    expect(tree.getByTestId('section-chart-direction-reverse')).toBeSelected();
    await fireEvent.press(tree.getByTestId('chart-view-histogram'));
    expect(tree.getByTestId('attempt-histogram')).toBeTruthy();
  });

  it('holds the direction tabs in the controls, clear of the plot', async () => {
    const tree = await render(panel());

    const controls = within(tree.getByTestId('performance-controls'));
    expect(controls.getByTestId('section-chart-direction')).toBeTruthy();
    const plot = within(tree.getByTestId('performance-plot-region'));
    expect(plot.queryByTestId('section-chart-direction')).toBeNull();
  });

  vaultIt('draws no direction switch when the engine counts one direction empty', async () => {
    const tree = await render(panel({ reverseStats: { ...REVERSE_STATS, count: 0 } }));

    expect(tree.queryByTestId('section-chart-direction')).toBeNull();
  });

  vaultIt('hands the map the direction on show while both are drawn', async () => {
    const onShownDirectionChange = jest.fn();
    const tree = await render(panel({ onShownDirectionChange }));
    expect(onShownDirectionChange).toHaveBeenLastCalledWith('forward');

    await swapDirection(tree);
    expect(onShownDirectionChange).toHaveBeenLastCalledWith('reverse');

    await tree.unmount();
    expect(onShownDirectionChange).toHaveBeenLastCalledWith(null);
  });

  vaultIt('hands the map no direction for a section ridden one way', async () => {
    const onShownDirectionChange = jest.fn();
    const forwardOnly = CHART_DATA.filter((p) => p.direction !== 'reverse');
    await render(panel({ chartData: forwardOnly, onShownDirectionChange }));
    expect(onShownDirectionChange).toHaveBeenCalledWith(null);
    expect(onShownDirectionChange.mock.calls.every(([d]) => d === null)).toBe(true);
  });

  it('draws the reverse bins after reverse is chosen, not the forward ones', async () => {
    const drawn = captureRects();
    const tree = await render(panel());

    await swapDirection(tree);
    drawn.length = 0;
    await chooseView(tree, 'histogram');
    await layoutViews(tree, 400, 300);

    const bars = barsOf(drawn).slice(-2);
    expect(bars).toHaveLength(2);
    expect(Number(bars[1].height) / Number(bars[0].height)).toBeCloseTo(4);
    expect(tree.getByTestId('attempt-histogram-caption').props.children).toContain('"attempts":5');
  });

  it("labels the histogram's line Best while the direction holds no record", async () => {
    const tree = await render(panel({ bestForwardIsRecord: false }));
    await chooseView(tree, 'histogram');

    expect(tree.getByTestId('attempt-histogram-record-key')).toHaveTextContent('sections.best');
  });

  it("labels the histogram's line PR once the direction holds a record", async () => {
    const tree = await render(panel({ bestForwardIsRecord: true }));
    await chooseView(tree, 'histogram');

    expect(tree.getByTestId('attempt-histogram-record-key')).toHaveTextContent('sections.legendPr');
  });

  vaultIt('keeps the chosen direction when the plot changes', async () => {
    const tree = await render(panel());

    await swapDirection(tree);
    await chooseView(tree, 'histogram');

    expect(shownDirection(tree)).toBe('reverse');
  });

  it('keeps Spread drawn, disabled, while it has no bins, and keeps the choice', async () => {
    const tree = await render(panel({ histograms: {} }));

    expect(tree.getByTestId('chart-view-histogram')).toBeDisabled();
    expect(shownView(tree)).toBe('scatter');
    expect(viewOffered(tree, 'histogram')).toBe(false);

    await tree.rerender(panel());
    expect(tree.getByTestId('chart-view-histogram')).toBeEnabled();
    await chooseView(tree, 'histogram');

    await tree.rerender(panel({ histograms: {} }));
    expect(tree.getByTestId('chart-view-histogram')).toBeDisabled();
    expect(shownView(tree)).toBe('scatter');
    expect(tree.queryByTestId('attempt-histogram')).toBeNull();

    await tree.rerender(panel());
    expect(tree.getByTestId('chart-view-histogram')).toBeEnabled();
    expect(shownView(tree)).toBe('histogram');
    expect(tree.getByTestId('attempt-histogram')).toBeTruthy();
  });

  vaultIt('offers no histogram option when the direction has no bins', async () => {
    const tree = await render(panel({ histograms: { reverse: REVERSE } }));

    expect(viewOffered(tree, 'histogram')).toBe(false);
    await swapDirection(tree);
    expect(viewOffered(tree, 'histogram')).toBe(true);
  });

  it('marks the highlighted attempt and the record on the histogram', async () => {
    const drawn = captureRects();
    const lines = captureLines();
    const tree = await render(panel({ highlightedActivityId: 'act-0' }));
    drawn.length = 0;
    lines.length = 0;
    await chooseView(tree, 'histogram');
    await layoutViews(tree, 400, 300);

    const attempt = thisActivityMarks(lines);
    const record = recordMarks(lines);
    expect(attempt).toHaveLength(1);
    expect(record).toHaveLength(1);
    // 305 s and 310 s both fall in the first 30 s bin, 300 to 330.
    const bars = barsOf(drawn).slice(-2);
    for (const mark of [attempt[0], record[0]]) {
      expect(markX(mark)).toBeLessThan(firstBinEnd(bars));
    }
  });

  vaultIt('shows the scatter legend under the scatter only', async () => {
    const tree = await render(panel({ highlightedActivityId: 'act-0', bestForwardIsRecord: true }));
    expect(tree.getByTestId('scatter-legend-this-activity')).toBeTruthy();

    await chooseView(tree, 'histogram');
    // The histogram carries its own key, with the same two entries.
    expect(tree.queryByTestId('scatter-legend')).toBeNull();
    expect(tree.queryAllByText('sections.legendPr')).toHaveLength(1);
    expect(tree.queryAllByText('sections.legendThisActivity')).toHaveLength(1);
  });

  it('draws the progress caption under the plot for the direction on show, and none without the engine figure', async () => {
    const progress = {
      forward: {
        effortCount: 6,
        improvementChange: 0.09,
        improvementBasis: 0,
        recordFalls: 0,
      },
    };
    const tree = await render(panel({ progress }));
    expect(tree.getByTestId('performance-progress')).toHaveTextContent(
      /^sections\.progressMedianFaster:\{"change":"[^"]+"\}$/
    );
    await tree.unmount();

    const none = await render(panel());
    expect(none.queryByTestId('performance-progress')).toBeNull();
  });
});

/** Both directions of the six attempts on one adjusted scale, at speeds no real attempt has. */
const ADJUSTED: FfiGradeAdjusted = {
  forwardFactor: 0.9,
  reverseFactor: 1.2,
  attempts: CHART_DATA.map((point, i) => ({
    lapId: point.id,
    speed: 3 + i * 0.01,
    offScale: FfiOffScale.None,
  })),
  trend: [
    { time: 1, value: 3, upper: 3.1, lower: 2.9 },
    { time: 2, value: 3.1, upper: 3.2, lower: 3 },
  ],
  histogram: bins([2, 4], 500, 30),
  focus: { low: 2.5, high: 3.5 } as FfiGradeAdjusted['focus'],
};

const switchGradeAdjusted = (on: boolean) =>
  useDebugStore.setState({ experimentalFeatures: { gradeAdjusted: on } });

describe('PerformanceChartPanel, grade adjusted', () => {
  beforeEach(() => switchGradeAdjusted(true));
  afterEach(() => switchGradeAdjusted(false));

  it('draws forward and reverse attempts together at the adjusted values', async () => {
    const tree = await render(panel({ activityType: 'Run', gradeAdjusted: ADJUSTED }));

    await fireEvent.press(tree.getByTestId('section-chart-direction-adjusted'));

    expect(tree.getByTestId('section-chart-direction-adjusted')).toBeSelected();
    const scatter = tree.UNSAFE_getByType(SectionScatterChart).props;
    expect(scatter.bothDirections).toBe(true);
    expect(scatter.chartData.map((p: PerformanceDataPoint) => [p.direction, p.speed])).toEqual(
      CHART_DATA.map((p, i) => [p.direction, 3 + i * 0.01])
    );
  });

  vaultIt('draws two segments with the switch off', async () => {
    switchGradeAdjusted(false);
    const tree = await render(panel({ activityType: 'Run', gradeAdjusted: ADJUSTED }));

    expect(tree.queryByTestId('section-chart-direction-adjusted')).toBeNull();
    expect(tree.getByTestId('section-chart-direction-forward')).toBeTruthy();
  });

  vaultIt('draws no segment for a ride', async () => {
    const tree = await render(panel({ gradeAdjustedWithheld: FfiGradeAdjustedWithheld.Sport }));

    expect(tree.queryByTestId('section-chart-direction-adjusted')).toBeNull();
  });

  vaultIt('draws the segment disabled while the bundle is withheld', async () => {
    const forwardOnly = CHART_DATA.filter((p) => p.direction !== 'reverse');
    const tree = await render(
      panel({
        activityType: 'Run',
        chartData: forwardOnly,
        gradeAdjustedWithheld: FfiGradeAdjustedWithheld.OneDirection,
      })
    );

    expect(tree.getByTestId('section-chart-direction-adjusted')).toBeDisabled();
    expect(tree.getByTestId('section-chart-direction-reverse')).toBeDisabled();
    expect(tree.getByTestId('section-chart-direction-forward')).toBeSelected();
  });

  vaultIt('speaks Beta, disables Ahead or behind and hands the map no direction', async () => {
    const onShownDirectionChange = jest.fn();
    const tree = await render(
      panel({
        activityType: 'Run',
        gradeAdjusted: ADJUSTED,
        curves: forwardCurves(false),
        onShownDirectionChange,
      })
    );
    const segment = tree.getByTestId('section-chart-direction-adjusted');
    expect(segment.props.accessibilityLabel).toContain('experimental.beta');

    await chooseView(tree, 'delta');
    await fireEvent.press(segment);

    expect(tree.getByTestId('chart-view-delta')).toBeDisabled();
    expect(shownView(tree)).toBe('scatter');
    expect(onShownDirectionChange).toHaveBeenLastCalledWith(null);

    await fireEvent.press(tree.getByTestId('section-chart-direction-forward'));
    expect(onShownDirectionChange).toHaveBeenLastCalledWith('forward');
  });

  vaultIt('keeps the real figure on the card and adds the adjusted one', async () => {
    const tree = await render(panel({ activityType: 'Run', gradeAdjusted: ADJUSTED }));
    const real = tree.getByTestId('selected-attempt-value').props.children;

    await fireEvent.press(tree.getByTestId('section-chart-direction-adjusted'));

    expect(tree.getByTestId('selected-attempt-value').props.children).toBe(real);
    expect(tree.getByTestId('selected-attempt-adjusted')).toBeTruthy();
  });

  vaultIt('draws the one histogram', async () => {
    const tree = await render(panel({ activityType: 'Run', gradeAdjusted: ADJUSTED }));
    await fireEvent.press(tree.getByTestId('section-chart-direction-adjusted'));
    await chooseView(tree, 'histogram');

    expect(tree.getByTestId('attempt-histogram-caption').props.children).toContain('"attempts":6');
  });
});

/** One forward direction with a delta curve for each of two attempts, and a typical summary when asked. */
function forwardCurves(withTypical: boolean): FfiSectionLapCurves {
  const lap = (activityId: string, day: number) => ({
    activityId,
    startIndex: 0,
    activityDate: 1_780_000_000 + day * 86_400,
    deltaSecs: Float32Array.from([0, 1, 2]),
    splitDeltaSecs: Float32Array.from([1, 1]),
    endDeltaSecs: 2,
  });
  const splitSummary: FfiSplitSummary = {
    medianSecs: Float32Array.from([1, 1]),
    lowerQuartileSecs: Float32Array.from([NaN, NaN]),
    upperQuartileSecs: Float32Array.from([NaN, NaN]),
    laps: [2, 2],
  };
  const forward = {
    referenceActivityId: 'act-0',
    referenceSource: 0,
    laps: [lap('act-0', 0), lap('act-1', 1)],
    missing: [],
    peakDeltaSecs: 2,
    ...(withTypical ? { splitSummary } : {}),
  } as unknown as FfiDirectionDeltas;
  return { gridStepM: 50, splitStepM: 100, sectionLengthM: 400, forward };
}

describe('PerformanceChartPanel legend and Show data row', () => {
  // Enough forward attempts stay counted for the scatter, not the rows, to be drawn.
  const withOtherDistance = CHART_DATA.map((p, i) => ({
    ...p,
    direction: 'forward',
    ...(i === 0 ? { outsideDistanceBand: true } : {}),
  })) as unknown as typeof CHART_DATA;

  it('keys the hollow mark only while the attempts at other distances are drawn', async () => {
    const tree = await render(panel({ chartData: withOtherDistance }));
    expect(tree.queryByTestId('scatter-legend-outside-band')).toBeNull();

    await fireEvent.press(tree.getByTestId('performance-other-distance-toggle'));
    expect(tree.getByTestId('scatter-legend-outside-band')).toBeTruthy();

    await fireEvent.press(tree.getByTestId('performance-other-distance-toggle'));
    expect(tree.queryByTestId('scatter-legend-outside-band')).toBeNull();
  });

  it('draws Show data on the legend row, not on a row of its own', async () => {
    const tree = await render(panel());
    const legend = within(tree.getByTestId('scatter-legend'));
    expect(legend.getByTestId('section-scatter-chart-show-data')).toBeTruthy();
    expect(tree.getAllByTestId('section-scatter-chart-show-data')).toHaveLength(1);
  });

  it('draws the excluded attempts link on the legend row too', async () => {
    const tree = await render(panel({ excludedCount: 2, onToggleShowExcluded: jest.fn() }));
    const legend = within(tree.getByTestId('scatter-legend'));
    expect(legend.getByTestId('performance-excluded-link')).toBeTruthy();
  });

  it('keeps Show data on the row under the spread plot', async () => {
    const tree = await render(panel());
    await chooseView(tree, 'histogram');
    expect(tree.getAllByTestId('attempt-histogram-plot-show-data')).toHaveLength(1);
  });
});

describe('PerformanceChartPanel plot height', () => {
  afterEach(() => jest.restoreAllMocks());

  vaultIt(
    'draws the over-time, spread and ahead-or-behind plots at one height, switch after switch',
    async () => {
      const tree = await render(
        panel({ curves: forwardCurves(false), highlightedActivityId: 'act-0' })
      );
      const heightOf = (testID: string) =>
        StyleSheet.flatten(tree.getByTestId(testID).props.style).height;

      const seen = [heightOf('section-scatter-chart')];
      await chooseView(tree, 'histogram');
      seen.push(heightOf('attempt-histogram-plot'));
      await chooseView(tree, 'delta');
      seen.push(heightOf('section-delta-plot'));
      await chooseView(tree, 'scatter');
      seen.push(heightOf('section-scatter-chart'));

      expect(seen).toEqual(Array(4).fill(PERFORMANCE_PLOT_HEIGHT));
    }
  );

  vaultIt('gives the plot region no minimum height in any view', async () => {
    const tree = await render(
      panel({ curves: forwardCurves(false), highlightedActivityId: 'act-0' })
    );
    const minHeightOf = () =>
      StyleSheet.flatten(tree.getByTestId('performance-plot-region').props.style)?.minHeight;

    const seen = [minHeightOf()];
    await chooseView(tree, 'histogram');
    seen.push(minHeightOf());
    await chooseView(tree, 'delta');
    seen.push(minHeightOf());
    await chooseView(tree, 'scatter');
    seen.push(minHeightOf());

    expect(seen).toEqual(Array(4).fill(undefined));
  });

  vaultIt(
    'lays out the scrub reading before any scrub, hidden from the screen reader',
    async () => {
      const tree = await render(
        panel({ curves: forwardCurves(false), highlightedActivityId: 'act-0' })
      );
      await chooseView(tree, 'delta');
      await fireEvent.press(tree.getByTestId('selected-attempt-compare'));

      const reading = within(tree.getByTestId('performance-plot-region')).getByTestId(
        'section-delta-scrub',
        HIDDEN
      );
      expect(reading.props.children).toBe(' ');
      expect(reading.props.accessibilityElementsHidden).toBe(true);
    }
  );

  vaultIt('holds every line that differs between views inside the reserved region', async () => {
    const tree = await render(
      panel({ curves: forwardCurves(false), highlightedActivityId: 'act-0' })
    );
    const region = () => tree.getByTestId('performance-plot-region');

    expect(within(region()).getByTestId('performance-below-plot')).toBeTruthy();
    await chooseView(tree, 'delta');
    await fireEvent.press(tree.getByTestId('selected-attempt-compare'));
    expect(within(region()).getByTestId('delta-compare')).toBeTruthy();
    expect(within(region()).getByTestId('section-delta-caption')).toBeTruthy();
  });

  vaultIt('draws the compare select disabled when one reference is the only choice', async () => {
    const tree = await render(
      panel({ curves: forwardCurves(false), highlightedActivityId: 'act-0' })
    );
    await chooseView(tree, 'delta');

    const compare = tree
      .UNSAFE_getAllByType(SelectButton)
      .find((b) => b.props.testID === 'delta-compare');
    expect(compare?.props.disabled).toBe(true);
  });

  vaultIt('draws the typical attempt at the same height when no attempt is chosen', async () => {
    const tree = await render(panel({ curves: forwardCurves(true) }));
    await chooseView(tree, 'delta');

    expect(
      StyleSheet.flatten(tree.getByTestId('section-delta-summary-plot').props.style).height
    ).toBe(PERFORMANCE_PLOT_HEIGHT);
  });
});

describe('AttemptHistogramChart', () => {
  afterEach(() => jest.restoreAllMocks());

  it('draws two bars in the ratio 3:2 with the attempt mark in the first bin', async () => {
    const drawn = captureRects();
    const lines = captureLines();
    const tree = await render(
      <AttemptHistogramChart
        histogram={bins([3, 2], 300, 30)}
        activityType="Ride"
        isDark={false}
        highlightedTime={305}
        recordTime={355}
      />
    );
    await layoutViews(tree, 400, 300);

    const bars = barsOf(drawn).slice(-2);
    expect(bars).toHaveLength(2);
    expect(Number(bars[0].height) / Number(bars[1].height)).toBeCloseTo(3 / 2);
    const attempt = thisActivityMarks(lines).at(-1)!;
    const record = recordMarks(lines).at(-1)!;
    expect(markX(attempt)).toBeLessThan(firstBinEnd(bars));
    expect(markX(record)).toBeGreaterThan(firstBinEnd(bars));
  });

  vaultIt(
    'draws the record mark dashed and the attempt mark solid, and keys them the same way',
    async () => {
      const drawn = captureLines();
      const tree = await render(
        <AttemptHistogramChart
          histogram={bins([3, 2], 300, 30)}
          activityType="Ride"
          isDark={false}
          highlightedTime={305}
          recordTime={308}
          recordHeld
        />
      );
      await layoutViews(tree, 400, 300);

      const record = recordMarks(drawn).at(-1);
      const attempt = thisActivityMarks(drawn).at(-1);
      expect(record).toBeDefined();
      expect(attempt).toBeDefined();
      expect(isDashed(record!)).toBe(true);
      expect(isDashed(attempt!)).toBe(false);

      // Each key draws its line across, in the plot line's colour and stroke.
      const swatches = drawn.filter((l) => !isUpright(l));
      const recordSwatch = swatches.filter((l) => l.color === TOKENS['achievement-text']);
      const attemptSwatch = swatches.filter((l) => l.color === TOKENS['text-primary']);
      expect(recordSwatch.length).toBeGreaterThan(0);
      expect(attemptSwatch.length).toBeGreaterThan(0);
      expect(recordSwatch.every(isDashed)).toBe(true);
      expect(attemptSwatch.some(isDashed)).toBe(false);
      expect(
        within(tree.getByTestId('attempt-histogram-record-key')).getByTestId(
          'attempt-histogram-record-key-mark'
        )
      ).toBeTruthy();
      expect(
        within(tree.getByTestId('attempt-histogram-highlight-key')).getByTestId(
          'attempt-histogram-highlight-key-mark'
        )
      ).toBeTruthy();
    }
  );

  it('draws no mark for a time outside the bins', async () => {
    const drawn = captureRects();
    const lines = captureLines();
    const tree = await render(
      <AttemptHistogramChart
        histogram={bins([3, 2], 300, 30)}
        activityType="Ride"
        isDark={false}
        highlightedTime={900}
      />
    );
    await layoutViews(tree, 400, 300);

    expect(barsOf(drawn).slice(-2)).toHaveLength(2);
    expect(thisActivityMarks(lines)).toHaveLength(0);
    expect(tree.queryByTestId('attempt-histogram-highlight-key')).toBeNull();
  });

  it('says what is outside the distance band only when the engine reports some', async () => {
    const outside = await render(
      <AttemptHistogramChart
        histogram={bins([3, 2], 300, 30, { unbinnedOutsideBand: 2 })}
        activityType="Ride"
        isDark={false}
        useTimeAxis
      />
    );
    expect(outside.getByTestId('attempt-histogram-outside-band').props.children).toContain(
      '"count":2'
    );

    const within = await render(
      <AttemptHistogramChart histogram={bins([3, 2], 300, 30)} activityType="Ride" isDark={false} />
    );
    expect(within.queryByTestId('attempt-histogram-outside-band')).toBeNull();
  });

  it('labels a section axis in the scatter unit and a route axis as durations', async () => {
    const edgeSpeeds = [10, 5, 2.5];
    const section = await render(
      <AttemptHistogramChart
        histogram={bins([3, 2], 300, 30, { edgeSpeeds })}
        activityType="Ride"
        isDark={false}
      />
    );
    expect(section.queryByText('5:00')).toBeNull();

    const route = await render(
      <AttemptHistogramChart
        histogram={bins([3, 2], 300, 30)}
        activityType="Ride"
        isDark={false}
        useTimeAxis
      />
    );
    expect(route.getByText('5:00')).toBeTruthy();
    expect(route.getByText('6:00')).toBeTruthy();
  });
});

describe('the route page chart', () => {
  vaultIt('mounts the panel and offers the plot switch', async () => {
    const tree = await render(
      <SectionPerformanceSection
        subject="route"
        chartData={CHART_DATA}
        trendCurves={{}}
        histograms={HISTOGRAMS}
        sportType="Ride"
        isDark={false}
        bestForwardRecord={null}
        bestReverseRecord={null}
        bestForwardIsRecord={false}
        bestReverseIsRecord={false}
        forwardStats={null}
        reverseStats={null}
        onActivitySelect={jest.fn()}
        onExcludeActivity={jest.fn()}
        onIncludeActivity={jest.fn()}
        onSetAsReference={jest.fn()}
        referenceActivityId={undefined}
        showExcluded={false}
        excludedCount={0}
        onToggleShowExcluded={jest.fn()}
        sectionTimeRange="all"
        onTimeRangeChange={jest.fn()}
      />
    );

    expect(tree.getByTestId('performance-chart-panel')).toBeTruthy();
    await chooseView(tree, 'histogram');
    expect(tree.getByTestId('attempt-histogram')).toBeTruthy();
  });
});

describe('PerformanceChartPanel compare', () => {
  it('measures against the chosen attempt without changing the reference', async () => {
    const onSetAsReference = jest.fn();
    const tree = await render(
      panel({
        curves: forwardCurves(false),
        highlightedActivityId: 'act-0',
        onSetAsReference,
        referenceActivityId: 'act-0',
      })
    );
    await chooseView(tree, 'delta');
    await fireEvent.press(tree.getByTestId('selected-attempt-compare'));

    expect(tree.getByTestId('section-delta-reference-name').props.children).toBe(
      'sections.deltaReferenceAttempt'
    );
    expect(onSetAsReference).not.toHaveBeenCalled();
  });

  it('draws the chosen attempt as the flat line where no activity is highlighted', async () => {
    const curves = forwardCurves(true);
    const forward = curves.forward!;
    forward.laps.push({ ...forward.laps[1]!, activityId: 'act-4' });
    const tree = await render(panel({ curves }));
    await chooseView(tree, 'delta');
    await fireEvent.press(tree.getByTestId('selected-attempt-compare'));

    expect(tree.queryByTestId('section-delta-summary-plot')).toBeNull();
    expect(tree.getByTestId('section-delta-chart')).toBeTruthy();
    expect(tree.getByTestId('section-delta-reference-name').props.children).toBe(
      'sections.deltaReferenceAttempt'
    );
  });

  it('offers Compare only for an attempt the engine gave a curve', async () => {
    const tree = await render(panel({ highlightedActivityId: 'act-0' }));

    expect(tree.queryByTestId('selected-attempt-compare')).toBeNull();
  });
});

describe('PerformanceChartPanel under three counted attempts', () => {
  afterEach(() => {
    jest.restoreAllMocks();
    mockOpenDetail.mockClear();
  });

  const forward = CHART_DATA.map((p) => ({ ...p, direction: 'forward' }));
  const two = forward.slice(0, 2).map((p, i) => ({
    ...p,
    sectionTime: 300 + i * 20,
    recordGapSpeed: i === 1 ? 1.2 : 0,
  })) as unknown as (PerformanceDataPoint & { x: number })[];

  it('shows the engine comparison and the attempt rows in place of the plot', async () => {
    const tree = await render(
      panel({
        chartData: two,
        highlightedActivityId: 'act-1',
        forwardStats: { ...FORWARD_STATS, count: 2 },
        reverseStats: { ...REVERSE_STATS, count: 0 },
      })
    );

    expect(tree.queryByTestId('section-scatter-chart')).toBeNull();
    expect(tree.queryByTestId('scatter-legend')).toBeNull();
    expect(viewOffered(tree, 'histogram')).toBe(false);
    expect(tree.getByTestId('performance-comparison')).toHaveTextContent(
      /sections\.scatterOffRecord/
    );
    expect(tree.getAllByTestId(/^performance-attempt-row-/)).toHaveLength(2);
  });

  it('opens the activity of a pressed row', async () => {
    const tree = await render(panel({ chartData: two, highlightedActivityId: 'act-1' }));

    await fireEvent.press(tree.getByTestId('performance-attempt-row-act-0'));
    expect(mockOpenDetail).toHaveBeenCalledWith({ kind: 'activity', id: 'act-0' });
  });

  it('draws the plot again from three counted attempts', async () => {
    const tree = await render(panel({ chartData: forward.slice(0, 3) as unknown as typeof two }));

    expect(tree.queryByTestId('performance-attempt-rows')).toBeNull();
    expect(tree.getByTestId('section-scatter-chart')).toBeTruthy();
  });

  it('counts an excluded attempt for nothing', async () => {
    const withExcluded = forward
      .slice(0, 3)
      .map((p, i) => (i === 2 ? { ...p, isExcluded: true } : p)) as unknown as typeof two;
    const tree = await render(panel({ chartData: withExcluded }));

    expect(tree.queryByTestId('section-scatter-chart')).toBeNull();
    expect(tree.getByTestId('performance-attempt-rows')).toBeTruthy();
  });
});

describe('PerformanceChartPanel height transition', () => {
  // The panel's height change is a layout transition carried by the panel while a view switch the
  // athlete made is in flight, and dropped once the transition's length has passed.
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  const transitionOf = (tree: Pick<Awaited<ReturnType<typeof render>>, 'getByTestId'>) =>
    tree.getByTestId('performance-chart-panel').props.layout as
      { reduceMotionV?: ReduceMotion } | undefined;

  async function letTransitionEnd() {
    await act(async () => {
      jest.advanceTimersByTime(duration.exit);
    });
  }

  vaultIt('arms the transition once for a view chosen from the menu', async () => {
    const tree = await render(panel({ curves: forwardCurves(false) }));
    expect(transitionOf(tree)).toBeUndefined();

    await chooseView(tree, 'histogram');
    expect(transitionOf(tree)).toBeDefined();
    await letTransitionEnd();
    expect(transitionOf(tree)).toBeUndefined();

    await chooseView(tree, 'delta');
    expect(transitionOf(tree)).toBeDefined();
  });

  vaultIt('arms the transition once when Compare is pressed', async () => {
    const tree = await render(
      panel({ curves: forwardCurves(false), highlightedActivityId: 'act-0' })
    );
    await chooseView(tree, 'delta');
    await letTransitionEnd();
    expect(transitionOf(tree)).toBeUndefined();

    await fireEvent.press(tree.getByTestId('selected-attempt-compare'));

    expect(transitionOf(tree)).toBeDefined();
    await letTransitionEnd();
    expect(transitionOf(tree)).toBeUndefined();
  });

  vaultIt('arms nothing for a range change or the fallback to over time', async () => {
    const tree = await render(
      panel({ curves: forwardCurves(false), highlightedActivityId: 'act-0' })
    );
    await chooseView(tree, 'delta');
    await layoutViews(tree, 400, 300);
    await letTransitionEnd();

    await tree.rerender(
      panel({
        curves: forwardCurves(false),
        highlightedActivityId: 'act-0',
        chartData: CHART_DATA.slice(),
      })
    );
    expect(transitionOf(tree)).toBeUndefined();
    await tree.rerender(panel({ highlightedActivityId: 'act-0' }));

    expect(shownView(tree)).toBe('scatter');
    expect(transitionOf(tree)).toBeUndefined();
  });

  vaultIt('follows the system reduce motion setting', async () => {
    const tree = await render(
      panel({ curves: forwardCurves(false), highlightedActivityId: 'act-0' })
    );

    await chooseView(tree, 'delta');
    expect(transitionOf(tree)?.reduceMotionV).toBe(ReduceMotion.System);
    await letTransitionEnd();
    await fireEvent.press(tree.getByTestId('selected-attempt-compare'));
    expect(transitionOf(tree)?.reduceMotionV).toBe(ReduceMotion.System);
  });
});

describe('PerformanceChartPanel on a map sheet', () => {
  /**
   * Scenario: the panel sits on a map sheet resting at Half, and the athlete picks attempts on
   * its plot, by a scrub that crosses several or by a tap.
   * Expected behaviour: each pick selects its attempt and the card under the plot follows, while
   * the sheet stays where it rests and the camera is not refitted.
   */
  // The even attempts of CHART_DATA are forward, the ones the plot draws on open.
  const FORWARD_POINTS = CHART_DATA.filter((_, i) => i % 2 === 0);

  let key: string;
  let present: jest.Mock;
  let stop: { current: ReturnType<typeof useMapSheetStop> };

  beforeEach(() => {
    useMapSheetHosts.setState({ hosts: {} });
    useMapSheetStops.setState({ sheets: {}, presenters: {} });
    key = openHost('section', 'harbour-straight');
    present = jest.fn();
    stop = renderHook(() => useMapSheetStop(key, present)).result;
    act(() => stop.current.request(MAP_SHEET_HALF_STOP));
    present.mockClear();
  });

  afterEach(() => jest.restoreAllMocks());

  const stopOf = () => stop.current.stop;

  async function drawOnSheet(
    props: Partial<React.ComponentProps<typeof PerformanceChartPanel>> = {}
  ) {
    return render(
      <MapSheetCardContext.Provider
        value={{ hostKey: key, index: 0, onTop: true, opens: () => false }}
      >
        {panel({ chartData: FORWARD_POINTS, highlightedActivityId: 'act-0', ...props })}
      </MapSheetCardContext.Provider>
    );
  }

  it('keeps the sheet at Half and the camera still while a scrub crosses three attempts', async () => {
    const onActivitySelect = jest.fn();
    const tree = await drawOnSheet({ onActivitySelect });

    for (const point of FORWARD_POINTS.slice(0, 3)) {
      await act(async () => {
        tree.UNSAFE_getByType(SectionScatterChart).props.onSelectPoint(point);
      });
    }

    expect(stopOf()).toBe(MAP_SHEET_HALF_STOP);
    expect(present).not.toHaveBeenCalled();
    expect(hostFocusSeq(key, 0)).toBe(0);
    expect(hostSelection(key, 0)).toEqual({ kind: 'effort', id: 'act-4' });
    expect(onActivitySelect).toHaveBeenLastCalledWith('act-4', undefined, FORWARD_POINTS[2]!.date);
  });

  vaultIt('keeps the sheet and the camera still for a tap on a dot', async () => {
    const tree = await drawOnSheet();

    await act(async () => {
      tree.UNSAFE_getByType(SectionScatterChart).props.onSelectPoint(FORWARD_POINTS[1]!);
    });

    expect(stopOf()).toBe(MAP_SHEET_HALF_STOP);
    expect(present).not.toHaveBeenCalled();
    expect(hostFocusSeq(key, 0)).toBe(0);
    expect(hostSelection(key, 0)).toEqual({ kind: 'effort', id: 'act-2' });
  });

  vaultIt('keeps the sheet and the camera still for each accessibility step', async () => {
    const tree = await drawOnSheet();
    const scatter = tree.UNSAFE_getAllByProps({ accessibilityRole: 'adjustable' })[0]!;

    for (let step = 0; step < 3; step++) {
      await act(async () => {
        scatter.props.onAccessibilityAction({ nativeEvent: { actionName: 'increment' } });
      });
    }

    expect(stopOf()).toBe(MAP_SHEET_HALF_STOP);
    expect(present).not.toHaveBeenCalled();
    expect(hostFocusSeq(key, 0)).toBe(0);
    expect(hostSelection(key, 0)).toEqual({ kind: 'effort', id: 'act-4' });
  });

  vaultIt(
    'keeps the sheet and the camera still for a lap tapped on the ahead or behind plot',
    async () => {
      const tree = await drawOnSheet({ curves: forwardCurves(false) });
      await chooseView(tree, 'delta');

      await act(async () => {
        tree.UNSAFE_getByType(SectionDeltaChart).props.onSelectLap('act-2');
      });

      expect(stopOf()).toBe(MAP_SHEET_HALF_STOP);
      expect(present).not.toHaveBeenCalled();
      expect(hostFocusSeq(key, 0)).toBe(0);
      expect(hostSelection(key, 0)).toEqual({ kind: 'effort', id: 'act-2' });
    }
  );

  vaultIt('lowers the sheet to Peek once when Show on map is pressed', async () => {
    act(() => selectOnMap(key, 0, { kind: 'effort', id: 'act-2' }));
    const tree = await drawOnSheet();

    await fireEvent.press(tree.getByTestId('selected-attempt-show-on-map'));

    expect(present).toHaveBeenCalledTimes(1);
    expect(present).toHaveBeenCalledWith(MAP_SHEET_PEEK_STOP);
    expect(hostFocusSeq(key, 0)).toBe(1);
    expect(hostSelection(key, 0)).toEqual({ kind: 'effort', id: 'act-2' });
  });
});
