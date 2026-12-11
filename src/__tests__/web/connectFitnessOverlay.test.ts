/**
 * Scenario: the fitness chart over a range that is not one of the screen read's spans.
 *
 * Expected behaviour: the marks ask names the page's own range, a range that ended in the past
 * included. The last-year ask names the same dates a year earlier, a leap day clamped to the
 * 28th. Marks come from the start and load columns, an activity with no load draws none, and the
 * previous year's values are placed by the date a year on, so a leap year's extra day leaves a gap.
 */

import {
  alignPreviousYear,
  fitnessAsks,
  lastYearAsk,
  marksAsk,
  marksOf,
  yearBefore,
} from '../../../web/connect/fitnessOverlay';
import { preset } from '../../../web/connect/period';

const now = new Date(2026, 2, 15, 9, 30, 0);

const floats = (values: number[]): string => {
  const bytes = new Uint8Array(values.length * 8);
  const view = new DataView(bytes.buffer);
  values.forEach((value, at) => view.setFloat64(at * 8, value, true));
  return btoa(String.fromCharCode(...bytes));
};

describe('marksAsk', () => {
  it('names a custom range that ended last March, by its own two days', () => {
    const ask = marksAsk({ kind: 'custom', from: '2025-01-01', to: '2025-03-31' }, now);
    expect(ask.method).toBe('fitness.activities');
    expect(ask.params).toEqual({
      startTs: Date.UTC(2025, 0, 1) / 1000,
      endTs: Date.UTC(2025, 2, 31, 23, 59, 59) / 1000,
      sportFamilies: [],
      pair: null,
    });
  });

  it('reads all time from the epoch to the end of today', () => {
    expect(marksAsk(preset('allTime'), now).params).toEqual({
      startTs: 0,
      endTs: Date.UTC(2026, 2, 15, 23, 59, 59) / 1000,
      sportFamilies: [],
      pair: null,
    });
  });
});

describe('lastYearAsk', () => {
  it('names the same dates one year earlier', () => {
    const ask = lastYearAsk({ kind: 'custom', from: '2025-01-01', to: '2025-03-31' }, now);
    expect(ask.method).toBe('fitness.wellness');
    expect(ask.params).toEqual({ oldest: '2024-01-01', newest: '2024-03-31' });
  });

  vaultIt('clamps a leap day to the 28th of the year before', () => {
    const ask = lastYearAsk({ kind: 'custom', from: '2024-02-29', to: '2024-03-10' }, now);
    expect(ask.params).toEqual({ oldest: '2023-02-28', newest: '2023-03-10' });
    expect(yearBefore('2024-02-29')).toBe('2023-02-28');
  });

  vaultIt('shifts a day after a leap day back by the same calendar date', () => {
    expect(yearBefore('2025-03-01')).toBe('2024-03-01');
    expect(yearBefore('2026-03-15')).toBe('2025-03-15');
  });
});

describe('marksOf', () => {
  const answer = {
    ids: ['a', 'b', 'c'],
    names: ['One', 'Two', 'Three'],
    startDateLocal: ['2025-01-02T07:00:00', '2025-01-03T07:00:00', '2025-01-04T07:00:00'],
    sports: ['Ride', 'Run', 'Ride'],
    families: ['ride', 'run', 'ride'],
    load: floats([55, Number.NaN, 80]),
    movingTime: floats([3600, 1800, Number.NaN]),
    distance: floats([40_000, 5000, 60_000]),
  };

  it('keeps start, load, time and distance, and drops an activity with no load', () => {
    expect(marksOf(answer as never)).toEqual([
      {
        activityId: 'a',
        name: 'One',
        sportType: 'Ride',
        family: 'ride',
        startDateLocal: '2025-01-02T07:00:00',
        movingTime: 3600,
        distance: 40_000,
        load: 55,
      },
      {
        activityId: 'c',
        name: 'Three',
        sportType: 'Ride',
        family: 'ride',
        startDateLocal: '2025-01-04T07:00:00',
        movingTime: 0,
        distance: 60_000,
        load: 80,
      },
    ]);
  });

  vaultIt('is empty for no activities', () => {
    expect(
      marksOf({
        ...answer,
        ids: [],
        names: [],
        startDateLocal: [],
        load: '',
        movingTime: '',
        distance: '',
      } as never)
    ).toEqual([]);
  });
});

describe('alignPreviousYear', () => {
  const day = (date: string, ctl: number) => ({ date, ctl });

  it('places each value under the day a year on, and leaves a gap where the earlier year has none', () => {
    const current = ['2024-02-28', '2024-02-29', '2024-03-01'];
    const previous = {
      days: [day('2023-02-28', 40), day('2023-03-01', 42)],
      form: [-5, -4],
    };
    expect(alignPreviousYear(current, previous as never)).toEqual({
      fitness: [40, 40, 42],
      form: [-5, -5, -4],
    });
  });

  vaultIt('gives gaps when the earlier year holds nothing', () => {
    expect(alignPreviousYear(['2025-01-01'], { days: [], form: [] } as never)).toEqual({
      fitness: [null],
      form: [null],
    });
  });
});

describe('fitnessAsks', () => {
  const wellnessAsks = (lastYear: boolean) =>
    fitnessAsks(preset('last90Days'), now, lastYear).filter(
      (ask) => ask.method === 'fitness.wellness'
    );

  it('makes one wellness ask with the toggle off', () => {
    expect(wellnessAsks(false)).toHaveLength(1);
  });

  it('makes a second wellness ask for the dates a year earlier with the toggle on', () => {
    const [current, earlier] = wellnessAsks(true);
    expect(wellnessAsks(true)).toHaveLength(2);
    expect(current?.params).toEqual({ oldest: '2025-12-16', newest: '2026-03-15' });
    expect(earlier?.params).toEqual({ oldest: '2024-12-16', newest: '2025-03-15' });
  });

  it('sends no curve, best efforts, zones or loads ask: the pages that own them read them', () => {
    const methods = fitnessAsks(preset('last90Days'), now, false).map((ask) => ask.method);
    for (const method of [
      'fitness.powerCurve',
      'fitness.paceCurve',
      'fitness.bestEfforts',
      'fitness.zones',
      'fitness.loads',
    ]) {
      expect(methods).not.toContain(method);
    }
    expect(methods).toContain('fitness.wellness');
    expect(methods).toContain('fitness.screen');
  });
});
