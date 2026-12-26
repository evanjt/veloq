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
import type { RecentStore } from './recents';
import { forgetAthlete } from './storage';
import type { Recent } from './palette';
import { browserEnvironment as loaderEnvironment, reloadForNewerPhone } from './loader';
import {
  ADDRESS_REDIAL_MS,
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
  utcDay,
  directDescription,
  directPeerConfiguration,
  linkHost,
  NAME_PORTS,
  pairingHost,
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
  openSetup,
  sealSetup,
  setupKey,
  type SeenSetup,
  redialsAddress,
  SAME,
  step,
  VersionRefused,
  withoutHiddenCandidates,
  wireOf,
  type Build,
  type DirectCredentials,
  type DirectMode,
  type PhoneAddress,
  type Effect,
  type Event,
  type State,
} from './link';
import { writeNotice } from './notices';
import { QueryClient } from './query';
import { invitationEndpoints, relayOrigin, roomsUrl, stunServer } from './relay';
import type { Sync, SyncView } from './sync';
import type { Waker, Woken } from './wake';
import type { Methods } from './schema';
import { exportLibrary, type ArchiveSink, type ExportOptions } from './exportArchive';
import { importArchive, STATUS_POLL_MS, type ImportHost, type TransferHost } from './upload';
import { watchHeartbeat, type HeartbeatWatcher } from '../../src/shared/link/relayHeartbeat';
import type { UnreadableOriginal } from '../../src/features/settings/lib/unreadableOriginals';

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
  /** The browser storage that holds something of the athlete's outside the copy. */
  athlete?: { forget: () => void };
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
  /**
   * Tells the other tabs of this browser that the link was forgotten or the copy switched, and
   * hears them. Absent, the tab is the only one.
   */
  tabs?: {
    post: (note: TabNote) => void;
    listen: (heard: (note: TabNote) => void) => void;
  };
  /** Loads the module that wakes the phone, when a wake is first due; absent, the page never asks. */
  wake?: () => Promise<typeof import('./wake')>;
  /** Whether the tab is on view, and a call each time that changes. Absent, the tab is always on view. */
  tab?: {
    visible: () => boolean;
    onChange: (listener: () => void) => void;
  };
}

/**
 * How long a tab stays hidden before it leaves the relay room. A browser also reports a
 * fully covered window as hidden, so this is several minutes rather than one.
 */
export const HIDDEN_LEAVE_MS = 3 * 60 * 1000;

/**
 * How long a page waits for a phone, on view or not, before it rests: a tab left open for hours
 * would otherwise rejoin a room every ten minutes and mint a code every two.
 */
export const IDLE_REST_MS = 10 * 60 * 1000;

/** The states in which no phone has answered, so a long enough stay rests the page. */
const IDLE_STATES = new Set<State['name']>(['unpaired', 'inviting', 'waiting']);

/** What one tab tells the others: the link is gone, or the copy was turned off or on. */
export type TabNote = 'forgotten' | 'copyOff' | 'copyOn';

const TAB_CHANNEL = 'connect-tabs';

/** The modules loaded once a pairing needs them. */
export type Deferred = {
  copy: () => Promise<typeof import('./copy')>;
  sync: () => Promise<typeof import('./sync')>;
};

let tabChannel: BroadcastChannel | undefined;
function channel() {
  tabChannel ??= new BroadcastChannel(TAB_CHANNEL);
  return tabChannel;
}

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
    athlete: { forget: () => forgetAthlete() },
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
    tab: {
      visible: () => document.visibilityState === 'visible',
      onChange: (listener) => document.addEventListener('visibilitychange', listener),
    },
    ...(typeof BroadcastChannel !== 'undefined'
      ? {
          tabs: {
            post: (note: TabNote) => channel().postMessage(note),
            listen: (heard: (note: TabNote) => void) => {
              channel().onmessage = (event: MessageEvent) => heard(event.data as TabNote);
            },
          },
        }
      : {}),
    // Where the browser has no lock manager each tab syncs on its own, as a single tab does.
    ...(typeof navigator !== 'undefined' && navigator.locks
      ? {
          lock: (name: string, hold: () => Promise<void>) =>
            void navigator.locks.request(name, hold),
        }
      : {}),
  };
}

/** What the phone's scan of a sent archive found, as `import.summary` answers it. */
export type ImportSummary = NonNullable<Methods['import.summary']['result']['summary']>;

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
  summary?: ImportSummary | null;
  /** The import the phone holds this upload as, once it has begun one. */
  importId?: number;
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
   * Whether a page is drawn while the link tries again. Set once the link has
   * connected, or once the start opens a copy a pass has filled, which is read
   * while the phone is away; kept through a drop and a retry, and cleared when
   * the athlete is pairing again.
   */
  held: boolean;
  /**
   * Whether the session has read what this browser kept, so it knows if a phone is paired. Until
   * then the state is `unpaired` only because nothing has been read, and no pairing page is drawn.
   */
  started: boolean;
  /** The wake the page last asked for in this wait and whether the phone has answered it; null when none. */
  woken: Woken | null;
  /**
   * The page has stopped rejoining and minting codes because no phone answered for a while. It
   * carries on when the athlete asks, the tab is shown again or the phone is woken.
   */
  resting: boolean;
};

function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, at) => byte === b[at]);
}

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
  /**
   * The palette's recent items. They are sealed in the copy, kept only while it is, and erased with it.
   */
  recents: RecentStore;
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
  /** End a rest: join the room or mint the code the page held back. Does nothing when not resting. */
  resume: () => void;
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

/**
 * What a page keeps while the athlete links it for one sitting: writes land in
 * memory and reads see them, so the page works as a linked one while the
 * browser's own store holds nothing about the link. Until a sitting begins it
 * passes every call to the store.
 */
function sittingKeys(store: Keys) {
  const held = new Map<string, unknown>();
  let sitting = false;
  const keys: Keys = {
    read: async <T>(key: string) =>
      sitting && held.has(key) ? (held.get(key) as T | undefined) : store.read<T>(key),
    write: async (key, value) => {
      if (!sitting) return store.write(key, value);
      held.set(key, value);
      return undefined;
    },
    drop: async (key) => {
      held.delete(key);
      return store.drop(key);
    },
  };
  return {
    keys,
    /** Begin the sitting, carrying `entries` in memory only. */
    begin(entries: Record<string, unknown>) {
      sitting = true;
      for (const [key, value] of Object.entries(entries)) held.set(key, value);
    },
    /** Whether a sitting is on. */
    active: () => sitting,
    /** End the sitting: what it held is gone and later writes reach the store again. */
    end() {
      sitting = false;
      held.clear();
    },
  };
}

export function createSession(env: Environment): Session {
  const { keys, begin: beginSitting, end: endSitting, active: sittingOn } = sittingKeys(env.keys);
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
    resting: false,
  };
  const listeners = new Set<() => void>();
  /** Bumped on every hang-up, so a callback from an old connection does nothing. */
  let generation = 0;
  /** Counts the pairings ended, which a transfer reads to know its phone has gone. */
  let pairing = 0;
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
  /**
   * Set when the page signed itself out on a farewell: the copy is then not drawn as
   * the page until the phone connects again or the athlete asks for a try.
   */
  let signedOut = false;
  /** The pairing secret the copy now open, or opening, is sealed under; null when none. */
  let heldKept: Uint8Array | null = null;
  /** Whether the open copy has a kept place, so a page can be drawn from it before any phone. */
  let copyReadable = false;
  let copyRead: (opened: Promise<Copy | null>) => void = () => {};
  copy = new Promise((resolve) => {
    copyRead = resolve;
  });
  /** Open the copy under `kept`, the pairing secret, or close it when there is none. */
  function holdCopy(kept: Uint8Array | null | undefined) {
    const next = kept && keeping ? kept : null;
    // A copy closing or another opening leaves nothing of the old one to show or sync from.
    const replaced =
      (next === null) !== (heldKept === null) ||
      (next !== null && heldKept !== null && !equalBytes(next, heldKept));
    heldKept = next;
    if (replaced) {
      syncIdle = { ...syncIdle, asOf: null, bytes: null };
      sync?.reset();
      showSync();
    }
    const opened =
      kept && keeping
        ? env.deferred
            .copy()
            .then(({ openCopy }) => openCopy(env.copy, kept, env.now))
            .catch(() => null)
        : Promise.resolve(null);
    copy = opened;
    current = null;
    copyReadable = false;
    void opened.then(async (open) => {
      if (copy !== opened) return;
      current = open;
      // A reload shows the held copy's time and size before any pass has run.
      const [place, bytes] = open
        ? await Promise.all([open.place().catch(() => undefined), open.size().catch(() => null)])
        : [undefined, null];
      if (copy !== opened) return;
      copyReadable = (place?.asOf ?? null) !== null;
      if (copyReadable && !signedOut && !snapshot.held && !PAIRING.has(snapshot.state.name)) {
        change({ held: true });
      }
      if (sync) {
        if (open && replaced && snapshot.state.name === 'connected') sync.connected();
        return;
      }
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
    env.athlete?.forget();
    holdCopy(null);
    await open?.erase().catch(() => undefined);
    try {
      await eraseStore(env.copy);
    } catch {
      await eraseStore(env.copy).catch(() => undefined);
    }
  }
  /** Set while a note from another tab is being acted on, so the act is not told back. */
  let hearing = false;
  function tell(note: TabNote) {
    if (!hearing) env.tabs?.post(note);
  }
  env.tabs?.listen((note) => {
    hearing = true;
    try {
      if (note === 'forgotten') dispatch({ type: 'forget' });
      else if (note === 'copyOff') {
        keeping = false;
        void eraseCopy();
      } else {
        keeping = true;
        void keys.read<Uint8Array>('roomSecret').then(async (kept) => {
          if (kept && (await keys.read('phone'))) holdCopy(kept);
        });
      }
    } finally {
      hearing = false;
    }
  });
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
      away: () => snapshot.state.name === 'waiting',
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
  /** Counts the dials, so a dial that was replaced or closed never reports a failure. */
  let dialRun = 0;
  let channel: RTCDataChannel | null = null;
  let client: Client | null = null;
  let timers: unknown[] = [];
  let waitTimer: unknown = null;
  /** A press of Notify phone found the page outside its room: the wake goes out when the room opens. */
  let pressOnOpen = false;
  let certificate: RTCCertificate;
  let browserFingerprint = '';
  let secret: Uint8Array<ArrayBuffer> | null = null;
  /** The key the phone's answer to the offer last sent is sealed under, none when that offer went plain. */
  let answerKey: Uint8Array<ArrayBuffer> | null = null;
  /** The random values of the sealed answers opened, so a copied one is refused. */
  const answersSeen: SeenSetup = new Map();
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
          { ...env, keys },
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
    if (event.type === 'start') {
      watchWait('unpaired');
      watchIdle('unpaired');
    }
    const result = step(snapshot.state, event);
    const wasConnected = snapshot.state.name === 'connected';
    // The state is connected before the hello answers, so a sync started then finds no feed to ask.
    const wasListed = snapshot.state.name === 'connected' && snapshot.state.methods !== null;
    const wasWaiting = snapshot.state.name === 'waiting';
    const wasDisconnected =
      snapshot.state.name === 'waiting' && snapshot.state.reason === 'disconnected';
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
    if (
      result.state.name === 'connected' ||
      PAIRING.has(result.state.name) ||
      event.type === 'start' ||
      (event.type === 'retry' && wasDisconnected)
    ) {
      signedOut = false;
    }
    const nextHeld =
      result.state.name === 'connected' ||
      (!signedOut && (held || copyReadable) && !PAIRING.has(result.state.name));
    // A pairing that went on through the relay room stops dialling the listener.
    if (snapshot.state.name === 'inviting' && result.state.name !== 'inviting') {
      closeCandidates(peer ?? undefined);
    }
    if (result.state.name !== 'waiting') pressOnOpen = false;
    change({ state: result.state, connectedSince: since, held: nextHeld });
    // With the phone out of the room, a read the copy does not hold says it needs the phone.
    if (result.state.name === 'waiting' && !wasWaiting) queries.away();
    watchWait(snapshot.state.name);
    watchIdle(snapshot.state.name);
    showResting();
    // Reads asked while the phone's methods were unknown go out now.
    if (result.state.name === 'connected') queries.connected();
    if (result.state.name === 'connected' && !wasConnected) {
      if (sync) sync.connected();
      else void loadSync();
    } else if (result.state.name === 'connected' && wasConnected && !wasListed) {
      // The hello has named the phone's version and methods: the feed can be asked now.
      if (result.state.methods !== null) sync?.connected();
    } else if (result.state.name !== 'connected' && wasConnected) sync?.disconnected();
    if (result.state.name !== 'waiting') {
      redialing = false;
      peerDuringRedial = false;
    }
    for (const effect of result.effects) void run(effect);
    if (redialsAddress(result.state) && !redialArmed && !redialing) armRedial();
  }

  /** A dial of the kept address made while the page waits in the room is in flight. */
  let redialing = false;
  /** The phone joined the room during that dial: it is answered when the dial ends. */
  let peerDuringRedial = false;
  let redialArmed = false;
  let redialToken = 0;

  /** Dial the kept address again after a wait, while the page stays in the room. */
  function armRedial() {
    redialArmed = true;
    later(ADDRESS_REDIAL_MS, async () => {
      redialArmed = false;
      if (!redialsAddress(snapshot.state)) return;
      if (resting || env.tab?.visible() === false) {
        armRedial();
        return;
      }
      await redialAddress();
    });
  }

  async function redialAddress() {
    const state = snapshot.state;
    if (state.name !== 'waiting') return;
    const token = ++redialToken;
    const mine = generation;
    redialing = true;
    closeCandidates();
    peer?.close();
    const ended = () => {
      if (token !== redialToken || mine !== generation || !redialing) return;
      redialing = false;
      closeCandidates();
      peer?.close();
      peer = null;
      if (peerDuringRedial) {
        peerDuringRedial = false;
        dispatch({ type: 'peer' });
      } else if (redialsAddress(snapshot.state)) armRedial();
    };
    await dialKept(state.phone, mine, ended, () => {
      redialing = false;
      peerDuringRedial = false;
    });
  }

  async function run(effect: Effect) {
    switch (effect.do) {
      case 'invite':
        await invite();
        break;
      case 'joinLinked':
        await joinKept(effect.phone);
        break;
      case 'offerDirect':
        await offerDirect();
        break;
      case 'offerPairing':
        await offerPairing();
        break;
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
        if (effect.once) {
          // The link is held for this visit only: nothing is written to the
          // browser, and the certificate it was made under goes, so the next
          // visit makes a new one.
          keeping = false;
          await keys.drop('certificate');
          await keys.drop(LOST_LINK);
          beginSitting({ roomSecret: secret, phone: effect.phone });
          holdCopy(null);
          break;
        }
        // Set the copy before the first await, so the hello that starts with
        // this effect waits on the copy being opened.
        holdCopy(secret);
        if (secret) await keys.write('roomSecret', secret);
        await keys.write('phone', effect.phone);
        await renewLink();
        await keys.drop(LOST_LINK);
        break;
      case 'forget':
        tell('forgotten');
        endTransfers();
        change({ upload: null, libraryExport: null });
        // The switches are dropped below, so the next code is made under their defaults.
        directKept = 'first';
        await eraseCopy();
        await keys.drop('phone');
        await keys.drop('roomSecret');
        await keys.drop(RENEWED_AT);
        await keys.drop(LOST_LINK);
        await keys.drop(DIRECT);
        await keys.drop(DIRECT_ONLY);
        await keys.drop(PHONE_ADDRESSES);
        await keys.drop(LEGACY_PHONE_ADDRESS);
        // A pairing made later in this tab is an ordinary one.
        endSitting();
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
      case 'rejoin': {
        const rejoin = async () => {
          const { state } = snapshot;
          if (state.name !== 'inviting' || state.relayed) return;
          if (state.invitation.room !== effect.room) return;
          if (resting) owed = true;
          else await join(effect.room);
        };
        if (effect.delay === 0) await rejoin();
        else later(effect.delay, rejoin);
        break;
      }
      case 'retry':
        later(effect.delay, async () => {
          if (resting) owed = true;
          else await retryKept();
        });
        break;
    }
  }

  /** Try the phone again from the waiting state: the kept address when one is set, else its room. */
  async function retryKept() {
    const { state } = snapshot;
    if (state.name !== 'waiting') return;
    if (await lapsed()) {
      dispatch({ type: 'lapsed' });
      return;
    }
    const direct = await directMode();
    if (direct) dispatch({ type: 'tryDirect', direct });
    else await joinKept(state.phone);
  }

  /**
   * A tab hidden for `HIDDEN_LEAVE_MS` is resting: it leaves the relay room and joins none, mints
   * no code, until it is shown. A room costs the relay a join and an alarm on every ten minutes
   * of waiting, which a tab nobody looks at has no use for.
   */
  let resting = false;
  /** A join, retry or code was held back while resting and is due when the tab is shown. */
  let owed = false;
  let hiddenTimer: unknown = null;

  function rest() {
    hiddenTimer = null;
    resting = true;
    const { state } = snapshot;
    const idle =
      (state.name === 'inviting' && !state.invitation.presented) || state.name === 'waiting';
    if (idle && socket) {
      stopHeartbeat();
      const left = socket;
      socket = null;
      left.close();
      owed = true;
    }
    // A waiting page between two tries has no socket, and its next try is held back too.
    // A page the athlete disconnected waits for a press and has no try held back.
    const disconnected = state.name === 'waiting' && state.reason === 'disconnected';
    if (IDLE_STATES.has(state.name) && !disconnected) owed = true;
    showResting();
  }

  /** What the page says of a rest: only a page with no phone is resting, whatever the tab did. */
  function showResting() {
    const shown = resting && IDLE_STATES.has(snapshot.state.name);
    if (shown !== snapshot.resting) change({ resting: shown });
  }

  /** One timer for the whole wait for a phone: a retry or a new code in between does not restart it. */
  let idleTimer: unknown = null;
  function watchIdle(name: State['name']) {
    if (IDLE_STATES.has(name)) {
      if (idleTimer !== null || resting) return;
      idleTimer = env.setTimeout(() => {
        idleTimer = null;
        rest();
      }, IDLE_REST_MS);
    } else if (idleTimer !== null) {
      env.clearTimeout(idleTimer);
      idleTimer = null;
    }
  }

  /** The athlete, a shown tab or a wake ends the rest. */
  function resume() {
    if (!resting) return;
    if (hiddenTimer !== null) env.clearTimeout(hiddenTimer);
    hiddenTimer = null;
    void wakeFromRest();
  }

  async function wakeFromRest() {
    resting = false;
    showResting();
    watchIdle(snapshot.state.name);
    if (!owed) return;
    owed = false;
    const { state } = snapshot;
    if (state.name === 'inviting' && !state.invitation.presented) await join(state.invitation.room);
    else if (state.name === 'waiting') await retryKept();
    else if (state.name === 'unpaired') await invite();
  }

  env.tab?.onChange(() => {
    if (env.tab?.visible()) {
      if (hiddenTimer !== null) env.clearTimeout(hiddenTimer);
      hiddenTimer = null;
      if (resting) void wakeFromRest();
    } else if (hiddenTimer === null && !resting) {
      hiddenTimer = env.setTimeout(rest, HIDDEN_LEAVE_MS);
    }
  });

  /** Note that the link is in use: its life runs from now. */
  async function renewLink() {
    await keys.write(RENEWED_AT, Math.floor(env.now() / 1000));
  }

  /**
   * Whether the kept link has gone unused for its lifetime. A link kept before
   * its renewal was noted starts a full life now.
   */
  async function lapsed() {
    const renewedAt = await keys.read<number>(RENEWED_AT);
    if (renewedAt === undefined) {
      await renewLink();
      return false;
    }
    return linkLapsed(renewedAt, Math.floor(env.now() / 1000));
  }

  async function keptCertificate(): Promise<RTCCertificate> {
    const kept = await keys.read<RTCCertificate>('certificate');
    if (kept && kept.expires > env.now()) return kept;
    if (kept && (await keys.read('phone'))) {
      const previous = await fingerprintOf(kept).catch(() => null);
      await keys.write(LOST_LINK, { previous } satisfies LostLink);
    }
    const made = await env.generateCertificate();
    await keys.write('certificate', made);
    await keys.drop('phone');
    await keys.drop('roomSecret');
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
    const list = await keys.read<PhoneAddress[]>(PHONE_ADDRESSES);
    if (list) return list;
    const old = await keys.read<PhoneAddress>(LEGACY_PHONE_ADDRESS);
    if (!old) return [];
    await keys.write(PHONE_ADDRESSES, [old]);
    await keys.drop(LEGACY_PHONE_ADDRESS);
    return [old];
  }

  /** Put `address` first in the kept list, drop its repeat and keep the newest five. */
  async function keepAddress(address: PhoneAddress) {
    const rest = (await keptAddresses()).filter((kept) => !sameAddress(kept, address));
    await keys.write(PHONE_ADDRESSES, [address, ...rest].slice(0, KEPT_ADDRESSES));
  }

  /**
   * Recompute how the page tries the phone, and replace a code on screen made for the other
   * route.
   */
  async function linkChanged() {
    directKept = await directMode();
    const { state } = snapshot;
    if (
      state.name === 'inviting' &&
      (!!state.invitation.presented !== !!directKept ||
        !!state.invitation.onlyDirect !== (directKept === 'only'))
    ) {
      dispatch({ type: 'reinvite' });
    }
  }

  /**
   * How the page tries the phone now: by its private name and the kept
   * addresses, unless the athlete turned direct connection off.
   */
  async function directMode(): Promise<DirectMode | undefined> {
    if ((await keys.read<boolean>(DIRECT)) === false) return undefined;
    return (await keys.read<boolean>(DIRECT_ONLY)) ? 'only' : 'first';
  }

  /** Join the kept room; a link whose secret is gone has ended, so the page forgets it. */
  async function joinKept(phone: string) {
    let room: string;
    try {
      room = await linkedRoom(phone);
    } catch {
      dispatch({ type: 'forget' });
      return;
    }
    await join(room);
  }

  /** The room shared with a linked phone. With `debug`, the inputs go to this console only. */
  async function linkedRoom(phone: string) {
    const kept = await keys.read<Uint8Array<ArrayBuffer>>('roomSecret');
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
   * Show a new invitation. With direct connection on, the page dials the
   * phone's listener by the pairing's private name and every kept address:
   * the invitation carries the key of the certificate the phone presents
   * there, since the page cannot connect to one it does not know, and says
   * when the page never waits in the relay room. With it off, the page waits
   * for the phone in the relay room.
   */
  async function invite() {
    if (resting) {
      owed = true;
      return;
    }
    const mine = generation;
    const room = base64url(crypto.getRandomValues(new Uint8Array(16)));
    const made = crypto.getRandomValues(new Uint8Array(32));
    const presented = directKept ? await newPairingKey().catch(() => null) : null;
    if (mine !== generation) return;
    secret = made;
    const onlyDirect = directKept === 'only';
    const now = Math.floor(env.now() / 1000);
    const text = invitationText({
      room,
      secret: made,
      fp: browserFingerprint,
      now,
      ...(presented ? { dtls: presented.dtls, onlyDirect } : {}),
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
        ...(onlyDirect ? { onlyDirect } : {}),
      },
    });
    later(INVITATION_TTL_SECS * 1000, () => dispatch({ type: 'expired' }));
  }

  /** Stop the heartbeat of the relay socket, if one is running. */
  function stopHeartbeat() {
    heartbeat?.stop();
    heartbeat = null;
  }

  /**
   * The answer a relay message carries. An offer that went sealed is answered
   * sealed, and a plain answer to it is refused as not the phone's: the relay
   * could have made it. An offer that went plain is answered plain.
   */
  async function answerOf(
    message: { sealed?: unknown; sdp?: string },
    text: string
  ): Promise<{ type: 'answer'; sdp: string } | null> {
    if (!answerKey) return message.sealed === undefined ? (message as never) : null;
    try {
      const body = await openSetup(
        answerKey,
        'answer',
        text,
        Math.floor(env.now() / 1000),
        answersSeen
      );
      return JSON.parse(body) as { type: 'answer'; sdp: string };
    } catch {
      return null;
    }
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
      if (message.type === 'peer') {
        if (redialing) peerDuringRedial = true;
        else dispatch({ type: 'peer' });
      } else if (message.type === 'answer' && peer) {
        const answer = await answerOf(message, data);
        if (!answer) return;
        await peer.setRemoteDescription(answer);
        if (mine === generation)
          dispatch({ type: 'answered', fingerprint: answerFingerprint(answer.sdp) });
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
      if (pressOnOpen) {
        pressOnOpen = false;
        wake('press');
      }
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
    opened.onopen = () => mine === generation && peer === made && dispatch({ type: 'open' });
    // A connection given up for a channel that opened at the listener is not a drop.
    opened.onclose = () => mine === generation && peer === made && dispatch({ type: 'drop' });
    made.onconnectionstatechange = () => {
      if (mine !== generation || peer !== made || made.connectionState !== 'failed') return;
      // The phone's answer arrived, so the relay and the phone are fine and only the path failed.
      dispatch(made.remoteDescription ? { type: 'drop', cause: 'unreachable' } : { type: 'drop' });
    };
  }

  /** The phone a state is linked to, none while the page is still pairing. */
  function linkedPhone(state: State): string | null {
    return 'invitation' in state ? null : 'phone' in state ? state.phone : null;
  }

  async function offer() {
    closeCandidates();
    peer?.close();
    const mine = generation;
    const made = new env.RTCPeerConnection(peerConfiguration(certificate, stunServer()));
    peer = made;
    attachChannel(made, mine);

    await made.setLocalDescription(await made.createOffer());
    await gathered(made);
    if (mine !== generation || !made.localDescription) return;
    const plain = JSON.stringify({
      type: 'offer',
      sdp: withoutHiddenCandidates(made.localDescription.sdp),
    });
    // A page linked to the phone sets up under a seal, so the relay carries neither the addresses
    // nor the fingerprints the offer names. A page still pairing has no pair to seal under.
    const phone = linkedPhone(snapshot.state);
    const kept = phone ? await keys.read<Uint8Array<ArrayBuffer>>('roomSecret') : null;
    answerKey = null;
    let text = plain;
    if (phone && kept) {
      text = await sealSetup(
        await setupKey(kept, browserFingerprint, phone, 'browser'),
        'offer',
        plain,
        Math.floor(env.now() / 1000)
      );
      answerKey = await setupKey(kept, browserFingerprint, phone, 'phone');
    }
    if (mine !== generation) return;
    socket?.send(text);
    later(ANSWER_LIMIT_MS, () => {
      if (peer === made && !made.remoteDescription) dispatch({ type: 'drop' });
    });
  }

  /** A route dialled at the phone's listener: its candidates, and the kept address it is, if one. */
  type Route = { candidates: PhoneAddress[]; kept?: PhoneAddress };

  /** The phone's private name on each port its listener is likely to hold. */
  const atName = (name: string): PhoneAddress[] =>
    NAME_PORTS.map((port) => ({ address: name, port }));

  /**
   * Dial the phone's listener with no relay and no ICE server: one connection
   * for each route, its description listing the route's candidates under
   * `credentials`, the phone presenting `phone`. The page's offer is its own
   * and the phone's side is derived, so nothing is sent anywhere. The first
   * channel to open takes the link if `won` still wants it, and every other
   * connection is closed. `failed` runs once, when every route failed or none
   * opened within the limit; a dial replaced by a newer one reports nothing.
   */
  function dialListener(
    routes: Route[],
    credentials: DirectCredentials,
    phone: string,
    won: (route: Route) => boolean,
    failed: () => void
  ) {
    closeCandidates();
    const mine = generation;
    const run = dialRun;
    let winner: RTCPeerConnection | null = null;
    let over = false;
    const fail = () => {
      if (over || winner || mine !== generation || run !== dialRun) return;
      over = true;
      failed();
    };
    let lost = 0;
    candidates = routes.flatMap((route) => {
      let made: RTCPeerConnection;
      let opened: RTCDataChannel;
      try {
        made = new env.RTCPeerConnection(directPeerConfiguration(certificate));
        opened = made.createDataChannel('veloq');
      } catch {
        // A browser that refuses the connection, as one with WebRTC switched off does,
        // leaves the route to fail at the limit, so the dial is not made again at once.
        return [];
      }
      const own = () => mine === generation && peer === made;
      const asking = createClient(
        opened,
        () => own() && dispatch({ type: 'mismatch' }),
        () => own() && refresh(),
        (reason) => own() && dispatch({ type: 'farewell', reason }),
        () => own() && dispatch({ type: 'stale' })
      );
      let gone = false;
      const lose = () => {
        if (gone || winner) return;
        gone = true;
        if (++lost === routes.length) fail();
      };
      opened.onopen = () => {
        if (mine !== generation || run !== dialRun || winner || over || !won(route)) {
          made.close();
          return;
        }
        winner = made;
        closeCandidates(made);
        peer = made;
        channel = opened;
        client = asking;
        dispatch({ type: 'open' });
      };
      opened.onclose = () => {
        if (winner === made) own() && dispatch({ type: 'drop' });
        else lose();
      };
      made.onconnectionstatechange = () => {
        if (mine !== generation || made.connectionState !== 'failed') return;
        if (winner === made) own() && dispatch({ type: 'drop', cause: 'unreachable' });
        else lose();
      };
      void (async () => {
        try {
          const local = await made.createOffer();
          await made.setLocalDescription(local);
          const sdp = directDescription(
            credentials,
            phone,
            route.candidates,
            offerMid(local.sdp ?? '')
          );
          await made.setRemoteDescription({ type: 'answer', sdp });
        } catch {
          lose();
        }
      })();
      return [made];
    });
    later(DIRECT_LIMIT_MS, () => {
      if (!winner) fail();
    });
  }

  /**
   * Reconnect at the phone's listener: by the day's private name and at every
   * kept address together. A channel not open within the limit, a connection
   * that fails first and a description the browser refuses are all the route
   * failing; a page whose clock is days out names a name the phone does not
   * answer, and falls back as any other failure does.
   */
  async function offerDirect() {
    closeCandidates();
    peer?.close();
    peer = null;
    const mine = generation;
    const failed = () =>
      mine === generation &&
      snapshot.state.name === 'connecting' &&
      dispatch({ type: 'directFailed' });
    const state = snapshot.state;
    if (state.name !== 'connecting') return;
    await dialKept(state.phone, mine, failed);
  }

  /** Dial the kept addresses for `phone`; `failed` runs when none opens, `won` when one does. */
  async function dialKept(phone: string, mine: number, failed: () => unknown, won?: () => void) {
    const kept = await keys.read<Uint8Array<ArrayBuffer>>('roomSecret');
    const addresses = await keptAddresses();
    if (mine !== generation) return;
    if (!kept) {
      failed();
      return;
    }
    const day = utcDay(Math.floor(env.now() / 1000));
    const [credentials, name] = await Promise.all([
      directCredentials(kept, browserFingerprint, phone, day),
      linkHost(kept, browserFingerprint, phone, day),
    ]);
    const dialling = snapshot.state.name;
    if (mine !== generation || (dialling !== 'connecting' && dialling !== 'waiting')) return;
    const routes: Route[] = [
      ...addresses.map((address) => ({ candidates: [address], kept: address })),
      { candidates: atName(name) },
    ];
    dialListener(
      routes,
      credentials,
      phone,
      (route) => {
        won?.();
        if (route.kept) void keepAddress(route.kept);
        return true;
      },
      failed
    );
  }

  /** Close every address still being tried, except `keep`, so no earlier dial reports again. */
  function closeCandidates(keep?: RTCPeerConnection) {
    dialRun++;
    for (const made of candidates) if (made !== keep) made.close();
    candidates = [];
  }

  /**
   * Dial the phone's listener for the pairing on screen, by the pairing's
   * private name and every kept address in one description. The phone's side
   * is derived from the invitation: the credentials from its secret and this
   * browser's fingerprint, the certificate from the key it carries. Until the
   * phone has scanned the code its listener is silent, so a dial that does not
   * open in time is made again at once. A channel that opens here gives up the
   * relay route, whose connection is closed.
   */
  async function offerPairing() {
    const state = snapshot.state;
    if (state.name !== 'inviting' || !state.invitation.presented || state.relayed) return;
    const mine = generation;
    const { invitation } = state;
    const presented = state.invitation.presented;
    // Once the phone met the page in the room, the offer through it is the route.
    const current = () => {
      const now = snapshot.state;
      return (
        mine === generation &&
        now.name === 'inviting' &&
        now.invitation === invitation &&
        !now.relayed
      );
    };
    const [addresses, credentials, name] = await Promise.all([
      keptAddresses(),
      pairingCredentials(invitation.secret, browserFingerprint),
      pairingHost(invitation.secret, browserFingerprint),
    ]);
    if (!current()) return;
    dialListener(
      [{ candidates: [...atName(name), ...addresses] }],
      credentials,
      presented,
      () => {
        if (!current()) return false;
        peer?.close();
        peer = null;
        return true;
      },
      () => current() && dispatch({ type: 'directFailed' })
    );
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
      const previous = (await keys.read<LostLink>(LOST_LINK))?.previous;
      const reply = (await client.askPairing('pair.prove', {
        proof: await mine,
        name: browserName(env.userAgent),
        // This page can hold a link for one sitting in memory only.
        once: true,
        // The certificate of the link this browser lost, so the phone renews it.
        ...(previous ? { previous } : {}),
      })) as { phoneProof?: string; phone?: unknown };
      const named = typeof reply.phone === 'string' ? spelledFingerprint(reply.phone) : null;
      const phone = state.invitation.presented && !state.relayed ? named : shown;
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
      // Whether the athlete set this page to connect only directly, so the phone
      // never waits for it in a relay room.
      const onlyDirect = (await keys.read<boolean>(DIRECT_ONLY)) === true;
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
        onlyDirect,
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
    redialing = false;
    redialArmed = false;
    peerDuringRedial = false;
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

  /** Ends the import and the export of the phone that has gone, so no later phone is given them. */
  function endTransfers() {
    stopCurrentImport?.();
    stopCurrentImport = null;
    confirmCurrentImport = null;
    pairing++;
  }

  /** Forget every fetched row, release the page's hold and clear the pairing line. */
  function signOut() {
    signedOut = true;
    queries.reset();
    endTransfers();
    change({
      upload: null,
      libraryExport: null,
      code: null,
      libraryChanges: 0,
      missingMethod: null,
      held: false,
    });
  }

  // The methods below call this rather than `this.subscribe`, since a page hands them on unbound.
  function subscribe(listener: () => void) {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  }

  /** What the transfers read of this session, and the draws they ask of it. */
  const transferHost = (): ImportHost &
    TransferHost & { setExport: (state: LibraryExport) => void } => ({
    connected: () => snapshot.state.name === 'connected',
    generation: () => generation,
    pairing: () => pairing,
    client: () => client,
    channel: () => channel,
    subscribe,
    upload: () => snapshot.upload,
    setUpload: (upload) => change({ upload }),
    notice: (key) => change({ writeNotice: key }),
    hold(controls) {
      stopCurrentImport = controls?.stop ?? null;
      confirmCurrentImport = controls?.confirm ?? null;
    },
    setExport: (libraryExport) => change({ libraryExport }),
  });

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
        let phone = (await keys.read<string>('phone')) ?? null;
        // A pairing kept without its secret has no room to meet in, so it pairs
        // afresh, renewing the link its certificate is still pinned by.
        if (phone && !(await keys.read('roomSecret'))) {
          await keys.write(LOST_LINK, { previous: browserFingerprint } satisfies LostLink);
          await keys.drop('phone');
          phone = null;
        }
        if (phone && (await lapsed())) {
          await eraseCopy();
          change({ started: true });
          dispatch({ type: 'lapsed' });
          return;
        }
        keeping = (await keys.read<boolean>(KEEP_COPY)) !== false;
        // The recent items an earlier build kept in the clear go at every start.
        env.athlete?.forget();
        if (!keeping) await eraseStore(env.copy).catch(() => undefined);
        holdCopy(phone ? await keys.read<Uint8Array>('roomSecret') : null);
        const lost = phone === null && (await keys.read(LOST_LINK)) !== undefined;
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
    recents: {
      async read() {
        return (await copy.catch(() => null))?.recents().catch(() => []) ?? [];
      },
      write(list: readonly Recent[]) {
        if (keeping) void copy.then((open) => open?.setRecents(list)).catch(() => undefined);
      },
    },
    async keepsCopy() {
      // A page linked for one sitting keeps nothing, whatever the switch holds.
      if (sittingOn()) return false;
      return (await keys.read<boolean>(KEEP_COPY)) !== false;
    },
    async setKeepsCopy(on) {
      if (sittingOn()) return;
      await keys.write(KEEP_COPY, on);
      keeping = on;
      tell(on ? 'copyOn' : 'copyOff');
      if (!on) {
        await eraseCopy();
        return;
      }
      const kept = await keys.read<Uint8Array>('roomSecret');
      if (kept && (await keys.read('phone'))) holdCopy(kept);
    },
    async linkSettings() {
      return {
        direct: (await keys.read<boolean>(DIRECT)) !== false,
        directOnly: (await keys.read<boolean>(DIRECT_ONLY)) === true,
        address: (await keptAddresses())[0] ?? null,
      };
    },
    async setLinkSettings({ direct, directOnly, address }) {
      const typed = address.trim();
      const parsed = typed === '' ? null : parsePhoneAddress(typed);
      if (typed !== '' && !parsed) return 'badAddress';
      await keys.write(DIRECT, direct);
      await keys.write(DIRECT_ONLY, direct && directOnly);
      if (parsed) await keepAddress(parsed);
      await linkChanged();
      return 'saved';
    },
    keptAddresses,
    async forgetAddress(address) {
      await keys.write(
        PHONE_ADDRESSES,
        (await keptAddresses()).filter((kept) => !sameAddress(kept, address))
      );
      await linkChanged();
    },
    wakePhone: () => {
      const { state } = snapshot;
      const inRoom = socket !== null && socket.readyState === 1;
      // A rest that holds a join back makes it on waking, so only a page with none owed joins here.
      const joining = resting && owed;
      resume();
      if (state.name === 'waiting' && !inRoom) {
        // The wake is sent from inside the room: it goes out once the socket opens.
        pressOnOpen = true;
        if (!joining && socket === null) void joinKept(state.phone);
        return;
      }
      wake('press');
    },
    resume,
    retry: () => {
      if (resting) {
        const held = owed;
        resume();
        // A rest that held a try back makes it on waking; one that held none dials now.
        if (held) return;
      }
      void directMode().then((direct) =>
        dispatch({ type: 'retry', ...(direct ? { direct } : {}) })
      );
    },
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
    importArchive: (file) => importArchive(transferHost(), file),
    exportLibrary: (options, sink) => exportLibrary(transferHost(), options, sink),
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
