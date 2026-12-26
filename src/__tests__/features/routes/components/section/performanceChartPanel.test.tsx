/**
 * Scenario: the section and route charts switch between the attempt scatter and
 * the histogram of the engine's bins, both drawing the same direction.
 * Expected behaviour: the scatter opens first, the histogram draws the bins of
 * the direction on show, and a plot whose data is gone is not offered.
 */

import React from 'react';
import { act, fireEvent, render, renderHook, within } from '@testing-library/react-native';
import { Line, RoundedRect } from '@shopify/react-native-skia';

import { PerformanceChartPanel } from '@/features/routes/components/section/PerformanceChartPanel';
import { AttemptHistogramChart } from '@/features/routes/components/section/AttemptHistogramChart';
import { SectionScatterChart } from '@/features/routes/components/section/SectionScatterChart';
import { MapSheetCardContext } from '@/shared/app/MapSheetHost';
import { hostFocusSeq, hostSelection } from '@/shared/app/mapSelection';
import { openHost, useMapSheetHosts } from '@/shared/app/mapSheetHost';
import { MAP_SHEET_HALF_STOP, useMapSheetStop, useMapSheetStops } from '@/shared/app/mapSheetStop';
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
import { FfiOffScale } from 'veloqrs';
import { colourTokens } from '@/theme';
import { layoutViews } from '@/__tests__/__shared__/layoutViews';
import {
  chooseView,
  shownView,
  swapDirection,
  viewOffered,
} from '@/__tests__/__shared__/performanceViewMenu';

jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysWithValues());

const mockOpenDetail = jest.fn();
jest.mock('@/shared/app/MapSheetCards', () => ({
  ...jest.requireActual('@/shared/app/MapSheetCards'),
  useOpenDetail: () => mockOpenDetail,
}));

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

  it('offers the excluded attempts link under the rows, since the plot is not drawn', async () => {
    const onToggle = jest.fn();
    const tree = await render(
      panel({ chartData: two, excludedCount: 1, onToggleShowExcluded: onToggle })
    );

    await fireEvent.press(tree.getByTestId('performance-excluded-link'));
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it('lists a shown excluded attempt as a row whose card offers Include', async () => {
    const excludedAttempt = {
      ...two[0],
      id: 'lap-x',
      activityId: 'act-x',
      date: new Date(2026, 4, 1),
      isExcluded: true,
    } as unknown as (typeof two)[number];
    const tree = await render(
      panel({
        chartData: [...two, excludedAttempt],
        highlightedActivityId: 'act-1',
        excludedCount: 1,
        showExcluded: true,
        onToggleShowExcluded: jest.fn(),
        onIncludeActivity: jest.fn(),
      })
    );

    expect(tree.getAllByTestId(/^performance-attempt-row-/)).toHaveLength(2);
    // Only an excluded attempt has an action to offer here, so the menu is Include.
    expect(tree.queryByTestId('selected-attempt-menu')).toBeNull();
    await fireEvent.press(tree.getByTestId('performance-excluded-row-act-x'));
    expect(tree.getByTestId('selected-attempt-menu')).toBeTruthy();
  });

  it('keeps the rows from being empty when every attempt left is excluded', async () => {
    const onlyExcluded = two.map((p) => ({ ...p, isExcluded: true })) as unknown as typeof two;
    const tree = await render(
      panel({
        chartData: onlyExcluded,
        excludedCount: 2,
        showExcluded: true,
        onToggleShowExcluded: jest.fn(),
      })
    );

    expect(tree.getAllByTestId(/^performance-excluded-row-/)).toHaveLength(2);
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
    expect(hostSelection(key, 0)).toEqual({ kind: 'effort', id: 'act-4', lapId: 'lap-4' });
    expect(onActivitySelect).toHaveBeenLastCalledWith('act-4', undefined, FORWARD_POINTS[2]!.date);
  });
});
