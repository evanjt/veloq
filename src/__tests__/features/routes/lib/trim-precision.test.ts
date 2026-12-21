/**
 * Expected behaviour: the ladder is symmetric about the track and its
 * boundaries belong to the coarser level. A finger resting on a threshold
 * changes level once and leaves it only after coming back by a margin, and the
 * crossing haptic is held to a floor between fires.
 */
import { precisionLevel, type PrecisionLevel } from '@/features/routes/lib/trimPrecision';

function fold(dys: number[], start: PrecisionLevel = 'normal') {
  const levels: PrecisionLevel[] = [];
  let level = start;
  let changes = 0;
  for (const dy of dys) {
    const next = precisionLevel(dy, level);
    if (next !== level) changes += 1;
    level = next;
    levels.push(level);
  }
  return { levels, changes };
}

describe('hysteresis', () => {
  it('changes level once for a finger wobbling on the first threshold', () => {
    const { levels, changes } = fold([19, 21, 19, 21, 19]);
    expect(changes).toBe(1);
    expect(levels).toEqual(['normal', 'precision', 'precision', 'precision', 'precision']);
  });
});
