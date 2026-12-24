import type { TFunction } from 'i18next';
import { FfiThresholdField } from 'veloqrs';
import { paceUnitLabel, swimPaceUnitLabel } from '@/shared/format/format';
import { displayWeightValue, weightSymbol } from '@/shared/format/weight';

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

/**
 * A stored figure in the athlete's unit: weight converts from kilograms and rounds
 * to a tenth, and the rest pass through. A pace is not handled here, it is a speed.
 */
export function figureInUnit(field: FfiThresholdField, value: number, isMetric: boolean): number {
  const isWeight = field === FfiThresholdField.WeightKg;
  const display = isWeight ? displayWeightValue(value, isMetric) : value;
  return isWeight ? Math.round(display * 10) / 10 : display;
}
