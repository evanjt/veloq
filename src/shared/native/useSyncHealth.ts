/**
 * Report whether the library's sources are reaching their services, and when
 * one last did.
 *
 * `isOnline` only says the radio is up. A captive portal, a DNS black hole or a
 * sustained 5xx all leave the device connected while every sync fails, and a
 * rejected Garmin key leaves intervals.icu healthy, so the library looked
 * empty rather than broken. The engine sums the connected sources: which of
 * them failed and why, and when the earliest paused one resumes. Every surface
 * that reports a failure or a pause reads that sum here, so none of them reads
 * one source's own state.
 *
 * The sum is re-read when a sync starts or settles, and when the database is
 * replaced under it. The Garmin pull announces its settle on the same channel.
 */
import { useSyncExternalStore } from 'react';
import { settings, type FfiLibraryState, type FfiSourceFailure, type FfiSourceKind } from 'veloqrs';

import { getEngine } from './engine';
import { useLastSyncSuccessAt } from './useSyncStatus';

interface SyncHealth {
  /** The connected sources whose last run failed, each with its reason. Empty while the library is healthy. */
  failed: readonly FfiSourceFailure[];
  /**
   * When the earliest paused source resumes on its own, as epoch milliseconds,
   * or null while none is paused. A pause is not a failure.
   */
  pausedUntilMs: number | null;
  /** The source that resumes at `pausedUntilMs`. */
  pausedSource: FfiSourceKind | null;
  /** ISO time of the last intervals.icu sync that completed cleanly, or null if none has. */
  lastSuccessAt: string | null;
}

const CHANNELS = ['sync', 'syncSettled', 'syncReset'] as const;

const HEALTHY: SyncHealth = {
  failed: [],
  pausedUntilMs: null,
  pausedSource: null,
  lastSuccessAt: null,
};

let snapshot: FfiLibraryState | null = null;
let unsubscribes: (() => void)[] = [];
const listeners = new Set<() => void>();

function sameState(a: FfiLibraryState | null, b: FfiLibraryState | null): boolean {
  if (!a || !b) return a === b;
  return (
    a.resumesAtMs === b.resumesAtMs &&
    a.resumesKind === b.resumesKind &&
    a.failed.length === b.failed.length &&
    a.failed.every((f, i) => f.kind === b.failed[i]?.kind && f.reason === b.failed[i]?.reason)
  );
}

function read() {
  if (!getEngine()) return;
  let next: FfiLibraryState | null;
  try {
    next = settings.getLibraryState() ?? null;
  } catch {
    next = null;
  }
  if (sameState(snapshot, next)) return;
  snapshot = next;
  listeners.forEach((notify) => notify());
}

/** Attach on the first subscriber, and on a later one while the engine was still closed. */
function attach() {
  if (unsubscribes.length > 0) return;
  const engine = getEngine();
  if (!engine) return;
  unsubscribes = CHANNELS.map((channel) => engine.subscribe(channel, read));
  read();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  attach();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      unsubscribes.forEach((off) => off());
      unsubscribes = [];
      snapshot = null;
    }
  };
}

function getSnapshot(): FfiLibraryState | null {
  return snapshot;
}

export function useSyncHealth(): SyncHealth {
  const state = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const lastSuccessAt = useLastSyncSuccessAt();
  if (!state) return { ...HEALTHY, lastSuccessAt };
  return {
    failed: state.failed,
    pausedUntilMs: state.resumesAtMs ?? null,
    pausedSource: state.resumesKind ?? null,
    lastSuccessAt,
  };
}
