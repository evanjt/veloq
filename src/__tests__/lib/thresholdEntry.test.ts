import {
  fromThresholdDisplay,
  readThresholdEntry,
  toThresholdDisplay,
} from '@/features/settings/lib/thresholdEntry';

/**
 * Scenario: the athlete types a threshold figure and leaves the field.
 *
 * Expected behaviour: a positive number is set, an empty field clears only a
 * figure the athlete set, and anything else is refused before the engine sees it.
 */
describe('readThresholdEntry', () => {
  it('sets a positive number, with a comma or a point as the separator', () => {
    expect(readThresholdEntry('250', null)).toEqual({ kind: 'set', value: 250 });
    expect(readThresholdEntry('62,5', null)).toEqual({ kind: 'set', value: 62.5 });
  });

  it('clears an empty field only when the athlete had set a figure', () => {
    expect(readThresholdEntry('  ', 250)).toEqual({ kind: 'clear' });
    expect(readThresholdEntry('', null)).toEqual({ kind: 'unchanged' });
  });

  it('refuses zero, a negative figure and text', () => {
    for (const bad of ['0', '-3', 'abc', '12 watts', '1.2.3']) {
      expect(readThresholdEntry(bad, 250)).toEqual({ kind: 'invalid' });
    }
  });

  it('changes nothing when the figure is the one already set', () => {
    expect(readThresholdEntry('250', 250)).toEqual({ kind: 'unchanged' });
  });
});

describe('threshold weight units', () => {
  it('shows a stored 72.5 kg as 159.8 lbs to an imperial athlete', () => {
    expect(toThresholdDisplay(true, 72.5, false)).toBeCloseTo(159.8, 1);
  });

  it('stores 160 lbs typed by an imperial athlete as about 72.57 kg', () => {
    expect(fromThresholdDisplay(true, 160, false)).toBeCloseTo(72.57, 2);
  });

  it('leaves a metric athlete and the non-weight fields unchanged', () => {
    expect(toThresholdDisplay(true, 72.5, true)).toBe(72.5);
    expect(fromThresholdDisplay(true, 72.5, true)).toBe(72.5);
    expect(toThresholdDisplay(false, 250, false)).toBe(250);
    expect(fromThresholdDisplay(false, 250, false)).toBe(250);
  });
});
