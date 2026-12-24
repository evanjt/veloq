// What the Periods page lays out: the two ranges named in the address, the spans they resolve to,
// the asks for each panel, and the rows the answers are placed in. The change figures and their
// marks are the engine's; this file chooses which to show and works out none of its own. No
// browser API, so a test drives it.

import { KIND_SPORTS, type CurveKind } from './curves';
import { SPORT_FAMILIES } from './families';
import type { SportFamily } from './feedReads';
import { periodQuery, preset, readPeriod, spanOf, windowOf, type Period } from './period';
import { queryValue, type Route } from './router';
import { SCOPE_SPORTS, type ScopeSport } from './scope';
import type { Methods } from './schema';
import { hasPowerZones, type ZoneKind } from './zones';

/** A run of whole local days, `YYYY-MM-DD`, both ends inclusive. */
export type Span = { from: string; to: string };

/** The second range: the period just before A, A's dates a year earlier, or two chosen days. */
export type Second =
  { kind: 'previous' } | { kind: 'lastYear' } | { kind: 'custom'; from: string; to: string };

/** `sport` is the one the zones and curve panels read; absent, the page starts on the busiest. */
export type PeriodsChoices = { a: Period; b: Second; sport?: ScopeSport };

export const DEFAULT_A: Period = preset('last30Days');

const DAY = 86_400_000;
const KEYS = ['range', 'from', 'to', 'vs', 'vsFrom', 'vsTo', 'sport'];

const isDay = (text: string | null): text is string =>
  text !== null &&
  /^\d{4}-\d{2}-\d{2}$/.test(text) &&
  !Number.isNaN(Date.parse(`${text}T00:00:00Z`));

/** The choices an address holds; anything missing or unreadable is the default. */
export function periodsChoices(route: Route): PeriodsChoices {
  const a = readPeriod((key) => queryValue(route, key)) ?? DEFAULT_A;
  const named = queryValue(route, 'sport');
  const sport = SCOPE_SPORTS.find((each) => each === named);
  const kept = sport === undefined ? {} : { sport };
  const vs = queryValue(route, 'vs');
  if (vs === 'lastYear') return { a, b: { kind: 'lastYear' }, ...kept };
  const from = queryValue(route, 'vsFrom');
  const to = queryValue(route, 'vsTo');
  if (vs === 'custom' && isDay(from) && isDay(to)) {
    return {
      a,
      b: from <= to ? { kind: 'custom', from, to } : { kind: 'custom', from: to, to: from },
      ...kept,
    };
  }
  return { a, b: { kind: 'previous' }, ...kept };
}

/** The route with the choices written into its query; a default is left out and other keys stay. */
export function periodsQuery(route: Route, choices: PeriodsChoices): Route {
  const query: [string, string][] = route.query.filter(([key]) => !KEYS.includes(key));
  if (JSON.stringify(choices.a) !== JSON.stringify(DEFAULT_A))
    query.push(...periodQuery(choices.a));
  if (choices.b.kind === 'lastYear') query.push(['vs', 'lastYear']);
  if (choices.b.kind === 'custom') {
    query.push(['vs', 'custom'], ['vsFrom', choices.b.from], ['vsTo', choices.b.to]);
  }
  if (choices.sport !== undefined) query.push(['sport', choices.sport]);
  return { ...route, query };
}

const at = (day: string) => Date.parse(`${day}T00:00:00Z`);
const dayOf = (time: number) => new Date(time).toISOString().slice(0, 10); // true-instant: calendar digits only

/** A day a year earlier, a leap day falling back to the end of February. */
function yearBefore(day: string): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const length = new Date(Date.UTC(y - 1, m, 0)).getUTCDate();
  return dayOf(Date.UTC(y - 1, m - 1, Math.min(d, length)));
}

/** The span of each range as of `today`; no second range where A has no dates (all time). */
export function periodsSpans(
  choices: PeriodsChoices,
  today: Date
): { a: Span | null; b: Span | null } {
  const a = spanOf(choices.a, today);
  if (!a) return { a: null, b: null };
  switch (choices.b.kind) {
    case 'custom':
      return { a, b: { from: choices.b.from, to: choices.b.to } };
    case 'lastYear':
      return { a, b: { from: yearBefore(a.from), to: yearBefore(a.to) } };
    default: {
      const length = Math.round((at(a.to) - at(a.from)) / DAY) + 1;
      const to = at(a.from) - DAY;
      return { a, b: { from: dayOf(to - (length - 1) * DAY), to: dayOf(to) } };
    }
  }
}

const customOf = (span: Span): { kind: 'custom'; from: string; to: string } => ({
  kind: 'custom',
  ...span,
});

/** The choices with the two ranges exchanged, both as custom ranges; null with no second range. */
export function swapChoices(choices: PeriodsChoices, today: Date): PeriodsChoices | null {
  const { a, b } = periodsSpans(choices, today);
  return a && b ? { a: customOf(b), b: customOf(a) } : null;
}

/** The window a span takes: whole days stamped as UTC, both ends inclusive. */
const boundsOfSpan = (span: Span): { startTs: number; endTs: number } => ({
  startTs: at(span.from) / 1000,
  endTs: at(span.to) / 1000 + 86_399,
});

type Spans = { a: Span | null; b: Span | null };

/** The `fitness.periods` ask for two spans; null when either has no dates. */
export function periodsAsk(spans: Spans): Methods['fitness.periods']['params'] | null {
  if (!spans.a || !spans.b) return null;
  return { current: boundsOfSpan(spans.a), previous: boundsOfSpan(spans.b), sportFamilies: [] };
}

/** The weekly totals ask for one span. */
export const totalsAsk = (span: Span): Methods['fitness.totals']['params'] => ({
  ...boundsOfSpan(span),
  bucket: 'week',
  sportFamilies: [],
});

/** The time-in-zone ask for one span. */
export const zonesAsk = (span: Span, sport: ScopeSport): Methods['fitness.zones']['params'] => ({
  sportType: sport,
  zoneType: zoneKindOf(sport),
  ...boundsOfSpan(span),
});

/** The zone kind a sport is read by: power where it has power zones, heart rate otherwise. */
export const zoneKindOf = (sport: ScopeSport): ZoneKind => (hasPowerZones(sport) ? 'power' : 'hr');

/** The curve kind a sport is drawn as: power where the Curves page offers it, else pace. */
export const curveKindOf = (sport: ScopeSport): CurveKind =>
  KIND_SPORTS.power.includes(sport) ? 'power' : 'pace';

/** The sport an engine family is read as in the panels; a family with no zones or curves has none. */
const SPORT_OF: Partial<Record<SportFamily, ScopeSport>> = {
  ride: 'Ride',
  run: 'Run',
  water: 'Swim',
};

/** The sport with the most time across the two ranges; Ride when no panel sport has any. */
export function busiestSport(answer: Answer): ScopeSport {
  const time = new Map<ScopeSport, number>();
  for (const family of answer.families) {
    if (!isFamily(family.family)) continue;
    const sport = SPORT_OF[family.family];
    if (sport === undefined) continue;
    time.set(sport, (time.get(sport) ?? 0) + family.current.duration + family.previous.duration);
  }
  let best: ScopeSport = SCOPE_SPORTS[0];
  let most = 0;
  for (const [sport, seconds] of time) {
    if (seconds > most) {
      best = sport;
      most = seconds;
    }
  }
  return best;
}

/** The curve ask for both spans, A first, of the kind the sport is drawn as. */
export function curveAsk(
  spans: Spans,
  today: Date,
  sport: ScopeSport
): Methods['fitness.curveSet']['params'] | null {
  if (!spans.a || !spans.b) return null;
  const window = (span: Span) => windowOf(customOf(span), today);
  return {
    kind: curveKindOf(sport),
    sport,
    gap: false,
    windows: [spans.a, spans.b].map((span) => window(span)),
  };
}

type Answer = Methods['fitness.periods']['result'];
type Coverage = Answer['currentCoverage'];
type Trend = NonNullable<Answer['total']['count']>;

/** What a change mark shows: the engine's glyph and its percentage. */
export type Mark = { glyph: string; percent: number | null };

/** The mark of a trend; none where the answer leaves it out or a range is not fully on the phone. */
export function trendMark(trend: Trend | null, current: Coverage, previous: Coverage): Mark | null {
  if (!trend || current === 'notFetched' || previous === 'notFetched') return null;
  return { glyph: trend.glyph, percent: trend.percent };
}

export const METRICS = ['count', 'duration', 'distance', 'climb', 'load'] as const;
export type MetricId = (typeof METRICS)[number];

export type ComparisonRow = { id: MetricId; a: number | null; b: number | null; mark: Mark | null };
export type Scope = { id: 'total' | SportFamily; rows: ComparisonRow[] };

/** Whether the engine's family name is one the page labels. */
const isFamily = (family: string): family is SportFamily =>
  SPORT_FAMILIES.some((known) => known === family);

/** The total, then each sport family: a row per figure. A range with no activity of a family has no figure for it. */
export function comparisonScopes(answer: Answer): Scope[] {
  const marks = (entry: Answer['total'] | Answer['families'][number]) => (id: MetricId) =>
    trendMark(entry[id], answer.currentCoverage, answer.previousCoverage);
  const rowsOf = (
    entry: Answer['total'] | Answer['families'][number],
    keep: { a: boolean; b: boolean }
  ): ComparisonRow[] =>
    METRICS.map((id) => ({
      id,
      a: keep.a ? entry.current[id] : null,
      b: keep.b ? entry.previous[id] : null,
      mark: marks(entry)(id),
    }));
  return [
    { id: 'total', rows: rowsOf(answer.total, { a: true, b: true }) },
    ...answer.families.flatMap((family) =>
      isFamily(family.family)
        ? [
            {
              id: family.family,
              rows: rowsOf(family, { a: family.current.count > 0, b: family.previous.count > 0 }),
            },
          ]
        : []
    ),
  ];
}

/** True when a range is not fully on the phone, which the page says once. */
export const partial = (answer: Answer): boolean =>
  answer.currentCoverage === 'notFetched' || answer.previousCoverage === 'notFetched';

export type VolumeRow = { week: number; a: number | null; b: number | null };

/** Moving time per week of the two ranges, paired by position from each range's first week. */
export function volumeRows(
  a: Pick<Methods['fitness.totals']['result'], 'buckets'>,
  b: Pick<Methods['fitness.totals']['result'], 'buckets'>
): VolumeRow[] {
  const length = Math.max(a.buckets.length, b.buckets.length);
  return Array.from({ length }, (_, index) => ({
    week: index + 1,
    a: a.buckets[index]?.total.movingSeconds ?? null,
    b: b.buckets[index]?.total.movingSeconds ?? null,
  }));
}

export type ZoneRow = { name: string; a: number | null; b: number | null };

/** The share of time in each zone, as whole percents, for the two ranges, by the zone's position. */
export function zoneRows(
  a: Methods['fitness.zones']['result'],
  b: Methods['fitness.zones']['result']
): ZoneRow[] {
  const names = a.names.length >= b.names.length ? a.names : b.names;
  return names.map((name, index) => ({
    name,
    a: a.shares[index] ?? null,
    b: b.shares[index] ?? null,
  }));
}
