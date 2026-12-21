import { isPositioned, projectRouteToBox } from '@/shared/geo/routePreview';

describe('projectRouteToBox', () => {
  const coords = [
    { latitude: 46.5, longitude: 6.6 },
    { latitude: 46.52, longitude: 6.62 },
    { latitude: 46.51, longitude: 6.65 },
    { latitude: 46.5, longitude: 6.6 },
  ];

  it.each([
    ['empty', [], 300, 160],
    ['single point', [{ latitude: 1, longitude: 1 }], 300, 160],
    ['zero width', coords, 0, 160],
  ])('returns [] for %s', (_label, c, w, h) => {
    expect(projectRouteToBox(c as typeof coords, w as number, h as number)).toEqual([]);
  });

  it('projects a track longer than the spread argument limit', () => {
    const n = 200_000;
    const long = Array.from({ length: n }, (_, i) => ({
      latitude: 46.5 + i * 1e-6,
      longitude: 6.6 + Math.sin(i / 1000) * 0.01,
    }));
    const pts = projectRouteToBox(long, 48, 36, 2);
    expect(pts).toHaveLength(n);
    for (const p of [pts[0], pts[n >> 1], pts[n - 1]]) {
      expect(Number.isFinite(p.x)).toBe(true);
      expect(Number.isFinite(p.y)).toBe(true);
      expect(p.x).toBeGreaterThanOrEqual(2 - 0.001);
      expect(p.x).toBeLessThanOrEqual(46 + 0.001);
    }
  });
});

describe('isPositioned', () => {
  it.each([
    [46.5, 6.6, true],
    [-33.9, 151.2, true],
    [0, 6.6, true],
    [46.5, 0, true],
    [0, 0, false],
    [Number.NaN, 6.6, false],
    [46.5, Number.POSITIVE_INFINITY, false],
    [91, 6.6, false],
    [-91, 6.6, false],
    [46.5, 181, false],
    [46.5, -181, false],
  ])('reads (%p, %p) as positioned: %p', (latitude, longitude, expected) => {
    expect(isPositioned(latitude, longitude)).toBe(expected);
  });
});
