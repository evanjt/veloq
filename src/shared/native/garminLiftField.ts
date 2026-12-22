/**
 * Garmin's id for the lift data field built from `watch/garmin`, as its manifest declares it.
 * `startWatchLink` takes it to reach the field on the watch.
 */
export const LIFT_FIELD_APP_ID = '54b9abf4-76e6-4fdd-a19b-07e58a49266d';

/**
 * Garmin's id for the sets-ahead data field built from `watch/garmin/list`. The link sends it every
 * message it sends the lift field and never listens to it.
 */
export const SETS_FIELD_APP_ID = '5b319509-b139-4a48-b6ce-6eceb72fe337';
