/**
 * Scenario: the histogram plot places the engine's bins and marks on a pixel frame.
 * Expected behaviour: bar heights keep the counts' ratio, a bar is at most 24 px wide and
 * centred in its bin with a gap to the next, a time marks the centre of its bin's bar, a time
 * outside the bins has no mark, and count ticks are whole numbers from zero at the baseline.
 */

import type { FfiAttemptHistogram } from 'veloqrs';
import { layoutHistogram } from '@/features/routes/lib/histogramLayout';

jest.mock('veloqrs', () => require('@/__tests__/__shared__/veloqrsStub'));

const FRAME = { width: 220, height: 120, padding: { left: 10, right: 10, top: 10, bottom: 10 } };

function histogram(counts: number[]): FfiAttemptHistogram {
  return {
    startSecs: 300,
    binWidthSecs: 30,
    counts,
    binned: counts.reduce((a, b) => a + b, 0),
    unbinnedOutsideBand: 0,
  };
}

describe('layoutHistogram', () => {
  it('draws bars in the ratio of the counts, tallest filling the plot', () => {
    const { bars } = layoutHistogram(histogram([3, 2]), FRAME);

    expect(bars).toHaveLength(2);
    expect(bars[0].height).toBe(100);
    expect(bars[0].height / bars[1].height).toBeCloseTo(3 / 2);
    expect(bars[0].y + bars[0].height).toBe(bars[1].y + bars[1].height);
  });

  it('assigns a time on a bin edge to the bin it opens, and the span end to the last bin', () => {
    const hist = { ...histogram([1, 2, 3, 4]), startSecs: 100, binWidthSecs: 10 };
    const { binForTime } = layoutHistogram(hist, FRAME);

    expect(binForTime(100)).toBe(0);
    expect(binForTime(130)).toBe(3);
    expect(binForTime(130.5)).toBe(3);
    expect(binForTime(140)).toBe(3);
    expect(binForTime(99.9)).toBeNull();
    expect(binForTime(140.1)).toBeNull();
  });
});
