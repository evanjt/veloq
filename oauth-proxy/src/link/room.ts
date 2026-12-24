/**
 * What a link room lets through.
 *
 * A room joins a phone and a browser long enough to swap the offer, the answer
 * and their ICE candidates. A third peer displaces the oldest, since a socket
 * that vanished without a close frame holds its seat until the room expires.
 * Everything else stays out: a message of any other type, a binary frame, a
 * message past the size cap, and a peer past its message budget. The relay
 * keeps nothing it forwards.
 */

import { errorName, reportFault } from '../faults';

/** The phone and the browser. */
export const MAX_PEERS = 2;

/** Far above a real offer with its candidates inlined. */
export const MAX_MESSAGE_BYTES = 16 * 1024;

/** Far above a real connection's candidates, so a peer cannot use the room as a pipe. */
export const MAX_MESSAGES_PER_PEER = 256;

/** How long a room stays open after its first peer joins. */
export const ROOM_TTL_MS = 10 * 60 * 1000;

/** How often a client pings its seat; the runtime answers without waking the room. */
export const PING_INTERVAL_MS = 25 * 1000;

/** Two missed pings plus slack: a seat that has pinged and then been quiet this long is dead. */
export const SILENCE_LIMIT_MS = 60 * 1000;

/** The exact texts the runtime matches and answers, so a ping costs the room nothing. */
export const PING = '{"type":"ping"}';
export const PONG = '{"type":"pong"}';

const SETUP_TYPES = new Set(['offer', 'answer', 'ice', 'bye']);

/** An opaque id the two peers derive between them, never an account or a device name. */
const ROOM_ID = /^[A-Za-z0-9_-]{22,128}$/;

export interface Peer {
  send(message: string): void;
}

export type RelayOutcome = 'forwarded' | 'dropped' | 'over budget';

export function isRoomId(id: string): boolean {
  return ROOM_ID.test(id);
}

/** A peer that has joined a room, numbered in the order it joined. */
export interface Seated {
  joined: number;
}

/**
 * The number an arriving peer takes: one past the latest present. Numbers
 * come from the peers themselves, not from a counter the room keeps, so they
 * survive the room hibernating.
 */
export function nextJoin(present: readonly Seated[]): number {
  return present.reduce((latest, seat) => Math.max(latest, seat.joined), 0) + 1;
}

/**
 * The peers an arriving peer displaces, oldest first. A room keeps its
 * `MAX_PEERS` most recent: a socket that vanished without a close frame holds
 * its seat until the room alarm, so refusing the newcomer would strand both ends.
 */
export function displaced<T extends Seated>(present: readonly T[]): T[] {
  const excess = present.length - MAX_PEERS + 1;
  if (excess <= 0) return [];
  return [...present].sort((a, b) => a.joined - b.joined).slice(0, excess);
}

/** A seat as the runtime reports it. */
export interface Presence extends Seated {
  open: boolean;
  /** When the seat last pinged, or null when it never has (an older client). */
  lastPing: number | null;
}

/**
 * The seats that count: open, and either never pinged or pinged within
 * `SILENCE_LIMIT_MS`. A seat that has pinged and then gone quiet lost its path
 * without a close frame, so announcing to it would offer into nothing.
 */
export function present<T extends Presence>(seats: readonly T[], now: number): T[] {
  return seats.filter(
    (seat) => seat.open && (seat.lastPing === null || now - seat.lastPing <= SILENCE_LIMIT_MS)
  );
}

/**
 * Send to a peer, reporting whether it took it. A socket that is closing
 * throws on send, and that must not fail the join or the message in hand.
 */
export function deliver(peer: Peer, message: string): boolean {
  try {
    peer.send(message);
    return true;
  } catch {
    return false;
  }
}

/** The Workers rate limiting binding, which counts per key and holds nothing else. */
export interface AddressLimiter {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

/**
 * Whether an address may open another room now. The limit lives in
 * `wrangler.toml`. The limiter keeps a counter per address and no record of
 * when or what it was.
 */
export async function admitsAddress(limiter: AddressLimiter, address: string): Promise<boolean> {
  return (await limiter.limit({ key: address })).success;
}

/**
 * The client's address as Cloudflare reports it, reduced to the key its limit counts. The header is
 * set on every request and a client cannot choose it; any other address header is the client's own.
 * A request without one shares one fixed key rather than skipping the limit.
 */
export function clientAddress(request: Request): string {
  const address = request.headers.get('CF-Connecting-IP');
  return address ? limitKey(address) : 'unknown';
}

/**
 * The key a limit counts an address under. One holder usually owns every address in its IPv6 /64,
 * so an IPv6 address is keyed by that prefix. An IPv4-mapped address is keyed as the IPv4 address
 * it carries. An IPv4 address is kept as it is, and so is one that does not parse.
 */
function limitKey(address: string): string {
  const groups = address.includes(':') ? expandIpv6(address) : null;
  if (!groups) return address;
  const [carried6 = 0, carried7 = 0] = groups.slice(6);
  if (groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff) {
    return [carried6 >> 8, carried6 & 0xff, carried7 >> 8, carried7 & 0xff].join('.');
  }
  const prefix = groups
    .slice(0, 4)
    .map((group) => group.toString(16))
    .join(':');
  return `${prefix}::/64`;
}

/** The eight 16-bit groups of an IPv6 address, with `::` and an embedded IPv4 tail expanded. */
function expandIpv6(address: string): number[] | null {
  const dotted = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(address);
  let text = address;
  if (dotted) {
    const octets = dotted.slice(1).map(Number);
    if (octets.some((octet) => octet > 255)) return null;
    const [a = 0, b = 0, c = 0, d = 0] = octets;
    const high = ((a << 8) | b).toString(16);
    const low = ((c << 8) | d).toString(16);
    text = `${address.slice(0, dotted.index)}${high}:${low}`;
  }
  const halves = text.split('::');
  if (halves.length > 2) return null;
  const head = parseGroups(halves[0] ?? '');
  const tail = halves.length === 2 ? parseGroups(halves[1] ?? '') : [];
  if (!head || !tail) return null;
  const elided = 8 - head.length - tail.length;
  if (halves.length === 2 ? elided < 1 : elided !== 0) return null;
  return [...head, ...new Array<number>(halves.length === 2 ? elided : 0).fill(0), ...tail];
}

function parseGroups(part: string): number[] | null {
  if (part === '') return [];
  const groups = part.split(':');
  if (!groups.every((group) => /^[0-9a-f]{1,4}$/i.test(group))) return null;
  return groups.map((group) => parseInt(group, 16));
}

/**
 * Whether the request's address may proceed through `limiter`, for every route that is limited.
 * A failing limiter allows the request and reports the fault: refusing a valid request because
 * the limiter could not count it costs more than one uncounted request.
 */
export async function limited(limiter: AddressLimiter, request: Request): Promise<boolean> {
  try {
    return await admitsAddress(limiter, clientAddress(request));
  } catch (error) {
    reportFault({ kind: 'upstream_failed', upstream: 'rate_limit', name: errorName(error) });
    return true;
  }
}

function isSetupMessage(message: string | ArrayBuffer): message is string {
  if (typeof message !== 'string') return false;
  // A string's length never exceeds its encoded bytes, so a long one is refused unencoded.
  if (message.length > MAX_MESSAGE_BYTES) return false;
  if (new TextEncoder().encode(message).length > MAX_MESSAGE_BYTES) return false;
  try {
    const parsed: unknown = JSON.parse(message);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return false;
    const type = (parsed as { type?: unknown }).type;
    return typeof type === 'string' && SETUP_TYPES.has(type);
  } catch {
    return false;
  }
}

/**
 * Tell every peer that the room holds two, once the second joins. The browser
 * sends its offer on this notice, so neither side has to guess the other is
 * there. Peers never send it themselves: `relay` drops the type.
 */
export function announce(peers: readonly Peer[]): void {
  if (peers.length < MAX_PEERS) return;
  const present = JSON.stringify({ type: 'peer' });
  for (const peer of peers) deliver(peer, present);
}

/**
 * Pass a message from one peer to the others in its room, when it is a
 * connection setup message and the sender has budget left. `sent` is how many frames
 * the sender has sent so far, of any kind.
 */
export function relay(
  from: Peer,
  message: string | ArrayBuffer,
  peers: readonly Peer[],
  sent: number
): RelayOutcome {
  if (sent >= MAX_MESSAGES_PER_PEER) return 'over budget';
  if (!isSetupMessage(message)) return 'dropped';
  for (const peer of peers) {
    if (peer !== from) deliver(peer, message);
  }
  return 'forwarded';
}
