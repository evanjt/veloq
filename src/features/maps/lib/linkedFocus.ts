/**
 * The activity the map fits its camera to: the one a search chose, else the one a
 * `focus` link parameter named. An empty link value names none.
 */
export function resolveFocusActivityId(
  searched: string | undefined,
  linked: string | undefined
): string | undefined {
  return searched ?? (linked ? linked : undefined);
}
