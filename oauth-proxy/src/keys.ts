/**
 * The keys of the `OAUTH_STATES` and `DEVICE_TOKENS` namespaces.
 *
 * `OAUTH_STATES` holds three kinds of key and used to hold a fourth unprefixed:
 * the OAuth `state` went in under the raw client-supplied string, so a client
 * choosing its own state could name a `dedup:` key and read or overwrite it.
 * Every key is built here now, and every one of them says what it is. Rate
 * limits are not kept here: they are Rate Limiting bindings in `wrangler.toml`.
 */

/** CSRF state, minted by the app and handed back by intervals.icu. */
export function stateKey(state: string): string {
  return `state:${state}`;
}

/** The PKCE exchange code a callback parks intervals.icu's code under. */
export function exchangeKey(code: string): string {
  return `exchange:${code}`;
}

/**
 * One webhook event, so a re-delivery is not acted on twice. The timestamp
 * tells apart two events of one type that carry no activity, which a
 * re-delivery repeats.
 */
export function dedupeKey(
  athleteId: string | number,
  type: string,
  activityId: string | number | undefined,
  timestamp: string | undefined
): string {
  return `dedup:${athleteId}:${type}:${activityId ?? 'none'}:${timestamp ?? 'none'}`;
}

/** The device rows registered under one athlete, in the `DEVICE_TOKENS` namespace. */
export function athleteKey(athleteId: string | number): string {
  return `athlete:${athleteId}`;
}

/** The athlete a push token is registered to, in the `DEVICE_TOKENS` namespace. */
export function tokenOwnerKey(token: string): string {
  return `token:${token}`;
}

export const RECEIPT_PREFIX = 'receipt:';

/** A sent push waiting for its receipt, in the `DEVICE_TOKENS` namespace. */
export function receiptKey(ticketId: string): string {
  return `${RECEIPT_PREFIX}${ticketId}`;
}
