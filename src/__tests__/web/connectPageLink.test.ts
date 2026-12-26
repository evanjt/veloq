import methodTable from '../../../web/connect/methods.json';
import { preset } from '../../../web/connect/period';
import { readFileSync } from 'fs';
import path from 'path';
import {
  BAD_ID_ERROR,
  PAGE_MIN_PROTOCOL,
  PAGE_PROTOCOL,
  DIRECT_LIMIT_MS,
  UNLINK_WAIT_MS,
  Replies,
  PageStale,
  UnreadableReply,
  VersionRefused,
  certificateFingerprint,
  directCredentials,
  directDescription,
  farewellOf,
  linkHost,
  pairingHost,
  utcDay,
  LINK_LIFETIME_SECS,
  linkLapsed,
  invitation,
  negotiate,
  newPairingKey,
  pairingCertificate,
  pairingCredentials,
  pairingToBeSigned,
  ADDRESS_REDIAL_MS,
  NAME_PORTS,
  PAIRING_ROOM_MS,
  refusedHello,
  isSame,
  changedRevision,
  resultDigest,
  olderPage,
  peerConfiguration,
  proof,
  retryDelay,
  roomFor,
  openSetup,
  sealSetup,
  setupKey,
  step,
  type State,
} from '../../../web/connect/link';
import { feedPageAsk } from '../../../web/connect/feedReads';
import {
  PHONE_LOCKED,
  PHONE_NO_ANSWER,
  phoneAway,
  writeNotice,
} from '../../../web/connect/notices';
import { periodAsks } from '../../../web/connect/fitness';
import { canRetry, isLinking, waitingKey } from '../../../web/connect/connection';
import * as copyModule from '../../../web/connect/copy';
import type { CopyStore, SealedRecord } from '../../../web/connect/copyStore';
import { createSession, type Environment } from '../../../web/connect/session';
import * as syncModule from '../../../web/connect/sync';
import { createClient, type Channel } from '../../../web/connect/client';
import { HIDDEN_LEAVE_MS, IDLE_REST_MS } from '../../../web/connect/session';
import { HEARTBEAT_MS, PING, SILENCE_LIMIT_MS } from '../../shared/link/relayHeartbeat';

const BROWSER = 'sha-256 AA:AA';

const PHONE = 'sha-256 BB:BB';

const SEVENS = new Uint8Array(32).fill(7);

const doing = (result: { effects: { do: string }[] }) => result.effects.map((effect) => effect.do);

function connected(): State {
  return {
    name: 'connected',
    phone: PHONE,
    attempt: 0,
    version: PAGE_PROTOCOL,
    methods: ['link.hello', 'feed.page', 'activity.summary'],
  };
}

const vectors = JSON.parse(
  readFileSync(
    path.join(__dirname, '../../../modules/veloqrs/rust/veloqrs/examples/link/vectors.json'),
    'utf8'
  )
) as {
  inputs: {
    browserFingerprint: string;
    phoneFingerprint: string;
    secretHex: string;
    shortReply: string;
    longReply: string;
    resultText: string;
    pairingKeyHex: string;
    day: number;
    setupOffer: string;
    setupAnswer: string;
    setupOfferNonceHex: string;
    setupAnswerNonceHex: string;
  };
  outputs: {
    room: string;
    linkTtlSecs: number;
    linkLapses: { renewedAt: number; now: number; lapsed: boolean }[];
    browserProof: string;
    phoneProof: string;
    shortFrames: string[];
    longFrames: string[];
    resultDigest: string;
    direct: { ufrag: string; pwd: string; description: string };
    pairing: { ufrag: string; pwd: string; certificateHex: string; fingerprint: string };
    names: { link: string; pairing: string };
    utcDays: { at: number; day: number }[];
    setup: {
      at: number;
      windowSecs: number;
      browserKeyHex: string;
      phoneKeyHex: string;
      sealedOffer: string;
      sealedAnswer: string;
    };
  };
};

const fromHex = (hex: string) => new Uint8Array(Buffer.from(hex, 'hex'));

const LAST = 2;

function frame(id: number, seq: number, flags: number, body: Uint8Array, version = 1) {
  const out = new Uint8Array(10 + body.length);
  const view = new DataView(out.buffer);
  view.setUint8(0, version);
  view.setUint8(1, flags);
  view.setUint32(2, id);
  view.setUint32(6, seq);
  out.set(body, 10);
  return out;
}

const text = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));

/**
 * A session over stand-ins for every browser API. `relayOnly` keeps direct
 * connection off, so the page goes straight to the relay room as a page
 * with no local route does.
 */
function standInSession(
  phone: string | null,
  withSecret = true,
  {
    expires = 1e12,
    certificate = true,
    relayOnly = false,
    store,
  }: {
    expires?: number;
    certificate?: boolean;
    relayOnly?: boolean;
    /** The copy's store, where the test has put a kept place. */
    store?: CopyStore;
  } = {}
) {
  const kept = new Map<string, unknown>([
    ...(relayOnly ? [['direct', false] as const] : []),
    ...(certificate
      ? [
          [
            'certificate',
            {
              expires,
              getFingerprints: () => [{ algorithm: 'sha-256', value: 'AA:AA' }],
            },
          ] as const,
        ]
      : []),
    ...(phone === null ? [] : [['phone', phone] as const]),
    ...(withSecret ? [['roomSecret', new Uint8Array(32).fill(9)] as const] : []),
  ]);
  const clock = fakeClock();
  let shown = true;
  const tabListeners: (() => void)[] = [];
  const sockets: StandInRelay[] = [];
  const reloads = jest.fn(async () => true);
  const peers: StandInPeerView[] = [];
  let refuseDescription = false;

  class StandInSocket implements StandInRelay {
    onopen: (() => void) | null = null;
    onclose: (() => void) | null = null;
    onmessage: ((event: { data: string }) => void) | null = null;
    sent: string[] = [];
    closed = false;
    constructor(readonly url: string) {
      sockets.push(this);
    }
    send(data: string) {
      this.sent.push(data);
    }
    close() {
      this.closed = true;
    }
  }

  class StandInPeer {
    connectionState = 'new';
    iceGatheringState = 'complete';
    localDescription: { type: string; sdp: string } | null = null;
    remoteDescription: { type: string; sdp: string } | null = null;
    onconnectionstatechange: (() => void) | null = null;
    channel = {
      readyState: 'open',
      bufferedAmount: 0,
      binaryType: '',
      onopen: null as (() => void) | null,
      onclose: null as (() => void) | null,
      onmessage: null as ((event: { data: unknown }) => void) | null,
      sent: [] as string[],
      send(data: string) {
        this.sent.push(data);
      },
      close() {},
      addEventListener() {},
      removeEventListener() {},
    };
    constructor(readonly config: unknown) {
      peers.push(this);
    }
    createDataChannel() {
      return this.channel;
    }
    async createOffer() {
      return { type: 'offer', sdp: 'v=0\r\n' };
    }
    async setLocalDescription(description: { type: string; sdp: string }) {
      this.localDescription = description;
    }
    async setRemoteDescription(description: { type: string; sdp: string }) {
      if (refuseDescription) throw new Error('bad description');
      this.remoteDescription = description;
    }
    addEventListener() {}
    close() {}
  }

  const env: Environment = {
    WebSocket: StandInSocket as unknown as typeof WebSocket,
    RTCPeerConnection: StandInPeer as unknown as typeof RTCPeerConnection,
    generateCertificate: async () =>
      ({
        expires: 1e12,
        getFingerprints: () => [{ algorithm: 'sha-256', value: 'BB:BB' }],
      }) as unknown as RTCCertificate,
    now: clock.now,
    timezoneOffset: () => 0,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    setInterval: clock.setInterval,
    clearInterval: clock.clearInterval,
    keys: {
      read: async <T>(key: string) => kept.get(key) as T | undefined,
      write: async (key: string, value: unknown) => {
        kept.set(key, value);
      },
      drop: async (key: string) => {
        kept.delete(key);
      },
    },
    copy: store ?? {
      get: async () => undefined,
      put: async () => {},
      drop: async () => {},
      clear: async () => {},
      count: async () => 0,
      names: async () => [],
    },
    builds: async () => [],
    navigate: () => {},
    reload: reloads,
    userAgent: 'Mozilla/5.0 (X11; Linux x86_64) Firefox/120.0',
    debug: false,
    deferred: { copy: async () => copyModule, sync: async () => syncModule },
    tab: {
      visible: () => shown,
      onChange: (listener) => tabListeners.push(listener),
    },
  };

  return {
    session: createSession(env),
    setShown: (next: boolean) => {
      shown = next;
      for (const listener of tabListeners) listener();
    },
    sockets,
    peers,
    kept,
    reloads,
    clock,
    refuseDescriptions: () => {
      refuseDescription = true;
    },
  };
}

interface StandInPeerView {
  config: unknown;
  remoteDescription: { type: string; sdp: string } | null;
  onconnectionstatechange: (() => void) | null;
  channel: {
    onopen: (() => void) | null;
    onclose: (() => void) | null;
    onmessage: ((event: { data: unknown }) => void) | null;
    sent: string[];
  };
}

interface StandInRelay {
  url: string;
  sent: string[];
  closed: boolean;
  onopen: (() => void) | null;
  onclose: (() => void) | null;
  onmessage: ((event: { data: string }) => void) | null;
}

function fakeClock(start = 1_000) {
  type Timer = { due: number; every: number | null; work: () => void };
  let at = start;
  let nextId = 1;
  const pending = new Map<number, Timer>();
  const schedule = (work: () => void, ms: number, every: number | null) => {
    const id = nextId++;
    pending.set(id, { due: at + ms, every, work });
    return id;
  };
  const clear = (timer: unknown) => {
    pending.delete(timer as number);
  };
  return {
    now: () => at,
    setTimeout: (work: () => void, ms: number) => schedule(work, ms, null),
    clearTimeout: clear,
    setInterval: (work: () => void, ms: number) => schedule(work, ms, ms),
    clearInterval: clear,
    advance(ms: number) {
      const end = at + ms;
      for (;;) {
        let first: [number, Timer] | null = null;
        for (const entry of pending) {
          if (entry[1].due <= end && (first === null || entry[1].due < first[1].due)) {
            first = entry;
          }
        }
        if (first === null) break;
        const [id, timer] = first;
        at = timer.due;
        if (timer.every === null) pending.delete(id);
        else timer.due += timer.every;
        timer.work();
      }
      at = end;
    },
  };
}

const SETTLE_LIMIT_MS = 2_000;

async function settle(condition: () => boolean) {
  const until = Date.now() + SETTLE_LIMIT_MS;
  while (!condition() && Date.now() < until) {
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
}

async function linkedSession(store?: CopyStore) {
  const stand = standInSession(PHONE, true, { relayOnly: true, ...(store ? { store } : {}) });
  await stand.session.start();
  await settle(() => stand.sockets.length === 1);
  const [relay] = stand.sockets;
  relay.onopen?.();
  stand.session.dispatch({ type: 'peer' });
  await settle(() => relay.sent.length === 1);
  stand.session.dispatch({ type: 'open' });
  return stand;
}

const base64urlOf = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64url');

describe('connectPageLink', () => {
  /**
   * Scenario: the connect page at web/connect/ pairs a browser with the phone,
   * reconnects to it, and shows what the phone serves.
   *
   * Expected behaviour: the page derives the same room and proofs the engine
   * does, so the two agree byte for byte. A drop while connected forgets every
   * fetched row and goes back to waiting. A phone that answers with another
   * certificate than the one paired is refused, and the page pairs afresh.
   */

  describe('the derivations the engine repeats', () => {
    const { inputs, outputs } = vectors;
    const secret = fromHex(inputs.secretHex);

    it('meets the phone in the room the engine derives under the pairing secret', async () => {
      expect(await roomFor(secret, inputs.browserFingerprint, inputs.phoneFingerprint)).toBe(
        outputs.room
      );
    });

    it('seals and opens the setup messages byte for byte as the engine does', async () => {
      const { setup } = outputs;
      const browserKey = await setupKey(
        secret,
        inputs.browserFingerprint,
        inputs.phoneFingerprint,
        'browser'
      );
      const phoneKey = await setupKey(
        secret,
        inputs.browserFingerprint,
        inputs.phoneFingerprint,
        'phone'
      );
      expect(Buffer.from(browserKey).toString('hex')).toBe(setup.browserKeyHex);
      expect(Buffer.from(phoneKey).toString('hex')).toBe(setup.phoneKeyHex);
      const sealed = await sealSetup(
        browserKey,
        'offer',
        inputs.setupOffer,
        setup.at,
        fromHex(inputs.setupOfferNonceHex)
      );
      expect(JSON.parse(sealed)).toEqual(JSON.parse(setup.sealedOffer));
      expect(await openSetup(phoneKey, 'answer', setup.sealedAnswer, setup.at + 5, new Map())).toBe(
        inputs.setupAnswer
      );
      expect(sealed).not.toContain('fingerprint');
    });

    it('refuses a setup message that is changed, stale, repeated, the wrong kind or the wrong direction', async () => {
      const { setup } = outputs;
      const phoneKey = fromHex(setup.phoneKeyHex);
      const browserKey = fromHex(setup.browserKeyHex);
      const seen = new Map();
      await expect(
        openSetup(browserKey, 'answer', setup.sealedAnswer, setup.at, seen)
      ).rejects.toThrow();
      await expect(
        openSetup(
          phoneKey,
          'offer',
          setup.sealedAnswer.replace('"answer"', '"offer"'),
          setup.at,
          seen
        )
      ).rejects.toThrow();
      await expect(
        openSetup(phoneKey, 'answer', setup.sealedAnswer, setup.at + setup.windowSecs + 1, seen)
      ).rejects.toThrow('stale');
      expect(seen.size).toBe(0);
      await openSetup(phoneKey, 'answer', setup.sealedAnswer, setup.at, seen);
      await expect(
        openSetup(phoneKey, 'answer', setup.sealedAnswer, setup.at, seen)
      ).rejects.toThrow('repeat');
    });

    it('makes the proofs the engine verifies and sends', async () => {
      const browser = await proof(
        secret,
        'browser',
        inputs.browserFingerprint,
        inputs.phoneFingerprint
      );
      const phone = await proof(
        secret,
        'phone',
        inputs.browserFingerprint,
        inputs.phoneFingerprint
      );
      expect(Buffer.from(browser, 'base64url').toString('hex')).toBe(outputs.browserProof);
      expect(Buffer.from(phone, 'base64url').toString('hex')).toBe(outputs.phoneProof);
    });

    it('digests a result text to the lower-case hex the engine digests it to', async () => {
      expect(await resultDigest(inputs.resultText)).toBe(outputs.resultDigest);
    });

    it('reads a same reply and the revision an event carries', () => {
      expect(isSame({ id: 4, same: true })).toBe(true);
      expect(isSame({ id: 4, result: {} })).toBe(false);
      expect(changedRevision({ id: 0, event: 'changed', generation: 3, revision: 9 })).toBe(9);
      expect(changedRevision({ id: 0, event: 'changed', generation: 3 })).toBeUndefined();
      expect(changedRevision({ id: 0, event: 'farewell', revision: 9 })).toBeUndefined();
    });

    it('reads the frames the engine writes back into the reply', async () => {
      const short = new Replies();
      const [only] = outputs.shortFrames;
      expect(await short.take(fromHex(only), () => true)).toEqual(JSON.parse(inputs.shortReply));

      const long = new Replies();
      let reply: unknown;
      for (const frames of outputs.longFrames) reply = await long.take(fromHex(frames), () => true);
      expect(reply).toEqual(JSON.parse(inputs.longReply));
    });

    it('names its kind and asks every right a method needs, delete included', () => {
      const code = JSON.parse(
        invitation({ room: 'room-0123456789abcdefghij', secret: SEVENS, fp: BROWSER, now: 1000 })
      );
      expect(code.kind).toBe('browser');
      const needed = new Set(methodTable.methods.map((method) => method.scope));
      expect([...code.scope].sort()).toEqual([...needed].sort());
      expect(code.scope).toContain('delete');
    });

    it('asks every method of the table by its name', () => {
      const sent: string[] = [];
      const channel: Channel = {
        readyState: 'open',
        binaryType: '',
        onmessage: null,
        send: (text) => sent.push((JSON.parse(text) as { method: string }).method),
      };
      const client = createClient(channel);
      const names = methodTable.methods.map((method) => method.name);
      for (const name of names) void client.ask(name as never, {} as never).catch(() => {});
      expect(sent).toEqual(names);
      client.hangUp();
    });

    it('asks the STUN server the page names for its public address', () => {
      const certificate = { expires: 1 } as unknown as RTCCertificate;
      expect(peerConfiguration(certificate, 'stun.example.org:3478').iceServers).toEqual([
        { urls: 'stun:stun.example.org:3478' },
      ]);
    });
  });

  describe('the connect page state machine', () => {
    it('tries the phone at once when the athlete asks, from waiting, connecting and update', () => {
      const waiting: State = { name: 'waiting', phone: PHONE, attempt: 3 };
      const again = step(waiting, { type: 'retry' });
      expect(again.state).toEqual(waiting);
      expect(again.effects).toEqual([{ do: 'hangUp' }, { do: 'retry', delay: 0 }]);

      const connecting: State = { name: 'connecting', phone: PHONE, attempt: 2 };
      const reconnecting = step(connecting, { type: 'retry' });
      expect(reconnecting.state).toEqual({
        name: 'waiting',
        phone: PHONE,
        attempt: 2,
      });
      expect(reconnecting.effects).toEqual([{ do: 'hangUp' }, { do: 'retry', delay: 0 }]);

      const updating: State = { name: 'update', phone: PHONE };
      const joined = step(updating, { type: 'retry' });
      expect(joined.state).toEqual({ name: 'waiting', phone: PHONE, attempt: 0 });
      expect(joined.effects).toEqual([{ do: 'joinLinked', phone: PHONE }]);
    });

    it('takes a pairing at the address into the room once the phone joins it, and no direct dial replaces that offer', () => {
      const invitation = { room: 'room', secret: new Uint8Array(32), exp: 0, presented: PHONE };
      const inviting: State = { name: 'inviting', invitation, attempt: 0 };
      const joined = step(inviting, { type: 'peer' });
      expect(joined.state).toMatchObject({ name: 'inviting', relayed: true });
      expect(joined.effects).toEqual([{ do: 'offer' }]);
      expect(step(joined.state, { type: 'directFailed' })).toEqual({
        state: joined.state,
        effects: [],
      });
      const answered = step(joined.state, { type: 'answered', fingerprint: 'sha-256 CC:CC' });
      expect(answered.state).toEqual({
        name: 'proving',
        invitation,
        phone: 'sha-256 CC:CC',
        relayed: true,
      });
    });

    it('keeps the shell under a banner while the link is trying, and offers retry when it is down', () => {
      const waiting: State = { name: 'waiting', phone: PHONE, attempt: 1 };
      const connecting: State = { name: 'connecting', phone: PHONE, attempt: 0 };
      const live = connected();
      const updating: State = { name: 'update', phone: PHONE };
      const unpaired: State = { name: 'unpaired' };

      expect(isLinking(waiting)).toBe(true);
      expect(isLinking(connecting)).toBe(true);
      expect(isLinking(live)).toBe(false);
      expect(isLinking(updating)).toBe(false);
      expect(isLinking(unpaired)).toBe(false);

      expect(canRetry(waiting)).toBe(true);
      expect(canRetry(connecting)).toBe(true);
      expect(canRetry(updating)).toBe(true);
      expect(canRetry(live)).toBe(false);
      expect(canRetry(unpaired)).toBe(false);
    });

    it('refuses a phone that answers with another certificate, and pairs afresh', () => {
      const connecting: State = { name: 'connecting', phone: PHONE, attempt: 0 };
      const next = step(connecting, {
        type: 'answered',
        fingerprint: 'sha-256 EE:EE',
      });
      expect(next.state).toEqual({ name: 'unpaired', notice: 'refused' });
      expect(doing(next)).toEqual(['hangUp', 'signOut', 'forget', 'invite']);
    });

    it('carries on with the phone it paired with', () => {
      const connecting: State = { name: 'connecting', phone: PHONE, attempt: 2 };
      const answered = step(connecting, { type: 'answered', fingerprint: PHONE });
      expect(answered.state).toEqual(connecting);
      const open = step(answered.state, { type: 'open' });
      expect(open.state).toEqual({
        name: 'connected',
        phone: PHONE,
        attempt: 0,
        methods: null,
        version: null,
      });
      expect(doing(open)).toEqual(['leaveRelay', 'hello']);
    });

    it('pairs only once the phone confirms, then remembers it', () => {
      const code = {
        room: 'room-0123456789abcdefghij',
        secret: SEVENS,
        exp: 2000,
      };
      let state = step({ name: 'unpaired' }, { type: 'invited', invitation: code }).state;
      expect(state.name).toBe('inviting');
      state = step(state, { type: 'peer' }).state;
      state = step(state, { type: 'answered', fingerprint: PHONE }).state;
      expect(state.name).toBe('proving');
      const open = step(state, { type: 'open' });
      expect(doing(open)).toEqual(['prove']);

      const proved = step(open.state, { type: 'proved', ok: true });
      expect(proved.state.name).toBe('confirming');
      expect(doing(proved)).toEqual(['pollStatus']);
      expect(doing(step(proved.state, { type: 'status', value: 'waiting' }))).toEqual([
        'pollStatus',
      ]);

      const confirmed = step(proved.state, {
        type: 'status',
        value: 'confirmed',
      });
      expect(confirmed.state.name).toBe('connected');
      expect(confirmed.effects).toEqual([
        { do: 'leaveRelay' },
        { do: 'remember', phone: PHONE },
        { do: 'hello' },
      ]);
    });

    it('starts over when the phone declines, or the proof fails', () => {
      const confirming: State = {
        name: 'confirming',
        invitation: {
          room: 'room-0123456789abcdefghij',
          secret: SEVENS,
          exp: 2000,
        },
        phone: PHONE,
      };
      const declined = step(confirming, { type: 'status', value: 'declined' });
      expect(declined.state).toEqual({ name: 'unpaired', notice: 'declined' });
      expect(doing(declined)).toEqual(['hangUp', 'signOut', 'invite']);

      const proving: State = { ...confirming, name: 'proving' };
      const failed = step(proving, { type: 'proved', ok: false });
      expect(failed.state).toEqual({ name: 'unpaired', notice: 'refused' });
      expect(doing(failed)).not.toContain('remember');
    });
  });

  describe('the page learns what the phone speaks before it asks for anything', () => {
    const listed = ['link.hello', 'feed.page', 'activity.summary'];
    const opened = (): State => ({
      name: 'connected',
      phone: PHONE,
      attempt: 0,
      methods: null,
      version: null,
    });

    it('reloads itself at once when the phone speaks only a newer protocol', () => {
      const next = step(opened(), {
        type: 'hello',
        protocol: PAGE_PROTOCOL + 1,
        methods: [...listed, 'activity.streams'],
      });
      expect(next.state).toEqual({ name: 'reload', phone: PHONE });
      expect(doing(next)).toEqual(['hangUp', 'reload']);
    });

    it('speaks the highest version both hold when the phone names a range', () => {
      const next = step(opened(), {
        type: 'hello',
        protocol: PAGE_PROTOCOL,
        minProtocol: PAGE_MIN_PROTOCOL,
        maxProtocol: PAGE_PROTOCOL + 1,
        methods: listed,
      });
      expect(next.state).toMatchObject({
        name: 'connected',
        version: PAGE_PROTOCOL,
      });
    });

    it('reloads itself when the phone refuses the page version from a range above it', () => {
      const refused = new VersionRefused(PAGE_PROTOCOL + 2, PAGE_PROTOCOL + 3);
      const next = step(opened(), refusedHello(refused));
      expect(next.state).toEqual({ name: 'reload', phone: PHONE });
      expect(doing(next)).toEqual(['hangUp', 'reload']);
    });

    it('speaks the version both hold to a phone whose range reaches past the page, and reloads for the newer page', () => {
      const next = step(opened(), {
        type: 'hello',
        protocol: PAGE_PROTOCOL + 1,
        minProtocol: PAGE_PROTOCOL,
        maxProtocol: PAGE_PROTOCOL + 1,
        methods: listed,
      });
      expect(next.state).toMatchObject({ name: 'connected', version: PAGE_PROTOCOL });
      expect(next.effects).toEqual([{ do: 'speak', version: PAGE_PROTOCOL }, { do: 'reload' }]);
    });

    it('does not reload for a phone whose newest version matches the page', () => {
      const next = step(opened(), {
        type: 'hello',
        protocol: PAGE_PROTOCOL,
        minProtocol: PAGE_MIN_PROTOCOL,
        maxProtocol: PAGE_PROTOCOL,
        methods: listed,
      });
      expect(doing(next)).toEqual(['speak']);
    });

    it('reloads itself when the phone says the page is older than it, and closes the connection', () => {
      const next = step(opened(), { type: 'stale' });
      expect(next.state).toEqual({ name: 'reload', phone: PHONE });
      expect(doing(next)).toEqual(['hangUp', 'reload']);
      expect(step(next.state, { type: 'stale' }).effects).toEqual([]);
    });

    it('asks for an older build when the phone refuses a version below the page range', () => {
      const next = step(opened(), refusedHello(new VersionRefused(1, PAGE_MIN_PROTOCOL - 1)));
      expect(next.state).toEqual({ name: 'update', phone: PHONE });
      expect(next.effects).toEqual([
        { do: 'hangUp' },
        { do: 'redirect', protocol: PAGE_MIN_PROTOCOL - 1 },
      ]);
    });

    it('shows the update state when the phone lacks the feed the page opens with', () => {
      const next = step(opened(), {
        type: 'hello',
        protocol: PAGE_PROTOCOL,
        methods: ['link.hello'],
      });
      expect(next.state).toEqual({ name: 'update', phone: PHONE });
      expect(doing(next)).not.toContain('fetchFeed');
    });
  });

  describe('the page and the phone agree on the highest version both speak', () => {
    it('chooses from the two ranges, and a phone that names one version speaks that alone', () => {
      expect(negotiate({ protocol: 3, minProtocol: 2, maxProtocol: 3 })).toBe(3);
      expect(negotiate({ protocol: 2 })).toBe(2);
      expect(negotiate({ protocol: 3 })).toBe(3);
      expect(negotiate({ protocol: 9, minProtocol: 3, maxProtocol: 9 })).toBe(PAGE_PROTOCOL);
    });

    it('chooses none when the ranges do not meet', () => {
      expect(negotiate({ protocol: PAGE_PROTOCOL + 1 })).toBeNull();
      expect(negotiate({ protocol: PAGE_MIN_PROTOCOL - 1 })).toBeNull();
      expect(negotiate({ protocol: 6, minProtocol: 5, maxProtocol: 6 })).toBeNull();
    });
  });

  describe('the page sends a phone below its range to the build that speaks its version', () => {
    const builds = [
      { path: 'v4/', min: 3, max: 4 },
      { path: 'v3/', min: 2, max: 3 },
      { path: 'v2/', min: 1, max: 2 },
    ];

    it('picks the newest kept build whose range holds the phone version', () => {
      expect(olderPage(builds, 2, 4)).toBe('v3/');
      expect(olderPage(builds, 1, 4)).toBe('v2/');
    });
  });

  /** A frame as the engine writes it: version, flags, request id, sequence, body. */

  describe('the page puts framed replies back together', () => {
    it('fails every ask in flight when a frame has another version, since the phone speaks another format', async () => {
      const replies = new Replies();
      const waiting = replies.wait(7);
      const outcome = expect(waiting).rejects.toBeInstanceOf(UnreadableReply);
      await replies.take(frame(7, 0, LAST, text({ id: 7 }), 2), (id) => id === 7);
      await outcome;
      await expect(waiting).rejects.toThrow('version 2');
      expect(replies.has(7)).toBe(false);
    });
  });

  describe('an ask waits for its reply only so long', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it('rejects an ask the phone answers as from an older page, naming the phone build', async () => {
      const replies = new Replies();
      const waiting = replies.wait(4);
      replies.settle({
        id: 4,
        error: 'This Connect page is older than Veloq 9.9.9 on the phone: reload the page.',
        reload: true,
        app: '9.9.9',
      });
      const error = await waiting.catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(PageStale);
      expect(error).toMatchObject({ app: '9.9.9' });
    });

    it('rejects a version the phone refuses with the range the phone names', async () => {
      const replies = new Replies();
      const waiting = replies.wait(4);
      replies.settle({ id: 4, error: 'version', minProtocol: 2, maxProtocol: 3 });
      const error = await waiting.catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(VersionRefused);
      expect(error).toMatchObject({ minProtocol: 2, maxProtocol: 3 });
    });
  });

  describe('the feed screen asks the phone for a filtered page', () => {
    const none = { families: [], needle: '' };

    it('asks the engine for the chosen column and direction, and for none by default', () => {
      expect(feedPageAsk(none, 100, { column: 'distance', dir: 'desc' }).sort).toEqual({
        key: 'distance',
        descending: true,
      });
      expect(feedPageAsk(none, 0, { column: 'time', dir: 'asc' }).sort).toEqual({
        key: 'movingTime',
        descending: false,
      });
      expect(feedPageAsk({ ...none, sort: { column: 'climb', dir: 'desc' } }, 0).sort).toEqual({
        key: 'elevationGain',
        descending: true,
      });
      expect(feedPageAsk(none, 0).sort).toBeNull();
    });
  });

  describe('a transfer reads a locked phone as the phone being away', () => {
    it('takes only the locked phone’s refusal as the phone being away', () => {
      expect(phoneAway(new Error(PHONE_LOCKED))).toBe(true);
      expect(phoneAway(PHONE_LOCKED)).toBe(true);
      expect(phoneAway(new Error('phone locked, again'))).toBe(false);
      expect(phoneAway(new Error('not connected'))).toBe(false);
      expect(phoneAway(new Error(BAD_ID_ERROR))).toBe(false);
      expect(phoneAway(undefined)).toBe(false);
    });
  });

  describe('a phone that stopped waiting is told in the page’s own words', () => {
    it('translates the engine’s timeout and leaves other text alone', () => {
      expect(writeNotice(new Error(PHONE_NO_ANSWER))).toBe('connectPage.notice.phoneNoAnswer');
      expect(writeNotice(new Error('the phone did not answer, again'))).toBeUndefined();
    });
  });

  describe('the fitness page asks one read per panel', () => {
    const now = new Date(2026, 2, 15, 9, 30, 0);

    it('asks a custom range for its own two days', () => {
      const [wellness, thresholds] = periodAsks(
        { kind: 'custom', from: '2026-01-01', to: '2026-01-31' },
        now
      );
      expect(wellness?.params).toEqual({ oldest: '2026-01-01', newest: '2026-01-31' });
      expect(thresholds?.params).toEqual({ oldest: '2026-01-01', newest: '2026-01-31' });
    });

    it('asks all time from the epoch, to the end of today', () => {
      const [wellness] = periodAsks(preset('allTime'), now);
      expect(wellness?.params).toEqual({ oldest: '1970-01-01', newest: '2026-03-15' });
    });
  });

  describe('the page acts on the phone saying why it is leaving', () => {
    it('dials again after a disconnect on the phone only when the athlete asks', () => {
      const away = step(connected(), { type: 'farewell', reason: 'disconnected' }).state;
      for (const event of [{ type: 'drop' }, { type: 'relayClosed' }, { type: 'peer' }] as const) {
        expect(step(away, event)).toEqual({ state: away, effects: [] });
      }
      const asked = step(away, { type: 'retry' });
      expect(asked.state).toEqual({ name: 'waiting', phone: PHONE, attempt: 1 });
      expect(asked.effects.length).toBeGreaterThan(0);
    });

    it('reads a window that closed as a sync cut short: keeps its rows, retries and asks nothing of the athlete', async () => {
      const next = step(connected(), { type: 'farewell', reason: 'windowClosed' });
      expect(next.state).toEqual({
        name: 'waiting',
        phone: PHONE,
        attempt: 1,
        reason: 'windowClosed',
      });
      expect(next.effects).toEqual([{ do: 'hangUp' }, { do: 'retry', delay: retryDelay(0) }]);
      expect(waitingKey(next.state)).toBe('connectPage.waiting.body');
      expect(waitingKey(next.state)).not.toBe(
        waitingKey(step(connected(), { type: 'farewell', reason: 'background' }).state)
      );

      const replies = new Replies();
      const reply = await replies.take(
        frame(0, 0, LAST, text({ event: 'farewell', reason: 'windowClosed' })),
        () => true
      );
      expect(farewellOf(reply!)).toBe('windowClosed');
    });

    it('forgets the phone and pairs afresh when it was removed on the phone', () => {
      const next = step(connected(), { type: 'farewell', reason: 'removed' });
      expect(next.state).toEqual({ name: 'unpaired', notice: 'removed' });
      expect(doing(next)).toEqual(['hangUp', 'signOut', 'forget', 'invite']);
    });
  });

  /**
   * A session with every browser API stood in for. The kept certificate and the
   * phone are read from `kept`; the relay socket records what is sent to it; the
   * peer connection's data channel is open from the start, so each state is
   * reached by the event that moves it.
   */

  /** The part of a stand-in peer connection a test reads and drives. */

  /** The part of a relay socket a test reads and drives. */

  /**
   * The timers and clock a session runs on. Nothing fires until a test moves
   * the clock with `advance`, so each heartbeat, silence and retry is due when
   * the test says so.
   */

  /**
   * Waits for the browser's own asynchronous steps to finish, up to a bound. The
   * room is derived by `crypto.subtle`, which finishes on the threadpool, so the
   * bound is in time rather than in event-loop turns.
   */

  /** A session that has reached connected through the relay, the offer and the open channel. */

  describe('a page older than the phone reloads itself', () => {
    it('tells the session when the phone answers any ask as from an older page', async () => {
      const channel: Channel = {
        readyState: 'open',
        binaryType: 'blob',
        send: () => {},
        onmessage: null,
      };
      const stale = jest.fn();
      const client = createClient(channel, undefined, undefined, undefined, stale);
      const asked = client
        .ask('export.begin', {
          since: null,
          until: null,
          form: 'encrypted',
          sports: null,
          keys: null,
        })
        .catch(() => 'refused');
      const body = new TextEncoder().encode(
        JSON.stringify({ id: 1, error: 'older page', reload: true, app: '9.9.9' })
      );
      const frame = new Uint8Array(10 + body.length);
      const view = new DataView(frame.buffer);
      view.setUint8(0, 1);
      view.setUint8(1, 2);
      view.setUint32(2, 1);
      frame.set(body, 10);
      client.speak(PAGE_PROTOCOL);
      await client.settle(frame);
      expect(await asked).toBe('refused');
      expect(stale).toHaveBeenCalledTimes(1);
    });

    it('reloads the page from the session when the phone says it is older', async () => {
      const stand = await linkedSession();
      stand.session.dispatch({ type: 'stale' });
      expect(stand.session.get().state.name).toBe('reload');
      expect(stand.reloads).toHaveBeenCalledTimes(1);
    });
  });

  describe('the session holds the page once the link has connected', () => {
    it('pairs afresh when the kept phone has no pairing secret, and opens an invitation', async () => {
      const { session, kept } = standInSession(PHONE, false);
      await session.start();
      await settle(() => session.get().state.name !== 'unpaired');
      expect(session.get().state.name).toBe('inviting');
      expect(kept.has('phone')).toBe(false);
    });

    describe('with a copy held and the sync loaded', () => {
      /** The secret `standInSession` keeps for the pairing. */
      const SECRET_KEPT = new Uint8Array(32).fill(9);

      async function linkedWithCopy() {
        const records = new Map<string, SealedRecord>();
        const store: CopyStore = {
          get: async (name) => records.get(name),
          put: async (name, record) => void records.set(name, record),
          drop: async (name) => void records.delete(name),
          clear: async () => records.clear(),
          count: async () => records.size,
          names: async () => [...records.keys()],
        };
        const copy = await copyModule.openCopy(store, SECRET_KEPT, () => 1_000);
        await copy.setPlace({ epoch: 'e1', revision: 4, owed: [], asOf: 1_000 });
        const stand = await linkedSession(store);
        await settle(() => stand.session.sync.get().asOf === 1_000);
        expect(stand.session.get().state.name).toBe('connected');
        expect(stand.session.sync.get().asOf).toBe(1_000);
        return stand;
      }

      it('shows no age or size after unlinking', async () => {
        const { session } = await linkedWithCopy();
        session.unlink();
        await settle(() => session.sync.get().asOf === null);
        expect(session.sync.get().asOf).toBeNull();
        expect(session.sync.get().bytes).toBeNull();
      });

      it('shows no age or size after the keep-a-copy switch is turned off', async () => {
        const { session } = await linkedWithCopy();
        await session.setKeepsCopy(false);
        expect(session.sync.get().asOf).toBeNull();
        expect(session.sync.get().bytes).toBeNull();
      });
    });

    it('holds from connected, through a drop and its retry, and releases on forget', async () => {
      const { session } = await linkedSession();
      expect(session.get().state.name).toBe('connected');
      expect(session.get().held).toBe(true);

      session.dispatch({ type: 'drop' });
      expect(session.get().state.name).toBe('waiting');
      expect(session.get().held).toBe(true);

      session.dispatch({ type: 'forget' });
      await settle(() => session.get().state.name === 'inviting');
      expect(session.get().state.name).toBe('inviting');
      expect(session.get().held).toBe(false);
    });

    it('keeps holding through an update, and a retry from it goes back to waiting held', async () => {
      const { session, sockets } = await linkedSession();
      session.dispatch({ type: 'mismatch' });
      expect(session.get().state.name).toBe('update');
      expect(session.get().held).toBe(true);

      session.dispatch({ type: 'retry' });
      expect(session.get().state.name).toBe('waiting');
      expect(session.get().held).toBe(true);
      await settle(() => sockets.length === 2);
      expect(sockets.length).toBe(2);
    });
  });

  describe('a page whose tab is hidden leaves the relay room', () => {
    /** Moves the clock by `ms`, with the room answering each ping as a live one does. */
    function advanceHeard(
      clock: { advance: (ms: number) => void },
      relay: StandInRelay,
      ms: number
    ) {
      for (let left = ms; left > 0; left -= HEARTBEAT_MS) {
        clock.advance(Math.min(HEARTBEAT_MS, left));
        relay.onmessage?.({ data: '{"type":"pong"}' });
      }
    }

    /**
     * Scenario: a tab waiting for the phone is hidden. Expected behaviour: after
     * the hidden limit it closes its socket and joins no room until the tab is
     * shown, when it joins once.
     */

    it('closes the socket after the limit and opens none while hidden', async () => {
      const { session, sockets, clock, setShown } = standInSession(PHONE, true, {
        relayOnly: true,
      });
      await session.start();
      await settle(() => sockets.length === 1);
      sockets[0].onopen?.();
      setShown(false);
      advanceHeard(clock, sockets[0], HIDDEN_LEAVE_MS - HEARTBEAT_MS);
      expect(sockets[0].closed).toBe(false);
      advanceHeard(clock, sockets[0], HEARTBEAT_MS);
      expect(sockets[0].closed).toBe(true);
      clock.advance(60 * 60 * 1000);
      await settle(() => sockets.length > 1);
      expect(sockets).toHaveLength(1);
    });

    it('joins the same room once when the tab is shown again', async () => {
      const { session, sockets, clock, setShown } = standInSession(PHONE, true, {
        relayOnly: true,
      });
      await session.start();
      await settle(() => sockets.length === 1);
      sockets[0].onopen?.();
      setShown(false);
      clock.advance(HIDDEN_LEAVE_MS);
      setShown(true);
      await settle(() => sockets.length === 2);
      expect(sockets[1].url).toBe(sockets[0].url);
    });

    it('does nothing when the tab is shown again before the limit', async () => {
      const { session, sockets, clock, setShown } = standInSession(PHONE, true, {
        relayOnly: true,
      });
      await session.start();
      await settle(() => sockets.length === 1);
      sockets[0].onopen?.();
      setShown(false);
      advanceHeard(clock, sockets[0], HIDDEN_LEAVE_MS - HEARTBEAT_MS);
      setShown(true);
      advanceHeard(clock, sockets[0], HIDDEN_LEAVE_MS * 2);
      expect(sockets[0].closed).toBe(false);
      expect(sockets).toHaveLength(1);
    });

    it('mints no new code for a hidden pairing page until it is shown', async () => {
      const { session, sockets, clock, setShown } = standInSession(null, true, { relayOnly: true });
      await session.start();
      await settle(() => sockets.length === 1);
      sockets[0].onopen?.();
      setShown(false);
      advanceHeard(clock, sockets[0], HIDDEN_LEAVE_MS);
      await settle(() => sockets.every((socket) => socket.closed));
      const resting = sockets.length;
      clock.advance(10 * 60 * 1000);
      await settle(() => sockets.length > resting);
      expect(sockets).toHaveLength(resting);
      setShown(true);
      await settle(() => sockets.length === resting + 1);
      expect(session.get().state.name).toBe('inviting');
    });

    describe('a visible page that has waited ten minutes with no phone rests', () => {
      /**
       * Scenario: the tab stays on view while no phone answers. Expected behaviour: after the idle
       * limit it joins no room and mints no code until the athlete resumes it.
       */

      it('opens no further socket after a waiting page closes until it is resumed', async () => {
        const { session, sockets, clock } = standInSession(PHONE, true, { relayOnly: true });
        await session.start();
        await settle(() => sockets.length === 1);
        sockets[0].onopen?.();
        advanceHeard(clock, sockets[0], IDLE_REST_MS);
        expect(session.get().resting).toBe(true);
        sockets.forEach((socket) => socket.onclose?.());
        clock.advance(60 * 60 * 1000);
        await settle(() => sockets.length > 1);
        expect(sockets).toHaveLength(1);
        session.resume();
        await settle(() => sockets.length === 2);
        expect(session.get().resting).toBe(false);
        expect(sockets[1].url).toBe(sockets[0].url);
      });

      it('mints no further code on a visible pairing page until it is resumed', async () => {
        const { session, sockets, clock } = standInSession(null, true, { relayOnly: true });
        await session.start();
        await settle(() => sockets.length === 1);
        sockets[0].onopen?.();
        advanceHeard(clock, sockets[0], IDLE_REST_MS);
        await settle(() => session.get().resting);
        await settle(() => sockets.every((socket) => socket.closed));
        const rested = sockets.length;
        clock.advance(60 * 60 * 1000);
        await settle(() => sockets.length > rested);
        expect(sockets).toHaveLength(rested);
        session.resume();
        await settle(() => sockets.length === rested + 1);
        expect(session.get().state.name).toBe('inviting');
      });

      it('dials on the first Try again after a disconnected page has rested', async () => {
        const { session, sockets, clock } = standInSession(PHONE, true, { relayOnly: true });
        await session.start();
        await settle(() => sockets.length === 1);
        sockets[0].onopen?.();
        session.dispatch({ type: 'farewell', reason: 'disconnected' });
        expect(session.get().state).toMatchObject({ name: 'waiting', reason: 'disconnected' });
        clock.advance(IDLE_REST_MS);
        await settle(() => session.get().resting);
        session.retry();
        await settle(() => !('reason' in session.get().state));
        clock.advance(0);
        await settle(() => sockets.length === 2);
        expect(sockets).toHaveLength(2);
        expect(session.get().resting).toBe(false);
      });

      it('names the rest in the waiting sentence', () => {
        const waiting = { name: 'waiting', phone: PHONE, attempt: 0 } as const;
        expect(waitingKey(waiting, true)).toBe('connectPage.waiting.resting');
      });

      it('does not rest a page whose phone has answered', async () => {
        const { session, sockets, clock } = standInSession(PHONE, true, { relayOnly: true });
        await session.start();
        await settle(() => sockets.length === 1);
        sockets[0].onopen?.();
        session.dispatch({ type: 'peer' });
        advanceHeard(clock, sockets[0], IDLE_REST_MS);
        expect(session.get().resting).toBe(false);
      });
    });
  });

  describe('a page waiting in a relay room pings its seat and rejoins a silent one', () => {
    /**
     * Scenario: the page waits in a relay room and its socket stops delivering
     * without a close, as after a laptop sleep or a change of network.
     * Expected behaviour: the page pings the seat each heartbeat. A seat silent
     * for the silence limit is replaced by a new socket for the same room, so a
     * phone that joins the room is heard on it.
     */

    const silenceDetected = Math.ceil(SILENCE_LIMIT_MS / HEARTBEAT_MS) * HEARTBEAT_MS;

    it('pings the room each heartbeat while it waits in it', async () => {
      const { session, sockets, clock } = standInSession(PHONE, true, { relayOnly: true });
      await session.start();
      await settle(() => sockets.length === 1);
      const [relay] = sockets;
      relay.onopen?.();
      clock.advance(HEARTBEAT_MS);
      expect(relay.sent).toEqual([PING]);
      clock.advance(HEARTBEAT_MS);
      expect(relay.sent).toEqual([PING, PING]);
    });

    it('replaces a socket silent for the silence limit with one for the same room', async () => {
      const { session, sockets, clock } = standInSession(PHONE, true, { relayOnly: true });
      await session.start();
      await settle(() => sockets.length === 1);
      const [silent] = sockets;
      silent.onopen?.();
      clock.advance(silenceDetected);
      expect(silent.closed).toBe(true);
      expect(sockets).toHaveLength(1);
      clock.advance(retryDelay(0));
      await settle(() => sockets.length === 2);
      expect(sockets).toHaveLength(2);
      expect(sockets[1].url).toBe(silent.url);
    });

    it('answers a phone that joins the rejoined room on the new socket', async () => {
      const { session, sockets, clock } = standInSession(PHONE, true, { relayOnly: true });
      await session.start();
      await settle(() => sockets.length === 1);
      sockets[0].onopen?.();
      clock.advance(silenceDetected);
      clock.advance(retryDelay(0));
      await settle(() => sockets.length === 2);
      const [, rejoined] = sockets;
      rejoined.onopen?.();
      rejoined.onmessage?.({ data: JSON.stringify({ type: 'peer' }) });
      await settle(() => rejoined.sent.length === 1);
      expect(JSON.parse(rejoined.sent[0])).toMatchObject({ type: 'offer' });
      expect(session.get().state.name).toBe('connecting');
    });
  });

  describe('a linked page sets up under a seal', () => {
    /**
     * Scenario: a page linked to the phone meets it in the relay room.
     * Expected behaviour: the offer goes sealed under the browser's key and
     * names no fingerprint in the clear. Only an answer sealed under the
     * phone's key is taken, and a plain answer to it is refused.
     */
    async function sealedOffer() {
      const stand = standInSession(PHONE, true, { relayOnly: true });
      await stand.session.start();
      await settle(() => stand.sockets.length === 1);
      stand.sockets[0].onopen?.();
      stand.sockets[0].onmessage?.({ data: JSON.stringify({ type: 'peer' }) });
      await settle(() => stand.sockets[0].sent.length === 1);
      return stand;
    }

    const secret = new Uint8Array(32).fill(9);

    it('sends the offer sealed under the browsers key', async () => {
      const { sockets, clock } = await sealedOffer();
      const sent = JSON.parse(sockets[0].sent[0]);
      expect(Object.keys(sent).sort()).toEqual(['sealed', 'type']);
      const plain = await openSetup(
        await setupKey(secret, BROWSER, PHONE, 'browser'),
        'offer',
        sockets[0].sent[0],
        Math.floor(clock.now() / 1000),
        new Map()
      );
      expect(JSON.parse(plain)).toMatchObject({ type: 'offer' });
    });

    it('takes an answer sealed under the phones key and refuses a plain one', async () => {
      const { session, sockets, peers, clock } = await sealedOffer();
      const answer = JSON.stringify({ type: 'answer', sdp: `a=fingerprint:${PHONE}\r\n` });
      sockets[0].onmessage?.({ data: answer });
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(peers[peers.length - 1].remoteDescription).toBeNull();

      const sealed = await sealSetup(
        await setupKey(secret, BROWSER, PHONE, 'phone'),
        'answer',
        answer,
        Math.floor(clock.now() / 1000)
      );
      sockets[0].onmessage?.({ data: sealed });
      await settle(() => peers[peers.length - 1].remoteDescription !== null);
      expect(peers[peers.length - 1].remoteDescription).toMatchObject({ type: 'answer' });
      expect(session.get().state.name).toBe('connecting');
    });
  });

  describe('a link not used for its lifetime ends on the page', () => {
    const DAY_MS = 24 * 60 * 60 * 1000;
    const LIFETIME_MS = vectors.outputs.linkTtlSecs * 1000;
    const seconds = (clock: { now: () => number }) => Math.floor(clock.now() / 1000);

    /** A session whose kept link was last renewed `ageMs` ago, on a clock well past the epoch. */
    function agedLink(ageMs: number | null) {
      const stand = standInSession(PHONE, true, { relayOnly: true });
      stand.clock.advance(100 * DAY_MS);
      if (ageMs !== null) stand.kept.set('renewedAt', seconds(stand.clock) - ageMs / 1000);
      return stand;
    }

    it('reads the lifetime the engine uses', () => {
      expect(LINK_LIFETIME_SECS).toBe(vectors.outputs.linkTtlSecs);
    });

    it('judges every case the engine judges', () => {
      for (const { renewedAt, now, lapsed } of vectors.outputs.linkLapses) {
        expect(linkLapsed(renewedAt, now)).toBe(lapsed);
      }
    });

    it('drops the link and pairs afresh with the lapsed notice a second past the lifetime', async () => {
      const { session, sockets, kept, clock } = agedLink(LIFETIME_MS + 1000);
      await session.start();
      await settle(() => session.get().state.name === 'inviting');
      await settle(() => !kept.has('phone') && !kept.has('roomSecret') && !kept.has('renewedAt'));
      expect(session.get().state).toMatchObject({ name: 'inviting', notice: 'lapsed' });
      expect(kept.has('phone')).toBe(false);
      expect(kept.has('roomSecret')).toBe(false);
      expect(kept.has('renewedAt')).toBe(false);
      // Only the new invitation's room is opened, never the old link's.
      expect(sockets).toHaveLength(0);
      clock.advance(PAIRING_ROOM_MS);
      await settle(() => sockets.length === 1);
      const { room } = JSON.parse(session.get().code ?? '{}') as { room: string };
      expect(sockets.map((socket) => socket.url.endsWith(`/${room}`))).toEqual([true]);
    });

    it('moves the lapse on when the phone answers hello', async () => {
      const { session, sockets, kept, clock } = agedLink(29 * DAY_MS);
      await session.start();
      await settle(() => sockets.length === 1);
      sockets[0].onopen?.();
      session.dispatch({ type: 'peer' });
      await settle(() => sockets[0].sent.length === 1);
      session.dispatch({ type: 'open' });
      session.dispatch({
        type: 'hello',
        protocol: PAGE_PROTOCOL,
        methods: ['link.hello', 'feed.page'],
      });
      await settle(() => kept.get('renewedAt') === seconds(clock));
      expect(kept.get('renewedAt')).toBe(seconds(clock));
    });

    it('gives a link kept before the change a full life at first load', async () => {
      const { session, sockets, kept, clock } = agedLink(null);
      await session.start();
      await settle(() => sockets.length === 1);
      expect(session.get().state.name).toBe('waiting');
      expect(kept.get('renewedAt')).toBe(seconds(clock));
    });

    it('ends a page left waiting across the lapse when it is resumed', async () => {
      const { session, sockets, kept, clock } = agedLink(29 * DAY_MS);
      await session.start();
      await settle(() => sockets.length === 1);
      sockets[0].onclose?.();
      clock.advance(IDLE_REST_MS);
      await settle(() => session.get().resting);
      clock.advance(2 * DAY_MS);
      session.resume();
      await settle(() => session.get().state.name === 'inviting');
      expect(session.get().state).toMatchObject({ name: 'inviting', notice: 'lapsed' });
      expect(kept.has('phone')).toBe(false);
      clock.advance(PAIRING_ROOM_MS);
      await settle(() => sockets.length === 2);
      expect(sockets).toHaveLength(2);
      expect(sockets.at(-1)?.url).not.toBe(sockets[0].url);
    });
  });

  describe('the page derives the direct link the engine does', () => {
    const { inputs, outputs } = vectors;
    const secret = fromHex(inputs.secretHex);
    const phoneAddress = { address: '192.0.2.10', port: 29170 };

    it('makes the credentials the engine checks connectivity under on the day', async () => {
      const credentials = await directCredentials(
        secret,
        inputs.browserFingerprint,
        inputs.phoneFingerprint,
        inputs.day
      );
      expect(credentials).toEqual({ ufrag: outputs.direct.ufrag, pwd: outputs.direct.pwd });
    });

    it('names another fragment the next day under the same password', async () => {
      const next = await directCredentials(
        secret,
        inputs.browserFingerprint,
        inputs.phoneFingerprint,
        inputs.day + 1
      );
      expect(next.ufrag).not.toBe(outputs.direct.ufrag);
      expect(next.pwd).toBe(outputs.direct.pwd);
    });

    it('takes the UTC day the engine takes from a time in seconds', () => {
      for (const { at, day } of outputs.utcDays) expect(utcDay(at)).toBe(day);
    });

    it('works out the private names the phone answers', async () => {
      expect(
        await linkHost(secret, inputs.browserFingerprint, inputs.phoneFingerprint, inputs.day)
      ).toBe(outputs.names.link);
      expect(await pairingHost(secret, inputs.browserFingerprint)).toBe(outputs.names.pairing);
    });

    it('writes the description the engine writes for the phone at its address', async () => {
      const credentials = await directCredentials(
        secret,
        inputs.browserFingerprint,
        inputs.phoneFingerprint,
        inputs.day
      );
      expect(directDescription(credentials, inputs.phoneFingerprint, [phoneAddress], '0')).toBe(
        outputs.direct.description
      );
    });
  });

  describe('a linked page reaches the phone at its kept address first', () => {
    const ADDRESS = { address: '192.0.2.10', port: 29170 };

    /** A session whose kept link holds the settings and address a direct start reads. */
    function directSession(settings: { directOnly?: boolean; direct?: boolean } = {}) {
      const stand = standInSession(PHONE);
      stand.kept.set('direct', settings.direct ?? true);
      if (settings.directOnly) stand.kept.set('directOnly', true);
      stand.kept.set('phoneAddresses', [ADDRESS]);
      return stand;
    }

    async function expectedDescription() {
      const credentials = await directCredentials(
        new Uint8Array(32).fill(9),
        BROWSER,
        PHONE,
        utcDay(Math.floor(fakeClock().now() / 1000))
      );
      return directDescription(credentials, PHONE, [ADDRESS], '0');
    }

    it('connects with no relay socket, the derived description and no ICE server', async () => {
      const { session, sockets, peers } = directSession();
      await session.start();
      await settle(() => peers.length === 1 && peers[0].remoteDescription !== null);
      expect(sockets).toHaveLength(0);
      expect(peers[0].config).toMatchObject({ iceServers: [] });
      expect(peers[0].remoteDescription).toEqual({
        type: 'answer',
        sdp: await expectedDescription(),
      });
      peers[0].channel.onopen?.();
      expect(session.get().state).toMatchObject({ name: 'connected', phone: PHONE });
      expect(sockets).toHaveLength(0);
    });

    it('joins the linked room when nothing opens in time and direct only is off', async () => {
      const { session, sockets, peers, clock } = directSession();
      await session.start();
      await settle(() => peers.length === 2 && peers.every((peer) => peer.remoteDescription));
      clock.advance(DIRECT_LIMIT_MS);
      await settle(() => sockets.length === 1);
      expect(sockets[0].url).toMatch(/^wss:\/\/auth\.veloq\.fit\/link\//);
      expect(session.get().state).toMatchObject({ name: 'waiting', route: 'direct' });
      sockets[0].onopen?.();
      session.dispatch({ type: 'peer' });
      // The phone came to the room: its address and name are dialled again first.
      await settle(() => peers.length === 4 && peers.every((peer) => peer.remoteDescription));
      expect(peers[2].config).toMatchObject({ iceServers: [] });
      expect(peers[3].config).toMatchObject({ iceServers: [] });
      expect(sockets[0].sent).toHaveLength(0);
      clock.advance(DIRECT_LIMIT_MS);
      await settle(() => sockets[0].sent.length === 1);
      const relayed = peers.filter(
        (peer) => (peer.config as { iceServers: unknown[] }).iceServers.length > 0
      );
      expect(relayed).toHaveLength(1);
      relayed[0].channel.onopen?.();
      expect(session.get().state.name).toBe('connected');
    });

    it('opens on the kept address when the phone joins the room and the address now answers', async () => {
      const { session, sockets, peers, clock } = directSession();
      await session.start();
      await settle(() => peers.length === 2 && peers.every((peer) => peer.remoteDescription));
      clock.advance(DIRECT_LIMIT_MS);
      await settle(() => sockets.length === 1);
      sockets[0].onopen?.();
      session.dispatch({ type: 'peer' });
      await settle(() => peers.length === 4 && peers.every((peer) => peer.remoteDescription));
      peers[2].channel.onopen?.();
      expect(session.get().state).toMatchObject({ name: 'connected', setUp: 'direct' });
      expect(sockets[0].sent).toHaveLength(0);
    });

    it('dials the kept address again while it waits in the room, and connects when it opens', async () => {
      const { session, sockets, peers, clock } = directSession();
      await session.start();
      await settle(() => peers.length === 1 && peers[0].remoteDescription !== null);
      clock.advance(DIRECT_LIMIT_MS);
      await settle(() => sockets.length === 1);
      sockets[0].onopen?.();
      clock.advance(ADDRESS_REDIAL_MS);
      await settle(() => peers.length === 4 && peers[2].remoteDescription !== null);
      expect(session.get().state).toMatchObject({ name: 'waiting', route: 'direct' });
      expect(peers[2].config).toMatchObject({ iceServers: [] });
      peers[2].channel.onopen?.();
      expect(session.get().state).toMatchObject({ name: 'connected', setUp: 'direct' });
      expect(sockets[0].closed).toBe(true);
    });

    it('dials again after a failed redial, and not while the tab is hidden', async () => {
      const { session, sockets, peers, clock, setShown } = directSession();
      await session.start();
      await settle(() => peers.length === 1 && peers[0].remoteDescription !== null);
      clock.advance(DIRECT_LIMIT_MS);
      await settle(() => sockets.length === 1);
      clock.advance(ADDRESS_REDIAL_MS);
      await settle(() => peers.length === 2 && peers[1].remoteDescription !== null);
      clock.advance(DIRECT_LIMIT_MS);
      setShown(false);
      clock.advance(ADDRESS_REDIAL_MS);
      expect(peers).toHaveLength(2);
      setShown(true);
      clock.advance(ADDRESS_REDIAL_MS);
      await settle(() => peers.length === 3);
      expect(session.get().state.name).toBe('waiting');
    });

    it('answers a phone that joins the room during a redial once the redial fails', async () => {
      const { session, sockets, peers, clock } = directSession();
      await session.start();
      await settle(() => peers.length === 1 && peers[0].remoteDescription !== null);
      clock.advance(DIRECT_LIMIT_MS);
      await settle(() => sockets.length === 1);
      sockets[0].onopen?.();
      clock.advance(ADDRESS_REDIAL_MS);
      await settle(() => peers.length === 4 && peers[2].remoteDescription !== null);
      sockets[0].onmessage?.({ data: JSON.stringify({ type: 'peer' }) });
      expect(session.get().state.name).toBe('waiting');
      expect(peers).toHaveLength(4);
      clock.advance(DIRECT_LIMIT_MS);
      await settle(() => peers.length === 6 && peers[4].remoteDescription !== null);
      expect(session.get().state).toMatchObject({ name: 'connecting', held: true });
    });

    it('makes no request to the relay and tries the address again when direct only is on', async () => {
      const { session, sockets, peers, clock } = directSession({ directOnly: true });
      await session.start();
      await settle(() => peers.length === 1 && peers[0].remoteDescription !== null);
      clock.advance(DIRECT_LIMIT_MS);
      expect(session.get().state).toMatchObject({ name: 'waiting', route: 'direct' });
      expect(sockets).toHaveLength(0);
      clock.advance(retryDelay(0));
      // The address and the name are dialled again together.
      await settle(() => peers.length === 4 && peers.every((peer) => peer.remoteDescription));
      expect(sockets).toHaveLength(0);
      expect(peers[2].config).toMatchObject({ iceServers: [] });
      peers[2].channel.onopen?.();
      expect(session.get().state.name).toBe('connected');
    });

    describe.each([
      { directOnly: true, said: true },
      { directOnly: false, said: false },
    ])('the hello of a page with direct only $directOnly', ({ directOnly, said }) => {
      it(`tells the phone onlyDirect is ${said}`, async () => {
        const { session, peers } = directSession({ directOnly });
        await session.start();
        await settle(() => peers.length === 1 && peers[0].remoteDescription !== null);
        peers[0].channel.onopen?.();
        await settle(() => peers[0].channel.sent.length === 1);
        const hello = JSON.parse(peers[0].channel.sent[0]) as {
          method: string;
          params: { onlyDirect?: boolean };
        };
        expect(hello.method).toBe('link.hello');
        expect(hello.params.onlyDirect).toBe(said);
      });
    });

    const SECOND = { address: '198.51.100.7', port: 29171 };

    async function descriptionFor(address: { address: string; port: number }) {
      const credentials = await directCredentials(
        new Uint8Array(32).fill(9),
        BROWSER,
        PHONE,
        utcDay(Math.floor(fakeClock().now() / 1000))
      );
      return directDescription(credentials, PHONE, [address], '0');
    }

    it('tries the phone directly by default when an address is kept and direct was never set', async () => {
      const stand = directSession();
      stand.kept.delete('direct');
      await stand.session.start();
      await settle(() => stand.peers.length === 1 && stand.peers[0].remoteDescription !== null);
      expect(stand.sockets).toHaveLength(0);
    });

    it('stays off the direct route once the athlete turned it off', async () => {
      const { session, sockets, peers } = directSession({ direct: false });
      await session.start();
      await settle(() => sockets.length === 1);
      expect(peers).toHaveLength(0);
    });

    it('reads a page that kept one address under the old key as a one-entry list', async () => {
      const stand = standInSession(PHONE);
      stand.kept.set('phoneAddress', ADDRESS);
      await stand.session.start();
      await settle(() => stand.peers.length === 1 && stand.peers[0].remoteDescription !== null);
      expect(stand.peers[0].remoteDescription?.sdp).toBe(await descriptionFor(ADDRESS));
      expect((await stand.session.linkSettings()).address).toEqual(ADDRESS);
      await settle(() => stand.kept.has('phoneAddresses'));
      expect(stand.kept.get('phoneAddresses')).toEqual([ADDRESS]);
      expect(stand.kept.has('phoneAddress')).toBe(false);
    });

    it('dials every kept address together and connects on the first that opens, moving it to the front', async () => {
      const stand = directSession();
      stand.kept.set('phoneAddresses', [ADDRESS, SECOND]);
      await stand.session.start();
      await settle(() => stand.peers.length === 3 && stand.peers.every((p) => p.remoteDescription));
      const day = utcDay(Math.floor(fakeClock().now() / 1000));
      const name = await linkHost(new Uint8Array(32).fill(9), BROWSER, PHONE, day);
      expect(stand.peers.map((p) => p.remoteDescription?.sdp)).toEqual([
        await descriptionFor(ADDRESS),
        await descriptionFor(SECOND),
        directDescription(
          await directCredentials(new Uint8Array(32).fill(9), BROWSER, PHONE, day),
          PHONE,
          NAME_PORTS.map((port) => ({ address: name, port })),
          '0'
        ),
      ]);
      stand.peers[1].channel.onopen?.();
      expect(stand.session.get().state).toMatchObject({ name: 'connected', phone: PHONE });
      expect(stand.sockets).toHaveLength(0);
      await settle(() => (stand.kept.get('phoneAddresses') as unknown[])[0] === SECOND);
      expect(stand.kept.get('phoneAddresses')).toEqual([SECOND, ADDRESS]);
      stand.clock.advance(DIRECT_LIMIT_MS);
      expect(stand.session.get().state.name).toBe('connected');
      expect(stand.sockets).toHaveLength(0);
    });

    it('joins the relay only when every kept address failed within the limit', async () => {
      const stand = directSession();
      stand.kept.set('phoneAddresses', [ADDRESS, SECOND]);
      await stand.session.start();
      await settle(() => stand.peers.length === 2 && stand.peers.every((p) => p.remoteDescription));
      stand.peers[0].channel.onclose?.();
      expect(stand.sockets).toHaveLength(0);
      stand.clock.advance(DIRECT_LIMIT_MS);
      await settle(() => stand.sockets.length === 1);
      expect(stand.session.get().state).toMatchObject({ name: 'waiting', route: 'direct' });
    });

    it('keeps at most five addresses, newest first, with no repeat of an address and port', async () => {
      const stand = directSession();
      const older = [1, 2, 3, 4, 5].map((n) => ({ address: `203.0.113.${n}`, port: 29170 }));
      stand.kept.set('phoneAddresses', older);
      await stand.session.setLinkSettings({
        direct: true,
        directOnly: false,
        address: '203.0.113.3:29170',
      });
      expect(stand.kept.get('phoneAddresses')).toEqual([
        older[2],
        older[0],
        older[1],
        older[3],
        older[4],
      ]);
      await stand.session.setLinkSettings({
        direct: true,
        directOnly: false,
        address: '198.51.100.7:29171',
      });
      expect(stand.kept.get('phoneAddresses')).toEqual([
        SECOND,
        older[2],
        older[0],
        older[1],
        older[3],
      ]);
    });
  });

  describe('unlinking asks the phone to drop this browser first when told to', () => {
    const ADDRESS = { address: '192.0.2.10', port: 29170 };

    /** A linked page whose direct channel is open, with every ask it has sent. */
    async function openLink() {
      const stand = standInSession(PHONE);
      stand.kept.set('direct', true);
      stand.kept.set('phoneAddresses', [ADDRESS]);
      await stand.session.start();
      await settle(() => stand.peers.length === 1 && stand.peers[0].remoteDescription !== null);
      const [peer] = stand.peers;
      peer.channel.onopen?.();
      await settle(() => peer.channel.sent.length === 1);
      const asked = () =>
        peer.channel.sent.map((text) => JSON.parse(text) as { id: number; method: string });
      return { ...stand, peer, asked };
    }

    it('sends the unlink over the open channel and keeps the pairing until the phone answers', async () => {
      const { session, kept, peer, asked } = await openLink();
      session.unlink(true);
      await settle(() => asked().some((ask) => ask.method === 'link.unlink'));
      const ask = asked().find((sent) => sent.method === 'link.unlink');
      expect(ask).toBeDefined();
      expect(kept.get('phone')).toBe(PHONE);
      expect(kept.get('roomSecret')).toBeDefined();

      peer.channel.onmessage?.({ data: JSON.stringify({ id: ask?.id, result: { ok: true } }) });
      await settle(() => !kept.has('phone'));
      expect(kept.has('phone')).toBe(false);
      expect(kept.has('roomSecret')).toBe(false);
      expect(session.get().state.name).not.toBe('connected');
    });

    it('forgets after a short wait when the phone never answers', async () => {
      const { session, kept, clock, asked } = await openLink();
      session.unlink(true);
      await settle(() => asked().some((ask) => ask.method === 'link.unlink'));
      expect(kept.get('phone')).toBe(PHONE);
      clock.advance(UNLINK_WAIT_MS);
      await settle(() => !kept.has('phone'));
      expect(kept.has('roomSecret')).toBe(false);
    });

    it('forgets when the phone refuses the message, as one built before it does', async () => {
      const { session, kept, peer, asked } = await openLink();
      session.unlink(true);
      await settle(() => asked().some((ask) => ask.method === 'link.unlink'));
      const ask = asked().find((sent) => sent.method === 'link.unlink');
      peer.channel.onmessage?.({
        data: JSON.stringify({ id: ask?.id, error: 'unknown method: link.unlink' }),
      });
      await settle(() => !kept.has('phone'));
      expect(kept.has('phone')).toBe(false);
    });

    it('sends nothing when the phone is left to keep its entry', async () => {
      const { session, kept, asked } = await openLink();
      session.unlink(false);
      await settle(() => !kept.has('phone'));
      expect(kept.has('phone')).toBe(false);
      expect(asked().map((ask) => ask.method)).not.toContain('link.unlink');
    });

    it('forgets at once with no channel open, sending nothing', async () => {
      const stand = standInSession(PHONE);
      stand.kept.set('direct', true);
      stand.kept.set('phoneAddresses', [ADDRESS]);
      await stand.session.start();
      await settle(() => stand.peers.length === 1);
      stand.session.unlink(true);
      await settle(() => !stand.kept.has('phone'));
      expect(stand.kept.has('phone')).toBe(false);
      expect(stand.peers[0].channel.sent).toHaveLength(0);
    });
  });

  describe('the link settings that keep a direct connection', () => {
    const ADDRESS = { address: '192.0.2.10', port: 29170 };
    const on = { direct: true, directOnly: false, address: '192.0.2.10:29170' };

    it('keeps the switch and the typed address, and the next start tries that address', async () => {
      const stand = standInSession(PHONE);
      expect(await stand.session.setLinkSettings(on)).toBe('saved');
      expect(stand.kept.get('direct')).toBe(true);
      expect(stand.kept.get('phoneAddresses')).toEqual([ADDRESS]);
      await stand.session.start();
      await settle(() => stand.peers.length === 1 && stand.peers[0].remoteDescription !== null);
      expect(stand.sockets).toHaveLength(0);
      expect(stand.peers[0].config).toMatchObject({ iceServers: [] });
    });

    it('lists every kept address, and forgetting one keeps the next start from trying it', async () => {
      const stand = standInSession(PHONE);
      const SECOND = { address: '198.51.100.7', port: 29171 };
      stand.kept.set('direct', true);
      stand.kept.set('phoneAddresses', [ADDRESS, SECOND]);
      expect(await stand.session.keptAddresses()).toEqual([ADDRESS, SECOND]);
      await stand.session.forgetAddress(ADDRESS);
      expect(stand.kept.get('phoneAddresses')).toEqual([SECOND]);
      await stand.session.start();
      await settle(() => stand.peers.length === 1 && stand.peers[0].remoteDescription !== null);
      expect(stand.peers[0].remoteDescription?.sdp).toContain('198.51.100.7 29171 typ host');
      expect(stand.peers[0].remoteDescription?.sdp).not.toContain('192.0.2.10');
    });

    it('dials only the name at the next start once the last kept address is forgotten', async () => {
      const stand = standInSession(PHONE);
      stand.kept.set('direct', true);
      stand.kept.set('phoneAddresses', [ADDRESS]);
      await stand.session.forgetAddress(ADDRESS);
      expect(stand.kept.get('phoneAddresses')).toEqual([]);
      await stand.session.start();
      await settle(() => stand.peers.length === 1 && stand.peers[0].remoteDescription !== null);
      expect(stand.peers[0].remoteDescription?.sdp).not.toContain(ADDRESS.address);
      expect(stand.sockets).toHaveLength(0);
      stand.clock.advance(DIRECT_LIMIT_MS);
      await settle(() => stand.sockets.length === 1);
      expect(stand.peers).toHaveLength(1);
    });
  });

  describe('the page derives the certificate the phone presents while it pairs at the listener', () => {
    const { inputs, outputs } = vectors;
    const key = fromHex(inputs.pairingKeyHex);
    const point = key.slice(32, 96);
    const signature = key.slice(96);

    it('makes the credentials the engine admits a first pairing under', async () => {
      const credentials = await pairingCredentials(
        fromHex(inputs.secretHex),
        inputs.browserFingerprint
      );
      expect(credentials).toEqual({ ufrag: outputs.pairing.ufrag, pwd: outputs.pairing.pwd });
    });

    it('writes the certificate the engine writes from the same key and signature', async () => {
      const certificate = pairingCertificate(point, signature) as Uint8Array<ArrayBuffer>;
      expect(Buffer.from(certificate).toString('hex')).toBe(outputs.pairing.certificateHex);
      expect(await certificateFingerprint(certificate)).toBe(outputs.pairing.fingerprint);
    });

    it('makes a key whose certificate is signed by it and named by the fingerprint it gives', async () => {
      const { dtls, fingerprint } = await newPairingKey();
      expect(dtls).toHaveLength(160);
      const made = dtls.slice(32, 96);
      const certificate = pairingCertificate(made, dtls.slice(96)) as Uint8Array<ArrayBuffer>;
      expect(await certificateFingerprint(certificate)).toBe(fingerprint);
      const ecdsa = { name: 'ECDSA', hash: 'SHA-256' };
      const publicKey = await crypto.subtle.importKey(
        'raw',
        new Uint8Array([4, ...made]),
        { name: 'ECDSA', namedCurve: 'P-256' },
        false,
        ['verify']
      );
      expect(
        await crypto.subtle.verify(ecdsa, publicKey, dtls.slice(96), pairingToBeSigned(made))
      ).toBe(true);
      const privateKey = await crypto.subtle.importKey(
        'jwk',
        {
          kty: 'EC',
          crv: 'P-256',
          d: base64urlOf(dtls.slice(0, 32)),
          x: base64urlOf(made.slice(0, 32)),
          y: base64urlOf(made.slice(32)),
        },
        { name: 'ECDSA', namedCurve: 'P-256' },
        false,
        ['sign']
      );
      const signed = await crypto.subtle.sign(ecdsa, privateKey, new Uint8Array([1, 2, 3]));
      expect(await crypto.subtle.verify(ecdsa, publicKey, signed, new Uint8Array([1, 2, 3]))).toBe(
        true
      );
    });
  });

  describe('an unpaired page with the phone address pairs at it with no relay', () => {
    const ADDRESS = { address: '192.0.2.10', port: 29170 };
    const SECOND = { address: '198.51.100.7', port: 29171 };
    const OWN = 'sha-256 CC:CC';

    /** The answer a phone sends over the relay, naming the certificate it shows on the channel. */
    const answerSdp = (fingerprint: string) => `v=0\r\na=fingerprint:${fingerprint}\r\n`;

    /** An unpaired session told to connect directly, at `addresses`, `ADDRESS` by default. */
    async function unpairedAtAddress({
      directOnly = false,
      addresses = [ADDRESS],
    }: { directOnly?: boolean; addresses?: unknown[] } = {}) {
      const stand = standInSession(null, false);
      stand.kept.set('direct', true);
      if (directOnly) stand.kept.set('directOnly', true);
      stand.kept.set('phoneAddresses', addresses);
      await stand.session.start();
      await settle(() => stand.peers.length > 0 && stand.peers[0].remoteDescription !== null);
      const code = JSON.parse(stand.session.get().code ?? '{}') as {
        secret: string;
        dtls?: string;
      };
      const dtls = new Uint8Array(Buffer.from(code.dtls ?? '', 'base64url'));
      const presented = await certificateFingerprint(
        pairingCertificate(dtls.slice(32, 96), dtls.slice(96)) as Uint8Array<ArrayBuffer>
      );
      const secret = new Uint8Array(Buffer.from(code.secret, 'base64url'));
      return { ...stand, code, presented, secret };
    }

    /** The ask the page last sent on `peer`'s channel, answered with `result`. */
    async function answer(peer: StandInPeerView, method: string, result: unknown) {
      await settle(() => peer.channel.sent.some((text) => JSON.parse(text).method === method));
      const ask = peer.channel.sent
        .map((text) => JSON.parse(text) as { id: number; method: string; params: unknown })
        .filter((sent) => sent.method === method)
        .pop();
      if (!ask) throw new Error(`no ${method} was sent`);
      peer.channel.onmessage?.({ data: JSON.stringify({ id: ask.id, result }) });
      return ask;
    }

    it('dials the address under the invitation, proves, and keeps the phone it names, with no socket', async () => {
      const stand = await unpairedAtAddress();
      const { session, sockets, peers, kept, clock, presented, secret } = stand;
      expect(stand.code.dtls).toBeDefined();
      const credentials = await pairingCredentials(secret, BROWSER);
      const name = await pairingHost(secret, BROWSER);
      expect(peers[0].config).toMatchObject({ iceServers: [] });
      expect(peers[0].remoteDescription).toEqual({
        type: 'answer',
        sdp: directDescription(
          credentials,
          presented,
          [...NAME_PORTS.map((port) => ({ address: name, port })), ADDRESS],
          '0'
        ),
      });

      peers[0].channel.onopen?.();
      const asked = await answer(peers[0], 'pair.prove', {
        phoneProof: await proof(secret, 'phone', BROWSER, OWN),
        phone: OWN,
      });
      expect(asked.params).toMatchObject({
        proof: await proof(secret, 'browser', BROWSER, presented),
      });
      await settle(() => session.get().state.name === 'confirming');
      expect(session.get().state).toMatchObject({ name: 'confirming', phone: OWN });
      clock.advance(1_000);
      await answer(peers[0], 'pair.status', 'confirmed');
      await settle(() => kept.get('phone') === OWN);

      expect(session.get().state).toMatchObject({ name: 'connected', phone: OWN, setUp: 'direct' });
      expect(kept.get('phone')).toBe(OWN);
      expect(sockets).toHaveLength(0);
    });

    it('holds a link made for one sitting in memory and writes nothing to the browser', async () => {
      const stand = await unpairedAtAddress();
      const { session, peers, kept, clock, presented, secret } = stand;
      peers[0].channel.onopen?.();
      const asked = await answer(peers[0], 'pair.prove', {
        phoneProof: await proof(secret, 'phone', BROWSER, OWN),
        phone: OWN,
      });
      expect(asked.params).toMatchObject({
        proof: await proof(secret, 'browser', BROWSER, presented),
        once: true,
      });
      await settle(() => session.get().state.name === 'confirming');
      clock.advance(1_000);
      await answer(peers[0], 'pair.status', 'confirmed-once');
      await settle(() => session.get().state.name === 'connected');

      expect(session.get().state).toMatchObject({ name: 'connected', phone: OWN });
      expect(kept.has('phone')).toBe(false);
      expect(kept.has('roomSecret')).toBe(false);
      expect(kept.has('certificate')).toBe(false);
      expect(kept.has('renewedAt')).toBe(false);
      expect([...kept.keys()]).toEqual(['direct', 'phoneAddresses']);
    });

    it('says no copy is kept for a sitting, and its copy switch keeps none', async () => {
      const stand = await unpairedAtAddress();
      const { session, peers, clock, secret } = stand;
      peers[0].channel.onopen?.();
      await answer(peers[0], 'pair.prove', {
        phoneProof: await proof(secret, 'phone', BROWSER, OWN),
        phone: OWN,
      });
      await settle(() => session.get().state.name === 'confirming');
      clock.advance(1_000);
      await answer(peers[0], 'pair.status', 'confirmed-once');
      await settle(() => session.get().state.name === 'connected');

      expect(await session.keepsCopy()).toBe(false);
      await session.setKeepsCopy(true);
      expect(await session.keepsCopy()).toBe(false);
    });

    it('tells the phone in its first hello that a first link keeps a copy', async () => {
      const stand = await unpairedAtAddress();
      const { session, peers, clock, secret } = stand;
      peers[0].channel.onopen?.();
      await answer(peers[0], 'pair.prove', {
        phoneProof: await proof(secret, 'phone', BROWSER, OWN),
        phone: OWN,
      });
      await settle(() => session.get().state.name === 'confirming');
      clock.advance(1_000);
      await answer(peers[0], 'pair.status', 'confirmed');
      await settle(() => session.get().state.name === 'connected');
      await settle(() => peers[0].channel.sent.some((t) => JSON.parse(t).method === 'link.hello'));
      const hello = peers[0].channel.sent
        .map((t) => JSON.parse(t) as { method: string; params: { client: { keepsCopy: boolean } } })
        .find((ask) => ask.method === 'link.hello');
      expect(hello?.params.client.keepsCopy).toBe(true);
    });

    it('keeps the link as usual when the phone confirms it for good', async () => {
      const stand = await unpairedAtAddress();
      const { session, peers, kept, clock, secret } = stand;
      peers[0].channel.onopen?.();
      await answer(peers[0], 'pair.prove', {
        phoneProof: await proof(secret, 'phone', BROWSER, OWN),
        phone: OWN,
      });
      await settle(() => session.get().state.name === 'confirming');
      clock.advance(1_000);
      await answer(peers[0], 'pair.status', 'confirmed');
      await settle(() => kept.get('phone') === OWN);
      expect(kept.get('roomSecret')).toBeDefined();
      expect(kept.has('certificate')).toBe(true);
    });

    it('dials again while the phone has not scanned, and never opens the relay when direct only is on', async () => {
      const { session, sockets, peers, clock } = await unpairedAtAddress({ directOnly: true });
      clock.advance(DIRECT_LIMIT_MS);
      expect(session.get().state.name).toBe('inviting');
      await settle(() => peers.length === 2 && peers[1].remoteDescription !== null);
      expect(peers[1].remoteDescription).toEqual(peers[0].remoteDescription);
      clock.advance(PAIRING_ROOM_MS * 2);
      await settle(() => sockets.length > 0);
      expect(sockets).toHaveLength(0);
    });

    it('joins the room once the local limit passes with no answer, and pairs there when the phone scans', async () => {
      const stand = await unpairedAtAddress();
      const { session, sockets, peers, clock, secret, kept } = stand;
      clock.advance(PAIRING_ROOM_MS);
      await settle(() => sockets.length === 1);
      expect(sockets[0].url).toMatch(/^wss:\/\/auth\.veloq\.fit\/link\//);
      sockets[0].onopen?.();
      sockets[0].onmessage?.({ data: JSON.stringify({ type: 'peer' }) });
      await settle(() => sockets[0].sent.length === 1);
      expect(JSON.parse(sockets[0].sent[0])).toMatchObject({ type: 'offer' });
      const relayed = peers.filter(
        (peer) => (peer.config as { iceServers: unknown[] }).iceServers.length > 0
      );
      expect(relayed).toHaveLength(1);
      sockets[0].onmessage?.({ data: JSON.stringify({ type: 'answer', sdp: answerSdp(OWN) }) });
      await settle(() => session.get().state.name === 'proving');
      const dialled = peers.length;
      clock.advance(DIRECT_LIMIT_MS * 2);
      await settle(() => peers.length > dialled);
      expect(peers).toHaveLength(dialled);
      relayed[0].channel.onopen?.();
      const asked = await answer(relayed[0], 'pair.prove', {
        phoneProof: await proof(secret, 'phone', BROWSER, OWN),
        phone: OWN,
      });
      expect(asked.params).toMatchObject({
        proof: await proof(secret, 'browser', BROWSER, OWN),
      });
      await settle(() => session.get().state.name === 'confirming');
      clock.advance(1_000);
      await answer(relayed[0], 'pair.status', 'confirmed');
      await settle(() => kept.get('phone') === OWN);

      expect(session.get().state).toMatchObject({ name: 'connected', phone: OWN });
      expect(session.get().state).not.toHaveProperty('setUp');
      expect(kept.get('phone')).toBe(OWN);
    });

    it('dials every kept address in the one dial, and pairs where it opens', async () => {
      const stand = await unpairedAtAddress({ addresses: [ADDRESS, SECOND] });
      const { session, sockets, peers, secret, presented, kept } = stand;
      const name = await pairingHost(secret, BROWSER);
      expect(peers).toHaveLength(1);
      expect(peers[0].remoteDescription).toEqual({
        type: 'answer',
        sdp: directDescription(
          await pairingCredentials(secret, BROWSER),
          presented,
          [...NAME_PORTS.map((port) => ({ address: name, port })), ADDRESS, SECOND],
          '0'
        ),
      });
      expect(sockets).toHaveLength(0);

      peers[0].channel.onopen?.();
      const asked = await answer(peers[0], 'pair.prove', {
        phoneProof: await proof(secret, 'phone', BROWSER, OWN),
        phone: OWN,
      });
      expect(asked.params).toMatchObject({
        proof: await proof(secret, 'browser', BROWSER, presented),
      });
      await settle(() => session.get().state.name === 'confirming');
      stand.clock.advance(1_000);
      await answer(peers[0], 'pair.status', 'confirmed');
      await settle(() => kept.get('phone') === OWN);

      expect(session.get().state).toMatchObject({ name: 'connected', phone: OWN, setUp: 'direct' });
      expect(sockets).toHaveLength(0);
    });
  });

  describe('a page dials the phone by its private name before it reaches the helper server', () => {
    const ADDRESS = { address: '192.0.2.10', port: 29170 };
    const ROOM_SECRET = new Uint8Array(32).fill(9);

    /** An unpaired session with `settings` kept, started, its code read. */
    async function unpaired(settings: Record<string, unknown> = {}) {
      const stand = standInSession(null, false);
      for (const [key, value] of Object.entries(settings)) stand.kept.set(key, value);
      await stand.session.start();
      await settle(() => stand.session.get().code !== null);
      const code = JSON.parse(stand.session.get().code ?? '{}') as {
        secret: string;
        dtls?: string;
        direct?: string;
      };
      const secret = new Uint8Array(Buffer.from(code.secret, 'base64url'));
      return { ...stand, code, secret };
    }

    /** The certificate the code gives the phone to present, as the page names it. */
    async function presentedBy(dtlsText: string) {
      const dtls = new Uint8Array(Buffer.from(dtlsText, 'base64url'));
      return certificateFingerprint(
        pairingCertificate(dtls.slice(32, 96), dtls.slice(96)) as Uint8Array<ArrayBuffer>
      );
    }

    /** The newest dial once its description is set. */
    async function newestDial(peers: StandInPeerView[], count: number) {
      await settle(() => peers.length === count && peers[count - 1].remoteDescription !== null);
      return peers[count - 1];
    }

    it('carries the certificate key, dials the pairing name on the listener ports, and opens no socket for fifteen seconds', async () => {
      const { code, secret, peers, sockets, clock } = await unpaired();
      expect(code.dtls).toBeDefined();
      const dial = await newestDial(peers, 1);
      const name = await pairingHost(secret, BROWSER);
      expect(dial.config).toMatchObject({ iceServers: [] });
      expect(dial.remoteDescription?.sdp).toBe(
        directDescription(
          await pairingCredentials(secret, BROWSER),
          await presentedBy(code.dtls ?? ''),
          NAME_PORTS.map((port) => ({ address: name, port })),
          '0'
        )
      );
      clock.advance(PAIRING_ROOM_MS - 1);
      await settle(() => sockets.length > 0);
      expect(sockets).toHaveLength(0);
      clock.advance(1);
      await settle(() => sockets.length === 1);
      expect(sockets[0].url).toMatch(/^wss:\/\/auth\.veloq\.fit\/link\//);
    });

    it('opens no socket at all once a dial opened at five seconds', async () => {
      const { session, peers, sockets, clock } = await unpaired();
      await newestDial(peers, 1);
      clock.advance(5_000);
      const dial = await newestDial(peers, 2);
      dial.channel.onopen?.();
      expect(session.get().state.name).toBe('proving');
      clock.advance(PAIRING_ROOM_MS * 2);
      await settle(() => sockets.length > 0);
      expect(sockets).toHaveLength(0);
    });

    it('dials again with no pause each time a dial does not open in time', async () => {
      const { peers, clock } = await unpaired();
      const first = await newestDial(peers, 1);
      clock.advance(DIRECT_LIMIT_MS - 1);
      expect(peers).toHaveLength(1);
      clock.advance(1);
      const second = await newestDial(peers, 2);
      expect(second.remoteDescription).toEqual(first.remoteDescription);
    });

    it('lists every kept address after the name, in the one description', async () => {
      const SECOND = { address: '198.51.100.7', port: 29171 };
      const { code, secret, peers } = await unpaired({ phoneAddresses: [ADDRESS, SECOND] });
      const dial = await newestDial(peers, 1);
      const name = await pairingHost(secret, BROWSER);
      expect(dial.remoteDescription?.sdp).toBe(
        directDescription(
          await pairingCredentials(secret, BROWSER),
          await presentedBy(code.dtls ?? ''),
          [...NAME_PORTS.map((port) => ({ address: name, port })), ADDRESS, SECOND],
          '0'
        )
      );
    });

    it('tells the phone it connects only directly, and never joins the room', async () => {
      const { code, peers, sockets, clock } = await unpaired({ directOnly: true });
      expect(code.dtls).toBeDefined();
      expect(code.direct).toBe('only');
      await newestDial(peers, 1);
      clock.advance(PAIRING_ROOM_MS * 4);
      await settle(() => sockets.length > 0);
      expect(sockets).toHaveLength(0);
    });

    it('joins the room at once with no certificate when direct connection is off', async () => {
      const { code, peers, sockets } = await unpaired({ direct: false });
      await settle(() => sockets.length === 1);
      expect(code).not.toHaveProperty('dtls');
      expect(code).not.toHaveProperty('direct');
      expect(peers).toHaveLength(0);
    });

    it('closes the room when a dial opens after the page joined it', async () => {
      const { code, session, peers, sockets, clock } = await unpaired();
      await newestDial(peers, 1);
      clock.advance(PAIRING_ROOM_MS);
      await settle(() => sockets.length === 1);
      sockets[0].onopen?.();
      const dial = await newestDial(peers, 2);
      dial.channel.onopen?.();
      expect(sockets[0].closed).toBe(true);
      expect(session.get().state).toMatchObject({
        name: 'proving',
        phone: await presentedBy(code.dtls ?? ''),
      });
    });

    it('pairs through the room when the phone meets it there, and stops dialling', async () => {
      const { session, peers, sockets, clock } = await unpaired();
      await newestDial(peers, 1);
      clock.advance(PAIRING_ROOM_MS);
      await settle(() => sockets.length === 1);
      sockets[0].onopen?.();
      session.dispatch({ type: 'peer' });
      await settle(() => sockets[0].sent.length === 1);
      const relayed = peers.filter(
        (peer) => (peer.config as { iceServers: unknown[] }).iceServers.length > 0
      );
      expect(relayed).toHaveLength(1);
      sockets[0].onmessage?.({
        data: JSON.stringify({ type: 'answer', sdp: `a=fingerprint:${PHONE}\r\n` }),
      });
      await settle(() => session.get().state.name === 'proving');
      expect(session.get().state).toMatchObject({ name: 'proving', phone: PHONE });
      const dialled = peers.length;
      clock.advance(DIRECT_LIMIT_MS * 3);
      await settle(() => peers.length > dialled);
      expect(peers).toHaveLength(dialled);
      expect(sockets[0].closed).toBe(false);
    });

    it("reconnects by the day's name on the listener ports, and joins the room only when that fails", async () => {
      const { session, peers, sockets, clock } = standInSession(PHONE);
      await session.start();
      const dial = await newestDial(peers, 1);
      const day = utcDay(Math.floor(clock.now() / 1000));
      const name = await linkHost(ROOM_SECRET, BROWSER, PHONE, day);
      expect(dial.config).toMatchObject({ iceServers: [] });
      expect(dial.remoteDescription?.sdp).toBe(
        directDescription(
          await directCredentials(ROOM_SECRET, BROWSER, PHONE, day),
          PHONE,
          NAME_PORTS.map((port) => ({ address: name, port })),
          '0'
        )
      );
      expect(sockets).toHaveLength(0);
      clock.advance(DIRECT_LIMIT_MS);
      await settle(() => sockets.length === 1);
      expect(session.get().state).toMatchObject({ name: 'waiting', route: 'direct' });
    });

    it('reconnects by the name beside every kept address, in the same dial', async () => {
      const stand = standInSession(PHONE);
      stand.kept.set('phoneAddresses', [ADDRESS]);
      await stand.session.start();
      await settle(() => stand.peers.length === 2 && stand.peers.every((p) => p.remoteDescription));
      const day = utcDay(Math.floor(stand.clock.now() / 1000));
      const name = await linkHost(ROOM_SECRET, BROWSER, PHONE, day);
      const sdps = stand.peers.map((p) => p.remoteDescription?.sdp ?? '');
      expect(sdps[0]).toContain(`${ADDRESS.address} ${ADDRESS.port} typ host`);
      expect(sdps[1]).toContain(`${name} ${NAME_PORTS[0]} typ host`);
      stand.peers[1].channel.onopen?.();
      expect(stand.session.get().state).toMatchObject({ name: 'connected', phone: PHONE });
      expect(stand.sockets).toHaveLength(0);
    });
  });

  describe('a code on screen follows how the page reaches the phone', () => {
    const ADDRESS = '192.0.2.10:29170';

    it('replaces a relay code with one the listener is dialled for once direct connection is on', async () => {
      const { session, sockets, peers } = standInSession(null, false, { relayOnly: true });
      await session.start();
      await settle(() => sockets.length === 1);
      expect(JSON.parse(session.get().code ?? '{}')).not.toHaveProperty('dtls');

      await session.setLinkSettings({ direct: true, directOnly: false, address: ADDRESS });
      await settle(() => peers.length === 1);

      expect(JSON.parse(session.get().code ?? '{}')).toHaveProperty('dtls');
      expect(sockets[0].closed).toBe(true);
      expect(sockets).toHaveLength(1);
    });

    it('replaces the code with one saying the page connects only directly once that is set', async () => {
      const { session, sockets, peers } = standInSession(null, false);
      await session.start();
      await settle(() => peers.length === 1);
      const first = JSON.parse(session.get().code ?? '{}') as { room: string; direct?: string };
      expect(first.direct).toBeUndefined();

      await session.setLinkSettings({ direct: true, directOnly: true, address: '' });
      await settle(() => {
        const { code } = session.get();
        return code !== null && (JSON.parse(code) as { room: string }).room !== first.room;
      });

      expect(JSON.parse(session.get().code ?? '{}')).toMatchObject({ direct: 'only' });
      expect(sockets).toHaveLength(0);
    });
  });
});
