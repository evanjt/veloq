/**
 * Pulling the library archive from the phone over the data channel.
 *
 * The phone writes the archive to a spool (`export.begin`), reports how far
 * the build has got and, once it is whole, its length and SHA-256
 * (`export.status`), and answers a range of it as raw frames (`export.read`,
 * at most `READ_BYTES` an ask). The page writes each range to a sink as it
 * arrives, so it holds one range and a handle, never the archive. The phone
 * keeps no count of what was read: after a dropped link the page calls
 * `pullArchive` again with the same `PullState`, and it reads on from the
 * bytes written once `export.status` confirms the same export and digest.
 * The bytes are hashed as they are written, and a digest that differs from the
 * phone's aborts the sink before `export.done`.
 * `export.done` follows the last byte.
 */

import type { UnreadableOriginal } from '@/features/settings/lib/unreadableOriginals';

import type { LibraryExport } from './session';
import { Sha256, STATUS_POLL_MS, whenConnected, type TransferHost } from './upload';
import type { Methods } from './schema';
import { phoneAway } from './notices';

/** The most the phone answers to one `export.read`. */
export const READ_BYTES = 1024 * 1024;

/** How long to wait between asks of a build that is not ready. */
const POLL_MS = 1000;

/** Where the pulled bytes go: a file stream, or memory held until the end. */
export interface ArchiveSink {
  write(bytes: Uint8Array): Promise<void>;
  /** Finish the file: every byte has been written. */
  close(): Promise<void>;
  /** Throw the partial file away. */
  abort(): Promise<void>;
}

/** What a pull keeps across a dropped link. */
export interface PullState {
  exportId: string | null;
  sha256: string | null;
  /** The archive's length, from the `export.status` that found it ready. */
  bytes: number;
  /** Bytes the sink holds. */
  written: number;
  /** SHA-256 over the `written` bytes, kept across a resume. */
  hash?: Sha256;
}

export interface PullProgress {
  /** The phone is still writing the archive, so `bytes` is what it has so far. */
  building: boolean;
  rides: number;
  ridesDone: number;
  written: number;
  bytes: number;
  /** Rides whose kept original the phone left out because it failed its check. */
  unreadableOriginals: UnreadableOriginal[];
}

/**
 * Which archive the phone writes: the sealed objects or the open files it has unsealed itself, a
 * zip of GPX or FIT per ride, or one CSV of the activity list. The values are the phone's own
 * form names.
 */
export type ExportForm = 'encrypted' | 'decrypted' | 'gpx' | 'fit' | 'table';

export interface ExportOptions {
  /** Unix seconds: keep rides that start at this time or later; all when null. */
  since: number | null;
  /** Unix seconds: keep rides that start at this time or earlier; all when null. */
  until: number | null;
  form: ExportForm;
  /**
   * The sport families to keep, named as the phone names them (`Ride`, `Run`, ...). Absent keeps
   * every sport. Left out of the ask when absent, since a phone without the field refuses it.
   */
  sports?: string[];
  /** The activity keys of a selection to keep. Absent keeps every ride, and is left out the same way. */
  keys?: string[];
}

/**
 * The saved file's name, as the phone's own export names it: the form shows in the name, and a
 * table is a CSV file.
 */
export function exportFileName(form: ExportForm, day: string): string {
  const names: Record<ExportForm, string> = {
    encrypted: `veloq-export-${day}.sealed.zip`,
    decrypted: `veloq-export-${day}.zip`,
    gpx: `veloq-export-${day}-gpx.zip`,
    fit: `veloq-export-${day}-fit.zip`,
    table: `veloq-export-${day}.csv`,
  };
  return names[form];
}

/** The day an export is stamped with, as `YYYY-MM-DD` in UTC. */
export function exportDay(now: Date): string {
  return now.toISOString().slice(0, 10);
}

export interface PullArchive {
  ask: (method: string, params: object) => Promise<unknown>;
  sink: ArchiveSink;
  state: PullState;
  options: ExportOptions;
  onProgress: (progress: PullProgress) => void;
  pollMs?: number;
  signal?: AbortSignal;
}

type Status = Awaited<ReturnType<typeof statusOf>>;

async function statusOf(ask: PullArchive['ask'], exportId: string) {
  return (await ask('export.status', { exportId })) as {
    state: 'building' | 'ready' | 'failed';
    bytes: number;
    rides: number;
    ridesDone: number;
    sha256: string | null;
    error: string | null;
    unreadableOriginals: UnreadableOriginal[];
  };
}

class Abandoned extends Error {}

function stopped(signal?: AbortSignal) {
  if (signal?.aborted) throw new Error('export stopped');
}

/**
 * Pull the archive into `sink`, from `state.written`. A link that drops
 * rejects the call and leaves `state` and the sink as they are, for the same
 * call again. A failed build and a phone holding another archive abandon the
 * sink. Any other failure, a stop included, leaves it to the caller, who may
 * call again.
 */
export async function pullArchive(args: PullArchive): Promise<void> {
  const { ask, sink, state, signal } = args;
  try {
    stopped(signal);
    if (state.exportId === null) {
      const begun = (await ask('export.begin', args.options)) as { exportId: string };
      state.exportId = begun.exportId;
    }
    const exportId = state.exportId;
    let status: Status;
    for (;;) {
      stopped(signal);
      status = await statusOf(ask, exportId);
      if (status.state === 'failed') throw new Abandoned(status.error ?? 'the export failed');
      args.onProgress({
        building: status.state === 'building',
        rides: status.rides,
        ridesDone: status.ridesDone,
        written: state.written,
        bytes: status.bytes,
        unreadableOriginals: status.unreadableOriginals,
      });
      if (status.state === 'ready') break;
      await new Promise((resolve) => setTimeout(resolve, args.pollMs ?? POLL_MS));
    }
    if (state.sha256 === null) {
      state.sha256 = status.sha256;
      state.bytes = status.bytes;
    } else if (state.sha256 !== status.sha256 || state.bytes !== status.bytes) {
      throw new Abandoned('the phone holds a different export now');
    }
    while (state.written < state.bytes) {
      stopped(signal);
      const length = Math.min(READ_BYTES, state.bytes - state.written);
      const bytes = await ask('export.read', { exportId, offset: state.written, length });
      if (!(bytes instanceof Uint8Array) || bytes.length !== length) {
        throw new Abandoned('the phone answered a range of another length');
      }
      await sink.write(bytes);
      state.hash ??= new Sha256();
      state.hash.update(bytes);
      state.written += length;
      args.onProgress({
        building: false,
        rides: status.rides,
        ridesDone: status.ridesDone,
        written: state.written,
        bytes: state.bytes,
        unreadableOriginals: status.unreadableOriginals,
      });
    }
    const held = (state.hash ??= new Sha256()).hex();
    if (held !== state.sha256) {
      throw new Abandoned('the saved export does not match the phone’s digest');
    }
    await sink.close();
    // The spool is swept when nobody reads it, so a refusal here costs nothing.
    await ask('export.done', { exportId }).catch(() => undefined);
  } catch (error) {
    if (error instanceof Abandoned) await sink.abort();
    throw error;
  }
}

/**
 * Pulls the library archive from the phone into `sink`, drawing each step through `host`. A dropped
 * link is waited out and the pull goes on from the bytes already written.
 */
export async function exportLibrary(
  host: TransferHost & { setExport: (state: LibraryExport) => void },
  options: ExportOptions,
  sink: ArchiveSink
): Promise<void> {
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
  const paired = host.pairing();
  const show = (next: Partial<LibraryExport>) => {
    if (host.pairing() !== paired) return;
    latest = { ...latest, away: false, ...next };
    host.setExport(latest);
  };
  show({});
  for (;;) {
    await whenConnected(host);
    if (host.pairing() !== paired) {
      await sink.abort().catch(() => undefined);
      return;
    }
    const mine = host.generation();
    const asking = host.client();
    if (!asking) {
      await new Promise((resolve) => setTimeout(resolve, STATUS_POLL_MS));
      continue;
    }
    const stop = new AbortController();
    const watch = host.subscribe(() => {
      if (mine !== host.generation() || !host.connected()) stop.abort();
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
      if (host.connected() && mine === host.generation() && !stop.signal.aborted) {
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
}
