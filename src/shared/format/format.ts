/**
 * Formatting utilities for activity data and dates
 *
 * Provides consistent formatting for distances, durations, speeds, and dates
 * across the application. Handles localization and unit conversion.
 */

import { i18n } from '@/i18n';
import { isPaceSport, isSwimmingActivity } from '@/shared/activity/activityUtils';
import type { ActivityType } from '@/types';
import { TIME } from '@/shared/app/time';
import { addLocalDays, parseDay } from '@/shared/time/localDay';

import { ABSENT } from './absent';
import { isRtl, onAppForeground, uses24hourClock } from './hostEnv';
import { getIntlLocale } from './locale';
import { formatDecimal, formatDecimalTrimmed } from './number';
import { KM_TO_MI, YARDS_100_IN_METRES, paceUnitLabel, swimPaceUnitLabel } from './paceUnits';

export { getIntlLocale };
export { KM_TO_MI, YARDS_100_IN_METRES, paceUnitLabel, swimPaceUnitLabel };

// Unit conversion constants
export const M_TO_FT = 3.28084;
export const MPS_TO_KPH = 3.6;
export const MPS_TO_MPH = MPS_TO_KPH * KM_TO_MI;

// Sanity ceiling. A huge finite duration slips past the Infinity guard and
// renders in scientific notation (e.g. "1.66e+301:08"). The bound is far beyond
// any real value, so it only ever rejects garbage, never a legitimate duration.
export const MAX_DURATION_SECONDS = 1e9; // ~31 years

let hourCycle: 'h23' | 'h12' | undefined;
let hourCycleRead = false;

/**
 * The system's 12 or 24-hour clock setting, as the `hourCycle` every time the
 * app prints carries.
 *
 * The setting is separate from the language on both platforms, so an en-US
 * phone can run 24-hour time. It is read once and again each time the app comes
 * to the foreground, since it can only change while the app is in the
 * background. Undefined when the platform does not say, which leaves the
 * language's own default.
 */
function systemHourCycle(): 'h23' | 'h12' | undefined {
  if (!hourCycleRead) {
    hourCycleRead = true;
    hourCycle = readHourCycle();
    onAppForeground(() => {
      hourCycle = readHourCycle();
    });
  }
  return hourCycle;
}

function readHourCycle(): 'h23' | 'h12' | undefined {
  const uses24 = uses24hourClock();
  if (uses24 == null) return undefined;
  return uses24 ? 'h23' : 'h12';
}

/**
 * Format distance in meters/kilometers (metric) or feet/miles (imperial).
 *
 * Shows meters for distances < 1km, kilometers with 1 decimal for larger distances.
 * In imperial mode, shows feet for < 0.25 miles, miles with 1 decimal otherwise.
 * A value that is missing or cannot be a distance prints the absent mark.
 *
 * ```ts
 * formatDistance(500);          // "500 m"
 * formatDistance(1500);         // "1.5 km"
 * formatDistance(1500, false);  // "0.9 mi"
 * formatDistance(NaN);          // "--"
 * ```
 */
export function formatDistance(meters: number, isMetric: boolean): string {
  const parts = distanceParts(meters, isMetric);
  if (!parts) return ABSENT;
  return `${formatDecimal(parts.value, parts.decimals)} ${parts.unit}`;
}

/** The unit a distance is shown in, chosen by its size and the unit system. */
export type DistanceUnit = 'm' | 'km' | 'ft' | 'mi';

/**
 * The value, unit and decimals `formatDistance` prints, so the spoken form says
 * the same quantity in the same unit. Null for a value that is not a distance.
 */
export function distanceParts(
  meters: number,
  isMetric: boolean
): { value: number; unit: DistanceUnit; decimals: 0 | 1 } | null {
  if (!Number.isFinite(meters) || meters < 0) return null;

  if (isMetric) {
    // The unit is chosen from the rounded metres, so the figure never prints as "1,000 m".
    const wholeMeters = Math.round(meters);
    if (wholeMeters < 1000) return { value: wholeMeters, unit: 'm', decimals: 0 };
    return { value: roundTo(meters / 1000, 1), unit: 'km', decimals: 1 };
  }
  const miles = (meters / 1000) * KM_TO_MI;
  // Show feet for short distances (< 0.25 miles = ~400m)
  if (miles < 0.25) return { value: Math.round(meters * M_TO_FT), unit: 'ft', decimals: 0 };
  return { value: roundTo(miles, 1), unit: 'mi', decimals: 1 };
}

function roundTo(value: number, decimals: number): number {
  return Number(value.toFixed(decimals));
}

/**
 * Format duration in hours:minutes:seconds or minutes:seconds.
 *
 * Shows HH:MM:SS format for durations >= 1 hour, MM:SS for shorter durations.
 * Seconds are rounded to the nearest, never truncated.
 * A value that is missing or cannot be a duration prints the absent mark.
 *
 * ```ts
 * formatDuration(90);     // "1:30"
 * formatDuration(3665);   // "1:01:05"
 * formatDuration(NaN);    // "--"
 * ```
 */
export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0 || seconds > MAX_DURATION_SECONDS) return ABSENT;
  const total = Math.round(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;

  if (hours > 0) {
    return `${hours}:${minutes.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  }
  return `${minutes}:${secs.toString().padStart(2, '0')}`;
}

/**
 * The SI forms the duration templates fall back to before a bundle is loaded,
 * when i18next answers nothing or the key itself.
 */
const DURATION_UNIT_FALLBACK = {
  'units.hours': 'h',
  'units.hoursValue': '{{value}} h',
  'units.minutesValue': '{{value}} min',
  'units.secondsValue': '{{value}} s',
  'units.hoursMinutes': '{{hours}} h {{minutes}} min',
  'units.minutesSeconds': '{{minutes}} min {{seconds}} s',
} as const;

type DurationUnitKey = keyof typeof DURATION_UNIT_FALLBACK;

/** The locale `units` key and the English word for each measured unit a value is written with. */
const MEASURE_UNIT = {
  bpm: { key: 'units.bpm', fallback: 'bpm' },
  watts: { key: 'units.watts', fallback: 'W' },
  kcal: { key: 'units.kcal', fallback: 'kcal' },
} as const;

type MeasureUnit = keyof typeof MEASURE_UNIT;

/** The word a value's unit is written in, read from the locale's `units` table and falling back to English when it has none. */
function measureUnit(unit: MeasureUnit): string {
  const { key, fallback } = MEASURE_UNIT[unit];
  const text: unknown = i18n.t(key);
  if (typeof text === 'string' && text !== '' && text !== key) return text;
  return fallback;
}

function durationUnit(key: DurationUnitKey, params: Record<string, number | string> = {}): string {
  const text: unknown = i18n.t(key, params);
  if (typeof text === 'string' && text !== '' && text !== key) return text;
  return Object.entries(params).reduce<string>(
    (out, [name, value]) => out.replace(`{{${name}}}`, String(value)),
    DURATION_UNIT_FALLBACK[key]
  );
}

/**
 * Whole seconds in the locale's unit: "12 s" in English, "12秒" in Japanese.
 * Every duration that names its units is written through these templates, so
 * a minute is "min" and never the metre's "m".
 */
export function formatSecondsValue(seconds: number): string {
  return durationUnit('units.secondsValue', { value: seconds });
}

/** Whole minutes in the locale's unit: "45 min". */
export function formatMinutesValue(minutes: number): string {
  return durationUnit('units.minutesValue', { value: minutes });
}

/** Whole hours in the locale's unit: "2 h". */
function formatHoursValue(hours: number): string {
  return durationUnit('units.hoursValue', { value: hours });
}

/** The hour symbol on its own, for an axis or a total read in decimal hours. */
export function hoursUnitLabel(): string {
  return durationUnit('units.hours');
}

/**
 * Format a time difference compactly: "12 s" under a minute, "1:05" at or
 * above. Unsigned; the surrounding wording carries direction.
 */
export function formatDurationDelta(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0 || seconds > MAX_DURATION_SECONDS) return ABSENT;
  const total = Math.round(seconds);
  if (total < 60) {
    return formatSecondsValue(total);
  }
  return formatDuration(total);
}

/**
 * Format duration in human-readable form: "45 s", "5 min 30 s", "1 h 30 min",
 * in the locale's units. Drops zero trailing components ("5 min", not
 * "5 min 0 s"), and seconds once there are hours.
 */
export function formatDurationHuman(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0 || seconds > MAX_DURATION_SECONDS) return ABSENT;
  const totalSeconds = Math.round(seconds);
  if (totalSeconds < 60) return formatSecondsValue(totalSeconds);
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  if (mins < 60) {
    return secs > 0
      ? durationUnit('units.minutesSeconds', { minutes: mins, seconds: secs })
      : formatMinutesValue(mins);
  }
  const hrs = Math.floor(mins / 60);
  const remainingMins = mins % 60;
  return remainingMins > 0
    ? durationUnit('units.hoursMinutes', { hours: hrs, minutes: remainingMins })
    : formatHoursValue(hrs);
}

/**
 * Duration for a row that renders nothing when there is no time. A missing or
 * unusable value answers null rather than `formatDuration`'s "0:00", so the
 * caller can leave the slot empty instead of showing a zero it does not mean.
 */
export function formatDurationOrNull(seconds: number | null): string | null {
  if (seconds === null || !Number.isFinite(seconds)) return null;
  return formatDuration(seconds);
}

/**
 * Split a duration in seconds into `M:SS`.
 *
 * The one minute/second split on the TypeScript side. Rounding the seconds on
 * their own can produce 60, which has to carry into the minutes: three pace
 * formatters did that and the swim pace curve's own copy did not, so its axis
 * drew "1:60".
 */
export function formatMinSec(totalSeconds: number): string {
  const { minutes, seconds } = splitMinSec(totalSeconds);
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
}

/** The minutes and seconds `formatMinSec` prints, for the spoken form to say. */
export function splitMinSec(totalSeconds: number): { minutes: number; seconds: number } {
  let minutes = Math.floor(totalSeconds / 60);
  let seconds = Math.round(totalSeconds % 60);

  if (seconds === 60) {
    minutes += 1;
    seconds = 0;
  }

  return { minutes, seconds };
}

/**
 * The route chip's gap behind the record, signed: `+26 s` under a minute,
 * `+1:05` from a minute and `+1:02:03` from an hour, rounded before it is
 * split. Read in full at every size; the chip's label says the sentence.
 */
export function formatPrGap(seconds: number): string {
  const gap = formatDurationDelta(seconds);
  return gap === ABSENT ? ABSENT : `+${gap}`;
}

/** A distance in metres as the long-distance unit the athlete reads: kilometres, or miles when imperial. */
export function metersToLongDistance(meters: number, isMetric: boolean): number {
  const km = meters / 1000;
  return isMetric ? km : km * KM_TO_MI;
}

/** A distance typed in the athlete's long-distance unit, in metres: the inverse of `metersToLongDistance`. */
export function longDistanceToMeters(value: number, isMetric: boolean): number {
  return (isMetric ? value : value / KM_TO_MI) * 1000;
}

/** The label of `metersToLongDistance`. */
export function longDistanceUnitLabel(isMetric: boolean): string {
  return isMetric ? 'km' : 'mi';
}

/**
 * A pace or a change in pace held in seconds per kilometre (run) or per 100 m
 * (swim), restated in the unit the athlete reads pace in.
 */
export function paceSecondsForUnit(
  metricSeconds: number,
  sport: 'run' | 'swim',
  isMetric: boolean
): number {
  if (isMetric) return metricSeconds;
  return sport === 'run' ? metricSeconds / KM_TO_MI : metricSeconds * (YARDS_100_IN_METRES / 100);
}

/**
 * A speed the way its sport reads it, where the engine has already written the
 * pace. A pace sport prints the engine's text for the unit system shown with
 * its unit, and the absent mark when the engine sent none, since a pace it did
 * not write is not one to work out here. Every other sport prints its speed.
 */
export function formatSportSpeedText(
  metersPerSecond: number,
  sportType: ActivityType,
  isMetric: boolean,
  paceText: { metricText?: string | null | undefined; imperialText?: string | null | undefined }
): string {
  const swimming = isSwimmingActivity(sportType);
  if (!swimming && !isPaceSport(sportType)) return formatSpeed(metersPerSecond, isMetric);
  const text = isMetric ? paceText.metricText : paceText.imperialText;
  if (text == null) return '--:--';
  return `${text} ${swimming ? swimPaceUnitLabel(isMetric) : paceUnitLabel(isMetric)}`;
}

/**
 * A sport's average pace as the engine wrote it, with its unit, or null for a sport read as a
 * speed and for an activity the engine wrote no pace for. Works out nothing.
 */
export function formatAveragePace(
  sportType: ActivityType,
  isMetric: boolean,
  paceText: { metricText?: string | null | undefined; imperialText?: string | null | undefined }
): string | null {
  const swimming = isSwimmingActivity(sportType);
  if (!swimming && !isPaceSport(sportType)) return null;
  const text = isMetric ? paceText.metricText : paceText.imperialText;
  if (text == null) return null;
  return `${text} ${swimming ? swimPaceUnitLabel(isMetric) : paceUnitLabel(isMetric)}`;
}

/** The unit a sport's speed column is headed with: `km/h`, `mph`, or its pace unit. */
export function sportSpeedUnitLabel(sportType: ActivityType, isMetric: boolean): string {
  if (isSwimmingActivity(sportType)) return swimPaceUnitLabel(isMetric);
  if (isPaceSport(sportType)) return paceUnitLabel(isMetric);
  return isMetric ? 'km/h' : 'mph';
}

/**
 * The value `formatSportSpeedText` prints, without its unit, for a column whose header carries
 * the unit. The absent marks are the same.
 */
export function formatSportSpeedValue(
  metersPerSecond: number,
  sportType: ActivityType,
  isMetric: boolean,
  paceText: { metricText?: string | null | undefined; imperialText?: string | null | undefined }
): string {
  const text = formatSportSpeedText(metersPerSecond, sportType, isMetric, paceText);
  const unit = sportSpeedUnitLabel(sportType, isMetric);
  return text.endsWith(` ${unit}`) ? text.slice(0, -(unit.length + 1)) : text;
}

/**
 * Format speed in kilometers per hour (metric) or miles per hour (imperial).
 *
 * Converts meters per second to km/h or mph with 1 decimal precision.
 *
 * ```ts
 * formatSpeed(10);          // "36.0 km/h"
 * formatSpeed(10, false);   // "22.4 mph"
 * formatSpeed(-1);          // "--"
 * ```
 */
export function formatSpeed(metersPerSecond: number, isMetric: boolean): string {
  if (!Number.isFinite(metersPerSecond) || metersPerSecond < 0) return ABSENT;

  const value = isMetric ? metersPerSecond * MPS_TO_KPH : metersPerSecond * MPS_TO_MPH;
  // An extreme finite speed can overflow the conversion to Infinity.
  if (!Number.isFinite(value)) return ABSENT;
  return `${formatDecimal(value, 1)} ${isMetric ? 'km/h' : 'mph'}`;
}

/**
 * Format elevation in meters (metric) or feet (imperial), or the absent mark
 * for an activity that carries none.
 */
export function formatElevation(meters: number | undefined | null, isMetric: boolean): string {
  const value = elevationValue(meters, isMetric);
  if (value == null) return ABSENT;
  return `${formatDecimal(value, 0)} ${isMetric ? 'm' : 'ft'}`;
}

/** Metres climbed per kilometre as whole metres per kilometre, or feet per mile when imperial. */
export function climbRateValue(metresPerKm: number, isMetric: boolean): number {
  return Math.round(isMetric ? metresPerKm : (metresPerKm * M_TO_FT) / KM_TO_MI);
}

/** A climb per distance with its unit, `12 m/km` or `63 ft/mi`. */
export function formatClimbRate(metresPerKm: number, isMetric: boolean): string {
  return `${formatDecimal(climbRateValue(metresPerKm, isMetric), 0)} ${isMetric ? 'm/km' : 'ft/mi'}`;
}

/** The whole metres, or feet when imperial, `formatElevation` prints. Null for no value. */
export function elevationValue(
  meters: number | undefined | null,
  isMetric: boolean
): number | null {
  if (meters == null || !Number.isFinite(meters)) return null;
  const value = Math.round(isMetric ? meters : meters * M_TO_FT);
  return Number.isFinite(value) ? value : null;
}

export function celsiusToFahrenheit(celsius: number): number {
  return celsius * 1.8 + 32;
}

/**
 * Format temperature in Celsius (metric) or Fahrenheit (imperial).
 */
export function formatTemperature(celsius: number | undefined | null, isMetric: boolean): string {
  if (celsius == null || !Number.isFinite(celsius)) return ABSENT;

  if (isMetric) {
    return `${Math.round(celsius)}°C`;
  }
  const fahrenheit = Math.round(celsiusToFahrenheit(celsius));
  return Number.isFinite(fahrenheit) ? `${fahrenheit}°F` : ABSENT;
}

export function formatHeartRate(bpm: number): string {
  if (!Number.isFinite(bpm) || bpm < 0) return ABSENT;
  return `${Math.round(bpm)} ${measureUnit('bpm')}`;
}

export function formatPower(watts: number): string {
  const parts = powerParts(watts);
  return parts.unit ? `${parts.value} ${parts.unit}` : parts.value;
}

/** A power as its figure and its unit apart, for a stat that sets the unit on its own; an invalid one is the absent mark with no unit. */
export function powerParts(watts: number): { value: string; unit: string | undefined } {
  if (!Number.isFinite(watts) || watts < 0) return { value: ABSENT, unit: undefined };
  return { value: String(Math.round(watts)), unit: measureUnit('watts') };
}

/** A whole, non-negative bound for a range, so an invalid one reads 0. */
function rangeBound(value: number): number {
  return Number.isFinite(value) && value > 0 ? Math.round(value) : 0;
}

/**
 * A power zone, `200-250 W`, with the symbol once after the range. An open top
 * zone, with no upper bound, reads `300+ W`.
 */
export function formatPowerRange(lowWatts: number, highWatts: number | null): string {
  const low = rangeBound(lowWatts);
  const unit = measureUnit('watts');
  if (highWatts == null || !Number.isFinite(highWatts)) return `${low}+ ${unit}`;
  return `${low}-${rangeBound(highWatts)} ${unit}`;
}

/**
 * A heart rate zone, `140-155 bpm`, with the symbol once after the range. An
 * open top zone reads `180+ bpm`.
 */
export function formatHeartRateRange(lowBpm: number, highBpm: number | null): string {
  const low = rangeBound(lowBpm);
  const unit = measureUnit('bpm');
  if (highBpm == null || !Number.isFinite(highBpm)) return `${low}+ ${unit}`;
  return `${low}-${rangeBound(highBpm)} ${unit}`;
}

/** Joules as kilojoules to one decimal, `12.8 kJ`, a whole number left whole. */
export function formatEnergy(joules: number): string {
  if (!Number.isFinite(joules) || joules < 0) return ABSENT;
  return `${formatDecimalTrimmed(joules / 1000, 1)} kJ`;
}

/** Heart rate variability in milliseconds, `52 ms`. */
export function formatHrv(milliseconds: number): string {
  if (!Number.isFinite(milliseconds) || milliseconds < 0) return ABSENT;
  return `${Math.round(milliseconds)} ms`;
}

/** Cadence as revolutions a minute, `90 rpm`, or steps a minute, `170 spm`. */
export function formatCadence(value: number, unit: 'rpm' | 'spm' = 'rpm'): string {
  if (!Number.isFinite(value) || value < 0) return ABSENT;
  return `${Math.round(value)} ${unit}`;
}

/**
 * Whole calendar days from `from` to `to`, ignoring the time of day: zero on the
 * same day, one across a midnight, negative when `to` is earlier. The rounding
 * absorbs the 23 or 25 hour day of a clock change.
 */
export function calendarDaysBetween(from: Date, to: Date): number {
  const fromDay = new Date(from.getFullYear(), from.getMonth(), from.getDate());
  const toDay = new Date(to.getFullYear(), to.getMonth(), to.getDate());
  return Math.round((toDay.getTime() - fromDay.getTime()) / TIME.DAY);
}

/**
 * Date formatters by locale and option set. Constructing a formatter is the
 * costly step, and a chart names every day it draws, so each pair is built once
 * and reused. The locale is part of the key, so a language change builds its
 * own formatters on first use.
 */
const dateFormats = new Map<string, Intl.DateTimeFormat>();

function dateFormat(locale: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${locale}|${JSON.stringify(options)}`;
  let format = dateFormats.get(key);
  if (!format) {
    format = new Intl.DateTimeFormat(locale, options);
    dateFormats.set(key, format);
  }
  return format;
}

/**
 * A date or time in the given locale and options, through the shared formatter.
 * The date and time helpers in this file all format through here. An invalid
 * date reads "Invalid Date", as `toLocaleDateString` gives it, where
 * `Intl.DateTimeFormat.format` would throw.
 */
function formatDateIn(date: Date, options: Intl.DateTimeFormatOptions, locale: string): string {
  if (Number.isNaN(date.getTime())) return 'Invalid Date';
  return dateFormat(locale, options).format(date);
}

/**
 * A day in the given locale, with a short year when its year is not the
 * reference year. English reads `22 Dec '24` or `Dec 22 '24`, other languages
 * keep `Intl`'s own two-digit form, and a runtime without `formatToParts`
 * writes four digits.
 */
function formatDay(
  date: Date,
  options: Intl.DateTimeFormatOptions,
  locale: string,
  reference: Date = new Date(),
  utc = false
): string {
  if (Number.isNaN(date.getTime())) return 'Invalid Date';
  const year = utc ? date.getUTCFullYear() : date.getFullYear();
  if (year === reference.getFullYear()) return formatDateIn(date, options, locale);
  const format = dateFormat(locale, { ...options, year: '2-digit' });
  if (typeof format.formatToParts !== 'function') {
    return formatDateIn(date, { ...options, year: 'numeric' }, locale);
  }
  const english = locale.toLowerCase().startsWith('en');
  const parts = format.formatToParts(date);
  return parts
    .map((part, i) => {
      if (!english) return part.value;
      if (part.type === 'year') return `'${part.value}`;
      const next = parts[i + 1];
      if (part.type === 'literal' && next?.type === 'year') return ' ';
      return part.value;
    })
    .join('');
}

/**
 * Format date as relative time or localized date.
 *
 * Returns human-readable relative dates:
 * - "Today" for today
 * - "Yesterday" for yesterday
 * - Day of week (e.g., "Friday") for last 7 days
 * - Short date (e.g., "Jan 5") for earlier this year
 * - Full date (e.g., "Jan 5, 2023") for previous years
 *
 * Uses localized date formats based on app language setting.
 *
 * ```ts
 * formatRelativeDate("2024-01-15"); // "Jan 15" (if same year)
 * formatRelativeDate("2023-06-15"); // "Jun 15, 2023" (if different year)
 * formatRelativeDate(today);        // "Today"
 * ```
 */
export function formatRelativeDate(dateString: string): string {
  const date = asDay(dateString);
  const now = new Date();

  // Compare calendar days, not elapsed time
  // This ensures "yesterday at 4pm" shows as "Yesterday" even if checked at 8am today
  const diffDays = calendarDaysBetween(date, now);

  const isCurrentYear = date.getFullYear() === now.getFullYear();
  const locale = getIntlLocale();

  if (diffDays === 0) {
    return i18n.t('time.today') || 'Today';
  } else if (diffDays === 1) {
    return i18n.t('time.yesterday') || 'Yesterday';
  } else if (diffDays < 7) {
    return formatDateIn(date, { weekday: 'long' }, locale);
  } else if (isCurrentYear) {
    return formatDateIn(
      date,
      {
        month: 'short',
        day: 'numeric',
      },
      locale
    );
  } else {
    return formatDateIn(
      date,
      {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      },
      locale
    );
  }
}

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const WEEK_MS = 7 * DAY_MS;

/**
 * How long before the clock an instant was, in the app language: minutes under an
 * hour, hours under a day, days under two weeks, then weeks, from the app's own
 * strings because Hermes has no `Intl.RelativeTimeFormat`. The instant is epoch
 * seconds, as the engine sends a start, and the clock is epoch milliseconds, passed
 * in so the words do not read the wall clock. An instant after the clock reads as
 * no time ago.
 *
 * ```ts
 * formatTimeSince(startSeconds, Date.now()); // "5 hours ago"
 * ```
 */
export function formatTimeSince(atSeconds: number, nowMs: number): string {
  const age = Math.max(0, nowMs - atSeconds * 1000);
  if (age < HOUR_MS) return i18n.t('time.agoMinutes', { count: Math.floor(age / MINUTE_MS) });
  if (age < DAY_MS) return i18n.t('time.agoHours', { count: Math.floor(age / HOUR_MS) });
  if (age < 2 * WEEK_MS) return i18n.t('time.agoDays', { count: Math.floor(age / DAY_MS) });
  return i18n.t('time.agoWeeks', { count: Math.floor(age / WEEK_MS) });
}

/** A clock time in the app language and the system's 12 or 24-hour setting, with no seconds. */
function formatShortTime(date: Date, locale: string): string {
  return formatDateIn(date, { timeStyle: 'short', hourCycle: systemHourCycle() }, locale);
}

/** A day and a time of day joined the way the app language joins them. */
function joinDayAndTime(day: string, time: string): string {
  return i18n.t('time.dayAtTime', { day, time }) || `${day}, ${time}`;
}

/**
 * The day an activity started and its start time, so two on one day read
 * apart: "Today, 07:12", "Friday, 18:30", "5 Jan 2023, 06:45". A bare day
 * string carries no time and reads as the day alone.
 */
export function formatRelativeDateTime(dateString: string): string {
  const day = formatRelativeDate(dateString);
  if (/^\d{4}-\d{2}-\d{2}$/.test(dateString)) return day;
  const date = new Date(dateString);
  if (Number.isNaN(date.getTime())) return day;
  return joinDayAndTime(day, formatShortTime(date, getIntlLocale()));
}

/**
 * A moment with its weekday, date and short time, never the seconds, in the app
 * language and the system's 12 or 24-hour setting.
 *
 * ```ts
 * formatDateTime('2026-10-10T19:30:00'); // "Sat, 10 Oct 2026, 7:30 pm" or "..., 19:30"
 * ```
 */
export function formatDateTime(instant: string | number): string {
  const date = new Date(instant);
  const locale = getIntlLocale();
  const day = formatDateIn(
    date,
    {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    },
    locale
  );
  return joinDayAndTime(day, formatShortTime(date, locale));
}

/**
 * A clock time with no seconds, in the given locale and the system's 12 or
 * 24-hour setting. The option set for a clock time is held here, so the setting
 * is applied in one place.
 *
 * ```ts
 * formatClockAt(new Date(2026, 2, 10, 19, 5), 'en-US'); // "7:05 PM" or "19:05"
 * ```
 */
export function formatClockAt(date: Date, locale: string): string {
  return formatDateIn(
    date,
    { hour: 'numeric', minute: '2-digit', hourCycle: systemHourCycle() },
    locale
  );
}

/**
 * The clock time of a local date-time such as `start_date_local`, in the
 * device's locale. A string that is not a date prints the absent mark.
 *
 * ```ts
 * formatClockTime('2026-03-10T07:05:00'); // "7:05 am"
 * ```
 */
export function formatClockTime(dateString: string): string {
  const date = new Date(dateString);
  if (Number.isNaN(date.getTime())) return ABSENT;
  return formatClockAt(date, getIntlLocale());
}

/**
 * The moment something happened, as today's clock time or, on another day, the
 * date.
 */
export function formatClockOrDate(epochMs: number, now: Date = new Date()): string {
  const date = new Date(epochMs);
  const locale = getIntlLocale();
  if (date.toDateString() === now.toDateString()) return formatClockAt(date, locale);
  // A date sits inside a sentence, so its spaces are non-breaking and it wraps as one piece.
  return formatDay(date, { month: 'short', day: 'numeric' }, locale, now).replace(/ /g, '\u00a0');
}

/**
 * A `YYYY-MM-DD` day as local midnight, anything else as `Date` reads it.
 *
 * `new Date('2026-03-14')` is UTC midnight by the specification, so west of
 * Greenwich it is already the 13th locally and every formatter below renders
 * the day before. A chart labelled with a day string means the athlete's day,
 * not an instant. A string carrying a time still means an instant and is left
 * alone.
 *
 * An impossible day is rejected rather than rolled over: `new Date(2026, 1, 31)`
 * is quietly the 3rd of March, and a silent wrong day is worse than an invalid
 * one the caller can see.
 */
export function parseDayString(value: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return new Date(value);
  const parsed = parseDay(value);
  return parsed ? new Date(parsed.year, parsed.month - 1, parsed.day) : new Date(NaN);
}

/** A day string or a Date, as the Date the formatters below render. */
function asDay(date: Date | string): Date {
  return typeof date === 'string' ? parseDayString(date) : date;
}

function formatEpochDayWith(seconds: number, reference: Date | null): string {
  const date = new Date(seconds * 1000);
  const options: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric', timeZone: 'UTC' };
  if (reference === null) {
    return formatDateIn(date, { ...options, year: 'numeric' }, getIntlLocale());
  }
  return formatDay(date, options, getIntlLocale(), reference, true);
}

/**
 * A wall-clock day stored as epoch seconds, rendered as that day.
 *
 * `activity_metrics.date` holds the athlete's own day as though it were UTC,
 * so reading it in local time is the same off-by-one in the other direction:
 * east of Greenwich every set is dated a day late.
 *
 * A day outside the year of `reference` carries a short year, because a day and
 * month alone reads as its latest occurrence. A day in that year stays bare.
 */
export function formatEpochDayUtc(seconds: number, reference: Date = new Date()): string {
  return formatEpochDayWith(seconds, reference);
}

/** A wall-clock day with its year, for a list whose rows must tell years apart. */
export function formatEpochDayUtcWithYear(seconds: number): string {
  return formatEpochDayWith(seconds, null);
}

/**
 * The `YYYY-MM-DD` key of a wall-clock stamp stored as epoch seconds, read
 * with UTC components so the athlete's own day survives in every time zone.
 */
export function epochDayKeyUtc(seconds: number): string {
  return new Date(seconds * 1000).toISOString().slice(0, 10);
}

/**
 * Format date as short date (e.g., "Jan 2") in the given locale. A caller that memoises
 * its labels passes the locale, so the memo has the language as a dependency it reads.
 */
export function formatShortDateIn(
  date: Date | string,
  locale: string,
  reference: Date = new Date()
): string {
  return formatDay(asDay(date), { month: 'short', day: 'numeric' }, locale, reference);
}

/**
 * Format date as short date (e.g., "Jan 2")
 */
export function formatShortDate(date: Date | string, reference: Date = new Date()): string {
  return formatShortDateIn(date, getIntlLocale(), reference);
}

/** The weekday name of a day, such as "Wednesday", or "Wed" when short. */
export function formatWeekdayName(date: Date | string, style: 'long' | 'short' = 'long'): string {
  return formatDateIn(asDay(date), { weekday: style }, getIntlLocale());
}

/**
 * Format date with weekday (e.g., "Fri, Jan 2")
 */
export function formatShortDateWithWeekday(
  date: Date | string,
  reference: Date = new Date()
): string {
  return formatDay(
    asDay(date),
    { weekday: 'short', month: 'short', day: 'numeric' },
    getIntlLocale(),
    reference
  );
}

/**
 * Short date carrying a two-digit year, in the app language's own order and
 * year form. Charts and tooltips need it because their data spans years.
 */
export function formatShortDateWithYear(date: Date): string {
  return formatAxisDate(date, true);
}

/**
 * An axis tick: the month and year, or the day, month and two-digit year when
 * the ticks are close enough together to need the day. The order and the year
 * form come from the app language, so a tick reads as the tooltip beside it
 * does. A month alone takes the full year, because "Jan 24" reads as a day.
 * For axes only: a specific day is `formatFullDate`.
 */
export function formatAxisDate(date: Date, includeDay: boolean): string {
  return formatDateIn(
    date,
    includeDay
      ? { month: 'short', day: 'numeric', year: '2-digit' }
      : { month: 'short', year: 'numeric' },
    getIntlLocale()
  );
}

/**
 * A calendar tick: the month, with the year when `showYear`, or the day and
 * month for a week start. Year form and order come from the app language.
 */
export function formatCalendarTick(
  date: Date,
  unit: 'week' | 'month' | 'year',
  showYear: boolean
): string {
  const options: Intl.DateTimeFormatOptions =
    unit === 'year'
      ? { year: 'numeric' }
      : unit === 'week'
        ? { day: 'numeric', month: 'short', ...(showYear ? { year: 'numeric' } : {}) }
        : { month: 'short', ...(showYear ? { year: 'numeric' } : {}) };
  return formatDateIn(date, options, getIntlLocale());
}

/**
 * The year alone, as the app language writes it: two digits where a tick has
 * room for no more, otherwise in full.
 */
export function formatYear(date: Date, twoDigit = false): string {
  return formatDateIn(date, { year: twoDigit ? '2-digit' : 'numeric' }, getIntlLocale());
}

/**
 * Format month only (e.g., "Jan")
 */
export function formatMonth(date: Date | string): string {
  const d = asDay(date);
  const locale = getIntlLocale();
  return formatDateIn(d, { month: 'short' }, locale);
}

/**
 * Format month and year (e.g., "Jun 2026")
 */
export function formatMonthYear(date: Date | string): string {
  return formatDateIn(asDay(date), { month: 'short', year: 'numeric' }, getIntlLocale());
}

export function formatFullDate(date: Date | string): string {
  const d = asDay(date);
  const locale = getIntlLocale();
  return formatDateIn(
    d,
    {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    },
    locale
  );
}

/**
 * The span two dates cover, as one range: "22 Jul – 3 Oct 2026" within a year, both years across
 * one, one date for a single day or when the other is missing, and empty with neither.
 */
export function formatDateSpan(
  first: Date | string | null | undefined,
  last: Date | string | null | undefined
): string {
  if (!first || !last) {
    const only = first ?? last;
    return only ? formatFullDate(only) : '';
  }
  const from = asDay(first);
  const to = asDay(last);
  if (from.toDateString() === to.toDateString()) return formatFullDate(to);
  const fromText =
    from.getFullYear() === to.getFullYear()
      ? formatDateIn(from, { month: 'short', day: 'numeric' }, getIntlLocale())
      : formatFullDate(from);
  return `${fromText} – ${formatFullDate(to)}`;
}

/**
 * A full date, or the absent mark when there is none.
 */
export function formatDateOrDash(date: string | null): string {
  return date ? formatFullDate(date) : ABSENT;
}

/**
 * Format full date with weekday and year (e.g., "Fri, Jan 2, 2024")
 */
export function formatFullDateWithWeekday(date: Date | string): string {
  const d = asDay(date);
  const locale = getIntlLocale();
  return formatDateIn(
    d,
    {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    },
    locale
  );
}

/**
 * A training load as a whole number, grouped in the app locale. intervals.icu
 * computes it from power, heart rate or pace depending on the activity, so it
 * carries no method suffix. Every load the app prints, one activity's or a
 * period's total, goes through here.
 */
export function formatLoad(load: number): string {
  if (!Number.isFinite(load) || load < 0) return ABSENT;
  return formatDecimal(load, 0);
}

/**
 * Energy in kilocalories, the one unit every energy figure in the app uses,
 * written in full through the locale's number format rather than abbreviated.
 */
export function formatCalories(kcal: number): string {
  if (!Number.isFinite(kcal) || kcal < 0) return ABSENT;
  return `${formatDecimal(kcal, 0)} ${measureUnit('kcal')}`;
}

/** An energy rate in kilocalories per hour, `546 kcal/h`. */
export function formatCalorieRate(kcalPerHour: number): string {
  if (!Number.isFinite(kcalPerHour) || kcalPerHour < 0) return ABSENT;
  return `${formatDecimal(kcalPerHour, 0)} ${measureUnit('kcal')}/h`;
}

/**
 * Isolate a numeric run so its sign stays with its digits.
 *
 * A signed number is weak and neutral characters only, so under a right-to-left
 * paragraph the bidirectional algorithm resolves the sign from the paragraph and
 * renders it after the digits: -0.2 % reads as % 0.2-. An isolate gives the run
 * its own direction, which first-strong resolves to left-to-right for digits,
 * and the surrounding text still mirrors.
 *
 * Left-to-right output is returned untouched, so nothing that ships today moves.
 *
 * ```ts
 * isolateNumeric('-0.2'); // "-0.2" left to right, "\u2068-0.2\u2069" right to left
 * ```
 */
export function isolateNumeric(text: string): string {
  if (!text || !isRtl()) return text;
  return `\u2068${text}\u2069`;
}

/**
 * Get Monday of the week for a given date (ISO week: Monday-Sunday).
 */
export function getMonday(date: Date): Date {
  const d = new Date(date);
  const day = d.getDay();
  const diff = d.getDate() - day + (day === 0 ? -6 : 1); // Adjust when day is Sunday
  d.setDate(diff);
  d.setHours(0, 0, 0, 0);
  return d;
}

/**
 * Get Sunday of the week for a given date (ISO week: Monday-Sunday).
 */
export function getSunday(date: Date): Date {
  return addLocalDays(getMonday(date), 6);
}

/**
 * Format byte count as human-readable file size (e.g., "1.5 MB", "2.3 GB"), in
 * decimal units, the base both platforms' own storage screens use.
 */
export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  // The unit is chosen from the figure as it prints: 999,960 bytes is 1.0 MB, not 1,000.0 KB.
  if (Math.round(bytes) < 1000) return `${formatDecimal(bytes, 0)} B`;
  if (roundTo(bytes / 1000, 1) < 1000) return `${formatDecimal(bytes / 1000, 1)} KB`;
  if (roundTo(bytes / 1000 ** 2, 1) < 1000) return `${formatDecimal(bytes / 1000 ** 2, 1)} MB`;
  return `${formatDecimal(bytes / 1000 ** 3, 1)} GB`;
}

/** Safe getTime() that returns 0 for invalid/missing dates. Use in sort comparators. */
export function safeGetTime(date: Date | null | undefined): number {
  const t = date?.getTime?.();
  return typeof t === 'number' && Number.isFinite(t) ? t : 0;
}
