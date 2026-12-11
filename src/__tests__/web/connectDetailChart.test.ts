/**
 * Scenario: the route and the section page draw their over-time and ahead-or-behind charts from
 * one model.
 *
 * Expected behaviour: the ahead-or-behind builder returns one line per selected attempt in
 * selection order, each in its compare class, and the latest and the typical attempt when nothing
 * is selected; an id with no lap is left out; the reference is named by the engine's activity.
 * The over-time series is in seconds, faster up, with the record steps beside it.
 */

import { compareColour } from '../../../web/connect/compare';
import {
  deltaLinesOf,
  directionOf,
  overTimeOf,
  pointsInDirection,
  referenceIn,
} from '../../../web/connect/detailChart';
import { pickedSideOf } from '../../../web/connect/routesDetail';
import { trendTimeOf } from '../../../web/connect/sectionDetail';

const floats = (values: number[]) =>
  Buffer.from(new Float32Array(values).buffer).toString('base64');

const direction = {
  referenceActivityId: 'ref',
  laps: [
    { activityId: 'a', deltaSecs: floats([0, 1, 2]) },
    { activityId: 'b', deltaSecs: floats([0, -1, -2]) },
    { activityId: 'c', deltaSecs: floats([0, 3, NaN]) },
  ],
  typicalDeltaSecs: floats([0, 0.5, 1]),
};

describe('the ahead or behind lines', () => {
  it('draws one line per selected attempt, in selection order and compare colours', () => {
    const set = deltaLinesOf(direction as never, ['c', 'a', 'b'], 25);
    expect(set.lines.map((line) => [line.id, line.colour])).toEqual([
      ['c', compareColour(0)],
      ['a', compareColour(1)],
      ['b', compareColour(2)],
    ]);
    expect(set.lines[0]?.values).toEqual([0, 3, null]);
    expect(set.metres).toEqual([0, 25, 50]);
    expect(set.referenceId).toBe('ref');
  });

  vaultIt('leaves out a selected id with no lap and keeps the others in their places', () => {
    const set = deltaLinesOf(direction as never, ['zz', 'b'], 25);
    expect(set.lines.map((line) => [line.id, line.colour])).toEqual([['b', compareColour(1)]]);
  });

  it('draws the latest attempt and the typical one with nothing selected', () => {
    const set = deltaLinesOf(direction as never, [], 25);
    expect(set.lines.map((line) => line.id)).toEqual(['c']);
    expect(set.typical).toEqual([0, 0.5, 1]);
  });

  vaultIt('draws at most ten and is empty without a direction', () => {
    const many = Array.from({ length: 12 }, (_, at) => `x${at}`);
    const wide = {
      ...direction,
      laps: many.map((id) => ({ ...direction.laps[0], activityId: id })),
    };
    expect(deltaLinesOf(wide as never, many, 25).lines).toHaveLength(10);
    expect(deltaLinesOf(null, ['a'], 25)).toEqual({
      metres: [],
      lines: [],
      typical: null,
      referenceId: null,
    });
  });
});

describe('the over time series', () => {
  it('plots seconds with the record steps and skips a lap with no finite time', () => {
    const plotted = overTimeOf(
      [
        {
          activityId: 'a',
          activityName: 'A',
          activityDate: 10,
          sectionTime: 300,
        },
        {
          activityId: 'b',
          activityName: 'B',
          activityDate: 20,
          sectionTime: Number.NaN,
        },
        {
          activityId: 'c',
          activityName: 'C',
          activityDate: 30,
          sectionTime: 280,
        },
      ],
      [
        { activityDate: 10, sectionTime: 300 },
        { activityDate: 30, sectionTime: 280 },
      ]
    );
    expect(plotted.points.map((p) => [p.activityId, p.sectionTime])).toEqual([
      ['a', 300],
      ['c', 280],
    ]);
    expect(plotted.steps).toEqual([
      [10_000, 300],
      [30_000, 280],
    ]);
  });
});

describe('the ahead or behind grid', () => {
  it('places each point by the grid step and has no typical line when the engine sent none', () => {
    const set = deltaLinesOf({ ...direction, typicalDeltaSecs: null } as never, ['b'], 10);
    expect(set.metres).toEqual([0, 10, 20]);
    expect(set.typical).toBeNull();
    expect(set.lines[0]?.values).toEqual([0, -1, -2]);
  });
});

const band = (value: number) => [{ time: 1, value, lower: value - 1, upper: value + 1 }];

const read = (hasReverseRuns: boolean) =>
  ({
    chartData: {
      hasReverseRuns,
      points: [
        {
          activityId: 'f1',
          direction: 'same',
          activityDate: 2,
          sectionTime: 100,
        },
        {
          activityId: 'r1',
          direction: 'reverse',
          activityDate: 1,
          sectionTime: 90,
        },
      ],
    },
    trendCurves: { forwardTime: band(100), reverseTime: band(90) },
    recordProgression: {
      forward: [{ activityDate: 2, sectionTime: 100 }],
      reverse: [{ activityDate: 1, sectionTime: 90 }],
    },
    curves: {
      gridStepM: 10,
      forward: { referenceActivityId: 'f1', referenceSource: 'auto', laps: [] },
      reverse: { referenceActivityId: 'r1', referenceSource: 'auto', laps: [] },
    },
  }) as never;

/* One direction of a performance read: the route and section pages share the direction choice. */
describe('one direction of a performance read', () => {
  it('offers reverse only when the route has reverse runs', () => {
    expect(directionOf(read(true), 'reverse')).toEqual(['reverse', ['forward', 'reverse']]);
    expect(directionOf(read(false), 'reverse')).toEqual(['forward', ['forward']]);
    expect(directionOf(read(true), null)[0]).toBe('forward');
  });

  it('reads the chosen direction’s trend band, record steps, points and reference', () => {
    const performance = read(true);
    expect(trendTimeOf(performance, 'reverse')?.[0]?.value).toBe(90);
    expect(trendTimeOf(performance, 'forward')?.[0]?.value).toBe(100);
    expect(pointsInDirection(performance, 'reverse').map((p) => p.activityId)).toEqual(['r1']);
    expect(pointsInDirection(performance, 'forward').map((p) => p.activityId)).toEqual(['f1']);
    expect(referenceIn(performance, 'reverse')).toEqual({
      id: 'r1',
      source: 'auto',
    });
    expect(referenceIn(performance, 'forward')).toEqual({
      id: 'f1',
      source: 'auto',
    });
  });

  vaultIt('has no reference where the read has no curves', () => {
    expect(referenceIn({ curves: null } as never, 'reverse')).toBeNull();
  });
});

describe('the picked attempt’s side against the chosen direction’s reference', () => {
  const rows = [
    { activityId: 'f1', movingTime: 100 },
    { activityId: 'r1', movingTime: 90 },
    { activityId: 'r2', movingTime: 95 },
  ] as never;

  it('colours against the reverse reference when reverse is chosen', () => {
    const performance = read(true);
    expect(pickedSideOf(rows, referenceIn(performance, 'reverse'), 'r2')).toBe('behind');
    expect(pickedSideOf(rows, referenceIn(performance, 'forward'), 'r2')).toBe('ahead');
  });

  vaultIt('has no side with nothing picked', () => {
    expect(pickedSideOf(rows, null, null)).toBeNull();
  });
});
