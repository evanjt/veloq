import React from 'react';
import { render } from '@testing-library/react-native';
import { Circle, Skia } from '@shopify/react-native-skia';
import { SectionScatterChart } from '@/features/routes/components/section/SectionScatterChart';
import type { PerformanceDataPoint } from '@/types';
import { colors, directionPair } from '@/theme';
import { layoutViews } from '@/__tests__/__shared__/layoutViews';
import { StyleSheet, Text } from 'react-native';
import { initialiseI18n } from '@/i18n';
import { EdgeTriangleMark, RecordRing, ReticleMark, SelectionRing } from '@/shared/charts';
import type { FfiRecordProgressions, FfiScatterFocus } from 'veloqrs';

const CHART_DATA = Array.from({ length: 12 }, (_, i) => ({
  id: `lap-${i}`,
  activityId: `act-${i}`,
  date: new Date(2026, 5, i + 1),
  speed: 5 + (i % 4) * 0.25,
  sectionTime: 600 - i * 5,
  sectionDistance: 3000,
  direction: i % 3 === 0 ? 'reverse' : 'forward',
  x: i / 11,
})) as unknown as (PerformanceDataPoint & { x: number })[];

const CURVE = Array.from({ length: 20 }, (_, i) => ({
  time: new Date(2026, 5, 1).getTime() / 1000 + i * 86_400 * 0.55,
  value: 5.4 + i * 0.01,
  upper: 5.8 + i * 0.01,
  lower: 5 + i * 0.01,
}));

const TIME_CURVE = CURVE.map((p, i) => ({
  ...p,
  value: 560 - i,
  upper: 580 - i,
  lower: 540 - i,
}));

const TREND_CURVES = {
  forwardSpeed: CURVE,
  reverseSpeed: CURVE,
  forwardTime: TIME_CURVE,
  reverseTime: TIME_CURVE,
};

function chart(props: Partial<React.ComponentProps<typeof SectionScatterChart>> = {}) {
  return (
    <SectionScatterChart
      chartData={CHART_DATA}
      activityType="Ride"
      isDark={false}
      bestForwardIsRecord={false}
      bestReverseIsRecord={false}
      forwardStats={{ avgTime: 560, lastActivity: null, count: 3 }}
      reverseStats={{ avgTime: 560, lastActivity: null, count: 3 }}
      trendCurves={TREND_CURVES}
      {...props}
    />
  );
}

const day = (d: number) => new Date(2026, 5, d);

const POINTS = [
  { id: 'lap-1', activityId: 'early', date: day(1), speed: 5.0, recordGapSpeed: 0.5 },
  { id: 'lap-2', activityId: 'stopped', date: day(2), speed: 0.4, offScale: 'slow' },
  { id: 'lap-3', activityId: 'middle', date: day(3), speed: 5.2, recordGapSpeed: 0.3 },
  {
    id: 'lap-4',
    activityId: 'mine',
    date: day(4),
    speed: 5.5,
    isBest: true,
    recordGapSpeed: 0,
    recordGapSecs: 0,
  },
].map((p) => ({
  direction: 'same',
  activityName: p.activityId,
  sectionTime: 600,
  x: 0,
  ...p,
})) as unknown as (PerformanceDataPoint & { x: number })[];

const FOCUS: FfiScatterFocus = {
  forward: {
    low: 4.5,
    high: 6,
    slowCount: 1,
    fastCount: 0,
    paceTicksMetric: [],
    paceTicksImperial: [],
  },
};

const PROGRESSION: FfiRecordProgressions = {
  forward: [
    {
      activityId: 'early',
      lapId: 'lap-1',
      activityDate: day(1).getTime() / 1000,
      sectionTime: 640,
      speed: 5.0,
    },
    {
      activityId: 'mine',
      lapId: 'lap-4',
      activityDate: day(4).getTime() / 1000,
      sectionTime: 580,
      speed: 5.5,
      improvementSecs: 60,
      improvementSpeed: 0.5,
    },
  ],
  reverse: [],
};

async function scatter(props: Partial<React.ComponentProps<typeof SectionScatterChart>> = {}) {
  const tree = await render(
    <SectionScatterChart
      chartData={POINTS}
      activityType="Ride"
      isDark={false}
      bestForwardIsRecord={false}
      bestReverseIsRecord={false}
      forwardStats={null}
      reverseStats={null}
      trendCurves={{}}
      highlightedActivityId="mine"
      scatterFocus={FOCUS}
      recordProgression={PROGRESSION}
      {...props}
    />
  );
  await layoutViews(tree, 400, 220);
  return tree;
}

/**
 * Scenario: the section scatter chart built its two trend lines and two
 * confidence bands inside the ChartCanvas render prop, so every scrub tick and
 * every parent render re-parsed four SVG path strings.
 *
 * Expected behaviour: the paths are pixels, so they are rebuilt only when the
 * box or the domain moves.
 */

describe('section scatter trend paths', () => {
  afterEach(() => jest.restoreAllMocks());

  vaultIt('shows only one direction, opening on the linked activity direction', async () => {
    const rendered: Record<string, unknown>[] = [];
    const circleComponent = Circle as unknown as {
      render: (props: Record<string, unknown>, ref: unknown) => React.ReactNode;
    };
    const originalRender = circleComponent.render;
    jest.spyOn(circleComponent, 'render').mockImplementation((props, ref) => {
      rendered.push(props);
      return originalRender(props, ref);
    });
    const tree = await render(chart({ highlightedActivityId: 'act-0' }));
    await layoutViews(tree, 400, 300);

    // Every reverse attempt, this activity among them, is a dot in the reverse colour.
    expect(rendered.filter((dot) => dot.color === directionPair.light.reverse)).toHaveLength(4);

    rendered.length = 0;
    await tree.rerender(chart({ highlightedActivityId: 'act-0', selectedDirection: 'forward' }));

    expect(rendered.filter((dot) => dot.color === directionPair.light.reverse)).toHaveLength(0);
  });

  // Built from the box the chart is given rather than from the canvas's own
  // measurement, so they survive a re-render that changes nothing.
  vaultIt('does not rebuild the trend paths on a render that changes nothing', async () => {
    const svg = jest.spyOn(Skia.Path, 'MakeFromSVGString');
    const tree = await render(chart());
    await layoutViews(tree, 400, 300);
    const atRest = svg.mock.calls.length;
    expect(atRest).toBeGreaterThan(0);

    await tree.rerender(chart());

    expect(svg.mock.calls.length).toBe(atRest);
  });

  vaultIt('rebuilds them when the drawn axis changes', async () => {
    const svg = jest.spyOn(Skia.Path, 'MakeFromSVGString');
    const tree = await render(chart());
    await layoutViews(tree, 400, 300);
    const atRest = svg.mock.calls.length;

    await tree.rerender(chart({ useTimeAxis: true }));

    expect(svg.mock.calls.length).toBeGreaterThan(atRest);
  });

  it.each([false, true])(
    'rings the point the engine flags, not the fastest, with the time axis %s',
    async (useTimeAxis) => {
      const rendered: Record<string, unknown>[] = [];
      const circleComponent = Circle as unknown as {
        render: (props: Record<string, unknown>, ref: unknown) => React.ReactNode;
      };
      const originalRender = circleComponent.render;
      jest.spyOn(circleComponent, 'render').mockImplementation((props, ref) => {
        rendered.push(props);
        return originalRender(props, ref);
      });
      const points = [
        {
          id: 'excluded',
          activityId: 'excluded',
          date: new Date(2026, 5, 1),
          speed: 8,
          sectionTime: 100,
          isExcluded: true,
          direction: 'same',
          x: 0,
        },
        {
          id: 'best',
          activityId: 'best',
          date: new Date(2026, 5, 2),
          speed: 6,
          sectionTime: 200,
          isBest: true,
          direction: 'same',
          x: 0.5,
        },
        {
          id: 'slower',
          activityId: 'slower',
          date: new Date(2026, 5, 3),
          speed: 9,
          sectionTime: 150,
          direction: 'same',
          x: 1,
        },
      ] as unknown as (PerformanceDataPoint & { x: number })[];
      const tree = await render(chart({ chartData: points, useTimeAxis }));
      await layoutViews(tree, 400, 300);
      // The points sit at x 0, 0.5 and 1, so the best one is drawn midway
      // between the first and the last, whatever styling the ring gives it.
      const xs = [...new Set(rendered.map((circle) => circle.cx as number))].sort((a, b) => a - b);
      expect(xs).toHaveLength(3);
      const ring = rendered.find((circle) => circle.color === colors.achievement);
      expect(ring).toBeDefined();
      expect(ring?.cx).toBeCloseTo((xs[0] + xs[2]) / 2);
    }
  );
});

/**
 * Scenario: the attempt scatter drawn on the engine's focus range, where this
 * activity holds the record and one stopped attempt lies far past the range.
 *
 * Expected behaviour: this activity carries both the reticle and the record
 * ring, the stopped attempt sits at the bottom edge as a triangle counted
 * under the plot, this activity's standing is written beside it, and no chart
 * text is set below 12 px.
 */

describe('the attempt scatter marks', () => {
  beforeAll(async () => {
    await initialiseI18n('en-AU');
  });

  it('draws the reticle and the record ring on this activity when it holds the record', async () => {
    const tree = await scatter();

    expect(tree.UNSAFE_getAllByType(ReticleMark)).toHaveLength(1);
    const rings = tree.UNSAFE_getAllByType(RecordRing);
    expect(rings).toHaveLength(1);
    const reticle = tree.UNSAFE_getByType(ReticleMark);
    expect(rings[0]?.props.x).toBe(reticle.props.x);
    expect(rings[0]?.props.y).toBe(reticle.props.y);
  });

  it('draws the reticle alone on this activity when another holds the record', async () => {
    const tree = await scatter({ highlightedActivityId: 'middle' });

    const reticle = tree.UNSAFE_getByType(ReticleMark);
    const ring = tree.UNSAFE_getByType(RecordRing);
    expect(ring.props.x).not.toBe(reticle.props.x);
  });

  it('holds back the record ring and staircase until the streams are read', async () => {
    const tree = await scatter({ recordsSettled: false });

    expect(tree.UNSAFE_queryAllByType(RecordRing)).toHaveLength(0);
    expect(tree.UNSAFE_getAllByType(ReticleMark)).toHaveLength(1);
  });

  it('puts the stopped attempt at the bottom edge', async () => {
    const tree = await scatter();

    const triangles = tree.UNSAFE_getAllByType(EdgeTriangleMark);
    expect(triangles).toHaveLength(1);
    expect(triangles[0]?.props.pointing).toBe('down');
  });

  it('writes this activity standing beside it from the engine gap', async () => {
    const newRecord = await scatter();
    expect(newRecord.getByTestId('section-scatter-standing')).toHaveTextContent(
      'New record, +1.1 mph'
    );

    const behind = await scatter({ highlightedActivityId: 'middle' });
    expect(behind.getByTestId('section-scatter-standing')).toHaveTextContent(
      '0.7 mph off the record'
    );
  });

  vaultIt('draws no selection ring before a point is chosen', async () => {
    const tree = await scatter();

    expect(tree.UNSAFE_queryAllByType(SelectionRing)).toHaveLength(0);
  });

  vaultIt('sets no plot text below 12 px: the axes and the standing', async () => {
    const tree = await scatter();

    const texts = [...tree.getByTestId('section-scatter-chart').findAllByType(Text)];
    const sized = texts.filter(
      (node) => typeof StyleSheet.flatten(node.props.style)?.fontSize === 'number'
    );
    expect(sized.length).toBeGreaterThan(0);
    const small = sized
      .filter((node) => (StyleSheet.flatten(node.props.style)?.fontSize ?? 12) < 12)
      .map((node) => node.props.children);
    expect(small).toEqual([]);
  });
});

describe('the attempt scatter y axis', () => {
  it('titles the axis with the direction faster lies in', async () => {
    const tree = await scatter();

    expect(tree.getByTestId('section-scatter-y-title')).toHaveTextContent('Faster ↑ · mph');
  });

  it('labels a time range on whole minutes inside the engine range', async () => {
    const points = [1029, 1100, 1200].map((time, i) => ({
      id: `lap-${i}`,
      activityId: `act-${i}`,
      date: day(i + 1),
      speed: 3,
      sectionTime: time,
      direction: 'same',
      x: i / 2,
    })) as unknown as (PerformanceDataPoint & { x: number })[];
    const tree = await scatter({
      chartData: points,
      useTimeAxis: true,
      scatterFocus: {
        forward: {
          low: 1029,
          high: 1200,
          slowCount: 0,
          fastCount: 0,
          paceTicksMetric: [],
          paceTicksImperial: [],
        },
      },
      recordProgression: { forward: [], reverse: [] },
    });

    expect(tree.queryByText('17:09')).toBeNull();
    expect(tree.getByText('20:00')).toBeTruthy();
    expect(tree.getByText('18:00')).toBeTruthy();
    expect(tree.getByText('19:00')).toBeTruthy();
  });
});
