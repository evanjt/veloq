// What the fitness chart's strip and last-year line ask of the phone, and how the answers are
// placed on the chart's day axis. The figures are the engine's: this file names the windows and
// matches days, and works out no figure of its own. No browser API, so a test drives it.

import { column } from './explore';
import { periodAsks, screenAsk, wallSeconds, type PanelAsk } from './fitness';
import { boundsOf, type Period } from './period';
import type { Methods } from './schema';

type Wellness = Methods['fitness.wellness']['result'];
type Activities = Methods['fitness.activities']['result'];

/** An activity as a mark under the chart: where it starts and the load it carries. */
export type Mark = {
  activityId: string;
  name: string;
  sportType: string;
  family: string;
  startDateLocal: string;
  movingTime: number;
  distance: number;
  load: number;
};

const dayOfWall = (seconds: number) => new Date(seconds * 1000).toISOString().slice(0, 10); // true-instant: wall-clock digits stored as UTC

const pad = (n: number) => String(n).padStart(2, '0');

/** The same calendar day one year earlier, `YYYY-MM-DD`; 29 February reads as 28 February. */
export function yearBefore(day: string): string {
  const year = Number(day.slice(0, 4)) - 1;
  const month = Number(day.slice(5, 7));
  const date = Number(day.slice(8, 10));
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${String(year).padStart(4, '0')}-${pad(month)}-${pad(Math.min(date, last))}`;
}

/** The window of a period in wall seconds; all time reads from the epoch, an open end to today's last second. */
function windowOf(period: Period, now: Date): { startTs: number; endTs: number } {
  const { oldestTs, newestTs } = boundsOf(period, now);
  return {
    startTs: oldestTs ?? 0,
    endTs:
      newestTs ??
      wallSeconds(new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59)),
  };
}

/** The activities of the page's own period, every sport family, with no line fitted. */
export function marksAsk(period: Period, now: Date): PanelAsk {
  return {
    slot: 'marks',
    method: 'fitness.activities',
    params: { ...windowOf(period, now), sportFamilies: [], pair: null },
  };
}

/** The wellness read for the period's dates one year earlier. */
export function lastYearAsk(period: Period, now: Date): PanelAsk {
  const { startTs, endTs } = windowOf(period, now);
  return {
    slot: 'lastYear',
    method: 'fitness.wellness',
    params: { oldest: yearBefore(dayOfWall(startTs)), newest: yearBefore(dayOfWall(endTs)) },
  };
}

/** The activities of an answer that carry a load, in the answer's order; a missing time or distance reads as zero. */
export function marksOf(answer: Activities): Mark[] {
  const load = column(answer.load);
  const movingTime = column(answer.movingTime);
  const distance = column(answer.distance);
  const known = (value: number | undefined) =>
    value !== undefined && Number.isFinite(value) ? value : 0;
  const marks: Mark[] = [];
  answer.ids.forEach((activityId, at) => {
    const value = load[at];
    if (value === undefined || !Number.isFinite(value)) return;
    marks.push({
      activityId,
      name: answer.names[at] ?? '',
      sportType: answer.sports[at] ?? '',
      family: answer.families[at] ?? 'other',
      startDateLocal: answer.startDateLocal[at] ?? '',
      movingTime: known(movingTime[at]),
      distance: known(distance[at]),
      load: value,
    });
  });
  return marks;
}

/**
 * The earlier year's fitness and form under the days of the current one: each current day takes
 * the value of the day a year before it, and a day the earlier year does not hold stays a gap.
 */
export function alignPreviousYear(
  days: readonly string[],
  previous: Pick<Wellness, 'days' | 'form'>
): { fitness: (number | null)[]; form: (number | null)[] } {
  const at = new Map(previous.days.map((day, n) => [day.date, n]));
  const place = (day: string) => at.get(yearBefore(day));
  return {
    fitness: days.map((day) => {
      const n = place(day);
      return n === undefined ? null : (previous.days[n]?.ctl ?? null);
    }),
    form: days.map((day) => {
      const n = place(day);
      return n === undefined ? null : (previous.form[n] ?? null);
    }),
  };
}

/** Every ask the page makes: the last-year wellness read only while the toggle is on. */
export function fitnessAsks(period: Period, now: Date, lastYear: boolean): PanelAsk[] {
  return [
    ...periodAsks(period, now),
    screenAsk(now),
    marksAsk(period, now),
    ...(lastYear ? [lastYearAsk(period, now)] : []),
  ];
}
