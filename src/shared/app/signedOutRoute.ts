/**
 * Whether the root layout sends a signed-out athlete to the login screen from
 * the route they are on. The login screen is already the place to be, and the
 * Health Connect data-use page stays open signed out: its link is read by
 * the store reviewer and by an athlete before they sign in.
 */
export function signedOutRouteNeedsLogin(routeParts: readonly string[]): boolean {
  if (routeParts.includes('login')) return false;
  if (routeParts[0] === 'health-data') return false;
  return true;
}
