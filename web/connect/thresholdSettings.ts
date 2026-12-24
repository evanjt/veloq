// The thresholds table's fields and words. Pure, so a test drives them without
// a browser. The phone answers each figure with its value, where it came from
// and the value every other source gives; the page shows them and changes none.
// Threshold pace is shown as minutes and seconds per kilometre or mile, and per
// 100 m or 100 yd for a swim.

import type { ParseKeys } from 'i18next';

import { paceUnitLabel, swimPaceUnitLabel } from '@/shared/format/paceUnits';
import { formatPaceText } from '@/shared/format/thresholdPace';

import type { Methods } from './schema';

export type ThresholdsData = Methods['settings.thresholds']['result'];
export type Figure = ThresholdsData['sports'][number]['figures'][number];
export type ThresholdField = Figure['field'];
export type ThresholdSource = NonNullable<Figure['source']>;

/**
 * The figures the table lists, in the phone's order, with the page's words for
 * each.
 */
export const THRESHOLD_FIELDS: readonly { field: ThresholdField; label: ParseKeys }[] = [
  { field: 'ftp', label: 'connectPage.settings.thresholds.fields.ftp' },
  { field: 'thresholdHr', label: 'connectPage.settings.thresholds.fields.thresholdHr' },
  { field: 'maxHr', label: 'connectPage.settings.thresholds.fields.maxHr' },
  { field: 'restingHr', label: 'connectPage.settings.thresholds.fields.restingHr' },
  { field: 'weightKg', label: 'connectPage.settings.thresholds.fields.weightKg' },
  { field: 'thresholdPace', label: 'connectPage.settings.thresholds.fields.thresholdPace' },
];

/** A swim's threshold pace is read per 100 m or 100 yd; every other pace per kilometre or mile. */
const isSwim = (sport: string): boolean => sport === 'Swim';

/** The page's words for each sport a threshold table is captioned with. */
export const THRESHOLD_SPORT_KEYS: Readonly<Record<string, ParseKeys>> = {
  Ride: 'connectPage.settings.thresholds.sports.Ride',
  Run: 'connectPage.settings.thresholds.sports.Run',
  Swim: 'connectPage.settings.thresholds.sports.Swim',
};

/** The unit each figure is shown in, kept out of its label. */
const FIGURE_UNITS: Readonly<Partial<Record<ThresholdField, string>>> = {
  ftp: 'W',
  thresholdHr: 'bpm',
  maxHr: 'bpm',
  restingHr: 'bpm',
};

/** The figures the table lists: the fitness and fatigue days are read by the phone and not shown here. */
export function listedFigures(figures: readonly Figure[]): Figure[] {
  return figures.filter((f) => f.field !== 'fitnessDays' && f.field !== 'fatigueDays');
}

export type UnitSystem = 'metric' | 'imperial';

const KG_PER_POUND = 0.45359237;

/** A stored weight in kilograms as the unit system shows it: pounds to a tenth for imperial. */
const weightInUnits = (kilograms: number, units: UnitSystem) =>
  units === 'imperial' ? Math.round((kilograms / KG_PER_POUND) * 10) / 10 : kilograms;

/**
 * The unit a figure's cell is captioned with: a pace per kilometre or mile, or
 * per 100 m or 100 yd for a swim, by the page's units; a weight in pounds or
 * kilograms; any other figure's unit.
 */
export function thresholdUnit(
  field: ThresholdField,
  sport: string,
  units: UnitSystem
): string | undefined {
  if (field === 'weightKg') return units === 'imperial' ? 'lb' : 'kg';
  if (field !== 'thresholdPace') return FIGURE_UNITS[field];
  const isMetric = units === 'metric';
  return isSwim(sport) ? swimPaceUnitLabel(isMetric) : paceUnitLabel(isMetric);
}

/** What a figure's cell shows: a pace as minutes and seconds, any other figure as its number, empty when unset. */
export function thresholdText(figure: Figure, sport: string, units: UnitSystem): string {
  if (figure.value === null) return '';
  if (figure.field === 'thresholdPace')
    return formatPaceText(figure.value, units === 'metric', isSwim(sport));
  if (figure.field === 'weightKg') return String(weightInUnits(figure.value, units));
  return String(figure.value);
}

/** One source's value of a figure, as text, with the source that gives it. */
export type Reading = { text: string; source: ThresholdSource };

/**
 * Every value the sources give for a figure: the one in force first, then each
 * other source in the order the phone listed them.
 * Empty when no source gives one.
 */
export function thresholdReadings(figure: Figure, sport: string, units: UnitSystem): Reading[] {
  const reading = (value: number, source: ThresholdSource): Reading => ({
    text: thresholdText({ ...figure, value }, sport, units),
    source,
  });
  return [
    ...(figure.value !== null && figure.source !== null
      ? [reading(figure.value, figure.source)]
      : []),
    ...figure.others.map((other) => reading(other.value, other.source)),
  ];
}

export type ZoneSource = ThresholdsData['sports'][number]['powerZoneSource'];

/** The page's words for where a list of zone edges came from. */
export const ZONE_SOURCE_KEYS: Readonly<Record<ZoneSource, ParseKeys>> = {
  sportSettings: 'connectPage.settings.thresholds.source.sportSettings',
  default: 'connectPage.settings.thresholds.source.default',
};
