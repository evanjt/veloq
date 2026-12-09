// Where the page reaches the relay. The deployed page names the relay the app
// uses. A page served from another host is built with that host's own relay,
// written into the page's `veloq-relay` tag, so the address is read from the
// page rather than fixed in a script.

const DEPLOYED = 'https://auth.veloq.fit';

/** The STUN server the page and the phone ask for their public address. */
const DEPLOYED_STUN = 'stun.cloudflare.com:3478';

/** The relay's origin, `https://` and no path. */
export function relayOrigin(
  doc: Pick<Document, 'querySelector'> | undefined = globalThis.document
): string {
  const named = doc?.querySelector?.('meta[name="veloq-relay"]')?.getAttribute('content');
  return named ? named.replace(/\/+$/, '') : DEPLOYED;
}

/**
 * The STUN server as `host:port`. A page served from another host names its
 * own in the page's `veloq-stun` tag.
 */
export function stunServer(
  doc: Pick<Document, 'querySelector'> | undefined = globalThis.document
): string {
  const named = doc?.querySelector?.('meta[name="veloq-stun"]')?.getAttribute('content')?.trim();
  return named || DEPLOYED_STUN;
}

/**
 * The relay and STUN server an invitation names so the phone meets the page
 * where it is: only the ones that differ from the deployed addresses, so a
 * page on the deployed host writes the invitation it always has.
 */
export function invitationEndpoints(
  doc: Pick<Document, 'querySelector'> | undefined = globalThis.document
): { relay?: string; stun?: string } {
  const origin = relayOrigin(doc);
  const stun = stunServer(doc);
  return {
    ...(origin !== DEPLOYED ? { relay: roomsUrl(origin) } : {}),
    ...(stun !== DEPLOYED_STUN ? { stun } : {}),
  };
}

/** The relay's rooms as a WebSocket address. */
export const roomsUrl = (origin: string): string => `${origin.replace(/^http/, 'ws')}/link/`;

/** The relay's wake records. */
export const wakeUrl = (origin: string): string => `${origin}/link/wake/`;

/** The origin the deployed page is served from, where a browser holds the athlete's link. */
const DEPLOYED_PAGE = 'https://veloq.fit';

/** Whether a page at `origin` is a copy on another address, which starts without a link. */
export const servedElsewhere = (origin: string): boolean => origin !== DEPLOYED_PAGE;
