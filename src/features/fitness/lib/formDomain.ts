/** The widest the form axis opens for data inside it: the bottom of the high-risk zone, the top of the transition zone. */
const FLOOR = -35;
const CEILING = 30;
/** Form points of room the data keeps above and below, and the step the ends land on. */
const MARGIN = 10;
const STEP = 10;
const EMPTY: [number, number] = [-30, 30];

/**
 * The form axis fitted to its data: a margin either side, ends on multiples of ten, never wider
 * than -35 to +30 unless the data is, never cutting a value, and always holding zero.
 */
export function formDomain(values: readonly number[]): [number, number] {
  const finite = values.filter(Number.isFinite);
  if (finite.length === 0) return [...EMPTY];
  const min = Math.min(...finite);
  const max = Math.max(...finite);
  const low = Math.min(Math.max(min - MARGIN, FLOOR), min, 0);
  const high = Math.max(Math.min(max + MARGIN, CEILING), max, 0);
  return [Math.floor(low / STEP) * STEP, Math.ceil(high / STEP) * STEP];
}
