/**
 * Scenario: a screen reader reads a chart as one sentence and the Show data sheet as a table,
 * both built from the rows the chart plots.
 *
 * Expected behaviour: the sentence names the span, the latest value, the range and the average
 * of the plotted values, skipping a missing day rather than counting it as zero, and says so
 * plainly when nothing is plotted.
 */

import {
  curveSummary,
  daysTable,
  heatmapSummary,
  seriesSummary,
  type SummaryDay,
} from '@/shared/charts';
import { i18n, initialiseI18n } from '@/i18n';

const t = i18n.t.bind(i18n);
const watts = (v: number) => `${Math.round(v)} W`;

const tide = (values: (number | null)[]) => ({
  name: 'Tide height',
  unit: 'cm',
  format: (v: number) => `${Math.round(v)} cm`,
  points: values.map((value, i) => ({ label: `${i + 1} Mar`, value })),
});

beforeAll(async () => {
  await initialiseI18n();
});

describe('seriesSummary', () => {
  it('names the span, the latest value, the range and the average', () => {
    expect(seriesSummary(tide([10, 40, 30]), t)).toBe(
      'Tide height, 1 Mar to 3 Mar: latest 30 cm, range 10 cm to 40 cm, average 27 cm.'
    );
  });

  it('skips a missing day rather than reading it as zero', () => {
    expect(seriesSummary(tide([10, null, 30]), t)).toBe(
      'Tide height, 1 Mar to 3 Mar: latest 30 cm, range 10 cm to 30 cm, average 20 cm.'
    );
  });
});

describe('curveSummary', () => {
  const kiln = (values: number[]) => ({
    name: 'Kiln output',
    format: watts,
    points: values.map((value, i) => ({ label: `${(i + 1) * 10} s`, value })),
  });

  it('reads the curve from its first to its last point, with its peak', () => {
    expect(curveSummary(kiln([900, 600, 300]), t)).toBe(
      'Kiln output, 10 s to 30 s: 900 W at 10 s, 300 W at 30 s, peak 900 W.'
    );
  });

  it('takes the lowest value as the peak of a pace curve', () => {
    const pace = { ...kiln([300, 240, 330]), name: 'Rowing pace', lowerIsBetter: true };
    expect(curveSummary(pace, t)).toBe(
      'Rowing pace, 10 s to 30 s: 300 W at 10 s, 330 W at 30 s, peak 240 W.'
    );
  });
});

const kilnDays = (counts: number[], hours: (number | null)[] = []): SummaryDay[] =>
  counts.map((count, i) => ({
    label: `${i + 1} May`,
    count,
    value: hours[i],
    cells: [String(count)],
  }));
const hoursOf = (v: number) => `${v} h`;

describe('heatmapSummary', () => {
  it('names the peak day across a gap, skipping a day with no figure', () => {
    expect(
      heatmapSummary('Kiln calendar', kilnDays([1, 0, 2, 1], [2, null, null, 5]), hoursOf, t)
    ).toBe('Kiln calendar, 1 May to 4 May: active on 3 of 4 days. Peak 5 h on 4 May.');
  });

  it('names no peak when no active day has a figure', () => {
    expect(heatmapSummary('Kiln calendar', kilnDays([1, 0], [null, 9]), hoursOf, t)).toBe(
      'Kiln calendar, 1 May to 2 May: active on 1 of 2 days.'
    );
  });
});

describe('daysTable', () => {
  it('has one row per active day, its cells after the date', () => {
    const table = daysTable('Firings', ['Date', 'Activities'], kilnDays([1, 0, 2]));
    expect(table.columns).toEqual(['Date', 'Activities']);
    expect(table.rows).toEqual([
      { key: '1 May', cells: ['1 May', '1'] },
      { key: '3 May', cells: ['3 May', '2'] },
    ]);
  });
});
