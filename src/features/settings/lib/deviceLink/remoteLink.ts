/**
 * The phone's side of the link relay.
 *
 * While the app is in front and a browser is linked, the phone waits in that
 * browser's room. With connecting directly on, the listener opens first and a
 * linked room is joined only once `DIRECT_GRACE_MS` has passed without its own
 * device connected directly, or at once when a wake push names it. While that
 * device stays connected directly the phone is out of its room; it waits the
 * grace again once the connection ends, and sits at once once the listener
 * closes. A session longer than that with the laptop closed still joins every
 * room. A browser's offer goes to the engine, which refuses any
 * browser not linked, and the answer goes back the same way. Nothing else is
 * read or sent here: the data itself flows over the WebRTC channel the engine
 * serves. Leaving the foreground closes every room and ends every connection,
 * on both platforms. While the app is in front and at least one browser is
 * connected the screen is kept awake, and it is released when the last one goes
 * or the app leaves the front.
 *
 * Out of front the phone sits in a room only when a wake asks it to: one room,
 * for one window the system gave the push, after which the connection ends.
 * The engine is never told the app is in front, so a write stays refused.
 */

import { DisconnectReason, type FfiConnectedClient } from 'veloqrs';
import { errorMessage } from '@/shared/format/errorMessage';
import { watchHeartbeat, type HeartbeatWatcher } from '@/shared/link/relayHeartbeat';

/** The relay socket the controller needs, which the platform WebSocket satisfies. */
export interface RelaySocket {
  send(message: string): void;
  close(): void;
  onopen: (() => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: (() => void) | null;
}

export interface RemoteLinkEngine {
  linkedRooms(): string[];
  /**
   * The relay a room is joined on, the address its room id is appended to:
   * the one the room's invitation or link was made at, else the phone's own.
   */
  relayForRoom(room: string): string;
  /**
   * Answer an offer that arrived in `room`. A pair that sets up under a seal
   * sends its offer sealed, and the engine opens it by the room's pair and
   * answers sealed.
   */
  acceptOffer(room: string, offer: string): Promise<string>;
  /** End every connection, telling each browser why before it hangs up. */
  disconnectAll(reason: DisconnectReason): void;
  /** Whether the app is in front; the engine answers a browser's write only while it is. */
  setInFront(inFront: boolean): void;
  /** Who is connected now, name and kind. */
  connectedClients(): FfiConnectedClient[];
  /** The rooms of `linkedRooms` whose own device is connected to the listener now. */
  roomsConnectedDirectly(): string[];
  /** Whether a linked device's import or export is under way, kept after its link drops. */
  transferUnderWay(): boolean;
  /**
   * Open or close the listener a linked device on the same network connects to
   * without the relay. Asking to open again rebinds it when the address moved.
   * Resolves whether a listener is open after the call: none opens with no
   * link and no pairing.
   */
  directListen(open: boolean): Promise<boolean>;
  /** Whether a client proved the open pairing's secret and waits for the athlete's answer. */
  pairingAdmitted(): boolean;
  /**
   * The push token a linked browser's wake is sent to, none to remove every
   * registration. The engine reconciles on its own thread.
   */
  setWakeToken(token: string | undefined): void;
}

/**
 * Lets the phone hear multicast on Wi-Fi, which the engine answers its private
 * network names on while the listener is open. `hold(false)` lets it go.
 */
interface MulticastLock {
  hold(on: boolean): void;
}

/** Keeps the screen awake from one `on` call until the matching `off`. */
interface KeepAwake {
  on(): void;
  off(): void;
}

interface RemoteLinkOptions {
  engine: RemoteLinkEngine;
  /** Whether the athlete allows connecting directly on this network. Off by default. */
  direct?: () => boolean;
  /** Whether the system refused the direct listener local network access. */
  refused?: () => boolean;
  /**
   * Whether the system's local network prompt is on screen. The wait for a
   * direct connection does not run out while it is.
   */
  promptUp?: () => boolean;
  open: (url: string) => RelaySocket;
  keepAwake: KeepAwake;
  /** Held while the engine's listener is open, none where nothing needs holding. */
  multicast?: MulticastLock | undefined;
  /**
   * Keeps the system's responder answering the phone's private network names.
   * Told `true` while the listener is open and a browser is linked, `false`
   * otherwise, and again on every poll so a moved address is followed.
   */
  names?: { sync(wanted: boolean): void } | undefined;
  /**
   * This phone's push token, null when the lookup failed. Without it no token
   * is handed over.
   */
  wakeToken?: (() => Promise<string | null>) | undefined;
  /**
   * Called once each time the last link goes, so the phone can end its push
   * registration when nothing else needs the token.
   */
  releaseWakeToken?: (() => Promise<void>) | undefined;
  /** Debug builds only: why an offer was not answered. Never a fingerprint. */
  diagnose?: ((line: string) => void) | undefined;
}

interface RemoteLinkState {
  /** How many devices are connected now. */
  connected: number;
  /** Who they are. */
  clients: FfiConnectedClient[];
  /** Whether a linked device's import or export is under way, connected or not. */
  transferUnderWay: boolean;
  /** Rooms the phone is open in on the relay, waiting for a browser to join. */
  rooms: number;
  /**
   * Whether the system refused the direct listener local network access, so
   * nothing on this network can reach it and the relay carries every link.
   */
  directRefused: boolean;
}

export interface RemoteLink {
  foreground(): void;
  background(): void;
  /** Reopen the rooms after a browser is linked or removed. */
  refresh(): void;
  /**
   * A wake push named this room: close its seat if it has one and sit again at
   * once, without waiting out a backoff. Out of front, or for a room not held,
   * it does nothing.
   */
  wake(room: string): void;
  /**
   * A quiet wake out of front named this room: sit in it and no other, answer
   * an offer, leave the relay once the browser's channel opens, and end every
   * connection with `WindowClosed` at `deadline`, a `Date.now()` time. Leaves
   * early when no offer comes within `WAKE_OFFER_WAIT_MS` or the browser that
   * connected has gone. Resolves whether a browser connected. In front, for a
   * room no link holds or while the room is already being served, it opens
   * nothing and resolves false.
   */
  serveWake(room: string, deadline: number): Promise<boolean>;
  /**
   * The system ended the window early: end every wake being served now, with
   * `WindowClosed` to any browser still connected, and resolve each.
   */
  closeWakes(): void;
  /**
   * Wait in a pairing room until `leave`, whether or not anything is linked.
   * `pairing` says how the scanned invitation's client reaches the phone; with
   * none the room is joined at once.
   */
  join(room: string, pairing?: PairingRoute): void;
  leave(room: string): void;
  /** Called with the connected and open-room counts whenever either changes. */
  subscribe(listener: (state: RemoteLinkState) => void): () => void;
}

/** How a scanned invitation's client reaches the phone, as the engine read it. */
interface PairingRoute {
  /** The invitation gave the phone a certificate to present at its listener, so the client dials it. */
  direct: boolean;
  /** The client never waits in the room, so the phone does not either. */
  onlyDirect: boolean;
}

/**
 * How long after a scan the phone leaves its listener to a client that dials
 * it before it also waits in the pairing room. The client waits longer before
 * it joins, so a pairing on one network never reaches the relay.
 */
export const PAIRING_LOCAL_WAIT_MS = 6_000;

const FIRST_RETRY_MS = 5_000;
const LAST_RETRY_MS = 60_000;
const POLL_MS = 2_000;

/**
 * How long a linked room waits for a device to connect to the listener before
 * the phone sits in it. The command line waits twenty seconds in a room, so
 * the phone is there with ten of them left.
 */
export const DIRECT_GRACE_MS = 10_000;

/**
 * How long after a push reached the app a wake out of front may serve. The
 * system gives the push twenty seconds; the rest is the margin to say
 * farewell and let the task end inside them.
 */
export const WAKE_WINDOW_MS = 15_000;

/** How long a wake waits in its room for the browser's offer before it leaves. */
export const WAKE_OFFER_WAIT_MS = 6_000;

/**
 * The largest offer the phone hands to the engine, in UTF-8 bytes. It is the
 * relay's own message cap, so a real offer is well under it, and a larger one
 * is refused here whatever the relay let through.
 */
export const MAX_OFFER_BYTES = 16 * 1024;

/**
 * The offers one room answers. One is answered at a time, and while one is
 * being answered only the newest offer that arrived after it is kept, since a
 * browser that reconnects sends a fresh offer and an older one is never
 * wanted again.
 */
interface OfferSlot {
  answering: boolean;
  waiting: { room: string; offer: string; current: () => RelaySocket | false } | null;
}

interface Seat {
  socket: RelaySocket | null;
  retry: ReturnType<typeof setTimeout> | null;
  delay: number;
  watcher: HeartbeatWatcher | null;
  /** Waits for a direct connection before the room is joined; null once over or never needed. */
  grace: ReturnType<typeof setTimeout> | null;
  offers: OfferSlot;
}

/** One room served out of front for one wake's window. */
interface Wake {
  socket: RelaySocket | null;
  /** Ends the wait for an offer, then the window. */
  timers: ReturnType<typeof setTimeout>[];
  poll: ReturnType<typeof setInterval> | null;
  /** Whether a browser's channel opened during the window. */
  connected: boolean;
  offers: OfferSlot;
  resolve: (connected: boolean) => void;
}

function sameClients(a: FfiConnectedClient[], b: FfiConnectedClient[]): boolean {
  return (
    a.length === b.length &&
    a.every((client, at) => client.name === b[at]?.name && client.kind === b[at]?.kind)
  );
}

// A string's length never exceeds its encoded bytes, so a longer one is refused
// before it is encoded.
function offerOf(data: unknown): string | null {
  if (typeof data !== 'string' || data.length > MAX_OFFER_BYTES) return null;
  try {
    const parsed: unknown = JSON.parse(data);
    const type = (parsed as { type?: unknown } | null)?.type;
    if (type !== 'offer') return null;
  } catch {
    return null;
  }
  return new TextEncoder().encode(data).length > MAX_OFFER_BYTES ? null : data;
}

export function createRemoteLink({
  engine,
  open,
  keepAwake,
  direct = () => false,
  refused,
  promptUp,
  wakeToken,
  releaseWakeToken,
  diagnose,
  multicast,
  names,
}: RemoteLinkOptions): RemoteLink {
  const seats = new Map<string, Seat>();
  const wakes = new Map<string, Wake>();
  const pairing = new Set<string>();
  /** Pairing rooms scanned for a client that dials the listener first, each with its wait. */
  const pairingWaits = new Map<string, ReturnType<typeof setTimeout>>();
  /** Every pairing room still wanted, with its route, kept through the background so it is joined again. */
  const wantedPairings = new Map<string, PairingRoute | undefined>();
  const listeners = new Set<(state: RemoteLinkState) => void>();
  let inFront = false;
  let awake = false;
  let poll: ReturnType<typeof setInterval> | null = null;
  let state: RemoteLinkState = {
    connected: 0,
    clients: [],
    transferUnderWay: false,
    rooms: 0,
    directRefused: false,
  };
  let listening = false;
  let directRefused = false;
  /** Counts the listener calls, so only the newest one's answer moves the lock. */
  let listenCall = 0;

  const openRooms = () => {
    let open = 0;
    for (const seat of seats.values()) if (seat.socket !== null) open += 1;
    return open;
  };

  // Only the front keeps the screen awake: a browser connected while the app is
  // out of front never holds it.
  const syncAwake = () => {
    const wanted = inFront && (state.connected > 0 || state.transferUnderWay);
    if (wanted === awake) return;
    awake = wanted;
    if (wanted) keepAwake.on();
    else keepAwake.off();
  };

  const publish = (clients = state.clients, transferUnderWay = state.transferUnderWay) => {
    const rooms = openRooms();
    const connected = clients.length;
    if (
      sameClients(clients, state.clients) &&
      transferUnderWay === state.transferUnderWay &&
      rooms === state.rooms &&
      directRefused === state.directRefused
    ) {
      return;
    }
    state = { connected, clients, transferUnderWay, rooms, directRefused };
    syncAwake();
    for (const listener of listeners) listener(state);
  };

  const stopPoll = () => {
    if (poll === null) return;
    clearInterval(poll);
    poll = null;
  };

  // The listener follows the same facts the rooms do (in front, Connect on)
  // and the setting. While it is wanted it is asked for again, so the engine
  // rebinds it when the phone's address changed. It is asked to close only
  // after it was opened, so a phone with the setting off is never touched.
  // Resolves whether the listener is open after the call.
  // Names are answered only once the athlete has linked a device, which is
  // where they were asked for local network access.
  const syncNames = (open: boolean) => {
    if (!names) return;
    let wanted = false;
    try {
      wanted = open && engine.linkedRooms().length > 0;
    } catch {
      wanted = false;
    }
    try {
      names.sync(wanted);
    } catch (error) {
      diagnose?.(`private names: ${errorMessage(error)}`);
    }
  };

  const syncDirect = (): Promise<boolean> => {
    const wanted = inFront && direct();
    if (!wanted && !listening) return Promise.resolve(false);
    listening = wanted;
    const call = ++listenCall;
    const holdIfNewest = (open: boolean) => {
      if (call === listenCall) {
        multicast?.hold(open);
        syncNames(open);
      }
      return open;
    };
    if (!wanted) holdIfNewest(false);
    const failed = (error: unknown) => {
      holdIfNewest(false);
      diagnose?.(`direct listener: ${errorMessage(error)}`);
      return false;
    };
    try {
      return engine.directListen(wanted).then(holdIfNewest, failed);
    } catch (error) {
      return Promise.resolve(failed(error));
    }
  };

  // A refusal is read while the listener is wanted and goes once it is not.
  // Refused, no device on this network can connect, so no room waits for one.
  const readRefused = () => {
    if (!listening || !refused) return false;
    try {
      return refused();
    } catch {
      return false;
    }
  };

  const tick = () => {
    directRefused = readRefused();
    if (directRefused) {
      sitWaiting();
      for (const room of [...pairingWaits.keys()]) meetPairing(room);
    }
    publish(engine.connectedClients(), engine.transferUnderWay());
    void syncDirect();
    followDirect();
    if (seats.size === 0 && state.connected === 0 && !state.transferUnderWay && !listening) {
      stopPoll();
    }
  };

  // The engine refuses any browser not linked. The answer goes back only on a
  // socket that is still the one the offer came on. The engine takes an offer
  // on its own thread and sets up a connection for each, so one is answered at
  // a time for a slot, and an offer that arrives meanwhile replaces the one
  // already waiting.
  const answerWaiting = (slot: OfferSlot) => {
    const next = slot.waiting;
    if (next === null) return;
    slot.waiting = null;
    slot.answering = true;
    // The executor makes the call, so a call that throws is a refusal and the
    // slot is always released below.
    new Promise<string>((resolve) => resolve(engine.acceptOffer(next.room, next.offer)))
      .then(
        (reply) => {
          const socket = next.current();
          if (socket) socket.send(reply);
        },
        (error: unknown) => {
          diagnose?.(`offer refused: ${errorMessage(error)}`);
        }
      )
      .finally(() => {
        slot.answering = false;
        answerWaiting(slot);
      });
  };

  const answer = (
    slot: OfferSlot,
    room: string,
    offer: string,
    current: () => RelaySocket | false
  ) => {
    slot.waiting = { room, offer, current };
    if (!slot.answering) answerWaiting(slot);
  };

  // The relay a room is joined on, none when the engine cannot say. A room is
  // never joined on a guessed relay: an athlete's own would be passed over for
  // Veloq's, which would then see the room.
  const relayOf = (room: string): string | null => {
    try {
      return engine.relayForRoom(room);
    } catch (error) {
      diagnose?.(`relay for a room: ${errorMessage(error)}`);
      return null;
    }
  };

  const sit = (room: string, seat: Seat) => {
    const relay = relayOf(room);
    if (relay === null) {
      retryLater(room, seat);
      return;
    }
    const socket = open(relay + room);
    seat.socket = socket;
    publish();
    // A room that opened starts the next backoff again: a phone alone in a
    // room receives no message, so an open is the only sign it was reached.
    socket.onopen = () => {
      seat.delay = FIRST_RETRY_MS;
      seat.watcher?.stop();
      seat.watcher = watchHeartbeat(
        (message) => socket.send(message),
        () => lost(room, seat, socket, true)
      );
    };
    socket.onmessage = ({ data }) => {
      seat.watcher?.heard();
      const offer = offerOf(data);
      if (offer !== null) answer(seat.offers, room, offer, () => seat.socket === socket && socket);
    };
    // The relay ends a room on its own after a while, so a closed room is
    // rejoined for as long as it is still wanted.
    socket.onclose = () => lost(room, seat, socket, false);
  };

  // The one rejoin rule: a socket that closed, or that heard nothing for too
  // long on a path that never reported a close, is replaced after the backoff.
  const lost = (room: string, seat: Seat, socket: RelaySocket, abandon: boolean) => {
    if (seat.socket !== socket) return;
    seat.socket = null;
    seat.watcher?.stop();
    seat.watcher = null;
    if (abandon) socket.close();
    publish();
    retryLater(room, seat);
  };

  // Sit in the room again after the backoff, for as long as it is still wanted.
  const retryLater = (room: string, seat: Seat) => {
    if (!inFront || seats.get(room) !== seat) return;
    seat.retry = setTimeout(() => {
      seat.retry = null;
      if (inFront && seats.get(room) === seat) sit(room, seat);
    }, seat.delay);
    seat.delay = Math.min(seat.delay * 2, LAST_RETRY_MS);
  };

  const unseat = (seat: Seat) => {
    if (seat.retry) clearTimeout(seat.retry);
    if (seat.grace) clearTimeout(seat.grace);
    seat.grace = null;
    const socket = seat.socket;
    seat.socket = null;
    seat.retry = null;
    seat.watcher?.stop();
    seat.watcher = null;
    socket?.close();
  };

  const leaveRelay = (wake: Wake) => {
    const socket = wake.socket;
    wake.socket = null;
    socket?.close();
  };

  // The one way a wake ends. Only the deadline says farewell, and only once the
  // last wake being served is done, since the engine ends every connection at
  // once; a wake that found nobody, or whose browser has gone, has none to say.
  const endWake = (room: string, wake: Wake, farewell: boolean) => {
    if (wakes.get(room) !== wake) return;
    wakes.delete(room);
    for (const timer of wake.timers) clearTimeout(timer);
    if (wake.poll !== null) clearInterval(wake.poll);
    leaveRelay(wake);
    if (farewell && wakes.size === 0 && !inFront) {
      engine.disconnectAll(DisconnectReason.WindowClosed);
    }
    wake.resolve(wake.connected);
  };

  // Coming to the front hands every room to the seats, which reconcile opens.
  // The connection itself is the engine's and is left as it is.
  const endWakes = () => {
    for (const [room, wake] of wakes) endWake(room, wake, false);
  };

  // A room no live link holds, or an engine that cannot say, is served nothing.
  const holds = (room: string) => {
    try {
      return engine.linkedRooms().includes(room);
    } catch {
      return false;
    }
  };

  const serveWake = (room: string, deadline: number): Promise<boolean> =>
    new Promise((resolve) => {
      if (inFront || wakes.has(room) || !holds(room)) {
        resolve(false);
        return;
      }
      const relay = relayOf(room);
      if (relay === null) {
        resolve(false);
        return;
      }
      // A wake starts a process that may never have been in front, and the engine
      // answers a linked browser's write only once told otherwise. Say so before
      // the room opens, so the wake's connection is served out of front.
      engine.setInFront(false);
      const wake: Wake = {
        socket: null,
        timers: [],
        poll: null,
        connected: false,
        offers: { answering: false, waiting: null },
        resolve,
      };
      wakes.set(room, wake);
      const socket = open(relay + room);
      wake.socket = socket;
      let offered = false;
      socket.onmessage = ({ data }) => {
        const offer = offerOf(data);
        if (offer === null || offered) return;
        offered = true;
        answer(wake.offers, room, offer, () => wake.socket === socket && socket);
        // The channel opens after the answer; once it has, the relay room is
        // no longer needed, and once the browser has gone the wake is done.
        wake.poll = setInterval(() => {
          const count = engine.connectedClients().length;
          if (count > 0 && !wake.connected) {
            wake.connected = true;
            leaveRelay(wake);
          } else if (count === 0 && wake.connected) {
            endWake(room, wake, false);
          }
        }, POLL_MS);
      };
      socket.onclose = () => {
        if (wake.socket === socket && !offered) endWake(room, wake, false);
      };
      wake.timers.push(
        setTimeout(() => {
          if (!offered) endWake(room, wake, false);
        }, WAKE_OFFER_WAIT_MS),
        setTimeout(() => endWake(room, wake, true), Math.max(0, deadline - Date.now()))
      );
    });

  // The linked rooms whose own device is connected to the listener, none while
  // the listener is closed or the engine cannot say: a room is left only on
  // the engine's word that its device reached the phone without the relay.
  const connectedDirectly = (): Set<string> => {
    if (!listening) return new Set();
    try {
      return new Set(engine.roomsConnectedDirectly());
    } catch {
      return new Set();
    }
  };

  // A room whose device connected directly within the grace is left with an
  // empty seat, which `followDirect` arms again once that connection ends.
  const waitForDirect = (room: string, seat: Seat) => {
    seat.grace = setTimeout(() => {
      seat.grace = null;
      if (!inFront || seats.get(room) !== seat) return;
      if (promptUp?.() === true) {
        waitForDirect(room, seat);
        return;
      }
      if (!connectedDirectly().has(room)) sit(room, seat);
    }, DIRECT_GRACE_MS);
  };

  // The one rule for a seat with nothing under way: while a device on this
  // network may still connect directly a linked room waits the grace, and
  // otherwise it sits at once.
  const arm = (room: string, seat: Seat) => {
    if (listening && !directRefused && !pairing.has(room)) waitForDirect(room, seat);
    else sit(room, seat);
  };

  // A linked room whose device is connected directly holds nothing on the
  // relay, so the phone neither pings nor rejoins it. A seat left empty that
  // way, with no socket, retry or grace, is armed again once its device is no
  // longer connected directly or the listener has closed. A pairing room is
  // met by its own wait.
  function followDirect() {
    if (!inFront) return;
    const held = connectedDirectly();
    for (const [room, seat] of seats) {
      if (pairing.has(room)) continue;
      const idle = seat.socket === null && seat.retry === null && seat.grace === null;
      if (!held.has(room)) {
        if (idle) arm(room, seat);
        continue;
      }
      if (idle) continue;
      unseat(seat);
      seat.delay = FIRST_RETRY_MS;
      publish();
    }
  }

  // The rooms that were waiting for a direct connection sit now.
  function sitWaiting() {
    for (const [room, seat] of seats) {
      if (!seat.grace) continue;
      clearTimeout(seat.grace);
      seat.grace = null;
      sit(room, seat);
    }
  }

  const reconcile = () => {
    const listened = syncDirect();
    directRefused = readRefused();
    const wanted = new Set(inFront ? [...engine.linkedRooms(), ...pairing] : []);
    for (const [room, seat] of seats) {
      if (wanted.has(room)) continue;
      seats.delete(room);
      unseat(seat);
    }
    for (const room of wanted) {
      if (seats.has(room)) continue;
      const seat: Seat = {
        socket: null,
        retry: null,
        delay: FIRST_RETRY_MS,
        watcher: null,
        grace: null,
        offers: { answering: false, waiting: null },
      };
      seats.set(room, seat);
      arm(room, seat);
    }
    followDirect();
    // The count is polled while a room is open, and also while a connection is
    // still counted after its room closed, so the screen is released once it ends.
    if (inFront && (seats.size > 0 || state.connected > 0 || state.transferUnderWay || listening)) {
      if (poll === null) poll = setInterval(tick, POLL_MS);
    } else {
      stopPoll();
    }
    publish();
    return listened;
  };

  const stopPairingWait = (room: string) => {
    const wait = pairingWaits.get(room);
    if (wait !== undefined) clearTimeout(wait);
    pairingWaits.delete(room);
  };

  // A pairing whose client dials the listener first is left to it for a while,
  // and the room joined only if nothing was admitted. A client that never waits
  // in the room is never met there. Anything that keeps the client off the
  // listener (no certificate, the switch off, no listener) joins the room at once.
  const meetPairing = (room: string) => {
    stopPairingWait(room);
    pairing.add(room);
    void reconcile();
  };

  // The wait runs out only once the system prompt is gone: an athlete reading
  // it cannot yet have let the page reach the listener.
  const waitForPairingClient = (room: string) => {
    const waiting = setTimeout(() => {
      if (pairingWaits.get(room) !== waiting) return;
      pairingWaits.delete(room);
      if (promptUp?.() === true) {
        waitForPairingClient(room);
        return;
      }
      if (!engine.pairingAdmitted()) meetPairing(room);
    }, PAIRING_LOCAL_WAIT_MS);
    pairingWaits.set(room, waiting);
  };

  const joinPairing = (room: string, route: PairingRoute | undefined) => {
    stopPairingWait(room);
    pairing.delete(room);
    if (route?.onlyDirect) {
      void reconcile();
      return;
    }
    if (!route?.direct || !inFront || !direct()) {
      meetPairing(room);
      return;
    }
    waitForPairingClient(room);
    const waiting = pairingWaits.get(room);
    void reconcile().then((open) => {
      if (pairingWaits.get(room) !== waiting) return;
      // No listener, or access refused: nothing on this network can reach it.
      if (!open || directRefused) meetPairing(room);
    });
  };

  // The last lookup started wins, so a slow one never undoes a later lookup.
  let tokenLookup = 0;
  let tokenReleased = false;
  const handWakeToken = () => {
    const lookup = ++tokenLookup;
    // A wake only ever reaches a linked browser. With none linked the token is
    // not looked up, and any registration already held is removed.
    if (engine.linkedRooms().length === 0) {
      engine.setWakeToken(undefined);
      if (!tokenReleased) {
        tokenReleased = true;
        releaseWakeToken?.().catch(() => {});
      }
      return;
    }
    tokenReleased = false;
    if (!wakeToken) return;
    wakeToken()
      .catch(() => null)
      .then((token) => {
        // A failed lookup keeps what is registered: the relay drops a record
        // whose token the push service no longer knows.
        if (lookup !== tokenLookup || !token) return;
        engine.setWakeToken(token);
      })
      .catch(() => {});
  };

  return {
    foreground() {
      inFront = true;
      endWakes();
      engine.setInFront(true);
      void reconcile();
      for (const [room, route] of wantedPairings) joinPairing(room, route);
      handWakeToken();
    },
    background() {
      inFront = false;
      endWakes();
      engine.setInFront(false);
      pairing.clear();
      for (const room of [...pairingWaits.keys()]) stopPairingWait(room);
      void reconcile();
      engine.disconnectAll(DisconnectReason.Background);
      publish([], false);
    },
    refresh() {
      void reconcile();
      handWakeToken();
    },
    wake(room) {
      const seat = seats.get(room);
      if (!inFront || seat === undefined) return;
      unseat(seat);
      seat.delay = FIRST_RETRY_MS;
      sit(room, seat);
    },
    serveWake,
    closeWakes() {
      for (const [room, wake] of wakes) endWake(room, wake, true);
    },
    join(room, route) {
      wantedPairings.set(room, route);
      joinPairing(room, route);
    },
    leave(room) {
      wantedPairings.delete(room);
      stopPairingWait(room);
      pairing.delete(room);
      void reconcile();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
