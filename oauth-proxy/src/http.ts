/** The answers the sign-in, device and webhook routes share. */

/**
 * The window a route's limit counts over, for `Retry-After`. The budget itself
 * is the `period` and `limit` of the route's binding in `wrangler.toml`, which
 * is 60 seconds there too.
 */
export const RATE_LIMIT_WINDOW_SECONDS = 60;

/** Helper to create JSON responses */
export function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}
