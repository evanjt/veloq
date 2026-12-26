/**
 * Scenario: a linked connect page that finds no phone in its room asks the helper server to wake
 * the phone, with a proof it derives from the pairing secret.
 *
 * Expected behaviour: a visible page alone in its room for two seconds sends one quiet wake whose
 * id and proof are the engine's; a peer inside that time sends none; a hidden page waits until it
 * is shown; a retry of the relay inside the same wait sends no second wake; a farewell the
 * athlete caused sends none on its own; a quiet wake is repeated no sooner than every twenty
 * minutes; a copy a day old with a quiet wake unanswered for thirty seconds earns one visible
 * wake a day; a wake answered gone erases the copy and unpairs.
 */

import { readFileSync } from 'fs';
import path from 'path';

import * as copyModule from '../../../web/connect/copy';
import type { CopyStore, SealedRecord } from '../../../web/connect/copyStore';
import { ADDRESS_REDIAL_MS, step, type State } from '../../../web/connect/link';
import { createSession, type Environment } from '../../../web/connect/session';
import * as syncModule from '../../../web/connect/sync';
import * as wakeModule from '../../../web/connect/wake';

const vectors = JSON.parse(
  readFileSync(
    path.join(__dirname, '../../../modules/veloqrs/rust/veloqrs/examples/link/vectors.json'),
    'utf8'
  )
) as {
  inputs: { browserFingerprint: string; phoneFingerprint: string; secretHex: string };
  outputs: {
    wake: {
      at: number;
      id: string;
      keyHex: string;
      quietProofHex: string;
      visibleProofHex: string;
    };
  };
};
const { inputs, outputs } = vectors;
const SECRET = new Uint8Array(Buffer.from(inputs.secretHex, 'hex'));
const START_MS = outputs.wake.at * 1000;
const WAKE_URL = `https://auth.veloq.fit/link/wake/${outputs.wake.id}`;
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** Lets the promises a fired timer started settle, crypto and storage included. */
async function flush() {
  for (let i = 0; i < 12; i += 1) await new Promise((resolve) => setTimeout(resolve, 2));
}

/** Timers and a clock that move only when a test advances them. */
function fakeClock() {
  type Timer = { due: number; work: () => void };
  let at = START_MS - wakeModule.WAKE_AFTER_MS;
  let nextId = 1;
  const pending = new Map<number, Timer>();
  return {
    now: () => at,
    setTimeout: (work: () => void, ms: number) => {
      const id = nextId++;
      pending.set(id, { due: at + ms, work });
      return id;
    },
    clearTimeout: (timer: unknown) => void pending.delete(timer as number),
    async advance(ms: number) {
      const end = at + ms;
      for (;;) {
        let first: [number, Timer] | null = null;
        for (const entry of pending) {
          if (entry[1].due <= end && (first === null || entry[1].due < first[1].due)) first = entry;
        }
        if (first === null) break;
        at = first[1].due;
        pending.delete(first[0]);
        first[1].work();
        await flush();
      }
      at = end;
    },
  };
}

function memoryStore() {
  const records = new Map<string, SealedRecord>();
  const store: CopyStore = {
    get: async (name) => records.get(name),
    put: async (name, record) => void records.set(name, record),
    drop: async (name) => void records.delete(name),
    clear: async () => records.clear(),
    count: async () => records.size,
    names: async () => [...records.keys()],
  };
  return { store, records };
}

type Posted = { url: string; body: Record<string, unknown>; init: RequestInit };

/** A session with a kept link, no phone to answer, and a page that can be hidden and shown. */
async function standIn({
  visible = true,
  answer = 202,
  addresses = false,
}: { visible?: boolean; answer?: number; addresses?: boolean } = {}) {
  const clock = fakeClock();
  const { store, records } = memoryStore();
  const kept = new Map<string, unknown>([
    [
      'certificate',
      {
        expires: 1e14,
        getFingerprints: () => [
          { algorithm: 'sha-256', value: inputs.browserFingerprint.slice('sha-256 '.length) },
        ],
      },
    ],
    ['phone', inputs.phoneFingerprint],
    ['roomSecret', SECRET],
    ['renewedAt', outputs.wake.at],
    ...(addresses
      ? ([['phoneAddresses', [{ address: '192.0.2.10', port: 29170 }]]] as const)
      : // Direct connection off: the page waits in the relay room at once.
        ([['direct', false]] as const)),
  ]);
  const sockets: {
    url: string;
    readyState: number;
    onopen: (() => void) | null;
    onclose: (() => void) | null;
    onmessage: ((event: { data: string }) => void) | null;
  }[] = [];
  const dials = { count: 0 };
  class StandInSocket {
    onopen: (() => void) | null = null;
    onclose: (() => void) | null = null;
    onmessage = null;
    readyState = 0;
    constructor(readonly url: string) {
      sockets.push(this);
    }
    send() {}
    close() {
      this.readyState = 3;
    }
  }
  class StandInPeer {
    constructor() {
      dials.count += 1;
    }
    connectionState = 'new';
    iceGatheringState = 'complete';
    localDescription: { type: string; sdp: string } | null = null;
    channel = {
      readyState: 'connecting',
      bufferedAmount: 0,
      binaryType: '',
      send() {},
      close() {},
      addEventListener() {},
      removeEventListener() {},
    };
    createDataChannel() {
      return this.channel;
    }
    async createOffer() {
      return { type: 'offer', sdp: 'v=0\r\n' };
    }
    async setLocalDescription(description: { type: string; sdp: string }) {
      this.localDescription = description;
    }
    addEventListener() {}
    close() {}
  }
  const posts: Posted[] = [];
  const page = { visible, answer };
  const shown = new Set<() => void>();
  const env: Environment = {
    WebSocket: StandInSocket as unknown as typeof WebSocket,
    RTCPeerConnection: StandInPeer as unknown as typeof RTCPeerConnection,
    generateCertificate: async () => {
      throw new Error('the kept certificate is still good');
    },
    now: clock.now,
    timezoneOffset: () => 0,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    setInterval: () => 0,
    clearInterval: () => {},
    keys: {
      read: async <T>(key: string) => kept.get(key) as T | undefined,
      write: async (key: string, value: unknown) => void kept.set(key, value),
      drop: async (key: string) => void kept.delete(key),
    },
    copy: store,
    builds: async () => [],
    navigate: () => {},
    reload: async () => true,
    userAgent: 'Mozilla/5.0 (X11; Linux x86_64) Firefox/120.0',
    debug: false,
    deferred: { copy: async () => copyModule, sync: async () => syncModule },
    wake: async () => ({
      ...wakeModule,
      createWaker: (wakeEnv, view, change, dispatch, listeners) =>
        wakeModule.createWaker(wakeEnv, view, change, dispatch, listeners, {
          fetch: (async (url: string, init: RequestInit) => {
            posts.push({ url, body: JSON.parse(String(init.body)), init });
            return { status: page.answer } as Response;
          }) as unknown as typeof fetch,
          visible: () => page.visible,
          onShown: (listener) => void shown.add(listener),
        }),
    }),
  };
  const session = createSession(env);
  await session.start();
  await settle();
  const relay = () => sockets[sockets.length - 1]!;
  return {
    session,
    clock,
    posts,
    dials,
    kept,
    records,
    store,
    sockets,
    relay,
    /** The relay accepts the socket the page just opened. */
    open: async () => {
      relay().readyState = 1;
      relay().onopen?.();
      await flush();
    },
    hide: () => void (page.visible = false),
    show: async () => {
      page.visible = true;
      for (const listener of [...shown]) listener();
      await flush();
    },
    answerWith: (status: number) => void (page.answer = status),
  };
}

/** Lets promises the session started settle. */
const settle = flush;

describe('the page asks the helper server to wake the phone when it finds none in its room', () => {
  it('derives the wake id and the proof of each kind the engine does', async () => {
    const browser = inputs.browserFingerprint;
    const phone = inputs.phoneFingerprint;
    expect(await wakeModule.wakeId(SECRET, browser, phone)).toBe(outputs.wake.id);
    const key = await wakeModule.wakeKey(SECRET, browser, phone);
    expect(Buffer.from(key).toString('hex')).toBe(outputs.wake.keyHex);
    const proofOf = async (kind: 'quiet' | 'visible') =>
      Buffer.from(await wakeModule.wakeProof(key, outputs.wake.id, outputs.wake.at, kind)).toString(
        'hex'
      );
    expect(await proofOf('quiet')).toBe(outputs.wake.quietProofHex);
    expect(await proofOf('visible')).toBe(outputs.wake.visibleProofHex);
  });

  it('sends one quiet wake, carrying at, kind and proof only, after two seconds alone', async () => {
    const page = await standIn();
    await page.open();
    await page.clock.advance(wakeModule.WAKE_AFTER_MS - 1);
    expect(page.posts).toHaveLength(0);
    await page.clock.advance(1);
    expect(page.posts).toHaveLength(1);
    const [post] = page.posts;
    expect(post!.url).toBe(WAKE_URL);
    expect(post!.body).toEqual({
      at: outputs.wake.at,
      kind: 'quiet',
      proof: outputs.wake.quietProofHex,
    });
    expect(post!.init.method).toBe('POST');
    expect(post!.init.credentials).toBe('omit');
    expect(Object.keys((post!.init.headers ?? {}) as object)).toEqual(['content-type']);
  });

  it('sends the wake while the kept address is dialled again in the room', async () => {
    const page = await standIn({ addresses: true });
    await page.open();
    const first = page.dials.count;
    await page.clock.advance(wakeModule.WAKE_AFTER_MS);
    expect(page.posts).toHaveLength(1);
    await page.clock.advance(ADDRESS_REDIAL_MS);
    expect(page.dials.count).toBeGreaterThan(first);
    expect(page.session.get().state.name).toBe('waiting');
    expect(page.posts).toHaveLength(1);
    await page.clock.advance(20 * MINUTE);
    expect(page.posts).toHaveLength(1);
    page.session.resume();
    await settle();
    await page.open();
    await page.clock.advance(wakeModule.WAKE_AFTER_MS);
    expect(page.posts).toHaveLength(2);
  });

  it('sends none when a peer arrives inside the two seconds', async () => {
    const page = await standIn();
    await page.open();
    await page.clock.advance(1_000);
    page.relay().onmessage?.({ data: JSON.stringify({ type: 'peer' }) });
    await page.clock.advance(5_000);
    expect(page.posts).toHaveLength(0);
  });

  it('sends none while hidden, and one when it is first shown', async () => {
    const page = await standIn({ visible: false });
    await page.open();
    await page.clock.advance(60_000);
    expect(page.posts).toHaveLength(0);
    await page.show();
    await page.clock.advance(wakeModule.WAKE_AFTER_MS);
    expect(page.posts).toHaveLength(1);
    await page.show();
    await page.clock.advance(wakeModule.WAKE_AFTER_MS);
    expect(page.posts).toHaveLength(1);
  });

  it('sends no second wake when the relay is rejoined inside the same wait', async () => {
    const page = await standIn();
    await page.open();
    await page.clock.advance(2_000);
    expect(page.posts).toHaveLength(1);
    page.relay().onclose?.();
    await page.clock.advance(5_000);
    await page.open();
    await page.clock.advance(5_000);
    expect(page.posts).toHaveLength(1);
  });

  it('asks again only when twenty minutes have passed and the page is resumed from its rest', async () => {
    const page = await standIn();
    await page.open();
    await page.clock.advance(2_000);
    expect(page.posts).toHaveLength(1);
    await page.clock.advance(19 * MINUTE);
    expect(page.posts).toHaveLength(1);
    await page.clock.advance(MINUTE + 1);
    expect(page.posts).toHaveLength(1);
    const rested = page.sockets.length;
    page.session.resume();
    await settle();
    expect(page.sockets).toHaveLength(rested + 1);
    await page.open();
    await page.clock.advance(2_000);
    expect(page.posts.map((post) => post.body.kind)).toEqual(['quiet', 'quiet']);
  });

  it('sends none at a second open inside twenty minutes', async () => {
    const first = await standIn();
    await first.open();
    await first.clock.advance(2_000);
    expect(first.posts).toHaveLength(1);
    const second = await standIn();
    for (const [key, value] of first.kept) second.kept.set(key, value);
    await second.open();
    await second.clock.advance(5_000);
    expect(second.posts).toHaveLength(0);
  });

  it('sends none on its own after the phone said the athlete put it away', () => {
    for (const reason of ['disconnected', 'switchedOff', 'background'] as const) {
      expect(wakeModule.wakesOnItsOwn(reason)).toBe(false);
    }
    expect(wakeModule.wakesOnItsOwn('windowClosed')).toBe(true);
    expect(wakeModule.wakesOnItsOwn(undefined)).toBe(true);
    const connected: State = {
      name: 'connected',
      phone: inputs.phoneFingerprint,
      attempt: 0,
      version: 1,
      methods: [],
    };
    const left = step(connected, { type: 'farewell', reason: 'disconnected' }).state;
    expect(left).toMatchObject({ name: 'waiting', reason: 'disconnected' });
  });

  it('says a wake was sent after a 202 and leaves nothing said after a 404', async () => {
    const sent = await standIn();
    await sent.open();
    await sent.clock.advance(2_000);
    await settle();
    expect(sent.session.get().woken).toEqual({ kind: 'quiet', at: START_MS, answer: 'sent' });

    const missing = await standIn();
    missing.answerWith(404);
    await missing.open();
    await missing.clock.advance(2_000);
    await settle();
    expect(missing.posts).toHaveLength(1);
    expect(missing.session.get().woken).toBeNull();
  });

  it('sends one visible wake when the copy is a day old and the quiet wake went unanswered', async () => {
    const page = await standIn();
    await (
      await copyModule.openCopy(page.store, SECRET, page.clock.now)
    ).setPlace({
      epoch: 'e',
      revision: 1,
      owed: [],
      asOf: START_MS - DAY - 1,
    });
    await page.open();
    await page.clock.advance(2_000 + wakeModule.QUIET_UNANSWERED_MS - 1);
    expect(page.posts.map((post) => post.body.kind)).toEqual(['quiet']);
    await page.clock.advance(1);
    expect(page.posts.map((post) => post.body.kind)).toEqual(['quiet', 'visible']);
    expect(page.posts[1]!.body.proof).toMatch(/^[0-9a-f]{64}$/);
    await page.clock.advance(5 * MINUTE);
    expect(page.posts.filter((post) => post.body.kind === 'visible')).toHaveLength(1);
  });

  it('sends a visible wake when the athlete presses the button, and one per press', async () => {
    const page = await standIn();
    await page.open();
    await page.clock.advance(2_000);
    page.session.wakePhone();
    await settle();
    page.session.wakePhone();
    await settle();
    expect(page.posts.map((post) => post.body.kind)).toEqual(['quiet', 'visible', 'visible']);
    expect(page.posts[1]!.body.proof).toBe(outputs.wake.visibleProofHex);
  });

  it('joins the room and sends one visible wake when pressed after a disconnect', async () => {
    const page = await standIn();
    await page.open();
    page.session.dispatch({ type: 'farewell', reason: 'disconnected' });
    await settle();
    const before = page.sockets.length;
    page.session.wakePhone();
    await settle();
    expect(page.sockets).toHaveLength(before + 1);
    expect(page.posts).toHaveLength(0);
    await page.open();
    expect(page.posts.map((post) => post.body.kind)).toEqual(['visible']);
    // The proof covers the time of the wake, which is not the shared vector's, so it is derived at that time.
    const key = await wakeModule.wakeKey(
      SECRET,
      inputs.browserFingerprint,
      inputs.phoneFingerprint
    );
    const proof = await wakeModule.wakeProof(
      key,
      outputs.wake.id,
      Number(page.posts[0]!.body.at),
      'visible'
    );
    expect(page.posts[0]!.body.proof).toBe(Buffer.from(proof).toString('hex'));
  });

  it('says so when the helper server refuses a visible wake', async () => {
    const page = await standIn();
    await page.open();
    page.answerWith(429);
    page.session.wakePhone();
    await settle();
    expect(page.session.get().woken?.answer).toBe('refused');
  });

  it('erases the copy and unpairs when the wake is answered gone, and not for another refusal', async () => {
    const refused = await standIn();
    await (
      await copyModule.openCopy(refused.store, SECRET, refused.clock.now)
    ).setPlace({
      epoch: 'e',
      revision: 1,
      owed: [],
      asOf: START_MS,
    });
    refused.answerWith(404);
    await refused.open();
    await refused.clock.advance(2_000);
    await settle();
    expect(refused.records.size).toBeGreaterThan(0);
    expect(refused.session.get().state.name).toBe('waiting');

    const gone = await standIn();
    await (
      await copyModule.openCopy(gone.store, SECRET, gone.clock.now)
    ).setPlace({
      epoch: 'e',
      revision: 1,
      owed: [],
      asOf: START_MS,
    });
    gone.answerWith(410);
    await gone.open();
    await gone.clock.advance(2_000);
    await settle();
    expect(gone.records.size).toBe(0);
    expect(gone.kept.has('roomSecret')).toBe(false);
    expect(gone.session.get().state).toMatchObject({ name: 'inviting', notice: 'removed' });
  });
});
