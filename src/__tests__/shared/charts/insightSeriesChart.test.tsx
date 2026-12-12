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

import { seriesChartHeight, seriesChartModel } from '@/shared/charts/seriesChart';
import { chartHeight } from '@/theme/chartConstants';
import React from 'react';
import { render } from '@testing-library/react-native';
import { InsightSeriesChart } from '@/shared/charts/InsightSeriesChart';
import { formatEpochDayUtc } from '@/shared/format/format';

const DAY = 86_400;
const formatDate = (epochSeconds: number) => `d${Math.round(epochSeconds / DAY)}`;

vaultDescribe('seriesChartHeight', () => {
  it('draws a series of six points or fewer at the glance height', () => {
    expect(seriesChartHeight(2)).toBe(chartHeight.glance);
    expect(seriesChartHeight(6)).toBe(chartHeight.glance);
  });

  it('draws a series of seven points or more at the trend height', () => {
    expect(seriesChartHeight(7)).toBe(chartHeight.trend);
    expect(seriesChartHeight(40)).toBe(chartHeight.trend);
  });
});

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
