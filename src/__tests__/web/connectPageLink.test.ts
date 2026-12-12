import { preset } from '../../../web/connect/period';
import { readFileSync } from 'fs';
import path from 'path';
import type { ParseKeys } from 'i18next';
import zlib from 'zlib';
import {
  BAD_ID_ERROR,
  INVITATION_TTL_SECS,
  PAGE_MIN_PROTOCOL,
  PAGE_PROTOCOL,
  REPLY_TIMEOUT_MS,
  DIRECT_LIMIT_MS,
  Replies,
  PageStale,
  UnreadableReply,
  VersionRefused,
  answerFingerprint,
  bytesOf,
  certificateFingerprint,
  directCredentials,
  directDescription,
  directPeerConfiguration,
  farewellOf,
  cancelMessage,
  isSuperseded,
  LINK_LIFETIME_SECS,
  linkLapsed,
  FEED_PAGE_SIZE,
  SETTING_LABELS,
  feedPageAsk,
  feedChips,
  feedRows,
  floatsOf,
  invitation,
  negotiate,
  newPairingKey,
  pairingCertificate,
  pairingCredentials,
  pairingToBeSigned,
  PAIRING_REDIAL_MS,
  refusedHello,
  isChanged,
  isSame,
  changedRevision,
  resultDigest,
  normaliseFingerprint,
  olderPage,
  parsePhoneAddress,
  phoneAddressText,
  peerConfiguration,
  proof,
  retryDelay,
  roomFor,
  step,
  strengthPeriodDays,
  wallSeconds,
  withoutHiddenCandidates,
  PHONE_LOCKED,
  phoneAway,
  refusalText,
  writeNotice,
  type State,
} from '../../../web/connect/link';
import { periodAsks, screenAsk } from '../../../web/connect/fitness';
import { settingsAsks } from '../../../web/connect/settingsReads';
import { canRetry, isLinking, waitingKey } from '../../../web/connect/connection';
import { QueryClient, type Transport } from '../../../web/connect/query';
import * as copyModule from '../../../web/connect/copy';
import { createSession, type Environment } from '../../../web/connect/session';
import * as syncModule from '../../../web/connect/sync';
import { createClient, type Channel } from '../../../web/connect/client';
import { HEARTBEAT_MS, PING, PONG, SILENCE_LIMIT_MS } from '../../shared/link/relayHeartbeat';
import { demoScript, SHOWN_ACTIVITY } from '../__shared__/connectDemoLibrary';
import {
  buildPage,
  findChromium,
  launchConnectBrowser,
  type ConnectBrowser,
  type ConnectPage,
} from '../__shared__/headlessConnectPage';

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
  };
};

const fromHex = (hex: string) => new Uint8Array(Buffer.from(hex, 'hex'));

const GZIP = 1;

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

function standInSession(
  phone: string | null,
  withSecret = true,
  { expires = 1e12, certificate = true }: { expires?: number; certificate?: boolean } = {}
) {
  const kept = new Map<string, unknown>([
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
    reload: reloads,
    userAgent: 'Mozilla/5.0 (X11; Linux x86_64) Firefox/120.0',
    debug: false,
    deferred: { copy: async () => copyModule, sync: async () => syncModule },
  };

  return {
    session: createSession(env),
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

async function linkedSession() {
  const stand = standInSession(PHONE);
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

const TIMEOUT_MS = 90_000;

const BROWSERConnectPreviewMarks = normaliseFingerprint('sha-256', 'AA:11:22:33');

const PHONEConnectPreviewMarks = normaliseFingerprint('sha-256', 'BB:44:55:66');

const SECRET = new Uint8Array(32).fill(2);

const CONNECTED = `document.querySelector('#status[data-state="connected"]') !== null`;

const PREVIEWED = `document.querySelector('.preview .preview-track') !== null`;

const TRACK_STYLE = `(() => {
  const svg = document.querySelector('.preview .preview-track');
  const parts = {
    line: document.querySelector('.preview .preview-track .thumb-line'),
    start: document.querySelector('.preview .preview-track .thumb-start'),
    end: document.querySelector('.preview .preview-track .thumb-end'),
  };
  let panel = svg;
  while (panel && getComputedStyle(panel).backgroundColor === 'rgba(0, 0, 0, 0)') panel = panel.parentElement;
  const box = svg.getBoundingClientRect();
  const scale = Math.min(box.width, box.height) / svg.viewBox.baseVal.width;
  const style = getComputedStyle(parts.line);
  return {
    panel: getComputedStyle(panel).backgroundColor,
    line: getComputedStyle(parts.line).stroke,
    lineWidth: parseFloat(style.strokeWidth) * scale,
    start: getComputedStyle(parts.start).stroke,
    startDiameter: parts.start.getBoundingClientRect().width,
    end: getComputedStyle(parts.end).fill,
    endDiameter: parts.end.getBoundingClientRect().width,
  };
})()`;

type Style = {
  panel: string;
  line: string;
  lineWidth: number;
  start: string;
  startDiameter: number;
  end: string;
  endDiameter: number;
};

const channels = (colour: string): [number, number, number] => {
  const [r, g, b] = colour
    .match(/\d+(\.\d+)?/g)
    ?.slice(0, 3)
    .map(Number) ?? [0, 0, 0];
  return [r as number, g as number, b as number];
};

const luminance = (colour: string): number => {
  const [r, g, b] = channels(colour).map((value) => {
    const srgb = value / 255;
    return srgb <= 0.03928 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * (r as number) + 0.7152 * (g as number) + 0.0722 * (b as number);
};

const contrast = (a: string, b: string): number => {
  if (!a.startsWith('rgb') || /^rgba\(.*, 0\)$/.test(a)) return 1;
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
};

const chromium = process.env.VELOQ_VAULT === '1' ? findChromium() : null;

const describeWithChromium = chromium ? describe : describe.skip;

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

    vaultIt('spells a fingerprint the way pins are kept', () => {
      expect(normaliseFingerprint('SHA-256', 'ab:cd')).toBe('sha-256 AB:CD');
      const sdp = 'v=0\r\na=fingerprint:sha-256 ab:cd:ef\r\na=setup:active\r\n';
      expect(answerFingerprint(sdp)).toBe('sha-256 AB:CD:EF');
      expect(answerFingerprint('v=0\r\n')).toBeNull();
    });

    vaultIt(
      'names the relay and STUN server of the page in its invitation, and only when it has its own',
      () => {
        const base = { room: 'room-0123456789abcdefghij', secret: SEVENS, fp: BROWSER, now: 1000 };
        const own = JSON.parse(
          invitation({
            ...base,
            relay: 'wss://relay.example.org/link/',
            stun: 'stun.example.org:3478',
          })
        );
        expect(own.relay).toBe('wss://relay.example.org/link/');
        expect(own.stun).toBe('stun.example.org:3478');
        const plain = JSON.parse(invitation(base));
        expect(plain).not.toHaveProperty('relay');
        expect(plain).not.toHaveProperty('stun');
      }
    );

    it('asks the STUN server the page names for its public address', () => {
      const certificate = { expires: 1 } as unknown as RTCCertificate;
      expect(peerConfiguration(certificate, 'stun.example.org:3478').iceServers).toEqual([
        { urls: 'stun:stun.example.org:3478' },
      ]);
    });

    vaultIt('writes an invitation that lasts the two minutes the engine allows', () => {
      const code = JSON.parse(
        invitation({
          room: 'room-0123456789abcdefghij',
          secret: SEVENS,
          fp: BROWSER,
          now: 1000,
        })
      );
      expect(code).toEqual({
        v: 1,
        room: 'room-0123456789abcdefghij',
        secret: 'BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc',
        fp: BROWSER,
        exp: 1000 + INVITATION_TTL_SECS,
      });
      expect(INVITATION_TTL_SECS).toBeLessThanOrEqual(120);
    });

    vaultIt(
      'drops the hidden host names the phone cannot reach, and keeps every other line',
      () => {
        const sdp = [
          'v=0',
          'a=candidate:1 1 udp 2122260223 4f1e7a0c-1111.local 54321 typ host',
          'a=candidate:2 1 udp 2122260223 203.0.113.20 54322 typ host',
          'a=fingerprint:sha-256 AA:AA',
          '',
        ].join('\r\n');
        expect(withoutHiddenCandidates(sdp)).toBe(
          [
            'v=0',
            'a=candidate:2 1 udp 2122260223 203.0.113.20 54322 typ host',
            'a=fingerprint:sha-256 AA:AA',
            '',
          ].join('\r\n')
        );
      }
    );
  });

  describe('the connect page state machine', () => {
    vaultIt(
      'asks for a code to scan when nothing is paired, and waits in the room when one is',
      () => {
        expect(step({ name: 'unpaired' }, { type: 'start', phone: null }).effects).toEqual([
          { do: 'invite' },
        ]);
        const paired = step({ name: 'unpaired' }, { type: 'start', phone: PHONE });
        expect(paired.state.name).toBe('waiting');
        expect(paired.effects).toEqual([{ do: 'joinLinked', phone: PHONE }]);
      }
    );

    vaultIt('offers as soon as the relay says the phone is in the room', () => {
      const waiting = step({ name: 'unpaired' }, { type: 'start', phone: PHONE }).state;
      const next = step(waiting, { type: 'peer' });
      expect(next.state.name).toBe('connecting');
      expect(doing(next)).toEqual(['offer']);
    });

    vaultIt('keeps every fetched row on a drop while connected and goes back to waiting', () => {
      const next = step(connected(), { type: 'drop' });
      expect(next.state).toEqual({ name: 'waiting', phone: PHONE, attempt: 1 });
      expect(JSON.stringify(next.state)).not.toContain('i1');
      expect(doing(next)).toEqual(['hangUp', 'retry']);
    });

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

    vaultIt('leaves a connected link alone when asked to retry', () => {
      const live = connected();
      const next = step(live, { type: 'retry' });
      expect(next.state).toEqual(live);
      expect(next.effects).toEqual([]);
    });

    vaultIt(
      'tells an unreachable phone from a plain drop, and keeps the word until a channel opens',
      () => {
        const connecting: State = {
          name: 'connecting',
          phone: PHONE,
          attempt: 0,
        };
        const unreachable = step(connecting, {
          type: 'drop',
          cause: 'unreachable',
        });
        expect(unreachable.state).toEqual({
          name: 'waiting',
          phone: PHONE,
          attempt: 1,
          unreachable: true,
        });
        expect(doing(unreachable)).toEqual(['hangUp', 'retry']);

        const plain = step(connecting, { type: 'drop' });
        expect(plain.state).toEqual({
          name: 'waiting',
          phone: PHONE,
          attempt: 1,
        });

        const closed = step(unreachable.state, { type: 'relayClosed' });
        expect(closed.state).toMatchObject({
          name: 'waiting',
          unreachable: true,
          attempt: 2,
        });
        const again = step(closed.state, { type: 'drop' });
        expect(again.state).toMatchObject({
          name: 'waiting',
          unreachable: true,
          attempt: 3,
        });
        const offered = step(again.state, { type: 'peer' });
        expect(offered.state).toMatchObject({
          name: 'connecting',
          unreachable: true,
        });
        const second = step(offered.state, { type: 'drop' });
        expect(second.state).toMatchObject({
          name: 'waiting',
          unreachable: true,
        });

        const open = step(offered.state, { type: 'open' });
        expect(open.state.name).toBe('connected');
        expect(open.state).not.toHaveProperty('unreachable');
        expect(step(open.state, { type: 'drop' }).state).toEqual({
          name: 'waiting',
          phone: PHONE,
          attempt: 1,
        });
      }
    );

    vaultIt(
      'pairs afresh with a notice when the phone answered the offer but no path formed',
      () => {
        const code = {
          room: 'room-0123456789abcdefghij',
          secret: SEVENS,
          exp: 2000,
        };
        const proving: State = {
          name: 'proving',
          invitation: code,
          phone: PHONE,
        };
        const next = step(proving, { type: 'drop', cause: 'unreachable' });
        expect(next.state).toEqual({ name: 'unpaired', notice: 'unreachable' });
        expect(doing(next)).toEqual(['hangUp', 'signOut', 'invite']);
        expect(step(proving, { type: 'drop' }).state).toEqual({
          name: 'unpaired',
        });
      }
    );

    vaultIt('waits longer after each failed try, up to a cap', () => {
      expect(retryDelay(0)).toBeLessThan(retryDelay(1));
      expect(retryDelay(1)).toBeLessThan(retryDelay(3));
      expect(retryDelay(50)).toBe(retryDelay(51));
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

    vaultIt(
      'leaves the relay room once the channel is open, so a second tab can meet the phone',
      () => {
        const connecting: State = {
          name: 'connecting',
          phone: PHONE,
          attempt: 0,
        };
        const opened = step(connecting, { type: 'open' });
        expect(opened.state.name).toBe('connected');
        expect(doing(opened)).toContain('leaveRelay');
        expect(doing(step(opened.state, { type: 'relayClosed' }))).toEqual([]);
      }
    );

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

    vaultIt(
      'carries a refusal or a decline onto the new code, until the next code or a pairing replaces it',
      () => {
        const code = {
          room: 'room-0123456789abcdefghij',
          secret: SEVENS,
          exp: 2000,
        };
        const refused = step(
          { name: 'unpaired', notice: 'refused' },
          { type: 'invited', invitation: code }
        );
        expect(refused.state).toEqual({
          name: 'inviting',
          invitation: code,
          attempt: 0,
          notice: 'refused',
        });

        const kept = step(refused.state, { type: 'relayClosed' });
        expect(kept.state).toMatchObject({
          name: 'inviting',
          notice: 'refused',
          attempt: 1,
        });

        const proving = step(refused.state, {
          type: 'answered',
          fingerprint: PHONE,
        });
        expect(proving.state).toEqual({
          name: 'proving',
          invitation: code,
          phone: PHONE,
        });

        const expired = step(refused.state, { type: 'expired' });
        expect(expired.state).toEqual({ name: 'unpaired' });

        const plain = step({ name: 'unpaired' }, { type: 'invited', invitation: code });
        expect(plain.state).toEqual({
          name: 'inviting',
          invitation: code,
          attempt: 0,
        });
      }
    );

    vaultIt(
      'keeps the code on screen while the relay is unreachable, and tries its room again later',
      () => {
        const code = {
          room: 'room-0123456789abcdefghij',
          secret: SEVENS,
          exp: 2000,
        };
        const inviting = step({ name: 'unpaired' }, { type: 'invited', invitation: code }).state;
        const first = step(inviting, { type: 'relayClosed' });
        expect(first.state).toMatchObject({ name: 'inviting', invitation: code });
        expect(first.effects).toEqual([{ do: 'rejoin', room: code.room, delay: retryDelay(0) }]);
        const second = step(first.state, { type: 'relayClosed' });
        expect(second.effects).toEqual([{ do: 'rejoin', room: code.room, delay: retryDelay(1) }]);
        expect(doing(second)).not.toContain('invite');
      }
    );

    vaultIt('backs off from an unreachable relay while waiting for the phone', () => {
      const waiting: State = { name: 'waiting', phone: PHONE, attempt: 2 };
      const next = step(waiting, { type: 'relayClosed' });
      expect(next.state).toEqual({ name: 'waiting', phone: PHONE, attempt: 3 });
      expect(next.effects).toEqual([{ do: 'retry', delay: retryDelay(2) }]);
    });

    vaultIt('retries a waiting page at the first delay each time its relay room had opened', () => {
      let state: State = { name: 'waiting', phone: PHONE, attempt: 0 };
      for (let cycle = 0; cycle < 3; cycle += 1) {
        state = step(state, { type: 'relayOpened' }).state;
        const closed = step(state, { type: 'relayClosed' });
        expect(closed.effects).toEqual([{ do: 'retry', delay: retryDelay(0) }]);
        state = closed.state;
      }
      expect(state).toEqual({ name: 'waiting', phone: PHONE, attempt: 1 });
    });

    vaultIt(
      'rejoins the code on screen at the first delay each time its relay room had opened',
      () => {
        const code = {
          room: 'room-0123456789abcdefghij',
          secret: SEVENS,
          exp: 2000,
        };
        let state = step({ name: 'unpaired' }, { type: 'invited', invitation: code }).state;
        for (let cycle = 0; cycle < 3; cycle += 1) {
          state = step(state, { type: 'relayOpened' }).state;
          const closed = step(state, { type: 'relayClosed' });
          expect(closed.effects).toEqual([{ do: 'rejoin', room: code.room, delay: retryDelay(0) }]);
          expect(closed.state).toMatchObject({
            name: 'inviting',
            invitation: code,
            attempt: 1,
          });
          state = closed.state;
        }
      }
    );

    vaultIt('ignores the relay closing once the phone is connected directly', () => {
      expect(step(connected(), { type: 'relayClosed' })).toEqual({
        state: connected(),
        effects: [],
      });
    });

    vaultIt('starts over when the phone leaves the room before the connection opens', () => {
      const inviting: State = {
        name: 'inviting',
        invitation: {
          room: 'room-0123456789abcdefghij',
          secret: SEVENS,
          exp: 2000,
        },
        attempt: 0,
      };
      const fromInviting = step(inviting, { type: 'bye' });
      expect(fromInviting.state).toEqual({ name: 'unpaired' });
      expect(doing(fromInviting)).toEqual(['hangUp', 'signOut', 'invite']);

      const fromWaiting = step({ name: 'waiting', phone: PHONE, attempt: 1 }, { type: 'bye' });
      expect(fromWaiting.state).toEqual({
        name: 'waiting',
        phone: PHONE,
        attempt: 2,
      });
      expect(doing(fromWaiting)).toEqual(['hangUp', 'retry']);

      const connecting: State = {
        name: 'connecting',
        phone: PHONE,
        attempt: 0,
      };
      const fromConnecting = step(connecting, { type: 'bye' });
      expect(fromConnecting.state).toEqual({
        name: 'waiting',
        phone: PHONE,
        attempt: 1,
      });
      expect(doing(fromConnecting)).toEqual(['hangUp', 'retry']);
    });

    vaultIt('keeps a confirmation waiting when the phone leaves the room after accepting', () => {
      const confirming: State = {
        name: 'confirming',
        invitation: {
          room: 'room-0123456789abcdefghij',
          secret: SEVENS,
          exp: 2000,
        },
        phone: PHONE,
      };
      const left = step(confirming, { type: 'bye' });
      expect(left).toEqual({ state: confirming, effects: [] });
      expect(doing(step(left.state, { type: 'status', value: 'waiting' }))).toEqual(['pollStatus']);

      const confirmed = step(left.state, {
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

    vaultIt('keeps a proof waiting when the phone leaves the room before the proof is sent', () => {
      const proving: State = {
        name: 'proving',
        invitation: {
          room: 'room-0123456789abcdefghij',
          secret: SEVENS,
          exp: 2000,
        },
        phone: PHONE,
      };
      expect(step(proving, { type: 'bye' })).toEqual({
        state: proving,
        effects: [],
      });
    });

    vaultIt('ignores the relay leaving once the phone is connected directly', () => {
      expect(step(connected(), { type: 'bye' })).toEqual({
        state: connected(),
        effects: [],
      });
    });

    vaultIt('makes a new code when the open one runs out before the phone joins', () => {
      const inviting: State = {
        name: 'inviting',
        invitation: {
          room: 'room-0123456789abcdefghij',
          secret: SEVENS,
          exp: 2000,
        },
        attempt: 0,
      };
      const next = step(inviting, { type: 'expired' });
      expect(next.state).toEqual({ name: 'unpaired' });
      expect(doing(next)).toEqual(['hangUp', 'signOut', 'invite']);
    });
  });

  describe('the page asks a STUN server for its public address', () => {
    vaultIt('builds its peer connection with the pinned certificate and a STUN server', () => {
      const certificate = { expires: 1 } as unknown as RTCCertificate;
      const config = peerConfiguration(certificate);
      expect(config.certificates).toEqual([certificate]);
      expect(config.iceServers).toEqual([{ urls: 'stun:stun.cloudflare.com:3478' }]);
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

    vaultIt('keeps the method list the phone names and reads the feed from it', () => {
      const next = step(opened(), {
        type: 'hello',
        protocol: PAGE_PROTOCOL,
        methods: listed,
      });
      expect(next.state).toMatchObject({ name: 'connected', methods: listed });
      expect(next.effects).toEqual([{ do: 'speak', version: PAGE_PROTOCOL }]);
    });

    vaultIt('keeps the name the phone gives itself, and none when it gives a blank one', () => {
      const named = step(opened(), {
        type: 'hello',
        protocol: PAGE_PROTOCOL,
        methods: listed,
        device: 'Pixel 8',
      });
      expect(named.state).toMatchObject({
        name: 'connected',
        device: 'Pixel 8',
      });
      for (const device of [undefined, '', '  ']) {
        const unnamed = step(opened(), {
          type: 'hello',
          protocol: PAGE_PROTOCOL,
          methods: listed,
          device,
        });
        expect(unnamed.state).toMatchObject({
          name: 'connected',
          methods: listed,
        });
        expect((unnamed.state as { device?: string }).device).toBeUndefined();
      }
    });

    vaultIt('connects with the methods the phone listed and asks nothing itself', () => {
      const next = step(opened(), {
        type: 'hello',
        protocol: PAGE_PROTOCOL,
        methods: listed,
      });
      expect(next.state).toMatchObject({ name: 'connected', methods: listed });
      expect(doing(next)).toEqual(['speak']);
    });

    vaultIt('tells a phone without the feed to update', () => {
      const next = step(opened(), {
        type: 'hello',
        protocol: PAGE_PROTOCOL,
        methods: ['link.hello', 'activity.summary'],
      });
      expect(next.state).toEqual({ name: 'update', phone: PHONE });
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

    vaultIt('speaks the previous version to a phone that names only the previous version', () => {
      const next = step(opened(), {
        type: 'hello',
        protocol: PAGE_MIN_PROTOCOL,
        methods: listed,
      });
      expect(next.state).toMatchObject({
        name: 'connected',
        version: PAGE_MIN_PROTOCOL,
      });
      expect(next.effects).toEqual([{ do: 'speak', version: PAGE_MIN_PROTOCOL }]);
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

    vaultIt(
      'asks the page for an older build, and shows the update state meanwhile, for a phone below the range',
      () => {
        const next = step(opened(), {
          type: 'hello',
          protocol: PAGE_MIN_PROTOCOL - 1,
          methods: listed,
        });
        expect(next.state).toEqual({ name: 'update', phone: PHONE });
        expect(next.effects).toEqual([
          { do: 'hangUp' },
          { do: 'redirect', protocol: PAGE_MIN_PROTOCOL - 1 },
        ]);
      }
    );

    vaultIt('does not look for an older build for a phone newer than the page', () => {
      const next = step(opened(), {
        type: 'hello',
        protocol: PAGE_PROTOCOL + 1,
        minProtocol: PAGE_PROTOCOL + 1,
        methods: listed,
      });
      expect(doing(next)).toEqual(['hangUp', 'reload']);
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

    vaultIt(
      'shows the update state when a reply cannot be read as this protocol, and closes the connection',
      () => {
        const next = step(opened(), { type: 'mismatch' });
        expect(next.state).toEqual({ name: 'update', phone: PHONE });
        expect(doing(next)).toEqual(['hangUp']);
      }
    );

    vaultIt(
      'shows the update state when a pairing reply cannot be read, rather than refusing the pairing',
      () => {
        const proving: State = {
          name: 'proving',
          invitation: { room: 'room', secret: SEVENS, exp: 0 },
          phone: PHONE,
        };
        expect(step(proving, { type: 'mismatch' }).state).toEqual({
          name: 'update',
          phone: PHONE,
        });
      }
    );

    vaultIt('leaves the update state only by unlinking', () => {
      const update: State = { name: 'update', phone: PHONE };
      expect(step(update, { type: 'drop' }).state).toBe(update);
      expect(step(update, { type: 'forget' }).state).toEqual({
        name: 'unpaired',
      });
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

    vaultIt(
      'picks nothing for a version no kept build speaks, or the build the page already is',
      () => {
        expect(olderPage(builds, 0, 4)).toBeNull();
        expect(olderPage(builds, 4, 4)).toBeNull();
        expect(olderPage([], 1, 4)).toBeNull();
      }
    );
  });

  describe('the page reads the byte fields the engine writes', () => {
    vaultIt('decodes a base64 string to its bytes, and an empty one to none', () => {
      expect([...bytesOf('AAEC+vv8/Q==')]).toEqual([0, 1, 2, 250, 251, 252, 253]);
      expect(bytesOf('')).toHaveLength(0);
    });

    vaultIt('reads a run of floats from its little-endian bytes', () => {
      const floats = new Float32Array([1.5, -0.25, 40_000]);
      const text = Buffer.from(floats.buffer).toString('base64');
      expect([...floatsOf(text)]).toEqual([1.5, -0.25, 40_000]);
    });
  });

  /** A frame as the engine writes it: version, flags, request id, sequence, body. */

  describe('the page puts framed replies back together', () => {
    const gzip = (bytes: Uint8Array) => new Uint8Array(zlib.gzipSync(bytes));

    vaultIt('joins the frames of one reply and parses it', async () => {
      const replies = new Replies();
      const whole = text({ id: 7, result: { line: 'abcdef' } });
      expect(
        await replies.take(frame(7, 0, 0, whole.slice(0, 10)), (id) => id === 7)
      ).toBeUndefined();
      expect(await replies.take(frame(7, 1, LAST, whole.slice(10)), (id) => id === 7)).toEqual({
        id: 7,
        result: { line: 'abcdef' },
      });
    });

    vaultIt('keeps the frames of two interleaved ids apart', async () => {
      const replies = new Replies();
      const asked = () => true;
      const a = text({ id: 1, result: 'first reply' });
      const b = text({ id: 2, result: 'second reply' });
      expect(await replies.take(frame(1, 0, 0, a.slice(0, 5)), asked)).toBeUndefined();
      expect(await replies.take(frame(2, 0, 0, b.slice(0, 5)), asked)).toBeUndefined();
      expect(await replies.take(frame(2, 1, LAST, b.slice(5)), asked)).toEqual({
        id: 2,
        result: 'second reply',
      });
      expect(await replies.take(frame(1, 1, LAST, a.slice(5)), asked)).toEqual({
        id: 1,
        result: 'first reply',
      });
    });

    vaultIt('inflates a gzipped body', async () => {
      const replies = new Replies();
      const packed = gzip(text({ id: 3, result: 'z'.repeat(50_000) }));
      const half = packed.length >> 1;
      expect(
        await replies.take(frame(3, 0, GZIP, packed.slice(0, half)), () => true)
      ).toBeUndefined();
      expect(await replies.take(frame(3, 1, GZIP | LAST, packed.slice(half)), () => true)).toEqual({
        id: 3,
        result: 'z'.repeat(50_000),
      });
    });

    it('fails every ask in flight when a frame has another version, since the phone speaks another format', async () => {
      const replies = new Replies();
      const waiting = replies.wait(7);
      const outcome = expect(waiting).rejects.toBeInstanceOf(UnreadableReply);
      await replies.take(frame(7, 0, LAST, text({ id: 7 }), 2), (id) => id === 7);
      await outcome;
      await expect(waiting).rejects.toThrow('version 2');
      expect(replies.has(7)).toBe(false);
    });

    vaultIt(
      'rejects the ask whose frames arrive out of order or whose body is not gzip',
      async () => {
        const replies = new Replies();
        const skipped = await replies.take(frame(7, 1, LAST, text({})), (id) => id === 7);
        expect(skipped).toMatchObject({ id: 7 });
        expect(skipped).toHaveProperty('error');
        const bad = await replies.take(frame(7, 0, GZIP | LAST, text({ id: 7 })), (id) => id === 7);
        expect(bad).toHaveProperty('error');
      }
    );

    vaultIt('ignores a frame for an id nothing asked', async () => {
      const replies = new Replies();
      expect(
        await replies.take(frame(9, 0, LAST, text({ id: 9 })), (id) => id === 7)
      ).toBeUndefined();
    });

    vaultIt(
      'fails every ask in flight on a text reply once the page speaks the framed version',
      async () => {
        const replies = new Replies();
        replies.speak(3);
        const hello = replies.wait(1);
        const outcome = expect(hello).rejects.toBeInstanceOf(UnreadableReply);
        expect(
          await replies.take(
            '{"id":1,"result":{"protocol":2,"app":"0.4.1","methods":[]}}',
            () => true
          )
        ).toBeUndefined();
        await outcome;
        expect(replies.has(1)).toBe(false);
      }
    );

    vaultIt(
      'settles the ask a framed phone refuses by id, since no frame can carry its id',
      async () => {
        const replies = new Replies();
        replies.speak(3);
        const waiting = replies.wait(5);
        const refusal = await replies.take('{"id":5,"error":"bad id"}', (id) => id === 5);
        expect(refusal).toEqual({ id: 5, error: 'bad id' });
        replies.settle(refusal!);
        await expect(waiting).rejects.toThrow('bad id');
        expect(await replies.take('{"id":6,"error":"bad id"}', (id) => id === 5)).toBeUndefined();
      }
    );

    vaultIt(
      'fails every ask in flight on binary frames once the page speaks the text version',
      async () => {
        const replies = new Replies();
        replies.speak(2);
        const waiting = replies.wait(1);
        const outcome = expect(waiting).rejects.toBeInstanceOf(UnreadableReply);
        expect(
          await replies.take(frame(1, 0, LAST, text({ id: 1, result: 1 })), () => true)
        ).toBeUndefined();
        await outcome;
      }
    );

    vaultIt('fails every ask in flight on a message too short to be a frame', async () => {
      const replies = new Replies();
      const waiting = replies.wait(3);
      const outcome = expect(waiting).rejects.toBeInstanceOf(UnreadableReply);
      expect(await replies.take(new Uint8Array(4), () => true)).toBeUndefined();
      await outcome;
    });

    vaultIt('drops the frames held for an ask that a later unreadable message fails', async () => {
      const replies = new Replies();
      const whole = text({ id: 7, result: 1 });
      const waiting = replies.wait(7);
      const outcome = expect(waiting).rejects.toBeInstanceOf(UnreadableReply);
      await replies.take(frame(7, 0, 0, whole.slice(0, 4)), () => true);
      await replies.take(new Uint8Array(4), () => true);
      await outcome;
      expect(await replies.take(frame(7, 1, LAST, whole.slice(4)), () => true)).toHaveProperty(
        'error'
      );
    });

    vaultIt('forgets the frames held when the connection drops', async () => {
      const replies = new Replies();
      const whole = text({ id: 7, result: 1 });
      await replies.take(frame(7, 0, 0, whole.slice(0, 4)), () => true);
      replies.clear();
      const late = await replies.take(frame(7, 1, LAST, whole.slice(4)), () => true);
      expect(late).toHaveProperty('error');
    });
  });

  describe('an ask waits for its reply only so long', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    vaultIt('rejects at its timeout and clears its entry', async () => {
      const replies = new Replies();
      const waiting = replies.wait(4);
      const outcome = expect(waiting).rejects.toThrow('no reply');
      expect(replies.has(4)).toBe(true);
      jest.advanceTimersByTime(REPLY_TIMEOUT_MS);
      await outcome;
      expect(replies.has(4)).toBe(false);
    });

    vaultIt('resolves with the result and stops the clock', async () => {
      const replies = new Replies();
      const waiting = replies.wait(4);
      replies.settle({ id: 4, result: 'done' });
      await expect(waiting).resolves.toBe('done');
      expect(replies.has(4)).toBe(false);
      jest.advanceTimersByTime(REPLY_TIMEOUT_MS);
    });

    vaultIt('rejects with the error the phone gave', async () => {
      const replies = new Replies();
      const waiting = replies.wait(4);
      replies.settle({ id: 4, error: 'unknown method: x' });
      await expect(waiting).rejects.toThrow('unknown method: x');
    });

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

    vaultIt('rejects every ask when the connection ends', async () => {
      const replies = new Replies();
      const one = expect(replies.wait(1)).rejects.toThrow('hung up');
      const two = expect(replies.wait(2)).rejects.toThrow('hung up');
      replies.rejectAll('hung up');
      await one;
      await two;
      expect(replies.has(1)).toBe(false);
    });
  });

  describe('an ask a newer one in its slot supersedes is withdrawn', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    vaultIt(
      'names the earlier ask for a cancel, rejects it as superseded and settles only the later',
      async () => {
        const replies = new Replies();
        const first = replies.wait(1);
        expect(replies.supersede('detail', 1)).toBeUndefined();
        const second = replies.wait(2);
        expect(replies.supersede('detail', 2)).toBe(1);

        const outcome = first.catch((error: unknown) => error);
        expect(isSuperseded(await outcome)).toBe(true);
        expect(replies.has(1)).toBe(false);

        replies.settle({ id: 1, result: 'late' });
        replies.settle({ id: 2, result: 'newer' });
        await expect(second).resolves.toBe('newer');
      }
    );

    vaultIt('leaves the asks of other slots and slotless asks alone', async () => {
      const replies = new Replies();
      const feed = replies.wait(1);
      const unslotted = replies.wait(2);
      replies.supersede('feed', 1);
      const detail = replies.wait(3);
      expect(replies.supersede('detail', 3)).toBeUndefined();
      expect(replies.has(1)).toBe(true);
      expect(replies.has(2)).toBe(true);
      replies.settle({ id: 1, result: 'a' });
      replies.settle({ id: 2, result: 'b' });
      replies.settle({ id: 3, result: 'c' });
      await expect(Promise.all([feed, unslotted, detail])).resolves.toEqual(['a', 'b', 'c']);
    });

    vaultIt('sends no cancel for an ask already answered, timed out or ended', async () => {
      const replies = new Replies();
      const answered = replies.wait(1);
      replies.supersede('detail', 1);
      replies.settle({ id: 1, result: 'done' });
      await answered;
      const unanswered = replies.wait(2).catch(() => undefined);
      expect(replies.supersede('detail', 2)).toBeUndefined();

      const slow = expect(replies.wait(3)).rejects.toThrow('no reply');
      jest.advanceTimersByTime(REPLY_TIMEOUT_MS);
      await slow;
      const afterTimeout = replies.wait(4).catch(() => undefined);
      expect(replies.supersede('detail', 4)).toBeUndefined();

      const ended = replies.wait(5).catch((error: unknown) => error);
      replies.supersede('map', 5);
      replies.rejectAll('hung up');
      expect(isSuperseded(await ended)).toBe(false);
      const afterEnd = replies.wait(6).catch(() => undefined);
      expect(replies.supersede('map', 6)).toBeUndefined();
      replies.rejectAll('hung up');
      await Promise.all([unanswered, afterTimeout, afterEnd]);
    });

    vaultIt('does not mistake another failure for a superseded ask', () => {
      expect(isSuperseded(new Error('busy'))).toBe(false);
      expect(isSuperseded('superseded')).toBe(false);
    });

    vaultIt('writes a cancel the engine reads, with no id of its own', () => {
      expect(JSON.parse(cancelMessage(7))).toEqual({
        method: 'cancel',
        params: { id: 7 },
      });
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

    vaultIt('asks the first page of the feed with the page size and no filter', () => {
      expect(feedPageAsk(none, 0)).toEqual({
        offset: 0,
        limit: FEED_PAGE_SIZE,
        needle: '',
        sportFamilies: [],
        oldestTs: null,
        newestTs: null,
        minDistance: null,
        maxDistance: null,
        minMovingTime: null,
        maxMovingTime: null,
        filters: { figures: [], sports: [], devices: [], flags: [], labels: [], importRun: null },
        sort: null,
        lean: false,
      });
    });

    vaultIt('asks the page again with the chosen family and search, from the top', () => {
      const ask = feedPageAsk({ families: ['run'], needle: 'track' }, 0);
      expect(ask).toMatchObject({
        offset: 0,
        sportFamilies: ['run'],
        needle: 'track',
      });
    });

    vaultIt('asks the page within the chosen span of start times', () => {
      const ask = feedPageAsk({ families: [], needle: '', oldestTs: 100, newestTs: 200 }, 100);
      expect(ask).toMatchObject({
        offset: 100,
        limit: FEED_PAGE_SIZE,
        oldestTs: 100,
        newestTs: 200,
      });
    });

    vaultIt('asks the page within the chosen distance and moving time bounds', () => {
      const ask = feedPageAsk(
        {
          ...none,
          minDistance: 5000,
          maxDistance: 10000,
          minMovingTime: 600,
          maxMovingTime: 3600,
        },
        0
      );
      expect(ask).toMatchObject({
        minDistance: 5000,
        maxDistance: 10000,
        minMovingTime: 600,
        maxMovingTime: 3600,
      });
    });

    vaultIt('drops the old rows when the first page answers, and appends a later page', () => {
      const old = [{ id: 'a' }, { id: 'b' }];
      expect(feedRows(old, [{ id: 'c' }], 0)).toEqual([{ id: 'c' }]);
      expect(feedRows(old, [{ id: 'c' }], 2)).toEqual([{ id: 'a' }, { id: 'b' }, { id: 'c' }]);
      expect(feedRows(old, [], 0)).toEqual([]);
    });

    vaultIt('does not repeat a row a later page returns again', () => {
      expect(feedRows([{ id: 'a' }], [{ id: 'a' }, { id: 'b' }], 1)).toEqual([
        { id: 'a' },
        { id: 'b' },
      ]);
    });
  });

  describe('the feed chips are the labels the phone read holds', () => {
    vaultIt('shows each label as the engine worded it, route chips before indicators', () => {
      const chips = feedChips({ old: ['Kept'] }, ['a', 'b'], {
        routeHighlights: [{ activityId: 'a', label: 'Lake loop PR' }],
        indicators: [
          { activityId: 'a', label: 'Hill ↑' },
          { activityId: 'ghost', label: 'Dropped' },
        ],
      });
      expect(chips).toEqual({
        old: ['Kept'],
        a: ['Lake loop PR', 'Hill ↑'],
        b: [],
      });
    });

    vaultIt(
      'gives a label only to the page it was read for, and leaves held pages untouched',
      () => {
        const held = { a: ['Lake loop PR'] };
        const chips = feedChips(held, ['b'], {
          routeHighlights: [
            { activityId: 'a', label: 'Lake loop PR' },
            { activityId: 'b', label: 'Hill loop PR' },
          ],
          indicators: [{ activityId: 'a', label: 'Hill ↑' }],
        });
        expect(chips).toEqual({ a: ['Lake loop PR'], b: ['Hill loop PR'] });
        expect(held).toEqual({ a: ['Lake loop PR'] });
      }
    );

    vaultIt('reads the same page twice to the same labels', () => {
      const bundle = {
        routeHighlights: [{ activityId: 'a', label: 'Lake loop PR' }],
        indicators: [],
      };
      const once = feedChips({}, ['a'], bundle);
      expect(feedChips(once, ['a'], bundle)).toEqual({ a: ['Lake loop PR'] });
    });
  });

  describe('the page explains a write the locked phone refused', () => {
    vaultIt('shows the unlock notice for the reply a locked phone gives a write', async () => {
      const replies = new Replies();
      const write = replies.wait(4);
      const reply = await replies.take(
        frame(4, 0, LAST, text({ id: 4, error: 'phone locked' })),
        (id) => replies.has(id)
      );
      expect(reply).toEqual({ id: 4, error: 'phone locked' });
      replies.settle(reply!);
      const error = await write.catch((e: unknown) => e);
      expect(writeNotice(error)).toBe('connectPage.notice.phoneLocked');
    });

    vaultIt('shows the page notice for the refusal of an id no frame carries', async () => {
      const replies = new Replies();
      const write = replies.wait(4);
      const reply = await replies.take(JSON.stringify({ id: 4, error: BAD_ID_ERROR }), (id) =>
        replies.has(id)
      );
      replies.settle(reply!);
      const error = await write.catch((e: unknown) => e);
      expect(writeNotice(error)).toBe('connectPage.notice.badId');
    });

    vaultIt('keeps the engine text for a refusal the page has no words for', () => {
      const translate = (key: ParseKeys) => `translated:${key}`;
      expect(refusalText(new Error('unknown method: section.rename'), translate)).toBe(
        'unknown method: section.rename'
      );
      expect(refusalText(new Error(PHONE_LOCKED), translate)).toBe(
        'translated:connectPage.notice.phoneLocked'
      );
      expect(refusalText('plain', translate)).toBe('plain');
    });

    vaultIt('shows nothing for any other failure', () => {
      expect(writeNotice(new Error('unknown method: section.rename'))).toBeUndefined();
      expect(writeNotice(new Error('not connected'))).toBeUndefined();
      expect(writeNotice('phone locked, again')).toBeUndefined();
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

  describe('the page reads the previous version, whose replies are one text message each', () => {
    const asked = () => true;

    vaultIt(
      'reads a text reply before the version is agreed, as the hello of a phone on the previous version',
      async () => {
        const replies = new Replies();
        expect(
          await replies.take(
            '{"id":1,"result":{"protocol":2,"app":"0.4.1","methods":["feed.page"]}}',
            asked
          )
        ).toEqual({
          id: 1,
          result: { protocol: 2, app: '0.4.1', methods: ['feed.page'] },
        });
      }
    );

    vaultIt(
      'reads text replies, and the error of one, once the page speaks the previous version',
      async () => {
        const replies = new Replies();
        replies.speak(2);
        expect(await replies.take('{"id":4,"result":[1,2]}', asked)).toEqual({
          id: 4,
          result: [1, 2],
        });
        expect(await replies.take('{"id":5,"error":"unknown method: x"}', asked)).toEqual({
          id: 5,
          error: 'unknown method: x',
        });
      }
    );

    vaultIt(
      'ignores a text reply for an id nothing asked, and one with no numeric id',
      async () => {
        const replies = new Replies();
        replies.speak(2);
        expect(await replies.take('{"id":9,"result":1}', (id) => id === 1)).toBeUndefined();
        expect(
          await replies.take('{"id":null,"error":"malformed request"}', asked)
        ).toBeUndefined();
      }
    );

    vaultIt('fails every ask in flight on text that is not a JSON object', async () => {
      const replies = new Replies();
      replies.speak(2);
      const waiting = replies.wait(1);
      const outcome = expect(waiting).rejects.toBeInstanceOf(UnreadableReply);
      await replies.take('not json', asked);
      await outcome;
    });

    vaultIt('has no version until it is told one, and then speaks it', () => {
      const replies = new Replies();
      expect(replies.version).toBeNull();
      replies.speak(2);
      expect(replies.version).toBe(2);
    });
  });

  describe('the page keeps what the phone answered until the phone says the library changed', () => {
    const setup = () => {
      const sent: string[] = [];
      const transport: Transport = {
        methods: () => [
          'feed.page',
          'feed.summary',
          'activity.summary',
          'activity.streams',
          'activity.track',
        ],
        ask: (method, params) => {
          sent.push(`${method} ${JSON.stringify(params)}`);
          return Promise.resolve({ method });
        },
      };
      return { sent, cache: new QueryClient(transport) };
    };

    vaultIt('does not send a second ask for the same method and params', async () => {
      const { sent, cache } = setup();
      await cache.fetch('feed.page', { offset: 0, limit: 50 } as never);
      await cache.fetch('feed.page', { limit: 50, offset: 0 } as never);
      expect(sent).toHaveLength(1);
      await cache.fetch('feed.page', { offset: 50, limit: 50 } as never);
      expect(sent).toHaveLength(2);
    });

    vaultIt('shares one ask between two callers while it is in flight', async () => {
      const { sent, cache } = setup();
      await Promise.all([
        cache.fetch('feed.summary', {} as never),
        cache.fetch('feed.summary', {} as never),
      ]);
      expect(sent).toHaveLength(1);
    });

    vaultIt('asks again after a failed ask', async () => {
      let calls = 0;
      const cache = new QueryClient({
        methods: () => ['feed.page'],
        ask: () => (++calls === 1 ? Promise.reject(new Error('no reply')) : Promise.resolve({})),
      });
      await cache.fetch('feed.page', {} as never).catch(() => undefined);
      await cache.fetch('feed.page', {} as never);
      expect(calls).toBe(2);
    });

    vaultIt('asks lists and details again after a change, and streams and track not', async () => {
      const { sent, cache } = setup();
      await cache.fetch('feed.page', { offset: 0 } as never);
      await cache.fetch('activity.summary', { id: 'a1' });
      await cache.fetch('activity.streams', { id: 'a1' } as never);
      await cache.fetch('activity.track' as never, { id: 'a1' } as never);
      sent.length = 0;
      cache.changed();
      await cache.fetch('feed.page', { offset: 0 } as never);
      await cache.fetch('activity.summary', { id: 'a1' });
      await cache.fetch('activity.streams', { id: 'a1' } as never);
      await cache.fetch('activity.track' as never, { id: 'a1' } as never);
      expect(sent.map((line) => line.split(' ')[0])).toEqual(['feed.page', 'activity.summary']);
    });

    vaultIt('drops the streams of an activity once no list carries it', async () => {
      const { sent, cache } = setup();
      await cache.fetch('activity.streams', { id: 'a1' } as never);
      await cache.fetch('activity.streams', { id: 'a2' } as never);
      cache.keepOnly(['a2']);
      sent.length = 0;
      await cache.fetch('activity.streams', { id: 'a2' } as never);
      expect(sent).toHaveLength(0);
      await cache.fetch('activity.streams', { id: 'a1' } as never);
      expect(sent).toHaveLength(1);
    });

    vaultIt('forgets everything on a reset', async () => {
      const { sent, cache } = setup();
      await cache.fetch('activity.streams', { id: 'a1' } as never);
      cache.reset();
      await cache.fetch('activity.streams', { id: 'a1' } as never);
      expect(sent).toHaveLength(2);
    });

    vaultIt('reads the changed event the phone sends under request id 0', async () => {
      const replies = new Replies();
      const reply = await replies.take(
        frame(0, 0, LAST, text({ event: 'changed', generation: 4 })),
        (id) => id === 0 || replies.has(id)
      );
      expect(reply).toBeDefined();
      expect(isChanged(reply!)).toBe(true);
      expect(isChanged({ id: 3, result: {} })).toBe(false);
      expect(isChanged({ id: 0, event: 'other' })).toBe(false);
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

    vaultIt('re-asks the range panels for a range change and leaves the screen alone', () => {
      const asks = periodAsks(preset('last90Days'), now);
      expect(asks.map((ask) => ask.slot)).toEqual(['wellness', 'thresholds']);
      expect(asks.map((ask) => ask.method)).toEqual([
        'fitness.wellness',
        'settings.thresholdHistory',
      ]);
      expect(asks.some((ask) => ask.slot === screenAsk(now).slot)).toBe(false);
    });

    vaultIt(
      'asks the days the range shows, in the wall clock the engine stores activities in',
      () => {
        const [wellness] = periodAsks(preset('last30Days'), now);
        expect(wellness?.params).toEqual({ oldest: '2026-02-14', newest: '2026-03-15' });
      }
    );

    vaultIt('asks the screen for the calendar windows', () => {
      const screen = screenAsk(now);
      expect(screen.method).toBe('fitness.screen');
      expect(screen.params).toMatchObject({
        windows: {
          heatmapLastDay: '2026-03-15',
          nowWallSeconds: Date.UTC(2026, 2, 15, 9, 30) / 1000,
        },
      });
    });
  });

  describe('the settings screen reads the phone settings and statuses, read-only', () => {
    vaultIt('asks the settings by key, with the profile and each status', () => {
      const asks = settingsAsks();
      expect(asks.map((ask) => ask.method)).toEqual([
        'settings.get',
        'settings.profile',
        'settings.preferences',
        'status.backgroundJobs',
        'status.cache',
        'status.backup',
        'status.linkedDevices',
        'status.coverage',
        'status.sync',
      ]);
      expect(asks[0]?.args).toEqual({ keys: SETTING_LABELS.map(([key]) => key) });
    });
  });

  describe('the strength tab and the wall clock the page asks with', () => {
    vaultIt('reads the span of days each period names, and the week for an unknown one', () => {
      expect(strengthPeriodDays('7d')).toBe(7);
      expect(strengthPeriodDays('1m')).toBe(30);
      expect(strengthPeriodDays('3m')).toBe(90);
      expect(strengthPeriodDays('6m')).toBe(180);
      expect(strengthPeriodDays('1y')).toBe(365);
      expect(strengthPeriodDays(null)).toBe(7);
      expect(strengthPeriodDays('forever')).toBe(7);
    });

    vaultIt('shifts the instant by the zone offset, so it reads the local wall clock', () => {
      const instant = Date.UTC(2026, 10, 12, 9, 30, 0);
      expect(wallSeconds(instant, 0)).toBe(instant / 1000);
      // A zone one hour ahead of UTC reports an offset of -60 minutes.
      expect(wallSeconds(instant, -60)).toBe(instant / 1000 + 3600);
      expect(wallSeconds(instant, 300)).toBe(instant / 1000 - 18000);
    });
  });

  describe('the page acts on the phone saying why it is leaving', () => {
    vaultIt(
      'goes to waiting at once with the reason, hanging up and retrying, when the phone leaves',
      () => {
        const background = step(connected(), {
          type: 'farewell',
          reason: 'background',
        });
        expect(background.state).toEqual({
          name: 'waiting',
          phone: PHONE,
          attempt: 1,
          reason: 'background',
        });
        expect(background.effects).toEqual([
          { do: 'hangUp' },
          { do: 'retry', delay: retryDelay(0) },
        ]);

        for (const reason of ['switchedOff', 'disconnected'] as const) {
          const next = step(connected(), { type: 'farewell', reason });
          expect(next.state).toEqual({
            name: 'waiting',
            phone: PHONE,
            attempt: 1,
            reason,
          });
          expect(next.effects).toEqual([
            { do: 'hangUp' },
            { do: 'signOut' },
            { do: 'retry', delay: retryDelay(0) },
          ]);
        }
      }
    );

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

    vaultIt('treats a declined pairing as the phone declining', () => {
      const confirming: State = {
        name: 'confirming',
        invitation: {
          room: 'room-0123456789abcdefghij',
          secret: SEVENS,
          exp: 2000,
        },
        phone: PHONE,
      };
      const next = step(confirming, { type: 'farewell', reason: 'declined' });
      expect(next.state).toEqual({ name: 'unpaired', notice: 'declined' });
      expect(doing(next)).toEqual(['hangUp', 'signOut', 'invite']);
    });

    vaultIt('forgets the phone when a removal arrives while already waiting', () => {
      const waiting: State = {
        name: 'waiting',
        phone: PHONE,
        attempt: 3,
        reason: 'background',
      };
      const next = step(waiting, { type: 'farewell', reason: 'removed' });
      expect(next.state).toEqual({ name: 'unpaired', notice: 'removed' });
      expect(doing(next)).toEqual(['hangUp', 'signOut', 'forget', 'invite']);
    });

    vaultIt('keeps waiting, with the new reason, for a farewell that is not a removal', () => {
      const waiting: State = {
        name: 'waiting',
        phone: PHONE,
        attempt: 3,
        reason: 'background',
      };
      const next = step(waiting, { type: 'farewell', reason: 'windowClosed' });
      expect(next.state).toEqual({ ...waiting, attempt: 4, reason: 'windowClosed' });
      expect(doing(next)).toEqual(['hangUp', 'retry']);
    });

    vaultIt('forgets the reason once the phone is back', () => {
      const waiting: State = {
        name: 'waiting',
        phone: PHONE,
        attempt: 1,
        reason: 'background',
      };
      const next = step(waiting, { type: 'peer' });
      expect(next.state).toEqual({
        name: 'connecting',
        phone: PHONE,
        attempt: 1,
      });
    });

    vaultIt('keeps the reason through a failed retry while the phone stays away', () => {
      const waiting: State = {
        name: 'waiting',
        phone: PHONE,
        attempt: 1,
        reason: 'background',
      };
      expect(step(waiting, { type: 'drop' }).state).toMatchObject({
        reason: 'background',
      });
      expect(step(waiting, { type: 'relayClosed' }).state).toMatchObject({
        reason: 'background',
      });
    });

    vaultIt('reads a farewell off the channel under request id 0, and nothing else', async () => {
      const read = async (id: number, body: object) => {
        const replies = new Replies();
        const reply = await replies.take(frame(id, 0, LAST, text(body)), () => true);
        return farewellOf(reply!);
      };
      expect(await read(0, { event: 'farewell', reason: 'background' })).toBe('background');
      expect(await read(0, { event: 'farewell', reason: 'switchedOff' })).toBe('switchedOff');
      expect(await read(0, { event: 'farewell', reason: 'somethingNew' })).toBeUndefined();
      expect(await read(0, { event: 'farewell' })).toBeUndefined();
      expect(await read(0, { event: 'changed', generation: 2 })).toBeUndefined();
      expect(
        await read(1, {
          id: 1,
          result: { event: 'farewell', reason: 'removed' },
        })
      ).toBeUndefined();
      expect(farewellOf({ id: 1, result: 5 })).toBeUndefined();
    });
  });

  describe('the page tells the athlete how long the phone has been waited for', () => {
    const waiting: State = { name: 'waiting', phone: PHONE, attempt: 0 };

    vaultIt('marks a waiting page long once the runner says the wait has run on', () => {
      expect(step(waiting, { type: 'stillWaiting' }).state).toEqual({
        ...waiting,
        long: true,
      });
    });

    vaultIt('keeps the mark through a failed retry and a closed relay', () => {
      const long: State = { ...waiting, long: true };
      expect(step(long, { type: 'drop' }).state).toMatchObject({ long: true });
      expect(step(long, { type: 'relayClosed' }).state).toMatchObject({
        long: true,
      });
    });

    vaultIt('clears the mark when the page starts again', () => {
      expect(step({ ...waiting, long: true }, { type: 'start', phone: PHONE }).state).toEqual(
        waiting
      );
    });

    vaultIt('ignores the timer once the page is no longer waiting', () => {
      const state: State = { name: 'update', phone: PHONE };
      expect(step(state, { type: 'stillWaiting' }).state).toEqual(state);
      expect(step(connected(), { type: 'stillWaiting' }).state.name).toBe('connected');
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
    vaultIt('is not holding before the link connects', async () => {
      const { session, sockets } = standInSession(PHONE);
      await session.start();
      await settle(() => sockets.length === 1);
      expect(session.get().state.name).toBe('waiting');
      expect(session.get().held).toBe(false);
    });

    it('pairs afresh when the kept phone has no pairing secret, and opens an invitation', async () => {
      const { session, kept } = standInSession(PHONE, false);
      await session.start();
      await settle(() => session.get().state.name !== 'unpaired');
      expect(session.get().state.name).toBe('inviting');
      expect(kept.has('phone')).toBe(false);
    });

    it('holds from connected, through a drop and its retry, and releases on forget', async () => {
      const { session } = await linkedSession();
      expect(session.get().state.name).toBe('connected');
      expect(session.get().held).toBe(true);

      session.dispatch({ type: 'drop' });
      expect(session.get().state.name).toBe('waiting');
      expect(session.get().held).toBe(true);

      session.dispatch({ type: 'forget' });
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

  describe('a browser that lost its link pairs again as a renewal', () => {
    vaultIt(
      'says the link was forgotten when its pairing secret is gone, naming its certificate',
      async () => {
        const { session, kept } = standInSession(PHONE, false);
        await session.start();
        await settle(() => session.get().state.name !== 'unpaired');
        const { state } = session.get();
        expect(state.name).toBe('inviting');
        expect(state.name === 'inviting' && state.notice).toBe('forgotten');
        expect(kept.get('lostLink')).toEqual({ previous: 'sha-256 AA:AA' });
      }
    );

    vaultIt(
      'says the link was forgotten when its certificate ran out, naming the old one',
      async () => {
        const { session, kept } = standInSession(PHONE, true, { expires: 10 });
        await session.start();
        await settle(() => session.get().state.name !== 'unpaired');
        const { state } = session.get();
        expect(state.name === 'inviting' && state.notice).toBe('forgotten');
        expect(kept.get('lostLink')).toEqual({ previous: 'sha-256 AA:AA' });
        expect(kept.has('phone')).toBe(false);
      }
    );

    vaultIt('keeps the forgotten notice through a reload before the pairing is made', async () => {
      const stand = standInSession(PHONE, false);
      await stand.session.start();
      await settle(() => stand.session.get().state.name !== 'unpaired');
      const again = standInSession(null, false);
      for (const [key, value] of stand.kept) again.kept.set(key, value);
      await again.session.start();
      await settle(() => again.session.get().state.name !== 'unpaired');
      const { state } = again.session.get();
      expect(state.name === 'inviting' && state.notice).toBe('forgotten');
    });

    vaultIt('a browser that never paired shows the code with no notice', async () => {
      const { session, kept } = standInSession(null, false, { certificate: false });
      await session.start();
      await settle(() => session.get().state.name !== 'unpaired');
      const { state } = session.get();
      expect(state.name).toBe('inviting');
      expect(state.name === 'inviting' && state.notice).toBeUndefined();
      expect(kept.has('lostLink')).toBe(false);
    });

    vaultIt(
      'unlinking on purpose forgets the lost link, so the next code carries no notice',
      async () => {
        const { session, kept } = standInSession(PHONE, false);
        await session.start();
        await settle(() => session.get().state.name !== 'unpaired');
        session.dispatch({ type: 'forget' });
        await settle(() => !kept.has('lostLink'));
        expect(kept.has('lostLink')).toBe(false);
        const { state } = session.get();
        expect(state.name === 'inviting' && state.notice).toBeUndefined();
      }
    );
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
      const { session, sockets, clock } = standInSession(PHONE);
      await session.start();
      await settle(() => sockets.length === 1);
      const [relay] = sockets;
      relay.onopen?.();
      clock.advance(HEARTBEAT_MS);
      expect(relay.sent).toEqual([PING]);
      clock.advance(HEARTBEAT_MS);
      expect(relay.sent).toEqual([PING, PING]);
    });

    vaultIt('keeps one socket while the relay answers each ping', async () => {
      const { session, sockets, clock } = standInSession(PHONE);
      await session.start();
      await settle(() => sockets.length === 1);
      const [relay] = sockets;
      relay.onopen?.();
      for (let beat = 0; beat < 5; beat += 1) {
        clock.advance(HEARTBEAT_MS);
        relay.onmessage?.({ data: PONG });
      }
      expect(relay.sent.filter((message) => message === PING)).toHaveLength(5);
      expect(sockets).toHaveLength(1);
      expect(relay.closed).toBe(false);
    });

    it('replaces a socket silent for the silence limit with one for the same room', async () => {
      const { session, sockets, clock } = standInSession(PHONE);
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
      const { session, sockets, clock } = standInSession(PHONE);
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

    vaultIt('stops pinging once the channel carries the session', async () => {
      const { session, sockets, clock } = standInSession(PHONE);
      await session.start();
      await settle(() => sockets.length === 1);
      const [relay] = sockets;
      relay.onopen?.();
      clock.advance(HEARTBEAT_MS);
      expect(relay.sent).toEqual([PING]);
      session.dispatch({ type: 'peer' });
      await settle(() => relay.sent.length === 2);
      session.dispatch({ type: 'open' });
      expect(session.get().state.name).toBe('connected');
      expect(relay.closed).toBe(true);
      clock.advance(HEARTBEAT_MS * 4);
      expect(relay.sent).toHaveLength(2);
      expect(relay.sent[0]).toBe(PING);
    });

    vaultIt('stops pinging a socket the relay has closed', async () => {
      const { session, sockets, clock } = standInSession(PHONE);
      await session.start();
      await settle(() => sockets.length === 1);
      const [relay] = sockets;
      relay.onopen?.();
      clock.advance(HEARTBEAT_MS);
      expect(relay.sent).toEqual([PING]);
      relay.onclose?.();
      clock.advance(HEARTBEAT_MS * 3);
      expect(relay.sent).toEqual([PING]);
    });

    vaultIt('stops pinging the room a drop leaves', async () => {
      const { session, sockets, clock } = standInSession(PHONE);
      await session.start();
      await settle(() => sockets.length === 1);
      const [relay] = sockets;
      relay.onopen?.();
      clock.advance(HEARTBEAT_MS);
      expect(relay.sent).toEqual([PING]);
      session.dispatch({ type: 'drop' });
      expect(relay.closed).toBe(true);
      clock.advance(HEARTBEAT_MS * 3);
      expect(relay.sent).toEqual([PING]);
    });
  });

  describe('a link not used for its lifetime ends on the page', () => {
    const DAY_MS = 24 * 60 * 60 * 1000;
    const LIFETIME_MS = vectors.outputs.linkTtlSecs * 1000;
    const seconds = (clock: { now: () => number }) => Math.floor(clock.now() / 1000);

    /** A session whose kept link was last renewed `ageMs` ago, on a clock well past the epoch. */
    function agedLink(ageMs: number | null) {
      const stand = standInSession(PHONE);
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

    vaultIt('joins its room at 29 days', async () => {
      const { session, sockets, kept } = agedLink(29 * DAY_MS);
      await session.start();
      await settle(() => sockets.length === 1);
      expect(session.get().state.name).toBe('waiting');
      expect(kept.has('phone')).toBe(true);
    });

    it('drops the link and pairs afresh with the lapsed notice a second past the lifetime', async () => {
      const { session, sockets, kept } = agedLink(LIFETIME_MS + 1000);
      await session.start();
      await settle(() => session.get().state.name === 'inviting');
      await settle(() => !kept.has('phone') && !kept.has('roomSecret') && !kept.has('renewedAt'));
      expect(session.get().state).toMatchObject({ name: 'inviting', notice: 'lapsed' });
      expect(kept.has('phone')).toBe(false);
      expect(kept.has('roomSecret')).toBe(false);
      expect(kept.has('renewedAt')).toBe(false);
      // Only the new invitation's room is opened, never the old link's.
      expect(sockets).toHaveLength(1);
    });

    vaultIt('holds the link at exactly the lifetime', async () => {
      const { session, sockets } = agedLink(LIFETIME_MS);
      await session.start();
      await settle(() => sockets.length === 1);
      expect(session.get().state.name).toBe('waiting');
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

    it('ends a page left waiting across the lapse at its next retry', async () => {
      const { session, sockets, kept, clock } = agedLink(29 * DAY_MS);
      await session.start();
      await settle(() => sockets.length === 1);
      sockets[0].onclose?.();
      clock.advance(2 * DAY_MS);
      await settle(() => session.get().state.name === 'inviting');
      expect(session.get().state).toMatchObject({ name: 'inviting', notice: 'lapsed' });
      expect(kept.has('phone')).toBe(false);
      expect(sockets).toHaveLength(2);
    });
  });

  describe('the page derives the direct link the engine does', () => {
    const { inputs, outputs } = vectors;
    const secret = fromHex(inputs.secretHex);
    const phoneAddress = { address: '192.0.2.10', port: 29170 };

    it('makes the credentials the engine checks connectivity under', async () => {
      const credentials = await directCredentials(
        secret,
        inputs.browserFingerprint,
        inputs.phoneFingerprint
      );
      expect(credentials).toEqual({ ufrag: outputs.direct.ufrag, pwd: outputs.direct.pwd });
    });

    it('writes the description the engine writes for the phone at its address', async () => {
      const credentials = await directCredentials(
        secret,
        inputs.browserFingerprint,
        inputs.phoneFingerprint
      );
      expect(
        directDescription(
          credentials,
          inputs.phoneFingerprint,
          phoneAddress.address,
          phoneAddress.port,
          '0'
        )
      ).toBe(outputs.direct.description);
    });

    vaultIt('writes an IPv6 address on an IP6 connection line', async () => {
      const credentials = await directCredentials(
        secret,
        inputs.browserFingerprint,
        inputs.phoneFingerprint
      );
      const sdp = directDescription(
        credentials,
        inputs.phoneFingerprint,
        '2001:db8::1',
        29170,
        '0'
      );
      expect(sdp).toContain('c=IN IP6 2001:db8::1\r\n');
      expect(sdp).toContain('a=candidate:1 1 udp 2130706431 2001:db8::1 29170 typ host\r\n');
    });

    vaultIt('names the offer’s own media id in the group and the media line', async () => {
      const credentials = await directCredentials(
        secret,
        inputs.browserFingerprint,
        inputs.phoneFingerprint
      );
      const sdp = directDescription(credentials, inputs.phoneFingerprint, '192.0.2.10', 29170, '3');
      expect(sdp).toContain('a=group:BUNDLE 3\r\n');
      expect(sdp).toContain('a=mid:3\r\n');
      expect(sdp).not.toContain('a=mid:0');
    });

    vaultIt('configures no ICE server and keeps the pinned certificate', () => {
      const certificate = { expires: 1 } as unknown as RTCCertificate;
      expect(directPeerConfiguration(certificate)).toEqual({
        certificates: [certificate],
        iceServers: [],
      });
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
      const credentials = await directCredentials(new Uint8Array(32).fill(9), BROWSER, PHONE);
      return directDescription(credentials, PHONE, ADDRESS.address, ADDRESS.port, '0');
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
      await settle(() => peers.length === 1 && peers[0].remoteDescription !== null);
      clock.advance(DIRECT_LIMIT_MS);
      await settle(() => sockets.length === 1);
      expect(sockets[0].url).toMatch(/^wss:\/\/auth\.veloq\.fit\/link\//);
      expect(session.get().state).toMatchObject({ name: 'waiting', route: 'direct' });
      sockets[0].onopen?.();
      session.dispatch({ type: 'peer' });
      await settle(() => sockets[0].sent.length === 1);
      expect(peers[1].config).toMatchObject({ iceServers: [{ urls: expect.any(String) }] });
      peers[1].channel.onopen?.();
      expect(session.get().state.name).toBe('connected');
    });

    it('makes no request to the relay and tries the address again when direct only is on', async () => {
      const { session, sockets, peers, clock } = directSession({ directOnly: true });
      await session.start();
      await settle(() => peers.length === 1 && peers[0].remoteDescription !== null);
      clock.advance(DIRECT_LIMIT_MS);
      expect(session.get().state).toMatchObject({ name: 'waiting', route: 'direct' });
      expect(sockets).toHaveLength(0);
      clock.advance(retryDelay(0));
      await settle(() => peers.length === 2 && peers[1].remoteDescription !== null);
      expect(sockets).toHaveLength(0);
      expect(peers[1].config).toMatchObject({ iceServers: [] });
      peers[1].channel.onopen?.();
      expect(session.get().state.name).toBe('connected');
    });

    const SECOND = { address: '198.51.100.7', port: 29171 };

    async function descriptionFor(address: { address: string; port: number }) {
      const credentials = await directCredentials(new Uint8Array(32).fill(9), BROWSER, PHONE);
      return directDescription(credentials, PHONE, address.address, address.port, '0');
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
      await settle(() => stand.peers.length === 2 && stand.peers.every((p) => p.remoteDescription));
      expect(stand.peers.map((p) => p.remoteDescription?.sdp)).toEqual([
        await descriptionFor(ADDRESS),
        await descriptionFor(SECOND),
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

    vaultIt('falls back as a time-out does when the browser refuses the description', async () => {
      const stand = directSession();
      stand.refuseDescriptions();
      await stand.session.start();
      await settle(() => stand.sockets.length === 1);
      expect(stand.session.get().state).toMatchObject({ name: 'waiting', route: 'direct' });
    });

    vaultIt('falls back when the connection fails before the channel opens', async () => {
      const { session, sockets, peers } = directSession();
      await session.start();
      await settle(() => peers.length === 1 && peers[0].remoteDescription !== null);
      peers[0].channel.onclose?.();
      await settle(() => sockets.length === 1);
      expect(session.get().state).toMatchObject({ name: 'waiting', route: 'direct' });
    });

    vaultIt('keeps the address a hello answer carries and uses it at the next start', async () => {
      const stand = directSession();
      stand.kept.set('phoneAddresses', [{ address: '192.0.2.99', port: 1111 }]);
      await stand.session.start();
      await settle(() => stand.peers.length === 1 && stand.peers[0].remoteDescription !== null);
      const [peer] = stand.peers;
      peer.channel.onopen?.();
      await settle(() => peer.channel.sent.length === 1);
      const { id } = JSON.parse(peer.channel.sent[0]) as { id: number };
      peer.channel.onmessage?.({
        data: JSON.stringify({
          id,
          result: {
            protocol: PAGE_PROTOCOL,
            minProtocol: PAGE_MIN_PROTOCOL,
            maxProtocol: PAGE_PROTOCOL,
            app: '1',
            methods: ['link.hello', 'feed.page'],
            device: null,
            direct: ADDRESS,
          },
        }),
      });
      await settle(() => (stand.kept.get('phoneAddresses') as unknown[])[0] === ADDRESS);
      expect(stand.kept.get('phoneAddresses')).toEqual([
        ADDRESS,
        { address: '192.0.2.99', port: 1111 },
      ]);
    });

    vaultIt('leaves everything as it was with direct off', async () => {
      const { session, sockets, peers } = directSession({ direct: false });
      await session.start();
      await settle(() => sockets.length === 1);
      expect(peers).toHaveLength(0);
      expect(session.get().state).toEqual({ name: 'waiting', phone: PHONE, attempt: 0 });
    });

    vaultIt('joins the room when direct is on but no address is kept', async () => {
      const stand = directSession();
      stand.kept.delete('phoneAddresses');
      await stand.session.start();
      await settle(() => stand.sockets.length === 1);
      expect(stand.peers).toHaveLength(0);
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

    it('joins the room at the next start once the last kept address is forgotten', async () => {
      const stand = standInSession(PHONE);
      stand.kept.set('direct', true);
      stand.kept.set('phoneAddresses', [ADDRESS]);
      await stand.session.forgetAddress(ADDRESS);
      expect(stand.kept.get('phoneAddresses')).toEqual([]);
      await stand.session.start();
      await settle(() => stand.sockets.length === 1);
      expect(stand.peers).toHaveLength(0);
    });

    vaultIt('cannot keep only-direct on while the first switch is off', async () => {
      const stand = standInSession(PHONE);
      await stand.session.setLinkSettings({ ...on, direct: false, directOnly: true });
      expect(await stand.session.linkSettings()).toEqual({
        direct: false,
        directOnly: false,
        address: ADDRESS,
      });
      expect(stand.kept.get('directOnly')).not.toBe(true);
    });

    vaultIt(
      'keeps only-direct when the first switch is on, and drops it when that goes off',
      async () => {
        const stand = standInSession(PHONE);
        await stand.session.setLinkSettings({ ...on, directOnly: true });
        expect(stand.kept.get('directOnly')).toBe(true);
        await stand.session.setLinkSettings({ ...on, direct: false, directOnly: true });
        expect(stand.kept.get('directOnly')).not.toBe(true);
      }
    );

    vaultIt('refuses an address that does not parse and keeps nothing', async () => {
      const stand = standInSession(PHONE);
      for (const bad of [
        '192.0.2.10',
        '192.0.2.10:0',
        '192.0.2.10:70000',
        'phone.local:29170',
        '300.0.2.1:5',
      ]) {
        expect(await stand.session.setLinkSettings({ ...on, address: bad })).toBe('badAddress');
      }
      expect(stand.kept.has('direct')).toBe(false);
      expect(stand.kept.has('phoneAddresses')).toBe(false);
    });

    vaultIt('reads what is kept, and the address as typed text', async () => {
      const stand = standInSession(PHONE);
      expect(await stand.session.linkSettings()).toEqual({
        direct: true,
        directOnly: false,
        address: null,
      });
      stand.kept.set('phoneAddresses', [{ address: '2001:db8::7', port: 5 }]);
      const read = await stand.session.linkSettings();
      expect(phoneAddressText(read.address!)).toBe('[2001:db8::7]:5');
      expect(parsePhoneAddress('[2001:db8::7]:5')).toEqual({ address: '2001:db8::7', port: 5 });
      expect(parsePhoneAddress(' 192.0.2.10:29170 ')).toEqual(ADDRESS);
    });

    vaultIt('forgets the three values with the phone', async () => {
      const stand = standInSession(PHONE);
      await stand.session.setLinkSettings({ ...on, directOnly: true });
      await stand.session.start();
      stand.session.unlink();
      await settle(() => !stand.kept.has('phone'));
      await settle(() => !stand.kept.has('direct'));
      expect(stand.kept.has('direct')).toBe(false);
      expect(stand.kept.has('directOnly')).toBe(false);
      expect(stand.kept.has('phoneAddresses')).toBe(false);
    });

    vaultIt('names how a connection was set up', () => {
      const connecting = (direct?: 'first' | 'only'): State => ({
        name: 'connecting',
        phone: PHONE,
        attempt: 0,
        ...(direct ? { direct } : {}),
      });
      expect(step(connecting('first'), { type: 'open' }).state).toMatchObject({
        name: 'connected',
        setUp: 'direct',
      });
      const relayed = step(connecting(), { type: 'open' }).state;
      expect(relayed.name).toBe('connected');
      expect(relayed).not.toHaveProperty('setUp');
    });

    vaultIt('says the phone did not answer only for a failed direct-only attempt', () => {
      const only = step(
        { name: 'connecting', phone: PHONE, attempt: 0, direct: 'only' },
        { type: 'directFailed' }
      ).state;
      expect(waitingKey(only)).toBe('connectPage.waiting.directOnly');
      const first = step(
        { name: 'connecting', phone: PHONE, attempt: 0, direct: 'first' },
        { type: 'directFailed' }
      ).state;
      expect(waitingKey(first)).not.toBe('connectPage.waiting.directOnly');
      expect(waitingKey({ name: 'waiting', phone: PHONE, attempt: 0 })).not.toBe(
        'connectPage.waiting.directOnly'
      );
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
    const OWN = 'sha-256 CC:CC';

    /** An unpaired session told to connect directly, at `ADDRESS`. */
    async function unpairedAtAddress() {
      const stand = standInSession(null, false);
      stand.kept.set('direct', true);
      stand.kept.set('phoneAddresses', [ADDRESS]);
      await stand.session.start();
      await settle(() => stand.peers.length === 1 && stand.peers[0].remoteDescription !== null);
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
      expect(peers[0].config).toMatchObject({ iceServers: [] });
      expect(peers[0].remoteDescription).toEqual({
        type: 'answer',
        sdp: directDescription(credentials, presented, ADDRESS.address, ADDRESS.port, '0'),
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

    it('dials again while the phone has not scanned, and never opens the relay', async () => {
      const { session, sockets, peers, clock } = await unpairedAtAddress();
      clock.advance(DIRECT_LIMIT_MS);
      expect(session.get().state.name).toBe('inviting');
      clock.advance(PAIRING_REDIAL_MS);
      await settle(() => peers.length === 2 && peers[1].remoteDescription !== null);
      expect(peers[1].remoteDescription).toEqual(peers[0].remoteDescription);
      expect(sockets).toHaveLength(0);
    });

    vaultIt('refuses a phone whose proof is not over the certificate it names', async () => {
      const { session, peers, secret, presented } = await unpairedAtAddress();
      peers[0].channel.onopen?.();
      await answer(peers[0], 'pair.prove', {
        phoneProof: await proof(secret, 'phone', BROWSER, presented),
        phone: OWN,
      });
      await settle(() => session.get().state.name === 'inviting');
      expect(session.get().state).toMatchObject({ name: 'inviting', notice: 'refused' });
      expect(peers).toHaveLength(2);
    });

    vaultIt('waits in the relay room as before when direct connection is off', async () => {
      const stand = standInSession(null, false);
      stand.kept.set('direct', false);
      stand.kept.set('phoneAddresses', [ADDRESS]);
      await stand.session.start();
      await settle(() => stand.sockets.length === 1);
      expect(stand.peers).toHaveLength(0);
      expect(JSON.parse(stand.session.get().code ?? '{}')).not.toHaveProperty('dtls');
    });
  });

  describe('a code on screen follows how the page reaches the phone', () => {
    const ADDRESS = '192.0.2.10:29170';

    it('replaces a relay code with one for the address once direct connection and an address are set', async () => {
      const { session, sockets, peers } = standInSession(null, false);
      await session.start();
      await settle(() => sockets.length === 1);
      expect(JSON.parse(session.get().code ?? '{}')).not.toHaveProperty('dtls');

      await session.setLinkSettings({ direct: true, directOnly: false, address: ADDRESS });
      await settle(() => peers.length === 1);

      expect(JSON.parse(session.get().code ?? '{}')).toHaveProperty('dtls');
      expect(sockets[0].closed).toBe(true);
      expect(sockets).toHaveLength(1);
    });

    vaultIt('makes a relay code after an unlink, whatever direct connection was', async () => {
      const { session, sockets } = await linkedSession();
      await session.setLinkSettings({ direct: true, directOnly: false, address: ADDRESS });
      session.dispatch({ type: 'forget' });
      expect(session.get().state.name).toBe('inviting');
      await settle(() => sockets.length === 2);
      expect(JSON.parse(session.get().code ?? '{}')).not.toHaveProperty('dtls');
    });
  });
});

vaultDescribe('connectPreviewMarks', () => {
  describeWithChromium.each(['light', 'dark'] as const)(
    'the activity preview route in the %s scheme',
    (scheme) => {
      let page: { dir: string; remove: () => void };
      let browser: ConnectBrowser;
      let connect: ConnectPage;

      beforeAll(() => {
        page = buildPage();
      }, TIMEOUT_MS);

      afterAll(() => page.remove());

      beforeEach(async () => {
        browser = await launchConnectBrowser(chromium as string, page.dir);
        connect = await browser.open(
          demoScript({
            browserFingerprint: BROWSERConnectPreviewMarks,
            phoneFingerprint: PHONEConnectPreviewMarks,
            phoneProof: await proof(
              SECRET,
              'phone',
              BROWSERConnectPreviewMarks,
              PHONEConnectPreviewMarks
            ),
          }),
          undefined,
          { width: 1440, height: 900, scheme }
        );
        await connect.until(CONNECTED, TIMEOUT_MS);
      }, TIMEOUT_MS);

      afterEach(async () => {
        expect(connect.errors()).toEqual([]);
        await browser.close();
      });

      it(
        'draws the line and both marks against the panel',
        async () => {
          await connect.evaluate(
            `location.hash = ${JSON.stringify(`#/activities?id=${SHOWN_ACTIVITY}`)}`
          );
          await connect.until(PREVIEWED, TIMEOUT_MS);
          const style = await connect.evaluate<Style>(TRACK_STYLE);

          expect(contrast(style.line, style.panel)).toBeGreaterThanOrEqual(3);
          expect(contrast(style.start, style.panel)).toBeGreaterThanOrEqual(3);
          expect(contrast(style.end, style.panel)).toBeGreaterThanOrEqual(3);
        },
        TIMEOUT_MS
      );

      it(
        'sizes the marks in proportion to the line',
        async () => {
          await connect.evaluate(
            `location.hash = ${JSON.stringify(`#/activities?id=${SHOWN_ACTIVITY}`)}`
          );
          await connect.until(PREVIEWED, TIMEOUT_MS);
          const style = await connect.evaluate<Style>(TRACK_STYLE);

          expect(style.startDiameter).toBeLessThanOrEqual(style.lineWidth * 2);
          expect(style.endDiameter).toBeLessThanOrEqual(style.lineWidth * 2);
        },
        TIMEOUT_MS
      );
    }
  );

  /**
   * Scenario: the activities page previews the shown ride, which has a GPS track, in a 1440 by 900
   * window in the light scheme and in the dark one.
   *
   * Expected behaviour: the preview's route line and its start and end marks each read against the
   * panel they sit on, at least 3 to 1, so the route stays visible end to end in both schemes; the
   * marks are no larger than twice the line's width.
   *
   * Runs with `npm run test:vault` where a Chromium is installed, and is skipped elsewhere.
   */

  /** The colours and sizes the preview's track is drawn with, read from the computed style. */

  /** The WCAG contrast ratio of two computed colours. A mark with no paint reads as 1 to 1. */
});
