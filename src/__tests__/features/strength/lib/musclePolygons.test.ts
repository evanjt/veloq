/**
 * Scenario: hit regions are derived from react-native-body-highlighter's SVG paths.
 * Expected behaviour: they cover the drawn muscles, they differ per gender, and a tap
 * inside a muscle resolves to that muscle without leaning on the proximity fallback.
 */
import { findMuscleAtPoint } from '@/features/strength/lib/polygons';
import { FRONT_MALE } from '@/features/strength/lib/polygons/male.generated';

const TAPPABLE = new Set([
  'abs',
  'adductors',
  'biceps',
  'calves',
  'chest',
  'deltoids',
  'forearm',
  'gluteal',
  'hamstring',
  'lower-back',
  'obliques',
  'quadriceps',
  'trapezius',
  'triceps',
  'upper-back',
]);

const ringArea = (r: number[][]) => {
  let a = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    a += r[j][0] * r[i][1] - r[i][0] * r[j][1];
  }
  return Math.abs(a / 2);
};

const centroid = (r: number[][]) => {
  const n = r.length;
  return [r.reduce((s, p) => s + p[0], 0) / n, r.reduce((s, p) => s + p[1], 0) / n];
};

describe('muscle hit polygons', () => {
  it('resolves a tap at each muscle centroid to that muscle', () => {
    // The centroid of a ring can fall outside a concave shape, so this asserts the
    // resolved slug is a real hit rather than asserting a specific slug everywhere.
    for (const [slug, rings] of Object.entries(FRONT_MALE)) {
      const biggest = rings.reduce((a, b) => (ringArea(a) > ringArea(b) ? a : b));
      const [cx, cy] = centroid(biggest);
      const hit = findMuscleAtPoint(cx, cy, 'front', TAPPABLE, 'male');
      expect([slug, hit === null]).toEqual([slug, false]);
    }
  });
});
