import { SPORT_FAMILY_ORDER } from '@/shared/activity/sportCategories';

/**
 * The order of the map tab's sport cells.
 *
 * The families the library holds keep the one fixed order the engine declares them in, so a
 * period change that moves the counts, or choosing a sport, never moves a cell. A chosen sport
 * the library no longer holds keeps its cell at a count of zero, so the filter it applies stays
 * in view and can be cleared; it takes its place in the same order.
 */
export function sportFamilyRowOrder<K extends string>(
  categories: readonly { category: K; count: number }[],
  chosen: readonly K[]
): { category: K; count: number }[] {
  const counts = new Map<string, number>(
    categories.map(({ category, count }) => [category, count])
  );
  for (const category of chosen) if (!counts.has(category)) counts.set(category, 0);
  const rank = (category: string) => {
    const at = (SPORT_FAMILY_ORDER as readonly string[]).indexOf(category);
    return at < 0 ? SPORT_FAMILY_ORDER.length : at;
  };
  return [...counts]
    .sort(([a], [b]) => rank(a) - rank(b))
    .map(([category, count]) => ({ category: category as K, count }));
}
