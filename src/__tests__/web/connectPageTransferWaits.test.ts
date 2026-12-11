/**
 * Scenario: a library export or an archive import is under way on a linked page, and the phone
 * refuses one write with "phone locked" because the app is not in front, then takes it again.
 *
 * Expected behaviour: the refusal is the phone being away, not a failure. The page shows the
 * transfer waiting, keeps the bytes it has, and goes on over the same connection: the export
 * finishes with every byte saved and the sink never aborted, and the import finishes resuming
 * from the offset the phone holds, without sending any byte twice.
 */

import { createHash } from 'crypto';

import type { ArchiveSink } from '../../../web/connect/exportArchive';
import {
  FRAME_BYTES,
  PAGE_MIN_PROTOCOL,
  PAGE_PROTOCOL,
  PHONE_LOCKED,
} from '../../../web/connect/link';
import * as copyModule from '../../../web/connect/copy';
import { createSession, type Session } from '../../../web/connect/session';
import * as syncModule from '../../../web/connect/sync';
import { FRAME_HEADER, PAYLOAD_BYTES } from '../../../web/connect/upload';

const PHONE = 'sha-256 BB:BB';
const SECRET = new Uint8Array(32).fill(9);
const MIB = 1024 * 1024;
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
  'import.preview',
  'import.confirm',
  'import.cancel',
  'import.stop',
];

/** What `import.preview` answers for a scan that found `fresh` new rides and nothing else. */
const previewOf = (fresh: number) => ({
  result: {
    preview: {
      runId: 1,
      confirmed: false,
      totals: { new: fresh, enhances: 0, held: 0, notActivity: 0, unsupported: 0, unreadable: 0 },
      kind: 'new',
      firstStart: null,
      lastStart: null,
      sports: [],
      entries: [],
    },
  },
});

/** What `import.status` answers in `state`, having stored `stored`. */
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

/** What the fake phone answers one ask: a result, a refusal, or the raw bytes of a range. */
type Answer = { result?: unknown; error?: string } | Uint8Array;
type Phone = (method: string, params: Record<string, unknown>) => Answer;

function archive(length: number): Uint8Array<ArrayBuffer> {
  return Uint8Array.from({ length }, (_, n) => (n * 13 + (n >> 8)) % 251);
}

/**
 * The frames that carry one reply: version 1, the flags, the ask's id, the frame's sequence
 * number, then its piece of the body. A reply longer than one frame is cut into pieces the
 * way the link cuts them, and only the last frame carries the last flag.
 */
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

/** Waits for the link's own asynchronous steps, which derive the room on the threadpool. */
async function until(condition: () => boolean) {
  const limit = Date.now() + 10_000;
  while (!condition()) {
    if (Date.now() > limit) throw new Error('the link did not reach the step the test waits for');
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
}

/**
 * A page linked to a phone over a stand-in data channel. Every ask the page sends on the
 * channel is answered by `phone` the way the link answers it: the hello as text, each later
 * reply as a frame. The binary frames the page sends are collected in `received`.
 */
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

/** Every distinct phase the transfer's state passes through, in order. */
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

describe('a transfer waits out a phone that is away', () => {
  it(
    'finishes a library export after the phone refuses one range, with every byte saved',
    async () => {
      const data = archive(3 * MIB);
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
      const bytes = archive(4096);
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
          case 'import.preview':
            return previewOf(1);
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
      const file = new File([archive(2048)], 'rides.zip');
      const received: ArrayBuffer[] = [];
      let stops = 0;
      let confirmed = false;
      const session = await linkedSession((method) => {
        switch (method) {
          case 'import.begin':
            return { result: { importId: 3, offset: received.length ? 2048 : 0 } };
          case 'import.commit':
            return { result: { jobId: 3 } };
          case 'import.preview':
            return previewOf(4);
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
      const file = new File([archive(2048)], 'rides.zip');
      const asked: { method: string; params: Record<string, unknown> }[] = [];
      let confirmed = false;
      const session = await linkedSession((method, params) => {
        asked.push({ method, params });
        switch (method) {
          case 'import.begin':
            return { result: { importId: 11, offset: 0 } };
          case 'import.commit':
            return { result: { jobId: 11 } };
          case 'import.preview':
            return previewOf(3);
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
      expect(session.get().upload?.preview?.totals.new).toBe(3);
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

  it(
    'imports through importArchive taken off the session, as a page passes it on',
    async () => {
      const file = new File([archive(2048)], 'rides.zip');
      let confirmed = false;
      const session = await linkedSession((method) => {
        switch (method) {
          case 'import.begin':
            return { result: { importId: 12, offset: 0 } };
          case 'import.commit':
            return { result: { jobId: 12 } };
          case 'import.preview':
            return previewOf(2);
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
      const file = new File([archive(2048)], 'rides.zip');
      const asked: string[] = [];
      const cancelled: unknown[] = [];
      const session = await linkedSession((method, params) => {
        asked.push(method);
        switch (method) {
          case 'import.begin':
            return { result: { importId: 12, offset: 0 } };
          case 'import.commit':
            return { result: { jobId: 12 } };
          case 'import.preview':
            return previewOf(2);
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
      const file = new File([archive(PAYLOAD_BYTES * 4)], 'rides.zip');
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
});
