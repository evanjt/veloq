// The copy kept up with the phone. On each connection, and on each change the
// phone announces, one pass asks the phone's change feed what moved since the
// revision the copy holds, marks the held answers that moved as owed, and asks
// those again naming the digest held, so an answer that did not move costs a
// few bytes. Behind it the fill asks what the copy does not yet hold, newest
// activity first, while nothing on screen is waiting. What the pass still owes
// is kept in the store with the copy, so a connection that ends mid-pass is
// taken up by the next one and nothing is asked twice.
//
// What a read depends on and what it is about come from the read declarations
// in the method table, and what the fill asks comes from the page's own ask
// builders, so no list here names a method.

import { activityReads } from './activity';
import { copyKey, type Copy, type Head, type Place } from './copy';
import { routeReads } from './routesDetail';
import { pageOpening, queryFor, type Screen } from './routesList';
import { sectionReads } from './sectionDetail';
import { FEED_FROM, SAME, wireOf } from './link';
import { FEED_PAGE_SIZE, feedPageAsk } from './feedReads';
import manifest from './methods.json';
import type { Matcher } from './query';
import type { FfiLinkChanges, Methods } from './schema';

/** Asks kept in flight at once: the phone answers reads on two workers. */
const IN_FLIGHT = 2;

/** The name of the lock the tab that syncs holds; the other tabs read the copy through. */
export const SYNC_LOCK = 'veloq-connect-sync';

type Declaration = {
  name: string;
  hold: string | null;
  clock: readonly string[];
  reads: readonly string[];
  item: { argument: string; domain: string } | null;
};

const DECLARED = new Map(
  (manifest.methods as readonly Declaration[]).map((method) => [method.name, method])
);

/**
 * The domains whose items are another domain's: an activity's series are
 * named by the activity's id, and are never marked gone themselves, so they go
 * when the activity does.
 */
const ITEMS_OF: Readonly<Record<string, string>> = { series: 'activities' };

/** The domain whose reads word every other: a read of it alone is one the whole page shows. */
const SHELL_DOMAIN = 'settings';

/** The feed as the activities page first shows it: every sport, no search, newest first. */
const LIST_FILTER = { families: [], needle: '' };

export type Ask = { method: string; args: object };

/** What the sync needs of the phone. */
export interface SyncPhone {
  /** Whether the agreed protocol version is `version` or later. */
  speaks: (version: number) => boolean;
  /** Whether the phone lists `method`. */
  lists: (method: string) => boolean;
  /**
   * Ask the phone one read. With `have`, a phone whose answer has that digest
   * resolves to `SAME` instead of sending it.
   */
  ask: (method: string, args: object, have?: string) => Promise<unknown>;
}

/** What the sync needs of the query layer, which serves what is on screen. */
export interface SyncQueries {
  /** Whether a view is watching the read. */
  watching: (method: string, args: object) => boolean;
  /** The read's answer through the query layer, sharing an ask a view has in flight. */
  fetch: (method: string, args: object) => Promise<unknown>;
  /** An answer the sync read: an entry held for it shows it. */
  settle: (method: string, args: object, data: unknown) => void;
  /** Mark what `matcher` names owed a newer answer; a watched read is asked again at once. */
  invalidate: (matcher: Matcher) => void;
  /** Resolves once no read a view watches is waiting on the phone. */
  whenWatchedIdle: () => Promise<void>;
}

/** What the page shows of the sync. */
export type SyncView = {
  /** Whether this tab syncs the copy; while another tab does, this one reads it through. */
  holder: boolean;
  /** Whether a pass is running. */
  running: boolean;
  /** Held answers still owed a newer one. */
  owed: number;
  /** Asks the fill has still to make; null until the lists have been read. */
  fill: number | null;
  /** When the last pass ended with nothing owed but the fill. */
  asOf: number | null;
  /** The bytes the copy holds, sealed; null until counted. */
  bytes: number | null;
};

export interface SyncDeps {
  /** The copy the sync keeps, or null while none is open. */
  copy: () => Promise<Copy | null>;
  phone: SyncPhone;
  queries: SyncQueries;
  now: () => number;
  /** What the copy held before this sync opened, read when the copy was opened. */
  initial?: Pick<SyncView, 'asOf' | 'bytes'>;
  /**
   * Run `hold` while this tab holds the sync lock, once it is granted; the
   * lock is held until the promise `hold` returns settles. Absent, this tab
   * syncs alone.
   */
  lock?: (hold: () => Promise<void>) => void;
}

export interface Sync {
  /** The phone said hello: run a pass. */
  connected: () => void;
  /** The phone said its library changed: run a pass once the running one ends. */
  changed: () => void;
  /** The connection ended: stop asking, keeping the place. */
  disconnected: () => void;
  /** Whether this tab syncs this connection: it holds the lock and the phone keeps a feed. */
  active: () => boolean;
  /** The feed revision the copy is working towards, or null before one is known. */
  revision: () => number | null;
  get: () => SyncView;
  subscribe: (listener: () => void) => () => void;
  /**
   * The copy it works on closed or another opened: stop any pass, forget the
   * place, the revision and the owed count, and show an empty copy.
   */
  reset: () => void;
  /** Give the lock back and stop for good. */
  close: () => void;
}

/** The item a held answer is about, as a string, or null. */
function itemId(head: { item: Head['item'] }): string | null {
  const id = head.item?.id;
  return id === null || id === undefined ? null : String(id);
}

/**
 * Which held answers the changes make owed and which they make gone. An
 * answer about an item the phone removed is gone. A stored answer is owed only
 * when its item changed; any other is owed when a domain it reads moved or its
 * item changed.
 */
function owedBy(
  heads: readonly Head[],
  changes: Pick<FfiLinkChanges, 'domains' | 'changed' | 'gone'>
): { owed: Head[]; gone: Head[] } {
  const moved = new Set(changes.domains);
  const owed: Head[] = [];
  const gone: Head[] = [];
  for (const head of heads) {
    const declared = DECLARED.get(head.method);
    if (!declared) continue;
    const id = itemId(head);
    const domain = head.item?.domain;
    const goneIn = (name: string) => !!changes.gone[name]?.includes(id ?? '');
    const owner = domain === undefined ? undefined : ITEMS_OF[domain];
    if (
      id !== null &&
      domain !== undefined &&
      (goneIn(domain) || (owner !== undefined && goneIn(owner)))
    ) {
      gone.push(head);
      continue;
    }
    const itemMoved =
      id !== null && domain !== undefined && !!changes.changed[domain]?.includes(id);
    const domainMoved = declared.reads.some((read) => moved.has(read));
    if (declared.hold === 'stored' ? itemMoved : itemMoved || domainMoved) owed.push(head);
  }
  return { owed, gone };
}

/**
 * The order owed answers are asked in: what is on screen, the reads the whole
 * page shows, the other lists, then each item's reads with the newest item
 * first. `order` places each item; one it does not name goes last.
 */
function askOrder<T extends Ask & { item: Head['item'] }>(
  asks: readonly T[],
  order: ReadonlyMap<string, number>,
  watching: (ask: Ask) => boolean
): T[] {
  const rank = (ask: T): [number, number] => {
    if (watching(ask)) return [0, 0];
    const id = itemId(ask);
    if (id === null) {
      const reads = DECLARED.get(ask.method)?.reads ?? [];
      return [reads.every((read) => read === SHELL_DOMAIN) ? 1 : 2, 0];
    }
    return [3, order.get(id) ?? Number.MAX_SAFE_INTEGER];
  };
  return asks
    .map((ask, at) => ({ ask, at, rank: rank(ask) }))
    .sort((a, b) => a.rank[0] - b.rank[0] || a.rank[1] - b.rank[1] || a.at - b.at)
    .map(({ ask }) => ask);
}

/** Whether `method` is asked with arguments the page fills with the present, which the copy drops. */
function timed(method: string): boolean {
  return (DECLARED.get(method)?.clock.length ?? 0) > 0;
}

type FeedPage = Methods['feed.page']['result'];

export function createSync(deps: SyncDeps): Sync {
  const listeners = new Set<() => void>();
  let view: SyncView = {
    holder: !deps.lock,
    running: false,
    owed: 0,
    fill: null,
    asOf: deps.initial?.asOf ?? null,
    bytes: deps.initial?.bytes ?? null,
  };
  /** Bumped when a connection ends or the sync closes, so a pass of an older one stops. */
  let generation = 0;
  let isConnected = false;
  let running = false;
  let again = false;
  let revision: number | null = null;
  let release: () => void = () => {};

  const show = (next: Partial<SyncView>) => {
    view = { ...view, ...next };
    for (const listener of [...listeners]) listener();
  };

  const feedKept = () => deps.phone.speaks(FEED_FROM) && deps.phone.lists('sync.changes');

  deps.lock?.(
    () =>
      new Promise<void>((resolve) => {
        release = resolve;
        show({ holder: true });
        if (isConnected) schedule();
      })
  );

  function schedule() {
    if (!view.holder || !isConnected || !feedKept()) return;
    if (running) {
      again = true;
      return;
    }
    running = true;
    show({ running: true });
    const mine = generation;
    void (async () => {
      try {
        do {
          again = false;
          await pass(mine);
        } while (again && mine === generation);
      } catch {
        // A pass that fails leaves its place; the next connection or change takes it up.
      } finally {
        running = false;
        show({ running: false });
        // A reset ended this pass while the phone stayed: the copy now open is taken up afresh.
        if (isConnected && mine !== generation) schedule();
      }
    })();
  }

  async function pass(mine: number) {
    const alive = () => mine === generation;
    const opened = await deps.copy();
    if (!opened || !alive()) return;
    const copy = opened;

    const held = await copy.place();
    const asked = (await deps.phone.ask('sync.changes', {
      epoch: held?.epoch ?? '',
      revision: held?.revision ?? 0,
    })) as FfiLinkChanges;
    if (!alive()) return;

    let heads: Head[];
    let owedKeys: Set<string>;
    if (asked.reset) {
      await copy.empty();
      deps.queries.invalidate(() => true);
      heads = [];
      owedKeys = new Set();
    } else {
      heads = await copy.heads();
      const { owed, gone } = owedBy(heads, asked);
      const goneNames = new Set(gone.map((head) => head.name));
      for (const head of gone) await copy.drop(head.name);
      heads = heads.filter((head) => !goneNames.has(head.name));
      owedKeys = new Set([...(held?.owed ?? []), ...owed.map((head) => head.key)]);
      for (const head of gone) owedKeys.delete(head.key);
    }
    revision = asked.revision;
    const place: Place = {
      epoch: asked.epoch,
      revision: asked.revision,
      owed: [...owedKeys],
      asOf: asked.reset ? null : (held?.asOf ?? null),
    };

    // One save at a time, in order, so a slower save never puts back an older place.
    let saving = Promise.resolve();
    const save = () => {
      place.owed = [...owedKeys];
      const snapshot = { ...place };
      saving = saving.then(() => copy.setPlace(snapshot).catch(() => undefined));
      show({ owed: owedKeys.size, asOf: place.asOf });
      return saving;
    };
    await save();
    if (!alive()) return;

    const byKey = new Map(heads.map((head) => [head.key, head]));
    // An owed key with no answer held any more is owed nothing.
    for (const key of [...owedKeys]) if (!byKey.has(key)) owedKeys.delete(key);
    // What a view holds in memory is owed too; one on screen is asked again at once.
    deps.queries.invalidate((method, args) => owedKeys.has(copyKey(method, args)));

    const heldNames = new Set(heads.map((head) => head.name));

    /** Ask one read and keep its answer, naming the digest held when one is. */
    const ask = async ({ method, args }: Ask): Promise<unknown> => {
      if (deps.queries.watching(method, args)) {
        const data = await deps.queries.fetch(method, args);
        heldNames.add(await copy.nameOf(method, args));
        return data;
      }
      const kept = await copy.read(method, args);
      // An answer that comes as the connection ends is the phone's all the same, and is kept.
      const answer = await deps.phone.ask(method, args, kept?.digest);
      if (answer === SAME && kept) {
        await copy.confirm(method, args, revision);
        deps.queries.settle(method, args, kept.data);
        return kept.data;
      }
      await copy.write(method, args, answer, wireOf(answer), revision);
      heldNames.add(await copy.nameOf(method, args));
      deps.queries.settle(method, args, answer);
      return answer;
    };

    /** Ask an owed read, then owe it nothing whatever the phone said. */
    const settleOwed = async (owed: Ask & { key: string }) => {
      try {
        await ask(owed);
      } catch {
        // Unanswered because the connection ended: still owed, and the next one asks it.
        if (!alive()) return;
        // Refused or failed: the page asks it when it is next shown.
        await copy.owe(owed.method, owed.args).catch(() => undefined);
      }
      owedKeys.delete(owed.key);
      await save();
    };

    /** Run `work` over `asks` with at most `IN_FLIGHT` out, waiting on `before` ahead of each. */
    const each = async <T>(
      asks: readonly T[],
      work: (one: T) => Promise<void>,
      before?: () => Promise<void>
    ) => {
      let next = 0;
      const worker = async () => {
        while (alive() && next < asks.length) {
          if (before) await before();
          const one = asks[next];
          next += 1;
          if (!alive() || one === undefined) return;
          await work(one);
        }
      };
      await Promise.all(Array.from({ length: IN_FLIGHT }, worker));
    };

    const owedAsks = (keys: Iterable<string>) =>
      [...keys].flatMap((key) => {
        const head = byKey.get(key);
        return head ? [{ key, method: head.method, args: head.args, item: head.item }] : [];
      });

    // A read asked with the present is owed until the page next shows it, which asks it then.
    for (const owed of owedAsks(owedKeys)) {
      if (timed(owed.method) || !deps.phone.lists(owed.method)) {
        await copy.owe(owed.method, owed.args).catch(() => undefined);
        owedKeys.delete(owed.key);
      }
    }
    await save();

    const watching = (one: Ask) => deps.queries.watching(one.method, one.args);
    const shellOnly = (method: string) =>
      (DECLARED.get(method)?.reads ?? []).every((read) => read === SHELL_DOMAIN);
    const still = () => owedAsks(owedKeys);
    // What is on screen and the shell's reads, ahead of the lists.
    await each(
      askOrder(
        still().filter((owed) => watching(owed) || (owed.item === null && shellOnly(owed.method))),
        new Map(),
        watching
      ),
      settleOwed
    );
    if (!alive()) return;

    // The lists: the feed, page by page, read from the copy unless owed or not held.
    const ids: string[] = [];
    for (let offset = 0; alive();) {
      const args = feedPageAsk(LIST_FILTER, offset);
      const key = copyKey('feed.page', args);
      let page: FeedPage | undefined;
      if (!owedKeys.has(key)) {
        page = (await copy.read('feed.page', args))?.data as FeedPage | undefined;
      }
      if (page === undefined) {
        try {
          page = (await ask({ method: 'feed.page', args })) as FeedPage | undefined;
        } catch {
          page = undefined;
        }
        if (owedKeys.delete(key)) await save();
      }
      if (!page || !alive()) break;
      ids.push(...page.cards.map((card) => card.id));
      if (!page.hasMore || page.cards.length === 0) break;
      offset += FEED_PAGE_SIZE;
    }
    if (!alive()) return;
    const order = new Map(ids.map((id, at) => [id, at]));

    // The routes and sections lists as their pages open them, page by page, in the engine's order.
    const routeIds: string[] = [];
    const sectionIds: string[] = [];
    for (let at = 0; alive(); at++) {
      const args = queryFor(pageOpening(), at);
      const key = copyKey('routes.screen', args);
      let page: Screen | undefined;
      if (!owedKeys.has(key)) {
        page = (await copy.read('routes.screen', args))?.data as Screen | undefined;
      }
      if (page === undefined) {
        try {
          page = (await ask({ method: 'routes.screen', args })) as Screen | undefined;
        } catch {
          page = undefined;
        }
        if (owedKeys.delete(key)) await save();
      }
      if (!page || !alive()) break;
      routeIds.push(...page.groups.map((group) => group.groupId));
      sectionIds.push(...page.sections.map((section) => section.id));
      const more =
        (page.hasMoreGroups && page.groups.length > 0) ||
        (page.hasMoreSections && page.sections.length > 0);
      if (!more) break;
    }

    // The other lists still owed.
    await each(
      still().filter((owed) => owed.item === null),
      settleOwed
    );
    if (!alive()) return;

    // What the copy does not hold yet, for each listed activity, newest first.
    const missingOf = async (reads: Ask[]) => {
      const out: Ask[] = [];
      for (const read of reads) {
        if (!deps.phone.lists(read.method)) continue;
        if (!heldNames.has(await copy.nameOf(read.method, read.args))) out.push(read);
      }
      return out;
    };
    const missing = (id: string) => missingOf(activityReads(deps.phone, id));
    const heldItems = new Set(heads.map((head) => itemId(head)).filter((id) => id !== null));
    const fresh = (asked.reset ? [] : (asked.changed.activities ?? []))
      .filter((id) => !heldItems.has(id))
      .sort((a, b) => (order.get(a) ?? Infinity) - (order.get(b) ?? Infinity));
    const freshAsks = (await Promise.all(fresh.map(missing))).flat();
    await each(freshAsks, async (read) => {
      try {
        await ask(read);
      } catch {
        // The fill asks it again on a later pass.
      }
    });
    if (!alive()) return;

    // Each item's owed reads, newest item first.
    await each(askOrder(still(), order, watching), settleOwed);
    if (!alive()) return;

    if (owedKeys.size === 0) {
      place.asOf = deps.now();
      await save();
      show({ bytes: await copy.size().catch(() => null) });
    }

    // The fill, behind what is on screen.
    const fill = (
      await Promise.all([
        ...ids.map(missing),
        ...routeIds.map((id) => missingOf(routeReads(deps.phone, id))),
        ...sectionIds.map((id) => missingOf(sectionReads(deps.phone, id))),
      ])
    ).flat();
    let left = fill.length;
    show({ fill: left });
    await each(
      fill,
      async (read) => {
        try {
          if (!heldNames.has(await copy.nameOf(read.method, read.args))) await ask(read);
        } catch {
          // The fill asks it again on a later pass.
        }
        left -= 1;
        if (alive()) show({ fill: left });
      },
      () => deps.queries.whenWatchedIdle()
    );
    await saving;
  }

  return {
    connected() {
      isConnected = true;
      schedule();
    },
    changed() {
      schedule();
    },
    disconnected() {
      isConnected = false;
      generation++;
      again = false;
    },
    active: () => view.holder && isConnected && feedKept(),
    revision: () => revision,
    get: () => view,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    reset() {
      generation++;
      again = false;
      revision = null;
      show({ owed: 0, fill: null, asOf: null, bytes: null });
    },
    close() {
      isConnected = false;
      generation++;
      release();
      show({ holder: false });
    },
  };
}
