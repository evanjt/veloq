/**
 * Scenario: the columns of a set line for a timed lift, at the system text size and at double it.
 * Expected behaviour: the grid is the same for every lift and its hit areas never overlap, the
 * heading names the time and the unit,.
 */
import { PixelRatio } from 'react-native';
import { FfiWeightUnit } from 'veloqrs';

import {
  STRENGTH_SET_GAP,
  STRENGTH_SET_HEIGHT,
  strengthSetColumns,
} from '@/features/recording/lib/strengthSetColumns';
import { minTapTarget } from '@/theme';

describe.each([1, 2])('strengthSetColumns at a font scale of %s', (fontScale) => {
  beforeEach(() => {
    jest.spyOn(PixelRatio, 'getFontScale').mockReturnValue(fontScale);
  });
  afterEach(() => jest.restoreAllMocks());

  it('names the time and the unit and keeps the same widths for every lift', () => {
    const timed = strengthSetColumns({ timed: true, unit: FfiWeightUnit.Pound });
    const reps = strengthSetColumns({ timed: false, unit: FfiWeightUnit.Kilogram });

    expect(timed.map((c) => c.labelKey)).toEqual([
      'strength.recorder.columnSet',
      'strength.recorder.columnWeightLb',
      'strength.recorder.setFieldTime',
      'strength.recorder.columnDone',
    ]);
    expect(reps[2]!.labelKey).toBe('strength.recorder.setFieldReps');
    expect(timed.map((c) => c.width)).toEqual(reps.map((c) => c.width));
  });

  it('is 344 dp wide, with no two columns closer than the gap', () => {
    const columns = strengthSetColumns({ timed: true, unit: FfiWeightUnit.Kilogram });
    const total =
      columns.reduce((sum, c) => sum + c.width, 0) + STRENGTH_SET_GAP * (columns.length - 1);

    expect(total).toBe(344);
    expect(STRENGTH_SET_GAP).toBeGreaterThanOrEqual(8);
    expect(STRENGTH_SET_HEIGHT).toBeGreaterThanOrEqual(minTapTarget);
  });
});
