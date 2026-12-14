/**
 * Which scopes an automatic backup carries beside the metadata record.
 *
 * Wellness travels only when the athlete chose it, and the engine stages the
 * wellness object only when told so. No setting holds the choice yet, so
 * nothing chooses it and no run stages the object.
 */
export function wellnessScopeChosen(): boolean {
  return false;
}
