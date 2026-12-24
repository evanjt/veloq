// The connect page's rules, with no browser API but WebCrypto, so they are
// tested on their own. The engine holds the other half of every derivation
// here, and the two must agree byte for byte.

import { encoder, hex, inflate } from './bytes';

/** The longest an invitation lasts. The phone refuses one past two minutes. */
export const INVITATION_TTL_SECS = 110;

/**
 * The newest protocol version this page speaks. The page also speaks the one
 * before it ([`PAGE_MIN_PROTOCOL`]); the support window is those two. The hello
 * carries each side's range and both speak the highest version they share, so
 * an app one release behind keeps working. A phone outside the window is told
 * to update, or sent to an older build of the page that still speaks its version.
 */
export const PAGE_PROTOCOL = 4;

/** The first protocol version whose `activity.streams` answers a series packed when asked to. */
export const PACKED_STREAMS_FROM = 4;

/** The first protocol version whose phone keeps a change feed and answers `have`. */
export const FEED_FROM = 4;

/** The oldest protocol version this page speaks: the previous one. */
export const PAGE_MIN_PROTOCOL = 2;

/** The range of versions a hello names. A phone that names one version speaks it alone. */
export type VersionRange = { protocol: number; minProtocol?: number; maxProtocol?: number };

/**
 * The highest version this page and a phone both speak, or null when their
 * ranges do not meet. The engine chooses the same way from the page's range, so
 * the two never disagree.
 */
export function negotiate(phone: VersionRange): number | null {
  const min = phone.minProtocol ?? phone.protocol;
  const max = phone.maxProtocol ?? phone.protocol;
  const highest = Math.min(max, PAGE_PROTOCOL);
  return min <= max && highest >= Math.max(min, PAGE_MIN_PROTOCOL) ? highest : null;
}

/** One page build kept online, at a path beside the current page, and the versions it speaks. */
export type Build = { path: string; min: number; max: number };

/**
 * The path of the newest kept build that speaks `protocol`, other than the one
 * whose newest version is `current`, or null when none does.
 */
export function olderPage(builds: readonly Build[], protocol: number, current: number) {
  const holding = builds
    .filter((build) => build.max !== current && build.min <= protocol && protocol <= build.max)
    .sort((a, b) => b.max - a.max);
  return holding[0]?.path ?? null;
}

/** What the page calls itself in its hello. */
export const PAGE_NAME = 'veloq-connect';

/**
 * The server the page asks for its public address. A STUN server learns only
 * that address, never the data, which stays end to end between the browser
 * and the phone. The phone names the same server.
 */
export const STUN_SERVER = 'stun:stun.cloudflare.com:3478';

/**
 * The peer connection's configuration: the pinned certificate and the STUN
 * server, which is the page's own `host:port` when it names one.
 */
export function peerConfiguration(certificate: RTCCertificate, stun?: string) {
  const urls = stun ? `stun:${stun}` : STUN_SERVER;
  return { certificates: [certificate], iceServers: [{ urls }] };
}

/**
 * The configuration of a direct connection: the pinned certificate and no ICE
 * server, so no request leaves the page for a STUN server either.
 */
export function directPeerConfiguration(certificate: RTCCertificate) {
  return { certificates: [certificate], iceServers: [] };
}

/** Where the phone's direct listener answers: an address and a port. */
export type PhoneAddress = { address: string; port: number };

/**
 * An address and port as the athlete types them, `192.0.2.10:29170` or
 * `[2001:db8::7]:29170`, or null when the text is neither.
 */
export function parsePhoneAddress(text: string): PhoneAddress | null {
  const match = /^(?:(\d{1,3}(?:\.\d{1,3}){3})|\[([0-9a-fA-F:.]+)\]):(\d{1,5})$/.exec(text.trim());
  if (!match) return null;
  const port = Number(match[3]);
  if (port < 1 || port > 65535) return null;
  const v4 = match[1];
  if (v4) {
    return v4.split('.').every((part) => Number(part) <= 255) ? { address: v4, port } : null;
  }
  const v6 = match[2];
  if (
    v6 === undefined ||
    !v6.includes(':') ||
    (v6.match(/::/g) ?? []).length > 1 ||
    v6.split(':').length > 8
  ) {
    return null;
  }
  return { address: v6, port };
}

/** The address as the settings field shows it, the inverse of `parsePhoneAddress`. */
export function phoneAddressText({ address, port }: PhoneAddress): string {
  return address.includes(':') ? `[${address}]:${port}` : `${address}:${port}`;
}

/** How long a direct connection has to open before the page counts the address as failed. */
export const DIRECT_LIMIT_MS = 3_000;

/** How long Unlink waits for the phone to answer that it dropped this browser before the page forgets anyway. */
export const UNLINK_WAIT_MS = 5_000;

/**
 * How long a code on screen leaves the phone to the local network before the
 * page also waits for it in the relay room. The phone waits less after its
 * scan before it joins, so a pairing on one network never reaches the relay.
 */
export const PAIRING_ROOM_MS = 15_000;

/**
 * The ports the page dials at the phone's private name: the listener's first
 * and the two after it, which it takes when another app holds the first.
 */
export const NAME_PORTS: readonly number[] = [29_170, 29_171, 29_172];

/** How long a page waiting in the relay room after a failed kept address waits before it dials the address again. */
export const ADDRESS_REDIAL_MS = 5_000;

const FIRST_RETRY_MS = 2_000;
const LAST_RETRY_MS = 30_000;

/**
 * The bytes a link answer carries as one base64 string, which is how the
 * engine writes every byte field and each run of floats.
 */
export function bytesOf(text: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
}

/** `bytes` as the base64 string a byte field crosses the link in. */
export function base64Of(bytes: Uint8Array): string {
  let text = '';
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text);
}

/** A run of 32-bit floats the engine wrote as its little-endian bytes. */
export function floatsOf(text: string): Float32Array<ArrayBuffer> {
  const bytes = bytesOf(text);
  const view = new DataView(bytes.buffer);
  return Float32Array.from({ length: bytes.length / 4 }, (_, at) => view.getFloat32(at * 4, true));
}

export function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

/** The bytes of unpadded base64url text: `atob` decodes base64 with its padding left off. */
function base64urlBytes(text: string): Uint8Array {
  return bytesOf(text.replace(/-/g, '+').replace(/_/g, '/'));
}

/** The spelling pins are kept in: the hash in lower case, the hex in upper. */
export function normaliseFingerprint(algorithm: string, value: string): string {
  return `${algorithm.trim().toLowerCase()} ${value.trim().toUpperCase()}`;
}

/**
 * The certificate fingerprint an answer names. The browser's DTLS refuses a
 * connection whose certificate does not match it, so it is the phone's own.
 */
export function answerFingerprint(sdp: string): string | null {
  const [, algorithm, value] = /^a=fingerprint:(\S+) (\S+)\s*$/m.exec(sdp) ?? [];
  return algorithm && value ? normaliseFingerprint(algorithm, value) : null;
}

/**
 * The offer without host candidates hidden behind a generated `.local` name,
 * which the phone does not resolve. It learns the browser's address from the
 * connectivity checks instead.
 */
export function withoutHiddenCandidates(sdp: string): string {
  return sdp
    .split('\r\n')
    .filter((line) => !/^a=candidate:\S+ \d+ \S+ \d+ \S+\.local /i.test(line))
    .join('\r\n');
}

/** Each part's UTF-8 bytes behind their length, a big-endian 32-bit count. */
function lengthPrefixed(...parts: string[]): Uint8Array<ArrayBuffer> {
  const out: number[] = [];
  for (const part of parts) {
    const bytes = encoder.encode(part);
    // A typed array keeps each number modulo 256, so the shifts give the count's four bytes.
    const size = bytes.length;
    out.push(size >>> 24, size >>> 16, size >>> 8, size, ...bytes);
  }
  return new Uint8Array(out);
}

/**
 * The room a paired browser and phone meet in: an HMAC of both fingerprints
 * under the secret from pairing. The secret is what keeps a third party who
 * holds both fingerprints from computing it.
 */
export async function roomFor(
  secret: Uint8Array<ArrayBuffer>,
  browser: string,
  phone: string
): Promise<string> {
  return base64url(await directMac(secret, 'veloq link room', browser, phone));
}

/** Which end made a setup message, which picks the key it is sealed under. */
export type SetupSender = 'browser' | 'phone';

/** How far a sealed message's time may sit from the opener's clock, in seconds. */
export const SETUP_WINDOW_SECS = 86_400;

const SETUP_NONCE_BYTES = 12;

/**
 * The key one direction of a linked pair seals its setup messages under: an
 * HMAC under the pairing secret behind a label of its own, over both
 * fingerprints, which the relay never sees.
 */
export async function setupKey(
  secret: Uint8Array<ArrayBuffer>,
  browser: string,
  phone: string,
  sender: SetupSender
): Promise<Uint8Array<ArrayBuffer>> {
  const label = sender === 'browser' ? 'veloq link setup browser' : 'veloq link setup phone';
  return new Uint8Array(await directMac(secret, label, browser, phone));
}

async function aesKey(key: Uint8Array<ArrayBuffer>, usage: 'encrypt' | 'decrypt') {
  return crypto.subtle.importKey('raw', key, { name: 'AES-GCM' }, false, [usage]);
}

/**
 * The relay's text for a setup message of `kind` (`offer` or `answer`): the
 * time and `body` sealed under `key` with a random value, `kind` authenticated
 * beside them. The relay then carries neither the addresses nor the fingerprints
 * the body names. `nonce` is drawn when none is given.
 */
export async function sealSetup(
  key: Uint8Array<ArrayBuffer>,
  kind: 'offer' | 'answer',
  body: string,
  at: number,
  nonce: Uint8Array<ArrayBuffer> = crypto.getRandomValues(new Uint8Array(SETUP_NONCE_BYTES))
): Promise<string> {
  const sealed = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: nonce, additionalData: encoder.encode(kind) },
      await aesKey(key, 'encrypt'),
      encoder.encode(JSON.stringify({ at, body }))
    )
  );
  return JSON.stringify({ type: kind, sealed: base64url(new Uint8Array([...nonce, ...sealed])) });
}

/** The random values a page has opened, by the time of the message that carried each. */
export type SeenSetup = Map<string, number>;

/**
 * Open a message made by {@link sealSetup} and return its plain body. Throws
 * for a message that is not sealed, does not authenticate, is further from
 * `now` (Unix seconds) than the window, or repeats a random value in `seen`.
 */
export async function openSetup(
  key: Uint8Array<ArrayBuffer>,
  kind: 'offer' | 'answer',
  text: string,
  now: number,
  seen: SeenSetup
): Promise<string> {
  const message = JSON.parse(text) as { type?: unknown; sealed?: unknown };
  if (message.type !== kind || typeof message.sealed !== 'string') throw new Error('not sealed');
  const bytes = base64urlBytes(message.sealed);
  if (bytes.length <= SETUP_NONCE_BYTES) throw new Error('not sealed');
  const nonce = new Uint8Array(bytes.slice(0, SETUP_NONCE_BYTES));
  const inner = JSON.parse(
    new TextDecoder().decode(
      await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: nonce, additionalData: encoder.encode(kind) },
        await aesKey(key, 'decrypt'),
        new Uint8Array(bytes.slice(SETUP_NONCE_BYTES))
      )
    )
  ) as { at?: unknown; body?: unknown };
  if (typeof inner.at !== 'number' || typeof inner.body !== 'string') throw new Error('not sealed');
  if (Math.abs(now - inner.at) > SETUP_WINDOW_SECS) throw new Error('stale');
  for (const [used, at] of seen) {
    if (Math.abs(now - at) > SETUP_WINDOW_SECS) seen.delete(used);
  }
  const id = hex(nonce);
  if (seen.has(id)) throw new Error('repeat');
  seen.set(id, inner.at);
  return inner.body;
}

/** The ICE username fragment and password of a direct link, in lower-case hex. */
export type DirectCredentials = { ufrag: string; pwd: string };

async function directMac(
  secret: Uint8Array<ArrayBuffer>,
  label: string,
  browser: string,
  phone: string
): Promise<Uint8Array> {
  return hmac(
    secret,
    new Uint8Array([...encoder.encode(label), ...lengthPrefixed(browser, phone)])
  );
}

/** An HMAC-SHA-256 of `bytes` under `secret`. */
async function hmac(secret: Uint8Array<ArrayBuffer>, bytes: Uint8Array<ArrayBuffer>) {
  const key = await crypto.subtle.importKey(
    'raw',
    secret,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, bytes));
}

const DAY_SECS = 86_400;

/**
 * The UTC day a time in Unix seconds falls in, counted from 1970-01-01. A direct
 * link's username fragment and its private name change with it.
 */
export function utcDay(unixSecs: number): number {
  return Math.floor(unixSecs / DAY_SECS);
}

/** An HMAC under the secret over a label, then the day and both fingerprints. */
function dailyMac(
  secret: Uint8Array<ArrayBuffer>,
  label: string,
  browser: string,
  phone: string,
  day: number
): Promise<Uint8Array> {
  return hmac(
    secret,
    new Uint8Array([...encoder.encode(label), ...lengthPrefixed(String(day), browser, phone)])
  );
}

/**
 * The credentials a direct link checks connectivity under on UTC `day`: an HMAC
 * under the pairing secret for each, behind a label of its own. The fragment,
 * which travels in clear, also covers the day; the password does not. The phone
 * answers the day before and after its own as well. The engine derives the same
 * two from the same inputs.
 */
export async function directCredentials(
  secret: Uint8Array<ArrayBuffer>,
  browser: string,
  phone: string,
  day: number
): Promise<DirectCredentials> {
  const [ufrag, pwd] = await Promise.all([
    dailyMac(secret, 'veloq link direct ufrag day', browser, phone, day),
    directMac(secret, 'veloq link direct pwd', browser, phone),
  ]);
  return { ufrag: hex(ufrag.slice(0, 8)), pwd: hex(pwd) };
}

/** A digest's first 16 bytes written as a version 4 UUID under `.local`. */
function uuidHost(digest: Uint8Array): string {
  const bytes = digest.slice(0, 16);
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const text = hex(bytes);
  return `${text.slice(0, 8)}-${text.slice(8, 12)}-${text.slice(12, 16)}-${text.slice(16, 20)}-${text.slice(20)}.local`;
}

/**
 * The private network name a linked page asks for on UTC `day`, which only the
 * phone answers. The engine derives the same name from the same inputs.
 */
export async function linkHost(
  secret: Uint8Array<ArrayBuffer>,
  browser: string,
  phone: string,
  day: number
): Promise<string> {
  return uuidHost(await dailyMac(secret, 'veloq link name', browser, phone, day));
}

/**
 * The private network name a page asks for while it pairs: its own fingerprint
 * under the invitation's secret, since the phone's certificate is not known yet.
 */
export async function pairingHost(
  secret: Uint8Array<ArrayBuffer>,
  browser: string
): Promise<string> {
  return uuidHost(
    await hmac(
      secret,
      new Uint8Array([...encoder.encode('veloq link pairing name'), ...lengthPrefixed(browser)])
    )
  );
}

/**
 * The credentials a first pairing checks connectivity under at the phone's
 * listener: an HMAC of this browser's fingerprint alone under the invitation's
 * secret, since the phone's own certificate is not known yet.
 */
export async function pairingCredentials(
  secret: Uint8Array<ArrayBuffer>,
  browser: string
): Promise<DirectCredentials> {
  const mac = (label: string) =>
    hmac(secret, new Uint8Array([...encoder.encode(label), ...lengthPrefixed(browser)]));
  const [ufrag, pwd] = await Promise.all([
    mac('veloq link pairing ufrag'),
    mac('veloq link pairing pwd'),
  ]);
  return { ufrag: hex(ufrag.slice(0, 8)), pwd: hex(pwd) };
}

const fromHex = (text: string) =>
  new Uint8Array((text.match(/../g) ?? []).map((b) => parseInt(b, 16)));
const ECDSA_SHA256 = fromHex('300a06082a8648ce3d040302');
const P256_KEY = fromHex('301306072a8648ce3d020106082a8648ce3d030107');
const NAME = new Uint8Array([...fromHex('3010310e300c06035504030c05'), ...encoder.encode('veloq')]);
const VALIDITY = new Uint8Array([
  ...fromHex('301e170d'),
  ...encoder.encode('250101000000Z'),
  ...fromHex('170d'),
  ...encoder.encode('491231235959Z'),
]);

/** A DER element: its tag, its length and its contents. */
function der(tag: number, ...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const contents = parts.flatMap((part) => [...part]);
  const size = contents.length;
  const length =
    size < 0x80 ? [size] : size < 0x100 ? [0x81, size] : [0x82, size >> 8, size & 0xff];
  return new Uint8Array([tag, ...length, ...contents]);
}

/** A non-negative big-endian number as a DER INTEGER, written in the fewest bytes. */
function derUnsigned(number: Uint8Array): Uint8Array {
  let first = 0;
  while (first < number.length - 1 && number[first] === 0) first++;
  const digits = number.slice(first);
  return der(0x02, (digits[0] ?? 0) & 0x80 ? new Uint8Array([0]) : new Uint8Array(), digits);
}

/**
 * The certificate body a pairing key signs, for the public point `x || y`. It is
 * the engine's template: every field is fixed but the key and a serial taken
 * from it, so the invitation carries the key and the signature and the phone
 * writes the same certificate from them.
 */
export function pairingToBeSigned(point: Uint8Array): Uint8Array<ArrayBuffer> {
  const serial = new Uint8Array([((point[0] ?? 0) & 0x3f) | 0x40, ...point.slice(1, 16)]);
  const key = der(0x30, P256_KEY, der(0x03, new Uint8Array([0, 4]), point));
  return der(
    0x30,
    fromHex('a003020102'),
    der(0x02, serial),
    ECDSA_SHA256,
    NAME,
    VALIDITY,
    NAME,
    key
  );
}

/** The certificate for the point `x || y` and the signature `r || s`, as DER. */
export function pairingCertificate(point: Uint8Array, signature: Uint8Array): Uint8Array {
  const value = der(0x30, derUnsigned(signature.slice(0, 32)), derUnsigned(signature.slice(32)));
  return der(0x30, pairingToBeSigned(point), ECDSA_SHA256, der(0x03, new Uint8Array([0]), value));
}

/** A certificate's SHA-256 fingerprint, in the spelling pins are kept in. */
export async function certificateFingerprint(certificate: Uint8Array<ArrayBuffer>) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', certificate));
  const pairs = Array.from(digest, (byte) => byte.toString(16).padStart(2, '0'));
  return normaliseFingerprint('sha-256', pairs.join(':'));
}

/**
 * A key for the phone to present while this page pairs at its listener: the
 * 160 bytes the invitation's `dtls` field carries (the private scalar, the
 * point's two coordinates, the signature's `r` and `s`), and the fingerprint
 * the page names for the phone. The key is as secret as the invitation's own
 * secret, and travels beside it.
 */
export async function newPairingKey(): Promise<{ dtls: Uint8Array; fingerprint: string }> {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
    'sign',
    'verify',
  ]);
  const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  const point = new Uint8Array([...base64urlBytes(jwk.x ?? ''), ...base64urlBytes(jwk.y ?? '')]);
  const signature = new Uint8Array(
    await crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      pair.privateKey,
      pairingToBeSigned(point)
    )
  );
  const certificate = pairingCertificate(point, signature) as Uint8Array<ArrayBuffer>;
  return {
    dtls: new Uint8Array([...base64urlBytes(jwk.d ?? ''), ...point, ...signature]),
    fingerprint: await certificateFingerprint(certificate),
  };
}

/**
 * The remote description the page sets for a direct link: the phone as an
 * ICE-lite agent under `credentials`, sending the first DTLS message, at each
 * of `candidates` in turn, an address or the phone's private name. `mid` is
 * the media id of the page's own offer.
 */
export function directDescription(
  credentials: DirectCredentials,
  phone: string,
  candidates: readonly PhoneAddress[],
  mid: string
): string {
  const first = candidates[0]?.address ?? '0.0.0.0';
  // A name is resolved by the browser per candidate, so the connection line names no address.
  const [family, connection] = first.endsWith('.local')
    ? ['IP4', '0.0.0.0']
    : [first.includes(':') ? 'IP6' : 'IP4', first];
  return [
    'v=0',
    'o=- 1 2 IN IP4 127.0.0.1',
    's=-',
    't=0 0',
    'a=ice-lite',
    `a=group:BUNDLE ${mid}`,
    'm=application 9 UDP/DTLS/SCTP webrtc-datachannel',
    `c=IN ${family} ${connection}`,
    `a=mid:${mid}`,
    `a=ice-ufrag:${credentials.ufrag}`,
    `a=ice-pwd:${credentials.pwd}`,
    `a=fingerprint:${phone}`,
    'a=setup:active',
    'a=sctp-port:5000',
    'a=max-message-size:262144',
    ...candidates.map(({ address, port }, at) =>
      [
        `a=candidate:${at + 1} 1 udp`,
        String(HOST_PRIORITY - at),
        address,
        String(port),
        'typ host',
      ].join(' ')
    ),
    'a=end-of-candidates',
  ]
    .map((line) => `${line}\r\n`)
    .join('');
}

/** The priority of a direct link's first candidate; each after it is one lower, so they are tried in order. */
const HOST_PRIORITY = 2_130_706_431;

/** The media id of an offer's data section, `0` when it names none. */
export function offerMid(sdp: string): string {
  return /^a=mid:(\S+)\s*$/m.exec(sdp)?.[1] ?? '0';
}

/** One side's proof that it holds the secret, over its role and both fingerprints. */
export async function proof(
  secret: Uint8Array<ArrayBuffer>,
  role: 'browser' | 'phone',
  browser: string,
  phone: string
): Promise<string> {
  return base64url(await hmac(secret, lengthPrefixed(role, browser, phone)));
}

export function proofsMatch(given: string, expected: string): boolean {
  const a = base64urlBytes(given);
  const b = base64urlBytes(expected);
  let differ = a.length ^ b.length;
  for (let i = 0; i < Math.min(a.length, b.length); i++) differ |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return differ === 0;
}

/** The rights the page asks of the phone, which the athlete may narrow. */
const ASKED_RIGHTS = ['read', 'edit', 'import', 'delete'] as const;

/**
 * The text the QR code carries. `dtls` is the key of the certificate the phone
 * presents while the page pairs at its listener, given only when it does.
 * `onlyDirect` tells the phone the page never waits in the room.
 */
export function invitation({
  room,
  secret,
  fp,
  now,
  dtls,
  onlyDirect,
  relay,
  stun,
}: {
  room: string;
  secret: Uint8Array;
  fp: string;
  now: number;
  dtls?: Uint8Array;
  onlyDirect?: boolean;
  /** The relay's rooms as a WebSocket address, when the page uses one of its own. */
  relay?: string;
  /** The STUN server as `host:port`, when the page uses one of its own. */
  stun?: string;
}): string {
  return JSON.stringify({
    v: 2,
    room,
    kind: 'browser',
    scope: ASKED_RIGHTS,
    secret: base64url(secret),
    fp,
    exp: now + INVITATION_TTL_SECS,
    ...(dtls ? { dtls: base64url(dtls) } : {}),
    ...(dtls && onlyDirect ? { direct: 'only' } : {}),
    ...(relay ? { relay } : {}),
    ...(stun ? { stun } : {}),
  });
}

/** How long to wait before the next try after `attempt` failed ones. */
export function retryDelay(attempt: number): number {
  return Math.min(FIRST_RETRY_MS * 2 ** Math.min(attempt, 10), LAST_RETRY_MS);
}

export type Invitation = {
  room: string;
  secret: Uint8Array<ArrayBuffer>;
  exp: number;
  /**
   * Set when the page dials the phone's listener for this pairing: the
   * fingerprint of the certificate the invitation gave the phone to present.
   */
  presented?: string;
  /** Set when the page never waits in the relay room for this pairing. */
  onlyDirect?: true;
};

/** Why the phone said it was leaving, as the engine spells it. */
export type Farewell =
  'background' | 'switchedOff' | 'removed' | 'disconnected' | 'declined' | 'windowClosed';

const FAREWELLS = new Set<string>([
  'background',
  'switchedOff',
  'removed',
  'disconnected',
  'declined',
  'windowClosed',
]);

/**
 * Why the page is pairing afresh, shown beside the new code. `forgotten` is a
 * browser that held a link and lost its keys, so the pairing renews that link.
 */
export type Notice = 'refused' | 'declined' | 'removed' | 'unreachable' | 'forgotten' | 'lapsed';

/** Seconds a link lasts past its last connection; the phone lapses it by the same count. */
export const LINK_LIFETIME_SECS = 30 * 24 * 60 * 60;

/** Whether a link last renewed at `renewedAt` has ended by `now`, both in seconds since the epoch. */
export function linkLapsed(renewedAt: number, now: number): boolean {
  return now - renewedAt > LINK_LIFETIME_SECS;
}

/**
 * How a linked page tries the phone's kept address: `first` goes on to the
 * relay when the address fails, `only` never reaches the relay.
 */
export type DirectMode = 'first' | 'only';

export type State =
  | { name: 'unpaired'; notice?: Notice }
  | {
      name: 'inviting';
      invitation: Invitation;
      attempt: number;
      notice?: Notice;
      /** Set once the phone has joined the room and the offer went out through it: no direct dial replaces it. */
      relayed?: true;
    }
  | { name: 'proving'; invitation: Invitation; phone: string; relayed?: true }
  | { name: 'confirming'; invitation: Invitation; phone: string; relayed?: true }
  | {
      name: 'waiting';
      phone: string;
      attempt: number;
      reason?: Farewell;
      /** The phone answered an offer and no path formed; kept until a channel opens. */
      unreachable?: true;
      /** The wait has run past the point where the page says the phone is not just slow. */
      long?: true;
      /** The route that failed last, when it was the kept address. */
      route?: 'direct';
      /** The kept address failed and the relay is not to be tried: the page waits on the address alone. */
      directOnly?: true;
    }
  | {
      name: 'connecting';
      phone: string;
      attempt: number;
      unreachable?: true;
      /** Set while the kept address is tried, with whether the relay may follow it. */
      direct?: DirectMode;
      /** The relay room is held while the kept address is tried; the relayed offer follows only if the address fails. */
      held?: true;
    }
  | {
      name: 'connected';
      phone: string;
      attempt: number;
      methods: string[] | null;
      /** The version agreed in the hello; null until the phone answers it. */
      version: number | null;
      /** The name the phone gave itself in its hello; absent when it gave none. */
      device?: string;
      /** Set when the connection was made at the kept address with no relay; absent when the relay set it up. */
      setUp?: 'direct';
    }
  | { name: 'update'; phone: string }
  /** The phone is newer than this page: the page reloads itself to fetch the build that matches. */
  | { name: 'reload'; phone: string };

export type Event =
  /** `lost` when the browser held a link whose keys are gone. */
  | { type: 'start'; phone: string | null; lost?: boolean; direct?: DirectMode }
  | { type: 'invited'; invitation: Invitation }
  | { type: 'peer' }
  | { type: 'answered'; fingerprint: string | null }
  | { type: 'open' }
  /** `phone` is the phone's own certificate, which a pairing at its listener learns from the proof's answer. */
  | { type: 'proved'; ok: boolean; phone?: string }
  | { type: 'status'; value: string }
  | ({ type: 'hello'; methods: string[]; device?: string | null | undefined } & VersionRange)
  | { type: 'mismatch' }
  /** The phone answered an ask as one from a page older than itself. */
  | { type: 'stale' }
  | { type: 'drop'; cause?: 'unreachable' }
  | { type: 'lapsed' }
  | { type: 'farewell'; reason: Farewell }
  | { type: 'stillWaiting' }
  | { type: 'retry'; direct?: DirectMode }
  /** A wait has ended and the kept address is tried again. */
  | { type: 'tryDirect'; direct: DirectMode }
  /** The kept address did not open a channel in time, or was refused. */
  | { type: 'directFailed' }
  | { type: 'bye' }
  | { type: 'relayOpened' }
  | { type: 'relayClosed' }
  | { type: 'expired' }
  /** How the page reaches the phone changed while a code is on screen: a code for the new route replaces it. */
  | { type: 'reinvite' }
  | { type: 'forget' };

export type Effect =
  | { do: 'invite' }
  | { do: 'joinLinked'; phone: string }
  | { do: 'offerDirect' }
  /** Dial the phone's listener for the pairing on screen, by its private name and every kept address. */
  | { do: 'offerPairing' }
  | { do: 'offer' }
  | { do: 'prove' }
  | { do: 'pollStatus' }
  /** Keep the link; `once` holds it in memory for this visit only. */
  | { do: 'remember'; phone: string; once?: true }
  | { do: 'leaveRelay' }
  | { do: 'forget' }
  | { do: 'hello' }
  | { do: 'speak'; version: number }
  | { do: 'redirect'; protocol: number }
  /** Fetch this page afresh and reload it, once per tab. */
  | { do: 'reload' }
  | { do: 'hangUp' }
  | { do: 'signOut' }
  | { do: 'retry'; delay: number }
  | { do: 'rejoin'; room: string; delay: number };

export type Step = { state: State; effects: Effect[] };

const to = (state: State, effects: Effect[] = []): Step => ({ state, effects });

/** The states before the data channel opens, where the relay is the only route. */
const SETUP_STATES = new Set<string>(['inviting', 'waiting', 'connecting']);

/** A waiting state keeps the unreachable word through a drop, and gains it from one that carries it. */
const flag = (event: { cause?: 'unreachable' }, state: { unreachable?: true }) =>
  event.cause === 'unreachable' || state.unreachable ? { unreachable: true as const } : {};

/**
 * Start pairing again, after a refusal or with nothing paired. The connection
 * is closed and every fetched row forgotten.
 */
const afresh = (notice?: Notice): Step =>
  to(notice ? { name: 'unpaired', notice } : { name: 'unpaired' }, [
    { do: 'hangUp' },
    { do: 'signOut' },
    { do: 'invite' },
  ]);

/** Forget the phone and start pairing again, saying why when there is a reason to give. */
const forgotten = (notice?: Notice): Step =>
  to(notice ? { name: 'unpaired', notice } : { name: 'unpaired' }, [
    { do: 'hangUp' },
    { do: 'signOut' },
    { do: 'forget' },
    { do: 'invite' },
  ]);

/**
 * One step of the page: the next state and what to do about it. Fetched
 * screen data is not here: the session keeps it per connection, keeps it through a drop and clears it on `signOut`.
 */
export function step(state: State, event: Event): Step {
  if (event.type === 'start') {
    if (event.phone === null) {
      const unpaired: State = event.lost
        ? { name: 'unpaired', notice: 'forgotten' }
        : { name: 'unpaired' };
      return to(unpaired, [{ do: 'invite' }]);
    }
    if (event.direct) return tryAddress(event.phone, 0, event.direct, []);
    return to({ name: 'waiting', phone: event.phone, attempt: 0 }, [
      { do: 'joinLinked', phone: event.phone },
    ]);
  }
  if (event.type === 'forget') {
    return forgotten();
  }
  if (event.type === 'lapsed') {
    return forgotten('lapsed');
  }
  if (event.type === 'retry') return retryNow(state, event.direct);
  if (event.type === 'bye') {
    // The relay reports the phone leaving its room. Until the data channel opens
    // the room is the only route to the phone, so a bye there is a drop. After
    // that the relay has no say: a real loss arrives as the channel closing or
    // the peer connection failing.
    return SETUP_STATES.has(state.name) ? step(state, { type: 'drop' }) : to(state);
  }
  // A reply the page cannot read means the phone speaks another format, so the
  // connection is closed and the athlete is told to update, as for a hello on
  // another protocol. Before a phone is paired there is none, so it is ignored.
  if (event.type === 'mismatch' && 'phone' in state && state.name !== 'update') {
    return update(state.phone);
  }
  // The phone said this page is older than itself, which only a newer build of
  // the page can mend.
  if (event.type === 'stale' && 'phone' in state && state.name !== 'reload') {
    return reload(state.phone);
  }

  switch (state.name) {
    case 'unpaired':
      if (event.type === 'invited') {
        // The new code starts at once, so the reason the last one ended is
        // carried onto it to be read there.
        const inviting: State = { name: 'inviting', invitation: event.invitation, attempt: 0 };
        const { room, presented, onlyDirect } = event.invitation;
        // A code the phone can be dialled for leaves it to the local network a
        // while before the room is joined. A page that connects only directly
        // never joins it. Any other code waits in the room at once.
        const joins: Effect[] = onlyDirect
          ? []
          : [{ do: 'rejoin', room, delay: presented ? PAIRING_ROOM_MS : 0 }];
        const effects: Effect[] = presented ? [{ do: 'offerPairing' }, ...joins] : joins;
        return to(state.notice ? { ...inviting, notice: state.notice } : inviting, effects);
      }
      return to(state);

    case 'inviting': {
      // The phone's listener stays silent until the code is scanned, so it is
      // dialled again until a channel opens there, the phone joins the room, or
      // the code expires. A channel opened there leaves the relay room. Once the
      // room has the phone, the offer through it is the route, and the listener
      // is not dialled again.
      const { presented } = state.invitation;
      if (presented) {
        if (event.type === 'peer') {
          return state.relayed ? to(state) : to({ ...state, relayed: true }, [{ do: 'offer' }]);
        }
        if (event.type === 'directFailed') {
          return state.relayed ? to(state) : to(state, [{ do: 'offerPairing' }]);
        }
        if (event.type === 'open') {
          if (state.relayed) return to(state);
          return to({ name: 'proving', invitation: state.invitation, phone: presented }, [
            { do: 'leaveRelay' },
            { do: 'prove' },
          ]);
        }
        if (event.type === 'relayClosed' && state.relayed) return to(state);
      }
      if (event.type === 'reinvite') return afresh(state.notice);
      if (event.type === 'peer') return to(state, [{ do: 'offer' }]);
      if (event.type === 'relayOpened') return to({ ...state, attempt: 0 });
      // The relay going away is not the phone going away: the code on screen
      // stays good until it expires, so its room is tried again.
      if (event.type === 'relayClosed') {
        return to({ ...state, attempt: state.attempt + 1 }, [
          { do: 'rejoin', room: state.invitation.room, delay: retryDelay(state.attempt) },
        ]);
      }
      if (event.type === 'answered' && event.fingerprint) {
        return to({
          name: 'proving',
          invitation: state.invitation,
          phone: event.fingerprint,
          ...(presented ? { relayed: true as const } : {}),
        });
      }
      if (event.type === 'drop') {
        return afresh(event.cause === 'unreachable' ? 'unreachable' : undefined);
      }
      if (event.type === 'expired') return afresh();
      return to(state);
    }

    case 'proving':
      if (event.type === 'open') return to(state, [{ do: 'prove' }]);
      if (event.type === 'proved') {
        if (!event.ok) return afresh('refused');
        return to({ ...state, name: 'confirming', phone: event.phone ?? state.phone }, [
          { do: 'pollStatus' },
        ]);
      }
      if (event.type === 'drop')
        return afresh(event.cause === 'unreachable' ? 'unreachable' : undefined);
      if (event.type === 'expired') return afresh();
      return to(state);

    case 'confirming':
      if (event.type === 'status') {
        if (event.value === 'confirmed' || event.value === 'confirmed-once') {
          const once = event.value === 'confirmed-once';
          const direct = state.invitation.presented && !state.relayed;
          return to(opened(state.phone, direct ? 'direct' : undefined), [
            { do: 'leaveRelay' },
            { do: 'remember', phone: state.phone, ...(once ? { once } : {}) },
            { do: 'hello' },
          ]);
        }
        if (event.value === 'waiting') return to(state, [{ do: 'pollStatus' }]);
        return afresh(event.value === 'declined' ? 'declined' : 'refused');
      }
      if (event.type === 'drop') return afresh();
      if (event.type === 'farewell' && event.reason === 'declined') return afresh('declined');
      return to(state);

    case 'waiting':
      // A wake the helper server answered as gone arrives as the farewell the phone would have sent.
      if (event.type === 'farewell') return left(state.phone, state.attempt, event.reason);
      // The athlete ended the connection: nothing dials until they ask.
      if (state.reason === 'disconnected') return to(state);
      if (event.type === 'stillWaiting') return to({ ...state, long: true });
      if (event.type === 'tryDirect') {
        return tryAddress(state.phone, state.attempt, event.direct, []);
      }
      if (event.type === 'peer') {
        // The kept address failed before the phone came to the room, and it may
        // answer now: it is dialled first, with the room held, and the relayed
        // offer is sent only once that dial fails.
        if (state.route === 'direct') {
          return to(
            {
              name: 'connecting',
              phone: state.phone,
              attempt: state.attempt,
              direct: 'first',
              held: true,
              ...(state.unreachable ? { unreachable: true } : {}),
            },
            [{ do: 'offerDirect' }]
          );
        }
        return to(
          {
            name: 'connecting',
            phone: state.phone,
            attempt: state.attempt,
            ...(state.unreachable ? { unreachable: true } : {}),
          },
          [{ do: 'offer' }]
        );
      }
      // A redial of the kept address, made while the page waits in the room, opened a channel.
      if (event.type === 'open' && state.route === 'direct') {
        return to(opened(state.phone, 'direct'), [{ do: 'leaveRelay' }, { do: 'hello' }]);
      }
      if (event.type === 'answered' && state.route === 'direct') {
        return event.fingerprint === state.phone ? to(state) : forgotten('refused');
      }
      if (event.type === 'relayOpened') return to({ ...state, attempt: 0 });
      if (event.type === 'relayClosed') {
        return to({ ...state, attempt: state.attempt + 1 }, [
          { do: 'retry', delay: retryDelay(state.attempt) },
        ]);
      }
      if (event.type === 'drop') {
        return to({ ...relayFailed(state), attempt: state.attempt + 1, ...flag(event, state) }, [
          { do: 'hangUp' },
          { do: 'retry', delay: retryDelay(state.attempt) },
        ]);
      }
      return to(state);

    case 'connecting':
      // The kept address has no relay behind it, so a connection that fails
      // before it opens, like one that is slow, is the address failing.
      // The room went away while the address was being tried: the relayed offer
      // would have nowhere to go, so the wait starts over.
      if (state.held && event.type === 'relayClosed') {
        return to({ name: 'waiting', phone: state.phone, attempt: state.attempt + 1 }, [
          { do: 'hangUp' },
          { do: 'retry', delay: retryDelay(state.attempt) },
        ]);
      }
      if (state.held && (event.type === 'directFailed' || event.type === 'drop')) {
        return to(
          {
            name: 'connecting',
            phone: state.phone,
            attempt: state.attempt,
            ...(state.unreachable ? { unreachable: true } : {}),
          },
          [{ do: 'offer' }]
        );
      }
      if (state.direct && (event.type === 'directFailed' || event.type === 'drop')) {
        return addressFailed(state.phone, state.attempt, state.direct);
      }
      if (event.type === 'answered') {
        if (event.fingerprint !== state.phone) {
          return forgotten('refused');
        }
        return to(state);
      }
      if (event.type === 'open') {
        // The channel carries everything from here, so the relay room is left
        // and the phone's seat in it is free for another browser.
        return to(opened(state.phone, state.direct ? 'direct' : undefined), [
          { do: 'leaveRelay' },
          { do: 'hello' },
        ]);
      }
      if (event.type === 'drop') {
        return dropped(
          state.phone,
          state.attempt,
          event.cause === 'unreachable' || !!state.unreachable
        );
      }
      return to(state);

    case 'connected':
      if (event.type === 'hello') {
        // Methods are additive within a protocol version, so a phone on the
        // same version that lacks one is older than this page, not different.
        const version = negotiate(event);
        const max = event.maxProtocol ?? event.protocol;
        if (version === null) {
          // A phone whose oldest version is past this page's newest is newer than the page.
          if ((event.minProtocol ?? event.protocol) > PAGE_PROTOCOL) return reload(state.phone);
          if (max >= PAGE_MIN_PROTOCOL) return update(state.phone);
          return to({ name: 'update', phone: state.phone }, [
            { do: 'hangUp' },
            { do: 'redirect', protocol: max },
          ]);
        }
        // The feed is what the page opens with, so a phone without it has
        // nothing to show and is told to update.
        if (!event.methods.includes('feed.page')) return update(state.phone);
        const device = event.device?.trim();
        // A phone that also speaks a version past this page's is answered in the
        // one both hold, and the page reloads to fetch the build that speaks the newer.
        const effects: Effect[] = [{ do: 'speak', version }];
        if (max > PAGE_PROTOCOL) effects.push({ do: 'reload' });
        return to(
          { ...state, methods: event.methods, version, ...(device ? { device } : {}) },
          effects
        );
      }
      if (event.type === 'drop') return dropped(state.phone, state.attempt, false);
      if (event.type === 'farewell') return left(state.phone, state.attempt, event.reason);
      return to(state);

    default:
      return to(state);
  }
}

/**
 * The athlete asked to try the phone now rather than when the wait would end. A
 * link still trying is torn down and joined at once, which also cancels the
 * retry that was waiting; a phone that needed an update is joined again.
 */
function retryNow(state: State, direct?: DirectMode): Step {
  if (direct && (state.name === 'waiting' || state.name === 'connecting')) {
    return tryAddress(state.phone, state.attempt, direct, [{ do: 'hangUp' }]);
  }
  if (direct && state.name === 'update') return tryAddress(state.phone, 0, direct, []);
  if (state.name === 'waiting' || state.name === 'connecting') {
    return to({ name: 'waiting', phone: state.phone, attempt: state.attempt }, [
      { do: 'hangUp' },
      { do: 'retry', delay: 0 },
    ]);
  }
  if (state.name === 'update') {
    return to({ name: 'waiting', phone: state.phone, attempt: 0 }, [
      { do: 'joinLinked', phone: state.phone },
    ]);
  }
  return to(state);
}

/** Try the phone's kept address, after `before` has been done. */
function tryAddress(phone: string, attempt: number, mode: DirectMode, before: Effect[]): Step {
  return to({ name: 'connecting', phone, attempt, direct: mode }, [
    ...before,
    { do: 'offerDirect' },
  ]);
}

/**
 * The kept address did not connect. Where the relay may follow, it is joined
 * at once; where it may not, the address is tried again when the wait ends.
 */
function addressFailed(phone: string, attempt: number, mode: DirectMode): Step {
  if (mode === 'first') {
    return to({ name: 'waiting', phone, attempt, route: 'direct' }, [
      { do: 'hangUp' },
      { do: 'joinLinked', phone },
    ]);
  }
  return to({ name: 'waiting', phone, attempt: attempt + 1, route: 'direct', directOnly: true }, [
    { do: 'hangUp' },
    { do: 'retry', delay: retryDelay(attempt) },
  ]);
}

/** A waiting state with no failed route remembered, for a failure on the relay. */
function relayFailed(state: Extract<State, { name: 'waiting' }>) {
  const next = { ...state };
  delete next.route;
  delete next.directOnly;
  return next;
}

/** The data channel just opened: nothing is known of what the phone speaks. */
const opened = (phone: string, setUp?: 'direct'): State => ({
  name: 'connected',
  phone,
  ...(setUp ? { setUp } : {}),
  attempt: 0,
  methods: null,
  version: null,
});

/**
 * The phone and the page do not speak the same protocol, or the phone lacks
 * the feed the page opens with: the connection is closed and the athlete is
 * told to update Veloq on the phone. Unlinking is the only way out of it.
 */
function update(phone: string): Step {
  return to({ name: 'update', phone }, [{ do: 'hangUp' }]);
}

/**
 * The phone is newer than this page: the connection is closed and the page
 * reloads itself. A reload that brought the same build back leaves the state
 * on screen, which asks the athlete to reload.
 */
function reload(phone: string): Step {
  return to({ name: 'reload', phone }, [{ do: 'hangUp' }, { do: 'reload' }]);
}

/**
 * The phone said why it is leaving before it hung up, so the page acts at
 * once rather than when the connection times out. A removal is final: the
 * phone no longer holds this browser, so it is forgotten and pairs afresh. A
 * disconnect or switch-off the athlete made on the phone signs the page out and
 * clears every fetched row, and after a disconnect the page dials again only when
 * the athlete asks; the phone going to the background keeps them, as
 * a drop does, until it answers again. So does a woken phone whose window
 * closed: the sync was cut short, and the page keeps its place.
 */
function left(phone: string, attempt: number, reason: Farewell): Step {
  if (reason === 'removed') {
    return forgotten('removed');
  }
  const effects: Effect[] = [{ do: 'hangUp' }];
  if (reason !== 'background' && reason !== 'windowClosed') effects.push({ do: 'signOut' });
  if (reason !== 'disconnected') effects.push({ do: 'retry', delay: retryDelay(attempt) });
  return to({ name: 'waiting', phone, attempt: attempt + 1, reason }, effects);
}

function dropped(phone: string, attempt: number, unreachable: boolean): Step {
  return to(
    { name: 'waiting', phone, attempt: attempt + 1, ...(unreachable ? { unreachable: true } : {}) },
    [{ do: 'hangUp' }, { do: 'retry', delay: retryDelay(attempt) }]
  );
}

/** A reply from the phone: its id and either a result or an error. */
export interface Reply {
  id: number;
  result?: unknown;
  error?: unknown;
  event?: unknown;
  generation?: unknown;
  /** The feed revision the next `sync.changes` settles at, on a changed event. */
  revision?: unknown;
  /** True when the result of the ask is the one its `have` named. */
  same?: unknown;
  reason?: unknown;
  minProtocol?: unknown;
  maxProtocol?: unknown;
  /** True when the phone answered the ask as one from a page older than itself. */
  reload?: unknown;
  /** The phone's build, on such an answer. */
  app?: unknown;
}

/**
 * The reason the phone gives for leaving, or nothing when the message is
 * anything else. It is an event under request id 0, `{"event":"farewell",
 * "reason":…}`, which no ask is waiting on.
 */
export function farewellOf(reply: Reply): Farewell | undefined {
  if (reply.id !== 0 || reply.event !== 'farewell') return undefined;
  return typeof reply.reason === 'string' && FAREWELLS.has(reply.reason)
    ? (reply.reason as Farewell)
    : undefined;
}

/**
 * Whether a message is the phone's word that its library changed: an event
 * under request id 0, which no ask of the page uses.
 */
export function isChanged(reply: Reply): boolean {
  return reply.id === 0 && reply.event === 'changed';
}

/** The revision a changed event carries, when it is one and names one. */
export function changedRevision(reply: Reply): number | undefined {
  return isChanged(reply) && typeof reply.revision === 'number' ? reply.revision : undefined;
}

/** Whether the phone answered an ask `same`: the result held is still right. */
export function isSame(reply: Reply): boolean {
  return reply.same === true;
}

/**
 * What an ask that named a `have` resolves to when the phone answered `same`:
 * the result the asker holds is the phone's own, and no result came.
 */
export const SAME: unique symbol = Symbol('same');

export { resultDigest } from './bytes';

/**
 * The raw size limit of one message on the data channel, header included. It
 * is the engine's `FRAME_BYTES` in `remote/protocol/mod.rs`, which names the
 * browsers' and the stack's limits it stays under: a frame above it is not
 * one the engine wrote.
 */
export const FRAME_BYTES = 16 * 1024;

/**
 * The header of a reply frame, all numbers big-endian: a `u8` version, a `u8`
 * of flags, the `u32` id of the request answered and the `u32` place of the
 * frame in its reply, from 0. The engine's `FRAME_HEADER_BYTES`.
 */
export const FRAME_HEADER_BYTES = 10;
export const FRAME_VERSION = 1;
export const FLAG_GZIP = 1;
export const FLAG_LAST = 2;
/** The frames' bytes, joined, are a file range: neither JSON nor gzip. */
const FLAG_RAW = 4;

/** The first protocol version whose replies are binary frames; before it, one text message each. */
export const FRAMED_FROM = 3;

/** How long an ask waits for its reply before it is an error the page acts on. */
export const REPLY_TIMEOUT_MS = 60_000;

/** Why an ask was rejected: a newer ask in its slot replaced it. Callers ignore it. */
export class SupersededError extends Error {
  constructor() {
    super('superseded');
    this.name = 'SupersededError';
  }
}

export function isSuperseded(error: unknown): boolean {
  return error instanceof Error && error.name === 'SupersededError';
}

/** Why an ask was rejected: the page withdrew it, as a view that asked it went away. */
export class CancelledError extends Error {
  constructor() {
    super('cancelled');
    this.name = 'CancelledError';
  }
}

export function isCancelled(error: unknown): boolean {
  return error instanceof Error && error.name === 'CancelledError';
}

/** Why an ask was rejected: the phone sent no reply within `REPLY_TIMEOUT_MS`. */
export function replyTimeout(seconds = REPLY_TIMEOUT_MS / 1000): Error {
  const error = new Error(`no reply in ${seconds} s`);
  error.name = 'ReplyTimeout';
  return error;
}

export function isReplyTimeout(error: unknown): boolean {
  return error instanceof Error && error.name === 'ReplyTimeout';
}

/**
 * The message that withdraws ask `id`. The engine removes it if it is still
 * queued, and drops its reply if it is running. A cancel has no reply.
 */
export function cancelMessage(id: number): string {
  return JSON.stringify({ method: 'cancel', params: { id } });
}

/**
 * A message the page cannot read as this protocol: a reply in another format,
 * a frame of another version or a message too short to be a frame. Every ask
 * in flight fails with it, since none of them can be answered in a format the
 * page reads.
 */
export class UnreadableReply extends Error {}

/** The error the engine answers a request with when it does not speak the version named. */
const VERSION_ERROR = 'version';

/** The error the engine answers an ask whose id no frame can carry, as one text reply. */
export const BAD_ID_ERROR = 'bad id';

/**
 * Why an ask was rejected: the engine does not speak the version it names. It
 * names its own range, so the page can tell whether an older build of itself
 * speaks the phone.
 */
export class VersionRefused extends Error {
  readonly minProtocol: number;
  readonly maxProtocol: number;

  constructor(minProtocol: number, maxProtocol: number) {
    super(VERSION_ERROR);
    this.name = 'VersionRefused';
    this.minProtocol = minProtocol;
    this.maxProtocol = maxProtocol;
  }
}

/**
 * Why an ask was rejected: the phone read it as one from a page older than
 * itself, a field it no longer reads. It names the phone's build when it gave one.
 */
export class PageStale extends Error {
  readonly app: string | null;

  constructor(message: string, app: string | null) {
    super(message);
    this.name = 'PageStale';
    this.app = app;
  }
}

/**
 * The hello the page acts on when the phone refused the page's hello: the
 * phone's own range, and no methods, since the phone lists none. The state
 * machine reads it as any other hello, so a phone outside the page's range
 * shows the update state, or the older build that speaks it.
 */
export function refusedHello(refused: VersionRefused): Extract<Event, { type: 'hello' }> {
  return {
    type: 'hello',
    protocol: refused.maxProtocol,
    minProtocol: refused.minProtocol,
    maxProtocol: refused.maxProtocol,
    methods: [],
  };
}

type Waiting = {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
  slot?: string;
};

type Held = { next: number; gzip: boolean; raw: boolean; chunks: Uint8Array[] };

/** The bytes each framed reply's result crossed the link as, kept while the result is. */
const WIRES = new WeakMap<object, { body: Uint8Array; gzip: boolean }>();

/**
 * The reply a result came in, as it crossed the link: the joined frame bodies,
 * gzipped when the frames said so. Undefined for a result that is not an
 * object or did not come in frames.
 */
export function wireOf(result: unknown): { body: Uint8Array; gzip: boolean } | undefined {
  return result !== null && typeof result === 'object' ? WIRES.get(result) : undefined;
}

/** Whether a text message is the refusal of an id no frame carries. */
function isBadIdRefusal(text: string): boolean {
  try {
    return (JSON.parse(text) as { error?: unknown } | null)?.error === BAD_ID_ERROR;
  } catch {
    return false;
  }
}

/**
 * The asks in flight and the replies held for them, read in the format of the
 * version agreed with the phone. A frame carries the id of its request, so the
 * frames of several replies may interleave.
 */
export class Replies {
  private waiting = new Map<number, Waiting>();
  private held = new Map<number, Held>();
  private agreed: number | null = null;

  /** The version agreed with the phone, or null before its hello is answered. */
  get version(): number | null {
    return this.agreed;
  }

  /** Read every later reply in the format of `version`. */
  speak(version: number) {
    this.agreed = version;
  }
  /** The ask outstanding in each slot. */
  private slots = new Map<string, number>();

  has(id: number): boolean {
    return this.waiting.has(id);
  }

  /** A promise for the reply to ask `id`, rejected when none comes in time. */
  wait(id: number): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.forget(id);
        reject(replyTimeout());
      }, REPLY_TIMEOUT_MS);
      this.waiting.set(id, { resolve, reject, timer });
    });
  }

  /** Drop what is held for ask `id`, and its place in its slot. */
  private forget(id: number) {
    const slot = this.waiting.get(id)?.slot;
    if (slot !== undefined && this.slots.get(slot) === id) this.slots.delete(slot);
    this.waiting.delete(id);
    this.held.delete(id);
  }

  /**
   * Put ask `id` in `slot`. The ask the slot held before, if it is still
   * outstanding, is rejected as superseded and its id returned for a cancel.
   */
  supersede(slot: string, id: number): number | undefined {
    const earlier = this.slots.get(slot);
    this.slots.set(slot, id);
    const current = this.waiting.get(id);
    if (current) current.slot = slot;
    const old = earlier === undefined ? undefined : this.waiting.get(earlier);
    if (earlier === undefined || earlier === id || !old) return undefined;
    clearTimeout(old.timer);
    this.waiting.delete(earlier);
    this.held.delete(earlier);
    old.reject(new SupersededError());
    return earlier;
  }

  /**
   * Withdraw ask `id`: its promise rejects as cancelled and a reply that
   * comes later is ignored. False when the ask is no longer outstanding, so no
   * cancel need be sent.
   */
  cancel(id: number): boolean {
    const waiting = this.waiting.get(id);
    if (!waiting) return false;
    clearTimeout(waiting.timer);
    this.forget(id);
    waiting.reject(new CancelledError());
    return true;
  }

  /** Hand a reply to the ask it answers. */
  settle(reply: Reply) {
    const waiting = this.waiting.get(reply.id);
    if (!waiting) return;
    clearTimeout(waiting.timer);
    this.forget(reply.id);
    if (
      reply.error === VERSION_ERROR &&
      typeof reply.minProtocol === 'number' &&
      typeof reply.maxProtocol === 'number'
    ) {
      waiting.reject(new VersionRefused(reply.minProtocol, reply.maxProtocol));
    } else if (reply.reload === true) {
      const app = typeof reply.app === 'string' ? reply.app : null;
      waiting.reject(new PageStale(String(reply.error), app));
    } else if (reply.error !== undefined) waiting.reject(new Error(String(reply.error)));
    else if (isSame(reply)) waiting.resolve(SAME);
    else waiting.resolve(reply.result);
  }

  /** Reject every ask and forget every frame held, as a connection ends. */
  rejectAll(message: string) {
    this.failAll(new Error(message));
  }

  private failAll(error: Error) {
    for (const { reject, timer } of this.waiting.values()) {
      clearTimeout(timer);
      reject(error);
    }
    this.waiting.clear();
    this.held.clear();
    this.slots.clear();
  }

  /** Fail every ask in flight, since the phone's replies are not in this page's format. */
  private unreadable(detail: string): undefined {
    this.failAll(new UnreadableReply(`${detail}; update Veloq on the phone`));
    return undefined;
  }

  /** Forget the frames held without touching the asks. */
  clear() {
    this.held.clear();
  }

  /**
   * Take one message off the data channel, read in the format of the version
   * agreed with the phone: one text message per reply before `FRAMED_FROM`,
   * binary frames from it. Until a version is agreed the shape of the message
   * decides, since the hello itself is answered before the page knows. A
   * message in the other shape than the agreed version's fails every ask in
   * flight with `UnreadableReply`, since the phone speaks another format. The
   * one text message a framed phone sends is the refusal of an id no frame
   * carries, which is settled by its id like any other reply.
   */
  async take(message: unknown, asked: (id: number) => boolean): Promise<Reply | undefined> {
    if (typeof message === 'string') {
      if (this.agreed !== null && this.agreed >= FRAMED_FROM && !isBadIdRefusal(message)) {
        return this.unreadable('the phone sent a text reply');
      }
      return this.takeText(message, asked);
    }
    if (!(message instanceof ArrayBuffer) && !ArrayBuffer.isView(message)) return undefined;
    if (this.agreed !== null && this.agreed < FRAMED_FROM) {
      return this.unreadable('the phone sent a binary reply');
    }
    return this.takeFrame(message, asked);
  }

  /**
   * A reply of the text format: the reply is the message. Nothing is returned
   * for a reply with no numeric id, which the phone sends for a request it
   * could not read, or for an id nothing asked.
   */
  private takeText(message: string, asked: (id: number) => boolean): Reply | undefined {
    let parsed: unknown;
    try {
      parsed = JSON.parse(message);
    } catch {
      return this.unreadable('the phone sent text that is not a reply');
    }
    if (!parsed || typeof parsed !== 'object') {
      return this.unreadable('the phone sent text that is not a reply');
    }
    const id = (parsed as { id?: unknown }).id;
    if (typeof id !== 'number' || !asked(id)) return undefined;
    return { ...(parsed as object), id };
  }

  /**
   * A frame of the framed format is held under its id until the last arrives,
   * and then the reply is inflated if the frames say so and parsed. Nothing is
   * returned for a frame of this version for an id nothing asked, or for a frame
   * that is not the last. A reply that cannot be read is returned as an error
   * for its id, so its ask fails rather than waits. A message that is not a
   * frame of this version fails every ask in flight.
   */
  private async takeFrame(
    message: ArrayBuffer | ArrayBufferView,
    asked: (id: number) => boolean
  ): Promise<Reply | undefined> {
    const bytes =
      message instanceof ArrayBuffer
        ? new Uint8Array(message)
        : new Uint8Array(message.buffer, message.byteOffset, message.byteLength);
    if (bytes.length < FRAME_HEADER_BYTES || bytes.length > FRAME_BYTES) {
      return this.unreadable(`the phone sent a message of ${bytes.length} bytes`);
    }
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const version = view.getUint8(0);
    const flags = view.getUint8(1);
    const id = view.getUint32(2);
    const seq = view.getUint32(6);
    if (version !== FRAME_VERSION) {
      return this.unreadable(`the phone sent a reply frame of version ${version}`);
    }
    if (!asked(id)) return undefined;
    const held = this.held.get(id) ?? {
      next: 0,
      gzip: (flags & FLAG_GZIP) !== 0,
      raw: (flags & FLAG_RAW) !== 0,
      chunks: [],
    };
    if (seq !== held.next) {
      this.held.delete(id);
      return { id, error: 'a reply frame arrived out of order' };
    }
    held.next += 1;
    held.chunks.push(bytes.slice(FRAME_HEADER_BYTES));
    if ((flags & FLAG_LAST) === 0) {
      this.held.set(id, held);
      return undefined;
    }
    this.held.delete(id);
    const body = new Uint8Array(held.chunks.reduce((sum, chunk) => sum + chunk.length, 0));
    let at = 0;
    for (const chunk of held.chunks) {
      body.set(chunk, at);
      at += chunk.length;
    }
    if (held.raw) return { id, result: body };
    try {
      const raw = held.gzip ? await inflate(body) : body;
      const parsed: unknown = JSON.parse(new TextDecoder().decode(raw));
      if (!parsed || typeof parsed !== 'object') throw new Error('not an object');
      const result = (parsed as { result?: unknown }).result;
      if (result !== null && typeof result === 'object') {
        WIRES.set(result, { body, gzip: held.gzip });
      }
      return { ...(parsed as object), id };
    } catch {
      return { id, error: 'a reply could not be read' };
    }
  }
}

/**
 * The span of days each strength period reads, keyed by the period the
 * strength tab's `period` query names.
 */
const STRENGTH_PERIOD_DAYS: Readonly<Record<string, number>> = {
  '7d': 7,
  '1m': 30,
  '3m': 90,
  '6m': 180,
  '1y': 365,
};

/** The period a strength tab opens on when the address names none, or an unknown one. */
const STRENGTH_PERIOD_DEFAULT = '7d';

/** The days a strength period reads: the named period's span, else the default's. */
export function strengthPeriodDays(period: string | null): number {
  return STRENGTH_PERIOD_DAYS[period ?? ''] ?? STRENGTH_PERIOD_DAYS[STRENGTH_PERIOD_DEFAULT] ?? 7;
}

/**
 * Whether a page in this state dials the kept address again while it waits in the
 * room: the address failed, the relay may follow it, and the athlete has not ended the link.
 */
export function redialsAddress(state: State): boolean {
  return (
    state.name === 'waiting' &&
    state.route === 'direct' &&
    !state.directOnly &&
    state.reason !== 'disconnected'
  );
}
