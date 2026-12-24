/**
 * The page's half of a wake: what it derives from the pairing secret, when it asks the helper
 * server to wake the phone, and what the answer means. Loaded when a wake is first due, so the
 * page's first paint does not carry it. It keeps its own byte helpers rather than importing the
 * link's: a value imported from there splits the link's chunk and adds to the first open.
 */

import type { Copy } from './copy';
import type { Event, Farewell } from './link';
import type { Environment, Snapshot } from './session';
import { relayOrigin, wakeUrl } from './relay';

/** The kept keys holding when a quiet and a visible wake were last asked for, in milliseconds. */
const WAKE_QUIET_AT = 'wakeQuietAt';
const WAKE_VISIBLE_AT = 'wakeVisibleAt';

/**
 * Whether the page may ask for a wake on its own after the phone left for `reason`. The athlete
 * put the phone away by disconnecting, switching off or leaving the app, so only a press asks then.
 */
export function wakesOnItsOwn(reason: Farewell | undefined): boolean {
  return reason !== 'disconnected' && reason !== 'switchedOff' && reason !== 'background';
}

/** How long the page is alone in its relay room before it asks the phone to wake. */
export const WAKE_AFTER_MS = 2_000;
/** The least time between two quiet wakes, which is what a phone is promised background pushes at. */
const QUIET_EVERY_MS = 20 * 60_000;
/** How long a quiet wake may go unanswered before the page says the phone did not answer. */
export const QUIET_UNANSWERED_MS = 30_000;
/** A copy older than this earns a visible wake when the quiet one went unanswered. */
const COPY_STALE_MS = 24 * 60 * 60_000;
/** The least time between two visible wakes the page asks for on its own. */
const VISIBLE_EVERY_MS = 24 * 60 * 60_000;

const encoder = new TextEncoder();

/** `quiet` syncs the copy with no sign on the phone; `visible` is a notification the athlete sees. */
export type WakeKind = 'quiet' | 'visible';

/** What the page knows of the wake it sent: its kind, when, and whether the phone has answered. */
export type Woken = { kind: WakeKind; at: number; answer: 'sent' | 'unanswered' | 'refused' };

/** What the helper server's answer means to the page. */
export type WakeResult = 'sent' | 'gone' | 'refused';

const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');

function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

async function hmac(key: Uint8Array, bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
  const signing = await crypto.subtle.importKey(
    'raw',
    key as Uint8Array<ArrayBuffer>,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  return new Uint8Array(await crypto.subtle.sign('HMAC', signing, bytes));
}

/** An HMAC under the pairing secret of a label and both fingerprints, each fingerprint behind its length. */
async function labelled(
  secret: Uint8Array<ArrayBuffer>,
  label: string,
  browser: string,
  phone: string
): Promise<Uint8Array> {
  const body = lengthPrefixed([browser, phone]);
  const bytes = new Uint8Array(encoder.encode(label).length + body.length);
  bytes.set(encoder.encode(label));
  bytes.set(body, bytes.length - body.length);
  return hmac(secret, bytes);
}

/** The id of the link the helper server knows, which names neither the room nor the secret. */
export async function wakeId(
  secret: Uint8Array<ArrayBuffer>,
  browser: string,
  phone: string
): Promise<string> {
  return base64url(await labelled(secret, 'veloq link wake id', browser, phone));
}

/** The key that proves a wake request; the phone gives it to the helper server, the page never sends it. */
export async function wakeKey(
  secret: Uint8Array<ArrayBuffer>,
  browser: string,
  phone: string
): Promise<Uint8Array> {
  return labelled(secret, 'veloq link wake key', browser, phone);
}

function lengthPrefixed(parts: string[]): Uint8Array<ArrayBuffer> {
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

/** The proof of a wake for `id` made at `at` (Unix seconds) of `kind`, covered so a relay cannot change it. */
export async function wakeProof(
  key: Uint8Array,
  id: string,
  at: number,
  kind: WakeKind
): Promise<Uint8Array> {
  return hmac(key, lengthPrefixed(['veloq link wake', id, String(at), kind]));
}

/**
 * Ask the helper server to wake the phone. The request carries no credential and no cookie, and
 * holds `at`, `kind` and the proof only: never the wake key or the room.
 */
async function sendWake(
  fetcher: typeof fetch,
  secret: Uint8Array<ArrayBuffer>,
  browser: string,
  phone: string,
  kind: WakeKind,
  nowMs: number
): Promise<WakeResult> {
  const id = await wakeId(secret, browser, phone);
  const at = Math.floor(nowMs / 1000);
  const proof = hex(await wakeProof(await wakeKey(secret, browser, phone), id, at, kind));
  try {
    const answer = await fetcher(wakeUrl(relayOrigin()) + id, {
      method: 'POST',
      credentials: 'omit',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ at, kind, proof }),
    });
    if (answer.status === 202) return 'sent';
    if (answer.status === 410) return 'gone';
  } catch {
    // No network is the same as no answer: the page carries on as before.
  }
  return 'refused';
}

/** Whether a quiet wake is due: none was sent in the last twenty minutes. */
function quietDue(lastQuietAt: number | undefined, now: number): boolean {
  return lastQuietAt === undefined || now - lastQuietAt >= QUIET_EVERY_MS;
}

/**
 * Whether the page asks for a visible wake on its own: the copy is more than a day old, a quiet
 * wake has gone unanswered, and none was asked for in the last day.
 */
function visibleDue(facts: {
  asOf: number | null;
  quietUnanswered: boolean;
  lastVisibleAt: number | undefined;
  now: number;
}): boolean {
  const { asOf, quietUnanswered, lastVisibleAt, now } = facts;
  if (!quietUnanswered || asOf === null || now - asOf <= COPY_STALE_MS) return false;
  return lastVisibleAt === undefined || now - lastVisibleAt >= VISIBLE_EVERY_MS;
}

/**
 * What the waker reads of the session each time it looks: the page, the relay socket (the page is
 * in its room while it is open), this browser's fingerprint and the copy of the phone's answers.
 */
export type WakerView = [
  page: Snapshot,
  socket: WebSocket | null,
  fingerprint: string,
  copy: Promise<Copy | null>,
];

/** The browser APIs a wake reaches. */
export interface WakePlatform {
  fetch: typeof fetch;
  /** Whether the tab is on view. */
  visible: () => boolean;
  /** Calls `listener` each time the tab comes into view. */
  onShown: (listener: () => void) => void;
}

const browserPlatform = (): WakePlatform => ({
  fetch: (input, init) => fetch(input, init),
  visible: () => document.visibilityState === 'visible',
  onShown: (listener) =>
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') listener();
    }),
});

export interface Waker {
  /** The relay room is open, or the tab came into view: ask after the quiet of two seconds. */
  opened: () => void;
  /** The athlete pressed the button: one visible wake. */
  press: () => void;
}

/**
 * The wake the page asks for while it waits, and what it says of it. The session hands over what
 * it reads (`view`), how it changes the page (`change`), the dispatch a removal arrives through
 * (a `removed` farewell) and its change listeners, to which the waker adds the one that ends a
 * wake when the wait does.
 */
export function createWaker(
  env: Pick<Environment, 'keys' | 'now' | 'setTimeout' | 'clearTimeout'>,
  view: () => WakerView,
  change: (next: Partial<Snapshot>) => void,
  dispatch: (event: Event) => void,
  listeners: Set<() => void>,
  platform: WakePlatform = browserPlatform()
): Waker {
  const page = () => view()[0];
  let timer: unknown = null;
  let answer: unknown = null;
  let busy = false;

  const clear = (held: unknown) => {
    if (held !== null) env.clearTimeout(held);
    return null;
  };

  function arm(ms: number) {
    timer = clear(timer);
    timer = env.setTimeout(() => {
      timer = null;
      void askQuiet();
    }, ms);
  }

  const waiting = () => page().state.name === 'waiting' && view()[1]?.readyState === 1;
  /** The athlete put the phone away: only a press asks then. */
  const ownWake = () => {
    const { state } = page();
    return state.name !== 'waiting' || wakesOnItsOwn(state.reason);
  };
  const show = (woken: Woken | null) => change({ woken });
  const ready = () => waiting() && platform.visible();

  async function askQuiet() {
    if (busy || !ownWake() || !ready()) return;
    busy = true;
    try {
      const now = env.now();
      if (!quietDue(await env.keys.read<number>(WAKE_QUIET_AT), now)) return;
      await env.keys.write(WAKE_QUIET_AT, now);
      await send('quiet');
      // While the tab stays in view the page asks again when the clock allows it.
      arm(QUIET_EVERY_MS);
    } finally {
      busy = false;
    }
  }

  async function send(kind: WakeKind) {
    const [phone, secret] = await Promise.all([
      env.keys.read<string>('phone'),
      env.keys.read<Uint8Array<ArrayBuffer>>('roomSecret'),
    ]);
    if (!phone || !secret || !waiting()) return;
    const at = env.now();
    const result = await sendWake(platform.fetch, secret, view()[2], phone, kind, at);
    if (result === 'gone') {
      dispatch({ type: 'farewell', reason: 'removed' });
      return;
    }
    // The server refuses a second visible wake inside a day: the athlete who pressed is told.
    if (result === 'refused' && kind === 'visible' && waiting()) {
      show({ kind, at, answer: 'refused' });
      return;
    }
    if (result !== 'sent' || !waiting()) return;
    show({ kind, at, answer: 'sent' });
    answer = clear(answer);
    answer = env.setTimeout(() => {
      answer = null;
      void unanswered(kind);
    }, QUIET_UNANSWERED_MS);
  }

  /** The phone has not answered in time: say so, and where the copy is a day old ask for a visible wake. */
  async function unanswered(kind: WakeKind) {
    const { woken } = page();
    if (!waiting() || woken === null || woken.kind !== kind) return;
    show({ ...woken, answer: 'unanswered' });
    if (kind !== 'quiet' || !ownWake() || !ready()) return;
    const now = env.now();
    const due = visibleDue({
      asOf: (await (await view()[3])?.place())?.asOf ?? null,
      quietUnanswered: true,
      lastVisibleAt: await env.keys.read<number>(WAKE_VISIBLE_AT),
      now,
    });
    if (!due) return;
    await env.keys.write(WAKE_VISIBLE_AT, now);
    await send('visible');
  }

  // Leaving the wait ends what was said of a wake and the timers that would ask again.
  listeners.add(() => {
    const { state } = page();
    // An unlinked page keeps no record of when it asked.
    if (state.name === 'unpaired' || state.name === 'inviting') {
      void env.keys.drop(WAKE_QUIET_AT);
      void env.keys.drop(WAKE_VISIBLE_AT);
    }
    if (state.name === 'waiting') return;
    timer = clear(timer);
    answer = clear(answer);
    if (page().woken !== null) show(null);
  });

  // A tab restored in the background asks when it is first looked at, never before.
  platform.onShown(() => {
    if (waiting()) arm(WAKE_AFTER_MS);
  });

  return {
    opened: () => arm(WAKE_AFTER_MS),
    press() {
      if (!waiting()) return;
      void (async () => {
        await env.keys.write(WAKE_VISIBLE_AT, env.now());
        await send('visible');
      })();
    },
  };
}
