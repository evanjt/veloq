import type { ParseKeys } from 'i18next';
import { FfiWeightUnit } from 'veloqrs';

import { spacing } from '@/theme';

/** The columns of a set line, left to right. */
export type StrengthSetColumnKey = 'set' | 'weight' | 'value' | 'done';

export interface StrengthSetColumn {
  key: StrengthSetColumnKey;
  /** The heading's i18n key. */
  labelKey: ParseKeys;
  /** The column's width, dp. */
  width: number;
}

/** The weight column: wide enough for "100.5 kg" at the dense text cap. */
const WEIGHT_WIDTH = 120;
/** The reps or time column: wide enough for "1:30" at the dense text cap. */
const VALUE_WIDTH = 96;
/** The tick's column: the 40 dp round tick and the gap to the edge. */
const DONE_WIDTH = 56;

/** The gap between two columns. */
export const STRENGTH_SET_GAP = spacing.sm;

/** The height of a set line, which is also the set chip's column. */
export const STRENGTH_SET_HEIGHT = 48;

/** The height of the heading line over the columns. */
export const STRENGTH_HEADING_HEIGHT = 20;

/**
 * The columns of a set line and their headings. The grid is the same for every lift: only the
 * heading of the weight and value columns changes, with the unit and with a hold being timed.
 */
export function strengthSetColumns({
  timed,
  unit,
}: {
  timed: boolean;
  unit: FfiWeightUnit;
}): StrengthSetColumn[] {
  return [
    { key: 'set', labelKey: 'strength.recorder.columnSet', width: STRENGTH_SET_HEIGHT },
    {
      key: 'weight',
      labelKey:
        unit === FfiWeightUnit.Pound
          ? 'strength.recorder.columnWeightLb'
          : 'strength.recorder.columnWeightKg',
      width: WEIGHT_WIDTH,
    },
    {
      key: 'value',
      labelKey: timed ? 'strength.recorder.setFieldTime' : 'strength.recorder.setFieldReps',
      width: VALUE_WIDTH,
    },
    { key: 'done', labelKey: 'strength.recorder.columnDone', width: DONE_WIDTH },
  ];
}

/** A hold's seconds as m:ss. */
export function holdClock(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}
