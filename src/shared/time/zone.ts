/**
 * The one owner of the JavaScript runtime's cached zone offset.
 *
 * Hermes reads the zone once and serves every `Date` getter from that cache for days, so a
 * phone that crosses a zone while the app stays in memory keeps writing today and a new
 * activity's local start in the old zone. The engine module installs a host function that
 * clears the cache; this is the only place that calls it.
 */

const HOST_FUNCTION = '__veloqResetTimezoneCache';

/**
 * Makes the runtime read the device zone again. Does nothing where the host function is not
 * installed: Jest, the connect page, or a runtime that is not Hermes.
 */
export function resetTimezoneCache(): void {
  const reset = (globalThis as Record<string, unknown>)[HOST_FUNCTION];
  if (typeof reset === 'function') reset();
}
