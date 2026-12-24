import React from 'react';
import { View, AccessibilityInfo, I18nManager, StyleSheet, Text } from 'react-native';
import { render, act, fireEvent } from '@testing-library/react-native';
import { ChartSurface } from '@/shared/charts/ChartSurface';
import { useChartGestures } from '@/shared/charts/useChartGestures';
import type { ReactTestInstance } from 'react-test-renderer';
import { Canvas } from '@shopify/react-native-skia';
import { SummaryCard } from '@/features/home/components/SummaryCard';
import { SummaryCardHRVSparkline } from '@/features/home/components/SummaryCardHRVSparkline';
import { InsightRowTrend } from '@/features/insights/components/InsightRowTrend';
import { PeriodComparisonContent } from '@/features/insights/components/content/PeriodComparisonContent';
import { AttemptHistogramChart } from '@/features/routes/components/section/AttemptHistogramChart';
import { SectionDeltaChart } from '@/features/routes/components/section/SectionDeltaChart';
import { SectionDeltaSummaryChart } from '@/features/routes/components/section/SectionDeltaSummaryChart';
import { SectionScatterChart } from '@/features/routes/components/section/SectionScatterChart';
import type { Insight, InsightHistory } from '@/features/insights/types';
import type { PerformanceDataPoint } from '@/types';
import type {
  FfiAttemptHistogram,
  FfiDirectionDeltas,
  FfiLapDelta,
  FfiSplitSummary,
} from 'veloqrs';
import { layoutViews } from '@/__tests__/__shared__/layoutViews';

jest.mock('@/shared/app/sheetRequest', () => ({
  useSheetOpener: () => mockOpenSheet,
}));

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/veloqrsStub').withOverrides(
    require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
      require('@/shared/native/engine').getEngine()
    )
  )
);

jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysWithValues());

jest.mock('@/shared/native/engine', () => ({
  isEngineReady: () => true,
  getEngine: jest.fn(() => null),
}));

jest.mock('@/shared/app/useMetricSystem', () => ({ useMetricSystem: () => true }));

const mockOpenSheet = jest.fn();

const table = {
  title: 'Form',
  columns: ['Date', 'Form'],
  rows: [{ key: 'a', cells: ['1 Jan', '4'] }],
};

function lazy() {
  return {
    hasRows: true,
    read: jest.fn(() => ({ summary: 'Form chart.', table })),
  };
}

type Tree = Awaited<ReturnType<typeof render>>;

function laidOutLeftToRight(node: ReactTestInstance): boolean {
  for (let at: ReactTestInstance | null = node; at; at = at.parent) {
    if (StyleSheet.flatten(at.props.style)?.direction === 'ltr') return true;
  }
  return false;
}

function canvases(tree: Tree): ReactTestInstance[] {
  return tree.UNSAFE_getAllByType(Canvas as unknown as React.ComponentType);
}

function expectPinned(tree: Tree, labels: ReactTestInstance[]) {
  const drawn = canvases(tree);
  expect(drawn.length).toBeGreaterThan(0);
  expect(labels.length).toBeGreaterThan(0);
  for (const node of [...drawn, ...labels]) expect(laidOutLeftToRight(node)).toBe(true);
}

const wasRtl = I18nManager.isRTL;

const SERIES = [40, 41, 43, 42, 44, 45, 46];

const DAY = 86_400;

function lap(id: string, day: number, deltaSecs: number[]): FfiLapDelta {
  return {
    activityId: id,
    startIndex: 0,
    activityDate: 1_780_000_000 + day * DAY,
    deltaSecs: Float32Array.from(deltaSecs),
    splitDeltaSecs: new Float32Array(0),
    endDeltaSecs: deltaSecs[deltaSecs.length - 1],
  } as FfiLapDelta;
}

const DELTAS = {
  referenceActivityId: 'ref',
  referenceSource: 0,
  defaultReference: 0,
  laps: [lap('ref', 0, [0, 0, 0, 0, 0]), lap('newest', 1, [0, -1, -2, -3, -4])],
  missing: [],
  peakDeltaSecs: 4,
} as FfiDirectionDeltas;

const SPLITS: FfiSplitSummary = {
  medianSecs: Float32Array.from([9.5, 11.2, 0.4, -2]),
  lowerQuartileSecs: Float32Array.from([NaN, NaN, NaN, NaN]),
  upperQuartileSecs: Float32Array.from([NaN, NaN, NaN, NaN]),
  laps: [6, 6, 5, 5],
};

const HISTOGRAM: FfiAttemptHistogram = {
  startSecs: 300,
  binWidthSecs: 30,
  counts: [3, 2, 4],
  binned: 9,
  unbinnedOutsideBand: 0,
};

const SCATTER_DATA = Array.from({ length: 8 }, (_, i) => ({
  id: `lap-${i}`,
  activityId: `act-${i}`,
  date: new Date(2026, 5, i + 1),
  speed: 5 + (i % 4) * 0.25,
  sectionTime: 600 - i * 5,
  sectionDistance: 3000,
  direction: 'forward',
  x: i / 7,
})) as unknown as (PerformanceDataPoint & { x: number })[];

const HISTORY: Extract<InsightHistory, { series: unknown }> = {
  kind: 'sparkline',
  series: [
    {
      label: 'Load',
      points: SERIES.map((value, i) => ({ value, date: 1_780_000_000 + i * DAY })),
    },
  ],
  target: '/fitness',
};

const COMPARISON: Insight = {
  id: 'week-load',
  category: 'period_comparison',
  priority: 2,
  title: 'Load',
  icon: 'trending-up',
  iconTone: 'neutral',
  timestamp: 0,
  isNew: false,
  supportingData: {
    comparisonData: {
      current: { label: 'This week', value: 420, unit: 'TSS' },
      previous: { label: 'Last week', value: 360, unit: 'TSS' },
      change: { label: 'Change', value: '+17%' },
    },
  },
} as unknown as Insight;

async function mounted(chart: React.ReactElement): Promise<Tree> {
  const tree = await render(<View style={{ width: 400 }}>{chart}</View>);
  await layoutViews(tree, 400, 300);
  return tree;
}

describe('chartSurface', () => {
  /**
   * Scenario: a chart hands ChartSurface a reading to build on demand, because the spoken
   * summary and the Show data table cost a formatted label per plotted day.
   *
   * Expected behaviour: nothing is built while the chart draws with no screen reader and the sheet
   * closed; the summary is built when a screen reader is on, and the table when Show data opens.
   */

  describe('ChartSurface lazy reading', () => {
    beforeEach(() => {
      mockOpenSheet.mockClear();
    });

    it('builds nothing on render without a screen reader', async () => {
      jest.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockResolvedValue(false);
      const reading = lazy();
      render(
        <ChartSurface reading={reading}>
          <View />
        </ChartSurface>
      );
      await act(async () => {});
      expect(reading.read).not.toHaveBeenCalled();
    });

    it('builds the table when Show data is pressed, and offers none without rows', async () => {
      jest.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockResolvedValue(false);
      const reading = lazy();
      const tree = render(
        <ChartSurface reading={reading} testID="plot">
          <View />
        </ChartSurface>
      );
      await act(async () => {});
      fireEvent.press(tree.getByTestId('plot-show-data'));
      expect(reading.read).toHaveBeenCalledTimes(1);
      expect(mockOpenSheet).toHaveBeenCalledWith('sheets/chart-data', table);

      const empty = render(
        <ChartSurface reading={{ hasRows: false, read: jest.fn() }} testID="none">
          <View />
        </ChartSurface>
      );
      expect(empty.queryByTestId('none-show-data')).toBeNull();
    });
  });
});

describe('chartSurfaceAdjustablePlot', () => {
  /**
   * Scenario: a power curve's plot is one adjustable element that steps through its samples, and
   * sits inside a surface that is one image with the spoken summary. iOS does not expose what sits
   * inside an accessibility element, so VoiceOver reads the summary and cannot step.
   *
   * Expected behaviour: no accessible element sits over the adjustable plot, and the plot speaks
   * the summary and offers Show data and the steps itself.
   */

  const POINTS = [{ x: 0 }, { x: 1 }, { x: 2 }];

  function Plot() {
    const { accessibilityProps } = useChartGestures({
      data: POINTS,
      accessibilityLabel: 'Power curve',
      describePoint: (point) => `point ${point.x}`,
    });
    return <View testID="adjustable" {...accessibilityProps} />;
  }

  function accessibleAncestors(node: ReactTestInstance): ReactTestInstance[] {
    const found: ReactTestInstance[] = [];
    for (let at = node.parent; at; at = at.parent) {
      if (typeof at.type === 'string' && at.props.accessible === true) found.push(at);
    }
    return found;
  }

  it('leaves the adjustable plot no accessible ancestor and gives it Show data', async () => {
    jest.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockResolvedValue(false);
    const tree = await render(
      <ChartSurface summary="Power peaked at 900 watts." table={table} testID="plot">
        <Plot />
      </ChartSurface>
    );
    await act(async () => {});
    const plot = tree.getByTestId('adjustable');
    expect(plot.props.accessibilityRole).toBe('adjustable');
    expect(accessibleAncestors(plot)).toHaveLength(0);
    expect(plot.props.accessibilityLabel).toBe('Power curve, Power peaked at 900 watts');
    const names = plot.props.accessibilityActions.map((a: { name: string }) => a.name);
    expect(names).toEqual(
      expect.arrayContaining(['increment', 'decrement', 'pageForward', 'pageBack', 'showData'])
    );
    mockOpenSheet.mockClear();
    act(() => {
      plot.props.onAccessibilityAction({ nativeEvent: { actionName: 'showData' } });
    });
    expect(mockOpenSheet).toHaveBeenCalledWith('sheets/chart-data', table);
  });

  it('is an image with Show data again once the adjustable plot leaves', async () => {
    jest.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockResolvedValue(false);
    const tree = await render(
      <ChartSurface summary="Power peaked at 900 watts." table={table} testID="plot">
        <Plot />
      </ChartSurface>
    );
    await act(async () => {});
    expect(tree.getByTestId('plot').props.accessible).toBeUndefined();
    await tree.rerender(
      <ChartSurface summary="Power peaked at 900 watts." table={table} testID="plot">
        <View />
      </ChartSurface>
    );
    await act(async () => {});
    const surface = tree.getByTestId('plot');
    expect(surface.props.accessible).toBe(true);
    expect(surface.props.accessibilityRole).toBe('image');
  });
});

describe('chartSurfaceRtlDirection', () => {
  /**
   * Scenario: under a right-to-left layout a ride's power chart labelled 44.8 km
   * at its left edge and 0 at its right, while the canvas still drew the ride
   * from its start on the left. A canvas draws in physical pixels and never
   * mirrors; the axis labels, gutters and crosshair around it are views, and
   * views mirror, so the axis ran the other way from the marks it labelled.
   *
   * Expected behaviour: every chart's canvas and the labels placed against it
   * sit in a box laid out left to right, so the axis and the marks read the same
   * way in any layout direction.
   */

  /** The node or one of its ancestors lays its children out left to right. */

  /** Every canvas in the chart, and every label named, sits in a left to right box. */

  beforeAll(() => {
    I18nManager.isRTL = true;
  });

  afterAll(() => {
    I18nManager.isRTL = wasRtl;
  });

  afterEach(() => jest.restoreAllMocks());

  describe('under a right-to-left layout', () => {
    it('lays out the plot every shared chart sits in left to right', async () => {
      const tree = await render(
        <ChartSurface summary="Power over the ride" table={null}>
          <View testID="plot-body">
            <Text>0 km</Text>
            <Text>44.8 km</Text>
          </View>
        </ChartSurface>
      );

      expect(laidOutLeftToRight(tree.getByTestId('plot-body'))).toBe(true);
      expect(laidOutLeftToRight(tree.getByText('44.8 km'))).toBe(true);
    });

    it("keeps the summary card's period label at the end its newest day is drawn", async () => {
      const tree = await mounted(
        <SummaryCard
          heroValue={0}
          heroLabel="metrics.fitness"
          showSparkline
          supportingMetrics={[]}
          fitnessData={SERIES}
          fatigueData={SERIES.map((v) => v + 5)}
          formData={SERIES.map((v) => -v / 4)}
          onPeriodPress={jest.fn()}
        />
      );
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      await layoutViews(tree, 400, 300);

      expectPinned(tree, [tree.getByTestId('summary-card-fitness-period')]);
    });

    it("keeps the HRV sparkline's labels beside the plot they name", async () => {
      const tree = await mounted(
        <SummaryCardHRVSparkline hrvData={SERIES} rhrData={SERIES.map((v) => v + 10)} width={300} />
      );

      expectPinned(tree, tree.UNSAFE_getAllByType(Text));
    });

    it("draws an insight row's trend oldest to newest from the left", async () => {
      const tree = await mounted(
        <InsightRowTrend history={HISTORY} color="#0D9488" isDark={false} />
      );

      expectPinned(tree, [tree.getByTestId('insight-row-trend')]);
    });

    it('keeps each period bar label over its own bar', async () => {
      const tree = await mounted(<PeriodComparisonContent insight={COMPARISON} />);

      expectPinned(tree, [tree.getByText(/This week/), tree.getByText(/Last week/)]);
    });

    it("keeps the attempt histogram's time axis under the bars it counts", async () => {
      const tree = await mounted(
        <AttemptHistogramChart histogram={HISTOGRAM} activityType="Ride" isDark={false} />
      );

      expectPinned(tree, [
        tree.getByTestId('attempt-histogram-x-axis'),
        tree.getByTestId('attempt-histogram-y-axis'),
      ]);
    });

    it("keeps the section delta's distance axis under its curves", async () => {
      const tree = await mounted(
        <SectionDeltaChart deltas={DELTAS} gridStepM={50} sectionLengthM={200} isDark={false} />
      );

      expectPinned(tree, [
        tree.getByTestId('section-delta-x-axis'),
        tree.getByTestId('section-delta-y-axis'),
      ]);
    });

    it("keeps the split summary's distance axis under its bars", async () => {
      const tree = await mounted(
        <SectionDeltaSummaryChart
          summary={SPLITS}
          referenceSource={0 as FfiDirectionDeltas['referenceSource']}
          splitStepM={100}
          sectionLengthM={400}
          isDark={false}
        />
      );

      expectPinned(tree, [
        tree.getByTestId('section-delta-summary-x-axis'),
        tree.getByTestId('section-delta-summary-y-axis'),
      ]);
    });

    it("keeps the section scatter's time axis under its attempts", async () => {
      const tree = await mounted(
        <SectionScatterChart
          chartData={SCATTER_DATA}
          activityType="Ride"
          isDark={false}
          bestForwardIsRecord={false}
          bestReverseIsRecord={false}
          forwardStats={null}
          reverseStats={null}
          trendCurves={{}}
        />
      );

      expectPinned(tree, [tree.getByTestId('section-scatter-y-axis')]);
    });
  });
});
