/**
 * Month arithmetic for a date picker, in local calendar days. Days are `YYYY-MM-DD` strings,
 * which order the same as the days they name, and nothing here adds 24 hours to a time.
 */

import { parseDay } from './localDay';

/** Rows in every month's grid, so the grid's height never moves. */
export const GRID_ROWS = 6;
export const GRID_COLUMNS = 7;

export function daysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

export function dayString(year: number, month: number, day: number): string {
  const pad = (n: number, width: number) => String(n).padStart(width, '0');
  return `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}`;
}

/** `day` held between `first` and `last`. A range read backwards answers `first`. */
export function clampDay(day: string, first: string, last: string): string {
  if (day < first || last < first) return first;
  return day > last ? last : day;
}

/** Six rows of seven, weeks starting on Monday, with null where the cell is another month's. */
export function monthGrid(year: number, month: number): (string | null)[][] {
  const lead = (new Date(year, month - 1, 1).getDay() + 6) % 7;
  const length = daysInMonth(year, month);
  const rows: (string | null)[][] = [];
  for (let r = 0; r < GRID_ROWS; r += 1) {
    const row: (string | null)[] = [];
    for (let c = 0; c < GRID_COLUMNS; c += 1) {
      const day = r * GRID_COLUMNS + c - lead + 1;
      row.push(day >= 1 && day <= length ? dayString(year, month, day) : null);
    }
    rows.push(row);
  }
  return rows;
}

/** The month `by` months from `year` and `month` (1 to 12). */
export function shiftMonth(
  year: number,
  month: number,
  by: number
): { year: number; month: number } {
  const index = year * 12 + (month - 1) + by;
  return { year: Math.floor(index / 12), month: (index % 12) + 1 };
}

/** Whether any day of the month lies between `first` and `last`. */
export function monthTouchesRange(
  year: number,
  month: number,
  first: string,
  last: string
): boolean {
  return (
    dayString(year, month, daysInMonth(year, month)) >= first && dayString(year, month, 1) <= last
  );
}

/**
 * `day` with its year, month or day moved to `value`. A day past the new month's end lands on its
 * last day, and the result stays between `first` and `last`.
 */
export function withPart(
  day: string,
  part: 'year' | 'month' | 'day',
  value: number,
  first: string,
  last: string
): string {
  const parsed = parseDay(day);
  if (!parsed) return clampDay(first, first, last);
  const year = part === 'year' ? value : parsed.year;
  const month = part === 'month' ? value : parsed.month;
  const wanted = part === 'day' ? value : parsed.day;
  const next = dayString(year, month, Math.min(wanted, daysInMonth(year, month)));
  return clampDay(next, first, last);
}
