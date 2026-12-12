import { sectionEditRange } from '@/features/routes/lib/sectionEditRange';

// Scenario: a section lying 10 km into a 30 km track.
// Expected behaviour: the range spans the whole track and marks the stored
// bounds inside it, whatever the distance to either end.
const STEP_DEG = 0.0009; // ~100 m per point
const track = Array.from({ length: 301 }, (_, i) => ({ lat: 46 + i * STEP_DEG, lng: 7 }));

describe('sectionEditRange', () => {
  it('covers the whole track with the stored bounds marked inside it', () => {
    const range = sectionEditRange(track, 100, 150);
    expect(range.points).toHaveLength(301);
    expect(range.startIndex).toBe(0);
    expect(range.endIndex).toBe(300);
    expect(range.storedStart).toBe(100);
    expect(range.storedEnd).toBe(150);
  });
});
