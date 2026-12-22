/**
 * The wake rules of the link relay.
 *
 * A linked browser asks the relay to wake its phone with a proof it makes under
 * a key the phone registered. The relay holds one record per link: the key, the
 * phone's push token and platform, when the record lapses and how many wakes it
 * has sent lately. The record names no athlete, no room and no address. Every
 * refusal that could say whether a link exists is the same answer.
 *
 * These are pure functions over a store and a sender, so the worker only wires
 * them and a test drives them without the Workers runtime.
 */

import { equalBytes } from '../secrets';
import { silentPush } from '../pushMessages';
/** How far a proof's `at` may sit from the relay's clock, in seconds. */
export const WAKE_SKEW_SECS = 120;

/** How long a link lives, so a record is never kept longer. */
export const LINK_LIFETIME_SECS = 30 * 86_400;

/** How long a push may wait for the phone, in seconds. */
export const PUSH_TTL_SECS = 60;

export type WakeKind = 'quiet' | 'visible';
export type WakePlatform = 'ios' | 'android';

/** A wake allowance: at most `max` wakes in any `span` seconds. */
interface Window {
  span: number;
  max: number;
}

export const WAKE_LIMITS: Record<WakeKind, readonly Window[]> = {
  quiet: [
    { span: 60, max: 2 },
    { span: 3600, max: 6 },
  ],
  visible: [{ span: 86_400, max: 1 }],
};

export interface WakeRecord {
  /** The wake key, 32 bytes as lowercase hex. */
  key: string;
  token: string;
  platform: WakePlatform;
  /** Unix seconds. */
  expires: number;
  /** When each admitted wake was made, Unix seconds, within its longest window. */
  spent: Record<WakeKind, number[]>;
}

/** What a removed record leaves: its key and nothing else, until it would have lapsed. */
export interface WakeMarker {
  key: string;
  expires: number;
  removed: true;
}

export type WakeState = WakeRecord | WakeMarker;

export interface WakeStore {
  get(): Promise<WakeState | undefined>;
  put(state: WakeState): Promise<void>;
  delete(): Promise<void>;
  /** Wakes the object at `at` (Unix milliseconds) to drop what it holds. */
  setAlarm(at: number): Promise<void>;
}

export type PushOutcome = 'sent' | 'unregistered' | 'failed';
export type SendPush = (
  message: Record<string, unknown>,
  platform: WakePlatform
) => Promise<PushOutcome>;

export interface WakeRequest {
  method: string;
  id: string;
  body: string;
}

export interface WakeAnswer {
  status: number;
  body: string;
}

/** An opaque id the phone and the browser derive between them. */
const WAKE_ID = /^[A-Za-z0-9_-]{22,128}$/;
const HEX_KEY = /^[0-9a-f]{64}$/;
const HEX_PROOF = /^[0-9a-f]{64}$/;
const PUSH_TOKEN = /^Expo(nent)?PushToken\[[A-Za-z0-9_-]{1,128}\]$/;
const MAX_BODY = 2048;

const NOT_FOUND: WakeAnswer = { status: 404, body: 'Not found' };
const BAD_REQUEST: WakeAnswer = { status: 400, body: 'Bad request' };
const GONE: WakeAnswer = { status: 410, body: 'Gone' };
const TOO_MANY: WakeAnswer = { status: 429, body: 'Too many requests' };

export function isWakeId(id: string): boolean {
  return WAKE_ID.test(id);
}

function parseObject(body: string): Record<string, unknown> | null {
  if (body.length === 0 || body.length > MAX_BODY) return null;
  try {
    const parsed: unknown = JSON.parse(body);
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** Compares two strings without stopping at the first difference. */
export function sameSecret(a: string, b: string): boolean {
  return equalBytes(new TextEncoder().encode(a), new TextEncoder().encode(b));
}

function fromHex(hex: string): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i += 1) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}

/** The bytes a proof covers: the label, the id, `at` and the kind, each behind its length. */
function proofMessage(id: string, at: number, kind: WakeKind): Uint8Array<ArrayBuffer> {
  const encoder = new TextEncoder();
  const fields = ['veloq link wake', id, String(at), kind].map((field) => encoder.encode(field));
  const out = new Uint8Array(fields.reduce((sum, field) => sum + 4 + field.length, 0));
  const view = new DataView(out.buffer);
  let offset = 0;
  for (const field of fields) {
    view.setUint32(offset, field.length);
    out.set(field, offset + 4);
    offset += 4 + field.length;
  }
  return out;
}

async function proves(
  keyHex: string,
  proofHex: string,
  id: string,
  at: number,
  kind: WakeKind
): Promise<boolean> {
  const key = await crypto.subtle.importKey(
    'raw',
    fromHex(keyHex),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['verify']
  );
  return crypto.subtle.verify('HMAC', key, fromHex(proofHex), proofMessage(id, at, kind));
}

/**
 * Spends one wake of `kind` at `now`: the history with it added, or null when a
 * window is already full. Entries older than the longest window are dropped.
 */
export function spend(history: readonly number[], kind: WakeKind, now: number): number[] | null {
  const windows = WAKE_LIMITS[kind];
  const longest = Math.max(...windows.map((window) => window.span));
  const kept = history.filter((at) => at > now - longest);
  for (const { span, max } of windows) {
    if (kept.filter((at) => at > now - span).length >= max) return null;
  }
  return [...kept, now];
}

/** The Expo message for one wake. It carries the event, the wake id and the kind, and no more. */
export function wakeMessage(
  record: Pick<WakeRecord, 'token' | 'platform'>,
  id: string,
  kind: WakeKind
): Record<string, unknown> {
  const data = { event_type: 'LINK_WAKE', wake: id, kind };
  if (record.platform === 'ios') {
    if (kind === 'visible') {
      return {
        to: record.token,
        title: 'Veloq',
        body: 'A linked browser is asking to connect',
        data,
        priority: 'high',
        mutableContent: true,
        ttl: PUSH_TTL_SECS,
      };
    }
    return { ...silentPush(record.token, data, 'ios'), ttl: PUSH_TTL_SECS };
  }
  return { to: record.token, data, priority: 'high', ttl: PUSH_TTL_SECS };
}

/** The state still in force at `now`, dropping one that has lapsed. */
async function current(store: WakeStore, nowSecs: number): Promise<WakeState | undefined> {
  const state = await store.get();
  if (state === undefined) return undefined;
  if (state.expires <= nowSecs) {
    await store.delete();
    return undefined;
  }
  return state;
}

function isRecord(state: WakeState | undefined): state is WakeRecord {
  return state !== undefined && !('removed' in state);
}

async function register(body: string, nowSecs: number, store: WakeStore): Promise<WakeAnswer> {
  const fields = parseObject(body);
  if (
    fields === null ||
    typeof fields.key !== 'string' ||
    !HEX_KEY.test(fields.key) ||
    typeof fields.token !== 'string' ||
    !PUSH_TOKEN.test(fields.token) ||
    (fields.platform !== 'ios' && fields.platform !== 'android') ||
    typeof fields.expires !== 'number' ||
    !Number.isFinite(fields.expires)
  ) {
    return BAD_REQUEST;
  }
  const expires = Math.min(Math.floor(fields.expires), nowSecs + LINK_LIFETIME_SECS);
  if (expires <= nowSecs) return BAD_REQUEST;
  const existing = await current(store, nowSecs);
  if (existing !== undefined && !sameSecret(existing.key, fields.key)) {
    return { status: 409, body: 'Conflict' };
  }
  const spent = isRecord(existing) ? existing.spent : { quiet: [], visible: [] };
  await store.put({
    key: fields.key,
    token: fields.token,
    platform: fields.platform,
    expires,
    spent,
  });
  await store.setAlarm(expires * 1000);
  return { status: 204, body: '' };
}

async function remove(body: string, nowSecs: number, store: WakeStore): Promise<WakeAnswer> {
  const fields = parseObject(body);
  if (fields === null || typeof fields.key !== 'string') return BAD_REQUEST;
  const existing = await current(store, nowSecs);
  if (!isRecord(existing) || !sameSecret(existing.key, fields.key)) return NOT_FOUND;
  await store.put({ key: existing.key, expires: existing.expires, removed: true });
  return { status: 204, body: '' };
}

async function wake(
  id: string,
  body: string,
  nowMs: number,
  store: WakeStore,
  send: SendPush
): Promise<WakeAnswer> {
  const fields = parseObject(body);
  if (
    fields === null ||
    typeof fields.at !== 'number' ||
    !Number.isInteger(fields.at) ||
    (fields.kind !== 'quiet' && fields.kind !== 'visible') ||
    typeof fields.proof !== 'string' ||
    !HEX_PROOF.test(fields.proof)
  ) {
    return BAD_REQUEST;
  }
  const nowSecs = Math.floor(nowMs / 1000);
  const state = await current(store, nowSecs);
  if (state === undefined) return NOT_FOUND;
  if (Math.abs(nowSecs - fields.at) > WAKE_SKEW_SECS) return NOT_FOUND;
  if (!(await proves(state.key, fields.proof, id, fields.at, fields.kind))) return NOT_FOUND;
  if (!isRecord(state)) return GONE;

  const history = spend(state.spent[fields.kind], fields.kind, nowSecs);
  if (history === null) return TOO_MANY;
  await store.put({ ...state, spent: { ...state.spent, [fields.kind]: history } });

  const outcome = await send(wakeMessage(state, id, fields.kind), state.platform);
  if (outcome === 'unregistered') {
    await store.delete();
    return { status: 502, body: 'Push refused' };
  }
  if (outcome === 'failed') return { status: 502, body: 'Push failed' };
  return { status: 202, body: '' };
}

/** Answers one request for a wake id. The worker has already checked the id and limited the address. */
export async function handleWake(
  request: WakeRequest,
  nowMs: number,
  store: WakeStore,
  send: SendPush
): Promise<WakeAnswer> {
  const nowSecs = Math.floor(nowMs / 1000);
  switch (request.method) {
    case 'PUT':
      return register(request.body, nowSecs, store);
    case 'DELETE':
      return remove(request.body, nowSecs, store);
    case 'POST':
      return wake(request.id, request.body, nowMs, store, send);
    default:
      return { status: 405, body: 'Method not allowed' };
  }
}

/**
 * The origins a wake answer allows by default: the deployed connect page, and the address
 * `veloq connect` serves its copy on at its default port (127.0.0.1 and localhost, port 29171).
 * A custom port is not listed, so that copy reads without waking the phone.
 */
export const WAKE_ORIGINS: readonly string[] = [
  'https://veloq.fit',
  'http://127.0.0.1:29171',
  'http://localhost:29171',
];

/**
 * The origins a wake answer allows: the deployed page's, and any the operator of a relay lists
 * (comma-separated, each a bare `http(s)` origin) for a page served from their own host. Anything
 * else in the list is dropped rather than widened.
 */
export function wakeOrigins(configured: string | undefined): string[] {
  const origins = [...WAKE_ORIGINS];
  for (const entry of (configured ?? '').split(',')) {
    const origin = entry.trim();
    if (!/^https?:\/\/[^/\s*]+$/.test(origin) || origins.includes(origin)) continue;
    origins.push(origin);
  }
  return origins;
}
