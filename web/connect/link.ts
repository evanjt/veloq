// The connect page's rules, with no browser API but WebCrypto, so they are
// tested on their own. The engine holds the other half of every derivation
// here, and the two must agree byte for byte.

import type { ParseKeys } from 'i18next';

import type { Methods } from './schema';

/** The longest an invitation lasts. The phone refuses one past two minutes. */
export const INVITATION_TTL_SECS = 110;

/**
 * The newest protocol version this page speaks. The page also speaks the one
 * before it ([`PAGE_MIN_PROTOCOL`]); the support window is those two. The hello
 * carries each side's range and both speak the highest version they share, so
 * an app one release behind keeps working. A phone outside the window is told
 * to update, or sent to an older build of the page that still speaks its version.
 */
export const PAGE_PROTOCOL = 3;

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

/** The peer connection's configuration: the pinned certificate and the STUN server. */
export function peerConfiguration(certificate: RTCCertificate) {
  return { certificates: [certificate], iceServers: [{ urls: STUN_SERVER }] };
}

const FIRST_RETRY_MS = 2_000;
const LAST_RETRY_MS = 30_000;

const encoder = new TextEncoder();

/**
 * The bytes a link answer carries as one base64 string, which is how the
 * engine writes every byte field and each run of floats.
 */
export function bytesOf(text: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
}

/** A run of 32-bit floats the engine wrote as its little-endian bytes. */
export function floatsOf(text: string): Float32Array<ArrayBuffer> {
  const bytes = bytesOf(text);
  const view = new DataView(bytes.buffer);
  return Float32Array.from({ length: bytes.length / 4 }, (_, at) => view.getFloat32(at * 4, true));
}

export function base64url(bytes: Uint8Array): string {
  let text = '';
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64urlBytes(text: string): Uint8Array {
  const padded = text.replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(padded + '='.repeat((4 - (padded.length % 4)) % 4));
  return Uint8Array.from(raw, (char) => char.charCodeAt(0));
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

function lengthPrefixed(...parts: string[]): Uint8Array<ArrayBuffer> {
  const chunks = parts.map((part) => encoder.encode(part));
  const out = new Uint8Array(chunks.reduce((sum, chunk) => sum + 4 + chunk.length, 0));
  const view = new DataView(out.buffer);
  let at = 0;
  for (const chunk of chunks) {
    view.setUint32(at, chunk.length);
    out.set(chunk, at + 4);
    at += 4 + chunk.length;
  }
  return out;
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
  const prefix = encoder.encode('veloq link room');
  const body = lengthPrefixed(browser, phone);
  const bytes = new Uint8Array(prefix.length + body.length);
  bytes.set(prefix);
  bytes.set(body, prefix.length);
  const key = await crypto.subtle.importKey(
    'raw',
    secret,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  return base64url(new Uint8Array(await crypto.subtle.sign('HMAC', key, bytes)));
}

/** One side's proof that it holds the secret, over its role and both fingerprints. */
export async function proof(
  secret: Uint8Array<ArrayBuffer>,
  role: 'browser' | 'phone',
  browser: string,
  phone: string
): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    secret,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const mac = await crypto.subtle.sign('HMAC', key, lengthPrefixed(role, browser, phone));
  return base64url(new Uint8Array(mac));
}

export function proofsMatch(given: string, expected: string): boolean {
  const a = base64urlBytes(given);
  const b = base64urlBytes(expected);
  let differ = a.length ^ b.length;
  for (let i = 0; i < Math.min(a.length, b.length); i++) differ |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return differ === 0;
}

/** The text the QR code carries. */
export function invitation({
  room,
  secret,
  fp,
  now,
}: {
  room: string;
  secret: Uint8Array;
  fp: string;
  now: number;
}): string {
  return JSON.stringify({
    v: 1,
    room,
    secret: base64url(secret),
    fp,
    exp: now + INVITATION_TTL_SECS,
  });
}

/** How long to wait before the next try after `attempt` failed ones. */
export function retryDelay(attempt: number): number {
  return Math.min(FIRST_RETRY_MS * 2 ** Math.min(attempt, 10), LAST_RETRY_MS);
}

export type Invitation = { room: string; secret: Uint8Array<ArrayBuffer>; exp: number };

/** Why the phone said it was leaving, as the engine spells it. */
export type Farewell = 'background' | 'switchedOff' | 'removed' | 'disconnected' | 'declined';

const FAREWELLS = new Set<string>([
  'background',
  'switchedOff',
  'removed',
  'disconnected',
  'declined',
]);

/** Why the page is pairing afresh, shown beside the new code. */
export type Notice = 'refused' | 'declined' | 'removed' | 'unreachable';

export type State =
  | { name: 'unpaired'; notice?: Notice }
  | { name: 'inviting'; invitation: Invitation; attempt: number; notice?: Notice }
  | { name: 'proving'; invitation: Invitation; phone: string }
  | { name: 'confirming'; invitation: Invitation; phone: string }
  | {
      name: 'waiting';
      phone: string;
      attempt: number;
      reason?: Farewell;
      /** The phone answered an offer and no path formed; kept until a channel opens. */
      unreachable?: true;
      /** The wait has run past the point where the page says the phone is not just slow. */
      long?: true;
    }
  | { name: 'connecting'; phone: string; attempt: number; unreachable?: true }
  | {
      name: 'connected';
      phone: string;
      attempt: number;
      methods: string[] | null;
      /** The version agreed in the hello; null until the phone answers it. */
      version: number | null;
      /** The name the phone gave itself in its hello; absent when it gave none. */
      device?: string;
    }
  | { name: 'update'; phone: string };

export type Event =
  | { type: 'start'; phone: string | null }
  | { type: 'invited'; invitation: Invitation }
  | { type: 'peer' }
  | { type: 'answered'; fingerprint: string | null }
  | { type: 'open' }
  | { type: 'proved'; ok: boolean }
  | { type: 'status'; value: string }
  | ({ type: 'hello'; methods: string[]; device?: string | null | undefined } & VersionRange)
  | { type: 'mismatch' }
  | { type: 'drop'; cause?: 'unreachable' }
  | { type: 'farewell'; reason: Farewell }
  | { type: 'stillWaiting' }
  | { type: 'retry' }
  | { type: 'bye' }
  | { type: 'relayOpened' }
  | { type: 'relayClosed' }
  | { type: 'expired' }
  | { type: 'forget' };

export type Effect =
  | { do: 'invite' }
  | { do: 'joinLinked'; phone: string }
  | { do: 'offer' }
  | { do: 'prove' }
  | { do: 'pollStatus' }
  | { do: 'remember'; phone: string }
  | { do: 'leaveRelay' }
  | { do: 'forget' }
  | { do: 'hello' }
  | { do: 'speak'; version: number }
  | { do: 'redirect'; protocol: number }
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

/**
 * One step of the page: the next state and what to do about it. Fetched
 * screen data is not here: the session keeps it per connection, keeps it through a drop and clears it on `signOut`.
 */
export function step(state: State, event: Event): Step {
  if (event.type === 'start') {
    if (event.phone === null) return to({ name: 'unpaired' }, [{ do: 'invite' }]);
    return to({ name: 'waiting', phone: event.phone, attempt: 0 }, [
      { do: 'joinLinked', phone: event.phone },
    ]);
  }
  if (event.type === 'forget') {
    return to({ name: 'unpaired' }, [
      { do: 'hangUp' },
      { do: 'signOut' },
      { do: 'forget' },
      { do: 'invite' },
    ]);
  }
  if (event.type === 'retry') return retryNow(state);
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

  switch (state.name) {
    case 'unpaired':
      if (event.type === 'invited') {
        // The new code starts at once, so the reason the last one ended is
        // carried onto it to be read there.
        const inviting: State = { name: 'inviting', invitation: event.invitation, attempt: 0 };
        return to(state.notice ? { ...inviting, notice: state.notice } : inviting);
      }
      return to(state);

    case 'inviting':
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
        return to({ name: 'proving', invitation: state.invitation, phone: event.fingerprint });
      }
      if (event.type === 'expired' || event.type === 'drop') return afresh();
      return to(state);

    case 'proving':
      if (event.type === 'open') return to(state, [{ do: 'prove' }]);
      if (event.type === 'proved') {
        if (!event.ok) return afresh('refused');
        return to({ ...state, name: 'confirming' }, [{ do: 'pollStatus' }]);
      }
      if (event.type === 'drop')
        return afresh(event.cause === 'unreachable' ? 'unreachable' : undefined);
      if (event.type === 'expired') return afresh();
      return to(state);

    case 'confirming':
      if (event.type === 'status') {
        if (event.value === 'confirmed') {
          return to(opened(state.phone), [
            { do: 'leaveRelay' },
            { do: 'remember', phone: state.phone },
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
      if (event.type === 'stillWaiting') return to({ ...state, long: true });
      if (event.type === 'peer') {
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
      if (event.type === 'relayOpened') return to({ ...state, attempt: 0 });
      if (event.type === 'relayClosed') {
        return to({ ...state, attempt: state.attempt + 1 }, [
          { do: 'retry', delay: retryDelay(state.attempt) },
        ]);
      }
      if (event.type === 'drop') {
        return to({ ...state, attempt: state.attempt + 1, ...flag(event, state) }, [
          { do: 'hangUp' },
          { do: 'retry', delay: retryDelay(state.attempt) },
        ]);
      }
      return to(state);

    case 'connecting':
      if (event.type === 'answered') {
        if (event.fingerprint !== state.phone) {
          return to({ name: 'unpaired', notice: 'refused' }, [
            { do: 'hangUp' },
            { do: 'signOut' },
            { do: 'forget' },
            { do: 'invite' },
          ]);
        }
        return to(state);
      }
      if (event.type === 'open') {
        // The channel carries everything from here, so the relay room is left
        // and the phone's seat in it is free for another browser.
        return to(opened(state.phone), [{ do: 'leaveRelay' }, { do: 'hello' }]);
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
        if (version === null) {
          const max = event.maxProtocol ?? event.protocol;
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
        return to({ ...state, methods: event.methods, version, ...(device ? { device } : {}) }, [
          { do: 'speak', version },
        ]);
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
function retryNow(state: State): Step {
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

/** The data channel just opened: nothing is known of what the phone speaks. */
const opened = (phone: string): State => ({
  name: 'connected',
  phone,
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
 * The phone said why it is leaving before it hung up, so the page acts at
 * once rather than when the connection times out. A removal is final: the
 * phone no longer holds this browser, so it is forgotten and pairs afresh. A
 * disconnect or switch-off the athlete made on the phone signs the page out and
 * clears every fetched row; the phone going to the background keeps them, as
 * a drop does, until it answers again.
 */
function left(phone: string, attempt: number, reason: Farewell): Step {
  if (reason === 'removed') {
    return to({ name: 'unpaired', notice: 'removed' }, [
      { do: 'hangUp' },
      { do: 'signOut' },
      { do: 'forget' },
      { do: 'invite' },
    ]);
  }
  const effects: Effect[] = [{ do: 'hangUp' }];
  if (reason !== 'background') effects.push({ do: 'signOut' });
  effects.push({ do: 'retry', delay: retryDelay(attempt) });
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
  reason?: unknown;
  minProtocol?: unknown;
  maxProtocol?: unknown;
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

/**
 * The raw size limit of one message on the data channel, header included. It
 * is the engine's `FRAME_BYTES` in `remote/protocol.rs`, which names the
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
export const FLAG_RAW = 4;

/** The first protocol version whose replies are binary frames; before it, one text message each. */
export const FRAMED_FROM = 3;

/** How long an ask waits for its reply before it is an error the page acts on. */
export const REPLY_TIMEOUT_MS = 30_000;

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
export const VERSION_ERROR = 'version';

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

async function inflate(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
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
    } else if (reply.error !== undefined) waiting.reject(new Error(String(reply.error)));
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
      return { ...(parsed as object), id };
    } catch {
      return { id, error: 'a reply could not be read' };
    }
  }
}

/** Cards in one page of the feed table, the most the phone answers at once. */
export const FEED_PAGE_SIZE = 100;

/** Days of wellness the feed's sparklines reach back, as the phone's card asks. */
export const FEED_SPARKLINE_DAYS = 30;

/**
 * What narrows the feed: the sport family chips, the search text and the span
 * of start times in epoch seconds (unbounded when absent).
 */
export type FeedFilter = {
  families: SportFamily[];
  needle: string;
  oldestTs?: number | null;
  newestTs?: number | null;
  /** Inclusive distance bounds in metres, unbounded when absent. */
  minDistance?: number | null;
  maxDistance?: number | null;
  /** Inclusive moving time bounds in seconds, unbounded when absent. */
  minMovingTime?: number | null;
  maxMovingTime?: number | null;
  /** The column the engine orders by; the engine's default (newest first) when absent. */
  sort?: FeedSortChoice | null;
};

/** A feed column the engine can order by, and the direction. */
export type FeedSortChoice = {
  column: 'date' | 'name' | 'distance' | 'time' | 'climb' | 'load';
  dir: 'asc' | 'desc';
};

const FEED_SORT_KEYS: Record<
  FeedSortChoice['column'],
  NonNullable<Methods['feed.page']['params']['sort']>['key']
> = {
  date: 'date',
  name: 'name',
  distance: 'distance',
  time: 'movingTime',
  climb: 'elevationGain',
  load: 'trainingLoad',
};

export type SportFamily = Methods['feed.page']['params']['sportFamilies'][number];

/** The ask for the page of the feed that starts at `offset` under `filter`. */
export function feedPageAsk(
  filter: FeedFilter,
  offset: number,
  sort: FeedSortChoice | null = filter.sort ?? null
): Methods['feed.page']['params'] {
  return {
    offset,
    limit: FEED_PAGE_SIZE,
    needle: filter.needle,
    sportFamilies: filter.families,
    oldestTs: filter.oldestTs ?? null,
    newestTs: filter.newestTs ?? null,
    minDistance: filter.minDistance ?? null,
    maxDistance: filter.maxDistance ?? null,
    minMovingTime: filter.minMovingTime ?? null,
    maxMovingTime: filter.maxMovingTime ?? null,
    sort: sort ? { key: FEED_SORT_KEYS[sort.column], descending: sort.dir === 'desc' } : null,
    lean: false,
  };
}

/**
 * The rows shown once a page answers: the first page replaces every row, so a
 * changed filter never leaves old rows behind, and a later page is appended
 * without repeating a row already held.
 */
export function feedRows<Row extends { id: string }>(
  held: readonly Row[],
  page: readonly Row[],
  offset: number
): Row[] {
  if (offset === 0) return [...page];
  const known = new Set(held.map((row) => row.id));
  return [...held, ...page.filter((row) => !known.has(row.id))];
}

/**
 * The chips under the cards of a page, as the engine worded them: every id of
 * the page gets a row, empty when it holds none, and the rows held for other
 * pages stay as they were. A label the bundle names for an id outside `ids` is
 * not added to a row another page holds.
 */
export function feedChips(
  held: Readonly<Record<string, string[]>>,
  ids: readonly string[],
  bundle: {
    routeHighlights: readonly { activityId: string; label: string }[];
    indicators: readonly { activityId: string; label: string }[];
  }
): Record<string, string[]> {
  const page = new Map<string, string[]>(ids.map((id) => [id, []]));
  for (const route of bundle.routeHighlights) page.get(route.activityId)?.push(route.label);
  for (const indicator of bundle.indicators) page.get(indicator.activityId)?.push(indicator.label);
  return { ...held, ...Object.fromEntries(page) };
}

/**
 * The span of days each strength period reads, keyed by the period the
 * strength tab's `period` query names.
 */
export const STRENGTH_PERIOD_DAYS: Readonly<Record<string, number>> = {
  '7d': 7,
  '1m': 30,
  '3m': 90,
  '6m': 180,
  '1y': 365,
};

/** The period a strength tab opens on when the address names none, or an unknown one. */
export const STRENGTH_PERIOD_DEFAULT = '7d';

/** The days a strength period reads: the named period's span, else the default's. */
export function strengthPeriodDays(period: string | null): number {
  return STRENGTH_PERIOD_DAYS[period ?? ''] ?? STRENGTH_PERIOD_DAYS[STRENGTH_PERIOD_DEFAULT] ?? 7;
}

/**
 * The phone's wall clock in seconds, from the browser's own: the instant in
 * epoch seconds shifted by the zone's offset, so it reads the local date and
 * time the way an activity's date is stamped.
 */
export function wallSeconds(nowMs: number, zoneOffsetMinutes: number): number {
  return nowMs / 1000 - zoneOffsetMinutes * 60;
}

/** What the engine answers a write made while the app is not in front. */
export const PHONE_LOCKED = 'phone locked';

/**
 * The key of the notice to show for a refused ask, or nothing when the page
 * has no words of its own for the refusal and the engine's text stands. The
 * edit was not made, so the page changes nothing it holds.
 */
export function writeNotice(error: unknown): ParseKeys | undefined {
  const text = error instanceof Error ? error.message : String(error);
  if (text === PHONE_LOCKED) return 'connectPage.notice.phoneLocked';
  if (text === BAD_ID_ERROR) return 'connectPage.notice.badId';
  return undefined;
}

/**
 * The words to show for a refused ask: the page's own notice when it has one,
 * else the engine's text. Every refusal the page shows goes through here, so a
 * wire token never reaches the athlete as it came off the phone.
 */
export function refusalText(error: unknown, translate: (key: ParseKeys) => string): string {
  const notice = writeNotice(error);
  if (notice) return translate(notice);
  return error instanceof Error ? error.message : String(error);
}

/** The settings the page shows, in the order the phone's settings list has them. */
export const SETTING_LABELS: readonly (readonly [key: string, label: ParseKeys])[] = [
  ['veloq-theme-preference', 'connectPage.settings.values.theme'],
  ['veloq-language-preference', 'connectPage.settings.values.language'],
  ['veloq-unit-preference', 'connectPage.settings.values.units'],
  ['veloq-primary-sport', 'connectPage.settings.values.primarySport'],
  ['veloq-wellness-smoothing', 'connectPage.settings.values.wellnessSmoothing'],
  ['veloq-route-settings', 'connectPage.settings.values.routes'],
  ['veloq-recording-preferences', 'connectPage.settings.values.recording'],
  ['veloq-experimental', 'connectPage.settings.values.experimental'],
];

/** One line of the settings view. No row can be changed from the page yet. */
/** `value` is null for a setting the phone has not set. */
export type SettingRow = {
  key: string;
  label: ParseKeys;
  value: string | null;
  editable: false;
};

const SETTING_VALUE_CHARS = 120;

/** The text a stored value is shown as; null for a value not set on the phone. */
function settingText(value: string | null | undefined): string | null {
  if (value == null) return null;
  return value.length > SETTING_VALUE_CHARS ? `${value.slice(0, SETTING_VALUE_CHARS)}…` : value;
}

/**
 * The rows of the settings view from the phone's answer: one per setting the
 * page knows, each with the value the phone holds, and none editable.
 */
export function settingRows(answer: Methods['settings.get']['result'] | undefined): SettingRow[] {
  const held = new Map((answer?.values ?? []).map((entry) => [entry.key, entry.value]));
  return SETTING_LABELS.filter(([key]) => held.has(key)).map(([key, label]) => ({
    key,
    label,
    value: settingText(held.get(key)),
    editable: false,
  }));
}

/** The linked devices, the browser that is reading marked. */
export function deviceLines(
  answer: Methods['status.linkedDevices']['result']
): { name: string; thisBrowser: boolean }[] {
  return answer.devices.map((device) => ({
    name: device.name,
    thisBrowser: device.id === answer.thisBrowser,
  }));
}
