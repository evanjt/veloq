/**
 * How a connection to the phone is named: the path it runs over and how it was set up.
 *
 * The page and the phone both show these two facts, so the words and the rule for "on this
 * network" are held here once. The page reads the path from the candidate pair in use, and the
 * phone from the far address the engine kept. A set-up says only how the connection was started,
 * and a relayed set-up can run over a direct path.
 */

import type { ParseKeys } from 'i18next';

/** The path a connection runs over. */
export type LinkPath = 'local' | 'internet' | 'stun' | 'unknown';

/**
 * How a connection was set up: straight to the phone's address, or introduced by the helper
 * server.
 */
export type LinkSetUp = 'direct' | 'relay';

export const PATH_KEY: Record<LinkPath, ParseKeys> = {
  local: 'connectPage.connection.pathDirect',
  internet: 'connectPage.connection.pathInternet',
  stun: 'connectPage.connection.pathStun',
  unknown: 'connectPage.connection.pathUnknown',
};

export const SET_UP_KEY: Record<LinkSetUp, ParseKeys> = {
  direct: 'connectPage.connection.setUpDirect',
  relay: 'connectPage.connection.setUpRelay',
};

/**
 * Whether an address is on the local network: a private, link-local or loopback address, or an
 * mDNS name ending in `.local`, which a browser gives for a host candidate. Any other address is
 * not counted as local, so a connection to it reads as over the internet.
 */
export function isLocalAddress(address: string): boolean {
  const [unzoned = ''] = address.replace(/^\[(.*)\]$/, '$1').split('%');
  const host = unzoned.toLowerCase();
  if (host.endsWith('.local')) return true;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(host);
  if (mapped) return isLocalAddress(mapped[1] ?? '');
  const v4 = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(host);
  if (v4) {
    const first = Number(v4[1]);
    const second = Number(v4[2]);
    return (
      first === 10 ||
      first === 127 ||
      (first === 172 && second >= 16 && second <= 31) ||
      (first === 192 && second === 168) ||
      (first === 169 && second === 254)
    );
  }
  if (host === '::1') return true;
  if (!host.includes(':')) return false;
  const group = Number.parseInt(host.split(':')[0] || '0', 16);
  return (group & 0xfe00) === 0xfc00 || (group & 0xffc0) === 0xfe80;
}
