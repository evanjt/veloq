/**
 * Whether the Apple Health source is offered in this build.
 *
 * `false` holds the source back: the sources screen does not list it to add or
 * switch its wellness read on, and the read that runs when the library opens and
 * when the athlete pulls does nothing. A source already connected is kept, and
 * nothing is read from it while this is `false`. While this is `true` the build
 * carries the HealthKit capability, the VeloqHealth module and the read purpose
 * string, and the three move together.
 */
export const APPLE_HEALTH_AVAILABLE = true;
