import type { TFunction } from 'i18next';
import { isLocalAddress, PATH_KEY, SET_UP_KEY } from '@/shared/link/linkPath';

/** The separator between the parts of a connection's line. */
const SEPARATOR = ' · ';

/** What a connection's line is read from: its route word, address and the engine's network word. */
type LinkedRoute = {
  route?: string | undefined;
  remoteAddress: string;
  thisNetwork?: boolean;
};

/**
 * How a device's last connection reached the phone and the address it came from, shared by the
 * list and the device screen. The line gives the path the connection runs over, then how it was
 * set up, then the address. The path is the engine's word for this network when the row holds
 * one, and otherwise the address decides. A connection kept before the route was gives the path
 * and the address alone, and a device that never connected gives nothing.
 */
export function linkedDeviceRoute(last: LinkedRoute | undefined, t: TFunction): string | null {
  if (!last) return null;
  return [pathLabel(last, t), setUpLabel(last.route, t), last.remoteAddress]
    .filter(Boolean)
    .join(SEPARATOR);
}

/** The path the connection runs over, in the page's words; none without an address. */
function pathLabel(last: LinkedRoute, t: TFunction): string | null {
  if (!last.remoteAddress) return null;
  const local = last.thisNetwork ?? isLocalAddress(last.remoteAddress);
  return t(PATH_KEY[local ? 'local' : 'internet']);
}

/** How the connection was set up, in the page's words; none for a row from before the column. */
function setUpLabel(route: string | undefined, t: TFunction): string | null {
  switch (route) {
    case 'direct':
      return t(SET_UP_KEY.direct);
    case 'relay':
      return t(SET_UP_KEY.relay);
    default:
      return null;
  }
}
