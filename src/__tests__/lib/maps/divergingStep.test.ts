import {
  DIVERGING_BANDS,
  type DivergingKind,
  divergingStep,
} from '@/features/maps/lib/divergingStep';
import { divergingKeyScale } from '@/features/maps/lib/divergingKeyLabels';

const KINDS: DivergingKind[] = ['grade', 'pace'];

/**
 * Scenario: the map key draws the seven-step diverging banding as one stepped
 * scale, with a tick at each edge between two bands.
 */

describe('divergingKeyScale', () => {
  vaultIt('ticks a grade at its six signed band edges', () => {
    const ticks = divergingKeyScale('grade');
    expect(ticks.map((tick) => tick.label)).toEqual(['-10', '-5', '-2', '+2', '+5', '+10']);
    expect(ticks.map((tick) => tick.at)).toEqual([1, 2, 3, 4, 5, 6].map((k) => k / 7));
  });

  vaultIt('ticks ahead or behind at its edges as sizes, since the ends name the side', () => {
    const ticks = divergingKeyScale('pace');
    expect(ticks.map((tick) => tick.label)).toEqual(['6', '3', '1', '1', '3', '6']);
    expect(ticks.map((tick) => tick.at)).toEqual([1, 2, 3, 4, 5, 6].map((k) => k / 7));
  });

  it.each(KINDS)('puts every %s tick on the edge two adjacent bands share', (kind) => {
    const bands = DIVERGING_BANDS[kind];
    const ticks = divergingKeyScale(kind);
    expect(ticks).toHaveLength(bands.length - 1);
    ticks.forEach((tick, i) => {
      const edge = bands[i]!.to;
      expect(bands[i + 1]!.from).toBe(edge);
      expect(Number.isFinite(edge)).toBe(true);
      expect(tick.edge).toBe(edge);
      expect(tick.at).toBeCloseTo((i + 1) / bands.length);
    });
  });
});

/**
 * Scenario: grade and ahead-or-behind share one seven-step ramp on the map line,
 * banded by fixed thresholds, so a colour always means one band whatever line
 * it is drawn on.
 */

describe('divergingStep', () => {
  it('bands a grade by its fixed thresholds', () => {
    expect(divergingStep(-2.5, 'grade')).toBe('cool-1');
    expect(divergingStep(-1.9, 'grade')).toBe('mid');
    expect(divergingStep(0, 'grade')).toBe('mid');
    expect(divergingStep(2, 'grade')).toBe('mid');
    expect(divergingStep(-2, 'grade')).toBe('mid');
    expect(divergingStep(5, 'grade')).toBe('warm-1');
    expect(divergingStep(-5, 'grade')).toBe('cool-1');
    expect(divergingStep(5.1, 'grade')).toBe('warm-2');
    expect(divergingStep(-10, 'grade')).toBe('cool-2');
    expect(divergingStep(10.5, 'grade')).toBe('warm-3');
    expect(divergingStep(-30, 'grade')).toBe('cool-3');
  });

  it('bands a lap slower than the reference warm and faster cool', () => {
    expect(divergingStep(0.9, 'pace')).toBe('mid');
    expect(divergingStep(1, 'pace')).toBe('mid');
    expect(divergingStep(1.1, 'pace')).toBe('warm-1');
    expect(divergingStep(-1.1, 'pace')).toBe('cool-1');
    expect(divergingStep(3, 'pace')).toBe('warm-1');
    expect(divergingStep(-4, 'pace')).toBe('cool-2');
    expect(divergingStep(6, 'pace')).toBe('warm-2');
    expect(divergingStep(6.5, 'pace')).toBe('warm-3');
    expect(divergingStep(-12, 'pace')).toBe('cool-3');
  });

  it('gives no step to a value that is not a number', () => {
    expect(divergingStep(NaN, 'grade')).toBeNull();
    expect(divergingStep(Infinity, 'pace')).toBeNull();
  });

  it.each(['grade', 'pace'] as const)(
    'lists seven %s bands end to end, each holding the values it bands',
    (kind) => {
      const bands = DIVERGING_BANDS[kind];
      expect(bands.map((band) => band.step)).toEqual([
        'cool-3',
        'cool-2',
        'cool-1',
        'mid',
        'warm-1',
        'warm-2',
        'warm-3',
      ]);
      expect(bands[0]!.from).toBe(-Infinity);
      expect(bands[6]!.to).toBe(Infinity);
      bands.slice(1).forEach((band, i) => expect(band.from).toBe(bands[i]!.to));
      for (const band of bands) {
        const inside = Number.isFinite(band.from)
          ? Number.isFinite(band.to)
            ? (band.from + band.to) / 2
            : band.from + 1
          : band.to - 1;
        expect(divergingStep(inside, kind)).toBe(band.step);
      }
    }
  );
});
