// What the page keeps of the phone's answers on this computer: the one owner
// of the copy. Each answer is one record, sealed with AES-GCM under a key
// derived from the pairing secret and named by an HMAC of its read's key under
// a second derived key, so nothing of an answer, its method or its arguments
// is stored in the clear. Both keys are imported non-extractable and live only
// while the link does: a store opened under another secret finds nothing.
//
// Where the records live is the interface the session is given, so a test
// stands in for it; the browser's is an IndexedDB database of its own, in
// `copyStore.ts`, which the page loads first: this half is loaded once a
// pairing opens the copy.

import { encoder, hex, inflate, resultDigest } from './bytes';
import { readKey } from './query';
import manifest from './methods.json';
import { parseRecent, type Recent } from './palette';
import { eraseStore, type CopyStore, type SealedRecord } from './copyStore';

/** A reply as it crossed the link: the frames' bytes, gzipped when the link gzipped them. */
export type Wire = { body: Uint8Array; gzip: boolean };

/** An answer read back from the copy. */
export type HeldAnswer = {
  data: unknown;
  /** When the phone gave it, in milliseconds since the epoch. */
  readAt: number;
  revision: number | null;
  /** The lower-case hex SHA-256 of the result's text, for a read that asks whether it moved. */
  digest: string;
  owed: boolean;
};

/** One answer the copy holds, as the sync reads it: what it is of, never its data. */
export type Head = {
  /** The name the record is stored under. */
  name: string;
  /** The read's key, as `copyKey` writes it. */
  key: string;
  method: string;
  /** The read's arguments, less those the method declares as the present. */
  args: object;
  /** The item the read is about, as the manifest names it, or null. */
  item: { domain: string; id: unknown } | null;
  revision: number | null;
  owed: boolean;
};

/**
 * Where the sync stands, kept beside the answers so a pass cut short is taken
 * up again by the next connection, in this tab or another.
 */
export type Place = {
  /** The phone's library epoch the copy is of; empty before the phone has named one. */
  epoch: string;
  /** The feed revision the pass works towards: the one the phone last settled. */
  revision: number;
  /** The keys of the answers still owed a newer one from the phone. */
  owed: string[];
  /** When the last pass ended with nothing owed but the fill, in milliseconds since the epoch. */
  asOf: number | null;
};

export interface Copy {
  /** The held answer to a read, or undefined when none is held or it cannot be opened. */
  read: (method: string, args: object) => Promise<HeldAnswer | undefined>;
  /**
   * Keep an answer, with the bytes it crossed the link as when known. A read
   * the manifest does not declare held or stored keeps nothing.
   */
  write: (
    method: string,
    args: object,
    data: unknown,
    wire?: Wire,
    revision?: number | null
  ) => Promise<void>;
  /** Mark a held answer owed a newer one. */
  owe: (method: string, args: object) => Promise<void>;
  /** Delete every answer held, whichever key sealed it, and prove the store empty. */
  erase: () => Promise<void>;
  /**
   * The phone refused a read of `method` for lack of a right: drop every
   * answer held for it, and keep nothing of it while the copy is open.
   */
  refuse: (method: string) => Promise<void>;
  /** The name a read's record is stored under. */
  nameOf: (method: string, args: object) => Promise<string>;
  /** Whether the copy keeps answers to `method`: a read it keeps, which the phone has not refused. */
  keeps: (method: string) => boolean;
  /** Every answer held, without its data. A record this key cannot open is left out. */
  heads: () => Promise<Head[]>;
  /**
   * The phone said a held answer is still its own: it is current as of
   * `revision`, or of the revision it held when none is known.
   */
  confirm: (method: string, args: object, revision: number | null) => Promise<void>;
  /** Drop the record stored under `name`. */
  drop: (name: string) => Promise<void>;
  /** Delete every answer and the place, keeping the copy open: the phone's library is another. */
  empty: () => Promise<void>;
  /** Where the sync stands, or undefined when no pass has kept one. */
  place: () => Promise<Place | undefined>;
  /** Keep where the sync stands. */
  setPlace: (place: Place) => Promise<void>;
  /** The palette's recent items, or none when none are sealed or they cannot be opened. */
  recents: () => Promise<Recent[]>;
  /** Seal the palette's recent items in the copy. */
  setRecents: (list: readonly Recent[]) => Promise<void>;
  /** The bytes the copy holds, as sealed. */
  size: () => Promise<number>;
}

type Declaration = {
  name: string;
  hold: string | null;
  clock: readonly string[];
  item: { argument: string; domain: string } | null;
};

/** The read declarations the copy follows, by method. */
const DECLARED = new Map(
  (manifest.methods as readonly Declaration[]).map((method) => [method.name, method])
);

/** Whether the copy keeps answers to `method`: a read declared held or stored, never a live one. */
export function keeps(method: string): boolean {
  const hold = DECLARED.get(method)?.hold;
  return hold === 'held' || hold === 'stored';
}

/** `value` without the field at `path`, through every array on the way. */
function without(value: unknown, path: readonly string[]): unknown {
  if (Array.isArray(value)) return value.map((inner) => without(inner, path));
  if (!value || typeof value !== 'object') return value;
  const [head, ...rest] = path;
  if (head === undefined || !(head in value)) return value;
  const record = value as Record<string, unknown>;
  if (rest.length === 0) {
    return Object.fromEntries(Object.entries(record).filter(([key]) => key !== head));
  }
  return { ...record, [head]: without(record[head], rest) };
}

/**
 * The key a read is kept under: its method and canonical arguments, less the
 * arguments the method declares as the present, so today's ask finds the answer
 * read yesterday.
 */
export function copyKey(method: string, args: object): string {
  const clock = DECLARED.get(method)?.clock ?? [];
  const timeless = clock.reduce<unknown>((held, path) => without(held, path.split('.')), args);
  return readKey(method, timeless as object);
}

/** The item a read is about, as the manifest names it, or null. */
function itemOf(method: string, args: object): { domain: string; id: unknown } | null {
  const item = DECLARED.get(method)?.item;
  if (!item) return null;
  return { domain: item.domain, id: (args as Record<string, unknown>)[item.argument] ?? null };
}

/** The key the sync's place is sealed under: no read's key, which starts with its method. */
const PLACE_KEY = ' sync place';
/** The name the palette's recent items are sealed under, which no read's key can sign to. */
const RECENTS_KEY = ' palette recents';

type Header = {
  key: string;
  method: string;
  item: { domain: string; id: unknown } | null;
  gzip: boolean;
  digest: string;
};

const decoder = new TextDecoder();

const buffer = (bytes: Uint8Array): Uint8Array<ArrayBuffer> => new Uint8Array(bytes);

/**
 * The text of the result inside a reply, as the phone wrote it: the phone
 * writes `{"id":n,"result":...}`, so the result is what lies between. A reply
 * of another shape gives null.
 */
export function resultText(reply: string): string | null {
  const head = /^\{"id":\d+,"result":/.exec(reply);
  if (!head || !reply.endsWith('}')) return null;
  return reply.slice(head[0].length, -1);
}

/** The header and body, joined: the header's length, the header, then the body. */
function pack(header: Header, body: Uint8Array): Uint8Array<ArrayBuffer> {
  const head = encoder.encode(JSON.stringify(header));
  const packed = new Uint8Array(4 + head.length + body.length);
  new DataView(packed.buffer).setUint32(0, head.length);
  packed.set(head, 4);
  packed.set(body, 4 + head.length);
  return packed;
}

function unpack(packed: Uint8Array): { header: Header; body: Uint8Array } {
  const length = new DataView(packed.buffer, packed.byteOffset, packed.byteLength).getUint32(0);
  const header = JSON.parse(decoder.decode(packed.subarray(4, 4 + length))) as Header;
  return { header, body: packed.subarray(4 + length) };
}

async function derive(secret: Uint8Array) {
  const base = await crypto.subtle.importKey('raw', buffer(secret), 'HKDF', false, ['deriveKey']);
  const params = (info: string) => ({
    name: 'HKDF',
    hash: 'SHA-256',
    salt: new Uint8Array(0),
    info: encoder.encode(info),
  });
  const seal = await crypto.subtle.deriveKey(
    params('veloq connect copy seal'),
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
  const name = await crypto.subtle.deriveKey(
    params('veloq connect copy name'),
    base,
    { name: 'HMAC', hash: 'SHA-256', length: 256 },
    false,
    ['sign']
  );
  return { seal, name };
}

/**
 * The copy over `store`, under keys derived from the pairing `secret`.
 * `now` gives the time a written answer is marked read.
 */
export async function openCopy(
  store: CopyStore,
  secret: Uint8Array,
  now: () => number
): Promise<Copy> {
  const keys = await derive(secret);
  /** Set by `erase`: an answer that settles after it is not written. */
  let erased = false;
  /** The methods the phone refused for lack of a right; nothing of them is read or kept. */
  const refused = new Set<string>();
  const kept = (method: string) => keeps(method) && !refused.has(method);

  const nameOf = async (method: string, args: object) =>
    hex(
      new Uint8Array(
        await crypto.subtle.sign('HMAC', keys.name, encoder.encode(copyKey(method, args)))
      )
    );

  /** The reply bytes and the result's text, from the wire when known, else from the data. */
  async function bodyOf(data: unknown, wire: Wire | undefined) {
    if (wire) {
      const reply = decoder.decode(wire.gzip ? await inflate(wire.body) : wire.body);
      const text = resultText(reply);
      if (text !== null) return { body: wire.body, gzip: wire.gzip, text };
    }
    const text = JSON.stringify(data ?? null);
    return { body: encoder.encode(`{"result":${text}}`), gzip: false, text };
  }

  async function open(name: string, record: SealedRecord, key: string) {
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: buffer(record.nonce), additionalData: encoder.encode(name) },
      keys.seal,
      buffer(record.sealed)
    );
    const { header, body } = unpack(new Uint8Array(plain));
    if (header.key !== key) throw new Error('the record holds another read');
    const reply = decoder.decode(header.gzip ? await inflate(body) : body);
    const { result } = JSON.parse(reply) as { result: unknown };
    return { header, data: result };
  }

  /** The header of a sealed record, without opening its body. */
  async function headerOf(name: string, record: SealedRecord): Promise<Header> {
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: buffer(record.nonce), additionalData: encoder.encode(name) },
      keys.seal,
      buffer(record.sealed)
    );
    return unpack(new Uint8Array(plain)).header;
  }

  /** Seal `header` and `body` under `name` and keep them. */
  async function seal(name: string, header: Header, body: Uint8Array, revision: number | null) {
    const nonce = crypto.getRandomValues(new Uint8Array(12));
    const sealed = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: nonce, additionalData: encoder.encode(name) },
      keys.seal,
      pack(header, body)
    );
    if (erased) return;
    await store.put(name, {
      nonce,
      sealed: new Uint8Array(sealed),
      revision,
      readAt: now(),
      owed: false,
    });
  }

  /** The name a record that is no read's is kept under, which no read's key can sign to. */
  const nameFor = async (label: string) =>
    hex(new Uint8Array(await crypto.subtle.sign('HMAC', keys.name, encoder.encode(label))));
  const placeName = () => nameFor(PLACE_KEY);

  return {
    nameOf,
    keeps: kept,
    async heads() {
      const heads: Head[] = [];
      for (const name of await store.names().catch(() => [])) {
        const record = await store.get(name).catch(() => undefined);
        if (!record) continue;
        let header: Header;
        try {
          header = await headerOf(name, record);
        } catch {
          continue;
        }
        if (header.method === '') continue;
        let args: object;
        try {
          args = JSON.parse(header.key.slice(header.method.length + 1)) as object;
        } catch {
          continue;
        }
        heads.push({
          name,
          key: header.key,
          method: header.method,
          args,
          item: header.item,
          revision: record.revision,
          owed: record.owed,
        });
      }
      return heads;
    },
    async confirm(method, args, revision) {
      if (!kept(method)) return;
      const name = await nameOf(method, args);
      const record = await store.get(name).catch(() => undefined);
      if (!record || erased) return;
      await store.put(name, {
        ...record,
        revision: revision ?? record.revision,
        readAt: now(),
        owed: false,
      });
    },
    async drop(name) {
      await store.drop(name);
    },
    empty: () => eraseStore(store),
    async place() {
      const name = await placeName();
      const record = await store.get(name).catch(() => undefined);
      if (!record) return undefined;
      try {
        const { header, data } = await open(name, record, PLACE_KEY);
        if (header.method !== '') return undefined;
        return data as Place;
      } catch {
        await store.drop(name).catch(() => undefined);
        return undefined;
      }
    },
    async setPlace(place) {
      const header: Header = { key: PLACE_KEY, method: '', item: null, gzip: false, digest: '' };
      const body = encoder.encode(JSON.stringify({ result: place }));
      await seal(await placeName(), header, body, place.revision);
    },
    async recents() {
      const name = await nameFor(RECENTS_KEY);
      const record = await store.get(name).catch(() => undefined);
      if (!record) return [];
      try {
        const { header, data } = await open(name, record, RECENTS_KEY);
        return header.method === '' ? parseRecent(JSON.stringify(data)) : [];
      } catch {
        await store.drop(name).catch(() => undefined);
        return [];
      }
    },
    async setRecents(list) {
      const header: Header = { key: RECENTS_KEY, method: '', item: null, gzip: false, digest: '' };
      const body = encoder.encode(JSON.stringify({ result: list }));
      await seal(await nameFor(RECENTS_KEY), header, body, null);
    },
    async size() {
      let bytes = 0;
      for (const name of await store.names().catch(() => [])) {
        const record = await store.get(name).catch(() => undefined);
        if (record) bytes += record.sealed.byteLength;
      }
      return bytes;
    },
    erase: () => {
      erased = true;
      return eraseStore(store);
    },
    async refuse(method) {
      refused.add(method);
      for (const name of await store.names().catch(() => [])) {
        const record = await store.get(name).catch(() => undefined);
        if (!record) continue;
        try {
          const plain = await crypto.subtle.decrypt(
            { name: 'AES-GCM', iv: buffer(record.nonce), additionalData: encoder.encode(name) },
            keys.seal,
            buffer(record.sealed)
          );
          if (unpack(new Uint8Array(plain)).header.method !== method) continue;
        } catch {
          // A record this key cannot open is not this link's, and is left to the erase.
          continue;
        }
        await store.drop(name).catch(() => undefined);
      }
    },
    async read(method, args) {
      if (!kept(method)) return undefined;
      const name = await nameOf(method, args);
      const record = await store.get(name).catch(() => undefined);
      if (!record) return undefined;
      try {
        const { header, data } = await open(name, record, copyKey(method, args));
        return {
          data,
          readAt: record.readAt,
          revision: record.revision,
          digest: header.digest,
          owed: record.owed,
        };
      } catch {
        await store.drop(name).catch(() => undefined);
        return undefined;
      }
    },
    async write(method, args, data, wire, revision = null) {
      if (!kept(method) || data instanceof Uint8Array || data instanceof ArrayBuffer) return;
      const name = await nameOf(method, args);
      const { body, gzip, text } = await bodyOf(data, wire);
      const digest = await resultDigest(text);
      const header: Header = {
        key: copyKey(method, args),
        method,
        item: itemOf(method, args),
        gzip,
        digest,
      };
      await seal(name, header, body, revision);
    },
    async owe(method, args) {
      if (!kept(method)) return;
      const name = await nameOf(method, args);
      const record = await store.get(name).catch(() => undefined);
      if (record && !record.owed) await store.put(name, { ...record, owed: true });
    },
  };
}
