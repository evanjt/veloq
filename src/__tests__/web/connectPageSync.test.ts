/**
 * Scenario: the connect page keeps its copy of the library up with the phone through the
 * phone's change feed, asking only what moved, newest activity first, and taking up a pass a
 * dropped connection cut short.
 *
 * Expected behaviour: a pass asks `sync.changes` once from the revision the copy holds, asks with
 * the held digest only the answers that read a moved domain or are about a changed item, drops
 * a removed activity's answers, and leaves every other activity's stored series alone. A `same`
 * answer keeps the sealed bytes and moves their revision. What a cut pass still owed is asked by
 * the next connection and nothing it answered is asked again. A reset empties the copy and fills
 * it newest activity first, never while a read on screen is waiting, and only one tab asks.
 */

import { activityReads } from '../../../web/connect/activity';
import { createClient, type Channel } from '../../../web/connect/client';
import { copyKey, openCopy, type Copy } from '../../../web/connect/copy';
import type { CopyStore, SealedRecord } from '../../../web/connect/copyStore';
import { SAME } from '../../../web/connect/link';
import { feedPageAsk } from '../../../web/connect/feedReads';
import { routeReads } from '../../../web/connect/routesDetail';
import { pageOpening, queryFor } from '../../../web/connect/routesList';
import { sectionReads } from '../../../web/connect/sectionDetail';
import { readKey } from '../../../web/connect/query';
import type { FfiLinkChanges } from '../../../web/connect/schema';
import { createSync, type Sync, type SyncDeps } from '../../../web/connect/sync';

const SECRET = new Uint8Array(32).fill(7);
const EPOCH = 'b1d0c0ffee';
const LIST_ASK = feedPageAsk({ families: [], needle: '' }, 0);
const WELLNESS_ASK = { oldest: '2026-01-01', newest: '2026-03-01' };

function memoryStore() {
  const records = new Map<string, SealedRecord>();
  const store: CopyStore = {
    get: async (name) => records.get(name),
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
  return { store, records };
}

const sha256 = async (text: string) =>
  Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))).toString(
    'hex'
  );

async function settle(condition: () => boolean) {
  const until = Date.now() + 5_000;
  while (!condition() && Date.now() < until) {
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
}

/** The list answer naming `ids`, newest first. */
const listOf = (ids: string[]) => ({
  cards: ids.map((id) => ({ id, name: `Ride ${id}` })),
  matchedCount: ids.length,
  hasMore: false,
  previews: [],
  familyCounts: [],
  rows: [],
});

/** The routes screen answer of a library with no route or section. */
const emptyLists = () => ({
  groups: [],
  sections: [],
  hasMoreGroups: false,
  hasMoreSections: false,
});

/** Every read a library of `ids` answers, each answer naming its read and `version`. */
function answersFor(ids: string[], version: string, speaks: { speaks(v: number): boolean }) {
  const answers = new Map<string, unknown>();
  answers.set(readKey('feed.page', LIST_ASK), listOf(ids));
  answers.set(readKey('routes.screen', queryFor(pageOpening(), 0)), emptyLists());
  answers.set(readKey('fitness.wellness', WELLNESS_ASK), { days: [], version: 'calm' });
  answers.set(readKey('sections.names', {}), { names: ['Gorse climb'] });
  for (const id of ids) {
    for (const read of activityReads(speaks, id)) {
      answers.set(readKey(read.method, read.args), { of: `${read.method} ${id}`, version });
    }
  }
  return answers;
}

type Asked = { method: string; args: object; have: string | undefined };

/**
 * A phone that keeps a feed: it answers `sync.changes` from `changes`, and every other read from
 * `answers`, `same` when the ask names the digest of the answer it would give.
 */
function scriptedPhone(answers: Map<string, unknown>, changes: (asked: object) => FfiLinkChanges) {
  const asked: Asked[] = [];
  let gate: ((one: Asked) => Promise<void>) | null = null;
  const phone = {
    speaks: (version: number) => version <= 4,
    lists: () => true,
    async ask(method: string, args: object, have?: string) {
      const one = { method, args, have };
      asked.push(one);
      if (gate) await gate(one);
      if (method === 'sync.changes') return changes(args);
      const key = readKey(method, args);
      if (!answers.has(key)) throw new Error(`no answer for ${key}`);
      const answer = answers.get(key);
      if (have !== undefined && have === (await sha256(JSON.stringify(answer)))) return SAME;
      return answer;
    },
  };
  return {
    phone,
    asked,
    /** Hold or refuse asks: `hold` runs before each answer. */
    gate(hold: (one: Asked) => Promise<void>) {
      gate = hold;
    },
    reads: () => asked.filter((one) => one.method !== 'sync.changes'),
  };
}

/** The query layer as the sync sees it, with nothing on screen unless a test says so. */
function standInQueries(phone: SyncDeps['phone']) {
  let idle: Promise<void> = Promise.resolve();
  const invalidated: string[] = [];
  const queries: SyncDeps['queries'] = {
    watching: () => false,
    fetch: (method, args) => phone.ask(method, args),
    settle: () => {},
    invalidate: (matcher) => {
      invalidated.push(String(typeof matcher));
    },
    whenWatchedIdle: () => idle,
  };
  return {
    queries,
    /** A read on screen waits until the returned function is called. */
    holdOnScreen() {
      let release = () => {};
      idle = new Promise<void>((resolve) => {
        release = resolve;
      });
      return () => {
        idle = Promise.resolve();
        release();
      };
    },
  };
}

/** A copy over `store` holding every answer of `answers`, at `revision` of `epoch`. */
async function seeded(store: CopyStore, answers: Map<string, unknown>, revision: number) {
  const copy = await openCopy(store, SECRET, () => 1_000);
  for (const [key, answer] of answers) {
    const space = key.indexOf(' ');
    const method = key.slice(0, space);
    const args = JSON.parse(key.slice(space + 1)) as object;
    await copy.write(method, args, answer, undefined, revision);
  }
  await copy.setPlace({ epoch: EPOCH, revision, owed: [], asOf: 500 });
  return copy;
}

function syncOver(copy: Copy, phone: SyncDeps['phone'], queries: SyncDeps['queries']) {
  return createSync({ copy: async () => copy, phone, queries, now: () => 9_000 });
}

async function passOf(sync: Sync) {
  sync.connected();
  await settle(() => !sync.get().running);
}

const SPEAKS = { speaks: (version: number) => version <= 4 };

/** The copy at revision 10 holds i3, i2 and i1; at 12 the phone changed i2 and removed i1. */
async function libraryAtTwelve() {
  const { store, records } = memoryStore();
  const before = answersFor(['i3', 'i2', 'i1'], 'old', SPEAKS);
  const copy = await seeded(store, before, 10);
  const after = answersFor(['i3', 'i2'], 'old', SPEAKS);
  after.set(readKey('feed.page', LIST_ASK), listOf(['i3', 'i2']));
  for (const read of activityReads(SPEAKS, 'i2')) {
    after.set(readKey(read.method, read.args), { of: `${read.method} i2`, version: 'new' });
  }
  const scripted = scriptedPhone(after, (asked) => {
    const { revision } = asked as { revision: number };
    return revision === 12
      ? { epoch: EPOCH, revision: 12, reset: false, domains: [], changed: {}, gone: {} }
      : {
          epoch: EPOCH,
          revision: 12,
          reset: false,
          domains: ['activities'],
          changed: { activities: ['i2'] },
          gone: { activities: ['i1'] },
        };
  });
  return { store, records, copy, scripted };
}

const nameOf = (one: { method: string; args: object }) =>
  `${one.method} ${one.args && (one.args as { id?: string }).id}`;

describe('a pass asks only what moved since the revision the copy holds', () => {
  it('asks the feed once, then with the held digest only what reads a moved domain or the changed activity', async () => {
    const { copy, scripted } = await libraryAtTwelve();
    const { queries } = standInQueries(scripted.phone);
    await passOf(syncOver(copy, scripted.phone, queries));

    const feedAsks = scripted.asked.filter((one) => one.method === 'sync.changes');
    expect(feedAsks).toEqual([
      { method: 'sync.changes', args: { epoch: EPOCH, revision: 10 }, have: undefined },
    ]);
    const reads = scripted.reads();
    expect(reads.every((one) => typeof one.have === 'string')).toBe(true);
    expect(new Set(reads.map(nameOf))).toEqual(
      new Set([
        'feed.page undefined',
        'routes.screen undefined',
        'activity.intervals i2',
        'activity.detail i2',
        'activity.record i2',
        'activity.summary i2',
        'activity.exerciseSets i2',
        'activity.neighbours i2',
        'activity.intervals i3',
        'activity.detail i3',
        'activity.summary i3',
        'activity.exerciseSets i3',
        'activity.neighbours i3',
      ])
    );
    expect(reads).toHaveLength(13);
    // Another activity's stored series and record, and reads of unmoved domains, are left.
    expect(reads.some((one) => one.method === 'activity.streams')).toBe(false);
    expect(reads.some((one) => one.method === 'fitness.wellness')).toBe(false);
    expect(reads.some((one) => one.method === 'sections.names')).toBe(false);
  });

  it('drops every answer about the removed activity, its series with it', async () => {
    const { copy, scripted } = await libraryAtTwelve();
    const { queries } = standInQueries(scripted.phone);
    await passOf(syncOver(copy, scripted.phone, queries));
    for (const read of activityReads(SPEAKS, 'i1')) {
      expect(await copy.read(read.method, read.args)).toBeUndefined();
    }
    const kept = await copy.read('activity.detail', { id: 'i2' });
    expect(kept?.data).toEqual({ of: 'activity.detail i2', version: 'new' });
    expect(kept?.revision).toBe(12);
    const place = await copy.place();
    expect(place).toEqual({ epoch: EPOCH, revision: 12, owed: [], asOf: 9_000 });
  });

  it('keeps the sealed bytes of a same answer and moves it to the new revision', async () => {
    const { copy, scripted, records } = await libraryAtTwelve();
    const name = await copy.nameOf('activity.detail', { id: 'i3' });
    const sealed = records.get(name)?.sealed;
    const { queries } = standInQueries(scripted.phone);
    await passOf(syncOver(copy, scripted.phone, queries));
    expect(scripted.reads().some((one) => nameOf(one) === 'activity.detail i3')).toBe(true);
    expect(records.get(name)?.sealed).toBe(sealed);
    expect(records.get(name)?.revision).toBe(12);
    expect((await copy.read('activity.detail', { id: 'i3' }))?.owed).toBe(false);
  });

  vaultIt('asks nothing at a phone that keeps no feed', async () => {
    const { copy, scripted } = await libraryAtTwelve();
    const phone = { ...scripted.phone, speaks: (version: number) => version <= 3 };
    const { queries } = standInQueries(phone);
    await passOf(syncOver(copy, phone, queries));
    expect(scripted.asked).toEqual([]);
  });
});

describe('a pass cut short is taken up by the next connection', () => {
  it('asks the second connection only what the first left unanswered', async () => {
    const { copy, scripted } = await libraryAtTwelve();
    const { queries } = standInQueries(scripted.phone);
    const sync = syncOver(copy, scripted.phone, queries);
    const answered: string[] = [];
    let reads = 0;
    scripted.gate(async (one) => {
      if (one.method === 'sync.changes') return;
      reads += 1;
      if (reads > 6) {
        sync.disconnected();
        throw new Error('hung up');
      }
      answered.push(`${nameOf(one)} ${JSON.stringify(one.args)}`);
    });
    await passOf(sync);
    expect(answered).toHaveLength(6);
    const owed = (await copy.place())?.owed ?? [];
    expect(owed).toHaveLength(7);

    const second = scripted.asked.length;
    scripted.gate(async () => {});
    await passOf(sync);
    const asks = scripted.asked.slice(second);
    expect(asks[0]).toMatchObject({ method: 'sync.changes', args: { epoch: EPOCH, revision: 12 } });
    const again = asks.slice(1).map((one) => `${nameOf(one)} ${JSON.stringify(one.args)}`);
    expect(again).toHaveLength(7);
    expect(again.filter((one) => answered.includes(one))).toEqual([]);
    expect(new Set(asks.slice(1).map((one) => copyKey(one.method, one.args)))).toEqual(
      new Set(owed)
    );
    expect((await copy.place())?.owed).toEqual([]);
  });
});

describe('a copy of another library is emptied and filled again', () => {
  async function resetLibrary() {
    const { store } = memoryStore();
    const copy = await seeded(store, answersFor(['i9'], 'old', SPEAKS), 40);
    const scripted = scriptedPhone(answersFor(['i3', 'i2', 'i1'], 'new', SPEAKS), () => ({
      epoch: 'f00dfeed',
      revision: 3,
      reset: true,
      domains: [],
      changed: {},
      gone: {},
    }));
    return { store, copy, scripted };
  }

  it('drops what it held and asks every activity newest first', async () => {
    const { store, copy, scripted } = await resetLibrary();
    const { queries } = standInQueries(scripted.phone);
    await passOf(syncOver(copy, scripted.phone, queries));

    expect(await copy.read('sections.names', {})).toBeUndefined();
    expect(await copy.read('activity.detail', { id: 'i9' })).toBeUndefined();
    const reads = scripted.reads();
    expect(reads[0]?.method).toBe('feed.page');
    const firstOf = (id: string) =>
      reads.findIndex((one) => (one.args as { id?: string }).id === id);
    expect(firstOf('i3')).toBeLessThan(firstOf('i2'));
    expect(firstOf('i2')).toBeLessThan(firstOf('i1'));
    expect(
      reads.filter((one) => one.method !== 'feed.page' && one.method !== 'routes.screen')
    ).toHaveLength(21);
    expect(await copy.place()).toMatchObject({ epoch: 'f00dfeed', revision: 3, owed: [] });
    // Every activity read is held, plus the two lists and the place.
    expect(await store.count()).toBe(24);
  });

  it('keeps each route and section the lists name, through the reads their pages ask', async () => {
    const { store } = memoryStore();
    const copy = await seeded(store, answersFor(['i9'], 'old', SPEAKS), 40);
    const answers = answersFor(['i3'], 'new', SPEAKS);
    answers.set(readKey('routes.screen', queryFor(pageOpening(), 0)), {
      ...emptyLists(),
      groups: [{ groupId: 'r1' }],
      sections: [{ id: 's1' }],
    });
    const reads = [...routeReads(SPEAKS, 'r1'), ...sectionReads(SPEAKS, 's1')];
    for (const read of reads) {
      answers.set(readKey(read.method, read.args), { of: `${read.method} ${nameOf(read)}` });
    }
    const scripted = scriptedPhone(answers, () => ({
      epoch: 'f00dfeed',
      revision: 3,
      reset: true,
      domains: [],
      changed: {},
      gone: {},
    }));
    const { queries } = standInQueries(scripted.phone);
    await passOf(syncOver(copy, scripted.phone, queries));

    expect(reads.map((read) => read.method)).toEqual([
      'route.detail',
      'route.performance',
      'route.attempts',
      'section.detail',
      'section.performance',
      'section.history',
    ]);
    for (const read of reads) {
      expect((await copy.read(read.method as never, read.args as never))?.data).toEqual({
        of: `${read.method} ${nameOf(read)}`,
      });
    }
  });

  it('sends no fill ask while a read on screen is waiting', async () => {
    const { copy, scripted } = await resetLibrary();
    const stand = standInQueries(scripted.phone);
    const release = stand.holdOnScreen();
    const sync = syncOver(copy, scripted.phone, stand.queries);
    sync.connected();
    await settle(() => scripted.reads().length > 0);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(scripted.reads().map((one) => one.method)).toEqual(['feed.page', 'routes.screen']);
    expect(sync.get().fill).toBe(21);
    release();
    await settle(() => !sync.get().running);
    expect(scripted.reads()).toHaveLength(23);
    expect(sync.get().fill).toBe(0);
  });
});

describe('one tab syncs the copy', () => {
  it('asks from the tab holding the lock and none from the other', async () => {
    const waiting: (() => Promise<void>)[] = [];
    let held = false;
    const lock = (hold: () => Promise<void>) => {
      const take = () => {
        held = true;
        void hold().then(() => {
          held = false;
          waiting.shift()?.();
        });
      };
      if (held) waiting.push(async () => take());
      else take();
    };
    const first = await libraryAtTwelve();
    const second = await libraryAtTwelve();
    const one = createSync({
      copy: async () => first.copy,
      phone: first.scripted.phone,
      queries: standInQueries(first.scripted.phone).queries,
      now: () => 9_000,
      lock,
    });
    const other = createSync({
      copy: async () => second.copy,
      phone: second.scripted.phone,
      queries: standInQueries(second.scripted.phone).queries,
      now: () => 9_000,
      lock,
    });
    one.connected();
    other.connected();
    await settle(() => !one.get().running && first.scripted.asked.length > 0);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(first.scripted.asked.length).toBeGreaterThan(0);
    expect(second.scripted.asked).toEqual([]);
    expect(other.get().holder).toBe(false);
    expect(other.active()).toBe(false);

    one.close();
    await settle(() => !other.get().running && second.scripted.asked.length > 0);
    expect(other.get().holder).toBe(true);
    expect(second.scripted.asked[0]?.method).toBe('sync.changes');
  });
});

/** One framed reply, as a phone at protocol 4 sends it. */
function frameOf(reply: { id: number; [field: string]: unknown }) {
  const body = new TextEncoder().encode(JSON.stringify(reply));
  const frame = new Uint8Array(10 + body.length);
  const view = new DataView(frame.buffer);
  view.setUint8(0, 1);
  view.setUint8(1, 2);
  view.setUint32(2, reply.id);
  frame.set(body, 10);
  return frame;
}

describe('an ask names the digest held and reads a same answer', () => {
  function channelOf() {
    const sent: Record<string, unknown>[] = [];
    const channel: Channel = {
      readyState: 'open',
      binaryType: 'blob',
      send: (text) => void sent.push(JSON.parse(text) as Record<string, unknown>),
      onmessage: null,
    };
    return { channel, sent };
  }

  vaultIt('sends have only when given one, and resolves a same reply to SAME', async () => {
    const { channel, sent } = channelOf();
    const client = createClient(channel);
    const plain = client.ask('activity.detail', { id: 'i3' });
    const having = client.ask('activity.detail', { id: 'i2' }, undefined, undefined, 'ab12');
    expect(sent[0]).not.toHaveProperty('have');
    expect(sent[1]).toMatchObject({ method: 'activity.detail', have: 'ab12' });
    await client.settle(frameOf({ id: sent[1]!.id as number, same: true }));
    await client.settle(frameOf({ id: sent[0]!.id as number, result: { id: 'i3' } }));
    await expect(having).resolves.toBe(SAME);
    await expect(plain).resolves.toEqual({ id: 'i3' });
  });

  it('hands the session the revision a changed event names', async () => {
    const { channel } = channelOf();
    const changed = jest.fn();
    const client = createClient(channel, undefined, changed);
    await client.settle(frameOf({ id: 0, event: 'changed', generation: 2, revision: 14 }));
    expect(changed).toHaveBeenCalledWith(14);
  });
});
