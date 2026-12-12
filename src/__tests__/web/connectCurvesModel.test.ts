/**
 * Scenario: the Curves page lays several windows of one curve on a chart.
 *
 * Expected behaviour: the address round-trips three windows, the ask names them in order with a
 * closed window carrying its last second, a seventh window is refused as full, and a window's
 * line is the answer's own samples.
 */

import {
  MAX_WINDOWS,
  addWindow,
  curveSetAsk,
  curvesChoices,
  curvesQuery,
  figuresAt,
  kindsOffered,
  lineOf,
  owedOf,
  positionsOf,
  type Answer,
} from '../../../web/connect/curves';
import { parse } from '../../../web/connect/router';

const NOW = new Date(2026, 5, 15, 9, 0, 0);

describe('the curves address', () => {
  it('round-trips the scope and two more windows', () => {
    const hash = '#/curves?kind=pace&sport=Swim&range=last30Days&w=prior,y2025';
    const choices = curvesChoices(parse(hash));
    expect(choices).toMatchObject({
      kind: 'pace',
      sport: 'Swim',
      period: { kind: 'preset', id: 'last30Days' },
      extra: ['prior', 'y2025'],
    });
    const written = curvesQuery(parse('#/curves'), choices);
    expect(curvesChoices(written)).toEqual(choices);
  });

  it('leaves defaults out and ignores unknown windows and a sport the kind lacks', () => {
    const choices = curvesChoices(parse('#/curves?sport=Swim&w=nonsense,prior,prior'));
    expect(choices.sport).toBe('Ride');
    expect(choices.extra).toEqual(['prior']);
    expect(curvesQuery(parse('#/curves'), curvesChoices(parse('#/curves'))).query).toEqual([]);
  });
});

describe('the kinds the phone offers', () => {
  it('offers heart rate only when the phone lists its curve method', () => {
    const lists = (listed: readonly string[]) => (method: string) => listed.includes(method);
    expect(kindsOffered(lists([]))).toEqual(['power', 'pace']);
    expect(kindsOffered(lists(['fitness.hrCurve']))).toEqual(['power', 'pace', 'hr']);
  });

  it('falls back to power for an address naming heart rate the phone does not offer', () => {
    const offered = kindsOffered(() => false);
    expect(curvesChoices(parse('#/curves?kind=hr'), offered).kind).toBe('power');
    expect(curvesChoices(parse('#/curves?kind=hr')).kind).toBe('hr');
  });
});

describe('the curve set ask', () => {
  it('names the windows in order, a closed one carrying its last second', () => {
    const choices = curvesChoices(parse('#/curves?range=last30Days&w=prior,y2025,yoy'));
    const ask = curveSetAsk(choices, NOW);
    expect(ask.windows.map((w) => w.days)).toEqual([30, 30, 365, 30]);
    expect(ask.windows[0]?.endTs).toBeNull();
    expect(ask.windows[1]?.endTs).toBe(Date.UTC(2026, 4, 16, 23, 59, 59) / 1000);
    expect(ask.windows[2]?.endTs).toBe(Date.UTC(2025, 11, 31, 23, 59, 59) / 1000);
    expect(ask.windows[3]?.endTs).toBe(Date.UTC(2025, 5, 15, 23, 59, 59) / 1000);
  });

  it('leaves the before and last year out for an all time scope', () => {
    const choices = curvesChoices(parse('#/curves?range=allTime&w=prior,yoy,y2024'));
    const ask = curveSetAsk(choices, NOW);
    expect(ask.windows).toHaveLength(2);
    expect(ask.windows[0]?.days).toBe(0);
  });
});

describe('adding a window', () => {
  const scope = { kind: 'preset', id: 'last90Days' } as const;

  it('refuses a seventh window and says it is full', () => {
    const five = ['prior', 'yoy', 'y2025', 'y2024', 'y2023'];
    expect(five.length + 1).toBe(MAX_WINDOWS);
    expect(addWindow(five, 'y2022', scope)).toEqual({
      extra: five,
      refused: 'full',
    });
  });

  it('refuses a window already held and the scope itself', () => {
    expect(addWindow(['prior'], 'prior', scope).refused).toBe('duplicate');
    expect(addWindow([], 'last90Days', scope).refused).toBe('duplicate');
    expect(addWindow(['prior'], 'yoy', scope)).toEqual({
      extra: ['prior', 'yoy'],
      refused: null,
    });
  });
});

describe('placing the answer', () => {
  const power = (secs: number[], watts: number[], ids: string[]) =>
    ({ secs, watts, activityIds: ids }) as never;
  const answer = {
    curves: [
      { power: power([60, 300], [400, 300], ['a', 'b']), pace: null, hr: null },
      {
        power: power([300, 1200], [310, 250], ['c', 'd']),
        pace: null,
        hr: null,
      },
      { power: null, pace: null, hr: null },
    ],
    checkpoints: [],
  } as unknown as Answer;

  it('takes each window as the answer carries it, empty where it has no curve', () => {
    expect(lineOf(answer, 0, 'power').xs).toEqual([60, 300]);
    expect(lineOf(answer, 2, 'power').xs).toEqual([]);
    expect(lineOf(answer, 9, 'power').xs).toEqual([]);
  });

  it('reads the heart-rate activities still owed, zero for another kind or a window with no curve', () => {
    const heart = (owed: number) =>
      ({ secs: [300], bpm: [170], activityIds: ['h'], owed }) as never;
    const owing = {
      curves: [
        { power: null, pace: null, hr: heart(0) },
        { power: null, pace: null, hr: heart(40) },
        { power: null, pace: null, hr: null },
      ],
      checkpoints: [],
    } as unknown as Answer;
    expect(owedOf(owing, 0, 'hr')).toBe(0);
    expect(owedOf(owing, 1, 'hr')).toBe(40);
    expect(owedOf(owing, 2, 'hr')).toBe(0);
    expect(owedOf(owing, 1, 'power')).toBe(0);
    expect(owedOf(owing, 9, 'hr')).toBe(0);
  });

  it('lists every window at a duration, none where a window has no sample', () => {
    const lines = [0, 1, 2].map((at) => lineOf(answer, at, 'power'));
    expect(positionsOf(lines)).toEqual([60, 300, 1200]);
    expect(figuresAt(lines, 300)).toEqual([
      { y: 300, activityId: 'b' },
      { y: 310, activityId: 'c' },
      null,
    ]);
  });
});
