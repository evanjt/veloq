// How the page writes a measurement.

let locale = 'en-GB';
let units: 'metric' | 'imperial' = 'metric';

/** The unit system distances and speeds are written in; the phone's preference. */
export function setUnitSystem(system: 'metric' | 'imperial') {
  units = system;
}

/** The unit system distances and speeds are written in now. */
export const unitSystemNow = () => units;

const METRES_PER_MILE = 1609.344;

/** The tag numbers are written in; set once the page has chosen its language. */
export function setNumberLocale(tag: string) {
  locale = tag;
}

const oneDecimal = (value: number) =>
  new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(
    value
  );

/** A number to at most one decimal in the page's locale: 150, not 150.0, and never a negative zero. */
export function plainNumber(value: number): string {
  const rounded = Math.round(value * 10) / 10 + 0;
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(rounded);
}

/** A whole number with the page locale's digit grouping: 14,000, and never a negative zero. */
export function groupedNumber(value: number): string {
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(Math.round(value) + 0);
}

/**
 * A gap in seconds with its sign, in the unit that suits its size: `+4.3 s`,
 * `−10:00` for minutes and seconds, `+2 h 46 min` from an hour up. Rounds to
 * the unit it writes, so a rounded 60 carries into the next one.
 */
export function signedDuration(seconds: number): string {
  const sign = seconds < 0 ? '−' : '+';
  const size = Math.abs(seconds);
  if (Math.round(size * 10) / 10 === 0) return '0 s';
  if (size < 59.95) return `${sign}${plainNumber(size)} s`;
  const whole = Math.round(size);
  if (whole < 3600)
    return `${sign}${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
  const minutes = Math.round(size / 60);
  return `${sign}${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')} min`;
}

export const km = (metres: number | null | undefined) =>
  metres == null
    ? null
    : units === 'imperial'
      ? `${oneDecimal(metres / METRES_PER_MILE)} mi`
      : `${oneDecimal(metres / 1000)} km`;

/** A distance as a number in the unit `distanceUnit` names, for an axis that carries the unit in its title. */
export const distanceValue = (metres: number) =>
  oneDecimal(units === 'imperial' ? metres / METRES_PER_MILE : metres / 1000);

/** Metres for a number typed in the unit `distanceUnit` names. */
export const metresOfDistance = (value: number) =>
  units === 'imperial' ? value * METRES_PER_MILE : value * 1000;

/** The unit distances are written in. */
export const distanceUnit = () => (units === 'imperial' ? 'mi' : 'km');

export function totalClock(seconds: number | null | undefined) {
  if (seconds == null) return null;
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return h > 0 ? `${h} h ${String(m).padStart(2, '0')} min` : `${m} min`;
}

/** An attempt's time with its seconds: `5:24`, or `1:04:30` from an hour up. */
export function attemptTime(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const h = Math.floor(total / 3600);
  const m = String(Math.floor((total % 3600) / 60)).padStart(2, '0');
  const s = String(total % 60).padStart(2, '0');
  return h > 0 ? `${h}:${m}:${s}` : `${Math.floor(total / 60)}:${s}`;
}

/** An attempt's gap behind the best, with its seconds: `+3:10`. */
export const attemptGap = (seconds: number): string => `+${attemptTime(seconds)}`;

/** A pace in decimal minutes per kilometre as minutes and seconds, `5:24`. */
export function paceText(minutes: number): string {
  const total = Math.round(minutes * 60);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

/** A speed in metres a second as a number in the unit `speedUnit` names, for an axis titled with it. */
export const speedValue = (speed: number) =>
  units === 'imperial' ? (speed * 3600) / METRES_PER_MILE : speed * 3.6;

/** The unit `speedValue` writes a speed in. */
export const speedUnit = () => (units === 'imperial' ? 'mph' : 'km/h');

export const kmh = (speed: number | null | undefined) =>
  speed == null
    ? null
    : units === 'imperial'
      ? `${oneDecimal((speed * 3600) / METRES_PER_MILE)} mph`
      : `${oneDecimal(speed * 3.6)} km/h`;

/** A live clock: `m:ss`, or `h:mm:ss` past an hour. Under zero reads as zero. */
export function elapsed(milliseconds: number) {
  const total = Math.max(0, Math.floor(milliseconds / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

/** Megabytes (10^6 bytes) to one decimal in the page's locale, without the unit. */
export const megabytes = (bytes: number) => oneDecimal(bytes / 1_000_000);

/** A span for a chart axis: seconds, then `m:ss`, then `h mm min`; a rounded second carries up. */
export function axisDuration(seconds: number): string {
  const total = Math.round(seconds);
  if (total >= 3600) {
    const minutes = Math.floor((total % 3600) / 60);
    return `${Math.floor(total / 3600)} h ${String(minutes).padStart(2, '0')} min`;
  }
  return total >= 60 ? attemptTime(total) : `${total} s`;
}

/** A transfer rate: whole bytes under a kilobyte, then kilobytes to one place. */
export const rate = (bytesPerSecond: number) =>
  bytesPerSecond < 1000
    ? `${Math.round(bytesPerSecond)} B/s`
    : `${oneDecimal(bytesPerSecond / 1000)} kB/s`;

const DAY_WORDS = { day: 'numeric', month: 'short', year: 'numeric' } as const;

let dayFormats: {
  locale: string;
  wall: Intl.DateTimeFormat;
  local: Intl.DateTimeFormat;
  time: Intl.DateTimeFormat;
} | null = null;

/** The day and time formatters for the page locale, built once per locale. */
function formatsNow() {
  if (dayFormats?.locale !== locale) {
    dayFormats = {
      locale,
      // The engine's dates are the wall-clock digits stored as UTC, so their day is read in UTC.
      wall: new Intl.DateTimeFormat(locale, { ...DAY_WORDS, timeZone: 'UTC' }),
      local: new Intl.DateTimeFormat(locale, DAY_WORDS),
      time: new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }),
    };
  }
  return dayFormats;
}

/** A wall-clock second as its calendar day in the page locale, `16 Aug 2026`. The one writer of a day. */
export function dayText(seconds: number): string {
  return formatsNow().wall.format(new Date(seconds * 1000));
}

/** A `YYYY-MM-DD` day, or an ISO date-time, as the day `dayText` writes; empty when it names no day. */
export function dayTextOf(day: string): string {
  const at = Date.parse(`${day.slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(at) ? '' : dayText(at / 1000);
}

let calendarFormats: {
  locale: string;
  month: Intl.DateTimeFormat;
  monthShort: Intl.DateTimeFormat;
  weekday: Intl.DateTimeFormat;
  weekdayLong: Intl.DateTimeFormat;
} | null = null;

/** The calendar's month and weekday formatters for the page locale, built once per locale. */
function calendarFormatsNow() {
  if (calendarFormats?.locale !== locale) {
    calendarFormats = {
      locale,
      month: new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' }),
      monthShort: new Intl.DateTimeFormat(locale, {
        month: 'short',
        year: 'numeric',
        timeZone: 'UTC',
      }),
      weekday: new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' }),
      weekdayLong: new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: 'UTC' }),
    };
  }
  return calendarFormats;
}

const utcDay = (day: string) => new Date(`${day.slice(0, 10)}T00:00:00Z`);

/** The month a `YYYY-MM-DD` day falls in, as a heading in the page locale: `October 2026`. */
export function monthTitleOf(day: string): string {
  return calendarFormatsNow().month.format(utcDay(day));
}

/** A wall-clock second as its calendar month in the page locale, short: `Oct 2026`. */
export function monthText(seconds: number): string {
  return calendarFormatsNow().monthShort.format(new Date(seconds * 1000));
}

/** The weekday of a `YYYY-MM-DD` day in the page locale, short (`Mon`) or long (`Monday`). */
export function weekdayOf(day: string, long = false): string {
  const formats = calendarFormatsNow();
  return (long ? formats.weekdayLong : formats.weekday).format(utcDay(day));
}

/** A moment in the phone's local time, as the page writes a start: `16 Aug 2026 06:05`. */
export function localDateTime(milliseconds: number | null | undefined) {
  if (milliseconds == null) return null;
  const at = new Date(milliseconds);
  const formats = formatsNow();
  return `${formats.local.format(at)} ${formats.time.format(at)}`;
}

/** Whether distances are written in metres and kilometres. */
export const metricUnits = () => units === 'metric';
