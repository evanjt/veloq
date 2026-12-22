/**
 * The phone's side of the link relay.
 *
 * While the app is in front and a browser is linked, the phone waits in that
 * browser's room. With connecting directly on, the listener opens first and a
 * linked room is joined only once `DIRECT_GRACE_MS` has passed with no device
 * connected, or at once when a wake push names it. A session longer than that
 * with the laptop closed still joins every room. A browser's offer goes to the engine, which refuses any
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
  acceptOffer(offer: string): Promise<string>;
  /** End every connection, telling each browser why before it hangs up. */
  disconnectAll(reason: DisconnectReason): void;
  /** Whether the app is in front; the engine answers a browser's write only while it is. */
  setInFront(inFront: boolean): void;
  /** Who is connected now, name and kind. */
  connectedClients(): FfiConnectedClient[];
  /** Whether a linked device's import or export is under way, kept after its link drops. */
  transferUnderWay(): boolean;
  /**
   * Open or close the listener a linked device on the same network connects to
   * without the relay. Asking to open again rebinds it when the address moved.
   * Resolves whether a listener is open after the call: none opens with no
   * link and no pairing.
   */
  directListen(open: boolean): Promise<boolean>;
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
  open: (url: string) => RelaySocket;
  keepAwake: KeepAwake;
  /** Held while the engine's listener is open, none where nothing needs holding. */
  multicast?: MulticastLock | undefined;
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
  /** Wait in a pairing room until `leave`, whether or not anything is linked. */
  join(room: string): void;
  leave(room: string): void;
  /** Called with the connected and open-room counts whenever either changes. */
  subscribe(listener: (state: RemoteLinkState) => void): () => void;
}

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

interface Seat {
  socket: RelaySocket | null;
  retry: ReturnType<typeof setTimeout> | null;
  delay: number;
  watcher: HeartbeatWatcher | null;
  /** Waits for a direct connection before the room is joined; null once over or never needed. */
  grace: ReturnType<typeof setTimeout> | null;
}

/** One room served out of front for one wake's window. */
interface Wake {
  socket: RelaySocket | null;
  /** Ends the wait for an offer, then the window. */
  timers: ReturnType<typeof setTimeout>[];
  poll: ReturnType<typeof setInterval> | null;
  /** Whether a browser's channel opened during the window. */
  connected: boolean;
  resolve: (connected: boolean) => void;
}

function sameClients(a: FfiConnectedClient[], b: FfiConnectedClient[]): boolean {
  return (
    a.length === b.length &&
    a.every((client, at) => client.name === b[at]?.name && client.kind === b[at]?.kind)
  );
}

function offerOf(data: unknown): string | null {
  if (typeof data !== 'string') return null;
  try {
    const parsed: unknown = JSON.parse(data);
    const type = (parsed as { type?: unknown } | null)?.type;
    return type === 'offer' ? data : null;
  } catch {
    return null;
  }
}

export function createRemoteLink({
  engine,
  open,
  keepAwake,
  direct = () => false,
  wakeToken,
  releaseWakeToken,
  diagnose,
  multicast,
}: RemoteLinkOptions): RemoteLink {
  const seats = new Map<string, Seat>();
  const wakes = new Map<string, Wake>();
  const pairing = new Set<string>();
  const listeners = new Set<(state: RemoteLinkState) => void>();
  let inFront = false;
  let awake = false;
  let poll: ReturnType<typeof setInterval> | null = null;
  let state: RemoteLinkState = {
    connected: 0,
    clients: [],
    transferUnderWay: false,
    rooms: 0,
  };
  let listening = false;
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
      rooms === state.rooms
    ) {
      return;
    }
    state = { connected, clients, transferUnderWay, rooms };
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
  const syncDirect = () => {
    const wanted = inFront && direct();
    if (!wanted && !listening) return;
    listening = wanted;
    const call = ++listenCall;
    const holdIfNewest = (open: boolean) => {
      if (call === listenCall) multicast?.hold(open);
    };
    if (!wanted) holdIfNewest(false);
    try {
      engine.directListen(wanted).then(holdIfNewest, (error: unknown) => {
        holdIfNewest(false);
        diagnose?.(`direct listener: ${errorMessage(error)}`);
      });
    } catch (error) {
      holdIfNewest(false);
      diagnose?.(`direct listener: ${errorMessage(error)}`);
    }
  };

  const tick = () => {
    publish(engine.connectedClients(), engine.transferUnderWay());
    syncDirect();
    if (seats.size === 0 && state.connected === 0 && !state.transferUnderWay && !listening) {
      stopPoll();
    }
  };

  // The engine refuses any browser not linked. The answer goes back only on a
  // socket that is still the one the offer came on.
  const answer = (offer: string, current: () => RelaySocket | false) => {
    engine.acceptOffer(offer).then(
      (reply) => {
        const socket = current();
        if (socket) socket.send(reply);
      },
      (error: unknown) => {
        diagnose?.(`offer refused: ${errorMessage(error)}`);
      }
    );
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
      if (offer !== null) answer(offer, () => seat.socket === socket && socket);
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
      const wake: Wake = { socket: null, timers: [], poll: null, connected: false, resolve };
      wakes.set(room, wake);
      const socket = open(relay + room);
      wake.socket = socket;
      let offered = false;
      socket.onmessage = ({ data }) => {
        const offer = offerOf(data);
        if (offer === null || offered) return;
        offered = true;
        answer(offer, () => wake.socket === socket && socket);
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

  // A connection made while no room is open can only be a direct one. Linked
  // devices are not told apart, so the room is skipped only when the connected
  // devices cover every link.
  const waitForDirect = (room: string, seat: Seat) => {
    seat.grace = setTimeout(() => {
      seat.grace = null;
      if (!inFront || seats.get(room) !== seat) return;
      let covered = false;
      try {
        covered = engine.connectedClients().length >= engine.linkedRooms().length;
      } catch {
        covered = false;
      }
      if (!covered) sit(room, seat);
    }, DIRECT_GRACE_MS);
  };

  const reconcile = () => {
    syncDirect();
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
      };
      seats.set(room, seat);
      if (listening && !pairing.has(room)) waitForDirect(room, seat);
      else sit(room, seat);
    }
    // The count is polled while a room is open, and also while a connection is
    // still counted after its room closed, so the screen is released once it ends.
    if (inFront && (seats.size > 0 || state.connected > 0 || state.transferUnderWay || listening)) {
      if (poll === null) poll = setInterval(tick, POLL_MS);
    } else {
      stopPoll();
    }
    publish();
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
      reconcile();
      handWakeToken();
    },
    background() {
      inFront = false;
      endWakes();
      engine.setInFront(false);
      pairing.clear();
      reconcile();
      engine.disconnectAll(DisconnectReason.Background);
      publish([], false);
    },
    refresh() {
      reconcile();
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
    join(room) {
      pairing.add(room);
      reconcile();
    },
    leave(room) {
      pairing.delete(room);
      reconcile();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
