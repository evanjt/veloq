const POINTS = [
  'N',
  'NNE',
  'NE',
  'ENE',
  'E',
  'ESE',
  'SE',
  'SSE',
  'S',
  'SSW',
  'SW',
  'WSW',
  'W',
  'WNW',
  'NW',
  'NNW',
] as const;

/**
 * The compass point, of sixteen, a bearing in degrees falls in. Each point
 * covers 22.5 degrees centred on itself, so north is 348.75 up to 11.25, and a
 * bearing wraps at 360. Null for a bearing that is missing or not a number.
 */
export function compassPoint(degrees: number | undefined | null): string | null {
  if (degrees == null || !Number.isFinite(degrees)) return null;
  const wrapped = ((degrees % 360) + 360) % 360;
  return POINTS[Math.floor((wrapped + 11.25) / 22.5) % 16] ?? null;
}
