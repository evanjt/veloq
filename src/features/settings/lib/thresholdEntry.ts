import type { TFunction } from 'i18next';
import { FfiThresholdField, FfiThresholdSource, type FfiThresholdFigure } from 'veloqrs';
import { paceUnitLabel, swimPaceUnitLabel } from '@/shared/format/format';
import { parseDecimalInput } from '@/shared/format/decimalInput';
import { formatPaceText } from '@/shared/format/thresholdPace';
import { displayWeightValue, weightFromDisplay, weightSymbol } from '@/shared/format/weight';

/** What a threshold field holds once the athlete leaves it. */
type ThresholdEntry =
  { kind: 'unchanged' } | { kind: 'clear' } | { kind: 'set'; value: number } | { kind: 'invalid' };

/**
 * Reads a threshold field the athlete has finished with. An empty field clears
 * the athlete's own figure when there is one and otherwise changes nothing. Text
 * that is not a positive number is invalid, and a figure equal to the one the
 * athlete already set changes nothing.
 */
export function readThresholdEntry(text: string, athleteValue: number | null): ThresholdEntry {
  if (text.trim() === '') return athleteValue === null ? { kind: 'unchanged' } : { kind: 'clear' };
  const value = parseDecimalInput(text);
  if (value === null || value <= 0) return { kind: 'invalid' };
  return value === athleteValue ? { kind: 'unchanged' } : { kind: 'set', value };
}

/** The figure as the athlete's unit shows it: weight converts from kilograms, the rest passes through. */
export function toThresholdDisplay(isWeight: boolean, value: number, isMetric: boolean): number {
  return isWeight ? displayWeightValue(value, isMetric) : value;
}

/** The inverse of {@link toThresholdDisplay}: what the athlete typed, back in the stored unit. */
export function fromThresholdDisplay(isWeight: boolean, value: number, isMetric: boolean): number {
  return isWeight ? weightFromDisplay(value, isMetric) : value;
}

/**
 * The unit a threshold field is entered in, the symbol every value of that kind
 * prints with. A swim's pace is per 100 m or 100 yd.
 */
export function fieldUnit(
  t: TFunction,
  field: FfiThresholdField,
  isMetric: boolean,
  swim = false
): string {
  switch (field) {
    case FfiThresholdField.Ftp:
      return t('units.watts');
    case FfiThresholdField.WeightKg:
      return weightSymbol(isMetric);
    case FfiThresholdField.ThresholdPace:
      return swim ? swimPaceUnitLabel(isMetric) : paceUnitLabel(isMetric);
    default:
      return t('units.bpm');
  }
}

/** Where a figure came from, in the words the screen shows beside it. */
function sourceHint(t: TFunction, source: FfiThresholdSource): string {
  switch (source) {
    case FfiThresholdSource.Athlete:
      return t('thresholds.source.athlete');
    case FfiThresholdSource.SportSettings:
      return t('thresholds.source.sportSettings');
    case FfiThresholdSource.Profile:
      return t('thresholds.source.profile');
    case FfiThresholdSource.Garmin:
      return t('thresholds.profileSource.garmin');
    case FfiThresholdSource.Phone:
      return t('thresholds.profileSource.phone');
    case FfiThresholdSource.HealthConnect:
      return t('thresholds.profileSource.healthConnect');
    case FfiThresholdSource.AppleHealth:
      return t('thresholds.profileSource.appleHealth');
    case FfiThresholdSource.Wellness:
      return t('thresholds.profileSource.wellness');
    case FfiThresholdSource.Estimate:
      return t('thresholds.profileSource.estimate');
    default:
      return t('thresholds.source.file');
  }
}

/**
 * A stored figure in the athlete's unit: weight converts from kilograms and rounds
 * to a tenth, and the rest pass through. A pace is not handled here, it is a speed.
 */
export function figureInUnit(field: FfiThresholdField, value: number, isMetric: boolean): number {
  const isWeight = field === FfiThresholdField.WeightKg;
  const display = toThresholdDisplay(isWeight, value, isMetric);
  return isWeight ? Math.round(display * 10) / 10 : display;
}

/**
 * The hint under a threshold field whose figure the athlete has not typed in. An
 * inherited figure shows its value, unit and source, because the field is empty
 * for it and the number would otherwise show nowhere. The athlete's own figure
 * shows the day it holds from, since its value is already in the field. A figure
 * with no value is not set.
 */
export function figureHint(
  t: TFunction,
  figure: FfiThresholdFigure,
  isMetric: boolean,
  swim = false
): string {
  if (figure.value == null || figure.source == null) return t('thresholds.notSet');
  if (figure.source === FfiThresholdSource.Athlete) {
    return figure.effectiveFrom
      ? t('thresholds.source.athleteFrom', { day: figure.effectiveFrom })
      : t('thresholds.source.athlete');
  }
  const value =
    figure.field === FfiThresholdField.ThresholdPace
      ? formatPaceText(figure.value, isMetric, swim)
      : String(figureInUnit(figure.field, figure.value, isMetric));
  return t('thresholds.inForce', {
    value,
    unit: fieldUnit(t, figure.field, isMetric, swim),
    source: sourceHint(t, figure.source),
  });
}
