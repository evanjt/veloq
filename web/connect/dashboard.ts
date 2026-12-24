// What the fitness and insights dashboards lay out. No browser API, so a test
// drives it. The numbers shown are the engine's: this file only chooses which
// rows go where and how they are ordered.

import type { Period } from './period';
import type { Route } from './router';
import { queryValue } from './router';
import type { Trend } from './charts/scale';
import { dayOfWall } from './fitness';
import type { FfiSourceKind, Methods } from './schema';
import type { ParseKeys } from 'i18next';
import { readScope, SCOPE_SPORTS, writeScope } from './scope';
import { paceDistance } from '@/shared/format/paceUnits';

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

/** The activities that began on any of the days, in start order. */
export function dotsOnDays(dots: readonly Dot[], days: readonly string[]): string[] {
  return dots
    .filter((dot) => days.includes(dot.startDateLocal.slice(0, 10)))
    .sort((a, b) => (a.startDateLocal < b.startDateLocal ? -1 : 1))
    .map((dot) => dot.activityId);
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
  /** What measured the day's HRV (`rmssd`, `sdnn`), when its source names one. */
  hrvMethod?: string | null;
  /** The source the day's HRV came from. */
  hrvSource?: FfiSourceKind | null;
};

/** The page's words for one day's HRV: the measure and the source, each null when the day names none. */
export type HrvDayNote = { method: ParseKeys | null; source: ParseKeys | null };

export type WellnessLane = {
  key: 'hrv' | 'restingHr' | 'sleep' | 'weight';
  values: number[];
  /** On the HRV lane, one note per day; SDNN and RMSSD sit on different scales. */
  days?: HrvDayNote[];
};

const HRV_METHOD_KEYS: Readonly<Record<string, ParseKeys>> = {
  sdnn: 'connectPage.fitness.hrvSdnn',
  rmssd: 'connectPage.fitness.hrvRmssd',
};

const HRV_SOURCE_KEYS: Readonly<Record<FfiSourceKind, ParseKeys>> = {
  intervals: 'connectPage.fitness.hrvSource.intervals',
  garmin: 'connectPage.fitness.hrvSource.garmin',
  files: 'connectPage.fitness.hrvSource.files',
  phone: 'connectPage.fitness.hrvSource.phone',
  healthConnect: 'connectPage.fitness.hrvSource.healthConnect',
  appleHealth: 'connectPage.fitness.hrvSource.appleHealth',
};

/** The measure a source's HRV is, for a day that stores no method: the phone's rule. */
const HRV_METHOD_OF_SOURCE: Readonly<Record<FfiSourceKind, ParseKeys>> = {
  intervals: 'connectPage.fitness.hrvRmssd',
  garmin: 'wellness.hrvOvernight',
  files: 'connectPage.fitness.hrvRmssd',
  phone: 'connectPage.fitness.hrvRmssd',
  healthConnect: 'connectPage.fitness.hrvRmssd',
  appleHealth: 'connectPage.fitness.hrvSdnn',
};

function hrvDayNote(day: WellnessDay): HrvDayNote {
  const source = day.hrvSource ? HRV_SOURCE_KEYS[day.hrvSource] : undefined;
  const stored = day.hrvMethod ? HRV_METHOD_KEYS[day.hrvMethod] : undefined;
  return {
    method: stored ?? (day.hrvSource ? HRV_METHOD_OF_SOURCE[day.hrvSource] : undefined) ?? null,
    source: source ?? null,
  };
}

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
  ]
    .map((entry) => (entry.key === 'hrv' ? { ...entry, days: days.map(hrvDayNote) } : entry))
    .filter((entry) => entry.values.some((value) => Number.isFinite(value)));
}

export type ThresholdLane = { key: 'eftp' | 'pace'; unit: string; values: number[] };

type ThresholdHistory = Pick<
  Methods['settings.thresholdHistory']['result'],
  'eftp' | 'thresholdPaces'
>;

/** The metres a pace is counted over and its unit, for a sport that reads as a pace; null for any other. */
export function paceUnit(sport: string, metric: boolean): { metres: number; unit: string } | null {
  if (sport === 'Run') {
    return { metres: paceDistance(metric, false), unit: metric ? 'min/km' : 'min/mi' };
  }
  if (sport === 'Swim') {
    return { metres: paceDistance(metric, true), unit: metric ? 'min/100 m' : 'min/100 yd' };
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
