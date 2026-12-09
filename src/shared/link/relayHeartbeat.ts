/**
 * The heartbeat rule both relay clients keep on a relay socket.
 *
 * The platform socket never reports a path that froze silently, so a client
 * pings its seat on a fixed beat and treats a seat that has heard nothing for
 * the silence limit as lost. The relay answers a ping without waking the room.
 */

/** The exact texts the relay matches and answers. */
export const PING = '{"type":"ping"}';
export const PONG = '{"type":"pong"}';

export const HEARTBEAT_MS = 25_000;
export const SILENCE_LIMIT_MS = 60_000;

export interface HeartbeatWatcher {
  /** Note that a message arrived from the relay, of any kind. */
  heard(): void;
  stop(): void;
}

interface HeartbeatTimers {
  setInterval(handler: () => void, ms: number): unknown;
  clearInterval(handle: unknown): void;
  now(): number;
}

const platformTimers: HeartbeatTimers = {
  setInterval: (handler, ms) => setInterval(handler, ms),
  clearInterval: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
  now: () => Date.now(),
};

/**
 * Sends `PING` every `HEARTBEAT_MS` and calls `onSilent` once when nothing has
 * been heard for `SILENCE_LIMIT_MS`, after which it stops itself.
 */
export function watchHeartbeat(
  send: (message: string) => void,
  onSilent: () => void,
  timers: HeartbeatTimers = platformTimers
): HeartbeatWatcher {
  let lastHeard = timers.now();
  let handle: unknown = null;
  const stop = () => {
    if (handle === null) return;
    timers.clearInterval(handle);
    handle = null;
  };
  handle = timers.setInterval(() => {
    if (timers.now() - lastHeard >= SILENCE_LIMIT_MS) {
      stop();
      onSilent();
      return;
    }
    send(PING);
  }, HEARTBEAT_MS);
  return {
    heard() {
      lastHeard = timers.now();
    },
    stop,
  };
}
