/**
 * Whether an athlete's profile photo can be drawn.
 *
 * The engine keeps a picture address only when it is https, so the address is
 * not checked here. What makes it undrawable is an empty value or a load that
 * has already failed. A stored string stays truthy after the image 404s or
 * after the network goes, so a bare `profileUrl ? <Image/> : <Icon/>` renders
 * an empty circle rather than the account icon it has a branch for.
 */
export function canDrawProfilePhoto(profileUrl: unknown, loadFailed: boolean): boolean {
  if (loadFailed) return false;
  return typeof profileUrl === 'string' && profileUrl.length > 0;
}
