/**
 * Scenario: the section and route charts switch between the attempt scatter and
 * the histogram of the engine's bins, both drawing the same direction.
 * Expected behaviour: the scatter opens first, the histogram draws the bins of
 * the direction on show, and a plot whose data is gone is not offered.
 */

import React from 'react';
import { StyleSheet } from 'react-native';
import { fireEvent, render, within } from '@testing-library/react-native';
import { DashPathEffect, Line, RoundedRect } from '@shopify/react-native-skia';

import { PerformanceChartPanel } from '@/features/routes/components/section/PerformanceChartPanel';
import { AttemptHistogramChart } from '@/features/routes/components/section/AttemptHistogramChart';
import { SectionPerformanceSection } from '@/features/routes/components/section/SectionPerformanceSection';
import type { PerformanceDataPoint } from '@/types';
import type {
  FfiAttemptHistogram,
  FfiAttemptHistograms,
  FfiDirectionDeltas,
  FfiSectionLapCurves,
  FfiSplitSummary,
} from 'veloqrs';
import {
  colourTokens,
  PERFORMANCE_BELOW_PLOT_HEIGHT,
  PERFORMANCE_PLACEHOLDER_HEIGHT,
  PERFORMANCE_PLOT_HEIGHT,
} from '@/theme';
import { layoutViews } from '../../__shared__/layoutViews';
import { chooseView, shownView, viewOffered } from '../../__shared__/performanceViewMenu';

jest.mock('veloqrs', () => require('../../__shared__/veloqrsStub').withOverrides());
jest.mock('react-native-iap', () => ({ useIAP: () => ({}), ErrorCode: {} }));
jest.mock('react-i18next', () => require('../../__shared__/i18nMock').keysWithValues());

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

    await fireEvent.press(tree.getByTestId('section-chart-direction'));
    expect(tree.queryByText('sections.legendTrend')).toBeNull();
  });

  vaultIt('names no direction in the legend, the direction switch does', async () => {
    const tree = await render(panel());
    await fireEvent.press(tree.getByTestId('section-chart-direction'));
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

  it('swaps the direction from one chip naming the direction on show, with no count', async () => {
    const tree = await render(panel());

    const chip = tree.getByTestId('section-chart-direction');
    expect(chip).toHaveTextContent('sections.forward');
    expect(chip).not.toHaveTextContent(/12/);
    await fireEvent.press(chip);
    expect(tree.getByTestId('section-chart-direction')).toHaveTextContent('sections.reverse');
  });

  vaultIt('draws no direction switch when the engine counts one direction empty', async () => {
    const tree = await render(panel({ reverseStats: { ...REVERSE_STATS, count: 0 } }));

    expect(tree.queryByTestId('section-chart-direction')).toBeNull();
  });

  vaultIt('hands the map the direction on show while both are drawn', async () => {
    const onShownDirectionChange = jest.fn();
    const tree = await render(panel({ onShownDirectionChange }));
    expect(onShownDirectionChange).toHaveBeenLastCalledWith('forward');

    await fireEvent.press(tree.getByTestId('section-chart-direction'));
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

    await fireEvent.press(tree.getByTestId('section-chart-direction'));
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

    await fireEvent.press(tree.getByTestId('section-chart-direction'));
    await chooseView(tree, 'histogram');

    expect(tree.getByTestId('section-chart-direction')).toHaveTextContent('sections.reverse');
  });

  vaultIt('offers no histogram segment when the direction has no bins', async () => {
    const tree = await render(panel({ histograms: { reverse: REVERSE } }));

    expect(viewOffered(tree, 'histogram')).toBe(false);
    await fireEvent.press(tree.getByTestId('section-chart-direction'));
    expect(viewOffered(tree, 'histogram')).toBe(true);
  });

  it('falls back to the scatter when the shown histogram loses its data', async () => {
    const tree = await render(panel());
    await chooseView(tree, 'histogram');
    expect(tree.getByTestId('attempt-histogram')).toBeTruthy();

    await tree.rerender(panel({ histograms: { reverse: REVERSE } }));
    expect(tree.queryByTestId('attempt-histogram')).toBeNull();
    expect(viewOffered(tree, 'histogram')).toBe(false);

    // The data returning does not bring the histogram back unasked.
    await tree.rerender(panel());
    expect(tree.queryByTestId('attempt-histogram')).toBeNull();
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

  vaultIt('reserves the same minimum height under the plot in every view', async () => {
    const tree = await render(
      panel({ curves: forwardCurves(false), highlightedActivityId: 'act-0' })
    );
    const reserveOf = () =>
      StyleSheet.flatten(tree.getByTestId('performance-plot-region').props.style).minHeight;

    const seen = [reserveOf()];
    await chooseView(tree, 'histogram');
    seen.push(reserveOf());
    await chooseView(tree, 'delta');
    seen.push(reserveOf());
    await chooseView(tree, 'scatter');
    seen.push(reserveOf());

    expect(PERFORMANCE_BELOW_PLOT_HEIGHT).toBeGreaterThan(0);
    expect(seen).toEqual(Array(4).fill(PERFORMANCE_PLACEHOLDER_HEIGHT));
  });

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
      '"attempts":2'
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

describe('performance loading placeholder', () => {
  it('holds the height the panel plot and its reserve take', () => {
    expect(PERFORMANCE_PLACEHOLDER_HEIGHT).toBe(
      PERFORMANCE_PLOT_HEIGHT + PERFORMANCE_BELOW_PLOT_HEIGHT
    );
  });
});
