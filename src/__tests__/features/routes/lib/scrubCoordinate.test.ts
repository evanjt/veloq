/**
 * Scenario: the ahead or behind chart scrubs a distance along the section, and the map draws a
 * marker where that attempt was at that distance.
 *
 * Expected behaviour: the distance is placed along the trace by its share of the section length,
 * clamped to the trace's ends, and there is no marker without a trace or a length.
 */
import { scrubCoordinate } from '@/features/routes/lib/scrubCoordinate';

// Three points a degree of latitude apart on one meridian, so the legs are equal.
const LAP = [
  { lat: 0, lng: 10 },
  { lat: 1, lng: 10 },
  { lat: 2, lng: 10 },
];

describe('scrubCoordinate', () => {
  it('clamps a distance past the end to the last point and one before the start to the first', () => {
    expect(scrubCoordinate(LAP, 5000, 1000)).toEqual({ lat: 2, lng: 10 });
    expect(scrubCoordinate(LAP, -20, 1000)).toEqual({ lat: 0, lng: 10 });
  });

  it('gives nothing without a trace, a length, or a finite distance', () => {
    expect(scrubCoordinate([], 10, 1000)).toBeNull();
    expect(scrubCoordinate(LAP, 10, 0)).toBeNull();
    expect(scrubCoordinate(LAP, Number.NaN, 1000)).toBeNull();
  });
});
