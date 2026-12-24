/**
 * The one owner of the phone health reads that can be stopped. A read takes a
 * ticket when it starts and checks it before every store call and every cursor
 * save, so a library wipe or a source removal cancels the reads and waits for
 * the page each one holds, and none puts a page into a library that was just
 * emptied or moves a cursor past pages the wipe removed.
 */

/** Thrown at a check once the read has been cancelled. */
export class HealthReadCancelled extends Error {
  constructor() {
    super('The health read was cancelled');
    this.name = 'HealthReadCancelled';
  }
}

export interface HealthReadTicket {
  /** Throws `HealthReadCancelled` when the read has been cancelled. */
  check(): void;
  /** Whether the read has been cancelled. */
  readonly cancelled: boolean;
}

interface Held {
  cancelled: boolean;
  settled: Promise<void>;
}

const held = new Set<Held>();

/** Run a read under a ticket; the run is held until it settles, however it ends. */
export function runHealthRead<T>(read: (ticket: HealthReadTicket) => Promise<T>): Promise<T> {
  const entry: Held = { cancelled: false, settled: Promise.resolve() };
  const ticket: HealthReadTicket = {
    get cancelled() {
      return entry.cancelled;
    },
    check() {
      if (entry.cancelled) throw new HealthReadCancelled();
    },
  };
  const run = Promise.resolve().then(() => read(ticket));
  entry.settled = run.then(
    () => undefined,
    () => undefined
  );
  held.add(entry);
  void entry.settled.then(() => held.delete(entry));
  return run;
}

/** Cancel every read running now and wait until each has stopped. */
export async function cancelHealthReads(): Promise<void> {
  const running = [...held];
  for (const entry of running) entry.cancelled = true;
  await Promise.all(running.map((entry) => entry.settled));
}

/** Wrap an object's methods so each call first checks the ticket. */
export function guarded<T extends object>(
  target: T,
  ticket: HealthReadTicket,
  names: (keyof T)[]
): T {
  const out = { ...target };
  for (const name of names) {
    const fn = target[name];
    if (typeof fn !== 'function') continue;
    (out as Record<keyof T, unknown>)[name] = (...args: unknown[]) => {
      ticket.check();
      return (fn as (...a: unknown[]) => unknown).apply(target, args);
    };
  }
  return out;
}
