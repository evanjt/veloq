/**
 * Scenario: the eFTP chart plots the engine's daily series and its badge
 * states the step the engine measured over the window the caption names.
 *
 * Expected behaviour: the view maps the engine's records onto local days and
 * carries the engine's step, and does not derive a second one from the points.
 */

import { ftpTrendView } from '@/features/fitness/lib/ftpTrendView';

/** The engine's day: midnight UTC. */
const midnightUtc = (day: string) => Date.parse(`${day}T00:00:00Z`) / 1000;

describe('ftpTrendView', () => {
  it('dates each point by the day the engine stored it for and keeps the engine order', () => {
    const view = ftpTrendView({
      latestFtp: 250,
      previousFtp: 240,
      deltaWatts: 10,
      lookbackDays: 30,
      latestComputed: false,
      previousComputed: false,
      sampleCount: 3,
      changes: [],
      historyDays: [],
      history: [
        { date: midnightUtc('2026-06-01'), value: 240 },
        { date: midnightUtc('2026-06-02'), value: 245 },
        { date: midnightUtc('2026-06-03'), value: 250 },
      ],
    });

    expect(view.series.map((p) => p.date)).toEqual(['2026-06-01', '2026-06-02', '2026-06-03']);
    expect(view.series.map((p) => p.eftp)).toEqual([240, 245, 250]);
  });

  it('states the engine step and its percentage of the earlier value', () => {
    const view = ftpTrendView({
      latestFtp: 250,
      previousFtp: 200,
      deltaWatts: 50,
      lookbackDays: 30,
      latestComputed: false,
      previousComputed: false,
      sampleCount: 91,
      changes: [],
      historyDays: [],
      history: [],
    });

    expect(view.latest).toBe(250);
    expect(view.change).toBe(50);
    expect(view.changePercent).toBeCloseTo(25, 5);
  });

  it('carries the window the engine measured the step over for the caption', () => {
    const view = ftpTrendView({
      latestFtp: 275,
      previousFtp: 270,
      deltaWatts: 5,
      lookbackDays: 30,
      latestComputed: false,
      previousComputed: false,
      sampleCount: 3,
      changes: [],
      historyDays: [],
      history: [
        { date: midnightUtc('2026-06-07'), value: 240 },
        { date: midnightUtc('2026-08-06'), value: 270 },
        { date: midnightUtc('2026-09-05'), value: 275 },
      ],
    });

    expect(view.change).toBe(5);
    expect(view.lookbackDays).toBe(30);
  });

  it('reports a fall with its sign', () => {
    const view = ftpTrendView({
      latestFtp: 180,
      previousFtp: 200,
      deltaWatts: -20,
      lookbackDays: 30,
      latestComputed: false,
      previousComputed: false,
      sampleCount: 91,
      changes: [],
      historyDays: [],
      history: [],
    });

    expect(view.change).toBe(-20);
    expect(view.changePercent).toBeCloseTo(-10, 5);
  });

  it('has no step when the engine had nothing to compare against', () => {
    const view = ftpTrendView({
      latestFtp: 250,
      lookbackDays: 30,
      latestComputed: false,
      previousComputed: false,
      sampleCount: 1,
      changes: [],
      historyDays: [],
      history: [{ date: midnightUtc('2026-06-03'), value: 250 }],
    });

    expect(view.latest).toBe(250);
    expect(view.change).toBe(0);
    expect(view.changePercent).toBe(0);
  });

  it('is empty without a stored estimate', () => {
    const view = ftpTrendView({
      lookbackDays: 30,
      latestComputed: false,
      previousComputed: false,
      sampleCount: 0,
      history: [],
      historyDays: [],
      changes: [],
    });

    expect(view.series).toEqual([]);
    expect(view.latest).toBe(0);
  });

  it('carries the engine glyph, so a step inside its deadband stays flat', () => {
    const view = ftpTrendView({
      latestFtp: 251,
      previousFtp: 250,
      deltaWatts: 1,
      glyph: '→',
      lookbackDays: 30,
      latestComputed: false,
      previousComputed: false,
      sampleCount: 2,
      changes: [],
      historyDays: [],
      history: [],
    });

    expect(view.glyph).toBe('→');
  });

  it('carries the glyph of a rise and of a fall', () => {
    const base = {
      latestFtp: 250,
      previousFtp: 240,
      lookbackDays: 30,
      latestComputed: false,
      previousComputed: false,
      sampleCount: 2,
      changes: [],
      historyDays: [],
      history: [],
    };

    expect(ftpTrendView({ ...base, deltaWatts: 10, glyph: '↑' }).glyph).toBe('↑');
    expect(ftpTrendView({ ...base, deltaWatts: -10, glyph: '↓' }).glyph).toBe('↓');
  });

  it('reads flat when the engine has no glyph, because it had nothing to compare', () => {
    const view = ftpTrendView({
      latestFtp: 250,
      lookbackDays: 30,
      latestComputed: false,
      previousComputed: false,
      sampleCount: 1,
      changes: [],
      historyDays: [],
      history: [{ date: midnightUtc('2026-06-03'), value: 250 }],
    });

    expect(view.glyph).toBe('→');
  });
});
