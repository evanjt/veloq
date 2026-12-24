/**
 * Scenario: the insight sheets drew their history as a bare line with each
 * sample spread evenly by index, so a three-week gap between two efforts took
 * the same width as a day, and the axis dates sat on the wrong samples.
 *
 * Expected behaviour: a dated series is placed on its dates, the first and
 * last dates label the ends, the value axis is padded and never degenerate,
 * and a time series where lower is better can be drawn with the best at the
 * top.
 */

import { seriesChartModel } from '@/shared/charts/seriesChart';
import { act, fireEvent, render } from '@testing-library/react-native';
import { View } from 'react-native';
import { InsightSeriesChart } from '@/shared/charts/InsightSeriesChart';
import { InsightRowTrend } from '@/features/insights/components/InsightRowTrend';
import { formatEpochDayUtc } from '@/shared/format/format';
import { Circle, Path, RoundedRect } from '@shopify/react-native-skia';
import { colourTokens } from '@/theme';
import { contrastRatio } from '@/__tests__/__shared__/contrast';

const DAY = 86_400;
const formatDate = (epochSeconds: number) => `d${Math.round(epochSeconds / DAY)}`;

describe('seriesChartModel', () => {
  it('places each sample on its date, not its index', () => {
    const model = seriesChartModel(
      [
        { value: 300, date: 1 * DAY },
        { value: 290, date: 2 * DAY },
        { value: 310, date: 30 * DAY },
      ],
      { formatDate }
    );

    expect(model?.data.map((d) => d.x)).toEqual([1 * DAY, 2 * DAY, 30 * DAY]);
    expect(model?.data.map((d) => d.value)).toEqual([300, 290, 310]);
  });

  it('labels the first and last dates at the values they name', () => {
    const model = seriesChartModel(
      [
        { value: 50, date: 10 * DAY },
        { value: 52, date: 11 * DAY },
        { value: 55, date: 17 * DAY },
      ],
      { formatDate }
    );

    expect(model?.xLabels).toEqual([
      { label: 'd10', value: 10 * DAY },
      { label: 'd17', value: 17 * DAY },
    ]);
    const [lo, hi] = model!.xDomain;
    expect(lo).toBeLessThan(10 * DAY);
    expect(hi).toBeGreaterThan(17 * DAY);
  });

  it('adds a middle date label once the series is long enough to need one', () => {
    const samples = [1, 2, 3, 4, 9].map((day, i) => ({ value: 40 + i, date: day * DAY }));
    const model = seriesChartModel(samples, { formatDate });

    expect(model?.xLabels.map((l) => l.label)).toEqual(['d1', 'd4', 'd9']);
    expect(model?.xLabels[1].value).toBe(4 * DAY);
  });

  it('labels no middle date when the sample nearest the middle crowds an end', () => {
    const samples = [1, 2, 3, 4, 20].map((day, i) => ({ value: 40 + i, date: day * DAY }));
    const model = seriesChartModel(samples, { formatDate });

    expect(model?.xLabels.map((l) => l.label)).toEqual(['d1', 'd20']);
  });

  it('pads the value axis around the data', () => {
    const model = seriesChartModel(
      [
        { value: 40, date: DAY },
        { value: 60, date: 2 * DAY },
      ],
      { formatDate }
    );

    const [lo, hi] = model!.yDomain;
    expect(lo).toBeLessThan(40);
    expect(hi).toBeGreaterThan(60);
  });

  it('marks the value axis at round values that hold every sample', () => {
    const model = seriesChartModel(
      [72.3, 75.8, 79.3].map((value, i) => ({ value, date: (i + 1) * DAY })),
      { formatDate }
    );

    const marks = model!.yMarks!;
    const [low, high] = model!.yDomain;
    expect(marks[0]).toBe(high);
    expect(marks.at(-1)).toBe(low);
    expect(low).toBeLessThanOrEqual(72.3);
    expect(high).toBeGreaterThanOrEqual(79.3);
    expect([2.5, 5]).toContain(marks[0]! - marks[1]!);
  });

  it('lists the marks of an inverted axis with the lowest value first', () => {
    const model = seriesChartModel(
      [300, 280].map((value, i) => ({ value, date: (i + 1) * DAY })),
      { formatDate, invert: true }
    );

    const marks = model!.yMarks!;
    expect(marks[0]).toBe(model!.yDomain[1]);
    expect(marks[0]).toBeLessThan(marks.at(-1)!);
  });

  it('gives a flat series a value axis with height', () => {
    const model = seriesChartModel(
      [
        { value: 55, date: DAY },
        { value: 55, date: 2 * DAY },
      ],
      { formatDate }
    );

    const [lo, hi] = model!.yDomain;
    expect(lo).toBeLessThan(55);
    expect(hi).toBeGreaterThan(55);
  });

  it('puts the lowest value at the top when lower is better', () => {
    const model = seriesChartModel(
      [
        { value: 300, date: DAY },
        { value: 280, date: 2 * DAY },
      ],
      { formatDate, invert: true }
    );

    const [bottom, top] = model!.yDomain;
    expect(top).toBeLessThan(280);
    expect(bottom).toBeGreaterThan(300);
  });

  it('drops a sample that is not a number', () => {
    const model = seriesChartModel(
      [
        { value: 50, date: DAY },
        { value: Number.NaN, date: 2 * DAY },
        { value: 54, date: 3 * DAY },
      ],
      { formatDate }
    );

    expect(model?.data.map((d) => d.value)).toEqual([50, 54]);
  });

  it('draws nothing from fewer than two usable samples', () => {
    expect(seriesChartModel([], { formatDate })).toBeNull();
    expect(seriesChartModel([{ value: 50, date: DAY }], { formatDate })).toBeNull();
    expect(
      seriesChartModel(
        [
          { value: 50, date: DAY },
          { value: Number.POSITIVE_INFINITY, date: 2 * DAY },
        ],
        { formatDate }
      )
    ).toBeNull();
  });

  it('spreads an undated series by order and labels no dates', () => {
    const model = seriesChartModel([{ value: 3 }, { value: 4 }, { value: 6 }], { formatDate });

    expect(model?.data.map((d) => d.x)).toEqual([0, 1, 2]);
    expect(model?.data.every((d) => d.date === null)).toBe(true);
    expect(model?.xLabels).toEqual([]);
  });

  it('spreads a series whose dates are all one instant by order', () => {
    const model = seriesChartModel(
      [
        { value: 3, date: DAY },
        { value: 4, date: DAY },
        { value: 6, date: DAY },
      ],
      { formatDate }
    );

    expect(model?.data.map((d) => d.x)).toEqual([0, 1, 2]);
  });

  it('spans a shared range so two charts stacked over one time axis line up', () => {
    const range = { from: 1 * DAY, to: 100 * DAY };
    const fitness = seriesChartModel(
      [
        { value: 230, date: 1 * DAY },
        { value: 262, date: 90 * DAY },
      ],
      { formatDate, xRange: range }
    );
    const efforts = seriesChartModel(
      [
        { value: 300, date: 10 * DAY },
        { value: 320, date: 40 * DAY },
      ],
      { formatDate, invert: true, xRange: range }
    );

    expect(efforts?.xDomain).toEqual(fitness?.xDomain);
    expect(efforts?.xLabels.map((l) => l.label)).toEqual(['d1', 'd100']);
  });
});

/**
 * Scenario: engine-fed insight series carry the athlete's own wall clock stamped as UTC. A ride at
 * 23:30 on 5 March is stamped 2026-03-05T23:30Z, and a reader that formats it in the device zone
 * labels it 6 March east of Greenwich.
 *
 * Expected behaviour: the day label is the stamp's UTC day in every zone.
 */

const LATE_EVENING = Date.UTC(2026, 2, 5, 23, 30) / 1000;
const EARLY_MORNING = Date.UTC(2026, 2, 9, 0, 30) / 1000;

describe('InsightSeriesChart day labels', () => {
  it('labels a late-evening stamp with the day it was stamped', async () => {
    const tree = await render(
      <InsightSeriesChart
        samples={[
          { value: 2, date: EARLY_MORNING - 86400 * 7 },
          { value: 3, date: LATE_EVENING },
        ]}
        title="Efforts"
        color="#000"
        formatValue={(v) => String(v)}
      />
    );
    const readout = tree.getByTestId('insight-series-readout-date');
    expect(readout.props.children).toBe(formatEpochDayUtc(LATE_EVENING));
    expect(formatEpochDayUtc(LATE_EVENING)).toMatch(/5/);
  });
});

/**
 * Scenario: repeat efforts days apart on an axis of years were joined by straight lines, which
 * drew as vertical strokes between neighbouring dots.
 *
 * Expected behaviour: a history of separate efforts draws one line through them on the row's strip,
 * with the best marked, and dots only in the sheet; a continuous series keeps its line.
 */

const EFFORTS = [3, 5, 90, 400, 402, 700].map((day, i) => ({
  value: 300 - i,
  date: day * DAY,
}));

type Rendered = Awaited<ReturnType<typeof render>>;

const strokedPaths = (tree: Rendered) => tree.queryAllByTestId('skia-path');

describe('separate efforts', () => {
  const history = (efforts: boolean) => ({
    kind: 'timeline' as const,
    series: [{ label: 'Time', points: EFFORTS }],
    target: '/section/s1' as never,
    ...(efforts ? {} : { efforts: false }),
  });

  it('draws the row strip as one line through every effort and a marked dot on the best', async () => {
    const tree = await render(
      <InsightRowTrend history={history(true)} color="#0D9488" isDark={false} />
    );
    expect(strokedPaths(tree)).toHaveLength(1);
    expect(tree.queryAllByTestId('skia-circle')).toHaveLength(1);
  });

  it('spaces efforts evenly in order, so five on one day never stack', async () => {
    const day = 40 * DAY;
    const points = [3, 5, 90, 400, 402, 700, 701, 702, 703].map((d, i) => ({
      value: 300 - i,
      date: i >= 3 && i < 8 ? day + i : d * DAY,
    }));
    const tree = await render(
      <InsightRowTrend
        history={{ kind: 'timeline', series: [{ label: 'Time', points }], target: '/s' as never }}
        color="#0D9488"
        isDark={false}
      />
    );
    const d: string = tree.UNSAFE_getAllByType(Path)[0]!.props.path;
    const xs = [...d.matchAll(/[ML]([-\d.]+) /g)].map((m) => Number(m[1]));
    expect(xs).toHaveLength(9);
    xs.slice(1).forEach((x, i) => expect(x).toBeGreaterThan(xs[i]!));
  });

  it('keeps the row strip line for a series declared continuous', async () => {
    const tree = await render(
      <InsightRowTrend history={history(false)} color="#0D9488" isDark={false} />
    );
    expect(strokedPaths(tree).length).toBeGreaterThan(0);
  });

  it('draws a falling value of an inverted sparkline rising, as the sheet does', async () => {
    const points = [50, 48, 46, 44, 42, 40].map((value, i) => ({ value, date: (100 + i) * DAY }));
    const tree = await render(
      <InsightRowTrend
        history={{
          kind: 'sparkline',
          series: [{ label: 'Heart rate', points }],
          inverted: true,
          target: '/section/s1' as never,
        }}
        color="#0D9488"
        isDark={false}
      />
    );
    const d: string = tree.UNSAFE_getAllByType(Path)[0]!.props.path;
    const ys = [...d.matchAll(/[ML]([-\d.]+) ([-\d.]+)/g)].map((m) => Number(m[2]));
    expect(ys).toHaveLength(6);
    expect(ys[5]!).toBeLessThan(ys[0]!);
  });

  it('draws a running week too short for an outline as a solid bar in the marked colour', async () => {
    const week = (i: number) => ({ date: i * 7 * DAY, value: i === 5 ? 1 : 10 });
    const tree = await render(
      <InsightRowTrend
        history={{
          kind: 'bars',
          series: [
            {
              label: 'Load',
              points: [0, 1, 2, 3, 4, 5].map((i) => ({ ...week(i), partial: i === 5 })),
            },
          ],
          mark: { date: 5 * 7 * DAY },
          target: '/s' as never,
        }}
        color="#0D9488"
        isDark={false}
      />
    );
    const bars = tree.UNSAFE_getAllByType(RoundedRect);
    const last = bars[bars.length - 1]!.props;
    expect(last.style).not.toBe('stroke');
    expect(last.color).toBe('#0D9488');
    expect(last.height).toBeGreaterThanOrEqual(2);
  });

  it.each([
    ['light', false, '#0D9488'],
    ['dark', true, '#2DD4BF'],
  ])('draws every mark at 3:1 or more on the card, with no opacity, in %s', async (_n, dark, c) => {
    const surface = colourTokens[dark ? 'dark' : 'light'].surface;
    const histories = [
      history(true),
      history(false),
      {
        kind: 'bars' as const,
        series: [
          { label: 'A', points: EFFORTS.map((p) => ({ ...p, value: 5 })) },
          { label: 'B', points: EFFORTS.map((p) => ({ ...p, value: 4 })) },
        ],
        mark: { date: EFFORTS[5]!.date },
        target: '/s' as never,
      },
    ];
    for (const h of histories) {
      const tree = await render(<InsightRowTrend history={h} color={c} isDark={dark} />);
      const drawn = [
        ...tree.UNSAFE_queryAllByType(Path),
        ...tree.UNSAFE_queryAllByType(Circle),
        ...tree.UNSAFE_queryAllByType(RoundedRect),
      ];
      for (const node of drawn) {
        expect(node.props.opacity ?? 1).toBe(1);
        // The ring under a dot is the card itself.
        if (node.props.color === surface) continue;
        expect(contrastRatio(node.props.color, surface)).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it('starts the first sample clear of the widest value label', () => {
    const plotWidth = 300;
    const labelWidth = 40;
    const model = seriesChartModel(EFFORTS, {
      formatDate,
      clearLeft: { plotWidth, labelWidth },
    })!;
    const [lo, hi] = model.xDomain;
    const firstX = ((model.data[0]!.x - lo) / (hi - lo)) * plotWidth;
    expect(firstX).toBeGreaterThanOrEqual(labelWidth - 1e-6);
  });
});

/**
 * Scenario: the heart rate sheet drew each effort's dot but not the two block levels the card's
 * claim compares.
 *
 * Expected behaviour: each level inside the axis draws one segment over its block, and none
 * draws when no levels are given or a level lies off the axis.
 */
describe('block levels', () => {
  const samples = [3, 5, 90, 400, 402, 700].map((day, i) => ({ value: 150 + i, date: day * DAY }));
  const draw = async (levels?: { from: number; to: number; value: number }[]) => {
    const tree = await render(
      <InsightSeriesChart
        samples={samples}
        title="Heart rate"
        color="#000"
        formatValue={(v) => String(v)}
        pointColor="#888"
        joined={false}
        {...(levels ? { levels } : {})}
      />
    );
    // The canvas draws only once it has been measured.
    await act(async () => {
      for (const node of tree.UNSAFE_getAllByType(View).filter((n) => n.props.onLayout)) {
        await fireEvent(node, 'layout', { nativeEvent: { layout: { width: 320, height: 150 } } });
      }
    });
    return tree;
  };

  const lines = (tree: Awaited<ReturnType<typeof draw>>) =>
    tree.queryAllByTestId('skia-line').length;

  it('draws a segment per level, beside the grid', async () => {
    const plain = lines(await draw());
    const tree = await draw([
      { from: 3 * DAY, to: 400 * DAY, value: 152 },
      { from: 400 * DAY, to: Infinity, value: 154 },
    ]);
    expect(lines(tree)).toBe(plain + 2);
  });

  it('draws nothing for a level off the axis', async () => {
    const plain = lines(await draw());
    const off = await draw([{ from: 3 * DAY, to: 400 * DAY, value: 40 }]);
    expect(lines(off)).toBe(plain);
  });
});
