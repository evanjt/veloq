/**
 * Whether the Health Connect source is offered in this build.
 *
 * `true` while the build declares the Health Connect read permissions in
 * `app.json` and links the client library into Android: Android refuses a
 * read the manifest does not declare. The sources screen lists the source to
 * add, and the pull reads a connected row, only when this is `true`.
 */
export const HEALTH_CONNECT_AVAILABLE = true;
