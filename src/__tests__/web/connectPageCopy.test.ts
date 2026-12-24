/**
 * Scenario: the connect page keeps every answer it reads on the computer, sealed under a key
 * derived from the pairing secret, and shows a held answer on open before the phone answers.
 *
 * Expected behaviour: a page opened with a kept link and nothing on the other end draws the held
 * answer without opening a data channel. Nothing of an answer is readable in the store, a store
 * opened under another secret finds nothing, a read that carries the time is found again the next
 * day, a live read is never kept, the phone's answer replaces the held one in memory and in the
 * store, and a damaged record is dropped rather than thrown.
 */

import { readFileSync } from 'fs';
import path from 'path';
import zlib from 'zlib';

import { copyKey, openCopy, type Copy } from '../../../web/connect/copy';
import type { CopyStore, SealedRecord } from '../../../web/connect/copyStore';
import { screenAsk } from '../../../web/connect/fitness';
import { PAGE_PROTOCOL, resultDigest, wireOf } from '../../../web/connect/link';
import { feedPageAsk } from '../../../web/connect/feedReads';
import { createClient, type Channel } from '../../../web/connect/client';
import { QueryClient, type Transport } from '../../../web/connect/query';
import * as copyModule from '../../../web/connect/copy';
import type { Recent } from '../../../web/connect/palette';
import {
  createSession,
  type Environment,
  type Session,
  type TabNote,
} from '../../../web/connect/session';
import * as syncModule from '../../../web/connect/sync';

const SECRET = new Uint8Array(32).fill(9);
const OTHER_SECRET = new Uint8Array(32).fill(4);
const PHONE = 'sha-256 BB:BB';
const FEED_ASK = feedPageAsk({ families: [], needle: '' }, 0);
const FEED_ANSWER = {
  cards: [
    { id: 'i101', name: 'Lantern Ridge loop' },
    { id: 'i102', name: 'Quarry steps' },
  ],
  total: 2,
};

/** A store of sealed records in memory, standing in for IndexedDB. */
function memoryStore() {
  const records = new Map<string, SealedRecord>();
  let gets = 0;
  const store: CopyStore = {
    get: async (name) => {
      gets += 1;
      return records.get(name);
    },
    put: async (name, record) => {
      records.set(name, record);
    },
    drop: async (name) => {
      records.delete(name);
    },
    clear: async () => {
      records.clear();
    },
    count: async () => records.size,
    names: async () => [...records.keys()],
  };
  return { store, records, gets: () => gets };
}

/** Everything a record holds, as text, so a test can look for an answer's words in it. */
function recordText(record: SealedRecord): string {
  return JSON.stringify(record, (_key, value: unknown) =>
    value instanceof Uint8Array || value instanceof ArrayBuffer
      ? Buffer.from(value instanceof ArrayBuffer ? new Uint8Array(value) : value).toString('latin1')
      : value
  );
}

const vectors = JSON.parse(
  readFileSync(
    path.join(__dirname, '../../../modules/veloqrs/rust/veloqrs/examples/link/vectors.json'),
    'utf8'
  )
) as { inputs: { resultText: string }; outputs: { resultDigest: string } };

async function settle(condition: () => boolean) {
  const until = Date.now() + 2_000;
  while (!condition() && Date.now() < until) {
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
}

/** A browser's plain storage, where an earlier build left the recent items readable. */
function plainStorage(initial: Record<string, string>) {
  const items = new Map(Object.entries(initial));
  return {
    athlete: { forget: () => items.delete('veloq-connect-recent') },
    has: (key: string) => items.has(key),
    text: () => JSON.stringify([...items]),
  };
}

const RECENT: Recent = {
  id: 'activity:demo-home',
  kind: 'activity',
  label: 'Home to school',
  route: { screen: 'activity', id: 'demo-home', query: [] },
};

/** A session with a kept link whose phone never answers, over `store`. */
function standInSession(
  store: CopyStore,
  options: {
    renewedAt?: number;
    now?: number;
    onDrop?: (key: string) => unknown;
    athlete?: Environment['athlete'];
    certificateExpires?: number;
    kept?: Map<string, unknown>;
    tabs?: Environment['tabs'];
  } = {}
) {
  const kept =
    options.kept ??
    new Map<string, unknown>([
      [
        'certificate',
        {
          expires: options.certificateExpires ?? 1e12,
          getFingerprints: () => [{ algorithm: 'sha-256', value: 'AA:AA' }],
        },
      ],
      ['phone', PHONE],
      ['roomSecret', SECRET],
      ['renewedAt', options.renewedAt ?? 1],
      // Direct connection off: the page waits in the relay room at once.
      ['direct', false],
    ]);
  const peers: unknown[] = [];
  const sockets: unknown[] = [];
  class StandInSocket {
    onopen = null;
    onclose = null;
    onmessage = null;
    constructor(readonly url: string) {
      sockets.push(this);
    }
    send() {}
    close() {}
  }
  class StandInPeer {
    constructor() {
      peers.push(this);
    }
    createDataChannel() {
      throw new Error('no phone is there to open a channel to');
    }
    close() {}
  }
  const env: Environment = {
    WebSocket: StandInSocket as unknown as typeof WebSocket,
    RTCPeerConnection: StandInPeer as unknown as typeof RTCPeerConnection,
    generateCertificate: async () => {
      if (options.certificateExpires === undefined) {
        throw new Error('the kept certificate is still good');
      }
      return {
        expires: 1e12,
        getFingerprints: () => [{ algorithm: 'sha-256', value: 'CC:CC' }],
      } as unknown as RTCCertificate;
    },
    now: () => options.now ?? 2_000_000,
    timezoneOffset: () => 0,
    setTimeout: () => 0,
    clearTimeout: () => {},
    setInterval: () => 0,
    clearInterval: () => {},
    keys: {
      read: async <T>(key: string) => kept.get(key) as T | undefined,
      write: async (key: string, value: unknown) => {
        kept.set(key, value);
      },
      drop: async (key: string) => {
        options.onDrop?.(key);
        kept.delete(key);
      },
    },
    copy: store,
    ...(options.athlete ? { athlete: options.athlete } : {}),
    builds: async () => [],
    navigate: () => {},
    reload: async () => true,
    userAgent: 'Mozilla/5.0 (X11; Linux x86_64) Firefox/120.0',
    debug: false,
    deferred: { copy: async () => copyModule, sync: async () => syncModule },
    ...(options.tabs ? { tabs: options.tabs } : {}),
  };
  return { session: createSession(env), peers, sockets, kept };
}

/** A transport whose phone has not said hello until `hello` is called, and answers from `answers`. */
function standInPhone(answers: Map<string, unknown>) {
  let listed: string[] | null = null;
  const asked: string[] = [];
  const transport: Transport = {
    methods: () => listed,
    ask: async (method) => {
      asked.push(method);
      if (!answers.has(method)) throw new Error(`no answer for ${method}`);
      return answers.get(method);
    },
  };
  return {
    transport,
    asked,
    hello(methods: string[]) {
      listed = methods;
    },
  };
}

/** The query layer reading through `copy`, and a wait for every call it made of the copy. */
function readingThrough(copy: Copy, transport: Transport) {
  const pending: Promise<unknown>[] = [];
  const track = <T>(work: Promise<T>) => {
    pending.push(work);
    return work;
  };
  const queries = new QueryClient(transport, {
    read: (method, args) => track(copy.read(method, args)),
    write: (method, args, data) => track(copy.write(method, args, data)),
    owe: (method, args) => track(copy.owe(method, args)),
    refuse: (method) => track(copy.refuse(method)),
  });
  /** Resolves once the copy has finished every call made of it so far, and any they led to. */
  const idle = async () => {
    let seen = -1;
    while (seen !== pending.length) {
      seen = pending.length;
      await Promise.allSettled(pending);
      await new Promise((resolve) => setImmediate(resolve));
    }
  };
  return { queries, idle };
}

describe('a page with a kept link shows what it holds before the phone answers', () => {
  it('draws a held feed page and opens no data channel', async () => {
    const { store } = memoryStore();
    await (await openCopy(store, SECRET, () => 1_000)).write('feed.page', FEED_ASK, FEED_ANSWER);

    const { session, peers } = standInSession(store);
    const view = session.queries.observe('feed.page', FEED_ASK);
    const stop = view.subscribe(() => {});
    await session.start();
    await settle(() => view.getSnapshot().data !== undefined);

    expect(view.getSnapshot().data).toEqual(FEED_ANSWER);
    expect(view.getSnapshot().kept).toBe(1_000);
    expect(view.getSnapshot().loading).toBe(false);
    expect(session.get().state.name).not.toBe('connected');
    expect(peers).toHaveLength(0);
    stop();
  });
});

describe('a page with a kept copy is drawn while the phone is away', () => {
  it('holds the page once the start opens a copy with a kept place', async () => {
    const { store } = memoryStore();
    const copy = await openCopy(store, SECRET, () => 1_000);
    await copy.write('feed.page', FEED_ASK, FEED_ANSWER);
    await copy.setPlace({ epoch: 'e1', revision: 4, owed: [], asOf: 1_000 });

    const { session, peers } = standInSession(store);
    await session.start();
    await settle(() => session.get().held);

    expect(session.get().held).toBe(true);
    expect(session.get().state.name).toBe('waiting');
    expect(session.sync.get().asOf).toBe(1_000);
    expect(peers).toHaveLength(0);
  });

  it('holds nothing while the copy has no kept place, so the link banner is drawn', async () => {
    const { store } = memoryStore();
    await (await openCopy(store, SECRET, () => 1_000)).write('feed.page', FEED_ASK, FEED_ANSWER);

    const { session } = standInSession(store);
    await session.start();
    await session.recents.read();
    await new Promise((resolve) => setTimeout(resolve, 5));

    expect(session.sync.get().asOf).toBeNull();
    expect(session.get().held).toBe(false);
  });

  it('lets the hold go when the athlete pairs afresh', async () => {
    const { store } = memoryStore();
    const copy = await openCopy(store, SECRET, () => 1_000);
    await copy.setPlace({ epoch: 'e1', revision: 4, owed: [], asOf: 1_000 });

    const { session } = standInSession(store);
    await session.start();
    await settle(() => session.get().held);
    session.dispatch({ type: 'forget' });
    await settle(() => !session.get().held);

    expect(session.get().held).toBe(false);
  });
});

describe('the store holds nothing of an answer in the clear', () => {
  it('seals the answer, its method and its key, and names the record by neither', async () => {
    const { store, records } = memoryStore();
    const copy = await openCopy(store, SECRET, () => 1_000);
    await copy.write('feed.page', FEED_ASK, FEED_ANSWER);

    expect(records.size).toBe(1);
    const [[name, record]] = [...records];
    const text = `${name} ${recordText(record)}`;
    for (const word of ['Lantern', 'Quarry', 'i101', 'feed.page', 'feed', 'needle', 'cards']) {
      expect(text).not.toContain(word);
    }
    expect(name).not.toContain(copyKey('feed.page', FEED_ASK));
  });

  it('reads nothing back under another pairing secret', async () => {
    const { store, records } = memoryStore();
    await (await openCopy(store, SECRET, () => 1_000)).write('feed.page', FEED_ASK, FEED_ANSWER);
    const other = await openCopy(store, OTHER_SECRET, () => 1_000);
    expect(await other.read('feed.page', FEED_ASK)).toBeUndefined();

    // The same record put under the other secret's name is not opened either, and is dropped.
    const [record] = [...records.values()];
    const otherName = await other.nameOf('feed.page', FEED_ASK);
    records.set(otherName, record);
    expect(await other.read('feed.page', FEED_ASK)).toBeUndefined();
    expect(records.has(otherName)).toBe(false);
  });

  it('reads back what it wrote under the same secret, with the time it was read', async () => {
    const { store } = memoryStore();
    await (await openCopy(store, SECRET, () => 1_000)).write('feed.page', FEED_ASK, FEED_ANSWER);
    const again = await openCopy(store, SECRET, () => 9_000);
    const held = await again.read('feed.page', FEED_ASK);
    expect(held?.data).toEqual(FEED_ANSWER);
    expect(held?.readAt).toBe(1_000);
  });
});

describe('a read that carries the time is found again later', () => {
  it('finds the fitness screen asked one day under the same ask made the next', async () => {
    const { store } = memoryStore();
    const copy = await openCopy(store, SECRET, () => 1_000);
    const monday = screenAsk(new Date(2026, 2, 2, 9, 15));
    const tuesday = screenAsk(new Date(2026, 2, 3, 18, 40));
    expect(tuesday.params).not.toEqual(monday.params);

    await copy.write(monday.method, monday.params, { form: [1, 2, 3] });
    const held = await copy.read(tuesday.method, tuesday.params);
    expect(held?.data).toEqual({ form: [1, 2, 3] });
  });

  it('keeps the arguments that are not the time in the key', () => {
    const monday = screenAsk(new Date(2026, 2, 2, 9, 15));
    const tuesday = screenAsk(new Date(2026, 2, 3, 18, 40));
    expect(copyKey(monday.method, monday.params)).toBe(copyKey(tuesday.method, tuesday.params));
    expect(
      copyKey(monday.method, { ...monday.params, spanDays: [7] } as typeof monday.params)
    ).not.toBe(copyKey(monday.method, monday.params));
    expect(copyKey('feed.page', FEED_ASK)).not.toBe(
      copyKey('feed.page', { ...FEED_ASK, offset: 100 })
    );
  });
});

describe('a live read is never kept', () => {
  it('writes nothing for the sync status, through the query layer', async () => {
    const { store, records } = memoryStore();
    const copy = await openCopy(store, SECRET, () => 1_000);
    const phone = standInPhone(new Map([['status.sync', { running: false }]]));
    phone.hello(['status.sync']);
    const { queries, idle } = readingThrough(copy, phone.transport);
    expect(await queries.fetch('status.sync', {} as never)).toEqual({ running: false });
    await idle();
    expect(records.size).toBe(0);
  });

  it('writes nothing for a write method or a method the manifest does not list', async () => {
    const { store, records } = memoryStore();
    const copy = await openCopy(store, SECRET, () => 1_000);
    await copy.write('section.rename', { id: 's1', name: 'x' }, { ok: true });
    await copy.write('no.such', {}, { ok: true });
    expect(records.size).toBe(0);
  });
});

describe('the phone answer replaces a held one', () => {
  it('shows the held answer, then the new one, and the store then holds the new one', async () => {
    const { store } = memoryStore();
    const copy = await openCopy(store, SECRET, () => 1_000);
    await copy.write('feed.page', FEED_ASK, FEED_ANSWER);

    const fresh = { cards: [{ id: 'i103', name: 'Harbour sprint' }], total: 1 };
    const phone = standInPhone(new Map([['feed.page', fresh]]));
    const { queries, idle } = readingThrough(copy, phone.transport);
    const view = queries.observe('feed.page', FEED_ASK);
    const stop = view.subscribe(() => {});
    await settle(() => view.getSnapshot().data !== undefined);
    expect(view.getSnapshot().data).toEqual(FEED_ANSWER);
    expect(view.getSnapshot().kept).toBe(1_000);
    expect(phone.asked).toEqual([]);

    phone.hello(['feed.page']);
    queries.connected();
    await settle(() => (view.getSnapshot().data as unknown) === fresh);
    expect(view.getSnapshot().data).toBe(fresh);
    expect(view.getSnapshot().kept).toBeUndefined();

    await idle();
    const held = await copy.read('feed.page', FEED_ASK);
    expect(held?.data).toEqual(fresh);
    expect(held?.digest).toBe(await resultDigest(JSON.stringify(fresh)));
    stop();
  });

  it('keeps the reply bytes as they crossed the link and the digest of its result text', async () => {
    const sent: string[] = [];
    const channel: Channel = {
      readyState: 'open',
      binaryType: 'blob',
      send: (text) => void sent.push(text),
      onmessage: null,
    };
    const client = createClient(channel);
    client.speak(PAGE_PROTOCOL);
    const asked = client.ask('feed.page', FEED_ASK);
    const resultText = vectors.inputs.resultText;
    const envelope = new TextEncoder().encode(`{"id":1,"result":${resultText}}`);
    const gzipped = new Uint8Array(zlib.gzipSync(envelope));
    const frame = new Uint8Array(10 + gzipped.length);
    const view = new DataView(frame.buffer);
    view.setUint8(0, 1);
    view.setUint8(1, 1 | 2);
    view.setUint32(2, 1);
    view.setUint32(6, 0);
    frame.set(gzipped, 10);
    await client.settle(frame);
    const result = await asked;

    const wire = wireOf(result);
    expect(wire?.gzip).toBe(true);
    expect(Buffer.from(wire?.body ?? []).equals(Buffer.from(gzipped))).toBe(true);

    const { store } = memoryStore();
    const copy = await openCopy(store, SECRET, () => 1_000);
    await copy.write('feed.page', FEED_ASK, result, wire);
    const held = await copy.read('feed.page', FEED_ASK);
    expect(held?.data).toEqual(JSON.parse(resultText));
    expect(held?.digest).toBe(vectors.outputs.resultDigest);
  });

  it('writes an optimistic update through and puts the held answer back when refused', async () => {
    const { store } = memoryStore();
    const copy = await openCopy(store, SECRET, () => 1_000);
    const phone = standInPhone(new Map<string, unknown>([['feed.page', FEED_ANSWER]]));
    phone.hello(['feed.page', 'activity.rename']);
    const { queries, idle } = readingThrough(copy, phone.transport);
    await queries.fetch('feed.page', FEED_ASK);
    await idle();

    const renamed = (held: typeof FEED_ANSWER) => ({
      ...held,
      cards: held.cards.map((card) => (card.id === 'i101' ? { ...card, name: 'Renamed' } : card)),
    });
    let refuse: (error: Error) => void = () => {};
    phone.transport.ask = (method) =>
      method === 'activity.rename'
        ? new Promise((_resolve, reject) => {
            refuse = reject;
          })
        : Promise.resolve(FEED_ANSWER);
    const writing = queries
      .write('activity.rename' as never, { id: 'i101', name: 'Renamed' } as never, {
        optimistic: [
          {
            method: 'feed.page',
            args: FEED_ASK,
            update: renamed as never,
          },
        ],
      })
      .catch(() => 'refused');
    await idle();
    expect((await copy.read('feed.page', FEED_ASK))?.data).toEqual(renamed(FEED_ANSWER));

    refuse(new Error('the phone is locked'));
    expect(await writing).toBe('refused');
    await idle();
    expect((await copy.read('feed.page', FEED_ASK))?.data).toEqual(FEED_ANSWER);
  });

  it('marks a held answer owed when a write invalidates it', async () => {
    const { store } = memoryStore();
    const copy = await openCopy(store, SECRET, () => 1_000);
    const phone = standInPhone(
      new Map<string, unknown>([
        ['feed.page', FEED_ANSWER],
        ['activity.rename', null],
      ])
    );
    phone.hello(['feed.page', 'activity.rename']);
    const { queries, idle } = readingThrough(copy, phone.transport);
    await queries.fetch('feed.page', FEED_ASK);
    await idle();
    expect((await copy.read('feed.page', FEED_ASK))?.owed).toBe(false);

    await queries.write('activity.rename' as never, { id: 'i101' } as never, {
      invalidates: ['feed.page'],
    });
    await idle();
    expect((await copy.read('feed.page', FEED_ASK))?.owed).toBe(true);
  });
});

describe('a record the page cannot open is dropped', () => {
  it('reads a damaged record as absent and drops it, without throwing', async () => {
    const { store, records } = memoryStore();
    const copy = await openCopy(store, SECRET, () => 1_000);
    await copy.write('feed.page', FEED_ASK, FEED_ANSWER);
    const [[name, record]] = [...records];
    const sealed = new Uint8Array(record.sealed);
    sealed[sealed.length - 1] ^= 0xff;
    records.set(name, { ...record, sealed });

    await expect(copy.read('feed.page', FEED_ASK)).resolves.toBeUndefined();
    expect(records.has(name)).toBe(false);
  });

  it('shows nothing held for a damaged record, through the query layer', async () => {
    const { store, records } = memoryStore();
    const copy = await openCopy(store, SECRET, () => 1_000);
    await copy.write('feed.page', FEED_ASK, FEED_ANSWER);
    const [[name, record]] = [...records];
    records.set(name, { ...record, nonce: new Uint8Array(12) });

    const { queries, idle } = readingThrough(copy, standInPhone(new Map()).transport);
    const view = queries.observe('feed.page', FEED_ASK);
    const stop = view.subscribe(() => {});
    await idle();
    expect(records.has(name)).toBe(false);
    expect(view.getSnapshot().data).toBeUndefined();
    expect(view.getSnapshot().error).toBeNull();
    stop();
  });
});

describe('ending a link erases the copy before the pairing secret is dropped', () => {
  async function linkedWithAnswers() {
    const held = memoryStore();
    await (
      await openCopy(held.store, SECRET, () => 1_000)
    ).write('feed.page', FEED_ASK, FEED_ANSWER);
    expect(held.records.size).toBe(1);
    const stand = standInSession(held.store);
    await stand.session.start();
    return { ...held, ...stand };
  }

  it('erase empties the store and reads it back empty', async () => {
    const { store, records } = memoryStore();
    const copy = await openCopy(store, SECRET, () => 1_000);
    await copy.write('feed.page', FEED_ASK, FEED_ANSWER);
    await copy.erase();
    expect(records.size).toBe(0);
  });

  it('erase fails when the store still holds a record afterwards', async () => {
    const { store } = memoryStore();
    store.clear = async () => {};
    await (await openCopy(store, SECRET, () => 1_000)).write('feed.page', FEED_ASK, FEED_ANSWER);
    const copy = await openCopy(store, SECRET, () => 1_000);
    await expect(copy.erase()).rejects.toThrow();
  });

  it('unlinking leaves no answer in the store', async () => {
    const { session, records } = await linkedWithAnswers();
    session.unlink();
    await settle(() => records.size === 0);
    expect(records.size).toBe(0);
  });

  it('a lapsed link leaves no answer in the store', async () => {
    const { session, records } = await linkedWithAnswers();
    session.dispatch({ type: 'lapsed' });
    await settle(() => records.size === 0);
    expect(records.size).toBe(0);
  });

  it('a link already lapsed at start leaves no answer in the store', async () => {
    const held = memoryStore();
    await (
      await openCopy(held.store, SECRET, () => 1_000)
    ).write('feed.page', FEED_ASK, FEED_ANSWER);
    const stand = standInSession(held.store, { renewedAt: 1, now: 3e9 });
    await stand.session.start();
    await settle(() => held.records.size === 0);
    expect(held.records.size).toBe(0);
  });

  it('drops the secret only after the store is empty', async () => {
    const held = memoryStore();
    await (
      await openCopy(held.store, SECRET, () => 1_000)
    ).write('feed.page', FEED_ASK, FEED_ANSWER);
    const seen: number[] = [];
    const stand = standInSession(held.store, {
      onDrop: (key) => key === 'roomSecret' && seen.push(held.records.size),
    });
    await stand.session.start();
    stand.session.unlink();
    await settle(() => seen.length > 0);
    expect(seen).toEqual([0]);
  });
});

describe('a farewell the athlete caused is not undone by the copy', () => {
  it('keeps the page not held through a long wait', async () => {
    const { store } = memoryStore();
    const copy = await openCopy(store, SECRET, () => 1_000);
    await copy.setPlace({ epoch: 'e1', revision: 4, owed: [], asOf: 1_000 });
    const { session } = standInSession(store);
    await session.start();
    await settle(() => session.get().held);
    session.dispatch({ type: 'farewell', reason: 'disconnected' });
    expect(session.get().held).toBe(false);
    session.dispatch({ type: 'stillWaiting' });
    expect(session.get().held).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(session.get().held).toBe(false);
  });
});

describe('the keep-a-copy switch', () => {
  async function linked() {
    const held = memoryStore();
    await (
      await openCopy(held.store, SECRET, () => 1_000)
    ).write('feed.page', FEED_ASK, FEED_ANSWER);
    const stand = standInSession(held.store);
    await stand.session.start();
    return { ...held, ...stand };
  }

  it('erases at once when turned off, and keeps the link', async () => {
    const { session, records, kept } = await linked();
    await session.setKeepsCopy(false);
    expect(records.size).toBe(0);
    expect(await session.keepsCopy()).toBe(false);
    expect(kept.get('phone')).toBe(PHONE);
    expect(kept.get('roomSecret')).toBe(SECRET);
  });

  it('shows nothing held and stores nothing while off, through the query layer', async () => {
    const { session, records } = await linked();
    await session.setKeepsCopy(false);
    const view = session.queries.observe('feed.page', FEED_ASK);
    const stop = view.subscribe(() => {});
    await new Promise((resolve) => setTimeout(resolve, 20));
    stop();
    expect(view.getSnapshot().data).toBeUndefined();
    expect(records.size).toBe(0);
  });

  it('stays off for the next visit', async () => {
    const { store, records, kept } = await linked().then(async (stand) => {
      await stand.session.setKeepsCopy(false);
      return stand;
    });
    const again = standInSession(store);
    again.kept.set('keepCopy', kept.get('keepCopy'));
    await again.session.start();
    await (await openCopy(store, SECRET, () => 1_000)).write('feed.page', FEED_ASK, FEED_ANSWER);
    const view = again.session.queries.observe('feed.page', FEED_ASK);
    const stop = view.subscribe(() => {});
    await new Promise((resolve) => setTimeout(resolve, 20));
    stop();
    expect(view.getSnapshot().data).toBeUndefined();
    expect(records.size).toBe(1);
  });

  it('opens a copy again when turned back on', async () => {
    const { session } = await linked();
    await session.setKeepsCopy(false);
    await session.setKeepsCopy(true);
    expect(await session.keepsCopy()).toBe(true);
  });

  it('writes nothing for a read that settles after the copy was erased', async () => {
    const { store, records } = memoryStore();
    const copy = await openCopy(store, SECRET, () => 1_000);
    const settling = copy.write('feed.page', FEED_ASK, FEED_ANSWER);
    await copy.erase();
    await settling;
    expect(records.size).toBe(0);
  });
});

/** Two tabs of one browser: one key store, one copy store, and notes passed between them. */
function twoTabs() {
  const held = memoryStore();
  const kept = new Map<string, unknown>([
    [
      'certificate',
      { expires: 1e12, getFingerprints: () => [{ algorithm: 'sha-256', value: 'AA:AA' }] },
    ],
    ['phone', PHONE],
    ['roomSecret', SECRET],
    ['renewedAt', 1],
    // Direct connection off: each tab waits in the relay room at once.
    ['direct', false],
  ]);
  const listeners: ((note: TabNote) => void)[] = [];
  const tab = (index: number): Environment['tabs'] => ({
    post: (note) =>
      listeners.forEach((heard, at) => {
        if (at !== index) heard(note);
      }),
    listen: (heard) => {
      listeners[index] = heard;
    },
  });
  const first = standInSession(held.store, { kept, tabs: tab(0) });
  const second = standInSession(held.store, { kept, tabs: tab(1) });
  return { ...held, kept, first, second };
}

describe('two tabs of one browser', () => {
  it('turning the copy off in one closes the copy the other holds', async () => {
    const { first, second, records, store } = twoTabs();
    await (await openCopy(store, SECRET, () => 1_000)).write('feed.page', FEED_ASK, FEED_ANSWER);
    await first.session.start();
    await second.session.start();
    await first.session.setKeepsCopy(false);
    await settle(() => records.size === 0);
    await (await openCopy(store, SECRET, () => 1_000)).write('feed.page', FEED_ASK, FEED_ANSWER);
    const view = second.session.queries.observe('feed.page', FEED_ASK);
    const stop = view.subscribe(() => {});
    await new Promise((resolve) => setTimeout(resolve, 20));
    stop();
    expect(view.getSnapshot().data).toBeUndefined();
  });

  it('unlinking in one leaves the other unpaired', async () => {
    const { first, second } = twoTabs();
    await first.session.start();
    await second.session.start();
    first.session.unlink();
    await settle(() => second.session.get().state.name === 'inviting');
    expect(second.session.get().state.name).toBe('inviting');
  });

  it('a start with the copy off empties the store', async () => {
    const held = memoryStore();
    await (
      await openCopy(held.store, SECRET, () => 1_000)
    ).write('feed.page', FEED_ASK, FEED_ANSWER);
    const stand = standInSession(held.store);
    stand.kept.set('keepCopy', false);
    await stand.session.start();
    expect(held.records.size).toBe(0);
  });
});

describe('the palette recent items go with the copy', () => {
  async function linkedWithRecents(plain: Record<string, string> = {}) {
    const held = memoryStore();
    await (
      await openCopy(held.store, SECRET, () => 1_000)
    ).write('feed.page', FEED_ASK, FEED_ANSWER);
    const storage = plainStorage(plain);
    const stand = standInSession(held.store, { athlete: storage.athlete });
    await stand.session.start();
    return { ...held, ...stand, storage };
  }

  async function sealedRecents(held: ReturnType<typeof memoryStore>, secret = SECRET) {
    return (await openCopy(held.store, secret, () => 1)).recents();
  }

  it('seals the recent items in the copy, readable only under the pairing secret', async () => {
    const { session, storage, store, records } = await linkedWithRecents();
    session.recents.write([RECENT]);
    await settle(() => records.size > 1);
    expect(await session.recents.read()).toEqual([RECENT]);
    expect(await sealedRecents({ store } as ReturnType<typeof memoryStore>)).toEqual([RECENT]);
    expect(await sealedRecents({ store } as ReturnType<typeof memoryStore>, OTHER_SECRET)).toEqual(
      []
    );
    expect(storage.text()).not.toContain('Home to school');
    for (const record of records.values())
      expect(recordText(record)).not.toContain('Home to school');
  });

  it.each([
    ['unlinking', (session: Session) => session.unlink()],
    [
      'a removal on the phone',
      (session: Session) => session.dispatch({ type: 'farewell', reason: 'removed' }),
    ],
    ['a lapsed link', (session: Session) => session.dispatch({ type: 'lapsed' })],
    ['the keep-a-copy switch turned off', (session: Session) => void session.setKeepsCopy(false)],
  ])('%s erases the sealed recent items with the copy', async (_name, end) => {
    const held = await linkedWithRecents();
    held.session.recents.write([RECENT]);
    await settle(() => held.records.size > 1);
    end(held.session);
    await settle(() => held.records.size === 0);
    expect(held.records.size).toBe(0);
    expect(await held.session.recents.read()).toEqual([]);
  });

  it('writes no recent item while the copy is off', async () => {
    const { session, records } = await linkedWithRecents();
    await session.setKeepsCopy(false);
    session.recents.write([RECENT]);
    expect(await session.recents.read()).toEqual([]);
    expect(records.size).toBe(0);
  });

  it('drops the plain key an earlier build left, at the next start', async () => {
    const { storage } = await linkedWithRecents({
      'veloq-connect-recent': JSON.stringify([RECENT]),
    });
    expect(storage.has('veloq-connect-recent')).toBe(false);
  });

  it('drops the plain key left behind when a page starts with the copy off', async () => {
    const storage = plainStorage({ 'veloq-connect-recent': JSON.stringify([RECENT]) });
    const stand = standInSession(memoryStore().store, { athlete: storage.athlete });
    stand.kept.set('keepCopy', false);
    await stand.session.start();
    expect(storage.has('veloq-connect-recent')).toBe(false);
  });
});

describe('a read the phone refuses for lack of a right', () => {
  const REFUSED = new Error('not permitted: this device has no read scope');

  it('drops that method held answers and no other', async () => {
    const { store, records } = memoryStore();
    const copy = await openCopy(store, SECRET, () => 1_000);
    await copy.write('feed.page', FEED_ASK, FEED_ANSWER);
    await copy.write('feed.page', feedPageAsk({ families: [], needle: 'x' }, 0), FEED_ANSWER);
    await copy.write('settings.get', {}, { units: 'metric' });
    const before = records.size;
    await copy.refuse('feed.page');
    expect(records.size).toBe(before - 2);
    expect(await copy.read('settings.get', {})).toBeDefined();
    expect(await copy.read('feed.page', FEED_ASK)).toBeUndefined();
  });

  it('asks the copy to drop through the query layer, and keeps nothing of it afterwards', async () => {
    const { store, records } = memoryStore();
    const copy = await openCopy(store, SECRET, () => 1_000);
    await copy.write('feed.page', FEED_ASK, FEED_ANSWER);
    const transport: Transport = {
      methods: () => ['feed.page'],
      ask: async () => {
        throw REFUSED;
      },
    };
    const { queries, idle } = readingThrough(copy, transport);
    await queries.fetch('feed.page', FEED_ASK).catch(() => undefined);
    await idle();
    expect(records.size).toBe(0);
    await copy.write('feed.page', FEED_ASK, FEED_ANSWER);
    expect(records.size).toBe(0);
  });

  it('does not drop for an ordinary failure', async () => {
    const { store, records } = memoryStore();
    const copy = await openCopy(store, SECRET, () => 1_000);
    await copy.write('feed.page', FEED_ASK, FEED_ANSWER);
    const transport: Transport = {
      methods: () => ['feed.page'],
      ask: async () => {
        throw new Error('database is locked');
      },
    };
    const { queries, idle } = readingThrough(copy, transport);
    await queries.fetch('feed.page', FEED_ASK).catch(() => undefined);
    await idle();
    expect(records.size).toBe(1);
  });
});
