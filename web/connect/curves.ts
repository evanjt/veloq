// What the Curves page lays out: the scope's period and up to five more windows in the address,
// the one `fitness.curveSet` ask that names them, and the lines and checkpoint rows the answer
// places. The figures, the best of each row and the change text are the engine's; this file
// chooses which windows to ask for and works out no figure of its own. No browser API, so a test
// drives it.

import type { ParseKeys } from 'i18next';

import { windowOf, readPeriod, periodQuery, preset, spanOf, type Period } from './period';
import { queryValue, type Route } from './router';
import type { Methods } from './schema';

type Ask = Methods['fitness.curveSet']['params'];
export type Answer = Methods['fitness.curveSet']['result'];

export type CurveKind = Ask['kind'];

export const CURVE_KINDS: readonly CurveKind[] = ['power', 'pace', 'hr'];

/** The method a kind needs the phone to list beyond `fitness.curveSet`; a kind not named here needs none. */
const NEEDS_METHOD: Partial<Record<CurveKind, string>> = { hr: 'fitness.hrCurve' };

/** The kinds the phone offers, given whether it lists a method: a kind whose method it does not list is left out. */
export function kindsOffered(lists: (method: string) => boolean): readonly CurveKind[] {
  return CURVE_KINDS.filter((kind) => {
    const method = NEEDS_METHOD[kind];
    return method === undefined || lists(method);
  });
}

/** The most windows one chart holds, the scope's period included. */
export const MAX_WINDOWS = 6;

const DEFAULT_KIND: CurveKind = 'power';
export const DEFAULT_PERIOD: Period = preset('last90Days');

/** A pace curve's distance as the charts name it: metres under a kilometre, else kilometres. */
export const distanceText = (metres: number): string =>
  metres >= 1000 ? `${metres / 1000} km` : `${metres} m`;

/** The sports a kind can be read for, the first being the default. */
export const KIND_SPORTS: Record<CurveKind, readonly string[]> = {
  power: ['Ride'],
  pace: ['Run', 'Swim'],
  hr: ['Ride', 'Run'],
};

export type CurvesChoices = {
  kind: CurveKind;
  sport: string;
  /** Grade-adjusted pace, for a pace curve of a run. */
  gap: boolean;
  /** The scope's period, the first window. */
  period: Period;
  /** The windows added after it, as tokens, in the order added. */
  extra: string[];
};

const KEYS = ['kind', 'sport', 'gap', 'range', 'from', 'to', 'w'];

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const YEAR = /^y(\d{4})$/;
const SPAN = /^(\d{4}-\d{2}-\d{2})\.\.(\d{4}-\d{2}-\d{2})$/;

/** Whether `token` names a window: a preset, the period before, last year, a year or a range. */
function isToken(token: string): boolean {
  if (token === 'prior' || token === 'yoy' || YEAR.test(token)) return true;
  const range = SPAN.exec(token);
  if (range) return DAY.test(range[1] ?? '') && DAY.test(range[2] ?? '');
  return readPeriod((key) => (key === 'range' ? token : null)) !== null;
}

/** The token of a custom range. */
export const spanToken = (from: string, to: string): string => `${from}..${to}`;

/** The choices an address holds; anything missing, unknown or not in `offered` is the default. */
export function curvesChoices(
  route: Route,
  offered: readonly CurveKind[] = CURVE_KINDS
): CurvesChoices {
  const named = queryValue(route, 'kind');
  const kind = offered.find((each) => each === named) ?? DEFAULT_KIND;
  const sports = KIND_SPORTS[kind];
  const sport = sports.find((each) => each === queryValue(route, 'sport')) ?? sports[0] ?? 'Ride';
  const extra: string[] = [];
  for (const token of (queryValue(route, 'w') ?? '').split(',')) {
    if (token && isToken(token) && !extra.includes(token) && extra.length < MAX_WINDOWS - 1)
      extra.push(token);
  }
  return {
    kind,
    sport,
    gap: kind === 'pace' && sport === 'Run' && queryValue(route, 'gap') === '1',
    period: readPeriod((key) => queryValue(route, key)) ?? DEFAULT_PERIOD,
    extra,
  };
}

/** The route with the choices written into its query; a default is left out and other keys stay. */
export function curvesQuery(route: Route, choices: CurvesChoices): Route {
  const query: [string, string][] = route.query.filter(([key]) => !KEYS.includes(key));
  if (choices.kind !== DEFAULT_KIND) query.push(['kind', choices.kind]);
  if (choices.sport !== KIND_SPORTS[choices.kind][0]) query.push(['sport', choices.sport]);
  if (choices.gap) query.push(['gap', '1']);
  if (JSON.stringify(choices.period) !== JSON.stringify(DEFAULT_PERIOD))
    query.push(...periodQuery(choices.period));
  if (choices.extra.length > 0) query.push(['w', choices.extra.join(',')]);
  return { ...route, query };
}

/** Why a window was not added. */
export type Refusal = 'full' | 'duplicate';

/** `token` added to the windows, or the reason it was not. A refusal leaves the windows as they were. */
export function addWindow(
  extra: readonly string[],
  token: string,
  scope: Period
): { extra: string[]; refused: Refusal | null } {
  const held = [...extra];
  if (held.length + 1 >= MAX_WINDOWS) return { extra: held, refused: 'full' };
  const scopeToken = scope.kind === 'preset' ? scope.id : spanToken(scope.from, scope.to);
  if (token === scopeToken || held.includes(token)) return { extra: held, refused: 'duplicate' };
  return { extra: [...held, token], refused: null };
}

/** A day moved by `years`, the 29th of February clamped to the 28th. */
function yearsBack(day: string, years: number): string {
  const [y = 0, m = 1, d = 1] = day.split('-').map(Number);
  const target = y - years;
  const length = new Date(Date.UTC(target, m, 0)).getUTCDate();
  return `${String(target).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(Math.min(d, length)).padStart(2, '0')}`;
}

const dayBefore = (day: string, back: number): string =>
  new Date(Date.parse(`${day}T00:00:00Z`) - back * 86_400_000).toISOString().slice(0, 10);

/** The period a token names against the scope's, or null when the scope is all time and has no before. */
function periodOfToken(token: string, scope: Period, now: Date): Period | null {
  if (token === 'prior' || token === 'yoy') {
    const span = spanOf(scope, now);
    if (!span) return null;
    if (token === 'yoy')
      return {
        kind: 'custom',
        from: yearsBack(span.from, 1),
        to: yearsBack(span.to, 1),
      };
    const length =
      Math.round(
        (Date.parse(`${span.to}T00:00:00Z`) - Date.parse(`${span.from}T00:00:00Z`)) / 86_400_000
      ) + 1;
    const to = dayBefore(span.from, 1);
    return { kind: 'custom', from: dayBefore(to, length - 1), to };
  }
  const year = YEAR.exec(token);
  if (year) return { kind: 'custom', from: `${year[1]}-01-01`, to: `${year[1]}-12-31` };
  const range = SPAN.exec(token);
  if (range) return { kind: 'custom', from: range[1] ?? '', to: range[2] ?? '' };
  return readPeriod((key) => (key === 'range' ? token : null));
}

/** One window as asked: its token, the period it covers and how the page names it. */
export type CurveWindow = {
  token: string;
  period: Period;
  year: number | null;
};

/** The windows in order, the scope first; a token that names no period against the scope is left out. */
export function curveWindows(choices: CurvesChoices, now: Date): CurveWindow[] {
  const scope: CurveWindow = {
    token: 'scope',
    period: choices.period,
    year: null,
  };
  const rest = choices.extra.flatMap((token): CurveWindow[] => {
    const period = periodOfToken(token, choices.period, now);
    const year = YEAR.exec(token);
    return period ? [{ token, period, year: year ? Number(year[1]) : null }] : [];
  });
  return [scope, ...rest];
}

/** The ask for the choices: each window's days, and the last second of one that closed before today. */
export function curveSetAsk(choices: CurvesChoices, now: Date): Ask {
  return {
    kind: choices.kind,
    sport: choices.sport,
    gap: choices.gap,
    windows: curveWindows(choices, now).map((window) => {
      const { days, endTs } = windowOf(window.period, now);
      return { days, endTs };
    }),
  };
}

/** The tokens the add menu offers, with the label each reads as. */
export function windowPresets(now: Date): { token: string; label: ParseKeys; year?: number }[] {
  const year = now.getFullYear();
  return [
    { token: 'prior', label: 'connectPage.curves.prior' },
    { token: 'yoy', label: 'connectPage.curves.lastYearSameDates' },
    ...Array.from({ length: 5 }, (_, back) => ({
      token: `y${year - back}`,
      label: 'connectPage.curves.calendarYear' as ParseKeys,
      year: year - back,
    })),
    { token: 'allTime', label: 'connectPage.period.allTime' },
  ];
}

/** One window's samples: where each sits, its figure and the activity that holds it. */
export type Line = {
  xs: number[];
  ys: number[];
  activityIds: (string | null)[];
};

/** The line of window `at` in an answer; an empty line when the window holds no curve. */
export function lineOf(answer: Answer, at: number, kind: CurveKind): Line {
  const curve = answer.curves[at];
  const empty: Line = { xs: [], ys: [], activityIds: [] };
  if (!curve) return empty;
  if (kind === 'power' && curve.power)
    return {
      xs: curve.power.secs,
      ys: curve.power.watts,
      activityIds: curve.power.secs.map((_, i) => curve.power?.activityIds?.[i] ?? null),
    };
  if (kind === 'pace' && curve.pace)
    return {
      xs: curve.pace.distances,
      ys: curve.pace.times,
      activityIds: curve.pace.distances.map((_, i) => curve.pace?.activityIds?.[i] ?? null),
    };
  if (kind === 'hr' && curve.hr)
    return {
      xs: curve.hr.secs,
      ys: curve.hr.bpm,
      activityIds: curve.hr.secs.map((_, i) => curve.hr?.activityIds[i] ?? null),
    };
  return empty;
}

/** How many of a window's activities the phone still owes a heart-rate figure; zero for any other kind. */
export function owedOf(answer: Answer, at: number, kind: CurveKind): number {
  if (kind !== 'hr') return 0;
  return answer.curves[at]?.hr?.owed ?? 0;
}

/** Every position any window holds a sample at, ascending: what the crosshair steps through. */
export function positionsOf(lines: readonly Line[]): number[] {
  return [...new Set(lines.flatMap((line) => line.xs))].sort((a, b) => a - b);
}

/** Each window's figure at `x`, null where it holds none there. */
export function figuresAt(
  lines: readonly Line[],
  x: number
): ({ y: number; activityId: string | null } | null)[] {
  return lines.map((line) => {
    const i = line.xs.indexOf(x);
    const y = i === -1 ? undefined : line.ys[i];
    return y === undefined ? null : { y, activityId: line.activityIds[i] ?? null };
  });
}
