import { createHash } from 'crypto';
import {
  READ_BYTES,
  pullArchive,
  type ArchiveSink,
  type PullProgress,
  type PullState,
} from '../../../web/connect/exportArchive';
import { openSink } from '../../../web/connect/archiveSink';
import {
  exportBuilderHref,
  exportRequestOf,
  privacyTrimOf,
  refusalOf,
} from '../../../web/connect/exportBuilder';
import { parse } from '../../../web/connect/router';
import { Replies, FRAME_BYTES, PAGE_MIN_PROTOCOL, PAGE_PROTOCOL } from '../../../web/connect/link';
import { PHONE_LOCKED } from '../../../web/connect/notices';
import * as copyModule from '../../../web/connect/copy';
import { createSession, type Session } from '../../../web/connect/session';
import * as syncModule from '../../../web/connect/sync';
import { FRAME_HEADER, PAYLOAD_BYTES } from '../../../web/connect/upload';

const MIB = 1024 * 1024;

function archive(length: number): Uint8Array {
  return Uint8Array.from({ length }, (_, n) => (n * 13 + (n >> 8)) % 251);
}

class MemorySink implements ArchiveSink {
  chunks: Uint8Array[] = [];
  closed = false;
  aborted = false;
  async write(bytes: Uint8Array) {
    this.chunks.push(bytes);
  }
  async close() {
    this.closed = true;
  }
  async abort() {
    this.aborted = true;
  }
  get saved() {
    return Buffer.concat(this.chunks);
  }
}

function phone(
  data: Uint8Array,
  options: {
    building?: number;
    failure?: string;
    unreadable?: { key: string; source: string; start: number }[];
  } = {}
) {
  const sha256 = createHash('sha256').update(data).digest('hex');
  const asked: [string, Record<string, number>][] = [];
  let statuses = 0;
  let dropAt: number | null = null;
  const handle = async (method: string, given: object): Promise<unknown> => {
    const params = given as Record<string, number>;
    asked.push([method, params]);
    switch (method) {
      case 'export.begin':
        return { exportId: 'e1' };
      case 'export.status': {
        statuses += 1;
        if (options.failure) {
          return {
            state: 'failed',
            bytes: 0,
            rides: 4,
            ridesDone: 1,
            sha256: null,
            error: options.failure,
            unreadableOriginals: [],
          };
        }
        if (statuses <= (options.building ?? 0)) {
          return {
            state: 'building',
            bytes: 10,
            rides: 4,
            ridesDone: statuses,
            sha256: null,
            error: null,
            unreadableOriginals: [],
          };
        }
        return {
          state: 'ready',
          bytes: data.length,
          rides: 4,
          ridesDone: 4,
          sha256,
          error: null,
          unreadableOriginals: options.unreadable ?? [],
        };
      }
      case 'export.read': {
        if (dropAt !== null && params.offset >= dropAt) {
          dropAt = null;
          throw new Error('not connected');
        }
        return data.slice(params.offset, params.offset + params.length);
      }
      case 'export.done':
        return { ok: true };
      default:
        throw new Error(`unknown method ${method}`);
    }
  };
  return {
    ask: handle,
    asked,
    sha256,
    dropAfter(offset: number) {
      dropAt = offset;
    },
    reads: () => asked.filter(([method]) => method === 'export.read').map(([, p]) => p),
  };
}

const state = (): PullState => ({ exportId: null, sha256: null, bytes: 0, written: 0 });

const options = { since: null, until: null, form: 'encrypted' as const };

const PHONE = 'sha-256 BB:BB';

const SECRET = new Uint8Array(32).fill(9);

const RAW = 4;

const LAST = 2;

const LIMIT_MS = 30_000;

const METHODS = [
  'link.hello',
  'feed.page',
  'export.begin',
  'export.status',
  'export.read',
  'export.done',
  'import.begin',
  'import.commit',
  'import.status',
  'import.summary',
  'import.confirm',
  'import.cancel',
  'import.stop',
];

const summaryOf = (fresh: number) => ({
  result: {
    summary: {
      runId: 1,
      confirmed: false,
      totals: { new: fresh, enhances: 0, held: 0, notActivity: 0, unsupported: 0, unreadable: 0 },
      possibleDuplicates: 0,
      firstStart: null,
      lastStart: null,
      distance: 0,
      elapsed: 0,
      sports: [],
      years: [],
      undated: { new: 0, enhances: 0, held: 0 },
      refusals: [],
    },
  },
});

const statusOf = (state: string, stored: number, stopped: string | null = null) => ({
  result: {
    state,
    stopped,
    detail: null,
    seen: stored,
    stored,
    alreadyStored: 0,
    failed: 0,
    otherFormat: 0,
    skipped: 0,
    current: null,
    failures: [],
  },
});

const HELLO = {
  protocol: PAGE_PROTOCOL,
  minProtocol: PAGE_MIN_PROTOCOL,
  maxProtocol: PAGE_PROTOCOL,
  app: '1',
  methods: METHODS,
  device: null,
  direct: null,
};

type Answer = { result?: unknown; error?: string } | Uint8Array;

type Phone = (method: string, params: Record<string, unknown>) => Answer;

function archiveConnectPageTransferWaits(length: number): Uint8Array<ArrayBuffer> {
  return Uint8Array.from({ length }, (_, n) => (n * 13 + (n >> 8)) % 251);
}

function framesOf(id: number, flags: number, body: Uint8Array): ArrayBuffer[] {
  const piece = FRAME_BYTES - FRAME_HEADER;
  const count = Math.max(1, Math.ceil(body.length / piece));
  return Array.from({ length: count }, (_, seq) => {
    const part = body.subarray(seq * piece, (seq + 1) * piece);
    const out = new Uint8Array(FRAME_HEADER + part.length);
    const view = new DataView(out.buffer);
    view.setUint8(0, 1);
    view.setUint8(1, seq === count - 1 ? flags | LAST : flags & ~LAST);
    view.setUint32(2, id);
    view.setUint32(6, seq);
    out.set(part, FRAME_HEADER);
    return out.buffer;
  });
}

function jsonBytes(value: unknown): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(value));
}

async function until(condition: () => boolean) {
  const limit = Date.now() + 10_000;
  while (!condition()) {
    if (Date.now() > limit) throw new Error('the link did not reach the step the test waits for');
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
}

async function linkedSession(phone: Phone, received: ArrayBuffer[]): Promise<Session> {
  const kept = new Map<string, unknown>([
    [
      'certificate',
      { expires: 1e12, getFingerprints: () => [{ algorithm: 'sha-256', value: 'AA:AA' }] },
    ],
    ['phone', PHONE],
    ['roomSecret', SECRET],
  ]);
  const relays: { sent: string[]; onopen: (() => void) | null }[] = [];
  const channel = {
    readyState: 'open',
    bufferedAmount: 0,
    bufferedAmountLowThreshold: 0,
    binaryType: '',
    onopen: null as (() => void) | null,
    onclose: null as (() => void) | null,
    onmessage: null as ((event: { data: unknown }) => void) | null,
    send(data: string | ArrayBuffer) {
      if (typeof data !== 'string') {
        received.push(data);
        return;
      }
      const ask = JSON.parse(data) as { id?: number; method?: string; params?: object };
      if (ask.id === undefined || ask.method === undefined) return;
      const { id, method } = ask as { id: number; method: string };
      setImmediate(() => {
        if (method === 'link.hello') {
          channel.onmessage?.({ data: JSON.stringify({ id, result: HELLO }) });
          return;
        }
        const answer = phone(method, (ask.params ?? {}) as Record<string, unknown>);
        const reply =
          answer instanceof Uint8Array
            ? framesOf(id, RAW, answer)
            : framesOf(
                id,
                0,
                jsonBytes(
                  answer.error === undefined
                    ? { id, result: answer.result }
                    : { id, error: answer.error }
                )
              );
        for (const part of reply) channel.onmessage?.({ data: part });
      });
    },
    onBufferedAmountLow: () => {},
    addEventListener() {},
    removeEventListener() {},
    close() {},
  };
  class StandInSocket {
    onopen: (() => void) | null = null;
    onclose: (() => void) | null = null;
    onmessage: ((event: { data: string }) => void) | null = null;
    sent: string[] = [];
    constructor(readonly url: string) {
      relays.push(this);
    }
    send(data: string) {
      this.sent.push(data);
    }
    close() {}
  }
  class StandInPeer {
    connectionState = 'new';
    iceGatheringState = 'complete';
    localDescription: { type: string; sdp: string } | null = null;
    remoteDescription: { type: string; sdp: string } | null = null;
    onconnectionstatechange: (() => void) | null = null;
    createDataChannel() {
      return channel;
    }
    async createOffer() {
      return { type: 'offer', sdp: 'v=0\r\n' };
    }
    async setLocalDescription(description: { type: string; sdp: string }) {
      this.localDescription = description;
    }
    async setRemoteDescription(description: { type: string; sdp: string }) {
      this.remoteDescription = description;
    }
    addEventListener() {}
    close() {}
  }
  const session = createSession({
    WebSocket: StandInSocket as unknown as typeof WebSocket,
    RTCPeerConnection: StandInPeer as unknown as typeof RTCPeerConnection,
    generateCertificate: async () =>
      ({
        expires: 1e12,
        getFingerprints: () => [{ algorithm: 'sha-256', value: 'BB:BB' }],
      }) as unknown as RTCCertificate,
    now: () => 1_000,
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
        kept.delete(key);
      },
    },
    copy: {
      get: async () => undefined,
      put: async () => {},
      drop: async () => {},
      clear: async () => {},
      count: async () => 0,
      names: async () => [],
    },
    builds: async () => [],
    navigate: () => {},
    reload: async () => true,
    userAgent: 'Mozilla/5.0 (X11; Linux x86_64) Firefox/120.0',
    debug: false,
    deferred: { copy: async () => copyModule, sync: async () => syncModule },
  });

  await session.start();
  await until(() => relays.length === 1);
  const [relay] = relays;
  relay.onopen?.();
  session.dispatch({ type: 'peer' });
  await until(() => relay.sent.length === 1);
  session.dispatch({ type: 'open' });
  await until(() => session.get().state.name === 'connected');
  return session;
}

function phasesOf(
  session: Session,
  phaseOf: (snapshot: ReturnType<Session['get']>) => string | undefined
) {
  const seen: string[] = [];
  session.subscribe(() => {
    const phase = phaseOf(session.get());
    if (phase !== undefined && seen.at(-1) !== phase) seen.push(phase);
  });
  return seen;
}

describe('connectPageExport', () => {
  /**
   * Scenario: the connect page pulls the whole library from the phone as one archive: it asks the
   * phone to build it, waits for it, reads it in 1 MiB asks by offset and saves the bytes.
   *
   * Expected behaviour: the saved bytes equal the phone's archive; a link dropped part way resumes
   * at the bytes written, after the phone confirms the same export and digest; a failed build ends
   * the pull with the phone's reason; the last byte is followed by `export.done`; raw reply frames
   * settle an ask with their bytes, never parsed as text. The export builder's address carries a
   * selection's keys and form, a form is refused only by a failure that names it first, and the
   * privacy trim is set only with a home and a radius above zero.
   */

  /** A phone that answers the four export methods for one archive. */

  describe('pulling the library archive', () => {
    it('reads a 3 MiB archive in three asks and saves the same bytes', async () => {
      const data = archive(3 * MIB);
      const fake = phone(data);
      const sink = new MemorySink();
      await pullArchive({
        ask: fake.ask,
        sink,
        state: state(),
        options,
        onProgress: () => undefined,
      });

      expect(fake.reads()).toEqual([
        { exportId: 'e1', offset: 0, length: READ_BYTES },
        { exportId: 'e1', offset: MIB, length: READ_BYTES },
        { exportId: 'e1', offset: 2 * MIB, length: READ_BYTES },
      ]);
      expect(Buffer.compare(sink.saved, Buffer.from(data))).toBe(0);
      expect(sink.closed).toBe(true);
      expect(fake.asked.map(([method]) => method).at(-1)).toBe('export.done');
    });

    it('sends the since-date and the form with the begin', async () => {
      const fake = phone(archive(10));
      await pullArchive({
        ask: fake.ask,
        sink: new MemorySink(),
        state: state(),
        options: { since: 1_700_000_000, until: 1_700_900_000, form: 'decrypted' as const },
        onProgress: () => undefined,
      });
      expect(fake.asked[0]).toEqual([
        'export.begin',
        { since: 1_700_000_000, until: 1_700_900_000, form: 'decrypted' },
      ]);
    });

    it('asks the last read for only the bytes left', async () => {
      const data = archive(MIB + 5);
      const fake = phone(data);
      const sink = new MemorySink();
      await pullArchive({
        ask: fake.ask,
        sink,
        state: state(),
        options,
        onProgress: () => undefined,
      });
      expect(fake.reads().map((read) => read.length)).toEqual([READ_BYTES, 5]);
      expect(Buffer.compare(sink.saved, Buffer.from(data))).toBe(0);
    });

    vaultIt('shows the rides done and the bytes written while it builds and reads', async () => {
      const fake = phone(archive(2 * MIB), { building: 2 });
      const seen: { ridesDone: number; rides: number; written: number }[] = [];
      await pullArchive({
        ask: fake.ask,
        sink: new MemorySink(),
        state: state(),
        options,
        pollMs: 0,
        onProgress: (progress) => seen.push(progress),
      });
      expect(seen[0]).toMatchObject({ ridesDone: 1, rides: 4, written: 0 });
      expect(seen.at(-1)).toMatchObject({ ridesDone: 4, rides: 4, written: 2 * MIB });
    });

    it('reports the originals the phone left out once the archive is ready', async () => {
      const ride = { key: 'ride-a', source: 'import', start: 1_700_000_000 };
      const data = archive(10);
      const seen: PullProgress['unreadableOriginals'][] = [];

      await pullArchive({
        ask: phone(data, { building: 1, unreadable: [ride] }).ask,
        sink: new MemorySink(),
        state: state(),
        options,
        pollMs: 0,
        onProgress: (progress) => seen.push(progress.unreadableOriginals),
      });

      expect(seen[0]).toEqual([]);
      expect(seen.at(-1)).toEqual([ride]);
    });

    it('resumes a dropped link at the bytes written and saves the same bytes', async () => {
      const data = archive(3 * MIB);
      const fake = phone(data);
      fake.dropAfter(MIB);
      const sink = new MemorySink();
      const held = state();
      await expect(
        pullArchive({ ask: fake.ask, sink, state: held, options, onProgress: () => undefined })
      ).rejects.toThrow('not connected');
      expect(held.written).toBe(MIB);
      expect(sink.closed).toBe(false);
      expect(sink.aborted).toBe(false);

      await pullArchive({ ask: fake.ask, sink, state: held, options, onProgress: () => undefined });

      expect(fake.asked.filter(([method]) => method === 'export.begin')).toHaveLength(1);
      expect(fake.reads().map((read) => read.offset)).toEqual([0, MIB, MIB, 2 * MIB]);
      expect(Buffer.compare(sink.saved, Buffer.from(data))).toBe(0);
    });

    it('refuses to resume when the phone holds another archive', async () => {
      const first = phone(archive(2 * MIB));
      first.dropAfter(MIB);
      const sink = new MemorySink();
      const held = state();
      await pullArchive({
        ask: first.ask,
        sink,
        state: held,
        options,
        onProgress: () => undefined,
      }).catch(() => undefined);
      const other = phone(archive(2 * MIB).map((byte) => byte ^ 1));
      await expect(
        pullArchive({ ask: other.ask, sink, state: held, options, onProgress: () => undefined })
      ).rejects.toThrow();
      expect(other.reads()).toEqual([]);
      expect(sink.aborted).toBe(true);
    });

    it('ends with the phone’s reason when the build fails, and writes nothing', async () => {
      const fake = phone(archive(10), { failure: 'no space left' });
      const sink = new MemorySink();
      await expect(
        pullArchive({ ask: fake.ask, sink, state: state(), options, onProgress: () => undefined })
      ).rejects.toThrow('no space left');
      expect(sink.chunks).toEqual([]);
      expect(sink.aborted).toBe(true);
      expect(fake.reads()).toEqual([]);
    });

    it('aborts the sink and sends no done when a range arrives with a flipped byte', async () => {
      const data = archive(2 * MIB);
      const fake = phone(data);
      let reads = 0;
      const ask = async (method: string, params: object) => {
        const reply = await fake.ask(method, params);
        if (method === 'export.read' && ++reads === 2) {
          const bad = (reply as Uint8Array).slice();
          bad[7] ^= 1;
          return bad;
        }
        return reply;
      };
      const sink = new MemorySink();
      await expect(
        pullArchive({ ask, sink, state: state(), options, onProgress: () => undefined })
      ).rejects.toThrow(/does not match/);
      expect(sink.aborted).toBe(true);
      expect(sink.closed).toBe(false);
      expect(fake.asked.map(([method]) => method)).not.toContain('export.done');
    });

    it('checks the digest across a resume, over the bytes written before the drop', async () => {
      const data = archive(3 * MIB);
      const fake = phone(data);
      fake.dropAfter(MIB);
      const sink = new MemorySink();
      const held = state();
      await pullArchive({
        ask: fake.ask,
        sink,
        state: held,
        options,
        onProgress: () => undefined,
      }).catch(() => undefined);
      await pullArchive({ ask: fake.ask, sink, state: held, options, onProgress: () => undefined });
      expect(sink.closed).toBe(true);
    });

    it('stops when told to, reads no further and leaves the file to the caller', async () => {
      const fake = phone(archive(3 * MIB));
      const sink = new MemorySink();
      const controller = new AbortController();
      await expect(
        pullArchive({
          ask: fake.ask,
          sink,
          state: state(),
          options,
          signal: controller.signal,
          onProgress: ({ written }) => {
            if (written >= MIB) controller.abort();
          },
        })
      ).rejects.toThrow();
      expect(fake.reads()).toHaveLength(1);
      expect(sink.aborted).toBe(false);
      expect(sink.closed).toBe(false);
    });
  });

  describe('a raw reply frame', () => {
    const RAW = 4;
    const LAST = 2;
    function frame(id: number, seq: number, flags: number, body: Uint8Array) {
      const out = new Uint8Array(10 + body.length);
      const view = new DataView(out.buffer);
      view.setUint8(0, 1);
      view.setUint8(1, flags);
      view.setUint32(2, id);
      view.setUint32(6, seq);
      out.set(body, 10);
      return out;
    }

    it('settles an ask with its joined bytes, which are not read as JSON', async () => {
      const replies = new Replies();
      const bytes = Uint8Array.of(0x50, 0x4b, 3, 4, 0, 255, 128);
      const asked = (id: number) => id === 9;
      expect(await replies.take(frame(9, 0, RAW, bytes.slice(0, 3)), asked)).toBeUndefined();
      const reply = await replies.take(frame(9, 1, RAW | LAST, bytes.slice(3)), asked);
      expect(reply?.id).toBe(9);
      expect(Array.from(reply?.result as Uint8Array)).toEqual(Array.from(bytes));
    });

    vaultIt('is an empty result when the one frame carries nothing', async () => {
      const reply = await new Replies().take(frame(9, 0, RAW | LAST, new Uint8Array()), () => true);
      expect((reply?.result as Uint8Array).length).toBe(0);
    });
  });

  describe('the save picker for an export', () => {
    it('offers a CSV table as text and every archive as a zip', async () => {
      const offered: { suggestedName: string; types: { accept: Record<string, string[]> }[] }[] =
        [];
      const host = {
        showSaveFilePicker: async (options: (typeof offered)[number]) => {
          offered.push(options);
          return {
            createWritable: async () => ({
              write: async () => undefined,
              close: async () => undefined,
              abort: async () => undefined,
            }),
          };
        },
      };
      await openSink('veloq-export-2026-12-04.csv', host);
      await openSink('veloq-export-2026-12-04-fit.zip', host);
      expect(offered[0].suggestedName).toBe('veloq-export-2026-12-04.csv');
      expect(offered[0].types[0].accept).toEqual({ 'text/csv': ['.csv'] });
      expect(offered[1].types[0].accept).toEqual({ 'application/zip': ['.zip'] });
    });
  });

  describe('the export builder address', () => {
    it('carries a selection and its form, and reads them back from the address', () => {
      const href = exportBuilderHref(['ride/1', 'ride,2', 'ride 3'], 'gpx');
      expect(href.startsWith('#/library/export?')).toBe(true);
      expect(exportRequestOf(parse(href))).toEqual({
        keys: ['ride/1', 'ride,2', 'ride 3'],
        form: 'gpx',
      });
    });

    vaultIt(
      'reads the whole library and no form from the bare address, and drops a form it does not know',
      () => {
        expect(exportRequestOf(parse('#/library/export'))).toEqual({ keys: null, form: null });
        expect(exportRequestOf(parse('#/library/export?keys=&form=tcx'))).toEqual({
          keys: null,
          form: null,
        });
      }
    );
  });

  describe('a form the phone refuses', () => {
    it('is refused with the phone’s own words when the failed estimate names it', () => {
      const refusal = new Error('unknown variant `fit`, expected one of `encrypted`, `decrypted`');
      expect(refusalOf('fit', refusal)).toBe(refusal.message);
    });

    vaultIt('is not refused by a failure that names no form, or names another form only', () => {
      expect(refusalOf('fit', new Error('not connected'))).toBeNull();
      expect(
        refusalOf('encrypted', new Error('unknown variant `fit`, expected one of `encrypted`'))
      ).toBeNull();
      expect(refusalOf('table', new Error('the library tables are locked'))).toBeNull();
      expect(refusalOf('gpx', null)).toBeNull();
    });
  });

  describe('the privacy trim the phone holds', () => {
    it('is the radius when a home and a radius are set', () => {
      expect(privacyTrimOf({ homeLat: '-33.8688', homeLng: '151.2093', radiusM: '250' })).toEqual({
        radiusM: 250,
      });
    });

    vaultIt('is none without a home, at a zero radius, or with no radius', () => {
      expect(privacyTrimOf({ homeLat: null, homeLng: null, radiusM: '250' })).toBeNull();
      expect(privacyTrimOf({ homeLat: '-33.8688', homeLng: '151.2093', radiusM: '0' })).toBeNull();
      expect(privacyTrimOf({ homeLat: '-33.8688', homeLng: '151.2093', radiusM: null })).toBeNull();
    });
  });
});

describe('connectPageTransferWaits', () => {
  /**
   * Scenario: a library export or an archive import is under way on a linked page, and the phone
   * refuses one write with "phone locked" because the app is not in front, then takes it again.
   *
   * Expected behaviour: the refusal is the phone being away, not a failure. The page shows the
   * transfer waiting, keeps the bytes it has, and goes on over the same connection: the export
   * finishes with every byte saved and the sink never aborted, and the import finishes resuming
   * from the offset the phone holds, without sending any byte twice.
   */

  /** What `import.summary` answers for a scan that found `fresh` new rides and nothing else. */

  /** What `import.status` answers in `state`, having stored `stored`. */

  /** What the fake phone answers one ask: a result, a refusal, or the raw bytes of a range. */

  /**
   * The frames that carry one reply: version 1, the flags, the ask's id, the frame's sequence
   * number, then its piece of the body. A reply longer than one frame is cut into pieces the
   * way the link cuts them, and only the last frame carries the last flag.
   */

  /** Waits for the link's own asynchronous steps, which derive the room on the threadpool. */

  /**
   * A page linked to a phone over a stand-in data channel. Every ask the page sends on the
   * channel is answered by `phone` the way the link answers it: the hello as text, each later
   * reply as a frame. The binary frames the page sends are collected in `received`.
   */

  /** Every distinct phase the transfer's state passes through, in order. */

  describe('a transfer waits out a phone that is away', () => {
    it(
      'finishes a library export after the phone refuses one range, with every byte saved',
      async () => {
        const data = archiveConnectPageTransferWaits(3 * MIB);
        const digest = createHash('sha256').update(data).digest('hex');
        let reads = 0;
        let refused = false;
        const session = await linkedSession((method, params) => {
          switch (method) {
            case 'export.begin':
              return { result: { exportId: 'e1' } };
            case 'export.status':
              return {
                result: {
                  state: 'ready',
                  bytes: data.length,
                  rides: 1,
                  ridesDone: 1,
                  sha256: digest,
                  error: null,
                },
              };
            case 'export.read': {
              reads += 1;
              if (reads === 3 && !refused) {
                refused = true;
                return { error: PHONE_LOCKED };
              }
              const offset = params.offset as number;
              return data.slice(offset, offset + (params.length as number));
            }
            case 'export.done':
              return { result: {} };
            default:
              return { error: `unknown method: ${method}` };
          }
        }, []);
        const sink = new MemorySink();
        const phases = phasesOf(session, (snapshot) => snapshot.libraryExport?.phase);
        let awayWhileWaiting = false;
        session.subscribe(() => {
          if (session.get().libraryExport?.away) awayWhileWaiting = true;
        });

        await session.exportLibrary({ since: null, until: null, form: 'encrypted' }, sink);

        expect(session.get().libraryExport).toMatchObject({ phase: 'finished', error: null });
        expect(phases).toContain('waiting');
        expect(awayWhileWaiting).toBe(true);
        expect(session.get().libraryExport?.away).toBe(false);
        expect(phases).not.toContain('failed');
        expect(sink.aborted).toBe(false);
        expect(sink.closed).toBe(true);
        expect(Buffer.compare(sink.saved, Buffer.from(data))).toBe(0);
        expect(reads).toBe(4);
      },
      LIMIT_MS
    );

    it(
      'finishes an import after the phone refuses the commit, resuming at the bytes it holds',
      async () => {
        const bytes = archiveConnectPageTransferWaits(4096);
        const file = new File([bytes], 'rides.zip');
        const received: ArrayBuffer[] = [];
        const heldBytes = () =>
          received.reduce((sum, part) => sum + part.byteLength - FRAME_HEADER, 0);
        const offsets: number[] = [];
        let commits = 0;
        let confirmed = false;
        const session = await linkedSession((method) => {
          switch (method) {
            case 'import.begin':
              offsets.push(heldBytes());
              return { result: { importId: 7, offset: heldBytes() } };
            case 'import.commit':
              commits += 1;
              return commits === 1 ? { error: PHONE_LOCKED } : { result: { jobId: 7 } };
            case 'import.summary':
              return summaryOf(1);
            case 'import.confirm':
              confirmed = true;
              return { result: { ok: true } };
            case 'import.status':
              return confirmed ? statusOf('done', 1) : statusOf('scanned', 0);
            default:
              return { error: `unknown method: ${method}` };
          }
        }, received);
        const phases = phasesOf(session, (snapshot) => snapshot.upload?.phase);
        let awayWhileWaiting = false;
        session.subscribe(() => {
          if (session.get().upload?.away) awayWhileWaiting = true;
          if (session.get().upload?.phase === 'previewed') session.confirmImport();
        });

        const outcome = await session.importArchive(file).then(
          () => null,
          (error: unknown) => error
        );

        expect(outcome).toBeNull();
        expect(session.get().upload).toMatchObject({ phase: 'finished', error: null });
        expect(phases).toContain('waiting');
        expect(awayWhileWaiting).toBe(true);
        expect(session.get().upload?.away).toBe(false);
        expect(phases).not.toContain('failed');
        expect(commits).toBe(2);
        expect(offsets).toEqual([0, bytes.length]);
        expect(heldBytes()).toBe(bytes.length);
      },
      LIMIT_MS
    );

    it(
      'asks the phone to stop a running import and ends as cancelled with what was stored',
      async () => {
        const file = new File([archiveConnectPageTransferWaits(2048)], 'rides.zip');
        const received: ArrayBuffer[] = [];
        let stops = 0;
        let confirmed = false;
        const session = await linkedSession((method) => {
          switch (method) {
            case 'import.begin':
              return { result: { importId: 3, offset: received.length ? 2048 : 0 } };
            case 'import.commit':
              return { result: { jobId: 3 } };
            case 'import.summary':
              return summaryOf(4);
            case 'import.confirm':
              confirmed = true;
              return { result: { ok: true } };
            case 'import.stop':
              stops += 1;
              return { result: { ok: true } };
            case 'import.status':
              if (!confirmed) return statusOf('scanned', 0);
              return stops === 0 ? statusOf('running', 2) : statusOf('stopped', 2, 'cancelled');
            default:
              return { error: `unknown method: ${method}` };
          }
        }, received);
        session.subscribe(() => {
          const phase = session.get().upload?.phase;
          if (phase === 'previewed') session.confirmImport();
          if (phase === 'importing') session.stopImport();
        });

        await session.importArchive(file);

        expect(stops).toBe(1);
        expect(session.get().upload).toMatchObject({
          phase: 'cancelled',
          job: { stored: 2, stopped: 'cancelled' },
        });
      },
      LIMIT_MS
    );
  });

  /**
   * Scenario: the page sends an archive, the phone scans it, and the athlete reads the preview, or
   * stops the import while it is still being sent.
   *
   * Expected behaviour: the commit stores nothing. The page asks after its own import by the id
   * `import.begin` answered, draws the scan's counts, and calls `import.confirm` only once the
   * athlete confirms. A stop during the send discards the begun import by that id, so no spool is
   * left on the phone for a sweep, and nothing is committed.
   */

  describe('an import waits for the athlete to confirm its preview', () => {
    it(
      'shows the scan and stores nothing until the athlete confirms',
      async () => {
        const file = new File([archiveConnectPageTransferWaits(2048)], 'rides.zip');
        const asked: { method: string; params: Record<string, unknown> }[] = [];
        let confirmed = false;
        const session = await linkedSession((method, params) => {
          asked.push({ method, params });
          switch (method) {
            case 'import.begin':
              return { result: { importId: 11, offset: 0 } };
            case 'import.commit':
              return { result: { jobId: 11 } };
            case 'import.summary':
              return summaryOf(3);
            case 'import.confirm':
              confirmed = true;
              return { result: { ok: true } };
            case 'import.status':
              return confirmed ? statusOf('done', 3) : statusOf('scanned', 0);
            default:
              return { error: `unknown method: ${method}` };
          }
        }, []);

        const importing = session.importArchive(file);
        await until(() => session.get().upload?.phase === 'previewed');
        await new Promise((resolve) => setTimeout(resolve, 50));

        expect(session.get().upload?.phase).toBe('previewed');
        expect(session.get().upload?.summary?.totals.new).toBe(3);
        expect(asked.some((ask) => ask.method === 'import.confirm')).toBe(false);

        session.confirmImport();
        await importing;

        expect(session.get().upload).toMatchObject({ phase: 'finished', job: { stored: 3 } });
        expect(asked.filter((ask) => ask.method === 'import.confirm')).toEqual([
          { method: 'import.confirm', params: { importId: 11 } },
        ]);
        for (const ask of asked.filter((one) => one.method === 'import.status')) {
          expect(ask.params).toEqual({ importId: 11 });
        }
      },
      LIMIT_MS
    );

    it.each(['unreadable', 'unstorable'])(
      'ends in the stopped phase when the phone stops the import as %s',
      async (reason) => {
        const file = new File([archiveConnectPageTransferWaits(2048)], 'rides.zip');
        let confirmed = false;
        const session = await linkedSession((method) => {
          switch (method) {
            case 'import.begin':
              return { result: { importId: 13, offset: 0 } };
            case 'import.commit':
              return { result: { jobId: 13 } };
            case 'import.summary':
              return summaryOf(2);
            case 'import.confirm':
              confirmed = true;
              return { result: { ok: true } };
            case 'import.status':
              return confirmed ? statusOf('stopped', 0, reason) : statusOf('scanned', 0);
            default:
              return { error: `unknown method: ${method}` };
          }
        }, []);

        const importing = session.importArchive(file);
        await until(() => session.get().upload?.phase === 'previewed');
        session.confirmImport();
        await importing;

        expect(session.get().upload).toMatchObject({
          phase: 'stopped',
          job: { state: 'stopped', stopped: reason },
        });
      },
      LIMIT_MS
    );

    it(
      'imports through importArchive taken off the session, as a page passes it on',
      async () => {
        const file = new File([archiveConnectPageTransferWaits(2048)], 'rides.zip');
        let confirmed = false;
        const session = await linkedSession((method) => {
          switch (method) {
            case 'import.begin':
              return { result: { importId: 12, offset: 0 } };
            case 'import.commit':
              return { result: { jobId: 12 } };
            case 'import.summary':
              return summaryOf(2);
            case 'import.confirm':
              confirmed = true;
              return { result: { ok: true } };
            case 'import.status':
              return confirmed ? statusOf('done', 2) : statusOf('scanned', 0);
            default:
              return { error: `unknown method: ${method}` };
          }
        }, []);
        const { importArchive, confirmImport } = session;

        const importing = importArchive(file);
        await until(() => session.get().upload?.phase === 'previewed');
        confirmImport();
        await importing;

        expect(session.get().upload).toMatchObject({ phase: 'finished', job: { stored: 2 } });
      },
      LIMIT_MS
    );

    vaultIt(
      'discards an import stopped at its preview and stores nothing',
      async () => {
        const file = new File([archiveConnectPageTransferWaits(2048)], 'rides.zip');
        const asked: string[] = [];
        const cancelled: unknown[] = [];
        const session = await linkedSession((method, params) => {
          asked.push(method);
          switch (method) {
            case 'import.begin':
              return { result: { importId: 12, offset: 0 } };
            case 'import.commit':
              return { result: { jobId: 12 } };
            case 'import.summary':
              return summaryOf(2);
            case 'import.cancel':
              cancelled.push(params);
              return { result: { ok: true } };
            case 'import.status':
              return statusOf('scanned', 0);
            default:
              return { error: `unknown method: ${method}` };
          }
        }, []);
        session.subscribe(() => {
          if (session.get().upload?.phase === 'previewed') session.stopImport();
        });

        await session.importArchive(file);

        expect(session.get().upload?.phase).toBe('cancelled');
        await until(() => cancelled.length > 0);
        expect(cancelled).toEqual([{ importId: 12 }]);
        expect(asked).not.toContain('import.confirm');
        expect(asked).not.toContain('import.stop');
      },
      LIMIT_MS
    );

    vaultIt(
      'cancels the begun import by its id when stopped during the send',
      async () => {
        const file = new File([archiveConnectPageTransferWaits(PAYLOAD_BYTES * 4)], 'rides.zip');
        const received: ArrayBuffer[] = [];
        const asked: string[] = [];
        const cancelled: unknown[] = [];
        const session = await linkedSession((method, params) => {
          asked.push(method);
          switch (method) {
            case 'import.begin':
              return { result: { importId: 9, offset: 0 } };
            case 'import.cancel':
              cancelled.push(params);
              return { result: { ok: true } };
            default:
              return { error: `unknown method: ${method}` };
          }
        }, received);
        session.subscribe(() => {
          const upload = session.get().upload;
          if (upload?.phase === 'sending' && upload.done > 0) session.stopImport();
        });

        await session.importArchive(file);

        expect(session.get().upload?.phase).toBe('cancelled');
        expect(received.length).toBeLessThan(4);
        await until(() => cancelled.length > 0);
        expect(cancelled).toEqual([{ importId: 9 }]);
        expect(asked).not.toContain('import.commit');
      },
      LIMIT_MS
    );

    it(
      'reports nothing sent from the sending phase until the phone has taken bytes',
      async () => {
        const file = new File([archiveConnectPageTransferWaits(PAYLOAD_BYTES * 4)], 'rides.zip');
        const received: ArrayBuffer[] = [];
        const session = await linkedSession(
          (method) =>
            method === 'import.begin'
              ? { result: { importId: 9, offset: 0 } }
              : { error: `unknown method: ${method}` },
          received
        );
        const sending: number[] = [];
        session.subscribe(() => {
          const upload = session.get().upload;
          if (upload?.phase === 'sending') sending.push(upload.done);
        });
        session.subscribe(() => {
          if (session.get().upload?.phase === 'sending' && sending.length > 1) session.stopImport();
        });

        await session.importArchive(file);

        expect(sending[0]).toBe(0);
        expect(sending.every((done) => done < file.size)).toBe(true);
      },
      LIMIT_MS
    );
  });
});
