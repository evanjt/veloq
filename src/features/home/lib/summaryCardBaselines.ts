import type { FfiPaceTrend } from 'veloqrs';
import type { PaceParts } from '@/shared/format/spoken';
import type { SummaryTrendBaseline } from '@/features/home/lib/summaryCardTrendLabel';

/** A critical speed the card can print, or null for none. */
export function measuredSpeed(speed: number | null | undefined): number | null {
  return speed != null && speed > 0 ? speed : null;
}

/** The engine's text and spoken parts for a critical speed in each unit system. */
export interface PaceText {
  metric?: string | undefined;
  imperial?: string | undefined;
}

export function paceText(trend: FfiPaceTrend | undefined): PaceText {
  return { metric: trend?.latestPaceMetricText, imperial: trend?.latestPaceImperialText };
}

/** A pace in each unit system as the engine split it for a sentence. */
export interface PaceSpoken {
  metric?: PaceParts | undefined;
  imperial?: PaceParts | undefined;
}

export function latestPaceSpoken(trend: FfiPaceTrend | undefined): PaceSpoken {
  return { metric: trend?.latestPaceMetricParts, imperial: trend?.latestPaceImperialParts };
}

/** What a pace baseline was read as and the day it was read, with its parts per unit system. */
interface PaceBaseline {
  parts: PaceSpoken;
  date: number;
}

export function previousPaceBaseline(trend: FfiPaceTrend | undefined): PaceBaseline | undefined {
  if (!trend || measuredSpeed(trend.previousPace) === null || trend.previousDate == null) {
    return undefined;
  }
  return {
    parts: { metric: trend.previousPaceMetricParts, imperial: trend.previousPaceImperialParts },
    date: Number(trend.previousDate),
  };
}

/** A pace baseline in the form the label names it, spoken in the athlete's units. */
export function paceOnDay(
  baseline: PaceBaseline | undefined,
  speak: (parts: PaceParts | undefined) => string,
  isMetric: boolean
): SummaryTrendBaseline | undefined {
  if (!baseline) return undefined;
  const parts = isMetric ? baseline.parts.metric : baseline.parts.imperial;
  return { kind: 'day', previous: speak(parts), date: baseline.date };
}

/** An earlier reading and the day it was read, as the engine dated it. */
interface DayReading {
  value: number;
  date: number;
}

/** The reading an arrow was judged against, or none when the engine found none. */
export function dayReading(
  value: number | null | undefined,
  date: number | bigint | null | undefined
): DayReading | undefined {
  return value == null || date == null ? undefined : { value, date: Number(date) };
}

/** What each of the card's arrows was judged against, before formatting. */
export interface Baselines {
  fitness?: DayReading | undefined;
  form?: DayReading | undefined;
  /** The earlier form as the engine prints it, against the fitness of its own day. */
  formText?: string | undefined;
  hrv?: DayReading | undefined;
  rhr?: DayReading | undefined;
  weight?: DayReading | undefined;
  ftp?: DayReading | undefined;
  thresholdPace?: PaceBaseline | undefined;
  css?: PaceBaseline | undefined;
  weekHours?: number | undefined;
  weekCount?: number | undefined;
}

/** A dated baseline in the form the label names it, formatted as the value is. */
export function onDay(
  reading: DayReading | undefined,
  format: (value: number) => string | number | null = (value) => value
): SummaryTrendBaseline | undefined {
  if (!reading) return undefined;
  const previous = format(reading.value);
  return previous == null ? undefined : { kind: 'day', previous, date: reading.date };
}
