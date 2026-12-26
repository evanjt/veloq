import type { WellnessData } from '@/types';

const DAY_MS = 86_400_000;

function dayNumber(id: string): number {
  return Math.round(Date.parse(`${id}T00:00:00Z`) / DAY_MS);
}

function dayId(day: number): string {
  return new Date(day * DAY_MS).toISOString().slice(0, 10);
}

/**
 * The rows in date order with an empty row on every calendar day between the first and the
 * last that has none, so a row's index is its day offset from the first date. A source that
 * stores a row only on a day with a reading leaves gaps, and a chart that placed rows by
 * position would close them and smooth an N-day window over N readings.
 */
export function calendarDays(rows: readonly WellnessData[]): WellnessData[] {
  if (rows.length === 0) return [];
  const sorted = [...rows].sort((a, b) => a.id.localeCompare(b.id));
  const first = dayNumber(sorted[0]?.id ?? rows[0]?.id ?? '');
  const last = dayNumber(sorted[sorted.length - 1]?.id ?? '');
  const byOffset = new Map(sorted.map((row) => [dayNumber(row.id) - first, row]));
  const days: WellnessData[] = [];
  for (let offset = 0; offset <= last - first; offset++) {
    days.push(byOffset.get(offset) ?? { id: dayId(first + offset) });
  }
  return days;
}

interface LoadPair {
  ctl: number;
  atl: number;
}

/**
 * Each row's fitness and fatigue, a row with none taking the last known pair so the line
 * holds where the athlete did not sync. A gap before the first known pair takes that pair,
 * and a range where no row holds one answers none, never zero.
 */
export function carriedLoads(rows: readonly WellnessData[]): LoadPair[] {
  const firstKnown = rows.find((r) => r.ctl !== undefined || r.atl !== undefined);
  if (!firstKnown) return [];
  let ctl = firstKnown.ctl ?? 0;
  let atl = firstKnown.atl ?? 0;
  return rows.map((row) => {
    ctl = row.ctl ?? ctl;
    atl = row.atl ?? atl;
    return { ctl, atl };
  });
}
