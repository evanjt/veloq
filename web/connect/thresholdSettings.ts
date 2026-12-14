// The thresholds table's fields, words and writes. Pure, so a test drives them
// without a browser. The phone answers each figure with its value and where it
// came from; an edit is one `settings.setThreshold` for a sport and a figure
// from a day the athlete chooses, today by default, so rides before it keep the
// figure they were scored against, and a blank cell clears the athlete's figure
// in force on the day it holds from, handing its days back to the figure before
// it. Threshold pace is entered as minutes and seconds per kilometre or mile.
// A sport's zone edges are one `settings.setZones` for the list, and a blank
// cell clears them.

import type { ParseKeys } from 'i18next';

import { formatZoneEdges, readZoneEntry } from '@/features/settings/lib/zoneEntry';
import { formatPaceText, parsePaceText } from '@/shared/format/thresholdPace';

import type { Methods } from './schema';

export type ThresholdsData = Methods['settings.thresholds']['result'];
export type Figure = ThresholdsData['sports'][number]['figures'][number];
export type ThresholdField = Figure['field'];
export type ThresholdSource = NonNullable<Figure['source']>;

export type ThresholdWrite = {
  method: 'settings.setThreshold';
  params: Methods['settings.setThreshold']['params'];
};

/**
 * The figures the table enters, in the phone's order, with the page's words for
 * each. Threshold pace is entered as minutes and seconds, so it takes a pace
 * cell rather than a number of its own unit.
 */
export const THRESHOLD_FIELDS: readonly { field: ThresholdField; label: ParseKeys }[] = [
  { field: 'ftp', label: 'connectPage.settings.thresholds.fields.ftp' },
  { field: 'thresholdHr', label: 'connectPage.settings.thresholds.fields.thresholdHr' },
  { field: 'maxHr', label: 'connectPage.settings.thresholds.fields.maxHr' },
  { field: 'restingHr', label: 'connectPage.settings.thresholds.fields.restingHr' },
  { field: 'weightKg', label: 'connectPage.settings.thresholds.fields.weightKg' },
  { field: 'thresholdPace', label: 'connectPage.settings.thresholds.fields.thresholdPace' },
];

/** The sources of the figures the table lists. */
export type ListedSource = Exclude<ThresholdSource, 'intervalsIcu' | 'default'>;

/** The figures the table lists: the fitness and fatigue days are read by the phone and not entered here. */
export function listedFigures(figures: readonly Figure[]): Figure[] {
  return figures.filter((f) => f.field !== 'fitnessDays' && f.field !== 'fatigueDays');
}

/** The page's words for where a figure came from. */
export const SOURCE_KEYS: Readonly<Record<ListedSource, ParseKeys>> = {
  athlete: 'connectPage.settings.thresholds.source.athlete',
  sportSettings: 'connectPage.settings.thresholds.source.sportSettings',
  profile: 'connectPage.settings.thresholds.source.profile',
  file: 'connectPage.settings.thresholds.source.file',
  garmin: 'connectPage.settings.thresholds.source.garmin',
  phone: 'connectPage.settings.thresholds.source.phone',
  healthConnect: 'connectPage.settings.thresholds.source.healthConnect',
  appleHealth: 'connectPage.settings.thresholds.source.appleHealth',
  wellness: 'connectPage.settings.thresholds.source.wellness',
  estimate: 'connectPage.settings.thresholds.source.estimate',
};

const INVALID: ParseKeys = 'connectPage.settings.thresholds.invalid';
const INVALID_PACE: ParseKeys = 'connectPage.settings.thresholds.invalidPace';

export type UnitSystem = 'metric' | 'imperial';

/** What a figure's cell shows: a pace as minutes and seconds, any other figure as its number, empty when unset. */
export function thresholdText(figure: Figure, units: UnitSystem): string {
  if (figure.value === null) return '';
  return figure.field === 'thresholdPace'
    ? formatPaceText(figure.value, units === 'metric')
    : String(figure.value);
}

/**
 * The write for one edited cell, or why none is made: `error` is the key of the
 * page's words for a value the engine refuses, and null when the cell holds
 * what the phone already shows. `day` is the day a set figure holds from.
 */
export function thresholdWrite(
  figure: Figure,
  sport: string,
  raw: string,
  day: string,
  units: UnitSystem = 'metric'
): ({ ok: true } & ThresholdWrite) | { ok: false; error: ParseKeys | null } {
  const text = raw.trim();
  const write = (value: number | null) => ({
    ok: true as const,
    method: 'settings.setThreshold' as const,
    params: {
      sport,
      field: figure.field,
      value,
      effectiveFrom: value === null ? figure.effectiveFrom : day,
    },
  });
  if (text === '') return figure.source === 'athlete' ? write(null) : { ok: false, error: null };
  if (figure.field === 'thresholdPace') {
    const pace = parsePaceText(text, units === 'metric');
    if (pace === null) return { ok: false, error: INVALID_PACE };
    return text === thresholdText(figure, units) ? { ok: false, error: null } : write(pace);
  }
  const value = Number(text);
  if (!Number.isFinite(value) || value <= 0) return { ok: false, error: INVALID };
  if (value === figure.value) return { ok: false, error: null };
  return write(value);
}

/**
 * The write that puts a figure back as it stood before a write from `day`: the
 * athlete's own earlier figure again when it held from that same day, or no
 * figure of theirs from that day otherwise, which hands the day back to the
 * figure in force before it.
 */
export function thresholdUndo(sport: string, figure: Figure, day: string | null): ThresholdWrite {
  const same = figure.source === 'athlete' && figure.effectiveFrom === day;
  return {
    method: 'settings.setThreshold',
    params: {
      sport,
      field: figure.field,
      value: same ? figure.value : null,
      effectiveFrom: day,
    },
  };
}

export type ZoneKind = Methods['settings.setZones']['params']['kind'];
export type ZoneSource = ThresholdsData['sports'][number]['powerZoneSource'];

export type ZonesWrite = {
  method: 'settings.setZones';
  params: Methods['settings.setZones']['params'];
};

/** The page's words for where a list of zone edges came from. */
export const ZONE_SOURCE_KEYS: Readonly<Record<ZoneSource, ParseKeys>> = {
  athlete: 'connectPage.settings.thresholds.source.athlete',
  sportSettings: 'connectPage.settings.thresholds.source.sportSettings',
  default: 'connectPage.settings.thresholds.source.default',
};

const ZONES_INVALID: ParseKeys = 'connectPage.settings.thresholds.zones.invalid';

/** The edges a zone list's cell holds before any edit: the athlete's own, or empty. */
export function zonesText(upper: readonly number[], source: ZoneSource): string {
  return source === 'athlete' ? formatZoneEdges(upper) : '';
}

/**
 * The write for one edited zone list, or why none is made: `error` is the key
 * of the page's words for a list the engine refuses, and null when the cell
 * holds what the phone already shows. A blank cell clears the athlete's own
 * edges, which hands the sport back to its sport settings or the defaults.
 */
export function zonesWrite(
  sport: string,
  kind: ZoneKind,
  upper: readonly number[],
  source: ZoneSource,
  raw: string
): ({ ok: true } & ZonesWrite) | { ok: false; error: ParseKeys | null } {
  const entry = readZoneEntry(raw, source === 'athlete' ? upper : null);
  switch (entry.kind) {
    case 'invalid':
      return { ok: false, error: ZONES_INVALID };
    case 'unchanged':
      return { ok: false, error: null };
    default:
      return {
        ok: true,
        method: 'settings.setZones',
        params: { sport, kind, upper: entry.kind === 'set' ? entry.upper : null },
      };
  }
}

/** The write that puts a zone list back as it stood: the athlete's own edges again, or none. */
export function zonesUndo(
  sport: string,
  kind: ZoneKind,
  upper: readonly number[],
  source: ZoneSource
): ZonesWrite {
  return {
    method: 'settings.setZones',
    params: { sport, kind, upper: source === 'athlete' ? [...upper] : null },
  };
}
