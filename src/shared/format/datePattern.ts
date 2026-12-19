/**
 * A short date format as the engine writes one: its parts in order and the
 * month names it uses, read from `Intl` for a locale, so the engine writes
 * "5 janv." or "Jan 5" as the app would without holding locale data.
 */

import type { DatePart, DatePattern } from 'veloqrs';

/** A day and a year that cannot be mistaken for each other or for a month. */
export const SAMPLE_DAY = 22;
export const SAMPLE_YEAR = 2001;

/**
 * The parts and month names of `options` in `locale`. Empty where the runtime
 * cannot say, or where the format holds a part the engine cannot write, such
 * as an era; the engine then writes an unambiguous date instead.
 */
export function localeDatePattern(
  locale: string,
  options: Intl.DateTimeFormatOptions
): DatePattern {
  try {
    const format = new Intl.DateTimeFormat(locale, options);
    if (typeof format.formatToParts !== 'function') return { parts: [], months: [] };
    const sample = (month: number) =>
      format.formatToParts(new Date(SAMPLE_YEAR, month, SAMPLE_DAY));
    const parts: DatePart[] = [];
    for (const part of sample(0)) {
      if (part.type === 'month' || part.type === 'day' || part.type === 'year') {
        parts.push({ type: part.type, value: '' });
      } else if (part.type === 'literal') {
        parts.push({ type: 'literal', value: part.value });
      } else {
        return { parts: [], months: [] };
      }
    }
    const months = Array.from(
      { length: 12 },
      (_, m) => sample(m).find((p) => p.type === 'month')?.value ?? ''
    );
    return { parts, months };
  } catch {
    return { parts: [], months: [] };
  }
}
