// What the fitness and insights dashboards lay out. No browser API, so a test
// drives it. The numbers shown are the engine's: this file only chooses which
// rows go where and how they are ordered.

import type { Period } from './period';
import type { Route } from './router';
import { queryValue } from './router';
import type { Trend } from './charts/scale';
import { dayOfWall } from './fitness';
import type { Methods } from './schema';
import { orderRows } from './tableOrder';
import { readScope, SCOPE_SPORTS, writeScope } from './scope';

/** The sports the sport control offers; it picks the zone and curve reads. */
export const FITNESS_SPORTS = SCOPE_SPORTS;
export type FitnessSport = (typeof FITNESS_SPORTS)[number];

export type FitnessChoices = {
  /** The window every panel but the calendar reads, Best efforts included. */
  period: Period;
  sport: FitnessSport;
  open: string | null;
  /** Whether the chart also draws the same dates a year earlier. */
  lastYear: boolean;
};

/** The period, sport and open activity an address holds; anything unknown is the default. */
export function fitnessChoices(route: Route): FitnessChoices {
  const { period, sport } = readScope(route);
  return {
    period,
    sport,
    open: queryValue(route, 'open') || null,
    lastYear: queryValue(route, 'lastYear') === '1',
  };
}

/** The route with these choices written into its query; a default is left out. */
export function fitnessQuery(route: Route, choices: FitnessChoices): Route {
  const scoped = writeScope(route, {
    ...readScope(route),
    period: choices.period,
    sport: choices.sport,
  });
  const query = scoped.query.filter(([key]) => key !== 'open' && key !== 'lastYear');
  if (choices.open) query.push(['open', choices.open]);
  if (choices.lastYear) query.push(['lastYear', '1']);
  return { ...scoped, query };
}

/** Joins the ids of a day's activities in the `open` choice. */
export const OPEN_SEPARATOR = ',';

/** The activity ids the `open` choice holds: one for a picked activity, several for a picked day. */
export function openedIds(open: string | null): string[] {
  return open ? open.split(OPEN_SEPARATOR).filter(Boolean) : [];
}

type Dot = { activityId: string; startDateLocal: string };

/** The activities that began on a local day, `YYYY-MM-DD`, in start order. */
export function dotsOnDay(dots: readonly Dot[], day: string): string[] {
  return dotsOnDays(dots, [day]);
}

/** The seven local days from a week's start, `YYYY-MM-DD`. */
export function weekDays(start: string): string[] {
  const first = Date.parse(`${start.slice(0, 10)}T00:00:00Z`);
  return Array.from({ length: 7 }, (_, n) =>
    new Date(first + n * 86_400_000).toISOString().slice(0, 10)
  );
}

/** The activities that began on any of the days, in start order. */
export function dotsOnDays(dots: readonly Dot[], days: readonly string[]): string[] {
  return dots
    .filter((dot) => days.includes(dot.startDateLocal.slice(0, 10)))
    .sort((a, b) => (a.startDateLocal < b.startDateLocal ? -1 : 1))
    .map((dot) => dot.activityId);
}

/** A month's label in the page language, from the table's `YYYY-MM` sort key. */
export function monthLabel(key: string, locale: string): string {
  const [year, month] = key.split('-').map(Number);
  if (!year || !month) return key;
  return new Intl.DateTimeFormat(locale, {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(year, month - 1, 1)));
}

export type MonthRow = {
  key: string;
  count: number | null;
  load: number | null;
  distance: number | null;
  duration?: number | null;
};

export type MonthColumn = 'month' | 'count' | 'load' | 'distance' | 'duration';

/** The months table as rows, one per calendar month the screen read holds. */
export function monthRows(months: Methods['fitness.screen']['result']['months']): MonthRow[] {
  return months.map((month) => ({
    key: `${month.year}-${String(month.month).padStart(2, '0')}`,
    count: month.stats.count,
    load: month.stats.totalTss,
    distance: month.stats.totalDistance,
    duration: month.stats.totalDuration,
  }));
}

/**
 * The rows ordered by one column. A row with no value for the column goes last
 * in either direction, and rows with equal values keep their order.
 */
export function sortMonths(
  rows: readonly MonthRow[],
  column: MonthColumn,
  direction: 'asc' | 'desc'
): MonthRow[] {
  return orderRows(rows, { column, descending: direction === 'desc' }, (row, name) =>
    name === 'month' ? row.key : (row[name] ?? null)
  );
}

type HeatDay = { date: string; intensity: number; activityCount: number };
export type Cell = HeatDay | null;
export type CalendarYear = { year: number; weeks: Cell[][] };

/** The weekday of a `YYYY-MM-DD` day, 0 for Sunday. */
function weekday(date: string): number {
  const [y = 0, m = 1, d = 1] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/**
 * The heatmap days as one row of weeks per calendar year, newest year first.
 * Each week holds seven cells from `firstDay` (0 for Sunday, 1 for Monday); a
 * day the read does not hold is an empty cell.
 */
export function calendarYears(days: readonly HeatDay[], firstDay: number): CalendarYear[] {
  const byYear = new Map<number, HeatDay[]>();
  for (const day of days) {
    const year = Number(day.date.slice(0, 4));
    byYear.set(year, [...(byYear.get(year) ?? []), day]);
  }
  return [...byYear.entries()]
    .sort(([a], [b]) => b - a)
    .map(([year, held]) => {
      const sorted = [...held].sort((a, b) => (a.date < b.date ? -1 : 1));
      const weeks: Cell[][] = [];
      let week: Cell[] = [];
      let column = (weekday(sorted[0]?.date ?? '') - firstDay + 7) % 7;
      for (let pad = 0; pad < column; pad++) week.push(null);
      for (const day of sorted) {
        column = (weekday(day.date) - firstDay + 7) % 7;
        while (week.length < column) week.push(null);
        week.push(day);
        if (week.length === 7) {
          weeks.push(week);
          week = [];
        }
      }
      if (week.length > 0) {
        while (week.length < 7) week.push(null);
        weeks.push(week);
      }
      return { year, weeks };
    });
}

/** The engine's sport families in the order a legend lists them. */
const FAMILY_ORDER = ['ride', 'winter', 'run', 'water', 'foot', 'strength', 'other'];

/** The families the dots name, each once, in legend order. */
export function dotFamilies(dots: readonly { family: string }[]): string[] {
  const named = new Set(dots.map((dot) => dot.family));
  const rank = (family: string) => {
    const at = FAMILY_ORDER.indexOf(family);
    return at < 0 ? FAMILY_ORDER.length : at;
  };
  return [...named].sort((a, b) => rank(a) - rank(b));
}

const FORM_ZONES = ['highRisk', 'optimal', 'greyZone', 'fresh', 'transition'] as const;
export type FormZone = (typeof FORM_ZONES)[number];

/**
 * The form zones a range reaches, each clipped to it, lowest first. `edges` are
 * the engine's, in the unit the athlete reads form in.
 */
export function formZoneBands(
  edges: readonly number[],
  low: number,
  high: number
): { zone: FormZone; from: number; to: number }[] {
  if (!(high > low)) return [];
  const bounds = [-Infinity, ...edges, Infinity];
  return FORM_ZONES.flatMap((zone, i) => {
    const from = Math.max(low, bounds[i] ?? -Infinity);
    const to = Math.min(high, bounds[i + 1] ?? Infinity);
    return to > from ? [{ zone, from, to }] : [];
  });
}

/** A form figure as the athlete reads it: one decimal, and a percent sign under the percentage unit. */
export function formText(value: number | null, asPercent: boolean): string {
  return value === null ? '' : `${value.toFixed(1)}${asPercent ? '%' : ''}`;
}

const DAY_MS = 86_400_000;

/**
 * The engine's load line, which runs by day from its origin day, as the chart
 * draws it over a date axis in milliseconds. Null when the engine sent none.
 */
export function loadTrendOnDateAxis(
  trend: Methods['fitness.screen']['result']['loadTrend']
): Trend | null {
  if (!trend) return null;
  const slope = trend.slopePerDay / DAY_MS;
  return {
    slope,
    intercept: trend.intercept - slope * Date.parse(trend.originDay),
    spread: trend.spread,
  };
}

/**
 * An axis label for each `YYYY-MM-DD` day: the month's short name on the first
 * day shown of each month, null on the others so the axis labels months and
 * not every date.
 */
export function monthTickLabels(days: readonly string[], locale: string): (string | null)[] {
  let last = '';
  return days.map((day) => {
    const month = day.slice(0, 7);
    if (month === last) return null;
    last = month;
    return new Date(`${month}-01T12:00:00Z`).toLocaleDateString(locale, {
      month: 'short',
      timeZone: 'UTC',
    });
  });
}

/** The ride each span's decoupling was read from, spans without one left out. */
export function decouplingRows(
  spans: readonly Methods['fitness.screen']['result']['decouplingSources'][number][]
) {
  return spans.flatMap(({ days, source }) =>
    source
      ? [
          {
            days,
            activityId: source.activityId,
            name: source.name,
            date: source.startDateLocal.slice(0, 10),
            decoupling: Math.round(source.decoupling * 10) / 10,
          },
        ]
      : []
  );
}

export type WellnessDay = {
  date: string;
  hrv: number | null;
  restingHr: number | null;
  weight: number | null;
  sleepSecs: number | null;
};

export type WellnessLane = { key: 'hrv' | 'restingHr' | 'sleep' | 'weight'; values: number[] };

/**
 * One lane per wellness quantity, with one value per day so every lane shares
 * the fitness chart's days; a day with no value is NaN. A quantity no day holds
 * has no lane. Sleep is in hours.
 */
export function wellnessLanes(days: readonly WellnessDay[]): WellnessLane[] {
  const lane = (
    key: WellnessLane['key'],
    pick: (day: WellnessDay) => number | null
  ): WellnessLane => ({ key, values: days.map((day) => pick(day) ?? Number.NaN) });
  return [
    lane('hrv', (day) => day.hrv),
    lane('restingHr', (day) => day.restingHr),
    lane('sleep', (day) => (day.sleepSecs === null ? null : day.sleepSecs / 3600)),
    lane('weight', (day) => day.weight),
  ].filter((entry) => entry.values.some((value) => Number.isFinite(value)));
}

export type ThresholdLane = { key: 'eftp' | 'pace'; unit: string; values: number[] };

type ThresholdHistory = Pick<
  Methods['settings.thresholdHistory']['result'],
  'eftp' | 'thresholdPaces'
>;

/** The metres a pace is counted over and its unit, for a sport that reads as a pace; null for any other. */
export function paceUnit(sport: string, metric: boolean): { metres: number; unit: string } | null {
  if (sport === 'Run') {
    return metric ? { metres: 1000, unit: 'min/km' } : { metres: 1609.344, unit: 'min/mi' };
  }
  if (sport === 'Swim') {
    return metric ? { metres: 100, unit: 'min/100 m' } : { metres: 91.44, unit: 'min/100 yd' };
  }
  return null;
}

/**
 * The cycling eFTP and the threshold pace over the wellness days, one value per day and NaN where
 * the read holds none. A day the read names outside the wellness days is not drawn. The pace lane
 * is the page sport's readings in minutes per the unit of the athlete's system, and a sport that
 * reads no pace has none. Of two readings on a day, the later is drawn.
 */
export function thresholdLanes(
  days: readonly string[],
  history: ThresholdHistory,
  sport: string,
  metric: boolean
): ThresholdLane[] {
  const onDays = (values: Map<string, number>) => days.map((day) => values.get(day) ?? Number.NaN);
  const eftp = new Map<string, number>();
  history.eftp.historyDays.forEach((day, i) => {
    const point = history.eftp.history[i];
    if (point) eftp.set(day, point.value);
  });
  const lanes: ThresholdLane[] = [{ key: 'eftp', unit: 'W', values: onDays(eftp) }];
  const pace = paceUnit(sport, metric);
  if (pace) {
    const minutes = new Map<string, number>();
    for (const reading of history.thresholdPaces) {
      if (reading.sport !== sport) continue;
      minutes.set(dayOfWall(reading.date), pace.metres / reading.pace.speed / 60);
    }
    lanes.push({ key: 'pace', unit: pace.unit, values: onDays(minutes) });
  }
  return lanes;
}
