/**
 * Scenario: the fitness and insights dashboards lay out the engine's numbers.
 *
 * Expected behaviour: the range and sport live in the address, and the lanes,
 * bands and rows each panel draws are built from the engine's numbers.
 */

import {
  FITNESS_SPORTS,
  fitnessChoices,
  fitnessQuery,
  decouplingRows,
  formText,
  formZoneBands,
  loadTrendOnDateAxis,
  dotFamilies,
  monthTickLabels,
  wellnessLanes,
  type WellnessDay,
} from '../../../web/connect/dashboard';
import { parse, write } from '../../../web/connect/router';

describe('the fitness address', () => {
  const last90 = { kind: 'preset', id: 'last90Days' } as const;

  it('reads the period and sport from the query and falls back to the defaults', () => {
    expect(fitnessChoices(parse('#/fitness?range=last6Months&sport=Run'))).toEqual({
      period: { kind: 'preset', id: 'last6Months' },
      sport: 'Run',
      open: null,
      lastYear: false,
    });
    expect(fitnessChoices(parse('#/fitness?range=180&sport=Kayak'))).toEqual({
      period: last90,
      sport: FITNESS_SPORTS[0],
      open: null,
      lastYear: false,
    });
  });

  it('reads a custom range of two days', () => {
    expect(fitnessChoices(parse('#/fitness?from=2026-01-01&to=2026-02-01')).period).toEqual({
      kind: 'custom',
      from: '2026-01-01',
      to: '2026-02-01',
    });
  });

  it('writes a choice into the hash and drops the defaults it does not need', () => {
    const route = fitnessQuery(parse('#/fitness'), {
      period: { kind: 'preset', id: 'last12Months' },
      sport: 'Run',
      open: 'i9',
      lastYear: false,
    });
    expect(write(route)).toBe('#/fitness?range=last12Months&sport=Run&open=i9');
    expect(
      write(fitnessQuery(route, { period: last90, sport: 'Ride', open: null, lastYear: false }))
    ).toBe('#/fitness');
  });

  it('replaces the period it holds, whichever form it was written in', () => {
    const custom = fitnessQuery(parse('#/fitness?focus=hrv'), {
      period: { kind: 'custom', from: '2026-01-01', to: '2026-02-01' },
      sport: 'Ride',
      open: null,
      lastYear: false,
    });
    expect(write(custom)).toBe('#/fitness?focus=hrv&from=2026-01-01&to=2026-02-01');
    expect(
      write(
        fitnessQuery(custom, {
          period: { kind: 'preset', id: 'thisYear' },
          sport: 'Ride',
          open: null,
          lastYear: false,
        })
      )
    ).toBe('#/fitness?focus=hrv&range=thisYear');
  });
});

describe('wellnessLanes', () => {
  const day = (date: string, extra: Partial<WellnessDay> = {}): WellnessDay => ({
    date,
    hrv: null,
    restingHr: null,
    weight: null,
    sleepSecs: null,
    ...extra,
  });

  it('gives every lane one value per day, with a gap where a day has none', () => {
    const lanes = wellnessLanes([
      day('2026-03-01', { hrv: 60, sleepSecs: 7200 }),
      day('2026-03-02', { restingHr: 48, weight: 70.5 }),
    ]);
    expect(lanes.map((lane) => lane.key)).toEqual(['hrv', 'restingHr', 'sleep', 'weight']);
    expect(lanes.every((lane) => lane.values.length === 2)).toBe(true);
    expect(lanes[0]?.values[0]).toBe(60);
    expect(lanes[0]?.values[1]).toBeNaN();
    expect(lanes[2]?.values[0]).toBe(2);
  });

  it('leaves out a lane no day has a value for', () => {
    const lanes = wellnessLanes([day('2026-03-01', { hrv: 55 }), day('2026-03-02')]);
    expect(lanes.map((lane) => lane.key)).toEqual(['hrv']);
  });

  it('returns nothing for no days', () => {
    expect(wellnessLanes([])).toEqual([]);
  });
});

const EDGES = [-30, -10, 5, 25];

describe('formZoneBands', () => {
  it('splits a range at the edges the engine sends, lowest first', () => {
    expect(formZoneBands(EDGES, -40, 30).map((b) => [b.zone, b.from, b.to])).toEqual([
      ['highRisk', -40, -30],
      ['optimal', -30, -10],
      ['greyZone', -10, 5],
      ['fresh', 5, 25],
      ['transition', 25, 30],
    ]);
  });

  it('keeps only the bands the range reaches, clipped to it', () => {
    expect(formZoneBands(EDGES, -20, 0).map((b) => [b.zone, b.from, b.to])).toEqual([
      ['optimal', -20, -10],
      ['greyZone', -10, 0],
    ]);
  });

  it('cuts where the engine says, not at any edge held here', () => {
    expect(formZoneBands([0, 10, 20, 30], -5, 35).map((b) => [b.zone, b.from, b.to])).toEqual([
      ['highRisk', -5, 0],
      ['optimal', 0, 10],
      ['greyZone', 10, 20],
      ['fresh', 20, 30],
      ['transition', 30, 35],
    ]);
  });

  it('returns nothing for an empty or inverted range', () => {
    expect(formZoneBands(EDGES, 3, 3)).toEqual([]);
    expect(formZoneBands(EDGES, 5, -5)).toEqual([]);
  });
});

describe('monthTickLabels', () => {
  it('names the month on the first day shown of each month and leaves the rest unlabelled', () => {
    const labels = monthTickLabels(
      ['2026-01-30', '2026-01-31', '2026-02-01', '2026-02-02'],
      'en-GB'
    );
    expect(labels).toEqual(['Jan', null, 'Feb', null]);
  });

  it('is empty for no days', () => {
    expect(monthTickLabels([], 'en-GB')).toEqual([]);
  });
});

describe('decouplingRows', () => {
  const source = {
    activityId: 'a1',
    name: 'Long ride',
    startDateLocal: '2026-05-02T08:00:00',
    decoupling: 4.26,
    computedHere: false,
  };

  it('lists the ride of each span and leaves out a span with none', () => {
    expect(
      decouplingRows([
        { days: 42, source },
        { days: 90, source: null },
      ])
    ).toEqual([
      { days: 42, activityId: 'a1', name: 'Long ride', date: '2026-05-02', decoupling: 4.3 },
    ]);
  });
});

describe('dotFamilies', () => {
  it('lists each family the engine named once, in the weekly hours order, strength included', () => {
    const dots = [
      { family: 'strength' },
      { family: 'ride' },
      { family: 'strength' },
      { family: 'water' },
    ];
    expect(dotFamilies(dots)).toEqual(['ride', 'water', 'strength']);
  });

  it('names no family for no dots', () => {
    expect(dotFamilies([])).toEqual([]);
  });
});

describe('formText', () => {
  it('prints one decimal, with a percent sign under the percentage unit', () => {
    expect(formText(-12.34, false)).toBe('-12.3');
    expect(formText(20, true)).toBe('20.0%');
  });

  it('prints nothing for a day with no form', () => {
    expect(formText(null, true)).toBe('');
    expect(formText(null, false)).toBe('');
  });
});

describe('loadTrendOnDateAxis', () => {
  it('moves the engine line from days off its origin day to milliseconds on a date axis', () => {
    const line = loadTrendOnDateAxis({
      originDay: '2026-09-01',
      slopePerDay: 10,
      intercept: 25,
      spread: 4,
    })!;
    const at = (day: string) => line.intercept + line.slope * Date.parse(`${day}T00:00:00Z`);
    expect(at('2026-09-01')).toBeCloseTo(25, 6);
    expect(at('2026-09-03')).toBeCloseTo(45, 6);
    expect(line.spread).toBe(4);
  });

  it('draws nothing when the engine sent no line', () => {
    expect(loadTrendOnDateAxis(null)).toBeNull();
  });
});
