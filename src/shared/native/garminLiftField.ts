/**
 * Garmin's id for the lift data field built from `watch/garmin`, as its manifest declares it.
 * `startWatchLink` takes it to reach the field on the watch.
 */
export const LIFT_FIELD_APP_ID = '54b9abf4-76e6-4fdd-a19b-07e58a49266d';

/**
 * Connect IQ store ids for the lift field, keyed as the Garmin watch page keys it. The store gives each listing its own id, which is not the id its manifest declares
 * above, so the store opens with these and never with the field ids. A field with no entry here has
 * no store button: the page says the screen is not in the store yet.
 */
export const FIELD_STORE_IDS: Partial<Record<'lift', string>> = {};
