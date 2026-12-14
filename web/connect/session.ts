// The connect page's browser side without a screen: the relay socket, the
// WebRTC connection, the kept certificate and the effects `step` asks for.
// Every browser API it reaches is in the environment it is given, so a test
// stands in for each. What is drawn reads `get` and listens through
// `subscribe`.

import type { ParseKeys } from 'i18next';

import { PAIRING, factsOf, NOT_CONNECTED, type Facts, type StatRow } from './connection';
import { createClient, type Client } from './client';
import type { Copy } from './copy';
import { browserCopy, eraseStore, type CopyStore } from './copyStore';
import { browserKeys, type Keys } from './keys';
import { browserEnvironment as loaderEnvironment, reloadForNewerPhone } from './loader';
import {
  INVITATION_TTL_SECS,
  linkLapsed,
  PAGE_MIN_PROTOCOL,
  PAGE_NAME,
  PAGE_PROTOCOL,
  DIRECT_LIMIT_MS,
  UNLINK_WAIT_MS,
  answerFingerprint,
  newPairingKey,
  pairingCredentials,
  base64url,
  directCredentials,
  directDescription,
  directPeerConfiguration,
  parsePhoneAddress,
  invitation as invitationText,
  normaliseFingerprint,
  offerMid,
  olderPage,
  peerConfiguration,
  proof,
  FEED_FROM,
  proofsMatch,
  refusedHello,
  roomFor,
  SAME,
  step,
  VersionRefused,
  phoneAway,
  withoutHiddenCandidates,
  wireOf,
  writeNotice,
  type Build,
  type DirectMode,
  type PhoneAddress,
  type Effect,
  type Event,
  type State,
} from './link';
import { QueryClient } from './query';
import { invitationEndpoints, relayOrigin, roomsUrl, stunServer } from './relay';
import type { Sync, SyncView } from './sync';
import type { Waker, Woken } from './wake';
import type { Methods } from './schema';
import { pullArchive, type ArchiveSink, type ExportOptions, type PullState } from './exportArchive';
import { hashBlob, heldDigests, sendArchive } from './upload';
import { watchHeartbeat, type HeartbeatWatcher } from '../../src/shared/link/relayHeartbeat';
import type { UnreadableOriginal } from '../../src/features/settings/lib/unreadableOriginals';

const STATUS_POLL_MS = 1000;
const GATHER_LIMIT_MS = 3000;
/** How long the page waits for the phone before it says the app has to be open, not in the background. */
const STILL_WAITING_MS = 30_000;
/** A phone that refuses a browser stays silent, so an unanswered offer counts as a drop. */
const ANSWER_LIMIT_MS = 15000;
/** About a year. A browser whose certificate runs out links again. */
const CERTIFICATE_LIFETIME_MS = 365 * 24 * 60 * 60 * 1000;
/**
 * The kept key marking a link this browser held and lost: its certificate ran
 * out, or its pairing secret is gone. It holds the certificate the phone
 * pinned, when known, which the next pairing names so the phone renews that
 * link rather than listing a new device. Dropped once a pairing is remembered
 * or the athlete unlinks.
 */
const LOST_LINK = 'lostLink';
/** The kept key holding when the link last connected, in seconds since the epoch. */
const RENEWED_AT = 'renewedAt';

/**
 * The kept keys of a direct link: whether the page tries the phone's kept
 * address, whether it then refuses the relay, and that address and port.
 */
const DIRECT = 'direct';
const DIRECT_ONLY = 'directOnly';
/** The key of the athlete's switch for keeping a copy; absent means on. */
const KEEP_COPY = 'keepCopy';
/** The address kept before the list, read once into the list and then dropped. */
const LEGACY_PHONE_ADDRESS = 'phoneAddress';
const PHONE_ADDRESSES = 'phoneAddresses';
/** How many phone addresses the page keeps, newest first. */
const KEPT_ADDRESSES = 5;

/** What the athlete sets for a direct link, as the settings read it. */
export type LinkSettings = { direct: boolean; directOnly: boolean; address: PhoneAddress | null };

/** Whether two kept addresses name the same address and port. */
const sameAddress = (a: PhoneAddress, b: PhoneAddress) =>
  a.address === b.address && a.port === b.port;

/** What the lost-link key holds. */
type LostLink = { previous: string | null };

/** Every browser API the session reaches. */
export interface Environment {
  WebSocket: typeof WebSocket;
  RTCPeerConnection: typeof RTCPeerConnection;
  generateCertificate: () => Promise<RTCCertificate>;
  /** Milliseconds since the epoch. */
  now: () => number;
  /** Minutes the local clock is behind UTC, as `Date.prototype.getTimezoneOffset` gives. */
  timezoneOffset: () => number;
  setTimeout: (work: () => void, ms: number) => unknown;
  clearTimeout: (timer: unknown) => void;
  /** Runs `work` every `ms` until it is cleared. */
  setInterval: (work: () => void, ms: number) => unknown;
  clearInterval: (timer: unknown) => void;
  keys: Keys;
  /** Where the sealed copy of the phone's answers is kept on this computer. */
  copy: CopyStore;
  /** The page builds kept online beside this one, or none when the list cannot be read. */
  builds: () => Promise<Build[]>;
  /** Leave this page for the one at `path`, relative to this page's own address. */
  navigate: (path: string) => void;
  /** Fetch this page afresh and reload it, once per tab; false when this tab already has. */
  reload: () => Promise<boolean>;
  userAgent: string;
  /** Logs the room's inputs to the console. */
  debug: boolean;
  /**
   * Run `hold` once this tab holds the lock that names the one tab syncing the
   * copy, keeping it until the promise `hold` returns settles. Absent, the tab
   * syncs as if it were the only one.
   */
  lock?: (name: string, hold: () => Promise<void>) => void;
  /**
   * The modules the page loads once a pairing needs them rather than at its
   * first open: the sealing of the copy, and the sync that keeps it.
   */
  deferred: Deferred;
  /** Loads the module that wakes the phone, when a wake is first due; absent, the page never asks. */
  wake?: () => Promise<typeof import('./wake')>;
}

/** The modules loaded once a pairing needs them. */
export type Deferred = {
  copy: () => Promise<typeof import('./copy')>;
  sync: () => Promise<typeof import('./sync')>;
};

/** The environment of the window the page runs in. */
export function browserEnvironment(): Environment {
  return {
    WebSocket,
    RTCPeerConnection,
    generateCertificate: () =>
      RTCPeerConnection.generateCertificate({
        name: 'ECDSA',
        namedCurve: 'P-256',
        expires: CERTIFICATE_LIFETIME_MS,
      } as AlgorithmIdentifier),
    now: () => Date.now(),
    timezoneOffset: () => new Date().getTimezoneOffset(),
    setTimeout: (work, ms) => setTimeout(work, ms),
    clearTimeout: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
    setInterval: (work, ms) => setInterval(work, ms),
    clearInterval: (timer) => clearInterval(timer as ReturnType<typeof setInterval>),
    keys: browserKeys,
    copy: browserCopy,
    builds: async () => {
      const listed = await fetch('builds.json', { cache: 'no-store' });
      return listed.ok ? ((await listed.json()) as Build[]) : [];
    },
    navigate: (path) => location.assign(new URL(path, location.href).href),
    reload: () => reloadForNewerPhone(loaderEnvironment()),
    userAgent: navigator.userAgent,
    debug: new URLSearchParams(location.search).has('debug'),
    deferred: { copy: () => import('./copy'), sync: () => import('./sync') },
    wake: () => import('./wake'),
    // Where the browser has no lock manager each tab syncs on its own, as a single tab does.
    ...(typeof navigator !== 'undefined' && navigator.locks
      ? {
          lock: (name: string, hold: () => Promise<void>) =>
            void navigator.locks.request(name, hold),
        }
      : {}),
  };
}

/** What an import reads as when the phone held the file already and nothing was sent. */
const alreadyHeldJob: Methods['import.status']['result'] = {
  state: 'done',
  stopped: null,
  detail: null,
  seen: 1,
  stored: 0,
  alreadyStored: 1,
  failed: 0,
  otherFormat: 0,
  skipped: 0,
  ambiguous: 0,
  current: null,
  failures: [],
  storedKeys: [],
  ambiguousKeys: [],
  runId: null,
  rows: [],
};

/** What the phone's scan of a sent archive found, as `import.preview` answers it. */
export type ImportPreview = NonNullable<Methods['import.preview']['result']['preview']>;

/**
 * The phase an import ends in: the athlete's own stop is `cancelled`, a stop the phone made
 * (`unreadable`, `unstorable`) is `stopped`, and anything else is `finished`.
 */
function importEndPhase(job: Methods['import.status']['result']): Upload['phase'] {
  if (job.stopped === 'cancelled') return 'cancelled';
  return job.stopped ? 'stopped' : 'finished';
}

/** What is drawn. A new object on every change. */
/**
 * An archive on its way to the phone: hashed, sent, scanned by the phone, its
 * preview waiting for the athlete to confirm, then the import job's own counts
 * once it runs.
 */
export type Upload = {
  name: string;
  size: number;
  /** Bytes read while hashing, then bytes the phone holds while sending. */
  done: number;
  phase:
    | 'hashing'
    | 'sending'
    | 'waiting'
    | 'scanning'
    | 'previewed'
    | 'importing'
    | 'finished'
    | 'stopped'
    | 'cancelled'
    | 'failed';
  /** Set while `waiting` because the phone refused a write as away from the front. */
  away?: boolean;
  /** What the phone's scan found, once it has scanned the archive. */
  preview?: ImportPreview | null;
  /** What the phone's import job reports, once the athlete confirmed the preview. */
  job: Methods['import.status']['result'] | null;
  error: string | null;
};

/** The library archive being pulled from the phone, or the last one pulled. */
export type LibraryExport = {
  phase: 'building' | 'reading' | 'waiting' | 'finished' | 'failed';
  /** Set while `waiting` because the phone refused a write as away from the front. */
  away?: boolean;
  rides: number;
  ridesDone: number;
  /** Bytes saved so far. */
  written: number;
  /** The archive's length once the phone has built it, else what it has written so far. */
  bytes: number;
  /** Rides whose kept original the phone left out because it failed its check. */
  unreadableOriginals: UnreadableOriginal[];
  error: string | null;
};

export type Snapshot = {
  state: State;
  /** The text of the link code on screen, or null before one is made. */
  code: string | null;
  /** The archive being sent to the phone, or the last one sent; null before any. */
  upload: Upload | null;
  /** The library archive being saved from the phone, or the last one; null before any. */
  libraryExport: LibraryExport | null;
  /** Why the phone refused the last write, such as being locked; null once a write goes through. */
  writeNotice: ParseKeys | null;
  /**
   * How many times on this connection the phone said its library changed. The
   * reads held are read again by the query layer; this is for what is not a
   * read, such as the map naming its track by a new url.
   */
  libraryChanges: number;
  /** The first method a read found the phone lacking, or null while none has. */
  missingMethod: string | null;
  /** The browser could not start: no certificate, or no WebRTC. */
  failed: boolean;
  /** When the connection opened, on the browser's clock; null unless connected. */
  connectedSince: number | null;
  /**
   * Whether the page on view stays up while the link tries again. Set once the
   * link has connected, kept through a drop and a retry, and cleared when the
   * athlete is pairing again.
   */
  held: boolean;
  /**
   * Whether the session has read what this browser kept, so it knows if a phone is paired. Until
   * then the state is `unpaired` only because nothing has been read, and no pairing page is drawn.
   */
  started: boolean;
  /** The wake the page last asked for in this wait and whether the phone has answered it; null when none. */
  woken: Woken | null;
};

export interface Session {
  subscribe: (listener: () => void) => () => void;
  get: () => Snapshot;
  dispatch: (event: Event) => void;
  /** Read the kept certificate and phone, then start the machine. */
  start: () => Promise<void>;
  /**
   * Forget the paired phone and pair afresh. With `alsoPhone` and the phone connected, the phone is
   * asked to drop this browser first, and the page forgets on its answer or after a short wait.
   */
  unlink: (alsoPhone?: boolean) => void;
  /** Whether this browser keeps a copy of the phone's answers; on until the athlete turns it off. */
  keepsCopy: () => Promise<boolean>;
  /** Turn the copy on or off; off erases it at once and keeps the link. */
  setKeepsCopy: (on: boolean) => Promise<void>;
  /** What is kept for a direct link: the two switches and the phone's address. */
  linkSettings: () => Promise<LinkSettings>;
  /**
   * Keep the two switches and the address typed for the phone. Only-direct is
   * kept off while direct is off. An address that does not parse keeps nothing.
   */
  setLinkSettings: (next: {
    direct: boolean;
    directOnly: boolean;
    address: string;
  }) => Promise<'saved' | 'badAddress'>;
  /** The kept phone addresses, newest first, for the link pane to list. */
  keptAddresses: () => Promise<PhoneAddress[]>;
  /** Drop one kept address, so the next start does not try it. */
  forgetAddress: (address: PhoneAddress) => Promise<void>;
  /** Try the phone now rather than when the wait ends, from waiting, connecting or an update. */
  retry: () => void;
  /** Ask the phone for a notification the athlete sees, from waiting; one request for each call. */
  wakePhone: () => void;
  /**
   * Every read and write of the phone goes through this one client: reads are
   * held by method and arguments and read again when the library changes.
   */
  queries: QueryClient;
  /** The copy kept up with the phone's change feed: what is owed, the fill, the time it is as of. */
  sync: Pick<Sync, 'get' | 'subscribe'>;
  /** The path, round trip and traffic of the open connection, from the browser's own stats. */
  connectionFacts: () => Promise<Facts | null>;
  /**
   * Send an archive to the phone and have it imported. The page keeps `file`
   * until the import is handed over, so a dropped link is reconnected and the
   * send goes on from the byte count the phone answers.
   */
  importArchive: (file: File) => Promise<void>;
  /**
   * Stop the import on its way: the send ends where it is and the phone discards what it holds of
   * an import not yet confirmed, and a job the phone is running stops at its next entry, keeping
   * what it stored. Nothing happens when no import is running.
   */
  stopImport: () => void;
  /**
   * Store what the phone's scan found, once the athlete has read the preview. Nothing happens
   * unless an import is waiting at its preview.
   */
  confirmImport: () => void;
  /**
   * Pull the whole library from the phone into `sink`. A dropped link is
   * reconnected and the pull goes on from the bytes the sink holds.
   */
  exportLibrary: (options: ExportOptions, sink: ArchiveSink) => Promise<void>;
}

export function createSession(env: Environment): Session {
  let snapshot: Snapshot = {
    state: { name: 'unpaired' },
    code: null,
    upload: null,
    libraryExport: null,
    writeNotice: null,
    libraryChanges: 0,
    missingMethod: null,
    failed: false,
    connectedSince: null,
    held: false,
    started: false,
    woken: null,
  };
  const listeners = new Set<() => void>();
  /** Bumped on every hang-up, so a callback from an old connection does nothing. */
  let generation = 0;
  /** Stops the import on its way, or null while none is. */
  let stopCurrentImport: (() => void) | null = null;
  let confirmCurrentImport: (() => void) | null = null;
  /**
   * The copy of the phone's answers kept on this computer, under keys derived
   * from the pairing secret: open while a link is kept, null without one. Until
   * the kept keys are read it is pending, so a read asked first waits for it.
   */
  let copy: Promise<Copy | null>;
  /** Whether this browser keeps a copy: the athlete's switch, on until turned off. */
  let keeping = true;
  /** The open copy, once it has opened; null when none is open. */
  let current: Copy | null = null;
  let copyRead: (opened: Promise<Copy | null>) => void = () => {};
  copy = new Promise((resolve) => {
    copyRead = resolve;
  });
  /** Open the copy under `kept`, the pairing secret, or close it when there is none. */
  function holdCopy(kept: Uint8Array | null | undefined) {
    const opened =
      kept && keeping
        ? env.deferred
            .copy()
            .then(({ openCopy }) => openCopy(env.copy, kept, env.now))
            .catch(() => null)
        : Promise.resolve(null);
    copy = opened;
    current = null;
    void opened.then(async (open) => {
      if (copy !== opened) return;
      current = open;
      // A reload shows the held copy's time and size before any pass has run.
      const [place, bytes] = open
        ? await Promise.all([open.place().catch(() => undefined), open.size().catch(() => null)])
        : [undefined, null];
      if (copy !== opened || sync) return;
      syncIdle = { ...syncIdle, asOf: place?.asOf ?? null, bytes };
      showSync();
    });
    copyRead(opened);
  }
  /**
   * Close the copy and delete every answer in the store, before the pairing
   * secret goes: every end of a link passes here. A failed erase is tried
   * once more, since the secret is about to be dropped and a leftover record
   * would then be unreadable but still on the computer.
   */
  async function eraseCopy() {
    const open = current;
    holdCopy(null);
    await open?.erase().catch(() => undefined);
    try {
      await eraseStore(env.copy);
    } catch {
      await eraseStore(env.copy).catch(() => undefined);
    }
  }
  /** Answers the phone confirmed as the copy's own: kept already, so not written again. */
  const confirmed = new WeakSet<object>();
  /**
   * Ask the phone a read. Where the copy holds an answer and the phone speaks
   * `have`, the ask names its digest, and a `same` answer is the held one.
   */
  async function askHaving(
    method: string,
    params: object,
    slot?: string,
    signal?: AbortSignal
  ): Promise<unknown> {
    const asking = client;
    if (!asking) throw new Error(NOT_CONNECTED);
    const open = queries.speaks(FEED_FROM) ? await copy : null;
    const held = open?.keeps(method)
      ? await open.read(method, params).catch(() => undefined)
      : undefined;
    const answer = await asking.ask(
      method as keyof Methods,
      params as never,
      slot,
      signal,
      held?.digest
    );
    if ((answer as unknown) !== SAME) return answer;
    if (!open || !held) throw new Error(`${method}: the phone answered same for nothing held`);
    await open.confirm(method, params, sync?.revision() ?? null).catch(() => undefined);
    if (held.data !== null && typeof held.data === 'object') confirmed.add(held.data);
    return held.data;
  }
  /** The one path to the phone: what a view reads, and every write, goes through it. */
  const queries = new QueryClient(
    {
      methods: () => (snapshot.state.name === 'connected' ? snapshot.state.methods : null),
      version: () => (snapshot.state.name === 'connected' ? snapshot.state.version : null),
      ask: (method, params, { signal, slot }) => askHaving(method, params, slot, signal),
    },
    {
      read: async (method, args) => (await copy)?.read(method, args),
      write: async (method, args, data) => {
        if (data !== null && typeof data === 'object' && confirmed.has(data)) return undefined;
        return (await copy)?.write(method, args, data, wireOf(data), sync?.revision() ?? null);
      },
      owe: async (method, args) => (await copy)?.owe(method, args),
      refuse: async (method) => (await copy)?.refuse(method),
    }
  );
  /**
   * The sync, loaded once the phone first connects: nothing before then reads
   * it, so the page's first open does not carry it.
   */
  let sync: Sync | null = null;
  let syncLoading: Promise<void> | null = null;
  const syncListeners = new Set<() => void>();
  let syncIdle: SyncView = {
    holder: !env.lock,
    running: false,
    owed: 0,
    fill: null,
    asOf: null,
    bytes: null,
  };
  const showSync = () => {
    for (const listener of [...syncListeners]) listener();
  };
  /** Load the sync and start it on the connection open now; a load that fails is tried at the next. */
  function loadSync() {
    syncLoading ??= env.deferred.sync().then(
      ({ createSync, SYNC_LOCK }) => {
        const lock = env.lock;
        sync = createSync({
          copy: () => copy,
          phone: {
            speaks: (version) => queries.speaks(version),
            lists: (method) => queries.lists(method),
            ask: (method, args, have) =>
              client
                ? client.ask(method as keyof Methods, args as never, undefined, undefined, have)
                : Promise.reject(new Error(NOT_CONNECTED)),
          },
          queries,
          now: env.now,
          initial: { asOf: syncIdle.asOf, bytes: syncIdle.bytes },
          ...(lock ? { lock: (hold: () => Promise<void>) => lock(SYNC_LOCK, hold) } : {}),
        });
        sync.subscribe(showSync);
        showSync();
        if (snapshot.state.name === 'connected') sync.connected();
      },
      () => {
        syncLoading = null;
      }
    );
    return syncLoading;
  }
  let socket: WebSocket | null = null;
  /** The heartbeat of `socket`, running from its open until it leaves the relay room. */
  let heartbeat: HeartbeatWatcher | null = null;
  let peer: RTCPeerConnection | null = null;
  /** The direct connections dialled together, until one opens. */
  let candidates: RTCPeerConnection[] = [];
  let channel: RTCDataChannel | null = null;
  let client: Client | null = null;
  let timers: unknown[] = [];
  let waitTimer: unknown = null;
  let certificate: RTCCertificate;
  let browserFingerprint = '';
  let secret: Uint8Array<ArrayBuffer> | null = null;
  /**
   * How the page reaches the phone, as last read from or written to the kept
   * keys, so an invitation is made at once rather than after a read that an
   * unlink in flight could overtake.
   */
  let directKept: DirectMode | undefined;

  const change = (next: Partial<Snapshot>) => {
    snapshot = { ...snapshot, ...next };
    for (const listener of [...listeners]) listener();
  };

  queries.onUnsupported((method) => {
    if (snapshot.missingMethod === null) change({ missingMethod: method });
  });

  queries.onWrite((event) => {
    if (event.error === null) {
      if (snapshot.writeNotice !== null) change({ writeNotice: null });
      return;
    }
    const text = writeNotice(event.error);
    if (text !== undefined) change({ writeNotice: text });
  });

  /**
   * One timer for the whole wait: armed when the page enters waiting and
   * cleared when it leaves, so a retry in between does not restart the count.
   */
  function watchWait(name: State['name']) {
    if (name === 'waiting') {
      if (waitTimer !== null) return;
      waitTimer = env.setTimeout(() => {
        waitTimer = null;
        dispatch({ type: 'stillWaiting' });
      }, STILL_WAITING_MS);
    } else if (waitTimer !== null) {
      env.clearTimeout(waitTimer);
      waitTimer = null;
    }
  }

  /** The wake logic, loaded the first time the relay room opens or the athlete asks for a wake. */
  let waker: Promise<Waker> | undefined;
  const wake = (call: keyof Waker) =>
    void (waker ??= env
      .wake?.()
      .then(({ createWaker }) =>
        createWaker(
          env,
          () => [snapshot, socket, browserFingerprint, copy],
          change,
          dispatch,
          listeners
        )
      ))?.then((loaded) => loaded[call]());

  /** Ask the phone to drop this browser; settles on its answer, its refusal or the wait running out. */
  function askUnlink(connected: Client): Promise<void> {
    return new Promise((resolve) => {
      const timer = env.setTimeout(resolve, UNLINK_WAIT_MS);
      const done = () => {
        env.clearTimeout(timer);
        resolve();
      };
      connected.ask('link.unlink', { unused: null }).then(done, done);
    });
  }

  function dispatch(event: Event) {
    if (event.type === 'start') watchWait('unpaired');
    const result = step(snapshot.state, event);
    const wasConnected = snapshot.state.name === 'connected';
    const { connectedSince, held } = snapshot;
    const since =
      result.state.name !== 'connected'
        ? null
        : snapshot.state.name === 'connected'
          ? connectedSince
          : env.now();
    // An update keeps the hold: a retry from it goes straight back to waiting, without connecting.
    if (
      event.type === 'hello' &&
      snapshot.state.name === 'connected' &&
      result.state.name === 'connected'
    )
      void renewLink();
    const nextHeld = result.state.name === 'connected' || (held && !PAIRING.has(result.state.name));
    change({ state: result.state, connectedSince: since, held: nextHeld });
    watchWait(snapshot.state.name);
    // Reads asked while the phone's methods were unknown go out now.
    if (result.state.name === 'connected') queries.connected();
    if (result.state.name === 'connected' && !wasConnected) {
      if (sync) sync.connected();
      else void loadSync();
    } else if (result.state.name !== 'connected' && wasConnected) sync?.disconnected();
    for (const effect of result.effects) void run(effect);
  }

  async function run(effect: Effect) {
    switch (effect.do) {
      case 'invite':
        await invite();
        break;
      case 'joinLinked':
        await join(await linkedRoom(effect.phone));
        break;
      case 'offerDirect':
        await offerDirect();
        break;
      case 'offerPairing': {
        // Two failures of one dial ask for two redials; only the newer is made.
        const { state } = snapshot;
        const attempt = state.name === 'inviting' ? state.attempt : -1;
        const dial = () => {
          const now = snapshot.state;
          if (now.name === 'inviting' && now.attempt === attempt) void offerPairing();
        };
        if (effect.delay === 0) dial();
        else later(effect.delay, dial);
        break;
      }
      case 'offer':
        await offer();
        break;
      case 'prove':
        await prove();
        break;
      case 'pollStatus':
        later(STATUS_POLL_MS, async () => {
          try {
            const value = await client?.askPairing('pair.status');
            dispatch({ type: 'status', value: String(value) });
          } catch {
            dispatch({ type: 'drop' });
          }
        });
        break;
      case 'remember':
        if (secret) await env.keys.write('roomSecret', secret);
        holdCopy(secret);
        await env.keys.write('phone', effect.phone);
        await renewLink();
        await env.keys.drop(LOST_LINK);
        break;
      case 'forget':
        directKept = undefined;
        await eraseCopy();
        await env.keys.drop('phone');
        await env.keys.drop('roomSecret');
        await env.keys.drop(RENEWED_AT);
        await env.keys.drop(LOST_LINK);
        await env.keys.drop(DIRECT);
        await env.keys.drop(DIRECT_ONLY);
        await env.keys.drop(PHONE_ADDRESSES);
        await env.keys.drop(LEGACY_PHONE_ADDRESS);
        break;
      case 'leaveRelay':
        leaveRelay();
        break;
      case 'hello':
        await hello();
        break;
      case 'speak':
        client?.speak(effect.version);
        break;
      case 'redirect':
        await redirect(effect.protocol);
        break;
      case 'reload':
        await env.reload();
        break;
      case 'hangUp':
        hangUp();
        break;
      case 'signOut':
        signOut();
        break;
      case 'rejoin':
        later(effect.delay, async () => {
          if (snapshot.state.name === 'inviting') await join(effect.room);
        });
        break;
      case 'retry':
        later(effect.delay, async () => {
          const { state } = snapshot;
          if (state.name !== 'waiting') return;
          if (await lapsed()) {
            dispatch({ type: 'lapsed' });
            return;
          }
          const direct = await directMode();
          if (direct) dispatch({ type: 'tryDirect', direct });
          else await join(await linkedRoom(state.phone));
        });
        break;
    }
  }

  /** Note that the link is in use: its life runs from now. */
  async function renewLink() {
    await env.keys.write(RENEWED_AT, Math.floor(env.now() / 1000));
  }

  /**
   * Whether the kept link has gone unused for its lifetime. A link kept before
   * its renewal was noted starts a full life now.
   */
  async function lapsed() {
    const renewedAt = await env.keys.read<number>(RENEWED_AT);
    if (renewedAt === undefined) {
      await renewLink();
      return false;
    }
    return linkLapsed(renewedAt, Math.floor(env.now() / 1000));
  }

  async function keptCertificate(): Promise<RTCCertificate> {
    const kept = await env.keys.read<RTCCertificate>('certificate');
    if (kept && kept.expires > env.now()) return kept;
    if (kept && (await env.keys.read('phone'))) {
      const previous = await fingerprintOf(kept).catch(() => null);
      await env.keys.write(LOST_LINK, { previous } satisfies LostLink);
    }
    const made = await env.generateCertificate();
    await env.keys.write('certificate', made);
    await env.keys.drop('phone');
    await env.keys.drop('roomSecret');
    return made;
  }

  /** The certificate's fingerprint, read from an offer where the browser cannot list it. */
  async function fingerprintOf(cert: RTCCertificate) {
    const listed = cert.getFingerprints?.().find((entry) => entry.algorithm === 'sha-256');
    if (listed?.algorithm && listed.value)
      return normaliseFingerprint(listed.algorithm, listed.value);
    const probe = new env.RTCPeerConnection({ certificates: [cert] });
    probe.createDataChannel('probe');
    const offer = await probe.createOffer();
    probe.close();
    const found = answerFingerprint(offer.sdp ?? '');
    if (!found) throw new Error('no certificate fingerprint');
    return found;
  }

  /** The kept addresses, newest first. A page that kept one under the old key reads it as a list of one. */
  async function keptAddresses(): Promise<PhoneAddress[]> {
    const list = await env.keys.read<PhoneAddress[]>(PHONE_ADDRESSES);
    if (list) return list;
    const old = await env.keys.read<PhoneAddress>(LEGACY_PHONE_ADDRESS);
    if (!old) return [];
    await env.keys.write(PHONE_ADDRESSES, [old]);
    await env.keys.drop(LEGACY_PHONE_ADDRESS);
    return [old];
  }

  /** Put `address` first in the kept list, drop its repeat and keep the newest five. */
  async function keepAddress(address: PhoneAddress) {
    const rest = (await keptAddresses()).filter((kept) => !sameAddress(kept, address));
    await env.keys.write(PHONE_ADDRESSES, [address, ...rest].slice(0, KEPT_ADDRESSES));
  }

  /**
   * Recompute how the page tries the phone, and replace a code on screen made for the other
   * route.
   */
  async function linkChanged() {
    directKept = await directMode();
    const { state } = snapshot;
    if (state.name === 'inviting' && !!state.invitation.presented !== !!directKept) {
      dispatch({ type: 'reinvite' });
    }
  }

  /**
   * How the page tries the phone now: the kept addresses unless the athlete
   * turned direct connection off, and not at all with none kept.
   */
  async function directMode(): Promise<DirectMode | undefined> {
    if ((await env.keys.read<boolean>(DIRECT)) === false) return undefined;
    if ((await keptAddresses()).length === 0) return undefined;
    return (await env.keys.read<boolean>(DIRECT_ONLY)) ? 'only' : 'first';
  }

  /** The room shared with a linked phone. With `debug`, the inputs go to this console only. */
  async function linkedRoom(phone: string) {
    const kept = await env.keys.read<Uint8Array<ArrayBuffer>>('roomSecret');
    if (!kept) throw new Error('no pairing secret');
    const room = await roomFor(kept, browserFingerprint, phone);
    if (env.debug) console.warn('link room', { room, browser: browserFingerprint, phone });
    return room;
  }

  /** Run `work` after `ms`, unless the connection is hung up first. */
  function later(ms: number, work: () => unknown) {
    const mine = generation;
    timers.push(
      env.setTimeout(() => {
        if (mine === generation) void work();
      }, ms)
    );
  }

  /**
   * Show a new invitation. With direct connection on and an address kept, the
   * page pairs at that address with no relay: the invitation carries the key of
   * the certificate the phone presents there, since the page cannot connect to
   * one it does not know. Otherwise it waits for the phone in the relay room.
   */
  async function invite() {
    const mine = generation;
    const room = base64url(crypto.getRandomValues(new Uint8Array(16)));
    const made = crypto.getRandomValues(new Uint8Array(32));
    const presented = directKept ? await newPairingKey().catch(() => null) : null;
    if (mine !== generation) return;
    secret = made;
    const now = Math.floor(env.now() / 1000);
    const text = invitationText({
      room,
      secret: made,
      fp: browserFingerprint,
      now,
      ...(presented ? { dtls: presented.dtls } : {}),
      ...invitationEndpoints(),
    });
    change({ code: text });
    dispatch({
      type: 'invited',
      invitation: {
        room,
        secret: made,
        exp: now + INVITATION_TTL_SECS,
        ...(presented ? { presented: presented.fingerprint } : {}),
      },
    });
    if (!presented) void join(room);
    later(INVITATION_TTL_SECS * 1000, () => dispatch({ type: 'expired' }));
  }

  /** Stop the heartbeat of the relay socket, if one is running. */
  function stopHeartbeat() {
    heartbeat?.stop();
    heartbeat = null;
  }

  /** Wait in a relay room for the phone. */
  async function join(room: string) {
    stopHeartbeat();
    socket?.close();
    const mine = generation;
    const opened = new env.WebSocket(roomsUrl(relayOrigin()) + room);
    socket = opened;
    opened.onmessage = async ({ data }) => {
      if (mine !== generation || typeof data !== 'string') return;
      if (socket === opened) heartbeat?.heard();
      let message;
      try {
        message = JSON.parse(data);
      } catch {
        return;
      }
      if (message.type === 'peer') dispatch({ type: 'peer' });
      else if (message.type === 'answer' && peer) {
        await peer.setRemoteDescription(message);
        if (mine === generation)
          dispatch({ type: 'answered', fingerprint: answerFingerprint(message.sdp) });
      } else if (message.type === 'bye') {
        dispatch({ type: 'bye' });
      }
    };
    opened.onopen = () => {
      if (mine !== generation || socket !== opened) return;
      // A platform socket reports no close when its path freezes, so the room is pinged
      // and a seat that falls silent is replaced as if it had closed.
      heartbeat = watchHeartbeat(
        (message) => opened.send(message),
        () => {
          if (mine !== generation || socket !== opened) return;
          stopHeartbeat();
          socket = null;
          opened.close();
          dispatch({ type: 'relayClosed' });
        },
        env
      );
      dispatch({ type: 'relayOpened' });
      wake('opened');
    };
    opened.onclose = () => {
      if (mine !== generation || socket !== opened) return;
      stopHeartbeat();
      socket = null;
      dispatch({ type: 'relayClosed' });
    };
  }

  /**
   * Close the relay socket once the channel carries the session. The socket is
   * cleared first, so its close is not read as a drop: the guard in `join`
   * sees a socket that is no longer the current one.
   */
  function leaveRelay() {
    stopHeartbeat();
    const left = socket;
    socket = null;
    left?.close();
  }

  /** Open the `veloq` channel on `made` and listen to the connection, for the connection of generation `mine`. */
  function attachChannel(made: RTCPeerConnection, mine: number) {
    const opened = made.createDataChannel('veloq');
    channel = opened;
    client = createClient(
      opened,
      () => mine === generation && dispatch({ type: 'mismatch' }),
      () => mine === generation && refresh(),
      (reason) => mine === generation && dispatch({ type: 'farewell', reason }),
      () => mine === generation && dispatch({ type: 'stale' })
    );
    opened.onopen = () => mine === generation && dispatch({ type: 'open' });
    opened.onclose = () => mine === generation && dispatch({ type: 'drop' });
    made.onconnectionstatechange = () => {
      if (mine !== generation || made.connectionState !== 'failed') return;
      // The phone's answer arrived, so the relay and the phone are fine and only the path failed.
      dispatch(made.remoteDescription ? { type: 'drop', cause: 'unreachable' } : { type: 'drop' });
    };
  }

  async function offer() {
    peer?.close();
    const mine = generation;
    const made = new env.RTCPeerConnection(peerConfiguration(certificate, stunServer()));
    peer = made;
    attachChannel(made, mine);

    await made.setLocalDescription(await made.createOffer());
    await gathered(made);
    if (mine !== generation || !made.localDescription) return;
    socket?.send(
      JSON.stringify({ type: 'offer', sdp: withoutHiddenCandidates(made.localDescription.sdp) })
    );
    later(ANSWER_LIMIT_MS, () => {
      if (peer === made && !made.remoteDescription) dispatch({ type: 'drop' });
    });
  }

  /**
   * Connect to the phone at the address kept for it, with no relay and no ICE
   * server. The page's offer is its own and the phone's side is a description
   * derived from the pairing, so nothing is sent anywhere. A channel not open
   * within the limit, a connection that fails first and a description the
   * browser refuses are all the address failing.
   */
  async function offerDirect() {
    closeCandidates();
    peer?.close();
    const mine = generation;
    const failed = () => mine === generation && dispatch({ type: 'directFailed' });
    const state = snapshot.state;
    if (state.name !== 'connecting') return;
    const phone = state.phone;
    const kept = await env.keys.read<Uint8Array<ArrayBuffer>>('roomSecret');
    const addresses = await keptAddresses();
    if (mine !== generation) return;
    if (!kept || addresses.length === 0) {
      failed();
      return;
    }
    let winner: RTCPeerConnection | null = null;
    let lost = 0;
    const lose = () => {
      lost++;
      if (!winner && lost === addresses.length) failed();
    };
    candidates = addresses
      .map((address) => {
        const made = new env.RTCPeerConnection(directPeerConfiguration(certificate));
        const opened = made.createDataChannel('veloq');
        const own = () => mine === generation && peer === made;
        const asking = createClient(
          opened,
          () => own() && dispatch({ type: 'mismatch' }),
          () => own() && refresh(),
          (reason) => own() && dispatch({ type: 'farewell', reason }),
          () => own() && dispatch({ type: 'stale' })
        );
        opened.onopen = () => {
          if (mine !== generation || winner) return;
          winner = made;
          peer = made;
          channel = opened;
          client = asking;
          closeCandidates(made);
          void keepAddress(address);
          dispatch({ type: 'open' });
        };
        opened.onclose = () => {
          if (winner === made) own() && dispatch({ type: 'drop' });
          else if (!winner) lose();
        };
        made.onconnectionstatechange = () => {
          if (mine !== generation || made.connectionState !== 'failed') return;
          if (winner === made) {
            dispatch({ type: 'drop', cause: 'unreachable' });
          } else if (!winner) {
            lose();
          }
        };
        return { made, address };
      })
      .map(({ made, address }) => {
        void (async () => {
          try {
            const local = await made.createOffer();
            await made.setLocalDescription(local);
            const credentials = await directCredentials(kept, browserFingerprint, phone);
            const sdp = directDescription(
              credentials,
              phone,
              address.address,
              address.port,
              offerMid(local.sdp ?? '')
            );
            await made.setRemoteDescription({ type: 'answer', sdp });
            if (mine === generation && !winner && made === peer) {
              dispatch({ type: 'answered', fingerprint: answerFingerprint(sdp) });
            }
          } catch {
            if (!winner) lose();
          }
        })();
        return made;
      });
    peer = candidates[0] ?? null;
    later(DIRECT_LIMIT_MS, () => {
      if (!winner && snapshot.state.name === 'connecting') failed();
    });
  }

  /** Close every address still being tried, except `keep`. */
  function closeCandidates(keep?: RTCPeerConnection) {
    for (const made of candidates) if (made !== keep) made.close();
    candidates = [];
  }

  /**
   * Dial the phone's kept address for the pairing on screen, with no relay and
   * no ICE server. The phone's side is derived from the invitation: the
   * credentials from its secret and this browser's fingerprint, the
   * certificate from the key it carries. Until the phone has scanned the code
   * its listener is silent, so a dial that does not open in time is tried again.
   */
  async function offerPairing() {
    const state = snapshot.state;
    if (state.name !== 'inviting' || !state.invitation.presented) return;
    peer?.close();
    const mine = generation;
    const { invitation } = state;
    const presented = state.invitation.presented;
    const failed = () =>
      mine === generation &&
      snapshot.state.name === 'inviting' &&
      dispatch({ type: 'directFailed' });
    const [address] = await keptAddresses();
    if (mine !== generation) return;
    if (!address) {
      failed();
      return;
    }
    const made = new env.RTCPeerConnection(directPeerConfiguration(certificate));
    peer = made;
    attachChannel(made, mine);
    later(DIRECT_LIMIT_MS, () => {
      if (peer === made && snapshot.state.name === 'inviting') failed();
    });
    try {
      const local = await made.createOffer();
      await made.setLocalDescription(local);
      const credentials = await pairingCredentials(invitation.secret, browserFingerprint);
      const sdp = directDescription(
        credentials,
        presented,
        address.address,
        address.port,
        offerMid(local.sdp ?? '')
      );
      if (peer === made) await made.setRemoteDescription({ type: 'answer', sdp });
    } catch {
      if (peer === made) failed();
    }
  }

  /** The phone takes no trickled candidates, so the offer waits for all of them. */
  function gathered(connection: RTCPeerConnection) {
    return new Promise<void>((resolve) => {
      const done = () => resolve();
      if (connection.iceGatheringState === 'complete') {
        done();
      } else {
        connection.addEventListener('icegatheringstatechange', () => {
          if (connection.iceGatheringState === 'complete') done();
        });
        env.setTimeout(done, GATHER_LIMIT_MS);
      }
    });
  }

  /**
   * Prove the secret over the phone certificate the handshake showed, and check
   * the phone's proof. Paired at the kept address, the handshake showed the
   * certificate the invitation gave the phone, so the phone names its own in
   * the answer and proves over that one, which the link is then kept under.
   */
  async function prove() {
    const { state } = snapshot;
    if (state.name !== 'proving' || !secret || !client) return;
    const shown = state.phone;
    const mine = proof(secret, 'browser', browserFingerprint, shown);
    try {
      const previous = (await env.keys.read<LostLink>(LOST_LINK))?.previous;
      const reply = (await client.askPairing('pair.prove', {
        proof: await mine,
        name: browserName(env.userAgent),
        // The certificate of the link this browser lost, so the phone renews it.
        ...(previous ? { previous } : {}),
      })) as { phoneProof?: string; phone?: unknown };
      const named = typeof reply.phone === 'string' ? spelledFingerprint(reply.phone) : null;
      const phone = state.invitation.presented ? named : shown;
      const ok =
        phone !== null &&
        typeof reply.phoneProof === 'string' &&
        proofsMatch(reply.phoneProof, await proof(secret, 'phone', browserFingerprint, phone));
      dispatch(
        ok && phone !== null ? { type: 'proved', ok, phone } : { type: 'proved', ok: false }
      );
    } catch {
      dispatch({ type: 'proved', ok: false });
    }
  }

  /** A fingerprint as `sha-256 AB:…`, in the spelling pins are kept in, or null when it is not one. */
  function spelledFingerprint(text: string): string | null {
    const [algorithm, value] = text.trim().split(/\s+/);
    return algorithm && value ? normaliseFingerprint(algorithm, value) : null;
  }

  /** The first thing asked on an open channel: what the phone speaks. */
  async function hello() {
    const mine = generation;
    try {
      // Whether this browser keeps a copy of the library: true while the sealed copy is open.
      const keepsCopy = (await copy) !== null;
      const answer = await client?.ask('link.hello', {
        protocol: PAGE_PROTOCOL,
        minProtocol: PAGE_MIN_PROTOCOL,
        page: PAGE_NAME,
        // The phone shows this as what the page says it is, never as verified.
        client: {
          kind: 'browser',
          userAgent: navigator.userAgent,
          tool: null,
          toolVersion: null,
          keepsCopy,
        },
      });
      if (answer && mine === generation) {
        // The address is kept on every connection, so the next start can try it first.
        if (answer.direct) await keepAddress(answer.direct);
        dispatch({
          type: 'hello',
          protocol: answer.protocol,
          // A phone on a build before ranges names none, and its one version is the whole of it.
          minProtocol: answer.minProtocol,
          maxProtocol: answer.maxProtocol,
          methods: answer.methods,
          device: answer.device,
        });
      }
    } catch (error) {
      if (mine !== generation) return;
      // A phone that refuses the page's version names its own range, which the
      // page acts on as it would a hello.
      if (error instanceof VersionRefused) dispatch(refusedHello(error));
      else dispatch({ type: 'drop' });
    }
  }

  /**
   * Go to the kept build of the page that speaks a phone's version, when there
   * is one. A list that cannot be read, or holds none, leaves the update notice.
   */
  async function redirect(protocol: number) {
    const mine = generation;
    try {
      const path = olderPage(await env.builds(), protocol, PAGE_PROTOCOL);
      if (path !== null && mine === generation) env.navigate(path);
    } catch {
      // The notice already on screen stands.
    }
  }

  /**
   * The phone's library changed. Where this tab syncs the copy from the
   * phone's feed, the sync asks what moved and the reads the copy never keeps
   * are read again; otherwise every read held is, a watched one in place.
   */
  function refresh() {
    if (snapshot.state.name !== 'connected') return;
    const open = current;
    if (sync?.active() && open !== null) {
      queries.invalidate((method) => !open.keeps(method));
      sync.changed();
    } else {
      queries.changed();
    }
    change({ libraryChanges: snapshot.libraryChanges + 1 });
  }

  function hangUp() {
    generation++;
    for (const timer of timers) env.clearTimeout(timer);
    timers = [];
    client?.hangUp();
    channel?.close();
    closeCandidates();
    peer?.close();
    stopHeartbeat();
    socket?.close();
    client = null;
    channel = null;
    peer = null;
    socket = null;
    queries.disconnected();
  }

  /** Forget every fetched row, release the page's hold and clear the pairing line. */
  function signOut() {
    queries.reset();
    change({ code: null, libraryChanges: 0, missingMethod: null, held: false });
  }

  // The methods below call this rather than `this.subscribe`, since a page hands them on unbound.
  function subscribe(listener: () => void) {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  }

  return {
    subscribe,
    get: () => snapshot,
    dispatch,
    async start() {
      // A retry clears the failure, which comes back only if the start fails again.
      change({ failed: false });
      try {
        certificate = await keptCertificate();
        browserFingerprint = await fingerprintOf(certificate);
        let phone = (await env.keys.read<string>('phone')) ?? null;
        // A pairing kept without its secret has no room to meet in, so it pairs
        // afresh, renewing the link its certificate is still pinned by.
        if (phone && !(await env.keys.read('roomSecret'))) {
          await env.keys.write(LOST_LINK, { previous: browserFingerprint } satisfies LostLink);
          await env.keys.drop('phone');
          phone = null;
        }
        if (phone && (await lapsed())) {
          await eraseCopy();
          change({ started: true });
          dispatch({ type: 'lapsed' });
          return;
        }
        keeping = (await env.keys.read<boolean>(KEEP_COPY)) !== false;
        holdCopy(phone ? await env.keys.read<Uint8Array>('roomSecret') : null);
        const lost = phone === null && (await env.keys.read(LOST_LINK)) !== undefined;
        directKept = await directMode();
        const direct = phone ? directKept : undefined;
        change({ started: true });
        dispatch({ type: 'start', phone, lost, ...(direct ? { direct } : {}) });
      } catch {
        holdCopy(null);
        change({ failed: true, started: true });
      }
    },
    unlink(alsoPhone) {
      const asking =
        alsoPhone === true && snapshot.state.name === 'connected' && client !== null
          ? askUnlink(client)
          : Promise.resolve();
      void asking.then(() => dispatch({ type: 'forget' }));
    },
    async keepsCopy() {
      return (await env.keys.read<boolean>(KEEP_COPY)) !== false;
    },
    async setKeepsCopy(on) {
      await env.keys.write(KEEP_COPY, on);
      keeping = on;
      if (!on) {
        await eraseCopy();
        return;
      }
      const kept = await env.keys.read<Uint8Array>('roomSecret');
      if (kept && (await env.keys.read('phone'))) holdCopy(kept);
    },
    async linkSettings() {
      return {
        direct: (await env.keys.read<boolean>(DIRECT)) !== false,
        directOnly: (await env.keys.read<boolean>(DIRECT_ONLY)) === true,
        address: (await keptAddresses())[0] ?? null,
      };
    },
    async setLinkSettings({ direct, directOnly, address }) {
      const typed = address.trim();
      const parsed = typed === '' ? null : parsePhoneAddress(typed);
      if (typed !== '' && !parsed) return 'badAddress';
      await env.keys.write(DIRECT, direct);
      await env.keys.write(DIRECT_ONLY, direct && directOnly);
      if (parsed) await keepAddress(parsed);
      await linkChanged();
      return 'saved';
    },
    keptAddresses,
    async forgetAddress(address) {
      await env.keys.write(
        PHONE_ADDRESSES,
        (await keptAddresses()).filter((kept) => !sameAddress(kept, address))
      );
      await linkChanged();
    },
    wakePhone: () => wake('press'),
    retry: () =>
      void directMode().then((direct) =>
        dispatch({ type: 'retry', ...(direct ? { direct } : {}) })
      ),
    async connectionFacts() {
      if (!peer || snapshot.state.name !== 'connected') return null;
      try {
        const report = await peer.getStats();
        return factsOf([...report.values()] as StatRow[]);
      } catch {
        return null;
      }
    },
    queries,
    sync: {
      get: () => sync?.get() ?? syncIdle,
      subscribe(listener) {
        syncListeners.add(listener);
        return () => void syncListeners.delete(listener);
      },
    },
    stopImport() {
      stopCurrentImport?.();
    },
    confirmImport() {
      confirmCurrentImport?.();
    },
    async importArchive(file) {
      let cancelled = false;
      /** The id `import.begin` answered, once it has. */
      let importId: number | null = null;
      /** Whether the archive was committed, so a retry follows it rather than sending again. */
      let committed = false;
      /** The athlete's answer to the preview, kept across a dropped link. */
      let decision: boolean | null = null;
      let decide: ((confirm: boolean) => void) | null = null;
      const control = new AbortController();
      const asked = () => client;
      // Before the athlete confirms, a stop discards the import on the phone; after, it stops the
      // job, which keeps what it stored.
      const discard = () => {
        if (importId === null) return;
        void asked()
          ?.ask('import.cancel', { importId })
          .catch(() => undefined);
      };
      stopCurrentImport = () => {
        cancelled = true;
        control.abort();
        if (decision === true) {
          void asked()
            ?.ask('import.stop', {} as never)
            .catch(() => undefined);
        } else {
          discard();
        }
        decide?.(false);
      };
      confirmCurrentImport = () => decide?.(true);
      // An update is a new state of the transfer: the phone is away only when the update says so.
      const show = (next: Partial<Upload>) =>
        change({
          upload: {
            name: file.name,
            size: file.size,
            done: 0,
            phase: 'hashing',
            preview: null,
            job: null,
            error: null,
            ...snapshot.upload,
            away: false,
            ...next,
          },
        });
      change({ upload: null });
      show({ phase: 'hashing' });
      try {
        const sha256 = await hashBlob(file, (done) => show({ done }));
        if (cancelled) {
          show({ phase: 'cancelled' });
          return;
        }
        const connected = () =>
          new Promise<void>((resolve) => {
            if (snapshot.state.name === 'connected') {
              resolve();
              return;
            }
            const stop = subscribe(() => {
              if (snapshot.state.name !== 'connected') return;
              stop();
              resolve();
            });
          });
        for (;;) {
          await connected();
          if (cancelled) {
            show({ phase: 'cancelled' });
            return;
          }
          const mine = generation;
          const sending = channel;
          const asking = client;
          if (!sending || !asking) {
            await new Promise((resolve) => setTimeout(resolve, STATUS_POLL_MS));
            continue;
          }
          const stop = new AbortController();
          const watch = subscribe(() => {
            if (mine !== generation || snapshot.state.name !== 'connected') stop.abort();
          });
          const onStop = () => stop.abort();
          control.signal.addEventListener('abort', onStop);
          try {
            if (!committed) {
              // An archive is sent whole and read on the phone; a loose file the phone
              // already holds is not sent.
              if (!file.name.toLowerCase().endsWith('.zip')) {
                const held = await heldDigests([sha256], (method, params) =>
                  asking.ask(method as keyof Methods, params as never)
                );
                if (held.has(sha256)) {
                  show({ phase: 'finished', job: alreadyHeldJob });
                  return;
                }
              }
              show({ phase: 'sending', done: 0 });
              await sendArchive({
                file,
                sha256,
                ask: (method, params) => asking.ask(method as keyof Methods, params as never),
                channel: {
                  get bufferedAmount() {
                    return sending.bufferedAmount;
                  },
                  get bufferedAmountLowThreshold() {
                    return sending.bufferedAmountLowThreshold;
                  },
                  set bufferedAmountLowThreshold(value: number) {
                    sending.bufferedAmountLowThreshold = value;
                  },
                  send: (data) => sending.send(data),
                  onBufferedAmountLow: (listener) =>
                    sending.addEventListener('bufferedamountlow', listener, { once: true }),
                },
                onProgress: (done) => show({ done }),
                onBegun: (begun) => {
                  importId = begun;
                  if (cancelled) discard();
                },
                signal: stop.signal,
              });
              if (cancelled || importId === null) {
                show({ phase: 'cancelled' });
                return;
              }
              await asking.ask('import.commit', { importId });
              committed = true;
            }
            if (importId === null) throw new Error('the phone gave the import no id');
            const id = importId;
            // Ask after this import until it leaves the states the phone works through on its own.
            const settled = async (passing: readonly string[], drawn: boolean) => {
              for (;;) {
                const job = await asking.ask('import.status', { importId: id });
                if (drawn) show({ job });
                if (!passing.includes(job.state)) return job;
                await new Promise((resolve) => setTimeout(resolve, STATUS_POLL_MS));
              }
            };
            if (decision === null) {
              show({ phase: 'scanning' });
              const scanned = await settled(['receiving', 'scanning'], false);
              if (scanned.state !== 'scanned') {
                show({ phase: cancelled ? 'cancelled' : importEndPhase(scanned), job: scanned });
                return;
              }
              const { preview } = await asking.ask('import.preview', {
                importId: id,
                kind: 'new',
                offset: 0,
                limit: 0,
              });
              // The answer is awaited from before the preview is drawn, so a confirm made the
              // moment it shows is not lost.
              let answer: (confirm: boolean) => void = () => undefined;
              const answered = new Promise<boolean>((resolve) => {
                answer = resolve;
              });
              decide = answer;
              show({ phase: 'previewed', preview });
              if (cancelled) answer(false);
              decision = await answered;
              decide = null;
            }
            if (!decision) {
              show({ phase: 'cancelled' });
              return;
            }
            const before = await asking.ask('import.status', { importId: id });
            if (before.state === 'scanned') await asking.ask('import.confirm', { importId: id });
            show({ phase: 'importing' });
            const job = await settled(['scanned', 'running'], true);
            show({ phase: importEndPhase(job), job });
            return;
          } catch (error) {
            if (cancelled) {
              show({ phase: 'cancelled' });
              return;
            }
            if (
              snapshot.state.name === 'connected' &&
              mine === generation &&
              !stop.signal.aborted
            ) {
              // The phone is away, so the import goes on from the step it stopped at: the bytes
              // from the offset the phone holds, or the confirm once the phone is back in front.
              if (phoneAway(error)) {
                show({ phase: 'waiting', away: true });
                await new Promise((resolve) => setTimeout(resolve, STATUS_POLL_MS));
                continue;
              }
              const text = writeNotice(error);
              if (text !== undefined) change({ writeNotice: text });
              show({
                phase: 'failed',
                error: error instanceof Error ? error.message : String(error),
              });
              throw error;
            }
            show({ phase: 'waiting' });
          } finally {
            watch();
            control.signal.removeEventListener('abort', onStop);
          }
        }
      } finally {
        stopCurrentImport = null;
        confirmCurrentImport = null;
      }
    },
    async exportLibrary(options, sink) {
      const state: PullState = { exportId: null, sha256: null, bytes: 0, written: 0 };
      let latest: LibraryExport = {
        phase: 'building',
        rides: 0,
        ridesDone: 0,
        written: 0,
        bytes: 0,
        unreadableOriginals: [],
        error: null,
      };
      const show = (next: Partial<LibraryExport>) => {
        latest = { ...latest, away: false, ...next };
        change({ libraryExport: latest });
      };
      show({});
      for (;;) {
        await new Promise<void>((resolve) => {
          if (snapshot.state.name === 'connected') {
            resolve();
            return;
          }
          const stop = subscribe(() => {
            if (snapshot.state.name !== 'connected') return;
            stop();
            resolve();
          });
        });
        const mine = generation;
        const asking = client;
        if (!asking) {
          await new Promise((resolve) => setTimeout(resolve, STATUS_POLL_MS));
          continue;
        }
        const stop = new AbortController();
        const watch = subscribe(() => {
          if (mine !== generation || snapshot.state.name !== 'connected') stop.abort();
        });
        try {
          await pullArchive({
            ask: (method, params) => asking.ask(method as keyof Methods, params as never),
            sink,
            state,
            options,
            signal: stop.signal,
            onProgress: (progress) =>
              show({
                phase: progress.building ? 'building' : 'reading',
                rides: progress.rides,
                ridesDone: progress.ridesDone,
                written: progress.written,
                bytes: progress.bytes,
                unreadableOriginals: progress.unreadableOriginals,
              }),
          });
          show({ phase: 'finished' });
          return;
        } catch (error) {
          if (snapshot.state.name === 'connected' && mine === generation && !stop.signal.aborted) {
            // The phone is away: the saved bytes stay in the sink and the pull goes on from them.
            if (phoneAway(error)) {
              show({ phase: 'waiting', away: true });
              await new Promise((resolve) => setTimeout(resolve, STATUS_POLL_MS));
              continue;
            }
            await sink.abort().catch(() => undefined);
            show({
              phase: 'failed',
              error: error instanceof Error ? error.message : String(error),
            });
            return;
          }
          show({ phase: 'waiting' });
        } finally {
          watch();
        }
      }
    },
  };
}

/** What the phone lists this browser as. */
function browserName(agent: string) {
  const browser = /Firefox\//.test(agent)
    ? 'Firefox'
    : /Edg\//.test(agent)
      ? 'Edge'
      : /Chrome\//.test(agent)
        ? 'Chrome'
        : /Safari\//.test(agent)
          ? 'Safari'
          : 'Browser';
  const system = /Windows/.test(agent)
    ? 'Windows'
    : /Mac OS X/.test(agent)
      ? 'macOS'
      : /Linux/.test(agent)
        ? 'Linux'
        : '';
  return system ? `${browser} on ${system}` : browser;
}
