/**
 * Scenario: the delta chart colours time won and lost against its reference on
 * the style guide's diverging ramp.
 * Expected behaviour: seven equal bands over the plot's extent, cool for ahead
 * and warm for behind, the grey midpoint for level, in both themes.
 */

import { deltaBand } from '@/features/routes/lib/deltaColour';

const EXTENT = 7;

describe('deltaBand', () => {
  it('splits the extent into seven equal bands, ahead negative and behind positive', () => {
    expect(deltaBand(0, EXTENT)).toBe(0);
    expect(deltaBand(0.99, EXTENT)).toBe(0);
    expect(deltaBand(-0.99, EXTENT)).toBe(0);
    expect(deltaBand(-1, EXTENT)).toBe(-1);
    expect(deltaBand(2.9, EXTENT)).toBe(1);
    expect(deltaBand(3, EXTENT)).toBe(2);
    expect(deltaBand(-5, EXTENT)).toBe(-3);
    expect(deltaBand(7, EXTENT)).toBe(3);
  });
});
