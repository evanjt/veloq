/**
 * The engine's backup destination ledger, over a test engine's settings rows: the row the engine
 * writes, in its shape, and its rule for which failures the athlete is told of. A test engine that
 * keeps its settings in a map spreads this in, so the app's ledger reads and writes through it as
 * it does through the engine.
 */
import { FfiBackupFailureKind, FfiDestinationStep_Tags } from './veloqrsStub';

const FAILURES_KEY = '__last_backup_failure';
const OWED_KEY = '__backup_owed_carriers';
const ASKED_KEY = '__backup_owed_asked';
const STAMPS_KEY = '__last_backup_by_destination';
const TELL_PASSING_AFTER_MS = 3 * 24 * 60 * 60 * 1000;

const STORED_KINDS: Record<FfiBackupFailureKind, string> = {
  [FfiBackupFailureKind.Auth]: 'auth',
  [FfiBackupFailureKind.Signin]: 'signin',
  [FfiBackupFailureKind.Quota]: 'quota',
  [FfiBackupFailureKind.Path]: 'path',
  [FfiBackupFailureKind.Server]: 'server',
  [FfiBackupFailureKind.Transport]: 'transport',
  [FfiBackupFailureKind.FolderUnavailable]: 'folder_unavailable',
  [FfiBackupFailureKind.IcloudUnavailable]: 'icloud_unavailable',
  [FfiBackupFailureKind.IcloudScope]: 'icloud_scope',
  [FfiBackupFailureKind.Unverified]: 'unverified',
  [FfiBackupFailureKind.Address]: 'address',
  [FfiBackupFailureKind.Device]: 'device',
  [FfiBackupFailureKind.PacksHeld]: 'packs_held',
};

const KINDS_BY_NAME = new Map(
  Object.entries(STORED_KINDS).map(([kind, name]) => [name, Number(kind) as FfiBackupFailureKind])
);

const PERMANENT = new Set([
  FfiBackupFailureKind.Address,
  FfiBackupFailureKind.Auth,
  FfiBackupFailureKind.Signin,
  FfiBackupFailureKind.Quota,
  FfiBackupFailureKind.Path,
  FfiBackupFailureKind.FolderUnavailable,
  FfiBackupFailureKind.IcloudUnavailable,
  FfiBackupFailureKind.IcloudScope,
  FfiBackupFailureKind.PacksHeld,
]);

interface Rows {
  get(key: string): string | null | undefined;
  set(key: string, value: string): unknown;
}

interface StoredFailure {
  kind?: unknown;
  status?: number | null;
  at?: number;
  since?: number;
}

function stored(rows: Rows): Record<string, StoredFailure> {
  const raw = rows.get(FAILURES_KEY);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, StoredFailure> | null;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

/** The ledger's two engine methods over `rows`, and whether a stop is answered. */
export function destinationLedgerOver(rows: Rows, stopAsked: () => boolean = () => false) {
  return {
    getBackupDestinationFailures: () => {
      const now = Date.now();
      return Object.entries(stored(rows))
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .flatMap(([id, entry]) => {
          const kind = typeof entry.kind === 'string' ? KINDS_BY_NAME.get(entry.kind) : undefined;
          if (kind === undefined) return [];
          const atMs = typeof entry.at === 'number' ? entry.at : 0;
          const sinceMs = typeof entry.since === 'number' ? entry.since : atMs;
          const told =
            kind === FfiBackupFailureKind.Device ||
            PERMANENT.has(kind) ||
            now - sinceMs >= TELL_PASSING_AFTER_MS;
          return [{ id, kind, status: entry.status ?? undefined, atMs, sinceMs, told }];
        });
    },
    backupFailurePermanent: (kind: FfiBackupFailureKind) => PERMANENT.has(kind),
    backupDestinationStep: (
      id: string,
      step: {
        tag: FfiDestinationStep_Tags;
        inner?: {
          kind?: FfiBackupFailureKind;
          status?: number;
          asked?: boolean;
          owed?: boolean;
          target?: string;
        };
      }
    ): boolean => {
      if (step.tag === FfiDestinationStep_Tags.Started) return !stopAsked();
      const ends = step.tag !== FfiDestinationStep_Tags.Cleared;
      const failures = stored(rows);
      let changed = false;
      if (step.tag === FfiDestinationStep_Tags.Failed) {
        const kind = step.inner?.kind;
        if (kind !== undefined) {
          const now = Date.now();
          failures[id] = {
            kind: STORED_KINDS[kind],
            status: step.inner?.status ?? null,
            at: now,
            since: failures[id]?.since ?? now,
          };
          changed = true;
        }
      } else if (
        (step.tag === FfiDestinationStep_Tags.Sent ||
          step.tag === FfiDestinationStep_Tags.Cleared) &&
        id in failures
      ) {
        delete failures[id];
        changed = true;
      }
      if (changed) {
        rows.set(FAILURES_KEY, Object.keys(failures).length === 0 ? '' : JSON.stringify(failures));
      }
      writeOwed(rows, id, step);
      if (step.tag === FfiDestinationStep_Tags.Sent && step.inner?.target !== undefined) {
        const stamps = readJson<Record<string, unknown>>(rows, STAMPS_KEY, {});
        stamps[id] = { at: Date.now(), to: step.inner.target };
        rows.set(STAMPS_KEY, JSON.stringify(stamps));
      }
      return !ends || !stopAsked();
    },
  };
}

function readJson<T>(rows: Rows, key: string, empty: T): T {
  try {
    const parsed = JSON.parse(rows.get(key) || 'null') as T | null;
    return parsed ?? empty;
  } catch {
    return empty;
  }
}

/** The engine's owed list: a destination, not its objects slot or the phone, owes by the step. */
function writeOwed(
  rows: Rows,
  id: string,
  step: {
    tag: FfiDestinationStep_Tags;
    inner?: { kind?: FfiBackupFailureKind; asked?: boolean; owed?: boolean };
  }
): void {
  if (id === 'device' || id.endsWith(':objects')) return;
  let owes: boolean;
  if (step.tag === FfiDestinationStep_Tags.Sent) owes = false;
  else if (step.tag === FfiDestinationStep_Tags.Failed) {
    const kind = step.inner?.kind;
    owes = kind === undefined || !PERMANENT.has(kind) || kind === FfiBackupFailureKind.Signin;
  } else if (step.tag === FfiDestinationStep_Tags.Skipped) {
    if (step.inner?.owed === undefined) return;
    owes = step.inner.owed;
  } else return;
  const owed = readJson<string[]>(rows, OWED_KEY, []).filter((held) => held !== id);
  const wasAsked = readJson<string[]>(rows, ASKED_KEY, []);
  const asked = wasAsked.filter((held) => held !== id);
  if (owes) {
    owed.push(id);
    owed.sort();
    if (step.inner?.asked || wasAsked.includes(id)) asked.push(id);
    asked.sort();
  }
  rows.set(OWED_KEY, owed.length === 0 ? '' : JSON.stringify(owed));
  rows.set(ASKED_KEY, asked.length === 0 ? '' : JSON.stringify(asked));
}
