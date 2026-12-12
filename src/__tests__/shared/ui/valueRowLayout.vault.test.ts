import { sharedLabelWidth } from '@/shared/ui/valueRowLayout';

describe('sharedLabelWidth', () => {
  it('takes the widest label when it fits within 40 % of the row', () => {
    expect(sharedLabelWidth([40, 52, 110], 360)).toBe(110);
  });

  it('caps a label wider than 40 % of the row so it wraps', () => {
    expect(sharedLabelWidth([40, 200], 360)).toBe(144);
  });

  it('answers null before any label or the row has been measured', () => {
    expect(sharedLabelWidth([], 360)).toBeNull();
    expect(sharedLabelWidth([40], 0)).toBeNull();
  });
});
