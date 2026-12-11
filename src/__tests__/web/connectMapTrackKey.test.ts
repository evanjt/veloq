/**
 * Scenario: the activity map colours the track by grade, speed, power or heart rate.
 *
 * Expected behaviour: the key lists every band the line can take, in the line's own colours, with
 * the values that bound each; a zone ladder lists its zones with their upper edges and the open
 * top zone without one; no stream to colour by has no key.
 */

import { trackKey, type TrackColour } from '../../../web/connect/map/activityLayers';
import { mapPalette, zoneColour } from '../../../web/connect/theme';

const series = [1, 2, 3];

describe('the key of a coloured track', () => {
  vaultIt(
    'lists the seven grade bands cool to warm in the base map colours, with their edges',
    () => {
      const key = trackKey({ stream: 'grade', values: series, distance: series }, 'light');
      expect(key.items).toHaveLength(7);
      expect(key.items.map((item) => item.colour)).toEqual(
        ['cool-3', 'cool-2', 'cool-1', 'mid', 'warm-1', 'warm-2', 'warm-3'].map(
          (step) => (mapPalette('light').div as Record<string, string>)[step]
        )
      );
      expect(key.items[0]?.label).toBe('< −10');
      expect(key.items[3]?.label).toBe('−2…2');
      expect(key.items[6]?.label).toBe('> 10');
      expect(key.unit).toBe('%');
    }
  );

  it('bands speed against the ride’s mean in percent, faster on the cool side', () => {
    const key = trackKey({ stream: 'speed', values: series, distance: series }, 'light');
    expect(key.items).toHaveLength(7);
    expect(key.items[0]?.label).toBe('< −6');
    expect(key.unit).toBe('%');
  });

  it('lists the zones of a ladder with their upper edges, the open top zone without one', () => {
    const colour: TrackColour = {
      stream: 'power',
      values: series,
      distance: series,
      zones: [
        { zone: 1, upper: 150 },
        { zone: 2, upper: 220 },
        { zone: 3, upper: null },
      ],
    };
    const key = trackKey(colour, 'light');
    expect(key.items.map((item) => item.label)).toEqual(['Z1 ≤ 150', 'Z2 ≤ 220', 'Z3']);
    expect(key.items[1]?.colour).toBe(zoneColour(2, false));
    expect(key.unit).toBe('W');
    expect(trackKey({ ...colour, stream: 'heartrate' }, 'light').unit).toBe('bpm');
  });

  vaultIt('has no items for a zone stream with no ladder', () => {
    expect(
      trackKey({ stream: 'heartrate', values: series, distance: series }, 'light').items
    ).toEqual([]);
  });
});
