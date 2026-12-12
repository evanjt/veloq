import React from 'react';
import { StyleSheet, Text } from 'react-native';
import { act, render, within } from '@testing-library/react-native';
import { DashPathEffect, Line, RoundedRect } from '@shopify/react-native-skia';
import { AttemptHistogramChart } from '@/features/routes/components/section/AttemptHistogramChart';
import { GRID_DASH } from '@/shared/charts';
import { colourTokens } from '@/theme';
import type { FfiAttemptHistogram, FfiScatterFocus } from 'veloqrs';
import { layoutViews } from '@/__tests__/__shared__/layoutViews';
import { initialiseI18n } from '@/i18n';
import { SectionScatterChart } from '@/features/routes/components/section/SectionScatterChart';
import type { PerformanceDataPoint } from '@/types';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysWithValues());

jest.mock('@/shared/app/ThemeProvider', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/ThemeProvider', [
    () => ({
      ...jest.requireActual('@/shared/app/ThemeProvider'),
      useResolvedColorScheme: () => mockScheme,
    }),
    () => jest.requireActual('@/shared/app/ThemeProvider'),
  ])
);

jest.mock('@/shared/app', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app', [
    () => ({
      ...jest.requireActual('@/shared/app'),
      useTheme: () => ({ isDark: mockScheme === 'dark' }),
    }),
    () => ({
      ...jest.requireActual('@/shared/app'),
      useMetricSystem: () => mockIsMetric,
      useTheme: () => ({ isDark: false }),
    }),
  ])
);

jest.mock('react-native-iap', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-native-iap', [
    () => ({ useIAP: () => ({}), ErrorCode: {} }),
  ])
);

let mockScheme: 'light' | 'dark' = 'light';

const SIX_BINS: FfiAttemptHistogram = {
  startSecs: 300,
  binWidthSecs: 30,
  counts: [1, 4, 6, 3, 2, 1],
  binned: 17,
  unbinnedOutsideBand: 0,
};

function capture(primitive: unknown) {
  const drawn: Record<string, unknown>[] = [];
  const target = primitive as {
    render: (props: Record<string, unknown>, ref: unknown) => React.ReactNode;
  };
  const original = target.render;
  jest.spyOn(target, 'render').mockImplementation((props, ref) => {
    drawn.push(props);
    return original(props, ref);
  });
  return drawn;
}

const isDashed = (line: Record<string, unknown>, intervals?: number[]) =>
  React.Children.toArray(line.children as React.ReactNode).some(
    (child) =>
      React.isValidElement(child) &&
      child.type === DashPathEffect &&
      (intervals === undefined ||
        JSON.stringify((child.props as { intervals: number[] }).intervals) ===
          JSON.stringify(intervals))
  );

type XY = { x: number; y: number };

const p1 = (l: Record<string, unknown>) => l.p1 as XY;

const p2 = (l: Record<string, unknown>) => l.p2 as XY;

const vertical = (l: Record<string, unknown>) => p1(l).x === p2(l).x && p1(l).y !== p2(l).y;

const horizontal = (l: Record<string, unknown>) => p1(l).y === p2(l).y;

async function draw(props: Partial<React.ComponentProps<typeof AttemptHistogramChart>> = {}) {
  const tree = await render(
    <AttemptHistogramChart
      histogram={SIX_BINS}
      activityType="Ride"
      isDark={mockScheme === 'dark'}
      useTimeAxis
      {...props}
    />
  );
  await layoutViews(tree, 400, 300);
  return tree;
}

let mockIsMetric = true;

const text = (metricText: string, imperialText: string) => ({ metricText, imperialText });

const POINTS = [
  { id: 'lap-1', activityId: 'a', speed: 3, speedPace: text('7:11', '11:34') },
  { id: 'lap-2', activityId: 'b', speed: 4, speedPace: text('4:11', '6:44') },
].map((p, i) => ({
  direction: 'same',
  activityName: p.activityId,
  date: new Date(2026, 5, i + 1),
  sectionTime: 600,
  x: 0,
  ...p,
})) as unknown as (PerformanceDataPoint & { x: number })[];

const FOCUS: FfiScatterFocus = {
  forward: {
    low: 3,
    high: 4,
    slowCount: 0,
    fastCount: 0,
    lowPace: text('7:11', '11:34'),
    midPace: text('5:44', '9:14'),
    highPace: text('4:11', '6:44'),
    paceTicksMetric: [],
    paceTicksImperial: [],
  },
};

const ROUND_FOCUS: FfiScatterFocus = {
  forward: {
    ...FOCUS.forward!,
    paceTicksMetric: [
      { speed: 3.7, pace: text('4:30', '7:15') },
      { speed: 3.33, pace: text('5:00', '8:03') },
      { speed: 3.03, pace: text('5:30', '8:51') },
    ],
    paceTicksImperial: [
      { speed: 3.57, pace: text('4:41', '7:30') },
      { speed: 3.25, pace: text('5:08', '8:15') },
      { speed: 3.05, pace: text('5:30', '8:30') },
    ],
  },
};

async function scatter(focus: FfiScatterFocus) {
  const tree = await render(
    <SectionScatterChart
      chartData={POINTS}
      activityType="Run"
      isDark={false}
      bestForwardIsRecord={false}
      bestReverseIsRecord={false}
      forwardStats={null}
      reverseStats={null}
      trendCurves={{}}
      scatterFocus={focus}
    />
  );
  await layoutViews(tree, 400, 220);
  return tree;
}

const marks = (tree: Awaited<ReturnType<typeof scatter>>) =>
  [0, 1, 2].map((i) => tree.getByTestId(`section-scatter-y-axis-${i}`).props.children);

const HISTOGRAM: FfiAttemptHistogram = {
  startSecs: 300,
  binWidthSecs: 30,
  counts: [1, 4, 6],
  edgeSpeeds: [3, 3.2, 3.4, 3.6],
  edgePace: [text('5:33', '8:57'), text('5:12', '8:22'), undefined, text('4:38', '7:28')],
  binned: 11,
  unbinnedOutsideBand: 0,
};

afterAll(settleVariants);

describe('attemptHistogramChart', () => {
  beforeAll(() => {
    useVariant('@/shared/app/ThemeProvider', 0);
    useVariant('@/shared/app', 0);
    useVariant('react-native-iap', 0);
  });

  /**
   * Scenario: the attempt histogram draws the engine's bins as capped rounded bars on a
   * zero-based count axis, with a dashed record line and a solid line for this activity.
   * Expected behaviour: a key row names a line only when that line is drawn; the bars, grid,
   * record and this activity read their chart tokens in the theme on screen; no text is below
   * the 12 px chart label; and the plot speaks a summary, offers Show data and steps bin by bin
   * with a readout of the bin's range and count.
   */

  afterEach(() => {
    mockScheme = 'light';
    jest.restoreAllMocks();
  });

  /** The props of every render of a Skia primitive, so a test reads what was drawn. */

  describe('the attempt histogram key', () => {
    vaultIt('names no record when there is no record time', async () => {
      const tree = await draw({ recordTime: null });
      expect(tree.queryByTestId('attempt-histogram-record-key')).toBeNull();
    });

    vaultIt('names no record when the record falls outside the bins', async () => {
      const tree = await draw({ recordTime: 1200 });
      expect(tree.queryByTestId('attempt-histogram-record-key')).toBeNull();
    });

    vaultIt('names the record when its line is drawn', async () => {
      const tree = await draw({ recordTime: 310 });
      expect(tree.getByTestId('attempt-histogram-record-key')).toHaveTextContent('sections.best');
    });

    vaultIt('names this activity only when its line is drawn', async () => {
      expect(
        (await draw({ highlightedTime: null })).queryByTestId('attempt-histogram-highlight-key')
      ).toBeNull();
      expect(
        (await draw({ highlightedTime: 1200 })).queryByTestId('attempt-histogram-highlight-key')
      ).toBeNull();
      expect(
        (await draw({ highlightedTime: 340 })).getByTestId('attempt-histogram-highlight-key')
      ).toHaveTextContent('sections.legendThisActivity');
    });

    vaultIt('gives each drawn line a row of its own', async () => {
      const tree = await draw({ recordTime: 310, highlightedTime: 340 });
      const key = tree.getByTestId('attempt-histogram-key');
      expect(within(key).getByTestId('attempt-histogram-record-key')).toBeTruthy();
      expect(within(key).getByTestId('attempt-histogram-highlight-key')).toBeTruthy();
      expect(StyleSheet.flatten(key.props.style).flexDirection ?? 'column').toBe('column');
    });
  });

  describe.each(['light', 'dark'] as const)('the attempt histogram marks, %s', (scheme) => {
    const tokens = colourTokens[scheme];
    beforeEach(() => {
      mockScheme = scheme;
    });

    vaultIt('draws capped rounded bars in the series colour', async () => {
      const bars = capture(RoundedRect);
      await draw();

      const plotted = bars.filter((b) => b.color === tokens['chart-series']);
      expect(plotted).toHaveLength(6);
      for (const bar of plotted) {
        expect(Number(bar.width)).toBeLessThanOrEqual(24);
        expect(Number(bar.r)).toBeGreaterThan(0);
      }
    });

    vaultIt('draws gridlines in the grid token and the baseline in the axis token', async () => {
      const lines = capture(Line);
      await draw();

      const across = lines.filter(horizontal);
      const grid = across.filter((l) => isDashed(l, GRID_DASH));
      expect(grid.length).toBeGreaterThan(0);
      for (const line of grid) expect(line.color).toBe(tokens['chart-grid']);
      expect(across.some((l) => !isDashed(l) && l.color === tokens['chart-axis'])).toBe(true);
    });

    vaultIt(
      'draws the record dashed in the achievement text colour and this activity solid in ink',
      async () => {
        const lines = capture(Line);
        await draw({ recordTime: 310, highlightedTime: 340 });

        const marks = lines.filter(vertical);
        const record = marks.filter((l) => l.color === tokens['achievement-text']);
        const attempt = marks.filter((l) => l.color === tokens['text-primary']);
        expect(record).toHaveLength(1);
        expect(attempt).toHaveLength(1);
        expect(isDashed(record[0])).toBe(true);
        expect(isDashed(attempt[0])).toBe(false);
      }
    );
  });

  describe('the attempt histogram text', () => {
    vaultIt('sets no text below the 12 px chart label', async () => {
      const tree = await draw({ recordTime: 310, highlightedTime: 340 });
      const sizes = tree
        .UNSAFE_getAllByType(Text)
        .map((node) => StyleSheet.flatten(node.props.style)?.fontSize as number | undefined)
        .filter((size): size is number => size !== undefined);
      expect(sizes.length).toBeGreaterThan(0);
      for (const size of sizes) expect(size).toBeGreaterThanOrEqual(12);
    });

    it('labels the count axis from zero in a gutter beside the plot', async () => {
      const tree = await draw();
      const labels = tree.queryAllByTestId(/^attempt-histogram-y-axis-\d+$/);
      expect(labels.map((n) => n.props.children)[0]).toBe('0');
    });
  });

  describe('the attempt histogram surface', () => {
    vaultIt('speaks a summary and offers Show data', async () => {
      const tree = await draw();
      const surface = tree.getByTestId('attempt-histogram-plot');
      expect(surface.props.accessibilityRole).toBe('image');
      expect(surface.props.accessibilityLabel).toContain('sections.viewSpread');
      expect(tree.getByTestId('attempt-histogram-plot-show-data')).toBeTruthy();
    });

    it("steps bin by bin and reads out the bin's range and count", async () => {
      const tree = await draw();
      const scrub = tree.getByTestId('attempt-histogram-scrub');
      expect(scrub.props.accessibilityRole).toBe('adjustable');

      const step = async () =>
        act(() => scrub.props.onAccessibilityAction({ nativeEvent: { actionName: 'increment' } }));
      await step();
      await step();

      const readout = tree.getByTestId('attempt-histogram-readout');
      expect(readout).toHaveTextContent(/5:30.*6:00/);
      expect(readout).toHaveTextContent(/"count":4/);
      expect(tree.getByTestId('attempt-histogram-scrub').props.accessibilityValue.text).toMatch(
        /5:30.*6:00.*"count":4/
      );
    });
  });
});

describe('sectionPaceAxes', () => {
  beforeAll(() => {
    useVariant('@/shared/app/ThemeProvider', 1);
    useVariant('@/shared/app', 1);
    useVariant('react-native-iap', 0);
  });

  /**
   * Scenario: a run section's performance plots, fed pace text unlike what each speed formats to.
   * Expected behaviour: the scatter's axis marks and the histogram's bin edges print the engine's
   * text for their own values, and a pace the engine did not write prints the absent mark rather
   * than one worked out from the speed.
   */

  beforeAll(() => initialiseI18n('en-AU'));

  afterEach(() => {
    mockIsMetric = true;
  });

  describe('the scatter axis marks', () => {
    it('print the engine text for the top, middle and bottom of the range', async () => {
      expect(marks(await scatter(FOCUS))).toEqual(['4:11', '5:44', '7:11']);
    });

    it('print the text of the unit system shown', async () => {
      mockIsMetric = false;
      expect(marks(await scatter(FOCUS))).toEqual(['6:44', '9:14', '11:34']);
    });

    it('sit at the engine round pace values when it returns them', async () => {
      expect(marks(await scatter(ROUND_FOCUS))).toEqual(['4:30', '5:00', '5:30']);
    });

    it('sit at the round values of the unit system shown', async () => {
      mockIsMetric = false;
      expect(marks(await scatter(ROUND_FOCUS))).toEqual(['7:30', '8:15', '8:30']);
    });

    it('print the absent mark for a mark the engine wrote no pace for', async () => {
      const { midPace: _mid, ...withoutMid } = FOCUS.forward!;
      expect(marks(await scatter({ forward: withoutMid }))).toEqual(['4:11', '--:--', '7:11']);
    });
  });

  describe('the histogram bin edges', () => {
    it('print the engine text of their speed, the absent mark where it wrote none', async () => {
      const tree = await render(
        <AttemptHistogramChart histogram={HISTOGRAM} activityType="Run" isDark={false} />
      );
      await layoutViews(tree, 400, 300);

      expect(tree.getAllByText('5:33 /km').length).toBeGreaterThan(0);
      expect(tree.getAllByText('4:38 /km').length).toBeGreaterThan(0);
      expect(tree.queryByText(/5:13|5:14/)).toBeNull();
    });

    it('print speeds for a speed sport', async () => {
      const { edgePace: _pace, ...speedsOnly } = HISTOGRAM;
      const tree = await render(
        <AttemptHistogramChart histogram={speedsOnly} activityType="Ride" isDark={false} />
      );
      await layoutViews(tree, 400, 300);

      expect(tree.queryByText(/\/km/)).toBeNull();
    });
  });
});
