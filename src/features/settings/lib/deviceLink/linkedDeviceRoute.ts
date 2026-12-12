import type { TFunction } from 'i18next';
import type { FfiLinkedConnection } from 'veloqrs';

/** The separator between the route and the address. */
const SEPARATOR = ' · ';

/**
 * How a device's last connection reached the phone and the address it came from, shared by the
 * list and the device screen. The route is the engine's word for the connection; a connection
 * kept before the route was gives the address alone, and a device that never connected gives
 * nothing.
 */
export function linkedDeviceRoute(
  last: Pick<FfiLinkedConnection, 'route' | 'remoteAddress'> | undefined,
  t: TFunction
): string | null {
  if (!last) return null;
  return [routeLabel(last.route, t), last.remoteAddress].filter(Boolean).join(SEPARATOR);
}

/** The engine's route word in words, none for a word it does not know. */
function routeLabel(route: string | undefined, t: TFunction): string | null {
  switch (route) {
    case 'direct':
      return t('remoteLink.routeDirect');
    case 'relay':
      return t('remoteLink.routeRelay');
    default:
      return null;
  }
}
