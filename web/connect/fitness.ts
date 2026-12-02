// What the fitness page asks of the phone, and the slots its answers land in.
// No browser API, so a test drives it. The numbers shown are the engine's: this
// file only says which window each ask covers.

import { boundsOf, preset, trailingDays, windowOf, type Period } from './period';
import type { Methods } from './schema';

/** The period the page shows when its address names none. */
export const FITNESS_PERIOD: Period = preset('last90Days');

/** The spans, in days, the screen read works out its season and decoupling figures over. */
export const SCREEN_SPAN_DAYS = [42, 90, 180, 365] as const;

/** The next longer span the screen read offers than `days`, or null when none is longer. */
export const widerRange = (days: number): number | null =>
  SCREEN_SPAN_DAYS.find((span) => span > days) ?? null;

/** The preset that covers each span the screen read offers. */
const SPAN_PRESETS: Record<(typeof SCREEN_SPAN_DAYS)[number], Period> = {
  42: preset('last42Days'),
  90: preset('last90Days'),
  180: preset('last6Months'),
  365: preset('last12Months'),
};

/** The period that widens a window to the next longer span, or null when none is longer. */
export function widerPeriod(period: Period | null, today: Date): Period | null {
  const days = widerRange(trailingDays(period, today));
  return days === null ? null : SPAN_PRESETS[days as keyof typeof SPAN_PRESETS];
}

type Method = keyof Methods;

/** One ask: the slot its answer is kept in, the method and the params. */
export type PanelAsk = { slot: string; method: Method; params: object };

const pad = (n: number) => String(n).padStart(2, '0');

/** A local calendar day as `YYYY-MM-DD`. */
export function dayOf(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/**
 * A local wall-clock reading as the epoch seconds the engine stores activity
 * dates in: the same digits read as UTC.
 */
export function wallSeconds(date: Date): number {
  return (
    Date.UTC(
      date.getFullYear(),
      date.getMonth(),
      date.getDate(),
      date.getHours(),
      date.getMinutes(),
      date.getSeconds()
    ) / 1000
  );
}

/**
 * The present to the five minutes. A read that carries the time is keyed by it,
 * so the time given must hold still while a page stays open, or the read would
 * be asked again on every render.
 */
export function settledNow(now: number = Date.now()): Date {
  const step = 5 * 60 * 1000;
  return new Date(Math.floor(now / step) * step);
}

const midnight = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());

function daysBefore(date: Date, days: number): Date {
  const day = midnight(date);
  day.setDate(day.getDate() - days);
  return day;
}

/** The day wall-clock epoch seconds read, `YYYY-MM-DD`: the digits are a calendar reading stored as UTC. */
const dayOfWall = (seconds: number) => new Date(seconds * 1000).toISOString().slice(0, 10); // true-instant: wall-clock digits stored as UTC

/**
 * The days a curve ask takes and the end it names. A period that closed before today is asked by
 * its own days and last second, since the phone holds no curve that ends before today and works
 * it out from the rides. Any other period reaches back from today and names no end.
 */
function curveWindow(period: Period, now: Date): { days: number; ending: { endTs?: number } } {
  const { days, endTs } = windowOf(period, now);
  return endTs === null
    ? { days: trailingDays(period, now), ending: {} }
    : { days, ending: { endTs } };
}

/**
 * The panels whose window is the page's period: each is asked again when the period changes.
 * All time reads from the first day the engine could hold. The curves take a count of days back
 * from today, so they reach the period's first day and read on to the present, unless the period
 * closed before today, when they are asked for that window by its last second.
 */
export function periodAsks(period: Period, now: Date, sport = 'Ride'): PanelAsk[] {
  const { oldestTs, newestTs } = boundsOf(period, now);
  const startTs = oldestTs ?? 0;
  const endTs =
    newestTs ?? wallSeconds(new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59));
  const window = { startTs, endTs };
  const { days, ending } = curveWindow(period, now);
  return [
    {
      slot: 'wellness',
      method: 'fitness.wellness',
      params: { oldest: dayOfWall(startTs), newest: dayOfWall(endTs) },
    },
    { slot: 'loads', method: 'fitness.loads', params: window },
    {
      slot: 'zones',
      method: 'fitness.zones',
      params: {
        sportType: sport,
        zoneType: sport === 'Ride' ? 'power' : 'hr',
        ...window,
      },
    },
    {
      slot: 'powerCurve',
      method: 'fitness.powerCurve',
      params: { sport: 'Ride', days, ...ending },
    },
    {
      slot: 'paceCurve',
      method: 'fitness.paceCurve',
      params: {
        sport: sport === 'Swim' ? 'Swim' : 'Run',
        days,
        gap: false,
        ...ending,
      },
    },
  ];
}

/** The best efforts ask, which follows the page's period over the same window as the curves. */
export function bestEffortsAsk(period: Period, now: Date): PanelAsk {
  const { days, ending } = curveWindow(period, now);
  return {
    slot: 'bestEfforts',
    method: 'fitness.bestEfforts',
    params: { days, ...ending },
  };
}

const wallDay = (date: Date, end: boolean) => {
  const day = midnight(date);
  if (end) day.setHours(23, 59, 59, 0);
  return wallSeconds(day);
};

/**
 * The screen read, asked once per connection: the calendar windows run from
 * the start of last year and from a year of heatmap days back to today. The
 * season windows follow from the instant, which the engine reads.
 */
export function screenAsk(now: Date): PanelAsk {
  const today = midnight(now);
  const year = today.getFullYear();
  const span = (start: Date, end: Date) => ({
    startTs: wallDay(start, false),
    endTs: wallDay(end, true),
  });
  return {
    slot: 'screen',
    method: 'fitness.screen',
    params: {
      spanDays: [...SCREEN_SPAN_DAYS],
      windows: {
        heatmapFirstDay: dayOf(daysBefore(today, 364)),
        heatmapLastDay: dayOf(today),
        months: span(new Date(year - 1, 0, 1), today),
        nowWallSeconds: wallSeconds(now),
      },
    },
  };
}

/** Points as an SVG path, a gap wherever a value is missing. */
export function linePath(points: (readonly [number, number] | null)[]): string {
  let path = '';
  let pen = false;
  for (const point of points) {
    if (!point) {
      pen = false;
      continue;
    }
    path += `${pen ? 'L' : 'M'}${point[0].toFixed(1)} ${point[1].toFixed(1)}`;
    pen = true;
  }
  return path;
}

/** Where `value` falls between `low` and `high`, 0 to 1; the middle when they are equal. */
export function fraction(value: number, low: number, high: number): number {
  return high === low ? 0.5 : (value - low) / (high - low);
}
