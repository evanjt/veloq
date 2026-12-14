// The one owner of a page's time window: the shared presets, a custom range of two days, the
// bounds each names, its hash query and its label. Pure, so a test drives it without a browser.
// Days are `YYYY-MM-DD` in the athlete's own calendar, never instants.

import type { ParseKeys, TFunction } from 'i18next';

/** The presets every page offers, in menu order. */
export const PRESETS = [
  'last7Days',
  'last30Days',
  'last90Days',
  'last6Months',
  'last12Months',
  'thisYear',
  'lastYear',
  'allTime',
] as const;

/** The hash keys a period occupies. */
const PERIOD_KEYS = ['range', 'from', 'to'] as const;

/**
 * The changes to a route's query that make `period` the page's window: every period key cleared,
 * then the period's own written unless it is the page's default, which the address leaves out.
 */
export function periodChanges(period: Period, fallback: Period): Record<string, string | null> {
  const changes: Record<string, string | null> = Object.fromEntries(
    PERIOD_KEYS.map((key) => [key, null])
  );
  if (JSON.stringify(period) !== JSON.stringify(fallback))
    for (const [key, value] of periodQuery(period)) changes[key] = value;
  return changes;
}

/** Presets only some pages offer. */
const EXTRA_PRESETS = ['last42Days'] as const;

export type PresetId = (typeof PRESETS)[number] | (typeof EXTRA_PRESETS)[number];

export type Period =
  { kind: 'preset'; id: PresetId } | { kind: 'custom'; from: string; to: string };

export const preset = (id: PresetId): Period => ({ kind: 'preset', id });

export const PRESET_LABELS: Record<PresetId, ParseKeys> = {
  last7Days: 'connectPage.period.last7Days',
  last30Days: 'connectPage.period.last30Days',
  last42Days: 'connectPage.period.last42Days',
  last90Days: 'connectPage.period.last90Days',
  last6Months: 'connectPage.period.last6Months',
  last12Months: 'connectPage.period.last12Months',
  thisYear: 'connectPage.period.thisYear',
  lastYear: 'connectPage.period.lastYear',
  allTime: 'connectPage.period.allTime',
};

const ALL_IDS: readonly string[] = [...PRESETS, ...EXTRA_PRESETS];

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** The calendar day `text` names, or null when it is not a real date. */
function parseDay(text: string | null): { y: number; m: number; d: number } | null {
  const match = text === null ? null : DAY.exec(text);
  if (!match) return null;
  const [y, m, d] = [Number(match[1]), Number(match[2]) - 1, Number(match[3])];
  const check = new Date(Date.UTC(y, m, d));
  return check.getUTCFullYear() === y && check.getUTCMonth() === m && check.getUTCDate() === d
    ? { y, m, d }
    : null;
}

/** A period from a route's `range`, or its `from` and `to`; anything else is no period. */
export function readPeriod(get: (key: string) => string | null): Period | null {
  const from = get('from');
  const to = get('to');
  if (from !== null || to !== null) {
    if (from === null || to === null || !parseDay(from) || !parseDay(to)) return null;
    return from <= to ? { kind: 'custom', from, to } : { kind: 'custom', from: to, to: from };
  }
  const id = get('range');
  return id !== null && ALL_IDS.includes(id) ? { kind: 'preset', id: id as PresetId } : null;
}

/** A period as hash query pairs; no period writes nothing. */
export function periodQuery(period: Period | null): [string, string][] {
  if (!period) return [];
  if (period.kind === 'custom')
    return [
      ['from', period.from],
      ['to', period.to],
    ];
  return [['range', period.id]];
}

type Day = { y: number; m: number; d: number };

/** `months` before `day`, the day clamped to the month's length, then one day on. */
function monthsBack(day: Day, months: number): Day {
  const first = new Date(Date.UTC(day.y, day.m - months, 1));
  const length = new Date(
    Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)
  ).getUTCDate();
  const back = new Date(
    Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), Math.min(day.d, length) + 1)
  );
  return {
    y: back.getUTCFullYear(),
    m: back.getUTCMonth(),
    d: back.getUTCDate(),
  };
}

/** The first and last local day a period names as of `today`; null for all time. */
function daySpan(period: Period, today: Date): { first: Day; last: Day } | null {
  if (period.kind === 'custom') {
    const first = parseDay(period.from);
    const last = parseDay(period.to);
    return first && last ? { first, last } : null;
  }
  const now = {
    y: today.getFullYear(),
    m: today.getMonth(),
    d: today.getDate(),
  };
  const days = (n: number): Day => {
    const at = new Date(Date.UTC(now.y, now.m, now.d - (n - 1)));
    return { y: at.getUTCFullYear(), m: at.getUTCMonth(), d: at.getUTCDate() };
  };
  switch (period.id) {
    case 'last7Days':
      return { first: days(7), last: now };
    case 'last30Days':
      return { first: days(30), last: now };
    case 'last42Days':
      return { first: days(42), last: now };
    case 'last90Days':
      return { first: days(90), last: now };
    case 'last6Months':
      return { first: monthsBack(now, 6), last: now };
    case 'last12Months':
      return { first: monthsBack(now, 12), last: now };
    case 'thisYear':
      return { first: { y: now.y, m: 0, d: 1 }, last: now };
    case 'lastYear':
      return {
        first: { y: now.y - 1, m: 0, d: 1 },
        last: { y: now.y - 1, m: 11, d: 31 },
      };
    default:
      return null;
  }
}

const dayString = ({ y, m, d }: Day) =>
  `${String(y).padStart(4, '0')}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

/** The first and last local day a period names as of `today` as `YYYY-MM-DD`; null for all time. */
export function spanOf(period: Period | null, today: Date): { from: string; to: string } | null {
  const span = period ? daySpan(period, today) : null;
  return span ? { from: dayString(span.first), to: dayString(span.last) } : null;
}

/** The last second of `now`'s local day, as the epoch seconds activity dates are stored in. */
export function endOfTodayWall(now: Date): number {
  return Date.UTC(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59) / 1000;
}

/**
 * The epoch seconds the phone's reads take: whole local days stamped as UTC, the space activity
 * dates are stored in, both ends inclusive. No period, or all time, is no bound.
 */
export function boundsOf(
  period: Period | null,
  today: Date
): { oldestTs: number | null; newestTs: number | null } {
  const span = period ? daySpan(period, today) : null;
  if (!span) return { oldestTs: null, newestTs: null };
  const { first, last } = span;
  return {
    oldestTs: Date.UTC(first.y, first.m, first.d) / 1000,
    newestTs: Date.UTC(last.y, last.m, last.d, 23, 59, 59) / 1000,
  };
}

/** The whole days a period spans as of `today`, for an ask that takes days; null for all time. */
export function daysOf(period: Period | null, today: Date): number | null {
  const span = period ? daySpan(period, today) : null;
  if (!span) return null;
  const at = ({ y, m, d }: Day) => Date.UTC(y, m, d);
  return Math.round((at(span.last) - at(span.first)) / 86_400_000) + 1;
}

/**
 * The window a days-based ask takes: the days it spans, 0 for all time, and the end of its last
 * day in wall seconds when that day is before today, else null. An ask that reaches back from
 * today needs no end, so a window that ends today or later carries none.
 */
export function windowOf(
  period: Period | null,
  today: Date
): { days: number; endTs: number | null } {
  const days = daysOf(period, today) ?? 0;
  const { newestTs } = boundsOf(period, today);
  const todayStart = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()) / 1000;
  return {
    days,
    endTs: newestTs !== null && newestTs < todayStart ? newestTs : null,
  };
}

/**
 * The trailing days an ask that takes only a count of days back from today needs to reach a
 * period's first day, today included; 0 for all time, which those asks read as no limit. Such an
 * ask cannot stop short of today, so a past custom range reads on to the present.
 */
export function trailingDays(period: Period | null, today: Date): number {
  const span = period ? daySpan(period, today) : null;
  if (!span) return 0;
  const first = Date.UTC(span.first.y, span.first.m, span.first.d);
  const now = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  return Math.max(1, Math.round((now - first) / 86_400_000) + 1);
}

/** The days an engine read takes to cover all time, which is longer than any library. */
const ALL_TIME_DAYS = 36_500;

/** The days back from today an engine read takes to cover a period; all time is a library's worth. */
export const rangeDays = (period: Period | null, today: Date): number =>
  trailingDays(period, today) || ALL_TIME_DAYS;

/** A period as one word for a file name: a preset's id, or the two days. */
export const periodSlug = (period: Period): string =>
  period.kind === 'preset' ? period.id : `${period.from}_${period.to}`;

/** The label of a period: a preset's name, or the two days in the page's locale. */
export function periodLabel(period: Period | null, t: TFunction, locale: string): string {
  if (!period) return t(PRESET_LABELS.allTime);
  if (period.kind === 'preset') return t(PRESET_LABELS[period.id]);
  const show = (text: string) => {
    const day = parseDay(text);
    return day
      ? new Date(Date.UTC(day.y, day.m, day.d)).toLocaleDateString(locale, {
          timeZone: 'UTC',
          day: 'numeric',
          month: 'short',
          year: 'numeric',
        })
      : text;
  };
  return t('connectPage.period.span', {
    from: show(period.from),
    to: show(period.to),
  });
}
