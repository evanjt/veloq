/**
 * Whether the Health Connect source is offered in this build.
 *
 * `false` while the build does not declare the Health Connect read permissions:
 * Android refuses the request without them, so the source cannot be connected,
 * and a source already connected by a build that declared them is not read. The
 * sources screen lists the source to add, and the pull reads a connected row,
 * only when this is `true`.
 */
export const HEALTH_CONNECT_AVAILABLE = false;
