/**
 * Scenario: a recording's altitude arrives one fix at a time, and the live
 * tile asks for its gain and loss after each.
 *
 * Expected behaviour: a 3-point mean held to a 3 m margin, the engine's rule,
 * with every prefix of a recording reading what the whole rule gives it.
 */
import {
  addAltitude,
  EMPTY_ELEVATION_TRACK,
  elevationChange,
} from '@/features/recording/lib/elevationChange';

/** The track after every reading of `altitude`, one at a time. */
function tracked(altitude: readonly (number | null | undefined)[]) {
  return elevationChange(altitude.reduce(addAltitude, EMPTY_ELEVATION_TRACK));
}

describe('elevationChange', () => {
  it.each([
    ['nothing', [], 0, 0],
    ['one reading', [100], 0, 0],
    ['two readings, which share one mean', [100, 140], 0, 0],
    ['a rise of exactly the margin', [100, 103, 106], 3, 0],
    ['a rise just under it', [100, 102.9, 105.8], 0, 0],
    ['a fall of exactly the margin', [106, 103, 100], 0, 3],
    ['sea level as a reading', [0, 4, 8], 4, 0],
    ['jitter under the margin', [100, 102, 100, 102, 100, 102], 0, 0],
  ])('reads %s', (_name, altitude, gain, loss) => {
    const totals = tracked(altitude);
    expect(totals.gain).toBeCloseTo(gain, 9);
    expect(totals.loss).toBeCloseTo(loss, 9);
  });

  vaultIt('skips a missing reading without resetting the level', () => {
    expect(tracked([100, NaN, 104, null, undefined, 108])).toEqual(tracked([100, 104, 108]));
    expect(tracked([100, 104, 108]).gain).toBe(4);
  });
});

describe('addAltitude', () => {
  /**
   * The newest reading's mean is not final until the next arrives, so a
   * prefix can read more gain than the longer one after it, as the engine's
   * rule gives each prefix on its own.
   */
  it('reads at every reading what the whole rule gives the readings so far', () => {
    const altitude = [100, 97, NaN, 104, 108, 103, 99, 99, 112, 0, 6, 6, 9];
    const expected: [number, number][] = [
      [0, 0],
      [0, 0],
      [0, 0],
      [0, 0],
      [7.5, 0],
      [4.5, 0],
      [4.5, 0],
      [4.5, 4],
      [4.5, 0],
      [4.5, 47],
      [4.5, 100],
      [4.5, 99],
      [7.5, 99],
    ];
    let track = EMPTY_ELEVATION_TRACK;
    altitude.forEach((reading, i) => {
      track = addAltitude(track, reading);
      const { gain, loss } = elevationChange(track);
      expect(gain).toBeCloseTo(expected[i][0], 9);
      expect(loss).toBeCloseTo(expected[i][1], 9);
    });
  });

  it('leaves the track it was given as it was', () => {
    const once = addAltitude(addAltitude(EMPTY_ELEVATION_TRACK, 100), 104);
    const before = { ...once };
    addAltitude(once, 120);
    expect(once).toEqual(before);
    expect(addAltitude(once, NaN)).toBe(once);
  });
});
